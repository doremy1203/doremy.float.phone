// lib/offline-prompt-builder.ts
// 线下聊天历史构造：把「线下轮次」（ChatOfflineTurn）转成与线上同构的 ChatMessage[]。
// assistant 消息内容用 <content> + 摘要 XML 包裹，与真实线下生成（generateOfflineChatCompletion
// / generateGroupOfflineChatCompletion）完全一致。
// chat-room（真实发送）与提示词查看器（预览）共用本模块，保证「预览 = 即将发出的提示词」。

import type { ChatSession, ChatMessage } from "./chat-storage";
import type { ChatOfflineTurn } from "./chat-offline-storage";

/** 旧版单条数设置的默认值（兼容不再显示该设置的旧会话）。 */
export const DEFAULT_OFFLINE_HISTORY_LIMIT = 10;
export const MAX_OFFLINE_HISTORY_LIMIT = 200;
export const MAX_OFFLINE_HISTORY_COUNT = 200;
/** 双拼默认：最近 2 轮传完整原文，再往前 8 轮只传 summary。 */
export const DEFAULT_OFFLINE_RAW_HISTORY_COUNT = 2;
export const DEFAULT_OFFLINE_SUMMARY_HISTORY_COUNT = 8;

export function normalizeOfflineHistoryLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") return DEFAULT_OFFLINE_HISTORY_LIMIT;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_OFFLINE_HISTORY_LIMIT;
    return Math.max(0, Math.min(MAX_OFFLINE_HISTORY_LIMIT, Math.trunc(parsed)));
}

export function normalizeOfflineHistoryCount(value: unknown, fallback = 0): number {
    if (value === undefined || value === null || value === "") return fallback;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return fallback;
    return Math.max(0, Math.min(MAX_OFFLINE_HISTORY_COUNT, Math.trunc(parsed)));
}

export function hasExplicitOfflineHistoryCounts(session: Pick<ChatSession, "offlineRawHistoryCount" | "offlineSummaryHistoryCount">): boolean {
    return session.offlineRawHistoryCount !== undefined || session.offlineSummaryHistoryCount !== undefined;
}

/**
 * 解析线下历史双拼条数。
 * 新设置：最近 rawCount 轮传完整原文，再往前 summaryCount 轮只传 summary。
 * 旧会话兼容：旧版“仅摘要/仅原文”模式按旧设置迁移；没有旧设置的会话默认双拼 2 + 8。
 */
export function resolveOfflineHistoryCounts(session: Pick<ChatSession, "offlineRawHistoryCount" | "offlineSummaryHistoryCount" | "offlineHistoryMode" | "offlineHistoryLimit">): { rawCount: number; summaryCount: number } {
    if (hasExplicitOfflineHistoryCounts(session)) {
        return {
            rawCount: normalizeOfflineHistoryCount(session.offlineRawHistoryCount, DEFAULT_OFFLINE_RAW_HISTORY_COUNT),
            summaryCount: normalizeOfflineHistoryCount(session.offlineSummaryHistoryCount, DEFAULT_OFFLINE_SUMMARY_HISTORY_COUNT),
        };
    }
    if (session.offlineHistoryMode === "summary") {
        return { rawCount: 0, summaryCount: normalizeOfflineHistoryLimit(session.offlineHistoryLimit) };
    }
    if (session.offlineHistoryMode === "raw" || session.offlineHistoryLimit !== undefined) {
        return { rawCount: normalizeOfflineHistoryLimit(session.offlineHistoryLimit), summaryCount: 0 };
    }
    return { rawCount: DEFAULT_OFFLINE_RAW_HISTORY_COUNT, summaryCount: DEFAULT_OFFLINE_SUMMARY_HISTORY_COUNT };
}

export function shouldPreserveOfflineHistory(session: Pick<ChatSession, "offlineRawHistoryCount" | "offlineSummaryHistoryCount" | "offlineHistoryMode">): boolean {
    return hasExplicitOfflineHistoryCounts(session) || session.offlineHistoryMode !== "summary";
}

export function formatOfflineTurnXml(turn: ChatOfflineTurn, mode: "raw" | "summary" = "raw"): string {
    if (mode === "summary") {
        const summary = turn.summary?.trim();
        if (summary) return summary;
    }
    if (turn.rawText?.trim()) return turn.rawText.trim();
    const summaryTag = turn.summaryTag?.trim() || "summary";
    // rawText 缺失（旧数据）时重建完整 XML：思维链（thinkingText）存在则按原标签拼回，
    // 保证历史上下文里保留这一轮的思考内容
    const thinkingTag = turn.thinkingTag?.trim() || "thinking";
    const thinkingBlock = turn.thinkingText?.trim()
        ? `<${thinkingTag}>\n${turn.thinkingText.trim()}\n</${thinkingTag}>`
        : "";
    return [
        thinkingBlock,
        "<content>",
        turn.assistantContent,
        "</content>",
        `<${summaryTag}>`,
        turn.summary,
        `</${summaryTag}>`,
    ].filter(Boolean).join("\n");
}

export function buildOfflinePromptHistory(
    session: ChatSession,
    turns: ChatOfflineTurn[],
    pendingUserContent: string,
): ChatMessage[] {
    const history: ChatMessage[] = [];
    const { rawCount, summaryCount } = resolveOfflineHistoryCounts(session);
    // 双拼：最近 rawCount 轮用完整原文，再往前 summaryCount 轮只带 summary。
    // 0 表示该部分不传；两部分不会重叠，也不会把更早的历史全量塞进去。
    const rawTurns = rawCount > 0 ? turns.slice(-rawCount) : [];
    const earlierEnd = Math.max(0, turns.length - rawTurns.length);
    const summaryTurns = summaryCount > 0
        ? turns.slice(Math.max(0, earlierEnd - summaryCount), earlierEnd)
        : [];
    const selectedTurns: Array<{ turn: ChatOfflineTurn; mode: "raw" | "summary" }> = [
        ...summaryTurns.map(turn => ({ turn, mode: "summary" as const })),
        ...rawTurns.map(turn => ({ turn, mode: "raw" as const })),
    ];
    for (const { turn, mode } of selectedTurns) {
        const assistantAt = turn.createdAt;
        const userAtMs = new Date(turn.createdAt).getTime() - 1;
        const userAt = Number.isFinite(userAtMs) ? new Date(userAtMs).toISOString() : turn.createdAt;
        if (turn.userContent.trim()) {
            history.push({
                id: `${turn.id}_user`,
                sessionId: session.id,
                role: "user",
                content: turn.userContent,
                status: "sent",
                createdAt: userAt,
            });
        }
        history.push({
            id: `${turn.id}_assistant`,
            sessionId: session.id,
            role: "assistant",
            content: formatOfflineTurnXml(turn, mode),
            status: "sent",
            createdAt: assistantAt,
            ...(session.isGroup ? { senderName: session.groupName || "群聊线下" } : {}),
        });
    }
    if (pendingUserContent.trim()) {
        history.push({
            id: `offline_pending_${Date.now()}`,
            sessionId: session.id,
            role: "user",
            content: pendingUserContent.trim(),
            status: "sent",
            createdAt: new Date().toISOString(),
        });
    }
    return history;
}
