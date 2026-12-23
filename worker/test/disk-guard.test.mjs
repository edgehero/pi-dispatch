import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { DISK_IDLE_CLEAN_MS, below, makeDiskGuard, parseDiskRecord, readVolumes, resumePercent, treeBytes, volumeWords } from "../src/disk-guard.mjs";
import { makeSandboxReaper } from "../src/sandbox-store.mjs";

const settings = { low: 15, critical: 5, cacheHours: 72 };
const id = (n) => `sha256:${String(n).padStart(64, "0")}`;

/** A guard over a disk whose free percent the test sets; `docker` likewise. Every seam is a fake and every time is `at`. */
function bench({ free = 50, dockerFree = 50, over = {}, images = [], cache = 0 } = {}) {
	const b = { at: 1_000_000_000, free, dockerFree, log: [], holds: [], published: [], notices: [], removed: [], sandboxPasses: [], pruned: 0, images: [...images], runFiles: 0 };
	const docker = {
		free: async () => (b.dockerFree === null ? null : b.dockerFree === "full" ? { full: true } : { availableBytes: b.dockerFree, totalBytes: 100 }),
		remove: async (row) => { b.removed.push(row.id); b.images = b.images.filter((n) => id(n) !== row.id); b.onRemove?.(row); return b.outcome ?? "removed"; },
		pruneCache: async (hours) => { b.pruned = hours; return { freedBytes: cache }; },
	};
	b.guard = makeDiskGuard({
		settings, paths: [{ id: "jobs", path: "/jobs" }], docker,
		readPath: async () => { if (b.free === null) throw new Error("no"); return { availableBytes: BigInt(b.free), totalBytes: 100n }; },
		readPlan: async () => ({ remove: b.images.map((n) => ({ id: id(n), tags: [], family: "pi-job", release: null })), keep: [], present: new Set(b.images.map(id)), marks: {} }),
		reapSandboxes: async ({ early }) => { b.sandboxPasses.push(early); return b.sandboxPass?.(early) ?? { more: false, reaped: 0 }; },
		reapRunFiles: async () => { b.runFiles += 1; },
		sandboxHolds: async () => () => false,
		supervisor: () => ({ hold: (r) => b.holds.push(`hold ${r}`), release: (r) => b.holds.push(`release ${r}`) }),
		publish: async (record) => b.published.push(JSON.parse(JSON.stringify(record))),
		notice: (n) => b.notices.push(n),
		log: (event, fields) => b.log.push([event, fields]),
		now: () => b.at, clock: () => b.at, sleep: async (ms) => { b.at += ms; },
		...over,
	});
	return b;
}

test("above the low mark nothing is cleaned and nothing is held", async () => {
	const b = bench({ images: [1, 2] });
	await b.guard.tick();
	assert.deepEqual([b.removed, b.sandboxPasses, b.runFiles, b.pruned, b.holds], [[], [], 0, 0, []]);
	assert.equal(b.published.at(-1).state, "ok");
});

test("below the low mark it cleans in the issue's order and stops where there is room again", async () => {
	const b = bench({ free: 14, images: [1, 2, 3, 4, 5] });
	b.sandboxPass = () => ({ more: false, reaped: 2 });
	b.onRemove = (row) => { if (row.id === id(4)) b.free = 20; };
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, 1);
	assert.equal(b.runFiles, 1);
	assert.deepEqual(b.removed, [1, 2, 3, 4, 5].map(id), "a turn of a few ends before it looks again");
	assert.equal(b.pruned, 0, "there is room, so the build cache stays");
	assert.deepEqual(b.holds, []);
	assert.deepEqual(b.published.at(-1).last, { at: b.published.at(-1).last.at, why: "low", sandboxes: 2, images: 5, cacheBytes: 0 });
	assert.ok(b.published.some((r) => r.state === "cleaning"));
});

test("a turn is three images, planned again before the next", async () => {
	const b = bench({ free: 14, images: [1, 2, 3, 4, 5] });
	b.onRemove = (row) => { if (row.id === id(3)) b.free = 20; };
	await b.guard.tick();
	assert.deepEqual(b.removed, [1, 2, 3].map(id));
});

test("only Docker's own disk low: no kept sandbox and no run's file goes for it", async () => {
	const b = bench({ dockerFree: 10, images: [1], cache: 7 });
	await b.guard.tick();
	assert.deepEqual([b.sandboxPasses.length, b.runFiles, b.removed, b.pruned], [0, 0, [id(1)], 72]);
});

test("nothing left to remove is said, and tried again after a while though the disk is read each time", async () => {
	const b = bench({ free: 10 });
	await b.guard.tick();
	assert.equal(b.published.at(-1).state, "nothing-left");
	const passes = b.sandboxPasses.length;
	b.at += 60_000;
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, passes);
	b.at += DISK_IDLE_CLEAN_MS;
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, passes + 1);
});

