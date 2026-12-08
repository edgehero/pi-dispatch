import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { keyedRedis, quietQueue, registryKeys } from "./helpers/fleet-reader-fakes.mjs";
import { WAITING_QUEUES_MAX, createFleetReader, readHeldJobs } from "../src/read-model.mjs";
import { readOperationalTool, readHeldForAgent, heldForAgent } from "../src/tool-reads.mjs";
import { toolActionRequest } from "../src/tool-actions.mjs";
import { readLiveHosts } from "@edgehero/pi-dispatch/host-registry";
import { HELD_SET, jobKey } from "@edgehero/pi-dispatch/wait-state";

/**
 * The agent's operational reads over a REAL fleet reader (issue #963): unread is not empty. Each degraded state is the
 * one `createFleetReader` makes itself from a seam that fails (a host registry whose SMEMBERS rejects, a keyspace scan
 * that rejects, a `readLiveHostsFn` that throws), so the keys the tools read are the keys the reader sets. Every clock is
 * injected, the registry reader's included.
 */
const AT = Date.UTC(2026, 10, 21, 12);
const MIN = 60_000;
const PTTL = 45_000; // a row whose expiry was set 45 s ago (HOST_TTL_MS 90 s)

function paths() {
  const logsDir = tempDir("pd-963-reads-");
  return { valkeyUrl: "redis://unused", logsDir, triggersPath: join(logsDir, "none.json"), schedulerStallMax: 2 };
}

/**
 * A real fleet reader over `keys`. `registryDown()` and `scanDown()` fail the registry's SMEMBERS and the keyspace
 * SCAN; `failed` is each queue's failed jobs; `clock` an object whose `t` is the reader's now; `pttl` a host row's PTTL
 * (-1: no expiry); `built`, when given, gets the name of each queue the reader builds; `errored` names the queues whose
 * paused read Valkey answers with WRONGTYPE (a meta key that holds a string); `jobs` is each queue's jobs by id, each
 * with the state BullMQ says it is in, for a lookup by id.
 */
function readerOver(keys, { registryDown, scanDown, failed, clock = { t: AT }, readLiveHostsFn, redis: wrap = (r) => r, pttl = PTTL, built = null, errored = [], jobs = {} } = {}) {
  const redis = wrap(keyedRedis(keys, { registryDown, scanDown, pttlOf: (key) => (key.startsWith("host:h:") ? pttl : -1) }));
  const make = quietQueue([], { failed });
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  return createFleetReader(paths(), {
    makeQueueFn: (c, opts) => {
      built?.push(opts?.name ?? "pi-jobs");
      const q = { ...make(c, opts), async getJob(id) { const state = jobs[opts?.name ?? "pi-jobs"]?.[id]; return state ? { id, data: {}, opts: {}, getState: async () => state } : null; } };
      return errored.includes(q.name) ? { ...q, isPaused: wrongtype } : q;
    },
    parseConnectionFn: () => ({}),
    redisFn: () => redis,
    readLiveHostsFn: readLiveHostsFn ?? ((r, opts) => readLiveHosts(r, { ...opts, now: () => clock.t })),
    nowFn: () => clock.t,
    readOnly: true,
  });
}

// The tool's own read over `reader`, which it disposes after; `readKept` leaves it open for a second read.
const read = (kind, reader) => readOperationalTool(kind, { paths: paths(), reads: { fleet: () => reader } });
const readKept = (kind, reader) => readOperationalTool(kind, { paths: paths(), fleet: reader });

// A host row as a worker writes it: every field a string, its jobs (oldest first) and sandboxes JSON.
const row = (extra = {}) => ({
  version: "5.4.2",
  beatAt: String(AT - PTTL),
  budgetMemMiB: "8192",
  backends: "blessed=local",
  jobs: JSON.stringify([
    { id: "r0", at: AT - 9 * MIN, o: 1, v: "local", m: 4096, s: AT - 2 * MIN },
    { id: "r1", at: AT - 5 * MIN, m: 2048 },
  ]),
  jobsMore: "0",
  sandboxes: JSON.stringify([{ id: "r9", v: "local", until: AT + 60 * MIN, pin: true }]),
  ...extra,
});

// --- dispatch_hosts ---------------------------------------------------------------------------------------------------

