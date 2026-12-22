import { z } from 'zod';
import { insert, one, q, update, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { bad, Fail, id, list, missing, optText, permissionsOf, route, text, type Ctx } from '../core/http.ts';
import { notify } from './notify.ts';

export const DAY = 86400e3;
const MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, half_yearly: 6, annual: 12 };
/** Adds calendar months; 31 January + 1 month is the last day of February. */
export function addMonths(d: Date, m: number): Date {
  const r = new Date(d); const day = r.getUTCDate(); r.setUTCDate(1); r.setUTCMonth(r.getUTCMonth() + m);
  r.setUTCDate(Math.min(day, new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + 1, 0)).getUTCDate())); return r;
}
export function periodEnd(plan: Row, from: Date): Date | null {
  if (plan.type === 'lifetime') return null;
  return MONTHS[plan.type] ? addMonths(from, MONTHS[plan.type]) : new Date(from.getTime() + plan.duration_days * DAY);
}
export function licenseState(l: Row, now = new Date()): 'pending' | 'active' | 'grace' | 'expired' | 'suspended' | 'revoked' {
  if (l.status !== 'active') return l.status;
  if (!l.expires_at || now < new Date(l.expires_at)) return 'active';
  return now.getTime() < new Date(l.expires_at).getTime() + l.grace_days * DAY ? 'grace' : 'expired';
}
export const STATE_SQL = `case when l.status<>'active' then l.status when l.expires_at is null or l.expires_at>now() then 'active' when l.expires_at+make_interval(days=>l.grace_days)>now() then 'grace' else 'expired' end`;
export const licenseEvent = (license_id: string, event: string, actor: string, details: Row = {}) => insert('license_events', { license_id, event, actor, details: JSON.stringify(details) });

export async function newLicenseKey(): Promise<{ key: string; key_hash: string; key_hint: string }> {
  const key = cx.randomCode(4); return { key, key_hash: cx.lookupHash(cx.normalizeKey(key)), key_hint: `*****-${key.slice(-5)}` };
}

// ---- Signing keys. Private keys are encrypted at rest and never leave this process. ----
export async function activeKey(purpose: 'license' | 'update', product_id: string): Promise<{ kid: string; seed: Buffer; pub: string }> {
  let k = await one(`select * from signing_keys where purpose=$1 and product_id=$2 and status='active'`, [purpose, product_id]);
  k ??= await addKey(purpose, product_id, cx.newSeed(), false);
  return { kid: k.kid, seed: cx.decrypt(k.private_key_enc), pub: k.public_key };
}
export async function addKey(purpose: string, product_id: string, seed: Buffer, imported: boolean): Promise<Row> {
  const pub = cx.publicFromSeed(seed);
  await q(`update signing_keys set status='retired' where purpose=$1 and product_id=$2 and status='active'`, [purpose, product_id]);
  // Same key id rule as the existing Zahi License Generator: first 4 bytes of SHA-256(public key).
  const kid = cx.sha256(pub).slice(0, 8);
  const old = await one('select * from signing_keys where kid=$1', [kid]);
  if (old) { if (old.product_id !== product_id || old.purpose !== purpose) throw bad('This key is already used for another product'); return (await update('signing_keys', old.id, { status: 'active' }))!; }
  return insert('signing_keys', { kid, purpose, product_id, public_key: pub.toString('base64'), private_key_enc: cx.encrypt(seed), imported });
}

