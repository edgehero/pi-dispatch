/** Settings > Secrets, Access, Updates, Audit log and Defaults for every job, drawn calm (issue #1722). */
import { DEVICES_DRAW } from "./helpers/devices-goldens.mjs";
import assert from "node:assert/strict";
import { test } from "node:test";
import { RESIDENT_AUDIT_EVENTS, RESIDENT_SEGMENT_REASONS } from "../../worker/src/resident-records.mjs";
import { ENV_REGISTRY } from "@edgehero/pi-dispatch/env-registry";
import { AUDIT_ACT_DID, AUDIT_KIND_DID, AUDIT_STOPPED, auditDidWords, auditTargetWords, auditTried, machineDidWords } from "../src/console/audit-words.mjs";
import { machineRowMatches } from "../src/console/audit-all.mjs";
import { parseAuditQuery, readAuditView } from "../src/console/audit-view.mjs";
import { updateLines, updatesList, updatesRest, UPDATES_CALM_WORDS } from "../src/console/panels/updates.mjs";
import { SECRETS_CALM_WORDS, secretsList, secretsLook } from "../src/console/panels/secrets.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { consoleSecretsFixture } from "./helpers/configuration-goldens.mjs";
import { AUDIT_CALM_WORDS, auditCalmRows, auditDays, auditWhole } from "../src/console/panels/audit.mjs";
import { DEFAULTS_WORDS, SETTING_ROWS, defaultWords, findSettings, limitTitle, windowTitle } from "../src/console/panels/settings.mjs";
import { FAULT_CHANGE_KINDS } from "../src/console/fault-changes.mjs";
import { defaultsAddressOf } from "../src/console/addresses.mjs";
import { returnPathOf } from "../src/console/pages.mjs";
import { RECENT_ROWS, recentDoings } from "../src/console/recent-doings.mjs";
import { BUILD3_SETTINGS, drawSettings, settingsSnapshot, OWN_SETTINGS } from "./helpers/settings-goldens.mjs";
import { drawPanelState } from "./helpers/panel-goldens.mjs";
import { parseDocument, runConsoleScript } from "./helpers/script-dom.mjs";

const words = (el) => {
  const out = [];
  const walk = (n) => { if (n.nodeType === 3) out.push(n.data); else if (n.nodeType === 1 && n.localName !== "svg") for (const c of n.childNodes) walk(c); };
  walk(el);
  return out.join(" ").replace(/\s+/g, " ").trim();
};
const panel = (html, id) => { const el = parseDocument(html).getElementById(id); assert.ok(el, `the page draws ${id}`); return el; };
const textOf = (w) => String(w).replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();

test("the audit log has a sentence for every kind of write there is, and for no other", () => {
  assert.deepEqual(Object.keys(AUDIT_KIND_DID).sort(), [...FAULT_CHANGE_KINDS.yes, ...FAULT_CHANGE_KINDS.no].sort());
  for (const [kind, phrase] of [...Object.entries(AUDIT_KIND_DID), ...Object.entries(AUDIT_ACT_DID)]) {
    assert.doesNotMatch(phrase, /[\u2013\u2014!]/, kind);
    // Each can be said of a write that was refused, but for the sign-in that already is one.
    if (kind !== "login-failed") assert.ok(auditTried(phrase), `${kind}: ${phrase}`);
  }
});

test("a switched message is said by when it is told, and one of a later release without a name it does not have (#1717)", () => {
  const did = (kind, target) => textOf(auditDidWords({ action: "write", kind, target, outcome: "ok" }).words);
  assert.equal(did("notify-off", "failure"), "switched off what is told when a job fails");
  assert.equal(did("notify-on", "needs"), "switched on what is told when something needs you");
  assert.equal(did("notify-off", "done"), "switched off what is told when a task somebody asked about is done");
  assert.equal(did("notify-off", "late"), "switched off what is told when a task takes much longer than usual");
  assert.equal(did("notify-off", "machine"), "switched off what is told when a machine with work goes away");
  assert.equal(did("notify-off", "moon"), "switched off a message");
});

