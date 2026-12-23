# Connecting a Zahi Tech app

Each product has a license format. Private keys stay on the server; apps contain public keys only.

| Format | For | Customer does |
|---|---|---|
| `zdm1` | Zahi Distribution Manager as it is today | Sends the 16-letter code, pastes the answer |
| `zkl1` | Zahi Karigar as it is today | Same, with the .zkl text |
| `zbc1` | New apps and next versions | Types a license key once, or uses offline request text |

**ZDM and Karigar need no app change**, if their existing signing key is added first (Product, Signing keys, Add key). Licenses issued earlier keep working. Bring them in with Licenses, Bring in old licenses.

## zbc1 license

`ZBC1.<base64url JSON>.<base64url Ed25519 signature of those exact JSON bytes>`

JSON: `v, kid, lid, no, product, customer, business, type, tier, device, max_devices, features, iat, nbf, exp, grace_days, recheck_by`. `exp: null` is lifetime. `recheck_by: null` means the app never needs the server.

Check in this order, all offline: signature with the public key for `kid`; product; device; clock (more than 48 hours behind the last seen date or `iat`); expiry and grace; `recheck_by`. When a check fails the app becomes **read-only**: the customer can always open, print, export and back up their data. Never delete or hide data.

For Flutter use `sdk/dart` (package `zahi_cloud`): license check, offline request, activation, refresh, and update download with resume and verification. For Node or Electron use `sdk/zahi-license.mjs`. `sdk/test-vectors/zbc1.json` holds cases with expected answers; both SDKs pass all of them.

## Offline activation

1. App makes its own Ed25519 key pair once and keeps it in private storage.
2. App shows `ZBCREQ1.<JSON>.<signature by that key>` with product, key, device_code, device_name, os, public_key.
3. Staff (Licenses, Offline activation) or the customer (portal) pastes it and gets the signed license text.
4. App checks and saves it. Renewal is the same: paste the new text.

## Online activation

`POST /v1/activate`, then optional `POST /v1/refresh` when internet is available. No internet is not an error: keep using the saved license. Later calls carry `x-zbc-device`, `x-zbc-time` and `x-zbc-signature` = Ed25519 of `METHOD\npath\ntime\nsha256(body)`. Each signature works once, so put a random value in the body.

## Updates

1. `POST /v1/updates/check` with `platform` and `version_code`. `update: null` means nothing new.
2. Show the notes. The customer chooses to install or not.
3. Download from `download_url` (works one hour, supports Range to continue a broken download).
4. Verify with the **update** public key: signature of `manifest`, product, platform, version, then size and SHA-256 of the file. Stop if anything fails.
5. Back up local data, install, check that the app starts, then `POST /v1/updates/report`.

Windows: start the installer with normal permission prompts. Android: hand the APK to the system installer, or open Play Store; silent installation is not possible.

## Limits to know

A device that never goes online cannot be told about a suspension, reset or refund. Its license works until its end date. For that risk sell shorter terms, or an online-only plan.
