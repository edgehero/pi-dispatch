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
import { makeHostSecrets } from "../src/console/host-secrets.mjs";
import { HOST_SETTING_ACTIONS } from "../src/console/host-settings.mjs";
import { MACHINE_ACTIONS } from "../src/console/machine-actions.mjs";
import { pausedCloseLines } from "../src/console/paused-close.mjs";
import { makeHostRequestsClient } from "../src/host-requests-client.mjs";
import { makePrivateInputs } from "../src/private-inputs.mjs";
import { HELD_ELSEWHERE, holding } from "./helpers/ask-rules.mjs";

/** The acts whose words were held to the rules of a preview (issue #1706). */
const held = new Set();

const D = "a".repeat(64);
const act = (name) => holding([...DISK_ACTIONS, ...HOST_SETTING_ACTIONS, ...HOST_ACTIONS, ...MACHINE_ACTIONS, ...FLEET_UPGRADE_ACTIONS].find((a) => a.name === name), held);
const id = (x) => `sha256:${x.repeat(64)}`;
const CLEAN = { running: false, images: [], more: 0, sandboxes: 0, kept: [], unread: [], usage: null, volumes: [], cacheHours: 72 };
function world({ plan, apply = () => ({ state: "applied", reason: "ready" }), row = { name: "mini1", jobs: [] }, held = false }) {
  const asked = [];
  return { asked, ctx: { session: { name: "ann" }, now: () => 5_000, a: { hostRequests: { rowOf: async () => row, diskHeld: async () => held, askHost: async (req) => { asked.push(req); return req.phase === "plan" ? plan(req) : apply(req); } } } } };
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

test("a clean-up is a danger confirm, sent with the digest its preview showed; on a machine held for its disk it says what starts by itself", async () => {
  const plan = () => ({ state: "planned", reason: "ready", digest: D, plan: { ...CLEAN, sandboxes: 1 } });
  const lines = async (held) => (await act("host-disk-clean").preview({ host: "mini1" }, world({ plan, held }).ctx)).summary.join("\n");
  assert.match(await lines(true), /\nNo new job starts there now\. Once there is room, the jobs that wait start by themselves, paid ones too\.\n/);
  assert.doesNotMatch(await lines(true), /Jobs go on meanwhile/);
  assert.match(await lines(false), /\nJobs go on meanwhile\.\n/);
  assert.match(await lines(null), /\nJobs that run go on\. Whether the machine starts new ones now could not be read: [^\n]*paid ones too\.\n/);
  // A pull of the job image says the same of the jobs there: it can be what ends the hold.
  const pull = async (held) => (await act("host-image-pull").preview({ host: "mini1", release: "5.8.1" }, world({ plan: () => ({ state: "planned", reason: "ready", digest: D, plan: { release: "5.8.1", present: false, venues: ["docker"], repoint: false, last: null } }), held }).ctx)).summary.join("\n");
  assert.match(await pull(true), /a few GB of disk\. No new job starts there now\. Once there is room, the jobs that wait start by themselves, paid ones too\./);
  assert.match(await pull(false), /a few GB of disk\. Jobs go on meanwhile\./);
  assert.match(await pull(null), /Whether the machine starts new ones now could not be read/);
  const w = world({ plan });
  const out = await act("host-disk-clean").preview({ host: "mini1" }, w.ctx);
  assert.equal(out.danger, true);
  assert.deepEqual(await act("host-disk-clean").apply({ payload: out.payload }, w.ctx), { ok: true, state: "applied", host: "mini1" });
  assert.deepEqual(w.asked.map((r) => [r.op, r.phase, r.expected ?? null]), [["disk-clean", "plan", null], ["disk-clean", "apply", D]]);
  // Off the machine's own record: one that does not read, or that it does not publish, is not known, and never a machine that is not held.
  const held = async (readDisk) => makeHostRequestsClient({ queueFor: () => null, readRow: async () => null, ...(readDisk ? { readDisk } : {}) }).diskHeld("mini1");
  assert.deepEqual([await held(async () => ({ hold: { cause: "disk" } })), await held(async () => ({ hold: null })), await held(async () => null), await held(async () => { throw new Error("ECONNREFUSED"); }), await held(null)], [true, false, null, null, null]);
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
    upgrade: { packages: [{ name: "@edgehero/pi-dispatch", from: "5.8.1", to: "5.9.0" }], pi: null, undo: false, jobs: 0, deadlineMin: 30, receiver: "none", console: false, latest: null, last: null, stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 } },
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
  // A setting and a secret of its .env: where the write restarts the worker, and nowhere else.
  const waits = { row: { name: "mini1", jobs: [job(1, true)] } };
  const envPlan = (restart) => ({ key: "PI_EGRESS", before: { set: false }, after: { set: true, value: "1" }, widens: false, restart: { deadlineMin: 30, manager: "systemd", ...restart }, jobs: [], jobsMore: 0 });
  const written = async (name, restart) => {
    const { ctx } = world({ plan: () => ({ state: "planned", reason: "ready", digest: D, plan: envPlan(restart) }), row: waits });
    const out = await act(name).preview({ host: "mini1", key: "PI_EGRESS", ...(name === "host-env-set" ? { value: "1" } : {}), restart: restart.mode === "live" ? "drained" : restart.mode }, ctx);
    assert.ok(out.summary, `${name}: ${out.refusal}`);
    return out.summary.join("\n");
  };
  const secret = async (restart) => {
    const session = { id: "s1", name: "ann", role: "operator" };
    const { ctx } = world({ plan: () => ({ state: "planned", reason: "ready", digest: D, sealKeyId: "0123456789abcdef", plan: { ...envPlan(restart), key: "GITLAB_TOKEN", secret: true, mode: "replace" } }), row: waits });
    const svc = makeHostSecrets({ hostRequests: ctx.a.hostRequests, privateInputs: makePrivateInputs({ now: () => 5_000 }), isAuthorized: () => true, now: () => 5_000 });
    const out = await svc.preview("host-secret-replace", { host: "mini1", key: "GITLAB_TOKEN", value: "x", restart: restart.mode }, { session });
    assert.ok(out.summary, out.refusal);
    return out.summary.join("\n");
  };
  for (const ask of [(r) => written("host-env-set", r), (r) => written("host-env-unset", r), secret]) {
    for (const mode of ["drained", "now"]) assert.match(await ask({ mode, services: ["receiver", "worker"] }), /\n1 sandbox waits there for an answer\. This closes it\. Its question stays open/, `${ask} ${mode}`);
    for (const restart of [{ mode: "later", services: ["worker"] }, { mode: "now", services: ["receiver"] }]) assert.doesNotMatch(await ask(restart), /for an answer/, `${ask} ${restart.mode}: the worker goes on`);
  }
  assert.doesNotMatch(await written("host-env-set", { mode: "live", services: [] }), /for an answer/);
  assert.match(pausedCloseLines([{ jobs: [job(1, true)], jobsMore: 3 }], "there")[0], /^At least 1 sandbox waits/, "a list cut short may hold more");
  assert.match(pausedCloseLines([{ jobs: "{broken" }], "there")[0], /could not be read/);
  // The fleet's upgrade counts them over every machine it restarts, and says it where one was not read.
  const rows = [{ name: "a", version: "5.8.1", jobs: [job(1, true)] }, { name: "b", version: "5.8.1", jobs: [job(2, true)] }];
  const svc = { version: "5.9.0", self: () => null, consoleManaged: () => true, read: async () => ({ record: null }), rows: async () => rows, counts: async () => [], changing: async () => [], planWithStores: async () => ({ state: "planned", plan: PLANS.upgrade }), planImage: async () => null };
  const up = await act("fleet-upgrade-start").preview({ version: "5.9.0" }, { session: { name: "ann" }, a: { fleetUpgrade: svc } });
  assert.ok(up.summary.includes("2 sandboxes wait on them for an answer. This closes them. Their questions stay open, and an answer then starts a new run."), up.refusal ?? up.summary.join("\n"));
  // Go on says it of the machines it still restarts, and Put back of the one it takes: never of one that runs that release already.
  const machine = (name, over) => ({ name, from: "5.8.1", own: false, podman: false, reads: null, stores: null, failing: [], state: "waiting", step: "image", asked: null, back: false, lateImage: false, passed: [], notes: [], ...over });
  const upgradeSaid = async (name, machines, { live = rows, ...body } = {}) => {
    const record = { v: 1, id: "f".repeat(32), to: "5.9.0", by: "ann", at: 1, rev: 1, state: "stopped", phase: "machines", reason: "asked", tries: 0, pausedBefore: [], waits: null, resumedAt: null, endedAt: null, machines };
    const out = await act(name).preview(body, { now: () => 5, session: { name: "ann" }, a: { fleetUpgrade: { ...svc, rows: async () => live, read: async () => ({ record }) } } });
    assert.ok(out.summary, out.refusal);
    return out.summary.join("\n");
  };
  const at = (name, version) => ({ name, version, jobs: [job(name, true)] });
  const goOn = (machines, live) => upgradeSaid("fleet-upgrade-go-on", machines, { live });
  assert.match(await goOn([machine("a"), machine("b", { state: "going", step: "worker" })], rows), /\n2 sandboxes wait on a, b for an answer\. This closes them\. Their questions stay open/);
  assert.match(await goOn([machine("a", { state: "done", step: "doctor" }), machine("b", { state: "going", step: "worker" })], rows), /\n1 sandbox waits on b for an answer\. This closes it/, "a machine that is done is not restarted");
  assert.match(await goOn([machine("a", { state: "going", back: true }), machine("b")], [at("a", "5.9.0"), at("b", "5.8.1")]), /\n1 sandbox waits on a for an answer/, "a machine that goes back is finished alone");
  assert.match(await goOn([machine("a", { state: "going", step: "late-image", lateImage: true })], [at("a", "5.9.0")]), /\n1 sandbox waits on a for an answer/, "the late image restarts it once more");
  for (const step of ["worker", "units", "console", "doctor"]) assert.doesNotMatch(await goOn([machine("a", { state: "going", step })], [at("a", "5.9.0")]), /for an answer/, `${step}: it runs the release already`);
  for (const step of ["units", "console", "doctor"]) assert.doesNotMatch(await goOn([machine("a", { state: "going", step })], null), /for an answer/, `${step}: past its restart, read or not`);
  for (const live of [null, []]) assert.match(await goOn([machine("a")], live), /\nWhether a sandbox waits on a for an answer could not be read/, "a machine that was not read is never none");
  const back = (live) => upgradeSaid("fleet-upgrade-back", [machine("a", { state: "done", step: "doctor", stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 } })], { live, host: "a" });
  assert.match(await back([at("a", "5.9.0")]), /\n1 sandbox waits there for an answer\. This closes it\. Its question stays open/);
  assert.doesNotMatch(await back([at("a", "5.8.1")]), /for an answer/, "it runs its old release already, so only its image goes back");
});

