# Implementation report

The platform runs with a real database, three portals, licensing, money, updates, resellers, support, notifications, reports and verified backups. 150 API calls, all listed in docs/API.md. It is **not finished as a commercial release**: PROJECT_STATUS.md marks phases 6, 10, 13, 15 and 17 as partly done, and it has not run on a real server or a customer's device.

## Choices made

- Nine products use the new license format. ZDM and Karigar use the format they already have, so the apps need no change. Zahi POS has its own system today; it is set to the new format and needs work in the app.
- License starts when fully paid, unless staff choose "start now". Editable per product.
- No prices were invented. Plans must be added by the owner.
- A plan change starts a new full period at the new price; unused days are not credited. Staff can give a discount.
- Commission is on money received without tax, and is reduced by refunds.
- Refunding does not stop a license by itself. Staff decide.
- An app without a valid license should be read-only, never locked away from its data.

## Limits

- An offline device cannot be switched off from here before its license ends.
- Password reset by email is not self-service; staff send a link.
- One server process only.
