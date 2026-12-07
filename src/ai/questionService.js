import { GeminiApiError, GEMINI_ERROR_CODES } from './geminiClient.js';

export const MAX_QUESTIONS = 30;
export const MAX_DOCUMENT_CHARS = 120_000;
export const VALID_DIFFICULTIES = Object.freeze(['foundational', 'intermediate', 'advanced']);

export const QUESTION_RESPONSE_SCHEMA = Object.freeze({
  type: 'OBJECT',
  properties: {
    questions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          id: { type: 'STRING' },
          prompt: { type: 'STRING' },
          referenceFacts: { type: 'STRING' },
          keyConcepts: {
            type: 'ARRAY',
            items: { type: 'STRING' },
          },
          difficulty: {
            type: 'STRING',
            enum: ['foundational', 'intermediate', 'advanced'],
          },
        },
        required: ['id', 'prompt', 'referenceFacts', 'keyConcepts', 'difficulty'],
      },
    },
  },
  required: ['questions'],
});

export const GRADE_RESPONSE_SCHEMA = Object.freeze({
  type: 'OBJECT',
  properties: {
    isCorrect: { type: 'BOOLEAN' },
    score: { type: 'NUMBER' },
    feedback: { type: 'STRING' },
    matchedConcepts: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    missingConcepts: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
  },
  required: ['isCorrect', 'score', 'feedback', 'matchedConcepts', 'missingConcepts'],
});

const MCQ_PAREN_OPTIONS_RE = /(?:^|\s)\(?[A-Da-d]\)\s+\S+[\s\S]*?\s\(?[B-Db-d]\)\s+\S+/;
const MCQ_NUMBERED_PAREN_OPTIONS_RE = /(?:^|\s)\(?1\)\s+\S+[\s\S]*?\s\(?2\)\s+\S+/;
const MCQ_DOT_OPTIONS_RE = /(?:^|\s)[A-Da-d]\.\s+\S+[\s\S]*?\s[B-Db-d]\.\s+\S+/;
const MCQ_NUMBERED_DOT_OPTIONS_RE = /(?:^|\s)1\.\s+\S+[\s\S]*?\s2\.\s+\S+/;
const MCQ_PHRASE_RE =
  /\b(?:option\s+[a-d]|select\s+one|multiple[\s-]choice|choose\s+(?:one|the\s+(?:best|correct)\s+(?:answer|option))|which\s+of\s+the\s+following)\b/i;
const FILL_IN_BLANK_RE = /(?:_{3,}|\[blank\]|\(\s*blank\s*\)|\bfill\s+in\s+the\s+blank\b)/i;

export function isDisallowedQuestionPrompt(prompt) {
  if (typeof prompt !== 'string') {
    return true;
  }
  const trimmed = prompt.trim();
  if (trimmed.length < 10) {
    return true;
  }
  if (MCQ_PAREN_OPTIONS_RE.test(trimmed)) {
    return true;
  }
  if (MCQ_NUMBERED_PAREN_OPTIONS_RE.test(trimmed)) {
    return true;
  }
  if (MCQ_DOT_OPTIONS_RE.test(trimmed)) {
    return true;
  }
  if (MCQ_NUMBERED_DOT_OPTIONS_RE.test(trimmed)) {
    return true;
  }
  if (MCQ_PHRASE_RE.test(trimmed)) {
    return true;
  }
  if (FILL_IN_BLANK_RE.test(trimmed)) {
    return true;
  }
  return false;
}

