-- Zahi Business Cloud schema. All money columns end in _p and hold whole paisa (bigint).
create extension if not exists pgcrypto;

create table settings (key text primary key, value jsonb not null, updated_at timestamptz not null default now());
create table counters (name text primary key, value bigint not null default 0);

create table customer_groups (id uuid primary key default gen_random_uuid(), name text not null unique, status text not null default 'active', created_at timestamptz not null default now());

create table resellers (
  id uuid primary key default gen_random_uuid(), name text not null, business_name text, phone text not null, email text, city text,
  status text not null default 'pending' check (status in ('pending','active','suspended','archived')),
  discount_percent numeric(5,2) not null default 0 check (discount_percent between 0 and 100),
  commission_percent numeric(5,2) not null default 0 check (commission_percent between 0 and 100),
  monthly_target_p bigint not null default 0, created_at timestamptz not null default now());

create table customers (
  id uuid primary key default gen_random_uuid(), type text not null default 'individual' check (type in ('individual','business','organization')),
  name text not null, business_name text, phone text not null, email text, address text, city text,
  group_id uuid references customer_groups(id), reseller_id uuid references resellers(id),
  status text not null default 'active' check (status in ('active','suspended','archived')), created_at timestamptz not null default now());
create index on customers (reseller_id); create index on customers (lower(name)); create index on customers (phone);

create table users (
  id uuid primary key default gen_random_uuid(), email text not null, name text not null, password_hash text,
  role text not null check (role in ('super_admin','admin','finance_manager','product_manager','license_manager','support_agent','reseller','customer')),
  status text not null default 'active' check (status in ('active','disabled')),
  customer_id uuid references customers(id), reseller_id uuid references resellers(id),
  grants text[] not null default '{}', revokes text[] not null default '{}',
  mfa_secret_enc text, mfa_enabled boolean not null default false, mfa_last_step bigint not null default 0, recovery_hashes text[] not null default '{}',
  failed_logins int not null default 0, locked_until timestamptz, last_login_at timestamptz, created_at timestamptz not null default now(),
  check ((role='customer') = (customer_id is not null)), check ((role='reseller') = (reseller_id is not null)));
create unique index users_email on users (lower(email));
create table sessions (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id), token_hash text not null unique,
  mfa_ok boolean not null, ip text, user_agent text, created_at timestamptz not null default now(), expires_at timestamptz not null);
create table invites (token_hash text primary key, user_id uuid not null references users(id), expires_at timestamptz not null, used_at timestamptz);

create table audit_log (id bigserial primary key, at timestamptz not null default now(), actor_id uuid, actor_name text, actor_role text,
  action text not null, entity text, entity_id text, details jsonb not null default '{}', ip text);
create index on audit_log (at desc); create index on audit_log (entity, entity_id);

create table customer_notes (id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers(id), author_id uuid references users(id), body text not null, created_at timestamptz not null default now());

create table files (id uuid primary key default gen_random_uuid(), storage_key text not null unique, name text not null, mime text not null, size bigint not null, sha256 text not null,
  purpose text not null, owner_user_id uuid references users(id), created_at timestamptz not null default now());

