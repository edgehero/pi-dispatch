import assert from "node:assert/strict";
import { test } from "node:test";
import { shareText } from "@edgehero/pi-dispatch/capacity-cli";
import { foldCosts } from "../src/costs.mjs";
import { agentReadProjection } from "../src/agent-read.mjs";
import { managerOf } from "../src/insights-assembly.mjs";
import { modelsForAgent } from "../src/models-view.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { drawModels } from "./helpers/models-goldens.mjs";
import { parseDocument } from "./helpers/script-dom.mjs";
import { fleetCapacity } from "./helpers/spend-fleet.mjs";
import { drawSpend, spendFixture } from "./helpers/spend-goldens.mjs";

// Issue #1759: on Spend, its parts, Change models and Portfolio manager, what was not read and what an agent's copy leaves out is never drawn
// as an answer. Each row is one state for one role: what the page may not say in it, and what it does say. No row holds how it looks.

const words = (markup) => parseDocument(String(markup)).getElementById("main").textContent.replace(/\s+/g, " ").trim();
const LEFT_OUT = /not in an agent's read/;
const payloadOf = (role, change) => { const p = spendFixture(); change(p); return role === "agent" ? agentReadProjection({ insights: p }, NOW).insights : p; };
const spend = (page, role, change = () => {}, more = {}) => async () => words(await drawSpend(page, { role, payload: payloadOf(role, change), ...more }));
const failed = (page, role) => async () => words(await drawSpend(page, { role, payload: new Error("ECONNREFUSED") }));
async function holds(rows) {
  for (const [what, draw, never, says] of rows) {
    const text = await draw();
    for (const wrong of [never].flat()) assert.doesNotMatch(text, wrong, what);
    for (const right of [says].flat()) assert.match(text, right, what);
  }
}
const PLAN = Object.freeze({ id: "work", vendor: "Acme", provider: "acme", models: ["*"], price: { amount: 20, currency: "USD", per: "month" }, windows: [{ per: "7d", unit: "runs", limit: 100 }] });
const RUNS = [];
const withPlan = (p) => { p.fold = foldCosts({ records: RUNS, subscriptions: [PLAN], pricing: () => null, nowMs: NOW, piAiPin: "fixture", sinceMs: NOW - 7 * 86_400_000 }); };

