import assert from "node:assert/strict";
import { test } from "node:test";
import { noStepKeyFor } from "@edgehero/pi-dispatch/no-step";
import { makeProgress, progressKeyFor, serializeProgress } from "@edgehero/pi-dispatch/run-progress";
import { agentReadProjection } from "../src/agent-read.mjs";
import { noStepLine, readProgress } from "../src/read-model.mjs";
import { runLiveProgress } from "../src/console/panels/run-live.mjs";
import { runResources } from "../src/console/panels/run.mjs";
import { runEndedOutcome } from "../src/console/panels/run-ended.mjs";
import { runOut } from "../src/console/panels/run-calm.mjs";
import { sayOf, tasksBoard } from "../src/console/panels/tasks.mjs";
import { taskBeside } from "../src/console/panels/tasks-calm.mjs";
import { NOW } from "../../launch/fixture-deployment.mjs";
import { LIVE_WORLDS, livePanels } from "./helpers/run-live-goldens.mjs";

// Issue #1634: a job at work that has taken no step for an hour is said, with what keeps it going, on its run page and its
// task. It is told, not asked: nothing of it is in Needs you, and nothing stops the job.

const AT = Date.UTC(2026, 11, 27, 10);
const MIN = 60_000;
const LINE = "No step for 2 h 10 min. Kept alive by network traffic.";
const snapshot = (over = {}) => serializeProgress({ ...makeProgress({ jobId: "gh-1", now: () => AT - 200 * MIN }).snapshot(), updatedAt: AT - 1_000, commentId: null, ...over });
const value = (over = {}) => JSON.stringify({ v: 1, since: AT - 130 * MIN, by: ["network"], ...over });
const read = (noStep, over = {}) => readProgress({ get: async (key) => {
  if (key === progressKeyFor("gh-1")) return snapshot(over);
  if (key !== noStepKeyFor("gh-1")) return null;
  if (noStep instanceof Error) throw noStep;
  return noStep;
} }, "gh-1");
const view = (data, role = "operator") => ({ role, query: { id: "gh-1" }, readOnly: false, env: {}, now: AT, data });

test("issue #1634: a run at work says how long it has taken no step and what keeps it going, the same for a viewer", async () => {
  const progress = await read(value());
  assert.deepEqual(progress.noStep, { since: AT - 130 * MIN, by: ["network"] });
  assert.equal(noStepLine(progress, AT), LINE);
  for (const role of ["operator", "viewer"]) assert.ok(String(runLiveProgress(view({ progress }, role))).includes(LINE), role);
  assert.ok(String(runLiveProgress(view({ progress: await read(value({ by: undefined })) }))).includes("No step for 2 h 10 min.</"), "an image that does not say what keeps it going");
});

test("issue #1634: nothing is said without the key, with one that is not the contract's or did not answer, of a run that ended, or of one whose worker went silent", async () => {
  for (const [noStep, over] of [[null], ["not a value"], [new Error("down")], [value(), { ended: true, outcome: "completed" }]]) {
    const progress = await read(noStep, over);
    assert.equal("noStep" in progress, false, String(noStep));
    assert.equal(progress.v, 1, "and the progress itself is read as ever");
    assert.equal(noStepLine(progress, AT), null);
  }
  // An earlier attempt's, whose worker died: this one began after it.
  assert.equal("noStep" in (await read(value({ since: AT - 260 * MIN }))), false);
  const silent = await read(value(), { updatedAt: AT - 60 * MIN });
  assert.doesNotMatch(String(runLiveProgress(view({ progress: silent }))), /No step for/);
  assert.equal(noStepLine(null, AT), null);
  assert.equal(noStepLine({ absent: true }, AT), null);
});

test("issue #1634: a run that waits for a person is not one without a step, whatever its key still says", async () => {
  for (const [id, said] of [["working", true], ["paused", false], ["waking", false]]) {
    const made = LIVE_WORLDS[id](), before = made.fleet.progress;
    const panels = await livePanels({ ...made, fleet: { ...made.fleet, progress: async () => ({ ...(await before()), noStep: { since: NOW - 130 * MIN, by: ["network"] } }) } });
    assert.equal(panels["p-wrl-progress"].includes(LINE), said, id);
  }
});

test("issue #1634: the task says it on its card, in its row and in its panel, under what it does now", async () => {
  const progress = await read(value());
  const card = { item: "github:acme/web#520", lane: "work", since: AT - 200 * MIN, project: "web", type: "issue", pr: null, checks: null, review: null, gate: null, last: null, spentMicros: null, jobs: ["gh-1"], waits: [], asks: [] };
  const data = { snapshot: { active: [], parked: [], work: { read: "whole", lanes: {}, cards: { work: [card] } } }, taskProgress: { "gh-1": progress } };
  for (const role of ["operator", "viewer"]) {
    const said = sayOf(card, view(data, role));
    assert.equal(String(said.under), LINE, `${role}: its row`);
    assert.ok(String(said.prog).includes(LINE), `${role}: its card`);
    assert.ok(String(taskBeside({ ...view(data, role), query: { open: card.item } })).includes(LINE), `${role}: its panel`);
  }
  const phased = { ...progress, phase: { index: 1, done: null, total: null }, phases: ["Read", "Fix"] };
  assert.equal(String(sayOf(card, view({ ...data, taskProgress: { "gh-1": phased } })).under), `phase 2 of 2. ${LINE}`);
  const plain = sayOf(card, view({ ...data, taskProgress: { "gh-1": { ...progress, noStep: undefined } } }));
  assert.deepEqual([plain.under, plain.prog], [null, null]);
  assert.doesNotMatch(String(tasksBoard(view({ snapshot: data.snapshot }))), /No step for/);
});

