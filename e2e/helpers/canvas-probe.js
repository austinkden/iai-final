export const DEFAULT_CANVAS_SELECTOR = '[data-testid="flight-canvas"]';

export async function verifyCanvasDpr(
  page,
  selector = DEFAULT_CANVAS_SELECTOR,
  { maxDpr = 2, tolerancePx = 2 } = {}
) {
  const result = await page.evaluate(
    ({ sel, capDpr }) => {
      const canvas = document.querySelector(sel) || document.querySelector('canvas');
      if (!canvas) {
        return { found: false };
      }
      const rect = canvas.getBoundingClientRect();
      const rawDpr = window.devicePixelRatio || 1;
      const expectedDpr = Math.min(rawDpr > 0 ? rawDpr : 1, capDpr);
      return {
        found: true,
        cssWidth: rect.width,
        cssHeight: rect.height,
        backingWidth: canvas.width,
        backingHeight: canvas.height,
        rawDpr,
        expectedDpr,
        expectedWidth: Math.round(rect.width * expectedDpr),
        expectedHeight: Math.round(rect.height * expectedDpr),
      };
    },
    { sel: selector, capDpr: maxDpr }
  );

  if (!result.found) {
    throw new Error(`Canvas element not found for selector "${selector}"`);
  }

  const widthDiff = Math.abs(result.backingWidth - result.expectedWidth);
  const heightDiff = Math.abs(result.backingHeight - result.expectedHeight);
  const valid =
    result.cssWidth > 0 &&
    result.cssHeight > 0 &&
    widthDiff <= tolerancePx &&
    heightDiff <= tolerancePx;

  return {
    ...result,
    widthDiff,
    heightDiff,
    valid,
  };
}

export async function sampleCanvasBands(
  page,
  selector = DEFAULT_CANVAS_SELECTOR,
  { gridCols = 32, gridRows = 24 } = {}
) {
  const sample = await page.evaluate(
    async ({ sel, cols, rows }) => {
      const liveCanvas = document.querySelector(sel) || document.querySelector('canvas');
      if (!liveCanvas) {
        return { found: false };
      }
      const w = liveCanvas.width;
      const h = liveCanvas.height;
      if (w <= 0 || h <= 0) {
        return { found: true, empty: true, width: w, height: h };
      }

      const offscreen = document.createElement('canvas');
      offscreen.width = w;
      offscreen.height = h;
      const offCtx = offscreen.getContext('2d', { willReadFrequently: true });

      let drewDirect = false;
      try {
        offCtx.drawImage(liveCanvas, 0, 0);
        drewDirect = true;
      } catch {
        drewDirect = false;
      }

      if (!drewDirect) {
        const dataUrl = liveCanvas.toDataURL('image/png');
        await new Promise((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            offCtx.drawImage(img, 0, 0);
            resolve();
          };
          img.onerror = reject;
          img.src = dataUrl;
        });
      }

      const data = offCtx.getImageData(0, 0, w, h).data;

      function summarizeBand(xStartPct, xEndPct, yStartPct, yEndPct) {
        const x0 = Math.max(0, Math.floor(w * xStartPct));
        const x1 = Math.min(w, Math.ceil(w * xEndPct));
        const y0 = Math.max(0, Math.floor(h * yStartPct));
        const y1 = Math.min(h, Math.ceil(h * yEndPct));

        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        let sumLum = 0;
        let sumLumSq = 0;
        let count = 0;

        for (let y = y0; y < y1; y += 2) {
          for (let x = x0; x < x1; x += 2) {
            const idx = (y * w + x) * 4;
            const r = data[idx];
            const g = data[idx + 1];
            const b = data[idx + 2];
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            sumR += r;
            sumG += g;
            sumB += b;
            sumLum += lum;
            sumLumSq += lum * lum;
            count += 1;
          }
        }

        if (count === 0) {
          return { avgR: 0, avgG: 0, avgB: 0, luminance: 0, stdDev: 0, pixelCount: 0 };
        }
        const meanLum = sumLum / count;
        const variance = Math.max(0, sumLumSq / count - meanLum * meanLum);
        return {
          avgR: sumR / count,
          avgG: sumG / count,
          avgB: sumB / count,
          luminance: meanLum,
          stdDev: Math.sqrt(variance),
          pixelCount: count,
        };
      }

      const grid = [];
      for (let gy = 0; gy < rows; gy += 1) {
        const py = Math.min(h - 1, Math.floor(((gy + 0.5) / rows) * h));
        for (let gx = 0; gx < cols; gx += 1) {
          const px = Math.min(w - 1, Math.floor(((gx + 0.5) / cols) * w));
          const idx = (py * w + px) * 4;
          grid.push(data[idx], data[idx + 1], data[idx + 2], data[idx + 3]);
        }
      }

      return {
        found: true,
        empty: false,
        width: w,
        height: h,
        bands: {
          sky: summarizeBand(0, 1, 0.05, 0.2),
          horizon: summarizeBand(0, 1, 0.55, 0.75),
          aircraft: summarizeBand(0.35, 0.62, 0.32, 0.68),
        },
        gridCols: cols,
        gridRows: rows,
        grid,
      };
    },
    { sel: selector, cols: gridCols, rows: gridRows }
  );

  if (!sample.found) {
    throw new Error(`Canvas element not found for selector "${selector}"`);
  }
  if (sample.empty) {
    throw new Error(`Canvas element has zero backing dimensions (${sample.width}x${sample.height})`);
  }
  return sample;
}

