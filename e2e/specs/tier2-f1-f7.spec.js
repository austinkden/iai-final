import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, installDeterministicClock } from '../helpers/test-base.js';
import { installGeminiMock } from '../helpers/gemini-mock.js';
import {
  installAudioProbe,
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
  const pctMatch = text.match(/(-?\d+(?:\.\d+)?)\s*%/);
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

function parseRgbString(str) {
  const m = String(str || '').match(
    /rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i
  );
  if (!m) return null;
  return {
    r: Number(m[1]),
    g: Number(m[2]),
    b: Number(m[3]),
    a: m[4] !== undefined ? Number(m[4]) : 1,
  };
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
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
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

async function resolveCssTokenRgb(page, tokenName) {
  return page.evaluate((varName) => {
    const raw = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
    if (!raw) return { raw: '', rgb: null };
    const probe = document.createElement('span');
    probe.style.color = `var(${varName})`;
    probe.style.display = 'none';
    document.body.appendChild(probe);
    const computed = getComputedStyle(probe).color;
    probe.remove();
    const m = computed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
    return {
      raw,
      computed,
      rgb: m ? { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]) } : null,
    };
  }, tokenName);
}

// ============================================================================
// Feature F1: Static GitHub Pages Build & Relative Paths — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F1: Static GitHub Pages Build & Relative Paths (Boundary)', () => {
  test('T2-F1-01: Explicit /soar/index.html navigation resolves identically to /soar/', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    const assetPaths = [];
    page.on('response', (res) => {
      const parsed = new URL(res.url());
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        assetPaths.push({ pathname: parsed.pathname, status: res.status() });
      }
    });

    const res = await page.goto('/soar/index.html', { waitUntil: 'networkidle' });
    expect(res).not.toBeNull();
    expect(res.status()).toBe(200);

    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await expect(page.getByTestId('question-prompt')).not.toBeEmpty();

    for (const item of assetPaths) {
      expect(item.status).toBe(200);
      expect(item.pathname).not.toContain('/soar/soar/');
    }
  });

  test('T2-F1-02: Deep query parameters and hash fragments on subpath do not break relative asset loading', async ({
    page,
  }) => {
    const assetPaths = [];
    page.on('response', (res) => {
      const parsed = new URL(res.url());
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        assetPaths.push({ pathname: parsed.pathname, status: res.status() });
      }
    });

    const res = await page.goto('/soar/?utm_source=ghpages#cockpit', { waitUntil: 'networkidle' });
    expect(res).not.toBeNull();
    expect(res.status()).toBe(200);

    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.getByTestId('flight-canvas')).toBeVisible();
    for (const item of assetPaths) {
      expect(item.status).toBe(200);
      expect(item.pathname.startsWith('/soar/')).toBe(true);
    }
  });

  test('T2-F1-03: Hard page reload under /soar/ preserves relative module graph and saved settings', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('/soar/', { waitUntil: 'networkidle' });

    await saveApiKey(page, 'key-persist-subpath');
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('app-shell')).toBeVisible();

    await page.getByTestId('api-key-button').click();
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    await expect(page.getByTestId('api-key-input')).toHaveValue('key-persist-subpath');
  });

  test('T2-F1-04: Offline resilience before AI calls (all non-localhost requests aborted)', async ({
    page,
  }) => {
    await installAudioProbe(page);
    await page.route('**/*', async (route) => {
      const parsed = new URL(route.request().url());
      if (
        ['127.0.0.1', 'localhost', '[::1]', '::1'].includes(parsed.hostname) ||
        ['data:', 'blob:', 'about:'].includes(parsed.protocol)
      ) {
        await route.continue();
      } else {
        await route.abort('failed');
      }
    });

    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('mute-toggle').click();
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');

    // Local .docx parsing runs client-side offline; without an API key it stops cleanly before any network AI call
    await page.getByTestId('file-input').setInputFiles(path.join(FIXTURES_DIR, 'sample.docx'));
    await expect(page.getByTestId('api-key-modal')).toBeVisible({ timeout: 10_000 });
  });

  test('T2-F1-05: Subpath root without trailing slash (/soar) redirects or loads cleanly without breaking ./ resolution', async ({
    page,
  }) => {
    const responses = [];
    page.on('response', (res) => {
      const parsed = new URL(res.url());
      if (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost') {
        responses.push({ pathname: parsed.pathname, status: res.status() });
      }
    });

    await page.goto('/soar', { waitUntil: 'networkidle' });
    expect(page.url()).toMatch(/\/soar\/(?:index\.html)?$/);
    await expect(page.getByTestId('app-shell')).toBeVisible();
    await expect(page.getByTestId('flight-canvas')).toBeVisible();

    for (const item of responses) {
      expect(item.status).toBeLessThan(400);
      expect(item.pathname.startsWith('/soar')).toBe(true);
    }
  });
});

