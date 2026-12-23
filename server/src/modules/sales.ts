import { z } from 'zod';
import { insert, nextNumber, one, q, setting, tx, update, type Row } from '../core/db.ts';
import { bad, id, list, missing, optText, paisa, permissionsOf, route, text } from '../core/http.ts';
import { DAY, licenseEvent, loadLicense, newLicenseKey, periodEnd } from './licensing.ts';
import { notify } from './notify.ts';

export const rs = (p: number) => (p / 100).toLocaleString('en-PK', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 });
const dateStr = (d: Date | null) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : 'lifetime');
export type Sale = { action: 'new' | 'renew' | 'change'; customer_id: string; plan_id: string; license_id?: string; discount_p?: number; reseller_id?: string | null; start_now?: boolean; credit_unused?: boolean; note?: string | null; actor: Row };

/** Money left in the running period: what was really received without tax, for the days not used yet. */
export async function unusedCredit(licenseId: string, now = new Date()): Promise<{ credit_p: number; days: number }> {
  const none = { credit_p: 0, days: 0 }; const l = await loadLicense(licenseId); const s = await one(`select * from subscriptions where license_id=$1 and status<>'ended'`, [l.id]); if (!s || l.status !== 'active' || !l.expires_at || l.expires_at <= now) return none;
  // Every paid period since the last plan change counts, so a customer who renewed early loses nothing.
  const periods = await q(`select e.period_start,e.period_end,i.paid_p,i.refunded_p,i.total_p,i.tax_p from subscription_events e join invoices i on i.id=e.invoice_id where e.subscription_id=$1 and i.status<>'void' and i.total_p>0 and e.period_end>$2
    and e.id>=(select max(id) from subscription_events where subscription_id=$1 and event in ('started','plan_changed','renewed') and (event<>'renewed' or not exists(select 1 from subscription_events z where z.subscription_id=$1 and z.event in ('started','plan_changed'))))`, [s.id, now]);
  let credit = 0; for (const e of periods) { const full = e.period_end - e.period_start, left = Math.min(e.period_end - now.getTime(), full); credit += (((e.paid_p - e.refunded_p) * (e.total_p - e.tax_p)) / e.total_p) * (left / full); }
  return { credit_p: Math.floor(credit), days: Math.floor((l.expires_at - now.getTime()) / DAY) };
}
route('get', '/api/licenses/:id/credit', 'licenses.write', {}, (x) => unusedCredit(x.params.id));

