'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const checkWs = require('./check-ws.cjs');

const lock = (entries) => ({ lockfileVersion: 3, packages: { '': {}, ...entries } });

test('rejects affected versions and accepts upstream fixes on each branch', () => {
  for (const version of ['2.0.0', '3.3.3', '4.1.0', '5.2.9', '6.2.8', '7.5.15', '8.21.0', '8.23.1', '8.23.3']) {
    assert.equal(checkWs(lock({ 'node_modules/ws': { version } })).length, 1, version);
  }
  for (const version of ['5.2.10', '6.2.9', '7.5.16', '8.23.4', '8.23.10', '8.24.0']) {
    assert.deepEqual(checkWs(lock({ 'node_modules/ws': { version } })), [], version);
  }
});

test('a patched top-level install cannot hide nested or renamed copies', () => {
  const findings = checkWs(lock({
    'node_modules/ws': { version: '8.23.4' },
    'node_modules/viem/node_modules/ws': { version: '8.23.1' },
    'node_modules/renamed': { name: 'ws', version: '7.5.15' },
  }));
  assert.equal(findings.length, 2);
  assert.match(findings[0], /viem\/node_modules\/ws: ws@8\.23\.1/);
  assert.match(findings[1], /renamed: ws@7\.5\.15/);
});

test('accepts graphs without ws and rejects missing evidence or ambiguous versions', () => {
  assert.deepEqual(checkWs(lock({ 'node_modules/@other/ws': { version: '8.23.1' } })), []);
  assert.throws(() => checkWs({}), /lockfile/);
  assert.throws(() => checkWs(lock({})), /lockfile/);
  for (const version of [undefined, '8.23.4-rc.1']) {
    assert.equal(checkWs(lock({ 'node_modules/ws': { version } })).length, 1);
  }
});
