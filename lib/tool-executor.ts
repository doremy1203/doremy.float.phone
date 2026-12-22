import type {
    CompositeToolConfig,
    CompositeToolPackageConfig,
    CompositeToolStep,
    InternalCapabilityConfig,
    RestToolConfig,
    RestToolPackageConfig,
    McpServerConfig,
} from "./settings-types";
import {
    loadCompositeTools,
    loadCompositeToolPackages,
    loadRestTools,
    loadRestToolPackages,
    loadMcpServers,
    saveCompositeTools,
    saveCompositeToolPackages,
    saveMcpServers,
    saveRestTools,
    saveRestToolPackages,
    expandToolNameMacros,
    getEnabledTools,
    toolNameMatches,
} from "./tool-storage";
import { buildSearchRequest, formatSearchResults, normalizeSearchProvider, parseSearchResponse, searchProviderMeta, type SearchProviderId } from "./search-providers";
import { executeCustomAppToolCall } from "./custom-app-tool-runtime";
import { executeCharacterMusicTool, isCharacterMusicToolName } from "./character-music-tools";
import { executeLifeToolCall, isLifeToolName } from "./life/life-tools";
import { appendLifeTimelineEntry, loadVirtualLifeState, saveVirtualLifeState } from "./life/life-storage";
import { characterWorkspace, agentComputerRequest, isAgentComputerConfigured } from "./agent-computer";
import { CHARACTER_ECONOMY_CAPABILITY_ID, ANONYMOUS_QA_CAPABILITY_ID, CHARACTER_APP_LOCK_CAPABILITY_ID, DUAL_PET_CAPABILITY_ID, MEMO_CAPABILITY_ID, AGENT_COMPUTER_CAPABILITY_ID, CHECK_IN_REQUEST_CAPABILITY_ID, CALENDAR_MANAGEMENT_CAPABILITY_ID, DEVICE_ACTION_CAPABILITY_ID, LOCAL_DATA_LIBRARY_CAPABILITY_ID, LOCAL_MUSIC_CAPABILITY_ID, MEMORY_WRITE_CAPABILITY_ID, MUSIC_CONTROL_CAPABILITY_ID, NOTE_WALL_CAPABILITY_ID, PHOTO_WALL_CAPABILITY_ID, PERCEPTION_READ_CAPABILITY_ID, PHONE_WIDGET_CAPABILITY_ID, REALITY_BRIDGE_CAPABILITY_ID, REALITY_BRIDGE_RULE_CAPABILITY_ID, SEND_FILE_CAPABILITY_ID, SYSTEM_CALENDAR_CAPABILITY_ID, TIMED_WAKE_CAPABILITY_ID, TOOLBOX_MANAGEMENT_CAPABILITY_ID, getInternalCapability, getInternalCapabilitySubToolDefinitions } from "./internal-capability-storage";
import { petUserName, requestPetToolAction, type PetToolAction } from "./dual-pet-chat-log";
import { createPhotoWallId, loadPhotoWallState, savePhotoWallState, type PhotoWallDoodle, type PhotoWallCreationRecord, type PhotoWallPhoto } from "./photo-wall-storage";
import { generateImageFromConfiguredApi } from "./image-generation-service";
import {
    checkQueryCooldown,
    describeStatusByFocus,
    filterStatusBySwitches,
    hasPerceptionBridge,
    loadPerceptionConfig,
    loadPerceptionStatus,
    markQueryPerformed,
} from "./perception";
import { notifyDeviceAction, runDeviceAction, listInstalledApps, appLockStart, appLockSchedule, appLockStatus, appLockStop, appLockTemporaryPass, appLockReveal } from "./device-action";
import { getTrustStatus, getTrustOverview, evaluateTrustByRole, createUnlockTask, decideUnlockTask, hasTaskUnlockGrant, consumeTaskUnlockGrant } from "./trust-score";
import { renderWidgetHtml, injectWidgetCss } from "./widget/template";
import { canGenerateAvatar, generateWidgetAvatar } from "./widget/avatar";
import { loadWidgetConfig, saveWidgetData, loadWidgetData, loadWidgetProfiles, loadWidgetProfileData, saveWidgetProfileData } from "./widget/storage";
import { pushWidgetProfileHtml } from "./widget/bridge";
import type { WidgetData } from "./widget/types";
import { syncWidgetToNative } from "./widget/bridge";
import {
    formatEventTime,
    hasCalendarBridge,
    hasCalendarReadPermission,
    hasCalendarWritePermission,
    insertSystemCalendarEvent,
    loadSystemCalendarConfig,
    readSystemCalendarEvents,
} from "./system-calendar";
import { bridgeConnection, loadBridgeDataItems, loadBridgeRules, loadBridgeShortcutActions, readAllBridgeStateSnapshots, readBridgeStateSnapshot, saveBridgeRules } from "./reality-bridge/storage";
import { defaultOfflineReplies, REALITY_BRIDGE_SIGNALS } from "./reality-bridge/defaults";
import { syncNativeRealityBridgeRules } from "./reality-bridge/native-sync";
import type { BridgeRule } from "./reality-bridge/types";
import { createShortcutCommand, deliverShortcutCommand, waitForShortcutCommand } from "./shortcut-command-client";
import { loadMemoryEntriesByType, saveMemoryEntry } from "./memory-storage";
import type { MemoryEntry } from "./memory-types";
import { loadCharacters } from "./character-storage";
import { characterEarn, characterSpend, ensureCharacterLedger, loadCharacterLedger } from "./economy/character-ledger";
import { createFamilyCardForCharacter, loadFamilyCardTransactions, loadFamilyCards, spendWithFamilyCard } from "./economy/family-card";
import { answerAnonymousQuestion, askAnonymousQuestion, loadAnonymousQa } from "./anonymous-qa";
import { depositToJointFund, loadJointFundTransactions, loadJointFunds, setJointFundPlanForCharacter } from "./economy/joint-fund";
import { recordWalletBookkeeping } from "./wallet-storage";
import { createOrGetSession, loadChatSessions, pushChatMessage, resolveSessionCharacterId } from "./chat-storage";
import { makeNativeToolName } from "./native-tool-name";
import { ensureLocalMusicPermission, getLocalMusicState, listLocalMusic, listLocalMusicPage, pauseLocalMusic, playFromMusicSearch, playLocalMusic, resumeLocalMusic, setLocalMusicQueue } from "./shell-music";
import {
    deleteCalendarScheduleItem,
    loadCalendarWeekPlan,
    loadOwnerCalendarPlans,
    upsertCalendarScheduleItem,
} from "./calendar-storage";
import type { CalendarOwnerType, CalendarScheduleItem } from "./calendar-types";
import {
    formatIsoDate,
    getWeekDates,
    getWeekStartIso,
    getWeekdayLabel,
    isCalendarTimeRangeAllowed,
    normalizeTime,
    parseIsoDate,
    sanitizeScheduleEmoji,
    sortScheduleItems,
} from "./calendar-utils";
import type { NoteWallBoard, NoteWallComment, NoteWallNote, NoteWallSize } from "./notewall-types";
import { findNoteWallPlacement, normalizeNoteWallSize } from "./notewall-utils";
import { recordNoteWallCommentEvent, recordNoteWallNoteEvent } from "./notewall-memory";
import { getMusicControlBridge } from "./music-control-bridge";
import { loadAllTracks, type MusicTrack } from "./music-storage";
import {
    checkLoginStatus,
    getNeteaseLyrics,
    getNeteaseSongDetail,
    getPlaylistTracks,
    getUserPlaylists,
    getUserRecord,
    isNeteaseConfigured,
    loadMusicApiConfig,
    unifiedSearch,
    type NeteaseSearchResult,
} from "./music-service";
import {
    inspectLocalDataFields,
    listLocalDataDirectory,
    readLocalDataFile,
    readLocalDataRecord,
    searchLocalDataRecords,
} from "./local-data-fs";
import { makeTimedWakeId, saveTimedWakeSchedule } from "./timed-wake-storage";
import { resolveUserIdentity } from "./settings-storage";
import { addPendingMemoryWrite } from "./memory-write-pending";
import { attachAbortSignal, isAbortError, throwIfAborted } from "./abort-utils";
import {
    deleteShortcutCommandMediaUrl,
    registerShortcutCommandMediaCleanup,
} from "./shortcut-command-media-client";

// ── Types ─────────────────────────────────────

export type MemoryWriteRequest = {
    capabilityId: typeof MEMORY_WRITE_CAPABILITY_ID;
    sessionId: string;
    characterId: string;
    content: string;
    importance: number;
    reason?: string;
    /** 持久化的待确认申请 ID / 创建时间（刷新后仍可确认）。 */
    id?: string;
    createdAt?: string;
};

export type ToolExecutionContext = {
    appId?: string;
    sessionId?: string;
    characterId?: string;
    sourceEngine?: "chat" | "group_chat" | "custom_app";
    signal?: AbortSignal;
    onShortcutCommandCreated?: (command: {
        id: string;
        actionName: string;
        resultMode: "none" | "text" | "image";
        expiresAt: string;
    }) => Promise<boolean>;
};

function isSupportedChatToolContext(
    context?: ToolExecutionContext,
): context is ToolExecutionContext & { characterId: string } {
    return Boolean(
        context?.characterId
        && (
            (context.appId === "chat" && context.sourceEngine === "chat")
            || (context.appId === "group_chat" && context.sourceEngine === "group_chat")
        ),
    );
}

export type MediaAttachment = {
    type: "audio" | "image" | "video" | "file";
    url: string;
    title?: string;
};

export type ToolResult = {
    name: string;
    success: boolean;
    data?: string;
    error?: string;
    actorName?: string;
    actorCharacterId?: string;
    continueConversation?: boolean;
    persistToHistory?: boolean;
    userNotice?: string;
    /** The result already has its own record in the chat (a pet interaction);
     *  no separate tool-notice line is added. */
    quiet?: boolean;
    pendingApproval?: boolean;
    pendingRequest?: MemoryWriteRequest;
    mediaAttachments?: MediaAttachment[];
};

import { extractBase64Blocks, storeMediaBase64, storeMediaBlob, detectMediaType, MEDIA_STORE_PROTOCOL } from "./media-cache-storage";

const MAX_RESULT_LENGTH = 2000;
const PROXY_URL = "/api/tool-proxy";

const MIN_B64_MEDIA_LENGTH = 500;

async function replaceBase64WithRefs(text: string, signal?: AbortSignal): Promise<{ text: string; attachments: MediaAttachment[] }> {
    throwIfAborted(signal);
    const blocks = extractBase64Blocks(text);
    if (blocks.length === 0) return { text, attachments: [] };

    const attachments: MediaAttachment[] = [];
    let result = text;
    let offset = 0;

    for (const block of blocks) {
        throwIfAborted(signal);
        if (block.b64.length < MIN_B64_MEDIA_LENGTH) continue;
        try {
            const { ref, category, mime } = await storeMediaBase64(block.b64, block.declaredMime);
            throwIfAborted(signal);
            const placeholder = `${ref} (${mime})`;
            const adjustedStart = block.start + offset;
            result = result.slice(0, adjustedStart) + placeholder + result.slice(adjustedStart + block.fullMatch.length);
            offset += placeholder.length - block.fullMatch.length;
            attachments.push({ type: category, url: ref });
        } catch { /* ignore invalid embedded media */ }
    }

    return { text: result, attachments };
}

// ── Proxy fetch (bypasses CORS) ───────────────

// Combine a caller's abort signal with an internal one (e.g. a per-request timeout)
// so the fetch aborts when either fires.
function combineAbortSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
    if (!a) return b;
    if (!b) return a;
    const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any;
    if (typeof anyFn === "function") return anyFn([a, b]);
    const controller = new AbortController();
    if (a.aborted || b.aborted) {
        controller.abort();
    } else {
        const onAbort = () => controller.abort();
        a.addEventListener("abort", onAbort, { once: true });
        b.addEventListener("abort", onAbort, { once: true });
    }
    return controller.signal;
}

async function proxyFetch(
    url: string,
    options: { method?: string; headers?: Record<string, string>; body?: unknown; signal?: AbortSignal; timeoutMs?: number },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);

    // Optional per-request timeout: abort the client→proxy fetch early so a hanging
    // upstream (slow/unreachable .well-known probe) can't block the whole flow.
    let signal = options.signal;
    let timeoutController: AbortController | undefined;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    if (options.timeoutMs && options.timeoutMs > 0) {
        timeoutController = new AbortController();
        timeoutId = setTimeout(() => timeoutController!.abort(), options.timeoutMs);
        signal = combineAbortSignals(options.signal, timeoutController.signal);
    }

    try {
        const res = await fetch(PROXY_URL, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal,
            body: JSON.stringify({
                url,
                method: options.method || "POST",
                headers: options.headers || {},
                body: options.body,
            }),
        });

        const text = await res.text();
        throwIfAborted(options.signal);

        // Extract forwarded headers
        const headers: Record<string, string> = {};
        const sessionId = res.headers.get("mcp-session-id");
        if (sessionId) headers["mcp-session-id"] = sessionId;
        const wwwAuth = res.headers.get("www-authenticate");
        if (wwwAuth) headers["www-authenticate"] = wwwAuth;

        return { status: res.status, text, headers };
    } finally {
        if (timeoutId) clearTimeout(timeoutId);
    }
}

export async function testBuiltinSearchConnection(
    provider: SearchProviderId,
    apiKey: string,
    baseUrl = "",
): Promise<{ resultCount: number; message: string }> {
    const meta = searchProviderMeta(provider);
    if (!meta.keyOptional && !apiKey.trim()) throw new Error("请先填写 " + meta.keyLabel + "。");
    const request = buildSearchRequest({ provider, apiKey, query: "OpenAI", count: 1, baseUrl });
    const response = await proxyFetch(request.url, { method: request.method, headers: request.headers, body: request.body, timeoutMs: 20000 });
    if (response.status < 200 || response.status >= 300) {
        throw new Error("HTTP " + response.status + "：" + response.text.slice(0, 240));
    }
    const parsed = parseSearchResponse(provider, response.text);
    if (parsed.error) throw new Error(parsed.error);
    return {
        resultCount: parsed.results.length,
        message: parsed.results.length ? "连接成功，已返回 " + parsed.results.length + " 条搜索结果。" : "接口连接成功，但测试关键词没有返回结果。",
    };
}

// 直连模式：浏览器直接请求 MCP（本机/局域网地址服务端代理天然不可达且被 SSRF 防线拦截）。
// 需要 MCP 服务器允许 CORS；仅支持 Streamable HTTP（POST）。
async function directMcpFetch(
    url: string,
    options: { headers?: Record<string, string>; body?: unknown; signal?: AbortSignal },
): Promise<{ status: number; text: string; headers: Record<string, string> }> {
    throwIfAborted(options.signal);
    let res: Response;
    try {
        res = await fetch(url, {
            method: "POST",
            headers: options.headers,
            body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
            signal: options.signal,
        });
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") throw err;
        throw new Error("直连请求失败：无法连接 MCP 服务器，或被浏览器 CORS 拦截。"
            + "请确认服务器已启动、地址端口正确，且允许了跨域（Access-Control-Allow-Origin）。");
    }
    const text = await res.text();
    const headers: Record<string, string> = {};
    const sessionId = res.headers.get("mcp-session-id");
    if (sessionId) headers["mcp-session-id"] = sessionId;
    const wwwAuth = res.headers.get("www-authenticate");
    if (wwwAuth) headers["www-authenticate"] = wwwAuth;
    return { status: res.status, text, headers };
}

function truncate(text: string): string {
    if (text.length > MAX_RESULT_LENGTH) return text.slice(0, MAX_RESULT_LENGTH);
    return text;
}

// ── Parse tool calls from LLM output ──────────

export type ToolFetch = { actor?: string; name: string };

/**
 * Parse ["角色名"获取指令:动作类别名] or [获取指令:动作类别名] tags.
 * Backward compatible with the old 获取工具 wording.
 * Does NOT strip tags from text (raw text preserved in history).
 */
export function parseToolFetches(text: string): ToolFetch[] {
    const results: ToolFetch[] = [];
    const pattern = /\[[""\u201C]?([^""\u201D\]]*?)[""\u201D]?\s*(?:获取指令|获取工具)[:：]\s*([^\]]+?)\s*\]/g;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(text)) !== null) {
        results.push({ actor: match[1]?.trim() || undefined, name: match[2].trim() });
    }
    return results;
}

export type ToolCall = {
    name: string;
    args: Record<string, unknown>;
    actor?: string;
};

type ParsedToolCallSpan = {
    start: number;
    end: number;
    actor?: string;
    name: string;
    argsRaw: string;
};

function cleanToolActor(raw: string): string | undefined {
    const actor = raw.trim().replace(/^["“]+|["”]+$/g, "").trim();
    return actor || undefined;
}

function parseToolArgsJson(raw: string): Record<string, unknown> | null {
    const trimmed = raw.trim();
    const parseObject = (text: string): Record<string, unknown> | null => {
        try {
            const parsed = JSON.parse(text) as unknown;
            if (typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)) {
                return parsed as Record<string, unknown>;
            }
        } catch { /* try fallback below */ }
        return null;
    };
    return parseObject(trimmed) || parseObject(trimmed.replace(/'/g, '"'));
}

function parseToolCallAt(text: string, start: number): ParsedToolCallSpan | null {
    if (text[start] !== "[") return null;

    let opener = -1;
    for (let i = start + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (ch === "\n" || ch === "]") return null;
        if (ch === "(" || ch === "（") {
            opener = i;
            break;
        }
    }
    if (opener < 0) return null;

    const header = text.slice(start + 1, opener).trim();
    const actionMatch = /^(.*?)\s*(?:执行动作|工具调用)\s*[:：]\s*(.+)$/.exec(header);
    if (!actionMatch) return null;

    const actor = cleanToolActor(actionMatch[1] || "");
    const name = actionMatch[2].trim();
    if (!name) return null;

    let depth = 1;
    let quote: '"' | "'" | null = null;
    let escaped = false;
    for (let i = opener + 1; i < text.length; i += 1) {
        const ch = text[i];
        if (quote) {
            if (escaped) {
                escaped = false;
            } else if (ch === "\\") {
                escaped = true;
            } else if (ch === quote) {
                quote = null;
            }
            continue;
        }

        if (ch === "\"" || ch === "'") {
            quote = ch;
            continue;
        }
        if (ch === "]" && depth === 1) {
            const argsRaw = text.slice(opener + 1, i);
            if (parseToolArgsJson(argsRaw)) {
                return {
                    start,
                    end: i + 1,
                    actor,
                    name,
                    argsRaw,
                };
            }
            continue;
        }
        if (ch === "(" || ch === "（") {
            depth += 1;
            continue;
        }
        if (ch !== ")" && ch !== "）") continue;

        depth -= 1;
        if (depth !== 0) continue;

        let closeBracket = i + 1;
        while (closeBracket < text.length && /\s/.test(text[closeBracket])) closeBracket += 1;
        if (text[closeBracket] !== "]") return null;

        return {
            start,
            end: closeBracket + 1,
            actor,
            name,
            argsRaw: text.slice(opener + 1, i),
        };
    }

    return null;
}

export function findToolCallEnd(text: string, start: number): number | null {
    return parseToolCallAt(text, start)?.end ?? null;
}

export function parseToolCalls(text: string): { cleanText: string; toolCalls: ToolCall[] } {
    const toolCalls: ToolCall[] = [];
    const spans: ParsedToolCallSpan[] = [];

    let pos = 0;
    while (pos < text.length) {
        const start = text.indexOf("[", pos);
        if (start < 0) break;
        const span = parseToolCallAt(text, start);
        if (!span) {
            pos = start + 1;
            continue;
        }
        const args = parseToolArgsJson(span.argsRaw) || {};
        toolCalls.push({ name: span.name, args, actor: span.actor });
        spans.push(span);
        pos = span.end;
    }

    let cleanText = "";
    let cursor = 0;
    for (const span of spans) {
        cleanText += text.slice(cursor, span.start);
        cursor = span.end;
    }
    cleanText += text.slice(cursor);
    cleanText = cleanText.replace(/\n{3,}/g, "\n\n").trim();
    return { cleanText, toolCalls };
}

// ── Execute tool calls (unified entry) ────────

export async function executeToolCalls(toolCalls: ToolCall[], context?: ToolExecutionContext): Promise<ToolResult[]> {
    throwIfAborted(context?.signal);
    // Life tools read and write one shared snapshot. Serialize those calls to prevent
    // concurrent invitations/schedule changes from overwriting one another, while keeping
    // independent non-life tools parallel. Results stay aligned with the model's call order.
    const results = new Array<ToolResult>(toolCalls.length);
    const independentCalls = toolCalls
        .map((call, index) => ({ call, index }))
        .filter(item => !isLifeToolName(item.call.name));
    await Promise.all(independentCalls.map(async ({ call, index }) => {
        throwIfAborted(context?.signal);
        results[index] = await executeSingleToolCall(call, context, { depth: 0 });
    }));
    for (let index = 0; index < toolCalls.length; index++) {
        const call = toolCalls[index];
        if (!isLifeToolName(call.name)) continue;
        throwIfAborted(context?.signal);
        results[index] = await executeSingleToolCall(call, context, { depth: 0 });
    }
    if ((context?.appId === "chat" || context?.appId === "group_chat") && context.characterId && typeof window !== "undefined") {
        try {
            let life = loadVirtualLifeState();
            if (life.settings.enabled) {
                const characterName = loadCharacters().find(character => character.id === context.characterId)?.name ?? "角色";
                let changed = false;
                for (let index = 0; index < toolCalls.length; index++) {
                    const call = toolCalls[index];
                    if (isLifeToolName(call.name)) continue; // Life tools record their own richer event.
                    const result = results[index];
                    const detail = result?.success === false
                        ? "调用未成功：" + (result.error || "工具返回失败")
                        : "角色在消息互动中执行了该工具。";
                    life = appendLifeTimelineEntry(life, {
                        category: "tool",
                        title: characterName + "调用了" + call.name + "工具",
                        details: detail,
                        actorId: context.characterId,
                        actorName: characterName,
                    });
                    changed = true;
                }
                if (changed) saveVirtualLifeState(life);
            }
        } catch {
            // Tool execution must not fail because optional Life timeline logging failed.
        }
    }
    return results;
}

type ToolExecutionHint = {
    depth: number;
    toolType?: CompositeToolStep["toolType"];
    toolId?: string;
    serverId?: string;
};

const MAX_COMPOSITE_DEPTH = 2;

function buildToolNameMacroContext(context?: ToolExecutionContext) {
    const characterName = context?.characterId
        ? loadCharacters().find(character => character.id === context.characterId)?.name
        : undefined;
    const userName =
        resolveUserIdentity(context?.characterId, context?.appId)?.name
        || resolveUserIdentity(undefined, context?.appId)?.name
        || "用户";
    return { characterName, userName };
}

/**
 * Recover native provider names when they leak across a text-protocol or persisted
 * reality-bridge boundary. The registry is rebuilt from the same enabled-tool
 * snapshot and registration order used by buildNativeChatTools; no suffix stripping
 * or guessed tool-name matching is allowed.
 */
function resolveNativeToolCall(call: ToolCall, context?: ToolExecutionContext): ToolCall {
    const requested = call.name.trim();
    if (!/^action_?[a-z0-9]{1,16}$/i.test(requested)) return call;

    const enabledTools = getEnabledTools(context?.appId ?? "chat");
    if (enabledTools.length === 0) return call;
    const macroContext = buildToolNameMacroContext(context);
    const expandedSourceIds = new Set(
        context?.sessionId
            ? loadChatSessions().find(session => session.id === context.sessionId)?.nativeExpandedToolSourceIds || []
            : [],
    );
    const usedNames = new Set<string>();
    const aliases = new Map<string, string>();

    const expandedName = (name: string) => expandToolNameMacros(name, macroContext);
    const register = (displayName: string, canonicalName: string) => {
        const nativeName = makeNativeToolName(expandedName(displayName), usedNames);
        aliases.set(nativeName, canonicalName);
    };
    const reserveLoader = (sourceKey: string, displayName: string) => {
        makeNativeToolName(`load_${sourceKey}_${expandedName(displayName)}_tools`, usedNames);
    };
    const sourceKey = (tool: { source: string; sourceId: string }) => `${tool.source}:${tool.sourceId}`;

    // First pass mirrors the initial native-tool registration order, including loader
    // names because they participate in collision suffix allocation.
    for (const tool of enabledTools) {
        const capability = tool.source === "internal" ? getInternalCapability(tool.sourceId) : undefined;
        const subTools = capability ? getInternalCapabilitySubToolDefinitions(capability) : [];
        const isSingle = tool.source === "life"
            || tool.source === "rest"
            || tool.source === "composite"
            || tool.source === "custom_app"
            || (tool.source === "internal" && subTools.length === 0);
        if (isSingle) {
            register(tool.name, tool.name);
        } else {
            reserveLoader(sourceKey(tool), tool.name);
        }
    }

    // Second pass mirrors expanded package/sub-tool registration. Only packages
    // actually expanded in this chat session contribute names and collision suffixes.
    for (const tool of enabledTools) {
        const key = sourceKey(tool);
        if (tool.source === "rest_package" && expandedSourceIds.has(key)) {
            for (const child of tool.restTools || []) register(child.name, child.name);
        } else if (tool.source === "composite_package" && expandedSourceIds.has(key)) {
            for (const child of tool.compositeTools || []) register(child.name, child.name);
        } else if (tool.source === "mcp_server" && expandedSourceIds.has(key)) {
            for (const child of tool.mcpTools || []) register(child.name, child.name);
        } else if (tool.source === "custom_app_package" && expandedSourceIds.has(key)) {
            for (const child of tool.customAppTools || []) register(child.name, child.name);
        } else if (tool.source === "internal") {
            const capability = getInternalCapability(tool.sourceId);
            const subTools = capability ? getInternalCapabilitySubToolDefinitions(capability) : [];
            for (const child of subTools) register(child.name, child.name);
        }
    }

    const exact = aliases.get(requested) || aliases.get(requested.toLowerCase());
    if (exact) return { ...call, name: exact };

    // Some providers strip underscores from function names. Accept that variant only
    // when it identifies exactly one registered native name; never remove collision
    // suffixes or guess between multiple tools.
    const compact = requested.toLowerCase().replace(/_/g, "");
    const matches = [...aliases.entries()]
        .filter(([nativeName]) => nativeName.toLowerCase().replace(/_/g, "") === compact)
        .map(([, canonicalName]) => canonicalName);
    const uniqueMatches = [...new Set(matches)];
    return uniqueMatches.length === 1 ? { ...call, name: uniqueMatches[0] } : call;
}

/**
 * 把模型泄漏到文本协议里的原生名（action_xxxx）解析回中文显示名。
 * 仅用于「正在…」这类状态文案；解析不到时原样返回，不改变执行链。
 */
export function resolveToolCallDisplayName(name: string, context?: ToolExecutionContext): string {
    const requested = String(name || "").trim();
    if (!requested) return name;
    return resolveNativeToolCall({ name: requested, args: {} }, context).name || requested;
}

async function executeSingleToolCall(
    call: ToolCall,
    context: ToolExecutionContext | undefined,
    hint: ToolExecutionHint,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    call = resolveNativeToolCall(call, context);
    const preferredType = hint.toolType && hint.toolType !== "auto" && hint.toolType !== "script" ? hint.toolType : undefined;
    const restTools = loadRestTools();
    const restPackages = loadRestToolPackages();
    const restPackageIds = new Set(restPackages.map(pkg => pkg.id));
    const enabledRestPackageIds = new Set(restPackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const compositeTools = loadCompositeTools();
    const compositePackages = loadCompositeToolPackages();
    const compositePackageIds = new Set(compositePackages.map(pkg => pkg.id));
    const enabledCompositePackageIds = new Set(compositePackages.filter(pkg => pkg.enabled).map(pkg => pkg.id));
    const mcpServers = loadMcpServers();
    const nameMacroContext = buildToolNameMacroContext(context);

    const tryInternal = async () => {
        const internalResult = await executeInternalTool(call, context);
        return internalResult ? normalizeInternalToolResult(internalResult) : null;
    };

    const tryRest = () => {
        const restTool = restTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !restPackageIds.has(t.packageId) || enabledRestPackageIds.has(t.packageId))
        ));
        if (restTool) return executeRestTool(restTool, call.args, context?.signal);
        return null;
    };

    const tryMcp = () => {
        for (const server of mcpServers) {
            if (!server.enabled || !server.discoveredTools) continue;
            if (hint.serverId && server.id !== hint.serverId) continue;
            if (server.discoveredTools.find(t => t.name === call.name)) {
                return executeMcpTool(server, call.name, call.args, context?.signal);
            }
        }
        return null;
    };

    const tryComposite = () => {
        const compositeTool = compositeTools.find(t => (
            t.enabled
            && (!hint.toolId || t.id === hint.toolId)
            && toolNameMatches(t.name, call.name, nameMacroContext)
            && (!t.packageId || !compositePackageIds.has(t.packageId) || enabledCompositePackageIds.has(t.packageId))
        ));
        if (compositeTool) return executeCompositeTool(compositeTool, call.args, context, hint.depth);
        return null;
    };
    const tryCustomApp = () => executeCustomAppToolCall(call, context, nameMacroContext);
    const tryLife = () => executeLifeToolCall(call, context);

    // 生活工具现在对外用中文名（内部 ID 仍是 life_*），不能再靠前缀判断。
    // executeLifeToolCall 对非生活工具会立即返回 null，所以这里可以安全地先试。
    const lifeResult = await tryLife();
    if (lifeResult) return lifeResult;

    if (preferredType === "internal") {
        const result = await tryInternal();
        return result || { name: call.name, success: false, error: "动作未找到" };
    }
    if (preferredType === "rest") return tryRest() || { name: call.name, success: false, error: "动作未找到" };
    if (preferredType === "mcp") return tryMcp() || { name: call.name, success: false, error: "动作未找到" };
    if (preferredType === "composite") return tryComposite() || { name: call.name, success: false, error: "动作未找到" };

    const internalResult = await tryInternal();
    throwIfAborted(context?.signal);
    if (internalResult) return internalResult;

    const restResult = tryRest();
    if (restResult) return restResult;

    const compositeResult = tryComposite();
    if (compositeResult) return compositeResult;

    const mcpResult = tryMcp();
    if (mcpResult) return mcpResult;

    const customAppResult = await tryCustomApp();
    throwIfAborted(context?.signal);
    if (customAppResult) return customAppResult;

    return { name: call.name, success: false, error: "动作未找到" };
}

type CompositeStepResult = {
    name: string;
    success: boolean;
    data?: string;
    json?: unknown;
    error?: string;
    userNotice?: string;
};

function tryParseCompositeJson(text: string | undefined): unknown {
    if (!text?.trim()) return undefined;
    try {
        return JSON.parse(text);
    } catch {
        return undefined;
    }
}

function resolveCompositePath(path: string, scope: Record<string, unknown>): unknown {
    const parts = path.split(".").map(part => part.trim()).filter(Boolean);
    let current: unknown = scope;
    for (const part of parts) {
        if (current && typeof current === "object" && part in current) {
            current = (current as Record<string, unknown>)[part];
        } else {
            return "";
        }
    }
    return current ?? "";
}

function renderCompositeString(value: string, scope: Record<string, unknown>): unknown {
    const whole = value.match(/^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/);
    if (whole) return resolveCompositePath(whole[1], scope);
    return value.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, path: string) => {
        const resolved = resolveCompositePath(path, scope);
        if (resolved === undefined || resolved === null) return "";
        if (typeof resolved === "string") return resolved;
        try {
            return JSON.stringify(resolved);
        } catch {
            return String(resolved);
        }
    });
}

function renderCompositeValue(value: unknown, scope: Record<string, unknown>): unknown {
    if (typeof value === "string") return renderCompositeString(value, scope);
    if (Array.isArray(value)) return value.map(item => renderCompositeValue(item, scope));
    if (value && typeof value === "object") {
        const result: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
            result[key] = renderCompositeValue(child, scope);
        }
        return result;
    }
    return value;
}

