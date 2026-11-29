import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { RESIDENT_BACKOFF_MAX_MS, RESIDENT_BACKOFF_MIN_MS, RESIDENT_FENCE_GRACE_S, RESIDENT_HEALTHY_RESET_MS, RESIDENT_KILL_SWITCH_BOUND_MS, RESIDENT_SWEEP_SAY_MS, RESIDENT_TICK_MS, heartbeatState, makeResidentEntriesReader, makeResidentSupervisor, nextUtcMidnight, residentKillSwitch } from "../src/resident-supervisor.mjs";
import { RESIDENT_LEASE_TTL_MS, RESIDENT_SELF_FENCE_MS } from "../src/resident-lease.mjs";
import { residentStatusRow } from "../src/resident-state.mjs";
import { makeResidentRunner } from "../src/resident-container.mjs";
import { validateResidents } from "../src/residents.mjs";

// The resident supervisor (issue #1136, DES-RESIDENT-SUPERVISOR) driven through fakes with an ordered call log: the start
// order, the one stop order, the self-fence that writes nothing, restarts with backoff, the crash loop, exit 2, the kill
// switch that fails closed, the planned end at midnight, a changed or removed entry, the boot sweep that spares every
// job and sandbox container, and the host budget's reservations.

const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const block = (over = {}, extra = {}) => validateResidents({ triage: { purpose: "triage the inbox", image: IMAGE, command: "/triage --watch", folder: "/srv/triage", worker: "mini2", venue: "local", ...over }, ...extra }, "triggers.json");

/** A container handle the test ends by hand: `finish(code, line)`. */
function fakeHandle() {
	let resolve;
	const done = new Promise((r) => {
		resolve = r;
	});
	return { done, kill() {}, finish: (code, line = null, verified = line !== null) => resolve({ code, line, verified, error: null }) };
}

/**
 * Everything the supervisor asks, as fakes writing one ordered log. `pauses` and `kill` are mutable: the test changes
 * them between ticks. `leaseHeld` false makes the lease answer `elsewhere`; `fenceAfter` makes `heldFor` false.
 */
function harness({ entries = block(), residentsDir = tempDir("resident-sup-"), budgetFits = true } = {}) {
	const calls = [];
	const h = { calls, t: T0, entries, kill: false, killThrows: false, pauses: {}, pausesUnreadable: false, leaseHeld: true, heldFor: true, renewLost: false, auditFails: false, handles: [], preStart: null, statusWrites: [], segments: 0, reserved: null, openRecords: {} };
	const lease = {
		async acquire() {
			calls.push(["lease-acquire"]);
			return h.leaseHeld ? { held: true, value: "1:mini2:u", generation: 1 } : { held: false, holder: { generation: 1, host: "mini3", token: "x" } };
		},
		async renew() {
			calls.push(["lease-renew"]);
			if (h.renewGate) await h.renewGate;
			return h.renewLost ? { ok: false, lost: true } : { ok: true };
		},
		async release() {
			calls.push(["lease-release"]);
			return { ok: true };
		},
		heldFor: () => h.heldFor,
		generation: () => 1,
	};
	const state = {
		async readPauses() {
			return h.pausesUnreadable ? { pauses: null, unreadable: "ETIMEDOUT" } : { pauses: { ...h.pauses }, unreadable: null };
		},
		async setPaused(name, { kind, lease: l }) {
			calls.push(["set-paused", name, kind, l === lease]);
			h.pauses[name] = { by: "mini2", at: new Date(h.t).toISOString(), kind };
			return { ok: true };
		},
		async writeStatus(l, name, fields) {
			calls.push(["status", fields.state, fields.reason]);
			h.statusWrites.push(fields);
			return { ok: true };
		},
		async pushSegment(l, name, fields) {
			calls.push(["segment-push", fields.segment, fields.reason]);
			return { ok: true };
		},
	};
	const venue = {
		venue: "local",
		bin: "docker",
		async options() {
			calls.push(["options"]);
			return { user: null, relabel: false, cgroupParent: "piresident.slice" };
		},
		check() {
			if (h.checkThrows) throw new Error("resident run: a podman resident runs keep-id, which needs a user");
		},
		run({ entry, segment, segmentEndMs }) {
			calls.push(["run", entry.name, segment, segmentEndMs]);
			const handle = fakeHandle();
			h.handles.push(handle);
			return handle;
		},
		async stop(container, { graceSeconds } = {}) {
			calls.push(["stop", container, graceSeconds ?? null]);
			// The runner's own SIGTERM path: its signed line and 143.
			h.handles.at(-1)?.finish(143, { event: "exit", code: 143, reason: "terminated" });
			return { stopped: true };
		},
		listContainers: async () => [],
		listNetworks: async () => [],
	};
	const egress = {
		armed: true,
		ready: async () => (calls.push(["egress-ready"]), { ok: true }),
		open: async (v, entry) => (calls.push(["egress-open", entry.name]), { ok: true }),
		close: async (v, name) => calls.push(["egress-close", name]),
		reattach: async () => (calls.push(["egress-reattach"]), { reattached: false, ok: true }),
	};
	const records = {
		open: (fields) => {
			h.segments += 1;
			calls.push(["record-open", h.segments]);
			h.openRecords[h.segments] = { segment: h.segments, startedAt: fields.startedAt, stoppedAt: null };
			return { segment: h.segments };
		},
		close: (name, segment, { reason, exitAuth }) => {
			calls.push(["record-close", segment, reason, exitAuth]);
			h.openRecords[segment] = { ...h.openRecords[segment], stoppedAt: "x" };
		},
		current: () => (h.segments === 0 ? null : h.segments),
		read: (name, segment) => h.openRecords[segment] ?? null,
		discard: (name, segment) => {
			calls.push(["record-discard", segment]);
			delete h.openRecords[segment];
			h.segments -= 1;
			return true;
		},
	};
	const audit = {
		append: (row) => {
			if (h.auditFails) throw Object.assign(new Error("disk full"), { code: "ENOSPC" });
			calls.push(["audit", row.event, row.reason ?? row.kind ?? null]);
		},
	};
	const budget = {
		residentFits: (extra) => (calls.push(["budget-fits", extra?.memMiB ?? null]), budgetFits ? { fits: true } : { fits: false, why: "memory" }),
		refresh: () => calls.push(["budget-refresh"]),
	};
	const sup = makeResidentSupervisor({
		entries: () => h.entries,
		workerName: "mini2",
		venues: { local: venue },
		leaseFor: () => lease,
		state,
		hostBudget: () => budget,
		egress,
		records,
		audit,
		isPaused: async () => {
			if (h.killThrows) throw new Error("no answer");
			return h.kill;
		},
		preStart: async (entry) => (calls.push(["pre-start", entry.name]), h.preStart),
		withdraw: async () => calls.push(["withdraw"]),
		residentsDir,
		maxTurns: 30,
		now: () => h.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	h.sup = sup;
	h.residentsDir = residentsDir;
	h.beat = (mtime) => {
		const dir = join(residentsDir, "triage", "heartbeat");
		fs.mkdirSync(dir, { recursive: true });
		fs.writeFileSync(join(dir, "beat"), "");
		fs.utimesSync(join(dir, "beat"), new Date(mtime), new Date(mtime));
	};
	h.names = (from = 0) => calls.slice(from).map((c) => c[0]);
	return h;
}

const flush = () => new Promise((resolve) => setImmediate(resolve));

test("a start runs in one order: the lease, the refusals, the egress check, the budget (reserved from here), the venue's options, the folders, the network and grant, the record, the audit row last, then the container (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	assert.deepEqual(h.names(), ["lease-acquire", "pre-start", "egress-ready", "budget-fits", "budget-refresh", "options", "egress-open", "record-open", "audit", "run", "status"]);
	// The grant is read back before the container: `egress.open` answers only once its read back passed, and the container
	// starts after it answered.
	assert.ok(h.names().indexOf("egress-open") < h.names().indexOf("run"));
	const run = h.calls.find((c) => c[0] === "run");
	assert.equal(run[3], nextUtcMidnight(T0), "the segment ends at the next 00:00:00 UTC");
	assert.equal(run[3], Date.parse("2026-11-30T00:00:00.000Z"));
	assert.deepEqual(h.calls.at(-1), ["status", "running", null]);
	assert.ok(fs.statSync(join(h.residentsDir, "triage", "heartbeat")).isDirectory(), "the heartbeat folder is made before the container");
	assert.equal(fs.statSync(join(h.residentsDir, "triage")).mode & 0o777, 0o700);
	assert.deepEqual(h.sup.reservations(), { memMiB: 1024, cpuCenti: 50, count: 1 }, "a running resident reserves its size");
});

test("every stop path runs one order: withdraw, stop, grant and network, record, segment summary, audit (a person's pause) (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	h.pauses.triage = { by: "cli@mini2", at: new Date(T0).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from), ["lease-renew", "withdraw", "stop", "egress-close", "record-close", "segment-push", "audit", "budget-refresh", "status"]);
	assert.deepEqual(h.calls.find((c) => c[0] === "record-close"), ["record-close", 1, "paused", "verified"], "the runner's own line after the worker's SIGTERM is verified");
	assert.deepEqual(h.calls.at(-1), ["status", "paused", "paused"]);
	assert.deepEqual(h.sup.reservations(), { memMiB: 0, cpuCenti: 0, count: 0 }, "a paused resident reserves nothing");
	// Paused, it stays stopped tick after tick, and nothing starts it.
	h.t += RESIDENT_TICK_MS;
	const later = h.calls.length;
	await h.sup.tick();
	assert.ok(!h.names(later).includes("run"));
	// Resumed (the pause row gone), it starts again from the current entry.
	delete h.pauses.triage;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2);
});

