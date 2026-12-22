// Runs only from scripts/dart-e2e.ts, against a real server and database.
import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:zahi_cloud/zahi_cloud.dart';

void main() {
  final env = Platform.environment['ZBC_E2E'];
  test('activate, check offline, refresh, update, resume, verify', () async {
    final f = jsonDecode(env!) as Map;
    final keys = (f['keys'] as Map).cast<String, String>();
    final product = f['product'] as String;
    final me = await DeviceIdentity.create();
    final c = ZahiCloudClient(f['url'] as String, me);
    final r = await c.activate(product: product, key: f['key'] as String, deviceCode: 'dart-device-1', deviceName: 'دکان', os: 'Windows 11');
    expect(r['status'], 'active');
    final l = await checkLicense(r['license'] as String, keys: keys, product: product, deviceCode: 'dart-device-1');
    expect(l.state, 'active');
    expect(l.allows('stock'), isTrue);
    expect(l.allows('other'), isFalse);
    expect((await c.refresh())['license'], isNotNull);
    await expectLater(ZahiCloudClient(f['url'] as String, await DeviceIdentity.create(), deviceId: c.deviceId).refresh(), throwsA(isA<ZahiCloudException>()));

    final u = (await c.checkUpdates('windows', 1))!;
    final dir = await Directory.systemTemp.createTemp('zbc');
    final file = File('${dir.path}/setup.exe');
    final whole = File(f['file'] as String).readAsBytesSync();
    file.writeAsBytesSync(whole.sublist(0, 1000)); // a download that broke early
    await c.download(u, file);
    expect(file.readAsBytesSync(), whole);
    Future<String?> check({int now = 1}) => checkUpdate(u, file, keys: keys, product: product, platform: 'windows', currentVersionCode: now);
    expect(await check(), isNull);
    expect(await check(now: 99), 'old_version');
    await c.report(u['release_id'] as String, 'installed');
    file.writeAsBytesSync([...whole.sublist(1), 0]);
    expect(await check(), 'checksum');
    expect(await checkUpdate({...u, 'manifest': (u['manifest'] as String).replaceFirst('1.5.0', '1.6.0')}, file, keys: keys, product: product, platform: 'windows', currentVersionCode: 1), 'signature');
    await dir.delete(recursive: true);

    final req = await offlineRequest(await DeviceIdentity.create(), product: product, key: f['key'] as String, deviceCode: 'dart-device-2');
    File(f['out'] as String).writeAsStringSync(req);
  }, skip: env == null ? 'needs scripts/dart-e2e.ts' : null);
}
