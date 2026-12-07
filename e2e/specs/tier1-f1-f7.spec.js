import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, installDeterministicClock } from '../helpers/test-base.js';
import { installGeminiMock } from '../helpers/gemini-mock.js';
import {
  installAudioProbe,
  getAudioState,
  getAudioActivity,
  resetAudioActivity,
  sampleAudioSignal,
} from '../helpers/audio-probe.js';
import {
  verifyCanvasDpr,
  sampleCanvasBands,
  diffCanvasFrames,
} from '../helpers/canvas-probe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');

const TEST_API_KEY = 'AIzaSyTestMockKey1234567890';
const GOOD_LIFT_ANSWER =
  'Lower static pressure over the curved upper wing surface and a positive angle of attack deflecting air downward generate aerodynamic lift.';
const WRONG_GRAVITY_ANSWER = 'Higher pressure on top of the wing creates lift';

async function dismissApiKeyModalIfOpen(page) {
  const modal = page.getByTestId('api-key-modal');
  if (await modal.isVisible().catch(() => false)) {
    const cancelBtn = modal.getByRole('button', { name: /cancel|close/i });
    if (await cancelBtn.isVisible().catch(() => false)) {
      await cancelBtn.click();
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(modal).toBeHidden();
  }
}

async function saveApiKey(page, apiKey = TEST_API_KEY) {
  const modal = page.getByTestId('api-key-modal');
  if (!(await modal.isVisible().catch(() => false))) {
    await page.getByTestId('api-key-button').click();
    await expect(modal).toBeVisible();
  }
  await page.getByTestId('api-key-input').fill(apiKey);
  await modal.getByRole('button', { name: /save/i }).click();
  await expect(modal).toBeHidden();
}

async function uploadFixtureAndStartFlight(page, fixtureName = 'sample.md', apiKey = TEST_API_KEY) {
  await saveApiKey(page, apiKey);
  await page.getByTestId('file-input').setInputFiles(path.join(FIXTURES_DIR, fixtureName));
  await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
}

async function pauseBrowserClock(page) {
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now);
}

async function readAltitude(page) {
  const text = (await page.getByTestId('hud-altitude').textContent()) || '';
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  const ftMatch = text.replace(/,/g, '').match(/(-?\d+(?:\.\d+)?)\s*ft/i);
  return {
    raw: text.trim(),
    pct: pctMatch ? Number(pctMatch[1]) : NaN,
    ft: ftMatch ? Number(ftMatch[1]) : NaN,
  };
}

