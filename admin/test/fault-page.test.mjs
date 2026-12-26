/** Issue #1580, the WorkFault card: what the page, Home, Needs you, an agent and the chat say of one fault behind several stopped runs. */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { FAULTS_KEY, makeFaultStore } from "@edgehero/pi-dispatch/fault-store";
import { agentReadProjection } from "../src/agent-read.mjs";
import { FAULT_CHANGES_SHOWN, faultChangesOf } from "../src/console/fault-changes.mjs";
import { FAULT_OVER_SHOWN_MS, agentFaults, faultId, faultNoun, faultRows, faultSettingsOf, faultWaits } from "../src/faults-view.mjs";
import { createFleetReader } from "../src/read-model.mjs";
import { AUDIT, ENDS, FAULT_DRAW, FAULT_ID, WAITS, drawFault, faultOf, faultSnapshot } from "./helpers/fault-goldens.mjs";
import { NOW } from "./helpers/overview-snapshot.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const MIN = 60_000, HOUR = 60 * MIN;
const words = (html) => main(html).replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ");
const actions = (html) => [...String(html).matchAll(/data-action="([a-z-]+)"/g)].map((m) => m[1]);
const main = (html) => String(html).slice(String(html).indexOf("<main"));
const only = (over) => faultRows({ faults: [faultOf(over)], ends: ENDS })[0];

test("the rows: open ones first, the oldest first; what a run cost and tried is counted by its own fault, and a run elsewhere that got through is one that used none of what is shared", () => {
  const rows = faultRows({ faults: [faultOf({ id: "a".repeat(16), closedAt: NOW - 2, closedBy: { why: "run" } }), faultOf({ id: "b".repeat(16), openedAt: NOW - 5 }), faultOf(), faultOf({ id: "c".repeat(16), closedAt: NOW - 1, closedBy: { why: "run" } })], ends: ENDS });
  assert.deepEqual(rows.map((row) => row.id[0]), ["0", "b", "c", "a"]);
  const [one] = rows;
  assert.deepEqual([one.costMicros, one.attempts, one.elsewhere, one.parts.host], [310_000, 8, 4, "mini1"]);
  assert.equal(rows[1].costMicros, 0, "another fault's runs are not its own");
  const both = only({ shared: { machine: "mini1", forge: "github" } });
  assert.equal(both.elsewhere, 0, "a run that used one of the two says nothing about it");
  const here = only({ cause: "forge", group: "forge", shared: { forgeHere: "mini1|github", providerHere: "mini1|openrouter", bundle: "mini1|vault" } });
  assert.deepEqual([here.parts.host, here.parts.forge, here.parts.provider, here.parts.secrets], ["mini1", "github", "openrouter", "vault"], "one of a machine names both");
});

test("what waits is counted once a job: a stopped one tried again is one task, one that never started another, and one that is over or does not go again by itself none", () => {
  const fault = only({});
  const { stopped, held, count } = faultWaits(fault, WAITS);
  assert.deepEqual([stopped.length, held.length, count], [5, 3, 8]);
  assert.deepEqual(faultWaits(only({ runs: faultOf().runs.map((run, i) => (i === 0 ? { ...run, gone: true } : i === 1 ? { ...run, goes: false } : run)) }), null).count, 5, "a later attempt of the same job still stands for it");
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
  assert.match(words(page), /8 tasks wait, and nothing more is spent/);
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
});

test("Home and Needs you hold one item for one fault, blocking, whatever number of tasks it stops; faults that were not read are said, never left out", async () => {
  const two = words(await FAULT_DRAW["parked-faults.operator"]());
  assert.match(two, /2 requests/);
  assert.match(two, /mini1 8 tasks wait for one fault .*openrouter 3 tasks wait for one fault/);
  assert.match(words(await FAULT_DRAW["overview-fault.operator"]()), /1 problem: Jobs stop on mini1: 8 tasks wait for one fault/);
  const unread = words(await drawFault({ page: "overview", q: {}, snapshot: faultSnapshot({ unreadable: true, waiting: [] }) }));
  assert.match(unread, /faults that hold jobs/);
  assert.doesNotMatch(unread, /No problems\./);
  assert.match(words(await FAULT_DRAW["fault-unread.viewer"]()), /The faults could not be read/);
});

test("an agent's copy is rebuilt: ids, closed words, numbers and a machine's name, and nothing of what was said, found, or named by a person", () => {
  const odd = only({ said: { text: "SECRET-SAID", at: NOW }, doctor: { at: NOW, host: "mini1", finding: { id: "egress.x", label: "SECRET-FOUND" } }, shared: { machine: "mini1", provider: "SECRET-PROVIDER", payer: "secret|SECRET-HASH", image: "mini1|SECRET-IMAGE" }, closedAt: NOW, closedBy: { why: "person", by: "SECRET-WHO" } });
  const copy = agentFaults({ rows: [odd, { ...odd, cause: "no such cause" }, null, { id: "x" }], settings: { runs: 3, first: 30, every: 60 }, more: "SECRET-MORE" });
  assert.deepEqual([copy.rows.length, copy.rows[0].parts.host, copy.rows[0].closedBy, copy.rows[0].runs.length, copy.rows[0].runs[0].goes], [1, "mini1", { why: "person" }, 8, true]);
  assert.ok(!JSON.stringify(copy).includes("SECRET"), JSON.stringify(copy));
  assert.ok(!JSON.stringify(agentReadProjection({ faults: { rows: [odd] } })).includes("SECRET"));
  assert.equal(agentFaults("x"), undefined);
  assert.equal(faultNoun(odd, { viewer: true }), "A fault on a machine");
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
test("the console's own reader over a real Valkey: none is no field, one is read, tried now and let go once, and a value it cannot read is unread", { skip: url ? false : "needs VALKEY_TEST_URL", timeout: 60_000 }, async (t) => {
  const at = Object.assign(new URL(url), { pathname: "/1" }).href;
  const redis = makeRedisClient(at, {});
  const reader = createFleetReader({ valkeyUrl: at, logsDir: tempDir("pd-1580-") });
  t.after(async () => { await redis.del(FAULTS_KEY); redis.disconnect(); await reader.dispose(); });
  await redis.del(FAULTS_KEY);
  assert.equal((await reader.snapshot()).faults, undefined);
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
  await redis.hset(FAULTS_KEY, { n: "9", body: "{" });
  assert.equal((await reader.faults.read(row.id)).unread, true);
  assert.notEqual((await reader.snapshot()).faults.unreadable, undefined);
});
