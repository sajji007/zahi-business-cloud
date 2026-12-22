import { z } from 'zod';
import { insert, nextNumber, one, q, setting, update, type Row } from '../core/db.ts';
import { bad, Fail, id, list, missing, optText, paisa, percent, route, text, type Ctx } from '../core/http.ts';
import { email, portalLogin, setPassword } from './auth.ts';
import { customerBody } from './customers.ts';
import { LICENSE_LIST } from './licensing.ts';
import { createSale } from './sales.ts';

const body = z.object({ name: text(), business_name: optText(), phone: text(30), email: z.union([email, z.literal('').transform(() => null)]).nullish(), city: optText(100), discount_percent: percent.default(0), commission_percent: percent.default(0), monthly_target_p: paisa.default(0) });
const MONTH = `date_trunc('month',now() at time zone 'Asia/Karachi') at time zone 'Asia/Karachi'`;
const R = `select r.*,(select count(*) from customers c where c.reseller_id=r.id) customers,(select count(*) from licenses l where l.reseller_id=r.id and l.status<>'pending') licenses,
 (select coalesce(sum(p.amount_p-p.refunded_p),0) from payments p join invoices i on i.id=p.invoice_id where i.reseller_id=r.id and p.status='confirmed') sales_p,
 (select coalesce(sum(p.amount_p-p.refunded_p),0) from payments p join invoices i on i.id=p.invoice_id where i.reseller_id=r.id and p.status='confirmed' and p.confirmed_at>=${MONTH}) month_sales_p,
 (select coalesce(sum(amount_p),0) from commissions m where m.reseller_id=r.id and m.status='due') commission_due_p from resellers r`;