test("below the critical mark the worker takes no job, with one notice, until it is above the low mark", async () => {
	const b = bench({ free: 4 });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.notices.length, b.guard.held()], [["hold disk"], 1, true]);
	assert.deepEqual(b.published.at(-1).hold, { cause: "disk", scope: "host", reason: "disk-critical", since: b.notices[0].since, volumes: ["jobs"] });
	for (const free of [3, 6, 14, 2]) { b.free = free; b.at += 60_000; await b.guard.tick(); }
	assert.deepEqual([b.holds, b.notices.length], [["hold disk"], 1], "neither a second notice nor an early start");
	b.free = 15;
	await b.guard.tick();
	assert.deepEqual([b.holds, b.guard.held(), b.published.at(-1).hold], [["hold disk", "release disk"], false, null]);
	b.free = 1;
	await b.guard.tick();
	assert.equal(b.notices.length, 2, "a new hold is a new notice");
});

test("a disk that is not read is neither full nor empty: it starts no hold and ends none", async () => {
	const b = bench({ free: null, dockerFree: null, images: [1] });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.removed, b.published.at(-1).state], [[], [], "not-read"]);
	assert.deepEqual(b.published.at(-1).volumes.map((v) => v.read), [false, false]);
	b.free = 4;
	await b.guard.tick();
	b.free = null;
	await b.guard.tick();
	assert.deepEqual(b.holds, ["hold disk"], "held on a reading, so only a reading ends it");
	b.free = 40;
	await b.guard.tick();
	assert.deepEqual(b.holds, ["hold disk", "release disk"]);
});

test("a hold two disks caused ends when both have room", async () => {
	const b = bench({ free: 4, dockerFree: "full" });
	await b.guard.tick();
	b.free = 50;
	await b.guard.tick();
	assert.equal(b.guard.held(), true);
	b.dockerFree = 50;
	await b.guard.tick();
	assert.equal(b.guard.held(), false);
});

test("a restart on a full disk starts held, without a second notice", async () => {
	const b = bench({ free: 4, over: {} });
	await b.guard.first();
	assert.equal(b.notices.length, 1);
	const again = bench({ free: 4, over: { readPrevious: async () => ({ hold: { since: 5 } }) } });
	await again.guard.first();
	again.guard.attach();
	assert.deepEqual([again.notices.length, again.guard.held(), again.guard.record().hold.since], [0, true, 5]);
	assert.ok(again.holds.includes("hold disk"));
});

test("0 switches each mark off", async () => {
	const b = bench({ free: 1, over: { settings: { low: 0, critical: 0, cacheHours: 72 } } });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.sandboxPasses.length, b.published.at(-1).state], [[], 0, "off"]);
	assert.equal(resumePercent({ low: 0, critical: 5 }), 10);
	assert.equal(resumePercent(settings), 15);
	assert.equal(below({ read: true, free: 15, total: 100 }, 15), false);
});

test("the timed sweep takes superseded images above the low mark and nothing else", async () => {
	const b = bench({ images: [1, 2, 3, 4] });
	await b.guard.sweep();
	assert.deepEqual([b.removed.length, b.sandboxPasses.length, b.runFiles, b.pruned], [4, 0, 0, 0]);
});

test("a person's Clean up removes exactly what the preview named", async () => {
	const b = bench({ images: [1, 2, 3], cache: 5 });
	const names = [];
	b.sandboxPass = (early) => { names.push(early.holds("seen", {}), early.holds("newer", {})); return { more: false, reaped: 1 }; };
	assert.equal(b.guard.cleanNow({ images: new Set([id(1), id(3)]), sandboxes: new Set(["seen"]) }), true);
	assert.equal(b.guard.cleanNow({ images: new Set(), sandboxes: new Set() }), false, "one at a time");
	while (b.guard.running()) await new Promise(setImmediate);
	assert.deepEqual([b.removed, names, b.pruned], [[id(1), id(3)], [false, true], 72]);
});

test("a full Docker disk that cannot even remove an image ends the turn, and an unread one too", async () => {
	for (const outcome of ["full", "unread"]) {
		const b = bench({ dockerFree: "full", images: [1, 2, 3] });
		b.outcome = outcome;
		await b.guard.tick();
		assert.deepEqual([b.removed.length, b.pruned], [1, 72], outcome);
	}
});

test("open questions that do not read hold every kept sandbox", async () => {
	const b = bench({ free: 10, images: [], over: { sandboxHolds: async () => { throw new Error("valkey"); } } });
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, 0);
	assert.ok(b.log.some(([e, f]) => e === "disk_clean_skipped" && f.reason === "open-questions-unread"));
});

test("a stop ends a cleaning at its next step", async () => {
	const b = bench({ free: 10, images: [1, 2, 3] });
	b.onRemove = () => { void b.guard.close(); };
	await b.guard.tick();
	assert.deepEqual([b.removed.length, b.pruned], [1, 0]);
});

