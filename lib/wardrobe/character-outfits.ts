import type { Character } from "../character-types";
import { loadCharacters } from "../character-storage";
import { simpleLLMCall } from "../api-helpers";
import { loadApiConfigs, loadBindingConfig, loadWorldBooks, resolveAuxiliaryApiConfig, resolveBinding } from "../settings-storage";
import { loadChatMessages, loadChatSessions } from "../chat-storage";
import { prepareShortTermContext } from "../short-term-assembler";
import { loadVirtualLifeState } from "../life/life-storage";
import { isKvHydrated, kvGet, kvSet, registerKvMigration } from "../kv-db";
import {
  appendCustomAppTimelineEntry,
  loadInstalledCustomApps,
  readCustomAppCollectionRaw,
  writeCustomAppCollection,
} from "../custom-app-storage";
import { INTERACTIVE_WARDROBE_APP_ID, isInteractiveWardrobeAppRecord } from "../builtin-apps/interactive-wardrobe-meta";
import { storeMediaBase64 } from "../media-cache-storage";

/**
 * 角色的「今日着装」：随生活系统的一周行程一起生成一周穿搭，之后每天自动换，不再调用模型。
 *
 * 数据就存在互动衣橱自己的集合里（和 App 内手动挑选的今日穿搭是同一份），所以衣橱里能直接看到、
 * 也能手动改；生图服务从这里同步读出今天这一身，写进提示词。凌晨 6 点才算新的一天。
 */

type Row = Record<string, unknown>;

/** 衣橱的「一天」从早上 6 点开始：跨夜聊天时穿搭不会在零点突然换掉。 */
const DAY_START_HOUR = 6;
/** 同一个角色同一周，生成失败后至少隔这么久才会再试（跨重载持久化节流）。 */
const ATTEMPT_INTERVAL_MS = 3 * 60 * 60 * 1000;
/** 生图时发现角色还没有今日着装：最多等这么久让后台补生成，超时就先按没有着装出图。 */
const LAZY_WAIT_MS = 12_000;
const USER_OWNER = "user";
const WEEKDAY_NAMES = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
/** 画面里已经明确写了特殊穿着时不套今日着装（睡衣、泳装、制服、古装……）。 */
const SPECIAL_OUTFIT_PATTERN = /睡衣|睡袍|浴袍|浴巾|泳衣|泳装|泳裤|比基尼|婚纱|礼服|旗袍|和服|浴衣|汉服|校服|制服|病号服|囚服|铠甲|盔甲|法袍|道袍|cos服|cosplay|Cosplay|一丝不挂|裸体|裸身|没穿衣服|未着寸缕|戏服|婚服|丧服|军训服/;

const WEEK_OUTFIT_MARKERS_KEY = "ai_phone_wardrobe_week_outfit_markers_v1";
registerKvMigration(WEEK_OUTFIT_MARKERS_KEY);
type WeekOutfitMarker = { weekStart: string; done: boolean; attemptedAt: number };

function loadWeekOutfitMarkers(): Record<string, WeekOutfitMarker> {
  try {
    const parsed = JSON.parse(kvGet(WEEK_OUTFIT_MARKERS_KEY) || "{}") as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, WeekOutfitMarker> : {};
  } catch {
    return {};
  }
}

function readWeekOutfitMarker(characterId: string): WeekOutfitMarker | null {
  const marker = loadWeekOutfitMarkers()[characterId];
  return marker && typeof marker.weekStart === "string" ? marker : null;
}

function writeWeekOutfitMarker(characterId: string, marker: WeekOutfitMarker): void {
  try {
    const all = loadWeekOutfitMarkers();
    all[characterId] = marker;
    // 只保留最近活跃的角色记录，避免长时间使用后无限增长。
    const entries = Object.entries(all)
      .sort((a, b) => b[1].attemptedAt - a[1].attemptedAt)
      .slice(0, 80);
    kvSet(WEEK_OUTFIT_MARKERS_KEY, JSON.stringify(Object.fromEntries(entries)));
  } catch {
    /* 标记写入失败时仍由内存里的 inflight/时间节流兜底 */
  }
}

const inflight = new Map<string, Promise<boolean>>();
const lastAttempt = new Map<string, number>();
const collectionCache = new Map<string, { raw: string | null; rows: Row[] }>();
/** 生成的任务排队串行执行：第一次打开时角色多，也不至于同时打出一排请求。 */
const queue: Array<() => Promise<void>> = [];
let pumping = false;
let dataId: string | null = null;
let dataIdCheckedAt = 0;

const str = (value: unknown): string => typeof value === "string" ? value.trim() : "";
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const strings = (value: unknown): string[] => list(value).map(str).filter(Boolean);
const clip = (value: string, max: number) => value.length > max ? value.slice(0, max) : value;
const pad2 = (value: number) => String(value).padStart(2, "0");

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function wardrobeDayKey(date: Date = new Date()): string {
  const shifted = new Date(date.getTime() - DAY_START_HOUR * 3600_000);
  return `${shifted.getFullYear()}-${pad2(shifted.getMonth() + 1)}-${pad2(shifted.getDate())}`;
}

/** 某个衣橱日的早上 6 点。 */
function dayStart(dayKey: string): Date {
  const [year, month, day] = dayKey.split("-").map(Number);
  return new Date(year, month - 1, day, DAY_START_HOUR, 0, 0, 0);
}

/** 这一周 7 个衣橱日（周一到周日），以 anchor 所在的那一周为准。 */
export function wardrobeWeekDays(anchor: Date = new Date()): string[] {
  const shifted = new Date(anchor.getTime() - DAY_START_HOUR * 3600_000);
  const monday = new Date(shifted.getFullYear(), shifted.getMonth(), shifted.getDate() - ((shifted.getDay() + 6) % 7));
  return Array.from({ length: 7 }, (_, index) => {
    const day = new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + index);
    return `${day.getFullYear()}-${pad2(day.getMonth() + 1)}-${pad2(day.getDate())}`;
  });
}

