-- Second encrypted copy of each backup in R2/S3, when that storage is set up.
alter table backups add column offsite_at timestamptz, add column offsite_error text;
