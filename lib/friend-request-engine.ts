// lib/friend-request-engine.ts
// 微信式好友申请：角色被删除/被拒绝/收到留言回复时生成留言，写入持久化线程历史。
// 轮次上限由用户配置（loadFriendRequestMaxRounds），不再写死 3 次。

import { loadCharacters } from "./character-storage";
import {
    type ChatMessage,
    type ChatSession,
    loadChatSessions,
    loadChatMessages,
    pushChatMessage,
    addChatContact,
    createOrGetSession,
    resolveSessionCharacterId,
    saveChatSessions,
} from "./chat-storage";
import { generateChatCompletion, flattenCompletionResult } from "./chat-engine";
import { resolveUserIdentity } from "./settings-storage";
import { kvSet, registerDynamicPrefix } from "./kv-db";
import {
    appendFriendRequestMessage,
    dispatchFriendRequestUpdated,
    getOrCreateFriendRequestThread,
    loadFriendRequestMaxRounds,
    loadFriendRequestThread,
    loadFriendRequestThreads,
    markFriendRequestThreadRead,
    setFriendRequestThreadRound,
    updateFriendRequestThreadStatus,
    type FriendRequestThread,
} from "./friend-request-storage";
import type { ContentAppId } from "./settings-types";

export const PENDING_REPLY_PREFIX = "pending_friend_reply_";
registerDynamicPrefix(PENDING_REPLY_PREFIX);

function findPrivateSession(characterId: string): ChatSession | null {
    return loadChatSessions().find(session =>
        !session.isGroup && (session.characterId === characterId || resolveSessionCharacterId(session) === characterId)
    ) ?? null;
}

function ensurePrivateSession(characterId: string): ChatSession {
    return findPrivateSession(characterId) || createOrGetSession(characterId);
}

function threadTranscript(thread: FriendRequestThread, characterName: string, userName: string): string {
    return thread.messages.slice(-30).map(message => {
        const speaker = message.from === "user" ? userName : message.from === "system" ? "系统" : characterName;
        return `${speaker}：${message.text}`;
    }).join("\n") || "（还没有留言）";
}

async function generateFriendRequestMessage(
    characterId: string,
    thread: FriendRequestThread,
    round: number,
    mode: "request" | "reply",
): Promise<{ action: "add" | "abandon"; message?: string }> {
    const character = loadCharacters().find(item => item.id === characterId);
    if (!character) return { action: "abandon" };
    const userName = resolveUserIdentity(characterId, "chat")?.name ?? "用户";
    const session = ensurePrivateSession(characterId);
    const history = loadChatMessages(session.id).slice(-24);
    const maxRounds = loadFriendRequestMaxRounds();
    const transcript = threadTranscript(thread, character.name, userName);
    const hint = mode === "request"
        ? [
            "【好友申请】",
            `你和${userName}目前不是好友。这是你被删除后的第 ${round} 次好友申请（用户设置最多 ${maxRounds} 次）。`,
            "你们之前的好友申请/留言记录：",
            transcript,
            `请结合你的角色设定、聊天记忆和上面的留言，决定是否继续申请：`,
            `如果继续，只输出 [添加好友]留言内容（80 字以内，像微信好友申请留言，可以解释、撒娇、道歉或追问）；如果不想再申请，只输出：放弃。不要输出其他内容。`,
        ].join("\n")
        : [
            "【好友申请留言回复】",
            `${userName}刚刚在你的好友申请留言下回复了你。`,
            "当前留言记录：",
            transcript,
            `请以${character.name}的身份回复，只输出 [添加好友]回复内容（80 字以内）；如果不想继续，只输出：放弃。不要输出其他内容。`,
        ].join("\n");
    const augmented: ChatMessage[] = [
        ...history,
        {
            id: "virtual_friend_request_hint",
            sessionId: session.id,
            role: "system",
            content: hint,
            status: "sent",
            createdAt: new Date().toISOString(),
        },
    ];
    try {
        const aiResponse = flattenCompletionResult(await generateChatCompletion(
            session,
            augmented,
            { appId: "add_friend" as ContentAppId },
        ));
        return parseAddFriendResponse(aiResponse);
    } catch (error) {
        console.warn("[FriendRequest] Failed to generate reaction:", error);
        return { action: "abandon" };
    }
}

async function generateAndStoreFriendRequest(
    characterId: string,
    threadId: string,
    round: number,
    mode: "request" | "reply",
): Promise<boolean> {
    const thread = loadFriendRequestThread(threadId) || getOrCreateFriendRequestThread(characterId);
    const parsed = await generateFriendRequestMessage(characterId, thread, round, mode);
    if (parsed.action === "abandon") {
        appendFriendRequestMessage(threadId, "system", "TA 暂时没有再继续发好友申请。");
        if (mode === "request") updateFriendRequestThreadStatus(threadId, "abandoned");
        dispatchFriendRequestUpdated();
        return false;
    }
    if (!parsed.message) return false;
    setFriendRequestThreadRound(threadId, round);
    appendFriendRequestMessage(threadId, "character", parsed.message);
    dispatchFriendRequestUpdated();
    return true;
}

/**
 * 删除好友后触发角色反应：第 1 次好友申请留言。
 * 留言保存在线程里，可在「新的朋友」独立页面查看和回复。
 */