const b64u = (b: Buffer | string) => Buffer.from(b as string).toString('base64url');
export type CertInput = { license: Row; product: Row; customer: Row; device: Row; now?: Date };
/** Builds the signed license text in the format the product's app understands. */
export async function signCert({ license: l, product: p, customer: c, device: d, now = new Date() }: CertInput) {
  const key = await activeKey('license', p.id); const iso = (v: any) => (v ? new Date(v).toISOString() : null);
  let token: string; let certExpiry: Date | null = l.expires_at ? new Date(l.expires_at) : null;
  if (p.license_format === 'zdm1') {
    const j = Buffer.from(JSON.stringify({ v: 1, id: l.license_no, customer: c.name, business: c.business_name ?? '', phone: c.phone ?? '', plan: l.type === 'trial' ? 'trial' : l.tier, machine: d.device_code, max_devices: l.max_devices, modules: l.features, issued_at: iso(now), expires_at: iso(l.expires_at), notes: '' }));
    token = `ZDM1.${b64u(j)}.${b64u(cx.sign(j, key.seed))}`;
  } else if (p.license_format === 'zkl1') {
    const type = ({ trial: 'trial', lifetime: 'lifetime', monthly: 'monthly', annual: 'annual' } as Row)[l.type] ?? 'timed';
    const j = Buffer.from(JSON.stringify({ license_id: l.license_no, product: p.code, licensee: c.business_name || c.name, phone: c.phone, type, features: l.features.length ? l.features : ['*'], device_code: d.device_code, issued_at: iso(now), valid_from: iso(l.starts_at ?? now), expires_at: iso(l.expires_at), max_users: 0, supersedes: null, note: null }));
    token = JSON.stringify({ format: 'ZKL1', kid: key.kid, payload: j.toString('base64'), sig: cx.sign(j, key.seed).toString('base64') }, null, 2);
  } else {
    // Online-only plans carry a check date. Offline plans never do, so they work without internet for the whole term.
    const recheck = l.offline ? null : new Date(now.getTime() + p.recheck_days * DAY);
    const j = Buffer.from(JSON.stringify({ v: 1, kid: key.kid, lid: l.id, no: l.license_no, product: p.code, customer: c.name, business: c.business_name ?? '', type: l.type, tier: l.tier, device: d.device_code, max_devices: l.max_devices, features: l.features, iat: iso(now), nbf: iso(l.starts_at ?? now), exp: iso(l.expires_at), grace_days: l.grace_days, recheck_by: iso(recheck) }));
    token = `ZBC1.${b64u(j)}.${b64u(cx.sign(j, key.seed))}`; if (recheck && (!certExpiry || recheck < certExpiry)) certExpiry = recheck;
  }
  return { token, kid: key.kid, format: p.license_format as string, expires_at: certExpiry };
}