/** 衣橱数据挂在「已安装记录」的 id 下；老用户装过的 zip 版运行时 id 带随机后缀，要按记录找。 */
function resolveDataId(): string {
  if (dataId) return dataId;
  // 本地数据还没载入完时查不到安装记录是正常的：这次不算进 10 秒节流，载入后再查一次。
  if (!isKvHydrated()) return INTERACTIVE_WARDROBE_APP_ID;
  const now = Date.now();
  if (now - dataIdCheckedAt < 10_000) return INTERACTIVE_WARDROBE_APP_ID;
  dataIdCheckedAt = now;
  const installed = loadInstalledCustomApps().find(isInteractiveWardrobeAppRecord);
  if (installed) dataId = installed.id;
  return dataId ?? INTERACTIVE_WARDROBE_APP_ID;
}

function readRows(collection: string): Row[] {
  const id = resolveDataId();
  const raw = readCustomAppCollectionRaw(id, collection);
  const cached = collectionCache.get(collection);
  // kv 缓存里的字符串没换过实例就一定没变，不用重新 parse（预览弹窗每敲一个字都会读一次）。
  if (cached && cached.raw === raw) return cached.rows;
  let rows: Row[] = [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) rows = parsed.filter((row): row is Row => Boolean(row && typeof row === "object" && !Array.isArray(row)));
    } catch { /* 坏数据按空集合处理，不覆盖原值。 */ }
  }
  collectionCache.set(collection, { raw, rows });
  return rows;
}

function writeRows(collection: string, rows: Row[]): void {
  writeCustomAppCollection(resolveDataId(), collection, rows);
  collectionCache.delete(collection);
  readRows(collection);
}

function readConfig(): Row {
  const data = readRows("cfg")[0]?.data;
  return data && typeof data === "object" && !Array.isArray(data) ? data as Row : {};
}

function isAutoOutfitsEnabled(): boolean {
  return readConfig().autoWeekOutfits !== false;
}

/** 自动排一周穿搭时给新加入衣柜的单品生成图片；默认关闭，文字永远先生成。 */
export function isAutoOutfitItemImagesEnabled(): boolean {
  return readConfig().autoOutfitItemImages === true;
}

/** 生图时要不要给这个人套上今日着装（衣橱设置里的总开关，角色还可以在 TA 的衣柜里单独关掉）。 */
function isOutfitInImagesEnabled(who: string): boolean {
  const config = readConfig();
  if (who === "__user__" || who === USER_OWNER) return config.outfitInImagesForUser !== false;
  if (config.outfitInImages === false) return false;
  const wardrobeCharacter = readRows("wchars").find(row => row.roleId === who);
  return wardrobeCharacter?.outfitInImages !== false;
}

export function getWardrobeLook(who: string, dayKey: string = wardrobeDayKey()): Row | null {
  const owner = who === "__user__" ? USER_OWNER : who;
  return readRows("looks").find(row => row.date === dayKey && row.who === owner) ?? null;
}

function itemNameById(itemId: unknown): string {
  return str(readRows("items").find(row => row.id === itemId)?.name);
}

/** 给绘画用的一身描述：优先用专门的画面描述，没有就用穿搭名 + 单品名。 */
export function describeWardrobeLook(look: Row | null): string {
  if (!look) return "";
  const description = str(look.desc);
  if (description) return description;
  const itemNames = strings(look.items).map(itemNameById).filter(Boolean);
  return [str(look.outfitName), itemNames.join("、")].filter(Boolean).join("：");
}

/**
 * 生图时这个人今天的着装描述；不该套的时候返回空字符串
 * （衣橱里关掉了、今天没有穿搭、或画面已经明确写了睡衣/泳装这类特殊穿着）。
 */
export function getOutfitForImage(who: string, description: string): string {
  if (!isOutfitInImagesEnabled(who)) return "";
  const look = getWardrobeLook(who);
  if (!look) return "";
  if (SPECIAL_OUTFIT_PATTERN.test(description)) return "";
  return describeWardrobeLook(look);
}

/**
 * 聊天前按需注入的「此刻穿搭」：角色和用户今天穿什么直接读衣橱当前状态，
 * 不往聊天里逐条发换装系统消息；换来换去只改这一块，下次调用自然读到最新。
 */
export function buildWardrobeOutfitContext(characterId: string): string {
  if (typeof window === "undefined" || !characterId) return "";
  try {
    const today = wardrobeDayKey();
    const userLook = getWardrobeLook(USER_OWNER, today);
    const characterLook = getWardrobeLook(characterId, today);
    const userOutfit = describeWardrobeLook(userLook);
    const characterOutfit = describeWardrobeLook(characterLook);
    if (!userOutfit && !characterOutfit) return "";
    const lines = ["【当前穿搭｜实时状态】"];
    if (userOutfit) lines.push(`用户现在穿着：${userOutfit}`);
    if (characterOutfit) {
      const reason = characterLook ? clip(str(characterLook.reason), 80) : "";
      lines.push(`你现在穿着：${characterOutfit}${reason ? `（${reason}）` : ""}`);
    }
    lines.push("这是此刻的穿着状态，可能随衣橱更换而变化；聊到穿着、出门或搭配时以这里为准，不需要复述换装通知。");
    return lines.join("\n");
  } catch {
    return "";
  }
}

/* ------------------------------------------------------------------ */
/* 桌宠的衣服颜色                                                       */
/* ------------------------------------------------------------------ */

