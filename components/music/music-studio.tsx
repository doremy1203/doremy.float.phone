"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { MusicStudioEngine, STUDIO_INSTRUMENTS, STUDIO_DEFAULT_TONES, type StudioInstrument, type StudioNoteEvent } from "@/lib/music-studio-engine";
import { kvGet, kvSet, kvRemove } from "@/lib/kv-db";
import { renderStudioWav } from "@/lib/music-studio-audio-export";
import { exportStudioMidi } from "@/lib/music-studio-midi-export";
import { loadCharacters } from "@/lib/character-storage";
import { applyInstrumentPhrasing, isPerformanceInstrument, sanitizePerformanceNotes, writeCharacterPerformance, type PerformanceInstrument } from "@/lib/music-studio-ai";
import { loadStudioPerformances, saveStudioPerformance, type StudioPerformance } from "@/lib/music-studio-performances";
import MusicStudioPerform from "./music-studio-perform";
import TaInstrumentView, { resolveTaKeyRange } from "./ta-keyboard";

const PITCH_NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const PITCH_RANGE = 24;
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);
const WHITE_KEY_COUNT = 14;
const DRUM_STEPS = [36, 38, 42];
const STEP_COUNT = 16;
const PROJECT_KEY = "music-studio-project-v1";
type StudioView = "play" | "arrange" | "perform";
type SavedTrack = { instrument: StudioInstrument; events: StudioNoteEvent[]; muted?: boolean; solo?: boolean; volume?: number };
type SavedProject = { instrument?: StudioInstrument; bpm?: number; events?: StudioNoteEvent[]; tracks?: SavedTrack[]; drumPattern?: boolean[][]; title?: string; lyrics?: string; creationPrompt?: string; taPiece?: unknown; view?: StudioView };
/** TA 写的独奏。单独保存，不覆盖你自己录的东西。 */
type TaPiece = { title: string; bpm: number; instrument: PerformanceInstrument; events: StudioNoteEvent[]; characterId: string; characterName: string };
const EMPTY_DRUM_PATTERN = () => DRUM_STEPS.map(() => Array.from({ length: STEP_COUNT }, () => false));
const createTracks = () => STUDIO_INSTRUMENTS.map((item) => ({ id: item.id, name: item.name, instrument: item.id, events: [] as StudioNoteEvent[], muted: false, solo: false, volume: 100 }));

function lastBeat(events: StudioNoteEvent[]): number {
  return events.reduce((max, event) => Math.max(max, event.startBeat + event.durationBeats), 0);
}

function readTaPiece(value: unknown): TaPiece | null {
  if (!value || typeof value !== "object") return null;
  const saved = value as { title?: unknown; bpm?: unknown; instrument?: unknown; events?: unknown; characterId?: unknown; characterName?: unknown };
  if (typeof saved.instrument !== "string" || !isPerformanceInstrument(saved.instrument) || !Array.isArray(saved.events)) return null;
  const events = sanitizePerformanceNotes(saved.events, saved.instrument);
  if (!events.length) return null;
  return {
    title: typeof saved.title === "string" && saved.title ? saved.title : "TA 的独奏",
    bpm: typeof saved.bpm === "number" && saved.bpm >= 50 && saved.bpm <= 180 ? saved.bpm : 96,
    instrument: saved.instrument,
    events,
    characterId: typeof saved.characterId === "string" ? saved.characterId : "",
    characterName: typeof saved.characterName === "string" ? saved.characterName : "TA",
  };
}

