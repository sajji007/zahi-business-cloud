import 'dart:convert';
import 'dart:io';

import 'package:test/test.dart';
import 'package:zahi_cloud/zahi_cloud.dart';

void main() {
  final v = jsonDecode(File('../test-vectors/zbc1.json').readAsStringSync()) as Map;
  for (final c in v['cases'] as List) {
    test('shared vector: ${c['name']}', () async {
      final r = await checkLicense(c['token'] as String,
          keys: (v['keys'] as Map).cast<String, String>(), product: c['product'] as String, deviceCode: c['deviceCode'] as String, now: DateTime.parse(c['now'] as String), lastSeen: c['lastSeen'] == null ? null : DateTime.parse(c['lastSeen'] as String));
      expect({'state': r.state, 'canWrite': r.canWrite}, c['expect']);
    });
  }
  test('empty and broken text is invalid', () async {
    for (final s in [null, '', 'a.b.c', 'ZBC1.e30.AAAA', 'ZBC1.%.%']) {
      expect((await checkLicense(s, keys: const {}, product: 'x', deviceCode: 'y')).state, 'invalid');
    }
  });
}
