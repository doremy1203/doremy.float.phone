// lib/offline-prompt-builder.ts
// 线下聊天历史构造：把「线下轮次」（ChatOfflineTurn）转成与线上同构的 ChatMessage[]。
// assistant 消息内容用 <content> + 摘要 XML 包裹，与真实线下生成（generateOfflineChatCompletion
// / generateGroupOfflineChatCompletion）完全一致。
// chat-room（真实发送）与提示词查看器（预览）共用本模块，保证「预览 = 即将发出的提示词」。

import type { ChatSession, ChatMessage } from "./chat-storage";
import type { ChatOfflineTurn } from "./chat-offline-storage";

/** 线下历史默认只传最近 10 轮，避免把很久以前的全部记录塞进提示词。 */
export const DEFAULT_OFFLINE_HISTORY_LIMIT = 10;
export const MAX_OFFLINE_HISTORY_LIMIT = 200;

export function normalizeOfflineHistoryLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") return DEFAULT_OFFLINE_HISTORY_LIMIT;
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_OFFLINE_HISTORY_LIMIT;
    return Math.max(0, Math.min(MAX_OFFLINE_HISTORY_LIMIT, Math.trunc(parsed)));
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
    const historyMode: "raw" | "summary" = session.offlineHistoryMode === "summary" ? "summary" : "raw";
    // 原文和摘要模式都只取最近 N 轮：原文保留完整正文，摘要只取 summary。
    // 0 表示不传任何历史，只发送本次输入。
    const historyLimit = normalizeOfflineHistoryLimit(session.offlineHistoryLimit);
    const selectedTurns = historyLimit <= 0 ? [] : turns.slice(-historyLimit);
    for (const turn of selectedTurns) {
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
            content: formatOfflineTurnXml(turn, historyMode),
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