test("the fleet kill switch stops a running resident and keeps it stopped; a pause flag that cannot be read starts nothing (fail closed) (#1136)", async () => {
	const h = harness();
	h.killThrows = true;
	await h.sup.boot();
	assert.ok(!h.names().includes("run"), "an unreadable kill switch never starts a resident");
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "pause-unreadable"]);
	h.killThrows = false;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(h.names().includes("run"), "read again on the next tick, it starts");
	h.kill = true;
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from).filter((n) => ["withdraw", "stop", "record-close"].includes(n)), ["withdraw", "stop", "record-close"]);
	assert.equal(h.calls.find((c, i) => i >= from && c[0] === "record-close")[2], "kill-switch");
	assert.deepEqual(h.calls.at(-1), ["status", "paused", "kill-switch"]);
	assert.ok(!h.calls.some((c) => c[0] === "set-paused"), "the kill switch is never stored");
	// While a running resident's kill switch cannot be read, it keeps running (the lease's self-fence covers Valkey gone).
	const g = harness();
	await g.sup.boot();
	g.killThrows = true;
	g.t += RESIDENT_TICK_MS;
	const was = g.calls.length;
	await g.sup.tick();
	assert.ok(!g.names(was).includes("stop"));
	// And a stored-pause read that fails starts nothing either.
	const p = harness();
	p.pausesUnreadable = true;
	await p.sup.boot();
	assert.ok(!p.names().includes("run"));
});

test("a lost lease fences itself: withdraw, stop, grant and network, and NOTHING written after: no record, summary, status or audit (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	h.renewLost = true;
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from), ["lease-renew", "withdraw", "stop", "egress-close", "budget-refresh"]);
	assert.deepEqual(h.calls.find((c, i) => i >= from && c[0] === "stop"), ["stop", "pi-resident-triage", RESIDENT_FENCE_GRACE_S], "the fence's stop takes the short grace");
	assert.equal(RESIDENT_FENCE_GRACE_S, 5);
	assert.equal(h.sup.snapshot()[0].state, "elsewhere");
	// A holder whose renews only stopped answering (no "lost") fences once `heldFor` says 15 s passed.
	const g = harness();
	await g.sup.boot();
	g.heldFor = false;
	g.t += RESIDENT_TICK_MS;
	const was = g.calls.length;
	await g.sup.tick();
	assert.deepEqual(g.names(was), ["lease-renew", "withdraw", "stop", "egress-close", "budget-refresh"]);
});

test("the next holder records a segment this host left open as crashed, once it holds the lease, before it starts fresh (#1136)", async () => {
	const h = harness();
	h.segments = 4;
	h.openRecords[4] = { segment: 4, startedAt: "2026-11-29T08:00:00.000Z", stoppedAt: null };
	await h.sup.boot();
	assert.deepEqual(h.names().slice(0, 5), ["lease-acquire", "record-close", "segment-push", "audit", "pre-start"]);
	assert.deepEqual(h.calls[1], ["record-close", 4, "crashed", "unverified"]);
	assert.deepEqual(h.calls.find((c) => c[0] === "record-open"), ["record-open", 5]);
});

test("a crash restarts with a backoff of 5 s doubling to 300 s, reset after ten healthy minutes, and the restart past maxRestarts within the window is a crash loop, stored and shown (#1136)", async () => {
	const h = harness({ entries: block({ restart: { maxRestarts: 3, withinMinutes: 60 } }) });
	await h.sup.boot();
	const crash = async () => {
		h.handles.at(-1).finish(1);
		await flush();
		h.t += 1_000;
		await h.sup.tick();
	};
	await crash();
	assert.equal(h.calls.filter((c) => c[0] === "record-close").at(-1)[2], "restart");
	assert.deepEqual(h.calls.at(-1), ["status", "restarting", "restart"]);
	// Inside the backoff nothing starts.
	h.t += RESIDENT_BACKOFF_MIN_MS - 2_000;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1);
	h.t += 2_000;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2, "5 s after the crash it starts again");
	await crash();
	h.t += 2 * RESIDENT_BACKOFF_MIN_MS - 1_000;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2, "the second backoff is 10 s");
	h.t += 1_000;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 3);
	await crash();
	h.t += 4 * RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 4);
	assert.equal(h.sup.snapshot()[0].restarts, 3);
	// The fourth failure inside the hour would be the fourth restart, past maxRestarts 3: a crash loop.
	await crash();
	assert.equal(h.calls.filter((c) => c[0] === "record-close").at(-1)[2], "crash-loop");
	assert.deepEqual(h.calls.find((c) => c[0] === "set-paused"), ["set-paused", "triage", "crash-loop", true], "stored behind the fence");
	assert.ok(h.calls.some((c) => c[0] === "audit" && c[1] === "pause" && c[2] === "crash-loop"));
	assert.deepEqual(h.sup.snapshot()[0].state, "crash-loop");
	assert.deepEqual(h.sup.reservations(), { memMiB: 0, cpuCenti: 0, count: 0 }, "a crash loop reserves nothing");
	h.t += RESIDENT_BACKOFF_MAX_MS * 2;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 4, "a crash loop stays stopped until a person resumes it");
	assert.deepEqual(h.calls.at(-1), ["status", "crash-loop", "crash-loop"]);

	// The backoff caps at 300 s, and a container that ran ten healthy minutes starts it over at 5 s.
	const g = harness({ entries: block({ restart: { maxRestarts: 20, withinMinutes: 1 } }) });
	await g.sup.boot();
	let backoff = 0;
	for (let i = 0; i < 8; i++) {
		g.handles.at(-1).finish(1);
		await flush();
		g.t += 61_000;
		await g.sup.tick();
		backoff = Math.min(backoff === 0 ? RESIDENT_BACKOFF_MIN_MS : backoff * 2, RESIDENT_BACKOFF_MAX_MS);
		g.t += backoff;
		await g.sup.tick();
	}
	assert.equal(backoff, RESIDENT_BACKOFF_MAX_MS);
	g.t += RESIDENT_HEALTHY_RESET_MS;
	g.handles.at(-1).finish(1);
	await flush();
	await g.sup.tick();
	const runs = g.calls.filter((c) => c[0] === "run").length;
	g.t += RESIDENT_BACKOFF_MIN_MS;
	await g.sup.tick();
	assert.equal(g.calls.filter((c) => c[0] === "run").length, runs + 1, "after ten healthy minutes the backoff is 5 s again");
});

