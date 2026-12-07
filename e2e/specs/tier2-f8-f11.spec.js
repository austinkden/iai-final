import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, installDeterministicClock } from '../helpers/test-base.js';
import { installGeminiMock } from '../helpers/gemini-mock.js';
import { sampleCanvasBands } from '../helpers/canvas-probe.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIXTURES_DIR = path.resolve(__dirname, '..', 'fixtures');

const TEST_KEY = 'AIzaSyTestMockKey1234567890';
const CORRECT_LIFT_ANSWER =
  'Lower static pressure above the wing and downward air deflection create lift';
const WRONG_ANSWER = 'Higher pressure on top of the wing creates lift';

function fixturePath(name) {
  return path.join(FIXTURES_DIR, name);
}

async function dismissApiKeyModalIfOpen(page) {
  const modal = page.getByTestId('api-key-modal');
  if (await modal.isVisible()) {
    const cancelBtn = modal.getByRole('button', { name: /cancel|close/i });
    if ((await cancelBtn.count()) > 0) {
      await cancelBtn.first().click();
    } else {
      await page.keyboard.press('Escape');
    }
    await expect(modal).toBeHidden();
  }
}

async function seedApiKeyViaUi(page, apiKey = TEST_KEY) {
  const modal = page.getByTestId('api-key-modal');
  if (!(await modal.isVisible())) {
    await page.getByTestId('api-key-button').click();
    await expect(modal).toBeVisible();
  }
  await page.getByTestId('api-key-input').fill(apiKey);
  await modal.getByRole('button', { name: /save/i }).click();
  await expect(modal).toBeHidden();
}

async function uploadFixtureAndStartFlight(page, fileName) {
  await page.getByTestId('file-input').setInputFiles(fixturePath(fileName));
  await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
}

async function getAltitudePct(page) {
  const hudAlt = page.getByTestId('hud-altitude');
  const text = (await hudAlt.textContent()) || '';
  const pctMatch = text.match(/(\d+(?:\.\d+)?)\s*%/);
  if (pctMatch) {
    return parseFloat(pctMatch[1]);
  }
  const ariaVal = await hudAlt.getAttribute('aria-valuenow');
  if (ariaVal !== null) {
    return parseFloat(ariaVal);
  }
  const meter = hudAlt.locator('[aria-valuenow]').first();
  if ((await meter.count()) > 0) {
    const nestedVal = await meter.getAttribute('aria-valuenow');
    if (nestedVal !== null) return parseFloat(nestedVal);
  }
  throw new Error(`Unable to parse altitude percentage from "${text}"`);
}

async function getAltitudeFt(page) {
  const text = (await page.getByTestId('hud-altitude').textContent()) || '';
  const ftMatch = text.match(/([\d,]+(?:\.\d+)?)\s*ft/i);
  if (!ftMatch) {
    throw new Error(`Unable to parse altitude ft from "${text}"`);
  }
  return parseFloat(ftMatch[1].replace(/,/g, ''));
}

