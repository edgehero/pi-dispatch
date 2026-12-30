/** Issue #1580, drawn calm since #1719 (the WorkFaultCalm card): what the page, Home, Needs you, an agent and the chat say of one fault behind several stopped runs. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { emptyFaults, noteEnd, takeTry } from "@edgehero/pi-dispatch/fault-judge";
import { FAULTS_KEY, makeFaultStore } from "@edgehero/pi-dispatch/fault-store";
import { subscriptionStatusKey } from "@edgehero/pi-dispatch/subscription-status";
import { agentReadProjection } from "../src/agent-read.mjs";
import { parkedForChat } from "../src/chat-reads.mjs";
import { ACTIONS } from "../src/console/actions.mjs";
import { FAULT_CHANGE_KINDS, FAULT_CHANGES_SHOWN, faultChangesOf } from "../src/console/fault-changes.mjs";
import { loadPageData } from "../src/console/pages.mjs";
import { CONSOLE_SCRIPT } from "../src/console/script.mjs";
import { FAULT_OVER_SHOWN_MS, agentFaults, faultId, faultJobs, faultNoun, faultRows, faultSettingsOf, faultWaits, repairedRows } from "../src/faults-view.mjs";
import { lineList } from "../src/console/kit.mjs";
import { repairedLines } from "../src/console/panels/fault.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { AUDIT, ENDS, FAULT_DRAW, FAULT_ID, WAITS, drawFault, faultOf, faultSnapshot } from "./helpers/fault-goldens.mjs";
import { NOW } from "./helpers/overview-snapshot.mjs";
import { runConsoleScript } from "./helpers/script-dom.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
const words = (html) => main(html).replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
/** Every action a press can post: a form's own, or the one its picked row names. */
const actions = (html) => [...String(html).matchAll(/data-action(?:-is)?="([a-z-]+)"/g)].map((m) => m[1]);
const main = (html) => String(html).slice(String(html).indexOf("<main"));
const only = (over) => faultRows({ faults: [faultOf(over)], ends: ENDS })[0];

test("the rows: open ones first, the oldest first; what a run cost and tried is counted by its own fault, and a run elsewhere that got through is one that used none of what is shared", () => {
  const rows = faultRows({ faults: [faultOf({ id: "a".repeat(16), closedAt: NOW - 2, closedBy: { why: "run" } }), faultOf({ id: "b".repeat(16), openedAt: NOW - 5 }), faultOf(), faultOf({ id: "c".repeat(16), closedAt: NOW - 1, closedBy: { why: "run" } })], ends: ENDS });
  assert.deepEqual(rows.map((row) => row.id[0]), ["0", "b", "c", "a"]);
  const [one] = rows;
  assert.deepEqual([one.costMicros, one.attempts, one.elsewhere, one.parts.host], [310_000, 8, 4, "mini1"]);
  const both = only({ shared: { machine: "mini1", forge: "github" } });
  assert.equal(both.elsewhere, 0, "a run that used one of the two says nothing about it");
  const here = only({ cause: "forge", group: "forge", shared: { forgeHere: "mini1|github", providerHere: "mini1|openrouter", bundle: "mini1|vault" } });
  assert.deepEqual([here.parts.host, here.parts.forge, here.parts.provider, here.parts.secrets], ["mini1", "github", "openrouter", "vault"], "one of a machine names both");
});

test("issue #1605: a fault of a login names it by its id only where the machine has several of that provider or where nobody could look, and the credit of a plan always", () => {
  const rows = (payer, logins, shared = {}) => faultRows({ faults: [faultOf({ cause: "provider", group: "provider", shared: { payer, ...shared } })], ends: ENDS }, { logins })[0];
  const row = (ownerHost, id, provider = "openai") => ({ ownerHost, provider, id });
  const one = [row("mini1", "team"), row("mini2", "own"), row("mini1", "max", "anthropic")], two = [...one, row("mini1", "own")];
  const said = (fault) => [faultNoun(fault), faultJobs(fault), fault.parts.host];
  assert.deepEqual(said(rows("mini1|openai|team", one)), ["A fault with openai", "with openai on mini1", "mini1"], "the one login there needs no name");
  for (const logins of [two, null]) assert.deepEqual(said(rows("mini1|openai|team", logins)), ["A fault with openai on the login team", "with openai on the login team on mini1", "mini1"]);
  assert.deepEqual(said(rows("mini1|openai|credit:team", one)), ["A fault with openai on the included credit of the login team", "with openai on the included credit of the login team on mini1", "mini1"]);
  assert.deepEqual(said(rows("mini1|openai", two)), ["A fault with openai", "with openai on mini1", "mini1"], "a key is no login");
  assert.equal(rows("secret|0123456789abcdef", two).parts.login, undefined);
  assert.equal(faultNoun(rows("mini1|openai|team", two), { viewer: true }), "A fault with a model provider");
  assert.ok(!JSON.stringify(agentFaults({ rows: [rows("mini1|openai|team", two)] })).includes("team"), "an agent's copy has no login of it");
});