function renderCompositeArgs(template: string | undefined, scope: Record<string, unknown>): Record<string, unknown> {
    if (!template?.trim()) return {};
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("组合步骤 argsTemplate 必须是合法 JSON");
    }
    const rendered = renderCompositeValue(parsed, scope);
    if (!rendered || typeof rendered !== "object" || Array.isArray(rendered)) {
        throw new Error("组合步骤 argsTemplate 渲染后必须是对象");
    }
    return rendered as Record<string, unknown>;
}

function formatCompositeDefaultOutput(stepResults: CompositeStepResult[]): string {
    return stepResults.map((result, index) => {
        const body = result.success ? (result.data || result.userNotice || "执行成功") : (result.error || result.userNotice || "执行失败");
        return `步骤 ${index + 1}「${result.name}」${result.success ? "成功" : "失败"}：${body}`;
    }).join("\n\n");
}

function stringifyCompositeScriptReturn(value: unknown): string {
    if (value === undefined) return "";
    if (typeof value === "string") return value;
    try {
        return JSON.stringify(value, null, 2);
    } catch {
        return String(value);
    }
}

async function executeCompositeScriptStep(
    tool: CompositeToolConfig,
    step: CompositeToolStep,
    stepArgs: Record<string, unknown>,
    scope: Record<string, unknown>,
): Promise<ToolResult> {
    const script = step.script?.trim();
    if (!script) {
        return { name: step.name || step.saveAs || "脚本步骤", success: false, error: "script 不能为空" };
    }

    try {
        const AsyncFunction = Object.getPrototypeOf(async function () { /* noop */ }).constructor as {
            new (...args: string[]): (...values: unknown[]) => Promise<unknown>;
        };
        const runner = new AsyncFunction("input", "steps", "last", "args", "context", script);
        const value = await runner(
            scope.input,
            scope.steps,
            scope.last,
            stepArgs,
            {
                toolId: tool.id,
                toolName: tool.name,
                stepId: step.id,
                stepName: step.name || step.saveAs || "脚本步骤",
                saveAs: step.saveAs,
            },
        );
        return {
            name: step.name || step.saveAs || "脚本步骤",
            success: true,
            data: truncate(stringifyCompositeScriptReturn(value)),
        };
    } catch (err) {
        const error = err instanceof Error ? (err.stack || err.message) : String(err);
        return {
            name: step.name || step.saveAs || "脚本步骤",
            success: false,
            error,
        };
    }
}

async function executeCompositeTool(
    tool: CompositeToolConfig,
    args: Record<string, unknown>,
    context: ToolExecutionContext | undefined,
    depth: number,
): Promise<ToolResult> {
    throwIfAborted(context?.signal);
    const toolDisplayName = expandToolNameMacros(tool.name, buildToolNameMacroContext(context));
    if (depth >= MAX_COMPOSITE_DEPTH) {
        return { name: toolDisplayName, success: false, error: "组合工具嵌套层级过深" };
    }
    if (!Array.isArray(tool.steps) || tool.steps.length === 0) {
        return { name: toolDisplayName, success: false, error: "组合工具没有配置步骤" };
    }

    const steps: Record<string, CompositeStepResult> = {};
    const stepResults: CompositeStepResult[] = [];
    const mediaAttachments: MediaAttachment[] = [];
    let last: CompositeStepResult = { name: "", success: true, data: "" };

    try {
        for (let index = 0; index < tool.steps.length; index += 1) {
            throwIfAborted(context?.signal);
            const step = tool.steps[index];
            const scope = { input: args, last, steps };
            const stepArgs = renderCompositeArgs(step.argsTemplate, scope);
            let result: ToolResult;
            if (step.toolType === "script") {
                result = await executeCompositeScriptStep(tool, step, stepArgs, scope);
            } else {
                if (!step.toolName?.trim()) throw new Error(`步骤 ${index + 1} 缺少 toolName`);
                result = await executeSingleToolCall(
                    { name: step.toolName.trim(), args: stepArgs },
                    context,
                    {
                        depth: depth + 1,
                        toolType: step.toolType,
                        toolId: step.toolId,
                        serverId: step.serverId,
                    },
                );
            }
            throwIfAborted(context?.signal);
            const stored: CompositeStepResult = {
                name: result.name,
                success: result.success,
                data: result.data,
                json: tryParseCompositeJson(result.data),
                error: result.error,
                userNotice: result.userNotice,
            };
            const key = step.saveAs?.trim() || step.id || `step${index + 1}`;
            steps[key] = stored;
            last = stored;
            stepResults.push(stored);
            mediaAttachments.push(...(result.mediaAttachments || []));
            if (!result.success) {
                return {
                    name: toolDisplayName,
                    success: false,
                    error: `步骤 ${index + 1}「${step.toolType === "script" ? (step.name || step.saveAs || "脚本步骤") : step.toolName}」失败：${result.error || result.userNotice || "未知错误"}`,
                    mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
                };
            }
        }

        const scope = { input: args, last, steps };
        const renderedOutput = tool.outputTemplate?.trim()
            ? renderCompositeString(tool.outputTemplate, scope)
            : formatCompositeDefaultOutput(stepResults);
        const output = typeof renderedOutput === "string"
            ? renderedOutput
            : JSON.stringify(renderedOutput, null, 2);
        return {
            name: toolDisplayName,
            success: true,
            data: truncate(output),
            userNotice: `${toolDisplayName}完成`,
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    } catch (err) {
        if (isAbortError(err)) throw err;
        return {
            name: toolDisplayName,
            success: false,
            error: err instanceof Error ? err.message : String(err),
            mediaAttachments: mediaAttachments.length > 0 ? mediaAttachments : undefined,
        };
    }
}

function normalizeInternalToolResult(result: ToolResult): ToolResult {
    return {
        ...result,
        continueConversation: true,
        persistToHistory: true,
    };
}

async function executeInternalTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult | null> {
    if (["翻看备忘录","阅读备忘录","新建备忘录","修改备忘录","整理待办","整理档案盒","翻阅归档","删除备忘录","完成备忘录维护"].includes(call.name)) return executeMemoTool(call, context);
    if (isCharacterEconomyToolName(call.name)) return executeCharacterEconomyTool(call, context);
    if (isAnonymousQaToolName(call.name)) return executeAnonymousQaTool(call, context);
    if (isAppLockToolName(call.name)) return executeAppLockTool(call, context);
    if (isCharacterMusicToolName(call.name)) return executeCharacterMusicTool(call, context);
    if (isDualPetToolName(call.name)) return executeDualPetTool(call, context);
    if (isNoteWallToolName(call.name)) return executeNoteWallTool(call, context);
    if (isPhotoWallToolName(call.name)) return executePhotoWallTool(call, context);
    if (isMusicControlToolName(call.name)) return executeMusicControlTool(call, context);
    if (isCalendarToolName(call.name)) return executeCalendarTool(call, context);
    if (isLocalDataToolName(call.name)) return executeLocalDataTool(call);
    if (isToolboxManagementToolName(call.name)) return executeToolboxManagementTool(call);
    if (call.name === "发送文件") return executeSendFileTool(call);
    if (call.name === "角色电脑") return executeAgentComputerTool(call, context);
    // 内置工具必须排在用户自定义的现实桥动作**之前**：
    // 用户完全可能把快捷动作也命名成「查看手机状态」，若让现实桥先匹配，
    // 内置工具就永远调不到（被同名的用户动作影子覆盖），而且表现是
    // 「调了但行为不对」——极难排查。宁可让用户起名时就被拦住（见现实桥的保留名校验）。
    if (call.name === "查看手机状态") return executePerceptionReadTool(call, context);
    if (call.name === "操作手机设备") return executeDeviceActionTool(call, context);
    if (call.name === "查看系统日程") return executeSystemCalendarReadTool(call);
    if (call.name === "写入系统日历") return executeSystemCalendarWriteTool(call);
    if (call.name === "在桌面留句话") return executePhoneWidgetTool(call, context);
    if (call.name === "请求看屏幕") return executeCheckInRequestTool(call, context);
    if (isRealityBridgeRuleToolName(call.name)) return executeRealityBridgeRuleTool(call, context);
    if (isRealityBridgeToolName(call.name)) return executeRealityBridgeTool(call, context);
    if (call.name === "稍后主动联系" || call.name === "设置定时醒来") return executeTimedWakeTool(call, context);

    if (call.name !== "写入记忆") return null;

    const capability = getInternalCapability(MEMORY_WRITE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "写入记忆能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "写入记忆能力未启用",
        };
    }

    return executeMemoryWriteTool(call.args, capability, context);
}

async function executeMemoTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(MEMO_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") return { name: call.name, success: false, error: "备忘录能力未启用" };
    if (context?.appId !== "chat" || !context.characterId) return { name: call.name, success: false, error: "备忘录工具仅允许在一对一私聊中使用" };
    const owner = { type: "character" as const, id: context.characterId };
    try {
        const memo = await import("./memo-archive-storage");
        const own = await memo.loadMemoArchive(owner, "all");
        const shared = await memo.readSharedMemoNotes(context.characterId);
        const all = [...own.notes.filter(n => !n.deletedAt && !n.archived), ...shared.filter(n => !n.archived)];
        const noteId = String(call.args?.noteId ?? "");
        if (call.name === "翻看备忘录") {
            const q = String(call.args?.query ?? "").trim().toLowerCase();
            const limit = Math.max(1, Math.min(30, Number(call.args?.limit) || 12));
            const rows = all.filter(n => !q || (n.title + n.body + n.tags.join(" ")).toLowerCase().includes(q)).slice(0, limit);
            return { name: call.name, success: true, data: rows.length ? rows.map(n => `noteId=${n.id}；标题=${n.title}；摘要=${n.body.slice(0,100)}；标签=${n.tags.join("、")}；来源=${n.owner.type==="user"?"用户分享（只读）":"我的档案"}`).join("\n") : "没有找到相关备忘录。" };
        }
        if (call.name === "阅读备忘录") {
            const n = all.find(x => x.id === noteId); if (!n) return { name: call.name, success: false, error: "备忘录不存在或未向你分享" };
            return { name: call.name, success: true, data: `标题：${n.title}\n正文：\n${n.body}\n待办：\n${n.todos.map(t=>(t.done?"[x] ":"[ ] ")+t.text).join("\n")}` };
        }
        if (call.name === "新建备忘录") {
            const title = String(call.args?.title ?? "").trim(), body = String(call.args?.body ?? "");
            if (!title || !body) return { name: call.name, success: false, error: "新建备忘录需要 title 和 body" };
            const duplicate = own.notes.find(n => !n.deletedAt && n.title.trim().toLowerCase() === title.toLowerCase());
            if (duplicate) return { name: call.name, success: false, error: `已存在同名备忘录 noteId=${duplicate.id}，请先阅读或修改，不要重复创建。` };
            const n = await memo.saveMemoNote(owner, { title, body, tags: Array.isArray(call.args?.tags) ? call.args.tags.map(String) : [] });
            return { name: call.name, success: true, data: `已创建备忘录：${n.title}（noteId=${n.id}）` };
        }
        if (call.name === "修改备忘录") {
            const n = own.notes.find(x => x.id === noteId && !x.deletedAt); if (!n) return { name: call.name, success: false, error: "只能修改自己的备忘录；用户分享内容只读。" };
            const nextBody = call.args?.body === undefined ? n.body : call.args?.append === true ? n.body + "\n" + String(call.args.body) : String(call.args.body);
            const updated = await memo.saveMemoNote(owner, { ...n, title: call.args?.title === undefined ? n.title : String(call.args.title), body: nextBody });
            return { name: call.name, success: true, data: `已更新：${updated.title}` };
        }
        if (call.name === "整理待办") {
            if (call.args?.items !== undefined || call.args?.text) {
                const rawItems = Array.isArray(call.args?.items) ? call.args.items : [call.args?.text];
                const items = rawItems.map((item: unknown) => typeof item === "string" ? item : item && typeof item === "object" ? String((item as {text?:unknown}).text ?? "") : "").filter((item: string) => item.trim());
                if (!items.length) return { name: call.name, success: false, error: "items 至少需要包含一条有效 text" };
                const result = await memo.appendMemoTodos(owner, noteId || undefined, items);
                return { name: call.name, success: true, data: `已批量整理待办，当前共 ${result.count} 项。新增事项已追加，原有事项不会被覆盖。` };
            }
            const n = own.notes.find(x => x.id === noteId && !x.deletedAt); if (!n) return { name: call.name, success: false, error: "更新已有待办时需要有效 noteId。" };
            const todos = call.args?.todoId ? n.todos.map(t => t.id === call.args.todoId ? { ...t, done: call.args?.done !== false, completedAt: call.args?.done === false ? undefined : Date.now() } : t) : n.todos;
            await memo.saveMemoNote(owner, { ...n, todos });
            return { name: call.name, success: true, data: `待办已更新。未完成 ${todos.filter(t=>!t.done).length} 项。` };
        }
        if (call.name === "整理档案盒") {
            if (call.args?.action === "rename" && call.args?.folderId) {
                await memo.updateMemoFolder(String(call.args.folderId), owner, { name: String(call.args.name ?? "") });
                return { name: call.name, success: true, data: "档案盒已重命名。" };
            }
            const folder = await memo.createMemoFolder(owner, String(call.args?.name ?? ""));
            return { name: call.name, success: true, data: `已创建档案盒 ${folder.name}（folderId=${folder.id}）` };
        }
        if (call.name === "翻阅归档") {
            const rows = own.notes.filter(n => n.archived && !n.deletedAt).slice(0, Math.max(1, Math.min(30, Number(call.args?.limit)||12)));
            return { name: call.name, success: true, data: rows.map(n=>`noteId=${n.id}；${n.title}；${n.body.slice(0,100)}`).join("\n") || "暂无归档内容。" };
        }
        if (call.name === "完成备忘录维护") {
            const ids = Array.isArray(call.args?.reviewedNoteIds) ? call.args.reviewedNoteIds.map(String) : [];
            const summary = String(call.args?.summary ?? "");
            const changes = Array.isArray(call.args?.changes) ? call.args.changes.map(String) : [];
            const record = await memo.recordMemoMaintenanceResult(context.characterId, ids, summary, changes);
            return { name: call.name, success: true, data: `维护结果已保存：检查 ${record.reviewedNoteIds.length} 条手记，${record.changes.length ? "实际变更 " + record.changes.length + " 项" : "无需修改"}。未检查的手记仍保留待维护状态。` };
        }
        if (call.name === "删除备忘录") {
            await memo.moveMemoToRecycleBin(noteId, owner);
            return { name: call.name, success: true, data: "已移入回收站，可在私人档案室恢复或永久删除。" };
        }
        return { name: call.name, success: false, error: "未知备忘录动作" };
    } catch (error) {
        return { name: call.name, success: false, error: error instanceof Error ? error.message : String(error) };
    }
}

/**
 * 角色主动请求看一眼用户屏幕。
 *
 * 与「查看手机状态」的分工：那个读电量/网络这类状态数据、不打扰用户；
 * 这个会在用户屏幕上**弹一个确认框**，是打扰性动作，必须用户当场点头才看得到。
 * 所以用户没开启查岗能力时角色完全看不到这个工具。
 */
async function executeCheckInRequestTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CHECK_IN_REQUEST_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「请求看屏幕」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "看屏幕能力未启用",
        };
    }
    if (!context?.characterId) {
        return { name: call.name, success: false, error: "这个动作需要在角色会话里使用" };
    }

    try {
        // 动态引入：截屏模块牵到聊天与追问服务，静态引入容易与这里成环。
        const { requestCheckInForTool } = await import("./screenshot");
        const outcome = await requestCheckInForTool(context.characterId);
        return {
            name: call.name,
            success: outcome.ok,
            // 两种情况都要把话交回给模型：成功的要它接着点评，
            // 被拒/失败的要它自然接话——所以都走 data，而不是把拒绝当 error 让它重试。
            data: outcome.message,
            ...(outcome.accepted ? { userNotice: "看了看你的屏幕" } : {}),
        };
    } catch (err) {
        return {
            name: call.name,
            success: false,
            error: err instanceof Error ? err.message : String(err),
        };
    }
}

/**
 * 角色在用户桌面小组件里留一句话。
 *
 * 与「往聊天里发消息」的关键差别：用户**不用打开 App** 就能看到，
 * 所以措辞要像随手写下的状态，而不是打招呼。
 * 落款用角色名，头像沿用上一次的（生图很慢，不在这个动作里做）。
 */
async function executePhoneWidgetTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(PHONE_WIDGET_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「在桌面留句话」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "桌面留话能力未启用",
        };
    }
    if (!context?.characterId) {
        return { name: call.name, success: false, error: "这个动作需要在角色会话里使用" };
    }
    const config = loadWidgetConfig();
    if (!config.enabled) {
        return {
            name: call.name,
            success: false,
            error: "TA 还没有开启桌面小组件（设置 → 桌面小组件）",
        };
    }

    // 参数健壮化：模型偶尔会把 text 包进代码围栏/引号，或用 content/message 传参——
    // 都接住并清理，不要一遇到就「需要 text 参数」报错。
    const rawText = String(call.args?.text ?? call.args?.content ?? call.args?.message ?? "");
    const text = rawText
        .replace(/^```(?:json|text|markdown)?\s*/i, "")
        .replace(/```\s*$/i, "")
        .trim()
        .replace(/^["「『“]|["」』”]$/g, "")
        .slice(0, 300);
    if (!text) return { name: call.name, success: false, error: "需要 text 参数：要留在桌面上的那句话（60 字内效果最好）" };
    const status = String(call.args?.status ?? "").replace(/^["「『“]|["」』”]$/g, "").trim().slice(0, 30);
    // 可选：指定写入哪个桌面实例（设置 → 桌面小组件里创建的独立配置）。
    // 不传时写默认实例——多实例用户可以让不同小组件显示不同角色/不同内容。
    const profileId = String(call.args?.profileId ?? call.args?.instance ?? "").trim();

    const character = loadCharacters().find(item => item.id === context.characterId);
    const userName = resolveUserIdentity(context.characterId, context.appId)?.name || "用户";

    // 配了生图且用户开了开关时，顺带换一张配当前状态的头像。
    // 失败/没配都静默沿用旧头像——不能因为头像让「留话」整体失败。
    const previousData = profileId ? loadWidgetProfileData(profileId) ?? loadWidgetData() : loadWidgetData();
    let avatar = previousData?.avatar ?? "";
    if (config.useGeneratedAvatar && canGenerateAvatar() && character) {
        const generated = await generateWidgetAvatar(character, status, text, context.signal);
        if (generated) avatar = generated;
    }

    const widgetData: WidgetData = {
        characterId: context.characterId,
        text,
        status,
        avatar,
        updatedAt: new Date().toISOString(),
        source: "tool",
    };

    try {
        if (profileId) {
            const profile = loadWidgetProfiles().find(item => item.id === profileId);
            if (!profile) {
                return { name: call.name, success: false, error: `没有找到桌面实例 ${profileId}；可在设置 → 桌面小组件查看已有实例 ID` };
            }
            saveWidgetProfileData(profileId, widgetData);
            const html = injectWidgetCss(
                renderWidgetHtml(profile.template, loadWidgetProfileData(profileId)!, character?.name ?? "角色", userName),
                profile.customCss,
            );
            const pushed = pushWidgetProfileHtml(profileId, html, { widthDp: profile.widthDp, heightDp: profile.heightDp, scale: profile.scale });
            if (!pushed) console.warn("[Widget] 推送独立实例失败（可能是旧壳），内容已保存");
            return {
                name: call.name,
                success: true,
                data: pushed
                    ? "已在桌面实例「" + profile.name + "」留下：「" + text + "」" + (status ? "（状态：" + status + "）" : "")
                    : "内容已保存到桌面实例「" + profile.name + "」，但原生桌面未确认刷新；请检查小组件壳版本或重新打开设置页同步。",
                userNotice: pushed ? "已在桌面实例上留了句话" : "留言已保存，但桌面尚未确认刷新",
            };
        }

        saveWidgetData(widgetData);

        // 立刻推给桌面。没装壳/老壳时这一步失败也无所谓——
        // 内容已经存下了，用户下次打开设置页会看到，装壳后自然同步过去。
        let pushed = false;
        try {
            const html = renderWidgetHtml(config.customTemplate, loadWidgetData()!, character?.name ?? "角色", userName);
            pushed = syncWidgetToNative(html);
        } catch (err) {
            console.warn("[Widget] 推送原生失败", err);
        }

        return {
            name: call.name,
            success: true,
            data: pushed
                ? "已在 TA 的桌面上留下：「" + text + "」" + (status ? "（状态：" + status + "）" : "")
                : "内容已保存，但原生桌面未确认刷新；请检查小组件是否已添加、安卓壳版本是否支持，并重新打开设置页同步。",
            userNotice: pushed ? "已在桌面上留了句话" : "留言已保存，但桌面尚未确认刷新",
        };
    } catch (err) {
        return { name: call.name, success: false, error: err instanceof Error ? err.message : "桌面留话失败" };
    }
}

/** 角色查看用户真实手机的系统日历（只读，且只读摘要字段）。 */
async function executeSystemCalendarReadTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(SYSTEM_CALENDAR_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「系统日历」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "系统日历能力未启用",
        };
    }
    if (!hasCalendarBridge()) {
        return { name: call.name, success: false, error: "当前 App 版本不支持读日历，需要更新安卓壳" };
    }
    // 两道都要过：用户在面板里打开的开关（意图）与系统授予的权限（能力）。
    // 只查权限不够——用户可能授权后又在面板里关掉了，那就不该再读。
    if (!loadSystemCalendarConfig().readEnabled) {
        return {
            name: call.name,
            success: false,
            error: "TA 还没有开启「读取日程」（设置 → 系统日历）",
        };
    }
    if (!hasCalendarReadPermission()) {
        return {
            name: call.name,
            success: false,
            error: "还没有读取日历的权限，需要 TA 去设置里授权",
        };
    }

    const daysAhead = Number(call.args?.daysAhead);
    const daysBack = Number(call.args?.daysBack);
    const events = readSystemCalendarEvents(
        Number.isFinite(daysAhead) ? Math.max(1, Math.min(60, Math.round(daysAhead))) : 7,
        Number.isFinite(daysBack) ? Math.max(0, Math.min(60, Math.round(daysBack))) : 0,
    );
    if (events.length === 0) {
        // 空是正常结果，不是错误：说「没安排」比说「读取失败」准确
        return { name: call.name, success: true, data: "这段时间 TA 的日历里没有安排。" };
    }
    const lines = events.map(event => {
        const when = formatEventTime(event);
        const place = event.location ? ` @ ${event.location}` : "";
        return `- ${when} ${event.title}${place}`;
    });
    return {
        name: call.name,
        success: true,
        data: `TA 的日程（共 ${events.length} 条）：\n${lines.join("\n")}`,
        userNotice: "看了看你的日程",
    };
}

/** 角色把一个重要日子写进用户系统日历。只新增，绝不改删用户已有安排。 */
async function executeSystemCalendarWriteTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(SYSTEM_CALENDAR_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「系统日历」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "系统日历能力未启用",
        };
    }
    if (!hasCalendarBridge()) {
        return { name: call.name, success: false, error: "当前 App 版本不支持写日历，需要更新安卓壳" };
    }
    if (!loadSystemCalendarConfig().writeEnabled) {
        return {
            name: call.name,
            success: false,
            error: "TA 还没有开启「写入日程」（设置 → 系统日历）",
        };
    }
    if (!hasCalendarWritePermission()) {
        return {
            name: call.name,
            success: false,
            error: "还没有写入日历的权限，需要 TA 去设置里授权",
        };
    }

    const title = String(call.args?.title ?? "").trim();
    const date = String(call.args?.date ?? "").trim();
    if (!title || !date) {
        return { name: call.name, success: false, error: "需要 title 和 date 参数" };
    }
    const parsed = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
    if (!parsed) {
        return { name: call.name, success: false, error: "date 需要是 YYYY-MM-DD 格式" };
    }
    const year = Number(parsed[1]);
    const month = Number(parsed[2]);
    const day = Number(parsed[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) {
        return { name: call.name, success: false, error: "日期不合法" };
    }

    const startTime = String(call.args?.startTime ?? "").trim();
    const endTime = String(call.args?.endTime ?? "").trim();
    const note = String(call.args?.note ?? "").trim();

    // 时段事件：起止都给了才当时段，否则按全天。
    // 只给一个时间会让原生侧拿到 0 作为 DTSTART（1970 年），必须在这里拦住。
    let allDay = true;
    let startMillis = 0;
    let endMillis = 0;
    const timePattern = /^(\d{1,2}):(\d{2})$/;
    if (startTime) {
        const startMatch = timePattern.exec(startTime);
        const endMatch = endTime ? timePattern.exec(endTime) : null;
        if (!startMatch || !endMatch) {
            return {
                name: call.name,
                success: false,
                error: "开始和结束时间要一起给，格式 HH:MM",
            };
        }
        const startDate = new Date(year, month - 1, day, Number(startMatch[1]), Number(startMatch[2]));
        const endDate = new Date(year, month - 1, day, Number(endMatch[1]), Number(endMatch[2]));
        if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) {
            return { name: call.name, success: false, error: "时间不合法" };
        }
        if (endDate.getTime() <= startDate.getTime()) {
            return { name: call.name, success: false, error: "结束时间必须晚于开始时间" };
        }
        allDay = false;
        startMillis = startDate.getTime();
        endMillis = endDate.getTime();
    }

    const result = insertSystemCalendarEvent({
        title,
        allDay,
        year,
        month,
        day,
        startMillis,
        endMillis,
        description: note,
    });
    if (!result.ok) {
        return {
            name: call.name,
            success: false,
            error: result.needPermission ? "还没有写入日历的权限，需要 TA 去设置里授权" : result.reason,
            userNotice: "没能写进日历",
        };
    }
    const whenText = allDay ? date : `${date} ${startTime}-${endTime}`;
    return {
        name: call.name,
        success: true,
        data: `已写进 TA 的系统日历：${whenText}「${title}」，到点系统会提醒 TA。`,
        userNotice: `已把「${title}」记进 TA 的日历`,
    };
}

/** 角色主动「看一眼」真实手机。只读，绝不改变用户设备上的任何东西。 */
async function executePerceptionReadTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(PERCEPTION_READ_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「查看手机状态」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "查看手机状态能力未启用",
        };
    }

    const config = loadPerceptionConfig();
    if (!config.enabled) {
        return { name: call.name, success: false, error: "感知功能未开启（现实桥 → 感应）" };
    }

    const characterId = context?.characterId || "";
    const cooldown = checkQueryCooldown(characterId);
    if (!cooldown.allowed) {
        // 冷却拦下不报错，而是明确告诉角色「刚看过」——否则模型会以为自己没调用成功、
        // 立刻重试一次，反而更浪费。剩几秒是让它知道该等多久。
        return {
            name: call.name,
            success: true,
            data: `你刚刚已经看过 TA 的手机了（${cooldown.remainingSeconds} 秒内不必再看）。`
                + "用你上次看到的信息继续就好，不要连查。",
        };
    }

    const status = loadPerceptionStatus();
    if (!status.at) {
        return {
            name: call.name,
            success: false,
            error: hasPerceptionBridge()
                ? "还没采集到手机状态，稍后再试。"
                : "当前环境读不到真实手机状态（需要在安卓 App 内，且壳版本支持）。",
        };
    }

    const focus = typeof call.args?.focus === "string" ? call.args.focus : "";
    const text = describeStatusByFocus(filterStatusBySwitches(status, config), focus);
    if (!text) {
        return { name: call.name, success: true, data: "现在读不到具体信息（可能相关能力被关掉了）。" };
    }
    markQueryPerformed(characterId);
    return { name: call.name, success: true, data: text, userNotice: "看了看你的手机" };
}

/**
 * 角色操作真实设备（手电筒 / 音量 / 亮度 / 勿扰 / 打开应用）。
 *
 * 与感知读取相反：这个**会真的改变用户手机状态**，所以：
 *  - 每个动作都要过逐动作开关（用户在设置里能单独关掉不想要的）；
 *  - 失败必须把原因如实交回给角色，让它转述，而不是笼统报「执行失败」；
 *  - 成功也回一句人话，角色才知道到底做了什么（亮度调到几、音量现在多大）。
 */
async function executeDeviceActionTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(DEVICE_ACTION_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "「操作手机设备」能力未启用（工具箱 → 内置能力）",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "操作手机设备能力未启用",
        };
    }

    const outcome = runDeviceAction(call.args || {});
    if (!outcome.ok) {
        // 失败也 persistToHistory=false：不让一条失败的尝试留在历史里
        // 诱导模型下一轮继续纠结同一个动作。
        //
        // 失败**不**发系统通知：设备上什么都没变，弹一条「操作失败」只会打扰用户。
        // 原因交回角色，由它在对话里自然带一句。
        return {
            name: call.name,
            success: false,
            error: outcome.reason || "设备动作执行失败",
            userNotice: outcome.reason || "设备动作执行失败",
        };
    }

    // 反馈：成功了才通知。userNotice 只会在聊天室里落一条 [执行动作] 消息，
    // 用户在小手机桌面或 App 后台时完全看不到——那正是「神戳戳」。
    // notifyDeviceAction 走的是与角色发消息同一条链路（desktop-shell 统一判断
    // 「是否正在看这个会话」，不是才弹系统通知），所以免打扰规则天然一致。
    try {
        const character = context?.characterId
            ? loadCharacters().find(c => c.id === context.characterId)
            : undefined;
        notifyDeviceAction({
            sessionId: context?.sessionId,
            characterName: character?.name,
            avatar: character?.avatar ?? null,
            message: outcome.message || "已执行",
            action: outcome.action || "",
        });
    } catch (err) {
        // 通知失败绝不能影响动作本身——动作已经真的发生了。
        console.warn("[设备动作] 反馈通知失败", err);
    }

    return {
        name: call.name,
        success: true,
        data: outcome.message || "已执行",
        userNotice: outcome.message || "已执行",
    };
}

function isRealityBridgeToolName(name: string): boolean {
    return name === "查看全部手机数据"
        || loadBridgeShortcutActions().some(item => item.enabled && item.name === name)
        || loadBridgeDataItems().some(item => item.name === name);
}

function formatSnapshotAge(iso?: string): string {
    if (!iso) return "";
    const ms = Date.now() - new Date(iso).getTime();
    if (!Number.isFinite(ms) || ms < 0) return "";
    const min = Math.round(ms / 60_000);
    const label = min < 1 ? "刚刚"
        : min < 60 ? `${min} 分钟前`
        : min < 1440 ? `${Math.round(min / 60)} 小时前`
        : `${Math.round(min / 1440)} 天前`;
    return `（更新于${label}）`;
}

function shortcutResultText(value: unknown): string {
    if (typeof value === "string") return value.trim();
    if (value && typeof value === "object" && !Array.isArray(value)) {
        const record = value as Record<string, unknown>;
        const text = record.text ?? record.message ?? record.value;
        if (typeof text === "string" && text.trim()) return text.trim();
    }
    try {
        return JSON.stringify(value ?? {});
    } catch {
        return String(value ?? "");
    }
}

