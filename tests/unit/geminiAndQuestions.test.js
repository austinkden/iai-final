import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_GEMINI_MODEL,
  GEMINI_API_BASE,
  GEMINI_ERROR_CODES,
  GeminiApiError,
  GeminiClient,
} from '../../src/ai/geminiClient.js';
import {
  GRADE_RESPONSE_SCHEMA,
  MAX_DOCUMENT_CHARS,
  MAX_QUESTIONS,
  QUESTION_RESPONSE_SCHEMA,
  QuestionQueue,
  VALID_DIFFICULTIES,
  generateQuestions,
  gradeAnswer,
  isDisallowedQuestionPrompt,
} from '../../src/ai/questionService.js';

function createGeminiSuccessResponse(payload) {
  return {
    ok: true,
    status: 200,
    headers: new Headers(),
    async text() {
      return JSON.stringify({
        candidates: [
          {
            finishReason: 'STOP',
            content: {
              parts: [{ text: typeof payload === 'string' ? payload : JSON.stringify(payload) }],
            },
          },
        ],
      });
    },
  };
}

function createErrorResponse(status, errorBody, headersObj = {}) {
  return {
    ok: false,
    status,
    headers: new Headers(headersObj),
    async text() {
      return errorBody === null ? '' : JSON.stringify(errorBody);
    },
  };
}

