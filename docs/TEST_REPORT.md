# Test report

23 December 2026, version 0.3.0. Real PostgreSQL, real encryption, real backup and restore.

Result: **56 passed, 0 failed, 1 run separately** (it needs R2/S3 and passed against a local S3 server). Numbers 01-30 match section 24 of the specification. GitHub runs all of this again on every change (Actions, Check).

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
- PASS: customers come in from Excel text: check first, then save, no duplicates
- PASS: old ZDM and Karigar licenses come in only with a valid signature, and can be renewed
- PASS: forgotten password: same answer for every email, link works once, not visible to staff
- PASS: outside backup copy is read back and compared (with R2/S3 only) # SKIP
- PASS: missed daily backup is made later; credit for unused days uses real money only
- PASS: two backups asked for at the same time both finish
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

- **Windows Server 2025** (GitHub machine): START.bat in a folder with spaces, password and security code, sale, ZDM license, upload, verified backup, forced power-off, start again, records still there. Also: opened twice, and login reset.
- **Real ZDM and Karigar license code**: accepts licenses made here; licenses and a key file made by their generators are accepted here.
- Dart SDK against a real server: activation, offline check, refresh, broken download continued, changed file refused, offline request.
- Online server package (Docker): builds, starts, makes a verified backup, restarts.
- Browser (Chromium): all admin pages, sale, update to customer download, renewal, ticket, reseller order, both imports. No page errors. Phone width: no sideways scrolling on the pages checked.

## Found and fixed while testing

- Backups failed in the online server package because of a folder permission.
- Customer page and dashboard database errors; a test now opens every admin page.
- A lost database connection could stop the server.

- A laptop that was off at night missed its daily backup.
- Opening START.bat twice stopped the database of the running copy.

## Not tested

- An ordinary Windows 10 or 11 PC with its own antivirus.
- The full ZDM and Karigar apps on a device (only their license code was run).
- A public internet server, real R2, a real email provider, heavy load.
