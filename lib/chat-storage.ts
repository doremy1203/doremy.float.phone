// lib/chat-storage.ts

import {
    chatDb,
    initChatDb,
    dbPutMessage, dbDeleteMessage, dbDeleteMessagesBySession, dbDeleteMessagesByIds,
    dbPutMessages, dbPutSessions, dbPutContacts, dbDeleteSession,
    dbReplaceContacts, dbReplaceSessions, dbBulkPutMessages,
} from "./chat-db";
import { resolveUserIdentity } from "./settings-storage";
import { loadCharacters, saveCharacters } from "./character-storage";
import { kvGet, kvSet, registerKvMigration } from "./kv-db";
import { noteAutoBackupActivity } from "./auto-backup";
import { emitChatPluginEvent, runChatPluginTransformSync } from "./chat-plugin-hooks";
import { extractPetBubble, parseAIResponse } from "./rich-message-parser";
import { extractTextToolDirectiveText } from "./text-tool-protocol";
import { findUserAvatarChangeIntent, inferAvatarDecisionFromReply } from "./chat-avatar-intent";
import { appendLifeTimelineEntry, loadVirtualLifeState, saveVirtualLifeState } from "./life/life-storage";
import { getActorClock, resolveActorLifeNow } from "./life/life-runtime";
import { resolveCharacterIdReference, resolveSessionCharacterIdentity } from "./character-id-contract";
import { migrateLegacyCharacterIdentityData } from "./character-id-migration";
import { recordLifeDiagnostic } from "./life/life-diagnostics";
import { recordPerformanceMetric } from "./performance-diagnostics";

export const DEFAULT_VISION_IMAGE_PROMPT_LIMIT = 1;
export const MAX_VISION_IMAGE_PROMPT_LIMIT = 20;
export const CHAT_INITIAL_VISIBLE_MESSAGE_COUNT = 50;
export const CHAT_LOAD_MORE_MESSAGE_COUNT = 30;

export function normalizeVisionImagePromptLimit(value: unknown): number {
    if (value === undefined || value === null || value === "") return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    const parsed = typeof value === "number" ? value : Number(value);
    if (!Number.isFinite(parsed)) return DEFAULT_VISION_IMAGE_PROMPT_LIMIT;
    return Math.max(0, Math.min(MAX_VISION_IMAGE_PROMPT_LIMIT, Math.floor(parsed)));
}

export type ChatContact = {
    id: string; // unique contact id
    characterId: string; // links to global character in character-storage.ts
    nickname?: string;
    addedAt: string; // ISO date
};

export type ChatSession = {
    id: string;
    /** Canonical Character.id for private chats; contactId remains the legacy relationship/session reference. */
    characterId?: string;
    contactId: string;
    lastMessageId?: string;
    lastMessagePreview?: string;
    unreadCount: number;
    updatedAt: string; // ISO date
    isPinned: boolean;
    backgroundImage?: string; // Add support for custom background
    /** 仅当前私聊里展示的用户头像；不修改用户身份、主页或其他会话 */
    userAvatarOverride?: string;
    /** 用户更换当前会话头像后是否通知角色。未设置时默认开启 */
    notifyCharacterOnUserAvatarChange?: boolean;
    /** 角色给用户设置的私聊备注；会显示在“查手机”的真实私聊列表中。 */
    characterRemarkForUser?: string;
    /** 角色给用户备注的最后更新时间。 */
    characterRemarkForUserUpdatedAt?: string;
    /** 用户修改“给TA备注”后是否立即通知角色并触发回应；默认关闭。 */
    notifyCharacterOnAliasChange?: boolean;
    autoReplied?: boolean; // Whether the initial greeting auto-reply has been triggered
    alias?: string;
    videoBackground?: string;
    voiceBackground?: string;
    isBlacklisted?: boolean;
    customCSS?: string;
    isMuted?: boolean;
    bilingualTranslationEnabled?: boolean;
    collapseBilingualTranslation?: boolean;
    /** 丢弃角色输出的无效表情包（名称不在角色表情包与内置表情中时直接滤除该消息） */
    discardInvalidStickers?: boolean;
    bilingualTranslationPrompt?: string;
    offlineBilingualTranslationPrompt?: string;
    nativeExpandedToolSourceIds?: string[];
    visionImagePromptLimit?: number;
    /** false 表示当前私聊明确覆盖全局最近图片数量；旧会话默认跟随已设置的全局值 */
    visionImagePromptLimitUsesGlobal?: boolean;
    /** 流式生成（线上）：开启后该会话的线上 AI 回复边生成边显示（默认关，保持原整段请求行为） */
    streamOnline?: boolean;
    /** 流式生成（线下）：开启后该会话的线下 AI 回复边生成边显示（默认关，保持原整段请求行为） */
    streamOffline?: boolean;
    /**
     * 线下摘要自动补提：模型没写 <summary> 时再发一次小请求让它补。默认开；
     * 关掉就只调一次 API，那一轮没摘要（不进短期记忆的事件流）。按次计费的接口想省一半调用时关它。
     */
    offlineSummaryRetry?: boolean;
    /** @deprecated 旧版线下历史注入方式；新会话改用下面两个双拼条数字段。 */
    offlineHistoryMode?: "raw" | "summary";
    /** @deprecated 旧版线下历史总轮数上限；新会话改用下面两个双拼条数字段。 */
    offlineHistoryLimit?: number;
    /** 线下历史最近多少轮传完整原文（0 = 不传原文，未设置默认 2 轮）。 */
    offlineRawHistoryCount?: number;
    /** 原文轮次之前再注入多少轮摘要（0 = 不传更早摘要，未设置默认 8 轮）。 */
    offlineSummaryHistoryCount?: number;
    /**
     * 角色专属提示音（私聊聊天信息里设置）。按种类覆盖全局聊天信息里的同名配置：
     * 会话里显式设置的字段优先，其余（音频来源、子开关等）继承全局；群聊暂无设置入口。
     */
    sounds?: ChatSoundsConfig;
    // Group chat fields
    isGroup?: boolean;
    groupName?: string;
    participantIds?: string[]; // characterId array
    groupVideoBackgrounds?: Record<string, string>; // characterId|"self" → image ID
    // Group admin fields ("self" = the user)
    groupOwnerId?: string; // "self" | characterId; legacy groups default to "self", spectator groups to first member
    groupAdminIds?: string[]; // characterId | "self"
    groupMutes?: Record<string, string>; // (characterId | "self") → mute expiry ISO
    allowAdminActionsOnUser?: boolean; // characters may kick/mute the user (default off)
    isSpectator?: boolean; // 围观群：用户不在群内，只能生成/线下
};

export type ChatChannel =
    | "chat"
    | "group_chat"
    | "offline"
    | "call"
    | "call_end"
    | "story"
    | "watch_together"
    | "photo_wall"
    | "custom_app"
    | "weixin"
    | "reality_bridge"
    | "life_scene";

export type ChatMessageStatus = "sending" | "sent" | "read" | "failed" | "rejected";
export type ChatMessageRole = "user" | "assistant" | "system" | "tool";

export type StateValue = { name: string; value: number };
export type NativeToolCallRecord = { id: string; name: string; args: Record<string, unknown>; thoughtSignature?: string };
export type NativeToolResultRecord = { toolCallId: string; name: string; content: string };

export type ChatMessage = {
    id: string;
    sessionId: string;
    role: ChatMessageRole;
    content: string;
    status: ChatMessageStatus;
    createdAt: string; // ISO date
    order?: number; // Stable per-session display order
    responseBatchId?: string; // Assistant raw-response batch id
    rawResponseText?: string; // Assistant raw response before parsing/splitting
    responseRoundId?: string; // Group-chat whole-round id shared across all bubbles in one assistant turn
    toolExecutionId?: string; // Links visible tool attachments to their persisted tool result
    editableResponseText?: string; // Processed text shown in the reply editor
    isRetracted?: boolean;
    mediaType?: "image" | "audio" | "video"
        | "red_packet" | "transfer" | "location"
        | "poke" | "sticker" | "quote" | "dice"
        | "voice_call" | "video_call"
        | "meeting_invite"
        | "accept_red_packet" | "decline_red_packet" | "accept_transfer" | "decline_transfer"
        | "payment_request" | "accept_payment_request" | "decline_payment_request"
        | "music" | "music_share" | "music_notify" | "music_not_found"
        | "xiaohongshu_note_share"
        | "gift"
        | "contact_card"
        | "family_card"
        | "app_card"
        | "tool_notice"
        | "tool_call"
        | "tool_result"
        | "memory_write_request"
        | "reading_discuss"
        | "system_instruction"
        | "group_admin_notice"
        | "media_file"
        | `plugin:${string}`; // 聊天插件自定义消息类型（由注册该 kind 的插件渲染气泡）
    /**
     * 消息来源。call = 通话屏产生的消息（通话中的对话轮、用户从通话界面发的）。
     *
     * 用途：通话折叠需要区分「通话产生的」与「聊天室发的」——前者收进折叠条，
     * 后者留在时间流里正常显示。此前没有这个区分，折叠按时间区间无差别全收，
     * 于是通话期间在聊天室发的消息、卡片也被一起折进去了（用户实报）。
     */
    origin?: "chat" | "reading_discuss" | "custom_app" | "custom_app_background" | "story_floating_phone" | "call";
    /**
     * 更细的来源标记：只用于提示词/记忆/UI 追溯，不参与通话折叠判定。
     * 旧消息没有该字段时按 origin/session 推断。
     */
    channel?: ChatChannel;
    mediaUrl?: string;
    mediaData?: {
        amount?: number;          // 红包/转账金额
        count?: number;           // 红包个数
        label?: string;           // 红包留言/转账备注/照片描述/位置名/表情名
        status?: "pending" | "opened" | "received" | "declined" | "paid" | "canceled";  // 红包/转账/代付状态
        quoteMessageId?: string;  // 引用消息 ID
        quotePreview?: string;    // 引用消息预览文本
        quoteRole?: ChatMessageRole; // 引用消息的 role
        stickerUrl?: string;      // 表情包图片路径
        diceFace?: number;        // 骰子点数（1-6），气泡翻滚后定格并与全屏动效一致
        pokeSender?: string;      // 拍一拍发起人名字
        pokeTarget?: string;      // 拍一拍目标名字
        contactCardName?: string; // 名片被推荐人名字（渲染时按推荐人同世界实时解析，未建档也可成卡）
        familyCardId?: string;
        familyCardLabel?: string;
        familyCardMonthlyLimit?: number;
        familyCardIssuerType?: "user" | "character";
        familyCardBeneficiaryType?: "user" | "character";
        familyCardIssuerName?: string;
        familyCardClaimStatus?: "pending" | "accepted" | "declined";
        senderName?: string;      // 转账发起人显示名（群聊）
        recipientId?: string;     // 转账收款人角色 ID
        recipientName?: string;   // 转账收款人显示名
        claimedBy?: string[];     // 群红包已领取人名列表
        claimedAmounts?: Record<string, number>; // 拼手气红包：每人领取金额
        walletTransactionId?: string; // 发送红包/转账时扣款流水
        walletRefundTransactionId?: string; // 被拒收/退回时退款流水
        walletDepositTransactionId?: string; // 领取红包/转账时入账流水
        characterLedgerTransactionId?: string; // 角色发起转账/红包时角色账本扣款流水
        shoppingGiftId?: string; // 购物订单中的可送礼物实例 ID
        giftOrderId?: string;    // 礼物来源订单 ID
        giftItemId?: string;     // 礼物来源商品 ID
        giftName?: string;       // 礼物商品名
        giftMerchantLabel?: string; // 礼物来源商家
        giftPriceLabel?: string; // 礼物商品价格
        giftPreviewIcon?: string;// 礼物展示图标
        giftTone?: "ivory" | "mist" | "blush" | "graphite";
        giftDeliveredAt?: string;// 到货时间
        giftSentAt?: string;     // 送出时间
        paymentRequestId?: string; // 代付请求 ID
        shoppingOrderId?: string;  // 代付关联购物订单 ID
        paymentRequestAmountLabel?: string; // 代付金额展示
        paymentRequestItemsText?: string;   // AI 输出的代付商品文本
        paymentRequestItems?: Array<{
            title: string;
            detail: string;
            priceLabel: string;
            quantityLabel: string;
        }>;
        paymentRequestSummary?: string;
        paymentRequesterId?: string;
        paymentRequesterName?: string;
        paymentPayerId?: string;
        paymentPayerName?: string;
        paymentRequestedAt?: string;
        paymentResolvedAt?: string;
        paymentWalletTransactionId?: string;
        blackMarketTheaterLocalId?: string;
        blackMarketTheaterTemplateId?: string;
        blackMarketTheaterTitle?: string;
        blackMarketTheaterCodeName?: string;
        blackMarketTheaterRarity?: string;
        blackMarketTheaterSynopsis?: string;
        blackMarketTheaterGlyph?: string;
        blackMarketTheaterStartedAt?: string;
        claimer?: string;         // 领取/接受动作的执行人名
        owner?: string;           // 领取/接受动作的目标人名（谁发的红包/转账）
        adminAction?: "transfer_owner" | "set_admin" | "unset_admin" | "kick" | "invite" | "mute" | "unmute"; // 群管理操作类型
        adminActorName?: string;  // 群管理操作执行人显示名
        adminTargetName?: string; // 群管理操作目标显示名
        adminMuteMinutes?: number;// 禁言时长（分钟）
        blacklistEvent?: "block" | "unblock"; // 仿真拉黑系统事件类型（私聊：用户拉黑/解除拉黑角色）
        blacklistCharacterName?: string; // 拉黑事件发生时的角色名（用于事件详情与上下文）
        blacklistUserName?: string;      // 拉黑事件发生时的用户名（用于事件详情与上下文）
        musicTitle?: string;      // 音乐标题
        musicArtist?: string;     // 音乐歌手
        xiaohongshuAuthor?: string;       // 小红书分享作者
        xiaohongshuTitle?: string;        // 小红书分享标题
        xiaohongshuBody?: string;         // 小红书分享正文
        xiaohongshuDescription?: string;  // 小红书分享图片/视频描述
        xiaohongshuNoteType?: "post" | "video";
        xiaohongshuTags?: string[];
        xiaohongshuImageAssetId?: string;
        xiaohongshuCoverIcon?: string;
        xiaohongshuTone?: string;
        callDuration?: string;    // 通话时长（如 05:23）
        /** 用户手动标记的「通话开头」(右键菜单)。老通话留痕丢失时用它圈定区间起点。 */
        callStartMarker?: boolean;
        /** 用户手动标记的「通话结尾」(右键菜单)。 */
        callEndMarker?: boolean;
        /**
         * 通话语音留档引用（media-store://…）。通话屏把角色这句的原音存进媒体库后写在
         * 这里，供「通话统计」直接复听原音，不必重新合成（音色/语气才和当时一致）。
         * 老消息没有这个字段。媒体库清理由 lib/call-audio-storage.ts 的保留策略负责。
         */
        callAudioRef?: string;
        voiceDuration?: number;   // 语音条时长（秒）
        synthesizedFromText?: string; // 语音条当前音频对应的合成文本
        memoryContent?: string;   // 记忆写入内容
        memoryReason?: string;    // 记忆写入原因
        memoryImportance?: number;// 记忆写入重要性
        memoryRequestStatus?: "pending" | "approved" | "ignored";
        memoryRequestId?: string;
        /** 角色发起的线下见面邀请。 */
        meetingInviteStatus?: "pending" | "accepted" | "declined";
        meetingInviteCharacterId?: string;
        meetingInviteCharacterName?: string;
        /** 角色本轮输出的邀请卡片原始字段，交给自定义 HTML 灵活渲染。 */
        meetingInviteRaw?: string;
        meetingInviteTitle?: string;
        meetingInviteDescription?: string;
        meetingInviteAcceptResponse?: string;
        meetingInviteDeclineResponse?: string;
        meetingInviteResolvedAt?: string;
        meetingInviteStorySessionId?: string;
        fileType?: "audio" | "image" | "video" | "file";
        fileName?: string;
        fileDuration?: number;
        /** 可读文档发送时抽取的文本，供角色读取和气泡内预览；二进制/不支持格式为空。 */
        fileText?: string;
        /** 抽取文本是否被截断（大文件只取前一段）。 */
        fileTextTruncated?: boolean;
        fileSize?: number;
        useReferenceImage?: boolean; // AI photo tag: whether to send the character reference image to the generator
        disableReferenceImage?: boolean; // Explicit per-image opt-out; missing means use identity references automatically
        imageRefs?: string[]; // 微信式合并发送的多图消息；旧数据可能含主图，新数据存主图之外的引用
        imageRefsExcludePrimary?: boolean; // true 表示 imageRefs 明确不含 mediaUrl，兼容重复选择同一图片
        imageCollection?: boolean; // true 时作为单条横向轮播集合消息展示
        imageIndex?: number; // 普通多图逐条发送时的原始选择顺序（从 1 开始）
        imageGroupId?: string;
        imageGroupIndex?: number;
        imageGroupCount?: number;
        imageGenerationMediaRef?: string;
        imageGenerationPrompt?: string;
        /** 图像提示要求多人同框时保留参与者 ID，供失败重试/重新生成继续使用身份参考。 */
        imageGenerationCharacterIds?: string[];
        imageGenerationUsedReference?: boolean;
        imageGenerationStatus?: "pending" | "failed" | "generated";
        imageGenerationError?: string;
        mediaCompressedAt?: string;
        mediaCleanedAt?: string;
        readingBookTitle?: string; // 阅读讨论所属书名，用于 prompt 短期记忆边界
        appId?: string;
        appName?: string;
        appCardTitle?: string;
        appCardBody?: string;
        appCardSummary?: string;
        appCardTone?: string;
        appCardLayout?: Record<string, unknown>;
        appDirectiveId?: string;
        appDirectiveLabel?: string;
        appDirectiveArgs?: string[];
        appDirectiveRaw?: string;
        appSceneId?: string;
        appSceneTag?: string;
        appTags?: string[];
        appHistoryText?: string;
        appHistoryRole?: ChatMessageRole;
        avatarRecommendationForCharacterId?: string;
        avatarRecommendationStatus?: "pending" | "accepted" | "declined";
        /** 内部系统事件只在聊天流里显示一条小横条，不展示完整系统指令卡片。 */
        compactSystemInstruction?: boolean;
        /** 该内部系统事件需要作为私聊短期事件进入统一记忆时间线。 */
        shortTermMemoryEvent?: boolean;
        /** 短期时间线事件的来源标识，用于区分匿名提问箱等独立事件。 */
        shortTermMemorySource?: "anonymous_qa" | string;
        /** 桌宠互动留痕：动作与合并后的次数；连着做同一个动作时并入同一条。 */
        petEvent?: { event: string; count: number };
    };
    isTyping?: boolean; // temporary flag for UI rendering
    statusPanel?: string; // AI display-only status content from [状态栏] tags
    statusRegionMode?: "custom"; // 该消息生成时会话处于自定义状态栏模式（缺省=原生渲染）
    innerMonologue?: string; // AI inner monologue content from [内心] tags
    /** 角色在同一条回复里给出的桌面短气泡（来自 [气泡] 标签）；只给桌宠显示，不渲染进聊天。 */
    petBubble?: string;
    reasoningText?: string; // 模型思维链（reasoning/CoT）内容，挂在回复批次的第一条气泡上
    stateValues?: StateValue[]; // parsed character state values from inner monologue
    // 本轮回复实际输出的状态值（未合并历史）。undefined = 旧数据（渲染时回退到 stateValues）；
    // [] = 本轮明确没输出（内心卡片不显示状态面板）。stateValues 仍存合并快照供状态链读取。
    freshStateValues?: StateValue[];
    followUpIndex?: number; // which follow-up round produced this message (1 = first follow-up)
    nativeToolCalls?: NativeToolCallRecord[]; // assistant native function/tool calls for prompt replay
    nativeToolResult?: NativeToolResultRecord; // tool result paired with an assistant native tool call
    nativeToolReasoning?: string; // provider reasoning content required by some tool APIs
    nativeToolOpenRouterReasoningDetails?: unknown[]; // OpenRouter provider-private reasoning state for tool replay
    cloudSync?: {
        source: "weixin-cloud";
        botId?: string;
        externalId?: string;
        direction?: "inbound" | "outbound" | "local";
        syncedAt?: string;
        /** 云端主动回复对应的本地触发消息，用于跨时钟因果排序。 */
        replyAfterLocalMessageId?: string;
    };
    // Group chat fields
    senderCharacterId?: string; // which character sent this assistant message in a group chat
    senderName?: string; // cached display name to avoid repeated lookups
};

