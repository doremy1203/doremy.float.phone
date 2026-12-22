import { loadCharacters } from "./character-storage";
import {
  loadBindingConfig,
  loadApiConfigs,
  loadPresets,
  loadRegexes,
  loadWorldBooks,
  resolveBinding,
  resolveUserIdentity,
} from "./settings-storage";
import type { ApiConfig, PresetConfig, RegexConfig, WorldBookConfig } from "./settings-types";
import { assemblePromptPayload, type LLMMessage } from "./llm-prompt-assembler";
import { previewMessagesForApi, sendLLMRequest, ChatEngineError } from "./chat-engine";
import { loadMemoryConfig } from "./memory-storage";
import { retrieveCoreMemoriesForPrompt, retrieveMemoriesForPrompt } from "./memory-service";
import { formatCoreMemories, formatLongTermMemories } from "./memory-injector";
import { prepareShortTermContext } from "./short-term-assembler";
import { estimateTokens } from "./token-counter";
import { normalizeStoryHistoryRawLimit } from "./story-history-limit";
import { buildCalendarScheduleMarker, getCurrentCalendarScheduleForPrompt } from "./calendar-storage";
import { getWeekStartIso } from "./calendar-utils";
import { deriveStorySummaryFallback, parseStoryResponse } from "./story-parser";
import { STORY_PARSER_VERSION } from "./story-parser";
import { loadStoryMessages, replaceStoryMessages, resolveActiveStorySchemes, loadStorySessionsForOwner, resolveStoryMemorySettings, resolveStoryParticipantMemorySettings, type StoryCharacterSettings, type StoryMessage, type StoryMemorySettings } from "./story-storage";
import type { ChatMessage } from "./chat-storage";
import { MacroEngine } from "./macro-engine";

const DEFAULT_STORY_FOLD_TAGS = "think,thinking,summary,story_status,story_theater";
const DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS = "think,thinking,story_theater";
const STORY_VOICE_FORMAT_PROMPT = `# 剧情正文格式
请使用与“独家特调”一致的正文语义格式：
- 「对白」：仅包裹角色真正说出口的人声；每次说话分别包裹，不要在括号内重复角色名。
- *心声*：包裹角色没有说出口的内心想法。
- 【场景】：单独一行，用于地点、时间或场景过场。
- ~强调~：只强调需要突出的短语。
- “……”：只用于物品、动作、环境等非人声发出的声音，不作为角色对白。
- 对白标点唯一格式：无论用户或历史消息里的对话使用什么标点形式（“”、""、『』、''等），你输出的角色对白一律使用「」，不要模仿用户的标点。
旁白、动作以及用户的话不得写进「」；不要解释这些格式，也不要输出额外的语音清单。`;

export type StoryGenerationOptions = {
  sessionFoldTags?: string;
  sessionContextExcludedTags?: string;
  settings?: StoryCharacterSettings;
  floatingChatContext?: string;
  /** 多人剧情角色列表；第一个角色仍作为 API、预设和语音绑定的主角色。 */
  participantIds?: string[];
  storyMemory?: {
    independent?: boolean;
    inheritRecentMemory?: boolean;
    startedAt?: string;
    sessionId?: string;
    ownerType?: "single" | "group";
    ownerId?: string;
    memorySettings?: StoryMemorySettings;
  };
  signal?: AbortSignal;
};

function selectStoryPresetPrompts(preset: PresetConfig | null, selectedIds?: string[]): PresetConfig | null {
  if (!preset || selectedIds === undefined) return preset;
  const allowed = new Set(selectedIds);
  // 条目最终是否生效以 prompt_order 为准（见 llm-prompt-assembler 的 isPromptEnabled），
  // 所以勾选结果要同时写到条目和顺序表，只改条目的 enabled 不会生效。
  const isTicked = (identifier: string, enabled: boolean) => enabled && allowed.has(identifier);
  return {
    ...preset,
    prompts: preset.prompts.map((prompt) => prompt.marker ? prompt : { ...prompt, enabled: isTicked(prompt.identifier, prompt.enabled) }),
    prompt_order: (preset.prompt_order || []).map((entry) => {
      const prompt = preset.prompts.find((item) => item.identifier === entry.identifier);
      return prompt && !prompt.marker ? { ...entry, enabled: isTicked(entry.identifier, entry.enabled) } : entry;
    }),
  };
}