test("dispatch_hosts read now: available, the read's instant, each beat from the row's age, a job's venue from `v`", async () => {
  const got = await read("hosts", readerOver(registryKeys({ mini1: row() })));
  assert.equal(got.unavailable, false);
  assert.equal(got.readAt, AT);
  const [h] = got.hosts;
  assert.equal(h.name, "mini1");
  assert.equal(h.beatAgeMs, PTTL, "Valkey's own measure of the row's age");
  assert.equal(h.beat, AT - PTTL, "the read's instant less that age, never null for a row that beat");
  assert.deepEqual(h.jobs.map((j) => [j.jobId, j.backend, j.orphan]), [["r0", "local", true], ["r1", null, false]]);
  assert.deepEqual(h.kept, [{ id: "r9", backend: "local", until: AT + 60 * MIN, pinned: true }]);
});

test("dispatch_hosts: a row with no expiry is aged by its own beat (`staleMs`), and one with neither has no beat, never the read's instant", async () => {
  const { beatAt: _, ...unbeaten } = row();
  const hostOf = async (r) => (await read("hosts", readerOver(registryKeys({ mini1: r }), { pttl: -1 }))).hosts[0];
  const own = await hostOf(row({ beatAt: String(AT - 30_000) }));
  assert.deepEqual([own.noExpiry, own.beatAgeMs, own.beat], [true, 30_000, AT - 30_000]);
  const none = await hostOf(unbeaten);
  assert.deepEqual([none.noExpiry, none.beatAgeMs, none.beat], [true, null, null]);
});

test("dispatch_hosts never read: hosts null and unavailable, never an empty list that says no host exists", async () => {
  const down = await read("hosts", readerOver(registryKeys({ mini1: row() }), { registryDown: () => true }));
  assert.deepEqual(down, { unavailable: true, readAt: null, hosts: null });
  const thrown = await read("hosts", readerOver(registryKeys({ mini1: row() }), { readLiveHostsFn: async () => { throw new Error("ECONNRESET"); } }));
  assert.deepEqual(thrown, { unavailable: true, readAt: null, hosts: null }, "a registry read that rejects is the same unread");
});

test("dispatch_hosts unread after a good read: the rows as last seen, unavailable, with the old read's instant", async () => {
  const clock = { t: AT };
  let down = false;
  const reader = readerOver(registryKeys({ mini1: row() }), { registryDown: () => down, clock });
  try {
    assert.equal((await readKept("hosts", reader)).unavailable, false);
    clock.t = AT + 5 * MIN;
    down = true;
    const got = await readKept("hosts", reader);
    assert.equal(got.unavailable, true);
    assert.equal(got.readAt, AT, "when the rows were read, not now");
    assert.deepEqual(got.hosts.map((h) => [h.name, h.beat]), [["mini1", AT - PTTL]]);
  } finally { await reader.dispose(); }
});

test("dispatch_hosts over a registry read in part: read, said in part, the rows it read dated by that read, a kept row marked and given no beat (#1062)", async () => {
  const clock = { t: AT };
  let answer = { hosts: [{ ...row(), name: "mini1", ttlAgeMs: PTTL }], incomplete: "1 of 2 host rows not read" };
  const reader = readerOver(registryKeys({}), { readLiveHostsFn: async () => answer, clock });
  try {
    const first = await readKept("hosts", reader);
    assert.deepEqual([first.unavailable, first.readInPart, first.readAt, first.hosts.map((h) => [h.name, h.notRead === true, h.beat])], [false, true, AT, [["mini1", false, AT - PTTL]]], "a first read in part is read, never hosts null");
    answer = { hosts: [{ ...row(), name: "mini1", ttlAgeMs: PTTL }, { ...row(), name: "mini2", ttlAgeMs: PTTL }] };
    clock.t = AT + MIN;
    await readKept("hosts", reader);
    answer = { hosts: [{ ...row(), name: "mini2", ttlAgeMs: PTTL }], incomplete: "1 of 2 host rows not read", unreadHosts: ["mini1"] };
    clock.t = AT + 2 * MIN;
    const again = await readKept("hosts", reader);
    assert.deepEqual([again.unavailable, again.readInPart, again.readAt], [false, true, AT + 2 * MIN]);
    assert.deepEqual(again.hosts.map((h) => [h.name, h.notRead === true, h.beat, h.beatAgeMs]), [["mini1", true, null, null], ["mini2", false, AT + 2 * MIN - PTTL, PTTL]], "the kept row is not dated by a read that did not reach it, nor aged");
  } finally { await reader.dispose(); }
});