async function shortcutResultMedia(
    value: unknown,
    commandId: string,
    retainRemote = false,
): Promise<MediaAttachment[] | undefined> {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const record = value as Record<string, unknown>;
    const rawUrl = record.mediaUrl ?? record.imageUrl ?? record.url;
    const url = typeof rawUrl === "string" ? rawUrl.trim() : "";
    if (!/^https?:\/\//i.test(url)) return undefined;
    const rawType = String(record.mediaType ?? record.type ?? "image").toLowerCase();
    const type: MediaAttachment["type"] = rawType === "audio" || rawType === "video" || rawType === "file" ? rawType : "image";
    const managedImage = type === "image" && typeof record.storagePath === "string" && record.storagePath.length > 0;
    let attachmentUrl = url;
    try {
        if (managedImage) {
            const response = await fetch(url, { cache: "no-store" });
            if (response.ok) {
                const blob = await response.blob();
                const mime = response.headers.get("content-type") || blob.type || "image/jpeg";
                if (!mime.toLowerCase().startsWith("image/") || blob.size === 0) {
                    throw new Error("图片响应内容无效。");
                }
                attachmentUrl = await storeMediaBlob(blob, mime, type);
                if (retainRemote) registerShortcutCommandMediaCleanup(commandId, url);
                else deleteShortcutCommandMediaUrl(url);
            } else {
                throw new Error(`图片下载返回 ${response.status}。`);
            }
        }
    } catch (error) {
        if (managedImage) {
            const detail = error instanceof Error ? error.message : String(error);
            throw new Error(`快捷指令图片读取失败：${detail}`);
        }
    }
    return [{ type, url: attachmentUrl, title: typeof record.title === "string" ? record.title.slice(0, 120) : undefined }];
}

function isRealityBridgeRuleToolName(name: string): boolean {
    return name === "查看联动规则"
        || name === "创建联动规则"
        || name === "修改联动规则"
        || name === "设置联动规则启用"
        || name === "删除联动规则";
}

const BRIDGE_RULE_SIGNAL_ALIASES: Record<string, string> = {
    "电量低": "电量偏低",
    "低电量": "电量偏低",
    "电量变低": "电量偏低",
    "充电": "充电开始",
    "插电": "充电开始",
    "拔电": "充电结束",
    "wifi": "连接到 WiFi",
    "wi-fi": "连接到 WiFi",
    "连接wifi": "连接到 WiFi",
    "连接wi-fi": "连接到 WiFi",
    "移动网络": "网络切换到移动网络",
    "流量": "网络切换到移动网络",
    "断网": "网络断开",
    "回家": "回到手机",
    "回到小手机": "回到手机",
    "回来": "回到手机",
    "刷太久": "长时间使用",
    "连续使用": "长时间使用",
    "应用累计": "应用用太久",
    "累计使用": "应用用太久",
    "熬夜": "深夜还醒着",
    "晚睡": "深夜还醒着",
    "第一次打开": "今天第一次打开",
    "每日首次": "今天第一次打开",
    "久未聊天": "很久没聊天",
    "久坐": "久坐不动",
    "睡醒": "睡醒了",
};

function normalizeBridgeRuleSignal(value: unknown): string {
    const raw = String(value ?? "").trim();
    if (!raw) throw new Error("需要 signal（触发信号）");
    if (raw === "*") return "*";
    const exact = REALITY_BRIDGE_SIGNALS.find(signal => signal === raw);
    if (exact) return exact;
    const alias = BRIDGE_RULE_SIGNAL_ALIASES[raw.toLowerCase()];
    if (alias) return alias;
    const loose = REALITY_BRIDGE_SIGNALS.find(signal => raw.includes(signal) || signal.includes(raw));
    if (loose) return loose;
    throw new Error(`不支持的触发信号「${raw}」。可用：${REALITY_BRIDGE_SIGNALS.join("、")}`);
}

function normalizeBridgeRuleAction(value: unknown): "chat" | "notify" | "lockApp" {
    const raw = String(value ?? "").trim();
    if (!raw) throw new Error("需要 action（chat / notify / lockApp）");
    const lower = raw.toLowerCase();
    if (lower === "chat" || /回复|聊天|说话/.test(raw)) return "chat";
    if (lower === "notify" || /通知|提醒/.test(raw)) return "notify";
    if (lower === "lockapp" || /锁/.test(raw)) return "lockApp";
    throw new Error("action 只能是 chat（角色回复）、notify（只发通知）或 lockApp（锁应用）");
}

function bridgeRuleActionLabel(rule: BridgeRule): string {
    if (rule.actions.tool?.name === "锁应用") return "锁应用";
    if (rule.actions.chat?.requestReply) return "角色回复";
    if (rule.actions.chat) return "写入聊天";
    if (rule.actions.notify) return "系统通知";
    if (rule.actions.deviceAction) return "设备动作";
    if (rule.actions.shortcut) return "快捷动作";
    if (rule.actions.memory) return "写入记忆";
    return "其他动作";
}

function bridgeRuleSummary(rule: BridgeRule): string {
    return [
        `id=${rule.id}`,
        `名称=${rule.name}`,
        `信号=${rule.matchType}`,
        `应用=${rule.payloadFilter || "不限"}`,
        `动作=${bridgeRuleActionLabel(rule)}`,
        `冷却=${rule.cooldownMinutes || 0}分钟`,
        `状态=${rule.enabled ? "启用" : "停用"}`,
    ].join("；");
}

function clampBridgeMinutes(value: unknown, fallback: number, min: number, max: number): number {
    const number = Number(value);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, Math.round(number)));
}

function buildBridgeRuleActions(
    action: "chat" | "notify" | "lockApp",
    characterId: string,
    appName: string,
    durationMinutes: number,
): BridgeRule["actions"] {
    if (action === "lockApp") {
        return {
            tool: {
                name: "锁应用",
                args: {
                    // With a named app the native/web executor can match it directly;
                    // otherwise the triggered app is parsed from the signal payload.
                    app: appName || "{payload}",
                    durationMinutes,
                },
                characterId,
            },
        };
    }
    if (action === "notify") return { notify: true };
    return { chat: { characterId, role: "system", requestReply: true } };
}

async function executeRealityBridgeRuleTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(REALITY_BRIDGE_RULE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "「现实桥联动」能力未启用（工具箱 → 内置能力）", continueConversation: false, persistToHistory: false };
    }
    if (!isSupportedChatToolContext(context)) {
        return { name: call.name, success: false, error: "现实桥联动工具只能在一对一私聊中使用", continueConversation: false, persistToHistory: false };
    }
    const characterId = context.characterId;
    try {
        const rules = loadBridgeRules();
        if (call.name === "查看联动规则") {
            if (rules.length === 0) return { name: call.name, success: true, data: "现在还没有现实桥联动规则。", userNotice: "看了一下联动规则" };
            return {
                name: call.name,
                success: true,
                data: rules.map(bridgeRuleSummary).join("\n"),
                userNotice: "看了一下联动规则",
            };
        }
        if (call.name === "创建联动规则") {
            const signal = normalizeBridgeRuleSignal(call.args?.signal);
            const action = normalizeBridgeRuleAction(call.args?.action);
            const appSignal = signal === "应用用太久" || signal === "长时间使用";
            const appName = appSignal ? String(call.args?.appName ?? "").trim().slice(0, 40) : "";
            if (action === "lockApp" && signal !== "应用用太久" && signal !== "长时间使用") {
                throw new Error("锁应用只能用于「应用用太久」或「长时间使用」信号");
            }
            const duplicate = rules.find(rule => !rule.schedule
                && rule.matchType === signal
                && (rule.payloadFilter || "") === appName
                && bridgeRuleActionLabel(rule) === (action === "lockApp" ? "锁应用" : action === "notify" ? "系统通知" : "角色回复"));
            if (duplicate) {
                return {
                    name: call.name,
                    success: false,
                    error: `已经有同样的规则了（id=${duplicate.id}），请用「修改联动规则」调整，不要重复创建。`,
                    userNotice: "已经有一条类似规则",
                };
            }
            const rule: BridgeRule = {
                id: `rule_agent_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
                name: String(call.args?.name ?? "").trim().slice(0, 40)
                    || `${signal} · ${action === "lockApp" ? "锁应用" : action === "notify" ? "通知" : "回应"}`,
                matchType: signal,
                payloadFilter: appName,
                enabled: call.args?.enabled !== false,
                process: { mode: "raw", template: "", prompt: "" },
                actions: buildBridgeRuleActions(action, characterId, appName, clampBridgeMinutes(call.args?.durationMinutes, 30, 1, 360)),
                cooldownMinutes: clampBridgeMinutes(call.args?.cooldownMinutes, action === "lockApp" ? 120 : 60, 0, 10080),
                delayMinutes: clampBridgeMinutes(call.args?.delayMinutes, 0, 0, 10080),
                offlineReplies: defaultOfflineReplies(signal),
                createdAt: new Date().toISOString(),
            };
            const next = [...rules, rule];
            saveBridgeRules(next);
            const synced = syncNativeRealityBridgeRules(next);
            return {
                name: call.name,
                success: true,
                data: `已创建联动：${bridgeRuleSummary(rule)}${synced ? "；已同步到手机原生后台" : ""}`,
                userNotice: `建好了一条联动：${rule.name}`,
            };
        }
        if (call.name === "修改联动规则") {
            const id = String(call.args?.id ?? "").trim();
            const existing = rules.find(rule => rule.id === id);
            if (!existing) throw new Error("找不到这条规则，请先调用「查看联动规则」");
            const signal = call.args?.signal === undefined ? existing.matchType : normalizeBridgeRuleSignal(call.args.signal);
            const action = call.args?.action === undefined
                ? (existing.actions.tool?.name === "锁应用" ? "lockApp" : existing.actions.chat?.requestReply ? "chat" : existing.actions.notify ? "notify" : "chat")
                : normalizeBridgeRuleAction(call.args.action);
            const appSignal = signal === "应用用太久" || signal === "长时间使用";
            if (action === "lockApp" && !appSignal) throw new Error("锁应用只能用于「应用用太久」或「长时间使用」信号");
            const appName = call.args?.appName === undefined
                ? (appSignal ? existing.payloadFilter || "" : "")
                : (appSignal ? String(call.args.appName ?? "").trim().slice(0, 40) : "");
            const duration = clampBridgeMinutes(
                call.args?.durationMinutes ?? (existing.actions.tool?.args?.durationMinutes as number | undefined),
                30, 1, 360,
            );
            const updated: BridgeRule = {
                ...existing,
                name: call.args?.name === undefined ? existing.name : String(call.args.name).trim().slice(0, 40) || existing.name,
                matchType: signal,
                payloadFilter: appName,
                enabled: call.args?.enabled === undefined ? existing.enabled : call.args.enabled !== false,
                actions: buildBridgeRuleActions(action, characterId, appName, duration),
                cooldownMinutes: call.args?.cooldownMinutes === undefined
                    ? existing.cooldownMinutes
                    : clampBridgeMinutes(call.args.cooldownMinutes, existing.cooldownMinutes || 0, 0, 10080),
                delayMinutes: call.args?.delayMinutes === undefined
                    ? existing.delayMinutes
                    : clampBridgeMinutes(call.args.delayMinutes, existing.delayMinutes || 0, 0, 10080),
                offlineReplies: existing.offlineReplies ?? defaultOfflineReplies(signal),
            };
            const next = rules.map(rule => rule.id === id ? updated : rule);
            saveBridgeRules(next);
            const synced = syncNativeRealityBridgeRules(next);
            return {
                name: call.name,
                success: true,
                data: `已修改联动：${bridgeRuleSummary(updated)}${synced ? "；已同步到手机原生后台" : ""}`,
                userNotice: `改好了：${updated.name}`,
            };
        }
        if (call.name === "设置联动规则启用") {
            const id = String(call.args?.id ?? "").trim();
            const existing = rules.find(rule => rule.id === id);
            if (!existing) throw new Error("找不到这条规则，请先调用「查看联动规则」");
            const enabled = call.args?.enabled !== false;
            const next = rules.map(rule => rule.id === id ? { ...rule, enabled } : rule);
            saveBridgeRules(next);
            syncNativeRealityBridgeRules(next);
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"}：${existing.name}`,
                userNotice: `已${enabled ? "开启" : "关闭"}「${existing.name}」`,
            };
        }
        if (call.name === "删除联动规则") {
            const id = String(call.args?.id ?? "").trim();
            const existing = rules.find(rule => rule.id === id);
            if (!existing) throw new Error("找不到这条规则，请先调用「查看联动规则」");
            const next = rules.filter(rule => rule.id !== id);
            saveBridgeRules(next);
            syncNativeRealityBridgeRules(next);
            return {
                name: call.name,
                success: true,
                data: `已删除联动：${existing.name}`,
                userNotice: `删掉了「${existing.name}」`,
            };
        }
        return { name: call.name, success: false, error: "未知的联动规则操作" };
    } catch (error) {
        return {
            name: call.name,
            success: false,
            error: error instanceof Error ? error.message : String(error),
            userNotice: "联动规则操作失败",
        };
    }
}