export type MeetingInviteCardConfig = {
    mode: "native" | "custom";
    /** 是否每轮注入邀请见面提示词；默认 false（仅检测到相关话题时注入）。 */
    enabled?: boolean;
    /** 是否每轮注入私聊备注提示词；默认 false（仅检测到相关话题时注入）。 */
    remarkEnabled?: boolean;
    /** 附加到私聊提示词中的邀请输出约定；固定控制标记仍由系统兜底。 */
    contract: string;
    /** 沙盒中运行的 HTML/CSS/JS；可用 window.STATUS_RAW / {{RAW}} 读取卡片数据。 */
    renderHtml: string;
    previewRaw: string;
};

export const DEFAULT_MEETING_INVITE_CONTRACT = [
    "当你确实希望与用户线下见面时，才输出一张邀请卡片；不要机械邀请，不要频繁邀请，每轮最多一次。",
    "卡片内容必须结合当前语境与人设填写，按下面格式逐行输出：",
    "邀请人=<你的名字>",
    "标题=<你给用户的邀请标题>",
    "说明=<本次见面的具体说明>",
    "同意反应=<用户同意后你会说的话>",
    "拒绝反应=<用户拒绝后你会说的话>",
].join("\n");

export const DEFAULT_MEETING_INVITE_PREVIEW = "邀请人=江来汛\n标题=江来汛给你递来了一张心动邀请函💌\n说明=就在楼下车里，暖气打好了，想抱抱你、亲亲你，顺便带你吃宵夜\n同意反应=算你有良心！赶紧套好外套下楼，副驾驶已经给你留好了，抱不到五分钟谁也别想走！\n拒绝反应=宝宝你耍我呢……小狗真要在车里冻死了，你真忍心看我一个人在这受冻啊？\n状态=pending";

export const DEFAULT_MEETING_INVITE_RENDER = `<style>
*{box-sizing:border-box}body{margin:0;background:transparent;color:#47382d;font:13px/1.5 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif}.card{padding:16px;border-radius:16px;background:linear-gradient(145deg,#fffaf2,#fff);border:1px solid rgba(160,120,76,.18);box-shadow:0 8px 24px rgba(82,58,34,.10)}.eyebrow{font-size:10px;letter-spacing:.16em;opacity:.56;margin-bottom:8px}.title{display:block;font-size:15px;line-height:1.45}.desc{margin:7px 0 14px;font-size:12px;opacity:.65}.actions{display:grid;grid-template-columns:1fr 1fr;gap:8px}.actions button{border-radius:10px;padding:9px 8px;font:inherit}.decline{border:1px solid rgba(71,56,45,.16);background:rgba(255,255,255,.72);color:inherit}.accept{border:0;background:#4b4038;color:#fff}.result{font-size:12px;opacity:.72}
</style>
<section class="card"><div class="eyebrow">OFFLINE INVITATION</div><strong id="title" class="title"></strong><p id="desc" class="desc"></p><div id="actions" class="actions"><button class="decline" data-meeting-action="decline">不同意（不要见面）</button><button class="accept" data-meeting-action="accept">同意</button></div><div id="result" class="result" hidden></div></section>
<script>
const data={};for(const line of (window.STATUS_RAW||'').split(/\\n+/)){const i=line.indexOf('=');if(i>0)data[line.slice(0,i).trim()]=line.slice(i+1).trim()}
document.getElementById('title').textContent=data['标题']||((data['邀请人']||'他')+'想邀请你见面，是否同意？');document.getElementById('desc').textContent=data['说明']||'';const status=data['状态']||'pending';if(status!=='pending'){document.getElementById('actions').hidden=true;const result=document.getElementById('result');result.hidden=false;result.textContent=status==='accepted'?(data['同意反应']||'已同意，正在进入见面剧情'):(data['拒绝反应']||'已选择不见面')}
</script>`;

export function resolveMeetingInviteCardConfig(settings?: ChatAppSettings): MeetingInviteCardConfig {
    const raw = settings?.meetingInviteCard;
    return {
        mode: raw?.mode === "custom" ? "custom" : "native",
        // enabled / remarkEnabled 默认 false：不每轮注入，仅检测到相关话题时才注入
        enabled: raw?.enabled === true ? true : false,
        remarkEnabled: raw?.remarkEnabled === true ? true : false,
        contract: typeof raw?.contract === "string" ? raw.contract : DEFAULT_MEETING_INVITE_CONTRACT,
        renderHtml: typeof raw?.renderHtml === "string" ? raw.renderHtml : DEFAULT_MEETING_INVITE_RENDER,
        previewRaw: typeof raw?.previewRaw === "string" ? raw.previewRaw : DEFAULT_MEETING_INVITE_PREVIEW,
    };
}

export type ChatAppSettings = {
    globalAppBackground?: string; // base64 or URL
    /** 私聊内“我的头像”默认值；单独会话头像优先 */
    globalChatUserAvatar?: string;
    /** 私聊背景默认值；单独会话背景优先 */
    globalChatBackgroundImage?: string;
    /** 聊天室 CSS 默认值；单独会话 CSS 优先，主页外观 CSS 优先级最低 */
    globalChatCustomCSS?: string;
    /** 全局私聊的邀请见面卡片输出契约与沙盒渲染。 */
    meetingInviteCard?: MeetingInviteCardConfig;
    /** 私聊默认传入的最近图片数量；单独会话设置优先 */
    globalVisionImagePromptLimit?: number;
    timeAware?: boolean; // When true, inject timestamps into prompt so AI knows message timing (default: true)
    promptViewerEnabled?: boolean; // When true, show the floating prompt viewer entry
    quickActionEnabled?: boolean; // When true, show the floating quick action entry
    browserNotificationsEnabled?: boolean; // When true, send browser Notification API alerts when page is hidden
    enterToSendEnabled?: boolean; // When true, Enter sends chat input and Shift+Enter inserts a newline
    callVibrationEnabled?: boolean; // 语音/视频来电等待接听时循环振动（默认开；iOS 网页不支持振动则无效果）
    maxToolRounds?: number; // 单条消息的工具循环轮数上限（默认 5；每轮=一次模型请求，轮内调用条数不限）
    /** 全局聊天提示音配置（新消息/发送消息/来电/致电/挂断），在“全局聊天信息”里设置 */
    globalChatSounds?: ChatSoundsConfig;
    floatingDockEnabled?: boolean; // 悬浮球贴边半隐藏收拢模式（默认关）
};

// ── 聊天提示音配置 ────────────────────────────────────────────────

export type ChatSoundKind = "newMessage" | "sendMessage" | "incomingCall" | "outgoingCall" | "hangup";

export type ChatSoundConfig = {
    /** 是否开启该提示音 */
    enabled?: boolean;
    /** 音频来源："file"=用户上传的音频文件（IndexedDB 资产 id）；"url"=音频 URL */
    sourceType?: "file" | "url";
    /** sourceType="file" 时为资产 id；sourceType="url" 时为音频地址 */
    value?: string;
    /** （仅新消息音效）开启后当前正打开该聊天时，角色新消息不播放音效 */
    muteActiveChat?: boolean;
    /** （仅新消息音效）开启后同一角色连续多条消息只播一次音效 */
    notifyOncePerBurst?: boolean;
};

export type ChatSoundsConfig = {
    newMessage?: ChatSoundConfig;
    sendMessage?: ChatSoundConfig;
    incomingCall?: ChatSoundConfig;
    outgoingCall?: ChatSoundConfig;
    hangup?: ChatSoundConfig;
};

/**
 * 提示音配置解析：私聊角色专属（单独会话 sounds）＞ 全局聊天信息（globalChatSounds）。
 * 会话里显式设置的字段（开关 / 音频来源 / 子开关）覆盖全局，其余字段继承全局；
 * “专属开启但没配音频”时沿用全局音频，“专属关闭”则该角色不播这个音。
 */
export function resolveChatSoundConfig(
    kind: ChatSoundKind,
    session: Pick<ChatSession, "sounds"> | null | undefined,
): ChatSoundConfig {
    const merged: ChatSoundConfig = { ...(loadChatAppSettings().globalChatSounds?.[kind] ?? {}) };
    const own = session?.sounds?.[kind];
    if (own) {
        // 只覆盖会话里显式设置的字段；undefined（如“清除音频”后的残留键）不参与覆盖
        for (const [key, value] of Object.entries(own)) {
            if (value !== undefined) (merged as Record<string, unknown>)[key] = value;
        }
    }
    return merged;
}

/** 按 id 从会话缓存取会话（提示音等同步读取路径用；找不到时返回 null）。 */
export function findChatSessionById(sessionId: string): ChatSession | null {
    return loadChatSessions().find(s => s.id === sessionId) ?? null;
}

/** 单条消息工具循环轮数上限（默认 5，夹在 1–20 之间） */
export function getMaxToolRounds(): number {
    const raw = loadChatAppSettings().maxToolRounds;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return 5;
    return Math.max(1, Math.min(20, Math.round(raw)));
}

/** 视觉上下文数量：单独会话 > 全局聊天信息 > 内置默认值，私聊与群聊通用。 */
export function resolveVisionImagePromptLimit(session: Pick<ChatSession, "visionImagePromptLimit" | "visionImagePromptLimitUsesGlobal" | "isGroup"> | null | undefined): number {
    const globalValue = loadChatAppSettings().globalVisionImagePromptLimit;
    if (session?.visionImagePromptLimitUsesGlobal === false) {
        return normalizeVisionImagePromptLimit(session.visionImagePromptLimit);
    }
    return normalizeVisionImagePromptLimit(globalValue ?? session?.visionImagePromptLimit);
}

/** 聊天内用户头像：单独会话 > 全局聊天信息 > 用户资料头像，私聊与群聊通用。 */
export function resolveChatUserAvatar(
    session: Pick<ChatSession, "userAvatarOverride" | "isGroup"> | null | undefined,
    identityAvatar?: string | null,
): string {
    return session?.userAvatarOverride || loadChatAppSettings().globalChatUserAvatar || identityAvatar || "";
}

/** 聊天背景：单独会话 > 全局聊天信息，私聊与群聊通用。 */
export function resolveChatBackgroundImage(session: Pick<ChatSession, "backgroundImage" | "isGroup"> | null | undefined): string {
    if (session?.backgroundImage) return session.backgroundImage;
    return loadChatAppSettings().globalChatBackgroundImage || "";
}

/** 会话是否开启线上流式生成（默认关；按会话独立控制，单聊/群聊都生效） */
export function isSessionStreamingEnabled(session: Pick<ChatSession, "streamOnline" | "streamOffline"> | null | undefined, online: boolean): boolean {
    if (!session) return false;
    return online ? session.streamOnline === true : session.streamOffline === true;
}

export const CHAT_APP_SETTINGS_UPDATED_EVENT = "chat-app-settings-updated";
export const CHAT_MESSAGE_PUSHED_EVENT = "chat-message-pushed";
export const CHAT_MESSAGES_DELETED_EVENT = "chat-messages-deleted";
export const CHAT_REQUEST_REPLY_EVENT = "chat-request-reply";
/** 长按编辑整批回复后重建消息：携带新消息与编辑后的原文，供云同步回写。 */
export const CHAT_RESPONSE_BATCH_REPLACED_EVENT = "chat-response-batch-replaced";

let _activeChatSessionId: string | null = null;

