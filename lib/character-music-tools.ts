// lib/character-music-tools.ts
// 角色主动弹奏/演唱：角色自己填参数，系统生成、播放、留档，并把结果作为工具消息
// 回传给角色。演奏走本地合成器；演唱优先用海绵（角色音色），没有海绵再用 ElevenLabs。

import type { Character } from "./character-types";
import { loadCharacters } from "./character-storage";
import { pushChatMessage } from "./chat-storage";
import { CHARACTER_MUSIC_CAPABILITY_ID, getInternalCapability } from "./internal-capability-storage";
import { kvGet } from "./kv-db";
import { applyInstrumentPhrasing, isPerformanceInstrument, writeCharacterPerformance, writeCharacterSong, type PerformanceInstrument } from "./music-studio-ai";
import { renderStudioWav } from "./music-studio-audio-export";
import { getMusicControlBridge } from "./music-control-bridge";
import type { StudioTrack } from "./music-studio-engine";
import { addStudioWork, loadVoiceBindings } from "./music-studio-library";
import { saveStudioPerformance } from "./music-studio-performances";
import { getAudioDuration, saveTrack, type MusicTrack } from "./music-storage";
import { downloadHaimianSong, getHaimianTask, importHaimianSongByLink, readHaimianSourceVid, readHaimianTaskPayload, submitHaimianCover, submitHaimianOriginal } from "./music-studio-haimian";
import { generateSungSong, type SingingConfig } from "./music-studio-singing";
import type { ToolCall, ToolExecutionContext, ToolResult } from "./tool-executor";

const HAIMIAN_CONFIG_KEY = "music-studio-haimian-config-v1";
const SINGING_CONFIG_KEY = "music-studio-singing-config-v1";
const HAIMIAN_POLL_INTERVAL_MS = 10_000;
const HAIMIAN_POLL_ATTEMPTS = 36;

const INSTRUMENT_LABELS: Record<PerformanceInstrument, string> = {
    piano: "钢琴",
    guitar: "吉他",
    violin: "小提琴",
    synth: "合成器",
};


function isRecord(value: unknown): value is Record<string, unknown> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function readJson(value: string | null): Record<string, unknown> {
    if (!value) return {};
    try {
        const parsed = JSON.parse(value);
        return isRecord(parsed) ? parsed : {};
    } catch {
        return {};
    }
}

function clean(value: unknown, max = 2000): string {
    return String(value ?? "").trim().slice(0, max);
}

