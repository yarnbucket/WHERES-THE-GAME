#!/usr/bin/env bash
set -euo pipefail

: "${RUNNER_TEMP:?This installer runs in GitHub Actions}"
: "${GITHUB_ENV:?This installer runs in GitHub Actions}"

node --input-type=module -e 'import { assertNodeVersion } from "./scripts/browser-runtime.mjs"; assertNodeVersion(process.versions.node)'
chrome_version=$(node --input-type=module -e 'import { CHROME_VERSION } from "./scripts/browser-runtime.mjs"; process.stdout.write(CHROME_VERSION)')
playwright_version=$(node --input-type=module -e 'import { PLAYWRIGHT_VERSION } from "./scripts/browser-runtime.mjs"; process.stdout.write(PLAYWRIGHT_VERSION)')

# Install the test client only; do not download Playwright's bundled browsers.
PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install --no-save --ignore-scripts --no-audit --no-fund "playwright@${playwright_version}"
npx --no-install playwright --version
npx --no-install playwright install-deps chromium

# Vendor's fixed Linux build, pinned to the exact reviewed release.
# https://googlechromelabs.github.io/chrome-for-testing/
# https://github.com/GoogleChromeLabs/chrome-for-testing/blob/main/data/last-known-good-versions-with-downloads.json
chrome_dir=$(mktemp -d "${RUNNER_TEMP}/wtg-chrome.XXXXXX")
curl --proto '=https' --tlsv1.2 --fail --silent --show-error --location --retry 3 \
  "https://storage.googleapis.com/chrome-for-testing-public/${chrome_version}/linux64/chrome-linux64.zip" \
  --output "${chrome_dir}/chrome.zip"
unzip -q "${chrome_dir}/chrome.zip" -d "${chrome_dir}"
rm "${chrome_dir}/chrome.zip"
chrome_executable="${chrome_dir}/chrome-linux64/chrome"
test -x "$chrome_executable"
reported_version=$("$chrome_executable" --version)
echo "$reported_version"
# Also verify browser.version() immediately after every actual browser launch.
[[ "$reported_version" =~ ^Google\ Chrome\ for\ Testing\ ([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)[[:space:]]*$ ]]
[[ "${BASH_REMATCH[1]}" == "$chrome_version" ]]
printf 'WTG_CHROME_EXECUTABLE=%s\n' "$chrome_executable" >> "$GITHUB_ENV"
