'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const { execFileSync } = require('node:child_process');

function registry(name) {
  const url = 'https://registry.npmjs.org/' + name.replace('/', '%2f');
  return JSON.parse(execFileSync('curl', [
    '-qfsS', '--compressed', '--retry', '2', '--max-time', '60',
    '-H', 'Accept: application/vnd.npm.install-v1+json', url,
  ], { maxBuffer: 64 * 1024 * 1024 }));
}

// Compare stable releases within the reviewed line. A changed constraint
// requires fresh resolution and review, never an automatic version override.
function recheck(watches, lookup = registry) {
  const cache = new Map();
  for (const [name, baseline, child, line = 1] of watches) {
    if (!cache.has(name)) cache.set(name, lookup(name));
    const { name: actual, versions, 'dist-tags': tags } = cache.get(name);
    assert(actual === name && versions[tags.latest] && versions[baseline], 'Incomplete registry response for ' + name);
    const edge = versions[baseline].dependencies?.[child];
    assert(edge, 'Missing reviewed dependency ' + name + ' → ' + child);
    const start = baseline.split('.').map(Number);
    for (const [version, meta] of Object.entries(versions)) {
      if (!/^\d+\.\d+\.\d+$/.test(version) || meta.deprecated) continue;
      const parts = version.split('.').map(Number);
      const different = parts.findIndex((v, i) => v !== start[i]);
      if (different < line || parts[different] < start[different]) continue;
      assert.equal(meta.version, version);
      assert.equal(meta.dependencies?.[child], edge,
        name + '@' + version + ' changed its ' + child + ' requirement. Check for an available fix.');
    }
  }
}

function report(message) {
  console.log('::warning::' + message.replaceAll('%', '%25').replaceAll('\n', '%0A').replaceAll('\r', '%0D'));
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '- ' + message + '\n');
}

module.exports = { recheck, report };
