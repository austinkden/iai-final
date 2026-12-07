import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  parseQuestionBankMarkdown,
  parseStudyNotesToQuestions,
  parseNotebookSource,
  NotebookQuestionDeck,
} from '../../src/ingestion/notebookParser.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..', '..');

const QUESTION_BANK_MD = fs.readFileSync(
  path.join(PROJECT_ROOT, 'notebook-sources', '03-US-History-Question-Bank.md'),
  'utf8',
);
const STUDY_NOTES_MD = fs.readFileSync(
  path.join(PROJECT_ROOT, 'notebook-sources', '02-US-History-Study-Notes.md'),
  'utf8',
);

describe('notebookParser & Bundled Gemini Notebook Sources', () => {
  it('parses notebook-sources/03-US-History-Question-Bank.md into 15 Medium and 10 Hard validated questions', () => {
    const parsed = parseNotebookSource(QUESTION_BANK_MD, '03-US-History-Question-Bank.md');
    expect(parsed.kind).toBe('question_bank');
    expect(parsed.questions).toHaveLength(25);
    expect(parsed.mediumCount).toBe(15);
    expect(parsed.hardCount).toBe(10);

    const ids = new Set();
    for (const q of parsed.questions) {
      expect(ids.has(q.id)).toBe(false);
      ids.add(q.id);
      expect(q.choices).toHaveLength(4);
      expect(q.correctIndex).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex).toBeLessThanOrEqual(3);
      expect(q.chapter).toMatch(/Chapter\s+\d+/);
      expect(q.explanation.length).toBeGreaterThan(20);
    }
  });

  it('parses notebook-sources/02-US-History-Study-Notes.md locally with zero API keys', () => {
    const parsed = parseNotebookSource(STUDY_NOTES_MD, '02-US-History-Study-Notes.md');
    expect(parsed.kind).toBe('study_notes');
    expect(parsed.questions.length).toBeGreaterThanOrEqual(80);
    expect(parsed.mediumCount).toBeGreaterThan(0);
    expect(parsed.hardCount).toBeGreaterThan(0);

    for (const q of parsed.questions.slice(0, 12)) {
      expect(q.choices).toHaveLength(4);
      expect(new Set(q.choices).size).toBe(4);
      expect(q.explanation.length).toBeGreaterThan(15);
    }
  });

  it('parses custom plain-text study notes locally and rejects insufficient files', () => {
    const plainNotes = [
      'Photosynthesis is the biological process where plants convert sunlight into chemical energy.',
      'Chlorophyll is the green pigment inside chloroplasts that absorbs red and blue light.',
      'Stomata are microscopic leaf pores that regulate carbon dioxide intake and water vapor release.',
      'Calvin Cycle is the light-independent stage that fixes carbon dioxide into glucose sugars.',
      'Mitochondria are cellular organelles that generate ATP through aerobic respiration.',
    ].join(' ');

    const questions = parseStudyNotesToQuestions(plainNotes, 'biology-notes.txt');
    expect(questions.length).toBeGreaterThanOrEqual(4);
    for (const q of questions) {
      expect(q.choices).toHaveLength(4);
      expect(q.correctIndex).toBeGreaterThanOrEqual(0);
      expect(q.correctIndex).toBeLessThanOrEqual(3);
    }

    expect(() => parseStudyNotesToQuestions('Too short.', 'tiny.txt')).toThrow(
      /at least 4 distinct/i,
    );
    expect(parseQuestionBankMarkdown('# Not a bank')).toEqual([]);
  });

  it('never repeats any question within a single flight in NotebookQuestionDeck', () => {
    const parsed = parseNotebookSource(QUESTION_BANK_MD);
    const deck = new NotebookQuestionDeck({ questions: parsed.questions, shuffle: true });

    const seen = new Set();
    for (let i = 0; i < 15; i += 1) {
      const q = deck.draw('medium');
      expect(q).not.toBeNull();
      expect(q.difficulty).toBe('medium');
      expect(seen.has(q.id)).toBe(false);
      seen.add(q.id);
    }
    for (let i = 0; i < 10; i += 1) {
      const q = deck.draw('hard');
      expect(q).not.toBeNull();
      expect(q.difficulty).toBe('hard');
      expect(seen.has(q.id)).toBe(false);
      seen.add(q.id);
    }
    expect(seen.size).toBe(25);
    expect(deck.getCounts().remainingThisFlight).toBe(0);

    deck.resetFlight();
    expect(deck.getCounts().usedThisFlight).toBe(0);
    expect(deck.getCounts().remainingThisFlight).toBe(25);
  });
});
