// lib/music-studio-haimian.ts
// 网页侧调用海绵音乐的客户端。所有请求都经本站 /api/music/haimian 转发：
// Cookie 只在「本机 ↔ 自己部署的站点 ↔ 海绵」之间传递，不落库、不写日志。
//
// 海绵没有公开 API，这里的路径与字段来自 2026-11 的两份教程以及当日网页前端脚本，
// 属于非官方适配；接口变了就按报错重新核对。

import { normalizeHaimianCookie } from "@/lib/haimian-cookie";

// 保留原来的导出位置，调用方不需要改 import 路径。
export { normalizeHaimianCookie };

/**
 * 账号能用的音色：自己克隆的 + 平台官方的。status：2 训练完成，3 训练失败。
 * source：2 自己上传克隆，3 平台官方（2026-12 实测；官方音色也在这个列表里）。
 */
export type HaimianVoice = { id: string; title: string; status: number; source: number; previewVid?: string };

/** 已导入海绵的参考歌曲；itemId 就是提交翻唱时用的 item_id。 */
export type HaimianSong = { itemId: string; title: string; vid: string; durationSec: number; artist?: string };

/** 生成任务的原始返回，字段随平台变化，按需读取。 */
export type HaimianTaskResult = Record<string, unknown> & { status?: unknown; payload?: unknown };

class HaimianRequestError extends Error {
    data: unknown;

    constructor(message: string, data: unknown) {
        super(message);
        this.data = data;
    }
}

async function callProxy<T>(cookie: string, action: string, fields: Record<string, unknown> = {}, timeoutMs = 45_000): Promise<T> {
    const normalizedCookie = normalizeHaimianCookie(cookie);
    if (!normalizedCookie) throw new Error("请先在下方填写海绵音乐 Cookie。");
    if (normalizedCookie.length > 24000) throw new Error("Cookie 长度异常，请重新复制完整 Cookie。");
    const response = await fetch("/api/music/haimian", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({ cookie: normalizedCookie, action, ...fields }),
        signal: AbortSignal.timeout(timeoutMs),
    });
    const result = await response.json().catch(() => ({})) as { ok?: boolean; data?: T; error?: string };
    if (!response.ok || !result.ok) {
        throw new HaimianRequestError(result.error || `海绵音乐请求失败（HTTP ${response.status}）。`, result.data);
    }
    return result.data as T;
}

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function requireVoiceId(voiceId: string): number {
    if (!/^\d+$/.test(voiceId.trim())) throw new Error("角色音色 ID 应为数字，请重新选择音色。");
    return Number(voiceId.trim());
}