/** 桌宠衣服的四个色块：上衣、裤子 / 裙子、配饰、点缀色（对应桌宠设置里的四个衣服色）。 */
export type PetOutfitColors = { main?: string; secondary?: string; accent?: string; extra?: string };
type PetOutfitSlot = keyof PetOutfitColors;
const PET_OUTFIT_SLOTS: PetOutfitSlot[] = ["main", "secondary", "accent", "extra"];
const HEX_COLOR_PATTERN = /^#[0-9a-f]{6}$/i;
const ONE_PIECE_PATTERN = /连衣裙|长裙|连身|连体|one ?piece|jumpsuit|吊带裙/i;
const ACCESSORY_PATTERN = /鞋|靴|包|帽|袜|领结|领带|领巾|腰带|皮带|围巾|丝巾|披肩|手套|项链|耳环|耳钉|手链|手镯|戒指|发夹|发饰|发卡|胸针|眼镜|手表/i;
const TOP_PATTERN = /衫|衣|服|装|背心|吊带|tee|shirt/i;
/** 衣橱的色系标签和描述里常见的颜色词 → 桌宠能直接用的代表色；排在前面的优先。 */
const COLOR_WORDS: Array<[RegExp, string]> = [
  [/白色系|奶白|米白|象牙白|珍珠白|雪花白|纯白|本白|月白|白/, "#f1eee8"],
  [/金属色|香槟|金/, "#d6b25e"],
  [/银/, "#c5c9d1"],
  [/黑色系|纯黑|墨黑|乌黑|曜石黑|黑/, "#34323a"],
  [/粉色系|樱粉|藕粉|蜜桃粉|裸粉|玫瑰粉|芭比粉|粉/, "#eea6b8"],
  [/红色系|酒红|勃艮第|牛血红|正红|大红|砖红|枫叶红|石榴红|红/, "#cf4a5e"],
  [/橙色系|橘|橙/, "#ee8d45"],
  [/黄色系|鹅黄|明黄|柠檬黄|姜黄|芥末|奶黄|杏黄|黄/, "#ecc850"],
  [/绿色系|薄荷|牛油果|抹茶|豆绿|浅绿|军绿|墨绿|橄榄绿|森林绿|深绿|绿/, "#649b78"],
  [/蓝色系|牛仔|浅蓝|天蓝|湖蓝|雾霾蓝|克莱因蓝|藏青|藏蓝|海军蓝|深蓝|宝蓝|靛蓝|冰蓝|灰蓝|蓝/, "#4d74ad"],
  [/灰色系|浅灰|深灰|烟灰|炭灰|水泥灰|灰/, "#9294a0"],
  [/紫色系|薰衣草|香芋紫|浅紫|深紫|葡萄紫|紫罗兰|紫/, "#8f79c0"],
  [/青色系|蓝绿|青绿|湖绿|孔雀绿|青/, "#4f9ba0"],
  [/棕色系|驼色|卡其|沙色|奶茶色|摩卡|拿铁|燕麦|米色|杏色|奶油|奶咖|骆驼|焦糖|栗色|巧克力|咖啡|咖|褐|棕|茶色|驼/, "#a37c57"],
];

function hexOfColorWord(text: string): string {
  for (const [pattern, hex] of COLOR_WORDS) if (pattern.test(text)) return hex;
  return "";
}

/** 一件单品的颜色：先看色系标签，再看名称和描述里的颜色词。 */
function colorOfWardrobeItem(item: Row): string {
  for (const entry of strings(item.color)) {
    const hex = HEX_COLOR_PATTERN.test(entry) ? entry.toLowerCase() : hexOfColorWord(entry);
    if (hex) return hex;
  }
  return hexOfColorWord([str(item.name), str(item.desc), str(item.longDesc)].join(" "));
}

/** 按单品的分类决定它落在桌宠的哪个色块上；连衣裙单独记，因为它上下身是同一块颜色。 */
function slotOfWardrobeItem(item: Row): PetOutfitSlot | "dress" | "" {
  const category = str(item.cat);
  if (category === "下装") return "secondary";
  if (category === "鞋子" || category === "包包" || category === "配饰" || category === "头饰") return "accent";
  if (category === "套装" || category === "上装" || category === "外套") return ONE_PIECE_PATTERN.test(str(item.name)) ? "dress" : "main";
  if (category === "打底") return "extra";
  return "";
}

function colorsFromItems(itemIds: string[]): PetOutfitColors {
  const rows = readRows("items");
  const picked: Array<[PetOutfitSlot | "dress" | "", Row]> = [];
  for (const itemId of itemIds) {
    const item = rows.find(row => row.id === itemId);
    if (item) picked.push([slotOfWardrobeItem(item), item]);
  }
  const colors: PetOutfitColors = {};
  const top = picked.find(([slot]) => slot === "main" || slot === "dress");
  for (const [slot, item] of picked) {
    const hex = colorOfWardrobeItem(item);
    if (!hex || !slot) continue;
    if (slot === "dress") { colors.main ??= hex; continue; }
    // 只有已经有上衣时，打底才算内搭的点缀色；否则它就是身上那件主衣。
    if (slot !== "extra" || top) colors[slot] ??= hex;
    else colors.main ??= hex;
  }
  // 连衣裙 / 套装是一整件：桌宠的下半身也用它的主色，看起来才像一件连体的衣服。
  if (top?.[0] === "dress") colors.secondary ??= colors.main;
  return colors;
}

