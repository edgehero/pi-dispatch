/**
 * The fleet upgrade over a real Valkey (issue #1361, `INT-FLEET-UPGRADE`): one place per fleet, nothing left of a Start that was
 * refused, and a refused run that runs again once. The place is one key for a whole fleet, so this file has a database of its own.
 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { QUEUE_KEY, queueKey } from "@edgehero/pi-dispatch/bullmq-internals";
import { hostChangingKey } from "@edgehero/pi-dispatch/machine-names";
import { pauseKey, pausedRunKey } from "@edgehero/pi-dispatch/question-pause";
import { FLEET_UPGRADE_FILE, FLEET_UPGRADE_KEY, FLEET_UPGRADE_LEASE_KEY, FLEET_UPGRADE_RERUNS_KEY, confirmedHere, makeFleetUpgradeService, newFleetUpgrade } from "../src/fleet-upgrade.mjs";
import { hostKey, HOST_SET, makeHostRegistry } from "@edgehero/pi-dispatch/host-registry";
import { FLEET_UPGRADE_ACTIONS } from "../src/console/fleet-upgrade-actions.mjs";
import { makeJoinLines } from "../src/join-lines.mjs";
import { hostRowsOf, readHosts } from "../src/read-model.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const BASE = process.env.VALKEY_TEST_URL;
if (!BASE && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("fleet-upgrade REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const skip = BASE ? false : "needs VALKEY_TEST_URL";
const redis = BASE ? makeRedisClient(BASE.replace(/\/\d+$/, "").concat("/11")) : null;
const KEYS = [FLEET_UPGRADE_KEY, FLEET_UPGRADE_LEASE_KEY, FLEET_UPGRADE_RERUNS_KEY, hostChangingKey("m9")];
after(async () => { if (redis) { await redis.del(...KEYS); redis.disconnect(); } });

/** A console: its folder, and a fleet whose queues are `paused` and one of which runs a job, so the upgrade stays where it is. */
function consoleOf({ fs, dir = tempDir("pd-fleet-up-") } = {}) {
  const fleet = {
    paused: 0,
    pause: async () => { fleet.paused += 1; return { results: [{ res: { ok: true } }] }; },
    pauseQueue: async () => ({ ok: true }),
    snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: true, counts: { active: 1 } }] }),
    runsPage: async (opts) => fleet.pages.shift()(opts),
    pages: [],
  };
  const service = makeFleetUpgradeService({ redis, fleet, hostRequests: { askHost: async () => null }, readRows: async () => [], doctorOf: async () => null, dir, version: "5.8.1", ...(fs ? { fs } : {}), timers: { setTimer: () => ({ unref() {} }), clearTimer() {} } });
  return { service, fleet, dir };
}
const upgrade = (over = {}) => newFleetUpgrade({ to: "5.9.0", by: "ann", at: 1_000, pausedBefore: [], machines: [{ name: "m1", from: "5.8.1" }], ...over });
const kept = async () => JSON.parse(await redis.get(FLEET_UPGRADE_KEY));

test("a second Start touches nothing of the first: the one that runs goes on", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf();
  const [first, second] = [upgrade(), upgrade({ to: "5.9.1" })];
  assert.deepEqual(await c.service.start(first), { begun: true });
  assert.deepEqual(await c.service.start(second), { begun: false });
  assert.deepEqual([(await kept()).id, confirmedHere(c.dir, first), confirmedHere(c.dir, second)], [first.id, true, false]);
  await c.service.kick();
  await c.service.kick();
  await c.service.kick();
  assert.deepEqual([(await kept()).phase, (await kept()).waits.why, c.fleet.paused], ["wait", "jobs", 1], "it still drives");
  assert.equal((await c.service.read()).stranded, undefined);
  await c.service.close();
});