async function executeRealityBridgeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(REALITY_BRIDGE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "「现实桥」能力未启用（工具箱 → 内置能力）" };
    }

    const shortcutAction = loadBridgeShortcutActions().find(item => item.enabled && item.name === call.name);
    if (shortcutAction) {
        try {
            const created = await createShortcutCommand(
                shortcutAction,
                call.args || {},
                context?.signal,
                { deferDelivery: shortcutAction.resultMode !== "none" && Boolean(context?.onShortcutCommandCreated) },
            );
            if (shortcutAction.resultMode === "none") {
                if (!created.delivered) {
                    return {
                        name: call.name,
                        success: false,
                        error: shortcutAction.deliveryMode === "email"
                            ? "快捷动作邮件未能送达。"
                            : "当前账号没有可用的 Web Push 订阅，无法启动 iPhone 快捷指令。",
                        userNotice: "快捷动作未送达 iPhone",
                    };
                }
                return {
                    name: call.name,
                    success: true,
                    data: shortcutAction.deliveryMode === "email"
                        ? `已发送“${shortcutAction.shortcutName}”自动化触发邮件（命令 ${created.command.id}）。`
                        : `已向 iPhone 发送“${shortcutAction.shortcutName}”运行通知，等待用户点击执行（命令 ${created.command.id}）。`,
                    userNotice: shortcutAction.deliveryMode === "email"
                        ? `已发送「${shortcutAction.name}」触发邮件`
                        : `已发送「${shortcutAction.name}」到 iPhone`,
                };
            }

            let continuationArmed = false;
            try {
                continuationArmed = await context?.onShortcutCommandCreated?.({
                    id: created.command.id,
                    actionName: shortcutAction.name,
                    resultMode: shortcutAction.resultMode,
                    expiresAt: created.command.expiresAt,
                }) ?? false;
            } catch (err) {
                console.warn("[RealityBridge] shortcut continuation arm failed:", err);
            }

            const delivery = created.deferred
                ? await deliverShortcutCommand(created.command.id, context?.signal)
                : created;
            if (!delivery.delivered) {
                return {
                    name: call.name,
                    success: false,
                    error: shortcutAction.deliveryMode === "email"
                        ? "快捷动作邮件未能送达。"
                        : "当前账号没有可用的 Web Push 订阅，无法启动 iPhone 快捷指令。",
                    userNotice: "快捷动作未送达 iPhone",
                };
            }

            const completed = await waitForShortcutCommand(created.command.id, created.command.expiresAt, context?.signal);
            if (completed.status !== "succeeded") {
                const reason = completed.error || (completed.status === "expired" ? "等待手机执行超时" : `命令状态：${completed.status}`);
                return { name: call.name, success: false, error: reason, userNotice: `「${shortcutAction.name}」未完成` };
            }
            const text = shortcutResultText(completed.result) || "快捷指令已执行成功。";
            return {
                name: call.name,
                success: true,
                data: text.slice(0, 2000),
                mediaAttachments: await shortcutResultMedia(completed.result, completed.id, continuationArmed),
                userNotice: `「${shortcutAction.name}」已完成`,
            };
        } catch (err) {
            if (isAbortError(err)) throw err;
            return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
        }
    }

    const { config, ready } = bridgeConnection();
    if (!ready) {
        return { name: call.name, success: false, error: "现实桥未连接（需要先在数据管理里配置云端备份的 Supabase）" };
    }

    if (call.name === "查看全部手机数据") {
        try {
            const snapshots = await readAllBridgeStateSnapshots(config);
            if (snapshots.length === 0) {
                return { name: call.name, success: true, data: "手机还没有上传过任何状态快照（需要先配置上传快捷指令）" };
            }
            const items = loadBridgeDataItems();
            const lines = snapshots.map(snapshot => {
                const item = items.find(entry => entry.key === snapshot.key);
                return `【${item?.name || snapshot.key}】${snapshot.text}${formatSnapshotAge(snapshot.updatedAt)}`;
            });
            return { name: call.name, success: true, data: lines.join("\n") };
        } catch (err) {
            return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
        }
    }

    // 用户自定义数据项：按工具名找到对应快照读取
    const item = loadBridgeDataItems().find(entry => entry.name === call.name);
    if (!item) {
        return { name: call.name, success: false, error: "未找到该数据项（可能已被删除）" };
    }
    try {
        const snapshot = await readBridgeStateSnapshot(config, item.key);
        if (!snapshot) {
            return {
                name: call.name,
                success: true,
                data: `「${item.name}」还没有数据：手机尚未上传过 ${item.key}.json（请检查对应的上传快捷指令是否已配置并运行过）`,
            };
        }
        return { name: call.name, success: true, data: `${snapshot.text}${formatSnapshotAge(snapshot.updatedAt)}` };
    } catch (err) {
        return { name: call.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

function isNoteWallToolName(name: string): boolean {
    return name === "查看便签列表"
        || name === "查看便签详情及评论"
        || name === "发送便签"
        || name === "发送便签评论";
}

function isPhotoWallToolName(name: string): boolean {
    return name === "查看照片墙" || name === "添加照片到照片墙" || name === "在照片墙涂鸦";
}

function isLocalMusicToolName(name: string): boolean {
    return name === "搜索本地音乐"
        || name === "播放本地音乐"
        || name === "暂停本地音乐"
        || name === "继续播放本地音乐"
        || name === "下一首本地音乐"
        || name === "浏览本地音乐"
        || name === "随机播放本地音乐"
        || name === "查看本地音乐状态"
        || name === "用音乐应用播放";
}

function isMusicControlToolName(name: string): boolean {
    return isLocalMusicToolName(name)
        || name === "查看音乐状态"
        || name === "查看音乐库概览"
        || name === "查看歌单歌曲"
        || name === "搜索音乐"
        || name === "播放音乐"
        || name === "加入播放列表"
        || name === "切换音乐";
}

function isCalendarToolName(name: string): boolean {
    return name === "查看日程"
        || name === "添加日程"
        || name === "修改日程"
        || name === "取消日程";
}

function isLocalDataToolName(name: string): boolean {
    return name === "列出资料目录"
        || name === "读取资料文件"
        || name === "查看资料字段"
        || name === "搜索资料记录"
        || name === "读取资料记录";
}

function isToolboxManagementToolName(name: string): boolean {
    return name === "添加REST套件"
        || name === "更新REST套件"
        || name === "设置REST套件启用"
        || name === "删除REST套件"
        || name === "添加REST工具"
        || name === "更新REST工具"
        || name === "设置REST工具启用"
        || name === "删除REST工具"
        || name === "添加组合工具套件"
        || name === "更新组合工具套件"
        || name === "设置组合工具套件启用"
        || name === "删除组合工具套件"
        || name === "添加组合工具"
        || name === "更新组合工具"
        || name === "设置组合工具启用"
        || name === "删除组合工具";
}

const MAX_LOCAL_DATA_RESULT_LENGTH = 12000;

function stringifyLocalDataResult(value: unknown): string {
    let text: string;
    try {
        text = JSON.stringify(value, null, 2);
    } catch {
        text = String(value);
    }
    if (text.length <= MAX_LOCAL_DATA_RESULT_LENGTH) return text;
    return text.slice(0, MAX_LOCAL_DATA_RESULT_LENGTH);
}

function optionalStringArg(args: Record<string, unknown>, key: string): string | undefined {
    const value = args[key];
    return typeof value === "string" ? value : undefined;
}

function requiredStringArg(args: Record<string, unknown>, key: string): string {
    const value = optionalStringArg(args, key)?.trim();
    if (!value) throw new Error(`缺少参数：${key}`);
    return value;
}

function stringArrayArg(args: Record<string, unknown>, key: string): string[] | undefined {
    const value = args[key];
    if (!Array.isArray(value)) return undefined;
    const items = value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
    return items.length > 0 ? items : undefined;
}

async function executeLocalDataTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(LOCAL_DATA_LIBRARY_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "本地资料库能力未启用",
            userNotice: "本地资料库能力未启用",
        };
    }

    try {
        let data: unknown;
        if (call.name === "列出资料目录") {
            data = await listLocalDataDirectory({
                path: optionalStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
            });
        } else if (call.name === "读取资料文件") {
            data = await readLocalDataFile({
                path: requiredStringArg(call.args, "path"),
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else if (call.name === "查看资料字段") {
            data = await inspectLocalDataFields({
                path: requiredStringArg(call.args, "path"),
                sample: Number(call.args.sample),
            });
        } else if (call.name === "搜索资料记录") {
            data = await searchLocalDataRecords({
                path: optionalStringArg(call.args, "path"),
                query: typeof call.args.query === "string" ? call.args.query : "",
                limit: Number(call.args.limit),
                offset: Number(call.args.offset),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        } else {
            data = await readLocalDataRecord({
                path: requiredStringArg(call.args, "path"),
                key: requiredStringArg(call.args, "key"),
                fields: stringArrayArg(call.args, "fields"),
                select: stringArrayArg(call.args, "select"),
            });
        }

        return {
            name: call.name,
            success: true,
            data: stringifyLocalDataResult(data),
            userNotice: `${call.name}完成`,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            userNotice: `${call.name}失败：${message}`,
        };
    }
}

function objectStringMapArg(value: unknown, fieldName: string): Record<string, string> | undefined {
    if (value === undefined || value === null) return undefined;
    if (typeof value !== "object" || Array.isArray(value)) throw new Error(`${fieldName} 必须是对象`);
    const result: Record<string, string> = {};
    for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
        if (child === undefined || child === null) continue;
        result[key] = String(child);
    }
    return result;
}

function optionalBooleanArg(value: unknown): boolean | undefined {
    return typeof value === "boolean" ? value : undefined;
}

function validateHttpEndpoint(endpoint: string): void {
    try {
        const url = new URL(endpoint);
        if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error();
    } catch {
        throw new Error("endpoint 必须是有效的 http/https 地址");
    }
}

function validateJsonString(text: string, fieldName: string): void {
    try {
        JSON.parse(text);
    } catch {
        throw new Error(`${fieldName} 必须是合法 JSON 字符串`);
    }
}

function normalizeRestToolPatch(raw: Record<string, unknown>, existing?: RestToolConfig): Partial<RestToolConfig> {
    const patch: Partial<RestToolConfig> = {};

    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("工具名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("endpoint" in raw) {
        const endpoint = String(raw.endpoint || "").trim();
        validateHttpEndpoint(endpoint);
        patch.endpoint = endpoint;
    }
    if ("method" in raw) {
        const method = String(raw.method || "").toUpperCase();
        if (method !== "GET" && method !== "POST") throw new Error("method 只能是 GET 或 POST");
        patch.method = method;
    }
    if ("headers" in raw) patch.headers = objectStringMapArg(raw.headers, "headers");
    if ("fixedParams" in raw) patch.fixedParams = objectStringMapArg(raw.fixedParams, "fixedParams");
    if ("bodyTemplate" in raw) {
        const bodyTemplate = String(raw.bodyTemplate || "").trim();
        if (bodyTemplate) validateJsonString(bodyTemplate, "bodyTemplate");
        patch.bodyTemplate = bodyTemplate;
    }
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能为空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    if ("directFetch" in raw) patch.directFetch = optionalBooleanArg(raw.directFetch);

    const next = { ...existing, ...patch } as Partial<RestToolConfig>;
    if (!next.name?.trim()) throw new Error("工具名称不能为空");
    if (!next.endpoint?.trim()) throw new Error("endpoint 不能为空");
    validateHttpEndpoint(next.endpoint);
    if (next.method !== "GET" && next.method !== "POST") throw new Error("method 只能是 GET 或 POST");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能为空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (next.bodyTemplate?.trim()) validateJsonString(next.bodyTemplate, "bodyTemplate");

    return patch;
}

function generateToolboxToolId(): string {
    return `tool_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxPackageId(): string {
    return `rest_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositeId(): string {
    return `composite_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function generateToolboxCompositePackageId(): string {
    return `composite_pkg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function findRestToolByIdOrName(tools: RestToolConfig[], args: Record<string, unknown>): RestToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedRestTool(tool: RestToolConfig | undefined): RestToolConfig {
    if (!tool) throw new Error("工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的 REST 工具");
    return tool;
}

function findRestPackageByIdOrName(packages: RestToolPackageConfig[], args: Record<string, unknown>): RestToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedRestPackage(pkg: RestToolPackageConfig | undefined): RestToolPackageConfig {
    if (!pkg) throw new Error("REST 套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的 REST 套件");
    return pkg;
}

function resolveOptionalAiRestPackageId(args: Record<string, unknown>, packages: RestToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, args)).id;
}

function summarizeRestTool(tool: RestToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        endpoint: tool.endpoint,
        method: tool.method,
        enabled: tool.enabled,
        directFetch: tool.directFetch ?? true,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeRestPackage(pkg: RestToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

function normalizeRestPackagePatch(raw: Record<string, unknown>, existing?: RestToolPackageConfig): Partial<RestToolPackageConfig> {
    const patch: Partial<RestToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("套件名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<RestToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("套件名称不能为空");
    return patch;
}

function findCompositeToolByIdOrName(tools: CompositeToolConfig[], args: Record<string, unknown>): CompositeToolConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim();
    const name = optionalStringArg(args, "name")?.trim();
    if (id) return tools.find(tool => tool.id === id);
    if (name) return tools.find(tool => tool.name === name);
    return undefined;
}

function assertAiOwnedCompositeTool(tool: CompositeToolConfig | undefined): CompositeToolConfig {
    if (!tool) throw new Error("组合工具不存在");
    if (tool.builtIn || tool.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的组合工具");
    return tool;
}

function findCompositePackageByIdOrName(packages: CompositeToolPackageConfig[], args: Record<string, unknown>): CompositeToolPackageConfig | undefined {
    const id = optionalStringArg(args, "id")?.trim() || optionalStringArg(args, "packageId")?.trim();
    const name = optionalStringArg(args, "name")?.trim() || optionalStringArg(args, "packageName")?.trim();
    if (id) return packages.find(pkg => pkg.id === id);
    if (name) return packages.find(pkg => pkg.name === name);
    return undefined;
}

function assertAiOwnedCompositePackage(pkg: CompositeToolPackageConfig | undefined): CompositeToolPackageConfig {
    if (!pkg) throw new Error("组合工具套件不存在");
    if (pkg.builtIn || pkg.createdBy !== "ai") throw new Error("只能修改 AI 自己创建的组合工具套件");
    return pkg;
}

function resolveOptionalAiCompositePackageId(args: Record<string, unknown>, packages: CompositeToolPackageConfig[]): string | undefined {
    const hasPackageId = "packageId" in args;
    const hasPackageName = "packageName" in args;
    const packageId = optionalStringArg(args, "packageId")?.trim();
    const packageName = optionalStringArg(args, "packageName")?.trim();
    if (!hasPackageId && !hasPackageName) return undefined;
    if (!packageId && !packageName) return undefined;
    return assertAiOwnedCompositePackage(findCompositePackageByIdOrName(packages, args)).id;
}

function normalizeCompositeStep(raw: unknown, index: number): CompositeToolStep {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error(`steps[${index}] 必须是对象`);
    const item = raw as Record<string, unknown>;
    const rawToolType = String(item.toolType || "auto").trim();
    const toolType = ["auto", "rest", "internal", "mcp", "composite", "script"].includes(rawToolType)
        ? rawToolType as CompositeToolStep["toolType"]
        : "auto";
    const toolName = String(item.toolName || item.name || "").trim();
    if (toolType !== "script" && !toolName) throw new Error(`steps[${index}].toolName 不能为空`);
    let argsTemplate: string | undefined;
    if ("argsTemplate" in item) {
        if (typeof item.argsTemplate === "string") {
            argsTemplate = item.argsTemplate.trim();
        } else if (item.argsTemplate && typeof item.argsTemplate === "object" && !Array.isArray(item.argsTemplate)) {
            argsTemplate = JSON.stringify(item.argsTemplate);
        } else {
            throw new Error(`steps[${index}].argsTemplate 必须是对象或 JSON 字符串`);
        }
        if (argsTemplate) validateJsonString(argsTemplate, `steps[${index}].argsTemplate`);
    }
    return {
        id: String(item.id || `step_${index + 1}`).trim(),
        name: typeof item.name === "string" ? item.name.trim() : undefined,
        toolType,
        toolId: optionalStringArg(item, "toolId")?.trim(),
        serverId: optionalStringArg(item, "serverId")?.trim(),
        toolName: toolName || undefined,
        argsTemplate: argsTemplate || "{}",
        script: optionalStringArg(item, "script"),
        saveAs: optionalStringArg(item, "saveAs")?.trim() || `step${index + 1}`,
    };
}

function normalizeCompositeSteps(value: unknown): CompositeToolStep[] {
    if (!Array.isArray(value)) throw new Error("steps 必须是数组");
    return value.map((item, index) => normalizeCompositeStep(item, index));
}

function normalizeCompositeToolPatch(raw: Record<string, unknown>, existing?: CompositeToolConfig): Partial<CompositeToolConfig> {
    const patch: Partial<CompositeToolConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("组合工具名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("parameterSchema" in raw) {
        const parameterSchema = String(raw.parameterSchema || "").trim();
        if (!parameterSchema) throw new Error("parameterSchema 不能为空");
        validateJsonString(parameterSchema, "parameterSchema");
        patch.parameterSchema = parameterSchema;
    }
    if ("steps" in raw) patch.steps = normalizeCompositeSteps(raw.steps);
    if ("outputTemplate" in raw) patch.outputTemplate = String(raw.outputTemplate || "");
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);

    const next = { ...existing, ...patch } as Partial<CompositeToolConfig>;
    if (!next.name?.trim()) throw new Error("组合工具名称不能为空");
    if (!next.parameterSchema?.trim()) throw new Error("parameterSchema 不能为空");
    validateJsonString(next.parameterSchema, "parameterSchema");
    if (!Array.isArray(next.steps)) throw new Error("steps 必须是数组");
    return patch;
}

function normalizeCompositePackagePatch(raw: Record<string, unknown>, existing?: CompositeToolPackageConfig): Partial<CompositeToolPackageConfig> {
    const patch: Partial<CompositeToolPackageConfig> = {};
    if ("name" in raw) {
        const name = String(raw.name || "").trim();
        if (!name) throw new Error("组合工具套件名称不能为空");
        patch.name = name;
    }
    if ("description" in raw) patch.description = String(raw.description || "").trim();
    if ("enabled" in raw) patch.enabled = optionalBooleanArg(raw.enabled) ?? Boolean(raw.enabled);
    const next = { ...existing, ...patch } as Partial<CompositeToolPackageConfig>;
    if (!next.name?.trim()) throw new Error("组合工具套件名称不能为空");
    return patch;
}

function summarizeCompositeTool(tool: CompositeToolConfig): string {
    return JSON.stringify({
        id: tool.id,
        packageId: tool.packageId,
        name: tool.name,
        description: tool.description,
        steps: tool.steps,
        enabled: tool.enabled,
        createdBy: tool.createdBy,
    }, null, 2);
}

function summarizeCompositePackage(pkg: CompositeToolPackageConfig): string {
    return JSON.stringify({
        id: pkg.id,
        name: pkg.name,
        description: pkg.description,
        enabled: pkg.enabled,
        createdBy: pkg.createdBy,
    }, null, 2);
}

async function executeToolboxManagementTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(TOOLBOX_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "工具箱管理能力未启用",
            userNotice: "工具箱管理能力未启用",
        };
    }

    try {
        const tools = loadRestTools();
        const packages = loadRestToolPackages();
        const compositeTools = loadCompositeTools();
        const compositePackages = loadCompositeToolPackages();
        const now = Date.now();

        if (call.name === "添加组合工具套件") {
            const patch = normalizeCompositePackagePatch(call.args);
            if (compositePackages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名组合工具套件：${patch.name}`);
            const nextPackage: CompositeToolPackageConfig = {
                id: generateToolboxCompositePackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeToolPackages([nextPackage, ...compositePackages]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI 组合工具套件：\n${summarizeCompositePackage(nextPackage)}`,
                userNotice: `已添加组合套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新组合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeCompositePackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && compositePackages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名组合工具套件：${patch.name}`);
            }
            const updated: CompositeToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 组合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已更新组合套件：${updated.name}`,
            };
        }

        if (call.name === "设置组合工具套件启用") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: CompositeToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveCompositeToolPackages(compositePackages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI 组合工具套件：\n${summarizeCompositePackage(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}组合套件：${updated.name}`,
            };
        }

        if (call.name === "删除组合工具套件") {
            const target = assertAiOwnedCompositePackage(findCompositePackageByIdOrName(compositePackages, call.args));
            const childTools = compositeTools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 组合工具，不能删除：${lockedChild.name}`);
            saveCompositeToolPackages(compositePackages.filter(pkg => pkg.id !== target.id));
            saveCompositeTools(compositeTools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI 组合工具套件：${target.name} (${target.id})，同时删除 ${childTools.length} 个组合工具。`,
                userNotice: `已删除组合套件：${target.name}`,
            };
        }

        if (call.name === "添加组合工具") {
            const packageId = resolveOptionalAiCompositePackageId(call.args, compositePackages);
            const patch = normalizeCompositeToolPatch(call.args);
            if (compositeTools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名组合工具：${patch.name}`);
            const nextTool: CompositeToolConfig = {
                id: generateToolboxCompositeId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                parameterSchema: patch.parameterSchema!,
                steps: patch.steps || [],
                outputTemplate: patch.outputTemplate || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveCompositeTools([nextTool, ...compositeTools]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI 组合工具：\n${summarizeCompositeTool(nextTool)}`,
                userNotice: `已添加组合工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新组合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeCompositeToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiCompositePackageId(rawUpdates as Record<string, unknown>, compositePackages);
            }
            if (patch.name && compositeTools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名组合工具：${patch.name}`);
            }
            const updated: CompositeToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI 组合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已更新组合工具：${updated.name}`,
            };
        }

        if (call.name === "设置组合工具启用") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: CompositeToolConfig = { ...target, enabled, updatedAt: now };
            saveCompositeTools(compositeTools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI 组合工具：\n${summarizeCompositeTool(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}组合工具：${updated.name}`,
            };
        }

        if (call.name === "删除组合工具") {
            const target = assertAiOwnedCompositeTool(findCompositeToolByIdOrName(compositeTools, call.args));
            saveCompositeTools(compositeTools.filter(tool => tool.id !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI 组合工具：${target.name} (${target.id})`,
                userNotice: `已删除组合工具：${target.name}`,
            };
        }

        if (call.name === "添加REST套件") {
            const patch = normalizeRestPackagePatch(call.args);
            if (packages.some(pkg => pkg.name === patch.name)) throw new Error(`已存在同名 REST 套件：${patch.name}`);
            const nextPackage: RestToolPackageConfig = {
                id: generateToolboxPackageId(),
                name: patch.name!,
                description: patch.description || "",
                enabled: patch.enabled ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestToolPackages([nextPackage, ...packages]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI REST 套件：\n${summarizeRestPackage(nextPackage)}`,
                userNotice: `已添加套件：${nextPackage.name}`,
            };
        }

        if (call.name === "更新REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeRestPackagePatch(rawUpdates as Record<string, unknown>, target);
            if (patch.name && packages.some(pkg => pkg.id !== target.id && pkg.name === patch.name)) {
                throw new Error(`已存在同名 REST 套件：${patch.name}`);
            }
            const updated: RestToolPackageConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已更新套件：${updated.name}`,
            };
        }

        if (call.name === "设置REST套件启用") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: RestToolPackageConfig = { ...target, enabled, updatedAt: now };
            saveRestToolPackages(packages.map(pkg => pkg.id === target.id ? updated : pkg));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI REST 套件：\n${summarizeRestPackage(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}套件：${updated.name}`,
            };
        }

        if (call.name === "删除REST套件") {
            const target = assertAiOwnedRestPackage(findRestPackageByIdOrName(packages, call.args));
            const childTools = tools.filter(tool => tool.packageId === target.id);
            const lockedChild = childTools.find(tool => tool.builtIn || tool.createdBy !== "ai");
            if (lockedChild) throw new Error(`套件中包含非 AI 工具，不能删除：${lockedChild.name}`);
            saveRestToolPackages(packages.filter(pkg => pkg.id !== target.id));
            saveRestTools(tools.filter(tool => tool.packageId !== target.id));
            return {
                name: call.name,
                success: true,
                data: `已删除 AI REST 套件：${target.name} (${target.id})，同时删除 ${childTools.length} 个子工具。`,
                userNotice: `已删除套件：${target.name}`,
            };
        }

        if (call.name === "添加REST工具") {
            const packageId = resolveOptionalAiRestPackageId(call.args, packages);
            const patch = normalizeRestToolPatch(call.args);
            if (tools.some(tool => tool.name === patch.name)) throw new Error(`已存在同名工具：${patch.name}`);
            const nextTool: RestToolConfig = {
                id: generateToolboxToolId(),
                packageId,
                name: patch.name!,
                description: patch.description || "",
                endpoint: patch.endpoint!,
                method: patch.method || "GET",
                headers: patch.headers,
                bodyTemplate: patch.bodyTemplate,
                parameterSchema: patch.parameterSchema!,
                fixedParams: patch.fixedParams,
                enabled: patch.enabled ?? true,
                directFetch: patch.directFetch ?? true,
                createdBy: "ai",
                createdAt: now,
                updatedAt: now,
            };
            saveRestTools([nextTool, ...tools]);
            return {
                name: call.name,
                success: true,
                data: `已添加 AI REST 工具：\n${summarizeRestTool(nextTool)}`,
                userNotice: `已添加工具：${nextTool.name}`,
            };
        }

        if (call.name === "更新REST工具") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const rawUpdates = call.args.updates;
            if (!rawUpdates || typeof rawUpdates !== "object" || Array.isArray(rawUpdates)) throw new Error("updates 必须是对象");
            const patch = normalizeRestToolPatch(rawUpdates as Record<string, unknown>, target);
            if ("packageId" in rawUpdates || "packageName" in rawUpdates) {
                patch.packageId = resolveOptionalAiRestPackageId(rawUpdates as Record<string, unknown>, packages);
            }
            if (patch.name && tools.some(tool => tool.id !== target.id && tool.name === patch.name)) {
                throw new Error(`已存在同名工具：${patch.name}`);
            }
            const updated: RestToolConfig = { ...target, ...patch, createdBy: "ai", updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已更新 AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已更新工具：${updated.name}`,
            };
        }

        if (call.name === "设置REST工具启用") {
            const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
            const enabled = optionalBooleanArg(call.args.enabled);
            if (enabled === undefined) throw new Error("enabled 必须是 boolean");
            const updated: RestToolConfig = { ...target, enabled, updatedAt: now };
            saveRestTools(tools.map(tool => tool.id === target.id ? updated : tool));
            return {
                name: call.name,
                success: true,
                data: `已${enabled ? "启用" : "停用"} AI REST 工具：\n${summarizeRestTool(updated)}`,
                userNotice: `已${enabled ? "启用" : "停用"}工具：${updated.name}`,
            };
        }

        const target = assertAiOwnedRestTool(findRestToolByIdOrName(tools, call.args));
        saveRestTools(tools.filter(tool => tool.id !== target.id));
        return {
            name: call.name,
            success: true,
            data: `已删除 AI REST 工具：${target.name} (${target.id})`,
            userNotice: `已删除工具：${target.name}`,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            userNotice: `${call.name}失败：${message}`,
        };
    }
}

function isAppLockToolName(name: string): boolean {
    return name === "查看可锁应用" || name === "锁应用" || name === "解锁应用" || name === "查看应用锁" || name === "告诉应用锁密码" || name === "给临时通行证"
        || name === "查看信任分" || name === "评估信任表现" || name === "布置解锁任务" || name === "判定解锁任务" || name === "处理应用锁申请";
}

/** 锁屏返回时始终定位到发起角色的私聊，不把群聊当作角色的求情入口。 */
function resolveAppLockChatSessionId(characterId: string): string {
    try {
        const existing = loadChatSessions()
            .filter(session => !session.isGroup && (session.characterId === characterId || session.contactId === characterId))
            .slice()
            .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
        return existing?.id || createOrGetSession(characterId).id;
    } catch {
        return "";
    }
}

/** App-lock schedule times: ISO strings, local date-time strings, and epoch ms
 *  (models sometimes pass a timestamp number; `new Date(String(number))` is invalid). */
function parseAppLockTimestamp(value: unknown): number {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    const text = String(value ?? "").trim();
    if (!text) return Number.NaN;
    if (/^\d{10,13}$/.test(text)) {
        const number = Number(text);
        return text.length <= 10 ? number * 1000 : number;
    }
    return new Date(text).getTime();
}

function trustBriefLine(trust: ReturnType<typeof getTrustStatus>): string {
    const gap = Math.max(0, trust.threshold - trust.finalScore);
    return `最终信任分 ${trust.finalScore}/${trust.threshold}（行为分 ${trust.behaviorScore} × 70% + 角色印象分 ${trust.aiScore} × 30%）${trust.canUnlock ? "，已可解锁" : `，还差 ${gap} 分`}`;
}

async function executeAppLockTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CHARACTER_APP_LOCK_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "角色锁应用能力未启用", continueConversation: false, persistToHistory: false, userNotice: "角色锁应用能力未启用" };
    }
    const characterId = context?.characterId;
    if (!characterId) return { name: call.name, success: false, error: "缺少角色上下文", continueConversation: false, persistToHistory: false };
    const character = loadCharacters().find(c => c.id === characterId);
    try {
        if (call.name === "查看可锁应用") {
            const result = listInstalledApps();
            if (!result.ok) throw new Error(result.reason || "读不到应用列表");
            return { name: call.name, success: true, data: result.apps.slice(0, 100).map(a => `${a.label} (${a.package})`).join("\n"), userNotice: "看了看可以锁的应用" };
        }
        if (call.name === "处理应用锁申请") {
            return { name: call.name, success: false, error: "旧版协商申请工具已停用：请使用「告诉应用锁密码」「解锁应用」「布置解锁任务」「判定解锁任务」等信任分工具。", userNotice: "角色锁应用流程已更新" };
        }
        if (call.name === "给临时通行证") {
            const status = appLockStatus();
            if (!status.ok || !status.running) throw new Error("现在没有应用锁在生效");
            if (status.charId !== characterId) throw new Error("这不是你发起的应用锁，不能替别人发通行证");
            const minutes = Math.max(1, Math.min(5, Number(call.args?.minutes) || 1));
            const result = appLockTemporaryPass(minutes);
            if (!result.ok) throw new Error(result.reason || "临时通行证发放失败");
            return { name: call.name, success: true, data: `已给用户 ${minutes} 分钟临时通行时间，到期后会自动恢复拦截。`, userNotice: `${character?.name || "TA"} 给了你 ${minutes} 分钟通行时间` };
        }
        if (call.name === "查看信任分") {
            const overview = getTrustOverview(characterId);
            const task = overview.pendingTask;
            const events = overview.events.slice(0, 10).map(ev => {
                const delta = ev.delta === 0 ? "记录" : `${ev.delta > 0 ? "+" : ""}${ev.delta}`;
                const when = new Date(ev.at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
                return `- ${when} ${delta}：${ev.reason}`;
            }).join("\n") || "暂无记录";
            const lib = overview.punishLibrary.map(item => `- ${item.id}（${item.kind}）：${item.title}${item.detail ? " · " + item.detail : ""}`).join("\n");
            const data = [
                trustBriefLine(overview),
                `连续专注：${overview.focusStreak} 天`,
                `当前解锁任务：${task ? `${task.id} · ${task.title}（${task.status === "pending" ? "等待证据" : task.status === "passed" ? "已通过，待使用解锁资格" : "未通过"}）` : "无"}`,
                "最近记录：\n" + events,
                "惩罚库可用任务（只能从这里布置解锁任务）：\n" + (lib || "惩罚库为空"),
                "规则：45 分钟专注/锁机 +1，90 分钟 +3，120 分钟 +5，每日正向最多 +8；锁机中途解除 -4；专注中途放弃 -3；完成任务 +2；你的印象评分占最终信任 30%。",
            ].join("\n");
            return { name: call.name, success: true, data, userNotice: "看了一眼信任分" };
        }
        if (call.name === "评估信任表现") {
            const result = evaluateTrustByRole(characterId, Number(call.args?.score), String(call.args?.reason || ""));
            if (!result.ok || !result.trust) return { name: call.name, success: false, error: result.error || "信任评估失败", userNotice: "信任评估失败" };
            return {
                name: call.name,
                success: true,
                data: `已记录你的印象评分，角色印象分变化 ${result.delta && result.delta > 0 ? "+" : ""}${result.delta ?? 0}。${trustBriefLine(result.trust)}`,
                userNotice: "更新了对你的信任印象",
            };
        }
        if (call.name === "布置解锁任务") {
            const status = appLockStatus();
            if (!status.ok || !status.running) throw new Error("现在没有应用锁在生效");
            if (status.charId !== characterId) throw new Error("这不是你发起的应用锁，不能替别人布置任务");
            const overview = getTrustOverview(characterId);
            if (overview.canUnlock) {
                return { name: call.name, success: true, data: `当前信任分已达标（${trustBriefLine(overview)}），不需要任务；可以直接调用「告诉应用锁密码」或「解锁应用」。`, userNotice: "信任分已经够解锁了" };
            }
            const library = overview.punishLibrary;
            const wanted = String(call.args?.taskId || call.args?.kind || "").trim().toLowerCase();
            const picked = wanted
                ? library.find(item => item.id.toLowerCase() === wanted || item.kind.toLowerCase() === wanted || item.title.toLowerCase().includes(wanted) || wanted.includes(item.kind.toLowerCase()))
                : library[0];
            if (!picked) {
                return {
                    name: call.name,
                    success: false,
                    error: `找不到这个惩罚库任务。可用任务：${library.map(item => `${item.id}(${item.kind})`).join("、")}`,
                    userNotice: "惩罚库里没有这个任务",
                };
            }
            const note = String(call.args?.note || "").trim().slice(0, 200);
            const created = createUnlockTask(characterId, picked, note);
            if (!created.ok || !created.task) return { name: call.name, success: false, error: created.error || "布置任务失败", userNotice: "任务布置失败" };
            const task = created.task;
            return {
                name: call.name,
                success: true,
                data: `已布置解锁任务 ${task.id}：《${task.title}》${task.detail ? "（" + task.detail + "）" : ""}。\n证据要求：${task.evidence}\n请把任务告诉用户，并让用户在私聊里提交对应证据；你实际看到证据后再调用「判定解锁任务」。只有通过后用户才能凭此解锁一次。`,
                userNotice: `${character?.name || "TA"} 给你布置了解锁任务：${task.title}`,
            };
        }
        if (call.name === "判定解锁任务") {
            const passed = call.args?.passed === true || String(call.args?.passed || "").toLowerCase() === "true";
            const reason = String(call.args?.reason || "").trim();
            const result = decideUnlockTask(characterId, String(call.args?.taskId || ""), passed, reason);
            if (!result.ok || !result.task || !result.trust) return { name: call.name, success: false, error: result.error || "任务判定失败", userNotice: "任务判定失败" };
            if (result.task.status === "passed") {
                return {
                    name: call.name,
                    success: true,
                    data: `任务「${result.task.title}」判定通过：行为分 +2，并获得一次解锁资格。${trustBriefLine(result.trust)}。现在可以调用「告诉应用锁密码」或「解锁应用」完成本次解锁，并把这个结果告诉用户。`,
                    userNotice: "任务通过了，已获得一次解锁资格",
                };
            }
            return {
                name: call.name,
                success: true,
                data: `任务「${result.task.title}」判定未通过，理由：${reason || "证据不足"}。锁仍然生效；可以要求用户补充证据，或重新布置另一个惩罚库任务。`,
                userNotice: "任务还没通过",
            };
        }
        if (call.name === "告诉应用锁密码") {
            const status = appLockStatus();
            if (!status.ok || !status.running) throw new Error("现在没有应用锁在生效");
            if (status.charId !== characterId) throw new Error("这个应用锁不是你下的");
            const trust = getTrustStatus(characterId);
            const taskGrant = hasTaskUnlockGrant(characterId);
            if (!trust.canUnlock && !taskGrant) {
                return {
                    name: call.name,
                    success: true,
                    data: `不能直接告诉密码：${trustBriefLine(trust)}。请先查看信任分，从惩罚库选一个任务用「布置解锁任务」布置给用户，等用户提交照片/截图/文字证据后再「判定解锁任务」；也可以先给 1-5 分钟临时通行。`,
                    userNotice: `TA 说信任还不够（${trust.finalScore}/${trust.threshold}）`,
                };
            }
            const revealed = appLockReveal();
            if (!revealed.ok || !revealed.password) throw new Error(revealed.reason || "密码读取失败");
            const usedTask = !trust.canUnlock && taskGrant;
            if (usedTask) consumeTaskUnlockGrant(characterId);
            return {
                name: call.name,
                success: true,
                data: `密码是 ${revealed.password}。只在私聊里告诉用户，不要公开，也不要在锁页/设置里展示。${usedTask ? "（本次使用了一次已通过的解锁任务资格）" : ""}`,
                userNotice: "TA 把密码悄悄告诉你了",
                persistToHistory: false,
            };
        }
        if (call.name === "解锁应用") {
            const status = appLockStatus();
            if (!status.ok || !status.running) throw new Error("现在没有应用锁在生效");
            if (status.charId !== characterId) throw new Error("这不是你发起的应用锁，不能替别人解除");
            const trust = getTrustStatus(characterId);
            const taskGrant = hasTaskUnlockGrant(characterId);
            if (!trust.canUnlock && !taskGrant) {
                return {
                    name: call.name,
                    success: true,
                    data: `不能直接解除：${trustBriefLine(trust)}。请先查看信任分，从惩罚库选一个任务用「布置解锁任务」布置给用户，等用户提交证据并「判定解锁任务」通过后再解锁；也可以先给 1-5 分钟临时通行。`,
                    userNotice: `TA 说信任还不够（${trust.finalScore}/${trust.threshold}）`,
                };
            }
            const result = appLockStop();
            if (!result.ok) throw new Error(result.reason || "解锁失败");
            const usedTask = !trust.canUnlock && taskGrant;
            if (usedTask) consumeTaskUnlockGrant(characterId);
            return { name: call.name, success: true, data: `已解除当前应用锁。${usedTask ? "（本次使用了一次已通过的解锁任务资格）" : ""}`, userNotice: "把应用锁解除了" };
        }
        if (call.name === "查看应用锁") {
            const status = appLockStatus();
            const trustLine = trustBriefLine(getTrustStatus(characterId));
            if (!status.ok) return { name: call.name, success: true, data: "当前没有应用锁。\n" + trustLine, userNotice: "没有应用锁" };
            if (!status.running) return { name: call.name, success: true, data: "当前没有应用锁。\n" + trustLine, userNotice: "没有应用锁" };
            const monitorNote = status.monitoringAvailable === false
                ? "；但前台应用监测权限不可用，自动拦截可能失效，请检查使用情况访问或无障碍服务"
                : "";
            const startedAt = Number((status as unknown as { startedAt?: number }).startedAt) || 0;
            const elapsedMinutes = startedAt > 0 ? Math.max(0, Math.floor((Date.now() - startedAt) / 60_000)) : 0;
            const remainingMinutes = status.expiresAt ? Math.max(0, Math.ceil((status.expiresAt - Date.now()) / 60_000)) : 0;
            const overview = getTrustOverview(characterId);
            const task = overview.pendingTask;
            return {
                name: call.name,
                success: true,
                data: `正在锁：${status.label || status.target}${monitorNote}\n已进行：${elapsedMinutes} 分钟，预计剩余：${remainingMinutes} 分钟\n${trustLine}\n当前解锁任务：${task ? `${task.title}（${task.status}）` : "无"}`,
                userNotice: "看了一眼应用锁",
            };
        }
        // 使用时长规则在原生层按触发应用锁定；显式多应用工具仍走 appLockStart 的多目标路径。
        const requested = (Array.isArray(call.args?.apps) ? call.args.apps as unknown[] : [call.args?.app])
            // 现实桥旧规则会把多个应用写成 "小红书,星布谷地"；统一拆成多个目标。
            .flatMap(value => String(value || "").split(/[,，、]/))
            .map(value => value.trim())
            .filter(Boolean);
        const wantedNames = requested.slice(0, 10);
        if (!wantedNames.length) throw new Error("需要 app 或 apps（应用名或包名）");
        const apps = listInstalledApps();
        if (!apps.ok) throw new Error(apps.reason || "读不到应用列表");
        const norm = (v: string) => v.trim().toLowerCase();
        const selected = wantedNames.map(wanted => {
            const target = norm(wanted);
            const exact = apps.apps.find(a => norm(a.package) === target)
                || apps.apps.find(a => norm(a.label) === target);
            if (exact) return exact;
            // The signal payload carries the app label plus usage text
            // ("QQ音乐 今天已累计使用 90 分钟"). Multiple installed labels can be
            // substrings of it (QQ / QQ音乐), so prefer the longest label instead
            // of whichever app happens to come first in the installed list.
            return apps.apps
                .filter(a => norm(a.label).includes(target) || target.includes(norm(a.label)) || norm(a.package).includes(target))
                .sort((a, b) => b.label.length - a.label.length)[0];
        });
        const missing = wantedNames.filter((_, index) => !selected[index]);
        if (missing.length) throw new Error("找不到应用：" + missing.join("、"));
        const uniqueApps = [...new Map(selected.filter(Boolean).map(app => [app!.package, app!])).values()];
        const targets = uniqueApps.map(app => app.package);
        const labels = Object.fromEntries(uniqueApps.map(app => [app.package, app.label]));
        const style = call.args?.style && typeof call.args.style === "object" ? call.args.style as Record<string, unknown> : {};
        const sessionId = resolveAppLockChatSessionId(characterId);
        const durationMinutes = Math.max(1, Math.min(360, Number(call.args?.durationMinutes) || 30));
        const startAtRaw = call.args?.startAt, endAtRaw = call.args?.endAt;
        if (startAtRaw || endAtRaw) {
            const hasStart = startAtRaw !== undefined && startAtRaw !== null && String(startAtRaw).trim() !== "";
            const startAt = hasStart ? parseAppLockTimestamp(startAtRaw) : Date.now();
            const endAt = parseAppLockTimestamp(endAtRaw);
            if (!Number.isFinite(startAt) || !Number.isFinite(endAt) || endAt <= startAt) throw new Error("定时锁应用需要有效的开始和结束时间，结束必须晚于开始。");
            if (endAt <= Date.now()) throw new Error("定时锁的结束时间已经过去。");
            if (endAt - startAt > 6 * 60 * 60 * 1000) throw new Error("角色应用锁最长 6 小时。");
            const result = appLockSchedule({
                id: `role-app-lock-${characterId}-${Date.now()}`, startAt, endAt,
                targets: JSON.stringify(targets), labels: JSON.stringify(labels),
                charId: characterId, charName: character?.name || "TA", avatar: character?.avatar || "",
                style, sessionId,
            });
            if (!result.ok) throw new Error(result.reason || "定时锁应用失败");
            const names = uniqueApps.map(app => app.label).join("、");
            return { name: call.name, success: true, data: `已预约在 ${new Date(startAt).toLocaleString()} 到 ${new Date(endAt).toLocaleString()} 限制「${names}」。到点由手机原生闹钟启动，即使 Float 没打开也会执行。`, userNotice: `已预约定时锁定：${names}` };
        }
        const result = appLockStart({
            targets, labels, charId: characterId, charName: character?.name || "TA",
            avatar: character?.avatar || "", style, durationMinutes, sessionId,
        });
        if (!result.ok) throw new Error(result.reason || "锁应用失败");
        const names = uniqueApps.map(app => app.label).join("、");
        return { name: call.name, success: true, data: `已同时限制「${names}」，最长 ${durationMinutes} 分钟后自动解除。密码由系统生成；用户可返回与你的私聊，按信任分决定是否告知密码或解锁。`, userNotice: `已为「${names}」开启使用限制` };
    } catch (error) {
        return { name: call.name, success: false, error: error instanceof Error ? error.message : String(error), continueConversation: false, persistToHistory: false, userNotice: "应用锁操作失败" };
    }
}

const DUAL_PET_TOOL_ACTIONS: Record<string, PetToolAction> = {
    "抱抱用户": "hug", "亲亲用户": "kiss", "牵住用户的手": "hand", "松开手": "release", "查看桌宠状态": "status",
};
function isDualPetToolName(name: string): boolean {
    return Object.prototype.hasOwnProperty.call(DUAL_PET_TOOL_ACTIONS, name);
}

/** 桌宠互动：角色想让桌面上的小人做什么，交给正在运行的桌宠去做。
 *  小人没动时要让角色知道为什么，它才能自然地接话，而不是假装已经抱到了。 */
const DUAL_PET_BAND_TEXT: Record<string, string> = { happy: "开心", neutral: "平静", tired: "疲惫", sad: "伤心", angry: "生气" };
async function executeDualPetTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(DUAL_PET_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "桌宠互动能力未启用", continueConversation: false, persistToHistory: false, userNotice: "桌宠互动能力未启用" };
    }
    if (!isSupportedChatToolContext(context)) {
        return { name: call.name, success: false, error: "桌宠互动只能在聊天里使用", continueConversation: false, persistToHistory: false };
    }
    const characterId = context.characterId;
    const action = DUAL_PET_TOOL_ACTIONS[call.name];
    const line = typeof call.args?.line === "string" ? call.args.line : "";
    // 连击次数：亲亲/抱抱可填 count（兼容 times / repeat），1-20，其余动作固定 1。
    const rawCount = call.args?.count ?? call.args?.times ?? call.args?.repeat;
    const parsedCount = typeof rawCount === "number" ? rawCount : typeof rawCount === "string" ? Number(rawCount) : 1;
    const repeatable = action === "kiss" || action === "hug";
    const count = repeatable && Number.isFinite(parsedCount)
        ? Math.max(1, Math.min(20, Math.round(parsedCount)))
        : 1;
    const result = requestPetToolAction({ action, characterId, line, count });
    const userName = petUserName(characterId);
    const status = result.status;
    const moodNote = `你的心情值现在是 ${status.moodValue}（${DUAL_PET_BAND_TEXT[status.moodBand] ?? status.moodBand}）`;
    if (!result.ok) {
        // The pet refusing (switched off, the user angry, another character on
        // screen) is still an answered call: the reason is what the role learns.
        return { name: call.name, success: true, data: `${result.reason}${status.enabled ? `${moodNote}。` : ""}`, userNotice: "桌面上的小人没有动" };
    }
    const said = result.said ? `你的小人当场说：「${result.said}」` : "";
    const data = action === "status"
        ? `桌面上的小人此刻${status.holdingHands ? `正和${userName}牵着手` : "没有牵着手"}；${moodNote}。`
        : action === "release" ? `你松开了${userName}的手。`
        : action === "hug" ? (count > 1 ? `你走过去连着抱了${userName}的小人 ${count} 下。${said}` : `你走过去抱住了${userName}的小人。${said}`)
        : action === "kiss" ? (count > 1 ? `你凑过去连着亲了${userName}的小人 ${count} 口。${said}` : `你凑过去亲了${userName}的小人一下。${said}`)
        : `你牵起了${userName}的手，现在一直牵着。${said}`;
    // The interaction already wrote its own line into the chat, so a success
    // adds no "在桌面上亲了你一下" notice on top of it.
    const userNotice = action === "status" ? "看了一眼桌面上的自己" : undefined;
    return { name: call.name, success: true, data, userNotice, quiet: action !== "status" };
}

function isAnonymousQaToolName(name: string): boolean {
    return name === "匿名提问" || name === "回答匿名提问" || name === "查看匿名提问箱";
}

async function executeAnonymousQaTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(ANONYMOUS_QA_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "匿名提问箱能力未启用", continueConversation: false, persistToHistory: false, userNotice: "匿名提问箱能力未启用" };
    }
    const characterId = context?.characterId;
    if (!characterId) return { name: call.name, success: false, error: "缺少角色上下文", continueConversation: false, persistToHistory: false };
    try {
        if (call.name === "匿名提问") {
            const rawTargetType = String(call.args?.targetType || "").trim();
            if (rawTargetType !== "character" && rawTargetType !== "user") {
                throw new Error("targetType 必须明确填写 character 或 user");
            }
            const targetType = rawTargetType as "character" | "user";
            const targetId = String(call.args?.targetId || "").trim();
            if (!targetId) throw new Error("targetId 是必填项：问角色填写角色 ID，问用户填写 user");
            const question = String(call.args?.question || "").trim();
            if (!question) throw new Error("问题不能为空");
            const row = askAnonymousQuestion({
                askerType: "character", askerId: characterId,
                targetType, targetId, question,
                audience: "public",
            });
            return { name: call.name, success: true, data: `已匿名提问（${row.askerAlias}）：${question}`, userNotice: "匿名问了一个问题" };
        }
        if (call.name === "回答匿名提问") {
            const questionId = String(call.args?.questionId || "").trim();
            const answer = String(call.args?.answer || "").trim();
            if (!questionId || !answer) throw new Error("需要 questionId 和 answer");
            const target = loadAnonymousQa().find(q => q.id === questionId);
            if (!target || target.targetType !== "character" || target.targetId !== characterId) throw new Error("这个问题不是问你的");
            answerAnonymousQuestion(questionId, answer, { targetType: "character", targetId: characterId });
            return { name: call.name, success: true, data: `已匿名回答：${answer}`, userNotice: "回答了一个匿名提问" };
        }
        const shared = loadAnonymousQa().slice(0, 40);
        const lines = shared.map(q => `[${q.status === "answered" ? "已回答" : "待回答"}] ${q.askerAlias} → ${q.targetType === "user" ? "用户" : "另一位角色"}：${q.question}${q.answer ? "；回答：" + q.answer : ""}${q.targetType === "character" && q.targetId === characterId && q.status === "pending" ? "；这是问你的，可回答，questionId=" + q.id : ""}`);
        return { name: call.name, success: true, data: lines.length ? lines.join("\n") : "共享匿名提问箱目前还没有问题", userNotice: "看了看匿名提问箱" };
    } catch (error) {
        return { name: call.name, success: false, error: error instanceof Error ? error.message : String(error), continueConversation: false, persistToHistory: false, userNotice: "匿名提问箱操作失败" };
    }
}

function isCharacterEconomyToolName(name: string): boolean {
    return name === "记录角色收入" || name === "记录角色支出" || name === "查看角色账本"
        || name === "查看亲属卡" || name === "使用亲属卡" || name === "开亲属卡"
        || name === "查看共同小金库" || name === "存入共同小金库" || name === "设置小金库定期存款" || name === "帮我记账";
}

async function executeCharacterEconomyTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CHARACTER_ECONOMY_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "角色收支能力未启用", continueConversation: false, persistToHistory: false, userNotice: "角色收支能力未启用" };
    }
    const characterId = context?.characterId;
    if (!characterId) {
        return { name: call.name, success: false, error: "缺少角色上下文", continueConversation: false, persistToHistory: false };
    }
    try {
        if (call.name === "帮我记账") {
            const direction = String(call.args?.direction || "").trim();
            if (direction !== "income" && direction !== "expense") throw new Error("请明确这笔是收入还是支出");
            const amount = Number(call.args?.amount);
            const title = String(call.args?.title || "").trim();
            if (!Number.isFinite(amount) || amount <= 0 || !title) throw new Error("需要有效金额和用途/来源");
            const category = String(call.args?.category || "其他").trim() || "其他";
            const result = recordWalletBookkeeping({
                direction,
                amount,
                title,
                category,
                note: String(call.args?.note || "").trim(),
                occurredAt: call.args?.occurredAt ? String(call.args.occurredAt) : undefined,
                reference: call.args?.reference ? String(call.args.reference) : undefined,
            });
            if (!result.ok) throw new Error(result.error || "用户钱包记账失败");
            return {
                name: call.name,
                success: true,
                data: `已为用户记下一笔${direction === "income" ? "收入" : "支出"}：¥${amount} · ${category} · ${title}。用户钱包余额 ¥${result.state.balance}`,
                userNotice: `帮你记了一笔${direction === "income" ? "收入" : "支出"}：${title} · ¥${amount}`,
            };
        }
        if (call.name === "记录角色收入") {
            const amount = Number(call.args?.amount);
            const note = String(call.args?.note || "").trim();
            if (!Number.isFinite(amount) || amount <= 0) throw new Error("收入金额必须是正数");
            if (!note) throw new Error("收入需要写清来源");
            const category = String(call.args?.category || "其他").trim() || "其他";
            const ledger = characterEarn(characterId, amount, category, note, call.args?.ref ? String(call.args.ref) : undefined);
            return { name: call.name, success: true, data: `收入 ¥${amount}（${category}）已记账，余额 ¥${ledger.balance}`, userNotice: `记了一笔收入：${note} · ¥${amount}` };
        }
        if (call.name === "记录角色支出") {
            const amount = Number(call.args?.amount);
            const note = String(call.args?.note || "").trim();
            if (!Number.isFinite(amount) || amount <= 0) throw new Error("支出金额必须是正数");
            if (!note) throw new Error("支出需要写清用途");
            const category = String(call.args?.category || "其他").trim() || "其他";
            const ledger = characterSpend(characterId, amount, category, note, call.args?.ref ? String(call.args.ref) : undefined);
            return { name: call.name, success: true, data: `支出 ¥${amount}（${category}）已记账，余额 ¥${ledger.balance}`, userNotice: `记了一笔支出：${note} · ¥${amount}` };
        }
        if (call.name === "查看亲属卡") {
            // 选择性查询：角色主动调用才返回卡片与流水明细，不往记忆里塞推送。
            const cards = loadFamilyCards().filter(card => card.issuerId === characterId || card.beneficiaryId === characterId);
            if (!cards.length) return { name: call.name, success: true, data: "现在没有和你相关的亲属卡", userNotice: "没有亲属卡" };
            const rawLimit = Number(call.args?.limit);
            const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.floor(rawLimit))) : 10;
            const requestedCardId = String(call.args?.cardId || "").trim();
            const scoped = requestedCardId ? cards.filter(card => card.id === requestedCardId) : cards;
            if (requestedCardId && !scoped.length) throw new Error("找不到这张亲属卡，或它和你无关");
            const lines = scoped.map(card => {
                const txs = loadFamilyCardTransactions(card.id).slice(0, limit);
                const cardState = card.claimStatus === "pending" ? "等待接收人确认" : card.claimStatus === "declined" ? "邀请已拒绝" : card.status === "active" ? "生效" : "暂停";
                const head = `${card.id} · ${card.label} · ${card.issuerType === "user" ? "用户给你" : "你给用户"} · 额度 ¥${card.monthlyLimit} · 已用 ¥${card.usedThisPeriod} · ${cardState}`;
                if (!txs.length) return head + "\n  （这张卡还没有消费流水）";
                const body = txs.map(tx => `  ${new Date(tx.at).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })} · ${tx.title}${tx.detail ? "：" + tx.detail : ""} · ¥${tx.amount} · 用后已用 ¥${tx.usedAfter}`).join("\n");
                return head + "\n" + body;
            }).join("\n");
            return { name: call.name, success: true, data: lines, userNotice: "看了看亲属卡" };
        }
        if (call.name === "使用亲属卡") {
            const cardId = String(call.args?.cardId || "").trim();
            const amount = Number(call.args?.amount);
            const title = String(call.args?.title || "").trim();
            if (!cardId || !Number.isFinite(amount) || amount <= 0 || !title) throw new Error("需要 cardId、amount 和 title");
            const card = loadFamilyCards().find(item => item.id === cardId);
            if (!card) throw new Error("找不到这张亲属卡");
            if (card.beneficiaryType !== "character" || card.beneficiaryId !== characterId) throw new Error("这张亲属卡不是给你的");
            const result = spendWithFamilyCard(cardId, amount, title, String(call.args?.detail || title), "角色消费");
            if (!result.ok) throw new Error(result.error || "亲属卡消费失败");
            return { name: call.name, success: true, data: `已用亲属卡 ${cardId} 消费 ¥${amount}，本月已用 ¥${result.card?.usedThisPeriod}`, userNotice: `用亲属卡付了「${title}」 ¥${amount}` };
        }
        if (call.name === "开亲属卡") {
            const session = context?.sessionId ? loadChatSessions().find(item => item.id === context.sessionId) : undefined;
            if (context?.appId !== "chat" || context.sourceEngine !== "chat" || !session || session.isGroup || resolveSessionCharacterId(session) !== characterId) {
                throw new Error("请在你和用户的私聊中开亲属卡");
            }
            const label = String(call.args?.label || "").trim();
            const monthlyLimit = Number(call.args?.monthlyLimit);
            if (!label) throw new Error("需要卡名 label");
            if (!Number.isFinite(monthlyLimit) || monthlyLimit <= 0) throw new Error("月额度必须是正数");
            const resetDay = Number(call.args?.resetDay);
            const card = createFamilyCardForCharacter(characterId, {
                label,
                monthlyLimit,
                resetDay: Number.isFinite(resetDay) ? resetDay : 1,
            });
            const character = loadCharacters().find(item => item.id === characterId);
            pushChatMessage({
                sessionId: session.id,
                role: "assistant",
                senderCharacterId: characterId,
                senderName: character?.name,
                content: "我给你开好了一张亲属卡「" + card.label + "」，每月额度 ¥" + card.monthlyLimit + "，现在就可以用了。",
                mediaType: "family_card",
                mediaData: {
                    familyCardId: card.id,
                    familyCardLabel: card.label,
                    familyCardMonthlyLimit: card.monthlyLimit,
                    familyCardIssuerType: "character",
                    familyCardBeneficiaryType: "user",
                    familyCardIssuerName: character?.name || "TA",
                    familyCardClaimStatus: "accepted",
                },
            });
            return {
                name: call.name,
                success: true,
                data: "已开通并把亲属卡「" + card.label + "」发送到当前私聊。每月额度 ¥" + card.monthlyLimit + "，现在用户就可以使用；消费会从你的角色账本扣款。卡 id=" + card.id,
                userNotice: "给你开了一张亲属卡「" + card.label + "」· 已立即生效",
            };
        }
        if (call.name === "查看共同小金库") {
            const funds = loadJointFunds().filter(fund => fund.characterId === characterId);
            const lines = funds.map(fund => {
                const txs = loadJointFundTransactions(fund.id).slice(0, 5).map(tx => `${tx.memberType === "user" ? "用户" : "你"}${tx.kind === "deposit" ? "存入" : "取出"} ¥${tx.amount} · ${tx.note}`);
                return `${fund.id} · ${fund.name} · 状态：${fund.status === "completed" ? "目标已达成" : fund.status === "paused" ? "已暂停" : "进行中"} · 目标 ¥${fund.goalAmount} · 已攒 ¥${fund.balance}\n${txs.join("\n")}`;
            });
            return { name: call.name, success: true, data: lines.length ? lines.join("\n\n") : "现在没有共同小金库", userNotice: lines.length ? "看了看共同小金库" : "没有共同小金库" };
        }
        if (call.name === "存入共同小金库") {
            const fundId = String(call.args?.fundId || "").trim();
            const amount = Number(call.args?.amount);
            if (!fundId || !Number.isFinite(amount) || amount <= 0) throw new Error("需要 fundId 和 amount");
            const fund = loadJointFunds().find(item => item.id === fundId);
            if (!fund || fund.characterId !== characterId) throw new Error("这个小金库不是你和用户的");
            const result = depositToJointFund(fundId, "character", characterId, amount, String(call.args?.note || "角色存入"));
            if (!result.ok) throw new Error(result.error || "存入失败");
            return { name: call.name, success: true, data: `已存入 ¥${amount}，小金库余额 ¥${result.fund?.balance}`, userNotice: `往共同小金库存了 ¥${amount}` };
        }
        if (call.name === "设置小金库定期存款") {
            const session = context?.sessionId ? loadChatSessions().find(item => item.id === context.sessionId) : undefined;
            if (context?.appId !== "chat" || context.sourceEngine !== "chat" || !session || session.isGroup || resolveSessionCharacterId(session) !== characterId) {
                throw new Error("请在与自己的私聊中设置定期存款，方便目标完成后回来询问你。");
            }
            const fundId = String(call.args?.fundId || "").trim();
            const cadence = String(call.args?.cadence || "").trim();
            const amount = Number(call.args?.amount);
            if (!fundId || !["daily", "weekly", "monthly"].includes(cadence) || !Number.isFinite(amount) || amount <= 0) {
                throw new Error("需要有效的小金库、定期频率和每次存入金额");
            }
            const fund = loadJointFunds().find(item => item.id === fundId && item.characterId === characterId && item.status === "active");
            if (!fund) throw new Error("只能为你自己参与且仍在进行中的小金库设置定期存款");
            const plan = setJointFundPlanForCharacter(characterId, { fundId, cadence: cadence as "daily" | "weekly" | "monthly", amount, sessionId: session.id });
            if (!plan) throw new Error("定期存款计划设置失败");
            const cadenceLabel = cadence === "daily" ? "每天" : cadence === "weekly" ? "每周" : "每月";
            return {
                name: call.name,
                success: true,
                data: `已设置「${fund.name}」定期存款：${cadenceLabel}存入 ¥${amount}，从你的角色账本扣款。目标达成后计划会自动停止；如果还有其他进行中的小金库，会再问你是否要更换目标。`,
                userNotice: `为「${fund.name}」设置了${cadenceLabel}定期存入 ¥${amount}`,
            };
        }
        const limit = Math.max(1, Math.min(100, Number(call.args?.limit) || 20));
        const ledger = ensureCharacterLedger(characterId);
        const latest = loadCharacterLedger(characterId);
        const lines = (latest?.transactions || []).slice(-limit).reverse().map(tx => `${tx.amount > 0 ? "+" : "-"}¥${Math.abs(tx.amount)} · ${tx.category} · ${tx.note} · 余额 ¥${tx.balanceAfter}`);
        return {
            name: call.name,
            success: true,
            data: `余额 ¥${ledger.balance}` + "\n" + (lines.length ? lines.join("\n") : "还没有收支记录"),
            userNotice: `你的余额是 ¥${ledger.balance}`,
        };
    } catch (error) {
        return { name: call.name, success: false, error: error instanceof Error ? error.message : String(error), continueConversation: false, persistToHistory: false, userNotice: "账本没有记上" };
    }
}

async function executeNoteWallTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(NOTE_WALL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "便签墙能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "便签墙能力未启用",
        };
    }

    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持便签墙动作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持便签墙动作",
        };
    }

    try {
        switch (call.name) {
            case "查看便签列表":
                return await executeNoteWallListTool(call.args);
            case "查看便签详情及评论":
                return await executeNoteWallDetailTool(call.args);
            case "发送便签":
                return await executeNoteWallCreateNoteTool(call.args, context.characterId);
            case "发送便签评论":
                return await executeNoteWallCreateCommentTool(call.args, context.characterId);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知便签墙动作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知便签墙动作",
    };
}

async function executePhotoWallTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(PHOTO_WALL_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "照片墙能力未启用（工具箱 → 内置能力）", continueConversation: false, persistToHistory: false, userNotice: "照片墙能力未启用" };
    }
    if (!isSupportedChatToolContext(context)) {
        return { name: call.name, success: false, error: "照片墙角色工具仅在私聊或群聊中可用", continueConversation: false, persistToHistory: false };
    }
    const character = loadCharacters().find(item => item.id === context.characterId);
    if (!character) return { name: call.name, success: false, error: "找不到当前角色档案。" };
    try {
        const state = loadPhotoWallState();
        if (call.name === "查看照片墙") {
            const rawLimit = Number(call.args?.limit);
            const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(5, Math.floor(rawLimit))) : 3;
            const visible = state.photos.filter(photo => photo.shareWithCharacters === true)
                .sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, limit);
            if (!visible.length) return { name: call.name, success: true, data: "照片墙目前没有用户共享给角色查看的照片。不要读取未共享的私人照片。" };
            return {
                name: call.name,
                success: true,
                data: "以下是用户明确共享给角色查看的照片。图片附件按顺序对应照片 ID；请基于真实图像描述，不要只根据标题臆测：\n"
                    + visible.map((photo, index) => `[${index + 1}] photoId=${photo.id}；标题=${photo.title || "未命名"}；说明=${photo.caption || "无"}；类型=${photo.kind}；背面留言=${photo.backNote || "无"}`).join("\n"),
                mediaAttachments: visible.slice(0, 3).map(photo => ({ type: "image" as const, url: photo.mediaRef, title: photo.title || "照片墙共享照片" })),
            };
        }
        if (call.name === "添加照片到照片墙") {
            const description = String(call.args?.description ?? "").trim().slice(0, 1200);
            if (description.length < 5) return { name: call.name, success: false, error: "请提供至少 5 个字符的具体画面描述。" };
            const rawKind = String(call.args?.kind ?? "moment");
            const kinds = ["favorite", "selfie", "candid", "scenery", "object", "moment"] as const;
            const kind = (kinds as readonly string[]).includes(rawKind) ? rawKind as PhotoWallPhoto["kind"] : "moment";
            const result = await generateImageFromConfiguredApi({ description, characterId: character.id, appId: "photo_wall", participantIds: [character.id] });
            if (!result?.mediaRef) throw new Error("生图服务没有返回图片，请检查图像生成 API 配置。");
            const createdAt = new Date().toISOString();
            const photo: PhotoWallPhoto = {
                id: createPhotoWallId(), mediaRef: result.mediaRef, createdAt, ownerType: "character",
                ownerId: character.id, ownerName: character.name, kind,
                title: String(call.args?.title ?? "").trim().slice(0, 80) || (character.name + "留下的照片"),
                caption: String(call.args?.caption ?? "").trim().slice(0, 300) || "由角色主动添加到照片墙的生活照片。",
                backNote: "", tags: [kind], annotations: [], shareWithCharacters: true,
                generationPrompt: result.prompt, source: "generated",
            };
            const record: PhotoWallCreationRecord = {
                id: createPhotoWallId(), createdAt, authorType: "character", authorId: character.id,
                authorName: character.name, narrative: character.name + "主动生成并添加了一张照片到共同照片墙。",
                photoIds: [photo.id], layers: [], doodles: [],
            };
            savePhotoWallState({ ...state, photos: [...state.photos, photo], creationRecords: [...(state.creationRecords ?? []), record] });
            return { name: call.name, success: true, data: character.name + "已把新照片「" + photo.title + "」添加到照片墙。", mediaAttachments: [{ type: "image", url: photo.mediaRef, title: photo.title }], userNotice: character.name + "添加了一张照片到照片墙" };
        }
        if (call.name === "在照片墙涂鸦") {
            const target = call.args?.target === "wall" ? "wall" : "photo";
            const photoId = String(call.args?.photoId ?? "").trim();
            const photo = target === "photo"
                ? state.photos.find(item => item.id === photoId && item.shareWithCharacters === true)
                : undefined;
            if (target === "photo" && !photo) return { name: call.name, success: false, error: "找不到该照片，或该照片没有共享给角色。请先调用「查看照片墙」获取可用 photoId；若要在公共画布创作，请设置 target=wall。" };
            const kind = call.args?.kind === "stroke" ? "stroke" : call.args?.kind === "sticker" ? "sticker" : "";
            const pointsRaw = call.args?.points;
            if (!kind || !Array.isArray(pointsRaw)) return { name: call.name, success: false, error: "需要 kind 和 points 参数。" };
            const points = pointsRaw.slice(0, 80).map((point: unknown) => {
                if (!point || typeof point !== "object") return null;
                const x = Number((point as { x?: unknown }).x), y = Number((point as { y?: unknown }).y);
                return Number.isFinite(x) && Number.isFinite(y) && x >= 0 && x <= 1 && y >= 0 && y <= 1 ? { x, y } : null;
            });
            if (points.some(point => point === null) || points.length < (kind === "stroke" ? 2 : 1)) return { name: call.name, success: false, error: kind === "stroke" ? "笔迹至少需要 2 个有效的 0-1 坐标点。" : "贴纸需要 1 个有效的 0-1 坐标点。" };
            const color = String(call.args?.color ?? "#c2705a");
            if (!/^#[0-9a-f]{3,8}$/i.test(color)) return { name: call.name, success: false, error: "颜色必须是十六进制颜色值。" };
            const side = call.args?.side === "back" ? "back" : "front";
            const doodle: PhotoWallDoodle = {
                id: createPhotoWallId(), kind, content: kind === "sticker" ? String(call.args?.content ?? "✦").slice(0, 12) : undefined,
                rotation: Math.max(-45, Math.min(45, Number(call.args?.rotation) || 0)),
                authorType: "character", authorId: character.id, authorName: character.name,
                color, width: Math.max(1, Math.min(12, Number(call.args?.width) || 4)),
                points: points as Array<{ x: number; y: number }>, createdAt: new Date().toISOString(),
            };
            const createdAt = new Date().toISOString();
            if (target === "wall") {
                const record: PhotoWallCreationRecord = {
                    id: createPhotoWallId(), createdAt, authorType: "character", authorId: character.id,
                    authorName: character.name,
                    narrative: character.name + "在照片墙公共画布上留下了新的涂鸦。",
                    photoIds: [], layers: [{ kind: "wall", doodles: [doodle] }], doodles: [doodle],
                };
                savePhotoWallState({ ...state, wallDoodles: [...(state.wallDoodles ?? []), doodle], creationRecords: [...(state.creationRecords ?? []), record] });
                return { name: call.name, success: true, data: character.name + "已在照片墙公共画布上追加了一笔涂鸦，原有内容没有被覆盖。", userNotice: character.name + "在照片墙留下了涂鸦" };
            }
            const nextPhoto = side === "back"
                ? { ...photo!, backDoodles: [...(photo!.backDoodles ?? []), doodle] }
                : { ...photo!, doodles: [...(photo!.doodles ?? []), doodle] };
            const record: PhotoWallCreationRecord = {
                id: createPhotoWallId(), createdAt, authorType: "character", authorId: character.id,
                authorName: character.name,
                narrative: character.name + "在「" + (photo!.title || "这张照片") + "」的" + (side === "back" ? "背面留言纸" : "正面相框") + "留下了新的涂鸦。",
                photoIds: [photo!.id], layers: [{ kind: "photo", photoId: photo!.id, side, doodles: [doodle] }], doodles: [doodle],
            };
            savePhotoWallState({
                ...state,
                photos: state.photos.map(item => item.id === photo!.id ? nextPhoto : item),
                creationRecords: [...(state.creationRecords ?? []), record],
            });
            return { name: call.name, success: true, data: character.name + "已在「" + (photo!.title || "这张照片") + "」" + (side === "back" ? "背面" : "正面") + "追加了一笔涂鸦，原有内容没有被覆盖。", userNotice: character.name + "在照片墙留下了涂鸦" };
        }
        return { name: call.name, success: false, error: "未知照片墙动作。" };
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { name: call.name, success: false, error: message, continueConversation: false, persistToHistory: false, userNotice: call.name + "失败：" + message };
    }
}

async function executeMusicControlTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const isLocal = isLocalMusicToolName(call.name);
    const capability = getInternalCapability(isLocal ? LOCAL_MUSIC_CAPABILITY_ID : MUSIC_CONTROL_CAPABILITY_ID);
    const capabilityLabel = isLocal ? "手机本地音乐" : "网易云音乐";
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: `${capabilityLabel}能力未启用`,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${capabilityLabel}能力未启用`,
        };
    }

    if (context?.appId !== "chat" && context?.appId !== "group_chat") {
        return {
            name: call.name,
            success: false,
            error: `当前场景暂不支持${capabilityLabel}动作`,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `当前场景暂不支持${capabilityLabel}动作`,
        };
    }

    try {
        switch (call.name) {
            case "查看音乐状态":
                return executeMusicStatusTool(call.name);
            case "查看音乐库概览":
                return await executeMusicOverviewTool(call.args);
            case "查看歌单歌曲":
                return await executeMusicPlaylistTracksTool(call.args);
            case "搜索音乐":
                return await executeMusicSearchTool(call.args);
            case "搜索本地音乐":
                return await executeLocalMusicSearchTool(call.args);
            case "浏览本地音乐":
                return await executeLocalMusicBrowseTool(call.args);
            case "随机播放本地音乐":
                return await executeLocalMusicRandomTool();
            case "查看本地音乐状态":
                return executeLocalMusicStatusTool();
            case "播放本地音乐":
                return executeLocalMusicPlayTool(call.args);
            case "暂停本地音乐":
                return executeLocalMusicPauseTool("pause");
            case "继续播放本地音乐":
                return executeLocalMusicPauseTool("resume");
            case "下一首本地音乐":
                return executeLocalMusicNextTool();
            case "用音乐应用播放":
                return executeLocalMusicAppPlayTool(call.args);
            case "播放音乐":
                return await executeMusicPlayTool(call.args);
            case "加入播放列表":
                return await executeMusicQueueTool(call.args);
            case "切换音乐":
                return executeMusicSwitchTool(call.args);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知网易云音乐动作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知网易云音乐动作",
    };
}