/** 单品一件都对不上（比如这一身只有一段画面描述）时，从描述里按出现的先后认颜色。 */
function colorsFromDescription(description: string): PetOutfitColors {
  const colors: PetOutfitColors = {};
  const seen: string[] = [];
  for (const segment of description.split(/[，,；;、。\n]/)) {
    const hex = hexOfColorWord(segment);
    if (!hex || seen.includes(hex)) continue;
    seen.push(hex);
    if (ONE_PIECE_PATTERN.test(segment)) colors.main ??= hex;
    else if (/裤|裙/.test(segment)) colors.secondary ??= hex;
    else if (ACCESSORY_PATTERN.test(segment)) colors.accent ??= hex;
    else if (TOP_PATTERN.test(segment)) colors.main ??= hex;
  }
  colors.main ??= seen[0];
  if (colors.main) colors.extra ??= seen.find(hex => hex !== colors.main && hex !== colors.secondary && hex !== colors.accent);
  return colors;
}

/**
 * 这个人今天的穿搭对应的桌宠衣服颜色；今天没有穿搭就返回 null（桌宠用回手动设的颜色）。
 * 优先用排穿搭时模型给的 colors；缺的色块按单品的分类和色系补，再不行就从描述里认。
 */
export function getPetOutfitColors(who: string, dayKey: string = wardrobeDayKey()): PetOutfitColors | null {
  if (typeof window === "undefined") return null;
  const look = getWardrobeLook(who, dayKey);
  if (!look) return null;
  const stored = look.colors && typeof look.colors === "object" && !Array.isArray(look.colors) ? look.colors as Row : {};
  const colors: PetOutfitColors = {};
  for (const slot of PET_OUTFIT_SLOTS) {
    const hex = str(stored[slot]).toLowerCase();
    if (HEX_COLOR_PATTERN.test(hex)) colors[slot] = hex;
  }
  for (const source of [colorsFromItems(strings(look.items)), colorsFromDescription(describeWardrobeLook(look))]) {
    for (const slot of PET_OUTFIT_SLOTS) if (source[slot]) colors[slot] ??= source[slot];
  }
  return PET_OUTFIT_SLOTS.some(slot => colors[slot]) ? colors : null;
}

/* ------------------------------------------------------------------ */
/* 生成一周穿搭                                                         */
/* ------------------------------------------------------------------ */

function seasonOfMonth(month: number): string {
  if (month >= 3 && month <= 5) return "春季";
  if (month >= 6 && month <= 8) return "夏季";
  if (month >= 9 && month <= 11) return "秋季";
  return "冬季";
}

function describeWeekSchedule(characterId: string, weekDays: string[]): string {
  const schedules = loadVirtualLifeState().schedules.filter(slot => slot.ownerType === "character" && slot.ownerId === characterId);
  return weekDays.map((dayKey, index) => {
    const start = dayStart(dayKey).getTime();
    const end = start + 24 * 3600_000;
    const seen = new Set<string>();
    const parts: string[] = [];
    for (const slot of [...schedules].sort((a, b) => a.startAt.localeCompare(b.startAt))) {
      const slotStart = new Date(slot.startAt).getTime();
      const slotEnd = new Date(slot.endAt).getTime();
      if (!Number.isFinite(slotStart) || !Number.isFinite(slotEnd) || slotStart >= end || slotEnd <= start) continue;
      const label = [slot.title, slot.plannedLocationName].filter(Boolean).join("·");
      if (!label || seen.has(label)) continue;
      seen.add(label);
      parts.push(label);
      if (parts.length >= 8) break;
    }
    return `${WEEKDAY_NAMES[index]} ${dayKey.slice(5)}：${parts.length ? parts.join("；") : "没有固定安排"}`;
  }).join("\n");
}

function describeWorldSetting(characterId: string): string {
  try {
    const bindings = loadBindingConfig();
    const ids = new Set([
      ...(resolveBinding(bindings, characterId, "chat").worldBookIds ?? []),
      ...(resolveBinding(bindings, characterId, "dwelling").worldBookIds ?? []),
    ]);
    if (!ids.size) return "";
    return clip(loadWorldBooks()
      .filter(book => ids.has(book.id))
      .flatMap(book => book.entries.filter(entry => !entry.disable).map(entry => [entry.comment, entry.key, entry.content].filter(Boolean).join("：")))
      .slice(0, 12)
      .join("\n"), 800);
  } catch {
    return "";
  }
}

/** 最近的状态：短期记忆（聊天摘要 + 各 App 时间线）加上生活系统里最近的几条记录。 */
function describeRecentLife(character: Character): string {
  const parts: string[] = [];
  try {
    const session = loadChatSessions().find(item => !item.isGroup && (item.characterId === character.id || item.contactId === character.id));
    const history = session ? loadChatMessages(session.id).slice(-24) : [];
    const context = prepareShortTermContext(character.id, `custom_app:${INTERACTIVE_WARDROBE_APP_ID}`, { history });
    const memory = context.recentBlocks.map(block => block.content).filter(Boolean).join("\n");
    if (memory) parts.push("近期记忆：\n" + clip(memory, 900));
  } catch { /* 记忆读不出来不影响生成穿搭。 */ }
  try {
    const timeline = loadVirtualLifeState().timeline.filter(entry => entry.actorId === character.id).slice(-10);
    if (timeline.length) {
      parts.push("最近的生活：\n" + timeline.map(entry => `- ${entry.title}${entry.locationName ? "（" + entry.locationName + "）" : ""}`).join("\n"));
    }
  } catch { /* 生活状态读不出来就跳过。 */ }
  return parts.join("\n");
}

