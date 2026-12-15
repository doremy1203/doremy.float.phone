"use client";

/**
 * 壳端本地音乐桥（window.AndroidShell 由壳注入，仅 APK 环境可用）。
 * 能力：MediaStore 搜歌 / 内置播放器播放暂停续播 / 拉起第三方音乐应用搜索。
 */

export type ShellLocalTrack = {
    title: string;
    artist: string;
    album: string;
    path: string;
    duration: number;
};

type ShellMusicBridge = {
    listLocalMusic?: (query: string) => string;
    listLocalMusicPage?: (query: string, limit: number, offset: number, random: boolean) => string;
    playLocalMusic?: (path: string, title: string, artist: string, album: string) => string;
    setLocalMusicQueue?: (queueJson: string) => string;
    getLocalMusicState?: () => string;
    pauseLocalMusic?: () => string;
    resumeLocalMusic?: () => string;
    stopLocalMusic?: () => string;
    playFromMusicSearch?: (query: string) => string;
    hasLocalMusicPermission?: () => boolean;
    requestLocalMusicPermission?: () => boolean;
    updateWebMusicSession?: (title: string, artist: string, album: string, durationMs: number, positionMs: number, playing: boolean) => boolean;
    clearWebMusicSession?: () => boolean;
};

function bridge(): ShellMusicBridge | null {
    if (typeof window === "undefined") return null;
    const w = window as unknown as { AndroidShell?: Partial<ShellMusicBridge> };
    const api = w.AndroidShell;
    return api && typeof api.listLocalMusic === "function" ? (api as ShellMusicBridge) : null;
}

export function isShellMusicAvailable(): boolean {
    return bridge() !== null;
}

/** 同步 Web 音乐播放器状态到 Android MediaSession（通知栏、锁屏、蓝牙/耳机媒体键）。 */
export function updateWebMusicSession(input: {
    title: string;
    artist?: string;
    album?: string;
    durationMs: number;
    positionMs: number;
    playing: boolean;
}): boolean {
    const api = bridge();
    if (!api?.updateWebMusicSession) return false;
    try {
        return api.updateWebMusicSession(
            input.title,
            input.artist || "",
            input.album || "",
            Math.max(0, Math.round(input.durationMs)),
            Math.max(0, Math.round(input.positionMs)),
            input.playing,
        );
    } catch {
        return false;
    }
}

export function clearWebMusicSession(): void {
    try { bridge()?.clearWebMusicSession?.(); } catch { /* best effort */ }
}

/** 是否已被允许读取手机里的音频文件。老壳没有这个接口时按可用处理。 */
export function hasLocalMusicPermission(): boolean {
    const api = bridge();
    if (!api) return false;
    if (typeof api.hasLocalMusicPermission !== "function") return true;
    try {
        return Boolean(api.hasLocalMusicPermission());
    } catch {
        return false;
    }
}

/**
 * 确保拿到读取本地音频的权限：没授权就弹系统对话框并轮询等待结果。
 * 权限申请是异步的，所以这里最多等 timeoutMs；超时或拒绝返回 false。
 */
export async function ensureLocalMusicPermission(timeoutMs = 20_000): Promise<boolean> {
    const api = bridge();
    if (!api) return false;
    if (typeof api.hasLocalMusicPermission !== "function" || typeof api.requestLocalMusicPermission !== "function") return true;
    if (hasLocalMusicPermission()) return true;
    try { api.requestLocalMusicPermission(); } catch { return false; }
    const start = Date.now();
    while (Date.now() - start < timeoutMs) {
        await new Promise(resolve => setTimeout(resolve, 400));
        if (hasLocalMusicPermission()) return true;
    }
    return false;
}

export function listLocalMusic(query: string): ShellLocalTrack[] {
    const api = bridge();
    if (!api?.listLocalMusic) return [];
    try {
        const rows = JSON.parse(api.listLocalMusic(query) || "[]") as ShellLocalTrack[];
        return Array.isArray(rows) ? rows.filter(row => row.path) : [];
    } catch {
        return [];
    }
}

export type ShellLocalPage = {
    ok: boolean;
    total: number;
    offset: number;
    limit: number;
    random: boolean;
    tracks: ShellLocalTrack[];
    error?: string;
};

