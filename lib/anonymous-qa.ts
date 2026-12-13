"use client";

import { kvGet, kvSet, registerKvMigration } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { createOrGetSession, pushChatMessage } from "@/lib/chat-storage";

export type AnonymousQaQuestion = {
    id: string;
    askerType: "user" | "character";
    askerId: string;
    askerAlias: string;
    targetType: "user" | "character";
    targetId: string;
    question: string;
    answer?: string;
    audience: "public" | "target";
    status: "pending" | "answered";
    revealIdentity: boolean;
    createdAt: number;
    answeredAt?: number;
};

const KEY = "ai_phone_anonymous_qa_v1";
registerKvMigration(KEY);
const ALIASES = ["匿名的小猫", "路过的云", "不署名的人", "夜里的风", "一个问号", "隔壁的星星", "纸飞机", "没有名字的花"];

function uid(): string { return `aq_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`; }
function load(): AnonymousQaQuestion[] {
    try {
        const raw = kvGet(KEY);
        const parsed = raw ? JSON.parse(raw) as unknown : [];
        return Array.isArray(parsed) ? parsed as AnonymousQaQuestion[] : [];
    } catch { return []; }
}
function save(rows: AnonymousQaQuestion[]): void {
    kvSet(KEY, JSON.stringify(rows));
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("anonymous-qa-updated", { detail: rows }));
}
function alias(): string { return ALIASES[Math.floor(Math.random() * ALIASES.length)] + "·" + Math.random().toString(36).slice(2, 5); }

function appendAnonymousQaTimelineEvent(row: AnonymousQaQuestion): string | null {
    if (row.targetType !== "character") return null;
    const character = loadCharacters().find(item => item.id === row.targetId);
    if (!character) return null;
    const session = createOrGetSession(character.id);
    pushChatMessage({
        // Stable ID makes repeated delivery of the same question idempotent.
        id: `anonymous_qa_question_${row.id}_${character.id}`,
        sessionId: session.id,
        role: "system",
        mediaType: "system_instruction",
        content: `你收到了一条新的匿名提问。\n问题编号：${row.id}\n${row.askerAlias} 向你提问：${row.question}\n请直接回应这条问题；你可以使用“回答匿名提问”工具提交答案。提问者身份对所有人保密，不要猜测或追查。`,
        mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true, shortTermMemorySource: "anonymous_qa" },
    });
    return session.id;
}

function appendAnonymousQaAnswerTimelineEvent(row: AnonymousQaQuestion): void {
    // The asker receives the answer in their own character chat. For a user asker,
    // that is the conversation with the character they originally asked.
    const askerCharacterId = row.askerType === "character"
        ? row.askerId
        : row.targetType === "character" ? row.targetId : null;
    if (!askerCharacterId) return;
    const character = loadCharacters().find(item => item.id === askerCharacterId);
    if (!character) return;
    const session = createOrGetSession(character.id);
    pushChatMessage({
        // Stable ID prevents duplicate answer notices if the same answer is delivered twice.
        id: `anonymous_qa_answer_${row.id}_${character.id}`,
        sessionId: session.id,
        role: "system",
        mediaType: "system_instruction",
        content: `你发起的匿名提问已收到回答。\n问题编号：${row.id}\n问题：${row.question}\n回答：${row.answer || ""}\n请在匿名提问箱查看完整记录。提问者与回答者的真实身份均应保密。`,
        mediaData: { compactSystemInstruction: true, shortTermMemoryEvent: true, shortTermMemorySource: "anonymous_qa" },
    });
}

export function loadAnonymousQa(): AnonymousQaQuestion[] {
    return load().slice().sort((a, b) => b.createdAt - a.createdAt);
}
export function loadPublicAnonymousQa(): AnonymousQaQuestion[] {
    return loadAnonymousQa();
}
function parseJsonLoose(raw: string): unknown {
    const first = raw.indexOf("{");
    const last = raw.lastIndexOf("}");
    if (first < 0 || last <= first) return null;
    try {
        return JSON.parse(raw.slice(first, last + 1));
    } catch {
        return null;
    }
}

/**
 * 随机生成一批匿名路人提问（默认 5 条）：一次模型调用产出全部问题，
 * 目标角色随机分布，问题贴合角色人设；写进公共提问箱并触发对应角色回应。
 * 这是「刷新」按钮的生成入口——用户不手写问题，也想看到路人七嘴八舌。
 */