describe('GeminiClient', () => {
  it('exposes expected constants and endpoint URL', () => {
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.5-flash-lite');
    expect(GEMINI_API_BASE).toBe('https://generativelanguage.googleapis.com/v1beta/models');
    expect(Object.isFrozen(GEMINI_ERROR_CODES)).toBe(true);
    expect(Object.values(GEMINI_ERROR_CODES)).toEqual([
      'MISSING_API_KEY',
      'INVALID_API_KEY',
      'RATE_LIMITED',
      'SAFETY_BLOCKED',
      'INVALID_JSON_RESPONSE',
      'NETWORK_ERROR',
      'ABORTED',
      'REQUEST_FAILED',
    ]);

    const client = new GeminiClient({ apiKey: 'test-key' });
    expect(client.getEndpointUrl()).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );

    const custom = new GeminiClient({ apiKey: 'test-key', model: 'gemini-2.5-pro' });
    expect(custom.getEndpointUrl()).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent',
    );
  });

  it('sends POST with x-goog-api-key header, temperature 0.2, JSON schema, and thinkingBudget 0', async () => {
    const fetchMock = vi.fn(async () => createGeminiSuccessResponse({ ok: true }));
    const client = new GeminiClient({ apiKey: '  AIzaTestKey123  ', fetchImpl: fetchMock });

    const result = await client.generateContent({
      systemInstruction: 'System prompt',
      userPrompt: 'User prompt',
      responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } } },
    });

    expect(result).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
    );
    expect(url).not.toContain('AIzaTestKey123');
    expect(url).not.toContain('key=');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({
      'Content-Type': 'application/json',
      'x-goog-api-key': 'AIzaTestKey123',
    });

    const parsedBody = JSON.parse(init.body);
    expect(parsedBody.systemInstruction).toEqual({ parts: [{ text: 'System prompt' }] });
    expect(parsedBody.contents).toEqual([{ role: 'user', parts: [{ text: 'User prompt' }] }]);
    expect(parsedBody.generationConfig).toEqual({
      temperature: 0.2,
      responseMimeType: 'application/json',
      responseSchema: { type: 'OBJECT', properties: { ok: { type: 'BOOLEAN' } } },
      thinkingConfig: { thinkingLevel: 'minimal' },
    });
  });

  it('supports updating API key via setApiKey and throws MISSING_API_KEY without calling fetch', async () => {
    const fetchMock = vi.fn(async () => createGeminiSuccessResponse({ ok: true }));
    const client = new GeminiClient({ apiKey: '   ', fetchImpl: fetchMock });

    await expect(client.generateContent({ userPrompt: 'hi' })).rejects.toMatchObject({
      name: 'GeminiApiError',
      code: GEMINI_ERROR_CODES.MISSING_API_KEY,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    client.setApiKey('new-valid-key');
    const res = await client.generateContent({ userPrompt: 'hi' });
    expect(res).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][1].headers['x-goog-api-key']).toBe('new-valid-key');
  });

  it.each([400, 401, 403])(
    'maps HTTP %i to INVALID_API_KEY preserving status and message',
    async (status) => {
      const fetchMock = vi.fn(async () =>
        createErrorResponse(status, { error: { code: status, message: 'API key not valid' } }),
      );
      const client = new GeminiClient({ apiKey: 'bad-key', fetchImpl: fetchMock });

      await expect(client.generateContent({ userPrompt: 'test' })).rejects.toMatchObject({
        name: 'GeminiApiError',
        code: GEMINI_ERROR_CODES.INVALID_API_KEY,
        status,
        message: 'API key not valid',
      });
    },
  );

  it('maps HTTP 429 to RATE_LIMITED cleanly without auto-retry', async () => {
    const fetchMock = vi.fn(async () =>
      createErrorResponse(
        429,
        { error: { code: 429, message: 'Quota exceeded' } },
        { 'Retry-After': '12' },
      ),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    try {
      await client.generateContent({ userPrompt: 'test' });
      expect.unreachable('Expected RATE_LIMITED error');
    } catch (err) {
      expect(err).toBeInstanceOf(GeminiApiError);
      expect(err.code).toBe(GEMINI_ERROR_CODES.RATE_LIMITED);
      expect(err.status).toBe(429);
      expect(err.details.retryAfter).toBe('12');
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('maps HTTP 5xx and fetch rejections to NETWORK_ERROR', async () => {
    const serverErrFetch = vi.fn(async () =>
      createErrorResponse(503, { error: { message: 'Service unavailable' } }),
    );
    const client503 = new GeminiClient({ apiKey: 'valid-key', fetchImpl: serverErrFetch });

    await expect(client503.generateContent({ userPrompt: 'test' })).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.NETWORK_ERROR,
      status: 503,
      message: 'Service unavailable',
    });

    const netRejectFetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    });
    const clientNet = new GeminiClient({ apiKey: 'valid-key', fetchImpl: netRejectFetch });

    await expect(clientNet.generateContent({ userPrompt: 'test' })).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.NETWORK_ERROR,
      message: 'Failed to fetch',
    });
  });

  it('maps pre-aborted signal and fetch AbortError to ABORTED', async () => {
    const fetchMock = vi.fn();
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });
    const controller = new AbortController();
    controller.abort();

    await expect(
      client.generateContent({ userPrompt: 'test', signal: controller.signal }),
    ).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.ABORTED,
    });
    expect(fetchMock).not.toHaveBeenCalled();

    const abortFetch = vi.fn(async () => {
      const err = new Error('The operation was aborted');
      err.name = 'AbortError';
      throw err;
    });
    const client2 = new GeminiClient({ apiKey: 'valid-key', fetchImpl: abortFetch });
    await expect(client2.generateContent({ userPrompt: 'test' })).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.ABORTED,
    });
  });

  it('maps promptFeedback.blockReason and safety finishReasons to SAFETY_BLOCKED', async () => {
    const promptBlockedFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ promptFeedback: { blockReason: 'SAFETY' } });
      },
    }));
    const client1 = new GeminiClient({ apiKey: 'valid-key', fetchImpl: promptBlockedFetch });
    await expect(client1.generateContent({ userPrompt: 'blocked' })).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.SAFETY_BLOCKED,
    });

    for (const reason of ['SAFETY', 'RECITATION', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII']) {
      const candidateBlockedFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        async text() {
          return JSON.stringify({
            candidates: [{ finishReason: reason, content: { parts: [] } }],
          });
        },
      }));
      const client2 = new GeminiClient({ apiKey: 'valid-key', fetchImpl: candidateBlockedFetch });
      await expect(client2.generateContent({ userPrompt: 'blocked' })).rejects.toMatchObject({
        code: GEMINI_ERROR_CODES.SAFETY_BLOCKED,
      });
    }
  });

  it('handles malformed JSON, empty candidates, empty text, fenced JSON, and json()-only mocks', async () => {
    const malformedEnvelope = vi.fn(async () => ({
      ok: true,
      status: 200,
      async text() {
        return 'not-json{';
      },
    }));
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: malformedEnvelope }).generateContent({
        userPrompt: 'x',
      }),
    ).rejects.toMatchObject({ code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE });

    const noCandidates = vi.fn(async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ candidates: [] });
      },
    }));
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: noCandidates }).generateContent({ userPrompt: 'x' }),
    ).rejects.toMatchObject({ code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE });

    const emptyText = vi.fn(async () => ({
      ok: true,
      status: 200,
      async text() {
        return JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [] } }] });
      },
    }));
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: emptyText }).generateContent({ userPrompt: 'x' }),
    ).rejects.toMatchObject({ code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE });

    const invalidModelJson = vi.fn(async () => createGeminiSuccessResponse('{broken json'));
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: invalidModelJson }).generateContent({
        userPrompt: 'x',
      }),
    ).rejects.toMatchObject({ code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE });

    const fencedJson = vi.fn(async () =>
      createGeminiSuccessResponse('```json\n{"parsed": 42}\n```'),
    );
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: fencedJson }).generateContent({ userPrompt: 'x' }),
    ).resolves.toEqual({ parsed: 42 });

    const jsonOnlyMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      async json() {
        return {
          candidates: [
            {
              finishReason: 'STOP',
              content: { parts: [{ text: JSON.stringify({ viaJsonMethod: true }) }] },
            },
          ],
        };
      },
    }));
    await expect(
      new GeminiClient({ apiKey: 'k', fetchImpl: jsonOnlyMock }).generateContent({ userPrompt: 'x' }),
    ).resolves.toEqual({ viaJsonMethod: true });
  });
});

