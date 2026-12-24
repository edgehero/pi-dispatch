/**
 * What a person asks of a machine about its own disk (issue #1422), and what stopping a worker closes (issue #1567): the preview's words,
 * a change of ticks in both directions, what an answer that never came is, and the images this console keeps for ten minutes.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { hostRequestsQueueName } from "@edgehero/pi-dispatch/host-requests";
import { DISK_UNREAD, HOST_LIMITS } from "@edgehero/pi-dispatch/setup-contract";
import { DISK_ACTIONS, cleanLines, diskReasonWords } from "../src/console/disk-actions.mjs";
import { FLEET_UPGRADE_ACTIONS } from "../src/console/fleet-upgrade-actions.mjs";
import { HOST_ACTIONS } from "../src/console/host-actions.mjs";
import { MACHINE_ACTIONS } from "../src/console/machine-actions.mjs";
import { pausedCloseLines } from "../src/console/paused-close.mjs";
import { makeHostRequestsClient } from "../src/host-requests-client.mjs";

const D = "a".repeat(64);
const act = (name) => [...DISK_ACTIONS, ...HOST_ACTIONS, ...MACHINE_ACTIONS, ...FLEET_UPGRADE_ACTIONS].find((a) => a.name === name);
const id = (x) => `sha256:${x.repeat(64)}`;
const CLEAN = { running: false, images: [], more: 0, sandboxes: 0, kept: [], unread: [], usage: null, volumes: [], cacheHours: 72 };
function world({ plan, apply = () => ({ state: "applied", reason: "ready" }), row = { name: "mini1", jobs: [] } }) {
  const asked = [];
  return { asked, ctx: { session: { name: "ann" }, now: () => 5_000, a: { hostRequests: { rowOf: async () => row, askHost: async (req) => { asked.push(req); return req.phase === "plan" ? plan(req) : apply(req); } } } } };
}

test("a clean-up says what goes, and a part that did not read is a part that does not go", () => {
  const said = (plan) => cleanLines("mini1", { ...CLEAN, ...plan }).join("\n");
  const image = (n) => ({ id: id(String(n % 10)), tags: [`acme/job:${n}`], family: null, release: null });
  assert.match(said({ images: Array.from({ length: 10 }, (_, i) => image(i)), more: 4 }), /14 job images go: acme\/job:0, [^\n]*acme\/job:7 and 6 more\./);
  assert.match(said({ images: [{ ...image(1), tags: [] }], sandboxes: 1 }), /1 job image goes: 1{12}\.\n1 kept sandbox goes, also where its time is not over yet\. Nobody can open it after this/);
  assert.match(said({}), /No job image goes: each one is still named or in use[^]*No kept sandbox goes\./);
  assert.match(said({ sandboxes: null, unread: ["triggers", "questions"] }), /No job image goes: the triggers file is missing or does not read[^\n]*\nNo kept sandbox goes: whether a question is open on one could not be read\./);
  for (const part of DISK_UNREAD) assert.doesNotMatch(said({ unread: [part] }), /undefined|null/, part);
});

test("a clean-up that runs, one with nothing to do and a machine that cannot are said, and none is a preview", async () => {
  const at = (got) => act("host-disk-clean").preview({ host: "mini1" }, world({ plan: () => got }).ctx);
  assert.match((await at({ state: "planned", digest: D, plan: { ...CLEAN, running: true } })).unchanged, /going on mini1 already/);
  assert.match((await at({ state: "unchanged", reason: "nothing-to-remove", plan: CLEAN })).unchanged, /nothing on mini1 that pi-dispatch may remove/);
  assert.match((await at({ state: "refused", reason: "invalid-request", version: "5.8.1" })).refusal, /version 5\.8\.1\) is from before a machine cleaned up its own disk: upgrade it first/);
  assert.equal((await at({ state: "refused", reason: "host-did-not-answer" })).status, 504);
  assert.match((await at({ state: "refused", reason: "images-unread" })).refusal, /did not answer/);
  for (const op of ["disk-clean", "image-adopt"]) assert.doesNotMatch(diskReasonWords("host-takes-no-requests", { host: "mini1", version: null, op }), /undefined/);
});

test("the ticks sent are the change alone: what somebody else ticked, and what the page never showed, is left as it is", async () => {
  const plan = (req) => ({ state: "planned", reason: "ready", digest: D, plan: { adopted: req.input.adopted, images: req.input.ids.map((x) => ({ id: x, tags: [], family: null })), candidates: [], more: 0 } });
  const w = world({ plan });
  const out = await act("host-image-adopt").preview({ host: "mini1", ids: [id("a"), id("b")], was: [id("a"), id("c")] }, w.ctx);
  assert.deepEqual(w.asked.map((r) => r.input), [{ ids: [id("b")], adopted: true }, { ids: [id("c")], adopted: false }]);
  assert.deepEqual(await act("host-image-adopt").apply({ payload: out.payload }, w.ctx), { ok: true, state: "applied", host: "mini1" });
  assert.deepEqual(await act("host-image-adopt").preview({ host: "mini1", ids: [id("a")], was: [id("a")] }, w.ctx), { unchanged: "No tick was changed." });
  assert.equal((await act("host-image-adopt").preview({ host: "mini1", ids: ["acme/job:1"] }, w.ctx)).status, 400);
  assert.equal((await act("host-image-adopt").preview({ host: "mini1", ids: Array.from({ length: 33 }, (_, i) => `sha256:${i.toString(16).padStart(64, "0")}`) }, w.ctx)).status, 400);
  // The first half landed and the second did not: said as that, never as nothing.
  const half = world({ plan, apply: (req) => (req.input.adopted ? { state: "applied" } : { state: "refused", reason: "image-gone" }) });
  assert.deepEqual(await act("host-image-adopt").apply({ payload: out.payload }, half.ctx), { invalid: "The images you ticked are ticked now. The ones you unticked are not changed: One of these images is not on mini1 any more. Show its images again.", partial: true });
  const never = world({ plan, apply: () => ({ state: "refused", reason: "host-did-not-answer", withdrawn: true }) });
  assert.deepEqual(await act("host-image-adopt").apply({ payload: out.payload }, never.ctx), { invalid: "mini1's worker did not take the request, so it was taken back. Nothing was done." });
});

test("every action that stops a worker says how many sandboxes that wait it closes, and that their questions stay open", async () => {
  const job = (n, w) => ({ id: `gh-${n}`, p: null, m: 4096, c: 200, at: 1, ...(w ? { w: 1 } : {}) });
  const PLANS = {
    "worker-restart": { mode: "drained", deadlineMin: 30, exitCode: 75, manager: "systemd", jobs: [], jobsMore: 0 },
    rename: { to: "attic", bound: [], automations: 0, receiver: "none", console: false, manager: "systemd" },
    retire: { jobs: "none", deadlineMin: 30, bound: [], proxies: [], timer: false, receiver: false, console: false, manager: "systemd", failed: 0 },
    upgrade: { packages: [{ name: "@edgehero/pi-dispatch", from: "5.8.1", to: "5.9.0" }], pi: null, undo: false, jobs: 0, deadlineMin: 30, receiver: "none", console: false, latest: null, last: null, stores: null },
  };
  const BODIES = { "host-restart": { host: "mini1" }, "host-rename": { host: "mini1", to: "attic" }, "host-retire": { host: "mini1" }, "host-upgrade": { host: "mini1", version: "5.9.0" } };
  const said = async (name, row) => {
    const out = await act(name).preview(BODIES[name], world({ plan: (req) => ({ state: "planned", reason: "ready", digest: D, plan: PLANS[req.op] }), row }).ctx);
    assert.ok(out.summary, `${name}: ${out.refusal}`);
    return out.summary.join("\n");
  };
  for (const name of Object.keys(BODIES)) {
    assert.match(await said(name, { row: { name: "mini1", jobs: [job(1, true), job(2, false), job(3, true)] } }), /\n2 sandboxes wait there for an answer\. This closes them\. Their questions stay open, and an answer then starts a new run\./, name);
    assert.match(await said(name, { row: { name: "mini1", jobs: [job(1, true)] } }), /\n1 sandbox waits there for an answer\. This closes it\. Its question stays open/, name);
    assert.doesNotMatch(await said(name, { row: { name: "mini1", jobs: [job(2, false)] } }), /for an answer/, `${name}: none waits`);
    assert.match(await said(name, { unread: true }), /Whether a sandbox waits there for an answer could not be read/, `${name}: a row that was not read is never none`);
  }
  assert.match(pausedCloseLines([{ jobs: [job(1, true)], jobsMore: 3 }], "there")[0], /^At least 1 sandbox waits/, "a list cut short may hold more");
  assert.match(pausedCloseLines([{ jobs: "{broken" }], "there")[0], /could not be read/);
  // The fleet's upgrade counts them over every machine it restarts, and says it where one was not read.
  const rows = [{ name: "a", version: "5.8.1", jobs: [job(1, true)] }, { name: "b", version: "5.8.1", jobs: [job(2, true)] }];
  const svc = { version: "5.9.0", self: () => null, consoleManaged: () => true, read: async () => ({ record: null }), rows: async () => rows, counts: async () => [], changing: async () => [], planWithStores: async () => ({ state: "planned", plan: PLANS.upgrade }), planImage: async () => null };
  const up = await act("fleet-upgrade-start").preview({ version: "5.9.0" }, { session: { name: "ann" }, a: { fleetUpgrade: svc } });
  assert.ok(up.summary.includes("2 sandboxes wait on them for an answer. This closes them. Their questions stay open, and an answer then starts a new run."), up.refusal ?? up.summary.join("\n"));
});

test("the images of a machine are kept ten minutes as it named them, a tick that landed is on them, and a row is read or said as not read", async () => {
  let at = 1_000_000, read = { row: { name: "mini1", version: "5.9.0", hostRequests: 1 } };
  const candidates = [{ id: id("a"), tags: ["acme/job:1"], family: null, adopted: false }];
  const jobs = new Map();
  const queue = { name: hostRequestsQueueName("mini1"), client: Promise.resolve({ set: async () => "OK", del: async () => 1, eval: async () => 1 }), getJob: async (x) => jobs.get(x), add: async (_n, data, { jobId }) => { jobs.set(jobId, { id: jobId, data, getState: async () => "completed" }); } };
  const answers = { plan: { state: "unchanged", reason: "ready", plan: { adopted: true, images: [], candidates, more: 0 } }, apply: { state: "applied", reason: "ready", effects: ["write-image-list"] } };
  const client = makeHostRequestsClient({
    queueFor: () => queue, readRow: async () => read, now: () => at, sleep: async () => { at += 50; },
  });
  // Its worker's answer, as the queue keeps it.
  const add = queue.add;
  queue.add = async (n, data, o) => { await add(n, data, o); jobs.get(o.jobId).returnvalue = { version: 1, id: o.jobId, op: data.op, phase: data.phase, ...answers[data.phase] }; };
  assert.equal(client.images("mini1"), null);
  const got = await client.askHost({ host: "mini1", op: "image-adopt", phase: "plan", input: { ids: [], adopted: true }, by: "ann" });
  assert.equal(got.state, "unchanged", JSON.stringify(got));
  assert.deepEqual(client.images("mini1").images, candidates);
  await client.askHost({ host: "mini1", op: "image-adopt", phase: "apply", input: { ids: [id("a")], adopted: true }, expected: D, by: "ann" });
  assert.equal(client.images("mini1").images[0].adopted, true, "the tick is on the list without asking again");
  at += HOST_LIMITS.requestTtlMs * 6;
  assert.equal(client.images("mini1"), null, "past ten minutes it is asked again");
  assert.deepEqual(await client.rowOf("mini1"), { row: read.row });
  read = { row: null };
  assert.deepEqual(await client.rowOf("mini1"), { row: null });
  for (read of [{ unread: true }, { unreachable: true }, null]) assert.deepEqual(await client.rowOf("mini1"), { unread: true });
});