test("what waits is counted once a job: a stopped one tried again is one task, one that never started another, and one that is over or does not go again by itself none", () => {
  const fault = only({});
  const { stopped, held, count } = faultWaits(fault, WAITS);
  assert.deepEqual([stopped.length, held.length, count], [5, 3, 8]);
  assert.deepEqual(faultWaits(only({ runs: faultOf().runs.map((run, i) => (i === 0 ? { ...run, gone: true } : i === 1 ? { ...run, goes: false } : run)) }), null).count, 3, "one that did not go and one that does not go again are no task that waits");
  assert.equal(faultWaits(fault, WAITS.map((row) => ({ ...row, fault: "f".repeat(16) }))).held.length, 0, "a job that waits for another fault is not here");
});

test("the settings are read as the worker reads them: unset or no number is the default, and 0 is off for the runs alone", () => {
  assert.deepEqual(faultSettingsOf({}), { runs: 3, first: 30, every: 60 });
  assert.deepEqual(faultSettingsOf({ PI_FAULT_RUNS: "0", PI_FAULT_FIRST_TRY_MINUTES: "0", PI_FAULT_TRY_EVERY_MINUTES: "5" }), { runs: 0, first: 30, every: 5 });
  assert.deepEqual([faultId("0123456789abcdef"), faultId("0123456789ABCDEF"), faultId(7)], ["0123456789abcdef", null, null]);
});

test("a viewer reads that tasks wait and for what kind of fault: never what was said, found or changed, by whom, or which machine or key it is, and has no button", async () => {
  for (const state of Object.keys(FAULT_DRAW).filter((key) => key.endsWith(".viewer"))) {
    const page = main(await FAULT_DRAW[state]());
    for (const secret of ["ETIMEDOUT", "Egress allow", "pi-egress", "401", "revoked", "openrouter"]) assert.ok(!page.includes(secret), `${state}: ${secret}`);
    assert.deepEqual(actions(page).filter((name) => /^(fault|host|egress)-/.test(name)), [], state);
  }
  const page = main(await FAULT_DRAW["fault-doctor.viewer"]());
  assert.ok(!/mini1/.test(page), "nor the machine");
  assert.match(words(page), /and 8 tasks wait\. That costs nothing\./);
  assert.ok(!words(page).includes("What you can do"), "no heading over an answer that is not theirs to give");
  const operator = main(await FAULT_DRAW["fault-night.operator"]());
  for (const said of ["ETIMEDOUT", "Egress allow mini1", "Open mini1"]) assert.ok(operator.includes(said), said);
  assert.deepEqual([...new Set(actions(operator))].filter((name) => /^(fault|host)-/.test(name)).sort(), ["fault-go-on", "fault-try", "host-doctor", "host-env-set"]);
  assert.deepEqual(actions(await FAULT_DRAW["fault-night-readonly.operator"]()).filter((name) => /^fault-/.test(name)), [], "a read-only console draws the request without its buttons");
});

test("the doctor's finding leads with the button that mends it, and one of another cause, or from before the fault, is not said", async () => {
  const page = await FAULT_DRAW["fault-doctor.operator"]();
  assert.match(words(page), /The doctor found it: The egress proxy pi-egress is not running/);
  assert.ok(actions(page).includes("egress-start"));
  assert.match(words(await FAULT_DRAW["fault-secret.operator"]()), /The doctor found it: The secrets profile vault does not answer .*Open Secrets/);
  const with_ = async (row) => words(await drawFault({ snapshot: faultSnapshot({ faults: [faultOf()], doctor: { hosts: [{ name: "mini1", version: "5.9.0", counts: { ok: 1, warn: 0, fail: 1 }, more: 0, ageMs: 0, ...row }], more: 0 } }) }));
  const down = [{ id: "egress.proxy", level: "fail", label: "The proxy of mini1 is down" }];
  assert.match(await with_({ at: NOW - MIN, checks: down }), /The doctor found it: The proxy of mini1 is down/);
  assert.doesNotMatch(await with_({ at: faultOf().since - 1, checks: down }), /The doctor found it:/, "a look from before it");
  assert.doesNotMatch(await with_({ at: NOW - MIN, checks: [{ id: "secrets.vault", level: "fail", label: "A vault" }] }), /The doctor found it:/, "a finding that is no cause of this");
});

