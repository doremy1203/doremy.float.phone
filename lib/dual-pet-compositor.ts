"use client";

import type { PetColors, PetParts } from "@/lib/dual-pet-settings";

function hexToRgb(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [parseInt(value.slice(0, 2), 16), parseInt(value.slice(2, 4), 16), parseInt(value.slice(4, 6), 16)];
}
function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function dist(rgb: readonly number[], ref: readonly number[]): number {
  return Math.hypot(rgb[0] - ref[0], rgb[1] - ref[1], rgb[2] - ref[2]);
}
function tint(base: readonly number[], rgb: readonly number[], ref: readonly number[]): [number, number, number] {
  const factor = Math.max(0.55, Math.min(1.35, luma(rgb[0], rgb[1], rgb[2]) / Math.max(1, luma(ref[0], ref[1], ref[2]))));
  return [base[0] * factor, base[1] * factor, base[2] * factor].map(v => Math.max(0, Math.min(255, Math.round(v)))) as [number, number, number];
}
function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error(src));
    image.src = src;
  });
}
function canvasOf(size = 384): [HTMLCanvasElement, CanvasRenderingContext2D] {
  return canvasOfSize(size, size);
}
function canvasOfSize(width: number, height: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Canvas 2D unavailable");
  return [canvas, context];
}
function dataUrl(canvas: HTMLCanvasElement): string {
  return canvas.toDataURL("image/png");
}
/** Hair is a line layer over a colour block, like the clothes and the features:
 *  the block takes the hair palette (hair, skin showing through, hair tie) and
 *  the line art is drawn after it, so the outline and highlights stay crisp. */
const HAIR_TINTS: KissTintEntry[] = [
  { ref: [232, 93, 117], color: "hair" },
  { ref: [247, 217, 196], color: "skin" },
  { ref: [224, 168, 78], color: "hairAccessory" },
  { ref: [252, 251, 247], color: null },
  { ref: [0, 0, 0], color: null },
];
async function composeHair(lineSrc: string, colorSrc: string, colors: PetColors): Promise<string> {
  const [line, mask] = await Promise.all([loadImage(lineSrc), loadImage(colorSrc).catch(() => null)]);
  const [canvas, context] = canvasOf();
  if (mask) {
    const block = await composeKissLayer(colorSrc, HAIR_TINTS, colors);
    context.drawImage(await loadImage(block), 0, 0, 384, 384);
  }
  context.drawImage(line, 0, 0, 384, 384);
  return dataUrl(canvas);
}
/** The long-hair back is a flat colour block (no line art of its own). */
async function composeHairBack(colorSrc: string, colors: PetColors): Promise<string> {
  return composeKissLayer(colorSrc, HAIR_TINTS, colors);
}

/** Clothing is composed from a clean line layer and four fill masks. The
 *  masks are tinted independently and the line art is drawn last, so the
 *  silhouette stays crisp and no color-distance guessing or white halos occur. */
async function composeClothing(id: string, colors: PetColors): Promise<string> {
  const base = `/dual-pet/parts/a/cloth-${id}`;
  const [line, main, secondary, accent, skin, trim, extra] = await Promise.all([
    loadImage(`${base}-line.png`),
    loadImage(`${base}-main.png`),
    loadImage(`${base}-secondary.png`),
    loadImage(`${base}-accent.png`),
    loadImage(`${base}-skin.png`),
    loadImage(`${base}-trim.png`).catch(() => null),
    loadImage(`${base}-extra.png`).catch(() => null),
  ]);
  const [canvas, context] = canvasOf();
  const paintMask = (mask: HTMLImageElement, color: string) => {
    const [temp, tempContext] = canvasOf();
    tempContext.drawImage(mask, 0, 0, 384, 384);
    tempContext.globalCompositeOperation = "source-in";
    tempContext.fillStyle = color;
    tempContext.fillRect(0, 0, 384, 384);
    context.drawImage(temp, 0, 0);
  };
  if (trim) paintMask(trim, "#ffffff");
  paintMask(skin, colors.skin);
  paintMask(secondary, colors.outfitSecondary);
  paintMask(main, colors.outfitMain);
  paintMask(accent, colors.outfitAccent);
  if (extra) paintMask(extra, colors.outfitExtra);
  context.drawImage(line, 0, 0, 384, 384);
  return dataUrl(canvas);
}

