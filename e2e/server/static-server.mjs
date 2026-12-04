import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const HOST = process.env.E2E_HOST || '127.0.0.1';
const PORT = Number(process.env.E2E_PORT || 4173);
const DIST_DIR = path.resolve(__dirname, '../../dist');
const INDEX_HTML_PATH = path.join(DIST_DIR, 'index.html');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

if (!fs.existsSync(INDEX_HTML_PATH)) {
  console.error(
    `[static-server] Missing built production bundle at ${INDEX_HTML_PATH}. Run "npm run build" before starting E2E tests.`
  );
  process.exit(1);
}

function sendText(res, statusCode, message) {
  const body = Buffer.from(message, 'utf8');
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

const server = http.createServer(async (req, res) => {
  const method = (req.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendText(res, 405, '405 Method Not Allowed');
    return;
  }

  let parsedUrl;
  let decodedPathname;
  try {
    parsedUrl = new URL(req.url || '/', `http://${HOST}:${PORT}`);
    decodedPathname = decodeURIComponent(parsedUrl.pathname);
  } catch {
    sendText(res, 400, '400 Bad Request');
    return;
  }

  if (decodedPathname === '/soar') {
    res.writeHead(301, {
      Location: `/soar/${parsedUrl.search}`,
      'Cache-Control': 'no-cache',
    });
    res.end();
    return;
  }

  const relUrlPath = decodedPathname.startsWith('/soar/')
    ? decodedPathname.slice('/soar'.length)
    : decodedPathname;

  const normalizedRel = relUrlPath === '/' ? 'index.html' : relUrlPath.replace(/^\/+/, '');
  const resolvedPath = path.resolve(DIST_DIR, normalizedRel);

  if (resolvedPath !== DIST_DIR && !resolvedPath.startsWith(DIST_DIR + path.sep)) {
    sendText(res, 403, '403 Forbidden');
    return;
  }

  let stat;
  try {
    stat = await fs.promises.stat(resolvedPath);
  } catch {
    sendText(res, 404, `404 Not Found: ${decodedPathname}`);
    return;
  }

  if (!stat.isFile()) {
    sendText(res, 404, `404 Not Found: ${decodedPathname}`);
    return;
  }

  const ext = path.extname(resolvedPath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  res.writeHead(200, {
    'Content-Type': contentType,
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });

  if (method === 'HEAD') {
    res.end();
    return;
  }

  const stream = fs.createReadStream(resolvedPath);
  stream.on('error', (err) => {
    if (!res.headersSent) {
      sendText(res, 500, `500 Internal Server Error: ${err.message}`);
    } else {
      res.destroy(err);
    }
  });
  stream.pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`[static-server] Serving ${DIST_DIR} at http://${HOST}:${PORT}/ and http://${HOST}:${PORT}/soar/`);
});

function shutdown() {
  server.close(() => {
    process.exit(0);
  });
  server.closeAllConnections?.();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
