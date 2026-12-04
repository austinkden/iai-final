import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const FIXTURES_DIR = __dirname;

function escapePdfText(str) {
  return str.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

function buildTextStream(lines) {
  const commands = ['BT', '/F1 12 Tf', '16 TL', '72 740 Td'];
  for (let i = 0; i < lines.length; i += 1) {
    const escaped = escapePdfText(lines[i]);
    if (i === 0) {
      commands.push(`(${escaped}) Tj`);
    } else {
      commands.push(`T* (${escaped}) Tj`);
    }
  }
  commands.push('ET');
  return commands.join('\n') + '\n';
}

function buildPdfDocument(pageContents) {
  const objects = [];
  const pageCount = pageContents.length;
  // Object 1: Catalog
  // Object 2: Pages
  // Object 3: Font (/F1 Helvetica)
  // Objects 4..4+pageCount-1: Page dicts
  // Objects 4+pageCount..4+2*pageCount-1: Content streams
  const firstPageObj = 4;
  const firstStreamObj = firstPageObj + pageCount;
  const kidsRefs = [];
  for (let i = 0; i < pageCount; i += 1) {
    kidsRefs.push(`${firstPageObj + i} 0 R`);
  }

  objects.push({
    id: 1,
    body: '<< /Type /Catalog /Pages 2 0 R >>',
  });
  objects.push({
    id: 2,
    body: `<< /Type /Pages /Kids [ ${kidsRefs.join(' ')} ] /Count ${pageCount} >>`,
  });
  objects.push({
    id: 3,
    body: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  });

  for (let i = 0; i < pageCount; i += 1) {
    const pageObjId = firstPageObj + i;
    const streamObjId = firstStreamObj + i;
    objects.push({
      id: pageObjId,
      body: `<< /Type /Page /Parent 2 0 R /MediaBox [ 0 0 612 792 ] /Resources << /Font << /F1 3 0 R >> >> /Contents ${streamObjId} 0 R >>`,
    });
  }

  for (let i = 0; i < pageCount; i += 1) {
    const streamObjId = firstStreamObj + i;
    const streamText = pageContents[i];
    const streamLen = Buffer.byteLength(streamText, 'latin1');
    objects.push({
      id: streamObjId,
      body: `<< /Length ${streamLen} >>\nstream\n${streamText}endstream`,
    });
  }

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${obj.id} 0 obj\n${obj.body}\nendobj\n`;
  }

  const xrefOffset = Buffer.byteLength(pdf, 'latin1');
  const totalObjects = objects.length + 1;
  pdf += `xref\n0 ${totalObjects}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return Buffer.from(pdf, 'latin1');
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipArchive(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const rawBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(entry.data, 'utf8');
    const compressedBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(compressedBuf.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, compressedBuf);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(compressedBuf.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressedBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function buildMinimalPng() {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  function chunk(type, data) {
    const typeBuf = Buffer.from(type, 'ascii');
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32BE(data.length, 0);
    const crcInput = Buffer.concat([typeBuf, data]);
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(crcInput), 0);
    return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr.writeUInt8(8, 8);
  ihdr.writeUInt8(6, 9);
  ihdr.writeUInt8(0, 10);
  ihdr.writeUInt8(0, 11);
  ihdr.writeUInt8(0, 12);

  const rawScanline = Buffer.from([0, 136, 89, 255, 255]);
  const idat = zlib.deflateSync(rawScanline);

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildSampleDocx() {
  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const docRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
  </w:style>
</w:styles>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:pStyle w:val="Heading1"/></w:pPr>
      <w:r><w:t>Aerodynamics and Flight Control</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>Primary flight control surfaces govern aircraft attitude around three orthogonal axes. Ailerons on the outboard trailing edge of each wing deflect asymmetrically to control roll around the longitudinal axis.</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>The elevator on the horizontal stabilizer controls pitch around the lateral axis, while the rudder on the vertical stabilizer controls yaw around the vertical axis to coordinate turns.</w:t></w:r>
    </w:p>
    <w:p>
      <w:r><w:t>High-lift trailing-edge flaps extend downward and aft during takeoff and landing to increase wing camber and lift at lower airspeeds. In a gas turbine engine, intake air is compressed, mixed with fuel in the combustor, and accelerated through the turbine and exhaust nozzle.</w:t></w:r>
    </w:p>
  </w:body>
</w:document>`;

  return buildZipArchive([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'word/_rels/document.xml.rels', data: docRelsXml },
    { name: 'word/styles.xml', data: stylesXml },
    { name: 'word/document.xml', data: documentXml },
  ]);
}

function buildOversizedTxt() {
  const targetBytes = 21 * 1024 * 1024;
  const line = Buffer.from(
    'Aerodynamics flight briefing note: lift opposes weight and thrust opposes drag during steady cruise flight.\n',
    'utf8'
  );
  const out = Buffer.allocUnsafe(targetBytes);
  let offset = 0;
  while (offset < targetBytes) {
    const remaining = targetBytes - offset;
    if (remaining >= line.length) {
      line.copy(out, offset);
      offset += line.length;
    } else {
      line.copy(out, offset, 0, remaining);
      offset += remaining;
    }
  }
  return out;
}

export function generateAllFixtures(targetDir = FIXTURES_DIR) {
  const samplePdfPage1 = buildTextStream([
    'Soar Flight Ground School - Aerodynamics Briefing (Page 1)',
    'Four forces govern steady flight: Lift, Weight, Thrust, and Drag.',
    "Bernoulli's principle explains how faster airflow over the curved upper",
    'airfoil surface reduces static pressure relative to the lower surface.',
    'Combined with downward air deflection, this pressure differential creates lift.',
    'Exceeding the critical angle of attack (about 15 to 18 degrees) causes',
    'boundary layer airflow separation and leads to an aerodynamic stall.',
  ]);

  const samplePdfPage2 = buildTextStream([
    'Soar Flight Ground School - Atmosphere & Avionics (Page 2)',
    'The International Standard Atmosphere (ISA) defines sea-level pressure',
    'at 1013.25 hPa (29.92 inHg) and a standard temperature lapse rate of',
    'approximately 2 degrees Celsius per 1,000 feet of altitude gained.',
    'The pitot-static system compares ram air pressure against static ambient',
    'pressure to drive the cockpit airspeed indicator and altimeter.',
    'Transponder squawk code 7700 signals an emergency and 7600 signals',
    'two-way radio communications failure to air traffic control.',
  ]);

  const samplePdf = buildPdfDocument([samplePdfPage1, samplePdfPage2]);
  const imageOnlyPdf = buildPdfDocument(['q 0.5 0.3 0.9 rg 100 100 200 200 re f Q\n']);
  const sampleDocx = buildSampleDocx();
  const minimalPng = buildMinimalPng();

  const sampleMd = `# Flight Safety and Stall Recovery

## Aerodynamic Stall Recovery
- Lowering the **nose** immediately reduces the **angle of attack** below the critical threshold so smooth laminar airflow reattaches over the wing.
- Adding full **throttle** increases airspeed and minimizes altitude loss during recovery.

## Pitot Tube Blockage & Hypoxia
- If the **pitot tube** ram air inlet freezes while the drain hole remains open, the airspeed indicator drops toward zero.
- Above **12,500 ft MSL**, reduced partial pressure of oxygen causes **hypoxia**, requiring supplemental oxygen for flight crew safety.
`;

  const sampleTxt = `Jet Propulsion and Instrument Approach Procedures

A turbofan jet engine generates forward thrust in accordance with Newton's Third Law by accelerating a large mass of air rearward through the fan bypass duct and core exhaust nozzle.

During precision instrument approaches, the Instrument Landing System (ILS) provides both lateral alignment via the localizer transmitter and vertical descent path guidance via the glideslope beam.

Following heavy wide-body aircraft, pilots must avoid wake turbulence wingtip vortices by staying above the preceding aircraft's flight path and landing beyond its touchdown point.
`;

  const files = new Map([
    ['sample.pdf', samplePdf],
    ['sample.docx', sampleDocx],
    ['sample.md', Buffer.from(sampleMd, 'utf8')],
    ['sample.txt', Buffer.from(sampleTxt, 'utf8')],
    ['empty.txt', Buffer.alloc(0)],
    ['whitespace.md', Buffer.from('   \n\t\r\n   \n', 'utf8')],
    ['unsupported.xyz', Buffer.from('UNSUPPORTED_FORMAT_PAYLOAD_0123456789\n', 'utf8')],
    ['unsupported.png', minimalPng],
    ['corrupted.pdf', Buffer.from('%PDF-1.4\n1 0 obj\n<< /Truncated >>\n%%CORRUPTED_EOF\n', 'utf8')],
    [
      'corrupted.docx',
      Buffer.concat([
        Buffer.from([0x50, 0x4b, 0x03, 0x04]),
        Buffer.from('CORRUPTED_OOXML_ARCHIVE_0123456789\n', 'utf8'),
      ]),
    ],
    ['image-only.pdf', imageOnlyPdf],
    ['oversized.txt', buildOversizedTxt()],
  ]);

  const written = [];
  for (const [name, contents] of files.entries()) {
    const outPath = path.join(targetDir, name);
    fs.writeFileSync(outPath, contents);
    written.push({ name, bytes: contents.length, path: outPath });
  }
  return written;
}

export async function verifyFixtures(targetDir = FIXTURES_DIR) {
  const { default: mammoth } = await import('mammoth');
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');

  const standardFontDataUrl =
    pathToFileURL(path.resolve(targetDir, '../../node_modules/pdfjs-dist/standard_fonts') + path.sep).href;

  async function extractPdfText(filePath) {
    const data = new Uint8Array(fs.readFileSync(filePath));
    const doc = await pdfjs.getDocument({
      data,
      disableWorker: true,
      standardFontDataUrl,
      verbosity: pdfjs.VerbosityLevel.ERRORS,
    }).promise;
    let combined = '';
    for (let p = 1; p <= doc.numPages; p += 1) {
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      combined += tc.items.map((item) => item.str).join(' ') + '\n';
    }
    return { numPages: doc.numPages, text: combined.trim() };
  }

  // 1. sample.pdf
  const samplePdfResult = await extractPdfText(path.join(targetDir, 'sample.pdf'));
  if (samplePdfResult.numPages !== 2) {
    throw new Error(`Expected sample.pdf numPages === 2, got ${samplePdfResult.numPages}`);
  }
  if (samplePdfResult.text.length < 400) {
    throw new Error(`Expected sample.pdf text >= 400 chars, got ${samplePdfResult.text.length}`);
  }
  if (!samplePdfResult.text.includes('Bernoulli') || !samplePdfResult.text.includes('7700')) {
    throw new Error('sample.pdf missing expected page 1/2 aviation facts');
  }

  // 2. image-only.pdf
  const imagePdfResult = await extractPdfText(path.join(targetDir, 'image-only.pdf'));
  if (imagePdfResult.numPages !== 1 || imagePdfResult.text.length !== 0) {
    throw new Error(
      `Expected image-only.pdf numPages=1 and 0 chars, got pages=${imagePdfResult.numPages} len=${imagePdfResult.text.length}`
    );
  }

  // 3. corrupted.pdf
  let corruptedPdfFailed = false;
  try {
    await extractPdfText(path.join(targetDir, 'corrupted.pdf'));
  } catch {
    corruptedPdfFailed = true;
  }
  if (!corruptedPdfFailed) {
    throw new Error('Expected corrupted.pdf to reject during PDF parsing');
  }

  // 4. sample.docx
  const docxBuffer = fs.readFileSync(path.join(targetDir, 'sample.docx'));
  const docxResult = await mammoth.extractRawText({ buffer: docxBuffer });
  if (docxResult.value.trim().length < 350) {
    throw new Error(`Expected sample.docx text >= 350 chars, got ${docxResult.value.trim().length}`);
  }
  if (docxResult.messages.length !== 0) {
    throw new Error(`Expected sample.docx 0 mammoth warnings, got ${JSON.stringify(docxResult.messages)}`);
  }

  // 5. corrupted.docx
  let corruptedDocxFailed = false;
  try {
    await mammoth.extractRawText({ buffer: fs.readFileSync(path.join(targetDir, 'corrupted.docx')) });
  } catch {
    corruptedDocxFailed = true;
  }
  if (!corruptedDocxFailed) {
    throw new Error('Expected corrupted.docx to reject during mammoth parsing');
  }

  // 6. Text / boundary size checks
  const sampleMd = fs.readFileSync(path.join(targetDir, 'sample.md'), 'utf8');
  if (sampleMd.length < 400) {
    throw new Error(`Expected sample.md >= 400 chars, got ${sampleMd.length}`);
  }
  const sampleTxt = fs.readFileSync(path.join(targetDir, 'sample.txt'), 'utf8');
  if (sampleTxt.length < 350) {
    throw new Error(`Expected sample.txt >= 350 chars, got ${sampleTxt.length}`);
  }
  const emptyStat = fs.statSync(path.join(targetDir, 'empty.txt'));
  if (emptyStat.size !== 0) {
    throw new Error(`Expected empty.txt 0 bytes, got ${emptyStat.size}`);
  }
  const whitespace = fs.readFileSync(path.join(targetDir, 'whitespace.md'), 'utf8');
  if (whitespace.trim().length !== 0 || whitespace.length === 0) {
    throw new Error('Expected whitespace.md to be non-empty whitespace-only');
  }
  const oversizedStat = fs.statSync(path.join(targetDir, 'oversized.txt'));
  if (oversizedStat.size !== 21 * 1024 * 1024) {
    throw new Error(`Expected oversized.txt 21 MiB, got ${oversizedStat.size}`);
  }
  const pngHeader = fs.readFileSync(path.join(targetDir, 'unsupported.png')).subarray(0, 4);
  if (pngHeader.toString('hex') !== '89504e47') {
    throw new Error('Expected unsupported.png to have valid PNG magic bytes');
  }

  return {
    samplePdfPages: samplePdfResult.numPages,
    samplePdfChars: samplePdfResult.text.length,
    imageOnlyPdfChars: imagePdfResult.text.length,
    sampleDocxChars: docxResult.value.trim().length,
    sampleDocxWarnings: docxResult.messages.length,
    sampleMdChars: sampleMd.length,
    sampleTxtChars: sampleTxt.length,
    oversizedBytes: oversizedStat.size,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  const written = generateAllFixtures();
  for (const item of written) {
    console.log(`[fixtures] Wrote ${item.name} (${item.bytes} bytes)`);
  }
  if (process.argv.includes('--verify')) {
    const report = await verifyFixtures();
    console.log('[fixtures] Verification passed:', JSON.stringify(report));
  }
}
