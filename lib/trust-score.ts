// lib/trust-score.ts
// 角色信任分：行为分（70%）+ 角色印象分（30%），初始 50，最终 ≥80 可直接给密码/解锁。
// 行为分来自专注完成、锁机坚持、完成任务与中途退出惩罚；角色印象分来自角色对近期行为的评估。

import { kvGet, kvSet } from "./kv-db";
import { consumeAppLockTrustEvents, appLockStatus } from "./device-action/bridge";
import { readCustomAppCollection } from "./custom-app-storage";
import { FOCUS_COMPANION_APP_ID } from "./builtin-apps/focus-companion-meta";

const TRUST_KEY = "ai_phone_trust_v1";
const UNLOCK_THRESHOLD = 80;
const DAILY_POSITIVE_CAP = 8;
const AI_COOLDOWN_MS = 6 * 60 * 60 * 1000;
const AI_DAILY_LIMIT = 4;
const MAX_EVENTS = 80;
const MAX_PROCESSED = 240;

export type TrustEventLog = {
    id: string;
    at: number;
    kind: string;
    delta: number;
    reason: string;
};

export type UnlockTaskStatus = "pending" | "passed" | "failed";

export type UnlockTask = {
    id: string;
    libraryId: string;
    kind: string;
    title: string;
    detail: string;
    evidence: string;
    fields: Record<string, unknown>;
    note?: string;
    createdAt: number;
    status: UnlockTaskStatus;
    decidedAt?: number;
    reason?: string;
    lockExpiresAt?: number;
    lockTarget?: string;
};

export type TrustRecord = {
    charId: string;
    behaviorScore: number;
    aiScore: number;
    finalScore: number;
    events: TrustEventLog[];
    dailyGain: Record<string, number>;
    focusStreak: number;
    lastFocusDay: string;
    lastEvalAt: number;
    evalDay: string;
    evalDayCount: number;
    pendingTask?: UnlockTask | null;
    processedIds: string[];
};

export type PunishLibraryItem = {
    id: string;
    kind: string;
    title: string;
    detail?: string;
    enabled?: boolean;
    text?: string;
    count?: number;
    ratio?: number;
    amount?: number;
    gift?: string;
    price?: number;
    minWords?: number;
    actName?: string;
    [key: string]: unknown;
};

export type TrustBreakdown = {
    charId: string;
    behaviorScore: number;
    aiScore: number;
    finalScore: number;
    threshold: number;
    canUnlock: boolean;
    events: TrustEventLog[];
    pendingTask: UnlockTask | null;
    focusStreak: number;
    lastFocusDay: string;
};

const DEFAULT_PUNISH_LIBRARY: PunishLibraryItem[] = [
    { id: "p_pay", kind: "pay", title: "给陪伴角色转账 10000 元", detail: "打开钱包把钱转给陪伴你的角色", amount: 10000, enabled: true },
    { id: "p_quiz", kind: "quiz", title: "完成指定数量练习题", detail: "答题正确率达标后才能解锁", count: 20, ratio: 80, enabled: true },
    { id: "p_gift", kind: "gift", title: "给角色购买指定礼物", detail: "买一件礼物送给角色", gift: "一束向日葵", price: 199, enabled: true },
    { id: "p_essay", kind: "essay", title: "写一段反思", detail: "写清楚这次为什么分心、下次怎么避免", minWords: 200, enabled: true },
    { id: "p_act", kind: "act", title: "做完一件小事", detail: "做完回来点「我做到了」", actName: "喝一杯温水，再做 20 个深蹲", enabled: true },
];

const REMOVED_PUNISH_KINDS = new Set(["txt", "checkin"]);

export function trustThreshold(): number {
    return UNLOCK_THRESHOLD;
}

/** 45 分钟 +1，90 分钟 +3，120 分钟 +5；不到 45 分钟不加分。 */
export function trustPointsForDuration(minutes: number): number {
    if (!Number.isFinite(minutes) || minutes < 45) return 0;
    if (minutes >= 120) return 5;
    if (minutes >= 90) return 3;
    return 1;
}

