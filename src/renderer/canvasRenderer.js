/**
 * DPR-aware Canvas 2D parallax horizon & aircraft banking renderer for Soar.
 * Supports light/dark modes with #8859ff Soar Violet accents.
 */

const SOAR_VIOLET = '#8859ff';

const SKY_PALETTES = {
  light: {
    low: ['#5a7be8', '#a8c5ff', '#ffd4a3'],
    mid: ['#4a38c9', '#7b61ff', '#d8ccff'],
    high: ['#170d3b', '#4c2ec4', '#8859ff'],
  },
  dark: {
    low: ['#130f26', '#2a1d54', '#6b448a'],
    mid: ['#0c081c', '#241459', '#5b37b8'],
    high: ['#04020a', '#150b38', '#3d1f8a'],
  },
};

const MOUNTAIN_COLORS = {
  light: ['#9d8ae6', '#6a4fc7', '#362375'],
  dark: ['#2c1d5c', '#1c123d', '#0d0821'],
};

function clamp(v, min, max) {
  return Math.min(max, Math.max(min, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const n = parseInt(clean, 16);
  return {
    r: (n >> 16) & 255,
    g: (n >> 8) & 255,
    b: n & 255,
  };
}

function lerpHex(hexA, hexB, t) {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  const r = Math.round(lerp(a.r, b.r, t));
  const g = Math.round(lerp(a.g, b.g, t));
  const bl = Math.round(lerp(a.b, b.b, t));
  return `#${((1 << 24) + (r << 16) + (g << 8) + bl).toString(16).slice(1)}`;
}

function createPrng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function buildStaticSceneAssets() {
  const rand = createPrng(0x50a2f1);

  const stars = Array.from({ length: 48 }, (_, i) => ({
    xNorm: rand(),
    yNorm: 0.04 + rand() * 0.54,
    radius: 0.8 + rand() * 1.6,
    phase: (i * 1.6180339) % (Math.PI * 2),
  }));

  const clouds = Array.from({ length: 12 }, (_, i) => {
    const layer = i % 3;
    return {
      layer,
      xNorm: (i / 12 + rand() * 0.06) % 1,
      yBase: 0.14 + layer * 0.1 + rand() * 0.08,
      width: 90 + (2 - layer) * 35 + rand() * 45,
      height: 22 + (2 - layer) * 8 + rand() * 10,
      alpha: 0.24 + layer * 0.14,
    };
  });

  const speedLines = Array.from({ length: 14 }, (_, i) => ({
    xNorm: rand(),
    yNorm: 0.08 + rand() * 0.72,
    lenNorm: 0.06 + rand() * 0.1,
    phase: i * 0.45,
  }));

  return { stars, clouds, speedLines };
}

function sampleSkyColors(themeMode, altNorm) {
  const palette = themeMode === 'dark' ? SKY_PALETTES.dark : SKY_PALETTES.light;
  const clamped = clamp(altNorm, 0, 1);

  if (clamped <= 0.5) {
    const t = clamped * 2;
    return [
      lerpHex(palette.low[0], palette.mid[0], t),
      lerpHex(palette.low[1], palette.mid[1], t),
      lerpHex(palette.low[2], palette.mid[2], t),
    ];
  }
  const t = (clamped - 0.5) * 2;
  return [
    lerpHex(palette.mid[0], palette.high[0], t),
    lerpHex(palette.mid[1], palette.high[1], t),
    lerpHex(palette.mid[2], palette.high[2], t),
  ];
}

function getTargetPitchRad(telemetry) {
  if (telemetry?.status === 'crashed') return 0.66;
  if (telemetry?.pitchState === 'climb') return -0.38;
  if (telemetry?.pitchState === 'dive') return 0.44;
  return 0;
}

function getTargetBank(telemetry) {
  if (telemetry?.status === 'crashed') return 0.55;
  if (telemetry?.pitchState === 'climb') return -0.35;
  if (telemetry?.pitchState === 'dive') return 0.4;
  return 0;
}

/**
 * Create a Canvas 2D parallax horizon & aircraft renderer bound to `canvas`.
 * @param {HTMLCanvasElement} canvas
 */
export function createCanvasRenderer(canvas) {
  if (!canvas) {
    throw new TypeError('createCanvasRenderer requires a canvas element');
  }

  const ctx =
    typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const assets = buildStaticSceneAssets();

  let width = 0;
  let height = 0;
  let dpr = 1;
  let destroyed = false;
  let hasRendered = false;

  let scrollOffset = 0;
  let elapsedSec = 0;
  let smoothedAltPct = 65;
  let currentPitchRad = 0;
  let currentBank = 0;
  let buffetTime = 0;
  let crashProgress = 0;

  let resizeObserver = null;
  let usingWindowResize = false;

  function resize() {
    if (destroyed) return;

    const rect =
      typeof canvas.getBoundingClientRect === 'function'
        ? canvas.getBoundingClientRect()
        : null;
    const rawW =
      rect && Number.isFinite(rect.width) ? rect.width : canvas.clientWidth;
    const rawH =
      rect && Number.isFinite(rect.height) ? rect.height : canvas.clientHeight;
    const cssW = Number.isFinite(rawW) ? rawW : 0;
    const cssH = Number.isFinite(rawH) ? rawH : 0;

    const rawDpr =
      typeof window !== 'undefined' && Number(window.devicePixelRatio);
    const nextDpr = Math.min(
      Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1,
      2
    );

    if (cssW <= 0 || cssH <= 0) {
      width = 0;
      height = 0;
      dpr = nextDpr;
      return;
    }

    width = cssW;
    height = cssH;
    dpr = nextDpr;

    const backingW = Math.max(1, Math.round(cssW * dpr));
    const backingH = Math.max(1, Math.round(cssH * dpr));

    if (canvas.width !== backingW) {
      canvas.width = backingW;
    }
    if (canvas.height !== backingH) {
      canvas.height = backingH;
    }
  }

  if (typeof globalThis.ResizeObserver === 'function') {
    resizeObserver = new globalThis.ResizeObserver(() => resize());
    resizeObserver.observe(canvas);
  } else if (
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function'
  ) {
    window.addEventListener('resize', resize);
    usingWindowResize = true;
  }

  resize();

  function drawSky(themeMode, altNorm) {
    const [topColor, midColor, horizonColor] = sampleSkyColors(
      themeMode,
      altNorm
    );
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    grad.addColorStop(0, topColor);
    grad.addColorStop(0.55, midColor);
    grad.addColorStop(1, horizonColor);

    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Subtle Soar Violet horizon halo
    const halo = ctx.createRadialGradient(
      width * 0.5,
      height * 0.76,
      width * 0.05,
      width * 0.5,
      height * 0.76,
      width * 0.65
    );
    halo.addColorStop(0, SOAR_VIOLET);
    halo.addColorStop(
      1,
      themeMode === 'dark'
        ? 'rgba(136, 89, 255, 0)'
        : 'rgba(136, 89, 255, 0.04)'
    );

    ctx.save();
    ctx.globalAlpha = themeMode === 'dark' ? 0.24 : 0.16;
    ctx.fillStyle = halo;
    ctx.fillRect(0, 0, width, height);
    ctx.restore();
  }

  function drawStarsAndSpeedLines(themeMode, altNorm, telemetry) {
    const starVisibility =
      themeMode === 'dark'
        ? 0.35 + altNorm * 0.6
        : altNorm > 0.55
          ? ((altNorm - 0.55) / 0.45) * 0.85
          : 0;

    if (starVisibility > 0.01) {
      ctx.save();
      for (const star of assets.stars) {
        const twinkle =
          0.65 + 0.35 * Math.sin(elapsedSec * 2.2 + star.phase);
        ctx.globalAlpha = clamp(starVisibility * twinkle, 0, 0.95);
        ctx.fillStyle = themeMode === 'dark' ? '#f4efff' : '#ffffff';
        ctx.beginPath();
        ctx.arc(
          star.xNorm * width,
          star.yNorm * height,
          star.radius,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
    }

    const airspeed = Number.isFinite(telemetry?.airspeedKts)
      ? Math.max(0, telemetry.airspeedKts)
      : 240;
    const showSpeedLines =
      altNorm > 0.6 || telemetry?.pitchState === 'climb' || airspeed > 260;

    if (showSpeedLines && telemetry?.status !== 'crashed') {
      ctx.save();
      ctx.lineWidth = 1.5;
      for (let i = 0; i < assets.speedLines.length; i++) {
        const line = assets.speedLines[i];
        const span = width + line.lenNorm * width;
        const xStart =
          width -
          (((line.xNorm * width + scrollOffset * 2.8) % span) + span) % span;
        const yPos = line.yNorm * height;
        const len = line.lenNorm * width;

        ctx.globalAlpha = themeMode === 'dark' ? 0.28 : 0.22;
        ctx.strokeStyle = i % 2 === 0 ? SOAR_VIOLET : '#e2d6ff';
        ctx.beginPath();
        ctx.moveTo(xStart, yPos);
        ctx.lineTo(xStart + len, yPos);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawClouds(themeMode, altNorm) {
    const layerSpeeds = [0.25, 0.55, 1.0];
    const cloudColor = themeMode === 'dark' ? '#3d2d73' : '#ffffff';

    for (const cloud of assets.clouds) {
      const speed = layerSpeeds[cloud.layer];
      const wrapWidth = width + cloud.width * 2;
      const rawX = cloud.xNorm * wrapWidth - scrollOffset * speed * 60;
      const cx =
        (((rawX % wrapWidth) + wrapWidth) % wrapWidth) - cloud.width;
      const cy =
        cloud.yBase * height + altNorm * height * 0.25;

      ctx.save();
      ctx.globalAlpha =
        themeMode === 'dark' ? cloud.alpha * 0.65 : cloud.alpha * 0.9;
      ctx.fillStyle = cloudColor;

      ctx.beginPath();
      ctx.ellipse(cx, cy, cloud.width * 0.5, cloud.height * 0.5, 0, 0, Math.PI * 2);
      ctx.ellipse(
        cx - cloud.width * 0.26,
        cy + cloud.height * 0.14,
        cloud.width * 0.32,
        cloud.height * 0.4,
        0,
        0,
        Math.PI * 2
      );
      ctx.ellipse(
        cx + cloud.width * 0.28,
        cy + cloud.height * 0.12,
        cloud.width * 0.34,
        cloud.height * 0.42,
        0,
        0,
        Math.PI * 2
      );
      ctx.fill();
      ctx.restore();
    }
  }

  function drawMountains(themeMode, altNorm) {
    const palette =
      themeMode === 'dark' ? MOUNTAIN_COLORS.dark : MOUNTAIN_COLORS.light;
    const altShift = altNorm * height * 0.16;

    const ridges = [
      {
        color: palette[0],
        baseY: height * 0.63 + altShift,
        amp1: height * 0.08,
        amp2: height * 0.035,
        freq1: 0.0045,
        freq2: 0.011,
        speed: 0.12,
        phase: 0.4,
      },
      {
        color: palette[1],
        baseY: height * 0.71 + altShift * 0.9,
        amp1: height * 0.09,
        amp2: height * 0.04,
        freq1: 0.006,
        freq2: 0.014,
        speed: 0.28,
        phase: 1.9,
      },
      {
        color: palette[2],
        baseY: height * 0.8 + altShift * 0.75,
        amp1: height * 0.085,
        amp2: height * 0.045,
        freq1: 0.008,
        freq2: 0.019,
        speed: 0.5,
        phase: 3.4,
      },
    ];

    const step = Math.max(12, Math.round(width / 36));

    for (const ridge of ridges) {
      const worldShift = scrollOffset * ridge.speed * 80;
      ctx.fillStyle = ridge.color;
      ctx.beginPath();
      ctx.moveTo(0, height);

      for (let x = 0; x <= width + step; x += step) {
        const clampedX = Math.min(x, width);
        const wx = clampedX + worldShift;
        const y =
          ridge.baseY -
          Math.abs(
            Math.sin(wx * ridge.freq1 + ridge.phase) * ridge.amp1 +
              0.5 * Math.sin(wx * ridge.freq2 + ridge.phase * 1.7) * ridge.amp2
          );
        ctx.lineTo(clampedX, Math.min(y, height));
      }

      ctx.lineTo(width, height);
      ctx.closePath();
      ctx.fill();
    }
  }

  function drawAircraft(telemetry, themeMode, altNorm) {
    const isStalling = Boolean(telemetry?.isStalling);
    const isCrashed = telemetry?.status === 'crashed';

    const buffetX = isStalling
      ? Math.sin(buffetTime * 47) * 3 + Math.cos(buffetTime * 73) * 1.5
      : 0;
    const buffetY = isStalling ? Math.cos(buffetTime * 53) * 3.5 : 0;
    const buffetRot = isStalling ? Math.sin(buffetTime * 61) * 0.05 : 0;

    const planeX = width * 0.48 + buffetX;
    const planeY =
      height * (0.48 - (altNorm - 0.5) * 0.08 + crashProgress * 0.22) +
      buffetY;

    const scale = clamp(Math.min(width, height) / 480, 0.72, 1.35);

    ctx.save();
    ctx.translate(planeX, planeY);
    ctx.rotate(currentPitchRad + buffetRot);
    ctx.scale(scale, scale);

    // Crash trailing smoke
    if (isCrashed) {
      for (let i = 0; i < 4; i++) {
        ctx.save();
        ctx.globalAlpha = Math.max(0.15, 0.55 - i * 0.1);
        ctx.fillStyle = themeMode === 'dark' ? '#4a4458' : '#5e586e';
        ctx.beginPath();
        ctx.arc(-44 - i * 16, -4 - i * 6, 7 + i * 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
    } else {
      // Engine thrust exhaust glow
      const thrustScale =
        telemetry?.pitchState === 'climb'
          ? 1.6
          : telemetry?.pitchState === 'dive'
            ? 0.55
            : 1.0;
      const plumeLen = 44 * thrustScale;

      const exhaustGrad = ctx.createLinearGradient(-34, 0, -34 - plumeLen, 0);
      exhaustGrad.addColorStop(0, '#ffffff');
      exhaustGrad.addColorStop(0.35, '#cbb6ff');
      exhaustGrad.addColorStop(0.75, SOAR_VIOLET);
      exhaustGrad.addColorStop(1, 'rgba(136, 89, 255, 0)');

      ctx.fillStyle = exhaustGrad;
      ctx.beginPath();
      ctx.moveTo(-34, -5);
      ctx.lineTo(-34 - plumeLen, 0);
      ctx.lineTo(-34, 5);
      ctx.closePath();
      ctx.fill();
    }

    // Far wing (perspective compressed/shifted by currentBank)
    const farWingSpan = 16 - currentBank * 10;
    ctx.fillStyle = themeMode === 'dark' ? '#7b61ff' : '#6b48e8';
    ctx.beginPath();
    ctx.moveTo(-4, -3);
    ctx.lineTo(-18, -farWingSpan);
    ctx.lineTo(-26, -farWingSpan);
    ctx.lineTo(-16, -3);
    ctx.closePath();
    ctx.fill();

    // Vertical tail fin
    ctx.fillStyle = SOAR_VIOLET;
    ctx.beginPath();
    ctx.moveTo(-22, -4);
    ctx.lineTo(-36, -21);
    ctx.lineTo(-42, -21);
    ctx.lineTo(-34, -4);
    ctx.closePath();
    ctx.fill();

    // Sleek jet fuselage
    ctx.fillStyle = themeMode === 'dark' ? '#ede7ff' : '#ffffff';
    ctx.beginPath();
    ctx.moveTo(46, 2);
    ctx.quadraticCurveTo(32, -8, 12, -8);
    ctx.lineTo(-34, -6);
    ctx.lineTo(-38, 0);
    ctx.lineTo(-34, 6);
    ctx.lineTo(18, 7);
    ctx.quadraticCurveTo(36, 6, 46, 2);
    ctx.closePath();
    ctx.fill();

    // Soar Violet livery accent stripe
    ctx.fillStyle = SOAR_VIOLET;
    ctx.beginPath();
    ctx.moveTo(28, 1);
    ctx.lineTo(-32, -1);
    ctx.lineTo(-34, 3);
    ctx.lineTo(24, 3);
    ctx.closePath();
    ctx.fill();

    // Cockpit canopy
    ctx.fillStyle = themeMode === 'dark' ? '#2c1d5c' : '#3a2778';
    ctx.beginPath();
    ctx.moveTo(28, -3);
    ctx.quadraticCurveTo(18, -11, 5, -7);
    ctx.lineTo(8, -2);
    ctx.closePath();
    ctx.fill();

    // Near wing (perspective expanded/shifted by currentBank)
    const nearWingSpan = 22 + currentBank * 12;
    ctx.fillStyle = themeMode === 'dark' ? '#c8b8ff' : '#e6deff';
    ctx.beginPath();
    ctx.moveTo(4, 2);
    ctx.lineTo(-14, nearWingSpan);
    ctx.lineTo(-24, nearWingSpan);
    ctx.lineTo(-12, 2);
    ctx.closePath();
    ctx.fill();

    // Stall warning wingtip strobe
    if (isStalling) {
      const pulse = 0.5 + 0.5 * Math.sin(buffetTime * 18);
      ctx.save();
      ctx.globalAlpha = 0.4 + pulse * 0.6;
      ctx.fillStyle = '#ff5449';
      ctx.beginPath();
      ctx.arc(-19, nearWingSpan, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  function render(telemetry, themeMode = 'light', dtSeconds = 0) {
    if (destroyed || !ctx) return;

    if (width <= 0 || height <= 0) {
      resize();
      if (width <= 0 || height <= 0) {
        return;
      }
    }

    const mode = themeMode === 'dark' ? 'dark' : 'light';
    const safeDt =
      Number.isFinite(dtSeconds) && dtSeconds > 0
        ? Math.min(dtSeconds, 0.25)
        : 0;

    const safeAltPct = Number.isFinite(telemetry?.altitudePct)
      ? telemetry.altitudePct
      : 65;
    const targetAltPct = clamp(safeAltPct, 0, 100);
    const targetPitchRad = getTargetPitchRad(telemetry);
    const targetBank = getTargetBank(telemetry);

    if (!hasRendered) {
      smoothedAltPct = targetAltPct;
      currentPitchRad = targetPitchRad;
      currentBank = targetBank;
    } else if (safeDt > 0) {
      const alpha = 1 - Math.exp(-12 * safeDt);
      smoothedAltPct = Number.isFinite(smoothedAltPct)
        ? lerp(smoothedAltPct, targetAltPct, alpha)
        : targetAltPct;
      currentPitchRad = Number.isFinite(currentPitchRad)
        ? lerp(currentPitchRad, targetPitchRad, alpha)
        : targetPitchRad;
      currentBank = Number.isFinite(currentBank)
        ? lerp(currentBank, targetBank, alpha)
        : targetBank;
    }
    if (!Number.isFinite(smoothedAltPct)) smoothedAltPct = targetAltPct;
    if (!Number.isFinite(currentPitchRad)) currentPitchRad = targetPitchRad;
    if (!Number.isFinite(currentBank)) currentBank = targetBank;

    elapsedSec = Number.isFinite(elapsedSec) ? elapsedSec + safeDt : safeDt;

    const safeAirspeedKts = Number.isFinite(telemetry?.airspeedKts)
      ? Math.max(0, telemetry.airspeedKts)
      : 240;
    const speedFactor =
      telemetry?.status === 'crashed'
        ? 0
        : telemetry?.status === 'idle'
          ? 0.25
          : safeAirspeedKts / 240;
    const nextScrollOffset =
      (Number.isFinite(scrollOffset) ? scrollOffset : 0) + speedFactor * safeDt;
    scrollOffset = Number.isFinite(nextScrollOffset)
      ? nextScrollOffset % 1_000_000
      : 0;

    if (telemetry?.isStalling) {
      buffetTime += safeDt;
    }
    if (telemetry?.status === 'crashed') {
      crashProgress = Math.min(1, crashProgress + safeDt * 0.8);
    } else {
      crashProgress = 0;
    }

    const altNorm = clamp(smoothedAltPct / 100, 0, 1);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawSky(mode, altNorm);
    drawStarsAndSpeedLines(mode, altNorm, telemetry);
    drawClouds(mode, altNorm);
    drawMountains(mode, altNorm);
    drawAircraft(telemetry, mode, altNorm);

    hasRendered = true;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    if (
      usingWindowResize &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('resize', resize);
      usingWindowResize = false;
    }
  }

  return {
    resize,
    render,
    destroy,
  };
}