export default function MusicStudio() {
  const engine = useMemo(() => new MusicStudioEngine(), []);
  const [instrument, setInstrument] = useState<StudioInstrument>("piano");
  const selectedTone = STUDIO_DEFAULT_TONES[instrument];
  const [bpm, setBpm] = useState(96);
  const [volume, setVolume] = useState(72);
  const [tracks, setTracks] = useState(createTracks);
  const [selectedTrackId, setSelectedTrackId] = useState<StudioInstrument>("piano");
  const events = tracks.find((track) => track.id === selectedTrackId)?.events ?? [];
  const setEvents = useCallback((updater: StudioNoteEvent[] | ((previous: StudioNoteEvent[]) => StudioNoteEvent[])) => {
    setTracks((previous) => previous.map((track) => track.id === selectedTrackId
      ? { ...track, events: typeof updater === "function" ? updater(track.events) : updater }
      : track));
  }, [selectedTrackId]);
  const [drumPattern, setDrumPattern] = useState<boolean[][]>(EMPTY_DRUM_PATTERN);
  const [recording, setRecording] = useState(false);
  const [countingIn, setCountingIn] = useState(false);
  const [metronome, setMetronome] = useState(true);
  const [countIn, setCountIn] = useState(true);
  const [octaveShift, setOctaveShift] = useState(0);
  const [beatPulse, setBeatPulse] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState("点按琴键即可开始演奏");
  const [view, setView] = useState<StudioView>("play");
  const [songTitle, setSongTitle] = useState("未命名作品");
  const [lyrics, setLyrics] = useState("");
  const [creationPrompt, setCreationPrompt] = useState("");
  const [characters, setCharacters] = useState<ReturnType<typeof loadCharacters>>([]);
  const [selectedCharacterId, setSelectedCharacterId] = useState("");
  const [taPiece, setTaPiece] = useState<TaPiece | null>(null);
  const [taPlaying, setTaPlaying] = useState(false);
  const [taLit, setTaLit] = useState<Set<number>>(() => new Set());
  const [taBar, setTaBar] = useState(0);
  const [taGenerating, setTaGenerating] = useState(false);
  const [taStatus, setTaStatus] = useState("");
  const [performanceVersion, setPerformanceVersion] = useState(0);
  /** 时间轴上选中的音符，用于微调（音高/拍位/时值/删除）。 */
  const [selectedNote, setSelectedNote] = useState<{ trackId: StudioInstrument; noteId: string } | null>(null);
  const [arrangeOptions, setArrangeOptions] = useState<StudioPerformance[]>([]);
  const [arrangePickId, setArrangePickId] = useState("");
  const projectInputRef = useRef<HTMLInputElement>(null);
  const startedAt = useRef(0);
  const activeKeys = useRef(new Map<number, string>());
  const activeNoteMeta = useRef(new Map<number, { id: string; instrument: StudioInstrument; trackId: StudioInstrument; recorded: boolean; startBeat: number }>());
  const recordingStarts = useRef(new Map<string, number>());
  const countInTimer = useRef<number | null>(null);
  const metronomeTimer = useRef<number | null>(null);
  const undoStack = useRef<Array<{ tracks: typeof tracks; drumPattern: boolean[][]; bpm?: number }>>([]);
  /** 每次 TA 开弹换一个编号；被「停止」或别的播放打断后，旧的回调就不再生效。 */
  const taSession = useRef(0);
  const taLitCounts = useRef(new Map<number, number>());
  const PITCHES = Array.from({ length: PITCH_RANGE }, (_, index) => 60 + octaveShift * 12 + index);
  const pushUndo = useCallback((extra?: { bpm: number }) => {
    undoStack.current.push({ tracks, drumPattern: drumPattern.map((row) => [...row]), bpm: extra?.bpm });
    if (undoStack.current.length > 30) undoStack.current.shift();
  }, [drumPattern, tracks]);
  const undoLast = () => {
    const previous = undoStack.current.pop();
    if (!previous) return;
    setTracks(previous.tracks);
    setDrumPattern(previous.drumPattern);
    if (previous.bpm !== undefined) setBpm(previous.bpm);
    setMessage("已撤销上一步演奏或编辑");
  };

  useEffect(() => {
    try {
      const raw = kvGet(PROJECT_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as SavedProject;
        if (saved.instrument && STUDIO_INSTRUMENTS.some((item) => item.id === saved.instrument)) { setInstrument(saved.instrument); setSelectedTrackId(saved.instrument); }
        if (Array.isArray(saved.tracks)) setTracks(createTracks().map((base) => {
          const stored = saved.tracks!.find((track) => track.instrument === base.instrument);
          return stored ? { ...base, events: Array.isArray(stored.events) ? stored.events : [], muted: Boolean(stored.muted), solo: Boolean(stored.solo), volume: Math.max(0, Math.min(100, stored.volume ?? 100)) } : base;
        }));
        else if (Array.isArray(saved.events)) setTracks(createTracks().map((track) => ({ ...track, events: saved.events!.filter((event) => event.instrument === track.instrument) })));
        if (typeof saved.bpm === "number") setBpm(Math.max(50, Math.min(180, saved.bpm)));
        if (typeof saved.title === "string") setSongTitle(saved.title);
        if (typeof saved.lyrics === "string") setLyrics(saved.lyrics);
        if (typeof saved.creationPrompt === "string") setCreationPrompt(saved.creationPrompt);
        if (saved.view === "play" || saved.view === "arrange" || saved.view === "perform") setView(saved.view);
        const restoredPiece = readTaPiece(saved.taPiece);
        setTaPiece(restoredPiece);
        // 留档功能上线前弹过的曲子也补记一份，不让它只留在工程里。
        if (restoredPiece) {
          saveStudioPerformance(restoredPiece);
          setPerformanceVersion((value) => value + 1);
        }

        if (Array.isArray(saved.drumPattern) && saved.drumPattern.length === 3) setDrumPattern(saved.drumPattern.map((row) => Array.from({ length: STEP_COUNT }, (_, index) => Boolean(row?.[index]))));
      }
      // 旧版把海绵任务 ID 记在本机；现在由「听 TA 的」页签自己接续，这两项不再使用。
      kvRemove("music-studio-haimian-task-v1");
      kvRemove("music-studio-haimian-task-mode-v1");
    } catch { setMessage("上次作品读取失败，已为你打开空白工程"); }
    setLoaded(true);
  }, []);

  useEffect(() => {
    const refresh = () => {
      const next = loadCharacters();
      setCharacters(next);
      setSelectedCharacterId((current) => current && next.some((item) => item.id === current) ? current : next[0]?.id ?? "");
    };
    refresh();
    window.addEventListener("characters-updated", refresh);
    return () => window.removeEventListener("characters-updated", refresh);
  }, []);

  useEffect(() => engine.setVolume(volume / 100), [engine, volume]);

  useEffect(() => {
    if (metronomeTimer.current !== null) window.clearInterval(metronomeTimer.current);
    metronomeTimer.current = null;
    if (!recording || !metronome) return;
    let beat = 0;
    metronomeTimer.current = window.setInterval(() => {
      engine.metronomeTick(beat % 4 === 0);
      setBeatPulse((beat % 4) + 1);
      beat += 1;
    }, 60000 / bpm);
    return () => {
      if (metronomeTimer.current !== null) window.clearInterval(metronomeTimer.current);
      metronomeTimer.current = null;
    };
  }, [bpm, engine, metronome, recording]);


  useEffect(() => () => {
    if (countInTimer.current !== null) window.clearTimeout(countInTimer.current);
    if (metronomeTimer.current !== null) window.clearInterval(metronomeTimer.current);
    engine.dispose();
  }, [engine]);

  useEffect(() => {
    if (!loaded) return;
    kvSet(PROJECT_KEY, JSON.stringify({ instrument: selectedTrackId, bpm, tracks, drumPattern, title: songTitle, lyrics, creationPrompt, taPiece, view }));
  }, [bpm, creationPrompt, drumPattern, loaded, lyrics, selectedTrackId, songTitle, taPiece, tracks, view]);

  const preloadedRef = useRef(new Set<StudioInstrument>());
  const ensureAudio = useCallback(async () => {
    try {
      await engine.unlock();
      setReady(true);
      // 第一次用某个乐器时先报「正在加载」，采样下完再报「就绪」，避免以为已经能弹。
      if (instrument !== "drums" && !preloadedRef.current.has(instrument)) {
        preloadedRef.current.add(instrument);
        setMessage(`正在加载${STUDIO_INSTRUMENTS.find((item) => item.id === instrument)?.name ?? ""}音源…`);
        void engine.preloadInstrument(instrument)
          .then(() => setMessage("声音已就绪"))
          .catch((error) => setMessage(error instanceof Error ? error.message : "音源加载失败"));
      } else {
        setMessage("声音已就绪");
      }
      return true;
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "音频启动失败");
      return false;
    }
  }, [engine, instrument]);

  const noteOn = useCallback(async (pitch: number) => {
    // 自己的回放期间保持原样不响应；TA 弹奏（taPlaying）时不拦，跟着按只出声、不会被录进去。
    if (playing || activeKeys.current.has(pitch)) return;
    const id = `take-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeKeys.current.set(pitch, id);
    if (!ready && !(await ensureAudio())) {
      if (activeKeys.current.get(pitch) === id) activeKeys.current.delete(pitch);
      return;
    }
    if (activeKeys.current.get(pitch) !== id) return;
    // WebView may have suspended the context while backgrounded; resume before
    // playing so the key is not silent after returning to the app.
    if (ready) {
      try { await engine.unlock(); } catch { /* keep playing; the error below handles failures */ }
    }
    const trackId = selectedTrackId;
    const startBeat = recording ? Math.round(((performance.now() - startedAt.current) / 1000) * bpm / 60 * 4) / 4 : 0;
    activeNoteMeta.current.set(pitch, { id, instrument, trackId, recorded: recording, startBeat });
    try {
      await engine.preloadNote(instrument, pitch);
    } catch (error) {
      activeKeys.current.delete(pitch);
      activeNoteMeta.current.delete(pitch);
      setMessage(error instanceof Error ? error.message : instrument + " 音源加载失败");
      return;
    }
    if (activeKeys.current.get(pitch) !== id) return;
    engine.play(instrument, pitch, 0.82, instrument === "violin" ? 1.2 : 0.34, id, undefined, selectedTone);
    if (recording) {
      pushUndo();
      recordingStarts.current.set(id, startBeat);
      setEvents((prev) => [...prev, { id, instrument, pitch, velocity: 0.82, startBeat, durationBeats: instrument === "drums" ? 0.25 : 0.125, tone: selectedTone }]);
    }
  }, [bpm, engine, ensureAudio, instrument, playing, ready, recording, selectedTrackId, selectedTone, setEvents, pushUndo]);

  const noteOff = useCallback((pitch: number) => {
    const meta = activeNoteMeta.current.get(pitch);
    const id = meta?.id ?? activeKeys.current.get(pitch);
    if (!id) return;
    if ((meta?.instrument ?? instrument) !== "drums") engine.stop(id);
    if (meta?.recorded) {
      const elapsed = Math.max(0, (performance.now() - startedAt.current) / 1000);
      const endBeat = elapsed * bpm / 60;
      const durationBeats = Math.max(0.125, Math.ceil((endBeat - meta.startBeat) * 4) / 4);
      setTracks((previous) => previous.map((track) => track.id === meta.trackId
        ? { ...track, events: track.events.map((event) => event.id === id ? { ...event, durationBeats } : event) }
        : track));
      recordingStarts.current.delete(id);
    }
    activeKeys.current.delete(pitch);
    activeNoteMeta.current.delete(pitch);
  }, [bpm, engine, instrument]);

  const startRecording = async () => {
    if (!(await ensureAudio())) return;
    stopTa();
    engine.stopAll();
    activeKeys.current.clear();
    activeNoteMeta.current.clear();
    recordingStarts.current.clear();
    pushUndo();
    setTracks((previous) => previous.map((track) => track.id === selectedTrackId ? { ...track, events: [] } : track));
    setPlaying(false);
    const begin = () => {
      startedAt.current = performance.now();
      setRecording(true);
      setCountingIn(false);
      setMessage("正在录制 · 可以切换乐器继续录其他音轨");
    };
    if (countIn) {
      setCountingIn(true);
      setMessage("准备开始 · 4 拍倒数");
      let beat = 0;
      const tick = () => {
        engine.metronomeTick(beat % 4 === 0);
        setBeatPulse((beat % 4) + 1);
        beat += 1;
        if (beat < 4) countInTimer.current = window.setTimeout(tick, 60000 / bpm);
        else countInTimer.current = window.setTimeout(begin, 60000 / bpm);
      };
      tick();
    } else begin();
  };

  const stopRecording = () => {
    if (countInTimer.current !== null) window.clearTimeout(countInTimer.current);
    countInTimer.current = null;
    if (metronomeTimer.current !== null) window.clearInterval(metronomeTimer.current);
    metronomeTimer.current = null;
    setCountingIn(false);
    setRecording(false);
    for (const pitch of Array.from(activeKeys.current.keys())) noteOff(pitch);
    recordingStarts.current.clear();
    setMessage(events.length ? `已录下 ${events.length} 个音符` : "录制结束，还没有音符");
  };

  const playTake = async () => {
    const soloActive = tracks.some((track) => track.solo && !track.muted);
    const audibleTracks = tracks.filter((track) => !track.muted && track.volume > 0 && (!soloActive || track.solo));
    const drumTrack = tracks.find((track) => track.instrument === "drums");
    const drumsAudible = Boolean(drumTrack && !drumTrack.muted && drumTrack.volume > 0 && (!soloActive || drumTrack.solo));
    const patternEvents: StudioNoteEvent[] = drumsAudible ? drumPattern.flatMap((row, rowIndex) => row.flatMap((active, step) => active ? [{ id: `pattern-${rowIndex}-${step}`, instrument: "drums" as const, pitch: DRUM_STEPS[rowIndex], velocity: 0.78 * (drumTrack?.volume ?? 100) / 100, startBeat: step * 0.25, durationBeats: 0.18 }] : [])) : [];
    const emptyMessage = tracks.some((track) => track.events.length) || drumPattern.some((row) => row.some(Boolean))
      ? "当前没有可播放的轨道：检查是否全部静音或音量为 0"
      : "还没有可试听的音符：先录一段，或从 TA 的演奏记录加入编曲";
    if (!audibleTracks.some((track) => track.events.length) && !patternEvents.length) {
      setMessage(emptyMessage);
      return;
    }
    if (!(await ensureAudio())) return;
    stopTa();
    setRecording(false);
    if (metronomeTimer.current !== null) window.clearInterval(metronomeTimer.current);
    metronomeTimer.current = null;
    const mixedEvents = audibleTracks.flatMap((track) => track.events.map((event) => ({ ...event, velocity: event.velocity * track.volume / 100 })));
    const combinedEvents = [...mixedEvents, ...patternEvents];
    if (!combinedEvents.length) {
      setMessage(emptyMessage);
      return;
    }
    setPlaying(true);
    setMessage("正在播放你的作品");
    try {
      await engine.playSequence(combinedEvents, bpm, () => {
        setPlaying(false);
        setMessage("播放完成");
      });
    } catch (error) {
      // Sample downloads can fail or time out; never leave the play button stuck.
      setPlaying(false);
      setMessage(error instanceof Error ? `播放失败：${error.message}` : "播放失败，请检查网络后重试");
    }
  };

  const stopTa = () => {
    taSession.current += 1;
    engine.stopAll();
    taLitCounts.current.clear();
    setTaPlaying(false);
    setTaLit(new Set());
  };

  const playTaPiece = async (piece: TaPiece) => {
    setTaStatus("");
    if (!(await ensureAudio())) {
      setTaStatus("声音没能启动，请先点一下琴键。");
      return;
    }
    stopTa();
    if (recording || countingIn) stopRecording();
    setPlaying(false);
    const session = taSession.current;
    try {
      await engine.preloadInstrument(piece.instrument);
      if (session !== taSession.current) return;
      setTaBar(0);
      setTaPlaying(true);
      await engine.playSequence(piece.events, piece.bpm, () => {
        if (session !== taSession.current) return;
        taLitCounts.current.clear();
        setTaPlaying(false);
        setTaLit(new Set());
        setTaBar(Math.ceil(lastBeat(piece.events) / 4));
      }, (event, started) => {
        if (session !== taSession.current) return;
        const counts = taLitCounts.current;
        // 同一个音可能在和弦里被两个音符同时用到，用计数避免提前熄灭。
        const count = (counts.get(event.pitch) ?? 0) + (started ? 1 : -1);
        if (count > 0) counts.set(event.pitch, count); else counts.delete(event.pitch);
        setTaLit(new Set(counts.keys()));
        if (started) setTaBar(Math.floor(event.startBeat / 4) + 1);
      });
    } catch (error) {
      if (session !== taSession.current) return;
      setTaPlaying(false);
      setTaLit(new Set());
      setTaStatus(error instanceof Error ? error.message : "TA 的演奏没能开始，请检查网络后重试");
    }
  };

  const replayTa = () => {
    if (!taPiece || taGenerating) return;
    void playTaPiece(taPiece);
  };

  /**
   * 让角色写一段独奏，写好就在演奏页弹出来。
   * 还没离开原页签就失败时返回原因，由调用方显示；之后的失败显示在演奏页的 TA 面板里。
   */
  const requestTaPerformance = async (performInstrument: PerformanceInstrument, idea: string, bars?: number, apiConfigId?: string): Promise<string | null> => {
    const character = characters.find((item) => item.id === selectedCharacterId);
    if (!character) return "还没有角色，请先创建一个角色。";
    // 必须在点击手势里启动声音；等曲子写完再启动，浏览器可能不放行。
    if (!(await ensureAudio())) return "声音没能启动。请先去「演奏」点一下琴键，再回来试。";
    stopTa();
    if (recording || countingIn) stopRecording();
    setTaGenerating(true);
    setTaStatus("");
    setView("play");
    setMessage(`${character.name} 正在写曲子，大约一分钟…`);
    try {
      const written = await writeCharacterPerformance({ character, instrument: performInstrument, prompt: idea, bars, apiConfigId });
      const piece: TaPiece = { ...written, characterId: character.id, characterName: character.name };
      setTaPiece(piece);
      // 留档：TA 弹过的曲子都记一份，之后可以再听、加入编曲或导出音频 / MIDI。
      saveStudioPerformance(piece);
      setPerformanceVersion((value) => value + 1);
      // 曲子已经写好，先结束「正在写」状态：面板要显示曲名/小节数，「停止」也要能按。
      setTaGenerating(false);
      setMessage(`收到 ${character.name} 写的《${piece.title}》`);
      await playTaPiece(piece);
    } catch (error) {
      const text = error instanceof Error ? error.message : `${character.name} 这次没写出曲子，再让 TA 试一次。`;
      // TA 面板在失败后会收起，错误必须同时写到主状态栏，否则会一直停在「正在写曲子」。
      setTaStatus(text);
      setMessage(text);
    } finally {
      setTaGenerating(false);
    }
    return null;
  };

  /** 把一段 TA 的独奏接到编曲里对应乐器的音轨末尾（整小节处），不覆盖已有内容。 */
  const addPieceToArrangement = (piece: TaPiece) => {
    const target = tracks.find((track) => track.id === piece.instrument);
    const offset = target ? Math.ceil(lastBeat(target.events) / 4) * 4 : 0;
    const stamp = Date.now();
    pushUndo(bpm !== piece.bpm ? { bpm } : undefined);
    setTracks((previous) => previous.map((track) => track.id !== piece.instrument ? track : { ...track, events: [...track.events, ...piece.events.map((event, index) => ({ ...event, id: `ta-${stamp}-${index}`, startBeat: event.startBeat + offset }))] }));
    // 工程只有一个总速度，TA 的曲子按它自己的速度弹才不走样。
    setBpm(piece.bpm);
    setMessage(`《${piece.title}》已接进${STUDIO_INSTRUMENTS.find((item) => item.id === piece.instrument)?.name ?? ""}轨，第 ${offset / 4 + 1} 小节起 · 速度按 TA 的 ${piece.bpm} BPM`);
    setView("arrange");
  };

  const addTaToArrangement = () => {
    if (taPiece) addPieceToArrangement(taPiece);
  };

  const toTaPiece = (performance: StudioPerformance): TaPiece => ({
    title: performance.title,
    bpm: performance.bpm,
    instrument: performance.instrument,
    // 留档里旧曲子存的是当时的断音；播放 / 加入编曲时按乐器重新分句。
    events: applyInstrumentPhrasing(performance.events, performance.instrument),
    characterId: performance.characterId,
    characterName: performance.characterName,
  });

  /** 留档里点一首：当成当前曲子，跳到演奏页弹。 */
  const playArchivedPerformance = async (performance: StudioPerformance) => {
    const piece = toTaPiece(performance);
    stopTa();
    setTaPiece(piece);
    setView("play");
    await playTaPiece(piece);
  };

  /** 留档里点「加入编曲」。 */
  const addArchivedPerformance = (performance: StudioPerformance) => {
    addPieceToArrangement(toTaPiece(performance));
  };

  const exportProject = () => {
    const payload = { schemaVersion: 1, title: songTitle, bpm, timeSignature: { numerator: 4, denominator: 4 }, tracks, drumPattern, lyrics, creationPrompt, exportedAt: new Date().toISOString() };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${(songTitle || "music-project").replace(/[\\/:*?"<>|]/g, "_")}.music.json`;
    anchor.click();
    URL.revokeObjectURL(url);
    setMessage("工程文件已导出");
  };

  const importProject = async (file: File) => {
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object") throw new Error("工程文件格式不正确");
      const saved = parsed as { schemaVersion?: number; title?: string; bpm?: number; lyrics?: string; creationPrompt?: string; tracks?: SavedTrack[]; drumPattern?: boolean[][] };
      if (saved.schemaVersion !== 1 || !Array.isArray(saved.tracks)) throw new Error("这不是受支持的音乐工程文件");
      const nextTracks = createTracks().map((base) => {
        const source = saved.tracks!.find((track) => track.instrument === base.instrument);
        const validEvents = Array.isArray(source?.events) ? source.events.filter((event) => event && event.instrument === base.instrument && Number.isInteger(event.pitch) && event.pitch >= 0 && event.pitch <= 127 && Number.isFinite(event.startBeat) && event.startBeat >= 0 && Number.isFinite(event.durationBeats) && event.durationBeats > 0 && Number.isFinite(event.velocity) && event.velocity >= 0 && event.velocity <= 1).map((event) => ({ ...event, id: String(event.id || ("import-" + base.instrument + "-" + Math.random().toString(36).slice(2))) })) : [];
        return { ...base, events: validEvents, muted: Boolean(source?.muted), solo: Boolean(source?.solo), volume: Math.max(0, Math.min(100, Number(source?.volume ?? 100))) };
      });
      setTracks(nextTracks);
      if (Array.isArray(saved.drumPattern) && saved.drumPattern.length === 3) setDrumPattern(saved.drumPattern.map((row) => Array.from({ length: STEP_COUNT }, (_, index) => Boolean(row?.[index]))));
      else setDrumPattern(EMPTY_DRUM_PATTERN());
      if (typeof saved.title === "string") setSongTitle(saved.title.slice(0, 80));
      if (typeof saved.lyrics === "string") setLyrics(saved.lyrics);
      if (typeof saved.creationPrompt === "string") setCreationPrompt(saved.creationPrompt);
      if (typeof saved.bpm === "number") setBpm(Math.max(50, Math.min(180, saved.bpm)));
      setSelectedTrackId("piano"); setInstrument("piano"); setMessage("工程已导入并自动保存"); setView("arrange");
    } catch (error) { setMessage(error instanceof Error ? error.message : "工程导入失败"); }
    finally { if (projectInputRef.current) projectInputRef.current.value = ""; }
  };

  const exportMidi = () => {
    try {
      const blob = exportStudioMidi(tracks, drumPattern, bpm, songTitle);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${(songTitle || "music-project").replace(/[\\\\/:*?"<>|]/g, "_")}.mid`;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setMessage("MIDI 文件已导出，可用其他编曲软件继续编辑");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "MIDI 导出失败");
    }
  };

  const exportWav = async () => {
    try {
      setMessage("正在渲染 WAV 音频…");
      const blob = await renderStudioWav({ tracks, drumPattern, bpm, masterVolume: volume });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a"); anchor.href = url;
      anchor.download = (songTitle || "music-project").replace(/[\\/:*?"<>|]/g, "_") + ".wav";
      anchor.click(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setMessage("WAV 混音导出完成");
    } catch (error) { setMessage(error instanceof Error ? error.message : "WAV 导出失败"); }
  };
  const totalNotes = tracks.reduce((sum, track) => sum + track.events.length, 0);
  // 编曲页的「选择 TA 的曲子」：留档变化时刷新。
  useEffect(() => {
    setArrangeOptions(loadStudioPerformances());
  }, [performanceVersion]);
  const maxBeat = tracks.reduce((max, track) => track.events.reduce((trackMax, event) => Math.max(trackMax, event.startBeat + event.durationBeats), max), 16);
  const taRange = useMemo(() => taPiece ? resolveTaKeyRange(taPiece.events) : null, [taPiece]);

  const activeTrack = tracks.find((track) => track.instrument === selectedTrackId) ?? tracks[0];
  const selectedNoteData = (() => {
    if (!selectedNote) return null;
    const track = tracks.find((item) => item.instrument === selectedNote.trackId);
    const note = track?.events.find((event) => event.id === selectedNote.noteId);
    return track && note ? { track, note } : null;
  })();
  const patchNote = (patch: Partial<StudioNoteEvent>) => {
    if (!selectedNote) return;
    pushUndo();
    setTracks((previous) => previous.map((track) => track.instrument !== selectedNote.trackId ? track : {
      ...track,
      events: track.events.map((event) => event.id === selectedNote.noteId ? { ...event, ...patch } : event),
    }));
  };
  const deleteSelectedNote = () => {
    if (!selectedNote) return;
    pushUndo();
    setTracks((previous) => previous.map((track) => track.instrument !== selectedNote.trackId ? track : {
      ...track,
      events: track.events.filter((event) => event.id !== selectedNote.noteId),
    }));
    setSelectedNote(null);
  };
  const quantizeTrack = () => {
    if (!activeTrack) return;
    pushUndo();
    setTracks((previous) => previous.map((track) => track.id !== activeTrack.id ? track : {
      ...track,
      events: track.events.map((event) => ({
        ...event,
        startBeat: Math.max(0, Math.round(event.startBeat * 4) / 4),
        durationBeats: Math.max(0.25, Math.round(event.durationBeats * 4) / 4),
      })),
    }));
  };
  const transposeTrack = (semitones: number) => {
    if (!activeTrack) return;
    pushUndo();
    setTracks((previous) => previous.map((track) => track.id !== activeTrack.id ? track : {
      ...track,
      events: track.events.map((event) => ({ ...event, pitch: Math.min(127, Math.max(0, event.pitch + semitones)) })),
    }));
  };

  const pickedPerformance = arrangeOptions.find((item) => item.id === arrangePickId) ?? null;
  const addPickedToArrangement = () => {
    if (!pickedPerformance) return;
    addPieceToArrangement(toTaPiece(pickedPerformance));
  };
  /** 用选中的 TA 曲子替换该乐器当前轨（先撤销可还原）。 */
  const replaceTrackWithPicked = () => {
    if (!pickedPerformance) return;
    const piece = toTaPiece(pickedPerformance);
    pushUndo(bpm !== piece.bpm ? { bpm } : undefined);
    const stamp = Date.now();
    setTracks((previous) => previous.map((track) => track.id !== piece.instrument ? track : {
      ...track,
      events: piece.events.map((event, index) => ({ ...event, id: `ta-${stamp}-${index}` })),
    }));
    setBpm(piece.bpm);
    setMessage(`《${piece.title}》已替换${STUDIO_INSTRUMENTS.find((item) => item.id === piece.instrument)?.name ?? ""}轨 · 速度 ${piece.bpm} BPM`);
  };

  const drumPads = [
    { pitch: 36, label: "底鼓", symbol: "●" },
    { pitch: 38, label: "军鼓", symbol: "◉" },
    { pitch: 42, label: "踩镲", symbol: "✳" },
  ];

  /** 吉他的常用和弦（六根弦的开放把位），点一下从低弦到高弦扫过去。 */
  const guitarChords = [
    { name: "C", pitches: [48, 52, 55, 60, 64] },
    { name: "G", pitches: [43, 47, 50, 55, 59] },
    { name: "Am", pitches: [45, 48, 52, 57, 60] },
    { name: "F", pitches: [41, 45, 48, 53, 57] },
    { name: "Dm", pitches: [50, 53, 57, 62] },
    { name: "Em", pitches: [40, 43, 47, 52, 55] },
  ];

  /** 扫弦：相邻两音错开一点时间，听起来是一扫而过，而不是同时按下。 */
  const strumChord = (pitches: number[]) => {
    if (playing) return;
    pitches.forEach((pitch, index) => {
      const offset = index * 28;
      window.setTimeout(() => { void noteOn(pitch); }, offset);
      window.setTimeout(() => { noteOff(pitch); }, 900 + offset);
    });
  };

  const instrumentHint = instrument === "drums"
    ? "敲击鼓垫"
    : instrument === "guitar"
      ? "吉他"
      : instrument === "violin"
        ? "小提琴"
        : "触屏键盘";

  /** 乐器输入区：演奏页和编曲页各放一份，共用同一套状态，录到当前选中的轨。 */
  const renderInstrumentInput = () => (
      <div className="ms-panel">
        <div className="ms-toolbar" style={{ marginBottom: 10 }}>
          <span className="ms-step-label">我的乐器</span>
          <select
            aria-label="我的乐器"
            value={instrument}
            onChange={(event) => { const next = event.target.value as StudioInstrument; setInstrument(next); setSelectedTrackId(next); }}
            style={{ padding: "6px 8px", borderRadius: 9, border: "1px solid #e4dbe8", background: "#fff", color: "#62566b", fontSize: 12 }}
          >
            {STUDIO_INSTRUMENTS.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
          <div className="ms-label" style={{ margin: 0, flex: 1 }}>{instrumentHint}</div>
          {(instrument === "piano" || instrument === "synth") && <><button type="button" className="ms-btn" disabled={octaveShift <= -2} onClick={() => setOctaveShift((value) => Math.max(-2, value - 1))}>低八度</button><span className="ms-step-label">{octaveShift > 0 ? "+" : ""}{octaveShift} 八度</span><button type="button" className="ms-btn" disabled={octaveShift >= 2} onClick={() => setOctaveShift((value) => Math.min(2, value + 1))}>高八度</button></>}
        </div>
        {instrument === "drums" ? (
          <div className="ms-drums">
            {drumPads.map((pad) => <button key={pad.pitch} type="button" className="ms-pad" onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); void noteOn(pad.pitch); }} onPointerUp={() => noteOff(pad.pitch)} onLostPointerCapture={() => noteOff(pad.pitch)} onPointerCancel={() => noteOff(pad.pitch)}><span>{pad.symbol}</span>{pad.label}</button>)}
          </div>
        ) : (instrument === "guitar" || instrument === "violin") ? (
          <div style={{ display: "grid", gap: 9 }}>
            {instrument === "guitar" && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                {guitarChords.map((chord) => (
                  <button key={chord.name} type="button" className="ms-btn" style={{ minWidth: 56, fontWeight: 700 }} onPointerDown={(event) => { event.preventDefault(); strumChord(chord.pitches); }}>{chord.name}</button>
                ))}
              </div>
            )}
            {(instrument === "guitar" ? [{ name: "E", pitch: 40 }, { name: "A", pitch: 45 }, { name: "D", pitch: 50 }, { name: "G", pitch: 55 }, { name: "B", pitch: 59 }, { name: "高E", pitch: 64 }] : [{ name: "G", pitch: 55 }, { name: "D", pitch: 62 }, { name: "A", pitch: 69 }, { name: "E", pitch: 76 }]).map((string) => (
              <div key={string.pitch} style={{ display: "grid", gridTemplateColumns: "26px repeat(7,minmax(0,1fr))", gap: 4, alignItems: "center" }}>
                <span style={{ fontSize: 11, color: "#806b88", textAlign: "center" }}>{string.name}</span>
                {[0, 1, 2, 3, 4, 5, 6].map((fret) => {
                  const pitch = string.pitch + fret;
                  return <button
                    key={fret}
                    type="button"
                    data-pitch={pitch}
                    aria-label={string.name + "弦 " + (fret === 0 ? "空弦" : fret + "品")}
                    onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); void noteOn(pitch); }}
                    onPointerMove={(e) => {
                      // 按住划过去时，经过哪根弦/哪一品就拨响哪个音，像扫弦或滑音。
                      if (!e.buttons) return;
                      const under = document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null;
                      const next = Number(under?.dataset?.pitch);
                      if (!Number.isFinite(next) || next === pitch || activeKeys.current.has(next)) return;
                      void noteOn(next);
                      window.setTimeout(() => noteOff(next), instrument === "violin" ? 520 : 240);
                    }}
                    onPointerUp={() => noteOff(pitch)}
                    onLostPointerCapture={() => noteOff(pitch)}
                    onPointerCancel={() => noteOff(pitch)}
                    style={{ height: 40, border: "1px solid #e4dbe8", borderRadius: 8, background: "linear-gradient(#fff,#f1eaf4)", color: "#796781", fontSize: 10, touchAction: "none" }}
                  >{fret === 0 ? "空" : fret}</button>;
                })}
              </div>
            ))}
          </div>
        ) : (
          <div className="ms-keys">
            {PITCHES.map((pitch) => {
              const semitone = pitch % 12;
              const black = BLACK_KEYS.has(semitone);
              const whiteIndex = PITCHES.slice(0, PITCHES.indexOf(pitch)).filter((value) => !BLACK_KEYS.has(value % 12)).length;
              const left = black ? `${(whiteIndex / WHITE_KEY_COUNT) * 100}%` : undefined;
              return (
                <button
                  key={pitch}
                  type="button"
                  className={`ms-key ${black ? "black" : "white"}`}
                  style={black ? { left } : undefined}
                  data-down={activeKeys.current.has(pitch)}
                  aria-label={`${PITCH_NAMES[semitone]} ${Math.floor(pitch / 12) - 1}`}
                  onPointerDown={(e) => { e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); void noteOn(pitch); }}
                  onPointerUp={() => noteOff(pitch)}
                  onLostPointerCapture={() => noteOff(pitch)}
                  onPointerCancel={() => noteOff(pitch)}
                >
                  {!black ? PITCH_NAMES[semitone] : ""}
                </button>
              );
            })}
          </div>
        )}
      </div>

  );

  return (
    <section className="music-studio">
      <style>{`
        .music-studio{flex:1;min-height:0;height:100%;overflow-y:auto;overflow-x:hidden;-webkit-overflow-scrolling:touch;overscroll-behavior:contain;touch-action:pan-y;padding:18px 16px 150px;color:var(--c-text,#292735);background:linear-gradient(160deg,rgba(255,255,255,.9),rgba(246,239,248,.94))}
        .ms-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;margin-bottom:18px}
        .ms-kicker{font-size:10px;letter-spacing:.2em;text-transform:uppercase;color:#a18aa8}
        .ms-title{font-size:23px;font-weight:750;margin:4px 0}
        .ms-sub{font-size:12px;color:#8b8491}
        .ms-status{font-size:11px;padding:7px 10px;border-radius:99px;background:#f0e8f3;color:#8b6d98;white-space:nowrap}
        .ms-panel{background:rgba(255,255,255,.8);border:1px solid rgba(166,145,174,.18);border-radius:18px;padding:14px;margin:12px 0;box-shadow:0 6px 22px rgba(74,52,83,.045)}
        .ms-label{font-size:12px;font-weight:700;margin-bottom:10px}
        .ms-instruments{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}.ms-instrument:last-child{grid-column:auto;width:auto;justify-self:stretch}
        .ms-instrument{border:1px solid #e9e1ec;background:#fff;border-radius:15px;padding:7px 5px;color:#776d7d;font-size:11px;min-width:0;min-height:46px;display:flex;flex-direction:row;align-items:center;justify-content:center;gap:5px;box-shadow:0 3px 10px rgba(74,52,83,.035)}
        .ms-instrument[aria-pressed=true]{background:#f2e8f6;border-color:#c8afd2;color:#765783;font-weight:700}
        .ms-instrument span{display:block;font-size:17px;line-height:1.2;margin:0}.ms-tone-note{margin-top:12px;padding:10px 12px;border-radius:12px;background:#f7f1f8;color:#806b88;font-size:12px;line-height:1.5;text-align:center}
        .ms-toolbar{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
        .ms-btn{border:0;border-radius:12px;padding:10px 14px;background:#eee7f1;color:#72567f;font-size:12px;font-weight:700}
        .ms-btn.primary{background:#8d6b9b;color:#fff}
        .ms-btn:disabled{opacity:.4}
        .ms-tempo{display:flex;align-items:center;gap:8px;margin-left:auto;font-size:12px;color:#777}
        .ms-tempo input{width:92px;accent-color:#9875a6}
        .ms-keys{position:relative;display:flex;gap:2px;height:132px;touch-action:pan-y;user-select:none}
        .ms-key{border:1px solid #e0d9e4;border-radius:0 0 9px 9px;background:linear-gradient(#fff 0%,#fff 88%,#f3eff5 100%);box-shadow:0 3px 0 #d8d0dc;color:#777;display:flex;align-items:flex-end;justify-content:center;padding:0 0 10px;font-size:9px;user-select:none;-webkit-user-select:none;touch-action:none}.ms-key.white{position:relative;z-index:1;flex:1;min-width:0}.ms-key.black{position:absolute;z-index:2;top:0;height:78px;width:5.4%;transform:translateX(-50%);border:1px solid #28232d;border-radius:0 0 6px 6px;background:linear-gradient(90deg,#29242e,#4b4550 55%,#211d25);box-shadow:0 3px 0 #17141a;color:#fff;padding-bottom:7px}.ms-key.black:active,.ms-key.black[data-down=true]{background:#80658d;box-shadow:0 1px 0 #594664;transform:translate(-50%,2px)}
        .ms-key:active,.ms-key[data-down=true]{background:#eadcf0;box-shadow:0 1px 0 #d1c0d8;transform:translateY(2px)}
        .ms-ta-keys{position:relative;display:flex;gap:2px;height:64px;user-select:none;-webkit-user-select:none}
        .ms-ta-key{border-radius:0 0 7px 7px;transition:background .08s}
        .ms-ta-key.white{position:relative;z-index:1;flex:1;min-width:0;border:1px solid #e6dfe9;box-shadow:0 2px 0 #ddd5e1;background:linear-gradient(#fff,#f6f2f8);display:flex;align-items:flex-end;justify-content:center;padding:0 0 4px;font-size:8px;line-height:1.2;color:#a89fb0}
        .ms-ta-key.black{position:absolute;z-index:2;top:0;height:38px;border:1px solid #2a2530;background:linear-gradient(90deg,#35303a,#59525f 55%,#2b2630);box-shadow:0 2px 0 #17141a;transform:translateX(-50%)}
        .ms-ta-key.white[data-down=true]{background:#c9a9d8;border-color:#b391c4;box-shadow:0 0 0 2px rgba(141,107,155,.35),0 2px 0 #a486b3}
        .ms-ta-key.black[data-down=true]{background:#b48cc6;box-shadow:0 0 0 2px rgba(141,107,155,.5),0 2px 0 #8a6a99}
        .ms-ta-tab{display:grid;gap:3px;align-items:center;overflow-x:auto;padding:2px 0 5px}
        .ms-ta-string-label{font-size:9px;color:#827687;text-align:center}
        .ms-ta-fret-num{font-size:8px;color:#a99bb0;text-align:center}
        .ms-ta-fret{height:20px;min-width:0;border:1px solid #e7dfea;border-radius:5px;background:linear-gradient(#fff,#f6f1f8)}
        .ms-ta-fret[data-down=true]{background:#b48cc6;border-color:#a17bb2;box-shadow:0 0 0 2px rgba(141,107,155,.3)}
        .ms-drums{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:7px}
        .ms-sequencer{display:grid;grid-template-columns:42px repeat(16,minmax(0,1fr));gap:4px;align-items:center;overflow-x:auto}
        .ms-step-label{font-size:10px;color:#827687;text-align:center}
        .ms-step{height:25px;min-width:0;border:1px solid #e5dce9;border-radius:6px;background:#f8f5f9;padding:0}
        .ms-step[data-active=true]{background:#9875a6;border-color:#876494;box-shadow:inset 0 0 0 1px rgba(255,255,255,.35)}
        .ms-pad{aspect-ratio:1.4;border:1px solid #e5d9e9;border-radius:18px;background:radial-gradient(circle at 35% 25%,#fff,#eee5f2);color:#856b90;font-size:14px;font-weight:700}
        .ms-pad span{display:block;font-size:20px;margin-bottom:3px}
        .ms-take{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:#817989}
        .ms-take strong{color:#68566f}
        .ms-wave{display:flex;align-items:center;gap:3px;height:38px;margin-top:10px;overflow:hidden}
        .ms-wave i{display:block;flex:1;min-width:2px;border-radius:3px;background:#d6c3df;height:var(--h)}
        .ms-empty{font-size:12px;color:#aaa2ad;text-align:center;padding:15px 0}
        @media(max-width:360px){.ms-instruments{gap:8px}.ms-instrument{font-size:12px;padding:12px 6px;min-height:70px}.ms-keys{height:116px}.ms-key.black{height:68px}}
      `}</style>
      <div className="ms-head">
        <div><div className="ms-kicker">CREATE TOGETHER</div><div className="ms-title">音乐工作室</div><div className="ms-sub">把脑海里的旋律，真正弹出来。</div></div>
        <div className="ms-status">{countingIn ? "♪ 准备倒数" : recording ? "● 正在录制" : taPlaying ? "♫ TA 正在演奏" : playing ? "♫ 正在播放" : ready ? "音频就绪" : "待启动"}</div>
      </div>
      <div className="ms-panel" style={{ padding: 7 }}>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3,minmax(0,1fr))", gap: 4 }}>
          {([{ id: "play", label: "演奏" }, { id: "arrange", label: "编曲" }, { id: "perform", label: "演唱" }] as const).map((item) => <button key={item.id} type="button" className="ms-btn" aria-pressed={view === item.id} onClick={() => setView(item.id)} style={{ padding: "10px 3px", background: view === item.id ? "#8d6b9b" : "#eee7f1", color: view === item.id ? "#fff" : "#72567f" }}>{item.label}</button>)}
        </div>
      </div>
      {view === "arrange" && <>
        <div className="ms-sub" role="status" aria-live="polite" style={{ margin: "8px 0 10px", minHeight: 18 }}>{message}</div>
        <div className="ms-panel">
          <div className="ms-label">选择乐器</div>
          <div className="ms-instruments">
            {STUDIO_INSTRUMENTS.map((item, index) => (
              <button key={item.id} type="button" className="ms-instrument" aria-pressed={instrument === item.id} onClick={() => { setInstrument(item.id); setSelectedTrackId(item.id); void ensureAudio().then(async (ok) => { if (!ok) return; setMessage("正在加载" + item.name + "音源…"); try { await engine.preloadInstrument(item.id); setMessage(item.name + "音源加载完成"); } catch (error) { setMessage(error instanceof Error ? error.message : item.name + "音源加载失败"); } }); }}>
                <span>{["🎹", "🥁", "🎛️", "🎸", "🎻"][index]}</span>{item.name}
              </button>
            ))}
          </div>
          <div className="ms-tone-note">每种乐器保留一款经典音色 · {STUDIO_INSTRUMENTS.find((item) => item.id === instrument)?.description}</div>
        </div>

        <div className="ms-panel">
          <div className="ms-toolbar">
            {!recording && !countingIn ? <button type="button" className="ms-btn primary" onClick={startRecording}>● 录制</button> : <button type="button" className="ms-btn primary" onClick={stopRecording}>{countingIn ? "取消倒数" : "■ 结束录制"}</button>}
            <button type="button" className="ms-btn" onClick={undoLast} disabled={!undoStack.current.length || recording || countingIn}>撤销</button>
            <button type="button" className="ms-btn" aria-pressed={metronome} onClick={() => setMetronome((value) => !value)}>{metronome ? "节拍器开" : "节拍器关"}</button>
            <button type="button" className="ms-btn" aria-pressed={countIn} onClick={() => setCountIn((value) => !value)}>{countIn ? "4拍倒数开" : "4拍倒数关"}</button>
            <span className="ms-step-label" aria-live="polite">{countingIn ? "准备：" : recording ? "节拍：" : " "} {beatPulse || ""}</span>
            <button type="button" className="ms-btn" disabled={!tracks.some((track) => track.events.length && !track.muted) && !drumPattern.some((row) => row.some(Boolean)) || recording || playing} onClick={playTake}>▶ 回放</button>
            <button type="button" className="ms-btn" disabled={!tracks.some((track) => track.events.length) && !drumPattern.some((row) => row.some(Boolean)) || recording || playing} onClick={() => { pushUndo(); setTracks((prev) => prev.map((track) => ({ ...track, events: [] }))); setDrumPattern(EMPTY_DRUM_PATTERN()); setMessage("已清空全部音轨"); }}>清空</button>
            <label className="ms-tempo">速度 <input type="range" min="50" max="180" value={bpm} disabled={recording || playing} onChange={(e) => setBpm(Number(e.target.value))} />{bpm}</label>
            <label className="ms-tempo">音量 <input type="range" min="0" max="100" value={volume} onChange={(e) => setVolume(Number(e.target.value))} />{volume}%</label>
          </div>
        </div>

        <div className="ms-panel">
          <div className="ms-label">音轨混音台</div>
          {tracks.map((track) => <div key={track.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0", borderBottom: "1px solid #f0eaf2", fontSize: 11 }}>
            <button type="button" className="ms-btn" onClick={() => { setInstrument(track.instrument); setSelectedTrackId(track.instrument); }} style={{ padding: "7px 9px", minWidth: 58, background: selectedTrackId === track.id ? "#8d6b9b" : "#eee7f1", color: selectedTrackId === track.id ? "#fff" : "#72567f" }}>{track.name}</button>
            <span style={{ color: "#96899b", whiteSpace: "nowrap" }}>{track.events.length}音符</span>
            <label style={{ display: "flex", alignItems: "center", gap: 4, flex: 1, color: "#817989" }}>音量<input aria-label={track.name + "音量"} type="range" min="0" max="100" value={track.volume} onChange={(e) => setTracks((prev) => prev.map((item) => item.id === track.id ? { ...item, volume: Number(e.target.value) } : item))} style={{ width: "100%", accentColor: "#9875a6" }} /></label>
            <button type="button" className="ms-btn" aria-pressed={track.solo} onClick={() => setTracks((prev) => prev.map((item) => item.id === track.id ? { ...item, solo: !item.solo } : item))} style={{ padding: "7px 8px", background: track.solo ? "#f5e9ce" : "#eee7f1", color: track.solo ? "#956c24" : "#72567f" }}>独奏</button>
            <button type="button" className="ms-btn" aria-pressed={track.muted} onClick={() => setTracks((prev) => prev.map((item) => item.id === track.id ? { ...item, muted: !item.muted } : item))} style={{ padding: "7px 8px", background: track.muted ? "#f7e6e8" : "#eee7f1", color: track.muted ? "#a45f68" : "#72567f" }}>{track.muted ? "已静音" : "静音"}</button>
          </div>)}
        </div>

        <div className="ms-panel">
          <div className="ms-label">选择 TA 的曲子</div>
          <div className="ms-sub" style={{ marginTop: 4 }}>从弹奏记录里挑一首，接着放进编曲；也可以替换该乐器当前轨。</div>
          <div className="ms-toolbar" style={{ marginTop: 8 }}>
            <select
              className="ms-p-input"
              aria-label="选择 TA 的曲子"
              style={{ flex: 1, minWidth: 0 }}
              value={arrangePickId}
              onChange={(event) => setArrangePickId(event.target.value)}
            >
              <option value="">{arrangeOptions.length ? "从弹奏记录里选一首…" : "弹奏记录还是空的"}</option>
              {arrangeOptions.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} · {STUDIO_INSTRUMENTS.find((entry) => entry.id === item.instrument)?.name ?? item.instrument} · {item.bpm} BPM
                </option>
              ))}
            </select>
            <button type="button" className="ms-btn primary" disabled={!pickedPerformance} onClick={addPickedToArrangement}>加入编曲</button>
            <button type="button" className="ms-btn" disabled={!pickedPerformance} onClick={replaceTrackWithPicked}>替换当前轨</button>
          </div>
        </div>

        <div className="ms-panel">
          <div className="ms-label">作品信息</div>
          <input value={songTitle} onChange={(event) => setSongTitle(event.target.value)} aria-label="作品名称" placeholder="给作品取个名字" style={{ width: "100%", border: "1px solid #e9e1ec", borderRadius: 11, padding: "11px 12px", color: "#62566b", background: "#fff", fontSize: 13 }} />
          <input ref={projectInputRef} type="file" accept=".json,.music.json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void importProject(file); }} />
          <div className="ms-toolbar" style={{ marginTop: 12 }}><button className="ms-btn" onClick={exportProject}>导出工程 JSON</button><button className="ms-btn" onClick={() => projectInputRef.current?.click()}>导入工程</button><button className="ms-btn primary" onClick={() => void exportWav()}>导出 WAV</button><button className="ms-btn" onClick={exportMidi}>导出 MIDI</button><label className="ms-tempo" style={{ marginLeft: 0 }}>速度 <input type="range" min="50" max="180" value={bpm} onChange={(event) => setBpm(Number(event.target.value))} />{bpm} BPM</label><span className="ms-tempo">{totalNotes} 个音符 · {Math.ceil(maxBeat / 4)} 小节</span></div>
        </div>
        {renderInstrumentInput()}

        <div className="ms-panel">
          <div className="ms-toolbar"><div className="ms-label" style={{ margin: 0, flex: 1 }}>多轨时间轴 · 点音符可微调，点左侧轨名选中该轨</div><button className="ms-btn primary" disabled={playing} onClick={() => { void playTake(); }}>{playing ? "♪ 正在播放编曲…" : "▶ 试听编曲"}</button></div>
          <div className="ms-toolbar" style={{ marginBottom: 8 }}>
            <span className="ms-step-label">当前轨：{activeTrack?.name ?? "—"}</span>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={quantizeTrack}>量化到十六分</button>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={() => transposeTrack(-1)}>降半音</button>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={() => transposeTrack(1)}>升半音</button>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={() => transposeTrack(-12)}>降八度</button>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={() => transposeTrack(12)}>升八度</button>
            <button type="button" className="ms-btn" style={{ padding: "5px 8px" }} onClick={() => { pushUndo(); setTracks((previous) => previous.map((track) => track.id === activeTrack?.id ? { ...track, events: [] } : track)); }}>清空当前轨</button>
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "58px repeat(4,minmax(0,1fr))", gap: 4, marginBottom: 8 }}>{Array.from({ length: 4 }, (_, bar) => <React.Fragment key={bar}>{bar === 0 && <span className="ms-step-label">小节</span>}<span className="ms-step-label">{bar + 1}</span></React.Fragment>)}</div>
          {tracks.map((track) => <div key={track.id} onClick={() => { setSelectedTrackId(track.instrument); setInstrument(track.instrument); }} style={{ display: "grid", gridTemplateColumns: "58px minmax(0,1fr)", gap: 7, alignItems: "center", borderTop: "1px solid #f0eaf2", padding: "9px 0", background: selectedTrackId === track.id ? "rgba(141,107,155,.05)" : undefined }}>
            <button className="ms-btn" style={{ padding: "7px 4px", fontSize: 10 }}>{track.name}</button>
            <div style={{ position: "relative", minHeight: 34, borderRadius: 8, background: "repeating-linear-gradient(90deg,#f8f5f9 0, #f8f5f9 calc(25% - 1px),#e8e0eb calc(25% - 1px),#e8e0eb 25%)", overflow: "hidden" }}>
              {track.events.map((event) => <button key={event.id} title={`点一下微调 ${event.pitch}`} onClick={() => setSelectedNote({ trackId: track.instrument, noteId: event.id })} style={{ position: "absolute", left: `${event.startBeat / maxBeat * 100}%`, width: `${Math.max(1.5, event.durationBeats / maxBeat * 100)}%`, top: 6 + (event.pitch % 3) * 2, height: 19, border: 0, borderRadius: 5, background: track.instrument === "drums" ? "#d5b6a7" : track.instrument === "violin" ? "#c5b1d9" : "#9b7ba9", opacity: .9, padding: 0, boxShadow: selectedNote?.noteId === event.id ? "0 0 0 2px #5b3f6b" : undefined }} />)}
              {!track.events.length && <span style={{ position: "absolute", left: 8, top: 10, fontSize: 9, color: "#b3a9b8" }}>空轨道</span>}
            </div>
          </div>)}
          {selectedNoteData && (
            <div style={{ marginTop: 10, padding: 10, borderRadius: 12, background: "#faf7fb", border: "1px solid #ece3f0" }}>
              <div className="ms-label" style={{ marginTop: 0 }}>
                微调音符 · {selectedNoteData.track.name} · {PITCH_NAMES[selectedNoteData.note.pitch % 12]}{Math.floor(selectedNoteData.note.pitch / 12) - 1} · 第 {(selectedNoteData.note.startBeat / 4 + 1).toFixed(2)} 小节 · 时值 {selectedNoteData.note.durationBeats} 拍
              </div>
              <div className="ms-toolbar" style={{ marginTop: 6 }}>
                <span className="ms-step-label">音高</span>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ pitch: Math.max(0, selectedNoteData.note.pitch - 1) })}>−</button>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ pitch: Math.min(127, selectedNoteData.note.pitch + 1) })}>＋</button>
                <span className="ms-step-label">拍位</span>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ startBeat: Math.max(0, Math.round((selectedNoteData.note.startBeat - 0.25) * 4) / 4) })}>−</button>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ startBeat: Math.round((selectedNoteData.note.startBeat + 0.25) * 4) / 4 })}>＋</button>
                <span className="ms-step-label">时值</span>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ durationBeats: Math.max(0.0625, Math.round((selectedNoteData.note.durationBeats - 0.25) * 4) / 4) })}>−</button>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => patchNote({ durationBeats: Math.round((selectedNoteData.note.durationBeats + 0.25) * 4) / 4 })}>＋</button>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px", color: "#ef4444" }} onClick={deleteSelectedNote}>删除</button>
                <button type="button" className="ms-btn" style={{ padding: "5px 9px" }} onClick={() => setSelectedNote(null)}>完成</button>
              </div>
            </div>
          )}
        </div>
      </>}
      <div style={{ display: view === "perform" ? "block" : "none" }}>
        <MusicStudioPerform
          section="sing"
          characters={characters}
          selectedCharacterId={selectedCharacterId}
          onSelectCharacter={setSelectedCharacterId}
          songTitle={songTitle}
          setSongTitle={setSongTitle}
          lyrics={lyrics}
          setLyrics={setLyrics}
          inspiration={creationPrompt}
          setInspiration={setCreationPrompt}
          performBusy={taGenerating}
          taTitle={taPiece?.title ?? null}
          onPerform={requestTaPerformance}
          onReplayTa={replayTa}
          performanceVersion={performanceVersion}
          onPlayArchived={(performance) => { void playArchivedPerformance(performance); }}
          onAddArchived={addArchivedPerformance}
        />
      </div>

      {view === "play" && <>
      <MusicStudioPerform
        section="perform"
        characters={characters}
        selectedCharacterId={selectedCharacterId}
        onSelectCharacter={setSelectedCharacterId}
        songTitle={songTitle}
        setSongTitle={setSongTitle}
        lyrics={lyrics}
        setLyrics={setLyrics}
        inspiration={creationPrompt}
        setInspiration={setCreationPrompt}
        performBusy={taGenerating}
        taTitle={taPiece?.title ?? null}
        onPerform={requestTaPerformance}
        onReplayTa={replayTa}
        performanceVersion={performanceVersion}
        onPlayArchived={(performance) => { void playArchivedPerformance(performance); }}
        onAddArchived={addArchivedPerformance}
      />
      {(taGenerating || taPiece) && (
        <div className="ms-panel">
          <div className="ms-toolbar" style={{ marginBottom: taPiece ? 10 : 0 }}>
            {/* 标题独占一行，三个按钮平分下一行，免得曲名被挤成竖条 */}
            <div style={{ flex: "1 1 100%", minWidth: 0 }}>
              <div className="ms-kicker">{taPiece?.instrument === "guitar" || taPiece?.instrument === "violin" ? "TA 的指板" : "TA 的琴键"}</div>
              <div className="ms-sub" style={{ color: "#68566f", fontWeight: 700 }}>
                {taGenerating ? "TA 正在写曲子，大约一分钟…" : taPiece ? <>《{taPiece.title}》 · {taPiece.characterName} · 第 {taBar} / {Math.max(1, Math.ceil(lastBeat(taPiece.events) / 4))} 小节</> : null}
              </div>
            </div>
            {taPiece && <>
              <button type="button" className="ms-btn" style={{ flex: 1 }} onClick={replayTa} disabled={taGenerating}>再听一遍</button>
              <button type="button" className="ms-btn" style={{ flex: 1 }} onClick={stopTa} disabled={!taPlaying}>停止</button>
              <button type="button" className="ms-btn primary" style={{ flex: 1 }} onClick={addTaToArrangement} disabled={taGenerating}>加入编曲</button>
            </>}
          </div>
          {taPiece && taRange && <TaInstrumentView instrument={taPiece.instrument} range={taRange} lit={taLit} />}
          {taPiece && <div className="ms-sub" style={{ marginTop: 7 }}>TA 弹的时候，你也可以在你专属{taPiece.instrument === "guitar" || taPiece.instrument === "violin" ? "的指板" : "的键盘"}参与演奏。</div>}
          {taStatus && <div className="ms-sub" role="status" style={{ marginTop: 7 }}>{taStatus}</div>}
        </div>
      )}

      {renderInstrumentInput()}

      {instrument === "drums" && (
        <div className="ms-panel">
          <div className="ms-label">鼓机 · 16 步节奏编排</div>
          <div className="ms-sequencer">
            <span className="ms-step-label">音轨</span>
            {Array.from({ length: STEP_COUNT }, (_, step) => <span key={step} className="ms-step-label">{step + 1}</span>)}
            {DRUM_STEPS.map((pitch, row) => (
              <React.Fragment key={pitch}>
                <span className="ms-step-label">{["底鼓", "军鼓", "踩镲"][row]}</span>
                {drumPattern[row].map((active, step) => (
                  <button key={step} type="button" className="ms-step" data-active={active} aria-label={`${["底鼓", "军鼓", "踩镲"][row]}第 ${step + 1} 步`} aria-pressed={active} onClick={() => { pushUndo(); setDrumPattern((prev) => prev.map((line, lineIndex) => lineIndex === row ? line.map((value, index) => index === step ? !value : value) : line)); }} />
                ))}
              </React.Fragment>
            ))}
          </div>
        </div>
      )}

      <div className="ms-panel">
        <div className="ms-take"><span>本段演奏 · 自动保存</span><strong>{tracks.reduce((sum, track) => sum + track.events.length, 0)} 个音符事件</strong></div>
        <div className="ms-wave" aria-label={`已录制 ${events.length} 个音符`}>
          {events.length ? events.slice(-72).map((event) => <i key={event.id} style={{ "--h": `${Math.max(5, Math.min(34, 7 + (event.pitch % 12) * 2.2))}px` } as CSSProperties} />) : <div className="ms-empty">录制后，这里会出现你的旋律轨迹</div>}
        </div>
      </div>
      <div className="ms-sub" role="status" aria-live="polite">{message}</div>
      </>}
    </section>
  );
}
