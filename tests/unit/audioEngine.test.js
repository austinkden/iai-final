import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const toneMocks = vi.hoisted(() => {
  const mockContext = { state: 'suspended' };
  const mockDestination = { mute: false };

  const instances = {
    synths: [],
    polySynths: [],
    noises: [],
    oscillators: [],
    filters: [],
    gains: [],
  };

  class MockBaseNode {
    constructor(options) {
      this.options = options;
      this.connect = vi.fn().mockReturnThis();
      this.toDestination = vi.fn().mockReturnThis();
      this.dispose = vi.fn();
    }
  }

  class MockSynth extends MockBaseNode {
    constructor(options) {
      super(options);
      this.triggerAttackRelease = vi.fn();
      this.triggerRelease = vi.fn();
      instances.synths.push(this);
    }
  }

  class MockPolySynth extends MockBaseNode {
    constructor(voice, options) {
      super({ voice, options });
      this.triggerAttackRelease = vi.fn();
      this.releaseAll = vi.fn();
      instances.polySynths.push(this);
    }
  }

  class MockNoise extends MockBaseNode {
    constructor(type) {
      super(type);
      this.type = type;
      this.state = 'stopped';
      this.start = vi.fn(() => {
        this.state = 'started';
        return this;
      });
      this.stop = vi.fn(() => {
        this.state = 'stopped';
        return this;
      });
      instances.noises.push(this);
    }
  }

  class MockOscillator extends MockBaseNode {
    constructor(options) {
      super(options);
      this.state = 'stopped';
      this.frequency = {
        value: options?.frequency ?? 440,
        rampTo: vi.fn(),
        setValueAtTime: vi.fn(),
      };
      this.start = vi.fn(() => {
        this.state = 'started';
        return this;
      });
      this.stop = vi.fn(() => {
        this.state = 'stopped';
        return this;
      });
      instances.oscillators.push(this);
    }
  }

  class MockFilter extends MockBaseNode {
    constructor(options) {
      super(options);
      this.frequency = {
        value: options?.frequency ?? 350,
        rampTo: vi.fn(),
        setValueAtTime: vi.fn(),
      };
      instances.filters.push(this);
    }
  }

  class MockGain extends MockBaseNode {
    constructor(initialGain = 1) {
      super(initialGain);
      this.gain = {
        value: initialGain,
        rampTo: vi.fn(),
        setValueAtTime: vi.fn(),
      };
      instances.gains.push(this);
    }
  }

  const start = vi.fn(async () => {
    mockContext.state = 'running';
  });
  const getContext = vi.fn(() => mockContext);
  const getDestination = vi.fn(() => mockDestination);
  const now = vi.fn(() => 10);

  function resetMockTone() {
    mockContext.state = 'suspended';
    mockDestination.mute = false;
    instances.synths.length = 0;
    instances.polySynths.length = 0;
    instances.noises.length = 0;
    instances.oscillators.length = 0;
    instances.filters.length = 0;
    instances.gains.length = 0;
    start.mockReset();
    start.mockImplementation(async () => {
      mockContext.state = 'running';
    });
    getContext.mockReset();
    getContext.mockImplementation(() => mockContext);
    getDestination.mockReset();
    getDestination.mockImplementation(() => mockDestination);
    now.mockReset();
    now.mockImplementation(() => 10);
  }

  return {
    mockContext,
    mockDestination,
    instances,
    start,
    getContext,
    getDestination,
    now,
    MockSynth,
    MockPolySynth,
    MockNoise,
    MockOscillator,
    MockFilter,
    MockGain,
    resetMockTone,
  };
});

vi.mock('tone', () => ({
  start: toneMocks.start,
  getContext: toneMocks.getContext,
  getDestination: toneMocks.getDestination,
  now: toneMocks.now,
  Synth: toneMocks.MockSynth,
  PolySynth: toneMocks.MockPolySynth,
  Noise: toneMocks.MockNoise,
  Oscillator: toneMocks.MockOscillator,
  Filter: toneMocks.MockFilter,
  Gain: toneMocks.MockGain,
}));

import { createAudioEngine } from '../../src/audio/audioEngine.js';

