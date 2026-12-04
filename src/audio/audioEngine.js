import * as Tone from 'tone';

const STALL_INTERVAL_MS = 380;
const STALL_NOTE_DURATION_SEC = 0.16;
const STALL_HIGH_FREQ = 880;
const STALL_LOW_FREQ = 660;

export function createAudioEngine({ initialMuted = false, tone = Tone } = {}) {
  let disposed = false;
  let initialized = false;
  let graphReady = false;
  let muted = Boolean(initialMuted);
  let contextState = 'suspended';
  let stallAlarmActive = false;
  let throttleActive = false;
  let lastCue = null;
  let stallTimerId = null;
  let stallPhase = 0;
  let inFlightUnlock = null;
  let lastTelemetry = null;

  const cueCounts = {
    climbChime: 0,
    diveWarning: 0,
    atcClick: 0,
    stallAlarm: 0,
  };

  let stallGain = null;
  let stallSynth = null;
  let throttleFilter = null;
  let throttleGain = null;
  let throttleNoise = null;
  let throttleOsc = null;
  let climbSynth = null;
  let diveSynth = null;
  let atcFilter = null;
  let atcNoiseGain = null;
  let atcNoise = null;
  let atcBlip = null;

  function syncDestinationMute() {
    try {
      const dest = tone?.getDestination?.();
      if (dest) {
        dest.mute = muted;
      }
    } catch {
      // Ignore missing or headless AudioContext destination
    }
  }

  function readLiveContextState() {
    try {
      const ctx = tone?.getContext?.();
      if (ctx && typeof ctx.state === 'string' && ctx.state.length > 0) {
        return ctx.state;
      }
      if (ctx && typeof ctx.state === 'object' && ctx.state !== null) {
        return 'unavailable';
      }
    } catch {
      return 'unavailable';
    }
    return null;
  }

  function readContextState() {
    if (contextState === 'unavailable' && !initialized) {
      return 'unavailable';
    }
    return readLiveContextState() ?? contextState;
  }

  function safeNow() {
    try {
      const current = tone?.now?.();
      return typeof current === 'number' && Number.isFinite(current) ? current : 0;
    } catch {
      return 0;
    }
  }

  function disposeNodes() {
    const sources = [throttleNoise, throttleOsc, atcNoise];
    for (const src of sources) {
      try {
        if (src && src.state === 'started') {
          src.stop?.();
        }
      } catch {
        // Ignore stop errors during cleanup
      }
    }

    const allNodes = [
      stallSynth,
      stallGain,
      throttleNoise,
      throttleOsc,
      throttleGain,
      throttleFilter,
      climbSynth,
      diveSynth,
      atcNoise,
      atcNoiseGain,
      atcBlip,
      atcFilter,
    ];

    for (const node of allNodes) {
      try {
        node?.dispose?.();
      } catch {
        // Ignore dispose errors during cleanup
      }
    }

    stallGain = null;
    stallSynth = null;
    throttleFilter = null;
    throttleGain = null;
    throttleNoise = null;
    throttleOsc = null;
    climbSynth = null;
    diveSynth = null;
    atcFilter = null;
    atcNoiseGain = null;
    atcNoise = null;
    atcBlip = null;
    graphReady = false;
  }

  function ensureAudioGraph() {
    if (graphReady) return true;
    if (disposed) return false;

    try {
      stallGain = new tone.Gain(0.18).toDestination();
      stallSynth = new tone.Synth({
        oscillator: { type: 'square' },
        envelope: { attack: 0.01, decay: 0.08, sustain: 0.35, release: 0.08 },
      }).connect(stallGain);

      throttleFilter = new tone.Filter({
        type: 'lowpass',
        frequency: 180,
        Q: 1.4,
      }).toDestination();
      throttleGain = new tone.Gain(0).connect(throttleFilter);
      throttleNoise = new tone.Noise('pink').connect(throttleGain);
      throttleOsc = new tone.Oscillator({
        type: 'sawtooth',
        frequency: 65,
        volume: -14,
      }).connect(throttleGain);

      climbSynth = new tone.PolySynth(tone.Synth, {
        oscillator: { type: 'triangle' },
        envelope: { attack: 0.01, decay: 0.18, sustain: 0.15, release: 0.35 },
        volume: -10,
      }).toDestination();

      diveSynth = new tone.Synth({
        oscillator: { type: 'sawtooth' },
        envelope: { attack: 0.01, decay: 0.14, sustain: 0.2, release: 0.2 },
        volume: -10,
      }).toDestination();

      atcFilter = new tone.Filter({
        type: 'bandpass',
        frequency: 2200,
        Q: 3.0,
      }).toDestination();
      atcNoiseGain = new tone.Gain(0).connect(atcFilter);
      atcNoise = new tone.Noise('white').connect(atcNoiseGain);
      atcBlip = new tone.Synth({
        oscillator: { type: 'sine' },
        envelope: { attack: 0.002, decay: 0.03, sustain: 0, release: 0.01 },
        volume: -14,
      }).connect(atcFilter);

      graphReady = true;
      return true;
    } catch {
      disposeNodes();
      return false;
    }
  }

  function beginStallInterval() {
    if (stallTimerId !== null || disposed || !graphReady) return;

    const pulse = () => {
      if (disposed || !stallAlarmActive) {
        stopStallAlarm();
        return;
      }
      const freq = stallPhase % 2 === 0 ? STALL_HIGH_FREQ : STALL_LOW_FREQ;
      stallPhase += 1;
      try {
        stallSynth?.triggerAttackRelease?.(freq, STALL_NOTE_DURATION_SEC);
      } catch {
        // Ignore audio errors in restricted environments
      }
    };

    pulse();
    stallTimerId = globalThis.setInterval(pulse, STALL_INTERVAL_MS);
  }

  function startStallAlarm() {
    if (stallAlarmActive || disposed) return;
    stallAlarmActive = true;
    stallPhase = 0;
    lastCue = 'stallAlarm';
    cueCounts.stallAlarm += 1;
    if (graphReady) {
      beginStallInterval();
    }
  }

  function stopStallAlarm() {
    if (stallTimerId !== null) {
      globalThis.clearInterval(stallTimerId);
      stallTimerId = null;
    }
    stallAlarmActive = false;
    try {
      stallSynth?.triggerRelease?.();
    } catch {
      // Ignore release errors
    }
  }

  function applyThrottleModulation(telemetry) {
    if (!graphReady || disposed) return;

    const airspeed = Number.isFinite(telemetry?.airspeedKts) ? telemetry.airspeedKts : 240;
    const speedNorm = Math.max(0, Math.min(1, (airspeed - 150) / 200));
    const pitchState = telemetry?.pitchState;
    const pitchOffset = pitchState === 'climb' ? 14 : pitchState === 'dive' ? -8 : 0;
    const targetOscFreq = 58 + speedNorm * 32 + pitchOffset;
    const targetFilterFreq = 140 + speedNorm * 240 + (pitchState === 'climb' ? 45 : 0);
    const targetGain = telemetry?.isStalling ? 0.045 : pitchState === 'climb' ? 0.09 : 0.06;

    try {
      if (throttleNoise && throttleNoise.state !== 'started') {
        throttleNoise.start();
      }
      if (throttleOsc && throttleOsc.state !== 'started') {
        throttleOsc.start();
      }
      throttleOsc?.frequency?.rampTo?.(targetOscFreq, 0.15);
      throttleFilter?.frequency?.rampTo?.(targetFilterFreq, 0.15);
      throttleGain?.gain?.rampTo?.(targetGain, 0.15);
    } catch {
      // Ignore headless audio ramp/start errors
    }
  }

  function stopThrottleHum() {
    throttleActive = false;
    if (!graphReady) return;
    try {
      throttleGain?.gain?.rampTo?.(0, 0.08);
      if (throttleNoise && throttleNoise.state === 'started') {
        throttleNoise.stop();
      }
      if (throttleOsc && throttleOsc.state === 'started') {
        throttleOsc.stop();
      }
    } catch {
      // Ignore stop/ramp errors
    }
  }

  // Apply initial mute state safely without instantiating audio nodes
  syncDestinationMute();

  async function unlock() {
    if (disposed) return false;
    if (inFlightUnlock) return inFlightUnlock;

    inFlightUnlock = (async () => {
      try {
        tone?.getContext?.();
        await tone?.start?.();
        if (disposed) return false;

        const ready = ensureAudioGraph();
        if (!ready) {
          initialized = false;
          contextState = 'unavailable';
          return false;
        }

        syncDestinationMute();
        const liveState = readLiveContextState();
        if (liveState === 'unavailable') {
          initialized = false;
          contextState = 'unavailable';
          disposeNodes();
          return false;
        }

        contextState = liveState && liveState !== 'suspended' ? liveState : 'running';
        initialized = true;

        if (throttleActive && lastTelemetry) {
          applyThrottleModulation(lastTelemetry);
        }
        if (stallAlarmActive && stallTimerId === null) {
          beginStallInterval();
        }
        return true;
      } catch {
        initialized = false;
        contextState = 'unavailable';
        return false;
      } finally {
        inFlightUnlock = null;
      }
    })();

    return inFlightUnlock;
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    syncDestinationMute();
    return muted;
  }

  function toggleMute() {
    return setMuted(!muted);
  }

  function updateFlightState(telemetry) {
    if (disposed) return;
    lastTelemetry = telemetry ?? null;

    const shouldStall = Boolean(telemetry && telemetry.isStalling && telemetry.status === 'flying');
    if (shouldStall && !stallAlarmActive) {
      startStallAlarm();
    } else if (!shouldStall && stallAlarmActive) {
      stopStallAlarm();
    }

    const shouldThrottle = Boolean(
      telemetry && (telemetry.status === 'flying' || telemetry.status === 'evaluating')
    );
    if (shouldThrottle) {
      throttleActive = true;
      applyThrottleModulation(telemetry);
    } else {
      stopThrottleHum();
    }
  }

  function playClimbChime(combo = 1) {
    if (disposed) return;
    const safeCombo = Number.isFinite(combo) ? combo : 1;
    cueCounts.climbChime += 1;
    lastCue = 'climbChime';

    const notes =
      safeCombo >= 2.0
        ? ['D5', 'F#5', 'A5', 'C#6', 'E6']
        : safeCombo >= 1.5
          ? ['C5', 'E5', 'G5', 'B5']
          : ['C5', 'E5', 'G5'];

    if (!graphReady || !climbSynth) return;

    try {
      const now = safeNow();
      for (let idx = 0; idx < notes.length; idx += 1) {
        climbSynth.triggerAttackRelease(notes[idx], 0.18, now + idx * 0.065);
      }
    } catch {
      // Ignore trigger errors
    }
  }

  function playDiveWarning() {
    if (disposed) return;
    cueCounts.diveWarning += 1;
    lastCue = 'diveWarning';

    if (!graphReady || !diveSynth) return;

    try {
      const now = safeNow();
      diveSynth.triggerAttackRelease(330, 0.12, now);
      diveSynth.triggerAttackRelease(220, 0.22, now + 0.11);
    } catch {
      // Ignore trigger errors
    }
  }

  function playAtcClick() {
    if (disposed) return;
    cueCounts.atcClick += 1;
    lastCue = 'atcClick';

    if (!graphReady) return;

    try {
      if (atcNoise && atcNoise.state !== 'started') {
        atcNoise.start();
      }
      const now = safeNow();
      atcNoiseGain?.gain?.setValueAtTime?.(0.24, now);
      atcNoiseGain?.gain?.rampTo?.(0, 0.03, now + 0.004);
      atcBlip?.triggerAttackRelease?.(1850, 0.025, now);
    } catch {
      // Ignore trigger errors
    }
  }

  function getDiagnostics() {
    return {
      initialized,
      contextState: readContextState(),
      muted,
      stallAlarmActive,
      throttleActive,
      lastCue,
      cueCounts: { ...cueCounts },
    };
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    stopStallAlarm();
    throttleActive = false;
    lastTelemetry = null;
    initialized = false;
    disposeNodes();
  }

  return {
    unlock,
    setMuted,
    toggleMute,
    updateFlightState,
    playClimbChime,
    playDiveWarning,
    playAtcClick,
    getDiagnostics,
    dispose,
  };
}
