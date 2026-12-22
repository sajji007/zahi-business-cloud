# Test report

Run on 22 December 2026, Node 22.24, PostgreSQL 16. Real database, real encryption, real backup and restore.

Result: **51 passed, 0 failed.** Numbers 01-30 match section 24 of the specification.

- PASS: RFC 6238 security code vectors
- PASS: 01 admin login: MFA is forced, codes work once, recovery codes work once
- PASS: wrong passwords lock the account and logout ends the session
- PASS: 02/16 customer registers, sees only own data, and is never joined to an existing customer
- PASS: 03 product: permanent code, rename keeps licenses, archive and restore
- PASS: PATCH changes only the fields that were sent
- PASS: 24 every endpoint refuses strangers, and roles get only their own permissions
- PASS: the last Super Admin cannot be disabled
- PASS: 25 audit log records actions and cannot be changed
- PASS: 26 API security: cross-site block, headers, injection, bad input, rate limit
- PASS: invite link works once; password change ends other sessions
- PASS: settings and lists are editable and validated
- PASS: month arithmetic keeps the last day
- PASS: 04 license creation: random key, only a hash is stored
- PASS: unpaid license cannot be activated; it starts when the invoice is paid
- PASS: 05/06 online activation, then fully offline checks
- PASS: online-only plan carries a check date
- PASS: offline activation with a signed request, by staff and by the right customer only
- PASS: 07 expiry, renewal answer by check-in, suspend and revoke
- PASS: 08 device registration: limits, no takeover, signed requests work once
- PASS: two devices racing for the last place: only one wins
- PASS: approval mode waits for staff
- PASS: 09 device reset and replacement, by request or allowed self reset
- PASS: transfer needs staff, moves the license, clears devices; key can be replaced
- PASS: 28 products are isolated: keys and licenses of one never work in another
- PASS: signing keys are encrypted and never sent out
- PASS: changing the signing key keeps old licenses valid through the published key list
- PASS: ZDM: existing key is imported and the ZDM1 text passes the app rules
- PASS: Karigar: passphrase key file is opened and the ZKL1 file passes the app rules
- PASS: 10/11 subscription starts, early renewal keeps days, change and cancel
- PASS: 12/13/30 payments, invoice, tax, discount, refund arithmetic
- PASS: a customer screenshot never marks a payment as received
- PASS: 14/15 resellers: only approved products, own customers, right commission
- PASS: 17-21 update: upload, sign, test, publish, eligibility, download, verify, rollback
- PASS: scheduled release goes out at its time
- PASS: AAB is only for Play Store
- PASS: 22/23 backup is encrypted, restored and compared; damage and failure are reported
- PASS: 27 notifications: no duplicates, honest status, real SMTP delivery
- PASS: 29 customers never see each other: licenses, invoices, tickets, files, notes
- PASS: customer renews from the portal and pays
- PASS: all reports run, filter by date, and export safe CSV
- PASS: every read page of the admin, with real records, answers without a server error
- PASS: 06/07 shared vector: active
- PASS: 06/07 shared vector: grace
- PASS: 06/07 shared vector: expired
- PASS: 06/07 shared vector: wrong device
- PASS: 06/07 shared vector: wrong product
- PASS: 06/07 shared vector: clock moved back
- PASS: 06/07 shared vector: changed text
- PASS: 06/07 shared vector: lifetime
- PASS: 06/07 shared vector: check needed

## Other checks

- Browser (Chromium): every admin page opened; sale, ZDM text, device, payment, backup, update upload to customer download, renewal, ticket, reseller application and order all completed. No page errors. Phone width: no sideways scrolling on the pages checked.
- R2 driver: upload, download, resume and private files passed against a local S3 test server (moto), not Cloudflare.
- Trial launcher: first start, stop and second start passed on Linux.

## Found and fixed while testing

- Customer page failed with a database error; a test now opens every admin page with real records.
- A lost database connection could stop the server.
- Dashboard query error.

## Not tested

- START.bat and the trial on a real Windows PC.
- Docker build and an internet server.
- A real ZDM or Karigar app reading a license made here. The tests repeat the rules in their source code.
- Email through a real provider (a local mail server was used), real R2, heavy load.