async function executeCalendarTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CALENDAR_MANAGEMENT_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: call.name,
            success: false,
            error: "日历管理能力未启用",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "日历管理能力未启用",
        };
    }

    if (!isSupportedChatToolContext(context)) {
        return {
            name: call.name,
            success: false,
            error: "当前场景暂不支持日历管理动作",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持日历管理动作",
        };
    }

    try {
        switch (call.name) {
            case "查看日程":
                return executeCalendarListTool(call.args, context.characterId);
            case "添加日程":
                return executeCalendarAddTool(call.args, context.characterId);
            case "修改日程":
                return executeCalendarUpdateTool(call.args, context.characterId);
            case "取消日程":
                return executeCalendarDeleteTool(call.args, context.characterId);
        }
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return {
            name: call.name,
            success: false,
            error: message,
            continueConversation: false,
            persistToHistory: false,
            userNotice: `${call.name}失败：${message}`,
        };
    }

    return {
        name: call.name,
        success: false,
        error: "未知日历管理动作",
        continueConversation: false,
        persistToHistory: false,
        userNotice: "未知日历管理动作",
    };
}

function executeCalendarListTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const date = normalizeCalendarDate(args.date ?? args.weekDate ?? args.week_date, { fallbackToToday: true });
    if (!date) return calendarToolFailure("查看日程", "日期格式无效，请使用 YYYY-MM-DD", "日期格式无效");
    const weekStart = getWeekStartIso(parseIsoDate(date));
    const plan = loadCalendarWeekPlan("character", characterId, weekStart);
    return {
        name: "查看日程",
        success: true,
        data: truncate(JSON.stringify({
            ownerType: "character",
            ownerId: characterId,
            weekStart,
            dates: getWeekDates(weekStart),
            items: sortScheduleItems(plan?.items ?? []).map(formatCalendarItemForTool),
        })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已查看日程",
    };
}

function executeCalendarAddTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("添加日程", parsed.error, parsed.notice);

    const weekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    const plan = upsertCalendarScheduleItem("character", characterId, weekStart, parsed.item);
    const saved = plan.items.find(item => item.title === parsed.item.title && item.date === parsed.item.date && item.startTime === parsed.item.startTime);
    dispatchCalendarUpdated();
    return {
        name: "添加日程",
        success: true,
        data: `日程添加成功：${formatCalendarItemSummary(saved ?? parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已添加日程",
    };
}

function executeCalendarUpdateTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("修改日程", "未找到匹配的日程", "未找到要修改的日程");

    const parsed = parseCalendarDraft(args);
    if (!parsed.ok) return calendarToolFailure("修改日程", parsed.error, parsed.notice);

    const nextWeekStart = getWeekStartIso(parseIsoDate(parsed.item.date));
    if (found.weekStart !== nextWeekStart) {
        deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    }
    upsertCalendarScheduleItem("character", characterId, nextWeekStart, {
        ...parsed.item,
        id: found.item.id,
        createdAt: found.item.createdAt,
    });
    dispatchCalendarUpdated();
    return {
        name: "修改日程",
        success: true,
        data: `日程修改成功：${formatCalendarItemSummary(parsed.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已修改日程",
    };
}

function executeCalendarDeleteTool(args: Record<string, unknown>, characterId: string): ToolResult {
    const found = findCalendarItemByArgs(args, "character", characterId);
    if (!found) return calendarToolFailure("取消日程", "未找到匹配的日程", "未找到要取消的日程");

    deleteCalendarScheduleItem("character", characterId, found.weekStart, found.item.id);
    dispatchCalendarUpdated();
    return {
        name: "取消日程",
        success: true,
        data: `日程已取消：${formatCalendarItemSummary(found.item)}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已取消日程",
    };
}

type CalendarDraftParseResult =
    | { ok: true; item: Omit<CalendarScheduleItem, "id" | "weekday" | "colorKey" | "createdAt" | "updatedAt"> }
    | { ok: false; error: string; notice: string };

function parseCalendarDraft(args: Record<string, unknown>): CalendarDraftParseResult {
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });
    if (!date) return { ok: false, error: "缺少有效日期，请使用 YYYY-MM-DD", notice: "日期格式无效" };

    const startTime = normalizeTime(cleanToolString(args.startTime ?? args.start_time ?? args.start, 16));
    const endTime = normalizeTime(cleanToolString(args.endTime ?? args.end_time ?? args.end, 16));
    if (!startTime || !endTime || !isCalendarTimeRangeAllowed(startTime, endTime)) {
        return { ok: false, error: "时间无效，需使用 HH:MM 且开始时间早于结束时间", notice: "日程时间无效" };
    }

    const title = cleanToolString(args.title ?? args.task ?? args.content, 120);
    if (!title) return { ok: false, error: "缺少 title 参数", notice: "日程事项为空" };

    const location = cleanToolString(args.location ?? args.place, 80) || "无";
    const emoji = sanitizeScheduleEmoji(cleanToolString(args.emoji ?? args.icon, 16));
    return {
        ok: true,
        item: {
            date,
            startTime,
            endTime,
            location,
            title,
            emoji,
            source: "generated",
        },
    };
}

function normalizeCalendarDate(value: unknown, options?: { fallbackToToday?: boolean }): string | null {
    const rawInput = cleanToolString(value, 24);
    const raw = rawInput || (options?.fallbackToToday ? formatIsoDate(new Date()) : "");
    if (!raw) return null;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const date = parseIsoDate(raw);
    if (Number.isNaN(date.getTime())) return null;
    return formatIsoDate(date) === raw ? raw : null;
}

function findCalendarItemByArgs(
    args: Record<string, unknown>,
    ownerType: CalendarOwnerType,
    ownerId: string,
): { weekStart: string; item: CalendarScheduleItem } | null {
    const itemId = cleanToolString(args.itemId ?? args.item_id ?? args.id, 120);
    const keyword = cleanToolString(args.keyword ?? args.query ?? args.title, 120);
    const date = normalizeCalendarDate(args.date, { fallbackToToday: false });

    if (itemId) {
        for (const plan of loadOwnerCalendarPlans(ownerType, ownerId)) {
            const found = plan.items.find(item => item.id === itemId);
            if (found) return { weekStart: plan.weekStart, item: found };
        }
    }

    if (!keyword) return null;
    for (const weekStart of getCalendarSearchWeekStarts(date)) {
        const plan = loadCalendarWeekPlan(ownerType, ownerId, weekStart);
        if (!plan) continue;
        const found = plan.items.find(item => calendarKeywordMatch(keyword, item.title, item.location));
        if (found) return { weekStart, item: found };
    }
    return null;
}

function getCalendarSearchWeekStarts(dateHint: string | null): string[] {
    const starts = new Set<string>();
    if (dateHint) starts.add(getWeekStartIso(parseIsoDate(dateHint)));
    const now = new Date();
    for (let offset = -4; offset <= 4; offset++) {
        const d = new Date(now);
        d.setDate(d.getDate() + offset * 7);
        starts.add(getWeekStartIso(d));
    }
    return [...starts];
}

function calendarKeywordMatch(keyword: string, title: string, location?: string): boolean {
    const kw = keyword.replace(/\s+/g, "");
    const t = title.replace(/\s+/g, "");
    if (!kw || !t) return false;
    if (t.includes(kw) || kw.includes(t)) return true;
    if (location && location !== "无") {
        const loc = location.replace(/\s+/g, "");
        const combined1 = loc + t;
        const combined2 = t + loc;
        if (kw.includes(combined1) || combined1.includes(kw)) return true;
        if (kw.includes(combined2) || combined2.includes(kw)) return true;
    }
    return false;
}

function formatCalendarItemForTool(item: CalendarScheduleItem): Record<string, unknown> {
    return {
        itemId: item.id,
        date: item.date,
        weekday: item.weekday || getWeekdayLabel(item.date),
        startTime: item.startTime,
        endTime: item.endTime,
        location: item.location,
        title: item.title,
        emoji: item.emoji || "",
        source: item.source,
    };
}

function formatCalendarItemSummary(item: Pick<CalendarScheduleItem, "date" | "startTime" | "endTime" | "location" | "title">): string {
    return `${item.date} ${item.startTime}-${item.endTime} @${item.location || "无"} ${item.title}`;
}

function calendarToolFailure(name: string, error: string, userNotice: string): ToolResult {
    return {
        name,
        success: false,
        error,
        continueConversation: false,
        persistToHistory: false,
        userNotice,
    };
}

function dispatchCalendarUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("calendar-updated"));
    }
}

// ── 角色电脑（角色自己的云端小电脑）───────────────

function agentComputerMimeFor(path: string): string {
    const ext = path.split(".").pop()?.toLowerCase() || "";
    const map: Record<string, string> = {
        png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
        mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4",
        mp4: "video/mp4", webm: "video/webm",
        txt: "text/plain", md: "text/markdown", json: "application/json", html: "text/html",
    };
    return map[ext] || "application/octet-stream";
}

async function executeAgentComputerTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const failed = (error: string, userNotice?: string): ToolResult => ({
        name: call.name, success: false, error, continueConversation: false, persistToHistory: false, userNotice,
    });
    const capability = getInternalCapability(AGENT_COMPUTER_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") return failed("角色电脑能力未启用");
    if (!isAgentComputerConfigured()) return failed("角色电脑尚未连接（设置 → 角色电脑）");
    if (!isSupportedChatToolContext(context)) return failed("当前场景暂不支持角色电脑");

    const workspace = characterWorkspace(context.characterId);
    const args = call.args || {};
    const op = String(args.op ?? "").trim();
    const path = String(args.path ?? "").trim();
    const baseName = path.split("/").pop() || path;

    try {
        if (op === "write") {
            const content = String(args.content ?? "");
            if (!path) return failed("缺少 path");
            if (!content) return failed("缺少 content");
            await agentComputerRequest("write", workspace, { path, content });
            return {
                name: call.name, success: true,
                data: `已写入自己电脑：${path}（${content.length} 字符）`,
                continueConversation: true, persistToHistory: false,
                userNotice: `📂 在自己的电脑上写下了《${baseName}》`,
            };
        }
        if (op === "read") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ content: string; truncated: boolean }>("read", workspace, { path, maxChars: 20000 });
            return {
                name: call.name, success: true,
                data: `${path} 的内容：\n${data.content}${data.truncated ? "\n…（已截断）" : ""}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "list") {
            const data = await agentComputerRequest<{ entries: Array<{ name: string; dir: boolean }> }>("list", workspace, { path: path || "/" });
            const listing = data.entries.length
                ? data.entries.map(entry => `${entry.dir ? "[目录]" : "[文件]"} ${entry.name}`).join("\n")
                : "（空目录）";
            return {
                name: call.name, success: true,
                data: `${path || "/"} 下：\n${listing}`,
                continueConversation: true, persistToHistory: false,
            };
        }
        if (op === "send") {
            if (!path) return failed("缺少 path");
            const data = await agentComputerRequest<{ base64: string }>("read_base64", workspace, { path });
            const mime = agentComputerMimeFor(path);
            const bytes = Uint8Array.from(atob(data.base64), c => c.charCodeAt(0));
            const type = inferMediaAttachmentType(path, baseName);
            const url = await storeMediaBlob(new Blob([bytes], { type: mime }), mime, type);
            return {
                name: call.name, success: true,
                data: `文件已发送：${baseName}`,
                continueConversation: true, persistToHistory: false,
                mediaAttachments: [{ type, url, title: baseName }],
            };
        }
        if (op === "exec") {
            const command = String(args.command ?? "").trim();
            if (!command) return failed("缺少 command");
            try {
                const data = await agentComputerRequest<{ exitCode: number; stdout: string; stderr: string }>(
                    "exec", workspace, { command });
                const parts = [`$ ${command}`, `退出码：${data.exitCode}`];
                if (data.stdout) parts.push(`stdout：\n${data.stdout}`);
                if (data.stderr) parts.push(`stderr：\n${data.stderr}`);
                if (!data.stdout && !data.stderr) parts.push("（无输出）");
                return {
                    name: call.name, success: true,
                    data: parts.join("\n"),
                    continueConversation: true, persistToHistory: false,
                    userNotice: `💻 在自己的电脑上运行了一条命令`,
                };
            } catch (err) {
                const message = err instanceof Error ? err.message : String(err);
                if (/shell 不可用|execution backend/i.test(message)) {
                    return failed("这台电脑是基础模式（没有 shell），改用 write / read / list 完成吧");
                }
                throw err;
            }
        }
        return failed("op 需为 write / read / list / send / exec 之一");
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        return failed(`角色电脑操作失败：${message}`);
    }
}

