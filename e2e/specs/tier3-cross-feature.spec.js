import fs from 'node:fs';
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
  sampleCanvasBands,
  diffCanvasFrames,
  captureCanvasFrameDiff,
} from '../helpers/canvas-probe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');

const TEST_KEY = 'AIzaSyTestMockKey1234567890';
const BAD_KEY = 'AIzaSyInvalidMockKey0000000';
const GOOD_KEY = 'AIzaSyValidMockKey999999999';

const CORRECT_LIFT_ANSWER =
  'Faster airflow over the curved upper wing reduces static pressure while positive angle of attack deflects air downward creating lift.';
const CORRECT_PROPULSION_ANSWER =
  'A turbofan accelerates air rearward to generate forward thrust according to Newton third law.';
const CORRECT_ILS_ANSWER =
  'The ILS localizer gives lateral centerline guidance while the glideslope provides vertical descent guidance.';
const WRONG_ANSWER = 'Higher pressure on top of the wing creates lift';

function fixturePath(name) {
  return path.join(FIXTURES_DIR, name);
}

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

async function saveApiKey(page, key = TEST_KEY) {
  const modal = page.getByTestId('api-key-modal');
  if (!(await modal.isVisible().catch(() => false))) {
    await page.getByTestId('api-key-button').click();
    await expect(modal).toBeVisible();
  }
  await page.getByTestId('api-key-input').fill(key);
  await modal.getByRole('button', { name: /save/i }).click();
  await expect(modal).toBeHidden();
}

async function uploadFixtureFile(page, fileName) {
  await page.getByTestId('file-input').setInputFiles(fixturePath(fileName));
}

async function dropFixtureFile(page, fileName, mimeType = 'text/markdown') {
  const bytes = Array.from(fs.readFileSync(fixturePath(fileName)));
  const dataTransfer = await page.evaluateHandle(
    ({ rawBytes, name, type }) => {
      const dt = new DataTransfer();
      const file = new File([new Uint8Array(rawBytes)], name, { type });
      dt.items.add(file);
      return dt;
    },
    { rawBytes: bytes, name: fileName, type: mimeType }
  );
  const dropzone = page.getByTestId('upload-dropzone');
  await dropzone.dispatchEvent('dragenter', { dataTransfer });
  await dropzone.dispatchEvent('dragover', { dataTransfer });
  await dropzone.dispatchEvent('drop', { dataTransfer });
}

async function waitForCockpitReady(page) {
  await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('question-prompt')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
}

async function readAltitudePct(page) {
  const hudAlt = page.getByTestId('hud-altitude');
  const text = (await hudAlt.textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (match) {
    return Number(match[1]);
  }
  const ariaNow = await hudAlt.getAttribute('aria-valuenow');
  if (ariaNow !== null && ariaNow !== '') {
    return Number(ariaNow);
  }
  throw new Error(`Unable to parse altitude percentage from "${text}"`);
}

async function readComboMultiplier(page) {
  const text = (await page.getByTestId('hud-combo').textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Unable to parse combo multiplier from "${text}"`);
  }
  return Number(match[1]);
}

async function readDistanceNm(page) {
  const text = (await page.getByTestId('hud-distance').textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Unable to parse distance from "${text}"`);
  }
  return Number(match[1]);
}

async function isStallWarningActive(page) {
  const stall = page.getByTestId('stall-warning');
  const visible = await stall.isVisible().catch(() => false);
  if (!visible) return false;
  const activeAttr = await stall.getAttribute('data-active');
  return activeAttr !== 'false';
}

async function submitAnswer(page, answerText, { clockStepMs = 0 } = {}) {
  const input = page.getByTestId('answer-input');
  const submit = page.getByTestId('submit-answer');
  await input.fill(answerText);
  await submit.click();
  if (clockStepMs > 0) {
    await page.clock.runFor(clockStepMs);
  }
  const gameOverVisible = await page
    .getByTestId('gameover-modal')
    .isVisible()
    .catch(() => false);
  if (!gameOverVisible) {
    await expect(submit).toBeEnabled({ timeout: 10_000 });
  }
}