// ============================================================================
// Feature F2: M3 Expressive #8859ff Token System — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F2: M3 Expressive #8859ff Token System (Boundary)', () => {
  test('T2-F2-01: Elevation and surface layering holds inside Modal dialogs in Light and Dark modes', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const inspectModalSurface = async () => {
      await page.getByTestId('api-key-button').click();
      const modal = page.getByTestId('api-key-modal');
      await expect(modal).toBeVisible();

      const info = await modal.evaluate((el) => {
        const parse = (s) => s;
        const surface = document.createElement('span');
        surface.style.color = 'var(--md-sys-color-surface)';
        document.body.appendChild(surface);
        const pageSurfaceBg = getComputedStyle(surface).color;
        surface.remove();

        const modalStyle = getComputedStyle(el);
        const heading = el.querySelector('h2') || el;
        return {
          modalBg: parse(modalStyle.backgroundColor),
          modalFg: parse(getComputedStyle(heading).color),
          pageSurfaceBg,
        };
      });

      const bgRgb = parseRgbString(info.modalBg);
      const fgRgb = parseRgbString(info.modalFg);
      expect(bgRgb).not.toBeNull();
      expect(fgRgb).not.toBeNull();
      expect(bgRgb.a).toBeGreaterThan(0.1);
      expect(contrastRatio(fgRgb, bgRgb)).toBeGreaterThanOrEqual(4.5);

      await dismissApiKeyModalIfOpen(page);
      return info;
    };

    const lightModal = await inspectModalSurface();
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    const darkModal = await inspectModalSurface();

    expect(darkModal.modalBg).not.toBe(lightModal.modalBg);
  });

  test('T2-F2-02: Error & Stall semantic tokens remain legible and distinct from primary violet', async ({
    page,
  }) => {
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    // Empty submit triggers validation error state
    await page.getByTestId('submit-answer').click();
    await expect(page.getByTestId('answer-input')).toHaveAttribute('aria-invalid', 'true');

    // Dive into stall (<= 25%)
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

    const checkSemanticHueAndContrast = async () => {
      const errorToken = await resolveCssTokenRgb(page, '--md-sys-color-error');
      expect(errorToken.rgb).not.toBeNull();
      const hue = rgbToHue(errorToken.rgb);
      // Warm red/amber error hue lies outside violet 240-290deg
      expect(hue < 200 || hue > 310).toBe(true);

      const stallInfo = await page.getByTestId('stall-warning').evaluate((el) => {
        const parse = (s) => {
          const m = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?/i);
          return m ? { r: +m[1], g: +m[2], b: +m[3], a: m[4] !== undefined ? +m[4] : 1 } : null;
        };
        let cur = el;
        let bg = null;
        while (cur) {
          const candidate = parse(getComputedStyle(cur).backgroundColor);
          if (candidate && candidate.a > 0.1) {
            bg = candidate;
            break;
          }
          cur = cur.parentElement;
        }
        return { fg: parse(getComputedStyle(el).color), bg };
      });
      expect(stallInfo.fg).not.toBeNull();
      expect(stallInfo.bg).not.toBeNull();
      expect(contrastRatio(stallInfo.fg, stallInfo.bg)).toBeGreaterThanOrEqual(4.5);
    };

    await checkSemanticHueAndContrast();
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await checkSemanticHueAndContrast();
  });

  test('T2-F2-03: M3 shape and focus-ring visibility on keyboard Tab navigation', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const targets = [
      page.getByTestId('mute-toggle'),
      page.getByTestId('api-key-button'),
      page.getByTestId('theme-toggle'),
    ];

    for (const locator of targets) {
      await locator.focus();
      const styles = await locator.evaluate((el) => {
        const cs = getComputedStyle(el);
        return {
          borderRadius: cs.borderRadius,
          outlineStyle: cs.outlineStyle,
          outlineWidth: cs.outlineWidth,
          boxShadow: cs.boxShadow,
        };
      });
      expect(styles.borderRadius).not.toBe('0px');
      const hasVisibleFocus =
        (styles.outlineStyle !== 'none' && styles.outlineWidth !== '0px') ||
        styles.boxShadow !== 'none';
      expect(hasVisibleFocus).toBe(true);
    }
  });

  test('T2-F2-04: Rapid theme cycling (Light -> Dark -> Light -> Dark) leaves zero stale token values', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const toggle = page.getByTestId('theme-toggle');
    // 3 rapid toggles: Light -> Dark -> Light -> Dark
    for (let i = 0; i < 3; i += 1) {
      await toggle.click();
      await page.waitForTimeout(50);
    }

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    const surface = await resolveCssTokenRgb(page, '--md-sys-color-surface');
    expect(surface.rgb).not.toBeNull();
    expect(relativeLuminance(surface.rgb)).toBeLessThan(0.2);

    const headerBg = await page.locator('header').evaluate((el) => getComputedStyle(el).backgroundColor);
    const headerRgb = parseRgbString(headerBg);
    expect(headerRgb).not.toBeNull();
    expect(relativeLuminance(headerRgb)).toBeLessThan(0.25);
  });

  test('T2-F2-05: forced-colors media mode preserves visible borders and interactive controls without errors', async ({
    page,
  }) => {
    await page.emulateMedia({ forcedColors: 'active' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await expect(page.getByRole('heading', { level: 1, name: /soar/i })).toBeVisible();
    await expect(page.getByTestId('theme-toggle')).toBeVisible();
    await expect(page.getByTestId('mute-toggle')).toBeVisible();
    await expect(page.getByTestId('api-key-button')).toBeVisible();

    await page.getByTestId('api-key-button').click();
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    await expect(page.getByTestId('api-key-input')).toBeVisible();
  });
});

