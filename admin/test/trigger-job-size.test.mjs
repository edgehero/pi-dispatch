/**
 * Issue #1610 (`REQ-TRIGGER-JOB-SIZE`): a trigger's own job size wherever the console reads or shows one: a job in line, What
 * applies, a project's suggestions per flow and the pages that draw them, and what a job waiting for room is short of.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { parseScopedLimits } from "@edgehero/pi-dispatch/scoped-limits";
import { triggerSizeShown, flowSizesShown } from "../src/trigger-size-shown.mjs";
import { readSizeSuggestions, waitingSizeOf } from "../src/read-model.mjs";
import { planTriggerAdd, planTriggerEdit } from "../src/write-plans.mjs";
import { budgetShortText } from "../src/console/wait-words.mjs";
import { projectSizing } from "../src/console/panels/project-size.mjs";
import { projectViewForAgent } from "../src/project-view.mjs";
import { projectSizing as readSizing } from "../src/insights-assembly.mjs";
import { normSizing, sizingSectionHtml } from "../src/insights-html.mjs";
import { jobSizeShown } from "../src/trigger-list.mjs";

const NOW = Date.UTC(2026, 11, 24, 12, 0, 0);
const MIB = 1024 * 1024, MIN = 60_000;
const PROJECTS = [{ id: "shop", members: ["github:acme/shop"] }, { id: "blog", members: ["github:acme/blog"] }];
const LIMITS = parseScopedLimits(JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "10g", cpus: 4 }] }), "l.json");
const label = (flow, run = {}) => ({ on: { type: "label", any: [`pi:${flow}`] }, run: { kind: "github", flow, ...run } });
const nightly = (run = {}) => ({ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/shop", flow: "tidy", task: "t", ...run } });

/** A deployment's folder with a triggers file and `records` as run records of the clock's time. */
function deployed(triggers, records = [], version = 24) {
  const dir = tempDir("pd-1610-");
  const logsDir = join(dir, "logs"), triggersPath = join(dir, "triggers.json");
  mkdirSync(logsDir);
  writeFileSync(triggersPath, typeof triggers === "string" ? triggers : JSON.stringify({ version, triggers }));
  records.forEach((r, i) => {
    writeFileSync(join(logsDir, `r${i}.json`), JSON.stringify(r));
    utimesSync(join(logsDir, `r${i}.json`), NOW / 1000, NOW / 1000);
  });
  return { logsDir, triggersPath };
}
const run = (i, { flow, memMiB, peakMiB, source = "trigger", project = "shop" }) => ({
  jobId: `${flow}-${i}`, project, flow, reason: null,
  startedAt: new Date(NOW - (i + 1) * 60 * MIN).toISOString(), endedAt: new Date(NOW - (i + 1) * 60 * MIN + 10 * MIN).toISOString(),
  resources: { memPeak: peakMiB * MIB, cpuUsec: 35 * MIN * 1000, throttledUsec: 0 }, size: { memMiB, cpuCenti: 400, source },
});
const many = (n, what) => Array.from({ length: n }, (_, i) => run(i, what));

test("a trigger's own size is shown in the file's one spelling, and one the loader refuses is shown as none", () => {
  assert.deepEqual(triggerSizeShown({ memory: "6144m", cpus: 2 }), { memory: "6g", cpus: 2 });
  assert.deepEqual(triggerSizeShown({ flow: "fix" }), {});
  assert.deepEqual(triggerSizeShown({ memory: "lots" }), {});
  assert.equal(jobSizeShown({ memory: "6g", cpus: 1 }), "6g and 1 CPU");
});

test("a job in line is shown at the size its worker recorded, else its trigger's, else its project's, and what is not known is said", () => {
  const entries = [label("build"), label("review", { memory: "6g" }), nightly({ cpus: 1 })];
  const of = (row) => waitingSizeOf({ jobId: "gh-1", kind: "github", project: "shop", trigger: null, why: null, ...row }, { entries, projects: PROJECTS, limits: LIMITS });
  const recorded = of({ why: "host-budget", trigger: 0, memMiB: 6144, cpuCenti: 400 });
  assert.deepEqual(recorded, { size: { memMiB: 6144, cpuCenti: 400 } }, "the worker's own word, whatever the file says now");
  assert.deepEqual(of({ why: "host-slot", trigger: 1 }).size, { memMiB: 6144, cpuCenti: 400, source: "trigger" }, "its trigger's memory with its project's CPUs");
  assert.deepEqual(of({ why: "host-slot", trigger: 0 }), { size: { memMiB: 10240, cpuCenti: 400, source: "project" } });
  assert.deepEqual(of({ jobId: `repeat:nightly:${NOW}` }).size, { memMiB: 10240, cpuCenti: 100, source: "trigger" }, "a schedule's run by its id");
  assert.deepEqual(of({}), { size: { memMiB: 10240, cpuCenti: 400, source: "project" }, sizeUnsure: true }, "no row says which trigger");
  // The row a wait recorded may be another entry's by now: one of another kind is not taken for it.
  assert.equal(of({ kind: "gitlab", trigger: 1 }).size.source, "project");
  assert.equal(waitingSizeOf({ jobId: "gh-1", kind: "github", project: "shop", trigger: null, why: null }, { entries: [label("build")], projects: PROJECTS, limits: LIMITS }).sizeUnsure, undefined, "no trigger sets one, so nothing is in doubt");
  assert.deepEqual(waitingSizeOf({ jobId: "gh-1", kind: "github", project: "shop", trigger: 1, why: null }, { entries: null, projects: PROJECTS, limits: LIMITS }).size.source, "project", "a file that does not load");
});

