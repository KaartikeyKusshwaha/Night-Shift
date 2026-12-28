import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const HOURS = 12;
const digest = (s: string) => createHash('sha256').update(s).digest();
/** Compares two secrets without giving away how much of them matched. */
export const sameSecret = (given: string | null | undefined, real: string | undefined) => !!real && !!given && timingSafeEqual(digest(given), digest(real));
const sign = (value: string, secret: string) => createHmac('sha256', secret).update(value).digest('hex');
export const officeReady = (env = process.env) => (env.OFFICE_PASSWORD?.length ?? 0) >= 12 && (env.SESSION_SECRET?.length ?? 0) >= 32;
export function newSession(now = Date.now(), env = process.env) {
  const until = String(now + HOURS * 3_600_000);
  return { value: `${until}.${sign(until, env.SESSION_SECRET! + env.OFFICE_PASSWORD!)}`, maxAge: HOURS * 3600 };
}
export function validSession(cookie: string | undefined, now = Date.now(), env = process.env) {
  if (!cookie || !officeReady(env)) return false;
  const [until = '', signature = ''] = cookie.split('.');
  return /^\d+$/.test(until) && Number(until) > now && sameSecret(signature, sign(until, env.SESSION_SECRET! + env.OFFICE_PASSWORD!));
}