test("issue #1567: it does not wait for a job that waits in a paused sandbox, and does for one that went on", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf(), id = "a".repeat(64), mine = [queueKey("pi-jobs", QUEUE_KEY.active), pausedRunKey("pi-jobs", "asks"), pauseKey(id)];
  try {
    await redis.del(...mine);
    await redis.lpush(mine[0], "asks");
    await redis.set(mine[1], JSON.stringify({ question: { id } }));
    const stands = (state) => redis.set(mine[2], JSON.stringify({ v: 1, generation: 1, state }));
    await stands("waking");
    await c.service.start(upgrade());
    for (let i = 0; i < 3; i++) await c.service.kick();
    assert.deepEqual([(await kept()).phase, (await kept()).waits.why], ["wait", "jobs"], "it works again");
    await stands("paused");
    await c.service.kick();
    assert.equal((await kept()).phase, "machines");
  } finally { await c.service.close(); await redis.del(...mine); }
});

test("a Start that is refused or cut leaves nothing, and one whose console is gone is taken up from another", { skip }, async () => {
  await redis.del(...KEYS);
  const c = consoleOf();
  // A machine that marked itself between the preview and the Start.
  await redis.set(hostChangingKey("m9"), "{}");
  assert.deepEqual(await c.service.changing(), ["m9"]);
  assert.deepEqual(await c.service.start(upgrade()), { begun: false, changing: ["m9"] });
  assert.deepEqual([await redis.get(FLEET_UPGRADE_KEY), existsSync(join(c.dir, FLEET_UPGRADE_FILE)), c.fleet.paused], [null, false, 0]);
  await redis.del(hostChangingKey("m9"));
  const full = consoleOf({ fs: { writeFileSync() { throw Object.assign(new Error("full"), { code: "ENOSPC" }); }, readFileSync() { throw new Error("none"); }, lstatSync() { throw new Error("none"); } } });
  await assert.rejects(full.service.start(upgrade()), /full/);
  assert.equal(await redis.get(FLEET_UPGRADE_KEY), null);
  // In Valkey and in no console's file: said, and gone on with only by a person.
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify(upgrade()));
  await c.service.kick();
  assert.equal(c.fleet.paused, 0);
  const got = await c.service.read();
  assert.equal(got.stranded, true);
  assert.notEqual(await c.service.change(got.record, got.record), null);
  await c.service.kick();
  assert.deepEqual([c.fleet.paused, (await c.service.read()).stranded], [1, undefined]);
  // Stopped by a person, and set running again by somebody who can write to Valkey: no console goes on.
  const { record } = await c.service.read();
  await c.service.change(record, { ...record, state: "stopped", reason: "asked" });
  await c.service.kick();
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...(await kept()), state: "running", phase: "pause" }));
  await redis.del(FLEET_UPGRADE_LEASE_KEY);
  await c.service.kick();
  assert.deepEqual([c.fleet.paused, (await c.service.read()).stranded], [1, true]);
  await c.service.close();
});

test("a refused run is claimed once, and one that sent nothing may be tried again", { skip }, async () => {
  await redis.del(...KEYS);
  const { service, fleet } = consoleOf();
  assert.deepEqual(await Promise.all([service.claimRerun("a"), service.claimRerun("a")]), [true, false]);
  assert.deepEqual(await service.reruns(["a", "b"]), { a: "asked" });
  await service.settleRerun("a", true);
  assert.deepEqual([await service.reruns(["a"]), await service.claimRerun("a")], [{ a: "done" }, false]);
  assert.deepEqual(await service.reruns(["a"]), { a: "done" }, "asked once more, it is still done");
  await service.claimRerun("b");
  await service.settleRerun("b", false);
  assert.equal(await service.claimRerun("b"), true);
  assert.ok(await redis.ttl(FLEET_UPGRADE_RERUNS_KEY) > 86_400);
  const runs = [{ jobId: "x", reason: "trigger-skew", endedAt: 2_000 }, { jobId: "y", reason: "cost-cap", endedAt: 2_000 }, { jobId: "z", reason: "wait-skew", startedAt: 500, endedAt: 900 }];
  const page = (next, short) => ({ match }) => (short ? { unreachable: true, runs: [] } : { runs: runs.filter(match), next });
  fleet.pages = [page(null)];
  assert.deepEqual([(await service.skewed(1_000)).runs.map((r) => r.jobId), fleet.pages.length], [["x"], 0]);
  fleet.pages = [page(1_500), page(null, true)];
  assert.equal((await service.skewed(1_000)).short, true);
});

