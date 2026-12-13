import { getCachedStudioSample, loadStudioSample, preloadStudioInstrument } from "@/lib/music-studio-samples";

export type StudioInstrument = "piano" | "drums" | "synth" | "guitar" | "violin";
export type StudioTone = string;
export type StudioNoteEvent = {
  id: string; instrument: StudioInstrument; pitch: number; velocity: number;
  startBeat: number; durationBeats: number; tone?: StudioTone;
};
export type StudioTrack = {
  id: string; name: string; instrument: StudioInstrument; events: StudioNoteEvent[];
  muted: boolean; solo: boolean; volume: number;
};
export const STUDIO_INSTRUMENTS: Array<{ id: StudioInstrument; name: string; description: string }> = [
  { id: "piano", name: "钢琴", description: "经典原声钢琴采样" },
  { id: "drums", name: "架子鼓", description: "经典底鼓、军鼓与踩镲采样" },
  { id: "synth", name: "合成器", description: "经典模拟合成器音色" },
  { id: "guitar", name: "吉他", description: "清音电吉他采样" },
  { id: "violin", name: "小提琴", description: "经典小提琴采样" },
];
export const STUDIO_DEFAULT_TONES: Record<StudioInstrument,string> = { piano:"grand-piano", drums:"classic-kit", synth:"analog-synth", guitar:"clean-electric", violin:"solo-violin" };
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Old WebViews may not expose the AudioScheduledSourceNode constructor; duck-type it. */
const isScheduledSource = (node: AudioNode): node is AudioScheduledSourceNode =>
  typeof (node as AudioScheduledSourceNode).stop === "function"
  && typeof (node as AudioScheduledSourceNode).start === "function";
