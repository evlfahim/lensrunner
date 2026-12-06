import { describe, expect, it } from "vitest";
import {
  createAudioEngine,
  DEFAULT_MIX,
  type AudioContextLike,
  type AudioGainLike,
  type AudioNodeLike,
  type AudioParamLike,
  type AudioScheduledSourceLike,
  type CueName,
} from "../src/audio/audio.js";

/**
 * Fake WebAudio context: records every node/param interaction so tests can
 * assert the mix graph and cue scheduling without a real AudioContext.
 */
interface FakeParam extends AudioParamLike {
  writes: number;
}

interface FakeNode extends AudioNodeLike {
  connections: Array<AudioNodeLike | AudioParamLike>;
  disconnects: number;
}

interface FakeSource extends AudioScheduledSourceLike {
  started: number;
  stopped: number;
}

interface FakeContext extends AudioContextLike {
  gains: FakeNode[];
  oscillators: FakeSource[];
  bufferSources: FakeSource[];
  buffers: number;
}

function makeParam(value = 0): FakeParam {
  const param: FakeParam = {
    value,
    writes: 0,
    setValueAtTime(v: number) {
      param.value = v;
      param.writes++;
    },
    linearRampToValueAtTime(v: number) {
      param.value = v;
      param.writes++;
    },
    exponentialRampToValueAtTime(v: number) {
      param.value = v;
      param.writes++;
    },
  };
  return param;
}

function makeNode(): FakeNode {
  const node: FakeNode = {
    connections: [],
    disconnects: 0,
    connect(dest: AudioNodeLike | AudioParamLike) {
      node.connections.push(dest);
    },
    disconnect() {
      node.disconnects++;
      node.connections.length = 0;
    },
  };
  return node;
}

function makeSource(): FakeSource {
  const source: FakeSource = {
    type: "sine",
    frequency: makeParam(440),
    started: 0,
    stopped: 0,
    connect: () => {},
    disconnect: () => {},
    start(when = 0) {
      source.started = when;
    },
    stop(when = 0) {
      source.stopped = when;
    },
  };
  return source;
}

function makeContext(): FakeContext {
  const ctx: FakeContext = {
    currentTime: 0,
    destination: makeNode(),
    gains: [],
    oscillators: [],
    bufferSources: [],
    buffers: 0,
    createGain(): AudioGainLike {
      const gain = makeNode() as FakeNode & { gain: FakeParam };
      gain.gain = makeParam(1);
      ctx.gains.push(gain);
      return gain as unknown as AudioGainLike;
    },
    createOscillator(): AudioScheduledSourceLike {
      const source = makeSource();
      ctx.oscillators.push(source);
      return source;
    },
    createBufferSource(): AudioScheduledSourceLike {
      const source = makeSource();
      ctx.bufferSources.push(source);
      return source;
    },
    createBuffer(channels: number, length: number, _sampleRate: number) {
      ctx.buffers++;
      const data = new Float32Array(length);
      return {
        getChannelData(channel: number): Float32Array {
          if (channel !== 0) throw new Error("only mono buffers here");
          return data;
        },
      };
    },
  };
  return ctx;
}

const CUES: CueName[] = ["focusLock", "tirPing", "receiverCharge", "photonDeath", "runWon"];