// ============================================================================
// Feature F3: Light/Dark Toggle & System Detection — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F3: Light/Dark Toggle & System Detection (Boundary)', () => {
  test('T2-F3-01: Manual theme override takes precedence over subsequent OS colorScheme changes', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForTimeout(80);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('T2-F3-02: Corrupted localStorage theme value falls back safely to OS preference', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const beforeKeys = await page.evaluate(() => ({ ...localStorage }));
    await page.getByTestId('theme-toggle').click();
    const afterKeys = await page.evaluate(() => ({ ...localStorage }));

    const changedKeys = Object.keys(afterKeys).filter((k) => afterKeys[k] !== beforeKeys[k]);
    expect(changedKeys.length).toBeGreaterThan(0);

    await page.evaluate((keys) => {
      for (const k of keys) {
        localStorage.setItem(k, 'invalid_theme_xyz');
      }
    }, changedKeys);

    await page.emulateMedia({ colorScheme: 'dark' });
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('T2-F3-03: Mid-flight theme toggle preserves flight state, altitude, combo, and typed answer draft', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);

    const altBefore = await readAltitude(page);
    const comboBefore = await readCombo(page);
    const promptBefore = await page.getByTestId('question-prompt').textContent();

    await page.getByTestId('answer-input').fill('Lift opposes');
    await page.getByTestId('theme-toggle').click();
    await page.clock.runFor(48);

    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByTestId('answer-input')).toHaveValue('Lift opposes');
    expect((await readAltitude(page)).pct).toBeCloseTo(altBefore.pct, 0);
    expect(await readCombo(page)).toBeCloseTo(comboBefore, 2);
    expect(await page.getByTestId('question-prompt').textContent()).toBe(promptBefore);
  });

  test('T2-F3-04: Theme toggle updates open API Key Modal surface colors between Light and Dark', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('api-key-button').click();
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    const lightBg = await page
      .getByTestId('api-key-modal')
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.getByTestId('api-key-button').click();
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    const darkBg = await page
      .getByTestId('api-key-modal')
      .evaluate((el) => getComputedStyle(el).backgroundColor);

    const lightRgb = parseRgbString(lightBg);
    const darkRgb = parseRgbString(darkBg);
    expect(lightRgb).not.toBeNull();
    expect(darkRgb).not.toBeNull();
    expect(relativeLuminance(darkRgb)).toBeLessThan(relativeLuminance(lightRgb));
  });

  test('T2-F3-05: Keyboard accessibility (Enter and Space) activates Theme Toggle', async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const toggle = page.getByTestId('theme-toggle');
    await toggle.focus();
    await page.keyboard.press('Enter');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await page.keyboard.press('Space');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
  });
});

