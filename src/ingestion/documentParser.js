import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import mammoth from 'mammoth';

export const SUPPORTED_EXTENSIONS = Object.freeze(['.pdf', '.docx', '.md', '.txt']);
export const MAX_FILE_SIZE_BYTES = 20 * 1024 * 1024;
export const MAX_EXTRACTED_CHARS = 120_000;
export const PARSE_ERROR_CODES = Object.freeze([
  'UNSUPPORTED_TYPE',
  'EMPTY_FILE',
  'NO_TEXT_EXTRACTED',
  'CORRUPTED_FILE',
  'FILE_TOO_LARGE',
  'ABORTED',
]);

const ALLOWED_MIMES_BY_EXTENSION = Object.freeze({
  '.pdf': new Set(['', 'application/octet-stream', 'application/pdf', 'application/x-pdf']),
  '.docx': new Set([
    '',
    'application/octet-stream',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/zip',
    'application/x-zip-compressed',
  ]),
  '.md': new Set(['', 'application/octet-stream', 'text/markdown', 'text/x-markdown', 'text/plain']),
  '.txt': new Set(['', 'application/octet-stream', 'text/plain']),
});

let pdfConfigured = false;

export class DocumentParseError extends Error {
  constructor(message, code, options) {
    if (!PARSE_ERROR_CODES.includes(code)) {
      throw new TypeError(`Invalid DocumentParseError code: ${String(code)}`);
    }
    super(message, options);
    this.name = 'DocumentParseError';
    this.code = code;
  }
}

function ensurePromiseWithResolvers() {
  if (typeof Promise.withResolvers !== 'function') {
    Promise.withResolvers = function withResolvers() {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };
  }
}

async function configurePdfWorker() {
  if (pdfConfigured) return;
  pdfConfigured = true;

  const isNodeRuntime =
    typeof process !== 'undefined' && Boolean(process.versions && process.versions.node);
  if (isNodeRuntime) {
    if (typeof import.meta.resolve === 'function') {
      try {
        pdfjsLib.GlobalWorkerOptions.workerSrc = import.meta.resolve(
          'pdfjs-dist/build/pdf.worker.min.mjs'
        );
        return;
      } catch {
        // Fall through to Node module resolution
      }
    }
    try {
      const nodeModuleId = 'node:module';
      const nodeUrlId = 'node:url';
      const [{ createRequire }, { pathToFileURL }] = await Promise.all([
        import(/* @vite-ignore */ nodeModuleId),
        import(/* @vite-ignore */ nodeUrlId),
      ]);
      const baseHref =
        typeof import.meta.url === 'string' && import.meta.url.startsWith('file://')
          ? import.meta.url
          : pathToFileURL(`${process.cwd()}/package.json`).href;
      const require = createRequire(baseHref);
      const workerPath = require.resolve('pdfjs-dist/build/pdf.worker.min.mjs');
      pdfjsLib.GlobalWorkerOptions.workerSrc = pathToFileURL(workerPath).href;
      return;
    } catch {
      // Fall through to Vite asset URL
    }
  }
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;
}

function throwIfAborted(signal) {
  if (signal?.aborted) {
    throw new DocumentParseError('Document parsing was aborted.', 'ABORTED');
  }
}

function getLowerExtension(fileName) {
  const trimmed = fileName.trim();
  const dotIndex = trimmed.lastIndexOf('.');
  if (dotIndex < 0) return '';
  return trimmed.slice(dotIndex).toLowerCase();
}

function normalizeMimeType(mimeType) {
  if (typeof mimeType !== 'string') return '';
  return mimeType.split(';')[0].trim().toLowerCase();
}

function isBlobInstance(file) {
  return typeof Blob === 'undefined' || file instanceof Blob;
}

function readWithFileReader(file, mode, signal) {
  throwIfAborted(signal);

  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    let settled = false;

    const cleanup = () => {
      if (signal && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      reader.onload = null;
      reader.onabort = null;
      reader.onerror = null;
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      try {
        reader.abort();
      } catch {
        // Ignore errors from aborting an inactive FileReader
      }
      cleanup();
      reject(new DocumentParseError('Document reading was aborted.', 'ABORTED'));
    };

    if (signal && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    reader.onload = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(reader.result);
    };

    reader.onabort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new DocumentParseError('Document reading was aborted.', 'ABORTED'));
    };

    reader.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new DocumentParseError('Failed to read file contents.', 'CORRUPTED_FILE', {
          cause: reader.error,
        })
      );
    };

    try {
      if (mode === 'text') {
        reader.readAsText(file, 'UTF-8');
      } else {
        reader.readAsArrayBuffer(file);
      }
    } catch (err) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(
          new DocumentParseError('Failed to read file contents.', 'CORRUPTED_FILE', {
            cause: err,
          })
        );
      }
    }
  });
}

