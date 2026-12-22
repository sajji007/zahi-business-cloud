import { z } from 'zod';
import { insert, one, q, update } from '../core/db.ts';
import { id, list, missing, optText, permissionsOf, route, text } from '../core/http.ts';
import { email, portalLogin } from './auth.ts';
import { namedList } from './catalog.ts';
import { LICENSE_LIST } from './licensing.ts';

export const customerBody = z.object({ type: z.enum(['individual', 'business', 'organization']).default('individual'), name: text(), business_name: optText(), phone: text(30), email: z.union([email, z.literal('').transform(() => null)]).nullish(), address: optText(500), city: optText(100) });
const staffBody = customerBody.extend({ group_id: id.nullish() });
const C = `select c.*,g.name group_name,r.name reseller_name,(select count(*) from licenses l where l.customer_id=c.id) licenses,(select coalesce(sum(total_p-paid_p),0) from invoices i where i.customer_id=c.id and i.status in ('unpaid','partial')) outstanding_p from customers c left join customer_groups g on g.id=c.group_id left join resellers r on r.id=c.reseller_id`;
route('get', '/api/customers', 'customers.read', {}, (x) => list(x, C, { search: ['c.name', 'c.business_name', 'c.phone', 'c.email', 'c.city'], filters: { status: 'c.status', type: 'c.type', group_id: 'c.group_id' }, order: 'created_at desc' }));
route('post', '/api/customers', 'customers.write', { body: staffBody }, async (x) => { const c = await insert('customers', x.body); await x.audit('customer.create', 'customer', c.id, { name: c.name }); return c; });
route('get', '/api/customers/:id', 'customers.read', {}, async (x) => {
  const c = await one(`${C} where c.id=$1`, [x.params.id]); if (!c) throw missing('Customer'); const p = permissionsOf(x.user), can = (k: any) => p.includes(k);
  return { ...c, license_list: can('licenses.read') ? await q(`${LICENSE_LIST} where l.customer_id=$1 order by l.created_at desc`, [c.id]) : [],
    devices: can('devices.read') ? await q('select d.*,p.name product_name from devices d join products p on p.id=d.product_id where customer_id=$1 order by created_at desc', [c.id]) : [],
    invoices: can('finance.read') ? await q('select * from invoices where customer_id=$1 order by issued_at desc', [c.id]) : [],
    payments: can('finance.read') ? await q('select p.*,i.number invoice_number from payments p join invoices i on i.id=p.invoice_id where i.customer_id=$1 order by p.created_at desc', [c.id]) : [],
    tickets: can('support.read') ? await q('select id,number,subject,status,created_at from tickets where customer_id=$1 order by created_at desc', [c.id]) : [],
    notes: await q('select n.*,u.name author from customer_notes n left join users u on u.id=n.author_id where n.customer_id=$1 order by created_at desc', [c.id]),
    logins: await q('select id,email,status,last_login_at from users where customer_id=$1', [c.id]) };
});
route('patch', '/api/customers/:id', 'customers.write', { body: staffBody.partial() }, async (x) => { const c = await update('customers', x.params.id, x.body); if (!c) throw missing('Customer'); await x.audit('customer.update', 'customer', c.id, x.body); return c; });
route('post', '/api/customers/:id/status', 'customers.write', { body: z.object({ status: z.enum(['active', 'suspended', 'archived']) }) }, async (x) => { const c = await update('customers', x.params.id, x.body); if (!c) throw missing('Customer'); await x.audit(`customer.${c.status}`, 'customer', c.id); return c; });
route('post', '/api/customers/:id/notes', 'customers.write', { body: z.object({ body: text(3000) }) }, async (x) => { if (!(await one('select 1 from customers where id=$1', [x.params.id]))) throw missing('Customer'); return insert('customer_notes', { customer_id: x.params.id, author_id: x.user.id, body: x.body.body }); });
route('post', '/api/customers/:id/login', 'customers.write', { body: z.object({ email }) }, async (x) => { const c = await one('select * from customers where id=$1', [x.params.id]); if (!c) throw missing('Customer'); return portalLogin(x, 'customer', c, x.body.email); });
void namedList;
