import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const PDF_PATH = path.join(PROJECT_ROOT, 'US_History_Textbook.pdf');
const NOTES_MD_PATH = path.join(PROJECT_ROOT, 'notebook-sources', '02-US-History-Study-Notes.md');

function groupPageLines(items) {
  const bodyItems = (items || []).filter((item) => {
    if (!item || typeof item.str !== 'string') return false;
    const t = item.transform;
    if (!Array.isArray(t) || typeof t[4] !== 'number' || typeof t[5] !== 'number') return false;
    const y = t[5];
    return y > 40 && y < 748;
  });

  // Sort top-to-bottom (y descending), then left-to-right (x ascending)
  bodyItems.sort((a, b) => {
    const dy = b.transform[5] - a.transform[5];
    if (Math.abs(dy) > 3) return dy;
    return a.transform[4] - b.transform[4];
  });

  const lines = [];
  for (const item of bodyItems) {
    const y = item.transform[5];
    const x = item.transform[4];
    const lastLine = lines[lines.length - 1];
    if (!lastLine || Math.abs(lastLine.y - y) > 3.5) {
      lines.push({ y, items: [{ str: item.str, x, width: item.width || 0, font: item.fontName || '' }] });
    } else {
      lastLine.items.push({ str: item.str, x, width: item.width || 0, font: item.fontName || '' });
    }
  }

  return lines.map((line) => {
    line.items.sort((a, b) => a.x - b.x);
    let text = '';
    let prevEnd = null;
    for (const seg of line.items) {
      const s = seg.str;
      if (!s) continue;
      if (text.length > 0 && prevEnd !== null && seg.x - prevEnd > 1.5 && !/\s$/.test(text) && !/^\s/.test(s)) {
        text += ' ';
      }
      text += s;
      prevEnd = seg.x + seg.width;
    }
    return {
      y: line.y,
      xStart: line.items[0]?.x ?? 0,
      text: text.replace(/\s+/g, ' ').trim(),
      items: line.items,
    };
  }).filter((line) => line.text.length > 0);
}

