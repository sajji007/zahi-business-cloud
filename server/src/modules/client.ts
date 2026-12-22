// API used by Zahi Tech apps on customer devices. No cookies: devices sign each request with their own key.
import { z } from 'zod';
import { one, q, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { Fail, id, missing, optText, route, text, type Ctx, rateLimit } from '../core/http.ts';
import { activateDevice, findByKey, issueCert, licenseState } from './licensing.ts';
import { updateAnswer } from './releases.ts';

const pub = z.string().regex(/^[A-Za-z0-9+/]{43}=$/);
route('get', '/v1/products/:code/keys', 'public', { limit: [120, 60] }, async (x) => {
  const p = await one('select id,code,name from products where code=$1', [x.params.code]); if (!p) throw missing('Product');
  return { product: p.code, keys: await q('select kid,purpose,public_key,status from signing_keys where product_id=$1 order by created_at desc', [p.id]) };
});
route('post', '/v1/activate', 'public', { limit: [30, 600], body: z.object({ product: text(50), key: text(60), device_code: text(128), device_name: optText(), os: optText(100), app_version: optText(50), public_key: pub }) }, async (x) => {
  const l = await findByKey(x.body.product, x.body.key); if (!l) throw new Fail(404, 'unknown_license', 'License key was not found for this product');
  const r = await activateDevice(l.id, x.body, 'online', 'app'); return { status: r.device.status, device_id: r.device.id, license: r.cert?.token ?? null };
});
/** Signature text: METHOD \n path \n unix-seconds \n sha256(body). Each signature works once and for ten minutes only. */
async function deviceOf(x: Ctx): Promise<{ d: Row; l: Row; body: any }> {
  const h = (n: string) => x.c.req.header(n) ?? ''; const deny = (m: string) => new Fail(401, 'device_auth', m); const ts = Number(h('x-zbc-time'));
  if (!/^[0-9a-f-]{36}$/i.test(h('x-zbc-device')) || !ts) throw deny('Device signature is missing');
  if (Math.abs(Date.now() / 1000 - ts) > 600) throw new Fail(401, 'clock', 'The date and time on this device are not correct');
  const d = await one('select * from devices where id=$1', [h('x-zbc-device')]); const raw = await x.c.req.text(); if (raw.length > 100000) throw new Fail(413, 'too_large', 'Request is too large');
  const url = new URL(x.c.req.url); const sig = Buffer.from(h('x-zbc-signature'), 'base64');
  if (!d?.public_key || !cx.verify(`${x.c.req.method}\n${url.pathname}\n${ts}\n${cx.sha256(raw)}`, sig, Buffer.from(d.public_key, 'base64'))) throw deny('Device signature is not valid');
  rateLimit(`device|${d.id}`, 120, 3600);
  if (!(await one(`insert into used_signatures(sig_hash,expires_at) values($1,now()+interval '25 minutes') on conflict do nothing returning sig_hash`, [cx.sha256(sig)]))) throw deny('This request was already used');
  await q('update devices set last_seen_at=now() where id=$1', [d.id]); let body: any = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { throw new Fail(400, 'invalid', 'Request is not valid JSON'); }
  return { d, l: (await one('select * from licenses where id=$1', [d.license_id]))!, body };
}
/** Optional check-in. Returns the newest signed license after a renewal, or the reason access ended. */
route('post', '/v1/refresh', 'public', { limit: [300, 600] }, async (x) => {
  const { d, l } = await deviceOf(x); const p = (await one('select * from products where id=$1', [l.product_id]))!; const c = (await one('select * from customers where id=$1', [l.customer_id]))!; const state = licenseState(l);
  if (d.status !== 'active' || !['active', 'grace', 'expired'].includes(state) || c.status !== 'active' || p.status !== 'active') return { state: d.status !== 'active' ? `device_${d.status}` : c.status !== 'active' ? 'customer_suspended' : p.status !== 'active' ? 'product_disabled' : state, license: null };
  return { state, license: state === 'expired' ? null : (await issueCert(l, p, c, d, 'refresh')).token };
});
const updates = z.object({ platform: text(20), version_code: z.number().int().min(0), version: optText(50) });
route('post', '/v1/updates/check', 'public', { limit: [300, 600] }, async (x) => {
  const { d, l, body } = await deviceOf(x); const b = updates.parse(body); if (d.status !== 'active') return { update: null };
  await q('update devices set app_version=$2 where id=$1', [d.id, b.version ?? String(b.version_code)]); return updateAnswer(l, d, b.platform, b.version_code);
});
route('post', '/v1/updates/report', 'public', { limit: [300, 600] }, async (x) => {
  const { d, body } = await deviceOf(x); const b = z.object({ release_id: id, status: z.enum(['downloaded', 'verified', 'installed', 'failed', 'rolled_back']), detail: optText(1000) }).parse(body);
  if (!(await one('select 1 from releases where id=$1 and product_id=$2', [b.release_id, d.product_id]))) throw missing('Release'); await q('insert into update_reports(release_id,device_id,status,detail) values($1,$2,$3,$4)', [b.release_id, d.id, b.status, b.detail]);
});
