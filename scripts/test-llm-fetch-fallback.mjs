import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

// Exercise the production codec rather than a copied test implementation.
const source = await readFile("lib/llm-fetch.ts", "utf8");
const compiled = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
}).outputText;
const loaded = { exports: {} };
new Function("module", "exports", compiled)(loaded, loaded.exports);
const { llmFetch } = loaded.exports;

const gatewayUrl = "https://token-plan.example.com/compatible-mode/v1/models";
const chatUrl = "https://token-plan.example.com/compatible-mode/v1/chat/completions";
const calls = [];

// 1) 浏览器直连抛 TypeError（CORS/预检失败）→ 自动改走 /api/llm-proxy，GET 不转发 body
globalThis.window = {};
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  if (url === gatewayUrl) throw new TypeError("Failed to fetch");
  return new Response(JSON.stringify({ data: [{ id: "qwen-plus" }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
};
const getRes = await llmFetch(gatewayUrl, { method: "GET", headers: { Authorization: "Bearer sk-test" } });
assert.equal(getRes.status, 200);
assert.equal(calls.length, 2, "a CORS TypeError must trigger exactly one proxy retry");
assert.equal(calls[1].url, "/api/llm-proxy");
const forwardedGet = JSON.parse(calls[1].init.body);
assert.equal(forwardedGet.url, gatewayUrl);
assert.equal(forwardedGet.method, "GET");
assert.equal(forwardedGet.headers.Authorization, "Bearer sk-test");
assert.equal(forwardedGet.body, undefined);

// 2) POST 的 JSON body 原样交给代理（服务端透传 SSE/JSON）
calls.length = 0;
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  if (url === chatUrl) throw new TypeError("Failed to fetch");
  return new Response("data: {}", { status: 200, headers: { "content-type": "text/event-stream" } });
};
await llmFetch(chatUrl, {
  method: "POST",
  headers: { "Content-Type": "application/json", Authorization: "Bearer sk-test" },
  body: JSON.stringify({ model: "qwen-plus" }),
});
const forwardedPost = JSON.parse(calls[1].init.body);
assert.equal(forwardedPost.method, "POST");
assert.equal(JSON.parse(forwardedPost.body).model, "qwen-plus");

// 3) 用户取消（AbortError）不是 CORS 错误，不得重试代理
calls.length = 0;
globalThis.fetch = async (url) => {
  calls.push({ url });
  throw new DOMException("aborted", "AbortError");
};
await assert.rejects(
  () => llmFetch(chatUrl, { method: "POST", headers: {}, body: "{}" }),
  (error) => error.name === "AbortError",
);
assert.equal(calls.length, 1, "aborted requests must not be retried through the proxy");

// 4) 直连成功时不走代理
calls.length = 0;
globalThis.fetch = async (url) => {
  calls.push({ url });
  return new Response("ok", { status: 200 });
};
await llmFetch(gatewayUrl, { method: "GET" });
assert.equal(calls.length, 1);

// 5) 服务端（无 window）不自动回退，避免代理内部转发再绕回自己
delete globalThis.window;
calls.length = 0;
globalThis.fetch = async (url) => {
  calls.push({ url });
  throw new TypeError("network down");
};
await assert.rejects(() => llmFetch(gatewayUrl, { method: "GET" }));
assert.equal(calls.length, 1);

// 6) 同源相对路径不走代理
globalThis.window = {};
calls.length = 0;
globalThis.fetch = async (url) => {
  calls.push({ url });
  return new Response("ok", { status: 200 });
};
await llmFetch("/api/models", { method: "GET" });
assert.equal(calls[0].url, "/api/models");

console.log("llm fetch fallback tests passed");
