# API reference

Generated from the running code by `node scripts/api-docs.ts`. Do not edit by hand.

- Money fields end in `_p` and hold whole paisa (Rs 1 = 100).
- Portal calls use the login cookie. Every call that changes data also needs the header `x-zbc: 1`.
- Errors: `{ "error": { "code": "...", "message": "..." } }`.
- Lists accept `q`, `page` and `size`, and return `{ total, page, size, rows }`.
- `/v1` calls are for Zahi Tech apps. See LICENSING_INTEGRATION.md.

## /api/activation

### POST /api/activation/offline

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| request | string | yes |

## /api/audit

### GET /api/audit

Access: `audit.read`

## /api/auth

### POST /api/auth/accept-invite

Access: `public`

| Field | Type | Required |
|---|---|---|
| token | string | yes |
| password | string | yes |

### POST /api/auth/forgot

Access: `public`

| Field | Type | Required |
|---|---|---|
| email | string (email) | yes |

### POST /api/auth/login

Access: `public`

| Field | Type | Required |
|---|---|---|
| email | string (email) | yes |
| password | string | yes |

### POST /api/auth/logout

Access: `mfa_pending`

### GET /api/auth/me

Access: `public`

### POST /api/auth/mfa

Access: `mfa_pending`

| Field | Type | Required |
|---|---|---|
| code | string | yes |

### POST /api/auth/mfa/enable

Access: `mfa_pending`

| Field | Type | Required |
|---|---|---|
| code | string | yes |

### POST /api/auth/mfa/setup

Access: `mfa_pending`

### POST /api/auth/password

Access: `login`

| Field | Type | Required |
|---|---|---|
| current | string | yes |
| password | string | yes |

### POST /api/auth/register

Access: `public`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| business_name | string \| null | no |
| phone | string | yes |
| city | string \| null | no |
| email | string (email) | yes |
| password | string | yes |

### POST /api/auth/register-reseller

Access: `public`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| business_name | string \| null | no |
| phone | string | yes |
| city | string \| null | no |
| email | string (email) | yes |
| password | string | yes |

## /api/backups

### GET /api/backups

Access: `backups.manage`

### POST /api/backups

Access: `backups.manage`

### GET /api/backups/:id/file

Access: `backups.manage`

## /api/customer-groups

### GET /api/customer-groups

Access: `staff`

### POST /api/customer-groups

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |

### PATCH /api/customer-groups/:id

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| status | "active" \| "archived" | no |

### DELETE /api/customer-groups/:id

Access: `customers.write`

## /api/customers

### GET /api/customers

Access: `customers.read`

### POST /api/customers

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| type | "individual" \| "business" \| "organization" | no |
| name | string | yes |
| business_name | string \| null | no |
| phone | string | yes |
| email | string (email) \| string \| null | no |
| address | string \| null | no |
| city | string \| null | no |
| group_id | string (uuid) \| null | no |

### GET /api/customers/:id

Access: `customers.read`

### PATCH /api/customers/:id

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| type | "individual" \| "business" \| "organization" | no |
| name | string | no |
| business_name | string \| null | no |
| phone | string | no |
| email | string (email) \| string \| null | no |
| address | string \| null | no |
| city | string \| null | no |
| group_id | string (uuid) \| null | no |

### POST /api/customers/:id/login

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| email | string (email) | yes |

### POST /api/customers/:id/notes

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| body | string | yes |

### POST /api/customers/:id/status

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| status | "active" \| "suspended" \| "archived" | yes |

## /api/dashboard

### GET /api/dashboard

Access: `dashboard.read`

## /api/devices

### GET /api/devices

Access: `devices.read`

### PATCH /api/devices/:id

Access: `devices.write`

| Field | Type | Required |
|---|---|---|
| status | "active" \| "deactivated" \| "revoked" | no |
| channel | "stable" \| "beta" \| "internal" | no |

## /api/export

### GET /api/export/customers

Access: `customers.export`

## /api/files