export class MusicStudioEngine {
  private context: AudioContext | null = null;
  private master: GainNode | null = null;
  private compressor: DynamicsCompressorNode | null = null;
  private active = new Map<string, { nodes: AudioNode[]; stop: () => void }>();
  private scheduled: number[] = [];
  async unlock(): Promise<void> {
    if (typeof window === "undefined") return;
    if (!this.context) {
      const Ctor = window.AudioContext || (window as typeof window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) throw new Error("当前浏览器不支持 Web Audio");
      this.context = new Ctor({ latencyHint: "interactive" });
      this.master = this.context.createGain();
      this.compressor = this.context.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.16;
      this.master.gain.value = 0.72;
      this.master.connect(this.compressor).connect(this.context.destination);
    }
    if (this.context.state === "suspended") await this.context.resume();
  }
  async preloadInstrument(instrument: StudioInstrument): Promise<void> { await preloadStudioInstrument(this.audio,instrument); }
  /** First keypress only needs its nearest sample, not the whole instrument. */
  async preloadNote(instrument: StudioInstrument, pitch: number): Promise<void> { await loadStudioSample(this.audio,instrument,pitch); }
  setVolume(value: number): void {
    if (this.master && this.context) this.master.gain.setTargetAtTime(clamp(value, 0, 1), this.context.currentTime, 0.02);
  }
  private get audio(): AudioContext {
    if (!this.context || !this.master) throw new Error("请先点击乐器键盘启动声音");
    return this.context;
  }
  play(instrument: StudioInstrument, pitch: number, velocity = 0.8, duration = 0.32, key = `note-${Math.random()}`, scheduledAt?: number, tone?: StudioTone): void {
    const ctx = this.audio; this.stop(key);
    const now = Math.max(ctx.currentTime, scheduledAt ?? ctx.currentTime);
    const sampled = getCachedStudioSample(ctx,instrument,pitch);
    if(sampled && (instrument==="piano" || instrument==="guitar" || instrument==="violin" || instrument==="drums")){
      const root=ctx.createGain();root.gain.setValueAtTime(0.0001,now);root.gain.linearRampToValueAtTime(clamp(velocity,0.02,1)*(instrument === "drums" ? 1.55 : 0.34),now+0.006);root.connect(this.master!);
      const source=ctx.createBufferSource();source.buffer=sampled.buffer;source.playbackRate.setValueAtTime(instrument === "drums" ? 1 : Math.pow(2,(pitch-sampled.rootPitch)/12),now);
      const envelope=ctx.createGain();envelope.gain.setValueAtTime(1,now);
      if(instrument==="drums")envelope.gain.setTargetAtTime(0.0001,now+Math.max(0.15,sampled.buffer.duration),0.04);
      // 小提琴以前不安排收尾，每个音都把采样尾部（约 2 秒）拖完，连续音符叠成一团，听起来发阴。
      // 现在跟其他乐器一样按音长收弓，只留很短的余音。
      else envelope.gain.setTargetAtTime(0.0001,now+Math.max(duration,0.3),instrument==="piano"?0.22:instrument==="guitar"?0.08:0.14);
      source.connect(envelope).connect(root);source.start(now);
      source.stop(now+(instrument === "drums" ? sampled.buffer.duration + 0.05 : Math.max(duration,0.3)+(instrument==="piano"?1.7:instrument==="guitar"?0.8:0.5)));
      const nodes:AudioNode[]=[root,source,envelope];
      const stop=()=>{const t=ctx.currentTime;root.gain.cancelScheduledValues(t);root.gain.setTargetAtTime(0.0001,t,0.018);try{source.stop(t+0.12);}catch{}};
      this.active.set(key,{nodes,stop});
      source.addEventListener("ended",()=>{const current=this.active.get(key);if(current?.nodes===nodes)this.active.delete(key);},{once:true});
      return;
    }
    if (instrument === "drums") return; // Drum samples are mandatory; do not synthesize substitute noise.
    const root = ctx.createGain(); root.gain.setValueAtTime(0.0001, now);
    root.gain.linearRampToValueAtTime(clamp(velocity, 0.02, 1) * 0.24, now + 0.012); root.connect(this.master!);
    const nodes: AudioNode[] = [root]; let stop = () => {};
    {
      const hz = 440 * Math.pow(2, (pitch - 69) / 12);
      const isPad = tone === "dream-pad" || tone === "dream-strings" || tone === "soft-strings";
      const isPluck = tone === "soft-pluck" || tone === "clean-guitar" || tone === "dream-guitar";
      const isLead = tone === "synth-lead" || tone === "retro-keys";
      const filter = ctx.createBiquadFilter(); filter.type = "lowpass";
      filter.frequency.setValueAtTime(instrument === "violin" ? 3200 : instrument === "guitar" ? 4200 : isPad ? 2600 : isLead ? 5200 : 3600, now);
      filter.Q.value = tone === "warm-keys" || tone === "lofi" ? 0.7 : 0.9;
      const env = ctx.createGain(); env.gain.setValueAtTime(0.0001, now);
      const attack = instrument === "violin" || isPad ? 0.16 : isPluck ? 0.004 : 0.012;
      env.gain.linearRampToValueAtTime(1, now + attack);
      const release = instrument === "violin" || isPad ? Math.max(duration, 0.5) : duration;
      env.gain.setTargetAtTime(0.0001, now + release, isPluck ? 0.055 : instrument === "piano" ? 0.19 : 0.12);
      filter.connect(env).connect(root);
      const wave = instrument === "violin" ? "sawtooth" : instrument === "guitar" || isPluck ? "triangle" : isLead ? "square" : "sine";
      const count = isPad || tone === "dream-guitar" ? 3 : 2;
      for (let i = 0; i < count; i++) {
        const osc = ctx.createOscillator(), part = ctx.createGain();
        osc.type = wave as OscillatorType;
        osc.frequency.value = hz * (i === 0 ? 1 : i === 1 ? (instrument === "piano" ? 2.01 : 1.005) : 1.009);
        osc.detune.value = i === 0 ? 0 : i === 1 ? (isPad ? -8 : 2) : 7;
        part.gain.value = i === 0 ? 1 : instrument === "piano" ? (tone === "retro-keys" ? 0.2 : 0.12) : instrument === "guitar" ? 0.18 : instrument === "violin" ? 0.12 : isPad ? 0.24 : 0.08;
        osc.connect(part).connect(filter); osc.start(now); osc.stop(now + release + 0.65); nodes.push(osc, part);
      }
      if (instrument === "violin" || tone === "dream-strings") {
        const vibrato = ctx.createOscillator(), depth = ctx.createGain();
        vibrato.frequency.value = 5.1; depth.gain.value = instrument === "violin" ? 5 : 2.5;
        const targetOsc = nodes.find((node) => node instanceof OscillatorNode);
        vibrato.connect(depth);
        if (targetOsc instanceof OscillatorNode) depth.connect(targetOsc.detune);
        vibrato.start(now + 0.12); vibrato.stop(now + release + 0.5); nodes.push(vibrato, depth);
      }
      stop = () => {
        const t = ctx.currentTime; env.gain.cancelScheduledValues(t); env.gain.setTargetAtTime(0.0001, t, 0.018);
        for (const node of nodes) if (isScheduledSource(node)) { try { node.stop(t + 0.14); } catch {} }
      };
    }
    root.gain.setTargetAtTime(0.0001, now + Math.max(0.08, duration) + 0.7, 0.16);
    this.active.set(key, { nodes, stop });
    for (const node of nodes) if (isScheduledSource(node)) node.addEventListener("ended", () => {
      const current = this.active.get(key); if (current?.nodes === nodes) this.active.delete(key);
    }, { once: true });
  }
  metronomeTick(accent = false): void {
    const ctx = this.audio, now = ctx.currentTime, oscillator = ctx.createOscillator(), gain = ctx.createGain();
    oscillator.type = "sine"; oscillator.frequency.setValueAtTime(accent ? 1320 : 880, now);
    gain.gain.setValueAtTime(accent ? 0.16 : 0.09, now); gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    oscillator.connect(gain).connect(this.master!); oscillator.start(now); oscillator.stop(now + 0.05);
  }
  stop(key: string): void { const entry = this.active.get(key); if (!entry) return; entry.stop(); this.active.delete(key); }
  stopAll(): void { for (const key of this.active.keys()) this.stop(key); for (const timer of this.scheduled) window.clearTimeout(timer); this.scheduled = []; }
  /** onNote 在每个音符真正响起/结束时回调（用定时器近似，只用于界面上的琴键亮灭，不参与发声）。 */
  async playSequence(events: StudioNoteEvent[], bpm: number, onDone?: () => void, onNote?: (event: StudioNoteEvent, started: boolean) => void): Promise<void> {
    this.stopAll(); const ctx = this.audio;
    await Promise.all([...new Set(events.map(event=>event.instrument))].map(instrument=>this.preloadInstrument(instrument)));
    const beat = 60 / clamp(bpm, 40, 220), startAt = ctx.currentTime + 0.08;
    const ordered = [...events].sort((a, b) => a.startBeat - b.startBeat); let last = 0;
    for (const event of ordered) {
      const at = event.startBeat * beat; last = Math.max(last, at + event.durationBeats * beat);
      this.play(event.instrument, event.pitch, event.velocity, event.durationBeats * beat, event.id, startAt + at, event.tone);
      if (onNote) {
        const delay = (ms: number) => Math.max(0, (startAt + ms - ctx.currentTime) * 1000);
        this.scheduled.push(window.setTimeout(() => onNote(event, true), delay(at)));
        this.scheduled.push(window.setTimeout(() => onNote(event, false), delay(at + event.durationBeats * beat)));
      }
    }
    this.scheduled.push(window.setTimeout(() => { this.scheduled = []; onDone?.(); }, (last + 0.9) * 1000));
  }
  dispose(): void { this.stopAll(); void this.context?.close(); this.context = null; this.master = null; this.compressor = null; }
}
