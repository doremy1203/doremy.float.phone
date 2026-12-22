// 剧情历史原文条数限制：避免整条分线的历史消息全部塞进提示词。
// 0 表示不传历史；未设置时使用有限默认值。

export const DEFAULT_STORY_HISTORY_RAW_LIMIT = 12;
export const MAX_STORY_HISTORY_RAW_LIMIT = 200;

export function normalizeStoryHistoryRawLimit(value: unknown): number {
  if (value === undefined || value === null || value === "") return DEFAULT_STORY_HISTORY_RAW_LIMIT;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_STORY_HISTORY_RAW_LIMIT;
  return Math.max(0, Math.min(MAX_STORY_HISTORY_RAW_LIMIT, Math.trunc(parsed)));
}
