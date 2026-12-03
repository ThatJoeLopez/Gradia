#!/bin/bash
# Build and sign Gradia into dist/Gradia-<version>.zxp (macOS).
# Needs tools/sign.config.sh (copy tools/sign.config.example.sh; it is gitignored, never commit it).
set -euo pipefail
TOOLS="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$TOOLS/.." && pwd)"
[ -f "$TOOLS/sign.config.sh" ] || { echo "Missing tools/sign.config.sh. Copy tools/sign.config.example.sh and fill it in."; exit 1; }
# shellcheck source=/dev/null
source "$TOOLS/sign.config.sh"
[ -x "$ZXPSIGNCMD" ] || { echo "ZXPSignCmd not found: $ZXPSIGNCMD"; exit 1; }
[ -f "$CERT" ] || { echo "Certificate not found: $CERT"; exit 1; }
TSA="${TSA:-http://timestamp.digicert.com}"
cd "$ROOT"
node tools/build.js
VERSION="$(node -p "require('./package.json').version")"
OUT="$ROOT/dist/Gradia-$VERSION.zxp"
rm -f "$OUT"
"$ZXPSIGNCMD" -sign "$ROOT/dist/Gradia" "$OUT" "$CERT" "$CERT_PASSWORD" -tsa "$TSA"
"$ZXPSIGNCMD" -verify "$OUT" -certinfo
cp "$ROOT"/install/* "$ROOT/dist/"
echo "Done: $OUT"
