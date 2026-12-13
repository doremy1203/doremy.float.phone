"use client";

/**
 * 壳端 HTTP 兜底（window.AndroidShell.fetchUrl）。
 * 仅在 APK 里可用；同步桥调用会短暂阻塞页面，调用前先让 loading 状态渲染出来。
 */

export type ShellFetchResult = {
    ok: boolean;
    status?: number;
    contentType?: string;
    body?: string;
    error?: string;
};

export function shellFetchUrl(url: string): ShellFetchResult | null {
    if (typeof window === "undefined") return null;
    const api = (window as unknown as { AndroidShell?: { fetchUrl?: (url: string) => string } }).AndroidShell;
    if (!api || typeof api.fetchUrl !== "function") return null;
    try {
        const parsed = JSON.parse(api.fetchUrl(url) || "{}") as ShellFetchResult;
        return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
        return null;
    }
}
