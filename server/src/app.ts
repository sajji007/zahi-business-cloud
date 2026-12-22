import './modules/auth.ts'; import './modules/files.ts'; import './modules/licensing.ts'; import './modules/catalog.ts'; import './modules/customers.ts'; import './modules/sales.ts';
import './modules/resellers.ts'; import './modules/releases.ts'; import './modules/client.ts'; import './modules/support.ts'; import './modules/reports.ts'; import './modules/settings.ts'; import './modules/portal.ts'; import './modules/imports.ts'; import './modules/backup.ts'; import './modules/notify.ts';
import { one } from './core/db.ts';
import { app, route } from './core/http.ts';
route('get', '/api/health', 'public', {}, async () => { await one('select 1'); return { ok: true }; });
app.notFound((c) => c.json({ error: { code: 'not_found', message: 'Not found' } }, 404));
export { app };
