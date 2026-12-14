"use client";

import { useEffect } from "react";

// 部署更新后，停留在旧页面（或 WebView 里缓存的旧 HTML）的客户端会去请求
// 已被替换掉的 /_next/static/chunks/*.js，抛出 ChunkLoadError，表现为白屏或
// 点了没反应的按钮。这里统一兜底：捕获后自动重载一次；若重载后仍然失败，
// 说明 Service Worker 缓存里也是旧快照，就注销 SW 并清掉 PWA 缓存再重载。
const RELOAD_KEY = "float:chunk-reload-at";
const RELOAD_COOLDOWN_MS = 20 * 1000;
const CACHE_PREFIX = "ai-phone-pwa-";

function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const candidate = error as { name?: string; message?: string };
  if (candidate.name === "ChunkLoadError") return true;
  const message = candidate.message || String(error);
  return (
    /Loading chunk [\w-]+ failed/i.test(message) ||
    /Loading CSS chunk/i.test(message) ||
    /Failed to fetch dynamically imported module/i.test(message) ||
    /error loading dynamically imported module/i.test(message)
  );
}

function recentlyReloaded(): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) || 0);
    return Boolean(last) && Date.now() - last < RELOAD_COOLDOWN_MS;
  } catch {
    return false;
  }
}

function markReload() {
  try {
    window.sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // 隐私模式下 sessionStorage 不可用，忽略
  }
}

async function clearStaleCaches() {
  try {
    if ("serviceWorker" in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
  } catch {
    // 忽略：拿不到注册表也不影响下面的缓存清理
  }
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith(CACHE_PREFIX)).map((key) => caches.delete(key))
      );
    }
  } catch {
    // 忽略
  }
}

async function recover() {
  if (recentlyReloaded()) {
    await clearStaleCaches();
  }
  markReload();
  window.location.reload();
}

export function ChunkLoadRecovery() {
  useEffect(() => {
    let timer: number | undefined;

    const schedule = () => {
      // 合并同一批并发失败的多个 chunk，只重载一次
      if (timer !== undefined) return;
      timer = window.setTimeout(() => {
        timer = undefined;
        void recover();
      }, 600);
    };

    const onError = (event: ErrorEvent) => {
      if (isChunkLoadError(event.error) || isChunkLoadError(event.message)) schedule();
    };

    const onRejection = (event: PromiseRejectionEvent) => {
      if (isChunkLoadError(event.reason)) schedule();
    };

    window.addEventListener("error", onError, true);
    window.addEventListener("unhandledrejection", onRejection);

    return () => {
      if (timer !== undefined) window.clearTimeout(timer);
      window.removeEventListener("error", onError, true);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);

  return null;
}