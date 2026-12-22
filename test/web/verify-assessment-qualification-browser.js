// Optional isolated browser check. Supply an already installed Playwright module.
// Run from the repository root with Node. The temporary server is loopback-only.
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { once } from "node:events";

const { chromium } = createRequire(import.meta.url)(process.env.ODYSSEY_PLAYWRIGHT || "playwright");
const dir = mkdtempSync(join(tmpdir(), "odyssey-qualification-workstation-"));
const host = spawn("bun", ["--no-env-file", "run", "src/cli/index.ts", "serve", "--db", join(dir, "local.sqlite"), "--port", "0"], {
  env: { PATH: process.env.PATH, HOME: dir, USERPROFILE: dir, TMPDIR: dir },
});
host.stderr.on("data", chunk => process.stderr.write(chunk));
let browser;
try {
  const url = await new Promise((resolve, reject) => {
    let output = "";
    const timeout = setTimeout(() => reject(Error("Local startup timed out")), 10000);
    host.on("error", reject);
    host.on("exit", () => { clearTimeout(timeout); reject(Error("Local server stopped")); });
    host.stdout.on("data", chunk => {
      output += chunk;
      const match = output.match(/http:\/\/127\.0\.0\.1:\d+\/#token=[a-zA-Z0-9_-]+(?=\s)/);
      if (match) { clearTimeout(timeout); resolve(match[0]); }
    });
  });
  const origin = new URL(url).origin;
  browser = await chromium.launch({ headless: true, args: ["--disable-background-networking"] });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 }, serviceWorkers: "block" });
  const failures = [], outside = [], mutations = [];
  page.on("pageerror", error => failures.push(error.message));
  await page.route("**/*", route => {
    const request = route.request(), target = new URL(request.url());
    if (target.origin !== origin) { outside.push(target.pathname); return route.abort(); }
    if (request.method() === "POST") mutations.push(target.pathname);
    return route.continue();
  });
  page.setDefaultTimeout(5000);
  await page.goto(url);
  await page.locator('.nav-item[aria-label="Missions"]').click();
  const panel = page.locator(".qualification-panel");
  await panel.getByText("Preview and record candidate scope", { exact: true }).click();
  const digest = value => "sha256:" + createHash("sha256").update(value).digest("hex");
  const now = Date.now();
  const scope = {
    schemaVersion: "assessment-qualification-scope-v1", qualificationId: "browser-control-review", operatorIdentity: "local-reviewer",
    ownerIdentity: "asset-owner", stopContactIdentity: "stop-contact", environment: "authorized-staging", kind: "blue-teaming",
    objectiveId: "coverage-review", method: "offline-control-evidence-v1",
    authorization: { referenceId: "signed-roe", documentDigest: digest("metadata demo"), approvedBy: "asset-owner",
      validFrom: new Date(now - 60_000).toISOString(), validUntil: new Date(now + 120_000).toISOString() },
    assetIds: ["asset-a"], excludedAssetIds: ["asset-b"],
    artifacts: [{ artifactId: "control-1", assetId: "asset-a", contentHash: digest("declared sample"), byteLength: 128, kind: "control-telemetry" }],
    dataHandling: { classification: "declared-sanitized", providerDelivery: "none", retainUntil: new Date(now + 180_000).toISOString() },
    limits: { artifacts: 1, bytes: 1024 },
  };
  const draft = panel.getByLabel("Candidate scope JSON");
  const preview = panel.getByRole("button", { name: "Preview scope", exact: true });
  const record = panel.getByRole("button", { name: "Record exact scope", exact: true });
  const operator = panel.getByLabel("Recording operator identity");
  const confirmation = panel.getByLabel("I reviewed this exact scope and digest and confirm an operator declaration for planning only.");
  // Duplicate keys are kept by the browser submission for host-side refusal.
  await draft.fill('{"qualificationId":"duplicate",' + JSON.stringify(scope).slice(1));
  await preview.click();
  await panel.getByRole("status").getByText(/Use the exact qualification metadata schema/).waitFor();
  await draft.fill(JSON.stringify(scope, null, 2));
  await preview.click();
  await panel.getByRole("heading", { name: "Reviewed scope and digest", exact: true }).waitFor();
  await operator.fill("other");
  await confirmation.check();
  assert.equal(await record.isDisabled(), true);
  await operator.fill("local-reviewer");
  assert.equal(await record.isEnabled(), true);
  await draft.fill(JSON.stringify({ ...scope, objectiveId: "changed" }));
  assert.equal(await record.count(), 0);
  await draft.fill(JSON.stringify(scope));
  await preview.click();
  await panel.getByRole("heading", { name: "Reviewed scope and digest", exact: true }).waitFor();
  await operator.fill("local-reviewer");
  await confirmation.check();
  await record.click();
  await panel.getByRole("heading", { name: "Persisted status: recorded · Planning only", exact: true }).waitFor();
  const lookup = panel.getByRole("button", { name: "Check qualification status", exact: true });
  await lookup.click();
  await panel.getByRole("status").getByText("Persisted qualification status refreshed.").waitFor();
  await panel.getByLabel("Revoking operator identity").fill("local-reviewer");
  await panel.getByLabel("I confirm revocation of this exact qualification receipt and digest.").check();
  await panel.getByRole("button", { name: "Revoke exact receipt", exact: true }).click();
  await panel.getByRole("heading", { name: "Persisted status: revoked · Planning only", exact: true }).waitFor();
  await lookup.click();
  await panel.getByRole("status").getByText("Persisted qualification status refreshed.").waitFor();
  await panel.getByRole("heading", { name: "Persisted status: revoked · Planning only", exact: true }).waitFor();
  assert.deepEqual(failures, []);
  assert.deepEqual(outside, []);
  assert(mutations.every(path => path === "/api/assessment-qualification"));
  console.log("ENG-08 browser qualification passed · duplicate refusal, exact scope and operator confirmation, stale draft invalidation, persisted lookup and revocation, zero unrelated POSTs, nonlocal requests or page errors.");
} finally {
  await browser?.close();
  if (host.exitCode === null && host.signalCode === null) { host.kill(); await once(host, "exit"); }
  rmSync(dir, { recursive: true, force: true });
}