async function readCombo(page) {
  const text = (await page.getByTestId('hud-combo').textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : NaN;
}

async function readDistanceNm(page) {
  const text = (await page.getByTestId('hud-distance').textContent()) || '';
  const match = text.replace(/,/g, '').match(/(\d+(?:\.\d+)?)/);
  return match ? Number(match[1]) : NaN;
}

async function readQuestionsAnswered(page) {
  const text = (await page.getByTestId('hud-questions-answered').textContent()) || '';
  const match = text.match(/(\d+)/);
  return match ? Number(match[1]) : NaN;
}

async function readFlightTimeSeconds(page) {
  const text = (await page.getByTestId('hud-flight-time').textContent()) || '';
  const mmss = text.match(/(\d{1,2}):(\d{2})/);
  if (mmss) {
    return Number(mmss[1]) * 60 + Number(mmss[2]);
  }
  const secMatch = text.match(/(\d+(?:\.\d+)?)\s*s/i);
  return secMatch ? Number(secMatch[1]) : NaN;
}

async function isStallWarningActive(page) {
  const stall = page.getByTestId('stall-warning');
  const visible = await stall.isVisible().catch(() => false);
  if (!visible) return false;
  const activeAttr = await stall.getAttribute('data-active');
  if (activeAttr === 'false') return false;
  return true;
}

async function submitAnswer(page, answerText, { clockActive = false } = {}) {
  const responsePromise = page.waitForResponse((res) =>
    res.url().includes('generativelanguage.googleapis.com')
  );
  await page.getByTestId('answer-input').fill(answerText);
  await page.getByTestId('submit-answer').click();
  await responsePromise;
  if (clockActive) {
    await page.clock.runFor(64);
  }
}

async function resolveCssTokenRgb(page, tokenName) {
  return page.evaluate((varName) => {
    const rootStyle = getComputedStyle(document.documentElement);
    const raw = rootStyle.getPropertyValue(varName).trim();
    if (!raw) return { raw: '', rgb: null };

    const probe = document.createElement('span');
    probe.style.color = `var(${varName})`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();

    const match = computed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    if (!match) return { raw, computed, rgb: null };
    return {
      raw,
      computed,
      rgb: {
        r: Number(match[1]),
        g: Number(match[2]),
        b: Number(match[3]),
      },
    };
  }, tokenName);
}

function relativeLuminance({ r, g, b }) {
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(rgb1, rgb2) {
  const l1 = relativeLuminance(rgb1);
  const l2 = relativeLuminance(rgb2);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function rgbToHue({ r, g, b }) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const d = max - min;
  if (d === 0) return 0;
  let h;
  if (max === rn) h = ((gn - bn) / d) % 6;
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  h = Math.round(h * 60);
  return h < 0 ? h + 360 : h;
}

// ============================================================================
// Feature F1: Static GitHub Pages Build & Relative Paths (5 Tests)
// ============================================================================
test.describe('Tier 1 — F1: Static GitHub Pages Build & Relative Paths', () => {
  test('T1-F1-01: Root / bundle loads cleanly with zero errors', async ({ page }) => {
    const assetResponses = [];
    page.on('response', (res) => {
      const url = res.url();
      if (url.startsWith('http://127.0.0.1') || url.startsWith('http://localhost')) {
        assetResponses.push({ url, status: res.status(), type: res.request().resourceType() });
      }
    });

    const response = await page.goto('/', { waitUntil: 'networkidle' });
    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(page.getByRole('heading', { level: 1, name: /soar/i })).toBeVisible();
    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.getByTestId('flight-canvas')).toBeVisible();

    expect(assetResponses.length).toBeGreaterThan(0);
    for (const entry of assetResponses) {
      expect(entry.status).toBe(200);
    }
  });

  test('T1-F1-02: Simulated GitHub Pages subpath /soar/ loads all relative ./ assets', async ({
    page,
  }) => {
    const sameOriginRequests = [];
    page.on('response', (res) => {
      const parsed = new URL(res.url());
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        sameOriginRequests.push({
          pathname: parsed.pathname,
          status: res.status(),
          resourceType: res.request().resourceType(),
        });
      }
    });

    const response = await page.goto('/soar/', { waitUntil: 'networkidle' });
    expect(response).not.toBeNull();
    expect(response.status()).toBe(200);

    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByTestId('upload-zone')).toBeVisible();
    await expect(page.getByTestId('flight-canvas')).toBeVisible();

    const assetEntries = sameOriginRequests.filter((r) =>
      ['script', 'stylesheet', 'fetch', 'xhr', 'other'].includes(r.resourceType)
    );
    expect(assetEntries.length).toBeGreaterThan(0);
    for (const entry of assetEntries) {
      expect(entry.status).toBe(200);
      expect(entry.pathname.startsWith('/soar/')).toBe(true);
    }

    const box = await page.getByTestId('flight-canvas').boundingBox();
    expect(box).not.toBeNull();
    expect(box.width).toBeGreaterThan(0);
    expect(box.height).toBeGreaterThan(0);

    const bands = await sampleCanvasBands(page);
    expect(bands.empty).toBe(false);
  });

  test('T1-F1-03: Zero external CDN runtime dependencies on boot and document parse', async ({
    page,
  }) => {
    const geminiMock = await installGeminiMock(page, {
      expectedApiKey: 'test-key-123',
      questionCount: 5,
    });

    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md', 'test-key-123');

    await expect(page.getByTestId('cockpit-hud')).toBeVisible();
    await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
    expect(geminiMock.getUnexpectedCalls()).toEqual([]);
    geminiMock.assertNoContractViolations();
  });

  test('T1-F1-04: PDF.js same-origin worker resolves under /soar/ subpath', async ({ page }) => {
    const geminiMock = await installGeminiMock(page, {
      expectedApiKey: TEST_API_KEY,
      questionCount: 5,
    });
    const subpathResponses = [];
    page.on('response', (res) => {
      const parsed = new URL(res.url());
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        subpathResponses.push({ pathname: parsed.pathname, status: res.status() });
      }
    });

    await page.goto('/soar/', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.pdf', TEST_API_KEY);

    await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
    expect(subpathResponses.some((r) => /worker|pdf/i.test(r.pathname))).toBe(true);
    for (const entry of subpathResponses) {
      expect(entry.status).toBe(200);
      expect(entry.pathname.startsWith('/soar/')).toBe(true);
    }
    geminiMock.assertNoContractViolations();
  });

  test('T1-F1-05: Static build artifacts include .nojekyll and pure relative references', async ({
    page,
  }) => {
    const nojekyllPath = path.join(ROOT_DIR, 'dist', '.nojekyll');
    const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.html');
    expect(fs.existsSync(nojekyllPath)).toBe(true);
    expect(fs.existsSync(distIndexPath)).toBe(true);

    const rawHtml = fs.readFileSync(distIndexPath, 'utf8');
    expect(rawHtml).not.toMatch(/(?:src|href)=["']\/assets\//i);
    expect(rawHtml).not.toMatch(/(?:src|href)=["']https?:\/\//i);

    await page.goto('./', { waitUntil: 'networkidle' });
    const refs = await page.evaluate(() => {
      return Array.from(document.querySelectorAll('script[src], link[href]')).map((el) => ({
        tag: el.tagName,
        attr: el.getAttribute('src') || el.getAttribute('href') || '',
      }));
    });
    expect(refs.length).toBeGreaterThan(0);
    for (const ref of refs) {
      if (ref.attr.startsWith('data:')) continue;
      expect(ref.attr.startsWith('./')).toBe(true);
    }
  });
});

// ============================================================================
// Feature F2: M3 Expressive #8859ff Token System (5 Tests)
// ============================================================================
test.describe('Tier 1 — F2: M3 Expressive #8859ff Token System', () => {
  test('T1-F2-01: Required --md-sys-color-* tokens are defined and derived from Soar Violet #8859ff', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });

    const requiredTokens = [
      '--md-sys-color-primary',
      '--md-sys-color-on-primary',
      '--md-sys-color-primary-container',
      '--md-sys-color-on-primary-container',
      '--md-sys-color-surface',
      '--md-sys-color-on-surface',
      '--md-sys-color-surface-container-lowest',
      '--md-sys-color-surface-container-low',
      '--md-sys-color-surface-container',
      '--md-sys-color-surface-container-high',
      '--md-sys-color-surface-container-highest',
    ];

    const resolved = {};
    for (const token of requiredTokens) {
      const info = await resolveCssTokenRgb(page, token);
      expect(info.raw, `Missing CSS custom property ${token}`).not.toBe('');
      expect(info.rgb, `Invalid color value for ${token}: ${info.raw}`).not.toBeNull();
      resolved[token] = info.rgb;
    }

    const primary = resolved['--md-sys-color-primary'];
    const hue = rgbToHue(primary);
    expect(hue).toBeGreaterThanOrEqual(240);
    expect(hue).toBeLessThanOrEqual(290);
    expect(primary.b).toBeGreaterThan(primary.r);
    expect(primary.r).toBeGreaterThan(primary.g);
  });

  test('T1-F2-02: Light mode 5-tier surface container luminance hierarchy is strictly monotonic', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');

    const tiers = [
      '--md-sys-color-surface-container-lowest',
      '--md-sys-color-surface-container-low',
      '--md-sys-color-surface-container',
      '--md-sys-color-surface-container-high',
      '--md-sys-color-surface-container-highest',
    ];

    const luminances = [];
    for (const tier of tiers) {
      const info = await resolveCssTokenRgb(page, tier);
      expect(info.rgb).not.toBeNull();
      luminances.push(relativeLuminance(info.rgb));
    }

    for (let i = 0; i < luminances.length - 1; i += 1) {
      expect(luminances[i]).toBeGreaterThan(luminances[i + 1]);
    }
  });

  test('T1-F2-03: Dark mode 5-tier surface container luminance hierarchy reverses monotonically', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const tiers = [
      '--md-sys-color-surface-container-lowest',
      '--md-sys-color-surface-container-low',
      '--md-sys-color-surface-container',
      '--md-sys-color-surface-container-high',
      '--md-sys-color-surface-container-highest',
    ];

    const luminances = [];
    for (const tier of tiers) {
      const info = await resolveCssTokenRgb(page, tier);
      expect(info.rgb).not.toBeNull();
      luminances.push(relativeLuminance(info.rgb));
    }

    for (let i = 0; i < luminances.length - 1; i += 1) {
      expect(luminances[i]).toBeLessThan(luminances[i + 1]);
    }
  });

  test('T1-F2-04: UI components consume distinct M3 surface container & primary tokens', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    const primaryToken = await resolveCssTokenRgb(page, '--md-sys-color-primary');
    const styles = await page.evaluate(() => {
      const parseBg = (el) => (el ? getComputedStyle(el).backgroundColor : '');
      const header = document.querySelector('header');
      const hud = document.querySelector('[data-testid="cockpit-hud"]');
      const submit = document.querySelector('[data-testid="submit-answer"]');
      return {
        headerBg: parseBg(header),
        hudBg: parseBg(hud),
        submitBg: parseBg(submit),
        submitColor: submit ? getComputedStyle(submit).color : '',
      };
    });

    expect(styles.headerBg).not.toBe('rgba(0, 0, 0, 0)');
    expect(styles.hudBg).not.toBe('rgba(0, 0, 0, 0)');
    expect(styles.submitBg).not.toBe('rgba(0, 0, 0, 0)');
    expect(styles.submitBg).toBe(primaryToken.computed);
  });

  test('T1-F2-05: WCAG AA color contrast compliance across Light and Dark modes', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    const assertThemeContrast = async () => {
      const pairs = [
        ['--md-sys-color-on-surface', '--md-sys-color-surface', 4.5],
        ['--md-sys-color-on-primary', '--md-sys-color-primary', 4.5],
        ['--md-sys-color-on-primary-container', '--md-sys-color-primary-container', 4.5],
      ];
      for (const [fgToken, bgToken, minRatio] of pairs) {
        const fg = await resolveCssTokenRgb(page, fgToken);
        const bg = await resolveCssTokenRgb(page, bgToken);
        expect(fg.rgb).not.toBeNull();
        expect(bg.rgb).not.toBeNull();
        expect(contrastRatio(fg.rgb, bg.rgb)).toBeGreaterThanOrEqual(minRatio);
      }

      const rendered = await page.evaluate(() => {
        const parseRgba = (str) => {
          const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i);
          if (!m) return null;
          return {
            r: Number(m[1]),
            g: Number(m[2]),
            b: Number(m[3]),
            a: m[4] !== undefined ? Number(m[4]) : 1,
          };
        };
        const effectiveBg = (el) => {
          let cur = el;
          while (cur) {
            const bg = parseRgba(getComputedStyle(cur).backgroundColor);
            if (bg && bg.a > 0.1) return bg;
            cur = cur.parentElement;
          }
          return { r: 255, g: 255, b: 255, a: 1 };
        };
        const targets = [
          document.querySelector('h1'),
          document.querySelector('[data-testid="question-prompt"]'),
          document.querySelector('[data-testid="answer-input"]'),
        ];
        return targets.map((el) => ({
          fg: parseRgba(getComputedStyle(el).color),
          bg: effectiveBg(el),
          fontSize: parseFloat(getComputedStyle(el).fontSize),
        }));
      });

      for (const item of rendered) {
        expect(item.fg).not.toBeNull();
        const ratio = contrastRatio(item.fg, item.bg);
        const min = item.fontSize >= 24 ? 3.0 : 4.5;
        expect(ratio).toBeGreaterThanOrEqual(min);
      }
    };

    await assertThemeContrast();
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await assertThemeContrast();
  });
});

