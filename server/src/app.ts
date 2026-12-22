import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import { config } from './config.js';
import { cors, errorHandler, limits, requireCsrfHeader } from './middleware/security.js';
import { hostRouter } from './routes/host.js';
import { publicRouter } from './routes/public.js';
import { mafiaHostRouter, mafiaPublicRouter } from './mafia/routes.js';
import { npatHostRouter, npatPublicRouter } from './npat/routes.js';
import { ochoHostRouter, ochoPublicRouter } from './ocho/routes.js';


export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.TRUST_PROXY) app.set('trust proxy', /^\d+$/.test(config.TRUST_PROXY) ? Number(config.TRUST_PROXY) : config.TRUST_PROXY);

  // The API answers JSON (and QR SVGs); the web app's own CSP is set where it is served (nginx).
  // CORP same-site lets the web app (same site, other host) show the QR <img>. HSTS is nginx's job.
  const serveClient = !!config.CLIENT_DIST;
  app.use(helmet({
    contentSecurityPolicy: serveClient ? {
      useDefaults: true,
      directives: {
        'default-src': ["'self'"],
        'img-src': ["'self'", 'data:', 'blob:'],
        'style-src': ["'self'", "'unsafe-inline'"],
        'script-src': ["'self'"],
        'connect-src': ["'self'", 'ws:', 'wss:'],
        'font-src': ["'self'", 'data:'],
        'upgrade-insecure-requests': null,
      },
    } : { useDefaults: false, directives: { 'default-src': ["'none'"], 'frame-ancestors': ["'none'"], 'img-src': ["'self'"], 'style-src': ["'unsafe-inline'"] } },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'same-site' },
    hsts: false,
  }));
  app.use(compression());
  app.use(cookieParser());
  app.use(express.json({ limit: '16kb' }));
  // Compact access log: every state-changing API call, every error and anything slow (polls stay quiet).
  if (config.NODE_ENV !== 'test' && process.env.LOG_REQUESTS !== 'false') {
    app.use('/api', (req, res, next) => {
      const t0 = process.hrtime.bigint();
      res.on('finish', () => {
        const ms = Number(process.hrtime.bigint() - t0) / 1e6;
        if (req.method !== 'GET' || res.statusCode >= 400 || ms > 1000) {
          console.log(`[http] ${new Date().toISOString()} ${req.method} ${req.originalUrl.split('?')[0].replace(/\/(tv|state)\/[A-Za-z0-9_-]{16,}/, '/$1/…')} ${res.statusCode} ${ms.toFixed(0)}ms`);
        }
      });
      next();
    });
  }

  app.use('/api', cors, limits.api, requireCsrfHeader, (_req, res, next) => { res.set('Cache-Control', 'no-store'); next(); });
  // Game modules (separate routes; mounted before Bingo routers).
  app.use('/api/mafia/host', mafiaHostRouter);
  app.use('/api/mafia', mafiaPublicRouter);
  app.use('/api/npat/host', npatHostRouter);
  app.use('/api/npat', npatPublicRouter);
  app.use('/api/ocho/host', ochoHostRouter);
  app.use('/api/ocho', ochoPublicRouter);
  app.use('/api/host', hostRouter);
  app.use('/api', publicRouter);
  app.use('/api', (_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }); });

  // Production serves the web app separately (nginx, static). Only when CLIENT_DIST is set (local /
  // single-origin use) does the API also serve a built client, with a single-page-app fallback.
  const dist = config.CLIENT_DIST ? path.resolve(config.CLIENT_DIST) : '';
  if (dist && fs.existsSync(path.join(dist, 'index.html'))) {
    app.use(express.static(dist, {
      index: false,
      redirect: false, // route folders (join/index.html …) exist for static hosts; here the SPA fallback below serves them
      setHeaders: (res, file) => {
        if (file.includes(`${path.sep}assets${path.sep}`)) res.set('Cache-Control', 'public, max-age=31536000, immutable');
        else res.set('Cache-Control', 'no-cache');
      },
    }));
    app.get(/^(?!\/api|\/socket\.io).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache').sendFile(path.join(dist, 'index.html'));
    });
  } else {
    // API-only host (production): browsers get a short HTML page (no redirect — that was confusing);
    // curl / monitors that prefer JSON get a tiny JSON answer.
    app.get('/', (req, res) => {
      const site = config.clientOrigins[0] ?? '';
      res.set('Cache-Control', 'no-store');
      if (req.accepts(['json', 'html']) === 'html') {
        const link = site
          ? `<p>The playable website is at <a href="${site}/">${site.replace(/^https?:\/\//, '')}</a>.</p>`
          : '<p>This host only serves the API.</p>';
        return res.type('html').send(
          `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Krida API</title>`
          + `<style>body{font-family:system-ui,sans-serif;max-width:36rem;margin:3rem auto;padding:0 1.25rem;line-height:1.5;color:#0b1b3a}`
          + `a{color:#9a7b2f}code{background:#f4f1ea;padding:.1em .35em;border-radius:.25rem}</style></head><body>`
          + `<h1>Krida API</h1><p>This address is the <strong>API</strong> (JSON + live updates), not the game website.</p>${link}`
          + `<p>Health check: <a href="/api/health"><code>/api/health</code></a></p></body></html>`,
        );
      }
      res.json({ ok: true, name: 'Krida API', website: site || undefined });
    });
    app.get('/favicon.ico', (_req, res) => { res.set('Cache-Control', 'public, max-age=31536000, immutable').status(204).end(); });
  }
  // Unknown non-API paths: a small JSON 404 rather than Express's HTML "Cannot GET …" page.
  app.use((_req, res) => { res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Not found' } }); });

  app.use(errorHandler);
  return app;
}