/** 告诉共享消息层当前真正显示在前台的聊天室，供未读计数统一判断。 */
export function setActiveChatSessionId(sessionId: string | null): void {
    _activeChatSessionId = sessionId;
}

/** 当前显示在前台的聊天室 id（没有打开任何聊天室时为 null）。 */
export function getActiveChatSessionId(): string | null {
    return _activeChatSessionId;
}

export function markChatSessionRead(sessionId: string): void {
    const session = _sessionsCache.find(item => item.id === sessionId);
    if (!session || session.unreadCount === 0) return;
    session.unreadCount = 0;
    dbPutSessions([session]);
    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("chat-messages-updated", { detail: { sessionId } }));
    }
}

const AVATAR_ACCEPT_RE = /[\[【]\s*接受头像推荐\s*[\]】]/;
const AVATAR_DECLINE_RE = /[\[【]\s*拒绝头像推荐\s*[\]】]/;

function resolvePendingAvatarRecommendation(message: ChatMessage): void {
    if (message.role !== "assistant" || !message.rawResponseText) return;

    const session = _sessionsCache.find(item => item.id === message.sessionId);
    if (!session || session.isGroup) return;
    const characterId = resolveSessionCharacterId(session);
    if (!characterId) return;
    const legacyRecommendation = [..._messagesCache].reverse().find(item =>
        item.sessionId === message.sessionId
        && item.role === "user"
        && item.mediaType === "image"
        && item.mediaData?.avatarRecommendationForCharacterId === resolveSessionCharacterId(session)
        && item.mediaData?.avatarRecommendationStatus === "pending"
        && Boolean(item.mediaUrl),
    );
    const recommendation = legacyRecommendation
        || findUserAvatarChangeIntent(_messagesCache, message.sessionId, characterId)?.image;
    if (!recommendation) return;

    const explicitAccepted = AVATAR_ACCEPT_RE.test(message.rawResponseText);
    const explicitDeclined = AVATAR_DECLINE_RE.test(message.rawResponseText);
    const inferredDecision = !explicitAccepted && !explicitDeclined
        ? inferAvatarDecisionFromReply(`${message.rawResponseText}\n${message.content}`)
        : null;
    const accepted = explicitAccepted || inferredDecision === "accepted";
    const declined = explicitDeclined || inferredDecision === "declined";
    if (!accepted && !declined) return;

    recommendation.mediaData = {
        ...recommendation.mediaData,
        avatarRecommendationForCharacterId: characterId,
        avatarRecommendationStatus: accepted ? "accepted" : "declined",
    };
    dbPutMessage(recommendation);

    if (accepted && recommendation.mediaUrl) {
        const characters = loadCharacters();
        const characterId = resolveSessionCharacterId(session);
        const index = characterId ? characters.findIndex(character => character.id === characterId) : -1;
        if (index >= 0) {
            characters[index] = {
                ...characters[index],
                avatar: recommendation.mediaUrl,
                updatedAt: new Date().toISOString(),
            };
            saveCharacters(characters);
        }
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("chat-avatar-recommendation-resolved", {
            detail: { sessionId: message.sessionId, accepted },
        }));
    }
}

// ── Media Preview Map ─────────────────────────
const MEDIA_PREVIEW_MAP: Record<string, string> = {
    image: "[图片]", audio: "[语音]", video: "[视频]",
    red_packet: "[红包]", transfer: "[转账]", location: "[位置]",
    poke: "[拍了拍你]", sticker: "[表情]", quote: "[引用]", dice: "[掷骰子]",
    gift: "[礼物]",
    contact_card: "[名片]",
    payment_request: "[代付请求]",
    music: "[音乐]",
    music_share: "[音乐分享]",
    xiaohongshu_note_share: "[小红书分享]",
    app_card: "[应用卡片]",
    tool_notice: "[执行动作]",
    system_instruction: "[系统指令]",
    media_file: "[文件]",
};

export function isReadingDiscussMessage(msg: Pick<ChatMessage, "origin" | "mediaType">): boolean {
    return msg.origin === "reading_discuss" || msg.mediaType === "reading_discuss";
}

export function isSystemInstructionMessage(msg: Pick<ChatMessage, "role" | "mediaType">): boolean {
    return msg.role === "system" && msg.mediaType === "system_instruction";
}

const HIDDEN_SYSTEM_INSTRUCTION_RE = /<hidden-system>([\s\S]*?)<\/hidden-system>/gi;

/** 系统事件在聊天界面中可见的小横条文案；隐藏标签中的提示词绝不渲染。 */
export function getSystemInstructionDisplayContent(content: string): string {
    return content.replace(HIDDEN_SYSTEM_INSTRUCTION_RE, "").replace(/\n{2,}/g, "\n").trim();
}

/** 取出供角色与短期记忆读取的详细内容；有隐藏标签时不重复带上外层展示文案。 */
export function getSystemInstructionPromptContent(content: string): string {
    const hidden: string[] = [];
    content.replace(HIDDEN_SYSTEM_INSTRUCTION_RE, (_full, body: string) => {
        const normalized = body.trim();
        if (normalized) hidden.push(normalized);
        return "";
    });
    return hidden.length > 0 ? hidden.join("\n") : content.trim();
}

export function getChatMessagePreview(msg: ChatMessage): string {
    if (isReadingDiscussMessage(msg)) return "";

    const userName = (() => { try { return resolveUserIdentity()?.name; } catch { return undefined; } })();
    const toYou = (text: string) => userName ? text.replace(new RegExp(userName, "g"), "你") : text;

    // Retracted: "你/对方撤回了一条消息"
    if (msg.isRetracted) return (msg.role === "user" ? "你" : "对方") + "撤回了一条消息";

    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return "";
    if (msg.mediaType === "quote" && msg.content) return msg.content;
    if (msg.mediaType === "music_notify") return msg.content;
    if (msg.mediaType === "memory_write_request") {
        const status = msg.mediaData?.memoryRequestStatus;
        if (status === "approved") return "[已写入长期记忆]";
        if (status === "ignored") return "[已忽略记忆写入]";
        return "[记忆写入申请]";
    }
    if (isSystemInstructionMessage(msg)) {
        const content = getSystemInstructionDisplayContent(msg.content);
        if (msg.mediaData?.compactSystemInstruction) return content;
        return content ? `[系统指令] ${content}` : "[系统指令]";
    }

    // Action notifications: show natural language with user name → "你"
    if (msg.mediaType === "accept_red_packet" || msg.mediaType === "decline_red_packet"
        || msg.mediaType === "accept_transfer" || msg.mediaType === "decline_transfer"
        || msg.mediaType === "accept_payment_request" || msg.mediaType === "decline_payment_request"
        || msg.mediaType === "group_admin_notice") {
        return toYou(msg.content);
    }

    // Call messages: stored as assistant/user role, detect by content
    const callInit = msg.content?.match(/\[我向(.+?)发起了((?:语音|视频)通话)\]/);
    if (callInit) {
        if (msg.role === "user") return `你向${callInit[1]}发起了${callInit[2]}`;
        const sess = _sessionsCache.find(s => s.id === msg.sessionId);
        const charName = msg.senderName || (!sess?.isGroup
            ? (sess && !sess.isGroup ? loadCharacters().find(c => c.id === resolveSessionCharacterId(sess))?.name : undefined)
            : undefined);
        if (sess?.isGroup || callInit[1] === "群聊") {
            return `${charName || "对方"}向群聊发起了${callInit[2]}`;
        }
        return `${charName || "对方"}向你发起了${callInit[2]}`;
    }
    const callHangup = msg.content?.match(/\[我挂断了((?:群?(?:语音|视频))通话)\]/);
    if (callHangup) {
        const dur = msg.mediaData?.callDuration;
        return dur ? `${callHangup[1]} ${dur}` : callHangup[1];
    }
    const callReject = msg.content?.match(/\[我拒绝了((?:群?(?:语音|视频))通话)\]/);
    if (callReject) return `你拒绝了${callReject[1]}`;
    const callCancel = msg.content?.match(/\[我取消了((?:群?(?:语音|视频))通话)\]/);
    if (callCancel) return `你取消了${callCancel[1]}`;

    // Poke: "你 拍了拍 XX" / "XX 拍了拍 你" (no brackets, user name → "你")
    if (msg.mediaType === "poke") {
        const sender = msg.mediaData?.pokeSender || (msg.role === "user" ? "你" : "对方");
        const target = msg.mediaData?.pokeTarget || (msg.role === "user" ? "对方" : "你");
        const dSender = (userName && sender === userName) ? "你" : sender;
        const dTarget = (userName && target === userName) ? "你" : target;
        return `${dSender} 拍了拍 ${dTarget}`;
    }
    if (msg.mediaType === "media_file" && msg.mediaData?.fileType === "image") {
        return msg.mediaData.label ? `[图片] ${msg.mediaData.label}` : "[图片]";
    }
    if (msg.mediaType === "image") {
        const label = msg.mediaData?.label?.trim();
        return label ? `[图片] ${label}` : "[图片]";
    }
    if (msg.mediaType === "app_card") {
        const appName = msg.mediaData?.appName || "APP";
        const title = msg.mediaData?.appCardTitle || msg.mediaData?.appCardSummary || msg.content;
        return title ? `[${appName}] ${title}` : `[${appName}]`;
    }

    if (msg.mediaType) return MEDIA_PREVIEW_MAP[msg.mediaType] || `[${msg.mediaType}]`;

    // Silent thought/status: empty content + folded panel → "♥"
    if (!msg.content.trim() && (msg.innerMonologue || msg.statusPanel || msg.reasoningText) && msg.role === "assistant") return "♥";

    // System messages: call messages → clean format, others → user name → "你"
    if (msg.role === "system") {
        const c = msg.content;
        // Call initiation: [我向XX发起了语音通话] → 你/对方发起了语音通话
        const initiate = c.match(/\[我向(.+?)发起了((?:语音|视频)通话)\]/);
        if (initiate) {
            const target = initiate[1];
            if (userName && target === userName) return `对方发起了${initiate[2]}`;
            return `你发起了${initiate[2]}`;
        }
        // Follow-up AI initiated: [我发起了语音通话] → 对方发起了语音通话
        const initNoTarget = c.match(/\[我发起了((?:语音|视频)通话)\]/);
        if (initNoTarget) return `对方发起了${initNoTarget[1]}`;
        // Hangup: [我挂断了语音通话] → 语音通话 05:23 (duration from mediaData or legacy content)
        const hangup = c.match(/\[我挂断了(群?(?:语音|视频)通话)\](?:\(时长\s*(\d+:\d+)\))?/);
        if (hangup) {
            const dur = msg.mediaData?.callDuration || hangup[2];
            return dur ? `${hangup[1]} ${dur}` : hangup[1];
        }
        // Reject: [我拒绝了语音通话] → 你拒绝了语音通话
        const reject = c.match(/\[我拒绝了(群?(?:语音|视频)通话)\]/);
        if (reject) return `你拒绝了${reject[1]}`;
        // Cancel: [我取消了语音通话] → 你取消了语音通话
        const cancel = c.match(/\[我取消了(群?(?:语音|视频)通话)\]/);
        if (cancel) return `你取消了${cancel[1]}`;
        // Other system messages: user name → "你"
        return toYou(c);
    }

    return msg.content;
}

function hasPreviewText(text: string | undefined): boolean {
    return !!text?.trim();
}

function isSessionPreviewCandidate(msg: ChatMessage): boolean {
    if (isReadingDiscussMessage(msg)) return false;
    if (msg.mediaType === "tool_result" || msg.mediaType === "tool_call") return false;
    if (msg.mediaType === "tool_notice") return false;
    if (msg.mediaType === "memory_write_request") return false;
    if (msg.role === "tool") return false;
    if (msg.nativeToolCalls?.length && !hasPreviewText(msg.content)) return false;

    if (msg.isRetracted) return true;
    if (msg.mediaType) return true;
    if (hasPreviewText(msg.content)) return true;
    if (hasPreviewText(msg.statusPanel) || hasPreviewText(msg.innerMonologue) || hasPreviewText(msg.reasoningText)) return true;

    return false;
}

function getStableMessageOrder(msg: ChatMessage): number | null {
    return typeof msg.order === "number" && Number.isFinite(msg.order) ? msg.order : null;
}

function getMessageTimeValue(msg: Pick<ChatMessage, "createdAt">): number {
    const value = new Date(msg.createdAt).getTime();
    return Number.isFinite(value) ? value : 0;
}

export function compareChatMessages(a: ChatMessage, b: ChatMessage): number {
    const aOrder = getStableMessageOrder(a);
    const bOrder = getStableMessageOrder(b);
    if (aOrder !== null && bOrder !== null && aOrder !== bOrder) {
        return aOrder - bOrder;
    }

    const timeDiff = getMessageTimeValue(a) - getMessageTimeValue(b);
    if (timeDiff !== 0) return timeDiff;

    if (aOrder !== null && bOrder === null) return -1;
    if (aOrder === null && bOrder !== null) return 1;
    return a.id.localeCompare(b.id);
}

function ensureSortedSessionMessageCache(): void {
    if (_sortedSessionMessagesSource === _messagesCache && _sortedSessionMessagesLength === _messagesCache.length) return;
    const rebuildStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    const grouped = new Map<string, ChatMessage[]>();
    const nextOrders = new Map<string, number>();
    for (const message of _messagesCache) {
        const bucket = grouped.get(message.sessionId);
        if (bucket) bucket.push(message);
        else grouped.set(message.sessionId, [message]);
        const order = getStableMessageOrder(message);
        if (order !== null) nextOrders.set(message.sessionId, Math.max(nextOrders.get(message.sessionId) ?? 0, order + 1));
    }
    for (const bucket of grouped.values()) bucket.sort(compareChatMessages);
    _sortedSessionMessagesCache = grouped;
    _nextMessageOrderBySession = nextOrders;
    _sortedSessionMessagesSource = _messagesCache;
    _sortedSessionMessagesLength = _messagesCache.length;
    recordPerformanceMetric("chat.storage.session_index_rebuild",
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - rebuildStartedAt,
        { scannedMessages: _messagesCache.length, sessionCount: grouped.size });
}

function getSortedSessionMessages(sessionId: string): ChatMessage[] {
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    ensureSortedSessionMessageCache();
    const cached = _sortedSessionMessagesCache.get(sessionId) ?? [];
    recordPerformanceMetric("chat.storage.session_messages_read",
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
        { matchedMessages: cached.length, cacheHit: _sortedSessionMessagesCache.has(sessionId) });
    return cached.slice();
}

function appendSortedSessionMessageCache(message: ChatMessage): void {
    if (_sortedSessionMessagesSource !== _messagesCache || _sortedSessionMessagesLength !== _messagesCache.length - 1) {
        invalidateSortedSessionMessageCache();
        return;
    }
    const bucket = _sortedSessionMessagesCache.get(message.sessionId) ?? [];
    let low = 0;
    let high = bucket.length;
    while (low < high) {
        const middle = (low + high) >>> 1;
        if (compareChatMessages(bucket[middle], message) <= 0) low = middle + 1;
        else high = middle;
    }
    bucket.splice(low, 0, message);
    _sortedSessionMessagesCache.set(message.sessionId, bucket);
    const order = getStableMessageOrder(message);
    if (order !== null) {
        _nextMessageOrderBySession.set(
            message.sessionId,
            Math.max(_nextMessageOrderBySession.get(message.sessionId) ?? 0, order + 1),
        );
    }
    _sortedSessionMessagesLength = _messagesCache.length;
}

function getNextMessageOrder(sessionId: string): number {
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    ensureSortedSessionMessageCache();
    const next = _nextMessageOrderBySession.get(sessionId) ?? 0;
    recordPerformanceMetric("chat.storage.next_message_order",
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt);
    return next;
}
function reindexSessionMessageOrders(sessionId: string): void {
    const ordered = getSortedSessionMessages(sessionId);
    const changed = new Map<string, ChatMessage>();

    ordered.forEach((msg, index) => {
        if (msg.order === index) return;
        changed.set(msg.id, { ...msg, order: index });
    });

    if (changed.size === 0) return;
    _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
    dbPutMessages([...changed.values()]);
}

