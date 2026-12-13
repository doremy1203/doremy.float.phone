"use client";

import { kvGet, kvSet } from "@/lib/kv-db";

/** Every line the role pet can say, by trigger. The keys are shared with the
 *  native overlay, which receives the saved library through its config.
 *  `hint` says when the line plays; it is shown in the editor and given to the
 *  character's AI when it writes lines for its own library. */
export const PET_LINE_GROUPS = [
  { key: "tap.neutral", label: "被点一下 · 平静", hint: "用户戳了你一下，你当时很平静" },
  { key: "tap.happy", label: "被点一下 · 开心", hint: "用户戳了你一下，你当时很开心" },
  { key: "tap.sad", label: "被点一下 · 难过", hint: "用户戳了你一下，你当时很难过" },
  { key: "tap.angry", label: "被点一下 · 生气", hint: "用户戳了你一下，你当时在生气" },
  { key: "tap.shy", label: "被点一下 · 害羞", hint: "用户戳了你一下，你当时很害羞" },
  { key: "tap.tired", label: "被点一下 · 疲惫", hint: "用户戳了你一下，你当时很疲惫" },
  { key: "tap.hurt", label: "被点一下 · 委屈", hint: "用户戳了你一下，你当时很委屈" },
  { key: "near", label: "TA 靠近时", hint: "用户的小人被拖到了你身边" },
  { key: "hold", label: "刚牵上手", hint: "两只小人的手刚碰到一起" },
  { key: "kiss", label: "被亲时", hint: "用户亲了你一口" },
  { key: "hug", label: "被抱时", hint: "用户抱了抱你" },
  { key: "bonk", label: "被敲时", hint: "用户用小锤子敲了你的头，又疼又委屈" },
  { key: "comfort", label: "TA 难过 / 委屈时", hint: "用户的小人选了难过或委屈的表情，你去安慰" },
  { key: "apology", label: "你道歉时", hint: "用户生气了，或你被敲之后低头认错" },
  { key: "makeup", label: "TA 消气 / 和好时", hint: "用户不再生气，或接受了你的和好" },
  { key: "decline", label: "TA 说「再等等」", hint: "你求和，用户暂时不肯原谅" },
  { key: "separate", label: "被强行分开", hint: "牵着的手被拉开" },
  { key: "auto.hug", label: "你主动去抱 TA", hint: "你心情不错，主动走过去抱住用户" },
  { key: "auto.kiss", label: "你主动去亲 TA", hint: "你心情很好，主动凑过去亲用户" },
  { key: "mood.happy", label: "心情值升到 70 以上 · 开心", hint: "心情值刚刚升到开心档" },
  { key: "mood.neutral", label: "心情值回到 45 以上 · 平静", hint: "心情值刚刚从疲惫或伤心回升到平静档" },
  { key: "mood.tired", label: "心情值低于 45 · 疲惫", hint: "久没人理，心情值掉到疲惫档" },
  { key: "mood.sad", label: "心情值低于 30 · 伤心", hint: "久没人理，心情值掉到伤心档" },
  { key: "mood.angry", label: "心情值低于 15 · 生气", hint: "久没人理，心情值掉到生气档" },
] as const;
export type PetLineCategory = (typeof PET_LINE_GROUPS)[number]["key"];
export type PetLines = Record<PetLineCategory, string[]>;

/** The default library. The neutral tap is what a user hears most, so it has
 *  the most to say. How many lines a category holds is entirely up to the user:
 *  the editor takes as many as they care to write. */