export async function generateQuestions(
  geminiClient,
  documentText,
  { maxQuestions = MAX_QUESTIONS, signal } = {},
) {
  if (!geminiClient || typeof geminiClient.generateContent !== 'function') {
    throw new TypeError('A valid GeminiClient instance is required.');
  }

  if (typeof documentText !== 'string' || documentText.trim().length === 0) {
    throw new Error('Document text must be a non-empty string.');
  }

  const numericMax =
    maxQuestions === undefined ||
    maxQuestions === null ||
    (typeof maxQuestions === 'string' && maxQuestions.trim() === '')
      ? NaN
      : Number(maxQuestions);
  const targetCount = Number.isFinite(numericMax)
    ? Math.min(Math.max(1, Math.floor(numericMax)), MAX_QUESTIONS)
    : MAX_QUESTIONS;

  let normalizedDoc = documentText.trim();
  let wasTruncated = false;
  if (normalizedDoc.length > MAX_DOCUMENT_CHARS) {
    let cut = normalizedDoc.slice(0, MAX_DOCUMENT_CHARS);
    const lastSpace = cut.lastIndexOf(' ');
    if (lastSpace > MAX_DOCUMENT_CHARS - 500) {
      cut = cut.slice(0, lastSpace);
    }
    normalizedDoc = cut.trim();
    wasTruncated = true;
  }

  const systemInstruction = [
    'You are an aviation and technical flight instructor creating open-ended conceptual trivia questions.',
    `Generate up to ${targetCount} open-ended conceptual questions ("Explain...", "Why...", "How does...", "Compare...") grounded strictly in the provided source document.`,
    'NEVER generate multiple-choice questions (no A/B/C/D options, "Option A", "Select one", or "Which of the following").',
    'NEVER generate simple one-word fill-in-the-blank questions (no "_____", "[blank]", or "Fill in the blank").',
    'Each question must include a unique id, clear open-ended prompt, concise referenceFacts directly from the document, 2 to 4 keyConcepts, and difficulty ("foundational", "intermediate", or "advanced").',
    'Return strict JSON matching the provided schema.',
  ].join(' ');

  const truncationNote = wasTruncated
    ? '\n[Note: Source document exceeded character limit and was truncated to the leading portion.]\n'
    : '';

  const userPrompt = [
    `Generate up to ${targetCount} open-ended conceptual questions from the document below.${truncationNote}`,
    '<document>',
    normalizedDoc,
    '</document>',
  ].join('\n');

  const raw = await geminiClient.generateContent({
    systemInstruction,
    userPrompt,
    responseSchema: QUESTION_RESPONSE_SCHEMA,
    temperature: 0.2,
    thinkingLevel: 'minimal',
    signal,
  });

  if (!raw || !Array.isArray(raw.questions)) {
    throw new GeminiApiError(
      GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
      'Gemini question response missing questions array.',
      { details: raw },
    );
  }

  const sanitized = [];
  const usedIds = new Set();

  for (const item of raw.questions) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const prompt = typeof item.prompt === 'string' ? item.prompt.trim() : '';
    if (!prompt || isDisallowedQuestionPrompt(prompt)) {
      continue;
    }

    const keyConcepts = Array.isArray(item.keyConcepts)
      ? item.keyConcepts.map((concept) => String(concept ?? '').trim()).filter(Boolean)
      : [];

    let referenceFacts = typeof item.referenceFacts === 'string' ? item.referenceFacts.trim() : '';
    if (!referenceFacts && keyConcepts.length > 0) {
      referenceFacts = keyConcepts.join('; ');
    }
    if (!referenceFacts) {
      continue;
    }

    const difficulty = VALID_DIFFICULTIES.includes(item.difficulty)
      ? item.difficulty
      : 'intermediate';

    let id =
      typeof item.id === 'string' && item.id.trim()
        ? item.id.trim()
        : `q-${sanitized.length + 1}`;
    while (usedIds.has(id)) {
      id = `${id}-${sanitized.length + 1}`;
    }
    usedIds.add(id);

    sanitized.push({
      id,
      prompt,
      referenceFacts,
      keyConcepts,
      difficulty,
    });

    if (sanitized.length >= targetCount) {
      break;
    }
  }

  if (sanitized.length === 0) {
    throw new GeminiApiError(
      GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
      'No valid open-ended conceptual questions were generated.',
      { details: raw },
    );
  }

  return sanitized.slice(0, targetCount);
}

