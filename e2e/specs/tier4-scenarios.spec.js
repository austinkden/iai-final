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
import { sampleCanvasBands, captureCanvasFrameDiff } from '../helpers/canvas-probe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');

const TEST_KEY = 'AIzaSyTestMockKey1234567890';
const BAD_KEY = 'AIzaSyInvalidMockKey0000000';
const GOOD_KEY = 'AIzaSyValidMockKey999999999';

const EXACT_ANSWER =
  'Faster airflow over the curved upper wing reduces static pressure while positive angle of attack deflects air downward creating lift.';
const TYPO_ANSWER = 'bernouli presure diferential over the wing and angle of atack generate lift';
const PARAPHRASE_ANSWER =
  'Air moves quicker above the curved wing so suction pulls it upward while tilting the wing pushes air down';
const RECOVERY_ANSWER =
  'In steady cruise flight lift balances weight and thrust balances drag while lowering the nose reduces angle of attack.';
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

async function dropFixtureFile(page, fileName, mimeType = 'application/pdf') {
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

function parseDurationSeconds(text) {
  const str = String(text || '').trim();
  const mmss = str.match(/(\d+):(\d{2})/);
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2]);
  const secMatch = str.match(/(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) return Number(secMatch[1]);
  const numMatch = str.match(/(\d+(?:\.\d+)?)/);
  return numMatch ? Number(numMatch[1]) : 0;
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

test.describe('Tier 4 — Real-World End-to-End Application Scenarios', () => {
  test('T4-01: First-time pilot onboarding & mixed conceptual flight (Desktop Light Mode)', async ({
    page,
  }) => {
    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 10,
      expectedDocumentSubstrings: ['Bernoulli', '7700'],
    });

    await page.goto('./');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(page.locator('header h1')).toContainText('Soar');
    await expect(page.getByTestId('upload-zone')).toBeVisible();

    await dismissApiKeyModalIfOpen(page);

    // Drag-and-drop sample.pdf without pre-saved key -> prompts API key modal -> saves TEST_KEY
    await dropFixtureFile(page, 'sample.pdf', 'application/pdf');
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    await saveApiKey(page, TEST_KEY);

    await waitForCockpitReady(page);
    const takeoffAlt = await readAltitudePct(page);
    expect(takeoffAlt).toBeGreaterThanOrEqual(62);
    expect(takeoffAlt).toBeLessThanOrEqual(66);
    await expect(page.getByTestId('hud-altitude')).toContainText('ft');

    const audioState = await getAudioState(page);
    expect(audioState.runningCount).toBeGreaterThanOrEqual(1);

    await resetAudioActivity(page);

    // Q1: exact conceptual answer -> combo 1.0x -> 1.25x
    await submitAnswer(page, EXACT_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.25, 2);
    expect(await readAltitudePct(page)).toBeGreaterThan(75);

    // Q2: minor typo -> combo 1.25x -> 1.5x
    await submitAnswer(page, TYPO_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.5, 2);

    // Q3: valid paraphrase -> combo 1.5x -> 1.75x (altitude capped <= 100%)
    await submitAnswer(page, PARAPHRASE_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.75, 2);
    expect(await readAltitudePct(page)).toBeLessThanOrEqual(100);

    // Q4: factually wrong -> dive & combo resets to 1.0x
    const preDiveAlt = await readAltitudePct(page);
    await submitAnswer(page, WRONG_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await readAltitudePct(page)).toBeLessThan(preDiveAlt);

    // Q5: recovery correct -> combo 1.0x -> 1.25x
    const preRecoveryAlt = await readAltitudePct(page);
    await submitAnswer(page, RECOVERY_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.25, 2);
    expect(await readAltitudePct(page)).toBeGreaterThan(preRecoveryAlt);

    const audioSample = await sampleAudioSignal(page, 450);
    const audioActivity = await getAudioActivity(page);
    expect(audioSample.isAudible).toBe(true);
    expect(audioActivity.oscillatorStarts.length).toBeGreaterThanOrEqual(2);

    // Reload page and confirm API key persists in localStorage
    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('api-key-modal')).toBeHidden();
    const persisted = await page.evaluate((key) =>
      Object.values(localStorage).some((val) => String(val).includes(key)),
      TEST_KEY
    );
    expect(persisted).toBe(true);

    gemini.assertNoContractViolations();
  });

  test.describe('T4-02: Mobile commuter flight under virtual keyboard, stall & recovery (Dark Mode)', () => {
    test.use({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      colorScheme: 'dark',
    });

    test('maintains dark M3 layout under 390x450 virtual keyboard and recovers cleanly from stall', async ({
      page,
    }) => {
      await installAudioProbe(page);
      const gemini = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        questionCount: 8,
        expectedDocumentSubstrings: ['Ailerons', 'elevator'],
      });

      await page.goto('./');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

      const hasOverflowInitial = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflowInitial).toBe(false);

      await saveApiKey(page, TEST_KEY);
      await uploadFixtureFile(page, 'sample.docx');
      await waitForCockpitReady(page);

      // Dive 3 times: 65% -> 50% -> 35% -> 20% (Stall)
      for (let i = 0; i < 3; i += 1) {
        await submitAnswer(page, WRONG_ANSWER);
      }

      expect(await readAltitudePct(page)).toBeLessThanOrEqual(25);
      expect(await isStallWarningActive(page)).toBe(true);

      const stallCanvasDiff = await captureCanvasFrameDiff(page, 160);
      expect(stallCanvasDiff.diff.isDifferent).toBe(true);

      const stallAudio = await sampleAudioSignal(page, 450);
      expect(stallAudio.isAudible).toBe(true);

      // Focus input and simulate virtual keyboard resize to 390x450
      await page.getByTestId('answer-input').focus();
      await page.setViewportSize({ width: 390, height: 450 });
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.visualViewport?.dispatchEvent(new Event('resize'));
      });

      const hasOverflowKeyboard = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflowKeyboard).toBe(false);

      await expect(page.getByTestId('answer-input')).toBeVisible();
      await expect(page.getByTestId('submit-answer')).toBeVisible();

      // Recover with typo-tolerant answer
      await submitAnswer(page, 'bernouli presure creates upward lift');
      expect(await readAltitudePct(page)).toBeGreaterThan(25);
      expect(await isStallWarningActive(page)).toBe(false);

      // Restore mobile viewport
      await page.setViewportSize({ width: 390, height: 844 });
      await page.evaluate(() => {
        window.dispatchEvent(new Event('resize'));
        window.visualViewport?.dispatchEvent(new Event('resize'));
      });
      const hasOverflowRestored = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth
      );
      expect(hasOverflowRestored).toBe(false);

      gemini.assertNoContractViolations();
    });
  });

  test.describe('T4-03: Transient API outage & key recovery mid-session', () => {
    test.use({ allowConsoleErrors: true });

    test('recovers from 401 key error and preserves typed answer & altitude during 1200ms 429 grading outage', async ({
      page,
    }) => {
      await installDeterministicClock(page);
      const gemini = await installGeminiMock(page, {
        invalidApiKeys: [BAD_KEY],
        questionCount: 6,
        expectedDocumentSubstrings: ['stall', 'hypoxia'],
      });

      await page.goto('./');
      await saveApiKey(page, BAD_KEY);
      await uploadFixtureFile(page, 'sample.md');

      // 401 error surfaced cleanly without crashing
      await expect(page.getByTestId('upload-error')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('upload-error')).not.toBeEmpty();

      // Update to GOOD_KEY and re-upload sample.md if still on upload zone
      await saveApiKey(page, GOOD_KEY);
      if (await page.getByTestId('upload-zone').isVisible().catch(() => false)) {
        await uploadFixtureFile(page, 'sample.md');
      }
      await waitForCockpitReady(page);

      const frozenTime = await page.evaluate(() => Date.now());
      await page.clock.pauseAt(frozenTime);

      // Fly ~8s so altitude decays to ~60.2%
      await page.clock.runFor(8000);
      const altAtSubmit = await readAltitudePct(page);
      expect(altAtSubmit).toBeGreaterThan(58);
      expect(altAtSubmit).toBeLessThan(63);

      // Script 429 outage with 1800ms latency so 900ms simulated clock run completes mid-flight
      gemini.queueError('429');
      gemini.setDelayMs(1800);

      const answerInput = page.getByTestId('answer-input');
      const submitBtn = page.getByTestId('submit-answer');
      await answerInput.fill(RECOVERY_ANSWER);
      await submitBtn.click();

      // Advance simulated clock 900ms while 429 request is still in-flight
      await expect(submitBtn).toBeDisabled();
      await page.clock.runFor(900);
      expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(altAtSubmit - 0.5);

      // Wait for 429 failure recovery: submit re-enables, answer is preserved, no -15% dive
      await expect(submitBtn).toBeEnabled({ timeout: 10_000 });
      await page.clock.runFor(100);
      expect(await answerInput.inputValue()).toBe(RECOVERY_ANSWER);
      expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(altAtSubmit - 1);

      // Retry without delay -> 200 OK climb (+15%)
      gemini.setDelayMs(0);
      await submitBtn.click();
      await expect(submitBtn).toBeEnabled({ timeout: 10_000 });
      await page.clock.runFor(100);

      expect(await readAltitudePct(page)).toBeGreaterThan(altAtSubmit + 10);
      gemini.assertNoContractViolations();
    });
  });

  test('T4-04: Silent study flight to crash landing & re-flight with new document', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 8,
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);

    // Mute BEFORE uploading and verify mute persists across reload
    const muteBtn = page.getByTestId('mute-toggle');
    await muteBtn.click();
    await expect(muteBtn).toHaveAttribute('aria-pressed', 'true');

    await page.reload({ waitUntil: 'networkidle' });
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'true');

    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);

    const frozenTime = await page.evaluate(() => Date.now());
    await page.clock.pauseAt(frozenTime);

    // Fly 6s -> distance > 0 NM and flightTimeSec >= 5s
    await page.clock.runFor(6000);
    expect(await readDistanceNm(page)).toBeGreaterThan(0);

    const mutedAudio = await sampleAudioSignal(page, 450);
    expect(mutedAudio.peak).toBeLessThanOrEqual(1e-5);

    // 5 wrong answers -> 0% crash
    for (let i = 0; i < 6; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      await submitAnswer(page, WRONG_ANSWER, { clockStepMs: 100 });
      if (i === 2) {
        const stallMuted = await sampleAudioSignal(page, 450);
        expect(stallMuted.peak).toBeLessThanOrEqual(1e-5);
      }
    }

    await expect(page.getByTestId('gameover-modal')).toBeVisible();
    await expect(page.getByTestId('gameover-questions')).toContainText('5');
    const goDistText = (await page.getByTestId('gameover-distance').textContent()) || '';
    const goTimeText = (await page.getByTestId('gameover-time').textContent()) || '';
    expect(parseFloat(goDistText.match(/(\d+(?:\.\d+)?)/)?.[1] || '0')).toBeGreaterThan(0);
    expect(parseDurationSeconds(goTimeText)).toBeGreaterThanOrEqual(5);

    // Unmute, click New Document, upload sample.md, verify reset & audible flight cues
    await page.getByTestId('mute-toggle').click();
    await expect(page.getByTestId('mute-toggle')).toHaveAttribute('aria-pressed', 'false');

    await page.getByTestId('new-document-button').click();
    await expect(page.getByTestId('upload-zone')).toBeVisible();

    await uploadFixtureFile(page, 'sample.md');
    await waitForCockpitReady(page);
    await page.clock.runFor(100);

    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(60);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await readDistanceNm(page)).toBeLessThan(0.1);

    const unmutedAudio = await sampleAudioSignal(page, 450);
    expect(unmutedAudio.isAudible).toBe(true);
    gemini.assertNoContractViolations();
  });

  test('T4-05: Endurance flight — 30-Q cap, anti-repeat cycling, max 2.5x combo & live theme toggle', async ({
    page,
  }) => {
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 35,
      expectedDocumentSubstrings: ['Bernoulli'],
    });

    await page.goto('./');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await saveApiKey(page, TEST_KEY);
    await uploadFixtureFile(page, 'sample.pdf');
    await waitForCockpitReady(page);

    const seenPrompts = [];
    const expectedCombos = [1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.5];

    for (let turn = 0; turn < 7; turn += 1) {
      const promptText = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
      expect(promptText.length).toBeGreaterThan(0);
      // Verify no disallowed MCQ or fill-in-the-blank patterns
      expect(promptText).not.toMatch(/A\)\s+.*B\)/);
      expect(promptText).not.toContain('_____');
      seenPrompts.push(promptText);

      if (turn === 4) {
        const lightCanvas = await sampleCanvasBands(page);
        await page.getByTestId('theme-toggle').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await page.waitForTimeout(100);
        const darkCanvas = await sampleCanvasBands(page);
        expect(darkCanvas.bands.sky.luminance).toBeLessThan(lightCanvas.bands.sky.luminance);
      }

      if (turn === 6) {
        // Turn 7: verify slow 1200ms grading response pauses decay & clamps altitude at 100%
        gemini.setDelayMs(1200);
        await page.getByTestId('answer-input').fill(EXACT_ANSWER);
        await page.getByTestId('submit-answer').click();
        await expect(page.getByTestId('submit-answer')).toBeDisabled();
        await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
        gemini.setDelayMs(0);
      } else {
        await submitAnswer(page, EXACT_ANSWER);
      }

      expect(await readComboMultiplier(page)).toBeCloseTo(expectedCombos[turn], 2);
      expect(await readAltitudePct(page)).toBeLessThanOrEqual(100);
    }

    // All 7 questions shown across turns must be unique (anti-repeat cycling)
    expect(new Set(seenPrompts).size).toBe(7);
    expect(await readAltitudePct(page)).toBe(100);
    await expect(page.getByTestId('hud-altitude')).toContainText('30,000');
    gemini.assertNoContractViolations();
  });

  test('T4-06: Production static GitHub Pages subpath (/soar/) full flight verification', async ({
    page,
  }) => {
    const subpathResponses = [];
    page.on('response', (res) => {
      try {
        const u = new URL(res.url());
        if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
          subpathResponses.push({ pathname: u.pathname, status: res.status() });
        }
      } catch {
        // ignore
      }
    });

    await installAudioProbe(page);
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 8,
      expectedDocumentSubstrings: ['Bernoulli', '7700'],
    });

    await page.goto('http://127.0.0.1:4173/soar/', { waitUntil: 'networkidle' });
    const nojekyllRes = await page.request.get('http://127.0.0.1:4173/soar/.nojekyll');
    expect(nojekyllRes.status()).toBe(200);

    await dismissApiKeyModalIfOpen(page);
    await uploadFixtureFile(page, 'sample.pdf');
    await expect(page.getByTestId('api-key-modal')).toBeVisible();
    await saveApiKey(page, TEST_KEY);

    await waitForCockpitReady(page);
    expect(gemini.getQGenCalls().length).toBe(1);

    // 1 correct answer -> ~80%, then wrong answers until crash landing
    await submitAnswer(page, EXACT_ANSWER);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(75);

    for (let i = 0; i < 8; i += 1) {
      if (await page.getByTestId('gameover-modal').isVisible().catch(() => false)) break;
      await submitAnswer(page, WRONG_ANSWER);
    }

    const gameOverModal = page.getByTestId('gameover-modal');
    await expect(gameOverModal).toBeVisible();
    await expect(page.getByTestId('gameover-questions')).not.toBeEmpty();

    await page.getByTestId('fly-again-button').click();
    await expect(gameOverModal).toBeHidden();
    await waitForCockpitReady(page);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(60);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);

    expect(
      subpathResponses.every((entry) => entry.pathname.startsWith('/soar/') && entry.status < 400)
    ).toBe(true);
    gemini.assertNoContractViolations();
  });

  test('T4-07: Negative upload resilience & rapid mid-flight document swap', async ({ page }) => {
    const gemini = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 6,
      expectedDocumentSubstrings: ['Newton'],
    });

    await page.goto('./');
    await saveApiKey(page, TEST_KEY);

    // 3 sequential negative uploads -> 0 Gemini calls, clear M3 alerts, upload zone remains usable
    for (const badFile of ['unsupported.png', 'empty.txt', 'corrupted.pdf']) {
      await uploadFixtureFile(page, badFile);
      await expect(page.getByTestId('upload-error')).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('upload-error')).not.toBeEmpty();
      await expect(page.getByTestId('upload-zone')).toBeVisible();
    }
    expect(gemini.getCalls().length).toBe(0);

    // Recover with valid sample.txt and fly 2 questions
    await uploadFixtureFile(page, 'sample.txt');
    await waitForCockpitReady(page);
    expect(gemini.getQGenCalls().length).toBe(1);

    await submitAnswer(page, RECOVERY_ANSWER);
    await submitAnswer(page, EXACT_ANSWER);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.5, 2);

    // Trigger New Document flow (mid-flight button if available, else crash -> New Document)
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
    gemini.setExpectedDocumentSubstrings(['stall', 'hypoxia']);
    await dropFixtureFile(page, 'sample.md', 'text/markdown');
    await waitForCockpitReady(page);

    expect(gemini.getQGenCalls().length).toBe(1);
    expect(await readAltitudePct(page)).toBeGreaterThanOrEqual(62);
    expect(await readAltitudePct(page)).toBeLessThanOrEqual(66);
    expect(await readComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await readDistanceNm(page)).toBeLessThan(0.1);
    gemini.assertNoContractViolations();
  });
});
