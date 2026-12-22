import { z } from 'zod';
import { insert, nextNumber, one, q, update, type Row } from '../core/db.ts';
import { bad, id, list, missing, optText, permissionsOf, route, text, type Ctx } from '../core/http.ts';
import { notify } from './notify.ts';

const T = `select t.*,p.name product_name,g.name category_name,coalesce(c.name,r.name) from_name,u.name assigned_name from tickets t left join products p on p.id=t.product_id left join ticket_categories g on g.id=t.category_id left join customers c on c.id=t.customer_id left join resellers r on r.id=t.reseller_id left join users u on u.id=t.assigned_to`;
async function attachment(x: Ctx, fileId?: string | null) { if (fileId && !(await one(`select 1 from files where id=$1 and purpose='attachment' and owner_user_id=$2`, [fileId, x.user.id]))) throw bad('Attachment was not found'); return fileId ?? null; }
/** Finds a ticket the user may see. Others get "not found", so ticket ids reveal nothing. */
async function ticket(x: Ctx): Promise<{ t: Row; staff: boolean }> {
  const staff = permissionsOf(x.user).includes('support.read'); const t = await one(`${T} where t.id=$1`, [x.params.id]);
  if (!t || !(staff || (x.user.customer_id && t.customer_id === x.user.customer_id) || (x.user.reseller_id && t.reseller_id === x.user.reseller_id))) throw missing('Ticket'); return { t, staff };
}
route('get', '/api/tickets', 'login', {}, (x) => {
  const staff = permissionsOf(x.user).includes('support.read'); const o = { search: ['t.number', 't.subject'], filters: { status: 't.status', priority: 't.priority', product_id: 't.product_id' }, order: 'created_at desc' };
  return staff ? list(x, T, o) : list(x, T, { ...o, where: '((t.customer_id=$1::uuid) or (t.reseller_id=$2::uuid))', params: [x.user.customer_id, x.user.reseller_id] });
});
route('post', '/api/tickets', 'login', { limit: [30, 3600], body: z.object({ subject: text(), body: text(5000), product_id: id.nullish(), category_id: id.nullish(), priority: z.enum(['low', 'normal', 'high', 'urgent']).default('normal'), customer_id: id.optional(), file_id: id.nullish() }) }, async (x) => {
  const staff = permissionsOf(x.user).includes('support.write'); if (!staff && !x.user.customer_id && !x.user.reseller_id) throw bad('You cannot create tickets');
  const customer_id = staff ? x.body.customer_id : x.user.customer_id; if (staff && !customer_id) throw bad('Choose the customer');
  const { body, file_id, ...b } = x.body; const f = await attachment(x, file_id); const t = await insert('tickets', { ...b, customer_id: customer_id ?? null, reseller_id: x.user.reseller_id ?? null, number: await nextNumber('TK') });
  await insert('ticket_messages', { ticket_id: t.id, author_id: x.user.id, body, file_id: f }); await x.audit('ticket.create', 'ticket', t.id); return t;
});
route('get', '/api/tickets/:id', 'login', {}, async (x) => { const { t, staff } = await ticket(x); return { ...t, messages: await q(`select m.id,m.body,m.internal,m.at,m.file_id,f.name file_name,u.name author,u.role author_role from ticket_messages m left join users u on u.id=m.author_id left join files f on f.id=m.file_id where m.ticket_id=$1 ${staff ? '' : 'and not m.internal'} order by m.at`, [t.id]) }; });
route('post', '/api/tickets/:id/reply', 'login', { limit: [120, 3600], body: z.object({ body: text(5000), internal: z.boolean().default(false), file_id: id.nullish() }) }, async (x) => {
  const { t, staff } = await ticket(x); if (staff && !permissionsOf(x.user).includes('support.write')) throw bad('You cannot reply'); const internal = staff && x.body.internal; if (t.status === 'closed') throw bad('This ticket is closed. Please open a new one.');
  await insert('ticket_messages', { ticket_id: t.id, author_id: x.user.id, body: x.body.body, internal, file_id: await attachment(x, x.body.file_id) });
  if (staff && !internal) { await update('tickets', t.id, { status: 'waiting', first_reply_at: t.first_reply_at ?? new Date() }); await tell(t); } if (!staff) await update('tickets', t.id, { status: t.status === 'open' ? 'open' : 'in_progress' });
});
async function tell(t: Row) { const v = { ticket: t.number, subject: t.subject }; if (t.customer_id) await notify('ticket_updated', { customer_id: t.customer_id }, v); else for (const u of await q('select id from users where reseller_id=$1', [t.reseller_id])) await notify('ticket_updated', { user_id: u.id }, v); }
route('patch', '/api/tickets/:id', 'support.write', { body: z.object({ status: z.enum(['open', 'in_progress', 'waiting', 'resolved', 'closed']).optional(), priority: z.enum(['low', 'normal', 'high', 'urgent']).optional(), assigned_to: id.nullish(), category_id: id.nullish(), resolution: optText(3000) }).partial() }, async (x) => {
  const { t } = await ticket(x); const done = x.body.status && ['resolved', 'closed'].includes(x.body.status); if (x.body.status === 'resolved' && !x.body.resolution && !t.resolution) throw bad('Write how the problem was solved');
  const u = await update('tickets', t.id, { ...x.body, resolution: x.body.resolution || undefined, resolved_at: done ? t.resolved_at ?? new Date() : x.body.status ? null : undefined }); if (x.body.status && x.body.status !== t.status) await tell(t); await x.audit('ticket.update', 'ticket', t.id, x.body); return u;
});
const kb = z.object({ product_id: id.nullish(), kind: z.enum(['faq', 'article', 'troubleshooting']), title: text(), title_ur: optText(), body: text(20000), body_ur: optText(20000) });
route('get', '/api/kb', 'login', {}, (x) => { const w = permissionsOf(x.user).includes('kb.write'); return list(x, 'select k.*,p.name product_name from kb_articles k left join products p on p.id=k.product_id', { where: w ? undefined : `k.status='active'`, search: ['k.title', 'k.body', 'k.title_ur', 'k.body_ur'], filters: { product_id: 'k.product_id', kind: 'k.kind' }, order: 'created_at desc' }); });
route('post', '/api/kb', 'kb.write', { body: kb }, async (x) => { const r = await insert('kb_articles', x.body); await x.audit('kb.create', 'kb', r.id); return r; });
route('patch', '/api/kb/:id', 'kb.write', { body: kb.extend({ status: z.enum(['active', 'archived']) }).partial() }, async (x) => { const r = await update('kb_articles', x.params.id, x.body); if (!r) throw missing('Article'); await x.audit('kb.update', 'kb', r.id); return r; });
route('delete', '/api/kb/:id', 'kb.write', {}, async (x) => { await q('delete from kb_articles where id=$1', [x.params.id]); await x.audit('kb.delete', 'kb', x.params.id); });
/** Product names for customer and reseller screens. Names only, nothing private. */
route('get', '/api/kb-products', 'login', {}, async () => ({ rows: await q(`select id,name,name_ur from products where status='active' order by name`) }));
