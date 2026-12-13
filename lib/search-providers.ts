// lib/search-providers.ts
// 内置「搜索」工具的多个服务商适配：只负责把统一参数翻译成各家请求，
// 以及把各家响应整理成同一份标题/链接/摘要。网络请求仍由 tool-executor 的代理发。

export type SearchProviderId = "deepseek" | "tavily" | "doubao" | "bocha" | "brave" | "serper" | "exa" | "searxng";

export type SearchProviderMeta = {
    id: SearchProviderId;
    label: string;
    keyLabel: string;
    hint: string;
    /** SearXNG 这类自建实例需要额外填 Base URL。 */
    needsBaseUrl?: boolean;
    /** 公共 SearXNG 实例可能不校验 Key。 */
    keyOptional?: boolean;
};

export const SEARCH_PROVIDERS: SearchProviderMeta[] = [
    { id: "deepseek", label: "DeepSeek Search", keyLabel: "DeepSeek API Key", hint: "使用 DeepSeek 开放平台 API Key；搜索请求通过站点代理发送，避免浏览器跨域限制。" },
    { id: "tavily", label: "Tavily", keyLabel: "Tavily API Key", hint: "使用 Tavily API Key，适合给模型做联网检索。" },
    { id: "doubao", label: "豆包搜索（火山引擎）", keyLabel: "火山方舟 API Key", hint: "使用火山引擎豆包搜索 Custom 版 API Key；每月有免费额度，超出后按量计费。" },
    { id: "bocha", label: "博查 Bocha", keyLabel: "博查 API Key", hint: "使用博查 Web Search API Key，默认返回网页摘要。" },
    { id: "brave", label: "Brave Search", keyLabel: "Brave Search API Key", hint: "使用 Brave Search API 的 Subscription Token。" },
    { id: "serper", label: "Serper (Google)", keyLabel: "Serper API Key", hint: "使用 serper.dev 的 API Key，结果来自 Google。" },
    { id: "exa", label: "Exa", keyLabel: "Exa API Key", hint: "使用 Exa API Key，返回网页正文摘要。" },
    { id: "searxng", label: "SearXNG（自建）", keyLabel: "SearXNG API Key（可选）", hint: "填自建 SearXNG 的 Base URL；实例需要开启 JSON 输出。公共实例可留空 Key。", needsBaseUrl: true, keyOptional: true },
];

const DEFAULT_ENDPOINTS: Record<Exclude<SearchProviderId, "searxng">, string> = {
    deepseek: "https://api.deepseek.com/v1/tools/search",
    tavily: "https://api.tavily.com/search",
    doubao: "https://open.feedcoopapi.com/search_api/web_search",
    bocha: "https://api.bocha.cn/v1/web-search",
    brave: "https://api.search.brave.com/res/v1/web/search",
    serper: "https://google.serper.dev/search",
    exa: "https://api.exa.ai/search",
};

export type SearchResult = { title: string; url: string; snippet: string; site?: string; date?: string };
export type SearchRequest = { url: string; method: "GET" | "POST"; headers: Record<string, string>; body?: Record<string, unknown> };

export function normalizeSearchProvider(value: unknown): SearchProviderId {
    return SEARCH_PROVIDERS.some(provider => provider.id === value) ? value as SearchProviderId : "deepseek";
}

export function searchProviderMeta(provider: SearchProviderId): SearchProviderMeta {
    return SEARCH_PROVIDERS.find(item => item.id === provider) ?? SEARCH_PROVIDERS[0];
}

export function searchEndpoint(provider: SearchProviderId, baseUrl = ""): string {
    if (provider === "searxng") return trimmedBaseUrl(baseUrl) + "/search";
    return DEFAULT_ENDPOINTS[provider];
}

function trimmedBaseUrl(value: unknown): string {
    return String(value ?? "").trim().replace(/\/+$/, "");
}