test("issue #1724: what works again names the work it refused, until that ran again or its reader has seen it; what goes on by itself is not named", () => {
  const facts = { machine: "mini1", venue: "mini1|local", image: "mini1|job:5", automation: "a" };
  const network = { cause: "network", group: "network" };
  const stop = (run, at, over = {}) => ({ run, job: run, queue: "pi-jobs", task: `github:acme/web#${run.slice(1)}`, at, startedAt: at, reason: "egress-proxy-stopped", good: false, goes: true, fault: network, facts, work: "w", ...over });
  const good = (run, at, over = {}) => stop(run, at, { reason: null, good: true, fault: null, ...over });
  const of = (...ends) => repairedRows({ v: 1, faults: [], ends }).map((row) => [row.since, row.runs.map((run) => run.run), row.parts.host]);
  assert.deepEqual(of(stop("r1", 10)), [], "nothing ran since");
  assert.deepEqual(of(stop("r1", 10), good("r2", 20, { facts: { ...facts, machine: "mini2", venue: "mini2|local" } })), [], "a run elsewhere says nothing of this machine");
  assert.deepEqual(of(stop("r1", 10), good("r2", 20, { startedAt: 5 })), [], "nor one that began before it");
  assert.deepEqual(of(stop("r1", 10), stop("r3", 12), good("r2", 20), good("r4", 30)), [[20, ["r3", "r1"], "mini1"]], "since the first good run, the newest work first");
  assert.deepEqual(of(stop("r1", 10), good("r2", 20), stop("r3", 25), good("r4", 30)), [[30, ["r3", "r1"], "mini1"]], "stopped again, since the last time");
  assert.deepEqual(of(stop("r1", 10), good("r9", 20, { task: "github:acme/web#1" })), [], "its task had a later run");
  assert.deepEqual(of(stop("r1", 10, { of: "f" }), good("r2", 20)), [], "a fault's own runs go on by themselves");
  assert.deepEqual(of(stop("r1", 10, { of: "f", goes: false }), good("r2", 20)), [[20, ["r1"], "mini1"]], "but not one that goes on from another run");
  const lines = (ends, { role = "operator", rows = [], seen, readOnly = false } = {}) => String(lineList(repairedLines({ role, readOnly, now: NOW, query: seen === undefined ? {} : { seen }, data: { snapshot: { faults: { rows: [], repaired: repairedRows({ v: 1, faults: [], ends }) }, waiting: { rows } } } })) ?? "");
  const ends = [stop("r1", NOW - 9 * HOUR), good("r2", NOW - 2 * HOUR)];
  const text = (html) => html.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  assert.match(text(lines(ends)), /^Mini1 works again Since [^.]+\. web#1 was refused meanwhile, and can run now\. Run it again$/i);
  assert.match(lines(ends), /data-action="rerun"[^]*value="r1"/);
  assert.match(text(lines([...ends.slice(0, 1), stop("r3", NOW - 8 * HOUR), ends[1]])), /2 jobs were refused meanwhile, and can run now\. web#3 It can run now\. Run it again web#1 It can run now\. Run it again$/, "of several, each on its own line");
  assert.doesNotMatch(lines(ends).replace(/<a[ >][^]*?<\/a>/g, (a) => (/<a[ >]/.test(a.slice(2)) ? "NESTED" : "")), /NESTED/, "no link in a link");
  assert.equal(lines(ends, { rows: [{ jobId: "r1" }] }), "", "in line again");
  assert.deepEqual([lines(ends, { seen: NOW - HOUR }) === "", lines(ends, { seen: NOW - 3 * HOUR }) === ""], [true, false], "until it was seen");
  assert.equal(lines([stop("r1", NOW - 40 * HOUR), good("r2", NOW - 25 * HOUR)]), "", "a day where nobody knows");
  assert.doesNotMatch(lines(ends, { readOnly: true }), /data-action/);
  assert.match(text(lines(ends, { role: "viewer" })), /^A machine works again Since [^.]+\. 1 job was refused meanwhile, and can run now\.$/);
});

test("its three buttons: no second try beside one that runs, and none once it is over", async () => {
  const of = async (key) => [...new Set(actions(await FAULT_DRAW[key]()))].filter((name) => /^(fault-|host-doctor)/.test(name)).sort();
  assert.deepEqual(await of("fault-night.operator"), ["fault-go-on", "fault-try", "host-doctor"]);
  assert.deepEqual(await of("fault-trying.operator"), ["fault-go-on", "host-doctor"]);
  for (const key of ["fault-over.operator", "fault-gone.operator", "fault-none.operator"]) assert.deepEqual(await of(key), [], key);
});

test("who ended it is said as it was: only a run that got through means that it works again, on its page and on Home, for a day", async () => {
  const page = async (closedBy) => words(await drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ closedAt: NOW - MIN, closedBy })], waiting: [] }) }));
  assert.match(await page({ why: "run", run: "gh-1-2" }), /Mini1 works again|mini1 works again/i);
  for (const [why, said] of [["person", /A person let its jobs go on/], ["gone", /Its machine has not looked for a day/], ["off", /Stopping for one fault was switched off/], ["idle", /Nothing waited for it for a day/]]) {
    const got = await page({ why, by: null });
    assert.match(got, said);
    assert.doesNotMatch(got, /mini1 works again/i, why);
  }
  const home = async (closedAt, why = "run") => /works again since/.test(words(await drawFault({ page: "overview", q: {}, snapshot: faultSnapshot({ faults: [faultOf({ closedAt, closedBy: { why } })], waiting: [] }) })));
  assert.deepEqual([await home(NOW - MIN), await home(NOW - FAULT_OVER_SHOWN_MS), await home(NOW - MIN, "person")], [true, false, false]);
  // Issue #1724: where the page knows when its reader last looked, until they have seen it, however long ago that was, and no longer.
  const seen = async (closedAt, at) => /works again since/.test(words(await drawFault({ page: "overview", q: { seen: at }, snapshot: faultSnapshot({ faults: [faultOf({ closedAt, closedBy: { why: "run" } })], waiting: [] }) })));
  assert.deepEqual([await seen(NOW - 3 * FAULT_OVER_SHOWN_MS, NOW - 4 * FAULT_OVER_SHOWN_MS), await seen(NOW - 60 * MIN, NOW - 30 * MIN)], [true, false]);
});

