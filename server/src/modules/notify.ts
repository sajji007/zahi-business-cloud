import nodemailer, { type Transporter } from 'nodemailer';
import { config } from '../core/config.ts';
import { one, q, type Row } from '../core/db.ts';
import { id, list, missing, route, text } from '../core/http.ts';
import { z } from 'zod';

const fill = (t: string, v: Row) => t.replace(/\{\{(\w+)\}\}/g, (_, k) => String(v[k] ?? ''));
/** Queues one notification per channel. The same dedupe key is never queued twice. */
export async function notify(event: string, to: { customer_id?: string | null; user_id?: string }, vars: Row, dedupe?: string) {
  const t = await one('select * from notification_templates where event=$1', [event]);
  if (!t?.enabled) return;
  const cust = to.customer_id ? await one('select * from customers where id=$1', [to.customer_id]) : undefined;
  const users = to.user_id ? await q('select id,email,name from users where id=$1', [to.user_id]) : await q(`select id,email,name from users where customer_id=$1 and status='active'`, [to.customer_id]);
  const v = { customer: cust?.name ?? users[0]?.name, ...vars };
  const subject = fill(t.subject, v).replace(/[\r\n]+/g, ' '), body = fill(t.body, v);
  const put = (user_id: string | null, channel: string, recipient: string | null, status: string) =>
    q(`insert into notifications(user_id,customer_id,event,channel,recipient,subject,body,status,dedupe) values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict(dedupe) do nothing`,
      [user_id, to.customer_id ?? null, event, channel, recipient, subject, body, status, dedupe ? `${dedupe}|${channel}|${user_id ?? recipient}` : null]);
  if (t.in_app) for (const u of users) await put(u.id, 'in_app', null, 'unread');
  const mails = new Set([cust?.email, ...users.map((u) => u.email)].filter(Boolean).map((e: string) => e.toLowerCase()));
  if (t.email) for (const m of mails) await put(null, 'email', m, config.smtpUrl ? 'queued' : 'not_configured');
}
let transport: Transporter | null = null;
export const resetMail = () => { transport = null; };
/** For password links only. Not saved in the messages list, because staff can read that list. */
export async function sendPrivateMail(to: string, subject: string, body: string) { transport ??= nodemailer.createTransport(config.smtpUrl); await transport.sendMail({ from: config.mailFrom, to, subject, text: body }); }
/** Sends queued email. A message is marked sent only after the mail server accepts it. */
export async function deliverEmails(limit = 20) {
  if (!config.smtpUrl) return 0;
  transport ??= nodemailer.createTransport(config.smtpUrl);
  let sent = 0;
  for (const n of await q(`select * from notifications where channel='email' and status='queued' and attempts<5 order by created_at limit $1`, [limit])) {
    try {
      await transport.sendMail({ from: config.mailFrom, to: n.recipient, subject: n.subject, text: n.body });
      await q(`update notifications set status='sent',sent_at=now(),attempts=attempts+1,error=null where id=$1`, [n.id]); sent++;
    } catch (e) { await q(`update notifications set attempts=attempts+1,error=$2,status=case when attempts+1>=5 then 'failed' else 'queued' end where id=$1`, [n.id, String((e as Error).message).slice(0, 300)]); }
  }
  return sent;
}
route('get', '/api/me/notifications', 'login', {}, (x) => list(x, `select id,event,subject,body,status,created_at from notifications`, { where: `user_id=$1 and channel='in_app'`, params: [x.user.id], order: 'created_at desc' }));
route('post', '/api/me/notifications/read', 'login', {}, async (x) => { await q(`update notifications set status='read' where user_id=$1 and channel='in_app' and status='unread'`, [x.user.id]); });
route('get', '/api/notifications', 'notifications.write', {}, (x) => list(x, `select n.id,n.event,n.channel,n.recipient,n.subject,n.status,n.error,n.created_at,n.sent_at,c.name customer_name from notifications n left join customers c on c.id=n.customer_id`, { search: ['n.subject', 'n.recipient', 'c.name'], filters: { status: 'n.status' }, order: 'created_at desc' }));
route('post', '/api/notifications/:id/retry', 'notifications.write', {}, async (x) => { const r = await one(`update notifications set status='queued',attempts=0 where id=$1 and channel='email' and status in ('failed','not_configured') returning id`, [x.params.id]); if (!r) throw missing('Notification'); });
route('get', '/api/notification-templates', 'notifications.write', {}, async () => ({ rows: await q('select * from notification_templates order by event') }));
route('put', '/api/notification-templates/:event', 'notifications.write', { body: z.object({ subject: text(200), body: text(3000), email: z.boolean(), in_app: z.boolean(), enabled: z.boolean() }) }, async (x) => {
  const b = x.body;
  const r = await one('update notification_templates set subject=$2,body=$3,email=$4,in_app=$5,enabled=$6 where event=$1 returning *', [x.params.event, b.subject, b.body, b.email, b.in_app, b.enabled]);
  if (!r) throw missing('Template');
  await x.audit('template.update', 'template', r.event); return r;
});
export { id };