test("exit 2 is stopped as exit-2 and never restarted until a person resumes it, with or without the runner's line; a verified hold-spent end is planned (#1136)", async () => {
	for (const line of [{ event: "exit", code: 2, reason: "command-unregistered" }, null]) {
		const h = harness();
		await h.sup.boot();
		h.handles.at(-1).finish(2, line);
		await flush();
		h.t += 1_000;
		await h.sup.tick();
		assert.equal(h.calls.find((c) => c[0] === "record-close")[2], "exit-2");
		assert.deepEqual(h.calls.find((c) => c[0] === "set-paused"), ["set-paused", "triage", "exit-2", true]);
		assert.deepEqual(h.calls.at(-1), ["status", "paused", "exit-2"]);
		h.t += RESIDENT_BACKOFF_MAX_MS;
		await h.sup.tick();
		assert.equal(h.calls.filter((c) => c[0] === "run").length, 1, "not restarted");
	}
	const spent = harness();
	await spent.sup.boot();
	spent.handles.at(-1).finish(2, { event: "exit", code: 2, reason: "resident-hold-spent" });
	await flush();
	spent.t += 1_000;
	await spent.sup.tick();
	assert.equal(spent.calls.find((c) => c[0] === "record-close")[2], "hold-spent");
	assert.ok(!spent.calls.some((c) => c[0] === "set-paused"));
	assert.equal(spent.calls.filter((c) => c[0] === "run").length, 2, "a planned end opens the next segment at once");
	assert.equal(spent.sup.snapshot()[0].restarts, 0, "and counts no restart");
});

test("a missed heartbeat restarts the container: a beat older than missedAfterSeconds, none since the start, or a symlink in its place (#1136)", async () => {
	const h = harness({ entries: block({ heartbeat: { missedAfterSeconds: 30 } }) });
	await h.sup.boot();
	h.beat(T0 + 10_000);
	h.t = T0 + 35_000;
	await h.sup.tick();
	assert.ok(!h.calls.some((c) => c[0] === "stop"), "a beat 25 s old is fresh");
	h.t = T0 + 45_000;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from).filter((n) => ["withdraw", "stop", "egress-close", "record-close"].includes(n)), ["withdraw", "stop", "egress-close", "record-close"]);
	assert.equal(h.calls.find((c) => c[0] === "record-close")[2], "missed-heartbeat");
	assert.deepEqual(h.calls.at(-1), ["status", "restarting", "missed-heartbeat"]);

	// No beat at all: counted from the container's start.
	const dir = tempDir("resident-beat-");
	const beat = join(dir, "beat");
	assert.deepEqual(heartbeatState({ beatPath: beat, heartbeat: { missedAfterSeconds: 30 }, startedAt: T0, t: T0 + 29_000, fs }), { missed: false, ageMs: 29_000 }, "its age counts from the start");
	assert.equal(heartbeatState({ beatPath: beat, heartbeat: { missedAfterSeconds: 30 }, startedAt: T0, t: T0 + 31_000, fs }).missed, true);
	// A beat from before this container started does not count for it.
	fs.writeFileSync(beat, "");
	fs.utimesSync(beat, new Date(T0 - 1_000), new Date(T0 - 1_000));
	assert.equal(heartbeatState({ beatPath: beat, heartbeat: { missedAfterSeconds: 30 }, startedAt: T0, t: T0 + 31_000, fs }).missed, true);
	// A symlink to a fresh file is no beat: only a regular file's mtime is read.
	const real = join(dir, "real");
	fs.writeFileSync(real, "");
	fs.unlinkSync(beat);
	fs.symlinkSync(real, beat);
	fs.utimesSync(real, new Date(T0 + 30_000), new Date(T0 + 30_000));
	assert.equal(heartbeatState({ beatPath: beat, heartbeat: { missedAfterSeconds: 30 }, startedAt: T0, t: T0 + 31_000, fs }).missed, true);
	// heartbeat: false is never missed.
	assert.equal(heartbeatState({ beatPath: beat, heartbeat: false, startedAt: T0, t: T0 + 10 * 86_400_000, fs }).missed, false);
});

test("the planned end at 00:00:00 UTC stops the container and opens the next segment at once, counting no restart (#1136)", async () => {
	const h = harness({ entries: block({ heartbeat: false }) });
	h.t = Date.parse("2026-11-29T23:59:58.000Z");
	await h.sup.boot();
	h.t = Date.parse("2026-11-30T00:00:00.000Z");
	await h.sup.tick();
	assert.equal(h.calls.find((c) => c[0] === "record-close")[2], "segment-end");
	const runs = h.calls.filter((c) => c[0] === "run");
	assert.equal(runs.length, 2, "a fresh container opens the next segment in the same tick");
	assert.equal(runs[1][3], Date.parse("2026-12-01T00:00:00.000Z"));
	assert.equal(h.sup.snapshot()[0].restarts, 0);
	// The runner's own backstop end (no SIGTERM came) is read as the segment's end too, never as a crash.
	const g = harness({ entries: block({ heartbeat: false }) });
	await g.sup.boot();
	g.handles.at(-1).finish(0, { event: "exit", code: 0, reason: "resident-segment-backstop" });
	await flush();
	await g.sup.tick();
	assert.equal(g.calls.find((c) => c[0] === "record-close")[2], "segment-end");
	assert.equal(g.sup.snapshot()[0].restarts, 0);
});

test("a changed entry restarts from the current configuration at once; a removed one, or one moved to another worker, stops and gives the lease up (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	h.entries = block({ memory: "2g" });
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.equal(h.calls.find((c) => c[0] === "record-close")[2], "entry-changed");
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2);
	assert.deepEqual(h.sup.reservations(), { memMiB: 2048, cpuCenti: 50, count: 1 }, "the new size is what it reserves");
	h.entries = block({ worker: "mini3" });
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from), ["lease-renew", "withdraw", "stop", "egress-close", "record-close", "segment-push", "audit", "lease-release", "budget-refresh"]);
	assert.equal(h.calls.at(-5)[2], "entry-removed");
	assert.deepEqual(h.sup.snapshot(), []);
});

test("an audit row that cannot be written refuses a start, closing what was made in the stop order, and never holds back a stop (#1136)", async () => {
	const h = harness();
	h.auditFails = true;
	await h.sup.boot();
	assert.ok(!h.names().includes("run"));
	assert.deepEqual(h.names().slice(h.names().indexOf("egress-open")), ["egress-open", "record-open", "egress-close", "record-discard", "budget-refresh", "status"], "the network and grant go, and the record of a start that never ran");
	assert.deepEqual(h.openRecords, {}, "no record is left open");
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "history-unwritable"]);
	const g = harness();
	await g.sup.boot();
	g.auditFails = true;
	g.pauses.triage = { by: "cli@mini2", at: new Date(T0).toISOString(), kind: "person" };
	g.t += RESIDENT_TICK_MS;
	await g.sup.tick();
	assert.ok(g.names().includes("record-close") && g.names().includes("segment-push"), "the stop ran to its end");
	assert.deepEqual(g.calls.at(-1), ["status", "paused", "paused"]);
});