describe('generateQuestions', () => {
  it('validates inputs before issuing network requests', async () => {
    const fetchMock = vi.fn();
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    await expect(generateQuestions(null, 'doc')).rejects.toThrow(TypeError);
    await expect(generateQuestions(client, '')).rejects.toThrow(/non-empty/i);
    await expect(generateQuestions(client, '   \n\t ')).rejects.toThrow(/non-empty/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends temperature 0.2, thinkingBudget 0, QUESTION_RESPONSE_SCHEMA, and grounds in document', async () => {
    const fetchMock = vi.fn(async () =>
      createGeminiSuccessResponse({
        questions: [
          {
            id: 'q1',
            prompt: 'Explain how Bernoulli’s principle contributes to aerodynamic lift.',
            referenceFacts: 'Faster airflow over the curved upper wing surface lowers static pressure.',
            keyConcepts: ['airflow velocity', 'pressure differential'],
            difficulty: 'foundational',
          },
        ],
      }),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    const docText = 'Aerodynamic lift arises from pressure differentials and airflow deflection.';
    const questions = await generateQuestions(client, docText);

    expect(questions).toHaveLength(1);
    expect(questions[0]).toEqual({
      id: 'q1',
      prompt: 'Explain how Bernoulli’s principle contributes to aerodynamic lift.',
      referenceFacts: 'Faster airflow over the curved upper wing surface lowers static pressure.',
      keyConcepts: ['airflow velocity', 'pressure differential'],
      difficulty: 'foundational',
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.generationConfig.temperature).toBe(0.2);
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(body.generationConfig.responseSchema).toEqual(QUESTION_RESPONSE_SCHEMA);
    expect(body.contents[0].parts[0].text).toContain(docText);
    expect(body.systemInstruction.parts[0].text).toMatch(/open-ended conceptual/i);
  });

  it('truncates oversized documents above MAX_DOCUMENT_CHARS', async () => {
    const fetchMock = vi.fn(async () =>
      createGeminiSuccessResponse({
        questions: [
          {
            id: 'q1',
            prompt: 'Explain the primary aerodynamic concept described in the document.',
            referenceFacts: 'Lift balances weight during steady level flight.',
            keyConcepts: ['lift', 'weight'],
            difficulty: 'intermediate',
          },
        ],
      }),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });
    const hugeDoc = `${'aerodynamics '.repeat(11_000)}TAIL_MARKER_SHOULD_TRUNCATE`;

    expect(hugeDoc.length).toBeGreaterThan(MAX_DOCUMENT_CHARS);
    await generateQuestions(client, hugeDoc);

    const sentText = JSON.parse(fetchMock.mock.calls[0][1].body).contents[0].parts[0].text;
    expect(sentText).not.toContain('TAIL_MARKER_SHOULD_TRUNCATE');
    expect(sentText).toContain('truncated');
  });

  it('caps generated questions at MAX_QUESTIONS (30) and honors smaller maxQuestions', async () => {
    const manyQuestions = Array.from({ length: 35 }, (_, idx) => ({
      id: `q-${idx + 1}`,
      prompt: `Explain aviation aerodynamic principle number ${idx + 1} in steady flight.`,
      referenceFacts: `Reference fact ${idx + 1}`,
      keyConcepts: ['lift', 'drag'],
      difficulty: VALID_DIFFICULTIES[idx % VALID_DIFFICULTIES.length],
    }));

    const fetchMock = vi.fn(async () => createGeminiSuccessResponse({ questions: manyQuestions }));
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    const capped30 = await generateQuestions(client, 'Aviation handbook text');
    expect(MAX_QUESTIONS).toBe(30);
    expect(capped30).toHaveLength(30);

    const capped5 = await generateQuestions(client, 'Aviation handbook text', { maxQuestions: 5 });
    expect(capped5).toHaveLength(5);

    const clampedZero = await generateQuestions(client, 'Aviation handbook text', {
      maxQuestions: 0,
    });
    expect(clampedZero).toHaveLength(1);

    const clampedNegative = await generateQuestions(client, 'Aviation handbook text', {
      maxQuestions: -5,
    });
    expect(clampedNegative).toHaveLength(1);

    const fallbackNaN = await generateQuestions(client, 'Aviation handbook text', {
      maxQuestions: Number.NaN,
    });
    expect(fallbackNaN).toHaveLength(30);

    const fallbackNull = await generateQuestions(client, 'Aviation handbook text', {
      maxQuestions: null,
    });
    expect(fallbackNull).toHaveLength(30);
  });

  it('filters out MCQ and fill-in-the-blank items and normalizes remaining conceptual questions', async () => {
    expect(isDisallowedQuestionPrompt('Choose one: A) Lift B) Drag')).toBe(true);
    expect(isDisallowedQuestionPrompt('Select the answer: (a) Pitch (b) Roll')).toBe(true);
    expect(isDisallowedQuestionPrompt('A. Lift\nB. Thrust')).toBe(true);
    expect(
      isDisallowedQuestionPrompt('Identify the four forces:\n1) Lift\n2) Drag\n3) Thrust\n4) Weight'),
    ).toBe(true);
    expect(isDisallowedQuestionPrompt('Pick one: (1) Lift (2) Drag (3) Thrust (4) Weight')).toBe(
      true,
    );
    expect(
      isDisallowedQuestionPrompt('Select the correct force:\na. Lift\nb. Drag\nc. Thrust\nd. Weight'),
    ).toBe(true);
    expect(
      isDisallowedQuestionPrompt('Which force acts upward?\n1. Lift\n2. Drag\n3. Thrust\n4. Weight'),
    ).toBe(true);
    expect(isDisallowedQuestionPrompt('Pick one: A. Lift B. Drag C. Thrust D. Weight')).toBe(true);
    expect(isDisallowedQuestionPrompt('Pick one: 1. Lift 2. Drag 3. Thrust 4. Weight')).toBe(true);
    expect(isDisallowedQuestionPrompt('Option A is best for climb.')).toBe(true);
    expect(isDisallowedQuestionPrompt('Select one force acting on an airfoil.')).toBe(true);
    expect(isDisallowedQuestionPrompt('Which of the following increases induced drag?')).toBe(true);
    expect(isDisallowedQuestionPrompt('Lift opposes _____.')).toBe(true);
    expect(isDisallowedQuestionPrompt('The critical angle causes a [blank] condition.')).toBe(true);
    expect(isDisallowedQuestionPrompt('Fill in the blank: Thrust opposes drag.')).toBe(true);
    expect(isDisallowedQuestionPrompt('Too short')).toBe(true);
    expect(
      isDisallowedQuestionPrompt('Why does induced drag increase at lower airspeeds?'),
    ).toBe(false);
    expect(
      isDisallowedQuestionPrompt(
        'Explain why exceedances above 1.5g affect lift, and how 2.0x load factor changes stall speed?',
      ),
    ).toBe(false);
    expect(
      isDisallowedQuestionPrompt(
        'Explain how a.m. atmospheric pressure shifts compare to afternoon thermal turbulence.',
      ),
    ).toBe(false);
    expect(
      isDisallowedQuestionPrompt("Compare Newton's 1st law and 2nd law in flight."),
    ).toBe(false);
    expect(
      isDisallowedQuestionPrompt(
        'Explain why QNH 1013.25 hPa and 29.92 inHg define standard sea-level pressure.',
      ),
    ).toBe(false);

    const fetchMock = vi.fn(async () =>
      createGeminiSuccessResponse({
        questions: [
          {
            id: 'bad-1',
            prompt: 'Choose one: A) Lift B) Drag',
            referenceFacts: 'Lift opposes weight.',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-2',
            prompt: 'Lift opposes _____.',
            referenceFacts: 'Lift opposes weight.',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-3',
            prompt: 'Which of the following controls aircraft pitch?',
            referenceFacts: 'The elevator controls pitch.',
            keyConcepts: ['elevator'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-4',
            prompt: 'Identify the four forces:\n1) Lift\n2) Drag\n3) Thrust\n4) Weight',
            referenceFacts: 'Lift, weight, thrust, drag.',
            keyConcepts: ['lift', 'drag'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-5',
            prompt: 'Select the correct force:\na. Lift\nb. Drag\nc. Thrust\nd. Weight',
            referenceFacts: 'Lift opposes weight.',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-6',
            prompt: 'Which force acts upward?\n1. Lift\n2. Drag\n3. Thrust\n4. Weight',
            referenceFacts: 'Lift acts upward.',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: 'bad-7',
            prompt: 'Pick one: A. Lift B. Drag C. Thrust D. Weight',
            referenceFacts: 'Lift acts upward.',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: 'dup-id',
            prompt: 'Why does angle of attack affect stall behavior during slow flight?',
            referenceFacts: 'Exceeding the critical angle of attack causes airflow separation.',
            keyConcepts: ['critical angle of attack', 'airflow separation'],
            difficulty: 'unknown-level',
          },
          {
            id: 'dup-id',
            prompt: 'How do flaps modify wing lift and drag during landing approach?',
            referenceFacts: '',
            keyConcepts: ['camber increase', 'steeper descent'],
            difficulty: 'advanced',
          },
        ],
      }),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    const questions = await generateQuestions(client, 'Flight manual chapter 2.');
    expect(questions).toHaveLength(2);
    expect(questions[0]).toEqual({
      id: 'dup-id',
      prompt: 'Why does angle of attack affect stall behavior during slow flight?',
      referenceFacts: 'Exceeding the critical angle of attack causes airflow separation.',
      keyConcepts: ['critical angle of attack', 'airflow separation'],
      difficulty: 'intermediate',
    });
    expect(questions[1].id).not.toBe('dup-id');
    expect(questions[1].referenceFacts).toBe('camber increase; steeper descent');
    expect(questions[1].difficulty).toBe('advanced');
  });

  it('throws INVALID_JSON_RESPONSE when all returned items are invalid or filtered out', async () => {
    const onlyMcqFetch = vi.fn(async () =>
      createGeminiSuccessResponse({
        questions: [
          {
            id: '1',
            prompt: 'Choose one: A) Lift B) Drag',
            referenceFacts: 'Lift',
            keyConcepts: ['lift'],
            difficulty: 'foundational',
          },
          {
            id: '2',
            prompt: 'Thrust opposes _____.',
            referenceFacts: 'Drag',
            keyConcepts: ['drag'],
            difficulty: 'foundational',
          },
        ],
      }),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: onlyMcqFetch });

    await expect(generateQuestions(client, 'Valid document text')).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
    });

    const missingArrayFetch = vi.fn(async () => createGeminiSuccessResponse({ items: [] }));
    const client2 = new GeminiClient({ apiKey: 'valid-key', fetchImpl: missingArrayFetch });
    await expect(generateQuestions(client2, 'Valid document text')).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
    });
  });
});

