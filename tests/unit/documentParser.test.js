import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DocumentParseError,
  MAX_EXTRACTED_CHARS,
  MAX_FILE_SIZE_BYTES,
  PARSE_ERROR_CODES,
  SUPPORTED_EXTENSIONS,
  parseDocument,
} from '../../src/ingestion/documentParser.js';

const FIXTURES_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../fixtures');

function fixtureAsFile(name, type = '') {
  const bytes = fs.readFileSync(path.join(FIXTURES_DIR, name));
  return new File([bytes], name, { type });
}

function buildBlankPdfBytes() {
  const objects = [
    { num: 1, body: '<< /Type /Catalog /Pages 2 0 R >>' },
    { num: 2, body: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>' },
    {
      num: 3,
      body: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>',
    },
    { num: 4, body: '<< /Length 6 >>\nstream\nBT ET\nendstream' },
  ];

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets[obj.num] = Buffer.byteLength(pdf, 'latin1');
    pdf += `${obj.num} 0 obj\n${obj.body}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

async function expectParseError(promise, expectedCode) {
  let caught;
  try {
    await promise;
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(DocumentParseError);
  expect(caught).toBeInstanceOf(Error);
  expect(caught.name).toBe('DocumentParseError');
  expect(caught.code).toBe(expectedCode);
  return caught;
}

describe('documentParser', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('exposes contract constants and DocumentParseError behavior', () => {
    expect(SUPPORTED_EXTENSIONS).toEqual(['.pdf', '.docx', '.md', '.txt']);
    expect(Object.isFrozen(SUPPORTED_EXTENSIONS)).toBe(true);
    expect(MAX_FILE_SIZE_BYTES).toBe(20 * 1024 * 1024);
    expect(MAX_EXTRACTED_CHARS).toBe(120_000);
    expect(PARSE_ERROR_CODES).toEqual([
      'UNSUPPORTED_TYPE',
      'EMPTY_FILE',
      'NO_TEXT_EXTRACTED',
      'CORRUPTED_FILE',
      'FILE_TOO_LARGE',
      'ABORTED',
    ]);

    const err = new DocumentParseError('bad file', 'CORRUPTED_FILE');
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe('DocumentParseError');
    expect(err.code).toBe('CORRUPTED_FILE');
    expect(err.message).toBe('bad file');
    expect(() => new DocumentParseError('invalid', 'NOT_A_CODE')).toThrow(TypeError);
  });

  it('extracts multi-page text from real sample.pdf via pdfjs-dist', async () => {
    const result = await parseDocument(fixtureAsFile('sample.pdf', 'application/pdf'));

    expect(result.fileName).toBe('sample.pdf');
    expect(result.fileType).toBe('pdf');
    expect(result.pageCount).toBe(2);
    expect(result.charCount).toBe(result.text.length);
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(result.text).toContain('Bernoulli');
    expect(result.text).toContain('critical angle of attack');
    expect(result.text).toContain('1013.25 hPa');
    expect(result.text).toContain('7700');
    expect(result.text.split('\n').length).toBeGreaterThanOrEqual(6);
  });

  it('extracts text from real sample.docx via mammoth', async () => {
    const result = await parseDocument(
      fixtureAsFile(
        'sample.docx',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      )
    );

    expect(result.fileName).toBe('sample.docx');
    expect(result.fileType).toBe('docx');
    expect(result.pageCount).toBeUndefined();
    expect(result.charCount).toBe(result.text.length);
    expect(Array.isArray(result.warnings)).toBe(true);
    expect(result.text).toContain('Ailerons');
    expect(result.text).toContain('elevator');
    expect(result.text).toContain('rudder');
    expect(result.text).toContain('turbofan');
  });

  it('extracts sample.md using native FileReader with UTF-8 encoding even when MIME is empty', async () => {
    const readAsTextSpy = vi.spyOn(globalThis.FileReader.prototype, 'readAsText');
    const result = await parseDocument(fixtureAsFile('sample.md', ''));

    expect(readAsTextSpy).toHaveBeenCalledTimes(1);
    expect(readAsTextSpy.mock.calls[0][1]).toBe('UTF-8');
    expect(result.fileName).toBe('sample.md');
    expect(result.fileType).toBe('md');
    expect(result.pageCount).toBeUndefined();
    expect(result.charCount).toBe(result.text.length);
    expect(result.text).toContain('Stall Recovery');
    expect(result.text).toContain('Pitot');
    expect(result.text).toContain('Hypoxia');
  });

  it('extracts sample.txt using native FileReader', async () => {
    const readAsTextSpy = vi.spyOn(globalThis.FileReader.prototype, 'readAsText');
    const result = await parseDocument(fixtureAsFile('sample.txt', 'text/plain'));

    expect(readAsTextSpy).toHaveBeenCalledTimes(1);
    expect(result.fileName).toBe('sample.txt');
    expect(result.fileType).toBe('txt');
    expect(result.pageCount).toBeUndefined();
    expect(result.text).toContain('Newton');
    expect(result.text).toContain('ILS');
    expect(result.text).toContain('wake turbulence');
  });

  it('rejects empty 0-byte files with EMPTY_FILE', async () => {
    await expectParseError(
      parseDocument(fixtureAsFile('empty.txt', 'text/plain')),
      'EMPTY_FILE'
    );
  });

  it('rejects unsupported extensions, legacy .doc, conflicting MIME types, and invalid inputs', async () => {
    await expectParseError(
      parseDocument(fixtureAsFile('unsupported.xyz', 'application/octet-stream')),
      'UNSUPPORTED_TYPE'
    );

    const legacyDocErr = await expectParseError(
      parseDocument(new File(['binary doc'], 'legacy.doc', { type: 'application/msword' })),
      'UNSUPPORTED_TYPE'
    );
    expect(legacyDocErr.message).toContain('.docx');

    await expectParseError(
      parseDocument(new File(['%PDF-1.4'], 'fake.pdf', { type: 'image/png' })),
      'UNSUPPORTED_TYPE'
    );

    await expectParseError(parseDocument(null), 'UNSUPPORTED_TYPE');
    await expectParseError(parseDocument(undefined), 'UNSUPPORTED_TYPE');
  });

  it('rejects corrupted PDF, corrupted DOCX, and null-byte binary text files with CORRUPTED_FILE', async () => {
    await expectParseError(
      parseDocument(fixtureAsFile('corrupted.pdf', 'application/pdf')),
      'CORRUPTED_FILE'
    );

    await expectParseError(
      parseDocument(
        new File(['not a zip archive'], 'broken.docx', {
          type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        })
      ),
      'CORRUPTED_FILE'
    );

    await expectParseError(
      parseDocument(
        new File([new Uint8Array([0x41, 0x00, 0x42])], 'binary.txt', { type: 'text/plain' })
      ),
      'CORRUPTED_FILE'
    );
  });

  it('rejects whitespace-only markdown and blank/image-only PDFs with NO_TEXT_EXTRACTED', async () => {
    await expectParseError(
      parseDocument(new File(['   \n\t\r\n  '], 'blank.md', { type: 'text/markdown' })),
      'NO_TEXT_EXTRACTED'
    );

    const blankPdfFile = new File([buildBlankPdfBytes()], 'blank.pdf', {
      type: 'application/pdf',
    });
    await expectParseError(parseDocument(blankPdfFile), 'NO_TEXT_EXTRACTED');
  });

  it('rejects files exceeding 20 MB with FILE_TOO_LARGE', async () => {
    const oversizedMock = {
      name: 'huge.txt',
      type: 'text/plain',
      size: MAX_FILE_SIZE_BYTES + 1,
      text: async () => 'x',
    };

    await expectParseError(parseDocument(oversizedMock), 'FILE_TOO_LARGE');
  });

  it('supports pre-aborted and mid-read AbortSignal cancellation', async () => {
    const preController = new AbortController();
    preController.abort();
    await expectParseError(
      parseDocument(fixtureAsFile('sample.txt', 'text/plain'), {
        signal: preController.signal,
      }),
      'ABORTED'
    );

    const midController = new AbortController();
    const abortSpy = vi.spyOn(globalThis.FileReader.prototype, 'abort');
    const origReadAsText = globalThis.FileReader.prototype.readAsText;
    vi.spyOn(globalThis.FileReader.prototype, 'readAsText').mockImplementation(function (
      blob,
      encoding
    ) {
      midController.abort();
      return origReadAsText.call(this, blob, encoding);
    });

    await expectParseError(
      parseDocument(fixtureAsFile('sample.txt', 'text/plain'), {
        signal: midController.signal,
      }),
      'ABORTED'
    );
    expect(abortSpy).toHaveBeenCalledTimes(1);

    const pdfController = new AbortController();
    const origReadAsArrayBuffer = globalThis.FileReader.prototype.readAsArrayBuffer;
    vi.spyOn(globalThis.FileReader.prototype, 'readAsArrayBuffer').mockImplementation(function (
      blob
    ) {
      pdfController.abort();
      return origReadAsArrayBuffer.call(this, blob);
    });
    await expectParseError(
      parseDocument(fixtureAsFile('sample.pdf', 'application/pdf'), {
        signal: pdfController.signal,
      }),
      'ABORTED'
    );
  });

  it('emits a warning when extracted text exceeds 120,000 characters', async () => {
    const longContent = 'A'.repeat(120_500);
    const result = await parseDocument(
      new File([longContent], 'long.txt', { type: 'text/plain' })
    );

    expect(result.charCount).toBe(120_500);
    expect(result.warnings.length).toBeGreaterThanOrEqual(1);
    expect(result.warnings.some((w) => w.includes('120,000'))).toBe(true);
  });

  it('supports uppercase extensions and duck-typed text() fallback', async () => {
    const mockFile = {
      name: 'NOTES.MD',
      type: 'text/markdown; charset=utf-8',
      size: 64,
      text: async () => '\uFEFF# Flight Notes\r\nLift opposes weight.\r\n',
    };

    const result = await parseDocument(mockFile);
    expect(result.fileType).toBe('md');
    expect(result.text).toBe('# Flight Notes\nLift opposes weight.');
  });
});