function cleanInlineArtifacts(text) {
  return String(text || '')
    .replace(/Access for free at openstax\.org\.?/gi, '')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitBoldTermFromLine(line) {
  const firstItem = line.items.find((seg) => seg.str && seg.str.trim());
  if (!firstItem || !firstItem.font) {
    return null;
  }
  const termFont = firstItem.font;
  const termParts = [];
  const defParts = [];
  let inDef = false;

  for (const seg of line.items) {
    if (!inDef && seg.font === termFont) {
      termParts.push(seg.str);
    } else {
      inDef = true;
      defParts.push(seg.str);
    }
  }

  const term = cleanInlineArtifacts(termParts.join(''));
  const def = cleanInlineArtifacts(defParts.join(''));
  if (!term || !def) {
    return null;
  }
  return { term, def };
}

function formatKeyTermsLines(lines) {
  if (lines.length === 0) return '';
  const entries = [];
  let current = null;

  for (const line of lines) {
    // Key Terms entries begin at the left margin (~72pt); wrapped lines are indented (~90pt)
    if (line.xStart <= 80) {
      if (current) {
        entries.push(current);
      }
      const split = splitBoldTermFromLine(line);
      if (split) {
        current = { term: split.term, def: split.def };
      } else {
        current = { term: '', def: cleanInlineArtifacts(line.text) };
      }
    } else if (!current) {
      current = { term: '', def: cleanInlineArtifacts(line.text) };
    } else {
      current.def = cleanInlineArtifacts(`${current.def} ${line.text}`);
    }
  }
  if (current) {
    entries.push(current);
  }

  return entries
    .filter((e) => e.term || e.def)
    .map((e) => (e.term ? `- **${e.term}:** ${e.def}` : `- ${e.def}`))
    .join('\n');
}

function formatSummaryLines(lines) {
  if (lines.length === 0) return '';
  const blocks = [];
  let currentPara = '';

  for (const line of lines) {
    const isSubheading = /^\d+\.\d+\s+\S/.test(line.text) && line.text.length < 110;
    if (isSubheading) {
      if (currentPara) {
        blocks.push(cleanInlineArtifacts(currentPara));
        currentPara = '';
      }
      blocks.push(`#### ${cleanInlineArtifacts(line.text)}`);
    } else if (!currentPara) {
      currentPara = line.text;
    } else {
      currentPara += ' ' + line.text;
    }
  }
  if (currentPara) {
    blocks.push(cleanInlineArtifacts(currentPara));
  }

  return blocks.filter(Boolean).join('\n\n');
}

async function main() {
  if (!fs.existsSync(PDF_PATH)) {
    throw new Error(`Missing textbook PDF at ${PDF_PATH}`);
  }

  const pdfBytes = new Uint8Array(fs.readFileSync(PDF_PATH));
  const doc = await pdfjsLib.getDocument({ data: pdfBytes, verbosity: 0 }).promise;
  const outline = (await doc.getOutline()) || [];
  const chapterTitles = outline
    .map((entry) => String(entry?.title || '').trim())
    .filter((title) => /^Chapter\s+\d+\b/.test(title));

  if (chapterTitles.length !== 32) {
    throw new Error(`Expected 32 chapters in PDF outline, found ${chapterTitles.length}`);
  }

  // Locate each chapter's Key Terms start page (skipping TOC/front matter pages 1-15)
  const keyStartPages = [];
  for (let p = 16; p <= doc.numPages; p += 1) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const lines = groupPageLines(content.items);
    if (lines.length > 0 && /^Key Terms$/i.test(lines[0].text)) {
      keyStartPages.push(p);
    }
  }

  if (keyStartPages.length !== 32) {
    throw new Error(`Expected 32 Key Terms pages, found ${keyStartPages.length}`);
  }

  const extractedChapters = [];

  for (let i = 0; i < keyStartPages.length; i += 1) {
    const startPage = keyStartPages[i];
    const allLines = [];

    for (let p = startPage; p <= Math.min(startPage + 5, doc.numPages); p += 1) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      const pageLines = groupPageLines(content.items);
      let hitReview = false;
      for (const line of pageLines) {
        if (/^Review Questions$/i.test(line.text)) {
          hitReview = true;
          break;
        }
        allLines.push(line);
      }
      if (hitReview) break;
    }

    const summaryIdx = allLines.findIndex((line) => /^Summary$/i.test(line.text));
    if (summaryIdx < 0) {
      throw new Error(`Missing Summary heading in chapter ${i + 1} starting on page ${startPage}`);
    }

    const keyTermLines = allLines.slice(1, summaryIdx);
    const summaryLines = allLines.slice(summaryIdx + 1);

    extractedChapters.push({
      number: i + 1,
      title: chapterTitles[i],
      keyTermsMd: formatKeyTermsLines(keyTermLines),
      summaryMd: formatSummaryLines(summaryLines),
    });
  }

  fs.mkdirSync(path.dirname(NOTES_MD_PATH), { recursive: true });
  const mdParts = [
    '# U.S. History Study Notes (OpenStax Textbook — Chapters 1–32)',
    '',
    '> **Source Attribution:** Extracted directly from `US_History_Textbook.pdf` — *U.S. History* (Senior Contributing Authors: P. Scott Corbett, Volker Janssen, John M. Lund, Todd Pfannestiel, Paul Vickery, Sylvie Waskiewicz; OpenStax, Rice University, © 2021, licensed under Creative Commons Attribution 4.0 International / CC BY 4.0).',
    '>',
    '> **How to use in Gemini Notebook / NotebookLM:** Upload this Markdown file (or `US_History_Textbook.pdf` directly — 975 pages / 450,907 words / 131 MB, which fits inside NotebookLM\'s 500,000-word / 200 MB per-source cap) alongside `01-Soar-Flight-Plan-Rulebook.md` and `03-US-History-Question-Bank.md`.',
    '',
  ];

  for (const ch of extractedChapters) {
    mdParts.push(`## ${ch.title}`);
    mdParts.push('');
    mdParts.push('### Key Terms');
    mdParts.push(ch.keyTermsMd);
    mdParts.push('');
    mdParts.push('### Chapter Summary');
    mdParts.push(ch.summaryMd);
    mdParts.push('');
  }

  fs.writeFileSync(NOTES_MD_PATH, mdParts.join('\n'), 'utf8');
  await doc.destroy();

  console.log(
    `Extracted ${extractedChapters.length} chapters (${doc.numPages} PDF pages).`,
    `\n- Study Notes MD: ${path.relative(PROJECT_ROOT, NOTES_MD_PATH)} (${fs.statSync(NOTES_MD_PATH).size} bytes)`
  );
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