// ============================================================================
// Feature F3: Light/Dark Toggle & System Detection (5 Tests)
// ============================================================================
test.describe('Tier 1 — F3: Light/Dark Toggle & System Detection', () => {
  test('T1-F3-01: Initial load honors OS prefers-color-scheme: light', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'false');

    const surface = await resolveCssTokenRgb(page, '--md-sys-color-surface');
    expect(surface.rgb).not.toBeNull();
    expect(relativeLuminance(surface.rgb)).toBeGreaterThan(0.5);
  });

  test('T1-F3-02: Initial load honors OS prefers-color-scheme: dark', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto('./', { waitUntil: 'networkidle' });

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');

    const surface = await resolveCssTokenRgb(page, '--md-sys-color-surface');
    expect(surface.rgb).not.toBeNull();
    expect(relativeLuminance(surface.rgb)).toBeLessThan(0.2);
  });

  test('T1-F3-03: Manual toggle switches DOM theme, button state, and Canvas 2D palette', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const lightBands = await sampleCanvasBands(page);
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');

    await page.waitForTimeout(80);
    const darkBands = await sampleCanvasBands(page);
    expect(darkBands.bands.sky.luminance).toBeLessThan(lightBands.bands.sky.luminance);
  });

  test('T1-F3-04: Manual theme choice persists across full page reload', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');
  });

  test('T1-F3-05: Live OS prefers-color-scheme change updates theme dynamically without manual override', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    const lightBands = await sampleCanvasBands(page);

    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.waitForTimeout(80);
    const darkBands = await sampleCanvasBands(page);
    expect(darkBands.bands.sky.luminance).toBeLessThan(lightBands.bands.sky.luminance);
  });
});