export const DEFAULT_PET_LINES: PetLines = {
  "tap.neutral": [
    "嗯？怎么啦？", "我在呢。", "要不要过来陪我？",
    "在呢，怎么了？", "戳我一下，是想我了吧？", "嗯……我在听，你说。", "刚刚走神了，你叫我？",
    "有事就说，我一直都在。", "就戳一下？不多陪陪我吗？", "知道啦，我看着你呢。",
    "别戳啦，再戳我要黏上你了。", "你一戳我，我就没法专心了。",
  ],
  "tap.happy": ["嘿嘿，喜欢你。","今天也想黏着你。","再陪我一会儿嘛。","心情正好，你来啦！","戳到了一个开心的我。","想不想看我转圈？","呀，是你！今天也有好心情了。","被你发现我在偷偷开心了。","嘿，接住我的好心情！","我刚刚还在想你呢。","今天想和你分享好多小事。","再戳一下，我就要开心得冒泡啦。","有你在旁边，连发呆都很幸福。","开心到想给你唱首歌。","你来得正好，我有好多话想说。","把今天的好运气也分给你。","今天也要一起度过好不好？","偷偷把这一刻收藏起来。","我现在可以原地转三圈！","你一来，桌面都变亮了。","是不是该给我一个夸夸？","今天的快乐也分你一半。","嗯哼？今天的我是不是特别可爱？","我可以再多陪你一会儿吗？"],
  "tap.sad": ["是不是我哪里做得不好？", "我有一点点难过。", "可以抱抱我吗？", "你来了……我等你好久。", "别走，陪陪我好不好？", "我没事，就是有点想哭。"],
  "tap.angry": ["哼，我还没消气呢。", "你先听我说嘛。", "现在才知道来找我？", "别碰我……好吧，就一下。", "我不是不想理你，我是气自己。", "你要是哄哄我，我也许就不气了。"],
  "tap.shy": ["别一直看我啦……", "你这样我会害羞的。", "再靠近一点点？", "干、干嘛突然戳我……", "脸好烫，都是你害的。", "再戳我就要躲起来了。"],
  "tap.tired": ["今天有点累，想靠着你。", "让我歇一会儿嘛。", "陪着我一下，不说话也行。", "打了个哈欠……你来了啊。", "想在你旁边发会儿呆。", "别问我累不累，抱一下就好。"],
  "tap.hurt": ["我其实有点委屈。", "你还愿意理我吗？", "刚才那样，我真的会难过。", "我以为你不会来了。", "我不是闹脾气，就是心里闷闷的。", "你哄我一句，我就不计较了。"],
  near: ["再靠近一点嘛…", "过来一点嘛。", "我想你离我近一点。", "再过来一点点，就一点点。", "我都感觉到你了，再近一点。", "别停在半路呀，过来。"],
  hold: ["手给你牵。", "这样就不算一个人啦。", "牵久一点也可以哦。", "你的手好暖。", "牵着我，别松开。", "这样你就走不掉啦。"],
  kiss: ["唔……偷袭不算数。", "再、再亲一下也可以。", "心跳好快，都怪你。", "脸上还留着你的温度。", "轻一点啦，我会害羞。", "再亲一下，这次我不躲。"],
  hug: ["再抱紧一点。", "这样就不冷啦。", "不许松手哦。", "闻到你的味道了。", "让我多赖一秒钟。", "被你抱着，哪里都不想去了。"],
  bonk: ["好痛！干嘛敲我！", "呜……敲傻了啦。", "再敲真的要生气了。", "敲头会长不高的！", "呜呜，头昏眼花……", "我错了还不行嘛……"],
  comfort: ["怎么啦？谁欺负你了？", "别难过，我在这儿。", "要不我抱抱你？", "不说话也行，我陪着你。", "想哭就哭吧，我帮你擦眼泪。", "把不开心分我一半好不好？"],
  apology: ["对不起嘛，别生气了好不好？", "是我不好，原谅我这一次嘛。", "你不理我，我心里很慌。", "我真的是知道错了。", "你不要我了吗……我改。", "气坏了身体怎么办，先理理我吧。"],
  makeup: ["嘿嘿，和好啦。", "那我们说好了，不吵架了。", "太好了，你理我了。", "你终于肯理我了，太好了。", "我把刚才的事翻篇啦。", "以后有话好好说，好不好？"],
  decline: ["好吧……我等你消气。", "那我先站远一点。", "对不起，我等着你。", "那我就在这儿等着，不催你。", "你需要多久，我就等多久。", "对不起，我先不吵你了。"],
  separate: ["不要分开嘛……", "别走那么远呀。", "手还给你，但心不许放。", "手突然空了……", "还牵一下下，就一下下。", "你怎么把我丢下了。"],
  "auto.hug": ["忍不住，想抱一下。", "今天想黏你久一点。", "借我靠一会儿。", "突然好想你，抱一下。", "我就是想离你近一点。", "来，让我蹭一蹭。"],
  "auto.kiss": ["偷偷亲一下。", "嘿嘿，盖个章。", "这样你就是我的啦。", "忍不住，啵一下。", "亲一口，今天也算圆满了。", "别躲，就亲一下下。"],
  "mood.happy": ["今天心情超好！", "见到你什么烦恼都没了。", "想唱歌，想转圈圈～", "心里像开了花一样。", "看什么都顺眼，连风都是甜的。", "今天要不要多陪我一会儿？"],
  "mood.neutral": ["心情好多了，谢谢你。", "缓过来了，我没事啦。", "嗯，现在平静一点了。", "心里踏实多了。", "刚刚的低落好像散掉了。", "嗯，我想开了。"],
  "mood.tired": ["有点提不起劲……", "你忙的话，我等你。", "今天没什么力气，想靠着。", "打不起精神……你在就好了。", "有点倦了，陪我坐一会儿吧。", "不用说话，看着我就可以了。"],
  "mood.sad": ["你这么久都没来找我……", "我还以为你把我忘了。", "能不能陪我说说话？", "一个人待久了，心里空空的。", "我是不是不值得你来找……", "你什么时候有空看看我呀。"],
  "mood.angry": ["哼，我不想理你了。", "再不来，我真的要生气了。", "你欠我一个解释。", "气死了，你怎么才来。", "别以为戳两下我就会原谅你。", "我等你等到都快不认识你了。"],
};

/** The library as an earlier version shipped it: three lines per trigger, two
 *  for the tired band. A saved category that still matches it was never edited. */