export async function generateRandomAnonymousQuestions(count = 5): Promise<{ created: AnonymousQaQuestion[]; skipped?: string }> {
    const safeCount = Math.max(1, Math.min(10, Math.floor(count) || 5));
    const characters = loadCharacters();
    if (!characters.length) return { created: [], skipped: "no_characters" };
    const roster = characters.slice(0, 8).map(character =>
        "- " + character.name + "：" + String(character.persona || character.personality || "").replace(/\s+/g, " ").slice(0, 120)
    ).join("\n");
    const existing = loadAnonymousQa()
        .slice(0, 8)
        .map(item => "· " + item.question)
        .join("\n");
    const { simpleLLMCall } = await import("./api-helpers");
    const { resolveAuxiliaryApiConfig, loadApiConfigs } = await import("./settings-storage");
    const config = resolveAuxiliaryApiConfig("qaApiConfigId") ?? loadApiConfigs()[0];
    if (!config) return { created: [], skipped: "no_api" };
    const pairs = Array.from({ length: safeCount }, () => {
        const target = characters[Math.floor(Math.random() * characters.length)];
        const askers = characters.filter(character => character.id !== target.id);
        const asker = askers.length ? askers[Math.floor(Math.random() * askers.length)] : null;
        return { target, asker };
    });
    const pairLines = pairs
        .map((pair, index) => (index + 1) + ". " + (pair.asker?.name || "匿名用户") + " → " + pair.target.name)
        .join("\n");
    const system = "你是匿名提问箱的角色互问生成器。只输出严格 JSON 对象：{\"questions\":[\"问题1\",\"问题2\"]}。不要解释、不要 markdown。";
    const user = [
        "为下面每一对角色各写一条匿名提问：左边提问者，右边收件者。",
        "要求：每条 15—60 字，口语化、有八卦或关心味道，贴合两人的身份与关系；按顺序对应，不要漏；不要和已有问题重复。",
        "角色对：",
        pairLines,
        existing ? "已有问题（避免重复）：\n" + existing : "",
        "只输出严格 JSON：{\"questions\":[...]}，数组长度必须正好 " + safeCount + "，不要输出解释。",
    ].filter(Boolean).join("\n\n");
    const questions: string[] = [];
    for (let attempt = 0; attempt < 2 && questions.length < safeCount; attempt += 1) {
        try {
            const result = await simpleLLMCall(config, [
                { role: "system", content: system },
                { role: "user", content: user + (attempt ? "\n\n上次数量不够，请补齐到 " + safeCount + " 条，只返回 JSON。" : "") },
            ], { temperature: 0.9, max_tokens: 1400 });
            const parsed = parseJsonLoose(String(result.content ?? "")) as { questions?: unknown } | null;
            const rows = Array.isArray(parsed?.questions) ? parsed!.questions : [];
            for (const row of rows) {
                const text = String(row || "").trim().slice(0, 500);
                if (text && !questions.includes(text)) questions.push(text);
            }
        } catch { /* 再试一次 */ }
    }
    if (!questions.length) return { created: [], skipped: "llm_failed" };
    // 模型偶尔少写：按本地角色对补齐，保证一次刷新至少出 5 条。
    const fallbackQuestions = [
        "最近过得怎么样？有什么想说的吗？",
        "好久没听你提自己的事了，最近还好吗？",
        "如果最近有一件事想让人知道，会是什么？",
        "你最近一次真心笑是什么时候？",
        "有没有什么一直没机会说出口的话？",
    ];
    while (questions.length < safeCount) {
        questions.push(fallbackQuestions[questions.length % fallbackQuestions.length]);
    }
    const created: AnonymousQaQuestion[] = [];
    for (let index = 0; index < safeCount; index += 1) {
        const question = questions[index];
        const pair = pairs[index];
        if (!question || !pair) continue;
        try {
            created.push(askAnonymousQuestion(pair.asker
                ? {
                    askerType: "character",
                    askerId: pair.asker.id,
                    targetType: "character",
                    targetId: pair.target.id,
                    question,
                    audience: "public",
                    revealIdentity: false,
                }
                : {
                    // 只有一个角色时没有角色互问，退回用户提问。
                    askerType: "user",
                    askerId: "user",
                    targetType: "character",
                    targetId: pair.target.id,
                    question,
                    audience: "public",
                    revealIdentity: false,
                }));
        } catch { /* 单条失败不拖累整批 */ }
    }
    return { created };
    return { created };
}