test("issue #1759: an agent reads that a number is not in its read, and never none, nobody or no project", async () => {
  await holds([
    ["Capacity, each machine", spend("insights-capacity", "agent", undefined, { query: "range=24h" }), [/No data ?no history here/, /No history here/, /no machine's history is here/, /all of it/], [/\d+% ?full (under )?\d/, LEFT_OUT]],
    ["Budget split, who may plan", spend("insights-budget-split", "agent"), /from nobody/, /allowed; from whom is not in an agent's read/],
    ["Budget split, the machines' envelope", spend("insights-budget-split", "agent"), [/do(es)? not say/], [/On every machine ?not in an agent's read/, /which one it has is not in an agent's read/]],
    ["Budget split, when its plan was written", spend("insights-budget-split", "agent"), /until not known/, /When, and until when, is not in an agent's read/],
    ["Budget split, the roadmap", spend("insights-budget-split", "agent"), /not known now/, LEFT_OUT],
    ["Spend, the roadmap", spend("insights", "agent"), /not known now/, LEFT_OUT],
    ["Breakdown, a repository's projects", spend("insights-breakdown", "agent"), /acme\/web ?no project/, /acme\/web ?not in an agent's read/],
    ["Breakdown, the rates", spend("insights-breakdown", "agent"), /Rates of ?not known/, /Rates of ?not in an agent's read/],
    ["Breakdown, a plan", spend("insights-breakdown", "agent", withPlan), [/\?, \$/, /Busiest \?/], [/its vendor is not in an agent's read/, /Its busiest stretch, how long is not in an agent's read/]],
    ["Spend, a limits file that does not load", spend("insights", "agent", (p) => { p.budget.scopedInvalid = "not json"; }), /not json/, /The limits file does not load/],
    ["Spend, the split not read", spend("insights", "agent", (p) => { p.allocation = { ...p.allocation, state: null, unreachable: "timeout" }; }), /no share/, /not known/],
    ["Spend, nothing read", failed("insights", "agent"), /No project is set up/, /could not be read|not read/],
    ["Budget split, nothing read", failed("insights-budget-split", "agent"), /The plans written before are shown/, /The budget split could not be read/],
  ]);
});

test("issue #1759: a person reads what was not read, and the answer where it was", async () => {
  const unread = (p) => { p.records = null; p.paid = null; p.spend = { ...p.spend, daily: null, meteredRangeRuns: 0 }; };
  const manager = (p) => { p.projects = []; p.projectsUnreadable = true; p.manager = managerOf({ triggers: [{ index: 0, id: "pm-weekly", pattern: "0 6 * * 1", portfolio: true, folder: "/srv/portfolio" }] }, { projects: undefined, operator: true }); };
  const unsplit = (over) => (p) => { p.allocation = { ...p.allocation, state: null, ...over }; };
  await holds(["operator", "viewer"].flatMap((role) => [
    [`Job sizes, ${role}`, spend("insights", role, unread), /No run [^.]*was paid/, /The run records could not be read/],
    [`no share of a newer split, ${role}`, spend("insights", role, unsplit({ stateProblem: "newer" })), /no share/, /not known/],
    [`no share, the envelope does not load, ${role}`, spend("insights", role, (p) => { p.allocation = { problem: "floors: too much", envelopeCase: "refused", hosts: [] }; }), /no share/, /not known/],
    [`no share, Valkey did not answer for the split, ${role}`, spend("insights", role, (p) => { p.allocation = { ...p.allocation, state: null, unreachable: "timeout" }; }), /no share/, /not known/],
    [`By project, the projects file does not load, ${role}`, spend("insights", role, (p) => { p.projects = []; p.projectsUnreadable = true; p.paid = { ...p.paid, project: [] }; }), /No project is set up/, /The projects file does not load, so what each project paid is not known/],
    [`nothing read, ${role}`, failed("insights", role), /No project is set up/, /could not be read|not read/],
    [`nothing read of the split, ${role}`, failed("insights-budget-split", role), /The plans written before are shown/, /could not be read/],
    [`Job sizes that were read beside costs that were not, ${role}`, spend("insights", role, (p) => { p.paid = null; }), /Job sizes ?paid runs ?The run records/, /How these add up/],
    [`no split at all, ${role}`, spend("insights", role, unsplit({})), /not in an agent/, /no share/],
  ]));
  await holds([
    ["Portfolio manager, the projects not read", spend("insights-budget-split", "operator", manager), /Paid from ?no project/, /Paid from ?not known, the projects file does not load/],
    ["Portfolio manager, in no project", spend("insights-budget-split", "operator", (p) => { manager(p); p.projectsUnreadable = undefined; p.projects = [{ id: "web", name: "Web" }]; }), /projects file does not load/, /Paid from ?no project/],
    ["the split as it is", spend("insights-budget-split", "operator"), LEFT_OUT, /allowed, from an operator and the portfolio job/],
    ["the breakdown, the projects file not read", spend("insights-breakdown", "operator", (p) => { p.projects = []; p.projectsUnreadable = true; p.repoProjects = { "github:acme/web": [null] }; }), LEFT_OUT, /acme\/web ?no project/],
    ["the breakdown as it is", spend("insights-breakdown", "operator", withPlan), LEFT_OUT, [/pi-ai fixture/, /Acme, \$20\.00/]],
    ["Capacity as it is", spend("insights-capacity", "viewer", undefined, { query: "range=24h" }), LEFT_OUT, /of the time/],
  ]);
});

test("issue #1759: an agent reads of a machine's hours what a person reads, and which machines have none here", async () => {
  const report = () => { const c = fleetCapacity({ gap: [null, 0, 0] }), [a, b, d] = c.hosts; const none = b.buckets.map((x) => ({ ...x, coveredMs: 0, busyMs: 0, fullMs: 0, peak: 0, avgMilli: null }));
    return { ...c, hosts: [a, { name: "away", fromMs: null, truncated: false, slots: b.slots, buckets: none, notShared: "it does not mirror its runs" }, { name: "bare", fromMs: null, truncated: false, slots: b.slots, buckets: none, empty: true }, d] }; };
  const page = async (role) => { const doc = parseDocument(String(await drawSpend("insights-capacity", { role, query: "range=7d", payload: payloadOf(role, (p) => { p.capacity = report(); }) }))); return (id) => doc.getElementById(id).textContent.replace(/\s+/g, " ").trim(); };
  const [agent, viewer] = [await page("agent"), await page("viewer")];
  assert.equal(agent("p-wcpc-each"), viewer("p-wcpc-each"), "each machine's share, and how often it was full");
  assert.match(agent("p-wcpc-each"), /Not known ?its history is not here/); assert.match(agent("p-wcpc-each"), /No data ?no history here/);
  assert.equal(agent("p-wcpc-who"), viewer("p-wcpc-who"));
  const line = (text, name) => text.match(new RegExp(`${name} ?[^a-z]*`))?.[0];
  assert.equal(line(agent("p-wcpc-sum"), "build3"), line(viewer("p-wcpc-sum"), "build3"), "busy, idle and without data");
  for (const part of [/Jobs at once ?average [\d.]+, peak \d+ of \d+/, /All slots busy ?[\d.]+% of the time/, /By project ?.*?h/]) assert.equal(agent("p-cap-build3").match(part)?.[0], viewer("p-cap-build3").match(part)[0]);
  assert.match(agent("p-cap-build3"), /Memory, CPU and waits ?not in an agent's read/); assert.doesNotMatch(viewer("p-cap-build3"), LEFT_OUT);
});

test("issue #1759: a machine whose history starts later, or whose full hours are not all known, says so to an agent", async () => {
  const c = fleetCapacity({ gap: [null, 0, 0] }), [, mini1, mini2] = c.hosts;
  // Four days without history: what is busy is a share of the three that have it.
  const buckets = mini1.buckets.map((b, i) => (i < 96 ? { ...b, coveredMs: 0, busyMs: 0, fullMs: 0, peak: 0, avgMilli: null } : b)), sum = (key) => buckets.reduce((n, b) => n + b[key], 0);
  c.hosts[1] = { ...mini1, buckets };
  c.hosts[2] = { ...mini2, buckets: mini2.buckets.map((b, i) => (i === 100 ? { ...b, fullMs: null } : b)) };
  const doc = parseDocument(String(await drawSpend("insights-capacity", { role: "agent", query: "range=7d", payload: payloadOf("agent", (p) => { p.capacity = c; }) })));
  const card = (id) => doc.getElementById(id).textContent.replace(/\s+/g, " ");
  assert.ok(card("p-wcpc-sum").replaceAll(" ", "").includes(`mini1${shareText(sum("busyMs"), sum("coveredMs"))}`), card("p-wcpc-sum"));
  assert.match(card("p-wcpc-sum").replaceAll(" ", ""), /mini1[\d.]+%[\d.]+%57\.1%/, "and four of the seven days have no data");
  assert.match(card("p-cap-mini2"), /All slots busy ?not known/);
});

test("issue #1759: an agent's copy has a yes that the limits file does not load, and nothing of why", () => {
  const p = spendFixture(); p.budget.scopedInvalid = "/srv/pi/limits.json: not json";
  const copy = agentReadProjection({ insights: p }, NOW).insights;
  assert.equal(copy.budget.scopedInvalid, true); assert.doesNotMatch(JSON.stringify(copy), /limits\.json/);
});

test("issue #1759: doctor's word on the models, not read, is not a doctor that names none", async () => {
  const change = (proposalsUnread) => (m) => { m.proposals = []; m.proposalsUnread = proposalsUnread; };
  for (const role of ["operator", "agent"]) {
    const page = async (unread) => words(await drawModels("models-edit", { role, change: change(unread) }));
    assert.doesNotMatch(await page(true), /Doctor names no model that should change/, role);
    assert.match(await page(true), /What doctor said could not be read/, role);
    assert.match(await page(false), /Doctor names no model that should change/, role);
  }
  assert.equal(modelsForAgent({ proposalsUnread: true }).proposalsUnread, true);
  assert.equal("proposalsUnread" in modelsForAgent({ proposalsUnread: false }), false, "no word of it where it was read");
});