export async function loadLicense(licenseId: string, lock = false): Promise<Row> {
  const l = await one(`select * from licenses where id=$1 ${lock ? 'for update' : ''}`, [licenseId]); if (!l) throw missing('License'); return l;
}
const SHORT = /^[A-Z2-9]{4}(-[A-Z2-9]{4}){3}$/;
export function cleanDeviceCode(product: Row, code: string): string {
  const c = code.trim();
  if (product.license_format === 'zbc1') { if (!/^[A-Za-z0-9._:-]{8,128}$/.test(c)) throw bad('Device code is not valid', 'bad_device_code'); return c; }
  const s = c.toUpperCase().replace(/[^A-Z0-9]/g, ''); const n = [0, 4, 8, 12].map((i) => s.slice(i, i + 4)).join('-');
  if (s.length !== 16 || !SHORT.test(n)) throw bad('Device code must look like K7QM-2XHD-9PLA-TT4C', 'bad_device_code');
  return n;
}
export type DeviceInput = { device_code: string; device_name?: string | null; os?: string | null; public_key?: string | null; app_version?: string | null };
/** The single path for every activation: online, offline request file, or a code typed by staff. */
export async function activateDevice(licenseId: string, input: DeviceInput, method: 'online' | 'offline' | 'staff', actor: string) {
  const l = await loadLicense(licenseId, true);
  const p = (await one('select * from products where id=$1', [l.product_id]))!; const c = (await one('select * from customers where id=$1', [l.customer_id]))!;
  if (p.status !== 'active') throw new Fail(403, 'product_disabled', 'This product is not available for activation');
  if (c.status !== 'active') throw new Fail(403, 'customer_suspended', 'This customer account is suspended');
  const state = licenseState(l);
  if (state !== 'active' && state !== 'grace') throw new Fail(403, `license_${state}`, state === 'pending' ? 'License is waiting for payment' : `License is ${state}`);
  const code = cleanDeviceCode(p, input.device_code);
  let d = await one('select * from devices where license_id=$1 and device_code=$2', [l.id, code]);
  if (d?.status === 'revoked') throw new Fail(403, 'device_revoked', 'Access for this device was removed');
  if (d && input.public_key && d.public_key && d.public_key !== input.public_key && method !== 'staff') throw new Fail(403, 'device_key_changed', 'This device was registered before with another key. Ask for a device reset.');
  if (!d || d.status === 'deactivated') {
    const used = (await one(`select count(*) n from devices where license_id=$1 and status in ('active','pending')`, [l.id]))!.n;
    if (used >= l.max_devices) throw new Fail(409, 'device_limit', `This license allows ${l.max_devices} device(s) and all are in use`);
  }
  const status = p.activation_mode === 'approval' && method !== 'staff' && d?.status !== 'active' ? 'pending' : 'active';
  const v = { device_name: input.device_name ?? undefined, os: input.os ?? undefined, app_version: input.app_version ?? undefined, public_key: input.public_key ?? undefined, status, activated_at: status === 'active' ? d?.status === 'active' ? d.activated_at : new Date() : undefined, last_seen_at: method === 'online' ? new Date() : undefined };
  const fresh = d?.status !== status;
  d = d ? (await update('devices', d.id, v))! : await insert('devices', { license_id: l.id, product_id: l.product_id, customer_id: l.customer_id, device_code: code, ...v });
  if (fresh) await licenseEvent(l.id, status === 'active' ? 'device_activated' : 'device_waiting_approval', actor, { device: code, name: d.device_name, method });
  if (status === 'pending') return { device: d, license: l, product: p, cert: null };
  const cert = await issueCert(l, p, c, d, method);
  if (fresh) await notify('license_activated', { customer_id: c.id }, { product: p.name, license: l.license_no, device: d.device_name || code }, `act|${d.id}|${new Date(d.activated_at).getTime()}`);
  return { device: d, license: l, product: p, cert };
}
export async function issueCert(l: Row, p: Row, c: Row, d: Row, method: string) {
  const s = await signCert({ license: l, product: p, customer: c, device: d });
  await insert('license_certs', { license_id: l.id, device_id: d.id, kid: s.kid, format: s.format, token: s.token, method, expires_at: s.expires_at });
  return s;
}
/** Reads an offline request file made by the ZBC client SDK. The device signs it with its own key. */
export function readOfflineRequest(textIn: string): Row {
  const [tag, p, s] = textIn.replace(/\s+/g, '').split('.');
  if (tag !== 'ZBCREQ1' || !p || !s) throw bad('This is not a Zahi activation request', 'bad_request_file');
  const raw = Buffer.from(p, 'base64url'); let j: Row;
  try { j = JSON.parse(raw.toString()); } catch { throw bad('Activation request is damaged', 'bad_request_file'); }
  if (typeof j.public_key !== 'string' || !cx.verify(raw, Buffer.from(s, 'base64url'), Buffer.from(j.public_key, 'base64'))) throw bad('Activation request signature is not valid', 'bad_request_file');
  return j;
}
const reqShape = z.object({ product: text(50), key: text(60), device_code: text(128), device_name: optText(), os: optText(100), app_version: optText(50), public_key: z.string().regex(/^[A-Za-z0-9+/]{43}=$/) });
export async function answerOfflineRequest(textIn: string, actor: string, customerId?: string) {
  const r = reqShape.parse(readOfflineRequest(textIn));
  const l = await findByKey(r.product, r.key);
  if (!l || (customerId && l.customer_id !== customerId)) throw new Fail(404, 'unknown_license', 'License key was not found for this product');
  return activateDevice(l.id, r, 'offline', actor);
}
export async function findByKey(product: string, key: string) {
  return one(`select l.* from licenses l join products p on p.id=l.product_id where l.key_hash=$1 and p.code=$2`, [cx.lookupHash(cx.normalizeKey(key)), product]);
}

const LIST = `select l.id,l.license_no,l.key_hint,l.type,l.tier,l.status,${STATE_SQL} state,l.starts_at,l.expires_at,l.max_devices,l.offline,l.features,l.created_at,l.product_id,l.customer_id,l.plan_id,l.reseller_id,p.name product_name,p.code product_code,p.license_format,c.name customer_name,c.business_name,c.phone customer_phone,pl.name plan_name,r.name reseller_name,
  (select count(*) from devices d where d.license_id=l.id and d.status='active') devices_used
  from licenses l join products p on p.id=l.product_id join customers c on c.id=l.customer_id join plans pl on pl.id=l.plan_id left join resellers r on r.id=l.reseller_id`;