test("a refusal, a failure and a write whose outcome nobody knows are each said as that", () => {
  const row = (over) => ({ action: "write", kind: "setting-set", target: "maxTurns", outcome: "ok", ...over });
  const plain = auditDidWords(row({}));
  assert.equal(plain.bad, false);
  const refused = auditDidWords(row({ outcome: "refused" })), failed = auditDidWords(row({ outcome: "failed" }));
  assert.match(textOf(refused.words), /^tried to .*, and was refused$/);
  assert.match(textOf(failed.words), /^tried to .*, and it failed$/);
  assert.deepEqual([refused.bad, failed.bad], [true, true]);
  const unknown = auditDidWords(row({}), "unknown");
  assert.match(textOf(unknown.words), /Whether it took is not known$/);
  assert.equal(unknown.bad, true);
  // A kind of a later release is said by the word it has, never as something it is not.
  assert.equal(textOf(auditDidWords(row({ kind: "moon-landing" })).words), "changed something: moon landing");
});

test("each event a machine keeps of an always-on automation has its words, and each reason it stopped", () => {
  assert.deepEqual(Object.keys(AUDIT_STOPPED).sort(), [...RESIDENT_SEGMENT_REASONS].sort());
  for (const event of RESIDENT_AUDIT_EVENTS) assert.doesNotMatch(machineDidWords({ event, name: "triage" }).before, /does not know/, event);
  for (const event of ["message-refused", "item-read-refused", "egress-lost"]) assert.equal(machineDidWords({ event, name: "triage" }).bad, true, event);
  assert.equal(machineDidWords({ event: "stop", reason: "crash-loop" }).bad, true);
  assert.equal(machineDidWords({ event: "stop", reason: "worker-stop" }).bad, false);
  // An issue is named by its repository alone: the log holds no title, and its number says nothing to a person.
  assert.equal(machineDidWords({ event: "item-read", item: "acme/api#12" }).before, "read an issue of api");
  assert.equal(auditTargetWords("request-pass", "gitlab:group/app!7"), "a change of app");
  assert.equal(auditTargetWords("request-pass", "github:acme/app#7"), "an issue of app");
});

test("a write and the row that says it landed are one line; a write nothing followed keeps its own", () => {
  const row = (seq, over) => ({ state: "ok", entry: { v: 1, seq, prev: "0".repeat(64), at: "2026-10-08T15:00:00.000Z", actor: { name: "ops", role: "operator", session: "s" }, action: "write", kind: "setting-set", target: "maxTurns", outcome: "ok", reason: null, ticket: "t1", ...over } });
  const asked = row(1, {}), landed = row(2, { action: "write-applied" }), alone = row(3, { ticket: "t2" }), refused = row(4, { ticket: "t1", outcome: "refused" });
  assert.deepEqual(auditCalmRows([landed, asked, alone, refused]).map((r) => r.entry.seq), [2, 3, 4]);
  // A row the chain does not vouch for is never folded away: it is what a person must see.
  assert.deepEqual(auditCalmRows([landed, { ...asked, state: "damaged" }]).length, 2);
});

