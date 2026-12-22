// lib/short-term-assembler.ts
// Reads native app data (chat messages, moments posts/comments) and provides
// a unified timeline. Replaces the old ShortTermEvent IndexedDB approach.
// Used by: memory-bank-page (UI display), memory-summarizer (summarization input).

import { getSystemInstructionPromptContent, isReadingDiscussMessage, isSystemInstructionMessage, loadChatSessions, loadChatMessages, resolveSessionCharacterId, type ChatMessage } from "./chat-storage";
import { buildGroupAdminBracketText } from "./group-admin";
import { loadMomentPosts, loadMomentComments } from "./moments-storage";
import { loadCharacters } from "./character-storage";
import { resolveUserIdentity } from "./settings-storage";
import { loadMemoryConfig, loadMemoryConfigForCharacters } from "./memory-storage";
import type { MemoryConfig } from "./memory-types";
import { estimateTokens } from "./token-counter";
import { loadStoryProjectionEntries } from "./story-storage";
import { buildTwoLevelMomentThreads } from "./moments-comment-threading";
import { loadVnProjectionEntries } from "./vn-storage";
import { loadMapProjectionEntries, loadMapSharedProjectionEntries } from "./map-storage";
import { loadGameProjectionEntries } from "./game-storage";
import { loadDiaryEntries } from "./diary-entry-storage";
import { loadVirtualLifeState } from "./life/life-storage";
import { loadPhotoWallState } from "./photo-wall-storage";
import { loadMemoTimelineProjectionEntries } from "./memo-archive-storage";
import { asPlayerRecordSubject } from "./life/life-timeline-subject";
import { canSeeLifeSceneMessage } from "./life/life-scene-visibility";
import type { DiaryEntry, DiaryEntryBlock } from "./diary-entry-types";
import { loadNoteWallProjectionEntries } from "./notewall-memory";
import { loadXiaohongshuProjectionEntries } from "./xiaohongshu-memory";
import { formatXiaohongshuShareForPrompt } from "./chat-share";
import { loadBlackMarketTheaterProjectionEntries } from "./black-market-storage";
import { loadInterviewMagazineProjectionEntries } from "./interview-magazine-memory";
import { loadCoCreateProjectionEntries } from "./cocreate-memory";
import { stripStateAndInnerForPrompt } from "./prompt-sanitizer";
import { renderUserNameMacro } from "./user-macro";
import { loadChatOfflineProjectionEntries } from "./chat-offline-storage";
import { loadCheckPhoneProjectionEntries } from "./checkphone-storage";
import { formatShoppingPaymentRequestHistory } from "./shopping-payment-request";
import { loadCustomAppTimelineEntries } from "./custom-app-storage";
import {
    canCharacterSeeMomentPost,
    getVisibleMomentCommentsForCharacter,
    getVisibleMomentLikesForCharacter,
} from "./character-world-storage";
import {
    formatPromptEventLabel,
    formatPromptTimestamp,
    formatStoredPromptEventContent,
    resolvePromptTimeAware,
    type PromptTimestampOptions,
} from "./prompt-time";

function formatPhotoDirectiveForPrompt(msg: ChatMessage): string {
    const description = msg.mediaData?.label?.trim() || "图片";
    const mode = msg.mediaData?.useReferenceImage === true ? "使用参考图" : "不使用参考图";
    return `[照片:${mode}:${description}]`;
}

export type NativeTimelineEntry = {
    id: string;
    sourceApp: "chat" | "moments" | "story" | "vn" | "map" | "game" | "diary" | "xiaohongshu" | "interview_magazine" | "cocreate" | "checkphone" | "custom_app" | "photo_wall" | "memo" | "life" | "phone_widget" | "watch" | "global_watch";
    sourceDetail?: "direct" | "group" | "system" | "story" | "chat_offline" | "game" | "diary_entry" | "notewall" | "xiaohongshu" | "black_market_theater" | "interview_issue" | "interview_shared_issue" | "cocreate_project" | "checkphone" | "custom_app_event" | "life_shared_event" | "life_scene_message" | "photo_wall_creation" | "anonymous_qa"; // chat sub-type: 1:1 vs group chat vs system note
    authorType?: "user" | "character" | "npc"; // who authored this entry
    postAuthorType?: "user" | "character"; // for moments: who owns the parent post
    sessionId?: string;
    groupSessionId?: string; // for group chat: which group session
    groupName?: string;      // for group chat: display name of the group
    timestamp: string; // ISO date
    content: string;   // formatted content for display / summarization
    momentsMeta?: NativeMomentMeta;
    customAppId?: string;
    customAppName?: string;
    customAppLabel?: string;
    /** 生活现场房间 ID；用于调试和重复消除，不参与聊天室归属。 */
    lifeSceneId?: string;
    memoNoteId?: string;
};

export type NativeMomentComment = {
    id: string;
    author: string;
    content: string;
    createdAt: string;
    time: string;
    replyToCommentId?: string;
    replyToAuthorName?: string;
};

export type NativeMomentMeta = {
    author: string;
    content: string;
    location?: string;
    photoUrl?: string;
    photoDescription?: string;
    comments: NativeMomentComment[];
};

/** A single feature's recent data block for prompt injection. */
export type RecentBlock = {
    tag: string;     // XML tag name, e.g. "recent_chat"
    content: string; // formatted text (empty string = this block wraps the actual history)
};

export type UnifiedRecentItem =
    | {
        kind: "event";
        timestamp: string;
        sourceApp: NativeTimelineEntry["sourceApp"];
        sourceTag: string;
        text: string;
    }
    | {
        kind: "history";
        timestamp: string;
        historyIndex: number;
    };

function isPromptHiddenChatMessage(
    msg: Pick<ChatMessage, "mediaType" | "nativeToolResult" | "nativeToolCalls">,
    options?: { includeNativeToolHistory?: boolean },
): boolean {
    // 文本协议的 tool_call / tool_result 是正常上下文。只有原生工具轮的
    // 结构化残留按 includeNativeToolHistory 开关控制。
    return (msg.nativeToolCalls?.length && !options?.includeNativeToolHistory)
        || (msg.mediaType === "tool_result" && !!msg.nativeToolResult && !options?.includeNativeToolHistory)
        || msg.mediaType === "tool_notice"
        || msg.mediaType === "memory_write_request";
}

function renderCharacterMacro(text: string, charName?: string | null): string {
    const resolvedName = charName?.trim() || "角色";
    return String(text ?? "").replace(/\{\{\s*char\s*\}\}/gi, resolvedName);
}

