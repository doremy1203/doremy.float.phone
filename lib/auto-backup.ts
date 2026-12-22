// lib/auto-backup.ts
// 壳内定时自动备份：网页生成完整备份 zip，经 Android 原生分块写入系统 Download 目录。
// 只清理自己的 ai-phone-backup-auto-* 文件，手动导出的备份永远不碰。
//
// 支持三种触发方式（用户可选，互相保留）：
// 1. activity（默认）：累计产生足够多的聊天消息 + AI 调用后触发；后台运行也会计数。
// 2. time：距上次成功备份超过设定小时数后触发（旧的墙上时钟方式）。
// 3. active：累计 Float 在前台被使用的时长满设定分钟数后触发（切后台 / 锁屏不计时）。

import { hydrateKvDb, kvGet, kvSet } from "./kv-db";
import { isFloatShell, pruneAutoBackupsInFloatShell, saveBlobToDownloadsInShell } from "./download-utils";

const AUTO_BACKUP_KEY = "ai_phone_auto_backup_v1";
export const AUTO_BACKUP_ACTIVITY_EVENT = "floatphone-auto-backup-activity";
export type AutoBackupTriggerMode = "activity" | "time" | "active";
export const DEFAULT_TRIGGER_MODE: AutoBackupTriggerMode = "activity";
export const DEFAULT_ACTIVITY_COUNT = 100;
const MIN_ACTIVITY_COUNT = 5;
const MAX_ACTIVITY_COUNT = 5000;
const DEFAULT_INTERVAL_HOURS = 24;
const DEFAULT_ACTIVE_MINUTES = 60;
const MIN_ACTIVE_MINUTES = 5;
const MAX_ACTIVE_MINUTES = 480;
const MAX_ACTIVE_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_ACTIVITY_COUNTER = 1_000_000;
const DEFAULT_KEEP = 3;
const RETRY_COOLDOWN_MS = 60 * 60 * 1000;
const STALE_RUNNING_MS = 15 * 60 * 1000;

export type AutoBackupState = {
    enabled: boolean;
    /** 选择哪一种触发方式；三种都保留，可随时切换。 */
    triggerMode: AutoBackupTriggerMode;
    /** 累计活动次数阈值：聊天消息 + AI 调用。 */
    activityCount: number;
    /** 距离上次成功备份以来累计的活动次数（消息 + AI 调用）。 */
    activitySinceBackup: number;
    messagesSinceBackup: number;
    aiCallsSinceBackup: number;
    /** 按时间间隔触发时的间隔小时数。 */
    intervalHours: number;
    /** 按前台使用时长触发时的分钟数。 */
    activeMinutes: number;
    /** 距上次成功备份以来，Float 在前台被使用的累计毫秒数。 */
    activeMsSinceBackup: number;
    keep: number;
    lastBackupAt: number;
    lastAttemptAt: number;
    lastStatus: "idle" | "running" | "success" | "error";
    lastError?: string;
    lastFile?: string;
};

export type AutoBackupResult = {
    ok: boolean;
    skipped?: boolean;
    filename?: string;
    error?: string;
};

const DEFAULT_STATE: AutoBackupState = {
    enabled: true,
    triggerMode: DEFAULT_TRIGGER_MODE,
    activityCount: DEFAULT_ACTIVITY_COUNT,
    activitySinceBackup: 0,
    messagesSinceBackup: 0,
    aiCallsSinceBackup: 0,
    intervalHours: DEFAULT_INTERVAL_HOURS,
    activeMinutes: DEFAULT_ACTIVE_MINUTES,
    activeMsSinceBackup: 0,
    keep: DEFAULT_KEEP,
    lastBackupAt: 0,
    lastAttemptAt: 0,
    lastStatus: "idle",
};

function clampActiveMinutes(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_ACTIVE_MINUTES;
    return Math.max(MIN_ACTIVE_MINUTES, Math.min(MAX_ACTIVE_MINUTES, Math.round(n)));
}

function clampActivityCount(value: unknown): number {
    const n = Number(value);
    if (!Number.isFinite(n)) return DEFAULT_ACTIVITY_COUNT;
    return Math.max(MIN_ACTIVITY_COUNT, Math.min(MAX_ACTIVITY_COUNT, Math.round(n)));
}