async function getComboMultiplier(page) {
  const text = (await page.getByTestId('hud-combo').textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Unable to parse combo multiplier from "${text}"`);
  }
  return parseFloat(match[1]);
}

async function getQuestionsAnswered(page) {
  const text = (await page.getByTestId('hud-questions-answered').textContent()) || '';
  const match = text.match(/(\d+)/);
  if (!match) {
    throw new Error(`Unable to parse questions answered from "${text}"`);
  }
  return parseInt(match[1], 10);
}

async function getDistanceNm(locator) {
  const text = (await locator.textContent()) || '';
  const match = text.match(/(\d+(?:\.\d+)?)/);
  if (!match) {
    throw new Error(`Unable to parse distance NM from "${text}"`);
  }
  return parseFloat(match[1]);
}

function parseTimeSeconds(text) {
  const clean = String(text || '').trim();
  const mmss = clean.match(/(\d+)\s*:\s*(\d{1,2})/);
  if (mmss) {
    return parseInt(mmss[1], 10) * 60 + parseInt(mmss[2], 10);
  }
  const secMatch = clean.match(/(\d+(?:\.\d+)?)\s*s/i);
  if (secMatch) {
    return parseFloat(secMatch[1]);
  }
  const numMatch = clean.match(/(\d+(?:\.\d+)?)/);
  if (numMatch) {
    return parseFloat(numMatch[1]);
  }
  throw new Error(`Unable to parse flight time from "${clean}"`);
}

async function submitAnswer(page, text, { useClock = false } = {}) {
  const input = page.getByTestId('answer-input');
  const submitBtn = page.getByTestId('submit-answer');
  await expect(input).toBeEnabled();
  await input.fill(text);
  await submitBtn.click();
  if (useClock) {
    await page.clock.runFor(100);
  }
  await expect
    .poll(
      async () => {
        const gameOverVisible = await page.getByTestId('gameover-modal').isVisible();
        if (gameOverVisible) return true;
        return submitBtn.isEnabled();
      },
      { timeout: 10_000 }
    )
    .toBe(true);
  if (useClock) {
    await page.clock.runFor(100);
  }
}

async function storageContainsValue(page, targetValue) {
  return page.evaluate((val) => {
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      const v = k ? localStorage.getItem(k) : '';
      if (v && v.includes(val)) return true;
    }
    return false;
  }, targetValue);
}

async function clickRetryIfPresent(page, fallbackFileName = 'sample.txt') {
  const retryBtn = page.getByRole('button', { name: /retry|try again/i });
  if ((await retryBtn.count()) > 0 && (await retryBtn.first().isVisible())) {
    await retryBtn.first().click();
  } else {
    await page.getByTestId('file-input').setInputFiles(fixturePath(fallbackFileName));
  }
}

// ---------------------------------------------------------------------------
// Feature F8: Client-Side rich_multi Document Ingestion (Tier 2: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 2 — F8: Document Ingestion Boundary & Corner Cases', () => {
  test('T2-F8-01: Zero-byte empty file (empty.txt) rejected gracefully without API call', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('empty.txt'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible();
    await expect(uploadError).toHaveAttribute('role', 'alert');
    await expect(uploadError).toContainText(/empty|0\s*bytes|no content/i);
    await expect(page.getByTestId('upload-zone')).toBeVisible();
    await expect(page.getByTestId('cockpit-hud')).toBeHidden();
    expect(mock.getCalls().length).toBe(0);
  });

  test('T2-F8-02: Whitespace-only text/Markdown file (whitespace.md) rejected as NO_TEXT_EXTRACTED', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('whitespace.md'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible();
    await expect(uploadError).toContainText(/no.*text|empty|whitespace|readable/i);
    expect(mock.getCalls().length).toBe(0);

    // User can immediately upload a valid file afterward
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    expect(mock.getQGenCalls().length).toBe(1);
  });

  test('T2-F8-03: Image-only / blank PDF (image-only.pdf) handled gracefully without crash', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('image-only.pdf'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    await expect(uploadError).toContainText(/no.*text|extract|readable|scanned|empty/i);
    await expect(page.getByTestId('cockpit-hud')).toBeHidden();
    expect(mock.getCalls().length).toBe(0);
  });

  test('T2-F8-04: Corrupted binary disguised as .pdf and .docx rejected cleanly without stack traces', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    const uploadError = page.getByTestId('upload-error');

    await page.getByTestId('file-input').setInputFiles(fixturePath('corrupted.pdf'));
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    const pdfErrText = (await uploadError.textContent()) || '';
    expect(pdfErrText.trim().length).toBeGreaterThan(5);
    expect(pdfErrText).not.toMatch(/at\s+\w+\s*\(.*:\d+:\d+\)/);

    await page.getByTestId('file-input').setInputFiles(fixturePath('corrupted.docx'));
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    const docxErrText = (await uploadError.textContent()) || '';
    expect(docxErrText.trim().length).toBeGreaterThan(5);
    expect(docxErrText).not.toMatch(/at\s+\w+\s*\(.*:\d+:\d+\)/);

    await expect(page.getByTestId('cockpit-hud')).toBeHidden();
    expect(mock.getCalls().length).toBe(0);
  });

  test('T2-F8-05: Uppercase extensions (.TXT, .MD) are accepted case-insensitively', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: ['turbofan jet engine'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    const txtBuffer = fs.readFileSync(fixturePath('sample.txt'));
    await page.getByTestId('file-input').setInputFiles({
      name: 'MANUAL.TXT',
      mimeType: 'text/plain',
      buffer: txtBuffer,
    });

    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T2-F8-06: Oversized file (oversized.txt) rejected cleanly and recovers on valid upload', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('oversized.txt'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    await expect(uploadError).toContainText(/large|size|limit|mb/i);
    expect(mock.getCalls().length).toBe(0);

    await uploadFixtureAndStartFlight(page, 'sample.txt');
    expect(mock.getQGenCalls().length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Feature F9: Question Generation & client_key Modal (Tier 2: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 2 — F9: Question Generation & Modal Boundary Cases', () => {
  test('T2-F9-01: Server returns > 30 questions (35): client enforces hard cap of 30 questions', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY, questionCount: 35 });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const seenPrompts = new Set();
    for (let turn = 0; turn < 31; turn += 1) {
      const promptText = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
      expect(promptText.length).toBeGreaterThan(10);
      seenPrompts.add(promptText);
      await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    }

    expect(seenPrompts.size).toBeLessThanOrEqual(30);
    expect(seenPrompts.size).toBeGreaterThanOrEqual(2);
  });

  test('T2-F9-02: Client filters out disallowed MCQ (A/B/C) and one-word fill-in (_____) items returned by AI', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      questionCount: 2,
      includeDisallowedPatterns: true,
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const observedPrompts = new Set();
    for (let turn = 0; turn < 4; turn += 1) {
      const promptText = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
      expect(promptText).not.toMatch(/\bA\)\s*Drag\b/i);
      expect(promptText).not.toMatch(/_____/);
      observedPrompts.add(promptText);
      await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    }

    expect(observedPrompts.size).toBeLessThanOrEqual(2);
    expect(observedPrompts.size).toBeGreaterThanOrEqual(1);
  });

  test('T2-F9-03: Empty / whitespace-only API key rejected in client_key modal', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page);

    await page.goto('./');
    const modal = page.getByTestId('api-key-modal');
    if (!(await modal.isVisible())) {
      await page.getByTestId('api-key-button').click();
      await expect(modal).toBeVisible();
    }

    const input = page.getByTestId('api-key-input');
    await input.fill('   ');
    await modal.getByRole('button', { name: /save/i }).click();

    await expect(modal).toBeVisible();
    const apiKeyError = page.getByTestId('api-key-error');
    const errorVisibleOrInvalid =
      (await apiKeyError.isVisible()) || (await input.getAttribute('aria-invalid')) === 'true';
    expect(errorVisibleOrInvalid).toBe(true);
    expect(await storageContainsValue(page, '   ')).toBe(false);
    expect(mock.getCalls().length).toBe(0);

    await dismissApiKeyModalIfOpen(page);
    await expect(modal).toBeHidden();
  });

  test('T2-F9-04: Malformed JSON or empty candidates from Gemini 200 OK handled gracefully', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      errorQueue: ['malformed-json', 'empty-candidates'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    // Call #1 -> malformed-json
    await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('cockpit-hud')).toBeHidden();

    // Call #2 -> empty-candidates
    await clickRetryIfPresent(page, 'sample.txt');
    await expect(uploadError).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId('cockpit-hud')).toBeHidden();

    // Call #3 -> valid recovery
    await clickRetryIfPresent(page, 'sample.txt');
    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    expect(mock.getQGenCalls().length).toBe(3);
  });

  test('T2-F9-05: Single-question document (1 valid question) cycles cleanly without undefined prompt crash', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY, questionCount: 1 });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const q1 = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
    expect(q1.length).toBeGreaterThan(10);
    expect(q1.toLowerCase()).not.toContain('undefined');

    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    expect(await getAltitudePct(page)).toBeCloseTo(80, 0);

    const q2 = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
    expect(q2).toBe(q1);

    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    expect(await getAltitudePct(page)).toBeGreaterThan(95);
  });

  test('T2-F9-06: Password masking and keyboard Escape / focus handling on M3 client_key modal', async ({
    page,
  }) => {
    await page.goto('./');
    await dismissApiKeyModalIfOpen(page);

    const settingsBtn = page.getByTestId('api-key-button');
    await settingsBtn.focus();
    await settingsBtn.click();

    const modal = page.getByTestId('api-key-modal');
    await expect(modal).toBeVisible();

    const input = page.getByTestId('api-key-input');
    await expect(input).toHaveAttribute('type', 'password');
    await input.fill(TEST_KEY);

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    expect(await storageContainsValue(page, TEST_KEY)).toBe(false);

    const activeInsideModal = await page.evaluate(() => {
      const m = document.querySelector('[data-testid="api-key-modal"]');
      return m ? m.contains(document.activeElement) : false;
    });
    expect(activeInsideModal).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Feature F10: semantic_llm Natural-Language Grading (Tier 2: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 2 — F10: semantic_llm Grading Boundary Cases', () => {
  test('T2-F10-01: Rapid double-submit fires exactly one grading request', async ({ page }) => {
    await installDeterministicClock(page);
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      delayMs: 500,
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    await page.getByTestId('answer-input').fill(CORRECT_LIFT_ANSWER);

    // Trigger rapid double-click / double-submit within same frame
    await page.evaluate(() => {
      const btn = document.querySelector('[data-testid="submit-answer"]');
      const form = document.querySelector('[data-testid="answer-form"]');
      btn?.click();
      btn?.click();
      if (form && typeof form.requestSubmit === 'function') {
        try {
          form.requestSubmit();
        } catch {
          // Ignore if already disabled/blocked
        }
      }
    });

    await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
    await page.clock.runFor(100);

    expect(mock.getGradeCalls().length).toBe(1);
    expect(await getAltitudePct(page)).toBeCloseTo(80, 0);
    expect(await getQuestionsAnswered(page)).toBe(1);
  });

  test.describe('F10 Grading Error Recovery (500/429)', () => {
    test.use({ allowConsoleErrors: true });

    test('T2-F10-02: Grading API 500 failure preserves typed answer and recovers without unfair dive', async ({
      page,
    }) => {
      await installDeterministicClock(page);
      const mock = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        errorQueue: ['500'],
      });

      await page.goto('./');
      await seedApiKeyViaUi(page);
      await uploadFixtureAndStartFlight(page, 'sample.txt');
      await page.clock.pauseAt(Date.now());

      const altBefore = await getAltitudePct(page);
      const input = page.getByTestId('answer-input');
      await input.fill(CORRECT_LIFT_ANSWER);
      await page.getByTestId('submit-answer').click();

      await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
      await page.clock.runFor(100);

      // Altitude must not take a -15% wrong-answer penalty on API error
      expect(await getAltitudePct(page)).toBeGreaterThanOrEqual(altBefore - 1);
      await expect(page.getByTestId('answer-feedback')).toBeVisible();

      // Re-submit succeeds (preserving typed value or re-filling if needed)
      if ((await input.inputValue()).trim() === '') {
        await input.fill(CORRECT_LIFT_ANSWER);
      }
      await page.getByTestId('submit-answer').click();
      await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
      await page.clock.runFor(100);

      expect(mock.getGradeCalls().length).toBe(2);
      expect(await getAltitudePct(page)).toBeGreaterThanOrEqual(altBefore + 14);
      expect(await getQuestionsAnswered(page)).toBe(1);
    });
  });

  test('T2-F10-03: Very long natural-language answer (> 1000 chars) and Unicode/punctuation handled cleanly', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    const fillerClause =
      'Faster airflow over the cambered upper wing surface reduces static pressure relative to the lower surface while positive angle of attack produces downward deflection and upward lift — café / Bernoulli’s “lift” principle. ';
    const longUnicodeAnswer = fillerClause.repeat(6);
    expect(longUnicodeAnswer.length).toBeGreaterThan(1000);

    await submitAnswer(page, longUnicodeAnswer);

    const gradeCalls = mock.getGradeCalls();
    expect(gradeCalls.length).toBe(1);
    expect(gradeCalls[0].promptText).toContain('café');
    expect(gradeCalls[0].promptText).toContain('Bernoulli’s');
    expect(gradeCalls[0].promptText).toContain('—');
    await expect(page.getByTestId('answer-feedback')).toBeVisible();

    const hasOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth
    );
    expect(hasOverflow).toBe(false);
  });

  test('T2-F10-04: Malformed JSON response during grading recovers cleanly without corrupting flight state', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      errorQueue: ['malformed-json'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const input = page.getByTestId('answer-input');
    await input.fill(CORRECT_LIFT_ANSWER);
    await page.getByTestId('submit-answer').click();

    await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 10_000 });
    await page.clock.runFor(100);

    const alt = await getAltitudePct(page);
    expect(Number.isFinite(alt)).toBe(true);
    expect(alt).toBeGreaterThan(0);
    expect(alt).toBeLessThanOrEqual(100);
    await expect(page.getByTestId('answer-feedback')).toBeVisible();

    // Verify next submission works cleanly
    if ((await input.inputValue()).trim() === '') {
      await input.fill(CORRECT_LIFT_ANSWER);
    }
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    expect(await getAltitudePct(page)).toBeGreaterThan(75);
  });

  test('T2-F10-05: Climb ceiling clamped at 100% (30,000 ft) when answering correctly near top altitude', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // 65% + 15% = 80% -> + 18.75% = 98.75% -> + 22.5% -> clamped at 100%
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });

    expect(await getAltitudePct(page)).toBe(100);
    expect(await getAltitudeFt(page)).toBe(30000);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.75, 2);
  });

  test('T2-F10-06: Combo multiplier caps at 2.5x across 8+ consecutive correct answers', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const expectedCombos = [1.25, 1.5, 1.75, 2.0, 2.25, 2.5, 2.5, 2.5];
    for (let i = 0; i < expectedCombos.length; i += 1) {
      await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
      expect(await getComboMultiplier(page)).toBeCloseTo(expectedCombos[i], 2);
    }
  });
});

// ---------------------------------------------------------------------------
// Feature F11: Top App Bar, Cockpit HUD, Text Field & Game Over (Tier 2: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 2 — F11: HUD, Mobile Viewport & Theme Boundary Cases', () => {
  test('T2-F11-01: Mobile portrait 360x640 responsive layout with zero horizontal overflow and >= 44x44px targets', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 });
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');

    // Check API key modal at 360x640
    const modal = page.getByTestId('api-key-modal');
    if (!(await modal.isVisible())) {
      await page.getByTestId('api-key-button').click();
      await expect(modal).toBeVisible();
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    const keyFontSize = await page
      .getByTestId('api-key-input')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(keyFontSize).toBeGreaterThanOrEqual(16);
    await seedApiKeyViaUi(page);

    // Check Upload Zone at 360x640
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    for (const id of ['theme-toggle', 'mute-toggle', 'api-key-button']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box).not.toBeNull();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }

    // Check Cockpit HUD + Answer Field at 360x640
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);

    const answerFontSize = await page
      .getByTestId('answer-input')
      .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    expect(answerFontSize).toBeGreaterThanOrEqual(16);
    const submitBox = await page.getByTestId('submit-answer').boundingBox();
    expect(submitBox.width).toBeGreaterThanOrEqual(44);
    expect(submitBox.height).toBeGreaterThanOrEqual(44);

    // Crash to Game Over at 360x640
    for (let i = 0; i < 5; i += 1) {
      await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    }
    for (let sec = 0; sec < 12; sec += 1) {
      if (await page.getByTestId('gameover-modal').isVisible()) break;
      await page.clock.runFor(1000);
    }
    await expect(page.getByTestId('gameover-modal')).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);

    for (const id of ['fly-again-button', 'new-document-button']) {
      const box = await page.getByTestId(id).boundingBox();
      expect(box).not.toBeNull();
      expect(box.width).toBeGreaterThanOrEqual(44);
      expect(box.height).toBeGreaterThanOrEqual(44);
    }
  });

  test('T2-F11-02: Simulated virtual keyboard (390x844 -> 390x450) keeps question, gauge, and submit reachable', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const input = page.getByTestId('answer-input');
    const submitBtn = page.getByTestId('submit-answer');
    await input.focus();

    await page.setViewportSize({ width: 390, height: 450 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      if (window.visualViewport) {
        window.visualViewport.dispatchEvent(new Event('resize'));
      }
    });

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
    await expect(page.getByTestId('question-prompt')).toBeVisible();
    await expect(page.getByTestId('hud-altitude')).toBeVisible();
    await expect(input).toBeVisible();
    await expect(submitBtn).toBeVisible();

    await submitBtn.scrollIntoViewIfNeeded();
    await input.fill(CORRECT_LIFT_ANSWER);
    await submitBtn.click();
    await expect(submitBtn).toBeEnabled({ timeout: 10_000 });
    await page.clock.runFor(100);

    expect(await getQuestionsAnswered(page)).toBe(1);
  });

  test('T2-F11-03: Multi-line / long question prompt does not overlap floating-label text field or push submit out of viewport', async ({
    page,
  }) => {
    const longQuestion =
      'In comprehensive aerodynamic detail spanning both steady-state cruise and high-angle-of-attack maneuvering regimes, explain how Bernoulli pressure differential, trailing-edge downwash, wingtip vortex induced drag, and boundary layer airflow separation interact across an airfoil surface.';
    await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      customQuestions: () => [
        {
          id: 'q-long',
          prompt: longQuestion,
          referenceFacts: 'Pressure differential and airflow deflection generate lift.',
          keyConcepts: ['pressure', 'lift', 'angle of attack'],
          difficulty: 'advanced',
        },
      ],
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    for (const vp of [
      { width: 390, height: 844 },
      { width: 1280, height: 800 },
    ]) {
      await page.setViewportSize(vp);
      const layout = await page.evaluate(() => {
        const promptEl = document.querySelector('[data-testid="question-prompt"]');
        const formEl = document.querySelector('[data-testid="answer-form"]');
        const headerEl = document.querySelector('header[role="banner"]');
        const pRect = promptEl.getBoundingClientRect();
        const fRect = formEl.getBoundingClientRect();
        const hRect = headerEl.getBoundingClientRect();
        const overlapsForm =
          pRect.left < fRect.right &&
          pRect.right > fRect.left &&
          pRect.top < fRect.bottom &&
          pRect.bottom > fRect.top;
        const overlapsHeader =
          pRect.left < hRect.right &&
          pRect.right > hRect.left &&
          pRect.top < hRect.bottom &&
          pRect.bottom > hRect.top;
        return {
          wrapsCleanly: promptEl.scrollWidth <= promptEl.clientWidth + 1,
          overlapsForm,
          overlapsHeader,
        };
      });
      expect(layout.wrapsCleanly).toBe(true);
      expect(layout.overlapsForm).toBe(false);
      expect(layout.overlapsHeader).toBe(false);
    }
  });

  test('T2-F11-04: Passive decay alone crashes from 5% to 0% and opens Game Over without an answer submission', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // 4 wrong answers: 65% -> 50% -> 35% -> 20% -> 5%
    for (let i = 0; i < 4; i += 1) {
      await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    }
    expect(await getAltitudePct(page)).toBeLessThanOrEqual(6);

    // Passive decay at -0.6%/s over ~10s reaches 0% automatically
    const gameOverModal = page.getByTestId('gameover-modal');
    for (let sec = 0; sec < 12; sec += 1) {
      if (await gameOverModal.isVisible()) break;
      await page.clock.runFor(1000);
    }

    await expect(gameOverModal).toBeVisible();
    expect(await getDistanceNm(page.getByTestId('gameover-distance'))).toBeGreaterThan(0);
    expect((await page.getByTestId('gameover-questions').textContent()) || '').toMatch(/\b4\b/);
    expect(parseTimeSeconds(await page.getByTestId('gameover-time').textContent())).toBeGreaterThanOrEqual(8);
  });

  test('T2-F11-05: Floating label stays floated when input is populated, blurred, and still non-empty', async ({
    page,
  }) => {
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    const input = page.getByTestId('answer-input');
    const label = page.locator('label[for="cockpit-answer-input"]');
    await expect(input).toBeVisible();
    await expect(label).toBeVisible();

    const restingBox = await label.boundingBox();
    const inputFontSize = await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

    await input.focus();
    await input.fill('Induced drag');
    const focusedBox = await label.boundingBox();
    const focusedFontSize = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

    // Blur input by clicking neutral HUD heading/prompt
    await page.getByTestId('question-prompt').click();
    await expect(input).toHaveValue('Induced drag');

    const blurredBox = await label.boundingBox();
    const blurredFontSize = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

    const stayedFloated =
      blurredBox.y < restingBox.y - 1 ||
      (blurredFontSize <= focusedFontSize + 0.5 && blurredFontSize < inputFontSize) ||
      Math.abs(blurredBox.y - focusedBox.y) <= 2;
    expect(stayedFloated).toBe(true);
  });

  test('T2-F11-06: Light/Dark mode contrast & Canvas/HUD readability in both themes', async ({
    page,
  }) => {
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    async function measureContrastAndLuminance() {
      return page.evaluate(() => {
        function parseRgba(str) {
          const m = str.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
          if (!m) return null;
          return {
            r: Number(m[1]),
            g: Number(m[2]),
            b: Number(m[3]),
            a: m[4] === undefined ? 1 : Number(m[4]),
          };
        }
        function relLum({ r, g, b }) {
          const toLin = (c) => {
            const s = c / 255;
            return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
        }
        function effectiveBg(el) {
          let cur = el;
          while (cur) {
            const c = parseRgba(getComputedStyle(cur).backgroundColor);
            if (c && c.a > 0.05) return c;
            cur = cur.parentElement;
          }
          return { r: 255, g: 255, b: 255, a: 1 };
        }
        const promptEl = document.querySelector('[data-testid="question-prompt"]');
        const fg = parseRgba(getComputedStyle(promptEl).color);
        const bg = effectiveBg(promptEl);
        const l1 = relLum(fg);
        const l2 = relLum(bg);
        const contrast = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
        return {
          theme: document.documentElement.getAttribute('data-theme'),
          bgLuminance: l2,
          contrast,
        };
      });
    }

    const lightMetrics = await measureContrastAndLuminance();
    expect(lightMetrics.theme).toBe('light');
    expect(lightMetrics.contrast).toBeGreaterThanOrEqual(4.5);
    const lightCanvas = await sampleCanvasBands(page);

    await page.getByTestId('theme-toggle').click();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));

    const darkMetrics = await measureContrastAndLuminance();
    expect(darkMetrics.theme).toBe('dark');
    expect(darkMetrics.bgLuminance).toBeLessThan(lightMetrics.bgLuminance);
    expect(darkMetrics.contrast).toBeGreaterThanOrEqual(4.5);

    const darkCanvas = await sampleCanvasBands(page);
    expect(darkCanvas.bands.sky.luminance).not.toBeCloseTo(lightCanvas.bands.sky.luminance, 0);
    expect(await storageContainsValue(page, 'dark')).toBe(true);
  });
});
