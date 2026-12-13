import type { StudioInstrument } from "@/lib/music-studio-engine";
type SampleEntry = { pitch: number; url: string };
const BASE = "https://cdn.jsdelivr.net/gh/nbrosowsky/tonejs-instruments@master/samples";
const pianoNotes = [["A1",33],["E2",40],["A2",45],["E3",52],["A3",57],["E4",64],["A4",69],["E5",76],["A5",81],["E6",88],["A6",93],["A7",105]] as const;
// 原声吉他的采样覆盖到近乎每个半音，换音时的音色跳变小；之前的电吉他只有 13 个音、间隔六个半音，移调痕迹明显。
const guitarNotes = [
  ["E2",40],["G2",43],["A2",45],["B2",47],["C3",48],["D3",50],["E3",52],["Fs3",54],["G3",55],["A3",57],["B3",59],
  ["C4",60],["D4",62],["E4",64],["Fs4",66],["G4",67],["A4",69],["B4",71],
] as const;
const violinNotes = [["G3",55],["C4",60],["E4",64],["G4",67],["C5",72],["E5",76],["G5",79],["C6",84],["E6",88],["C7",96]] as const;
const MAP: Partial<Record<StudioInstrument, SampleEntry[]>> = {
  piano: pianoNotes.map(([note,pitch])=>({pitch,url:`${BASE}/piano/${note}.mp3`})),
  guitar: guitarNotes.map(([note,pitch])=>({pitch,url:`${BASE}/guitar-acoustic/${note}.mp3`})),
  violin: violinNotes.map(([note,pitch])=>({pitch,url:`${BASE}/violin/${note}.mp3`})),
  drums: [
    { pitch: 36, url: "https://cdn.jsdelivr.net/gh/michaelwillis/tchimera-drum-kit@master/samples/kick/kick_prem_damp_a_01.wav" },
    { pitch: 38, url: "https://cdn.jsdelivr.net/gh/michaelwillis/tchimera-drum-kit@master/samples/snare/snare_supr64_a_01.wav" },
    { pitch: 42, url: "https://cdn.jsdelivr.net/gh/michaelwillis/tchimera-drum-kit@master/samples/cymbals/black_cortex_hihat_clo_bow_a_01.wav" },
  ],
};
const decoded = new WeakMap<BaseAudioContext, Map<string, AudioBuffer>>();
const pending = new WeakMap<BaseAudioContext, Map<string, Promise<AudioBuffer | null>>>();
function nearest(entries: SampleEntry[], pitch: number): SampleEntry {
  return entries.reduce((best,item)=>Math.abs(item.pitch-pitch)<Math.abs(best.pitch-pitch)?item:best,entries[0]);
}
const SAMPLE_TIMEOUT_MS = 20_000;

/**
 * 这套鼓采样是 24-bit，而且音量极低（峰值只有 0.01–0.03），
 * 直接播放时只有军鼓勉强听得见。解码后按峰值归一化，再交给引擎。
 */
function normalizeDrumBuffer(buffer: AudioBuffer): void {
  let peak = 0;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index += 1) {
      const value = Math.abs(data[index]);
      if (value > peak) peak = value;
    }
  }
  if (peak <= 0.0001) return;
  const gain = Math.min(50, 0.9 / peak);
  if (gain <= 1.5) return;
  for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
    const data = buffer.getChannelData(channel);
    for (let index = 0; index < data.length; index += 1) data[index] *= gain;
  }
}
async function responseFor(url: string): Promise<ArrayBuffer> {
  const cache = typeof caches !== "undefined" ? await caches.open("float-music-samples-v1") : null;
  const cached = await cache?.match(url);
  if (cached) return cached.arrayBuffer();
  // A hung CDN request used to leave the player stuck in "playing" forever.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SAMPLE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { cache: "force-cache", signal: controller.signal });
    if (!response.ok) throw new Error(`音源下载失败：${response.status}`);
    if (cache) await cache.put(url, response.clone()).catch(() => undefined);
    return response.arrayBuffer();
  } finally {
    clearTimeout(timer);
  }
}
export function getCachedStudioSample(context: BaseAudioContext, instrument: StudioInstrument, pitch: number) {
  const entries=MAP[instrument]; if(!entries?.length)return null;
  const entry=nearest(entries,pitch), buffer=decoded.get(context)?.get(entry.url);
  return buffer?{buffer,rootPitch:entry.pitch}:null;
}
export async function loadStudioSample(context: BaseAudioContext, instrument: StudioInstrument, pitch: number) {
  const entries=MAP[instrument]; if(!entries?.length)return null;
  const entry=nearest(entries,pitch), ready=getCachedStudioSample(context,instrument,pitch);
  if(ready)return ready;
  let tasks=pending.get(context); if(!tasks){tasks=new Map();pending.set(context,tasks);}
  let task=tasks.get(entry.url);
  if(!task){
    task=(async()=>{const bytes=await responseFor(entry.url);const buffer=await context.decodeAudioData(bytes.slice(0));if(instrument==="drums")normalizeDrumBuffer(buffer);let map=decoded.get(context);if(!map){map=new Map();decoded.set(context,map);}map.set(entry.url,buffer);return buffer;})().catch(()=>null);
    tasks.set(entry.url,task);
  }
  const buffer=await task;
  // A failed download used to stay cached as null for the lifetime of this
  // AudioContext. Drop it so the next attempt (or a retry) can fetch again.
  if(!buffer)tasks.delete(entry.url);
  return buffer?{buffer,rootPitch:entry.pitch}:null;
}
export async function preloadStudioInstrument(context: BaseAudioContext,instrument: StudioInstrument):Promise<void>{
  const entries=MAP[instrument];if(!entries?.length)return;
  const loaded = await Promise.all(entries.map(entry=>loadStudioSample(context,instrument,entry.pitch)));
  const failed = loaded.filter((sample) => !sample).length;
  // One unavailable sample should not silence the whole instrument; only a
  // completely unusable sample set is a hard failure.
  if (failed === entries.length) throw new Error(instrument + " 音源加载失败：" + failed + "/" + entries.length + " 个采样未能下载或解码，请检查网络后重试。");
}
