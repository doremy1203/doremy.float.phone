"use client";

import { useEffect } from "react";

/**
 * 请求浏览器/WebView 把本站存储标记为 persistent，降低系统在存储紧张时
 * 主动回收 IndexedDB 的概率。不支持该 API 的环境直接跳过；已持久化时不重复申请。
 */
export function StoragePersistence() {
    useEffect(() => {
        const storage = typeof navigator !== "undefined" ? navigator.storage : undefined;
        if (!storage || typeof storage.persist !== "function") return;
        let cancelled = false;
        const request = async () => {
            try {
                const already = typeof storage.persisted === "function" ? await storage.persisted() : false;
                if (already || cancelled) return;
                const granted = await storage.persist();
                if (!cancelled && !granted) {
                    console.warn("[storage] persistent storage request was not granted");
                }
            } catch (error) {
                console.warn("[storage] persistent storage request failed:", error);
            }
        };
        void request();
        return () => { cancelled = true; };
    }, []);
    return null;
}