test("Home and Needs you hold one item for one fault, blocking, whatever number of tasks it stops; faults that were not read are said, never left out", async () => {
  const two = words(await FAULT_DRAW["parked-faults.operator"]());
  assert.match(two, /One press Jobs stop on mini1: 8 tasks wait for one fault Open it .*with openrouter on mini1: 3 tasks wait for one fault Open it/);
  assert.match(words(await FAULT_DRAW["overview-fault.operator"]()), /Needs you Holds up 8 tasks .* Jobs stop on mini1: 8 tasks wait for one fault/);
  const unread = words(await drawFault({ page: "overview", q: {}, snapshot: faultSnapshot({ unreadable: true, waiting: [] }) }));
  assert.match(unread, /faults that hold jobs/);
  assert.doesNotMatch(unread, /No problems\./);
  assert.match(words(await FAULT_DRAW["fault-unread.viewer"]()), /The faults could not be read/);
});

test("an agent's copy is rebuilt: ids, closed words, numbers and a machine's name, and nothing of what was said, found, or named by a person", () => {
  const odd = only({ said: { text: "SECRET-SAID", at: NOW }, doctor: { at: NOW, host: "mini1", finding: { id: "egress.x", label: "SECRET-FOUND" } }, shared: { machine: "mini1", provider: "SECRET-PROVIDER", payer: "secret|SECRET-HASH", image: "mini1|SECRET-IMAGE" }, closedAt: NOW, closedBy: { why: "person", by: "SECRET-WHO" } });
  const copy = agentFaults({ rows: [odd, { ...odd, cause: "no such cause" }, null, { id: "x" }], settings: { runs: 3, first: 30, every: 60 }, more: "SECRET-MORE" });
  assert.deepEqual([copy.rows.length, copy.rows[0].parts.host, copy.rows[0].closedBy, copy.rows[0].runs.length, copy.rows[0].runs[0].goes], [1, "mini1", { why: "person" }, 5, true]);
  assert.ok(!JSON.stringify(copy).includes("SECRET"), JSON.stringify(copy));
  assert.ok(!JSON.stringify(agentReadProjection({ faults: { rows: [odd] } })).includes("SECRET"));
  assert.equal(agentFaults("x"), undefined);
  assert.equal(faultNoun(odd, { viewer: true }), "A fault on a machine");
});

test("the night as the worker keeps it, after each task has tried: when each first stopped, how often it tried, and what all of it cost", async () => {
  let state = emptyFaults();
  const facts = { machine: "mini1", venue: "mini1|local", image: "mini1|job:1", forge: "github" };
  const end = (n, at, over = {}) => { state = noteEnd(state, { at, startedAt: at - MIN, run: `gh-${n}`, job: `gh-${n}`, queue: "pi-jobs", task: `github:acme/web#${n}`, fault: { cause: "network", group: "network" }, reason: "egress-unavailable", good: false, facts, began: true, cost: 100_000, goes: true, born: at - HOUR, attempts: 1, ...over }, { runs: 3, firstMs: HOUR, everyMs: HOUR, newId: () => FAULT_ID }).state; };
  const from = NOW - 7 * HOUR;
  for (const n of [1, 2, 3]) end(n, from + n * MIN);
  const attempt = (n, hour, over) => { state = takeTry(state, FAULT_ID, { run: `gh-${n}`, at: from + hour * HOUR, untilMs: HOUR, now: true }); end(n, from + hour * HOUR + MIN, over); };
  for (const n of [1, 2, 3]) attempt(n, n);
  attempt(1, 4, { fault: null, reason: "over-budget", cost: 900_000 });
  const drawn = words(await drawFault({ snapshot: faultSnapshot({ faults: state.faults, ends: state.ends, waiting: [] }) }));
  assert.match(drawn, /No more jobs start on mini1 3 in a row is one fault\./);
  assert.match(drawn, /One job tried, and stopped The same fault\..*2 more tries.*One job tried It ended for something else/);
  assert.equal(drawn.match(/stopped at 08:4\d UTC ?, tried (?:once|2 times) since/g)?.length, 3, drawn);
  assert.match(drawn, /The 3 runs and 4 tries cost \$1\.50\./);
});

