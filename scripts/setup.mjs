import fs from 'node:fs'; import crypto from 'node:crypto';
if (fs.existsSync('.env')) { console.log('.env already exists. It was not changed.'); process.exit(0); }
fs.writeFileSync('.env', fs.readFileSync('.env.example', 'utf8').replace(/^MASTER_KEY=.*$/m, `MASTER_KEY=${crypto.randomBytes(32).toString('base64')}`), { mode: 0o600 });
console.log('.env created with a new MASTER_KEY.\nKeep a copy of MASTER_KEY in a safe place away from this server. Without it, backups and signing keys cannot be opened.');