export async function gradeAnswer(geminiClient, question, userAnswer, { signal } = {}) {
  if (!geminiClient || typeof geminiClient.generateContent !== 'function') {
    throw new TypeError('A valid GeminiClient instance is required.');
  }

  if (!question || typeof question.prompt !== 'string' || question.prompt.trim().length === 0) {
    throw new Error('A valid question with a prompt is required.');
  }

  if (typeof userAnswer !== 'string' || userAnswer.trim().length === 0) {
    throw new Error('Answer cannot be empty.');
  }

  const keyConcepts = Array.isArray(question.keyConcepts)
    ? question.keyConcepts.map((c) => String(c ?? '').trim()).filter(Boolean)
    : [];
  const referenceFacts =
    typeof question.referenceFacts === 'string' ? question.referenceFacts.trim() : '';

  const systemInstruction = [
    'You are an aviation flight instructor performing semantic LLM grading (semantic_llm) of a pilot answer against reference document facts and key concepts.',
    'Tolerate minor spelling mistakes, typos, and valid semantic paraphrasing that accurately conveys the core concept.',
    'Reject factually incorrect, contradictory, gibberish, or off-topic answers (set isCorrect: false).',
    'Score from 0.0 to 1.0, provide concise constructive feedback, and list matchedConcepts and missingConcepts.',
  ].join(' ');

  const userPrompt = [
    `Question: ${question.prompt.trim()}`,
    `Reference Facts: ${referenceFacts || 'N/A'}`,
    `Key Concepts: ${keyConcepts.length > 0 ? keyConcepts.join(', ') : 'N/A'}`,
    `Pilot Answer: ${userAnswer.trim()}`,
  ].join('\n');

  const raw = await geminiClient.generateContent({
    systemInstruction,
    userPrompt,
    responseSchema: GRADE_RESPONSE_SCHEMA,
    temperature: 0.2,
    thinkingLevel: 'minimal',
    signal,
  });

  if (!raw || typeof raw.isCorrect !== 'boolean') {
    throw new GeminiApiError(
      GEMINI_ERROR_CODES.INVALID_JSON_RESPONSE,
      'Grading response missing boolean isCorrect.',
      { details: raw },
    );
  }

  const score =
    typeof raw.score === 'number' && Number.isFinite(raw.score)
      ? Math.min(1, Math.max(0, raw.score))
      : raw.isCorrect
        ? 1
        : 0;

  const feedback =
    typeof raw.feedback === 'string' && raw.feedback.trim()
      ? raw.feedback.trim()
      : raw.isCorrect
        ? 'Correct conceptual explanation.'
        : 'Answer does not match the reference facts.';

  const matchedConcepts = Array.isArray(raw.matchedConcepts)
    ? raw.matchedConcepts.map((c) => String(c ?? '').trim()).filter(Boolean)
    : [];

  const missingConcepts = Array.isArray(raw.missingConcepts)
    ? raw.missingConcepts.map((c) => String(c ?? '').trim()).filter(Boolean)
    : [];

  return {
    isCorrect: raw.isCorrect,
    score,
    feedback,
    matchedConcepts,
    missingConcepts,
  };
}

function isSameQuestion(a, b) {
  if (!a || !b) {
    return false;
  }
  if (a === b) {
    return true;
  }
  if (typeof a.id === 'string' && a.id && a.id === b.id) {
    return true;
  }
  return false;
}

export class QuestionQueue {
  constructor(questions = [], { shuffle = true, rng = Math.random } = {}) {
    this._questions = Array.isArray(questions) ? [...questions] : [];
    this._shuffle = Boolean(shuffle);
    this._rng = typeof rng === 'function' ? rng : Math.random;
    this._round = [];
    this._lastServed = null;
    this.reset();
  }

  total() {
    return this._questions.length;
  }

  remaining() {
    return this._round.length;
  }

  reset() {
    this._lastServed = null;
    this._refillRound();
  }

  peek() {
    if (this._questions.length === 0) {
      return null;
    }
    if (this._questions.length === 1) {
      return this._questions[0];
    }
    if (this._round.length === 0) {
      this._refillRound();
    }
    return this._round[0] ?? null;
  }

  next() {
    if (this._questions.length === 0) {
      return null;
    }
    if (this._questions.length === 1) {
      this._round = [];
      this._lastServed = this._questions[0];
      return this._questions[0];
    }
    if (this._round.length === 0) {
      this._refillRound();
    }
    const item = this._round.shift();
    this._lastServed = item;
    return item;
  }

  _refillRound() {
    if (this._questions.length === 0) {
      this._round = [];
      return;
    }

    const pool = [...this._questions];
    if (this._shuffle && pool.length > 1) {
      for (let i = pool.length - 1; i > 0; i -= 1) {
        const rand = Math.min(0.9999999999999999, Math.max(0, Number(this._rng())));
        const j = Math.floor(rand * (i + 1));
        [pool[i], pool[j]] = [pool[j], pool[i]];
      }
    }

    if (pool.length > 1 && this._lastServed !== null && isSameQuestion(pool[0], this._lastServed)) {
      const rand = Math.min(0.9999999999999999, Math.max(0, Number(this._rng())));
      const swapIdx = 1 + Math.floor(rand * (pool.length - 1));
      [pool[0], pool[swapIdx]] = [pool[swapIdx], pool[0]];
    }

    this._round = pool;
  }
}