const act = (name) => FLEET_UPGRADE_ACTIONS.find((a) => a.name === name);
const ctxOf = (service) => ({ session: { name: "ann" }, now: () => 9_000, a: { fleetUpgrade: service, killSwitchPlanFn: () => ({}) } });
const press = async (service, name, body = {}) => {
  const seen = await act(name).preview(body, ctxOf(service));
  assert.ok(seen.summary, seen.refusal);
  assert.deepEqual(await act(name).apply({ payload: seen.payload }, ctxOf(service)), { ok: true, state: "applied" });
  return seen.summary.join("\n");
};
/** Two machines that take what they are asked, each with a console of its own over one Valkey. `restarts` names each console that restarted itself. */
function twoConsoles(names = ["a", "b"]) {
  const m = Object.fromEntries(names.map((name) => [name, { version: "5.8.1", doctorAt: 1, console: "5.8.1" }]));
  const fleet = { restarts: [], m, consoles: {} };
  const queue = { paused: false };
  const ask = async ({ host, op, phase, input }) => {
    if (op === "image-pull") return { state: "unchanged", reason: "ready", plan: { setting: { kind: "official" } } };
    if (phase === "plan") return { state: "planned", digest: "d".repeat(64), plan: { undo: op === "upgrade" && input.version === "5.8.1", console: fleet.noConsole !== true, receiver: "restart", last: null, stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 } } };
    if (op === "upgrade") m[host].version = input.version;
    if (op === "doctor") m[host].doctorAt += 1;
    return { state: "applied" };
  };
  for (const name of names) {
    const dir = tempDir("pd-fleet-two-");
    fleet.consoles[name] = () => makeFleetUpgradeService({
      redis, dir, version: m[name].console, self: () => name, hostRequests: { askHost: ask },
      fleet: { pause: async () => { queue.paused = true; return { results: [{ res: { ok: true } }] }; }, pauseQueue: async ({ paused }) => { queue.paused = paused; return { ok: true }; }, snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: queue.paused, counts: { active: 0 } }] }) },
      readRows: async () => names.map((n) => ({ name: n, version: m[n].version, startedAt: 1 })), doctorOf: async (n) => ({ at: m[n].doctorAt, checks: [] }),
      consoleRestart: { managed: () => true, schedule: () => { fleet.restarts.push(name); m[name].console = m[name].version; } }, timers: { setTimer: () => ({ unref() {} }), clearTimer() {} },
    });
  }
  return fleet;
}
/** Looks until it stands still, over or stopped; a console that restarted itself is a new service over the same folder. */
async function drive(fleet, name, until = (r) => r.state !== "running", max = 60) {
  let service = fleet.consoles[name](), restarts = fleet.restarts.length;
  for (let i = 0; i < max; i += 1) {
    await service.kick();
    if (until(await kept())) return service;
    if (fleet.restarts.length > restarts) { restarts = fleet.restarts.length; await service.close(); service = fleet.consoles[name](); }
  }
  throw new Error(`it did not get there: ${JSON.stringify(await kept())}`);
}
const notesOf = (r) => Object.fromEntries(r.machines.map((x) => [x.name, x.notes]));

