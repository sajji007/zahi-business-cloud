# Security

- Passwords: scrypt. Super Admin must use an authenticator code; codes and recovery codes work once. Five wrong passwords lock an account for 15 minutes (editable).
- Sessions: random token in an HttpOnly, SameSite=Strict cookie; only its hash is stored. Changing a password ends other sessions.
- Permissions: checked on the server for every call. Customer and reseller queries are tied to the ID in the session.
- License keys: 100 random bits, stored only as a keyed hash, shown once.
- Signing keys: Ed25519, one per product for licenses and another for updates, encrypted with AES-256-GCM. No screen or API returns a private key.
- Uploads: limited size, pictures checked by content, always sent as downloads except logos.
- The server refuses cross-site requests, limits attempts, sets browser protection headers, and hides internal errors.

## MASTER_KEY

It opens signing keys, authenticator secrets and backups. Keep two copies away from the server, never on GitHub or WhatsApp. If it is lost, backups cannot be opened. If it is stolen, replace every signing key.

## Existing products

Before a product is sold, its license signing key must never have been in a public place. If it was, make a new key here and release an app build with the new public key. Making a repository private later does not undo copies already taken.
