/**
 * An automation's History tab (issue #1359 row 4, the WorkAutomationHistoryCalm card since #1710): each state its card draws, through the
 * console's own load and render over the Tasks board's December story (`automation-page-goldens.mjs`), and what its jobs get on
 * each machine as `trigger-machines-view.mjs` says it.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { HISTORY_DRAW, drawHistory, historyHostLoads } from "./helpers/automation-page-goldens.mjs";
import { MACHINES_WORDS, triggerMachinesOf } from "../src/trigger-machines-view.mjs";
import { HISTORY_WORDS } from "../src/console/panels/automation-history.mjs";
import { HISTORY_PAGE_WORDS } from "../src/console/panels/history-calm.mjs";

/** A panel's markup in a drawn page, by its id, and its words. */
const panelOf = (page, id) => { const at = page.indexOf(`<section id="${id}" data-panel>`); return at < 0 ? "" : page.slice(at, page.indexOf("</section>", at)); };
const wordsOf = (markup) => markup.replace(/<svg[^]*?<\/svg>/g, "").replace(/<[^>]+>/g, " ").replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

/** The words of a line that opens in place, by its id. */
const openedOf = (page, id) => { const at = page.indexOf(` id="${id}"`); return at < 0 ? "" : page.slice(at, page.indexOf("</details>", at)); };

