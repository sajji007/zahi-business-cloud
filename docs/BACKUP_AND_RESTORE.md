# Backup and restore

Daily (default 02:00 Pakistan time) and by button. A computer that was off at that time makes the missed backup when it starts. Each backup is dumped, encrypted with AES-256-GCM, **restored into a temporary database and compared table by table**. Only then is it marked verified. Any problem is shown as failed. Old ones are removed after 30 days, but the newest three always stay.

Backups contain the database only. Uploaded packages, logos and attachments are in file storage: copy `data/files`, or use R2.

3-2-1 plan: the live database; the backup folder on the server; a third copy elsewhere. When R2/S3 is set up, every encrypted backup is also copied there and read back to compare. Without it, download a backup every week to a USB drive. Keep MASTER_KEY separately.

## Restore

```
node server/src/cli.ts restore /path/zbc-....zbk zbc_restored
```

It creates a **new** database and never touches the live one. Stop the app, set DATABASE_URL to the new database, start, check customers and invoices. Practise this every three months.