test("the published record reads back, and an unknown shape is nothing", async () => {
	const b = bench({ free: 4, images: [], over: { readUsage: async () => [{ id: "build-cache", bytes: 10, removable: 4 }, { id: "sandboxes", bytes: null, removable: null }] } });
	await b.guard.tick();
	const read = parseDiskRecord(JSON.stringify(b.published.at(-1)));
	assert.deepEqual(read.volumes, [{ id: "jobs", read: true, free: 4, total: 100 }, { id: "docker", read: true, free: 50, total: 100 }]);
	assert.deepEqual([read.hold.reason, read.usage.length, read.state], ["disk-critical", 2, "nothing-left"]);
	for (const raw of [null, "{", JSON.stringify({ v: 2 }), JSON.stringify({ ...b.published.at(-1), state: "fine" }), "x".repeat(20_000)]) assert.equal(parseDiskRecord(raw), null);
	assert.equal(volumeWords({ read: false }), "free space not read");
	assert.equal(volumeWords({ read: true, free: 0, total: null }), "no space left");
	assert.equal(volumeWords({ read: true, free: 96e9, total: 460e9 }), "96 GB free of 460 GB (20%)");
});

test("a daemon that throws is a disk not read", async () => {
	assert.deepEqual(await readVolumes({ paths: [], docker: { free: async () => { throw new Error("x"); } } }), [{ id: "docker", read: false, free: null, total: null }]);
});

test("a folder's size is its tree's, and null where the time is up", async () => {
	const dir = tempDir("disk-tree-");
	mkdirSync(join(dir, "a", "b"), { recursive: true });
	writeFileSync(join(dir, "a", "b", "f"), Buffer.alloc(100_000, 1));
	assert.ok((await treeBytes(dir)) >= 100_000);
	assert.equal(await treeBytes(dir, { until: -1 }), null);
	assert.equal(await treeBytes(join(dir, "none")), 0);
});

// The kept-sandbox reaper's early pass, on real folders.
const HOUR = 3_600_000;
function sandboxes(rows) {
	const dir = tempDir("disk-sandboxes-");
	const at = Date.parse("2026-12-23T12:00:00Z");
	for (const [name, hoursOld, more = {}] of rows) {
		mkdirSync(join(dir, name));
		if (hoursOld !== null) writeFileSync(join(dir, name, "manifest.json"), JSON.stringify({ version: 1, jobId: name, createdAt: new Date(at - hoursOld * HOUR).toISOString(), ...more }));
	}
	const removed = [];
	const make = (over = {}) => makeSandboxReaper({ sandboxDir: dir, retentionHours: 24, now: () => at, sleep: async () => {}, log: (e, f) => { if (e === "reaped_sandbox") removed.push(f.entry); }, ...over });
	return { dir, at, removed, make, left: () => readdirSync(dir).sort() };
}

test("an early pass takes kept sandboxes oldest first, whatever their window, until there is room", async () => {
	const s = sandboxes([["a-new", 1], ["b-old", 20], ["c-older", 23], ["d-mid", 10]]);
	const got = await s.make()({ early: { holds: () => false, enough: async () => s.removed.length >= 2 } });
	assert.deepEqual([s.removed, got.more], [["c-older", "b-old"], false]);
	assert.deepEqual(s.left(), ["a-new", "d-mid"]);
});

test("a pinned sandbox, one a question holds and one that is open stay, also when nothing else is left", async () => {
	const s = sandboxes([["pinned", 23, { keepUntil: "2026-12-30T00:00:00Z" }], ["asked", 22], ["asked-past", 90], ["open", 21], ["opened-since", 20], ["free", 1]]);
	await s.make({ listRunning: async () => ["open"], isOpen: async ({ name }) => name === "opened-since" })({ early: { holds: (name) => name.startsWith("asked"), enough: async () => false } });
	assert.deepEqual(s.removed, ["free"]);
	assert.equal(existsSync(join(s.dir, "pinned")), true);
});

test("an early pass with a runtime that does not answer removes nothing", async () => {
	const s = sandboxes([["a", 20], ["b", 21]]);
	await s.make({ listRunning: async () => { throw new Error("docker"); } })({ early: { holds: () => false, enough: async () => false } });
	await s.make({ isOpen: async () => { throw new Error("docker"); } })({ early: { holds: () => false, enough: async () => false } });
	assert.deepEqual(s.removed, []);
});

test("an early pass leaves an ordinary pass what it was", async () => {
	const s = sandboxes([["a", 30], ["b", 2]]);
	const reap = s.make();
	await reap({ early: { holds: () => true, enough: async () => false } });
	assert.deepEqual(s.removed, []);
	await reap();
	assert.deepEqual(s.removed, ["a"], "by age, as before");
});
