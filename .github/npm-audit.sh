#!/usr/bin/env bash
# Resolve the exact candidate or a registry version in an empty consumer.
set -euo pipefail
script_dir=$(cd "$(dirname "$0")" && pwd -P)
manifest=${1:?package.json}
spec=${2:?tarball or package@version}
report=${3:?absolute report directory}
mkdir -p "$report"
report=$(cd "$report" && pwd)
name=$(jq -er .name "$manifest")
version=$(jq -er .version "$manifest")
[[ "$name" =~ ^@dtelecom/[a-z0-9-]+$ ]] || exit 1
if [[ "$spec" == @* ]]; then
  [[ "$spec" == "$name@latest" || "$spec" == "$name@$version" ]] || exit 1
else
  [[ "$spec" = /* && -f "$spec" ]] || exit 1
fi
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/sdk-audit.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
cd -P "$work"
echo '{"name":"sdk-audit-consumer","version":"0.0.0","private":true}' >package.json
test "$(npm prefix)" = "$PWD" || exit 1
test "$(npm root)" = "$PWD/node_modules" || exit 1
npm install --prefix "$PWD" --ignore-scripts --no-fund --no-audit --engine-strict --save-exact "$spec"
jq -e --arg key "node_modules/$name" --arg v "$version" --arg s "$spec" '
  .packages[$key] | .version != null and (($s | endswith("@latest")) or .version == $v)
' package-lock.json >/dev/null
cp package-lock.json "$report/"
npm sbom --omit=dev --sbom-format=cyclonedx > "$report/runtime.cdx.json"
if [[ ${4:-} == --maintenance && "$spec" == "$name@latest" ]]; then
  status=0
  npm audit --omit=dev --json > "$report/runtime-audit.json" || status=$?
  node "$script_dir/maintenance/ws-reports.cjs" published "$report/runtime-audit.json" "$status"
  node "$script_dir/maintenance/ws.cjs" package-lock.json published
  exit 0
fi
npm audit --omit=dev --json > "$report/runtime-audit.json" || {
  jq '.metadata.vulnerabilities, (.vulnerabilities | keys)' "$report/runtime-audit.json"
  exit 1
}
jq -e '.metadata.vulnerabilities.total == 0' "$report/runtime-audit.json"
node "$script_dir/check-ws.cjs" package-lock.json
