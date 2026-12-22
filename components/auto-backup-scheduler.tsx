"use client";

import { useEffect } from "react";
import { isFloatShell } from "@/lib/download-utils";
import {
    AUTO_BACKUP_ACTIVITY_EVENT,
    addAutoBackupActiveTime,
    isAutoBackupDue,
    loadAutoBackupState,
    runAutoBackup,
} from "@/lib/auto-backup";

const TICK_MS = 10_000;
const MAX_DELTA_MS = 60_000;
const PERSIST_INTERVAL_MS = 30_000;

/**
 * 壳内自动备份调度：
 * - 三种触发方式（按活动次数 / 时间间隔 / 前台使用时长）都在这里统一检查；
 * - 只有「按前台使用时长」需要在可见时累计，切后台 / 锁屏不计；
 * - 「按活动次数」由聊天消息和 AI 调用直接通知（AUTO_BACKUP_ACTIVITY_EVENT），
 *   所以即使 Float 在后台、页面不可见，只要数据还在产生也会触发备份；
 * - 备份成功后所有累计清零，重新开始计数。
 */
export function AutoBackupScheduler() {
    useEffect(() => {
        if (!isFloatShell()) return;
        let disposed = false;
        let busy = false;
        let pendingMs = 0;
        let lastTickAt = Date.now();
        let lastPersistAt = Date.now();
        const isVisible = () => document.visibilityState === "visible";
        let wasVisible = isVisible();

        const accumulate = (now: number) => {
            // 用上一次检查时记录的 wasVisible：visibilitychange 触发时 isVisible() 已经变成 false，
            // 但刚才这段前台时间仍然要算进去。
            if (wasVisible) {
                const delta = now - lastTickAt;
                if (delta > 0) pendingMs += Math.min(delta, MAX_DELTA_MS);
            }
            lastTickAt = now;
            wasVisible = isVisible();
        };

        const flush = () => {
            if (pendingMs < 1000) return;
            addAutoBackupActiveTime(pendingMs);
            pendingMs = 0;
            lastPersistAt = Date.now();
        };

        const check = async (reason: string) => {
            if (disposed || busy) return;
            const now = Date.now();
            accumulate(now);
            const state = loadAutoBackupState();
            const reached = state.activeMsSinceBackup + pendingMs >= state.activeMinutes * 60_000;
            if (reached || (pendingMs >= 1000 && now - lastPersistAt >= PERSIST_INTERVAL_MS)) flush();
            const latest = loadAutoBackupState();
            if (!isAutoBackupDue(latest, now)) return;
            busy = true;
            try {
                await runAutoBackup({ reason });
            } finally {
                busy = false;
                lastTickAt = Date.now();
                wasVisible = isVisible();
            }
        };

        const onVisibility = () => {
            if (disposed) return;
            if (isVisible()) {
                wasVisible = true;
                lastTickAt = Date.now();
                void check("visible");
            } else {
                accumulate(Date.now());
                flush();
            }
        };

        // 按活动次数触发时不依赖页面是否可见：后台消息 / AI 调用产生活动后直接检查。
        const onActivity = () => { void check("activity"); };
        const firstTimer = window.setTimeout(() => { void check("startup"); }, 10_000);
        const interval = window.setInterval(() => {
            if (disposed) return;
            // 时间间隔 / 活动次数模式在后台也需要检查；前台时长模式只有可见时才会累计。
            void check(isVisible() ? "active-time" : "timer");
        }, TICK_MS);
        const onNativeTrigger = () => { void check("native-alarm"); };
        window.addEventListener(AUTO_BACKUP_ACTIVITY_EVENT, onActivity);
        window.addEventListener("floatphone-auto-backup", onNativeTrigger);
        document.addEventListener("visibilitychange", onVisibility);

        return () => {
            disposed = true;
            accumulate(Date.now());
            flush();
            window.clearTimeout(firstTimer);
            window.clearInterval(interval);
            window.removeEventListener(AUTO_BACKUP_ACTIVITY_EVENT, onActivity);
            window.removeEventListener("floatphone-auto-backup", onNativeTrigger);
            document.removeEventListener("visibilitychange", onVisibility);
        };
    }, []);

    return null;
}