function clipTimelineText(value: string, maxLength: number): string {
    const normalized = value.replace(/\s+/g, " ").trim();
    return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}...` : normalized;
}

function formatDiaryBlockForTimeline(block: DiaryEntryBlock): string {
    if (block.type === "paragraph" || block.type === "quote") return block.text;
    if (block.type === "correction") return block.replacement || block.text;
    if (block.type === "image") return block.caption || block.description;
    if (block.type === "todo") return [
        block.title,
        block.items.map(item => `${item.done ? "完成" : "待办"}:${item.text}`).join(" / "),
    ].filter(Boolean).join(" ");
    return "";
}

function formatDiaryEntryForTimeline(entry: DiaryEntry, timeAware: boolean, timestampOptions?: PromptTimestampOptions): string {
    const body = entry.blocks.map(formatDiaryBlockForTimeline).filter(Boolean).join(" ") || entry.body;
    const markers = Array.from(new Set([
        entry.mood,
        entry.weather,
        ...entry.tags,
    ].map(item => item.trim()).filter(Boolean))).slice(0, 4);
    const markerText = markers.length > 0 ? `（${markers.join(" / ")}）` : "";
    const title = entry.title.trim() || "未命名日记";
    const text = clipTimelineText(body || title, 900);
    return `${formatPromptEventLabel("日记", entry.createdAt, timeAware, timestampOptions)} ${entry.characterName}写了一篇日记《${title}》${markerText}：${text}`;
}

/**
 * Load a unified timeline of native app data for a character.
 * Aggregates chat messages and moments interactions into a single sorted list.
 *
 * @param characterId - The character to load data for
 * @param options.afterTimestamp - Only include entries after this ISO timestamp
 */
export function loadNativeTimeline(
    characterId: string,
    options?: {
        afterTimestamp?: string;
        userName?: string;
        appId?: import("./settings-types").ContentAppId;
        excludeOfflineSessionId?: string;
        excludeStorySessionId?: string;
        memoryTarget?: "short_term" | "long_term" | "core";
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
    }
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    const chars = loadCharacters();
    const userName = options?.userName ?? resolveUserIdentity(characterId, options?.appId)?.name ?? "用户";
    const charName = chars.find(c => c.id === characterId)?.name ?? "角色";
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const timestampOptions = options?.promptTimestampOptions;

    // ── Chat messages ──
    const sessions = loadChatSessions();
    // Include direct chat session AND group sessions where this character participates
    const session = sessions.find(s => !s.isGroup && resolveSessionCharacterId(s) === characterId);
    const groupSessions = sessions.filter(s => s.isGroup && s.participantIds?.includes(characterId));

    // Process group sessions
    for (const gs of groupSessions) {
        const messages = loadChatMessages(gs.id);
        for (const msg of messages) {
            if (msg.isRetracted) continue;
            if (isPromptHiddenChatMessage(msg)) continue;
            if (options?.afterTimestamp && msg.createdAt <= options.afterTimestamp) continue;

            let sender: string;
            if (msg.role === "user") sender = userName;
            else if (msg.role === "tool") sender = "工具";
            else if (isSystemInstructionMessage(msg)) sender = "系统指令";
            else if (msg.role === "system") continue; // skip system messages in group timeline
            else sender = msg.senderName || "未知";

            const msgLabel = formatPromptEventLabel(`群聊「${gs.groupName || "群聊"}」`, msg.createdAt, timeAware, timestampOptions);
            let content = stripStateAndInnerForPrompt(msg.content || "");

            // Action notifications: group format with names
            if (msg.mediaType === "accept_red_packet") content = `[${msg.mediaData?.claimer || ""}领取了${msg.mediaData?.owner || ""}的红包]`;
            else if (msg.mediaType === "decline_red_packet") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的红包]`;
            else if (msg.mediaType === "accept_transfer") content = `[${msg.mediaData?.claimer || ""}领取了${msg.mediaData?.owner || ""}的转账]`;
            else if (msg.mediaType === "decline_transfer") content = `[${msg.mediaData?.claimer || ""}退回了${msg.mediaData?.owner || ""}的转账]`;
            else if (msg.mediaType === "accept_payment_request") content = `[${msg.mediaData?.claimer || ""}接受了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "decline_payment_request") content = `[${msg.mediaData?.claimer || ""}拒绝了${msg.mediaData?.owner || ""}的代付]`;
            else if (msg.mediaType === "poke") content = `[${msg.mediaData?.pokeSender || ""}拍了拍${msg.mediaData?.pokeTarget || ""}]`;
            else if (msg.mediaType === "group_admin_notice" && msg.mediaData?.adminAction) {
                content = buildGroupAdminBracketText(
                    msg.mediaData.adminAction,
                    msg.mediaData.adminActorName || "",
                    msg.mediaData.adminTargetName || "",
                    msg.mediaData.adminMuteMinutes,
                );
            }
            // Represent rich media as text when content is empty
            else if (!content && msg.mediaType) {
                if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "贴纸"}]`;
                else if (msg.mediaType === "audio") content = `[语音条:${msg.mediaData?.label || "语音消息"}]`;
                else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
                else if (msg.mediaType === "red_packet") {
                    const cnt = msg.mediaData?.count;
                    content = cnt && cnt > 1
                        ? `[红包:${msg.mediaData?.amount ?? 0}:${cnt}:${msg.mediaData?.label || "恭喜发财"}]`
                        : `[红包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜发财"}]`;
                }
                else if (msg.mediaType === "transfer") {
                    const sn = msg.mediaData?.senderName;
                    const rn = msg.mediaData?.recipientName;
                    content = sn && rn
                        ? `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}:${sn}:${rn}]`
                        : `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}]`;
                }
                else if (msg.mediaType === "contact_card") {
                    content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "联系人"}]`;
                }
                else if (msg.mediaType === "family_card") {
                    content = `[亲属卡邀请:${msg.mediaData?.familyCardId || ""}:${msg.mediaData?.familyCardLabel || "亲属卡"}:每月额度¥${msg.mediaData?.familyCardMonthlyLimit || 0}:发卡方=${msg.mediaData?.familyCardIssuerType === "character" ? "角色" : "用户"}:状态=${msg.mediaData?.familyCardClaimStatus || "pending"}]`;
                }
                else if (msg.mediaType === "gift") {
                    const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "礼物";
                    content = msg.mediaData?.recipientName
                        ? `[礼物:${giftName}:${msg.mediaData.recipientName}]`
                        : `[礼物:${giftName}]`;
                }
                else if (msg.mediaType === "payment_request") content = formatShoppingPaymentRequestHistory({
                    amount: msg.mediaData?.amount,
                    amountLabel: msg.mediaData?.paymentRequestAmountLabel,
                    items: msg.mediaData?.paymentRequestItems,
                    itemsText: msg.mediaData?.paymentRequestItemsText,
                });
                else if (msg.mediaType === "music_share") content = `[音乐分享:${msg.mediaData?.musicTitle || ""}]`;
                else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
                    author: msg.mediaData?.xiaohongshuAuthor,
                    title: msg.mediaData?.xiaohongshuTitle,
                    body: msg.mediaData?.xiaohongshuBody,
                    description: msg.mediaData?.xiaohongshuDescription,
                });
                else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
            }

            if (!content.trim()) continue;

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "group",
                groupSessionId: gs.id,
                groupName: gs.groupName || "群聊",
                timestamp: msg.createdAt,
                content: `${msgLabel} ${sender}: ${content}`,
            });
        }
    }

    if (session) {
        const messages = loadChatMessages(session.id);
        for (const msg of messages) {
            if (msg.isRetracted) continue;
            if (isPromptHiddenChatMessage(msg)) continue;
            if (options?.afterTimestamp && msg.createdAt <= options.afterTimestamp) continue;

            const msgLabel = formatPromptEventLabel("私聊", msg.createdAt, timeAware, timestampOptions);

            if (msg.role === "system") {
                // UI-only notification — skip from prompt
                if (msg.mediaType === "music_notify") continue;
                if (msg.mediaType === "tool_notice") continue;
                if (msg.mediaType === "memory_write_request") continue;
                if (isSystemInstructionMessage(msg)) {
                    const instructionContent = getSystemInstructionPromptContent(msg.content || "");
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        // 内部备注/头像等事件明确进入私聊短期记忆；普通手动系统指令
                        // 仍保留 system 分类，避免改变已有记忆行为。
                        sourceDetail: msg.mediaData?.shortTermMemorySource === "anonymous_qa" ? "anonymous_qa" : msg.mediaData?.shortTermMemoryEvent ? "direct" : "system",
                        timestamp: msg.createdAt,
                        content: `${msgLabel} ${msg.mediaData?.shortTermMemorySource === "anonymous_qa" ? "[匿名提问箱]" : msg.mediaData?.shortTermMemoryEvent ? "[私聊事件]" : "[系统指令]"} ${instructionContent}`,
                    });
                    continue;
                }
                // Music not found — reformat for prompt
                if (msg.mediaType === "music_not_found") {
                    const mTitle = msg.mediaData?.musicTitle || "未知歌曲";
                    entries.push({
                        id: msg.id,
                        sourceApp: "chat",
                        sourceDetail: "system",
                        timestamp: msg.createdAt,
                        content: `${msgLabel} ${mTitle}未被检索到，播放失败`,
                    });
                    continue;
                }
                entries.push({
                    id: msg.id,
                    sourceApp: "chat",
                    sourceDetail: "system",
                    timestamp: msg.createdAt,
                    content: `${msgLabel} ${msg.content || ""}`,
                });
                continue;
            }

            const sender = msg.role === "user" ? userName : msg.role === "tool" ? "工具" : charName;
            let content = stripStateAndInnerForPrompt(msg.content || "");

            // Action notifications: always override content to bracket format (stored content is natural language for UI)
            if (msg.mediaType === "accept_red_packet") content = "[领取红包]";
            else if (msg.mediaType === "decline_red_packet") content = "[拒收红包]";
            else if (msg.mediaType === "accept_transfer") content = "[领取转账]";
            else if (msg.mediaType === "decline_transfer") content = "[拒收转账]";
            else if (msg.mediaType === "accept_payment_request") content = "[接受代付]";
            else if (msg.mediaType === "decline_payment_request") content = "[拒绝代付]";
            else if (msg.mediaType === "poke") content = `[我拍了拍${msg.mediaData?.pokeTarget || ""}]`;
            // Represent rich media as text when content is empty
            else if (!content && msg.mediaType) {
                if (msg.mediaType === "sticker") content = `[表情包:${msg.mediaData?.label || "贴纸"}]`;
                else if (msg.mediaType === "audio") content = `[语音条:${msg.mediaData?.label || "语音消息"}]`;
                else if (msg.mediaType === "image") content = formatPhotoDirectiveForPrompt(msg);
                else if (msg.mediaType === "red_packet") content = `[红包:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "恭喜发财"}]`;
                else if (msg.mediaType === "transfer") content = `[转账:${msg.mediaData?.amount ?? 0}:${msg.mediaData?.label || "转账"}]`;
                else if (msg.mediaType === "contact_card") {
                    content = `[名片:${msg.mediaData?.contactCardName || msg.mediaData?.label || "联系人"}]`;
                }
                else if (msg.mediaType === "family_card") {
                    content = `[亲属卡邀请:${msg.mediaData?.familyCardId || ""}:${msg.mediaData?.familyCardLabel || "亲属卡"}:每月额度¥${msg.mediaData?.familyCardMonthlyLimit || 0}:发卡方=${msg.mediaData?.familyCardIssuerType === "character" ? "角色" : "用户"}:状态=${msg.mediaData?.familyCardClaimStatus || "pending"}]`;
                }
                else if (msg.mediaType === "gift") {
                    const giftName = msg.mediaData?.giftName || msg.mediaData?.label || "礼物";
                    content = msg.mediaData?.recipientName
                        ? `[礼物:${giftName}:${msg.mediaData.recipientName}]`
                        : `[礼物:${giftName}]`;
                }
                else if (msg.mediaType === "payment_request") content = formatShoppingPaymentRequestHistory({
                    amount: msg.mediaData?.amount,
                    amountLabel: msg.mediaData?.paymentRequestAmountLabel,
                    items: msg.mediaData?.paymentRequestItems,
                    itemsText: msg.mediaData?.paymentRequestItemsText,
                });
                else if (msg.mediaType === "app_card") {
                    const appName = msg.mediaData?.appName || "APP";
                    const title = msg.mediaData?.appCardTitle || msg.mediaData?.label || "应用卡片";
                    const body = msg.mediaData?.appCardBody || msg.mediaData?.appCardSummary || msg.content;
                    content = body ? `[${appName}卡片:${title}]${body}` : `[${appName}卡片:${title}]`;
                }
                else if (msg.mediaType === "voice_call" || msg.mediaType === "video_call") content = `[我发起了${msg.mediaType === "voice_call" ? "语音" : "视频"}通话]`;
                else if (msg.mediaType === "location") content = `[位置:${msg.mediaData?.label || ""}]`;
                else if (msg.mediaType === "music_share") content = `[音乐分享:${msg.mediaData?.musicTitle || ""}]`;
                else if (msg.mediaType === "xiaohongshu_note_share") content = formatXiaohongshuShareForPrompt({
                    author: msg.mediaData?.xiaohongshuAuthor,
                    title: msg.mediaData?.xiaohongshuTitle,
                    body: msg.mediaData?.xiaohongshuBody,
                    description: msg.mediaData?.xiaohongshuDescription,
                });
                else if (msg.mediaType === "media_file") {
                    const ft = msg.mediaData?.fileType;
                    const label = msg.mediaData?.fileName || "文件";
                    if (ft === "image") content = `[工具生成的图片:${label}]`;
                    else if (ft === "audio") content = `[工具生成的音频:${label}]`;
                    else if (ft === "video") content = `[工具生成的视频:${label}]`;
                    else content = `[工具生成的文件:${label}]`;
                }
            }

            if (!content.trim()) continue;

            entries.push({
                id: msg.id,
                sourceApp: "chat",
                sourceDetail: "direct",
                timestamp: msg.createdAt,
                content: `${msgLabel} ${sender}: ${content}`,
            });
        }
    }

    // ── Moments posts & comments (grouped by post) ──
    // Each post + its comments become ONE timeline entry.
    const posts = loadMomentPosts();
    for (const post of posts) {
        if (!canCharacterSeeMomentPost(post, characterId)) continue;
        const isCharPost = post.authorId === characterId;
        const isUserPost = post.authorType === "user";
        const comments = getVisibleMomentCommentsForCharacter(post, characterId, loadMomentComments(post.id));
        const likes = getVisibleMomentLikesForCharacter(post, characterId, post.likes);
        const filteredComments = options?.afterTimestamp
            ? comments.filter(c => c.createdAt > options.afterTimestamp!)
            : comments;
        const filteredLikes = options?.afterTimestamp
            ? likes.filter(like => like.createdAt > options.afterTimestamp!)
            : likes;
        const didCharacterLike = filteredLikes.some(like => like.authorType === "character" && like.authorId === characterId);
        const didCharacterComment = filteredComments.some(comment => comment.authorType === "character" && comment.authorId === characterId);
        const wasCharacterRepliedTo = filteredComments.some(comment => comment.replyToAuthorType === "character" && comment.replyToAuthorId === characterId);
        if (!isCharPost && !isUserPost && !didCharacterLike && !didCharacterComment && !wasCharacterRepliedTo) continue;

        const postAuthor = post.authorType === "character"
            ? chars.find(ch => ch.id === post.authorId)
            : undefined;
        const authorName = isUserPost ? userName : (post.authorId === characterId ? charName : (postAuthor?.name ?? "某人"));
        const postAuthorType = isUserPost ? "user" as const : "character" as const;

        // Skip entire post if both post and all comments are before afterTimestamp
        if (options?.afterTimestamp && post.createdAt <= options.afterTimestamp && filteredComments.length === 0 && filteredLikes.length === 0) continue;
        const eventTimestamps = [post.createdAt, ...filteredComments.map(c => c.createdAt), ...filteredLikes.map(like => like.createdAt)]
            .filter(Boolean)
            .sort();
        const eventTimestamp = eventTimestamps[eventTimestamps.length - 1] || post.createdAt;

        // Build post line
        const postLabel = formatPromptEventLabel("朋友圈", post.createdAt, timeAware, timestampOptions);
        const locationPart = post.location ? ` 📍${post.location}` : "";
        const photoMode = post.photoUseReferenceImage === true ? "使用参考图" : "不使用参考图";
        const photoPart = post.photoDescription ? `，[照片:${photoMode}:${post.photoDescription}]` : "";
        const lines: string[] = [
            `${postLabel} ${authorName}发了一条动态："${post.content}"${photoPart}${locationPart}`,
        ];
        const structuredComments: NativeMomentComment[] = [];

        const resolveLikeName = (like: typeof filteredLikes[number]): string => {
            if (like.authorType === "user") return userName;
            if (like.authorId === characterId) return charName;
            if (like.authorType === "npc") return like.authorName || "未知";
            return chars.find(ch => ch.id === like.authorId)?.name ?? "未知";
        };

        const likeNames = filteredLikes.map(resolveLikeName).filter(Boolean);
        if (likeNames.length > 0) {
            lines.push(`♡ 点赞：${likeNames.join("，")}`);
        }

        // Resolve comment author name
        const resolveCommentName = (c: typeof filteredComments[number]): string => {
            if (c.authorType === "user") return userName;
            if (c.authorId === characterId) return charName;
            if (c.authorType === "npc") return c.authorName!;
            return chars.find(ch => ch.id === c.authorId)?.name ?? "未知";
        };
        // Resolve reply target name
        const resolveReplyTarget = (c: typeof filteredComments[number]): string | undefined => {
            if (!c.replyToAuthorId) return undefined;
            if (c.replyToAuthorName) return c.replyToAuthorName;
            if (c.replyToAuthorType === "user") return userName;
            if (c.replyToAuthorId === characterId) return charName;
            if (c.replyToAuthorType === "npc") {
                // Look up NPC name from the comment being replied to
                const targetComment = filteredComments.find(fc => fc.id === c.replyToCommentId);
                return targetComment?.authorName ?? c.replyToAuthorId;
            }
            return chars.find(ch => ch.id === c.replyToAuthorId)?.name ?? "未知";
        };

        // Build two-level threaded comment lines
        const threads = buildTwoLevelMomentThreads(filteredComments);
        for (const thread of threads) {
            const rootName = resolveCommentName(thread.root);
            const rootTs = timeAware ? formatPromptTimestamp(thread.root.createdAt, timestampOptions) : "";
            lines.push(`💬 ${rootTs ? `${rootTs} ` : ""}${rootName}评论："${thread.root.content}"`);
            for (const reply of thread.replies) {
                const replyName = resolveCommentName(reply);
                const replyTarget = resolveReplyTarget(reply);
                const replyTs = timeAware ? formatPromptTimestamp(reply.createdAt, timestampOptions) : "";
                lines.push(`  ↳ ${replyTs ? `${replyTs} ` : ""}${replyName}→${replyTarget || rootName}："${reply.content}"`);
            }
        }

        // Build structured comments for momentsMeta
        for (const comment of filteredComments) {
            const cName = resolveCommentName(comment);
            const replyToAuthorName = resolveReplyTarget(comment);
            structuredComments.push({
                id: comment.id,
                author: cName,
                content: comment.content,
                createdAt: comment.createdAt,
                time: formatPromptTimestamp(comment.createdAt, timestampOptions),
                replyToCommentId: comment.replyToCommentId,
                replyToAuthorName,
            });
        }

        entries.push({
            id: post.id,
            sourceApp: "moments",
            authorType: postAuthorType,
            postAuthorType,
            timestamp: eventTimestamp,
            content: lines.join("\n"),
            momentsMeta: {
                author: authorName,
                content: post.content,
                location: post.location,
                photoUrl: post.photoUrl,
                photoDescription: post.photoDescription,
                comments: structuredComments,
            },
        });
    }

    // ── Story projections ──
    const storyEntries = loadStoryProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
        userName,
        charName,
        memoryTarget: options?.memoryTarget,
        excludeSessionId: options?.excludeStorySessionId,
    });
    for (const storyEntry of storyEntries) {
        entries.push({
            id: storyEntry.id,
            sessionId: storyEntry.sessionId,
            sourceApp: "story",
            sourceDetail: "story",
            timestamp: storyEntry.timestamp,
            content: formatStoredPromptEventContent(storyEntry.content, {
                label: "事件",
                timestamp: storyEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Offline chat projections ──
    const offlineEntries = loadChatOfflineProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
        excludeSessionId: options?.excludeOfflineSessionId,
    });
    for (const offlineEntry of offlineEntries) {
        entries.push({
            id: offlineEntry.id,
            sourceApp: "chat",
            sourceDetail: "chat_offline",
            sessionId: offlineEntry.sessionId,
            groupSessionId: offlineEntry.groupSessionId,
            timestamp: offlineEntry.timestamp,
            content: formatStoredPromptEventContent(offlineEntry.content, {
                label: "事件",
                timestamp: offlineEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Black market theater projections ──
    const theaterEntries = loadBlackMarketTheaterProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const theaterEntry of theaterEntries) {
        entries.push({
            id: theaterEntry.id,
            sourceApp: "story",
            sourceDetail: "black_market_theater",
            timestamp: theaterEntry.timestamp,
            content: formatStoredPromptEventContent(theaterEntry.content, {
                label: "小剧场",
                timestamp: theaterEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── VN projections ──
    const vnEntries = loadVnProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const vnEntry of vnEntries) {
        entries.push({
            id: vnEntry.id,
            sourceApp: "vn",
            timestamp: vnEntry.timestamp,
            content: formatStoredPromptEventContent(vnEntry.content, {
                label: "事件",
                timestamp: vnEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Map adventure projections ──
    const mapEntries = loadMapProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const mapEntry of mapEntries) {
        entries.push({
            id: mapEntry.id,
            sourceApp: "map",
            timestamp: mapEntry.timestamp,
            content: formatStoredPromptEventContent(renderUserNameMacro(mapEntry.content, userName), {
                label: "跑团游戏",
                timestamp: mapEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // Multi-character adventure worlds are shared context, but still part of the
    // same recent timeline and should not ride a separate shared-memory channel.
    const sharedMapEntries = loadMapSharedProjectionEntries([characterId], {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const mapEntry of sharedMapEntries) {
        entries.push({
            id: mapEntry.id,
            sourceApp: "map",
            timestamp: mapEntry.timestamp,
            content: formatStoredPromptEventContent(renderUserNameMacro(mapEntry.content, userName), {
                label: "跑团游戏",
                timestamp: mapEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Game hall projections ──
    const gameEntries = loadGameProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const gameEntry of gameEntries) {
        entries.push({
            id: gameEntry.id,
            sourceApp: "game",
            sourceDetail: "game",
            authorType: "character",
            timestamp: gameEntry.timestamp,
            content: `${formatPromptEventLabel("小游戏", gameEntry.timestamp, timeAware, timestampOptions)} ${gameEntry.summary}`,
        });
    }

    // ── Diary entries ──
    const diaryEntries = loadDiaryEntries().filter(entry =>
        entry.characterId === characterId
        && (!options?.afterTimestamp || entry.createdAt > options.afterTimestamp)
    );
    for (const diaryEntry of diaryEntries) {
        entries.push({
            id: diaryEntry.id,
            sourceApp: "diary",
            sourceDetail: "diary_entry",
            authorType: "character",
            timestamp: diaryEntry.createdAt,
            content: formatDiaryEntryForTimeline(diaryEntry, timeAware, timestampOptions),
        });
    }

    // ── Note wall projections ──
    const noteWallEntries = loadNoteWallProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const noteWallEntry of noteWallEntries) {
        entries.push({
            id: noteWallEntry.id,
            sourceApp: "diary",
            sourceDetail: "notewall",
            authorType: "character",
            timestamp: noteWallEntry.timestamp,
            content: formatStoredPromptEventContent(noteWallEntry.content, {
                label: "便签墙",
                timestamp: noteWallEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Xiaohongshu projections ──
    const xiaohongshuEntries = loadXiaohongshuProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const xiaohongshuEntry of xiaohongshuEntries) {
        entries.push({
            id: xiaohongshuEntry.id,
            sourceApp: "xiaohongshu",
            sourceDetail: "xiaohongshu",
            authorType: "character",
            timestamp: xiaohongshuEntry.timestamp,
            content: formatStoredPromptEventContent(xiaohongshuEntry.content, {
                label: "小红书",
                timestamp: xiaohongshuEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Check phone projections ──
    const checkPhoneEntries = loadCheckPhoneProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const checkPhoneEntry of checkPhoneEntries) {
        const rendered = renderCharacterMacro(renderUserNameMacro(checkPhoneEntry.content, userName), charName);
        entries.push({
            id: checkPhoneEntry.id,
            sourceApp: "checkphone",
            sourceDetail: "checkphone",
            authorType: "user",
            timestamp: checkPhoneEntry.timestamp,
            content: formatStoredPromptEventContent(rendered, {
                label: "查手机",
                timestamp: checkPhoneEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Interview magazine projections ──
    const interviewEntries = loadInterviewMagazineProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const interviewEntry of interviewEntries) {
        entries.push({
            id: interviewEntry.id,
            sourceApp: "interview_magazine",
            sourceDetail: interviewEntry.shared ? "interview_shared_issue" : "interview_issue",
            authorType: "character",
            timestamp: interviewEntry.timestamp,
            content: formatStoredPromptEventContent(renderUserNameMacro(interviewEntry.content, userName), {
                label: "访谈",
                timestamp: interviewEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Co-create projections ──
    const cocreateEntries = loadCoCreateProjectionEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const cocreateEntry of cocreateEntries) {
        entries.push({
            id: cocreateEntry.id,
            sourceApp: "cocreate",
            sourceDetail: "cocreate_project",
            authorType: "character",
            sessionId: cocreateEntry.sessionId,
            timestamp: cocreateEntry.timestamp,
            content: formatStoredPromptEventContent(cocreateEntry.content, {
                label: "共创",
                timestamp: cocreateEntry.timestamp,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Custom app timeline events ──
    const customAppEntries = loadCustomAppTimelineEntries(characterId, {
        afterTimestamp: options?.afterTimestamp,
    });
    for (const customEntry of customAppEntries) {
        const label = customEntry.appLabel || customEntry.appName || "APP";
        const specialSource = customEntry.appId === "life" ? "life"
            : customEntry.appId === "photo_wall" ? "photo_wall"
            : customEntry.appId === "phone_widget" ? "phone_widget"
            : customEntry.appId === "watch" ? "watch"
            : customEntry.appId === "global_watch" ? "global_watch"
            : "custom_app";
        entries.push({
            id: customEntry.id,
            sourceApp: specialSource,
            sourceDetail: "custom_app_event",
            authorType: "user",
            timestamp: customEntry.createdAt,
            customAppId: customEntry.appId,
            customAppName: customEntry.appName,
            customAppLabel: label,
            content: formatStoredPromptEventContent(customEntry.summary, {
                label,
                timestamp: customEntry.createdAt,
                timeAware,
                timestampOptions,
            }),
        });
    }

    // ── Completed Photo Wall co-creation records: one event per saved creation session. ──
    const photoWall = loadPhotoWallState();
    const photoById = new Map(photoWall.photos.map(photo => [photo.id, photo]));
    for (const record of photoWall.creationRecords ?? []) {
        if (options?.afterTimestamp && record.createdAt <= options.afterTimestamp) continue;
        const linkedPhotos = record.photoIds.map(photoId => photoById.get(photoId)).filter(Boolean);
        // Public wall semantics: every saved creation is visible to every character.
        // Do not gate shared-wall history on photo-level share flags or author identity.
        const photoNames = linkedPhotos.map(photo => photo?.title).filter(Boolean).slice(0, 4);
        const summary = [record.authorName + "完成了一次照片墙共同创作", record.narrative, photoNames.length ? "关联照片：" + photoNames.join("、") : ""].filter(Boolean).join("；");
        entries.push({
            id: "photo_wall_creation:" + record.id,
            sourceApp: "photo_wall",
            sourceDetail: "photo_wall_creation",
            authorType: record.authorType,
            timestamp: record.createdAt,
            customAppId: "photo_wall",
            customAppName: "照片墙",
            customAppLabel: "共同创作",
            content: formatStoredPromptEventContent(renderUserNameMacro(summary, userName), {
                label: "照片墙共同创作", timestamp: record.createdAt, timeAware, timestampOptions,
            }),
        });
    }

    // ── Shared Life timeline (scene actions, whereabouts, schedules and tools) ──
    // Native chat, moments and diary content already has dedicated projections above.
    // Only add Life-specific events here to avoid duplicate memory injection.
    const lifeState = loadVirtualLifeState();
    const lifeSceneById = new Map(lifeState.scenes.map(scene => [scene.id, scene]));
    const sceneMessageIds = new Set(lifeState.sceneMessages.map(message => message.id));
    // 生活现场是限时群聊：每条现场消息按发送时的 visibleTo 快照投影。
    // 同场景在场角色都拿到同一条消息；不在场/加入之前的角色不会看到。
    for (const message of lifeState.sceneMessages) {
        const scene = lifeSceneById.get(message.sceneId);
        if (!scene || !canSeeLifeSceneMessage(message, scene, characterId)) continue;
        if (options?.afterTimestamp && message.createdAt <= options.afterTimestamp) continue;
        const action = message.action?.trim() ?? "";
        const dialogue = message.dialogue?.trim() ?? "";
        if (!action && !dialogue && !message.imageId) continue;
        const speaker = message.role === "player"
            ? "{{user}}"
            : (message.speakerName || (message.role === "system" ? "场景旁白" : "角色"));
        const speech = action && dialogue
            ? `（动作：${action}）说：“${dialogue}”`
            : action
                ? `（动作：${action}）`
                : dialogue
                    ? `说：“${dialogue}”`
                    : "分享了场景图片";
        entries.push({
            id: "life_scene_message:" + message.id,
            sourceApp: "life",
            sourceDetail: "life_scene_message",
            authorType: message.role === "player" ? "user" : message.role === "character" ? "character" : undefined,
            timestamp: message.createdAt,
            lifeSceneId: message.sceneId,
            content: formatStoredPromptEventContent(
                renderUserNameMacro(`[生活现场·${scene.locationName}] ${speaker}${speech}`, userName),
                { label: "生活现场", timestamp: message.createdAt, timeAware, timestampOptions },
            ),
        });
    }
    // Historical shared experiences remain visible even if the user temporarily disables
    // the Life engine; disabling the engine pauses new simulation, not stored memories.
    for (const fact of lifeState.memories ?? []) {
        if (!fact.participants.includes(characterId)) continue;
        if (options?.afterTimestamp && fact.occurredAt <= options.afterTimestamp) continue;
        entries.push({
            id: "life_shared_event:" + fact.id,
            sourceApp: "life",
            sourceDetail: "life_shared_event",
            authorType: "user",
            timestamp: fact.occurredAt,
            customAppId: "life",
            customAppName: "生活",
            customAppLabel: "共同经历",
            content: formatStoredPromptEventContent(renderUserNameMacro(fact.fact, userName), {
                label: "共同经历", timestamp: fact.occurredAt, timeAware, timestampOptions,
            }),
        });
    }
    if (lifeState.settings.enabled) {
        const characterSceneIds = new Set(
            lifeState.scenes
                .filter(scene => scene.participants.some(participant =>
                    participant.ownerType === "character" && participant.ownerId === characterId
                    // 只有“此刻仍在这个房间”的角色才能读场景级时间线；
                    // 曾经参与过的旧场景不能变成持续监听玩家行踪的通道。
                    && participant.activity !== "离开"
                ))
                .map(scene => scene.id)
        );
        const characterInvitationIds = new Set(
            lifeState.invitations
                .filter(invitation => invitation.characterId === characterId)
                .map(invitation => invitation.id)
        );
        for (const lifeEntry of lifeState.timeline ?? []) {
            if (options?.afterTimestamp && (lifeEntry.recordedAt ?? lifeEntry.occurredAt) <= options.afterTimestamp) continue;
            if (!["location", "scene", "action", "dialogue", "schedule", "tool", "system"].includes(lifeEntry.category)) continue;
            // sceneMessages 已是消息原文来源；timeline 中对应的对话/行动/旁白镜像跳过。
            if (lifeEntry.sourceId && sceneMessageIds.has(lifeEntry.sourceId)) continue;
            const belongsToCharacter = lifeEntry.actorId === characterId
                || (!!lifeEntry.sceneId && characterSceneIds.has(lifeEntry.sceneId))
                || (!!lifeEntry.sourceId && characterInvitationIds.has(lifeEntry.sourceId));
            if (!belongsToCharacter) continue;
            // 玩家自己的生活记录在角色记忆里用 {{user}} 做主语，避免第一人称“我”被当成角色自己的经历。
            const subject = asPlayerRecordSubject(lifeEntry, lifeState.settings.playerDisplayName);
            const title = clipTimelineText(subject.title, 180);
            const details = clipTimelineText(lifeEntry.details ?? "", 500);
            const label = lifeEntry.category === "dialogue" ? "共同场景对话"
                : lifeEntry.category === "action" ? "共同场景行动"
                : lifeEntry.category === "tool" ? "角色工具调用"
                : lifeEntry.category === "schedule" ? "日程变化"
                : lifeEntry.category === "location" ? "地点变化"
                : "生活记录";
            entries.push({
                id: "life:" + lifeEntry.id,
                sourceApp: "life",
                sourceDetail: "custom_app_event",
                authorType: lifeEntry.actorId === characterId ? "character" : "user",
                timestamp: lifeEntry.occurredAt,
                customAppId: "life",
                customAppName: "生活",
                customAppLabel: label,
                content: formatStoredPromptEventContent(
                    renderUserNameMacro([title, details].filter(Boolean).join("："), userName),
                    { label: "生活", timestamp: lifeEntry.occurredAt, timeAware, timestampOptions },
                ),
            });
        }
    }

    // Memo timeline contains metadata only; full note bodies stay inside the local archive.
    for (const memoEntry of loadMemoTimelineProjectionEntries(characterId)) {
        if (options?.afterTimestamp && memoEntry.timestamp <= options.afterTimestamp) continue;
        entries.push({
            id: memoEntry.id,
            sourceApp: "memo",
            memoNoteId: memoEntry.memoNoteId,
            timestamp: memoEntry.timestamp,
            content: memoEntry.content,
        });
    }

    // Sort by timestamp ascending
    entries.sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    return entries;
}

// Fixed order — lower = further from LLM output (appears higher in prompt)
const FEATURE_ORDER: Record<string, number> = { map: 0, game: 0.5, moments: 1, xiaohongshu: 1.5, checkphone: 1.7, story: 2, vn: 2, theater: 2.2, interview: 2.35, cocreate: 2.4, diary_entry: 2.45, notewall: 2.5, life_scene: 2.55, custom_app: 2.6, group_chat: 3, anonymous_qa: 3.8, chat: 4 };
// First-class app timelines share the custom-app prompt block and ordering.
const CUSTOM_APP_TIMELINE_SOURCES = new Set<string>([
    "custom_app", "photo_wall", "watch", "phone_widget", "life",
]);
// Map appId → XML tag name for the "current feature" wrapper
const FEATURE_TAG: Record<string, string> = {
    chat: "recent_chat",
    group_chat: "recent_group_chat",
    moments: "recent_moments",
    story: "recent_events",
    vn: "recent_events",
    adventure: "recent_game",
    game: "recent_game",
    diary: "recent_notewall",
    xiaohongshu: "recent_xiaohongshu",
    checkphone: "recent_checkphone",
    interview_magazine: "recent_interview",
    cocreate: "recent_cocreate",
};

function getFeatureTag(appId: string): string {
    return CUSTOM_APP_TIMELINE_SOURCES.has(appId) || appId.startsWith("custom_app:") ? "recent_custom_app" : FEATURE_TAG[appId] ?? FEATURE_TAG.chat;
}

function isChatOfflineEntry(entry: NativeTimelineEntry): boolean {
    return entry.sourceDetail === "chat_offline";
}

function formatCoReadingTimestamp(isoStr: string, timeAware: boolean, timestampOptions?: PromptTimestampOptions): string {
    if (!timeAware) return "";
    const ts = formatPromptTimestamp(isoStr, timestampOptions);
    return ts ? ts.replace("(", "（").replace(")", "）") : "";
}

function getReadingBookTitle(msg: ChatMessage, fallback = "当前书籍"): string {
    return msg.mediaData?.readingBookTitle?.trim() || fallback;
}

function buildCoReadingBoundaryEntries(
    history: ChatMessage[],
    params: { characterName: string; userName: string; timeAware: boolean; timestampOptions?: PromptTimestampOptions },
): NativeTimelineEntry[] {
    const entries: NativeTimelineEntry[] = [];
    let lastMode: "chat" | "reading" | null = null;
    let activeBookTitle = "";

    for (const msg of history) {
        if (msg.isRetracted) continue;
        if (isPromptHiddenChatMessage(msg)) continue;
        const mode = isReadingDiscussMessage(msg) ? "reading" : "chat";
        const bookTitle = mode === "reading" ? getReadingBookTitle(msg, activeBookTitle || "当前书籍") : activeBookTitle || "当前书籍";

        if (mode !== lastMode) {
            if (mode === "reading") {
                activeBookTitle = bookTitle;
                entries.push({
                    id: `coreading_start_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共读${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}开始了共读《${activeBookTitle}》`,
                });
            } else if (lastMode === "reading") {
                entries.push({
                    id: `coreading_end_${msg.id}`,
                    sourceApp: "chat",
                    sourceDetail: "direct",
                    sessionId: msg.sessionId,
                    timestamp: msg.createdAt,
                    content: `[共读${formatCoReadingTimestamp(msg.createdAt, params.timeAware, params.timestampOptions)}]${params.userName}和${params.characterName}结束了共读《${activeBookTitle || "当前书籍"}》`,
                });
            }
            lastMode = mode;
        }

        if (mode === "reading") activeBookTitle = bookTitle;
    }

    return entries;
}

/** Keep newest entries that fit within a token budget. */
function truncateTimelineByTokenBudget(
    entries: NativeTimelineEntry[],
    budget: number,
): NativeTimelineEntry[] {
    if (budget <= 0) return entries;
    let total = 0;
    for (let i = entries.length - 1; i >= 0; i--) {
        total += estimateTokens(entries[i].content) + 4;
        if (total > budget) return entries.slice(i + 1);
    }
    return entries;
}

/**
 * Drop timeline entries whose source app the user has switched off in
 * 记忆来源 settings. Applies to every consumer of the timeline — the
 * short-term context assembler as well as long-term summarization.
 */
export function filterTimelineByAllowedSources(
    entries: NativeTimelineEntry[],
    allowed?: MemoryConfig["shortTermAllowedSources"],
): NativeTimelineEntry[] {
    const rules = allowed ?? loadMemoryConfig().shortTermAllowedSources ?? {};
    return entries.filter(entry => {
        const source = entry.sourceApp;
        if (source === "chat") {
            // 匿名提问箱是独立的短期事件来源，不跟随普通聊天记录开关一起隐藏。
            if (entry.sourceDetail === "anonymous_qa") return true;
            if (entry.sourceDetail === "group") return rules.group_chat !== false;
            return rules.chat !== false;
        }
        if (source === "story") return rules.story !== false;
        if (source === "vn") return rules.vn !== false;
        if (source === "map") return rules.adventure !== false;
        return (rules as Record<string, boolean | undefined>)[source] !== false;
    });
}

/**
 * Unified interface for all modules to get short-term memory context.
 *
 * Returns `RecentBlock[]` + `truncatedHistory`.
 * All short-term content (timeline entries + history messages) is merged into one
 * timestamped pool and truncated from the oldest until total tokens ≤ shortTermTokenBudget.
 *
 * For history-style appIds, the current feature's block has empty content because
 * the actual content is the history turns (wrapped by the assembler).
 */
/** 按当前消费 APP 限制总注入条数；原始来源数据始终保留在各自存储中。 */
function limitTimelineForApp<T>(entries: T[], appId: string, limits?: Record<string, unknown>): T[] {
    const raw = limits?.[appId];
    const limit = typeof raw === "number" && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
    return limit ? entries.slice(-limit) : entries;
}

export function prepareShortTermContext(
    characterId: string,
    appId: string,
    options?: {
        userName?: string;
        history?: ChatMessage[];
        excludeGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        excludeStorySessionId?: string;
        includeNativeToolHistory?: boolean;
        includeDirectChatEntries?: boolean;
        /** 保留全部传入的 history（仅按预算裁剪时间线事件），用于线下原文/剧情完整原文模式。 */
        preserveHistory?: boolean;
        /** 覆盖本次统一短期 Token 预算；0 表示不限制（仍按各来源条数上限裁剪时间线）。 */
        budgetOverride?: number;
        /** false 时不读取任何 APP 时间线，仅保留本次显式传入的会话消息。 */
        includeTimeline?: boolean;
        /** 只读取该时间之后的跨应用最近事件；剧情分线用它隔离创建前的短期记忆。 */
        afterTimestamp?: string;
        /** false 时仅保留剧情 APP 时间线，不读取其他 APP 的相关事件。 */
        includeOtherApps?: boolean;
        /** false 时排除其他剧情分线写入公共时间线的事件（只影响 story）。 */
        includeStoryPublic?: boolean;
        memoryTarget?: "short_term" | "long_term" | "core";
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
        /** 仅保留最近 N 条时间线条目；0/未设置=沿用角色/APP 配置。 */
        timelineEntryLimit?: number;
    },
): {
    recentBlocks: RecentBlock[];
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
} {
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    let timeline: NativeTimelineEntry[] = options?.includeTimeline === false ? [] : loadNativeTimeline(characterId, {
        userName: options?.userName,
        appId: appId as import("./settings-types").ContentAppId,
        excludeOfflineSessionId: options?.excludeOfflineSessionId,
        excludeStorySessionId: options?.excludeStorySessionId,
        afterTimestamp: options?.afterTimestamp,
        memoryTarget: options?.memoryTarget,
        timeAware,
        promptTimestampOptions: options?.promptTimestampOptions,
    });

    if (options?.includeOtherApps === false) {
        timeline = timeline.filter((entry) => entry.sourceApp === "story");
    }
    if (options?.includeStoryPublic === false) {
        timeline = timeline.filter((entry) => entry.sourceApp !== "story");
    }
    const memConfig = loadMemoryConfig(characterId);
    timeline = filterTimelineByAllowedSources(timeline, memConfig.shortTermAllowedSources);
    // 生活共同经历摘要不再作为独立 prompt 块；现场消息已经按 visibleTo 进入时间线。
    // 记忆库 UI 仍然通过 loadNativeTimeline 读取这部分数据。
    timeline = timeline.filter(entry => entry.sourceDetail !== "life_shared_event");
    timeline = limitTimelineForApp(timeline, appId, memConfig.shortTermAppLimits as Record<string, unknown> | undefined);
    if (typeof options?.timelineEntryLimit === "number" && options.timelineEntryLimit > 0) {
        timeline = timeline.slice(-Math.floor(options.timelineEntryLimit));
    }

    // Activation context: 最近时间线事件 + 最近聊天/历史消息一起参与世界书关键词匹配与长期记忆检索；
    // 只取时间线会漏掉用户刚刚说的话，导致相关长期记忆召回不到、世界书不触发。
    const activationPool = [
        ...timeline.map(entry => ({ timestamp: entry.timestamp, content: entry.content })),
        ...(options?.history ?? [])
            .filter(message => !isPromptHiddenChatMessage(message, { includeNativeToolHistory: options?.includeNativeToolHistory }))
            .map(message => ({ timestamp: message.createdAt, content: stripStateAndInnerForPrompt(message.content || "") }))
            .filter(item => item.content.trim()),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const wbActivationContext = activationPool.slice(-10).map(item => {
        const content = item.content.trim();
        return content.length > 1500 ? `${content.slice(0, 1500)}…` : content;
    }).join("\n");
    const budget = typeof options?.budgetOverride === "number" ? options.budgetOverride : memConfig.shortTermTokenBudget;
    const currentTag = getFeatureTag(appId);
    const history = options?.history ?? [];
    // Offline/life callers often pass the online chat as `history`; keep those
    // messages once (in history) instead of injecting the same rows again as
    // `recent_chat`. This preserves the online-chat memory while avoiding the
    // duplicate block that used to over-weight old topics.
    const historyMessageIds = new Set(history.map(message => message.id));
    const characterName = loadCharacters().find(c => c.id === characterId)?.name ?? "角色";
    const wrapsCurrentHistory = appId === "chat" || appId === "group_chat" || appId === "story" || appId === "vn" || appId === "adventure";
    const skipDirectChatEntries = options?.includeDirectChatEntries === false || (appId === "chat" && !options?.includeDirectChatEntries);

    // ── Collect non-history entries per block ──
    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    // All moments-related entries now participate in the unified recent timeline.
    const momentsEntries = timeline.filter(e => e.sourceApp === "moments");
    if (momentsEntries.length > 0) {
        raw.push({ tag: "recent_moments", order: FEATURE_ORDER.moments, entries: momentsEntries });
    }

    const storyEntries = timeline.filter(e =>
        e.sourceApp === "story"
        && e.sourceDetail !== "black_market_theater"
        && !isChatOfflineEntry(e)
    );
    if (storyEntries.length > 0) {
        raw.push({ tag: "recent_events", order: FEATURE_ORDER.story, entries: storyEntries });
    }

    const theaterEntries = timeline.filter(e => e.sourceApp === "story" && e.sourceDetail === "black_market_theater");
    if (theaterEntries.length > 0) {
        raw.push({ tag: "recent_theater", order: FEATURE_ORDER.theater, entries: theaterEntries });
    }

    if (appId !== "vn") {
        const vnEntries = timeline.filter(e => e.sourceApp === "vn");
        if (vnEntries.length > 0) {
            raw.push({ tag: "recent_events", order: FEATURE_ORDER.vn, entries: vnEntries });
        }
    }

    // Map adventure projections — skip in adventure mode (already has full journal/stream context)
    if (appId !== "adventure") {
        const mapEventEntries = timeline.filter(e => e.sourceApp === "map");
        if (mapEventEntries.length > 0) {
            raw.push({ tag: "recent_game", order: FEATURE_ORDER.map, entries: mapEventEntries });
        }
    }

    const gameEventEntries = timeline.filter(e => e.sourceApp === "game");
    if (gameEventEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.game, entries: gameEventEntries });
    }

    const diaryEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "diary_entry");
    if (diaryEntries.length > 0) {
        raw.push({ tag: "recent_diary", order: FEATURE_ORDER.diary_entry, entries: diaryEntries });
    }

    const noteWallEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "notewall");
    if (noteWallEntries.length > 0) {
        raw.push({ tag: "recent_notewall", order: FEATURE_ORDER.notewall, entries: noteWallEntries });
    }

    const xiaohongshuEntries = timeline.filter(e => e.sourceApp === "xiaohongshu");
    if (xiaohongshuEntries.length > 0) {
        raw.push({ tag: "recent_xiaohongshu", order: FEATURE_ORDER.xiaohongshu, entries: xiaohongshuEntries });
    }

    const checkPhoneEntries = timeline.filter(e => e.sourceApp === "checkphone");
    if (checkPhoneEntries.length > 0) {
        raw.push({ tag: "recent_checkphone", order: FEATURE_ORDER.checkphone, entries: checkPhoneEntries });
    }

    const interviewEntries = timeline.filter(e => e.sourceApp === "interview_magazine");
    if (interviewEntries.length > 0) {
        raw.push({ tag: "recent_interview", order: FEATURE_ORDER.interview, entries: interviewEntries });
    }

    const cocreateEntries = timeline.filter(e => e.sourceApp === "cocreate");
    if (cocreateEntries.length > 0) {
        raw.push({ tag: "recent_cocreate", order: FEATURE_ORDER.cocreate, entries: cocreateEntries });
    }

    const lifeSceneEntries = timeline.filter(e => e.sourceDetail === "life_scene_message");
    if (lifeSceneEntries.length > 0) {
        raw.push({ tag: "recent_life_scene", order: FEATURE_ORDER.life_scene, entries: lifeSceneEntries });
    }

    const customAppEntries = timeline.filter(e => CUSTOM_APP_TIMELINE_SOURCES.has(e.sourceApp) && e.sourceDetail !== "life_scene_message");
    if (customAppEntries.length > 0) {
        raw.push({ tag: "recent_custom_app", order: FEATURE_ORDER.custom_app, entries: customAppEntries });
    }

    const groupChatEntries = timeline.filter(e =>
        e.sourceApp === "chat"
        && e.sourceDetail === "group"
        && e.groupSessionId !== options?.excludeGroupSessionId
    );
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    // Anonymous Q&A events remain individual timeline records, but use their own source tag.
    const anonymousQaEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "anonymous_qa");
    if (anonymousQaEntries.length > 0) {
        raw.push({ tag: "recent_anonymous_qa", order: FEATURE_ORDER.anonymous_qa, entries: anonymousQaEntries });
    }

    // Direct chat from timeline — skipped only when the current history already comes from chat/group_chat.
    // Also skip rows already present in `history` (offline/life callers pass online chat as history).
    if (!skipDirectChatEntries) {
        const chatEntries = timeline.filter(e =>
            e.sourceApp === "chat"
            && e.sourceDetail === "direct"
            && !historyMessageIds.has(e.id),
        );
        if (chatEntries.length > 0) {
            raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: chatEntries });
        }
    }

    const offlineGroupChatEntries = timeline.filter(e => isChatOfflineEntry(e) && e.groupSessionId);
    if (offlineGroupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: offlineGroupChatEntries });
    }

    // 线下摘要不在线上私聊的 history 里：默认聊天只跳过线上 direct 条目避免重复，
    // 必须保留线下 direct 摘要；只有调用方显式传 includeDirectChatEntries: false（如生活现场）
    // 时才把线上和线下 direct 一起排除。
    const offlineDirectChatEntries = options?.includeDirectChatEntries === false
        ? []
        : timeline.filter(e =>
            isChatOfflineEntry(e)
            && !e.groupSessionId
            && !historyMessageIds.has(e.id)
        );
    if (offlineDirectChatEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: offlineDirectChatEntries });
    }

    const coReadingEntries = buildCoReadingBoundaryEntries(history, {
        characterName,
        userName: options?.userName ?? "用户",
        timeAware,
        timestampOptions: options?.promptTimestampOptions,
    });
    if (coReadingEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: coReadingEntries });
    }

    // Sort blocks: by order ascending, current feature always last
    raw.sort((a, b) => {
        const aCur = a.tag === currentTag ? 1 : 0;
        const bCur = b.tag === currentTag ? 1 : 0;
        if (aCur !== bCur) return aCur - bCur;
        return a.order - b.order;
    });

    // ── Unified truncation: merge entries + history by timestamp, truncate from oldest ──
    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string; sourceTag: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, { entry: NativeTimelineEntry; sourceTag: string }>();
    for (const r of raw) {
        for (const e of r.entries) {
            entryMeta.set(e.id, { entry: e, sourceTag: r.tag });
            pool.push({ kind: "entry", timestamp: e.timestamp, tokens: estimateTokens(e.content) + 4, entryId: e.id, sourceTag: r.tag });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({ kind: "history", timestamp: history[i].createdAt, tokens: estimateTokens(history[i].content) + 4, msgIdx: i });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    // Truncate from oldest until within budget
    let total = pool.reduce((sum, p) => sum + p.tokens, 0);
    let startIdx = 0;
    const droppedEntryIds = new Set<string>();
    if (budget > 0) {
        if (options?.preserveHistory) {
            // 保留全部 history：Token 预算只用于时间线事件（从最旧事件开始裁剪），
            // history 本身不占事件预算，避免线下原文/剧情原文把线上记录全部挤掉。
            const historyTokens = pool.reduce((sum, item) => sum + (item.kind === "history" ? item.tokens : 0), 0);
            const entryBudgetTotal = budget + historyTokens;
            const entryIndices = pool
                .map((item, index) => item.kind === "entry" ? index : -1)
                .filter(index => index >= 0);
            for (const index of entryIndices) {
                if (total <= entryBudgetTotal) break;
                total -= pool[index].tokens;
                const item = pool[index];
                if (item.kind === "entry") droppedEntryIds.add(item.entryId);
            }
        } else {
            while (total > budget && startIdx < pool.length) {
                total -= pool[startIdx].tokens;
                startIdx++;
            }
        }
    }

    // Determine survivors
    const survivingEntryIds = new Set<string>();
    const survivingMsgIndices = new Set<number>();
    const firstSurvivorIndex = options?.preserveHistory ? 0 : startIdx;
    for (let i = firstSurvivorIndex; i < pool.length; i++) {
        const p = pool[i];
        if (p.kind === "entry") {
            if (!droppedEntryIds.has(p.entryId)) survivingEntryIds.add(p.entryId);
        } else {
            survivingMsgIndices.add(p.msgIdx);
        }
    }

    // Build truncated history (preserve original order)
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter(item => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    // Build recentBlocks from surviving entries
    const recentBlocks: RecentBlock[] = [];
    for (const r of raw) {
        const surviving = r.entries.filter(e => survivingEntryIds.has(e.id));
        if (surviving.length === 0) continue;
        recentBlocks.push({ tag: r.tag, content: surviving.map(e => e.content).join("\n\n") });
    }

    // History-style apps use an empty wrapper block around the real history turns.
    if (wrapsCurrentHistory && truncatedHistory.length > 0) {
        recentBlocks.push({ tag: currentTag, content: "" });
    }

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    for (let i = firstSurvivorIndex; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "entry") {
            if (droppedEntryIds.has(item.entryId)) continue;
            const meta = entryMeta.get(item.entryId);
            if (!meta) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: meta.entry.sourceApp,
                sourceTag: meta.sourceTag,
                text: meta.entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    return { recentBlocks, truncatedHistory, wbActivationContext, unifiedRecentItems };
}

function buildNativeTimelineKey(entry: NativeTimelineEntry): string {
    return [entry.sourceApp, entry.sourceDetail ?? "", entry.groupSessionId ?? "", entry.id].join(":");
}

export function prepareGroupShortTermContext(
    characterIds: string[],
    history: ChatMessage[],
    options?: {
        userName?: string;
        excludeGroupSessionId?: string;
        excludeOfflineSessionId?: string;
        includeNativeToolHistory?: boolean;
        preserveHistory?: boolean;
        budgetOverride?: number;
        timeAware?: boolean;
        promptTimestampOptions?: PromptTimestampOptions;
    },
): {
    truncatedHistory: ChatMessage[];
    wbActivationContext: string;
    unifiedRecentItems: UnifiedRecentItem[];
} {
    const uniqueCharacterIds = [...new Set(characterIds)];
    const timelineByKey = new Map<string, NativeTimelineEntry>();
    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const memConfig = loadMemoryConfigForCharacters(uniqueCharacterIds);
    const allowed = memConfig.shortTermAllowedSources ?? {};

    for (const characterId of uniqueCharacterIds) {
        let timeline = loadNativeTimeline(characterId, {
            userName: options?.userName,
            appId: "group_chat",
            excludeOfflineSessionId: options?.excludeOfflineSessionId,
            timeAware,
            promptTimestampOptions: options?.promptTimestampOptions,
        });
        timeline = filterTimelineByAllowedSources(timeline, allowed);
        timeline = timeline.filter(entry => entry.sourceDetail !== "life_shared_event");
        timeline = limitTimelineForApp(timeline, "group_chat", memConfig.shortTermAppLimits as Record<string, unknown> | undefined);
        for (const entry of timeline) {
            if (entry.sourceApp === "chat" && entry.sourceDetail === "group" && entry.groupSessionId === options?.excludeGroupSessionId) {
                continue;
            }
            timelineByKey.set(buildNativeTimelineKey(entry), entry);
        }
    }

    const timeline = [...timelineByKey.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const activationPool = [
        ...timeline.map(entry => ({ timestamp: entry.timestamp, content: entry.content })),
        ...history.filter(msg => msg.mediaType !== "tool_notice").map(msg => ({ timestamp: msg.createdAt, content: msg.content })),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
    const wbActivationContext = activationPool.slice(-10).map(item => {
        const content = item.content.trim();
        return content.length > 1500 ? `${content.slice(0, 1500)}…` : content;
    }).join("\n");

    const budget = typeof options?.budgetOverride === "number" ? options.budgetOverride : memConfig.shortTermTokenBudget;

    const raw: { tag: string; order: number; entries: NativeTimelineEntry[] }[] = [];

    const momentsEntries = timeline.filter(e => e.sourceApp === "moments");
    if (momentsEntries.length > 0) {
        raw.push({ tag: "recent_moments", order: FEATURE_ORDER.moments, entries: momentsEntries });
    }

    const storyEntries = timeline.filter(e =>
        e.sourceApp === "story"
        && e.sourceDetail !== "black_market_theater"
        && !isChatOfflineEntry(e)
    );
    if (storyEntries.length > 0) {
        raw.push({ tag: "recent_events", order: FEATURE_ORDER.story, entries: storyEntries });
    }

    const theaterEntries = timeline.filter(e => e.sourceApp === "story" && e.sourceDetail === "black_market_theater");
    if (theaterEntries.length > 0) {
        raw.push({ tag: "recent_theater", order: FEATURE_ORDER.theater, entries: theaterEntries });
    }

    const vnEntries = timeline.filter(e => e.sourceApp === "vn");
    if (vnEntries.length > 0) {
        raw.push({ tag: "recent_events", order: FEATURE_ORDER.vn, entries: vnEntries });
    }

    const mapEntries = timeline.filter(e => e.sourceApp === "map");
    if (mapEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.map, entries: mapEntries });
    }

    const gameEntries = timeline.filter(e => e.sourceApp === "game");
    if (gameEntries.length > 0) {
        raw.push({ tag: "recent_game", order: FEATURE_ORDER.game, entries: gameEntries });
    }

    const diaryEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "diary_entry");
    if (diaryEntries.length > 0) {
        raw.push({ tag: "recent_diary", order: FEATURE_ORDER.diary_entry, entries: diaryEntries });
    }

    const noteWallEntries = timeline.filter(e => e.sourceApp === "diary" && e.sourceDetail === "notewall");
    if (noteWallEntries.length > 0) {
        raw.push({ tag: "recent_notewall", order: FEATURE_ORDER.notewall, entries: noteWallEntries });
    }

    const xiaohongshuEntries = timeline.filter(e => e.sourceApp === "xiaohongshu");
    if (xiaohongshuEntries.length > 0) {
        raw.push({ tag: "recent_xiaohongshu", order: FEATURE_ORDER.xiaohongshu, entries: xiaohongshuEntries });
    }

    const checkPhoneEntries = timeline.filter(e => e.sourceApp === "checkphone");
    if (checkPhoneEntries.length > 0) {
        raw.push({ tag: "recent_checkphone", order: FEATURE_ORDER.checkphone, entries: checkPhoneEntries });
    }

    const interviewEntries = timeline.filter(e => e.sourceApp === "interview_magazine");
    if (interviewEntries.length > 0) {
        raw.push({ tag: "recent_interview", order: FEATURE_ORDER.interview, entries: interviewEntries });
    }

    const cocreateEntries = timeline.filter(e => e.sourceApp === "cocreate");
    if (cocreateEntries.length > 0) {
        raw.push({ tag: "recent_cocreate", order: FEATURE_ORDER.cocreate, entries: cocreateEntries });
    }

    const lifeSceneEntries = timeline.filter(e => e.sourceDetail === "life_scene_message");
    if (lifeSceneEntries.length > 0) {
        raw.push({ tag: "recent_life_scene", order: FEATURE_ORDER.life_scene, entries: lifeSceneEntries });
    }

    const customAppEntries = timeline.filter(e => CUSTOM_APP_TIMELINE_SOURCES.has(e.sourceApp) && e.sourceDetail !== "life_scene_message");
    if (customAppEntries.length > 0) {
        raw.push({ tag: "recent_custom_app", order: FEATURE_ORDER.custom_app, entries: customAppEntries });
    }

    const groupChatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "group");
    if (groupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: groupChatEntries });
    }

    const anonymousQaEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "anonymous_qa");
    if (anonymousQaEntries.length > 0) {
        raw.push({ tag: "recent_anonymous_qa", order: FEATURE_ORDER.anonymous_qa, entries: anonymousQaEntries });
    }

    const directChatEntries = timeline.filter(e => e.sourceApp === "chat" && e.sourceDetail === "direct");
    if (directChatEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: directChatEntries });
    }

    const offlineGroupChatEntries = timeline.filter(e => isChatOfflineEntry(e) && e.groupSessionId);
    if (offlineGroupChatEntries.length > 0) {
        raw.push({ tag: "recent_group_chat", order: FEATURE_ORDER.group_chat, entries: offlineGroupChatEntries });
    }

    const offlineDirectChatEntries = timeline.filter(e => isChatOfflineEntry(e) && !e.groupSessionId);
    if (offlineDirectChatEntries.length > 0) {
        raw.push({ tag: "recent_chat", order: FEATURE_ORDER.chat, entries: offlineDirectChatEntries });
    }

    type PoolItem =
        | { kind: "entry"; timestamp: string; tokens: number; entryId: string }
        | { kind: "history"; timestamp: string; tokens: number; msgIdx: number };

    const pool: PoolItem[] = [];
    const entryMeta = new Map<string, NativeTimelineEntry>();
    for (const block of raw) {
        for (const entry of block.entries) {
            const key = buildNativeTimelineKey(entry);
            entryMeta.set(key, entry);
            pool.push({
                kind: "entry",
                timestamp: entry.timestamp,
                tokens: estimateTokens(entry.content) + 4,
                entryId: key,
            });
        }
    }
    for (let i = 0; i < history.length; i++) {
        if (isPromptHiddenChatMessage(history[i], { includeNativeToolHistory: options?.includeNativeToolHistory })) continue;
        pool.push({
            kind: "history",
            timestamp: history[i].createdAt,
            tokens: estimateTokens(history[i].content) + 4,
            msgIdx: i,
        });
    }

    pool.sort((a, b) => a.timestamp.localeCompare(b.timestamp));

    let total = pool.reduce((sum, item) => sum + item.tokens, 0);
    let startIdx = 0;
    const droppedEntryIds = new Set<string>();
    if (budget > 0) {
        if (options?.preserveHistory) {
            const historyTokens = pool.reduce((sum, item) => sum + (item.kind === "history" ? item.tokens : 0), 0);
            const entryBudgetTotal = budget + historyTokens;
            const entryIndices = pool
                .map((item, index) => item.kind === "entry" ? index : -1)
                .filter(index => index >= 0);
            for (const index of entryIndices) {
                if (total <= entryBudgetTotal) break;
                total -= pool[index].tokens;
                const item = pool[index];
                if (item.kind === "entry") droppedEntryIds.add(item.entryId);
            }
        } else {
            while (total > budget && startIdx < pool.length) {
                total -= pool[startIdx].tokens;
                startIdx++;
            }
        }
    }

    const firstSurvivorIndex = options?.preserveHistory ? 0 : startIdx;
    const survivingMsgIndices = new Set<number>();
    for (let i = firstSurvivorIndex; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "history") {
            survivingMsgIndices.add(item.msgIdx);
        }
    }
    const truncatedHistoryWithOrigIdx = history
        .map((msg, idx) => ({ msg, idx }))
        .filter((item) => survivingMsgIndices.has(item.idx));
    const truncatedHistory = truncatedHistoryWithOrigIdx.map(item => item.msg);
    const historyIndexMap = new Map<number, number>();
    truncatedHistoryWithOrigIdx.forEach((item, idx) => {
        historyIndexMap.set(item.idx, idx);
    });

    const unifiedRecentItems: UnifiedRecentItem[] = [];
    for (let i = firstSurvivorIndex; i < pool.length; i++) {
        const item = pool[i];
        if (item.kind === "entry") {
            if (droppedEntryIds.has(item.entryId)) continue;
            const entry = entryMeta.get(item.entryId);
            if (!entry) continue;
            unifiedRecentItems.push({
                kind: "event",
                timestamp: item.timestamp,
                sourceApp: entry.sourceApp,
                sourceTag: entry.sourceDetail === "group" ? "recent_group_chat" : (
                    entry.sourceApp === "moments" ? "recent_moments" :
                        entry.sourceApp === "map" ? "recent_game" :
                            entry.sourceApp === "game" ? "recent_game" :
                                entry.sourceApp === "xiaohongshu" ? "recent_xiaohongshu" :
                                    entry.sourceApp === "checkphone" ? "recent_checkphone" :
                                        entry.sourceApp === "interview_magazine" ? "recent_interview" :
                                                entry.sourceApp === "cocreate" ? "recent_cocreate" :
                                                    CUSTOM_APP_TIMELINE_SOURCES.has(entry.sourceApp) ? "recent_custom_app" :
                                                        entry.sourceApp === "story" && entry.sourceDetail === "black_market_theater" ? "recent_theater" :
                                                            entry.sourceApp === "diary" && entry.sourceDetail === "diary_entry" ? "recent_diary" :
                                                                entry.sourceApp === "diary" && entry.sourceDetail === "notewall" ? "recent_notewall" :
                                                                    entry.sourceApp === "chat" && entry.sourceDetail === "anonymous_qa" ? "recent_anonymous_qa" :
                                                                    entry.sourceApp === "chat" ? "recent_chat" : "recent_events"
                ),
                text: entry.content,
            });
            continue;
        }

        const historyIndex = historyIndexMap.get(item.msgIdx);
        if (historyIndex === undefined) continue;
        unifiedRecentItems.push({
            kind: "history",
            timestamp: item.timestamp,
            historyIndex,
        });
    }

    return { truncatedHistory, wbActivationContext, unifiedRecentItems };
}

/**
 * Format timeline entries for the summarization pipeline.
 * Returns the formatted event text and time range.
 */
export function formatTimelineForSummarization(
    entries: NativeTimelineEntry[],
    options?: { timeAware?: boolean },
): { eventsText: string; earliest: string; latest: string; count: number } | null {
    if (entries.length === 0) return null;

    const timeAware = resolvePromptTimeAware(options?.timeAware);
    const eventsText = entries
        .map(e => `- ${timeAware ? e.content : formatStoredPromptEventContent(e.content, {
            label: "事件",
            timestamp: e.timestamp,
            timeAware,
        })}`)
        .join("\n");
    return {
        eventsText,
        earliest: entries[0].timestamp,
        latest: entries[entries.length - 1].timestamp,
        count: entries.length,
    };
}
