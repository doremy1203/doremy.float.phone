import type { StudioInstrument, StudioNoteEvent, StudioTrack } from "@/lib/music-studio-engine";
import { loadStudioSample } from "@/lib/music-studio-samples";


type DrumPattern = boolean[][];
type RenderOptions = {
  tracks: StudioTrack[];
  drumPattern: DrumPattern;
  bpm: number;
  masterVolume: number;
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

async function addTone(
  context: OfflineAudioContext,
  destination: AudioNode,
  instrument: StudioInstrument,
  pitch: number,
  velocity: number,
  startAt: number,
  duration: number,
  tone?: string,
) {
  const gain = context.createGain();
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.linearRampToValueAtTime(Math.max(0.01, velocity) * 0.2, startAt + (instrument === "violin" ? 0.09 : 0.01));
  gain.connect(destination);

  const sampled = await loadStudioSample(context,instrument,pitch);
  if(sampled && instrument === "drums"){
    const source=context.createBufferSource();source.buffer=sampled.buffer;source.playbackRate.value=1;
    source.connect(gain);source.start(startAt);source.stop(startAt+sampled.buffer.duration+0.05);
    gain.gain.setTargetAtTime(0.0001,startAt+sampled.buffer.duration,0.04);return;
  }

  if (instrument === "drums") {
    const length = Math.max(1, Math.floor(context.sampleRate * 0.24));
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const channel = buffer.getChannelData(0);
    for (let i = 0; i < length; i += 1) channel[i] = Math.random() * 2 - 1;
    const noise = context.createBufferSource();
    noise.buffer = buffer;
    const filter = context.createBiquadFilter();
    filter.type = pitch === 36 ? "lowpass" : pitch === 42 ? "highpass" : "bandpass";
    filter.frequency.value = pitch === 36 ? (tone === "punchy" ? 180 : 125) : pitch === 42 ? 8500 : tone === "lofi" ? 1200 : 2100;
    const drumGain = context.createGain();
    drumGain.gain.setValueAtTime(pitch === 36 ? 0.5 : pitch === 42 ? 0.22 : 0.42, startAt);
    drumGain.gain.exponentialRampToValueAtTime(0.001, startAt + (pitch === 42 ? 0.055 : tone === "lofi" ? 0.19 : 0.13));
    noise.connect(filter).connect(drumGain).connect(gain);
    noise.start(startAt);
    noise.stop(startAt + 0.23);
    if (pitch === 36) {
      const body = context.createOscillator();
      const bodyGain = context.createGain();
      body.frequency.setValueAtTime(125, startAt);
      body.frequency.exponentialRampToValueAtTime(42, startAt + 0.12);
      bodyGain.gain.setValueAtTime(0.75, startAt);
      bodyGain.gain.exponentialRampToValueAtTime(0.001, startAt + 0.15);
      body.connect(bodyGain).connect(gain);
      body.start(startAt);
      body.stop(startAt + 0.16);
    }
    gain.gain.setTargetAtTime(0.0001, startAt + 0.25, 0.04);
    return;
  }

  if(sampled && (instrument==="piano" || instrument==="guitar" || instrument==="violin")){
    const source=context.createBufferSource();source.buffer=sampled.buffer;source.playbackRate.setValueAtTime(Math.pow(2,(pitch-sampled.rootPitch)/12),startAt);
    const envelope=context.createGain();envelope.gain.setValueAtTime(1,startAt);
    // 小提琴同样按音长收弓，不再让采样尾部（约 2 秒）盖到后面的音符上。
    envelope.gain.setTargetAtTime(0.0001,startAt+Math.max(duration,0.3),instrument==="piano"?0.22:instrument==="guitar"?0.08:0.14);
    source.connect(envelope).connect(gain);source.start(startAt);source.stop(startAt+Math.max(duration,0.3)+(instrument==="piano"?1.7:instrument==="guitar"?0.8:0.5));
    gain.gain.setTargetAtTime(0.0001,startAt+Math.max(duration,0.25)+0.7,0.16);return;
  }
  const hz = 440 * Math.pow(2, (pitch - 69) / 12);
  const filter = context.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.value = instrument === "violin" ? 3200 : instrument === "synth" ? (tone === "dream-pad" ? 2600 : 5200) : instrument === "guitar" ? 4200 : tone === "warm-keys" ? 2100 : 3400;
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, startAt);
  envelope.gain.linearRampToValueAtTime(1, startAt + (instrument === "violin" || tone === "dream-pad" || tone === "soft-strings" ? 0.16 : 0.008));
  const release = instrument === "violin" || tone === "dream-pad" || tone === "soft-strings" ? Math.max(duration, 0.5) : duration;
  envelope.gain.setTargetAtTime(0.0001, startAt + release, instrument === "violin" ? 0.12 : instrument === "guitar" || tone === "soft-pluck" ? 0.055 : 0.12);
  filter.connect(envelope).connect(gain);

  const frequencies = [hz, hz * (instrument === "piano" ? 2.01 : 1.005), hz * (instrument === "piano" ? 3.98 : 3.01)];
  frequencies.forEach((frequency, index) => {
    const oscillator = context.createOscillator();
    oscillator.type = index === 0
      ? instrument === "guitar" || tone === "soft-pluck" ? "triangle" : instrument === "violin" ? "sawtooth" : instrument === "synth" ? (tone === "synth-lead" ? "square" : "sine") : tone === "retro-keys" ? "square" : "sine"
      : index === 1 ? "triangle" : instrument === "violin" ? "sawtooth" : "sine";
    oscillator.frequency.value = frequency;
    const partial = context.createGain();
    partial.gain.value = index === 0 ? 1 : instrument === "piano" ? 0.12 : instrument === "guitar" ? 0.2 : 0.08;
    oscillator.connect(partial).connect(filter);
    oscillator.start(startAt);
    oscillator.stop(startAt + release + 0.55);
  });
  gain.gain.setTargetAtTime(0.0001, startAt + release + 0.5, 0.12);
}

