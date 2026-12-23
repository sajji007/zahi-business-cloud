// Runs a private copy of Zahi Business Cloud on this computer for trying it out. Nothing is sent to the internet.
import { spawn, spawnSync } from 'node:child_process'; import crypto from 'node:crypto'; import fs from 'node:fs'; import net from 'node:net'; import path from 'node:path';
const here = import.meta.dirname, data = path.join(here, 'data'), app = path.join(here, 'app'), win = process.platform === 'win32', exe = (n) => path.join(here, 'pg', 'bin', n + (win ? '.exe' : '')), db = path.join(data, 'database'), cfg = path.join(data, 'settings.env');
const run = (cmd, args, o = {}) => { const r = spawnSync(cmd, args, { encoding: 'utf8', ...o }); if (r.status !== 0) throw new Error(`${path.basename(cmd)}: ${(r.stderr || r.stdout || r.error?.message || '').trim().slice(-600)}`); return r.stdout; };
const free = (from) => new Promise((ok) => { const s = net.createServer(); s.once('error', () => ok(free(from + 1))); s.listen(from, '127.0.0.1', () => s.close(() => ok(from))); });
const pgctl = (...a) => run(exe('pg_ctl'), ['-D', db, '-w', ...a], { stdio: a.includes('start') ? 'ignore' : 'pipe' });
process.env.PATH = path.join(here, 'pg', 'bin') + path.delimiter + (process.env.PATH ?? '');
let first = false, started = false; const reset = process.argv[2] === 'reset'; const openPage = (u) => { if (win) spawn('cmd', ['/c', 'start', '', u], { detached: true, stdio: 'ignore' }).unref(); };
try {
  fs.mkdirSync(data, { recursive: true });
  if (!fs.existsSync(cfg)) {
    first = true; console.log('First start. Preparing the database, please wait about a minute...'); fs.rmSync(db, { recursive: true, force: true });
    const pw = crypto.randomBytes(24).toString('hex'), pf = path.join(data, 'pw.tmp'); fs.writeFileSync(pf, pw);
    try { run(exe('initdb'), ['-D', db, '-U', 'zbc', '--pwfile', pf, '-A', 'scram-sha-256', '-E', 'UTF8', '--locale=C']); } finally { fs.rmSync(pf, { force: true }); }
    const pport = await free(55432), port = await free(8090);
    fs.writeFileSync(cfg, `DATABASE_URL=postgres://zbc:${pw}@127.0.0.1:${pport}/postgres\nMASTER_KEY=${crypto.randomBytes(32).toString('base64')}\nPORT=${port}\nPUBLIC_URL=http://localhost:${port}\nSTORAGE_DIR=../data/files\nBACKUP_DIR=../data/backups\n`);
  }
  const env = Object.fromEntries(fs.readFileSync(cfg, 'utf8').split('\n').filter(Boolean).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const alive = !!(await fetch(env.PUBLIC_URL + '/api/health').catch(() => null))?.ok; // started twice: use the running copy and leave its database alone
  if (!alive && spawnSync(exe('pg_ctl'), ['-D', db, 'status']).status !== 0) pgctl('-l', path.join(data, 'database.log'), '-o', `-p ${new URL(env.DATABASE_URL).port} -c listen_addresses=127.0.0.1${win ? '' : ' -c unix_socket_directories='}`, 'start'); started = !alive;
  const node = (args, o) => run(process.execPath, args, { cwd: app, env: { ...process.env, ZBC_ENV_FILE: cfg }, ...o }); let url = env.PUBLIC_URL;
  node(['server/src/cli.ts', 'migrate']);
  if (first || !fs.existsSync(path.join(data, 'ready'))) { node(['server/src/cli.ts', 'add-zahi-products']); if (!fs.existsSync(exe('pg_dump'))) node(['server/src/cli.ts', 'daily-backup-off']); url = node(['server/src/cli.ts', 'create-admin', 'admin@zahi.local', 'Super', 'Admin']).trim().split('\n').at(-1); fs.writeFileSync(path.join(data, 'ready'), ''); fs.writeFileSync(path.join(data, 'first-login.txt'), `Open once to set your password:\n${url}\n\nLogin email: admin@zahi.local\n`); }
  if (reset) { node(['server/src/cli.ts', 'reset-mfa', 'admin@zahi.local']); url = node(['server/src/cli.ts', 'create-admin', 'admin@zahi.local', 'Super', 'Admin']).trim().split('\n').at(-1); console.log('Login was reset. Your records are not changed. Set a new password on the page that opens.'); }
  if (alive) { console.log(`\nAlready running: ${url}\n`); openPage(url); process.exit(0); }
  const srv = spawn(process.execPath, ['server/src/main.ts'], { cwd: app, env: { ...process.env, ZBC_ENV_FILE: cfg }, stdio: 'inherit' });
  const stop = () => { srv.kill(); }; process.on('SIGINT', stop); process.on('SIGTERM', stop); process.on('SIGHUP', stop);
  for (let i = 0; i < 60; i++) { try { if ((await fetch(env.PUBLIC_URL + '/api/health')).ok) break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  console.log(`\nReady: ${url}\nLogin email: admin@zahi.local\nKeep this window open. Press Ctrl+C to stop.\n`); openPage(url);
  await new Promise((ok) => srv.on('exit', ok));
} catch (e) { console.error('\nCould not start:', e.message, '\nPlease send this message to Claude.'); process.exitCode = 1; } finally { if (started) try { pgctl('-m', 'fast', 'stop'); } catch { /* already stopped */ } }
