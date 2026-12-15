// lib/music-studio-library.ts
// 音乐工作室的本机资料：每个角色绑定的海绵音色，以及 TA 唱过的歌（成品存本机，随时能再听）。

import { kvGet, kvSet } from "./kv-db";
import { deleteMediaRef, loadMediaBlob, releaseMediaRef, retainMediaRef, storeMediaBlob } from "./media-cache-storage";

const VOICE_BINDINGS_KEY = "music-studio-voices-v1";
const WORKS_KEY = "music-studio-works-v1";
/** 成品音频在媒体库里的引用保护人；有它，清理功能不会把歌当成孤儿文件删掉。 */
const WORK_MEDIA_OWNER = "music-studio";

export type VoiceBinding = { voiceId: string; title: string; updatedAt: number };

export type StudioWork = {
    id: string;
    kind: "cover" | "original";
    title: string;
    characterId: string;
    characterName: string;
    /** 翻唱时记录原唱是谁唱的，方便回找 */
    note: string;
    createdAt: number;
    mediaRef: string;
    mime: string;
    extension: string;
    byteLength: number;
    /** 角色生成的专辑封面；存在媒体库，和成品音频一样受引用保护。 */
    coverRef?: string;
    coverMime?: string;
    coverPrompt?: string;
    /** 用户手动上传/替换的封面；海绵同步不会覆盖这种封面。 */
    coverManual?: boolean;
    /** 这首歌的歌词；翻唱优先存带时间戳的 LRC，播放器才能逐行滚动。 */
    lyrics?: string;
    /** 从海绵音乐同步来的作品保留来源信息，后续同步用来去重和更新歌词/封面。 */
    source?: "haimian";
    sourceId?: string;
    sourceVid?: string;
};

function readJson<T>(key: string): T | null {
    try {
        const raw = kvGet(key);
        return raw ? JSON.parse(raw) as T : null;
    } catch {
        return null;
    }
}

function writeJson(key: string, value: unknown): void {
    try { kvSet(key, JSON.stringify(value)); } catch { /* 存不下时下次仍会重新生成 */ }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** characterId → 这个角色绑定的音色。 */
export function loadVoiceBindings(): Record<string, VoiceBinding> {
    const stored = readJson<unknown>(VOICE_BINDINGS_KEY);
    const result: Record<string, VoiceBinding> = {};
    if (isRecord(stored)) {
        for (const [characterId, value] of Object.entries(stored)) {
            if (!isRecord(value)) continue;
            // 自己写进去的永远是字符串；数字也认，免得旧数据或别的入口写法不同就被丢掉。
            const voiceId = typeof value.voiceId === "number" && Number.isFinite(value.voiceId) ? String(value.voiceId) : value.voiceId;
            if (typeof voiceId !== "string" || !voiceId) continue;
            result[characterId] = {
                voiceId,
                title: typeof value.title === "string" ? value.title : "",
                updatedAt: Number(value.updatedAt) || 0,
            };
        }
    }
    return result;
}

export function saveVoiceBinding(characterId: string, binding: VoiceBinding): Record<string, VoiceBinding> {
    const next = { ...loadVoiceBindings(), [characterId]: binding };
    writeJson(VOICE_BINDINGS_KEY, next);
    return next;
}

export function removeVoiceBinding(characterId: string): Record<string, VoiceBinding> {
    const next = { ...loadVoiceBindings() };
    delete next[characterId];
    writeJson(VOICE_BINDINGS_KEY, next);
    return next;
}

export function listStudioWorks(): StudioWork[] {
    const stored = readJson<unknown>(WORKS_KEY);
    if (!Array.isArray(stored)) return [];
    return stored.filter(isRecord).flatMap((item) => {
        if (typeof item.id !== "string" || typeof item.mediaRef !== "string" || !item.mediaRef) return [];
        return [{
            id: item.id,
            kind: item.kind === "original" ? "original" as const : "cover" as const,
            title: String(item.title || "未命名"),
            characterId: String(item.characterId || ""),
            characterName: String(item.characterName || ""),
            note: String(item.note || ""),
            createdAt: Number(item.createdAt) || 0,
            mediaRef: item.mediaRef,
            mime: String(item.mime || "audio/mpeg"),
            extension: String(item.extension || ".mp3"),
            byteLength: Number(item.byteLength) || 0,
            coverRef: typeof item.coverRef === "string" && item.coverRef ? item.coverRef : undefined,
            coverMime: typeof item.coverMime === "string" && item.coverMime ? item.coverMime : undefined,
            coverPrompt: typeof item.coverPrompt === "string" && item.coverPrompt ? item.coverPrompt : undefined,
            coverManual: item.coverManual === true ? true : undefined,
            lyrics: typeof item.lyrics === "string" && item.lyrics ? item.lyrics : undefined,
            source: item.source === "haimian" ? "haimian" as const : undefined,
            sourceId: typeof item.sourceId === "string" && item.sourceId ? item.sourceId : undefined,
            sourceVid: typeof item.sourceVid === "string" && item.sourceVid ? item.sourceVid : undefined,
        }];
    }).sort((a, b) => b.createdAt - a.createdAt);
}

function writeWorks(works: StudioWork[]): void {
    writeJson(WORKS_KEY, works);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("music-studio-works-updated"));
}

