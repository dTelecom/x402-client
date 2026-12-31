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
  'dist-tags': { latest: '2.58.18' },
  versions: {
    '2.58.15': { version: '2.58.15', dependencies: { ws: '8.23.1' } },
    '2.58.18': { version: '2.58.18', dependencies: { ws: '8.23.1' } },
  },
});

function reviewedLock(profile, version) {
  const sdk = { version: '0.7.3', name: '@dtelecom/x402-client', dependencies: { viem: '^2.0.0' } };
  const consumer = profile === 'published' ? {
    '': { dependencies: { [sdk.name]: '0.7.3' } },
    ['node_modules/' + sdk.name]: sdk,
  } : { '': sdk };
  return lock({
    ...consumer,
    'node_modules/@x402/evm': { dependencies: { viem: '^2.48.11' } },
    'node_modules/viem': { version, dependencies: { ws: '8.23.1' } },
    'node_modules/ws': {
      version: '8.23.1', resolved: 'https://registry.npmjs.org/ws/-/ws-8.23.1.tgz',
      integrity: 'sha512-1rzWDSN0NOi3tpwgHsQExjWRoKUGtjCkJ2gZRaaRtzhYLboMytOI9pj9PU7yCgY37auqdd4OyLofZDbkeuZmPA==',
    },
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
    ['locked', '2.58.15', '2.58.18'],
    ['published', '2.58.18', '2.58.15'],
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
  const graph = reviewedLock('published', '2.58.18');
  const registry = lookup();
  registry.versions['2.58.18'].dependencies.ws = '8.23.4';
  assert.throws(() => maintenance(graph, 'published', () => registry, reviewedAt), /changed its ws requirement/);
  graph.packages['node_modules/other'] = { dependencies: { ws: '8.23.1' } };
  assert.throws(() => maintenance(graph, 'published', lookup, reviewedAt), /New ws consumer/);
});

const { reviews, verifyOsv, verifyNpm } = require('./maintenance/ws-reports.cjs');
const vector = 'AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H';

test('OSV warnings require exactly the four reviewed ws advisories and revisions', () => {
  const match = {
    package: { name: 'ws', version: '8.23.1' },
    vulnerabilities: reviews.map(([id, cve, modified]) => ({
      id, aliases: [cve], modified, database_specific: { severity: 'HIGH' },
      severity: [{ type: 'CVSS_V3', score: 'CVSS:3.1/' + vector }],
    })),
  };
  const scan = (...packages) => ({ results: [{ packages }] });
  assert.equal(match.vulnerabilities.length, 4);
  verifyOsv(scan(match), true);
  verifyOsv(scan({ package: { name: 'ws', version: '8.23.4' } }), false);
  assert.throws(() => verifyOsv(scan(match), false));
  assert.throws(() => verifyOsv(scan(match, match), true));
  for (const change of [{ id: 'new' }, { modified: 'later' }, { aliases: [] }, { severity: [] }]) {
    const changed = structuredClone(match);
    Object.assign(changed.vulnerabilities[0], change);
    assert.throws(() => verifyOsv(scan(changed), true));
  }
  match.vulnerabilities.pop();
  assert.throws(() => verifyOsv(scan(match), true));
});

function audit(affected) {
  const count = affected ? 4 : 0;
  const report = {
    auditReportVersion: 2, vulnerabilities: {},
    metadata: {
      dependencies: { total: 19 },
      vulnerabilities: { info: 0, low: 0, moderate: 0, high: count, critical: 0, total: count },
    },
  };
  if (!affected) return report;
  const sdk = '@dtelecom/x402-client';
  const advisories = reviews.map(([id, , , fixed]) => ({
    url: 'https://github.com/advisories/' + id, name: 'ws', dependency: 'ws',
    severity: 'high', range: '>=8.0.0 <' + fixed, cvss: { score: 7.5, vectorString: 'CVSS:3.1/' + vector },
  }));
  for (const [name, via] of [[sdk, ['viem', '@x402/evm']], ['@x402/evm', ['viem']], ['viem', ['ws']], ['ws', advisories]]) {
    report.vulnerabilities[name] = {
      name, via, severity: 'high', fixAvailable: false, isDirect: name === sdk, nodes: ['node_modules/' + name],
    };
  }
  return report;
}

test('published audits reject scanner errors, mismatched results and available fixes', () => {
  verifyNpm(audit(true), true, 1);
  verifyNpm(audit(false), false, 0);
  assert.throws(() => verifyNpm(audit(false), true, 0));
  assert.throws(() => verifyNpm(audit(true), false, 1));
  assert.throws(() => verifyNpm(audit(true), true, 2));
  assert.throws(() => verifyNpm({ ...audit(true), error: {} }, true, 1));
  for (const change of [
    v => { v.viem.fixAvailable = true; },
    v => { v.ws.nodes.push('node_modules/other/node_modules/ws'); },
    v => { v.ws.via[0].url = 'https://github.com/advisories/new'; },
    v => { v.ws.via[1].cvss.score = 9; },
    v => { v.viem.via.push('other'); },
    v => { v.other = v.ws; },
  ]) {
    const report = audit(true);
    change(report.vulnerabilities);
    assert.throws(() => verifyNpm(report, true, 1));
  }
});
