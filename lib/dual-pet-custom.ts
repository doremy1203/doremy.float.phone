"use client";

import { kvGet, kvSet } from "@/lib/kv-db";

export type CustomActionKey = "kiss" | "hug" | "bonk";
export type CustomActionCgs = Partial<Record<CustomActionKey, string>>;

const KEYS: CustomActionKey[] = ["kiss", "hug", "bonk"];

const KEY = "ai_phone_dual_pet_action_cgs_v1";
const EVENT = "dual-pet-custom-updated";

export function loadCustomActionCgs(): CustomActionCgs {
  if (typeof window === "undefined") return {};
  try {
    const raw = kvGet(KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as CustomActionCgs;
    const result: CustomActionCgs = {};
    for (const key of KEYS) {
      if (typeof parsed[key] === "string" && parsed[key]!.startsWith("data:image/")) result[key] = parsed[key];
    }
    return result;
  } catch {
    return {};
  }
}

export function saveCustomActionCgs(value: CustomActionCgs): CustomActionCgs {
  // An upload for an action that no longer exists (摸头) is dropped here.
  const next: CustomActionCgs = Object.fromEntries(KEYS.filter(key => value[key]).map(key => [key, value[key]]));
  if (typeof window !== "undefined") {
    kvSet(KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(EVENT));
  }
  return next;
}

export function subscribeCustomActionCgs(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}

/** Keep the uploaded pair's own aspect ratio (2:1, square, etc.) but cap the
 *  long side at 1024 so the local IndexedDB record stays small. */
export async function fileToActionCg(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1024 / Math.max(bitmap.width, bitmap.height));
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Canvas 2D unavailable");
    context.drawImage(bitmap, 0, 0, width, height);
    return canvas.toDataURL("image/webp", 0.92);
  } finally {
    bitmap.close();
  }
}
