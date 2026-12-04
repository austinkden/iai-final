export async function installAudioProbe(page) {
  await page.addInitScript(() => {
    if (window.__soarAudioProbe) return;

    const NativeAudioContext = window.AudioContext || window.webkitAudioContext;
    if (!NativeAudioContext) {
      window.__soarAudioProbe = {
        supported: false,
        getState: () => ({ contextCount: 0, states: [], resumeCalls: 0, runningCount: 0 }),
        getActivity: () => ({ oscillatorStarts: [], bufferSourceStarts: [] }),
        resetActivity: () => {},
        readInstantSignal: () => ({ peak: 0, rms: 0, isAudible: false, sampleCount: 0 }),
        sampleSignal: async () => ({ peak: 0, rms: 0, isAudible: false, sampleCount: 0 }),
      };
      return;
    }

    const contexts = [];
    const contextAnalysers = new WeakMap();
    const oscillatorStarts = [];
    const bufferSourceStarts = [];
    let resumeCalls = 0;

    const AudioContextProxy = new Proxy(NativeAudioContext, {
      construct(target, args) {
        const ctx = Reflect.construct(target, args, NativeAudioContext);
        contexts.push(ctx);
        ctx.addEventListener('statechange', () => {});
        return ctx;
      },
    });

    const hadOwnAudioContext = Object.prototype.hasOwnProperty.call(window, 'AudioContext');
    const hadOwnWebkitAudioContext = Object.prototype.hasOwnProperty.call(
      window,
      'webkitAudioContext'
    );

    if (hadOwnAudioContext || window.AudioContext) {
      Object.defineProperty(window, 'AudioContext', {
        value: AudioContextProxy,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    }
    if (hadOwnWebkitAudioContext || (!hadOwnAudioContext && window.webkitAudioContext)) {
      Object.defineProperty(window, 'webkitAudioContext', {
        value: AudioContextProxy,
        configurable: true,
        writable: true,
        enumerable: true,
      });
    }

    const origResume = NativeAudioContext.prototype.resume;
    NativeAudioContext.prototype.resume = function patchedResume(...args) {
      resumeCalls += 1;
      return origResume.apply(this, args);
    };

    const BaseCtx = typeof BaseAudioContext !== 'undefined' ? BaseAudioContext : null;
    if (BaseCtx && BaseCtx.prototype.resume && BaseCtx.prototype.resume !== NativeAudioContext.prototype.resume) {
      const origBaseResume = BaseCtx.prototype.resume;
      BaseCtx.prototype.resume = function patchedBaseResume(...args) {
        resumeCalls += 1;
        return origBaseResume.apply(this, args);
      };
    }

    const origConnect = AudioNode.prototype.connect;
    AudioNode.prototype.connect = function patchedConnect(...args) {
      const ret = origConnect.apply(this, args);
      try {
        const dest = args[0];
        const ctx = this?.context;
        const isOffline =
          typeof OfflineAudioContext !== 'undefined' && ctx instanceof OfflineAudioContext;
        if (ctx && !isOffline && dest === ctx.destination && !(this instanceof AnalyserNode)) {
          let analyser = contextAnalysers.get(ctx);
          if (!analyser) {
            analyser = ctx.createAnalyser();
            analyser.fftSize = 2048;
            analyser.smoothingTimeConstant = 0;
            contextAnalysers.set(ctx, analyser);
          }
          const outputIndex = typeof args[1] === 'number' ? args[1] : 0;
          origConnect.call(this, analyser, outputIndex, 0);
        }
      } catch {
        // Passive probe must never break app audio graph
      }
      return ret;
    };

    const origOscStart = OscillatorNode.prototype.start;
    OscillatorNode.prototype.start = function patchedOscStart(...args) {
      oscillatorStarts.push({
        kind: 'oscillator',
        type: this.type,
        frequencyHz: this.frequency ? this.frequency.value : null,
        startedAtCtxTime: this.context ? this.context.currentTime : 0,
        ts: Date.now(),
      });
      return origOscStart.apply(this, args);
    };

    const origBufferStart = AudioBufferSourceNode.prototype.start;
    AudioBufferSourceNode.prototype.start = function patchedBufferStart(...args) {
      bufferSourceStarts.push({
        kind: 'buffer',
        bufferLength: this.buffer ? this.buffer.length : 0,
        durationSec: this.buffer ? this.buffer.duration : 0,
        startedAtCtxTime: this.context ? this.context.currentTime : 0,
        ts: Date.now(),
      });
      return origBufferStart.apply(this, args);
    };

    function readInstantSignal() {
      let peak = 0;
      let sumSquares = 0;
      let sampleCount = 0;
      for (const ctx of contexts) {
        const analyser = contextAnalysers.get(ctx);
        if (!analyser) continue;
        const buf = new Float32Array(analyser.fftSize);
        analyser.getFloatTimeDomainData(buf);
        for (let i = 0; i < buf.length; i += 1) {
          const val = buf[i];
          const abs = Math.abs(val);
          if (abs > peak) peak = abs;
          sumSquares += val * val;
        }
        sampleCount += buf.length;
      }
      const rms = sampleCount > 0 ? Math.sqrt(sumSquares / sampleCount) : 0;
      return {
        peak,
        rms,
        isAudible: peak > 1e-4,
        sampleCount,
      };
    }

    window.__soarAudioProbe = {
      supported: true,
      getState() {
        return {
          contextCount: contexts.length,
          states: contexts.map((c) => c.state),
          resumeCalls,
          runningCount: contexts.filter((c) => c.state === 'running').length,
        };
      },
      getActivity() {
        return {
          oscillatorStarts: [...oscillatorStarts],
          bufferSourceStarts: [...bufferSourceStarts],
        };
      },
      resetActivity() {
        oscillatorStarts.length = 0;
        bufferSourceStarts.length = 0;
      },
      readInstantSignal,
      async sampleSignal(durationMs = 200) {
        let maxPeak = 0;
        let maxRms = 0;
        let frames = 0;
        const maxFrames = Math.max(2, Math.ceil(durationMs / 16));
        const channel = typeof MessageChannel !== 'undefined' ? new MessageChannel() : null;

        const nextTick = () =>
          new Promise((resolve) => {
            if (channel) {
              channel.port1.onmessage = () => resolve();
              channel.port2.postMessage(null);
            } else {
              requestAnimationFrame(() => resolve());
            }
          });

        for (let i = 0; i < maxFrames; i += 1) {
          const snap = readInstantSignal();
          if (snap.peak > maxPeak) maxPeak = snap.peak;
          if (snap.rms > maxRms) maxRms = snap.rms;
          frames += 1;
          await nextTick();
        }
        if (channel) {
          channel.port1.close();
          channel.port2.close();
        }
        return {
          peak: maxPeak,
          rms: maxRms,
          isAudible: maxPeak > 1e-4,
          frames,
        };
      },
    };
  });
}

export async function getAudioState(page) {
  return page.evaluate(() => {
    if (!window.__soarAudioProbe) {
      throw new Error('Audio probe is not installed; call installAudioProbe(page) before page.goto()');
    }
    return window.__soarAudioProbe.getState();
  });
}

export async function getAudioActivity(page) {
  return page.evaluate(() => {
    if (!window.__soarAudioProbe) {
      throw new Error('Audio probe is not installed; call installAudioProbe(page) before page.goto()');
    }
    return window.__soarAudioProbe.getActivity();
  });
}

export async function resetAudioActivity(page) {
  return page.evaluate(() => {
    if (!window.__soarAudioProbe) {
      throw new Error('Audio probe is not installed; call installAudioProbe(page) before page.goto()');
    }
    window.__soarAudioProbe.resetActivity();
  });
}

// Polls readInstantSignal() using Node timers so it remains 100% immune to page.clock.pauseAt() rAF freezes.
export async function sampleAudioSignal(page, durationMs = 250) {
  const deadline = Date.now() + durationMs;
  let maxPeak = 0;
  let maxRms = 0;
  let samples = 0;

  do {
    const snap = await page.evaluate(() => {
      if (!window.__soarAudioProbe) {
        throw new Error('Audio probe is not installed; call installAudioProbe(page) before page.goto()');
      }
      return window.__soarAudioProbe.readInstantSignal();
    });
    if (snap.peak > maxPeak) maxPeak = snap.peak;
    if (snap.rms > maxRms) maxRms = snap.rms;
    samples += 1;

    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(16, remaining)));
  } while (Date.now() < deadline);

  return {
    peak: maxPeak,
    rms: maxRms,
    isAudible: maxPeak > 1e-4,
    samples,
  };
}
