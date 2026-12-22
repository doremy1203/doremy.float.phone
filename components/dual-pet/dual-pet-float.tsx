"use client";

/* Sprite layers are canvas data URLs; next/image cannot optimise them. */
/* eslint-disable @next/next/no-img-element */

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Heart, Hand, Angry, Smile, Sparkles } from "lucide-react";
import { kvGet, kvSet } from "@/lib/kv-db";
import { loadCharacters } from "@/lib/character-storage";
import { CHAT_MESSAGE_PUSHED_EVENT, CHAT_REQUEST_REPLY_EVENT, createOrGetSession, findChatSessionById, getActiveChatSessionId, loadChatSessions, pushChatMessage, resolveSessionCharacterId, type ChatMessage } from "@/lib/chat-storage";
import { storeMediaBase64 } from "@/lib/media-cache-storage";
import { loadDualPetSettings, saveDualPetSettings, subscribeDualPetSettings, resolveRoleLook, type DualPetSettings, type PetColors } from "@/lib/dual-pet-settings";
import { withPetOutfitColors, useWardrobeOutfitReader, type PetOutfitColors } from "@/lib/wardrobe/pet-outfit-sync";
import { composeHugSprites, composeKissSprites, composePet, type HugLayer, type SpriteBox } from "@/lib/dual-pet-compositor";
import { holdingGeometry } from "@/lib/dual-pet-fit";
import { loadCustomActionCgs, subscribeCustomActionCgs, type CustomActionCgs } from "@/lib/dual-pet-custom";
import { moodBand, readPetMoodRecord, rememberPetChatSession, resolvePetCharacterId, seedPetMood, setPetMoodFromChat, settlePetMood, shiftPetMood, touchPetMood, type MoodBand, type MoodRecord, type PetMood } from "@/lib/dual-pet-mood";
import { PET_LINE_MAX_LENGTH, loadPetLines, pickPetLine, subscribePetLines, type PetLineCategory, type PetLines } from "@/lib/dual-pet-lines";
import { isReplyHead, latestReplyMood, petMoodFieldNames, petUserName, recordPetInteraction, replyMoodValue, resolvePetChatSession, subscribePetToolActions, type PetRecordEvent, type PetToolRequest, type PetToolResult, type PetToolStatus } from "@/lib/dual-pet-chat-log";
import "./dual-pet.css";

type Mood = PetMood;
type Action = "kiss" | "hug" | "bonk" | "makeup" | "hand" | "separate";
/** What the long-press menu offers; `makeup` and `separate` only happen on their own. */
type MenuAction = "hand" | "kiss" | "hug" | "bonk";
type Phase = "idle" | "approach" | "interaction" | "holding" | "resisting" | "argument" | "apology";
/**
 * Expression rules, mirrored by the native overlay:
 * - user: `userBase` is whatever "我的表情" last chose; `userMood` is a reaction
 *   with an expiry that falls back to it.
 * - role: a reaction (`roleMood`, expiring) > the character's latest chat
 *   emotion (`roleChat`, CHAT_MOOD_MS) > the mood-value baseline.
 */
type PetState = {
  userBase: Mood; userMood: Mood; userMoodUntil: number;
  roleMood: Mood; roleMoodUntil: number;
  roleChat: Mood | null; roleChatAt: number;
  phase: Phase; phaseAt: number; action: Action | null; showApology: boolean; apologyUntil: number;
  lastInteractionAt: number;
};
const STATE_KEY = "ai_phone_dual_pet_state_v3";
const LEGACY_STATE_KEY = "ai_phone_dual_pet_state_v2";
const MOOD_SEED_KEY = "ai_phone_dual_pet_mood_seeded_v1";
const HEART_LINK_MS = 6500;
const CHAT_MOOD_MS = 120_000;
const REACTION_MS = 6500;
const HOLD_REACTION_MS = 5000;
const SEPARATE_MS = 10000;
const TAP_MS = 5000;
const APOLOGY_MS = 60_000;
/** 角色工具连击（小鸡啄米式）：保持亲亲/抱抱舞台，拉开一点距离再贴回去的周期。 */
const PECK_CYCLE_MS = 600;
const PECK_GAP_PX = 6;
const MAX_COMBO_COUNT = 20;
const INITIAL: PetState = { userBase: "neutral", userMood: "neutral", userMoodUntil: 0, roleMood: "neutral", roleMoodUntil: 0, roleChat: null, roleChatAt: 0, phase: "idle", phaseAt: 0, action: null, showApology: false, apologyUntil: 0, lastInteractionAt: 0 };
const ACTIONS: { id: MenuAction; label: string; icon: typeof Heart; delta: number }[] = [
  { id: "hand", label: "牵手", icon: Hand, delta: 2 }, { id: "kiss", label: "亲亲", icon: Heart, delta: 3 },
  { id: "hug", label: "抱抱", icon: Heart, delta: 3 }, { id: "bonk", label: "爆锤", icon: Angry, delta: -5 },
];
const ACTION_DELTA: Record<MenuAction, number> = { hand: 2, kiss: 3, hug: 3, bonk: -5 };
const PET_SPRITE = 96;
const ROOT_HEIGHT = 150;
const PHASES: Phase[] = ["idle", "approach", "interaction", "holding", "resisting", "argument", "apology"];
const MOODS: Mood[] = ["happy", "sad", "angry", "shy", "tired", "neutral"];
const moodText: Record<Mood, string> = { neutral: "平静", happy: "开心", sad: "难过", angry: "生气", shy: "害羞", tired: "疲惫", hurt: "委屈" };
const TAP_CATEGORY: Record<Mood, PetLineCategory> = { neutral: "tap.neutral", happy: "tap.happy", sad: "tap.sad", angry: "tap.angry", shy: "tap.shy", tired: "tap.tired", hurt: "tap.hurt" };
type PartKey = "hair" | "features" | "clothing" | "accessory";
const PART_PREFIX: Record<PartKey, string> = { hair: "hair", features: "feat", clothing: "cloth", accessory: "acc" };
function partSrc(_palette: string, key: PartKey, id: string): string | null {
  if (key === "accessory" && id === "00") return null;
  return `/dual-pet/parts/a/${PART_PREFIX[key]}-${id}.png`;
}
/** Applies a patch and stamps the phase whenever it actually changes, so the
 *  web pet and the native overlay can tell whose phase change is newer. */
function derive(current: PetState, patch: Partial<PetState>, now = Date.now()): PetState {
  return { ...current, ...patch, phaseAt: patch.phase !== undefined && patch.phase !== current.phase ? now : current.phaseAt };
}
function hairBackSrc(palette: string, hair: string): string | null {
  return ["10", "11", "15", "20"].includes(hair) ? `/dual-pet/parts/${palette}/hair-${hair}-back.png` : null;
}
function asMood(value: unknown): Mood | null {
  return typeof value === "string" && (value === "hurt" || MOODS.includes(value as Mood)) ? value as Mood : null;
}
function asAction(value: unknown): Action | null {
  return typeof value === "string" && (value === "makeup" || value === "separate" || ACTIONS.some(item => item.id === value)) ? value as Action : null;
}
function readState(): PetState {
  try {
    const raw = kvGet(STATE_KEY);
    if (!raw) return INITIAL;
    const saved = JSON.parse(raw) as Partial<PetState>;
    const phase: Phase = PHASES.includes(saved.phase as Phase) && saved.phase !== "approach" && saved.phase !== "interaction" && saved.phase !== "resisting"
      ? saved.phase as Phase : "idle";
    // Transient poses never survive a reload.
    return {
      ...INITIAL, ...saved, phase,
      action: phase === "holding" ? "hand" : phase === "argument" ? "bonk" : phase === "apology" ? "makeup" : null,
      userBase: asMood(saved.userBase) ?? "neutral", userMood: asMood(saved.userMood) ?? "neutral",
      roleMood: asMood(saved.roleMood) ?? "neutral", roleChat: null, roleChatAt: 0,
      showApology: phase === "apology" && saved.showApology === true,
      apologyUntil: phase === "apology" ? Math.max(Number(saved.apologyUntil) || 0, Date.now() + 15000) : 0,
    };
  } catch { return INITIAL; }
}
function moodFromLabel(label: unknown): Mood | null {
  const value = String(label ?? "").toLowerCase();
  if (/开心|喜悦|高兴|快乐|兴奋|happy|joy|excited/.test(value)) return "happy";
  if (/难过|悲伤|伤心|低落|担心|焦虑|sad|sorrow|worried|anxious/.test(value)) return "sad";
  if (/生气|愤怒|恼火|angry|anger/.test(value)) return "angry";
  if (/害羞|羞涩|脸红|shy|embarrass/.test(value)) return "shy";
  if (/困倦|疲惫|困|tired|sleepy/.test(value)) return "tired";
  if (/委屈|失落|hurt|disappointed/.test(value)) return "hurt";
  if (/平静|冷静|neutral|calm/.test(value)) return "neutral";
  return null;
}

const JELLY_SEGMENTS = 16;
type JellyInput = { visible: boolean; broken: boolean; ax: number; ay: number; bx: number; by: number; width: number };
function tracePath(points: number[], count: number): string {
  let d = `M${points[0].toFixed(1)} ${points[1].toFixed(1)}`;
  for (let index = 1; index < count - 1; index++) {
    const x = points[2 * index], y = points[2 * index + 1];
    d += `Q${x.toFixed(1)} ${y.toFixed(1)} ${((x + points[2 * index + 2]) / 2).toFixed(1)} ${((y + points[2 * index + 3]) / 2).toFixed(1)}`;
  }
  return `${d}L${points[2 * (count - 1)].toFixed(1)} ${points[2 * (count - 1) + 1].toFixed(1)}`;
}
/** Glossy jelly string glued to both pets' hands. The two ends follow the hands
 *  exactly; only the middle lags and wobbles, so it reads as a connection rather
 *  than a decoration floating somewhere between the pets. */