test("dispatch_hosts: a jobs value that is no list and sandboxes that do not parse are null (not known), never []", async () => {
  const got = await read("hosts", readerOver(registryKeys({ mini1: row({ jobs: "not json", sandboxes: "{\"id\":" }) })));
  const [h] = got.hosts;
  assert.equal(h.jobs, null);
  assert.equal(h.jobsUnreadable, true);
  assert.equal(h.kept, null);
});

// --- dispatch_waiting and dispatch_waits ------------------------------------------------------------------------------

const metas = (...names) => Object.fromEntries(names.map((n) => [`bull:${n}:meta`, { opts: "{}" }]));

test("dispatch_waiting is complete only over a whole set of queues: a scan that failed or an unread registry is not", async () => {
  const keys = { ...registryKeys({ mini1: row() }), ...metas("pi-jobs@mini1", "pi-jobs@gone") };
  const whole = await read("waiting", readerOver(keys));
  assert.deepEqual([whole.unavailable, whole.complete, whole.queuesCut], [false, true, 0]);
  assert.deepEqual(whole.jobs, []);
  const scan = await read("waiting", readerOver(keys, { scanDown: () => true }));
  assert.deepEqual([scan.unavailable, scan.complete], [false, false], "the keyspace scan failed: a stopped host's queue may be unread");
  const registry = await read("waiting", readerOver(keys, { registryDown: () => true }));
  assert.deepEqual([registry.unavailable, registry.complete], [false, false], "the registry was not read: a live host's queue may be unread");
});

test("the fleet reader says per call when the waiting read's queues may be short, the kept read unchanged", async () => {
  const clock = { t: AT };
  let down = false;
  const reader = readerOver({ ...registryKeys({ mini1: row() }), ...metas("pi-jobs@mini1") }, { registryDown: () => down, clock });
  try {
    assert.equal((await reader.snapshot({ waiting: true })).waiting.queuesShort, undefined);
    down = true;
    clock.t = AT + 1000; // inside the waiting window: the same kept read answers
    assert.equal((await reader.snapshot({ waiting: true })).waiting.queuesShort, true);
    down = false;
    clock.t = AT + 2000;
    assert.equal((await reader.snapshot({ waiting: true })).waiting.queuesShort, undefined, "the flag was never written onto the kept read");
  } finally { await reader.dispose(); }
});

test("dispatch_waiting over a waiting read that failed: jobs null and unavailable, never an empty line", async () => {
  const failing = (r) => ({ ...r, pipeline: () => new Proxy({}, { get: (_t, key) => (key === "exec" ? async () => { throw new Error("ETIMEDOUT"); } : () => {}) }) });
  const got = await read("waiting", readerOver(registryKeys({}), { redis: failing }));
  assert.deepEqual(got, { unavailable: true, more: null, queuesCut: null, complete: false, inLine: null, scheduled: null, jobs: null }, "issue #1297: no In line count either, never a 0");
});

test("dispatch_waits is complete only when no held job is past the listing (`more`)", async () => {
  const held = (count) => {
    const keys = { [HELD_SET]: [] };
    for (let i = 0; i < count; i++) {
      keys[HELD_SET].push(`h${i}`);
      keys[jobKey(`h${i}`)] = { since: String(AT - (i + 1) * MIN), checks: "1", target: "acme/web", label: "deploy is green" };
    }
    return readHeldJobs({ url: "redis://unused", redisFn: () => keyedRedis(keys), now: () => AT });
  };
  const few = heldForAgent(await held(3));
  assert.deepEqual([few.more, few.complete, few.jobs.length], [0, true, 3]);
  // Issue #1037: a held row's own keys, longest wait first; none of the waiting rows' keys, which a held row never has.
  assert.deepEqual(few.jobs[0], { jobId: "h2", target: "acme/web", waitedMs: 3 * MIN, checks: 1 });
  const many = heldForAgent(await held(25));
  assert.deepEqual([many.more, many.complete, many.jobs.length], [5, false, 20]);
  // An index with members the read did not look at is not whole either, and a read that failed lists nothing.
  assert.equal(heldForAgent({ rows: [], more: 0, truncated: true }).complete, false);
  assert.deepEqual(heldForAgent({ unreachable: "timed out reaching the queue" }), { unavailable: true, more: null, complete: false, jobs: null });
});