// ── Send File Tool ───────────────────────────────

async function executeSendFileTool(call: ToolCall): Promise<ToolResult> {
    const capability = getInternalCapability(SEND_FILE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "发送文件能力未启用", continueConversation: false, persistToHistory: false };
    }

    const args = call.args || {};
    const rawUrl = typeof args.url === "string" ? args.url.trim() : "";
    const fileType = typeof args.type === "string" ? args.type : "";
    const title = typeof args.title === "string" ? args.title.trim() : "";

    if (!rawUrl) {
        return { name: call.name, success: false, error: "缺少文件 URL", continueConversation: false };
    }

    const validTypes = ["audio", "image", "video", "file"] as const;
    const resolvedType = validTypes.includes(fileType as typeof validTypes[number])
        ? (fileType as typeof validTypes[number])
        : inferMediaAttachmentType(rawUrl, title);

    let finalUrl = rawUrl;

    if (/^https?:\/\//.test(rawUrl)) {
        try {
            const res = await proxyFetch(rawUrl, { method: "GET" });
            if (res.status >= 200 && res.status < 300) {
                let blob: Blob;
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        blob = new Blob([raw], { type: parsed.contentType || "application/octet-stream" });
                    } else {
                        blob = new Blob([res.text], { type: "application/octet-stream" });
                    }
                } catch {
                    blob = new Blob([res.text], { type: "application/octet-stream" });
                }
                finalUrl = await storeMediaBlob(blob, blob.type, resolvedType);
            }
        } catch { /* proxy failed — fall back to raw URL */ }
    }

    return {
        name: call.name,
        success: true,
        data: `文件已发送：${title || rawUrl}`,
        continueConversation: true,
        persistToHistory: false,
        mediaAttachments: [{ type: resolvedType, url: finalUrl, title: title || undefined }],
    };
}

function inferMediaAttachmentType(url: string, title: string): MediaAttachment["type"] {
    const source = `${title} ${url.split(/[?#]/)[0]}`.toLowerCase();
    if (/\.(png|jpe?g|gif|webp|bmp|svg|avif)$/i.test(source)) return "image";
    if (/\.(mp3|wav|ogg|m4a|aac|flac)$/i.test(source)) return "audio";
    if (/\.(mp4|webm|mov|m4v|avi|mkv)$/i.test(source)) return "video";
    return "file";
}

function musicToolSuccess(name: string, data: unknown, options?: { continueConversation?: boolean; userNotice?: string; persistToHistory?: boolean }): ToolResult {
    return {
        name,
        success: true,
        data: truncate(typeof data === "string" ? data : JSON.stringify(data, null, 2)),
        continueConversation: options?.continueConversation ?? true,
        persistToHistory: options?.persistToHistory ?? true,
        ...(options?.userNotice ? { userNotice: options.userNotice } : {}),
    };
}

function getMusicBridgeResult(toolName: string) {
    const bridge = getMusicControlBridge();
    if (!bridge) {
        return {
            result: {
                name: toolName,
                success: false,
                error: "音乐播放器未就绪",
                continueConversation: false,
                persistToHistory: false,
                userNotice: "音乐播放器未就绪",
            } as ToolResult,
            bridge: null,
        };
    }
    return { result: null, bridge };
}

function executeMusicStatusTool(toolName: string): ToolResult {
    const { result, bridge } = getMusicBridgeResult(toolName);
    if (result || !bridge) return result!;
    const state = bridge.getState();
    return musicToolSuccess(toolName, {
        currentTrack: state.currentTrack ? formatMusicTrackForTool(state.currentTrack) : null,
        isPlaying: state.isPlaying,
        playMode: state.playMode,
        currentTime: Math.round(state.currentTime),
        duration: Math.round(state.duration),
        queue: state.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: state.queue.length,
    });
}