function readString(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

/**
 * 平台把导入记录包在 data.item 里（2026-12 实测：{ status_code, status_info, data: { item } }）。
 * 这里逐层往里找，没包层的返回也认。
 */
function readSong(value: unknown): HaimianSong | null {
    if (!value || typeof value !== "object") return null;
    const outer = value as Record<string, unknown>;
    if (outer.item && typeof outer.item === "object") return readSong(outer.item);
    if (outer.data && typeof outer.data === "object") return readSong(outer.data);
    const itemId = outer.import_id ?? outer.item_id;
    if (itemId == null || !/^\d+$/.test(String(itemId))) return null;
    const duration = Number(outer.duration);
    return {
        itemId: String(itemId),
        title: readString(outer.title),
        vid: readString(outer.vid),
        durationSec: Number.isFinite(duration) && duration > 0 ? duration : 0,
    };
}

/** 账号能用的音色（自己克隆的 + 平台官方的），自己克隆的排在前面，省去手抄 voice_id。 */
export async function listHaimianVoices(cookie: string): Promise<HaimianVoice[]> {
    const data = await callProxy<{ voices?: unknown }>(cookie, "voices");
    const list = Array.isArray(data.voices) ? data.voices : [];
    return list.flatMap((entry) => {
        const voice = entry && typeof entry === "object" ? entry as Record<string, unknown> : {};
        const id = voice.id ?? voice.voice_id;
        if (id == null || !/^\d+$/.test(String(id))) return [];
        const status = Number(voice.status);
        const source = Number(voice.source);
        return [{
            id: String(id),
            title: readString(voice.title) || readString(voice.name) || "未命名音色",
            status: Number.isFinite(status) ? status : 0,
            source: Number.isFinite(source) ? source : 0,
            previewVid: readString(voice.preview_vid) || undefined,
        }];
    }).sort((a, b) => Number(a.source !== 2) - Number(b.source !== 2));
}

export async function getHaimianVoiceStatus(cookie: string, voiceId: string): Promise<number> {
    const data = await callProxy<{ data?: { status?: unknown } }>(cookie, "voice-info", { voiceId });
    const status = Number(data.data?.status);
    return Number.isFinite(status) ? status : 0;
}

/** 把一段音频上传到海绵使用的对象存储，返回 vid。克隆音色和本地歌曲共用这一步。 */
export async function uploadHaimianAudio(cookie: string, audio: Blob, filename: string): Promise<{ vid: string }> {
    const normalizedCookie = normalizeHaimianCookie(cookie);
    if (!normalizedCookie) throw new Error("请先在下方填写海绵音乐 Cookie。");
    const form = new FormData();
    form.append("cookie", normalizedCookie);
    form.append("file", audio, filename);
    const response = await fetch("/api/music/haimian", {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(240_000),
    });
    const result = await response.json().catch(() => ({})) as { ok?: boolean; data?: { vid?: string }; error?: string };
    if (!response.ok || !result.ok || !result.data?.vid) {
        throw new Error(result.error || `上传音频失败（HTTP ${response.status}）。`);
    }
    return { vid: result.data.vid };
}

export async function registerHaimianVoice(cookie: string, vid: string, title: string): Promise<{ voiceId: string; status: number }> {
    const data = await callProxy<{ data?: { voice_id?: unknown; status?: unknown } }>(cookie, "register-voice", { vid, title });
    const voiceId = data.data?.voice_id;
    if (voiceId == null || !/^\d+$/.test(String(voiceId))) throw new Error("音色注册没有返回 voice_id，请检查音频是否符合要求。");
    const status = Number(data.data?.status);
    return { voiceId: String(voiceId), status: Number.isFinite(status) ? status : 0 };
}

/** 用网易云等歌曲链接导入参考歌曲。平台先登记再解析，这里等它解析出时长再返回。 */
export async function importHaimianSongByLink(cookie: string, shareLink: string): Promise<HaimianSong> {
    const data = await callProxy<Record<string, unknown>>(cookie, "import-by-link", { shareLink });
    let song = readSong(data);
    // 实测 112 秒的歌 5–15 秒导入完；更长的歌多等一会儿，别太早判失败。
    for (let attempt = 0; song && (!song.vid || !song.durationSec) && attempt < 12; attempt += 1) {
        await delay(3000);
        const status = await callProxy<Record<string, unknown>>(cookie, "import-status", { importId: song.itemId });
        // 进度接口不一定回带歌名，逐项合并，不让新结果冲掉已有信息。
        const next = readSong(status);
        if (next) song = { itemId: next.itemId, title: next.title || song.title, vid: next.vid || song.vid, durationSec: next.durationSec || song.durationSec };
    }
    if (!song) throw new Error("海绵音乐没有识别这首歌，请换一个链接或换个版本。");
    return song;
}

/** 把已上传的本地音频登记为参考歌曲。 */
export async function importHaimianSongByVid(cookie: string, vid: string, title: string): Promise<HaimianSong> {
    const data = await callProxy<Record<string, unknown>>(cookie, "import-by-vid", { vid, title }, 90_000);
    const song = readSong(data);
    if (!song) throw new Error("海绵音乐没有登记这首本地歌曲，请确认它是带人声的常见音频格式。");
    return { ...song, vid: song.vid || vid, title: song.title || title };
}

type HaimianFileUrls = Record<string, { origin_video_url?: unknown; transcoding_video_url?: unknown }>;

/**
 * 成品的可下载地址，按优先级排好：转码版在前（体积只有原始版的几分之一），原始版在后。
 * 必须是 https 的地址才算数。
 */
export async function getHaimianSongFileUrls(cookie: string, vid: string): Promise<string[]> {
    const result = await callProxy<{ data?: { video_urls?: HaimianFileUrls } }>(cookie, "video-url", { vid });
    const entry = result.data?.video_urls?.[vid];
    const candidates = [entry?.transcoding_video_url, entry?.origin_video_url];
    return Array.from(new Set(candidates.filter((url): url is string => typeof url === "string" && /^https:\/\//i.test(url))));
}

export async function submitHaimianCover(input: {
    cookie: string;
    voiceId: string;
    itemId: string;
    /** 导入参考歌曲时拿到的 vid；和 item_id 一起提交，平台才能锁定同一段原唱。 */
    referenceVid?: string;
    duration?: number;
    title: string;
    lyrics: string;
    prompt: string;
}): Promise<string> {
    if (!/^\d+$/.test(input.itemId.trim())) throw new Error("参考歌曲还没有准备好，请重新选歌。");
    const data = await callProxy<{ data?: { task_id?: unknown; tasks?: Array<{ task_id?: unknown }> } }>(input.cookie, "submit-cover", {
        voiceId: requireVoiceId(input.voiceId),
        itemId: input.itemId.trim(),
        referenceVid: input.referenceVid?.trim() || undefined,
        duration: Number.isFinite(input.duration) && (input.duration ?? 0) > 0 ? input.duration : undefined,
        title: input.title,
        lyrics: input.lyrics,
        prompt: input.prompt,
    });
    return readTaskId(data.data);
}

export async function submitHaimianOriginal(input: {
    cookie: string;
    voiceId: string;
    title: string;
    lyrics: string;
    prompt: string;
}): Promise<string> {
    if (!input.lyrics.trim()) throw new Error("还没有歌词，先让 TA 写一首。");
    const data = await callProxy<{ data?: { task_id?: unknown; tasks?: Array<{ task_id?: unknown }> } }>(input.cookie, "submit-original", {
        voiceId: requireVoiceId(input.voiceId),
        title: input.title,
        lyrics: input.lyrics,
        prompt: input.prompt,
    });
    return readTaskId(data.data);
}

function readTaskId(value: unknown): string {
    const data = value && typeof value === "object" ? value as Record<string, unknown> : {};
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const taskId = (tasks[0] as Record<string, unknown> | undefined)?.task_id ?? data.task_id;
    if (taskId == null || String(taskId).trim() === "") throw new Error("海绵音乐没有返回任务 ID，请检查 Cookie 和音色。");
    return String(taskId);
}

export async function getHaimianTask(cookie: string, taskId: string): Promise<HaimianTaskResult> {
    if (!taskId.trim()) throw new Error("缺少任务 ID。");
    const result = await callProxy<{ data?: HaimianTaskResult }>(cookie, "task", { taskId: taskId.trim() });
    return result.data ?? {};
}

export function readHaimianTaskPayload(task: HaimianTaskResult): Record<string, unknown> {
    if (task.payload && typeof task.payload === "object") return task.payload as Record<string, unknown>;
    if (typeof task.payload === "string") {
        try { return JSON.parse(task.payload) as Record<string, unknown>; } catch { return {}; }
    }
    return {};
}

/** 从海绵任务结果中提取平台返回的逐句歌词/时间轴；字段名在不同版本里可能变化。 */
export function readHaimianTaskLyrics(task: HaimianTaskResult): string {
    const roots: unknown[] = [readHaimianTaskPayload(task), task];
    const seen = new Set<object>();
    const timed = /\[\d{1,3}:\d{1,2}(?:[.:]\d+)?\]/;
    const secondsOf = (value: unknown): number => {
        if (typeof value === "number" && Number.isFinite(value)) return value > 1000 ? value / 1000 : value;
        if (typeof value !== "string") return Number.NaN;
        const raw = value.trim();
        if (/^\d+(?:\.\d+)?$/.test(raw)) {
            const number = Number(raw);
            return number > 1000 ? number / 1000 : number;
        }
        const match = raw.match(/^(?:(\d+):)?(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/);
        return match ? Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]) : Number.NaN;
    };
    const toLrc = (seconds: number, text: string) => {
        const minutes = Math.floor(Math.max(0, seconds) / 60);
        const remainder = Math.max(0, seconds) - minutes * 60;
        return "[" + String(minutes).padStart(2, "0") + ":" + remainder.toFixed(2).padStart(5, "0") + "]" + text.trim();
    };
    const visit = (value: unknown, depth = 0): string => {
        if (value == null || depth > 12) return "";
        if (typeof value === "string") {
            const candidate = value.trim();
            if (timed.test(candidate) || /\d{1,2}:\d{2}(?:[.,]\d+)?\s*-->/.test(candidate)) return candidate;
            try {
                const parsed = JSON.parse(candidate);
                if (parsed && typeof parsed === "object") return visit(parsed, depth + 1);
            } catch { /* ordinary text, not JSON */ }
            return "";
        }
        if (typeof value !== "object" || seen.has(value)) return "";
        seen.add(value);
        if (Array.isArray(value)) {
            const rows = value.flatMap((entry) => {
                if (!entry || typeof entry !== "object") return [];
                const item = entry as Record<string, unknown>;
                const line = item.text ?? item.lyric ?? item.content ?? item.words;
                const seconds = secondsOf(item.start_time ?? item.startTime ?? item.start_ms ?? item.start ?? item.time ?? item.timestamp);
                return typeof line === "string" && Number.isFinite(seconds) ? [{ seconds, line }] : [];
            });
            if (rows.length) return rows.sort((a, b) => a.seconds - b.seconds).map((row) => toLrc(row.seconds, row.line)).join("\n");
            for (const entry of value) {
                const found = visit(entry, depth + 1);
                if (found) return found;
            }
            return "";
        }
        const record = value as Record<string, unknown>;
        for (const key of ["lrc", "lyrics", "lyric", "lyric_text", "subtitle", "subtitles", "caption", "captions", "lyric_list", "lyrics_list"]) {
            const found = visit(record[key], depth + 1);
            if (found) return found;
        }
        for (const nested of Object.values(record)) {
            const found = visit(nested, depth + 1);
            if (found) return found;
        }
        return "";
    };
    for (const root of roots) {
        const found = visit(root);
        if (found) return found;
    }
    return "";
}

export function readHaimianSourceVid(task: HaimianTaskResult): string {
    const visit = (value: unknown, depth = 0): string => {
        if (!value || typeof value !== "object" || depth > 10) return "";
        if (Array.isArray(value)) {
            for (const item of value) {
                const found = visit(item, depth + 1);
                if (found) return found;
            }
            return "";
        }
        const record = value as Record<string, unknown>;
        if (typeof record.source_vid === "string" && record.source_vid.trim()) return record.source_vid.trim();
        for (const nested of Object.values(record)) {
            const found = visit(nested, depth + 1);
            if (found) return found;
        }
        return "";
    };
    return visit({ ...task, payload: readHaimianTaskPayload(task) });
}

/**
 * 取回成品音频。成品链接有时效，任务一完成就要下载并保存。
 * 先按顺序直连 CDN；都不行再改走本站转发（转发只带 vid，地址由服务器自己向海绵取）。
 * 直连时不带 Referer：成品 CDN 有防盗链，带着本站的 Referer 会被拒绝（实测 403）。
 */
export async function downloadHaimianSong(cookie: string, vid: string): Promise<{ audio: Blob; url: string }> {
    const urls = await getHaimianSongFileUrls(cookie, vid);
    if (!urls.length) throw new Error("海绵音乐没有返回可用的成品地址。");
    for (const url of urls) {
        try {
            const direct = await fetch(url, { signal: AbortSignal.timeout(180_000), referrerPolicy: "no-referrer" });
            if (!direct.ok) continue;
            const blob = await direct.blob();
            if (blob.size > 0) return { audio: blob, url };
        } catch { /* 这个地址取不到就换下一个，都取不到再走本站转发 */ }
    }
    const response = await fetch("/api/music/haimian", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cookie: normalizeHaimianCookie(cookie), action: "download", vid }),
        signal: AbortSignal.timeout(300_000),
    });
    if (!response.ok) {
        const result = await response.json().catch(() => ({})) as { error?: string };
        throw new Error(result.error || `下载成品失败（HTTP ${response.status}）。`);
    }
    const blob = await response.blob();
    if (!blob.size) throw new Error("下载到的成品是空文件，请重新生成。");
    return { audio: blob, url: urls[0] };
}

