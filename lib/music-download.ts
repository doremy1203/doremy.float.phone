// lib/music-download.ts
// 从本地曲库 / 播放队列 / 角色作品导出音频。即使作品记录已删除，只要播放队列里
// 还留着 track.id，就还能从 IndexedDB 的音频库（或作品媒体文件）取回文件下载。

import { downloadFile } from "./download-utils";
import { getAudioBlob, type MusicTrack } from "./music-storage";
import { listStudioWorks, loadStudioWorkAudio, audioExtensionFor } from "./music-studio-library";

function extensionFor(track: MusicTrack, blob: Blob): string {
    const mime = (blob.type || "").toLowerCase();
    if (mime.includes("wav")) return ".wav";
    if (mime.includes("ogg")) return ".ogg";
    if (mime.includes("flac")) return ".flac";
    if (mime.includes("mp4") || mime.includes("m4a") || mime.includes("aac")) return ".m4a";
    if (mime.includes("mpeg") || mime.includes("mp3")) return ".mp3";
    if (track.id.startsWith("studio-")) {
        const work = listStudioWorks().find((item) => `studio-${item.id}` === track.id);
        if (work?.extension) return work.extension;
    }
    return ".mp3";
}

export async function loadTrackAudioBlob(track: MusicTrack): Promise<{ blob: Blob; source: "library" | "work" | "none" }> {
    const blob = await getAudioBlob(track.id);
    if (blob) return { blob, source: "library" };
    if (track.id.startsWith("studio-")) {
        const work = listStudioWorks().find((item) => `studio-${item.id}` === track.id);
        if (work) {
            const workBlob = await loadStudioWorkAudio(work);
            if (workBlob) return { blob: workBlob, source: "work" };
        }
    }
    return { blob: new Blob(), source: "none" };
}

export async function downloadMusicTrack(track: MusicTrack): Promise<{ ok: boolean; message: string }> {
    if (track.id.startsWith("netease_")) {
        return { ok: false, message: "在线歌曲没有本地音频文件，暂不支持下载" };
    }
    try {
        const { blob, source } = await loadTrackAudioBlob(track);
        if (source === "none" || !blob.size) {
            return { ok: false, message: "这首歌的本地音频文件已经找不到了" };
        }
        const safeTitle = (track.title || "music").replace(/[\\/:*?"<>|]/g, "_");
        const filename = `${safeTitle}${extensionFor(track, blob)}`;
        await downloadFile(blob, filename);
        return { ok: true, message: `已开始下载《${track.title}》` };
    } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : "下载失败" };
    }
}

/** 供作品页使用：已知作品音频 Blob 时直接下载。 */
export async function downloadWorkAudio(work: { title: string; extension?: string; mime?: string }, blob: Blob): Promise<boolean> {
    const mime = (blob.type || work.mime || "").toLowerCase();
    const ext = work.extension || audioExtensionFor(mime, "");
    const safeTitle = (work.title || "music").replace(/[\\/:*?"<>|]/g, "_");
    await downloadFile(blob, `${safeTitle}${ext}`);
    return true;
}