### POST /api/files

Access: `login`

### GET /api/files/:id

Access: `public`

## /api/health

### GET /api/health

Access: `public`

## /api/import

### POST /api/import/customers

Access: `customers.write`

| Field | Type | Required |
|---|---|---|
| csv | string | yes |
| save | boolean | yes |

### POST /api/import/licenses

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| product_id | string (uuid) | yes |
| plan_id | string (uuid) | yes |
| text | string | yes |
| save | boolean | yes |

## /api/invoices

### GET /api/invoices

Access: `finance.read`

### GET /api/invoices/:id

Access: `finance.read`

### GET /api/invoices/:id/print

Access: `login`

### POST /api/invoices/:id/void

Access: `finance.write`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

## /api/kb

### GET /api/kb

Access: `login`

### POST /api/kb

Access: `kb.write`

| Field | Type | Required |
|---|---|---|
| product_id | string (uuid) \| null | no |
| kind | "faq" \| "article" \| "troubleshooting" | yes |
| title | string | yes |
| title_ur | string \| null | no |
| body | string | yes |
| body_ur | string \| null | no |

### PATCH /api/kb/:id

Access: `kb.write`

| Field | Type | Required |
|---|---|---|
| product_id | string (uuid) \| null | no |
| kind | "faq" \| "article" \| "troubleshooting" | no |
| title | string | no |
| title_ur | string \| null | no |
| body | string | no |
| body_ur | string \| null | no |
| status | "active" \| "archived" | no |

### DELETE /api/kb/:id

Access: `kb.write`

## /api/kb-products

### GET /api/kb-products

Access: `login`

## /api/licenses

### GET /api/licenses

Access: `licenses.read`

### GET /api/licenses/:id

Access: `licenses.read`

### POST /api/licenses/:id/activate-device

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| device_code | string | yes |
| device_name | string \| null | no |
| os | string \| null | no |

### GET /api/licenses/:id/credit

Access: `licenses.write`

### POST /api/licenses/:id/extend

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| expires_at | any | yes |
| reason | string | yes |

### POST /api/licenses/:id/new-key

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

### POST /api/licenses/:id/reset-devices

Access: `devices.write`

| Field | Type | Required |
|---|---|---|
| device_id | string (uuid) \| null | no |
| reason | string | yes |

### POST /api/licenses/:id/resume

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

### POST /api/licenses/:id/revoke

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

### POST /api/licenses/:id/suspend

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

### POST /api/licenses/:id/transfer

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| customer_id | string (uuid) | yes |
| reason | string | yes |

## /api/me

### GET /api/me/notifications

Access: `login`

### POST /api/me/notifications/read

Access: `login`

## /api/notification-templates

### GET /api/notification-templates

Access: `notifications.write`

### PUT /api/notification-templates/:event

Access: `notifications.write`

| Field | Type | Required |
|---|---|---|
| subject | string | yes |
| body | string | yes |
| email | boolean | yes |
| in_app | boolean | yes |
| enabled | boolean | yes |

## /api/notifications

### GET /api/notifications

Access: `notifications.write`

### POST /api/notifications/:id/retry

Access: `notifications.write`

## /api/payments

### GET /api/payments

Access: `finance.read`

### POST /api/payments

Access: `finance.write`

| Field | Type | Required |
|---|---|---|
| invoice_id | string (uuid) | yes |
| amount_p | integer | yes |
| method | string | yes |
| reference | string \| null | no |
| paid_at | any | no |
| proof_file_id | string (uuid) \| null | no |

### POST /api/payments/:id/decide

Access: `finance.write`

| Field | Type | Required |
|---|---|---|
| approve | boolean | yes |
| reason | string \| null | no |

### POST /api/payments/:id/refund

Access: `finance.write`

| Field | Type | Required |
|---|---|---|
| amount_p | integer | yes |
| reason | string | yes |
| method | string \| null | no |

## /api/permissions

### GET /api/permissions

Access: `users.write`

