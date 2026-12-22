// Uses the real license packages of Zahi Distribution Manager and Zahi Karigar.
import 'dart:convert';
import 'dart:io';

import 'package:cryptography/cryptography.dart';
import 'package:test/test.dart';
import 'package:zahi_license/zahi_license.dart' as zkl;
import 'package:zdm_license/signing.dart' as zdms;
import 'package:zdm_license/zdm_license.dart' as zdm;

void main() {
  final f = jsonDecode(Platform.environment['COMPAT']!) as Map;
  final zd = f['zdm'] as Map, zk = f['zkl'] as Map;
  test('the real apps accept licenses made by Zahi Business Cloud', () async {
    final a = await zdm.LicenseVerifier(base64Url.encode(base64Decode(zd['pub'] as String)).replaceAll('=', '')).verify(zd['token'] as String);
    expect(a.machine, 'K7QM-2XHD-9PLA-TT4C');
    expect(a.plan, 'professional');
    expect(a.businessName, 'زاہی ٹریڈرز');
    expect(a.expiresAt!.isAfter(DateTime.now()), isTrue);
    final b = await zkl.verifyLicense(zk['token'] as String, {zk['kid'] as String: zk['pub'] as String});
    expect(b.product, 'zahi_karigar');
    expect(b.deviceCode, 'K7QM-2XHD-9PLA-TT4C');
  });
  test('licenses made by the real License Generators', () async {
    final zdKey = await Ed25519().newKeyPairFromSeed(base64Decode(zd['seed'] as String));
    final kp = await Ed25519().newKeyPairFromSeed(base64Decode(zk['seed'] as String));
    final now = DateTime.now().toUtc();
    final z = await zdms.LicenseSigner(zdKey).sign(zdm.License(id: 'OLD-ZDM', customerName: 'Old', businessName: 'Shop', phone: '03451234567', plan: 'standard', machine: 'K7QM-2XHD-9PLA-TT4C', maxDevices: 1, modules: const [], issuedAt: now, expiresAt: null));
    final k = await zkl.signLicense(
        zkl.LicenseData.fromJson({
          'license_id': 'OLD-ZKL', 'product': 'zahi_karigar', 'licensee': 'Old Karigar', 'phone': '03457654321', 'type': 'annual', 'features': ['*'], 'device_code': 'K7QM-2XHD-9PLA-TT4C', //
          'issued_at': now.toIso8601String(), 'valid_from': now.toIso8601String(), 'expires_at': now.add(const Duration(days: 365)).toIso8601String(), 'max_users': 0, 'supersedes': null, 'note': null, //
        }),
        kp,
        zk['kid'] as String);
    File(f['out'] as String).writeAsStringSync(jsonEncode({'zdm': z, 'zkl': k, 'zkkey': await zkl.SigningKeys.exportEncrypted(kp, 'a long pass phrase')}));
  });
}