function buildOutfitPrompt(character: Character, weekDays: string[]): { system: string; user: string; needItems: boolean } {
  const wardrobeItems = readRows("items").filter(row => (row.owner || USER_OWNER) === character.id && row.status !== "trash" && row.status !== "off");
  const needItems = wardrobeItems.length === 0;
  const recentLooks = readRows("looks")
    .filter(row => row.who === character.id && typeof row.date === "string" && row.date < weekDays[0])
    .slice(-7);
  const preferences = str(readRows("wchars").find(row => row.roleId === character.id)?.prefs);
  const persona = clip([character.persona, character.personality, ...(character.tags ?? [])].filter(Boolean).join("\n"), 900);
  const world = describeWorldSetting(character.id);
  const recentLife = clip(describeRecentLife(character), 600);
  const month = dayStart(weekDays[0]).getMonth() + 1;

  const wardrobeText = needItems
    ? "还没有衣柜。请第一次就为 TA 配齐常穿单品（8—12 件）：符合 TA 的性格、身份和世界观，风格统一，能互相搭配，并覆盖本周会出现的场合。"
    : wardrobeItems.slice(0, 30).map(row => `- ${str(row.name)}（${normalizeItemCategory(row.cat)}）：${clip(str(row.desc) || str(row.longDesc) || "—", 80)}`).join("\n");

  const user = [
    `请为角色「${character.name}」安排 ${weekDays[0]} 到 ${weekDays[6]} 这一周的穿搭。`,
    `【角色人设与性格】\n${persona || "（未填写）"}`,
    `【世界观设定（决定服装所处的时代与风格，古风 / 西幻 / 现代都要贴合）】\n${world || "（无额外设定，按现代日常处理）"}`,
    `【TA 最近的状态（只用来把握心情和喜好，不要照抄进穿搭说明）】\n${recentLife || "（暂无）"}`,
    `【本周行程（每天的搭配要贴合这一天的安排）】\n${describeWeekSchedule(character.id, weekDays)}`,
    `【季节】${seasonOfMonth(month)}（${month} 月）`,
    `【TA 的衣橱现有衣物】\n${wardrobeText}`,
    `【TA 最近穿过的（避免连续几天重复同一身）】\n${recentLooks.length ? recentLooks.map(row => `- ${row.date}：${str(row.outfitName) || "（未命名）"}`).join("\n") : "（无）"}`,
    `【用户给 TA 的穿搭偏好备注】\n${preferences || "（无）"}`,
    "【要求】",
    `1. days 必须正好 7 项，day 依次为 ${weekDays.join("、")}；每一天的搭配要贴合那天的行程和场合（运动穿运动装、居家穿居家服、正式场合穿得体）。`,
    `2. 每次都要在 items 里为 TA 的衣橱补充本周真正会穿的新单品：${needItems ? "第一次给 8—12 件" : "给 3—8 件现有衣物里没有的（不要重复已有单品，先看现有衣物缺什么再补）"}；要符合 TA 的人设、年龄、身份、世界观、季节和本周行程，能互相搭配。新单品会自动加入 TA 的衣橱。`,
    "3. days 里引用的衣物名必须是「TA 的衣橱现有衣物」或你这次在 items 里新增的单品名，不要编造不存在的名字。",
    "4. 每天只写一套完整穿搭（不要一天排上午/下午两套）。items 只列这一套当天真正穿在身上的 3—6 件单品，必须和 desc 完全对应；desc 只写这一套衣服鞋子和配饰的外观与层次，不要写人物长相，不要写品牌，不超过 50 字。",
    "5. 搭配规则：一套里品类不要重复（上装/打底 1 件、外套 1 件、下装 1 件、鞋 1 双、配饰最多 2 件）；选了「套装」时，items 里只再配鞋和配饰（冷的话最多加一件外套），不要再配上装、打底或下装；冬季不要把厚羽绒服和短裤搭在一起；不要因为衣橱里有就硬选明显不合 TA 年龄/性别/风格或和当天场合冲突的单品。",
    "6. reason 用 TA 自己的口吻，一句话说明为什么今天这么穿，不超过 20 字。",
    '7. 只输出一个 JSON 对象，结构：{"styleBrief":"一句话概括 TA 的审美倾向","items":[{"name":"","cat":"","desc":"","season":["冬季"],"color":["黑色系"],"style":["酷飒"],"scene":["通勤"],"material":"","note":""}],"days":[{"day":"YYYY-MM-DD","name":"","items":["衣物名"],"desc":"","reason":"","occasion":"","colors":{"main":"#RRGGBB","secondary":"#RRGGBB","accent":"#RRGGBB","extra":"#RRGGBB"}}]}',
    "8. items 里的 cat 必须严格是以下 9 个之一：套装 / 上装 / 外套 / 打底 / 下装 / 头饰 / 配饰 / 鞋子 / 包包（鞋靴写「鞋子」，裤子裙子写「下装」，包写「包包」，不要用别名）。",
    "9. colors 是这一身实际的四个主色（十六进制），要和 desc 里写的颜色一致：main 是上衣或主体单品，secondary 是裤子或裙子（连衣裙就填它的第二种颜色，没有就和 main 相同），accent 是鞋子、包或配饰，extra 是内搭或点缀色。",
    "10. 直接输出 JSON 正文，不要思考过程、不要解释、不要 Markdown 代码块。信息尽量简短，确保在一个 JSON 里完整输出 7 天。",
  ].join("\n\n");

  return {
    system: "你是虚拟生活里角色们的穿搭助理。你懂服装搭配，也尊重每个角色的人设和所处的世界。直接按要求输出 JSON，不要输出任何解释、思考过程或 JSON 以外的文字。",
    user,
    needItems,
  };
}

function parseJsonObject(text: string): Row | null {
  const first = text.indexOf("{");
  const last = text.lastIndexOf("}");
  if (first < 0 || last <= first) return null;
  try {
    const parsed = JSON.parse(text.slice(first, last + 1)) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Row : null;
  } catch {
    return null;
  }
}

const ITEM_CATEGORIES = new Set(["套装", "上装", "外套", "打底", "下装", "头饰", "配饰", "鞋子", "包包"]);