function buildStorySettingsPrompt(settings: StoryCharacterSettings | undefined, userName: string): string {
  if (!settings) return "";
  // 字数收敛到 50–10000：用户存 0/负数按 50 生效，超过 10000 按 10000 生效
  const minChars = Math.max(50, Math.min(10000, settings.minChars ?? 800));
  const maxChars = Math.max(minChars, Math.min(10000, settings.maxChars ?? 1500));
  const perspective = settings.userPerspective === "third"
    ? "使用第三人称“TA”称呼用户"
    : settings.userPerspective === "username"
      ? `使用用户名“${userName}”称呼用户`
      : "使用第二人称“你”称呼用户";
  // 方案定义统一存于公用仓库，角色设置只带“启用哪一个”的 id
  const { proseStyle, status, theater } = resolveActiveStorySchemes(settings);
  return [
    "# 当前剧情 APP 专属生成设置",
    `正文长度以 ${minChars}—${maxChars} 字为目标；不得为了凑字数重复内容。`,
    perspective + "。",
    // 新建方案 prompt 留空时不注入（避免出现“文风方案【xxx】：”这样的空行）
    proseStyle?.prompt?.trim() ? `正文文风方案【${proseStyle.name}】（仅约束写作风格，不是尾部输出格式）：${proseStyle.prompt.trim()}` : (settings.proseStyle ? `文风：${settings.proseStyle}。` : ""),
    proseStyle?.prompt?.trim() ? "" : (settings.proseStylePrompt?.trim() || ""),
    settings.extraPrompt?.trim() || "",
    ...(settings.customPromptEntries || []).filter((item) => item.enabled && item.content.trim()).map((item) => `专属条目【${item.name || "未命名"}】：${item.content.trim()}`),
    status?.prompt?.trim() || "",
    theater?.prompt?.trim() || "",
  ].filter(Boolean).join("\n");
}

export type StoryGenerationResult = {
  rawText: string;
  renderedText: string;
  storySummary: string;
  regexSignature: string;
  parserVersion: number;
  promptMessages: LLMMessage[];
  model: string;
  presetName: string;
};

export type StoryPreviewResult = {
  messages: LLMMessage[];
  characterName: string;
  model: string;
  presetName: string;
};