// ============================================================================
// Feature F4: Mobile Touch & Dynamic Viewport Sizing — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F4: Virtual Keyboard Dismiss (390x844)', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('T2-F4-01: Virtual keyboard dismiss restores full canvas & HUD layout (390x450 -> 390x844)', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    await page.getByTestId('answer-input').tap();
    await page.setViewportSize({ width: 390, height: 450 });
    await page.waitForTimeout(100);
    const shrunkCanvas = await page.getByTestId('flight-canvas').boundingBox();
    expect(shrunkCanvas).not.toBeNull();

    await page.getByTestId('answer-input').evaluate((el) => el.blur());
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(100);

    const restoredCanvas = await page.getByTestId('flight-canvas').boundingBox();
    expect(restoredCanvas).not.toBeNull();
    expect(restoredCanvas.height).toBeGreaterThan(shrunkCanvas.height);

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(overflow).toBe(true);
  });
});

test.describe('Tier 2 — F4: Ultra-Narrow Legacy Viewport (320x568)', () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true, isMobile: true });

  test('T2-F4-02: Ultra-narrow legacy viewport (320x568) remains overflow-free', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320)
    ).toBe(true);

    await page.getByTestId('api-key-button').click();
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320)
    ).toBe(true);

    await uploadFixtureAndStartFlight(page, 'sample.md');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 320)
    ).toBe(true);
  });
});

test.describe('Tier 2 — F4: Landscape Mobile Viewport (667x375)', () => {
  test.use({ viewport: { width: 667, height: 375 }, hasTouch: true, isMobile: true });

  test('T2-F4-03: Landscape mobile viewport (667x375) keeps cockpit controls accessible', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 667)
    ).toBe(true);

    const input = page.getByTestId('answer-input');
    const submit = page.getByTestId('submit-answer');
    await input.scrollIntoViewIfNeeded();
    await input.tap();
    await input.fill(GOOD_LIFT_ANSWER);
    await submit.scrollIntoViewIfNeeded();
    await submit.tap();

    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
  });
});

test.describe('Tier 2 — F4: Multi-line Long Answer Typing on Mobile (375x667)', () => {
  test.use({ viewport: { width: 375, height: 667 }, hasTouch: true, isMobile: true });

  test('T2-F4-04: Multi-line long conceptual answer typing on mobile does not push Submit button off-screen', async ({
    page,
  }) => {
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await page.setViewportSize({ width: 375, height: 480 });
    await page.waitForTimeout(80);

    const longAnswer =
      'Faster airflow over the curved upper camber reduces static pressure relative to the lower surface while positive angle of attack deflects air downward, producing lift that balances weight in steady cruise flight without stalling.';
    expect(longAnswer.length).toBeGreaterThanOrEqual(210);

    await page.getByTestId('answer-input').tap();
    await page.getByTestId('answer-input').fill(longAnswer);

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= 375)
    ).toBe(true);

    const submit = page.getByTestId('submit-answer');
    await submit.scrollIntoViewIfNeeded();
    await expect(submit).toBeVisible();
    await submit.tap();
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
  });
});

