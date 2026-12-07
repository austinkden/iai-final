import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, installDeterministicClock } from '../helpers/test-base.js';
import { installGeminiMock } from '../helpers/gemini-mock.js';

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

async function isStallWarningActive(page) {
  const el = page.getByTestId('stall-warning');
  if ((await el.count()) === 0) return false;
  if (!(await el.isVisible())) return false;
  const dataActive = await el.getAttribute('data-active');
  if (dataActive === 'false') return false;
  const ariaHidden = await el.getAttribute('aria-hidden');
  if (ariaHidden === 'true') return false;
  return true;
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
// Feature F8: Client-Side rich_multi Document Ingestion (Tier 1: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 1 — F8: Client-Side Document Ingestion', () => {
  test('T1-F8-01: Upload valid .txt file via file input triggers Gemini generation grounded in TXT content', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: [
        'turbofan jet engine',
        'Instrument Landing System',
        'wake turbulence',
      ],
      delayMs: 250,
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
    await expect(page.getByTestId('upload-status')).toBeVisible({ timeout: 5_000 });
    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('question-prompt')).not.toBeEmpty();

    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T1-F8-02: Upload valid .md file reads Markdown text via FileReader and starts flight', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: ['Aerodynamic Stall Recovery', 'angle of attack', 'hypoxia'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.md');

    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T1-F8-03: Upload valid multi-page .pdf using same-origin pdf.js worker', async ({
    page,
  }) => {
    const workerResponses = [];
    page.on('response', (res) => {
      if (/pdf.*worker/i.test(res.url())) {
        workerResponses.push({ url: res.url(), status: res.status() });
      }
    });

    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: ["Bernoulli's principle", '1013.25 hPa', '7700'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.pdf');

    for (const res of workerResponses) {
      expect(res.status).toBe(200);
      expect(new URL(res.url).hostname).toMatch(/^(127\.0\.0\.1|localhost)$/);
    }
    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T1-F8-04: Upload valid .docx via mammoth.js extracts paragraph text and starts flight', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: ['Ailerons', 'horizontal stabilizer', 'trailing-edge flaps'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.docx');

    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T1-F8-05: M3 Drag-and-Drop upload zone highlights on dragover and ingests dropped .md file', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedDocumentSubstrings: ['pitot tube', '12,500 ft MSL'],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    const dropzone = page.getByTestId('upload-dropzone');
    await expect(dropzone).toBeVisible();

    const beforeStyle = await dropzone.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        className: el.className,
        dataAttrs: Array.from(el.attributes)
          .filter((a) => a.name.startsWith('data-'))
          .map((a) => `${a.name}=${a.value}`)
          .join(','),
        borderColor: cs.borderColor,
        backgroundColor: cs.backgroundColor,
        outline: cs.outline,
      };
    });

    const mdBytes = Array.from(fs.readFileSync(fixturePath('sample.md')));
    const dataTransfer = await page.evaluateHandle((bytes) => {
      const dt = new DataTransfer();
      const file = new File([new Uint8Array(bytes)], 'sample.md', { type: 'text/markdown' });
      dt.items.add(file);
      return dt;
    }, mdBytes);

    await dropzone.dispatchEvent('dragenter', { dataTransfer });
    await dropzone.dispatchEvent('dragover', { dataTransfer });

    const duringDragStyle = await dropzone.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        className: el.className,
        dataAttrs: Array.from(el.attributes)
          .filter((a) => a.name.startsWith('data-'))
          .map((a) => `${a.name}=${a.value}`)
          .join(','),
        borderColor: cs.borderColor,
        backgroundColor: cs.backgroundColor,
        outline: cs.outline,
      };
    });

    expect(duringDragStyle).not.toEqual(beforeStyle);

    await dropzone.dispatchEvent('drop', { dataTransfer });
    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    expect(mock.getQGenCalls().length).toBe(1);
    mock.assertNoContractViolations();
  });

  test('T1-F8-06: Unsupported file extension (.png / .xyz) displays accessible error without calling Gemini', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('unsupported.png'));
    const uploadError = page.getByTestId('upload-error');
    await expect(uploadError).toBeVisible();
    await expect(uploadError).toHaveAttribute('role', 'alert');
    await expect(uploadError).toContainText(/unsupported|format|pdf|docx|md|txt/i);
    expect(mock.getCalls().length).toBe(0);

    // Also verify drag-and-drop variant with unsupported.xyz
    const xyzBytes = Array.from(fs.readFileSync(fixturePath('unsupported.xyz')));
    const dt = await page.evaluateHandle((bytes) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(bytes)], 'unsupported.xyz'));
      return transfer;
    }, xyzBytes);
    await page.getByTestId('upload-dropzone').dispatchEvent('drop', { dataTransfer: dt });
    await expect(uploadError).toBeVisible();
    expect(mock.getCalls().length).toBe(0);

    // Upload zone remains interactive for a valid retry
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    expect(mock.getQGenCalls().length).toBe(1);
  });
});