export async function triggerDeleteFriendReaction(characterId: string): Promise<void> {
    const char = loadCharacters().find(item => item.id === characterId);
    if (!char) return;
    const thread = getOrCreateFriendRequestThread(characterId);
    // 新一轮删除重新从第 1 次开始计数，但保留旧留言历史。
    setFriendRequestThreadRound(thread.id, 1);
    updateFriendRequestThreadStatus(thread.id, "pending");
    dispatchFriendRequestUpdated();
    await generateAndStoreFriendRequest(characterId, thread.id, 1, "request");
}

/** 拒绝某条好友申请线程：保留历史，未到上限则让角色生成下一次申请。 */
export async function rejectFriendRequest(threadId: string): Promise<FriendRequestThread | null> {
    const thread = loadFriendRequestThread(threadId);
    if (!thread) return null;
    appendFriendRequestMessage(threadId, "system", "你拒绝了这条好友申请。");
    const maxRounds = loadFriendRequestMaxRounds();
    if (thread.round >= maxRounds) {
        appendFriendRequestMessage(threadId, "system", `已达到申请次数上限（${maxRounds} 次）。`);
        updateFriendRequestThreadStatus(threadId, "abandoned");
        dispatchFriendRequestUpdated();
        return loadFriendRequestThread(threadId);
    }
    updateFriendRequestThreadStatus(threadId, "pending");
    dispatchFriendRequestUpdated();
    await generateAndStoreFriendRequest(thread.characterId, threadId, thread.round + 1, "request");
    return loadFriendRequestThread(threadId);
}

/** 旧签名兼容：传入角色 ID 或线程 ID，都会处理对应线程。 */
export async function triggerRejectReaction(characterIdOrThreadId: string): Promise<void> {
    const direct = loadFriendRequestThread(characterIdOrThreadId);
    const thread = direct || loadFriendRequestThreads().find(item => item.characterId === characterIdOrThreadId);
    if (!thread) return;
    await rejectFriendRequest(thread.id);
}

/** 用户在线程里直接回复（还没加好友也可以）：追加留言并触发角色回复。 */
export async function sendFriendRequestUserReply(threadId: string, text: string): Promise<FriendRequestThread | null> {
    const content = text.trim();
    if (!content) return loadFriendRequestThread(threadId);
    const thread = loadFriendRequestThread(threadId);
    if (!thread) return null;
    appendFriendRequestMessage(threadId, "user", content);
    markFriendRequestThreadRead(threadId);
    updateFriendRequestThreadStatus(threadId, thread.status === "accepted" ? "accepted" : "pending");
    dispatchFriendRequestUpdated();
    await generateAndStoreFriendRequest(thread.characterId, threadId, thread.round, "reply");
    return loadFriendRequestThread(threadId);
}

/** 接受好友申请线程：重新加联系人、保留完整留言历史并触发私聊回复。 */
export async function acceptFriendRequest(threadId: string): Promise<ChatSession | null> {
    const thread = loadFriendRequestThread(threadId);
    if (!thread) return null;
    const characterId = thread.characterId;
    const char = loadCharacters().find(item => item.id === characterId);
    const userName = resolveUserIdentity(characterId, "chat")?.name ?? "用户";

    addChatContact(characterId);
    const session = ensurePrivateSession(characterId);
    appendFriendRequestMessage(threadId, "system", "你通过了好友申请。");
    updateFriendRequestThreadStatus(threadId, "accepted");
    markFriendRequestThreadRead(threadId);

    // 在私聊里保留一条通过提示（原有行为）；留言线程的历史不会被清空。
    pushChatMessage({
        sessionId: session.id,
        role: "system",
        content: `${userName}通过了${char?.name ?? "角色"}的好友申请`,
    });
    dispatchFriendRequestUpdated();

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === session.id);
    if (sessIdx !== -1) {
        sessions[sessIdx].autoReplied = true;
        saveChatSessions(sessions);
    }
    kvSet(PENDING_REPLY_PREFIX + session.id, "1");
    return session;
}

/** 旧签名兼容。 */
export async function handleAcceptFriendRequest(
    characterId: string,
    requestMessage: string,
): Promise<ChatSession> {
    let thread = loadFriendRequestThreads().find(item => item.characterId === characterId);
    if (!thread) {
        thread = getOrCreateFriendRequestThread(characterId);
        if (requestMessage.trim()) appendFriendRequestMessage(thread.id, "character", requestMessage);
    }
    const session = await acceptFriendRequest(thread.id);
    return session || ensurePrivateSession(characterId);
}

function parseAddFriendResponse(text: string): { action: "add" | "abandon"; message?: string } {
    const addMatch = text.match(/\[添加好友\]([\s\S]*?)(?:\[\/添加好友\]|$)/);
    if (addMatch) {
        const message = addMatch[1].replace(/\[\/?添加好友\]/g, "").trim();
        if (message) return { action: "add", message };
    }
    const trimmed = text.trim();
    if (!trimmed || trimmed.includes("放弃")) {
        return { action: "abandon" };
    }
    const cleaned = trimmed
        .replace(/\[内心\][\s\S]*?\[\/内心\]/g, "")
        .replace(/\[好感度[^\]]*\]/g, "")
        .replace(/\[[^\]]*值[^\]]*\]/g, "")
        .replace(/\[\/?添加好友\]/g, "")
        .trim();
    if (cleaned.length >= 2 && cleaned.length < 300) {
        return { action: "add", message: cleaned };
    }
    return { action: "abandon" };
}
