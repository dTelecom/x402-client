'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { recheck, report } = require('./upstream.cjs');
const checkWs = require('../check-ws.cjs');

const { reviews } = require('./ws-reports.cjs');
const ids = ['GHSA-8862-65x6-997w', 'GHSA-25qv-j4h4-x525'];

function check(lock, profile, lookup, now = new Date()) {
  const issues = checkWs(lock);
  const pkg = lock.packages;
  const sdk = profile === 'locked' ? '' : 'node_modules/@dtelecom/x402-client';
  assert(['locked', 'published'].includes(profile));
  if (sdk) assert(pkg[''].dependencies?.['@dtelecom/x402-client'], 'Missing installed SDK');
  else assert.equal(pkg[''].name, '@dtelecom/x402-client');
  assert(pkg[sdk].dependencies.viem && pkg['node_modules/viem'], 'Missing SDK dependency');
  const viem = pkg['node_modules/viem'];
  if (viem.dependencies?.ws) {
    const ws = pkg['node_modules/viem/node_modules/ws'] || pkg['node_modules/ws'];
    assert(ws?.version, 'Incomplete viem dependency graph');
  }
  if (!issues.length) return;
  assert(now.toISOString().slice(0, 10) < '2027-01-22', 'Reassess viem and ws');
  assert.deepEqual(issues, ['node_modules/ws: ws@8.23.1 affected by ' + ids.join(' and ')]);
  assert.equal(viem.dependencies.ws, '8.23.1');
  const ws = pkg['node_modules/ws'];
  assert.equal(ws.resolved, 'https://registry.npmjs.org/ws/-/ws-8.23.1.tgz');
  assert.equal(ws.integrity, 'sha512-1rzWDSN0NOi3tpwgHsQExjWRoKUGtjCkJ2gZRaaRtzhYLboMytOI9pj9PU7yCgY37auqdd4OyLofZDbkeuZmPA==');
  assert.equal(pkg[sdk].version, '0.7.3', 'Review the new SDK release');
  assert.equal(pkg[sdk].dependencies.viem, '^2.0.0');
  assert.equal(pkg['node_modules/@x402/evm'].dependencies.viem, '^2.48.11');
  // The committed lock and the fresh npm install were reviewed separately.
  const reviewed = profile === 'locked' ? '2.58.15' : '2.58.18';
  assert.equal(viem.version, reviewed, 'Review ' + profile + ' viem@' + viem.version + ' and its ws dependency');
  assert(!pkg['node_modules/viem/node_modules/ws'] && !(sdk && pkg[sdk + '/node_modules/viem']));
  for (const [path, entry] of Object.entries(pkg)) {
    if (path === 'node_modules/viem') continue;
    if (entry.dependencies?.viem || entry.optionalDependencies?.viem || entry.peerDependencies?.viem) {
      assert([sdk, 'node_modules/@x402/evm'].includes(path), 'New viem consumer ' + path);
    }
    if (entry.dependencies?.ws || entry.optionalDependencies?.ws || entry.peerDependencies?.ws) {
      // isows uses viem's peer. The Solana development tool has its own patched copy.
      if (path === 'node_modules/isows' && entry.version === '1.0.7' &&
          entry.peerDependencies?.ws === '*' && !entry.dependencies?.ws && !entry.optionalDependencies?.ws) continue;
      assert(path === 'node_modules/@solana/rpc-subscriptions-channel-websocket' &&
        profile === 'locked' && entry.dependencies?.ws === '^8.21.3' &&
        pkg[path + '/node_modules/ws']?.version === '8.23.4', 'New ws consumer ' + path);
    }
  }
  recheck([['viem', '2.58.15', 'ws']], lookup);
  report(profile + ' runtime · viem ' + viem.version + ' pins ws 8.23.1. Requires ws 8.23.4. ' +
    reviews.map(([id]) => 'https://github.com/advisories/' + id).join(' ') +
    ' · dTelecom SDK maintainers review by 2027-01-22. Release remains blocked.');
}

module.exports = check;
if (require.main === module) check(JSON.parse(fs.readFileSync(process.argv[2])), process.argv[3]);
