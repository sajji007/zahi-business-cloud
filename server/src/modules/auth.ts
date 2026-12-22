import { deleteCookie, setCookie } from 'hono/cookie';
import QRCode from 'qrcode';
import { z } from 'zod';
import { config } from '../core/config.ts';
import { insert, one, q, setting, tx, update, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { bad, Fail, id, list, missing, optText, permissionsOf, PERMISSIONS, rateLimit, route, sessionUser, text, type Ctx } from '../core/http.ts';
import { notify, sendPrivateMail } from './notify.ts';

const email = z.string().trim().toLowerCase().email().max(200);
export async function setPassword(userId: string, password: string) {
  const min = (await setting('security')).min_password;
  if (password.length < min) throw bad(`Password must have at least ${min} characters`, 'weak_password');
  await q('update users set password_hash=$2,failed_logins=0,locked_until=null where id=$1', [userId, await cx.hashPassword(password)]);
}
async function startSession(x: Ctx, user: Row, mfaOk: boolean) {
  const token = cx.randomToken(); const hours = (await setting('security')).session_hours;
  await insert('sessions', { user_id: user.id, token_hash: cx.sha256(token), mfa_ok: mfaOk, ip: x.ip, user_agent: (x.c.req.header('user-agent') ?? '').slice(0, 200), expires_at: new Date(Date.now() + hours * 3600e3) });
  setCookie(x.c, 'zbc_session', token, { httpOnly: true, sameSite: 'Strict', secure: config.secureCookies, path: '/', maxAge: hours * 3600 });
}
export async function makeInvite(userId: string, hours = 72): Promise<string> {
  const token = cx.randomToken();
  await q('update invites set used_at=now() where user_id=$1 and used_at is null', [userId]);
  await insert('invites', { token_hash: cx.sha256(token), user_id: userId, expires_at: new Date(Date.now() + hours * 3600e3) });
  return `${config.publicUrl}/#/set-password/${token}`;
}
const publicUser = (u: Row) => ({ id: u.id, name: u.name, email: u.email, role: u.role, mfa_enabled: u.mfa_enabled, permissions: permissionsOf(u) });

route('post', '/api/auth/login', 'public', { tx: false, limit: [30, 300], body: z.object({ email, password: z.string().min(1).max(200) }) }, async (x) => {
  rateLimit(`login|${x.body.email}`, 20, 900);
  const u = await one('select * from users where lower(email)=$1', [x.body.email]);
  const ok = await cx.checkPassword(x.body.password, u?.password_hash);
  if (u?.locked_until && u.locked_until > new Date()) throw new Fail(423, 'locked', 'Account is locked for a short time after wrong passwords. Try again later.');
  if (!u || !ok) {
    if (u) {
      const s = await setting('security');
      const r = await one(`update users set failed_logins=failed_logins+1, locked_until=case when failed_logins+1>=$2 then now()+make_interval(mins=>$3) end where id=$1 returning *`, [u.id, s.max_failed_logins, s.lock_minutes]);
      if (r!.locked_until) { await q('update users set failed_logins=0 where id=$1', [u.id]); await notify('security_alert', { user_id: u.id }, { message: 'Your account was locked after several wrong passwords.' }); await x.audit('auth.locked', 'user', u.id); }
    }
    throw new Fail(401, 'wrong_login', 'Email or password is wrong');
  }
  if (u.status !== 'active') throw new Fail(403, 'disabled', 'This account is disabled');
  await tx(async () => {
    await q('update users set failed_logins=0,locked_until=null,last_login_at=now() where id=$1', [u.id]);
    await startSession(x, u, !u.mfa_enabled);
    x.user = u; await x.audit('auth.login', 'user', u.id);
  });
  return { mfa_required: u.mfa_enabled };
});
route('post', '/api/auth/mfa', 'mfa_pending', { tx: false, limit: [30, 300], body: z.object({ code: z.string().trim().min(6).max(20) }) }, async (x) => {
  const u = x.user; if (!u.mfa_enabled) throw bad('Security code is not set up');
  rateLimit(`mfa|${u.id}`, 10, 900);
  const step = /^\d{6}$/.test(x.body.code) ? cx.matchTotp(cx.decrypt(u.mfa_secret_enc), x.body.code, u.mfa_last_step) : null;
  let ok = false;
  if (step) ok = !!(await one('update users set mfa_last_step=$2 where id=$1 and mfa_last_step<$2 returning id', [u.id, step]));
  else {
    const h = cx.lookupHash(cx.normalizeKey(x.body.code));
    ok = !!(await one('update users set recovery_hashes=array_remove(recovery_hashes,$2) where id=$1 and $2=any(recovery_hashes) returning id', [u.id, h]));
    if (ok) await x.audit('auth.recovery_code_used', 'user', u.id);
  }
  if (!ok) throw new Fail(401, 'wrong_code', 'Security code is wrong');
  await q('update sessions set mfa_ok=true where id=$1', [u.session_id]);
});
route('post', '/api/auth/mfa/setup', 'mfa_pending', { limit: [20, 300] }, async (x) => {
  if (x.user.mfa_enabled) throw bad('Security code is already on');
  const secret = Buffer.from(cx.newSeed().subarray(0, 20));
  await q('update users set mfa_secret_enc=$2 where id=$1', [x.user.id, cx.encrypt(secret)]);
  const key = cx.base32(secret);
  return { key, qr: await QRCode.toDataURL(`otpauth://totp/${encodeURIComponent(`Zahi Business Cloud:${x.user.email}`)}?secret=${key}&issuer=${encodeURIComponent('Zahi Business Cloud')}`, { margin: 1, width: 220 }) };
});
route('post', '/api/auth/mfa/enable', 'mfa_pending', { limit: [20, 300], body: z.object({ code: z.string().regex(/^\d{6}$/) }) }, async (x) => {
  if (x.user.mfa_enabled || !x.user.mfa_secret_enc) throw bad('Start the setup again');
  const step = cx.matchTotp(cx.decrypt(x.user.mfa_secret_enc), x.body.code, 0);
  if (!step) throw bad('Security code is wrong', 'wrong_code');
  const codes = Array.from({ length: 8 }, () => cx.randomCode(2));
  await q('update users set mfa_enabled=true,mfa_last_step=$2,recovery_hashes=$3 where id=$1', [x.user.id, step, codes.map((c) => cx.lookupHash(cx.normalizeKey(c)))]);
  await x.audit('auth.mfa_enabled', 'user', x.user.id);
  return { recovery_codes: codes };
});
route('post', '/api/auth/logout', 'mfa_pending', {}, async (x) => { await q('delete from sessions where id=$1', [x.user.session_id]); deleteCookie(x.c, 'zbc_session', { path: '/' }); });
route('get', '/api/auth/me', 'public', {}, async (x) => {
  const s = await sessionUser(x.c);
  const [company, branding, portal, billing, features] = await Promise.all(['company', 'branding', 'portal', 'billing', 'features'].map((k) => setting(k)));
  const base = { email_ready: !!config.smtpUrl, company, branding, portal, features, billing: { currency: billing.currency, methods: billing.methods, payment_instructions: billing.payment_instructions, tax_percent: billing.tax_percent } };
  if (!s) return { state: 'signed_out', ...base };
  if (!s.session.mfa_ok) return { state: 'mfa', ...base };
  if (s.user.role === 'super_admin' && !s.user.mfa_enabled) return { state: 'mfa_setup', ...base };
  const need = (await setting('security')).require_staff_mfa && !['customer', 'reseller'].includes(s.user.role) && !s.user.mfa_enabled;
  return { state: need ? 'mfa_setup' : 'ready', user: publicUser(s.user), unread: (await one(`select count(*) n from notifications where user_id=$1 and channel='in_app' and status='unread'`, [s.user.id]))!.n, ...base };
});
route('post', '/api/auth/password', 'login', { limit: [10, 900], body: z.object({ current: z.string().max(200), password: z.string().max(200) }) }, async (x) => {
  if (!(await cx.checkPassword(x.body.current, x.user.password_hash))) throw bad('Current password is wrong', 'wrong_password');
  await setPassword(x.user.id, x.body.password);
  await q('delete from sessions where user_id=$1 and id<>$2', [x.user.id, x.user.session_id]);
  await notify('security_alert', { user_id: x.user.id }, { message: 'Your password was changed.' });
  await x.audit('auth.password_changed', 'user', x.user.id);
});
/** Always the same answer, at the same speed, so nobody can find out which emails have accounts. */
route('post', '/api/auth/forgot', 'public', { tx: false, limit: [10, 3600], body: z.object({ email }) }, async (x) => {
  if (!config.smtpUrl) throw new Fail(503, 'no_email', 'Password links by email are not set up. Contact Zahi Tech.');
  rateLimit(`forgot|${x.body.email}`, 3, 3600);
  void (async () => {
    const u = await one(`select * from users where lower(email)=$1 and status='active'`, [x.body.email]); if (!u) return;
    const link = await makeInvite(u.id, 1); x.user = u; await x.audit('auth.password_link_requested', 'user', u.id);
    await sendPrivateMail(u.email, 'Zahi Business Cloud: new password', `Assalam-o-Alaikum ${u.name},\n\nOpen this link within one hour to set a new password:\n${link}\n\nIf you did not ask for this, ignore this email. Your password has not changed.`);
  })().catch((e) => console.error('password link:', e.message));
});
route('post', '/api/auth/accept-invite', 'public', { limit: [20, 900], body: z.object({ token: z.string().max(100), password: z.string().max(200) }) }, async (x) => {
  const i = await one('update invites set used_at=now() where token_hash=$1 and used_at is null and expires_at>now() returning user_id', [cx.sha256(x.body.token)]);
  if (!i) throw bad('This link is used or too old. Ask for a new one.', 'bad_link');
  await setPassword(i.user_id, x.body.password);
  await q('delete from sessions where user_id=$1', [i.user_id]);
  await x.audit('auth.password_set', 'user', i.user_id);
});
route('post', '/api/auth/register', 'public', { limit: [10, 3600], body: z.object({ name: text(), business_name: optText(), phone: text(30), city: optText(100), email, password: z.string().max(200) }) }, async (x) => {
  if (!(await setting('portal')).customer_registration) throw new Fail(403, 'closed', 'Registration is closed. Contact Zahi Tech.');
  const { email: mail, password, ...c } = x.body;
  if (await one('select 1 from users where lower(email)=$1', [mail])) throw new Fail(409, 'email_used', 'This email is already registered. Please log in.');
  // Always a new customer record. It is never joined to an existing customer by phone or email, because neither is proven here.
  const cust = await insert('customers', { ...c, type: c.business_name ? 'business' : 'individual', email: mail });
  const u = await insert('users', { email: mail, name: c.name, role: 'customer', customer_id: cust.id });
  await setPassword(u.id, password);
  x.user = u; await startSession(x, u, true); await x.audit('customer.register', 'customer', cust.id);
});

// ---- Staff accounts ----
const staffRole = z.enum(['super_admin', 'admin', 'finance_manager', 'product_manager', 'license_manager', 'support_agent']);
const perms = z.array(z.enum(PERMISSIONS)).default([]);
route('get', '/api/users', 'users.write', {}, (x) => list(x, `select id,name,email,role,status,mfa_enabled,last_login_at,grants,revokes,created_at from users`, { where: `role not in ('customer','reseller')`, search: ['name', 'email'], filters: { role: 'role', status: 'status' }, order: 'created_at' }));
route('get', '/api/staff', 'staff', {}, async () => ({ rows: await q(`select id,name,role from users where role not in ('customer','reseller') and status='active' order by name`) }));
route('get', '/api/permissions', 'users.write', {}, async () => ({ permissions: PERMISSIONS }));
route('post', '/api/users', 'users.write', { body: z.object({ name: text(), email, role: staffRole, grants: perms, revokes: perms }) }, async (x) => {
  const u = await insert('users', x.body); await x.audit('user.create', 'user', u.id, { email: u.email, role: u.role });
  return { id: u.id, link: await makeInvite(u.id) };
});
route('patch', '/api/users/:id', 'users.write', { body: z.object({ name: text().optional(), role: staffRole.optional(), status: z.enum(['active', 'disabled']).optional(), grants: perms.optional(), revokes: perms.optional() }) }, async (x) => {
  const old = await one(`select * from users where id=$1 and role not in ('customer','reseller') for update`, [x.params.id]); if (!old) throw missing('User');
  const u = (await update('users', old.id, x.body))!;
  if (!(await one(`select 1 from users where role='super_admin' and status='active'`))) throw bad('At least one active Super Admin is needed');
  if (u.status === 'disabled' || u.role !== old.role) await q('delete from sessions where user_id=$1', [u.id]);
  await x.audit('user.update', 'user', u.id, x.body);
});
route('post', '/api/users/:id/invite', 'users.write', {}, async (x) => {
  const u = await one('select * from users where id=$1', [x.params.id]); if (!u) throw missing('User');
  await x.audit('user.password_link', 'user', u.id); return { link: await makeInvite(u.id) };
});
route('post', '/api/users/:id/reset-mfa', 'users.write', {}, async (x) => {
  if (x.params.id === x.user.id) throw bad('You cannot reset your own security code here');
  const u = await one(`update users set mfa_enabled=false,mfa_secret_enc=null,mfa_last_step=0,recovery_hashes='{}' where id=$1 returning id`, [x.params.id]); if (!u) throw missing('User');
  await q('delete from sessions where user_id=$1', [u.id]); await x.audit('user.reset_mfa', 'user', u.id);
});
route('get', '/api/audit', 'audit.read', {}, (x) => list(x, 'select * from audit_log', { search: ['action', 'actor_name', 'entity', 'details::text'], filters: { entity: 'entity', entity_id: 'entity_id' }, order: 'at desc' }));

/** Gives a customer or reseller a login. Used by staff only. */
export async function portalLogin(x: Ctx, role: 'customer' | 'reseller', owner: Row, mail: string) {
  const col = role === 'customer' ? 'customer_id' : 'reseller_id';
  let u = await one(`select * from users where lower(email)=$1`, [mail.toLowerCase()]);
  if (u && u[col] !== owner.id) throw new Fail(409, 'email_used', 'This email already belongs to another login');
  u ??= await insert('users', { email: mail.toLowerCase(), name: owner.name, role, [col]: owner.id });
  await x.audit(`${role}.login_link`, role, owner.id); return { link: await makeInvite(u.id) };
}
export { id, email };