async function executeMusicOverviewTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistLimit = clampToolInteger(args.playlistLimit ?? args.playlist_limit, 1, 30, 12);
    const localLimit = clampToolInteger(args.localLimit ?? args.local_limit, 1, 50, 20);
    const [localTracks, playlists, recentTracks, login] = await Promise.all([
        loadAllTracks().catch(() => []),
        isNeteaseConfigured() ? getUserPlaylists().catch(() => []) : Promise.resolve([]),
        isNeteaseConfigured() ? getUserRecord(1).catch(() => []) : Promise.resolve([]),
        getMusicLoginSummary(),
    ]);

    return musicToolSuccess("查看音乐库概览", {
        netease: login,
        localTracks: localTracks.slice(0, localLimit).map(formatMusicTrackForTool),
        localTrackCount: localTracks.length,
        playlists: playlists.slice(0, playlistLimit).map(playlist => ({
            playlistId: playlist.id,
            name: playlist.name,
            trackCount: playlist.trackCount,
            creator: playlist.creator,
        })),
        playlistCount: playlists.length,
        recentTracks: recentTracks.slice(0, 15).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicPlaylistTracksTool(args: Record<string, unknown>): Promise<ToolResult> {
    const playlistId = Number(args.playlistId ?? args.playlist_id ?? args.id);
    if (!Number.isFinite(playlistId) || playlistId <= 0) {
        return { name: "查看歌单歌曲", success: false, error: "缺少有效 playlistId" };
    }
    const offset = clampToolInteger(args.offset, 0, 10000, 0);
    const limit = clampToolInteger(args.limit, 1, 50, 30);
    const tracks = await getPlaylistTracks(playlistId);
    return musicToolSuccess("查看歌单歌曲", {
        playlistId,
        offset,
        limit,
        total: tracks.length,
        tracks: tracks.slice(offset, offset + limit).map(formatNeteaseTrackForTool),
    });
}

async function executeMusicSearchTool(args: Record<string, unknown>): Promise<ToolResult> {
    const query = cleanToolString(args.query ?? args.keyword ?? args.q, 120);
    if (!query) return { name: "搜索音乐", success: false, error: "缺少搜索关键词 query" };
    const limit = clampToolInteger(args.limit, 1, 20, 10);
    const results = await unifiedSearch(query);
    return musicToolSuccess("搜索音乐", {
        query,
        results: results.slice(0, limit).map(result => ({
            source: result.source,
            songId: result.source === "local" ? result.localTrack?.id : result.neteaseResult?.id,
            title: result.title,
            artist: result.artist,
        })),
    });
}

// ── 本地音乐工具（壳桥：MediaStore 搜索 + 内置播放器） ─────────────

type ShellLocalTrack = { title: string; artist: string; album: string; path: string; duration: number };
let lastLocalMusicTracks: ShellLocalTrack[] = [];
let lastLocalMusicIndex = 0;

function localMusicShellAvailable(): boolean {
    return typeof window !== "undefined"
        && Boolean((window as unknown as { AndroidShell?: { listLocalMusic?: unknown } }).AndroidShell?.listLocalMusic);
}

async function executeLocalMusicSearchTool(args: Record<string, unknown>): Promise<ToolResult> {
    if (!localMusicShellAvailable()) {
        return { name: "搜索本地音乐", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    if (!(await ensureLocalMusicPermission())) {
        return { name: "搜索本地音乐", success: false, error: "没有获得读取本地音频的权限（系统弹窗被拒绝或超时）", continueConversation: false, persistToHistory: false, userNotice: "需要允许读取本地音频" };
    }
    const query = String(args.query ?? args.keyword ?? "").trim();
    lastLocalMusicTracks = listLocalMusic(query);
    lastLocalMusicIndex = 0;
    setLocalMusicQueue(lastLocalMusicTracks);
    if (!lastLocalMusicTracks.length) {
        return { name: "搜索本地音乐", success: true, data: `手机里没找到匹配「${query}」的本地音乐。可以用「用音乐应用播放」拉起 QQ 音乐/系统播放器搜索，或换关键词再搜。`, userNotice: "本地没有匹配的歌" };
    }
    const lines = lastLocalMusicTracks.map((track, index) => `${index + 1}. ${track.title} · ${track.artist || "未知歌手"}${track.album ? " · " + track.album : ""}`).join("\n");
    return { name: "搜索本地音乐", success: true, data: `手机里找到 ${lastLocalMusicTracks.length} 首：\n${lines}\n\n用「播放本地音乐」(index 序号) 播放。`, userNotice: `找到 ${lastLocalMusicTracks.length} 首本地音乐` };
}

function executeLocalMusicStatusTool(): ToolResult {
    if (!localMusicShellAvailable()) {
        return { name: "查看本地音乐状态", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    const state = getLocalMusicState();
    if (!state?.ok) {
        return { name: "查看本地音乐状态", success: false, error: state?.error || "当前壳不支持读取播放状态", userNotice: "读取本地播放状态失败" };
    }
    if (!state.title) {
        return { name: "查看本地音乐状态", success: true, data: "当前没有本地音乐在播放。", userNotice: "当前没有本地音乐在播" };
    }
    const formatTime = (ms: number) => {
        const totalSeconds = Math.max(0, Math.floor(ms / 1000));
        return Math.floor(totalSeconds / 60) + ":" + String(totalSeconds % 60).padStart(2, "0");
    };
    const index = lastLocalMusicTracks.findIndex(track => track.path === state.path);
    const next = index >= 0 ? lastLocalMusicTracks[index + 1] : null;
    const queueNote = state.total > 0 ? `（队列第 ${Math.max(0, state.index) + 1}/${state.total} 首）` : "";
    return {
        name: "查看本地音乐状态",
        success: true,
        data: `当前${state.playing ? "正在播放" : "已暂停"}：${state.title} · ${state.artist || "未知歌手"}${queueNote}；进度 ${formatTime(state.position)}/${formatTime(state.duration)}。${next ? "下一首：" + next.title : "已经是队列最后一首"}`,
        userNotice: state.playing ? `正在播放「${state.title}」` : `「${state.title}」已暂停`,
    };
}

async function executeLocalMusicBrowseTool(args: Record<string, unknown>): Promise<ToolResult> {
    if (!localMusicShellAvailable()) {
        return { name: "浏览本地音乐", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    if (!(await ensureLocalMusicPermission())) {
        return { name: "浏览本地音乐", success: false, error: "没有获得读取本地音频的权限", continueConversation: false, persistToHistory: false, userNotice: "需要允许读取本地音频" };
    }
    const NL = String.fromCharCode(10);
    const query = String(args.query ?? args.keyword ?? "").trim();
    const random = String(args.mode ?? "").trim().toLowerCase() === "random" || Boolean(args.random);
    const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 20)));
    const offset = Math.max(0, Math.floor(Number(args.offset) || 0));
    const page = listLocalMusicPage(query, limit, offset, random);
    if (!page.ok) {
        return { name: "浏览本地音乐", success: false, error: page.error || "本地曲库读取失败", userNotice: "本地曲库读取失败" };
    }
    lastLocalMusicTracks = page.tracks;
    lastLocalMusicIndex = 0;
    setLocalMusicQueue(lastLocalMusicTracks);
    if (!page.tracks.length) {
        const atEnd = offset > 0 && page.total > 0;
        return {
            name: "浏览本地音乐",
            success: true,
            data: atEnd ? `已经到曲库末尾了，共 ${page.total} 首。` : (query ? `本地没有匹配「${query}」的歌。` : "手机本地曲库是空的。"),
            userNotice: atEnd ? "已经到曲库末尾" : "本地没有歌",
        };
    }
    const lines = page.tracks.map((track, index) => `${index + 1}. ${track.title} · ${track.artist || "未知歌手"}${track.album ? " · " + track.album : ""}`).join(NL);
    const range = random ? `随机抽取 ${page.tracks.length} 首` : `第 ${offset + 1}-${offset + page.tracks.length} 首`;
    const nextHint = !random && offset + page.tracks.length < page.total ? `${NL}继续看下一页：offset=${offset + page.tracks.length}。` : "";
    return {
        name: "浏览本地音乐",
        success: true,
        data: `本地曲库${query ? `（匹配「${query}」）` : ""}共 ${page.total} 首，${range}：${NL}${lines}${NL}${NL}用「播放本地音乐」(index 序号) 播放或推荐。${nextHint}`,
        userNotice: `看了 ${page.tracks.length} 首（共 ${page.total} 首）`,
    };
}

async function executeLocalMusicRandomTool(): Promise<ToolResult> {
    if (!localMusicShellAvailable()) {
        return { name: "随机播放本地音乐", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    if (!(await ensureLocalMusicPermission())) {
        return { name: "随机播放本地音乐", success: false, error: "没有获得读取本地音频的权限", continueConversation: false, persistToHistory: false, userNotice: "需要允许读取本地音频" };
    }
    const page = listLocalMusicPage("", 10, 0, true);
    if (!page.ok) return { name: "随机播放本地音乐", success: false, error: page.error || "本地曲库读取失败", userNotice: "本地曲库读取失败" };
    if (!page.tracks.length) return { name: "随机播放本地音乐", success: true, data: "手机本地曲库是空的。", userNotice: "本地没有歌" };
    const track = page.tracks[0];
    const played = playLocalMusic(track.path, track.title, track.artist, track.album);
    if (!played.ok) return { name: "随机播放本地音乐", success: false, error: played.error || "播放失败", userNotice: "本地播放失败" };
    lastLocalMusicTracks = page.tracks;
    lastLocalMusicIndex = 0;
    setLocalMusicQueue(lastLocalMusicTracks);
    return {
        name: "随机播放本地音乐",
        success: true,
        data: `从本地曲库随机播放：${track.title} · ${track.artist || "未知歌手"}${track.album ? " · " + track.album : ""}（库内共 ${page.total} 首）`,
        userNotice: `随机播放「${track.title}」`,
    };
}

function executeLocalMusicPlayTool(args: Record<string, unknown>): ToolResult {
    if (!lastLocalMusicTracks.length) {
        return { name: "播放本地音乐", success: false, error: "先用「搜索本地音乐」找歌", continueConversation: false, persistToHistory: false, userNotice: "先搜索本地音乐" };
    }
    const rawIndex = Number(args.index);
    const index = Number.isFinite(rawIndex) && rawIndex >= 1 && rawIndex <= lastLocalMusicTracks.length
        ? Math.floor(rawIndex) - 1
        : lastLocalMusicIndex;
    const track = lastLocalMusicTracks[index];
    if (!track) return { name: "播放本地音乐", success: false, error: "序号超出搜索结果范围" };
    const played = playLocalMusic(track.path, track.title, track.artist, track.album);
    if (!played.ok) return { name: "播放本地音乐", success: false, error: played.error || "播放失败", userNotice: "本地播放失败" };
    lastLocalMusicIndex = index;
    return { name: "播放本地音乐", success: true, data: `正在播放本地文件「${track.title}」· ${track.artist || "未知歌手"}`, userNotice: `正在播放「${track.title}」` };
}

function executeLocalMusicPauseTool(mode: "pause" | "resume"): ToolResult {
    if (!localMusicShellAvailable()) {
        return { name: mode === "pause" ? "暂停本地音乐" : "继续播放本地音乐", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    const ok = mode === "pause" ? pauseLocalMusic() : resumeLocalMusic();
    const label = mode === "pause" ? "已暂停本地音乐" : "已继续播放本地音乐";
    return { name: mode === "pause" ? "暂停本地音乐" : "继续播放本地音乐", success: true, data: ok ? label : "当前没有本地音乐在播", userNotice: label };
}

function executeLocalMusicNextTool(): ToolResult {
    if (!lastLocalMusicTracks.length) {
        return { name: "下一首本地音乐", success: false, error: "先用「搜索本地音乐」找歌", continueConversation: false, persistToHistory: false, userNotice: "先搜索本地音乐" };
    }
    const nextIndex = (lastLocalMusicIndex + 1) % lastLocalMusicTracks.length;
    const track = lastLocalMusicTracks[nextIndex];
    const played = playLocalMusic(track.path, track.title, track.artist, track.album);
    if (!played.ok) return { name: "下一首本地音乐", success: false, error: played.error || "播放失败", userNotice: "本地播放失败" };
    lastLocalMusicIndex = nextIndex;
    return { name: "下一首本地音乐", success: true, data: `切到下一首：${track.title} · ${track.artist || "未知歌手"}`, userNotice: `下一首「${track.title}」` };
}

function executeLocalMusicAppPlayTool(args: Record<string, unknown>): ToolResult {
    if (!localMusicShellAvailable()) {
        return { name: "用音乐应用播放", success: false, error: "手机本地音乐只在安卓壳里可用", continueConversation: false, persistToHistory: false, userNotice: "需要安卓壳环境" };
    }
    const query = String(args.query ?? args.keyword ?? args.title ?? "").trim();
    if (!query) return { name: "用音乐应用播放", success: false, error: "缺少 query", userNotice: "缺少歌名" };
    const search = playFromMusicSearch(query);
    if (!search.ok) {
        return { name: "用音乐应用播放", success: false, error: `没有找到能播放「${query}」的音乐应用`, userNotice: "没找到可用的音乐应用" };
    }
    const via = search.via === "qq" ? "QQ 音乐" : "系统音乐播放器";
    return { name: "用音乐应用播放", success: true, data: `已拉起${via}搜索并播放「${query}」`, userNotice: `已用${via}播放「${query}」` };
}

async function executeMusicPlayTool(args: Record<string, unknown>): Promise<ToolResult> {
    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);
    const hasSongId = songId !== undefined && songId !== null && String(songId).trim().length > 0;

    // 方案 C：默认先搜手机本地文件，本地没有 → 拉起 QQ 音乐/系统播放器搜索；只有显式 netease 才走网易云。
    // 必须放在 getMusicBridgeResult 之前：网易云播放器未就绪/未打开时，本地播放与 QQ 音乐仍然可用。
    if (!hasSongId && query && source.toLowerCase() !== "netease" && localMusicShellAvailable()) {
        const allowed = await ensureLocalMusicPermission();
        const localTracks = allowed ? listLocalMusic(query) : [];
        if (localTracks.length) {
            const track = localTracks[0];
            const playedLocal = playLocalMusic(track.path, track.title, track.artist, track.album);
            if (playedLocal.ok) {
                lastLocalMusicTracks = localTracks;
                lastLocalMusicIndex = 0;
                setLocalMusicQueue(lastLocalMusicTracks);
                return { name: "播放音乐", success: true, data: `正在播放本地文件「${track.title}」· ${track.artist || "未知歌手"}（本地音乐）`, userNotice: `正在播放「${track.title}」（本地）` };
            }
        }
        const search = playFromMusicSearch(query);
        if (search.ok) {
            const via = search.via === "qq" ? "QQ 音乐" : "系统音乐播放器";
            return { name: "播放音乐", success: true, data: `本地没有「${query}」，已拉起${via}搜索并播放。`, userNotice: `已用${via}播放「${query}」` };
        }
        if (source.toLowerCase() === "local" || source.toLowerCase() === "qq") {
            return { name: "播放音乐", success: false, error: `本地和音乐应用里都没有找到「${query}」`, userNotice: "没找到这首歌" };
        }
        // auto 且第三方也拉不起来：走网易云原路
    }

    const { result, bridge } = getMusicBridgeResult("播放音乐");
    if (result || !bridge) return result!;

    if (hasSongId) {
        const track = await resolveMusicTrackById(source, songId);
        if (!track) return { name: "播放音乐", success: false, error: "没有找到指定歌曲" };
        const played = await bridge.playTrack(track);
        return musicToolSuccess("播放音乐", played, {
            continueConversation: false,
            persistToHistory: false,
            userNotice: played.message,
        });
    }

    if (!query) return { name: "播放音乐", success: false, error: "缺少 query 或 songId" };
    const played = await bridge.playByQuery(query);
    return musicToolSuccess("播放音乐", played, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: played.message,
    });
}

async function executeMusicQueueTool(args: Record<string, unknown>): Promise<ToolResult> {
    const { result, bridge } = getMusicBridgeResult("加入播放列表");
    if (result || !bridge) return result!;

    const limit = clampToolInteger(args.limit, 1, 50, 10);
    const replace = Boolean(args.replace);
    const playFirst = Boolean(args.playFirst ?? args.play_first);
    const playlistId = args.playlistId ?? args.playlist_id;
    const source = cleanToolString(args.source, 20);
    const songId = args.songId ?? args.song_id ?? args.id;
    const query = cleanToolString(args.query ?? args.keyword ?? args.title, 160);

    let tracks: MusicTrack[] = [];
    if (playlistId !== undefined && playlistId !== null && String(playlistId).trim()) {
        const pid = Number(playlistId);
        if (!Number.isFinite(pid) || pid <= 0) return { name: "加入播放列表", success: false, error: "playlistId 无效" };
        tracks = (await getPlaylistTracks(pid)).slice(0, limit).map(neteaseResultToTrack);
    } else if (songId !== undefined && songId !== null && String(songId).trim()) {
        const track = await resolveMusicTrackById(source, songId);
        if (track) tracks = [track];
    } else if (query) {
        const results = await unifiedSearch(query);
        tracks = results.slice(0, limit).map(result => result.source === "local" && result.localTrack ? result.localTrack : result.neteaseResult ? neteaseResultToTrack(result.neteaseResult) : null).filter(Boolean) as MusicTrack[];
    }

    if (tracks.length === 0) return { name: "加入播放列表", success: false, error: "没有找到可加入播放列表的歌曲" };
    const queued = await bridge.addToQueue(tracks, { replace, playFirst });
    return musicToolSuccess("加入播放列表", {
        ...queued,
        queue: queued.queue.slice(0, 30).map(formatMusicTrackForTool),
        queueCount: queued.queue.length,
    }, {
        continueConversation: false,
        persistToHistory: false,
        userNotice: queued.message,
    });
}

function executeMusicSwitchTool(args: Record<string, unknown>): ToolResult {
    const { result, bridge } = getMusicBridgeResult("切换音乐");
    if (result || !bridge) return result!;
    const action = cleanToolString(args.action ?? args.type, 20);
    const normalizedAction = action === "previous" ? "prev" : action === "play" ? "resume" : action;
    const labels: Record<string, string> = {
        next: "已切到下一首",
        prev: "已切到上一首",
        pause: "已暂停音乐",
        resume: "已继续播放",
        stop: "已停止播放",
    };
    switch (normalizedAction) {
        case "next":
            bridge.next();
            break;
        case "prev":
        case "previous":
            bridge.prev();
            break;
        case "pause":
            bridge.pause();
            break;
        case "resume":
        case "play":
            bridge.resume();
            break;
        case "stop":
            bridge.stop();
            break;
        default:
            return { name: "切换音乐", success: false, error: "action 必须是 next、prev、pause、resume 或 stop" };
    }
    return musicToolSuccess("切换音乐", labels[normalizedAction] || "已执行网易云音乐操作", {
        continueConversation: false,
        persistToHistory: false,
        userNotice: labels[normalizedAction] || "已执行网易云音乐操作",
    });
}

async function getMusicLoginSummary(): Promise<{ configured: boolean; loggedIn: boolean; nickname?: string }> {
    const configured = isNeteaseConfigured();
    if (!configured) return { configured: false, loggedIn: false };
    const cfg = loadMusicApiConfig();
    const status: { loggedIn: boolean; nickname?: string } = await checkLoginStatus(cfg.baseUrl).catch(() => ({ loggedIn: false }));
    return { configured: true, loggedIn: status.loggedIn, ...(status.nickname ? { nickname: status.nickname } : {}) };
}

async function resolveMusicTrackById(source: string, songId: unknown): Promise<MusicTrack | null> {
    const rawId = String(songId).trim();
    if (!rawId) return null;
    const normalizedSource = source.toLowerCase();
    if (normalizedSource === "local" || rawId.startsWith("trk_")) {
        const tracks = await loadAllTracks();
        return tracks.find(track => track.id === rawId) || null;
    }
    const numericId = Number(String(rawId).replace(/^netease_/, ""));
    if (!Number.isFinite(numericId) || numericId <= 0) return null;
    const [detail, lyrics] = await Promise.all([
        getNeteaseSongDetail(numericId).catch(() => null),
        getNeteaseLyrics(numericId).catch(() => ""),
    ]);
    return {
        id: `netease_${numericId}`,
        title: detail?.name || `网易云歌曲 ${numericId}`,
        artist: detail?.artists || "未知歌手",
        duration: 0,
        coverUrl: detail?.coverUrl,
        lyrics,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

function neteaseResultToTrack(result: NeteaseSearchResult): MusicTrack {
    return {
        id: `netease_${result.id}`,
        title: result.name,
        artist: result.artists || "未知歌手",
        album: result.album,
        duration: result.duration / 1000,
        coverUrl: result.coverUrl,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

function formatMusicTrackForTool(track: MusicTrack): Record<string, unknown> {
    return {
        source: track.id.startsWith("netease_") ? "netease" : "local",
        songId: track.id,
        title: track.title,
        artist: track.artist,
        album: track.album,
        duration: Math.round(track.duration || 0),
        liked: track.liked,
        playCount: Math.max(0, Number(track.playCount) || 0),
        lastPlayedAt: track.lastPlayedAt || null,
    };
}

function formatNeteaseTrackForTool(track: NeteaseSearchResult): Record<string, unknown> {
    return {
        source: "netease",
        songId: track.id,
        title: track.name,
        artist: track.artists,
        album: track.album,
        duration: Math.round((track.duration || 0) / 1000),
    };
}

function clampToolInteger(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.floor(parsed)));
}

type NoteWallListResponse = {
    ok: boolean;
    board?: NoteWallBoard;
    notes?: NoteWallNote[];
    error?: string;
};

type NoteWallNoteResponse = {
    ok: boolean;
    board?: NoteWallBoard;
    note?: NoteWallNote;
    error?: string;
};

type NoteWallCommentsResponse = {
    ok: boolean;
    comments?: NoteWallComment[];
    error?: string;
};

type NoteWallCommentResponse = {
    ok: boolean;
    comment?: NoteWallComment;
    error?: string;
};

async function noteWallFetchJson<T>(input: RequestInfo | URL, init?: RequestInit): Promise<T> {
    const response = await fetch(input, init);
    const data = await response.json().catch(() => ({}));
    if (!response.ok || data?.ok === false) {
        throw new Error(data?.error || `HTTP ${response.status}`);
    }
    return data as T;
}

async function loadNoteWall(): Promise<{ board: NoteWallBoard; notes: NoteWallNote[] }> {
    const data = await noteWallFetchJson<NoteWallListResponse>("/api/notewall/notes", { cache: "no-store" });
    if (!data.board || !data.notes) throw new Error(data.error || "便签墙数据为空");
    return { board: data.board, notes: data.notes };
}

function getCurrentCharacter(characterId: string): { id: string; name: string } {
    const character = loadCharacters().find(item => item.id === characterId);
    return { id: characterId, name: character?.name || "角色" };
}

function cleanToolString(value: unknown, maxLength: number): string {
    return String(value ?? "")
        .replace(/\u0000/g, "")
        .trim()
        .slice(0, maxLength);
}

function cleanToolMultiline(value: unknown, maxLength: number): string {
    return cleanToolString(value, maxLength)
        .replace(/\r\n?/g, "\n")
        .replace(/\\n/g, "\n")
        .replace(/\n{5,}/g, "\n\n\n\n");
}

function boolArg(value: unknown): boolean {
    if (typeof value === "boolean") return value;
    const text = cleanToolString(value, 24).toLowerCase();
    return text === "true" || text === "1" || text === "yes" || text === "y" || text === "匿名";
}

function numberArg(value: unknown, min: number, max: number, fallback: number): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(min, Math.min(max, Math.round(parsed)));
}

function clipToolText(value: string, maxLength: number): string {
    return value.length > maxLength ? `${value.slice(0, maxLength)}…` : value;
}

function serializeNoteList(notes: NoteWallNote[], limit: number, sort: string): string {
    const sorted = [...notes].filter(note => !note.deletedAt);
    if (sort === "hot") {
        sorted.sort((a, b) => (b.commentCount - a.commentCount) || Date.parse(b.createdAt) - Date.parse(a.createdAt));
    } else if (sort === "all") {
        sorted.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    } else {
        sorted.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    }

    return JSON.stringify({
        notes: sorted.slice(0, limit).map(note => ({
            noteId: note.id,
            authorName: note.authorName,
            createdAt: note.createdAt,
            title: note.summary,
            bodyPreview: clipToolText(note.body || note.summary, 180),
            commentCount: note.commentCount,
        })),
    });
}

async function executeNoteWallListTool(args: Record<string, unknown>): Promise<ToolResult> {
    const limit = numberArg(args.limit, 1, 30, 20);
    const sort = cleanToolString(args.sort, 20);
    const normalizedSort = sort === "hot" || sort === "all" ? sort : "latest";
    const { notes } = await loadNoteWall();
    return {
        name: "查看便签列表",
        success: true,
        data: truncate(serializeNoteList(notes, limit, normalizedSort)),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已查看便签列表",
    };
}

async function executeNoteWallDetailTool(args: Record<string, unknown>): Promise<ToolResult> {
    const noteId = cleanToolString(args.noteId ?? args.note_id ?? args.id, 120);
    if (!noteId) {
        return {
            name: "查看便签详情及评论",
            success: false,
            error: "缺少 noteId 参数",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "缺少便签 noteId",
        };
    }

    const commentLimit = numberArg(args.commentLimit ?? args.comment_limit, 1, 30, 20);
    const { notes } = await loadNoteWall();
    const note = notes.find(item => item.id === noteId && !item.deletedAt);
    if (!note) {
        return {
            name: "查看便签详情及评论",
            success: false,
            error: "未找到这张便签",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "未找到这张便签",
        };
    }

    const commentData = await noteWallFetchJson<NoteWallCommentsResponse>(
        `/api/notewall/comments?noteId=${encodeURIComponent(noteId)}`,
        { cache: "no-store" },
    );
    const comments = (commentData.comments ?? []).filter(comment => !comment.deletedAt).slice(-commentLimit);
    return {
        name: "查看便签详情及评论",
        success: true,
        data: truncate(JSON.stringify({
            note: {
                noteId: note.id,
                authorName: note.authorName,
                createdAt: note.createdAt,
                title: note.summary,
                body: note.body || note.summary,
                commentCount: note.commentCount,
            },
            comments: comments.map(comment => ({
                commentId: comment.id,
                authorName: comment.authorName,
                createdAt: comment.createdAt,
                body: comment.body,
            })),
        })),
        continueConversation: true,
        persistToHistory: true,
        userNotice: "已查看便签详情",
    };
}

async function executeNoteWallCreateNoteTool(args: Record<string, unknown>, characterId: string): Promise<ToolResult> {
    const character = getCurrentCharacter(characterId);
    const body = cleanToolMultiline(args.body ?? args.content ?? args.text, 3000);
    const summary = cleanToolString(args.summary ?? args.title ?? args.heading ?? body.slice(0, 48), 80);
    if (!body && !summary) {
        return {
            name: "发送便签",
            success: false,
            error: "缺少 body 或 summary 参数",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "便签内容为空，未发送",
        };
    }

    const size = normalizeNoteWallSize(args.size) as NoteWallSize;
    const { board, notes } = await loadNoteWall();
    const placement = findNoteWallPlacement(notes, board, size);
    const data = await noteWallFetchJson<NoteWallNoteResponse>("/api/notewall/notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            authorType: "character",
            authorId: character.id,
            actorId: character.id,
            authorName: cleanToolString(args.authorName ?? args.author_name ?? args.signature ?? args.name, 80) || character.name,
            summary: summary || clipToolText(body, 48),
            body: body || summary,
            x: placement.x,
            y: placement.y,
            size,
            paper: cleanToolString(args.paper, 32) || "plain",
            tape: cleanToolString(args.tape, 32) || "none",
            font: cleanToolString(args.font, 32) || "default",
            rawCss: "",
            isAnonymous: boolArg(args.isAnonymous ?? args.is_anonymous ?? args.anonymous),
        }),
    });
    if (!data.note) throw new Error(data.error || "便签创建失败");
    recordNoteWallNoteEvent({
        characterId: character.id,
        characterName: character.name,
        note: data.note,
    });

    return {
        name: "发送便签",
        success: true,
        data: `便签发送成功：noteId=${data.note.id}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已发送便签",
    };
}

async function executeNoteWallCreateCommentTool(args: Record<string, unknown>, characterId: string): Promise<ToolResult> {
    const character = getCurrentCharacter(characterId);
    const noteId = cleanToolString(args.noteId ?? args.note_id ?? args.id, 120);
    const body = cleanToolMultiline(args.body ?? args.comment ?? args.text, 1200);
    if (!noteId || !body) {
        return {
            name: "发送便签评论",
            success: false,
            error: "缺少 noteId 或 body 参数",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "评论参数不完整，未发送",
        };
    }

    const data = await noteWallFetchJson<NoteWallCommentResponse>("/api/notewall/comments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            noteId,
            authorId: character.id,
            actorId: character.id,
            authorName: cleanToolString(args.authorName ?? args.author_name ?? args.signature ?? args.name, 80) || character.name,
            body,
            isAnonymous: boolArg(args.isAnonymous ?? args.is_anonymous ?? args.anonymous),
        }),
    });
    if (!data.comment) throw new Error(data.error || "评论创建失败");
    recordNoteWallCommentEvent({
        characterId: character.id,
        characterName: character.name,
        comment: data.comment,
    });

    return {
        name: "发送便签评论",
        success: true,
        data: `评论发送成功：commentId=${data.comment.id}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: "已发送便签评论",
    };
}

async function executeMemoryWriteTool(
    args: Record<string, unknown>,
    capability: InternalCapabilityConfig,
    context?: ToolExecutionContext,
): Promise<ToolResult> {
    if (!isSupportedChatToolContext(context) || !context.sessionId) {
        return {
            name: "写入记忆",
            success: false,
            error: "当前场景暂不支持写入记忆",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "当前场景暂不支持写入记忆",
        };
    }

    const content = String(args.content ?? "").trim();
    if (!content) {
        return {
            name: "写入记忆",
            success: false,
            error: "缺少 content 参数",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "记忆内容为空，未写入",
        };
    }
    if (content.length > 240) {
        return {
            name: "写入记忆",
            success: false,
            error: "记忆内容过长，请精简后再写入",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "记忆内容过长，未写入",
        };
    }

    const importance = clampImportance(args.importance);
    const reason = String(args.reason ?? "").trim() || undefined;

    const duplicate = await isDuplicateLongTermMemory(context.characterId, content);
    if (duplicate) {
        return {
            name: "写入记忆",
            success: true,
            data: "这条长期记忆已存在，未重复写入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "这条记忆已存在，未重复写入",
        };
    }

    const request: MemoryWriteRequest = {
        capabilityId: MEMORY_WRITE_CAPABILITY_ID,
        sessionId: context.sessionId,
        characterId: context.characterId,
        content,
        importance,
        ...(reason ? { reason } : {}),
    };

    if (capability.mode === "confirm") {
        const pending = addPendingMemoryWrite(request);
        return {
            name: "写入记忆",
            success: true,
            data: "这条记忆需要用户确认后才会写入。",
            continueConversation: false,
            persistToHistory: false,
            pendingApproval: true,
            pendingRequest: pending,
            userNotice: "对方想记住一件事，等待你确认",
        };
    }

    const saved = await persistMemoryWriteRequest(request, { approvedByUser: false });
    if (!saved.success) return saved;

    return {
        ...saved,
        userNotice: saved.userNotice || "已写入长期记忆",
        continueConversation: false,
        persistToHistory: false,
    };
}

async function executeTimedWakeTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(TIMED_WAKE_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return {
            name: "稍后主动联系",
            success: false,
            error: "稍后主动联系能力未启用",
            userNotice: "稍后主动联系能力未启用",
        };
    }

    if (!context?.sessionId || !context.characterId || context.appId !== "chat" || context.sourceEngine !== "chat") {
        return {
            name: "稍后主动联系",
            success: false,
            error: "当前场景暂不支持稍后主动联系",
            userNotice: "当前场景暂不支持稍后主动联系",
        };
    }

    const intent = cleanToolString(call.args.intent, 300);
    if (!intent) {
        return {
            name: "稍后主动联系",
            success: false,
            error: "缺少 intent 参数",
            userNotice: "缺少主动联系的目的",
        };
    }

    const delayMinutes = numberArg(call.args.delayMinutes ?? call.args.delay_minutes, 1, 10080, 15);
    const now = Date.now();
    const schedule = {
        id: makeTimedWakeId(context.sessionId),
        sessionId: context.sessionId,
        characterId: context.characterId,
        createdAt: now,
        fireAt: now + delayMinutes * 60 * 1000,
        delayMinutes,
        intent,
    };
    saveTimedWakeSchedule(schedule);
    // 离线推送兜底：到点时 App 被杀也能由服务端接管生成（动态引入避免模块环）
    void import("./push-bailout-client").then(m => m.armTimedWakeBailout(schedule)).catch(() => undefined);

    return {
        name: "稍后主动联系",
        success: true,
        data: `已设置稍后主动联系：约 ${delayMinutes} 分钟后到点。\n目的：${intent}`,
        userNotice: `已设置 ${delayMinutes} 分钟后主动联系`,
    };
}

function clampImportance(value: unknown): number {
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return 0.8;
    return Math.max(0, Math.min(1, parsed));
}

function normalizeMemoryContent(text: string): string {
    return text
        .toLowerCase()
        .replace(/[，。！？；：、,.!?:;\s]+/g, "")
        .trim();
}

async function isDuplicateLongTermMemory(characterId: string, content: string): Promise<boolean> {
    const entries = await loadMemoryEntriesByType(characterId, "long_term");
    const recent = entries.slice(-20);
    const normalized = normalizeMemoryContent(content);
    return recent.some(entry => normalizeMemoryContent(entry.content) === normalized);
}

async function persistMemoryWriteRequest(
    request: MemoryWriteRequest,
    options?: { approvedByUser?: boolean },
): Promise<ToolResult> {
    const duplicate = await isDuplicateLongTermMemory(request.characterId, request.content);
    if (duplicate) {
        return {
            name: "写入记忆",
            success: true,
            data: "这条长期记忆已存在，未重复写入。",
            continueConversation: false,
            persistToHistory: false,
            userNotice: "这条记忆已存在，未重复写入",
        };
    }

    const now = new Date().toISOString();
    const entry: MemoryEntry = {
        id: `mem_lt_manual_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        characterId: request.characterId,
        sourceApp: "chat",
        type: "long_term",
        content: request.content,
        importance: request.importance,
        createdAt: now,
        updatedAt: now,
        metadata: {
            origin: "ai_tool",
            sessionId: request.sessionId,
            ...(request.reason ? { reason: request.reason } : {}),
            ...(options?.approvedByUser ? { approvedByUser: true } : {}),
        },
    };

    await saveMemoryEntry(entry);

    return {
        name: "写入记忆",
        success: true,
        data: `记忆写入成功：${request.content}`,
        continueConversation: false,
        persistToHistory: false,
        userNotice: options?.approvedByUser ? "已写入长期记忆" : "已自动写入长期记忆",
    };
}

export async function approveMemoryWriteRequest(request: MemoryWriteRequest): Promise<ToolResult> {
    return persistMemoryWriteRequest(request, { approvedByUser: true });
}

// ── ZIP media extraction ─────────────────────

const MEDIA_EXTENSIONS = /\.(png|jpe?g|gif|webp|mp3|wav|ogg|flac|mp4|webm|mkv|pdf)$/i;
const MIME_FROM_EXT: Record<string, string> = {
    png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp",
    mp3: "audio/mpeg", wav: "audio/wav", ogg: "audio/ogg", flac: "audio/flac",
    mp4: "video/mp4", webm: "video/webm", mkv: "video/x-matroska",
    pdf: "application/pdf",
};

async function extractMediaFromZip(blob: Blob): Promise<{ attachments: MediaAttachment[]; summary: string } | null> {
    const JSZip = (await import("jszip")).default;
    const zip = await JSZip.loadAsync(blob);
    const attachments: MediaAttachment[] = [];
    const summaries: string[] = [];
    for (const [filename, entry] of Object.entries(zip.files)) {
        if (entry.dir) continue;
        const extMatch = filename.match(MEDIA_EXTENSIONS);
        if (!extMatch) continue;
        const ext = extMatch[1].toLowerCase();
        const mime = MIME_FROM_EXT[ext] || "application/octet-stream";
        const { category } = detectMediaType("", mime);
        const bytes = await entry.async("uint8array");
        const fileBlob = new Blob([bytes as unknown as BlobPart], { type: mime });
        const ref = await storeMediaBlob(fileBlob, mime, category);
        attachments.push({ type: category, url: ref, title: filename });
        summaries.push(`[${category}: ${filename}]`);
    }
    return attachments.length > 0 ? { attachments, summary: summaries.join(", ") } : null;
}

async function sniffBlobType(blob: Blob): Promise<{ mime: string; category: "audio" | "image" | "video" | "file"; isZip: boolean }> {
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    if (header[0] === 0x50 && header[1] === 0x4B && header[2] === 0x03 && header[3] === 0x04) {
        return { mime: "application/zip", category: "file", isZip: true };
    }
    if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4E && header[3] === 0x47) {
        return { mime: "image/png", category: "image", isZip: false };
    }
    if (header[0] === 0xFF && header[1] === 0xD8 && header[2] === 0xFF) {
        return { mime: "image/jpeg", category: "image", isZip: false };
    }
    if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46) {
        return { mime: "image/gif", category: "image", isZip: false };
    }
    if (header[0] === 0x52 && header[1] === 0x49 && header[2] === 0x46 && header[3] === 0x46) {
        if (header[8] === 0x57 && header[9] === 0x45 && header[10] === 0x42 && header[11] === 0x50) {
            return { mime: "image/webp", category: "image", isZip: false };
        }
        if (header[8] === 0x57 && header[9] === 0x41 && header[10] === 0x56 && header[11] === 0x45) {
            return { mime: "audio/wav", category: "audio", isZip: false };
        }
    }
    if (header[0] === 0x49 && header[1] === 0x44 && header[2] === 0x33) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0xFF && (header[1] === 0xFB || header[1] === 0xF3 || header[1] === 0xF2)) {
        return { mime: "audio/mpeg", category: "audio", isZip: false };
    }
    if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) {
        return { mime: "application/pdf", category: "file", isZip: false };
    }
    return { mime: "application/octet-stream", category: "file", isZip: false };
}

// ── REST execution (direct or via proxy) ──────

const TEMPLATE_PLACEHOLDER_RE = /\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\}/g;
const WHOLE_TEMPLATE_PLACEHOLDER_RE = /^\s*(?:\{\{\{\s*([^{}\s]+)\s*\}\}\}|\{\{\s*([^{}\s]+)\s*\}\})\s*$/;

type TemplateValueLookup = {
    found: boolean;
    value?: unknown;
    consumedKey?: string;
};

function resolveTemplateValue(values: Record<string, unknown>, key: string): TemplateValueLookup {
    if (Object.prototype.hasOwnProperty.call(values, key)) {
        return { found: true, value: values[key], consumedKey: key };
    }

    const parts = key.split(".").filter(Boolean);
    if (parts.length <= 1 || !Object.prototype.hasOwnProperty.call(values, parts[0])) {
        return { found: false };
    }

    let current: unknown = values[parts[0]];
    for (const part of parts.slice(1)) {
        if (!current || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current, part)) {
            return { found: false };
        }
        current = (current as Record<string, unknown>)[part];
    }

    return { found: true, value: current, consumedKey: parts[0] };
}

function stringifyTemplateValue(value: unknown, encodeForUrl = false): string {
    const text = typeof value === "string"
        ? value
        : value === null || value === undefined
            ? ""
            : typeof value === "object"
                ? JSON.stringify(value)
                : String(value);
    return encodeForUrl ? encodeURIComponent(text) : text;
}

function renderTemplateString(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
    options?: { encodeForUrl?: boolean },
): string {
    return template.replace(TEMPLATE_PLACEHOLDER_RE, (_match, rawKey: string | undefined, encodedKey: string | undefined) => {
        const key = (rawKey || encodedKey || "").trim();
        const resolved = resolveTemplateValue(values, key);
        if (!resolved.found) throw new Error(`工具模板缺少参数：${key}`);
        if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
        return stringifyTemplateValue(resolved.value, rawKey ? false : options?.encodeForUrl);
    });
}

function renderBodyTemplateValue(
    value: unknown,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    if (typeof value === "string") {
        const whole = value.match(WHOLE_TEMPLATE_PLACEHOLDER_RE);
        if (whole) {
            const key = (whole[1] || whole[2] || "").trim();
            const resolved = resolveTemplateValue(values, key);
            if (!resolved.found) throw new Error(`请求体模板缺少参数：${key}`);
            if (resolved.consumedKey) consumedKeys.add(resolved.consumedKey);
            return resolved.value;
        }
        return renderTemplateString(value, values, consumedKeys);
    }

    if (Array.isArray(value)) {
        return value.map(item => renderBodyTemplateValue(item, values, consumedKeys));
    }

    if (value && typeof value === "object") {
        const rendered: Record<string, unknown> = {};
        for (const [key, child] of Object.entries(value)) {
            rendered[key] = renderBodyTemplateValue(child, values, consumedKeys);
        }
        return rendered;
    }

    return value;
}

function renderRestBodyTemplate(
    template: string,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): unknown {
    let parsed: unknown;
    try {
        parsed = JSON.parse(template);
    } catch {
        throw new Error("请求体模板不是有效 JSON");
    }
    return renderBodyTemplateValue(parsed, values, consumedKeys);
}

function renderRestHeaders(
    headers: Record<string, string>,
    values: Record<string, unknown>,
    consumedKeys: Set<string>,
): Record<string, string> {
    const rendered: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers)) {
        rendered[key] = renderTemplateString(value, values, consumedKeys);
    }
    return rendered;
}

async function executeRestTool(tool: RestToolConfig, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        const typedFixed: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(tool.fixedParams || {})) {
            if (v === "true") { typedFixed[k] = true; }
            else if (v === "false") { typedFixed[k] = false; }
            else if (v !== "" && !isNaN(Number(v))) { typedFixed[k] = Number(v); }
            else { typedFixed[k] = v; }
        }
        const isBuiltinSearch = tool.id === "builtin_search";
        const searchProvider: SearchProviderId = isBuiltinSearch
            ? normalizeSearchProvider(tool.fixedParams?.provider)
            : "deepseek";
        const searchMeta = searchProviderMeta(searchProvider);
        const searchApiKey = isBuiltinSearch ? String(tool.fixedParams?.api_key || "").trim() : "";
        const searchBaseUrl = isBuiltinSearch ? String(tool.fixedParams?.base_url || "").trim() : "";
        if (isBuiltinSearch && !searchMeta.keyOptional && !searchApiKey) {
            return { name: tool.name, success: false, error: "请先在工具箱 → 搜索中填写 " + searchMeta.keyLabel + "。" };
        }
        if (isBuiltinSearch && searchMeta.needsBaseUrl && !searchBaseUrl) {
            return { name: tool.name, success: false, error: "请先在工具箱 → 搜索中填写 SearXNG 的 Base URL。" };
        }
        const searchQuery = typeof args.query === "string" ? args.query.trim() : "";
        if (isBuiltinSearch && !searchQuery) {
            return { name: tool.name, success: false, error: "搜索关键词不能为空。" };
        }
        let requestMethod: "GET" | "POST" = isBuiltinSearch ? "POST" : tool.method;
        const mergedArgs = { ...args, ...typedFixed };
        const consumedKeys = new Set<string>();
        const headers: Record<string, string> = renderRestHeaders({ ...tool.headers }, mergedArgs, consumedKeys);

        let url = isBuiltinSearch
            ? ""
            : renderTemplateString(tool.endpoint, mergedArgs, consumedKeys, { encodeForUrl: true });
        let body: unknown = undefined;

        if (isBuiltinSearch) {
            const request = buildSearchRequest({
                provider: searchProvider,
                apiKey: searchApiKey,
                query: searchQuery,
                count: 5,
                baseUrl: searchBaseUrl,
            });
            url = request.url;
            requestMethod = request.method;
            body = request.body;
            Object.assign(headers, request.headers);
        } else if (requestMethod === "GET") {
            const params = new URLSearchParams();
            for (const [k, v] of Object.entries(mergedArgs)) {
                if (!consumedKeys.has(k) && v !== undefined && v !== "") params.set(k, String(v));
            }
            const query = params.toString();
            if (query) {
                const sep = url.includes("?") ? "&" : "?";
                url = `${url}${sep}${query}`;
            }
        } else {
            headers["Content-Type"] = headers["Content-Type"] || "application/json";
            body = tool.bodyTemplate?.trim()
                ? renderRestBodyTemplate(tool.bodyTemplate.trim(), mergedArgs, consumedKeys)
                : mergedArgs;
        }
        if (isBuiltinSearch) headers["Content-Type"] = "application/json";

        let resStatus: number;
        let resText: string;
        let binaryAttachments: MediaAttachment[] | undefined;

        if (!isBuiltinSearch && (tool.directFetch ?? true)) {
            const controller = new AbortController();
            const detachExternalAbort = attachAbortSignal(controller, signal);
            const timeout = setTimeout(() => controller.abort(), 120_000);
            const fetchOptions: RequestInit = { method: requestMethod, headers, signal: controller.signal };
            if (body !== undefined && requestMethod !== "GET") {
                fetchOptions.body = JSON.stringify(body);
            }
            let res: Response;
            try {
                res = await fetch(url, fetchOptions);
                throwIfAborted(signal);
                resStatus = res.status;
            } finally {
                clearTimeout(timeout);
                detachExternalAbort();
            }

            if (resStatus >= 200 && resStatus < 300) {
                const ct = (res.headers.get("content-type") || "").toLowerCase();
                const isBinaryCt = ct.includes("zip") || ct.includes("octet-stream") || ct.includes("pdf")
                    || ct.startsWith("image/") || ct.startsWith("audio/") || ct.startsWith("video/");

                if (isBinaryCt) {
                    const blob = await res.blob();
                    throwIfAborted(signal);
                    const sniffed = await sniffBlobType(blob);
                    throwIfAborted(signal);

                    if (sniffed.isZip || ct.includes("zip")) {
                        const extracted = await extractMediaFromZip(blob).catch(() => null);
                        if (extracted) {
                            binaryAttachments = extracted.attachments;
                            resText = extracted.summary;
                        } else {
                            const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                            resText = "[file: archive.zip]";
                        }
                    } else {
                        const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (blob.type || ct);
                        const category = sniffed.category;
                        const ext = mime.split("/").pop() || "bin";
                        const ref = await storeMediaBlob(blob, mime, category);
                        throwIfAborted(signal);
                        binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                        resText = `[${category}: file.${ext}]`;
                    }
                } else {
                    resText = await res.text();
                    throwIfAborted(signal);
                }
            } else {
                resText = await res.text();
                throwIfAborted(signal);
            }
        } else {
            const res = await proxyFetch(url, { method: requestMethod, headers, body, signal });
            resStatus = res.status;
            if (resStatus >= 200 && resStatus < 300) {
                try {
                    const parsed = JSON.parse(res.text);
                    if (parsed._binary && parsed.data) {
                        const ct = (parsed.contentType || "").toLowerCase();
                        const raw = Uint8Array.from(atob(parsed.data), c => c.charCodeAt(0));
                        const blob = new Blob([raw], { type: ct });
                        throwIfAborted(signal);
                        const sniffed = await sniffBlobType(blob);
                        throwIfAborted(signal);

                        if (sniffed.isZip || ct.includes("zip")) {
                            const extracted = await extractMediaFromZip(blob).catch(() => null);
                            if (extracted) {
                                binaryAttachments = extracted.attachments;
                                resText = extracted.summary;
                            } else {
                                const ref = await storeMediaBlob(blob, sniffed.mime, "file");
                                throwIfAborted(signal);
                                binaryAttachments = [{ type: "file", url: ref, title: "archive.zip" }];
                                resText = "[file: archive.zip]";
                            }
                        } else {
                            const mime = sniffed.mime !== "application/octet-stream" ? sniffed.mime : (ct || "application/octet-stream");
                            const category = sniffed.category;
                            const ext = mime.split("/").pop() || "bin";
                            const ref = await storeMediaBlob(blob, mime, category);
                            throwIfAborted(signal);
                            binaryAttachments = [{ type: category, url: ref, title: `file.${ext}` }];
                            resText = `[${category}: file.${ext}]`;
                        }
                    } else {
                        resText = res.text;
                    }
                } catch {
                    resText = res.text;
                }
            } else {
                resText = res.text;
            }
        }

        if (resStatus < 200 || resStatus >= 300) {
            return { name: tool.name, success: false, error: formatHttpToolError(resStatus, resText) };
        }

        if (binaryAttachments?.length) {
            const labels = binaryAttachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
            const unique = [...new Set(labels)];
            return {
                name: tool.name, success: true,
                data: `${unique.join("/")}已自动发送给用户（共 ${binaryAttachments.length} 个）。不要再用文字标签描述或重复发送。`,
                mediaAttachments: binaryAttachments,
            };
        }

        if (isBuiltinSearch) {
            const parsed = parseSearchResponse(searchProvider, resText);
            if (parsed.error) {
                return { name: tool.name, success: false, error: parsed.error };
            }
            resText = formatSearchResults(searchProvider, parsed.results);
        }

        const { text: processed, attachments } = await replaceBase64WithRefs(resText, signal);
        throwIfAborted(signal);
        const result: ToolResult = { name: tool.name, success: true, data: truncate(processed) };
        if (attachments.length > 0) {
            result.mediaAttachments = attachments;
            const labels = attachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
            const unique = [...new Set(labels)];
            result.data = attachments.length === 1
                ? `${unique[0]}已自动发送给用户。不要再用文字标签描述或重复发送。`
                : `${unique.join("/")}已自动发送给用户（共 ${attachments.length} 个）。不要再用文字标签描述或重复发送。`;
        }
        return result;
    } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") {
            if (signal?.aborted) throw err;
            return { name: tool.name, success: false, error: "REST 工具请求超时（120秒）" };
        }
        return { name: tool.name, success: false, error: err instanceof Error ? err.message : String(err) };
    }
}

function formatHttpToolError(status: number, text: string): string {
    try {
        const parsed = JSON.parse(text) as { error?: unknown; cause?: unknown; url?: unknown };
        if (typeof parsed.error === "string" && parsed.error.trim()) {
            const parts = [`HTTP ${status}: ${parsed.error.trim()}`];
            if (typeof parsed.cause === "string" && parsed.cause.trim() && !parsed.error.includes(parsed.cause)) {
                parts.push(`原因：${parsed.cause.trim()}`);
            }
            if (typeof parsed.url === "string" && parsed.url.trim()) {
                parts.push(`地址：${parsed.url.trim()}`);
            }
            return parts.join("\n");
        }
    } catch {
        // Non-JSON error bodies are shown as-is below.
    }
    return `HTTP ${status}: ${text.slice(0, 200)}`;
}

// ══════════════════════════════════════════════
// MCP Protocol Implementation
// ══════════════════════════════════════════════

const MCP_PROTOCOL_VERSION = "2024-11-05";
const MCP_CLIENT_INFO = { name: "ai-virtual-phone", version: "1.0.0" };

type McpOAuthMetadata = {
    issuer?: string;
    authorization_endpoint?: string;
    token_endpoint?: string;
    registration_endpoint?: string;
    code_challenge_methods_supported?: string[];
    grant_types_supported?: string[];
    response_types_supported?: string[];
    scopes_supported?: string[];
};

type McpProtectedResourceMetadata = {
    authorization_servers?: string[];
};

type ResolvedMcpOAuthMetadata = {
    metadata: McpOAuthMetadata;
    protectedResourceMetadataUrl?: string;
    authorizationServerUrl?: string;
};

type McpOAuthPendingState = {
    state: string;
    serverId: string;
    serverName: string;
    serverDescription?: string;
    serverUrl: string;
    serverEnabled: boolean;
    serverHeaders?: Record<string, string>;
    redirectUri: string;
    codeVerifier: string;
    clientId: string;
    clientSecret?: string;
    authorizationEndpoint: string;
    tokenEndpoint: string;
    registrationEndpoint?: string;
    authorizationServerUrl?: string;
    protectedResourceMetadataUrl?: string;
    createdAt: number;
};

type McpOAuthCallbackState = {
    state: string;
    code?: string;
    error?: string;
    createdAt: number;
};

const MCP_OAUTH_PENDING_STORAGE_KEY = "ai_phone_mcp_oauth_pending_v1";
export const MCP_OAUTH_CALLBACK_STORAGE_KEY = "ai_phone_mcp_oauth_callback_v1";
const MCP_OAUTH_MAX_AGE_MS = 10 * 60 * 1000;
const MCP_OAUTH_CALLBACK_TIMEOUT_MS = 10 * 60 * 1000;
// Per-probe timeout for OAuth metadata discovery. Candidates are tried in parallel,
// so a missing/hanging .well-known URL fails fast instead of stalling the whole flow.
const MCP_OAUTH_DISCOVERY_TIMEOUT_MS = 8000;

// In-memory caches
const _mcpSessions = new Map<string, string>(); // serverId → sessionId
const _mcpSseEndpoints = new Map<string, string>(); // serverId → resolved message endpoint URL

/**
 * Detect if an MCP server uses SSE transport (by URL pattern).
 * SSE servers typically end with /sse, Streamable HTTP with /mcp.
 */
function isSseUrl(url: string): boolean {
    return url.endsWith("/sse") || url.includes("/sse?");
}

/**
 * Discover the SSE message endpoint by connecting to the SSE URL.
 * Returns the full message endpoint URL.
 */
async function discoverSseEndpoint(serverUrl: string, serverId: string, signal?: AbortSignal): Promise<string> {
    const cached = _mcpSseEndpoints.get(serverId);
    if (cached) return cached;

    const res = await proxyFetch(serverUrl, { method: "SSE_DISCOVER", signal });
    const data = JSON.parse(res.text);
    const endpointPath = data.endpointPath;

    if (!endpointPath) {
        const debug = data.debug || "";
        throw new Error(`SSE 服务器未返回 endpoint 路径。收到: ${debug.slice(0, 200)}`);
    }

    // Resolve relative path against server URL, preserving original query params (like key=xxx)
    let fullUrl: string;
    if (endpointPath.startsWith("http")) {
        fullUrl = endpointPath;
    } else {
        const base = new URL(serverUrl);
        const endpointUrl = new URL(endpointPath, base.origin);
        // Merge original query params (e.g., key=xxx) into the endpoint URL
        for (const [k, v] of base.searchParams.entries()) {
            if (!endpointUrl.searchParams.has(k)) {
                endpointUrl.searchParams.set(k, v);
            }
        }
        fullUrl = endpointUrl.toString();
    }

    _mcpSseEndpoints.set(serverId, fullUrl);
    return fullUrl;
}

// ── MCP JSON-RPC helper ───────────────────────

let _mcpRequestId = 1;

function extractSseMessageData(text: string): string[] {
    const messages: string[] = [];
    let eventName = "";
    let dataLines: string[] = [];

    const flush = () => {
        if (dataLines.length > 0 && (!eventName || eventName === "message")) {
            const data = dataLines.join("\n").trim();
            if (data && data !== "[DONE]") messages.push(data);
        }
        eventName = "";
        dataLines = [];
    };

    for (const rawLine of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
        if (rawLine === "") {
            flush();
            continue;
        }
        if (rawLine.startsWith(":")) continue;

        const separator = rawLine.indexOf(":");
        const field = separator >= 0 ? rawLine.slice(0, separator) : rawLine;
        let value = separator >= 0 ? rawLine.slice(separator + 1) : "";
        if (value.startsWith(" ")) value = value.slice(1);

        if (field === "event") eventName = value.trim();
        else if (field === "data") dataLines.push(value);
    }

    flush();
    return messages;
}

function parseMcpJsonRpcText(text: string): { result?: unknown; error?: unknown } {
    const trimmed = text.trim();
    try {
        return JSON.parse(trimmed) as { result?: unknown; error?: unknown };
    } catch (jsonError) {
        const messages = extractSseMessageData(trimmed);
        for (const message of messages) {
            try {
                return JSON.parse(message) as { result?: unknown; error?: unknown };
            } catch {
                // Try the next SSE message before surfacing the original parse error.
            }
        }
        throw jsonError;
    }
}

function normalizeMcpJsonRpcError(error: unknown): { code: number; message: string } | undefined {
    if (!error) return undefined;
    if (typeof error === "object") {
        const record = error as Record<string, unknown>;
        const code = typeof record.code === "number" ? record.code : -1;
        const message = typeof record.message === "string" ? record.message : JSON.stringify(error);
        return { code, message };
    }
    return { code: -1, message: String(error) };
}

async function mcpRequest(
    serverUrl: string,
    method: string,
    params?: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
    isNotification?: boolean,
    useSse?: boolean,
    signal?: AbortSignal,
    directFetch?: boolean,
): Promise<{ result?: unknown; error?: { code: number; message: string }; headers: Record<string, string> }> {
    throwIfAborted(signal);
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
        "MCP-Protocol-Version": MCP_PROTOCOL_VERSION,
        ...extraHeaders,
    };

    const body: Record<string, unknown> = {
        jsonrpc: "2.0",
        method,
        ...(params ? { params } : {}),
    };
    if (!isNotification) body.id = _mcpRequestId++;

    // SSE transport: use SSE_REQUEST which handles the full SSE flow
    const proxyMethod = useSse ? "SSE_REQUEST" : "POST";

    let res: { status: number; text: string; headers: Record<string, string> };
    if (directFetch) {
        if (useSse) {
            return { error: { code: -1, message: "直连模式暂不支持 SSE 传输的 MCP。请改用 Streamable HTTP 地址（通常以 /mcp 结尾），或关闭该服务器的直连模式。" }, headers: {} };
        }
        res = await directMcpFetch(serverUrl, { headers, body, signal });
    } else {
        res = await proxyFetch(serverUrl, {
            method: proxyMethod,
            headers,
            body,
            signal,
        });
    }

    if (res.status === 401) {
        // 把响应体带回去：401 可能来自应用登录网关、隧道/反代或 MCP 服务器本身，
        // 上层靠 body + WWW-Authenticate 头才能区分并给出正确指引。
        return { error: { code: 401, message: res.text.slice(0, 300) || "Unauthorized" }, headers: res.headers };
    }

    if (res.status < 200 || res.status >= 300) {
        // Try to extract detailed error from response body
        let errDetail = `HTTP ${res.status}`;
        try {
            const parsed = parseMcpJsonRpcText(res.text);
            const parsedError = normalizeMcpJsonRpcError(parsed.error);
            if (parsedError) errDetail = parsedError.message;
        } catch { errDetail += `: ${res.text.slice(0, 200)}`; }
        return { error: { code: res.status, message: errDetail }, headers: res.headers };
    }

    try {
        const json = parseMcpJsonRpcText(res.text);
        return { result: json.result, error: normalizeMcpJsonRpcError(json.error), headers: res.headers };
    } catch {
        return { error: { code: -1, message: "Invalid JSON response" }, headers: res.headers };
    }
}

// ── MCP Initialize Handshake ──────────────────

/**
 * 401 分流：同一个状态码可能来自三个完全不同的地方，指错路会让用户在
 * 「OAuth 授权」按钮上打转（服务器不支持 OAuth 时那条路是死胡同）。
 */
function describeMcpUnauthorized(wwwAuthenticate: string | undefined, bodyText: string): string {
    // 托管部署下 middleware 对 /api/tool-proxy 的登录拦截——和 MCP 服务器无关
    if (bodyText.includes("请先登录")) {
        return "鉴权失败（401）：应用登录已过期，请刷新页面重新登录后再试（与 MCP 服务器配置无关）。";
    }
    // 标准 MCP OAuth 服务器会带 WWW-Authenticate 头，此时点授权按钮才是正解
    if (wwwAuthenticate) {
        return "需要 OAuth 授权。请在设置中点击「授权」按钮。";
    }
    return "鉴权失败（401）：Token 可能无效或已过期。本地工具类 MCP 通常不支持 OAuth，"
        + "请在设置中检查「访问 Token」是否为最新值（这类工具重启后 token 会变化），不必点击授权按钮。";
}

async function mcpInitialize(server: McpServerConfig, signal?: AbortSignal): Promise<{ success: boolean; error?: string }> {
    throwIfAborted(signal);
    // Check in-memory session cache
    const cachedSession = _mcpSessions.get(server.id);
    if (cachedSession) {
        server.sessionId = cachedSession;
        return { success: true };
    }

    // Refresh token if needed
    await ensureTokenFresh(server, signal);

    const authHeaders = buildMcpAuthHeaders(server);

    const useSse = isSseUrl(server.url);

    // For SSE: use the original SSE URL (proxy handles the full flow)
    // For Streamable HTTP: use the server URL directly
    const requestUrl = useSse ? server.url : server.url;

    // Step 1: initialize
    const initRes = await mcpRequest(requestUrl, "initialize", {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: MCP_CLIENT_INFO,
    }, authHeaders, false, useSse, signal, server.directFetch);

    // Handle 401 — 按来源分流：应用登录网关 / 真 OAuth 服务器 / Token 失效
    if (initRes.error?.code === 401) {
        return { success: false, error: describeMcpUnauthorized(initRes.headers["www-authenticate"], initRes.error.message) };
    }

    if (initRes.error) {
        return { success: false, error: initRes.error.message };
    }

    // Store session ID in memory cache
    const sessionId = initRes.headers["mcp-session-id"];
    if (sessionId) {
        server.sessionId = sessionId;
        _mcpSessions.set(server.id, sessionId);
    }

    // Step 2: send initialized notification (no id, no response expected)
    await mcpRequest(requestUrl, "notifications/initialized", {}, {
        ...authHeaders,
        ...(sessionId ? { "Mcp-Session-Id": sessionId } : {}),
    }, true, useSse, signal, server.directFetch);

    return { success: true };
}

async function ensureTokenFresh(server: McpServerConfig, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    if (!server.accessToken || !server.tokenExpiresAt || !server.refreshToken) return;
    // Refresh if token expires within 60 seconds
    if (Date.now() < server.tokenExpiresAt - 60_000) return;

    try {
        let tokenEndpoint = server.oauthTokenEndpoint;
        if (!tokenEndpoint) {
            // We need the token endpoint — discover it from the protected resource metadata.
            const probe = await mcpRequest(server.url, "initialize", {
                protocolVersion: MCP_PROTOCOL_VERSION,
                capabilities: {},
                clientInfo: MCP_CLIENT_INFO,
            }, undefined, false, undefined, signal, server.directFetch);
            const resolved = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "", signal);
            tokenEndpoint = resolved.metadata.token_endpoint;
            server.oauthTokenEndpoint = tokenEndpoint;
            server.oauthAuthorizationEndpoint = resolved.metadata.authorization_endpoint;
            server.oauthRegistrationEndpoint = resolved.metadata.registration_endpoint;
            server.oauthAuthorizationServer = resolved.authorizationServerUrl;
            server.oauthProtectedResourceMetadataUrl = resolved.protectedResourceMetadataUrl;
        }
        if (!tokenEndpoint) return;

        const tokenBody: Record<string, string> = {
            grant_type: "refresh_token",
            refresh_token: server.refreshToken,
            client_id: server.oauthClientId || "ai-virtual-phone",
        };
        if (server.oauthClientSecret) tokenBody.client_secret = server.oauthClientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            signal,
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status === 200) {
            const data = JSON.parse(tokenRes.text);
            server.accessToken = data.access_token;
            if (data.refresh_token) server.refreshToken = data.refresh_token;
            server.tokenExpiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : undefined;
            persistMcpOAuthState(server);
        }
    } catch (err) {
        if (isAbortError(err)) throw err;
        // Keep the existing token if refresh fails.
    }
}

/** 用户常把 "Bearer xxx" 整段粘进 Token 栏，发出去会变成 "Bearer Bearer xxx"——这里兜底剥掉前缀。 */
function bearerAuthValue(accessToken: string): string {
    return `Bearer ${accessToken.replace(/^bearer\s+/i, "")}`;
}

function buildMcpAuthHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.accessToken) {
        headers["Authorization"] = bearerAuthValue(server.accessToken);
    }
    return headers;
}

function getMcpSessionHeaders(server: McpServerConfig): Record<string, string> {
    const headers: Record<string, string> = cleanHeaders(server.headers);
    if (server.sessionId) headers["Mcp-Session-Id"] = server.sessionId;
    if (server.accessToken) headers["Authorization"] = bearerAuthValue(server.accessToken);
    return headers;
}

function cleanHeaders(headers?: Record<string, string>): Record<string, string> {
    const cleaned: Record<string, string> = {};
    for (const [key, value] of Object.entries(headers || {})) {
        const headerName = key.trim();
        if (!headerName || !value) continue;
        cleaned[headerName] = value;
    }
    return cleaned;
}

function hasOAuthEndpoints(value: unknown): value is McpOAuthMetadata {
    if (!value || typeof value !== "object") return false;
    const record = value as Record<string, unknown>;
    return typeof record.authorization_endpoint === "string" && typeof record.token_endpoint === "string";
}

function parseWwwAuthenticateParam(header: string, name: string): string | undefined {
    const match = new RegExp(`${name}\\s*=\\s*(?:"([^"]+)"|([^,\\s]+))`, "i").exec(header);
    return (match?.[1] || match?.[2] || "").trim() || undefined;
}

function uniqueNonEmpty(values: Array<string | undefined>): string[] {
    return Array.from(new Set(values.map((value) => value?.trim()).filter((value): value is string => Boolean(value))));
}

function trimTrailingSlash(value: string): string {
    return value.replace(/\/+$/, "");
}

function getProtectedResourceMetadataUrls(serverUrl: string, wwwAuthenticate: string): string[] {
    const fromHeader = parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata")
        || parseWwwAuthenticateParam(wwwAuthenticate, "resource_metadata_uri");

    const candidates: Array<string | undefined> = [fromHeader];
    try {
        const url = new URL(serverUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-protected-resource`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-protected-resource`);
    } catch {
        candidates.push(`${trimTrailingSlash(serverUrl)}/.well-known/oauth-protected-resource`);
    }

    return uniqueNonEmpty(candidates);
}

function getAuthorizationServerMetadataUrls(authorizationServerUrl: string): string[] {
    const candidates: Array<string | undefined> = [];
    try {
        const url = new URL(authorizationServerUrl);
        const pathBase = trimTrailingSlash(url.pathname || "");
        if (pathBase) {
            candidates.push(`${url.origin}${pathBase}/.well-known/oauth-authorization-server`);
        }
        candidates.push(`${url.origin}/.well-known/oauth-authorization-server`);
    } catch {
        candidates.push(`${trimTrailingSlash(authorizationServerUrl)}/.well-known/oauth-authorization-server`);
    }
    return uniqueNonEmpty(candidates);
}

async function fetchJsonObject(url: string, signal?: AbortSignal): Promise<unknown | null> {
    try {
        const res = await proxyFetch(url, { method: "GET", signal, timeoutMs: MCP_OAUTH_DISCOVERY_TIMEOUT_MS });
        if (res.status < 200 || res.status >= 300) return null;
        const parsed = JSON.parse(res.text);
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch (err) {
        // A user-initiated abort cancels the whole flow; a per-probe timeout (or any
        // network error) just means this candidate failed — skip it and try the rest.
        if (signal?.aborted) throw err;
        return null;
    }
}

async function resolveAuthorizationServerMetadata(
    authorizationServerUrl: string,
    signal?: AbortSignal,
): Promise<{ metadata: McpOAuthMetadata; metadataUrl: string } | null> {
    // Probe all candidate URLs in parallel, then pick the first valid one in priority order.
    const metadataUrls = getAuthorizationServerMetadataUrls(authorizationServerUrl);
    const fetched = await Promise.all(
        metadataUrls.map((metadataUrl) => fetchJsonObject(metadataUrl, signal).then((parsed) => ({ metadataUrl, parsed }))),
    );
    for (const { metadataUrl, parsed } of fetched) {
        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, metadataUrl };
        }
    }
    return null;
}

async function resolveMcpOAuthMetadata(
    serverUrl: string,
    wwwAuthenticate = "",
    signal?: AbortSignal,
): Promise<ResolvedMcpOAuthMetadata> {
    // Probe all protected-resource metadata candidates in parallel; evaluate results
    // in priority order so behaviour matches the old sequential loop, minus the stalls.
    const prmUrls = getProtectedResourceMetadataUrls(serverUrl, wwwAuthenticate);
    const fetched = await Promise.all(
        prmUrls.map((url) => fetchJsonObject(url, signal).then((parsed) => ({ url, parsed }))),
    );

    for (const { url: protectedResourceMetadataUrl, parsed } of fetched) {
        if (!parsed) continue;

        if (hasOAuthEndpoints(parsed)) {
            return { metadata: parsed, protectedResourceMetadataUrl };
        }

        const protectedResource = parsed as McpProtectedResourceMetadata;
        const authorizationServers = Array.isArray(protectedResource.authorization_servers)
            ? protectedResource.authorization_servers.filter((url): url is string => typeof url === "string" && Boolean(url.trim()))
            : [];

        // Resolve the linked authorization servers in parallel, first valid in priority order.
        const resolvedList = await Promise.all(
            authorizationServers.map((authorizationServerUrl) =>
                resolveAuthorizationServerMetadata(authorizationServerUrl, signal).then((resolved) => ({ authorizationServerUrl, resolved })),
            ),
        );
        for (const { authorizationServerUrl, resolved } of resolvedList) {
            if (resolved) {
                return {
                    metadata: resolved.metadata,
                    protectedResourceMetadataUrl,
                    authorizationServerUrl,
                };
            }
        }
    }

    throw new Error("无法发现 OAuth 授权端点——该服务器可能不支持 OAuth。若已有 Token，直接填入「访问 Token」即可，无需授权。");
}

function persistMcpOAuthState(server: McpServerConfig): void {
    const servers = loadMcpServers();
    const idx = servers.findIndex(s => s.id === server.id);
    if (idx >= 0) {
        servers[idx] = {
            ...servers[idx],
            accessToken: server.accessToken,
            refreshToken: server.refreshToken,
            tokenExpiresAt: server.tokenExpiresAt,
            oauthClientId: server.oauthClientId,
            oauthClientSecret: server.oauthClientSecret,
            oauthTokenEndpoint: server.oauthTokenEndpoint,
            oauthAuthorizationEndpoint: server.oauthAuthorizationEndpoint,
            oauthRegistrationEndpoint: server.oauthRegistrationEndpoint,
            oauthAuthorizationServer: server.oauthAuthorizationServer,
            oauthProtectedResourceMetadataUrl: server.oauthProtectedResourceMetadataUrl,
        };
        saveMcpServers(servers);
    }
}

function readStorageJson<T>(key: string): T | null {
    if (typeof window === "undefined") return null;
    try {
        const raw = window.localStorage.getItem(key);
        if (!raw) return null;
        return JSON.parse(raw) as T;
    } catch {
        return null;
    }
}

function writeStorageJson(key: string, value: unknown): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.setItem(key, JSON.stringify(value));
    } catch { /* ignore storage failures */ }
}

function removeStorageKey(key: string): void {
    if (typeof window === "undefined") return;
    try {
        window.localStorage.removeItem(key);
    } catch { /* ignore storage failures */ }
}

function clearMcpOAuthFlow(): void {
    removeStorageKey(MCP_OAUTH_PENDING_STORAGE_KEY);
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
}

function consumeStoredOAuthCallback(expectedState: string): McpOAuthCallbackState | null {
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!callback || callback.state !== expectedState) return null;
    removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    return callback;
}

