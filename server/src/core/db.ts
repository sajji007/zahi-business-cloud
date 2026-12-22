import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from './config.ts';

pg.types.setTypeParser(20, Number); // bigint: paisa and counts stay far below 2^53
pg.types.setTypeParser(1700, Number);
export type Row = Record<string, any>;
export const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
// Without this, a database restart would crash the whole server. The pool opens a new connection by itself.
pool.on('error', (e) => console.error('database connection lost:', e.message));
const current = new AsyncLocalStorage<pg.PoolClient>();

export async function q<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await (current.getStore() ?? pool).query(sql, params)).rows as T[];
}
export async function one<T extends Row = Row>(sql: string, params: unknown[] = []): Promise<T | undefined> { return (await q<T>(sql, params))[0]; }

/** Runs fn in one transaction. Every q() inside joins it automatically. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (current.getStore()) return fn();
  const c = await pool.connect();
  try {
    await c.query('begin');
    const out = await current.run(c, fn);
    await c.query('commit');
    return out;
  } catch (e) { await c.query('rollback').catch(() => {}); throw e; } finally { c.release(); }
}
const ident = (s: string) => { if (!/^[a-z_][a-z0-9_]*$/.test(s)) throw new Error(`bad identifier ${s}`); return `"${s}"`; };
export async function insert(table: string, v: Row): Promise<Row> {
  const e = Object.entries(v).filter(([, x]) => x !== undefined);
  return (await one(`insert into ${ident(table)} (${e.map(([k]) => ident(k))}) values (${e.map((_, i) => `$${i + 1}`)}) returning *`, e.map(([, x]) => x)))!;
}
export async function update(table: string, id: string, v: Row): Promise<Row | undefined> {
  const e = Object.entries(v).filter(([, x]) => x !== undefined);
  if (!e.length) return one(`select * from ${ident(table)} where id=$1`, [id]);
  return one(`update ${ident(table)} set ${e.map(([k], i) => `${ident(k)}=$${i + 2}`)} where id=$1 returning *`, [id, ...e.map(([, x]) => x)]);
}
export async function nextNumber(prefix: string): Promise<string> {
  const year = new Date().getUTCFullYear();
  const r = await one(`insert into counters(name,value) values($1,1) on conflict(name) do update set value=counters.value+1 returning value`, [`${prefix}-${year}`]);
  return `${prefix}-${year}-${String(r!.value).padStart(5, '0')}`;
}
export async function migrate(): Promise<string[]> {
  const dir = path.join(config.root, 'server/migrations');
  const done: string[] = [];
  await tx(async () => {
    await q('select pg_advisory_xact_lock(724411)');
    await q('create table if not exists schema_migrations(name text primary key, at timestamptz not null default now())');
    const have = new Set((await q('select name from schema_migrations')).map((r) => r.name));
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
      if (have.has(f)) continue;
      await q(fs.readFileSync(path.join(dir, f), 'utf8'));
      await q('insert into schema_migrations(name) values($1)', [f]);
      done.push(f);
    }
  });
  return done;
}
export async function setting<T = any>(key: string): Promise<T> { return (await one('select value from settings where key=$1', [key]))?.value as T; }