function encodeWav(buffer: AudioBuffer): Blob {
  const channels = buffer.numberOfChannels;
  const frames = buffer.length;
  const bytesPerSample = 2;
  const dataSize = frames * channels * bytesPerSample;
  const output = new ArrayBuffer(44 + dataSize);
  const view = new DataView(output);
  const write = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i += 1) view.setUint8(offset + i, value.charCodeAt(i));
  };
  write(0, "RIFF");
  view.setUint32(4, 36 + dataSize, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, dataSize, true);
  let offset = 44;
  const channelData = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  for (let frame = 0; frame < frames; frame += 1) {
    for (let channel = 0; channel < channels; channel += 1) {
      const sample = clamp(channelData[channel][frame], -1, 1);
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += 2;
    }
  }
  return new Blob([output], { type: "audio/wav" });
}

export async function renderStudioWav({ tracks, drumPattern, bpm, masterVolume }: RenderOptions): Promise<Blob> {
  const soloActive = tracks.some((track) => track.solo && !track.muted);
  const audible = tracks.filter((track) => !track.muted && track.volume > 0 && (!soloActive || track.solo));
  const beatSeconds = 60 / clamp(bpm, 50, 180);
  const events: Array<{ event: StudioNoteEvent; gain: number }> = [];
  for (const track of audible) {
    for (const event of track.events) events.push({ event, gain: track.volume / 100 });
  }
  const drumTrack = tracks.find((track) => track.instrument === "drums");
  if (drumTrack && !drumTrack.muted && drumTrack.volume > 0 && (!soloActive || drumTrack.solo)) {
    drumPattern.forEach((row, rowIndex) => row.forEach((active, step) => {
      if (active) events.push({
        event: { id: `pattern-${rowIndex}-${step}`, instrument: "drums", pitch: [36, 38, 42][rowIndex] ?? 36, velocity: 0.78, startBeat: step * 0.25, durationBeats: 0.18 },
        gain: drumTrack.volume / 100,
      });
    }));
  }
  if (!events.length) throw new Error("当前工程还没有可导出的音符");
  const endBeat = events.reduce((max, item) => Math.max(max, item.event.startBeat + item.event.durationBeats), 0);
  // 1.2s cut piano/violin tails; 2.8s covers the longest release.
  const duration = Math.max(1, endBeat * beatSeconds + 2.8);
  if (!Number.isFinite(duration) || duration > 1800) throw new Error("工程过长，无法导出音频");
  const sampleRate = 44100;
  const OfflineContext = window.OfflineAudioContext;
  if (!OfflineContext) throw new Error("当前浏览器不支持离线音频渲染");
  const context = new OfflineContext(2, Math.ceil(duration * sampleRate), sampleRate);
  const master = context.createGain();
  master.gain.value = clamp(masterVolume / 100, 0, 1);
  master.connect(context.destination);
  for (const item of events) {
    await addTone(context, master, item.event.instrument, item.event.pitch,
      item.event.velocity * item.gain, item.event.startBeat * beatSeconds,
      item.event.durationBeats * beatSeconds, item.event.tone);
  }
  const rendered = await context.startRendering();
  return encodeWav(rendered);
}