// ============================================================================
// Feature F4: Mobile Touch & Dynamic Viewport Sizing (5 Tests)
// ============================================================================
test.describe('Tier 1 — F4: Mobile Touch & Dynamic Viewport Sizing (375x667)', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

  test('T1-F4-01: 375x667 mobile layout renders zero horizontal overflow in pre-flight and active flight', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const preflightOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(preflightOverflow).toBe(true);

    await uploadFixtureAndStartFlight(page, 'sample.md');
    const activeOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(activeOverflow).toBe(true);
  });

  test('T1-F4-04: All interactive buttons and controls meet M3 >= 48x48px minimum touch target size', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const checkMinTarget = async (locator, label) => {
      const box = await locator.boundingBox();
      expect(box, `Missing bounding box for ${label}`).not.toBeNull();
      expect(box.width, `${label} width < 48`).toBeGreaterThanOrEqual(48);
      expect(box.height, `${label} height < 48`).toBeGreaterThanOrEqual(48);
    };

    await checkMinTarget(page.getByTestId('theme-toggle'), 'theme-toggle');
    await checkMinTarget(page.getByTestId('mute-toggle'), 'mute-toggle');
    await checkMinTarget(page.getByTestId('api-key-button'), 'api-key-button');
    await checkMinTarget(page.getByTestId('upload-dropzone'), 'upload-dropzone');

    await page.getByTestId('api-key-button').click();
    const modal = page.getByTestId('api-key-modal');
    await expect(modal).toBeVisible();
    await checkMinTarget(modal.getByRole('button', { name: /save/i }), 'api-save-button');
    await checkMinTarget(modal.getByRole('button', { name: /cancel|close/i }), 'api-cancel-button');

    await uploadFixtureAndStartFlight(page, 'sample.md');
    await checkMinTarget(page.getByTestId('submit-answer'), 'submit-answer');
  });

  test('T1-F4-05: All text inputs use font-size >= 16px to prevent iOS Safari auto-zoom', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });

    const modal = page.getByTestId('api-key-modal');
    if (!(await modal.isVisible().catch(() => false))) {
      await page.getByTestId('api-key-button').click();
      await expect(modal).toBeVisible();
    }
    const apiFontSize = await page
      .getByTestId('api-key-input')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(apiFontSize).toBeGreaterThanOrEqual(16);

    await uploadFixtureAndStartFlight(page, 'sample.md');
    const answerFontSize = await page
      .getByTestId('answer-input')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(answerFontSize).toBeGreaterThanOrEqual(16);
  });
});