/** 分页/随机浏览本地曲库；total 是匹配到的总曲目数。 */
export function listLocalMusicPage(query = "", limit = 20, offset = 0, random = false): ShellLocalPage {
    const api = bridge();
    const empty: ShellLocalPage = { ok: false, total: 0, offset, limit, random, tracks: [], error: "当前壳不支持本地音乐" };
    if (!api?.listLocalMusicPage) return empty;
    try {
        const parsed = JSON.parse(api.listLocalMusicPage(query, limit, offset, random) || "{}") as Partial<ShellLocalPage> & { tracks?: ShellLocalTrack[] };
        return {
            ok: Boolean(parsed.ok),
            total: Number(parsed.total) || 0,
            offset: Number(parsed.offset) || 0,
            limit: Number(parsed.limit) || limit,
            random: Boolean(parsed.random),
            tracks: Array.isArray(parsed.tracks) ? parsed.tracks.filter(track => Boolean(track?.path)) : [],
            error: typeof parsed.error === "string" ? parsed.error : undefined,
        };
    } catch (error) {
        return { ...empty, error: error instanceof Error ? error.message : String(error) };
    }
}

export function playLocalMusic(path: string, title: string, artist = "", album = ""): { ok: boolean; error?: string } {
    const api = bridge();
    if (!api?.playLocalMusic) return { ok: false, error: "当前壳不支持本地播放" };
    try {
        return JSON.parse(api.playLocalMusic(path, title, artist, album) || "{}");
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}

/** 把当前播放列表交给壳，用于媒体播控的上一首/下一首和自动连播。 */
export function setLocalMusicQueue(tracks: ShellLocalTrack[]): void {
    const api = bridge();
    if (!api?.setLocalMusicQueue) return;
    try { api.setLocalMusicQueue(JSON.stringify(tracks)); } catch { /* best effort */ }
}

export type ShellLocalMusicState = {
    ok: boolean;
    playing: boolean;
    title: string;
    artist: string;
    album: string;
    path: string;
    position: number;
    duration: number;
    index: number;
    total: number;
    error?: string;
};

/** 当前本地播放状态（歌名/歌手/进度/队列位置）。 */
export function getLocalMusicState(): ShellLocalMusicState | null {
    const api = bridge();
    if (!api?.getLocalMusicState) return null;
    try {
        const parsed = JSON.parse(api.getLocalMusicState() || "{}") as Partial<ShellLocalMusicState>;
        return {
            ok: Boolean(parsed.ok),
            playing: Boolean(parsed.playing),
            title: String(parsed.title || ""),
            artist: String(parsed.artist || ""),
            album: String(parsed.album || ""),
            path: String(parsed.path || ""),
            position: Number(parsed.position) || 0,
            duration: Number(parsed.duration) || 0,
            index: Number(parsed.index) || -1,
            total: Number(parsed.total) || 0,
            error: typeof parsed.error === "string" ? parsed.error : undefined,
        };
    } catch {
        return null;
    }
}

export function pauseLocalMusic(): boolean {
    const api = bridge();
    if (!api?.pauseLocalMusic) return false;
    try {
        const parsed = JSON.parse(api.pauseLocalMusic() || "{}") as { ok?: boolean; playing?: boolean };
        return Boolean(parsed.ok) && Boolean(parsed.playing);
    } catch {
        return false;
    }
}

export function resumeLocalMusic(): boolean {
    const api = bridge();
    if (!api?.resumeLocalMusic) return false;
    try {
        const parsed = JSON.parse(api.resumeLocalMusic() || "{}") as { ok?: boolean; resumed?: boolean };
        return Boolean(parsed.ok) && Boolean(parsed.resumed);
    } catch {
        return false;
    }
}

export function stopLocalMusic(): void {
    try { bridge()?.stopLocalMusic?.(); } catch { /* best effort */ }
}

export function playFromMusicSearch(query: string): { ok: boolean; via: "qq" | "system" | "none" } {
    const api = bridge();
    if (!api?.playFromMusicSearch) return { ok: false, via: "none" };
    try {
        return JSON.parse(api.playFromMusicSearch(query) || "{}");
    } catch {
        return { ok: false, via: "none" };
    }
}
