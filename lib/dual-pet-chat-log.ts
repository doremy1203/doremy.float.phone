"use client";

/**
 * What the desktop pets share with the phone: where the mood value comes from,
 * how pet interactions are written into the character's chat, and how a
 * character's tool call reaches the running pet.
 */

import {
    findChatSessionById,
    getActiveChatSessionId,
    isChatStorageHydrated,
    loadChatMessages,
    loadChatSessions,
    pushChatMessage,
    resolveSessionCharacterId,
    updateChatMessage,
    type ChatMessage,
    type ChatSession,
    type StateValue,
} from "@/lib/chat-storage";
import { loadCharacters } from "@/lib/character-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import { MOOD_START, readPetMoodRecord } from "@/lib/dual-pet-mood";

/** Status-bar fields that become the mood value, in the order they are tried. */
export function petMoodFieldNames(moodStateNames: string): string[] {
    return moodStateNames.split(/[,，]/).map(name => name.trim()).filter(Boolean);
}

function pickStateValue(values: unknown, names: string[]): number | null {
    if (!Array.isArray(values) || !names.length) return null;
    for (const name of names) {
        const hit = (values as StateValue[]).find(item => String(item?.name).trim() === name);
        const number = Number(hit?.value);
        if (hit !== undefined && Number.isFinite(number)) return Math.max(0, Math.min(100, number));
    }
    return null;
}

type MoodSource = Pick<ChatMessage, "role" | "freshStateValues" | "stateValues" | "responseBatchId">;

/**
 * The mood value the character's AI wrote in one reply, or null if it left the
 * field out.
 *
 * Only what the AI wrote in that very reply counts. The first message of a reply
 * carries exactly that (`freshStateValues`). Every message also has a merged
 * snapshot (`stateValues`) that repeats fields last written by older replies, so
 * it is read only for replies saved before "written this turn" was recorded;
 * those have neither a batch nor a fresh list.
 *
 * `head` is the first message of the same reply, for any later part of it.
 */
export function replyMoodValue(message: MoodSource, names: string[], head?: MoodSource): number | null {
    if (message.role !== "assistant") return null;
    const source = Array.isArray(message.freshStateValues) ? message.freshStateValues
        : message.responseBatchId ? head?.freshStateValues
        : message.stateValues;
    return pickStateValue(source, names);
}

/** The first message of the reply a message belongs to, or the message itself. */
function headOfReply(message: ChatMessage, messages: ChatMessage[]): ChatMessage | undefined {
    if (!message.responseBatchId) return message;
    return messages.find(item => item.responseBatchId === message.responseBatchId && Array.isArray(item.freshStateValues));
}

/** Whether this message is the one that decides its reply: either it carries the
 *  values written this turn, or it is a single-message reply. */
export function isReplyHead(message: MoodSource): boolean {
    return Array.isArray(message.freshStateValues) || !message.responseBatchId;
}

/**
 * The mood value in the character's newest private-chat reply and that reply's
 * time, or null when the reply did not carry the field. The pet reads this when
 * it starts, to catch up on replies that arrived while nothing was listening.
 */
export function latestReplyMood(characterId: string, names: string[]): { value: number; updatedAt: number } | null {
    const session = resolvePetChatSession(characterId);
    if (!session || !names.length) return null;
    const messages = loadChatMessages(session.id, 120);
    const newest = [...messages].reverse().find(message => message.role === "assistant" && !message.isRetracted);
    if (!newest) return null;
    // A reply whose first message lies outside the loaded window cannot be judged.
    if (newest.responseBatchId && !headOfReply(newest, messages)) return null;
    const value = replyMoodValue(newest, names, headOfReply(newest, messages));
    return value === null ? null : { value, updatedAt: Date.parse(newest.createdAt) || 0 };
}

/** The private chat the pet shares with a character: the open one if it is this
 *  character's, otherwise the most recently used one. */
export function resolvePetChatSession(characterId: string): ChatSession | null {
    if (!characterId || typeof window === "undefined" || !isChatStorageHydrated()) return null;
    try {
        const activeId = getActiveChatSessionId();
        const active = activeId ? findChatSessionById(activeId) : null;
        if (active && !active.isGroup && resolveSessionCharacterId(active) === characterId) return active;
        return loadChatSessions()
            .filter(session => !session.isGroup && resolveSessionCharacterId(session) === characterId)
            .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))[0] ?? null;
    } catch {
        return null;
    }
}

/** What the character calls the user by. */
export function petUserName(characterId: string): string {
    return resolveUserIdentity(characterId, "chat")?.name || "用户";
}

