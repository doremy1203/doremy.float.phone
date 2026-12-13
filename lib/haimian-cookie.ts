// lib/haimian-cookie.ts
// 海绵音乐 Cookie 的格式归一化：浏览器里复制出来的原始请求头、JSON 导出、
// Netscape cookies.txt 都转成同一条 `name=value; name=value` 请求头。
// 只保留海绵域名下的 Cookie；原始字符串没有域名信息，按用户粘贴的内容原样使用。

const COOKIE_NAME = /^[A-Za-z0-9_.\-]+$/;
const HAIMIAN_DOMAIN = /haimian\.com$/i;

type CookiePair = [name: string, value: string];

function cleanValue(value: unknown): string {
  return String(value ?? "").replace(/[\r\n;]/g, "").trim();
}

function isHaimianDomain(domain: unknown): boolean {
  const text = String(domain ?? "").trim().replace(/^#HttpOnly_/i, "").replace(/^\./, "");
  return HAIMIAN_DOMAIN.test(text);
}

function pairsFromJson(value: unknown, depth = 0): CookiePair[] {
  if (!value || typeof value !== "object" || depth > 3) return [];
  if (Array.isArray(value)) {
    return value.flatMap(item => pairsFromJson(item, depth + 1));
  }
  const record = value as Record<string, unknown>;
  if (Array.isArray(record.cookies)) return pairsFromJson(record.cookies, depth + 1);
  if (typeof record.name === "string" && record.value != null) {
    // 带 domain 的导出只保留海绵域名，避免把别的站点的登录态一起发出去。
    if (record.domain != null && !isHaimianDomain(record.domain)) return [];
    return [[record.name, cleanValue(record.value)]];
  }
  return Object.entries(record)
    .filter(([name, item]) => typeof item === "string" && COOKIE_NAME.test(name))
    .map(([name, item]) => [name, cleanValue(item)] as CookiePair);
}

/** Netscape cookies.txt：domain、子域标记、path、secure、过期时间、name、value（制表符分隔）。 */
function pairsFromNetscape(text: string): CookiePair[] {
  const pairs: CookiePair[] = [];
  for (const line of text.split(/\r?\n/)) {
    const row = line.trim();
    if (!row || (row.startsWith("#") && !/^#HttpOnly_/i.test(row))) continue;
    const columns = row.split("\t");
    if (columns.length < 6) continue;
    const domain = columns[0].replace(/^#HttpOnly_/i, "");
    if (!isHaimianDomain(domain)) continue;
    const name = columns[5]?.trim() ?? "";
    const value = columns.slice(6).join("\t");
    if (COOKIE_NAME.test(name)) pairs.push([name, cleanValue(value)]);
  }
  return pairs;
}

function pairsFromHeader(text: string): CookiePair[] {
  const pairs: CookiePair[] = [];
  for (const segment of text.replace(/^cookie:\s*/i, "").split(/;|\r?\n/)) {
    const part = segment.trim();
    if (!part || part.startsWith("#")) continue;
    const splitAt = part.indexOf("=");
    if (splitAt <= 0) continue;
    const name = part.slice(0, splitAt).trim();
    if (!COOKIE_NAME.test(name)) continue;
    pairs.push([name, cleanValue(part.slice(splitAt + 1))]);
  }
  return pairs;
}

/**
 * 接受三种常见粘贴格式：
 * 1. `Cookie: a=b; c=d` 或直接 `a=b; c=d`（浏览器请求头）；
 * 2. JSON 数组/对象（浏览器扩展导出，元素含 name/value/domain）；
 * 3. Netscape cookies.txt（制表符分隔）。
 * 同名 Cookie 后出现的覆盖先出现的；返回空串表示没有识别到有效条目。
 */
export function normalizeHaimianCookie(raw: string): string {
  const text = String(raw ?? "").trim();
  if (!text) return "";
  let pairs: CookiePair[] = [];
  if (text.startsWith("{") || text.startsWith("[")) {
    try {
      pairs = pairsFromJson(JSON.parse(text));
    } catch {
      pairs = [];
    }
  }
  if (!pairs.length && text.includes("\t")) pairs = pairsFromNetscape(text);
  if (!pairs.length) pairs = pairsFromHeader(text);

  const byName = new Map<string, string>();
  for (const [name, value] of pairs) {
    if (!name || value.includes("\r") || value.includes("\n")) continue;
    byName.set(name, value);
  }
  return [...byName].map(([name, value]) => `${name}=${value}`).join("; ");
}