## /api/plans

### GET /api/plans

Access: `staff`

### POST /api/plans

Access: `plans.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| type | "trial" \| "monthly" \| "quarterly" \| "half_yearly" \| "annual" \| "lifetime" \| "custom" | yes |
| duration_days | integer \| null | no |
| price_p | integer | yes |
| max_devices | integer | yes |
| features | string[] | no |
| tier | string | no |
| offline | boolean | no |
| grace_days | integer \| null | no |
| product_id | string (uuid) | yes |

### PATCH /api/plans/:id

Access: `plans.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| type | "trial" \| "monthly" \| "quarterly" \| "half_yearly" \| "annual" \| "lifetime" \| "custom" | no |
| duration_days | integer \| null | no |
| price_p | integer | no |
| max_devices | integer | no |
| features | string[] | no |
| tier | string | no |
| offline | boolean | no |
| grace_days | integer \| null | no |

### POST /api/plans/:id/status

Access: `plans.write`

| Field | Type | Required |
|---|---|---|
| status | "active" \| "disabled" \| "archived" | yes |

## /api/portal

### POST /api/portal/device-reset

Access: `customer`

| Field | Type | Required |
|---|---|---|
| license_id | string (uuid) | yes |
| device_id | string (uuid) | yes |
| details | string \| null | no |

### GET /api/portal/download/:id

Access: `customer`

### GET /api/portal/home

Access: `customer`

### GET /api/portal/invoices

Access: `customer`

### GET /api/portal/license-text/:id

Access: `customer`

### POST /api/portal/offline-activation

Access: `customer`

| Field | Type | Required |
|---|---|---|
| request | string | yes |

### POST /api/portal/payments

Access: `customer`

| Field | Type | Required |
|---|---|---|
| invoice_id | string (uuid) | yes |
| amount_p | integer | yes |
| method | string | yes |
| reference | string \| null | no |
| paid_at | any | no |
| proof_file_id | string (uuid) \| null | no |

### PATCH /api/portal/profile

Access: `customer`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| business_name | string \| null | no |
| phone | string | no |
| address | string \| null | no |
| city | string \| null | no |

### POST /api/portal/renew

Access: `customer`

| Field | Type | Required |
|---|---|---|
| license_id | string (uuid) | yes |
| plan_id | string (uuid) | yes |

### POST /api/portal/subscriptions/:id/cancel

Access: `customer`

### POST /api/portal/transfer

Access: `customer`

| Field | Type | Required |
|---|---|---|
| license_id | string (uuid) | yes |
| details | string | yes |

## /api/product-categories

### GET /api/product-categories

Access: `staff`

### POST /api/product-categories

Access: `products.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |

### PATCH /api/product-categories/:id

Access: `products.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| status | "active" \| "archived" | no |

### DELETE /api/product-categories/:id

Access: `products.write`

## /api/products

### GET /api/products

Access: `staff`

### POST /api/products

Access: `products.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| name_ur | string \| null | no |
| description | string \| null | no |
| category_id | string (uuid) \| null | no |
| logo_file_id | string (uuid) \| null | no |
| platforms | string[] | no |
| operating_systems | string[] | no |
| docs_url | string (uri) \| null \| string | no |
| play_store_url | string (uri) \| null \| string | no |
| license_format | "zbc1" \| "zdm1" \| "zkl1" | no |
| activation_mode | "auto" \| "approval" | no |
| start_rule | "on_payment" \| "immediately" | no |
| grace_days | integer | no |
| recheck_days | integer | no |
| max_self_resets | integer | no |
| features | string[] | no |
| updates_after_expiry | boolean | no |
| allow_rollback | boolean | no |
| support | { phone, whatsapp, email, hours } | no |
| code | string | yes |

### GET /api/products/:id

Access: `products.read`

### PATCH /api/products/:id

Access: `products.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| name_ur | string \| null | no |
| description | string \| null | no |
| category_id | string (uuid) \| null | no |
| logo_file_id | string (uuid) \| null | no |
| platforms | string[] | no |
| operating_systems | string[] | no |
| docs_url | string (uri) \| null \| string | no |
| play_store_url | string (uri) \| null \| string | no |
| license_format | "zbc1" \| "zdm1" \| "zkl1" | no |
| activation_mode | "auto" \| "approval" | no |
| start_rule | "on_payment" \| "immediately" | no |
| grace_days | integer | no |
| recheck_days | integer | no |
| max_self_resets | integer | no |
| features | string[] | no |
| updates_after_expiry | boolean | no |
| allow_rollback | boolean | no |
| support | { phone, whatsapp, email, hours } | no |

