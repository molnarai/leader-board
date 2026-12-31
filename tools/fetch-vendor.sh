#!/usr/bin/env bash
# Downloads the browser libraries at pinned versions into public/assets/vendor.
# Needs npm and network access. Run it again after changing a version here.
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
out="$root/public/assets/vendor"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

pids=()
get() {  # get <name> <npm spec>: unpack one package into $tmp/<name>/package
  mkdir -p "$tmp/$1"
  (cd "$tmp/$1" && npm pack --silent --ignore-scripts "$2" >/dev/null && tar xzf ./*.tgz) &
  pids+=($!)
}
get mqtt mqtt@5.18.1
get qrcode-generator qrcode-generator@2.0.4
get jsqr jsqr@1.4.0
get syncopate @fontsource/syncopate@6.0.0
for p in "${pids[@]}"; do wait "$p"; done

mkdir -p "$out"/{mqtt,qrcode-generator,jsqr,syncopate}
put() { cp "$tmp/$1/package/$2" "$out/$1/${3:-$(basename "$2")}"; }
put mqtt dist/mqtt.esm.js
put mqtt LICENSE.md LICENSE
put qrcode-generator dist/qrcode.mjs
put jsqr dist/jsQR.js
put jsqr LICENSE
put syncopate files/syncopate-latin-400-normal.woff2
put syncopate files/syncopate-latin-700-normal.woff2
put syncopate LICENSE

{
  echo "# Written by tools/fetch-vendor.sh. Do not edit."
  for n in mqtt qrcode-generator jsqr syncopate; do
    node -p 'const p=require(process.argv[1]); `${p.name} ${p.version} ${p.license}`' "$tmp/$n/package/package.json"
  done
  echo
  echo "# SHA-256"
  (cd "$out" && find . -type f ! -name VERSIONS.txt ! -name .DS_Store | LC_ALL=C sort | xargs shasum -a 256)
} > "$out/VERSIONS.txt"