/** Everything the pet can write into the chat: user actions on the pets, plus
 *  the two things the role pet does on its own. */
export type PetRecordEvent =
    /** The user's actions on the pets. */
    | "tap" | "kiss" | "hug" | "hand" | "bonk" | "separate" | "makeup" | "decline" | "angry" | "comfort"
    /** The role pet starting something itself, on its own or through a character tool. */
    | "auto.kiss" | "auto.hug" | "auto.hand" | "auto.release";

const quoted = (replies: string[]) => replies.slice(0, 3).map(reply => `「${reply}」`).join("");
/** A line that already ends in 。？！ or … is not given a second stop. */
const stop = (text: string) => (/[。！？!?…～~]$/.test(text) ? "" : "。");

/** The sentence shown in the chat. `replies` are the lines the role pet said. */
export function petRecordText(event: PetRecordEvent, count: number, replies: string[], userName: string): string {
    const first = replies[0] ?? "";
    switch (event) {
        case "tap": return !first ? `${userName}在桌面戳了戳你。`
            : count > 1 ? `${userName}在桌面连着戳了你 ${count} 下，你的回复是：${quoted(replies)}${stop(replies[replies.length - 1] ?? "")}`
            : `${userName}在桌面戳了戳你，你的回复是：${first}${stop(first)}`;
        case "kiss": return `${userName}在桌面${count > 1 ? `连着亲了你 ${count} 口` : "亲了你一口"}。`;
        case "hug": return `${userName}在桌面${count > 1 ? `连着抱了你 ${count} 下` : "抱了抱你"}。`;
        case "hand": return `${userName}在桌面牵起了你的手。`;
        case "bonk": return `${userName}在桌面${count > 1 ? `连着敲了你 ${count} 下` : "用小锤子敲了你的头"}。`;
        case "separate": return `${userName}在桌面把牵着的手抽走了。`;
        case "makeup": return `${userName}在桌面接受了你的和好。`;
        case "decline": return `${userName}在桌面说「再等等」，还没消气。`;
        case "angry": return first ? `${userName}在桌面冲你板起了脸，你道歉道：「${first}」` : `${userName}在桌面冲你板起了脸，你低头道了歉。`;
        case "comfort": return first ? `${userName}在桌面露出难过的样子，你安慰道：「${first}」` : `${userName}在桌面露出难过的样子，你安慰了 TA。`;
        case "auto.hug": return count > 1 ? `你刚刚连着抱了${userName} ${count} 下。` : `你刚刚主动抱了抱${userName}。`;
        case "auto.kiss": return count > 1 ? `你刚刚连着亲了${userName} ${count} 口。` : `你刚刚主动亲了亲${userName}。`;
        case "auto.hand": return `你刚刚主动牵起了${userName}的手。`;
        case "auto.release": return `你刚刚主动松开了${userName}的手。`;
    }
}

