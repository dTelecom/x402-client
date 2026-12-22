'use strict';

const { readFileSync } = require('node:fs');

// The registry audit and OSV both missed ws 8.23.1 in the published SDK.
// https://github.com/websockets/ws/security/advisories/GHSA-8862-65x6-997w
// https://github.com/websockets/ws/security/advisories/GHSA-25qv-j4h4-x525
const patches = new Map([[5, [2, 10]], [6, [2, 9]], [7, [5, 16]], [8, [23, 4]]]);

function checkWs(lock) {
  const packages = lock?.packages;
  if (![2, 3].includes(lock?.lockfileVersion) || !packages?.[''] || Object.keys(packages).length < 2) {
    throw new Error('Expected a populated npm v2 or v3 lockfile');
  }
  const findings = [];
  for (const [path, pkg] of Object.entries(packages)) {
    if (!path || !(pkg.name === 'ws' || /(^|\/)node_modules\/ws$/.test(path))) continue;
    const match = /^(\d+)\.(\d+)\.(\d+)(?:\+[\w.-]+)?$/.exec(pkg.version);
    if (!match) {
      findings.push(`${path}: review unrecognized ws version ${pkg.version}`);
      continue;
    }
    const [major, minor, patch] = match.slice(1).map(Number);
    if (major < 2 || major > 8) continue; // Outside both published ranges.
    const fixed = patches.get(major);
    if (!fixed || minor < fixed[0] || (minor === fixed[0] && patch < fixed[1])) {
      findings.push(`${path}: ws@${pkg.version} affected by GHSA-8862-65x6-997w and GHSA-25qv-j4h4-x525`);
    }
  }
  return findings;
}

module.exports = checkWs;
if (require.main === module) {
  const findings = checkWs(JSON.parse(readFileSync(process.argv[2], 'utf8')));
  for (const finding of findings) console.error(finding);
  if (findings.length) process.exitCode = 1;
}