async function readTextWithFileReader(file, signal) {
  throwIfAborted(signal);

  let rawText;
  if (typeof FileReader === 'function' && isBlobInstance(file)) {
    const result = await readWithFileReader(file, 'text', signal);
    rawText = String(result ?? '');
  } else if (typeof file.text === 'function') {
    rawText = String(await file.text());
    throwIfAborted(signal);
  } else {
    throw new DocumentParseError('Unable to read text file.', 'CORRUPTED_FILE');
  }

  if (/\u0000/.test(rawText)) {
    throw new DocumentParseError('Binary data detected in text file.', 'CORRUPTED_FILE');
  }

  return rawText;
}

async function readArrayBuffer(file, signal) {
  throwIfAborted(signal);

  if (typeof FileReader === 'function' && isBlobInstance(file)) {
    const result = await readWithFileReader(file, 'arrayBuffer', signal);
    if (!(result instanceof ArrayBuffer)) {
      throw new DocumentParseError('Failed to read binary file contents.', 'CORRUPTED_FILE');
    }
    return result;
  }

  if (typeof file.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer();
    throwIfAborted(signal);
    if (buffer instanceof ArrayBuffer) {
      return buffer;
    }
    if (ArrayBuffer.isView(buffer)) {
      return buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
    }
  }

  throw new DocumentParseError('Unable to read binary file contents.', 'CORRUPTED_FILE');
}

function reconstructPageText(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return '';
  }

  let output = '';
  let prevStr = '';
  let prevHasEOL = false;
  let prevX = null;
  let prevY = null;
  let prevWidth = 0;

  for (const item of items) {
    if (!item || typeof item.str !== 'string') {
      continue;
    }

    const str = item.str;
    const transform = Array.isArray(item.transform) ? item.transform : null;
    const hasCoords = transform && typeof transform[4] === 'number' && typeof transform[5] === 'number';
    const x = hasCoords ? transform[4] : null;
    const y = hasCoords ? transform[5] : null;
    const width = typeof item.width === 'number' ? item.width : 0;

    if (str.length === 0) {
      if (item.hasEOL) {
        prevHasEOL = true;
      }
      continue;
    }

    if (output.length > 0) {
      const yChanged = hasCoords && prevY !== null && Math.abs(y - prevY) > 4;
      if (prevHasEOL || yChanged) {
        if (!output.endsWith('\n')) {
          output += '\n';
        }
      } else {
        const endsWithSpace = /\s$/.test(prevStr);
        const startsWithSpace = /^\s/.test(str);
        const hasGap =
          hasCoords && prevX !== null ? x - (prevX + prevWidth) > 1.5 : true;
        if (!endsWithSpace && !startsWithSpace && hasGap) {
          output += ' ';
        }
      }
    }

    output += str;
    prevStr = str;
    prevHasEOL = Boolean(item.hasEOL);
    prevX = x;
    prevY = y;
    prevWidth = width;
  }

  return output;
}

async function extractPdfText(file, signal) {
  ensurePromiseWithResolvers();
  await configurePdfWorker();

  const arrayBuffer = await readArrayBuffer(file, signal);
  throwIfAborted(signal);

  let loadingTask = null;
  let pdfDoc = null;

  const onAbort = () => {
    if (loadingTask && typeof loadingTask.destroy === 'function') {
      Promise.resolve(loadingTask.destroy()).catch(() => {});
    }
  };

  if (signal && typeof signal.addEventListener === 'function') {
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    loadingTask = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      verbosity: 0,
    });

    pdfDoc = await loadingTask.promise;
    throwIfAborted(signal);

    const pageTexts = [];
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum += 1) {
      throwIfAborted(signal);
      const page = await pdfDoc.getPage(pageNum);
      throwIfAborted(signal);
      const textContent = await page.getTextContent();
      const pageText = reconstructPageText(textContent?.items);
      if (pageText.trim().length > 0) {
        pageTexts.push(pageText.trim());
      }
    }

    return {
      rawText: pageTexts.join('\n\n'),
      pageCount: pdfDoc.numPages,
      warnings: [],
    };
  } catch (err) {
    if (err instanceof DocumentParseError) {
      throw err;
    }
    if (signal?.aborted) {
      throw new DocumentParseError('Document parsing was aborted.', 'ABORTED', { cause: err });
    }
    throw new DocumentParseError(
      'Unable to parse PDF file. It may be corrupted or encrypted.',
      'CORRUPTED_FILE',
      { cause: err }
    );
  } finally {
    if (signal && typeof signal.removeEventListener === 'function') {
      signal.removeEventListener('abort', onAbort);
    }
    if (pdfDoc && typeof pdfDoc.destroy === 'function') {
      await Promise.resolve(pdfDoc.destroy()).catch(() => {});
    } else if (loadingTask && typeof loadingTask.destroy === 'function') {
      await Promise.resolve(loadingTask.destroy()).catch(() => {});
    }
  }
}