/** 成品的扩展名：优先看响应头，其次看链接后缀；默认 mp3。 */
export function audioExtensionFor(mimeType: string, url: string): string {
    const mime = mimeType.toLowerCase();
    if (mime.includes("wav")) return ".wav";
    if (mime.includes("ogg")) return ".ogg";
    if (mime.includes("flac")) return ".flac";
    if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return ".m4a";
    const fromUrl = /\.([a-z0-9]{2,5})(?:[?#]|$)/i.exec(url)?.[1]?.toLowerCase();
    if (fromUrl && ["wav", "mp3", "ogg", "flac", "m4a"].includes(fromUrl)) return `.${fromUrl}`;
    return ".mp3";
}

/** 成品落库：音频进本机媒体库，信息进列表。任务完成后必须立刻调用，因为成品链接有时效。 */
export async function addStudioWork(input: {
    kind: StudioWork["kind"];
    title: string;
    character: { id: string; name: string };
    note: string;
    audio: Blob;
    url: string;
    lyrics?: string;
    id?: string;
    createdAt?: number;
    source?: StudioWork["source"];
    sourceId?: string;
    sourceVid?: string;
}): Promise<StudioWork> {
    const mime = input.audio.type || "audio/mpeg";
    const mediaRef = await storeMediaBlob(input.audio, mime, "audio");
    await retainMediaRef(mediaRef, WORK_MEDIA_OWNER);
    const work: StudioWork = {
        id: input.id?.trim() || `work-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        kind: input.kind,
        title: input.title.trim() || "未命名",
        characterId: input.character.id,
        characterName: input.character.name,
        note: input.note.trim(),
        createdAt: input.createdAt && Number.isFinite(input.createdAt) && input.createdAt > 0 ? input.createdAt : Date.now(),
        mediaRef,
        mime,
        extension: audioExtensionFor(mime, input.url),
        byteLength: input.audio.size,
        lyrics: input.lyrics?.trim() || undefined,
        source: input.source,
        sourceId: input.sourceId,
        sourceVid: input.sourceVid,
    };
    writeWorks([work, ...listStudioWorks().filter((item) => item.id !== work.id)]);
    return work;
}

/** 同步时更新已有作品的文字/封面等元数据，不动音频文件本身。 */
export function updateStudioWorkMetadata(workId: string, patch: Partial<Pick<StudioWork, "kind" | "title" | "characterId" | "characterName" | "note" | "lyrics" | "createdAt" | "source" | "sourceId" | "sourceVid">>): StudioWork | null {
    const works = listStudioWorks();
    const target = works.find((work) => work.id === workId);
    if (!target) return null;
    const next: StudioWork = { ...target, ...patch };
    writeWorks(works.map((work) => work.id === workId ? next : work));
    return next;
}

export async function removeStudioWork(workId: string): Promise<void> {
    const works = listStudioWorks();
    const target = works.find((work) => work.id === workId);
    writeWorks(works.filter((work) => work.id !== workId));
    if (target) {
        await deleteMediaRef(target.mediaRef, { force: true });
        if (target.coverRef) {
            await releaseMediaRef(target.coverRef, `${WORK_MEDIA_OWNER}:${workId}`);
            await deleteMediaRef(target.coverRef);
        }
    }
}

export async function loadStudioWorkAudio(work: StudioWork): Promise<Blob | null> {
    const stored = await loadMediaBlob(work.mediaRef);
    return stored?.blob ?? null;
}

/** 把角色生成的专辑封面挂到作品上；旧封面在换图后同步清理。 */
export async function saveStudioWorkCover(workId: string, input: { blob: Blob; mimeType: string; prompt: string; manual?: boolean }): Promise<StudioWork | null> {
    const works = listStudioWorks();
    const target = works.find((work) => work.id === workId);
    if (!target) return null;
    const mimeType = input.mimeType || "image/png";
    const coverRef = await storeMediaBlob(input.blob, mimeType, "image");
    const owner = `${WORK_MEDIA_OWNER}:${workId}`;
    await retainMediaRef(coverRef, owner);
    const coverManual = input.manual ?? /用户/.test(input.prompt || "");
    const next: StudioWork = { ...target, coverRef, coverMime: mimeType, coverPrompt: input.prompt, coverManual };
    writeWorks(works.map((work) => work.id === workId ? next : work));
    // 图片按内容去重，可能和别处共用同一条媒体记录；只释放本作品的引用，再交给通用清理判断。
    if (target.coverRef && target.coverRef !== coverRef) {
        await releaseMediaRef(target.coverRef, owner);
        await deleteMediaRef(target.coverRef);
    }
    return next;
}

export async function loadStudioWorkCover(work: StudioWork): Promise<Blob | null> {
    if (!work.coverRef) return null;
    const stored = await loadMediaBlob(work.coverRef);
    return stored?.blob ?? null;
}

/** 删除作品封面但保留作品音频与作品记录。 */
export async function removeStudioWorkCover(workId: string): Promise<StudioWork | null> {
    const works = listStudioWorks();
    const target = works.find((work) => work.id === workId);
    if (!target) return null;
    if (!target.coverRef) return target;
    const next: StudioWork = { ...target, coverRef: undefined, coverMime: undefined, coverPrompt: undefined, coverManual: undefined };
    writeWorks(works.map((work) => work.id === workId ? next : work));
    const owner = `${WORK_MEDIA_OWNER}:${workId}`;
    await releaseMediaRef(target.coverRef, owner);
    await deleteMediaRef(target.coverRef);
    return next;
}

/**
 * 把任意编码的语音转成单声道 16 位 WAV。平台克隆音色要求干声 WAV，
 * 这里只做解码和混单声道，不加任何效果。
 */
export async function toMonoWavBlob(blob: Blob): Promise<Blob> {
    const decoded = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(await blob.arrayBuffer());
    const frames = decoded.length;
    const mono = new Float32Array(frames);
    const first = decoded.getChannelData(0);
    for (let frame = 0; frame < frames; frame += 1) {
        let sum = first[frame];
        for (let channel = 1; channel < decoded.numberOfChannels; channel += 1) sum += decoded.getChannelData(channel)[frame];
        mono[frame] = sum / decoded.numberOfChannels;
    }
    const bytes = new ArrayBuffer(44 + frames * 2);
    const view = new DataView(bytes);
    const write = (offset: number, text: string) => {
        for (let index = 0; index < text.length; index += 1) view.setUint8(offset + index, text.charCodeAt(index));
    };
    write(0, "RIFF");
    view.setUint32(4, 36 + frames * 2, true);
    write(8, "WAVE");
    write(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, decoded.sampleRate, true);
    view.setUint32(28, decoded.sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, "data");
    view.setUint32(40, frames * 2, true);
    for (let frame = 0; frame < frames; frame += 1) {
        const sample = Math.max(-1, Math.min(1, mono[frame]));
        view.setInt16(44 + frame * 2, Math.round(sample < 0 ? sample * 0x8000 : sample * 0x7fff), true);
    }
    return new Blob([bytes], { type: "audio/wav" });
}
