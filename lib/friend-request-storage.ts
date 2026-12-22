import { loadCharacters } from "./character-storage";
import { loadChatContacts } from "./chat-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
// lib/friend-request-storage.ts
// 微信式好友申请线程：每个角色一条线程，保留全部申请/留言/回复历史。
// 旧版单条 FriendRequest[] 会自动迁移到新结构；删除好友、拒绝、重新添加都不再丢失历史。

export type FriendRequestMessage = {
    id: string;
    from: "character" | "user" | "system";
    text: string;
    createdAt: string;
};

export type FriendRequestThread = {
    id: string;
    characterId: string;
    status: "pending" | "accepted" | "rejected" | "abandoned";
    round: number;
    createdAt: string;
    updatedAt: string;
    unreadCount: number;
    messages: FriendRequestMessage[];
};

/** 旧版单条申请结构（兼容旧调用方/旧备份）。 */
export type FriendRequest = {
    id: string;
    characterId: string;
    message: string;
    status: "pending" | "accepted" | "rejected" | "abandoned";
    round: number;
    createdAt: string;
};

const STORAGE_KEY = "ai_phone_friend_requests_v1";
const MAX_ROUNDS_KEY = "ai_phone_friend_request_max_rounds_v1";
export const DEFAULT_FRIEND_REQUEST_MAX_ROUNDS = 3;
registerKvMigration(STORAGE_KEY);
registerKvMigration(MAX_ROUNDS_KEY);

function createId(prefix: string): string {
    return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function normalizeMessage(value: unknown): FriendRequestMessage | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Partial<FriendRequestMessage>;
    if (typeof item.text !== "string" || !item.text.trim()) return null;
    const from = item.from === "user" || item.from === "system" ? item.from : "character";
    return {
        id: typeof item.id === "string" && item.id ? item.id : createId("fmsg"),
        from,
        text: item.text.trim(),
        createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
    };
}

function normalizeStatus(value: unknown): FriendRequestThread["status"] {
    return value === "accepted" || value === "rejected" || value === "abandoned" ? value : "pending";
}

function normalizeThread(value: unknown): FriendRequestThread | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Partial<FriendRequestThread> & Partial<FriendRequest>;
    const characterId = typeof item.characterId === "string" ? item.characterId.trim() : "";
    if (!characterId) return null;
    // Legacy flat request → a one-message thread.
    if (Array.isArray(item.messages)) {
        const messages = item.messages
            .map(normalizeMessage)
            .filter((message): message is FriendRequestMessage => Boolean(message));
        if (!messages.length && typeof item.message !== "string") return null;
        const createdAt = typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString();
        const updatedAt = typeof item.updatedAt === "string" ? item.updatedAt : messages[messages.length - 1]?.createdAt || createdAt;
        return {
            id: typeof item.id === "string" && item.id ? item.id : createId("freq_thread"),
            characterId,
            status: normalizeStatus(item.status),
            round: Number.isFinite(Number(item.round)) ? Math.max(1, Math.floor(Number(item.round))) : 1,
            createdAt,
            updatedAt,
            unreadCount: Number.isFinite(Number(item.unreadCount)) ? Math.max(0, Math.floor(Number(item.unreadCount))) : 0,
            messages: messages.length ? messages : [{
                id: createId("fmsg"),
                from: "character",
                text: typeof item.message === "string" ? item.message : "",
                createdAt,
            }],
        };
    }
    if (typeof item.message === "string") {
        const createdAt = typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString();
        const message: FriendRequestMessage = {
            id: createId("fmsg"),
            from: "character",
            text: item.message.trim(),
            createdAt,
        };
        return {
            id: typeof item.id === "string" && item.id ? item.id : createId("freq_thread"),
            characterId,
            status: normalizeStatus(item.status),
            round: Number.isFinite(Number(item.round)) ? Math.max(1, Math.floor(Number(item.round))) : 1,
            createdAt,
            updatedAt: createdAt,
            unreadCount: 0,
            messages: message.text ? [message] : [],
        };
    }
    return null;
}