// --- dispatch_failed --------------------------------------------------------------------------------------------------

const failedJob = (id, finishedOn) => ({ id, attemptsMade: 3, opts: { attempts: 3 }, failedReason: "boom", finishedOn, data: {} });

test("dispatch_failed reads every queue the kill switch reaches, and is complete only over that whole set", async () => {
  const keys = { ...registryKeys({ mini1: row() }), ...metas("pi-jobs@mini1", "pi-jobs@gone") };
  const failed = { "pi-jobs": [failedJob("f1", AT - MIN)], "pi-jobs@gone": [failedJob("f2", AT - 2 * MIN)] };
  const whole = await read("failed", readerOver(keys, { failed }));
  assert.deepEqual([whole.unavailable, whole.more, whole.complete], [false, 0, true]);
  assert.deepEqual(whole.jobs.map((j) => [j.jobId, j.queue]), [["f1", "pi-jobs"], ["f2", "pi-jobs@gone"]], "a stopped host's queue is read too");
  const degraded = await read("failed", readerOver(keys, { failed, registryDown: () => true }));
  assert.deepEqual([degraded.unavailable, degraded.complete], [false, false], "the registry was not read");
  const scan = await read("failed", readerOver(keys, { failed, scanDown: () => true }));
  assert.deepEqual([scan.complete, scan.jobs.map((j) => j.jobId)], [false, ["f1"]], "the scan failed: the stopped host's queue was not found");
  const many = { "pi-jobs": Array.from({ length: 22 }, (_, i) => failedJob(`f${i}`, AT - i * MIN)) };
  const cut = await read("failed", readerOver(keys, { failed: many }));
  assert.deepEqual([cut.more, cut.complete], [2, false], "failed jobs past the list");
});

test("dispatch_failed builds the registry's queues and at most as many others as fit beside them in WAITING_QUEUES_MAX, and a set that bound cut is not complete", async () => {
  const stale = Array.from({ length: 100 }, (_, i) => `pi-jobs@stale${String(i).padStart(3, "0")}`);
  const keys = { ...registryKeys({ mini1: row() }), ...metas("pi-jobs@mini1", ...stale) };
  const built = [];
  const got = await read("failed", readerOver(keys, { built, failed: { "pi-jobs@mini1": [failedJob("f1", AT - MIN)] } }));
  assert.equal(got.complete, false, "past the bound: the queues not read may hold failed jobs");
  assert.deepEqual(got.jobs.map((j) => [j.jobId, j.queue]), [["f1", "pi-jobs@mini1"]], "the registry's queue is never the one cut");
  assert.equal(built.length, WAITING_QUEUES_MAX, "one queue (one client) each for the shared queue, the registry's and 62 others, not 102");
  const fit = await read("failed", readerOver({ ...registryKeys({ mini1: row() }), ...metas("pi-jobs@mini1", ...stale.slice(0, WAITING_QUEUES_MAX - 2)) }));
  assert.equal(fit.complete, true, "exactly the bound: nothing was cut");
});

// Issue #1053: the failed read goes through the kill switch's set, whose read names a queue Valkey answered with an
// error (`queueErrors`, since issue #1064) instead of failing; that queue is in no count, so the failed total leaves
// its jobs out.
test("dispatch_failed over a queue whose read Valkey answered with an error is not complete, and how many more is not known (#1053)", async () => {
  const keys = { ...registryKeys({}), ...metas("pi-jobs@hostb") };
  const failed = { "pi-jobs@hostb": Array.from({ length: 25 }, (_, i) => failedJob(`f${i}`, AT - i * MIN)) };
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  const make = quietQueue([], { failed });
  const reader = createFleetReader(paths(), {
    makeQueueFn: (c, opts) => {
      const q = make(c, opts);
      return q.name === "pi-jobs@hostb" ? { ...q, isPaused: wrongtype } : q;
    },
    parseConnectionFn: () => ({}),
    redisFn: () => keyedRedis(keys),
    readLiveHostsFn: (r, o) => readLiveHosts(r, { ...o, now: () => AT }),
    nowFn: () => AT,
    readOnly: true,
  });
  const got = await read("failed", reader);
  assert.deepEqual([got.unavailable, got.more, got.complete, got.jobs.length], [false, null, false, 20], "its 25 failed jobs are in no total: neither none more nor complete");
  // It names the queue, with the reply's code alone (issue #1064): not whole, and why.
  assert.deepEqual(got.queueErrors, { "pi-jobs@hostb": "WRONGTYPE" });
  assert.ok(!JSON.stringify(got).includes("Operation against"));
  // The same set read whole is complete, and its count is known again.
  const whole = await read("failed", readerOver(keys, { failed }));
  assert.deepEqual([whole.more, whole.complete, Object.hasOwn(whole, "queueErrors")], [5, false, false]);
});

