/**
 * What a person asks of a machine about itself (issue #1361, `REQ-OPERATOR-CONSOLE-ACTIONS`): the preview's words, the Confirm each
 * apply carries, and what a refusal says to do.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MACHINE_BOUND, hostInputOf } from "@edgehero/pi-dispatch/setup-contract";
import { MACHINE_ACTIONS, MACHINE_ACTION_OPS, boundLines, machineReasonWords } from "../src/console/machine-actions.mjs";
import { FLEET_UPGRADE_ACTIONS } from "../src/console/fleet-upgrade-actions.mjs";
import { newFleetUpgrade } from "../src/fleet-upgrade.mjs";

const D = "a".repeat(64);
const act = (name) => MACHINE_ACTIONS.find((a) => a.name === name);
const PLANS = {
  rename: { to: "attic", bound: [], automations: 1, receiver: "restart", console: true, manager: "systemd" },
  retire: { jobs: "move", deadlineMin: 30, bound: [{ what: "running", count: 1, names: ["gh-1"] }, { what: "queued", count: 2, names: ["gh-2", "gh-3"] }], proxies: ["docker"], timer: true, receiver: true, console: false, manager: "systemd", failed: 3 },
  "image-pull": { release: "5.9.0", venues: ["docker"], present: false, setting: { kind: "custom", value: "acme/job:1" }, repoint: false, running: false, last: null },
  "proxy-reload": { proxies: ["docker"] },
  "proxy-rules": { proxies: ["docker"], own: 2, added: 3, removed: 1, jobs: [{ id: "gh-1", ageSec: 90 }], jobsMore: 0 },
  "service-log": { service: "worker", source: "journal", shown: null },
  "venue-check": { venue: "podman", running: false, boundSec: 300, last: null },
  "metrics-timer": { before: { on: false, everyMin: null }, after: { on: true, everyMin: 5 }, manager: "systemd" },
};
const BODIES = {
  "host-rename": { host: "mini1", to: "attic" }, "host-retire": { host: "mini1", jobs: "move", deadlineMin: "30" }, "host-image-pull": { host: "mini1", release: "5.9.0" }, "host-proxy-reload": { host: "mini1" }, "host-proxy-rules": { host: "mini1" },
  "host-log-read": { host: "mini1" }, "host-venue-check": { host: "mini1", venue: "podman" }, "host-metrics-timer": { host: "mini1", on: "1", everyMin: "5" },
};
function world({ plan = (op) => ({ state: "planned", reason: "ready", digest: D, plan: PLANS[op] }), apply = () => ({ state: "applied", reason: "ready" }) } = {}) {
  const asked = [];
  return { asked, ctx: { session: { name: "ann" }, now: () => 5_000, a: { hostRequests: { askHost: async (req) => { asked.push(req); return req.phase === "plan" ? plan(req.op) : apply(req.op); } } } } };
}

test("each apply carries the Confirm made at that moment for that machine, and no preview does", async () => {
  for (const [name, op] of Object.entries(MACHINE_ACTION_OPS)) {
    const w = world();
    const out = await act(name).preview(BODIES[name], w.ctx);
    assert.equal(out.refusal, undefined, `${name}: ${out.refusal}`);
    assert.deepEqual(await act(name).apply({ payload: out.payload }, w.ctx), { ok: true, state: "applied", host: "mini1", op });
    const [planned, applied] = w.asked;
    assert.equal(planned.input.confirm, undefined, name);
    assert.deepEqual([applied.op, applied.phase, applied.expected, applied.by, applied.input.confirm], [op, "apply", D, "ann", { at: 5_000, name: "mini1" }]);
    assert.ok(hostInputOf(op, applied.input), `${name}: the worker's contract takes it`);
    assert.ok(hostInputOf(op, planned.input), name);
  }
});

test("a preview says what is cut, moved, left and not undone", async () => {
  const said = async (name) => (await act(name).preview(BODIES[name], world().ctx)).summary.join("\n");
  assert.match(await said("host-rename"), /1 automation in its triggers file names mini1/);
  assert.match(await said("host-retire"), /If this is cut short, run pi-dispatch machine finish/);
  assert.match(await said("host-rename"), /If this is cut short, its worker goes on[^]*service restart/);
  assert.match(await said("host-retire"), /waits up to 30 minutes for the 1 job it runs\. Past that nothing is ended[^]*2 jobs in line for it go to machines that can run them: the shared queue[^]*3 failed jobs on its queue are removed with it[^]*egress proxy \(Docker\), its metrics timer[^]*never touches Valkey[^]*cannot be taken back/);
  assert.match(await said("host-image-pull"), /Jobs there run acme\/job:1, an image of your own, and go on running it/);
  const image = (setting, state = "planned") => act("host-image-pull").preview(BODIES["host-image-pull"], world({ plan: () => ({ state, reason: "ready", digest: D, plan: { ...PLANS["image-pull"], setting } }) }).ctx);
  const unproven = { kind: "default", value: "pi-job:latest" };
  assert.match((await image(unproven)).summary.join("\n"), /nothing on that machine proves that it is the official image[^]*set PI_JOB_IMAGE to ghcr\.io\/edgehero\/pi-job:5\.9\.0 there/);
  assert.match((await image(unproven, "unchanged")).unchanged, /^mini1 has that image already\. Jobs there run pi-job:latest/);
  assert.match((await image({ kind: "official", value: "x" }, "unchanged")).unchanged, /uses it already/);
  assert.match(await said("host-proxy-rules"), /3 lines new, 1 line gone\. Your own 2 lines are kept[^]*cuts the 1 job that runs there now: gh-1/);
  for (const name of Object.keys(BODIES)) assert.doesNotMatch(await said(name), /undefined|NaN|null/, name);
  assert.deepEqual(MACHINE_ACTIONS.filter((a) => a.name !== "host-retire-gone" && ["host-rename", "host-retire", "host-proxy-rules"].includes(a.name)).length, 3);
});

test("a machine that is still bound names each thing and what settles it, every kind the worker knows", async () => {
  const bound = MACHINE_BOUND.map((what) => ({ what, count: 7, names: ["x"] }));
  const lines = boundLines(bound);
  assert.equal(lines.length, MACHINE_BOUND.length);
  for (const line of lines) assert.match(line, /^7 .+: x and 6 more\. To settle it: .+\.$/);
  const w = world({ plan: () => ({ state: "refused", reason: "machine-bound", plan: { ...PLANS.rename, bound: bound.filter((b) => b.what === "resident") } }) });
  const out = await act("host-rename").preview(BODIES["host-rename"], w.ctx);
  assert.deepEqual([out.status, out.refusal], [409, "mini1 still has work, so it is not renamed. 7 always-on automations run on it: x and 6 more. To settle it: give it another machine in the triggers file. Nothing was changed."]);
});

test("the Valkey machine, an older worker and a worker that got no Confirm are said in words", () => {
  assert.match(machineReasonWords("holds-valkey", { host: "m", op: "retire" }), /holds the Valkey every machine reads, so it is not retired/);
  assert.match(machineReasonWords("unsupported", { host: "m", version: "5.8.1", op: "rename" }), /version 5\.8\.1\) is from before the console could ask this: upgrade it first/);
  assert.match(machineReasonWords("invalid-request", { host: "m", op: "proxy-reload" }), /upgrade it first/);
  assert.match(machineReasonWords("not-confirmed", { host: "m", op: "rename" }), /did nothing/);
});

test("no answer to an apply is not known, never nothing; one taken back is nothing", async () => {
  const at = async (got) => act("host-retire").apply({ payload: { host: "mini1", op: "retire", input: { jobs: "none", deadlineMin: 5 }, digest: D } }, world({ apply: () => got }).ctx);
  assert.equal((await at({ state: "unknown", reason: "host-did-not-answer" })).partial, true);
  assert.deepEqual(await at({ state: "refused", reason: "host-did-not-answer", withdrawn: true }), { invalid: "mini1's worker did not take the request, so it was taken back. Nothing was done." });
  assert.match((await at({ state: "refused", reason: "plan-stale" })).invalid, /changed since the preview/);
});

test("a body out of shape asks nothing", async () => {
  const w = world();
  for (const [name, body] of [["host-rename", { host: "mini1", to: "a b" }], ["host-rename", { host: "mini1", to: "x.log" }], ["host-retire", { host: "mini1", jobs: "cancel" }], ["host-retire", { host: "mini1", deadlineMin: "0" }], ["host-image-pull", { host: "mini1", release: "latest" }], ["host-image-pull", { host: "mini1", release: "acme/x:1" }], ["host-venue-check", { host: "mini1", venue: "-x" }], ["host-metrics-timer", { host: "mini1", on: "1", everyMin: "2" }], ["host-proxy-reload", { host: "../x" }]]) {
    assert.equal((await act(name).preview(body, w.ctx)).status, 400, `${name} ${JSON.stringify(body)}`);
  }
  assert.deepEqual(w.asked, []);
});

test("a gone machine is retired by this console, and only as it was previewed", async () => {
  let facts = { live: false, bound: [{ what: "queued", count: 1, names: ["gh-1"] }], cut: ["gh-9"], failed: 1 };
  const done = [];
  const goneMachines = { facts: async () => ({ facts }), retire: async (r) => { done.push(r); return { state: "applied" }; } };
  const ctx = { session: { name: "ann" }, a: { goneMachines } };
  const out = await act("host-retire-gone").preview({ host: "mini1", jobs: "move" }, ctx);
  assert.match(out.summary.join("\n"), /1 run it had begun and never ended is given up: gh-9\. The next machine to take work ends it as failed[^]*1 job in line for it goes to a machine that can run it[^]*1 failed job on its queue is removed[^]*comes back as mini1/);
  assert.deepEqual(await act("host-retire-gone").apply({ payload: out.payload }, ctx), { ok: true, state: "applied", host: "mini1" });
  facts = { ...facts, cut: [] };
  assert.match((await act("host-retire-gone").apply({ payload: out.payload }, ctx)).invalid, /changed since the preview/);
  assert.deepEqual(done, [{ host: "mini1", jobs: "move", by: "ann" }]);
  goneMachines.facts = async () => ({ refused: "machine-changing", facts: { live: true, bound: [], cut: [] } });
  assert.match((await act("host-retire-gone").preview({ host: "mini1" }, ctx)).refusal, /reports, so it is not gone/);
  goneMachines.facts = async () => ({ unknown: true });
  assert.equal((await act("host-retire-gone").preview({ host: "mini1" }, ctx)).status, 404);
});

// ---- The fleet upgrade's buttons ------------------------------------------------------------------------------------------------

const fleetAct = (name) => FLEET_UPGRADE_ACTIONS.find((a) => a.name === name);
function service(over = {}) {
  const s = {
    record: null, started: [], version: "5.8.1", resumed: [],
    self: () => "m2", consoleManaged: () => true, stores: () => ({ triggers: 1, settings: 1, pauseWindows: 1, projects: 1 }),
    read: async () => ({ record: s.record }),
    rows: async () => [{ name: "m1", version: "5.8.1", backends: null, reads: {}, failing: [] }, { name: "m2", version: "5.8.1", backends: { blessed: ["podman"] }, reads: {}, failing: [] }],
    counts: async () => [{ queue: "pi-dispatch", paused: false, active: 2 }, { queue: "held", paused: true, active: 0 }],
    planUpgrade: async () => ({ state: "planned", plan: { undo: false, console: true, receiver: "restart" } }),
    planImage: async (h) => (h === "m1" ? { state: "planned", plan: { setting: { kind: "default", value: "pi-job:latest" }, repoint: false } } : { state: "refused", reason: "unsupported" }),
    start: async (r) => { s.started.push(r); return true; },
    change: async (before, after) => (before.rev === s.record.rev ? (s.record = { ...after, rev: before.rev + 1 }) : null),
    resumeQueue: async (q) => { s.resumed.push(q); return true; },
    ...over,
  };
  return s;
}
const fleetCtx = (s, extra = {}) => ({ session: { name: "ann" }, now: () => 9_000, a: { fleetUpgrade: s, killSwitchPlanFn: () => ({ urls: ["x"] }), ...extra } });

test("the fleet upgrade's preview names the machines in order, what waits for a person and what stays paused", async () => {
  const s = service();
  const out = await fleetAct("fleet-upgrade-start").preview({ version: "5.9.0" }, fleetCtx(s));
  assert.match(out.summary.join("\n"), /Upgrade 2 machines to 5\.9\.0[^]*2 jobs that run now[^]*m1 \(5\.8\.1\), m2 \(5\.8\.1\)[^]*m2 goes last[^]*Not the job image of m1 \(pi-job:latest\)[^]*Whether m2 runs the official job image could not be told now[^]*stops at m2[^]*Restart the console on m1 yourself[^]*every queue but held/);
  assert.deepEqual(await fleetAct("fleet-upgrade-start").apply({ payload: out.payload }, fleetCtx(s)), { ok: true, state: "applied" });
  assert.deepEqual([s.started[0].by, s.started[0].at, s.started[0].pausedBefore], ["ann", 9_000, ["held"]]);
});

test("nothing is paused where a machine cannot take the upgrade, one is open, or the fleet could not be resumed", async () => {
  const start = fleetAct("fleet-upgrade-start");
  const refused = async (s, body = { version: "5.9.0" }, extra = {}) => (await start.preview(body, fleetCtx(s, extra))).refusal;
  assert.match(await refused(service({ planUpgrade: async (h) => (h === "m1" ? { state: "refused", reason: "not-npm-install" } : { state: "planned", plan: {} }) })), /m1's worker does not run from an npm install[^]*Nothing was started/);
  const open = service();
  open.record = newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }] });
  assert.match(await refused(open), /open already/);
  assert.match(await refused(service({ rows: async () => null })), /could be read/);
  assert.match(await refused(service({ counts: async () => null })), /could be read/);
  assert.match(await refused(service({ consoleManaged: () => false })), /No service manager runs this console/);
  assert.match(await refused(service(), { version: "5.9.0" }, { killSwitchPlanFn: () => ({ refused: "two Valkeys" }) }), /two Valkeys/);
  assert.match(await refused(service(), { version: "5.9.0", hosts: "m1,m9" }), /m9 is not running now/);
  const s = service();
  const out = await start.preview({ version: "5.9.0" }, fleetCtx(s));
  s.rows = async () => [{ name: "m1", version: "5.9.0" }, { name: "m2", version: "5.8.1" }];
  assert.match((await start.apply({ payload: out.payload }, fleetCtx(s))).invalid, /changed since the preview/);
  assert.deepEqual(s.started, []);
});

test("stop, go on, end and put back each do one thing, over the revision a person saw", async () => {
  const s = service();
  s.record = { ...newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1, pausedBefore: ["held"], machines: [{ name: "m1", from: "5.8.1" }, { name: "m2", from: "5.8.1" }], stores: s.stores() }), phase: "machines" };
  s.record.machines[0].state = "done";
  const ctx = fleetCtx(s);
  const both = async (name, body = {}) => { const out = await fleetAct(name).preview(body, ctx); return out.refusal ?? (await fleetAct(name).apply({ payload: out.payload }, ctx)); };
  assert.match(await both("fleet-upgrade-end"), /Stop it first/);
  assert.match(await both("fleet-upgrade-back", { host: "m1" }), /Stop the upgrade first/);
  // A stop reaches an upgrade that moved a step since the preview; anything else does not.
  const stop = await fleetAct("fleet-upgrade-stop").preview({}, ctx);
  s.record.rev += 1;
  assert.deepEqual(await fleetAct("fleet-upgrade-stop").apply({ payload: stop.payload }, ctx), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.record.reason], ["stopped", "asked"]);
  const go = await fleetAct("fleet-upgrade-go-on").preview({}, ctx);
  s.record.rev += 1;
  assert.match((await fleetAct("fleet-upgrade-go-on").apply({ payload: go.payload }, ctx)).invalid, /moved on since the preview/);
  assert.match(await both("fleet-upgrade-back", { host: "m2" }), /was not upgraded yet/);
  s.stores = () => ({ triggers: 24, settings: 1, pauseWindows: 1, projects: 1 });
  assert.match(await both("fleet-upgrade-back", { host: "m1" }), /m1 cannot go back to 5\.8\.1: the triggers file was written with something 5\.8\.1 does not read/);
  s.stores = () => ({ triggers: 1, settings: 1, pauseWindows: 1, projects: 1 });
  assert.deepEqual(await both("fleet-upgrade-back", { host: "m1" }), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.record.machines[0].back, s.record.machines[0].step], ["running", true, "image"]);
  s.record = { ...s.record, state: "stopped", reason: "doctor-failed" };
  s.counts = async () => [{ queue: "pi-dispatch", paused: true, active: 0 }, { queue: "held", paused: true, active: 0 }];
  assert.deepEqual(await both("fleet-upgrade-end"), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.resumed], ["ended", ["pi-dispatch"]]);
});

test("a machine with no name gets the one it goes by, from its own console alone and through the setup child", async () => {
  const asked = [];
  const setup = { preview: async (...args) => { asked.push(args.slice(0, 2)); return { envPlan: {}, payload: { setupRef: "r1" }, summary: ["x"] }; }, apply: async (...args) => { asked.push([args[0], args[1].payload]); return { ok: true }; } };
  const ctx = { session: { name: "ann" }, a: { hostRequests: { self: () => "mini1" }, setup } };
  const out = await act("host-name").preview({ host: "mini1" }, ctx);
  assert.deepEqual([out.target, out.payload, out.danger], ["mini1", { setupRef: "r1", host: "mini1" }, false]);
  assert.match(out.summary.join(" "), /PI_WORKER_NAME=mini1/);
  assert.deepEqual(await act("host-name").apply({ payload: out.payload }, ctx), { ok: true, host: "mini1" });
  assert.deepEqual(asked, [["setup-env-set", { key: "PI_WORKER_NAME", value: "mini1" }], ["setup-env-set", out.payload]]);
  for (const a of [{ ...ctx.a, hostRequests: { self: () => "attic" } }, { ...ctx.a, setup: null }]) assert.match((await act("host-name").preview({ host: "mini1" }, { ...ctx, a })).refusal, /Only a console on mini1 itself/);
  assert.equal(asked.length, 2, "nothing was asked for another machine");
});

test("Valkey's address is asked of the setup child alone, warns before it opens the queue, and gives an Undo", async () => {
  const asked = [];
  const setup = { preview: async (...args) => { asked.push(args.slice(0, 2)); return { envPlan: { before: { set: false, value: null } }, payload: { setupRef: "r1" }, summary: ["x"] }; }, apply: async (op) => { asked.push([op]); return { ok: true }; } };
  const ctx = { session: { name: "ann" }, a: { hostRequests: { self: () => "mini1", askHost: async () => { throw new Error("never a host request"); } }, setup } };
  const open = await act("valkey-listen").preview({ address: "192.168.7.5" }, ctx);
  assert.deepEqual([open.danger, open.payload], [true, { setupRef: "r1", op: "setup-env-set", before: "" }]);
  assert.match(open.summary.join(" "), /unencrypted.*pi-dispatch up/);
  const close = await act("valkey-listen").preview({ address: "" }, ctx);
  assert.match(close.summary.join(" "), /Every other machine loses the queue/);
  assert.deepEqual(await act("valkey-listen").apply({ payload: open.payload }, ctx), { ok: true });
  assert.deepEqual(asked, [["setup-env-set", { key: "PI_VALKEY_LISTEN", value: "192.168.7.5" }], ["setup-env-unset", { key: "PI_VALKEY_LISTEN" }], ["setup-env-set"]]);
  assert.match((await act("valkey-listen").preview({ address: "10.0.0.1" }, { ...ctx, a: { ...ctx.a, setup: null } })).refusal, /Only a console on Valkey's own machine/);
  assert.equal((await act("valkey-listen").preview({ address: "0.0.0.0; x" }, ctx)).status, 400);
});
