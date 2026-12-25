import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { metricsTimerFiles } from "@edgehero/pi-dispatch/machine-ops";
import { recordInstant, recordPaidOf } from "@edgehero/pi-dispatch/spend-money";
import { deploymentWindowsAt, valkeyEndpointTag } from "@edgehero/pi-dispatch/dollar-budget";
import { managerOf } from "../src/insights-assembly.mjs";
import { METRICS_FILE, metricsFileState } from "../src/metrics-file.mjs";
import { lostCounters } from "../src/spend-data.mjs";
import { placeOf, spendApi, spendNumbers, zeroTouchApi } from "../src/spend-view.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { FLEET_PLANS, FLEET_PRICING, fleetBudget, fleetDelivered, fleetPayload, fleetRecords } from "./helpers/spend-fleet.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const DAY = 86_400_000;
const paidSum = (rows) => rows.reduce((n, r) => n + (r.paidMicros ?? 0), 0);
const listSum = (rows) => rows.reduce((n, r) => n + r.planListMicros, 0);

test("the range's money is its days', its automations', repositories', models', skills' and projects', and the runs' own one by one", async () => {
  for (const view of ["spend", "breakdown"]) {
    const n = spendNumbers(await fleetPayload(view));
    // Added up a second way, off the records alone.
    const own = fleetRecords().filter((r) => recordInstant(r) >= NOW - 7 * DAY).map((r) => recordPaidOf(r, { subscriptions: FLEET_PLANS, pricing: FLEET_PRICING }));
    assert.equal(n.paid.runs, own.length);
    assert.equal(n.paid.paidMicros, own.reduce((sum, r) => sum + (r.paidMicros ?? 0), 0), view);
    assert.ok(n.paid.paidMicros > 40_000_000 && n.paid.planListMicros > 20_000_000, "the fixture has both kinds");
    for (const rows of ["days", "byAutomation", "byRepository", "byModel", "bySkill", "byProject"]) {
      assert.equal(paidSum(n[rows]), n.paid.paidMicros, `${view}: ${rows}, paid`);
      assert.equal(listSum(n[rows]), n.paid.planListMicros, `${view}: ${rows}, on plans`);
    }
    assert.equal(listSum(n.byPlan), n.paid.planListMicros);
    assert.ok(n.byPlan.every((r) => !("paidMicros" in r)), "a plan's calls are paid to nobody, so its row has no paid number");
    for (const s of n.skillDays) assert.equal(paidSum(s.days), n.bySkill.find((r) => r.skill === s.skill).paidMicros ?? 0, `${s.skill} by day`);
    assert.deepEqual([n.paid.notPriced, n.paid.atLeast], [own.filter((r) => r.paidMicros === null).length, true], "a run nobody could price makes the sum too low, and is counted");
    assert.equal(n.paid.estimated, false, "and does not make it estimated: it added nothing");
    assert.equal(n.byModel.find((r) => r.model === "ollama/qwen3").paidMicros, null, "a model nobody can price has no amount, never $0.00");
  }
});

test("a sum over a range some of whose runs may be missing is at least so much, a day before that with no run is not known, and a whole day stays as it is", async () => {
  const whole = spendNumbers(await fleetPayload("spend"));
  assert.equal(whole.coverage.short, false);
  assert.ok(whole.days.some((d) => !d.atLeast), "the control: a day whose runs are all here");
  const cut = spendNumbers(await fleetPayload("spend", { wholeFromMs: NOW - 3 * DAY }));
  assert.ok(cut.coverage.short && cut.paid.atLeast && cut.byModel.every((r) => r.atLeast) && cut.byPlan.every((r) => r.planListAtLeast));
  assert.deepEqual([cut.days[0].runs, cut.days[0].paidMicros], [0, null], "no run and nobody knows: not $0.00");
  assert.deepEqual([whole.days[0].runs, whole.days[0].paidMicros], [0, 0], "no run and every machine's runs read: nothing was paid");
  const since = new Date(NOW - 3 * DAY).toISOString().slice(0, 10);
  assert.ok(cut.days.filter((d) => d.date <= since).every((d) => d.atLeast) && cut.days.filter((d) => d.date > since && d.notPriced === 0).every((d) => !d.atLeast));
  const part = spendNumbers(await fleetPayload("spend", { short: true }));
  assert.ok(part.days.every((d) => d.atLeast), "records read in part leave no day whole");
  const none = spendNumbers({ nowMs: NOW, window: "7d", records: { fromMs: NOW, partial: true, short: true } });
  assert.deepEqual([none.paid, none.days, none.byModel, none.today, none.delivered, none.snapshot], [null, null, null, null, null, null], "nothing read is null, never a zero");
});