test.describe('Tier 1 — F4: Mobile Touch & Dynamic Viewport Sizing (390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('T1-F4-02: 390x844 mobile layout fits Cockpit HUD + Question + Answer Field within 100dvh without clipping', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    const rects = await page.evaluate(() => {
      const getRect = (sel) => {
        const el = document.querySelector(sel);
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height };
      };
      return {
        canvas: getRect('[data-testid="flight-canvas"]'),
        hud: getRect('[data-testid="cockpit-hud"]'),
        question: getRect('[data-testid="question-prompt"]'),
        input: getRect('[data-testid="answer-input"]'),
        submit: getRect('[data-testid="submit-answer"]'),
      };
    });

    for (const [name, r] of Object.entries(rects)) {
      expect(r, `Missing rect for ${name}`).not.toBeNull();
      expect(r.left, `${name} left < 0`).toBeGreaterThanOrEqual(0);
      expect(r.right, `${name} right > 390`).toBeLessThanOrEqual(390.5);
      expect(r.top, `${name} top < 0`).toBeGreaterThanOrEqual(0);
      expect(r.bottom, `${name} bottom > 844`).toBeLessThanOrEqual(844.5);
    }

    expect(rects.question.bottom).toBeLessThanOrEqual(rects.input.top + 4);
    expect(rects.input.bottom).toBeLessThanOrEqual(rects.submit.top + 4);
  });

  test('T1-F4-03: Simulated virtual keyboard resize (390x844 -> 390x450) keeps question, answer input, and submit CTA usable', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    await page.getByTestId('answer-input').tap();
    await page.setViewportSize({ width: 390, height: 450 });
    await page.waitForTimeout(100);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(overflow).toBe(true);

    await page.getByTestId('submit-answer').scrollIntoViewIfNeeded();
    const inputRect = await page.getByTestId('answer-input').boundingBox();
    const submitRect = await page.getByTestId('submit-answer').boundingBox();
    expect(inputRect).not.toBeNull();
    expect(submitRect).not.toBeNull();
    expect(inputRect.y + inputRect.height).toBeLessThanOrEqual(450.5);
    expect(submitRect.y + submitRect.height).toBeLessThanOrEqual(450.5);

    await page.getByTestId('answer-input').fill(GOOD_LIFT_ANSWER);
    await page.getByTestId('submit-answer').tap();
    await expect.poll(() => readQuestionsAnswered(page)).toBeGreaterThanOrEqual(1);
  });
});

