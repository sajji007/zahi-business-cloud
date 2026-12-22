import { z } from 'zod';
import { one, q } from '../core/db.ts';
import { id, missing, optText, route, text } from '../core/http.ts';
const color = z.string().regex(/^#[0-9a-fA-F]{6}$/);
export const SHAPES: Record<string, z.ZodType> = {
  company: z.object({ name: text(), phone: optText(50), email: optText(), address: optText(500), tagline: optText() }), branding: z.object({ primary: color, navy: color, accent: color, logo_file_id: id.nullable() }),
  portal: z.object({ customer_registration: z.boolean(), customer_downloads: z.boolean(), reseller_registration: z.boolean() }),
  security: z.object({ session_hours: z.number().int().min(1).max(720), min_password: z.number().int().min(8).max(64), max_failed_logins: z.number().int().min(3).max(50), lock_minutes: z.number().int().min(1).max(1440), require_staff_mfa: z.boolean() }),
  billing: z.object({ currency: text(5), tax_percent: z.number().min(0).max(100), due_days: z.number().int().min(0).max(365), methods: z.array(text(50)).min(1).max(20), payment_instructions: z.string().max(1000) }),
  reminders: z.object({ days_before: z.array(z.number().int().min(0).max(365)).max(10) }), backup: z.object({ daily: z.boolean(), hour_utc: z.number().int().min(0).max(23), keep_days: z.number().int().min(3).max(3650) }), features: z.object({ resellers: z.boolean(), support: z.boolean(), updates: z.boolean() }),
};
route('get', '/api/settings', 'settings.write', {}, async () => Object.fromEntries((await q('select key,value from settings')).map((r) => [r.key, r.value])));
route('put', '/api/settings/:key', 'settings.write', { body: z.any() }, async (x) => {
  const s = SHAPES[x.params.key]; if (!s) throw missing('Setting'); const v = s.parse(x.body); const old = await one('select value from settings where key=$1', [x.params.key]);
  await q('update settings set value=$2,updated_at=now() where key=$1', [x.params.key, JSON.stringify(v)]); await x.audit('settings.update', 'settings', x.params.key, { before: old?.value, after: v }); return v as any;
});
