/**
 * Procedural WebAudio: ambience + gameplay cues, no asset downloads.
 *
 * Everything is synthesized from oscillators and a noise buffer:
 *  - ambience: a soft drone (two detuned sines + a slow tremolo LFO) that
 *    fades in while a run is live,
 *  - cues: focus lock (rising arpeggio), TIR ping (bright bell), receiver
 *    charge (two-note chime), photon death (falling saw + noise burst),
 *    run won (major arpeggio).
 *
 * Mix: three gain nodes — `master` -> destination, `ambience` -> master,
 * `effects` -> master — so master/ambience/effects volumes and mute are
 * independent. The module is DOM-agnostic: it takes a minimal `AudioContext`
 * surface, so tests can inject a fake context and the headless benchmark
 * never touches WebAudio.
 */

/** The minimal AudioContext surface used here (the real one satisfies it). */
export interface AudioContextLike {
  readonly currentTime: number;
  readonly destination: AudioNodeLike;
  createGain(): AudioGainLike;
  createOscillator(): AudioScheduledSourceLike;
  createBufferSource(): AudioBufferSourceLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
}

/** The minimal AudioNode surface used here. */
export interface AudioNodeLike {
  connect(dest: AudioNodeLike | AudioParamLike): void;
  disconnect(): void;
}

/** The minimal AudioParam surface used here. */
export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, time: number): void;
  linearRampToValueAtTime(value: number, time: number): void;
  exponentialRampToValueAtTime(value: number, time: number): void;
}

/** The minimal scheduled-source surface used here (oscillator + buffer source). */
export interface AudioScheduledSourceLike extends AudioNodeLike {
  type: string;
  frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

/** The minimal oscillator surface used here. */
export interface AudioOscillatorLike extends AudioScheduledSourceLike {
  detune: AudioParamLike;
}

/** The minimal buffer source surface used here. */
export interface AudioBufferSourceLike extends AudioScheduledSourceLike {
  buffer: AudioBufferLike | null;
  loop: boolean;
}

/** The minimal gain node surface used here. */
export interface AudioGainLike extends AudioNodeLike {
  gain: AudioParamLike;
}

/** The minimal AudioBuffer surface used here. */
export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

/** The cue names the mixer can play. */
export type CueName = "focusLock" | "tirPing" | "receiverCharge" | "photonDeath" | "runWon";

/** The mixer's observable state. */
export interface AudioMix {
  /** Master volume 0..1. */
  master: number;
  /** Ambience bus volume 0..1. */
  ambience: number;
  /** Effects bus volume 0..1. */
  effects: number;
  /** True when everything is muted. */
  muted: boolean;
}

export interface AudioOptions {
  /** The WebAudio context to build on. */
  context: AudioContextLike;
  /** Initial mix (defaults: master 0.8, ambience 0.5, effects 0.9, unmuted). */
  mix?: Partial<AudioMix>;
}

export interface AudioEngine {
  /** Current mix snapshot. */
  readonly mix: AudioMix;
  /** True once the context graph has been created (lazily, on first use). */
  readonly ready: boolean;
  /** Create the context graph (idempotent). Safe before any user gesture. */
  init(): void;
  /** Resume a suspended context (call from a user gesture). Best-effort. */
  resume(): void;
  /** Fade the ambience in/out. No-op before `init()`. */
  setAmbience(active: boolean): void;
  /** Play one cue through the effects bus. No-op when muted or not init'd. */
  playCue(name: CueName): void;
  /** Set the master volume (0..1, clamped). */
  setMasterVolume(value: number): void;
  /** Set the ambience bus volume (0..1, clamped). */
  setAmbienceVolume(value: number): void;
  /** Set the effects bus volume (0..1, clamped). */
  setEffectsVolume(value: number): void;
  /** Mute/unmute everything (master gain). */
  setMuted(muted: boolean): void;
  /** Replace the whole mix at once. */
  setMix(mix: Partial<AudioMix>): void;
  /** Tear the graph down (stops ambience, disconnects buses). */
  dispose(): void;
}

/** Default mix values. */
export const DEFAULT_MIX: AudioMix = {
  master: 0.8,
  ambience: 0.5,
  effects: 0.9,
  muted: false,
};

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

/**
 * Create the audio engine. Nothing is allocated until `init()` (or the first
 * cue/ambience call), so headless contexts never create an AudioContext.
 */
export function createAudioEngine(opts: AudioOptions): AudioEngine {
  const { context } = opts;
  const mix: AudioMix = { ...DEFAULT_MIX, ...opts.mix };

  let masterGain: AudioGainLike | null = null;
  let ambienceGain: AudioGainLike | null = null;
  let effectsGain: AudioGainLike | null = null;
  let noise: AudioBufferLike | null = null;
  let ambienceNodes: AudioScheduledSourceLike[] = [];
  let ambienceOn = false;
  let disposed = false;

  function now(): number {
    return context.currentTime;
  }

  /** Build a short white-noise buffer once (used by death + TIR cues). */
  function getNoise(): AudioBufferLike {
    if (!noise) {
      const length = 22050; // ~0.5 s at 44.1 kHz
      noise = context.createBuffer(1, length, 44100);
      const data = noise.getChannelData(0);
      // Deterministic pseudo-noise: no RNG dependency, still sounds noisy.
      let seed = 0x9e3779b9;
      for (let i = 0; i < data.length; i++) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        data[i] = (seed / 0xffffffff) * 2 - 1;
      }
    }
    return noise;
  }