/** Creates the invoice (and the license for a new sale). The plan's effect is applied once: when paid, or now if allowed. */
export async function createSale(s: Sale): Promise<{ invoice: Row; license: Row; key?: string }> {
  const plan = await one('select * from plans where id=$1', [s.plan_id]); if (!plan || plan.status !== 'active') throw missing('Active plan');
  const p = (await one('select * from products where id=$1', [plan.product_id]))!; if (p.status !== 'active') throw bad('This product is not active');
  const c = await one('select * from customers where id=$1', [s.customer_id]); if (!c || c.status !== 'active') throw missing('Active customer');
  const billing = await setting('billing');
  const sub = plan.price_p; let disc = s.discount_p ?? 0;
  if (s.credit_unused && s.action === 'change') { await loadLicense(s.license_id!, true); const c = Math.min((await unusedCredit(s.license_id!)).credit_p, Math.max(0, sub - disc)); if (c) { disc += c; s = { ...s, note: [s.note, `Credit for unused days: Rs ${rs(c)}`].filter(Boolean).join('. ') }; } }
  if (disc > sub) throw bad('Discount is more than the price');
  const tax = Math.round(((sub - disc) * billing.tax_percent) / 100), total = sub - disc + tax;
  let license: Row, key: string | undefined;
  if (s.action === 'new') {
    const k = await newLicenseKey(); key = k.key;
    license = await insert('licenses', { license_no: await nextNumber('ZL'), key_hash: k.key_hash, key_hint: k.key_hint, product_id: p.id, plan_id: plan.id, customer_id: c.id, reseller_id: s.reseller_id ?? null, type: plan.type, grace_days: plan.grace_days ?? p.grace_days, max_devices: plan.max_devices, features: plan.features, tier: plan.tier, offline: plan.offline, note: s.note, created_by: s.actor.id ?? null });
    await licenseEvent(license.id, 'created', s.actor.name, { plan: plan.name });
  } else {
    license = await loadLicense(s.license_id!, true);
    if (license.product_id !== p.id) throw bad('This plan belongs to another product'); if (license.customer_id !== c.id) throw bad('This license belongs to another customer');
    if (license.status === 'revoked') throw bad('This license is revoked'); if (s.action === 'renew' && license.type === 'lifetime') throw bad('A lifetime license does not need renewal');
    if (plan.type === 'trial') throw bad('A trial plan cannot be used for renewal');
    const open = await one(`select i.number from invoices i join invoice_items t on t.invoice_id=i.id where t.license_id=$1 and t.applied_at is null and i.status in ('unpaid','partial')`, [license.id]);
    if (open) throw bad(`Invoice ${open.number} for this license is still open`, 'open_invoice');
  }
  const invoice = await insert('invoices', { number: await nextNumber('INV'), customer_id: c.id, reseller_id: s.reseller_id ?? license.reseller_id ?? null, subtotal_p: sub, discount_p: disc, tax_p: tax, total_p: total, status: total === 0 ? 'paid' : 'unpaid', due_at: new Date(Date.now() + billing.due_days * DAY), note: s.note });
  await insert('invoice_items', { invoice_id: invoice.id, action: s.action, product_id: p.id, plan_id: plan.id, license_id: license.id, description: `${p.name} - ${plan.name}${s.action === 'new' ? '' : s.action === 'renew' ? ' (renewal)' : ' (plan change)'}`, amount_p: sub });
  if (total === 0 || s.start_now || p.start_rule === 'immediately') await applyInvoice(invoice.id, s.actor.name);
  await notify('purchase', { customer_id: c.id }, { product: p.name, plan: plan.name, invoice: invoice.number, total: rs(total) }, `inv|${invoice.id}`);
  return { invoice, license: await loadLicense(license.id), key };
}

