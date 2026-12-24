import assert from "node:assert/strict";
import { test } from "node:test";
import { connectionsEnvironment } from "../src/console/panels/connections.mjs";
import { hostOperations, concurrencyAboveBudget } from "../src/console/panels/host.mjs";
import { hostSecretForm, hostSettingForm, settingHosts, webhookSecretForm } from "../src/console/panels/common.mjs";
import { restartBannerHtml } from "../src/console/shell.mjs";
import { RESTART_TITLE } from "../src/console/restart-notice.mjs";

// Issue #1293 (PR 4, INT-ENV-REGISTRY): the controls that took the place of "set NAME=value in the .env".

const snapshot = { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, concurrency: 6, sandboxRetentionHours: 24 }, { name: "mini2", hostRequests: 1 }, { name: "old1", hostRequests: null, version: "5.6.1" }] };
const env = [{ key: "PI_CONCURRENCY", value: "6" }, { key: "PI_SECRET_RESOLVER_ROOTS", value: "set" }, { key: "VALKEY_URL", value: "set" }, { key: "WEBHOOK_SECRET", value: "set" }, { key: "PI_EGRESS", value: "1" }];
const view = (over = {}) => ({ role: "operator", readOnly: false, query: {}, data: { snapshot, connections: { environment: env } }, ...over });
const text = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");

test("the hosts a settings form names: this console's own first, then each registry row", () => {
  assert.deepEqual(settingHosts(view()), ["mini1", "mini2", "old1"]);
});