test("the refusals before a start: the caller's (credentials-not-built), egress off, the host budget, another holder; each shown, nothing started (#1136)", async () => {
	const creds = harness();
	creds.preStart = { reason: "credentials-not-built", field: "models" };
	await creds.sup.boot();
	assert.deepEqual(creds.calls.at(-1), ["status", "refused", "credentials-not-built"]);
	assert.ok(!creds.names().includes("run"));
	const full = harness({ budgetFits: false });
	await full.sup.boot();
	assert.deepEqual(full.calls.at(-1), ["status", "refused", "host-budget"]);
	assert.deepEqual(full.sup.reservations(), { memMiB: 0, cpuCenti: 0, count: 0 }, "a refused resident reserves nothing");
	const elsewhere = harness();
	elsewhere.leaseHeld = false;
	await elsewhere.sup.boot();
	assert.deepEqual(elsewhere.names(), ["lease-acquire"], "another worker holds it: this one starts nothing and writes nothing");
	assert.equal(elsewhere.sup.snapshot()[0].state, "elsewhere");
	// A refusal is asked again later, not every tick.
	const later = creds.calls.length;
	creds.t += RESIDENT_TICK_MS - 1;
	await creds.sup.tick();
	assert.ok(!creds.names(later).includes("pre-start"));
});

test("an entry for another worker is never touched; worker stop stops each resident with the shorter grace and gives every lease up (#1136)", async () => {
	const h = harness({ entries: block({}, { other: { purpose: "x", image: IMAGE, command: "/other", folder: "/srv/other", worker: "mini3", venue: "local" } }) });
	await h.sup.boot();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1);
	assert.deepEqual(h.sup.snapshot().map((s) => s.name), ["triage"]);
	const from = h.calls.length;
	await h.sup.stop({ reason: "worker-stop" });
	assert.deepEqual(h.names(from), ["withdraw", "stop", "egress-close", "record-close", "segment-push", "audit", "budget-refresh", "status", "lease-release"]);
	assert.deepEqual(h.calls[from + 1], ["stop", "pi-resident-triage", 10]);
	assert.equal(h.calls[from + 3][2], "worker-stop");
});

test("the boot sweep stops and removes every resident container and network on the venue, and never a pi-job- or pi-sandbox- name; a host whose file declares none and that kept none asks nothing (#1136)", async () => {
	const steps = [];
	const step = async (bin, args) => {
		steps.push([bin, ...args]);
		if (args[0] === "ps") return { code: 0, stdout: "pi-job-42\npi-sandbox-7\nmy-pi-resident-notes\npi-resident-triage\npi-resident-old\n" };
		if (args[0] === "network" && args[1] === "ls") return { code: 0, stdout: "pi-job-42-net\npi-resident-triage-net\nmy-pi-resident-x-net\n" };
		return { code: 0, stdout: "" };
	};
	const runner = makeResidentRunner({ venue: "local", bin: "docker", step, logsDir: tempDir("resident-logs-"), residentsDir: tempDir("resident-dirs-"), options: async () => ({}) });
	const closed = [];
	const order = [];
	const h = harness();
	const sup = makeResidentSupervisor({
		entries: () => block(),
		workerName: "mini2",
		venues: { local: runner },
		leaseFor: () => ({ acquire: async () => (order.push("lease"), { held: false, holder: null }), heldFor: () => false }),
		readLease: async () => null,
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }) },
		egress: { armed: true, close: async (venue, name) => (order.push("close"), closed.push([venue, name])) },
		records: {},
		audit: { append() {} },
		isPaused: async () => false,
		residentsDir: h.residentsDir,
		maxTurns: 30,
		now: () => T0,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	await sup.boot();
	assert.deepEqual(order, ["close", "close", "lease"], "the sweep runs before any lease is taken");
	const touched = steps.filter(([, verb]) => verb === "stop" || verb === "rm").map((s) => s.at(-1));
	assert.deepEqual([...touched].sort(), ["pi-resident-old", "pi-resident-old", "pi-resident-triage", "pi-resident-triage"], "each resident container stopped and removed (side by side)");
	assert.ok(steps.every((s) => !s.some((a) => /^pi-(job|sandbox)-/.test(a)) || s[1] === "ps" || s[1] === "network"), "no job or sandbox name reaches a stop or rm");
	assert.deepEqual([...closed].sort(), [["local", "old"], ["local", "triage"]], "each swept name's network and grant go through the egress close");
	assert.deepEqual(steps.find(([, verb]) => verb === "stop"), ["docker", "stop", "-t", "30", "pi-resident-triage"]);
	// A host whose file declares residents only for other workers lists all the same (a resident moved away while this
	// worker was down leaves its container here), and with nothing listed reads nothing in Valkey.
	const quiet = [];
	const quietRunner = (log) => makeResidentRunner({ venue: "local", bin: "docker", step: async (...a) => (log.push(a), { code: 0, stdout: "" }), logsDir: "/l", residentsDir: "/r", options: async () => ({}) });
	const idle = makeResidentSupervisor({
		entries: () => block({ worker: "mini3" }),
		workerName: "mini2",
		venues: { local: quietRunner(quiet) },
		leaseFor: () => assert.fail("no lease"),
		readLease: async () => assert.fail("nothing listed, no lease read"),
		state: { readPauses: async () => assert.fail("no Valkey read") },
		egress: { armed: true },
		records: {},
		audit: { append() {} },
		isPaused: async () => assert.fail("no Valkey read"),
		residentsDir: tempDir("resident-none-"),
		maxTurns: 30,
		now: () => T0,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	await idle.boot();
	await idle.tick();
	assert.deepEqual(quiet.map((a) => a[1].slice(0, 2).join(" ")), ["ps -a", "network ls"], "listed once, at boot");
	// A host whose file declares no resident and that never kept a resident's folders asks the runtime nothing at all.
	const none = [];
	const bare = makeResidentSupervisor({ entries: () => ({}), workerName: "mini2", venues: { local: quietRunner(none) }, leaseFor: () => assert.fail("no lease"), readLease: async () => assert.fail("no read"), state: { readPauses: async () => assert.fail("no read") }, egress: { armed: true }, records: {}, audit: { append() {} }, isPaused: async () => assert.fail("no read"), residentsDir: tempDir("resident-none-"), maxTurns: 30, now: () => T0, timers: { setInterval: () => null, clearInterval: () => {} } });
	await bare.boot();
	await bare.tick();
	assert.deepEqual(none, []);
	// One that kept a resident's folders (its entry since removed with the whole block) lists, so nothing is left behind.
	const kept = tempDir("resident-kept-");
	fs.mkdirSync(join(kept, "triage"));
	const listed = [];
	const once = makeResidentSupervisor({ entries: () => ({}), workerName: "mini2", venues: { local: quietRunner(listed) }, leaseFor: () => assert.fail("no lease"), readLease: async () => null, state: { readPauses: async () => assert.fail("no read") }, egress: { armed: true }, records: {}, audit: { append() {} }, isPaused: async () => assert.fail("no read"), residentsDir: kept, maxTurns: 30, now: () => T0, timers: { setInterval: () => null, clearInterval: () => {} } });
	await once.boot();
	assert.deepEqual(listed.map((a) => a[1][0]), ["ps", "network"]);
});

/** A sweep harness: one venue listing `containers` and `networks`, a lease reader answering from `holders`, a call log. */
function sweepHarness({ entries = block(), containers = [], networks = [], holders = {}, listFails = false } = {}) {
	const h = harness({ entries });
	const s = { calls: [], containers, networks, holders, listFails, records: { gone: { segment: 3, startedAt: "2026-11-29T08:00:00.000Z", stoppedAt: null } }, logs: [] };
	s.venue = {
		options: async () => ({}),
		run: () => {
			s.calls.push(["run"]);
			return fakeHandle();
		},
		stop: async (container) => (s.calls.push(["stop", container]), { stopped: true }),
		listContainers: async () => {
			if (s.listFails) throw Object.assign(new Error("no answer"), { code: "runtime-unavailable" });
			return s.containers.map((name) => ({ container: `pi-resident-${name}`, name }));
		},
		listNetworks: async () => s.networks.map((name) => ({ network: `pi-resident-${name}-net`, name })),
	};
	s.sup = makeResidentSupervisor({
		entries: () => entries,
		workerName: "mini2",
		venues: { local: s.venue },
		leaseFor: () => ({ acquire: async () => (s.calls.push(["lease-acquire"]), { held: true, value: "1:mini2:mine", generation: 1 }), renew: async () => ({ ok: true }), release: async () => ({ ok: true }), heldFor: () => true, generation: () => 1, value: () => "1:mini2:mine" }),
		readLease: async (name) => (s.calls.push(["lease-read", name]), s.holders[name] ?? null),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), setPaused: async () => ({ ok: true }), writeStatus: async (l, name, f) => (s.calls.push(["status", f.state]), { ok: true }), pushSegment: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async (venue, name) => s.calls.push(["egress-close", name]), reattach: async () => ({ ok: true, reattached: false }) },
		records: {
			open: () => ({ segment: 9 }),
			close: (name, segment, { reason }) => {
				s.calls.push(["record-close", name, segment, reason]);
				s.records[name] = { ...s.records[name], stoppedAt: "x" };
			},
			current: (name) => s.records[name]?.segment ?? null,
			read: (name) => s.records[name] ?? null,
		},
		audit: { append: (row) => s.calls.push(["audit", row.event, row.name, row.reason ?? null]) },
		isPaused: async () => false,
		residentsDir: h.residentsDir,
		maxTurns: 30,
		now: () => h.t,
		timers: { setInterval: () => null, clearInterval: () => {} },
		log: (event, fields) => s.logs.push([event, fields]),
	});
	s.h = h;
	return s;
}

