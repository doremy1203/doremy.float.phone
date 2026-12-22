import { hydrateKvDb, kvGet, kvSet } from "../kv-db";
import type { InstalledCustomApp } from "../custom-app-types";
import { applyCustomAppRegistrationsAsync } from "../custom-app-registration";
import {
  CUSTOM_APP_PLACE_DESKTOP_EVENT,
  installCustomAppAsync,
  loadInstalledCustomApps,
  mergeCustomAppDataIntoTarget,
  saveInstalledCustomAppsAsync,
} from "../custom-app-storage";
import {
  buildInteractiveWardrobeApp,
  INTERACTIVE_WARDROBE_APP_ID,
  INTERACTIVE_WARDROBE_OPT_OUT_KEY,
  INTERACTIVE_WARDROBE_SEEN_KEY,
  isInteractiveWardrobeAppRecord,
} from "./interactive-wardrobe-meta";

/**
 * 内置「互动衣橱」的安装器。
 *
 * 和手作 / 专注不一样，衣橱不在桌面壳里逐处特殊处理，而是走所有自定义应用都在用的
 * 那条「安装 → 摆到桌面」通道：
 * · 第一次启动：装成一条普通的已安装记录，图标自动摆到桌面空位；
 * · 老用户已经装过 zip / 市场版：就地更新那条记录的代码（app id、数据、来源标记都不动），
 *   所以旧数据不需要搬家就能继续用；
 * · 旧版被卸载过但数据还留着：按运行时 id 前缀找回，归并进新装的这条；
 * · 内置版出现之后用户又手动卸载：记住这个选择，不再自动装回来。
 */
const LEGACY_RUNTIME_ID_PREFIX = "app_" + INTERACTIVE_WARDROBE_APP_ID;
/** 这台设备已经做过一次旧数据归并；之后启动不再全量扫描数据 key。 */
const LEGACY_DATA_MERGED_KEY = "ai_phone_builtin_wardrobe_legacy_merged_v1";

export type InteractiveWardrobeInstallResult = "installed" | "updated" | "kept" | "skipped" | "failed";

let ensurePromise: Promise<InteractiveWardrobeInstallResult> | null = null;

function versionParts(value: string | undefined): number[] | null {
  const parts = String(value ?? "").trim().split(".").map(part => Number(part));
  return parts.length > 0 && parts.every(part => Number.isFinite(part)) ? parts : null;
}