test("what a job waiting for a machine's budget is short of is said in words, for every verdict the worker writes", () => {
  assert.equal(budgetShortText({ budgetWhy: "memory" }), "Short of memory");
  assert.equal(budgetShortText({ budgetWhy: "cpu" }), "Short of CPU");
  assert.equal(budgetShortText({ budgetWhy: "share" }), "Short of its project's share");
  assert.match(budgetShortText({ budgetWhy: "count" }), /job slots are taken \(PI_CONCURRENCY\), whatever memory and CPUs are free/);
  for (const budgetWhy of ["running-here", "unseeded"]) assert.doesNotMatch(budgetShortText({ budgetWhy }), /^Short of/);
  for (const row of [{}, { budgetWhy: null }, { budgetWhy: "constructor" }, undefined]) assert.equal(budgetShortText(row), "What it is short of was not recorded");
});

test("the two tools take a size, say what it takes, keep one spelling, and refuse a bad one before any confirm", () => {
  const entry = label("review", { memory: "4g", secretsProfile: "p" });
  const paths = { triggersPath: deployed([entry]).triggersPath };
  const edit = (params) => planTriggerEdit({ params: { index: 0, flow: "review", ...params }, paths, env: {} });
  const raised = edit({ memory: "6144m", cpus: 2 }).plan;
  assert.deepEqual(raised.mutate([entry])[0].run, { ...entry.run, memory: "6g", cpus: 2 });
  assert.match(raised.sizeLines.join("\n"), /This takes more room: each of its jobs holds 6g of its machine while it runs, where it held 4g/);
  assert.match(edit({ memory: "2g" }).plan.sizeLines.join("\n"), /A smaller size leaves more room for other jobs/);
  assert.deepEqual(edit({ maxTurns: 9 }).plan.sizeLines, []);
  assert.equal(edit({ maxTurns: 9 }).plan.mutate([entry])[0].run.memory, "4g", "a size that was not sent stays");
  for (const [params, field] of [[{ memory: "6 GB" }, "memory"], [{ memory: 6 }, "memory"], [{ cpus: 0 }, "cpus"], [{ cpus: 1.234 }, "cpus"]]) assert.match(edit(params).refusal, new RegExp(`run\\.${field}`), JSON.stringify(params));
  const add = (params) => planTriggerAdd({ params: { kind: "label", flow: "fix", labels: ["pi:fix"], ...params }, paths, env: {} });
  assert.deepEqual(add({ memory: "6g" }).plan.entry?.run?.memory ?? add({ memory: "6g" }).plan.mutate([])[0].run.memory, "6g");
  assert.match(add({ memory: "6g" }).plan.sizeLines.join("\n"), /Each job then holds 6g of its machine/);
  assert.match(add({ cpus: "many" }).refusal, /run\.cpus/);
});

