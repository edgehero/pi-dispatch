import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { DISK_NOTICE_EVERY_MS, DISK_REST_MS, below, makeDiskGuard, parseDiskHeld, parseDiskRecord, readVolumes, treeBytes, volumeWords } from "../src/disk-guard.mjs";
import { diskKeepingChecks, readDiskHolds } from "../src/disk-doctor.mjs";
import { DISK_CRITICAL_GB, DISK_LOW_GB, checkpointFloor, diskMarks, holdAsked, markWords } from "../src/disk-marks.mjs";
import { makeSandboxReaper } from "../src/sandbox-store.mjs";

const settings = { low: 15, critical: 5, lowGb: DISK_LOW_GB, criticalGb: DISK_CRITICAL_GB, cacheHours: 72 };
const id = (n) => `sha256:${String(n).padStart(64, "0")}`;

/** A guard over a disk whose free percent the test sets; `docker` likewise. Every seam is a fake and every time is `at`. */
function bench({ free = 50, dockerFree = 50, over = {}, images = [], cache = 0 } = {}) {
	const b = { at: 1_000_000_000, free, dockerFree, log: [], holds: [], published: [], notices: [], removed: [], sandboxPasses: [], pruned: 0, images: [...images], runFiles: 0 };
	const docker = {
		free: async () => (b.dockerFree === null ? null : b.dockerFree === "unmeasured" ? { unmeasured: true } : b.dockerFree === "full" ? { full: true } : { availableBytes: b.dockerFree, totalBytes: 100 }),
		remove: async (row) => { b.removed.push(row.id); b.images = b.images.filter((n) => id(n) !== row.id); b.onRemove?.(row); return b.outcome ?? "removed"; },
		pruneCache: async (hours) => { b.pruned = hours; return { freedBytes: cache }; },
	};
	b.guard = makeDiskGuard({
		settings, paths: ["jobs", "sandboxes", "logs", "artifacts"].map((id) => ({ id, path: `/${id}` })), docker,
		// All on one disk, but for a folder the test gives a disk of its own.
		readPath: async (path) => { const own = b.own?.[path.slice(1)], free = own ?? b.free; if (free === null) throw new Error("no"); return own === undefined ? { availableBytes: BigInt(free), totalBytes: 100n, device: 1 } : { availableBytes: BigInt(own * 2), totalBytes: 200n, device: 2 }; },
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

test("issue #1567: a hold closes the sandboxes that wait paused, at each look while it lasts, and a machine with room closes none", async () => {
	const closed = [];
	const b = bench({ over: { closePaused: () => { closed.push(b.free); if (closed.length === 1) throw new Error("its own"); } } });
	await b.guard.tick();
	b.free = 14;
	await b.guard.tick();
	assert.deepEqual(closed, [], "cleaning is no reason to close one");
	b.free = 3;
	await b.guard.tick();
	const first = closed.length;
	assert.ok(first > 0);
	await b.guard.tick();
	assert.ok(closed.length > first, "one that began to wait during the hold");
	b.free = b.dockerFree = 50;
	const during = closed.length;
	await b.guard.tick();
	assert.deepEqual([closed.length, b.holds], [during, ["hold disk", "release disk"]]);
});

test("above the low mark nothing is cleaned and nothing is held", async () => {
	const b = bench({ images: [1, 2] });
	await b.guard.tick();
	assert.deepEqual([b.removed, b.sandboxPasses, b.runFiles, b.pruned, b.holds], [[], [], 0, 0, []]);
	assert.equal(b.published.at(-1).state, "ok");
});

test("below the low mark it cleans in the issue's order and stops where there is room again", async () => {
	const b = bench({ free: 14, dockerFree: 14, images: [1, 2, 3, 4, 5] });
	b.sandboxPass = () => ({ more: false, reaped: 2 });
	b.onRemove = (row) => { if (row.id === id(4)) b.free = b.dockerFree = 20; };
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, 1);
	assert.equal(b.runFiles, 1);
	assert.deepEqual(b.removed, [1, 2, 3, 4].map(id), "it looks after each");
	assert.equal(b.pruned, 0, "there is room, so the build cache stays");
	assert.deepEqual(b.holds, []);
	assert.deepEqual(b.published.at(-1).last, { at: b.published.at(-1).last.at, why: "low", sandboxes: 2, images: 4, cacheBytes: 0 });
	assert.ok(b.published.some((r) => r.state === "cleaning"));
	assert.equal(b.published.find((r) => r.last !== null && r.state !== "cleaning").images.remove.length, 1, "what is gone is no longer said to go");
});

test("every image is planned again before it goes: one that is named meanwhile stays", async () => {
	const b = bench({ dockerFree: 14, images: [1, 2, 3] });
	b.onRemove = () => { b.images = b.images.filter((n) => n !== 2); };
	await b.guard.tick();
	assert.deepEqual(b.removed, [1, 3].map(id));
});

test("a thing goes only for the full disk that holds it", async () => {
	for (const [own, free, dockerFree, want] of [
		[{ logs: 10 }, 80, 80, [0, 0, 0, 0]], [{ jobs: 10 }, 80, 80, [0, 0, 0, 0]], [{ sandboxes: 10 }, 80, 80, [1, 0, 0, 0]], [{ artifacts: 10 }, 80, 80, [0, 1, 0, 0]],
		[{}, 80, 10, [0, 0, 1, 72]], [{ sandboxes: 80 }, 10, 80, [0, 1, 0, 0]],
	]) {
		const b = bench({ free, dockerFree, images: [1], cache: 7 });
		b.own = own;
		await b.guard.tick();
		assert.deepEqual([b.sandboxPasses.length, b.runFiles, b.removed.length, b.pruned], want, JSON.stringify([own, free, dockerFree]));
	}
	const b = bench({ free: 10, dockerFree: null, images: [1], cache: 7 });
	await b.guard.tick();
	assert.deepEqual([b.removed, b.pruned], [[], 0], "a Docker disk that is not read is no full one");
});

test("only Docker's own disk low: no kept sandbox and no run's file goes for it", async () => {
	const b = bench({ dockerFree: 10, images: [1], cache: 7 });
	await b.guard.tick();
	assert.deepEqual([b.sandboxPasses.length, b.runFiles, b.removed, b.pruned], [0, 0, [id(1)], 72]);
});

test("it rests after every cleaning, whatever that removed, and a timed sweep or a person's Clean up waits for no rest", async () => {
	const b = bench({ dockerFree: 10, images: [1, 2] });
	b.outcome = "refused";
	await b.guard.tick();
	b.images = [3]; b.outcome = undefined;
	b.at += 60_000;
	await b.guard.tick();
	assert.ok(!b.removed.includes(id(3)), "a minute is no rest");
	await b.guard.sweep();
	assert.ok(b.removed.includes(id(3)));
	b.images = [4];
	assert.equal(b.guard.cleanNow({ images: new Set([id(4)]), sandboxes: new Set() }), true);
	while (b.guard.running()) await new Promise(setImmediate);
	assert.ok(b.removed.includes(id(4)));
	b.images = [5];
	b.at += DISK_REST_MS;
	await b.guard.tick();
	assert.ok(b.removed.includes(id(5)));
	// One that found nothing does not keep a disk that fills right after it from being cleaned.
	const c = bench({});
	await c.guard.first();
	await c.guard.sweep();
	assert.equal(c.published.at(-1).state, "ok", "and the record says at once that it is over");
	c.dockerFree = 10; c.images = [1];
	await c.guard.tick();
	assert.deepEqual(c.removed, [id(1)]);
});

test("what everything takes is read once an hour, and again only after a cleaning that removed something", async () => {
	let reads = 0;
	const b = bench({ dockerFree: 10, over: { readUsage: async () => { reads++; return []; } } });
	for (let i = 0; i < 40; i++) { await b.guard.tick(); b.at += 60_000; }
	assert.equal(reads, 1, "three cleanings that found nothing read nothing");
	b.images = [1];
	b.at += DISK_REST_MS;
	await b.guard.tick();
	assert.equal(reads, 2);
});

test("nothing left to remove is said, and tried again after a while though the disk is read each time", async () => {
	const b = bench({ free: 10 });
	await b.guard.tick();
	assert.equal(b.published.at(-1).state, "nothing-left");
	const passes = b.sandboxPasses.length;
	b.at += 60_000;
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, passes);
	b.at += DISK_REST_MS;
	await b.guard.tick();
	assert.equal(b.sandboxPasses.length, passes + 1);
});

test("below its mark the worker takes no job until there is room again", async () => {
	const b = bench({ free: 4 });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.notices.length, b.guard.held()], [["hold disk"], 1, true]);
	assert.deepEqual(b.published.at(-1).hold, { cause: "disk", scope: "host", reason: "disk-critical", since: b.notices[0].since, volumes: ["jobs", "sandboxes", "logs", "artifacts"] });
	assert.deepEqual(b.notices[0].volumes, ["jobs"], "one disk, one notice");
	for (const free of [3, 6, 14, 2]) { b.free = free; b.at += 60_000; await b.guard.tick(); }
	assert.deepEqual([b.holds, b.notices.length], [["hold disk"], 1], "neither a second notice nor an early start");
	b.free = 15;
	await b.guard.tick();
	assert.deepEqual([b.holds, b.guard.held(), b.published.at(-1).hold], [["hold disk", "release disk"], false, null]);
	b.free = 1;
	await b.guard.tick();
	assert.deepEqual([b.guard.held(), b.notices.length], [true, 1], "a new hold on the same day tells nobody twice");
});