test("a day before the outcomes begin has no number of merges, never 0, on both views and in the JSON; one seen on it is at least so many", async () => {
  const records = fleetRecords();
  const from = (fromMs) => { const d = fleetDelivered(records); return { ...d, coverage: { ...d.coverage, fromMs } }; };
  const day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const since = NOW - 3 * DAY;
  for (const view of ["spend", "breakdown"]) {
    const n = spendApi(await fleetPayload(view, { records, delivered: from(since) }));
    assert.equal(n.delivered.followedFromMs, since);
    // The day the outcomes begin on was followed for a part of it, so it is no whole day either.
    for (const d of n.days) {
      const mergedThen = fleetDelivered(records).pulls.filter((p) => p.mergedAt !== null && day(p.mergedAt) === d.date).length;
      if (d.date > day(since)) assert.deepEqual([d.merged, d.mergedAtLeast, d.mergedNotFollowed], [mergedThen, undefined, undefined], d.date);
      else if (mergedThen > 0) assert.deepEqual([d.merged, d.mergedAtLeast], [mergedThen, true], d.date);
      else assert.deepEqual([d.merged, d.mergedNotFollowed], [null, true], `${d.date}: nobody followed it`);
    }
    assert.ok(n.days.filter((d) => d.merged === null).length >= 3 && n.days.some((d) => d.merged === 0 || d.merged > 0));
    // Followed from before the range: a day with none is 0, the first one of the range too.
    const whole = spendApi(await fleetPayload(view, { records }));
    assert.deepEqual([whole.delivered.followedFromMs, whole.days[0].merged], [null, 0]);
    assert.equal(whole.days.reduce((sum, d) => sum + d.merged, 0), whole.delivered.merged);
  }
  // Ninety days, all the outcomes reach back to: the first day counts from the hour the range begins, like its money.
  const ninety = spendApi(await fleetPayload("spend", { range: "90d", records }));
  assert.equal(ninety.days[0].merged, 0);
});

test("a day since a run nobody followed has no zero: what that run opened may have been merged on it", async () => {
  const records = fleetRecords(), from = NOW - 5 * DAY, day = (ms) => new Date(ms).toISOString().slice(0, 10);
  const beside = { ...records.find((r) => r.jobId === "run-020"), jobId: "run-beside", target: "acme/web#9999", startedAt: new Date(from - 60_000).toISOString(), endedAt: new Date(from).toISOString() };
  const n = spendApi(await fleetPayload("spend", { records, delivered: { ...fleetDelivered([...records, beside]), followedHere: false } }));
  assert.deepEqual([n.delivered.missedFromMs, n.delivered.followedHere, n.delivered.partial], [from, false, true]);
  const seen = (date) => fleetDelivered(records).pulls.filter((p) => p.mergedAt !== null && day(p.mergedAt) === date).length;
  assert.ok(n.days.some((d) => d.merged === null), "a day with none seen since then");
  for (const d of n.days) assert.deepEqual([d.merged, d.mergedAtLeast ?? false, d.mergedNotFollowed ?? false], d.date < day(from) ? [seen(d.date), false, false] : seen(d.date) > 0 ? [seen(d.date), true, false] : [null, false, true], d.date);
  const plain = spendApi(await fleetPayload("spend", { records }));
  assert.deepEqual([plain.delivered.missedFromMs, plain.delivered.followedHere], [null, true]);
});

test("one project's day has no zero where something was merged that nobody can say the project of", async () => {
  const records = fleetRecords(), day = (ms) => new Date(ms).toISOString().slice(0, 10), report = fleetDelivered(records);
  const project = records.find((r) => r.project !== null && r.project !== undefined && report.rows.some((row) => row.runId === r.jobId && report.pulls.some((p) => p.key === row.pull && p.mergedAt !== null))).project;
  // One merged by another project's run alone, whose record is then gone.
  const lost = report.pulls.find((p) => p.mergedAt !== null && p.runs.length === 1 && records.find((r) => r.jobId === p.runs[0])?.project !== project);
  const gone = { ...report, rows: report.rows.map((row) => (row.runId === lost.runs[0] ? { ...row, project: null, recorded: false } : row)) };
  const of = async (delivered, over = {}) => { const n = spendApi(await fleetPayload("spend", { records, delivered, project, ...over })); return [n.delivered.recordsGone, n.days.find((d) => d.date === day(lost.mergedAt))]; };
  const [whole, was] = await of(report), [short, now] = await of(gone);
  assert.deepEqual([whole, was.mergedAtLeast ?? false, was.mergedNotFollowed ?? false], [false, false, false]);
  assert.equal(short, true);
  assert.deepEqual([now.merged, now.mergedAtLeast ?? false, now.mergedNotFollowed ?? false], was.merged > 0 ? [was.merged, true, false] : [null, false, true]);
});

