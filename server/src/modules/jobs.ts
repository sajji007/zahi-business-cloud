import { one, q, setting } from '../core/db.ts';
import { tx } from '../core/db.ts';
import { cleanBackups, makeBackup } from './backup.ts';
import { deliverEmails, notify } from './notify.ts';
import { publish } from './releases.ts';

export async function remindExpiring(now = new Date()) {
  const days: number[] = [...(await setting('reminders')).days_before].sort((a, b) => a - b); if (!days.length) return;
  for (const l of await q(`select l.*,p.name product from licenses l join products p on p.id=l.product_id left join subscriptions s on s.license_id=l.id where l.status='active' and coalesce(s.status,'active')='active' and l.expires_at>$1 and l.expires_at<=$1::timestamptz+make_interval(days=>$2)`, [now, days.at(-1)])) {
    const left = Math.ceil((l.expires_at.getTime() - now.getTime()) / 86400e3); const stage = days.find((d) => left <= d);
    // One reminder per stage and end date, however often this job runs.
    if (stage !== undefined) await notify('license_expiring', { customer_id: l.customer_id }, { product: l.product, license: l.license_no, days: left, date: l.expires_at.toLocaleDateString('en-GB', { timeZone: 'Asia/Karachi', day: '2-digit', month: 'short', year: 'numeric' }) }, `exp|${l.id}|${l.expires_at.getTime()}|${stage}`);
  }
}
export async function publishScheduled() { for (const { id } of await q(`select id from releases where status='scheduled' and scheduled_at<=now()`)) await tx(async () => { const r = await one(`select * from releases where id=$1 and status='scheduled' for update skip locked`, [id]); if (r) await publish(r); }); }
/** The latest backup time that has passed. A computer that was off then makes the missed backup when it starts. */
export function lastDue(now: Date, hour: number): Date { const d = new Date(now); d.setUTCHours(hour, 0, 0, 0); if (d > now) d.setUTCDate(d.getUTCDate() - 1); return d; }
export async function dailyBackup() { const s = await setting('backup'); if (!s.daily) return; if (await one(`select 1 from backups where kind='daily' and status in ('verified','running') and started_at>=$1`, [lastDue(new Date(), s.hour_utc)])) return; if ((await one(`select count(*) n from backups where kind='daily' and status='failed' and started_at>now()-interval '6 hours'`))!.n >= 3) return; await makeBackup('daily'); await cleanBackups(); }
export async function tidy() { await q(`delete from used_signatures where expires_at<now()`); await q(`delete from sessions where expires_at<now()`); await q(`update backups set status='failed',error='Interrupted' where status='running' and started_at<now()-interval '6 hours'`); }
export function startJobs() { const safe = (n: string, f: () => Promise<unknown>) => f().catch((e) => console.error(`job ${n}:`, e.message)); let on = false; const tick = async () => { if (on) return; on = true; await safe('publish', publishScheduled); await safe('email', () => deliverEmails()); await safe('remind', remindExpiring); await safe('tidy', tidy); await safe('backup', dailyBackup); on = false; }; void tick(); return setInterval(tick, 60_000); }