for (const [first, other] of [["a", "b"], ["b", "a"]]) {
  test(`begun on ${first}'s console and gone on with on ${other}'s: each console restarts only itself, and the one left is ${first}'s, by its name`, { skip }, async () => {
    await redis.del(...KEYS);
    const fleet = twoConsoles();
    const one = fleet.consoles[first]();
    await press(one, "fleet-upgrade-start", { version: "5.9.0" });
    await one.close();
    // Stopped after the first machine, which is the other's: its console was not this one's to restart.
    const atFirst = await drive(fleet, first, (r) => r.machines[0].state === "done");
    await press(atFirst, "fleet-upgrade-stop");
    assert.equal((await kept()).stoppedAt, 9_000, "what it stands still from now on is no time a machine took (#1715)");
    await atFirst.close();
    assert.deepEqual([notesOf(await kept()), fleet.restarts], [{ [other]: ["console-by-hand"], [first]: [] }, []]);
    const two = fleet.consoles[other]();
    assert.match(await press(two, "fleet-upgrade-go-on"), new RegExp(`\\nRestart the console on ${first} yourself afterwards\\.`));
    await two.close();
    await (await drive(fleet, other)).close();
    const over = await kept();
    assert.deepEqual([over.state, notesOf(over), fleet.restarts], ["done", { [other]: ["console-by-hand"], [first]: ["console-by-hand"] }, []], "no console was restarted by another's");
    assert.deepEqual(over.machines.map((x) => [x.name, x.own]), [[other, true], [first, false]]);
    assert.equal(confirmedHere(tempDir("pd-none-"), over), false);
  });
}

test("a Go on from the console of the machine that is next restarts that console, and says so of the one that began it", { skip }, async () => {
  await redis.del(...KEYS);
  const fleet = twoConsoles(["a", "b", "c"]);
  const c = fleet.consoles.c();
  await press(c, "fleet-upgrade-start", { version: "5.9.0" });
  await press(c, "fleet-upgrade-stop");
  await c.close();
  const a = fleet.consoles.a();
  assert.match(await press(a, "fleet-upgrade-go-on"), /\nRestart the console on b, c yourself afterwards\./);
  await a.close();
  await (await drive(fleet, "a")).close();
  const over = await kept();
  assert.deepEqual([over.state, notesOf(over), fleet.restarts, fleet.m.a.console], ["done", { a: [], b: ["console-by-hand"], c: ["console-by-hand"] }, ["a"], "5.9.0"]);
  // The one that began it comes back: it confirmed another run of it, so two never drive one upgrade.
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...over, state: "running", phase: "machines", machines: over.machines.map((x) => ({ ...x, state: "waiting" })) }));
  await redis.del(FLEET_UPGRADE_LEASE_KEY);
  const back = fleet.consoles.c();
  await back.kick();
  assert.equal((await kept()).rev, over.rev);
  await back.close();
});

test("a console that restarted before the upgrade stopped is not asked for again, one that never could is", { skip }, async () => {
  await redis.del(...KEYS);
  const fleet = twoConsoles();
  const b = fleet.consoles.b();
  await press(b, "fleet-upgrade-start", { version: "5.9.0" });
  await b.close();
  const atDoctor = await drive(fleet, "b", (r) => r.machines[1].step === "doctor");
  assert.deepEqual([(await kept()).machines[1].name, fleet.restarts], ["b", ["b"]]);
  await press(atDoctor, "fleet-upgrade-stop");
  await atDoctor.close();
  const a = fleet.consoles.a();
  const goOnWords = async () => (await act("fleet-upgrade-go-on").preview({}, ctxOf(a))).summary.join("\n");
  assert.doesNotMatch(await goOnWords(), /Restart the console on b/);
  const r = await kept();
  const as = async (over, more = {}) => { await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...r, ...more, machines: [r.machines[0], { ...r.machines[1], ...over }] })); return goOnWords(); };
  assert.match(await as({ notes: ["console-by-hand"] }), /\nRestart the console on b yourself afterwards\./, "its note says that it did not");
  assert.match(await as({ step: "units" }), /\nRestart the console on b yourself afterwards\./, "not there yet");
  assert.doesNotMatch(await as({ step: "console" }, { reason: "console-by-hand" }), /afterwards/, "restart it there, then go on: not twice");
  await a.close();
});

