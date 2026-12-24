import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";
import { assertBrowserVersion, assertNodeVersion, CHROME_VERSION, NODE_VERSION, PLAYWRIGHT_VERSION } from "../scripts/browser-runtime.mjs";

test("SEC-007B accepts only the reviewed patched browser", () => {
  assert.doesNotThrow(() => assertBrowserVersion("159.0.8154.112"));
  assert.equal(CHROME_VERSION, "159.0.8154.112");
  assert.equal(PLAYWRIGHT_VERSION, "1.66.1");
});

test("SEC-007B rejects the previously installed vulnerable version", () => {
  assert.throws(() => assertBrowserVersion("159.0.8154.6"), /reviewed, patched/);
  assert.throws(() => assertBrowserVersion("159.0.8154.106"), /reviewed, patched/);
  assert.throws(() => assertBrowserVersion("159.0.8154.107"), /reviewed, patched/);
});

test("SEC-007B rejects unreviewed and missing browser versions", () => {
  for (const version of ["160.0.8195.19", "159.0.8154.108", "", undefined]) {
    assert.throws(() => assertBrowserVersion(version), /reviewed, patched/);
  }
});

test("SEC-007B accepts only the production-aligned CI Node version", () => {
  assert.equal(NODE_VERSION, "22.24.0");
  assert.doesNotThrow(() => assertNodeVersion("22.24.0"));
  assert.throws(() => assertNodeVersion("22.23.5"), /reviewed Node.js/);
});

test("SEC-007B keeps both browser workflow entry points on the shared guard", () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  for (const path of ["../.github/workflows/live-validation.yml", "../.github/workflows/validation-architecture-pr.yml"]) {
    const workflow = read(path);
    assert.match(workflow, /runs-on: ubuntu-22\.04/);
    assert.match(workflow, /bash scripts\/install-ci-browser\.sh/);
    assert.match(workflow, /node --test tests\/browser-runtime\.test\.mjs/);
    assert.doesNotMatch(workflow, /playwright install --with-deps chromium|playwright@1\.65\.1/);
  }
  assert.match(read("../scripts/validate-browser.mjs"), /await launchVerifiedBrowser\(\)/);
  assert.match(read("../.github/workflows/live-validation.yml"), /await launchVerifiedBrowser\(\)/);
  assert.match(read("../scripts/browser-runtime.mjs"), /chromiumSandbox: true/);
  assert.doesNotMatch(read("../scripts/browser-runtime.mjs"), /--no-sandbox|chromiumSandbox: false/);
  assert.equal(read("../.node-version").trim(), NODE_VERSION);
});
