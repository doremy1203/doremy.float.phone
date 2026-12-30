// lib/llm-fetch.ts
// 模型/向量接口的统一 fetch 出口：优先浏览器直连；直连被 CORS 或网络层拦掉
// （fetch 抛 TypeError，典型报错 "Failed to fetch"）时，自动改走本站服务端
// /api/llm-proxy 转发。部分模型网关（例如 token-plan MaaS）不返回
// Access-Control-Allow-Origin，浏览器/WebView 直连必然失败，只能这样绕。

type LlmProxyPayload = {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
};

function headersToRecord(headers: HeadersInit | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!headers) return out;
    if (headers instanceof Headers) {
        headers.forEach((value, key) => { out[key] = value; });
    } else if (Array.isArray(headers)) {
        for (const [key, value] of headers) out[key] = value;
    } else {
        Object.assign(out, headers);
    }
    return out;
}

/** 绕过浏览器 CORS：把请求交给同源的 /api/llm-proxy 由服务端转发。 */
export function fetchViaSiteLlmProxy(url: string, init: RequestInit = {}): Promise<Response> {
    const method = (init.method || "GET").toUpperCase();
    const payload: LlmProxyPayload = {
        url,
        method,
        headers: headersToRecord(init.headers),
    };
    if (method !== "GET" && method !== "HEAD" && typeof init.body === "string") {
        payload.body = init.body;
    }
    return fetch("/api/llm-proxy", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: init.signal,
    });
}

/**
 * 与 fetch 同签名。注意：只有 TypeError 才重试代理——AbortError 是 DOMException，
 * 用户主动取消时不能悄悄改走代理重发。
 */
export async function llmFetch(url: string, init: RequestInit = {}): Promise<Response> {
    // 服务端没有 CORS 限制，也不需要转给自己
    if (typeof window === "undefined" || !/^https?:\/\//i.test(url)) {
        return fetch(url, init);
    }
    try {
        return await fetch(url, init);
    } catch (error) {
        if (!(error instanceof TypeError)) throw error;
        return fetchViaSiteLlmProxy(url, init);
    }
}
