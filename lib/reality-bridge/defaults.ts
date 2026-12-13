import type { BridgeProcessMode } from "./types";

const OFFLINE_REPLY_PRESETS: Record<string, string[]> = {
  "电量偏低": [
    "电量已经不多啦，先找机会充会儿电，别等手机突然关机。",
    "我看到电量快见底了，充电线在旁边的话先接上吧。",
    "先提醒你一声：手机电量有点危险，记得补点电。",
  ],
  "长时间使用": [
    "你已经盯着屏幕好一会儿啦，起来活动一下眼睛吧。",
    "休息几分钟嘛，别把眼睛和自己都累着了。",
    "我不是催你，只是想提醒你稍微歇一歇。",
  ],
  "应用用太久": [
    "这个应用今天陪你太久啦，换换脑子、活动一下吧。",
    "先歇一会儿怎么样？眼睛和肩膀都需要喘口气。",
    "我看到你今天已经用很久了，别忘了给自己留点休息时间。",
  ],
};

/** Prewritten lines used when a rule runs natively while the WebView/cloud is unavailable. */
export function defaultOfflineReplies(matchType: string): string[] {
  return OFFLINE_REPLY_PRESETS[matchType] ?? [
    "我注意到一件事，想跟你说一声：{signal}",
    "欸，刚刚发生了这个情况：{signal}",
    "先提醒你一下哦：{signal}",
  ];
}

/** Signal names the character may use when creating a rule. Keep in sync with the
 *  producers in perception/engine.ts and the native receivers. */
export const REALITY_BRIDGE_SIGNALS = [
  "电量偏低",
  "电量变化",
  "充电开始",
  "充电结束",
  "连接到 WiFi",
  "网络切换到移动网络",
  "网络断开",
  "收到通知",
  "屏幕点亮",
  "屏幕熄灭",
  "解锁手机",
  "回到手机",
  "长时间使用",
  "应用用太久",
  "到达新位置",
  "深夜还醒着",
  "今天第一次打开",
  "很久没聊天",
  "久坐不动",
  "睡醒了",
] as const;

export type RealityBridgeActionKind = "chat" | "notify" | "lockApp";

export function describeBridgeProcess(mode: BridgeProcessMode | undefined): string {
  if (mode === "ai") return "AI 加工";
  if (mode === "template") return "模板加工";
  return "原文";
}