/** Tint only the iris mask for the selected feature. The mask is generated
 *  offline per feature, so the mouth, eyeliner and catchlights are untouched. */
/** Iris colour comes from its own flat block under the line art. The block is
 *  recoloured to the eye colour, keeping its own shading steps, so the pupil,
 *  catchlights and lashes stay on the line layer untouched. */
async function composeIris(maskSrc: string, eyeColor: string): Promise<string | null> {
  const image = await loadImage(maskSrc).catch(() => null);
  if (!image) return null;
  const [canvas, context] = canvasOf();
  context.drawImage(image, 0, 0, 384, 384);
  const frame = context.getImageData(0, 0, 384, 384);
  const pixels = frame.data;
  // The mask's dominant colour is its base fill; shading is a fraction of it.
  const counts = new Map<number, number>();
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] < 20) continue;
    const key = (pixels[index] << 16) | (pixels[index + 1] << 8) | pixels[index + 2];
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let ref: [number, number, number] = [157, 41, 51];
  let best = 0;
  for (const [key, count] of counts) {
    if (count > best) {
      best = count;
      ref = [(key >> 16) & 255, (key >> 8) & 255, key & 255];
    }
  }
  const eye = hexToRgb(eyeColor);
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const next = tint(eye, [pixels[index], pixels[index + 1], pixels[index + 2]], ref);
    pixels[index] = next[0]; pixels[index + 1] = next[1]; pixels[index + 2] = next[2];
  }
  context.putImageData(frame, 0, 0);
  return dataUrl(canvas);
}

async function composeFeatures(src: string, id: string, colors: PetColors): Promise<string> {
  const [line, iris] = await Promise.all([
    loadImage(src),
    composeIris(`/dual-pet/parts/a/feat-${id}-iris.png`, colors.eyes),
  ]);
  const [canvas, context] = canvasOf();
  if (iris) context.drawImage(await loadImage(iris), 0, 0, 384, 384);
  context.drawImage(line, 0, 0, 384, 384);
  return dataUrl(canvas);
}

/** Bump when expression art is replaced under the same file names, otherwise
 *  WebView keeps showing the previously cached face. */
const EXPRESSION_ASSET_VERSION = "2026-12-11";
/** Expression variants per mood, with the ones that have their own iris block.
 *  Closed-eye and heart-pupil variants are complete as line art and carry no
 *  mask. */
const EXPRESSION_SETS: Record<string, { file: string; iris?: string }[]> = {
  happy: [{ file: "happy-01", iris: "happy-01-iris" }, { file: "happy-02" }, { file: "happy-03" }],
  sad: [{ file: "sad-01", iris: "sad-01-iris" }, { file: "sad-02" }, { file: "sad-03" }],
  angry: [{ file: "angry-01", iris: "angry-01-iris" }, { file: "angry-02", iris: "angry-02-iris" }],
  shy: [{ file: "shy-01", iris: "shy-01-iris" }, { file: "shy-02", iris: "shy-02-iris" }, { file: "shy-03" }],
};
function expressionSet(mood: string) {
  if (mood === "happy") return EXPRESSION_SETS.happy;
  if (mood === "sad" || mood === "hurt") return EXPRESSION_SETS.sad;
  if (mood === "angry") return EXPRESSION_SETS.angry;
  if (mood === "shy") return EXPRESSION_SETS.shy;
  return null;
}

async function composeExpression(mood: string, colors: PetColors): Promise<string> {
  const set = expressionSet(mood);
  if (!set?.length) return "";
  const pick = set[Math.floor(Math.random() * set.length)];
  const [line, iris] = await Promise.all([
    loadImage(`/dual-pet/expressions/${pick.file}.png?v=${EXPRESSION_ASSET_VERSION}`),
    pick.iris ? composeIris(`/dual-pet/expressions/${pick.iris}.png?v=${EXPRESSION_ASSET_VERSION}`, colors.eyes) : Promise.resolve(null),
  ]);
  const [canvas, context] = canvasOf();
  if (iris) context.drawImage(await loadImage(iris), 0, 0, 384, 384);
  context.drawImage(line, 0, 0, 384, 384);
  return dataUrl(canvas);
}

