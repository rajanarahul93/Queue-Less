import crypto from 'node:crypto';

export class HttpError extends Error {
  constructor(public status: number, message: string, public code = 'error') {
    super(message);
  }
}
export const bad = (msg: string, code = 'bad_request') => new HttpError(400, msg, code);
export const conflict = (msg: string, code = 'conflict') => new HttpError(409, msg, code);
export const notFound = (msg = 'Not found') => new HttpError(404, msg, 'not_found');
export const forbidden = (msg = 'Not allowed') => new HttpError(403, msg, 'forbidden');

/** Unguessable public identifier for tracking links (no sequential ids in public URLs). */
export const publicId = () => crypto.randomBytes(9).toString('base64url');

/** Fixed-window in-memory rate limiter. */
// shortcut: per-process memory, resets on restart; fine for one LAN server, move to the DB or a proxy if you run several instances.
export function rateLimiter(limit: number, windowMs: number) {
  const hits = new Map<string, { n: number; reset: number }>();
  return (key: string) => {
    const now = Date.now();
    const h = hits.get(key);
    if (!h || h.reset < now) {
      if (hits.size > 10_000) hits.clear();
      hits.set(key, { n: 1, reset: now + windowMs });
      return true;
    }
    return ++h.n <= limit;
  };
}

/** Phone numbers: keep digits and a leading +, 6–15 digits. */
export function normalizePhone(p?: string | null) {
  if (!p) return null;
  const s = p.trim().replace(/[\s\-().]/g, '');
  if (!/^\+?\d{6,15}$/.test(s)) throw bad('Phone number looks invalid', 'invalid_phone');
  return s;
}
