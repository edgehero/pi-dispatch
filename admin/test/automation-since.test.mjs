/** Issue #1724, After a change: an automation's runs before beside its runs since, and what its page says of them. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { computeOutcomes } from "@edgehero/pi-dispatch/outcomes";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { triggerEntryDigest } from "../src/trigger-edit-core.mjs";
import { BEFORE_MS, changedAutomation, comparedBy } from "../src/automation-changed.mjs";
import { drawAutomation } from "./helpers/automation-page-goldens.mjs";
import { automationChangedPanel, changedWords } from "../src/console/panels/automation-since.mjs";

const HOUR = 3_600_000, DAY = 24 * HOUR;
const AT = Date.parse("2026-12-07T09:00:00Z"), NOW = AT + 5 * DAY;
const change = { at: AT, by: "sam", was: { maxTurns: 60 }, now: { maxTurns: 40 } };
const run = (n, end, over = {}) => ({ runId: `r${n}`, endedAt: AT + end, pull: `github:acme/web#${n}`, billedMicros: 1_000_000, ...over });
const pull = (n, over = {}) => ({ key: `github:acme/web#${n}`, delivery: "merged", firstPass: true, ...over });

test("a run is on the side it started on, and a pull request counts once, where its first run was", () => {
  const report = { totals: { partial: false }, rows: [
    run(1, -3 * HOUR), run(2, -2 * HOUR, { billedMicros: 3_000_000 }), run(3, HOUR), run(4, 2 * HOUR, { billedMicros: 500_000 }), run(5, 3 * HOUR, { pull: "github:acme/web#1", billedMicros: null }), run(6, 4 * HOUR, { pull: null, billedMicros: 0 }),
    run(7, -BEFORE_MS - HOUR), run(8, -HOUR, { pull: "github:acme/web#7" }),
  ], pulls: [pull(1, { firstPass: false }), pull(2), pull(3), pull(4, { delivery: "open", firstPass: null }), pull(7)] };
  const started = new Map([["r3", AT - 60_000], ["r4", AT + HOUR]]);
  const got = comparedBy(change, report, started);
  assert.deepEqual(got.before, { runs: 4, unfollowed: 0, paidMicros: 1_500_000, unpriced: 0, merged: 3, open: 0, firstPass: 2, firstPassUnknown: 0 }, "the run that began before and ended after had the settings of before; a request older than 30 days is on neither side");
  assert.deepEqual(got.since, { runs: 3, unfollowed: 0, paidMicros: 250_000, unpriced: 1, merged: 0, open: 1, firstPass: 0, firstPassUnknown: 0 }, "a later run on a request of before makes no second merge");
  assert.deepEqual([got.enough, got.short], [false, false]);
  for (const none of [null, { state: "unavailable" }, { rows: [] }]) assert.equal(comparedBy(change, none), null);
  const ten = { totals: { partial: true }, pulls: [], rows: Array.from({ length: 10 }, (_, i) => run(i, HOUR + i, { pull: null })) };
  assert.deepEqual([comparedBy(change, ten).enough, comparedBy(change, ten).short], [true, true]);
});

test("the report Outcomes makes is what it reads", () => {
  const report = computeOutcomes({ outcomes: [], records: [], events: [], nowMs: NOW, windowDays: 90, coverage: { fromMs: NOW - 90 * DAY } });
  assert.deepEqual(comparedBy(change, report).since, { runs: 0, unfollowed: 0, paidMicros: null, unpriced: 0, merged: 0, open: 0, firstPass: 0, firstPassUnknown: 0 });
});

test("what was changed is one number with both its values, or what kind of thing it was; a person's instructions are never repeated", () => {
  assert.equal(changedWords(change), "its turns a run from 60 to 40");
  assert.equal(changedWords({ was: { maxCostUsd: "2" }, now: { maxCostUsd: null } }), "its limit in dollars a run from $2.00 to the deployment's");
  assert.equal(changedWords({ was: { maxTurns: 60, instructions: "secret words" }, now: { maxTurns: 40, instructions: null } }), "its limits and its instructions");
  assert.equal(changedWords({ was: { modelSelection: { pool: "a" } }, now: { modelSelection: { pool: "b" } } }), "its models");
  assert.equal(changedWords({ was: { instructions: "secret words" }, now: { instructions: "x" } }), "its instructions");
});

const side = (over = {}) => ({ runs: 12, unfollowed: 0, paidMicros: 2_050_000, unpriced: 0, merged: 9, open: 0, firstPass: 8, firstPassUnknown: 0, ...over });
const changed = (over = {}) => ({ change, index: 3, pageDigest: "a".repeat(64), compared: { before: side(), since: side({ runs: 5, paidMicros: 1_310_000, merged: 4, firstPass: 3 }), enough: false, short: false }, ...over });
const view = (role = "operator", over = {}) => ({ role, now: NOW, data: {}, csrf: "x", readOnly: false, ...over });
const drawn = (v, c) => { const out = automationChangedPanel(v, c); return out === null ? "" : String(out); };
const text = (html) => html.replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/\s+/g, " ").replace(/ ([.,])/g, "$1").trim();

test("both sides stand beside each other with their number of runs, the change in a sentence and Put it back, and no word of better or worse", () => {
  const html = drawn(view(), changed()), said = text(html);
  assert.match(said, /\$1\.31 a run, was \$2\.05/);
  assert.match(said, /12 runs before 5 runs since Paid a run \$2\.05 \$1\.31 Merged 9 of 12 4 of 5 First time right 8 of 12 3 of 5/);
  assert.match(said, /On 7 Dec sam changed its turns a run from 60 to 40\. This stays until 10 runs are in, and is a mark in Last 30 days after that\. Under 10 runs it draws no conclusion\./);
  assert.match(html, /data-action="trigger-put-back"/);
  assert.ok(html.includes("{&quot;maxTurns&quot;:60}"), html);
  assert.doesNotMatch(said, /better|worse|helped/);
  assert.equal(drawn(view(), changed({ compared: { ...changed().compared, enough: true } })), "", "from 10 runs on it is a mark elsewhere");
  assert.equal(drawn(view(), null), "");
});

test("a viewer gets the numbers without a name or a button, an agent no price, and what is not known is said", () => {
  const viewer = drawn(view("viewer"), changed());
  assert.match(text(viewer), /On 7 Dec a person changed/);
  assert.doesNotMatch(viewer, /data-action|sam/);
  const agent = text(drawn(view("agent"), changed()));
  assert.match(agent, /5 runs since .*Merged 9 of 12 4 of 5/);
  assert.doesNotMatch(agent, /\$|Paid|sam|from 60/);
  const holes = text(drawn(view(), changed({ compared: { before: side({ unpriced: 2, firstPassUnknown: 1 }), since: side({ runs: 5, paidMicros: null, unpriced: 5, open: 1 }), enough: false, short: true } })));
  assert.match(holes, /5 runs since/);
  assert.match(holes, /\$2\.05 not known Merged ≥9 of 12/);
  assert.match(holes, /1 pull request since is still open\. What 7 runs cost is not known, so they are in no price\. Whether 1 of the merged was right the first time is not known\./);
  assert.match(text(drawn(view(), changed({ compared: { before: side(), since: side({ runs: 0, paidMicros: null, merged: 0, firstPass: 0 }), enough: false, short: false } }))), /No run since .*0 runs since Paid a run \$2\.05 none/);
  assert.match(text(drawn(view(), changed({ compared: null }))), /What its runs came to could not be read\./);
});

test("a page tells of the row it draws alone, as the file has it now, and of nothing where that is not what the change made", async () => {
  const entry = { on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", maxTurns: 40 } }, other = { on: { type: "label", any: ["docs"] }, run: { kind: "github", flow: "docs" } };
  const store = { read: async () => ({ changes: new Map([[automationMark(entry), change]]) }) };
  const ask = (triggers, more = {}) => changedAutomation({ store, triggersPath: "/t.json", fs: { readFileSync: () => (typeof triggers === "string" ? triggers : JSON.stringify({ triggers })) }, index: 1, detail: { history: [] }, report: async () => ({ rows: [run(1, HOUR)], pulls: [pull(1)], totals: { partial: false } }), ...more });
  const { changed: got } = await ask([other, entry]);
  assert.deepEqual([got.index, got.pageDigest, got.compared.since.merged, got.compared.pulls], [1, triggerEntryDigest(entry), 1, undefined]);
  assert.equal((await ask([entry, other])).changed, null, "another row");
  assert.equal((await ask([entry, entry])).changed, null, "two that cannot be told apart");
  assert.equal((await ask([other, { ...entry, run: { ...entry.run, maxTurns: 45 } }])).changed, null, "changed again by hand");
  for (const [why, triggers, more] of [["an unreadable file", "{", {}], ["no such row", [entry], {}], ["Valkey down", [other, entry], { store: { read: async () => ({ unread: true }) } }]]) assert.deepEqual(await ask(triggers, more), { made: null, changed: null }, why);
  assert.equal((await ask([other, entry], { report: async () => { throw new Error("down"); } })).changed.compared, null, "unread is not none");
  // One that opens no pull request is counted off its own runs, and says nothing of merging.
  const at = (h) => new Date(AT + h * HOUR).toISOString();
  const history = [["a", 1, 2], ["b", -3, -2]].map(([jobId, from, to]) => ({ jobId, startedAt: at(from), endedAt: at(to), costUsd: 0.5, exitCode: 0 }));
  const { changed: own } = await ask([other, entry], { report: null, detail: { history, historyIncomplete: false } });
  assert.deepEqual([own.compared.before.runs, own.compared.since.runs, own.compared.pulls], [1, 1, false]);
  assert.doesNotMatch(text(drawn(view(), own)), /Merged|First time/);
});

test("runs that no machine followed are runs all the same: their number and their price stand there, and what they delivered is not known", async () => {
  const entry = { on: { type: "label", any: ["fix"] }, run: { kind: "github", flow: "fix", maxTurns: 40 } };
  const at = (h) => new Date(AT + h * HOUR).toISOString();
  const ran = [["r1", -3, -2], ["r2", 1, 2], ["r3", 3, 4]].map(([jobId, from, to]) => ({ jobId, startedAt: at(from), endedAt: at(to), costUsd: 0.5, exitCode: 0 }));
  // What was refused before its container started is no run: it cost nothing, and ends no comparison.
  const history = [...ran, ...Array.from({ length: 9 }, (_, i) => ({ jobId: `cap${i}`, startedAt: at(5), endedAt: at(5), outcome: "policy", reason: "daily-cap", exitCode: null }))];
  const ask = async (rows, pulls) => (await changedAutomation({ store: { read: async () => ({ changes: new Map([[automationMark(entry), change]]) }) }, triggersPath: "/t.json", fs: { readFileSync: () => JSON.stringify({ triggers: [entry] }) }, index: 0, detail: { history }, report: async () => ({ rows, pulls, totals: { partial: false } }) })).changed;
  const none = await ask([], []);
  assert.deepEqual([none.compared.before.runs, none.compared.since.runs, none.compared.since.unfollowed], [1, 2, 2]);
  const said = text(drawn(view(), none));
  assert.match(said, /1 run before 2 runs since .*Merged not known not known First time right not known not known/);
  assert.match(said, /No machine followed what 3 runs delivered\./);
  assert.doesNotMatch(said, /No run since/);
  const some = text(drawn(view(), await ask([run(1, -2 * HOUR), run(2, 2 * HOUR)], [pull(1), pull(2)])));
  assert.match(some, /Merged 1 of 1 \u22651 of 2/);
  assert.match(some, /No machine followed what 1 run delivered\./);
});

test("an agent's page reads nothing of who changed an automation, or when", async () => {
  const asked = [], beside = { automationChanged: { read: async () => { asked.push(1); return { made: new Map(), changes: new Map() }; } } };
  await drawAutomation({ role: "agent", beside });
  assert.deepEqual(asked, []);
  await drawAutomation({ role: "viewer", beside });
  assert.equal(asked.length > 0, true);
});