route('get', '/api/resellers', 'resellers.read', {}, (x) => list(x, R, { search: ['r.name', 'r.business_name', 'r.phone', 'r.city'], filters: { status: 'r.status' }, order: 'created_at desc' }));
route('post', '/api/resellers', 'resellers.write', { body }, async (x) => { const r = await insert('resellers', { ...x.body, status: 'active' }); await x.audit('reseller.create', 'reseller', r.id, { name: r.name }); return r; });
route('get', '/api/resellers/:id', 'resellers.read', {}, async (x) => {
  const r = await one(`${R} where r.id=$1`, [x.params.id]); if (!r) throw missing('Reseller');
  return { ...r, products: await q('select p.id product_id,p.name,rp.reseller_id is not null allowed,rp.discount_percent,rp.commission_percent from products p left join reseller_products rp on rp.product_id=p.id and rp.reseller_id=$1 where p.status<>\'archived\' order by p.name', [r.id]), commissions: await q('select m.*,p.number payment_number from commissions m join payments p on p.id=m.payment_id where m.reseller_id=$1 order by m.created_at desc limit 200', [r.id]), orders: await q('select o.*,c.name customer_name,p.name product_name from reseller_orders o join customers c on c.id=o.customer_id join products p on p.id=o.product_id where o.reseller_id=$1 order by o.created_at desc limit 200', [r.id]), logins: await q('select id,email,last_login_at from users where reseller_id=$1', [r.id]) };
});
route('patch', '/api/resellers/:id', 'resellers.write', { body: body.partial() }, async (x) => { const r = await update('resellers', x.params.id, x.body); if (!r) throw missing('Reseller'); await x.audit('reseller.update', 'reseller', r.id, x.body); return r; });
route('post', '/api/resellers/:id/status', 'resellers.write', { body: z.object({ status: z.enum(['active', 'suspended', 'archived']) }) }, async (x) => { const r = await update('resellers', x.params.id, x.body); if (!r) throw missing('Reseller'); await x.audit(`reseller.${r.status}`, 'reseller', r.id); return r; });
route('put', '/api/resellers/:id/products', 'resellers.write', { body: z.object({ products: z.array(z.object({ product_id: id, discount_percent: percent.nullish(), commission_percent: percent.nullish() })).max(500) }) }, async (x) => {
  if (!(await one('select 1 from resellers where id=$1', [x.params.id]))) throw missing('Reseller'); await q('delete from reseller_products where reseller_id=$1', [x.params.id]);
  for (const p of x.body.products) await insert('reseller_products', { reseller_id: x.params.id, ...p }); await x.audit('reseller.products', 'reseller', x.params.id, x.body);
});
route('post', '/api/resellers/:id/login', 'resellers.write', { body: z.object({ email }) }, async (x) => { const r = await one('select * from resellers where id=$1', [x.params.id]); if (!r) throw missing('Reseller'); return portalLogin(x, 'reseller', r, x.body.email); });
route('post', '/api/resellers/:id/pay-commission', 'finance.write', { body: z.object({ reference: text() }) }, async (x) => {
  const due = await q(`select * from commissions where reseller_id=$1 and status='due' for update`, [x.params.id]); const total = due.reduce((s, d) => s + d.amount_p, 0); if (total <= 0) throw bad('No commission is due');
  await q(`update commissions set status='paid',paid_at=now(),paid_reference=$2 where id=any($1)`, [due.map((d) => d.id), x.body.reference]); await x.audit('reseller.commission_paid', 'reseller', x.params.id, { total_p: total, reference: x.body.reference }); return { total_p: total };
});
const ORD = `select o.*,r.name reseller_name,c.name customer_name,c.phone customer_phone,p.name product_name,pl.name plan_name,l.license_no,l.key_hint,i.number invoice_number,i.status invoice_status from reseller_orders o join resellers r on r.id=o.reseller_id join customers c on c.id=o.customer_id join products p on p.id=o.product_id join plans pl on pl.id=o.plan_id left join licenses l on l.id=o.license_id left join invoices i on i.id=o.invoice_id`;
route('get', '/api/reseller-orders', 'resellers.read', {}, (x) => list(x, ORD, { search: ['o.number', 'c.name', 'r.name'], filters: { status: 'o.status', reseller_id: 'o.reseller_id' }, order: 'created_at desc' }));
route('post', '/api/reseller-orders/:id/decide', 'resellers.write', { body: z.object({ approve: z.boolean(), start_now: z.boolean().default(false), reason: optText(500) }) }, async (x) => {
  const o = await one(`select * from reseller_orders where id=$1 and status='pending' for update`, [x.params.id]); if (!o) throw missing('Waiting order');
  if (!x.body.approve) { await update('reseller_orders', o.id, { status: 'rejected', reject_reason: x.body.reason, decided_at: new Date() }); await x.audit('reseller_order.rejected', 'reseller_order', o.id); return { ok: true }; }
  const r = await one(`select * from resellers where id=$1 and status='active'`, [o.reseller_id]); if (!r) throw bad('This reseller is not active');
  const plan = await one('select price_p from plans where id=$1', [o.plan_id]); if (plan!.price_p !== o.price_p) throw bad('The plan price changed after this order. Reject it and ask the reseller to order again.');
  const s = await createSale({ action: 'new', customer_id: o.customer_id, plan_id: o.plan_id, discount_p: o.discount_p, reseller_id: o.reseller_id, start_now: x.body.start_now, note: `Reseller order ${o.number}`, actor: x.user });
  await update('reseller_orders', o.id, { status: 'approved', license_id: s.license.id, invoice_id: s.invoice.id, decided_at: new Date() }); await x.audit('reseller_order.approved', 'reseller_order', o.id, { license: s.license.license_no }); return { ...s };
});
// ---- Public application and reseller portal. Every query is tied to x.user.reseller_id. ----
route('post', '/api/auth/register-reseller', 'public', { limit: [5, 3600], body: z.object({ name: text(), business_name: optText(), phone: text(30), city: optText(100), email, password: z.string().max(200) }) }, async (x) => {
  if (!(await setting('portal')).reseller_registration) throw new Fail(403, 'closed', 'Reseller registration is closed. Contact Zahi Tech.');
  const { password, ...b } = x.body; if (await one('select 1 from users where lower(email)=$1', [b.email])) throw new Fail(409, 'email_used', 'This email is already registered');
  const r = await insert('resellers', b); const u = await insert('users', { email: b.email, name: b.name, role: 'reseller', reseller_id: r.id }); await setPassword(u.id, password); await x.audit('reseller.apply', 'reseller', r.id); return { pending: true };
});
const me = (x: Ctx): string => x.user.reseller_id;
async function offers(resellerId: string): Promise<Row[]> {
  return q(`select pl.id plan_id,pl.name plan_name,pl.type,pl.duration_days,pl.price_p,pl.max_devices,p.id product_id,p.name product_name,coalesce(rp.discount_percent,r.discount_percent) discount_percent,coalesce(rp.commission_percent,r.commission_percent) commission_percent,
    round(pl.price_p*coalesce(rp.discount_percent,r.discount_percent)/100)::bigint discount_p from reseller_products rp join resellers r on r.id=rp.reseller_id join products p on p.id=rp.product_id and p.status='active' join plans pl on pl.product_id=p.id and pl.status='active' where rp.reseller_id=$1 order by p.name,pl.price_p`, [resellerId]);
}
route('get', '/api/reseller/summary', 'reseller', {}, async (x) => { const r = (await one(`${R} where r.id=$1`, [me(x)]))!; return { ...r, pending_orders: (await one(`select count(*) n from reseller_orders where reseller_id=$1 and status='pending'`, [me(x)]))!.n }; });
route('get', '/api/reseller/offers', 'reseller', {}, async (x) => ({ rows: await offers(me(x)) }));
route('get', '/api/reseller/customers', 'reseller', {}, (x) => list(x, `select c.id,c.name,c.business_name,c.phone,c.email,c.city,c.address,c.type,c.created_at,(select count(*) from licenses l where l.customer_id=c.id and l.reseller_id=$1) licenses from customers c`, { where: 'c.reseller_id=$1', params: [me(x)], search: ['c.name', 'c.phone', 'c.business_name'], order: 'created_at desc' }));
route('post', '/api/reseller/customers', 'reseller', { body: customerBody }, async (x) => { const c = await insert('customers', { ...x.body, reseller_id: me(x) }); await x.audit('customer.create', 'customer', c.id, { by: 'reseller' }); return c; });
route('patch', '/api/reseller/customers/:id', 'reseller', { body: customerBody.partial() }, async (x) => { if (!(await one('select 1 from customers where id=$1 and reseller_id=$2', [x.params.id, me(x)]))) throw missing('Customer'); await x.audit('customer.update', 'customer', x.params.id, x.body); return update('customers', x.params.id, x.body); });
route('get', '/api/reseller/orders', 'reseller', {}, (x) => list(x, ORD, { where: 'o.reseller_id=$1', params: [me(x)], filters: { status: 'o.status' }, order: 'created_at desc' }));
route('post', '/api/reseller/orders', 'reseller', { body: z.object({ customer_id: id, plan_id: id, note: optText(500) }) }, async (x) => {
  if (!(await one(`select 1 from customers where id=$1 and reseller_id=$2 and status='active'`, [x.body.customer_id, me(x)]))) throw missing('Customer');
  const o = (await offers(me(x))).find((r) => r.plan_id === x.body.plan_id); if (!o) throw new Fail(403, 'not_allowed', 'You are not approved to sell this product');
  const r = await insert('reseller_orders', { number: await nextNumber('RO'), reseller_id: me(x), customer_id: x.body.customer_id, product_id: o.product_id, plan_id: o.plan_id, price_p: o.price_p, discount_p: o.discount_p, note: x.body.note }); await x.audit('reseller_order.create', 'reseller_order', r.id); return r;
});
route('get', '/api/reseller/licenses', 'reseller', {}, (x) => list(x, LICENSE_LIST, { where: 'l.reseller_id=$1', params: [me(x)], search: ['l.license_no', 'c.name'], order: 'created_at desc' }));
route('get', '/api/reseller/commissions', 'reseller', {}, (x) => list(x, 'select m.id,m.amount_p,m.status,m.paid_at,m.paid_reference,m.created_at,p.number payment_number,i.number invoice_number from commissions m join payments p on p.id=m.payment_id join invoices i on i.id=p.invoice_id', { where: 'm.reseller_id=$1', params: [me(x)], filters: { status: 'm.status' }, order: 'created_at desc' }));
route('get', '/api/reseller/payments', 'reseller', {}, (x) => list(x, `select p.id,p.number,p.amount_p,p.method,p.status,p.paid_at,i.number invoice_number,c.name customer_name from payments p join invoices i on i.id=p.invoice_id join customers c on c.id=i.customer_id`, { where: 'i.reseller_id=$1', params: [me(x)], order: 'paid_at desc' }));
