import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import pg from 'pg';
import { config } from '../core/config.ts';
import { insert, one, pool, q, setting, update } from '../core/db.ts';
import { S3Storage } from './files.ts';
import { bad, Fail, list, missing, route } from '../core/http.ts';

const MAGIC = Buffer.from('ZBCBK1\0\0');
function run(cmd: string, args: string[]): Promise<void> { return new Promise((ok, no) => { const p = spawn(cmd, args, { stdio: ['ignore', 'ignore', 'pipe'] }); let err = ''; p.stderr.on('data', (d) => { err += d; }); p.on('error', () => no(new Error(`${cmd} is not installed on this server`))); p.on('close', (c) => (c === 0 ? ok() : no(new Error(`${cmd} failed: ${err.slice(-400)}`)))); }); }
export async function encryptFile(src: string, dst: string) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', config.keys.backup, iv); const out = fs.createWriteStream(dst, { mode: 0o600 }); out.write(MAGIC); out.write(iv); await pipeline(fs.createReadStream(src), c, out, { end: false }); await new Promise<void>((ok, no) => { out.on('error', no); out.end(c.getAuthTag(), () => ok()); }); }
export async function decryptFile(src: string, dst: string) {
  const { size } = await fs.promises.stat(src); const h = await fs.promises.open(src); const head = Buffer.alloc(20), tag = Buffer.alloc(16); await h.read(head, 0, 20, 0); await h.read(tag, 0, 16, size - 16); await h.close();
  if (!head.subarray(0, 8).equals(MAGIC)) throw new Error('This is not a Zahi Business Cloud backup'); const d = crypto.createDecipheriv('aes-256-gcm', config.keys.backup, head.subarray(8, 20)); d.setAuthTag(tag);
  try { await pipeline(fs.createReadStream(src, { start: 20, end: size - 17 }), d, fs.createWriteStream(dst, { mode: 0o600 })); } catch { await fs.promises.rm(dst, { force: true }); throw new Error('Backup is damaged or was made with another MASTER_KEY'); }
}
async function counts(c: { query: pg.Pool['query'] | pg.ClientBase['query'] }): Promise<Record<string, number>> { const out: Record<string, number> = {}; for (const { t } of (await (c as pg.Pool).query(`select tablename t from pg_tables where schemaname='public' order by 1`)).rows) out[t] = (await (c as pg.Pool).query(`select count(*)::int n from "${t}"`)).rows[0].n; return out; }
const withDb = (name: string) => { const u = new URL(config.databaseUrl); u.pathname = `/${name}`; return u.toString(); };
/** Restores an encrypted backup into a database that does not exist yet. It never touches the live database. */
export async function restoreInto(file: string, dbName: string) {
  if (!/^[a-z][a-z0-9_]{2,50}$/.test(dbName)) throw bad('Database name is not valid'); const tmp = path.join(config.backupDir, `.${crypto.randomUUID()}.dump`);
  try { await decryptFile(file, tmp); await pool.query(`create database "${dbName}"`); await run('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', '-d', withDb(dbName), tmp]); } finally { await fs.promises.rm(tmp, { force: true }); }
}
const offsite = config.s3 ? new S3Storage(config.s3) : null;
/** Sends the encrypted file to R2/S3, then reads it back to prove that it arrived whole. */
export async function copyOffsite(b: Record<string, any>) {
  if (!offsite) return; const key = `backups/${b.storage_key}`;
  try { await offsite.put(key, path.join(config.backupDir, path.basename(b.storage_key)), b.size); const h = crypto.createHash('sha256'); for await (const ch of await offsite.get(key)) h.update(ch); if (h.digest('hex') !== b.sha256) throw new Error('The outside copy does not match'); await update('backups', b.id, { offsite_at: new Date(), offsite_error: null }); }
  catch (e) { await update('backups', b.id, { offsite_error: String((e as Error).message).slice(0, 300) }); }
}
let busy = false;
/** Dumps, encrypts, then proves the backup by restoring it to a throw-away database and comparing row counts. */
export async function makeBackup(kind: 'daily' | 'manual') {
  for (let i = 0; busy && kind === 'manual' && i < 120; i++) await new Promise((r) => setTimeout(r, 500)); // the daily one may be running
  if (busy) throw new Fail(409, 'busy', 'A backup is already running'); busy = true; const b = await insert('backups', { kind, status: 'running' }); await fs.promises.mkdir(config.backupDir, { recursive: true, mode: 0o700 });
  const name = `zbc-${new Date().toISOString().replace(/[:.]/g, '-')}.zbk`, file = path.join(config.backupDir, name), dump = path.join(config.backupDir, `.${b.id}.dump`), check = `zbc_check_${b.id.replace(/-/g, '')}`; const snap = await pool.connect();
  try {
    // Dump and count see the same snapshot, so new sales during the backup cannot cause a false mismatch.
    await snap.query('begin isolation level repeatable read read only'); const sid = (await snap.query('select pg_export_snapshot() s')).rows[0].s;
    await run('pg_dump', ['-Fc', '--no-owner', `--snapshot=${sid}`, '-f', dump, config.databaseUrl]); const want = await counts(snap); await encryptFile(dump, file); await fs.promises.rm(dump);
    await restoreInto(file, check); const c = new pg.Client(withDb(check)); await c.connect(); let got; try { got = await counts(c); } finally { await c.end(); }
    if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error('Restored copy does not match the database');
    const h = crypto.createHash('sha256'); for await (const ch of fs.createReadStream(file)) h.update(ch);
    const done = (await update('backups', b.id, { status: 'verified', storage_key: name, size: (await fs.promises.stat(file)).size, sha256: h.digest('hex'), tables_checked: Object.keys(want).length, rows_checked: Object.values(want).reduce((a, n) => a + n, 0), finished_at: new Date() }))!; await copyOffsite(done); return (await one('select * from backups where id=$1', [b.id]))!;
  } catch (e) { await fs.promises.rm(file, { force: true }); await update('backups', b.id, { status: 'failed', error: String((e as Error).message).slice(0, 500), finished_at: new Date() }); throw new Fail(500, 'backup_failed', `Backup failed: ${(e as Error).message}`); } finally { busy = false; await snap.query('rollback').catch(() => {}); snap.release(); await fs.promises.rm(dump, { force: true }); await pool.query(`drop database if exists "${check}"`).catch(() => {}); }
}
/** Removes old backups but always keeps the newest three verified ones. */
export async function cleanBackups() { const days = (await setting('backup')).keep_days; for (const b of await q(`select * from backups where status='verified' and started_at<now()-make_interval(days=>$1) and id not in (select id from backups where status='verified' order by started_at desc limit 3)`, [days])) { await fs.promises.rm(path.join(config.backupDir, path.basename(b.storage_key)), { force: true }); if (offsite && b.offsite_at) await offsite.remove(`backups/${b.storage_key}`); await update('backups', b.id, { status: 'deleted' }); } }
route('get', '/api/backups', 'backups.manage', {}, (x) => list(x, 'select * from backups', { order: 'started_at desc' }));
route('post', '/api/backups', 'backups.manage', { tx: false }, async (x) => { const b = await makeBackup('manual'); await x.audit('backup.manual', 'backup', b.id); return b; });
route('get', '/api/backups/:id/file', 'backups.manage', {}, async (x) => { const b = await one(`select * from backups where id=$1 and status='verified'`, [x.params.id]); if (!b) throw missing('Backup'); await x.audit('backup.download', 'backup', b.id); return new Response(await fs.promises.readFile(path.join(config.backupDir, path.basename(b.storage_key))), { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="${b.storage_key}"` } }); });
