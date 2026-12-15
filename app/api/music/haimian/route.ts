import { NextResponse } from "next/server";

import { HAIMIAN_CLONE_SCRIPT, HAIMIAN_COMMON_QUERY } from "@/lib/haimian-constants";
import { normalizeHaimianCookie as normalizeCookie } from "@/lib/haimian-cookie";
import { uploadAudioToHaimianVod } from "@/lib/haimian-vod-upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// 上传音频要经过「取凭证 → 申请 → 传输 → 确认」四次网络往返，给足时间。
export const maxDuration = 120;

const BASE = "https://www.haimian.com";
const USER_AGENT = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36";
const MAX_JSON_BYTES = 160_000;
const MAX_UPLOAD_BYTES = 64 * 1024 * 1024;
const MAX_LYRICS_CHARS = 24_000;
const MAX_PROMPT_CHARS = 8_000;

type RequestBody = {
  cookie?: string;
  action?: string;
  voiceId?: string;
  taskId?: string;
  importId?: string;
  shareLink?: string;
  vid?: string;
  title?: string;
  itemId?: string;
  referenceVid?: string;
  duration?: number;
  lyrics?: string;
  prompt?: string;
  pageNum?: number;
  pageSize?: number;
  cursor?: string;
  workflowId?: string;
  url?: string;
};

/** 封面图允许的 CDN 域名（只允许来自海绵/字节系的图片地址，避免成为任意 URL 转发器）。 */
function readCoverUrl(value: unknown): string | null {
  const url = readMediaUrl(value);
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (!/(^|\.)(douyuedui\.com|haimian\.com|haimianyinyue\.com|douyinpic\.com|byteimg\.com|pstatp\.com)$/.test(host)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** 成品地址必须是 https，且是一个看起来普通的公网域名（挡住 IP 的各种写法和内网主机名）。 */
function readMediaUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  let url: URL;
  try { url = new URL(value); } catch { return null; }
  const host = url.hostname.toLowerCase();
  const looksLikeDomain = /^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host);
  // 把 IP 编进域名的解析服务（如 127.0.0.1.nip.io）会指回本机，同样拒绝。
  const embedsIp = /\d{1,3}[.-]\d{1,3}[.-]\d{1,3}[.-]\d{1,3}/.test(host);
  if (url.protocol !== "https:" || !looksLikeDomain || embedsIp) return null;
  return url.toString();
}

/** 带上平台返回的原始数据，方便排查接口变化。 */
class HaimianError extends Error {
  data: unknown;

  constructor(message: string, data?: unknown) {
    super(message);
    this.data = data;
  }
}

function jsonError(message: string, status = 400, data?: unknown) {
  return NextResponse.json({ ok: false, error: message, ...(data === undefined ? {} : { data }) }, { status });
}

function readCookie(value: unknown): string | null {
  const cookie = normalizeCookie(String(value || ""));
  if (!cookie) return null;
  return cookie;
}

function validateCookie(cookie: string): string | null {
  if (cookie.length > 24000) return "Cookie 长度异常，请重新复制完整 Cookie。";
  if (/[\r\n]/.test(cookie)) return "Cookie 不能包含换行。";
  return null;
}

function rejectCrossOrigin(request: Request): NextResponse | null {
  const origin = request.headers.get("origin");
  const host = request.headers.get("host");
  if (!origin || !host) return null;
  try {
    if (new URL(origin).host !== host) return jsonError("拒绝跨站请求。", 403);
  } catch {
    return jsonError("请求来源无效。", 403);
  }
  return null;
}

async function callHaimian(
  cookie: string,
  method: "GET" | "POST",
  path: string,
  options: { query?: Record<string, string>; body?: unknown; timeoutMs?: number } = {},
): Promise<unknown> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(options.query ?? {})) query.set(key, value);
  for (const [key, value] of new URLSearchParams(HAIMIAN_COMMON_QUERY)) query.set(key, value);
  const upstream = await fetch(`${BASE}${path}?${query.toString()}`, {
    method,
    headers: {
      Cookie: cookie,
      "User-Agent": USER_AGENT,
      ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
    },
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
    cache: "no-store",
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });
  const raw = await upstream.text();
  let data: unknown;
  try { data = JSON.parse(raw); } catch { data = { raw: raw.slice(0, 1200) }; }
  if (!upstream.ok) throw new HaimianError(`海绵音乐返回 HTTP ${upstream.status}。`, data);
  const result = data as { status_code?: number; status_info?: { status_msg?: string } };
  if (typeof result?.status_code === "number" && result.status_code !== 0) {
    throw new HaimianError(result.status_info?.status_msg || `海绵音乐业务错误（${result.status_code}）。`, data);
  }
  return data;
}