function eventClock(iso: string): string {
    const date = new Date(iso);
    const pad = (value: number) => String(value).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

/** Repeats of one action this close together join the entry written before them. */
const MERGE_WINDOW_MS = 6000;
/** Ceiling per chat per window, so a tapping spree cannot flood the character's memory. */
const RATE_WINDOW_MS = 300_000;
const RATE_LIMIT = 30;

type LastEntry = { sessionId: string; messageId: string; event: PetRecordEvent; at: number; count: number; replies: string[] };
let lastEntry: LastEntry | null = null;
let rate = { sessionId: "", windowStart: 0, count: 0 };

function entryContent(event: PetRecordEvent, count: number, replies: string[], context: { userName: string; characterName: string; time: string; mood?: number }): string {
    const sentence = petRecordText(event, count, replies, context.userName);
    const moodNote = typeof context.mood === "number" ? `你当时的心情值是 ${context.mood}。` : "";
    return [
        sentence,
        `<hidden-system>时间：${context.time}；${sentence}这是手机桌面「双人桌宠」上的互动：${context.userName}的小人和你（${context.characterName}）的小人做的动作，不是聊天消息，不需要回复；它说明${context.userName}此刻对你的态度，之后的聊天可以自然记得。${moodNote}</hidden-system>`,
    ].join("\n");
}

/**
 * Writes one pet interaction into the character's private chat as a system entry:
 * a short visible line, plus a hidden part the character reads as a recent event.
 * Doing the same thing again within a few seconds updates the previous entry
 * instead of adding one, and a chat receives at most RATE_LIMIT entries per window.
 */
export function recordPetInteraction(input: { characterId: string; event: PetRecordEvent; reply?: string; mood?: number }): void {
    if (typeof window === "undefined" || !isChatStorageHydrated()) return;
    const session = resolvePetChatSession(input.characterId);
    if (!session) return;
    const now = Date.now();
    if (rate.sessionId !== session.id || now - rate.windowStart > RATE_WINDOW_MS) rate = { sessionId: session.id, windowStart: now, count: 0 };
    const context = {
        userName: petUserName(input.characterId),
        characterName: loadCharacters().find(character => character.id === input.characterId)?.name || "TA",
        time: eventClock(new Date().toISOString()),
        mood: input.mood,
    };
    const previous = lastEntry;
    if (previous && previous.sessionId === session.id && previous.event === input.event && now - previous.at < MERGE_WINDOW_MS) {
        const count = previous.count + 1;
        const replies = input.reply && !previous.replies.includes(input.reply) ? [...previous.replies, input.reply] : previous.replies;
        updateChatMessage(previous.messageId, { content: entryContent(input.event, count, replies, context), mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true, petEvent: { event: input.event, count } } });
        lastEntry = { ...previous, count, replies };
        window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
        return;
    }
    if (rate.count >= RATE_LIMIT) return;
    const replies = input.reply ? [input.reply] : [];
    const message = pushChatMessage({
        sessionId: session.id,
        role: "system",
        origin: "chat",
        mediaType: "system_instruction",
        mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true, petEvent: { event: input.event, count: 1 } },
        content: entryContent(input.event, 1, replies, context),
    });
    rate.count += 1;
    lastEntry = { sessionId: session.id, messageId: message.id, event: input.event, at: now, count: 1, replies };
    // An open chat room does not watch pushes themselves (its own sends update it
    // directly); like other outside inserts, this one announces itself.
    window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId: session.id } }));
}

/* ── Character tool → pet ─────────────────────────────────────────────────── */

/** What a character may ask the pets to do through the 桌宠互动 tools. */
export type PetToolAction = "status" | "kiss" | "hug" | "hand" | "release";
export type PetToolRequest = {
    action: PetToolAction;
    /** The character the caller speaks for; the pet only obeys its own character. */
    characterId: string;
    /** What the role pet says while doing it; empty picks a line from the library. */
    line?: string;
    /** 连击次数（1-20，默认 1）：kiss / hug 连续做 count 次。 */
    count?: number;
};
export type PetToolStatus = {
    enabled: boolean;
    /** The character the role pet currently stands for. */
    characterId: string;
    phase: string;
    moodValue: number;
    moodBand: string;
    holdingHands: boolean;
};
export type PetToolResult =
    | { ok: true; status: PetToolStatus; said?: string; count?: number }
    | { ok: false; reason: string; status: PetToolStatus };

export const PET_TOOL_ACTION_EVENT = "floatphone-dual-pet-tool-action";
export type PetToolListener = (request: PetToolRequest, reply: (result: PetToolResult) => void) => void;

/**
 * Asks the running pet to do something for a character and waits for its answer.
 * The page handles the request synchronously; when no pet is on screen the
 * request simply fails, and the caller reports why.
 */
export function requestPetToolAction(request: PetToolRequest): PetToolResult {
    if (typeof window === "undefined") return { ok: false, reason: "桌宠没有开启", status: petStatusWithoutPage(request.characterId) };
    let result: PetToolResult | null = null;
    window.dispatchEvent(new CustomEvent(PET_TOOL_ACTION_EVENT, {
        detail: { request, reply: (value: PetToolResult) => { result = value; } },
    }));
    return result ?? { ok: false, reason: "双人桌宠没有开启", status: petStatusWithoutPage(request.characterId) };
}

/** What the tools answer when no pet is on screen to ask. */
function petStatusWithoutPage(characterId: string): PetToolStatus {
    const record = readPetMoodRecord(characterId);
    return {
        enabled: false,
        characterId,
        phase: "idle",
        moodValue: record?.value ?? MOOD_START,
        moodBand: record?.band ?? "neutral",
        holdingHands: false,
    };
}

export function subscribePetToolActions(listener: PetToolListener): () => void {
    if (typeof window === "undefined") return () => {};
    const handler = (event: Event) => {
        const detail = (event as CustomEvent<{ request?: PetToolRequest; reply?: (result: PetToolResult) => void }>).detail;
        if (!detail?.request || !detail.reply) return;
        listener(detail.request, detail.reply);
    };
    window.addEventListener(PET_TOOL_ACTION_EVENT, handler);
    return () => window.removeEventListener(PET_TOOL_ACTION_EVENT, handler);
}
