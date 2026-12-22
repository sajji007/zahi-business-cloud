import fs from 'node:fs';
import path from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { app } from './app.ts';
import { config } from './core/config.ts';
import { migrate, pool } from './core/db.ts';
import { startJobs } from './modules/jobs.ts';

const done = await migrate(); if (done.length) console.log('Database updated:', done.join(', '));
const dist = path.join(config.root, 'dist/web');
if (fs.existsSync(dist)) app.get('*', serveStatic({ root: (path.relative(process.cwd(), dist) || '.').replaceAll('\\', '/') })); else console.warn('Web pages are not built yet. Run: npm run build');
const timer = startJobs();
const server = serve({ fetch: app.fetch, port: config.port }, () => console.log(`Zahi Business Cloud is running: ${config.publicUrl}`));
for (const s of ['SIGINT', 'SIGTERM'] as const) process.on(s, () => { clearInterval(timer); server.close(async () => { await pool.end(); process.exit(0); }); });