export function reindexSessionMessageOrdersByTime(sessionId: string): void {
    const ordered = _loadAllMessages()
        .filter(m => m.sessionId === sessionId)
        .sort((a, b) => {
            const timeDiff = getMessageTimeValue(a) - getMessageTimeValue(b);
            if (timeDiff !== 0) return timeDiff;
            return a.id.localeCompare(b.id);
        });
    const changed = new Map<string, ChatMessage>();

    ordered.forEach((msg, index) => {
        if (msg.order === index) return;
        changed.set(msg.id, { ...msg, order: index });
    });

    if (changed.size > 0) {
        _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
        dbPutMessages([...changed.values()]);
    }

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1 && lastMsg) {
        sessions[sessIdx].lastMessageId = lastMsg.id;
        sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
        sessions[sessIdx].updatedAt = lastMsg.createdAt;
        saveChatSessions(sessions);
    }
}

export function getLastVisibleSessionMessage(sessionId: string): ChatMessage | null {
    const startedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    ensureSortedSessionMessageCache();
    const messages = _sortedSessionMessagesCache.get(sessionId) ?? [];
    let scannedBackwards = 0;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
        scannedBackwards += 1;
        const msg = messages[i];
        if (!isSessionPreviewCandidate(msg)) continue;
        recordPerformanceMetric("chat.storage.last_visible_message",
            (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
            { scannedBackwards });
        return msg;
    }
    recordPerformanceMetric("chat.storage.last_visible_message",
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - startedAt,
        { scannedBackwards });
    return null;
}

// ── Storage Keys (settings & follow-up stay in localStorage) ──
const SETTINGS_KEY = "ai_phone_chat_settings_v1";
const DEFAULT_CHAT_APP_SETTINGS: ChatAppSettings = {
    timeAware: true,
    promptViewerEnabled: false,
    quickActionEnabled: false,
    enterToSendEnabled: false,
    floatingDockEnabled: false,
};

// ── In-Memory Caches (hydrated from IndexedDB on startup) ──────────
let _contactsCache: ChatContact[] = [];
let _sessionsCache: ChatSession[] = [];
let _messagesCache: ChatMessage[] = [];
let _sortedSessionMessagesSource: ChatMessage[] | null = null;
let _sortedSessionMessagesLength = -1;
let _sortedSessionMessagesCache = new Map<string, ChatMessage[]>();
let _nextMessageOrderBySession = new Map<string, number>();

function invalidateSortedSessionMessageCache(): void {
    _sortedSessionMessagesSource = null;
    _sortedSessionMessagesLength = -1;
    _sortedSessionMessagesCache.clear();
    _nextMessageOrderBySession.clear();
}
let _hydrated = false;
let _hydratePromise: Promise<void> | null = null;

type NormalizedList<T> = { items: T[]; changed: boolean };
type NormalizedSessionList = NormalizedList<ChatSession> & { redirects: Map<string, string> };

function parseIsoTime(value: string | undefined): number {
    if (!value) return 0;
    const parsed = new Date(value).getTime();
    return Number.isFinite(parsed) ? parsed : 0;
}

function isPreferredContact(candidate: ChatContact, current: ChatContact): boolean {
    const candidateTime = parseIsoTime(candidate.addedAt);
    const currentTime = parseIsoTime(current.addedAt);
    if (candidateTime !== currentTime) return candidateTime > currentTime;
    return candidate.id.localeCompare(current.id) > 0;
}

function normalizeChatContacts(contacts: ChatContact[]): NormalizedList<ChatContact> {
    const normalized: ChatContact[] = [];
    const indexByCharacter = new Map<string, number>();
    let changed = false;

    for (const contact of contacts) {
        const characterId = contact.characterId?.trim();
        if (!contact.id || !characterId) {
            changed = true;
            continue;
        }
        const item = characterId === contact.characterId ? contact : { ...contact, characterId };
        const existingIndex = indexByCharacter.get(characterId);
        if (existingIndex === undefined) {
            indexByCharacter.set(characterId, normalized.length);
            normalized.push(item);
            if (item !== contact) changed = true;
            continue;
        }

        changed = true;
        if (isPreferredContact(item, normalized[existingIndex])) {
            normalized[existingIndex] = item;
        }
    }

    return { items: normalized, changed };
}

function getSessionActivityTime(session: ChatSession): number {
    const lastVisible = getLastVisibleSessionMessage(session.id);
    return Math.max(parseIsoTime(lastVisible?.createdAt), parseIsoTime(session.updatedAt));
}

function isPreferredSession(candidate: ChatSession, current: ChatSession): boolean {
    const candidateActivity = getSessionActivityTime(candidate);
    const currentActivity = getSessionActivityTime(current);
    if (candidateActivity !== currentActivity) return candidateActivity > currentActivity;

    const candidateUpdated = parseIsoTime(candidate.updatedAt);
    const currentUpdated = parseIsoTime(current.updatedAt);
    if (candidateUpdated !== currentUpdated) return candidateUpdated > currentUpdated;

    return candidate.id.localeCompare(current.id) > 0;
}

function normalizeChatSessions(sessions: ChatSession[]): NormalizedSessionList {
    const byId = new Map<string, ChatSession>();
    const idOrder: string[] = [];
    const redirects = new Map<string, string>();
    let changed = false;

    for (const session of sessions) {
        const id = session.id?.trim();
        const contactId = session.contactId?.trim();
        if (!id || !contactId) {
            changed = true;
            continue;
        }
        const characterId = resolveSessionCharacterIdentity(
            { contactId, characterId: session.characterId, isGroup: session.isGroup },
            _contactsCache,
            new Set(loadCharacters().map(character => character.id)),
        );
        // 私聊会话的 contactId 历史上既可能是 Character.id 也可能是 ChatContact.id。
        // 统一落成 Character.id，旧版消息列表、头像解析以及后续新功能都只认这一种；
        // 联系人表仍保留 contact_... 记录，不影响添加/删除联系人。
        const normalizedContactId = !session.isGroup && characterId ? characterId : contactId;
        const item = id === session.id && normalizedContactId === session.contactId && characterId === session.characterId
            ? session
            : { ...session, id, contactId: normalizedContactId, ...(characterId ? { characterId } : {}) };
        if (!characterId && "characterId" in item) delete (item as ChatSession).characterId;
        const existing = byId.get(id);
        if (!existing) {
            byId.set(id, item);
            idOrder.push(id);
            if (item !== session) changed = true;
            continue;
        }

        changed = true;
        if (isPreferredSession(item, existing)) {
            byId.set(id, item);
        }
    }

    const normalized: ChatSession[] = [];
    const privateIndexByContact = new Map<string, number>();

    for (const id of idOrder) {
        const session = byId.get(id);
        if (!session) continue;
        if (session.isGroup) {
            normalized.push(session);
            continue;
        }

        const identityKey = session.characterId || session.contactId;
        const existingIndex = privateIndexByContact.get(identityKey);
        if (existingIndex === undefined) {
            privateIndexByContact.set(identityKey, normalized.length);
            normalized.push(session);
            continue;
        }

        changed = true;
        if (isPreferredSession(session, normalized[existingIndex])) {
            const previous = normalized[existingIndex];
            if (previous.id !== session.id) redirects.set(previous.id, session.id);
            normalized[existingIndex] = session;
        } else if (session.id !== normalized[existingIndex].id) {
            redirects.set(session.id, normalized[existingIndex].id);
        }
    }

    return { items: normalized, changed, redirects };
}

// ── 用户主动删除的好友（墓碑）────────────────────────
// 删好友是「删联系人、留会话」——会话留着，重新加回来才能接上历史记录。
// 但下面的 restoreContactsForPrivateSessions 是条数据抢救逻辑：它看到
// 「有会话却没联系人」就认定联系人表丢了，照着会话把联系人重建回来，
// 于是刚删掉的好友立刻复活。这里把用户的主动删除记一笔，让抢救逻辑跳过
// 它们；重新加好友时 addChatContact 会自动销掉墓碑。
const REMOVED_CONTACTS_KEY = "ai_phone_removed_contacts_v1";
registerKvMigration(REMOVED_CONTACTS_KEY);

function loadRemovedContactIds(): Set<string> {
    if (typeof window === "undefined") return new Set<string>();
    try {
        const raw = kvGet(REMOVED_CONTACTS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        const ids: string[] = Array.isArray(parsed) ? parsed.filter((id: unknown): id is string => typeof id === "string" && !!id) : [];
        return new Set<string>(ids);
    } catch {
        return new Set<string>();
    }
}

function saveRemovedContactIds(ids: Set<string>): void {
    if (typeof window === "undefined") return;
    kvSet(REMOVED_CONTACTS_KEY, JSON.stringify([...ids]));
}

function markContactRemoved(characterId: string): void {
    if (!characterId) return;
    const ids = loadRemovedContactIds();
    if (ids.has(characterId)) return;
    ids.add(characterId);
    saveRemovedContactIds(ids);
}

function unmarkContactRemoved(characterId: string): void {
    if (!characterId) return;
    const ids = loadRemovedContactIds();
    if (!ids.delete(characterId)) return;
    saveRemovedContactIds(ids);
}

function restoreContactsForPrivateSessions(contacts: ChatContact[], sessions: ChatSession[]): NormalizedList<ChatContact> {
    const characterIds = new Set(loadCharacters().map(character => character.id));
    const removedByUser = loadRemovedContactIds();
    const privateSessionsWithMessages = sessions.filter(session => {
        const characterId = resolveCharacterIdReference(session.contactId, session.characterId, contacts, characterIds);
        return !session.isGroup && Boolean(characterId)
            && !removedByUser.has(characterId!)
            && Boolean(getLastVisibleSessionMessage(session.id));
    });
    if (privateSessionsWithMessages.length === 0 || contacts.length >= privateSessionsWithMessages.length) {
        return { items: contacts, changed: false };
    }
    if (contacts.length > 0 && contacts.length > Math.floor(privateSessionsWithMessages.length / 2)) {
        return { items: contacts, changed: false };
    }

    const contactIds = new Set(contacts.map(contact => contact.characterId));
    const restored: ChatContact[] = [...contacts];
    let changed = false;

    for (const session of privateSessionsWithMessages) {
        const characterId = resolveCharacterIdReference(session.contactId, session.characterId, contacts, characterIds);
        if (!characterId || contactIds.has(characterId)) continue;
        const safeId = characterId.replace(/[^a-zA-Z0-9_-]+/g, "_").slice(0, 80) || Date.now().toString(36);
        restored.push({
            id: `contact_recovered_${safeId}`,
            characterId,
            addedAt: session.updatedAt || new Date().toISOString(),
        });
        contactIds.add(characterId);
        changed = true;
    }

    const normalized = normalizeChatContacts(restored);
    return { items: normalized.items, changed: changed || normalized.changed };
}

function redirectMessagesToPreferredSessions(redirects: Map<string, string>): number {
    if (redirects.size === 0) return 0;
    const affectedSessionIds = new Set<string>();
    const changedMessages: ChatMessage[] = [];

    _messagesCache = _messagesCache.map(message => {
        const nextSessionId = redirects.get(message.sessionId);
        if (!nextSessionId || nextSessionId === message.sessionId) return message;
        affectedSessionIds.add(nextSessionId);
        const updated = { ...message, sessionId: nextSessionId };
        changedMessages.push(updated);
        return updated;
    });

    if (changedMessages.length === 0) return 0;
    dbPutMessages(changedMessages);
    affectedSessionIds.forEach(reindexSessionMessageOrders);
    return changedMessages.length;
}

function normalizeLegacyTextToolHistory(messages: ChatMessage[]): {
    items: ChatMessage[];
    changedMessages: ChatMessage[];
} {
    const byId = new Map(messages.map(message => [message.id, message]));
    const changed = new Map<string, ChatMessage>();
    const added: ChatMessage[] = [];
    const sorted = [...messages].sort(compareChatMessages);

    for (const original of sorted) {
        const current = byId.get(original.id) || original;

        if (current.role === "user" && current.mediaType === "tool_result" && !current.nativeToolResult) {
            const normalized = { ...current, role: "tool" as const };
            byId.set(current.id, normalized);
            changed.set(current.id, normalized);
            continue;
        }

        if (current.role !== "assistant" || current.mediaType !== "tool_result" || current.nativeToolResult) continue;
        const directiveText = extractTextToolDirectiveText(current.content);
        if (!directiveText) continue;

        const currentTime = parseIsoTime(current.createdAt);
        const candidateCopies = sorted
            .map(message => byId.get(message.id) || message)
            .filter(message => {
                if (
                    message.sessionId !== current.sessionId
                    || message.role !== "assistant"
                    || message.mediaType !== "tool_notice"
                    || !message.rawResponseText
                ) return false;
                if (message.rawResponseText === current.content) return true;
                const copyTime = parseIsoTime(message.createdAt);
                return Math.abs(copyTime - currentTime) < 60_000
                    && extractTextToolDirectiveText(message.rawResponseText) === directiveText;
            });
        const copyGroups = new Map<string, ChatMessage[]>();
        for (const copy of candidateCopies) {
            if (!copy.responseBatchId) continue;
            const group = copyGroups.get(copy.responseBatchId) || [];
            group.push(copy);
            copyGroups.set(copy.responseBatchId, group);
        }
        const currentOrder = getStableMessageOrder(current);
        const matchingCopies = [...copyGroups.values()].sort((left, right) => {
            const score = (group: ChatMessage[]) => Math.min(...group.map(copy => {
                const copyOrder = getStableMessageOrder(copy);
                if (currentOrder !== null && copyOrder !== null) {
                    return copyOrder >= currentOrder
                        ? copyOrder - currentOrder
                        : 1_000_000 + currentOrder - copyOrder;
                }
                return Math.abs(parseIsoTime(copy.createdAt) - currentTime);
            }));
            return score(left) - score(right);
        })[0] || [];

        const responseBatchId = matchingCopies[0]?.responseBatchId || current.responseBatchId || createResponseBatchId();
        const copyOrders = matchingCopies
            .map(message => getStableMessageOrder(message))
            .filter((order): order is number => order !== null);
        const nextOrder = copyOrders.length > 0
            ? Math.max(...copyOrders) + 0.0001
            : current.order;
        const normalizedCall: ChatMessage = {
            ...current,
            content: directiveText,
            mediaType: "tool_call",
            responseBatchId,
            rawResponseText: undefined,
            order: nextOrder,
        };
        byId.set(current.id, normalizedCall);
        changed.set(current.id, normalizedCall);

        for (const copy of matchingCopies) {
            const normalizedCopy: ChatMessage = {
                ...copy,
                mediaType: undefined,
                responseBatchId,
            };
            byId.set(copy.id, normalizedCopy);
            changed.set(copy.id, normalizedCopy);
        }
    }

    for (const original of sorted) {
        const current = byId.get(original.id) || original;
        if (
            current.role !== "assistant"
            || current.mediaType !== "tool_notice"
            || !current.rawResponseText
            || !current.responseBatchId
        ) continue;
        const directiveText = extractTextToolDirectiveText(current.rawResponseText);
        if (!directiveText) continue;

        const batchCopies = sorted
            .map(message => byId.get(message.id) || message)
            .filter(message =>
                message.sessionId === current.sessionId
                && message.responseBatchId === current.responseBatchId
                && message.role === "assistant"
                && message.mediaType === "tool_notice"
            );
        for (const copy of batchCopies) {
            const normalizedCopy: ChatMessage = { ...copy, mediaType: undefined };
            byId.set(copy.id, normalizedCopy);
            changed.set(copy.id, normalizedCopy);
        }

        const copyOrders = batchCopies
            .map(message => getStableMessageOrder(message))
            .filter((order): order is number => order !== null);
        const toolCall: ChatMessage = {
            id: createMessageId(),
            sessionId: current.sessionId,
            role: "assistant",
            content: directiveText,
            status: current.status,
            createdAt: current.createdAt,
            order: copyOrders.length > 0 ? Math.max(...copyOrders) + 0.0001 : current.order,
            responseBatchId: current.responseBatchId,
            responseRoundId: current.responseRoundId,
            editableResponseText: current.editableResponseText,
            mediaType: "tool_call",
            senderCharacterId: current.senderCharacterId,
            senderName: current.senderName,
        };
        added.push(toolCall);
        byId.set(toolCall.id, toolCall);
        changed.set(toolCall.id, toolCall);
    }

    return {
        items: [...messages.map(message => byId.get(message.id) || message), ...added],
        changedMessages: [...changed.values()],
    };
}

function refreshSessionPreviewMetadata(sessions: ChatSession[]): NormalizedList<ChatSession> {
    let changed = false;
    const items = sessions.map(session => {
        const lastMsg = getLastVisibleSessionMessage(session.id);
        const nextLastMessageId = lastMsg?.id;
        const nextPreview = lastMsg ? getChatMessagePreview(lastMsg) : "";
        const nextUpdatedAt = lastMsg?.createdAt || session.updatedAt;
        if (
            session.lastMessageId === nextLastMessageId
            && (session.lastMessagePreview || "") === nextPreview
            && session.updatedAt === nextUpdatedAt
        ) {
            return session;
        }
        changed = true;
        return {
            ...session,
            lastMessageId: nextLastMessageId,
            lastMessagePreview: nextPreview,
            updatedAt: nextUpdatedAt,
        };
    });
    return { items, changed };
}

/**
 * Hydrate in-memory caches from IndexedDB. Must be awaited once at app startup
 * before any chat data is accessed. Concurrent calls share the same promise;
 * a failed attempt allows the next call to retry.
 */
export function hydrateChatStorage(): Promise<void> {
    if (_hydrated || typeof window === "undefined") return Promise.resolve();
    if (_hydratePromise) return _hydratePromise;
    _hydratePromise = initChatDb().then(async data => {
        const normalizedToolHistory = normalizeLegacyTextToolHistory(data.messages);
        _messagesCache = normalizedToolHistory.items;
        if (normalizedToolHistory.changedMessages.length > 0) {
            dbPutMessages(normalizedToolHistory.changedMessages);
        }
        let normalizedContacts = normalizeChatContacts(data.contacts);
        // Session normalization must see the freshly hydrated contact→character map;
        // otherwise legacy contact_ sessions cannot be canonicalized on first load.
        _contactsCache = normalizedContacts.items;
        const normalizedSessions = normalizeChatSessions(data.sessions);
        const redirectedMessages = redirectMessagesToPreferredSessions(normalizedSessions.redirects);
        const refreshedSessions = refreshSessionPreviewMetadata(normalizedSessions.items);
        normalizedContacts = restoreContactsForPrivateSessions(normalizedContacts.items, normalizedSessions.items);
        _contactsCache = normalizedContacts.items;
        _sessionsCache = refreshedSessions.items;
        if (normalizedContacts.changed) dbReplaceContacts(normalizedContacts.items);
        if (normalizedSessions.changed || redirectedMessages > 0 || refreshedSessions.changed) dbReplaceSessions(refreshedSessions.items);
        _hydrated = true;

        const identityMappings = normalizedContacts.items
            .filter(contact => contact.id && contact.characterId && contact.id !== contact.characterId)
            .map(contact => ({ fromId: contact.id, toId: contact.characterId }));
        if (identityMappings.length > 0) {
            try {
                const migration = await migrateLegacyCharacterIdentityData(identityMappings);
                const migratedCount = migration.memoryEntries + migration.memoryMetadata + migration.calendarPlans + migration.lifeRecords;
                if (migratedCount > 0) {
                    recordLifeDiagnostic({
                        source: "角色身份迁移", event: "旧角色数据已归并到规范 ID", status: "ok",
                        detail: "已将旧联系人 ID 下的记忆、日历和生活状态迁移到对应 Character.id。",
                        meta: { mappings: identityMappings.length, ...migration },
                    });
                }
                if (!migration.memoryAvailable || migration.errors.length > 0) {
                    recordLifeDiagnostic({
                        source: "角色身份迁移", event: "部分历史数据迁移需要重试", status: "warning",
                        detail: migration.errors.join("；") || "记忆数据库暂不可用；聊天身份映射已完成，历史记忆迁移将在后续启动时重试。",
                        meta: { mappings: identityMappings.length, ...migration },
                    });
                }
            } catch (error) {
                recordLifeDiagnostic({
                    source: "角色身份迁移", event: "历史数据迁移失败", status: "error",
                    detail: error instanceof Error ? error.message : String(error),
                    meta: { mappings: identityMappings.length },
                });
            }
        }
    }).catch(err => {
        console.warn("[ChatStorage] hydration failed, will retry on next call:", err);
        _hydratePromise = null;
    });
    return _hydratePromise;
}

export function isChatStorageHydrated(): boolean {
    return _hydrated;
}

/**
 * 导入备份直接写了 IndexedDB，内存里的会话/联系人/消息缓存还是导入前的旧数据。
 * 导入完成后立刻重新从库里读一遍，否则任何一次聊天写入（例如通知写入）
 * 都会拿旧缓存把刚导入的会话表盖掉。
 */
export async function rehydrateChatStorageFromDb(): Promise<void> {
    if (typeof window === "undefined") return;
    try {
        const data = await initChatDb();
        const normalizedToolHistory = normalizeLegacyTextToolHistory(data.messages);
        _messagesCache = normalizedToolHistory.items;
        if (normalizedToolHistory.changedMessages.length > 0) {
            dbPutMessages(normalizedToolHistory.changedMessages);
        }
        let normalizedContacts = normalizeChatContacts(data.contacts);
        _contactsCache = normalizedContacts.items;
        const normalizedSessions = normalizeChatSessions(data.sessions);
        const redirectedMessages = redirectMessagesToPreferredSessions(normalizedSessions.redirects);
        const refreshedSessions = refreshSessionPreviewMetadata(normalizedSessions.items);
        normalizedContacts = restoreContactsForPrivateSessions(normalizedContacts.items, normalizedSessions.items);
        _contactsCache = normalizedContacts.items;
        _sessionsCache = refreshedSessions.items;
        if (normalizedContacts.changed) dbReplaceContacts(normalizedContacts.items);
        if (normalizedSessions.changed || redirectedMessages > 0 || refreshedSessions.changed) dbReplaceSessions(refreshedSessions.items);
        _hydrated = true;
    } catch (error) {
        console.warn("[ChatStorage] rehydrate after import failed:", error);
    }
}

function _loadAllMessages(): ChatMessage[] {
    return _messagesCache;
}

// ── CRUD for Contacts ─────────────────────────
export function loadChatContacts(): ChatContact[] {
    let normalized = normalizeChatContacts(_contactsCache);
    normalized = restoreContactsForPrivateSessions(normalized.items, _sessionsCache);
    if (normalized.changed) {
        _contactsCache = normalized.items;
        if (_hydrated && typeof window !== "undefined") dbReplaceContacts(normalized.items);
    }
    return _contactsCache;
}

export function saveChatContacts(contacts: ChatContact[]) {
    const normalized = normalizeChatContacts(contacts);
    _contactsCache = normalized.items;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[ChatStorage] saveChatContacts before hydration; using additive write to avoid replacing existing contacts.");
        dbPutContacts(normalized.items);
        return;
    }
    dbReplaceContacts(normalized.items);
}

