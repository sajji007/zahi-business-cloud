/// Zahi Business Cloud client. Holds PUBLIC keys only.
/// Everything except [ZahiCloudClient] works without internet.
library;

import 'dart:convert';
import 'dart:io';
import 'dart:math';

import 'package:crypto/crypto.dart' as hash;
import 'package:cryptography/cryptography.dart';

List<int> _unb64(String s) => base64Url.decode(base64Url.normalize(s));
String _b64(List<int> b) => base64Url.encode(b).replaceAll('=', '');

Future<bool> _verify(List<int> data, List<int> sig, String publicKey) async {
  try {
    if (sig.length != 64) return false;
    return await Ed25519().verify(data,
        signature: Signature(sig, publicKey: SimplePublicKey(base64Decode(publicKey), type: KeyPairType.ed25519)));
  } catch (_) {
    return false;
  }
}

/// Result of checking a license. When [canWrite] is false the app is read-only:
/// the customer can still open, print, export and back up all data.
class LicenseResult {
  final String state;
  final bool canWrite;
  final Map<String, Object?>? license;
  final int? daysLeft;
  const LicenseResult(this.state, this.canWrite, [this.license, this.daysLeft]);
  List<String> get features => ((license?['features'] as List?) ?? const []).cast<String>();

  /// An empty list in the license means that every feature is allowed.
  bool allows(String feature) => canWrite && (features.isEmpty || features.contains(feature));
}

/// [keys] is `{kid: base64PublicKey}` built into the app. [lastSeen] is the
/// latest time the app has ever saved; it shows a clock that was moved back.
Future<LicenseResult> checkLicense(String? token,
    {required Map<String, String> keys, required String product, required String deviceCode, DateTime? now, DateTime? lastSeen}) async {
  const invalid = LicenseResult('invalid', false);
  final parts = (token ?? '').replaceAll(RegExp(r'\s+'), '').split('.');
  if (parts.length != 3 || parts[0] != 'ZBC1') return invalid;
  final Map<String, Object?> l;
  try {
    final raw = _unb64(parts[1]);
    l = (jsonDecode(utf8.decode(raw)) as Map).cast<String, Object?>();
    final pub = keys[l['kid']];
    if (pub == null || !await _verify(raw, _unb64(parts[2]), pub)) return invalid;
  } catch (_) {
    return invalid;
  }
  if (l['product'] != product) return LicenseResult('wrong_product', false, l);
  if (l['device'] != deviceCode) return LicenseResult('wrong_device', false, l);
  DateTime? at(String k) => l[k] == null ? null : DateTime.parse(l[k] as String).toUtc();
  final t = (now ?? DateTime.now()).toUtc();
  const slack = Duration(days: 2);
  if ((lastSeen != null && t.isBefore(lastSeen.toUtc().subtract(slack))) || t.isBefore(at('iat')!.subtract(slack))) {
    return LicenseResult('clock_wrong', false, l);
  }
  final exp = at('exp');
  if (exp != null && !t.isBefore(exp)) {
    final end = exp.add(Duration(days: (l['grace_days'] as num).toInt()));
    return t.isBefore(end) ? LicenseResult('grace', true, l, 0) : LicenseResult('expired', false, l);
  }
  final recheck = at('recheck_by');
  if (recheck != null && !t.isBefore(recheck)) return LicenseResult('check_needed', false, l);
  return LicenseResult('active', true, l, exp == null ? null : (exp.difference(t).inMinutes / 1440).ceil());
}

/// This device's own key pair. Create once, then keep [seed] in private storage.
class DeviceIdentity {
  final List<int> seed;
  final SimpleKeyPair _pair;
  final String publicKey;
  DeviceIdentity._(this.seed, this._pair, this.publicKey);
  static Future<DeviceIdentity> fromSeed(List<int> seed) async {
    final p = await Ed25519().newKeyPairFromSeed(seed);
    return DeviceIdentity._(List.unmodifiable(seed), p, base64Encode((await p.extractPublicKey()).bytes));
  }

  static Future<DeviceIdentity> create() {
    final r = Random.secure();
    return fromSeed(List.generate(32, (_) => r.nextInt(256)));
  }

  Future<List<int>> sign(List<int> data) async => (await Ed25519().sign(data, keyPair: _pair)).bytes;
}

/// Text for offline activation. The customer sends it to Zahi Tech or pastes it
/// in the customer portal, then pastes the signed answer into the app.
Future<String> offlineRequest(DeviceIdentity me,
    {required String product, required String key, required String deviceCode, String? deviceName, String? os, String? appVersion}) async {
  final j = utf8.encode(jsonEncode({
    'product': product, 'key': key, 'device_code': deviceCode, 'device_name': deviceName, 'os': os, 'app_version': appVersion, 'public_key': me.publicKey, //
  }));
  return 'ZBCREQ1.${_b64(j)}.${_b64(await me.sign(j))}';
}

class ZahiCloudException implements Exception {
  final String code, message;
  const ZahiCloudException(this.code, this.message);
  @override
  String toString() => message;
}