// ---------------------------------------------------------------------------
// Feature F9: Gemini Question Generation & client_key Modal (Tier 1: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 1 — F9: Question Generation & client_key Modal', () => {
  test('T1-F9-01: Missing API key opens M3 client_key modal and persists entered key to localStorage', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await dismissApiKeyModalIfOpen(page);

    await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
    const modal = page.getByTestId('api-key-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toHaveAttribute('role', 'dialog');

    await page.getByTestId('api-key-input').fill(TEST_KEY);
    await modal.getByRole('button', { name: /save/i }).click();
    await expect(modal).toBeHidden();

    expect(await storageContainsValue(page, TEST_KEY)).toBe(true);

    if (mock.getQGenCalls().length === 0) {
      await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
    }
    await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
    expect(mock.getQGenCalls().length).toBeGreaterThanOrEqual(1);
    expect(mock.getQGenCalls()[0].apiKey).toBe(TEST_KEY);
    mock.assertNoContractViolations();

    await page.reload({ waitUntil: 'networkidle' });
    await expect(modal).toBeHidden();
    expect(await storageContainsValue(page, TEST_KEY)).toBe(true);

    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await expect(modal).toBeHidden();
  });

  test('T1-F9-02: Gemini question-generation request enforces temperature 0.2, JSON mode, responseSchema, and thinkingBudget 0', async ({
    page,
  }) => {
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.pdf');

    const qgenCalls = mock.getQGenCalls();
    expect(qgenCalls.length).toBe(1);
    const call = qgenCalls[0];
    const parsedUrl = new URL(call.url);
    expect(parsedUrl.pathname).toMatch(/:generateContent$/);
    expect(parsedUrl.searchParams.has('key')).toBe(false);
    expect(call.apiKey).toBe(TEST_KEY);
    expect(call.body.generationConfig.temperature).toBe(0.2);
    expect(call.body.generationConfig.responseMimeType).toBe('application/json');
    expect(typeof call.body.generationConfig.responseSchema).toBe('object');
    expect(call.body.generationConfig.thinkingConfig?.thinkingBudget).toBe(0);
    mock.assertNoContractViolations();
  });

  test('T1-F9-03: Generates and cycles up to 30 open-ended conceptual questions without MCQ or fill-ins', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY, questionCount: 30 });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const prompts = [];
    for (let turn = 0; turn < 10; turn += 1) {
      const promptText = ((await page.getByTestId('question-prompt').textContent()) || '').trim();
      expect(promptText.length).toBeGreaterThan(15);
      expect(promptText).not.toMatch(/\bA\)\s+.*\bB\)\s+/);
      expect(promptText).not.toMatch(/_{3,}/);
      expect(await page.getByTestId('cockpit-hud').locator('input[type="radio"]').count()).toBe(0);

      if (turn > 0) {
        expect(promptText).not.toBe(prompts[turn - 1]);
      }
      prompts.push(promptText);

      // Keep altitude safely mid-band across 10 turns
      const isWrongTurn = turn % 3 === 2;
      await submitAnswer(page, isWrongTurn ? WRONG_ANSWER : CORRECT_LIFT_ANSWER, { useClock: true });
    }
  });

  test('T1-F9-04: Updating or clearing API key via Top App Bar settings modal updates localStorage and subsequent requests', async ({
    page,
  }) => {
    const oldKey = 'AIzaSyOldMockKey0000000001';
    const newKey = 'AIzaSyNewMockKey9999999999';
    const mock = await installGeminiMock(page);

    await page.goto('./');
    await seedApiKeyViaUi(page, oldKey);
    expect(await storageContainsValue(page, oldKey)).toBe(true);

    await page.getByTestId('api-key-button').click();
    const modal = page.getByTestId('api-key-modal');
    await expect(modal).toBeVisible();

    const clearBtn = modal.getByRole('button', { name: /clear/i });
    if ((await clearBtn.count()) > 0 && (await clearBtn.isVisible())) {
      await clearBtn.click();
      expect(await storageContainsValue(page, oldKey)).toBe(false);
      await page.getByTestId('api-key-button').click();
      await expect(modal).toBeVisible();
    }

    await page.getByTestId('api-key-input').fill(newKey);
    await modal.getByRole('button', { name: /save/i }).click();
    await expect(modal).toBeHidden();
    expect(await storageContainsValue(page, newKey)).toBe(true);

    mock.setExpectedApiKey(newKey);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    expect(mock.getQGenCalls().length).toBe(1);
    expect(mock.getQGenCalls()[0].apiKey).toBe(newKey);
    mock.assertNoContractViolations();
  });

  test.describe('F9 HTTP Error Recovery (401/403/429/500)', () => {
    test.use({ allowConsoleErrors: true });

    test('T1-F9-05: HTTP 401 and 403 invalid key responses surface actionable error and allow key update', async ({
      page,
    }) => {
      const badKey = 'AIzaSyBadInvalidKey000000';
      const goodKey = 'AIzaSyGoodValidKey1111111';
      const mock = await installGeminiMock(page, { invalidApiKeys: [badKey] });

      await page.goto('./');
      await seedApiKeyViaUi(page, badKey);

      await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
      await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 10_000 });
      await expect(page.getByTestId('cockpit-hud')).toBeHidden();

      // Also verify 403 handling before recovery succeeds
      mock.queueError('403');
      await seedApiKeyViaUi(page, goodKey);
      if (mock.getQGenCalls().length < 2) {
        await clickRetryIfPresent(page, 'sample.txt');
      }
      await expect(page.getByRole('alert').first()).toBeVisible({ timeout: 10_000 });

      // Retry now succeeds with goodKey
      await clickRetryIfPresent(page, 'sample.txt');
      await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
      const calls = mock.getQGenCalls();
      expect(calls[calls.length - 1].apiKey).toBe(goodKey);
    });

    test('T1-F9-06: HTTP 429 rate limit and 500 server error show recoverable M3 error state with retry', async ({
      page,
    }) => {
      const mock = await installGeminiMock(page, {
        expectedApiKey: TEST_KEY,
        errorQueue: ['429', '500'],
      });

      await page.goto('./');
      await seedApiKeyViaUi(page);

      // Call #1 -> 429
      await page.getByTestId('file-input').setInputFiles(fixturePath('sample.txt'));
      const uploadError = page.getByTestId('upload-error');
      await expect(uploadError).toBeVisible({ timeout: 10_000 });
      await expect(uploadError).toContainText(/rate|limit|429|quota|busy|try again/i);

      // Call #2 -> 500
      await clickRetryIfPresent(page, 'sample.txt');
      await expect(uploadError).toBeVisible({ timeout: 10_000 });
      await expect(uploadError).toContainText(/500|server|error|failed|try again/i);

      // Call #3 -> 200
      await clickRetryIfPresent(page, 'sample.txt');
      await expect(page.getByTestId('cockpit-hud')).toBeVisible({ timeout: 15_000 });
      expect(mock.getQGenCalls().length).toBe(3);
    });
  });
});