create table product_categories (id uuid primary key default gen_random_uuid(), name text not null unique, status text not null default 'active', created_at timestamptz not null default now());
create table products (
  id uuid primary key default gen_random_uuid(), code text not null unique check (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name text not null, name_ur text, description text, category_id uuid references product_categories(id), logo_file_id uuid references files(id),
  platforms text[] not null default '{}', operating_systems text[] not null default '{}', docs_url text, play_store_url text,
  license_format text not null default 'zbc1' check (license_format in ('zbc1','zdm1','zkl1')),
  activation_mode text not null default 'auto' check (activation_mode in ('auto','approval')),
  start_rule text not null default 'on_payment' check (start_rule in ('on_payment','immediately')),
  grace_days int not null default 0 check (grace_days between 0 and 365),
  recheck_days int not null default 30 check (recheck_days between 1 and 365),
  max_self_resets int not null default 0, features text[] not null default '{}',
  updates_after_expiry boolean not null default false, allow_rollback boolean not null default true,
  support jsonb not null default '{}', status text not null default 'active' check (status in ('active','disabled','archived')),
  created_at timestamptz not null default now());

create table signing_keys (id uuid primary key default gen_random_uuid(), kid text not null unique, purpose text not null check (purpose in ('license','update')),
  product_id uuid references products(id), public_key text not null, private_key_enc text not null, status text not null default 'active' check (status in ('active','retired')),
  imported boolean not null default false, created_at timestamptz not null default now());
create unique index one_active_key on signing_keys (purpose, coalesce(product_id,'00000000-0000-0000-0000-000000000000')) where status='active';

create table plans (
  id uuid primary key default gen_random_uuid(), product_id uuid not null references products(id), name text not null,
  type text not null check (type in ('trial','monthly','quarterly','half_yearly','annual','lifetime','custom')),
  duration_days int check (duration_days between 1 and 36500), price_p bigint not null check (price_p >= 0),
  max_devices int not null default 1 check (max_devices between 1 and 100000), features text[] not null default '{}', tier text not null default 'standard',
  offline boolean not null default true, grace_days int, status text not null default 'active' check (status in ('active','disabled','archived')), created_at timestamptz not null default now(),
  check ((type in ('trial','custom')) = (duration_days is not null)));

create table licenses (
  id uuid primary key default gen_random_uuid(), license_no text not null unique, key_hash text not null unique, key_hint text not null,
  product_id uuid not null references products(id), plan_id uuid not null references plans(id), customer_id uuid not null references customers(id), reseller_id uuid references resellers(id),
  type text not null, status text not null default 'pending' check (status in ('pending','active','suspended','revoked')),
  starts_at timestamptz, expires_at timestamptz, grace_days int not null default 0, max_devices int not null, features text[] not null default '{}', tier text not null default 'standard',
  offline boolean not null, self_resets int not null default 0, note text, created_by uuid references users(id), created_at timestamptz not null default now());
create index on licenses (customer_id); create index on licenses (product_id); create index on licenses (expires_at); create index on licenses (reseller_id);
create table license_events (id bigserial primary key, license_id uuid not null references licenses(id), at timestamptz not null default now(), event text not null, actor text, details jsonb not null default '{}');
create index on license_events (license_id);

create table devices (
  id uuid primary key default gen_random_uuid(), license_id uuid not null references licenses(id), product_id uuid not null references products(id), customer_id uuid not null references customers(id),
  device_code text not null, device_name text, os text, public_key text, channel text not null default 'stable' check (channel in ('stable','beta','internal')),
  app_version text, status text not null default 'active' check (status in ('pending','active','deactivated','revoked')),
  activated_at timestamptz, last_seen_at timestamptz, created_at timestamptz not null default now(), unique (license_id, device_code));
create index on devices (product_id); create index on devices (customer_id);
create table license_certs (id uuid primary key default gen_random_uuid(), license_id uuid not null references licenses(id), device_id uuid not null references devices(id), kid text not null, format text not null, token text not null, method text not null, expires_at timestamptz, issued_at timestamptz not null default now());
create index on license_certs (license_id);
create table used_signatures (sig_hash text primary key, expires_at timestamptz not null);

create table subscriptions (id uuid primary key default gen_random_uuid(), license_id uuid not null unique references licenses(id), customer_id uuid not null references customers(id), product_id uuid not null references products(id), plan_id uuid not null references plans(id),
  status text not null default 'active' check (status in ('active','cancelled','ended')), period_start timestamptz not null, period_end timestamptz not null, cancelled_at timestamptz, created_at timestamptz not null default now());
create table subscription_events (id bigserial primary key, subscription_id uuid not null references subscriptions(id), at timestamptz not null default now(), event text not null, plan_id uuid references plans(id), period_start timestamptz, period_end timestamptz, invoice_id uuid, details jsonb not null default '{}');

create table invoices (id uuid primary key default gen_random_uuid(), number text not null unique, customer_id uuid not null references customers(id), reseller_id uuid references resellers(id),
  status text not null default 'unpaid' check (status in ('unpaid','partial','paid','void')), subtotal_p bigint not null, discount_p bigint not null default 0, tax_p bigint not null default 0, total_p bigint not null,
  paid_p bigint not null default 0, refunded_p bigint not null default 0, due_at timestamptz, issued_at timestamptz not null default now(), voided_at timestamptz, note text,
  check (total_p = subtotal_p - discount_p + tax_p), check (total_p >= 0), check (paid_p between 0 and total_p), check (refunded_p between 0 and paid_p));
create index on invoices (customer_id); create index on invoices (issued_at);
create table invoice_items (id uuid primary key default gen_random_uuid(), invoice_id uuid not null references invoices(id), action text not null check (action in ('new','renew','change')),
  product_id uuid not null references products(id), plan_id uuid not null references plans(id), license_id uuid not null references licenses(id), description text not null, amount_p bigint not null, applied_at timestamptz);
create index on invoice_items (license_id);
create table payments (id uuid primary key default gen_random_uuid(), number text not null unique, invoice_id uuid not null references invoices(id), amount_p bigint not null check (amount_p > 0),
  method text not null, reference text, status text not null check (status in ('pending','confirmed','rejected')), paid_at timestamptz not null default now(),
  proof_file_id uuid references files(id), submitted_by uuid references users(id), confirmed_by uuid references users(id), confirmed_at timestamptz, reject_reason text, refunded_p bigint not null default 0, created_at timestamptz not null default now(), check (refunded_p between 0 and amount_p));
create index on payments (invoice_id); create index on payments (paid_at);
create table refunds (id uuid primary key default gen_random_uuid(), payment_id uuid not null references payments(id), amount_p bigint not null check (amount_p > 0), reason text not null, method text, created_by uuid references users(id), created_at timestamptz not null default now());

create table reseller_products (reseller_id uuid not null references resellers(id), product_id uuid not null references products(id), discount_percent numeric(5,2), commission_percent numeric(5,2), primary key (reseller_id, product_id));
create table reseller_orders (id uuid primary key default gen_random_uuid(), number text not null unique, reseller_id uuid not null references resellers(id), customer_id uuid not null references customers(id), product_id uuid not null references products(id), plan_id uuid not null references plans(id),
  price_p bigint not null, discount_p bigint not null, status text not null default 'pending' check (status in ('pending','approved','rejected')), license_id uuid references licenses(id), invoice_id uuid references invoices(id), note text, reject_reason text, created_at timestamptz not null default now(), decided_at timestamptz);
create table commissions (id uuid primary key default gen_random_uuid(), reseller_id uuid not null references resellers(id), payment_id uuid not null references payments(id), refund_id uuid references refunds(id), amount_p bigint not null, status text not null default 'due' check (status in ('due','paid')), paid_at timestamptz, paid_reference text, created_at timestamptz not null default now());

create table releases (id uuid primary key default gen_random_uuid(), product_id uuid not null references products(id), platform text not null, version text not null, version_code int not null check (version_code > 0),
  channel text not null default 'internal' check (channel in ('stable','beta','internal')), distribution text not null default 'direct' check (distribution in ('direct','play_store')),
  status text not null default 'draft' check (status in ('draft','tested','scheduled','published','withdrawn')), notes text, notes_ur text, min_version_code int not null default 0, rollout_percent int not null default 100 check (rollout_percent between 0 and 100),
  restricted boolean not null default false, file_id uuid references files(id), manifest text, signature text, kid text, test_note text, tested_at timestamptz, tested_by uuid references users(id), scheduled_at timestamptz, published_at timestamptz, created_at timestamptz not null default now(), unique (product_id, platform, version_code));
create table release_customers (release_id uuid not null references releases(id), customer_id uuid not null references customers(id), primary key (release_id, customer_id));
create table update_reports (id bigserial primary key, release_id uuid not null references releases(id), device_id uuid not null references devices(id), status text not null check (status in ('downloaded','verified','installed','failed','rolled_back')), detail text, at timestamptz not null default now());

create table requests (id uuid primary key default gen_random_uuid(), customer_id uuid not null references customers(id), license_id uuid not null references licenses(id), device_id uuid references devices(id), kind text not null check (kind in ('device_reset','license_transfer')), details text, status text not null default 'pending' check (status in ('pending','approved','rejected')), decided_by uuid references users(id), decided_at timestamptz, created_at timestamptz not null default now());

create table ticket_categories (id uuid primary key default gen_random_uuid(), name text not null unique, status text not null default 'active', created_at timestamptz not null default now());
create table tickets (id uuid primary key default gen_random_uuid(), number text not null unique, customer_id uuid references customers(id), reseller_id uuid references resellers(id), product_id uuid references products(id), category_id uuid references ticket_categories(id), subject text not null,
  priority text not null default 'normal' check (priority in ('low','normal','high','urgent')), status text not null default 'open' check (status in ('open','in_progress','waiting','resolved','closed')), assigned_to uuid references users(id), resolution text, created_at timestamptz not null default now(), first_reply_at timestamptz, resolved_at timestamptz, check ((customer_id is null) <> (reseller_id is null)));
create table ticket_messages (id uuid primary key default gen_random_uuid(), ticket_id uuid not null references tickets(id), author_id uuid references users(id), internal boolean not null default false, body text not null, file_id uuid references files(id), at timestamptz not null default now());
create table kb_articles (id uuid primary key default gen_random_uuid(), product_id uuid references products(id), kind text not null default 'article' check (kind in ('faq','article','troubleshooting')), title text not null, title_ur text, body text not null, body_ur text, status text not null default 'active', created_at timestamptz not null default now());

create table notification_templates (event text primary key, subject text not null, body text not null, email boolean not null default true, in_app boolean not null default true, enabled boolean not null default true);
create table notifications (id uuid primary key default gen_random_uuid(), user_id uuid references users(id), customer_id uuid references customers(id), event text not null, channel text not null check (channel in ('email','in_app')), recipient text, subject text not null, body text not null,
  status text not null check (status in ('queued','sent','failed','not_configured','unread','read')), attempts int not null default 0, error text, dedupe text unique, created_at timestamptz not null default now(), sent_at timestamptz);

create table backups (id uuid primary key default gen_random_uuid(), kind text not null check (kind in ('daily','manual')), status text not null check (status in ('running','verified','failed','deleted')), storage_key text, size bigint, sha256 text, tables_checked int, rows_checked bigint, error text, started_at timestamptz not null default now(), finished_at timestamptz);

-- History that can never be changed or removed, even by a bug in the application.
create function forbid_change() returns trigger language plpgsql as $$ begin raise exception 'history in % cannot be changed', tg_table_name using errcode='ZB001'; end $$;
do $$ declare t text; begin
  foreach t in array array['audit_log','license_events','subscription_events','refunds','license_certs'] loop
    execute format('create trigger keep_history before update or delete on %I for each row execute function forbid_change()', t); end loop;
  foreach t in array array['invoices','invoice_items','payments','licenses','customers','commissions','products','plans'] loop
    execute format('create trigger no_delete before delete on %I for each row execute function forbid_change()', t); end loop; end $$;
create function keep_product_code() returns trigger language plpgsql as $$ begin if new.code <> old.code or new.id <> old.id then raise exception 'product code is permanent' using errcode='ZB001'; end if; return new; end $$;
create trigger permanent_code before update on products for each row execute function keep_product_code();

insert into settings(key,value) values
 ('company','{"name":"Zahi Tech","phone":"03018820444","email":"","address":"","tagline":"One Platform. Multiple Business Solutions."}'),
 ('branding','{"primary":"#1649A5","navy":"#10254C","accent":"#E87918","logo_file_id":null}'),
 ('portal','{"customer_registration":true,"customer_downloads":true,"reseller_registration":true}'),
 ('security','{"session_hours":12,"min_password":10,"max_failed_logins":5,"lock_minutes":15,"require_staff_mfa":false}'),
 ('billing','{"currency":"PKR","tax_percent":0,"due_days":7,"methods":["Cash","Bank transfer","Easypaisa","JazzCash"],"payment_instructions":""}'),
 ('reminders','{"days_before":[30,7,1]}'),
 ('backup','{"daily":true,"hour_utc":21,"keep_days":30}'),
 ('features','{"resellers":true,"support":true,"updates":true}');
insert into ticket_categories(name) values ('Installation'),('License'),('Payment'),('Update'),('Other');
insert into notification_templates(event,subject,body) values
 ('purchase','New purchase: {{product}}','Assalam-o-Alaikum {{customer}}, your order for {{product}} ({{plan}}) is recorded. Invoice {{invoice}}, total Rs {{total}}.'),
 ('payment_confirmed','Payment received: {{invoice}}','Assalam-o-Alaikum {{customer}}, we received Rs {{amount}} for invoice {{invoice}}. Receipt {{receipt}}. Thank you.'),
 ('license_activated','License activated: {{product}}','{{product}} license {{license}} is now active on device {{device}}.'),
 ('license_expiring','{{product}} license ends in {{days}} day(s)','Assalam-o-Alaikum {{customer}}, your {{product}} license {{license}} ends on {{date}}. Please renew to avoid interruption. Your data stays safe.'),
 ('subscription_renewed','{{product}} renewed','{{product}} license {{license}} is renewed until {{date}}.'),
 ('release_published','{{product}} {{version}} is available','A new version of {{product}} ({{version}}) is ready. What is new: {{notes}}'),
 ('ticket_updated','Support ticket {{ticket}}','There is an update on your ticket {{ticket}}: {{subject}}.'),
 ('security_alert','Security alert on your account','{{message}} If this was not you, contact Zahi Tech immediately.');
