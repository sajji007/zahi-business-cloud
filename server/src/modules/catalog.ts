import crypto from 'node:crypto';
import { z } from 'zod';
import { insert, one, q, update, type Row } from '../core/db.ts';
import { bad, id, list, missing, optText, paisa, route, text } from '../core/http.ts';
import { activeKey, addKey } from './licensing.ts';

const strings = z.array(z.string().trim().min(1).max(60)).max(60);
const url = z.string().trim().url().max(500).refine((u) => /^https?:/.test(u), 'must be a web link').nullish().or(z.literal('').transform(() => null));
const product = z.object({
  name: text(), name_ur: optText(), description: optText(5000), category_id: id.nullish(), logo_file_id: id.nullish(), platforms: strings, operating_systems: strings, docs_url: url, play_store_url: url,
  license_format: z.enum(['zbc1', 'zdm1', 'zkl1']), activation_mode: z.enum(['auto', 'approval']), start_rule: z.enum(['on_payment', 'immediately']), grace_days: z.number().int().min(0).max(365), recheck_days: z.number().int().min(1).max(365),
  max_self_resets: z.number().int().min(0).max(100), features: strings, updates_after_expiry: z.boolean(), allow_rollback: z.boolean(), support: z.object({ phone: optText(50), whatsapp: optText(50), email: optText(200), hours: optText(200) }).partial(),
}).partial();
const P = `select p.*,g.name category_name,(select count(*) from licenses l where l.product_id=p.id) licenses,(select count(*) from plans where product_id=p.id and status='active') plans from products p left join product_categories g on g.id=p.category_id`;
route('get', '/api/products', 'staff', {}, (x) => list(x, P, { search: ['p.name', 'p.code', 'p.name_ur'], filters: { status: 'p.status', category_id: 'p.category_id' }, order: 'created_at, name' }));
route('get', '/api/products/:id', 'products.read', {}, async (x) => {
  const p = await one(`${P} where p.id=$1`, [x.params.id]); if (!p) throw missing('Product');
  return { ...p, plan_list: await q('select * from plans where product_id=$1 order by status, price_p', [p.id]), keys: await q('select id,kid,purpose,public_key,status,imported,created_at from signing_keys where product_id=$1 order by purpose,created_at desc', [p.id]) };
});
route('post', '/api/products', 'products.write', { body: product.extend({ code: z.string().regex(/^[a-z][a-z0-9_]{1,40}$/, 'use small letters, numbers and _ only'), name: text() }) }, async (x) => {
  const { support, ...b } = x.body; const p = await insert('products', { ...b, support: JSON.stringify(support ?? {}) });
  await x.audit('product.create', 'product', p.id, { code: p.code, name: p.name }); return p;
});
route('patch', '/api/products/:id', 'products.write', { body: product.strict() }, async (x) => {
  const { support, ...b } = x.body;
  if (b.license_format) { const p = await one('select * from products where id=$1', [x.params.id]); if (p && p.license_format !== b.license_format && await one('select 1 from devices where product_id=$1', [p.id])) throw bad('License format cannot change after devices are activated'); }
  const p = await update('products', x.params.id, { ...b, support: support && JSON.stringify(support) }); if (!p) throw missing('Product');
  await x.audit('product.update', 'product', p.id, x.body); return p;
});
const statusBody = z.object({ status: z.enum(['active', 'disabled', 'archived']) });
route('post', '/api/products/:id/status', 'products.write', { body: statusBody }, async (x) => { const p = await update('products', x.params.id, { status: x.body.status }); if (!p) throw missing('Product'); await x.audit(`product.${x.body.status}`, 'product', p.id); return p; });

const plan = z.object({ name: text(), type: z.enum(['trial', 'monthly', 'quarterly', 'half_yearly', 'annual', 'lifetime', 'custom']), duration_days: z.number().int().min(1).max(36500).nullish(), price_p: paisa, max_devices: z.number().int().min(1).max(100000), features: strings.default([]), tier: text(40).default('standard'), offline: z.boolean().default(true), grace_days: z.number().int().min(0).max(365).nullish() });
const fixPlan = (b: Row) => { if (['trial', 'custom'].includes(b.type)) { if (!b.duration_days) throw bad('Enter the number of days for this plan'); } else b.duration_days = null; return b; };
route('get', '/api/plans', 'staff', {}, (x) => list(x, 'select pl.*,p.name product_name from plans pl join products p on p.id=pl.product_id', { filters: { product_id: 'pl.product_id', status: 'pl.status' }, order: 'product_name, price_p' }));
route('post', '/api/plans', 'plans.write', { body: plan.extend({ product_id: id }) }, async (x) => { const r = await insert('plans', fixPlan(x.body)); await x.audit('plan.create', 'plan', r.id, x.body); return r; });
route('patch', '/api/plans/:id', 'plans.write', { body: plan }, async (x) => {
  const old = await one('select * from plans where id=$1 for update', [x.params.id]); if (!old) throw missing('Plan');
  const b = fixPlan(x.body); if ((b.type !== old.type || b.duration_days !== old.duration_days) && await one('select 1 from licenses where plan_id=$1', [old.id])) throw bad('This plan is already sold. Archive it and add a new plan to change its duration.');
  const r = await update('plans', old.id, b); await x.audit('plan.update', 'plan', old.id, { before: { price_p: old.price_p }, after: b }); return r;
});
route('post', '/api/plans/:id/status', 'plans.write', { body: statusBody }, async (x) => { const p = await update('plans', x.params.id, { status: x.body.status }); if (!p) throw missing('Plan'); await x.audit(`plan.${x.body.status}`, 'plan', p.id); return p; });

