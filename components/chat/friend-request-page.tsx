"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, MessageSquare, Send, UserCheck, UserX } from "lucide-react";
import { loadCharacters } from "@/lib/character-storage";
import { loadChatContacts, type ChatSession } from "@/lib/chat-storage";
import { resolveUserIdentity } from "@/lib/settings-storage";
import {
    loadFriendRequestMaxRounds,
    loadFriendRequestThreads,
    markFriendRequestThreadRead,
    saveFriendRequestMaxRounds,
    type FriendRequestThread,
} from "@/lib/friend-request-storage";
import { acceptFriendRequest, rejectFriendRequest, sendFriendRequestUserReply } from "@/lib/friend-request-engine";
import { formatChatUiTime } from "@/lib/chat-time";
import { ChatFallbackAvatar } from "./chat-fallback-avatar";

type Props = {
    onBack: () => void;
    onOpenChat: (session: ChatSession) => void;
    initialThreadId?: string | null;
};

function threadStatusText(thread: FriendRequestThread, isFriend: boolean): string {
    if (isFriend || thread.status === "accepted") return "已是好友";
    if (thread.status === "abandoned") return "对方暂时没有再申请";
    if (thread.status === "rejected") return "已拒绝，可继续留言";
    return "等待你处理";
}

export function FriendRequestPage({ onBack, onOpenChat, initialThreadId = null }: Props) {
    const [threads, setThreads] = useState<FriendRequestThread[]>([]);
    const [selectedId, setSelectedId] = useState<string | null>(initialThreadId);
    const [replyText, setReplyText] = useState("");
    const [busy, setBusy] = useState<"" | "accept" | "reject" | "reply">("");
    const [maxRounds, setMaxRounds] = useState<number>(() => loadFriendRequestMaxRounds());
    const [notice, setNotice] = useState("");
    const scrollRef = useRef<HTMLDivElement | null>(null);

    const reload = useCallback(() => {
        const next = loadFriendRequestThreads();
        setThreads(next);
        return next;
    }, []);

    useEffect(() => {
        reload();
        const handler = () => reload();
        window.addEventListener("friend-requests-updated", handler);
        return () => window.removeEventListener("friend-requests-updated", handler);
    }, [reload]);

    useEffect(() => {
        if (!selectedId) return;
        markFriendRequestThreadRead(selectedId);
        reload();
    }, [selectedId, reload]);

    const characters = useMemo(() => loadCharacters(), []);
    const charById = useMemo(() => new Map(characters.map(character => [character.id, character])), [characters]);
    const contactIds = useMemo(() => new Set(loadChatContacts().map(contact => contact.characterId)), [threads]);
    const selected = selectedId ? threads.find(thread => thread.id === selectedId) || null : null;
    const selectedMessageCount = selected?.messages.length ?? 0;

    useEffect(() => {
        if (!selectedId || !scrollRef.current) return;
        scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }, [selectedMessageCount, selectedId]);

    const selectThread = (thread: FriendRequestThread) => {
        setNotice("");
        markFriendRequestThreadRead(thread.id);
        setSelectedId(thread.id);
        const next = reload();
        setThreads(next.map(item => item.id === thread.id ? { ...item, unreadCount: 0 } : item));
    };

    const handleAccept = async (thread: FriendRequestThread) => {
        if (busy) return;
        setBusy("accept");
        setNotice("");
        try {
            const session = await acceptFriendRequest(thread.id);
            const next = reload();
            setThreads(next);
            if (session) onOpenChat(session);
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "通过好友申请失败");
        } finally {
            setBusy("");
        }
    };

    const handleReject = async (thread: FriendRequestThread) => {
        if (busy) return;
        setBusy("reject");
        setNotice("");
        try {
            const updated = await rejectFriendRequest(thread.id);
            const next = reload();
            setThreads(next);
            if (updated && updated.status === "abandoned") setNotice("已达到申请次数上限，角色暂时不会再发申请。可以继续在留言里回复。");
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "拒绝申请失败");
        } finally {
            setBusy("");
        }
    };

    const handleSendReply = async () => {
        if (!selected || busy || !replyText.trim()) return;
        const text = replyText.trim();
        setReplyText("");
        setBusy("reply");
        setNotice("");
        try {
            await sendFriendRequestUserReply(selected.id, text);
            const next = reload();
            setThreads(next);
        } catch (error) {
            setNotice(error instanceof Error ? error.message : "留言发送失败");
        } finally {
            setBusy("");
        }
    };

    const saveRounds = (raw: string) => {
        const next = saveFriendRequestMaxRounds(Number(raw));
        setMaxRounds(next);
        setNotice(`好友申请次数上限已设为 ${next} 次`);
    };

    return (
        <div style={{ position: "fixed", inset: 0, zIndex: 2147483000, pointerEvents: "auto", background: "var(--c-page-body-bg, #fff)" }}>
            <div className="flex h-full flex-col">
                <div className="flex items-center gap-3 border-b border-[var(--c-border)] px-4 py-3">
                    <button
                        type="button"
                        aria-label="返回"
                        className="flex h-9 w-9 items-center justify-center rounded-full text-[var(--c-text-title)]"
                        onClick={() => {
                            if (selectedId) { setSelectedId(null); setReplyText(""); setNotice(""); reload(); }
                            else onBack();
                        }}
                    >
                        <ArrowLeft size={20} />
                    </button>
                    <div className="min-w-0 flex-1">
                        <div className="ts-17 font-semibold text-[var(--c-text-title)] truncate">
                            {selected ? (charById.get(selected.characterId)?.name || "新的朋友") : "新的朋友"}
                        </div>
                        {selected ? (
                            <div className="ts-12 text-[var(--c-text)] opacity-70">
                                {threadStatusText(selected, contactIds.has(selected.characterId))} · 第 {selected.round} 次申请
                            </div>
                        ) : null}
                    </div>
                    {selected && contactIds.has(selected.characterId) ? (
                        <button
                            type="button"
                            className="ui-btn ui-btn-outline py-1 px-3 ts-12"
                            onClick={() => {
                                const thread = selected;
                                void acceptFriendRequest(thread.id).then(session => { if (session) onOpenChat(session); });
                            }}
                        >
                            去聊天
                        </button>
                    ) : null}
                </div>

                {!selected ? (
                    <div className="flex-1 overflow-y-auto px-4 py-4">
                        <div className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-[var(--c-border)] px-3 py-2">
                            <div className="min-w-0">
                                <div className="ts-13 font-medium text-[var(--c-text-title)]">角色最多申请次数</div>
                                <div className="ts-11 text-[var(--c-text)] opacity-70">被拒绝后角色可再次发申请的次数上限（1–50）</div>
                            </div>
                            <input
                                type="number"
                                min={1}
                                max={50}
                                aria-label="好友申请次数上限"
                                className="input w-20 text-right"
                                value={maxRounds}
                                onChange={event => saveRounds(event.target.value)}
                            />
                        </div>
                        {notice ? <div className="mb-3 rounded-xl bg-[var(--c-input)] px-3 py-2 ts-12 text-[var(--c-text)]">{notice}</div> : null}
                        {threads.length === 0 ? (
                            <div className="py-10 text-center ts-14 text-[var(--c-text)] opacity-70">暂无好友申请。删除好友后，角色的好友申请和留言会出现在这里。</div>
                        ) : (
                            <div className="flex flex-col gap-2">
                                {threads.map(thread => {
                                    const char = charById.get(thread.characterId);
                                    const last = thread.messages[thread.messages.length - 1];
                                    const unread = thread.status === "pending" ? thread.unreadCount : 0;
                                    return (
                                        <button
                                            key={thread.id}
                                            type="button"
                                            onClick={() => selectThread(thread)}
                                            className="flex w-full items-center gap-3 rounded-2xl border border-[var(--c-border)] px-3 py-2.5 text-left"
                                        >
                                            <div className="h-11 w-11 shrink-0 overflow-hidden rounded-full bg-[var(--c-input)]">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                {char?.avatar ? <img src={char.avatar} alt="" className="h-full w-full object-cover" /> : <ChatFallbackAvatar className="rounded-full" />}
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex items-center justify-between gap-2">
                                                    <span className="ts-15 font-medium text-[var(--c-text-title)] truncate">{char?.name || "未知角色"}</span>
                                                    <span className="ts-11 text-[var(--c-text)] opacity-60 shrink-0">{formatChatUiTime(thread.updatedAt)}</span>
                                                </div>
                                                <div className="mt-0.5 flex items-center justify-between gap-2">
                                                    <span className="ts-12 text-[var(--c-text)] opacity-80 truncate">
                                                        {last ? `${last.from === "user" ? "我：" : last.from === "system" ? "" : ""}${last.text}` : "（暂无留言）"}
                                                    </span>
                                                    <span className="flex shrink-0 items-center gap-1">
                                                        {thread.status === "pending" ? <span className="ts-11 text-[#c2678f]">{threadStatusText(thread, contactIds.has(thread.characterId))}</span> : null}
                                                        {unread > 0 ? <span className="minimal-unread-count">{unread}</span> : null}
                                                        <ChevronRight size={15} className="opacity-50" />
                                                    </span>
                                                </div>
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ) : (
                    <>
                        <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
                            <div className="mx-auto flex max-w-[680px] flex-col gap-2.5">
                                {selected.messages.length === 0 ? (
                                    <div className="py-8 text-center ts-13 opacity-60">还没有留言</div>
                                ) : null}
                                {selected.messages.map(message => {
                                    const char = charById.get(selected.characterId);
                                    if (message.from === "system") {
                                        return (
                                            <div key={message.id} className="mx-auto rounded-full bg-[var(--c-input)] px-3 py-1 ts-11 text-[var(--c-text)] opacity-75">
                                                {message.text}
                                            </div>
                                        );
                                    }
                                    const mine = message.from === "user";
                                    return (
                                        <div key={message.id} className={`flex items-end gap-2 ${mine ? "flex-row-reverse" : "flex-row"}`}>
                                            <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full bg-[var(--c-input)]">
                                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                                {!mine && char?.avatar ? <img src={char.avatar} alt="" className="h-full w-full object-cover" /> : null}
                                                {mine ? <div className="flex h-full w-full items-center justify-center ts-12 font-semibold text-[var(--c-text-title)]">{resolveUserIdentity(selected.characterId, "chat")?.name?.slice(0, 1) || "我"}</div> : null}
                                            </div>
                                            <div className={`max-w-[76%] rounded-2xl px-3 py-2 ts-14 leading-6 whitespace-pre-wrap break-words ${mine ? "bg-[#d9ecff] text-[#173a5e]" : "bg-[var(--c-card,#fff)] text-[var(--c-text-title)] border border-[var(--c-border)]"}`}>
                                                {message.text}
                                                <div className={`mt-0.5 ts-10 opacity-50 ${mine ? "text-right" : ""}`}>{formatChatUiTime(message.createdAt)}</div>
                                            </div>
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {notice ? <div className="mx-4 mb-2 rounded-xl bg-[var(--c-input)] px-3 py-2 ts-12 text-[var(--c-text)]">{notice}</div> : null}

                        <div className="border-t border-[var(--c-border)] px-4 py-3">
                            <div className="mx-auto flex max-w-[680px] flex-col gap-2">
                                <div className="flex items-center gap-2">
                                    {!contactIds.has(selected.characterId) ? (
                                        <>
                                            <button
                                                type="button"
                                                disabled={Boolean(busy)}
                                                className="ui-btn ui-btn-success flex-1 py-1.5 px-3 ts-13"
                                                onClick={() => void handleAccept(selected)}
                                            >
                                                <UserCheck size={15} className="mr-1" />
                                                {busy === "accept" ? "处理中…" : "接受"}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={Boolean(busy) || selected.status === "abandoned"}
                                                className="ui-btn ui-btn-outline flex-1 py-1.5 px-3 ts-13"
                                                onClick={() => void handleReject(selected)}
                                            >
                                                <UserX size={15} className="mr-1" />
                                                {busy === "reject" ? "处理中…" : selected.status === "rejected" ? "再次拒绝" : "拒绝"}
                                            </button>
                                        </>
                                    ) : (
                                        <button
                                            type="button"
                                            className="ui-btn ui-btn-outline w-full py-1.5 px-3 ts-13"
                                            onClick={() => {
                                                void acceptFriendRequest(selected.id).then(session => { if (session) onOpenChat(session); });
                                            }}
                                        >
                                            <MessageSquare size={15} className="mr-1" /> 去私聊
                                        </button>
                                    )}
                                </div>
                                <div className="flex items-end gap-2">
                                    <textarea
                                        className="input min-h-[42px] flex-1 resize-none py-2 ts-14"
                                        rows={1}
                                        placeholder={contactIds.has(selected.characterId) ? "继续留言…" : "回复留言（还没加好友也可以直接回复）"}
                                        value={replyText}
                                        onChange={event => setReplyText(event.target.value)}
                                        onKeyDown={event => {
                                            if (event.key === "Enter" && !event.shiftKey) {
                                                event.preventDefault();
                                                void handleSendReply();
                                            }
                                        }}
                                    />
                                    <button
                                        type="button"
                                        aria-label="发送留言"
                                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#c2678f] text-white disabled:opacity-40"
                                        disabled={Boolean(busy) || !replyText.trim()}
                                        onClick={() => void handleSendReply()}
                                    >
                                        {busy === "reply" ? <span className="ts-11">…</span> : <Send size={17} />}
                                    </button>
                                </div>
                                <div className="ts-11 text-[var(--c-text)] opacity-65">
                                    对方可以多次发好友申请并留言；你也可以在未通过好友时直接在这里回复。接受或拒绝都不会删除这段留言历史。
                                </div>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </div>
    );
}