function PetJellyLink({ input }: { input: React.MutableRefObject<JellyInput> }) {
  const svg = useRef<SVGSVGElement>(null);
  const gradient = useRef<SVGLinearGradientElement>(null);
  const tubeA = useRef<SVGPathElement>(null), tubeB = useRef<SVGPathElement>(null);
  const haloA = useRef<SVGPathElement>(null), haloB = useRef<SVGPathElement>(null);
  const glossA = useRef<SVGPathElement>(null), glossB = useRef<SVGPathElement>(null);
  const capA = useRef<SVGCircleElement>(null), capB = useRef<SVGCircleElement>(null);
  const tipA = useRef<SVGCircleElement>(null), tipB = useRef<SVGCircleElement>(null);
  const heart = useRef<SVGTextElement>(null);
  useEffect(() => {
    let frame = 0;
    let energy = 0;
    let lastDist = -1;
    const points: number[] = new Array(2 * (JELLY_SEGMENTS + 1));
    const stroke = (ref: { current: SVGPathElement | null }, d: string, width: number, lift = 0) => {
      const node = ref.current;
      if (!node) return;
      if (node.getAttribute("d") !== d) node.setAttribute("d", d);
      node.style.strokeWidth = `${width.toFixed(2)}`;
      node.style.transform = lift ? `translateY(${lift.toFixed(2)}px)` : "";
    };
    const dot = (ref: { current: SVGCircleElement | null }, x: number, y: number, r: number) => {
      const node = ref.current;
      if (!node) return;
      node.setAttribute("cx", x.toFixed(1)); node.setAttribute("cy", y.toFixed(1)); node.setAttribute("r", r.toFixed(2));
    };
    const tick = () => {
      frame = requestAnimationFrame(tick);
      const s = input.current;
      const root = svg.current;
      if (!root) return;
      if (!s.visible) {
        if (root.style.opacity !== "0") root.style.opacity = "0";
        lastDist = -1;
        return;
      }
      if (root.style.opacity !== "1") root.style.opacity = "1";
      root.classList.toggle("broken", s.broken);
      const time = performance.now() / 1000;
      const phase = time * 2.4;
      const dx = s.bx - s.ax, dy = s.by - s.ay;
      const dist = Math.max(1, Math.hypot(dx, dy));
      const ux = dx / dist, uy = dy / dist;
      const nx = -uy, ny = ux;
      energy = lastDist < 0 ? 0 : Math.min(9, energy * 0.86 + Math.abs(dist - lastDist) * 0.45);
      lastDist = dist;
      // The string thins as the hands are pulled apart, like real jelly.
      const width = s.broken ? 4.6 : Math.min(9.5, Math.max(3.6, 9.5 - dist * 0.022));
      const heartX = (s.ax + s.bx) / 2; let heartY = (s.ay + s.by) / 2;
      if (!s.broken) {
        const sag = Math.min(9, dist * 0.1);
        const amplitude = (1.3 + energy * 0.55) * Math.min(1, dist / 60);
        for (let index = 0; index <= JELLY_SEGMENTS; index++) {
          const t = index / JELLY_SEGMENTS;
          const envelope = Math.sin(Math.PI * t);
          const offset = sag * 4 * t * (1 - t) + amplitude * Math.sin(t * 2.2 * Math.PI - phase) * envelope;
          points[2 * index] = s.ax + dx * t + nx * offset;
          points[2 * index + 1] = s.ay + dy * t + ny * offset;
        }
        const d = tracePath(points, JELLY_SEGMENTS + 1);
        stroke(tubeA, d, width); stroke(haloA, d, width * 2.3); stroke(glossA, d, width * 0.3, -width * 0.2);
        stroke(tubeB, "", 0); stroke(haloB, "", 0); stroke(glossB, "", 0);
        dot(tipA, 0, 0, 0); dot(tipB, 0, 0, 0);
        heartY += sag;
      } else {
        // Broken: both halves stay attached to their hand and hang down.
        const droop = 14 + Math.sin(time * 2.2) * 1.5;
        const reach = Math.min(120, Math.max(18, dist * 0.34));
        const half = (fromX: number, direction: number) => {
          for (let index = 0; index <= JELLY_SEGMENTS; index++) {
            const t = index / JELLY_SEGMENTS;
            points[2 * index] = fromX + ux * direction * reach * t;
            points[2 * index + 1] = s.ay + droop * t * t + Math.sin(phase * 0.6 + t * 3) * t * 1.6;
          }
          return tracePath(points, JELLY_SEGMENTS + 1);
        };
        const left = half(s.ax, 1), right = half(s.bx, -1);
        stroke(tubeA, left, width); stroke(haloA, left, width * 2.1); stroke(glossA, left, width * 0.3, -width * 0.2);
        stroke(tubeB, right, width); stroke(haloB, right, width * 2.1); stroke(glossB, right, width * 0.3, -width * 0.2);
        const tip = 2 * JELLY_SEGMENTS;
        dot(tipA, points[tip] + ux * reach, s.ay + droop, width * 0.5);
        dot(tipB, points[tip] - ux * reach, s.ay + droop, width * 0.5);
        heartY -= 10 - Math.sin(time * 2.4) * 2;
      }
      dot(capA, s.ax, s.ay, width * 0.62); dot(capB, s.bx, s.by, width * 0.62);
      const gradientNode = gradient.current;
      if (gradientNode) {
        gradientNode.setAttribute("x1", s.ax.toFixed(1)); gradientNode.setAttribute("y1", s.ay.toFixed(1));
        gradientNode.setAttribute("x2", s.bx.toFixed(1)); gradientNode.setAttribute("y2", s.by.toFixed(1));
      }
      heart.current?.setAttribute("transform", `translate(${heartX.toFixed(1)} ${(heartY - 5).toFixed(1)})`);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [input]);
  return <svg ref={svg} className="dual-pet-jelly" viewBox={`0 0 ${input.current.width} ${ROOT_HEIGHT}`} preserveAspectRatio="none" aria-hidden="true">
    <defs>
      <linearGradient id="dual-pet-jelly-tube" ref={gradient} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="1" y2="0">
        <stop offset="0" stopColor="#f3a6c5" /><stop offset=".5" stopColor="#ee86ae" /><stop offset="1" stopColor="#f3a6c5" />
      </linearGradient>
    </defs>
    <path ref={haloA} className="dual-pet-jelly-halo" /><path ref={haloB} className="dual-pet-jelly-halo" />
    <path ref={tubeA} className="dual-pet-jelly-tube" stroke="url(#dual-pet-jelly-tube)" /><path ref={tubeB} className="dual-pet-jelly-tube" stroke="url(#dual-pet-jelly-tube)" />
    <path ref={glossA} className="dual-pet-jelly-gloss" /><path ref={glossB} className="dual-pet-jelly-gloss" />
    <circle ref={tipA} className="dual-pet-jelly-cap" fill="url(#dual-pet-jelly-tube)" r="0" /><circle ref={tipB} className="dual-pet-jelly-cap" fill="url(#dual-pet-jelly-tube)" r="0" />
    <circle ref={capA} className="dual-pet-jelly-cap" fill="url(#dual-pet-jelly-tube)" r="0" /><circle ref={capB} className="dual-pet-jelly-cap" fill="url(#dual-pet-jelly-tube)" r="0" />
    <text ref={heart} className="dual-pet-jelly-heart">♥</text>
  </svg>;
}

/** The composed sprites, and where each one's drawn pixels are in its canvas. */
type AvatarData = {
  user: string; role: string; userHair: string; roleHair: string; userHairBack: string; roleHairBack: string;
  userFeatures: string; roleFeatures: string; userClothing: string; roleClothing: string;
  userAccessory: string; roleAccessory: string; userExpression: string; roleExpression: string;
  userHammer: string; roleHammer: string; userBox: SpriteBox | null; roleBox: SpriteBox | null;
};

const EMPTY_AVATARS: AvatarData = { user: "", role: "", userHair: "", roleHair: "", userHairBack: "", roleHairBack: "", userFeatures: "", roleFeatures: "", userClothing: "", roleClothing: "", userAccessory: "", roleAccessory: "", userExpression: "", roleExpression: "", userHammer: "", roleHammer: "", userBox: null, roleBox: null };

export function DualPetFloat() {
  const [settings, setSettings] = useState<DualPetSettings>(loadDualPetSettings);
  const [customCgs, setCustomCgs] = useState<CustomActionCgs>(loadCustomActionCgs);
  const [lines, setLines] = useState<PetLines>(loadPetLines);
  const [kissSprites, setKissSprites] = useState({ role: "", user: "" });
  const [hugLayers, setHugLayers] = useState<HugLayer[]>([]);
  const [nativeOverlayActive, setNativeOverlayActive] = useState(false);
  const nativeEventIds = useRef(new Set<string>());
  const [pet, setPet] = useState<PetState>(readState);
  const [now, setNow] = useState(() => Date.now());
  const [viewportWidth, setViewportWidth] = useState(() => (typeof window === "undefined" ? 390 : window.innerWidth));
  const [characterId, setCharacterId] = useState(() => resolvePetCharacterId(settings.roleCharacterId));
  const roleLook = useMemo(() => resolveRoleLook(settings, characterId), [settings, characterId]);
  const canHoldHands = roleLook.parts.clothing !== "10" && settings.userParts.clothing !== "10";
  const [mood, setMood] = useState<MoodRecord>(() => settlePetMood(resolvePetCharacterId(settings.roleCharacterId)).record);
  const moodRef = useRef(mood);
  const [menu, setMenu] = useState<"user" | "role" | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<{x:number;y:number;below:boolean}>({x:180,y:300,below:false});
  // 小鸡啄米连击进行中：原生舞台按这个时间起点自己做“拉开一点→亲上去”的动画。
  const [peck, setPeck] = useState<{ active: boolean; startedAt: number } | null>(null);
  const [collapsed, setCollapsed] = useState(false);
  const [roleBubble, setRoleBubble] = useState("");
  const [speechRequest, setSpeechRequest] = useState<{ id: string; text: string } | null>(null);
  const [nearPartner, setNearPartner] = useState(false);
  const nearNotified = useRef(false);
  const bubbleTimer = useRef<number | null>(null);
  const recallTimer = useRef<number | null>(null);
  const [orbPosition, setOrbPosition] = useState<{ x: number; y: number } | null>(null);
  const orbDragStart = useRef<{ x: number; y: number; originX: number; originY: number } | null>(null);
  const [pull, setPull] = useState(0);
  const [petOffsets, setPetOffsets] = useState({ user: 0, role: 0 });
  const [dragging, setDragging] = useState<"user" | "role" | null>(null);
  const [separatedAt, setSeparatedAt] = useState(0);
  const [kissOffsets, setKissOffsets] = useState({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  const kissDrag = useRef<{ side: "role" | "user"; x: number; y: number; ox: number; oy: number } | null>(null);
  const [hugOffsets, setHugOffsets] = useState({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  const hugDrag = useRef<{ side: "role" | "user"; x: number; y: number; ox: number; oy: number } | null>(null);
  const [avatarData, setAvatarData] = useState<AvatarData>(EMPTY_AVATARS);
  const dragStart = useRef<{ x: number; y: number; ownCenterX: number; partnerCenterX: number } | null>(null);
  const movedDuringDrag = useRef(false);
  const longPressTimer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const timers = useRef<number[]>([]);
  // Timers that advance the current pet action (approach → interaction → holding,
  // or bonk → argument → apology). A new action cancels the previous action's timers
  // so consecutive kisses/bonks restart cleanly instead of being cut short by them.
  const actionTimers = useRef<number[]>([]);
  // 角色工具连击：下一次连击的调度器与当前连击令牌（新动作会作废旧连击）。
  const comboTimers = useRef<number[]>([]);
  const comboToken = useRef(0);
  const stageLongPress = useRef<number | null>(null);
  const cgDown = useRef<{ x: number; y: number } | null>(null);
  const speechSeq = useRef(0);
  const bubbleRef = useRef<HTMLDivElement | null>(null);
  const jellyInput = useRef<JellyInput>({ visible: false, broken: false, ax: 0, ay: 0, bx: 0, by: 0, width: viewportWidth });
  const settingsRef = useRef(settings); settingsRef.current = settings;
  const linesRef = useRef(lines); linesRef.current = lines;
  const petRef = useRef(pet); petRef.current = pet;
  const apologyOpenRef = useRef(false);
  const characterRef = useRef(characterId);
  /** 角色调用桌宠工具时临时切到调用者；用户切换聊天/绑定后清除，回到自动跟随。 */
  const forcedCharacterRef = useRef<string | null>(null);
  const baseResolvedCharacterRef = useRef(resolvePetCharacterId(settings.roleCharacterId));
  const activePetCharacterId = () => forcedCharacterRef.current || resolvePetCharacterId(settingsRef.current.roleCharacterId);
  const recentPetMessageAt = useRef(new Map<string, number>());
  const saveState = (next: PetState) => { kvSet(STATE_KEY, JSON.stringify(next)); return next; };
  const commit = useCallback((next: PetState) => { setPet(next); kvSet(STATE_KEY, JSON.stringify(next)); }, []);
  const clearActionTimers = useCallback(() => {
    actionTimers.current.forEach(window.clearTimeout);
    actionTimers.current = [];
  }, []);
  const cancelCombo = useCallback(() => {
    comboToken.current += 1;
    comboTimers.current.forEach(window.clearTimeout);
    comboTimers.current = [];
    setPeck(null);
    setKissOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
    setHugOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  }, []);
  const later = useCallback((fn: () => void, delay: number) => { const id = window.setTimeout(fn, delay); actionTimers.current.push(id); }, []);
  const [bubbleWidth, setBubbleWidth] = useState(0);
  useLayoutEffect(() => { setBubbleWidth(bubbleRef.current?.offsetWidth ?? 0); }, [roleBubble]);
  const sayText = useCallback((text: string) => {
    setRoleBubble(text);
    if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
    bubbleTimer.current = window.setTimeout(() => setRoleBubble(""), 3200);
    // The native overlay draws its own bubble; hand it the very same line.
    speechSeq.current += 1;
    setSpeechRequest({ id: `${Date.now()}-${speechSeq.current}`, text });
  }, []);
  /** Shows a line of the library and returns it, so it can be written into the chat record. */
  const say = useCallback((category: PetLineCategory): string => {
    const text = pickPetLine(linesRef.current, category);
    sayText(text);
    return text;
  }, [sayText]);
  const applyMood = useCallback((record: MoodRecord) => { moodRef.current = record; setMood(record); }, []);
  const bumpMood = useCallback((delta: number) => {
    if (!delta) return;
    applyMood(shiftPetMood(characterRef.current, delta));
  }, [applyMood]);
  /** Leaves the interaction in the character's chat, when the user keeps that record. */
  const logEvent = useCallback((event: PetRecordEvent, reply?: string) => {
    const active = activePrivateSessionId();
    if (active) rememberPetChatSession(active);
    if (!settingsRef.current.recordInteractions) return;
    recordPetInteraction({ characterId: characterRef.current, event, reply, mood: moodRef.current.value });
  }, []);
  /** Charges the idle time that passed since the last chat or interaction and
   *  announces it when the mood just dropped into a lower band. A reply that
   *  arrived while nothing was listening is applied first. */
  const refreshMood = useCallback((announce: boolean) => {
    const baseId = resolvePetCharacterId(settingsRef.current.roleCharacterId);
    baseResolvedCharacterRef.current = baseId;
    const id = forcedCharacterRef.current || baseId;
    characterRef.current = id;
    setCharacterId(id);
    const savedAt = readPetMoodRecord(id)?.updatedAt ?? 0;
    const missed = id ? latestReplyMood(id, petMoodFieldNames(settingsRef.current.moodStateNames)) : null;
    let outcome: { record: MoodRecord; crossedInto: MoodBand | null };
    if (missed && missed.updatedAt > savedAt) {
      const applied = setPetMoodFromChat(id, missed.value, missed.updatedAt);
      outcome = { ...settlePetMood(id), crossedInto: applied.crossedInto };
    } else {
      outcome = settlePetMood(id);
    }
    applyMood(outcome.record);
    if (announce && outcome.crossedInto) say(`mood.${outcome.crossedInto}` as PetLineCategory);
  }, [say, applyMood]);
  useEffect(() => {
    if (!separatedAt) return;
    const timer = window.setTimeout(() => setSeparatedAt(0), HEART_LINK_MS);
    return () => window.clearTimeout(timer);
  }, [separatedAt]);
  useEffect(() => {
    if (pet.action === "kiss" && (pet.phase === "approach" || pet.phase === "interaction")) return;
    setKissOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  }, [pet.action, pet.phase]);
  useEffect(() => {
    if (pet.action === "hug" && (pet.phase === "approach" || pet.phase === "interaction")) return;
    setHugOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  }, [pet.action, pet.phase]);
  useEffect(() => {
    if (pet.phase !== "idle" && nearPartner) {
      setNearPartner(false);
      nearNotified.current = false;
    }
  }, [pet.phase, nearPartner]);
  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);
  useEffect(() => subscribeDualPetSettings(() => setSettings(loadDualPetSettings())), []);
  useEffect(() => subscribeCustomActionCgs(() => setCustomCgs(loadCustomActionCgs())), []);
  useEffect(() => subscribePetLines(() => setLines(loadPetLines())), []);
  useEffect(() => {
    // v3 separates the chosen expression from temporary reactions and moves the
    // old global number into the per-character mood store, once.
    if (!kvGet(MOOD_SEED_KEY)) {
      kvSet(MOOD_SEED_KEY, "1");
      try {
        const legacy = kvGet(LEGACY_STATE_KEY);
        const affection = legacy ? Number((JSON.parse(legacy) as { affection?: number }).affection) : NaN;
        if (Number.isFinite(affection)) seedPetMood("", affection);
      } catch { /* nothing to import */ }
    }
    refreshMood(false);
    const timer = window.setInterval(() => refreshMood(true), 30000);
    return () => window.clearInterval(timer);
  }, [refreshMood]);
  useEffect(() => {
    // Which character the pet stands for can change at any moment: the binding
    // is edited, or the pet follows the chat and another one is opened.
    forcedCharacterRef.current = null;
    refreshMood(false);
    const timer = window.setInterval(() => {
      const baseId = resolvePetCharacterId(settingsRef.current.roleCharacterId);
      if (baseId !== baseResolvedCharacterRef.current) {
        // A different private chat/binding took over: drop any temporary tool switch.
        forcedCharacterRef.current = null;
        baseResolvedCharacterRef.current = baseId;
        refreshMood(false);
      } else if ((forcedCharacterRef.current || baseId) !== characterRef.current) {
        refreshMood(false);
      }
    }, 5000);
    return () => window.clearInterval(timer);
  }, [settings.roleCharacterId, refreshMood]);
  useEffect(() => {
    if (canHoldHands) return;
    setPet(current => {
      if (current.phase !== "holding" && current.phase !== "resisting") return current;
      return saveState(derive(current, { phase: "idle", action: null }));
    });
  }, [canHoldHands]);
  const userPartKey = `${settings.userParts.hair}:${settings.userParts.features}:${settings.userParts.clothing}:${settings.userParts.accessory}`;
  const rolePartKey = `${roleLook.parts.hair}:${roleLook.parts.features}:${roleLook.parts.clothing}:${roleLook.parts.accessory}`;
  // 衣服颜色跟着衣橱里的今日穿搭：只换衣服的四个色块，肤色、发型、眼睛仍然用手动设的。
  // 角色小人代表的是当前的角色，所以换聊天对象时它也会换成那个角色今天的颜色。
  const readOutfitColors = useWardrobeOutfitReader();
  // 按颜色值缓存：数值没变就不重新合成贴图（衣橱每次写数据都会通知一次，但颜色未必变了）。
  const userOutfitKey = JSON.stringify(settings.followWardrobeOutfit ? readOutfitColors("__user__") : null);
  const roleOutfitKey = JSON.stringify(settings.followWardrobeOutfit && characterId ? readOutfitColors(characterId) : null);
  const userWardrobeColors = useMemo<PetOutfitColors | null>(() => JSON.parse(userOutfitKey), [userOutfitKey]);
  const roleWardrobeColors = useMemo<PetOutfitColors | null>(() => JSON.parse(roleOutfitKey), [roleOutfitKey]);
  const userColors = useMemo<PetColors>(() => withPetOutfitColors(settings.userColors, userWardrobeColors), [settings.userColors, userWardrobeColors]);
  const roleColors = useMemo<PetColors>(() => withPetOutfitColors(roleLook.colors, roleWardrobeColors), [roleLook.colors, roleWardrobeColors]);
  useEffect(() => {
    let cancelled = false;
    composeKissSprites(roleColors, userColors, settings.kissRoleVariant, settings.kissUserVariant)
      .then(sprites => { if (!cancelled) setKissSprites(sprites); })
      .catch(() => { if (!cancelled) setKissSprites({ role: "", user: "" }); });
    return () => { cancelled = true; };
  }, [roleColors, userColors, settings.kissRoleVariant, settings.kissUserVariant]);
  useEffect(() => {
    let cancelled = false;
    composeHugSprites(roleColors, userColors, settings.kissRoleVariant, settings.kissUserVariant)
      .then(layers => { if (!cancelled) setHugLayers(layers); })
      .catch(() => { if (!cancelled) setHugLayers([]); });
    return () => { cancelled = true; };
  }, [roleColors, userColors, settings.kissRoleVariant, settings.kissUserVariant]);
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if ((!kissSprites.role && !kissSprites.user) || !bridge?.setDualPetConfigJson) return;
    bridge.setDualPetConfigJson(JSON.stringify({ roleKissAvatar: kissSprites.role, userKissAvatar: kissSprites.user }));
  }, [kissSprites]);
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!hugLayers.length || !bridge?.setDualPetConfigJson) return;
    // The native stage draws the same ordered stack, each layer tagged with the
    // side it moves with.
    bridge.setDualPetConfigJson(JSON.stringify({ hugLayers: hugLayers.map(layer => ({ side: layer.side, data: layer.image })) }));
  }, [hugLayers]);
  const userUpset = pet.userBase === "angry" || pet.userBase === "hurt";
  const roleRest: Mood = userUpset ? "sad" : moodBand(mood.value);
  // What each pet shows right now. A reaction only lasts while its timestamp
  // says so; nothing has to "remember" to switch it back.
  const userShown: Mood = pet.userMoodUntil > now ? pet.userMood : pet.userBase;
  const roleShown: Mood = pet.roleMoodUntil > now ? pet.roleMood : pet.roleChat && now - pet.roleChatAt < CHAT_MOOD_MS ? pet.roleChat : roleRest;
  const userMoodUntil = pet.userMoodUntil > now ? pet.userMoodUntil : 0;
  const roleMoodUntil = pet.roleMoodUntil > now ? pet.roleMoodUntil : pet.roleChat && now - pet.roleChatAt < CHAT_MOOD_MS ? pet.roleChatAt + CHAT_MOOD_MS : 0;
  const apologyOpen = pet.phase === "apology" && pet.showApology && now < pet.apologyUntil;
  apologyOpenRef.current = apologyOpen;
  useEffect(() => {
    // One timer for whichever reaction runs out first.
    const expiries = [pet.userMoodUntil, pet.roleMoodUntil, pet.roleChat ? pet.roleChatAt + CHAT_MOOD_MS : 0, pet.phase === "apology" ? pet.apologyUntil : 0];
    const upcoming = expiries.filter(time => time > Date.now());
    if (!upcoming.length) return;
    const timer = window.setTimeout(() => {
      setNow(Date.now());
      setPet(current => {
        if (current.phase !== "apology" || Date.now() < current.apologyUntil) return current;
        // Nobody answered the make-up offer in time; the role gives up for now.
        return saveState(derive(current, { phase: "idle", action: null, showApology: false, roleMoodUntil: Math.min(current.roleMoodUntil, Date.now() + SEPARATE_MS) }));
      });
    }, Math.max(16, Math.min(...upcoming) - Date.now() + 20));
    return () => window.clearTimeout(timer);
  }, [pet.userMoodUntil, pet.roleMoodUntil, pet.roleChatAt, pet.roleChat, pet.phase, pet.apologyUntil, now]);
  useEffect(() => {
    let cancelled = false;
    Promise.all([
      composePet(settings.userPalette, settings.userParts, userColors, userShown),
      composePet(settings.rolePalette, roleLook.parts, roleColors, roleShown),
    ]).then(([user, role]) => {
      if (cancelled) return;
      setAvatarData({
        user: user.avatar, role: role.avatar,
        userHair: user.hair, roleHair: role.hair,
        userHairBack: user.hairBack, roleHairBack: role.hairBack,
        userFeatures: user.features, roleFeatures: role.features,
        userClothing: user.clothing, roleClothing: role.clothing,
        userAccessory: user.accessory, roleAccessory: role.accessory,
        userExpression: user.expression, roleExpression: role.expression,
        userHammer: user.hammer, roleHammer: role.hammer,
        userBox: user.box, roleBox: role.box,
      });
    }).catch(() => {
      if (!cancelled) setAvatarData(EMPTY_AVATARS);
    });
    return () => { cancelled = true; };
  }, [userPartKey, rolePartKey, userShown, roleShown, userColors, roleColors, settings.userPalette, settings.rolePalette, settings.userParts, roleLook.parts]);
  useEffect(() => {
    type NativePetBridge = {
      setDualPetEnabled?: (enabled: boolean) => boolean;
      isDualPetOverlayRunning?: () => boolean;
    };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!bridge?.setDualPetEnabled) { setNativeOverlayActive(false); return; }
    const started = bridge.setDualPetEnabled(settings.enabled);
    setNativeOverlayActive(settings.enabled && started);
    // Overlay permission may be granted in Android Settings after this call.
    // Poll only this tiny native state flag; never depend on WebView timers for service lifetime.
    const timer = window.setInterval(() => {
      setNativeOverlayActive(settings.enabled && Boolean(bridge.isDualPetOverlayRunning?.()));
    }, 1200);
    return () => window.clearInterval(timer);
  }, [settings.enabled]);
  useEffect(() => () => {
    timers.current.forEach(window.clearTimeout);
    actionTimers.current.forEach(window.clearTimeout);
    comboTimers.current.forEach(window.clearTimeout);
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
    if (stageLongPress.current !== null) window.clearTimeout(stageLongPress.current);
    if (bubbleTimer.current !== null) window.clearTimeout(bubbleTimer.current);
  }, []);
  const inContact = ["approach", "interaction", "holding", "resisting", "argument", "apology"].includes(pet.phase);
  const kissing = pet.action === "kiss" && (pet.phase === "approach" || pet.phase === "interaction") && Boolean(kissSprites.role && kissSprites.user);
  const hugging = pet.action === "hug" && (pet.phase === "approach" || pet.phase === "interaction") && hugLayers.length > 0;
  const handPose = inContact && pet.action === "hand";
  const fit = holdingGeometry(roleLook.parts.clothing, settings.userParts.clothing);
  // The bodies keep their normal size; only the transparent padding inside
  // their sprite boxes slides toward the centre, so the real drawn hands meet
  // at a tangent instead of the two pets covering each other.
  const gap = !inContact ? 0
    : pet.phase === "holding" || pet.phase === "resisting" ? fit.gap
    : pet.phase === "approach" ? 18
    : pet.action === "kiss" ? -6
    : pet.action === "hug" ? -33
    : 6;
  const contactOverlap = Math.max(0, -gap);
  // 自动互动以用户小人为锚点：用户留在原位，角色移到 TA 身旁，不再把两人拉到屏幕中间/顶部。
  const anchorUser = inContact && settings.interactionPosition === "auto";
  const petMaxLeft = Math.max(0, viewportWidth - PET_SPRITE);
  const clampPetLeft = (value: number) => Math.max(0, Math.min(petMaxLeft, value));
  const idleUserActualLeft = clampPetLeft(viewportWidth - 106 + petOffsets.user);
  const idleRoleActualLeft = clampPetLeft(10 + petOffsets.role);
  let roleAnchorLeft = idleRoleActualLeft;
  if (anchorUser) {
    const besideLeft = clampPetLeft(idleUserActualLeft - PET_SPRITE - gap);
    const besideRight = clampPetLeft(idleUserActualLeft + PET_SPRITE + gap);
    const canLeft = idleUserActualLeft - PET_SPRITE - gap >= 0;
    const canRight = idleUserActualLeft + PET_SPRITE + gap <= petMaxLeft;
    const preferLeft = idleRoleActualLeft <= idleUserActualLeft;
    const placeLeft = preferLeft ? (canLeft || !canRight) : !canRight;
    roleAnchorLeft = placeLeft ? besideLeft : besideRight;
  }
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!settings.enabled || !bridge?.setDualPetConfigJson) return;
    const nativeFit = holdingGeometry(roleLook.parts.clothing, settings.userParts.clothing);
    bridge.setDualPetConfigJson(JSON.stringify({
      userLabel: "", roleLabel: "", collapseActionEnabled: settings.collapseActionEnabled,
      scale: settings.scale, opacity: settings.opacity,
      userMood: userShown, roleMood: roleShown, userBaseMood: pet.userBase, roleRestMood: roleRest,
      userMoodUntil, roleMoodUntil, showApology: apologyOpen,
      phase: pet.phase, phaseAt: pet.phaseAt, action: pet.action, interactionPosition: settings.interactionPosition,
      userTapAction: settings.userTapAction,
      roleCharacterId: characterId,
      characterName: loadCharacters().find(item => item.id === characterId)?.name || "角色",
      characterAvatar: loadCharacters().find(item => item.id === characterId)?.avatar || "",
      moodValue: mood.value, moodUpdatedAt: mood.updatedAt, moodBand: mood.band,
      lines,
      userAppearance: settings.userAppearance, roleAppearance: roleLook.appearance,
      roleBodyShift: nativeFit.roleShift, userBodyShift: nativeFit.userShift,
      holdingOverlap: Math.max(0, -nativeFit.gap), contactOverlap, handHoldAllowed: canHoldHands,
      propColor: settings.userColors.prop,
      followWhileHolding: settings.followWhileHolding,
      actionPeck: Boolean(peck?.active),
      actionPeckAt: peck?.startedAt ?? 0,
      actionPeckCycleMs: PECK_CYCLE_MS,
      roleHandAnchor: nativeFit.roleHandX !== undefined ? { x: nativeFit.roleHandX, y: nativeFit.handY } : undefined,
      userHandAnchor: nativeFit.userHandX !== undefined ? { x: nativeFit.userHandX, y: nativeFit.handY } : undefined,
    }));
  }, [settings, userShown, roleShown, pet.userBase, roleRest, userMoodUntil, roleMoodUntil, apologyOpen, pet.phase, pet.phaseAt, pet.action, characterId, mood, lines, canHoldHands, contactOverlap, peck, roleLook.appearance, roleLook.parts.clothing]);
  useEffect(() => {
    // Lets the overlay tell "the page is gone" from "nothing changed", so it
    // only ages the mood by itself while the WebView really is not running.
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!bridge?.setDualPetConfigJson) return;
    const beat = () => bridge.setDualPetConfigJson?.(JSON.stringify({ configUpdatedAt: Date.now() }));
    beat();
    const timer = window.setInterval(beat, 60000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!speechRequest || !bridge?.setDualPetConfigJson) return;
    bridge.setDualPetConfigJson(JSON.stringify({ speech: speechRequest }));
  }, [speechRequest]);
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!avatarData.user || !avatarData.role || !bridge?.setDualPetConfigJson) return;
    // The boxes say where each sprite is actually drawn. The native pet lets only
    // that part of its window answer touches, so the transparent margin around a
    // character no longer gets in the way of what is underneath.
    const box = (value: SpriteBox | null) => value
      ? { x: value[0], y: value[1], w: value[2], h: value[3] }
      : null;
    bridge.setDualPetConfigJson(JSON.stringify({
      userAvatarData: avatarData.user,
      roleAvatarData: avatarData.role,
      userAvatarBox: box(avatarData.userBox),
      roleAvatarBox: box(avatarData.roleBox),
    }));
  }, [avatarData]);
  useEffect(() => {
    type NativePetBridge = { setDualPetConfigJson?: (json: string) => void };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!bridge?.setDualPetConfigJson) return;
    const action = ["approach", "interaction", "argument"].includes(pet.phase) ? pet.action : null;
    const data = action === "kiss" || action === "hug" || action === "bonk" ? customCgs[action] || "" : "";
    bridge.setDualPetConfigJson(JSON.stringify({ actionCgData: data }));
  }, [customCgs, pet.action, pet.phase]);
  useEffect(() => {
    const onMood = (event: Event) => {
      const detail = (event as CustomEvent<{ emotion?: unknown; label?: unknown; tags?: unknown }>).detail;
      const labels = Array.isArray(detail?.tags) ? detail.tags : [detail?.emotion, detail?.label];
      for (const label of labels) {
        const chatMood = moodFromLabel(label);
        if (!chatMood) continue;
        setPet(current => saveState({ ...current, roleChat: chatMood, roleChatAt: Date.now(), roleMoodUntil: 0 }));
        break;
      }
    };
    const onChatMessage = (event: Event) => {
      const message = (event as CustomEvent<{ message?: ChatMessage }>).detail?.message;
      if (!message?.sessionId || (message.role !== "user" && message.role !== "assistant")) return;
      const session = findChatSessionById(message.sessionId);
      if (!session || session.isGroup) return;
      const character = resolveSessionCharacterId(session);
      if (!character) return;
      rememberPetChatSession(message.sessionId);
      const stamp = Date.now();
      let applied: { crossedInto: MoodBand | null } | null = null;
      if (message.role === "assistant") {
        // Online, the mood is the value the character wrote in this reply. The
        // later parts of a reply only repeat it, so they count as attention.
        const written = isReplyHead(message) ? replyMoodValue(message, petMoodFieldNames(settingsRef.current.moodStateNames)) : null;
        applied = written === null ? touchPetMood(character, stamp) : setPetMoodFromChat(character, written, stamp);
        // [气泡] rides in the same reply as the mood value and the chat text; the
        // parser already stripped the tag from the chat body and kept it here.
        // It is optional, so a missing bubble simply means the character chose
        // not to say anything extra on the desktop.
        if (message.petBubble && character === activePetCharacterId()) {
          sayText(message.petBubble);
        }
        const raw = String(message.rawResponseText || message.content || "");
        // Other emotion fields still steer only the face, never the bubble.
        const match = raw.match(/["'](?:emotion|mood|情绪|心情|表情)["']\s*:\s*["']([^"']{1,24})["']/i)
          || raw.match(/\[(?:emotion|mood|情绪|心情|表情)\s*[:：]\s*([^\]\n]{1,24})\]/i);
        const chatMood = match ? moodFromLabel(match[1]) : null;
        if (chatMood && character === activePetCharacterId()) {
          setPet(current => saveState({ ...current, roleChat: chatMood, roleChatAt: stamp, roleMoodUntil: 0 }));
        }
      } else {
        // A message from the user is attention: it restarts the idle clock.
        applied = touchPetMood(character, stamp);
      }
      if (character === activePetCharacterId()) {
        refreshMood(false);
        if (applied?.crossedInto) say(`mood.${applied.crossedInto}` as PetLineCategory);
      }
    };
    window.addEventListener("character-emotion-updated", onMood);
    window.addEventListener(CHAT_MESSAGE_PUSHED_EVENT, onChatMessage);
    return () => {
      window.removeEventListener("character-emotion-updated", onMood);
      window.removeEventListener(CHAT_MESSAGE_PUSHED_EVENT, onChatMessage);
    };
  }, [refreshMood, say, sayText]);
  useEffect(() => {
    // The role only starts something on her own while her mood is good and the
    // user is not upset; a neglected or scolded pet keeps to herself.
    if (!settings.enabled || !settings.allowAutonomousInteractions || collapsed || pet.phase !== "idle" || apologyOpen || mood.value < 60 || userUpset) return;
    const ranges = { low: 150000, normal: 90000, high: 50000 };
    let timer = 0;
    let cancelled = false;
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (cancelled) return;
        if (Math.random() <= 0.42) {
          const action: Action = Math.random() < 0.25 ? "kiss" : "hug";
          const current = petRef.current;
          if (current.phase === "idle" && !apologyOpenRef.current && Date.now() - current.lastInteractionAt >= 45000) {
            const event: PetRecordEvent = action === "kiss" ? "auto.kiss" : "auto.hug";
            const spoken = say(event as PetLineCategory);
            logEvent(event, spoken);
            const stamp = Date.now();
            commit(derive(current, { phase: "interaction", action, roleMood: action === "kiss" ? "shy" : "happy", roleMoodUntil: stamp + REACTION_MS, userMood: action === "kiss" ? "shy" : "happy", userMoodUntil: stamp + REACTION_MS, lastInteractionAt: stamp }));
            window.setTimeout(() => setPet(latest => latest.phase === "interaction" ? saveState(derive(latest, { phase: "holding", action: "hand" })) : latest), 1600);
          }
        }
        schedule();
      }, ranges[settings.interactionFrequency]);
    };
    schedule();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [settings.enabled, settings.allowAutonomousInteractions, settings.interactionFrequency, pet.phase, pet.lastInteractionAt, mood.value, userUpset, apologyOpen, logEvent, say, commit, collapsed]);
  /** `event` says who let go: the user pulling the pets apart, or the character
   *  letting go through its tool. A character that lets go on purpose is not
   *  heartbroken about it, so only a pulled-apart pair gets the sad reaction. */
  const separate = (current: PetState, event: PetRecordEvent = "separate", voluntary = false) => {
    const stamp = Date.now();
    cancelCombo();
    if (!voluntary) {
      logEvent(event, say("separate"));
      setSeparatedAt(stamp);
    } else {
      logEvent(event);
    }
    commit(derive(current, { phase: "idle", action: null, roleMood: voluntary ? current.roleMood : "sad", roleMoodUntil: voluntary ? current.roleMoodUntil : stamp + SEPARATE_MS, showApology: false, apologyUntil: 0, lastInteractionAt: stamp }));
  };
  /** A bonk ends with the role making up; the user is angry for a moment only. */
  const conflict = (current: PetState) => {
    const stamp = Date.now();
    cancelCombo();
    clearActionTimers();
    requestInteractionChatReaction("爆锤");
    setPetOffsets({ user: 0, role: 0 });
    bumpMood(ACTION_DELTA.bonk);
    logEvent("bonk", say("bonk"));
    commit(derive(current, { phase: "approach", action: "bonk", roleMood: "hurt", roleMoodUntil: stamp + 2300, userMood: "angry", userMoodUntil: stamp + REACTION_MS, showApology: false, apologyUntil: 0, lastInteractionAt: stamp }));
    later(() => setPet(latest => latest.phase === "approach" ? saveState(derive(latest, { phase: "argument" })) : latest), 500);
    later(() => {
      const reached = petRef.current.phase === "argument";
      setPet(latest => latest.phase !== "argument" ? latest : saveState(derive(latest, { phase: "apology", action: "makeup", showApology: true, apologyUntil: Date.now() + APOLOGY_MS, roleMood: "sad", roleMoodUntil: Date.now() + APOLOGY_MS })));
      if (reached) say("apology");
    }, 2300);
  };
  /** Send one normal chat turn for a real user-initiated pet interaction.
   * The mood value and the optional [气泡] come back in that same model reply. */
  const requestInteractionChatReaction = (action: string) => {
    const selectedCharacterId = activePetCharacterId();
    const sessions = loadChatSessions().filter(session =>
      !session.isGroup && resolveSessionCharacterId(session) === selectedCharacterId
    );
    const activeSessionId = getActiveChatSessionId();
    const session = sessions.find(item => item.id === activeSessionId) ?? sessions[0];
    if (!session) return;
    // Local-only gate: probabilistic early reply, with a hard maximum interval.
    // This runs after a valid private session is found; misses dispatch no model request.
    const every = settingsRef.current.interactionAiReplyEvery || 8;
    const counterKey = "ai_phone_dual_pet_ai_reply_miss_count_v1";
    const previous = Math.max(0, Math.min(every, Number(kvGet(counterKey)) || 0));
    const current = previous + 1;
    const shouldReply = current >= every || Math.random() < 1 / every;
    kvSet(counterKey, shouldReply ? "0" : String(current));
    if (!shouldReply) return;
    window.dispatchEvent(new CustomEvent("chat-request-reply", {
      detail: {
        sessionId: session.id,
        characterId: selectedCharacterId,
        ephemeralSystemNote: `用户刚刚与你的桌宠发生了“${action}”互动。请结合已有聊天上下文和你的角色设定，在聊天室中像正常聊天一样回应这次真实互动。只生成正常聊天消息；如果想在桌面气泡里额外说一句，可以在同一条回复里附带 [气泡]不超过 30 字的一句话[/气泡]（可选），不要为气泡单独再生成一条回复。`,
        skipFollowUp: true,
        allowSleeping: true,
      },
    }));
  };
  /** Starts 牵手 / 亲亲 / 抱抱 and returns what the role pet says for it.
   *  `line` replaces the library line, `category` chooses which list to draw
   *  from, `event` names the chat record (null leaves none). */
  const startAffection = (current: PetState, action: "hand" | "kiss" | "hug", options: { line?: string; category?: PetLineCategory; event?: PetRecordEvent | null; chatReaction?: boolean } = {}) => {
    const stamp = Date.now();
    cancelCombo();
    clearActionTimers();
    setPetOffsets({ user: 0, role: 0 });
    bumpMood(ACTION_DELTA[action]);
    if (options.chatReaction !== false) requestInteractionChatReaction(action === "hand" ? "牵手" : action === "kiss" ? "亲亲" : "抱抱");
    const category = options.category ?? (action === "hand" ? "hold" : action);
    const event = options.event === undefined ? action : options.event;
    const spoken = options.line || pickPetLine(linesRef.current, category);
    const sayIt = () => { sayText(spoken); if (event) logEvent(event, spoken); };
    if (action === "hand") {
      commit(derive(current, { phase: "approach", action, roleMood: "happy", roleMoodUntil: stamp + REACTION_MS, userMood: "shy", userMoodUntil: stamp + HOLD_REACTION_MS + 560, showApology: false, apologyUntil: 0, lastInteractionAt: stamp }));
      later(() => {
        const reached = petRef.current.phase === "approach";
        setPet(latest => latest.phase !== "approach" ? latest : saveState(derive(latest, { phase: "holding", action: "hand", roleMood: "shy" })));
        if (reached) sayIt();
      }, 560);
      return spoken;
    }
    commit(derive(current, {
      phase: "approach", action, showApology: false, apologyUntil: 0, lastInteractionAt: stamp,
      roleMood: action === "kiss" ? "shy" : "happy", roleMoodUntil: stamp + REACTION_MS,
      userMood: action === "kiss" ? "shy" : "happy", userMoodUntil: stamp + REACTION_MS,
    }));
    later(() => {
      const reached = petRef.current.phase === "approach";
      setPet(latest => latest.phase !== "approach" ? latest : saveState(derive(latest, { phase: "interaction" })));
      if (reached) sayIt();
    }, 520);
    later(() => setPet(latest => latest.phase !== "interaction" ? latest : saveState(derive(latest, { phase: "holding", action: "hand" }))), 2380);
    return spoken;
  };
  /** 角色工具连击：小鸡啄米式。整个连击都留在亲亲/抱抱舞台里，
   *  小人之间拉开一点点距离再贴回去，反复 count 次，最后正常收尾到牵手；
   *  不退回普通正面站姿。每一下单独记事件，聊天记录自动合并成「连着亲了 N 口」。 */
  const startAffectionCombo = (action: "kiss" | "hug", count: number, options: { line?: string; category?: PetLineCategory; event?: PetRecordEvent | null; chatReaction?: boolean } = {}) => {
    cancelCombo();
    clearActionTimers();
    setSeparatedAt(0);
    setPetOffsets({ user: 0, role: 0 });
    const token = ++comboToken.current;
    const total = Math.max(1, Math.min(MAX_COMBO_COUNT, Math.round(count)));
    const category = options.category ?? action;
    const event = options.event === undefined ? action : options.event;
    const spoken = options.line || pickPetLine(linesRef.current, category);
    const setOffsets = action === "kiss" ? setKissOffsets : setHugOffsets;
    const zero = { role: { x: 0, y: 0 }, user: { x: 0, y: 0 } };
    const apart = { role: { x: -PECK_GAP_PX, y: 0 }, user: { x: PECK_GAP_PX, y: 0 } };
    let index = 0;
    setPeck({ active: true, startedAt: Date.now() });
    sayText(spoken);
    const schedule = (fn: () => void, delay: number) => {
      const id = window.setTimeout(fn, delay);
      comboTimers.current.push(id);
    };
    const finish = () => {
      if (comboToken.current !== token) return;
      setPeck(null);
      setOffsets(zero);
      commit(derive(petRef.current, { phase: "holding", action: "hand" }));
    };
    const peckOnce = () => {
      if (comboToken.current !== token) return;
      const stamp = Date.now();
      bumpMood(ACTION_DELTA[action]);
      if (event) logEvent(event, spoken);
      commit(derive(petRef.current, {
        phase: "approach", action, showApology: false, apologyUntil: 0, lastInteractionAt: stamp,
        roleMood: action === "kiss" ? "shy" : "happy", roleMoodUntil: stamp + REACTION_MS,
        userMood: action === "kiss" ? "shy" : "happy", userMoodUntil: stamp + REACTION_MS,
      }));
      setOffsets(zero);
      index += 1;
      schedule(() => {
        if (comboToken.current !== token) return;
        // 拉开一点点距离……
        setOffsets(apart);
      }, Math.round(PECK_CYCLE_MS / 2));
      schedule(() => {
        if (comboToken.current !== token) return;
        // ……再贴回去亲上。
        setOffsets(zero);
        if (index < total) peckOnce();
        else finish();
      }, PECK_CYCLE_MS);
    };
    peckOnce();
    return spoken;
  };
  const runAction = (action: Action) => {
    // User-initiated menu actions can interrupt whatever is playing right now,
    // so 亲亲 → 亲亲 or 爆锤 → 爆锤 works without waiting for the previous one to end.
    setMenu(null);
    setSeparatedAt(0);
    cancelCombo();
    const current = petRef.current;
    if (action === "bonk") { conflict(current); return; }
    if (action !== "hand" && action !== "kiss" && action !== "hug") return;
    if (action === "hand" && !canHoldHands) { sayText("这套衣服的手够不到啦…"); return; }
    // A menu click is the user doing it to the pet: the record is the user's move.
    startAffection(current, action);
  };
  const applyUserBase = (moodChoice: Mood) => {
    setMenu(null);
    cancelCombo();
    clearActionTimers();
    const stamp = Date.now();
    const wasUpset = pet.userBase === "angry" || pet.userBase === "hurt";
    if (moodChoice === "angry") {
      // An angry user is owed an apology: the role stops whatever she is doing and makes up.
      commit(derive(pet, { userBase: moodChoice, userMood: moodChoice, userMoodUntil: 0, phase: "apology", action: "makeup", showApology: true, apologyUntil: stamp + APOLOGY_MS, roleChat: null, roleMood: "sad", roleMoodUntil: stamp + APOLOGY_MS }));
      logEvent("angry", say("apology"));
      return;
    }
    commit(derive(pet, {
      userBase: moodChoice, userMood: moodChoice, userMoodUntil: 0,
      ...(wasUpset ? { phase: pet.phase === "apology" ? "idle" as Phase : pet.phase, action: pet.phase === "apology" ? null : pet.action, showApology: false, apologyUntil: 0, roleMood: "happy" as Mood, roleMoodUntil: stamp + 8000 } : {}),
      ...((moodChoice === "sad" || moodChoice === "hurt") && pet.phase === "idle" ? { roleMood: "sad" as Mood, roleMoodUntil: stamp + 8000 } : {}),
    }));
    if (wasUpset) say("makeup");
    else if (moodChoice === "sad" || moodChoice === "hurt") logEvent("comfort", say("comfort"));
  };
  const acceptMakeup = () => {
    const stamp = Date.now();
    cancelCombo();
    clearActionTimers();
    setSeparatedAt(0);
    setPetOffsets({ user: 0, role: 0 });
    commit(derive(pet, { userBase: "happy", userMood: "happy", userMoodUntil: stamp + 8000, phase: "interaction", action: "makeup", roleMood: "happy", roleMoodUntil: stamp + 9000, showApology: false, apologyUntil: 0, lastInteractionAt: stamp }));
    later(() => setPet(latest => latest.phase !== "interaction" ? latest : saveState(derive(latest, { phase: "holding", action: "hand" }))), 1700);
    logEvent("makeup", say("makeup"));
    bumpMood(3);
  };
  const declineMakeup = () => {
    const stamp = Date.now();
    cancelCombo();
    logEvent("decline", say("decline"));
    commit(derive(pet, { phase: "idle", action: null, showApology: false, apologyUntil: 0, roleMood: "sad", roleMoodUntil: stamp + 8000 }));
  };
  /** A message sent from the tiny composer over the user's pet. It enters the
   *  same private chat as a normal user message, then the normal reply pipeline
   *  (foreground chat room or background reply) answers it. */
  const sendUserMessageFromPet = useCallback(async (text: string, image?: string) => {
    const character = activePetCharacterId();
    if (!character) return;
    const session = resolvePetChatSession(character) || createOrGetSession(character);
    if (!session) return;
    const content = text.trim();
    // The native event can arrive once through ShellBus and once through the
    // durable queue; the same user message must not be inserted twice.
    const messageKey = `${session.id}:${content}:${image ? image.slice(0, 64) : ""}`;
    const now = Date.now();
    if (now - (recentPetMessageAt.current.get(messageKey) || 0) < 2000) return;
    recentPetMessageAt.current.set(messageKey, now);
    if (recentPetMessageAt.current.size > 20) {
      const oldest = recentPetMessageAt.current.keys().next().value;
      if (oldest) recentPetMessageAt.current.delete(oldest);
    }
    let mediaUrl: string | undefined;
    if (image) {
      try {
        const comma = image.indexOf(",");
        const mime = image.slice(5, image.indexOf(";")) || "image/jpeg";
        if (comma > 0) mediaUrl = (await storeMediaBase64(image.slice(comma + 1), mime)).ref;
      } catch { /* keep the text if the screenshot cannot be stored */ }
    }
    pushChatMessage({
      sessionId: session.id,
      role: "user",
      content: content || (mediaUrl ? "" : "（截图发送失败）"),
      ...(mediaUrl ? { mediaType: "image" as const, mediaUrl, mediaData: { label: "截图" } } : {}),
    });
    window.dispatchEvent(new CustomEvent(CHAT_REQUEST_REPLY_EVENT, {
      detail: { sessionId: session.id, characterId: character, skipFollowUp: false, allowSleeping: true },
    }));
  }, []);

  type NativeChoice = { id?: string; who?: string; choice?: string; text?: string; image?: string };
  const onNativeChoiceRef = useRef<(detail: NativeChoice) => void>(() => {});
  onNativeChoiceRef.current = detail => {
    if (!detail?.choice) return;
    const current = petRef.current;
    const stamp = Date.now();
    const choice = detail.choice;
    if (detail.who === "user") {
      if (choice === "user-message") {
        void sendUserMessageFromPet(detail.text || "", detail.image);
        return;
      }
      if (choice === "accept") acceptMakeup();
      else if (choice === "wait") declineMakeup();
      else { const moodChoice = asMood(choice); if (moodChoice) applyUserBase(moodChoice); }
      return;
    }
    if (detail.who === "native" && choice === "tap") {
      // A plain role tap uses only the existing local bubble library.
      // It never starts an LLM request or creates a chat message.
      logEvent("tap", say(TAP_CATEGORY[roleShown]));
      return;
    }
    if (detail.who === "native" && choice === "separate") { separate(current); return; }
    if (detail.who === "role" && choice === "follow") {
      // The overlay toggled it; keep the page setting in step so the menu agrees.
      saveDualPetSettings({ ...loadDualPetSettings(), followWhileHolding: detail.text === "on" });
      return;
    }
    if (detail.who === "native" && choice === "hand") {
      if (!canHoldHands) return;
      // The two pets were dragged into contact on the overlay.
      const fresh = current.phase !== "holding";
      commit(derive(current, { phase: "holding", action: "hand", showApology: false, apologyUntil: 0, lastInteractionAt: stamp, ...(fresh ? { roleMood: "shy" as Mood, roleMoodUntil: stamp + HOLD_REACTION_MS, userMood: "shy" as Mood, userMoodUntil: stamp + HOLD_REACTION_MS } : {}) }));
      if (fresh) {
        bumpMood(2);
        logEvent("hand", say("hold"));
        requestInteractionChatReaction("牵手");
      }
      return;
    }
    if (choice === "bonk") conflict(current);
    else if (choice === "hand" || choice === "kiss" || choice === "hug") {
      if (choice === "hand" && !canHoldHands) return;
      startAffection(current, choice);
    }
  };
  useEffect(() => {
    type NativePetBridge = {
      getDualPetConfigJson?: () => string;
      getPendingDualPetEvents?: () => string;
      acknowledgeDualPetEvents?: (idsJson: string) => boolean;
    };
    const bridge = (window as Window & { AndroidShell?: NativePetBridge }).AndroidShell;
    if (!bridge?.getDualPetConfigJson) return;
    const sync = () => {
      try {
        const pending = bridge.getPendingDualPetEvents?.();
        if (pending) {
          const events = JSON.parse(pending) as ({ id?: string; who?: string; choice?: string; at?: number; text?: string; image?: string } | null)[];
          const acknowledged: string[] = [];
          for (const item of events) {
            if (!item?.choice) continue;
            // Dispatch is synchronous: the listener records the interaction before
            // returning. Keep the native copy until this dispatch pass completes.
            const seen = !item.id || nativeEventIds.current.has(item.id);
            // A pose the overlay already finished long ago must not replay when
            // the page comes back; only lasting choices are still applied.
            const stale = Number(item.at) > 0 && Date.now() - Number(item.at) > 15000;
            // A message the user explicitly sent must never be dropped just
            // because the WebView was in the background for a while.
            if (!seen && (!stale || item.choice === "user-message")) {
              window.dispatchEvent(new CustomEvent("floatphone-dual-pet-native-choice", { detail: item }));
            }
            else if (!seen && stale && item.who === "user" && asMood(item.choice)) onNativeChoiceRef.current(item);
            else if (!seen && stale && item.who === "role" && ["hand", "kiss", "hug", "bonk"].includes(item.choice!)) logEvent(item.choice as PetRecordEvent);
            if (item.id) acknowledged.push(item.id);
          }
          if (acknowledged.length) bridge.acknowledgeDualPetEvents?.(JSON.stringify(acknowledged));
        }
        const raw = bridge.getDualPetConfigJson?.();
        if (raw) {
          const saved = JSON.parse(raw) as { phase?: unknown; phaseAt?: unknown; action?: unknown };
          // The overlay only wins while its phase change is the newer one.
          if (typeof saved.phase === "string" && PHASES.includes(saved.phase as Phase) && Number(saved.phaseAt) > petRef.current.phaseAt) {
            const phase = saved.phase as Phase;
            const action: Action | null = phase === "holding" ? "hand" : phase === "idle" ? null : phase === "argument" ? "bonk" : phase === "apology" ? "makeup" : asAction(saved.action);
            setPet(current => saveState({ ...current, phase, phaseAt: Number(saved.phaseAt), action, showApology: phase === "apology" ? true : false, apologyUntil: phase === "apology" ? Math.max(current.apologyUntil, Date.now() + APOLOGY_MS) : 0 }));
          }
        }
        refreshMood(true);
      } catch { /* Native state sync is best-effort; never interrupt chat UI. */ }
    };
    const onNativeChoice = (event: Event) => {
      const detail = (event as CustomEvent<{ id?: string; who?: string; choice?: string; text?: string }>).detail;
      if (!detail?.choice) return;
      if (detail.id) {
        if (nativeEventIds.current.has(detail.id)) return;
        nativeEventIds.current.add(detail.id);
        if (nativeEventIds.current.size > 240) {
          const oldest = nativeEventIds.current.values().next().value;
          if (oldest) nativeEventIds.current.delete(oldest);
        }
      }
      onNativeChoiceRef.current(detail);
    };
    window.addEventListener("floatphone-dual-pet-native-choice", onNativeChoice);
    window.addEventListener("focus", sync);
    window.addEventListener("pageshow", sync);
    document.addEventListener("visibilitychange", sync);
    sync();
    return () => {
      window.removeEventListener("floatphone-dual-pet-native-choice", onNativeChoice);
      window.removeEventListener("focus", sync);
      window.removeEventListener("pageshow", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [logEvent, refreshMood]);
  /** Answers the character's 桌宠互动 tools. Assigned every render so it always
   *  sees the current state; the subscription itself is set up once. */
  const petStatus = (overrideCharacterId?: string): PetToolStatus => ({ enabled: settings.enabled, characterId: overrideCharacterId ?? characterId, phase: petRef.current.phase, moodValue: moodRef.current.value, moodBand: moodRef.current.band, holdingHands: petRef.current.phase === "holding" });
  const toolHandlerRef = useRef<(request: PetToolRequest) => PetToolResult>(() => ({ ok: false, reason: "双人桌宠没有开启", status: { enabled: false, characterId: "", phase: "idle", moodValue: 50, moodBand: "neutral", holdingHands: false } }));
  toolHandlerRef.current = request => {
    const current = petRef.current;
    if (request.action === "status") return { ok: true, status: petStatus() };
    if (!settings.enabled) return { ok: false, reason: "双人桌宠没有开启，桌面上现在没有你的小人。", status: petStatus() };
    // 任意角色调用桌宠工具时直接切到该角色，并使用该角色的完整外观预设。
    let activeCharacterId = characterRef.current || characterId;
    if (request.characterId) {
      const requested = loadCharacters().find(character => character.id === request.characterId);
      if (!requested) return { ok: false, reason: "找不到这个角色，桌宠没有切换。", status: petStatus() };
      activeCharacterId = request.characterId;
      if (characterRef.current !== request.characterId) {
        forcedCharacterRef.current = request.characterId;
        characterRef.current = request.characterId;
        setCharacterId(request.characterId);
        applyMood(settlePetMood(request.characterId).record);
      }
    }
    const status = petStatus(activeCharacterId);
    if (request.action === "release") {
      if (current.phase !== "holding") return { ok: false, reason: "现在没有牵着手，不需要松开。", status };
      separate(current, "auto.release", true);
      return { ok: true, status: petStatus(activeCharacterId) };
    }
    // No phase / cooldown gate: repeated 亲亲 or 爆锤 may interrupt the previous
    // action at any stage, just like the user's long-press menu.
    const targetLook = resolveRoleLook(settingsRef.current, activeCharacterId);
    const targetCanHoldHands = targetLook.parts.clothing !== "10" && settingsRef.current.userParts.clothing !== "10";
    if (request.action === "hand" && !targetCanHoldHands) return { ok: false, reason: "这身衣服的手够不到，牵不了。", status };
    const ownWords = (request.line || "").replace(/\s+/g, " ").trim().slice(0, PET_LINE_MAX_LENGTH);
    // Left unsaid, the pet draws from the "on its own" lists (the plain
    // hand-holding line for 牵手); a character that writes its own line says exactly that.
    const record = request.action === "hand" ? "auto.hand" : `auto.${request.action}` as PetRecordEvent;
    const options = {
      line: ownWords || undefined,
      category: request.action === "hand" ? "hold" : record as PetLineCategory,
      event: record,
      chatReaction: false,
    };
    const rawCount = Number(request.count);
    const count = request.action !== "hand" && Number.isFinite(rawCount)
      ? Math.max(1, Math.min(MAX_COMBO_COUNT, Math.round(rawCount)))
      : 1;
    const said = count > 1 && (request.action === "kiss" || request.action === "hug")
      ? startAffectionCombo(request.action, count, options)
      : startAffection(current, request.action, options);
    return { ok: true, status: petStatus(activeCharacterId), said, count };
  };
  useEffect(() => subscribePetToolActions((request, reply) => reply(toolHandlerRef.current(request))), []);
  const cancelStageLongPress = () => {
    if (stageLongPress.current !== null) { window.clearTimeout(stageLongPress.current); stageLongPress.current = null; }
  };
  const openMenuAt = (who: "user" | "role", x: number, y: number) => {
    const below = y < 260;
    setMenuAnchor({ x: Math.max(150, Math.min(window.innerWidth - 150, x)), y: below ? y + 28 : y - 16, below });
    setMenu(who);
  };
  const onKissDown = (side: "role" | "user", event: React.PointerEvent<HTMLButtonElement>) => {
    const pressX = event.clientX, pressY = event.clientY;
    kissDrag.current = { side, x: pressX, y: pressY, ox: kissOffsets[side].x, oy: kissOffsets[side].y };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic/test pointer */ }
    cancelStageLongPress();
    stageLongPress.current = window.setTimeout(() => {
      stageLongPress.current = null;
      kissDrag.current = null;
      setKissOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
      openMenuAt("role", pressX, pressY);
    }, 520);
  };
  const onKissMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = kissDrag.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelStageLongPress();
    setKissOffsets(current => ({
      ...current,
      [start.side]: {
        x: Math.max(-viewportWidth, Math.min(viewportWidth, start.ox + event.clientX - start.x)),
        y: Math.max(-window.innerHeight, Math.min(window.innerHeight, start.oy + event.clientY - start.y)),
      },
    }));
  };
  const onKissUp = () => {
    cancelStageLongPress();
    const start = kissDrag.current;
    kissDrag.current = null;
    if (!start) return;
    const offset = kissOffsets[start.side];
    if (Math.hypot(offset.x, offset.y) > 82) separate(pet);
    setKissOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  };
  const onHugDown = (side: "role" | "user", event: React.PointerEvent<HTMLButtonElement>) => {
    const pressX = event.clientX, pressY = event.clientY;
    hugDrag.current = { side, x: pressX, y: pressY, ox: hugOffsets[side].x, oy: hugOffsets[side].y };
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic/test pointer */ }
    cancelStageLongPress();
    stageLongPress.current = window.setTimeout(() => {
      stageLongPress.current = null;
      hugDrag.current = null;
      setHugOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
      openMenuAt("role", pressX, pressY);
    }, 520);
  };
  const onHugMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = hugDrag.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelStageLongPress();
    setHugOffsets(current => ({
      ...current,
      [start.side]: {
        x: Math.max(-viewportWidth, Math.min(viewportWidth, start.ox + event.clientX - start.x)),
        y: Math.max(-window.innerHeight, Math.min(window.innerHeight, start.oy + event.clientY - start.y)),
      },
    }));
  };
  const onHugUp = () => {
    cancelStageLongPress();
    const start = hugDrag.current;
    hugDrag.current = null;
    if (!start) return;
    const offset = hugOffsets[start.side];
    if (Math.hypot(offset.x, offset.y) > 82) separate(pet);
    setHugOffsets({ role: { x: 0, y: 0 }, user: { x: 0, y: 0 } });
  };
  const onCgDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const pressX = event.clientX, pressY = event.clientY;
    cgDown.current = { x: pressX, y: pressY };
    cancelStageLongPress();
    stageLongPress.current = window.setTimeout(() => {
      stageLongPress.current = null;
      cgDown.current = null;
      openMenuAt("role", pressX, pressY);
    }, 520);
  };
  const onCgMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const start = cgDown.current;
    if (!start) return;
    if (Math.hypot(event.clientX - start.x, event.clientY - start.y) > 8) cancelStageLongPress();
  };
  const onCgUp = () => { cancelStageLongPress(); cgDown.current = null; };
  const onPetPointerDown = (who: "user" | "role", event: React.PointerEvent<HTMLButtonElement>) => {
    const partner = document.querySelector<HTMLElement>(who === "user" ? ".dual-pet-person.role" : ".dual-pet-person.user");
    const ownRect = event.currentTarget.getBoundingClientRect();
    const partnerRect = partner?.getBoundingClientRect();
    dragStart.current = { x: event.clientX, y: event.clientY, ownCenterX: ownRect.left + ownRect.width / 2, partnerCenterX: partnerRect ? partnerRect.left + partnerRect.width / 2 : ownRect.left + ownRect.width / 2 };
    nearNotified.current = false;
    movedDuringDrag.current = false; longPressed.current = false;
    setDragging(who); setPull(0); try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic/test pointer */ }
    if (longPressTimer.current !== null) window.clearTimeout(longPressTimer.current);
    longPressTimer.current = window.setTimeout(() => {
      longPressed.current = true;
      const rect = event.currentTarget.getBoundingClientRect();
      const x = Math.max(150, Math.min(window.innerWidth - 150, rect.left + rect.width / 2));
      const below = rect.top < 230;
      setMenuAnchor({ x, y: below ? rect.bottom + 10 : rect.top - 10, below });
      setMenu(who);
    }, 520);
  };
  const onPetPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragStart.current || !dragging || longPressed.current) return;
    const dx = event.clientX - dragStart.current.x;
    const dy = event.clientY - dragStart.current.y;
    if (Math.hypot(dx, dy) > 8) { movedDuringDrag.current = true; if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; } }
    setPull(dx);
    if (dragStart.current) {
      const predicted = dragStart.current.ownCenterX + dx;
      const near = Math.abs(predicted - dragStart.current.partnerCenterX) < 150;
      setNearPartner(near);
      if (near && pet.phase === "idle" && !nearNotified.current) {
        nearNotified.current = true;
        say("near");
      }
      if (!near) nearNotified.current = false;
    }
  };
  const onPetPointerUp = (who: "user" | "role", event: React.PointerEvent<HTMLButtonElement>) => {
    if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    const wasHolding = pet.phase === "holding" || pet.phase === "resisting";
    if (movedDuringDrag.current && !longPressed.current) {
      const selector = who === "user" ? ".dual-pet-person.role" : ".dual-pet-person.user";
      const partner = document.querySelector<HTMLElement>(selector);
      const ownRect = event.currentTarget.getBoundingClientRect(); const partnerRect = partner?.getBoundingClientRect();
      const touching = Boolean(partnerRect && Math.abs((ownRect.left + ownRect.width / 2) - (partnerRect.left + partnerRect.width / 2)) < 92);
      if (touching && canHoldHands) {
        if (!wasHolding) { logEvent("hand"); bumpMood(2); say("hold"); }
        setPetOffsets({ user: 0, role: 0 });
        setSeparatedAt(0);
        setNearPartner(false); nearNotified.current = false;
        const fresh = !wasHolding;
        commit(derive(pet, { phase: "holding", action: "hand", lastInteractionAt: Date.now(), showApology: false, apologyUntil: 0, ...(fresh ? { roleMood: "shy" as Mood, roleMoodUntil: Date.now() + HOLD_REACTION_MS, userMood: "shy" as Mood, userMoodUntil: Date.now() + HOLD_REACTION_MS } : {}) }));
      } else {
        const idleLeft = who === "user" ? viewportWidth - 106 : 10;
        const contactLeft = who === "user"
          ? (anchorUser ? viewportWidth - 106 + petOffsets.user : viewportWidth / 2 + gap / 2)
          : (anchorUser ? roleAnchorLeft : viewportWidth / 2 - (PET_SPRITE + gap / 2));
        if (wasHolding && settings.followWhileHolding) {
          // Following: the pair keeps its shape and moves together, still holding hands.
          setPetOffsets(current => ({
            user: Math.max(-(viewportWidth - 106), Math.min(PET_SPRITE - 106, current.user + pull)),
            role: Math.max(-10, Math.min(viewportWidth - PET_SPRITE - 10, current.role + pull)),
          }));
          commit(derive(pet, { phase: "holding", action: "hand", lastInteractionAt: Date.now(), showApology: false, apologyUntil: 0 }));
          setSeparatedAt(0);
        } else {
          const rawOffset = wasHolding ? contactLeft + pull - idleLeft : petOffsets[who] + pull;
          // A released pet always stays fully on screen; the character is never left cut off at an edge.
          const nextOffset = Math.max(-idleLeft, Math.min(viewportWidth - PET_SPRITE - idleLeft, rawOffset));
          setPetOffsets(current => ({ ...current, [who]: nextOffset }));
          if (wasHolding) separate(pet);
          else if (dragStart.current) {
            setNearPartner(Math.abs(dragStart.current.ownCenterX + pull - dragStart.current.partnerCenterX) < 150);
          }
        }
      }
    } else { setNearPartner(false); nearNotified.current = false; }
    dragStart.current = null; setDragging(null); setPull(0);
  };
  const onPetPointerCancel = () => {
    if (longPressTimer.current !== null) { window.clearTimeout(longPressTimer.current); longPressTimer.current = null; }
    dragStart.current = null; setDragging(null); setPull(0); longPressed.current = false; setNearPartner(false); nearNotified.current = false;
  };
  const roleLeft = inContact
    ? (anchorUser ? `${roleAnchorLeft}px` : `calc(50% - ${PET_SPRITE + gap / 2}px)`)
    : "10px";
  const userLeft = inContact && !anchorUser ? `calc(50% + ${gap / 2}px)` : "calc(100% - 106px)";
  const customAction = ["approach", "interaction", "argument"].includes(pet.phase) ? pet.action : null;
  const customActionCg = customAction === "kiss" || customAction === "hug" || customAction === "bonk" ? customCgs[customAction] || "" : "";
  const kissStage = kissing && !customActionCg;
  const hugStage = hugging && !customActionCg;
  const separated = separatedAt > 0;
  const showHeartLink = !customActionCg && !kissStage && !hugStage && (separated || pet.phase === "holding" || pet.phase === "resisting");
  const interactionTop = settings.interactionPosition === "top";
  // Hand positions in root coordinates, from the same layout the pets use.
  const jelly = jellyInput.current;
  const handY = ROOT_HEIGHT - PET_SPRITE + fit.handY * PET_SPRITE;
  jelly.visible = showHeartLink;
  jelly.broken = separated;
  jelly.width = viewportWidth;
  // With follow on, the partner slides with the finger too, so the pair keeps
  // its shape during the drag instead of only moving on release.
  const followShift = (who: "user" | "role") => (
    settings.followWhileHolding && pet.phase === "holding" && dragging !== null && dragging !== who ? pull : 0
  );
  const roleBaseX = anchorUser
    ? roleAnchorLeft
    : (inContact ? viewportWidth / 2 - PET_SPRITE - gap / 2 : 10) + petOffsets.role;
  const userBaseX = inContact && !anchorUser
    ? viewportWidth / 2 + gap / 2
    : viewportWidth - 106 + petOffsets.user;
  jelly.ax = roleBaseX + (dragging === "role" ? pull : 0) + followShift("role") + (handPose ? fit.roleShift : 0) + fit.roleHandX * PET_SPRITE;
  jelly.ay = handY;
  jelly.bx = userBaseX + (dragging === "user" ? pull : 0) + followShift("user") + (handPose ? fit.userShift : 0) + fit.userHandX * PET_SPRITE;
  jelly.by = handY;
  // The bubble belongs to the root, not to the 96px-wide pet button: it sizes to
  // its own text, follows the role, and is kept inside the screen.
  const roleCenterX = roleBaseX + (dragging === "role" ? pull : 0) + followShift("role") + PET_SPRITE / 2;
  const stageAnchorStyle = anchorUser ? { left: `${idleUserActualLeft + PET_SPRITE / 2}px` } : undefined;
  const bubbleLeft = Math.max(4, Math.min(viewportWidth - bubbleWidth - 4, roleCenterX - bubbleWidth / 2));
  const tapPet = (who: "user" | "role", event: React.MouseEvent<HTMLButtonElement>) => {
    if (movedDuringDrag.current) { movedDuringDrag.current = false; return; }
    if (longPressed.current) { longPressed.current = false; return; }
    if (who === "user") return;
    const touchedHead = event.clientY < event.currentTarget.getBoundingClientRect().top + PET_SPRITE * 0.68;
    logEvent("tap", say(TAP_CATEGORY[roleShown]));
    commit({ ...pet, roleMood: touchedHead ? "shy" : "happy", roleMoodUntil: Date.now() + TAP_MS, lastInteractionAt: Date.now() });
    bumpMood(1);
  };
  const onRecallDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    try { event.currentTarget.setPointerCapture(event.pointerId); } catch { /* synthetic/test pointer */ }
    const root = event.currentTarget.parentElement;
    const rect = root?.getBoundingClientRect();
    const originX = rect?.left ?? 12;
    const originY = rect?.top ?? Math.max(0, window.innerHeight - ROOT_HEIGHT - 74);
    orbDragStart.current = { x: event.clientX, y: event.clientY, originX, originY };
    setOrbPosition({ x: originX, y: originY });
    recallTimer.current = window.setTimeout(() => setCollapsed(false), 650);
  };
  const onRecallMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const start = orbDragStart.current;
    if (!start) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (Math.abs(dx) + Math.abs(dy) > 6 && recallTimer.current !== null) {
      window.clearTimeout(recallTimer.current);
      recallTimer.current = null;
    }
    setOrbPosition({
      x: Math.max(0, Math.min(window.innerWidth - 48, start.originX + dx)),
      y: Math.max(0, Math.min(window.innerHeight - 48, start.originY + dy)),
    });
  };
  const onRecallEnd = () => { if (recallTimer.current !== null) { window.clearTimeout(recallTimer.current); recallTimer.current = null; } orbDragStart.current = null; };
  const sharedProps = (who: "user" | "role") => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => onPetPointerDown(who, event),
    onPointerMove: onPetPointerMove,
    onPointerUp: (event: React.PointerEvent<HTMLButtonElement>) => onPetPointerUp(who, event),
    onPointerCancel: onPetPointerCancel,
  });
  if (!settings.enabled || nativeOverlayActive) return null;
  if (collapsed) return <div className="dual-pet-root collapsed-orb-root" style={orbPosition ? { left: orbPosition.x, top: orbPosition.y, bottom: "auto" } : undefined}><button className="dual-pet-recall-orb" aria-label="拖动悬浮球；长按召回桌宠" onPointerDown={onRecallDown} onPointerMove={onRecallMove} onPointerUp={onRecallEnd} onPointerCancel={onRecallEnd}><span>♡</span></button></div>;
  return (
    <div className={`dual-pet-root ${inContact && interactionTop ? "interaction-top" : "interaction-bottom"} ${separated ? "separated" : ""}`} style={{ opacity: settings.opacity, transform: `scale(${settings.scale})` } as React.CSSProperties}>
      <PetJellyLink input={jellyInput} />
      {apologyOpen && <div className="dual-pet-apology"><span>TA 想和你和好</span><button onClick={acceptMakeup}>接受和好</button><button onClick={declineMakeup}>再等等</button></div>}
      {customActionCg ? <div className="dual-pet-custom-cg" style={stageAnchorStyle} onPointerDown={onCgDown} onPointerMove={onCgMove} onPointerUp={onCgUp} onPointerCancel={onCgUp}><img src={customActionCg} alt="" draggable={false}/></div> : null}
      {kissStage ? <div className="dual-pet-kiss-stage" style={stageAnchorStyle}>
        <img className="dual-pet-kiss-layer" src={kissSprites.role} alt="" style={{ translate: `${kissOffsets.role.x}px ${kissOffsets.role.y}px` }}/>
        <img className="dual-pet-kiss-layer" src={kissSprites.user} alt="" style={{ translate: `${kissOffsets.user.x}px ${kissOffsets.user.y}px` }}/>
        {peck?.active ? <div className="dual-pet-peck-hearts" aria-hidden="true">{Array.from({ length: 4 }).map((_, index) => <span key={index} style={{ animationDelay: `${index * 0.12}s` }}>♥</span>)}</div> : null}
        <button className="dual-pet-kiss-hit left" aria-label="拖动角色小人" onPointerDown={event => onKissDown("role", event)} onPointerMove={onKissMove} onPointerUp={onKissUp} onPointerCancel={onKissUp}/>
        <button className="dual-pet-kiss-hit right" aria-label="拖动用户小人" onPointerDown={event => onKissDown("user", event)} onPointerMove={onKissMove} onPointerUp={onKissUp} onPointerCancel={onKissUp}/>
      </div> : null}
      {hugStage ? <div className="dual-pet-hug-stage" style={stageAnchorStyle}>
        {hugLayers.map((layer, index) => <img key={`${layer.side}-${index}`} className="dual-pet-hug-layer" src={layer.image} alt="" draggable={false} style={{ translate: `${hugOffsets[layer.side].x}px ${hugOffsets[layer.side].y}px` }}/>)}
        {peck?.active ? <div className="dual-pet-peck-hearts" aria-hidden="true">{Array.from({ length: 4 }).map((_, index) => <span key={index} style={{ animationDelay: `${index * 0.12}s` }}>♥</span>)}</div> : null}
        <button className="dual-pet-hug-hit left" aria-label="拖动角色小人" onPointerDown={event => onHugDown("role", event)} onPointerMove={onHugMove} onPointerUp={onHugUp} onPointerCancel={onHugUp}/>
        <button className="dual-pet-hug-hit right" aria-label="拖动用户小人" onPointerDown={event => onHugDown("user", event)} onPointerMove={onHugMove} onPointerUp={onHugUp} onPointerCancel={onHugUp}/>
      </div> : null}
      {!customActionCg && !kissStage && !hugStage && <button {...sharedProps("user")} className={`dual-pet-person user ${userShown} ${pet.phase} ${pet.action ?? ""}`} style={{ left: userLeft, right: "auto", translate: `${petOffsets.user + (dragging === "user" ? pull : 0)}px 0` }} onClick={event => tapPet("user", event)} aria-label="我的小人">
        <div className="dual-pet-layers" style={{ translate: `${handPose ? fit.userShift : 0}px 0` }}>
          {(avatarData.userHairBack || hairBackSrc("a", settings.userParts.hair)) ? <img className="dual-pet-layer dual-pet-hair-back-part" src={avatarData.userHairBack || hairBackSrc("a", settings.userParts.hair)!} alt="" draggable={false}/> : null}
            <img className="dual-pet-layer dual-pet-clothing-part" src={avatarData.userClothing || partSrc("a", "clothing", settings.userParts.clothing)!} alt="" draggable={false}/>
            <img className="dual-pet-layer dual-pet-hair-part dual-pet-head-part" src={avatarData.userHair || partSrc("a", "hair", settings.userParts.hair)!} alt="" draggable={false}/>
            <img className="dual-pet-layer dual-pet-features-part dual-pet-head-part" src={avatarData.userExpression || avatarData.userFeatures || partSrc("a", "features", settings.userParts.features)!} alt="" draggable={false}/>
            {(avatarData.userAccessory || partSrc("a", "accessory", settings.userParts.accessory)) ? <img className="dual-pet-layer dual-pet-accessory-part dual-pet-head-part" src={avatarData.userAccessory || partSrc("a", "accessory", settings.userParts.accessory)!} alt="" draggable={false}/> : null}
          <img className="dual-pet-hammer" src={avatarData.userHammer || "/dual-pet/props/hammer.png"} alt="" draggable={false} style={{ left: `${fit.userHandLeft}px`, top: "77px" }}/>
        </div>
      </button>}
      {!customActionCg && !kissStage && !hugStage && <button {...sharedProps("role")} className={`dual-pet-person role ${roleShown} ${pet.phase} ${pet.action ?? ""} ${nearPartner && pet.phase === "idle" ? "near" : ""}`} style={{ left: roleLeft, right: "auto", translate: `${(anchorUser ? 0 : petOffsets.role) + (dragging === "role" ? pull : 0)}px 0` }} onClick={event => tapPet("role", event)} aria-label="角色小人">
        <div className="dual-pet-layers" style={{ translate: `${handPose ? fit.roleShift : 0}px 0` }}>
          {(avatarData.roleHairBack || hairBackSrc("a", roleLook.parts.hair)) ? <img className="dual-pet-layer dual-pet-hair-back-part" src={avatarData.roleHairBack || hairBackSrc("a", roleLook.parts.hair)!} alt="" draggable={false}/> : null}
            <img className="dual-pet-layer dual-pet-clothing-part" src={avatarData.roleClothing || partSrc("a", "clothing", roleLook.parts.clothing)!} alt="" draggable={false}/>
            <img className="dual-pet-layer dual-pet-hair-part dual-pet-head-part" src={avatarData.roleHair || partSrc("a", "hair", roleLook.parts.hair)!} alt="" draggable={false}/>
            <img className="dual-pet-layer dual-pet-features-part dual-pet-head-part" src={avatarData.roleExpression || avatarData.roleFeatures || partSrc("a", "features", roleLook.parts.features)!} alt="" draggable={false}/>
            {(avatarData.roleAccessory || partSrc("a", "accessory", roleLook.parts.accessory)) ? <img className="dual-pet-layer dual-pet-accessory-part dual-pet-head-part" src={avatarData.roleAccessory || partSrc("a", "accessory", roleLook.parts.accessory)!} alt="" draggable={false}/> : null}
        </div>
      </button>}
      {roleBubble && <div ref={bubbleRef} className={apologyOpen ? "dual-pet-speech-bubble raised" : "dual-pet-speech-bubble"} style={{ left: bubbleLeft, "--tail-x": `${Math.max(12, Math.min(bubbleWidth - 12, roleCenterX - bubbleLeft))}px` } as React.CSSProperties}>{roleBubble}<i /></div>}
      {menu && <>
        <button className="dual-pet-menu-backdrop" aria-label="关闭菜单" onClick={() => setMenu(null)} />
        <div className={`dual-pet-menu-sheet ${menu}`} style={{ left: menuAnchor.x, top: menuAnchor.y, bottom: "auto", transform: menuAnchor.below ? "translate(-50%, 0)" : "translate(-50%, -100%)" }} onPointerDown={event => event.stopPropagation()}>
          <div className="dual-pet-menu-title">{menu === "role" ? "角色动作" : "我的表情"}<button type="button" aria-label="关闭菜单" onClick={()=>setMenu(null)} style={{position:"absolute",right:10,top:5,border:0,background:"transparent",fontSize:20,lineHeight:1,color:"#9b8499",padding:4}}>×</button></div>
          <div className="dual-pet-menu-grid">
            {menu === "role"
              ? ACTIONS.map(({ id: actionId, label, icon: Icon }) => {
                const disabled = actionId === "hand" && !canHoldHands;
                return <button key={actionId} className="dual-pet-menu-item" disabled={disabled} title={disabled ? "服装 10 的手在腰前，无法与对方相切" : undefined} onClick={() => runAction(actionId)}><Icon size={17}/><span>{disabled ? "牵手不可用" : label}</span></button>;
              })
              : MOODS.map(moodId => <button key={moodId} className="dual-pet-menu-item" onClick={() => applyUserBase(moodId)}><Smile size={16}/><span>{moodText[moodId]}</span></button>)}
            {menu === "role" && <button className="dual-pet-menu-item" onClick={() => { setMenu(null); saveDualPetSettings({ ...loadDualPetSettings(), followWhileHolding: !settings.followWhileHolding }); }}><span className="dual-pet-menu-emoji">🔗</span><span>{settings.followWhileHolding ? "跟随：开" : "跟随：关"}</span></button>}
            {menu === "role" && settings.collapseActionEnabled && <button className="dual-pet-menu-item" onClick={() => { setMenu(null); setCollapsed(true); }}><span className="dual-pet-menu-emoji">♡</span><span>收起桌宠</span></button>}
          </div>
        </div>
      </>}
      {separated && <div className="dual-pet-action-label sad">不要分开嘛…</div>}
      {!separated && pet.phase === "argument" && <div className="dual-pet-action-label">被锤得眼冒金星…</div>}
      {!separated && pet.phase === "apology" && !apologyOpen && <div className="dual-pet-action-label">低着头，不敢说话</div>}
      {!separated && pet.phase === "interaction" && <div className="dual-pet-action-label">{pet.action === "kiss" ? "啵啵！" : pet.action === "hug" ? "抱紧紧" : pet.action === "makeup" ? "疯狂求和…" : "互动中"}</div>}
      {!separated && pet.phase === "holding" && <div className="dual-pet-pull-zone"><span>♡</span><small>{Math.abs(pull) > 8 ? "再用力一点…" : "牵着手，不想放开"}</small></div>}
      <span className="dual-pet-sparkle"><Sparkles size={12}/></span>
    </div>
  );
}

/** The open private chat, or none while a group chat / the desktop is showing. */
function activePrivateSessionId(): string | null {
  const activeId = getActiveChatSessionId();
  if (!activeId) return null;
  const session = findChatSessionById(activeId);
  return session && !session.isGroup ? activeId : null;
}