test("the boot sweep leaves a name whose lease another process on this host holds, until that lease is gone; it stops one with no lease or another host's lease, and records a removed resident's open segment crashed (#1136)", async () => {
	const s = sweepHarness({ entries: block({ worker: "mini3" }), containers: ["twin", "moved", "gone"], networks: ["twin", "moved", "gone"], holders: { twin: { generation: 4, host: "mini2", token: "other" }, moved: { generation: 2, host: "mini3", token: "x" } } });
	await s.sup.boot();
	const stopped = s.calls.filter((c) => c[0] === "stop").map((c) => c[1]).sort();
	assert.deepEqual(stopped, ["pi-resident-gone", "pi-resident-moved"], "a live twin of this worker's name on this host is never touched; another host's lease means another host's runtime");
	assert.deepEqual(s.calls.filter((c) => c[0] === "egress-close").map((c) => c[1]).sort(), ["gone", "moved"]);
	assert.deepEqual(s.calls.find((c) => c[0] === "record-close"), ["record-close", "gone", 3, "crashed"], "the open local segment of a resident this worker no longer serves is recorded crashed");
	assert.ok(s.calls.some((c) => c[0] === "audit" && c[1] === "stop" && c[2] === "gone" && c[3] === "crashed"));
	// A twin that keeps renewing stays untouched, tick after tick.
	s.h.t += RESIDENT_TICK_MS;
	await s.sup.tick();
	assert.ok(!s.calls.some((c) => c[0] === "stop" && c[1] === "pi-resident-twin"));
	assert.equal(s.calls.filter((c) => c[0] === "lease-read" && c[1] === "twin").length, 3, "looked at again every tick (the boot's read, its own tick's look, the next tick's)");
	// Its lease gone (this host's dead process lapsed), it is swept the same way.
	delete s.holders.twin;
	s.h.t += RESIDENT_TICK_MS;
	await s.sup.tick();
	assert.ok(s.calls.some((c) => c[0] === "stop" && c[1] === "pi-resident-twin"));
	assert.ok(s.calls.some((c) => c[0] === "egress-close" && c[1] === "twin"));
	const reads = s.calls.filter((c) => c[0] === "lease-read" && c[1] === "twin").length;
	s.h.t += RESIDENT_TICK_MS;
	await s.sup.tick();
	assert.equal(s.calls.filter((c) => c[0] === "lease-read" && c[1] === "twin").length, reads, "and forgotten once swept");
});

test("right after an acquire, a container of the resident's name still on its venue is a lapsed holder's: stopped, its network and grant removed and its segment recorded crashed, before the start (#1136)", async () => {
	const s = sweepHarness({ containers: ["triage"], holders: { triage: { generation: 1, host: "mini2", token: "dead" } } });
	s.records.triage = { segment: 6, startedAt: "2026-11-29T08:00:00.000Z", stoppedAt: null };
	await s.sup.boot();
	const names = s.calls.map((c) => c[0]).filter((n) => n !== "lease-read");
	assert.deepEqual(names.slice(0, 6), ["lease-acquire", "stop", "egress-close", "record-close", "audit", "audit"]);
	assert.deepEqual(s.calls.find((c) => c[0] === "record-close"), ["record-close", "triage", 6, "crashed"]);
	assert.ok(names.indexOf("run") > names.indexOf("record-close"), "the start comes after");
	// Its own lease now, the name the sweep left is forgotten without a second stop.
	s.holders.triage = { generation: 1, host: "mini2", token: "mine" };
	s.h.t += RESIDENT_TICK_MS;
	await s.sup.tick();
	assert.equal(s.calls.filter((c) => c[0] === "stop").length, 1);
});

test("a boot listing that fails is asked again every tick, said at most once a minute, and no resident starts on that venue until one succeeds (#1136)", async () => {
	const s = sweepHarness({ listFails: true });
	await s.sup.boot();
	assert.ok(!s.calls.some((c) => c[0] === "run"));
	assert.ok(!s.calls.some((c) => c[0] === "lease-acquire"), "no lease is taken for a start that cannot happen");
	assert.equal(s.sup.snapshot()[0]?.state ?? "starting", "starting");
	for (let i = 0; i < 3; i++) {
		s.h.t += RESIDENT_TICK_MS;
		await s.sup.tick();
	}
	assert.equal(s.logs.filter(([e]) => e === "resident_boot_sweep_failed").length, 1, "said once inside the minute");
	s.h.t += RESIDENT_SWEEP_SAY_MS;
	await s.sup.tick();
	assert.equal(s.logs.filter(([e]) => e === "resident_boot_sweep_failed").length, 2);
	assert.ok(!s.calls.some((c) => c[0] === "run"));
	s.listFails = false;
	s.h.t += RESIDENT_TICK_MS;
	await s.sup.tick();
	assert.equal(s.calls.filter((c) => c[0] === "run").length, 1, "the first listing that succeeds lets it start");
	assert.equal(s.sup.snapshot()[0].restarts, 0, "no restart was counted while it waited");
});