/** 模型常把分类写成「鞋履 / 上衣 / 长裤 / 靴子 / 包袋」这类别名；统一归到衣橱的 9 个一级分类。 */
export function normalizeItemCategory(raw: unknown): string {
  const value = str(raw);
  if (ITEM_CATEGORIES.has(value)) return value;
  if (/套装|连体|背带套|套裙/.test(value)) return "套装";
  if (/鞋|靴/.test(value)) return "鞋子";
  if (/包/.test(value)) return "包包";
  if (/头饰|发饰|发夹|发箍|发带|帽/.test(value)) return "头饰";
  if (/配饰|饰品|首饰|围巾|手套|腰带|项链|耳环|耳钉|手链|手镯|戒指|胸针|眼镜|手表|领带|领结/.test(value)) return "配饰";
  if (/打底|内搭|内衣/.test(value)) return "打底";
  if (/下装|裤|裙/.test(value)) return "下装";
  if (/外套|大衣|夹克|羽绒|风衣|开衫|马甲|西装|大褂/.test(value)) return "外套";
  if (/上装|上衣|衫|毛衣|卫衣|背心|吊带|T恤|tee|衬衫/i.test(value)) return "上装";
  return "上装";
}

/** 模型给的一身配色：只收合法的十六进制色，一个都没有就不往穿搭记录里写。 */
function petOutfitColorsOf(value: unknown): PetOutfitColors | null {
  const input = value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
  const colors: PetOutfitColors = {};
  for (const slot of PET_OUTFIT_SLOTS) {
    const hex = str(input[slot]).toLowerCase();
    if (HEX_COLOR_PATTERN.test(hex)) colors[slot] = hex;
  }
  return PET_OUTFIT_SLOTS.some(slot => colors[slot]) ? colors : null;
}

/** 把模型给的一周穿搭落进衣橱：新单品进 items，审美概括进角色档案，每天一身进 looks（已有的那天不动）。 */
function applyWeekPlan(character: Character, weekDays: string[], plan: Row): { looksAdded: number; newItems: Row[] } {
  const now = new Date().toISOString();
  const ownedItems = (): Row[] => readRows("items").filter(row => (row.owner || USER_OWNER) === character.id);

  const newItems = list(plan.items)
    .filter((item): item is Row => Boolean(item && typeof item === "object" && !Array.isArray(item)))
    .filter(item => str(item.name));
  let additions: Row[] = [];
  if (newItems.length) {
    const rows = readRows("items");
    const existing = new Set(rows.filter(row => (row.owner || USER_OWNER) === character.id).map(row => str(row.name)));
    additions = newItems.filter(item => !existing.has(str(item.name))).slice(0, 14).map(item => ({
      id: uid("item"),
      name: clip(str(item.name), 60),
      cat: normalizeItemCategory(item.cat),
      season: strings(item.season).slice(0, 4),
      style: strings(item.style).slice(0, 6),
      color: strings(item.color).slice(0, 4),
      feature: [],
      scene: strings(item.scene).slice(0, 6),
      custom: [],
      desc: clip(str(item.desc), 300),
      longDesc: "",
      match: [],
      material: clip(str(item.material), 40),
      note: clip(str(item.note), 120),
      source: "AI 按人设生成",
      prompt: "",
      negPrompt: "",
      status: "ok",
      fav: false,
      cover: "",
      extra: [],
      outfitIds: [],
      history: [],
      owner: character.id,
      createdAt: now,
      updatedAt: now,
    }));
    if (additions.length) writeRows("items", [...rows, ...additions]);
  }

  const styleBrief = clip(str(plan.styleBrief), 200);
  const wardrobeCharacters = readRows("wchars");
  const index = wardrobeCharacters.findIndex(row => row.roleId === character.id);
  if (index >= 0) {
    const next: Row = { ...wardrobeCharacters[index], updatedAt: now };
    if (styleBrief && !str(next.prefs)) next.prefs = styleBrief;
    wardrobeCharacters[index] = next;
  } else {
    wardrobeCharacters.push({
      id: uid("wchar"), roleId: character.id, name: character.name, prefs: styleBrief, avoid: [], styleId: "", promptTpl: "",
      memoryOn: true, visible: true, useFav: true, usePool: true, useHistory: true,
      itemIds: [], favItemIds: [], recs: [], evals: [], autoWardrobe: true, createdAt: now, updatedAt: now,
    });
  }
  writeRows("wchars", wardrobeCharacters);

  const owned = ownedItems();
  const resolveItemId = (name: string) => owned.find(row => str(row.name) === name)?.id
    ?? (owned.find(row => str(row.name).includes(name) || name.includes(str(row.name)))?.id ?? "");
  const looks = readRows("looks");
  let added = 0;
  for (const day of list(plan.days)) {
    const row = day && typeof day === "object" ? day as Row : {};
    const dayKey = str(row.day);
    if (!weekDays.includes(dayKey) || (!str(row.desc) && !strings(row.items).length)) continue;
    if (looks.some(look => look.date === dayKey && look.who === character.id)) continue;
    const colors = petOutfitColorsOf(row.colors);
    looks.push({
      id: uid("look"), date: dayKey, who: character.id, at: now,
      outfitName: clip(str(row.name), 60) || "今日穿搭",
      items: strings(row.items).map(resolveItemId).filter(Boolean).slice(0, 12),
      desc: clip(str(row.desc), 400),
      reason: clip(str(row.reason), 120),
      occasion: clip(str(row.occasion), 20),
      ...(colors ? { colors } : {}),
      by: "auto", source: "一周穿搭", auto: true, weekStart: weekDays[0],
    });
    added += 1;
  }
  if (added) writeRows("looks", looks);
  return { looksAdded: added, newItems: additions };
}

/* ------------------------------------------------------------------ */
/* 自动给新加入衣柜的单品生成图片（可选，默认关闭）                       */
/* ------------------------------------------------------------------ */