/** Tint the grayscale hammer while keeping its warm brass band untouched. */
async function composeHammer(color: string): Promise<string> {
  const image = await loadImage("/dual-pet/props/hammer.png");
  const width = image.naturalWidth;
  const height = image.naturalHeight;
  const [canvas, context] = canvasOfSize(width, height);
  context.drawImage(image, 0, 0);
  const frame = context.getImageData(0, 0, width, height);
  const pixels = frame.data;
  const base = hexToRgb(color);
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const r = pixels[index], g = pixels[index + 1], b = pixels[index + 2];
    if (Math.max(r, g, b) - Math.min(r, g, b) > 18) continue;
    const factor = Math.max(.24, Math.min(1.18, luma(r, g, b) / 170));
    pixels[index] = Math.round(base[0] * factor);
    pixels[index + 1] = Math.round(base[1] * factor);
    pixels[index + 2] = Math.round(base[2] * factor);
  }
  context.putImageData(frame, 0, 0);
  return dataUrl(canvas);
}

async function composeAccessory(src: string | null): Promise<string> {
  if (!src) return "";
  const image = await loadImage(src);
  const [canvas, context] = canvasOf();
  context.drawImage(image, 0, 0, 384, 384);
  return dataUrl(canvas);
}


/** Built-in kiss pose: the PSD's A side belongs to the role, B to the user.
 *  Each side keeps its own line art and uses the same runtime color slots as
 *  the normal outfit. The two 600×600 layers are already position-aligned in
 *  the PSD, so drawing A then B reconstructs the contact pose. */
function kissSide(side: "a" | "b", variant: string) {
  const id = `${side}${/^0[1-3]$/.test(variant) ? variant : side === "a" ? "03" : "02"}`;
  return {
    cloth: `/dual-pet/actions/kiss/variants/${id}-cloth.png`,
    hair: `/dual-pet/actions/kiss/variants/${id}-hair.png`,
    line: `/dual-pet/actions/kiss/variants/${id}-line.png`,
  };
}
type KissTintEntry = { ref: readonly [number, number, number]; color: keyof PetColors | null };
const KISS_HAIR_TINTS: KissTintEntry[] = [
  { ref: [232, 93, 117], color: "hair" },
  { ref: [247, 217, 196], color: "skin" },
  { ref: [224, 168, 78], color: "hairAccessory" },
  { ref: [252, 251, 247], color: null },
];
const KISS_CLOTH_TINTS: KissTintEntry[] = [
  { ref: [232, 93, 117], color: "outfitMain" },
  { ref: [91, 143, 214], color: "outfitSecondary" },
  { ref: [224, 168, 78], color: "outfitAccent" },
  { ref: [247, 217, 196], color: "skin" },
  { ref: [252, 251, 247], color: null },
];
async function composeKissLayer(src: string, entries: KissTintEntry[], colors: PetColors): Promise<string> {
  const image = await loadImage(src);
  const [canvas, context] = canvasOfSize(384, 384);
  context.drawImage(image, 0, 0, 384, 384);
  const frame = context.getImageData(0, 0, 384, 384);
  const pixels = frame.data;
  const palette = entries.map(entry => ({ ...entry, rgb: hexToRgb(entry.color ? colors[entry.color] : "#ffffff") }));
  for (let index = 0; index < pixels.length; index += 4) {
    if (pixels[index + 3] === 0) continue;
    const rgb = [pixels[index], pixels[index + 1], pixels[index + 2]] as const;
    let best = palette[0];
    let bestDistance = dist(rgb, best.ref);
    for (let j = 1; j < palette.length; j++) {
      const d = dist(rgb, palette[j].ref);
      if (d < bestDistance) { best = palette[j]; bestDistance = d; }
    }
    if (!best.color) continue;
    const next = tint(best.rgb, rgb, best.ref);
    pixels[index] = next[0]; pixels[index + 1] = next[1]; pixels[index + 2] = next[2];
  }
  context.putImageData(frame, 0, 0);
  return dataUrl(canvas);
}
async function composeKissSide(src: ReturnType<typeof kissSide>, colors: PetColors): Promise<string> {
  const [cloth, hair, line] = await Promise.all([
    composeKissLayer(src.cloth, KISS_CLOTH_TINTS, colors),
    composeKissLayer(src.hair, KISS_HAIR_TINTS, colors),
    loadImage(src.line),
  ]);
  const [canvas, context] = canvasOfSize(384, 384);
  for (const layer of [cloth, hair]) {
    const image = await loadImage(layer);
    context.drawImage(image, 0, 0, 384, 384);
  }
  context.drawImage(line, 0, 0, 384, 384);
  return dataUrl(canvas);
}
const kissSpriteCache = new Map<string, Promise<{ role: string; user: string }>>();
export function composeKissSprites(roleColors: PetColors, userColors: PetColors, roleVariant = "03", userVariant = "02"): Promise<{ role: string; user: string }> {
  const key = JSON.stringify([roleColors, userColors, roleVariant, userVariant]);
  const cached = kissSpriteCache.get(key);
  if (cached) return cached;
  const job = Promise.all([
    composeKissSide(kissSide("a", roleVariant), roleColors),
    composeKissSide(kissSide("b", userVariant), userColors),
  ]).then(([role, user]) => ({ role, user }));
  kissSpriteCache.set(key, job);
  job.catch(() => kissSpriteCache.delete(key));
  return job;
}