test("one notice a day for a disk, whichever of its folders is read first, and over a restart", async () => {
	const b = bench({ over: { readHeld: async () => b.row, writeHeld: async (row) => { b.row = parseDiskHeld(JSON.stringify(row)); } } });
	b.own = { logs: 50 };
	const flap = async () => { b.free = 4; await b.guard.tick(); b.free = 50; await b.guard.tick(); };
	for (let i = 0; i < 20; i++) { b.at += 3_600_000; await flap(); }
	assert.equal(b.notices.length, 1);
	assert.deepEqual([b.row.since, Object.keys(b.row.noticed)], [null, ["jobs", "sandboxes", "artifacts", "docker"]]);
	b.dockerFree = 1;
	await b.guard.tick();
	assert.deepEqual(b.notices.map((n) => n.volumes), [["jobs"]], "Docker's disk has the size of the machine's own here: it is the same one");
	const c = bench({ free: 4, over: { readHeld: async () => b.row, now: () => b.at } });
	await c.guard.tick();
	assert.deepEqual([c.guard.held(), c.notices.length], [true, 0]);
	b.dockerFree = 50; await b.guard.tick();
	b.at += DISK_NOTICE_EVERY_MS;
	await flap();
	assert.equal(b.notices.length, 2, "the next day it is told again");
	b.own = { logs: 4 };
	await b.guard.tick();
	assert.deepEqual(b.notices.at(-1).volumes, ["logs"], "another disk is another notice");
});