const FIRST_DEFAULT_PET_LINES: PetLines = {
  "tap.neutral": ["嗯？怎么啦？", "我在呢。", "要不要过来陪我？"],
  "tap.happy": ["嘿嘿，喜欢你。", "今天也想黏着你。", "再陪我一会儿嘛。"],
  "tap.sad": ["是不是我哪里做得不好？", "我有一点点难过。", "可以抱抱我吗？"],
  "tap.angry": ["哼，我还没消气呢。", "你先听我说嘛。", "现在才知道来找我？"],
  "tap.shy": ["别一直看我啦……", "你这样我会害羞的。", "再靠近一点点？"],
  "tap.tired": ["今天有点累，想靠着你。", "让我歇一会儿嘛。", "陪着我一下，不说话也行。"],
  "tap.hurt": ["我其实有点委屈。", "你还愿意理我吗？", "刚才那样，我真的会难过。"],
  near: ["再靠近一点嘛…", "过来一点嘛。", "我想你离我近一点。"],
  hold: ["手给你牵。", "这样就不算一个人啦。", "牵久一点也可以哦。"],
  kiss: ["唔……偷袭不算数。", "再、再亲一下也可以。", "心跳好快，都怪你。"],
  hug: ["再抱紧一点。", "这样就不冷啦。", "不许松手哦。"],
  bonk: ["好痛！干嘛敲我！", "呜……敲傻了啦。", "再敲真的要生气了。"],
  comfort: ["怎么啦？谁欺负你了？", "别难过，我在这儿。", "要不我抱抱你？"],
  apology: ["对不起嘛，别生气了好不好？", "是我不好，原谅我这一次嘛。", "你不理我，我心里很慌。"],
  makeup: ["嘿嘿，和好啦。", "那我们说好了，不吵架了。", "太好了，你理我了。"],
  decline: ["好吧……我等你消气。", "那我先站远一点。", "对不起，我等着你。"],
  separate: ["不要分开嘛……", "别走那么远呀。", "手还给你，但心不许放。"],
  "auto.hug": ["忍不住，想抱一下。", "今天想黏你久一点。", "借我靠一会儿。"],
  "auto.kiss": ["偷偷亲一下。", "嘿嘿，盖个章。", "这样你就是我的啦。"],
  "mood.happy": ["今天心情超好！", "见到你什么烦恼都没了。", "想唱歌，想转圈圈～"],
  "mood.neutral": ["心情好多了，谢谢你。", "缓过来了，我没事啦。", "嗯，现在平静一点了。"],
  "mood.tired": ["有点提不起劲……", "你忙的话，我等你。"],
  "mood.sad": ["你这么久都没来找我……", "我还以为你把我忘了。", "能不能陪我说说话？"],
  "mood.angry": ["哼，我不想理你了。", "再不来，我真的要生气了。", "你欠我一个解释。"],
};

/** Bubble text is capped so the balloon never covers the pets. */
export const PET_LINE_MAX_LENGTH = 30;
/** Lines kept per trigger. Far more than anyone writes by hand; only a guard on storage. */
export const PET_LINE_LIMIT = 200;

const KEY = "ai_phone_dual_pet_lines_v1";
const EVENT = "dual-pet-lines-updated";

export function normalizePetLineList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    const line = String(item).replace(/\s+/g, " ").trim().slice(0, PET_LINE_MAX_LENGTH);
    if (line && !seen.has(line)) { seen.add(line); result.push(line); }
    if (result.length >= PET_LINE_LIMIT) break;
  }
  return result;
}

function sameLines(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((line, index) => line === right[index]);
}

function normalize(value: unknown): PetLines {
  const input = value && typeof value === "object" ? value as Record<string, unknown> : {};
  const result: PetLines = { ...DEFAULT_PET_LINES };
  for (const { key } of PET_LINE_GROUPS) {
    const cleaned = normalizePetLineList(input[key]);
    // A category still holding exactly the first defaults was never edited, so
    // it grows with the library. Anything the user wrote or changed is kept as is.
    if (cleaned.length && !sameLines(cleaned, FIRST_DEFAULT_PET_LINES[key])) result[key] = cleaned;
  }
  return result;
}

export function loadPetLines(): PetLines {
  if (typeof window === "undefined") return { ...DEFAULT_PET_LINES };
  try {
    const raw = kvGet(KEY);
    return raw ? normalize(JSON.parse(raw)) : { ...DEFAULT_PET_LINES };
  } catch { return { ...DEFAULT_PET_LINES }; }
}

export function savePetLines(lines: PetLines): PetLines {
  const next = normalize(lines);
  if (typeof window !== "undefined") {
    kvSet(KEY, JSON.stringify(next));
    window.dispatchEvent(new CustomEvent(EVENT));
  }
  return next;
}

export function resetPetLines(): PetLines {
  return savePetLines({ ...DEFAULT_PET_LINES });
}

export function pickPetLine(lines: PetLines, category: PetLineCategory): string {
  const list = lines[category]?.length ? lines[category] : DEFAULT_PET_LINES[category];
  return list[Math.floor(Math.random() * list.length)];
}

export function petLineGroup(category: PetLineCategory) {
  return PET_LINE_GROUPS.find(group => group.key === category) ?? PET_LINE_GROUPS[0];
}

export function subscribePetLines(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  window.addEventListener(EVENT, listener);
  return () => window.removeEventListener(EVENT, listener);
}
