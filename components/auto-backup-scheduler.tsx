"use client";

import { useEffect } from "react";
import { isFloatShell } from "@/lib/download-utils";
import { runAutoBackup } from "@/lib/auto-backup";

/**
 * 壳内自动备份调度：
 * - 启动后等待页面稳定，到期就备份；
 * - 页面运行期间每 30 分钟检查一次；
 * - 原生 AlarmManager 到点时会派发 floatphone-auto-backup 事件。
 * 数据只有打开 App 才会变化，因此即使原生闹钟到点时进程不在，下次启动也会补做。
 */
export function AutoBackupScheduler() {
    useEffect(() => {
        if (!isFloatShell()) return;
        let disposed = false;
        const check = (reason: string) => {
            if (disposed || document.visibilityState === "hidden") return;
            void runAutoBackup({ reason });
        };
        const onNativeTrigger = () => check("native-alarm");
        const onVisible = () => {
            if (document.visibilityState === "visible") check("visible");
        };

        const firstTimer = window.setTimeout(() => check("startup"), 45_000);
        const interval = window.setInterval(() => check("timer"), 30 * 60_000);
        window.addEventListener("floatphone-auto-backup", onNativeTrigger);
        document.addEventListener("visibilitychange", onVisible);

        return () => {
            disposed = true;
            window.clearTimeout(firstTimer);
            window.clearInterval(interval);
            window.removeEventListener("floatphone-auto-backup", onNativeTrigger);
            document.removeEventListener("visibilitychange", onVisible);
        };
    }, []);

    return null;
}