// ============================================================================
// Feature F5: Core Flight Physics & Telemetry (6 Tests)
// ============================================================================
test.describe('Tier 1 — F5: Core Flight Physics & Telemetry', () => {
  test('T1-F5-01: Initial flight state starts at 65% (19,500 ft), 240 kts, 1.0x combo, 0.0 NM', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    const alt = await readAltitude(page);
    expect(alt.pct).toBeGreaterThanOrEqual(64);
    expect(alt.pct).toBeLessThanOrEqual(66);
    expect(alt.ft).toBeGreaterThanOrEqual(19200);
    expect(alt.ft).toBeLessThanOrEqual(19800);

    await expect(page.getByTestId('hud-airspeed')).toContainText('240');
    expect(await readCombo(page)).toBeCloseTo(1.0, 2);
    expect(await readDistanceNm(page)).toBeLessThanOrEqual(0.1);
    expect(await isStallWarningActive(page)).toBe(false);
  });

  test('T1-F5-02: Passive altitude decay of -3% per 5 seconds (-0.6%/s)', async ({ page }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    const startAlt = await readAltitude(page);

    await page.clock.runFor(5000);
    const after5s = await readAltitude(page);
    expect(after5s.pct).toBeGreaterThanOrEqual(startAlt.pct - 3.6);
    expect(after5s.pct).toBeLessThanOrEqual(startAlt.pct - 2.4);
    expect(await readDistanceNm(page)).toBeGreaterThan(0);
    expect(await readFlightTimeSeconds(page)).toBeGreaterThanOrEqual(5);

    await page.clock.runFor(5000);
    const after10s = await readAltitude(page);
    expect(after10s.pct).toBeGreaterThanOrEqual(startAlt.pct - 6.6);
    expect(after10s.pct).toBeLessThanOrEqual(startAlt.pct - 5.4);
    expect(await readFlightTimeSeconds(page)).toBeGreaterThanOrEqual(10);
  });

  test('T1-F5-03: Correct answer triggers immediate +15% base climb thrust & increases combo multiplier', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    await page.clock.runFor(5000);
    const before = await readAltitude(page);
    expect(before.pct).toBeCloseTo(62, 0);

    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);

    const after = await readAltitude(page);
    expect(after.pct - before.pct).toBeGreaterThanOrEqual(14.5);
    expect(await readCombo(page)).toBeGreaterThan(1.0);
  });

  test('T1-F5-04: Consecutive correct answers scale climb thrust via combo multiplier (up to 2.5x)', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 12 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    // Decay 65% -> 35% so consecutive climbs do not hit 100% ceiling
    await page.clock.runFor(50_000);
    const base1 = await readAltitude(page);
    expect(base1.pct).toBeLessThanOrEqual(36);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Correct 1.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
    const after1 = await readAltitude(page);
    const delta1 = after1.pct - base1.pct;

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Correct 2.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(2);
    const after2 = await readAltitude(page);
    const delta2 = after2.pct - after1.pct;

    expect(delta2).toBeGreaterThan(delta1);

    let prevCombo = await readCombo(page);
    for (let i = 3; i <= 8; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: true,
        score: 0.95,
        feedback: `Correct ${i}.`,
        matchedConcepts: ['lift'],
        missingConcepts: [],
      });
      await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
      const combo = await readCombo(page);
      expect(combo).toBeGreaterThanOrEqual(prevCombo);
      expect(combo).toBeLessThanOrEqual(2.5);
      prevCombo = combo;
    }
    expect(prevCombo).toBeCloseTo(2.5, 2);
  });

  test('T1-F5-05: Incorrect answer triggers -15% emergency dive & resets combo multiplier', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Good.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
    expect(await readCombo(page)).toBeGreaterThan(1.0);

    const beforeDive = await readAltitude(page);
    geminiMock.queueGradeResult({
      isCorrect: false,
      score: 0.1,
      feedback: 'Incorrect.',
      matchedConcepts: [],
      missingConcepts: ['lift'],
    });
    await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(2);

    const afterDive = await readAltitude(page);
    expect(beforeDive.pct - afterDive.pct).toBeGreaterThanOrEqual(14);
    expect(beforeDive.pct - afterDive.pct).toBeLessThanOrEqual(16);
    expect(await readCombo(page)).toBeCloseTo(1.0, 2);
  });

  test('T1-F5-06: 25% Stall warning threshold and 0% Crash Landing Game Over telemetry', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    for (let i = 1; i <= 3; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Wrong.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }

    const stallAlt = await readAltitude(page);
    expect(stallAlt.pct).toBeLessThanOrEqual(25);
    expect(await isStallWarningActive(page)).toBe(true);

    // Decay remaining ~20% to 0% (~33.3s at 0.6%/s)
    await page.clock.runFor(36_000);

    const gameOver = page.getByTestId('gameover-modal');
    await expect(gameOver).toBeVisible();
    const goDistText = (await page.getByTestId('gameover-distance').textContent()) || '';
    const goDist = Number((goDistText.match(/(\d+(?:\.\d+)?)/) || [0, 0])[1]);
    expect(goDist).toBeGreaterThan(0);

    const goQuestionsText = (await page.getByTestId('gameover-questions').textContent()) || '';
    expect(goQuestionsText).toMatch(/3/);

    const goTimeText = (await page.getByTestId('gameover-time').textContent()) || '';
    expect(goTimeText).toMatch(/\d+:\d{2}/);
  });
});

