// lib/music-studio-haimian-lyrics.ts
// 歌曲歌词的清洗与演唱提示词模板。规则来自两份海绵音乐教程（2026-11）：
//  · 只保留演唱句，去掉制作名单和时间戳；每十句给一个时间锚点帮模型定位。
//  · 段落标签（[intro] [verse] [chorus] …）能让模型保留前奏、间奏的留白；不加会整体赶拍。
//  · 唱法描述用英文音乐术语；中文的亲密联想词会触发平台内容审核直接拒单。

export type CleanedLyrics = {
    /** 提交给平台的歌词：带段落标签，不带时间戳 */
    lyrics: string;
    /** 写进提示词的时间锚点，例如「第1句约16.3秒」 */
    anchors: string[];
    timedLineCount: number;
    warnings: string[];
};

export type SectionTag = "intro" | "verse" | "pre-chorus" | "chorus" | "interlude" | "bridge" | "outro";

const TIMESTAMP = /[[<](\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?[\]>]/g;
const METADATA_TAG = /^\[\s*(ar|al|ti|tr|au|by|re|ve|offset|length|kana|language|tool|match|id|qq|filepath|filename|trans)\s*[:：]/i;
const CREDIT_LINE = /^(?:(?:作词|作曲|编曲|制作人|制作|监制|混音|母带|演唱|原唱|和声|录音|出品|发行|词曲|企划|统筹|艺人|歌手|吉他|贝斯|鼓|键盘|弦乐|琵琶|二胡|古筝|笛|箫|打击乐|OP|SP|ISRC|词|曲)(?:\s*[A-Za-z]+)?\s*(?:[:：]|$)|(?:lyrics?(?:\s*by)?|lyricist|composer?|composed\s*by|arranger|producer?|produced\s*by|mix(?:ed)?(?:\s*by)?|master(?:ed|ing)?(?:\s*by)?|record(?:er|ing|ed\s*by)?|engineer(?:ing)?|guitars?|bass|drums?|keyboards?|strings?)\s*[:：])/i;
const BRACKET_TAG = /^\s*[\[【]([^\]【】]{1,24})[\]】]\s*$/;
const PAREN_TAG = /^\s*[（(]([^\s（）()]{1,24})[）)]\s*$/;
const BARE_TAG = /^\s*(intro|verse\s*\d*|pre[- ]?chorus|chorus\s*\d*|interlude|bridge|outro)\s*$/i;

const SECTION_ALIASES: Array<[RegExp, SectionTag]> = [
    [/^(intro|前奏|开头)$/i, "intro"],
    [/^(verse\s*\d*|主歌\d*|a\d?)$/i, "verse"],
    [/^(pre[- ]?chorus|预副歌|导歌|pre)$/i, "pre-chorus"],
    [/^(chorus\s*\d*|副歌\d*|hook|refrain|b\d?)$/i, "chorus"],
    [/^(interlude|间奏|break|instrumental)$/i, "interlude"],
    [/^(bridge|桥段|桥|c)$/i, "bridge"],
    [/^(outro|尾奏|结尾|ending)$/i, "outro"],
];

function normalizeSpaces(text: string): string {
    return text
        .replace(/[\u200B-\u200F\uFEFF\u00AD\u00A0\u3000]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

/** 一行如果只是段落标记，返回它的规范写法；方括号里不认识的标记返回空串（丢弃），否则返回 null（当歌词）。 */
function readSectionTag(text: string): SectionTag | "" | null {
    const bracket = text.match(BRACKET_TAG);
    const parenthesis = text.match(PAREN_TAG);
    const candidate = bracket?.[1] ?? parenthesis?.[1] ?? (BARE_TAG.test(text) ? text : "");
    if (!candidate) return null;
    const inner = normalizeSpaces(candidate);
    const alias = SECTION_ALIASES.find(([pattern]) => pattern.test(inner));
    if (alias) return alias[1];
    return bracket ? "" : null;
}

function toSeconds(stamp: RegExpMatchArray): number {
    const fractionText = stamp[3] ? `0.${stamp[3]}` : "0";
    return Number(stamp[1]) * 60 + Number(stamp[2]) + Number(fractionText);
}

function repeatKey(text: string): string {
    return text.toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

/**
 * 把 LRC 或手写歌词整理成适合提交的形态。
 *
 * 有时间戳时：自动加 [intro] / [verse] / [chorus] / [interlude]，并生成时间锚点；
 * 重复出现的句子视为副歌。没有时间戳时只规范已有的段落标记，不做猜测。
 */
export function cleanHaimianLyrics(source: string, options: { durationSec?: number } = {}): CleanedLyrics {
    const warnings: string[] = [];
    type Entry = { seconds: number | null; text: string; tag: SectionTag | null };
    const timed: Entry[] = [];
    const plain: Entry[] = [];
    for (const raw of String(source || "").split(/\r?\n/)) {
        const line = normalizeSpaces(raw);
        if (!line || METADATA_TAG.test(line)) continue;
        const stamps = [...line.matchAll(TIMESTAMP)];
        const text = normalizeSpaces(line.replace(TIMESTAMP, ""));
        if (!text) continue;
        const tag = readSectionTag(text);
        if (tag === "") continue;
        if (CREDIT_LINE.test(text)) continue;
        if (stamps.length) {
            for (const stamp of stamps) timed.push({ seconds: toSeconds(stamp), text: tag ? "" : text, tag });
        } else {
            plain.push({ seconds: null, text: tag ? "" : text, tag });
        }
    }

    const useTimed = timed.some((entry) => !entry.tag);
    const entries = useTimed ? timed : plain;
    const untimedLyrics = plain.filter((entry) => !entry.tag).length;
    if (useTimed && untimedLyrics > 0) {
        warnings.push(`有 ${untimedLyrics} 行歌词没有时间戳，提交时已忽略，请确认没有漏句。`);
    }

    const counts = new Map<string, number>();
    for (const entry of entries) {
        if (entry.tag) continue;
        const key = repeatKey(entry.text);
        counts.set(key, (counts.get(key) ?? 0) + 1);
    }

    const canPlaceTags = entries.length > 0 && entries.every((entry) => entry.seconds !== null);
    const lines: string[] = [];
    const anchors: string[] = [];
    let section: boolean | null = null;
    let lyricIndex = 0;
    let lastSeconds: number | null = null;
    let hasOutro = false;
    if (canPlaceTags && (entries[0].seconds ?? 0) >= 8) lines.push("[intro]");
    for (const entry of entries) {
        if (entry.tag) {
            lines.push(`[${entry.tag}]`);
            if (entry.tag === "outro") hasOutro = true;
            if (canPlaceTags) section = null;
            continue;
        }
        const isChorus = (counts.get(repeatKey(entry.text)) ?? 0) >= 2;
        if (canPlaceTags) {
            if (lastSeconds !== null && entry.seconds !== null && entry.seconds - lastSeconds >= 10) {
                lines.push("[interlude]");
                section = null;
            }
            if (section !== isChorus) {
                lines.push(isChorus ? "[chorus]" : "[verse]");
                section = isChorus;
            }
        }
        if (entry.seconds !== null && lyricIndex % 10 === 0) {
            anchors.push(`第${lyricIndex + 1}句约${entry.seconds.toFixed(1)}秒`);
        }
        lines.push(entry.text);
        lyricIndex += 1;
        lastSeconds = entry.seconds;
    }
    if (canPlaceTags && lyricIndex > 0 && lyricIndex % 10 !== 0 && lastSeconds !== null) {
        anchors.push(`第${lyricIndex}句约${lastSeconds.toFixed(1)}秒`);
    }
    if (!hasOutro && canPlaceTags && options.durationSec && lastSeconds !== null && options.durationSec - lastSeconds >= 8) {
        lines.push("[outro]");
    }

    return { lyrics: lines.join("\n"), anchors, timedLineCount: canPlaceTags ? lyricIndex : 0, warnings };
}

/** 角色写的歌词：把各种写法的段落标记统一成 [verse] 这种平台认识的格式。 */
export function normalizeLyricSectionTags(source: string): string {
    return String(source || "")
        .split(/\r?\n/)
        .map((raw) => {
            const line = normalizeSpaces(raw);
            const tag = readSectionTag(line);
            if (tag === null) return line;
            return tag ? `[${tag}]` : "";
        })
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

export type HaimianSingingStyle = { id: string; label: string; text: string };

/** 唱法预设。全部用英文术语，避免触发平台审核；不含性别词，兼容克隆音色。 */
export const HAIMIAN_SINGING_STYLES: HaimianSingingStyle[] = [
    { id: "gentle", label: "温柔贴耳", text: "warm gentle vocal, soft and tender tone, breathy close-miked, legato phrasing, restrained delicate emotion, soft falsetto transitions in the chorus, light reverb" },
    { id: "bright", label: "清亮自然", text: "bright youthful vocal, clear articulation, close-miked, natural emotion" },
    { id: "steady", label: "沉稳厚实", text: "warm mature vocal, solid tone, natural transitions into high notes without straining" },
    { id: "airy", label: "空灵气声", text: "airy ethereal vocal, breathy close-miked, legato phrasing, natural transitions into high notes, light reverb" },
    { id: "sweet", label: "甜美清亮", text: "sweet bright vocal, clear articulation, close-miked, natural sweet emotion" },
    { id: "intimate", label: "缱绻拖拍", text: "warm intimate vocal, breathy close-miked, legato phrasing slightly behind the beat, subtle rubato, soft breathy phrase endings, gentle vibrato on sustained notes, expressive never monotone, lighter verse, restrained chorus, soft falsetto on high notes, dry vocal" },
];

export const DEFAULT_HAIMIAN_STYLE = HAIMIAN_SINGING_STYLES[0].text;

/**
 * 降调选项。教程实测 1–4 个半音会破坏时间对齐，所以要么不降，要么一步降够。
 */
export const HAIMIAN_PITCH_SHIFTS = [
    { value: 0, label: "不降调" },
    { value: 5, label: "降低 5 个半音" },
    { value: 7, label: "降低 7 个半音" },
    { value: 9, label: "降低 9 个半音" },
    { value: 12, label: "降低 12 个半音" },
];

const INTERVAL_NAMES: Record<number, string> = { 5: "纯四度", 6: "大三度", 7: "纯五度", 8: "小六度", 9: "小七度", 10: "大七度", 11: "纯八度", 12: "纯八度" };

export function describePitchShift(semitones: number): string {
    return INTERVAL_NAMES[semitones] ? `${semitones}个半音（${INTERVAL_NAMES[semitones]}）` : `${semitones}个半音`;
}

/** 把角色的性格关键词转成中性的英文演唱气质，不把整段人设发给平台。 */
export function buildCharacterVocalMood(character: { personality?: string; persona?: string }): string {
    const traits = [character.personality, character.persona].filter(Boolean).join(" ");
    const descriptors: Array<[RegExp, string]> = [
        [/温柔|温和|柔和|体贴/, "warm restrained vocal tone"],
        [/活泼|开朗|阳光|热情/, "bright lively vocal delivery"],
        [/冷静|理性|沉稳|成熟/, "calm controlled phrasing"],
        [/内向|害羞|腼腆|安静/, "soft understated delivery"],
        [/傲娇|嘴硬/, "playful restrained expression"],
        [/忧郁|悲伤|敏感|孤独/, "subtle melancholic expression"],
        [/自信|强势|果断/, "confident focused delivery"],
        [/温暖|可靠|稳重/, "gentle steady vocal character"],
    ];
    const matched = descriptors.filter(([pattern]) => pattern.test(traits)).map(([, phrase]) => phrase);
    return [...new Set(matched)].slice(0, 3).join(", ") || "natural expressive vocal delivery";
}

/**
 * 翻唱提示词，按教程的三段式拼：
 * 旋律保留 → 时间轴/锚点 → 降调 → 唱法 → 忠实歌词 → 禁哼鸣。
 */
export function buildHaimianCoverPrompt(input: {
    styleText: string;
    moodText: string;
    pitchShift: number;
    originalVoice: "unknown" | "female" | "male";
    anchors: string[];
}): string {
    const lines = [
        "改编翻唱，不是重新作曲：保持原曲主旋律走向、调性、和弦、段落结构和节奏速度，不重新编曲，不改前后奏和间奏，不把旋律改成另一首歌。",
        "时间轴优先，保持原曲逐句的咬字速度、字密度、停顿和换气位置，不赶唱、不挤压唱句。",
    ];
    if (input.anchors.length) {
        lines.push(`歌词起点参照：${input.anchors.join("，")}。这些时间只作定位，不要唱出来。`);
    }
    if (input.pitchShift >= 5) {
        const singer = input.originalVoice === "female" ? "原曲为女声演唱，" : input.originalVoice === "male" ? "原曲为男声演唱，" : "";
        lines.push(
            `${singer}必须将整体调性降低${describePitchShift(input.pitchShift)}，用自然舒适的音域演唱，`
            + "不要保持原曲的高音调性，确保人声不偏高不夹嗓。",
        );
    } else {
        lines.push("不调整原曲音高。");
    }
    lines.push(`演唱风格：${input.styleText.trim() || DEFAULT_HAIMIAN_STYLE}。`);
    lines.push(`角色声音气质：${input.moodText}. Natural expressive singing, never read the lyrics aloud.`);
    lines.push("严格按照提供的歌词顺序演唱，不改词、不跳句、不加句。");
    lines.push("前奏、间奏、尾奏保持纯器乐，不要加入人声哼唱、呜声或即兴填充。");
    return lines.join("\n");
}

/** 原创歌曲提示词：曲风由角色写，这里补上人声要求和段落约束。 */
export function buildHaimianOriginalPrompt(input: { styleText: string; moodText: string }): string {
    return [
        "Create an original song from the supplied lyrics. Do not imitate or reproduce any existing melody.",
        input.styleText.trim() || "Warm expressive pop ballad with piano and gentle guitar, clear lead vocal, emotionally nuanced arrangement.",
        `Vocal delivery: ${input.moodText}.`,
        "Follow the section tags in the lyrics. Sing every line in order; do not speak or read the lyrics.",
        "Keep intros and interludes instrumental with no humming or vocal fills.",
    ].join("\n");
}

export type HaimianReferenceItem = { itemId: string; vid: string; duration: string };

/** 兜底：自动导入失败时，把网页导入响应粘进来，手工提取参考歌曲信息。 */
export function extractHaimianReferenceItem(source: string): HaimianReferenceItem {
    let parsed: unknown;
    try { parsed = JSON.parse(source); } catch { throw new Error("导入记录不是有效 JSON，请复制 Network 中的响应正文。"); }
    const visit = (value: unknown, depth = 0): Record<string, unknown> | null => {
        if (!value || typeof value !== "object" || depth > 12) return null;
        if (Array.isArray(value)) {
            for (const item of value) {
                const found = visit(item, depth + 1);
                if (found) return found;
            }
            return null;
        }
        const object = value as Record<string, unknown>;
        const hasImportId = object.import_id != null;
        const hasItemId = object.item_id != null && (object.item_type == null || Number(object.item_type) === 4);
        if (hasImportId || hasItemId) return object;
        for (const item of Object.values(object)) {
            const found = visit(item, depth + 1);
            if (found) return found;
        }
        return null;
    };
    const item = visit(parsed);
    const itemId = item?.import_id ?? item?.item_id;
    if (itemId == null || !/^\d+$/.test(String(itemId))) {
        throw new Error("没有找到参考歌曲的 item_id，请复制导入完成后的响应 JSON。");
    }
    return {
        itemId: String(itemId),
        vid: typeof item?.vid === "string" ? item.vid : "",
        duration: item?.duration == null ? "" : String(item.duration),
    };
}