function escapeTagName(tag: string): string {
  return tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function stripContextExcludedTags(text: string, excludedTags?: string): string {
  const tags = Array.from(new Set((excludedTags ?? DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS).split(",").map(t => t.trim()).filter(Boolean)));
  if (tags.length === 0) return text;

  const tagAlternation = tags.map(escapeTagName).join("|");
  const rx = new RegExp(`<(${tagAlternation})>[\\s\\S]*?<\\/\\1>`, "gi");
  return text.replace(rx, "").replace(/\n{3,}/g, "\n\n").trim();
}

function toHistoryMessage(message: StoryMessage, contextExcludedTags?: string): ChatMessage {
  return {
    id: message.id,
    sessionId: message.sessionId,
    role: message.role,
    content: stripContextExcludedTags(message.rawContent, contextExcludedTags),
    status: "sent",
    createdAt: message.createdAt,
  };
}

function resolveStoryConfigs(characterId: string): {
  apiConfig: ApiConfig;
  preset: PresetConfig | null;
  regexes: RegexConfig[];
  worldBooks: WorldBookConfig[];
  regexSignature: string;
  summaryTag: string;
} {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const bindings = loadBindingConfig();
  const activeSlot = resolveBinding(bindings, characterId, "story");
  if (!activeSlot.apiConfigId) {
    throw new ChatEngineError(`No API Configuration bound for ${character.name}. Please go to Settings -> 绑定管理 -> 剧情 to assign one.`);
  }

  const apiConfig = loadApiConfigs().find((config) => config.id === activeSlot.apiConfigId);
  if (!apiConfig) {
    throw new ChatEngineError(`API Configuration not found for ${character.name}.`);
  }

  const presets = loadPresets();
  let preset = activeSlot.presetId ? presets.find((item) => item.id === activeSlot.presetId) || null : null;
  if (!preset) {
    preset = presets.find((item) => item.builtIn) ?? null;
  }

  const allRegexes = loadRegexes();
  const charBinding = bindings.characterBindings.find((item) => item.characterId === characterId);
  const storyOverrideRegexIds = charBinding?.appOverrides.story?.regexIds;
  const regexIds = storyOverrideRegexIds && storyOverrideRegexIds.length > 0
    ? storyOverrideRegexIds
    : activeSlot.regexIds || [];
  const regexes = regexIds
    .map((id) => allRegexes.find((regex) => regex.id === id))
    .filter(Boolean) as RegexConfig[];

  const allWorldBooks = loadWorldBooks();
  const worldBooks = (activeSlot.worldBookIds || [])
    .map((id) => allWorldBooks.find((worldBook) => worldBook.id === id))
    .filter(Boolean) as WorldBookConfig[];
  const summaryTag = preset?.story_summary_tag?.trim() || "summary";

  return {
    apiConfig,
    preset,
    regexes,
    worldBooks,
    regexSignature: [...regexes.map((regex) => `${regex.id}:${regex.updatedAt}`), `summary:${summaryTag}`].join("|"),
    summaryTag,
  };
}

export function getStoryRenderSignature(characterId: string): { regexSignature: string; parserVersion: number; regexes: RegexConfig[] } {
  const { regexSignature, regexes } = resolveStoryConfigs(characterId);
  return {
    regexSignature,
    parserVersion: STORY_PARSER_VERSION,
    regexes,
  };
}

export async function generateStoryCompletion(
  characterId: string,
  history: StoryMessage[],
  options?: StoryGenerationOptions,
): Promise<StoryGenerationResult> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const { apiConfig, preset: resolvedPreset, regexes, worldBooks, regexSignature, summaryTag } = resolveStoryConfigs(characterId);
  const preset = selectStoryPresetPrompts(resolvedPreset, options?.settings?.enabledPresetPromptIds);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const llmMessages = await buildStoryPromptMessages(
    characterId,
    history,
    preset,
    regexes,
    worldBooks,
    effectiveContextExcludedTags,
    options?.settings,
    options?.floatingChatContext,
    options?.participantIds,
    options?.storyMemory,
  );

  const userIdentity = resolveUserIdentity(characterId, "story");
  const macroEngine = new MacroEngine(character.name, userIdentity?.name ?? "用户");

  const rawOutput = await sendLLMRequest(apiConfig, preset, llmMessages, regexes, {
    characterName: character.name,
  }, { skipOutputRegex: true, includeReasoning: true, appId: "story", appTags: ["story"], signal: options?.signal });

  const parsed = parseStoryResponse(rawOutput, regexes, {
    summaryTag,
    foldTags: effectiveFoldTags,
    macroEngine,
    activeTags: ["story"],
  });
  return {
    rawText: parsed.rawText,
    renderedText: parsed.renderedText,
    storySummary: parsed.summaryText || deriveStorySummaryFallback(parsed.renderedText),
    regexSignature,
    parserVersion: STORY_PARSER_VERSION,
    promptMessages: llmMessages,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "默认预设",
  };
}