// ── 我的作品 / 草稿箱同步 ──────────────────────────────────────────────

export type HaimianRecord = Record<string, unknown>;

function isRecord(value: unknown): value is HaimianRecord {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function parseRecord(value: unknown): HaimianRecord | null {
    if (isRecord(value)) return value;
    if (typeof value === "string") {
        try {
            const parsed = JSON.parse(value) as unknown;
            return isRecord(parsed) ? parsed : null;
        } catch {
            return null;
        }
    }
    return null;
}

/** 海绵账号里的作品列表（逐页取完，最多 10 页）。 */
export async function listHaimianUserSongs(cookie: string): Promise<HaimianRecord[]> {
    const pageSize = 20;
    const items: HaimianRecord[] = [];
    for (let pageNum = 1; pageNum <= 10; pageNum += 1) {
        const data = await callProxy<{ data?: { song_list?: unknown; count?: unknown } }>(cookie, "user-songs", { pageNum, pageSize }, 60_000);
        const list = Array.isArray(data.data?.song_list) ? data.data!.song_list.filter(isRecord) : [];
        items.push(...list);
        const total = Number(data.data?.count);
        if (list.length < pageSize) break;
        if (Number.isFinite(total) && total > 0 && items.length >= total) break;
    }
    return items;
}

/** 海绵账号里的草稿箱列表（cursor 分页）。 */
export async function listHaimianUserDrafts(cookie: string): Promise<HaimianRecord[]> {
    const pageSize = 20;
    const items: HaimianRecord[] = [];
    let cursor = "";
    for (let page = 0; page < 10; page += 1) {
        const data = await callProxy<{ data?: { draft_brief_list?: unknown; cursor?: unknown; has_more?: unknown } }>(
            cookie,
            "user-drafts",
            { pageSize, ...(cursor ? { cursor } : {}) },
            60_000,
        );
        const list = Array.isArray(data.data?.draft_brief_list) ? data.data!.draft_brief_list.filter(isRecord) : [];
        items.push(...list);
        const next = typeof data.data?.cursor === "string" ? data.data.cursor : data.data?.cursor != null ? String(data.data.cursor) : "";
        if (!data.data?.has_more || !next || next === cursor || list.length < pageSize) break;
        cursor = next;
    }
    return items;
}

/** 单个草稿的详情（里面才带成品 vid、歌词、逐句时间轴）。 */
export async function getHaimianDraftDetail(cookie: string, workflowId: string): Promise<HaimianRecord | null> {
    if (!workflowId.trim()) return null;
    const result = await callProxy<{ data?: { draft_detail_info?: unknown } }>(cookie, "user-draft-detail", { workflowId: workflowId.trim() }, 60_000);
    return parseRecord(result.data?.draft_detail_info);
}

/** 把封面图取回来；先走本站转发（避免 CDN 防盗链/跨域），失败再试直连。 */
export async function fetchHaimianCoverBlob(cookie: string, url: string): Promise<Blob> {
    if (!/^https:\/\//i.test(url)) throw new Error("封面地址不是 https。");
    const normalizedCookie = normalizeHaimianCookie(cookie);
    if (!normalizedCookie) throw new Error("请先在下方填写海绵音乐 Cookie。");
    let proxyError = "";
    try {
        const response = await fetch("/api/music/haimian", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ cookie: normalizedCookie, action: "cover", url }),
            signal: AbortSignal.timeout(90_000),
        });
        if (response.ok) {
            const blob = await response.blob();
            if (blob.size > 0) return blob;
        } else {
            const result = await response.json().catch(() => ({})) as { error?: string };
            proxyError = result.error || `HTTP ${response.status}`;
        }
    } catch (error) {
        proxyError = error instanceof Error ? error.message : String(error);
    }
    try {
        const direct = await fetch(url, { referrerPolicy: "no-referrer", signal: AbortSignal.timeout(60_000) });
        if (direct.ok) {
            const blob = await direct.blob();
            if (blob.size > 0) return blob;
        }
    } catch { /* 直连也失败，下面统一报错 */ }
    throw new Error(proxyError ? `获取封面失败：${proxyError}` : "获取封面失败");
}

