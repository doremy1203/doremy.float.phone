import { NextRequest, NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

// 只允许转发 OpenAI/Anthropic 兼容协议的模型接口，避免站点被当成任意 URL 的通用代理
const ALLOWED_PATH_RE = /\/(chat\/completions|completions|messages|models|embeddings|responses)\/?$/i;

// 服务端 SSRF 防线：禁止代理探测本机/内网/云元数据地址
function isPrivateIpv4(host: string): boolean {
    const parts = host.split(".").map(part => Number(part));
    if (parts.length !== 4 || parts.some(part => !Number.isInteger(part) || part < 0 || part > 255)) return false;
    const [a, b] = parts;
    return a === 0
        || a === 10
        || a === 127
        || (a === 169 && b === 254)
        || (a === 172 && b >= 16 && b <= 31)
        || (a === 192 && b === 168)
        || (a === 100 && b >= 64 && b <= 127);
}

function blockedProxyUrlReason(rawUrl: string): string | null {
    let url: URL;
    try {
        url = new URL(rawUrl);
    } catch {
        return "URL 格式不合法";
    }
    if (url.protocol !== "https:" && url.protocol !== "http:") {
        return "只允许 http/https URL";
    }
    const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const isIpv6Literal = host.includes(":");
    const blocked = host === "localhost"
        || host.endsWith(".localhost")
        || host.endsWith(".local")
        || host.endsWith(".internal")
        || host === "::1"
        || host === "0:0:0:0:0:0:0:1"
        || (isIpv6Literal && (host.startsWith("fc") || host.startsWith("fd") || host.startsWith("fe80") || host.startsWith("::ffff:")))
        || isPrivateIpv4(host);
    return blocked ? "不允许代理访问本机或内网地址" : null;
}

function jsonError(message: string, status: number) {
    return NextResponse.json({ error: { message, type: "proxy_error" } }, { status });
}

type LlmProxyBody = {
    url?: unknown;
    method?: unknown;
    headers?: unknown;
    body?: unknown;
};

/**
 * 服务端转发模型请求，绕过浏览器/WebView 的 CORS 限制。
 * POST /api/llm-proxy
 * Body: { url, method, headers, body }
 * 响应体（含 SSE 流）原样透传。
 */
export async function POST(req: NextRequest) {
    let parsed: LlmProxyBody;
    try {
        parsed = await req.json();
    } catch {
        return jsonError("请求体不是合法 JSON", 400);
    }
    const url = typeof parsed.url === "string" ? parsed.url : "";
    if (!url) return jsonError("缺少 url", 400);
    const blocked = blockedProxyUrlReason(url);
    if (blocked) return jsonError(blocked, 400);

    let target: URL;
    try {
        target = new URL(url);
    } catch {
        return jsonError("URL 格式不合法", 400);
    }
    if (!ALLOWED_PATH_RE.test(target.pathname)) {
        return jsonError("只允许转发模型接口（chat/completions、models、embeddings 等）", 400);
    }

    const method = typeof parsed.method === "string" ? parsed.method.toUpperCase() : "POST";
    if (method !== "GET" && method !== "POST") {
        return jsonError("只支持 GET / POST", 400);
    }

    const headers: Record<string, string> = {};
    if (parsed.headers && typeof parsed.headers === "object") {
        for (const [key, value] of Object.entries(parsed.headers as Record<string, unknown>)) {
            if (typeof value !== "string") continue;
            const lower = key.toLowerCase();
            if (["host", "content-length", "origin", "referer", "cookie", "connection", "accept-encoding", "transfer-encoding", "expect", "upgrade"].includes(lower)) continue;
            headers[key] = value;
        }
    }
    if (method === "POST" && !Object.keys(headers).some(key => key.toLowerCase() === "content-type")) {
        headers["Content-Type"] = "application/json";
    }

    const bodyText = typeof parsed.body === "string"
        ? parsed.body
        : parsed.body === undefined
            ? undefined
            : JSON.stringify(parsed.body);

    try {
        const upstream = await fetch(url, {
            method,
            headers,
            body: method === "GET" ? undefined : bodyText,
            redirect: "manual",
            signal: req.signal,
        });
        const responseHeaders = new Headers();
        const contentType = upstream.headers.get("content-type");
        if (contentType) responseHeaders.set("content-type", contentType);
        responseHeaders.set("cache-control", "no-store");
        // 上游流式响应（SSE）直接透传，不缓冲
        return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return jsonError(`转发请求失败：${message}`, 502);
    }
}
