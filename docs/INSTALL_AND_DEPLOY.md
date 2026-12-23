# Install and deploy

Nothing has been put online and nothing paid has been started. Both need the owner's approval.

## Try on Windows

Unzip the trial folder, double-click START.bat, keep the black window open. The browser opens a page to set the password; login email `admin@zahi.local`. Data stays in the `data` folder. RESET-LOGIN.bat gives a new login if the phone or password is lost; records stay. To move from an older trial, stop it and copy its `data` folder into the new one. The trial works on one computer only; customers cannot reach it.

## Online on one server

1. Point `cloud.zahi.pk` to the server in Cloudflare DNS (DNS only at first, so the certificate can be made).
2. Install Docker. Copy the project there.
3. Create `deploy/server.env` with POSTGRES_PASSWORD, MASTER_KEY (`openssl rand -base64 32`), DOMAIN and PUBLIC_URL (`https://cloud.zahi.pk`).
4. `docker compose --env-file deploy/server.env -f deploy/docker-compose.yml up -d --build`
5. `docker compose --env-file deploy/server.env -f deploy/docker-compose.yml exec app node server/src/cli.ts create-admin EMAIL NAME`, the same with `add-zahi-products`.
6. In the portal press "Back up now" and see "Verified". Optional: SMTP for email, S3_* for R2.

If the Cloudflare proxy is turned on later, uploads through it have a size limit set by the Cloudflare plan, and visitor addresses in the log become Cloudflare's until the Caddyfile is changed.

## Monthly cost (checked 22 December 2026, before tax)

| Choice | Cost | Notes |
|---|---|---|
| Small server, everything on it | about €5.50 to €8 | Hetzner CX23 list price is €5.49 plus IPv4. Its cheap plans were reported as not orderable in October 2026, so check first; other hosts may cost more |
| Cloudflare R2 for packages | $0 up to 10 GB, then $0.015 per GB | Downloads are free |
| Managed PostgreSQL (Neon) instead of own | $0 to about $20 | Free plan has 100 compute hours. This platform checks its schedule every minute, so the database never sleeps and would use more: 0.25 CU all month is about $19 |
| Email | $0 at small volume | Needs an SMTP account |

Recommendation: one small server, plus R2 when packages grow.
