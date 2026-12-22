import test from 'node:test'; import assert from 'node:assert/strict'; import fs from 'node:fs';
// @ts-ignore
import { checkLicense } from '../../sdk/zahi-license.mjs';
const v = JSON.parse(fs.readFileSync(new URL('../../sdk/test-vectors/zbc1.json', import.meta.url), 'utf8'));
for (const c of v.cases) test(`06/07 shared vector: ${c.name}`, () => { const r = checkLicense(c.token, { keys: v.keys, product: c.product, deviceCode: c.deviceCode, now: new Date(c.now), lastSeen: c.lastSeen }); assert.deepEqual({ state: r.state, canWrite: r.canWrite }, c.expect); });
