#!/usr/bin/env node
// 从 custom-apps/interactive-wardrobe/（应用源码真身）生成 lib/builtin-apps/interactive-wardrobe-{source,meta}.ts。
//
// 链路：custom-apps/interactive-wardrobe/index.html + manifest.json + presets.json
//        └─ node scripts/build-interactive-wardrobe-dist.mjs
//            └── lib/builtin-apps/interactive-wardrobe-source.ts （入口 HTML + presets 资源，字符串分块 join）
//            └── lib/builtin-apps/interactive-wardrobe-meta.ts   （manifest + buildInteractiveWardrobeApp）
//
// 用法：node scripts/build-interactive-wardrobe-dist.mjs
// 改了应用源码之后跑一次即可；生成物提交进仓库。
// 同时校验 manifest permissions 全部落在 lib/custom-app-types.ts 的 CustomAppPermission 联合类型里。
//
// 与手作 / 专注不同：互动衣橱不在桌面壳里逐处特殊处理，而是首次启动时自动装成一条普通的
// 已安装记录（见 lib/builtin-apps/wardrobe-builtin.ts），所以这里连 presets.json 也按 zip 安装
// 的同一种资源格式（CustomAppAsset）一起生成。

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const appDir = path.join(root, "custom-apps", "interactive-wardrobe");
const libDir = path.join(root, "lib", "builtin-apps");

const html = fs.readFileSync(path.join(appDir, "index.html"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(appDir, "manifest.json"), "utf8"));
const presetsBytes = fs.readFileSync(path.join(appDir, "presets.json"));

// ---- 权限校验 ----
const typesSrc = fs.readFileSync(path.join(root, "lib", "custom-app-types.ts"), "utf8");
const unionMatch = typesSrc.match(/export type CustomAppPermission =([\s\S]*?);/);
if (!unionMatch) { console.error("❌ 无法定位 CustomAppPermission 类型"); process.exit(2); }
const allowed = new Set([...unionMatch[1].matchAll(/"([a-zA-Z0-9._]+)"/g)].map(m => m[1]));
const declared = manifest.permissions ?? [];
const unknown = declared.filter(p => !allowed.has(p));
console.log(`permissions: declared=${declared.length} union=${allowed.size}`);
if (unknown.length > 0) {
  console.error("❌ manifest 里存在宿主不认识的权限（运行时会被 requirePermission 拒绝）：", unknown);
  process.exit(1);
}
console.log("✅ permission check OK");

// ---- interactive-wardrobe-source.ts ----
const CHUNK = 120_000;
const chunks = [];
for (let i = 0; i < html.length; i += CHUNK) chunks.push(html.slice(i, i + CHUNK));
const q = s => JSON.stringify(s);
const sourceTs = [
  "/**",
  " * 内置「互动衣橱」的入口 HTML 与 presets 资源。",
  " *",
  " * 由 scripts/build-interactive-wardrobe-dist.mjs 从 custom-apps/interactive-wardrobe/ 生成，不要手改。",
  " * 单独成一个模块是为了别把 ~500KB 的 HTML 拖进主 bundle：只有自动安装（wardrobe-builtin.ts）",
  " * 和桌面壳打开应用时才会动态 import。",
  " */",
  `export const INTERACTIVE_WARDROBE_APP_ID = ${q(manifest.id)};`,
  "export const INTERACTIVE_WARDROBE_ENTRY_HTML = [",
  ...chunks.map(c => "  " + q(c) + ","),
  '].join("");',
  "/** zip 包里声明的 presets.json；与 zip 安装得到的资源同格式。 */",
  "export const INTERACTIVE_WARDROBE_PRESETS_ASSET: { path: string; mime: string; dataUrl: string } = {",
  `  path: ${q("presets.json")},`,
  `  mime: ${q("application/json;charset=utf-8")},`,
  `  dataUrl: ${q("data:application/json;base64," + presetsBytes.toString("base64"))},`,
  "};",
].join("\n") + "\n";
fs.writeFileSync(path.join(libDir, "interactive-wardrobe-source.ts"), sourceTs);
console.log(`✅ interactive-wardrobe-source.ts: ${chunks.length} chunks / ${html.length} chars`);

