import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { Server as IOServer } from 'socket.io';
import { ZodError } from 'zod';
import { openDb, type DB } from './db.ts';
import { COOKIE, cookieFrom, userFromToken } from './auth.ts';
import { HttpError } from './util.ts';
import { registerRoutes } from './routes.ts';
import { getBusinessBySlug } from './queue.ts';

export interface AppOptions {
  dbFile: string;
  dataDir?: string;
  webDist?: string;          // serve the built SPA from here if present
  allowSignup?: boolean;     // allow creating more than the first workspace
  backupKey?: string;
  logger?: boolean;
}

export interface Ctx {
  db: DB;
  opts: AppOptions;
  /** Tell every connected screen of this business that something changed. */
  broadcast: (businessId: number, extra?: { called?: { code: string; counter: string | null } }) => void;
}

export async function buildApp(opts: AppOptions) {
  const db = openDb(opts.dbFile);
  const app: FastifyInstance = Fastify({
    logger: opts.logger ? { level: 'info' } : false,
    bodyLimit: 3 * 1024 * 1024,
    requestTimeout: 30_000,
    trustProxy: process.env.QL_TRUST_PROXY === '1',
  });
  await app.register(cookie);

  const io = new IOServer(app.server, { serveClient: false, cors: { origin: false } });
  const ctx: Ctx = {
    db, opts,
    broadcast(businessId, extra) {
      const msg = { at: Date.now(), ...extra };
      io.to(`pub:${businessId}`).emit('changed', msg);
      io.to(`staff:${businessId}`).emit('changed', msg);
    },
  };

  // Staff join their business room via the session cookie; public screens join by slug.
  // Public rooms only ever receive "something changed" + a token code, never personal data.
  io.on('connection', (socket) => {
    const user = userFromToken(db, cookieFrom(socket.handshake.headers.cookie, COOKIE));
    if (user) socket.join(`staff:${user.business_id}`);
    socket.on('watch', (slug: unknown) => {
      if (typeof slug !== 'string' || slug.length > 80) return;
      const biz = getBusinessBySlug(db, slug);
      if (biz) socket.join(`pub:${biz.id}`);
    });
  });

  app.decorateRequest('user', null);
  app.addHook('onRequest', async (req) => {
    req.user = req.url.startsWith('/api/') ? userFromToken(db, req.cookies[COOKIE]) : null;
  });
  app.addHook('onSend', async (req, reply) => {
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('X-Frame-Options', 'SAMEORIGIN');
    reply.header('Referrer-Policy', 'no-referrer'); // tracking links carry ids; don't leak them
    reply.header('Content-Security-Policy', "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; frame-ancestors 'self'");
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof HttpError) return reply.status(err.status).send({ error: err.message, code: err.code });
    if (err instanceof ZodError) {
      const i = err.issues[0];
      return reply.status(400).send({ error: `${i.path.join('.') || 'input'}: ${i.message}`, code: 'validation' });
    }
    const e = err as { statusCode?: number; message: string; code?: string };
    if (e.statusCode && e.statusCode < 500) return reply.status(e.statusCode).send({ error: e.message, code: e.code ?? 'bad_request' });
    if (/UNIQUE constraint failed/.test(e.message)) return reply.status(409).send({ error: 'That already exists', code: 'duplicate' });
    req.log.error(err);
    return reply.status(500).send({ error: 'Something went wrong on the server', code: 'internal' });
  });

  registerRoutes(app, ctx);

  if (opts.webDist && fs.existsSync(path.join(opts.webDist, 'index.html'))) {
    // wildcard (default) resolves files per request, so a rebuild is picked up without a restart.
    await app.register(fastifyStatic, { root: opts.webDist, setHeaders(res, p) {
      if (p.includes(`${path.sep}assets${path.sep}`)) res.header('Cache-Control', 'public, max-age=31536000, immutable');
      else res.header('Cache-Control', 'no-cache');
    } });
    app.setNotFoundHandler((req, reply) => {
      // SPA routes get index.html; a missing file (anything with an extension) must 404, never HTML.
      const p = req.url.split('?')[0];
      if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/socket.io') && !/\.\w+$/.test(p)) return reply.sendFile('index.html');
      return reply.status(404).send({ error: 'Not found', code: 'not_found' });
    });
  }

  app.addHook('onClose', async () => { io.close(); db.close(); });
  return { app, db, io, ctx };
}
