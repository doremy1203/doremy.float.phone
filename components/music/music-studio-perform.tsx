"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";

import type { Character } from "@/lib/character-types";
import { downloadFile } from "@/lib/download-utils";
import { generateImageFromConfiguredApi } from "@/lib/image-generation-service";
import { HAIMIAN_CLONE_SCRIPT } from "@/lib/haimian-constants";
import { kvGet, kvRemove, kvSet } from "@/lib/kv-db";
import { PERFORMANCE_INSTRUMENTS, applyInstrumentPhrasing, parseNumberedScore, sanitizePerformanceNotes, writeCharacterSong, type PerformanceInstrument } from "@/lib/music-studio-ai";
import {
    downloadHaimianSong,
    getHaimianSongFileUrls,
    getHaimianTask,
    getHaimianVoiceStatus,
    importHaimianSongByLink,
    importHaimianSongByVid,
    listHaimianVoices,
    readHaimianSourceVid,
    readHaimianTaskPayload,
    readHaimianTaskLyrics,
    registerHaimianVoice,
    submitHaimianCover,
    submitHaimianOriginal,
    uploadHaimianAudio,
    type HaimianSong,
    type HaimianVoice,
} from "@/lib/music-studio-haimian";
import {
    HAIMIAN_PITCH_SHIFTS,
    HAIMIAN_SINGING_STYLES,
    buildCharacterVocalMood,
    buildHaimianCoverPrompt,
    buildHaimianOriginalPrompt,
    cleanHaimianLyrics,
    extractHaimianReferenceItem,
    normalizeLyricSectionTags,
} from "@/lib/music-studio-haimian-lyrics";
import {
    addStudioWork,
    listStudioWorks,
    loadStudioWorkAudio,
    loadStudioWorkCover,
    loadVoiceBindings,
    removeStudioWork,
    removeStudioWorkCover,
    saveStudioWorkCover,
    saveVoiceBinding,
    toMonoWavBlob,
    type StudioWork,
    type VoiceBinding,
} from "@/lib/music-studio-library";
import { generateSungSong, type SingingConfig } from "@/lib/music-studio-singing";
import { renderStudioWav } from "@/lib/music-studio-audio-export";
import { exportStudioMidi } from "@/lib/music-studio-midi-export";
import { STUDIO_INSTRUMENTS } from "@/lib/music-studio-engine";
import { loadStudioPerformances, removeStudioPerformance, saveStudioPerformance, type StudioPerformance } from "@/lib/music-studio-performances";
import { getNeteaseLyrics, searchNetease, type NeteaseSearchResult } from "@/lib/music-service";
import { syncWorkCoverToLibraryTrack } from "@/lib/music-studio-cover-sync";
import { loadApiConfigs, loadImageGenerationSettings } from "@/lib/settings-storage";
import { useMusicPlayerOptional } from "@/lib/music-context";
import { deleteTrack, getAudioDuration, loadAllTracks, saveTrack, type MusicTrack } from "@/lib/music-storage";
import { resolveVoiceConfig, synthesizeSpeech } from "@/lib/tts-service";

const COOKIE_KEY = "music-studio-haimian-config-v1";
const SINGING_CONFIG_KEY = "music-studio-singing-config-v1";
const PENDING_SONG_KEY = "music-studio-pending-song-v1";
const WRITING_MODEL_KEY = "music-studio-writing-model-v1";
const COVER_PROMPT_KEY = "music-studio-cover-prompt-v1";
const SINGING_PREFS_KEY = "music-studio-singing-prefs-v1";
/** 演唱页自己的草稿：切页/重开音乐 App 也不丢正在选的歌和歌词。 */
const SINGING_DRAFT_KEY = "music-studio-singing-draft-v1";
/** 教程实测：参考歌曲超过 5 分钟，平台会悄悄改成 AI 写歌，旋律全变。 */
const MAX_REFERENCE_SECONDS = 300;
const POLL_INTERVAL_MS = 10_000;
const POLL_ATTEMPTS = 42;
/** 离开工作室再回来，只要任务提交不到半小时就接着等。 */
const RESUME_WINDOW_MS = 30 * 60_000;
const MANUAL_STYLE_ID = "custom";

/** 网络抖动不算任务失败：任务还在海绵那边，记录要留着，恢复后能继续取成品。 */
function isTransientNetworkError(error: unknown): boolean {
    const text = error instanceof Error ? error.message : String(error ?? "");
    return /Failed to fetch|NetworkError|network|ECONN|timeout|超时|HTTP 5\d\d/i.test(text);
}

type Mode = "perform" | "cover" | "original";
type SongSource = "search" | "link" | "file";
type OriginalVoice = "unknown" | "female" | "male";
/** 已提交、还没把成品存回本机的生成任务。记在本机，中途离开页面回来还能接着等。 */
type PendingSong = {
    taskId: string;
    kind: StudioWork["kind"];
    title: string;
    note: string;
    character: { id: string; name: string };
    expectedSourceVid: string;
    /** 带时间戳的 LRC（翻唱）或纯歌词（原创），写进曲库给播放器滚动用。 */
    lyrics?: string;
    submittedAt: number;
};

type Props = {
    characters: Character[];
    selectedCharacterId: string;
    onSelectCharacter: (characterId: string) => void;
    songTitle: string;
    setSongTitle: (value: string) => void;
    lyrics: string;
    setLyrics: (value: string) => void;
    /** 原创灵感，和工程一起保存 */
    inspiration: string;
    setInspiration: (value: string) => void;
    performBusy: boolean;
    taTitle: string | null;
    /** 生成 TA 的独奏并跳到演奏页开弹。还没离开本页就失败时返回原因，显示在按钮下面。 */
    onPerform: (instrument: PerformanceInstrument, idea: string, bars?: number, apiConfigId?: string) => Promise<string | null>;
    onReplayTa: () => void;
    /** 留档变化时递增，用来刷新「TA 弹过的曲子」列表。 */
    performanceVersion: number;
    onPlayArchived: (performance: StudioPerformance) => void;
    onAddArchived: (performance: StudioPerformance) => void;
    /** 同一个组件在两处渲染：演奏页只要弹奏相关，演唱页只要翻唱 / 原创。 */
    section?: "perform" | "sing";
};

const STYLES = `
.ms-p-card{background:rgba(255,255,255,.8);border:1px solid rgba(166,145,174,.18);border-radius:18px;padding:14px;margin:12px 0;box-shadow:0 6px 22px rgba(74,52,83,.045)}
.ms-p-card>summary{cursor:pointer;color:#72567f;font-size:12px;font-weight:700}
.ms-p-row{display:flex;gap:8px;align-items:center;margin:8px 0}
.ms-p-input,.ms-p-area{width:100%;box-sizing:border-box;border:1px solid #e9e1ec;border-radius:11px;padding:10px 12px;color:#62566b;background:#fff;font-size:13px}
.ms-p-area{line-height:1.7;resize:vertical;font-size:12px}
.ms-p-seg{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px}
.ms-p-chips{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}
.ms-p-chip{border:1px solid #e9e1ec;background:#fff;border-radius:99px;padding:7px 12px;color:#72567f;font-size:12px}
.ms-p-chip[aria-pressed=true]{background:#8d6b9b;border-color:#8d6b9b;color:#fff}
.ms-p-song{display:flex;align-items:center;gap:8px;width:100%;text-align:left;border:1px solid #e9e1ec;background:#fff;border-radius:12px;padding:9px 11px;color:#62566b;font-size:12px;margin:6px 0}
.ms-p-song small{color:#9b8fa2;margin-left:auto;white-space:nowrap;font-size:10px}
.ms-p-song[aria-current=true]{background:#f4ecf7;border-color:#d8c4e0}
.ms-p-song[aria-busy=true]{background:#f4ecf7;border-color:#d8c4e0;color:#72567f;cursor:progress}
.ms-p-song[aria-busy=true] small{color:#8d6b9b;font-weight:600}
.ms-p-note{border-radius:10px;padding:9px 11px;background:#fff4e6;color:#8a6738;font-size:11px;line-height:1.6;margin-top:8px}
.ms-p-status{border-radius:11px;padding:11px;background:#f7f1f8;color:#806b88;font-size:11px;line-height:1.7;white-space:pre-wrap;margin-top:10px}
.ms-p-voice{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px}
.ms-p-tag{border-radius:99px;padding:5px 10px;background:#f0e8f3;color:#8b6d98;font-size:11px}
.ms-p-tag[data-ready=true]{background:#e4f2e6;color:#3f7a4c}
.ms-p-work{display:flex;flex-direction:column;gap:9px;border-top:1px solid #f0eaf2;padding:12px 0;font-size:12px;color:#62566b;min-width:0}
.ms-p-work-main{display:flex;align-items:center;gap:11px;width:100%;min-width:0}
.ms-p-work-info{flex:1;min-width:0;overflow-wrap:anywhere;line-height:1.45}
.ms-p-work-title{font-size:12px;font-weight:650;color:#55465f;line-height:1.45;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;overflow-wrap:anywhere}
.ms-p-work-meta{display:flex;flex-wrap:wrap;gap:3px 7px;margin-top:4px;color:#9b8fa2;font-size:10px;line-height:1.45}
.ms-p-work-cover{flex:0 0 auto;width:76px;height:76px;border:1px solid #e9e1ec;border-radius:12px;background:#f6eff8;color:#9a7ca6;font-size:9px;line-height:1.3;display:grid;place-items:center;overflow:hidden;padding:0}
.ms-p-work-cover img{width:100%;height:100%;object-fit:cover;display:block}
.ms-p-work-cover:disabled{opacity:.65}
.ms-p-work-actions{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;width:100%}
.ms-p-work-actions .ms-btn{min-width:0;padding:7px 3px!important;font-size:10px;white-space:nowrap}
.ms-p-divider{height:1px;background:#f0eaf2;margin:12px 0}
`;

function delay(ms: number): Promise<void> {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function errorMessage(error: unknown): string {
    return error instanceof Error && error.message ? error.message : "出了点问题，请再试一次。";
}

/** 海绵的报错原样转出来；登录类错误补一句该怎么办。 */
function haimianMessage(error: unknown): string {
    const text = errorMessage(error);
    if (!/登录|login/i.test(text)) return text;
    return `${text.replace(/[。.!！]?$/, "")}。Cookie 可能填错或过期了：重新登录 haimian.com，再复制一次完整的 Cookie。`;
}

/** 把平台失败原因翻成用户能照着做的一句话。 */
function describeFailure(payload: Record<string, unknown>): string {
    const detail = [payload.err_message, payload.message, payload.fail_reason, payload.status_msg]
        .find((value) => typeof value === "string" && value.trim());
    const text = typeof detail === "string" ? detail : "";
    if (/版权/.test(text)) return "这首歌的歌词触发了海绵的版权限制，换一首试试。";
    if (/特殊字符/.test(text)) return "歌词里有海绵不接受的字符，去掉行内多余空格和特殊符号再试。";
    if (/违规|30000502/.test(text)) return "演唱描述被海绵的内容审核拦下了，把「高级」里的唱法换成英文术语再试。";
    return `海绵这次没有生成成功${text ? `：${text}` : "。换一首歌或稍后再试。"}`;
}

async function coverDataUrlFor(work: StudioWork): Promise<string> {
    const blob = await loadStudioWorkCover(work);
    if (!blob) return "";
    return new Promise((resolve) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ""));
        reader.onerror = () => resolve("");
        reader.readAsDataURL(blob);
    });
}

