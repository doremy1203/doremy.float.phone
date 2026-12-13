"use client";

/**
 * 壳端隐藏浏览器问卷代理（window.AndroidShell.surveyAgentStart）。
 * 异步：桥调用立即返回，完成后壳通过 window.__onSurveyAgentResult(json) 回调，
 * 避免用同步桥阻塞主 WebView 的 JS 线程（那会让隐藏页面也跑不起来）。
 */

export type ShellSurveyResult = {
    ok: boolean;
    mode?: "extract" | "submit" | "read";
    url?: string;
    title?: string;
    text?: string;
    pages?: number;
    submitted?: boolean;
    questions?: Array<{ question: string; options: string[] }>;
    officialName?: string;
    officialDescription?: string;
    error?: string;
};

type SurveyBridge = {
    surveyAgentStart?: (url: string, mode: string, planJson: string) => boolean;
    surveyAgentClose?: () => void;
};

type SurveyWindow = Window & {
    __onSurveyAgentResult?: (raw: string) => void;
    __onSurveyAgentProgress?: (raw: string) => void;
};

export type ShellSurveyProgress = {
    mode?: "extract" | "submit" | "read";
    page?: number;
    used?: number;
    total?: number;
};

function bridge(): SurveyBridge | null {
    if (typeof window === "undefined") return null;
    const api = (window as unknown as { AndroidShell?: SurveyBridge }).AndroidShell;
    return api && typeof api.surveyAgentStart === "function" ? api : null;
}

export function isShellSurveyAvailable(): boolean {
    return bridge() !== null;
}

export function shellSurveyAgent(
    url: string,
    mode: "extract" | "submit" | "read",
    plan: Array<{ q: string; o: string }> = [],
    onProgress?: (progress: ShellSurveyProgress) => void,
): Promise<ShellSurveyResult | null> {
    return new Promise((resolve) => {
        const api = bridge();
        if (!api?.surveyAgentStart || typeof window === "undefined") {
            resolve(null);
            return;
        }
        const win = window as SurveyWindow;
        let settled = false;
        let timer = 0;
        const finish = (result: ShellSurveyResult | null) => {
            if (settled) return;
            settled = true;
            window.clearTimeout(timer);
            if (win.__onSurveyAgentResult === handler) {
                try { delete win.__onSurveyAgentResult; } catch { win.__onSurveyAgentResult = undefined; }
            }
            if (win.__onSurveyAgentProgress === progressHandler) {
                try { delete win.__onSurveyAgentProgress; } catch { win.__onSurveyAgentProgress = undefined; }
            }
            resolve(result);
        };
        const handler = (raw: string) => {
            try {
                const parsed = JSON.parse(raw || "{}") as ShellSurveyResult;
                finish(parsed && typeof parsed === "object" ? parsed : { ok: false, error: "问卷结果为空" });
            } catch {
                finish({ ok: false, error: "问卷结果解析失败" });
            }
        };
        const progressHandler = (raw: string) => {
            if (!onProgress) return;
            try {
                const parsed = JSON.parse(raw || "{}") as ShellSurveyProgress;
                if (parsed && typeof parsed === "object") onProgress(parsed);
            } catch { /* ignore malformed progress */ }
        };
        win.__onSurveyAgentResult = handler;
        win.__onSurveyAgentProgress = progressHandler;
        timer = window.setTimeout(() => finish({ ok: false, error: "问卷页面处理超时（6 分钟）" }), 360_000);
        try {
            const started = api.surveyAgentStart(url, mode, JSON.stringify(plan));
            if (!started) {
                window.setTimeout(() => finish({ ok: false, error: "无法启动问卷任务（可能已有任务在跑或链接无效）" }), 1_200);
            }
        } catch (error) {
            finish({ ok: false, error: error instanceof Error ? error.message : String(error) });
        }
    });
}

export function shellSurveyClose(): void {
    try { bridge()?.surveyAgentClose?.(); } catch { /* best effort */ }
}