  function init(): void {
    if (disposed || masterGain) return;
    masterGain = context.createGain();
    ambienceGain = context.createGain();
    effectsGain = context.createGain();
    masterGain.gain.value = mix.muted ? 0 : clamp01(mix.master);
    ambienceGain.gain.value = clamp01(mix.ambience);
    effectsGain.gain.value = clamp01(mix.effects);
    ambienceGain.connect(masterGain);
    effectsGain.connect(masterGain);
    masterGain.connect(context.destination);
  }

  function isReady(): boolean {
    return masterGain !== null && !disposed;
  }

  function resume(): void {
    // The real AudioContext exposes resume(); the minimal surface may not.
    const ctx = context as AudioContextLike & { resume?: () => Promise<void> };
    if (typeof ctx.resume === "function") {
      try {
        void ctx.resume();
      } catch {
        // best-effort
      }
    }
  }

  /** Ramp a param toward `value` over `seconds` from now. */
  function ramp(param: AudioParamLike, value: number, seconds: number): void {
    const t = now();
    param.setValueAtTime(param.value, t);
    param.linearRampToValueAtTime(value, t + seconds);
  }

  function setAmbience(active: boolean): void {
    if (disposed) return;
    if (active === ambienceOn) return;
    ambienceOn = active;
    if (!isReady()) return;
    const bus = ambienceGain!;
    if (active) {
      // Drone: two detuned sines + a slow tremolo LFO on the bus gain.
      const t = now();
      const drone = context.createOscillator();
      drone.type = "sine";
      drone.frequency.value = 55;
      const drone2 = context.createOscillator();
      drone2.type = "sine";
      drone2.frequency.value = 55.35; // slow beating against the first
      const lfo = context.createOscillator();
      lfo.type = "sine";
      lfo.frequency.value = 0.13;
      const lfoGain = context.createGain();
      lfoGain.gain.value = 0.012;
      lfo.connect(lfoGain.gain);
      lfoGain.connect(bus.gain);
      const voice = context.createGain();
      voice.gain.setValueAtTime(0, t);
      voice.gain.linearRampToValueAtTime(0.05, t + 1.2);
      drone.connect(voice);
      drone2.connect(voice);
      voice.connect(bus);
      drone.start(t);
      drone2.start(t);
      lfo.start(t);
      ambienceNodes = [drone, drone2, lfo];
    } else {
      // Fade out, then stop and disconnect the drone voices.
      const t = now();
      const nodes = ambienceNodes;
      ambienceNodes = [];
      for (const node of nodes) {
        try {
          node.stop(t + 0.4);
        } catch {
          // already stopped
        }
      }
      ramp(bus.gain, clamp01(mix.ambience), 0.4);
    }
  }