/**
 * 统一解析「私聊会话 → 角色 ID」。
 *
 * 历史数据里 session.contactId 既可能是 Character.id，也可能是
 * ChatContact.id（contact_...）；所有需要按会话找角色的链路都必须走这里，
 * 否则会出现「聊天能回、但记忆/睡眠/冷场静默跳过」的分裂行为。
 */
export function resolveSessionCharacterId(session: Pick<ChatSession, "contactId"> & Partial<Pick<ChatSession, "characterId" | "isGroup">>): string | null {
    return resolveSessionCharacterIdentity(
        session,
        loadChatContacts(),
        new Set(loadCharacters().map(character => character.id)),
    );
}

export function addChatContact(characterId: string): ChatContact | null {
    // 任何一条"重新加上好友"的路径都会走到这里（通过好友申请、搜索添加、
    // 后台引擎重新建联系），统一在这里解除删除状态，不会漏。
    unmarkContactRemoved(characterId);
    const contacts = loadChatContacts();
    if (contacts.find(c => c.characterId === characterId)) return null; // already exists

    const newContact: ChatContact = {
        id: `contact_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        characterId,
        addedAt: new Date().toISOString()
    };
    saveChatContacts([...contacts, newContact]);
    return newContact;
}

export function removeChatContact(characterId: string) {
    const contacts = loadChatContacts();
    saveChatContacts(contacts.filter(c => c.characterId !== characterId));
    markContactRemoved(characterId);
}

// ── CRUD for Sessions ─────────────────────────
export function loadChatSessions(): ChatSession[] {
    const normalized = normalizeChatSessions(_sessionsCache);
    const redirectedMessages = redirectMessagesToPreferredSessions(normalized.redirects);
    const refreshed = refreshSessionPreviewMetadata(normalized.items);
    if (normalized.changed || redirectedMessages > 0 || refreshed.changed) {
        _sessionsCache = refreshed.items;
        if (_hydrated && typeof window !== "undefined") dbReplaceSessions(refreshed.items);
    }
    return _sessionsCache;
}

export function saveChatSessions(sessions: ChatSession[]) {
    const normalized = normalizeChatSessions(sessions);
    const redirectedMessages = redirectMessagesToPreferredSessions(normalized.redirects);
    const refreshed = refreshSessionPreviewMetadata(normalized.items);
    _sessionsCache = refreshed.items;
    if (!_hydrated && typeof window !== "undefined") {
        console.warn("[ChatStorage] saveChatSessions before hydration; using additive write to avoid replacing existing sessions.");
        dbPutSessions(refreshed.items);
        return;
    }
    if (normalized.changed || redirectedMessages > 0 || refreshed.changed) dbReplaceSessions(refreshed.items);
    else dbPutSessions(refreshed.items);
}

export function createOrGetSession(contactId: string): ChatSession {
    const sessions = loadChatSessions();
    const characterId = resolveSessionCharacterId({ contactId });
    const existing = sessions.find(s => s.contactId === contactId || (characterId && s.characterId === characterId));
    if (existing) return existing;

    const newSession: ChatSession = {
        id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        contactId,
        ...(characterId ? { characterId } : {}),
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
        isPinned: false,
        bilingualTranslationEnabled: true,
        collapseBilingualTranslation: true,
    };
    saveChatSessions([newSession, ...sessions]); // Prepend new session
    return newSession;
}

export function createGroupSession(groupName: string, participantIds: string[], options?: { isSpectator?: boolean }): ChatSession {
    const sessions = loadChatSessions();
    const isSpectator = options?.isSpectator === true;
    const newSession: ChatSession = {
        id: `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        contactId: `group_${Date.now()}`, // synthetic contactId for group
        unreadCount: 0,
        updatedAt: new Date().toISOString(),
        isPinned: false,
        bilingualTranslationEnabled: true,
        collapseBilingualTranslation: true,
        visionImagePromptLimit: DEFAULT_VISION_IMAGE_PROMPT_LIMIT,
        isGroup: true,
        groupName,
        participantIds,
        // 围观群用户不在群内，群主落在第一位成员头上
        groupOwnerId: isSpectator ? participantIds[0] : "self",
        ...(isSpectator ? { isSpectator: true } : {}),
    };
    saveChatSessions([newSession, ...sessions]);
    return newSession;
}

export function deleteChatSession(sessionId: string) {
    const sessions = loadChatSessions();
    const filtered = sessions.filter(s => s.id !== sessionId);
    saveChatSessions(filtered);
    dbDeleteSession(sessionId);
    clearChatSessionMessages(sessionId); // Cleanup associated messages
}

// 把一个会话的全部消息挪到另一个会话名下（重复会话合并用）。
// 两边的 order 序号各自从 0 起，直接混排会串位，挪完后按时间重排目标会话。
export function reassignChatSessionMessages(fromSessionId: string, toSessionId: string): number {
    if (fromSessionId === toSessionId) return 0;
    const changed: ChatMessage[] = [];
    _messagesCache = _messagesCache.map(message => {
        if (message.sessionId !== fromSessionId) return message;
        const updated = { ...message, sessionId: toSessionId };
        changed.push(updated);
        return updated;
    });
    if (changed.length === 0) return 0;
    dbPutMessages(changed);
    reindexSessionMessageOrdersByTime(toSessionId);
    return changed.length;
}

// ── CRUD for Messages ─────────────────────────
export function loadChatMessages(sessionId: string, limit?: number): ChatMessage[] {
    const all = getSortedSessionMessages(sessionId);
    if (limit && limit < all.length) return all.slice(-limit);
    return all;
}