describe("audio engine", () => {
  it("allocates nothing before init()", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    expect(engine.ready).toBe(false);
    engine.playCue("focusLock");
    engine.setAmbience(true);
    expect(ctx.gains.length).toBe(0);
    expect(ctx.oscillators.length).toBe(0);
    expect(engine.ready).toBe(false);
  });

  it("builds a master/ambience/effects graph on init()", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.init(); // idempotent
    expect(engine.ready).toBe(true);
    expect(ctx.gains.length).toBe(3);
    // Buses connect to master; master connects to destination.
    const master = ctx.gains[0];
    expect(master.connections).toContain(ctx.destination);
    expect(ctx.gains[1].connections).toContain(master);
    expect(ctx.gains[2].connections).toContain(master);
  });

  it("applies the initial mix, clamped to 0..1", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({
      context: ctx,
      mix: { master: 1.7, ambience: -2, effects: 0.5, muted: true },
    });
    engine.init();
    expect(ctx.gains[0].gain.value).toBe(0); // muted -> master 0
    expect(ctx.gains[1].gain.value).toBe(0); // clamped from -2
    expect(ctx.gains[2].gain.value).toBe(0.5);
  });

  it("keeps the three bus volumes independent", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.setMasterVolume(0.6);
    engine.setAmbienceVolume(0.2);
    engine.setEffectsVolume(0.9);
    expect(engine.mix).toEqual({ master: 0.6, ambience: 0.2, effects: 0.9, muted: false });
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.6);
    expect(ctx.gains[1].gain.value).toBeCloseTo(0.2);
    expect(ctx.gains[2].gain.value).toBeCloseTo(0.9);
    // Changing one bus never touches the others.
    engine.setAmbienceVolume(0.4);
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.6);
    expect(ctx.gains[2].gain.value).toBeCloseTo(0.9);
  });

  it("mute zeroes the master gain and restores it on unmute", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.setMuted(true);
    expect(ctx.gains[0].gain.value).toBe(0);
    expect(engine.mix.muted).toBe(true);
    engine.setMuted(false);
    expect(ctx.gains[0].gain.value).toBeCloseTo(DEFAULT_MIX.master);
  });

  it("plays every cue through the effects bus without throwing", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    const effects = ctx.gains[2];
    for (const cue of CUES) {
      const before = ctx.oscillators.length + ctx.bufferSources.length;
      engine.playCue(cue);
      const after = ctx.oscillators.length + ctx.bufferSources.length;
      expect(after).toBeGreaterThan(before);
      // Every new source's envelope gain ends up on the effects bus.
      const routed = ctx.gains.filter((g) => g.connections.includes(effects));
      expect(routed.length).toBeGreaterThan(0);
    }
  });

  it("stays silent while muted or before init", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.playCue("focusLock"); // not init'd
    expect(ctx.oscillators.length).toBe(0);
    engine.init();
    engine.setMuted(true);
    engine.playCue("photonDeath");
    expect(ctx.oscillators.length).toBe(0);
    engine.setMuted(false);
    engine.playCue("photonDeath");
    expect(ctx.oscillators.length).toBeGreaterThan(0);
  });

  it("fades the ambience in and out around the ambience bus", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.setAmbience(true);
    engine.setAmbience(true); // idempotent
    const droneCount = ctx.oscillators.length;
    expect(droneCount).toBeGreaterThanOrEqual(3); // drone + detuned + LFO
    engine.setAmbience(false);
    // Voices were scheduled to stop; no new oscillators were created.
    expect(ctx.oscillators.length).toBe(droneCount);
    for (const osc of ctx.oscillators.slice(0, droneCount)) {
      expect(osc.stopped).toBeGreaterThan(0);
    }
  });

  it("dispose tears the graph down and stays inert", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.setAmbience(true);
    engine.dispose();
    expect(engine.ready).toBe(false);
    engine.playCue("runWon");
    engine.setAmbience(true);
    engine.dispose(); // idempotent
    expect(ctx.gains[0].disconnects).toBe(1);
    expect(ctx.gains[1].disconnects).toBe(1);
    expect(ctx.gains[2].disconnects).toBe(1);
  });

  it("setMix replaces the whole mix at once", () => {
    const ctx = makeContext();
    const engine = createAudioEngine({ context: ctx });
    engine.init();
    engine.setMix({ master: 0.3, ambience: 0.7, effects: 0.1, muted: true });
    expect(engine.mix).toEqual({ master: 0.3, ambience: 0.7, effects: 0.1, muted: true });
    expect(ctx.gains[0].gain.value).toBe(0); // muted wins on the master bus
    engine.setMix({ muted: false });
    expect(ctx.gains[0].gain.value).toBeCloseTo(0.3);
  });
});
