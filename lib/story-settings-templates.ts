// lib/story-settings-templates.ts
// 剧情「生成设置模板」：把「剧情预设设置 + 生成设置」两张卡的内容存成几套，
// 新建剧情时自动套用勾选了「新建剧情时使用」的那几套（按创建顺序，后面的覆盖前面的）。
//
// 运行时只依赖 kv-db；StoryCharacterSettings 只是类型引用，避免和 story-storage 形成循环。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { StoryCharacterSettings, StoryPromptEntry } from "./story-storage";

export type StorySettingsTemplate = {
  id: string;
  name: string;
  createdAt: string;
  updatedAt: string;
  /** 新建剧情时是否自动套用。可以勾多套，按创建顺序叠加。 */
  useForNewSessions: boolean;
  /** 只存「剧情预设设置」与「生成设置」两张卡里的字段。 */
  settings: StoryCharacterSettings;
};

const TEMPLATES_KEY = "ai_phone_story_settings_templates_v1";
registerKvMigration(TEMPLATES_KEY);

/** 模板会存、也会套用的字段。 */
const TEMPLATE_FIELDS = [
  "presetName",
  "extraPrompt",
  "customPromptEntries",
  "enabledPresetPromptIds",
  "minChars",
  "maxChars",
  "userPerspective",
  "storyHistoryMode",
  "storyHistoryRawLimit",
  "storyHistoryTokenBudget",
  "activeProseStyleSchemeId",
  "activeStatusSchemeId",
  "activeTheaterSchemeId",
] as const;

function readString(value: unknown, max: number): string | undefined {
  return typeof value === "string" ? value.slice(0, max) : undefined;
}

function readPromptEntries(value: unknown): StoryPromptEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const entry = item as Record<string, unknown>;
    return [{
      id: readString(entry.id, 80) || `story-template-entry-${index}`,
      name: readString(entry.name, 80) || "",
      content: readString(entry.content, 20000) || "",
      enabled: entry.enabled !== false,
    }];
  });
}

/** 把任意来源的设置收敛成模板字段，坏数据不会进存储。 */
function sanitizeTemplateSettings(value: unknown): StoryCharacterSettings {
  const source = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const settings: StoryCharacterSettings = {};
  const presetName = readString(source.presetName, 60);
  if (presetName !== undefined) settings.presetName = presetName;
  const extraPrompt = readString(source.extraPrompt, 20000);
  if (extraPrompt !== undefined) settings.extraPrompt = extraPrompt;
  const entries = readPromptEntries(source.customPromptEntries);
  if (entries) settings.customPromptEntries = entries;
  if (Array.isArray(source.enabledPresetPromptIds)) {
    settings.enabledPresetPromptIds = Array.from(new Set(source.enabledPresetPromptIds.filter((item): item is string => typeof item === "string" && Boolean(item.trim()))));
  }
  for (const field of ["minChars", "maxChars"] as const) {
    const number = Number(source[field]);
    if (Number.isFinite(number) && number > 0) settings[field] = Math.round(Math.min(10000, Math.max(50, number)));
  }
  if (source.userPerspective === "second" || source.userPerspective === "third" || source.userPerspective === "username") {
    settings.userPerspective = source.userPerspective;
  }
  if (source.storyHistoryMode === "raw" || source.storyHistoryMode === "memory") {
    settings.storyHistoryMode = source.storyHistoryMode;
  }
  if (source.storyHistoryRawLimit !== undefined && source.storyHistoryRawLimit !== null && source.storyHistoryRawLimit !== ""
    && Number.isFinite(Number(source.storyHistoryRawLimit))) {
    settings.storyHistoryRawLimit = Math.round(Math.min(200, Math.max(0, Number(source.storyHistoryRawLimit))));
  }
  if (source.storyHistoryTokenBudget !== undefined && Number.isFinite(Number(source.storyHistoryTokenBudget))) {
    settings.storyHistoryTokenBudget = Math.round(Math.min(1_000_000, Math.max(0, Number(source.storyHistoryTokenBudget))));
  }
  for (const field of ["activeProseStyleSchemeId", "activeStatusSchemeId", "activeTheaterSchemeId"] as const) {
    const id = readString(source[field], 120);
    if (id) settings[field] = id;
  }
  return settings;
}

