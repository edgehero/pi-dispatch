import assert from "node:assert/strict";
import { test } from "node:test";
import { setupWorkerEntry } from "../src/setup-host-client.mjs";
import { SETUP_REASON_TEXT, setupFacts, unsafeEntryText } from "../src/setup-view.mjs";
import { makeSetupActions } from "../src/setup-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1371 (c): the setup page's `unsafe-entry` sentence names what is loose and its mode, as #1354's
// `looseSetupAdvice` does for `up --console`, to an operator alone, and says to restart the console.

const loose = { path: "/home/ops/deploy/node_modules/@edgehero/pi-dispatch/src/cli.mjs", mode: 0o775 };

test("setupWorkerEntry keeps the deployment's loose path from the check's refusal, the first one it met", () => {
  const seen = [];
  const got = setupWorkerEntry("/home/ops/deploy", {
    resolveFrom: () => "/home/ops/deploy/node_modules/@edgehero/pi-dispatch/src/entry.mjs",
    resolveOwn: () => "/usr/lib/node_modules/@edgehero/pi-dispatch/src/entry.mjs",
    check: ({ entry }) => { seen.push(entry); return entry.startsWith("/home") ? { refusal: "unsafe-entry", loose } : { refusal: "unsafe-entry", loose: { path: "/usr/lib/node_modules", mode: 0o777 } }; },
  });
  assert.deepEqual(got, { refusal: "unsafe-entry", loose });
  assert.equal(seen.length, 2, "both trees were tried");
  assert.deepEqual(setupWorkerEntry("/d", { resolveFrom: () => "/d/e.mjs", resolveOwn: () => { throw new Error("none"); }, check: () => ({ refusal: "unsafe-entry" }) }), { refusal: "unsafe-entry" }, "a refusal with no mode in it adds none");
});

test("the setup page names the loose path and mode to an operator, and keeps the general sentence for everyone else and for anything it cannot trust", () => {
  const raw = { enabled: false, reasonCode: "unsafe-entry", entryLoose: loose, deployment: "/home/ops/deploy" };
  assert.equal(setupFacts(raw, { role: "operator" }).reason, "The worker entry is not one only this account can change: /home/ops/deploy/node_modules/@edgehero/pi-dispatch/src/cli.mjs can be written by its group or others (mode 775), so another account could change what a service runs. npm installs that way under a umask of 002, which Debian and Ubuntu give a user with a group of their own. Run chmod -R go-w /home/ops/deploy, and umask 022 before any later npm install here, then restart the console, which checks the entry when it starts.");
  for (const role of ["viewer", "agent"]) assert.equal(setupFacts(raw, { role }).reason, SETUP_REASON_TEXT["unsafe-entry"], `${role}: no host path`);
  assert.equal(setupFacts({ ...raw, entryLoose: undefined }, { role: "operator" }).reason, SETUP_REASON_TEXT["unsafe-entry"]);
  for (const bad of [{ path: "relative/x", mode: 0o775 }, { path: "/x\u0007y", mode: 0o775 }, { path: "/x", mode: "775" }, { path: "/x", mode: 0o17777 }, null]) assert.equal(unsafeEntryText(bad, "/home/ops/deploy"), SETUP_REASON_TEXT["unsafe-entry"], JSON.stringify(bad));
  assert.equal(unsafeEntryText(loose, "deploy"), SETUP_REASON_TEXT["unsafe-entry"], "a folder it cannot place");
  assert.match(unsafeEntryText({ path: "/home", mode: 0o777 }, "/home/ops/deploy"), /^The worker entry is not one only this account can change: \/home can be written by its group or others \(mode 777\), so another account could change what a service runs\. Run chmod go-w \/home, then restart the console/);
});

test("the setup service hands the loose path to an operator's state alone, and only for unsafe-entry", () => {
  const dir = tempDir("setup-loose-");
  const make = (reason) => makeSetupActions({ broker: null, enabled: false, reason, entryLoose: loose, deployment: dir, tokensPath: `${dir}/console-tokens.json`, interval: () => ({ unref() {} }), clearIntervalFn() {} });
  const refused = make("unsafe-entry");
  assert.deepEqual([refused.state("operator").entryLoose, refused.state("operator").deployment], [loose, dir]);
  assert.equal(refused.state("viewer").entryLoose, undefined);
  assert.equal(make("host-setup-disabled").state("operator").entryLoose, undefined);
});
