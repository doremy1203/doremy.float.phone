"use client";

import { loadCharacters } from "../character-storage";
import { loadChatContacts, loadChatSessions } from "../chat-storage";
import { loadDeviceActionConfig, TOGGLEABLE_ACTIONS } from "../device-action";
import { isShellEnvironment } from "../shell-detect";
import { defaultOfflineReplies } from "./defaults";
import {
  clearNativeBridgeSynced,
  loadBridgeRules,
  markNativeBridgeSynced,
} from "./storage";
import type { BridgeRule } from "./types";

type AndroidRealityBridge = {
  configureNativeRealityBridge?: (json: string) => boolean;
};

/**
 * Builds the rule snapshot the Android shell can execute without the WebView.
 * Kept in one place so the Reality Bridge page and the character's
 * rule-creation tools always send the same shape.
 */
export function buildNativeRealityBridgePayload(rules: BridgeRule[]) {
  const deviceActionConfig = loadDeviceActionConfig();
  const chatSessions = loadChatSessions();
  const chatContacts = loadChatContacts();
  const characters = loadCharacters();
  const nativeRules = rules.map(rule => {
    const chosenAction = rule.actions.deviceAction;
    const chosenTool = rule.actions.tool;
    const isNativeAppLock = chosenTool?.name === "startAppLock" || chosenTool?.name === "锁应用";
    const nativeAppLockApps = Array.isArray(chosenTool?.args?.apps) ? chosenTool.args.apps : [];
    const nativeAppLockSingle = chosenTool?.args?.app;
    // 角色可能用 apps 数组锁多个应用，也可能只填 app；原生桥接两种都接。
    const nativeAppLockFilters = [...new Set(
      [...nativeAppLockApps, nativeAppLockSingle]
        .flatMap(value => String(value ?? "").split(/[,，、]/))
        .map(value => value.trim())
        .filter(Boolean),
    )].slice(0, 10);
    const firstNativeAppLockApp = nativeAppLockFilters[0] ?? "";
    const nativeBackgroundActions = ["torch", "volume", "brightness", "dnd", "media"];
    const canSyncNativeAction = !!chosenAction
      && nativeBackgroundActions.includes(chosenAction.action)
      && deviceActionConfig.enabled === true
      && deviceActionConfig.actions[chosenAction.action as keyof typeof deviceActionConfig.actions] === true;
    return {
      id: rule.id,
      name: rule.name,
      matchType: rule.matchType,
      ...(rule.schedule ? { schedule: rule.schedule } : {}),
      payloadFilter: rule.payloadFilter || "",
      enabled: rule.enabled === true,
      cooldownMinutes: rule.cooldownMinutes || 0,
      delayMinutes: rule.delayMinutes || 0,
      process: {
        mode: rule.process?.mode || "raw",
        template: rule.process?.mode === "template" ? rule.process?.template || "" : "",
      },
      requiresCloudAI: rule.process?.mode === "ai" || rule.actions.chat?.requestReply === true,
      offlineReplies: (rule.offlineReplies === undefined ? defaultOfflineReplies(rule.matchType) : rule.offlineReplies)
        .filter(line => line.trim()).slice(0, 80),
      notificationEnabled: !!rule.actions.chat || !!rule.actions.notify,
      characterId: rule.actions.chat?.characterId || "",
      chatRole: rule.actions.chat?.role || "",
      historyRole: rule.actions.chat?.historyRole || "",
      sessionId: (() => {
        const characterId = rule.actions.chat?.characterId || "";
        const contactIds = new Set(chatContacts.filter(contact => contact.characterId === characterId).map(contact => contact.id));
        return chatSessions.find(session => session.characterId === characterId || session.contactId === characterId || contactIds.has(session.contactId))?.id || "";
      })(),
      characterName: characters.find(character => character.id === rule.actions.chat?.characterId)?.name || "",
      ...(canSyncNativeAction ? { deviceAction: { action: chosenAction!.action, args: chosenAction!.args ?? {} } } : {}),
      ...(isNativeAppLock ? {
        deviceAction: {
          action: "appLock",
          args: {
            appFilter: String(
              firstNativeAppLockApp || rule.payloadFilter || "",
            ).replace("{payload}", "").trim(),
            // 新字段：原生侧会把这些应用全部解析出来一起锁；appFilter 保留给旧壳。
            appFilters: nativeAppLockFilters,
            durationMinutes: Number(chosenTool?.args?.durationMinutes ?? 30),
            characterId: String(chosenTool?.characterId || rule.actions.chat?.characterId || ""),
            characterName: characters.find(character => character.id === (chosenTool?.characterId || rule.actions.chat?.characterId))?.name || "角色",
            sessionId: (() => {
              const characterId = String(chosenTool?.characterId || rule.actions.chat?.characterId || "");
              const contactIds = new Set(chatContacts.filter(contact => contact.characterId === characterId).map(contact => contact.id));
              return chatSessions.find(session => session.characterId === characterId || session.contactId === characterId || contactIds.has(session.contactId))?.id || "";
            })(),
            style: chosenTool?.args?.style && typeof chosenTool.args.style === "object" ? chosenTool.args.style : {},
          },
        },
      } : {}),
    };
  });
  const watchesAmbientLight = rules.some(rule =>
    rule.enabled === true && !rule.schedule && rule.matchType === "环境光线"
    && rule.actions.deviceAction?.action === "torch"
    && String(rule.actions.deviceAction.args?.on).toLowerCase() === "true"
    && deviceActionConfig.enabled === true && deviceActionConfig.actions.torch === true
  );
  return {
    enabled: nativeRules.some(rule => rule.enabled),
    deviceActionsEnabled: deviceActionConfig.enabled === true,
    allowedDeviceActions: [
      ...TOGGLEABLE_ACTIONS.filter(action => deviceActionConfig.actions[action] === true),
      ...(nativeRules.some(rule => rule.deviceAction?.action === "appLock") ? ["appLock"] : []),
    ],
    watchAmbientLight: watchesAmbientLight,
    rules: nativeRules,
  };
}

/** Pushes the current rules to the Android shell and records whether it accepted
 *  them. Returns false when not in the shell or the shell rejected the snapshot. */
export function syncNativeRealityBridgeRules(rules: BridgeRule[] = loadBridgeRules()): boolean {
  if (typeof window === "undefined" || !isShellEnvironment()) return false;
  const shell = (window as Window & { AndroidShell?: AndroidRealityBridge }).AndroidShell;
  if (!shell?.configureNativeRealityBridge) return false;
  try {
    const synced = shell.configureNativeRealityBridge(JSON.stringify(buildNativeRealityBridgePayload(rules)));
    if (synced) markNativeBridgeSynced();
    else clearNativeBridgeSynced();
    return synced;
  } catch {
    clearNativeBridgeSynced();
    return false;
  }
}