// ---------------------------------------------------------------------------
// Feature F10: semantic_llm Natural-Language Grading (Tier 1: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 1 — F10: semantic_llm Natural-Language Grading', () => {
  test('T1-F10-01: Grading request sends temperature 0.2, JSON schema, and grounds prompt in question facts & player answer', async ({
    page,
  }) => {
    const answerText = 'Lower static pressure above the wing and downward air deflection create lift';
    const mock = await installGeminiMock(page, {
      expectedApiKey: TEST_KEY,
      expectedGradeSubstrings: [answerText, "Bernoulli's principle"],
    });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');

    await submitAnswer(page, answerText);

    const gradeCalls = mock.getGradeCalls();
    expect(gradeCalls.length).toBe(1);
    const call = gradeCalls[0];
    expect(call.apiKey).toBe(TEST_KEY);
    expect(call.body.generationConfig.temperature).toBe(0.2);
    expect(call.body.generationConfig.responseMimeType).toBe('application/json');
    expect(typeof call.body.generationConfig.responseSchema).toBe('object');
    expect(call.body.generationConfig.thinkingConfig?.thinkingBudget).toBe(0);
    expect(call.promptText).toContain(answerText);
    mock.assertNoContractViolations();
  });

  test('T1-F10-02: Semantic grading accepts minor spelling mistakes (typos) and triggers climb', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const altBefore = await getAltitudePct(page);
    await submitAnswer(
      page,
      'bernouli presure diferential over the wing and angle of atack generate lift',
      { useClock: true }
    );

    await expect(page.getByTestId('answer-feedback')).toBeVisible();
    const altAfter = await getAltitudePct(page);
    expect(altAfter).toBeGreaterThanOrEqual(altBefore + 14);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.25, 2);
    expect(await getQuestionsAnswered(page)).toBe(1);
  });

  test('T1-F10-03: Semantic grading accepts valid natural-language paraphrasing without exact keyword matching', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const altBefore = await getAltitudePct(page);
    await submitAnswer(
      page,
      'Air speeds up on top of the curved wing which lowers pressure, while tilting the blade pushes airflow downward',
      { useClock: true }
    );

    const altAfter = await getAltitudePct(page);
    expect(altAfter).toBeGreaterThanOrEqual(altBefore + 14);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.25, 2);
  });

  test('T1-F10-04: Semantic grading rejects factually incorrect answer and triggers emergency dive', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // Build streak first so combo reset to 1.0x is observable
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    expect(await getComboMultiplier(page)).toBeCloseTo(1.25, 2);
    const altBeforeWrong = await getAltitudePct(page);

    await submitAnswer(
      page,
      'Higher pressure on top of the wing pushes the plane up while drag creates thrust',
      { useClock: true }
    );

    await expect(page.getByTestId('answer-feedback')).toBeVisible();
    const altAfterWrong = await getAltitudePct(page);
    expect(altAfterWrong).toBeLessThanOrEqual(altBeforeWrong - 14);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await getQuestionsAnswered(page)).toBe(2);
  });

  test('T1-F10-05: Passive altitude decay pauses cleanly while semantic_llm grading request is in flight', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // Dive from 65% -> 50% -> 35%, then decay ~8% to ~27% (just above 25% stall)
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    for (let i = 0; i < 13; i += 1) {
      await page.clock.runFor(1000);
    }

    const altBefore = await getAltitudePct(page);
    expect(altBefore).toBeGreaterThan(25.5);
    expect(altBefore).toBeLessThan(29);
    expect(await isStallWarningActive(page)).toBe(false);

    mock.setDelayMs(2000);
    const qBefore = await page.getByTestId('question-prompt').textContent();
    await page.getByTestId('answer-input').fill(CORRECT_LIFT_ANSWER);
    await page.getByTestId('submit-answer').click();

    // Verify input/submit is locked during evaluating and passive decay is paused across 1800ms
    await expect(page.getByTestId('submit-answer')).toBeDisabled();
    await page.clock.runFor(1800);

    const altDuring = await getAltitudePct(page);
    expect(altDuring).toBeGreaterThanOrEqual(altBefore - 0.5);
    expect(altDuring).toBeGreaterThan(25);
    expect(await isStallWarningActive(page)).toBe(false);

    // Allow 2000ms delayed response to resolve
    await expect(page.getByTestId('submit-answer')).toBeEnabled({ timeout: 5_000 });
    await page.clock.runFor(100);

    const altAfter = await getAltitudePct(page);
    expect(altAfter).toBeGreaterThanOrEqual(altBefore + 14);
    expect(await page.getByTestId('question-prompt').textContent()).not.toBe(qBefore);
  });

  test('T1-F10-06: Empty or whitespace-only submission is blocked by client-side validation with zero API calls or penalty', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    const mock = await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    const altBefore = await getAltitudePct(page);
    const qBefore = await page.getByTestId('question-prompt').textContent();
    const input = page.getByTestId('answer-input');

    // Empty submit
    await page.getByTestId('submit-answer').click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(mock.getGradeCalls().length).toBe(0);

    // Whitespace-only submit
    await input.fill('   \t  ');
    await page.getByTestId('submit-answer').click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(mock.getGradeCalls().length).toBe(0);

    expect(await getAltitudePct(page)).toBeCloseTo(altBefore, 1);
    expect(await page.getByTestId('question-prompt').textContent()).toBe(qBefore);
  });
});