/** Applies each item once. applied_at is the guard, so paying after "start now" never extends twice. */
export async function applyInvoice(invoiceId: string, actor: string) {
  for (const it of await q('select * from invoice_items where invoice_id=$1 and applied_at is null for update', [invoiceId])) {
    const l = await loadLicense(it.license_id, true); const plan = (await one('select * from plans where id=$1', [it.plan_id]))!; const p = (await one('select * from products where id=$1', [it.product_id]))!;
    if (l.status === 'revoked') throw bad('This license is revoked. Void the invoice instead.');
    const now = new Date();
    // Renewal continues from the present end date, so paying early never loses days.
    const from = it.action === 'renew' && l.expires_at && l.expires_at > now ? l.expires_at : now;
    const end = periodEnd(plan, from);
    const same = { plan_id: plan.id, type: plan.type, max_devices: plan.max_devices, features: plan.features, tier: plan.tier, offline: plan.offline, grace_days: plan.grace_days ?? p.grace_days };
    await update('licenses', l.id, { ...same, status: l.status === 'pending' ? 'active' : undefined, starts_at: l.starts_at ?? now, expires_at: end });
    await update('invoice_items', it.id, { applied_at: now });
    const ev = it.action === 'new' ? 'activated' : it.action === 'renew' ? 'renewed' : 'plan_changed';
    await licenseEvent(l.id, ev, actor, { plan: plan.name, from, until: end });
    if (end && plan.type !== 'trial') {
      const s = (await one(`insert into subscriptions(license_id,customer_id,product_id,plan_id,period_start,period_end) values($1,$2,$3,$4,$5,$6)
        on conflict(license_id) do update set plan_id=$4,period_start=$5,period_end=$6,status='active',cancelled_at=null returning *`, [l.id, l.customer_id, p.id, plan.id, from, end]))!;
      await insert('subscription_events', { subscription_id: s.id, event: it.action === 'new' ? 'started' : ev, plan_id: plan.id, period_start: from, period_end: end, invoice_id: invoiceId });
    } else await q(`update subscriptions set status='ended' where license_id=$1`, [l.id]);
    if (it.action === 'renew') await notify('subscription_renewed', { customer_id: l.customer_id }, { product: p.name, license: l.license_no, date: dateStr(end) }, `renew|${it.id}`);
  }
}
export async function confirmPayment(paymentId: string, actor: Row) {
  const pay = await one(`select * from payments where id=$1 for update`, [paymentId]); if (!pay || pay.status !== 'pending') throw bad('This payment is already decided');
  const inv = (await one('select * from invoices where id=$1 for update', [pay.invoice_id]))!;
  if (inv.status === 'void') throw bad('This invoice is void'); if (pay.amount_p > inv.total_p - inv.paid_p) throw bad(`Amount is more than the outstanding Rs ${rs(inv.total_p - inv.paid_p)}`, 'over_payment');
  await update('payments', pay.id, { status: 'confirmed', confirmed_by: actor.id, confirmed_at: new Date() });
  const paid = inv.paid_p + pay.amount_p; await update('invoices', inv.id, { paid_p: paid, status: paid === inv.total_p ? 'paid' : 'partial' });
  if (paid === inv.total_p) await applyInvoice(inv.id, actor.name);
  if (inv.reseller_id) {
    const it = (await one('select * from invoice_items where invoice_id=$1', [inv.id]))!;
    const r = await one('select coalesce(rp.commission_percent,r.commission_percent) pct from resellers r left join reseller_products rp on rp.reseller_id=r.id and rp.product_id=$2 where r.id=$1', [inv.reseller_id, it.product_id]);
    // Commission is on the money received without tax.
    const amount = Math.round((pay.amount_p * (inv.total_p - inv.tax_p)) / inv.total_p * r!.pct / 100);
    if (amount > 0) await insert('commissions', { reseller_id: inv.reseller_id, payment_id: pay.id, amount_p: amount });
  }
  const c = (await one('select * from customers where id=$1', [inv.customer_id]))!;
  await notify('payment_confirmed', { customer_id: c.id }, { amount: rs(pay.amount_p), invoice: inv.number, receipt: pay.number }, `pay|${pay.id}`);
}
/** Staff record money they have checked. A customer's own entry stays pending until staff confirm it. */
export async function addPayment(b: Row, user: Row, confirmed: boolean): Promise<Row> {
  const inv = await one('select * from invoices where id=$1 for update', [b.invoice_id]); if (!inv) throw missing('Invoice');
  if (inv.status === 'void' || inv.status === 'paid') throw bad(`This invoice is ${inv.status}`); if (b.amount_p <= 0) throw bad('Enter the amount');
  if (!(await setting('billing')).methods.includes(b.method)) throw bad('This payment method is not allowed'); if (b.amount_p > inv.total_p - inv.paid_p) throw bad(`Amount is more than the outstanding Rs ${rs(inv.total_p - inv.paid_p)}`, 'over_payment');
  const pay = await insert('payments', { number: await nextNumber('RCP'), invoice_id: inv.id, amount_p: b.amount_p, method: b.method, reference: b.reference, paid_at: b.paid_at ?? new Date(), proof_file_id: b.proof_file_id, status: 'pending', submitted_by: user.id });
  if (confirmed) await confirmPayment(pay.id, user);
  return (await one('select * from payments where id=$1', [pay.id]))!;
}
const saleBody = z.object({ action: z.enum(['new', 'renew', 'change']), customer_id: id, plan_id: id, license_id: id.optional(), discount_p: paisa.default(0), start_now: z.boolean().default(false), credit_unused: z.boolean().default(false), note: optText(500), payment: z.object({ amount_p: paisa.min(1), method: text(50), reference: optText() }).nullish() });
route('post', '/api/sales', 'licenses.write', { body: saleBody }, async (x) => {
  const { payment, ...b } = x.body; if (b.action !== 'new' && !b.license_id) throw bad('Choose the license');
  if (payment && !permissionsOf(x.user).includes('finance.write')) throw bad('You cannot record payments. Ask the finance manager.', 'forbidden');
  const r = await createSale({ ...b, actor: x.user });
  if (payment) await addPayment({ ...payment, invoice_id: r.invoice.id }, x.user, true);
  await x.audit(`sale.${b.action}`, 'license', r.license.id, { invoice: r.invoice.number, total_p: r.invoice.total_p, discount_p: b.discount_p });
  return { ...r, license: await loadLicense(r.license.id), invoice: await one('select * from invoices where id=$1', [r.invoice.id]) };
});
const INV = `select i.*,c.name customer_name,c.phone customer_phone,r.name reseller_name,(select string_agg(description,', ') from invoice_items where invoice_id=i.id) items,i.total_p-i.paid_p outstanding_p from invoices i join customers c on c.id=i.customer_id left join resellers r on r.id=i.reseller_id`;
route('get', '/api/invoices', 'finance.read', {}, (x) => list(x, INV, { search: ['i.number', 'c.name', 'c.phone'], filters: { status: 'i.status', customer_id: 'i.customer_id' }, order: 'issued_at desc' }));
export async function invoiceFull(invoiceId: string) {
  const i = await one(`${INV} where i.id=$1`, [invoiceId]); if (!i) throw missing('Invoice');
  return { ...i, lines: await q('select t.*,l.license_no from invoice_items t join licenses l on l.id=t.license_id where t.invoice_id=$1', [i.id]), payments: await q('select * from payments where invoice_id=$1 order by created_at', [i.id]), refunds: await q('select r.*,p.number payment_number from refunds r join payments p on p.id=r.payment_id where p.invoice_id=$1 order by r.created_at', [i.id]) } as Row;
}
route('get', '/api/invoices/:id', 'finance.read', {}, (x) => invoiceFull(x.params.id));
route('post', '/api/invoices/:id/void', 'finance.write', { body: z.object({ reason: text(500) }) }, async (x) => {
  const i = await one('select * from invoices where id=$1 for update', [x.params.id]); if (!i) throw missing('Invoice');
  if (i.status === 'void') throw bad('Already void'); if (i.paid_p > i.refunded_p) throw bad('Refund the payment before voiding this invoice');
  if (await one('select 1 from invoice_items where invoice_id=$1 and applied_at is not null', [i.id]) && i.total_p > 0 && i.paid_p === 0) await q(`update licenses set status='suspended' where status='active' and id in (select license_id from invoice_items where invoice_id=$1 and action='new')`, [i.id]);
  await update('invoices', i.id, { status: 'void', voided_at: new Date(), note: x.body.reason });
  await q(`update payments set status='rejected',reject_reason='Invoice void' where invoice_id=$1 and status='pending'`, [i.id]);
  await q(`update licenses set status='revoked' where status='pending' and id in (select license_id from invoice_items where invoice_id=$1 and action='new')`, [i.id]);
  await x.audit('invoice.void', 'invoice', i.id, { number: i.number, reason: x.body.reason });
});
route('get', '/api/payments', 'finance.read', {}, (x) => list(x, `select p.*,i.number invoice_number,c.name customer_name from payments p join invoices i on i.id=p.invoice_id join customers c on c.id=i.customer_id`, { search: ['p.number', 'p.reference', 'i.number', 'c.name'], filters: { status: 'p.status', method: 'p.method' }, order: 'created_at desc' }));
export const paymentBody = z.object({ invoice_id: id, amount_p: paisa.min(1), method: text(50), reference: optText(), paid_at: z.coerce.date().max(new Date(Date.now() + 100 * 365 * DAY)).optional(), proof_file_id: id.nullish() });
route('post', '/api/payments', 'finance.write', { body: paymentBody }, async (x) => { const p = await addPayment(x.body, x.user, true); await x.audit('payment.record', 'invoice', p.invoice_id, { number: p.number, amount_p: p.amount_p }); return p; });
route('post', '/api/payments/:id/decide', 'finance.write', { body: z.object({ approve: z.boolean(), reason: optText(500) }) }, async (x) => {
  if (x.body.approve) await confirmPayment(x.params.id, x.user);
  else { const r = await one(`update payments set status='rejected',reject_reason=$2 where id=$1 and status='pending' returning id`, [x.params.id, x.body.reason]); if (!r) throw bad('This payment is already decided'); }
  await x.audit(`payment.${x.body.approve ? 'confirmed' : 'rejected'}`, 'payment', x.params.id, { reason: x.body.reason });
});
route('post', '/api/payments/:id/refund', 'finance.write', { body: z.object({ amount_p: paisa.min(1), reason: text(500), method: optText(50) }) }, async (x) => {
  const p = await one('select * from payments where id=$1 for update', [x.params.id]); if (!p || p.status !== 'confirmed') throw missing('Confirmed payment');
  if (x.body.amount_p > p.amount_p - p.refunded_p) throw bad(`Only Rs ${rs(p.amount_p - p.refunded_p)} can be refunded`);
  const r = await insert('refunds', { ...x.body, payment_id: p.id, created_by: x.user.id });
  await update('payments', p.id, { refunded_p: p.refunded_p + r.amount_p }); await q('update invoices set refunded_p=refunded_p+$2 where id=$1', [p.invoice_id, r.amount_p]);
  const com = await one('select * from commissions where payment_id=$1 and refund_id is null', [p.id]);
  if (com) await insert('commissions', { reseller_id: com.reseller_id, payment_id: p.id, refund_id: r.id, amount_p: -Math.round((com.amount_p * r.amount_p) / p.amount_p) });
  await x.audit('payment.refund', 'payment', p.id, x.body); return r;
});
// ---- Subscriptions ----
route('get', '/api/subscriptions', 'licenses.read', {}, (x) => list(x, `select s.*,l.license_no,l.expires_at,l.grace_days,p.name product_name,c.name customer_name,c.phone customer_phone,pl.name plan_name,pl.price_p,case when s.status<>'active' then s.status when s.period_end>now() then 'active' when s.period_end+make_interval(days=>l.grace_days)>now() then 'grace' else 'expired' end state from subscriptions s join licenses l on l.id=s.license_id join products p on p.id=s.product_id join customers c on c.id=s.customer_id join plans pl on pl.id=s.plan_id`, { search: ['c.name', 'l.license_no', 'p.name'], filters: { product_id: 's.product_id', status: 's.status' }, order: 'period_end' }));
route('get', '/api/subscriptions/:id/events', 'licenses.read', {}, async (x) => ({ rows: await q('select e.*,pl.name plan_name from subscription_events e left join plans pl on pl.id=e.plan_id where subscription_id=$1 order by id desc', [x.params.id]) }));
/** Cancelling stops reminders and renewal. The paid period still runs to its end. */
export async function cancelSubscription(subId: string, actor: string) {
  const s = await one(`update subscriptions set status='cancelled',cancelled_at=now() where id=$1 and status='active' returning *`, [subId]); if (!s) throw bad('Only an active subscription can be cancelled');
  await insert('subscription_events', { subscription_id: s.id, event: 'cancelled', plan_id: s.plan_id }); await licenseEvent(s.license_id, 'subscription_cancelled', actor); return s;
}
route('post', '/api/subscriptions/:id/cancel', 'licenses.write', {}, async (x) => { await cancelSubscription(x.params.id, x.user.name); await x.audit('subscription.cancel', 'subscription', x.params.id); });

