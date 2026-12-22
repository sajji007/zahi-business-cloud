// Maintenance commands. Run on the server only.
import path from 'node:path';
import { insert, migrate, one, pool, q, update } from './core/db.ts';
import './app.ts';
import { makeInvite } from './modules/auth.ts';
import { makeBackup, restoreInto } from './modules/backup.ts';
const [cmd, ...a] = process.argv.slice(2);
const PRODUCTS: [string, string, string, string[], string][] = [
  ['zahi_khata', 'Zahi Khata', 'زاہی کھاتہ', ['android_apk', 'android_aab'], 'zbc1'], ['zahi_pos', 'Zahi POS', 'زاہی پی او ایس', ['windows'], 'zbc1'], ['zahi_karigar', 'Zahi Karigar', 'زاہی کاریگر', ['android_apk', 'windows'], 'zkl1'], ['zahi_distribution_manager', 'Zahi Distribution Manager', 'زاہی ڈسٹری بیوشن مینیجر', ['windows', 'android_apk'], 'zdm1'], ['zahi_bazaar', 'Zahi Bazaar', 'زاہی بازار', ['web'], 'zbc1'], ['zahi_qist_manager', 'Zahi Qist Manager', 'زاہی قسط مینیجر', [], 'zbc1'], ['zahi_tailor', 'Zahi Tailor', 'زاہی ٹیلر', [], 'zbc1'], ['school_management_system', 'School Management System', 'اسکول مینجمنٹ سسٹم', ['web', 'windows'], 'zbc1'], ['zahi_food_coster', 'Zahi Food Coster', 'زاہی فوڈ کوسٹر', ['android_apk'], 'zbc1'], ['smart_muhafiz_plus', 'Smart Muhafiz Plus', 'اسمارٹ محافظ پلس', [], 'zbc1'], ['zahi_collection_manager', 'Zahi Collection Manager', 'زاہی کلیکشن مینیجر', [], 'zbc1'],
];
try {
  if (cmd === 'migrate') console.log('Applied:', (await migrate()).join(', ') || 'nothing new');
  else if (cmd === 'create-admin') { const [email, ...n] = a; if (!email || !n.length) throw new Error('Use: create-admin EMAIL NAME'); let u = await one('select * from users where lower(email)=lower($1)', [email]); if (u && u.role !== 'super_admin') throw new Error('This email belongs to another account'); u ??= await insert('users', { email: email.toLowerCase(), name: n.join(' '), role: 'super_admin' }); console.log(`Open this link once to set the password:\n${await makeInvite(u.id)}`); }
  else if (cmd === 'add-zahi-products') { let i = 0; for (const [code, name, name_ur, platforms, license_format] of PRODUCTS) i += (await q('insert into products(code,name,name_ur,platforms,license_format) values($1,$2,$3,$4,$5) on conflict(code) do nothing returning id', [code, name, name_ur, platforms, license_format])).length; console.log(`${i} products added`); }
  else if (cmd === 'daily-backup-off') { await q(`update settings set value=jsonb_set(value,'{daily}','false') where key='backup'`); console.log('Daily backup is off'); }
  else if (cmd === 'reset-mfa') { const u = await one('select * from users where lower(email)=lower($1)', [a[0]]); if (!u) throw new Error('User not found'); await update('users', u.id, { mfa_enabled: false, mfa_secret_enc: null, mfa_last_step: 0, recovery_hashes: [] }); await q('delete from sessions where user_id=$1', [u.id]); await insert('audit_log', { action: 'user.reset_mfa_cli', actor_name: 'server console', entity: 'user', entity_id: u.id }); console.log('Security code removed. It will be set up again at the next login.'); }
  else if (cmd === 'backup') { const b = await makeBackup('manual'); console.log(`Verified backup ${b.storage_key}: ${b.tables_checked} tables, ${b.rows_checked} rows`); }
  else if (cmd === 'restore') { if (a.length !== 2) throw new Error('Use: restore FILE NEW_DATABASE_NAME'); await restoreInto(path.resolve(a[0]), a[1]); console.log(`Restored into new database "${a[1]}". Point DATABASE_URL to it to use it.`); }
  else console.log('Commands: migrate | create-admin EMAIL NAME | add-zahi-products | reset-mfa EMAIL | daily-backup-off | backup | restore FILE NEW_DATABASE_NAME');
} catch (e) { console.error('Error:', (e as Error).message); process.exitCode = 1; } finally { await pool.end(); }
