import fs from 'node:fs';
import path from 'node:path';
import { hkdfSync } from 'node:crypto';

const root = path.resolve(import.meta.dirname, '../../..');
const envFile = process.env.ZBC_ENV_FILE ?? path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const env = process.env;
function need(name: string): string {
  const v = env[name];
  if (!v) throw new Error(`Setting ${name} is missing. Run "npm run setup" first.`);
  return v;
}
const master = Buffer.from(need('MASTER_KEY'), 'base64');
if (master.length !== 32) throw new Error('MASTER_KEY must be 32 bytes in base64');
const derive = (use: string) => Buffer.from(hkdfSync('sha256', master, 'zbc', use, 32));

export const config = {
  root,
  databaseUrl: need('DATABASE_URL'),
  port: Number(env.PORT ?? 8080),
  publicUrl: (env.PUBLIC_URL ?? 'http://localhost:8080').replace(/\/$/, ''),
  secureCookies: (env.PUBLIC_URL ?? '').startsWith('https://'),
  trustProxy: env.TRUST_PROXY === 'true',
  storageDir: path.resolve(root, env.STORAGE_DIR ?? 'data/files'),
  backupDir: path.resolve(root, env.BACKUP_DIR ?? 'data/backups'),
  s3: env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT.replace(/\/$/, ''), bucket: need('S3_BUCKET'), accessKeyId: need('S3_ACCESS_KEY_ID'), secretAccessKey: need('S3_SECRET_ACCESS_KEY'), region: env.S3_REGION ?? 'auto' } : null,
  smtpUrl: env.SMTP_URL ?? '',
  mailFrom: env.MAIL_FROM ?? '',
  maxPackageBytes: Number(env.MAX_PACKAGE_MB ?? 500) * 1024 * 1024,
  keys: { secrets: derive('secrets'), lookup: derive('lookup'), download: derive('download'), backup: derive('backup') },
};