async function buildStoryPromptMessages(
  characterId: string,
  history: StoryMessage[],
  preset: PresetConfig | null,
  regexes: RegexConfig[],
  worldBooks: WorldBookConfig[],
  contextExcludedTags: string = DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS,
  settings?: StoryCharacterSettings,
  floatingChatContext?: string,
  participantIds?: string[],
  storyMemory?: StoryGenerationOptions["storyMemory"],
): Promise<LLMMessage[]> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }

  const userIdentity = resolveUserIdentity(characterId, "story");
  const historyMessages = history.map((message) => toHistoryMessage(message, contextExcludedTags));
  const memConfig = loadMemoryConfig(characterId);
  const memorySettings = resolveStoryMemorySettings({
    memorySettings: storyMemory?.memorySettings,
    independentStory: storyMemory?.independent,
  });
  const historyMode: "raw" | "memory" = settings?.storyHistoryMode === "memory" ? "memory" : "raw";
  const rawHistoryLimit = normalizeStoryHistoryRawLimit(settings?.storyHistoryRawLimit);
  const rawHistoryTokenBudget = Math.max(0, Math.trunc(Number(settings?.storyHistoryTokenBudget) || 0));
  const limitRawHistory = (messages: ChatMessage[]): ChatMessage[] => {
    if (rawHistoryTokenBudget <= 0) return messages;
    let total = 0;
    const kept: ChatMessage[] = [];
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const tokens = estimateTokens(messages[i].content) + 4;
      if (kept.length > 0 && total + tokens > rawHistoryTokenBudget) break;
      kept.push(messages[i]);
      total += tokens;
    }
    return kept.reverse();
  };
  // 无论原文还是记忆模式，都只把最近 N 条本分线历史送进提示词，避免旧剧情无限累积。
  const recentHistoryMessages = rawHistoryLimit <= 0 ? [] : historyMessages.slice(-rawHistoryLimit);
  const historyForContext = historyMode === "raw" ? limitRawHistory(recentHistoryMessages) : recentHistoryMessages;
  const allParticipantIds = Array.from(new Set([characterId, ...(participantIds || [])]))
    .filter((id) => loadCharacters().some((item) => item.id === id));
  const primaryParticipantSettings = resolveStoryParticipantMemorySettings(memorySettings, characterId);
  const inheritAfterTimestamp = storyMemory?.inheritRecentMemory === false ? storyMemory.startedAt : undefined;
  const sliceMemoryList = <T,>(list: T[] | null | undefined, limit: number): T[] =>
    !list ? [] : limit > 0 ? list.slice(-limit) : list;
  // 分线自己的完整聊天历史始终进入上下文；统一短期时间线（含其他分线和其它 APP）按开关注入，
  // 但排除当前分线自己的摘要投影，避免和当前原文历史重复。
  const usePublicShortTerm = primaryParticipantSettings.injectShortTerm || primaryParticipantSettings.injectOtherApps;
  const context = usePublicShortTerm
    ? prepareShortTermContext(characterId, "story", {
      userName: userIdentity?.name ?? "用户",
      history: historyForContext,
      afterTimestamp: inheritAfterTimestamp,
      includeOtherApps: primaryParticipantSettings.injectOtherApps,
      includeStoryPublic: primaryParticipantSettings.injectShortTerm,
      timelineEntryLimit: primaryParticipantSettings.shortTermLimit || undefined,
      excludeStorySessionId: storyMemory?.sessionId,
      // 完整原文模式：已选的最近 N 条历史不被统一短期预算截断；时间线事件仍按角色短期记忆预算注入。
      preserveHistory: historyMode === "raw",
    })
    : {
      recentBlocks: [],
      truncatedHistory: historyForContext,
      wbActivationContext: historyForContext.slice(-10).map((message) => message.content).join("\n"),
      unifiedRecentItems: [],
    };
  const { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems } = context;

  let memories: Awaited<ReturnType<typeof retrieveMemoriesForPrompt>> | null = null;
  let coreMemories: Awaited<ReturnType<typeof retrieveCoreMemoriesForPrompt>> | null = null;
  [memories, coreMemories] = await Promise.all([
    primaryParticipantSettings.injectLongTerm
      ? retrieveMemoriesForPrompt(characterId, wbActivationContext, memConfig).catch(() => null)
      : Promise.resolve(null),
    primaryParticipantSettings.injectCore
      ? retrieveCoreMemoriesForPrompt(characterId, memConfig).catch(() => null)
      : Promise.resolve(null),
  ]);
  const primaryMemories = sliceMemoryList(memories, primaryParticipantSettings.longTermLimit);
  const primaryCoreMemories = sliceMemoryList(coreMemories, primaryParticipantSettings.coreLimit);

  // 统一短期时间线已经注入过的事件 / 统一记忆已经注入过的条目，在多人角色块里不重复拼接。
  const seenEventTexts = new Set<string>();
  for (const block of recentBlocks) {
    for (const part of block.content.split("\n\n")) {
      const key = part.trim();
      if (key) seenEventTexts.add(key);
    }
  }
  for (const item of unifiedRecentItems) {
    if (item.kind === "event") seenEventTexts.add(item.text.trim());
  }
  const seenMemoryContents = new Set<string>();
  const rememberMemoryContents = (entries: Array<{ content?: string }> | null) => {
    if (!entries) return;
    for (const entry of entries) {
      const key = typeof entry?.content === "string" ? entry.content.trim() : "";
      if (key) seenMemoryContents.add(key);
    }
  };
  rememberMemoryContents(primaryMemories);
  rememberMemoryContents(primaryCoreMemories);

  // 多角色剧情：按用户为每个参与角色配置的开关与条数上限，注入各自统一记忆；重复事件/条目去重。
  const extraParticipantMemories: string[] = [];
  for (const participantId of allParticipantIds) {
    if (participantId === characterId) continue;
    const participant = loadCharacters().find((item) => item.id === participantId);
    if (!participant) continue;
    const participantSettings = resolveStoryParticipantMemorySettings(memorySettings, participantId);
    const sections: string[] = [];
    let participantActivation = "";
    if (participantSettings.injectShortTerm || participantSettings.injectOtherApps) {
      const participantContext = prepareShortTermContext(participantId, "story", {
        userName: userIdentity?.name ?? "用户",
        history: [],
        afterTimestamp: inheritAfterTimestamp,
        includeOtherApps: participantSettings.injectOtherApps,
        includeStoryPublic: participantSettings.injectShortTerm,
        timelineEntryLimit: participantSettings.shortTermLimit || undefined,
        excludeStorySessionId: storyMemory?.sessionId,
      });
      participantActivation = participantContext.wbActivationContext;
      const participantBlocks: string[] = [];
      for (const block of participantContext.recentBlocks) {
        const uniqueParts = block.content
          .split("\n\n")
          .map((part) => part.trim())
          .filter((part) => {
            if (!part) return false;
            if (seenEventTexts.has(part)) return false;
            seenEventTexts.add(part);
            return true;
          });
        if (uniqueParts.length) participantBlocks.push(`【${block.tag}】\n${uniqueParts.join("\n\n")}`);
      }
      if (participantBlocks.length) sections.push(participantBlocks.join("\n\n"));
    }
    const participantMemConfig = loadMemoryConfig(participantId);
    if (participantSettings.injectLongTerm) {
      const list = sliceMemoryList(
        await retrieveMemoriesForPrompt(participantId, participantActivation, participantMemConfig).catch(() => null),
        participantSettings.longTermLimit,
      ).filter((entry) => {
        const key = entry.content.trim();
        if (!key || seenMemoryContents.has(key)) return false;
        seenMemoryContents.add(key);
        return true;
      });
      if (list.length) sections.push(`长期记忆：\n${formatLongTermMemories(list)}`);
    }
    if (participantSettings.injectCore) {
      const list = sliceMemoryList(
        await retrieveCoreMemoriesForPrompt(participantId, participantMemConfig).catch(() => null),
        participantSettings.coreLimit,
      ).filter((entry) => {
        const key = entry.content.trim();
        if (!key || seenMemoryContents.has(key)) return false;
        seenMemoryContents.add(key);
        return true;
      });
      if (list.length) sections.push(`核心记忆：\n${formatCoreMemories(list)}`);
    }
    if (sections.length) extraParticipantMemories.push(`### ${participant.name}\n${sections.join("\n\n")}`);
  }

  // 记忆统一走短期时间线 / 长期 / 核心系统：只有明确未写入公共短期时间轴的分线，才使用单独的未入轴摘要共享。
  let sharedBranchContext = "";
  if (memorySettings.readOtherBranchMemory && storyMemory?.sessionId && storyMemory.ownerId) {
    const allowedIds = new Set(memorySettings.readableBranchIds || []);
    const siblingSessions = loadStorySessionsForOwner(storyMemory.ownerType || "single", storyMemory.ownerId)
      .filter((session) => session.id !== storyMemory.sessionId && allowedIds.has(session.id));
    const snippets: string[] = [];
    for (const sibling of siblingSessions) {
      const siblingSettings = resolveStoryMemorySettings(sibling);
      if (!siblingSettings.allowOtherBranchesRead) continue;
      if (siblingSettings.writePublicShortTermMemory) continue;
      if (!siblingSettings.writeBranchMemory || !siblingSettings.sharedMemoryTypes.includes("branch")) continue;
      const label = sibling.branchName || "未命名分线";
      const branchSummary = loadStoryMessages(sibling.id)
        .filter((message) => message.role === "assistant")
        .slice(-12)
        .map((message) => (message.branchMemorySummary !== undefined ? message.branchMemorySummary : message.storySummary || "").trim())
        .filter((value): value is string => Boolean(value));
      if (branchSummary.length) snippets.push(`【未写入公共时间轴的分线摘要：${label}】\n${branchSummary.join("\n")}`);
    }
    sharedBranchContext = snippets.join("\n\n");
  }

  const now = new Date();

  const messages = assemblePromptPayload({
    character,
    history: truncatedHistory,
    preset,
    worldBooks,
    regexes,
    userIdentity,
    appId: "story",
    // 本分线自己的聊天记录始终带上，不取决于预设里有没有开「短期记忆」标记。
    // 各记忆开关只管要不要读别的来源（公共短期记忆、长期 / 核心记忆、其他分线）。
    alwaysInjectHistory: true,
    scheduleSummary: buildCalendarScheduleMarker("character", characterId, getWeekStartIso(now)),
    currentSchedule: getCurrentCalendarScheduleForPrompt("character", characterId, now),
    coreMemories: primaryCoreMemories.length ? formatCoreMemories(primaryCoreMemories) : "",
    longTermMemories: primaryMemories.length ? formatLongTermMemories(primaryMemories) : "",
    worldBookActivationContext: wbActivationContext,
    recentBlocks,
    unifiedRecentItems,
  });
  const settingsPrompt = buildStorySettingsPrompt(settings, userIdentity?.name ?? "用户");
  const participantCharacters = Array.from(new Set(participantIds || []))
    .map((id) => loadCharacters().find((item) => item.id === id))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));
  if (participantCharacters.length > 1) {
    const roster = participantCharacters.map((item, index) => {
      const profile = item.briefPersona?.trim() || item.personality?.trim() || item.persona?.trim();
      return `${index + 1}. ${item.name}${profile ? `：${profile}` : ""}`;
    }).join("\n");
    messages.push({
      role: "system",
      content: `# 多人见面剧情\n当前场景共有以下角色：\n${roster}\n请让每个角色保持各自人设、称呼和行动逻辑，按场景自然分配对白与反应；不要把多人合并成同一个说话者，也不要代替用户决定行动。`,
    });
  }
  if (extraParticipantMemories.length > 0) {
    messages.push({
      role: "system",
      content: `# 多人剧情角色记忆（按用户设置注入）\n以下按用户为各参与角色单独选择的内容与条数注入；只在相关时自然带入，不要逐条复述，也不要把一个角色的记忆当成另一个角色的亲历：\n\n${extraParticipantMemories.join("\n\n")}`,
    });
  }
  if (sharedBranchContext.trim()) {
    messages.push({ role: "system", content: `# 获准读取的其他剧情分线记忆\n以下仅为用户明确选择且对方允许共享的分线摘要；不得把它们当作当前分线已经亲历的事实：\n${sharedBranchContext}` });
  }
  const anyParticipantMemoryEnabled = allParticipantIds.some((id) => {
    const settings = resolveStoryParticipantMemorySettings(memorySettings, id);
    return settings.injectCore || settings.injectLongTerm || settings.injectShortTerm || settings.injectOtherApps;
  });
  if (!anyParticipantMemoryEnabled && !sharedBranchContext) {
    messages.push({ role: "system", content: "# 分线记忆隔离\n本分线不读取角色公共核心、长期或短期记忆；只根据角色设定与本分线自身聊天历史继续。" });
  }
  if (settingsPrompt) messages.push({ role: "system", content: settingsPrompt });
  if (settings?.floatingPhoneInContext && floatingChatContext?.trim()) {
    messages.push({ role: "system", content: `# 悬浮小手机最近线上聊天\n以下记录用于衔接线上与线下剧情，不要逐字复述：\n${floatingChatContext.trim()}` });
  }
  messages.push({ role: "system", content: STORY_VOICE_FORMAT_PROMPT });
  return messages;
}

