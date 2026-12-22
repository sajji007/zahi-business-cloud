// Zahi Business Cloud client SDK (JavaScript). No dependencies; works in Node and Electron.
// It holds PUBLIC keys only. Everything except the calls in ZbcClient works without internet.
import crypto from 'node:crypto';
const SPKI = Buffer.from('302a300506032b6570032100', 'hex'), DAY = 86400e3;
const pubKey = (b64) => crypto.createPublicKey({ key: Buffer.concat([SPKI, Buffer.from(b64, 'base64')]), format: 'der', type: 'spki' });
const check = (data, sig, pub) => { try { return crypto.verify(null, data, pubKey(pub), sig); } catch { return false; } };

/** Makes this device's own key pair. Save it once in the app's private storage. */
export function newDeviceIdentity() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  return { private_key: privateKey.export({ format: 'pem', type: 'pkcs8' }), public_key: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64') };
}
/**
 * Checks a license with no internet. keys = { kid: base64PublicKey } built into the app.
 * lastSeen = the latest date the app has ever recorded, used to notice a clock moved back.
 * canWrite false means read-only: the customer can still open, print, export and back up all data.
 */
export function checkLicense(token, { keys, product, deviceCode, now = new Date(), lastSeen = null }) {
  const no = (state) => ({ state, canWrite: false, license: null });
  const [tag, p, s] = String(token ?? '').replace(/\s+/g, '').split('.');
  if (tag !== 'ZBC1' || !p || !s) return no('invalid');
  const raw = Buffer.from(p, 'base64url'); let l;
  try { l = JSON.parse(raw.toString()); } catch { return no('invalid'); }
  if (!l || !Object.hasOwn(keys, l.kid) || !check(raw, Buffer.from(s, 'base64url'), keys[l.kid])) return no('invalid');
  const out = (state, canWrite, extra = {}) => ({ state, canWrite, license: l, ...extra });
  if (l.product !== product) return out('wrong_product', false);
  if (l.device !== deviceCode) return out('wrong_device', false);
  const t = now.getTime();
  if ((lastSeen && t < new Date(lastSeen).getTime() - 2 * DAY) || t < Date.parse(l.iat) - 2 * DAY) return out('clock_wrong', false);
  if (l.exp) { const end = Date.parse(l.exp); if (t >= end + l.grace_days * DAY) return out('expired', false); if (t >= end) return out('grace', true); }
  if (l.recheck_by && t >= Date.parse(l.recheck_by)) return out('check_needed', false);
  return out('active', true, { daysLeft: l.exp ? Math.ceil((Date.parse(l.exp) - t) / DAY) : null });
}
/** Text for offline activation. The customer sends it by WhatsApp or uploads it in the portal, then pastes the signed answer. */
export function offlineRequest(identity, { product, key, deviceCode, deviceName, os, appVersion }) {
  const j = Buffer.from(JSON.stringify({ product, key, device_code: deviceCode, device_name: deviceName, os, app_version: appVersion, public_key: identity.public_key }));
  return `ZBCREQ1.${j.toString('base64url')}.${crypto.sign(null, j, identity.private_key).toString('base64url')}`;
}
/** Checks a downloaded update. Install only when this returns ok: true. */
export function checkUpdate(update, fileStream, { keys, product, platform, currentVersionCode }) {
  const m = JSON.parse(update.manifest); const no = (reason) => ({ ok: false, reason });
  return (async () => {
    if (!Object.hasOwn(keys, update.kid) || m.kid !== update.kid || !check(Buffer.from(update.manifest), Buffer.from(update.signature, 'base64'), keys[update.kid])) return no('signature');
    if (m.product !== product || m.platform !== platform) return no('wrong_product');
    if (m.version_code <= currentVersionCode && !update.rollback) return no('old_version');
    if (m.min_version_code > currentVersionCode) return no('not_compatible');
    const h = crypto.createHash('sha256'); let size = 0; for await (const c of fileStream) { h.update(c); size += c.length; }
    return size === m.size && h.digest('hex') === m.sha256 ? { ok: true, manifest: m } : no('checksum');
  })();
}
export class ZbcClient {
  constructor({ baseUrl, identity, deviceId = null, fetch: f = globalThis.fetch }) { Object.assign(this, { baseUrl, identity, deviceId, f }); }
  async activate({ product, key, deviceCode, deviceName, os, appVersion }) {
    const r = await this.#send('/v1/activate', { product, key, device_code: deviceCode, device_name: deviceName, os, app_version: appVersion, public_key: this.identity.public_key }, false); this.deviceId = r.device_id; return r;
  }
  refresh() { return this.#send('/v1/refresh', { n: crypto.randomUUID() }); }
  checkUpdates(platform, version_code, version) { return this.#send('/v1/updates/check', { platform, version_code, version, n: crypto.randomUUID() }); }
  report(release_id, status, detail) { return this.#send('/v1/updates/report', { release_id, status, detail, n: crypto.randomUUID() }); }
  signedHeaders(path, body, ts = Math.floor(Date.now() / 1000)) {
    const text = `POST\n${path}\n${ts}\n${crypto.createHash('sha256').update(body).digest('hex')}`;
    return { 'content-type': 'application/json', 'x-zbc-device': this.deviceId, 'x-zbc-time': String(ts), 'x-zbc-signature': crypto.sign(null, Buffer.from(text), this.identity.private_key).toString('base64') };
  }
  async #send(path, data, signed = true) {
    const body = JSON.stringify(data); const r = await this.f(this.baseUrl + path, { method: 'POST', body, headers: signed ? this.signedHeaders(path, body) : { 'content-type': 'application/json' } });
    const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error?.message ?? 'Server error'), { code: j.error?.code, status: r.status }); return j;
  }
}
