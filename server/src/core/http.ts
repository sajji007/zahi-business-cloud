import { Hono, type Context } from 'hono';
import { getCookie } from 'hono/cookie';
import { z } from 'zod';
import { config } from './config.ts';
import { insert, one, q, tx, type Row } from './db.ts';
import { sha256 } from './crypto.ts';

export class Fail extends Error {
  status: number; code: string;
  constructor(status: number, code: string, message: string) { super(message); this.status = status; this.code = code; }
}
export const bad = (m: string, code = 'invalid') => new Fail(400, code, m);
export const missing = (what: string) => new Fail(404, 'not_found', `${what} not found`);

export const PERMISSIONS = ['dashboard.read', 'products.read', 'products.write', 'plans.write', 'customers.read', 'customers.write', 'customers.export', 'licenses.read', 'licenses.write', 'devices.read', 'devices.write', 'finance.read', 'finance.write',
  'releases.read', 'releases.write', 'releases.publish', 'resellers.read', 'resellers.write', 'support.read', 'support.write', 'kb.write', 'reports.read', 'notifications.write', 'settings.write', 'users.write', 'audit.read', 'backups.manage', 'keys.manage'] as const;
export type Permission = typeof PERMISSIONS[number];
const ROLE: Record<string, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  admin: PERMISSIONS.filter((p) => !['keys.manage', 'users.write', 'backups.manage'].includes(p)),
  finance_manager: ['dashboard.read', 'products.read', 'customers.read', 'licenses.read', 'finance.read', 'finance.write', 'resellers.read', 'reports.read'],
  product_manager: ['dashboard.read', 'products.read', 'products.write', 'plans.write', 'releases.read', 'releases.write', 'releases.publish', 'kb.write'],
  license_manager: ['dashboard.read', 'products.read', 'customers.read', 'customers.write', 'licenses.read', 'licenses.write', 'devices.read', 'devices.write'],
  support_agent: ['products.read', 'customers.read', 'licenses.read', 'devices.read', 'support.read', 'support.write', 'kb.write'],
  reseller: [], customer: [],
};
export function permissionsOf(u: Row): Permission[] {
  if (u.role === 'super_admin') return [...PERMISSIONS];
  if (u.role === 'customer' || u.role === 'reseller') return [];
  return [...new Set([...ROLE[u.role], ...u.grants])].filter((p) => !u.revokes.includes(p)) as Permission[];
}

export type Ctx = { c: Context; user: Row; ip: string; params: Record<string, string>; query: Record<string, string>; body: any; audit: (action: string, entity?: string, id?: string, details?: Row) => Promise<void> };
type Access = Permission | 'public' | 'login' | 'staff' | 'customer' | 'reseller' | 'mfa_pending';
type Opts = { body?: z.ZodType; tx?: boolean; raw?: boolean; limit?: [count: number, seconds: number] };

export const app = new Hono();
const buckets = new Map<string, { n: number; until: number }>();
export function rateLimit(key: string, count: number, seconds: number) {
  const now = Date.now();
  if (buckets.size > 50000) for (const [k, b] of buckets) if (b.until < now) buckets.delete(k);
  const b = buckets.get(key);
  if (!b || b.until < now) { buckets.set(key, { n: 1, until: now + seconds * 1000 }); return; }
  if (++b.n > count) throw new Fail(429, 'too_many_requests', 'Too many attempts. Please wait and try again.');
}
export const resetRateLimits = () => buckets.clear();