function saveThreads(threads: FriendRequestThread[]): void {
    if (typeof window === "undefined") return;
    kvSet(STORAGE_KEY, JSON.stringify(threads));
}

export function loadFriendRequestThreads(): FriendRequestThread[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(STORAGE_KEY);
        if (!raw) return [];
        const parsed = JSON.parse(raw) as unknown;
        if (!Array.isArray(parsed)) return [];
        const threads = parsed
            .map(normalizeThread)
            .filter((thread): thread is FriendRequestThread => Boolean(thread))
            .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        // Persist the normalized/migrated shape once.
        if (threads.length !== parsed.length || parsed.some((item) => {
            const rawItem = item as Record<string, unknown> | null;
            return rawItem && !Array.isArray(rawItem.messages);
        })) {
            saveThreads(threads);
        }
        return threads;
    } catch {
        return [];
    }
}

export function loadFriendRequestThread(threadId: string): FriendRequestThread | null {
    if (!threadId) return null;
    return loadFriendRequestThreads().find(thread => thread.id === threadId) ?? null;
}

export function loadFriendRequestThreadsForCharacter(characterId: string): FriendRequestThread[] {
    return loadFriendRequestThreads().filter(thread => thread.characterId === characterId);
}

/** One thread per character: reuse the latest thread so all requests/replies stay together. */
export function getOrCreateFriendRequestThread(characterId: string): FriendRequestThread {
    const threads = loadFriendRequestThreads();
    const existing = threads.find(thread => thread.characterId === characterId);
    if (existing) return existing;
    const now = new Date().toISOString();
    const thread: FriendRequestThread = {
        id: createId("freq_thread"),
        characterId,
        status: "pending",
        round: 1,
        createdAt: now,
        updatedAt: now,
        unreadCount: 0,
        messages: [],
    };
    saveThreads([thread, ...threads]);
    return thread;
}

