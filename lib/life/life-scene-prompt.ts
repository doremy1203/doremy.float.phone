import { getActorClock, resolveActorLifeNow } from "./life-runtime";
import type { LifeSceneState, VirtualLifeState } from "./life-types";
import { canSeeLifeSceneMessage } from "./life-scene-visibility";

export function buildLifeScenePromptContext(state: VirtualLifeState, scene: LifeSceneState, viewerId?: string, throughMessageId?: string): string {
  const location = state.locations.find(item => item.id === scene.locationId);
  // 住宅 ID 是日程/邀约工具真正需要的参数（工具只按 ID 查找，不按名字猜），
  // 所以保留完整住宅映射，但压成一行，避免每轮重复铺开十几行地点档案。
  const homeLocations = state.locations.filter(item => item.id === "home" || item.id.startsWith("home-"));
  const allSceneMessages = state.sceneMessages.filter(message =>
    message.sceneId === scene.id
    && (!viewerId || canSeeLifeSceneMessage(message, scene, viewerId))
  );
  const throughIndex = throughMessageId ? allSceneMessages.findIndex(message => message.id === throughMessageId) : -1;
  const prefix = throughIndex >= 0 ? allSceneMessages.slice(0, throughIndex + 1) : allSceneMessages;
  const prefixMessageIds = new Set(prefix.map(message => message.id));
  const repliesByTurn = new Map<string, typeof allSceneMessages>();
  for (const reply of prefix) {
    if (!reply.replyToMessageId) continue;
    const replies = repliesByTurn.get(reply.replyToMessageId) ?? [];
    replies.push(reply);
    repliesByTurn.set(reply.replyToMessageId, replies);
  }
  const sceneMessages: typeof allSceneMessages = [];
  const includedMessageIds = new Set<string>();
  for (const message of prefix) {
    if ((message.replyToMessageId && prefixMessageIds.has(message.replyToMessageId)) || includedMessageIds.has(message.id)) continue;
    sceneMessages.push(message);
    includedMessageIds.add(message.id);
    if (message.role === "player") {
      for (const reply of (repliesByTurn.get(message.id) ?? []).slice().sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        if (includedMessageIds.has(reply.id)) continue;
        sceneMessages.push(reply);
        includedMessageIds.add(reply.id);
      }
    }
  }
  const characterMessages = sceneMessages.filter(message => message.role === "character" && (!viewerId || message.speakerId === viewerId));
  const lastCharacterAt = characterMessages[characterMessages.length - 1]?.createdAt;
  const lastCharacterTurn = lastCharacterAt ? characterMessages.filter(message => message.createdAt === lastCharacterAt) : [];
  const lastCharacterTurnHasDialogue = lastCharacterTurn.some(message => Boolean(message.dialogue?.trim()));
  const lastCharacterTurnHasAction = lastCharacterTurn.some(message => Boolean(message.action?.trim()));
  const lastCharacterTurnActionOnly = lastCharacterTurnHasAction && !lastCharacterTurnHasDialogue;
  const viewerNow = viewerId ? resolveActorLifeNow(getActorClock(state, "character", viewerId)) : null;
  const viewerNowMs = viewerNow?.getTime() ?? Date.now();
  const descriptionText = scene.currentDescription?.trim() || "";
  const descriptionUpdatedMs = scene.currentDescriptionUpdatedAt ? Date.parse(scene.currentDescriptionUpdatedAt) : Number.NaN;
  const descriptionUpdatedLabel = Number.isFinite(descriptionUpdatedMs)
    ? new Date(descriptionUpdatedMs).toLocaleString("zh-CN", { hour12: false })
    : "";
  const descriptionAgeMs = Number.isFinite(descriptionUpdatedMs) ? Math.max(0, viewerNowMs - descriptionUpdatedMs) : Number.NaN;
  const descriptionAgeLabel = Number.isFinite(descriptionAgeMs)
    ? descriptionAgeMs < 60_000
      ? "刚刚"
      : descriptionAgeMs < 3_600_000
        ? `${Math.max(1, Math.round(descriptionAgeMs / 60_000))} 分钟前`
        : descriptionAgeMs < 86_400_000
          ? `${Math.max(1, Math.round(descriptionAgeMs / 3_600_000))} 小时前`
          : `${Math.max(1, Math.round(descriptionAgeMs / 86_400_000))} 天前`
    : "";
  const descriptionLine = descriptionText
    ? [
        descriptionUpdatedLabel
          ? `【当前现场描述（更新于 ${descriptionUpdatedLabel}${descriptionAgeLabel ? `，约${descriptionAgeLabel}` : ""}；由本场景原始行动与对白整理，用于保持连续性，不得覆盖原始记录）】`
          : "【当前现场描述（更新时间未知，可能是较早的整理结果；由本场景原始行动与对白整理，用于保持连续性，不得覆盖原始记录）】",
        descriptionText,
        descriptionUpdatedLabel
          ? `注意：这是 ${descriptionUpdatedLabel} 整理出的现场快照，不是实时状态；如果距离现在已经过去一段时间，不要把它当作此刻正在发生的事，请以当前时间、最近互动和参与者当前活动为准。`
          : "注意：这份描述缺少更新时间，可能是较早的旧快照；不要把它当作此刻正在发生的事，请以当前时间、最近互动和参与者当前活动为准。",
      ].join("\n")
    : "";
  const upcomingSchedule = viewerId ? state.schedules
    .filter(slot => slot.ownerType === "character" && slot.ownerId === viewerId && new Date(slot.endAt).getTime() >= viewerNowMs - 60 * 60_000)
    .sort((a, b) => a.startAt.localeCompare(b.startAt))
    .slice(0, 5) : [];
  const recentInvitations = viewerId ? state.invitations
    .filter(invitation => invitation.characterId === viewerId)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 3)
    .reverse() : [];
  const lines = [
    "【当前生活场景状态】",
    `场景：${scene.locationName}（locationId=${scene.locationId}）`,
    "【住宅地点库（用于准确安排串门、聚餐和留宿）】",
    `住宅ID：${homeLocations.map(home => `${home.id}=${home.name}${(home.residents ?? []).length ? `（同住：${(home.residents ?? []).join("、")}）` : ""}`).join("；")}`,
    "地点规则：home 是玩家家；home-角色ID 是对应角色的家；若地点库中的 residents 指向某角色，则该角色住在该住宅。去其他角色家做客、吃饭或留宿时，必须使用对方住宅对应的 locationId；不得把其他人的家改写成自己的家。没有匹配的住宅 ID 时，不要猜测或默认玩家家。",
    location?.description ? `地点固定描写：${location.description}` : "",
    descriptionLine,
    location?.atmosphere ? `地点氛围：${location.atmosphere}` : "",
    location?.layout ? `固定空间布局：${location.layout}` : "",
    location?.props?.length ? `场景中可持续使用的道具：${location.props.join("、")}` : "",
    viewerId && location?.characterHabits?.[viewerId] ? `该角色在此地点的个人习惯：${location.characterHabits[viewerId]}` : "",
    ...scene.participants.filter(participant => participant.ownerType === "character" && location?.characterHabits?.[participant.ownerId]).map(participant => `角色 ${participant.ownerId} 在此地点的习惯：${location!.characterHabits![participant.ownerId]}`),
    "地点描写、空间布局和道具是持续场景的固定环境事实；角色可以基于这些细节行动，除非用户明确修改，不要随意重置或凭空替换。",
    "参与者当前活动：",
    ...scene.participants.map(participant => {
      const actor = participant.ownerType === "character"
        ? state.actorStates.find(item => item.ownerType === "character" && item.ownerId === participant.ownerId)
        : undefined;
      const awakeUntil = actor?.sceneAwakeUntil ? Date.parse(actor.sceneAwakeUntil) : Number.NaN;
      const awakeForScene = participant.ownerType === "character"
        && Number.isFinite(awakeUntil)
        && awakeUntil > Date.now()
        && /睡眠|睡觉|睡着|入睡|午休/.test(participant.activity || "");
      return `- ${participant.ownerType} ${participant.ownerId}：${awakeForScene ? "已被现场互动叫醒，暂时保持清醒（原睡眠日程未改写）" : (participant.activity || "当前活动未知")}；对玩家的认知：${participant.awarenessByActorId.player || "尚未判定"}`;
    }),
    viewerId ? "【角色自己的近期行程与承诺（仅用于内部决策，不要主动把整张行程表念给玩家）】" : "",
    viewerNow ? `角色当前虚拟时间：${viewerNow.toLocaleString("zh-CN")}` : "",
    ...upcomingSchedule.map(slot => `- ${new Date(slot.startAt).toLocaleString("zh-CN")}–${new Date(slot.endAt).toLocaleTimeString("zh-CN",{hour:"2-digit",minute:"2-digit",hour12:false})}：${slot.title}；地点：${slot.plannedLocationName || "未确定"}；来源：${slot.source}${slot.source === "manual" ? "（玩家手动安排，优先尊重）" : slot.source === "character-tool" ? "（角色主动调整）" : ""}`),
    ...recentInvitations.map(invitation => `- 既有邀约：${invitation.status}；${invitation.proposedBy === "player" ? "玩家发起" : "角色发起"}；${invitation.activity}；${new Date(invitation.proposedAt).toLocaleString("zh-CN")}；地点：${invitation.locationName || "未确定"}；理由：${invitation.reason || "无"}；回应：${invitation.responseReason || "无"}`),
    lastCharacterTurnActionOnly ? "【上一轮格式】上一轮只有动作、没有对白；本轮必须至少一句对白。" : "",
    "注意：计划地点不能替代实际地点；只允许角色使用自己已观察到或有合理渠道得知的信息。场景历史用于保持连续性，不代表所有参与者都知道每件事。",
    "角色可以结合近期互动和关系阶段判断是否要主动发起生活工具。调整行程前先核对这份自己的当前日程、已确认邀约和手动安排；只有本轮互动确实改变计划且符合角色意愿时才调用日程调整工具，不能为了迎合玩家或展示功能而调用。玩家邀请不等于必须接受；角色应给出符合性格、关系与实际时间冲突的真实决定。",
  ];
  return lines.filter(Boolean).join("\n");
}