// Issue #1064: once the snapshot answered over such a queue, the tools that had thrown answered without naming it.
test("over a queue Valkey answered with an error, the tools whose answer rests on the queues' reads name it and are not complete; the ones that read hosts, files and counters answer as over any fleet (#1064)", async () => {
  // A live host that routes, so its own queue is one of the queues every read asks.
  const keys = { ...registryKeys({ mini1: row({ routes: "true" }) }), ...metas("pi-jobs@mini1") };
  const over = (kind) => read(kind, readerOver(keys, { errored: ["pi-jobs@mini1"] }));
  // The waiting jobs: why a job of that queue waits depends on a paused state nobody read.
  const waiting = await over("waiting");
  assert.deepEqual([waiting.unavailable, waiting.complete, waiting.queueErrors, waiting.jobs], [false, false, { "pi-jobs@mini1": "WRONGTYPE" }, []]);
  const whole = await read("waiting", readerOver(keys));
  assert.deepEqual([whole.complete, Object.hasOwn(whole, "queueErrors")], [true, false], "read whole: complete, and no map");
  const failed = await over("failed");
  assert.deepEqual([failed.complete, failed.more, failed.queueErrors], [false, null, { "pi-jobs@mini1": "WRONGTYPE" }]);
  // The hosts are the registry's rows, the setup steps the files', the doctor's and the rows', the held money the rows':
  // a queue's paused state or counts enters none of them, so each answers what it answers over any fleet.
  const hosts = await over("hosts");
  assert.deepEqual([hosts.unavailable, hosts.hosts.map((h) => h.name), Object.hasOwn(hosts, "queueErrors")], [false, ["mini1"], false]);
  assert.deepEqual(hosts, await read("hosts", readerOver(keys)));
  const setup = await over("setup");
  assert.deepEqual([setup, Object.hasOwn(setup, "queueErrors")], [await read("setup", readerOver(keys)), false]);
  const held = (opts) => readHeldForAgent({ paths: paths(), nowMs: AT, reads: { fleet: () => readerOver(keys, opts) } });
  assert.deepEqual(await held({ errored: ["pi-jobs@mini1"] }), await held({}));
  assert.equal((await held({ errored: ["pi-jobs@mini1"] })).unknown, undefined, "held money read off the rows, not unknown");
  // A name that is no id is not handed on, and the answer still says it is not complete.
  const odd = await read("waiting", createFleetReader(paths(), {
    makeQueueFn: (c, opts) => ({ ...quietQueue()(c, opts), name: "pi-jobs odd name", isPaused: () => Promise.reject(Object.assign(new Error("ERR no"), { name: "ReplyError" })) }),
    parseConnectionFn: () => ({}), redisFn: () => keyedRedis(registryKeys({})), readLiveHostsFn: (r, o) => readLiveHosts(r, { ...o, now: () => AT }), nowFn: () => AT, readOnly: true,
  }));
  assert.deepEqual([odd.complete, odd.queueErrors], [false, {}]);
});