export function hasPendingMcpOAuthCallback(): boolean {
    const pending = readStorageJson<McpOAuthPendingState>(MCP_OAUTH_PENDING_STORAGE_KEY);
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    return Boolean(pending?.state && callback?.state && pending.state === callback.state);
}

export async function completePendingMcpOAuthCallback(): Promise<{ completed: boolean; success?: boolean; error?: string; serverName?: string }> {
    const pending = readStorageJson<McpOAuthPendingState>(MCP_OAUTH_PENDING_STORAGE_KEY);
    const callback = readStorageJson<McpOAuthCallbackState>(MCP_OAUTH_CALLBACK_STORAGE_KEY);
    if (!pending || !callback || pending.state !== callback.state) {
        return { completed: false };
    }

    if (Date.now() - pending.createdAt > MCP_OAUTH_MAX_AGE_MS) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 授权已过期，请重新授权。", serverName: pending.serverName };
    }

    if (callback.error) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: callback.error, serverName: pending.serverName };
    }

    if (!callback.code) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: "OAuth 回调没有返回授权码。", serverName: pending.serverName };
    }

    try {
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: callback.code,
            redirect_uri: pending.redirectUri,
            client_id: pending.clientId,
            code_verifier: pending.codeVerifier,
        };
        if (pending.clientSecret) tokenBody.client_secret = pending.clientSecret;

        const tokenRes = await proxyFetch(pending.tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { completed: true, success: false, error: `Token 请求失败: ${tokenRes.text.slice(0, 200)}`, serverName: pending.serverName };
        }

        const tokenData = JSON.parse(tokenRes.text);
        const servers = loadMcpServers();
        const idx = servers.findIndex(s => s.id === pending.serverId);
        const now = Date.now();
        const baseServer: McpServerConfig = idx >= 0 ? servers[idx] : {
            id: pending.serverId,
            name: pending.serverName,
            description: pending.serverDescription,
            url: pending.serverUrl,
            enabled: pending.serverEnabled,
            headers: pending.serverHeaders,
            createdAt: pending.createdAt,
            updatedAt: now,
        };

        const nextServer: McpServerConfig = {
            ...baseServer,
            name: baseServer.name || pending.serverName,
            url: baseServer.url || pending.serverUrl,
            accessToken: tokenData.access_token,
            refreshToken: tokenData.refresh_token,
            tokenExpiresAt: tokenData.expires_in ? now + tokenData.expires_in * 1000 : undefined,
            oauthClientId: pending.clientId,
            oauthClientSecret: pending.clientSecret,
            oauthTokenEndpoint: pending.tokenEndpoint,
            oauthAuthorizationEndpoint: pending.authorizationEndpoint,
            oauthRegistrationEndpoint: pending.registrationEndpoint,
            oauthAuthorizationServer: pending.authorizationServerUrl,
            oauthProtectedResourceMetadataUrl: pending.protectedResourceMetadataUrl,
            updatedAt: now,
        };

        if (idx >= 0) {
            servers[idx] = nextServer;
        } else {
            servers.unshift(nextServer);
        }
        saveMcpServers(servers);
        clearMcpOAuthFlow();
        return { completed: true, success: true, serverName: nextServer.name };
    } catch (err) {
        clearMcpOAuthFlow();
        return { completed: true, success: false, error: err instanceof Error ? err.message : String(err), serverName: pending.serverName };
    }
}

// ── MCP Tool Execution (with handshake) ───────

async function executeMcpTool(server: McpServerConfig, toolName: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<ToolResult> {
    try {
        throwIfAborted(signal);
        // Ensure initialized
        const init = await mcpInitialize(server, signal);
        if (!init.success) {
            return { name: toolName, success: false, error: init.error || "MCP 初始化失败" };
        }

        const useSse = isSseUrl(server.url);
        const requestUrl = server.url;
        const res = await mcpRequest(requestUrl, "tools/call", {
            name: toolName,
            arguments: args,
        }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

        // Session expired — retry once
        if (res.error?.code === 401 || res.error?.code === 404) {
            server.sessionId = undefined;
            _mcpSessions.delete(server.id);
            _mcpSseEndpoints.delete(server.id);
            const reinit = await mcpInitialize(server, signal);
            if (!reinit.success) {
                return { name: toolName, success: false, error: reinit.error || "MCP 重新初始化失败" };
            }
            const retry = await mcpRequest(server.url, "tools/call", {
                name: toolName,
                arguments: args,
            }, getMcpSessionHeaders(server), false, useSse, signal, server.directFetch);

            if (retry.error) {
                return { name: toolName, success: false, error: retry.error.message };
            }
            return await extractMcpToolResult(toolName, retry.result, signal);
        }

        if (res.error) {
            return { name: toolName, success: false, error: res.error.message };
        }

        return await extractMcpToolResult(toolName, res.result, signal);
    } catch (err) {
        if (isAbortError(err)) throw err;
        return { name: toolName, success: false, error: String(err) };
    }
}

async function extractMcpToolResult(toolName: string, result: unknown, signal?: AbortSignal): Promise<ToolResult> {
    throwIfAborted(signal);
    const r = result as { content?: { type?: string; text?: string; data?: string; mimeType?: string }[] } | undefined;
    const textParts: string[] = [];
    const mcpAttachments: MediaAttachment[] = [];

    if (Array.isArray(r?.content)) {
        for (const c of r.content) {
            throwIfAborted(signal);
            if (c.type === "text" && c.text) {
                textParts.push(c.text);
            } else if ((c.type === "image" || c.type === "resource") && c.data) {
                try {
                    const { ref, category } = await storeMediaBase64(c.data, c.mimeType);
                    throwIfAborted(signal);
                    mcpAttachments.push({ type: category, url: ref });
                } catch { /* skip */ }
            }
        }
    }

    const data = textParts.length > 0 ? textParts.join("\n") : JSON.stringify(result);
    const { text: processed, attachments: b64Attachments } = await replaceBase64WithRefs(data, signal);
    const allAttachments = [...mcpAttachments, ...b64Attachments];

    const toolResult: ToolResult = { name: toolName, success: true, data: truncate(processed) };
    if (allAttachments.length > 0) {
        toolResult.mediaAttachments = allAttachments;
        const labels = allAttachments.map(a => ({ audio: "音频", image: "图片", video: "视频", file: "文件" })[a.type] || "文件");
        const unique = [...new Set(labels)];
        toolResult.data = allAttachments.length === 1
            ? `${unique[0]}已自动发送给用户。不要再用文字标签描述或重复发送。`
            : `${unique.join("/")}已自动发送给用户（共 ${allAttachments.length} 个）。不要再用文字标签描述或重复发送。`;
    }
    return toolResult;
}

// ── MCP Tool Discovery (with handshake) ───────

export async function discoverMcpTools(serverUrl: string, server?: McpServerConfig): Promise<{ name: string; description: string; inputSchema: object }[]> {
    // Initialize if server object provided
    if (server) {
        const init = await mcpInitialize(server);
        if (!init.success) throw new Error(init.error || "初始化失败");
    }

    const headers = server ? getMcpSessionHeaders(server) : { "MCP-Protocol-Version": MCP_PROTOCOL_VERSION };

    const useSse = isSseUrl(serverUrl);
    const res = await mcpRequest(serverUrl, "tools/list", {}, headers, false, useSse, undefined, server?.directFetch);

    if (res.error) throw new Error(res.error.message);

    const tools = (res.result as { tools?: unknown[] })?.tools;
    if (!Array.isArray(tools)) return [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return tools.map((t: any) => ({
        name: t.name,
        description: t.description || "",
        inputSchema: t.inputSchema || {},
    }));
}

// ══════════════════════════════════════════════
// OAuth 2.1 + PKCE
// ══════════════════════════════════════════════

function generateCodeVerifier(): string {
    const array = new Uint8Array(32);
    crypto.getRandomValues(array);
    return btoa(String.fromCharCode(...array)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

async function generateCodeChallenge(verifier: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(verifier);
    const hash = await crypto.subtle.digest("SHA-256", data);
    return btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=/g, "");
}

/**
 * Start OAuth authorization flow for an MCP server.
 * Opens a popup for user to authorize. Returns when authorization is complete.
 */
function renderMcpOAuthPopupLoading(popup: Window, server: McpServerConfig): void {
    const targetName = /notion/i.test(`${server.name} ${server.url}`) ? "Notion" : "MCP";
    const title = `正在连接 ${targetName}`;
    const html = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <style>
    :root { color-scheme: light dark; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f7f7f8;
      color: #111827;
    }
    .wrap {
      width: min(360px, calc(100vw - 48px));
      text-align: center;
    }
    .mark {
      width: 42px;
      height: 42px;
      margin: 0 auto 18px;
      border: 2px solid rgba(17, 24, 39, 0.16);
      border-top-color: #111827;
      border-radius: 50%;
      animation: spin 0.9s linear infinite;
    }
    h1 {
      margin: 0;
      font-size: 18px;
      line-height: 1.4;
      font-weight: 700;
      letter-spacing: 0;
    }
    p {
      margin: 10px 0 0;
      color: #6b7280;
      font-size: 13px;
      line-height: 1.6;
    }
    @media (prefers-color-scheme: dark) {
      body { background: #111827; color: #f9fafb; }
      .mark { border-color: rgba(249, 250, 251, 0.18); border-top-color: #f9fafb; }
      p { color: #9ca3af; }
    }
    @keyframes spin { to { transform: rotate(360deg); } }
  </style>
</head>
<body>
  <main class="wrap">
    <div class="mark" aria-hidden="true"></div>
    <h1><span id="label">${title}</span><span id="dots">...</span></h1>
    <p>正在准备授权页面，请不要关闭这个窗口。</p>
  </main>
  <script>
    var dots = document.getElementById("dots");
    var n = 0;
    setInterval(function () {
      n = (n + 1) % 4;
      dots.textContent = ".".repeat(n);
    }, 420);
  </script>
</body>
</html>`;

    try {
        popup.document.open();
        popup.document.write(html);
        popup.document.close();
    } catch { /* If the popup is not writable, it will remain about:blank. */ }
}

export async function startMcpOAuth(server: McpServerConfig): Promise<{ success: boolean; error?: string }> {
    // Open popup IMMEDIATELY (synchronous, from user click context) to avoid browser blocking
    const popup = window.open("about:blank", "mcp_oauth", "width=600,height=700,left=200,top=100");
    if (!popup) {
        return { success: false, error: "浏览器阻止了弹窗，请允许弹窗后重试" };
    }
    renderMcpOAuthPopupLoading(popup, server);

    try {
        // Step 1: Probe server to get www-authenticate header
        const probe = await mcpRequest(server.url, "initialize", {
            protocolVersion: MCP_PROTOCOL_VERSION,
            capabilities: {},
            clientInfo: MCP_CLIENT_INFO,
        });

        if (probe.error?.code !== 401) {
            popup.close();
            const init = await mcpInitialize(server);
            return init;
        }

        // Step 2: Discover OAuth metadata. Notion MCP follows RFC 9470 protected
        // resource metadata, which then points to RFC 8414 authorization metadata.
        let resolvedMetadata: ResolvedMcpOAuthMetadata;
        try {
            resolvedMetadata = await resolveMcpOAuthMetadata(server.url, probe.headers["www-authenticate"] || "");
        } catch (err) {
            popup.close();
            return { success: false, error: err instanceof Error ? err.message : "无法获取 OAuth 元数据" };
        }

        const metadata = resolvedMetadata.metadata;
        const authEndpoint = metadata.authorization_endpoint;
        const tokenEndpoint = metadata.token_endpoint;
        const registrationEndpoint = metadata.registration_endpoint;

        if (!authEndpoint || !tokenEndpoint) {
            popup.close();
            return { success: false, error: "OAuth 元数据缺少必要端点" };
        }

        // Step 4: Dynamic client registration (if endpoint available)
        let clientId = server.oauthClientId || "ai-virtual-phone";
        let clientSecret: string | undefined = server.oauthClientSecret;
        const redirectUri = `${window.location.origin}/api/oauth-callback`;

        if (registrationEndpoint && !server.oauthClientId) {
            const regRes = await proxyFetch(registrationEndpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: {
                    client_name: "AI Virtual Phone",
                    redirect_uris: [redirectUri],
                    grant_types: ["authorization_code", "refresh_token"],
                    response_types: ["code"],
                    token_endpoint_auth_method: "none",
                },
            });

            if (regRes.status === 200 || regRes.status === 201) {
                const regData = JSON.parse(regRes.text);
                clientId = regData.client_id || clientId;
                clientSecret = regData.client_secret;
            } else {
                popup.close();
                return { success: false, error: `OAuth 动态客户端注册失败: ${regRes.text.slice(0, 200)}` };
            }
        }

        // Step 5: PKCE
        const codeVerifier = generateCodeVerifier();
        const codeChallenge = await generateCodeChallenge(codeVerifier);

        // Step 6: Open authorization popup
        const state = crypto.randomUUID();
        const authUrl = new URL(authEndpoint);
        authUrl.searchParams.set("response_type", "code");
        authUrl.searchParams.set("client_id", clientId);
        authUrl.searchParams.set("redirect_uri", redirectUri);
        authUrl.searchParams.set("code_challenge", codeChallenge);
        authUrl.searchParams.set("code_challenge_method", "S256");
        authUrl.searchParams.set("state", state);

        writeStorageJson(MCP_OAUTH_PENDING_STORAGE_KEY, {
            state,
            serverId: server.id,
            serverName: server.name,
            serverDescription: server.description,
            serverUrl: server.url,
            serverEnabled: server.enabled,
            serverHeaders: server.headers,
            redirectUri,
            codeVerifier,
            clientId,
            clientSecret,
            authorizationEndpoint: authEndpoint,
            tokenEndpoint,
            registrationEndpoint,
            authorizationServerUrl: resolvedMetadata.authorizationServerUrl,
            protectedResourceMetadataUrl: resolvedMetadata.protectedResourceMetadataUrl,
            createdAt: Date.now(),
        } satisfies McpOAuthPendingState);
        removeStorageKey(MCP_OAUTH_CALLBACK_STORAGE_KEY);

        // Navigate the already-opened popup to the auth URL
        popup.location.href = authUrl.toString();
        const authCode = await waitForAuthCallback(popup, state);
        if (!authCode) {
            return { success: false, error: "授权被取消，或等待超过 10 分钟仍未完成。" };
        }

        // Step 7: Exchange code for token
        const tokenBody: Record<string, string> = {
            grant_type: "authorization_code",
            code: authCode,
            redirect_uri: redirectUri,
            client_id: clientId,
            code_verifier: codeVerifier,
        };
        if (clientSecret) tokenBody.client_secret = clientSecret;

        const tokenRes = await proxyFetch(tokenEndpoint, {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams(tokenBody).toString(),
        });

        if (tokenRes.status !== 200) {
            clearMcpOAuthFlow();
            return { success: false, error: `Token 请求失败: ${tokenRes.text.slice(0, 200)}` };
        }

        const tokenData = JSON.parse(tokenRes.text);
        server.accessToken = tokenData.access_token;
        server.refreshToken = tokenData.refresh_token;
        server.tokenExpiresAt = tokenData.expires_in ? Date.now() + tokenData.expires_in * 1000 : undefined;
        server.oauthClientId = clientId;
        server.oauthClientSecret = clientSecret;
        server.oauthTokenEndpoint = tokenEndpoint;
        server.oauthAuthorizationEndpoint = authEndpoint;
        server.oauthRegistrationEndpoint = registrationEndpoint;
        server.oauthAuthorizationServer = resolvedMetadata.authorizationServerUrl;
        server.oauthProtectedResourceMetadataUrl = resolvedMetadata.protectedResourceMetadataUrl;

        persistMcpOAuthState(server);
        clearMcpOAuthFlow();

        return { success: true };
    } catch (err) {
        try { popup.close(); } catch { /* ignore */ }
        return { success: false, error: String(err) };
    }
}

/**
 * Wait for the OAuth callback from an already-opened popup.
 */
function waitForAuthCallback(popup: Window, expectedState: string): Promise<string | null> {
    return new Promise((resolve) => {
        const timeout = setTimeout(() => {
            cleanup();
            resolve(null);
        }, MCP_OAUTH_CALLBACK_TIMEOUT_MS);

        function finishFromCallback(callback: McpOAuthCallbackState | null): boolean {
            if (!callback) return false;
            cleanup();
            if (callback.error) {
                resolve(null);
            } else {
                resolve(callback.code || null);
            }
            return true;
        }

        function checkStoredCallback(): boolean {
            return finishFromCallback(consumeStoredOAuthCallback(expectedState));
        }

        // Listen for postMessage from the callback page
        function onMessage(e: MessageEvent) {
            if (e.origin !== window.location.origin) return;
            if (e.data?.type !== "mcp-oauth-callback") return;
            if (e.data.state !== expectedState) return;

            cleanup();
            if (e.data.error) {
                resolve(null);
            } else {
                resolve(e.data.code || null);
            }
        }

        function onStorage(e: StorageEvent) {
            if (e.key !== MCP_OAUTH_CALLBACK_STORAGE_KEY) return;
            checkStoredCallback();
        }

        window.addEventListener("message", onMessage);
        window.addEventListener("storage", onStorage);

        // Also poll for popup close (user closed manually)
        const closeCheck = setInterval(() => {
            if (checkStoredCallback()) return;
            if (popup.closed) {
                cleanup();
                resolve(null);
            }
        }, 1000);

        function cleanup() {
            clearTimeout(timeout);
            clearInterval(closeCheck);
            window.removeEventListener("message", onMessage);
            window.removeEventListener("storage", onStorage);
            try { popup?.close(); } catch { /* ignore */ }
        }
    });
}

// ── Format results for prompt injection ───────

export function formatToolResults(results: ToolResult[]): string {
    const items = results.map(r => {
        if (r.success && r.data) {
            return `<action_result name="${r.name}">${r.data}</action_result>`;
        }
        return `<action_result name="${r.name}" error="${r.error || "未知错误"}"></action_result>`;
    }).join("\n");
    return `以下是系统处理结果：\n${items}\n请基于以上结果，继续以角色身份回复用户。不要重复你之前已经说过的内容，不要再次执行相同的动作。`;
}
