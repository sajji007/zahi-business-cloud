// Brings in customers from Excel/CSV, and licenses made earlier with the older License Generators.
import { z } from 'zod';
import { insert, one, q, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { bad, id, missing, route } from '../core/http.ts';
import { cleanDeviceCode, licenseEvent, newLicenseKey } from './licensing.ts';

/** Pakistani mobile numbers compared in one form. Excel often drops the first 0. */
export function phoneKey(p: string | null | undefined): string {
  let d = (p ?? '').replace(/[۰-۹]/g, (c) => String(c.charCodeAt(0) - 0x6f0)).replace(/\D/g, '');
  if (d.startsWith('0092')) d = d.slice(2); if (d.startsWith('92') && d.length === 12) d = d.slice(2); return d.replace(/^0/, '');
}
const PHONE_SQL = `regexp_replace(regexp_replace(phone,'\\D','','g'),'^(0092|92(?=\\d{10}$)|0)','')`;
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, ''); const first = src.split(/\r?\n/, 1)[0]; const sep = ['\t', ';', ','].map((s) => [s, first.split(s).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const rows: string[][] = []; let row: string[] = [], cell = '', quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (quoted) { if (c === '"') { if (src[i + 1] === '"') { cell += '"'; i++; } else quoted = false; } else cell += c; continue; }
    if (c === '"' && !cell) quoted = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell.replace(/\r$/, '')); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell.replace(/\r$/, '')); rows.push(row); } return rows.filter((r) => r.some((x) => x.trim()));
}
const HEADS: Record<string, string[]> = { name: ['name', 'customer', 'customer name', 'naam', 'نام', 'گاہک'], business_name: ['business name', 'business', 'shop', 'shop name', 'company', 'dukaan', 'دکان', 'کاروبار'], phone: ['phone', 'mobile', 'mobile number', 'contact', 'contact number', 'number', 'whatsapp', 'موبائل', 'فون', 'موبائل نمبر'], email: ['email', 'e-mail', 'ای میل'], address: ['address', 'pata', 'پتہ'], city: ['city', 'shehar', 'شہر'], type: ['type'] };
type Result = { line: number; name: string; detail: string; result: 'add' | 'skip' | 'error'; reason?: string };
const summary = (rows: Result[], done: boolean) => ({ done, add: rows.filter((r) => r.result === 'add').length, skip: rows.filter((r) => r.result === 'skip').length, error: rows.filter((r) => r.result === 'error').length, rows });