// Issue #1036: a stopped host's queue is in no registry row, so only the waiting read looks at its paused flag. An
// error reply there read as "not paused", and the tool called its answer complete.
test("dispatch_waiting over a queue only the keyspace scan found, whose paused flag Valkey answers with an error: named in queueErrors, not complete, its waiting job in no slot (#1036)", async () => {
  const keys = { ...registryKeys({ mini1: row({ routes: "true" }) }), ...metas("pi-jobs@mini1", "pi-jobs@gone"), "bull:pi-jobs@gone:wait": ["gh-gone-1"], "bull:pi-jobs@gone:gh-gone-1": { name: "github", timestamp: String(AT - MIN), atm: "0" } };
  const wrongtype = () => Promise.reject(Object.assign(new Error("WRONGTYPE Operation against a key holding the wrong kind of value"), { name: "ReplyError" }));
  // The flag's look alone fails, and for that queue alone: its lists and its job answer.
  const flagFails = (how) => (r) => ({ ...r, hexists: (key, field) => (key === "bull:pi-jobs@gone:meta" ? how() : r.hexists(key, field)) });
  const got = await read("waiting", readerOver(keys, { redis: flagFails(wrongtype) }));
  assert.deepEqual([got.unavailable, got.complete, got.queueErrors], [false, false, { "pi-jobs@gone": "WRONGTYPE" }]);
  assert.deepEqual(got.jobs.map((j) => [j.jobId, j.queue, j.bucket]), [["gh-gone-1", "pi-jobs@gone", "unknown"]], "the job is listed, in neither the slot nor the paused bucket");
  assert.ok(!JSON.stringify(got).includes("Operation against"));
  // A look that got no answer has no code to name: not complete either, with an empty map.
  const silent = await read("waiting", readerOver(keys, { redis: flagFails(() => Promise.reject(new Error("Command timed out"))) }));
  assert.deepEqual([silent.complete, silent.queueErrors, silent.jobs.map((j) => j.bucket)], [false, {}, ["unknown"]]);
  // Read whole: complete, the job waits for a slot, and no map.
  const whole = await read("waiting", readerOver(keys));
  assert.deepEqual([whole.complete, Object.hasOwn(whole, "queueErrors"), whole.jobs.map((j) => j.bucket)], [true, false, ["slot"]]);
});

