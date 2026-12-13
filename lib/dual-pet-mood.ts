"use client";

import { kvGet, kvSet } from "@/lib/kv-db";
import { findChatSessionById, getActiveChatSessionId, isChatStorageHydrated, loadChatSessions, resolveSessionCharacterId } from "@/lib/chat-storage";

export type PetMood = "neutral" | "happy" | "sad" | "angry" | "shy" | "tired" | "hurt";
/** Resting expressions, from the mood value alone. */
export type MoodBand = "happy" | "neutral" | "tired" | "sad" | "angry";
export type MoodRecord = { value: number; updatedAt: number; band: MoodBand };

const KEY = "ai_phone_dual_pet_mood_v1";
const LAST_SESSION_KEY = "ai_phone_dual_pet_last_private_session_v1";
export const MOOD_START = 50;
/** Idle time alone never drains a character below this; only the AI or a conflict can. */
const IDLE_FLOOR = 5;
const BAND_ORDER: Record<MoodBand, number> = { happy: 4, neutral: 3, tired: 2, sad: 1, angry: 0 };

/** Total mood lost once this many minutes pass without a chat turn or pet interaction. */
export const MOOD_IDLE_DECAY: readonly (readonly [number, number])[] = [
  [30, 3], [60, 5], [120, 8], [240, 12], [480, 18], [1440, 25], [2880, 32], [4320, 38],
];

const clamp = (n: number) => Math.max(0, Math.min(100, n));
export function idleMoodLoss(elapsedMs: number): number {
  const minutes = Math.max(0, elapsedMs) / 60000;
  let loss = 0;
  for (const [after, amount] of MOOD_IDLE_DECAY) if (minutes >= after) loss = amount;
  return loss;
}
export function moodBand(value: number): MoodBand {
  if (value >= 70) return "happy";
  if (value >= 45) return "neutral";
  if (value >= 30) return "tired";
  if (value >= 15) return "sad";
  return "angry";
}

type MoodStore = Record<string, MoodRecord>;
function isRecord(value: unknown): value is MoodRecord {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return Number.isFinite(Number(record.value)) && Number.isFinite(Number(record.updatedAt));
}
function readStore(): MoodStore {
  try {
    const parsed = JSON.parse(kvGet(KEY) || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as MoodStore : {};
  } catch { return {}; }
}
function saveRecord(store: MoodStore, characterId: string, record: MoodRecord): MoodRecord {
  store[characterId] = record;
  kvSet(KEY, JSON.stringify(store));
  return record;
}
/** The band whose line library speaks when the mood enters it: tired, sad or
 *  angry when the mood drops, neutral or happy when it rises into them. */
export function moodAnnouncement(previous: MoodBand, band: MoodBand): MoodBand | null {
  if (band === previous) return null;
  if (BAND_ORDER[band] < BAND_ORDER[previous]) return band === "tired" || band === "sad" || band === "angry" ? band : null;
  return band;
}

/** Applies the idle time that passed since the last interaction and stores the
 *  result, so the same minutes are never counted twice. `crossedInto` is set only
 *  on the moment the mood enters another band that has lines of its own. */
export function settlePetMood(characterId: string, now = Date.now()): { record: MoodRecord; crossedInto: MoodBand | null } {
  const store = readStore();
  const saved = store[characterId];
  const previous: MoodRecord = isRecord(saved) ? saved : { value: MOOD_START, updatedAt: now, band: moodBand(MOOD_START) };
  const value = Math.max(IDLE_FLOOR, clamp(previous.value - idleMoodLoss(now - previous.updatedAt)));
  const band = moodBand(value);
  const record = value === previous.value && previous.band === band ? previous : saveRecord(store, characterId, { value, updatedAt: now, band });
  return { record, crossedInto: moodAnnouncement(previous.band, band) };
}

/** The mood exactly as it was last saved, without charging the idle time since. */
export function readPetMoodRecord(characterId: string): MoodRecord | null {
  const saved = readStore()[characterId];
  if (!isRecord(saved)) return null;
  const value = clamp(Number(saved.value));
  return { value, updatedAt: Number(saved.updatedAt), band: moodBand(value) };
}

/** A chat turn counts as attention: it restarts the idle clock without changing the value. */
export function touchPetMood(characterId: string, now = Date.now()): { record: MoodRecord; crossedInto: MoodBand | null } {
  const settled = settlePetMood(characterId, now).record;
  const record = saveRecord(readStore(), characterId, { ...settled, updatedAt: now });
  return { record, crossedInto: null };
}

/** A pet interaction (kiss, hug, bonk...) moves the mood by a few points and restarts the idle clock. */
export function shiftPetMood(characterId: string, delta: number, now = Date.now()): MoodRecord {
  const settled = settlePetMood(characterId, now).record;
  const value = clamp(settled.value + delta);
  return saveRecord(readStore(), characterId, { value, updatedAt: now, band: moodBand(value) });
}

/** The character's own state value from its latest chat reply wins outright. */
export function setPetMoodFromChat(characterId: string, value: number, now = Date.now()): { record: MoodRecord; crossedInto: MoodBand | null } {
  const settled = settlePetMood(characterId, now).record;
  const next = clamp(Math.round(Number(value)));
  const record = saveRecord(readStore(), characterId, { value: next, updatedAt: now, band: moodBand(next) });
  return { record, crossedInto: moodAnnouncement(settled.band, record.band) };
}

/** One-time import of the old global affection number for the unbound pet. */
export function seedPetMood(characterId: string, value: number, now = Date.now()): void {
  const store = readStore();
  if (isRecord(store[characterId])) return;
  const seeded = clamp(Math.round(Number(value)));
  saveRecord(store, characterId, { value: seeded, updatedAt: now, band: moodBand(seeded) });
}

/** Notes which private chat was used last; the pet that follows the chat reads it. */
export function rememberPetChatSession(sessionId: string): void {
  if (typeof window !== "undefined" && sessionId) kvSet(LAST_SESSION_KEY, sessionId);
}

/** The character the role pet stands for: the open private chat first, then the
 *  explicitly bound character, then whoever was chatted with most recently. */
export function resolvePetCharacterId(boundId: string): string {
  if (typeof window === "undefined" || !isChatStorageHydrated()) return boundId || "";
  try {
    const activeId = getActiveChatSessionId();
    const active = activeId ? findChatSessionById(activeId) : null;
    if (active && !active.isGroup) return resolveSessionCharacterId(active) || boundId || "";
    if (boundId) return boundId;
    const lastId = kvGet(LAST_SESSION_KEY);
    const last = lastId ? findChatSessionById(lastId) : null;
    if (last && !last.isGroup) return resolveSessionCharacterId(last) || "";
    const recent = loadChatSessions()
      .filter(session => !session.isGroup)
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0];
    return recent ? resolveSessionCharacterId(recent) || "" : "";
  } catch { return boundId || ""; }
}
