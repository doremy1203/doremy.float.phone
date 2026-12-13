// lib/haimian-vod-upload.ts
// 把一段音频上传到海绵音乐使用的火山 VOD，拿到 vid。仅服务端使用。
//
// 流程与签名照抄用户提供的《海绵音乐 AI 翻唱 API 自动化教程》（2026-11-08~10 实测版）
// 的 up_wav.py：取临时凭证 → ApplyUploadInner → 分片上传 → CommitUploadInner。
// 这是非官方接口，只给本人自用；接口变了就按报错重新抓一次。

import { createHash, createHmac } from "node:crypto";

import { HAIMIAN_COMMON_QUERY } from "./haimian-constants";

const HAIMIAN_WEB = "https://www.haimian.com";
const VOD_HOST = "vod.bytedanceapi.com";
const VOD_SPACE = "jd_video_play";
const VOD_API_VERSION = "2020-11-19";
const DEFAULT_UPLOAD_HOST = "tos-d-x-hl.snssdk.com";
const USER_AGENT =
    "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const NONCE_CHARS = "abcdefghijklmnopqrstuvwxyz0123456789";

type UploadToken = { accessKey: string; secretKey: string; sessionToken: string };
type SignedRequest = { date: string; authorization: string; contentHash: string };
type UploadDeps = { fetchImpl?: typeof fetch; now?: () => Date; nonce?: string };

/** 与教程里 Python 的 urllib.parse.quote(v, safe="!~*()-_") 等价。 */
const SAFE_PUNCTUATION = new Set(["!", "~", "*", "(", ")", "-", "_"]);

function encodeParam(value: string | number): string {
    return String(value)
        .split("")
        .map((char) => (/^[A-Za-z0-9_.-]$/.test(char) || SAFE_PUNCTUATION.has(char) ? char : encodeURIComponent(char)))
        .join("");
}

function buildQuery(params: Record<string, string | number>, keys: string[]): string {
    return keys.map((key) => `${key}=${encodeParam(params[key])}`).join("&");
}

function sha256Hex(input: string | Uint8Array): string {
    return createHash("sha256").update(input).digest("hex");
}

const CRC_TABLE = (() => {
    const table = new Uint32Array(256);
    for (let index = 0; index < 256; index += 1) {
        let value = index;
        for (let bit = 0; bit < 8; bit += 1) value = value & 1 ? 0xEDB88320 ^ (value >>> 1) : value >>> 1;
        table[index] = value >>> 0;
    }
    return table;
})();

/** zlib.crc32 的等价实现（Node 22 以下没有内置函数），输出 8 位十六进制。 */
function crc32Hex(bytes: Uint8Array): string {
    let crc = 0xFFFFFFFF;
    for (let index = 0; index < bytes.length; index += 1) {
        crc = CRC_TABLE[(crc ^ bytes[index]) & 0xFF] ^ (crc >>> 8);
    }
    return ((crc ^ 0xFFFFFFFF) >>> 0).toString(16).padStart(8, "0");
}

function pad2(value: number): string {
    return String(value).padStart(2, "0");
}

