// lib/memory-write-pending.ts
// 持久化「等待用户确认的内存写入申请」，刷新/重开聊天室后仍可确认或忽略。

import type { MemoryWriteRequest } from "./tool-executor";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";

export type PendingMemoryWrite = MemoryWriteRequest & {
    id: string;
    createdAt: string;
};

const KEY = "ai_phone_pending_memory_writes_v1";
registerKvMigration(KEY);

type PendingStore = Record<string, PendingMemoryWrite[]>;

function loadStore(): PendingStore {
    if (typeof window === "undefined") return {};
    try {
        const raw = kvGet(KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as unknown;
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as PendingStore : {};
    } catch {
        return {};
    }
}

function saveStore(store: PendingStore): void {
    if (typeof window === "undefined") return;
    kvSet(KEY, JSON.stringify(store));
}

export function loadPendingMemoryWrites(sessionId: string): PendingMemoryWrite[] {
    if (!sessionId) return [];
    const list = loadStore()[sessionId];
    if (!Array.isArray(list)) return [];
    return list.filter(item => item && typeof item.id === "string" && typeof item.content === "string" && item.content.trim());
}

export function addPendingMemoryWrite(request: MemoryWriteRequest): PendingMemoryWrite {
    const store = loadStore();
    const sessionId = request.sessionId;
    const list = Array.isArray(store[sessionId]) ? store[sessionId] : [];
    // 同一会话里内容完全相同的待确认申请不重复添加。
    const normalized = request.content.trim();
    const existing = list.find(item => item.content.trim() === normalized && item.characterId === request.characterId);
    if (existing) return existing;
    const pending: PendingMemoryWrite = {
        ...request,
        id: `mem_pending_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        createdAt: new Date().toISOString(),
    };
    store[sessionId] = [...list, pending].slice(-20);
    saveStore(store);
    return pending;
}

export function removePendingMemoryWrite(sessionId: string, id?: string): void {
    if (!sessionId) return;
    const store = loadStore();
    const list = Array.isArray(store[sessionId]) ? store[sessionId] : [];
    if (!list.length) return;
    const next = id ? list.filter(item => item.id !== id) : [];
    if (next.length) store[sessionId] = next;
    else delete store[sessionId];
    saveStore(store);
}