test("the audit log leads with a broken chain, marks what follows it, and says nothing above the list while all is well", async () => {
  const broken = await drawPanelState("audit-damaged.operator");
  assert.match(words(panel(broken, "p-walc-damage")), /damaged/);
  assert.match(words(panel(broken, "p-walc-log")), /This line can't be trusted\./);
  assert.match(words(panel(broken, "p-walc-whole")), new RegExp(AUDIT_CALM_WORDS.broken));
  const well = await drawPanelState("audit-machines.operator");
  assert.equal(words(panel(well, "p-walc-damage")), "");
  assert.match(words(panel(well, "p-walc-whole")), /Nothing was changed after the fact.*unbroken/);
  // The whole table stands behind it, with a row to land on for each line that was shown.
  assert.ok(panel(well, "p-walc-xtable").querySelectorAll("tbody tr").length >= panel(well, "p-walc-log").querySelectorAll("ol.au9 li").length);
});

test("Defaults: bold is what is set here, a limit nobody set is no limit, and what could not be read is not known", async () => {
  const html = await drawSettings("settings-defaults");
  const job = panel(html, "p-wdfc-job"), day = panel(html, "p-wdfc-day");
  const line = (el, name) => el.querySelectorAll("li").find((li) => words(li).startsWith(name));
  assert.equal(line(job, "Turns").querySelector("b") !== null, true, "60 is set here");
  assert.match(words(line(job, "Tokens")), /no limit/);
  assert.equal(line(job, "Tokens").querySelector("b"), null);
  assert.match(words(line(job, "Waits for a lock")), /2 hours at most/);
  assert.match(words(line(day, "At once")), /4/);
  assert.equal(defaultWords("maxTokens", { value: undefined, from: null }), null);
  assert.equal(defaultWords("dailyTokenCap", { value: "40000000", from: "settings" }), "40 million");
  assert.equal(defaultWords("softHoldPct", { value: "80", from: "settings" }), "80% of a limit");
  // Another machine that was not asked shows none of this machine's values.
  const other = parseDocument(await drawSettings("settings-defaults", "host=build3"));
  assert.equal(words(other.getElementById("p-wdfc-job")), "");
  assert.doesNotMatch(words(other.querySelector("main")), /claude-sonnet-5-5/);
  assert.match(words(panel(await drawSettings("settings-defaults", "host=build3", { answers: { build3: BUILD3_SETTINGS } }), "p-wdfc-day")), /At once 8/);
});

test("Find a setting takes its words, its name in the file and its key, and never says a secret's value", async () => {
  assert.ok(findSettings("maxTurns").some((s) => s.key === "maxTurns"));
  assert.ok(findSettings("turns").some((s) => s.key === "maxTurns"));
  assert.ok(findSettings("PI_LOCK_WAIT").some((s) => s.key === "PI_LOCK_WAIT_MAX_MS"));
  assert.deepEqual(findSettings("  "), []);
  // Every setting can be found by its own name, so none is lost behind the lines.
  for (const key of [...Object.keys(SETTING_ROWS), ...Object.keys(ENV_REGISTRY).filter((k) => !Object.values(SETTING_ROWS).some(([, env]) => env === k))]) assert.ok(findSettings(key).some((s) => s.key === key), key);
  const html = await drawSettings("settings-defaults", "find=WEBHOOK_SECRET");
  assert.match(words(panel(html, "p-wdfc-pick")), /set, not shown/);
  assert.match(words(panel(await drawSettings("settings-defaults", "find=zzz"), "p-wdfc-pick")), new RegExp(DEFAULTS_WORDS.nothing));
  for (const role of ["viewer", "agent"]) assert.equal(panel(await drawSettings("settings-defaults", "find=maxTurns", { role }), "p-wdfc-pick").querySelectorAll("a").filter((a) => /[?&]change=/.test(a.getAttribute("href") ?? "")).length, 0, role);
});

test("a window says its days and hours as a person would, and a limit its first number", () => {
  const w = (over, year = 2026) => windowTitle({ scope: "*", from: "20:00", to: "04:00", tz: "UTC", ...over }, Date.UTC(year, 9, 8));
  assert.equal(w({}), "Every day, 20:00 to 04:00");
  assert.equal(w({ days: ["mon", "tue", "wed", "thu", "fri"] }), "On weekdays, 20:00 to 04:00");
  assert.equal(w({ days: ["sat", "sun"], from: "00:00", to: "06:00" }), "In the weekend, 00:00 to 06:00");
  assert.equal(w({ dateFrom: "2027-01-15", dateTo: "2027-01-15", from: "00:00", to: "24:00" }), "15 January 2027, all day");
  assert.equal(w({ dateFrom: "2027-01-15", dateTo: "2027-01-20" }, 2027), "15 January to 20 January, 20:00 to 04:00", "its year only where it is another");
  assert.equal(w({ days: ["mon", "wed", "fri"] }), "On Mondays, Wednesdays and Fridays, 20:00 to 04:00");
  assert.equal(w({ dateFrom: "2026-12-24", days: ["fri"] }), "From 24 December, on Fridays, 20:00 to 04:00");
  assert.deepEqual(limitTitle({ scope: "project:api", dayUsd: 6, memory: "8g" }), { first: "$6 a day", rest: ["8g memory a job"] });
  assert.equal(limitTitle({ concurrent: 1 }).first, "1 job at once");
});

test("a file of windows that cannot be read never reads as no windows", async () => {
  const html = await drawSettings("settings-defaults", "", { snapshot: { ...settingsSnapshot(), pauseWindows: { invalid: "x" }, scopedLimits: { unreadable: "EACCES" } } });
  assert.match(words(panel(html, "p-wdfc-quiet")), /does not load/);
  assert.ok(!words(panel(html, "p-wdfc-quiet")).includes(DEFAULTS_WORDS.noWindow));
  assert.match(words(panel(html, "p-wdfc-own")), /cannot be read/);
  assert.ok(!words(panel(html, "p-wdfc-own")).includes(DEFAULTS_WORDS.noLimit));
});

test("a link to a setting's form on Settings opens it on Defaults for every job, also after a sign-in", () => {
  assert.equal(defaultsAddressOf(new URLSearchParams("change=maxTurns")), "/settings/defaults?change=maxTurns");
  assert.equal(defaultsAddressOf(new URLSearchParams("host=build3&window=1")), "/settings/defaults?host=build3&window=1");
  assert.equal(defaultsAddressOf(new URLSearchParams("becauseRun=gh-1")), null);
  assert.equal(returnPathOf("/settings?change=maxTurns"), "/settings/defaults?change=maxTurns");
  assert.equal(returnPathOf("/settings"), "/settings");
});

test("who was here last, and the settings changed today, come from the log's newest rows, and a log that cannot be read is not known", async () => {
  const now = Date.parse("2026-10-08T15:39:00Z");
  const row = (at, name, over = {}) => ({ at, actor: { name, role: "operator" }, action: "login", outcome: "ok", ...over });
  const write = { action: "write-applied", kind: "setting-set" };
  const rows = [row("2026-10-08T15:00:00Z", "ops", write), row("2026-10-08T14:59:00Z", "ops", { action: "write", kind: "setting-set" }), row("2026-10-08T14:12:00Z", "ci-agent", { ...write, kind: "trigger-edit" }), row("2026-10-07T10:00:00Z", "sam", write), { at: "2026-10-07T09:00:00Z", actor: { name: null, role: "none" }, action: "login-failed" }];
  const got = await recentDoings({ now, read: async () => ({ rows, positions: rows.map((_, i) => `2026-10:${i + 1}`) }) });
  assert.equal(got.settingsToday, 1, "yesterday's is not today's, and a write counts once");
  assert.deepEqual(got.seen["ci-agent"], { at: Date.parse("2026-10-08T14:12:00Z"), changes: 1, changedAt: Date.parse("2026-10-08T14:12:00Z") });
  assert.deepEqual([got.seen.sam.at, got.seen.sam.changes, Object.keys(got.seen).length], [Date.parse("2026-10-07T10:00:00Z"), 0, 3]);
  assert.equal(await recentDoings({ now, read: async () => ({ rows: [], unreadable: "EACCES" }) }), null);
  assert.equal(await recentDoings({ now, read: async () => { throw new Error("x"); } }), null);
  // A busy day the bounded read does not reach the start of has no count, rather than one that is too low.
  let asked = 0;
  const busy = await recentDoings({ now, read: async ({ limit }) => { asked += limit; return { rows: Array.from({ length: limit }, () => row("2026-10-08T15:00:00Z", "ops", write)), positions: Array.from({ length: limit }, (_, i) => `2026-10:${i + 1}`) }; } });
  assert.deepEqual([busy.settingsToday, asked, busy.whole], [null, RECENT_ROWS, false]);
  // A write that did not land is no change, a key of the .env is a setting, and a worker that applies an approved change is nobody who was here.
  const more = [row("2026-10-08T15:00:00Z", "ops", { ...write, outcome: "failed" }), row("2026-10-08T14:00:00Z", "ops", { ...write, kind: "host-env-set" }), row("2026-10-08T13:00:00Z", "ops", { ...write, kind: "host-env-unset" }), { ...row("2026-10-08T12:00:00Z", "sam", write), actor: { name: "sam", role: "worker" } }];
  const other = await recentDoings({ now, read: async () => ({ rows: more, positions: ["2026-10:4", "2026-10:3", "2026-10:2", "2026-10:1"] }) });
  assert.deepEqual([other.settingsToday, other.seen.ops.changes, other.seen.sam, other.whole], [3, 2, undefined, true]);
});

test("Access: what each may do names your own people, and a viewer reads nothing of who has access", async () => {
  const html = await drawSettings("devices");
  assert.match(words(panel(html, "p-wacs-may")), /You le ci-agent/);
  assert.match(words(panel(html, "p-wacs-who")), /ops you, now changes things/);
  const viewer = await drawSettings("devices", "", { role: "viewer" });
  for (const id of ["p-wacs-who", "p-wacs-may"]) assert.doesNotMatch(words(panel(viewer, id)), /ci-agent|\bops\b/, id);
});

test("Access: somebody invited stands with until when, and can be taken back; Revoke acts here for a viewer alone (issue #1734)", async () => {
  const invited = await DEVICES_DRAW["devices-invited.operator"]();
  assert.match(words(panel(invited, "p-wacs-who")), /lee invited, not opened yet\. The link works until/);
  assert.match(words(panel(invited, "p-dev-invite")), /lee was invited by you, not opened yet/);
  const acts = (html) => [...String(html).matchAll(/data-action="(setup-viewer-[a-z]+)"[^>]*>\s*<input type="hidden" name="name" value="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`).sort();
  assert.deepEqual(acts(invited), ["setup-viewer-revoke lee", "setup-viewer-revoke watcher", "setup-viewer-withdraw lee"], "an agent's or an operator's token is the host's to end");
  assert.deepEqual(acts(await DEVICES_DRAW["devices-invited-readonly.operator"]()), []);
});

// ---- what the two reviews of #1722 found ----

const auditRow = (seq, over = {}) => ({ state: "ok", entry: { v: 1, seq, prev: "0".repeat(64), at: "2026-10-08T15:00:00.000Z", actor: { name: "ops", role: "operator", session: "s" }, action: "write", kind: "host-restart", target: "mini1", outcome: "ok", reason: null, ticket: "t1", ...over } });
const drawnLog = (rows, { query = {}, machines, chain = { state: "ok", from: 1, through: 9 } } = {}) => String(auditDays({ role: "operator", query, data: { now: Date.parse("2026-10-08T15:39:00Z"), audit: { rows, chain, ...(machines && { machines }) } } }));
const linesOf = (html) => parseDocument(`<html><body><main>${html}</main></body></html>`).querySelectorAll("ol.au9 li").map((li) => [words(li).replace(/^\d\d:\d\d UTC \S+ /, ""), li.getAttribute("class")]);

test("a write that failed is one red line, never also a line that says it was done", () => {
  assert.deepEqual(linesOf(drawnLog([auditRow(2, { outcome: "failed", reason: "x" }), auditRow(1)])), [["ops tried to restart the worker on mini1, and it failed", "au9-bad"]]);
  assert.deepEqual(linesOf(drawnLog([auditRow(2, { action: "write-applied" }), auditRow(1)])).map(([w]) => w), ["ops restarted the worker on mini1"]);
  // Written since the chain was last checked, or where it cannot be: the two are one line all the same.
  const fresh = (...rows) => linesOf(drawnLog(rows.map((r) => ({ ...r, state: "unchecked" }))));
  assert.deepEqual(fresh(auditRow(2, { outcome: "failed", reason: "x" }), auditRow(1)), [["ops tried to restart the worker on mini1, and it failed", "au9-bad"]]);
  assert.deepEqual(fresh(auditRow(2, { action: "write-applied" }), auditRow(1)).map(([w]) => w), ["ops restarted the worker on mini1"]);
  assert.match(fresh(auditRow(1))[0][0], /Whether it took is not known$/);
  // A sign-in link is written the same way: made, and then that it could not be.
  const link = { action: "login-code", kind: "link", target: "sam" };
  assert.deepEqual(linesOf(drawnLog([auditRow(2, { ...link, outcome: "failed", reason: "x" }), auditRow(1, link)])).map(([w]) => w), ["ops tried to make a sign-in link for sam, and it failed"]);
  assert.deepEqual(linesOf(drawnLog([auditRow(1, link)])).map(([w]) => w), ["ops made a sign-in link for sam"]);
});

test("a message to an always-on automation says as much of its end as any other write", () => {
  const sent = { kind: "resident-message", target: `triage:${"a".repeat(32)}` };
  assert.match(linesOf(drawnLog([auditRow(1, sent)], { query: { action: "write" } }))[0][0], /asked for this: sent triage a message ?\. How it ended is not on this page$/);
  assert.match(linesOf(drawnLog([{ ...auditRow(1, sent), outcome: "unknown" }]))[0][0], /sent triage a message ?\. Whether it took is not known$/);
  assert.match(String(drawnLog([auditRow(2, { ...sent, action: "write-applied" }), auditRow(1, sent)])), /sent <a class="link"/);
});

test("a write that landed with something to say keeps it, on one line", () => {
  const rows = [auditRow(3, { action: "write-applied", kind: "fleet-pause", target: "fleet" }), auditRow(2, { kind: "fleet-pause", target: "fleet", reason: "3 of 5 lines paused, two did not answer" }), auditRow(1, { kind: "fleet-pause", target: "fleet" })];
  assert.deepEqual(linesOf(drawnLog(rows)).map(([w]) => w), ["ops paused everything. 3 of 5 lines paused, two did not answer"]);
});

test("where a page is a part of the log, a write whose end is on another page is not said to be done", () => {
  for (const query of [{ before: "2026-10:9" }, { action: "write" }]) assert.match(linesOf(drawnLog([auditRow(1)], { query }))[0][0], /How it ended is not on this page$/);
  assert.doesNotMatch(linesOf(drawnLog([auditRow(1)]))[0][0], /How it ended/);
});

test("a cancelled preview changed nothing, a link that was made is no sign-in, and a refused tool call names no machine", () => {
  const said = (over) => textOf(auditDidWords(auditRow(1, over).entry).words);
  assert.equal(said({ kind: "host-secret-add", target: "private-preview", reason: "private setup preview cancelled" }), "cancelled a preview, so nothing was changed");
  assert.equal(said({ target: "private-preview", outcome: "refused" }), "tried to cancel a preview, and was refused");
  assert.equal(textOf(auditDidWords(auditRow(1, { kind: "from-a-newer-release" }).entry, "unknown").words), "changed something: from a newer release. Whether it took is not known");
  assert.equal(said({ action: "login-code", kind: "link-and-short-code", target: "sam" }), "made a sign-in link for sam");
  assert.equal(said({ action: "login-code", kind: null, target: null }), "signed in with a link");
  assert.equal(said({ action: "login-code", kind: null, target: "/login/code", outcome: "refused" }), "tried to sign in with a link, and was refused");
  assert.equal(said({ action: "login-approval", kind: null, target: null }), "signed in with an approval");
  assert.equal(said({ target: "tool", outcome: "refused" }), "tried to restart a worker, and was refused");
});

test("the audit search finds who did it and the words on the line, for a person's rows and a machine's", async () => {
  const entries = [auditRow(3, { actor: { name: "person-3", role: "operator", session: "s" }, kind: "fleet-pause", target: "fleet" }).entry, auditRow(2).entry, auditRow(1, { action: "login", kind: null, target: null }).entry];
  const find = async (q) => (await readAuditView({ query: parseAuditQuery(new URLSearchParams({ q }).toString()).query, read: async () => ({ rows: entries, positions: ["2026-10:3", "2026-10:2", "2026-10:1"], next: null }), verify: async () => ({ ok: true }) })).rows.map((r) => r.entry.seq);
  assert.deepEqual(await find("person-3"), [3]);
  assert.deepEqual(await find("Paused every"), [3]);
  assert.deepEqual(await find("signed in"), [1]);
  assert.deepEqual(await find("host-restart"), [2], "its kind still finds it");
  assert.deepEqual(await find("ops restarted the worker"), [2], "a line as it is read, from who to what");
  assert.deepEqual(await find("nothing like it"), []);
  assert.equal(machineRowMatches({ name: "triage", event: "pause", by: "ops" }, { q: "triage was paused" }), true);
  assert.equal(machineRowMatches({ name: "triage", event: "start" }, { q: "was paused" }), false);
});

test("the audit list says when what a machine kept is missing from it, and which page tells more", () => {
  const list = (machines, query) => drawnLog([auditRow(1)], { machines, query });
  assert.ok(list({ unreadable: "EVALKEY", list: [] }).includes(AUDIT_CALM_WORDS.short));
  assert.ok(list({ unreadable: null, list: [{ machine: "mini1", unreadable: true }] }).includes(AUDIT_CALM_WORDS.short));
  assert.ok(!list({ unreadable: null, list: [{ machine: "mini1" }] }).includes(AUDIT_CALM_WORDS.short));
});

test("a log nobody could check is not said to be whole", () => {
  for (const chain of [null, { state: "unreadable", why: "directory" }]) {
    const html = String(auditWhole({ role: "operator", data: { audit: { rows: [], chain } } }));
    assert.ok(html.includes(AUDIT_CALM_WORDS.unread) && !html.includes(AUDIT_CALM_WORDS.whole));
  }
});

test("the reader's own days: each line stands under the day it was where the page is read", () => {
  const now = Date.parse("2026-10-08T12:00:00Z");
  const li = (at, name) => `<li><time datetime="${at}" data-time="hour"></time><span>${name}</span></li>`;
  // As a server in another zone would group them: all under one day.
  const page = runConsoleScript(CONSOLE_SCRIPT, `<html><body data-now="${now}"><main id="main"><section><h2>Today</h2><div data-days="${now}"><ol class="au9">${li("2026-10-08T09:00:00.000Z", "a")}${li("2026-10-07T23:30:00.000Z", "b")}<li><time></time><span>damaged</span></li>${li("2026-10-05T08:00:00.000Z", "c")}</ol></div></section></main></body></html>`, { url: "/settings/audit" });
  const box = page.document.querySelector("[data-days]");
  assert.deepEqual(box.childNodes.filter((n) => n.nodeType === 1).map((n) => words(n)), ["09:00 a", "Yesterday", "23:30 b damaged", "Monday 5 October", "08:00 c"]);
  assert.equal(page.document.querySelector("h2").textContent, "Today");
});

const updatesView = (over) => ({ role: "operator", query: {}, data: { now: NOW, updates: { state: "looking", at: NOW, pi: { state: "current", pinned: "1.0.0", newest: "1.0.0" }, packages: [], hosts: [], triggers: [], recent: [], stagedUnreadable: false, ...over } } });
test("Updates says everything is up to date only where every part was read, and names what was not", () => {
  const titled = (over) => words(parseDocument(`<html><body><main>${String(updatesList(updatesView(over)))}</main></body></html>`).querySelector("h2"));
  const drawn = (over) => textOf(updatesList(updatesView(over)));
  const pkg = (name, state) => ({ name, state, version: "1.0.0", newest: null, standings: [], desired: null, canary: null, adapter: false });
  assert.equal(titled({ packages: [pkg("pi-lint", "current")] }), UPDATES_CALM_WORDS.none);
  for (const over of [{ pi: { state: "unknown", pinned: "1.0.0", newest: null } }, { packages: [pkg("pi-lint", "unknown")] }, { stagedUnreadable: true }]) assert.equal(titled(over), UPDATES_CALM_WORDS.unknown, JSON.stringify(over));
  assert.match(drawn({ pi: { state: "unknown", pinned: "1.0.0", newest: null }, packages: [pkg("pi-lint", "unknown"), pkg("pi-test", "current")] }), /could not read what is newest of pi and pi-lint\./);
  // Beside an update there is, too.
  assert.match(drawn({ pi: { state: "checks-passing", pinned: "1.0.0", newest: "1.1.0" }, packages: [pkg("pi-lint", "unknown")] }), /could not read what is newest of pi-lint\./);
  assert.match(textOf(updatesRest(updatesView({ stagedUnreadable: true }))), /the extensions could not be read/);
  const quiet = { hosts: [{ name: "mini2", state: "unknown", version: null, tested: "1.0.0" }] };
  assert.equal(titled(quiet), UPDATES_CALM_WORDS.unknown);
  assert.match(drawn(quiet), /Which pi mini2 has could not be read\./);
  assert.match(textOf(updatesRest(updatesView({ state: "unknown", at: null }))), /pi on each machine\s*not known/);
});

test("an update on its way names the machine that did not answer in a day, and the one that could not be read", () => {
  const row = (...states) => ({ name: "pi-lint", state: "adopting", version: "1.0.0", newest: "1.1.0", canary: null, adapter: false, desired: { op: "adopt", version: "1.1.0", from: "1.0.0", by: "ops", at: NOW }, standings: states.map(([host, state]) => ({ host, state })) });
  const line = (...states) => updateLines(updatesView({ packages: [row(...states)] }))[0];
  const late = line(["mini1", "adopted"], ["offline1", "overdue"]);
  assert.match(late.words, /1 of 2 machines have it; offline1 has not answered in a day/);
  assert.match(String(late.mark), /mk/, "with the mark of what needs a look");
  assert.match(line(["mini1", "adopted"], ["build3", "unread"]).words, /whether build3 has it is not known/);
  assert.equal(line(["mini1", "adopted"], ["build3", "pending"]).words, "on its way: 1 of 2 machines have it");
});

test("a secret is said to be used by nothing only where the automations could be read", () => {
  const secrets = consoleSecretsFixture(NOW);
  const draw = (triggersKnown) => { const profiles = secrets.profiles.map((p) => ({ ...p, triggers: [], uses: [], source: "overlay" })); const ctx = { role: "operator", data: { now: NOW, secrets: { ...secrets, profiles, triggersKnown } } }; return [textOf(secretsLook(ctx)), textOf(secretsList(ctx))]; };
  assert.match(draw(true)[0], /Nothing uses/);
  assert.doesNotMatch(draw(false)[0], /Nothing uses/);
  assert.match(draw(false)[1], /not known/);
});

test("Access: with a log that could not be read, nobody is said to be not seen lately", async () => {
  const html = await drawSettings("devices", "", { audit: { rows: [], unreadable: "EACCES" } });
  assert.match(words(panel(html, "p-wacs-who")), /when they were last here is not known/);
  assert.doesNotMatch(words(panel(html, "p-wacs-who")), /not seen lately/);
  assert.match(words(panel(await drawSettings("devices"), "p-wacs-who")), /ci-agent 1 change today/);
  // Nothing set is what counts, not none: pi's own tool starts three an hour.
  const unset = structuredClone({ env: {}, set: [], unread: [], pending: [], overlay: {} });
  assert.match(words(panel(await drawSettings("devices", "", { ownSettings: unset }), "p-wacs-agents")), /3 from pi, none by an agent token/);
});

test("a window and a limit are deleted from their own form, also where there are only a few", async () => {
  for (const [query, action, list] of [["window=1", "pause-window-delete", "p-wdfc-xwin"], ["limit=1", "limit-delete", "p-wdfc-xlim"]]) {
    const form = panel(await drawSettings("settings-defaults", query), "p-wdfc-xchange").querySelector(`[data-action="${action}"]`);
    assert.equal(form?.querySelector("input[name=index]")?.getAttribute("value"), "0", action);
    assert.equal(form.getAttribute("data-lands"), `/settings/defaults#${list}`, "not to the same number, which is the next row's by then");
  }
  for (const query of ["window=add", "limit=add"]) assert.doesNotMatch(String(await drawSettings("settings-defaults", query)).split('id="p-wdfc-xchange"')[1].split("</section>")[0], /data-action="(pause-window|limit)-delete"/);
});

test("Defaults: how many are not set is not known while the settings file does not load, and a time in milliseconds says how long it is", async () => {
  const broken = await drawSettings("settings-defaults", "", { snapshot: { ...settingsSnapshot(), settings: { path: "/srv/deployment/settings.json", invalid: "x" } } });
  assert.match(words(panel(broken, "p-wdfc-rest")), /Not set not known/);
  const lock = words(panel(await drawSettings("settings-defaults", "change=PI_LOCK_WAIT_MAX_MS"), "p-wdfc-xchange"));
  assert.match(lock, /not set, so 2 ?h/);
  assert.match(lock, /New, in milliseconds/);
  for (const [ms, said] of [["250", "250 milliseconds"], ["1500", "1.5 seconds"], ["90000", "90 seconds"], ["60000", "1 minute"]]) {
    const at = await drawSettings("settings-defaults", "change=PI_WAIT_INTERVAL_MS", { ownSettings: { ...OWN_SETTINGS, env: { ...OWN_SETTINGS.env, PI_WAIT_INTERVAL_MS: ms } } });
    assert.match(words(panel(at, "p-wdfc-xchange")), new RegExp(`${ms}, ${said.replace(".", "\\.")}`));
  }
});

test("the page after a delete puts the focus on what was done, also where its address names a list", () => {
  for (const [kept, focused] of [["/settings/defaults#p-wdfc-xwin", true], ["/settings/defaults", true], ["/settings/access#p-wdfc-xwin", false]]) {
    const held = new Map([["pd-lands-at", kept]]);
    const sessionStorage = { getItem: (k) => held.get(k) ?? null, setItem: (k, v) => held.set(k, v), removeItem: (k) => held.delete(k) };
    const { document } = runConsoleScript(CONSOLE_SCRIPT, '<html><body><main id="main"><div data-done><p class="banner__t">Deleted the quiet hours</p></div><section id="p-wdfc-xwin"></section></main></body></html>', { url: "/settings/defaults", sessionStorage });
    assert.equal(document.activeElement === document.querySelector(".banner__t"), focused, kept);
    assert.equal(held.has("pd-lands-at"), false, "once");
  }
});

test("a sign-in link in a log without its failures says that how it ended is not here", async () => {
  const link = { state: "ok", entry: { seq: 4, at: "2026-12-28T10:00:00.000Z", actor: { name: "shell", role: "none" }, action: "login-code", target: "rob", outcome: "ok", ticket: "t1" } };
  assert.equal(auditCalmRows([link])[0].outcome, undefined);
  assert.equal(auditCalmRows([link], { part: true, failures: false })[0].outcome, "elsewhere");
  assert.match(String(auditDidWords(link.entry, "elsewhere").words), /not on this page/);
  assert.doesNotMatch(String(auditDidWords(link.entry, null).words), /not on this page/);
});

test("a space after the last word of a search is no part of it", () => {
  assert.equal(parseAuditQuery(new URLSearchParams({ q: "signed in " })).query?.q, "signed in");
  assert.ok(!parseAuditQuery(new URLSearchParams({ q: "  " })).query?.q, "and spaces alone look for nothing");
});