// ---------------------------------------------------------------------------
// Feature F11: Top App Bar, Cockpit HUD, Text Field & Game Over (Tier 1: 6 tests)
// ---------------------------------------------------------------------------
test.describe('Tier 1 — F11: M3 Top App Bar, Cockpit HUD & Game Over', () => {
  test('T1-F11-01: M3 Large Top App Bar displays branding, actions, and #8859ff-derived surface layering', async ({
    page,
  }) => {
    await page.goto('./');

    const banner = page.getByRole('banner');
    await expect(banner).toBeVisible();
    await expect(banner.getByRole('heading', { level: 1 })).toContainText(/soar/i);

    for (const id of ['theme-toggle', 'mute-toggle', 'api-key-button']) {
      const btn = page.getByTestId(id);
      await expect(btn).toBeVisible();
      const box = await btn.boundingBox();
      expect(box).not.toBeNull();
      expect(box.width).toBeGreaterThanOrEqual(48);
      expect(box.height).toBeGreaterThanOrEqual(48);
    }

    const tokens = await page.evaluate(() => {
      const cs = getComputedStyle(document.documentElement);
      return {
        primary: cs.getPropertyValue('--md-sys-color-primary').trim(),
        surface: cs.getPropertyValue('--md-sys-color-surface').trim(),
        container: cs.getPropertyValue('--md-sys-color-surface-container').trim(),
        containerHigh: cs.getPropertyValue('--md-sys-color-surface-container-high').trim(),
      };
    });

    expect(tokens.primary).not.toBe('');
    expect(tokens.surface).not.toBe('');
    expect(tokens.container).not.toBe('');
    expect(tokens.containerHigh).not.toBe('');
    expect(tokens.surface).not.toBe(tokens.containerHigh);
  });

  test('T1-F11-02: Cockpit HUD displays altitude (ft and %), 25% stall marker, airspeed, distance, combo, and open question', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    expect(await getAltitudePct(page)).toBeCloseTo(65, 0);
    expect(await getAltitudeFt(page)).toBeCloseTo(19500, -2);
    await expect(page.getByTestId('hud-airspeed')).toContainText(/240\s*kts/i);
    expect(await getDistanceNm(page.getByTestId('hud-distance'))).toBeCloseTo(0, 1);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await getQuestionsAnswered(page)).toBe(0);
    await expect(page.getByTestId('question-prompt')).not.toBeEmpty();
    await expect(page.getByTestId('cockpit-hud')).toContainText(/25%|7,500|stall/i);

    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    await page.clock.runFor(3500);

    expect(await getAltitudePct(page)).toBeGreaterThan(75);
    expect(await getDistanceNm(page.getByTestId('hud-distance'))).toBeGreaterThan(0);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.25, 2);
    expect(parseTimeSeconds(await page.getByTestId('hud-flight-time').textContent())).toBeGreaterThanOrEqual(3);
    expect(await getQuestionsAnswered(page)).toBe(1);
  });

  test('T1-F11-03: M3 Floating-Label Text Field animates label on focus/value and shows instant validation states', async ({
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

    const restingLabelBox = await label.boundingBox();
    expect(restingLabelBox).not.toBeNull();

    await input.focus();
    await input.fill('Lift');

    const floatingLabelBox = await label.boundingBox();
    const floatingFontSize = await label.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const restingFontSize = await input.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
    const hasFloatingVisualShift =
      floatingLabelBox.y < restingLabelBox.y - 1 || floatingFontSize < restingFontSize;
    expect(hasFloatingVisualShift).toBe(true);

    // Clear and submit empty -> error state
    await input.fill('');
    await page.getByTestId('submit-answer').click();
    await expect(input).toHaveAttribute('aria-invalid', 'true');
    await expect(page.getByTestId('answer-feedback')).toBeVisible();

    // Typing valid text clears error state immediately
    await input.fill('Lift opposes weight');
    await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  });

  test('T1-F11-04: Cockpit HUD enters distinct visual Stall Warning state when altitude drops <= 25%', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    expect(await isStallWarningActive(page)).toBe(false);

    // 65% -> 50% -> 35% -> 20%
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });

    expect(await getAltitudePct(page)).toBeLessThanOrEqual(25);
    expect(await isStallWarningActive(page)).toBe(true);
    await expect(page.getByTestId('stall-warning')).toContainText(/stall/i);

    // Climb back > 25% (20% -> 35%)
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    expect(await getAltitudePct(page)).toBeGreaterThan(25);
    expect(await isStallWarningActive(page)).toBe(false);
  });

  test('T1-F11-05: Reaching 0% altitude triggers crash landing and Game Over modal with complete flight telemetry', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // 1 correct (+15% -> 80%) + 2 wrong (-30% -> 50%), then passive decay to 0%
    await submitAnswer(page, CORRECT_LIFT_ANSWER, { useClock: true });
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    await submitAnswer(page, WRONG_ANSWER, { useClock: true });

    const gameOverModal = page.getByTestId('gameover-modal');
    for (let sec = 0; sec < 95; sec += 1) {
      if (await gameOverModal.isVisible()) break;
      await page.clock.runFor(1000);
    }

    await expect(gameOverModal).toBeVisible();
    await expect(gameOverModal).toHaveAttribute('role', 'dialog');

    const dist = await getDistanceNm(page.getByTestId('gameover-distance'));
    const qText = (await page.getByTestId('gameover-questions').textContent()) || '';
    const tSec = parseTimeSeconds(await page.getByTestId('gameover-time').textContent());

    expect(dist).toBeGreaterThan(0);
    expect(qText).toMatch(/\b3\b/);
    expect(tSec).toBeGreaterThanOrEqual(4);

    const input = page.getByTestId('answer-input');
    const inputDisabledOrHidden = (await input.isHidden()) || (await input.isDisabled());
    expect(inputDisabledOrHidden).toBe(true);
  });

  test('T1-F11-06: Game Over Restart ("Fly Again") and "Upload New Document" actions reset state cleanly', async ({
    page,
  }) => {
    await installDeterministicClock(page);
    await installGeminiMock(page, { expectedApiKey: TEST_KEY, questionCount: 10 });

    await page.goto('./');
    await seedApiKeyViaUi(page);
    await uploadFixtureAndStartFlight(page, 'sample.txt');
    await page.clock.pauseAt(Date.now());

    // 5 wrong answers (65% -> 5%) + passive decay to 0%
    for (let i = 0; i < 5; i += 1) {
      await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    }
    const gameOverModal = page.getByTestId('gameover-modal');
    for (let sec = 0; sec < 12; sec += 1) {
      if (await gameOverModal.isVisible()) break;
      await page.clock.runFor(1000);
    }
    await expect(gameOverModal).toBeVisible();

    // Fly Again resets state cleanly
    await page.getByTestId('fly-again-button').click();
    await expect(gameOverModal).toBeHidden();
    await expect(page.getByTestId('cockpit-hud')).toBeVisible();
    expect(await getAltitudePct(page)).toBeCloseTo(65, 0);
    expect(await getAltitudeFt(page)).toBeCloseTo(19500, -2);
    expect(await getDistanceNm(page.getByTestId('hud-distance'))).toBeCloseTo(0, 1);
    expect(await getComboMultiplier(page)).toBeCloseTo(1.0, 2);
    expect(await getQuestionsAnswered(page)).toBe(0);

    // Crash a second time -> New Document returns to upload zone
    for (let i = 0; i < 5; i += 1) {
      await submitAnswer(page, WRONG_ANSWER, { useClock: true });
    }
    for (let sec = 0; sec < 12; sec += 1) {
      if (await gameOverModal.isVisible()) break;
      await page.clock.runFor(1000);
    }
    await expect(gameOverModal).toBeVisible();
    await page.getByTestId('new-document-button').click();
    await expect(gameOverModal).toBeHidden();
    await expect(page.getByTestId('upload-zone')).toBeVisible();
  });
});
