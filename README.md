# Zahi Business Cloud

One place for Zahi Tech to manage products, customers, licenses, devices, payments, updates, resellers and support.

| Read this | For |
|---|---|
| PROJECT_STATUS.md | What is done and what is left |
| FINAL_IMPLEMENTATION_REPORT.md | Results, limits, decisions for the owner |
| docs/INSTALL_AND_DEPLOY.md | Installing, going online, monthly cost |
| docs/LICENSING_INTEGRATION.md | Connecting an app (offline and online) |
| docs/ARCHITECTURE.md | How the code is arranged |
| docs/SECURITY.md | Protection and signing keys |
| docs/BACKUP_AND_RESTORE.md | Backups |
| docs/API.md | Every API call |

Quick start for a developer (Node 22.18+, PostgreSQL 15+ with `pg_dump`):

```
npm ci
npm run setup          # writes .env, then set DATABASE_URL in it
npm run migrate
node server/src/cli.ts add-zahi-products
node server/src/cli.ts create-admin you@example.com Your Name
npm run build && npm start
```

`npm test` needs a PostgreSQL user that can create databases: set `TEST_DATABASE_URL`.