function updateThread(threadId: string, updater: (thread: FriendRequestThread) => FriendRequestThread): FriendRequestThread | null {
    const threads = loadFriendRequestThreads();
    const index = threads.findIndex(thread => thread.id === threadId);
    if (index < 0) return null;
    const next = updater(threads[index]);
    const rest = [...threads.slice(0, index), ...threads.slice(index + 1)];
    saveThreads([next, ...rest].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    return next;
}

export function appendFriendRequestMessage(
    threadId: string,
    from: FriendRequestMessage["from"],
    text: string,
): FriendRequestThread | null {
    const normalized = text.trim();
    if (!normalized) return loadFriendRequestThread(threadId);
    const now = new Date().toISOString();
    return updateThread(threadId, thread => ({
        ...thread,
        status: from === "character" ? "pending" : thread.status,
        updatedAt: now,
        unreadCount: from === "character" ? thread.unreadCount + 1 : thread.unreadCount,
        messages: [...thread.messages, { id: createId("fmsg"), from, text: normalized, createdAt: now }],
    }));
}

export function setFriendRequestThreadRound(threadId: string, round: number): FriendRequestThread | null {
    return updateThread(threadId, thread => ({ ...thread, round: Math.max(1, Math.floor(round)), updatedAt: new Date().toISOString() }));
}

export function updateFriendRequestThreadStatus(
    threadId: string,
    status: FriendRequestThread["status"],
): FriendRequestThread | null {
    return updateThread(threadId, thread => ({
        ...thread,
        status,
        updatedAt: new Date().toISOString(),
        ...(status === "accepted" || status === "abandoned" ? { unreadCount: 0 } : {}),
    }));
}

export function markFriendRequestThreadRead(threadId: string): FriendRequestThread | null {
    return updateThread(threadId, thread => thread.unreadCount === 0 ? thread : { ...thread, unreadCount: 0 });
}

export function getPendingFriendRequestCount(): number {
    return loadFriendRequestThreads().filter(thread => thread.status === "pending").length;
}

export function getUnreadFriendRequestCount(): number {
    return loadFriendRequestThreads().reduce((sum, thread) => sum + (thread.status === "pending" ? Math.max(1, thread.unreadCount) : 0), 0);
}

// ── Configurable attempt limit ──

export function loadFriendRequestMaxRounds(): number {
    if (typeof window === "undefined") return DEFAULT_FRIEND_REQUEST_MAX_ROUNDS;
    const raw = Number(kvGet(MAX_ROUNDS_KEY));
    if (!Number.isFinite(raw)) return DEFAULT_FRIEND_REQUEST_MAX_ROUNDS;
    return Math.max(1, Math.min(50, Math.round(raw)));
}

export function saveFriendRequestMaxRounds(value: number): number {
    const next = Math.max(1, Math.min(50, Math.round(Number.isFinite(value) ? value : DEFAULT_FRIEND_REQUEST_MAX_ROUNDS)));
    if (typeof window !== "undefined") kvSet(MAX_ROUNDS_KEY, String(next));
    return next;
}

// ── Legacy-compatible helpers (kept for old call sites/migration) ──

export function loadFriendRequests(): FriendRequest[] {
    return loadFriendRequestThreads().map(thread => {
        const lastCharacter = [...thread.messages].reverse().find(message => message.from === "character");
        return {
            id: thread.id,
            characterId: thread.characterId,
            message: lastCharacter?.text || thread.messages[thread.messages.length - 1]?.text || "",
            status: thread.status,
            round: thread.round,
            createdAt: thread.createdAt,
        };
    });
}

export function addFriendRequest(characterId: string, message: string, round: number): FriendRequest {
    const thread = getOrCreateFriendRequestThread(characterId);
    setFriendRequestThreadRound(thread.id, round);
    const updated = appendFriendRequestMessage(thread.id, "character", message) || thread;
    const lastCharacter = [...updated.messages].reverse().find(item => item.from === "character");
    return {
        id: updated.id,
        characterId,
        message: lastCharacter?.text || message,
        status: updated.status,
        round: updated.round,
        createdAt: updated.createdAt,
    };
}

export function updateFriendRequestStatus(requestId: string, status: FriendRequest["status"]): void {
    updateFriendRequestThreadStatus(requestId, status);
}

export function getPendingFriendRequests(): FriendRequest[] {
    const characterIds = new Set(loadCharacters().map(character => character.id));
    const contactCharacterIds = new Set(loadChatContacts().map(contact => contact.characterId));
    return loadFriendRequestThreads()
        .filter(thread => thread.status === "pending" && characterIds.has(thread.characterId) && !contactCharacterIds.has(thread.characterId))
        .map(thread => {
            const lastCharacter = [...thread.messages].reverse().find(message => message.from === "character");
            return {
                id: thread.id,
                characterId: thread.characterId,
                message: lastCharacter?.text || "",
                status: thread.status,
                round: thread.round,
                createdAt: thread.updatedAt,
            };
        });
}

export function getLatestRequestForCharacter(characterId: string): FriendRequest | null {
    const thread = loadFriendRequestThreads().find(item => item.characterId === characterId);
    if (!thread) return null;
    const lastCharacter = [...thread.messages].reverse().find(message => message.from === "character");
    return {
        id: thread.id,
        characterId,
        message: lastCharacter?.text || "",
        status: thread.status,
        round: thread.round,
        createdAt: thread.updatedAt,
    };
}

/** Kept for legacy manual-add paths: preserve history, just mark as accepted. */
export function clearRequestsForCharacter(characterId: string): void {
    const threads = loadFriendRequestThreads();
    let changed = false;
    const next = threads.map(thread => {
        if (thread.characterId !== characterId || thread.status === "accepted") return thread;
        changed = true;
        return { ...thread, status: "accepted" as const, unreadCount: 0, updatedAt: new Date().toISOString() };
    });
    if (changed) saveThreads(next);
}

export function dispatchFriendRequestUpdated(): void {
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("friend-requests-updated"));
    }
}
