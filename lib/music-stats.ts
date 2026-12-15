// lib/music-stats.ts
// 本机听歌统计：给播放列表显示播放次数，也给设备感知提供「正在听什么、听了几次」。
// 只存歌名/歌手/次数/时间，不存音频；所有播放器（本地曲库、角色作品、在线歌曲）共用。

import { kvGet, kvSet } from "./kv-db";
import type { MusicTrack } from "./music-storage";

const STATS_KEY = "ai_phone_music_play_stats_v1";
const NOW_KEY = "ai_phone_music_now_playing_v1";
const MAX_STATS = 200;

export type MusicPlayStat = {
    id: string;
    title: string;
    artist: string;
    playCount: number;
    lastPlayedAt: string;
};

export type MusicNowPlaying = {
    id: string;
    title: string;
    artist: string;
    playing: boolean;
    positionSec: number;
    durationSec: number;
    updatedAt: number;
};

export type MusicListeningSnapshot = {
    nowPlaying: MusicNowPlaying | null;
    topTracks: MusicPlayStat[];
};

function loadStatsMap(): Record<string, MusicPlayStat> {
    try {
        const raw = kvGet(STATS_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, Partial<MusicPlayStat>>;
        if (!parsed || typeof parsed !== "object") return {};
        const out: Record<string, MusicPlayStat> = {};
        for (const [id, item] of Object.entries(parsed)) {
            if (!id || !item || typeof item !== "object") continue;
            out[id] = {
                id,
                title: String(item.title || "未命名"),
                artist: String(item.artist || ""),
                playCount: Math.max(0, Number(item.playCount) || 0),
                lastPlayedAt: typeof item.lastPlayedAt === "string" ? item.lastPlayedAt : "",
            };
        }
        return out;
    } catch {
        return {};
    }
}

function saveStatsMap(map: Record<string, MusicPlayStat>): void {
    try {
        const entries = Object.values(map)
            .sort((a, b) => (b.lastPlayedAt || "").localeCompare(a.lastPlayedAt || "") || b.playCount - a.playCount)
            .slice(0, MAX_STATS);
        kvSet(STATS_KEY, JSON.stringify(Object.fromEntries(entries.map((item) => [item.id, item]))));
    } catch { /* 统计写不进时不阻塞播放 */ }
}

/** 记一次有效收听（播放器已听过半首/30 秒阈值才会调用）。 */
export function recordMusicPlay(track: MusicTrack): MusicPlayStat | null {
    if (!track?.id) return null;
    const map = loadStatsMap();
    const previous = map[track.id];
    const base = Math.max(previous?.playCount || 0, Number(track.playCount) || 0);
    const stat: MusicPlayStat = {
        id: track.id,
        title: track.title || previous?.title || "未命名",
        artist: track.artist || previous?.artist || "",
        playCount: base + 1,
        lastPlayedAt: new Date().toISOString(),
    };
    map[track.id] = stat;
    saveStatsMap(map);
    return stat;
}

export function loadMusicPlayStats(): MusicPlayStat[] {
    return Object.values(loadStatsMap())
        .filter((item) => item.playCount > 0)
        .sort((a, b) => b.playCount - a.playCount || (b.lastPlayedAt || "").localeCompare(a.lastPlayedAt || ""));
}

export function getTrackPlayCount(trackId: string): number {
    if (!trackId) return 0;
    return loadStatsMap()[trackId]?.playCount || 0;
}

export function getTrackPlayStat(trackId: string): MusicPlayStat | null {
    if (!trackId) return null;
    return loadStatsMap()[trackId] || null;
}

export function writeNowPlaying(snapshot: MusicNowPlaying | null): void {
    try {
        if (!snapshot) {
            kvSet(NOW_KEY, "");
        } else {
            kvSet(NOW_KEY, JSON.stringify(snapshot));
        }
    } catch { /* 忽略 */ }
}

export function getNowPlaying(): MusicNowPlaying | null {
    try {
        const raw = kvGet(NOW_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<MusicNowPlaying>;
        if (!parsed || typeof parsed.title !== "string" || !parsed.title.trim()) return null;
        return {
            id: String(parsed.id || ""),
            title: parsed.title,
            artist: String(parsed.artist || ""),
            playing: parsed.playing === true,
            positionSec: Math.max(0, Number(parsed.positionSec) || 0),
            durationSec: Math.max(0, Number(parsed.durationSec) || 0),
            updatedAt: Number(parsed.updatedAt) || 0,
        };
    } catch {
        return null;
    }
}

/** 给设备感知读的快照：正在播放（或刚暂停）的曲目 + 播放次数最多的几首。 */
export function readMusicListening(): MusicListeningSnapshot | null {
    const nowPlaying = getNowPlaying();
    const topTracks = loadMusicPlayStats().slice(0, 5);
    if (!nowPlaying && topTracks.length === 0) return null;
    return { nowPlaying, topTracks };
}
