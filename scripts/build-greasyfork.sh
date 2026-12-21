#!/usr/bin/env bash
# Greasy Fork manages updates itself and rejects external @updateURL/@downloadURL, so strip them.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist
grep -vE '^// @(updateURL|downloadURL)\s' iknowwhatyoudownload.user.js > dist/iknowwhatyoudownload.greasyfork.user.js
echo "wrote dist/iknowwhatyoudownload.greasyfork.user.js"
