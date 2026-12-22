import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { AwsClient } from 'aws4fetch';
import { config } from '../core/config.ts';
import { insert, one, type Row } from '../core/db.ts';
import { Fail, bad, missing, permissionsOf, route, sessionUser, type Ctx } from '../core/http.ts';

export interface Storage { put(key: string, file: string, size: number): Promise<void>; get(key: string, from?: number, to?: number): Promise<Readable>; remove(key: string): Promise<void> }
export class DiskStorage implements Storage {
  dir: string; constructor(dir: string) { this.dir = dir; }
  at(key: string) { const p = path.join(this.dir, key); if (!p.startsWith(this.dir + path.sep)) throw new Error('bad key'); return p; }
  async put(key: string, file: string) { await fs.promises.mkdir(path.dirname(this.at(key)), { recursive: true }); await fs.promises.copyFile(file, this.at(key)); }
  async get(key: string, from?: number, to?: number) { await fs.promises.access(this.at(key)); return fs.createReadStream(this.at(key), { start: from, end: to }); }
  async remove(key: string) { await fs.promises.rm(this.at(key), { force: true }); }
}
/** Cloudflare R2 or any S3-compatible storage. */
export class S3Storage implements Storage {
  aws: AwsClient; base: string;
  constructor(s: NonNullable<typeof config.s3>) { this.aws = new AwsClient({ ...s, service: 's3' }); this.base = `${s.endpoint}/${s.bucket}`; }
  async put(key: string, file: string, size: number) {
    const signed = await this.aws.sign(`${this.base}/${key}`, { method: 'PUT', headers: { 'content-length': String(size), 'x-amz-content-sha256': 'UNSIGNED-PAYLOAD' } });
    const r = await fetch(signed.url, { method: 'PUT', headers: signed.headers, body: await fs.openAsBlob(file) });
    if (!r.ok) throw new Error(`storage upload failed: ${r.status} ${(await r.text()).slice(0, 200)}`);
  }
  async get(key: string, from?: number, to?: number) {
    const r = await this.aws.fetch(`${this.base}/${key}`, { headers: from === undefined ? {} : { range: `bytes=${from}-${to ?? ''}` } });
    if (!r.ok || !r.body) throw new Error(`storage read failed: ${r.status}`);
    return Readable.fromWeb(r.body as any);
  }
  async remove(key: string) { const r = await this.aws.fetch(`${this.base}/${key}`, { method: 'DELETE' }); if (!r.ok && r.status !== 404) throw new Error(`storage delete failed: ${r.status}`); }
}
export const storage: Storage = config.s3 ? new S3Storage(config.s3) : new DiskStorage(config.storageDir);

const PURPOSE: Record<string, { max: number; staff?: string; images?: boolean }> = {
  logo: { max: 1e6, staff: 'products.write', images: true }, attachment: { max: 10e6 }, proof: { max: 5e6 }, package: { max: config.maxPackageBytes, staff: 'releases.write' },
};
const sniff = (b: Buffer): string => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a' ? 'image/png' : b.subarray(0, 3).toString('hex') === 'ffd8ff' ? 'image/jpeg' : b.subarray(0, 4).toString() === 'RIFF' && b.subarray(8, 12).toString() === 'WEBP' ? 'image/webp' : b.subarray(0, 4).toString() === '%PDF' ? 'application/pdf' : 'application/octet-stream';