export function askAnonymousQuestion(input: {
    askerType: "user" | "character";
    askerId: string;
    targetType: "user" | "character";
    targetId: string;
    question: string;
    audience?: "public" | "target";
    revealIdentity?: boolean;
}): AnonymousQaQuestion {
    const question = String(input.question || "").trim();
    if (!question) throw new Error("问题不能为空");

    const characters = loadCharacters();
    const askerId = String(input.askerId || "").trim();
    if (input.askerType === "character" && !characters.some(character => character.id === askerId)) {
        throw new Error("无法识别提问角色，请使用有效的角色 ID");
    }
    if (input.askerType === "user" && askerId !== "user") {
        throw new Error("用户提问者 ID 无效");
    }

    let targetId = String(input.targetId || "").trim();
    if (input.targetType === "user") {
        targetId = "user";
    } else {
        if (!targetId) throw new Error("问角色时必须提供收件角色 ID");
        let target = characters.find(character => character.id === targetId);
        if (!target) {
            const matches = characters.filter(character => character.name.trim() === targetId);
            if (matches.length === 1) {
                target = matches[0];
                targetId = target.id;
            } else if (matches.length > 1) {
                throw new Error("收件角色名称重复，请改用唯一角色 ID");
            }
        }
        if (!target) throw new Error("无法识别收件角色，请检查角色 ID 或名称");
        if (input.askerType === "character" && targetId === askerId) {
            throw new Error("角色不能向自己提问，请选择另一位角色");
        }
    }

    const rows = load();
    const row: AnonymousQaQuestion = {
        id: uid(),
        askerType: input.askerType,
        askerId,
        askerAlias: alias(),
        targetType: input.targetType,
        targetId,
        question: question.slice(0, 500),
        audience: "public",
        status: "pending",
        revealIdentity: false,
        createdAt: Date.now(),
    };
    rows.push(row);
    save(rows);
    const recipientSessionId = appendAnonymousQaTimelineEvent(row);
    if (recipientSessionId && typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("anonymous-qa-reply-requested", { detail: { sessionId: recipientSessionId, questionId: row.id } }));
    }
    return row;
}
export function answerAnonymousQuestion(questionId: string, answer: string, expectedTarget?: { targetType: "user" | "character"; targetId: string }): AnonymousQaQuestion | null {
    const rows = load();
    const row = rows.find(q => q.id === questionId);
    if (!row) return null;
    if (expectedTarget && (row.targetType !== expectedTarget.targetType || row.targetId !== expectedTarget.targetId)) return null;
    row.answer = String(answer || "").trim().slice(0, 1000);
    row.status = row.answer ? "answered" : "pending";
    row.answeredAt = row.answer ? Date.now() : undefined;
    save(rows);
    if (row.answer) appendAnonymousQaAnswerTimelineEvent(row);
    return row;
}
export function questionsForTarget(targetType: "user" | "character", targetId: string): AnonymousQaQuestion[] {
    return loadAnonymousQa().filter(q => q.targetType === targetType && q.targetId === targetId);
}

export function updateAnonymousQuestion(questionId: string, input: {
    question?: string;
    answer?: string;
    targetType?: "user" | "character";
    targetId?: string;
}): AnonymousQaQuestion | null {
    const rows = load();
    const row = rows.find(item => item.id === questionId);
    if (!row) return null;
    const nextQuestion = input.question === undefined ? row.question : String(input.question).trim();
    if (!nextQuestion) throw new Error("问题不能为空");
    if (input.targetType === "character") {
        const targetId = String(input.targetId || "").trim();
        if (!loadCharacters().some(character => character.id === targetId)) throw new Error("请选择有效的回答角色");
        row.targetType = "character";
        row.targetId = targetId;
    } else if (input.targetType === "user") {
        row.targetType = "user";
        row.targetId = "user";
    } else if (input.targetId !== undefined) {
        throw new Error("回答对象类型无效");
    }
    row.question = nextQuestion.slice(0, 500);
    if (input.answer !== undefined) {
        row.answer = String(input.answer).trim().slice(0, 1000) || undefined;
        row.status = row.answer ? "answered" : "pending";
        row.answeredAt = row.answer ? Date.now() : undefined;
    }
    save(rows);
    // Edits are administrative changes only: they must not notify or trigger any character.
    return row;
}

export function deleteAnonymousQuestion(questionId: string): boolean {
    const rows = load();
    const row = rows.find(item => item.id === questionId);
    if (!row) return false;
    save(rows.filter(item => item.id !== questionId));
    return true;
}