### POST /api/products/:id/keys

Access: `keys.manage`

| Field | Type | Required |
|---|---|---|
| purpose | "license" \| "update" | yes |
| mode | "create" \| "import_seed" \| "import_zkkey" | yes |
| seed | string | no |
| file | string | no |
| passphrase | string | no |

### POST /api/products/:id/status

Access: `products.write`

| Field | Type | Required |
|---|---|---|
| status | "active" \| "disabled" \| "archived" | yes |

## /api/releases

### GET /api/releases

Access: `releases.read`

### POST /api/releases

Access: `releases.write`

| Field | Type | Required |
|---|---|---|
| notes | string \| null | no |
| notes_ur | string \| null | no |
| min_version_code | integer | no |
| rollout_percent | integer | no |
| restricted | boolean | no |
| customers | string (uuid)[] | no |
| product_id | string (uuid) | yes |
| platform | "windows" \| "android_apk" \| "android_aab" \| "web" \| "linux" \| "macos" \| "ios" \| "other" | yes |
| version | string | yes |
| version_code | integer | yes |
| channel | "stable" \| "beta" \| "internal" | yes |
| distribution | "direct" \| "play_store" | no |

### GET /api/releases/:id

Access: `releases.read`

### PATCH /api/releases/:id

Access: `releases.write`

| Field | Type | Required |
|---|---|---|
| notes | string \| null | no |
| notes_ur | string \| null | no |
| min_version_code | integer | no |
| rollout_percent | integer | no |
| restricted | boolean | no |
| customers | string (uuid)[] | no |

### POST /api/releases/:id/mark-tested

Access: `releases.write`

| Field | Type | Required |
|---|---|---|
| test_note | string | yes |

### POST /api/releases/:id/package

Access: `releases.write`

### POST /api/releases/:id/publish

Access: `releases.publish`

| Field | Type | Required |
|---|---|---|
| scheduled_at | any \| null | no |

### POST /api/releases/:id/withdraw

Access: `releases.publish`

| Field | Type | Required |
|---|---|---|
| reason | string | yes |

## /api/reports

### GET /api/reports

Access: `reports.read`

### GET /api/reports/:key

Access: `reports.read`

## /api/requests

### GET /api/requests

Access: `licenses.read`

### POST /api/requests/:id/decide

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| approve | boolean | yes |
| customer_id | string (uuid) \| null | no |

## /api/reseller-orders

### GET /api/reseller-orders

Access: `resellers.read`

### POST /api/reseller-orders/:id/decide

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| approve | boolean | yes |
| start_now | boolean | no |
| reason | string \| null | no |

## /api/reseller

### GET /api/reseller/commissions

Access: `reseller`

### GET /api/reseller/customers

Access: `reseller`

### POST /api/reseller/customers

Access: `reseller`

| Field | Type | Required |
|---|---|---|
| type | "individual" \| "business" \| "organization" | no |
| name | string | yes |
| business_name | string \| null | no |
| phone | string | yes |
| email | string (email) \| string \| null | no |
| address | string \| null | no |
| city | string \| null | no |

### PATCH /api/reseller/customers/:id

Access: `reseller`