test("a console nobody knew of that goes on after its machine was done is a person's to restart, and never done", { skip }, async () => {
  await redis.del(...KEYS);
  const fleet = twoConsoles();
  fleet.noConsole = true;
  const b = fleet.consoles.b();
  await press(b, "fleet-upgrade-start", { version: "5.9.0" });
  await b.close();
  const atB = await drive(fleet, "b", (r) => r.machines[0].state === "done");
  assert.deepEqual(notesOf(await kept()).a, [], "its worker knew of none");
  await press(atB, "fleet-upgrade-stop");
  await atB.close();
  const a = fleet.consoles.a();
  await press(a, "fleet-upgrade-go-on");
  assert.deepEqual(notesOf(await kept()).a, ["console-by-hand"]);
  await a.close();
  // The same console once it runs the new release: nothing is left of it.
  fleet.m.a.console = "5.9.0";
  await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...(await kept()), state: "stopped", reason: "person" }));
  await redis.del(FLEET_UPGRADE_LEASE_KEY);
  const again = fleet.consoles.a();
  await press(again, "fleet-upgrade-go-on");
  assert.deepEqual(notesOf(await kept()).a, []);
  await again.close();
});

test("Start, Go on and Put back count the sandboxes that wait off the machines' own rows, as the registry gives them", { skip }, async () => {
  const names = ["pd-fup-a", "pd-fup-b"];
  const url = BASE.replace(/\/\d+$/, "").concat("/11");
  await redis.del(...KEYS, ...names.map(hostKey));
  const job = (id, waits) => ({ id, p: null, m: 4096, c: 200, at: 1, ...(waits ? { w: 1 } : {}) });
  const jobs = { "pd-fup-a": [job("gh-1", true), job("gh-2")], "pd-fup-b": [job("gh-3", true)] };
  const registries = names.map((name) => makeHostRegistry({ redis, name }));
  try {
    for (const [i, name] of names.entries()) await registries[i].start({ version: "5.8.1", jobs: JSON.stringify(jobs[name]), jobsMore: name === "pd-fup-b" ? 2 : 0 });
    const service = makeFleetUpgradeService({
      redis, dir: tempDir("pd-fleet-rows-"), version: "5.9.0", self: () => null, doctorOf: async () => null, consoleRestart: { managed: () => true },
      hostRequests: { askHost: async ({ op, input }) => (op === "image-pull" ? null : { state: "planned", plan: { undo: input.version === "5.8.1", stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 } } }) },
      fleet: { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: { active: 0 } }] }) },
      readRows: async () => hostRowsOf((await readHosts({ url, prune: false })).hosts), timers: { setTimer: () => ({ unref() {} }), clearTimer() {} },
    });
    const said = async (name, body = {}) => { const got = await act(name).preview(body, ctxOf(service)); assert.ok(got.summary, got.refusal); return got.summary.join("\n"); };
    assert.match(await said("fleet-upgrade-start", { version: "5.9.0" }), /\nAt least 2 sandboxes wait on them for an answer\. This closes them\./);
    const record = { ...upgrade({ machines: names.map((name) => ({ name, from: "5.8.0" })) }), phase: "machines", state: "stopped", reason: "asked" };
    const at = async (machine) => redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...record, machines: [{ ...record.machines[0], ...machine }, record.machines[1]] }));
    await at({ state: "going", step: "worker" });
    assert.match(await said("fleet-upgrade-go-on"), /\nAt least 2 sandboxes wait on pd-fup-a, pd-fup-b for an answer\./);
    await at({ state: "done", step: "doctor" });
    assert.match(await said("fleet-upgrade-back", { host: "pd-fup-a" }), /\n1 sandbox waits there for an answer\. This closes it\./);
    // A list that does not read is said, never taken for none.
    await redis.hset(hostKey("pd-fup-a"), "jobs", "{broken");
    assert.match(await said("fleet-upgrade-back", { host: "pd-fup-a" }), /Whether a sandbox waits there for an answer could not be read/);
    await service.close();
  } finally {
    for (const r of registries) await r.close();
    await redis.del(...names.map(hostKey));
    await redis.srem(HOST_SET, ...names);
  }
});