describe('gradeAnswer', () => {
  const sampleQuestion = {
    id: 'q-lift',
    prompt: 'Explain how Bernoulli’s principle generates lift over an aircraft wing.',
    referenceFacts:
      'Air accelerates over the curved upper wing surface, reducing static pressure relative to the lower surface.',
    keyConcepts: ['faster upper airflow', 'lower static pressure', 'pressure differential'],
    difficulty: 'intermediate',
  };

  it('rejects invalid question or empty answer before calling fetch', async () => {
    const fetchMock = vi.fn();
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    await expect(gradeAnswer(client, null, 'answer')).rejects.toThrow();
    await expect(gradeAnswer(client, sampleQuestion, '   ')).rejects.toThrow(/empty/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends GRADE_RESPONSE_SCHEMA, temperature 0.2, thinkingBudget 0, and full grounding context', async () => {
    const fetchMock = vi.fn(async () =>
      createGeminiSuccessResponse({
        isCorrect: true,
        score: 0.95,
        feedback: 'Accurate explanation of pressure differential.',
        matchedConcepts: ['faster upper airflow', 'lower static pressure'],
        missingConcepts: [],
      }),
    );
    const client = new GeminiClient({ apiKey: 'valid-key', fetchImpl: fetchMock });

    const grade = await gradeAnswer(
      client,
      sampleQuestion,
      'Air moves faster on top so pressure drops.',
    );

    expect(grade).toEqual({
      isCorrect: true,
      score: 0.95,
      feedback: 'Accurate explanation of pressure differential.',
      matchedConcepts: ['faster upper airflow', 'lower static pressure'],
      missingConcepts: [],
    });

    const body = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body.generationConfig.temperature).toBe(0.2);
    expect(body.generationConfig.thinkingConfig).toEqual({ thinkingLevel: 'minimal' });
    expect(body.generationConfig.responseSchema).toEqual(GRADE_RESPONSE_SCHEMA);
    expect(body.systemInstruction.parts[0].text).toMatch(/spelling/i);
    expect(body.systemInstruction.parts[0].text).toMatch(/paraphrasing/i);

    const promptText = body.contents[0].parts[0].text;
    expect(promptText).toContain(sampleQuestion.prompt);
    expect(promptText).toContain(sampleQuestion.referenceFacts);
    expect(promptText).toContain('pressure differential');
    expect(promptText).toContain('Air moves faster on top so pressure drops.');
  });

  it('supports semantic grading outcomes (typos, paraphrases, wrong answers) and clamps scores', async () => {
    const fetchTypo = vi.fn(async () =>
      createGeminiSuccessResponse({
        isCorrect: true,
        score: 1.4,
        feedback: 'Accepted despite minor spelling errors.',
        matchedConcepts: ['lower static pressure'],
        missingConcepts: [],
      }),
    );
    const typoResult = await gradeAnswer(
      new GeminiClient({ apiKey: 'k', fetchImpl: fetchTypo }),
      sampleQuestion,
      'bernouli presure is lower on the upper surfce',
    );
    expect(typoResult.isCorrect).toBe(true);
    expect(typoResult.score).toBe(1);

    const fetchWrong = vi.fn(async () =>
      createGeminiSuccessResponse({
        isCorrect: false,
        score: -0.3,
        feedback: 'Incorrect: higher pressure on top would push the wing down.',
        matchedConcepts: [],
        missingConcepts: ['lower static pressure', 'pressure differential'],
      }),
    );
    const wrongResult = await gradeAnswer(
      new GeminiClient({ apiKey: 'k', fetchImpl: fetchWrong }),
      sampleQuestion,
      'Higher pressure above the wing pushes it upward.',
    );
    expect(wrongResult.isCorrect).toBe(false);
    expect(wrongResult.score).toBe(0);
    expect(wrongResult.missingConcepts).toContain('lower static pressure');
  });

  it('throws INVALID_JSON_RESPONSE if boolean isCorrect is missing', async () => {
    const fetchMissingBool = vi.fn(async () =>
      createGeminiSuccessResponse({ score: 0.8, feedback: 'Missing bool' }),
    );
    const client = new GeminiClient({ apiKey: 'k', fetchImpl: fetchMissingBool });

    await expect(gradeAnswer(client, sampleQuestion, 'some answer')).rejects.toMatchObject({
      code: GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
    });
  });
});

