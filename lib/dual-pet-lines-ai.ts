"use client";

/**
 * Lets the bound character write its own pet lines.
 *
 * The request goes to the API and preset that character is bound to for chat,
 * carries its persona and the tone of its recent private chat, so the lines
 * sound like the character rather than like a generic assistant. Only loaded
 * when the user asks for it: it pulls in the chat engine.
 */

import { sendLLMRequest } from "@/lib/chat-engine";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatMessages } from "@/lib/chat-storage";
import { loadApiConfigs, loadBindingConfig, loadPresets, resolveBinding } from "@/lib/settings-storage";
import { PET_LINE_GROUPS, normalizePetLineList, type PetLineCategory } from "@/lib/dual-pet-lines";
import { readPetMoodRecord } from "@/lib/dual-pet-mood";
import { petUserName, resolvePetChatSession } from "@/lib/dual-pet-chat-log";

/** Lines the character wrote, by trigger; triggers it left out are missing. */
export type GeneratedPetLines = Partial<Record<PetLineCategory, string[]>>;

/** Lines asked of the character per trigger. The neutral tap is what a user
 *  hears most, so it gets more. A few extra are kept if the character writes them. */
const LINES_PER_TRIGGER = 6;
const NEUTRAL_TAP_LINES = 10;
export function linesPerTrigger(category: string): number {
    return category === "tap.neutral" ? NEUTRAL_TAP_LINES : LINES_PER_TRIGGER;
}
const KNOWN_TRIGGERS = new Set<string>(PET_LINE_GROUPS.map(group => group.key));

/** Strips list markers and quotes a model likes to add around each line. */
function cleanLine(value: unknown): string {
    return String(value ?? "")
        .trim()
        .replace(/^[（(](.+)[)）]$/u, "$1")
        .replace(/^[\s\d①-⑳㈠-㈩一二三四五六七八九十、.．)）:：\-*/•]+/u, "")
        .replace(/[「」『』“”"']/g, "")
        .trim();
}

function readList(value: unknown): string[] {
    if (Array.isArray(value)) return value.map(cleanLine);
    if (typeof value === "string") return value.split(/\r?\n|[｜|／]|\s\/\s/).map(cleanLine);
    return [];
}

/** Lines in a grouped-list answer that label something other than a trigger. */
const NON_TRIGGER_LABEL = /^\s*[-*]?\s*(其他|其它|备注|说明|注意|要求|示例|格式)\s*[：:]/;

/** Complete `"trigger": ["…", "…"]` pairs from an answer whose JSON was cut off
 *  part-way: a whole library is long to write and can run into the model's
 *  output limit. A line the model was still writing is left out. */
function salvageJsonLists(text: string): GeneratedPetLines {
    const result: GeneratedPetLines = {};
    for (const match of text.matchAll(/"([a-z]+(?:\.[a-z]+)?)"\s*:\s*\[([^\]]*)\]/g)) {
        if (!KNOWN_TRIGGERS.has(match[1])) continue;
        const list = normalizePetLineList([...match[2].matchAll(/"([^"\n]*)"/g)].map(item => cleanLine(item[1])));
        if (list.length) result[match[1] as PetLineCategory] = list.slice(0, linesPerTrigger(match[1]) + 3);
    }
    return result;
}

/**
 * Reads the character's answer. The strict JSON object is what was asked for;
 * a plain list grouped by trigger ("tap.happy：… / …") is accepted too, so one
 * stray sentence from the model does not throw the whole result away.
 */
export function parseGeneratedPetLines(raw: string): GeneratedPetLines {
    const result: GeneratedPetLines = {};
    const text = raw.trim();
    const start = text.indexOf("{");
    const end = text.lastIndexOf("}");
    if (start >= 0 && end > start) {
        try {
            const parsed = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
            for (const [key, value] of Object.entries(parsed)) {
                const list = normalizePetLineList(readList(value));
                if (KNOWN_TRIGGERS.has(key) && list.length) result[key as PetLineCategory] = list.slice(0, linesPerTrigger(key) + 3);
            }
        } catch {
            /* not JSON: fall through to the grouped-list reading */
        }
    }
    if (Object.keys(result).length) return result;
    const salvaged = salvageJsonLists(start >= 0 ? text.slice(start) : text);
    for (const [key, value] of Object.entries(salvaged)) result[key as PetLineCategory] = value;
    if (Object.keys(result).length) return result;
    let current: PetLineCategory | null = null;
    for (const rawLine of text.split(/\r?\n/)) {
        const match = rawLine.match(/^\s*[-*]?\s*([a-z]+(?:\.[a-z]+)?)\s*[：:）)\]]\s*(.*)$/);
        if (match && KNOWN_TRIGGERS.has(match[1])) {
            current = match[1] as PetLineCategory;
            result[current] = [];
            const first = normalizePetLineList(readList(match[2]));
            if (first.length) result[current] = first;
            continue;
        }
        if (!current || NON_TRIGGER_LABEL.test(rawLine)) continue;
        const line = cleanLine(rawLine.replace(/^[-*•]\s*/, ""));
        if (line) result[current] = normalizePetLineList([...(result[current] ?? []), line]);
    }
    for (const [key, value] of Object.entries(result)) {
        const kept = normalizePetLineList(value).slice(0, linesPerTrigger(key) + 3);
        if (kept.length) result[key as PetLineCategory] = kept;
        else delete result[key as PetLineCategory];
    }
    return result;
}