test("the picture: a line for each machine, the fault's own first, with what completed, what it stopped and what tried; a run that ended for something else stands in none", () => {
  const night = only({}).night;
  const counts = (lane) => ["good", "stopped", "try"].map((end) => lane.runs.filter((run) => run.end === end).length);
  assert.deepEqual(night.map((lane) => [lane.name, ...counts(lane)]), [["mini1", 1, 3, 5], ["mini2", 4, 0, 0]]);
  const other = { ...ENDS.at(-1), at: NOW - MIN, good: false, fault: { cause: "setup", group: "setup" }, reason: "x" };
  const drawn = (over, ends = ENDS) => faultRows({ faults: [faultOf(over)], ends })[0].night;
  assert.equal(drawn({}, [...ENDS, other]).find((lane) => lane.name === "mini2").runs.length, 4, "a run that ended for something else");
  assert.deepEqual(drawn({ closedAt: faultOf().openedAt }).map((lane) => counts(lane)), [[1, 3, 0]], "nothing from after it was over");
  assert.deepEqual(drawn({ cause: "setup" }), [], "an automation's own fault is of no machine");
  assert.deepEqual(drawn({ cause: "provider" }), [], "no provider named by these runs is no line, never one without a name");
});

test("the picture, the titles and what changed are an operator's: none of them in a viewer's page or an agent's copy", async () => {
  const [operator, viewer] = [main(await FAULT_DRAW["fault-night.operator"]()), main(await FAULT_DRAW["fault-night.viewer"]())];
  assert.match(operator, /<svg class="ny-img"[^>]*aria-label="mini1: 1 completed, 3 stopped, 5 tries\. mini2: 4 completed, 0 stopped, 0 tries"/);
  assert.ok(!/ny-img|mini[12]/.test(viewer));
  assert.ok(operator.includes("Export the invoices as CSV") && !viewer.includes("Export the invoices"));
  assert.equal("night" in agentFaults({ rows: [only({})] }).rows[0], false);
  // Every task that waits is asked for by its title, one that is on no board too.
  const asked = [];
  await loadPageData("fault", { id: FAULT_ID }, { now: () => NOW, fleet: { snapshot: async () => faultSnapshot(), workTitles: async (items) => (asked.push(...items), { titles: {} }) }, audit: async () => ({ rows: [], positions: [] }) }, { role: "operator" });
  for (const row of WAITS) assert.ok(asked.includes(row.item), row.item);
});

test("beside a doctor's finding no job is promised on the first day, and from the second on it is", async () => {
  assert.match(words(await FAULT_DRAW["fault-doctor.operator"]()), /The doctor looks again at \d\d:\d\d UTC ?, and one job tries it once that finds nothing\. If that one gets through/);
  const finding = { at: NOW, host: "mini1", finding: { id: "egress.proxy", label: "The proxy is down" } };
  assert.match(words(await drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ doctor: finding, openedAt: NOW - 25 * HOUR, since: NOW - 26 * HOUR, nextTryAt: NOW + HOUR })] }) })), /It tries one job by itself at/);
});

test("the chat says when the faults could not be read, and names one it read", async () => {
  const ask = (snapshot) => parkedForChat({}, { pages: { loadPageData }, now: () => NOW, pageDeps: { now: () => NOW, env: {}, fleet: { snapshot: async () => snapshot, workTitles: async () => ({ titles: {} }) } } }, { role: "viewer" });
  const [read, unread] = [await ask(faultSnapshot()), await ask(faultSnapshot({ unreadable: true }))];
  assert.deepEqual([read.faults.map((fault) => [fault.id, fault.waits]), read.faultsUnread, unread.faults, unread.faultsUnread], [[[FAULT_ID, 8]], undefined, [], true]);
});

test("which jobs wait could not be read is said, beside the stopped ones that are known", async () => {
  const snapshot = faultSnapshot({}); snapshot.waiting = { unreachable: true };
  assert.match(words(await drawFault({ snapshot })), /Which jobs wait could not be read, so only the stopped ones are here\./);
});