| Field | Type | Required |
|---|---|---|
| type | "individual" \| "business" \| "organization" | no |
| name | string | no |
| business_name | string \| null | no |
| phone | string | no |
| email | string (email) \| string \| null | no |
| address | string \| null | no |
| city | string \| null | no |

### GET /api/reseller/licenses

Access: `reseller`

### GET /api/reseller/offers

Access: `reseller`

### GET /api/reseller/orders

Access: `reseller`

### POST /api/reseller/orders

Access: `reseller`

| Field | Type | Required |
|---|---|---|
| customer_id | string (uuid) | yes |
| plan_id | string (uuid) | yes |
| note | string \| null | no |

### GET /api/reseller/payments

Access: `reseller`

### GET /api/reseller/summary

Access: `reseller`

## /api/resellers

### GET /api/resellers

Access: `resellers.read`

### POST /api/resellers

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| business_name | string \| null | no |
| phone | string | yes |
| email | string (email) \| string \| null | no |
| city | string \| null | no |
| discount_percent | number | no |
| commission_percent | number | no |
| monthly_target_p | integer | no |

### GET /api/resellers/:id

Access: `resellers.read`

### PATCH /api/resellers/:id

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| business_name | string \| null | no |
| phone | string | no |
| email | string (email) \| string \| null | no |
| city | string \| null | no |
| discount_percent | number | no |
| commission_percent | number | no |
| monthly_target_p | integer | no |

### POST /api/resellers/:id/login

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| email | string (email) | yes |

### POST /api/resellers/:id/pay-commission

Access: `finance.write`

| Field | Type | Required |
|---|---|---|
| reference | string | yes |

### PUT /api/resellers/:id/products

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| products | { product_id, discount_percent, commission_percent }[] | yes |

### POST /api/resellers/:id/status

Access: `resellers.write`

| Field | Type | Required |
|---|---|---|
| status | "active" \| "suspended" \| "archived" | yes |

## /api/sales

### POST /api/sales

Access: `licenses.write`

| Field | Type | Required |
|---|---|---|
| action | "new" \| "renew" \| "change" | yes |
| customer_id | string (uuid) | yes |
| plan_id | string (uuid) | yes |
| license_id | string (uuid) | no |
| discount_p | integer | no |
| start_now | boolean | no |
| credit_unused | boolean | no |
| note | string \| null | no |
| payment | { amount_p, method, reference } \| null | no |

## /api/settings

### GET /api/settings

Access: `settings.write`

### PUT /api/settings/:key

Access: `settings.write`

## /api/staff

### GET /api/staff

Access: `staff`

## /api/subscriptions

### GET /api/subscriptions

Access: `licenses.read`

### POST /api/subscriptions/:id/cancel

Access: `licenses.write`

### GET /api/subscriptions/:id/events

Access: `licenses.read`

## /api/ticket-categories

### GET /api/ticket-categories

Access: `login`

### POST /api/ticket-categories

Access: `kb.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |

### PATCH /api/ticket-categories/:id

Access: `kb.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| status | "active" \| "archived" | no |

### DELETE /api/ticket-categories/:id

Access: `kb.write`

## /api/tickets

### GET /api/tickets

Access: `login`

### POST /api/tickets

Access: `login`

| Field | Type | Required |
|---|---|---|
| subject | string | yes |
| body | string | yes |
| product_id | string (uuid) \| null | no |
| category_id | string (uuid) \| null | no |
| priority | "low" \| "normal" \| "high" \| "urgent" | no |
| customer_id | string (uuid) | no |
| file_id | string (uuid) \| null | no |

### GET /api/tickets/:id

Access: `login`

### PATCH /api/tickets/:id

Access: `support.write`

| Field | Type | Required |
|---|---|---|
| status | "open" \| "in_progress" \| "waiting" \| "resolved" \| "closed" | no |
| priority | "low" \| "normal" \| "high" \| "urgent" | no |
| assigned_to | string (uuid) \| null | no |
| category_id | string (uuid) \| null | no |
| resolution | string \| null | no |

### POST /api/tickets/:id/reply