test("a Docker that lost every image it could be measured with starts no hold and ends none", async () => {
	const b = bench({ dockerFree: 4 });
	await b.guard.tick();
	assert.equal(b.guard.pullHeld(), true, "a full disk takes no image");
	b.dockerFree = "unmeasured";
	await b.guard.tick();
	assert.equal(b.guard.held(), true, "a prune may have made no room");
	assert.equal(b.guard.pullHeld(), false, "the image that ends the hold may be pulled");
	b.own = { logs: 4 };
	await b.guard.tick();
	assert.equal(b.guard.pullHeld(), true, "not while another disk is full");
	b.own = {};
	await b.guard.tick();
	b.dockerFree = null;
	await b.guard.tick();
	assert.equal(b.guard.pullHeld(), true, "nor on a Docker that does not answer");
	b.dockerFree = "unmeasured";
	await b.guard.tick();
	const said = parseDiskRecord(JSON.stringify(b.published.at(-1))).volumes.find((v) => v.id === "docker");
	assert.match(volumeWords(said), /no image left to measure it with/);
	b.at += 2 * 86_400_000;
	await b.guard.tick();
	assert.equal(b.guard.held(), true, "it answers, so no day ends it");
	b.dockerFree = 60;
	await b.guard.tick();
	assert.equal(b.guard.held(), false, "an image is back, and measured");
	const c = bench({ dockerFree: "unmeasured" });
	await c.guard.tick();
	assert.equal(c.guard.held(), false);
});