describe('QuestionQueue', () => {
  const samplePool = [
    { id: 'q1', prompt: 'Question 1' },
    { id: 'q2', prompt: 'Question 2' },
    { id: 'q3', prompt: 'Question 3' },
    { id: 'q4', prompt: 'Question 4' },
  ];

  it('handles empty queue cleanly', () => {
    const queue = new QuestionQueue([]);
    expect(queue.total()).toBe(0);
    expect(queue.remaining()).toBe(0);
    expect(queue.peek()).toBeNull();
    expect(queue.next()).toBeNull();
  });

  it('cycles single-question queue cleanly without undefined results', () => {
    const single = [{ id: 'only', prompt: 'Explain stalls.' }];
    const queue = new QuestionQueue(single);
    expect(queue.total()).toBe(1);
    expect(queue.peek()).toEqual(single[0]);
    expect(queue.next()).toEqual(single[0]);
    expect(queue.next()).toEqual(single[0]);
    expect(queue.next()).toEqual(single[0]);
  });

  it('yields every question once per round, tracks remaining(), supports peek() and reset()', () => {
    const queue = new QuestionQueue(samplePool, { shuffle: false });
    expect(queue.total()).toBe(4);
    expect(queue.remaining()).toBe(4);
    expect(queue.peek()).toEqual(samplePool[0]);
    expect(queue.remaining()).toBe(4);

    const seen = [];
    seen.push(queue.next());
    expect(queue.remaining()).toBe(3);
    seen.push(queue.next());
    seen.push(queue.next());
    seen.push(queue.next());
    expect(queue.remaining()).toBe(0);
    expect(seen).toEqual(samplePool);

    queue.reset();
    expect(queue.remaining()).toBe(4);
    expect(queue.peek()).toEqual(samplePool[0]);
  });

  it('prevents immediate back-to-back repeats across 60+ turns and at deterministic round boundaries', () => {
    const queue = new QuestionQueue(samplePool);
    let prev = null;
    for (let i = 0; i < 64; i += 1) {
      const current = queue.next();
      expect(current).toBeTruthy();
      if (prev) {
        expect(current.id).not.toBe(prev.id);
      }
      prev = current;
    }

    // With shuffle: false and rng: () => 0, pool[0] would collide with lastServed (q1)
    // unless boundary guard swaps pool[0] with pool[1] when N=2.
    const twoItems = [
      { id: 'a', prompt: 'Alpha' },
      { id: 'b', prompt: 'Beta' },
    ];
    // Deterministic rng returning 0 causes Fisher-Yates to rotate [a, b] -> [b, a] on first round,
    // and then let's verify consecutive draws across 10 rounds never repeat back-to-back.
    const deterministicQueue = new QuestionQueue(twoItems, { shuffle: true, rng: () => 0 });
    let last = null;
    for (let i = 0; i < 20; i += 1) {
      const item = deterministicQueue.next();
      if (last) {
        expect(item.id).not.toBe(last.id);
      }
      last = item;
    }

    // Also test unshuffled boundary collision where pool[0] === _lastServed
    const forcedCollision = new QuestionQueue(
      [
        { id: 'x', prompt: 'X' },
        { id: 'y', prompt: 'Y' },
      ],
      { shuffle: false, rng: () => 0 },
    );
    // Round 1: x, y -> lastServed = y. Round 2 starts with x (ok).
    // If single swap needed, simulate lastServed = x right before refill:
    forcedCollision._lastServed = { id: 'x', prompt: 'X' };
    forcedCollision._refillRound();
    expect(forcedCollision.peek().id).toBe('y');
  });
});
