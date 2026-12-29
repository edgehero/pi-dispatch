/**
 * The fleet upgrade's steps (issue #1361, `INT-FLEET-UPGRADE`), over a world of machines that behave as the host requests say.
 */
import assert from "node:assert/strict";
import { readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { failuresOf, FLEET_UPGRADE_FILE, FLEET_UPGRADE_KEY, FLEET_UPGRADE_LIMITS, backProblem, confirmedDigest, confirmedHere, driveFleetUpgrade, goOn, machinesFor, makeFleetUpgradeService, newFleetUpgrade, oldImages, parseFleetUpgrade, putBack, removeIntent, skewedRuns, stepFleetUpgrade, writeIntent, tookMs } from "../src/fleet-upgrade.mjs";
import { onWords, overWords, rerunAfterUpgrade, stoppedWords, waitingWords } from "../src/console/fleet-upgrade-actions.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const TO = "5.9.0";
const FROM = "5.8.1";

/** Machines, their queues and one console; `asked` is every apply in order. */
function worldOf(names, { own = null, console = FROM, active = 0 } = {}) {
  const w = {
    at: 1_000_000, asked: [], restarts: 0, version: console, refuse: {}, lastOf: {}, active,
    queues: { "pi-dispatch": false, held: true },
    m: Object.fromEntries(names.map((n, i) => [n, { version: FROM, startedAt: String(i), image: FROM, pulling: false, doctorAt: 5, failing: [], old: false, custom: false }])),
    now: () => w.at,
    counts: async () => Object.entries(w.queues).map(([queue, paused]) => ({ queue, paused, active: queue === "held" ? 0 : w.active })),
    pause: async () => { for (const q of Object.keys(w.queues)) w.queues[q] = true; return true; },
    resume: async (queue) => { w.queues[queue] = false; return true; },
    row: async (name) => (w.m[name].down ? null : { version: w.m[name].version, startedAt: w.m[name].startedAt }),
    doctor: async (name) => ({ at: w.m[name].doctorAt, failing: failuresOf(w.m[name].failing.map((label) => ({ id: "env.1", level: "fail", label }))) }),
    restartConsole: () => { w.restarts += 1; return own !== null; },
    async ask(name, op, phase, input) {
      const m = w.m[name];
      if (w.refuse[op]) return { state: "refused", reason: w.refuse[op] };
      const last = w.lastOf[`${name}:${op}`] ?? null;
      if (op === "image-pull" && m.old) return { state: "refused", reason: "unsupported" };
      if (op === "image-pull" && !m.custom && m.image === input.release) return { state: "unchanged", reason: "ready" };
      if (op === "image-pull" && m.pulling) return { state: "unchanged", reason: "running" };
      const plan = { last, undo: op === "upgrade" && input.version === FROM, setting: { kind: m.custom ? "custom" : m.unproven ? "default" : "official" }, repoint: !m.custom && !m.unproven };
      if (op === "image-pull" && m.has) return { state: "unchanged", reason: "ready", plan };
      if (phase === "plan") return { state: "planned", digest: "d".repeat(64), plan };
      w.asked.push(`${name} ${op}${input.release ? ` ${input.release}` : ""}${input.version ? ` ${input.version}` : ""}`);
      if (w.fails?.[op]) { w.lastOf[`${name}:${op}`] = { at: 77, state: "refused", reason: w.fails[op] }; return { state: "applied" }; }
      if (op === "image-pull") m.image = input.release;
      if (op === "upgrade") { m.version = input.version; m.startedAt += "r"; m.old = false; }
      if (op === "worker-restart") m.startedAt += "r";
      if (op === "doctor") m.doctorAt += 1;
      return { state: "applied" };
    },
  };
  return w;
}
const keysOf = (labels) => failuresOf(labels.map((label) => ({ level: "fail", label }))).map((f) => f.key);
const begin = (names, over = {}) => newFleetUpgrade({ to: TO, by: "ann", at: 1_000_000, pausedBefore: ["held"], id: "a".repeat(32), machines: names.map((name) => ({ name, from: FROM, own: name === over.own, podman: name === over.podman, failing: over.failing ?? [] })) });
/** Steps until it stands still; each saved record is read back as Valkey would give it. */
async function run(record, w, { max = 60 } = {}) {
  let r = record;
  const save = async (next) => { r = parseFleetUpgrade(JSON.stringify({ ...next, rev: r.rev + 1 })); return r; };
  for (let i = 0; i < max && r.state === "running"; i += 1) {
    const next = await stepFleetUpgrade(r, w, save);
    if (next.lost) continue;
    r = parseFleetUpgrade(JSON.stringify(next));
    assert.ok(r, "every record a step makes is one this release reads");
    w.at += 5_000;
  }
  return r;
}

test("two machines go one after another, image before worker, and only the queues that ran are resumed", async () => {
  const w = worldOf(["m1", "m2"]);
  const r = await run(begin(["m1", "m2"]), w);
  assert.equal(r.state, "done");
  assert.deepEqual(w.asked, ["m1 image-pull 5.9.0", "m1 upgrade 5.9.0", "m1 doctor", "m2 image-pull 5.9.0", "m2 upgrade 5.9.0", "m2 doctor"]);
  assert.deepEqual(w.queues, { "pi-dispatch": false, held: true });
  // Issue #1715: when each began and was done, one after the other.
  const [a, b] = r.machines;
  assert.ok(1_000_000 <= a.began && a.began < a.at && a.at <= b.began && b.began < b.at, JSON.stringify([a.began, a.at, b.began, b.at]));
  // A record of a release before that keeps no beginning; one that is not a time is no record.
  const older = parseFleetUpgrade(JSON.stringify({ ...r, machines: r.machines.map(({ began: _, ...m }) => m) }));
  assert.deepEqual(older.machines.map((m) => m.began ?? null), [null, null]);
});

test("how long a machine took leaves out what the upgrade stood still, and a time that cannot be so is none (#1715)", async () => {
  const MIN = 60_000;
  const w = worldOf(["m1"]);
  w.m.m1.failing = ["worker does not start"];
  let r = await run(begin(["m1"]), w);
  assert.ok(r.reason === "doctor-failed" && r.stoppedAt > r.machines[0].began && r.stoppedAt <= w.at, "it says since when it stands still");
  const before = r.stoppedAt - r.machines[0].began;
  // Ten hours later a person mended it, and goes on.
  w.at = r.stoppedAt + 600 * MIN;
  w.m.m1.failing = [];
  r = await run(goOn(r, { now: w.at }), w);
  const [m] = r.machines;
  assert.deepEqual([r.state, r.stoppedAt, m.stood], ["done", undefined, 600 * MIN]);
  assert.ok(m.at - m.began >= 600 * MIN && tookMs(r, m) >= before && tookMs(r, m) < 30 * MIN, String(tookMs(r, m)));
  const at = r.at;
  assert.equal(tookMs({ at }, { began: at, at: at + 5 * MIN }), 5 * MIN);
  for (const bad of [{ began: 5, at }, { began: at + 1, at }, { began: at, at: at + 1, stood: 2 }, { began: at, at: at + 1, stood: -1 }, { at }, { began: at }, { began: "1", at }]) assert.equal(tookMs({ at }, bad), null, JSON.stringify(bad));
});

test("it waits while a job runs and touches no machine, and a fleet somebody resumed stops it", async () => {
  const w = worldOf(["m1"], { active: 1 });
  let r = await run(begin(["m1"]), w, { max: 10 });
  assert.deepEqual([r.state, r.phase, w.asked], ["running", "wait", []]);
  w.queues["pi-dispatch"] = false;
  r = await run(r, w);
  assert.deepEqual([r.state, r.reason, w.asked], ["stopped", "resumed-meanwhile", []]);
  w.active = 0;
  r = await run(goOn(r), w);
  assert.equal(r.state, "done");
});

test("a machine that restarts and does not come back is written down once, by when it was first seen without a row, and forgotten when it reports", async () => {
  const w = worldOf(["m1"]);
  const ask = w.ask;
  w.ask = async (name, op, phase, input) => { const got = await ask(name, op, phase, input); if (op === "upgrade" && phase === "apply") { w.m.m1.version = FROM; w.m.m1.down = true; } return got; };
  let r = await run(begin(["m1"]), w, { max: 6 });
  assert.equal(r.machines[0].step, "worker");
  const { silent, asked } = r.machines[0];
  assert.ok(silent > asked);
  r = await run(r, w, { max: 5 });
  assert.equal(r.machines[0].silent, silent);
  w.m.m1.down = false;
  r = await run(r, w, { max: 1 });
  assert.equal(r.machines[0].silent, undefined);
});

test("counts that could not be read whole are never taken as no job running", async () => {
  const w = worldOf(["m1"]);
  w.counts = async () => null;
  const r = await run(begin(["m1"]), w, { max: 8 });
  assert.deepEqual([r.phase, w.asked, r.waits.why], ["wait", [], "unread"]);
  assert.match(waitingWords({ record: r }), /Not every queue can be read/);
});

test("while it waits it says for what, and a run of a machine that is gone is said apart", async () => {
  const w = worldOf(["m1"], { active: 1 });
  let r = await run(begin(["m1"]), w, { max: 3 });
  assert.match(waitingWords({ record: r }), /waits for the jobs that run on pi-dispatch/);
  const since = r.waits.since;
  r = await run(r, w, { max: 3 });
  assert.equal(r.waits.since, since, "the same reason is one wait");
  w.counts = async () => [{ queue: "pi-dispatch", paused: true, active: 0 }, { queue: "pi-dispatch@m9", paused: true, active: 1, gone: "m9" }];
  r = await run(r, w, { max: 2 });
  assert.match(waitingWords({ record: r }), /still counts as running for m9, which is not there any more, so nothing ends it\. Start that machine, and this goes on by itself\. Or stop this upgrade and end it, and then retire that machine from its page\.$/);
  assert.equal(r.phase, "wait");
  w.counts = async () => Object.keys(w.queues).map((queue) => ({ queue, paused: w.queues[queue], active: 0 }));
  r = await run(r, w);
  assert.deepEqual([r.state, r.waits, waitingWords({ record: r })], ["done", null, null]);
});

test("this console's own machine goes last, and the console that comes back goes on from there", async () => {
  const w = worldOf(["m1", "m2"], { own: "m1" });
  let r = begin(["m1", "m2"], { own: "m1" });
  assert.deepEqual(r.machines.map((m) => m.name), ["m2", "m1"]);
  r = await run(r, w, { max: 30 });
  assert.deepEqual([w.restarts, r.state, r.machines[1].step], [1, "running", "console"]);
  // The new process: nothing in memory, the same record, its own release now.
  w.version = TO;
  r = await run(r, w);
  assert.equal(r.state, "done");
  assert.equal(w.restarts, 1);
  assert.equal(w.asked.filter((a) => a === "m1 upgrade 5.9.0").length, 1);
});

test("a console that dies right after it asked asks nothing twice", async () => {
  for (const dies of ["image-pull", "upgrade", "doctor"]) {
    const w = worldOf(["m1"]);
    const ask = w.ask;
    let dead = false;
    let saved = null;
    w.ask = async (name, op, phase, input) => {
      const got = await ask(name, op, phase, input);
      if (op === dies && phase === "apply" && !dead) { dead = true; throw new Error("killed"); }
      return got;
    };
    let r = begin(["m1"]);
    const save = async (next) => { saved = parseFleetUpgrade(JSON.stringify({ ...next, rev: r.rev + 1 })); r = saved; return saved; };
    await assert.rejects(async () => { for (let i = 0; i < 30; i += 1) { r = parseFleetUpgrade(JSON.stringify(await stepFleetUpgrade(r, w, save))); w.at += 5_000; } }, /killed/);
    r = await run(saved, w);
    assert.equal(r.state, "done", dies);
    assert.equal(new Set(w.asked).size, w.asked.length, `${dies}: ${w.asked}`);
  }
});

test("a worker from before image-pull gets its image after its own upgrade, and starts once more on it", async () => {
  const w = worldOf(["m1"]);
  w.m.m1.old = true;
  const r = await run(begin(["m1"]), w);
  assert.equal(r.state, "done");
  assert.deepEqual(w.asked, ["m1 upgrade 5.9.0", "m1 image-pull 5.9.0", "m1 worker-restart", "m1 doctor"]);
});

test("an image of one's own is left and named", async () => {
  const w = worldOf(["m1"]);
  w.m.m1.custom = true;
  const r = await run(begin(["m1"]), w);
  assert.deepEqual([r.state, r.reason, r.machines[0].notes, w.m.m1.image, w.m.m1.version], ["done", "old-image", ["image-custom"], FROM, TO]);
  // Put back, it is left alone again, which is said as that and asks nobody for anything.
  const back = await run(putBack({ ...r, state: "stopped" }, "m1"), w);
  assert.deepEqual([back.machines[0].notes, w.m.m1.image, w.m.m1.version, oldImages(back)], [["image-kept"], FROM, FROM, []]);
  assert.match(overWords(r)[0], /^m1 still runs its jobs in the image it had[^]*set PI_JOB_IMAGE to ghcr\.io\/edgehero\/pi-job:5\.9\.0/);
});

test("an upgrade that leaves one machine on an image nobody can prove is the official one never ends as a plain done", async () => {
  for (const here of [false, true]) {
    const w = worldOf(["m1", "m2"]);
    w.m.m1.unproven = true;
    // The new image may be on that machine already, for another reason: its jobs still run the old one.
    if (here) w.m.m1.has = true;
    const r = await run(begin(["m1", "m2"]), w);
    assert.deepEqual([r.state, r.reason, oldImages(r), w.m.m1.image, w.m.m1.version, w.m.m2.image], ["done", "old-image", ["m1"], FROM, TO, TO], `${here}`);
  }
  const clean = await run(begin(["m1"]), worldOf(["m1"]));
  assert.deepEqual([clean.state, clean.reason, overWords(clean)], ["done", null, []]);
  const back = await run(putBack({ ...clean, state: "stopped", machines: clean.machines.map((m) => ({ ...m, notes: ["image-unproven"] })) }, "m1"), worldOf(["m1"]));
  assert.deepEqual(oldImages(back), [], "one that went back runs the release its image is of");
});

test("a step that ends badly stops the upgrade there, the next machine untouched and the queues paused", async () => {
  for (const [op, reason] of [["image-pull", "pull-failed"], ["upgrade", "process-failed"]]) {
    const w = worldOf(["m1", "m2"]);
    w.fails = { [op]: reason };
    let r = await run(begin(["m1", "m2"]), w);
    assert.deepEqual([r.state, r.reason, w.asked.some((a) => a.startsWith("m2")), w.queues["pi-dispatch"]], ["stopped", reason, false, true]);
    w.fails = {};
    r = await run(goOn(r), w);
    assert.equal(r.state, "done", `${op}: go on asks it again, whatever the last one said`);
  }
});

test("a disk that is held full stops it, and one that does not answer stops it after a while", async () => {
  const w = worldOf(["m1"]);
  w.refuse = { "image-pull": "disk-held" };
  assert.equal((await run(begin(["m1"]), w)).reason, "disk-held");
  w.refuse = { "image-pull": "host-did-not-answer" };
  const r = await run(begin(["m1"]), w);
  assert.deepEqual([r.reason, r.tries], ["host-did-not-answer", FLEET_UPGRADE_LIMITS.retries]);
});

test("a check that fails only since the upgrade stops it; one that failed before does not", async () => {
  const w = worldOf(["m1"]);
  w.m.m1.failing = ["key 3 is unset", "worker does not start"];
  const r = await run(begin(["m1"], { failing: keysOf(["key 12 is unset"]) }), w);
  assert.deepEqual([r.reason, r.machines[0].found], ["doctor-failed", ["worker does not start"]]);
  assert.equal((await run(goOn(r), w)).state, "done");
  assert.equal((await run(begin(["m1"], { failing: keysOf(["key 3 is unset", "worker does not start"]) }), worldOf(["m1"]))).state, "done");
});

test("a machine on Podman waits for a person's step", async () => {
  const w = worldOf(["m1"]);
  const r = await run(begin(["m1"], { podman: "m1" }), w);
  assert.deepEqual([r.reason, r.machines[0].step], ["units-by-hand", "units"]);
  assert.equal((await run(goOn(r), w)).state, "done");
});

test("one machine goes back, its image first, and the others are not taken on after it", async () => {
  const w = worldOf(["m1", "m2", "m3"]);
  w.m.m2.failing = ["worker does not start"];
  let r = await run(begin(["m1", "m2", "m3"]), w);
  assert.equal(r.reason, "doctor-failed");
  w.asked.length = 0;
  w.m.m2.failing = [];
  const put = putBack({ ...r, machines: r.machines.map((m) => ({ ...m, stood: 5 })) }, "m2").machines.find((m) => m.name === "m2");
  assert.deepEqual([put.began ?? null, put.at ?? null, put.stood ?? null], [null, null, null], "its way back is timed by itself (#1715)");
  r = await run(putBack(r, "m2"), w);
  assert.deepEqual(w.asked, ["m2 image-pull 5.8.1", "m2 upgrade 5.8.1", "m2 doctor"]);
  assert.deepEqual([r.state, r.reason, w.m.m1.version, w.m.m3.version, w.queues["pi-dispatch"]], ["stopped", "put-back", TO, FROM, true]);
  // One that is over: the queues run, and stay as they are.
  const w2 = worldOf(["m1"]);
  const done = await run(begin(["m1"]), w2);
  const back = await run(putBack(done, "m1"), w2);
  assert.deepEqual([back.state, w2.m.m1.version, w2.queues["pi-dispatch"]], ["done", FROM, false]);
});

test("after an end and a put back it stands still, and going on pauses the fleet again before it touches a machine", async () => {
  const w = worldOf(["m1", "m2"]);
  w.fails = { "image-pull": "pull-failed" };
  let r = await run(begin(["m1", "m2"]), w);
  w.fails = {};
  r = await run(goOn(r), w, { max: 6 });
  // Ended by a person: the queues run again, one of them paused since.
  r = { ...r, state: "ended", reason: null, resumedAt: w.at };
  r.machines[0].state = "done";
  w.queues = { "pi-dispatch": false, held: false, mine: true };
  r = await run(putBack(r, "m1"), w);
  assert.deepEqual([r.state, r.reason, w.m.m1.version, w.queues["pi-dispatch"]], ["stopped", "put-back", FROM, false]);
  w.asked.length = 0;
  w.active = 1;
  r = await run(goOn(r, { paused: ["mine"] }), w, { max: 6 });
  assert.deepEqual([r.phase, r.resumedAt, w.queues["pi-dispatch"], w.asked], ["wait", null, true, []], "no machine is touched while a job runs");
  w.active = 0;
  r = await run(r, w);
  assert.deepEqual([r.state, w.m.m2.version, w.m.m1.version, w.queues], ["done", TO, FROM, { "pi-dispatch": false, held: false, mine: true }]);
});

test("a machine cannot go back past a store its old release does not read, and what cannot be told is said so", () => {
  const m = { reads: { triggers: 22, settings: 2, pauseWindows: 1 }, stores: { triggers: 22, settings: 1, pauseWindows: 1, projects: 4 } };
  const now = { triggers: 22, settings: 1, pauseWindows: 1, projects: 4 };
  assert.equal(backProblem(m, now), null);
  assert.equal(backProblem(m, { ...now, settings: 2 }), null);
  assert.deepEqual(backProblem(m, { ...now, triggers: 24 }), { stores: ["triggers"], unread: [] });
  assert.deepEqual(backProblem(m, { ...now, projects: 5 }).stores, ["projects"], "no worker says what it reads of it: what it was then decides");
  assert.deepEqual(backProblem(m, { ...now, triggers: null }), { stores: [], unread: ["triggers"] });
  assert.deepEqual(backProblem({ ...m, stores: null }, now), { stores: [], unread: ["projects"] }, "an old worker said nothing of it, and it is past its first version");
  assert.equal(backProblem({ ...m, stores: null }, { ...now, projects: 1 }), null);
  assert.equal(backProblem(m, null).unread.length, 4);
});

test("which machines: every live one on an older release, and the rest with why not", () => {
  const rows = [{ name: "a", version: FROM, backends: { blessed: ["podman"] } }, { name: "b", version: TO }, { name: "c", version: "6.0.0" }, { name: "d", version: "" }, { name: "e", version: "5.7.0" }];
  const { take, leave } = machinesFor(rows, TO, { self: "a", only: ["a", "b", "c", "d"] });
  assert.deepEqual(take.map((m) => [m.name, m.own, m.podman]), [["a", true, true]]);
  assert.deepEqual(leave, [{ name: "b", why: "there" }, { name: "c", why: "newer" }, { name: "d", why: "no-version" }, { name: "e", why: "left-out" }]);
});

test("the runs an older receiver queued without a field, since it began", () => {
  const runs = [{ id: 1, at: 5, reason: "trigger-skew" }, { id: 2, at: 9, reason: "trigger-skew" }, { id: 3, at: 9, reason: "wait-skew" }, { id: 4, at: 9, reason: "cost-cap" }];
  assert.deepEqual(skewedRuns(runs, 6).map((r) => r.id), [2, 3]);
  // Until it ended: by when the job was queued, and where a run does not say that, by its refusal and a short time more.
  const end = Date.parse("2026-12-24T10:00:00Z");
  const run = (id, refused, queued) => ({ id, reason: "trigger-skew", endedAt: new Date(end + refused).toISOString(), ...(queued === undefined ? {} : { queuedAt: new Date(end + queued).toISOString() }) });
  const late = [run("in-line", 3_600_000, -1), run("after", 1_000, 1), run("unsaid", 60_000), run("unsaid-late", 3_600_000), run("in-time", -5, -10)];
  assert.deepEqual(skewedRuns(late, 6, end).map((r) => r.id), ["in-line", "unsaid", "in-time"]);
});

test("a console goes on only with what its own file names, under the lease, and a read-only one with nothing", async () => {
  const dir = tempDir("pd-fleet-");
  const record = begin(["m1"]);
  let kept = record;
  let leased = true;
  let gaveBack = 0;
  const store = { read: async () => ({ record: kept }), save: async (at, r) => { kept = { ...r, rev: at.rev + 1 }; return kept; }, lease: async () => leased, release: async () => { gaveBack += 1; } };
  const w = worldOf(["m1"]);
  const timers = { setTimer: () => ({ unref() {} }), clearTimer() {} };
  const drive = (over = {}) => driveFleetUpgrade({ store, world: w, dir, ...timers, ...over });
  // A record somebody wrote into Valkey: no file here names it.
  await drive().kick();
  assert.equal(w.queues["pi-dispatch"], false);
  writeIntent(dir, record);
  assert.equal(statSync(join(dir, FLEET_UPGRADE_FILE)).mode & 0o777, 0o600);
  // The same id with another release or another machine is not what was confirmed.
  for (const forged of [{ ...record, to: "9.9.9" }, { ...record, machines: [{ ...record.machines[0], name: "m9" }] }, { ...record, pausedBefore: [] }]) {
    assert.equal(confirmedHere(dir, forged), false);
    assert.notEqual(confirmedDigest(forged), confirmedDigest(record));
  }
  leased = false;
  for (const over of [{}, { readOnly: true }]) {
    const idle = drive(over);
    await idle.kick();
    await idle.close();
  }
  assert.equal(gaveBack, 0, "a console that never had the lease writes nothing as it ends");
  leased = true;
  await drive({ readOnly: true }).kick();
  assert.equal(w.queues["pi-dispatch"], false);
  const drives = drive();
  await drives.kick();
  await drives.close();
  assert.equal(gaveBack, 1);
  assert.equal(w.queues["pi-dispatch"], true);
  assert.equal(kept.phase, "wait");
  writeFileSync(join(dir, FLEET_UPGRADE_FILE), "{");
  assert.equal(confirmedHere(dir, record), false);
  assert.ok(readFileSync(join(dir, FLEET_UPGRADE_FILE)));
  // It stands still: this console's file goes, so whoever sets the record running again in Valkey starts nothing.
  kept = { ...record, state: "stopped", rev: 7 };
  writeIntent(dir, { ...record, rev: 8 });
  await drive().kick();
  assert.equal(confirmedHere(dir, record), true, "a Go on written since this look read the record stays");
  writeIntent(dir, kept);
  await drive().kick();
  assert.equal(confirmedHere(dir, record), false);
  w.queues["pi-dispatch"] = false;
  kept = { ...record, rev: 9 };
  await drive().kick();
  assert.equal(w.queues["pi-dispatch"], false);
});

test("a machine whose worker says this is its undo is not taken along, and one with none to undo is not put back", async () => {
  const w = worldOf(["m1"]);
  const ask = w.ask;
  let undo = true;
  w.ask = async (...at) => { const got = await ask(...at); return at[1] === "upgrade" && at[2] === "plan" ? { ...got, plan: { ...got.plan, undo } } : got; };
  const on = await run(begin(["m1"]), w);
  assert.deepEqual([on.state, on.reason], ["stopped", "not-newer"]);
  undo = false;
  w.m.m1.version = TO;
  const back = await run(putBack({ ...on, state: "stopped" }, "m1"), w);
  assert.deepEqual([back.state, back.reason], ["stopped", "nothing-to-put-back"]);
  assert.equal(w.asked.some((a) => a.includes(" upgrade ")), false);
});

test("a record another console wrote meanwhile: this one asks nothing", async () => {
  const w = worldOf(["m1"]);
  const record = { ...begin(["m1"]), phase: "machines" };
  assert.deepEqual([await stepFleetUpgrade(record, w, async () => null), w.asked], [{ lost: true }, []]);
});

test("an npm that left a machine half installed is said as that, and go on takes what a person mended", async () => {
  const w = worldOf(["m1"]);
  const { ask } = w;
  let broken = false;
  w.ask = async (name, op, phase, input) => {
    if (op !== "upgrade") return ask(name, op, phase, input);
    if (broken) return { state: "refused", reason: "not-npm-install" };
    if (phase === "apply") { broken = true; return { state: "applied" }; }
    return ask(name, op, phase, input);
  };
  const r = await run(begin(["m1"]), w);
  assert.deepEqual([r.state, r.reason, r.machines[0].step], ["stopped", "install-broken", "worker"]);
  assert.match(stoppedWords(r), /packages are half there\. .* do not restart it yet\. On m1, in its deployment folder, remove node_modules\/@edgehero and run npm install, then npx pi-dispatch service restart, and go on here\.$/);
  assert.equal((await run(goOn(r), w)).reason, "install-broken", "gone on with before it is mended, it says the same");
  w.m.m1.version = TO;
  assert.equal((await run(goOn(r), w)).state, "done");
});

test("go on says where it goes: on to the new release with who is left, or one machine back to its own", () => {
  const r = begin(["m1", "m2"]);
  r.machines[0].state = "done";
  assert.match(onWords(r)[0], /^It goes on to 5\.9\.0 with m2, from this console\.$/);
  assert.deepEqual(onWords(putBack(r, "m1")), ["It goes on putting m1 back to 5.8.1, from this console. Nothing else is touched meanwhile."]);
});

test("refused runs again: each through the action its own page has, one that fails named, the others go on, and nothing twice", async () => {
  const claims = {}, asked = [];
  const svc = {
    read: async () => ({ record: { ...begin(["m1"]), state: "done" } }),
    skewed: async () => ({ short: false, runs: ["a", "b", "c", "d", "e"].map((jobId) => ({ jobId, endedAt: "2026-12-24T00:00:00Z" })) }),
    reruns: async (ids) => Object.fromEntries(ids.filter((id) => claims[id]).map((id) => [id, claims[id]])),
    claimRerun: async (id) => (claims[id] ? false : (claims[id] = "asked", true)),
    settleRerun: async (id, ok) => { if (ok) claims[id] = "done"; else delete claims[id]; },
  };
  const rerun = () => ({
    preview: async ({ jobId }) => (jobId === "e" ? { refusal: "its issue is closed" } : { payload: { plan: { queue: "pi-jobs", for: jobId } }, expect: { digest: jobId }, reserve: { dollarsMicros: 1_000_000 } }),
    apply: async ({ target, payload, expect }) => {
      asked.push([target, payload.plan.for, expect.digest]);
      return target === "b" ? { invalid: "its plan changed" } : target === "c" ? Promise.reject(new Error("cut")) : { ok: true, queue: "pi-jobs" };
    },
  });
  const action = rerunAfterUpgrade({ rerun, doneSince: async () => new Set(["d"]), bulkReserve: (list) => ({ slots: list.length }), reserveTail: (r) => `, reserve $${r.dollarsMicros / 1e6}`, max: 10 });
  const ctx = { a: { fleetUpgrade: svc } };
  const seen = await action.preview({}, ctx);
  assert.deepEqual(seen.targets.map((t) => t.jobId), ["a", "b", "c"]);
  assert.deepEqual(seen.summary.slice(1, 5), ["a, queue pi-jobs, reserve $1", "b, queue pi-jobs, reserve $1", "c, queue pi-jobs, reserve $1", "Left out: d: a later run did its work; e: its issue is closed."]);
  assert.deepEqual([seen.reserve.slots, asked.length], [3, 0], "a preview queues nothing");
  const entry = { target: "fleet", targets: seen.targets, payload: seen.payload };
  // Two confirms at once: each run is asked once.
  const [one, two] = await Promise.all([action.apply(entry, ctx), action.apply(entry, ctx)]);
  assert.deepEqual(asked.filter(([id]) => id === "a"), [["a", "a", "a"]], "by its own plan and digest");
  assert.equal([...one.results, ...two.results].filter((r) => r.jobId === "a" && r.ok).length, 1);
  const all = [...one.results, ...two.results];
  assert.ok(all.some((r) => r.jobId === "b" && !r.ok && r.reason === "its plan changed") && all.some((r) => r.jobId === "c" && r.partial), "the ones after a failure went on");
  assert.equal(asked.filter(([id]) => id === "c").length, 1, "one that may have been queued is never asked twice");
  // What was queued, and what may have been, is not started again. What sent nothing may be.
  assert.deepEqual([claims.a, claims.c], ["done", "asked"]);
  delete claims.b;
  assert.deepEqual((await action.preview({}, ctx)).targets.map((t) => t.jobId), ["b"]);
  svc.read = async () => ({ record: begin(["m1"]) });
  assert.match((await action.preview({}, ctx)).refusal, /still open/);
});