/** Simple named lists: add, rename, archive, restore, delete when unused. */
export function namedList(path: string, table: string, read: any, write: any) {
  const b = z.object({ name: text(100) });
  route('get', path, read, {}, async () => ({ rows: await q(`select * from ${table} order by status,name`) }));
  route('post', path, write, { body: b }, async (x) => { const r = await insert(table, x.body); await x.audit(`${table}.create`, table, r.id, x.body); return r; });
  route('patch', `${path}/:id`, write, { body: b.extend({ status: z.enum(['active', 'archived']) }).partial() }, async (x) => { const r = await update(table, x.params.id, x.body); if (!r) throw missing('Record'); await x.audit(`${table}.update`, table, r.id, x.body); return r; });
  route('delete', `${path}/:id`, write, {}, async (x) => { const r = await one(`delete from ${table} where id=$1 returning *`, [x.params.id]); if (!r) throw missing('Record'); await x.audit(`${table}.delete`, table, r.id, { name: r.name }); });
}
namedList('/api/product-categories', 'product_categories', 'staff', 'products.write');
namedList('/api/customer-groups', 'customer_groups', 'staff', 'customers.write');
namedList('/api/ticket-categories', 'ticket_categories', 'login', 'kb.write');

// ---- Signing keys (Super Admin only) ----
route('post', '/api/products/:id/keys', 'keys.manage', { body: z.object({ purpose: z.enum(['license', 'update']), mode: z.enum(['create', 'import_seed', 'import_zkkey']), seed: z.string().max(200).optional(), file: z.string().max(5000).optional(), passphrase: z.string().max(300).optional() }) }, async (x) => {
  const p = await one('select * from products where id=$1', [x.params.id]); if (!p) throw missing('Product');
  const b = x.body; let k: Row;
  if (b.mode === 'create') {
    if (!(await one(`select 1 from signing_keys where product_id=$1 and purpose=$2`, [p.id, b.purpose]))) await activeKey(b.purpose, p.id); else await addKey(b.purpose, p.id, crypto.randomBytes(32), false);
  } else {
    let seed: Buffer;
    if (b.mode === 'import_seed') { const s = (b.seed ?? '').trim(); if (!/^[A-Za-z0-9+/_-]{43}=?$/.test(s)) throw bad('This is not a valid signing key'); seed = Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64'); }
    else seed = openZkkey(b.file ?? '', b.passphrase ?? '');
    await addKey(b.purpose, p.id, seed, true);
  }
  k = (await one(`select id,kid,purpose,public_key,status,imported from signing_keys where product_id=$1 and purpose=$2 and status='active'`, [p.id, b.purpose]))!;
  await x.audit('key.' + b.mode, 'product', p.id, { kid: k.kid, purpose: k.purpose }); return k;
});
/** Opens the passphrase-protected key file made by the Zahi Karigar License Generator (ZKKEY1). */
export function openZkkey(file: string, pass: string): Buffer {
  let j: Row; try { j = JSON.parse(file); } catch { throw bad('This is not a Zahi key file'); }
  if (j.format !== 'ZKKEY1' || !(j.iterations >= 1000 && j.iterations <= 2_000_000)) throw bad('This is not a Zahi key file');
  try {
    const k = crypto.pbkdf2Sync(pass, Buffer.from(j.salt, 'base64'), j.iterations, 32, 'sha256');
    const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(j.nonce, 'base64')); d.setAuthTag(Buffer.from(j.mac, 'base64'));
    return Buffer.concat([d.update(Buffer.from(j.cipher, 'base64')), d.final()]);
  } catch { throw bad('Passphrase is wrong or the key file is damaged'); }
}
