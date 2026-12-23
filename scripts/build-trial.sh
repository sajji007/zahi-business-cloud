#!/bin/bash
# Builds the Windows trial folder (or a Linux one for testing): scripts/build-trial.sh windows|linux OUTPUT_DIR
set -euo pipefail
OS=$1; OUT=$2; ROOT=$(cd "$(dirname "$0")/.." && pwd); PG=17.5.0-beta.15; NODE=22.24.0; T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
rm -rf "$OUT"; mkdir -p "$OUT/app" "$OUT/runtime" "$OUT/pg"
(cd "$ROOT" && npm run -s build >/dev/null); cp -r "$ROOT"/{server,dist,package.json,package-lock.json} "$OUT/app/"; rm -rf "$OUT/app/server/test"
(cd "$OUT/app" && npm ci --omit=dev --ignore-scripts --silent)
(cd "$T" && npm pack --silent "@embedded-postgres/$OS-x64@$PG" >/dev/null && tar xzf embedded-postgres-*.tgz && cp -r package/native/. "$OUT/pg/" && { [ ! -f package/native/pg-symlinks.json ] || node -e 'const fs=require("fs"),p=require("path");for(const l of JSON.parse(fs.readFileSync(process.argv[1])))try{fs.symlinkSync(p.relative(p.dirname(p.join(process.argv[2],l.target.replace(/^native\//,""))),p.join(process.argv[2],l.source.replace(/^native\//,""))),p.join(process.argv[2],l.target.replace(/^native\//,"")))}catch{}' package/native/pg-symlinks.json "$OUT/pg"; })
if [ "$OS" = windows ]; then rm -f "$OUT"/pg/bin/{wx*,testplug}.dll; (cd "$T" && rm -rf package && npm pack --silent "node-win-x64@$NODE" >/dev/null && tar xzf node-win-x64-*.tgz && cp package/bin/node.exe "$OUT/runtime/"); cp "$ROOT"/trial/*.bat "$ROOT/trial/PARHEIN.txt" "$OUT/"; else chmod +x "$OUT"/pg/bin/*; fi
cp "$ROOT/trial/start.mjs" "$OUT/"