test("Put it back asks whose password each machine uses off the machines' own rows, as the registry gives them (#1762)", { skip }, async () => {
  const names = ["pd-fown-a", "pd-fown-b"], url = BASE.replace(/\/\d+$/, "").concat("/11"), USER = "machine-0a1b2c31", path = join(tempDir("pd-fleet-own-"), "valkey-machines.json");
  await redis.del(...KEYS, ...names.map(hostKey));
  let clock = 1_800_000_000_000;
  const worker = (name) => makeHostRegistry({ redis, name, now: () => clock }), a = worker(names[0]), b = worker(names[1]), again = worker(names[1]);
  const service = makeFleetUpgradeService({
    redis, dir: tempDir("pd-fleet-own-c-"), version: "5.10.0", self: () => null, doctorOf: async () => null, consoleRestart: { managed: () => true },
    hostRequests: { askHost: async () => ({ state: "planned", plan: { undo: true, stores: { triggers: 1, settings: 1, pauseWindows: 1, projects: 1 } } }) },
    fleet: { snapshot: async () => ({ queueCounts: [{ queue: "pi-jobs", paused: false, counts: { active: 0 } }] }) },
    readRows: async () => hostRowsOf((await readHosts({ url, prune: false, now: () => clock })).hosts), timers: { setTimer: () => ({ unref() {} }), clearTimer() {} },
  });
  const made = [];
  const linesAt = (place) => { const lines = makeJoinLines({ redis, paths: { triggersPath: join(dirname(path), "triggers.json") }, at: () => place, readEnv: () => ({ env: {} }) }); made.push(lines); return lines; };
  const back = (place) => act("fleet-upgrade-back").preview({ host: names[0] }, { ...ctxOf(service), a: { ...ctxOf(service).a, joinLines: linesAt(place) } });
  const here = { here: true, local: true, self: names[0] }, elsewhere = { here: false, local: false, self: "another" };
  try {
    await a.start({ version: "5.10.0", valkeyUser: "" });
    await b.start({ version: "5.10.0", valkeyUser: USER });
    writeFileSync(path, JSON.stringify({ v: 1, machines: [{ user: USER, hash: "1".repeat(64), name: names[1], at: clock, until: null, line: null }] }), { mode: 0o600 });
    const record = { ...upgrade({ machines: names.map((name) => ({ name, from: "5.9.0" })) }), phase: "machines", state: "stopped", reason: "asked" };
    await redis.set(FLEET_UPGRADE_KEY, JSON.stringify({ ...record, machines: [{ ...record.machines[0], state: "done", step: "doctor" }, record.machines[1]] }));
    assert.match((await back(here)).refusal, /^pd-fown-a has the queue, and pd-fown-b has a password of its own there\./);
    assert.match((await back(elsewhere)).summary.join("\n"), /\npd-fown-b has a password of its own for the queue\. If pd-fown-a is the machine with the queue/);
    // It started again on the shared one, as the refusal asks.
    clock += 60_000;
    await b.close();
    await again.start({ version: "5.10.0", valkeyUser: "" });
    const now = await back(here);
    assert.ok(now.summary, now.refusal);
    assert.doesNotMatch((await back(elsewhere)).summary.join("\n"), /password/);
  } finally {
    await service.close();
    for (const r of [a, b, again]) await r.close();
    for (const lines of made) await lines.close();
    await redis.call("ACL", "DELUSER", USER);
    await redis.del(...KEYS, ...names.map(hostKey));
    await redis.srem(HOST_SET, ...names);
  }
});