Access: `login`

| Field | Type | Required |
|---|---|---|
| body | string | yes |
| internal | boolean | no |
| file_id | string (uuid) \| null | no |

## /api/users

### GET /api/users

Access: `users.write`

### POST /api/users

Access: `users.write`

| Field | Type | Required |
|---|---|---|
| name | string | yes |
| email | string (email) | yes |
| role | "super_admin" \| "admin" \| "finance_manager" \| "product_manager" \| "license_manager" \| "support_agent" | yes |
| grants | "dashboard.read" \| "products.read" \| "products.write" \| "plans.write" \| "customers.read" \| "customers.write" \| "customers.export" \| "licenses.read" \| "licenses.write" \| "devices.read" \| "devices.write" \| "finance.read" \| "finance.write" \| "releases.read" \| "releases.write" \| "releases.publish" \| "resellers.read" \| "resellers.write" \| "support.read" \| "support.write" \| "kb.write" \| "reports.read" \| "notifications.write" \| "settings.write" \| "users.write" \| "audit.read" \| "backups.manage" \| "keys.manage"[] | no |
| revokes | "dashboard.read" \| "products.read" \| "products.write" \| "plans.write" \| "customers.read" \| "customers.write" \| "customers.export" \| "licenses.read" \| "licenses.write" \| "devices.read" \| "devices.write" \| "finance.read" \| "finance.write" \| "releases.read" \| "releases.write" \| "releases.publish" \| "resellers.read" \| "resellers.write" \| "support.read" \| "support.write" \| "kb.write" \| "reports.read" \| "notifications.write" \| "settings.write" \| "users.write" \| "audit.read" \| "backups.manage" \| "keys.manage"[] | no |

### PATCH /api/users/:id

Access: `users.write`

| Field | Type | Required |
|---|---|---|
| name | string | no |
| role | "super_admin" \| "admin" \| "finance_manager" \| "product_manager" \| "license_manager" \| "support_agent" | no |
| status | "active" \| "disabled" | no |
| grants | "dashboard.read" \| "products.read" \| "products.write" \| "plans.write" \| "customers.read" \| "customers.write" \| "customers.export" \| "licenses.read" \| "licenses.write" \| "devices.read" \| "devices.write" \| "finance.read" \| "finance.write" \| "releases.read" \| "releases.write" \| "releases.publish" \| "resellers.read" \| "resellers.write" \| "support.read" \| "support.write" \| "kb.write" \| "reports.read" \| "notifications.write" \| "settings.write" \| "users.write" \| "audit.read" \| "backups.manage" \| "keys.manage"[] | no |
| revokes | "dashboard.read" \| "products.read" \| "products.write" \| "plans.write" \| "customers.read" \| "customers.write" \| "customers.export" \| "licenses.read" \| "licenses.write" \| "devices.read" \| "devices.write" \| "finance.read" \| "finance.write" \| "releases.read" \| "releases.write" \| "releases.publish" \| "resellers.read" \| "resellers.write" \| "support.read" \| "support.write" \| "kb.write" \| "reports.read" \| "notifications.write" \| "settings.write" \| "users.write" \| "audit.read" \| "backups.manage" \| "keys.manage"[] | no |

### POST /api/users/:id/invite

Access: `users.write`

### POST /api/users/:id/reset-mfa

Access: `users.write`

## /v1/activate

### POST /v1/activate

Access: `public`

| Field | Type | Required |
|---|---|---|
| product | string | yes |
| key | string | yes |
| device_code | string | yes |
| device_name | string \| null | no |
| os | string \| null | no |
| app_version | string \| null | no |
| public_key | string | yes |

## /v1/download

### GET /v1/download/:token

Access: `public`

## /v1/products

### GET /v1/products/:code/keys

Access: `public`

## /v1/refresh

### POST /v1/refresh

Access: `public`

## /v1/updates

### POST /v1/updates/check

Access: `public`

### POST /v1/updates/report

Access: `public`