export function diffCanvasFrames(sampleA, sampleB) {
  const gridA = sampleA?.grid || [];
  const gridB = sampleB?.grid || [];
  const totalSamples = Math.min(gridA.length, gridB.length) / 4;

  if (totalSamples === 0) {
    return {
      changedSamples: 0,
      totalSamples: 0,
      pctChanged: 0,
      meanChannelDiff: 0,
      maxChannelDiff: 0,
      isDifferent: false,
    };
  }

  let changedSamples = 0;
  let totalDiff = 0;
  let maxChannelDiff = 0;

  for (let i = 0; i < totalSamples * 4; i += 4) {
    const dr = Math.abs(gridA[i] - gridB[i]);
    const dg = Math.abs(gridA[i + 1] - gridB[i + 1]);
    const db = Math.abs(gridA[i + 2] - gridB[i + 2]);
    const da = Math.abs(gridA[i + 3] - gridB[i + 3]);
    const pixelMax = Math.max(dr, dg, db, da);
    const pixelMean = (dr + dg + db + da) / 4;
    if (pixelMax > 2) {
      changedSamples += 1;
    }
    if (pixelMax > maxChannelDiff) {
      maxChannelDiff = pixelMax;
    }
    totalDiff += pixelMean;
  }

  const meanChannelDiff = totalDiff / totalSamples;
  const pctChanged = (changedSamples / totalSamples) * 100;

  return {
    changedSamples,
    totalSamples,
    pctChanged,
    meanChannelDiff,
    maxChannelDiff,
    isDifferent: changedSamples > 0 && meanChannelDiff > 0.5,
  };
}

export async function captureCanvasFrameDiff(page, waitMs = 150, selectorOrOptions = DEFAULT_CANVAS_SELECTOR) {
  const opts =
    typeof selectorOrOptions === 'string'
      ? { selector: selectorOrOptions }
      : selectorOrOptions || {};
  const selector = opts.selector || DEFAULT_CANVAS_SELECTOR;
  const useClock = Boolean(opts.useClock);
  const gridCols = opts.gridCols || 32;
  const gridRows = opts.gridRows || 24;

  const before = await sampleCanvasBands(page, selector, { gridCols, gridRows });
  if (useClock) {
    await page.clock.runFor(waitMs);
  } else {
    await page.waitForTimeout(waitMs);
  }
  const after = await sampleCanvasBands(page, selector, { gridCols, gridRows });
  const diff = diffCanvasFrames(before, after);

  return { before, after, diff };
}
