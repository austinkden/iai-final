/**
 * Pure ES6 Gemini Notebook / local study-notes parser and zero-repeat question deck.
 * Zero API keys and zero network dependencies: parses bundled `notebook-sources/*.md`
 * or locally extracted `.pdf`, `.docx`, `.md`, and `.txt` study materials.
 */

const LETTER_TO_INDEX = Object.freeze({ A: 0, B: 1, C: 2, D: 3 });

function shuffleCopy(items, rng = Math.random) {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const r = Math.min(0.9999999999999999, Math.max(0, Number(rng())));
    const j = Math.floor(r * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function cleanText(text) {
  return String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function stripMarkdownEmphasis(text) {
  return String(text ?? '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .trim();
}

/**
 * Parse structured Gemini Notebook Markdown question banks matching:
 * `### Q1 [Medium] — Chapter 1: ...`
 */
export function parseQuestionBankMarkdown(rawText, sourceName = 'Gemini Notebook') {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return [];
  }

  const normalized = rawText.replace(/\r\n?/g, '\n');
  const headerRe = /^#{2,4}\s+(Q\d+)\s*[\[(](Medium|Hard)[\])]\s*(?:[—–:-]\s*(.+))?$/gim;
  const headers = [...normalized.matchAll(headerRe)];
  if (headers.length === 0) {
    return [];
  }

  const questions = [];
  const usedIds = new Set();

  for (let i = 0; i < headers.length; i += 1) {
    const match = headers[i];
    const startIdx = match.index + match[0].length;
    const endIdx = i + 1 < headers.length ? headers[i + 1].index : normalized.length;
    const body = normalized.slice(startIdx, endIdx).trim();

    let id = match[1].toLowerCase();
    while (usedIds.has(id)) {
      id = `${id}-${i + 1}`;
    }
    const difficulty = match[2].toLowerCase() === 'hard' ? 'hard' : 'medium';
    const chapter = cleanText(match[3] || sourceName);

    const lines = body
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && l !== '---' && !/^#{1,2}\s/.test(l));

    let prompt = '';
    const choicesMap = new Map();
    let correctLetter = '';
    let explanation = '';
    let mode = 'prompt';

    for (const rawLine of lines) {
      const line = stripMarkdownEmphasis(rawLine);

      const choiceMatch = line.match(/^(?:[-*]\s*)?([A-D])[).]\s+(.+)$/i);
      if (choiceMatch) {
        choicesMap.set(choiceMatch[1].toUpperCase(), cleanText(choiceMatch[2]));
        mode = 'choices';
        continue;
      }

      const answerMatch = line.match(/^Answer:\s*([A-D])\b/i);
      if (answerMatch) {
        correctLetter = answerMatch[1].toUpperCase();
        mode = 'answer';
        continue;
      }

      const explMatch = line.match(/^Explanation:\s*(.+)$/i);
      if (explMatch) {
        explanation = cleanText(explMatch[1]);
        mode = 'explanation';
        continue;
      }

      const qMatch = line.match(/^Question:\s*(.+)$/i);
      if (qMatch) {
        prompt = cleanText(qMatch[1]);
        mode = 'prompt';
        continue;
      }

      if (mode === 'prompt') {
        prompt = cleanText(`${prompt} ${line}`);
      } else if (mode === 'explanation') {
        explanation = cleanText(`${explanation} ${line}`);
      }
    }

    const choices = ['A', 'B', 'C', 'D'].map((l) => choicesMap.get(l) || '').filter(Boolean);
    const correctIndex = LETTER_TO_INDEX[correctLetter];

    if (
      !prompt ||
      choices.length !== 4 ||
      typeof correctIndex !== 'number' ||
      !explanation
    ) {
      continue;
    }

    usedIds.add(id);
    questions.push({
      id,
      difficulty,
      chapter,
      prompt,
      choices,
      correctIndex,
      explanation,
      source: sourceName,
    });
  }

  return questions;
}

function extractKeyTermPairs(normalizedText, fallbackChapter) {
  const lines = normalizedText.split('\n');
  let currentChapter = fallbackChapter;
  const pairs = [];
  const seenTerms = new Set();

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const headingMatch = line.match(/^#{1,3}\s+(.+)$/);
    if (headingMatch) {
      const heading = cleanText(stripMarkdownEmphasis(headingMatch[1]));
      if (!/^(?:Key Terms|Chapter Summary|Summary|Review Questions|Critical Thinking)/i.test(heading)) {
        currentChapter = heading;
      }
      continue;
    }

    // Match `- **Term:** def`, `- **Term**: def`, `- Term: def`, or `- Term — def`
    let term = '';
    let def = '';

    const boldColon = line.match(/^[-*•]?\s*\*\*([^*]+?)\*\*\s*:?\s+(.+)$/);
    if (boldColon) {
      term = cleanText(boldColon[1]).replace(/:+$/, '').trim();
      def = cleanText(stripMarkdownEmphasis(boldColon[2]));
    } else {
      const plainColon = line.match(/^[-*•]?\s*([A-Za-z0-9][^:—–\n]{1,65}?)\s*(?::|—|–)\s+(.+)$/);
      if (plainColon && !/^(?:Question|Answer|Explanation|Source|Note|How to use)/i.test(plainColon[1])) {
        term = cleanText(stripMarkdownEmphasis(plainColon[1]));
        def = cleanText(stripMarkdownEmphasis(plainColon[2]));
      }
    }

    if (!term || !def || term.length < 2 || term.length > 75 || def.length < 15) {
      continue;
    }
    const key = term.toLowerCase();
    if (seenTerms.has(key)) continue;
    seenTerms.add(key);

    pairs.push({
      term,
      def: def.replace(/^[a-z]/, (c) => c),
      chapter: currentChapter,
    });
  }

  return pairs;
}

function capitalizeSentenceStart(str) {
  const s = cleanText(str);
  if (!s) return '';
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function buildKeyTermQuestions(pairs, sourceName, rng, maxQuestions) {
  if (pairs.length < 4) return [];

  const sampled = shuffleCopy(pairs, rng).slice(0, maxQuestions);
  const questions = [];

  for (let i = 0; i < sampled.length; i += 1) {
    const item = sampled[i];
    const isHard = i % 3 === 2; // 2/3 medium, 1/3 hard ratio matching Rulebook pacing
    const distractorPool = shuffleCopy(
      pairs.filter((other) => other.term.toLowerCase() !== item.term.toLowerCase()),
      rng,
    ).slice(0, 3);

    if (distractorPool.length < 3) continue;

    if (!isHard) {
      const rawOptions = [
        { text: item.term, isCorrect: true },
        ...distractorPool.map((d) => ({ text: d.term, isCorrect: false })),
      ];
      const mixed = shuffleCopy(rawOptions, rng);
      const correctIndex = mixed.findIndex((o) => o.isCorrect);

      questions.push({
        id: `notes-m-${i + 1}`,
        difficulty: 'medium',
        chapter: item.chapter,
        prompt: `In ${item.chapter}, which key term is defined as: ${item.def.replace(/\.$/, '')}?`,
        choices: mixed.map((o) => o.text),
        correctIndex,
        explanation: `${item.term}: ${capitalizeSentenceStart(item.def)}${item.def.endsWith('.') ? '' : '.'}`,
        source: sourceName,
      });
    } else {
      const formatDefChoice = (d) => {
        const cleaned = capitalizeSentenceStart(d.replace(/\.$/, ''));
        return cleaned.length > 155 ? `${cleaned.slice(0, 152).trim()}...` : cleaned;
      };
      const rawOptions = [
        { text: formatDefChoice(item.def), isCorrect: true },
        ...distractorPool.map((d) => ({ text: formatDefChoice(d.def), isCorrect: false })),
      ];
      const mixed = shuffleCopy(rawOptions, rng);
      const correctIndex = mixed.findIndex((o) => o.isCorrect);

      questions.push({
        id: `notes-h-${i + 1}`,
        difficulty: 'hard',
        chapter: item.chapter,
        prompt: `According to ${item.chapter}, which statement accurately defines "${item.term}"?`,
        choices: mixed.map((o) => o.text),
        correctIndex,
        explanation: `${item.term}: ${capitalizeSentenceStart(item.def)}${item.def.endsWith('.') ? '' : '.'}`,
        source: sourceName,
      });
    }
  }

  return questions;
}

function extractFactSentences(normalizedText) {
  const cleaned = normalizedText
    .replace(/^#{1,6}\s+.*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawSentences = cleaned.split(/(?<=[.!?])\s+/);
  const facts = [];
  const seenSubjects = new Set();

  for (const s of rawSentences) {
    const trimmed = cleanText(stripMarkdownEmphasis(s));
    if (trimmed.length < 30 || trimmed.length > 260) continue;
    const match = trimmed.match(/^([A-Z][A-Za-z0-9'"()\- ,]{2,55}?)\s+(is|are|was|were|refers to|means|defined as|created|established|passed|caused|led to|connected)\s+(.{15,})$/);
    if (!match) continue;

    const subject = cleanText(match[1]);
    const verb = match[2];
    const predicate = cleanText(match[3].replace(/[.!?]+$/, ''));
    const key = subject.toLowerCase();
    if (seenSubjects.has(key) || subject.split(/\s+/).length > 7) continue;

    seenSubjects.add(key);
    facts.push({ subject, verb, predicate, sentence: trimmed });
  }

  return facts;
}

function buildFactSentenceQuestions(facts, sourceName, rng, maxQuestions) {
  if (facts.length < 4) return [];

  const sampled = shuffleCopy(facts, rng).slice(0, maxQuestions);
  const questions = [];

  for (let i = 0; i < sampled.length; i += 1) {
    const item = sampled[i];
    const isHard = i % 3 === 2;
    const distractors = shuffleCopy(
      facts.filter((f) => f.subject.toLowerCase() !== item.subject.toLowerCase()),
      rng,
    ).slice(0, 3);
    if (distractors.length < 3) continue;

    const rawOptions = !isHard
      ? [
          { text: item.subject, isCorrect: true },
          ...distractors.map((d) => ({ text: d.subject, isCorrect: false })),
        ]
      : [
          { text: capitalizeSentenceStart(item.predicate), isCorrect: true },
          ...distractors.map((d) => ({ text: capitalizeSentenceStart(d.predicate), isCorrect: false })),
        ];

    const mixed = shuffleCopy(rawOptions, rng);
    const correctIndex = mixed.findIndex((o) => o.isCorrect);

    questions.push({
      id: `doc-${isHard ? 'h' : 'm'}-${i + 1}`,
      difficulty: isHard ? 'hard' : 'medium',
      chapter: sourceName,
      prompt: !isHard
        ? `According to your notes (${sourceName}), which subject ${item.verb} ${item.predicate}?`
        : `Based strictly on ${sourceName}, what does the document state about "${item.subject}" (${item.verb} ...)?`,
      choices: mixed.map((o) => o.text),
      correctIndex,
      explanation: item.sentence,
      source: sourceName,
    });
  }

  return questions;
}

/**
 * Parse local class study notes (Markdown/text extracted from PDF/DOCX/MD/TXT)
 * into grounded 4-choice Medium & Hard study questions with zero API calls.
 */
export function parseStudyNotesToQuestions(
  rawText,
  sourceName = 'Study Notes',
  { rng = Math.random, maxQuestions = 120 } = {},
) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    throw new Error('Document contains no readable study notes.');
  }

  const normalized = rawText.replace(/\r\n?/g, '\n');
  const pairs = extractKeyTermPairs(normalized, sourceName);

  let questions = buildKeyTermQuestions(pairs, sourceName, rng, maxQuestions);
  if (questions.length < 4) {
    const facts = extractFactSentences(normalized);
    questions = buildFactSentenceQuestions(facts, sourceName, rng, maxQuestions);
  }

  if (questions.length < 4) {
    throw new Error(
      `Could not extract at least 4 distinct term definitions or factual statements from "${sourceName}". Include at least 4 "Term: definition" lines, bullet definitions, or clear factual sentences ("X is/was ...").`,
    );
  }

  return questions;
}

/**
 * Auto-detect whether raw text is a structured Gemini Notebook Question Bank
 * or freeform Study Notes, returning validated questions ready for `NotebookQuestionDeck`.
 */
export function parseNotebookSource(rawText, sourceName = 'Gemini Notebook', options = {}) {
  const structured = parseQuestionBankMarkdown(rawText, sourceName);
  const isQuestionBank = structured.length > 0;
  const questions = isQuestionBank
    ? structured
    : parseStudyNotesToQuestions(rawText, sourceName, options);

  const mediumCount = questions.filter((q) => q.difficulty === 'medium').length;
  const hardCount = questions.filter((q) => q.difficulty === 'hard').length;

  return {
    kind: isQuestionBank ? 'question_bank' : 'study_notes',
    questions,
    mediumCount,
    hardCount,
  };
}

/**
 * Zero-repeat question deck for an 8-leg flight.
 * Never repeats any question within a single flight unless the entire
 * uploaded pool has fewer than 8 questions and runs completely dry.
 */
export class NotebookQuestionDeck {
  constructor({ questions = [], shuffle = true, rng = Math.random } = {}) {
    this._questions = Array.isArray(questions) ? [...questions] : [];
    this._shuffle = Boolean(shuffle);
    this._rng = typeof rng === 'function' ? rng : Math.random;
    this._orderedPool = [];
    this._usedIdsInFlight = new Set();
    this.resetFlight();
  }

  resetFlight() {
    this._usedIdsInFlight.clear();
    this._orderedPool = this._shuffle
      ? shuffleCopy(this._questions, this._rng)
      : [...this._questions];
  }

  draw(difficulty = 'medium') {
    if (this._questions.length === 0) {
      return null;
    }

    const target = difficulty === 'hard' ? 'hard' : 'medium';
    let candidate = this._orderedPool.find(
      (q) => q.difficulty === target && !this._usedIdsInFlight.has(q.id),
    );

    if (!candidate) {
      candidate = this._orderedPool.find((q) => !this._usedIdsInFlight.has(q.id));
    }

    if (!candidate) {
      // Only reached if a custom document has < 8 total questions and exhausted them all
      this.resetFlight();
      candidate =
        this._orderedPool.find((q) => q.difficulty === target) ||
        this._orderedPool[0] ||
        null;
    }

    if (candidate) {
      this._usedIdsInFlight.add(candidate.id);
    }
    return candidate;
  }

  getCounts() {
    const total = this._questions.length;
    const mediumTotal = this._questions.filter((q) => q.difficulty === 'medium').length;
    const hardTotal = this._questions.filter((q) => q.difficulty === 'hard').length;
    const usedThisFlight = this._usedIdsInFlight.size;
    return {
      total,
      mediumTotal,
      hardTotal,
      usedThisFlight,
      remainingThisFlight: Math.max(0, total - usedThisFlight),
    };
  }
}