function localDayKey(ms = Date.now()): string {
    const d = new Date(ms);
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function clampScore(value: number): number {
    return Math.max(0, Math.min(100, Math.round(value)));
}

function newRecord(charId: string): TrustRecord {
    return {
        charId,
        behaviorScore: 50,
        aiScore: 50,
        finalScore: 50,
        events: [],
        dailyGain: {},
        focusStreak: 0,
        lastFocusDay: "",
        lastEvalAt: 0,
        evalDay: "",
        evalDayCount: 0,
        pendingTask: null,
        processedIds: [],
    };
}

function normalizeRecord(raw: Partial<TrustRecord> | undefined, charId: string): TrustRecord {
    const base = newRecord(charId);
    if (!raw || typeof raw !== "object") return base;
    const behavior = clampScore(Number(raw.behaviorScore));
    const ai = clampScore(Number(raw.aiScore));
    const record: TrustRecord = {
        ...base,
        behaviorScore: Number.isFinite(behavior) ? behavior : 50,
        aiScore: Number.isFinite(ai) ? ai : 50,
        events: Array.isArray(raw.events) ? raw.events.filter((item): item is TrustEventLog => Boolean(item && typeof item === "object")).slice(-MAX_EVENTS) : [],
        dailyGain: raw.dailyGain && typeof raw.dailyGain === "object" ? raw.dailyGain : {},
        focusStreak: Math.max(0, Number(raw.focusStreak) || 0),
        lastFocusDay: typeof raw.lastFocusDay === "string" ? raw.lastFocusDay : "",
        lastEvalAt: Number(raw.lastEvalAt) || 0,
        evalDay: typeof raw.evalDay === "string" ? raw.evalDay : "",
        evalDayCount: Math.max(0, Number(raw.evalDayCount) || 0),
        pendingTask: raw.pendingTask && typeof raw.pendingTask === "object" ? raw.pendingTask : null,
        processedIds: Array.isArray(raw.processedIds) ? raw.processedIds.filter((x): x is string => typeof x === "string").slice(-MAX_PROCESSED) : [],
    };
    record.finalScore = finalScoreOf(record);
    return record;
}

function finalScoreOf(record: TrustRecord): number {
    return clampScore(record.behaviorScore * 0.7 + record.aiScore * 0.3);
}

function loadAllRecords(): Record<string, TrustRecord> {
    try {
        const raw = kvGet(TRUST_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, Partial<TrustRecord>>;
        if (!parsed || typeof parsed !== "object") return {};
        const out: Record<string, TrustRecord> = {};
        for (const [charId, record] of Object.entries(parsed)) {
            if (!charId || !record || typeof record !== "object") continue;
            out[charId] = normalizeRecord(record, charId);
        }
        return out;
    } catch {
        return {};
    }
}

function saveAllRecords(records: Record<string, TrustRecord>): void {
    try {
        kvSet(TRUST_KEY, JSON.stringify(records));
        if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("trust-score-updated"));
        }
    } catch { /* 存不下时不影响当前操作 */ }
}

function getOrCreateRecord(records: Record<string, TrustRecord>, charId: string): TrustRecord {
    if (!records[charId]) records[charId] = newRecord(charId);
    return records[charId];
}

function markProcessed(record: TrustRecord, id: string): void {
    record.processedIds.push(id);
    if (record.processedIds.length > MAX_PROCESSED) {
        record.processedIds = record.processedIds.slice(-MAX_PROCESSED);
    }
}