test("a viewer's data holds no row of the audit log, and a list of waiting jobs names no machine to a viewer", async () => {
  const asked = [];
  const load = (role) => loadPageData("fault", { id: FAULT_ID }, { now: () => NOW, fleet: { snapshot: async () => faultSnapshot(), workTitles: async () => ({ titles: {} }) }, audit: async () => (asked.push(role), { rows: AUDIT, positions: [] }) }, { role });
  assert.equal((await load("viewer")).faultChanges, undefined);
  assert.deepEqual(asked, []);
  assert.equal((await load("operator")).faultChanges.rows.length, 1);
  assert.doesNotMatch(words(await drawFault({ page: "jobs", q: {}, role: "viewer" })), /fault on mini1/);
  assert.match(words(await FAULT_DRAW["jobs-fault.operator"]()), /fault on mini1/);
});

test("every kind of write the console makes has a word on whether a job depends on what it changes, and one without is shown", () => {
  const known = [...FAULT_CHANGE_KINDS.yes, ...FAULT_CHANGE_KINDS.no];
  assert.deepEqual([...new Set(ACTIONS.map((action) => action.kind))].filter((kind) => !known.includes(kind)), []);
  assert.equal(new Set(known).size, known.length, "one word each");
  for (const kind of ["setting-set", "setup-provider-key-replace", "project-bundle-set", "sandbox-host-set", "valkey-listen"]) assert.ok(FAULT_CHANGE_KINDS.yes.includes(kind), kind);
  for (const kind of ["host-log-read", "host-image-list", "host-auth-usage", "model-pool-check"]) assert.ok(FAULT_CHANGE_KINDS.no.includes(kind), kind);
});

test("what changed just before: the writes that landed between the last good run and the first that stopped, of what a job depends on; a log that cannot be read is said", async () => {
  const fault = only({});
  const read = (rows) => async () => ({ rows, positions: [] });
  assert.deepEqual((await faultChangesOf({ read: read(AUDIT), fault })).rows.map((row) => [row.what, row.who]), [["Egress allow mini1", "ops"]]);
  const at = new Date(fault.since - MIN).toISOString();
  const row = (over) => ({ at, action: "write-applied", kind: "egress-allow", target: "mini1", actor: { name: "ops" }, ...over });
  assert.deepEqual((await faultChangesOf({ read: read([row({ action: "write" }), row({ kind: "parked-answer" }), row({ kind: "host-doctor" }), row({ kind: 7 })]), fault })).rows, []);
  const many = await faultChangesOf({ read: read(Array.from({ length: FAULT_CHANGES_SHOWN + 1 }, () => row({}))), fault });
  assert.deepEqual([many.rows.length, many.more], [FAULT_CHANGES_SHOWN, true]);
  assert.deepEqual(await faultChangesOf({ read: async () => { throw new Error("x"); }, fault }), { unread: true });
  // A log of more pages than are read says that there may be more, and never asks without end.
  let asked = 0;
  const long = await faultChangesOf({ read: async ({ limit }) => (asked++, { rows: Array.from({ length: limit }, () => row({ kind: "parked-answer" })), positions: [asked] }), fault });
  assert.deepEqual([asked, long.more], [4, true]);
  assert.match(words(await FAULT_DRAW["fault-quiet.operator"]()), /Nothing changed through pi-dispatch before it\./);
  assert.match(words(await FAULT_DRAW["fault-audit-unread.operator"]()), /What changed before it could not be read/);
});

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fault-page.test REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
test("the console's own reader over a real Valkey: none is no row, one is read, tried now and let go once, and a value it cannot read is unread", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 }, async (t) => {
  const at = Object.assign(new URL(url), { pathname: "/1" }).href;
  const redis = makeRedisClient(at, {});
  const reader = createFleetReader({ valkeyUrl: at, logsDir: tempDir("pd-1580-") });
  t.after(async () => { await redis.del(FAULTS_KEY, subscriptionStatusKey("mini1")); redis.disconnect(); await reader.dispose(); });
  await redis.del(FAULTS_KEY);
  assert.deepEqual((await reader.snapshot()).faults, { rows: [], settings: { runs: 3, first: 30, every: 60 } });
  // With no fault open the settings are still this deployment's, never the defaults.
  const off = createFleetReader({ valkeyUrl: at, logsDir: tempDir("pd-1580-") }, { dollarEnvFn: () => ({ PI_FAULT_RUNS: "0" }) });
  t.after(() => off.dispose());
  assert.equal((await off.snapshot()).faults.settings.runs, 0);
  assert.deepEqual(await reader.faults.read(FAULT_ID), { fault: null });
  const store = makeFaultStore({ redis, settings: () => ({ runs: 3, firstMs: HOUR, everyMs: HOUR }), newId: () => randomBytes(8).toString("hex") });
  const now = Date.now();
  for (const n of [1, 2, 3]) await store.ended({ at: now - MIN * (4 - n), startedAt: now, run: `gh-${n}-1`, job: `gh-${n}`, queue: "pi-jobs", task: `github:acme/web#${n}`, fault: { cause: "network", group: "network" }, reason: "egress-unavailable", good: false, facts: { machine: "mini1" }, began: false, cost: 0, goes: true, born: now, attempts: 1, said: null });
  const [row] = (await reader.snapshot()).faults.rows;
  assert.deepEqual([row.cause, row.parts.host, row.runs.length], ["network", "mini1", 3]);
  assert.deepEqual(await reader.faults.tryNow(row.id), { ok: true });
  assert.ok((await store.read()).faults[0].nextTryAt <= Date.now());
  assert.equal(await store.take(row.id, { run: "gh-1-2", untilMs: MIN }), true);
  assert.deepEqual(await reader.faults.tryNow(row.id), { gone: true }, "one job is trying it");
  assert.deepEqual(await reader.faults.letGo(row.id, "ops"), { ok: true });
  assert.deepEqual((await store.read()).faults[0].closedBy, { why: "person", by: "ops" });
  assert.deepEqual(await reader.faults.letGo(row.id, "ops"), { gone: true });

  // Issue #1605: the machine of a login is asked how many it has of that provider.
  const status = subscriptionStatusKey("mini1");
  await redis.del(FAULTS_KEY);
  for (const n of [1, 2, 3]) await store.ended({ at: now - MIN * (4 - n), startedAt: now, run: `gh-${n}-1`, job: `gh-${n}`, queue: "pi-jobs", task: `github:acme/web#${n}`, fault: { cause: "provider", group: "provider" }, reason: "auth-reauth-required", good: false, facts: { machine: "mini1", provider: "openai", providerHere: "mini1|openai", payer: "mini1|openai|team" } });
  const loginOfFault = async () => (await reader.snapshot()).faults.rows[0].parts.login;
  const logins = (...ids) => redis.set(status, JSON.stringify({ state: "ready", partial: false, connections: ids.map((id) => ({ id, provider: "openai", ownerHost: "mini1", active: id === ids[0], state: "connected", credit: null })) }));
  await logins("team");
  assert.equal(await loginOfFault(), undefined);
  await logins("team", "own");
  assert.deepEqual(await loginOfFault(), { id: "team", credit: false });
  await redis.hset(FAULTS_KEY, { n: "9", body: "{" });
  assert.equal((await reader.faults.read(row.id)).unread, true);
  assert.notEqual((await reader.snapshot()).faults.unreadable, undefined);
});

