import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import pg from 'pg'; import { after } from 'node:test';
const admin = process.env.TEST_DATABASE_URL ?? 'postgres://zbc:zbc@localhost:5432/postgres';
const db = `zbc_t_${crypto.randomBytes(6).toString('hex')}`; const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zbc-'));
const a = new pg.Client(admin); await a.connect(); await a.query(`create database ${db}`);
const u = new URL(admin); u.pathname = `/${db}`;
Object.assign(process.env, { ZBC_ENV_FILE: path.join(tmp, 'none'), DATABASE_URL: u.toString(), MASTER_KEY: crypto.randomBytes(32).toString('base64'), STORAGE_DIR: path.join(tmp, 'files'), BACKUP_DIR: path.join(tmp, 'backups'), PUBLIC_URL: 'http://zbc.test', SMTP_URL: process.env.SMTP_URL ?? '', S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? '' });
export const { app } = await import('../src/app.ts'); export const dbm = await import('../src/core/db.ts'); export const cx = await import('../src/core/crypto.ts'); export const http = await import('../src/core/http.ts');
await dbm.migrate(); export const tmpDir = tmp;
export const finish = async () => { await dbm.pool.end(); await a.query(`drop database ${db} with (force)`); await a.end(); fs.rmSync(tmp, { recursive: true, force: true }); };
if (process.env.NODE_TEST_CONTEXT) after(finish);

export type Res = { status: number; body: any; headers: Headers; raw: Response };
export class Client {
  cookie = '';
  async call(method: string, url: string, body?: any, headers: Record<string, string> = {}): Promise<Res> {
    const bin = body instanceof Uint8Array; const r = await app.request(url, { method, headers: { ...(method !== 'GET' ? { 'x-zbc': '1' } : {}), ...(body && !bin ? { 'content-type': 'application/json' } : {}), cookie: this.cookie, ...headers }, body: body === undefined ? undefined : bin ? (body as any) : JSON.stringify(body) });
    const sc = r.headers.get('set-cookie'); if (sc) this.cookie = sc.split(';')[0]; const ct = r.headers.get('content-type') ?? '';
    return { status: r.status, headers: r.headers, raw: r, body: ct.includes('json') ? await r.json() : ct.includes('octet') || ct.includes('image') ? Buffer.from(await r.arrayBuffer()) : await r.text() };
  }
  get(u: string, h?: Record<string, string>) { return this.call('GET', u, undefined, h); } post(u: string, b: any = undefined) { return this.call('POST', u, b); } patch(u: string, b: any) { return this.call('PATCH', u, b); } put(u: string, b: any) { return this.call('PUT', u, b); } del(u: string) { return this.call('DELETE', u); }
  async ok(p: Promise<Res>) { const r = await p; if (r.status !== 200) throw new Error(`HTTP ${r.status}: ${JSON.stringify(r.body)}`); return r.body; }
}
export const PASS = 'Correct-Horse-9';
export async function staff(role: string, email = `${role}@t.pk`): Promise<Client> { const u = await dbm.insert('users', { email, name: role, role, password_hash: await cx.hashPassword(PASS) }); const c = new Client(); await c.ok(c.post('/api/auth/login', { email, password: PASS })); if (role === 'super_admin') await enableMfa(c); (c as any).id = u.id; return c; }
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export const unbase32 = (s: string) => Buffer.from((([...s].map((c) => B32.indexOf(c).toString(2).padStart(5, '0')).join('')).match(/.{8}/g) ?? []).map((b) => parseInt(b, 2)));
export async function enableMfa(c: Client) { const s = await c.ok(c.post('/api/auth/mfa/setup')); const secret = unbase32(s.key); const r = await c.ok(c.post('/api/auth/mfa/enable', { code: cx.totp(secret, Math.floor(Date.now() / 30000)) })); return { secret, codes: r.recovery_codes as string[] }; }
let n = 0;
export async function product(sa: Client, extra: any = {}) { return sa.ok(sa.post('/api/products', { code: `prod_${++n}`, name: `Product ${n}`, ...extra })); }
export async function plan(sa: Client, product_id: string, extra: any = {}) { return sa.ok(sa.post('/api/plans', { product_id, name: 'Annual', type: 'annual', price_p: 1200000, max_devices: 1, ...extra })); }
export async function customer(sa: Client, extra: any = {}) { return sa.ok(sa.post('/api/customers', { name: `Customer ${++n}`, phone: '0300123456' + (n % 10), ...extra })); }
export async function sell(sa: Client, customer_id: string, plan_id: string, extra: any = {}) { return sa.ok(sa.post('/api/sales', { action: 'new', customer_id, plan_id, start_now: true, ...extra })); }
export async function portalClient(sa: Client, kind: 'customers' | 'resellers', id: string, email: string) { const { link } = await sa.ok(sa.post(`/api/${kind}/${id}/login`, { email })); const c = new Client(); await c.ok(c.post('/api/auth/accept-invite', { token: link.split('/').pop(), password: PASS })); await c.ok(c.post('/api/auth/login', { email, password: PASS })); return c; }
export const sdkFetch = (url: string, init: any) => app.request(url.replace('http://zbc.test', ''), init);