/** Built-in hug pose. The PSD's C side is the role and D the user, and the
 *  PSD lists its layers bottom-to-top: the user's hair, then the role's back
 *  arm, then the user's clothes and line, then the role's clothes, hair and
 *  line. The role therefore stands in front of the user, with his back arm
 *  reaching behind her. The stage draws that stack layer by layer. */
export type HugLayer = { side: "role" | "user"; image: string };

/** Line art is drawn as it is; the black outline must survive every tint. */
const HUG_LINE_REF: KissTintEntry = { ref: [0, 0, 0], color: null };
const HUG_CLOTH_TINTS: KissTintEntry[] = [
  { ref: [232, 93, 117], color: "outfitMain" },
  { ref: [91, 143, 214], color: "outfitSecondary" },
  { ref: [224, 168, 78], color: "outfitAccent" },
  { ref: [247, 217, 196], color: "skin" },
  { ref: [252, 251, 247], color: null },
  HUG_LINE_REF,
];
const HUG_HAIR_TINTS: KissTintEntry[] = [
  { ref: [232, 93, 117], color: "hair" },
  { ref: [247, 217, 196], color: "skin" },
  { ref: [224, 168, 78], color: "hairAccessory" },
  { ref: [252, 251, 247], color: null },
  HUG_LINE_REF,
];
function hugAsset(variant: string, side: "c" | "d", part: "line" | "hair" | "cloth"): string {
  return `/dual-pet/actions/hug/variants/${side}${variant}-${part}.png`;
}
async function rawLayer(src: string): Promise<string> {
  const image = await loadImage(src);
  const [canvas, context] = canvasOfSize(384, 384);
  context.drawImage(image, 0, 0, 384, 384);
  return dataUrl(canvas);
}
const hugSpriteCache = new Map<string, Promise<HugLayer[]>>();
/** The hug stack in the PSD's own bottom-to-top order, each layer tagged with
 *  the side it belongs to so either pet can still be dragged apart. */
