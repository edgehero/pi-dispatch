/**
 * What a person asks of a machine about itself (issue #1361, `REQ-OPERATOR-CONSOLE-ACTIONS`): the preview's words, the Confirm each
 * apply carries, and what a refusal says to do.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { MACHINE_BOUND, hostInputOf, textDigest } from "@edgehero/pi-dispatch/setup-contract";
import { MACHINE_ACTIONS, MACHINE_ACTION_OPS, MACHINE_WRITE_RULES, boundLines, machineReasonWords, moveLinesOf } from "../src/console/machine-actions.mjs";
import { FLEET_UPGRADE_ACTIONS, rerunAfterUpgrade } from "../src/console/fleet-upgrade-actions.mjs";
import { newFleetUpgrade } from "../src/fleet-upgrade.mjs";
import { HELD_ELSEWHERE, holding } from "./helpers/ask-rules.mjs";

/** The acts whose words were held to the rules of a preview (issue #1706). */
const held = new Set();

const D = "a".repeat(64);
const act = (name) => holding(MACHINE_ACTIONS.find((a) => a.name === name), held);
const PLANS = {
  rename: { to: "attic", bound: [], automations: 1, receiver: "restart", console: true, manager: "systemd" },
  retire: { jobs: "move", deadlineMin: 30, bound: [{ what: "running", count: 1, names: ["gh-1"] }, { what: "queued", count: 2, names: ["gh-2", "gh-3"] }], proxies: ["docker"], timer: true, receiver: true, console: false, manager: "systemd", failed: 3 },
  "image-pull": { release: "5.9.0", venues: ["docker"], present: false, setting: { kind: "custom", value: "acme/job:1" }, repoint: false, running: false, last: null },
  "proxy-reload": { proxies: ["docker"] },
  "proxy-rules": { proxies: ["docker"], own: 2, added: 3, removed: 1, fresh: ["http_access deny blocked", "http_access allow CONNECT SSL_ports"], gone: ["http_access allow old"], yours: [], jobs: [{ id: "gh-1", ageSec: 90 }], jobsMore: 0 },
  "service-log": { service: "worker", source: "journal", shown: null },
  "venue-check": { venue: "podman", running: false, boundSec: 300, last: null },
  "agent-try": { agent: "antigravity", version: "1.6.7", running: false, boundSec: 1500, last: null },
  "metrics-timer": { before: { on: false, everyMin: null }, after: { on: true, everyMin: 5 }, manager: "systemd" },
  "settings-read": { shown: null }, "bundle-try": { bundle: "web-prod", shown: null }, "updates-look": { running: false }, "global-files": { shown: null },
  "global-write": { file: "persona", name: null, before: { bytes: 9 }, after: "written" },
  "endpoint-set": { list: "model", id: "ollama", before: null, after: { host: "10.0.0.7", port: 11434, slots: 2, keyless: true } },
};
const BODIES = {
  "host-rename": { host: "mini1", to: "attic" }, "host-retire": { host: "mini1", jobs: "move", deadlineMin: "30" }, "host-image-pull": { host: "mini1", release: "5.9.0" }, "host-proxy-reload": { host: "mini1" }, "host-proxy-rules": { host: "mini1" },
  "host-log-read": { host: "mini1" }, "host-venue-check": { host: "mini1", venue: "podman" }, "host-metrics-timer": { host: "mini1", on: "1", everyMin: "5" }, "host-agent-try": { host: "mini1", agent: "antigravity" },
  "host-settings-read": { host: "mini1" }, "host-bundle-try": { host: "mini1", bundle: "web-prod" }, "host-updates-look": { host: "mini1" }, "host-global-read": { host: "mini1" },
  "host-global-write": { host: "mini1", file: "persona", was: textDigest("Be brief.\n"), text: "Be kind.\r\nAlways.\r\n" },
  "host-endpoint-set": { host: "mini1", list: "model", id: "ollama", address: " 10.0.0.7:11434 ", slots: "2", keyless: "1" },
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
  assert.match(await said("host-proxy-rules"), /3 lines new, 1 line gone\. Your own 2 lines are kept[^]*cannot prove that the lists hold[^]*every job while everyone's block list has one\.\nNew acl and http_access lines: http_access deny blocked; http_access allow CONNECT SSL_ports\.\nGone acl and http_access lines: http_access allow old\.[^]*cuts the 1 job that runs there now: gh-1/);
  const check = async (venue) => (await act("host-venue-check").preview({ host: "mini1", venue }, world({ plan: () => ({ state: "planned", reason: "ready", digest: D, plan: { ...PLANS["venue-check"], venue } }) }).ctx)).summary.join("\n");
  assert.match(await check("podman"), /it starts a small container there, and stops after 300 seconds/);
  for (const venue of ["openshell", "openshell-bind"]) assert.match(await check(venue), /starts no sandbox, and stops after/);
  const yours = await act("host-proxy-rules").preview(BODIES["host-proxy-rules"], world({ plan: () => ({ state: "refused", reason: "proxy-rules-yours", plan: { ...PLANS["proxy-rules"], yours: ["http_access allow allowed"] } }) }).ctx);
  assert.match(yours.refusal, /would undo your change\. No longer as shipped: http_access allow allowed\. By hand on that machine: pi-dispatch up/);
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
  // A retirement waits for what runs and moves what is in line, so neither is something to settle first.
  const rows = bound.filter((b) => ["running", "queued", "sandbox"].includes(b.what));
  for (const [jobs, said] of [["move", ["sandbox"]], ["none", ["queued", "sandbox"]]]) {
    assert.equal(machineReasonWords("machine-bound", { host: "m", op: "retire", plan: { jobs, bound: rows } }), `m still has work, so it is not retired. ${boundLines(rows.filter((r) => said.includes(r.what))).join(" ")} Nothing was changed.`);
  }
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

test("the preview of a trial says that it costs nothing, reaches nothing and changes no job (issue #1320)", async () => {
  const out = await act("host-agent-try").preview(BODIES["host-agent-try"], world().ctx);
  assert.match(out.summary.join("\n"), /^Try Antigravity 1\.6\.7 on mini1 now\n[^]*no network, no login, no token[^]*costs nothing[^]*every automation goes on with pi/);
  const going = (plan, over = {}) => act("host-agent-try").preview(BODIES["host-agent-try"], world({ plan: () => ({ state: "planned", reason: "ready", digest: D, plan: { ...PLANS["agent-try"], ...plan }, ...over }) }).ctx);
  assert.match((await going({ running: true })).summary.join("\n"), /starts no second one/);
  assert.match((await going({ last: { at: 1_000, agent: "antigravity", state: "refused", reason: "image-older" } })).summary.join("\n"), /The last trial there, of Antigravity, was/);
  const ended = async (reason) => (await going({ last: { at: 1_000, agent: "antigravity", state: "refused", reason } })).summary.join("\n");
  assert.match(await ended("image-older"), /it was not done\. The job image is from before pi-dispatch could try an agent/);
  assert.match(await ended("process-failed"), /Run pi-dispatch agent try on the machine itself/);
  assert.doesNotMatch(await ended("image-older"), /image-older/);
  // What the worker really answers while one is going (`makeAgentTry`): no other thing is said to be going there.
  assert.equal((await going({ running: true }, { state: "unchanged", reason: "running", digest: undefined })).unchanged, "A trial is going on mini1 already. Updates shows what it saw once it is done.");
  assert.match((await act("host-agent-try").preview(BODIES["host-agent-try"], world({ plan: () => ({ state: "refused", reason: "venue-unknown" }) }).ctx)).refusal, /without Docker or Podman/);
});

test("a body out of shape asks nothing", async () => {
  const w = world();
  for (const [name, body] of [["host-rename", { host: "mini1", to: "a b" }], ["host-rename", { host: "mini1", to: "x.log" }], ["host-retire", { host: "mini1", jobs: "cancel" }], ["host-retire", { host: "mini1", deadlineMin: "0" }], ["host-image-pull", { host: "mini1", release: "latest" }], ["host-image-pull", { host: "mini1", release: "acme/x:1" }], ["host-venue-check", { host: "mini1", venue: "-x" }], ["host-agent-try", { host: "mini1", agent: "constructor" }], ["host-agent-try", { host: "mini1" }], ["host-metrics-timer", { host: "mini1", on: "1", everyMin: "2" }], ["host-proxy-reload", { host: "../x" }]]) {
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
  goneMachines.facts = async () => ({ facts });
  const again = await act("host-retire-gone").preview({ host: "mini1", jobs: "move" }, ctx);
  goneMachines.retire = async () => ({ state: "partial", reason: "machine-bound", stuck: ["gh-1"] });
  assert.match((await act("host-retire-gone").apply({ payload: again.payload }, ctx)).invalid, /in part: gh-1 did not go to another machine: only mini1 may run it, or it is in line on another queue too\. Cancel it, then confirm this once more\.$/);
  goneMachines.facts = async () => ({ refused: "machine-changing", facts: { live: true, bound: [], cut: [] } });
  assert.match((await act("host-retire-gone").preview({ host: "mini1" }, ctx)).refusal, /reports, so it is not gone/);
  goneMachines.facts = async () => ({ unknown: true });
  assert.equal((await act("host-retire-gone").preview({ host: "mini1" }, ctx)).status, 404);
});

test("the jobs that wait for a machine move to the others while it stays, only as they were previewed (#1715)", async () => {
  let line = { goes: [{ id: "gh-2", to: "pi-jobs@mini2" }, { id: "gh-1", to: "pi-jobs" }], stays: ["gh-3"] };
  const given = [];
  let answer = (ids) => ({ moved: ids, stayed: [], taken: [] });
  const ctx = { session: { name: "ann" }, a: { goneMachines: { waiting: async () => line, give: async (host, ids) => { given.push([host, ids]); return answer(ids); } } } };
  const move = act("host-jobs-move");
  const ask = () => move.preview({ host: "mini1" }, ctx);
  const out = await ask();
  assert.match(out.summary.join("\n"), /^Move 2 jobs that wait for mini1\n1 to the shared line: gh-1\.\n1 to mini2: gh-2\.\nEvery machine takes from the shared line, mini1 too while it works\.\n[^]*It may start there at once, and spend then[^]*1 job stays, gh-3: only mini1 may run it\./);
  const many = moveLinesOf("mini1", { goes: Array.from({ length: 43 }, (_, i) => ({ id: `gh-${i}`, to: "pi-jobs@mini2" })), stays: [] })[1];
  assert.match(many, /^43 to mini2: gh-0, .*gh-39 and 3 more\.$/, "each by its id, up to forty");
  assert.deepEqual(given, [], "a preview moves nothing");
  assert.deepEqual(await move.apply({ payload: out.payload }, ctx), { ok: true, state: "applied", host: "mini1" });
  assert.deepEqual(given.splice(0), [["mini1", ["gh-2", "gh-1"]]], "in the order of the line");
  // One began meanwhile, and one came later: only what was read goes, and what did not is said.
  line = { goes: [{ id: "gh-1", to: "pi-jobs" }, { id: "gh-4", to: "pi-jobs" }], stays: [] };
  const part = await move.apply({ payload: out.payload }, ctx);
  assert.deepEqual([given.splice(0), part.ok, part.partial], [[["mini1", ["gh-1"]]], undefined, true]);
  assert.match(part.invalid, /^1 of 2 jobs moved\./);
  // Another place than was read, none left, a machine that is changing or gone, and a read that fails: nothing is given away.
  for (const [now, words] of [
    [{ goes: [{ id: "gh-1", to: "pi-jobs@mini3" }], stays: [] }, /changed since the preview.*Nothing was moved/], [{ goes: [], stays: [] }, /None of them waits for mini1 any more/],
    [{ refused: "machine-changing" }, /is being renamed or retired/], [{ refused: "fleet-upgrading" }, /being upgraded/], [{ unknown: true }, /Nothing in this fleet goes by mini1 any more/],
  ]) { line = now; assert.match((await move.apply({ payload: out.payload }, ctx)).invalid, words); }
  const waiting = ctx.a.goneMachines.waiting;
  ctx.a.goneMachines.waiting = async () => { throw new Error("ETIMEDOUT"); };
  assert.equal((await ask()).status, 503);
  assert.equal((await move.apply({ payload: out.payload }, ctx)).partial, true, "what it had done by then is not known");
  ctx.a.goneMachines.waiting = waiting;
  assert.deepEqual(given, []);
  // Before there is anything to confirm.
  for (const [now, status] of [[{ refused: "machine-changing" }, 409], [{ refused: "fleet-upgrading" }, 409], [{ unknown: true }, 404]]) { line = now; assert.equal((await ask()).status, status); }
  line = { goes: [], stays: [] };
  assert.match((await ask()).unchanged, /No job waits for mini1/);
  line = { goes: [], stays: ["gh-3"] };
  assert.match((await ask()).unchanged, /No other machine may run/);
  assert.equal((await move.preview({ host: "a b" }, ctx)).status, 400);
  // Valkey answered, and every one of them had begun.
  line = { goes: [{ id: "gh-1", to: "pi-jobs" }, { id: "gh-2", to: "pi-jobs@mini2" }], stays: [] };
  answer = (ids) => ({ moved: [], stayed: [], taken: ids });
  assert.match((await move.apply({ payload: out.payload }, ctx)).invalid, /^None was moved/);
});

test("a live machine is not retired while this console's own triggers file sends it work, which that machine cannot see", async () => {
  let names = ["nightly", "fix"];
  const w = world();
  w.ctx.a.goneMachines = { automations: async (host) => { assert.equal(host, "mini1"); if (names === null) throw new Error("it does not read"); return names; } };
  const held = await act("host-retire").preview(BODIES["host-retire"], w.ctx);
  assert.deepEqual([held.status, held.payload], [409, undefined]);
  assert.match(held.refusal, /^The triggers file of this console's own machine still sends work to mini1, so it is not retired\. 2 automations that are on name it: nightly, fix\. To settle it: switch it off, or change its machine \(run\.worker\) on its page\. Nothing was changed\.$/);
  names = null;
  assert.equal((await act("host-retire").preview(BODIES["host-retire"], w.ctx)).status, 503, "a file that does not read is no such answer");
  names = [];
  const out = await act("host-retire").preview(BODIES["host-retire"], w.ctx);
  assert.equal(out.refusal, undefined);
  names = ["nightly"];
  w.asked.length = 0;
  assert.match((await act("host-retire").apply({ payload: out.payload }, w.ctx)).invalid, /nightly/);
  assert.deepEqual(w.asked, [], "one that came after the preview: that machine is not asked");
  // A rename leaves them to a person, and names those of this console's own file, which that machine cannot see.
  const renamed = async () => { const got = await act("host-rename").preview(BODIES["host-rename"], w.ctx); assert.ok(got.summary, got.refusal); return got.summary.join("\n"); };
  assert.match(await renamed(), /\n1 automation in its triggers file names mini1\.[^\n]*\nIn the triggers file of this console's own machine, nightly names mini1\. This does not change that file either: give it the new name afterwards, or its jobs wait for a machine that is not there\./);
  names = null;
  assert.match(await renamed(), /The triggers file of this console's own machine could not be read, so whether it names mini1 is not known\./);
  names = [];
  assert.doesNotMatch(await renamed(), /this console's own machine/);
  names = ["nightly"];
  const own = { ...w.ctx, a: { ...w.ctx.a, hostRequests: { ...w.ctx.a.hostRequests, self: () => "mini1" } } };
  assert.doesNotMatch((await act("host-rename").preview(BODIES["host-rename"], own)).summary.join("\n"), /this console's own machine/, "on that machine itself it is the file its worker counted");
});

// ---- The fleet upgrade's buttons ------------------------------------------------------------------------------------------------

const fleetAct = (name) => holding(FLEET_UPGRADE_ACTIONS.find((a) => a.name === name), held);
function service(over = {}) {
  const s = {
    record: null, started: [], version: "5.8.1", resumed: [],
    self: () => "m2", consoleManaged: () => true, stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 }, changing: async () => [],
    read: async () => ({ record: s.record }),
    rows: async () => [{ name: "m1", version: "5.8.1", backends: null, reads: {}, failing: [] }, { name: "m2", version: "5.8.1", backends: { blessed: ["podman"] }, reads: {}, failing: [] }],
    counts: async () => [{ queue: "pi-dispatch", paused: false, active: 2 }, { queue: "held", paused: true, active: 0 }],
    planWithStores: async () => ({ state: "planned", plan: { undo: false, console: true, receiver: "restart", ...(s.stores ? { stores: s.stores } : {}) } }),
    planImage: async (h) => (h === "m1" ? { state: "planned", plan: { setting: { kind: "default", value: "pi-job:latest" }, repoint: false } } : { state: "refused", reason: "unsupported" }),
    start: async (r) => { s.started.push(r); return { begun: true }; },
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
  assert.match(await refused(service({ planWithStores: async (h) => (h === "m1" ? { state: "refused", reason: "not-npm-install" } : { state: "planned", plan: {} }) })), /m1's worker does not run from an npm install[^]*Nothing was started/);
  const open = service();
  open.record = newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }] });
  assert.match(await refused(open), /open already/);
  assert.match(await refused(service({ rows: async () => null })), /could be read/);
  assert.match(await refused(service({ counts: async () => null })), /could be read/);
  assert.match(await refused(service({ consoleManaged: () => false })), /No service manager runs this console/);
  assert.match(await refused(service(), { version: "5.9.0" }, { killSwitchPlanFn: () => ({ refused: "two Valkeys" }) }), /two Valkeys/);
  assert.match(await refused(service(), { version: "5.9.0", hosts: "m1,m9" }), /m9 is not running now/);
  assert.match(await refused(service({ changing: async () => ["m9"] })), /m9 is being renamed or retired\. Nothing was started/);
  assert.match(await refused(service({ changing: async () => { throw new Error("no"); } })), /could be read/);
  const s = service();
  const out = await start.preview({ version: "5.9.0" }, fleetCtx(s));
  s.start = async () => ({ begun: false, changing: ["m1"] });
  assert.match((await start.apply({ payload: out.payload }, fleetCtx(s))).invalid, /m1 is being renamed or retired/);
  s.start = async () => ({ begun: false });
  assert.match((await start.apply({ payload: out.payload }, fleetCtx(s))).invalid, /Another upgrade was begun meanwhile/);
  s.rows = async () => [{ name: "m1", version: "5.9.0" }, { name: "m2", version: "5.8.1" }];
  assert.match((await start.apply({ payload: out.payload }, fleetCtx(s))).invalid, /changed since the preview/);
  for (const hosts of [[], [""], ["m 1"]]) assert.match((await start.preview({ version: "5.9.0", hosts }, fleetCtx(s))).refusal, /^Tick at least one machine by its name\. Nothing was changed\.$/);
  assert.deepEqual(s.started, []);
});

test("stop, go on, end and put back each do one thing, over the revision a person saw", async () => {
  const s = service();
  s.record = { ...newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1, pausedBefore: ["held"], machines: [{ name: "m1", from: "5.8.1", reads: { triggers: 22 } }, { name: "m2", from: "5.8.1" }] }), phase: "machines" };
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
  s.rows = async () => [{ name: "m1", version: "5.9.0" }, { name: "m2", version: "5.8.1" }];
  s.stores = { triggers: 24, settings: 1, pauseWindows: 1, projects: 1 };
  assert.match(await both("fleet-upgrade-back", { host: "m1" }), /m1 cannot go back to 5\.8\.1: the triggers file was written with something 5\.8\.1 does not read/);
  s.stores = null;
  assert.match(await both("fleet-upgrade-back", { host: "m1" }), /Whether 5\.8\.1 can read the triggers file[^]*could not be told, so m1 is not put back/);
  s.rows = async () => [{ name: "m2", version: "5.8.1" }];
  assert.match(await both("fleet-upgrade-back", { host: "m1" }), /m1 does not report now/);
  s.rows = async () => [{ name: "m1", version: "5.9.0" }, { name: "m2", version: "5.8.1" }];
  s.stores = { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 };
  assert.ok((await fleetAct("fleet-upgrade-back").preview({ host: "m1" }, ctx)).summary.some((line) => line.startsWith("It gets the job image of 5.8.1 (an image of your own stays as it is), then exactly the packages")));
  assert.deepEqual(await both("fleet-upgrade-back", { host: "m1" }), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.record.machines[0].back, s.record.machines[0].step], ["running", true, "image"]);
  s.record = { ...s.record, state: "stopped", reason: "doctor-failed" };
  s.counts = async () => [{ queue: "pi-dispatch", paused: true, active: 0 }, { queue: "held", paused: true, active: 0 }];
  assert.deepEqual(await both("fleet-upgrade-end"), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.resumed, s.record.resumedAt], ["ended", ["pi-dispatch"], 9_000]);
  // Over already: what is paused now a person paused, and going on pauses the fleet again first.
  s.record = { ...s.record, state: "stopped", reason: "put-back", machines: s.record.machines.map((m, i) => ({ ...m, state: i === 0 ? "done" : "waiting" })) };
  s.record.machines[0].back = true;
  const again = await fleetAct("fleet-upgrade-go-on").preview({}, ctx);
  assert.match(again.summary.join("\n"), /pauses every queue again first[^]*pi-dispatch, held, paused now, stay paused at the end/);
  s.resumed.length = 0;
  const kept = s.record;
  assert.deepEqual(await both("fleet-upgrade-end"), { ok: true, state: "applied" });
  assert.deepEqual(s.resumed, []);
  s.record = kept;
  assert.deepEqual(await both("fleet-upgrade-go-on"), { ok: true, state: "applied" });
  assert.deepEqual([s.record.phase, s.record.resumedAt, s.record.pausedBefore], ["pause", null, ["pi-dispatch", "held"]]);
});