const itemImageQueue: Array<{ character: Character; item: Row }> = [];
let itemImagePumping = false;

function buildItemImagePrompt(item: Row, withReference: boolean): string {
  const defaults = readConfig().genDefaults;
  const d = defaults && typeof defaults === "object" && !Array.isArray(defaults) ? defaults as Row : {};
  const parts = [str(item.name)];
  if (str(item.desc)) parts.push(str(item.desc));
  if (str(item.material)) parts.push("材质：" + str(item.material));
  if (strings(item.color).length) parts.push("色系：" + strings(item.color).join("、"));
  if (strings(item.style).length) parts.push("风格：" + strings(item.style).join("、"));
  if (strings(item.feature).length) parts.push("款式特征：" + strings(item.feature).join("、"));
  if (str(d.picture)) parts.push("画面要求：" + str(d.picture));
  if (str(d.frame)) parts.push("构图：" + str(d.frame));
  if (str(d.light)) parts.push("光线：" + str(d.light));
  if (str(d.bg)) parts.push("背景：" + str(d.bg));
  if (str(d.quality)) parts.push("质量：" + str(d.quality));
  if (withReference) parts.push("画风与人物参考图保持一致：参考图是二次元就画成二次元插画，是写实照片就保持写实，不要擅自改成别的画风；画面里只出现衣服单品，不要出现人物、人脸或模特");
  let prompt = parts.join("，");
  const negative = str(d.negative);
  if (negative) prompt += "。负面：" + negative;
  return prompt;
}

async function generateItemCover(character: Character, queued: Row): Promise<void> {
  const itemId = str(queued.id);
  const current = readRows("items").find(row => row.id === itemId);
  if (!current || str(current.cover)) return;
  if (!loadApiConfigs().length) return;
  // 动态引入：image-generation-service 也会引用本模块（给生图套今日着装），避免模块循环依赖。
  const { generateImageFromConfiguredApi, hasCharacterReferenceImage } = await import("../image-generation-service");
  const withReference = hasCharacterReferenceImage(character.id);
  const result = await generateImageFromConfiguredApi({
    description: clip(buildItemImagePrompt(current, withReference), 1800),
    ...(withReference ? { characterId: character.id, useReferenceImage: true } : {}),
    outfitMode: "off",
    appId: `custom_app:${resolveDataId()}`,
    storeInMediaCache: false,
  }).catch(error => {
    console.warn("[WardrobeOutfits] item image failed", error);
    return null;
  });
  if (!result || !result.dataUrl.startsWith("data:")) return;
  const comma = result.dataUrl.indexOf(",");
  if (comma < 0) return;
  const mime = result.mimeType || result.dataUrl.slice(5, comma).split(";")[0] || "image/png";
  const stored = await storeMediaBase64(result.dataUrl.slice(comma + 1), mime);
  const refs = readRows("__media_refs");
  if (!refs.some(row => str(row.id) === stored.ref)) {
    writeRows("__media_refs", [{ id: stored.ref, mime: stored.mime, category: stored.category, createdAt: new Date().toISOString() }, ...refs]);
  }
  const rows = readRows("items");
  const target = rows.find(row => row.id === itemId);
  if (!target) return;
  target.cover = stored.ref;
  target.updatedAt = new Date().toISOString();
  writeRows("items", rows);
}

async function pumpItemImages(): Promise<void> {
  if (itemImagePumping) return;
  itemImagePumping = true;
  try {
    while (itemImageQueue.length) {
      const job = itemImageQueue.shift();
      if (!job) continue;
      try { await generateItemCover(job.character, job.item); }
      catch (error) { console.warn("[WardrobeOutfits] item cover failed", error); }
    }
  } finally {
    itemImagePumping = false;
  }
}

/** 新单品文字已经入库；只有用户打开「自动生成新衣物图片」时才在后台补图，不阻塞一周穿搭生成。 */
function enqueueAutoItemImages(character: Character, items: Row[]): void {
  if (!items.length || !isAutoOutfitItemImagesEnabled()) return;
  for (const item of items) itemImageQueue.push({ character, item });
  void pumpItemImages();
}

async function generateCharacterWeekOutfits(character: Character, weekDays: string[]): Promise<boolean> {
  if (!loadApiConfigs().length) return false;
  const config = resolveAuxiliaryApiConfig("memorySummaryApiConfigId") ?? loadApiConfigs()[0];
  if (!config) return false;
  const prompt = buildOutfitPrompt(character, weekDays);
  // 推理模型会先花掉不少 token 思考；之前 2600 会在输出 JSON 前就被截断，这里给足并允许重试一次。
  const attempts = [{ suffix: "", temperature: 0.6 }, { suffix: "\n\n请直接输出完整的 JSON 正文，不要任何思考过程、解释或 Markdown。", temperature: 0.4 }];
  for (const attempt of attempts) {
    const result = await simpleLLMCall(config, [
      { role: "system", content: prompt.system },
      { role: "user", content: prompt.user + attempt.suffix },
    ], { temperature: attempt.temperature, max_tokens: 8192, label: "wardrobe-week-outfits" });
    if (result.error) {
      // 网络/接口失败不做同轮重试，避免一次同步就连续打出多个失败请求。
      console.warn("[WardrobeOutfits] weekly outfits request failed", result.error);
      break;
    }
    const plan = parseJsonObject(String(result.content ?? ""));
    if (!plan) {
      console.warn("[WardrobeOutfits] weekly outfits JSON missing", result.wasTruncated ? "truncated" : result.finishReason || "unknown");
      continue;
    }
    const applied = applyWeekPlan(character, weekDays, plan);
    if (applied.newItems.length) enqueueAutoItemImages(character, applied.newItems);
    // 拿到有效计划即视为本周已处理（即使部分日期已存在或模型漏了某天），
    // 不再让“新增了单品但少一天”触发无休止的新一轮调用和重复加衣服。
    return true;
  }
  return false;
}