function sanitizeTemplate(value: unknown): StorySettingsTemplate | null {
  if (!value || typeof value !== "object") return null;
  const item = value as Record<string, unknown>;
  const id = readString(item.id, 80);
  const name = readString(item.name, 60)?.trim();
  if (!id || !name) return null;
  const now = new Date().toISOString();
  return {
    id,
    name,
    createdAt: readString(item.createdAt, 40) || now,
    updatedAt: readString(item.updatedAt, 40) || now,
    useForNewSessions: item.useForNewSessions === true,
    settings: sanitizeTemplateSettings(item.settings),
  };
}

export function loadStorySettingsTemplates(): StorySettingsTemplate[] {
  try {
    const parsed: unknown = JSON.parse(kvGet(TEMPLATES_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map(sanitizeTemplate)
      .filter((item): item is StorySettingsTemplate => Boolean(item))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  } catch {
    return [];
  }
}

function persistTemplates(templates: StorySettingsTemplate[]): void {
  kvSet(TEMPLATES_KEY, JSON.stringify(templates));
}

/** 从当前剧情设置里挑出模板字段（会做一遍收敛，保证存下去的内容可用）。 */
export function snapshotStorySettings(settings: StoryCharacterSettings): StoryCharacterSettings {
  const picked: Record<string, unknown> = {};
  for (const field of TEMPLATE_FIELDS) {
    if (settings[field] !== undefined) picked[field] = settings[field];
  }
  return sanitizeTemplateSettings(picked);
}

export function createStorySettingsTemplate(name: string, settings: StoryCharacterSettings, useForNewSessions = false): StorySettingsTemplate {
  const now = new Date().toISOString();
  const template: StorySettingsTemplate = {
    id: `story_tpl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: name.trim().slice(0, 60) || "未命名模板",
    createdAt: now,
    updatedAt: now,
    useForNewSessions,
    settings: snapshotStorySettings(settings),
  };
  persistTemplates([...loadStorySettingsTemplates(), template]);
  return template;
}

export function updateStorySettingsTemplate(id: string, updates: Partial<Pick<StorySettingsTemplate, "name" | "useForNewSessions" | "settings">>): StorySettingsTemplate | null {
  const templates = loadStorySettingsTemplates();
  const index = templates.findIndex((item) => item.id === id);
  if (index < 0) return null;
  const current = templates[index];
  const next: StorySettingsTemplate = {
    ...current,
    name: updates.name !== undefined ? (updates.name.trim().slice(0, 60) || current.name) : current.name,
    useForNewSessions: updates.useForNewSessions ?? current.useForNewSessions,
    settings: updates.settings ? snapshotStorySettings(updates.settings) : current.settings,
    updatedAt: new Date().toISOString(),
  };
  templates[index] = next;
  persistTemplates(templates);
  return next;
}

export function deleteStorySettingsTemplate(id: string): void {
  persistTemplates(loadStorySettingsTemplates().filter((item) => item.id !== id));
}

/**
 * 新建剧情时用的设置：已经有可继承的设置就照旧继承；没有（新角色的第一段剧情）
 * 才把勾选「新建剧情时使用」的模板按创建顺序叠上去。
 */
export function resolveNewStorySettings(base?: StoryCharacterSettings): StoryCharacterSettings | undefined {
  if (base) return { ...base };
  const templates = loadStorySettingsTemplates().filter((item) => item.useForNewSessions);
  if (templates.length === 0) return undefined;
  let merged: StoryCharacterSettings = {};
  for (const template of templates) {
    merged = {
      ...merged,
      ...template.settings,
      customPromptEntries: template.settings.customPromptEntries?.map((entry) => ({ ...entry })),
      enabledPresetPromptIds: template.settings.enabledPresetPromptIds ? [...template.settings.enabledPresetPromptIds] : undefined,
    };
  }
  return merged;
}