test("the residents block reaches the supervisor from the triggers file and its edits, kept by mtime and size, the last good one kept on a bad edit (#1136)", () => {
	const dir = tempDir("resident-entries-");
	const path = join(dir, "triggers.json");
	const logged = [];
	const read = makeResidentEntriesReader({ triggersPath: path, log: (e, f) => logged.push([e, f]) });
	assert.deepEqual(read(), {}, "no file holds none");
	const doc = (worker) => JSON.stringify({ version: 14, triggers: [], residents: { triage: { purpose: "t", image: IMAGE, command: "/triage", folder: "/srv/triage", worker, venue: "local" } } });
	fs.writeFileSync(path, doc("mini2"));
	assert.equal(read().triage.worker, "mini2");
	fs.writeFileSync(path, doc("mini3-renamed"));
	fs.utimesSync(path, new Date(T0), new Date(T0));
	assert.equal(read().triage.worker, "mini3-renamed", "an edit reaches the next read");
	fs.writeFileSync(path, "{ not json");
	assert.equal(read().triage.worker, "mini3-renamed", "a bad edit keeps the last good block");
	assert.deepEqual(logged, [["residents_last_good", { why: "invalid", kept: true }]]);
	const fresh = makeResidentEntriesReader({ triggersPath: path, log: () => {} });
	assert.equal(fresh(), null, "a process that never read a good file knows no block, and starts nothing");
});

test("a heartbeat with a fractional mtime gives a whole age the status row takes; a new segment's first status counts its age from its own start (#1136)", async () => {
	const dir = tempDir("resident-beat-frac-");
	const beat = join(dir, "beat");
	fs.writeFileSync(beat, "");
	// What a plain write or touch leaves on APFS, ext4 or xfs: a mtime with a fraction of a millisecond.
	const mtime = T0 + 10_000.592;
	fs.utimesSync(beat, mtime / 1000, mtime / 1000);
	const st = heartbeatState({ beatPath: beat, heartbeat: { missedAfterSeconds: 30 }, startedAt: T0, t: T0 + 20_000, fs });
	assert.ok(Number.isSafeInteger(st.ageMs), String(st.ageMs));
	assert.equal(st.missed, false);
	assert.doesNotThrow(() => residentStatusRow({ state: "running", host: "mini2", at: new Date(T0 + 20_000).toISOString(), segment: { number: 1, startedAt: new Date(T0).toISOString() }, heartbeatAgeMs: st.ageMs }));
	// Through the supervisor: the status written on a tick that reads such a beat.
	const h = harness();
	await h.sup.boot();
	const dirOf = join(h.residentsDir, "triage", "heartbeat");
	fs.writeFileSync(join(dirOf, "beat"), "");
	fs.utimesSync(join(dirOf, "beat"), (T0 + 1_000.5) / 1000, (T0 + 1_000.5) / 1000);
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(Number.isSafeInteger(h.statusWrites.at(-1).heartbeatAgeMs));
	// A restart: the new container's first status carries no age from the one before it.
	h.t += 60_000;
	h.handles.at(-1).finish(1);
	await flush();
	await h.sup.tick();
	h.t += RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.equal(h.statusWrites.at(-1).state, "running");
	assert.equal(h.statusWrites.at(-1).heartbeatAgeMs, 0, "a container 0 s old has a beat age of 0");
});

test("a step that throws is logged with the error's class, never its message (#1136)", async () => {
	const logged = [];
	const h = harness();
	const sup = makeResidentSupervisor({
		entries: () => block(),
		workerName: "mini2",
		venues: {},
		leaseFor: () => ({ acquire: async () => ({ held: true, value: "1:mini2:u", generation: 1 }), renew: async () => ({ ok: true }), heldFor: () => true, generation: () => 1 }),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => { throw new TypeError("heartbeatAgeMs and restarts are counts"); } },
		egress: { armed: true },
		records: { current: () => null, read: () => null },
		audit: { append() {} },
		isPaused: async () => false,
		residentsDir: h.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
		log: (event, fields) => logged.push([event, fields]),
	});
	await sup.boot();
	const failed = logged.find(([event]) => event === "resident_step_failed");
	assert.deepEqual(failed, ["resident_step_failed", { name: "triage", code: "error", error: "TypeError" }]);
});

test("the self-fence's arithmetic: a fence starts at most 15 s plus one tick after the last renew, and its 5 s grace still ends inside the 30 s lease (#1136)", () => {
	assert.ok(RESIDENT_SELF_FENCE_MS + RESIDENT_TICK_MS + RESIDENT_FENCE_GRACE_S * 1000 < RESIDENT_LEASE_TTL_MS, `${RESIDENT_SELF_FENCE_MS} + ${RESIDENT_TICK_MS} + ${RESIDENT_FENCE_GRACE_S * 1000} < ${RESIDENT_LEASE_TTL_MS}`);
	assert.deepEqual([RESIDENT_SELF_FENCE_MS, RESIDENT_TICK_MS, RESIDENT_FENCE_GRACE_S, RESIDENT_LEASE_TTL_MS], [15_000, 5_000, 5, 30_000]);
});