test("the machine with the queue does not go back to a release that forgets the machines' own passwords while one needs its own", async () => {
  const stores = { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 };
  const back = async ({ from = "5.9.0", needs = { names: [] }, live = [{ name: "a", version: "5.10.0", jobs: [] }, { name: "b", version: "5.10.0", jobs: [], valkeyUser: "machine-0a1b2c3d" }] } = {}) => {
    const record = { v: 1, id: "f".repeat(32), to: "5.10.0", by: "ann", at: 1, rev: 1, state: "stopped", phase: "machines", reason: "asked", tries: 0, pausedBefore: [], waits: null, resumedAt: null, endedAt: null, machines: [{ name: "a", from, state: "done", step: "doctor", stores }, { name: "b", from, state: "done", step: "doctor", stores }] };
    return FLEET_UPGRADE_ACTIONS.find((a) => a.name === "fleet-upgrade-back").preview({ host: "a" }, { now: () => 5, session: { name: "ann" }, a: {
      joinLines: { needs: ({ host, rows }) => { assert.deepEqual([host, rows], ["a", live]); return needs; } },
      fleetUpgrade: { rows: async () => live, read: async () => ({ record }), self: () => "a", changing: async () => [], planWithStores: async () => ({ state: "planned", plan: { stores } }) },
    } });
  };
  assert.match((await back({ needs: { names: ["b"] } })).refusal, /^a has the queue, and b has a password of its own there\. 5\.9\.0 does not know it, and shuts it out/);
  assert.match((await back({ needs: { names: ["b", "c"] } })).refusal, /b and c have passwords of their own there/);
  assert.match((await back({ needs: { unread: true } })).refusal, /could not be read/);
  assert.equal((await back({ needs: { names: ["b"] }, from: "5.10.0" })).refusal, undefined, "a release that knows them");
  assert.equal((await back()).refusal, undefined, "nobody needs one");
  assert.match((await back({ needs: null })).summary.join("\n"), /b has a password of its own for the queue\. If a is the machine with the queue, give it the shared one first/, "a console elsewhere cannot look");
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

test("every act this file is named for had its words held to the rules of a preview (#1706)", () => {
  assert.deepEqual(HELD_ELSEWHERE["disk-actions.test.mjs"].filter((name) => !held.has(name)), []);
});