test("a runtime that never answered for a day holds nothing, over a restart too", async () => {
	let kept = null;
	const over = { writeHeld: async (row) => { kept = JSON.stringify(row); }, readHeld: async () => parseDiskHeld(kept) };
	const b = bench({ dockerFree: 4, over });
	await b.guard.tick();
	b.dockerFree = null;
	await b.guard.tick();
	b.at += 20 * 3_600_000;
	await b.guard.tick();
	assert.equal(b.guard.held(), true, "one that does not answer says nothing");
	b.dockerFree = 4;
	await b.guard.tick();
	b.dockerFree = null;
	b.at += 5 * 3_600_000;
	await b.guard.tick();
	b.at += 20 * 3_600_000;
	await b.guard.tick();
	assert.equal(b.guard.held(), true, "it answered in between");
	const c = bench({ dockerFree: null, over });
	c.at = b.at + 3_600_000;
	await c.guard.first();
	assert.equal(c.guard.held(), true, "a restart ends nothing");
	c.at = b.at + 4 * 3_600_000;
	await c.guard.tick();
	assert.equal(c.guard.held(), false, "and starts no day anew");
	const d = bench({ free: null, dockerFree: 50, over: { readHeld: async () => ({ since: 1, volumes: ["logs"], noticed: {}, silent: {} }) } });
	await d.guard.first();
	d.at += 2 * 86_400_000;
	await d.guard.tick();
	assert.equal(d.guard.held(), true, "a folder of this machine is no runtime");
});

test("a second disk that fills during a hold has a notice of its own", async () => {
	const b = bench({ dockerFree: 80 });
	b.own = { jobs: 4, logs: 80 };
	b.free = 80;
	await b.guard.tick();
	b.dockerFree = 4;
	for (let i = 0; i < 3; i++) await b.guard.tick();
	assert.deepEqual(b.notices.map((n) => n.volumes), [["jobs"], ["docker"]]);
});

test("which part did not read is said where no image goes", async () => {
	const b = bench({ dockerFree: 80, over: { readPlan: async () => ({ unread: "triggers" }) } });
	await b.guard.tick();
	const row = parseDiskRecord(JSON.stringify(b.published.at(-1)));
	assert.deepEqual([row.images, row.imagesUnread], [null, "triggers"]);
	assert.equal(parseDiskRecord(JSON.stringify({ ...b.published.at(-1), imagesUnread: "<b>" })).imagesUnread, null);
});

test("a cleaning that hangs keeps no hold: the disk is read all the same", async () => {
	const b = bench({ free: 4, over: { setTimeoutFn: (fn, ms) => (ms === 600_000 ? void setImmediate(fn) : 0), clearTimeoutFn: () => {} } });
	b.sandboxPass = () => new Promise(() => {});
	await b.guard.tick();
	assert.equal(b.guard.held(), true);
	b.free = 50;
	await b.guard.tick();
	assert.deepEqual([b.guard.held(), b.guard.running()], [false, true]);
});

test("a disk that is not read is neither full nor empty: it starts no hold and ends none", async () => {
	const b = bench({ free: null, dockerFree: null, images: [1] });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.removed, b.published.at(-1).state], [[], [], "not-read"]);
	assert.ok(b.published.at(-1).volumes.every((v) => !v.read));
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
	const again = bench({ free: 4, over: { readHeld: async () => ({ since: 5, volumes: ["jobs"], noticed: { jobs: 999_999_999 } }) } });
	await again.guard.first();
	again.guard.attach();
	assert.deepEqual([again.notices.length, again.guard.held(), again.guard.record().hold.since], [0, true, 5]);
	assert.ok(again.holds.includes("hold disk"));
});

