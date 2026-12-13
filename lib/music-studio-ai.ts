// lib/music-studio-ai.ts
// 让角色（复用它绑定的文本模型）做两件事：
//   · 写歌：产出标题、带段落标记的歌词和一段曲风描述，之后交给歌声服务演唱；
//   · 弹奏：产出一段单乐器独奏的音符，由 App 里的乐器现场弹出来。
// 模型只负责创作意图。它输出的音符会在这里自动修正，不因为格式小错让用户重来。

import { simpleLLMCall } from "./api-helpers";
import type { Character } from "./character-types";
import { normalizeLyricSectionTags } from "./music-studio-haimian-lyrics";
import type { StudioInstrument, StudioNoteEvent } from "./music-studio-engine";
import { loadApiConfigs, loadBindingConfig, resolveBinding } from "./settings-storage";

function extractJson(text: string): unknown {
    const cleaned = text.trim().replace(/^\uFEFF/, "");
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    const candidate = fenced?.[1] ?? cleaned;
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("角色没有返回有效的内容，请再试一次。");
    try { return JSON.parse(candidate.slice(start, end + 1)); }
    catch { throw new Error("角色返回的内容不完整，请再试一次。"); }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/**
 * 优先用角色在「音乐」里指定的模型，其次音乐绑定、聊天绑定、全局默认。
 * `preferredConfigId` 来自工作室的「写曲子模型」选择：会长时间思考的模型容易把额度花在推理上，
 * 一个谱子都写不出来，所以允许单独给写曲子换一个模型。
 */
function resolveMusicApi(characterId: string, preferredConfigId?: string) {
    const configs = loadApiConfigs();
    const bindings = loadBindingConfig();
    const musicBinding = resolveBinding(bindings, characterId, "music");
    const chatBinding = resolveBinding(bindings, characterId, "chat");
    const picked = preferredConfigId ? configs.find((item) => item.id === preferredConfigId && item.apiKey && item.defaultModel) : undefined;
    const preferredId = picked?.id || musicBinding.apiConfigId || chatBinding.apiConfigId || bindings.globalDefaults.apiConfigId;
    const config = picked ?? configs.find((item) => item.id === preferredId) ?? configs[0];
    if (!config?.apiKey || !config.defaultModel) {
        throw new Error("还没有可用的文本模型配置。请先在设置中配置 API，并给角色绑定聊天模型。");
    }
    return config;
}

function readText(value: unknown, max: number): string {
    return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export type CharacterSong = { title: string; lyrics: string; style: string };

/** 让角色写一首原创歌：标题、歌词、曲风描述。 */
export async function writeCharacterSong(input: {
    character: Character;
    prompt: string;
    existingLyrics?: string;
    /** 指定写歌用的 API 配置；不填就按音乐/聊天绑定。 */
    apiConfigId?: string;
    signal?: AbortSignal;
}): Promise<CharacterSong> {
    const { character } = input;
    const config = resolveMusicApi(character.id, input.apiConfigId);
    const system = [
        "你是角色本人，也是一位很会写歌的人。请根据角色的人设、性格和用户给的灵感，写一首原创歌曲。",
        "只输出一个 JSON 对象，不要 Markdown，不要解释。格式：",
        "{\"title\":\"歌名\",\"lyrics\":\"歌词\",\"style\":\"曲风描述\"}",
        "歌词要求：",
        "- 每段开头单独一行写段落标记，只能用这六个，全小写英文方括号：[intro] [verse] [pre-chorus] [chorus] [bridge] [outro]。",
        "- 结构完整：主歌、副歌都要有，副歌至少出现两次（可以重复同一句）。每行一句，口语自然、能唱出来，不写长句。",
        "- 不写作词作曲等制作信息，不写时间戳，标记里不要出现其他词。",
        "style 要求：一段 50 词以内的英文，说明曲风、伴奏乐器、速度和情绪，供音乐生成模型使用；不要出现人名。",
    ].join("\n");
    const user = [
        `角色：${character.name}`,
        `性格：${character.personality || "请从人设中体现"}`,
        `人设与经历：${(character.persona || "未提供").slice(0, 7000)}`,
        `灵感：${input.prompt.trim() || "由你决定，写一首你现在最想唱给用户听的歌。"}`,
        input.existingLyrics?.trim() ? `已有歌词（可以润色补全，尽量保留原意）：\n${input.existingLyrics.trim()}` : "请自己写完整的歌词。",
    ].join("\n\n");
    const result = await simpleLLMCall(config, [
        { role: "system", content: system },
        { role: "user", content: user },
    ], { temperature: 0.85, max_tokens: 3000, signal: input.signal, label: character.name });
    if (!result.content) throw new Error(result.error || "角色没有写出歌词，请再试一次。");
    const parsed = extractJson(result.content);
    if (!isRecord(parsed)) throw new Error("角色返回的内容格式不对，请再试一次。");
    const lyrics = normalizeLyricSectionTags(readText(parsed.lyrics, 6000));
    if (!lyrics) throw new Error("角色没有写出歌词，请再试一次。");
    return { title: readText(parsed.title, 40) || "未命名", lyrics, style: readText(parsed.style, 600) };
}

type InstrumentRange = {
    name: string;
    low: number;
    high: number;
    guidance: string;
    /** 这件乐器自己的编曲写法，直接写进提示词，避免所有乐器都写成同一条旋律。 */
    style: string;
    /** 给模型的该乐器记谱示例（紧凑记谱，每行一小节）。 */
    example: string[];
};

/**
 * TA 能弹的乐器，以及各自的音域和写法提示。鼓不交给模型写。
 * guidance 里的音域都收在四个八度内，这样 TA 的琴键条能一次亮完所有音；low / high 只是兜底修正用的硬边界。
 */
const INSTRUMENT_RANGES: Record<Exclude<StudioInstrument, "drums">, InstrumentRange> = {
    piano: {
        name: "钢琴",
        low: 36,
        high: 88,
        guidance: "主旋律用右手（音高 60–84），左手弹分解和弦或琶音伴奏（音高 48–59）；两只手都写进 notes，同时响的音 startBeat 相同。",
        style: "双手写法：左手低音/分解和弦（48–59）打底，右手旋律（60–84）；重要的拍子可以写和弦（用 + 叠几个音）。",
        example: ["TITLE 夜色", "BPM 92", "C4+E4+G4 . C5 . G4 . E4 .", "F4+A4+C5 . A5 . G4 . D4 ."],
    },
    guitar: {
        name: "吉他",
        low: 40,
        high: 79,
        guidance: "指弹风格：低音弦走根音（音高 40–52），高音弦弹旋律（音高 55–76）。",
        style: "分解和弦/指弹：先拨低音弦的根音（40–52），再依次拨高音弦（55–76），一拍一个音；优先用空弦 E A D G B E，少写半音阶和大跳，不要堆和弦。",
        example: ["TITLE 夏夜", "BPM 84", "E3 B3 E4 G4 B3 E4 .", "A3 E4 A4 C5 E4 A4 .", "E3 B3 E4 G4 B3 E4 .", "A3 E4 C4 . A3 . -"],
    },
    violin: {
        name: "小提琴",
        low: 55,
        high: 93,
        guidance: "以单声部旋律为主，多用持续 1 到 4 拍的长音，偶尔加一个双音。",
        style: "有节奏的连弓：以八分音符的级进走句为主，每两小节至少有一段连续八分音符；句尾才用长音（用 . 延长 1–2 拍）；不要每个音都拉长，也不要大跳。",
        example: ["TITLE 雨夜", "BPM 74", "G4 A4 B4 A4 G4 E4 D4 E4", "G4 A4 B4 A4 G4 D4 C4 D4", "E4 F#4 G4 F#4 E4 C4 B3 C4", "D4 . . . - - - -"],
    },
    synth: {
        name: "合成器",
        low: 36,
        high: 88,
        guidance: "主旋律（音高 60–84）加低音铺底（音高 48–59），节奏可以更鲜明。",
        style: "铺底加旋律：每小节第一拍先放低音（48–55），再用规整的八分音符写主旋律（60–84）；可以写和弦（+），节奏比其他乐器更密。",
        example: ["TITLE 霓虹", "BPM 108", "C3 C4 E4 G4 C4 E4 G4 .", "A2 A3 C4 E4 A3 C4 E4 .", "C3 C4 E4 G4 C4 E4 G4 .", "F2 F3 A3 C4 F3 A3 C4 ."],
    },
};

export type PerformanceInstrument = keyof typeof INSTRUMENT_RANGES;

export const PERFORMANCE_INSTRUMENTS: Array<{ id: PerformanceInstrument; name: string }> = [
    { id: "piano", name: "钢琴" },
    { id: "guitar", name: "吉他" },
    { id: "violin", name: "小提琴" },
    { id: "synth", name: "合成器" },
];

export function isPerformanceInstrument(value: string): value is PerformanceInstrument {
    return Object.prototype.hasOwnProperty.call(INSTRUMENT_RANGES, value);
}

export type CharacterPerformance = {
    title: string;
    bpm: number;
    instrument: PerformanceInstrument;
    events: StudioNoteEvent[];
};

const MAX_NOTES = 240;
const MAX_BEATS = 200;

const NOTE_NAMES: Record<string, number> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** 模型可能把音高写成数字（60）或音名（C4、F#3），两种都认。 */
function parsePitch(value: unknown): number | null {
    if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
    if (typeof value !== "string") return null;
    const text = value.trim();
    if (/^-?\d+$/.test(text)) return Number(text);
    const match = /^([A-Ga-g])([#b]?)(-?\d+)$/.exec(text.replace(/♯/g, "#").replace(/♭/g, "b"));
    if (!match) return null;
    const natural = NOTE_NAMES[match[1].toLowerCase()];
    if (natural === undefined) return null;
    const accidental = match[2] === "#" ? 1 : match[2] === "b" ? -1 : 0;
    return 12 * (Number(match[3]) + 1) + natural + accidental;
}

function collectRawNotes(parsed: Record<string, unknown>): unknown[] {
    if (Array.isArray(parsed.notes)) return parsed.notes;
    if (Array.isArray(parsed.events)) return parsed.events;
    if (Array.isArray(parsed.tracks)) {
        const track = parsed.tracks.find(isRecord);
        if (track && Array.isArray(track.events)) return track.events;
    }
    return [];
}

/** 把模型给的音符整理成能直接演奏的事件：越界的音按八度挪回来，缺的字段补默认值，拍位对齐到十六分音符。 */
export function sanitizePerformanceNotes(raw: unknown[], instrument: PerformanceInstrument): StudioNoteEvent[] {
    const range = INSTRUMENT_RANGES[instrument];
    const notes: Array<{ pitch: number; startBeat: number; durationBeats: number; velocity: number }> = [];
    for (const entry of raw) {
        if (!isRecord(entry)) continue;
        const startBeat = Number(entry.startBeat ?? entry.beat ?? entry.start);
        if (!Number.isFinite(startBeat) || startBeat < 0 || startBeat > MAX_BEATS) continue;
        let duration = Number(entry.durationBeats ?? entry.duration ?? entry.length);
        if (!Number.isFinite(duration) || duration <= 0) duration = 1;
        let velocity = Number(entry.velocity);
        if (!Number.isFinite(velocity)) velocity = 0.8;
        velocity = Math.min(1, Math.max(0.3, velocity > 1.5 ? velocity / 127 : velocity));
        const pitches = Array.isArray(entry.pitch) ? entry.pitch : [entry.pitch];
        for (const rawPitch of pitches) {
            let pitch = parsePitch(rawPitch);
            if (pitch === null) continue;
            while (pitch > range.high) pitch -= 12;
            while (pitch < range.low) pitch += 12;
            notes.push({
                pitch,
                startBeat: Math.round(startBeat * 4) / 4,
                durationBeats: Math.max(0.25, Math.min(16, Math.round(duration * 4) / 4)),
                velocity,
            });
        }
    }
    return notes
        .sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch)
        .slice(0, MAX_NOTES)
        .map((note, index) => ({ id: `ta-${index}`, instrument, ...note }));
}

/** 让角色写一段单乐器独奏，返回可直接交给演奏引擎的音符。 */
export async function writeCharacterPerformance(input: {
    character: Character;
    instrument: PerformanceInstrument;
    prompt: string;
    /** 大致写多少小节；以前压到 4–8 是怕 JSON 写不完，现在紧凑记谱足够长。 */
    bars?: number;
    /** 指定写曲子用的 API 配置；不填就按音乐/聊天绑定。 */
    apiConfigId?: string;
    signal?: AbortSignal;
}): Promise<CharacterPerformance> {
    const { character, instrument } = input;
    const range = INSTRUMENT_RANGES[instrument];
    const barTarget = Math.round(Math.min(28, Math.max(8, input.bars ?? 16)));
    const retryBars = Math.max(4, Math.round(barTarget / 3));
    const config = resolveMusicApi(character.id, input.apiConfigId);
    // 让模型只写「琴键记谱」：每行一小节、每个记号半拍，输出几十个 token 就够，
    // 不用 JSON、也不容易把额度花在思考上写不出结果。
    const system = [
        `你是${character.name}本人，也是一位很会弹${range.name}的人，现在要为用户现场弹奏一段${range.name}独奏。`,
        "直接用「琴键记谱」写出要按的琴键。不要 JSON，不要解释，也不要写思考过程。",
        "第一行：TITLE 曲名",
        "第二行：BPM 90（取 60 到 140）",
        "之后每行一小节，用空格分隔，每个记号占半拍：",
        "每行尽量写满 8 个记号（正好 4 拍）；写得少会自动拉长填满这一小节，所以别用空格凑数。",
        "C5 表示按一下 C5；- 表示休止；. 表示把上一个音再延长半拍；C4+E4+G4 表示三个键同时按。",
        `- ${range.style}`,
        `- 写 ${barTarget} 小节左右：先用两小节写一个主题，中间重复变化，最后回到主音收住；每 4 小节算一个乐句，乐句之间可以有一点呼吸（用 - 休止）。`,
        "- 只写记谱本身，不要小节编号，不要说明文字。",
        "示例：",
        ...range.example,
    ].join("\n");
    const user = [
        `性格：${character.personality || "请从人设中体现"}`,
        `人设：${(character.persona || "未提供").slice(0, 2500)}`,
        `用户想说的话：${input.prompt.trim() || "没有特别要求，请弹一首你现在最想弹给用户听的曲子。"}`,
    ].join("\n\n");
    // 第二次尝试：更短，只写 2–4 小节，明确禁止任何多余的字。
    const compactSystem = [
        `你是${character.name}本人，要为用户弹一段${range.name}独奏。`,
        "只输出琴键记谱，不要 JSON、不要解释、不要思考过程。",
        "第一行：TITLE 曲名。第二行：BPM 90。之后每行一小节，每个记号半拍：C5 按键，- 休止，. 延长。",
        `- ${range.style}`,
        `- 只写 ${retryBars} 到 ${retryBars + 4} 小节，最后落在主音上。除了记谱什么都不要写。`,
    ].join("\n");
    const call = (systemText: string, temperature: number, maxTokens: number) => simpleLLMCall(config, [
        { role: "system", content: systemText },
        { role: "user", content: user },
    ], { temperature, max_tokens: maxTokens, signal: input.signal, label: character.name });

    const interpret = (content: string): { title: string; bpm: number; notes: unknown[] } | null => {
        const compact = parseCompactPerformance(content);
        if (compact) return compact;
        // 兼容模型仍然输出 JSON 的情况。
        const parsed = extractJson(content);
        if (!isRecord(parsed)) return null;
        const notes = collectRawNotes(parsed);
        if (!notes.length) return null;
        return { title: readText(parsed.title, 24), bpm: Math.round(Number(parsed.bpm)), notes };
    };

    const first = await call(system, 0.8, 8000);
    if (!first.content) throw new Error(first.error || "角色没有写出曲子，请再试一次。");
    let truncated = Boolean(first.wasTruncated);
    let picked = interpret(first.content);
    if (!picked || picked.notes.length < 8) {
        const retry = await call(compactSystem, 0.3, 4000);
        if (retry.content) {
            truncated = Boolean(retry.wasTruncated);
            const next = interpret(retry.content);
            if (next && next.notes.length >= (picked?.notes.length || 0)) picked = next;
        }
    }
    if (!picked) {
        throw new Error(truncated
            ? `${character.name} 这次把输出额度全用在思考上了，没写到谱子。再试一次，或在配置里换一个不长时间思考的模型。`
            : `${character.name} 返回的曲子格式不对，请再试一次。`);
    }
    const events = applyInstrumentPhrasing(sanitizePerformanceNotes(picked.notes, instrument), instrument);
    if (events.length < 8) throw new Error(`${character.name} 还没想好怎么弹，再让 TA 试一次。`);
    const bpm = Math.round(Number(picked.bpm));
    return {
        title: picked.title || `${character.name}的即兴曲`,
        bpm: Number.isFinite(bpm) && bpm >= 50 && bpm <= 180 ? bpm : 90,
        instrument,
        events,
    };
}

/**
 * 把「每个音都是半拍断音」修成乐器该有的发声方式：
 * 小提琴按音符间距连弓（短音走句保持短，句尾自然拉长），吉他让弦继续响，钢琴/合成器留出余音。
 * 重拍稍微加重，避免整段听起来像节拍器。
 */
export function applyInstrumentPhrasing(events: StudioNoteEvent[], instrument: PerformanceInstrument): StudioNoteEvent[] {
    const sorted = [...events].sort((a, b) => a.startBeat - b.startBeat || a.pitch - b.pitch);
    const limits = instrument === "violin"
        ? { min: 0.4, max: 2.5 }
        : instrument === "guitar"
            ? { min: 1, max: 3 }
            : { min: 0.5, max: 2 };
    return sorted.map((event, index) => {
        const next = sorted.slice(index + 1).find((candidate) => candidate.startBeat > event.startBeat + 0.001);
        const gap = next ? next.startBeat - event.startBeat : 2;
        // 小提琴以前强行拉到至少一拍，整段都在拖，听起来像二胡；现在跟着音符间距走，
        // 连续八分音符还是短的，只有句尾（间距大）才自然延长。
        const target = instrument === "violin"
            ? gap
            : gap + (instrument === "guitar" ? 0.5 : 0);
        const durationBeats = Math.min(limits.max, Math.max(limits.min, event.durationBeats, target));
        const onBeat = Math.abs(event.startBeat % 4) < 0.01;
        return { ...event, durationBeats, velocity: onBeat ? Math.min(1, event.velocity + 0.08) : event.velocity };
    });
}

/**
 * 数字简谱解析：用户贴 `3 5 6 1' 2'` 这样的谱子，直接变成音符，不经过模型。
 * 支持：1–7、0 休止、- 延长、' 高八度、, 低八度、#/b 变音、| 小节线；`1=G` 指定调，`TITLE` / `BPM` 可选。
 * 每个记号默认半拍。至少 8 个音才算一段能弹的曲子。
 */
export function parseNumberedScore(text: string, instrument: PerformanceInstrument): { title: string; bpm: number; notes: unknown[] } | null {
    const KEY_OFFSETS: Record<string, number> = { C: 0, "C#": 1, Db: 1, D: 2, "D#": 3, Eb: 3, E: 4, F: 5, "F#": 6, Gb: 6, G: 7, "G#": 8, Ab: 8, A: 9, "A#": 10, Bb: 10, B: 11 };
    const DEGREE_SEMITONES = [0, 2, 4, 5, 7, 9, 11];
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const notes: Array<{ pitch: number; startBeat: number; durationBeats: number; velocity: number }> = [];
    let keyOffset = 0;
    let bpm = 0;
    let title = "";
    let beat = 0;
    let barStart = 0;
    let lastNotes: typeof notes = [];
    for (const line of lines) {
        const keyMatch = line.match(/^1\s*=\s*([A-G])(#|b)?/i);
        if (keyMatch) {
            const key = keyMatch[1].toUpperCase() + (keyMatch[2] || "");
            keyOffset = KEY_OFFSETS[key] ?? 0;
            continue;
        }
        const bpmMatch = line.match(/^(?:BPM|速度)\s*[:：]?\s*(\d{2,3})/i);
        if (bpmMatch) { bpm = Number(bpmMatch[1]); continue; }
        const titleMatch = line.match(/^(?:TITLE|曲名)\s*[:：]?\s*(.+)$/i);
        if (titleMatch) { title = titleMatch[1].trim(); continue; }
        // 注意：简谱里的逗号是「低八度」（5,），不能当分隔符切掉；只按空格和中文逗号/顿号分隔。
        // 竖线单独成一个记号，用来分小节。
        const tokens = line.replace(/([|｜])/g, " $1 ").split(/[\s，、]+/).filter(Boolean);
        let group: string[] = [];
        // 一小节按记号数量铺满 4 拍：8 个记号 = 每个半拍，4 个记号 = 每个一拍。
        // 以前是把短小节补静音到 4 拍，听起来一顿一顿；现在是拉长音符，保持连贯。
        const playBar = (barTokens: string[]) => {
            const items = barTokens.filter((token) => token === "-" || token === "—" || token === "0" || /^([#b]?)([1-7])([',]*)$/.test(token));
            if (!items.length) { beat = barStart + 4; barStart = beat; return; }
            const stepBeats = items.length <= 8 ? 4 / items.length : 0.5;
            for (const token of items) {
                if (token === "-" || token === "—") {
                    for (const note of lastNotes) note.durationBeats += stepBeats;
                    beat += stepBeats;
                    continue;
                }
                if (token === "0") {
                    lastNotes = [];
                    beat += stepBeats;
                    continue;
                }
                const match = token.match(/^([#b]?)([1-7])([',]*)$/);
                if (!match) continue;
                const accidental = match[1] === "#" ? 1 : match[1] === "b" ? -1 : 0;
                const degree = Number(match[2]) - 1;
                const marks = match[3] || "";
                const octaveShift = (marks.match(/'/g) || []).length - (marks.match(/,/g) || []).length;
                const pitch = 60 + keyOffset + DEGREE_SEMITONES[degree] + accidental + octaveShift * 12;
                const note = { pitch, startBeat: beat, durationBeats: stepBeats, velocity: 0.78 };
                notes.push(note);
                lastNotes = [note];
                beat += stepBeats;
            }
            beat = barStart + (items.length <= 8 ? 4 : items.length * 0.5);
            barStart = beat;
        };
        for (const token of tokens) {
            if (token === "|" || token === "｜") { playBar(group); group = []; lastNotes = []; continue; }
            group.push(token);
        }
        playBar(group);
    }
    if (notes.length < 8) return null;
    return {
        title,
        bpm: Number.isFinite(bpm) && bpm >= 50 && bpm <= 180 ? bpm : 90,
        notes: notes.map((note, index) => ({ ...note, id: `score-${index}`, instrument })),
    };
}

/**
 * 紧凑「琴键记谱」解析：模型只写要按的键，不用写 JSON。
 * TITLE / BPM 两行可选；之后每行一小节。一行 8 个记号时每个半拍（4 拍一小节），
 * 记号更少时按比例拉长填满 4 拍，不补静音：
 * C5 按一下；- 休止；. 把上一个音延长一拍；C4+E4+G4 同时按。
 */
export function parseCompactPerformance(text: string): { title: string; bpm: number; notes: unknown[] } | null {
    const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const notes: Array<{ pitch: string; startBeat: number; durationBeats: number; velocity: number }> = [];
    const noteToken = /^([A-Ga-g](?:#|b)?-?\d{1,2}|\d{2,3})$/;
    let title = "";
    let bpm = 0;
    let beat = 0;
    let holdTargets: typeof notes = [];

    for (const line of lines) {
        const titleMatch = line.match(/^(?:TITLE|曲名)\s*[:：]?\s*(.+)$/i);
        if (titleMatch) {
            if (!title) title = titleMatch[1].replace(/[《》"“”]/g, "").trim();
            continue;
        }
        const bpmMatch = line.match(/^(?:BPM|速度)\s*[:：]?\s*(\d{2,3})/i);
        if (bpmMatch) { bpm = Number(bpmMatch[1]); continue; }
        if (/^(?:说明|NOTE|注释|规则)/i.test(line)) continue;
        const tokens = line.split(/[\s|,，、]+/).filter(Boolean);
        const barStart = beat;
        // 一行就是一小节。记号少于 8 个时按比例拉长到 4 拍（8 个 = 半拍一个），
        // 不再补静音——补静音会让每小节之间空一拍，听起来断断续续。
        const steps = tokens.filter((token) => token === "." || token === "·" || token === "-" || token === "–" || token === "—"
            || token.split("+").some((part) => noteToken.test(part.trim())));
        if (steps.length === 0) continue;
        const stepBeats = steps.length <= 8 ? 4 / steps.length : 0.5;
        for (const token of steps) {
            if (token === "." || token === "·") {
                for (const note of holdTargets) note.durationBeats += stepBeats;
                beat += stepBeats;
                continue;
            }
            if (token === "-" || token === "–" || token === "—") {
                holdTargets = [];
                beat += stepBeats;
                continue;
            }
            const pitches = token.split("+").map((part) => part.trim()).filter((part) => noteToken.test(part));
            // 小节号、说明文字之类不是音符的记号直接跳过，不影响后面的拍位。
            if (!pitches.length) continue;
            holdTargets = pitches.map((pitch) => {
                const note = { pitch, startBeat: beat, durationBeats: stepBeats, velocity: 0.72 };
                notes.push(note);
                return note;
            });
            beat += stepBeats;
        }
        beat = barStart + (steps.length <= 8 ? 4 : steps.length * 0.5);
    }
    if (notes.length < 8) return null;
    return { title, bpm: Number.isFinite(bpm) && bpm >= 50 && bpm <= 180 ? bpm : 90, notes };
}