function normalizeTriggerMode(value: unknown): AutoBackupTriggerMode {
    return value === "time" || value === "active" || value === "activity" ? value : DEFAULT_TRIGGER_MODE;
}

export function loadAutoBackupState(): AutoBackupState {
    try {
        const raw = kvGet(AUTO_BACKUP_KEY);
        if (!raw) return { ...DEFAULT_STATE };
        const parsed = JSON.parse(raw) as Partial<AutoBackupState>;
        const keep = Number(parsed.keep);
        const activeMs = Number(parsed.activeMsSinceBackup);
        const intervalHours = Number(parsed.intervalHours);
        const messages = Number(parsed.messagesSinceBackup);
        const aiCalls = Number(parsed.aiCallsSinceBackup);
        const activity = Number(parsed.activitySinceBackup);
        const status = parsed.lastStatus === "running" || parsed.lastStatus === "success" || parsed.lastStatus === "error" ? parsed.lastStatus : "idle";
        return {
            enabled: parsed.enabled !== false,
            triggerMode: normalizeTriggerMode(parsed.triggerMode),
            activityCount: clampActivityCount(parsed.activityCount),
            activitySinceBackup: Number.isFinite(activity) ? Math.max(0, Math.min(MAX_ACTIVITY_COUNTER, activity)) : 0,
            messagesSinceBackup: Number.isFinite(messages) ? Math.max(0, Math.min(MAX_ACTIVITY_COUNTER, messages)) : 0,
            aiCallsSinceBackup: Number.isFinite(aiCalls) ? Math.max(0, Math.min(MAX_ACTIVITY_COUNTER, aiCalls)) : 0,
            intervalHours: Number.isFinite(intervalHours) ? Math.max(1, Math.min(168, intervalHours)) : DEFAULT_INTERVAL_HOURS,
            activeMinutes: clampActiveMinutes(parsed.activeMinutes),
            activeMsSinceBackup: Number.isFinite(activeMs) ? Math.max(0, Math.min(MAX_ACTIVE_MS, activeMs)) : 0,
            keep: Number.isFinite(keep) ? Math.max(1, Math.min(10, Math.round(keep))) : DEFAULT_KEEP,
            lastBackupAt: Number(parsed.lastBackupAt) || 0,
            lastAttemptAt: Number(parsed.lastAttemptAt) || 0,
            lastStatus: status,
            lastError: typeof parsed.lastError === "string" ? parsed.lastError : undefined,
            lastFile: typeof parsed.lastFile === "string" ? parsed.lastFile : undefined,
        };
    } catch {
        return { ...DEFAULT_STATE };
    }
}

export function saveAutoBackupState(state: AutoBackupState): void {
    try {
        kvSet(AUTO_BACKUP_KEY, JSON.stringify(state));
    } catch { /* 存不下就等下一次 */ }
}

/** 累计一段前台使用时长（毫秒）并写回状态；返回最新的状态。 */
export function addAutoBackupActiveTime(deltaMs: number): AutoBackupState {
    const state = loadAutoBackupState();
    if (Number.isFinite(deltaMs) && deltaMs > 0) {
        state.activeMsSinceBackup = Math.min(MAX_ACTIVE_MS, state.activeMsSinceBackup + deltaMs);
        saveAutoBackupState(state);
    }
    return state;
}

/**
 * 记录一次数据活动（聊天消息 / AI 调用），用于「按活动次数」自动备份。
 * 即使 Float 在后台运行，只要消息或 AI 调用还在发生，这个计数就会继续走。
 */
export function noteAutoBackupActivity(kind: "message" | "ai", count = 1): void {
    if (typeof window === "undefined") return;
    const state = loadAutoBackupState();
    const amount = Number.isFinite(count) && count > 0 ? Math.round(count) : 1;
    if (kind === "message") state.messagesSinceBackup = Math.min(MAX_ACTIVITY_COUNTER, state.messagesSinceBackup + amount);
    else state.aiCallsSinceBackup = Math.min(MAX_ACTIVITY_COUNTER, state.aiCallsSinceBackup + amount);
    state.activitySinceBackup = Math.min(MAX_ACTIVITY_COUNTER, state.messagesSinceBackup + state.aiCallsSinceBackup);
    saveAutoBackupState(state);
    window.dispatchEvent(new CustomEvent(AUTO_BACKUP_ACTIVITY_EVENT));
}

