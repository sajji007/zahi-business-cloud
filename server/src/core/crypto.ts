import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from './config.ts';

const scrypt = promisify(crypto.scrypt) as (p: string, s: Buffer, n: number, o: crypto.ScryptOptions) => Promise<Buffer>;
const N = 32768;
export async function hashPassword(p: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  return `scrypt$${N}$${salt.toString('base64')}$${(await scrypt(p, salt, 32, { N, r: 8, p: 1, maxmem: 128 * 1024 * 1024 })).toString('base64')}`;
}
const dummy = hashPassword(crypto.randomUUID());
/** Takes the same time when the account does not exist, so accounts cannot be discovered. */
export async function checkPassword(p: string, stored: string | null | undefined): Promise<boolean> {
  const [, n, salt, hash] = (stored ?? await dummy).split('$');
  const got = await scrypt(p, Buffer.from(salt, 'base64'), 32, { N: Number(n), r: 8, p: 1, maxmem: 128 * 1024 * 1024 });
  return crypto.timingSafeEqual(got, Buffer.from(hash, 'base64')) && !!stored;
}
export const sha256 = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex');
export const randomToken = () => crypto.randomBytes(32).toString('base64url');
export const lookupHash = (s: string) => crypto.createHmac('sha256', config.keys.lookup).update(s).digest('hex');

export function encrypt(plain: Buffer | string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', config.keys.secrets, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(text: string): Buffer {
  const b = Buffer.from(text, 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', config.keys.secrets, b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

// ---- Ed25519 with raw 32-byte keys, the form the Flutter apps use ----
const PK8 = Buffer.from('302e020100300506032b657004220420', 'hex');
const SPKI = Buffer.from('302a300506032b6570032100', 'hex');
const priv = (seed: Buffer) => crypto.createPrivateKey({ key: Buffer.concat([PK8, seed]), format: 'der', type: 'pkcs8' });
export const newSeed = () => crypto.randomBytes(32);
export const publicFromSeed = (seed: Buffer): Buffer => crypto.createPublicKey(priv(seed)).export({ format: 'der', type: 'spki' }).subarray(-32);
export const sign = (data: Buffer | string, seed: Buffer): Buffer => crypto.sign(null, Buffer.from(data as string), priv(seed));
export function verify(data: Buffer | string, sig: Buffer, pub: Buffer): boolean {
  if (pub.length !== 32 || sig.length !== 64) return false;
  try { return crypto.verify(null, Buffer.from(data as string), crypto.createPublicKey({ key: Buffer.concat([SPKI, pub]), format: 'der', type: 'spki' }), sig); } catch { return false; }
}

// ---- License keys: 100 random bits, no look-alike letters ----
const ALPHA = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const randomCode = (groups: number, size = 5) => Array.from({ length: groups }, () => Array.from({ length: size }, () => ALPHA[crypto.randomInt(32)]).join('')).join('-');
export const normalizeKey = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

// ---- TOTP (RFC 6238, SHA-1, 6 digits, 30 seconds) ----
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(b: Buffer): string { let bits = ''; for (const x of b) bits += x.toString(2).padStart(8, '0'); return (bits.match(/.{1,5}/g) ?? []).map((g) => B32[parseInt(g.padEnd(5, '0'), 2)]).join(''); }
export function totp(secret: Buffer, step: number, digits = 6): string {
  const m = Buffer.alloc(8); m.writeBigUInt64BE(BigInt(step));
  const h = crypto.createHmac('sha1', secret).update(m).digest();
  const o = h[19] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}
/** Returns the matched time step, or null. Steps at or before lastStep are refused so a code works once. */
export function matchTotp(secret: Buffer, code: string, lastStep: number, now = Date.now()): number | null {
  const s = Math.floor(now / 30000);
  for (const step of [s, s - 1, s + 1]) if (step > lastStep && totp(secret, step) === code) return step;
  return null;
}

/** Signed, expiring value used in download links. */
export function seal(data: object, ttlSeconds: number): string {
  const p = Buffer.from(JSON.stringify({ ...data, x: Math.floor(Date.now() / 1000) + ttlSeconds })).toString('base64url');
  return `${p}.${crypto.createHmac('sha256', config.keys.download).update(p).digest('base64url')}`;
}
export function unseal(t: string): any | null {
  const [p, s] = t.split('.');
  if (!p || !s) return null;
  const want = crypto.createHmac('sha256', config.keys.download).update(p).digest();
  const got = Buffer.from(s, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) return null;
  const d = JSON.parse(Buffer.from(p, 'base64url').toString());
  return d.x > Date.now() / 1000 ? d : null;
}