test.describe('Tier 2 — F4: Viewport Meta Tag', () => {
  test('T2-F4-05: interactive-widget=resizes-content meta viewport tag is present in served HTML', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    const content = await page
      .locator('meta[name="viewport"]')
      .getAttribute('content');
    expect(content).not.toBeNull();
    expect(content).toContain('width=device-width');
    expect(content).toMatch(/initial-scale=1(\.0)?/);
    expect(content).toContain('interactive-widget=resizes-content');
  });
});

// ============================================================================
// Feature F5: Core Flight Physics & Telemetry — Boundary (6 Tests)
// ============================================================================
test.describe('Tier 2 — F5: Core Flight Physics & Telemetry (Boundary)', () => {
  test('T2-F5-01: Altitude ceiling clamp at 100% (30,000 ft) on high-combo climb', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    for (let i = 1; i <= 3; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: true,
        score: 0.96,
        feedback: 'Climb.',
        matchedConcepts: ['lift'],
        missingConcepts: [],
      });
      await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }

    const ceiling = await readAltitude(page);
    expect(ceiling.pct).toBe(100);
    expect(ceiling.ft).toBe(30000);

    await page.clock.runFor(5000);
    const afterDecay = await readAltitude(page);
    expect(afterDecay.pct).toBeGreaterThanOrEqual(96.4);
    expect(afterDecay.pct).toBeLessThanOrEqual(97.6);
  });

  test('T2-F5-02: Altitude floor clamp at 0% (0 ft) on deep dive', async ({ page }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    // 65 -> 50 -> 35 -> 20 -> 5 -> 0 (5 wrong answers; last one would be -10% raw)
    for (let i = 1; i <= 5; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
    }

    await expect(page.getByTestId('gameover-modal')).toBeVisible();
    const floor = await readAltitude(page);
    expect(floor.pct).toBe(0);
    expect(floor.ft).toBe(0);
  });

  test('T2-F5-03: Exact 25% stall boundary & recovery above 25%', async ({ page }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    // 65 -> 50 -> 35%
    for (let i = 1; i <= 2; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }
    expect(await isStallWarningActive(page)).toBe(false);

    // Decay 10% over 16,667ms -> crosses 25.0%
    await page.clock.runFor(16_750);
    const atBoundary = await readAltitude(page);
    expect(atBoundary.pct).toBeLessThanOrEqual(25);
    expect(await isStallWarningActive(page)).toBe(true);

    // Correct answer climbs +15% -> ~40%, clearing stall immediately
    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Recovered!',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER, { clockActive: true });
    await expect.poll(() => readQuestionsAnswered(page)).toBe(3);
    expect((await readAltitude(page)).pct).toBeGreaterThan(25);
    expect(await isStallWarningActive(page)).toBe(false);
  });

  test('T2-F5-04: Passive altitude decay pauses while grading API request is in flight (evaluating)', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    // Drop to 35% -> decay 8s to ~30.2%
    for (let i = 1; i <= 2; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }
    await page.clock.runFor(8000);
    const altBefore = await readAltitude(page);
    expect(altBefore.pct).toBeGreaterThan(28);
    expect(altBefore.pct).toBeLessThanOrEqual(32);

    // Inject 2500ms grading latency and verify 5000ms of game-clock ticks do NOT decay altitude while evaluating
    geminiMock.setDelayMs(2500);
    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    const gradeReqPromise = page.waitForRequest((req) =>
      req.url().includes('generativelanguage.googleapis.com')
    );
    await page.getByTestId('answer-input').fill(GOOD_LIFT_ANSWER);
    await page.getByTestId('submit-answer').click();
    await gradeReqPromise;

    await page.clock.runFor(5000);
    const altDuring = await readAltitude(page);
    expect(altDuring.pct).toBeGreaterThanOrEqual(altBefore.pct - 0.5);
    expect(await isStallWarningActive(page)).toBe(false);

    // Wait for delayed grading response to fulfill and advance RAF loop
    await expect
      .poll(async () => {
        await page.clock.runFor(64);
        return readQuestionsAnswered(page);
      }, { timeout: 10_000 })
      .toBe(3);

    const altAfter = await readAltitude(page);
    expect(altAfter.pct).toBeGreaterThanOrEqual(altBefore.pct + 14);
  });

  test('T2-F5-05: Large dt jump (fastForward(20000)) does not cause NaN or corrupt state', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    await page.clock.fastForward(20_000);
    await page.clock.runFor(100);

    const alt = await readAltitude(page);
    expect(Number.isFinite(alt.pct)).toBe(true);
    expect(Number.isFinite(alt.ft)).toBe(true);
    expect(alt.pct).toBeGreaterThanOrEqual(0);
    expect(alt.pct).toBeLessThanOrEqual(100);
    expect(alt.ft).toBeGreaterThanOrEqual(0);
    expect(alt.ft).toBeLessThanOrEqual(30000);
    expect(alt.raw).not.toMatch(/NaN|Infinity/i);
  });

  test('T2-F5-06: Fly Again from Game Over resets all telemetry cleanly for a fresh sortie', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    await page.clock.runFor(10_000);
    for (let i = 1; i <= 5; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
    }
    await expect(page.getByTestId('gameover-modal')).toBeVisible();

    await page.getByTestId('fly-again-button').click();
    await page.clock.runFor(64);

    await expect(page.getByTestId('gameover-modal')).toBeHidden();
    const alt = await readAltitude(page);
    expect(alt.pct).toBeGreaterThanOrEqual(64);
    expect(alt.pct).toBeLessThanOrEqual(66);
    expect(alt.ft).toBeGreaterThanOrEqual(19200);
    expect(alt.ft).toBeLessThanOrEqual(19800);
    expect(await readDistanceNm(page)).toBeLessThanOrEqual(0.1);
    expect(await readCombo(page)).toBeCloseTo(1.0, 2);
    expect(await readQuestionsAnswered(page)).toBe(0);
    expect(await readFlightTimeSeconds(page)).toBeLessThanOrEqual(1);
  });
});

