// lib/music-studio-performances.ts
// 留档 TA 弹过的独奏：只存音符、标题和角色，不存音频。
// 导出音频（WAV）或 MIDI 时用工程里的渲染器现场生成，所以留档体积很小。

import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import type { StudioNoteEvent } from "./music-studio-engine";
import type { PerformanceInstrument } from "./music-studio-ai";

export type StudioPerformance = {
    id: string;
    title: string;
    bpm: number;
    instrument: PerformanceInstrument;
    events: StudioNoteEvent[];
    characterId: string;
    characterName: string;
    createdAt: number;
};

const ARCHIVE_KEY = "music-studio-performances-v1";
/** 只留最近这些首，避免本机存储无限长。 */
const MAX_ARCHIVE = 40;
registerKvMigration(ARCHIVE_KEY);

function isNoteEvent(value: unknown): value is StudioNoteEvent {
    if (!value || typeof value !== "object") return false;
    const event = value as Record<string, unknown>;
    return Number.isInteger(event.pitch)
        && Number(event.pitch) >= 0
        && Number(event.pitch) <= 127
        && Number.isFinite(Number(event.startBeat))
        && Number(event.startBeat) >= 0
        && Number.isFinite(Number(event.durationBeats))
        && Number(event.durationBeats) > 0
        && Number.isFinite(Number(event.velocity));
}

function sanitizePerformance(value: unknown): StudioPerformance | null {
    if (!value || typeof value !== "object") return null;
    const item = value as Record<string, unknown>;
    const events = Array.isArray(item.events) ? item.events.filter(isNoteEvent) : [];
    if (!events.length) return null;
    const bpm = Number(item.bpm);
    return {
        id: typeof item.id === "string" && item.id ? item.id : `perf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        title: typeof item.title === "string" && item.title.trim() ? item.title.trim().slice(0, 40) : "TA 的即兴曲",
        bpm: Number.isFinite(bpm) && bpm >= 50 && bpm <= 180 ? Math.round(bpm) : 90,
        instrument: (typeof item.instrument === "string" ? item.instrument : "piano") as PerformanceInstrument,
        events,
        characterId: typeof item.characterId === "string" ? item.characterId : "",
        characterName: typeof item.characterName === "string" ? item.characterName : "TA",
        createdAt: Number.isFinite(Number(item.createdAt)) ? Number(item.createdAt) : Date.now(),
    };
}

export function loadStudioPerformances(): StudioPerformance[] {
    try {
        const raw: unknown = JSON.parse(kvGet(ARCHIVE_KEY) || "[]");
        if (!Array.isArray(raw)) return [];
        return raw
            .map(sanitizePerformance)
            .filter((item): item is StudioPerformance => Boolean(item))
            .sort((a, b) => b.createdAt - a.createdAt);
    } catch {
        return [];
    }
}

function persist(performances: StudioPerformance[]): void {
    kvSet(ARCHIVE_KEY, JSON.stringify(performances.slice(0, MAX_ARCHIVE)));
}

/** 把一段刚弹过的独奏写进留档；同样的曲子（标题、乐器、音符数都相同）不重复存。 */
export function saveStudioPerformance(input: Omit<StudioPerformance, "id" | "createdAt">): StudioPerformance {
    const performances = loadStudioPerformances();
    const duplicate = performances.find((item) => item.title === input.title
        && item.instrument === input.instrument
        && item.characterId === input.characterId
        && item.events.length === input.events.length);
    if (duplicate) return duplicate;
    const performance: StudioPerformance = {
        ...input,
        id: `perf-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
    };
    persist([performance, ...performances]);
    return performance;
}

export function removeStudioPerformance(id: string): StudioPerformance[] {
    const next = loadStudioPerformances().filter((item) => item.id !== id);
    persist(next);
    return next;
}