test("what one merged change cost is at least so much only where runs are missing, not where another's cost is not known", async () => {
  const whole = spendApi(await fleetPayload("spend"));
  assert.deepEqual([whole.delivered.merged, whole.delivered.priced, whole.delivered.costUnknown, whole.delivered.costInPart], [5, 4, 1, false]);
  const pulls = fleetDelivered(fleetRecords()).pulls.filter((p) => p.mergedAt !== null && p.billedMicros !== null);
  assert.equal(whole.delivered.costPerMergedMicros, Math.round(pulls.reduce((sum, p) => sum + p.billedMicros, 0) / pulls.length));
  assert.equal(spendApi(await fleetPayload("spend", { short: true })).delivered.costInPart, true, "a run nobody read may have worked on one of them");
  // A run nobody followed (#1313): on the item of one of them it takes that one's cost, and where it names no item it may be on any.
  const beside = async (target) => { const records = fleetRecords(), own = records.find((r) => r.jobId === "run-020"); return spendApi(await fleetPayload("spend", { records, delivered: fleetDelivered([...records, { ...own, jobId: "run-beside", endedAt: new Date(Date.parse(own.endedAt) + 3_600_000).toISOString(), target }]) })).delivered; };
  const [on, any] = [await beside("acme/web#1020"), await beside("acme/web")];
  assert.deepEqual([on.priced, on.costUnknown, on.costInPart], [3, 2, false]);
  assert.deepEqual([any.priced, any.costUnknown, any.costInPart], [4, 1, true]);
});

test("a run on a plan the plans file names is that plan's, also where the record says a subscription carried it", async () => {
  const n = spendNumbers(await fleetPayload("breakdown"));
  assert.deepEqual(n.byPlan.map((r) => r.plan).sort(), ["claude-max", "kimi"]);
});

test("a counter below what the machines' own runs were charged is lost; the deployment's alone, a minute after the last run, and never by a guess", () => {
  const valkey = valkeyEndpointTag("redis://fixture.invalid/0");
  const at = deploymentWindowsAt(NOW - 3_600_000);
  const run = (host, settledMicros, minutesAgo = 60, over = {}) => ({ jobId: `${host}-${settledMicros}`, host, endedAt: new Date(NOW - minutesAgo * 60_000).toISOString(), dollars: { settledMicros, reservedIn: { day: at.day.bucket, week: at.week.bucket, month: at.month.bucket, valkey, ...over } } });
  const window = (name, counterMicros, ledger = "deployment") => ({ ledger, window: name, counterMicros, capMicros: 100 });
  const records = [run("ada", 30), run("bo", 12)];
  const ask = (windows, rows = records, tag = valkey) => lostCounters({ records: rows, windows, valkey: tag, nowMs: NOW });
  assert.deepEqual(ask([window("week", 10)]), [{ window: "week", holdsMicros: 10, atLeastMicros: 42, capMicros: 100 }], "two machines' runs are added");
  assert.deepEqual(ask([window("week", 42)]), [], "as much is not lost");
  assert.deepEqual(ask([window("week", 40)], [...records, run("ada", 5, 0.5)]).map((l) => l.atLeastMicros), [42], "a run that ended this minute may not be counted yet");
  assert.deepEqual(ask([window("week", 42)], [...records, run("ada", 5, 0.5)]), []);
  assert.deepEqual(ask([window("week", 0, "scope")]), [], "a project's own limit is not the deployment's counter");
  assert.deepEqual(ask([window("week", null)]), [], "a counter nobody could read is not one that was lost");
  assert.deepEqual(ask([window("week", 10)], records, valkeyEndpointTag("redis://other.invalid/0")), [], "runs another Valkey counted are not this one's");
  assert.deepEqual(ask([window("week", 10)], records, null), []);
});

test("a lost counter reaches Spend from the assembly, and one that holds enough does not", async () => {
  const week = (counterMicros) => fleetBudget({ dollars: { windows: [{ ledger: "deployment", name: "Deployment", window: "week", counterMicros, capMicros: 100_000_000 }] } });
  const lost = spendNumbers(await fleetPayload("spend", { budget: week(4_100_000) })).lostCounters;
  assert.equal(lost.length, 1);
  assert.deepEqual([lost[0].window, lost[0].holdsMicros], ["week", 4_100_000]);
  assert.deepEqual(spendNumbers(await fleetPayload("spend", { budget: week(lost[0].atLeastMicros) })).lostCounters, []);
});