// ============================================================================
// Feature F6: Canvas 2D Parallax Horizon & Banking — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F6: Canvas 2D Dynamic Resize (DPR 2)', () => {
  test.use({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 });

  test('T2-F6-01: Dynamic viewport resize (1280x800 -> 375x667) updates Canvas backing dimensions without distortion', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    const initialDpr = await verifyCanvasDpr(page, undefined, { maxDpr: 2, tolerancePx: 2 });
    expect(initialDpr.valid).toBe(true);

    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(100);

    const resizedDpr = await verifyCanvasDpr(page, undefined, { maxDpr: 2, tolerancePx: 2 });
    expect(resizedDpr.valid).toBe(true);
    expect(resizedDpr.backingWidth).not.toBe(initialDpr.backingWidth);

    const bands = await sampleCanvasBands(page);
    expect(bands.empty).toBe(false);
  });
});

test.describe('Tier 2 — F6: Canvas 2D Stall, Theme & Crash States', () => {
  test('T2-F6-02: Stall buffet perturbation renders frame-to-frame aircraft jitter below 25%', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    for (let i = 1; i <= 3; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }
    expect(await isStallWarningActive(page)).toBe(true);

    const stallA = await sampleCanvasBands(page);
    await page.clock.runFor(64);
    const stallB = await sampleCanvasBands(page);
    const stallDiff = diffCanvasFrames(stallA, stallB);

    expect(stallDiff.changedSamples).toBeGreaterThan(0);
    expect(stallA.bands.aircraft.stdDev).toBeGreaterThan(1);
  });

  test('T2-F6-03: Canvas updates palette immediately on Light <-> Dark toggle while paused or flying', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { questionCount: 5 });
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    const lightBands = await sampleCanvasBands(page);
    await page.getByTestId('theme-toggle').click();
    await page.clock.runFor(48);
    const darkBands = await sampleCanvasBands(page);

    const diff = diffCanvasFrames(lightBands, darkBands);
    expect(diff.isDifferent).toBe(true);
    expect(darkBands.bands.sky.luminance).toBeLessThan(lightBands.bands.sky.luminance);
  });

  test('T2-F6-05: Crash state (0% altitude) keeps Canvas cleanly rendered behind Game Over modal without RAF errors', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.md');
    await pauseBrowserClock(page);

    for (let i = 1; i <= 5; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
    }
    await expect(page.getByTestId('gameover-modal')).toBeVisible();

    await page.clock.runFor(1000);
    const crashedBands = await sampleCanvasBands(page);
    expect(crashedBands.empty).toBe(false);

    await page.getByTestId('fly-again-button').click();
    await page.clock.runFor(48);
    const restartA = await sampleCanvasBands(page);
    await page.clock.runFor(500);
    const restartB = await sampleCanvasBands(page);
    expect(diffCanvasFrames(restartA, restartB).isDifferent).toBe(true);
  });
});