test("issue #1634: an ended run says what its last activity was, where its record does", () => {
  const record = (limits) => ({ jobId: "gh-1", outcome: "policy", reason: "idle", kind: "github", target: "acme/web#520", flow: "fix", startedAt: new Date(AT - 200 * MIN).toISOString(), endedAt: new Date(AT).toISOString(), limits: { idleMinutes: 20, stallMinutes: 0, maxMinutes: null, basis: "activity", lastActivityAt: new Date(AT - 2 * MIN).toISOString(), ...limits } });
  const out = (limits) => String(runResources(view({ run: { record: record(limits) } })));
  assert.match(out({ keptAliveBy: ["cpu", "network"] }), /Kept alive by.*?processor use in the background and network traffic</);
  assert.doesNotMatch(out({}), /network traffic|undefined/);
});

test("issue #1634: an agent's copy of a page says it too, in the closed words alone", async () => {
  const progress = { ...(await read(value())), noStep: { since: AT - 130 * MIN, by: ["network", "a word of its own"] } };
  assert.equal(noStepLine(agentReadProjection(progress, "progress"), AT), LINE);
  assert.equal(noStepLine(agentReadProjection({ "gh-1": progress }, "taskProgress")["gh-1"], AT), LINE);
  assert.deepEqual(agentReadProjection({ limits: { keptAliveBy: ["cpu", "nope"] } }, "record").limits, { keptAliveBy: ["cpu"] });
});

test("issue #1850: a run its idle limit ended says what it waited on, in both places that say why it ended and in an agent's copy", () => {
  const record = (limits) => ({ jobId: "gh-1", outcome: "policy", reason: "idle", kind: "github", target: "acme/web#520", flow: "fix", startedAt: new Date(AT - 200 * MIN).toISOString(), endedAt: new Date(AT).toISOString(), exitCode: 2, limits: { idleMinutes: 20, stallMinutes: 0, maxMinutes: null, basis: "activity", ...limits } });
  const hung = { tools: ["bash"], openS: 1200, programs: [["cat", "fifo"]] };
  const says = /The open tool was <span class="code">bash<\/span>, for 20 min\. <span class="code">cat<\/span> waited on a named pipe with nothing at its other end\./;
  for (const panel of [runEndedOutcome, runOut]) for (const role of ["operator", "viewer"]) {
    assert.match(String(panel(view({ run: { record: record({ hung }) } }, role))), says, `${panel.name} ${role}`);
    assert.doesNotMatch(String(panel(view({ run: { record: record({}) } }, role))), /open tool|No tool was open|undefined/, "an image that does not say");
  }
  assert.deepEqual(agentReadProjection({ limits: { hung: { ...hung, programs: [["cat", "fifo"], ["acme-secret", "x"]] } } }, "record").limits, { hung: { ...hung, programs: [["cat", "fifo"], ["other", "sleeping"]] } });
});

test("issue #1850: a run that went on after a call was ended for it says so, done or not", () => {
  const ended = { tools: ["bash"], openS: 1200, programs: [["grep", "fifo"]] };
  const record = (over) => ({ jobId: "gh-1", outcome: "completed", kind: "github", target: "acme/web#520", flow: "fix", startedAt: new Date(AT - 200 * MIN).toISOString(), endedAt: new Date(AT).toISOString(), exitCode: 0, limits: { idleMinutes: 20, stallMinutes: 0, maxMinutes: null, basis: "activity", ended }, ...over });
  const says = /so <span class="code">bash<\/span> was stopped after 20 min and the run went on\. <span class="code">grep<\/span> waited on a named pipe with nothing at its other end\./;
  const page = (panel, r) => String(panel(view({ run: { record: r } })));
  assert.match(page(runEndedOutcome, record()), says);
  assert.match(page(runOut, record()), /A hung call was stopped.*?<span class="code">grep<\/span> waited on a named pipe with nothing at its other end/s);
  for (const panel of [runEndedOutcome, runOut]) assert.match(page(panel, record({ outcome: "failed", reason: "cost-cap", exitCode: 3 })), says, panel.name);
  for (const panel of [runEndedOutcome, runOut]) assert.doesNotMatch(page(panel, record({ limits: null })), /call was stopped|went on|undefined/);
  assert.deepEqual(agentReadProjection({ limits: { ended } }, "record").limits, { ended });
});