test("the environment card on this console's own host: every key says what it does, a remote and a local key get a form, never and secret keys say why", () => {
  const page = String(connectionsEnvironment(view()));
  const words = text(page);
  assert.match(words, /PI_CONCURRENCY 6 How many jobs this host runs at once\./, "its value, then what it does, under its key");
  assert.match(page, /<form class="act" data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="PI_CONCURRENCY">/);
  assert.match(page, /data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="PI_SECRET_RESOLVER_ROOTS">/, "a local key on its own host");
  assert.match(words, /VALKEY_URL .*Never from a browser; the way to the queue itself/);
  // Issue #1293 (PR 5): a secret is write-only and has its form: a password field, Replace where it is set, Generate one.
  assert.match(words, /WEBHOOK_SECRET set The secret that proves a GitHub delivery came from GitHub\. Change Write-only: its value is never shown\. A new one is sealed to mini1's own key when you confirm/);
  assert.match(page, /<form class="act" data-action="host-secret-replace" data-secret-form autocomplete="off"><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="WEBHOOK_SECRET">/);
  assert.match(page, /<input class="input input--code" id="secret-webhook-secret-value" name="value" type="password" maxlength="4096" autocomplete="new-password" spellcheck="false" required>/, "a password field, never a value in it");
  assert.match(page, /<form class="act" data-action="host-webhook-secret" autocomplete="off"><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="WEBHOOK_SECRET"><input type="hidden" name="mode" value="replace">/);
  assert.ok(!page.includes('value="VALKEY_URL"'), "no form for a never key");
  assert.match(page, /<select id="env-pi-egress-value" class="select" name="value"><option value="1">1 \(on\)<\/option><option value="0">0 \(off\)<\/option><\/select>/, "a switch's control is a closed choice");
  assert.match(words, /A change that widens what jobs may do is previewed on its own line: jobs reach any address, not only the allowlist\./);
  assert.match(words, /Settings of mini1 · mini2 · old1/);
  assert.ok(!/[A-Z_]{3,}=\S/.test(words), "no NAME=value anywhere");
});

test("the environment card on another host: values read there in the preview, a local key read-only with its reason", () => {
  const page = String(connectionsEnvironment(view({ query: { host: "mini2" } })));
  const words = text(page);
  assert.match(words, /PI_CONCURRENCY .*read on mini2 in the preview/);
  assert.match(page, /data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="key" value="PI_CONCURRENCY">/);
  assert.match(words, /PI_SECRET_RESOLVER_ROOTS .*Only on this console's own host; the bound on which scripts the console may declare/);
  assert.ok(!page.includes('name="key" value="PI_SECRET_RESOLVER_ROOTS"'), "no form for a local key on another host");
  // A secret on another host: its slot is read there, so Add comes first and the Generate form asks which.
  assert.match(page, /<form class="act" data-action="host-secret-add" data-secret-form autocomplete="off"><input type="hidden" name="host" value="mini2"><input type="hidden" name="key" value="WEBHOOK_SECRET">/);
  assert.match(page, /data-action="host-webhook-secret"[^>]*><input type="hidden" name="host" value="mini2"><input type="hidden" name="key" value="WEBHOOK_SECRET"><div class="field"><label for="secret-webhook-secret-gen-mode">Change<\/label>/);
  // A host whose worker takes no requests says so in the form's place.
  const old = text(connectionsEnvironment(view({ query: { host: "old1" } })));
  assert.match(old, /old1's worker \(version 5\.6\.1\) takes no requests from the console, so its settings are not changed from here\./);
  // A viewer sees what each does and its value, and no form.
  const viewer = String(connectionsEnvironment(view({ role: "viewer" })));
  assert.ok(!viewer.includes("data-action"), "a viewer gets no form");
});

test("a host's own switches on its page, and doctor's concurrency fix as a button", () => {
  const checks = [{ id: "docker.40", level: "warn", label: "Concurrency 6 is above this host's slot budget of 4" }];
  const v = { role: "operator", readOnly: false, query: { name: "mini1" }, data: { snapshot: { ...snapshot, doctor: { hosts: [{ name: "mini1", checks }] } } } };
  const page = String(hostOperations(v));
  const words = text(page);
  for (const key of ["PI_EGRESS", "PI_GLOBAL_ALLOW_EXTENSIONS", "PI_SANDBOX_RETENTION_HOURS", "PI_SANDBOX_IDLE_MINUTES"]) assert.match(page, new RegExp(`data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="${key}">`), key);
  assert.match(page, /data-action="host-setting-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="concurrency">/);
  assert.match(words, /Workspace retention How many hours a finished run's workspace is kept to open again: 24 now; 0 keeps none\./);
  assert.deepEqual(concurrencyAboveBudget(v, "mini1"), { concurrency: 6, budget: 4 });
  assert.match(page, /<input type="hidden" name="key" value="concurrency"><input type="hidden" name="value" value="4">/);
  assert.match(words, /Doctor says 6 jobs at once is above this host's slot budget of 4\. Lower it to 4/);
  assert.equal(concurrencyAboveBudget({ data: { snapshot } }, "mini1"), null, "no such check, no button");
  assert.equal(hostOperations({ ...v, role: "viewer" }) === null || !String(hostOperations({ ...v, role: "viewer" })).includes("data-action"), true, "a viewer gets no form");
});

test("a secret's form says why where it cannot be offered: a host with no seal key, one that takes no requests, read-only (#1293 PR 5)", () => {
  const rows = { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, sealKeyId: "0123456789abcdef" }, { name: "keyless", hostRequests: 1, sealKeyId: null }, { name: "old1", hostRequests: null, version: "5.6.1", sealKeyId: null }, { name: "before", hostRequests: 1 }] };
  const v = (over = {}) => ({ role: "operator", readOnly: false, query: {}, data: { snapshot: rows }, ...over });
  assert.match(text(hostSecretForm(v(), { id: "x", key: "WEBHOOK_SECRET", host: "keyless" })), /keyless's worker publishes no seal key, so no secret is sent to it from here/);
  assert.match(text(hostSecretForm(v(), { id: "x", key: "WEBHOOK_SECRET", host: "old1" })), /old1's worker \(version 5\.6\.1\) takes no requests from the console, so no secret is sent to it from here\./);
  assert.match(String(hostSecretForm(v(), { id: "x", key: "WEBHOOK_SECRET", host: "before" })), /data-action="host-secret-add"/, "a row read before the field is asked: the preview says");
  assert.match(String(hostSecretForm(v(), { id: "x", key: "WEBHOOK_SECRET", host: "mini1" })), /data-action="host-secret-add"/);
  assert.match(text(hostSecretForm(v({ readOnly: true }), { id: "x", key: "WEBHOOK_SECRET", host: "mini1" })), /This console is read-only, so it sets no machine's secrets\./);
  assert.equal(hostSecretForm(v({ role: "viewer" }), { id: "x", key: "WEBHOOK_SECRET", host: "mini1" }), null);
  assert.equal(webhookSecretForm(v(), { id: "x", key: "WEBHOOK_SECRET", host: "keyless" }), null, "no Generate where nothing can be sealed");
});

test("a settings form says why where it cannot be offered: read-only, a page that could not read the deployment, a host that takes no requests", () => {
  assert.equal(hostSettingForm({ role: "viewer" }, { id: "x", key: "PI_EGRESS", host: "mini1", label: "Egress" }), null);
  assert.match(text(hostSettingForm({ role: "operator", readOnly: true }, { id: "x", key: "PI_EGRESS", host: "mini1", label: "Egress" })), /This console is read-only, so it changes no machine's settings\./);
  assert.match(text(hostSettingForm({ role: "operator", data: { readFailed: true, snapshot: null } }, { id: "x", key: "PI_EGRESS", host: "mini1", label: "Egress" })), /could not be read, so this page changes no machine's settings/);
});

test("the restart banner: Restart the console where a manager runs it, the command folded where none does, nothing for a viewer or a read-only console", () => {
  const notice = { title: RESTART_TITLE, reasons: [{ kind: "settings", sentence: "`PI_ARTIFACTS_SCRIPTS` has changed in the deployment's .env since this console started." }] };
  const managed = String(restartBannerHtml({ ...notice, managed: true }, { operator: true }));
  assert.match(managed, /data-action="console-restart"/);
  assert.match(text(managed), /Restart the console/);
  const unmanaged = String(restartBannerHtml(notice, { operator: true }));
  assert.ok(!unmanaged.includes("data-action"));
  assert.match(text(unmanaged), /No service manager runs this console, so it cannot restart itself: restart it on its host\. Or on the host/);
  assert.match(unmanaged, /<details class="fallback">/, "the command folded below");
  assert.ok(!String(restartBannerHtml({ ...notice, managed: true }, { operator: false })).includes("data-action"), "a viewer");
  assert.ok(!String(restartBannerHtml({ ...notice, managed: true }, { operator: true, readOnly: true })).includes("data-action"), "a read-only console");
});
