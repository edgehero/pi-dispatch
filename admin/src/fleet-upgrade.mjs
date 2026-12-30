/**
 * The fleet upgrade (issue #1361, `INT-FLEET-UPGRADE`, `DES-FLEET-UPGRADE-ONE-AT-A-TIME`): the order of `docs/upgrading.md` done
 * by the console, machine by machine, after one Confirm by a person.
 *
 *   pause    every queue is paused; the ones that were paused before stay paused at the end
 *   wait     no job runs any more
 *   per machine, this console's own last:
 *     image    `image-pull` of the release (a worker from before that kind gets it after its own upgrade, still paused)
 *     worker   `upgrade`, which installs, restarts the receiver and then the worker; done when its row says the release
 *     units    a machine that runs jobs on Podman: `pi-dispatch service install --force` there, a person's
 *     console  this console restarts itself; one on another machine is named for a person
 *     doctor   a run after it; a check that fails and did not fail before stops the upgrade
 *   resume   the queues that ran before
 *
 * NO SECOND WAY TO UPGRADE. Each step is a host request a person can ask of that machine alone, with its own plan and digest.
 *
 * PROGRESS IS IN VALKEY (`fleet:upgrade`), so it outlives this console's own restart, and each step LOOKS before it asks: what is
 * done already is not asked again, whoever did it. WHAT WAS CONFIRMED IS ON DISK (`FLEET_UPGRADE_FILE`, in the console's own
 * deployment folder): a console goes on only with the upgrade that file names, so a record somebody else wrote into Valkey
 * starts nothing. The place in Valkey is taken first and the file written after it, so a Start that comes second leaves the first
 * one's file alone. The file goes when the upgrade stands still: only a person's Go on writes it again. One console drives at a time
 * (a lease of `LEASE_MS`), and one upgrade is open per fleet. One that runs in Valkey and that no console goes on with says so
 * (`stranded`): Go on, on any console, takes it up.
 *
 * NOT BESIDE A MACHINE THAT CHANGES. A machine being renamed or retired marks itself in Valkey before it looks for an upgrade, and an
 * upgrade is in Valkey before it looks for such marks, so whichever comes second does not begin.
 *
 * A MACHINE LEFT ON AN OLD IMAGE is said at the end. Where `PI_JOB_IMAGE` names an image of the operator's own, or one this machine
 * cannot prove to be ours, its worker is upgraded and its jobs go on in that image, which a newer worker may settle at the floor. So
 * the record ends `done` with the reason `old-image`, and `overWords` names each such machine and what a person does there.
 *
 * STOPPED IS A STATE, NOT AN END: the queues stay paused until a person goes on, or ends it, which resumes them.
 */
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { QUEUE_KEY, queueKey } from "@edgehero/pi-dispatch/bullmq-internals";
import { FLEET_UPGRADE_KEY, hostChangingKey } from "@edgehero/pi-dispatch/machine-names";
import { makeQuestionPauseStore } from "@edgehero/pi-dispatch/question-pause";
import { UPGRADE_STORES, UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { compareVersions } from "@edgehero/pi-dispatch/updates";

export { FLEET_UPGRADE_KEY };
export const FLEET_UPGRADE_LEASE_KEY = "fleet:upgrade:lease";
/** The refused runs that were run again after an upgrade, by their job id: each is run again once. */
export const FLEET_UPGRADE_RERUNS_KEY = "fleet:upgrade:reruns";
export const FLEET_UPGRADE_FILE = ".pi-dispatch-fleet-upgrade.json";
export const LEASE_MS = 60_000;
export const TICK_MS = 5_000;
export const FLEET_UPGRADE_LIMITS = Object.freeze({ machines: 64, notes: 12, askAgainMs: 60_000, imageMs: 50 * 60_000, workerMs: 45 * 60_000, doctorMs: 15 * 60_000, consoleMs: 10 * 60_000, retries: 12 });
export const FLEET_UPGRADE_STATES = Object.freeze(["running", "stopped", "done", "ended"]);
export const FLEET_UPGRADE_PHASES = Object.freeze(["pause", "wait", "machines", "resume"]);
export const MACHINE_STEPS = Object.freeze(["image", "worker", "late-image", "late-restart", "units", "console", "doctor"]);

const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const isRelease = (v) => typeof v === "string" && UPGRADE_VERSION_RE.test(v);
const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const clone = (v) => JSON.parse(JSON.stringify(v));
const open = (record) => record !== null && ["running", "stopped"].includes(record.state);

/** A record as this release reads it, or null: another shape drives nothing. */
export function parseFleetUpgrade(raw) {
  let r;
  try { r = typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; }
  if (!object(r) || r.v !== 1 || !/^[a-f0-9]{32}$/.test(r.id ?? "") || !isRelease(r.to) || !FLEET_UPGRADE_STATES.includes(r.state) || !FLEET_UPGRADE_PHASES.includes(r.phase)) return null;
  if (!Number.isSafeInteger(r.rev) || !Number.isSafeInteger(r.at) || typeof r.by !== "string" || !Array.isArray(r.pausedBefore) || !r.pausedBefore.every((q) => typeof q === "string")) return null;
  if (!Array.isArray(r.machines) || r.machines.length === 0 || r.machines.length > FLEET_UPGRADE_LIMITS.machines) return null;
  if (!r.machines.every((m) => object(m) && NAME_RE.test(m.name ?? "") && isRelease(m.from) && MACHINE_STEPS.includes(m.step) && ["waiting", "going", "done"].includes(m.state) && Array.isArray(m.notes) && Array.isArray(m.failing))) return null;
  return r;
}

/**
 * Doctor's failures as two releases can be compared by: `{ key, text }`. A check's derived id (`egress.3`) is only its place in the
 * list, which another release's doctor numbers otherwise, so what tells them apart is the words, any number in them aside.
 */
export const failuresOf = (checks) => checks.filter((c) => c.level === "fail").map((c) => {
  const text = String(c.label ?? c.id).replace(/\s+/g, " ").slice(0, 160);
  return { key: createHash("sha256").update(text.replace(/\d+/g, "#")).digest("hex").slice(0, 16), text };
});

/** What a person confirmed: everything of a record that no step may change. */
export const confirmedDigest = (r) => createHash("sha256").update(JSON.stringify([r.id, r.to, r.by, r.at, r.pausedBefore, r.machines.map((m) => [m.name, m.from, m.own === true, m.podman === true])])).digest("hex");

/** A new upgrade's record. `machines` are `{ name, from, own, console, podman, reads, failing }` in the order they go; this console's is last. */
export function newFleetUpgrade({ to, by, at, pausedBefore, machines, id = randomBytes(16).toString("hex") }) {
  const ordered = [...machines.filter((m) => !m.own), ...machines.filter((m) => m.own)];
  return {
    v: 1, id, to, by, at, rev: 0, state: "running", phase: "pause", reason: null, tries: 0, pausedBefore: [...pausedBefore], waits: null, resumedAt: null,
    machines: ordered.map((m) => ({ name: m.name, from: m.from, own: m.own === true, console: m.own === true || m.console === true, podman: m.podman === true, reads: m.reads ?? {}, stores: m.stores ?? null, failing: m.failing ?? [], state: "waiting", step: "image", asked: null, back: false, lateImage: false, passed: [], notes: [] })),
  };
}

/** Whether a machine's console step is behind it. */
export const pastConsole = (m) => m.state === "done" || m.step === "doctor";
/**
 * The record as a console takes it up: `self` is the machine that console runs on, and `version` its release. A console restarts
 * itself and never another, so `own` is always the one that drives now, whoever began it. `console` stays on every machine a console
 * is known to run on: the one of another machine is a person's to restart, by that machine's name.
 */
export const takenUp = (record, { self = null, version = null } = {}) => ({
  ...record,
  machines: record.machines.map((m) => {
    const own = self !== null && m.name === self;
    const notes = own && !m.back && version === record.to ? m.notes.filter((n) => n !== "console-by-hand") : [...m.notes];
    // Its console step is behind it, taken while no console was known there: this one did not restart, so a person does it.
    if (own && version !== null && version !== (m.back ? m.from : record.to) && pastConsole(m) && !notes.includes("console-by-hand")) notes.push("console-by-hand");
    return { ...m, own, console: m.console === true || m.own === true || own, notes };
  }),
});

const CAS_LUA = `local cur = redis.call('GET', KEYS[1])
if ARGV[1] == '' then
  if cur then local ok, r = pcall(cjson.decode, cur); if ok and type(r) == 'table' and (r.state == 'running' or r.state == 'stopped') then return 0 end end
else
  if not cur then return 0 end
  local ok, r = pcall(cjson.decode, cur)
  if not ok or type(r) ~= 'table' or r.id ~= ARGV[1] or tostring(r.rev) ~= ARGV[2] then return 0 end
end
redis.call('SET', KEYS[1], ARGV[3])
if ARGV[4] ~= '0' then redis.call('EXPIRE', KEYS[1], ARGV[4]) end
return 1`;
const DROP_LUA = `local cur = redis.call('GET', KEYS[1])
if not cur then return 0 end
local ok, r = pcall(cjson.decode, cur)
if not ok or type(r) ~= 'table' or r.id ~= ARGV[1] then return 0 end
return redis.call('DEL', KEYS[1])`;
const LEASE_LUA = `local cur = redis.call('GET', KEYS[1])
if cur and cur ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2])
return 1`;
const LEASE_END_LUA = "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0";
const OVER_TTL_S = 30 * 86_400;

/** The record in Valkey: read, begun where none is open, and written only over the revision that was read. */
export function makeFleetUpgradeStore({ redis, me = randomBytes(8).toString("hex") }) {
  const write = async (record, id, rev) => Number(await redis.eval(CAS_LUA, 1, FLEET_UPGRADE_KEY, id, String(rev), JSON.stringify(record), open(record) ? "0" : String(OVER_TTL_S))) === 1;
  return {
    /** `{ record }`, null for none; `{ unreadable: true }` for one this release does not read, which nothing is written over by a step. */
    async read() {
      const raw = await redis.get(FLEET_UPGRADE_KEY);
      if (raw === null) return { record: null };
      const record = parseFleetUpgrade(raw);
      return record === null ? { record: null, unreadable: true } : { record };
    },
    begin: (record) => write(record, "", 0),
    /** One that was begun and is not to be: nothing of it stays. */
    drop: (record) => redis.eval(DROP_LUA, 1, FLEET_UPGRADE_KEY, record.id),
    /** Whether a console drives now. */
    driven: async () => Number(await redis.exists(FLEET_UPGRADE_LEASE_KEY)) === 1,
    async save(before, after) {
      const next = { ...after, rev: before.rev + 1 };
      return (await write(next, before.id, before.rev)) ? next : null;
    },
    lease: async () => Number(await redis.eval(LEASE_LUA, 1, FLEET_UPGRADE_LEASE_KEY, me, String(LEASE_MS))) === 1,
    release: async () => { await redis.eval(LEASE_END_LUA, 1, FLEET_UPGRADE_LEASE_KEY, me); },
  };
}

/** What this console confirmed, on its own disk: `{ id, rev, digest }`, `rev` the record's as it was confirmed. Written whole or not at all, for this account alone. */
export function writeIntent(dir, record, { fs = nodeFs } = {}) {
  const path = join(dir, FLEET_UPGRADE_FILE);
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify({ v: 1, id: record.id, rev: record.rev, digest: confirmedDigest(record) })}\n`, { mode: 0o600, flag: "wx" });
  fs.renameSync(tmp, path);
}
export function confirmedHere(dir, record, { fs = nodeFs } = {}) {
  try {
    const path = join(dir, FLEET_UPGRADE_FILE);
    if (!fs.lstatSync(path).isFile()) return false;
    const got = JSON.parse(fs.readFileSync(path, "utf8"));
    return got?.v === 1 && got.id === record.id && got.digest === confirmedDigest(record);
  } catch { return false; }
}
/** The file goes once its upgrade stands still, never one a person's Go on wrote after `record` was read. */
export function removeIntent(dir, record, { fs = nodeFs } = {}) {
  const path = join(dir, FLEET_UPGRADE_FILE);
  try { const got = JSON.parse(fs.readFileSync(path, "utf8")); if (got.id === record.id && got.rev <= record.rev) fs.rmSync(path, { force: true }); } catch { /* none, or not one of ours: it confirms nothing */ }
}

const LEFT_IMAGES = Object.freeze({ custom: "image-custom", default: "image-unproven" });
/** The same of a machine that goes back: nobody has to do anything for it, so it is no `oldImages`. */
const KEPT_IMAGE = "image-kept";
/** Why the image a machine's jobs run stays, by its `image-pull` plan, or null where the official one takes its place. */
export const leftImage = (plan) => (plan?.repoint === false ? LEFT_IMAGES[plan.setting?.kind] : null) ?? null;
/** The machines whose jobs this upgrade left on the image they had. */
export const oldImages = (r) => r.machines.filter((m) => m.notes.some((n) => Object.values(LEFT_IMAGES).includes(n))).map((m) => m.name);
const doneReason = (r) => (oldImages(r).length > 0 ? "old-image" : null);

/**
 * One look at an open upgrade and at most one thing asked: the record as it is afterwards. `world` is what it sees and asks:
 * `counts()` the queues `[{ queue, paused, active, gone }]` or null, `gone` the machine whose own queue it is and that is not live, `pause()`, `resume(queue)` true where it was done, `row(name)` a
 * machine's live row or null (undefined: not read), `ask(name, op, phase, input, expected)`, `doctor(name)` `{ at, failing }` or null, `version`
 * this console's release, `restartConsole()` false where nothing would start it again, `now()`.
 * `save(record)` keeps what is about to be asked BEFORE it is asked, so a console that dies in between looks for it afterwards.
 */
export async function stepFleetUpgrade(before, world, save) {
  const r = clone(before);
  const now = Number(world.now());
  const stop = (reason) => ({ ...r, state: "stopped", reason, waits: null, stoppedAt: now });
  if (r.state !== "running") return r;
  /** It goes on by itself, and until then this is why it does not: `why` and the queues or machines it is about. */
  const waits = (why, names) => { const about = [...names].sort().slice(0, 5); return { ...r, waits: r.waits?.why === why && String(r.waits.about) === String(about) ? r.waits : { why, about, since: now } }; };
  const again = (reason) => { r.tries += 1; return r.tries >= FLEET_UPGRADE_LIMITS.retries ? stop(reason) : r; };

  if (r.phase === "pause") {
    if (!(await world.pause())) return again("pause-failed");
    return { ...r, phase: "wait", tries: 0 };
  }
  if (r.phase === "wait") {
    const queues = await world.counts();
    if (queues === null) return waits("unread", []);
    // Somebody resumed the fleet meanwhile: a person's decision, never overruled by pausing again.
    if (queues.some((q) => !q.paused)) return stop("resumed-meanwhile");
    const busy = queues.filter((q) => q.active > 0);
    if (busy.length === 0) return { ...r, phase: "machines", waits: null };
    // A run on the own queue of a machine that is gone ends by nobody: said apart, for a person settles it.
    const gone = busy.filter((q) => typeof q.gone === "string");
    return gone.length === busy.length ? waits("gone", gone.map((q) => q.gone)) : waits("jobs", busy.map((q) => q.queue));
  }
  if (r.phase === "resume") {
    const queues = await world.counts();
    if (queues === null) return waits("unread", []);
    for (const { queue, paused } of queues) {
      if (paused && !r.pausedBefore.includes(queue) && !(await world.resume(queue))) return again("resume-failed");
    }
    return { ...r, state: "done", reason: doneReason(r), waits: null, resumedAt: r.resumedAt ?? now, endedAt: now };
  }

  const m = r.machines.find((x) => x.state !== "done");
  if (!m) return r.resumedAt !== null ? { ...r, state: "done", reason: doneReason(r), endedAt: now } : { ...r, phase: "resume", tries: 0 };
  m.state = "going";
  // Issue #1715: how long a machine took, for a person who waits for the next one. One of an earlier release says no beginning.
  m.began ??= now;
  const to = m.back ? m.from : r.to;
  const next = (step) => { m.step = step; m.asked = null; r.tries = 0; return r; };
  const note = (word) => { if (!m.notes.includes(word) && m.notes.length < FLEET_UPGRADE_LIMITS.notes) m.notes.push(word); };
  const late = (ms) => m.asked !== null && now - m.asked > ms;
  /** Since when a machine that restarts has no row: a restart has none for a moment, and one that does not come back stays without. */
  const heard = (row) => { if (row !== null) delete m.silent; else if (m.asked !== null) m.silent ??= now; };
  /** Ask a step's plan and, where it is planned and was not asked yet, its apply. */
  const ask = async (op, input, judge) => {
    const got = await world.ask(m.name, op, "plan", input);
    const seen = judge(got);
    if (seen) return seen;
    if (got?.state !== "planned") return ["host-did-not-answer", "unavailable", "registry-unread", "host-not-live"].includes(got?.reason) ? again(got.reason) : stop(got?.reason ?? "unavailable");
    if (m.asked !== null) return null;
    // Told by what changes there, never by the two machines' clocks.
    m.lastBefore = got.plan?.last?.at ?? null;
    m.asked = now;
    const kept = await save(r);
    if (kept === null) return { lost: true };
    r.rev = kept.rev;
    const did = await world.ask(m.name, op, "apply", input, got.digest);
    // An answer that did not come is looked for at the next steps; a refusal means nothing was done.
    if (did?.state === "refused") { m.asked = null; return did.reason === "plan-stale" || did.reason === "setup-busy" ? again(did.reason) : stop(did.reason); }
    return r;
  };
  /** The run this step asked for ended otherwise than well. */
  const ended = (last) => (last && m.asked !== null && last.at !== m.lastBefore && last.state !== "applied" ? stop(last.reason ?? last.state) : null);

  if (m.step === "image" || m.step === "late-image") {
    const after = m.step === "image" ? "worker" : "late-restart";
    const out = await ask("image-pull", { release: to }, (got) => {
      // Whose image its jobs run is said by that machine: one that is not ours is left, whether the official one is there or not.
      const left = leftImage(got?.plan);
      if (left) note(m.back ? KEPT_IMAGE : left);
      if (got?.state === "unchanged") return got.reason === "running" ? (late(FLEET_UPGRADE_LIMITS.imageMs) ? stop("timed-out") : r) : next(after === "late-restart" && m.asked === null ? "units" : after);
      // A worker from before this kind takes its image once it runs the new release; nothing runs meanwhile.
      if (m.step === "image" && ["unsupported", "invalid-request", "host-takes-no-requests"].includes(got?.reason)) { m.lateImage = true; return next("worker"); }
      if (got?.state === "planned" && left) return next(after === "late-restart" ? "units" : after);
      return got?.state === "planned" ? ended(got.plan?.last) : null;
    });
    if (out !== null) return out;
    return late(FLEET_UPGRADE_LIMITS.askAgainMs) ? stop("not-started") : r;
  }
  if (m.step === "worker") {
    const row = await world.row(m.name);
    if (row === undefined) return r;
    heard(row);
    if (row?.version === to) return next(m.lateImage && !m.back ? "late-image" : "units");
    // Its row is gone while it restarts, and its npm runs for minutes: it is asked how it goes once a minute.
    if (m.asked !== null && (row === null || now - (m.looked ?? m.asked) < FLEET_UPGRADE_LIMITS.askAgainMs)) return late(FLEET_UPGRADE_LIMITS.workerMs) ? stop("timed-out") : r;
    if (m.asked !== null) m.looked = now;
    const out = await ask("upgrade", { version: to }, (got) => {
      if (got?.reason === "upgrading" || got?.reason === "restarting") return late(FLEET_UPGRADE_LIMITS.workerMs) ? stop("timed-out") : r;
      if (got?.state === "unchanged") return r;
      // It was an npm install when the upgrade began (its start asked), so npm itself left it half done since.
      if (got?.reason === "not-npm-install") return stop("install-broken");
      if (got?.state !== "planned") return null;
      // Back is only ever to the exact versions that machine's own last upgrade replaced.
      if (m.back !== (got.plan?.undo === true)) return stop(m.back ? "nothing-to-put-back" : "not-newer");
      if (got.plan?.console === true) m.console = true;
      if (got.plan?.receiver === "not-ours") note("receiver-by-hand");
      return ended(got.plan?.last);
    });
    if (out !== null) return out;
    return late(FLEET_UPGRADE_LIMITS.workerMs) ? stop("timed-out") : r;
  }
  if (m.step === "late-restart") {
    const row = await world.row(m.name);
    if (row === undefined) return r;
    heard(row);
    if (m.asked !== null) return row !== null && row.startedAt !== m.startedBefore ? next("units") : late(FLEET_UPGRADE_LIMITS.consoleMs) ? stop("timed-out") : r;
    if (row === null) return again("host-not-live");
    m.startedBefore = row.startedAt;
    return (await ask("worker-restart", { mode: "drained", deadlineMin: 30 }, () => null)) ?? r;
  }
  if (m.step === "units") {
    if (!m.podman || m.passed.includes("units")) return next("console");
    return stop("units-by-hand");
  }
  if (m.step === "console") {
    // An older console may not know this record, so it would never end it: after a going back a person restarts it.
    if (m.back) { if (m.own || m.console) note("console-by-hand"); return next("doctor"); }
    if (m.passed.includes("console")) return next("doctor");
    // One of another machine is not this console's to restart, and whether it runs the new release is not known here.
    if (!m.own) { if (m.console) note("console-by-hand"); return next("doctor"); }
    if (world.version === to) return next("doctor");
    if (m.asked !== null) return late(FLEET_UPGRADE_LIMITS.consoleMs) ? stop("console-by-hand") : r;
    m.asked = now;
    const kept = await save(r);
    if (kept === null) return { lost: true };
    r.rev = kept.rev;
    return world.restartConsole() ? r : stop("console-by-hand");
  }
  // doctor
  const seen = await world.doctor(m.name);
  if (m.asked !== null && seen !== null && seen.at !== m.doctorBefore) {
    const fresh = seen.failing.filter((f) => !m.failing.includes(f.key));
    if (fresh.length > 0 && !m.passed.includes("doctor")) { m.found = fresh.slice(0, 3).map((f) => f.text); return stop("doctor-failed"); }
    m.state = "done";
    m.asked = null;
    m.at = now;
    // One that went back stands apart: the others are not taken on by themselves after it, least of all with the queues running.
    return m.back && (r.resumedAt === null || r.machines.some((x) => x.state !== "done")) ? stop("put-back") : r;
  }
  if (m.asked === null) m.doctorBefore = seen?.at ?? null;
  if (m.asked !== null) return late(FLEET_UPGRADE_LIMITS.doctorMs) ? stop("doctor-silent") : r;
  return (await ask("doctor", {}, () => null)) ?? r;
}

/** The record at work again. The time it stood still is no time a machine took (issue #1715): each that was half way keeps how much of it there was. */
function goesOnFrom(record, now) {
  const { stoppedAt, ...r } = clone(record);
  const stood = Number.isSafeInteger(stoppedAt) ? Math.max(0, now - stoppedAt) : 0;
  for (const m of r.machines) if (m.state === "going" && Number.isSafeInteger(m.began)) m.stood = (m.stood ?? 0) + stood;
  return { ...r, state: "running", reason: null, tries: 0, waits: null };
}
/** How long a machine took, in milliseconds, or null: not said by an earlier release, or times that cannot be so. */
export function tookMs(record, m) {
  const times = [m.began, m.at, m.stood ?? 0];
  if (!times.every((n) => Number.isSafeInteger(n)) || m.began < record.at || m.at < m.began || m.stood < 0 || m.stood > m.at - m.began) return null;
  return m.at - m.began - (m.stood ?? 0);
}

/** Whether a Go on pauses the fleet again first: its queues run, since it was ended or done, and a machine has yet to be upgraded. */
export const pausesAgain = (record) => record.resumedAt !== null && record.machines.find((x) => x.state !== "done")?.back === false;
/**
 * A person's Go on: the step it stopped at is looked at afresh, and one only a person could do counts as done by them. `paused` are
 * the queues paused now, which stay paused at the end where the fleet is paused again.
 */
export function goOn(record, { paused = record.pausedBefore, now = Date.now() } = {}) {
  const r = goesOnFrom(record, now);
  if (pausesAgain(record)) return { ...r, phase: "pause", resumedAt: null, pausedBefore: [...paused] };
  // A fleet somebody resumed is paused again first, by this person's own word.
  if (record.reason === "resumed-meanwhile") return { ...r, phase: "pause" };
  const m = r.machines.find((x) => x.state !== "done");
  if (m && r.phase === "machines") {
    if (record.reason === "units-by-hand") m.passed.push("units");
    if (record.reason === "console-by-hand") m.passed.push("console");
    if (["doctor-failed", "doctor-silent"].includes(record.reason)) m.passed.push("doctor");
    if (record.reason === "doctor-silent") { m.state = "done"; m.notes.push("doctor-silent"); }
    if (record.reason !== "asked" || m.step === "doctor") { m.asked = null; delete m.looked; delete m.silent; }
    delete m.found;
  }
  return r;
}

/** One machine goes back to the release it had: its image, then its worker, then doctor. Only on an upgrade that stands still. */
export function putBack(record, name, { now = Date.now() } = {}) {
  const r = { ...goesOnFrom(record, now), phase: "machines" };
  const at = r.machines.findIndex((m) => m.name === name);
  const [m] = r.machines.splice(at, 1);
  const cut = Math.max(0, r.machines.findIndex((x) => x.state !== "done"));
  // It goes next, and a machine that was half way keeps its place behind it.
  r.machines.splice(r.machines.every((x) => x.state === "done") ? r.machines.length : cut, 0, { ...m, back: true, state: "going", step: "image", asked: null, lateImage: false, passed: [], notes: m.notes.filter((n) => !Object.values(LEFT_IMAGES).includes(n)), looked: undefined, silent: undefined, found: undefined, began: undefined, at: undefined, stood: undefined });
  return r;
}

/**
 * Why a machine cannot go back to the release it had, or null. The new release writes a store in a shape the old one does not read
 * only when something new is used, so it is told by that machine's own files, as its worker says them now (`storesNow`): the version of
 * each against what the old worker said it reads, or else the version it had when the upgrade began. `unread` are the ones that cannot
 * be told: not read, or past the first version with nothing known of what the old release takes.
 */
export function backProblem(machine, storesNow) {
  const newer = [];
  const unread = [];
  for (const store of UPGRADE_STORES) {
    const now = storesNow?.[store];
    const known = [machine.reads?.[store], machine.stores?.[store]].find((v) => Number.isSafeInteger(v));
    if (!Number.isSafeInteger(now) || (known === undefined && now > 1)) unread.push(store);
    else if (now > (known ?? 1)) newer.push(store);
  }
  return newer.length + unread.length > 0 ? { stores: newer, unread } : null;
}

const instant = (at) => (typeof at === "string" ? Date.parse(at) : Number(at));
const instantOf = (run) => instant(run.endedAt ?? run.startedAt ?? run.at);
/** How long after an upgrade's end a run may still be refused for a job that was in line at the end, where the run does not say when it was queued. */
export const SKEW_LATE_MS = 10 * 60_000;
/**
 * The runs refused because an older receiver queued them without a field, of one upgrade: refused after it began, and queued before it
 * ended. One queued after that has another cause, and is not this upgrade's to run again. Each has its own Run again, with its reserve.
 */
export const SKEW_REASONS = Object.freeze(["trigger-skew", "wait-skew"]);
export const skewedRuns = (runs, since, until = Infinity) => (Array.isArray(runs) ? runs : []).filter((run) => SKEW_REASONS.includes(run?.reason) && instantOf(run) >= since && (Number.isFinite(instant(run.queuedAt)) ? instant(run.queuedAt) <= until : instantOf(run) <= until + SKEW_LATE_MS));

/** Which machines an upgrade to `to` takes: every live one on an older release. The rest are named with why not. */
export function machinesFor(rows, to, { self = null, only = null } = {}) {
  const take = [];
  const leave = [];
  for (const h of rows) {
    if (only !== null && !only.includes(h.name)) { leave.push({ name: h.name, why: "left-out" }); continue; }
    if (!isRelease(h.version)) leave.push({ name: h.name, why: "no-version" });
    else if (compareVersions(h.version, to) >= 0) leave.push({ name: h.name, why: compareVersions(h.version, to) === 0 ? "there" : "newer" });
    else take.push({ name: h.name, from: h.version, own: h.name === self, podman: h.backends?.blessed?.includes("podman") === true, reads: h.reads ?? {}, failing: h.failing ?? [] });
  }
  return { take, leave };
}

/**
 * What drives an open upgrade in this console: a look every `TICK_MS`, one at a time, only under the lease and only the upgrade
 * this console's own file names. `kick()` looks at once. `close()` ends the timer and gives the lease back, and waits
 * 5 seconds at most for a step that is being asked: the record says it was, and the next console looks how it ended.
 */
export function driveFleetUpgrade({ store, world, dir, fs = nodeFs, readOnly = false, log = () => {}, everyMs = TICK_MS, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let closed = readOnly;
  let going = null;
  // Given back only where it was taken: a console that drives nothing writes nothing, at its end neither.
  let held = false;
  const giveBack = async () => { if (!held) return; held = false; await store.release(); };
  async function look() {
    const { record } = await store.read();
    if (record === null || !confirmedHere(dir, record, { fs })) return false;
    // It stands still, so nobody but a person sets it going again: what this console had confirmed is over.
    if (record.state !== "running") { removeIntent(dir, record, { fs }); return false; }
    held = await store.lease();
    if (!held) return true;
    let at = record;
    const save = async (r) => { const kept = await store.save(at, r); if (kept) at = kept; return kept; };
    const after = await stepFleetUpgrade(record, world, save);
    if (after.lost) return true;
    if (JSON.stringify({ ...after, rev: 0 }) !== JSON.stringify({ ...at, rev: 0 })) {
      const kept = await save(after);
      if (kept && (kept.state !== record.state || kept.phase !== record.phase)) log("fleet_upgrade", { to: kept.to, state: kept.state, phase: kept.phase, reason: kept.reason });
    }
    if (after.state !== "running") await giveBack();
    return true;
  }
  const tick = () => (going ??= look().catch(() => true).finally(() => { going = null; }));
  const plan = () => { if (!closed && timer === null) { timer = setTimer(async () => { timer = null; await tick(); plan(); }, everyMs); timer?.unref?.(); } };
  plan();
  return {
    kick: () => (closed ? Promise.resolve(false) : tick()),
    async close() { closed = true; if (timer !== null) clearTimer(timer); timer = null; await Promise.race([going, new Promise((resolve) => { setTimeout(resolve, 5_000).unref?.(); })]); await giveBack().catch(() => {}); },
  };
}

const STORE_FIELDS = Object.freeze({ triggers: "triggersVersion", settings: "settingsVersion", pauseWindows: "pauseWindowsVersion" });

/**
 * The upgrade over this console's own reads and requests. `readRows()` the registry's live rows, or null where they were not read whole; `fleet`
 * the fleet reader (its pause and resume, one rule with the pages'); `doctorOf(name)` a machine's published doctor record or null.
 */
export function makeFleetUpgradeService({ redis, fleet, hostRequests, readRows, doctorOf, dir, version, self = () => null, consoleRestart, readOnly = false, fs = nodeFs, now = Date.now, log = () => {}, timers = {}, store = makeFleetUpgradeStore({ redis }) }) {
  // Issue #1567: an active job that only waits in a paused sandbox, for hours, is not waited for: its worker's restart closes it, and its
  // question stays open. One that cannot be told is waited for.
  const pauses = makeQuestionPauseStore({ redis, now, log });
  const working = async (queue, active) => (active > 0 ? Math.max(0, active - (await pauses.resting(queue, await redis.lrange(queueKey(queue, QUEUE_KEY.active), 0, -1))).size) : active);
  const counts = async () => {
    const got = await fleet.snapshot({ switchQueues: true }).catch(() => null);
    // A read that was short may miss a queue whose jobs run: it says nothing, rather than that none do.
    if (!Array.isArray(got?.queueCounts) || got.queue?.fleetDegraded || got.switchIncomplete || got.switchTruncated || got.queueErrors?.length > 0) return null;
    const queues = await Promise.all(got.queueCounts.map(async (q) => ({ queue: q.queue, paused: q.paused === true, active: await working(q.queue, Number(q.counts?.active ?? 0)) }))).catch(() => null);
    if (queues === null) return null;
    // Whose own queue it is, where that machine is not live: nobody ends what is active there.
    if (!queues.some((q) => q.active > 0 && q.queue.includes("@"))) return queues;
    const rows = await readRows().catch(() => null);
    return queues.map((q) => { const host = q.queue.slice(q.queue.indexOf("@") + 1); return rows !== null && q.active > 0 && q.queue.includes("@") && !rows.some((h) => h?.name === host) ? { ...q, gone: host } : q; });
  };
  const doctor = async (name) => {
    const got = await doctorOf(name).catch(() => null);
    return got ? { at: got.at, failing: failuresOf(got.checks) } : null;
  };
  /** The machines that are being renamed or retired now, live or not. Throws where that was not read. */
  const changing = async () => {
    const names = new Set();
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", hostChangingKey("*"), "COUNT", 1000);
      cursor = next;
      for (const key of keys) names.add(key.slice(hostChangingKey("").length));
    } while (cursor !== "0");
    return [...names].filter((name) => NAME_RE.test(name)).sort();
  };
  const plan = (host, release, who, more = {}) => hostRequests.askHost({ host, op: "upgrade", phase: "plan", input: { version: release, ...more }, by: who });
  let by = "console";
  const world = {
    now, counts, doctor, version,
    pause: async () => { const got = await fleet.pause(); return !got?.refused && got?.results?.length > 0 && got.results.every((r) => r.res?.ok === true); },
    resume: async (queue) => { const got = await fleet.pauseQueue({ queue, paused: false }).catch(() => null); return got?.ok === true; },
    async row(name) {
      const rows = await readRows().catch(() => null);
      return rows === null ? undefined : rows.find((h) => h?.name === name) ?? null;
    },
    // The person's Confirm of the whole upgrade is what stands behind each step's own.
    ask: (host, op, phase, input, expected) => hostRequests.askHost({ host, op, phase, input: op === "image-pull" && phase === "apply" ? { ...input, confirm: { at: Number(now()), name: host } } : input, ...(phase === "apply" ? { expected } : {}), by }),
    restartConsole: () => { if (consoleRestart?.managed?.() !== true) return false; consoleRestart.schedule(); return true; },
  };
  const driver = driveFleetUpgrade({ store: { ...store, async read() { const got = await store.read(); if (got.record) by = got.record.by; return got; } }, world, dir, fs, readOnly, log, ...timers });
  return {
    version, self, counts, changing,
    consoleManaged: () => consoleRestart?.managed?.() === true,
    /** The record, and `stranded` where it runs in Valkey and no console goes on with it: this one never confirmed it, and none drives. */
    async read() {
      const got = await store.read();
      if (got.record?.state !== "running" || confirmedHere(dir, got.record, { fs }) || (await store.driven())) return got;
      return { ...got, stranded: true };
    },
    /** The live machines with what their release reads, which checks fail on them now and their running jobs, or null where they were not read. */
    async rows() {
      const rows = await readRows().catch(() => null);
      if (rows === null) return null;
      return Promise.all(rows.map(async (h) => ({
        name: h.name, version: h.version, backends: h.backends ?? null,
        // Whose password it uses for Valkey and since when, for who is shut out by a release that knows no such list (#1762, `own-passwords.mjs`).
        valkeyUser: h.valkeyUser ?? null, startedAt: h.startedAt ?? null,
        reads: Object.fromEntries(Object.entries(STORE_FIELDS).flatMap(([store_, field]) => (/^\d{1,6}$/.test(String(h[field] ?? "")) ? [[store_, Number(h[field])]] : []))),
        failing: ((await doctor(h.name))?.failing ?? []).map((f) => f.key),
        // Its running jobs, for the sandboxes among them that wait: its restart closes those, and every preview of one says so.
        jobs: h.jobs ?? null, jobsMore: h.jobsMore ?? null, jobsUnreadable: h.jobsUnreadable === true,
      })));
    },
    planUpgrade: plan,
    /** The same plan with the versions its own files have now, or without them from a worker that does not know the question. */
    async planWithStores(host, release, who) {
      const got = await plan(host, release, who, { stores: true });
      return got?.reason === "invalid-request" ? plan(host, release, who) : got;
    },
    planImage: (host, release, who) => hostRequests.askHost({ host, op: "image-pull", phase: "plan", input: { release }, by: who }),
    /**
     * Begin: `{ begun: true }`, or `{ begun: false }` where one is open already, `{ begun: false, changing }` where a machine changes its name
     * or leaves. The fleet's one place first, then this console's file: a second Start touches nothing of the first's. What fails
     * after the place was taken gives it back; a console that ends in between leaves a record that `stranded` says.
     */
    async start(record) {
      if (!(await store.begin(record))) return { begun: false };
      try {
        const busy = await changing();
        if (busy.length > 0) { await store.drop(record); return { begun: false, changing: busy }; }
        writeIntent(dir, record, { fs });
      } catch (error) { await store.drop(record).catch(() => {}); throw error; }
      void driver.kick();
      return { begun: true };
    },
    /** A person's change of an open upgrade, over the revision they saw: the record as kept, or null where it moved meanwhile. */
    async change(before, after) {
      // Whoever sets it going drives it from here: another console's file does not confirm this record any more.
      const kept = await store.save(before, after.state === "running" ? takenUp(after, { self: self(), version }) : after);
      if (kept === null) return null;
      if (kept.state === "running") { writeIntent(dir, kept, { fs }); void driver.kick(); }
      return kept;
    },
    /** The runs refused since `since` for want of a field, of jobs queued until `until`, newest first: `{ runs, short }`, `short` where not all could be read. */
    async skewed(since, until) {
      const runs = [];
      for (let before = null, pages = 0; pages < 20; pages += 1) {
        const got = await fleet.runsPage({ before, limit: 100, match: (run) => skewedRuns([run], since, until).length > 0 });
        if (!Array.isArray(got?.runs) || got.unreachable) return { runs, short: true };
        runs.push(...got.runs);
        if (got.next === null || got.next <= since || runs.length > 200) return { runs, short: runs.length > 200 };
        before = got.next;
      }
      return { runs, short: true };
    },
    /** Which of `ids` were run again already, or were asked to be with no end known: `{ id: "done" | "asked" }`. */
    async reruns(ids) {
      if (ids.length === 0) return {};
      const got = await redis.hmget(FLEET_UPGRADE_RERUNS_KEY, ...ids);
      return Object.fromEntries(ids.flatMap((id, i) => (got[i] ? [[id, got[i] === "done" ? "done" : "asked"]] : [])));
    },
    /** One run is run again once: `claim` answers whether it is this caller's to do, `settle` how it ended. */
    async claimRerun(id) {
      const mine = Number(await redis.hsetnx(FLEET_UPGRADE_RERUNS_KEY, id, "asked")) === 1;
      await redis.expire(FLEET_UPGRADE_RERUNS_KEY, OVER_TTL_S);
      return mine;
    },
    async settleRerun(id, done) {
      if (!done) return void (await redis.hdel(FLEET_UPGRADE_RERUNS_KEY, id));
      await redis.hset(FLEET_UPGRADE_RERUNS_KEY, id, "done");
      await redis.expire(FLEET_UPGRADE_RERUNS_KEY, OVER_TTL_S);
    },
    resumeQueue: world.resume,
    kick: driver.kick,
    close: driver.close,
  };
}