/** a 比 b 新返回正数；旧记录版本号读不出来时也认为内置版更新。 */
function compareVersions(a: string, b: string | undefined): number {
  const left = versionParts(a);
  const right = versionParts(b);
  if (!left) return -1;
  if (!right) return 1;
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const diff = (left[index] ?? 0) - (right[index] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** 版本号没变但代码变了（开发时改了内置源码重新构建，没顺手升版本号）：也按更新处理，免得新代码发不下去。 */
function hasNewerCode(existing: InstalledCustomApp, builtin: InstalledCustomApp): boolean {
  return compareVersions(builtin.version, existing.version) === 0 && existing.entryHtml !== builtin.entryHtml;
}

async function runEnsureInteractiveWardrobeInstalled(): Promise<InteractiveWardrobeInstallResult> {
  await hydrateKvDb();
  if (kvGet(INTERACTIVE_WARDROBE_OPT_OUT_KEY) === "1") return "skipped";
  kvSet(INTERACTIVE_WARDROBE_SEEN_KEY, "1");

  const apps = loadInstalledCustomApps();
  // 优先认内置版的固定 id：导入旧备份后可能同时存在旧 zip 版的运行时 id，不能让旧记录冒充内置版。
  const existing = apps.find(app => app.id === INTERACTIVE_WARDROBE_APP_ID)
    ?? apps.find(isInteractiveWardrobeAppRecord)
    ?? null;
  const source = await import("./interactive-wardrobe-source");
  const builtin = buildInteractiveWardrobeApp(source.INTERACTIVE_WARDROBE_ENTRY_HTML, source.INTERACTIVE_WARDROBE_PRESETS_ASSET);

  let record: InstalledCustomApp;
  let result: InteractiveWardrobeInstallResult;
  if (!existing) {
    record = await installCustomAppAsync(builtin);
    result = "installed";
  } else if (compareVersions(builtin.version, existing.version) > 0 || hasNewerCode(existing, builtin)) {
    // 先铺旧记录再盖内置版：旧记录独有的来源标记（市场条目 / 资源集市路径）保留，
    // id、安装时间、图标不动，entryHtml / manifest / 权限换成内置版。
    record = {
      ...existing,
      ...builtin,
      id: existing.id,
      name: existing.name || builtin.name,
      iconDataUrl: existing.iconDataUrl || builtin.iconDataUrl,
      installedAt: existing.installedAt || builtin.installedAt,
    };
    await saveInstalledCustomAppsAsync(apps.map(app => app.id === existing.id ? record : app));
    result = "updated";
  } else {
    record = existing;
    result = "kept";
  }
  if (result !== "kept") await applyCustomAppRegistrationsAsync(record);

  // 找回旧数据：zip / 市场版的运行时 id 带随机后缀，卸载后数据还留在那些 id 名下。
  // 装好、升级、这台设备还没归并过、或旧版记录又被备份导入带回来的时候各做一次（可重复执行）。
  const isLegacyRuntimeId = (id: string) => id !== record.id && id.startsWith(LEGACY_RUNTIME_ID_PREFIX);
  const legacyAppRecords = apps.filter(app => isLegacyRuntimeId(app.id));
  if (result !== "kept" || kvGet(LEGACY_DATA_MERGED_KEY) !== "1" || legacyAppRecords.length > 0) {
    await mergeCustomAppDataIntoTarget(record.id, isLegacyRuntimeId, record.name);
    kvSet(LEGACY_DATA_MERGED_KEY, "1");
  }
  // 旧 zip 版记录在导入旧备份后会重新出现、同 id 记录也可能被备份导出重复：数据已并入内置版后只留一条。
  const installedAfter = loadInstalledCustomApps();
  {
    const cleaned: InstalledCustomApp[] = [];
    let keptRecord = false;
    for (const app of installedAfter) {
      if (!isInteractiveWardrobeAppRecord(app)) { cleaned.push(app); continue; }
      if (app.id === record.id && !keptRecord) { keptRecord = true; cleaned.push(record); continue; }
      // 旧版运行时 id 的记录、同 id 的重复记录都丢掉
    }
    if (cleaned.length !== installedAfter.length) {
      await saveInstalledCustomAppsAsync(cleaned);
    }
  }

  if (result === "installed") {
    // 请求桌面摆放图标（应用市场安装走同一落位逻辑）
    window.dispatchEvent(new CustomEvent(CUSTOM_APP_PLACE_DESKTOP_EVENT, { detail: { appId: record.id } }));
  }
  return result;
}

/**
 * 确保互动衣橱已安装且是内置版的代码。重复调用只会真正执行一次；
 * 失败不抛出（下次启动会再试），返回 "failed"。
 */
export function ensureInteractiveWardrobeInstalled(): Promise<InteractiveWardrobeInstallResult> {
  if (!ensurePromise) {
    ensurePromise = runEnsureInteractiveWardrobeInstalled().catch(error => {
      console.warn("[InteractiveWardrobe] auto install failed", error);
      // 这次失败了就允许下次再试，不把失败结果缓存一整个会话。
      ensurePromise = null;
      return "failed" as const;
    });
  }
  return ensurePromise;
}

/**
 * 导入备份之后调用：备份可能把旧 zip 版「互动衣橱」的记录与数据一起恢复回来，
 * 这里重新跑一次内置版检查——升级记录、把旧数据并入内置版并去掉重复的旧入口。
 */
export async function syncInteractiveWardrobeAfterBackupImport(): Promise<InteractiveWardrobeInstallResult> {
  // 清掉“已经归并过”的标记，保证即使只剩旧数据 key 也会再合并一次。
  kvSet(LEGACY_DATA_MERGED_KEY, "");
  ensurePromise = null;
  return ensureInteractiveWardrobeInstalled();
}