route('post', '/api/import/customers', 'customers.write', { body: z.object({ csv: z.string().min(1).max(900_000), save: z.boolean() }) }, async (x) => {
  const all = parseCsv(x.body.csv); const head = all.shift()?.map((h) => h.trim().toLowerCase().replace(/_/g, ' ')) ?? []; const at = Object.fromEntries(Object.entries(HEADS).map(([k, names]) => [k, head.findIndex((h) => names.includes(h))]));
  if (at.name < 0 || at.phone < 0) throw bad('The first row must have the headings Name and Phone'); if (all.length > 5000) throw bad('Bring in at most 5000 customers at a time');
  const out: Result[] = [], seen = new Set<string>(); const email = z.string().email();
  for (const [i, r] of all.entries()) {
    const v = Object.fromEntries(Object.entries(at).map(([k, n]) => [k, n < 0 ? '' : (r[n] ?? '').trim().replace(/^'(?=[=+\-@])/, '')])); const pk = phoneKey(v.phone); const res = (result: Result['result'], reason?: string) => out.push({ line: i + 2, name: v.name, detail: v.phone, result, reason });
    if (!v.name || v.name.length > 200) { res('error', 'Name is missing or too long'); continue; } if (pk.length < 7 || pk.length > 15) { res('error', 'Phone number is not valid'); continue; } if (v.email && !email.safeParse(v.email).success) { res('error', 'Email is not valid'); continue; }
    if (seen.has(pk)) { res('skip', 'Same number twice in the file'); continue; } seen.add(pk); if (await one(`select 1 from customers where ${PHONE_SQL}=$1`, [pk])) { res('skip', 'This number is already a customer'); continue; }
    if (x.body.save) await insert('customers', { name: v.name, business_name: v.business_name.slice(0, 200) || null, phone: pk.length === 10 ? `0${pk}` : v.phone.slice(0, 30), email: v.email.toLowerCase() || null, address: v.address.slice(0, 500) || null, city: v.city.slice(0, 100) || null, type: ['individual', 'business', 'organization'].includes(v.type.toLowerCase()) ? v.type.toLowerCase() : v.business_name ? 'business' : 'individual' });
    res('add');
  }
  if (x.body.save) await x.audit('customer.import', 'customer', undefined, { added: out.filter((r) => r.result === 'add').length }); return summary(out, x.body.save);
});

type Old = { no: string; name: string; business: string; phone: string; tier: string; type: string; device: string; max: number; features: string[]; from: Date; exp: Date | null; kid: string; token: string };
const day = (v: any) => { const d = new Date(v); if (Number.isNaN(+d)) throw new Error('A date in this license is not valid'); return d; };
/** Reads one license text and proves with the product's own key that Zahi Tech made it. */
export function readOldLicense(token: string, format: string, code: string, keys: Row[]): Old {
  if (format === 'zdm1') {
    const [, p, s] = token.split('.'); const raw = Buffer.from(p, 'base64url'); const k = keys.find((k) => cx.verify(raw, Buffer.from(s, 'base64url'), Buffer.from(k.public_key, 'base64'))); if (!k) throw new Error('Signature does not match the key of this product');
    const j = JSON.parse(raw.toString()); return { no: j.id, name: j.customer, business: j.business ?? '', phone: j.phone ?? '', tier: j.plan === 'trial' ? 'standard' : j.plan ?? 'standard', type: j.plan === 'trial' ? 'trial' : j.expires_at ? 'custom' : 'lifetime', device: j.machine, max: Math.max(1, Math.trunc(j.max_devices)), features: j.modules ?? [], from: day(j.issued_at), exp: j.expires_at ? day(j.expires_at) : null, kid: k.kid, token };
  }
  const o = JSON.parse(token); const raw = Buffer.from(String(o.payload), 'base64'); const k = keys.find((k) => k.kid === o.kid); if (o.format !== 'ZKL1' || !k || !cx.verify(raw, Buffer.from(String(o.sig), 'base64'), Buffer.from(k.public_key, 'base64'))) throw new Error('Signature does not match the key of this product');
  const j = JSON.parse(raw.toString()); if (j.product !== code) throw new Error('This license is for another product'); const f = (j.features ?? []) as string[];
  return { no: j.license_id, name: j.licensee, business: '', phone: j.phone ?? '', tier: 'standard', type: j.type === 'timed' ? 'custom' : j.type, device: j.device_code, max: 1, features: f.includes('*') ? [] : f, from: day(j.valid_from ?? j.issued_at), exp: j.expires_at ? day(j.expires_at) : null, kid: o.kid, token };
}
route('post', '/api/import/licenses', 'licenses.write', { body: z.object({ product_id: id, plan_id: id, text: z.string().min(1).max(900_000), save: z.boolean() }) }, async (x) => {
  const p = await one('select * from products where id=$1', [x.body.product_id]); if (!p) throw missing('Product'); const plan = await one('select * from plans where id=$1 and product_id=$2', [x.body.plan_id, p.id]); if (!plan) throw missing('Plan');
  if (!['zdm1', 'zkl1'].includes(p.license_format)) throw bad('Only Distribution Manager and Karigar licenses can be brought in'); const keys = await q(`select kid,public_key from signing_keys where product_id=$1 and purpose='license'`, [p.id]); if (!keys.length) throw bad('First add the existing signing key of this product');
  const found = x.body.text.match(p.license_format === 'zdm1' ? /ZDM1\.[\w-]+\.[\w-]+/g : /\{[^{}]*"ZKL1"[^{}]*\}/g) ?? []; if (!found.length) throw bad('No license text was found'); if (found.length > 2000) throw bad('Bring in at most 2000 licenses at a time'); const out: Result[] = [], seen = new Set<string>();
  for (const [i, tok] of found.entries()) {
    let o: Old; try { o = readOldLicense(tok, p.license_format, p.code, keys); if (!o.no || !o.name || typeof o.device !== 'string') throw new Error('License text is not complete'); if (o.device !== '*') o.device = cleanDeviceCode(p, o.device); } catch (e) { out.push({ line: i + 1, name: '', detail: tok.slice(0, 24), result: 'error', reason: e instanceof SyntaxError ? 'License text is damaged' : (e as Error).message }); continue; }
    const no = String(o.no).slice(0, 100); const res = (result: Result['result'], reason?: string) => out.push({ line: i + 1, name: o.name, detail: no, result, reason }); if (seen.has(no) || (await one('select 1 from licenses where license_no=$1', [no]))) { res('skip', 'This license is already here'); continue; } seen.add(no);
    if (x.body.save) {
      const pk = phoneKey(o.phone); const c = (pk.length >= 7 ? await one(`select * from customers where ${PHONE_SQL}=$1 order by created_at limit 1`, [pk]) : undefined) ?? (await insert('customers', { name: o.name.slice(0, 200), business_name: o.business.slice(0, 200) || null, phone: o.phone.slice(0, 30) || '-', type: o.business ? 'business' : 'individual' }));
      const { key: _k, ...k } = await newLicenseKey(); const l = await insert('licenses', { ...k, license_no: no, product_id: p.id, plan_id: plan.id, customer_id: c.id, type: o.type, status: 'active', starts_at: o.from, expires_at: o.exp, max_devices: o.max, features: o.features, tier: o.tier, offline: true, note: 'Made earlier with the License Generator', created_by: x.user.id });
      const d = await insert('devices', { license_id: l.id, product_id: p.id, customer_id: c.id, device_code: o.device, status: 'active', activated_at: o.from }); await insert('license_certs', { license_id: l.id, device_id: d.id, kid: o.kid, format: p.license_format, token: o.token, method: 'import', expires_at: o.exp, issued_at: o.from }); await licenseEvent(l.id, 'imported', x.user.name, { device: o.device });
      if (o.exp && o.type !== 'trial') await insert('subscriptions', { license_id: l.id, customer_id: c.id, product_id: p.id, plan_id: plan.id, period_start: o.from, period_end: o.exp });
    } res('add');
  }
  if (x.body.save) await x.audit('license.import', 'product', p.id, { added: out.filter((r) => r.result === 'add').length }); return summary(out, x.body.save);
});