export const LICENSE_LIST = LIST;
route('get', '/api/licenses', 'licenses.read', {}, (x) => list(x, LIST, { search: ['l.license_no', 'l.key_hint', 'c.name', 'c.business_name', 'c.phone', 'p.name'], filters: { product_id: 'l.product_id', customer_id: 'l.customer_id', type: 'l.type', state: `(${STATE_SQL})` }, order: 'created_at desc' }));
route('get', '/api/licenses/:id', 'licenses.read', {}, async (x) => {
  const l = await one(`${LIST} where l.id=$1`, [x.params.id]); if (!l) throw missing('License');
  return { ...l, devices: await q('select * from devices where license_id=$1 order by created_at', [l.id]), events: await q('select * from license_events where license_id=$1 order by id desc limit 200', [l.id]),
    invoices: permissionsOf(x.user).includes('finance.read') ? await q('select distinct i.id,i.number,i.status,i.total_p,i.paid_p,i.issued_at from invoices i join invoice_items t on t.invoice_id=i.id where t.license_id=$1 order by i.issued_at desc', [l.id]) : [] };
});
async function act(x: Ctx, fromStates: string[], status: string, event: string) {
  const l = await loadLicense(x.params.id, true);
  if (!fromStates.includes(l.status)) throw bad(`A license that is ${l.status} cannot be changed this way`);
  await update('licenses', l.id, { status }); await licenseEvent(l.id, event, x.user.name, { reason: x.body.reason }); await x.audit(`license.${event}`, 'license', l.id, { no: l.license_no, reason: x.body.reason });
}
const reason = z.object({ reason: text(500) });
route('post', '/api/licenses/:id/suspend', 'licenses.write', { body: reason }, (x) => act(x, ['active'], 'suspended', 'suspended'));
route('post', '/api/licenses/:id/resume', 'licenses.write', { body: reason }, (x) => act(x, ['suspended'], 'active', 'resumed'));
route('post', '/api/licenses/:id/revoke', 'licenses.write', { body: reason }, async (x) => {
  await act(x, ['active', 'suspended', 'pending'], 'revoked', 'revoked');
  await q(`update devices set status='revoked' where license_id=$1`, [x.params.id]); await q(`update subscriptions set status='ended' where license_id=$1`, [x.params.id]);
});
route('post', '/api/licenses/:id/extend', 'licenses.write', { body: z.object({ expires_at: z.coerce.date(), reason: text(500) }) }, async (x) => {
  const l = await loadLicense(x.params.id, true); if (!l.expires_at) throw bad('This license has no end date'); if (l.status === 'revoked') throw bad('This license is revoked');
  if (x.body.expires_at <= l.expires_at) throw bad('New date must be later than the present end date');
  await update('licenses', l.id, { expires_at: x.body.expires_at }); await q('update subscriptions set period_end=$2 where license_id=$1', [l.id, x.body.expires_at]);
  await licenseEvent(l.id, 'extended', x.user.name, { from: l.expires_at, to: x.body.expires_at, reason: x.body.reason }); await x.audit('license.extended', 'license', l.id, { from: l.expires_at, to: x.body.expires_at });
});
export async function transferLicense(licenseId: string, customerId: string, actor: string, why: string) {
  const l = await loadLicense(licenseId, true); const c = await one(`select * from customers where id=$1 and status='active'`, [customerId]); if (!c) throw missing('Active customer');
  if (c.id === l.customer_id) throw bad('This customer already owns the license'); if (['revoked', 'pending'].includes(l.status)) throw bad(`A ${l.status} license cannot be transferred`);
  await update('licenses', l.id, { customer_id: c.id }); await q(`update subscriptions set customer_id=$2 where license_id=$1`, [l.id, c.id]);
  await q(`update devices set status='deactivated',public_key=null where license_id=$1 and status in ('active','pending')`, [l.id]);
  await licenseEvent(l.id, 'transferred', actor, { from: l.customer_id, to: c.id, reason: why });
}
route('post', '/api/licenses/:id/transfer', 'licenses.write', { body: z.object({ customer_id: id, reason: text(500) }) }, async (x) => { await transferLicense(x.params.id, x.body.customer_id, x.user.name, x.body.reason); await x.audit('license.transferred', 'license', x.params.id, x.body); });
route('post', '/api/licenses/:id/new-key', 'licenses.write', { body: reason }, async (x) => {
  const l = await loadLicense(x.params.id, true); const { key, ...k } = await newLicenseKey(); await update('licenses', l.id, k);
  await licenseEvent(l.id, 'key_replaced', x.user.name, { reason: x.body.reason }); await x.audit('license.key_replaced', 'license', l.id); return { key };
});
export async function resetDevices(licenseId: string, deviceId: string | null, actor: string, why: string) {
  const l = await loadLicense(licenseId, true);
  const r = await q(`update devices set status='deactivated',public_key=null where license_id=$1 and status in ('active','pending') and ($2::uuid is null or id=$2) returning device_code`, [l.id, deviceId]);
  if (!r.length) throw bad('There is no active device to reset');
  await licenseEvent(l.id, 'devices_reset', actor, { devices: r.map((d) => d.device_code), reason: why }); return r.length;
}
route('post', '/api/licenses/:id/reset-devices', 'devices.write', { body: z.object({ device_id: id.nullish(), reason: text(500) }) }, async (x) => { const n = await resetDevices(x.params.id, x.body.device_id ?? null, x.user.name, x.body.reason); await x.audit('license.devices_reset', 'license', x.params.id, { count: n, reason: x.body.reason }); return { count: n }; });
route('post', '/api/licenses/:id/activate-device', 'licenses.write', { body: z.object({ device_code: text(128), device_name: optText(), os: optText(100) }) }, async (x) => {
  const r = await activateDevice(x.params.id, x.body, 'staff', x.user.name); await x.audit('license.device_activated', 'license', x.params.id, { device: r.device.device_code }); return { token: r.cert!.token, format: r.cert!.format, expires_at: r.cert!.expires_at };
});
route('post', '/api/activation/offline', 'licenses.write', { body: z.object({ request: z.string().max(10000) }) }, async (x) => {
  const r = await answerOfflineRequest(x.body.request, x.user.name); await x.audit('license.offline_activation', 'license', r.license.id, { device: r.device.device_code }); return { status: r.device.status, token: r.cert?.token ?? null, license_no: r.license.license_no };
});
// ---- Devices ----
const DEV = `select d.*,p.name product_name,c.name customer_name,l.license_no,${STATE_SQL} license_state from devices d join products p on p.id=d.product_id join licenses l on l.id=d.license_id join customers c on c.id=d.customer_id`;
route('get', '/api/devices', 'devices.read', {}, (x) => list(x, DEV, { search: ['d.device_code', 'd.device_name', 'c.name', 'l.license_no'], filters: { product_id: 'd.product_id', status: 'd.status', customer_id: 'd.customer_id' }, order: 'created_at desc' }));
route('patch', '/api/devices/:id', 'devices.write', { body: z.object({ status: z.enum(['active', 'deactivated', 'revoked']).optional(), channel: z.enum(['stable', 'beta', 'internal']).optional() }) }, async (x) => {
  const d = await one('select * from devices where id=$1', [x.params.id]); if (!d) throw missing('Device');
  const l = await loadLicense(d.license_id, true);
  if (x.body.status === 'active' && d.status !== 'active') {
    const n = (await one(`select count(*) n from devices where license_id=$1 and status in ('active','pending') and id<>$2`, [l.id, d.id]))!.n;
    if (n >= l.max_devices) throw new Fail(409, 'device_limit', 'All devices of this license are in use');
  }
  const u = (await update('devices', d.id, { ...x.body, activated_at: x.body.status === 'active' && d.status !== 'active' ? new Date() : undefined }))!;
  if (x.body.status && x.body.status !== d.status) await licenseEvent(l.id, `device_${x.body.status}`, x.user.name, { device: d.device_code }); await x.audit('device.update', 'device', d.id, x.body); return u;
});
// ---- Customer requests for reset or transfer ----
route('get', '/api/requests', 'licenses.read', {}, (x) => list(x, `select r.*,c.name customer_name,l.license_no,p.name product_name,d.device_name,d.device_code from requests r join customers c on c.id=r.customer_id join licenses l on l.id=r.license_id join products p on p.id=l.product_id left join devices d on d.id=r.device_id`, { filters: { status: 'r.status' }, order: 'created_at desc' }));
route('post', '/api/requests/:id/decide', 'licenses.write', { body: z.object({ approve: z.boolean(), customer_id: id.nullish() }) }, async (x) => {
  const r = await one(`select * from requests where id=$1 and status='pending' for update`, [x.params.id]); if (!r) throw missing('Waiting request');
  if (x.body.approve) {
    if (r.kind === 'device_reset') await resetDevices(r.license_id, r.device_id, x.user.name, 'Customer request');
    else { if (!x.body.customer_id) throw bad('Choose the new customer'); await transferLicense(r.license_id, x.body.customer_id, x.user.name, 'Customer request'); }
  }
  await update('requests', r.id, { status: x.body.approve ? 'approved' : 'rejected', decided_by: x.user.id, decided_at: new Date() }); await x.audit(`request.${x.body.approve ? 'approved' : 'rejected'}`, 'request', r.id);
});