function clientIp(c: Context): string {
  if (config.trustProxy) { const f = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',').at(-1)?.trim(); if (f) return f; }
  return (c.env as any)?.incoming?.socket?.remoteAddress ?? 'local';
}
const reply = (c: Context, e: unknown) => {
  if (e instanceof Fail) return c.json({ error: { code: e.code, message: e.message } }, e.status as 400);
  if (e instanceof z.ZodError) { const i = e.issues[0]; return c.json({ error: { code: 'invalid', message: `${i.path.join('.') || 'input'}: ${i.message}`, fields: e.issues.map((x) => x.path.join('.')) } }, 400); }
  const pgc = (e as any)?.code;
  if (pgc === '23505') return c.json({ error: { code: 'duplicate', message: 'This already exists' } }, 409);
  if (pgc === '23503') return c.json({ error: { code: 'in_use', message: 'This is linked to other records. Archive it instead.' } }, 409);
  if (pgc === '23514' || pgc === '22P02' || pgc === '22003') return c.json({ error: { code: 'invalid', message: 'A value is not allowed' } }, 400);
  if (pgc === 'ZB001') return c.json({ error: { code: 'protected', message: (e as Error).message } }, 409);
  console.error(new Date().toISOString(), c.req.method, c.req.path, e);
  return c.json({ error: { code: 'server', message: 'Something went wrong on the server' } }, 500);
};
app.onError((e, c) => reply(c, e));
app.use('*', async (c, next) => {
  await next();
  c.header('X-Content-Type-Options', 'nosniff'); c.header('X-Frame-Options', 'DENY'); c.header('Referrer-Policy', 'no-referrer');
  if (config.secureCookies) c.header('Strict-Transport-Security', 'max-age=31536000');
  if (!c.res.headers.has('Content-Security-Policy')) c.header('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
  if (c.req.path.startsWith('/api') && !c.res.headers.has('Cache-Control')) c.header('Cache-Control', 'no-store');
});

export async function sessionUser(c: Context): Promise<{ user: Row; session: Row } | null> {
  const t = getCookie(c, 'zbc_session');
  if (!t) return null;
  const s = await one(`select * from sessions where token_hash=$1 and expires_at>now()`, [sha256(t)]);
  if (!s) return null;
  const user = await one(`select u.* from users u left join customers c on c.id=u.customer_id left join resellers r on r.id=u.reseller_id
    where u.id=$1 and u.status='active' and coalesce(c.status,'active')='active' and coalesce(r.status,'active')='active'`, [s.user_id]);
  return user ? { user, session: s } : null;
}
export const registered: { method: string; path: string; access: Access; body?: z.ZodType }[] = [];

export function route(method: 'get' | 'post' | 'put' | 'patch' | 'delete', path: string, access: Access, opts: Opts, fn: (x: Ctx) => Promise<unknown>) {
  registered.push({ method, path, access, body: opts.body });
  app.on(method.toUpperCase(), path, async (c) => {
    const ip = clientIp(c);
    if (opts.limit) rateLimit(`${path}|${ip}`, ...opts.limit);
    let user: Row = { role: 'public', name: 'public' };
    if (access !== 'public') {
      const s = await sessionUser(c);
      if (!s) throw new Fail(401, 'login_required', 'Please log in');
      user = { ...s.user, session_id: s.session.id };
      if (access !== 'mfa_pending') {
        if (!s.session.mfa_ok) throw new Fail(401, 'mfa_required', 'Enter your 6-digit security code');
        if (user.role === 'super_admin' && !user.mfa_enabled) throw new Fail(403, 'mfa_setup', 'Set up the security code first');
      }
      if (access === 'customer' || access === 'reseller') { if (user.role !== access) throw new Fail(403, 'forbidden', 'You do not have access to this'); }
      else if (access === 'staff') { if (['customer', 'reseller'].includes(user.role)) throw new Fail(403, 'forbidden', 'You do not have access to this'); }
      else if (access !== 'login' && access !== 'mfa_pending' && !permissionsOf(user).includes(access)) throw new Fail(403, 'forbidden', 'You do not have access to this');
    }
    // Browsers cannot add this header from another website, so it blocks cross-site requests.
    if (method !== 'get' && path.startsWith('/api') && c.req.header('x-zbc') !== '1') throw new Fail(403, 'csrf', 'Request blocked');
    let body: any;
    if (opts.body) {
      if (Number(c.req.header('content-length') ?? 0) > 1_000_000) throw new Fail(413, 'too_large', 'Request is too large');
      const raw: any = await c.req.json().catch(() => { throw bad('Request is not valid JSON'); });
      body = opts.body.parse(raw);
      // A PATCH changes only the fields that were sent. Schema defaults must not overwrite the others.
      if (method === 'patch') for (const k of Object.keys(body)) if (!(k in raw)) delete body[k];
    }
    const x: Ctx = { c, user, ip, params: c.req.param() as any, query: c.req.query() as Record<string, string>, body,
      audit: async (action, entity, id, details = {}) => { await insert('audit_log', { actor_id: user.id ?? null, actor_name: user.name, actor_role: user.role, action, entity, entity_id: id, details: JSON.stringify(details), ip }); } };
    for (const [k, v] of Object.entries(x.params)) if (k === 'id' && !/^[0-9a-f-]{36}$/i.test(v)) throw missing('Record');
    const out = method === 'get' || opts.tx === false ? await fn(x) : await tx(() => fn(x));
    return out instanceof Response ? out : c.json((out ?? { ok: true }) as any);
  });
}

/** List helper: search, filters and paging. Column names come from code, never from the request. */
export async function list(x: Ctx, sql: string, o: { search?: string[]; filters?: Record<string, string>; order: string; where?: string; params?: unknown[] }) {
  const p: unknown[] = [...(o.params ?? [])]; const w: string[] = o.where ? [o.where] : [];
  if (x.query.q && o.search) { p.push(`%${x.query.q.replace(/[\\%_]/g, '\\$&')}%`); w.push(`(${o.search.map((s) => `${s} ilike $${p.length}`).join(' or ')})`); }
  for (const [k, col] of Object.entries(o.filters ?? {})) if (x.query[k]) { p.push(x.query[k]); w.push(`${col}=$${p.length}`); }
  const size = Math.min(Number(x.query.size) || 50, 200), page = Math.max(Number(x.query.page) || 1, 1);
  const base = `${sql} ${w.length ? `where ${w.join(' and ')}` : ''}`;
  const total = (await one(`select count(*) n from (${base}) t`, p))!.n;
  return { total, page, size, rows: await q(`${base} order by ${o.order} limit ${size} offset ${(page - 1) * size}`, p) };
}
export const id = z.string().uuid();
export const text = (max = 200) => z.string().trim().min(1).max(max);
export const optText = (max = 200) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const paisa = z.number().int().min(0).max(1e13);
export const percent = z.number().min(0).max(100);