test("an upgrade that runs and that no console goes on with says so, and Go on takes it up as it is", async () => {
  const s = service();
  s.record = { ...newFleetUpgrade({ to: "5.9.0", by: "bob", at: 1, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }] }), phase: "wait" };
  const ctx = fleetCtx(s);
  assert.match((await fleetAct("fleet-upgrade-go-on").preview({}, ctx)).refusal, /does not stand still/);
  s.read = async () => ({ record: s.record, stranded: true });
  const out = await fleetAct("fleet-upgrade-go-on").preview({}, ctx);
  assert.match(out.summary.join("\n"), /No console goes on with it[^]*bob began it/);
  assert.deepEqual(await fleetAct("fleet-upgrade-go-on").apply({ payload: out.payload }, ctx), { ok: true, state: "applied" });
  assert.deepEqual([s.record.state, s.record.phase, s.record.rev], ["running", "wait", 1]);
});

test("the runs an older release refused run again once each, through their own action, and one that fails leaves the others", async () => {
  const at = Date.parse("2026-12-24T10:00:00Z");
  const claimed = new Map([["r-before", "done"], ["r-lost", "asked"]]);
  const asked = [];
  const rerun = {
    preview: async ({ jobId }) => (jobId === "r-gone" ? { refusal: "its data expired" } : { payload: { plan: { id: jobId, queue: "pi-dispatch" } }, expect: { rerunAuthority: `a-${jobId}` }, reserve: { dollarsMicros: 5 }, ...(jobId === "r-line" ? { already: true } : {}) }),
    apply: async (entry) => { asked.push([entry.target, entry.payload.plan.id, entry.expect.rerunAuthority]); return { "r-bad": { invalid: "the trigger changed" }, "r-cut": { invalid: "not confirmed", partial: true }, "r-off": { unreachable: true } }[entry.target] ?? { ok: true, queue: "pi-dispatch" }; },
  };
  const ids = ["r-1", "r-2", "r-bad", "r-cut", "r-off", "r-before", "r-lost", "r-gone", "r-line", "r-over"];
  const s = service({
    skewed: async (since, until) => { assert.deepEqual([since, until], [5, 900]); return { runs: ids.map((jobId) => ({ jobId, reason: "trigger-skew", endedAt: new Date(at).toISOString() })), short: false }; },
    reruns: async (list) => Object.fromEntries(list.filter((id) => claimed.has(id)).map((id) => [id, claimed.get(id)])),
    claimRerun: async (id) => { if (claimed.has(id)) return false; claimed.set(id, "asked"); return true; },
    settleRerun: async (id, done) => { if (done) claimed.set(id, "done"); else claimed.delete(id); },
  });
  s.record = newFleetUpgrade({ to: "5.9.0", by: "ann", at: 5, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }] });
  const action = rerunAfterUpgrade({ rerun: () => rerun, doneSince: async () => new Set(["r-over"]), bulkReserve: (list) => ({ slots: list.length }), reserveTail: (r) => `, reserve ${r.dollarsMicros}`, max: 100 });
  const ctx = fleetCtx(s);
  assert.match((await action.preview({}, ctx)).refusal, /still open/);
  Object.assign(s.record, { state: "done", resumedAt: 800, endedAt: 900 });
  const [one, two] = [await action.preview({}, ctx), await action.preview({}, ctx)];
  assert.deepEqual(one.targets.map((t) => t.jobId), ["r-1", "r-2", "r-bad", "r-cut", "r-off"]);
  assert.match(one.summary.join("\n"), /r-1, queue pi-dispatch, reserve 5[^]*Left out: r-before: it was run again already; r-lost: it was asked to run again before[^]*r-gone: its data expired; r-line: a run like it is queued or running; r-over: a later run did its work/);
  assert.deepEqual(one.reserve, { slots: 5 });
  const got = await action.apply(one, ctx);
  assert.deepEqual(got.results.map((r) => [r.jobId, r.ok, r.partial === true]), [["r-1", true, false], ["r-2", true, false], ["r-bad", false, false], ["r-cut", false, true], ["r-off", false, false]]);
  assert.deepEqual(asked[0], ["r-1", "r-1", "a-r-1"]);
  asked.length = 0;
  const second = await action.apply(two, ctx);
  assert.deepEqual(asked.map(([id]) => id), ["r-bad", "r-off"], "a second confirm starts none twice, and may try the ones that sent nothing");
  assert.match(second.results[0].reason, /run again already/);
  assert.match(second.results[3].reason, /how that ended is not known/);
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