// ---- interactive-wardrobe-meta.ts ----
const metaTs = `/** 内置「互动衣橱」的元信息（不含 HTML 本体）。
 *
 * · 本文件：id / 名称 / 版本 / manifest，体积很小，任何模块都可以直接 import。
 * · interactive-wardrobe-source.ts：入口 HTML（~500KB），只在自动安装和打开应用时动态 import。
 *
 * 安装方式与手作 / 专注不同：不在桌面壳里特殊处理，而是首次启动自动装成普通的已安装记录，
 * 老用户已有的记录就地更新（app id 和数据都不动），见 wardrobe-builtin.ts。
 * 本文件由 scripts/build-interactive-wardrobe-dist.mjs 生成，不要手改 manifest 部分。
 */
import type { CustomAppAsset, InstalledCustomApp } from "../custom-app-types";

export const INTERACTIVE_WARDROBE_APP_ID = ${q(manifest.id)};
export const INTERACTIVE_WARDROBE_APP_NAME = ${q(manifest.name)};
export const INTERACTIVE_WARDROBE_APP_VERSION = ${q(manifest.version)};
export const INTERACTIVE_WARDROBE_APP_DESCRIPTION = ${q(manifest.description)};

/** 用户在内置版出现过之后又手动卸载：记住这个选择，下次启动不再自动装回来。 */
export const INTERACTIVE_WARDROBE_OPT_OUT_KEY = "ai_phone_builtin_wardrobe_optout_v1";

/** 内置版的安装检查至少跑过一次；只有这之后用户再卸载，才记成「不想要」。 */
export const INTERACTIVE_WARDROBE_SEEN_KEY = "ai_phone_builtin_wardrobe_seen_v1";

export const INTERACTIVE_WARDROBE_MANIFEST: InstalledCustomApp["manifest"] =
  ${JSON.stringify(manifest, null, 2)} as InstalledCustomApp["manifest"];

/** 市场版 / zip 导入版的运行时 id 形如 app_<manifestId>_<随机后缀>。 */
const LEGACY_RUNTIME_ID_PREFIX = "app_" + INTERACTIVE_WARDROBE_APP_ID;

/**
 * 判断一条已安装记录是不是互动衣橱。
 * 按运行时 id、manifest.id、显示名三路匹配：zip 导入会生成随机后缀的运行时 id，
 * 只认其中一个会认不出老用户已经装好的那一版。
 */
export function isInteractiveWardrobeAppRecord(app: Pick<InstalledCustomApp, "id" | "manifest">): boolean {
  const manifestId = String(app.manifest?.id ?? "").trim();
  return app.id === INTERACTIVE_WARDROBE_APP_ID
    || manifestId === INTERACTIVE_WARDROBE_APP_ID
    || app.id.startsWith(LEGACY_RUNTIME_ID_PREFIX)
    || String(app.manifest?.name ?? "").trim() === INTERACTIVE_WARDROBE_APP_NAME;
}

/** zip 包里声明了 icon.png 但没随包提供，桌面图标走普通自定义应用的默认样式。 */
export function buildInteractiveWardrobeApp(
  entryHtml: string,
  presetsAsset?: Pick<CustomAppAsset, "path" | "mime" | "dataUrl">,
): InstalledCustomApp {
  return {
    id: INTERACTIVE_WARDROBE_APP_ID,
    name: INTERACTIVE_WARDROBE_APP_NAME,
    version: INTERACTIVE_WARDROBE_APP_VERSION,
    author: ${q(manifest.author ?? "")},
    description: INTERACTIVE_WARDROBE_APP_DESCRIPTION,
    entryHtml,
    permissions: (INTERACTIVE_WARDROBE_MANIFEST.permissions ?? []) as InstalledCustomApp["permissions"],
    manifest: INTERACTIVE_WARDROBE_MANIFEST,
    assets: presetsAsset
      ? { [presetsAsset.path]: { path: presetsAsset.path, mime: presetsAsset.mime, dataUrl: presetsAsset.dataUrl } }
      : {},
    installedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}
`;
fs.writeFileSync(path.join(libDir, "interactive-wardrobe-meta.ts"), metaTs);
console.log("✅ interactive-wardrobe-meta.ts written");