function requireDigits(value: string | undefined, label: string): string {
  if (!value || !/^\d{1,24}$/.test(value)) throw new HaimianError(`${label}格式不正确，应当是数字。`);
  return value;
}

function optionalText(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 分享文字里通常带一段中文，先取出里面的第一个链接。 */
function extractFirstUrl(text: string): string {
  const match = text.match(/https?:\/\/[^\s，。、：；）)】」]+/i);
  return match ? match[0] : "";
}

/** 把网易云各种歌曲页统一成 music.163.com/song?id=…；不是歌曲页就返回 null。 */
function canonicalNeteaseSong(raw: string): string | null {
  try {
    const url = new URL(raw);
    if (!/(^|\.)music\.163\.com$/i.test(url.hostname)) return null;
    const id = url.searchParams.get("id");
    if (!id || !/^\d+$/.test(id)) return null;
    return `https://music.163.com/song?id=${id}`;
  } catch {
    return null;
  }
}

/**
 * 网易云分享出来的短链（163cn.tv）跳到 y.music.163.com/m/song?id=…，
 * 海绵只认标准歌曲链接，所以先在服务端把短链展开。只跟随网易云自己的跳转。
 */
async function resolveNeteaseShareLink(raw: string): Promise<string> {
    const direct = canonicalNeteaseSong(raw);
    if (direct) return direct;
    let current = raw;
    for (let hop = 0; hop < 6; hop += 1) {
        const upstream = await fetch(current, {
            method: "GET",
            redirect: "manual",
            headers: { "User-Agent": USER_AGENT },
            signal: AbortSignal.timeout(15_000),
        });
        const location = upstream.headers.get("location");
        if (upstream.status < 300 || upstream.status >= 400 || !location) break;
        const next = new URL(location, current).toString();
        if (!/(^|\.)(163cn\.tv|163\.com)$/i.test(new URL(next).hostname)) {
            throw new HaimianError("分享链接跳转到了不认识的站点。");
        }
        const canonical = canonicalNeteaseSong(next);
        if (canonical) return canonical;
        current = next;
    }
    const canonical = canonicalNeteaseSong(current);
    if (canonical) return canonical;
    throw new HaimianError("没能从分享链接里认出歌曲，请换成 music.163.com 的歌曲链接。");
}

function requireVoiceId(value: unknown): number {
  const voiceId = Number(String(value || ""));
  if (!Number.isSafeInteger(voiceId) || voiceId <= 0) throw new HaimianError("角色音色 ID 必须是正整数。");
  return voiceId;
}