test("no start row is written for a start a later step refused: a network that could not be made writes none (#1136)", async () => {
	// The network and grant fail: the start is refused, and the audit file holds no `start` row for it.
	const g = harness();
	const sup = makeResidentSupervisor({
		entries: () => block(),
		workerName: "mini2",
		venues: { local: { options: async () => ({}), run: () => assert.fail("not run"), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: () => ({ acquire: async () => ({ held: true, value: "1:mini2:u", generation: 1 }), renew: async () => ({ ok: true }), heldFor: () => true, generation: () => 1 }),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: false, why: "network" }), close: async () => {} },
		records: { open: () => assert.fail("no record before the network"), current: () => null, read: () => null },
		audit: { append: (row) => g.calls.push(["audit", row.event]) },
		isPaused: async () => false,
		residentsDir: g.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	await sup.boot();
	assert.deepEqual(g.calls.filter((c) => c[0] === "audit"), [], "no start row");
	assert.equal(sup.snapshot()[0].reason, "egress-not-ready");
});

test("the lease is asked once more right before the container: a fence that lapsed since the step began starts nothing, and what was made is closed (#1136)", async () => {
	const h = harness();
	// The lease lapses while the record is being opened, after every earlier check passed.
	const opened = [];
	const sup = makeResidentSupervisor({
		entries: () => block(),
		workerName: "mini2",
		venues: { local: { options: async () => ({}), run: () => (h.calls.push(["run"]), fakeHandle()), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: () => ({ acquire: async () => ({ held: true, value: "1:mini2:u", generation: 1 }), renew: async () => ({ ok: true }), release: async () => ({ ok: true }), heldFor: () => h.heldFor, generation: () => 1 }),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => (h.calls.push(["egress-open"]), { ok: true }), close: async () => h.calls.push(["egress-close"]) },
		records: {
			open: () => {
				h.calls.push(["record-open"]);
				h.heldFor = false;
				opened.push(7);
				return { segment: 7 };
			},
			discard: (name, segment) => h.calls.push(["record-discard", segment]),
			current: () => null,
			read: () => null,
		},
		audit: { append: (row) => h.calls.push(["audit", row.event]) },
		isPaused: async () => false,
		residentsDir: h.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	await sup.boot();
	assert.deepEqual(h.names(), ["egress-open", "record-open", "egress-close", "record-discard"], "no start row and no container behind a lapsed fence");
});

test("one tick at a time: a tick while one runs is skipped; a stop waits for the tick in flight, and nothing starts or restarts once it began (#1136)", async () => {
	let release;
	const gate = new Promise((r) => {
		release = r;
	});
	let entered;
	const inside = new Promise((r) => {
		entered = r;
	});
	// The first start waits inside its pre-start refusals, so the boot's tick is in flight.
	let first = true;
	let killReads = 0;
	const g = harness();
	const slowSup = makeResidentSupervisor({
		entries: () => block(),
		workerName: "mini2",
		venues: { local: { options: async () => ({}), run: () => (g.calls.push(["run"]), fakeHandle()), stop: async () => (g.calls.push(["stop"]), {}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: () => ({ acquire: async () => (g.calls.push(["lease-acquire"]), { held: true, value: "1:mini2:u", generation: 1 }), renew: async () => (g.calls.push(["lease-renew"]), { ok: true }), release: async () => (g.calls.push(["lease-release"]), { ok: true }), heldFor: () => true, generation: () => 1 }),
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async (l, n, f) => (g.calls.push(["status", f.state, f.reason]), { ok: true }), pushSegment: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => (g.calls.push(["egress-open"]), { ok: true }), close: async () => g.calls.push(["egress-close"]) },
		records: { open: () => ({ segment: 1 }), close() {}, discard: () => g.calls.push(["record-discard"]), current: () => null, read: () => null },
		audit: { append: (row) => g.calls.push(["audit", row.event]) },
		isPaused: async () => (killReads++, false),
		preStart: async () => {
			if (first) {
				first = false;
				entered();
				await gate;
			}
			return null;
		},
		residentsDir: g.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	const booting = slowSup.boot();
	await inside;
	await slowSup.tick();
	assert.equal(killReads, 1, "the second tick was skipped while the first ran: it read nothing");
	assert.ok(!g.calls.some((c) => c[0] === "lease-renew"), "and renewed nothing beside it");
	const stopping = slowSup.stop();
	await flush();
	release();
	await booting;
	await stopping;
	assert.ok(!g.calls.some((c) => c[0] === "run"), "the start in flight when the stop began never ran its container");
	assert.ok(!g.calls.some((c) => c[0] === "audit" && c[1] === "start"));
	assert.deepEqual(g.calls.filter((c) => ["egress-open", "egress-close", "record-discard"].includes(c[0])).map((c) => c[0]), ["egress-open", "egress-close", "record-discard"], "what it made is closed");
	assert.deepEqual(g.calls.at(-1), ["lease-release"]);
	await slowSup.tick();
	assert.ok(!g.calls.some((c) => c[0] === "run"), "a tick after the stop does nothing");
});

test("an exit a tick in flight sees once the worker began to stop is recorded worker-stop: no restart and no stored pause (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	// The resident's own code exits 2, which would be stored as a pause, while the worker's stop is beginning.
	h.handles.at(-1).finish(2, null);
	await flush();
	let release;
	const gate = new Promise((r) => {
		release = r;
	});
	h.renewGate = gate;
	h.t += RESIDENT_TICK_MS;
	const ticking = h.sup.tick();
	await flush();
	const stopping = h.sup.stop();
	release();
	await ticking;
	await stopping;
	assert.deepEqual(h.calls.filter((c) => c[0] === "record-close").map((c) => c[2]), ["worker-stop"]);
	assert.ok(!h.calls.some((c) => c[0] === "set-paused"), "not stored as a pause");
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1, "no restart");
});

test("an exit seen once the worker is stopping is recorded worker-stop, with no restart and no stored pause (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	h.handles.at(-1).finish(2, null);
	await flush();
	await h.sup.stop();
	assert.deepEqual(h.calls.filter((c) => c[0] === "record-close").map((c) => c[2]), ["worker-stop"]);
	assert.ok(!h.calls.some((c) => c[0] === "set-paused"), "an exit 2 during the stop is not stored as a pause");
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1);
});

test("starts run one at a time, and a resident counts from the moment it passes the host budget: of two on the first tick, only what fits beside one default job starts (#1136)", async () => {
	const entries = block({}, { labeler: { purpose: "label", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini2", venue: "local" } });
	const h = harness({ entries });
	// A host with room for one resident (1 GiB) beside one default job (1 GiB): 2.5 GiB in all.
	let sup = null;
	const fitsAsked = [];
	const budget = {
		residentFits: (extra) => {
			const held = sup.reservations();
			const left = 2560 - held.memMiB - (extra?.memMiB ?? 0);
			fitsAsked.push([held.count, extra?.memMiB ?? null]);
			return left >= 1024 ? { fits: true } : { fits: false, why: "memory" };
		},
		refresh: () => {},
	};
	const lease = () => ({ acquire: async () => ({ held: true, value: "1:mini2:u", generation: 1 }), renew: async () => ({ ok: true }), release: async () => ({ ok: true }), heldFor: () => true, generation: () => 1 });
	const runs = [];
	sup = makeResidentSupervisor({
		entries: () => entries,
		workerName: "mini2",
		venues: { local: { options: async () => (await flush(), {}), run: ({ entry }) => (runs.push(entry.name), fakeHandle()), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: lease,
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }), pushSegment: async () => ({ ok: true }) },
		hostBudget: () => budget,
		egress: { armed: true, ready: async () => (await flush(), { ok: true }), open: async () => (await flush(), { ok: true }), close: async () => {} },
		records: { open: () => ({ segment: 1 }), close() {}, discard() {}, current: () => null, read: () => null },
		audit: { append() {} },
		isPaused: async () => false,
		residentsDir: h.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	assert.deepEqual(sup.reservations(), { memMiB: 0, cpuCenti: 0, count: 0 }, "nothing is reserved from boot alone");
	await sup.boot();
	assert.equal(runs.length, 1, JSON.stringify(runs));
	assert.deepEqual(fitsAsked, [[0, 1024], [1, 1024]], "the second start was judged with the first already counted");
	const states = Object.fromEntries(sup.snapshot().map((x) => [x.name, `${x.state}${x.reason ? ` ${x.reason}` : ""}`]));
	assert.deepEqual(Object.values(states).sort(), ["refused host-budget", "running"]);
	assert.deepEqual(sup.reservations(), { memMiB: 1024, cpuCenti: 50, count: 1 }, "the refused one reserves nothing");
	// Two that both fit start one after the other: the second's first step waits for the first's container.
	const order = [];
	const roomy = makeResidentSupervisor({
		entries: () => entries,
		workerName: "mini2",
		venues: { local: { options: async () => (await flush(), {}), run: ({ entry }) => (order.push(`run ${entry.name}`), fakeHandle()), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
		leaseFor: lease,
		state: { readPauses: async () => ({ pauses: {}, unreadable: null }), writeStatus: async () => ({ ok: true }), pushSegment: async () => ({ ok: true }) },
		egress: { armed: true, ready: async () => (await flush(), { ok: true }), open: async (v, entry) => (order.push(`open ${entry.name}`), await flush(), { ok: true }), close: async () => {} },
		records: { open: () => ({ segment: 1 }), close() {}, discard() {}, current: () => null, read: () => null },
		audit: { append() {} },
		isPaused: async () => false,
		preStart: async (entry) => (order.push(`pre-start ${entry.name}`), null),
		residentsDir: h.residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
	});
	await roomy.boot();
	assert.deepEqual(order, ["pre-start triage", "open triage", "run triage", "pre-start labeler", "open labeler", "run labeler"]);
});

test("a lease another process on this host holds keeps the resident's room reserved here; one another host holds does not (#1136)", async () => {
	for (const [holder, reserved] of [["mini2", { memMiB: 1024, cpuCenti: 50, count: 1 }], ["mini3", { memMiB: 0, cpuCenti: 0, count: 0 }]]) {
		const h = harness();
		const sup = makeResidentSupervisor({
			entries: () => block(),
			workerName: "mini2",
			venues: { local: { options: async () => ({}), run: () => assert.fail("not run"), stop: async () => ({}), listContainers: async () => [], listNetworks: async () => [] } },
			leaseFor: () => ({ acquire: async () => ({ held: false, holder: { generation: 3, host: holder, token: "t" } }), heldFor: () => false }),
			state: { readPauses: async () => ({ pauses: {}, unreadable: null }) },
			egress: { armed: true },
			records: {},
			audit: { append() {} },
			isPaused: async () => false,
			residentsDir: h.residentsDir,
			maxTurns: 30,
			timers: { setInterval: () => null, clearInterval: () => {} },
		});
		await sup.boot();
		assert.equal(sup.snapshot()[0].state, "elsewhere");
		assert.deepEqual(sup.reservations(), reserved, holder);
	}
});

test("an entry its venue cannot build a container for is refused (run-args-refused) before anything is made, never counted as a restart (#1136)", async () => {
	const h = harness();
	h.checkThrows = true;
	await h.sup.boot();
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "run-args-refused"]);
	assert.ok(!h.names().includes("egress-open") && !h.names().includes("record-open") && !h.names().includes("run"));
	assert.equal(h.sup.snapshot()[0].restarts, 0);
	// The runner's own check builds the argv run would build: a Podman resident without a user is refused there.
	const runner = makeResidentRunner({ venue: "podman", bin: "podman", step: async () => ({ code: 0, stdout: "" }), logsDir: tempDir("resident-logs-"), residentsDir: tempDir("resident-dirs-"), options: async () => ({}) });
	const entry = block({ venue: "podman" }).triage;
	assert.throws(() => runner.check({ entry, segmentEndMs: nextUtcMidnight(T0), maxTurns: 30, options: { user: null } }), /needs a user/);
	assert.doesNotThrow(() => runner.check({ entry, segmentEndMs: nextUtcMidnight(T0), maxTurns: 30, options: { user: "1000:1000" } }));
});

test("the kill switch fails closed: an answer that is not a boolean per queue, or none inside its 2 s bound, is a throw (#1136)", { timeout: 5_000 }, async () => {
	const queue = (answer) => ({ isPaused: async () => answer });
	assert.equal(await residentKillSwitch([queue(false), queue(false)])(), false);
	assert.equal(await residentKillSwitch([queue(false), queue(true)])(), true, "a pause of this host's own queue covers its residents");
	await assert.rejects(residentKillSwitch([queue(false), queue("0")])(), /not a pause flag/, "a string is no flag");
	await assert.rejects(residentKillSwitch([queue(undefined)])(), /not a pause flag/);
	await assert.rejects(residentKillSwitch([{ isPaused: () => new Promise(() => {}) }], { boundMs: 20 })(), /no answer/, "a queue that never answers reads as unreadable");
	assert.equal(RESIDENT_KILL_SWITCH_BOUND_MS, 2_000);
});

// ── live Valkey: two workers carrying one name, one winner ─────────────────────────────────────────────────────────

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-supervisor tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the lease and state scripts need real Valkey";

test("live Valkey: two supervisors for one resident's worker name, exactly one runs it, and the other shows elsewhere (#1136)", { skip }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const { makeResidentLease, residentGenKey, residentLeaseKey } = await import("../src/resident-lease.mjs");
	const { readResidentPauses, pushResidentSegment, residentSegmentsKey, residentStatusKey, setResidentPaused, writeResidentStatus } = await import("../src/resident-state.mjs");
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const redis = makeRedisClient(liveUrl.toString());
	redis.on("error", () => {});
	const name = `t${randomBytes(6).toString("hex")}`;
	try {
		const entries = validateResidents({ [name]: { purpose: "p", image: IMAGE, command: "/x", folder: "/srv/x", worker: "mini2", venue: "local" } }, "t.json");
		const make = (host) => {
			const runs = [];
			const sup = makeResidentSupervisor({
				entries: () => entries,
				workerName: "mini2",
				host,
				venues: { local: { options: async () => ({}), run: () => (runs.push(host), fakeHandle()), stop: async () => ({ stopped: true }), listContainers: async () => [], listNetworks: async () => [] } },
				leaseFor: (n) => makeResidentLease({ redis, name: n, host }),
				state: { readPauses: () => readResidentPauses(redis), setPaused: (n, f) => setResidentPaused(redis, n, f), writeStatus: writeResidentStatus, pushSegment: pushResidentSegment },
				egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async () => {}, reattach: async () => ({ ok: true, reattached: false }) },
				records: { open: () => ({ segment: 1 }), close() {}, current: () => null, read: () => null },
				audit: { append() {} },
				isPaused: async () => false,
				residentsDir: tempDir("resident-live-"),
				maxTurns: 30,
				timers: { setInterval: () => null, clearInterval: () => {} },
			});
			return { sup, runs };
		};
		const a = make("mini2");
		const b = make("mini2-twin");
		await Promise.all([a.sup.boot(), b.sup.boot()]);
		const ran = [...a.runs, ...b.runs];
		assert.equal(ran.length, 1, JSON.stringify(ran));
		const states = [a.sup.snapshot()[0].state, b.sup.snapshot()[0].state].sort();
		assert.deepEqual(states, ["elsewhere", "running"]);
		const status = JSON.parse(await redis.get(residentStatusKey(name)));
		assert.equal(status.state, "running");
		assert.equal(status.host, ran[0], "the status is the holder's, behind its fence");
		await a.sup.stop();
		await b.sup.stop();
		assert.equal(await redis.get(residentLeaseKey(name)), null, "the lease is given up at the worker's stop");
		await redis.del(residentLeaseKey(name), residentGenKey(name), residentStatusKey(name), residentSegmentsKey(name));
		await redis.hdel("resident:paused", name);
	} finally {
		await redis.quit();
	}
});

test("every reason a resident is refused for, by the supervisor or the wiring, is one of the closed refusal reasons (#1136)", async () => {
	const { RESIDENT_REFUSAL_REASONS } = await import("../src/residents.mjs");
	const [sup, egress, start] = ["../src/resident-supervisor.mjs", "../src/resident-egress.mjs", "../src/start.mjs"].map((rel) => fs.readFileSync(new URL(rel, import.meta.url), "utf8"));
	// The wiring's resident block only: the rest of start.mjs names a job's reasons.
	const wiring = start.slice(start.indexOf("const residentEntriesNow"), start.indexOf("const worker = createWorkerFn"));
	assert.ok(wiring.length > 1000, "the resident wiring was found");
	const sources = [sup, egress, wiring];
	const words = new Set();
	for (const text of sources) {
		for (const m of text.matchAll(/refuse\(slot, "([a-z-]+)"/g)) words.add(m[1]);
		for (const m of text.matchAll(/set\(slot, "refused", "([a-z-]+)"\)/g)) words.add(m[1]);
		for (const m of text.matchAll(/\{ refused: "([a-z-]+)" \}/g)) words.add(m[1]);
		for (const m of text.matchAll(/return \{ reason: "([a-z-]+)"/g)) words.add(m[1]);
		for (const m of text.matchAll(/reason: "(egress-[a-z-]+)"/g)) words.add(m[1]);
	}
	for (const m of wiring.matchAll(/"(image-missing|image-capability|runtime-unavailable)"/g)) words.add(m[1]);
	assert.ok(words.size >= 10, [...words].join(" "));
	for (const word of words) assert.ok(RESIDENT_REFUSAL_REASONS.includes(word), word);
});