export function composeHugSprites(roleColors: PetColors, userColors: PetColors, roleVariant = "01", userVariant = "01"): Promise<HugLayer[]> {
  const rv = /^0[1-3]$/.test(roleVariant) ? roleVariant : "01";
  const uv = /^0[1-3]$/.test(userVariant) ? userVariant : "01";
  const key = JSON.stringify([roleColors, userColors, rv, uv]);
  const cached = hugSpriteCache.get(key);
  if (cached) return cached;
  const job = Promise.all([
    rawLayer(hugAsset(rv, "c", "line")),
    composeKissLayer(hugAsset(rv, "c", "hair"), HUG_HAIR_TINTS, roleColors),
    composeKissLayer(hugAsset(rv, "c", "cloth"), HUG_CLOTH_TINTS, roleColors),
    rawLayer(hugAsset(uv, "d", "line")),
    composeKissLayer(hugAsset(uv, "d", "cloth"), HUG_CLOTH_TINTS, userColors),
    composeKissLayer("/dual-pet/actions/hug/variants/c-arm.png", HUG_CLOTH_TINTS, roleColors),
    composeKissLayer(hugAsset(uv, "d", "hair"), HUG_HAIR_TINTS, userColors),
  ]).then(([cLine, cHair, cCloth, dLine, dCloth, cArm, dHair]) => [
    // Bottom to top, exactly as the PSD lists them.
    { side: "user" as const, image: dHair },
    { side: "role" as const, image: cArm },
    { side: "user" as const, image: dCloth },
    { side: "user" as const, image: dLine },
    { side: "role" as const, image: cCloth },
    { side: "role" as const, image: cHair },
    { side: "role" as const, image: cLine },
  ]);
  hugSpriteCache.set(key, job);
  job.catch(() => hugSpriteCache.delete(key));
  return job;
}

/** Where the drawn pixels are in the 384px sprite canvas: [x, y, width, height]. */
export type SpriteBox = [number, number, number, number];

export type ComposedPet = {
  hair: string; hairBack: string; features: string; clothing: string; accessory: string; expression: string; hammer: string; avatar: string;
  /** Bounds of everything drawn in `avatar`; null for an empty sprite. The native
   *  pet makes only this part of its box answer touches, so the transparent margin
   *  around a character passes taps through to the app underneath. */
  box: SpriteBox | null;
};

/** Bounding box of the pixels with visible alpha on a 384px canvas. */
function drawnBox(context: CanvasRenderingContext2D): SpriteBox | null {
  const pixels = context.getImageData(0, 0, 384, 384).data;
  let left = 384, top = 384, right = -1, bottom = -1;
  for (let y = 0; y < 384; y++) {
    for (let x = 0; x < 384; x++) {
      if (pixels[4 * (y * 384 + x) + 3] < 24) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  return right < left ? null : [left, top, right - left + 1, bottom - top + 1];
}

export async function composePet(palette: string, parts: PetParts, colors: PetColors, mood: string): Promise<ComposedPet> {
  const src = (key: "hair" | "features" | "clothing" | "accessory") =>
    key === "accessory" && parts.accessory === "00" ? null : `/dual-pet/parts/a/${key === "hair" ? "hair" : key === "features" ? "feat" : key === "clothing" ? "cloth" : "acc"}-${parts[key]}.png`;
  const hairBackSrc = ["10", "11", "15", "20"].includes(parts.hair) ? `/dual-pet/parts/a/hair-${parts.hair}-back.png` : "";
  const [hair, hairBack, features, clothing, accessory, expression, hammer] = await Promise.all([
    composeHair(src("hair")!, `/dual-pet/parts/a/hair-${parts.hair}-color.png`, colors),
    hairBackSrc ? composeHairBack(hairBackSrc, colors) : Promise.resolve(""),
    composeFeatures(src("features")!, parts.features, colors),
    composeClothing(parts.clothing, colors),
    composeAccessory(src("accessory")),
    composeExpression(mood, colors),
    composeHammer(colors.prop),
  ]);
  const [canvas, context] = canvasOf();
  // Requested order, bottom to top:
  // hair back < clothing < hairstyle < features/expression < accessory.
  const layers = [hairBack, clothing, hair, expression || features, accessory].filter(Boolean);
  for (const layer of layers) {
    const image = await loadImage(layer);
    context.drawImage(image, 0, 0, 384, 384);
  }
  return { hair, hairBack, features, clothing, accessory, expression, hammer, avatar: dataUrl(canvas), box: drawnBox(context) };
}