test("a hold survives a restart between its two marks, until there is room", async () => {
	const left = { since: 5, volumes: ["jobs", "docker"], noticed: { jobs: 1 } };
	let reads = 0;
	const b = bench({ free: 9, dockerFree: 9, over: { readHeld: async () => { reads += 1; return left; }, reapSandboxes: async () => ({ more: false, reaped: 0 }) } });
	await b.guard.first();
	assert.deepEqual([b.guard.held(), b.guard.record().hold.since, b.notices.length], [true, 5, 0]);
	b.free = 15;
	await b.guard.tick();
	assert.equal(b.guard.held(), true, "Docker's disk caused it too");
	b.dockerFree = 15;
	await b.guard.tick();
	await b.guard.tick();
	assert.deepEqual([b.guard.held(), reads], [false, 1], "read once: an ended hold does not come back from its row");
	for (const [row, held, what] of [[{ ...left, volumes: ["docker"] }, true, "one not read is not known to have room"], [{ ...left, volumes: ["podman"] }, false, "a disk this worker has no more"], [null, false, "none"]]) {
		const c = bench({ free: 9, dockerFree: null, over: { readHeld: async () => row } });
		await c.guard.first();
		assert.equal(c.guard.held(), held, what);
	}
	// A Valkey that is not there yet as the worker starts is asked again.
	let up = false;
	const d = bench({ free: 9, over: { readHeld: async () => { if (!up) throw new Error("down"); return left; } } });
	await d.guard.first();
	assert.equal(d.guard.held(), false);
	up = true;
	await d.guard.tick();
	assert.equal(d.guard.held(), true);
	const off = bench({ free: 9, over: { settings: { ...settings, critical: 0 }, readHeld: async () => left } });
	await off.guard.first();
	assert.equal(off.guard.held(), false, "switched off since");
});

test("the marks are bytes of each disk: the share or the GB, whichever is less", () => {
	const at = (gb, over = {}) => Object.fromEntries(Object.entries(diskMarks(gb * 1e9, { ...settings, ...over })).map(([k, v]) => [k, Math.round(v / 1e7) / 100]));
	assert.deepEqual(at(460), { clean: 30, hold: 10, again: 12.5, full: 2 });
	assert.deepEqual(at(60), { clean: 9, hold: 3, again: 5, full: 0.6 });
	assert.deepEqual(at(4000), { clean: 30, hold: 10, again: 12.5, full: 2 });
	assert.deepEqual(at(460, { lowGb: 0, criticalGb: 0 }), { clean: 69, hold: 23, again: 28.75, full: 2 });
	// Small disks: the end is the clean-up mark, where a cleaning stops.
	assert.deepEqual(at(20), { clean: 3, hold: 1, again: 3, full: 0.2 });
	assert.deepEqual(at(10), { clean: 1.5, hold: 0.5, again: 1.5, full: 0.1 });
	assert.deepEqual(at(10, { low: 0 }), { clean: 0, hold: 0.5, again: 2.5, full: 0.1 });
	// Whichever setting puts the hold at or above the clean-up mark, it begins under it, and what was asked is said.
	assert.deepEqual(at(4000, { criticalGb: 0 }), { clean: 30, hold: 24, again: 30, full: 2 });
	assert.deepEqual(at(460, { low: 5, critical: 20 }), { clean: 23, hold: 10, again: 12.5, full: 2 });
	assert.deepEqual(at(100, { low: 5, critical: 20 }), { clean: 5, hold: 4, again: 5, full: 1 });
	assert.equal(holdAsked(4e12, { ...settings, criticalGb: 0 }), 2e11);
	assert.equal(holdAsked(4e12, settings), null);
	assert.equal(holdAsked(4e12, { ...settings, low: 0, criticalGb: 0 }), null, "nothing to be above");
	for (const total of [1e8, 2e9, 1e10, 4e10, 5e11, 1e13]) for (const low of [0, 3, 5, 6, 15, 50]) for (const critical of [1, 5, 20, 50]) for (const lowGb of [0, 1, 10, 30]) for (const criticalGb of [0, 1, 10, 40]) {
		const m = diskMarks(total, { low, critical, lowGb, criticalGb });
		const said = JSON.stringify([total, low, critical, lowGb, criticalGb, m]);
		assert.ok(m.again > m.hold && m.again < total && m.full <= m.hold, said);
		if (m.clean > 0) assert.ok(m.hold < m.clean && m.again <= m.clean, said);
		assert.ok(checkpointFloor(total, { low, critical, lowGb, criticalGb }) < m.hold, said);
	}
	assert.equal(checkpointFloor(460e9, { critical: 0, criticalGb: 0 }), 5e9);
	assert.deepEqual([markWords(5, 10), markWords(5, 0)], ["5% or 10 GB, whichever is less", "5%"]);
});