async function extractDocxText(file, signal) {
  const arrayBuffer = await readArrayBuffer(file, signal);
  throwIfAborted(signal);

  const bytes = new Uint8Array(arrayBuffer);
  if (bytes.length < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new DocumentParseError(
      'Unable to parse DOCX file. It does not appear to be a valid ZIP/DOCX archive.',
      'CORRUPTED_FILE'
    );
  }

  try {
    const extractRawText = mammoth.extractRawText ?? mammoth.default?.extractRawText;
    if (typeof extractRawText !== 'function') {
      throw new Error('mammoth.extractRawText is unavailable');
    }

    const input = {
      arrayBuffer,
      ...(typeof Buffer !== 'undefined' ? { buffer: Buffer.from(arrayBuffer) } : {}),
    };
    const result = await extractRawText(input);
    throwIfAborted(signal);

    const warnings = Array.isArray(result?.messages)
      ? result.messages.map((m) => m?.message).filter(Boolean)
      : [];

    return {
      rawText: String(result?.value ?? ''),
      warnings,
    };
  } catch (err) {
    if (err instanceof DocumentParseError) {
      throw err;
    }
    if (signal?.aborted) {
      throw new DocumentParseError('Document parsing was aborted.', 'ABORTED', { cause: err });
    }
    throw new DocumentParseError(
      'Unable to parse DOCX file. It may be corrupted.',
      'CORRUPTED_FILE',
      { cause: err }
    );
  }
}

function normalizeExtractedText(rawText) {
  return String(rawText ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function parseDocument(file, { signal } = {}) {
  throwIfAborted(signal);

  if (!file || typeof file !== 'object' || typeof file.name !== 'string' || !file.name.trim()) {
    throw new DocumentParseError('No valid file provided.', 'UNSUPPORTED_TYPE');
  }

  const ext = getLowerExtension(file.name);
  if (ext === '.doc') {
    throw new DocumentParseError(
      'Legacy .doc files are not supported. Please convert to .docx, .pdf, .md, or .txt.',
      'UNSUPPORTED_TYPE'
    );
  }

  if (!SUPPORTED_EXTENSIONS.includes(ext)) {
    throw new DocumentParseError(
      `Unsupported file extension "${ext || '(none)'}". Supported formats: ${SUPPORTED_EXTENSIONS.join(', ')}.`,
      'UNSUPPORTED_TYPE'
    );
  }

  const mime = normalizeMimeType(file.type);
  const allowedMimes = ALLOWED_MIMES_BY_EXTENSION[ext];
  if (mime && !allowedMimes.has(mime)) {
    throw new DocumentParseError(
      `File MIME type "${mime}" is incompatible with ${ext} files.`,
      'UNSUPPORTED_TYPE'
    );
  }

  if (typeof file.size !== 'number' || Number.isNaN(file.size) || file.size <= 0) {
    throw new DocumentParseError('The selected file is empty (0 bytes).', 'EMPTY_FILE');
  }

  if (file.size > MAX_FILE_SIZE_BYTES) {
    throw new DocumentParseError(
      'File exceeds the 20 MB maximum size limit.',
      'FILE_TOO_LARGE'
    );
  }

  const fileType = ext.slice(1);
  let rawText = '';
  let pageCount;
  let warnings = [];

  if (fileType === 'md' || fileType === 'txt') {
    rawText = await readTextWithFileReader(file, signal);
  } else if (fileType === 'pdf') {
    const pdfResult = await extractPdfText(file, signal);
    rawText = pdfResult.rawText;
    pageCount = pdfResult.pageCount;
    warnings = pdfResult.warnings;
  } else if (fileType === 'docx') {
    const docxResult = await extractDocxText(file, signal);
    rawText = docxResult.rawText;
    warnings = docxResult.warnings;
  }

  throwIfAborted(signal);

  const text = normalizeExtractedText(rawText);
  if (text.length === 0) {
    throw new DocumentParseError(
      'No readable text could be extracted from the document.',
      'NO_TEXT_EXTRACTED'
    );
  }

  if (text.length > MAX_EXTRACTED_CHARS) {
    warnings.push(
      'Document exceeds 120,000 characters; question generation may use an excerpt.'
    );
  }

  return {
    fileName: file.name,
    fileType,
    text,
    charCount: text.length,
    ...(pageCount !== undefined ? { pageCount } : {}),
    warnings,
  };
}