export function isAutoBackupDue(state: AutoBackupState, now = Date.now()): boolean {
    if (!state.enabled) return false;
    if (state.lastStatus === "running" && now - state.lastAttemptAt < STALE_RUNNING_MS) return false;
    if (state.lastAttemptAt > state.lastBackupAt && now - state.lastAttemptAt < RETRY_COOLDOWN_MS) return false;
    if (state.triggerMode === "time") {
        return state.lastBackupAt <= 0 || now - state.lastBackupAt >= state.intervalHours * 3600_000;
    }
    if (state.triggerMode === "active") {
        return state.activeMsSinceBackup >= state.activeMinutes * 60_000;
    }
    return state.activitySinceBackup >= state.activityCount;
}

export function formatAutoBackupTime(ms: number): string {
    if (!ms) return "还未备份";
    try {
        return new Date(ms).toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
    } catch {
        return new Date(ms).toISOString();
    }
}

let running = false;
let runningPromise: Promise<AutoBackupResult> | null = null;

/**
 * 执行一次自动备份。默认只在到期时运行；force=true 可跳过间隔检查（仍要求壳环境）。
 * 生成的是完整备份（含媒体与云连接信息），写入 Download 后自动清理多余的自动备份。
 */
export function runAutoBackup(options: { force?: boolean; reason?: string } = {}): Promise<AutoBackupResult> {
    if (runningPromise) return runningPromise;
    runningPromise = (async (): Promise<AutoBackupResult> => {
        if (!isFloatShell()) return { ok: false, skipped: true };
        await hydrateKvDb().catch(() => {});
        let state = loadAutoBackupState();
        const now = Date.now();
        if (!options.force && !isAutoBackupDue(state, now)) return { ok: true, skipped: true };
        if (running) return { ok: true, skipped: true };
        running = true;
        state = { ...state, lastStatus: "running", lastAttemptAt: now, lastError: undefined };
        saveAutoBackupState(state);
        try {
            const { createBackupBlob } = await import("./data-management/backup");
            const { blob, manifest, warnings } = await createBackupBlob(undefined, {
                includeCloudCredentials: true,
            });
            if (!manifest.totalRecords || blob.size <= 0) {
                throw new Error("当前没有可备份的数据，已跳过自动备份");
            }
            const stamp = manifest.createdAt.replace(/[:.]/g, "-").slice(0, 19);
            const filename = `ai-phone-backup-auto-${stamp}.zip`;
            const saved = await saveBlobToDownloadsInShell(blob, filename);
            if (!saved) throw new Error("当前 APK 不支持壳内分块保存，请更新悬浮壳");
            const pruned = pruneAutoBackupsInFloatShell(state.keep);
            state = {
                ...state,
                lastStatus: "success",
                lastBackupAt: Date.now(),
                // 这一轮重新累计：时长、活动次数全部清零。
                activeMsSinceBackup: 0,
                activitySinceBackup: 0,
                messagesSinceBackup: 0,
                aiCallsSinceBackup: 0,
                lastFile: filename,
                lastError: undefined,
            };
            saveAutoBackupState(state);
            if (typeof window !== "undefined") {
                window.dispatchEvent(new CustomEvent("app-global-notice", {
                    detail: {
                        kind: "success",
                        message: `自动备份完成：${filename}${warnings.length ? `（${warnings.length} 条提醒）` : ""}${pruned > 0 ? `，已清理 ${pruned} 份旧自动备份` : ""}`,
                        at: Date.now(),
                    },
                }));
            }
            return { ok: true, filename };
        } catch (error) {
            const message = error instanceof Error ? error.message : "自动备份失败";
            state = { ...state, lastStatus: "error", lastAttemptAt: Date.now(), lastError: message };
            saveAutoBackupState(state);
            console.warn("[auto-backup] failed:", message);
            return { ok: false, error: message };
        } finally {
            running = false;
        }
    })().finally(() => {
        runningPromise = null;
    });
    return runningPromise;
}