function compactError(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function resolveCharacter(context?: ToolExecutionContext): Promise<Character | null> {
    const characterId = context?.characterId;
    if (!characterId) return null;
    return loadCharacters().find(item => item.id === characterId) ?? null;
}

function appendSystemEntry(sessionId: string | undefined, content: string): void {
    if (!sessionId) return;
    try {
        pushChatMessage({ sessionId, role: "system", content });
    } catch {
        // 留档/播放已经成功，系统消息写不进去不能反过来让工具失败。
    }
}

function musicTrackFor(input: {
    id: string;
    title: string;
    character: Character;
    album: string;
    duration: number;
    lyrics?: string;
}): MusicTrack {
    return {
        id: input.id,
        title: input.title,
        artist: input.character.name,
        album: input.album,
        duration: Math.max(1, Math.round(input.duration)),
        lyrics: input.lyrics,
        liked: false,
        addedAt: new Date().toISOString(),
    };
}

async function playTrack(track: MusicTrack, audio: Blob): Promise<boolean> {
    await saveTrack(track, audio);
    const bridge = getMusicControlBridge();
    if (!bridge) return false;
    try {
        const result = await bridge.playTrack(track);
        return result.ok;
    } catch {
        return false;
    }
}

async function performForUser(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const character = await resolveCharacter(context);
    if (!character) return { name: call.name, success: false, error: "缺少角色上下文", continueConversation: false, persistToHistory: false };
    const requested = clean(call.args?.instrument, 40);
    const instrument: PerformanceInstrument = isPerformanceInstrument(requested) ? requested : "piano";
    const prompt = clean(call.args?.prompt, 1200);
    const bars = Math.max(8, Math.min(24, Math.round(Number(call.args?.bars) || 16)));
    const written = await writeCharacterPerformance({
        character,
        instrument,
        prompt: prompt || "弹一首你现在最想弹给用户听的曲子。",
        bars,
        signal: context?.signal,
    });
    const piece = { ...written, characterId: character.id, characterName: character.name };
    saveStudioPerformance(piece);
    const events = applyInstrumentPhrasing(piece.events, instrument);
    const track: StudioTrack = {
        id: instrument,
        name: INSTRUMENT_LABELS[instrument],
        instrument,
        events,
        muted: false,
        solo: false,
        volume: 85,
    };
    const audio = await renderStudioWav({ tracks: [track], drumPattern: [], bpm: piece.bpm, masterVolume: 90 });
    const duration = events.reduce((max, event) => Math.max(max, event.startBeat + event.durationBeats), 0) * 60 / piece.bpm + 2.8;
    const musicTrack = musicTrackFor({
        id: `ta-performance-${Date.now().toString(36)}`,
        title: piece.title,
        character,
        album: "TA 的演奏",
        duration,
    });
    const played = await playTrack(musicTrack, audio);
    const summary = `${character.name} 为你弹了《${piece.title}》（${INSTRUMENT_LABELS[instrument]}，约 ${bars} 小节），已留档并放进曲库${played ? "，现在正在播放" : ""}。`;
    appendSystemEntry(context?.sessionId, `（${summary}）`);
    return {
        name: call.name,
        success: true,
        data: summary + (played ? "" : " 播放器没有启动，可以去「音乐 → 演奏」或曲库里点开听。"),
        userNotice: `${character.name} 为你弹了一段《${piece.title}》`,
        continueConversation: true,
        persistToHistory: true,
    };
}

async function waitForHaimianSong(cookie: string, taskId: string, expectedSourceVid: string, signal?: AbortSignal): Promise<string> {
    for (let attempt = 0; attempt < HAIMIAN_POLL_ATTEMPTS; attempt += 1) {
        if (signal?.aborted) throw new Error("已取消等待海绵生成。");
        await new Promise(resolve => setTimeout(resolve, HAIMIAN_POLL_INTERVAL_MS));
        const task = await getHaimianTask(cookie, taskId);
        const payload = readHaimianTaskPayload(task);
        const vid = typeof payload.vid === "string" ? payload.vid : "";
        const status = Number(task.status);
        if (status === 3 || (vid && Number(payload.progress ?? 0) >= 100)) {
            if (!vid) throw new Error("海绵任务结束了，但没有返回成品。");
            const actualSourceVid = readHaimianSourceVid(task);
            if (expectedSourceVid && actualSourceVid && actualSourceVid !== expectedSourceVid) {
                throw new Error("海绵这次用的参考歌曲和指定链接不一致，成品没有保存。");
            }
            return vid;
        }
        if (status === 4 || status === 5) throw new Error("海绵生成失败：" + clean(payload.message ?? payload.reason, 200));
    }
    throw new Error("海绵等了很久还没唱完，成品可能会稍后出现在海绵音乐的「我的作品」里。");
}

async function singWithHaimian(input: {
    call: ToolCall;
    character: Character;
    mode: "original" | "cover";
    title: string;
    lyrics: string;
    style: string;
    context?: ToolExecutionContext;
}): Promise<{ track: MusicTrack; audio: Blob; played: boolean; workTitle: string } | null> {
    const config = readJson(kvGet(HAIMIAN_CONFIG_KEY));
    const cookie = clean(config.cookie, 24000);
    // 新版本把音色按角色存在 music-studio-voices-v1；旧版本只有一个 voiceId。
    const voiceId = clean(loadVoiceBindings()[input.character.id]?.voiceId || config.voiceId, 40);
    if (!cookie || !voiceId) return null;

    let taskId: string;
    let expectedSourceVid = "";
    let finalTitle = input.title.trim() || (input.mode === "cover" ? "翻唱" : "原创");
    if (input.mode === "cover") {
        const link = clean(input.call.args?.referenceLink, 600);
        if (!link) throw new Error("翻唱需要用户提供网易云等歌曲链接；没有链接就先唱原创。");
        const song = await importHaimianSongByLink(cookie, link);
        expectedSourceVid = song.vid;
        finalTitle = input.title.trim() || song.title || "翻唱";
        taskId = await submitHaimianCover({
            cookie,
            voiceId,
            itemId: song.itemId,
            title: finalTitle,
            lyrics: input.lyrics,
            prompt: input.style || "warm intimate pop, expressive lead vocal",
        });
    } else {
        taskId = await submitHaimianOriginal({
            cookie,
            voiceId,
            title: finalTitle,
            lyrics: input.lyrics,
            prompt: input.style || "warm intimate pop, expressive lead vocal",
        });
    }
    const vid = await waitForHaimianSong(cookie, taskId, expectedSourceVid, input.context?.signal);
    const { audio, url } = await downloadHaimianSong(cookie, vid);
    const work = await addStudioWork({
        kind: input.mode,
        title: finalTitle,
        character: input.character,
        note: input.mode === "cover" ? "翻唱" : "原创",
        audio,
        url,
    });
    const track = musicTrackFor({
        id: `studio-${work.id}`,
        title: finalTitle,
        character: input.character,
        album: "角色音乐工作室",
        duration: await getAudioDuration(audio),
        lyrics: input.lyrics,
    });
    return { track, audio, played: await playTrack(track, audio), workTitle: work.title };
}

async function singWithElevenLabs(input: {
    call: ToolCall;
    character: Character;
    mode: "original" | "cover";
    title: string;
    lyrics: string;
    style: string;
    context?: ToolExecutionContext;
}): Promise<{ track: MusicTrack; audio: Blob; played: boolean; workTitle: string } | null> {
    const config = readJson(kvGet(SINGING_CONFIG_KEY));
    const apiKey = clean(config.apiKey, 200);
    if (!apiKey) return null;
    const finalTitle = input.title.trim() || (input.mode === "cover" ? "翻唱" : "原创");
    const singingConfig: SingingConfig = {
        apiKey,
        finetuneId: clean(config.finetuneId, 200),
        modelId: config.modelId === "music_v2" || config.modelId === "music_v1" ? config.modelId : "music_v2_5",
        lengthMs: Math.max(3000, Math.min(600000, Number(config.lengthMs) || 120000)),
    };
    const audio = await generateSungSong({
        config: singingConfig,
        title: finalTitle,
        lyrics: input.lyrics,
        characterName: input.character.name,
        characterPersona: input.character.persona || "",
        stylePrompt: input.style,
        signal: input.context?.signal,
    });
    const work = await addStudioWork({
        kind: input.mode,
        title: finalTitle,
        character: input.character,
        note: "ElevenLabs",
        audio,
        url: "",
    });
    const track = musicTrackFor({
        id: `studio-${work.id}`,
        title: finalTitle,
        character: input.character,
        album: "角色音乐工作室",
        duration: await getAudioDuration(audio),
        lyrics: input.lyrics,
    });
    return { track, audio, played: await playTrack(track, audio), workTitle: work.title };
}

async function singForUser(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const character = await resolveCharacter(context);
    if (!character) return { name: call.name, success: false, error: "缺少角色上下文", continueConversation: false, persistToHistory: false };
    const mode = call.args?.mode === "cover" ? "cover" : "original";
    const prompt = clean(call.args?.prompt, 1200);
    let title = clean(call.args?.title, 60);
    let style = clean(call.args?.style, 600);
    let lyrics = clean(call.args?.lyrics, 6000);
    // 原创由角色自己写词；翻唱必须用用户给的原词，不能拿新写的词冒充原曲。
    if (mode === "original" || !lyrics) {
        const written = await writeCharacterSong({
            character,
            prompt: prompt || "唱一首你现在最想唱给用户听的歌。",
            signal: context?.signal,
        });
        title = title || written.title;
        style = style || written.style;
        lyrics = lyrics || written.lyrics;
    }
    if (mode === "cover" && !lyrics) {
        throw new Error("翻唱需要原曲歌词。请让用户把歌词发给你，或先唱一首原创。");
    }
    let result = await singWithHaimian({ call, character, mode, title, lyrics, style, context });
    if (!result) result = await singWithElevenLabs({ call, character, mode, title, lyrics, style, context });
    if (!result) {
        throw new Error("还没有可用的演唱声源：请先在音乐工作室配置海绵 Cookie + 角色音色，或 ElevenLabs API Key。");
    }
    const summary = `${character.name} 为你唱了《${result.workTitle}》（${mode === "cover" ? "翻唱" : "原创"}），已留档并放进曲库${result.played ? "，现在正在播放" : ""}。`;
    appendSystemEntry(context?.sessionId, `（${summary}）`);
    return {
        name: call.name,
        success: true,
        data: summary + (result.played ? "" : " 播放器没有启动，可以去「音乐 → 演唱」或曲库里点开听。"),
        userNotice: `${character.name} 为你唱了《${result.workTitle}》`,
        continueConversation: true,
        persistToHistory: true,
    };
}

export function isCharacterMusicToolName(name: string): boolean {
    return name === "弹给用户听" || name === "唱给用户听";
}

export async function executeCharacterMusicTool(call: ToolCall, context?: ToolExecutionContext): Promise<ToolResult> {
    const capability = getInternalCapability(CHARACTER_MUSIC_CAPABILITY_ID);
    if (!capability || !capability.enabled || capability.mode === "off") {
        return { name: call.name, success: false, error: "角色音乐能力未启用", continueConversation: false, persistToHistory: false, userNotice: "角色音乐能力未启用" };
    }
    try {
        return call.name === "弹给用户听" ? await performForUser(call, context) : await singForUser(call, context);
    } catch (error) {
        return {
            name: call.name,
            success: false,
            error: compactError(error),
            userNotice: call.name === "弹给用户听" ? "这次没能弹成" : "这次没能唱成",
            continueConversation: false,
            persistToHistory: false,
        };
    }
}