describe('M2 AudioEngine (Tone.js procedural soundscapes)', () => {
  beforeEach(() => {
    toneMocks.resetMockTone();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('starts lazily with zero Tone audio nodes instantiated before unlock()', () => {
    const engine = createAudioEngine();

    expect(engine.getDiagnostics()).toEqual({
      initialized: false,
      contextState: 'suspended',
      muted: false,
      stallAlarmActive: false,
      throttleActive: false,
      lastCue: null,
      cueCounts: {
        climbChime: 0,
        diveWarning: 0,
        atcClick: 0,
        stallAlarm: 0,
      },
    });

    expect(toneMocks.start).not.toHaveBeenCalled();
    expect(toneMocks.instances.synths).toHaveLength(0);
    expect(toneMocks.instances.polySynths).toHaveLength(0);
    expect(toneMocks.instances.noises).toHaveLength(0);
    expect(toneMocks.instances.oscillators).toHaveLength(0);
    expect(toneMocks.instances.filters).toHaveLength(0);
    expect(toneMocks.instances.gains).toHaveLength(0);

    engine.dispose();
  });

  it('binds initialMuted, setMuted, and toggleMute to Tone.getDestination().mute', () => {
    const engine = createAudioEngine({ initialMuted: true });
    expect(toneMocks.mockDestination.mute).toBe(true);
    expect(engine.getDiagnostics().muted).toBe(true);

    expect(engine.setMuted(false)).toBe(false);
    expect(toneMocks.mockDestination.mute).toBe(false);
    expect(engine.getDiagnostics().muted).toBe(false);

    expect(engine.toggleMute()).toBe(true);
    expect(toneMocks.mockDestination.mute).toBe(true);
    expect(engine.getDiagnostics().muted).toBe(true);

    expect(engine.setMuted(0)).toBe(false);
    expect(toneMocks.mockDestination.mute).toBe(false);

    engine.dispose();
  });

  it('unlocks Tone.js lazily, deduplicates concurrent unlock calls, and preserves mute state', async () => {
    const engine = createAudioEngine({ initialMuted: true });

    const [first, second] = await Promise.all([engine.unlock(), engine.unlock()]);
    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(toneMocks.start).toHaveBeenCalledTimes(1);
    expect(toneMocks.mockDestination.mute).toBe(true);

    const diag = engine.getDiagnostics();
    expect(diag.initialized).toBe(true);
    expect(diag.contextState).toBe('running');
    expect(diag.muted).toBe(true);

    // Lazy node graph constructed once: 3 synths (stall, dive, atcBlip), 1 polySynth, 2 noises, 1 osc, 2 filters, 3 gains
    expect(toneMocks.instances.synths).toHaveLength(3);
    expect(toneMocks.instances.polySynths).toHaveLength(1);
    expect(toneMocks.instances.noises).toHaveLength(2);
    expect(toneMocks.instances.oscillators).toHaveLength(1);
    expect(toneMocks.instances.filters).toHaveLength(2);
    expect(toneMocks.instances.gains).toHaveLength(3);

    // Subsequent unlock reuses existing graph without duplicating nodes
    expect(await engine.unlock()).toBe(true);
    expect(toneMocks.instances.synths).toHaveLength(3);

    engine.dispose();
  });

  it('falls back safely when Tone.start() rejects or AudioContext is unavailable in headless mode', async () => {
    toneMocks.start.mockRejectedValueOnce(new Error('No AudioContext available'));
    const engine = createAudioEngine();

    await expect(engine.unlock()).resolves.toBe(false);
    expect(engine.getDiagnostics().initialized).toBe(false);
    expect(engine.getDiagnostics().contextState).toBe('unavailable');

    // All control/cue methods work cleanly without throwing even without AudioContext
    expect(engine.setMuted(true)).toBe(true);
    expect(engine.toggleMute()).toBe(false);
    engine.updateFlightState({
      status: 'flying',
      isStalling: true,
      airspeedKts: 195,
      pitchState: 'level',
    });
    engine.playClimbChime(1.5);
    engine.playDiveWarning();
    engine.playAtcClick();

    const diag = engine.getDiagnostics();
    expect(diag.stallAlarmActive).toBe(true);
    expect(diag.throttleActive).toBe(true);
    expect(diag.lastCue).toBe('atcClick');
    expect(diag.cueCounts).toEqual({
      climbChime: 1,
      diveWarning: 1,
      atcClick: 1,
      stallAlarm: 1,
    });

    engine.dispose();

    // DummyContext-like object state (Tone.js v15 DummyContext.state === {}) also resolves false safely
    toneMocks.getContext.mockReturnValue({ state: {} });
    const headlessEngine = createAudioEngine();
    await expect(headlessEngine.unlock()).resolves.toBe(false);
    expect(headlessEngine.getDiagnostics().initialized).toBe(false);
    expect(headlessEngine.getDiagnostics().contextState).toBe('unavailable');
    headlessEngine.dispose();
  });

  it('drives Transport-independent pulsing dual-tone stall alarm and stops immediately on exit/state change', async () => {
    vi.useFakeTimers();
    const engine = createAudioEngine();
    await engine.unlock();

    const stallSynth = toneMocks.instances.synths[0];

    engine.updateFlightState({
      status: 'flying',
      isStalling: true,
      airspeedKts: 190,
      pitchState: 'level',
    });

    expect(engine.getDiagnostics().stallAlarmActive).toBe(true);
    expect(engine.getDiagnostics().cueCounts.stallAlarm).toBe(1);
    expect(engine.getDiagnostics().lastCue).toBe('stallAlarm');
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(1);
    expect(stallSynth.triggerAttackRelease).toHaveBeenNthCalledWith(1, 880, 0.16);

    // Re-calling with isStalling: true must NOT increment stallAlarm count or duplicate intervals
    engine.updateFlightState({
      status: 'flying',
      isStalling: true,
      airspeedKts: 185,
      pitchState: 'dive',
    });
    expect(engine.getDiagnostics().cueCounts.stallAlarm).toBe(1);

    // Advance 380 ms -> alternating 660 Hz pulse
    vi.advanceTimersByTime(380);
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(2);
    expect(stallSynth.triggerAttackRelease).toHaveBeenNthCalledWith(2, 660, 0.16);

    // Advance another 380 ms -> 880 Hz pulse
    vi.advanceTimersByTime(380);
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(3);
    expect(stallSynth.triggerAttackRelease).toHaveBeenNthCalledWith(3, 880, 0.16);

    // Exiting stall stops immediately
    engine.updateFlightState({
      status: 'flying',
      isStalling: false,
      airspeedKts: 240,
      pitchState: 'climb',
    });
    expect(engine.getDiagnostics().stallAlarmActive).toBe(false);
    expect(stallSynth.triggerRelease).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(2000);
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(3);

    // Stall alarm must also stop on 'evaluating', 'crashed', and 'idle'
    for (const stopStatus of ['evaluating', 'crashed', 'idle']) {
      engine.updateFlightState({
        status: 'flying',
        isStalling: true,
        airspeedKts: 185,
        pitchState: 'level',
      });
      expect(engine.getDiagnostics().stallAlarmActive).toBe(true);

      engine.updateFlightState({
        status: stopStatus,
        isStalling: true,
        airspeedKts: 185,
        pitchState: 'level',
      });
      expect(engine.getDiagnostics().stallAlarmActive).toBe(false);
    }

    const callsBeforeWait = stallSynth.triggerAttackRelease.mock.calls.length;
    vi.advanceTimersByTime(2000);
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(callsBeforeWait);

    engine.dispose();
  });

  it('manages continuous lowpass-filtered throttle hum lifecycle and airspeed/pitch modulation', async () => {
    const engine = createAudioEngine();
    await engine.unlock();

    const [throttleNoise] = toneMocks.instances.noises;
    const [throttleOsc] = toneMocks.instances.oscillators;
    const [throttleFilter] = toneMocks.instances.filters;
    const [, throttleGain] = toneMocks.instances.gains;

    // Flying level at cruise airspeed
    engine.updateFlightState({
      status: 'flying',
      isStalling: false,
      airspeedKts: 240,
      pitchState: 'level',
    });
    expect(engine.getDiagnostics().throttleActive).toBe(true);
    expect(throttleNoise.start).toHaveBeenCalledTimes(1);
    expect(throttleOsc.start).toHaveBeenCalledTimes(1);

    const levelOscFreq = throttleOsc.frequency.rampTo.mock.calls[0][0];
    const levelFilterFreq = throttleFilter.frequency.rampTo.mock.calls[0][0];
    const levelGain = throttleGain.gain.rampTo.mock.calls[0][0];

    // Flying in climb at higher airspeed increases osc freq, filter cutoff, and gain without calling start() again
    engine.updateFlightState({
      status: 'flying',
      isStalling: false,
      airspeedKts: 300,
      pitchState: 'climb',
    });
    expect(throttleNoise.start).toHaveBeenCalledTimes(1);
    expect(throttleOsc.start).toHaveBeenCalledTimes(1);

    const climbOscFreq = throttleOsc.frequency.rampTo.mock.calls[1][0];
    const climbFilterFreq = throttleFilter.frequency.rampTo.mock.calls[1][0];
    const climbGain = throttleGain.gain.rampTo.mock.calls[1][0];

    expect(climbOscFreq).toBeGreaterThan(levelOscFreq);
    expect(climbFilterFreq).toBeGreaterThan(levelFilterFreq);
    expect(climbGain).toBeGreaterThan(levelGain);

    // Evaluating status keeps throttle active
    engine.updateFlightState({
      status: 'evaluating',
      isStalling: false,
      airspeedKts: 240,
      pitchState: 'level',
    });
    expect(engine.getDiagnostics().throttleActive).toBe(true);

    // Crashed stops throttle hum and ramps gain to 0
    engine.updateFlightState({
      status: 'crashed',
      isStalling: false,
      airspeedKts: 0,
      pitchState: 'dive',
    });
    expect(engine.getDiagnostics().throttleActive).toBe(false);
    expect(throttleGain.gain.rampTo).toHaveBeenLastCalledWith(0, 0.08);
    expect(throttleNoise.stop).toHaveBeenCalledTimes(1);
    expect(throttleOsc.stop).toHaveBeenCalledTimes(1);

    // Restarting in flying then transitioning to idle also stops throttle hum
    engine.updateFlightState({
      status: 'flying',
      isStalling: false,
      airspeedKts: 240,
      pitchState: 'level',
    });
    expect(throttleNoise.start).toHaveBeenCalledTimes(2);
    expect(throttleOsc.start).toHaveBeenCalledTimes(2);

    engine.updateFlightState({
      status: 'idle',
      isStalling: false,
      airspeedKts: 0,
      pitchState: 'level',
    });
    expect(engine.getDiagnostics().throttleActive).toBe(false);
    expect(throttleNoise.stop).toHaveBeenCalledTimes(2);
    expect(throttleOsc.stop).toHaveBeenCalledTimes(2);

    engine.dispose();
  });

  it('triggers climb chime (scaled by combo), dive warning, and ATC mic click with accurate cueCounts', async () => {
    const engine = createAudioEngine();
    await engine.unlock();

    const [, diveSynth, atcBlip] = toneMocks.instances.synths;
    const [climbSynth] = toneMocks.instances.polySynths;
    const [, atcNoise] = toneMocks.instances.noises;
    const [, , atcNoiseGain] = toneMocks.instances.gains;

    // Climb chime base combo (1.0 -> 3 notes)
    engine.playClimbChime(1.0);
    expect(climbSynth.triggerAttackRelease).toHaveBeenCalledTimes(3);
    expect(climbSynth.triggerAttackRelease.mock.calls.map((c) => c[0])).toEqual(['C5', 'E5', 'G5']);

    // Mid combo (1.5 -> 4 notes)
    climbSynth.triggerAttackRelease.mockClear();
    engine.playClimbChime(1.5);
    expect(climbSynth.triggerAttackRelease).toHaveBeenCalledTimes(4);
    expect(climbSynth.triggerAttackRelease.mock.calls.map((c) => c[0])).toEqual(['C5', 'E5', 'G5', 'B5']);

    // High combo (2.0 -> 5 brighter notes)
    climbSynth.triggerAttackRelease.mockClear();
    engine.playClimbChime(2.0);
    expect(climbSynth.triggerAttackRelease).toHaveBeenCalledTimes(5);
    expect(climbSynth.triggerAttackRelease.mock.calls.map((c) => c[0])).toEqual([
      'D5',
      'F#5',
      'A5',
      'C#6',
      'E6',
    ]);
    expect(engine.getDiagnostics().lastCue).toBe('climbChime');

    // Dive warning (descending 330 -> 220 Hz)
    engine.playDiveWarning();
    expect(diveSynth.triggerAttackRelease).toHaveBeenCalledTimes(2);
    expect(diveSynth.triggerAttackRelease).toHaveBeenNthCalledWith(1, 330, 0.12, 10);
    expect(diveSynth.triggerAttackRelease).toHaveBeenNthCalledWith(2, 220, 0.22, 10.11);
    expect(engine.getDiagnostics().lastCue).toBe('diveWarning');

    // ATC mic click burst (bandpass noise envelope + 1850 Hz blip)
    engine.playAtcClick();
    expect(atcNoise.start).toHaveBeenCalledTimes(1);
    expect(atcNoiseGain.gain.setValueAtTime).toHaveBeenCalledWith(0.24, 10);
    expect(atcNoiseGain.gain.rampTo).toHaveBeenCalledWith(0, 0.03, 10.004);
    expect(atcBlip.triggerAttackRelease).toHaveBeenCalledWith(1850, 0.025, 10);
    expect(engine.getDiagnostics().lastCue).toBe('atcClick');

    // Second ATC click reuses already-started noise source
    engine.playAtcClick();
    expect(atcNoise.start).toHaveBeenCalledTimes(1);

    expect(engine.getDiagnostics().cueCounts).toEqual({
      climbChime: 3,
      diveWarning: 1,
      atcClick: 2,
      stallAlarm: 0,
    });

    engine.dispose();
  });

  it('disposes all active timers, sources, and Tone nodes and becomes a safe no-op afterward', async () => {
    vi.useFakeTimers();
    const engine = createAudioEngine();
    await engine.unlock();

    engine.updateFlightState({
      status: 'flying',
      isStalling: true,
      airspeedKts: 190,
      pitchState: 'level',
    });
    engine.playAtcClick();

    const allNodes = [
      ...toneMocks.instances.synths,
      ...toneMocks.instances.polySynths,
      ...toneMocks.instances.noises,
      ...toneMocks.instances.oscillators,
      ...toneMocks.instances.filters,
      ...toneMocks.instances.gains,
    ];
    expect(allNodes).toHaveLength(12);

    const stallSynth = toneMocks.instances.synths[0];
    const pulseCountBeforeDispose = stallSynth.triggerAttackRelease.mock.calls.length;

    engine.dispose();
    // Idempotent second dispose
    engine.dispose();

    for (const node of allNodes) {
      expect(node.dispose).toHaveBeenCalledTimes(1);
    }
    for (const noise of toneMocks.instances.noises) {
      expect(noise.stop).toHaveBeenCalledTimes(1);
    }
    for (const osc of toneMocks.instances.oscillators) {
      expect(osc.stop).toHaveBeenCalledTimes(1);
    }

    vi.advanceTimersByTime(2000);
    expect(stallSynth.triggerAttackRelease).toHaveBeenCalledTimes(pulseCountBeforeDispose);

    const diagAfterDispose = engine.getDiagnostics();
    expect(diagAfterDispose.initialized).toBe(false);
    expect(diagAfterDispose.stallAlarmActive).toBe(false);
    expect(diagAfterDispose.throttleActive).toBe(false);

    // Post-dispose calls are safe no-ops
    await expect(engine.unlock()).resolves.toBe(false);
    engine.playClimbChime(2.0);
    engine.playDiveWarning();
    engine.playAtcClick();
    engine.updateFlightState({
      status: 'flying',
      isStalling: true,
      airspeedKts: 250,
      pitchState: 'climb',
    });

    expect(engine.getDiagnostics().cueCounts).toEqual(diagAfterDispose.cueCounts);
  });
});