export function buildSearchRequest(input: {
    provider: SearchProviderId;
    apiKey: string;
    query: string;
    count?: number;
    baseUrl?: string;
}): SearchRequest {
    const key = input.apiKey.trim();
    const count = Math.max(1, Math.min(10, Math.round(input.count ?? 5)));
    const query = input.query.trim();
    const jsonHeaders = { "Content-Type": "application/json" };
    switch (input.provider) {
        case "tavily":
            return {
                url: DEFAULT_ENDPOINTS.tavily,
                method: "POST",
                headers: jsonHeaders,
                body: { api_key: key, query, search_depth: "basic", max_results: count, include_answer: false },
            };
        case "doubao":
            return {
                url: DEFAULT_ENDPOINTS.doubao,
                method: "POST",
                headers: { ...jsonHeaders, Authorization: `Bearer ${key}` },
                body: { Query: query, SearchType: "web", Count: count, NeedSummary: true, Filter: { NeedContent: false, NeedUrl: true } },
            };
        case "bocha":
            return {
                url: DEFAULT_ENDPOINTS.bocha,
                method: "POST",
                headers: { ...jsonHeaders, Authorization: `Bearer ${key}` },
                body: { query, count, summary: true, freshness: "noLimit" },
            };
        case "brave": {
            const params = new URLSearchParams({ q: query, count: String(count) });
            return {
                url: `${DEFAULT_ENDPOINTS.brave}?${params.toString()}`,
                method: "GET",
                headers: { Accept: "application/json", "X-Subscription-Token": key },
            };
        }
        case "serper":
            return {
                url: DEFAULT_ENDPOINTS.serper,
                method: "POST",
                headers: { ...jsonHeaders, "X-API-KEY": key },
                body: { q: query, num: count },
            };
        case "exa":
            return {
                url: DEFAULT_ENDPOINTS.exa,
                method: "POST",
                headers: { ...jsonHeaders, "x-api-key": key },
                body: { query, numResults: count, contents: { text: { maxCharacters: 600 } } },
            };
        case "searxng": {
            const base = trimmedBaseUrl(input.baseUrl);
            if (!base) throw new Error("请先填写 SearXNG 的 Base URL。");
            const params = new URLSearchParams({ q: query, format: "json", language: "auto" });
            const headers: Record<string, string> = { Accept: "application/json" };
            if (key) headers.Authorization = `Bearer ${key}`;
            return { url: `${base}/search?${params.toString()}`, method: "GET", headers };
        }
        case "deepseek":
        default:
            return {
                url: DEFAULT_ENDPOINTS.deepseek,
                method: "POST",
                headers: { ...jsonHeaders, Authorization: `Bearer ${key}` },
                body: { query: query.slice(0, 128), count, need_content: true },
            };
    }
}

function record(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" ? value as Record<string, unknown> : {};
}

function text(value: unknown): string {
    return typeof value === "string" ? value.trim() : "";
}

function readList(value: unknown): Record<string, unknown>[] {
    return Array.isArray(value) ? value.map(record) : [];
}

function fromItems(items: Record<string, unknown>[], keys: {
    title: string; url: string; snippet: string; site?: string; date?: string;
}): SearchResult[] {
    return items.map(item => ({
        title: text(item[keys.title]) || "搜索结果",
        url: text(item[keys.url]),
        snippet: text(item[keys.snippet]),
        site: keys.site ? text(item[keys.site]) : "",
        date: keys.date ? text(item[keys.date]) : "",
    })).filter(item => item.title || item.url || item.snippet);
}

/** 把各家的 JSON 响应变成统一结果；有业务错误时返回 error。 */
export function parseSearchResponse(provider: SearchProviderId, raw: string): { results: SearchResult[]; error?: string } {
    let payload: Record<string, unknown>;
    try {
        payload = JSON.parse(raw) as Record<string, unknown>;
    } catch {
        return { results: [], error: "搜索接口返回了无法识别的数据，请检查代理或服务商接口。" };
    }
    if (provider === "doubao") {
        const error = record(payload.ResponseMetadata).Error;
        if (error && typeof error === "object") {
            return { results: [], error: text(record(error).Message) || "豆包搜索返回错误。" };
        }
        return { results: fromItems(readList(record(payload.Result).WebResults), { title: "Title", url: "Url", snippet: "Summary", site: "SiteName", date: "PublishTime" }) };
    }
    if (provider === "bocha") {
        const code = Number(payload.code);
        if (Number.isFinite(code) && code !== 200 && payload.code !== undefined) {
            return { results: [], error: text(payload.msg) || `博查搜索返回错误（${code}）。` };
        }
        const data = record(payload.data);
        return { results: fromItems(readList(record(data.webPages).value), { title: "name", url: "url", snippet: "summary", site: "siteName", date: "datePublished" }) };
    }
    if (provider === "tavily") {
        return { results: fromItems(readList(payload.results), { title: "title", url: "url", snippet: "content" }) };
    }
    if (provider === "brave") {
        const web = record(payload.web);
        return { results: fromItems(readList(web.results), { title: "title", url: "url", snippet: "description", site: "profile" }) };
    }
    if (provider === "serper") {
        return { results: fromItems(readList(payload.organic), { title: "title", url: "link", snippet: "snippet", date: "date" }) };
    }
    if (provider === "exa") {
        return { results: fromItems(readList(payload.results), { title: "title", url: "url", snippet: "text", date: "publishedDate" }) };
    }
    if (provider === "searxng") {
        return { results: fromItems(readList(payload.results), { title: "title", url: "url", snippet: "content", site: "engines" }) };
    }
    // DeepSeek
    const results = fromItems(readList(payload.results), { title: "title", url: "url", snippet: "summary", site: "site_name", date: "date" });
    return { results };
}

export function formatSearchResults(provider: SearchProviderId, results: SearchResult[]): string {
    if (!results.length) return `${searchProviderMeta(provider).label} 没有返回匹配结果。`;
    return results.slice(0, 5).map((item, index) => [
        `[${index + 1}] ${item.title}`,
        item.site ? `来源：${item.site}` : "",
        item.date ? `发布时间：${item.date}` : "",
        item.url ? `链接：${item.url}` : "",
        item.snippet ? `摘要：${item.snippet.slice(0, 420)}` : "",
    ].filter(Boolean).join("\n")).join("\n\n");
}