// Issue #1036: the tool's reader is new on every call, so a host whose row Valkey answers with an error never has a
// last row there, the running jobs are never whole, and every cancel of a job that was not seen running was refused
// with "try again" for as long as the row stayed.
test("dispatch_cancel over a host row Valkey answers with an error: a job found in a queue that was read is cancelled as what it is, and one found nowhere is refused with the host, the key, the code and what to put right (#1036)", async () => {
  const keys = { ...registryKeys({ mini1: row({ routes: "true" }), hostw: row({ routes: "true" }) }), ...metas("pi-jobs@mini1") };
  const reply = (message) => () => Promise.reject(Object.assign(new Error(message), { name: "ReplyError" }));
  const rowFails = (how) => (r) => ({ ...r, hgetall: (key) => (key === "host:h:hostw" ? how() : r.hgetall(key)) });
  const jobs = { "pi-jobs": { "gh-queued": "waiting", "gh-late": "delayed" }, "pi-jobs@mini1": { "gh-running": "active", "gh-done": "completed", "gh-odd": "unknown" } };
  const over = (how) => readerOver(keys, { redis: rowFails(how), jobs });
  const cancel = async (jobId, how = reply("WRONGTYPE Operation against a key holding the wrong kind of value")) => {
    const fleet = over(how);
    try { return await toolActionRequest("dispatch_cancel", { jobId }, { fleet }); } finally { await fleet.dispose(); }
  };
  // The state the refusal came from: hostw was never read, so the running jobs are a floor.
  const fleet = over(reply("WRONGTYPE Operation against a key holding the wrong kind of value"));
  const snap = await fleet.snapshot({ waiting: true });
  await fleet.dispose();
  assert.deepEqual([snap.activeUnreachable, snap.queue.unreadHosts], [true, [{ name: "hostw", error: "WRONGTYPE" }]]);
  // Found in a queue that was read: cancelled as what it is, whatever hostw's row says.
  assert.equal((await cancel("gh-queued")).action, "cancel-queued");
  assert.equal((await cancel("gh-late")).action, "cancel-queued");
  assert.equal((await cancel("gh-running")).action, "cancel-active");
  // In no queue that was read: it may be running on hostw's. Refused with the cause, by the code's class.
  const refusal = async (how) => { try { await cancel("gh-nowhere", how); return null; } catch (e) { return e.message; } };
  assert.equal(await refusal(), "whether this job is running is not known: no queue that was read says, and the queue of host hostw was not asked, since Valkey answers host:h:hostw with WRONGTYPE. Remove or repair that key first; nothing was changed");
  assert.equal(await refusal(reply("NOPERM this user has no permissions to run the 'hgetall' command")), "whether this job is running is not known: no queue that was read says, and the queue of host hostw was not asked, since Valkey answers host:h:hostw with NOPERM. Fix this Valkey user's ACL first; nothing was changed");
  assert.equal(await refusal(reply("BUSY Valkey is busy running a script")), "whether this job is running is not known: no queue that was read says, and the queue of host hostw was not asked, since Valkey answers host:h:hostw with BUSY. Nothing was changed; try again");
  assert.equal(await refusal(reply("ERR something else")), "whether this job is running is not known: no queue that was read says, and the queue of host hostw was not asked, since Valkey answers host:h:hostw with ERR. Nothing was changed");
  // A job that ended is found too: the queued job's planner says what it is, as on the console. One whose state could
  // not be read is not known to be at rest, so it is refused like one found nowhere.
  assert.equal((await cancel("gh-done")).action, "cancel-queued");
  await assert.rejects(() => cancel("gh-odd"), /^Error: whether this job is running is not known/);
  // A row that got no answer has no code: the sentence as it was, where trying again is true.
  assert.equal(await refusal(() => new Promise(() => {})), "the running jobs could not be read, so whether this job is running is not known; nothing was changed, try again");
  // Two rows answered with an error, one that passes and one that lasts: the one named is the one that needs a hand,
  // whatever their names' order, so the refusal never says "try again" while a key waits to be repaired.
  const both = readerOver({ ...keys, ...registryKeys({ mini1: row({ routes: "true" }), busyh: row({ routes: "true" }), hostw: row({ routes: "true" }) }) }, {
    redis: (r) => ({ ...r, hgetall: (key) => (key === "host:h:busyh" ? reply("BUSY Valkey is busy running a script")() : key === "host:h:hostw" ? reply("WRONGTYPE Operation against a key holding the wrong kind of value")() : r.hgetall(key)) }), jobs,
  });
  try {
    await assert.rejects(() => toolActionRequest("dispatch_cancel", { jobId: "gh-nowhere" }, { fleet: both }), /the queue of host hostw was not asked, since Valkey answers host:h:hostw with WRONGTYPE\. Remove or repair that key first; nothing was changed$/);
  } finally { await both.dispose(); }
  // NOAUTH and WRONGPASS are put right in the user and password this connects with, never in an ACL.
  assert.equal(await refusal(reply("NOAUTH Authentication required.")), "whether this job is running is not known: no queue that was read says, and the queue of host hostw was not asked, since Valkey answers host:h:hostw with NOAUTH. Fix the Valkey user and password first; nothing was changed");
});

// Issue #1036: over the registry's INDEX answered with an error the refusal said "the running jobs could not be read
// ...; nothing was changed, try again", with no key and no code, also while `host:live` held a string, which Valkey
// answers the same on every call.
test("dispatch_cancel over the registry's index answered with an error: a job found in a queue that was read is still cancelled as what it is, and one found nowhere is refused with host:live, the code and what its class says to do (#1036)", async () => {
  const keys = { ...registryKeys({ mini1: row({ routes: "true" }) }), ...metas("pi-jobs@mini1") };
  const reply = (message) => () => Promise.reject(Object.assign(new Error(message), { name: "ReplyError" }));
  const jobs = { "pi-jobs": { "gh-queued": "waiting" }, "pi-jobs@mini1": { "gh-running": "active" } };
  const cancel = async (jobId, how) => {
    const fleet = readerOver(keys, { redis: (r) => ({ ...r, smembers: (key) => (key === "host:live" ? how() : r.smembers(key)) }), jobs });
    try { return await toolActionRequest("dispatch_cancel", { jobId }, { fleet }); } finally { await fleet.dispose(); }
  };
  const refusal = async (how) => { try { await cancel("gh-nowhere", how); return null; } catch (e) { return e.message; } };
  const wrongtype = reply("WRONGTYPE Operation against a key holding the wrong kind of value");
  // The shared queue is asked whatever the index says, and the scan names the host's: both jobs are found.
  assert.equal((await cancel("gh-queued", wrongtype)).action, "cancel-queued");
  assert.equal((await cancel("gh-running", wrongtype)).action, "cancel-active");
  const lead = "whether this job is running is not known: no queue that was read says, and the hosts' queues were not asked, since Valkey answers host:live with";
  assert.equal(await refusal(wrongtype), `${lead} WRONGTYPE. Remove or repair that key first; nothing was changed`);
  assert.equal(await refusal(reply("NOPERM this user has no permissions to run the 'smembers' command")), `${lead} NOPERM. Fix this Valkey user's ACL first; nothing was changed`);
  assert.equal(await refusal(reply("WRONGPASS invalid username-password pair or user is disabled.")), `${lead} WRONGPASS. Fix the Valkey user and password first; nothing was changed`);
  assert.equal(await refusal(reply("LOADING Valkey is loading the dataset in memory")), `${lead} LOADING. Nothing was changed; try again`);
  assert.equal(await refusal(reply("ERR something else")), `${lead} ERR. Nothing was changed`);
  // An index that got no answer has no code: the sentence as it was, where trying again is true.
  assert.equal(await refusal(() => Promise.reject(new Error("ETIMEDOUT"))), "the running jobs could not be read, so whether this job is running is not known; nothing was changed, try again");
});

