/**
 * 云端调用退避器：失败不再永久暂停，而是按连续失败次数做指数退避。
 *
 * 背景：以前连续失败 5 次就 paused=true，之后所有调用直接短路。对「本来就很薄」
 * 的生活离线推送来说，这等于失败一次就再也不同步快照/不拉回传箱，雪上加霜。
 * 现在按「通道」计数：
 *  · 成功 → 清零
 *  · 失败 1~2 次 → 不延迟，照常重试
 *  · 失败 3 次起 → 依次退避 1/2/4/8/15 分钟，最长 15 分钟
 *  · 永不永久停止；退避到期自动继续，不需要用户手动重试
 *  · 总开关关闭时完全不退避，按原间隔重试
 */
import { kvGet, kvSet } from "@/lib/kv-db";
import { sendBrowserNotification } from "@/lib/browser-notification";
import { isShellEnvironment } from "@/lib/shell-detect";
import { sendShellNotification } from "@/lib/shell-notify";

export type CloudChannel = "life-snapshot" | "push" | "reality-bridge";
export type CloudBreakerState = {
    failures: number;
    /** 历史字段：旧版本用它表示永久熔断；现在恒为 false，仅保留兼容。 */
    paused: boolean;
    /** 这个时间点之前不要发请求；0/undefined 表示立即可发。 */
    nextAttemptAt?: number;
    lastError: string;
    lastAt: number;
};

const KEY = "ai_phone_cloud_breaker_v1";
const ENABLED_KEY = "ai_phone_cloud_breaker_enabled_v1";
/** 仍然保留给诊断页/通知文案使用：第 3 次失败开始退避。 */
export const CLOUD_BREAKER_THRESHOLD = 5;
export const CLOUD_BREAKER_CHANGED_EVENT = "cloud-breaker-changed";

type Store = Partial<Record<CloudChannel, CloudBreakerState>>;

/** 连续失败 n 次后的等待时间：0/0/1/2/4/8/15 分钟。 */
export function cloudBreakerBackoffMs(failures: number): number {
    if (failures < 3) return 0;
    const table = [60_000, 120_000, 240_000, 480_000, 15 * 60_000];
    return table[Math.min(failures - 3, table.length - 1)];
}

/**
 * 退避总开关（用户可选）：
 *  · true（默认）：失败后指数退避，但永不永久停止；
 *  · false：只记录失败计数，完全不退避，一直按原间隔重试。
 * 两种情况都会在持续失败时提醒用户，但不再拦截到“必须手动重试”。
 */
export function isCloudBreakerEnabled(): boolean {
    try {
        const raw = kvGet(ENABLED_KEY);
        if (raw === null) return true;
        return JSON.parse(raw) !== false;
    } catch {
        return true;
    }
}

export function setCloudBreakerEnabled(enabled: boolean): void {
    try {
        kvSet(ENABLED_KEY, JSON.stringify(enabled));
    } catch { /* best effort */ }
    if (enabled === false) {
        // 关掉退避时清掉所有计数，让各通道立即恢复原间隔。
        save({});
    }
    notifyChanged();
}

function load(): Store {
    try {
        const raw = kvGet(KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function save(store: Store): void {
    try {
        kvSet(KEY, JSON.stringify(store));
    } catch {
        /* 存不进去就退化为内存态之外的「不退避」，不影响功能 */
    }
}

function notifyChanged(): void {
    if (typeof window === "undefined") return;
    window.dispatchEvent(new CustomEvent(CLOUD_BREAKER_CHANGED_EVENT));
}

export function cloudBreakerState(channel: CloudChannel): CloudBreakerState {
    const state = load()[channel];
    if (!state) return { failures: 0, paused: false, lastError: "", lastAt: 0 };
    // 旧版本存档里 paused=true 且没有 nextAttemptAt：升级后立即恢复，不再永久停。
    if (state.paused && !state.nextAttemptAt) {
        return { ...state, paused: false, nextAttemptAt: 0 };
    }
    return state;
}

/** 该通道现在是否处于退避窗口（true = 本次先跳过，到点会自动恢复）。 */
export function cloudBreakerPaused(channel: CloudChannel): boolean {
    const state = cloudBreakerState(channel);
    return Boolean(state.nextAttemptAt && state.nextAttemptAt > Date.now());
}

export function noteCloudSuccess(channel: CloudChannel): void {
    const store = load();
    const cur = store[channel];
    if (!cur || (cur.failures === 0 && !cur.paused && !cur.nextAttemptAt)) return;
    store[channel] = { failures: 0, paused: false, nextAttemptAt: 0, lastError: "", lastAt: Date.now() };
    save(store);
    notifyChanged();
}

export function noteCloudFailure(channel: CloudChannel, reason: string): CloudBreakerState {
    const store = load();
    const cur = store[channel] ?? { failures: 0, paused: false, lastError: "", lastAt: 0 };
    const failures = cur.failures + 1;
    const breakerOn = isCloudBreakerEnabled();
    const delay = breakerOn ? cloudBreakerBackoffMs(failures) : 0;
    const next: CloudBreakerState = {
        failures,
        // 永不永久暂停；paused 只是兼容旧存档/旧 UI 的字段。
        paused: false,
        nextAttemptAt: delay > 0 ? Date.now() + delay : 0,
        lastError: String(reason || "").slice(0, 200),
        lastAt: Date.now(),
    };
    store[channel] = next;
    save(store);
    notifyChanged();
    // 只在「刚进入退避」和之后每 10 次失败提醒一次，避免失败风暴刷通知。
    const justBackedOff = breakerOn && failures === 3;
    const longFailure = failures % 10 === 0;
    if (justBackedOff || longFailure) {
        const body = breakerOn
            ? "云端同步连续失败 " + failures + " 次（" + next.lastError + "）。已进入退避重试，最长 15 分钟一次，不会停止；可在「我的 → 故障诊断」查看。"
            : "云端同步连续失败 " + failures + " 次（" + next.lastError + "）。退避已关闭，将按原间隔继续重试。";
        if (isShellEnvironment()) sendShellNotification("云端同步失败", body);
        else sendBrowserNotification("云端同步失败", { body });
    }
    return next;
}

/** 手动重试：清零并立即恢复（用户明确要求时调用）。 */
export function resetCloudBreaker(channel?: CloudChannel): void {
    const store = load();
    if (!channel) {
        save({});
        notifyChanged();
        return;
    }
    delete store[channel];
    save(store);
    notifyChanged();
}