export async function previewStoryPromptPayload(
  characterId: string,
  history: StoryMessage[],
  options?: Pick<StoryGenerationOptions, "sessionFoldTags" | "sessionContextExcludedTags" | "settings" | "floatingChatContext" | "participantIds" | "storyMemory">,
): Promise<StoryPreviewResult> {
  const character = loadCharacters().find((item) => item.id === characterId);
  if (!character) {
    throw new ChatEngineError(`Character not found: ${characterId}`);
  }
  const { apiConfig, preset: resolvedPreset, regexes, worldBooks } = resolveStoryConfigs(characterId);
  const preset = selectStoryPresetPrompts(resolvedPreset, options?.settings?.enabledPresetPromptIds);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;
  const effectiveContextExcludedTags = options?.sessionContextExcludedTags?.trim() || DEFAULT_STORY_CONTEXT_EXCLUDED_TAGS;
  const llmMessages = await buildStoryPromptMessages(
    characterId,
    history,
    preset,
    regexes,
    worldBooks,
    effectiveContextExcludedTags,
    options?.settings,
    options?.floatingChatContext,
    options?.participantIds,
    options?.storyMemory,
  );
  return {
    messages: previewMessagesForApi(apiConfig, preset, llmMessages),
    characterName: character.name,
    model: apiConfig.defaultModel,
    presetName: preset?.name || "默认预设",
  };
}