export async function saveUpload(x: Ctx, purpose: string): Promise<Row> {
  const rule = PURPOSE[purpose]; if (!rule) throw bad('Unknown file purpose');
  if (rule.staff && !permissionsOf(x.user).includes(rule.staff as any)) throw new Fail(403, 'forbidden', 'You do not have access to this');
  const name = path.basename(String(x.query.name ?? 'file')).replace(/[^\p{L}\p{N}._ -]/gu, '_').slice(0, 150) || 'file';
  const body = x.c.req.raw.body; if (!body) throw bad('No file was sent');
  const tooBig = new Fail(413, 'too_large', `File is too large. Limit is ${Math.floor(rule.max / 1e6)} MB.`);
  if (Number(x.c.req.header('content-length') ?? 0) > rule.max) throw tooBig;
  const tmpDir = path.join(config.storageDir, 'tmp'); await fs.promises.mkdir(tmpDir, { recursive: true });
  const tmp = path.join(tmpDir, randomUUID()); const hash = createHash('sha256'); let size = 0; let head = Buffer.alloc(0);
  try {
    await pipeline(Readable.fromWeb(body as any), new Transform({ transform(ch: Buffer, _e, cb) { size += ch.length; if (size > rule.max) return cb(tooBig); if (head.length < 16) head = Buffer.concat([head, ch.subarray(0, 16)]); hash.update(ch); cb(null, ch); } }), fs.createWriteStream(tmp));
    if (!size) throw bad('File is empty');
    const mime = sniff(head);
    if (rule.images && !mime.startsWith('image/')) throw bad('Please choose a PNG, JPG or WEBP picture');
    if (purpose === 'proof' && mime === 'application/octet-stream') throw bad('Please choose a picture or PDF');
    const key = `${purpose}/${randomUUID()}`;
    await storage.put(key, tmp, size);
    return await insert('files', { storage_key: key, name, mime, size, sha256: hash.digest('hex'), purpose, owner_user_id: x.user.id });
  } finally { await fs.promises.rm(tmp, { force: true }); }
}
/** Streams a file with Range support, so an interrupted download can continue. */
export async function sendFile(x: Ctx, f: Row, opts: { inline?: boolean; cache?: string } = {}): Promise<Response> {
  const h: Record<string, string> = { 'Content-Type': f.mime, 'Accept-Ranges': 'bytes', ETag: `"${f.sha256}"`, 'Cache-Control': opts.cache ?? 'private, no-store', 'Content-Disposition': `${opts.inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(f.name)}` };
  const m = /^bytes=(\d+)-(\d*)$/.exec(x.c.req.header('range') ?? ''); const ifRange = x.c.req.header('if-range');
  let from: number | undefined, to: number | undefined, status = 200;
  if (m && (!ifRange || ifRange === h.ETag)) {
    from = Number(m[1]); to = Math.min(m[2] ? Number(m[2]) : f.size - 1, f.size - 1);
    if (from >= f.size || from > to) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${f.size}` } });
    status = 206; h['Content-Range'] = `bytes ${from}-${to}/${f.size}`;
  }
  h['Content-Length'] = String(status === 206 ? to! - from! + 1 : f.size);
  return new Response(Readable.toWeb(await storage.get(f.storage_key, from, to)) as any, { status, headers: h });
}
route('post', '/api/files', 'login', { tx: false, limit: [120, 3600] }, async (x) => {
  if (x.query.purpose === 'package') throw bad('Upload packages from the release screen');
  const f = await saveUpload(x, x.query.purpose); return { id: f.id, name: f.name, size: f.size };
});
route('get', '/api/files/:id', 'public', {}, async (x) => {
  const f = await one('select * from files where id=$1', [x.params.id]); if (!f) throw missing('File');
  if (f.purpose === 'logo') return sendFile(x, f, { inline: true, cache: 'public, max-age=86400' });
  const s = await sessionUser(x.c); if (!s?.session.mfa_ok) throw new Fail(401, 'login_required', 'Please log in');
  const u = s.user, p = permissionsOf(u);
  const own = f.owner_user_id === u.id;
  const viaTicket = f.purpose === 'attachment' && (p.includes('support.read') || !!(await one(`select 1 from ticket_messages m join tickets t on t.id=m.ticket_id where m.file_id=$1 and not m.internal and ((t.customer_id=$2 and $2 is not null) or (t.reseller_id=$3 and $3 is not null))`, [f.id, u.customer_id, u.reseller_id])));
  if (!own && !viaTicket && !(f.purpose === 'proof' && p.includes('finance.read'))) throw missing('File');
  return sendFile(x, f);
});
