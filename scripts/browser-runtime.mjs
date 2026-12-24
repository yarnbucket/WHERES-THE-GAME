import assert from "node:assert/strict";

export const CHROME_VERSION = "159.0.8154.112";
export const NODE_VERSION = "22.24.0";
export const PLAYWRIGHT_VERSION = "1.66.1";

export function assertNodeVersion(actual) {
  assert.equal(actual, NODE_VERSION, "WTG CI requires the reviewed Node.js version");
}

export function assertBrowserVersion(actual) {
  // Exact pin: a newer branch is not automatically evidence that a CVE is fixed.
  assert.equal(actual, CHROME_VERSION, "WTG CI requires the reviewed, patched Chrome for Testing build");
}

export async function launchVerifiedBrowser() {
  assertNodeVersion(process.versions.node);
  const executablePath = process.env.WTG_CHROME_EXECUTABLE;
  assert.ok(executablePath, "WTG_CHROME_EXECUTABLE is required; refusing bundled-browser fallback");
  const { chromium } = await import("playwright");
  const { default: playwrightPackage } = await import("playwright/package.json", { with: { type: "json" } });
  assert.equal(playwrightPackage.version, PLAYWRIGHT_VERSION, "Unexpected Playwright package version");
  const browser = await chromium.launch({ executablePath, headless: true, chromiumSandbox: true });
  try {
    const browserVersion = browser.version();
    assertBrowserVersion(browserVersion);
    console.log(`WTG VERIFIED CI RUNTIME node=${process.versions.node} playwright=${playwrightPackage.version} chrome=${browserVersion} sandbox=requested`);
    return browser;
  } catch (error) {
    await browser.close();
    throw error;
  }
}