test("a size is refused on a watch rule before any confirm, as the loader refuses it", () => {
  const watch = { on: { type: "watch", id: "errors", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/w", flow: "triage", task: "look" } };
  const paths = { triggersPath: deployed([watch]).triggersPath };
  writeFileSync(paths.triggersPath, JSON.stringify({ version: 24, watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } }, triggers: [watch] }));
  assert.match(planTriggerEdit({ params: { index: 0, memory: "6g" }, paths, env: {} }).refusal, /is a watch rule, whose jobs run at their project's size/);
});

test("the insights page, the project's page and the terminal panel read a flow's size off this deployment's triggers file", () => {
  const d = deployed([label("review", { memory: "10g" })], many(25, { flow: "review", memMiB: 10240, peakMiB: 3000 }));
  const dir = join(d.logsDir, "..");
  writeFileSync(join(dir, "projects.json"), JSON.stringify({ version: 1, projects: PROJECTS }));
  writeFileSync(join(dir, "limits.json"), JSON.stringify({ version: 3, limits: [{ scope: "project:shop", memory: "10g", cpus: 4 }] }));
  const got = readSizing({ ...d, projectsFile: join(dir, "projects.json"), scopedLimitsPath: join(dir, "limits.json") }, { nowMs: NOW, envFn: () => ({}) });
  assert.deepEqual(got.projects.shop.flows.map((f) => [f.flow, f.sized]), [["review", true]]);
});

test("a project's suggestions come per flow: a trigger's size leaves the project's verdict, and one trigger alone gets a call", () => {
  // The issue's own case: builds at 10 GiB that fill it, reviews at 10 GiB that use 3.
  const triggers = [label("build"), { ...label("review", { memory: "10g" }), run: { kind: "github", flow: "review", memory: "10g" } }];
  const records = [...many(25, { flow: "build", memMiB: 10240, peakMiB: 9000, source: "project" }), ...many(25, { flow: "review", memMiB: 10240, peakMiB: 3000 })];
  const read = (list, more = {}) => {
    const d = deployed(list, records);
    return readSizeSuggestions({ ...d, projectIds: ["shop"], limits: LIMITS, hostBudgets: [{ memMiB: 33027, cpuCenti: 1600 }], nowMs: NOW, withSeries: true, projects: PROJECTS.slice(0, 1), ...more }).projects.shop;
  };
  const shop = read(triggers);
  assert.equal(shop.memory.reason, "fits", "the builds alone are the project's");
  assert.equal(shop.series.length, 25);
  const review = shop.flows.find((f) => f.flow === "review");
  assert.equal(review.sized, true);
  assert.ok(review.memory.suggested < 10240 && review.memory.suggested >= 3000);
  assert.match(review.call, /^dispatch_trigger_edit \{"index":1,"memory":"\d+[gm]"/);
  // Every trigger that sets a size, a command's and one that is off among them, which no flow holds (issue #1363).
  const command = { ...label("build"), run: { kind: "github", command: "make image", memory: "12g" } }, off = { ...label("build"), off: true, run: { kind: "github", flow: "build", cpus: 2 } };
  assert.deepEqual(read([...triggers, command, off]).sizedBy, [
    { index: 1, flow: "review", memMiB: 10240, cpuCenti: null, idle: false }, { index: 2, flow: null, memMiB: 12288, cpuCenti: null, idle: false }, { index: 3, flow: "build", memMiB: null, cpuCenti: 200, idle: true },
  ]);
  assert.deepEqual(read(triggers.slice(0, 1)).sizedBy, []);
  assert.deepEqual(readSizeSuggestions({ ...deployed([command], records), projectIds: ["elsewhere"], limits: LIMITS, nowMs: NOW, projects: [{ id: "elsewhere", members: ["gitlab:x/y"] }] }).projects.elsewhere.sizedBy, [], "another project's is not its");
  // Two triggers run it: no one call does it, and the words say which to change.
  const two = read([...triggers, { on: { type: "comment", phrase: "@pi review" }, run: { kind: "github", flow: "review", memory: "10g" } }]).flows.find((f) => f.flow === "review");
  assert.equal(two.call, null);
  assert.match(two.words.byHand, /trigger #2 and trigger #3 run it, so set memory/);
  // Without the triggers file the project's figures hold every run, and a file that does not load says so.
  assert.deepEqual([read(triggers, { triggersPath: null }).flows, read(triggers, { triggersPath: null }).flowsUnread], [[], undefined]);
  const broken = readSizeSuggestions({ ...deployed("{", records), projectIds: ["shop"], limits: LIMITS, nowMs: NOW, projects: PROJECTS });
  assert.deepEqual([broken.projects.shop.flows, broken.projects.shop.flowsUnread], [[], true]);

  // The pages that draw it.
  const draw = (sizing, role = "operator") => String(projectSizing({ role, readOnly: false, writable: true, data: { projectView: { state: "ready", id: "shop", now: NOW, size: { memMiB: 10240, cpuCenti: 400 }, sizing } } }));
  const card = draw(shop);
  assert.match(card, /<b>Flow review:<\/b> 10 GiB and 4 CPUs a job, set on its automation\. Its runs suggest [\d.]+ GiB of memory/);
  assert.doesNotMatch(card, /<b>Flow build:/, "a flow with no size of its own that suggests nothing is not named");
  assert.doesNotMatch(draw(shop, "viewer"), /Change its automation/);
  assert.match(draw({ ...shop, flows: [two] }), /Trigger #2 and trigger #3 run it, so set memory/);
  assert.match(draw(broken.projects.shop), /No flow is judged by itself/);
  const section = sizingSectionHtml(normSizing({ projects: { shop }, hosts: { rows: [] }, windowDays: 30 }), [], NOW);
  assert.match(section, /flow <span class="pid">review<\/span>/);
  assert.ok(section.includes("<code>dispatch_trigger_edit {&quot;index&quot;:1"), "the call, escaped");
  // A payload is judged field by field: a call that is no suggestion's is dropped with the flow kept.
  const odd = normSizing({ projects: { shop: { ...shop, flows: [{ ...review, call: "dispatch_run_now {}" }, { flow: 7 }, null] } }, hosts: {} }).projects[0].flows;
  assert.deepEqual([odd.length, odd[0].call], [1, null]);
  // An agent reads the same flows as numbers, words and the call.
  const agent = projectViewForAgent({ state: "ready", id: "shop", spend: { window: "month" }, size: null, sizing: { ...shop, action: null }, bundle: null });
  assert.deepEqual(agent.suggestion.flows.map((f) => [f.flow, f.triggers, f.call]), [["review", [1], review.call]]);
  assert.deepEqual(flowSizesShown(null), []);
});