async function handleJson(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_JSON_BYTES) return jsonError("请求内容过大。", 413);
  const rawBody = await request.text();
  if (new TextEncoder().encode(rawBody).byteLength > MAX_JSON_BYTES) return jsonError("请求内容过大。", 413);
  let body: RequestBody;
  try { body = JSON.parse(rawBody) as RequestBody; } catch { return jsonError("请求内容不是有效 JSON。"); }

  const cookie = readCookie(body.cookie);
  if (!cookie) return jsonError("缺少海绵音乐 Cookie。");
  const cookieProblem = validateCookie(cookie);
  if (cookieProblem) return jsonError(cookieProblem);

  switch (body.action) {
    case "voices": {
      // 账号里已克隆的音色；游标分页，最多翻 5 页。
      const voices: unknown[] = [];
      let cursor = "";
      for (let page = 0; page < 5; page += 1) {
        const data = await callHaimian(cookie, "GET", "/jd/api/v1/generate/me/voices", {
          query: { count: "50", ...(cursor ? { cursor } : {}) },
        }) as { data?: { voices?: unknown[]; cursor?: string } };
        const list = data.data?.voices;
        if (!Array.isArray(list)) break;
        voices.push(...list);
        const next = data.data?.cursor ? String(data.data.cursor) : "";
        if (!next || next === cursor) break;
        cursor = next;
      }
      return NextResponse.json({ ok: true, data: { voices } }, { headers: { "Cache-Control": "no-store" } });
    }
    case "voice-info": {
      const data = await callHaimian(cookie, "GET", `/jd/api/v1/generate/voice/info/${requireDigits(body.voiceId, "音色 ID")}`);
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "register-voice": {
      // source=2 表示「本地上传的音频」，是教程实测能通过训练的取值。
      if (!body.vid || !/^[A-Za-z0-9_-]{1,64}$/.test(body.vid)) return jsonError("音频 vid 格式不正确。");
      const title = optionalText(body.title, 60) || "我的音色";
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/voice/register", {
        body: { lyrics: HAIMIAN_CLONE_SCRIPT, vid: body.vid, source: 2, title },
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "import-by-link": {
      // 可以直接粘贴整段分享文字；短链（163cn.tv）先展开成标准歌曲链接再交给海绵。
      const rawLink = extractFirstUrl(String(body.shareLink || ""));
      if (!/^https?:\/\/[^\s]{5,600}$/i.test(rawLink)) return jsonError("歌曲链接格式不正确。");
      const shareLink = /(^|\.)163cn\.tv$/i.test((() => { try { return new URL(rawLink).hostname; } catch { return ""; } })())
        ? await resolveNeteaseShareLink(rawLink)
        : rawLink;
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/import_music/by_link", {
        body: { share_link: shareLink },
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "import-status": {
      const data = await callHaimian(cookie, "GET", `/jd/api/v1/generate/import_music/by_link/${requireDigits(body.importId, "导入 ID")}`);
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "import-by-vid": {
      // 本地文件先上传 VOD 拿到 vid，再登记为参考音频；source_type=6 表示「上传的文件」。
      if (!body.vid || !/^[A-Za-z0-9_-]{1,64}$/.test(body.vid)) return jsonError("音频 vid 格式不正确。");
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/import_music/by_vid", {
        body: { vid: body.vid, title: optionalText(body.title, 120) || "本地音频", source_type: 6 },
        timeoutMs: 60_000,
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "submit-cover": {
      // 与海绵网页「选了音色的改编」一致：generate/music + biz_type=7 + 参考歌曲。
      // item 里同时带 vid/duration：只给 item_id 时平台可能拿不到同一段原唱音频，
      // 结果就会变成“按歌词重新作曲”，听起来完全不是原曲。
      const lyrics = optionalText(body.lyrics, MAX_LYRICS_CHARS);
      const prompt = optionalText(body.prompt, MAX_PROMPT_CHARS);
      const item: Record<string, unknown> = { item_id: requireDigits(body.itemId, "参考歌曲 item_id"), item_type: 4 };
      const referenceVid = typeof body.referenceVid === "string" ? body.referenceVid.trim() : "";
      if (/^[A-Za-z0-9_-]{1,64}$/.test(referenceVid)) item.vid = referenceVid;
      const duration = Number(body.duration);
      if (Number.isFinite(duration) && duration > 0) item.duration = duration;
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/music", {
        body: {
          prompt,
          ...(lyrics ? { lyrics } : {}),
          title: optionalText(body.title, 120) || "角色翻唱",
          voice_id: requireVoiceId(body.voiceId),
          is_original_prompt: false,
          task_type: 1,
          source_item: [{ item }],
          biz_type: 7,
          batch_size: 1,
        },
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "submit-original": {
      // 原创歌曲：同一接口，带音色、不带参考歌曲，biz_type=0（网页脚本里的 LyricToSong）。
      const lyrics = optionalText(body.lyrics, MAX_LYRICS_CHARS);
      const prompt = optionalText(body.prompt, MAX_PROMPT_CHARS);
      if (!lyrics) return jsonError("原创歌曲需要歌词。");
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/music", {
        body: {
          prompt,
          lyrics,
          title: optionalText(body.title, 120) || "角色原创歌曲",
          voice_id: requireVoiceId(body.voiceId),
          is_original_prompt: false,
          task_type: 1,
          biz_type: 0,
          batch_size: 1,
        },
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "user-songs": {
      // 账号里的作品列表（GET，按页取）。只允许有限页数/每页数量。
      const pageNum = Math.max(1, Math.min(100, Math.floor(Number(body.pageNum) || 1)));
      const pageSize = Math.max(1, Math.min(50, Math.floor(Number(body.pageSize) || 20)));
      const data = await callHaimian(cookie, "GET", "/jd/api/v1/generate/user_song_list", {
        query: { page_num: String(pageNum), page_size: String(pageSize) },
        timeoutMs: 60_000,
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "user-drafts": {
      // 账号里的草稿箱列表（POST，分页参数放在 query 上，与海绵网页一致）。
      const pageSize = Math.max(1, Math.min(50, Math.floor(Number(body.pageSize) || 20)));
      const cursor = optionalText(body.cursor, 160);
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/generate/user_drafts", {
        query: { page_size: String(pageSize), ...(cursor ? { cursor } : {}) },
        timeoutMs: 60_000,
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "user-draft-detail": {
      const workflowId = optionalText(body.workflowId, 64);
      if (!/^[A-Za-z0-9_-]{1,64}$/.test(workflowId)) return jsonError("草稿 workflow_id 格式不正确。");
      const data = await callHaimian(cookie, "GET", `/jd/api/v1/generate/user_draft/${workflowId}`, { timeoutMs: 60_000 });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "cover": {
      // 把海绵 CDN 上的封面取回来存到本机媒体库；只转发白名单域名的图片。
      const target = readCoverUrl(body.url);
      if (!target) return jsonError("封面地址不是海绵音乐的图片地址。", 400);
      const upstream = await fetch(target, {
        headers: { "User-Agent": USER_AGENT, Accept: "image/avif,image/webp,image/png,image/jpeg,image/*,*/*;q=0.8" },
        cache: "no-store",
        signal: AbortSignal.timeout(60_000),
      });
      if (!upstream.ok || !upstream.body) {
        await upstream.body?.cancel();
        return jsonError(`获取封面失败（HTTP ${upstream.status}）。`, 502);
      }
      if (upstream.url && !readCoverUrl(upstream.url)) {
        await upstream.body.cancel();
        return jsonError("封面地址跳转到了不认识的站点。", 502);
      }
      return new Response(upstream.body, {
        headers: {
          "Content-Type": upstream.headers.get("content-type") || "image/webp",
          "Cache-Control": "no-store",
        },
      });
    }
    case "task": {
      if (!/^[\w-]{1,160}$/.test(String(body.taskId || ""))) return jsonError("任务 ID 格式不正确。");
      const data = await callHaimian(cookie, "GET", `/jd/api/v1/generate/task/${body.taskId}`);
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "video-url": {
      if (!body.vid || !/^[A-Za-z0-9_-]{1,64}$/.test(body.vid)) return jsonError("成品 vid 格式不正确。");
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/video/video_urls/get", {
        body: { vid: [body.vid], format_type: 1 },
      });
      return NextResponse.json({ ok: true, data }, { headers: { "Cache-Control": "no-store" } });
    }
    case "download": {
      // 成品链接不允许跨域时由本站转发。地址只认海绵自己返回的那一个：
      // 不接收客户端传来的 URL，否则这个接口会被当成替人抓内网地址的跳板。
      if (!body.vid || !/^[A-Za-z0-9_-]{1,64}$/.test(body.vid)) return jsonError("成品 vid 格式不正确。");
      const data = await callHaimian(cookie, "POST", "/jd/api/v1/video/video_urls/get", {
        body: { vid: [body.vid], format_type: 1 },
        timeoutMs: 60_000,
      }) as { data?: { video_urls?: Record<string, { origin_video_url?: unknown; transcoding_video_url?: unknown }> } };
      const entry = data.data?.video_urls?.[body.vid];
      // 转码版体积小，排在前面；原始版兜底。地址只认海绵自己返回的这几个。
      const targets = Array.from(new Set(
        [entry?.transcoding_video_url, entry?.origin_video_url].map(readMediaUrl).filter((url): url is string => Boolean(url)),
      ));
      if (!targets.length) return jsonError("海绵音乐没有返回可用的成品地址。", 502);
      let lastStatus = 0;
      for (const target of targets) {
        const upstream = await fetch(target, { signal: AbortSignal.timeout(240_000), redirect: "error" });
        lastStatus = upstream.status;
        if (upstream.ok && upstream.body) {
          return new Response(upstream.body, {
            headers: {
              "Content-Type": upstream.headers.get("content-type") || "application/octet-stream",
              "Cache-Control": "no-store",
            },
          });
        }
        await upstream.body?.cancel();
      }
      return jsonError(`下载成品失败（HTTP ${lastStatus}）。`, 502);
    }
    default:
      return jsonError("不支持的海绵音乐操作。");
  }
}

async function handleUpload(request: Request) {
  const contentLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_UPLOAD_BYTES + 1024 * 1024) {
    return jsonError("音频文件太大（上限 64MB）。", 413);
  }
  const form = await request.formData();
  const cookie = readCookie(form.get("cookie"));
  if (!cookie) return jsonError("缺少海绵音乐 Cookie。");
  const cookieProblem = validateCookie(cookie);
  if (cookieProblem) return jsonError(cookieProblem);
  const file = form.get("file");
  if (!file || typeof (file as File).arrayBuffer !== "function" || !(file as File).size) {
    return jsonError("没有收到音频文件。");
  }
  if ((file as File).size > MAX_UPLOAD_BYTES) return jsonError("音频文件太大（上限 64MB）。", 413);
  const { vid } = await uploadAudioToHaimianVod(cookie, new Uint8Array(await (file as File).arrayBuffer()));
  return NextResponse.json({ ok: true, data: { vid } }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const crossOrigin = rejectCrossOrigin(request);
  if (crossOrigin) return crossOrigin;
  try {
    if ((request.headers.get("content-type") || "").startsWith("multipart/form-data")) {
      return await handleUpload(request);
    }
    return await handleJson(request);
  } catch (error) {
    if (error instanceof HaimianError) return jsonError(error.message, 502, error.data);
    const message = error instanceof Error ? error.message : "连接海绵音乐失败。";
    return jsonError(message.includes("timeout") ? "海绵音乐请求超时，请稍后重试。" : `连接海绵音乐失败：${message}`, 502);
  }
}