async function resolveCssColorRgb(page, cssValueOrSelector, isToken = true) {
  return page.evaluate(
    ({ target, tokenMode }) => {
      const probe = document.createElement('span');
      probe.style.position = 'fixed';
      probe.style.visibility = 'hidden';
      if (tokenMode) {
        probe.style.color = `var(${target})`;
      } else {
        const el = document.querySelector(target);
        probe.style.color = el ? getComputedStyle(el).backgroundColor : '';
      }
      document.body.appendChild(probe);
      const computed = getComputedStyle(probe).color;
      probe.remove();
      const match = computed.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i);
      if (!match) return null;
      const r = Number(match[1]);
      const g = Number(match[2]);
      const b = Number(match[3]);
      const lum = [r, g, b].map((c) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return {
        r,
        g,
        b,
        luminance: 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2],
        raw: computed,
      };
    },
    { target: cssValueOrSelector, tokenMode: isToken }
  );
}

test.describe('Tier 3 — Cross-Feature Pairwise Combinations', () => {
  test.describe('T3-01: F8 + F3 + F4 (PDF upload + Dark mode + Mobile 390x844)', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      colorScheme: 'dark',
    });

    test('loads Dark mode automatically, ingests multi-page PDF without worker errors, and renders cockpit with zero overflow', async ({
      page,
    }) => {
      const gemini = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        questionCount: 6,
        expectedDocumentSubstrings: ['Bernoulli', '7700'],
      });

      await page.goto('./');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');

      await saveApiKey(page, TEST_KEY);
      await uploadFixtureFile(page, 'sample.pdf');
      await waitForCockpitReady(page);

      await expect(page.getByTestId('flight-canvas')).toBeVisible();
      const canvasBox = await page.getByTestId('flight-canvas').boundingBox();
      expect(canvasBox).not.toBeNull();
      expect(canvasBox.width).toBeGreaterThan(0);
      expect(canvasBox.height).toBeGreaterThan(0);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);

      gemini.assertNoContractViolations();
      expect(gemini.getQGenCalls().length).toBe(1);
    });
  });

  test('T3-02: F5 + F7 + F6 (Climb combo + Tone.js audio + Canvas 2D banking)', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 6,
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);
    const initialAlt = await readAltitudePct(page);
    expect(initialAlt).toBeGreaterThanOrEqual(60);

    const cruiseCanvas = await sampleCanvasBands(page);
    await resetAudioActivity(page);

    await submitAnswer(page, CORRECT_LIFT_ANSWER);
    const afterAlt1 = await readAltitudePct(page);
    expect(afterAlt1).toBeGreaterThan(initialAlt + 10);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.25, 2);

    await resetAudioActivity(page);
    await submitAnswer(page, CORRECT_PROPULSION_ANSWER);

    // Sample Canvas immediately after 2nd climb for banking animation shift + WebAudio climb chime
    const climbCanvas = await sampleCanvasBands(page);
    const audioSample = await sampleAudioSignal(page, 450);
    const audioActivity = await getAudioActivity(page);

    const afterAlt2 = await readAltitudePct(page);
    expect(afterAlt2).toBeGreaterThan(afterAlt1);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.5, 2);

    expect(audioSample.isAudible).toBe(true);
    expect(audioActivity.oscillatorStarts.length).toBeGreaterThanOrEqual(2);

    const canvasDiff = diffCanvasFrames(cruiseCanvas, climbCanvas);
    expect(canvasDiff.isDifferent).toBe(true);
    gemini.assertNoContractViolations();
  });

  test.describe('T3-03: F4 + F7 + F10 (Virtual keyboard 390x450 + Stall alarm + Semantic typo)', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });

    test('triggers stall alarm, remains usable under 390x450 virtual keyboard, and recovers via typo-tolerant semantic grading', async ({
      page,
    }) => {
      await installAudioProbe(page);
      const gemini = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        questionCount: 8,
      });

      await page.goto('./');
      await saveApiKey(page, TEST_KEY);
      await uploadFixtureFile(page, 'sample.md');
      await waitForCockpitReady(page);

      // 3 wrong answers: 65% -> 50% -> 35% -> 20% (stall <= 25%)
      for (let i = 0; i < 3; i += 1) {
        await submitAnswer(page, WRONG_ANSWER);
      }

      expect(await readAltitudePct(page)).toBeLessThanOrEqual(25);
      expect(await isStallWarningActive(page)).toBe(true);

      await resetAudioActivity(page);
      const stallAudio = await sampleAudioSignal(page, 450);
      const stallActivity = await getAudioActivity(page);
      expect(stallAudio.isAudible).toBe(true);
      expect(stallActivity.oscillatorStarts.length).toBeGreaterThanOrEqual(1);

      // Focus input and simulate virtual keyboard shrink to 390x450
      await page.getByTestId('answer-input').focus();
      await page.setViewportSize({ width: 390, height: 450 });
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.visualViewport?.dispatchEvent(new Event('resize'));
      });

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);

      await expect(page.getByTestId('answer-input')).toBeVisible();
      await expect(page.getByTestId('submit-answer')).toBeVisible();

      await resetAudioActivity(page);
      await submitAnswer(page, 'bernouli presure creates upward lift');

      const recoveredAlt = await readAltitudePct(page);
      expect(recoveredAlt).toBeGreaterThan(25);
      expect(await isStallWarningActive(page)).toBe(false);

      const recoveryAudio = await sampleAudioSignal(page, 450);
      expect(recoveryAudio.isAudible).toBe(true);
      gemini.assertNoContractViolations();
    });
  });

  test('T3-04: F7 + F5/F11 (Master Mute + Crash Game Over + Restart + Reload)', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 8,
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);

    const muteBtn = page.getByTestId('mute-toggle');
    await muteBtn.click();
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');

    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    const cruiseAudio = await sampleAudioSignal(page, 450);
    expect(cruiseAudio.peak).toBeLessThanOrEqual(1e-5);

    // Answer wrong repeatedly until 0% crash
    for (let i = 0; i < 6; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      await submitAnswer(page, WRONG_ANSWER);
      if (i === 2) {
        // At stall threshold, confirm Master Mute keeps alarm silent
        const stallAudio = await sampleAudioSignal(page, 450);
        expect(stallAudio.peak).toBeLessThanOrEqual(1e-5);
      }
    }

    const gameOverModal = page.getByTestId('gameover-modal');
    await expect(gameOverModal).toBeVisible();
    await expect(page.getByTestId('gameover-questions')).toContainText('5');
    await expect(page.getByTestId('gameover-distance')).not.toBeEmpty();
    await expect(page.getByTestId('gameover-time')).not.toBeEmpty();

    await page.getByTestId('fly-again-button').click();
    await expect(gameOverModal).toBeHidden();
    await waitForCockpitReady(page);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(60);
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');

    const postRestartAudio = await sampleAudioSignal(page, 450);
    expect(postRestartAudio.peak).toBeLessThanOrEqual(1e-5);

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');
    await page.getByTestId('upload-zone').click();
    const postReloadAudio = await sampleAudioSignal(page, 450);
    expect(postReloadAudio.peak).toBeLessThanOrEqual(1e-5);
    gemini.assertNoContractViolations();
  });

  test('T3-05: F1 + F9 + F8 (GitHub Pages subpath /soar/ + localStorage API key + DOCX reload)', async ({
    page,
  }) => {
    const sameOriginUrls = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
          sameOriginUrls.push({ pathname: u.pathname, status: res.status() });
        }
      } catch {
        // ignore
      }
    });

    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 5,
      expectedDocumentSubstrings: ['Ailerons', 'flaps'],
    });

    await page.goto('http://127.0.0.1:4173/soar/', { waitUntil: 'networkidle' });
    await dismissApiKeyModalIfOpen(page);

    await uploadFixtureFile(page, 'sample.docx');
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    await saveApiKey(page, TEST_KEY);

    await waitForCockpitReady(page);
    expect(gemini.getQGenCalls().length).toBe(1);

    // Reload under /soar/ and re-upload DOCX; stored key must skip modal
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('api-key-modal')).toBeHidden();
    await uploadFixtureFile(page, 'sample.docx');
    await waitForCockpitReady(page);

    expect(gemini.getQGenCalls().length).toBe(2);
    expect(
      sameOriginUrls.every((entry) => entry.pathname.startsWith('/soar/') && entry.status < 400)
    ).toBe(true);
    gemini.assertNoContractViolations();
  });

  test('T3-06: F2 + F11 (M3 #8859ff Light/Dark tokens + Large Top App Bar + Floating-Label validation)', async ({
    page,
  }) => {
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 5,
    });

    await page.goto('./');
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('header h1')).toContainText('Soar');

    const lightPrimary = await resolveCssColorRgb(page, '--md-sys-color-primary', true);
    expect(lightPrimary).not.toBeNull();
    expect(lightPrimary.b).toBeGreaterThan(lightPrimary.r);
    expect(lightPrimary.b).toBeGreaterThan(lightPrimary.g);

    const lightSurface = await resolveCssColorRgb(page, '--md-sys-color-surface', true);
    expect(lightSurface.luminance).toBeGreaterThan(0.5);

    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    // Trigger empty submit validation error in Light mode
    await page.getByTestId('submit-answer').click();
    const answerInput = page.getByTestId('answer-input');
    const isInvalid = await answerInput.getAttribute('aria-invalid');
    const feedbackVisible = await page
      .getByTestId('answer-feedback')
      .isVisible()
      .catch(() => false);
    expect(isInvalid === 'true' || feedbackVisible).toBe(true);

    // Toggle to Dark mode while validation error is visible
    await page.getByTestId('theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const darkSurface = await resolveCssColorRgb(page, '--md-sys-color-surface', true);
    const darkError = await resolveCssColorRgb(page, '--md-sys-color-error', true);
    expect(darkSurface.luminance).toBeLessThan(0.2);
    expect(darkError).not.toBeNull();
    expect(darkError.r).toBeGreaterThan(darkError.b);

    // Type valid answer and submit cleanly
    const altBefore = await readAltitudePct(page);
    await submitAnswer(page, CORRECT_PROPULSION_ANSWER);
    expect(await readAltitudePct(page)).toBeGreaterThan(altBefore);
    gemini.assertNoContractViolations();
  });

  test.describe('T3-07: F9 + F8 + F10 (API key 401 recovery + MD drag-and-drop + Paraphrase)', () => {
    test.use({ allowConsoleErrors: true });

    test('recovers cleanly from 401 invalid key after Markdown drag-and-drop and accepts paraphrased answer', async ({
      page,
    }) => {
      const gemini = await installGeminiMock(page, {
        invalidApiKeys: [BAD_KEY],
        questionCount: 5,
        expectedDocumentSubstrings: ['stall', 'hypoxia'],
      });

      await page.goto('./');
      await dismissApiKeyModalIfOpen(page);

      // Drag-and-drop sample.md onto upload dropzone -> enter BAD_KEY -> 401 error
      await dropFixtureFile(page, 'sample.md', 'text/markdown');
      await expect(page.getByTestId('api-key-modal')).toBeVisible();
      await saveApiKey(page, BAD_KEY);

      await expect(page.getByTestId('upload-error')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('upload-error')).not.toBeEmpty();

      // Correct key to GOOD_KEY and re-trigger upload if still on upload zone
      await saveApiKey(page, GOOD_KEY);
      if (await page.getByTestId('upload-zone').isVisible().catch(() => false)) {
        await dropFixtureFile(page, 'sample.md', 'text/markdown');
      }
      await waitForCockpitReady(page);

      const altBefore = await readAltitudePct(page);
      await submitAnswer(
        page,
        'Air moves quicker above the curved wing so suction pulls it upward while tilting the wing pushes air down'
      );
      expect(await readAltitudePct(page)).toBeGreaterThan(altBefore + 10);

      gemini.assertNoContractViolations();
      const qgenKeys = gemini.getQGenCalls().map((c) => c.apiKey);
      expect(qgenKeys).toEqual([BAD_KEY, GOOD_KEY]);
    });
  });

  test('T3-08: F6 + F5 + F11 (Canvas 2D stall buffet + altitude-reactive sky/terrain + HUD stall marker)', async ({
    page,
  }) => {
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 8,
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    // Climb to ~80% high altitude
    await submitAnswer(page, CORRECT_LIFT_ANSWER);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(76);
    const highAltitudeCanvas = await sampleCanvasBands(page);

    // Dive into stall <= 20% (4 wrong answers: ~80 -> 65 -> 50 -> 35 -> 20)
    for (let i = 0; i < 4; i += 1) {
      await submitAnswer(page, WRONG_ANSWER);
    }

    expect(await readAltitudePct(page)).toBeLessThanOrEqual(25);
    expect(await isStallWarningActive(page)).toBe(true);

    const stallFrames = await captureCanvasFrameDiff(page, 160);
    expect(stallFrames.diff.isDifferent).toBe(true);

    const altitudePaletteDiff = diffCanvasFrames(highAltitudeCanvas, stallFrames.before);
    expect(altitudePaletteDiff.isDifferent).toBe(true);
    gemini.assertNoContractViolations();
  });

  test('T3-09: F10 + F5 + F7 (Slow 1500ms grading fetch + Altitude decay pause + ATC mic click)', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 6,
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    const frozenTime = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(frozenTime);

    // 2 wrong answers -> 65% -> 50% -> 35%
    await submitAnswer(page, WRONG_ANSWER, { clockStepMs: 100 });
    await submitAnswer(page, WRONG_ANSWER, { clockStepMs: 100 });

    // Advance 13.5s -> -8.1% decay -> ~26.9% (just above 25% stall threshold)
    await page.clock.runFor(13_500);
    const altBeforeSubmit = await readAltitudePct(page);
    expect(altBeforeSubmit).toBeGreaterThan(25.2);
    expect(altBeforeSubmit).toBeLessThan(29);
    expect(await isStallWarningActive(page)).toBe(false);

    const q1Prompt = await page.getByTestId('question-prompt').textContent();

    // Inject 2000ms grading latency so 1200ms simulated clock run completes mid-flight
    gemini.setDelayMs(2000);
    await resetAudioActivity(page);

    await page.getByTestId('answer-input').fill(CORRECT_PROPULSION_ANSWER);
    await page.getByTestId('submit-answer').click();

    // While fetch is in-flight, advance simulated flight clock by 1200ms
    await expect(page.getByTestId('submit-answer')).toBeDisabled();
    await page.clock.runFor(1200);

    // Passive decay must stay paused during evaluating -> no drop into <=25% stall
    const altDuringFetch = await readAltitudePct(page);
    expect(altDuringFetch).toBeGreaterThan(25.2);
    expect(await isStallWarningActive(page)).toBe(false);

    // Wait for delayed response to resolve and advance RAF slightly
    await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
    await page.clock.runFor(100);

    const q2Prompt = await page.getByTestId('question-prompt').textContent();
    expect(q2Prompt).not.toBe(q1Prompt);
    expect(await readAltitudePct(page)).toBeGreaterThan(38);

    const audioSample = await sampleAudioSignal(page, 450);
    const audioActivity = await getAudioActivity(page);
    expect(audioSample.isAudible).toBe(true);
    expect(
      audioActivity.oscillatorStarts.length + audioActivity.bufferSourceStarts.length
    ).toBeGreaterThanOrEqual(1);
    gemini.assertNoContractViolations();
  });

  test.describe('T3-10: F3 + F6 + F11 (Live OS prefers-color-scheme change + Canvas re-theme + Top App Bar sync)', () => {
    test.use({ colorScheme: 'light' });

    test('reacts dynamically to OS colorScheme change mid-flight without clicking toggle', async ({
      page,
    }) => {
      const gemini = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        questionCount: 5,
      });

      await page.goto('./');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await saveApiKey(page, TEST_KEY);
      await uploadFixtureFile(page, 'sample.txt');
      await waitForCockpitReady(page);

      const lightHeaderBg = await resolveCssColorRgb(page, 'header', false);
      const lightCanvas = await sampleCanvasBands(page);

      await page.emulateMedia({ colorScheme: 'dark' });
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.getByTestId('theme-toggle')).toHaveAttribute('aria-pressed', 'true');
      await page.waitForTimeout(100);

      const darkHeaderBg = await resolveCssColorRgb(page, 'header', false);
      const darkCanvas = await sampleCanvasBands(page);

      expect(darkHeaderBg.luminance).toBeLessThan(lightHeaderBg.luminance);
      expect(diffCanvasFrames(lightCanvas, darkCanvas).isDifferent).toBe(true);
      expect(darkCanvas.bands.sky.luminance).toBeLessThan(lightCanvas.bands.sky.luminance);
      gemini.assertNoContractViolations();
    });
  });

  test('T3-11: F8 + F9 + F5 (Sequential multi-format swap TXT -> PDF + queue & telemetry reset)', async ({
    page,
  }) => {
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 6,
      expectedDocumentSubstrings: ['Newton'],
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    // Build streak & distance
    await submitAnswer(page, CORRECT_PROPULSION_ANSWER);
    await submitAnswer(page, CORRECT_ILS_ANSWER);
    await page.waitForTimeout(300);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.5, 2);
    expect(await readDistanceNm(page)).toBeGreaterThan(0);

    // Swap to PDF via mid-flight new-document button if present, otherwise crash -> New Document
    const midFlightNewDoc = page.locator('[data-testid="new-document-button"]:visible').first();
    if (await midFlightNewDoc.isVisible().catch(() => false)) {
      await midFlightNewDoc.click();
    } else {
      for (let i = 0; i < 8; i += 1) {
        if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
        await submitAnswer(page, WRONG_ANSWER);
      }
      await expect(page.getByTestId('gameover-modal')).toBeVisible();
      await page.getByTestId('new-document-button').click();
    }

    await expect(page.getByTestId('upload-zone')).toBeVisible();

    gemini.clearCalls();
    gemini.setExpectedDocumentSubstrings(['Bernoulli', '7700']);
    await uploadFixtureFile(page, 'sample.pdf');
    await waitForCockpitReady(page);

    expect(gemini.getQGenCalls().length).toBe(1);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(62);
    expect(await readAltitudePct(page)).toBeLessThanOrEqual(66);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await readDistanceNm(page)).toBeLessThan(0.1);
    gemini.assertNoContractViolations();
  });

  test.describe('T3-12: F4 + F11 (Mobile 360x640 touch target audit + Game Over modal scrollability & dismiss)', () => {
    test.use({
      viewport: { width: 360, height: 640 },
      hasTouch: true,
      isMobile: true,
    });

    test('enforces >=44x44 touch targets and renders scrollable/dismissible Game Over modal with zero overflow', async ({
      page,
    }) => {
      const gemini = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        questionCount: 8,
      });

      await page.goto('./');
      await saveApiKey(page, TEST_KEY);

      for (const testId of ['theme-toggle', 'mute-toggle', 'api-key-button']) {
        const box = await page.getByTestId(testId).boundingBox();
        expect(box).not.toBeNull();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      await uploadFixtureFile(page, 'sample.txt');
      await waitForCockpitReady(page);

      const submitBox = await page.getByTestId('submit-answer').boundingBox();
      expect(submitBox).not.toBeNull();
      expect(submitBox.width).toBeGreaterThanOrEqual(44);
      expect(submitBox.height).toBeGreaterThanOrEqual(44);

      for (let i = 0; i < 6; i += 1) {
        if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
        await submitAnswer(page, WRONG_ANSWER);
      }

      const gameOverModal = page.getByTestId('gameover-modal');
      await expect(gameOverModal).toBeVisible();

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(overflow).toBe(false);

      const flyAgainBtn = page.getByTestId('fly-again-button');
      const newDocBtn = page.getByTestId('new-document-button');
      for (const btn of [flyAgainBtn, newDocBtn]) {
        const box = await btn.boundingBox();
        expect(box).not.toBeNull();
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
      }

      await flyAgainBtn.scrollIntoViewIfNeeded();
      await flyAgainBtn.click();
      await expect(gameOverModal).toBeHidden();
      await waitForCockpitReady(page);
      expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(60);
      gemini.assertNoContractViolations();
    });
  });
});
