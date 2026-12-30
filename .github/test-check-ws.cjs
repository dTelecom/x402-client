'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const checkWs = require('./check-ws.cjs');
const maintenance = require('./maintenance/ws.cjs');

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

const reviewedAt = new Date('2026-12-30T00:00:00Z');
const lookup = () => ({
  name: 'viem',
  'dist-tags': { latest: '2.58.16' },
  versions: {
    '2.58.15': { version: '2.58.15', dependencies: { ws: '8.23.1' } },
    '2.58.16': { version: '2.58.16', dependencies: { ws: '8.23.1' } },
  },
});

function reviewedLock(profile, version) {
  const sdk = { name: '@dtelecom/x402-client', dependencies: { viem: '^2.0.0' } };
  const consumer = profile === 'published' ? {
    '': { dependencies: { [sdk.name]: '0.7.3' } },
    ['node_modules/' + sdk.name]: sdk,
  } : { '': sdk };
  return lock({
    ...consumer,
    'node_modules/viem': { version, dependencies: { ws: '8.23.1' } },
    'node_modules/ws': { version: '8.23.1' },
  });
}

test('maintenance reviews each viem profile separately and does not clear release findings', (t) => {
  // Keep the synthetic warnings out of the workflow summary.
  const summary = process.env.GITHUB_STEP_SUMMARY;
  if (summary) {
    delete process.env.GITHUB_STEP_SUMMARY;
    t.after(() => { process.env.GITHUB_STEP_SUMMARY = summary; });
  }
  const log = t.mock.method(console, 'log', () => {});
  for (const [profile, version, other] of [
    ['locked', '2.58.15', '2.58.16'],
    ['published', '2.58.16', '2.58.15'],
  ]) {
    const graph = reviewedLock(profile, version);
    maintenance(graph, profile, lookup, reviewedAt);
    assert.ok(log.mock.calls.at(-1).arguments[0].includes(profile + ' runtime · viem ' + version));
    assert.equal(checkWs(graph).length, 1);
    for (const unreviewed of [other, '2.58.17']) {
      assert.throws(() => maintenance(reviewedLock(profile, unreviewed), profile, lookup, reviewedAt), /Review .* viem/);
    }
    assert.throws(() => maintenance(graph, profile, lookup, new Date('2027-01-22T00:00:00Z')), /Reassess/);
  }
});

test('a different ws requirement or a new vulnerable path needs review', () => {
  const graph = reviewedLock('published', '2.58.16');
  const registry = lookup();
  registry.versions['2.58.16'].dependencies.ws = '8.23.4';
  assert.throws(() => maintenance(graph, 'published', () => registry, reviewedAt), /changed its ws requirement/);
  graph.packages['node_modules/other'] = { dependencies: { ws: '8.23.1' } };
  assert.throws(() => maintenance(graph, 'published', lookup, reviewedAt), /New ws consumer/);
});
