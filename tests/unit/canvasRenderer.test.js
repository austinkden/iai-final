import { afterEach, describe, expect, it, vi } from 'vitest';
import { createCanvasRenderer } from '../../src/renderer/canvasRenderer.js';

function createMock2DContext() {
  const gradients = [];
  const ctx = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    globalAlpha: 1,
    lineWidth: 1,
    save: vi.fn(),
    restore: vi.fn(),
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    arc: vi.fn(),
    ellipse: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    createLinearGradient: vi.fn(() => {
      const stops = [];
      const g = {
        stops,
        addColorStop: vi.fn((offset, color) => {
          stops.push({ offset, color });
        }),
      };
      gradients.push(g);
      return g;
    }),
    createRadialGradient: vi.fn(() => {
      const stops = [];
      const g = {
        stops,
        addColorStop: vi.fn((offset, color) => {
          stops.push({ offset, color });
        }),
      };
      gradients.push(g);
      return g;
    }),
    __gradients: gradients,
  };
  return ctx;
}

function createMockCanvas({ width = 800, height = 600, ctx = createMock2DContext() } = {}) {
  let rectWidth = width;
  let rectHeight = height;
  return {
    width: 0,
    height: 0,
    clientWidth: width,
    clientHeight: height,
    setRect(w, h) {
      rectWidth = w;
      rectHeight = h;
      this.clientWidth = w;
      this.clientHeight = h;
    },
    getBoundingClientRect: vi.fn(() => ({
      width: rectWidth,
      height: rectHeight,
      top: 0,
      left: 0,
      right: rectWidth,
      bottom: rectHeight,
    })),
    getContext: vi.fn((type) => (type === '2d' ? ctx : null)),
  };
}

function makeTelemetry(overrides = {}) {
  return {
    status: 'flying',
    altitudePct: 65,
    altitudeFt: 19500,
    airspeedKts: 240,
    distanceNm: 1.2,
    questionsAnswered: 2,
    correctCount: 2,
    streak: 2,
    comboMultiplier: 1.5,
    flightTimeSec: 18,
    isStalling: false,
    pitchState: 'level',
    attitudeTimerSec: 0,
    ...overrides,
  };
}

