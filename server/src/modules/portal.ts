// Customer portal. Every query is tied to x.user.customer_id, which comes from the session and never from the request.
import { z } from 'zod';
import { insert, one, q, setting, update, type Row } from '../core/db.ts';
import * as cx from '../core/crypto.ts';
import { bad, Fail, id, missing, optText, route, text, type Ctx } from '../core/http.ts';
import { sendFile } from './files.ts';
import { answerOfflineRequest, licenseEvent, licenseState, loadLicense, resetDevices, LICENSE_LIST } from './licensing.ts';
import { addPayment, cancelSubscription, createSale, INVOICE_SELF, paymentBody } from './sales.ts';

const me = (x: Ctx): string => x.user.customer_id;
async function mine(x: Ctx, licenseId: string) { const l = await loadLicense(licenseId, true); if (l.customer_id !== me(x)) throw missing('License'); return l; }
async function downloads(l: Row) { return q(`select r.id,r.platform,r.version,r.notes,r.notes_ur,r.published_at,r.distribution,p.play_store_url,f.size from releases r join products p on p.id=r.product_id join files f on f.id=r.file_id where r.product_id=$1 and r.status='published' and r.channel='stable' and r.rollout_percent=100 and (not r.restricted or exists(select 1 from release_customers c where c.release_id=r.id and c.customer_id=$2)) and r.version_code=(select max(version_code) from releases z where z.product_id=r.product_id and z.platform=r.platform and z.status='published' and z.channel='stable' and z.rollout_percent=100 and (not z.restricted or exists(select 1 from release_customers c where c.release_id=z.id and c.customer_id=$2))) order by r.platform`, [l.product_id, l.customer_id]); }
route('get', '/api/portal/home', 'customer', {}, async (x) => {
  const ls = await q(`${LICENSE_LIST} where l.customer_id=$1 order by l.created_at desc`, [me(x)]); const allow = (await setting('portal')).customer_downloads;
  for (const l of ls) {
    delete l.reseller_id; delete l.reseller_name; l.devices = await q('select id,device_code,device_name,os,status,activated_at,last_seen_at,app_version from devices where license_id=$1 order by created_at', [l.id]); l.subscription = await one('select id,status,period_end from subscriptions where license_id=$1', [l.id]);
    l.downloads = allow && ['active', 'grace'].includes(l.state) ? await downloads(l) : []; l.support = (await one('select support,docs_url,max_self_resets from products where id=$1', [l.product_id]));
    l.plans = l.type === 'lifetime' ? [] : await q(`select id,name,type,price_p,duration_days,max_devices from plans where product_id=$1 and status='active' and type<>'trial' order by price_p`, [l.product_id]);
  }
  return { customer: await one('select name,business_name,phone,email,address,city,type from customers where id=$1', [me(x)]), licenses: ls, requests: await q('select r.id,r.kind,r.status,r.created_at,l.license_no from requests r join licenses l on l.id=r.license_id where r.customer_id=$1 order by r.created_at desc limit 20', [me(x)]) };
});
route('get', '/api/portal/invoices', 'customer', {}, async (x) => ({ rows: await q(INVOICE_SELF, [me(x)]), payments: await q('select p.id,p.number,p.invoice_id,p.amount_p,p.method,p.reference,p.status,p.paid_at,p.refunded_p,p.reject_reason,i.number invoice_number from payments p join invoices i on i.id=p.invoice_id where i.customer_id=$1 order by p.created_at desc', [me(x)]) }));
route('patch', '/api/portal/profile', 'customer', { body: z.object({ name: text(), business_name: optText(), phone: text(30), address: optText(500), city: optText(100) }).partial() }, async (x) => { await x.audit('customer.self_update', 'customer', me(x), x.body); await update('customers', me(x), x.body); });
route('post', '/api/portal/renew', 'customer', { limit: [20, 3600], body: z.object({ license_id: id, plan_id: id }) }, async (x) => {
  const l = await mine(x, x.body.license_id); const r = await createSale({ action: l.plan_id === x.body.plan_id ? 'renew' : 'change', customer_id: me(x), plan_id: x.body.plan_id, license_id: l.id, actor: x.user }); await x.audit('portal.renew', 'license', l.id, { invoice: r.invoice.number }); return { invoice: r.invoice.number };
});
route('post', '/api/portal/subscriptions/:id/cancel', 'customer', {}, async (x) => { if (!(await one('select 1 from subscriptions where id=$1 and customer_id=$2', [x.params.id, me(x)]))) throw missing('Subscription'); await cancelSubscription(x.params.id, x.user.name); await x.audit('subscription.cancel', 'subscription', x.params.id); });
route('post', '/api/portal/payments', 'customer', { limit: [20, 3600], body: paymentBody }, async (x) => {
  if (!(await one('select 1 from invoices where id=$1 and customer_id=$2', [x.body.invoice_id, me(x)]))) throw missing('Invoice'); if (x.body.proof_file_id && !(await one(`select 1 from files where id=$1 and owner_user_id=$2 and purpose='proof'`, [x.body.proof_file_id, x.user.id]))) throw bad('File was not found');
  if (await one(`select 1 from payments where invoice_id=$1 and status='pending'`, [x.body.invoice_id])) throw bad('A payment for this invoice is already being checked');
  const p = await addPayment(x.body, x.user, false); await x.audit('payment.submitted', 'payment', p.id); return { status: p.status };
});
route('post', '/api/portal/device-reset', 'customer', { limit: [20, 3600], body: z.object({ license_id: id, device_id: id, details: optText(1000) }) }, async (x) => {
  const l = await mine(x, x.body.license_id); if (!(await one(`select 1 from devices where id=$1 and license_id=$2 and status in ('active','pending')`, [x.body.device_id, l.id]))) throw missing('Device'); const p = (await one('select max_self_resets from products where id=$1', [l.product_id]))!;
  if (l.self_resets < p.max_self_resets) { await resetDevices(l.id, x.body.device_id, x.user.name, 'Self reset'); await q('update licenses set self_resets=self_resets+1 where id=$1', [l.id]); return { done: true }; }
  await request(x, l, 'device_reset', x.body.device_id); return { done: false };
});
route('post', '/api/portal/transfer', 'customer', { limit: [10, 3600], body: z.object({ license_id: id, details: text(1000) }) }, async (x) => { await request(x, await mine(x, x.body.license_id), 'license_transfer', null); });
async function request(x: Ctx, l: Row, kind: string, device_id: string | null) { if (await one(`select 1 from requests where license_id=$1 and kind=$2 and status='pending'`, [l.id, kind])) throw bad('This request is already waiting'); const r = await insert('requests', { customer_id: me(x), license_id: l.id, device_id, kind, details: x.body.details }); await licenseEvent(l.id, `${kind}_requested`, x.user.name); await x.audit(`request.${kind}`, 'request', r.id); }
route('post', '/api/portal/offline-activation', 'customer', { limit: [20, 3600], body: z.object({ request: z.string().max(10000) }) }, async (x) => { const r = await answerOfflineRequest(x.body.request, x.user.name, me(x)); return { status: r.device.status, token: r.cert?.token ?? null }; });
route('get', '/api/portal/license-text/:id', 'customer', {}, async (x) => { const d = await one(`select c.token from license_certs c join devices d on d.id=c.device_id join licenses l on l.id=c.license_id where d.id=$1 and l.customer_id=$2 and d.status='active' order by c.issued_at desc limit 1`, [x.params.id, me(x)]); if (!d) throw missing('License text'); return d; });
route('get', '/api/portal/download/:id', 'customer', { limit: [60, 3600] }, async (x) => {
  if (!(await setting('portal')).customer_downloads) throw new Fail(403, 'closed', 'Downloads are off'); const r = await one('select * from releases where id=$1', [x.params.id]); if (!r) throw missing('Download');
  for (const l of await q('select * from licenses where customer_id=$1 and product_id=$2', [me(x), r.product_id])) if (['active', 'grace'].includes(licenseState(l)) && (await downloads(l)).some((d) => d.id === r.id && d.distribution === 'direct')) return sendFile(x, (await one('select * from files where id=$1', [r.file_id]))!); throw missing('Download');
});
void cx;