// ============================================================================
// Feature F6: Canvas 2D Parallax Horizon & Banking (5 Tests)
// ============================================================================
test.describe('Tier 1 — F6: Canvas 2D Parallax Horizon & Banking (DPR 1)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });

  test('T1-F6-01: Canvas renders non-blank multi-layered sky, cloud/horizon, and aircraft silhouette', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    await page.waitForTimeout(80);

    const bands = await sampleCanvasBands(page);
    expect(bands.empty).toBe(false);
    expect(bands.width).toBeGreaterThan(0);
    expect(bands.height).toBeGreaterThan(0);

    const sky = bands.bands.sky;
    const horizon = bands.bands.horizon;
    const rgbDistance =
      Math.abs(sky.avgR - horizon.avgR) +
      Math.abs(sky.avgG - horizon.avgG) +
      Math.abs(sky.avgB - horizon.avgB);
    expect(rgbDistance).toBeGreaterThan(15);
    expect(bands.bands.aircraft.stdDev).toBeGreaterThan(1);
  });

  test('T1-F6-03: Parallax clouds and mountain silhouettes animate horizontally over flight time', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    const frameA = await sampleCanvasBands(page);
    await page.clock.runFor(1500);
    const frameB = await sampleCanvasBands(page);

    const diff = diffCanvasFrames(frameA, frameB);
    expect(diff.pctChanged).toBeGreaterThan(1);
    expect(diff.isDifferent).toBe(true);
  });

  test('T1-F6-04: Climb and Dive answers visibly change aircraft banking/pitch frame pixels', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    const baselineFrame = await sampleCanvasBands(page);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await page.clock.runFor(150);
    const climbFrame = await sampleCanvasBands(page);

    geminiMock.queueGradeResult({
      isCorrect: false,
      score: 0.1,
      feedback: 'Dive.',
      matchedConcepts: [],
      missingConcepts: ['lift'],
    });
    await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
    await page.clock.runFor(150);
    const diveFrame = await sampleCanvasBands(page);

    const climbDiff = diffCanvasFrames(baselineFrame, climbFrame);
    const diveDiff = diffCanvasFrames(climbFrame, diveFrame);
    expect(climbDiff.isDifferent).toBe(true);
    expect(diveDiff.isDifferent).toBe(true);
  });

  test('T1-F6-05: Altitude-reactive sky gradient shifts noticeably between High (>=85%) and Low (<=15%) altitude', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 10 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    for (let i = 1; i <= 2; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: true,
        score: 0.95,
        feedback: 'Climb.',
        matchedConcepts: ['lift'],
        missingConcepts: [],
      });
      await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }
    await page.clock.runFor(150);
    const highAlt = await readAltitude(page);
    expect(highAlt.pct).toBeGreaterThanOrEqual(85);
    const highBands = await sampleCanvasBands(page);

    for (let i = 3; i <= 8; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
      const currentAlt = await readAltitude(page);
      if (currentAlt.pct <= 15) break;
    }
    await page.clock.runFor(150);
    const lowAlt = await readAltitude(page);
    expect(lowAlt.pct).toBeLessThanOrEqual(15);
    const lowBands = await sampleCanvasBands(page);

    const skyDelta =
      Math.abs(highBands.bands.sky.avgR - lowBands.bands.sky.avgR) +
      Math.abs(highBands.bands.sky.avgG - lowBands.bands.sky.avgG) +
      Math.abs(highBands.bands.sky.avgB - lowBands.bands.sky.avgB);
    expect(skyDelta).toBeGreaterThan(15);
  });
});

test.describe('Tier 1 — F6: Canvas 2D High-DPI Scaling (DPR 2)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

  test('T1-F6-02: High-DPI (deviceScaleFactor: 2) DPR backing store scaling produces crisp resolution', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    const dpr = await verifyCanvasDpr(page, undefined, { maxDpr: 2, tolerancePx: 2 });
    expect(dpr.valid).toBe(true);
    expect(dpr.expectedDpr).toBe(2);
    expect(dpr.backingWidth).toBeGreaterThanOrEqual(Math.round(dpr.cssWidth * 2) - 2);
    expect(dpr.backingHeight).toBeGreaterThanOrEqual(Math.round(dpr.cssHeight * 2) - 2);
  });
});

