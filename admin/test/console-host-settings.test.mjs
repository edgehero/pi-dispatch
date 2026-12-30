import assert from "node:assert/strict";
import { test } from "node:test";
import { settingsPassword } from "../src/console/panels/host-settings.mjs";
import { hostSecretForm, hostSettingForm, settingHosts, webhookSecretForm } from "../src/console/panels/common.mjs";
import { restartBannerHtml } from "../src/console/shell.mjs";
import { RESTART_TITLE } from "../src/console/restart-notice.mjs";
import { drawSettings } from "./helpers/settings-goldens.mjs";

// Issue #1293 (PR 4, INT-ENV-REGISTRY): the controls that took the place of "set NAME=value in the .env".

const snapshot = { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1, concurrency: 6, sandboxRetentionHours: 24 }, { name: "mini2", hostRequests: 1 }, { name: "old1", hostRequests: null, version: "5.6.1" }] };
const view = (over = {}) => ({ role: "operator", readOnly: false, query: {}, data: { snapshot }, ...over });
const text = (h) => String(h).replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
/** The Change form a page draws, whole. */
const changeOf = (page) => { const at = page.indexOf('id="p-wdfc-xchange"'); return at === -1 ? "" : page.slice(at, page.indexOf("</section>", at)); };

test("the hosts a settings form names: this console's own first, then each registry row", () => {
  assert.deepEqual(settingHosts(view()), ["mini1", "mini2", "old1"]);
});

test("Change on this console's own host: a remote and a local key get their form, a secret a write-only one, a never key its reason", async () => {
  const change = async (key, host = null) => String(changeOf(await drawSettings("settings-defaults", `${host === null ? "" : `host=${host}&`}change=${key}`)));
  const jobs = await change("PI_LOG_RETENTION_DAYS");
  assert.match(jobs, /<form class="act" data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="PI_LOG_RETENTION_DAYS">/);
  assert.match(await change("PI_SECRET_RESOLVER_ROOTS"), /data-action="host-env-set"[^>]*><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="PI_SECRET_RESOLVER_ROOTS">/, "a local key on its own host");
  const never = await change("VALKEY_URL");
  assert.match(text(never), /VALKEY_URL is never changed from a browser: the way to the queue itself/);
  assert.ok(!never.includes("<form"), "no form for a never key");
  // Issue #1293 (PR 5): a secret is write-only and has its form: a password field, Replace where it is set, Generate one.
  const secret = await change("WEBHOOK_SECRET");
  assert.match(text(secret), /Write-only: its value is never shown\. A new one is sealed to that machine's own key\./);
  assert.match(secret, /<form class="act" data-action="host-secret-(?:add|replace)" data-secret-form autocomplete="off"><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="WEBHOOK_SECRET">/);
  assert.match(secret, /<input class="input input--code" id="wse2-secret-value" name="value" type="password" maxlength="4096" autocomplete="new-password" spellcheck="false" required>/, "a password field, never a value in it");
  assert.match(secret, /<form class="act" data-action="host-webhook-secret" autocomplete="off"><input type="hidden" name="host" value="mini1"><input type="hidden" name="key" value="WEBHOOK_SECRET">/);
  const egress = await change("PI_EGRESS");
  assert.match(egress, /<select id="wse2-env-value" class="select" name="value"><option value="1"[^>]*>On<\/option><option value="0"[^>]*>Off<\/option><\/select>/, "a switch's control is a closed choice");
  assert.match(text(egress), /One direction of this lets jobs do more: jobs reach any address, not only the allowlist\. The preview says so on its own line\./);
});

test("Change on another host: a local key has its reason and no form, a remote one and a secret name that host", async () => {
  const change = async (key, answers) => String(changeOf(await drawSettings("settings-defaults", `host=build3&change=${key}`, { answers })));
  assert.match(await change("PI_LOG_RETENTION_DAYS", {}), /data-action="host-env-set"[^>]*><input type="hidden" name="host" value="build3"><input type="hidden" name="key" value="PI_LOG_RETENTION_DAYS">/);
  const local = await change("PI_SECRET_RESOLVER_ROOTS", {});
  assert.match(text(local), /PI_SECRET_RESOLVER_ROOTS is changed on its own machine alone: the bound on which scripts the console may declare/);
  assert.ok(!local.includes("<form"), "no form for a local key on another host");
  // A secret on another host: its slot is read there, so Add comes first and the Generate form asks which.
  const secret = await change("WEBHOOK_SECRET", {});
  assert.match(secret, /<form class="act" data-action="host-secret-add" data-secret-form autocomplete="off"><input type="hidden" name="host" value="build3"><input type="hidden" name="key" value="WEBHOOK_SECRET">/);
  assert.match(secret, /data-action="host-webhook-secret"[^>]*><input type="hidden" name="host" value="build3"><input type="hidden" name="key" value="WEBHOOK_SECRET"><div class="field"><label for="wse2-gen-mode">Change<\/label>/);
  // A host whose worker takes no requests says so in the form's place.
  const rows = { doctorSelf: "mini1", hostBudgets: [{ name: "mini1", hostRequests: 1 }, { name: "old1", hostRequests: null, version: "5.6.1" }] };
  assert.match(text(hostSettingForm({ role: "operator", readOnly: false, query: {}, data: { snapshot: rows } }, { id: "x", key: "PI_EGRESS", host: "old1", label: "Egress" })), /old1's worker \(version 5\.6\.1\) takes no requests from the console/);
  assert.ok(!String(changeOf(await drawSettings("settings-defaults", "change=PI_EGRESS", { role: "viewer" }))).includes("data-action"), "a viewer gets no form");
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

test("a machine's own password for the queue: the button while it has none, none while it still has to start with it, and again where it started without it", () => {
  const draw = (row, passwords, more = {}) => text(settingsPassword(view({ query: { name: "mini2" }, now: 5000, data: { snapshot: { ...snapshot, hostBudgets: [{ name: "mini2", hostRequests: 1, startedAt: 2000, ...row }] }, ownPasswords: { cannot: null, words: null, own: {}, since: {}, ...passwords } }, ...more })));
  const given = { own: { mini2: "machine-0a1b2c3d" } };
  assert.match(draw({ valkeyUser: "" }), /mini2 uses the password that machines share\..*Give it its own/);
  const waits = draw({ valkeyUser: "" }, { ...given, since: { mini2: 3000 } });
  assert.match(waits, /It has one already, and uses it once its worker starts again\./);
  assert.ok(!waits.includes("Give it its own"));
  assert.match(draw({ valkeyUser: "" }, { ...given, since: { mini2: 1000 } }), /Give it its own/, "it started since and still has the shared one");
  assert.match(draw({ valkeyUser: "machine-0a1b2c3d" }, given), /a password of its own\..*Take it off now/);
  assert.match(draw({ valkeyUser: null }), /uses the password that machines share\. Its release can have none of its own: upgrade it first\./);
  assert.ok(!draw({ valkeyUser: null }).includes("Give it its own"));
  assert.match(draw({ valkeyUser: null }, given), /has a password of its own\. Its release does not say whether it uses it\..*Take it off now/, "one that went back to an earlier release can still be taken off");
  assert.ok(!draw({ valkeyUser: "" }, { cannot: "refused", words: "This Valkey makes no users." }).includes("Give it its own"));
});
