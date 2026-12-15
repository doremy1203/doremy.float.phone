// lib/music-studio-cover-sync.ts
// 音乐 App 曲库里的作品曲目（id = studio-${work.id}）与作品库封面保持同步。
// 曲库换封面时回写到作品库；创作页/海绵同步换封面时同步到曲库曲目，避免播放时又被旧封面盖回去。

import { loadAllTracks, updateTrackMeta } from "./music-storage";
import {
    listStudioWorks,
    loadStudioWorkCover,
    saveStudioWorkCover,
    type StudioWork,
} from "./music-studio-library";

function blobToDataUrl(blob: Blob): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => reject(reader.error || new Error("封面读取失败"));
        reader.readAsDataURL(blob);
    });
}

async function dataUrlToBlob(dataUrl: string): Promise<Blob> {
    const response = await fetch(dataUrl);
    return response.blob();
}

/** 作品封面变化后，把新封面同步到曲库里对应的 studio 曲目。 */
export async function syncWorkCoverToLibraryTrack(work: StudioWork): Promise<void> {
    const trackId = `studio-${work.id}`;
    const existing = (await loadAllTracks()).find((track) => track.id === trackId);
    if (!existing) return;
    if (!work.coverRef) {
        if (existing.coverUrl || existing.coverManual) {
            await updateTrackMeta(trackId, { coverUrl: undefined, coverManual: false });
        }
        return;
    }
    const blob = await loadStudioWorkCover(work);
    if (!blob) return;
    const coverUrl = await blobToDataUrl(blob);
    const coverManual = Boolean(work.coverManual);
    if (existing.coverUrl === coverUrl && Boolean(existing.coverManual) === coverManual) return;
    await updateTrackMeta(trackId, { coverUrl, coverManual });
}

/**
 * 在曲库列表里给曲目换封面时，如果它是角色作品（studio-${work.id}），
 * 同步回作品库的封面，作品页/下次播放就不会还是旧封面。
 */
export async function applyLibraryCoverToStudioWork(trackId: string, coverDataUrl: string): Promise<StudioWork | null> {
    if (!trackId.startsWith("studio-")) return null;
    const workId = trackId.slice("studio-".length);
    const work = listStudioWorks().find((item) => item.id === workId);
    if (!work) return null;
    const blob = await dataUrlToBlob(coverDataUrl);
    return saveStudioWorkCover(workId, {
        blob,
        mimeType: blob.type || "image/jpeg",
        prompt: "用户替换的专辑封面",
        manual: true,
    });
}