// ---- Printable invoice and receipt. The browser's "Save as PDF" keeps Urdu names correct. ----
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export async function invoiceHtml(i: Row, receipt?: Row) {
  const co = await setting('company'), br = await setting('branding'); const row = (a: string, b: string, cls = '') => `<tr class="${cls}"><td>${a}</td><td>Rs ${b}</td></tr>`;
  const title = receipt ? 'Payment receipt' : 'Invoice';
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(receipt?.number ?? i.number)}</title><style>
  body{font:14px/1.5 system-ui,"Noto Nastaliq Urdu",sans-serif;color:#10254C;max-width:760px;margin:32px auto;padding:0 24px}header{display:flex;justify-content:space-between;border-bottom:3px solid ${/^#[0-9a-f]{6}$/i.test(br.primary) ? br.primary : '#1649A5'};padding-bottom:16px}h1{font-size:26px;margin:0}h2{font-size:20px;margin:0;text-align:right}
  p{margin:2px 0}table{width:100%;border-collapse:collapse;margin-top:20px}td,th{padding:9px 6px;border-bottom:1px solid #d9dfe9;text-align:left}td:last-child,th:last-child{text-align:right}.sum{width:320px;margin-left:auto}.big td{font-weight:700;font-size:17px}.meta{display:flex;justify-content:space-between;margin-top:20px}.stamp{font-weight:700;text-transform:uppercase}footer{margin-top:36px;color:#56657f}@media print{body{margin:0}}</style></head><body>
  <header><div><h1>${esc(co.name)}</h1><p>${esc(co.address)}</p><p>${esc(co.phone)}</p></div><div><h2>${title}</h2><p>${esc(receipt?.number ?? i.number)}</p><p>${dateStr(receipt?.paid_at ?? i.issued_at)}</p></div></header>
  <div class="meta"><div><b>${esc(i.customer_name)}</b><p>${esc(i.customer_phone)}</p></div><div class="stamp">${esc(receipt ? receipt.status : i.status)}</div></div>
  <table><tr><th>Description</th><th>License</th><th>Amount</th></tr>${i.lines.map((l: Row) => `<tr><td>${esc(l.description)}</td><td>${esc(l.license_no)}</td><td>Rs ${rs(l.amount_p)}</td></tr>`).join('')}</table>
  <table class="sum">${receipt ? row(`Received (${esc(receipt.method)})`, rs(receipt.amount_p), 'big') + (receipt.reference ? `<tr><td>Reference</td><td>${esc(receipt.reference)}</td></tr>` : '') + row(`Invoice ${esc(i.number)} total`, rs(i.total_p)) : row('Subtotal', rs(i.subtotal_p)) + (i.discount_p ? row('Discount', '-' + rs(i.discount_p)) : '') + (i.tax_p ? row('Tax', rs(i.tax_p)) : '') + row('Total', rs(i.total_p), 'big') + row('Paid', rs(i.paid_p))}${i.refunded_p ? row('Refunded', rs(i.refunded_p)) : ''}${row('Outstanding', rs(i.status === 'void' ? 0 : i.total_p - i.paid_p))}</table>
  <footer>${esc(co.name)} · ${esc(co.tagline)}</footer></body></html>`;
}
const html = (s: string) => new Response(s, { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
route('get', '/api/invoices/:id/print', 'login', {}, async (x) => {
  const i = await invoiceFull(x.params.id);
  if (!permissionsOf(x.user).includes('finance.read') && !(x.user.customer_id && x.user.customer_id === i.customer_id)) throw missing('Invoice');
  const r = x.query.payment ? i.payments.find((p: Row) => p.id === x.query.payment && p.status === 'confirmed') : undefined; if (x.query.payment && !r) throw missing('Receipt');
  return html(await invoiceHtml(i, r));
});
export { tx };
export const INVOICE_SELF = `select i.id,i.number,i.status,i.total_p,i.paid_p,i.refunded_p,i.issued_at,i.due_at,i.total_p-i.paid_p outstanding_p,(select string_agg(description,', ') from invoice_items where invoice_id=i.id) items from invoices i where i.customer_id=$1 order by i.issued_at desc`;
