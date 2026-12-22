"use client";

import { useEffect, useState } from "react";
import { CUSTOM_APP_DATA_WRITTEN_EVENT } from "../custom-app-storage";
import { hydrateKvDb } from "../kv-db";
import type { PetColors } from "../dual-pet-settings";
import { getPetOutfitColors, wardrobeDayKey, type PetOutfitColors } from "./character-outfits";

export type { PetOutfitColors } from "./character-outfits";

/**
 * 把衣橱里这一身的颜色盖到桌宠的颜色上：只动衣服的四个色块，肤色、发型、眼睛保持手动设的值。
 * 衣橱那边叫 main / secondary / accent / extra，桌宠这边叫 outfitMain……所以要逐个对上。
 */
export function withPetOutfitColors(colors: PetColors, outfit: PetOutfitColors | null): PetColors {
  if (!outfit) return colors;
  return {
    ...colors,
    ...(outfit.main ? { outfitMain: outfit.main } : {}),
    ...(outfit.secondary ? { outfitSecondary: outfit.secondary } : {}),
    ...(outfit.accent ? { outfitAccent: outfit.accent } : {}),
    ...(outfit.extra ? { outfitExtra: outfit.extra } : {}),
  };
}

/**
 * 读「某人今天的穿搭对应的桌宠衣服颜色」；衣橱里的穿搭一变，返回的函数就换一个新的，界面跟着重新取色。
 * 变化来自两处：衣橱改写了穿搭或单品（换装、角色自己换、一周穿搭排好），以及过了早上 6 点换到新的一天。
 */
export function useWardrobeOutfitReader(): (who: string) => PetOutfitColors | null {
  const [reader, setReader] = useState(() => (who: string) => getPetOutfitColors(who));
  useEffect(() => {
    const refresh = () => setReader(() => (who: string) => getPetOutfitColors(who));
    // 首次渲染常常早于本地数据载入完成，那一次取到的一定是空；载入完成后再取一次。
    void hydrateKvDb().then(refresh, () => {});
    const onDataWritten = (event: Event) => {
      const collection = (event as CustomEvent<{ collection?: string }>).detail?.collection;
      if (collection === "looks" || collection === "items") refresh();
    };
    window.addEventListener(CUSTOM_APP_DATA_WRITTEN_EVENT, onDataWritten);
    let day = wardrobeDayKey();
    const timer = window.setInterval(() => {
      const next = wardrobeDayKey();
      if (next === day) return;
      day = next;
      refresh();
    }, 60_000);
    return () => {
      window.removeEventListener(CUSTOM_APP_DATA_WRITTEN_EVENT, onDataWritten);
      window.clearInterval(timer);
    };
  }, []);
  return reader;
}
