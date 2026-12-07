import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { handleApiRequest } from './worker/extractor';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // API Routes (/api/html5, /api/proxy, /api/subtitles, /api/health)
  app.use('/api', async (req, res, next) => {
    try {
      const proto =
        String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
      const host =
        String(req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`)
          .split(',')[0]
          .trim();
      const fullUrl = `${proto}://${host}${req.originalUrl}`;

      const webHeaders = new Headers();
      if (req.headers.range) webHeaders.set('Range', String(req.headers.range));
      if (req.headers.accept) webHeaders.set('Accept', String(req.headers.accept));

      const webReq = new Request(fullUrl, {
        method: req.method,
        headers: webHeaders,
      });

      const apiRes = await handleApiRequest(webReq, {
        EXTRACTOR_UPSTREAM_URL: process.env.EXTRACTOR_UPSTREAM_URL,
        WYZIE_API_KEY: process.env.WYZIE_API_KEY,
        SUBDL_API_KEY: process.env.SUBDL_API_KEY,
      });

      if (!apiRes) {
        next();
        return;
      }

      res.status(apiRes.status);
      apiRes.headers.forEach((value, key) => {
        res.setHeader(key, value);
      });

      if (!apiRes.body || req.method === 'HEAD') {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(
        apiRes.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>
      );
      nodeStream.on('error', () => {
        if (!res.headersSent) res.status(502);
        res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error interno en el extractor.' });
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BY_MONTA server listening on port ${PORT}`);
  });
}

startServer();