// Issue #1036: the snapshot names a bounded number of running jobs per queue (one, for the tool's reader), so the
// second job running on a queue was in no list, was planned as a queued job, and was refused by that planner.
test("dispatch_cancel looks a job up by its id over a whole running list too: one running that the list does not name is cancelled as running, and one no queue holds goes to the queued job's planner as before (#1036)", async () => {
  const keys = { ...registryKeys({ mini1: row({ routes: "true" }) }), ...metas("pi-jobs@mini1") };
  const jobs = { "pi-jobs@mini1": { "gh-second": "active", "gh-waiting": "waiting" } };
  const over = () => readerOver(keys, { jobs });
  const cancel = async (jobId) => {
    const fleet = over();
    try { return await toolActionRequest("dispatch_cancel", { jobId }, { fleet }); } finally { await fleet.dispose(); }
  };
  const fleet = over();
  const snap = await fleet.snapshot({ waiting: true });
  await fleet.dispose();
  assert.deepEqual([snap.activeUnreachable, snap.active], [false, []], "the running list is whole, and names neither job");
  assert.equal((await cancel("gh-second")).action, "cancel-active");
  assert.equal((await cancel("gh-waiting")).action, "cancel-queued");
  assert.equal((await cancel("gh-nowhere")).action, "cancel-queued", "over a whole list a job no queue holds is not running: the planner says what it is");
  // A reader that cannot look a job up (none of the tool's own) plans as before.
  assert.equal((await toolActionRequest("dispatch_cancel", { jobId: "gh-second" }, { fleet: { snapshot: async () => ({ active: [], held: { rows: [] } }) } })).action, "cancel-queued");
});

test("dispatch_failed over a failed set that could not be read: jobs null and unavailable", async () => {
  // Each queue's failed list rejects; the snapshot catches the failed read as a unit into `{ unreachable }`.
  const broken = createFleetReader(paths(), {
    makeQueueFn: (c, opts) => ({ ...quietQueue()(c, opts), async getFailed() { throw new Error("ETIMEDOUT"); } }),
    parseConnectionFn: () => ({}),
    redisFn: () => keyedRedis(registryKeys({})),
    readLiveHostsFn: (r, o) => readLiveHosts(r, { ...o, now: () => AT }),
    nowFn: () => AT,
    readOnly: true,
  });
  const got = await read("failed", broken);
  assert.deepEqual(got, { unavailable: true, more: null, complete: false, jobs: null });
});

// --- dispatch_costs' held money ---------------------------------------------------------------------------------------

test("dispatch_costs held: an unread registry is unknown, never $0; a registry read with no host holds 0", async () => {
  const held = (opts) => readHeldForAgent({ paths: paths(), nowMs: AT, reads: { fleet: () => readerOver(registryKeys({}), opts) } });
  assert.deepEqual(await held({ registryDown: () => true }), { heldMicros: null, heldJobs: null, unknown: true });
  assert.deepEqual(await held({}), { heldMicros: 0, heldJobs: 0, unknownHosts: [] });
});