test.describe('Tier 2 — F6: Canvas Mobile Keyboard Viewport (390x450)', () => {
  test.use({ viewport: { width: 390, height: 450 }, hasTouch: true, isMobile: true });

  test('T2-F6-04: Canvas handles extreme narrow/short mobile keyboard viewport (390x450) with non-zero safe dimensions', async ({
    page,
  }) => {
    await page.goto('./', { waitUntil: 'networkidle' });
    const dims = await page.getByTestId('flight-canvas').evaluate((el) => ({
      width: el.width,
      height: el.height,
    }));
    expect(dims.width).toBeGreaterThan(0);
    expect(dims.height).toBeGreaterThan(0);

    const bands = await sampleCanvasBands(page);
    expect(bands.empty).toBe(false);
  });
});

// ============================================================================
// Feature F7: Procedural Tone.js Audio & Master Mute — Boundary (5 Tests)
// ============================================================================
test.describe('Tier 2 — F7: Procedural Tone.js Audio & Master Mute (Boundary)', () => {
  test('T2-F7-01: Pre-muting before takeoff keeps all initial flight, ATC click, and climb cues silent', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('mute-toggle').click();
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');

    await uploadFixtureAndStartFlight(page, 'sample.txt');
    const takeoffSig = await sampleAudioSignal(page, 450);
    expect(takeoffSig.peak).toBeLessThanOrEqual(1e-5);

    geminiMock.queueGradeResult({
      isCorrect: true,
      score: 0.95,
      feedback: 'Climb.',
      matchedConcepts: ['lift'],
      missingConcepts: [],
    });
    await submitAnswer(page, GOOD_LIFT_ANSWER);
    await expect.poll(() => readQuestionsAnswered(page)).toBe(1);
    const climbSig = await sampleAudioSignal(page, 450);
    expect(climbSig.peak).toBeLessThanOrEqual(1e-5);

    geminiMock.queueGradeResult({
      isCorrect: false,
      score: 0.1,
      feedback: 'Dive.',
      matchedConcepts: [],
      missingConcepts: ['lift'],
    });
    await submitAnswer(page, WRONG_GRAVITY_ANSWER);
    await expect.poll(() => readQuestionsAnswered(page)).toBe(2);
    const diveSig = await sampleAudioSignal(page, 450);
    expect(diveSig.peak).toBeLessThanOrEqual(1e-5);
  });

  test('T2-F7-02: Rapid mute/unmute toggling leaves state synchronized without audio distortion or errors', async ({
    page,
  }) => {
    await installAudioProbe(page);
    await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    const muteBtn = page.getByTestId('mute-toggle');
    for (let i = 0; i < 5; i += 1) {
      await muteBtn.click();
      await page.waitForTimeout(50);
    }
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
    expect((await sampleAudioSignal(page, 450)).peak).toBeLessThanOrEqual(1e-5);

    for (let i = 0; i < 2; i += 1) {
      await muteBtn.click();
      await page.waitForTimeout(50);
    }
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');
    expect((await sampleAudioSignal(page, 450)).peak).toBeLessThanOrEqual(1e-5);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');
  });

  test('T2-F7-03: Boundary at exact 25% vs 26% altitude stall alarm activation', async ({
    page,
  }) => {
    await installAudioProbe(page);
    await installDeterministicClock(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await pauseBrowserClock(page);

    // 65 -> 50 -> 35%
    for (let i = 1; i <= 2; i += 1) {
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER, { clockActive: true });
      await expect.poll(() => readQuestionsAnswered(page)).toBe(i);
    }

    // Decay 15s -> 26% (strictly above 25%)
    await page.clock.runFor(15_000);
    const aboveStall = await readAltitude(page);
    expect(aboveStall.pct).toBeGreaterThan(25);
    expect(await isStallWarningActive(page)).toBe(false);

    await resetAudioActivity(page);
    await page.clock.runFor(600);
    const aboveActivity = await getAudioActivity(page);
    expect(aboveActivity.oscillatorStarts.length).toBe(0);

    // Decay 2.5s -> 24.5% (crosses <= 25%)
    await page.clock.runFor(2500);
    const inStall = await readAltitude(page);
    expect(inStall.pct).toBeLessThanOrEqual(25);
    expect(await isStallWarningActive(page)).toBe(true);

    await resetAudioActivity(page);
    await page.clock.runFor(600);
    const stallSig = await sampleAudioSignal(page, 450);
    const stallActivity = await getAudioActivity(page);
    expect(stallSig.isAudible).toBe(true);
    expect(stallActivity.oscillatorStarts.length).toBeGreaterThanOrEqual(1);
  });

  test('T2-F7-04: Stall alarm stops immediately upon reaching 0% crash landing', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const geminiMock = await installGeminiMock(page, { questionCount: 8 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    // 65 -> 50 -> 35 -> 20% (in stall)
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

    // 20 -> 5 -> 0% crash
    for (let i = 4; i <= 5; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      geminiMock.queueGradeResult({
        isCorrect: false,
        score: 0.1,
        feedback: 'Dive.',
        matchedConcepts: [],
        missingConcepts: ['lift'],
      });
      await submitAnswer(page, WRONG_GRAVITY_ANSWER);
      await page.waitForTimeout(80);
    }
    await expect(page.getByTestId('gameover-modal')).toBeVisible({ timeout: 10_000 });

    await page.waitForTimeout(400);
    await resetAudioActivity(page);
    const sig = await sampleAudioSignal(page, 450);
    const act = await getAudioActivity(page);
    expect(sig.peak).toBeLessThanOrEqual(1e-5);
    expect(act.oscillatorStarts.length).toBe(0);
  });

  test('T2-F7-05: Missing or corrupted localStorage mute value falls back safely to unmuted default', async ({
    page,
  }) => {
    await installAudioProbe(page);
    await installGeminiMock(page, { questionCount: 6 });
    await page.goto('./', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    const beforeKeys = await page.evaluate(() => ({ ...localStorage }));
    await page.getByTestId('mute-toggle').click();
    const afterKeys = await page.evaluate(() => ({ ...localStorage }));
    const changedKeys = Object.keys(afterKeys).filter((k) => afterKeys[k] !== beforeKeys[k]);
    expect(changedKeys.length).toBeGreaterThan(0);

    await page.evaluate((keys) => {
      for (const k of keys) {
        localStorage.setItem(k, 'corrupt_bool');
      }
    }, changedKeys);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'false');

    await uploadFixtureAndStartFlight(page, 'sample.txt');
    const sig = await sampleAudioSignal(page, 450);
    expect(sig.isAudible).toBe(true);
  });
});