test("its day is the sum of the runs it lists: completed, still asking, failed, and what they paid", async () => {
  const page = await HISTORY_DRAW["automation-history.operator"]();
  const runs = panelOf(page, "p-wahc-runs");
  const rows = [...runs.matchAll(/<li><a href="\/run/g)].length;
  const paid = [...wordsOf(runs).matchAll(/\$(\d+\.\d\d)/g)].reduce((sum, m) => sum + Math.round(Number(m[1]) * 100), 0);
  const day = panelOf(page, "p-wahc-day");
  assert.match(wordsOf(day), new RegExp(`^${HISTORY_PAGE_WORDS.day} \\$${(paid / 100).toFixed(2)} paid 3 completed 1 asks you 1 failed$`), wordsOf(day));
  assert.ok(day.includes(`aria-label="What became of ${rows} runs"`), "the bar says how many it is of");
  // Each part is as wide as its share, and opens its own runs.
  assert.match(day, /class="bc--ok bc-7" href="\/runs\?trigger=1&amp;outcome=completed"/);
  assert.match(day, /class="bc--bad bc-2" href="\/runs\?trigger=1&amp;outcome=failed"/);
  assert.match(wordsOf(runs), /^Its runs All 5 /);
});

test("what it has at work now is on top and in the day, by the row and the type that queued it; one of another automation is not", async () => {
  const active = (over) => ({ jobId: "gh-520a", queue: "pi-jobs", host: "mini1", kind: "github", target: "acme/web#520", triggerIndex: 1, triggerType: "label", startedAt: null, progress: { turn: 18, steps: 31, failed: 0, running: null, phase: { index: 2, count: 5 } }, ...over });
  const page = (rows, more = {}) => drawHistory({ state: { change: (s) => { s.active = rows.map((row) => ({ ...row, startedAt: s.readAt - 14 * 60_000 })); Object.assign(s, more); } } });
  const mine = await page([active(), active({ jobId: "gh-other", triggerIndex: 3 }), active({ jobId: "gh-moved", triggerType: "comment" }), active({ jobId: "gh-hand", triggerIndex: undefined })]);
  assert.match(wordsOf(panelOf(mine, "p-wahc-runs")), /^Its runs All 5 web#520 step 3 of 5 on mini1 14m ! Finish the browser tests/);
  assert.match(wordsOf(panelOf(mine, "p-wahc-day")), / 3 completed 1 works 1 asks you 1 failed$/);
  assert.doesNotMatch(mine, /gh-other|gh-moved|gh-hand/);
  // A queue that was not read whole may hold one more: said, never read as nothing at work.
  assert.match(wordsOf(panelOf(await page([], { activeUnreachable: true }), "p-wahc-runs")), /Which of its runs are at work now is not known\./);
});

test("a run that asked waits only while Needs you still has it: after that it asked before", async () => {
  const { historyDay, historyRuns } = await calm();
  const run = { jobId: "gh-1", kind: "github", target: "acme/web#1", outcome: "completed", reason: "awaiting-input", startedAt: new Date(NOW - 1000).toISOString() };
  const known = { ...viewOf({ type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"] }, { history: [run] }), now: NOW, page: "trigger-history" };
  known.data.snapshot = { ...known.data.snapshot, work: null, active: [] };
  known.data.parkedCount = { ready: true, runs: {}, projects: {} };
  assert.match(wordsOf(String(historyDay(known))), /1 asked before$/);
  assert.match(wordsOf(String(historyRuns(known))), /web#1 asked, and waits no more/);
  known.data.parkedCount = { ready: true, runs: { "gh-1": "decide" }, projects: {} };
  assert.match(wordsOf(String(historyDay(known))), /1 asks you$/);
  known.data.parkedCount = null;
  assert.match(wordsOf(String(historyDay(known))), /1 asks you$/, "requests that were not read are never read as answered");
});

test("a viewer reads its runs, their outcomes and costs and what its jobs get, with no reason, no title and no button", async () => {
  const op = await HISTORY_DRAW["automation-history.operator"]();
  const viewer = await HISTORY_DRAW["automation-history.viewer"]();
  assert.match(wordsOf(panelOf(op, "p-wahc-runs")), /Finish the browser tests asks for more budget .*web#499 failed: Too little happened/);
  const runs = wordsOf(panelOf(viewer, "p-wahc-runs"));
  assert.doesNotMatch(runs, /Finish the browser tests|Empty state when an export is empty|budget|Too little/, "no title and no reason");
  assert.match(runs, /web#415 asks a person for an approval \$4\.71 .*web#499 failed \$0\.12/, "its outcome and its cost");
  assert.match(wordsOf(panelOf(viewer, "p-wahc-gets")), /mini2 pi and the image: pi-job:5\.6\.0/);
  assert.doesNotMatch(viewer, /data-action="(?:automation-delete|cancel-queued|trigger-arm|trigger-fire)"|Change it|Ask each machine again|New task<\/a>\s*<\/div>|Prepare a sandbox/, "no button");
  assert.equal(openedOf(viewer, "wahc-delete"), "");
});

test("an agent token reads ids, outcomes, times and counts, and nothing of what its jobs get", async () => {
  const page = await HISTORY_DRAW["automation-history-agent.viewer"]();
  const runs = wordsOf(panelOf(page, "p-wahc-runs"));
  assert.match(runs, /gh-7b21 awaiting-approval 33m ago/);
  assert.doesNotMatch(runs, /web#415|Finish the browser tests|\$4\.71/);
  assert.match(wordsOf(panelOf(page, "p-wahc-day")), /^The last 24 hours 3 completed 1 asks a person 1 failed$/, "no cost");
  assert.equal(panelOf(page, "p-wahc-gets").replace(/<section[^>]*>/, ""), "", "no machine");
  assert.doesNotMatch(wordsOf(panelOf(page, "p-wahc-line")), /web#433|New checkout tests/, "a job in line by its id");
});

test("a run history that was not read is not known, never none, and the jobs in line come from the queue and stay", async () => {
  const page = await HISTORY_DRAW["automation-history-unread.viewer"]();
  assert.ok(wordsOf(panelOf(page, "p-wahc-day")).includes(HISTORY_WORDS.runsUnread));
  assert.match(wordsOf(panelOf(page, "p-wahc-runs")), /Not known: the run history could not be read just now\./);
  assert.doesNotMatch(wordsOf(page), /It never ran|No run of it started/);
  assert.match(wordsOf(panelOf(page, "p-wahc-line")), /^In line web#433 waits since /);
});

test("a job in line a change already refuses is said first and with its word, and the three words stand behind their line", async () => {
  const page = await HISTORY_DRAW["automation-history-skew.operator"]();
  const line = wordsOf(panelOf(page, "p-wahc-line"));
  assert.match(line, /^In line 3 /);
  assert.match(line, /would be refused now as trigger-skew \(run\.mcp\)/);
  assert.match(line, /would be refused now as wait-skew \(its wait conditions\)/);
  assert.match(line, /would be refused now as model-selection-policy-changed \(its model pool\)/);
  const before = wordsOf(openedOf(page, "wahc-before"));
  assert.match(before, /Before you change it 3 in line would be refused .*trigger-skew .* wait-skew .* model-selection-policy-changed .* 3 jobs are in line: gh-d4f0, gh-e1a2, gh-f3b4\./);
  // With nothing in line it says so, and its line has no warning.
  const none = openedOf(await HISTORY_DRAW["automation-history-never.operator"](), "wahc-before");
  assert.match(wordsOf(none), /Before you change it what a job in line keeps .*Nothing of it waits in line\./);
  assert.doesNotMatch(none, /mk--fix/);
});

test("what waits is cancelled from its own line, by an operator on a console that takes changes, and only a job that never started", async () => {
  const cancels = (page) => [...panelOf(page, "p-wahc-line").matchAll(/data-action="cancel-queued"[^]*?name="jobId" value="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(cancels(await HISTORY_DRAW["automation-history.operator"]()), ["gh-d4f0"]);
  for (const name of ["automation-history.viewer", "automation-history-agent.viewer", "automation-history-read-only.operator"]) assert.deepEqual(cancels(await HISTORY_DRAW[name]()), [], name);
  const started = await drawHistory({ state: { change: (s) => { s.waiting = { ...s.waiting, rows: s.waiting.rows.map((r) => (r.jobId === "gh-d4f0" ? { ...r, attemptsMade: 1 } : r)) }; } } });
  assert.deepEqual(cancels(started), [], "one that started is not cancelled here");
});

test("a schedule: its pattern in its machines' zone, the machine with its folder, its next fires, and Fire now with Run after", async () => {
  const page = await HISTORY_DRAW["automation-history-schedule.operator"]();
  const part = openedOf(page, "wahc-schedule");
  const schedule = wordsOf(part);
  assert.match(schedule, /Schedule and Fire now on time Pattern 0 4 \* \* \* in the machines' time, Europe\/Amsterdam Runs on mini1, which has the folder \.\.\.\/site/);
  assert.match(schedule, /Then 2026-10-10 02:00 UTC 2026-10-11 02:00 UTC Health On time/);
  assert.match(part, /data-action="trigger-fire"[^]*name="after"/);
  assert.match(panelOf(page, "p-wahc-line"), /href="#wahc-schedule"/, "the button in sight opens it");
  assert.doesNotMatch(page, /Start it on an issue/, "a schedule has no Start it on an issue");
  // Served by another machine (issue #1359 row 11): no Fire now of this machine's, and the one that asks mini2's worker in its place.
  const elsewhere = openedOf(await HISTORY_DRAW["automation-history-elsewhere.operator"](), "wahc-schedule");
  assert.doesNotMatch(elsewhere, /data-action="trigger-fire"/);
  assert.match(wordsOf(elsewhere), /With its folder on mini2 It runs on mini2 , so Fire now goes to that machine's worker/);
  assert.match(elsewhere, /data-action="trigger-fire-elsewhere"[^]*name="host" value="mini2"[^]*name="index" value="0" data-type="int"[^]*name="pageDigest"/);
  // Refused: the planner's own sentence, and no form.
  const refused = openedOf(await HISTORY_DRAW["automation-history-fire-refused.operator"](), "wahc-schedule");
  assert.match(wordsOf(refused), /allowance of 6 starts an hour is used/);
  assert.doesNotMatch(refused, /<form/);
});

test("a schedule that is wrong says so on its line, before anybody opens it", async () => {
  const late = await drawHistory({ index: 0, state: { installed: true, change: (s) => { s.schedulers = s.schedulers.map((row) => ({ ...row, overdueMs: 240_000 })); } }, zone: { zone: "UTC", hosts: ["mini1"] } });
  assert.match(openedOf(late, "wahc-schedule"), /^[^]*?mk--fix[^]*?<small>overdue<\/small>/);
  const well = openedOf(await HISTORY_DRAW["automation-history-schedule.operator"](), "wahc-schedule");
  assert.doesNotMatch(well.slice(0, well.indexOf("</summary>")), /mk--fix/);
});

test("a spent one-shot says who fired it and is armed again from there", async () => {
  const page = await HISTORY_DRAW["automation-history-one-shot.operator"]();
  const line = panelOf(page, "p-wahc-line");
  assert.match(wordsOf(line), /Spent: fired by gh-40a1 it matches nothing until a person arms it again Arm again/);
  assert.match(line, /<a href="\/run\?id=gh-40a1">[^]*data-action="trigger-arm"/);
});

test("a machine's line: what would refuse a job first, what differs, what is not known, and only then as this automation says", async () => {
  const lines = async (hostLoads) => [...panelOf(await drawHistory({ hostLoads }), "p-wahc-gets").split("<details class=\"opn\"")[0].matchAll(/<li>[^]*?<\/li>/g)].map((m) => wordsOf(m[0]));
  assert.deepEqual(await lines(historyHostLoads()), ["mini2 pi and the image: pi-job:5.6.0 pi 1.8.0, and 1 more", "mini1 as this automation says"]);
  assert.match((await lines(historyHostLoads({ sentryOnMini2: false })))[0], /^mini2 would refuse its jobs as mcp-server-unknown : sentry is not installed/);
  const loads = historyHostLoads();
  const silent = await lines({ more: 0, hosts: [loads.hosts[0], { name: "mini2", state: "unknown", why: "absent" }] });
  assert.ok(!silent.find((l) => l.startsWith("mini2")).includes(HISTORY_PAGE_WORDS.same), "a machine that said nothing is never fine");
});

test("a read-only console draws every row and no button", async () => {
  const page = await HISTORY_DRAW["automation-history-read-only.operator"]();
  assert.doesNotMatch(page, /data-action="(?:automation-delete|trigger-fire|trigger-arm|cancel-queued)"/);
  assert.match(wordsOf(panelOf(page, "p-wahc-gets")), /mini2 pi and the image/);
  assert.match(wordsOf(panelOf(page, "p-wahc-runs")), /Finish the browser tests/);
});

// ---- what its jobs get, on each machine -------------------------------------------------------------------------------------

const TRIGGER = Object.freeze({ index: 1, type: "label", forge: "github", runKind: "github", flow: "frontend-fix", mcp: ["sentry"], maxCostUsd: "5.00", flowBasis: null });
const HOSTS = Object.freeze([{ name: "mini1", backend: "local", blessed: true }, { name: "mini2", backend: "local", blessed: true }]);
const BUDGETS = Object.freeze([{ name: "mini1", credProviders: ["anthropic"] }, { name: "mini2", credProviders: ["anthropic"] }]);
const machines = (over = {}) => triggerMachinesOf({ trigger: TRIGGER, hosts: HOSTS, budgets: BUDGETS, hostLoads: historyHostLoads(), defaults: { provider: "anthropic", model: "claude-sonnet-5-5" }, ...over });
const rowOf = (m, key) => m.rows.find((r) => r.key === key);

test("a machine without a server the automation names would refuse its jobs, said first, with the worker's word", () => {
  const m = machines({ hostLoads: historyHostLoads({ sentryOnMini2: false }) });
  assert.deepEqual([m.line.kind, m.line.host, m.line.word], ["refuses", "mini2", "mcp-server-unknown"]);
  assert.equal(rowOf(m, "mcp").cells[1].mark, "refuses");
  assert.deepEqual(rowOf(m, "mcp").cells[1].says, ["not installed"]);
  // A machine that does not run its venue is refused the same way, by its own word.
  const venue = machines({ hosts: [HOSTS[0], { name: "mini2", backend: "local", blessed: false }] });
  assert.deepEqual([venue.line.kind, venue.line.word], ["refuses", "backend-unblessed"]);
});

test("a machine that differs is marked, a name one machine alone loads is only there, and the rest read the same", () => {
  const m = machines();
  assert.deepEqual([m.line.kind, m.line.host], ["differs", "mini2"]);
  assert.equal(rowOf(m, "image").cells[1].mark, "differs");
  assert.equal(rowOf(m, "image").cells[1].sub, MACHINES_WORDS.onlyHere);
  assert.equal(rowOf(m, "extensions").cells[0].sub, `git-guard: ${MACHINES_WORDS.onlyHere}`);
  assert.equal(rowOf(m, "mcp").cells[1].sub, MACHINES_WORDS.same);
  // The same everywhere: the line says so, with every machine named.
  const loads = historyHostLoads();
  const alike = { more: 0, hosts: loads.hosts.map((row) => ({ ...row, image: "pi-job:5.7.3", piVersion: "1.9.0", extensions: [] })) };
  assert.deepEqual([machines({ hostLoads: alike }).line.kind, machines({ hostLoads: alike }).line.says.join("")], ["same", `${MACHINES_WORDS.sameOn} mini1 and mini2`]);
});

test("a machine whose doctor run says nothing of these jobs is unknown in every row it would answer, and never the same", async () => {
  const loads = historyHostLoads();
  const silent = { more: 0, hosts: [loads.hosts[0], { name: "mini2", state: "unknown", why: "absent", image: "pi-job:5.7.3" }] };
  const m = machines({ hostLoads: silent });
  for (const key of ["skill", "extensions", "mcp", "tools"]) assert.equal(rowOf(m, key).cells[1].unknown, true, key);
  // What doctor answers is never the same from a machine that said nothing; its venue and image are the registry's, which it beats.
  assert.ok(m.rows.filter((r) => ["skill", "extensions", "mcp", "tools"].includes(r.key)).every((r) => r.cells[1].sub !== MACHINES_WORDS.same), "never the same");
  assert.equal(m.line.kind, "one");
  assert.match(m.line.says.join(""), /mini1 is the only machine that says; not known on mini2/);
  // A flow doctor found nowhere is the line's, before a difference.
  const lacking = { more: 0, hosts: loads.hosts.map((row) => ({ ...row, image: "pi-job:5.7.3", piVersion: "1.9.0", flows: [{ trigger: 1, flow: "frontend-fix", tier: "none", package: null, repo: "absent" }] })) };
  assert.equal(machines({ hostLoads: lacking }).line.kind, "lacks");
  assert.match(wordsOf(panelOf(await drawHistory({ hostLoads: lacking }), "p-wahc-gets")), /would run without its skill/);
});

// ---- the review's points (issue #1359 row 4) -------------------------------------------------------------------------------

test("an agent token's copy of its runs keeps ids, outcomes and times, never a run's target or its title", async () => {
  const { automationHistoryForAgent } = await import("../src/console/panels/automation-history.mjs");
  const kept = automationHistoryForAgent({ history: [{ jobId: "gh-1", outcome: "completed", reason: "ok", target: "acme/web#415", title: "Finish the browser tests", project: "web", startedAt: "2026-10-08T15:00:00.000Z", endedAt: "2026-10-08T15:10:00.000Z" }] });
  assert.deepEqual(kept, [{ jobId: "gh-1", key: "completed", startedAt: "2026-10-08T15:00:00.000Z", endedAt: "2026-10-08T15:10:00.000Z" }]);
  assert.equal(automationHistoryForAgent({ history: [], historyUnread: true }), null, "a history not read is not none");
});

test("the lines Delete holds to copy back are the entry's own: a character a reader cannot see is written as its JSON escape", async () => {
  const { entryLinesText } = await import("../src/console/confirm-view.mjs");
  const { hasControls, scrubControlsPerLine } = await import("../src/panel.mjs");
  // Each one the html builder takes out of a value, a review's list among them: odd spaces, fillers, braille blank, a
  // specials' slot, tag characters, a musical format mark, NEL and DEL, beside the bidi and zero-width ones.
  const points = [0xa0, 0xad, 0x200b, 0x202e, 0x2066, 0xfeff, 0x202f, 0x2000, 0x2005, 0x200a, 0x205f, 0x3164, 0xffa0, 0x2800, 0xfff0, 0xe0001, 0xe0041, 0xe007f, 0x1d173, 0x85, 0x7f, 0x1b, 0x9b];
  const entry = { name: points.map((cp) => `x${String.fromCodePoint(cp)}`).join(""), run: { flow: "fix" } };
  const text = entryLinesText(entry);
  assert.ok(![...text].some((ch) => ch !== "\n" && hasControls(ch)), text);
  assert.equal(scrubControlsPerLine(text), text, "the html builder leaves the text as it is");
  assert.deepEqual(JSON.parse(text), entry, "parsed, they are the entry to the character");
});

test("Fire now from a page is refused over an entry other than the one the page drew", async () => {
  const { planTriggerFire } = await import("../src/trigger-fire.mjs");
  const { triggerEntryDigest } = await import("../src/trigger-edit-core.mjs");
  const entry = { on: { type: "cron", id: "tidy", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "T" } };
  const fs = { readFileSync: () => JSON.stringify({ triggers: [entry] }), existsSync: () => true };
  const stale = await planTriggerFire({ index: 0, triggersPath: "/t.json", fs, loadSchedulesFn: () => [], pageDigest: "0".repeat(64) });
  assert.match(stale.refusal, /changed since its page was drawn/);
  const same = await planTriggerFire({ index: 0, triggersPath: "/t.json", fs, loadSchedulesFn: () => [], pageDigest: triggerEntryDigest(entry) });
  assert.doesNotMatch(String(same.refusal), /changed since its page was drawn/, "the entry it drew goes on to the schedule's own checks");
});

test("the skew read holds each job in line to the entry that queued it: after a delete moved a row, the job its index matches is not the new entry's", async () => {
  const { readTriggerSkew } = await import("../src/read-model.mjs");
  // Rows A, B, C, and A deleted: B stands at row 0, and a job A queued still says index 0.
  const B = { on: { type: "label", any: ["pi:b"] }, run: { kind: "github", flow: "b-fix" } };
  const C = { on: { type: "label", any: ["pi:c"] }, run: { kind: "github", flow: "c-fix" } };
  const fs = { readFileSync: () => JSON.stringify({ triggers: [B, C] }), existsSync: () => true };
  const job = (flow, label) => ({ kind: "github", flow, trigger: { matched: { index: 0, type: "label", label } } });
  const jobs = { "gh-a": job("a-fix", "pi:a"), "gh-b": job("b-fix", "pi:b") };
  const read = await readTriggerSkew({ index: 0, waiting: { rows: [{ jobId: "gh-a", queue: "pi-jobs" }, { jobId: "gh-b", queue: "pi-jobs" }] }, triggersPath: "/t.json", fs, allowedModels: null, lookupJob: async (_q, id) => ({ data: jobs[id] }) });
  assert.deepEqual(read.queued.map((r) => [r.jobId, r.own !== false]), [["gh-a", false], ["gh-b", true]]);
  assert.equal(Object.hasOwn(read.queued[1], "own"), false, "a row that is its own keeps its shape");
});

test("Delete's read finds a job by the entry that queued it: its own alone, one that may be either's named, and one whose entry is gone in no row (#1542)", async () => {
  const { readTriggerSkew } = await import("../src/read-model.mjs");
  const { queuedByOf } = await import("@edgehero/pi-dispatch/trigger-identity");
  const { parseTriggers } = await import("@edgehero/pi-dispatch/triggers");
  const fix = (more = {}) => ({ on: { type: "label", any: ["pi:fix"] }, run: { kind: "github", flow: "fix", ...more } });
  const [first, second, third] = [fix(), fix({ maxTurns: 9 }), { on: { type: "label", any: ["pi:c"] }, run: { kind: "github", flow: "c-fix" } }];
  const before = parseTriggers(JSON.stringify({ triggers: [first, second, third] }), "/t.json");
  const job = (row, label) => ({ kind: "github", flow: before[row].run.flow, queuedBy: queuedByOf(before[row]), trigger: { matched: { index: row, type: "label", label } } });
  const { queuedBy: _none, ...older } = job(1, "pi:fix");
  const jobs = { "gh-1": job(0, "pi:fix"), "gh-2": job(1, "pi:fix"), "gh-3": job(2, "pi:c"), "gh-old": older };
  const read = async (index, triggers) => {
    const got = await readTriggerSkew({ index, byEntry: true, waiting: { rows: Object.keys(jobs).map((jobId) => ({ jobId, queue: "pi-jobs" })) }, triggersPath: "/t.json", fs: { readFileSync: () => JSON.stringify({ triggers }) }, allowedModels: null, lookupJob: async (_q, id) => ({ data: jobs[id] }) });
    assert.equal(got.incomplete, false);
    return Object.fromEntries(got.queued.map((r) => [r.jobId, r.own !== false ? "own" : r.alike ? "alike" : r.orphan ? "orphan" : "other"]));
  };
  assert.deepEqual(await read(1, [first, second, third]), { "gh-2": "own", "gh-old": "alike" }, "two alike: its own job alone, and the one an older release queued is named");
  assert.deepEqual(await read(1, [fix({ maxTurns: 40 }), second, third]), { "gh-2": "own", "gh-old": "alike" }, "the other was edited since, and nothing else: its job is still its own, on that row");
  assert.deepEqual(await read(0, [fix({ maxTurns: 40 }), second, third]), { "gh-1": "own", "gh-old": "alike" });
  assert.deepEqual(await read(1, [fix({ maxTurns: 40 }), second]), { "gh-1": "alike", "gh-2": "own", "gh-old": "alike" }, "beside another change it may be either's, so it is named and stays");
  assert.deepEqual(await read(0, [third, second]), { "gh-3": "own" }, "a row that moved is still its own, and the first one's job, whose entry is gone, falls to the one alike");
  // Two alike and the job's own entry edited beyond likeness: the other one is the only match, and is not what queued it.
  const far = { on: { type: "label", any: ["pi:other"] }, run: { kind: "github", flow: "fix", maxTurns: 40 } };
  delete jobs["gh-old"];
  assert.deepEqual(await read(1, [far, second, third]), { "gh-2": "own" }, "never cancelled with the other");
  assert.equal((await read(0, [far, second, third]))["gh-1"], "own", "but with its own");
  assert.deepEqual(await read(1, [far, second]), { "gh-1": "alike", "gh-2": "own" }, "and named where another changed too");
  const [top, a, b] = [third, fix(), fix({ maxTurns: 9 })];
  const was = parseTriggers(JSON.stringify({ triggers: [top, a, b] }), "/t.json");
  for (const id of Object.keys(jobs)) delete jobs[id];
  jobs["gh-a"] = { ...job(0, "pi:fix"), queuedBy: queuedByOf(was[1]), trigger: { matched: { index: 1, type: "label", label: "pi:fix" } } };
  assert.deepEqual(await read(1, [far, b]), { "gh-a": "alike" }, "nor where the row above went first, which puts the other on its row");
  assert.deepEqual(await read(1, [top, fix({ maxTurns: 40 }), far]), { "gh-a": "alike" }, "one on its row beside another change may be it");
  assert.deepEqual(await read(1, [top, fix({ maxTurns: 40 }), b]), { "gh-a": "own" }, "with every other entry as it was, the one on its row is what it became");
  for (const id of Object.keys(jobs)) delete jobs[id];
  Object.assign(jobs, { "gh-3": job(2, "pi:c"), "gh-old": older });
  assert.deepEqual(await read(0, [third]), { "gh-3": "own", "gh-old": "orphan" }, "a job whose entry is gone is the worker's to refuse, and in no other's line");
});

// ---- what the old trigger page's Other kinds, Runs and Before you change it said, held on the History tab (#1359 row 4) -----

const NOW = Date.UTC(2026, 9, 8, 15, 39);
const calm = () => import("../src/console/panels/history-calm.mjs");
const historyPanels = () => import("../src/console/panels/automation-history.mjs");
const viewOf = (trigger, detail, extra = {}) => ({ query: { index: 0 }, role: "operator", ...extra, data: { snapshot: { triggers: { triggers: [trigger] }, waiting: { rows: [] }, ...(extra.snapshot ?? {}) }, triggerDetail: { trigger, ...detail } } });

test("a refused job's row in line says what the edit preview says of it, one wording for both (issues #1078 #1135 #1140 #1141)", async () => {
  const { historyLine } = await calm();
  const { PICKUP_REFUSAL_WHY, refusedJobWords } = await import("../src/words.mjs");
  const trigger = { type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"] };
  const rows = [{ jobId: "gh-1", field: "mcp" }, { jobId: "gh-2", conditions: 2 }, ...Object.keys(PICKUP_REFUSAL_WHY).map((reason, i) => ({ jobId: `gh-r${i}`, reason }))].slice(0, 5);
  const text = wordsOf(String(historyLine(viewOf(trigger, { queued: rows.map((r) => ({ jobId: r.jobId, queue: "pi-jobs" })), skewed: rows.map((r) => ({ queue: "pi-jobs", ...r })), skewIncomplete: false }))));
  for (const row of rows) assert.ok(text.includes(`${row.jobId} would be refused now ${refusedJobWords(row)}`), `${row.jobId}: ${text}`);
  assert.ok(text.includes("as model-selection-policy-changed (its model pool)") && text.includes("as trigger-skew (run.mcp)"));
  assert.doesNotMatch(text, /trigger changed/);
});

test("Before you change it says what a change does to its questions and approvals, and a skew it cannot judge is not known, never at least 0 (issues #1073 #1140 #1141)", async () => {
  const { beforePart } = await historyPanels();
  const historyBefore = (view) => beforePart(view).body;
  const { SKEW_UNKNOWN_TEXT } = await import("../src/console/panels/trigger.mjs");
  const asks = { type: "pull_request", index: 0, forge: "github", flow: "review", action: ["opened"], awaitInput: true };
  const refused = { queued: [{ jobId: "gh-1", queue: "pi-jobs" }], skewed: [{ jobId: "gh-1", queue: "pi-jobs", field: "mcp" }], skewIncomplete: false };
  assert.match(wordsOf(String(historyBefore(viewOf(asks, refused)))), /A question it asked is withdrawn, and the run its answer queued refused/);
  for (const other of [{ ...asks, resume: true }, { ...asks, awaitInput: false }]) assert.doesNotMatch(wordsOf(String(historyBefore(viewOf(other, refused)))), /A question it asked/);
  const gated = { type: "label", index: 0, forge: "github", flow: "deploy", any: ["pi:gate"], gates: ["deploy:staging"], resume: true };
  assert.match(wordsOf(String(historyBefore(viewOf(gated, refused)))), /A change to its gates, their deadline or raise, or its job cap refuses its jobs in line/);
  assert.doesNotMatch(wordsOf(String(historyBefore(viewOf({ ...gated, gates: undefined }, refused)))), /its gates/);
  // A check that was incomplete and saw none, over jobs in line: not known. One it saw: no "not known", and no count of zero.
  const unjudged = wordsOf(String(historyBefore(viewOf(gated, { queued: [{ jobId: "gh-1" }], skewed: [], skewIncomplete: true }))));
  assert.ok(unjudged.includes(SKEW_UNKNOWN_TEXT) && !/At least 0/.test(unjudged), unjudged);
  assert.ok(!wordsOf(String(historyBefore(viewOf(gated, { ...refused, skewIncomplete: true })))).includes(SKEW_UNKNOWN_TEXT));
});

test("a schedule's unread health stays not known, and a schedule switched off says installed, not installed or not known (issue #1359)", async () => {
  const { schedulePart: historySchedule } = await historyPanels();
  const { scheduleOffInstalledText } = await import("../src/trigger-list.mjs");
  const cron = { type: "cron", index: 0, id: "nightly", flow: "tidy", pattern: "0 4 * * *", stalls: null };
  const unread = wordsOf(String(historySchedule(viewOf(cron, { cron: { scheduler: null, next: null, overdueMs: null, stalls: null, stallLimit: 3 } }, { snapshot: { schedulersReadInPart: true } }))));
  assert.match(unread, /Next not known/);
  assert.doesNotMatch(unread, /On time|0 of 3/);
  const off = { ...cron, off: true };
  assert.match(wordsOf(String(historySchedule(viewOf(off, { cron: { next: null } })))), /Switched off, so its schedule is not installed and Fire now refuses it\./);
  assert.ok(wordsOf(String(historySchedule(viewOf(off, { cron: { next: Date.UTC(2026, 11, 21, 4) } })))).includes(wordsOf(scheduleOffInstalledText(undefined))));
  assert.match(wordsOf(String(historySchedule(viewOf(off, { cron: { next: null } }, { snapshot: { schedulersReadInPart: true } })))), /Whether its schedule is still installed is not known: not every queue's schedules could be read\./);
});

test("a command's state on History: its generation, a follow-up and what blocks it, kept from an agent token, and named where it could not be read", async () => {
  const { historyLine: historyOther } = await calm();
  const { agentReadProjection } = await import("../src/agent-read.mjs");
  const t = { type: "pull_request", index: 0, forge: "github", runKind: "local", folder: "/srv/maintenance", command: "maintain-prs", action: ["review_submitted"] };
  const view = viewOf(t, { localEvent: { status: { current: { jobId: "event-current", phase: "running", count: 2, dueAt: Date.UTC(2026, 11, 20, 12) }, next: { jobId: "event-next", count: 3, dueAt: Date.UTC(2026, 11, 20, 12, 1) } } } });
  const text = wordsOf(String(historyOther(view)));
  assert.match(text, /At work: event-current running, 2 matching events A follow-up: event-next waits for 3 events/);
  view.data.triggerDetail.localEvent.status.current.blocked = "queue-job-missing";
  assert.match(wordsOf(String(historyOther(view))), /event-current its queue job is missing/);
  const agentData = agentReadProjection(view.data);
  assert.equal(agentData.triggerDetail.localEvent.status.current.blocked, undefined);
  const agent = wordsOf(String(historyOther({ ...view, role: "agent", data: agentData })));
  assert.doesNotMatch(agent, /queue job is missing|running|undefined/);
  view.data.triggerDetail.localEvent = { unreadable: true };
  assert.match(wordsOf(String(historyOther(view))), /its generations could not be read, so no idle state is inferred/);
});

test("In line counts its own jobs: one its row's number matched that another entry queued is named apart, and its Delete keeps it (#1359)", async () => {
  const skew = { rows: [], queued: [{ jobId: "gh-d4f0", queue: "pi-jobs", state: "delayed", bucket: "run", why: "chained" }, { jobId: "gh-b999", queue: "pi-jobs", own: false }], incomplete: false };
  const page = await drawHistory({ skew });
  const line = wordsOf(panelOf(page, "p-wahc-line"));
  assert.match(line, /^In line New checkout tests /, line);
  assert.match(line, /1 other job in line may be another automation's: queued by the entry that stood at this row before, by this one before an edit, or by one alike: gh-b999\. Its Delete does not cancel it\./);
  assert.match(wordsOf(openedOf(page, "wahc-delete")), /The one in line is cancelled/);
  // Only another's: nothing of its own in line, and the other named.
  const only = await drawHistory({ skew: { ...skew, queued: skew.queued.slice(1) } });
  assert.match(wordsOf(panelOf(only, "p-wahc-line")), /^In line Nothing of it waits in line\. 1 other job/);
  assert.match(wordsOf(openedOf(only, "wahc-delete")), /Nothing of it is in line\./);
  // A job no automation in the file matches is every Delete's to name, and no automation's In line.
  const orphan = await drawHistory({ skew: { ...skew, queued: [skew.queued[0], { jobId: "gh-o1", queue: "pi-jobs", own: false, orphan: true }] } });
  assert.match(wordsOf(panelOf(orphan, "p-wahc-line")), /^In line New checkout tests /);
  assert.doesNotMatch(wordsOf(panelOf(orphan, "p-wahc-line")), /gh-o1|other job/);
});

test("with the queue unread it says none ended, never that none started", async () => {
  const { historyDay } = await calm();
  const view = { ...viewOf({ type: "label", index: 0, forge: "github", flow: "fix", any: ["pi"] }, { history: [] }), now: NOW, page: "trigger-history" };
  const say = (active) => { view.data.snapshot = { ...view.data.snapshot, active }; return wordsOf(String(historyDay(view))); };
  assert.match(say(null), /No run of it ended in the last 24 hours\. Whether one is at work now could not be read\.$/);
  assert.match(say([]), /No run of it started in the last 24 hours\.$/);
});

test("a day whose runs were not metered never says that nothing was paid", async () => {
  const { historyDay } = await import("../src/console/panels/history-calm.mjs");
  const t = { type: "cron", index: 0, folder: "/srv/site", pattern: "0 2 * * *", flow: "tidy", runKind: "local" };
  const run = (n, tokens) => ({ jobId: `tidy-${n}`, triggerIndex: 0, triggerType: "cron", kind: "local", target: null, outcome: "completed", startedAt: new Date(NOW - 3_600_000).toISOString(), endedAt: new Date(NOW - 3_000_000).toISOString(), ...(tokens ? { tokens } : {}) });
  const day = (history) => wordsOf(String(historyDay({ role: "operator", now: NOW, page: "trigger-history", query: { index: 0 }, data: { snapshot: { triggers: { triggers: [t] }, active: [], recordsWhole: true }, triggerDetail: { trigger: t, history, runs24h: history, count24h: history.length, historyIncomplete: false } } })));
  assert.match(day([run(1)]), /What it cost was not metered/);
  assert.doesNotMatch(day([run(1), run(2)]), /\$0\.00/);
  assert.match(day([run(1), run(2, { input: 1, output: 1, cost: 0.5, byModel: [{ provider: "openai", model: "gpt-5.5", cost: 0.5 }] })]), /\$0\.50 paid, 1 not metered/);
});

test("issue #1724: a label automation leads to the roadmap whose open issues have Start it, to Projects where several do, and to none where no roadmap holds its forge's issues", async () => {
  const of = async (projects) => /href="([^"]+)"[^>]*>(?:<svg[^]*?<\/svg>)?Pick an? (?:issue|project)/.exec(openedOf(await drawHistory({ state: { change: (s) => { s.projects = { ...s.projects, projects }; } } }), "wahc-start"))?.[1] ?? null;
  const project = (id, mode, member = `github:acme/${id}`) => ({ id, name: id, members: [member], roadmap: { mode } });
  assert.equal(await of([project("web", "proposed")]), "/projects/web/roadmap");
  assert.equal(await of([project("web", "proposed"), project("api", "proposed")]), "/projects");
  assert.equal(await of([project("web", "off")]), null);
  assert.equal(await of([project("web", "proposed", "gitlab:acme/web")]), null);
});