export function rebuildStorySessionRenderCache(characterId: string, sessionId: string, options?: { sessionFoldTags?: string }): StoryMessage[] {
  const { regexSignature, parserVersion } = getStoryRenderSignature(characterId);
  const { regexes, summaryTag } = resolveStoryConfigs(characterId);
  const effectiveFoldTags = options?.sessionFoldTags?.trim() || DEFAULT_STORY_FOLD_TAGS;

  const character = loadCharacters().find((c) => c.id === characterId);
  const userIdentity = resolveUserIdentity(characterId, "story");
  const macroEngine = new MacroEngine(character?.name ?? "", userIdentity?.name ?? "用户");

  const rebuilt = loadStoryMessages(sessionId).map((message) => {
    if (message.role !== "assistant") {
      return {
        ...message,
        renderedContent: message.renderedContent || message.rawContent,
        regexSignature,
        parserVersion,
      };
    }
    const parsed = parseStoryResponse(message.rawContent, regexes, {
      summaryTag,
      foldTags: effectiveFoldTags,
      macroEngine,
      activeTags: ["story"],
    });
    return {
      ...message,
      renderedContent: parsed.renderedText,
      storySummary: parsed.summaryText || message.storySummary || deriveStorySummaryFallback(parsed.renderedText),
      regexSignature,
      parserVersion,
    };
  });
  replaceStoryMessages(sessionId, rebuilt);
  return rebuilt;
}
