import { createHash } from 'node:crypto';
import { z } from 'zod';
import { insert, one, q, setting, update, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { bad, Fail, id, list, missing, optText, route, text, type Ctx } from '../core/http.ts';
import { config } from '../core/config.ts';
import { saveUpload, sendFile, storage } from './files.ts';
import { activeKey, licenseState } from './licensing.ts';
import { notify } from './notify.ts';

const REL = `select r.*,p.name product_name,p.code product_code,f.name file_name,f.size file_size,f.sha256,(select count(distinct device_id) from update_reports u where u.release_id=r.id and u.status='installed') installed,(select count(distinct device_id) from update_reports u where u.release_id=r.id and u.status='failed') failed from releases r join products p on p.id=r.product_id left join files f on f.id=r.file_id`;
const editable = z.object({ notes: optText(5000), notes_ur: optText(5000), min_version_code: z.number().int().min(0).default(0), rollout_percent: z.number().int().min(0).max(100).default(100), restricted: z.boolean().default(false), customers: z.array(id).max(5000).optional() });
async function setCustomers(rel: string, ids?: string[]) { if (!ids) return; await q('delete from release_customers where release_id=$1', [rel]); for (const c of new Set(ids)) await insert('release_customers', { release_id: rel, customer_id: c }); }
route('get', '/api/releases', 'releases.read', {}, (x) => list(x, REL, { search: ['p.name', 'r.version'], filters: { product_id: 'r.product_id', status: 'r.status', channel: 'r.channel' }, order: 'created_at desc' }));
route('get', '/api/releases/:id', 'releases.read', {}, async (x) => { const r = await one(`${REL} where r.id=$1`, [x.params.id]); if (!r) throw missing('Release'); return { ...r, customers: (await q('select customer_id from release_customers where release_id=$1', [r.id])).map((c) => c.customer_id), reports: await q('select u.*,d.device_code,d.device_name from update_reports u join devices d on d.id=u.device_id where release_id=$1 order by u.id desc limit 200', [r.id]) }; });
route('post', '/api/releases', 'releases.write', { body: editable.extend({ product_id: id, platform: z.enum(['windows', 'android_apk', 'android_aab', 'web', 'linux', 'macos', 'ios', 'other']), version: z.string().regex(/^\d+(\.\d+){1,3}([+-][\w.]+)?$/, 'must look like 1.2.0'), version_code: z.number().int().min(1).max(2_000_000_000), channel: z.enum(['stable', 'beta', 'internal']), distribution: z.enum(['direct', 'play_store']).default('direct') }) }, async (x) => {
  const { customers, ...b } = x.body; if (b.platform === 'android_aab' && b.distribution !== 'play_store') throw bad('AAB files can only be given through Play Store');
  const r = await insert('releases', b); await setCustomers(r.id, customers); await x.audit('release.create', 'release', r.id, { version: r.version }); return r;
});
async function rel(x: Ctx, states: string[]) { const r = await one('select * from releases where id=$1 for update', [x.params.id]); if (!r) throw missing('Release'); if (!states.includes(r.status)) throw bad(`Not possible while the release is ${r.status}`); return r; }
route('patch', '/api/releases/:id', 'releases.write', { body: editable.partial() }, async (x) => {
  const r = await rel(x, ['draft', 'tested', 'scheduled', 'published']); const { customers, ...b } = x.body;
  if (r.status !== 'draft' && ((b.min_version_code !== undefined && b.min_version_code !== r.min_version_code))) throw bad('Minimum version is part of the signed data and cannot change now');
  const u = await update('releases', r.id, b); await setCustomers(r.id, customers); await x.audit('release.update', 'release', r.id, x.body); return u;
});
route('post', '/api/releases/:id/package', 'releases.write', { tx: false }, async (x) => {
  const r = await one('select r.*,p.code from releases r join products p on p.id=r.product_id where r.id=$1', [x.params.id]); if (!r) throw missing('Release'); if (r.status !== 'draft') throw bad('The package can only change while the release is a draft');
  const f = await saveUpload(x, 'package');
  const key = await activeKey('update', r.product_id);
  // The signature covers this exact text, including size, checksum and version, so none of them can be swapped.
  const manifest = JSON.stringify({ v: 1, kid: key.kid, product: r.code, platform: r.platform, version: r.version, version_code: r.version_code, min_version_code: r.min_version_code, file: f.name, size: f.size, sha256: f.sha256 });
  const u = await one(`update releases set file_id=$2,manifest=$3,signature=$4,kid=$5 where id=$1 and status='draft' returning id`, [r.id, f.id, manifest, cx.sign(manifest, key.seed).toString('base64'), key.kid]); if (!u) throw bad('The release changed during upload');
  await x.audit('release.package', 'release', r.id, { sha256: f.sha256, size: f.size }); return { sha256: f.sha256, size: f.size };
});
/** Reads the stored package again and checks its checksum and signature. */
export async function verifyPackage(r: Row): Promise<void> {
  if (!r.file_id || !r.manifest) throw bad('Upload the update package first', 'no_package');
  const f = (await one('select * from files where id=$1', [r.file_id]))!; const k = await one(`select * from signing_keys where kid=$1 and purpose='update' and product_id=$2`, [r.kid, r.product_id]); const m = JSON.parse(r.manifest);
  if (!k || !cx.verify(r.manifest, Buffer.from(r.signature, 'base64'), Buffer.from(k.public_key, 'base64'))) throw bad('Package signature is not valid', 'bad_signature');
  const h = createHash('sha256'); let size = 0; for await (const ch of await storage.get(f.storage_key)) { h.update(ch); size += ch.length; }
  if (h.digest('hex') !== m.sha256 || size !== m.size) throw bad('Stored package does not match its checksum', 'bad_checksum'); if (m.version_code !== r.version_code || m.min_version_code !== r.min_version_code) throw bad('Upload the package again: version details changed', 'manifest_mismatch');
}
route('post', '/api/releases/:id/mark-tested', 'releases.write', { body: z.object({ test_note: text(1000) }) }, async (x) => { const r = await rel(x, ['draft']); await verifyPackage(r); await update('releases', r.id, { status: 'tested', test_note: x.body.test_note, tested_at: new Date(), tested_by: x.user.id }); await x.audit('release.tested', 'release', r.id, x.body); });
export async function publish(r: Row) {
  await verifyPackage(r); await update('releases', r.id, { status: 'published', published_at: new Date() }); if (r.channel !== 'stable') return;
  const p = (await one('select name from products where id=$1', [r.product_id]))!;
  const cs = await q(`select distinct customer_id from licenses where product_id=$1 and status='active' and (not $2 or customer_id in (select customer_id from release_customers where release_id=$3))`, [r.product_id, r.restricted, r.id]);
  for (const c of cs) await notify('release_published', { customer_id: c.customer_id }, { product: p.name, version: r.version, notes: r.notes ?? '' }, `rel|${r.id}|${c.customer_id}`);
}
route('post', '/api/releases/:id/publish', 'releases.publish', { body: z.object({ scheduled_at: z.coerce.date().nullish() }) }, async (x) => {
  const r = await rel(x, ['tested', 'scheduled', 'withdrawn']); const at = x.body.scheduled_at;
  if (at && at > new Date()) { await verifyPackage(r); await update('releases', r.id, { status: 'scheduled', scheduled_at: at }); } else await publish(r); await x.audit(at ? 'release.scheduled' : 'release.published', 'release', r.id, { at });
});
route('post', '/api/releases/:id/withdraw', 'releases.publish', { body: z.object({ reason: text(500) }) }, async (x) => { const r = await rel(x, ['published', 'scheduled']); await update('releases', r.id, { status: 'withdrawn' }); await x.audit('release.withdrawn', 'release', r.id, x.body); });

export const inRollout = (releaseId: string, deviceId: string, percent: number) => parseInt(cx.sha256(`${releaseId}|${deviceId}`).slice(0, 8), 16) % 100 < percent;
const CHANNELS: Record<string, string[]> = { stable: ['stable'], beta: ['stable', 'beta'], internal: ['stable', 'beta', 'internal'] };
/** Finds the update for one device: channel, customer list, rollout share, compatibility, and a safe older version after a withdrawal. */
export async function findUpdate(l: Row, d: Row, platform: string, current: number): Promise<{ release: Row; rollback: boolean } | null> {
  if (!(await setting('features')).updates) return null;
  const p = (await one('select * from products where id=$1', [l.product_id]))!; const st = licenseState(l);
  if (p.status !== 'active' || !(['active', 'grace'].includes(st) || (st === 'expired' && p.updates_after_expiry))) return null;
  const rows = await q(`select r.* from releases r where r.product_id=$1 and r.platform=$2 and r.status='published' and r.channel=any($3) and (not r.restricted or exists(select 1 from release_customers c where c.release_id=r.id and c.customer_id=$4)) order by version_code desc`, [p.id, platform, CHANNELS[d.channel], l.customer_id]);
  const up = rows.find((r) => r.version_code > current && r.min_version_code <= current && inRollout(r.id, d.id, r.rollout_percent)); if (up) return { release: up, rollback: false };
  const cur = await one('select status from releases where product_id=$1 and platform=$2 and version_code=$3', [p.id, platform, current]);
  if (cur?.status === 'withdrawn' && p.allow_rollback) { const down = rows.find((r) => r.version_code < current); if (down) return { release: down, rollback: true }; } return null;
}
export async function updateAnswer(l: Row, d: Row, platform: string, current: number) {
  const u = await findUpdate(l, d, platform, current); if (!u) return { update: null }; const r = u.release; const p = (await one('select play_store_url from products where id=$1', [r.product_id]))!; const f = (await one('select * from files where id=$1', [r.file_id]))!;
  const play = r.distribution === 'play_store';
  return { update: { release_id: r.id, version: r.version, version_code: r.version_code, rollback: u.rollback, optional: true, channel: r.channel, notes: r.notes, notes_ur: r.notes_ur, distribution: r.distribution, store_url: play ? p.play_store_url : null, manifest: r.manifest, signature: r.signature, kid: r.kid, size: f.size, download_url: play ? null : `${config.publicUrl}/v1/download/${cx.seal({ f: f.id, r: r.id, d: d.id, l: l.id }, 3600)}` } };
}
route('get', '/v1/download/:token', 'public', { limit: [600, 3600] }, async (x) => {
  const t = cx.unseal(x.params.token); if (!t) throw new Fail(403, 'link_expired', 'This download link has ended. Check for updates again.');
  const r = await one(`select * from releases where id=$1 and file_id=$2 and status='published'`, [t.r, t.f]); const l = await one('select * from licenses where id=$1', [t.l]);
  if (!r || !l || ['suspended', 'revoked', 'pending'].includes(l.status)) throw new Fail(403, 'not_allowed', 'This download is no longer available'); return sendFile(x, (await one('select * from files where id=$1', [t.f]))!);
});
