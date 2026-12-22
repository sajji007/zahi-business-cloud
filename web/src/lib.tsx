import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Check, Copy, MessageCircle, Search, X } from 'lucide-react';
import { ur } from './ur.ts';
export type Row = Record<string, any>;

// ---- Language ----
let lang: 'en' | 'ur' = 'en';
try { if (localStorage.getItem('zbc_lang') === 'ur') lang = 'ur'; } catch { /* private window */ }
export const getLang = () => lang;
export function setLang(l: 'en' | 'ur') { lang = l; try { localStorage.setItem('zbc_lang', l); } catch { /* private window */ } applyLang(); }
export function applyLang() { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ur' ? 'rtl' : 'ltr'; }
export const t = (s: string, v: Row = {}) => ((lang === 'ur' && ur[s]) || s).replace(/\{(\w+)\}/g, (_, k) => String(v[k] ?? ''));
/** Shows the Urdu version of a record's text when there is one. */
export const pick = (r: Row, k: string) => (lang === 'ur' && r[`${k}_ur`]) || r[k];

// ---- Server ----
export class ApiError extends Error { code: string; constructor(code: string, m: string) { super(m); this.code = code; } }
export async function api<T = any>(method: string, url: string, body?: unknown): Promise<T> {
  let r: Response;
  try { r = await fetch(url, { method, credentials: 'same-origin', headers: { 'x-zbc': '1', ...(body && !(body instanceof Blob) ? { 'content-type': 'application/json' } : {}) }, body: body === undefined ? undefined : body instanceof Blob ? body : JSON.stringify(body) }); } catch { throw new ApiError('offline', t('No connection to the server. Check your internet and try again.')); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { if (['login_required', 'mfa_required', 'mfa_setup'].includes(j.error?.code)) window.dispatchEvent(new Event('zbc-auth')); throw new ApiError(j.error?.code ?? 'error', t(j.error?.message ?? 'Something went wrong on the server')); }
  return j;
}
export const get = <T = any,>(u: string) => api<T>('GET', u);
export const post = <T = any,>(u: string, b: unknown = {}) => api<T>('POST', u, b);
/** Upload with progress, for large packages. */
export function upload(url: string, file: File, onProgress?: (p: number) => void): Promise<Row> {
  return new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('POST', url); x.setRequestHeader('x-zbc', '1'); x.setRequestHeader('content-type', 'application/octet-stream'); x.upload.onprogress = (e) => e.lengthComputable && onProgress?.(Math.round((e.loaded / e.total) * 100)); x.onload = () => { let j: Row = {}; try { j = JSON.parse(x.responseText); } catch { /* not json */ } x.status === 200 ? ok(j) : no(new ApiError(j.error?.code ?? 'error', t(j.error?.message ?? 'Upload failed'))); }; x.onerror = () => no(new ApiError('offline', t('No connection to the server. Check your internet and try again.'))); x.send(file); });
}
export function useData<T = any>(url: string | null): { data: T | null; error: string; reload: () => void } {
  const [s, set] = useState<{ url: string | null; data: T | null; error: string }>({ url: null, data: null, error: '' }); const [n, bump] = useState(0);
  useEffect(() => { if (!url) return; let live = true; get<T>(url).then((data) => live && set({ url, data, error: '' }), (e) => live && set({ url, data: null, error: e.message })); return () => { live = false; }; }, [url, n]);
  return { data: s.url === url ? s.data : null, error: s.url === url ? s.error : '', reload: useCallback(() => bump((x) => x + 1), []) };
}

