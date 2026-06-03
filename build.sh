#!/usr/bin/env bash
# Build a deployable copy of the app in ./dist
# No bundler — this is a static ES-module app. We copy only what the
# runtime actually loads (index.html, manifest.json, sw.js + assets
# referenced by them).

set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
DIST="$ROOT/dist"

echo "==> Cleaning $DIST"
rm -rf "$DIST"
mkdir -p "$DIST"

echo "==> Copying runtime entry points"
cp "$ROOT/index.html"      "$DIST/index.html"
cp "$ROOT/manifest.json"   "$DIST/manifest.json"
cp "$ROOT/sw.js"           "$DIST/sw.js"

echo "==> Copying source modules (css + js)"
mkdir -p "$DIST/src/css" "$DIST/src/js"
cp "$ROOT/src/css/styles.css" "$DIST/src/css/styles.css"
cp "$ROOT/src/js/app.js"      "$DIST/src/js/app.js"
cp "$ROOT/src/js/db.js"       "$DIST/src/js/db.js"
cp "$ROOT/src/js/search.js"   "$DIST/src/js/search.js"
cp "$ROOT/src/js/ui.js"       "$DIST/src/js/ui.js"

echo "==> Copying self-hosted fonts"
mkdir -p "$DIST/fonts"
cp "$ROOT/fonts/Fraunces-Black.woff2"        "$DIST/fonts/"
cp "$ROOT/fonts/Newsreader-Regular.woff2"    "$DIST/fonts/"
cp "$ROOT/fonts/Newsreader-Medium.woff2"     "$DIST/fonts/"
cp "$ROOT/fonts/JetBrainsMono-Regular.woff2" "$DIST/fonts/"
cp "$ROOT/fonts/JetBrainsMono-Medium.woff2"  "$DIST/fonts/"
cp "$ROOT/fonts/JetBrainsMono-SemiBold.woff2" "$DIST/fonts/"
cp "$ROOT/fonts/JetBrainsMono-Bold.woff2"    "$DIST/fonts/"

echo "==> Copying runtime images (icons + OG card)"
mkdir -p "$DIST/images"
cp "$ROOT/images/icon-192.png" "$DIST/images/"
cp "$ROOT/images/icon-512.png" "$DIST/images/"
cp "$ROOT/images/og-card.png"  "$DIST/images/"

# Verify the SW's pre-cache list matches files we actually copied. If sw.js
# references something missing from dist, the SW install will fail and the
# app won't work offline.
echo "==> Verifying sw.js pre-cache list against dist contents"
missing=0
while IFS= read -r asset; do
  # Strip leading './' and any '?query' suffix
  clean="${asset#./}"
  clean="${clean%%\?*}"
  if [ ! -e "$DIST/$clean" ]; then
    echo "    MISSING: sw.js references '$asset' but $DIST/$clean does not exist"
    missing=$((missing + 1))
  fi
done < <(grep -oE "'\./[^']+'" "$DIST/sw.js" | tr -d "'")

if [ "$missing" -gt 0 ]; then
  echo "==> FAILED: $missing pre-cached asset(s) missing from dist"
  exit 1
fi

echo "==> Done. Deployable tree:"
( cd "$DIST" && find . -type f | sort )

echo ""
echo "    Total size: $(du -sh "$DIST" | cut -f1)"
echo "    Deploy by copying the contents of dist/ to your static host root."
