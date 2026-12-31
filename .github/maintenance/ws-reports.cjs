'use strict';

// The release workflow never calls this module. The separate graph check in
// ws.cjs must also pass before a maintenance job can report a warning.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const checkWs = require('../check-ws.cjs');

// Advisory, CVE, reviewed OSV revision, first patched ws 8.x release.
const reviews = [
  ['GHSA-25qv-j4h4-x525', 'CVE-2026-162251', '2026-12-31T00:30:04.604728433Z', '8.23.4'],
  ['GHSA-8862-65x6-997w', 'CVE-2026-162250', '2026-12-31T00:30:04.606657674Z', '8.23.4'],
  ['GHSA-rx28-c24h-x234', 'CVE-2026-162253', '2026-12-30T21:30:05.389004377Z', '8.23.2'],
  ['GHSA-w7p6-25gg-jppr', 'CVE-2026-162252', '2026-12-30T21:30:04.040384624Z', '8.23.2'],
];
const vector = 'AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H';

function verifyOsv(report, affected) {
  // The workflow checks the source, ecosystem, schema and scanner exit code.
  const matches = report.results[0].packages.filter(row => row.vulnerabilities?.length);
  assert.equal(matches.length, affected ? 1 : 0, 'Unexpected OSV matches');
  if (!affected) return;
  const [{ package: pkg, vulnerabilities }] = matches;
  assert.equal(pkg.name, 'ws');
  assert.equal(pkg.version, '8.23.1');
  assert.equal(vulnerabilities.length, reviews.length);
  for (const [id, cve, modified] of reviews) {
    const item = vulnerabilities.find(v => v.id === id);
    assert(item && item.modified === modified, 'Review OSV advisory ' + id);
    assert.deepEqual(item.aliases, [cve]);
    assert.equal(item.database_specific.severity, 'HIGH');
    assert.deepEqual(item.severity, [{ type: 'CVSS_V3', score: 'CVSS:3.1/' + vector }]);
  }
}

function verifyNpm(report, affected, status) {
  assert.equal(report.auditReportVersion, 2);
  assert(!report.error && report.metadata.dependencies.total > 0, 'Incomplete npm audit');
  assert.equal(status, affected ? 1 : 0, 'Unexpected npm audit exit code');
  const count = affected ? 4 : 0;
  assert.deepEqual(report.metadata.vulnerabilities,
    { info: 0, low: 0, moderate: 0, high: count, critical: 0, total: count });
  const findings = report.vulnerabilities;
  const sdk = '@dtelecom/x402-client';
  const parents = { [sdk]: ['@x402/evm', 'viem'], '@x402/evm': ['viem'], viem: ['ws'], ws: [] };
  assert.deepEqual(Object.keys(findings).sort(), affected ? Object.keys(parents).sort() : []);
  if (!affected) return;
  for (const [name, via] of Object.entries(parents)) {
    const item = findings[name];
    assert.equal(item.name, name);
    assert.equal(item.severity, 'high');
    assert.equal(item.fixAvailable, false, 'Check available fix for ' + name);
    assert.deepEqual(item.nodes, ['node_modules/' + name]);
    assert.equal(item.isDirect, name === sdk);
    if (name !== 'ws') assert.deepEqual([...item.via].sort(), via);
  }
  assert.equal(findings.ws.via.length, reviews.length);
  for (const [id, , , fixed] of reviews) {
    const item = findings.ws.via.find(v => v.url === 'https://github.com/advisories/' + id);
    assert(item && item.name === 'ws' && item.dependency === 'ws', 'Review npm advisory ' + id);
    assert.equal(item.severity, 'high');
    assert.equal(item.range, '>=8.0.0 <' + fixed);
    assert.deepEqual(item.cvss, { score: 7.5, vectorString: 'CVSS:3.1/' + vector });
  }
}

module.exports = { reviews, verifyOsv, verifyNpm };
if (require.main === module) {
  const [profile, file, status] = process.argv.slice(2);
  const report = JSON.parse(fs.readFileSync(file, 'utf8'));
  const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
  const affected = checkWs(lock).length > 0;
  if (profile === 'locked') verifyOsv(report, affected);
  else {
    assert.equal(profile, 'published');
    verifyNpm(report, affected, Number(status));
  }
  if (affected) {
    execFileSync('python3', ['-I', path.join(__dirname, '../check_kev.py')], {
      input: reviews.map(([, cve]) => cve).join('\n'), stdio: ['pipe', 'inherit', 'inherit'],
    });
  }
}
