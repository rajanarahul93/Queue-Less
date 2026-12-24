import crypto from 'node:crypto';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { DB } from './db.ts';
import { HttpError, forbidden } from './util.ts';

export type Role = 'admin' | 'receptionist' | 'staff';
export interface SessionUser {
  id: number; business_id: number; name: string; email: string; role: Role; is_owner: number;
}

export const COOKIE = 'ql_session';
const SESSION_MS = 7 * 24 * 3600 * 1000;

// scrypt from the standard library; parameters per OWASP guidance (N=2^15, r=8, p=1).
const SCRYPT = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
export function hashPassword(pw: string) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(pw, salt, 32, SCRYPT);
  return `scrypt$${salt.toString('base64')}$${hash.toString('base64')}`;
}
export function verifyPassword(pw: string, stored: string) {
  const [alg, salt, hash] = stored.split('$');
  if (alg !== 'scrypt' || !salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const got = crypto.scryptSync(pw, Buffer.from(salt, 'base64'), expected.length, SCRYPT);
  return crypto.timingSafeEqual(got, expected);
}

const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex');

export function createSession(db: DB, userId: number) {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = Date.now();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?,?,?,?)').run(sha(token), userId, now + SESSION_MS, now);
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  return { token, maxAge: SESSION_MS / 1000 };
}

export function destroySession(db: DB, token?: string) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(token));
}

export function userFromToken(db: DB, token?: string): SessionUser | null {
  if (!token) return null;
  return (db.prepare(`
    SELECT u.id, u.business_id, u.name, u.email, u.role, u.is_owner
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(sha(token), Date.now()) as SessionUser) ?? null;
}

/** Minimal cookie header parser for the Socket.IO handshake. */
export function cookieFrom(header: string | undefined, name: string) {
  for (const part of (header ?? '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

// What each role may do. Admin (incl. owner) can do everything.
const PERMS: Record<string, Role[]> = {
  'queue.view': ['admin', 'receptionist', 'staff'],
  'queue.create': ['admin', 'receptionist'],
  'queue.serve': ['admin', 'receptionist', 'staff'],      // call/recall/start/complete/no-show/skip at a counter
  'queue.manage': ['admin', 'receptionist'],              // cancel, requeue, transfer, edit customer details
  'queue.prioritize': ['admin', 'receptionist'],
  'appointments.manage': ['admin', 'receptionist'],
  'analytics.view': ['admin'],
  'settings.manage': ['admin'],
  'audit.view': ['admin'],
  'data.erase': ['admin'],
  'ai.use': ['admin', 'receptionist', 'staff'],
};
export type Perm = keyof typeof PERMS;
export const can = (u: SessionUser, p: Perm) => PERMS[p].includes(u.role);

export function requireUser(req: FastifyRequest): SessionUser {
  if (!req.user) throw new HttpError(401, 'Please sign in', 'unauthenticated');
  return req.user;
}
export function requirePerm(req: FastifyRequest, p: Perm) {
  const u = requireUser(req);
  if (!can(u, p)) throw forbidden(`Your role (${u.role}) cannot do this`);
  return u;
}

declare module 'fastify' {
  interface FastifyRequest { user: SessionUser | null }
}
export type { FastifyReply };