/** 同一角色同一周只会有一个在途任务；排队串行执行。 */
function startWeekOutfitGeneration(character: Character, weekDays: string[]): Promise<boolean> {
  const key = `${character.id}:${weekDays[0]}`;
  const running = inflight.get(key);
  if (running) return running;
  const existingMarker = readWeekOutfitMarker(character.id);
  if (existingMarker && existingMarker.weekStart === weekDays[0] && existingMarker.done) return Promise.resolve(false);
  writeWeekOutfitMarker(character.id, { weekStart: weekDays[0], done: false, attemptedAt: Date.now() });
  const task = new Promise<boolean>(resolve => {
    queue.push(async () => {
      try {
        resolve(await generateCharacterWeekOutfits(character, weekDays));
      } catch (error) {
        console.warn("[WardrobeOutfits] weekly outfits failed", error);
        resolve(false);
      }
    });
    void pump();
  }).then(ok => {
    if (ok) writeWeekOutfitMarker(character.id, { weekStart: weekDays[0], done: true, attemptedAt: Date.now() });
    return ok;
  }).finally(() => { inflight.delete(key); });
  inflight.set(key, task);
  return task;
}

async function pump(): Promise<void> {
  if (pumping) return;
  pumping = true;
  try {
    while (queue.length) {
      const task = queue.shift();
      if (task) await task();
    }
  } finally {
    pumping = false;
  }
}

/** 今天这一身生效后往角色的应用时间线里记一笔，TA 在聊天里就知道自己穿了什么（每天每角色只记一次）。 */
function noticeTodayLook(character: Character, today: string): void {
  const look = getWardrobeLook(character.id, today);
  if (!look || look.noticedAt) return;
  const outfitName = str(look.outfitName) || "今日穿搭";
  const itemNames = strings(look.items).map(itemNameById).filter(Boolean);
  const reason = str(look.reason);
  try {
    appendCustomAppTimelineEntry(
      { id: resolveDataId(), name: "互动衣橱" },
      {
        characterId: character.id,
        summary: `${character.name}今天穿的是「${outfitName}」${itemNames.length ? "：" + itemNames.join("、") : ""}。${reason}`.slice(0, 400),
        detail: "今日穿搭",
        appLabel: "今日穿搭",
        appEventId: `wardrobe-outfit:${character.id}:${today}`,
      },
    );
  } catch (error) {
    console.warn("[WardrobeOutfits] notice failed", error);
    return;
  }
  const looks = readRows("looks");
  const target = looks.find(row => row.id === look.id);
  if (target) {
    target.noticedAt = new Date().toISOString();
    writeRows("looks", looks);
  }
}

/**
 * 生活系统生成 / 刷新一周行程后调用：这一周还缺哪天的穿搭就补生成一次（每个角色每周最多一次模型调用），
 * 不缺就什么都不做。同步返回，不阻塞调用方。
 */
export function ensureCharacterOutfitsSynced(character: Character, anchor: Date = new Date()): void {
  if (!isAutoOutfitsEnabled()) return;
  const today = wardrobeDayKey(anchor);
  noticeTodayLook(character, today);
  const weekDays = wardrobeWeekDays(anchor);
  const marker = readWeekOutfitMarker(character.id);
  if (marker && marker.weekStart === weekDays[0]) {
    if (marker.done) return;
    if (Date.now() - marker.attemptedAt < ATTEMPT_INTERVAL_MS) return;
  }
  if (weekDays.every(day => day < today || getWardrobeLook(character.id, day))) {
    // 本周穿搭已完整存在：记录完成，后续不再重复检查/调用。
    if (!marker || marker.weekStart !== weekDays[0] || !marker.done) {
      writeWeekOutfitMarker(character.id, { weekStart: weekDays[0], done: true, attemptedAt: Date.now() });
    }
    return;
  }
  const key = `${character.id}:${weekDays[0]}`;
  if (inflight.has(key)) return;
  if (Date.now() - (lastAttempt.get(key) ?? 0) < ATTEMPT_INTERVAL_MS) return;
  lastAttempt.set(key, Date.now());
  void startWeekOutfitGeneration(character, weekDays);
}

/**
 * 生图前的兜底：出镜角色今天还没有着装时，在后台补生成这一周（通常是生活系统没打开过）。
 * 最多等 LAZY_WAIT_MS；超时就先出图，生成结果留给后面的图用。
 */
export async function ensureImageOutfitsReady(characterIds: string[], anchor: Date = new Date()): Promise<void> {
  if (!isAutoOutfitsEnabled()) return;
  const today = wardrobeDayKey(anchor);
  const weekStart = wardrobeWeekDays(anchor)[0];
  const pending = Array.from(new Set(characterIds)).filter(id => {
    if (!id || id === "__user__" || getWardrobeLook(id, today)) return false;
    const marker = readWeekOutfitMarker(id);
    if (marker && marker.weekStart === weekStart) {
      if (marker.done) return false;
      if (Date.now() - marker.attemptedAt < ATTEMPT_INTERVAL_MS) return false;
    }
    return true;
  });
  if (!pending.length) return;
  const roster = new Map(loadCharacters().map(character => [character.id, character]));
  const tasks = pending
    .map(id => roster.get(id))
    .filter((character): character is Character => Boolean(character))
    .map(character => startWeekOutfitGeneration(character, wardrobeWeekDays(anchor)));
  if (!tasks.length) return;
  await Promise.race([
    Promise.all(tasks),
    new Promise<void>(resolve => { window.setTimeout(resolve, LAZY_WAIT_MS); }),
  ]);
}