// ============================================================================
// Feature F7: Procedural Tone.js Audio & Master Mute (6 Tests)
// ============================================================================
test.describe('Tier 1 — F7: Procedural Tone.js Audio & Master Mute', () => {
  test('T1-F7-01: AudioContext stays safe on initial load and unlocks to running on first user gesture', async ({
    page,
  }) => {
    await installAudioProbe(page);
    await page.goto('./', { waitUntil: 'networkidle' });
    await page.waitForTimeout(1000);

    const beforeGesture = await getAudioState(page);
    const beforeSignal = await sampleAudioSignal(page, 450);
    expect(beforeGesture.contextCount === 0 || beforeSignal.peak <= 1e-5).toBe(true);

    await dismissApiKeyModalIfOpen(page);
    await page.getByTestId('mute-toggle').click();
    await page.getByTestId('mute-toggle').click();
    await expect.poll(async () => (await getAudioState(page)).runningCount).toBeGreaterThanOrEqual(1);
    const afterGesture = await getAudioState(page);
    expect(afterGesture.states).toContain('running');
  });

  test('T1-F7-02: Throttle hum sustains audible WebAudio output during active flight and stops on crash', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    await resetAudioActivity(page);
    const activeSignal = await sampleAudioSignal(page, 450);
    expect(activeSignal.isAudible).toBe(true);
    expect(activeSignal.peak).toBeGreaterThan(1e-4);

    for (let i = 1; i <= 5; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER);
      await page.waitForTimeout(100);
    }

    await expect(page.getByTestId('gameover-modal')).toBeVisible({ timeout: 10_000 });
    await page.waitForTimeout(400);
    await resetAudioActivity(page);
    const crashedSignal = await sampleAudioSignal(page, 450);
    expect(crashedSignal.peak).toBeLessThanOrEqual(1e-4);
  });

  test('T1-F7-03: Climb chime triggers distinct WebAudio note onset on correct answer', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    await resetAudioActivity(page);
    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb!',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER);
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);

    const sig = await sampleAudioSignal(page, 450);
    const activity = await getAudioActivity(page);
    expect(sig.isAudible).toBe(true);
    expect(activity.oscillatorStarts.length).toBeGreaterThanOrEqual(2);
  });

  test('T1-F7-04: Radio ATC mic click fires when each new question arrives', async ({ page }) => {
    await installAudioProbe(page);
    await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    const firstPrompt = (await page.getByTestId('question-prompt').textContent()) || '';
    await resetAudioActivity(page);

    await submitAnswer(page, GOOD_LIFT_ANSWER);
    await expect
      .poll(async () => ((await page.getByTestId('question-prompt').textContent()) || '').trim())
      .not.toBe(firstPrompt.trim());

    const sig = await sampleAudioSignal(page, 450);
    const activity = await getAudioActivity(page);
    expect(sig.isAudible).toBe(true);
    expect(
      activity.bufferSourceStarts.length + activity.oscillatorStarts.length
    ).toBeGreaterThanOrEqual(1);
  });

  test('T1-F7-05: Stall alarm sounds when altitude enters <= 25% and stops upon climbing > 25%', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    for (let i = 1; i <= 3; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER);
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }

    await expect.poll(() => isStallWarningActive(page)).toBe(true);
    await resetAudioActivity(page);
    const stallSig = await sampleAudioSignal(page, 600);
    const stallActivity = await getAudioActivity(page);
    expect(stallSig.isAudible).toBe(true);
    expect(stallActivity.oscillatorStarts.length).toBeGreaterThanOrEqual(1);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb!',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER);
    await expect.poll(() => isStallWarningActive(page)).toBe(false);

    await page.waitForTimeout(400);
    await resetAudioActivity(page);
    await page.waitForTimeout(600);
    const recoveredActivity = await getAudioActivity(page);
    expect(recoveredActivity.oscillatorStarts.length).toBe(0);
  });

  test('T1-F7-06: Master Mute toggle silences all audio cues and persists across reload', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    await page.getByTestId('mute-toggle').click();
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');

    const mutedFlightSig = await sampleAudioSignal(page, 450);
    expect(mutedFlightSig.peak).toBeLessThanOrEqual(1e-5);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb!',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER);
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
    const mutedChimeSig = await sampleAudioSignal(page, 450);
    expect(mutedChimeSig.peak).toBeLessThanOrEqual(1e-5);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');

    await page.getByTestId('file-input').setInputFiles(path.join(FIXTURES_DIR, 'sample.txt'));
    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    const postReloadMutedSig = await sampleAudioSignal(page, 450);
    expect(postReloadMutedSig.peak).toBeLessThanOrEqual(1e-5);

    await page.getByTestId('mute-toggle').click();
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'false');
    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb!',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER);
    const unmutedSig = await sampleAudioSignal(page, 450);
    expect(unmutedSig.isAudible).toBe(true);
  });
});