describe('canvasRenderer (F6)', () => {
  const originalResizeObserver = globalThis.ResizeObserver;
  const originalDpr = window.devicePixelRatio;

  afterEach(() => {
    globalThis.ResizeObserver = originalResizeObserver;
    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      writable: true,
      value: originalDpr,
    });
    vi.restoreAllMocks();
  });

  it('throws TypeError if canvas argument is missing', () => {
    expect(() => createCanvasRenderer(null)).toThrow(TypeError);
  });

  it('integrates ResizeObserver, caps DPR at 2, and disconnects on destroy', () => {
    const observe = vi.fn();
    const disconnect = vi.fn();
    let observerCb = null;
    globalThis.ResizeObserver = vi.fn((cb) => {
      observerCb = cb;
      return { observe, disconnect };
    });

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      writable: true,
      value: 3,
    });

    const canvas = createMockCanvas({ width: 500, height: 300 });
    const renderer = createCanvasRenderer(canvas);

    expect(observe).toHaveBeenCalledWith(canvas);
    expect(canvas.width).toBe(1000);
    expect(canvas.height).toBe(600);

    canvas.setRect(390, 450);
    observerCb();
    expect(canvas.width).toBe(780);
    expect(canvas.height).toBe(900);

    Object.defineProperty(window, 'devicePixelRatio', {
      configurable: true,
      writable: true,
      value: 1,
    });
    renderer.resize();
    expect(canvas.width).toBe(390);
    expect(canvas.height).toBe(450);

    renderer.destroy();
    renderer.destroy(); // idempotent
    expect(disconnect).toHaveBeenCalledTimes(1);
  });

  it('falls back to window resize event when ResizeObserver is undefined', () => {
    globalThis.ResizeObserver = undefined;
    const addSpy = vi.spyOn(window, 'addEventListener');
    const removeSpy = vi.spyOn(window, 'removeEventListener');

    const canvas = createMockCanvas({ width: 640, height: 480 });
    const renderer = createCanvasRenderer(canvas);

    expect(addSpy).toHaveBeenCalledWith('resize', expect.any(Function));
    renderer.destroy();
    expect(removeSpy).toHaveBeenCalledWith('resize', expect.any(Function));
  });

  it('handles zero-size canvas and null 2d context safely without drawing or throwing', () => {
    const ctx = createMock2DContext();
    const zeroCanvas = createMockCanvas({ width: 0, height: 0, ctx });
    const zeroRenderer = createCanvasRenderer(zeroCanvas);

    expect(() => zeroRenderer.render(makeTelemetry(), 'light', 0.016)).not.toThrow();
    expect(ctx.fillRect).not.toHaveBeenCalled();
    zeroRenderer.destroy();

    const nullCtxCanvas = createMockCanvas({ width: 800, height: 600, ctx: null });
    const nullRenderer = createCanvasRenderer(nullCtxCanvas);
    expect(() => nullRenderer.render(makeTelemetry(), 'dark', 0.016)).not.toThrow();
    nullRenderer.destroy();
  });

  it('renders distinct sky gradients for light vs dark modes with #8859ff Soar Violet accents', () => {
    const lightCtx = createMock2DContext();
    const lightRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: lightCtx })
    );
    lightRenderer.render(makeTelemetry({ altitudePct: 65 }), 'light', 0.016);

    const darkCtx = createMock2DContext();
    const darkRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: darkCtx })
    );
    darkRenderer.render(makeTelemetry({ altitudePct: 65 }), 'dark', 0.016);

    const lightSkyStops = lightCtx.__gradients[0].stops.map((s) => s.color);
    const darkSkyStops = darkCtx.__gradients[0].stops.map((s) => s.color);
    expect(lightSkyStops).not.toEqual(darkSkyStops);

    const allLightStopColors = lightCtx.__gradients.flatMap((g) =>
      g.stops.map((s) => s.color)
    );
    expect(allLightStopColors).toContain('#8859ff');

    lightRenderer.destroy();
    darkRenderer.destroy();
  });

  it('reacts to altitude across sky stops, high-altitude stars, and mountain vertical offset', () => {
    const lowCtx = createMock2DContext();
    const lowRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: lowCtx })
    );
    lowRenderer.render(makeTelemetry({ altitudePct: 15 }), 'light', 0.016);

    const highCtx = createMock2DContext();
    const highRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: highCtx })
    );
    highRenderer.render(makeTelemetry({ altitudePct: 95 }), 'light', 0.016);

    // Distinct sky gradient stops
    expect(lowCtx.__gradients[0].stops).not.toEqual(highCtx.__gradients[0].stops);

    // High altitude in light mode draws 48 stars via ctx.arc, low altitude draws 0
    expect(highCtx.arc.mock.calls.length).toBeGreaterThan(lowCtx.arc.mock.calls.length);

    // Mountain ridge lineTo Y values shift downward at higher altitude
    const lowMountainYs = lowCtx.lineTo.mock.calls
      .map((c) => c[1])
      .filter((y) => y > 300 && y < 600);
    const highMountainYs = highCtx.lineTo.mock.calls
      .map((c) => c[1])
      .filter((y) => y > 300 && y < 600);
    const avgLowY =
      lowMountainYs.reduce((a, b) => a + b, 0) / lowMountainYs.length;
    const avgHighY =
      highMountainYs.reduce((a, b) => a + b, 0) / highMountainYs.length;
    expect(avgHighY).toBeGreaterThan(avgLowY);

    lowRenderer.destroy();
    highRenderer.destroy();
  });

  it('advances parallax cloud and mountain coordinates across consecutive frames', () => {
    const ctx = createMock2DContext();
    const renderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx })
    );

    renderer.render(makeTelemetry(), 'light', 0.5);
    const frame1CloudXs = ctx.ellipse.mock.calls.map((c) => c[0]);

    ctx.ellipse.mockClear();
    renderer.render(makeTelemetry(), 'light', 0.5);
    const frame2CloudXs = ctx.ellipse.mock.calls.map((c) => c[0]);

    expect(frame1CloudXs.length).toBeGreaterThan(0);
    expect(frame2CloudXs).not.toEqual(frame1CloudXs);
    renderer.destroy();
  });

  it('rotates aircraft nose-up on climb (< 0) and nose-down on dive (> 0)', () => {
    const climbCtx = createMock2DContext();
    const climbRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: climbCtx })
    );
    climbRenderer.render(makeTelemetry({ pitchState: 'climb', airspeedKts: 300 }), 'light', 0.016);
    expect(climbCtx.rotate).toHaveBeenCalled();
    expect(climbCtx.rotate.mock.calls[0][0]).toBeLessThan(0);

    const diveCtx = createMock2DContext();
    const diveRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: diveCtx })
    );
    diveRenderer.render(makeTelemetry({ pitchState: 'dive', airspeedKts: 190 }), 'light', 0.016);
    expect(diveCtx.rotate).toHaveBeenCalled();
    expect(diveCtx.rotate.mock.calls[0][0]).toBeGreaterThan(0);

    climbRenderer.destroy();
    diveRenderer.destroy();
  });

  it('applies stall buffet jitter when stalling and stays steady during level cruise', () => {
    const stallCtx = createMock2DContext();
    const stallRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: stallCtx })
    );
    const stallingTel = makeTelemetry({
      altitudePct: 18,
      isStalling: true,
      airspeedKts: 190,
    });

    stallRenderer.render(stallingTel, 'light', 0.05);
    const t1 = stallCtx.translate.mock.calls.at(-1);
    const r1 = stallCtx.rotate.mock.calls.at(-1);

    stallRenderer.render(stallingTel, 'light', 0.05);
    const t2 = stallCtx.translate.mock.calls.at(-1);
    const r2 = stallCtx.rotate.mock.calls.at(-1);

    expect(t2).not.toEqual(t1);
    expect(r2).not.toEqual(r1);
    stallRenderer.destroy();

    const cruiseCtx = createMock2DContext();
    const cruiseRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: cruiseCtx })
    );
    const cruiseTel = makeTelemetry({ altitudePct: 65, isStalling: false });

    cruiseRenderer.render(cruiseTel, 'light', 0.05);
    const ct1 = cruiseCtx.translate.mock.calls.at(-1);
    cruiseRenderer.render(cruiseTel, 'light', 0.05);
    const ct2 = cruiseCtx.translate.mock.calls.at(-1);
    expect(ct2).toEqual(ct1);
    cruiseRenderer.destroy();
  });

  it('renders crash descent and smoke without errors and halts after destroy', () => {
    const ctx = createMock2DContext();
    const renderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx })
    );
    const crashTel = makeTelemetry({
      status: 'crashed',
      altitudePct: 0,
      airspeedKts: 0,
      pitchState: 'dive',
    });

    renderer.render(crashTel, 'dark', 0.1);
    expect(ctx.rotate.mock.calls[0][0]).toBeGreaterThan(0.5);

    renderer.destroy();
    ctx.fillRect.mockClear();
    renderer.render(crashTel, 'dark', 0.1);
    expect(ctx.fillRect).not.toHaveBeenCalled();
  });

  it('guards against NaN/Infinity/non-finite telemetry and recovers cleanly on subsequent valid frames', () => {
    const ctx = createMock2DContext();
    const renderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx })
    );

    const numericMethods = [
      'setTransform',
      'clearRect',
      'fillRect',
      'moveTo',
      'lineTo',
      'bezierCurveTo',
      'quadraticCurveTo',
      'arc',
      'ellipse',
      'translate',
      'rotate',
      'scale',
      'createLinearGradient',
      'createRadialGradient',
    ];

    function collectNonFiniteCalls() {
      const bad = [];
      for (const name of numericMethods) {
        for (const callArgs of ctx[name].mock.calls) {
          for (const arg of callArgs) {
            if (typeof arg === 'number' && !Number.isFinite(arg)) {
              bad.push(`${name}(${callArgs.join(', ')})`);
            }
          }
        }
      }
      for (const grad of ctx.__gradients) {
        for (const stop of grad.stops) {
          if (typeof stop.offset !== 'number' || !Number.isFinite(stop.offset)) {
            bad.push(`addColorStop(${stop.offset}, ${stop.color})`);
          }
          if (typeof stop.color !== 'string' || stop.color.includes('NaN')) {
            bad.push(`addColorStopColor(${stop.color})`);
          }
        }
      }
      return bad;
    }

    function clearMethodCalls() {
      for (const name of numericMethods) {
        ctx[name].mockClear();
      }
      ctx.__gradients.length = 0;
    }

    // 1. Initial valid baseline frame
    renderer.render(makeTelemetry({ altitudePct: 65, airspeedKts: 240 }), 'light', 0.016);
    expect(collectNonFiniteCalls()).toEqual([]);

    // 2. Poison attempt with NaN altitudePct & airspeedKts
    clearMethodCalls();
    renderer.render(
      makeTelemetry({ altitudePct: NaN, airspeedKts: NaN, pitchState: 'climb', isStalling: true }),
      'light',
      0.016
    );
    expect(ctx.fillRect).toHaveBeenCalled();
    expect(collectNonFiniteCalls()).toEqual([]);

    // 3. Poison attempt with Infinity / -Infinity & dtSeconds NaN/Infinity
    clearMethodCalls();
    renderer.render(
      makeTelemetry({ altitudePct: Infinity, airspeedKts: Infinity, pitchState: 'dive' }),
      'dark',
      Infinity
    );
    expect(collectNonFiniteCalls()).toEqual([]);

    clearMethodCalls();
    renderer.render(
      makeTelemetry({ altitudePct: -Infinity, airspeedKts: -Infinity }),
      'light',
      NaN
    );
    expect(collectNonFiniteCalls()).toEqual([]);

    // 4. Null telemetry frame
    clearMethodCalls();
    renderer.render(null, 'light', 0.016);
    expect(collectNonFiniteCalls()).toEqual([]);

    // 5. Recovery across consecutive valid frames: zero NaN leaks and parallax advances cleanly
    clearMethodCalls();
    renderer.render(makeTelemetry({ altitudePct: 65, airspeedKts: 240 }), 'light', 0.5);
    expect(collectNonFiniteCalls()).toEqual([]);
    const recoveryCloudXs1 = ctx.ellipse.mock.calls.map((c) => c[0]);
    expect(recoveryCloudXs1.length).toBeGreaterThan(0);

    clearMethodCalls();
    renderer.render(makeTelemetry({ altitudePct: 80, airspeedKts: 300, pitchState: 'climb' }), 'light', 0.5);
    expect(collectNonFiniteCalls()).toEqual([]);
    const recoveryCloudXs2 = ctx.ellipse.mock.calls.map((c) => c[0]);
    expect(recoveryCloudXs2).not.toEqual(recoveryCloudXs1);

    // 6. Fresh renderer whose VERY FIRST frame has NaN/Infinity telemetry also recovers
    const firstFrameCtx = createMock2DContext();
    const firstFrameRenderer = createCanvasRenderer(
      createMockCanvas({ width: 800, height: 600, ctx: firstFrameCtx })
    );
    firstFrameRenderer.render({ status: 'flying', altitudePct: NaN, airspeedKts: Infinity }, 'dark', 0.016);
    firstFrameRenderer.render(makeTelemetry({ altitudePct: 50, airspeedKts: 240 }), 'dark', 0.016);
    for (const name of numericMethods) {
      for (const callArgs of firstFrameCtx[name].mock.calls) {
        for (const arg of callArgs) {
          if (typeof arg === 'number') {
            expect(Number.isFinite(arg)).toBe(true);
          }
        }
      }
    }
    firstFrameRenderer.destroy();
    renderer.destroy();
  });
});