test("the automation that writes the split: on, off, or not known where the triggers file did not read; its folder for an operator alone", () => {
  const triggers = [{ index: 0, type: "label" }, { index: 3, type: "cron", id: "pm", pattern: "0 6 * * 1", folder: "/srv/pm", portfolio: true }];
  const projects = [{ id: "ops", members: ["/srv/pm"] }];
  assert.deepEqual(managerOf({ triggers }, { projects, operator: true }), { state: "on", index: 3, id: "pm", pattern: "0 6 * * 1", tz: null, off: false, project: "ops", folder: "/srv/pm" });
  assert.equal("folder" in managerOf({ triggers }, { projects }), false);
  assert.deepEqual(managerOf({ triggers: triggers.slice(0, 1) }), { state: "off" });
  assert.deepEqual(managerOf({ invalid: "not json" }), { state: "unread" });
});

test("the metrics file's switch: off, waiting for its first write, written, and late once three turns were missed", async () => {
  const home = tempDir("metrics-state-");
  const dir = join(home, "deployment");
  const ask = (now = NOW) => metricsFileState({ dir, env: { PI_WORKER_NAME: "ada" }, home, platform: "linux", now: () => now });
  assert.deepEqual(await ask(), { host: "ada", on: false, everyMin: null, foreign: false, writtenMs: null, state: "off" });
  for (const { path, text } of metricsTimerFiles({ platform: "linux", home, dir, execPath: "/usr/bin/node", cliPath: "/w/cli.mjs", everyMin: 5 })) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
  }
  assert.deepEqual([(await ask()).state, (await ask()).everyMin], ["waiting", 5]);
  const file = join(dir, METRICS_FILE);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, "x");
  utimesSync(file, NOW / 1000, NOW / 1000);
  assert.deepEqual([(await ask(NOW + 15 * 60_000)).state, (await ask(NOW + 15 * 60_000 + 1000)).state], ["written", "late"]);
});

test("a repository goes by its name and a folder by its last part, whole only where the page asks for it", () => {
  assert.deepEqual(placeOf("github:acme/web"), { name: "acme/web", folder: false });
  assert.deepEqual(placeOf("gitlab:acme/web"), { name: "gitlab:acme/web", folder: false }, "another forge keeps its name, so two repositories never read as one");
  assert.deepEqual([placeOf("local:/srv/work/site").name, placeOf("local:/srv/work/site", true).name, placeOf("/srv/x").folder], ["site", "/srv/work/site", true]);
  assert.equal(placeOf(null).name, null);
});

test("GET /api/spend's body is the page's numbers without a person's words: no automation's name, no folder but its last part, for either role", async () => {
  const p = await fleetPayload("spend", { fullPaths: true });
  const body = spendApi(p);
  const n = spendNumbers(p);
  assert.deepEqual([body.version, body.range, body.project, body.asOf], [1, "7d", null, new Date(NOW).toISOString()]);
  for (const key of ["coverage", "paid", "today", "week", "days", "delivered", "byRepository", "byModel", "byPlan", "bySkill", "byProject", "snapshot"]) assert.deepEqual(body[key], n[key], key);
  assert.deepEqual(body.byAutomation.map((r) => [r.row, r.paidMicros]), n.byAutomation.map((r) => [r.row, r.paidMicros]));
  const said = JSON.stringify(body);
  assert.ok(n.byAutomation.some((r) => r.label === "Fix frontend issues") && !said.includes("Fix frontend issues"));
  assert.ok(!said.includes("/srv/work"), "no path");
  assert.ok(!said.includes("cost the least"), "no reason a plan gave");
});

test("GET /api/zero-touch's body holds no name a person gave a question group", () => {
  const body = zeroTouchApi({ state: "ready", nowMs: NOW, totals: { runs: 4 }, groups: [{ id: "g1", name: "Which colour?", count: 2 }] }, { role: "operator" });
  assert.deepEqual(body, { version: 1, asOf: new Date(NOW).toISOString(), state: "ready", totals: { runs: 4 }, groups: [{ id: "g1", count: 2 }], ungroupedRunIds: [] });
  assert.equal(zeroTouchApi({ state: "unavailable" }).asOf, null);
});

test("an agent's copy of Spend carries no plan's form, no folder of the portfolio manager and no automation's own words", async () => {
  const split = agentReadProjection({ insights: await fleetPayload("budget-split", { role: "agent", manager: true }) });
  assert.ok(!JSON.stringify(split).includes("/srv/work"));
  const breakdown = await fleetPayload("breakdown", { role: "agent" });
  assert.equal(breakdown.planForms, undefined);
});