test("a global file goes out as it was typed, is judged before it leaves this console, and can be put back (#1362)", async () => {
  const write = act("host-global-write");
  const w = world();
  w.ctx.a.hostRequests.answer = (op, host) => (op === "global-files" && host === "mini1" ? { shown: { persona: { digest: textDigest("Be brief.\n"), text: "Be brief.\n" }, models: null, skills: [] } } : null);
  const out = await write.preview(BODIES["host-global-write"], w.ctx);
  assert.equal(w.asked[0].input.text, undefined, "the plan has the digests alone");
  assert.equal(w.asked[0].input.becomes, textDigest("Be kind.\nAlways.\n"), "a browser's line ends are not the file's");
  assert.match(out.summary.join("\n"), /Change the persona on mini1\nEvery job on mini1 gets it from its next start/);
  await write.apply({ payload: out.payload }, w.ctx);
  assert.equal(w.asked[1].input.text, "Be kind.\nAlways.\n");
  assert.ok(hostInputOf("global-write", w.asked[1].input));
  const rule = MACHINE_WRITE_RULES["host-global-write"];
  const back = rule.inverse({ target: "mini1", payload: out.payload });
  assert.deepEqual(back, { action: "host-global-write", body: { host: "mini1", file: "persona", was: textDigest("Be kind.\nAlways.\n"), text: "Be brief.\n" } });
  assert.equal((await write.preview(back.body, w.ctx)).refusal, undefined, "and that is a body it takes");
  const blind = await write.preview(BODIES["host-global-write"], world().ctx);
  assert.equal(rule.inverse({ target: "mini1", payload: blind.payload }), null, "a text nobody read here is not offered back");
  assert.match(rule.undo({ target: "mini1", payload: blind.payload }), /cannot be put back from here/);
  const fresh = await write.preview({ host: "mini1", file: "skill", name: "triage", was: "", text: "---\ndescription: Sort\n---\nDo it.\n" }, w.ctx);
  assert.deepEqual(rule.inverse({ target: "mini1", payload: fresh.payload }).body, { host: "mini1", file: "skill", name: "triage", was: fresh.payload.input.becomes, remove: "1" });
  const asked = w.asked.length;
  for (const [body, said] of [
    [{ file: "persona", was: "", text: `Use glpat-${"a1B2c3D4e5".repeat(2)}\n` }, /looks like a key or a token/], [{ file: "models", was: "", text: "{" }, /not a file pi would load/],
    [{ file: "skill", name: "../x", was: "", text: "x" }, /a skill's name is lowercase/], [{ file: "persona", was: "not a digest", text: "x" }, /name the file/], [{ file: "persona", was: "" }, /text must be/],
  ]) assert.match((await write.preview({ host: "mini1", ...body }, w.ctx)).refusal, said);
  assert.match((await write.preview({ host: "mini1", file: "persona", was: textDigest("a\n"), text: "a" }, w.ctx)).unchanged, /holds already/);
  assert.equal(w.asked.length, asked, "none of them left this console");
});

test("an endpoint is named as a mistake before it is asked, widens on a line of its own, and can be put back (#1362)", async () => {
  const set = act("host-endpoint-set"), rule = MACHINE_WRITE_RULES["host-endpoint-set"];
  const w = world();
  const said = async (body) => (await set.preview({ host: "mini1", list: "model", id: "ollama", address: "10.0.0.7:11434", slots: "2", ...body }, w.ctx)).refusal;
  assert.match(await said({ address: "http://10.0.0.7:11434" }), /with no https:\/\/ before it/);
  assert.match(await said({ address: "10.0.0.7" }), /its port/);
  assert.match(await said({ slots: "" }), /how many jobs may use the model server at once/);
  assert.match(await said({ slots: "99" }), /slots must be an integer from 1 to 64/);
  assert.match(await said({ list: "private", address: "board.lan:443" }), /port 443 cannot be private/);
  assert.match(await said({ list: "egress" }), /list must be model or private/);
  assert.match(await said({ id: "Dev Board" }), /name must be 1 to 32/);
  for (const refusal of [await said({ slots: "99" }), await said({ list: "private", address: "board.lan:443" })]) assert.match(refusal, /; nothing was changed$/);
  assert.equal(w.asked.length, 0);
  const at = (plan) => world({ plan: () => ({ state: "planned", reason: "ready", digest: D, plan: { list: "model", id: "ollama", ...plan } }) });
  const old = { host: "10.0.0.7", port: 11434, slots: 2, keyless: false }, body = BODIES["host-endpoint-set"];
  const fresh = await set.preview(body, w.ctx);
  assert.equal(fresh.danger, true);
  assert.match(fresh.summary.join("\n"), /Every job on mini1 may then reach 10\.0\.0\.7 on port 11434, whatever its project/);
  const slots = await set.preview(body, at({ before: { ...old, slots: 1 }, after: old }).ctx);
  assert.equal(slots.danger, false, "more jobs at once reaches nothing new");
  assert.doesNotMatch(slots.summary.join("\n"), /may then reach/);
  assert.equal((await set.preview(body, at({ before: old, after: { ...old, keyless: true } }).ctx)).danger, true, "a server no key is asked for");
  const moved = await set.preview(body, at({ before: { ...old, host: "[fd00::1]", keyless: true }, after: old }).ctx);
  assert.equal(moved.danger, true);
  const back = rule.inverse({ target: "mini1", payload: moved.payload });
  assert.deepEqual(back.body, { host: "mini1", list: "model", id: "ollama", address: "[fd00::1]:11434", slots: "2", keyless: "1" });
  assert.equal((await set.preview(back.body, w.ctx)).refusal, undefined, "and that is a body it takes");
  const gone = await set.preview({ host: "mini1", list: "private", id: "dev-board", remove: "1" }, at({ list: "private", id: "dev-board", before: { host: "10.0.0.20", port: 8443, slots: null, keyless: false }, after: null }).ctx);
  assert.equal(gone.danger, false);
  assert.match(gone.summary.join("\n"), /An automation granted it is refused before it starts/);
  assert.deepEqual(rule.inverse({ target: "mini1", payload: gone.payload }).body, { host: "mini1", list: "private", id: "dev-board", address: "10.0.0.20:8443" });
});

test("every act this file is named for had its words held to the rules of a preview (#1706)", () => {
  assert.deepEqual(HELD_ELSEWHERE["machine-actions.test.mjs"].filter((name) => !held.has(name)), []);
});