test("a folder that hangs is asked once, and its reading never comes back as room", async () => {
	let asked = 0;
	const read = () => readVolumes({ paths: [{ id: "logs", path: "/hangs" }], docker: null, pathReadMs: 5, readPath: () => { asked++; return new Promise(() => {}); } });
	assert.deepEqual([(await read())[0].read, (await read())[0].read, asked], [false, false, 1]);
});

test("0 switches each mark off", async () => {
	const b = bench({ free: 1, over: { settings: { ...settings, low: 0, critical: 0 } } });
	await b.guard.tick();
	assert.deepEqual([b.holds, b.sandboxPasses.length, b.published.at(-1).state], [[], 0, "off"]);
	assert.equal(below({ read: true, free: 15, total: 100 }, "clean", settings), false);
	assert.equal(below({ read: true, free: 0, total: null }, "clean", { ...settings, low: 0 }), false);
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
	const b = bench({ free: 10, dockerFree: 10, images: [1, 2, 3] });
	b.onRemove = () => { void b.guard.close(); };
	await b.guard.tick();
	assert.deepEqual([b.removed.length, b.pruned], [1, 0]);
});

test("the published record reads back, and an unknown shape is nothing", async () => {
	const b = bench({ free: 4, images: [], over: { readUsage: async () => [{ id: "build-cache", bytes: 10, removable: 4 }, { id: "sandboxes", bytes: null, removable: null }] } });
	await b.guard.tick();
	const read = parseDiskRecord(JSON.stringify(b.published.at(-1)));
	assert.deepEqual(read.volumes.filter((v) => ["jobs", "docker"].includes(v.id)), [{ id: "jobs", read: true, free: 4, total: 100 }, { id: "docker", read: true, free: 50, total: 100 }]);
	assert.deepEqual([read.settings.lowGb, read.settings.criticalGb], [30, 10]);
	assert.deepEqual([read.hold.reason, read.usage.length, read.state], ["disk-critical", 2, "nothing-left"]);
	for (const raw of [null, "{", JSON.stringify({ v: 2 }), JSON.stringify({ ...b.published.at(-1), state: "fine" }), "x".repeat(20_000)]) assert.equal(parseDiskRecord(raw), null);
	assert.equal(volumeWords({ read: false }), "free space not read");
	assert.equal(volumeWords({ read: true, free: 0, total: null }), "no space left");
	assert.equal(volumeWords({ read: true, free: 96e9, total: 460e9 }), "96 GB free of 460 GB (20%)");
});

test("a daemon that throws is a disk not read", async () => {
	assert.deepEqual(await readVolumes({ paths: [], docker: { free: async () => { throw new Error("x"); } } }), [{ id: "docker", read: false, free: null, total: null, device: null }]);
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

test("doctor says what a person has to do: no image to measure with, and what did not read", async () => {
	const b = bench({ dockerFree: 4, over: { readPlan: async () => ({ unread: "triggers" }) } });
	await b.guard.tick();
	b.dockerFree = "unmeasured";
	await b.guard.tick();
	const lines = diskKeepingChecks(parseDiskRecord(JSON.stringify(b.published.at(-1))));
	assert.match(lines[0].label, /^This machine starts no new job: .*Docker's own disk: free space not known, since Docker has no image left to measure it with/);
	assert.match(lines.find((l) => l.label.startsWith("Docker's own disk")).fix, /^pull the job image/);
	assert.match(lines.find((l) => l.label.startsWith("it removes no job image")).label, /the triggers file is missing or does not read/);
	const holds = await readDiskHolds({ mget: async () => [JSON.stringify(b.published.at(-1))] }, [{ name: "mini1" }], { timeoutMs: 1_000 });
	assert.equal(holds[0].text, "Docker's own disk cannot be measured, since no image is left there");
});