  /** One enveloped oscillator note on the effects bus. */
  function tone(
    type: string,
    freq: number,
    startAt: number,
    duration: number,
    peak: number,
    glideTo?: number,
  ): void {
    if (!isReady()) return;
    const osc = context.createOscillator();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, startAt);
    if (glideTo !== undefined) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, glideTo), startAt + duration);
    }
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(peak, startAt + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    osc.connect(gain);
    gain.connect(effectsGain!);
    osc.start(startAt);
    osc.stop(startAt + duration + 0.05);
  }

  /** One noise burst on the effects bus. */
  function noiseBurst(startAt: number, duration: number, peak: number): void {
    if (!isReady()) return;
    const src = context.createBufferSource();
    src.buffer = getNoise();
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, startAt);
    gain.gain.linearRampToValueAtTime(peak, startAt + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
    src.connect(gain);
    gain.connect(effectsGain!);
    src.start(startAt);
    src.stop(startAt + duration + 0.05);
  }

  function playCue(name: CueName): void {
    if (disposed || mix.muted || !isReady()) return;
    const t = now();
    switch (name) {
      case "focusLock":
        // Rising three-note arpeggio: the beam locked onto the focal point.
        tone("sine", 523.25, t, 0.12, 0.22);
        tone("sine", 659.25, t + 0.09, 0.12, 0.22);
        tone("sine", 783.99, t + 0.18, 0.22, 0.26);
        break;
      case "tirPing":
        // Bright bell + a touch of noise: total internal reflection ping.
        tone("triangle", 1567.98, t, 0.35, 0.2);
        tone("sine", 2093.0, t, 0.25, 0.1);
        noiseBurst(t, 0.06, 0.05);
        break;
      case "receiverCharge":
        // Two-note chime: a receiver locked.
        tone("sine", 659.25, t, 0.14, 0.24);
        tone("sine", 987.77, t + 0.11, 0.3, 0.24);
        break;
      case "photonDeath":
        // Falling saw + noise burst: the beam broke.
        tone("sawtooth", 320, t, 0.5, 0.22, 60);
        noiseBurst(t, 0.3, 0.12);
        break;
      case "runWon":
        // Major arpeggio: every receiver locked.
        tone("sine", 523.25, t, 0.14, 0.22);
        tone("sine", 659.25, t + 0.1, 0.14, 0.22);
        tone("sine", 783.99, t + 0.2, 0.14, 0.22);
        tone("sine", 1046.5, t + 0.3, 0.4, 0.26);
        break;
    }
  }

  function setMasterVolume(value: number): void {
    mix.master = clamp01(value);
    if (isReady()) ramp(masterGain!.gain, mix.muted ? 0 : mix.master, 0.05);
  }

  function setAmbienceVolume(value: number): void {
    mix.ambience = clamp01(value);
    if (isReady()) ramp(ambienceGain!.gain, mix.ambience, 0.05);
  }

  function setEffectsVolume(value: number): void {
    mix.effects = clamp01(value);
    if (isReady()) ramp(effectsGain!.gain, mix.effects, 0.05);
  }

  function setMuted(muted: boolean): void {
    mix.muted = muted;
    if (isReady()) ramp(masterGain!.gain, muted ? 0 : clamp01(mix.master), 0.05);
  }

  function setMix(next: Partial<AudioMix>): void {
    if (next.master !== undefined) setMasterVolume(next.master);
    if (next.ambience !== undefined) setAmbienceVolume(next.ambience);
    if (next.effects !== undefined) setEffectsVolume(next.effects);
    if (next.muted !== undefined) setMuted(next.muted);
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    ambienceOn = false;
    for (const node of ambienceNodes) {
      try {
        node.stop();
      } catch {
        // already stopped
      }
      node.disconnect();
    }
    ambienceNodes = [];
    ambienceGain?.disconnect();
    effectsGain?.disconnect();
    masterGain?.disconnect();
    masterGain = null;
    ambienceGain = null;
    effectsGain = null;
  }

  return {
    get mix() {
      return { ...mix };
    },
    get ready() {
      return isReady();
    },
    init,
    resume,
    setAmbience,
    playCue,
    setMasterVolume,
    setAmbienceVolume,
    setEffectsVolume,
    setMuted,
    setMix,
    dispose,
  };
}
