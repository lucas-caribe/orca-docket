#!/usr/bin/env bash
# Renders every page state with the real markup and stylesheet and screenshots each one.
# Usage: scripts/preview.sh [name-filter]   (npm run preview [name-filter])
# The PNGs go to .preview/ at the repo root, and the path of each is printed. The pages they are
# shot from are built in .preview/pages/, which is removed on exit.
set -euo pipefail

repo=$(cd "$(dirname "$0")/.." && pwd)
out="$repo/.preview"
pages="$out/pages"
filter=${1:-}

find_chrome() {
  local c
  if [[ -n ${PREVIEW_CHROME:-} ]]; then
    echo "$PREVIEW_CHROME"
    return
  fi
  for c in "$HOME"/.cache/ms-playwright/chromium_headless_shell-*/chrome-headless-shell-linux64/chrome-headless-shell; do
    [[ -x $c ]] && { echo "$c"; return; }
  done
  for c in chromium chromium-browser google-chrome google-chrome-stable; do
    command -v "$c" && return
  done
  return 1
}

chrome=$(find_chrome) || {
  echo "preview: no Chromium found. Set PREVIEW_CHROME to one, or install Playwright's headless shell (npx playwright install chromium-headless-shell) or chromium. A snap Chromium cannot read the hidden $out folder: use another build or set PREVIEW_CHROME." >&2
  exit 1
}

rm -rf "$out"
mkdir -p "$out"
trap 'rm -rf "$pages"' EXIT
# From the repo root, so the loader path is relative and safe in a checkout path holding `#`.
(
  cd "$repo"
  node --experimental-strip-types --no-warnings --import ./scripts/preview/register.mjs \
    scripts/preview/build.mjs "$pages" "$filter"
)

while read -r name w h url; do
  # --no-sandbox: unprivileged user namespaces may be off. The browser only opens the local
  # pages written above.
  "$chrome" --headless --no-sandbox --hide-scrollbars --force-device-scale-factor=1 \
    --virtual-time-budget=1500 --window-size="$w,$h" --screenshot="$out/$name.png" \
    "$url" >/dev/null 2>&1
  echo "$out/$name.png"
done <"$pages/pages.txt"