function buildTask(userName: string, mood: number, hint: string): string {
    const triggers = PET_LINE_GROUPS.map(group => `- ${group.key}（${group.hint}），写 ${linesPerTrigger(group.key)} 句`).join("\n");
    return [
        `${userName}的手机桌面上有一个你的小人化身，${userName}自己也有一个。TA 戳你、亲你、抱你、敲你，或者很久没人理你的时候，你的小人会冒出一句话的气泡。请用你自己的口吻，为下面每一种情况写台词，每种情况写几句在该情况后面标着。`,
        "",
        "要求：",
        "- 每句不超过 16 个字，口语化，就是你平时说话的样子，符合你的人设和说话习惯；",
        "- 只写说出口的那句话：不要动作描写，不要引号、括号、颜文字，也不要「用户」这类占位词；要称呼对方就直接写TA的名字；",
        "- 同一种情况的几句要各有不同，不要只是换个语气词；",
        `- 你现在的心情值是 ${mood}（0-100，越高越好），可以体现在语气里；`,
        hint.trim() ? `- ${hint.trim()}` : "",
        "",
        "情况：",
        triggers,
        "",
        "只输出一个 JSON 对象：键是上面括号前的英文标识，值是台词组成的数组。不要输出任何别的文字。",
    ].filter(Boolean).join("\n");
}

/** Has the bound character write a line for every trigger of the library. */
export async function generatePetLinesWithCharacter(options: {
    characterId: string;
    /** Extra requirements in the user's own words, appended to the task. */
    hint?: string;
    signal?: AbortSignal;
}): Promise<{ characterName: string; modelName: string; lines: GeneratedPetLines }> {
    const character = loadCharacters().find(item => item.id === options.characterId);
    if (!character) throw new Error("请先在「心情值」里绑定一个角色");
    // The character's own chat binding: same model, same preset settings.
    const slot = resolveBinding(loadBindingConfig(), character.id, "chat");
    const config = loadApiConfigs().find(item => item.id === slot.apiConfigId);
    if (!config) throw new Error(`请先给${character.name}绑定聊天 API`);
    const presets = loadPresets();
    const preset = (slot.presetId ? presets.find(item => item.id === slot.presetId) : null)
        ?? presets.find(item => item.builtIn)
        ?? null;
    const userName = petUserName(character.id);
    const session = resolvePetChatSession(character.id);
    const recent = (session ? loadChatMessages(session.id, 40) : [])
        .filter(message => !message.isRetracted && (message.role === "user" || message.role === "assistant"))
        .slice(-16)
        .map(message => ({
            role: message.role === "user" ? "user" as const : "assistant" as const,
            content: String(message.content ?? "").trim().slice(0, 200),
        }))
        .filter(message => message.content);
    const mood = readPetMoodRecord(character.id)?.value ?? 50;
    const messages: Parameters<typeof sendLLMRequest>[2] = [
        {
            role: "system",
            content: [
                `你是${character.name}。`,
                "",
                "【角色人设】",
                character.persona?.trim() || "未填写",
                character.personality?.trim() ? `\n【性格】\n${character.personality.trim()}` : "",
            ].join("\n"),
        },
        ...recent,
        { role: "user", content: buildTask(userName, mood, options.hint ?? "") },
    ];
    const raw = await sendLLMRequest(
        config,
        preset,
        messages,
        [],
        { characterName: character.name, userName },
        { skipOutputRegex: true, appId: "dual-pet-lines", debugSessionId: session?.id, signal: options.signal },
    );
    return { characterName: character.name, modelName: config.defaultModel || config.name || "", lines: parseGeneratedPetLines(raw) };
}
