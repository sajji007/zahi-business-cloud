# Architecture

One server program (modular monolith), one PostgreSQL database, one web app with three portals.

- `server/src/core`: settings, database, cryptography, HTTP rules (login, permissions, limits).
- `server/src/modules`: one file per business area. A module changes another module's data only through its exported functions, so an area can become its own service later.
- `server/migrations`: numbered SQL files. Never edit one that has run; add the next number.
- `web/src`: React screens. English text is the key; Urdu is in `ur.ts` (`python3 scripts/check-urdu.py` lists missing lines).
- `sdk`: client code and shared test vectors for the apps.

Rules built into the database, not only the code:
- Product code and IDs are permanent. Names, logos and prices can change.
- Audit log, license events, subscription events, refunds and issued licenses cannot be changed or deleted. Invoices, payments, licenses, customers, products and plans cannot be deleted.
- Money is whole paisa in bigint columns. Paid can never exceed total, refunds can never exceed payments.

A sale makes an invoice. Its effect (start, renew, change plan) runs once, when paid or when staff choose "start now"; `invoice_items.applied_at` prevents a second run.

Why not Cloudflare Workers: verified backups need `pg_dump`/`pg_restore`, packages are hashed as they stream to disk, and a scheduler runs every minute. A small server does all of this simply. Cloudflare DNS, proxy and R2 still fit. Storage is behind one interface (disk or any S3/R2), so the platform can move to another host.

Run one app process. Rate-limit counters are in its memory; two processes would need a shared counter.
