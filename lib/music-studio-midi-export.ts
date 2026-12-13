import type { StudioNoteEvent, StudioTrack } from "@/lib/music-studio-engine";

const PPQ = 480;
const DRUM_NOTES = [36, 38, 42];

function variableLength(value: number): number[] {
  let buffer = value & 0x7f;
  const bytes: number[] = [];
  while ((value >>= 7) > 0) {
    buffer <<= 8;
    buffer |= (value & 0x7f) | 0x80;
  }
  while (true) {
    bytes.push(buffer & 0xff);
    if (buffer & 0x80) buffer >>= 8;
    else break;
  }
  return bytes;
}

function chunk(type: string, data: number[]): number[] {
  const length = data.length;
  return [...type.split("").map((char) => char.charCodeAt(0)),
    (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255, ...data];
}

function textMeta(value: string): number[] {
  const bytes = Array.from(new TextEncoder().encode(value));
  return [0xff, 0x03, ...variableLength(bytes.length), ...bytes];
}

function makeTrack(name: string, channel: number, events: StudioNoteEvent[], program?: number): number[] {
  const items: Array<{ tick: number; order: number; bytes: number[] }> = [{ tick: 0, order: -2, bytes: textMeta(name) }];
  if (program !== undefined) items.push({ tick: 0, order: -1, bytes: [0xc0 | channel, program] });
  for (const event of events) {
    const start = Math.max(0, Math.round(event.startBeat * PPQ));
    const end = Math.max(start + 1, Math.round((event.startBeat + event.durationBeats) * PPQ));
    const velocity = Math.max(1, Math.min(127, Math.round(event.velocity * 127)));
    items.push({ tick: start, order: 1, bytes: [0x90 | channel, event.pitch & 0x7f, velocity] });
    items.push({ tick: end, order: 0, bytes: [0x80 | channel, event.pitch & 0x7f, 0] });
  }
  items.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const data: number[] = [];
  let previousTick = 0;
  for (const item of items) {
    data.push(...variableLength(item.tick - previousTick), ...item.bytes);
    previousTick = item.tick;
  }
  data.push(0, 0xff, 0x2f, 0);
  return chunk("MTrk", data);
}

export function exportStudioMidi(tracks: StudioTrack[], drumPattern: boolean[][], bpm: number, title: string): Blob {
  const soloActive = tracks.some((track) => track.solo && !track.muted);
  const active = tracks.filter((track) => !track.muted && (!soloActive || track.solo));
  const midiTracks: number[][] = [];
  const tempo = Math.round(60_000_000 / Math.max(30, Math.min(240, bpm)));
  const titleBytes = Array.from(new TextEncoder().encode(title.slice(0, 80)));
  const tempoTrack = [
    ...textMeta(title || "Music Studio"),
    0, 0xff, 0x51, 3, (tempo >>> 16) & 255, (tempo >>> 8) & 255, tempo & 255,
    0, 0xff, 0x58, 4, 4, 2, 24, 8,
    0, 0xff, 0x2f, 0,
  ];
  void titleBytes;
  midiTracks.push(chunk("MTrk", tempoTrack));
  const channels: Record<string, number> = { piano: 0, guitar: 1, synth: 2, violin: 3, drums: 9 };
  const programs: Record<string, number> = { piano: 0, guitar: 24, synth: 81, violin: 40 };
  for (const track of active) {
    const events = [...track.events];
    if (track.instrument === "drums") {
      drumPattern.forEach((row, rowIndex) => row.forEach((on, step) => {
        if (on) events.push({ id: "drum-" + rowIndex + "-" + step, instrument: "drums", pitch: DRUM_NOTES[rowIndex] ?? 36, velocity: 0.8, startBeat: step * 0.25, durationBeats: 0.18 });
      }));
    }
    const scaled = events.map((event) => ({ ...event, velocity: event.velocity * Math.max(0, Math.min(100, track.volume)) / 100 }));
    if (scaled.length) midiTracks.push(makeTrack(track.name, channels[track.instrument], scaled, programs[track.instrument]));
  }
  if (midiTracks.length === 1) throw new Error("当前工程还没有可导出的音符");
  const header = chunk("MThd", [0, 1, (midiTracks.length >>> 8) & 255, midiTracks.length & 255, (PPQ >>> 8) & 255, PPQ & 255]);
  const bytes = new Uint8Array([...header, ...midiTracks.flat()]);
  return new Blob([bytes], { type: "audio/midi" });
}