function addEvent(record: TrustRecord, kind: string, delta: number, reason: string, at = Date.now()): void {
    record.events.push({
        id: `te_${at.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        at,
        kind,
        delta,
        reason,
    });
    if (record.events.length > MAX_EVENTS) record.events = record.events.slice(-MAX_EVENTS);
}

/** 行为分变动；正向分受每日 +8 上限约束。 */
function applyBehaviorDelta(record: TrustRecord, kind: string, delta: number, reason: string, at = Date.now()): void {
    let applied = Math.round(delta);
    if (applied > 0) {
        const day = localDayKey(at);
        const used = Math.max(0, Number(record.dailyGain[day]) || 0);
        const room = Math.max(0, DAILY_POSITIVE_CAP - used);
        applied = Math.min(applied, room);
        if (applied > 0) record.dailyGain[day] = used + applied;
        // 只保留最近 30 天的每日记录
        const days = Object.keys(record.dailyGain).sort();
        if (days.length > 30) for (const oldDay of days.slice(0, days.length - 30)) delete record.dailyGain[oldDay];
    }
    if (applied !== 0) {
        record.behaviorScore = clampScore(record.behaviorScore + applied);
        addEvent(record, kind, applied, reason, at);
    }
    record.finalScore = finalScoreOf(record);
}

function yesterdayKey(ms: number): string {
    return localDayKey(ms - 24 * 60 * 60 * 1000);
}

/** 只处理新产生的原生锁事件与专注记录，避免重复计分。 */
export function syncTrustSources(records?: Record<string, TrustRecord>): Record<string, TrustRecord> {
    const map = records || loadAllRecords();
    let changed = false;

    // 1) 原生应用锁事件：锁机自然结束 / 中途解除
    try {
        const events = consumeAppLockTrustEvents();
        for (const event of events) {
            if (!event || typeof event !== "object") continue;
            const charId = String(event.charId || "").trim();
            if (!charId) continue;
            const record = getOrCreateRecord(map, charId);
            const eventId = String(event.id || `${event.type}:${event.at || 0}:${event.minutes || 0}`);
            const dedupe = `lock:${eventId}`;
            if (record.processedIds.includes(dedupe)) continue;
            const at = Number(event.at) || Date.now();
            if (event.type === "lock_complete") {
                const minutes = Math.max(0, Number(event.minutes) || 0);
                const delta = trustPointsForDuration(minutes);
                if (delta > 0) {
                    applyBehaviorDelta(record, "lock_complete", delta, `坚持锁机自然结束 ${minutes} 分钟`, at);
                }
            } else if (event.type === "lock_early") {
                applyBehaviorDelta(record, "lock_early", -4, "锁机未到期中途解除", at);
            }
            markProcessed(record, dedupe);
            changed = true;
        }
    } catch { /* 非壳环境或旧壳跳过 */ }

    // 2) 专注 App 已完成/中止的会话
    try {
        const rows = readCustomAppCollection(FOCUS_COMPANION_APP_ID, "sessions");
        for (const row of rows) {
            if (!row || typeof row !== "object") continue;
            let session: Record<string, unknown>;
            if (row.data && typeof row.data === "object") session = row.data as Record<string, unknown>;
            else if (typeof row.data === "string") {
                try { session = JSON.parse(row.data) as Record<string, unknown>; } catch { session = row; }
            } else session = row;
            const sessionKey = String(session.id || row.id || "").trim();
            if (!sessionKey) continue;
            const status = String(session.status || "");
            if (!["done", "passed", "stopped"].includes(status)) continue;
            const rawChars = Array.isArray(session.charIds) ? session.charIds : (session.charId ? [session.charId] : []);
            const charIds = [...new Set(rawChars.map(item => String(item || "").trim()).filter(Boolean))];
            if (!charIds.length) continue;
            const startAt = Number(session.startAt) || 0;
            const endAt = Number(session.endAt) || startAt;
            const totalFocusSec = Number(session.totalFocusSec) || 0;
            const minutes = totalFocusSec > 0
                ? Math.max(0, Math.round(totalFocusSec / 60))
                : (startAt && endAt > startAt ? Math.max(0, Math.round((endAt - startAt) / 60000)) : 0);
            const at = endAt || startAt || Date.now();
            for (const charId of charIds) {
                const record = getOrCreateRecord(map, charId);
                const dedupe = `focus:${sessionKey}:${charId}`;
                if (record.processedIds.includes(dedupe)) continue;
                if (status === "stopped") {
                    applyBehaviorDelta(record, "focus_abandon", -3, "专注中途提前放弃", at);
                } else if (minutes >= 45) {
                    const delta = trustPointsForDuration(minutes);
                    if (delta > 0) {
                        applyBehaviorDelta(record, "focus_complete", delta, `完成 ${minutes} 分钟专注`, at);
                        // 连续天数奖励（同一天只算一次）
                        const day = localDayKey(at);
                        if (record.lastFocusDay !== day) {
                            const prev = record.lastFocusDay;
                            const continuous = prev === yesterdayKey(at) || prev === localDayKey(at - 24 * 60 * 60 * 1000);
                            record.focusStreak = continuous ? record.focusStreak + 1 : 1;
                            record.lastFocusDay = day;
                            let bonus = 0;
                            if (record.focusStreak === 3) bonus = 1;
                            else if (record.focusStreak > 0 && record.focusStreak % 7 === 0) bonus = 2;
                            if (bonus > 0) {
                                applyBehaviorDelta(record, "focus_streak", bonus, `连续专注第 ${record.focusStreak} 天`, at);
                            }
                        }
                    }
                }
                markProcessed(record, dedupe);
                changed = true;
            }
        }
    } catch { /* 专注数据读不到时忽略 */ }

    if (changed) saveAllRecords(map);
    return map;
}

/** 读取信任分（自动同步原生锁事件与最近专注记录）。 */
export function getTrustStatus(charId: string): TrustBreakdown {
    const map = syncTrustSources();
    const record = map[charId] || newRecord(charId);
    const finalScore = finalScoreOf(record);
    return {
        charId,
        behaviorScore: record.behaviorScore,
        aiScore: record.aiScore,
        finalScore,
        threshold: UNLOCK_THRESHOLD,
        canUnlock: finalScore >= UNLOCK_THRESHOLD,
        events: record.events.slice(-20).reverse(),
        pendingTask: record.pendingTask || null,
        focusStreak: record.focusStreak,
        lastFocusDay: record.lastFocusDay,
    };
}

export function getTrustStatusForAll(charIds: string[]): TrustBreakdown[] {
    return charIds.map(id => getTrustStatus(id));
}

/** 直接记一次行为事件（任务完成等）。返回最新信任分。 */
export function applyTrustBehaviorEvent(charId: string, kind: string, delta: number, reason: string, at = Date.now()): TrustBreakdown {
    const map = loadAllRecords();
    const record = getOrCreateRecord(map, charId);
    applyBehaviorDelta(record, kind, delta, reason, at);
    saveAllRecords(map);
    return getTrustStatusWithoutSync(charId);
}

function getTrustStatusWithoutSync(charId: string): TrustBreakdown {
    const record = loadAllRecords()[charId] || newRecord(charId);
    const finalScore = finalScoreOf(record);
    return {
        charId,
        behaviorScore: record.behaviorScore,
        aiScore: record.aiScore,
        finalScore,
        threshold: UNLOCK_THRESHOLD,
        canUnlock: finalScore >= UNLOCK_THRESHOLD,
        events: record.events.slice(-20).reverse(),
        pendingTask: record.pendingTask || null,
        focusStreak: record.focusStreak,
        lastFocusDay: record.lastFocusDay,
    };
}

/** 角色 AI 印象评分：0-100，权重 30%，单次最多变化 ±8；6 小时冷却，每日最多 4 次。 */
export function evaluateTrustByRole(charId: string, score0to100: number, reason: string): { ok: boolean; error?: string; trust?: TrustBreakdown; delta?: number } {
    const score = Number(score0to100);
    if (!Number.isFinite(score) || score < 0 || score > 100) return { ok: false, error: "评分必须是 0-100 的数字" };
    const reasonText = String(reason || "").trim().slice(0, 240);
    if (reasonText.length < 2) return { ok: false, error: "评估信任必须写明具体理由" };
    const map = syncTrustSources();
    const record = getOrCreateRecord(map, charId);
    const now = Date.now();
    const today = localDayKey(now);
    if (record.evalDay !== today) {
        record.evalDay = today;
        record.evalDayCount = 0;
    }
    if (record.lastEvalAt > 0 && now - record.lastEvalAt < AI_COOLDOWN_MS) {
        const min = Math.ceil((AI_COOLDOWN_MS - (now - record.lastEvalAt)) / 60000);
        return { ok: false, error: `刚刚评估过，${min} 分钟后才能再次评估` };
    }
    if (record.evalDayCount >= AI_DAILY_LIMIT) return { ok: false, error: "今天评估次数已用完" };
    const target = Math.round(record.aiScore * 0.7 + score * 0.3);
    const delta = Math.max(-8, Math.min(8, target - record.aiScore));
    record.aiScore = clampScore(record.aiScore + delta);
    record.finalScore = finalScoreOf(record);
    record.lastEvalAt = now;
    record.evalDayCount += 1;
    addEvent(record, "ai_eval", 0, `角色印象评分 ${Math.round(score)}：${reasonText}（印象分 ${delta >= 0 ? "+" : ""}${delta}）`, now);
    saveAllRecords(map);
    return { ok: true, trust: getTrustStatusWithoutSync(charId), delta };
}

/** 读取惩罚库（已过滤掉抄写/限时打卡与停用项）。 */
export function getEnabledPunishLibrary(): PunishLibraryItem[] {
    try {
        const rows = readCustomAppCollection(FOCUS_COMPANION_APP_ID, "settings");
        const last = rows[rows.length - 1] as Record<string, unknown> | undefined;
        let data: Record<string, unknown> = {};
        if (last && last.data && typeof last.data === "object") data = last.data as Record<string, unknown>;
        else if (last && typeof last.data === "string") {
            try { data = JSON.parse(last.data) as Record<string, unknown>; } catch { data = last; }
        } else if (last) data = last;
        const raw = Array.isArray(data.punishLib) ? data.punishLib : DEFAULT_PUNISH_LIBRARY;
        const list = (raw as PunishLibraryItem[]).filter(item =>
            item && typeof item === "object" && item.enabled !== false
            && item.id && item.kind && !REMOVED_PUNISH_KINDS.has(String(item.kind)),
        );
        return list.length ? list : DEFAULT_PUNISH_LIBRARY;
    } catch {
        return DEFAULT_PUNISH_LIBRARY;
    }
}

export function evidenceRequirementFor(item: PunishLibraryItem): string {
    switch (item.kind) {
        case "pay":
            return `需要提供钱包转账记录截图，角色要核对金额${item.amount ? `（${item.amount} 元）` : ""}和收款对象。`;
        case "quiz":
            return `需要提供答题结果/截图或专注 App 里的答题记录，需满足 ${item.count || 20} 题、正确率 ${item.ratio || 80}%。`;
        case "gift":
            return `需要提供送礼记录或礼物截图，角色要核对${item.gift ? `「${item.gift}」` : "指定礼物"}与收礼角色。`;
        case "essay":
            return `需要在私聊发出完整反思文字，不少于 ${item.minWords || 200} 字，且内容切题。`;
        case "act":
            return `需要发照片/视频或完整过程说明，证明已完成「${item.actName || item.title}」。`;
        default:
            return "需要在私聊提交能证明任务完成的照片、截图或完整文字证据。";
    }
}

function makeTaskId(): string {
    return `ut_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

/** 角色从惩罚库布置解锁任务。 */
export function createUnlockTask(charId: string, item: PunishLibraryItem, note = ""): { ok: boolean; task?: UnlockTask; error?: string } {
    if (!item?.id || !item?.kind || REMOVED_PUNISH_KINDS.has(String(item.kind))) {
        return { ok: false, error: "这个惩罚项目不可用（抄写和限时打卡已移除）" };
    }
    const map = syncTrustSources();
    const record = getOrCreateRecord(map, charId);
    const lock = appLockStatus();
    const task: UnlockTask = {
        id: makeTaskId(),
        libraryId: String(item.id),
        kind: String(item.kind),
        title: String(item.title || "解锁任务"),
        detail: String(item.detail || ""),
        evidence: evidenceRequirementFor(item),
        fields: {
            amount: item.amount,
            count: item.count,
            ratio: item.ratio,
            gift: item.gift,
            price: item.price,
            minWords: item.minWords,
            actName: item.actName,
        },
        note: note.trim().slice(0, 200) || undefined,
        createdAt: Date.now(),
        status: "pending",
        ...(lock.ok && lock.running ? { lockExpiresAt: lock.expiresAt, lockTarget: lock.target } : {}),
    };
    record.pendingTask = task;
    record.processedIds = record.processedIds.slice(-MAX_PROCESSED);
    saveAllRecords(map);
    return { ok: true, task };
}

/** 角色判定解锁任务：通过后给一次解锁资格（信任 <80 时可用），并行为分 +2。 */
export function decideUnlockTask(charId: string, taskId: string, passed: boolean, reason: string): { ok: boolean; error?: string; task?: UnlockTask; trust?: TrustBreakdown } {
    const reasonText = String(reason || "").trim().slice(0, 240);
    if (!reasonText) return { ok: false, error: "判定任务必须写明理由（是否看到了对应的证据）" };
    const map = syncTrustSources();
    const record = getOrCreateRecord(map, charId);
    const task = record.pendingTask;
    if (!task) return { ok: false, error: "当前没有待判定的解锁任务，请先布置任务" };
    if (taskId && task.id !== taskId) return { ok: false, error: "taskId 不匹配当前待判定的任务" };
    if (task.status === "passed") return { ok: false, error: "这个任务已经通过了" };
    if (task.status === "failed" && passed) return { ok: false, error: "这个任务已经判定失败，请布置新任务" };
    task.decidedAt = Date.now();
    task.reason = reasonText;
    if (passed) {
        task.status = "passed";
        applyBehaviorDelta(record, "task_complete", 2, `完成任务解锁：${task.title}`, task.decidedAt);
    } else {
        task.status = "failed";
    }
    saveAllRecords(map);
    return { ok: true, task, trust: getTrustStatusWithoutSync(charId) };
}

/** 是否有一张任务通过后的一次性解锁资格（并核对当前锁是否匹配）。 */
export function hasTaskUnlockGrant(charId: string): boolean {
    const record = loadAllRecords()[charId];
    const task = record?.pendingTask;
    if (!task || task.status !== "passed") return false;
    const lock = appLockStatus();
    if (!lock.ok || !lock.running) return false;
    if (task.lockExpiresAt && lock.expiresAt && Number(task.lockExpiresAt) !== Number(lock.expiresAt)) return false;
    return true;
}

/** 消耗任务解锁资格。 */
export function consumeTaskUnlockGrant(charId: string): void {
    const map = loadAllRecords();
    const record = map[charId];
    if (!record?.pendingTask) return;
    const title = record.pendingTask.title;
    addEvent(record, "task_unlock_used", 0, `已使用任务「${title}」的解锁资格`);
    record.pendingTask = null;
    saveAllRecords(map);
}

/** 给 UI / 工具看的完整信任概览。 */
export function getTrustOverview(charId: string): TrustBreakdown & { punishLibrary: PunishLibraryItem[]; threshold: number } {
    const status = getTrustStatus(charId);
    return { ...status, punishLibrary: getEnabledPunishLibrary() };
}