function formatTime(ms: number): string {
    if (!ms) return "";
    const date = new Date(ms);
    return `${date.getMonth() + 1}月${date.getDate()}日 ${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function readPendingSong(): PendingSong | null {
    try {
        const raw = kvGet(PENDING_SONG_KEY);
        if (!raw) return null;
        const saved = JSON.parse(raw) as Partial<PendingSong>;
        if (typeof saved.taskId !== "string" || !saved.taskId || typeof saved.title !== "string") return null;
        if (saved.kind !== "cover" && saved.kind !== "original") return null;
        return {
            taskId: saved.taskId,
            kind: saved.kind,
            title: saved.title,
            note: String(saved.note || ""),
            character: { id: String(saved.character?.id || ""), name: String(saved.character?.name || "TA") },
            expectedSourceVid: String(saved.expectedSourceVid || ""),
            submittedAt: Number(saved.submittedAt) || 0,
        };
    } catch {
        return null;
    }
}

/** 读出本地音频的时长；读不出来（格式不支持）时返回 0，不拦着用户。 */
function readAudioDuration(file: File): Promise<number> {
    return new Promise((resolve) => {
        const url = URL.createObjectURL(file);
        const audio = new Audio();
        const done = (value: number) => {
            audio.removeAttribute("src");
            URL.revokeObjectURL(url);
            resolve(value);
        };
        audio.onloadedmetadata = () => done(Number.isFinite(audio.duration) ? audio.duration : 0);
        audio.onerror = () => done(0);
        audio.src = url;
    });
}

/** toMonoWavBlob 写出的是 44 字节头的标准 WAV，直接读采样率算时长。 */
function readWavDuration(blob: Blob): Promise<number> {
    return blob.slice(24, 44).arrayBuffer().then((buffer) => {
        const sampleRate = new DataView(buffer).getUint32(0, true);
        return sampleRate ? (blob.size - 44) / 2 / sampleRate : 0;
    });
}

const SECTION_TAGS = ["主歌", "预副歌", "副歌", "桥段"] as const;

export default function MusicStudioPerform({
    characters,
    selectedCharacterId,
    onSelectCharacter,
    songTitle,
    setSongTitle,
    lyrics,
    setLyrics,
    inspiration,
    setInspiration,
    performBusy,
    taTitle,
    onPerform,
    onReplayTa,
    performanceVersion,
    onPlayArchived,
    onAddArchived,
    section = "sing",
}: Props) {
    const isPerformSection = section === "perform";
    const character = characters.find((item) => item.id === selectedCharacterId) ?? characters[0];
    const musicPlayer = useMusicPlayerOptional();
    const [mode, setMode] = useState<Mode>(section === "perform" ? "perform" : "cover");
    const [loaded, setLoaded] = useState(false);
    const [performances, setPerformances] = useState<StudioPerformance[]>([]);
    const [exportingId, setExportingId] = useState("");
    const [scoreText, setScoreText] = useState("");
    const [scoreKey, setScoreKey] = useState("C");
    const [cookie, setCookie] = useState("");
    const [bindings, setBindings] = useState<Record<string, VoiceBinding>>({});
    /** 旧版所有角色共用一个 voice_id；没单独绑过音色的角色先沿用它。 */
    const [legacyVoiceId, setLegacyVoiceId] = useState("");
    const binding = character
        ? bindings[character.id] ?? (legacyVoiceId ? { voiceId: legacyVoiceId, title: "之前填写的音色", updatedAt: 0 } : undefined)
        : undefined;

    const [voicePanelOpen, setVoicePanelOpen] = useState(false);
    const [voices, setVoices] = useState<HaimianVoice[]>([]);
    const [voicesLoading, setVoicesLoading] = useState(false);
    const [previewingVoiceId, setPreviewingVoiceId] = useState("");
    const previewAudioRef = useRef<HTMLAudioElement | null>(null);
    const previewUrlRef = useRef("");
    const [voiceNote, setVoiceNote] = useState("");
    const [manualVoiceId, setManualVoiceId] = useState("");
    const [cloning, setCloning] = useState(false);
    const [cloneStatus, setCloneStatus] = useState("");
    const [settingsNote, setSettingsNote] = useState("");

    const [performInstrument, setPerformInstrument] = useState<PerformanceInstrument>("piano");
    const [performIdea, setPerformIdea] = useState("");
    const [performBars, setPerformBars] = useState(16);
    const [performNote, setPerformNote] = useState("");
    const [apiConfigs, setApiConfigs] = useState<Array<{ id: string; name?: string; defaultModel: string }>>([]);
    const [writingConfigId, setWritingConfigId] = useState("");

    const [songSource, setSongSource] = useState<SongSource>("search");
    const [searchQuery, setSearchQuery] = useState("");
    const [results, setResults] = useState<NeteaseSearchResult[]>([]);
    const [searching, setSearching] = useState(false);
    const [searchNote, setSearchNote] = useState("");
    const [importing, setImporting] = useState(false);
    const [importingSongId, setImportingSongId] = useState("");
    const [song, setSong] = useState<HaimianSong | null>(null);
    const [linkInput, setLinkInput] = useState("");
    const [coverLyrics, setCoverLyrics] = useState("");
    /** 原始 LRC（带时间戳），只用于播放器逐行滚动；提交给海绵仍用去掉时间戳的 coverLyrics。 */
    const [coverLrc, setCoverLrc] = useState("");
    const [coverAnchors, setCoverAnchors] = useState<string[]>([]);
    const [coverNote, setCoverNote] = useState("");
    const [manualItemId, setManualItemId] = useState("");
    const [manualReceipt, setManualReceipt] = useState("");

    const [originalStyle, setOriginalStyle] = useState("");
    const [writing, setWriting] = useState(false);

    const [singing, setSinging] = useState(false);
    const [status, setStatus] = useState("");
    const [styleId, setStyleId] = useState(HAIMIAN_SINGING_STYLES[0].id);
    const [styleText, setStyleText] = useState(HAIMIAN_SINGING_STYLES[0].text);
    const [pitchShift, setPitchShift] = useState("0");
    const [coverPromptDraft, setCoverPromptDraft] = useState("");
    const [coverPromptCustomized, setCoverPromptCustomized] = useState(false);
    const [originalVoice, setOriginalVoice] = useState<OriginalVoice>("unknown");

    const [works, setWorks] = useState<StudioWork[]>([]);
    const [coverUrls, setCoverUrls] = useState<Record<string, string>>({});
    const [coverBusyId, setCoverBusyId] = useState("");
    const [coverPreviewWorkId, setCoverPreviewWorkId] = useState("");
    const [coverUploadTargetId, setCoverUploadTargetId] = useState("");
    const coverUploadInputRef = useRef<HTMLInputElement>(null);
    const [playingId, setPlayingId] = useState("");
    const [playingUrl, setPlayingUrl] = useState("");
    const [confirmDeleteId, setConfirmDeleteId] = useState("");
    const [singingConfig, setSingingConfig] = useState<SingingConfig>({ apiKey: "", finetuneId: "", modelId: "music_v2_5", lengthMs: 120000 });
    const [fallbackBusy, setFallbackBusy] = useState(false);

    const fileInputRef = useRef<HTMLInputElement>(null);
    const settingsRef = useRef<HTMLDetailsElement>(null);
    const playUrlRef = useRef("");
    const resumeRef = useRef<PendingSong | null>(null);
    const [pendingJob, setPendingJob] = useState<PendingSong | null>(null);

    useEffect(() => {
        let savedCookie = "";
        try {
            const saved = JSON.parse(kvGet(COOKIE_KEY) || "{}") as { cookie?: string; voiceId?: string };
            if (typeof saved.cookie === "string") savedCookie = saved.cookie;
            if (typeof saved.voiceId === "string") setLegacyVoiceId(saved.voiceId);
        } catch { /* 配置读不出来就当没填过 */ }
        setCookie(savedCookie);
        setBindings(loadVoiceBindings());
        setWorks(listStudioWorks());
        // 写曲子可以单独指定模型：会长时间思考的模型常把额度花在推理上，写不出谱。
        setApiConfigs(loadApiConfigs().filter((config) => config.apiKey && config.defaultModel).map((config) => ({ id: config.id, name: config.name, defaultModel: config.defaultModel })));
        try {
            const savedModel = JSON.parse(kvGet(WRITING_MODEL_KEY) || "null") as { id?: string } | null;
            if (savedModel?.id) setWritingConfigId(savedModel.id);
        } catch { /* 没选过就跟随绑定 */ }
        try {
            const savedPrompt = JSON.parse(kvGet(COVER_PROMPT_KEY) || "null") as { custom?: boolean; text?: string } | null;
            if (savedPrompt?.custom && typeof savedPrompt.text === "string") {
                setCoverPromptDraft(savedPrompt.text);
                setCoverPromptCustomized(true);
            }
        } catch { /* 没改过就用自动生成 */ }
        try {
            const raw = kvGet(SINGING_CONFIG_KEY);
            if (raw) setSingingConfig((current) => ({ ...current, ...JSON.parse(raw) as Partial<SingingConfig> }));
        } catch { /* 沿用默认值 */ }
        try {
            const saved = JSON.parse(kvGet(SINGING_PREFS_KEY) || "null") as { styleId?: string; styleText?: string; pitchShift?: string; originalVoice?: OriginalVoice } | null;
            if (saved) {
                if (typeof saved.styleId === "string") setStyleId(saved.styleId);
                if (typeof saved.styleText === "string") setStyleText(saved.styleText);
                if (typeof saved.pitchShift === "string") setPitchShift(saved.pitchShift);
                if (saved.originalVoice === "unknown" || saved.originalVoice === "female" || saved.originalVoice === "male") setOriginalVoice(saved.originalVoice);
            }
        } catch { /* 没选过就用默认唱法 */ }
        if (!isPerformSection) {
            try {
                const raw = kvGet(SINGING_DRAFT_KEY);
                if (raw) {
                    const draft = JSON.parse(raw) as {
                        mode?: unknown; songSource?: unknown; song?: HaimianSong | null; linkInput?: unknown;
                        searchQuery?: unknown; coverLyrics?: unknown; coverLrc?: unknown; coverAnchors?: unknown;
                        coverNote?: unknown; manualItemId?: unknown; manualReceipt?: unknown; originalStyle?: unknown;
                    };
                    if (draft.mode === "cover" || draft.mode === "original") setMode(draft.mode);
                    if (draft.songSource === "search" || draft.songSource === "link" || draft.songSource === "file") setSongSource(draft.songSource);
                    if (draft.song && typeof draft.song === "object") setSong(draft.song);
                    if (typeof draft.linkInput === "string") setLinkInput(draft.linkInput);
                    if (typeof draft.searchQuery === "string") setSearchQuery(draft.searchQuery);
                    if (typeof draft.coverLyrics === "string") setCoverLyrics(draft.coverLyrics);
                    if (typeof draft.coverLrc === "string") setCoverLrc(draft.coverLrc);
                    if (Array.isArray(draft.coverAnchors)) setCoverAnchors(draft.coverAnchors.filter((item): item is string => typeof item === "string"));
                    if (typeof draft.coverNote === "string") setCoverNote(draft.coverNote);
                    if (typeof draft.manualItemId === "string") setManualItemId(draft.manualItemId);
                    if (typeof draft.manualReceipt === "string") setManualReceipt(draft.manualReceipt);
                    if (typeof draft.originalStyle === "string") setOriginalStyle(draft.originalStyle);
                }
            } catch { /* 草稿损坏就按空白页开始 */ }
        }
        const pending = readPendingSong();
        if (pending && Date.now() - pending.submittedAt < RESUME_WINDOW_MS) {
            setPendingJob(pending);
            // 有 Cookie 才自动接着等；没 Cookie 就留着记录，等用户填好再点继续。
            if (savedCookie.trim()) {
                resumeRef.current = pending;
                setSinging(true);
            }
        } else if (pending) {
            kvRemove(PENDING_SONG_KEY);
        }
        setLoaded(true);
    }, []);

    useEffect(() => {
        if (loaded) kvSet(COOKIE_KEY, JSON.stringify({ cookie, voiceId: legacyVoiceId }));
    }, [cookie, legacyVoiceId, loaded]);

    // 唱法/降调/原唱声部是长期偏好，下次打开演唱页直接沿用。
    useEffect(() => {
        if (!loaded) return;
        kvSet(SINGING_PREFS_KEY, JSON.stringify({ styleId, styleText, pitchShift, originalVoice }));
    }, [loaded, styleId, styleText, pitchShift, originalVoice]);

    // 演唱页草稿：选的歌、翻唱歌词/LRC、搜索词等，切页或重开 App 后接着用。
    useEffect(() => {
        if (!loaded || isPerformSection) return;
        try {
            kvSet(SINGING_DRAFT_KEY, JSON.stringify({
                mode, songSource, song, linkInput, searchQuery, coverLyrics, coverLrc, coverAnchors,
                coverNote, manualItemId, manualReceipt, originalStyle,
            }));
        } catch { /* 草稿保存失败不影响当前操作 */ }
    }, [loaded, isPerformSection, mode, songSource, song, linkInput, searchQuery, coverLyrics, coverLrc, coverAnchors, coverNote, manualItemId, manualReceipt, originalStyle]);
    // eslint-disable-next-line react-hooks/exhaustive-deps

    useEffect(() => () => {
        if (playUrlRef.current) URL.revokeObjectURL(playUrlRef.current);
        if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
    }, []);

    // 专辑封面存在媒体库里，列表只持有临时 object URL；作品或封面变化时重载。
    useEffect(() => {
        let disposed = false;
        const created: string[] = [];
        void (async () => {
            const entries = await Promise.all(works.map(async (work) => {
                if (!work.coverRef) return [work.id, ""] as const;
                const blob = await loadStudioWorkCover(work);
                if (!blob) return [work.id, ""] as const;
                const url = URL.createObjectURL(blob);
                created.push(url);
                return [work.id, url] as const;
            }));
            if (disposed) {
                created.forEach((url) => URL.revokeObjectURL(url));
                return;
            }
            setCoverUrls(Object.fromEntries(entries));
        })();
        return () => {
            disposed = true;
            created.forEach((url) => URL.revokeObjectURL(url));
        };
    }, [works]);

    /** 把工作室成品登记进音乐 App 的本地曲库（专辑记为「角色音乐工作室」），之后能进播放队列。 */
    const libraryTrackFor = useCallback(async (work: StudioWork, blob: Blob): Promise<MusicTrack> => {
        const id = `studio-${work.id}`;
        const existing = (await loadAllTracks()).find((track) => track.id === id);
        const workCoverUrl = await coverDataUrlFor(work);
        const coverUrl = existing?.coverManual && existing.coverUrl
            ? existing.coverUrl
            : (workCoverUrl || existing?.coverUrl);
        const lyricsForTrack = work.lyrics || (work.kind === "cover" ? coverLrc || coverLyrics : lyrics);
        if (existing) {
            const next: MusicTrack = {
                ...existing,
                ...(coverUrl ? { coverUrl } : {}),
                ...(lyricsForTrack ? { lyrics: lyricsForTrack } : {}),
            };
            const changed = next.coverUrl !== existing.coverUrl || next.lyrics !== existing.lyrics;
            if (changed) await saveTrack(next, blob);
            else await saveTrack(existing, blob);
            return next;
        }
        const track: MusicTrack = {
            id,
            title: work.title,
            artist: work.characterName || "TA",
            album: "角色音乐工作室",
            duration: await getAudioDuration(blob),
            coverUrl: coverUrl || undefined,
            lyrics: lyricsForTrack,
            liked: false,
            addedAt: new Date().toISOString(),
        };
        await saveTrack(track, blob);
        return track;
    }, [coverLrc, coverLyrics, lyrics]);

    const addWorkToLibrary = async (work: StudioWork) => {
        const blob = await loadStudioWorkAudio(work);
        if (!blob) {
            setStatus("这首作品的音频在本机找不到了，可能被清理过。");
            return;
        }
        await libraryTrackFor(work, blob);
        setStatus(`《${work.title}》已加入音乐 App 的本地曲库，专辑是「角色音乐工作室」。`);
    };

    /** 让角色按自己的形象和这首歌的信息设计一张方形专辑封面。 */
    const generateWorkCover = async (work: StudioWork) => {
        if (coverBusyId) return;
        const imageSettings = loadImageGenerationSettings();
        if (!imageSettings.enabled) {
            setStatus("请先在「系统设置 → 图像生成 API」启用并配置生图服务，再生成专辑封面。");
            return;
        }
        setCoverBusyId(work.id);
        setStatus(`正在让 ${work.characterName || "角色"} 设计《${work.title}》的专辑封面…`);
        try {
            const description = [
                `为角色「${work.characterName}」的${work.kind === "cover" ? "翻唱" : "原创"}歌曲《${work.title}》设计一张方形专辑封面插画。`,
                work.note ? `歌曲信息：${work.note}。` : "",
                 "构图适合作为音乐专辑封面，视觉中心明确，有完整的光影和氛围；不要出现任何文字、标题、logo 或水印。",
            ].filter(Boolean).join("\n");
            const result = await generateImageFromConfiguredApi({
                description,
                characterId: work.characterId,
                participantIds: [work.characterId],
                appId: "music-studio",
                storeInMediaCache: false,
            });
            if (!result) throw new Error("生图服务没有返回图片，请检查 API 配置和启用状态。");
            const saved = await saveStudioWorkCover(work.id, { blob: result.blob, mimeType: result.mimeType, prompt: result.prompt });
            if (!saved) throw new Error("这首作品已经不在列表里了。");
            await syncWorkCoverToLibraryTrack(saved);
            setWorks(listStudioWorks());
            setStatus(`《${work.title}》的专辑封面已生成。`);
        } catch (error) {
            setStatus("专辑封面生成失败：" + (error instanceof Error ? error.message : "请检查生图 API 配置。"));
        } finally {
            setCoverBusyId("");
        }
    };

    const previewWork = works.find((item) => item.id === coverPreviewWorkId) ?? null;

    const saveWorkCoverImage = async (work: StudioWork) => {
        const blob = await loadStudioWorkCover(work);
        if (!blob) {
            setStatus("封面文件在本机媒体库里找不到了。");
            return;
        }
        await downloadFile(blob, `${work.title.replace(/[\\/:*?"<>|]/g, "_")}-封面${blob.type.includes("jpeg") ? ".jpg" : ".png"}`);
    };

    const uploadWorkCoverImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        const work = works.find((item) => item.id === coverUploadTargetId);
        event.target.value = "";
        if (!file || !work) return;
        if (!file.type.startsWith("image/")) {
            setStatus("请选择图片文件。");
            return;
        }
        setCoverBusyId(work.id);
        try {
            const saved = await saveStudioWorkCover(work.id, {
                blob: file,
                mimeType: file.type || "image/jpeg",
                prompt: "用户上传的专辑封面",
                manual: true,
            });
            if (!saved) throw new Error("作品已不存在。");
            await syncWorkCoverToLibraryTrack(saved);
            setWorks(listStudioWorks());
            setStatus(`《${work.title}》的专辑封面已替换。`);
        } catch (error) {
            setStatus(error instanceof Error ? error.message : "封面替换失败。");
        } finally {
            setCoverBusyId("");
            setCoverUploadTargetId("");
        }
    };

    const deleteWorkCoverImage = async (work: StudioWork) => {
        if (!window.confirm(`删除《${work.title}》的专辑封面？作品和音频不会删除。`)) return;
        const updated = await removeStudioWorkCover(work.id);
        if (updated) await syncWorkCoverToLibraryTrack(updated);
        setWorks(listStudioWorks());
        setCoverPreviewWorkId("");
        setStatus("专辑封面已删除，作品音频保留。");
    };

    const playWork = useCallback(async (work: StudioWork) => {
        const blob = await loadStudioWorkAudio(work);
        if (!blob) {
            setStatus("这首作品的音频在本机找不到了，可能被清理过。");
            return;
        }
        // 优先交给音乐 App 的主播放器：会出现在底部迷你播放器和播放队列里，而不是只在页内响。
        if (musicPlayer) {
            try {
                const track = await libraryTrackFor(work, blob);
                musicPlayer.playTrack(track);
                setPlayingId(work.id);
                setStatus(`《${work.title}》已交给音乐播放器，可以在曲库里找到它。`);
                return;
            } catch { /* 播放器不可用时回退到页内播放 */ }
        }
        if (playUrlRef.current) URL.revokeObjectURL(playUrlRef.current);
        playUrlRef.current = URL.createObjectURL(blob);
        setPlayingId(work.id);
        setPlayingUrl(playUrlRef.current);
    }, [libraryTrackFor, musicPlayer]);

    const waitForSong = useCallback(async (taskId: string, expectedSourceVid: string): Promise<{ vid: string; lyrics?: string }> => {
        for (let attempt = 0; attempt < POLL_ATTEMPTS; attempt += 1) {
            await delay(POLL_INTERVAL_MS);
            const task = await getHaimianTask(cookie, taskId);
            const payload = readHaimianTaskPayload(task);
            const vid = typeof payload.vid === "string" ? payload.vid : "";
            const progress = Number(payload.progress ?? 0);
            const taskStatus = Number(task.status);
            if (taskStatus === 3 || (vid && progress >= 100)) {
                // status=3 既可能是完成，也可能是失败；没有 vid 时必须把海绵的真实原因带出来，
                // 否则版权/内容审核失败会被误报成“没有返回成品”。
                if (!vid) throw new Error(describeFailure(payload));
                const actualSourceVid = readHaimianSourceVid(task);
                if (expectedSourceVid && actualSourceVid && actualSourceVid !== expectedSourceVid) {
                    throw new Error("海绵这次用的参考歌曲和你选的不一致，成品没有保存。请重新选歌再试。");
                }
                return { vid, lyrics: readHaimianTaskLyrics(task) || undefined };
            }
            if (taskStatus === 4 || taskStatus === 5) throw new Error(describeFailure(payload));
            setStatus(`海绵正在生成… ${progress ? `${progress}%` : "处理中"}（通常 3–6 分钟，可以先去别的页签）`);
        }
        throw new Error("等了很久海绵还没唱完。这首歌应该会出现在海绵音乐的「我的作品」里，可以稍后去那里听。");
    }, [cookie]);

    /** 等任务完成 → 取成品 → 存进本机作品库。翻唱和原创共用。 */
    const finishSongJob = useCallback(async (job: PendingSong) => {
        let keepPending = false;
        try {
            setStatus("已提交，海绵正在生成，通常要 3–6 分钟。可以先去别的页签，这里会继续等。");
            const { vid, lyrics: generatedLyrics } = await waitForSong(job.taskId, job.expectedSourceVid);
            setStatus("唱好了，正在把成品保存到本机…");
            const { audio, url } = await downloadHaimianSong(cookie, vid);
            const work = await addStudioWork({ kind: job.kind, title: job.title, character: job.character, note: job.note, audio, url, lyrics: generatedLyrics || job.lyrics });
            setWorks((current) => [work, ...current.filter((item) => item.id !== work.id)]);
            await playWork(work);
            setStatus(`${job.character.name} 唱好啦，已经保存到下面的作品列表。`);
            setPendingJob(null);
        } catch (error) {
            // 网络断一下不等于任务失败：任务还在海绵那边，留着记录，网络恢复后可以点「继续等」。
            keepPending = isTransientNetworkError(error);
            const message = haimianMessage(error);
            setStatus(keepPending
                ? `${message} 这次的任务还在海绵那边，30 分钟内点「继续等上次的成品」可以把成品取回来。`
                : message);
        } finally {
            if (!keepPending) {
                kvRemove(PENDING_SONG_KEY);
                setPendingJob(null);
            }
            setSinging(false);
        }
    }, [cookie, playWork, waitForSong]);

    /** 离开又回来时，接着等上次提交给海绵的歌曲。 */
    useEffect(() => {
        const job = resumeRef.current;
        if (!loaded || !job) return;
        resumeRef.current = null;
        setStatus("继续等上次提交给海绵的歌曲…");
        void finishSongJob(job);
    }, [loaded, finishSongJob]);

    // 没自动接续（比如当时没 Cookie、或中途网络断了）时，页面里留一个手动继续的入口。
    useEffect(() => {
        if (!loaded || !pendingJob || singing) return;
        resumeRef.current = pendingJob;
        setStatus(`上次提交的《${pendingJob.title}》还没保存，可以点下面的按钮继续等。`);
    }, [loaded, pendingJob, singing]);

    const runSongJob = async (input: { kind: StudioWork["kind"]; title: string; note: string; expectedSourceVid?: string; lyrics?: string; submit: () => Promise<string> }) => {
        if (!character) {
            setStatus("还没有角色，请先创建一个角色。");
            return;
        }
        setSinging(true);
        try {
            setStatus("正在向海绵音乐提交…");
            const taskId = await input.submit();
            const job: PendingSong = {
                taskId,
                kind: input.kind,
                title: input.title,
                note: input.note,
                character: { id: character.id, name: character.name },
                expectedSourceVid: input.expectedSourceVid ?? "",
                lyrics: input.lyrics,
                submittedAt: Date.now(),
            };
            kvSet(PENDING_SONG_KEY, JSON.stringify(job));
            await finishSongJob(job);
        } catch (error) {
            setStatus(haimianMessage(error));
            setSinging(false);
        }
    };

    const saveBinding = (voiceId: string, title: string) => {
        if (!character) return;
        setBindings(saveVoiceBinding(character.id, { voiceId, title, updatedAt: Date.now() }));
        // 绑好音色后，「还没有配置说话音色」这类提示就不成立了，别一直挂着。
        setCloneStatus("");
    };

    const refreshVoices = async () => {
        if (!cookie.trim()) {
            setVoiceNote("先在最下方的设置里填写海绵音乐 Cookie。");
            return;
        }
        setVoicesLoading(true);
        try {
            const list = await listHaimianVoices(cookie);
            setVoices(list);
            setVoiceNote(list.length ? "" : "没有取到音色。可以点「刷新列表」重试，或者点「克隆音色」给这个角色做一个。");
        } catch (error) {
            setVoiceNote(haimianMessage(error));
        } finally {
            setVoicesLoading(false);
        }
    };

    const toggleVoicePanel = () => {
        const next = !voicePanelOpen;
        setVoicePanelOpen(next);
        if (next && !voices.length) void refreshVoices();
    };

    const stopVoicePreview = () => {
        previewAudioRef.current?.pause();
        previewAudioRef.current = null;
        if (previewUrlRef.current) {
            URL.revokeObjectURL(previewUrlRef.current);
            previewUrlRef.current = "";
        }
    };

    /**
     * 试听音色：海绵列表带 preview_vid，取到播放地址就能在本页听。
     * 成品 CDN 有防盗链，带本站 Referer 会返回 403（audio 元素会报 SRC_NOT_SUPPORTED）；
     * 所以先 no-referrer 抓成 Blob，再用 object URL 播放，既绕开防盗链也不依赖 CDN 的 Range 行为。
     */
    const previewVoice = async (voice: HaimianVoice) => {
        if (previewingVoiceId === voice.id) {
            stopVoicePreview();
            setPreviewingVoiceId("");
            setVoiceNote("");
            return;
        }
        if (!voice.previewVid) {
            setVoiceNote("这个音色没有可试听的片段。");
            return;
        }
        try {
            setVoiceNote("正在加载试听…");
            const urls = await getHaimianSongFileUrls(cookie, voice.previewVid);
            if (!urls.length) throw new Error("海绵没有返回试听地址。");
            stopVoicePreview();
            let blobUrl = "";
            let lastError: unknown = null;
            for (const url of urls) {
                try {
                    const response = await fetch(url, { referrerPolicy: "no-referrer", signal: AbortSignal.timeout(30_000) });
                    if (!response.ok) throw new Error(`试听音频请求失败（HTTP ${response.status}）。`);
                    const blob = await response.blob();
                    if (!blob.size) throw new Error("试听音频是空文件。");
                    blobUrl = URL.createObjectURL(blob);
                    break;
                } catch (error) {
                    lastError = error;
                }
            }
            if (!blobUrl) throw lastError instanceof Error ? lastError : new Error("试听音频加载失败。");
            const audio = new Audio(blobUrl);
            const release = () => {
                audio.pause();
                if (previewAudioRef.current === audio) previewAudioRef.current = null;
                if (previewUrlRef.current === blobUrl) {
                    URL.revokeObjectURL(blobUrl);
                    previewUrlRef.current = "";
                }
            };
            previewAudioRef.current = audio;
            previewUrlRef.current = blobUrl;
            audio.onended = () => { setPreviewingVoiceId(""); setVoiceNote(""); release(); };
            audio.onerror = () => { setPreviewingVoiceId(""); setVoiceNote("试听播放失败。"); release(); };
            await audio.play();
            setPreviewingVoiceId(voice.id);
            setVoiceNote("");
        } catch (error) {
            stopVoicePreview();
            setPreviewingVoiceId("");
            setVoiceNote(haimianMessage(error));
        }
    };

    const waitForVoice = async (voiceId: string): Promise<number> => {
        for (let attempt = 0; attempt < 40; attempt += 1) {
            const next = await getHaimianVoiceStatus(cookie, voiceId);
            if (next === 2 || next === 3) return next;
            await delay(5000);
        }
        return 0;
    };

    /** 一键克隆：让角色用已有的说话音色朗读固定台词，把这段干声交给海绵训练。 */
    const cloneVoice = async () => {
        if (!character || cloning) return;
        if (!cookie.trim()) {
            setCloneStatus("先在最下方的设置里填写海绵音乐 Cookie。");
            return;
        }
        setCloning(true);
        try {
            const voiceConfig = resolveVoiceConfig(character.id);
            if (!voiceConfig) {
                throw new Error(`${character.name} 还没有配置说话音色。请先在设置里给这个角色绑定一个语音合成音色，或者在「选一个音色」里手填 voice_id。`);
            }
            setCloneStatus(`${character.name} 正在朗读固定台词…`);
            const speech = await synthesizeSpeech(HAIMIAN_CLONE_SCRIPT, voiceConfig);
            if (!speech) throw new Error("语音合成没有返回音频，请检查这个角色的语音配置。");
            const wav = await toMonoWavBlob(speech);
            setCloneStatus(`拿到 ${(await readWavDuration(wav)).toFixed(1)} 秒干声，正在上传…`);
            const { vid } = await uploadHaimianAudio(cookie, wav, "clone.wav");
            setCloneStatus("正在提交音色训练…");
            const registered = await registerHaimianVoice(cookie, vid, character.name);
            setCloneStatus("训练中，通常 1–2 分钟…");
            if (await waitForVoice(registered.voiceId) !== 2) {
                throw new Error("音色训练失败。常见原因是音频太短、带混响或背景音乐。");
            }
            saveBinding(registered.voiceId, character.name);
            setCloneStatus(`${character.name} 的音色训练完成，可以用来唱歌了。`);
        } catch (error) {
            setCloneStatus(haimianMessage(error));
        } finally {
            setCloning(false);
        }
    };

    const applySong = (next: HaimianSong, lrc: string) => {
        const cleaned = cleanHaimianLyrics(lrc, { durationSec: next.durationSec });
        setSong(next);
        setCoverLyrics(cleaned.lyrics);
        setCoverLrc(/\[\d{1,3}:\d{1,2}/.test(lrc) ? lrc : "");
        setCoverAnchors(cleaned.anchors);
        const notes = [...cleaned.warnings];
        notes.unshift(cleaned.timedLineCount
            ? `歌词已自动填好（${cleaned.timedLineCount} 句，带时间定位），可以改。`
            : "没有拿到这首歌的歌词，请把歌词粘贴进来。");
        if (next.durationSec > MAX_REFERENCE_SECONDS) notes.push("这首歌超过 5 分钟，海绵可能不会按翻唱处理，建议换短一点的版本。");
        if (next.durationSec > 0 && next.durationSec < 45) notes.push(`这段参考只有 ${Math.round(next.durationSec)} 秒，可能只是试听片段；用它翻唱会不完整，建议换一个完整版。`);
        setCoverNote(notes.join(" "));
    };

    const pickSearchSong = async (result: NeteaseSearchResult) => {
        if (importing) return;
        setImporting(true);
        setImportingSongId(String(result.id));
        setCoverNote(`正在导入《${result.name}》…`);
        try {
            const [imported, lrc] = await Promise.all([
                importHaimianSongByLink(cookie, `https://music.163.com/song?id=${result.id}`),
                getNeteaseLyrics(result.id),
            ]);
            applySong({ ...imported, title: result.name, artist: result.artists, durationSec: imported.durationSec || result.duration / 1000 }, lrc);
        } catch (error) {
            setCoverNote(`自动导入失败：${haimianMessage(error)}`);
        } finally {
            setImporting(false);
            setImportingSongId("");
        }
    };

    const pickLinkSong = async () => {
        if (importing) return;
        setImporting(true);
        setCoverNote("正在导入…");
        try {
            applySong(await importHaimianSongByLink(cookie, linkInput.trim()), "");
        } catch (error) {
            setCoverNote(`自动导入失败：${haimianMessage(error)}`);
        } finally {
            setImporting(false);
        }
    };

    const pickLocalFile = async (file: File | undefined) => {
        if (!file || importing) return;
        setImporting(true);
        setCoverNote("正在读取本地歌曲…");
        try {
            const seconds = await readAudioDuration(file);
            if (seconds > MAX_REFERENCE_SECONDS) throw new Error("这首歌超过 5 分钟，海绵可能不会按翻唱处理。请换短一点的版本。");
            setCoverNote("正在上传到海绵音乐，文件越大越慢…");
            const { vid } = await uploadHaimianAudio(cookie, file, file.name);
            const title = file.name.replace(/\.[^.]+$/, "");
            const imported = await importHaimianSongByVid(cookie, vid, title);
            applySong({ ...imported, durationSec: imported.durationSec || seconds }, "");
        } catch (error) {
            setCoverNote(haimianMessage(error));
        } finally {
            setImporting(false);
            if (fileInputRef.current) fileInputRef.current.value = "";
        }
    };

    const runSearch = async () => {
        if (searching || !searchQuery.trim()) return;
        setSearching(true);
        setCoverNote("");
        setImportingSongId("");
        try {
            const list = await searchNetease(searchQuery.trim(), 12);
            setResults(list);
            setSearchNote(list.length ? "" : "没有搜到。如果一直搜不到，可能是还没配置网易云音乐接口，可以改用「粘贴链接」或「本地文件」。");
        } finally {
            setSearching(false);
        }
    };

    // 翻唱提示词：默认按唱法 / 降调 / 原唱声部 / 歌词锚点自动拼；用户改过就原样提交。
    const autoCoverPrompt = character
        ? buildHaimianCoverPrompt({ styleText, moodText: buildCharacterVocalMood(character), pitchShift: Number(pitchShift), originalVoice, anchors: coverAnchors })
        : "";
    const coverPromptText = coverPromptCustomized ? coverPromptDraft : autoCoverPrompt;

    const startCover = async () => {
        if (!character || !binding) {
            setStatus("先给这个角色选一个音色。");
            return;
        }
        const itemId = song?.itemId || manualItemId.trim();
        if (!itemId) {
            setStatus("先选一首歌。");
            return;
        }
        if (song && song.durationSec > MAX_REFERENCE_SECONDS) {
            setStatus("这首歌超过 5 分钟，海绵可能不会按翻唱处理。请换短一点的版本。");
            return;
        }
        if (song && song.durationSec > 0 && song.durationSec < 45) {
            setStatus(`这段参考只有 ${Math.round(song.durationSec)} 秒，可能只是试听片段，翻唱会不完整。请换一个完整版再试。`);
            return;
        }
        if (/[㐀-鿿]/.test(styleText)) {
            setStatus("唱法描述里有中文，可能被海绵拒绝。请在「高级」里改用英文音乐术语。");
            return;
        }
        let lyricsText = coverLyrics;
        let anchors = coverAnchors;
        if (/\[\d{1,3}:\d{1,2}/.test(lyricsText)) {
            const cleaned = cleanHaimianLyrics(lyricsText, { durationSec: song?.durationSec });
            lyricsText = cleaned.lyrics;
            anchors = cleaned.anchors;
        }
        // 没有歌词时海绵会自己写词、旋律也跟着变，听起来就不是原曲了。
        // 想要「原曲翻唱」必须先有原词，这里直接拦下来，并说明去哪儿拿。
        if (!lyricsText.trim()) {
            setStatus("这首歌还没有歌词。没有歌词时海绵会自己写词、旋律也会变；请先把原曲歌词贴到上面的歌词框里再提交。");
            return;
        }
        // 手动兜底时没有歌名，就用「某某的翻唱」，别拼出《翻唱》这样的怪名字。
        const coverTitle = song?.title.trim() || `${character.name}的翻唱`;
        await runSongJob({
            kind: "cover",
            title: song ? `${character.name} 翻唱《${coverTitle}》` : coverTitle,
            // 手动兜底时没有歌名，备注写清楚来源，免得和标题一模一样。
            note: song ? [coverTitle, song?.artist].filter(Boolean).join(" - ") : "手动指定的参考歌曲",
            expectedSourceVid: song?.vid ?? "",
            lyrics: coverLrc || coverLyrics,
            submit: () => submitHaimianCover({
                cookie,
                voiceId: binding.voiceId,
                itemId,
                referenceVid: song?.vid,
                duration: song?.durationSec,
                title: coverTitle,
                lyrics: lyricsText,
                prompt: coverPromptText.trim() || buildHaimianCoverPrompt({ styleText, moodText: buildCharacterVocalMood(character), pitchShift: Number(pitchShift), originalVoice, anchors }),
            }),
        });
    };

    const writeSong = async () => {
        if (!character || writing) return;
        setWriting(true);
        try {
            const written = await writeCharacterSong({ character, prompt: inspiration, apiConfigId: writingConfigId || undefined });
            setSongTitle(written.title);
            setLyrics(written.lyrics);
            setOriginalStyle(written.style);
            setStatus(`《${written.title}》写好了，歌词可以改。满意就点「让 TA 唱出来」。`);
        } catch (error) {
            setStatus(errorMessage(error));
        } finally {
            setWriting(false);
        }
    };

    const singOriginal = async () => {
        if (!character || !binding) {
            setStatus("先给这个角色选一个音色。");
            return;
        }
        const normalizedLyrics = normalizeLyricSectionTags(lyrics);
        if (!normalizedLyrics) {
            setStatus("还没有歌词，先让 TA 写一首，或者自己写几句。");
            return;
        }
        const title = songTitle.trim() || `${character.name} 的原创歌曲`;
        await runSongJob({
            kind: "original",
            title,
            note: "原创",
            lyrics: normalizedLyrics,
            submit: () => submitHaimianOriginal({
                cookie,
                voiceId: binding.voiceId,
                title,
                lyrics: normalizedLyrics,
                prompt: `${buildHaimianOriginalPrompt({ styleText: originalStyle, moodText: buildCharacterVocalMood(character) })}\nVocal style: ${styleText.trim()}.`,
            }),
        });
    };

    const singWithFallback = async () => {
        if (!character || fallbackBusy) return;
        setFallbackBusy(true);
        try {
            const audio = await generateSungSong({
                config: singingConfig,
                title: songTitle,
                lyrics,
                characterName: character.name,
                characterPersona: [character.personality, character.persona].filter(Boolean).join("\n"),
                stylePrompt: originalStyle || styleText,
            });
            const work = await addStudioWork({ kind: "original", title: songTitle || `${character.name} 的歌`, character, note: "备用服务", audio, url: "", lyrics });
            setWorks((current) => [work, ...current]);
            await playWork(work);
        } catch (error) {
            setStatus(errorMessage(error));
        } finally {
            setFallbackBusy(false);
        }
    };

    const exportWork = async (work: StudioWork) => {
        const blob = await loadStudioWorkAudio(work);
        if (!blob) {
            setStatus("这首作品的音频在本机找不到了，可能被清理过。");
            return;
        }
        try {
            await downloadFile(blob, `${work.title.replace(/[\\/:*?"<>|]/g, "_")}${work.extension}`);
        } catch {
            /* 下载工具已经弹出过失败提示 */
        }
    };

    const deleteWork = async (id: string) => {
        if (playingId === id) {
            setPlayingId("");
            setPlayingUrl("");
            if (playUrlRef.current) URL.revokeObjectURL(playUrlRef.current);
            playUrlRef.current = "";
        }
        setConfirmDeleteId("");
        setWorks((current) => current.filter((item) => item.id !== id));
        const libraryTrackId = `studio-${id}`;
        musicPlayer?.removeFromQueue(libraryTrackId);
        if (musicPlayer?.currentTrack?.id === libraryTrackId) musicPlayer.stop();
        await deleteTrack(libraryTrackId);
        await removeStudioWork(id);
    };

    const handlePerform = async () => {
        if (performBusy) return;
        setPerformNote("");
        setPerformNote(await onPerform(performInstrument, performIdea, performBars, writingConfigId || undefined) ?? "");
    };

    // 留档列表：进入时读一次，生成新曲子后（version 变化）再刷新。
    useEffect(() => {
        setPerformances(loadStudioPerformances());
    }, [performanceVersion]);

    const performanceTrack = (performance: StudioPerformance) => [{
        id: performance.instrument,
        name: STUDIO_INSTRUMENTS.find((item) => item.id === performance.instrument)?.name ?? performance.instrument,
        instrument: performance.instrument,
        events: applyInstrumentPhrasing(performance.events, performance.instrument),
        muted: false,
        solo: false,
        volume: 100,
    }];
    const emptyDrumPattern = () => [0, 1, 2].map(() => Array.from({ length: 16 }, () => false));

    /** 存成音频：现场把音符渲染成 WAV（无损，文件比 MP3 大）。 */
    const savePerformanceAudio = async (performance: StudioPerformance) => {
        if (exportingId) return;
        setExportingId(performance.id);
        try {
            const blob = await renderStudioWav({
                tracks: performanceTrack(performance),
                drumPattern: emptyDrumPattern(),
                bpm: performance.bpm,
                masterVolume: 100,
            });
            await downloadFile(blob, `${performance.title.replace(/[\\/:*?"<>|]/g, "_")}.wav`);
        } catch (error) {
            setPerformNote(error instanceof Error ? error.message : "音频导出失败，请重试。");
        } finally {
            setExportingId("");
        }
    };

    /** 存成 MIDI：乐谱指令，可以在别的编曲软件里换音色继续改。 */
    const savePerformanceMidi = async (performance: StudioPerformance) => {
        try {
            const blob = exportStudioMidi(performanceTrack(performance), emptyDrumPattern(), performance.bpm, performance.title);
            await downloadFile(blob, `${performance.title.replace(/[\\/:*?"<>|]/g, "_")}.mid`);
        } catch (error) {
            setPerformNote(error instanceof Error ? error.message : "MIDI 导出失败，请重试。");
        }
    };

    const deletePerformance = (performance: StudioPerformance) => {
        if (!window.confirm(`删除留档《${performance.title}》？`)) return;
        setPerformances(removeStudioPerformance(performance.id));
    };

    /** 按用户贴的简谱弹：不经过模型，逐音准确。 */
    const playNumberedScore = () => {
        const withKey = /(^|\n)\s*1\s*=/.test(scoreText) ? scoreText : `1=${scoreKey}\n${scoreText}`;
        const parsed = parseNumberedScore(withKey, performInstrument);
        if (!parsed) {
            setPerformNote("简谱没读懂：至少要有 8 个音（1–7）。0 是休止，- 是延长，' 高八度，, 低八度，| 分小节。");
            return;
        }
        const events = applyInstrumentPhrasing(sanitizePerformanceNotes(parsed.notes, performInstrument), performInstrument);
        const saved = saveStudioPerformance({
            title: parsed.title || "按谱子弹",
            bpm: parsed.bpm,
            instrument: performInstrument,
            events,
            characterId: character?.id ?? "",
            characterName: character?.name ?? "TA",
        });
        setPerformances(loadStudioPerformances());
        setPerformNote(`谱子读好了：《${saved.title}》，跳到演奏页弹给你听。`);
        onPlayArchived(saved);
    };

    const voiceReady = Boolean(binding);
    const canSing = voiceReady && Boolean(cookie.trim()) && !singing && !importing;
    const openSettings = () => {
        const node = settingsRef.current;
        if (!node) return;
        node.open = true;
        node.scrollIntoView({ block: "start" });
    };

    return (
        <div>
            <style>{STYLES}</style>

            {!isPerformSection && (
            <div className="ms-p-card">
                <div className="ms-kicker">LISTEN TO TA</div>
                <div className="ms-title" style={{ fontSize: 20 }}>听 TA 唱</div>
                <div className="ms-sub" style={{ marginBottom: 10 }}>选一位角色。TA 可以给你弹一段、翻唱一首，或者唱自己写的歌。</div>
                <label className="ms-label" htmlFor="ms-p-character">选择演唱角色</label>
                <select id="ms-p-character" className="ms-p-input" value={character?.id ?? ""} onChange={(event) => onSelectCharacter(event.target.value)}>
                    {characters.length ? characters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>) : <option value="">还没有创建角色</option>}
                </select>
                <div className="ms-p-voice">
                    <span className="ms-p-tag" data-ready={voiceReady}>{voiceReady ? `音色：${binding?.title || binding?.voiceId}` : "还没有唱歌的音色"}</span>
                    <button type="button" className="ms-btn" onClick={toggleVoicePanel} disabled={!character}>{voiceReady ? "换音色" : "选一个音色"}</button>
                    <button type="button" className="ms-btn primary" onClick={() => void cloneVoice()} disabled={cloning || !character || !cookie.trim()}>{cloning ? "克隆中…" : "克隆音色"}</button>
                </div>
                {cloneStatus && <div className="ms-sub" role="status" style={{ marginTop: 7 }}>{cloneStatus}</div>}
                {!cookie.trim() && (
                    <div className="ms-p-note">
                        还没有填写海绵音乐 Cookie，克隆音色和唱歌暂时用不了。
                        <button type="button" className="ms-btn" style={{ padding: "4px 8px", marginLeft: 6 }} onClick={openSettings}>去填写</button>
                    </div>
                )}
                {voicePanelOpen && (
                    <div style={{ marginTop: 10, padding: 11, borderRadius: 12, background: "#faf7fb" }}>
                        <div className="ms-sub">列表里是你自己克隆的音色和平台官方音色。先点「使用」绑给 {character?.name}，再回来点「让 TA 翻唱」。</div>
                        <button type="button" className="ms-btn" style={{ margin: "9px 0" }} onClick={() => void refreshVoices()} disabled={voicesLoading || !cookie.trim()}>{voicesLoading ? "读取中…" : "刷新列表"}</button>
                        {voiceNote && <div className="ms-sub" role="status" aria-live="polite" style={{ marginBottom: 6 }}>{voiceNote}</div>}
                        {voices.map((voice) => (
                            <div key={voice.id} className="ms-p-song" aria-current={binding?.voiceId === voice.id}>
                                <div style={{ flex: 1, minWidth: 0 }}>
                                    <span>{voice.title}{voice.source === 3 ? " · 官方" : voice.source === 2 ? " · 我的" : ""}</span>
                                    <small>{voice.status === 2 ? "可用" : voice.status === 3 ? "训练失败" : "训练中"}</small>
                                </div>
                                <button
                                    type="button"
                                    className="ms-btn"
                                    style={{ padding: "4px 8px", flexShrink: 0 }}
                                    disabled={binding?.voiceId === voice.id || voice.status !== 2}
                                    onClick={() => { saveBinding(voice.id, voice.title || character?.name || "我的音色"); setVoicePanelOpen(false); }}
                                >
                                    {binding?.voiceId === voice.id ? "已使用" : "使用"}
                                </button>
                                <button
                                    type="button"
                                    className="ms-btn"
                                    style={{ padding: "4px 8px", flexShrink: 0 }}
                                    disabled={!cookie.trim()}
                                    onClick={() => void previewVoice(voice)}
                                >
                                    {previewingVoiceId === voice.id ? "停止" : "试听"}
                                </button>
                            </div>
                        ))}
                        <div className="ms-p-row" style={{ marginBottom: 0 }}>
                            <input className="ms-p-input" style={{ fontSize: 12 }} aria-label="手动填写音色 ID" inputMode="numeric" value={manualVoiceId} onChange={(event) => setManualVoiceId(event.target.value.replace(/[^0-9]/g, ""))} placeholder="或手填 voice_id" />
                            <button type="button" className="ms-btn" disabled={!manualVoiceId} onClick={() => { saveBinding(manualVoiceId, "手动绑定的音色"); setVoicePanelOpen(false); }}>绑定</button>
                        </div>
                    </div>
                )}
                {/* 进度提示跟着操作按钮走：翻唱 / 原创的分段里显示在按钮下面，弹奏分段显示在这里。 */}
                {status && mode === "perform" && <div className="ms-p-status" role="status" aria-live="polite">{status}</div>}
                {pendingJob && !singing && (
                    <button type="button" className="ms-btn" style={{ width: "100%", marginTop: 8 }} onClick={() => void finishSongJob(pendingJob)}>
                        继续等上次的成品（{pendingJob.title}）
                    </button>
                )}
            </div>
            )}

            {!isPerformSection && (
            <div className="ms-p-card" style={{ padding: 7 }}>
                <div className="ms-p-seg">
                    {([{ id: "cover", label: "TA 翻唱" }, { id: "original", label: "TA 唱原创" }] as const).map((item) => (
                        <button key={item.id} type="button" className="ms-btn" aria-pressed={mode === item.id} onClick={() => setMode(item.id)} style={{ padding: "10px 3px", background: mode === item.id ? "#8d6b9b" : "#eee7f1", color: mode === item.id ? "#fff" : "#72567f" }}>{item.label}</button>
                    ))}
                </div>
            </div>
            )}

            {isPerformSection && (
                <div className="ms-p-card">
                    <div className="ms-label">让 TA 弹一段</div>
                    <div className="ms-sub" style={{ marginBottom: 8 }}>{character?.name ?? "TA"} 会自己写一段独奏，写好后跳到演奏页弹给你听。你可以一边听一边按琴键。</div>
                    <div className="ms-p-chips">
                        {PERFORMANCE_INSTRUMENTS.map((item) => (
                            <button key={item.id} type="button" className="ms-p-chip" aria-pressed={performInstrument === item.id} onClick={() => setPerformInstrument(item.id)}>{item.name}</button>
                        ))}
                    </div>
                    <label className="ms-p-row" style={{ margin: "0 0 8px" }}>
                        <span style={{ fontSize: 12, color: "#806b88" }}>长度</span>
                        <select className="ms-p-input" aria-label="曲子长度" value={performBars} onChange={(event) => setPerformBars(Number(event.target.value))}>
                            <option value={8}>短 · 约 8 小节</option>
                            <option value={16}>标准 · 约 16 小节</option>
                            <option value={24}>长 · 约 24 小节</option>
                        </select>
                    </label>
                    <label className="ms-p-row" style={{ margin: "0 0 4px" }}>
                        <span style={{ fontSize: 12, color: "#806b88" }}>模型选择</span>
                        <select
                            className="ms-p-input"
                            aria-label="模型选择"
                            value={writingConfigId}
                            onChange={(event) => {
                                setWritingConfigId(event.target.value);
                                kvSet(WRITING_MODEL_KEY, JSON.stringify({ id: event.target.value }));
                            }}
                        >
                            <option value="">跟随角色绑定</option>
                            {apiConfigs.map((config) => <option key={config.id} value={config.id}>{config.name || config.defaultModel}</option>)}
                        </select>
                    </label>
                    <textarea className="ms-p-area" aria-label="想听什么样的曲子" value={performIdea} onChange={(event) => setPerformIdea(event.target.value)} rows={3} placeholder="想听什么样的曲子？可以留空让 TA 自己决定" />
                    <button type="button" className="ms-btn primary" style={{ width: "100%", marginTop: 10 }} disabled={performBusy || !character} onClick={() => void handlePerform()}>{performBusy ? "TA 正在写曲子，大约一分钟…" : "让 TA 弹一段"}</button>
                    {performNote && <div className="ms-p-note" role="status">{performNote}</div>}
                    {taTitle && <button type="button" className="ms-btn" style={{ width: "100%", marginTop: 8 }} onClick={onReplayTa}>再听一遍《{taTitle}》</button>}
                </div>
            )}

            {isPerformSection && (
                <details className="ms-p-card">
                    <summary>按谱子弹（简谱）</summary>
                    <div className="ms-sub" style={{ marginTop: 8 }}>把数字简谱贴进来，TA 用上面选的乐器照着弹，不经过模型猜。1–7 是音，0 休止，- 延长，&apos; 高八度，, 低八度，| 分小节；也可以加一行 TITLE 曲名 / BPM 76。</div>
                    <div className="ms-p-row">
                        <span style={{ fontSize: 12, color: "#806b88" }}>1=</span>
                        <select className="ms-p-input" style={{ maxWidth: 90 }} value={scoreKey} onChange={(event) => setScoreKey(event.target.value)} aria-label="简谱调性">
                            {["C", "G", "D", "A", "F", "Bb", "Eb"].map((key) => <option key={key} value={key}>{key}</option>)}
                        </select>
                    </div>
                    <textarea className="ms-p-area" rows={6} value={scoreText} onChange={(event) => setScoreText(event.target.value)} aria-label="数字简谱" placeholder={"TITLE 梁祝\nBPM 76\n3 5 6 1' 2' 1' 6 5 | 3 5 6 1' 2' 1' 6 5"} />
                    <button type="button" className="ms-btn primary" style={{ width: "100%", marginTop: 10 }} onClick={playNumberedScore} disabled={!scoreText.trim()}>照着弹</button>
                </details>
            )}

            {isPerformSection && performances.length > 0 && (
                <div className="ms-p-card">
                    <div className="ms-label">弹奏记录 · TA 弹过的曲子</div>
                    <div className="ms-sub" style={{ marginBottom: 4 }}>留档只存音符，随时可以再听、加入编曲，或者导出成音频 / MIDI。</div>
                    {performances.map((item) => (
                        <div key={item.id} className="ms-p-song" style={{ display: "block" }}>
                            <div style={{ display: "flex", gap: 8, alignItems: "baseline" }}>
                                <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.title}</span>
                                <small style={{ marginLeft: "auto" }}>{item.bpm} BPM · {STUDIO_INSTRUMENTS.find((entry) => entry.id === item.instrument)?.name ?? item.instrument} · {item.events.length} 个音符</small>
                            </div>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 7 }}>
                                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => onPlayArchived(item)}>再听</button>
                                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => onAddArchived(item)}>加入编曲</button>
                                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} disabled={exportingId === item.id} onClick={() => void savePerformanceAudio(item)}>{exportingId === item.id ? "渲染中…" : "存为音频"}</button>
                                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => void savePerformanceMidi(item)}>存为 MIDI</button>
                                <button type="button" className="ms-btn" style={{ padding: "5px 9px", color: "#ef4444" }} onClick={() => deletePerformance(item)}>删除</button>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {!isPerformSection && mode === "cover" && (
                <div className="ms-p-card">
                    <div className="ms-label">让 TA 翻唱</div>
                    <div className="ms-sub" style={{ marginBottom: 8 }}>选一首带清晰人声的歌，歌词会自动填好，然后由 TA 的音色来唱。</div>
                    <div className="ms-p-chips">
                        {([{ id: "search", label: "搜网易云" }, { id: "link", label: "粘贴链接" }, { id: "file", label: "本地文件" }] as const).map((item) => (
                            <button key={item.id} type="button" className="ms-p-chip" aria-pressed={songSource === item.id} onClick={() => { setSongSource(item.id); setCoverNote(""); }}>{item.label}</button>
                        ))}
                    </div>
                    {songSource === "search" && (
                        <div>
                            <div className="ms-p-row">
                                <input className="ms-p-input" aria-label="搜索歌曲" value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void runSearch(); }} placeholder="歌名或歌手" />
                                <button type="button" className="ms-btn" onClick={() => void runSearch()} disabled={searching || !searchQuery.trim()}>{searching ? "搜索中…" : "搜索"}</button>
                            </div>
                            {searchNote && <div className="ms-sub">{searchNote}</div>}
                            {coverNote && <div className="ms-p-note" role="status" aria-live="polite" style={{ marginTop: 8 }}>{coverNote}</div>}
                            {results.map((result) => (
                                <button type="button" key={result.id} className="ms-p-song" disabled={importing} aria-busy={importingSongId === String(result.id)} onClick={() => void pickSearchSong(result)}>
                                    <span>{result.name}</span>
                                    <small>{importingSongId === String(result.id) ? "导入中…" : `${result.artists} · ${Math.round(result.duration / 1000)} 秒`}</small>
                                </button>
                            ))}
                        </div>
                    )}
                    {songSource === "link" && (
                        <div className="ms-p-row">
                            <input className="ms-p-input" aria-label="歌曲链接" value={linkInput} onChange={(event) => { setLinkInput(event.target.value); if (!importing) setCoverNote(""); }} placeholder="粘贴网易云音乐的歌曲链接" />
                            <button type="button" className="ms-btn" onClick={() => void pickLinkSong()} disabled={importing || !linkInput.trim()}>{importing ? "导入中…" : "导入"}</button>
                        </div>
                    )}
                    {songSource === "file" && (
                        <div>
                            <input ref={fileInputRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.flac,.aac,.ogg" hidden onChange={(event) => void pickLocalFile(event.target.files?.[0])} />
                            <button type="button" className="ms-btn" onClick={() => fileInputRef.current?.click()} disabled={importing}>{importing ? "处理中…" : "选择本地音频文件"}</button>
                            <div className="ms-sub" style={{ marginTop: 7 }}>本地歌曲会上传到海绵音乐，文件越大越慢。它不会自带歌词，需要你粘贴。</div>
                        </div>
                    )}
                    {song && (
                        <div className="ms-p-song" aria-current="true">
                            <span>已选：{song.title || "未命名"}{song.artist ? ` · ${song.artist}` : ""}</span>
                            <small>{Math.round(song.durationSec)} 秒</small>
                            <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => { setSong(null); setCoverLyrics(""); setCoverLrc(""); setCoverAnchors([]); setCoverNote("已取消选歌。"); }}>换一首</button>
                        </div>
                    )}
                    <textarea className="ms-p-area" aria-label="翻唱歌词" value={coverLyrics} onChange={(event) => { setCoverLyrics(event.target.value); setCoverLrc(""); }} rows={8} placeholder="歌词会自动填在这里；没有的话请粘贴" />
                    {coverNote && songSource !== "search" && <div className="ms-sub" role="status" style={{ marginTop: 7 }}>{coverNote}</div>}
                    <button type="button" className="ms-btn primary" style={{ width: "100%", marginTop: 10 }} disabled={!canSing} onClick={() => void startCover()}>{singing ? "海绵正在唱…" : "让 TA 翻唱"}</button>
                    {!voiceReady && <div className="ms-sub" style={{ marginTop: 6 }}>这个角色还没有绑定音色：点上面的「选一个音色」，在列表里点「使用」。</div>}
                    {status && <div className="ms-p-status" role="status">{status}</div>}
                </div>
            )}

            {!isPerformSection && mode === "original" && (
                <div className="ms-p-card">
                    <div className="ms-label">让 TA 唱自己写的歌</div>
                    <div className="ms-sub" style={{ marginBottom: 8 }}>给一句灵感，TA 来写词和定曲风，然后用 TA 的音色唱出来。</div>
                    <textarea className="ms-p-area" aria-label="原创灵感" value={inspiration} onChange={(event) => setInspiration(event.target.value)} rows={3} placeholder="想听 TA 唱什么？可以留空" />
                    <div className="ms-p-row">
                        <input className="ms-p-input" aria-label="歌名" value={songTitle} onChange={(event) => setSongTitle(event.target.value)} placeholder="歌名" />
                        <button type="button" className="ms-btn" disabled={writing || !character} onClick={() => void writeSong()}>{writing ? "TA 正在写…" : "让 TA 写歌"}</button>
                    </div>
                    <div className="ms-p-chips">
                        {SECTION_TAGS.map((tag) => (
                            <button key={tag} type="button" className="ms-p-chip" onClick={() => setLyrics(lyrics.trim() ? `${lyrics.trim()}\n\n[${tag}]\n` : `[${tag}]\n`)}>[{tag}]</button>
                        ))}
                    </div>
                    <textarea className="ms-p-area" aria-label="原创歌词" value={lyrics} onChange={(event) => setLyrics(event.target.value)} rows={10} placeholder={"[主歌]\n把想说的话写在这里……\n\n[副歌]\n让旋律替你表达。"} />
                    <button type="button" className="ms-btn primary" style={{ width: "100%", marginTop: 10 }} disabled={!canSing || writing || !lyrics.trim()} onClick={() => void singOriginal()}>{singing ? "海绵正在唱…" : "让 TA 唱出来"}</button>
                    {status && <div className="ms-p-status" role="status">{status}</div>}
                </div>
            )}

            {!isPerformSection && <>
            <div className="ms-p-card">
                <div className="ms-label">TA 的作品</div>
                {!works.length && <div className="ms-sub">唱过的歌会保存在这里，随时可以再听。</div>}
                {works.map((work) => (
                    <div key={work.id} className="ms-p-work">
                        <div className="ms-p-work-main">
                            <button type="button" className="ms-p-work-cover" disabled={coverBusyId === work.id}
                                aria-label={coverUrls[work.id] ? "放大预览专辑封面" : "生成专辑封面"}
                                title={coverUrls[work.id] ? "点击预览封面" : "生成专辑封面"}
                                onClick={() => coverUrls[work.id] ? setCoverPreviewWorkId(work.id) : void generateWorkCover(work)}>
                                {coverUrls[work.id] ? <img src={coverUrls[work.id]} alt={`${work.title} 专辑封面`} />
                                    : <span>{coverBusyId === work.id ? "生成中…" : "+封面"}</span>}
                            </button>
                            <div className="ms-p-work-info">
                                <div className="ms-p-work-title">{work.title}</div>
                                <div className="ms-p-work-meta"><span>{work.characterName || "TA"}</span><span>{work.kind === "cover" ? "翻唱" : "原创"}</span>
                                    <time dateTime={new Date(work.createdAt).toISOString()}>{new Date(work.createdAt).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })}</time>
                                </div>
                            </div>
                        </div>
                        <div className="ms-p-work-actions">
                            <button type="button" className="ms-btn" onClick={() => void playWork(work)}>{playingId === work.id ? "再听" : "播放"}</button>
                            <button type="button" className="ms-btn" onClick={() => void addWorkToLibrary(work)}>加入曲库</button>
                            <button type="button" className="ms-btn" onClick={() => void exportWork(work)}>导出</button>
                            <button type="button" className="ms-btn" style={confirmDeleteId === work.id ? { background: "#f7e6e8", color: "#a45f68" } : undefined}
                                onClick={() => { if (confirmDeleteId === work.id) void deleteWork(work.id); else setConfirmDeleteId(work.id); }}>{confirmDeleteId === work.id ? "确认删除" : "删除"}</button>
                        </div>
                    </div>
                ))}
                {playingUrl && <audio controls src={playingUrl} onEnded={() => setPlayingId("")} style={{ width: "100%", marginTop: 10 }} />}
            </div>
            <input ref={coverUploadInputRef} type="file" accept="image/*" hidden onChange={(event) => void uploadWorkCoverImage(event)} />
            {previewWork && coverUrls[previewWork.id] && (
                <div role="dialog" aria-modal="true" aria-label="专辑封面预览" onClick={() => setCoverPreviewWorkId("")}
                    style={{ position: "fixed", inset: 0, zIndex: 10050, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 14, padding: 20, background: "rgba(18,14,22,.88)" }}>
                    <div onClick={(event) => event.stopPropagation()} style={{ width: "min(82vw,420px)", display: "grid", gap: 12 }}>
                        <img src={coverUrls[previewWork.id]} alt={previewWork.title + " 专辑封面预览"} style={{ display: "block", width: "100%", aspectRatio: "1", objectFit: "contain", borderRadius: 16, background: "#211b25", boxShadow: "0 16px 48px rgba(0,0,0,.35)" }} />
                        <div style={{ color: "#fff", textAlign: "center", fontSize: 14 }}>{previewWork.title} · 专辑封面</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(2,minmax(0,1fr))", gap: 8 }}>
                            <button type="button" className="ms-btn" onClick={() => void saveWorkCoverImage(previewWork)}>保存图片</button>
                            <button type="button" className="ms-btn" disabled={coverBusyId === previewWork.id} onClick={() => void generateWorkCover(previewWork)}>{coverBusyId === previewWork.id ? "生成中…" : "重新生成"}</button>
                            <button type="button" className="ms-btn" onClick={() => { setCoverUploadTargetId(previewWork.id); coverUploadInputRef.current?.click(); }}>上传替换</button>
                            <button type="button" className="ms-btn" onClick={() => void deleteWorkCoverImage(previewWork)}>删除封面</button>
                        </div>
                        <button type="button" className="ms-btn primary" onClick={() => setCoverPreviewWorkId("")}>关闭预览</button>
                    </div>
                </div>
            )}

            <details className="ms-p-card">
                <summary>高级：唱法与降调</summary>
                <label className="ms-label" htmlFor="ms-p-style" style={{ marginTop: 12 }}>唱法</label>
                <select id="ms-p-style" className="ms-p-input" value={styleId} onChange={(event) => {
                    const next = HAIMIAN_SINGING_STYLES.find((item) => item.id === event.target.value);
                    setStyleId(next?.id ?? MANUAL_STYLE_ID);
                    if (next) {
                        setStyleText(next.text);
                        // 手动版提示词里的唱法行也跟着换，避免选了唱法但提交的仍是旧描述。
                        if (coverPromptCustomized) {
                            const line = `演唱风格：${next.text}。`;
                            const updated = /^演唱风格：.*$/m.test(coverPromptDraft)
                                ? coverPromptDraft.replace(/^演唱风格：.*$/m, line)
                                : `${coverPromptDraft.trimEnd()}\n${line}`;
                            setCoverPromptDraft(updated);
                            kvSet(COVER_PROMPT_KEY, JSON.stringify({ custom: true, text: updated }));
                        }
                    }
                }}>
                    {HAIMIAN_SINGING_STYLES.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                    <option value={MANUAL_STYLE_ID}>自定义</option>
                </select>
                <textarea className="ms-p-area" style={{ marginTop: 8 }} aria-label="唱法描述" value={styleText} onChange={(event) => { setStyleText(event.target.value); setStyleId(MANUAL_STYLE_ID); }} rows={3} />
                <div className="ms-sub">唱法请用英文音乐术语（breathy、legato、dry vocal 等）。中文描述可能被海绵拒绝。</div>
                <label className="ms-label" htmlFor="ms-p-pitch" style={{ marginTop: 12 }}>降调</label>
                <select id="ms-p-pitch" className="ms-p-input" value={pitchShift} onChange={(event) => setPitchShift(event.target.value)}>
                    {HAIMIAN_PITCH_SHIFTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                </select>
                <label className="ms-label" htmlFor="ms-p-original" style={{ marginTop: 12 }}>原唱是</label>
                <select id="ms-p-original" className="ms-p-input" value={originalVoice} onChange={(event) => setOriginalVoice(event.target.value as OriginalVoice)}>
                    <option value="unknown">不指定</option>
                    <option value="female">女声</option>
                    <option value="male">男声</option>
                </select>
                <div className="ms-sub">翻唱时如果 TA 的音色明显比原唱低（比如女声原曲、男声角色），可以降 7 个半音试试。1 到 4 个半音容易让段落错位，所以没有提供。</div>
                <label className="ms-label" htmlFor="ms-p-cover-prompt" style={{ marginTop: 12 }}>翻唱提示词（可改）</label>
                <textarea
                    id="ms-p-cover-prompt"
                    className="ms-p-area"
                    aria-label="翻唱提示词"
                    rows={7}
                    value={coverPromptText}
                    onChange={(event) => {
                        const text = event.target.value;
                        setCoverPromptDraft(text);
                        setCoverPromptCustomized(true);
                        kvSet(COVER_PROMPT_KEY, JSON.stringify({ custom: true, text }));
                    }}
                />
                <div className="ms-p-row" style={{ margin: "8px 0 0", alignItems: "flex-start" }}>
                    <button type="button" className="ms-btn" onClick={() => {
                        setCoverPromptCustomized(false);
                        setCoverPromptDraft("");
                        kvSet(COVER_PROMPT_KEY, JSON.stringify({ custom: false, text: "" }));
                    }}>恢复自动生成</button>
                    <span className="ms-sub" style={{ margin: 0, flex: 1 }}>自动版会把唱法、降调、原唱声部、歌词时间锚点拼进去；手动改过就按你的原文提交。</span>
                </div>
            </details>

            <details className="ms-p-card">
                <summary>高级：手动填参考歌曲</summary>
                <div className="ms-sub" style={{ margin: "10px 0" }}>自动选歌失败时，可以在电脑上打开海绵音乐导入这首歌，再把导入记录粘贴进来。</div>
                <input className="ms-p-input" style={{ fontSize: 12 }} aria-label="参考歌曲 item_id" inputMode="numeric" value={manualItemId} onChange={(event) => setManualItemId(event.target.value.replace(/[^0-9]/g, ""))} placeholder="item_id" />
                <textarea className="ms-p-area" style={{ marginTop: 8 }} aria-label="导入记录" value={manualReceipt} onChange={(event) => setManualReceipt(event.target.value)} rows={3} placeholder="或粘贴海绵音乐导入完成后的响应 JSON" />
                <button type="button" className="ms-btn" style={{ marginTop: 8 }} disabled={!manualReceipt.trim()} onClick={() => {
                    try {
                        setManualItemId(extractHaimianReferenceItem(manualReceipt).itemId);
                        setCoverNote("已经从导入记录里识别出 item_id。");
                    } catch (error) {
                        setCoverNote(errorMessage(error));
                    }
                }}>从记录里识别</button>
            </details>

            <details className="ms-p-card" ref={settingsRef}>
                <summary>设置：海绵音乐与其他歌声服务</summary>
                <label className="ms-label" htmlFor="ms-p-cookie" style={{ marginTop: 12 }}>海绵音乐 Cookie</label>
                <input id="ms-p-cookie" className="ms-p-input" type="password" autoComplete="off" spellCheck={false} value={cookie} onChange={(event) => { setCookie(event.target.value); setSettingsNote(""); }} onFocus={(event) => { const input = event.currentTarget; window.setTimeout(() => { try { input.scrollIntoView({ block: "center", behavior: "smooth" }); } catch { /* 旧 WebView 不支持 options */ } }, 320); }} placeholder="粘贴完整 Cookie（只用你自己的账号）" style={{ fontSize: 11 }} />
                <div className="ms-p-row">
                    <button type="button" className="ms-btn" onClick={() => setSettingsNote("Cookie 已保存在这台设备上。")}>保存</button>
                    <button type="button" className="ms-btn" onClick={() => { setCookie(""); setSettingsNote("已清除本机的海绵音乐 Cookie。"); }}>清除</button>
                    {settingsNote && <span className="ms-sub" role="status">{settingsNote}</span>}
                </div>
                <div className="ms-sub">用电脑浏览器登录 haimian.com，按 F12 打开 Network，随便点一个请求，复制请求头里完整的 Cookie。它只保存在这台设备上。</div>
                <div className="ms-p-divider" />
                <div className="ms-label">备用：ElevenLabs</div>
                <div className="ms-sub" style={{ marginBottom: 8 }}>需要你自己的 ElevenLabs Key 并开通音乐权限。它不用角色音色，唱出来是服务自带的声音。</div>
                <input className="ms-p-input" style={{ fontSize: 12, marginBottom: 8 }} aria-label="备用服务 API Key" type="password" autoComplete="off" value={singingConfig.apiKey} onChange={(event) => setSingingConfig((current) => ({ ...current, apiKey: event.target.value }))} placeholder="API Key" />
                <input className="ms-p-input" style={{ fontSize: 12, marginBottom: 8 }} aria-label="备用服务音色 ID" value={singingConfig.finetuneId} onChange={(event) => setSingingConfig((current) => ({ ...current, finetuneId: event.target.value }))} placeholder="Music Finetune ID（可选）" />
                <div className="ms-p-row">
                    <select aria-label="备用服务模型" className="ms-p-input" style={{ fontSize: 12 }} value={singingConfig.modelId} onChange={(event) => setSingingConfig((current) => ({ ...current, modelId: event.target.value as SingingConfig["modelId"] }))}>
                        <option value="music_v2_5">Music v2.5</option>
                        <option value="music_v2">Music v2</option>
                        <option value="music_v1">Music v1</option>
                    </select>
                    <button type="button" className="ms-btn" onClick={() => kvSet(SINGING_CONFIG_KEY, JSON.stringify(singingConfig))}>保存</button>
                </div>
                <button type="button" className="ms-btn" style={{ width: "100%" }} disabled={fallbackBusy || !singingConfig.apiKey.trim() || !lyrics.trim()} onClick={() => void singWithFallback()}>{fallbackBusy ? "备用服务生成中…" : "用备用服务唱「TA 唱原创」里的歌词"}</button>
            </details>
            </>}
        </div>
    );
}