// ---- Formats ----
export const rs = (p: number) => `Rs ${(p / 100).toLocaleString('en-PK', { minimumFractionDigits: p % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;
export const date = (d: any) => (d ? new Date(d).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Karachi' }) : '');
export const dateTime = (d: any) => (d ? new Date(d).toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Karachi' }) : '');
export const size = (b: number) => (b > 1e6 ? `${(b / 1e6).toFixed(1)} MB` : `${Math.ceil(b / 1000)} KB`);
export const human = (s: string) => t(String(s ?? '').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()));
export const PLAN_TYPES = ['trial', 'monthly', 'quarterly', 'half_yearly', 'annual', 'lifetime', 'custom'];
export const L = ({ children }: { children: ReactNode }) => <bdi dir="ltr" className="num">{children}</bdi>;
export const until = (l: Row) => (l.expires_at ? <L>{date(l.expires_at)}</L> : l.type === 'lifetime' ? t('Lifetime') : '');

// ---- App state ----
export const App = createContext<{ me: Row; reloadMe: () => void; toast: (m: string, bad?: boolean) => void; go: (p: string) => void }>(null as any);
export const useApp = () => useContext(App);
export const useCan = () => { const { me } = useApp(); return (p: string) => me.user?.permissions.includes(p); };

// ---- Pieces ----
const TONE: Row = { active: 'good', paid: 'good', confirmed: 'good', published: 'good', verified: 'good', approved: 'good', resolved: 'good', sent: 'good', installed: 'good', grace: 'warn', pending: 'warn', partial: 'warn', unpaid: 'warn', open: 'warn', urgent: 'bad', scheduled: 'info', tested: 'info', in_progress: 'info', waiting: 'info', high: 'warn', expired: 'bad', revoked: 'bad', failed: 'bad', suspended: 'bad', rejected: 'bad' };
export const Status = ({ s }: { s: string }) => <span className={`status ${TONE[s] ?? ''}`}>{human(s)}</span>;
export function Button({ children, onClick, kind = '', type = 'button', disabled, icon }: { children?: ReactNode; onClick?: () => any; kind?: string; type?: 'button' | 'submit'; disabled?: boolean; icon?: ReactNode }) {
  const [busy, set] = useState(false); const { toast } = useApp() ?? {};
  return <button type={type} className={`btn ${kind}`} disabled={disabled || busy} onClick={onClick && (async () => { const r = onClick(); if (r instanceof Promise) { set(true); try { await r; } catch (e) { toast?.((e as Error).message, true); } finally { set(false); } } })}>{icon}{children}</button>;
}
export function CopyButton({ text, label = 'Copy' }: { text: string; label?: string }) {
  const [ok, set] = useState(false);
  return <button type="button" className="btn" onClick={async () => { try { await navigator.clipboard.writeText(text); } catch { const a = document.createElement('textarea'); a.value = text; document.body.append(a); a.select(); document.execCommand('copy'); a.remove(); } set(true); setTimeout(() => set(false), 1800); }}>{ok ? <Check size={16} /> : <Copy size={16} />}{t(ok ? 'Copied' : label)}</button>;
}
export function whatsappUrl(phone: string, text: string) { let d = (phone ?? '').replace(/\D/g, ''); if (d.startsWith('0')) d = '92' + d.slice(1); return `https://wa.me/${d}?text=${encodeURIComponent(text)}`; }
export const WhatsApp = ({ phone, text, label = 'Send on WhatsApp' }: { phone: string; text: string; label?: string }) => <a className="btn" target="_blank" rel="noreferrer" href={whatsappUrl(phone, text)}><MessageCircle size={16} />{t(label)}</a>;
/** The license slip: the one thing the owner hands to a customer. */
export function LicenseSlip({ title, value, long, phone, message, note, children }: { title: string; value: string; long?: boolean; phone?: string; message?: string; note?: string; children?: ReactNode }) {
  return <section className="slip"><div className="slip-main"><p>{title}</p><div dir="ltr" className={long ? 'slip-long' : 'slip-key'}>{value}</div>{note && <p className="muted">{note}</p>}{children}</div><div className="slip-side"><CopyButton text={value} />{phone && message && <WhatsApp phone={phone} text={message} />}</div></section>;
}
export const Empty = ({ children }: { children: ReactNode }) => <p className="empty">{children}</p>;
export const Problem = ({ m, retry }: { m: string; retry?: () => void }) => <div className="problem" role="alert">{m} {retry && <button className="link" onClick={retry}>{t('Try again')}</button>}</div>;
export const Loading = () => <p className="empty" aria-busy="true">{t('Loading')}</p>;
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={(e) => { e.preventDefault(); onClose(); }}><header><h2>{title}</h2><button type="button" className="icon" aria-label={t('Close')} onClick={onClose}><X size={20} /></button></header>{children}</dialog>;
}
export type Field = { name: string; label: string; type?: 'text' | 'number' | 'money' | 'select' | 'textarea' | 'check' | 'tags' | 'date' | 'datetime' | 'email' | 'password' | 'lookup' | 'multi' | 'color'; options?: [string, string][]; url?: string; show?: (v: Row) => boolean; required?: boolean; hint?: string; min?: number; max?: number; step?: string; ltr?: boolean; row?: (r: Row) => string; auto?: string };
const toInput = (f: Field, v: any) => (f.type === 'money' ? (v == null ? '' : String(v / 100)) : f.type === 'tags' ? (v ?? []).join(', ') : f.type === 'check' ? !!v : f.type === 'multi' ? v ?? [] : v == null ? '' : v);
export function fromInput(f: Field, v: any): any {
  if (f.type === 'money') return v === '' ? undefined : Math.round(Number(v) * 100); if (f.type === 'number') return v === '' ? null : Number(v); if (f.type === 'tags') return [...new Set(String(v).split(/[,،]/).map((s) => s.trim()).filter(Boolean))];
  if (f.type === 'datetime') return v ? new Date(v + ':00+05:00').toISOString() : null; if (f.type === 'date') return v ? new Date(v + 'T23:59:59+05:00').toISOString() : null; if (f.type === 'select' || f.type === 'lookup') return v || null; return v;
}
export function Form({ fields, value = {}, onSubmit, submit = 'Save', onDone, children, danger }: { fields: Field[]; value?: Row; onSubmit: (v: Row) => Promise<any>; submit?: string; onDone?: () => void; children?: (v: Row) => ReactNode; danger?: boolean }) {
  const [v, set] = useState<Row>(() => Object.fromEntries(fields.map((f) => [f.name, toInput(f, value[f.name])]))); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const shown = fields.filter((f) => !f.show || f.show(v)); const ch = (n: string, x: any) => set((o) => ({ ...o, [n]: x }));
  return <form className="form" onSubmit={async (e) => { e.preventDefault(); setErr(''); setBusy(true); try { await onSubmit(Object.fromEntries(shown.map((f) => [f.name, fromInput(f, v[f.name])]))); onDone?.(); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); } }}>
    {shown.map((f) => <FieldInput key={f.name} f={f} v={v[f.name]} on={(x) => ch(f.name, x)} />)}{children?.(v)}{err && <Problem m={err} />}<div className="actions"><button className={`btn ${danger ? 'danger' : 'primary'}`} disabled={busy}>{t(busy ? 'Please wait' : submit)}</button></div></form>;
}
export function FieldInput({ f, v, on }: { f: Field; v: any; on: (v: any) => void }) {
  if (f.type === 'check') return <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => on(e.target.checked)} /><span>{t(f.label)}{f.hint && <small>{t(f.hint)}</small>}</span></label>;
  if (f.type === 'multi') return <fieldset className="field"><legend>{t(f.label)}</legend><div className="multi">{f.options!.map(([k, l]) => <label className="check" key={k}><input type="checkbox" checked={v.includes(k)} onChange={(e) => on(e.target.checked ? [...v, k] : v.filter((x: string) => x !== k))} /><span>{t(l)}</span></label>)}</div></fieldset>;
  const p = { 'aria-label': t(f.label), required: f.required, value: v, onChange: (e: any) => on(e.target.value), dir: f.ltr || ['number', 'money', 'email', 'password', 'date', 'datetime'].includes(f.type ?? '') ? 'ltr' as const : 'auto' as const, autoComplete: f.auto ?? 'off' };
  return <label className="field"><span>{t(f.label)}{!f.required && f.type !== 'select' && <em> {t('(optional)')}</em>}</span>{f.type === 'textarea' ? <textarea rows={4} {...p} /> : f.type === 'select' ? <select {...p} dir={undefined}>{!f.required && <option value="">{t('None')}</option>}{f.required && !v && <option value="">{t('Choose')}</option>}{f.options!.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select> : f.type === 'lookup' ? <Lookup f={f} v={v} on={on} /> : <input {...p} type={{ money: 'number', number: 'number', email: 'email', password: 'password', date: 'date', datetime: 'datetime-local', color: 'color' }[f.type as string] ?? 'text'} step={f.step ?? (f.type === 'money' ? '0.01' : undefined)} min={f.min ?? (f.type === 'money' ? 0 : undefined)} max={f.max} />}{f.hint && <small>{t(f.hint)}</small>}</label>;
}
/** Search box for long lists such as customers. */
export function Lookup({ f, v, on }: { f: Field; v: any; on: (v: any) => void }) {
  const [text, set] = useState(''); const [open, setOpen] = useState(false); const [name, setName] = useState(''); const { data } = useData(open ? `${f.url}${f.url!.includes('?') ? '&' : '?'}size=8&q=${encodeURIComponent(text)}` : null); const show = f.row ?? ((r: Row) => r.name);
  if (v && name) return <span className="picked"><bdi>{name}</bdi><button type="button" className="link" onClick={() => { on(''); set(''); setOpen(true); }}>{t('Change')}</button></span>;
  return <span className="lookup"><input aria-label={t(f.label)} value={text} dir="auto" placeholder={t('Type a name or number')} required={f.required} onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} onChange={(e) => { set(e.target.value); setOpen(true); }} />{open && data && <span className="options">{data.rows.map((r: Row) => <button type="button" key={r.id} onMouseDown={(e) => e.preventDefault()} onClick={() => { setName(show(r)); on(r.id); setOpen(false); }}><bdi>{show(r)}</bdi></button>)}{!data.rows.length && <i>{t('Nothing found')}</i>}</span>}</span>;
}
export type Col = [string, (r: Row) => ReactNode, string?];
export function Table({ cols, rows, onRow, empty = 'Nothing here yet' }: { cols: Col[]; rows: Row[]; onRow?: (r: Row) => void; empty?: string }) {
  if (!rows.length) return <Empty>{t(empty)}</Empty>;
  return <div className="table"><table><thead><tr>{cols.map(([h, , c]) => <th key={h} className={c}>{t(h)}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={r.id ?? i} className={onRow ? 'tap' : ''} tabIndex={onRow ? 0 : undefined} onClick={(e) => { if (!(e.target as HTMLElement).closest('button,a,input,select')) onRow?.(r); }} onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onRow?.(r)}>{cols.map(([h, f, c]) => <td key={h} className={c} data-label={t(h)}>{f(r)}</td>)}</tr>)}</tbody></table></div>;
}
/** Searchable, filtered, paged list from the server. */
export function ListPage({ title, url, cols, onRow, filters = [], search = true, actions, empty, tick }: { title?: string; url: string; cols: Col[]; onRow?: (r: Row) => void; filters?: { name: string; label: string; options: [string, string][]; start?: string }[]; search?: boolean; actions?: ReactNode; empty?: string; tick?: number }) {
  const [text, setText] = useState(''); const [q, setQ] = useState(''); const [page, setPage] = useState(1); const [f, setF] = useState<Row>(() => Object.fromEntries(filters.map((x) => [x.name, x.start ?? '']))); useEffect(() => { const h = setTimeout(() => { setQ(text.trim()); setPage(1); }, 250); return () => clearTimeout(h); }, [text]);
  const qs = new URLSearchParams({ page: String(page), ...(q ? { q } : {}), ...Object.fromEntries(Object.entries(f).filter(([, x]) => x)) }); const { data, error, reload } = useData(`${url}${url.includes('?') ? '&' : '?'}${qs}`); useEffect(() => { if (tick) reload(); }, [tick, reload]); const last = useRef<any>(null); if (data) last.current = data; const d = data ?? last.current;
  return <>{title && <Head title={title}>{actions}</Head>}{(search || filters.length > 0) && <div className="tools">{search && <label className="search"><Search size={17} /><input type="search" dir="auto" aria-label={t('Search')} placeholder={t('Search')} value={text} onChange={(e) => setText(e.target.value)} /></label>}{filters.map((x) => <select key={x.name} aria-label={t(x.label)} value={f[x.name]} onChange={(e) => { setF({ ...f, [x.name]: e.target.value }); setPage(1); }}><option value="">{t(x.label)}</option>{x.options.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select>)}</div>}
    {error ? <Problem m={error} retry={reload} /> : !d ? <Loading /> : <><Table cols={cols} rows={d.rows} onRow={onRow} empty={q || filters.some((x) => f[x.name] !== (x.start ?? '')) ? 'Nothing matches your search' : empty} />{d.total > d.size && <div className="pager"><Button disabled={page === 1} onClick={() => setPage(page - 1)}>{t('Back')}</Button><span>{t('Page {a} of {b}', { a: page, b: Math.ceil(d.total / d.size) })}</span><Button disabled={page * d.size >= d.total} onClick={() => setPage(page + 1)}>{t('Next')}</Button></div>}</>}</>;
}
export const Head = ({ title, sub, children }: { title: ReactNode; sub?: ReactNode; children?: ReactNode }) => <div className="head"><div><h1>{title}</h1>{sub && <div className="sub">{sub}</div>}</div><div className="head-actions">{children}</div></div>;
export const Section = ({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) => <section className="section"><div className="section-head"><h2>{t(title)}</h2>{action}</div>{children}</section>;
export const Facts = ({ rows }: { rows: [string, ReactNode][] }) => <dl className="facts">{rows.filter(([, v]) => v !== null && v !== undefined && v !== '').map(([k, v]) => <div key={k}><dt>{t(k)}</dt><dd>{v}</dd></div>)}</dl>;
/** Asks for a reason before a serious action. */
export function useAsk() {
  const [a, set] = useState<null | { title: string; text?: string; button: string; reason?: boolean; label?: string; danger?: boolean; run: (reason: string) => Promise<any> }>(null);
  return { ask: set, dialog: a && <Modal title={t(a.title)} onClose={() => set(null)}>{a.text && <p>{t(a.text)}</p>}<Form fields={a.reason === false ? [] : [{ name: 'reason', label: a.label ?? 'Reason', required: true }]} submit={a.button} danger={a.danger} onSubmit={(v) => a.run(v.reason)} onDone={() => set(null)} /></Modal> };
}
export const opts = (xs: string[]): [string, string][] => xs.map((x) => [x, x.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())]);
export const useProducts = () => { const { data } = useData('/api/products?size=200'); return (data?.rows ?? []) as Row[]; };
export const productOpts = (ps: Row[]): [string, string][] => ps.map((p) => [p.id, pick(p, 'name')]);
