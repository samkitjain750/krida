import crypto from 'node:crypto';
import { config } from '../config.js';

export const sha256 = (v: string) => crypto.createHash('sha256').update(v).digest('hex');
export const hmac = (v: string, purpose: string) =>
  crypto.createHmac('sha256', config.APP_SECRET).update(`${purpose}:${v}`).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const randomDigits = (len: number) => {
  let s = '';
  for (let i = 0; i < len; i++) s += crypto.randomInt(0, 10).toString();
  return s;
};
/** Six-digit PIN that never starts with 0 (easier to read aloud). */
export const randomPin = () => String(crypto.randomInt(100000, 1000000));
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomCode = (len: number) =>
  Array.from({ length: len }, () => ALPHABET[crypto.randomInt(0, ALPHABET.length)]).join('');

const key = crypto.createHash('sha256').update(`pin-enc:${config.APP_SECRET}`).digest();
export function encrypt(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64url')).join('.');
}
export function decrypt(token: string): string {
  const [iv, tag, enc] = token.split('.').map((p) => Buffer.from(p, 'base64url'));
  const d = crypto.createDecipheriv('aes-256-gcm', key, iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
export const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
};