test("a fault that nothing waits for counts nothing: no 0 tasks, and the job that comes next is the one that tries", async () => {
  const none = faultOf({ runs: [], tries: [] });
  const page = words(await drawFault({ snapshot: faultSnapshot({ faults: [none], waiting: [] }) }));
  assert.doesNotMatch(page, /\b0 tasks|\ball 0|The first in line/i);
  assert.match(page, /no task waits\. That costs nothing/);
  assert.match(page, /Nothing waits now, so the next job that comes tries it\. When it gets through, this closes\./);
  assert.match(page, /Nothing waits for it, so no job tries it\./);
  assert.match(page, /When a job gets through One job tries It gets through the fault is over Jobs start again none waits now This closes/);
  // Not read is not none: nothing says that no task waits.
  const base = faultSnapshot({ faults: [none], waiting: [] }), unread = words(await drawFault({ snapshot: { ...base, waiting: { unreachable: true } } }));
  assert.match(unread, /how many tasks wait is not known\. That costs nothing/);
  assert.match(unread, /The first in line goes first\. When it gets through, every task that waits goes on and this closes\./);
  assert.match(unread, /Which jobs wait could not be read/);
  assert.doesNotMatch(unread, /no task waits|nothing waits|none waits|\b0 tasks/i);
  // Neither is a read that has one queue's list, or some of the queues, missing: on the fault's page and on Needs you.
  for (const mark of [{ truncated: true, listsUnread: [{ queue: "pi-jobs", error: "WRONGTYPE" }] }, { queuesShort: true }, { truncated: true, queuesCut: 2 }]) {
    const part = { ...base, waiting: { rows: [], ...mark } };
    const missing = words(await drawFault({ snapshot: part }));
    assert.match(missing, /how many tasks wait is not known/, JSON.stringify(mark));
    assert.match(missing, /What waits Not every job that waits could be read, so some may be missing here\./, JSON.stringify(mark));
    assert.doesNotMatch(missing, /no task waits|\b0 tasks/i, JSON.stringify(mark));
    // With tasks known, its card counts them as the request does.
    const five = faultSnapshot();
    assert.match(words(await drawFault({ snapshot: { ...five, waiting: { ...five.waiting, ...mark } } })), /What waits at least \d+ tasks, in this order Not every job/, JSON.stringify(mark));
    assert.doesNotMatch(words(await drawFault({ page: "parked", q: {}, snapshot: part })), /no task waits/i, JSON.stringify(mark));
  }
  const some = faultSnapshot(), known = words(await drawFault({ snapshot: { ...some, waiting: { unreachable: true } } }));
  assert.match(known, /at least 5 tasks wait\. That costs nothing/, "the ones it stopped are known");
  const row = words(await drawFault({ page: "parked", q: {}, snapshot: faultSnapshot({ faults: [none], waiting: [] }) }));
  assert.match(row, /Jobs stop on mini1: no task waits for one fault/);
  assert.doesNotMatch(row, /\b0 tasks/);
});

