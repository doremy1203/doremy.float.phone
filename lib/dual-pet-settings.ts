"use client";

import { kvGet, kvSet } from "@/lib/kv-db";
import { DEFAULT_PET_APPEARANCE, type PetAppearance } from "@/lib/dual-pet-avatar";

export type PetParts = { hair: string; features: string; clothing: string; accessory: string };
export type PetColors = { skin: string; hair: string; eyes: string; outfitMain: string; outfitSecondary: string; outfitAccent: string; outfitExtra: string; hairAccessory: string; prop: string };
export type PetPalette = "a" | "b";
/** 一个角色小人的完整外观预设：各部位款式 + 全部颜色 + 程序化外观参数。 */
export type PetLookPreset = {
  parts: PetParts;
  colors: PetColors;
  appearance: PetAppearance;
};
export type DualPetSettings = {
  enabled: boolean; scale: number; opacity: number; showAffection: boolean; collapseActionEnabled: boolean;
  interactionPosition: "auto" | "top" | "bottom"; userLabel: string; roleLabel: string;
  /** What a plain tap on the user's own pet does. */
  userTapAction: "float" | "message" | "screenshot";
  userAppearance: PetAppearance; roleAppearance: PetAppearance; userAvatarRef?: string; roleAvatarRef?: string;
  userParts: PetParts; roleParts: PetParts; userPalette: PetPalette; rolePalette: PetPalette;
  userColors: PetColors; roleColors: PetColors;
  /** 每个角色独立的外观预设；未配置的角色使用上面的 roleParts/roleColors/roleAppearance 作为默认形象。 */
  rolePresets: Record<string, PetLookPreset>;
  /** 衣服的四个颜色跟着互动衣橱里的今日穿搭换；没有穿搭的日子用手动设的颜色。 */
  followWardrobeOutfit: boolean;
  allowAutonomousInteractions: boolean; interactionFrequency: "low" | "normal" | "high";
  /** Maximum real interactions before an AI chat reaction is guaranteed. */
  interactionAiReplyEvery: 4 | 6 | 8 | 10 | 12 | 16 | 20;
  /** With this on, dragging one pet while holding hands moves the other too. */
  followWhileHolding: boolean;
  kissRoleVariant: "01" | "02" | "03"; kissUserVariant: "01" | "02" | "03";
  /** Phone character the role pet stands for; "" follows the open/last private chat. */
  roleCharacterId: string;
  /** Status-bar fields (priority order) whose AI value becomes the mood value. */
  moodStateNames: string;
  /** Write every pet interaction into the character's chat as a system entry. */
  recordInteractions: boolean;
  /** Extra requirements appended when the character's AI writes lines for the library. */
  lineAiHint: string;
  customColorSwatches: string[];
};
export const PET_PART_LIMITS = { hair: 20, features: 8, clothing: 12, accessory: 10 } as const;
export const PET_COLOR_PRESETS = [
  { id: "sakura", label: "樱花奶霜", colors: { skin:"#f6d9cf", hair:"#76566d", eyes:"#8b647d", outfitMain:"#f4dce7", outfitSecondary:"#e8e3f3", outfitAccent:"#c78cae", outfitExtra:"#d8b8c9", hairAccessory:"#e7c6d8", prop:"#b99aae" } },
  { id: "ocean", label: "海盐雾蓝", colors: { skin:"#f1d6c4", hair:"#46566f", eyes:"#64839a", outfitMain:"#cbdce8", outfitSecondary:"#e9edf0", outfitAccent:"#829fb5", outfitExtra:"#a9c2cf", hairAccessory:"#d3c5dc", prop:"#8299a8" } },
  { id: "matcha", label: "抹茶拿铁", colors: { skin:"#f1d9c6", hair:"#665b48", eyes:"#71836a", outfitMain:"#d9e2ce", outfitSecondary:"#f1e8d6", outfitAccent:"#9eaa83", outfitExtra:"#c5d0b6", hairAccessory:"#d8bd8e", prop:"#929b83" } },
  { id: "lavender", label: "薰衣草紫", colors: { skin:"#f3d9d0", hair:"#5e526f", eyes:"#8d79a4", outfitMain:"#ded8ee", outfitSecondary:"#f2eaf1", outfitAccent:"#a994c4", outfitExtra:"#c6b6dc", hairAccessory:"#e3c8dc", prop:"#9c8bad" } },
  { id: "caramel", label: "焦糖可可", colors: { skin:"#eec9ad", hair:"#594235", eyes:"#8c6049", outfitMain:"#d8b99f", outfitSecondary:"#f0e2d0", outfitAccent:"#a87565", outfitExtra:"#c9a47c", hairAccessory:"#d8b77e", prop:"#92735d" } },
  { id: "berry", label: "莓果奶油", colors: { skin:"#f4d7cd", hair:"#493f58", eyes:"#936b88", outfitMain:"#e9cbd8", outfitSecondary:"#f4e8e8", outfitAccent:"#a86f91", outfitExtra:"#d6a9bd", hairAccessory:"#dfc2d0", prop:"#96788e" } },
] as const;
export const OUTFIT_COLOR_PRESETS = [
  { id: "cream", label: "奶油日常", main: "#f4eadb", secondary: "#dfe8f5", accent: "#c9798e" },
  { id: "berry", label: "莓果甜酷", main: "#efd6dc", secondary: "#4e5568", accent: "#e0a84e" },
  { id: "mint", label: "薄荷冷调", main: "#dcebe0", secondary: "#e7dff2", accent: "#7c8fb5" },
  { id: "navy", label: "雾蓝学院", main: "#dfe8f5", secondary: "#f4eadb", accent: "#7c8fb5" },
] as const;
export const DEFAULT_USER_PARTS: PetParts = { hair: "15", features: "02", clothing: "08", accessory: "03" };
export const DEFAULT_ROLE_PARTS: PetParts = { hair: "01", features: "01", clothing: "01", accessory: "01" };
export const DEFAULT_USER_COLORS: PetColors = { skin: "#f7d9c4", hair: "#6f4a3a", eyes: "#7a4b35", outfitMain: "#dfe8f5", outfitSecondary: "#ffffff", outfitAccent: "#d77f9e", outfitExtra: "#ff6420", hairAccessory: "#e0a84e", prop: "#9aa0aa" };
export const DEFAULT_ROLE_COLORS: PetColors = { skin: "#f7d9c4", hair: "#6f4a3a", eyes: "#5f9e6e", outfitMain: "#f4eadb", outfitSecondary: "#dfe8f5", outfitAccent: "#c9798e", outfitExtra: "#ff6420", hairAccessory: "#e0a84e", prop: "#9aa0aa" };
const KEY = "ai_phone_dual_pet_settings_v1";
const DEFAULT_LOOK_SWAP_KEY = "ai_phone_dual_pet_default_look_swap_v1";
const OPACITY_FIX_KEY = "ai_phone_dual_pet_opacity_fix_v1";
const OLD_DEFAULT_USER_PARTS: PetParts = { hair: "01", features: "04", clothing: "01", accessory: "00" };
const OLD_DEFAULT_ROLE_PARTS: PetParts = { hair: "09", features: "02", clothing: "08", accessory: "03" };
const OLD_DEFAULT_USER_COLORS: PetColors = { skin: "#f7d9c4", hair: "#6f4a3a", eyes: "#5f9e6e", outfitMain: "#f4eadb", outfitSecondary: "#dfe8f5", outfitAccent: "#c9798e", outfitExtra: "#ff6420", hairAccessory: "#e0a84e", prop: "#9aa0aa" };
const OLD_DEFAULT_ROLE_COLORS: PetColors = { skin: "#f7d9c4", hair: "#6f4a3a", eyes: "#7a4b35", outfitMain: "#dfe8f5", outfitSecondary: "#ffffff", outfitAccent: "#d77f9e", outfitExtra: "#ff6420", hairAccessory: "#e0a84e", prop: "#9aa0aa" };
function sameRecord(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
export const DEFAULT_DUAL_PET_SETTINGS: DualPetSettings = {
  enabled: false, scale: 1, opacity: 1, showAffection: false, collapseActionEnabled: true, interactionPosition: "auto", userTapAction: "message",
  userLabel: "我", roleLabel: "TA", userAppearance: { ...DEFAULT_PET_APPEARANCE },
  roleAppearance: { ...DEFAULT_PET_APPEARANCE, hair: "long", hairColor: "#2f3548", top: "shirt", topColor: "#8da88b" },
  userParts: { ...DEFAULT_USER_PARTS }, roleParts: { ...DEFAULT_ROLE_PARTS },
  userPalette: "a", rolePalette: "a",
  userColors: { ...DEFAULT_USER_COLORS }, roleColors: { ...DEFAULT_ROLE_COLORS }, rolePresets: {}, followWardrobeOutfit: true,
  allowAutonomousInteractions: true, interactionFrequency: "normal", interactionAiReplyEvery: 8, followWhileHolding: false,
  kissRoleVariant: "03", kissUserVariant: "02",
  roleCharacterId: "", moodStateNames: "心情值,心情,好感度",
  recordInteractions: true, lineAiHint: "", customColorSwatches: [],
};
const enumValues: Record<string, string[]> = {
  body: ["soft","round","slim"],
  hair: ["crew","micro-fringe","comma","textured-crop","american-spike","side-part","curtain","wolf","long","wavy-long","curly","bob","short-bob","twin","high-ponytail","low-ponytail","bun","braids","hime"],
  eye: ["round","almond","cat","droopy","phoenix","sleepy","sparkle","smile"],
  brow: ["soft","straight","sharp","arched","drooped"],
  top: ["tee","hoodie","shirt","sweater","dress","suit","jacket","uniform","sports","cardigan","vest"],
  bottom: ["pants","shorts","skirt","wide-pants","jeans"],
  shoes: ["sneakers","boots","maryjane","loafers"],
  accessory: ["none","glasses","hairpin","cap","headphones","earrings","ribbon"],
};
const colorKeys = ["hairColor","skinColor","eyeColor","topColor","bottomColor","shoeColor"] as const;
function normalizeAppearance(value: unknown, fallback: PetAppearance): PetAppearance {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = { ...fallback };
  for (const [key, allowed] of Object.entries(enumValues)) {
    const candidate = input[key];
    if (typeof candidate === "string" && allowed.includes(candidate)) (result as unknown as Record<string, unknown>)[key] = candidate;
  }
  for (const key of colorKeys) {
    const candidate = input[key];
    if (typeof candidate === "string" && /^#[0-9a-f]{6}$/i.test(candidate)) result[key] = candidate;
  }
  return result;
}
function normalizePart(value: unknown, max: number, fallback: string): string {
  const raw = String(value ?? "").trim();
  if (raw === "00" && max > 0) return "00";
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1 || n > max) return fallback;
  return String(n).padStart(2, "0");
}
function normalizeParts(value: unknown, fallback: PetParts): PetParts {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  return {
    hair: normalizePart(input.hair, PET_PART_LIMITS.hair, fallback.hair),
    features: normalizePart(input.features, PET_PART_LIMITS.features, fallback.features),
    clothing: normalizePart(input.clothing, PET_PART_LIMITS.clothing, fallback.clothing),
    accessory: normalizePart(input.accessory, PET_PART_LIMITS.accessory, fallback.accessory),
  };
}
function normalizeColors(value: unknown, fallback: PetColors, legacyHair?: unknown): PetColors {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result = { ...fallback };
  (Object.keys(result) as (keyof PetColors)[]).forEach(key => {
    const candidate = input[key];
    if (typeof candidate === "string" && /^#[0-9a-f]{6}$/i.test(candidate)) result[key] = candidate;
  });
  if (!input.hair && typeof legacyHair === "string" && /^#[0-9a-f]{6}$/i.test(legacyHair)) result.hair = legacyHair;
  return result;
}
function normalizeRolePresets(
  value: unknown,
  fallback: { parts: PetParts; colors: PetColors; appearance: PetAppearance },
): Record<string, PetLookPreset> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  const result: Record<string, PetLookPreset> = {};
  for (const [characterId, raw] of Object.entries(value as Record<string, unknown>)) {
    const id = characterId.trim().slice(0, 100);
    if (!id || !raw || typeof raw !== "object" || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    result[id] = {
      parts: normalizeParts(item.parts, fallback.parts),
      colors: normalizeColors(item.colors, fallback.colors),
      appearance: normalizeAppearance(item.appearance, fallback.appearance),
    };
  }
  return result;
}
export function loadDualPetSettings(): DualPetSettings {
  if (typeof window === "undefined") return DEFAULT_DUAL_PET_SETTINGS;
  try {
    const raw = kvGet(KEY);
    if (!raw) {
      // The overlay can outlive the page settings (it keeps drawing from its own
      // copy). While the pets really are on screen, adopt them: reporting "off"
      // would hide the character's pet tools and stop driving the overlay.
      const bridge = (window as unknown as {
        AndroidShell?: { isDualPetOverlayRunning?: () => boolean; getDualPetConfigJson?: () => string };
      }).AndroidShell;
      if (bridge?.isDualPetOverlayRunning?.() === true) {
        const adopted: DualPetSettings = { ...DEFAULT_DUAL_PET_SETTINGS, enabled: true };
        // Keep the size, transparency and interaction spot the overlay was last
        // drawing with, so an adopted pet does not jump or resize in front of the user.
        try {
          const config = JSON.parse(bridge.getDualPetConfigJson?.() || "{}") as Record<string, unknown>;
          const scale = Number(config.scale);
          if (Number.isFinite(scale)) adopted.scale = Math.max(.75, Math.min(1.35, scale));
          const opacity = Number(config.opacity);
          if (Number.isFinite(opacity)) adopted.opacity = Math.max(.35, Math.min(1, opacity));
          if (["auto", "top", "bottom"].includes(String(config.interactionPosition))) {
            adopted.interactionPosition = config.interactionPosition as DualPetSettings["interactionPosition"];
          }
          if (["float", "message", "screenshot"].includes(String(config.userTapAction))) {
            adopted.userTapAction = config.userTapAction as DualPetSettings["userTapAction"];
          }
        } catch { /* keep the plain defaults */ }
        kvSet(KEY, JSON.stringify(adopted));
        return adopted;
      }
      return DEFAULT_DUAL_PET_SETTINGS;
    }
    const value = JSON.parse(raw) as Partial<DualPetSettings>;
    const result: DualPetSettings = {
      ...DEFAULT_DUAL_PET_SETTINGS, ...value, enabled: value.enabled === true,
      userLabel: typeof value.userLabel === "string" ? value.userLabel.slice(0,8) : DEFAULT_DUAL_PET_SETTINGS.userLabel,
      roleLabel: typeof value.roleLabel === "string" ? value.roleLabel.slice(0,8) : DEFAULT_DUAL_PET_SETTINGS.roleLabel,
      userAppearance: normalizeAppearance(value.userAppearance, DEFAULT_DUAL_PET_SETTINGS.userAppearance),
      roleAppearance: normalizeAppearance(value.roleAppearance, DEFAULT_DUAL_PET_SETTINGS.roleAppearance),
      userParts: normalizeParts(value.userParts, DEFAULT_DUAL_PET_SETTINGS.userParts),
      roleParts: normalizeParts(value.roleParts, DEFAULT_DUAL_PET_SETTINGS.roleParts),
      userPalette: "a",
      rolePalette: "a",
      showAffection: false,
      collapseActionEnabled: value.collapseActionEnabled !== false,
      userColors: normalizeColors(value.userColors, DEFAULT_DUAL_PET_SETTINGS.userColors, (value as Record<string, unknown>).userHairColor),
      roleColors: normalizeColors(value.roleColors, DEFAULT_DUAL_PET_SETTINGS.roleColors, (value as Record<string, unknown>).roleHairColor),
      followWardrobeOutfit: value.followWardrobeOutfit !== false,
      interactionPosition: ["auto","top","bottom"].includes(String(value.interactionPosition)) ? value.interactionPosition as DualPetSettings["interactionPosition"] : "auto",
      userTapAction: ["float","message","screenshot"].includes(String(value.userTapAction)) ? value.userTapAction as DualPetSettings["userTapAction"] : "message",
      scale: Math.max(.75,Math.min(1.35,Number(value.scale)||1)), opacity: Math.max(.35,Math.min(1,Number(value.opacity)||1)),
      interactionFrequency: ["low","normal","high"].includes(String(value.interactionFrequency)) ? value.interactionFrequency as DualPetSettings["interactionFrequency"] : "normal",
      interactionAiReplyEvery: [4,6,8,10,12,16,20].includes(Number(value.interactionAiReplyEvery)) ? Number(value.interactionAiReplyEvery) as DualPetSettings["interactionAiReplyEvery"] : 8,
       followWhileHolding: value.followWhileHolding === true,
      kissRoleVariant: ["01","02","03"].includes(String(value.kissRoleVariant)) ? value.kissRoleVariant as DualPetSettings["kissRoleVariant"] : "03",
      kissUserVariant: ["01","02","03"].includes(String(value.kissUserVariant)) ? value.kissUserVariant as DualPetSettings["kissUserVariant"] : "02",
      roleCharacterId: typeof value.roleCharacterId === "string" ? value.roleCharacterId.slice(0, 80) : "",
      rolePresets: normalizeRolePresets((value as Record<string, unknown>).rolePresets, {
        parts: DEFAULT_DUAL_PET_SETTINGS.roleParts,
        colors: DEFAULT_DUAL_PET_SETTINGS.roleColors,
        appearance: DEFAULT_DUAL_PET_SETTINGS.roleAppearance,
      }),
      moodStateNames: typeof value.moodStateNames === "string" ? value.moodStateNames.slice(0, 80) : DEFAULT_DUAL_PET_SETTINGS.moodStateNames,
      recordInteractions: value.recordInteractions !== false,
      lineAiHint: typeof value.lineAiHint === "string" ? value.lineAiHint.slice(0, 500) : "",
      customColorSwatches: Array.isArray(value.customColorSwatches) ? [...new Set(value.customColorSwatches.filter(color => typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)))].slice(0, 48) : [],
    };
    // v2 defaults swapped the two pets. Existing untouched default saves are
    // migrated once so current users see the intended assignment immediately.
    if (!kvGet(DEFAULT_LOOK_SWAP_KEY)) {
      kvSet(DEFAULT_LOOK_SWAP_KEY, "1");
      const untouchedDefaults = sameRecord(result.userParts, OLD_DEFAULT_USER_PARTS)
        && sameRecord(result.roleParts, OLD_DEFAULT_ROLE_PARTS)
        && sameRecord(result.userColors, OLD_DEFAULT_USER_COLORS)
        && sameRecord(result.roleColors, OLD_DEFAULT_ROLE_COLORS);
      if (untouchedDefaults) {
        const userParts = result.userParts, userColors = result.userColors;
        result.userParts = result.roleParts; result.userColors = result.roleColors;
        result.roleParts = userParts; result.roleColors = userColors;
        kvSet(KEY, JSON.stringify(result));
      }
    }
    // Apply the revised factory defaults only to profiles that still match the untouched
    // post-swap defaults; never overwrite a user's manually selected parts.
    const PART_DEFAULTS_V2_KEY = "ai_phone_dual_pet_part_defaults_v2";
    if (!kvGet(PART_DEFAULTS_V2_KEY)) {
      kvSet(PART_DEFAULTS_V2_KEY, "1");
      const previousUserDefaults: PetParts = { hair: "09", features: "02", clothing: "08", accessory: "03" };
      const previousRoleDefaults: PetParts = { hair: "01", features: "04", clothing: "01", accessory: "00" };
      if (sameRecord(result.userParts, previousUserDefaults) && sameRecord(result.roleParts, previousRoleDefaults)) {
        result.userParts = { ...result.userParts, hair: "15" };
        result.roleParts = { ...result.roleParts, features: "01", accessory: "01" };
        kvSet(KEY, JSON.stringify(result));
      }
    }
    // The old slider was labelled 透明度 but really set opacity: 80% on it read
    // as "almost transparent", and pets saved that way stayed see-through. The
    // control now says 不透明度, and a value left by the old label starts at 100%.
    if (!kvGet(OPACITY_FIX_KEY)) {
      kvSet(OPACITY_FIX_KEY, "1");
      if (Math.abs(result.opacity - 0.8) < 0.001) {
        result.opacity = 1;
        kvSet(KEY, JSON.stringify(result));
      }
    }
    // Presets fall back to the normalized global role look (including migrated defaults).
    result.rolePresets = normalizeRolePresets((value as Record<string, unknown>).rolePresets, {
      parts: result.roleParts,
      colors: result.roleColors,
      appearance: result.roleAppearance,
    });
    // First migration: the currently bound character keeps the look that was on screen.
    if (!(value as Record<string, unknown>).rolePresets && result.roleCharacterId) {
      result.rolePresets[result.roleCharacterId] = {
        parts: { ...result.roleParts },
        colors: { ...result.roleColors },
        appearance: { ...result.roleAppearance },
      };
      kvSet(KEY, JSON.stringify(result));
    }
    return result;
  } catch { return DEFAULT_DUAL_PET_SETTINGS; }
}
export function saveDualPetSettings(settings: DualPetSettings): DualPetSettings {
  const next: DualPetSettings = { ...DEFAULT_DUAL_PET_SETTINGS, ...settings,
    userAppearance: normalizeAppearance(settings.userAppearance, DEFAULT_DUAL_PET_SETTINGS.userAppearance),
    roleAppearance: normalizeAppearance(settings.roleAppearance, DEFAULT_DUAL_PET_SETTINGS.roleAppearance),
    userParts: normalizeParts(settings.userParts, DEFAULT_DUAL_PET_SETTINGS.userParts),
    roleParts: normalizeParts(settings.roleParts, DEFAULT_DUAL_PET_SETTINGS.roleParts),
    userPalette: "a",
    rolePalette: "a",
    userColors: normalizeColors(settings.userColors, DEFAULT_DUAL_PET_SETTINGS.userColors),
    roleColors: normalizeColors(settings.roleColors, DEFAULT_DUAL_PET_SETTINGS.roleColors),
    rolePresets: normalizeRolePresets(settings.rolePresets, {
      parts: normalizeParts(settings.roleParts, DEFAULT_DUAL_PET_SETTINGS.roleParts),
      colors: normalizeColors(settings.roleColors, DEFAULT_DUAL_PET_SETTINGS.roleColors),
      appearance: normalizeAppearance(settings.roleAppearance, DEFAULT_DUAL_PET_SETTINGS.roleAppearance),
    }),
    followWardrobeOutfit: settings.followWardrobeOutfit !== false,
    kissRoleVariant: ["01","02","03"].includes(settings.kissRoleVariant) ? settings.kissRoleVariant : "03",
    kissUserVariant: ["01","02","03"].includes(settings.kissUserVariant) ? settings.kissUserVariant : "02",
    roleCharacterId: typeof settings.roleCharacterId === "string" ? settings.roleCharacterId.slice(0, 80) : "",
    userTapAction: ["float","message","screenshot"].includes(settings.userTapAction) ? settings.userTapAction : "message",
    moodStateNames: typeof settings.moodStateNames === "string" && settings.moodStateNames.trim() ? settings.moodStateNames.slice(0, 80) : DEFAULT_DUAL_PET_SETTINGS.moodStateNames,
    recordInteractions: settings.recordInteractions !== false,
    followWhileHolding: settings.followWhileHolding === true,
    interactionAiReplyEvery: [4,6,8,10,12,16,20].includes(Number(settings.interactionAiReplyEvery)) ? Number(settings.interactionAiReplyEvery) as DualPetSettings["interactionAiReplyEvery"] : 8,
    lineAiHint: typeof settings.lineAiHint === "string" ? settings.lineAiHint.slice(0, 500) : "",
    customColorSwatches: Array.isArray(settings.customColorSwatches) ? [...new Set(settings.customColorSwatches.filter(value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)))].slice(0, 48) : [] };
  if (typeof window !== "undefined") { kvSet(KEY,JSON.stringify(next)); window.dispatchEvent(new CustomEvent("dual-pet-settings-updated")); }
  return next;
}
/** Resolve a character's complete look; unconfigured characters inherit the global role look. */
export function resolveRoleLook(settings: DualPetSettings, characterId?: string | null): PetLookPreset {
  const preset = characterId ? settings.rolePresets?.[characterId] : undefined;
  return {
    parts: normalizeParts(preset?.parts, settings.roleParts),
    colors: normalizeColors(preset?.colors, settings.roleColors),
    appearance: normalizeAppearance(preset?.appearance, settings.roleAppearance),
  };
}
/** Return the settings patch that writes a character's (or default) role look. */
export function patchRoleLook(settings: DualPetSettings, characterId: string | null | undefined, patch: Partial<PetLookPreset>): Partial<DualPetSettings> {
  if (!characterId || characterId === "__default__") {
    return {
      ...(patch.parts ? { roleParts: { ...settings.roleParts, ...patch.parts } } : {}),
      ...(patch.colors ? { roleColors: { ...settings.roleColors, ...patch.colors } } : {}),
      ...(patch.appearance ? { roleAppearance: { ...settings.roleAppearance, ...patch.appearance } } : {}),
    };
  }
  const current = resolveRoleLook(settings, characterId);
  const next: PetLookPreset = {
    parts: { ...current.parts, ...(patch.parts ?? {}) },
    colors: { ...current.colors, ...(patch.colors ?? {}) },
    appearance: { ...current.appearance, ...(patch.appearance ?? {}) },
  };
  return { rolePresets: { ...settings.rolePresets, [characterId]: next } };
}
export function subscribeDualPetSettings(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener("dual-pet-settings-updated",listener);
  return () => window.removeEventListener("dual-pet-settings-updated",listener);
}