function createMessageId(): string {
    return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createResponseBatchId(): string {
    return `resp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createResponseRoundId(): string {
    return `round_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function createToolExecutionId(): string {
    return `toolrun_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

export function pushChatMessage(msg: Omit<ChatMessage, "id" | "createdAt" | "status"> & {
    id?: string;
    status?: ChatMessageStatus;
    createdAt?: string;
}): ChatMessage {
    const pushStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
    // Explicit IDs are used by retryable imports/notification delivery. Treat them as
    // idempotency keys so a native queue replay cannot duplicate the same chat bubble.
    if (msg.id) {
        const existing = getSortedSessionMessages(msg.sessionId).find(item => item.id === msg.id);
        if (existing) {
            recordPerformanceMetric("chat.message.push_sync",
                (typeof performance !== "undefined" ? performance.now() : Date.now()) - pushStartedAt,
                { duplicate: true });
            return existing;
        }
    }
    let newMsg: ChatMessage = {
        ...msg,
        id: msg.id || createMessageId(),
        createdAt: msg.createdAt || new Date().toISOString(),
        order: getNextMessageOrder(msg.sessionId),
        status: msg.status || "sent"
    };

    // 来源推断：旧调用方没传 channel 时按 origin/session 兜底，保证每条消息都能追溯。
    if (!newMsg.channel) {
        const sessionForChannel = _sessionsCache.find(session => session.id === newMsg.sessionId);
        newMsg.channel = sessionForChannel?.isGroup
            ? "group_chat"
            : newMsg.origin === "call"
                ? "call"
                : newMsg.origin === "story_floating_phone"
                    ? "story"
                    : newMsg.origin === "custom_app" || newMsg.origin === "custom_app_background"
                        ? "custom_app"
                        : "chat";
    }

    // 聊天插件织入点：消息落库前同步改写（全部消息路径都会经过这里）
    const pluginResult = runChatPluginTransformSync("message.beforePersist", { message: newMsg });
    if (pluginResult.message && typeof pluginResult.message === "object" && pluginResult.message.id === newMsg.id) {
        newMsg = pluginResult.message;
    }

    // [气泡] 是角色同一条回复里的桌面短台词：从正文剥掉，只交给桌宠显示。
    // 兼容所有落库路径（聊天室前台、后台追问、推送回端、语音/视频通话等）；
    // 同一回复批次只挂一条，避免多段消息把同一句气泡重复弹出。
    if (newMsg.role === "assistant") {
        const fromContent = newMsg.content ? extractPetBubble(newMsg.content) : null;
        if (fromContent && fromContent.cleaned !== newMsg.content) newMsg.content = fromContent.cleaned;
        const bubble = fromContent?.bubble
            || (newMsg.rawResponseText ? extractPetBubble(newMsg.rawResponseText).bubble : undefined);
        if (bubble && !newMsg.petBubble) {
            const batch = newMsg.responseBatchId;
            const batchAlreadyHasBubble = !!batch && _messagesCache.some(item =>
                item.sessionId === newMsg.sessionId && item.responseBatchId === batch && !!item.petBubble
            );
            if (!batchAlreadyHasBubble) newMsg.petBubble = bubble;
        }
    }

    // 仿真拉黑（私聊）：用户把角色拉黑后，角色发出去的消息会被用户拒收——
    // 角色消息标记 rejected（界面上显示仿微信红色感叹号 + 拒收提示）；
    // 用户自己发的消息正常送达，不带任何标记。统一在这里处理，
    // 聊天页生成、后台兜底回复、follow-up 等所有落库路径全覆盖。
    if (newMsg.role === "assistant") {
        const sessionForBlock = _sessionsCache.find(s => s.id === newMsg.sessionId);
        if (sessionForBlock && !sessionForBlock.isGroup && sessionForBlock.isBlacklisted) {
            newMsg.status = "rejected";
        }
    }

    _messagesCache.push(newMsg);
    appendSortedSessionMessageCache(newMsg);
    dbPutMessage(newMsg);
    resolvePendingAvatarRecommendation(newMsg);

    // Auto update session last message only for records that can produce a list preview.
    // 优化：直接增量更新内存会话缓存并异步写单条，避免每次发送都走 loadChatSessions +
    // saveChatSessions 触发全量会话预览重算（会话/消息多了以后会明显卡顿）。
    const preview = getChatMessagePreview(newMsg);
    const sessIdx = _sessionsCache.findIndex(s => s.id === msg.sessionId);
    if (sessIdx !== -1 && isSessionPreviewCandidate(newMsg)) {
        const target = _sessionsCache[sessIdx];
        target.lastMessageId = newMsg.id;
        if (preview) target.lastMessagePreview = preview;
        target.updatedAt = newMsg.createdAt;
        if (
            newMsg.role === "assistant"
            && (_activeChatSessionId !== newMsg.sessionId
                || (typeof document !== "undefined" && document.visibilityState !== "visible"))
        ) {
            target.unreadCount = Math.max(0, target.unreadCount || 0) + 1;
        }
        dbPutSessions([target]);
    } else if (sessIdx === -1) {
        // 缓存未命中（极端情况）：回退全量路径，保证列表预览仍会刷新
        const sessions = loadChatSessions();
        const idx2 = sessions.findIndex(s => s.id === msg.sessionId);
        if (idx2 !== -1 && isSessionPreviewCandidate(newMsg)) {
            sessions[idx2].lastMessageId = newMsg.id;
            if (preview) sessions[idx2].lastMessagePreview = preview;
            sessions[idx2].updatedAt = newMsg.createdAt;
            if (
                newMsg.role === "assistant"
                && (_activeChatSessionId !== newMsg.sessionId
                    || (typeof document !== "undefined" && document.visibilityState !== "visible"))
            ) {
                sessions[idx2].unreadCount = Math.max(0, sessions[idx2].unreadCount || 0) + 1;
            }
            saveChatSessions(sessions);
        }
    }

    if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent(CHAT_MESSAGE_PUSHED_EVENT, { detail: { message: newMsg } }));
    }
    // 聊天消息也计入自动备份的「活动次数」（工具调用占位/系统条目不算，只算真实消息和图片卡片）。
    if (newMsg.role === "user" || (newMsg.role === "assistant" && (Boolean(String(newMsg.content || "").trim()) || Boolean(newMsg.mediaType)))) {
        noteAutoBackupActivity("message");
    }
    emitChatPluginEvent("message.persisted", { message: newMsg });

    // Keep a lightweight cross-app breadcrumb in the Life timeline. Do not copy full
    // chat history into Life; the canonical message remains in Chat storage.
    // Defer this secondary write until the browser yields so it cannot delay the
    // immediate local chat bubble. The callback reads the latest timeline state when
    // it runs, preserving the existing merge-within-five-minutes behavior.
    if ((newMsg.role === "user" || newMsg.role === "assistant") && typeof window !== "undefined") {
        const writeLifeTimeline = () => {
            const lifeTimelineStartedAt = typeof performance !== "undefined" ? performance.now() : Date.now();
            try {
                const life = loadVirtualLifeState();
                if (life.settings.enabled) {
                    const session = _sessionsCache.find(item => item.id === newMsg.sessionId);
                    const characterId = session && !session.isGroup ? resolveSessionCharacterId(session) : null;
                    const character = characterId ? loadCharacters().find(item => item.id === characterId) : undefined;
                    if (session && !session.isGroup && character) {
                        const playerSent = newMsg.role === "user";
                        const content = typeof newMsg.content === "string" ? newMsg.content.trim() : "";
                        const shortPreview = content.replace(/\s+/g, " ").slice(0, 120);
                        const nowIso = resolveActorLifeNow(getActorClock(life, "player", "player")).toISOString();
                        const chatTitle = "你和" + character.name + "在消息 APP 聊天";
                        const line = (playerSent ? "你" : character.name) + "：" + (shortPreview || "发送了消息");
                        const previous = [...(life.timeline ?? [])].reverse().find(entry =>
                            entry.category === "chat" &&
                            entry.actorId === character.id &&
                            Number.isFinite(new Date(entry.recordedAt ?? entry.occurredAt).getTime()) &&
                            Date.now() - new Date(entry.recordedAt ?? entry.occurredAt).getTime() >= 0 &&
                            Date.now() - new Date(entry.recordedAt ?? entry.occurredAt).getTime() <= 5 * 60 * 1000
                        );
                        if (previous) {
                            const priorLines = (previous.details ?? "").split("\n").filter(Boolean);
                            const updated = {
                                ...life,
                                timeline: life.timeline.map(entry => entry.id === previous.id
                                    ? { ...entry, occurredAt: nowIso, recordedAt: new Date().toISOString(), title: chatTitle, details: [...priorLines, line].slice(-3).join("\n"), sourceId: newMsg.id }
                                    : entry),
                                updatedAt: nowIso,
                            };
                            saveVirtualLifeState(updated);
                        } else {
                            const logged = appendLifeTimelineEntry(life, {
                                category: "chat",
                                title: chatTitle,
                                details: line,
                                actorId: character.id,
                                actorName: character.name,
                                sourceId: newMsg.id,
                                occurredAt: nowIso,
                            });
                            saveVirtualLifeState(logged);
                        }
                    }
                }
            } catch {
                // Life timeline logging must never block ordinary message persistence.
            } finally {
                recordPerformanceMetric("chat.message.life_timeline_write",
                    (typeof performance !== "undefined" ? performance.now() : Date.now()) - lifeTimelineStartedAt);
            }
        };
        const idleWindow = window as Window & {
            requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
        };
        if (typeof idleWindow.requestIdleCallback === "function") {
            idleWindow.requestIdleCallback(writeLifeTimeline, { timeout: 1200 });
        } else {
            window.setTimeout(writeLifeTimeline, 80);
        }
    }
    recordPerformanceMetric("chat.message.push_sync",
        (typeof performance !== "undefined" ? performance.now() : Date.now()) - pushStartedAt,
        { role: newMsg.role, media: Boolean(newMsg.mediaType) });

    return newMsg;
}

export function upsertImportedChatMessage(msg: ChatMessage): { message: ChatMessage; inserted: boolean } {
    const existing = _messagesCache.find(item => item.id === msg.id);
    if (existing) return { message: existing, inserted: false };

    const newMsg: ChatMessage = {
        ...msg,
        status: msg.status || "sent",
        createdAt: msg.createdAt || new Date().toISOString(),
        order: typeof msg.order === "number" ? msg.order : getNextMessageOrder(msg.sessionId),
    };

    _messagesCache.push(newMsg);
    dbPutMessage(newMsg);

    // 只有真正可能成为「最后一条可见消息」时才做全量预览刷新：
    // loadChatSessions() 会遍历全部会话并对整张消息缓存排序，逐条导入
    // （云同步拉取等循环调用）时会退化成 O(条数 × 会话数 × 消息数 log 消息数)。
    if (isSessionPreviewCandidate(newMsg)) {
        const preview = getChatMessagePreview(newMsg);
        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === newMsg.sessionId);
        if (sessIdx !== -1) {
            const currentLast = getLastVisibleSessionMessage(newMsg.sessionId);
            if (!currentLast || currentLast.id === newMsg.id) {
                sessions[sessIdx].lastMessageId = newMsg.id;
                if (preview) sessions[sessIdx].lastMessagePreview = preview;
                sessions[sessIdx].updatedAt = newMsg.createdAt;
                saveChatSessions(sessions);
            }
        }
    }

    return { message: newMsg, inserted: true };
}

// 批量导入（聊天记录迁移专用）。旧的逐条 upsert 路径每条消息都会触发
// loadChatSessions() 的全量预览重算（每个会话都对整张消息缓存做一次
// filter+sort），并且目标会话 updatedAt 变化会让 sessions 表排队一次
// clear+bulkPut 事务——几千条记录就能把主线程冻结数分钟、堆积上千个清表
// 事务，中途任何一次失败/杀进程/配额满都可能把会话表写坏（「导入后数据
// 被清空、小手机回到初始状态」事故的直接来源）。
// 这里改为：一次性去重、一次分块等待落库（失败上抛）、最后只刷新一次
// 受影响会话的预览，不再触碰其余会话。
export async function bulkUpsertImportedMessages(
    messages: ChatMessage[],
): Promise<{ insertedCount: number; skippedCount: number }> {
    if (messages.length === 0) return { insertedCount: 0, skippedCount: 0 };

    const existingIds = new Set(_messagesCache.map(item => item.id));
    const nextOrderBySession = new Map<string, number>();
    const inserted: ChatMessage[] = [];
    let skippedCount = 0;

    for (const source of messages) {
        if (existingIds.has(source.id)) {
            skippedCount += 1;
            continue;
        }
        let order = getStableMessageOrder(source);
        if (order === null) {
            const sessionId = source.sessionId || "";
            const next = nextOrderBySession.get(sessionId) ?? getNextMessageOrder(sessionId);
            nextOrderBySession.set(sessionId, next + 1);
            order = next;
        }
        const newMsg: ChatMessage = {
            ...source,
            status: source.status || "sent",
            createdAt: source.createdAt || new Date().toISOString(),
            order,
        };
        existingIds.add(newMsg.id);
        inserted.push(newMsg);
    }

    if (inserted.length === 0) return { insertedCount: 0, skippedCount };

    // concat 而不是 push(...arr)：超大数组（数万条）展开会触发 RangeError。
    _messagesCache = _messagesCache.concat(inserted);
    // 可等待、分块、错误上抛的真实落库；失败时调用方能感知并提示用户，
    // 而不是内存里「导入成功」、重启后数据消失。
    await dbBulkPutMessages(inserted);

    // 会话预览 / updatedAt 只在全部落库后统一刷新一次。
    const affectedSessionIds = new Set(inserted.map(msg => msg.sessionId));
    const sessions = loadChatSessions();
    let sessionsChanged = false;
    for (const sessionId of affectedSessionIds) {
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx === -1) continue;
        const currentLast = getLastVisibleSessionMessage(sessionId);
        if (!currentLast) continue;
        const preview = getChatMessagePreview(currentLast);
        if (
            sessions[sessIdx].lastMessageId === currentLast.id
            && (sessions[sessIdx].lastMessagePreview || "") === preview
            && sessions[sessIdx].updatedAt === currentLast.createdAt
        ) continue;
        sessions[sessIdx].lastMessageId = currentLast.id;
        if (preview) sessions[sessIdx].lastMessagePreview = preview;
        sessions[sessIdx].updatedAt = currentLast.createdAt;
        sessionsChanged = true;
    }
    if (sessionsChanged) saveChatSessions(sessions);

    return { insertedCount: inserted.length, skippedCount };
}

function removeFirstExactResponsePart(rawResponseText: string, content: string): string {
    const part = content.trim();
    if (!part) return rawResponseText;
    const index = rawResponseText.indexOf(part);
    if (index === -1) return rawResponseText;
    return `${rawResponseText.slice(0, index)}${rawResponseText.slice(index + part.length)}`
        .replace(/[ \t]+\n/g, "\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim();
}

function formatStateValuesForRaw(stateValues?: StateValue[]): string {
    if (!stateValues || stateValues.length === 0) return "";
    return stateValues.map(item => `[${item.name}:${item.value}]`).join("");
}

function messageToEditableRawPart(message: ChatMessage): string {
    if (message.mediaType === "tool_notice" || message.mediaType === "tool_result") return "";
    if (message.mediaType === "poke") {
        const sender = message.mediaData?.pokeSender?.trim();
        const target = message.mediaData?.pokeTarget?.trim();
        if (sender && target) return `[${sender}拍了拍${target}]`;
    }
    if (message.mediaType === "image") {
        const label = message.mediaData?.label?.trim() || message.content.trim();
        if (label) return `[照片:${label}]`;
    }
    return message.content.trim();
}

function rebuildEditableRawFromRemainingBatch(messages: ChatMessage[]): string {
    const sorted = [...messages]
        .filter(message => message.role === "assistant")
        .sort(compareChatMessages);
    if (sorted.length === 0) return "";

    const metaCarrier = sorted.find(message =>
        (message.stateValues && message.stateValues.length > 0)
        || message.statusPanel
        || message.innerMonologue
    );
    const headerParts = [
        formatStateValuesForRaw(metaCarrier?.stateValues),
        metaCarrier?.statusPanel ? `[状态栏]${metaCarrier.statusPanel}[/状态栏]` : "",
        metaCarrier?.innerMonologue ? `[内心]${metaCarrier.innerMonologue}[/内心]` : "",
    ].filter(Boolean);
    const bodyParts = sorted
        .map(messageToEditableRawPart)
        .filter(part => part.length > 0);

    return [...headerParts, ...bodyParts].join("\n\n").trim();
}

function normalizeParsedRawPartForCompare(part: ReturnType<typeof parseAIResponse>["parts"][number]): string {
    if (part.mediaType === "poke") {
        const sender = part.mediaData?.pokeSender?.trim();
        const target = part.mediaData?.pokeTarget?.trim();
        return sender && target ? `${sender} 拍了拍 ${target}` : "";
    }
    if (part.mediaType === "image") {
        return part.mediaData?.label?.trim() || part.content.trim();
    }
    return part.content.trim();
}

function rawTextStillContainsDeletedPart(rawText: string, deleted: ChatMessage): boolean {
    const deletedText = deleted.content.trim();
    if (deletedText && rawText.includes(deletedText)) return true;
    try {
        return parseAIResponse(rawText, []).parts.some(part => {
            if (deleted.mediaType === "poke" && part.mediaType === "poke") return true;
            const normalized = normalizeParsedRawPartForCompare(part);
            if (!normalized) return false;
            return normalized === deletedText
                || (!!deletedText && normalized.includes(deletedText))
                || (!!deleted.mediaData?.label && normalized.includes(String(deleted.mediaData.label)));
        });
    } catch {
        return false;
    }
}

function syncDeletedResponseBatchMetadata(deletedMessages: ChatMessage[]): void {
    const deletedByBatch = new Map<string, ChatMessage[]>();
    const deletedByRound = new Map<string, ChatMessage[]>();
    for (const message of deletedMessages) {
        if (message.responseBatchId) {
            const key = `${message.sessionId}\u0000${message.responseBatchId}`;
            const batch = deletedByBatch.get(key) || [];
            batch.push(message);
            deletedByBatch.set(key, batch);
        }
        if (message.responseRoundId) {
            const key = `${message.sessionId}\u0000${message.responseRoundId}`;
            const round = deletedByRound.get(key) || [];
            round.push(message);
            deletedByRound.set(key, round);
        }
    }

    const changed = new Map<string, ChatMessage>();
    for (const [key, deletedBatch] of deletedByBatch) {
        const separatorIndex = key.indexOf("\u0000");
        const sessionId = key.slice(0, separatorIndex);
        const responseBatchId = key.slice(separatorIndex + 1);
        const remainingBatch = _messagesCache.filter(message =>
            message.sessionId === sessionId && message.responseBatchId === responseBatchId
        );
        const rawCarrier = remainingBatch.find(message => message.rawResponseText !== undefined)
            || deletedBatch.find(message => message.rawResponseText !== undefined);
        if (rawCarrier?.rawResponseText === undefined) continue;

        const assistantDeleted = [...deletedBatch].sort(compareChatMessages).filter(deleted =>
            deleted.role === "assistant"
            && deleted.mediaType !== "tool_notice"
            && deleted.mediaType !== "tool_result"
        );
        let nextRaw = rawCarrier.rawResponseText;
        let needsRebuild = remainingBatch.some(message => message.role === "assistant") && assistantDeleted.length > 0;
        for (const deleted of assistantDeleted) {
            const before = nextRaw;
            nextRaw = removeFirstExactResponsePart(nextRaw, deleted.content);
            if (nextRaw === before && rawTextStillContainsDeletedPart(nextRaw, deleted)) {
                needsRebuild = true;
            }
        }
        if (needsRebuild) {
            const rebuilt = rebuildEditableRawFromRemainingBatch(remainingBatch);
            if (rebuilt) nextRaw = rebuilt;
        }
        if (nextRaw === rawCarrier.rawResponseText) continue;

        for (const message of remainingBatch) {
            if (message.rawResponseText === undefined || message.rawResponseText === nextRaw) continue;
            changed.set(message.id, { ...message, rawResponseText: nextRaw });
        }
    }

    for (const [key, deletedRound] of deletedByRound) {
        const separatorIndex = key.indexOf("\u0000");
        const sessionId = key.slice(0, separatorIndex);
        const responseRoundId = key.slice(separatorIndex + 1);
        const remainingRound = _messagesCache.filter(message =>
            message.sessionId === sessionId && message.responseRoundId === responseRoundId
        );
        const editableCarrier = remainingRound.find(message => message.editableResponseText !== undefined)
            || deletedRound.find(message => message.editableResponseText !== undefined);
        if (editableCarrier?.editableResponseText === undefined) continue;

        let nextEditable = editableCarrier.editableResponseText;
        for (const deleted of [...deletedRound].sort(compareChatMessages)) {
            if (
                deleted.role !== "assistant"
                || deleted.mediaType === "tool_notice"
                || deleted.mediaType === "tool_result"
            ) continue;
            nextEditable = removeFirstExactResponsePart(nextEditable, deleted.content);
        }
        if (nextEditable === editableCarrier.editableResponseText) continue;

        for (const message of remainingRound) {
            if (message.editableResponseText === undefined || message.editableResponseText === nextEditable) continue;
            const current = changed.get(message.id) || message;
            changed.set(message.id, { ...current, editableResponseText: nextEditable });
        }
    }

    if (changed.size === 0) return;
    _messagesCache = _messagesCache.map(message => changed.get(message.id) || message);
    dbPutMessages([...changed.values()]);
}

function expandToolExecutionDeleteSet(messages: ChatMessage[]): ChatMessage[] {
    const toolExecutionIds = new Set(
        messages
            .map(message => message.toolExecutionId)
            .filter((id): id is string => !!id),
    );
    if (toolExecutionIds.size === 0) return messages;

    const messageIds = new Set(messages.map(message => message.id));
    const sessionIds = new Set(messages.map(message => message.sessionId));
    const expanded = [...messages];
    for (const message of _messagesCache) {
        if (
            messageIds.has(message.id)
            || !sessionIds.has(message.sessionId)
            || !message.toolExecutionId
            || !toolExecutionIds.has(message.toolExecutionId)
        ) continue;
        messageIds.add(message.id);
        expanded.push(message);
    }
    return expanded;
}

export function deleteChatMessage(messageId: string) {
    const targetMsg = _messagesCache.find(m => m.id === messageId);
    if (!targetMsg) return;
    const sessionId = targetMsg.sessionId;

    const deletedMessages = expandToolExecutionDeleteSet([targetMsg]);
    const deletedIds = new Set(deletedMessages.map(message => message.id));
    _messagesCache = _messagesCache.filter(message => !deletedIds.has(message.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds([...deletedIds]);

    // Recalculate the last message for the session to update the preview
    const lastMsg = getLastVisibleSessionMessage(sessionId);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    dispatchDeletedMessages(deletedMessages);
}

/** Delete a message and all messages after it in the same session. */
export function deleteChatMessagesFrom(messageId: string) {
    const targetMsg = _messagesCache.find(m => m.id === messageId);
    if (!targetMsg) return;
    const sessionId = targetMsg.sessionId;

    const deletedMessages = expandToolExecutionDeleteSet(
        _messagesCache.filter(m => m.sessionId === sessionId && compareChatMessages(m, targetMsg) >= 0),
    );
    const deletedIds = deletedMessages.map(m => m.id);
    const deletedIdSet = new Set(deletedIds);

    _messagesCache = _messagesCache.filter(m => !deletedIdSet.has(m.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds(deletedIds);

    const lastMsg = getLastVisibleSessionMessage(sessionId);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    dispatchDeletedMessages(deletedMessages);
}

export function deleteChatMessagesByIds(sessionId: string, messageIds: string[]): number {
    const targetIds = new Set(messageIds);
    if (targetIds.size === 0) return 0;

    const deletedMessages = expandToolExecutionDeleteSet(
        _messagesCache.filter(m => m.sessionId === sessionId && targetIds.has(m.id)),
    );
    const deletedIds = deletedMessages.map(m => m.id);
    if (deletedIds.length === 0) return 0;

    const deletedIdSet = new Set(deletedIds);
    _messagesCache = _messagesCache.filter(m => m.sessionId !== sessionId || !deletedIdSet.has(m.id));
    syncDeletedResponseBatchMetadata(deletedMessages);
    dbDeleteMessagesByIds(deletedIds);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    dispatchDeletedMessages(deletedMessages);
    return deletedIds.length;
}

export function editChatMessage(messageId: string, newContent: string) {
    const msgIdx = _messagesCache.findIndex(m => m.id === messageId);
    if (msgIdx !== -1) {
        _messagesCache[msgIdx] = { ..._messagesCache[msgIdx], content: newContent };
    invalidateSortedSessionMessageCache();
        dbPutMessage(_messagesCache[msgIdx]);

        const sessionId = _messagesCache[msgIdx].sessionId;
        const lastMsg = getLastVisibleSessionMessage(sessionId);

        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx !== -1 && lastMsg && sessions[sessIdx].lastMessageId === lastMsg.id) {
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            saveChatSessions(sessions);
        }
    }
}

export function retractChatMessage(messageId: string) {
    const msgIdx = _messagesCache.findIndex(m => m.id === messageId);
    if (msgIdx !== -1) {
        _messagesCache[msgIdx] = { ..._messagesCache[msgIdx], isRetracted: true };
    invalidateSortedSessionMessageCache();
        dbPutMessage(_messagesCache[msgIdx]);

        const sessionId = _messagesCache[msgIdx].sessionId;
        const lastMsg = getLastVisibleSessionMessage(sessionId);

        const sessions = loadChatSessions();
        const sessIdx = sessions.findIndex(s => s.id === sessionId);
        if (sessIdx !== -1 && lastMsg && sessions[sessIdx].lastMessageId === lastMsg.id) {
            sessions[sessIdx].lastMessagePreview = "撤回了一条消息";
            saveChatSessions(sessions);
        }
    }
}

export function clearChatSessionMessages(sessionId: string) {
    const deletedMessages = _messagesCache.filter(m => m.sessionId === sessionId);
    _messagesCache = _messagesCache.filter(m => m.sessionId !== sessionId);
    dbDeleteMessagesBySession(sessionId);

    // Update session to remove last message preview
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        sessions[sessIdx].lastMessageId = undefined;
        sessions[sessIdx].lastMessagePreview = "";
        saveChatSessions(sessions);
    }

    dispatchDeletedMessages(deletedMessages);
}

function dispatchDeletedMessages(messages: ChatMessage[]): void {
    if (typeof window === "undefined" || messages.length === 0) return;
    window.dispatchEvent(new CustomEvent(CHAT_MESSAGES_DELETED_EVENT, { detail: { messages } }));
    for (const message of messages) {
        emitChatPluginEvent("message.deleted", { id: message.id, sessionId: message.sessionId });
    }
}

export type ClearChatSessionToolHistoryResult = {
    deletedMessages: number;
    cleanedMessages: number;
};

function isToolHistoryMessage(msg: ChatMessage): boolean {
    return msg.role === "tool"
        || msg.mediaType === "tool_call"
        || msg.mediaType === "tool_result"
        || msg.mediaType === "tool_notice"
        || !!msg.nativeToolResult;
}

function hasNativeToolReplayMetadata(msg: ChatMessage): boolean {
    return msg.nativeToolCalls !== undefined
        || msg.nativeToolReasoning !== undefined
        || msg.nativeToolOpenRouterReasoningDetails !== undefined;
}

function hasVisibleMessagePayload(msg: ChatMessage): boolean {
    return !!msg.content.trim()
        || !!msg.mediaUrl
        || (!!msg.mediaType && msg.mediaType !== "tool_call" && msg.mediaType !== "tool_result" && msg.mediaType !== "tool_notice")
        || !!msg.statusPanel?.trim()
        || !!msg.innerMonologue?.trim()
        || !!msg.reasoningText?.trim()
        || !!msg.stateValues?.length;
}

export function clearChatSessionToolHistory(sessionId: string): ClearChatSessionToolHistoryResult {
    const sessionMessages = getSortedSessionMessages(sessionId);
    const deletedIds = new Set<string>();
    const cleanedMessages: ChatMessage[] = [];

    for (const msg of sessionMessages) {
        if (isToolHistoryMessage(msg)) {
            deletedIds.add(msg.id);
            continue;
        }

        if (!hasNativeToolReplayMetadata(msg)) continue;

        const cleaned: ChatMessage = { ...msg };
        delete cleaned.nativeToolCalls;
        delete cleaned.nativeToolReasoning;
        delete cleaned.nativeToolOpenRouterReasoningDetails;

        if (msg.role === "assistant" && !hasVisibleMessagePayload(cleaned)) {
            deletedIds.add(msg.id);
            continue;
        }

        cleanedMessages.push(cleaned);
    }

    if (deletedIds.size === 0 && cleanedMessages.length === 0) {
        return { deletedMessages: 0, cleanedMessages: 0 };
    }

    const cleanedById = new Map(cleanedMessages.map(msg => [msg.id, msg]));
    _messagesCache = _messagesCache
        .filter(msg => msg.sessionId !== sessionId || !deletedIds.has(msg.id))
        .map(msg => cleanedById.get(msg.id) || msg);

    if (deletedIds.size > 0) {
        syncDeletedResponseBatchMetadata(sessionMessages.filter(message => deletedIds.has(message.id)));
    }

    if (deletedIds.size > 0) dbDeleteMessagesByIds([...deletedIds]);
    if (cleanedMessages.length > 0) dbPutMessages(cleanedMessages);
    if (deletedIds.size > 0) reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    return { deletedMessages: deletedIds.size, cleanedMessages: cleanedMessages.length };
}

// ── CRUD for App Settings ─────────────────────
export function loadChatAppSettings(): ChatAppSettings {
    if (typeof window === "undefined") return DEFAULT_CHAT_APP_SETTINGS;
    try {
        const raw = kvGet(SETTINGS_KEY);
        return raw ? { ...DEFAULT_CHAT_APP_SETTINGS, ...JSON.parse(raw) } : DEFAULT_CHAT_APP_SETTINGS;
    } catch {
        return DEFAULT_CHAT_APP_SETTINGS;
    }
}

export function saveChatAppSettings(settings: ChatAppSettings) {
    if (typeof window === "undefined") return;
    kvSet(SETTINGS_KEY, JSON.stringify(settings));
    window.dispatchEvent(new CustomEvent(CHAT_APP_SETTINGS_UPDATED_EVENT, { detail: settings }));
}

// --- Follow-up schedule persistence (supports multiple sessions) ---

const FOLLOW_UP_SCHEDULES_KEY = "ai_phone_followup_schedules_v1";
registerKvMigration(SETTINGS_KEY);
registerKvMigration(FOLLOW_UP_SCHEDULES_KEY);

export type FollowUpSchedule = {
    sessionId: string;
    fireAt: number;   // timestamp (ms) when next follow-up should fire
    count: number;     // how many follow-ups already sent
    delaySec?: number; // actual computed delay (for {{delay}} prompt template)
};

export function loadAllFollowUpSchedules(): FollowUpSchedule[] {
    if (typeof window === "undefined") return [];
    try {
        const raw = kvGet(FOLLOW_UP_SCHEDULES_KEY);
        return raw ? JSON.parse(raw) as FollowUpSchedule[] : [];
    } catch { return []; }
}

function saveAllFollowUpSchedules(schedules: FollowUpSchedule[]): void {
    if (typeof window === "undefined") return;
    kvSet(FOLLOW_UP_SCHEDULES_KEY, JSON.stringify(schedules));
}

export function saveFollowUpSchedule(schedule: FollowUpSchedule): void {
    const all = loadAllFollowUpSchedules();
    const idx = all.findIndex(s => s.sessionId === schedule.sessionId);
    if (idx >= 0) all[idx] = schedule; else all.push(schedule);
    saveAllFollowUpSchedules(all);
}

export function loadFollowUpSchedule(sessionId: string): FollowUpSchedule | null {
    return loadAllFollowUpSchedules().find(s => s.sessionId === sessionId) || null;
}

export function clearFollowUpSchedule(sessionId: string): void {
    saveAllFollowUpSchedules(loadAllFollowUpSchedules().filter(s => s.sessionId !== sessionId));
}

/** Update the mediaData.status of a message (for red packet / transfer interactions). */
export function updateMessageMediaStatus(messageId: string, newStatus: "pending" | "opened" | "received" | "declined") {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        _messagesCache[idx] = { ..._messagesCache[idx], mediaData: { ..._messagesCache[idx].mediaData, status: newStatus } };
    invalidateSortedSessionMessageCache();
        dbPutMessage(_messagesCache[idx]);
    }
}

/** Update the full mediaData of a message (for group red packet claims, etc.). */
export function updateMessageMediaData(messageId: string, data: ChatMessage["mediaData"]) {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        _messagesCache[idx] = { ..._messagesCache[idx], mediaData: data };
    invalidateSortedSessionMessageCache();
        dbPutMessage(_messagesCache[idx]);
    }
}

export function updateMessageMediaUrl(messageId: string, mediaUrl: string) {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        _messagesCache[idx] = { ..._messagesCache[idx], mediaUrl };
    invalidateSortedSessionMessageCache();
        dbPutMessage(_messagesCache[idx]);
    }
}

/**
 * 语音合成结果落库：优先走内存缓存（当前会话可见时同步生效）；缓存里没有
 * （合成期间用户已切走会话）就直接读库改库——合成一次的音频绝不能丢，
 * 丢了就是下一次白花钱的重新合成。
 */
export async function persistMessageVoiceAudio(
    messageId: string,
    mediaUrl: string,
    synthesizedFromText: string,
): Promise<void> {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx !== -1) {
        const next = {
            ..._messagesCache[idx],
            mediaUrl,
            mediaData: { ..._messagesCache[idx].mediaData, synthesizedFromText },
        };
        _messagesCache[idx] = next;
    invalidateSortedSessionMessageCache();
        dbPutMessage(next);
        return;
    }
    try {
        const stored = await chatDb.messages.get(messageId);
        if (stored) {
            await chatDb.messages.put({
                ...stored,
                mediaUrl,
                mediaData: { ...stored.mediaData, synthesizedFromText },
            });
        }
    } catch (err) {
        console.warn("[ChatDB] persist voice audio failed:", err);
    }
}

export function updateChatMessage(
    messageId: string,
    patch: Partial<Pick<ChatMessage, "content" | "mediaType" | "mediaUrl" | "mediaData">>,
): ChatMessage | null {
    const idx = _messagesCache.findIndex(m => m.id === messageId);
    if (idx === -1) return null;

    _messagesCache[idx] = { ..._messagesCache[idx], ...patch };
    invalidateSortedSessionMessageCache();
    const updated = _messagesCache[idx];
    dbPutMessage(updated);

    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === updated.sessionId);
    if (sessIdx !== -1 && sessions[sessIdx].lastMessageId === updated.id) {
        sessions[sessIdx].lastMessagePreview = getChatMessagePreview(updated);
        sessions[sessIdx].updatedAt = updated.createdAt;
        saveChatSessions(sessions);
    }

    emitChatPluginEvent("message.updated", { id: messageId, patch });

    return updated;
}

function replacePhotoDirectiveDescription(
    text: string | undefined,
    oldDescription: string,
    nextDescription: string,
    nextUseReferenceImage?: boolean,
): string | undefined {
    const oldDesc = oldDescription.trim();
    const nextDesc = nextDescription.trim();
    // 原描述必须匹配到具体那一条照片标签才改：一条回复里可能有多张照片，
    // 放宽成"原描述为空也改"会把其它照片的描述一并覆盖。
    if (!text || !oldDesc || !nextDesc) return text;

    let changed = false;
    const withExplicitMode = text.replace(/\[照片[:：]\s*(使用参考图|不使用参考图)\s*[:：]\s*([^\]]+?)\]/g, (full, mode: string, desc: string) => {
        if (desc.trim() !== oldDesc) return full;
        const targetMode = nextUseReferenceImage !== undefined
            ? (nextUseReferenceImage ? "使用参考图" : "不使用参考图")
            : mode;
        if (targetMode === mode && desc.trim() === nextDesc) return full;
        changed = true;
        return `[照片:${targetMode}:${nextDesc}]`;
    });
    if (changed) return withExplicitMode;

    return text.replace(/\[照片[:：]\s*([^\]]+?)\]/g, (full, desc: string) => {
        if (desc.trim() !== oldDesc) return full;
        const targetMode = nextUseReferenceImage !== undefined
            ? (nextUseReferenceImage ? "使用参考图" : "不使用参考图")
            : undefined;
        const replacement = targetMode ? `[照片:${targetMode}:${nextDesc}]` : `[照片:${nextDesc}]`;
        if (replacement === full) return full;
        changed = true;
        return replacement;
    });
}

export function syncChatGeneratedImagePromptText(
    messageId: string,
    oldDescription: string,
    nextDescription: string,
    nextUseReferenceImage?: boolean,
): ChatMessage[] {
    const target = _messagesCache.find(m => m.id === messageId);
    if (!target) return [];

    const changed = new Map<string, ChatMessage>();
    const targetNextRaw = replacePhotoDirectiveDescription(target.rawResponseText, oldDescription, nextDescription, nextUseReferenceImage);
    const targetNextEditable = replacePhotoDirectiveDescription(target.editableResponseText, oldDescription, nextDescription, nextUseReferenceImage);

    if (target.rawResponseText && targetNextRaw && targetNextRaw !== target.rawResponseText && target.responseBatchId) {
        for (const msg of _messagesCache) {
            if (
                msg.sessionId === target.sessionId
                && msg.responseBatchId === target.responseBatchId
                && msg.rawResponseText === target.rawResponseText
            ) {
                changed.set(msg.id, { ...(changed.get(msg.id) || msg), rawResponseText: targetNextRaw });
            }
        }
    }

    if (target.editableResponseText && targetNextEditable && targetNextEditable !== target.editableResponseText && target.responseRoundId) {
        for (const msg of _messagesCache) {
            if (
                msg.sessionId === target.sessionId
                && msg.responseRoundId === target.responseRoundId
                && msg.editableResponseText === target.editableResponseText
            ) {
                changed.set(msg.id, { ...(changed.get(msg.id) || msg), editableResponseText: targetNextEditable });
            }
        }
    }

    if (changed.size === 0) return [];
    _messagesCache = _messagesCache.map(msg => changed.get(msg.id) || msg);
    const updatedMessages = [...changed.values()];
    dbPutMessages(updatedMessages);
    return updatedMessages;
}

/**
 * Replace a single message with multiple parsed parts (for rich media reprocessing).
 * Preserves the original timestamp and metadata; returns the new messages.
 */
export function replaceMessageWithParts(
    originalId: string,
    parts: { content: string; mediaType?: ChatMessage["mediaType"]; mediaData?: ChatMessage["mediaData"] }[],
): ChatMessage[] {
    const idx = _messagesCache.findIndex(m => m.id === originalId);
    if (idx === -1 || parts.length === 0) return [];

    const original = _messagesCache[idx];
    const baseOrder = getStableMessageOrder(original) ?? getNextMessageOrder(original.sessionId);

    // Remove original
    _messagesCache.splice(idx, 1);
    invalidateSortedSessionMessageCache();
    dbDeleteMessage(originalId);

    // Insert parsed parts at the same position, preserving timestamp
    const newMsgs: ChatMessage[] = [];
    for (let i = 0; i < parts.length; i++) {
        const newMsg: ChatMessage = {
            id: `${originalId}_p${i}`,
            sessionId: original.sessionId,
            role: original.role,
            content: parts[i].content,
            mediaType: parts[i].mediaType,
            origin: original.origin,
            mediaData: parts[i].mediaData,
            status: original.status,
            createdAt: original.createdAt,
            order: baseOrder + i * 0.001,
            responseBatchId: original.responseBatchId,
            rawResponseText: original.rawResponseText,
            responseRoundId: original.responseRoundId,
            editableResponseText: original.editableResponseText,
            statusPanel: i === 0 ? original.statusPanel : undefined,
            innerMonologue: i === 0 ? original.innerMonologue : undefined,
            reasoningText: i === 0 ? original.reasoningText : undefined,
            stateValues: i === 0 ? original.stateValues : undefined,
            freshStateValues: i === 0 ? original.freshStateValues : undefined,
            followUpIndex: original.followUpIndex,
            senderCharacterId: original.senderCharacterId,
            senderName: original.senderName,
        };
        _messagesCache.splice(idx + i, 0, newMsg);
    invalidateSortedSessionMessageCache();
        dbPutMessage(newMsg);
        newMsgs.push(newMsg);
    }

    reindexSessionMessageOrders(original.sessionId);
    const newIds = new Set(newMsgs.map(msg => msg.id));
    return getSortedSessionMessages(original.sessionId).filter(msg => newIds.has(msg.id));
}

export function replaceResponseBatchWithParts(
    sessionId: string,
    responseBatchId: string,
    rawResponseText: string,
    parts: { content: string; mediaType?: ChatMessage["mediaType"]; mediaData?: ChatMessage["mediaData"] }[],
    options?: {
        statusPanel?: string;
        statusRegionMode?: "custom";
        innerMonologue?: string;
        reasoningText?: string;
        stateValues?: StateValue[];
        freshStateValues?: StateValue[];
        /** 面板挂在第几条（缺省第 0 条；调用方跳过拍一拍/通话留痕这类不显示面板的消息） */
        metaPartIndex?: number;
        toolCallContent?: string;
    },
): ChatMessage[] {
    if (parts.length === 0) return [];

    const batchMessages = _loadAllMessages()
        .filter(m => m.sessionId === sessionId && m.responseBatchId === responseBatchId)
        .sort(compareChatMessages);
    if (batchMessages.length === 0) return [];

    const firstMessage = batchMessages[0];
    const baseOrder = getStableMessageOrder(firstMessage) ?? getNextMessageOrder(sessionId);
    const insertIdx = _messagesCache.findIndex(m => m.id === firstMessage.id);
    if (insertIdx === -1) return [];

    const deletedIds = batchMessages.map(m => m.id);
    _messagesCache = _messagesCache.filter(m => !deletedIds.includes(m.id));
    dbDeleteMessagesByIds(deletedIds);

    const baseTime = new Date(firstMessage.createdAt).getTime();
    const visibleMessages: ChatMessage[] = parts.map((part, index) => ({
        id: createMessageId(),
        sessionId,
        role: firstMessage.role,
        content: part.content,
        mediaType: part.mediaType,
        origin: firstMessage.origin,
        mediaData: part.mediaData,
        status: firstMessage.status,
        createdAt: new Date(baseTime + index).toISOString(),
        order: baseOrder + index * 0.001,
        responseBatchId,
        rawResponseText,
        responseRoundId: firstMessage.responseRoundId,
        editableResponseText: firstMessage.editableResponseText,
        // 云消息身份必须跟着走：丢了它，微信云同步下一轮会把原文当成「还没导入过」
        // 再导一遍，编辑后的版本和原文并存（编辑一次多一条）。
        cloudSync: firstMessage.cloudSync,
        statusPanel: index === (options?.metaPartIndex ?? 0) ? options?.statusPanel : undefined,
        statusRegionMode: index === (options?.metaPartIndex ?? 0) && options?.statusPanel ? options?.statusRegionMode : undefined,
        innerMonologue: index === (options?.metaPartIndex ?? 0) ? options?.innerMonologue : undefined,
        reasoningText: index === (options?.metaPartIndex ?? 0) ? options?.reasoningText : undefined,
        stateValues: index === (options?.metaPartIndex ?? 0) ? options?.stateValues : undefined,
        freshStateValues: index === (options?.metaPartIndex ?? 0) ? options?.freshStateValues : undefined,
        followUpIndex: firstMessage.followUpIndex,
        senderCharacterId: firstMessage.senderCharacterId,
        senderName: firstMessage.senderName,
    }));
    const toolCallContent = options?.toolCallContent?.trim();
    const toolCallMessage: ChatMessage | undefined = toolCallContent
        ? {
            id: createMessageId(),
            sessionId,
            role: "assistant",
            content: toolCallContent,
            mediaType: "tool_call",
            status: firstMessage.status,
            createdAt: new Date(baseTime + parts.length).toISOString(),
            order: baseOrder + parts.length * 0.001,
            responseBatchId,
            responseRoundId: firstMessage.responseRoundId,
            editableResponseText: firstMessage.editableResponseText,
            cloudSync: firstMessage.cloudSync,
            followUpIndex: firstMessage.followUpIndex,
            senderCharacterId: firstMessage.senderCharacterId,
            senderName: firstMessage.senderName,
        }
        : undefined;
    const newMessages = toolCallMessage ? [...visibleMessages, toolCallMessage] : visibleMessages;

    _messagesCache.splice(insertIdx, 0, ...newMessages);
    invalidateSortedSessionMessageCache();
    dbPutMessages(newMessages);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    dispatchResponseBatchReplaced(sessionId, newMessages, rawResponseText);
    return newMessages;
}

/**
 * 整批回复被编辑重建：这里不能走 CHAT_MESSAGE_PUSHED / CHAT_MESSAGES_DELETED
 * （前者会被当成新消息新建云端对象，后者会把云端原件删掉），所以单独发一个事件，
 * 由云同步侧「就地覆盖同一条云消息」。
 */
function dispatchResponseBatchReplaced(sessionId: string, messages: ChatMessage[], rawResponseText: string): void {
    if (typeof window === "undefined" || messages.length === 0) return;
    window.dispatchEvent(new CustomEvent(CHAT_RESPONSE_BATCH_REPLACED_EVENT, {
        detail: { sessionId, messages, rawResponseText },
    }));
}

export function replaceGroupResponseRound(
    sessionId: string,
    responseRoundId: string,
    editableResponseText: string,
    messages: Array<{
        content: string;
        mediaType?: ChatMessage["mediaType"];
        mediaData?: ChatMessage["mediaData"];
        rawResponseText?: string;
        responseBatchId?: string;
        statusPanel?: string;
        statusRegionMode?: "custom";
        innerMonologue?: string;
        reasoningText?: string;
        stateValues?: StateValue[];
        freshStateValues?: StateValue[];
        senderCharacterId?: string;
        senderName?: string;
    }>,
): ChatMessage[] {
    if (messages.length === 0) return [];

    const roundMessages = _loadAllMessages()
        .filter(m => m.sessionId === sessionId && m.responseRoundId === responseRoundId)
        .sort(compareChatMessages);
    if (roundMessages.length === 0) return [];

    const firstMessage = roundMessages[0];
    const baseOrder = getStableMessageOrder(firstMessage) ?? getNextMessageOrder(sessionId);
    const insertIdx = _messagesCache.findIndex(m => m.id === firstMessage.id);
    if (insertIdx === -1) return [];

    const deletedIds = roundMessages.map(m => m.id);
    _messagesCache = _messagesCache.filter(m => !deletedIds.includes(m.id));
    dbDeleteMessagesByIds(deletedIds);

    const baseTime = new Date(firstMessage.createdAt).getTime();
    const newMessages: ChatMessage[] = messages.map((msg, index) => ({
        id: createMessageId(),
        sessionId,
        role: firstMessage.role,
        content: msg.content,
        mediaType: msg.mediaType,
        origin: firstMessage.origin,
        mediaData: msg.mediaData,
        status: firstMessage.status,
        createdAt: new Date(baseTime + index).toISOString(),
        order: baseOrder + index * 0.001,
        responseBatchId: msg.responseBatchId,
        rawResponseText: msg.rawResponseText,
        responseRoundId,
        editableResponseText,
        cloudSync: firstMessage.cloudSync,
        statusPanel: msg.statusPanel,
        statusRegionMode: msg.statusRegionMode,
        innerMonologue: msg.innerMonologue,
        reasoningText: msg.reasoningText,
        stateValues: msg.stateValues,
        freshStateValues: msg.freshStateValues,
        followUpIndex: firstMessage.followUpIndex,
        senderCharacterId: msg.senderCharacterId,
        senderName: msg.senderName,
    }));

    _messagesCache.splice(insertIdx, 0, ...newMessages);
    invalidateSortedSessionMessageCache();
    dbPutMessages(newMessages);
    reindexSessionMessageOrders(sessionId);

    const lastMsg = getLastVisibleSessionMessage(sessionId);
    const sessions = loadChatSessions();
    const sessIdx = sessions.findIndex(s => s.id === sessionId);
    if (sessIdx !== -1) {
        if (lastMsg) {
            sessions[sessIdx].lastMessageId = lastMsg.id;
            sessions[sessIdx].lastMessagePreview = getChatMessagePreview(lastMsg);
            sessions[sessIdx].updatedAt = lastMsg.createdAt;
        } else {
            sessions[sessIdx].lastMessageId = undefined;
            sessions[sessIdx].lastMessagePreview = "";
        }
        saveChatSessions(sessions);
    }

    return newMessages;
}

/** Scan messages in reverse to find the most recent stateValues. */
export function getLatestStateValues(sessionId: string): StateValue[] {
    const msgs = loadChatMessages(sessionId);
    for (let i = msgs.length - 1; i >= 0; i--) {
        if (msgs[i].stateValues && msgs[i].stateValues!.length > 0) {
            return msgs[i].stateValues!;
        }
    }
    return [];
}

function getStateOwnerCharacterId(
    msg: Pick<ChatMessage, "sessionId" | "senderCharacterId" | "stateValues">,
    sessionsById: Map<string, ChatSession>,
): string | null {
    if (!msg.stateValues || msg.stateValues.length === 0) return null;
    if (msg.senderCharacterId) return msg.senderCharacterId;

    const session = sessionsById.get(msg.sessionId);
    if (!session || session.isGroup) return null;
    return resolveSessionCharacterId(session);
}

function isBeforeStateCutoff(
    msg: Pick<ChatMessage, "createdAt" | "id">,
    before?: Pick<ChatMessage, "createdAt" | "id">,
): boolean {
    if (!before) return true;
    const msgTime = getMessageTimeValue(msg);
    const beforeTime = getMessageTimeValue(before);
    if (msgTime !== beforeTime) return msgTime < beforeTime;
    return msg.id < before.id;
}

/** Scan all direct and group chat messages for a character's latest stateValues. */
export function getLatestCharacterStateValues(
    characterId: string,
    options?: { before?: Pick<ChatMessage, "createdAt" | "id"> },
): StateValue[] {
    if (!characterId) return [];
    const sessionsById = new Map(loadChatSessions().map(session => [session.id, session]));
    const candidates = _loadAllMessages()
        .filter(msg => {
            if (!isBeforeStateCutoff(msg, options?.before)) return false;
            return getStateOwnerCharacterId(msg, sessionsById) === characterId;
        })
        .sort((a, b) => {
            const timeDiff = getMessageTimeValue(b) - getMessageTimeValue(a);
            if (timeDiff !== 0) return timeDiff;
            return b.id.localeCompare(a.id);
        });

    return candidates[0]?.stateValues || [];
}