/** AWS SigV4 签名，service=vod，region=cn-north-1。 */
function signVodRequest(
    method: "GET" | "POST",
    params: Record<string, string | number>,
    body: string,
    token: UploadToken,
    now: Date,
): SignedRequest {
    const canonicalQuery = Object.keys(params)
        .sort()
        .map((key) => `${key}=${encodeParam(params[key])}`)
        .join("&");
    const day = `${now.getUTCFullYear()}${pad2(now.getUTCMonth() + 1)}${pad2(now.getUTCDate())}`;
    const date = `${day}T${pad2(now.getUTCHours())}${pad2(now.getUTCMinutes())}${pad2(now.getUTCSeconds())}Z`;
    const contentHash = sha256Hex(body);
    const headers: Record<string, string> = {
        host: VOD_HOST,
        "x-amz-content-sha256": contentHash,
        "x-amz-date": date,
        "x-amz-security-token": token.sessionToken,
    };
    const signedKeys = Object.keys(headers).sort();
    const canonicalHeaders = signedKeys.map((key) => `${key}:${headers[key]}\n`).join("");
    const signedHeaders = signedKeys.join(";");
    const canonical = [method, "/", canonicalQuery, canonicalHeaders, signedHeaders, contentHash].join("\n");
    const scope = `${day}/cn-north-1/vod/aws4_request`;
    const stringToSign = ["AWS4-HMAC-SHA256", date, scope, sha256Hex(canonical)].join("\n");
    let signingKey: Buffer = createHmac("sha256", `AWS4${token.secretKey}`).update(day).digest();
    for (const part of ["cn-north-1", "vod", "aws4_request"]) {
        signingKey = createHmac("sha256", signingKey).update(part).digest();
    }
    const signature = createHmac("sha256", signingKey).update(stringToSign).digest("hex");
    return {
        date,
        authorization: `AWS4-HMAC-SHA256 Credential=${token.accessKey}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
        contentHash,
    };
}

function firstValue(value: unknown): unknown {
    return Array.isArray(value) ? value[0] : value;
}

function asRecord(value: unknown): Record<string, unknown> {
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

async function readJson(response: Response, what: string): Promise<Record<string, unknown>> {
    const raw = await response.text();
    let data: unknown = {};
    try { data = JSON.parse(raw); } catch { /* 保留空对象，用状态码报错 */ }
    if (!response.ok) {
        throw new Error(`${what}失败（HTTP ${response.status}）：${raw.slice(0, 200)}`);
    }
    const metadata = asRecord(asRecord(data).ResponseMetadata);
    const error = asRecord(metadata.Error);
    const businessCode = asRecord(data).status_code;
    const businessMessage = asRecord(asRecord(data).status_info).status_msg;
    if (typeof businessCode === "number" && businessCode !== 0) {
        throw new Error(`${what}失败：${String(businessMessage || `业务错误 ${businessCode}`)}`);
    }
    if (typeof error.Code === "string") {
        throw new Error(`${what}失败：${String(error.Code)} ${String(error.Message || "")}`.trim());
    }
    return asRecord(data);
}

async function requestUploadToken(cookie: string, fetchImpl: typeof fetch): Promise<UploadToken> {
    const response = await fetchImpl(`${HAIMIAN_WEB}/jd/api/v1/video/get_auth_token?${HAIMIAN_COMMON_QUERY}`, {
        method: "POST",
        headers: { Cookie: cookie, "User-Agent": USER_AGENT, "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(20_000),
    });
    const data = asRecord((await readJson(response, "获取上传凭证")).data);
    const token = {
        accessKey: String(data.access_key ?? ""),
        secretKey: String(data.secret_key ?? ""),
        sessionToken: String(data.auth_token ?? ""),
    };
    if (!token.accessKey || !token.secretKey || !token.sessionToken) {
        throw new Error("获取上传凭证失败：海绵音乐没有返回临时密钥，请检查 Cookie 是否有效。");
    }
    return token;
}

/**
 * 上传一段音频，返回它在 VOD 上的 vid。
 *
 * @param bytes 音频原始字节（wav / mp3 均可）
 * @param deps 仅测试时注入：替换网络请求与时间
 */
export async function uploadAudioToHaimianVod(
    cookie: string,
    bytes: Uint8Array<ArrayBuffer>,
    deps: UploadDeps = {},
): Promise<{ vid: string }> {
    const fetchImpl = deps.fetchImpl ?? fetch;
    const now = deps.now ?? (() => new Date());
    if (!bytes.byteLength) throw new Error("音频内容为空，无法上传。");

    const token = await requestUploadToken(cookie, fetchImpl);
    const nonce = deps.nonce
        ?? Array.from({ length: 10 }, () => NONCE_CHARS[Math.floor(Math.random() * NONCE_CHARS.length)]).join("");
    const applyParams = {
        Action: "ApplyUploadInner",
        Version: VOD_API_VERSION,
        SpaceName: VOD_SPACE,
        FileType: "video",
        IsInner: 1,
        FileSize: bytes.byteLength,
        s: nonce,
    };
    const applySigned = signVodRequest("GET", applyParams, "", token, now());
    const applyResponse = await fetchImpl(`https://${VOD_HOST}/?${buildQuery(applyParams, Object.keys(applyParams))}`, {
        headers: {
            Authorization: applySigned.authorization,
            "X-Amz-Date": applySigned.date,
            "x-amz-security-token": token.sessionToken,
            "X-Amz-Content-Sha256": applySigned.contentHash,
        },
        signal: AbortSignal.timeout(20_000),
    });
    const applyResult = asRecord((await readJson(applyResponse, "申请上传")).Result);
    const address = asRecord(
        applyResult.UploadAddress
        ?? firstValue(asRecord(applyResult.InnerUploadAddress).UploadNodes),
    );
    const store = asRecord((address.StoreInfos as unknown[] | undefined)?.[0]);
    const storeUri = String(store.StoreUri ?? "");
    const storeAuth = String(store.Auth ?? "");
    if (!storeUri || !storeAuth) throw new Error("申请上传失败：海绵音乐没有返回上传地址。");
    const uploadHost = String(firstValue(address.UploadHost) || DEFAULT_UPLOAD_HOST);
    const sessionKey = String(address.SessionKey ?? "");
    let vid = String(firstValue(address.Vid) ?? firstValue(address.Vids) ?? "");

    const uploadBase = `https://${uploadHost}/upload/v1/${storeUri}`;
    const uploadHeaders = { Authorization: storeAuth, "X-Storage-U": "" };
    const initResponse = await fetchImpl(`${uploadBase}?uploadmode=part&phase=init`, {
        method: "POST",
        headers: uploadHeaders,
        signal: AbortSignal.timeout(20_000),
    });
    const uploadId = String(asRecord((await readJson(initResponse, "初始化上传")).data).uploadid ?? "");
    if (!uploadId) throw new Error("初始化上传失败：没有拿到 uploadid。");

    const crc = crc32Hex(bytes);
    const transferResponse = await fetchImpl(`${uploadBase}?uploadid=${encodeURIComponent(uploadId)}&phase=transfer&part_number=1`, {
        method: "POST",
        headers: {
            ...uploadHeaders,
            "Content-CRC32": crc,
            "Content-Type": "application/octet-stream",
        },
        body: bytes,
        signal: AbortSignal.timeout(180_000),
    });
    const transferText = await transferResponse.text();
    if (!transferResponse.ok || !transferText.includes("Success")) {
        throw new Error(`传输音频失败：${transferText.slice(0, 200) || `HTTP ${transferResponse.status}`}`);
    }

    const finishResponse = await fetchImpl(`${uploadBase}?uploadmode=part&phase=finish&uploadid=${encodeURIComponent(uploadId)}`, {
        method: "POST",
        headers: { ...uploadHeaders, "Content-Type": "text/plain;charset=UTF-8" },
        body: `1:${crc}`,
        signal: AbortSignal.timeout(60_000),
    });
    const finishText = await finishResponse.text();
    if (!finishResponse.ok || !finishText.includes("Success")) {
        throw new Error(`完成上传失败：${finishText.slice(0, 200) || `HTTP ${finishResponse.status}`}`);
    }

    const commitParams = { Action: "CommitUploadInner", Version: VOD_API_VERSION, SpaceName: VOD_SPACE };
    const commitBody = JSON.stringify({ SessionKey: sessionKey, Functions: [{ name: "GetMeta" }] });
    const commitSigned = signVodRequest("POST", commitParams, commitBody, token, now());
    const commitResponse = await fetchImpl(`https://${VOD_HOST}/?${buildQuery(commitParams, Object.keys(commitParams))}`, {
        method: "POST",
        headers: {
            Authorization: commitSigned.authorization,
            "X-Amz-Date": commitSigned.date,
            "x-amz-security-token": token.sessionToken,
            "X-Amz-Content-Sha256": commitSigned.contentHash,
            "Content-Type": "application/json",
        },
        body: commitBody,
        signal: AbortSignal.timeout(30_000),
    });
    const commitResult = asRecord((await readJson(commitResponse, "确认上传")).Result);
    if (!vid) vid = String(firstValue(commitResult.Vid) ?? "");
    if (!vid) throw new Error("上传完成但没有拿到 vid。");
    return { vid };
}