/** 海绵的逐句 utterances（可能是 JSON 字符串或数组，时间通常是毫秒）转成 LRC。 */
export function lrcFromHaimianUtterances(value: unknown): string {
    let parsed: unknown = value;
    if (typeof value === "string") {
        const raw = value.trim();
        if (!raw) return "";
        try { parsed = JSON.parse(raw); } catch { return ""; }
    }
    if (!Array.isArray(parsed)) return "";
    const rows = parsed.flatMap((entry) => {
        if (!isRecord(entry)) return [];
        const text = readString(entry.text) || readString(entry.lyric) || readString(entry.content);
        const startRaw = Number(entry.start_time ?? entry.startTime ?? entry.start_ms ?? entry.start ?? entry.time);
        if (!text || !Number.isFinite(startRaw) || startRaw < 0) return [];
        return [{ startRaw, text }];
    });
    if (!rows.length) return "";
    const maxStart = Math.max(...rows.map((row) => row.startRaw));
    // 海绵接口里 1330 表示 1.33 秒（毫秒）；很旧的字段偶尔给秒，按数值大小兼容。
    const toSeconds = maxStart > 1000 ? (raw: number) => raw / 1000 : (raw: number) => raw;
    const toLrc = (seconds: number, text: string) => {
        const centis = Math.max(0, Math.round(seconds * 100));
        const minutes = Math.floor(centis / 6000);
        const secs = Math.floor((centis % 6000) / 100);
        const cs = centis % 100;
        return `[${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(cs).padStart(2, "0")}]${text.replace(/\r?\n/g, " ").trim()}`;
    };
    return rows
        .sort((a, b) => a.startRaw - b.startRaw)
        .map((row) => toLrc(toSeconds(row.startRaw), row.text))
        .join("\n");
}