/// Online calls. No internet is not an error for the app: keep using the saved license.
class ZahiCloudClient {
  final Uri baseUrl;
  final DeviceIdentity me;
  String? deviceId;
  ZahiCloudClient(String baseUrl, this.me, {this.deviceId}) : baseUrl = Uri.parse(baseUrl);

  /// Returns `status` (active or pending), `device_id` (save it) and `license`.
  Future<Map<String, Object?>> activate({required String product, required String key, required String deviceCode, String? deviceName, String? os, String? appVersion}) async {
    final r = await _send('/v1/activate', {
      'product': product, 'key': key, 'device_code': deviceCode, 'device_name': deviceName, 'os': os, 'app_version': appVersion, 'public_key': me.publicKey, //
    }, signed: false);
    deviceId = r['device_id'] as String;
    return r;
  }

  /// Returns `state` and, after a renewal, the newest `license` to save.
  Future<Map<String, Object?>> refresh() => _send('/v1/refresh', {});

  /// Returns null when there is nothing new.
  Future<Map<String, Object?>?> checkUpdates(String platform, int versionCode, {String? version}) async =>
      ((await _send('/v1/updates/check', {'platform': platform, 'version_code': versionCode, 'version': version}))['update'] as Map?)?.cast<String, Object?>();

  /// [status] is downloaded, verified, installed, failed or rolled_back.
  Future<void> report(String releaseId, String status, [String? detail]) => _send('/v1/updates/report', {'release_id': releaseId, 'status': status, 'detail': detail});

  /// Downloads to [target]. A broken download continues from where it stopped when called again.
  Future<void> download(Map<String, Object?> update, File target, {void Function(int got, int total)? onProgress}) async {
    final total = (update['size'] as num).toInt();
    var have = await target.exists() ? await target.length() : 0;
    if (have > total) {
      await target.delete();
      have = 0;
    }
    if (have == total) return;
    final http = HttpClient()..connectionTimeout = const Duration(seconds: 20);
    try {
      final q = await http.getUrl(Uri.parse(update['download_url'] as String));
      if (have > 0) q.headers.set('range', 'bytes=$have-');
      final r = await q.close();
      if (r.statusCode != 200 && r.statusCode != 206) throw ZahiCloudException('download', 'Download failed (${r.statusCode})');
      if (r.statusCode == 200) have = 0;
      final out = target.openWrite(mode: have > 0 ? FileMode.append : FileMode.write);
      try {
        await for (final part in r) {
          out.add(part);
          have += part.length;
          if (have > total) throw const ZahiCloudException('download', 'Download is larger than expected');
          onProgress?.call(have, total);
        }
      } finally {
        await out.close();
      }
    } finally {
      http.close(force: true);
    }
  }

  Future<Map<String, Object?>> _send(String path, Map<String, Object?> data, {bool signed = true}) async {
    // The random value makes every signed request different; the server accepts each one once.
    final body = utf8.encode(jsonEncode({...data, if (signed) 'n': _b64(List.generate(12, (_) => Random.secure().nextInt(256)))}));
    final http = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    try {
      final q = await http.postUrl(baseUrl.resolve(path));
      q.headers.contentType = ContentType.json;
      if (signed) {
        final time = DateTime.now().millisecondsSinceEpoch ~/ 1000;
        q.headers.set('x-zbc-device', deviceId ?? '');
        q.headers.set('x-zbc-time', '$time');
        q.headers.set('x-zbc-signature', base64Encode(await me.sign(utf8.encode('POST\n$path\n$time\n${hash.sha256.convert(body)}'))));
      }
      q.contentLength = body.length;
      q.add(body);
      final r = await q.close();
      final j = (jsonDecode(await utf8.decodeStream(r)) as Map).cast<String, Object?>();
      if (r.statusCode != 200) {
        final e = (j['error'] as Map?) ?? const {};
        throw ZahiCloudException('${e['code'] ?? 'server'}', '${e['message'] ?? 'Server error'}');
      }
      return j;
    } finally {
      http.close(force: true);
    }
  }
}

/// Returns null when the file is safe to install, or the reason when it is not.
Future<String?> checkUpdate(Map<String, Object?> update, File file,
    {required Map<String, String> keys, required String product, required String platform, required int currentVersionCode}) async {
  final text = update['manifest'] as String;
  final pub = keys[update['kid']];
  if (pub == null || !await _verify(utf8.encode(text), base64Decode(update['signature'] as String), pub)) return 'signature';
  final m = jsonDecode(text) as Map;
  if (m['kid'] != update['kid']) return 'signature';
  if (m['product'] != product || m['platform'] != platform) return 'wrong_product';
  if ((m['version_code'] as num) <= currentVersionCode && update['rollback'] != true) return 'old_version';
  if ((m['min_version_code'] as num) > currentVersionCode) return 'not_compatible';
  if (!await file.exists() || await file.length() != m['size']) return 'checksum';
  return (await hash.sha256.bind(file.openRead()).first).toString() == m['sha256'] ? null : 'checksum';
}