test("a look by the doctor and a job that had to wait are no tries, and are said as what they are", async () => {
  const one = (said, i) => ({ run: said === "doctor" ? null : `gh-${i}`, at: NOW - (90 - i * 10) * MIN, endedAt: NOW - (89 - i * 10) * MIN, said });
  const story = async (...said) => { const page = words(await drawFault({ snapshot: faultSnapshot({ faults: [faultOf({ tries: said.map(one) })] }) })); return page.slice(page.indexOf("What happened"), page.indexOf("Your answer")); };
  const looks = await story("fault", "doctor", "doctor", "doctor", "doctor");
  assert.match(looks, /The doctor looked 3 more times It found something, so no job was paid for\./);
  assert.doesNotMatch(looks, /more tries|Try 5/);
  const mixed = await story("fault", "fault", "doctor", "waited", "fault");
  assert.match(mixed, /1 more try Never more than one job at a time\. The doctor looked 1 time too and found something\. 1 job had to wait for something else\./);
  assert.match(mixed, /Try 3 ended the same/);
  assert.match(await story("fault", "unclear", "fault", "fault"), /2 more tries They ended in different ways\./);
  assert.match(await story("fault", "waited", "waited", "fault"), /2 more jobs had to wait Nothing was tried\./);
});

test("a fault that is over still names the tasks it stopped, each the way to its page, and nothing promises a message", async () => {
  const over = await FAULT_DRAW["fault-over.operator"]();
  assert.match(words(over), /What goes on 5 tasks, in this order Export the invoices as CSV .* goes on/);
  assert.match(over, /href="\/tasks\/github%3Aacme%2Fweb%23544"/);
  assert.doesNotMatch(words(over), /goes first|When a job gets through/);
  assert.doesNotMatch(words(await FAULT_DRAW["fault-let-go.viewer"]()), /Export the invoices/);
  for (const key of ["fault-night.operator", "fault-over.operator"]) assert.doesNotMatch(await FAULT_DRAW[key](), /one message/, key);
});

test("the rest of the tasks that wait stays open as the page is drawn anew, though fewer wait by then", async () => {
  const drawn = await FAULT_DRAW["fault-night.operator"]();
  const w = runConsoleScript(CONSOLE_SCRIPT, drawn, { url: `/tasks/fault?id=${FAULT_ID}` });
  const rest = () => w.document.getElementById("p-wflc-waits").querySelector("details.cl-d");
  assert.match(rest().textContent, /^4 more/);
  rest().setAttribute("open", "");
  rest().querySelector("summary").focus();
  const markup = w.document.getElementById("p-wflc-waits").innerHTML.replace("4 more", "3 more").replace(' open=""', "");
  w.streams[0].emit("panel", JSON.stringify({ id: "p-wflc-waits", html: markup }));
  assert.match(rest().textContent, /^3 more/);
  assert.equal(rest().hasAttribute("open"), true);
  assert.ok(w.document.activeElement === rest().querySelector("summary"), "and who stood on it still does");
});

test("the picture holds a run to all of what the fault's share, and calls it a try only from the moment of the try on", () => {
  const counts = (lane) => ["good", "stopped", "try"].map((end) => lane.runs.filter((run) => run.end === end).length);
  const drawn = (over, ends = ENDS) => faultRows({ faults: [faultOf(over)], ends })[0].night;
  const elsewhere = { ...ENDS[1], run: "gh-1", job: "gh-1", facts: { ...ENDS[1].facts, venue: "mini1|openshell" } };
  assert.deepEqual(drawn({}, [...ENDS, elsewhere]).map((lane) => counts(lane)), drawn({}).map((lane) => counts(lane)), "one of another venue shares less than the fault does");
  const [first] = faultOf().tries, before = { ...ENDS.find((end) => end.run === first.run && end.at >= first.at), at: first.at - MIN };
  assert.deepEqual(counts(drawn({}, [before])[0]), [0, 1, 0], "the run that it stopped before that job tried again");
});
