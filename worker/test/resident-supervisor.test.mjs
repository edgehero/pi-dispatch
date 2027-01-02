import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { QUESTIONS_LOOK_MS, RESIDENT_BACKOFF_MAX_MS, RESIDENT_BACKOFF_MIN_MS, RESIDENT_REFUSAL_BACKOFF_MAX_MS, RESIDENT_EGRESS_CHECK_MS, RESIDENT_FENCE_GRACE_S, RESIDENT_HEALTHY_RESET_MS, RESIDENT_KILL_SWITCH_BOUND_MS, RESIDENT_QUESTIONS_RESYNC_MS, RESIDENT_SWEEP_SAY_MS, RESIDENT_TICK_MS, heartbeatState, makeResidentEntriesReader, makeResidentSupervisor, nextUtcMidnight, residentKillSwitch } from "../src/resident-supervisor.mjs";
import { RESIDENT_LEASE_RENEW_MS, RESIDENT_LEASE_TTL_MS, RESIDENT_SELF_FENCE_MS } from "../src/resident-lease.mjs";
import { residentStatusRow } from "../src/resident-state.mjs";
import { makeResidentRunner } from "../src/resident-container.mjs";
import { validateResidents } from "../src/residents.mjs";
import { EventEmitter } from "node:events";
import { CREDENTIAL_STOP_BEFORE_MS } from "../src/credential-refresh.mjs";
import { FIELD_SEP, declaredCapabilities, makeImagePreflight, missingCapabilities } from "../src/image-preflight.mjs";
import { RESIDENT_REVOKE_BOUND_MS, makeResidentCredentials } from "../src/resident-credentials.mjs";
import { creditVerdict } from "../src/plan-credit.mjs";

// The resident supervisor (issue #1136, DES-RESIDENT-SUPERVISOR) driven through fakes with an ordered call log: the start
// order, the one stop order, the self-fence that writes nothing, restarts with backoff, the crash loop, exit 2, the kill
// switch that fails closed, the planned end at midnight, a changed or removed entry, the boot sweep that spares every
// job and sandbox container, and the host budget's reservations.

const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const block = (over = {}, extra = {}) => validateResidents({ triage: { purpose: "triage the inbox", image: IMAGE, command: "/triage --watch", folder: "/srv/triage", worker: "mini2", venue: "local", ...over }, ...extra }, "triggers.json");
/** A model-side entry (issue #1136): a decision model and a chat model under a $4 day hold. */
const modelBlock = (over = {}) => block({ models: ["openrouter/nace-ai/drex-max-v2", "anthropic/claude-sonnet-5-5"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" }, ...over });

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
function harness({ entries = block(), residentsDir = tempDir("resident-sup-"), budgetFits = true, money = false, credentials = null, pages = false, questions = false, messages = false, notes = false, chat = false, subscriptions = null, projectChoice = undefined } = {}) {
	const calls = [];
	const h = { calls, residentsDir, t: T0, entries, kill: false, killThrows: false, pauses: {}, pausesUnreadable: false, leaseHeld: true, heldFor: true, renewLost: false, auditFails: false, handles: [], preStart: null, statusWrites: [], auditRows: [], logs: [], reattachAnswer: null, holder: null, notes: [], noteFails: false, segments: 0, reserved: null, openRecords: {}, runArgs: [], recordFields: [], closeFields: [], pushed: [], seq: 0, keyStart: 0, remaining: 1_500_000, openAnswer: null, prepareAnswer: null, walkAnswer: null, settleAnswer: null, pageWrites: [], pageRefusals: [], restarts: {}, restartsUnreadable: false, takeFenced: false };
	const lease = {
		async acquire() {
			calls.push(["lease-acquire"]);
			return h.leaseHeld ? { held: true, value: "1:mini2:u", generation: 1 } : { held: false, holder: h.holder ?? { generation: 1, host: "mini3", token: "x" } };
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
			h.pushed.push(fields);
			return { ok: true };
		},
		async noteElsewhere(name, fields) {
			if (h.noteFails) throw Object.assign(new Error("no answer"), { code: "ETIMEDOUT" });
			h.notes.push({ name, ...fields });
			return { ok: true, written: true };
		},
		// Issue #1191: a person's restart, as resident-state.mjs answers: asks by name, taken only while it is the one read.
		async readRestarts(names) {
			if (h.restartsUnreadable) return { restarts: null, unreadable: "ETIMEDOUT" };
			return { restarts: Object.fromEntries(names.filter((n) => h.restarts[n]).map((n) => [n, h.restarts[n]])), unreadable: null };
		},
		// Issue #1906: a new limit for today, the same way.
		async readNewLimit(name) {
			calls.push(["limit-read", name]);
			return { row: h.newLimits?.[name] ?? null, raw: h.newLimits?.[name]?.raw ?? null };
		},
		async takeNewLimit(l, name, raw) {
			if (h.takeFenced) return { ok: false, fenced: true };
			if (h.newLimits?.[name]?.raw !== raw) return { ok: true, taken: false };
			delete h.newLimits[name];
			return { ok: true, taken: true };
		},
		async takeRestart(l, name, raw) {
			calls.push(["restart-take", name, l === lease]);
			if (h.takeFenced) return { ok: false, fenced: true };
			if (h.restarts[name]?.raw !== raw) return { ok: true, taken: false };
			delete h.restarts[name];
			return { ok: true, taken: true };
		},
	};
	// Issue #1164: the living page's three writes, each logged with the lease it was handed, where the test asks for pages.
	if (pages) {
		Object.assign(state, {
			async writePage(l, name, fields) {
				calls.push(["page-write", name, fields.head?.summary ?? null, l === lease]);
				h.pageWrites.push(fields);
				return { ok: true, written: true };
			},
			async refusePage(l, name, fields) {
				calls.push(["page-refuse", name, fields.reason, l === lease]);
				h.pageRefusals.push(fields);
				return { ok: true };
			},
			async clearPage(l, name) {
				calls.push(["page-clear", name, l === lease]);
				return { ok: true };
			},
		});
	}
	const venue = {
		venue: "local",
		bin: "docker",
		async options(entry) {
			calls.push(["options"]);
			if (h.options) return h.options(entry);
			return { user: null, relabel: false, cgroupParent: "piresident.slice" };
		},
		check() {
			if (h.checkThrows) throw new Error("resident run: a podman resident runs keep-id, which needs a user");
		},
		run({ entry, segment, segmentEndMs, sessionModel = null, maxCostMicros = 0, keys = {}, keyless = false, modelsFile = null, forgeToken = null, subscription = null }) {
			calls.push(["run", entry.name, segment, segmentEndMs]);
			h.runArgs.push({ sessionModel, maxCostMicros, keys, modelsFile, ...(keyless ? { keyless } : {}), ...(forgeToken !== null ? { forgeToken } : {}), ...(subscription !== null ? { subscription } : {}) });
			const handle = fakeHandle();
			// Issue #1191: the fleet chat's container has its channel, as runResidentContainer gives it.
			if (entry.console === true) handle.chat = { send: () => true, listen() {}, close() {} };
			h.handles.push(handle);
			return handle;
		},
		async stop(container, { graceSeconds } = {}) {
			calls.push(["stop", container, graceSeconds ?? null]);
			// The runner's own SIGTERM path: its signed line and 143.
			h.handles.at(-1)?.finish(143, { event: "exit", code: 143, reason: "terminated" });
			return { stopped: true };
		},
		listContainers: async () => {
			if (h.listGate) await h.listGate;
			if (h.listFails) throw Object.assign(new Error("docker ps did not answer"), { code: "runtime-unavailable" });
			return h.listed ?? [];
		},
		listNetworks: async () => [],
	};
	const egress = {
		armed: true,
		ready: async () => (calls.push(["egress-ready"]), { ok: true }),
		open: async (v, entry) => (calls.push(["egress-open", entry.name]), { ok: h.egressOpenFails !== true }),
		close: async (v, name) => calls.push(["egress-close", name]),
		reattach: async () => (calls.push(["egress-reattach"]), h.reattachAnswer ?? { reattached: false, ok: true }),
	};
	const records = {
		open: (fields) => {
			h.segments += 1;
			calls.push(["record-open", h.segments]);
			h.recordFields.push(fields);
			h.openRecords[h.segments] = { segment: h.segments, startedAt: fields.startedAt, stoppedAt: null };
			return { segment: h.segments };
		},
		close: (name, segment, { reason, exitAuth, hold }) => {
			calls.push(["record-close", segment, reason, exitAuth]);
			h.closeFields.push({ segment, reason, hold });
			h.openRecords[segment] = { ...h.openRecords[segment], stoppedAt: "x" };
		},
		current: () => (h.segments === 0 ? null : h.segments),
		read: (name, segment) => (h.openRecords[segment] ? { hold: null, ...h.openRecords[segment] } : null),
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
			h.auditRows.push(row);
			calls.push(["audit", row.event, row.reason ?? row.kind ?? null]);
		},
	};
	const budget = {
		residentFits: (extra) => (calls.push(["budget-fits", extra?.memMiB ?? null]), budgetFits ? { fits: true } : { fits: false, why: "memory" }),
		refresh: () => calls.push(["budget-refresh"]),
	};
	// The spend seams (issue #1136): a reservation of `h.remaining` per segment, its keys rotated at every start.
	const moneySeams = {
		spend: {
			async open(entry, t, opts = {}) {
				calls.push(["spend-open", new Date(t).toISOString().slice(0, 10), ...(opts.notional ? ["notional"] : [])]);
				if (h.openAnswer) return h.openAnswer(entry, t);
				h.seq += 1;
				return { hold: { day: new Date(t).toISOString().slice(0, 10), seq: h.seq, reservedMicros: h.remaining, dollarHold: { amountMicros: h.remaining, keys: [], ledgers: [] }, jobCost: [], models: [] }, cap: h.remaining, todayMicros: h.remaining };
			},
			async settle(name, hold, result) {
				calls.push(["spend-settle", hold.seq, result === null ? null : result?.verified === true]);
				return h.settleAnswer ?? { settledMicros: 400_000, basis: "per-call", state: "settled", day: hold.day, todayMicros: 400_000 };
			},
			async release(name, hold) {
				calls.push(["spend-release", hold.seq]);
			},
			async renew(entry, t, { amountMicros, settledMicros, keyless }) {
				calls.push(["spend-renew", amountMicros, settledMicros, keyless]);
				return h.renewAnswer ?? { renewed: true };
			},
			async walk() {
				calls.push(["spend-walk"]);
				return h.walkAnswer ?? { settled: [] };
			},
		},
		models: {
			async prepare(entry, { keys }) {
				calls.push(["models-prepare", keys]);
				if (h.prepareAnswer) return h.prepareAnswer;
				if (keys) h.keyStart += 1;
				return { keys: keys ? { OPENROUTER_API_KEY: `sk-test-start-${h.keyStart}` } : {}, names: keys ? ["OPENROUTER_API_KEY"] : [], sessionModel: keys ? { provider: "anthropic", model: "claude-sonnet-5-5" } : null, modelsFile: null };
			},
		},
	};
	const sup = makeResidentSupervisor({ ...(projectChoice && { projectChoice }),
		now: () => h.t,
		...(money ? moneySeams : {}),
		// Issue #1218: a subscription runtime's seam, as the test hands it.
		...(subscriptions ? { subscriptions: subscriptions(h) } : {}),
		// Issue #1191: the fleet chat's relay, logging what the supervisor asks of it.
		...(chat ? { chat: { attach: ({ name, chat: c, segment }) => calls.push(["chat-attach", name, segment, typeof c?.send === "function"]), withdraw: async (name) => calls.push(["chat-withdraw", name]) } } : {}),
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
		// The writer side (issue #1136): a credentials seam built over this harness's log, whose own withdrawal then leads
		// every stop; without one, the fake withdrawal is logged.
		...(credentials ? { credentials: credentials(h) } : { withdraw: async () => (calls.push(["withdraw"]), h.onWithdraw?.()) }),
		// Issue #1162: the pages seam, logging each read with the secret values it was handed.
		...(pages ? { pages: { read: (entry, { secretValues }) => (calls.push(["pages-read", entry.name, secretValues]), h.pagesThrow ? (() => { throw new Error("disk"); })() : { kept: 0, ...(h.pageFile ? { page: h.pageFile } : {}), ...(h.notesFile ? { notesFile: h.notesFile } : {}) }) } } : {}),
		// Issue #1317: the notes seam, one judgment as slow as `h.notesSlow`.
		...(notes ? { notes: { sync: (args) => (calls.push(["notes-sync", args]), h.notesSlow ?? Promise.resolve({})) } } : {}),
		// Issue #1166: the questions seam, logging each call with the lease it was handed and the keys a sync carries.
		...(questions ? { questions: {
			async sync({ name, lease: l, worker, questions: asked, ...handed }) {
				calls.push(["q-sync", name, asked.map((q) => q.key), l === lease, worker]);
				h.syncHanded = handed;
				return h.syncAnswer ?? { opened: asked.length, asked: 0, withdrawn: 0, closed: 0, failed: 0 };
			},
			async deliver({ name, lease: l, held }) {
				calls.push(["q-deliver", name, l === lease, held()]);
				return { delivered: 0, removed: 0, failed: 0 };
			},
			async withdrawAll({ name, lease: l, gone = false }) {
				calls.push(["q-withdraw-all", name, l === lease, ...(gone ? ["gone"] : [])]);
				return { withdrawn: 0, failed: 0 };
			},
		} } : {}),
		// Issue #1266: the messages seam, logging each call with the lease it was handed and what it was handed with it.
		...(messages ? { messages: {
			async deliver({ name, block: b, lease: l, held, force }) {
				calls.push(["m-deliver", name, l === lease, held(), force === true, b?.[name]?.messages ?? null]);
				return h.messagesAnswer ?? { delivered: 0, refused: 0, removed: 0, failed: 0 };
			},
			async outbox({ name, block: b, lease: l, held, secretValues, force }) {
				calls.push(["m-outbox", name, l === lease, held(), secretValues, Boolean(b?.[name]), force === true]);
				return { sent: 0, refused: 0, failed: 0 };
			},
			async clearOutbox({ name, lease: l }) {
				calls.push(["m-clear-outbox", name, l === lease]);
				return { ok: true };
			},
			forget: (name) => calls.push(["m-forget", name]),
		} } : {}),
		residentsDir,
		maxTurns: 30,
		timers: { setInterval: () => null, clearInterval: () => {} },
		monotonic: () => h.m ?? h.t,
		log: (event, fields) => h.logs.push([event, fields]),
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

test("the 30-second egress check: a grant that does not hold is in the status (lost since when, why, and a detach that left the proxy), audited when it changes, and cleared when a later check writes the grant; the container keeps running (#1152)", async () => {
	const h = harness({ entries: block({ heartbeat: false }) });
	await h.sup.boot();
	assert.equal(h.statusWrites.at(-1).egress, null, "a resident whose grant holds has no egress fact");
	const lostAt = new Date(T0 + RESIDENT_EGRESS_CHECK_MS).toISOString();
	const check = async (answer) => {
		h.reattachAnswer = answer;
		h.t += RESIDENT_EGRESS_CHECK_MS;
		const from = h.calls.length;
		await h.sup.tick();
		assert.ok(h.names(from).includes("egress-reattach"), "the check ran");
		assert.ok(!h.names(from).includes("stop"), "its container keeps running");
		return h.statusWrites.at(-1);
	};
	const lostRows = () => h.auditRows.filter((row) => row.event === "egress-lost");
	// The gate refused the detach: the proxy stayed on the network without the resident's grant.
	let row = await check({ reattached: false, ok: false, why: "grant-unreadable", detach: "blocked" });
	assert.deepEqual([row.state, row.egress], ["running", { lost: { at: lostAt, why: "grant-unreadable", detach: "blocked" } }]);
	assert.deepEqual(lostRows(), [{ event: "egress-lost", name: "triage", by: "mini2", segment: 1, reason: "grant-unreadable", kind: "blocked", generation: 1 }]);
	assert.deepEqual(h.logs.filter(([event]) => event === "resident_egress_unchecked"), [["resident_egress_unchecked", { name: "triage", why: "grant-unreadable" }]]);
	// The same again: the first instant is kept, and nothing more is audited.
	row = await check({ reattached: false, ok: false, why: "grant-unreadable", detach: "blocked" });
	assert.deepEqual(row.egress, { lost: { at: lostAt, why: "grant-unreadable", detach: "blocked" } });
	assert.equal(lostRows().length, 1);
	// Taken off at last: the detach changed, which is audited, and the fact says the proxy left.
	row = await check({ reattached: false, ok: false, why: "grant-unreadable" });
	assert.deepEqual(row.egress, { lost: { at: lostAt, why: "grant-unreadable" } });
	assert.deepEqual(lostRows().at(-1), { event: "egress-lost", name: "triage", by: "mini2", segment: 1, reason: "grant-unreadable", generation: 1 });
	// A proxy that could not be read says nothing of the grant: the fact stays as it was.
	row = await check({ reattached: false, ok: false, why: "proxy-unread" });
	assert.deepEqual(row.egress, { lost: { at: lostAt, why: "grant-unreadable" } });
	assert.equal(lostRows().length, 2);
	// A later check that writes the grant clears it, audited as reattached.
	row = await check({ reattached: true, ok: true });
	assert.equal(row.egress, null);
	assert.deepEqual(h.auditRows.at(-1), { event: "egress-reattached", name: "triage", by: "mini2", segment: 1, generation: 1 });
	// Lost again, then the resident stops: a fact of its run, which no stopped resident carries.
	await check({ reattached: false, ok: false, why: "connect" });
	h.pauses.triage = { by: "cli@mini2", at: new Date(h.t).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).egress], ["paused", null]);
});

test("the 30-second egress check: one that could not read the proxy keeps since when in the status, from the first such check, until a check reads the proxy again, whatever it finds; a lost grant stays as it was meanwhile; logged, never audited; the container keeps running (#1158)", async () => {
	const h = harness({ entries: block({ heartbeat: false }) });
	await h.sup.boot();
	assert.equal(h.statusWrites.at(-1).egressUnread, null, "a resident whose proxy is read has no such fact");
	const at = (n) => new Date(T0 + n * RESIDENT_EGRESS_CHECK_MS).toISOString();
	const check = async (answer) => {
		h.reattachAnswer = answer;
		h.t += RESIDENT_EGRESS_CHECK_MS;
		const from = h.calls.length;
		await h.sup.tick();
		assert.ok(h.names(from).includes("egress-reattach"), "the check ran");
		assert.ok(!h.names(from).includes("stop"), "its container keeps running");
		return h.statusWrites.at(-1);
	};
	const unread = { reattached: false, ok: false, why: "proxy-unread" };
	const egressRows = () => h.auditRows.filter((row) => row.event.startsWith("egress-"));
	let row = await check(unread);
	assert.deepEqual([row.state, row.egressUnread, row.egress], ["running", { since: at(1) }, null]);
	// The same again: the first instant is kept, logged at each check and never audited.
	row = await check(unread);
	assert.deepEqual(row.egressUnread, { since: at(1) });
	assert.deepEqual(h.logs.filter(([event]) => event === "resident_egress_unchecked"), [["resident_egress_unchecked", { name: "triage", why: "proxy-unread" }], ["resident_egress_unchecked", { name: "triage", why: "proxy-unread" }]]);
	assert.deepEqual(egressRows(), []);
	// A check that reads the proxy and finds it holding clears it; the next unread one starts again from its own instant.
	row = await check({ reattached: false, ok: true });
	assert.equal(row.egressUnread, null);
	row = await check(unread);
	assert.deepEqual(row.egressUnread, { since: at(4) });
	// One that reads the proxy and finds the grant not holding read it too: the fact goes, and the grant is said lost.
	row = await check({ reattached: false, ok: false, why: "grant-unreadable" });
	assert.deepEqual([row.egressUnread, row.egress], [null, { lost: { at: at(5), why: "grant-unreadable" } }]);
	// Unread while lost: the loss stays as it was, and no check can say more meanwhile.
	row = await check(unread);
	assert.deepEqual([row.egressUnread, row.egress], [{ since: at(6) }, { lost: { at: at(5), why: "grant-unreadable" } }]);
	// The resident stops: a fact of its run, which no stopped resident carries.
	h.pauses.triage = { by: "cli@mini2", at: new Date(h.t).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).egressUnread], ["paused", null]);
});

test("the pages outlet: its folder is made at the start and kept, read once a minute while the container runs with the secrets it holds, and once more at the stop after the halt; a pass that throws stops nothing (#1162)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false, pages: {} }), money: true, pages: true });
	await h.sup.boot();
	assert.equal(fs.statSync(join(h.residentsDir, "triage", "pages")).isDirectory(), true, "made at the start");
	assert.equal(fs.statSync(join(h.residentsDir, "triage", "pages")).mode & 0o777, 0o700);
	const reads = (from = 0) => h.calls.slice(from).filter((c) => c[0] === "pages-read");
	assert.deepEqual(reads(), [], "not read at the start itself");
	h.t += 55_000;
	await h.sup.tick();
	assert.deepEqual(reads(), [], "not before a minute");
	h.t += 5_000;
	await h.sup.tick();
	assert.deepEqual(reads(), [["pages-read", "triage", ["sk-test-start-1"]]], "a minute in, with the key its container holds");
	h.pagesThrow = true;
	h.t += 60_000;
	await h.sup.tick();
	assert.equal(h.sup.snapshot()[0].state, "running", "a read that throws stops nothing");
	assert.ok(h.logs.some(([event]) => event === "resident_pages_failed"));
	h.pagesThrow = false;
	h.pauses.triage = { by: "cli@mini2", at: new Date(h.t).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	const order = h.names(from).filter((n) => ["stop", "pages-read", "egress-close", "record-close"].includes(n));
	assert.deepEqual(order, ["stop", "pages-read", "egress-close", "record-close"], "once more at the stop, after the halt and before what follows it");
	assert.equal(fs.existsSync(join(h.residentsDir, "triage", "pages")), true, "kept across the stop");
	// An entry without pages: no folder, no read.
	const none = harness({ entries: block({ heartbeat: false }), pages: true });
	await none.sup.boot();
	none.t += 120_000;
	await none.sup.tick();
	assert.equal(fs.existsSync(join(none.residentsDir, "triage", "pages")), false);
	assert.equal(none.calls.some((c) => c[0] === "pages-read"), false);
});

test("the living page's key outlives a page that stays the same: the same page, or the same refusal, is written again behind the fence once its last write is a day old, the refusal with the time it was first said and said in the log once (#1164)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: {} }), pages: true });
	await h.sup.boot();
	const DAY = 86_400_000;
	const page = { bytes: Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-11-29T12:00:00Z", tone: "ok", summary: "Quiet.", blocks: [] })) };
	const tickAt = async (ms) => { h.t += ms; await h.sup.tick(); };
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	h.pageFile = page;
	await tickAt(60_000);
	assert.equal(of("page-write").length, 1);
	let from = h.calls.length;
	await tickAt(DAY - 60_000);
	assert.deepEqual(of("page-write", from), [], "not before a day");
	await tickAt(60_000);
	assert.deepEqual(of("page-write", from), [["page-write", "triage", "Quiet.", true]], "a day after its last write, the same page again");
	assert.equal(h.pageWrites[1].sha, h.pageWrites[0].sha, "the same digest, so the stored page keeps the time it was first read");
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("page-write", from), [], "and then not for another day");
	// A refusal that stays: written again a day on, with the time it was first said, and logged once.
	h.pageFile = { bytes: Buffer.from("{ broken") };
	await tickAt(60_000);
	const refusedAt = new Date(h.t).toISOString();
	from = h.calls.length;
	await tickAt(DAY - 60_000);
	assert.deepEqual(of("page-refuse", from), []);
	await tickAt(60_000);
	assert.deepEqual(of("page-refuse", from), [["page-refuse", "triage", "page-invalid", true]]);
	assert.deepEqual(h.pageRefusals.map((r) => r.at), [refusedAt, refusedAt], "the time it was first said, kept");
	assert.equal(h.logs.filter(([event]) => event === "resident_page_refused").length, 1);
	// The good page back: written at once, clearing the refusal.
	h.pageFile = page;
	from = h.calls.length;
	await tickAt(60_000);
	assert.equal(of("page-write", from).length, 1);
});

test("the living page: each read judges page.json and publishes it behind the fence, cleaned of the container's secrets; an unchanged page writes nothing, a refused one says why, an entry without pages or gone deletes it (#1164)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false, pages: {} }), money: true, pages: true });
	await h.sup.boot();
	const page = (summary) => ({ bytes: Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-11-29T12:00:00Z", tone: "ok", summary, blocks: [] })) });
	const tickAt = async (ms) => { h.t += ms; await h.sup.tick(); };
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	assert.deepEqual(of("page-clear"), [], "an entry with pages has its page kept");
	h.pageFile = page("Holds sk-test-start-1 here");
	await tickAt(60_000);
	assert.deepEqual(of("page-write"), [["page-write", "triage", "Holds [redacted] here", true]], "behind this resident's lease, the key cleaned out");
	assert.match(h.pageWrites[0].sha, /^[a-f0-9]{64}$/);
	assert.equal(h.pageWrites[0].at, new Date(h.t).toISOString());
	let from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("page-write", from), [], "the same page again writes nothing");
	h.pageFile = { bytes: Buffer.from("{ broken") };
	await tickAt(60_000);
	assert.deepEqual(of("page-refuse"), [["page-refuse", "triage", "page-invalid", true]]);
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("page-refuse", from), [], "said once while it stays refused");
	h.pageFile = { tooBig: true };
	await tickAt(60_000);
	assert.deepEqual(of("page-refuse").at(-1), ["page-refuse", "triage", "page-too-big", true]);
	h.pageFile = page("Holds sk-test-start-1 here");
	await tickAt(60_000);
	assert.equal(of("page-write").length, 2, "a good page after a refusal is written again, which clears the refusal");
	for (const file of [{ absent: true }, { changing: true }, { unreadable: "EACCES" }]) {
		from = h.calls.length;
		h.pageFile = file;
		await tickAt(60_000);
		assert.deepEqual([...of("page-write", from), ...of("page-refuse", from)], [], JSON.stringify(file));
	}
	assert.equal(h.logs.filter(([event]) => event === "resident_page_unread").length, 1);
	// Its pages taken off the entry: the page goes, behind the fence, once.
	h.entries = modelBlock({ heartbeat: false });
	await tickAt(RESIDENT_TICK_MS);
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(of("page-clear"), [["page-clear", "triage", true]]);
	// Gone from the block: deleted before the lease is given up.
	h.entries = {};
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	const order = h.names(from).filter((n) => n === "page-clear" || n === "lease-release");
	assert.deepEqual(order, ["page-clear", "lease-release"]);
});

test("questions: the inbox is made at the start; the answers are delivered before each start and every running tick, never while it is stopped; a changed page's question blocks are synced behind the lease before it is published, and a read that changed nothing syncs nothing until an hour after the last sync (#1166)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: { questions: true } }), pages: true, questions: true });
	const page = (blocks) => ({ bytes: Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-11-29T12:00:00Z", tone: "attention", summary: "One question.", blocks })) });
	const ask = (key, over = {}) => ({ type: "question", key, cue: "decision", options: "approve-decline", question: `Should ${key} go?`, ...over });
	const tickAt = async (ms) => { h.t += ms; await h.sup.tick(); };
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	await h.sup.boot();
	assert.ok(fs.statSync(join(h.residentsDir, "triage", "inbox")).isDirectory(), "the inbox folder is made with the others");
	const names = h.names();
	assert.ok(names.indexOf("q-deliver") !== -1 && names.indexOf("q-deliver") < names.indexOf("run"), "what waited is in its /inbox before the container starts");
	assert.deepEqual(of("q-deliver")[0], ["q-deliver", "triage", true, true], "behind this resident's lease");
	let from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	assert.equal(of("q-deliver", from).length, 1, "every tick while it runs");
	h.pageFile = page([ask("route"), ask("repro", { options: "free-text" })]);
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), [["q-sync", "triage", ["route", "repro"], true, "mini2"]]);
	const after = h.names(from);
	assert.ok(after.indexOf("q-sync") < after.indexOf("page-write"), "its records before its page");
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), [], "a page read again syncs nothing");
	// A sync that did not take is tried again on the next read, whatever the page's own write did.
	h.pageFile = page([ask("route")]);
	h.syncAnswer = { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 1 };
	await tickAt(60_000);
	h.syncAnswer = null;
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), [["q-sync", "triage", ["route"], true, "mini2"]], "asked again, and the block that left goes then");
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), []);
	// Issue #1704: a question that waits for its picture is asked at the next read, a minute later, and not only when the hour is over.
	h.pageFile = page([ask("route"), ask("board")]);
	h.syncAnswer = { opened: 0, asked: 0, withdrawn: 0, closed: 0, failed: 0, waiting: 1 };
	await tickAt(60_000);
	from = h.calls.length;
	await tickAt(60_000);
	assert.equal(of("q-sync", from).length, 1, "it waits, so it is asked again");
	h.syncAnswer = null;
	await tickAt(60_000);
	h.pageFile = page([ask("route")]);
	await tickAt(60_000);
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), []);
	// The same page for an hour since the last sync that took: synced again, so a block whose record's life ended while it
	// stayed on the page asks again; then not again for another hour.
	await tickAt(RESIDENT_QUESTIONS_RESYNC_MS - 120_000);
	assert.deepEqual(of("q-sync", from), [], "not before the hour");
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), [["q-sync", "triage", ["route"], true, "mini2"]], "an hour on, the unchanged page's blocks synced again");
	from = h.calls.length;
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from), []);
	// Stopped by a person: its answers wait for its next start.
	h.pauses = { triage: { by: "rob", at: new Date(h.t).toISOString(), kind: "person" } };
	await tickAt(RESIDENT_TICK_MS);
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(of("q-deliver", from), [], "nothing is written while it is stopped");
	h.pauses = {};
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	const resumed = h.names(from);
	assert.ok(resumed.indexOf("q-deliver") !== -1 && resumed.indexOf("q-deliver") < resumed.indexOf("run"), "delivered as it starts again");
	assert.deepEqual(of("q-withdraw-all"), [], "an entry that asks keeps its questions");
});

test("messages: delivered right before each start, after the answers, and every running tick, then the outbox read; the outbox read once more at the segment end, after the halt and before the egress close, with the secret values its container held; the status says messages while the entry declares them (#1266)", async () => {
	const pair = { people: true, to: ["labeler"], from: ["labeler"] };
	const entries = () => block({ heartbeat: false, pages: { questions: true }, messages: pair, models: ["openrouter/nace-ai/drex-max-v2", "anthropic/claude-sonnet-5-5"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" } }, { labeler: { purpose: "label", image: IMAGE, command: "/label", folder: "/srv/labeler", worker: "mini3", venue: "local", pages: {}, messages: { to: ["triage"], from: ["triage"] } } });
	const h = harness({ entries: entries(), pages: true, questions: true, messages: true, money: true });
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	await h.sup.boot();
	const names = h.names();
	assert.ok(names.indexOf("q-deliver") < names.indexOf("m-deliver") && names.indexOf("m-deliver") < names.indexOf("run"), "what waited is in its /inbox before the container starts, the answers first");
	assert.ok(names.indexOf("m-deliver") < names.indexOf("spend-open"), "free, so before anything reserves");
	assert.deepEqual(of("m-deliver")[0], ["m-deliver", "triage", true, true, true, h.entries.triage.messages], "forced, behind this resident's lease, judged against the whole block");
	assert.deepEqual(of("m-outbox"), [], "no outbox before its container runs");
	assert.deepEqual(h.statusWrites.at(-1).messages, { people: true }, "its status says this worker delivers its messages");
	let from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	const tick = h.names(from);
	assert.ok(tick.indexOf("m-deliver") !== -1 && tick.indexOf("m-deliver") < tick.indexOf("m-outbox"), "every tick: its messages, then its outbox");
	assert.deepEqual(of("m-deliver", from)[0].slice(4, 5), [false], "not forced while it runs");
	const outbox = of("m-outbox", from)[0];
	assert.deepEqual([outbox[2], outbox[3], outbox[5], outbox[6]], [true, true, true, false], "a tick's read trusts the file's facts");
	assert.deepEqual(outbox[4], ["sk-test-start-1"], "the secret values its container holds, so what it sends is cleaned of them");
	// A stop (a person's pause): the outbox once more after the halt, before the grant goes.
	h.pauses = { triage: { by: "rob", at: new Date(h.t).toISOString(), kind: "person" } };
	from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	const stop = h.names(from);
	assert.ok(stop.indexOf("stop") < stop.lastIndexOf("m-outbox") && stop.lastIndexOf("m-outbox") < stop.indexOf("egress-close"), stop.join(","));
	assert.deepEqual(of("m-outbox", from).at(-1)[4], ["sk-test-start-1"], "with the stopped container's secret values");
	assert.equal(of("m-outbox", from).at(-1)[6], true, "and forced: read whatever the file's facts say");
	assert.deepEqual(of("m-clear-outbox"), [], "an entry with messages keeps its settlements");
	from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual([...of("m-deliver", from), ...of("m-outbox", from)], [], "nothing is read or written while it is stopped");
	// Moved off messages: the status says nothing of them, and a new start refuses what waited (forced), with no outbox.
	h.pauses = {};
	h.entries = block({ heartbeat: false, pages: { questions: true } });
	from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(of("m-deliver", from).map((c) => [c[4], c[5]]), [[true, null]], "forced once at its start, judged with no messages declared");
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual([...of("m-deliver", from).slice(1), ...of("m-outbox", from)], [], "and never every tick for an entry without them");
	assert.deepEqual(of("m-clear-outbox", from), [["m-clear-outbox", "triage", true]], "its settlements cleared once, behind its lease");
	assert.equal(h.statusWrites.at(-1).messages, undefined);
	assert.equal(residentStatusRow(h.statusWrites.at(-1)).messages, undefined, "a row without them carries no messages key");
});

test("its questions are handed on with what their pictures are held to: the entry's own limits, and the secrets its container holds (#1704)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false, pages: { questions: true, maxFileMb: 2 } }), money: true, pages: true, questions: true });
	h.pageFile = { bytes: Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-11-29T12:00:00Z", tone: "ok", summary: "One question.", blocks: [{ type: "question", key: "route", cue: "decision", options: "approve-decline", question: "Go?" }] })) };
	await h.sup.boot();
	h.t += 60_000;
	await h.sup.tick();
	assert.deepEqual(h.syncHanded, { pages: { questions: true, maxFiles: null, maxFileMb: 2 }, secretValues: ["sk-test-start-1"] });
});

test("the notes it proposes are handed on at each pages pass with the secrets its container holds, behind its lease, and no tick waits for a forge that hangs (#1317)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false, pages: {}, project: "web", proposeNotes: true }), money: true, pages: true, notes: true });
	const synced = () => h.calls.filter((c) => c[0] === "notes-sync").map((c) => c[1]);
	await h.sup.boot();
	h.t += 60_000;
	await h.sup.tick();
	assert.equal(synced().length, 0, "no file, nothing to judge");
	h.notesFile = { notes: [], digest: "d" };
	h.notesSlow = new Promise(() => {});
	h.t += 60_000;
	await h.sup.tick();
	h.t += 60_000;
	await h.sup.tick();
	assert.equal(synced().length, 2, "the tick went on");
	const [{ name, project, file, secretValues, inbox, held }] = synced();
	assert.deepEqual([name, project, file, held()], ["triage", "web", h.notesFile, true]);
	assert.deepEqual(secretValues, h.calls.filter((c) => c[0] === "pages-read").at(-1)[2]);
	assert.ok(secretValues.length > 0 && inbox.endsWith("inbox"), inbox);
});

test("item reads: an entry with forgeRead and no messages has its outbox read every running tick and once more at its stop, and keeps its settlements; one that drops forgeRead has them cleared once and its outbox read no more (#1263)", async () => {
	const reading = { heartbeat: false, pages: {}, reads: { repos: ["github:acme/api"] }, forgeRead: true };
	const h = harness({ entries: block(reading), pages: true, messages: true });
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	await h.sup.boot();
	let from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.equal(of("m-outbox", from).length, 1, "read on the tick, where its item reads wait");
	assert.equal(of("m-deliver", from).length, 0, "no messages to deliver without messages");
	h.pauses = { triage: { by: "rob", at: new Date(h.t).toISOString(), kind: "person" } };
	from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.equal(of("m-outbox", from).at(-1)?.[6], true, "and forced at its stop");
	assert.deepEqual(of("m-clear-outbox"), [], "an entry with forgeRead keeps its settlements");
	h.pauses = {};
	h.entries = block({ heartbeat: false, pages: {}, reads: { repos: ["github:acme/api"] } });
	from = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(of("m-clear-outbox", from), [["m-clear-outbox", "triage", true]], "cleared once, behind its lease");
	assert.deepEqual(of("m-outbox", from), [], "and read no more");
});

test("messages: a new lease forgets what the flow remembered, and a removed entry too (#1266)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: {}, messages: { people: true } }), pages: true, messages: true });
	await h.sup.boot();
	assert.deepEqual(h.calls.filter((c) => c[0] === "m-forget"), [["m-forget", "triage"]], "taken: read again whole");
	h.entries = validateResidents({}, "triggers.json");
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(h.calls.filter((c) => c[0] === "m-forget").length, 2, "removed: forgotten before its lease goes");
	assert.deepEqual(h.calls.filter((c) => c[0] === "m-clear-outbox"), [["m-clear-outbox", "triage", true]], "and its settlements cleared, behind its lease");
});

test("messages: an entry moved to another worker keeps its outbox's settlements for the worker that runs it now (#1266)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: {}, messages: { people: true } }), pages: true, messages: true });
	await h.sup.boot();
	h.entries = block({ heartbeat: false, pages: {}, messages: { people: true }, worker: "mini3" });
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(h.calls.filter((c) => c[0] === "m-clear-outbox"), []);
	assert.ok(h.calls.some((c) => c[0] === "lease-release"), "its lease given up all the same");
});

test("questions: an entry that stops asking withdraws them once behind the lease, its page then refusing a question block; one that asks again syncs again; a removed entry withdraws them before its page and its lease go; without questions nothing is synced or delivered (#1166)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: { questions: true } }), pages: true, questions: true });
	const tickAt = async (ms) => { h.t += ms; await h.sup.tick(); };
	const of = (kind, from = 0) => h.calls.slice(from).filter((c) => c[0] === kind);
	const asking = { bytes: Buffer.from(JSON.stringify({ version: 1, updatedAt: "2026-11-29T12:00:00Z", tone: "attention", summary: "One question.", blocks: [{ type: "question", key: "route", cue: "input", options: "free-text", question: "Where?" }] })) };
	await h.sup.boot();
	h.pageFile = asking;
	await tickAt(60_000);
	assert.equal(of("q-sync").length, 1);
	h.entries = block({ heartbeat: false, pages: {} });
	let from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(of("q-withdraw-all", from), [["q-withdraw-all", "triage", true]], "once, behind the lease");
	await tickAt(60_000);
	assert.deepEqual(of("page-refuse", from), [["page-refuse", "triage", "page-question-unsupported", true]], "read at the changed entry's stop, and said once");
	assert.deepEqual([...of("q-sync", from), ...of("q-deliver", from)], [], "an entry that does not ask has nothing synced or delivered");
	// Issue #1653: what is in its inbox goes with its question, so it is looked at once a day.
	assert.equal(of("q-withdraw-all", from).length, 1);
	await tickAt(QUESTIONS_LOOK_MS);
	await tickAt(RESIDENT_TICK_MS);
	assert.equal(of("q-withdraw-all", from).length, 2);
	assert.deepEqual(of("q-withdraw-all", from).at(-1), ["q-withdraw-all", "triage", true], "and it is not removed");
	from = h.calls.length;
	h.entries = block({ heartbeat: false, pages: { questions: true } });
	await tickAt(RESIDENT_TICK_MS);
	await tickAt(60_000);
	assert.deepEqual(of("q-sync", from).map((c) => c[2]), [["route"]], "asking again, its page's questions are synced again, once (a withdrawn block opens once more)");
	h.entries = {};
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(h.calls.slice(from).filter(([n]) => ["q-withdraw-all", "page-clear", "lease-release"].includes(n)).map(([n, , , gone]) => [n, ...(gone === "gone" ? [gone] : [])]), [["q-withdraw-all", "gone"], ["page-clear"], ["lease-release"]], "and its answers, with their photos, end behind the lease before it is given up (issue #1653)");
	// One that asked nothing any more has delivered answers there still, and they end with it too.
	h.entries = block({ heartbeat: false, pages: {} });
	await tickAt(RESIDENT_TICK_MS);
	h.entries = {};
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(of("q-withdraw-all", from), [["q-withdraw-all", "triage", true, "gone"]]);
	// A worker that does not hold the lease ends nothing and removes nothing: another may run it by now.
	h.entries = block({ heartbeat: false, pages: { questions: true } });
	h.leaseHeld = false;
	await tickAt(RESIDENT_TICK_MS);
	h.entries = {};
	from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(of("q-withdraw-all", from), []);
});

test("questions: an entry moved to another worker keeps its questions for the worker that runs it now; one removed withdraws them (#1166)", async () => {
	const h = harness({ entries: block({ heartbeat: false, pages: { questions: true } }), pages: true, questions: true });
	const tickAt = async (ms) => { h.t += ms; await h.sup.tick(); };
	await h.sup.boot();
	h.entries = block({ heartbeat: false, pages: { questions: true }, worker: "mini3" });
	const from = h.calls.length;
	await tickAt(RESIDENT_TICK_MS);
	assert.deepEqual(h.names(from).filter((n) => ["q-withdraw-all", "page-clear", "lease-release"].includes(n)), ["page-clear", "lease-release"], "moved: its page goes with this worker's lease, its questions and the answers in its inbox stay");
});

test("a lease another process of this worker's name holds: each tick leaves the duplicate-name note, outside the fence, kept from when that holder was first seen; another host's holder, or its own lease, leaves none (#1153)", async () => {
	const iso = (ms) => new Date(ms).toISOString();
	const h = harness();
	h.leaseHeld = false;
	h.holder = { generation: 4, host: "mini2", token: "t-old" };
	await h.sup.boot();
	for (let i = 0; i < 2; i++) {
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
	}
	assert.equal(h.sup.snapshot()[0].state, "elsewhere");
	assert.ok(!h.names().includes("status"), "no status row: a worker without the lease writes none");
	assert.deepEqual(h.notes.map((n) => [n.name, n.host, n.holder, n.seenMs, n.at]), [0, 1, 2].map((i) => ["triage", "mini2", "t-old", i * RESIDENT_TICK_MS, iso(T0 + i * RESIDENT_TICK_MS)]));
	assert.equal(new Set(h.notes.map((n) => n.writer)).size, 1, "one writer, this process");
	assert.match(h.notes[0].writer, /^[A-Za-z0-9-]{1,64}$/);
	// Another holder token of that name is counted from when it was first seen.
	h.holder = { generation: 5, host: "mini2", token: "t-new" };
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual([h.notes.at(-1).holder, h.notes.at(-1).seenMs], ["t-new", 0]);
	// Its wall clock steps back an hour while the monotonic one moves on a tick: the note is written, its time seen grows.
	h.m = h.t + RESIDENT_TICK_MS;
	h.t -= 3_600_000;
	await h.sup.tick();
	assert.deepEqual([h.notes.at(-1).seenMs, h.notes.at(-1).at], [RESIDENT_TICK_MS, iso(h.t)]);
	h.t = h.m;
	h.m = null;
	// A note that cannot be written is said once, and the tick goes on.
	h.noteFails = true;
	for (let i = 0; i < 2; i++) {
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
	}
	assert.deepEqual(h.logs.filter(([event]) => event === "resident_elsewhere_unwritten"), [["resident_elsewhere_unwritten", { name: "triage", code: "ETIMEDOUT" }]]);
	h.noteFails = false;
	// Another host's holder: its container runs on that host's runtime, and no note is left.
	h.holder = { generation: 6, host: "mini3", token: "t-3" };
	const before = h.notes.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	// Its own lease at last: nothing more is noted.
	h.leaseHeld = true;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.equal(h.notes.length, before);
	assert.equal(h.sup.snapshot()[0].state, "running");
});

test("a slot that takes the lease while still saying elsewhere writes no status that says so: its orphan check failing as the worker stops (#1153)", async () => {
	const h = harness();
	h.leaseHeld = false;
	await h.sup.boot();
	assert.equal(h.sup.snapshot()[0].state, "elsewhere");
	// The lease comes free; the check for a lapsed holder's container waits on its runtime, and the worker begins to stop.
	h.leaseHeld = true;
	h.listFails = true;
	let answer;
	h.listGate = new Promise((resolve) => {
		answer = resolve;
	});
	h.t += RESIDENT_TICK_MS;
	const ticking = h.sup.tick();
	while (!h.calls.some((c) => c[0] === "lease-acquire") || h.calls.filter((c) => c[0] === "lease-acquire").length < 2) await flush();
	const stopping = h.sup.stop();
	await flush();
	answer();
	await ticking;
	await stopping;
	assert.deepEqual(h.statusWrites.map((f) => f.state).filter((state) => state === "elsewhere"), [], "a status row never says elsewhere");
	assert.equal(h.statusWrites.at(-1).state, "stopped", "the stop's own status, once it holds the lease");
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

const askRestart = (h, by = "ops") => {
	h.restarts.triage = { by, at: new Date(h.t).toISOString(), raw: JSON.stringify({ by, at: new Date(h.t).toISOString() }) };
};

test("a person's restart: taken behind the fence, then the stop's one order with reason restart-asked and a new segment the same tick, no restart counted (#1191)", async () => {
	const h = harness();
	await h.sup.boot();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1);
	askRestart(h);
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.calls.find((c, i) => i >= from && c[0] === "restart-take"), ["restart-take", "triage", true], "taken with the slot's own lease");
	assert.deepEqual(h.names(from).filter((n) => ["restart-take", "withdraw", "stop", "record-close", "run"].includes(n)), ["restart-take", "withdraw", "stop", "record-close", "run"], "taken first, stopped in the stop's order, started again at once");
	assert.equal(h.calls.find((c, i) => i >= from && c[0] === "record-close")[2], "restart-asked");
	assert.deepEqual(h.restarts, {}, "the ask is gone");
	assert.equal(h.sup.snapshot()[0].restarts, 0, "a person's restart counts toward no crash loop");
	assert.equal(h.sup.snapshot()[0].state, "running");
	assert.ok(h.logs.some(([e, f]) => e === "resident_restart_taken" && f.by === "ops"));
	// The next tick has nothing to take: one ask, one restart.
	h.t += RESIDENT_TICK_MS;
	const after = h.calls.length;
	await h.sup.tick();
	assert.ok(!h.names(after).includes("stop") && !h.names(after).includes("restart-take"));
});

test("a restart never outranks the kill switch or a stored pause: the ask is taken and dropped, said in the log, and nothing starts (#1191)", async () => {
	for (const stop of ["kill", "pause"]) {
		const h = harness();
		await h.sup.boot();
		askRestart(h);
		if (stop === "kill") h.kill = true;
		else h.pauses.triage = { by: "ops", at: new Date(h.t).toISOString(), kind: "person" };
		h.t += RESIDENT_TICK_MS;
		const from = h.calls.length;
		await h.sup.tick();
		assert.equal(h.calls.find((c, i) => i >= from && c[0] === "record-close")[2], stop === "kill" ? "kill-switch" : "paused", stop);
		assert.ok(!h.names(from).includes("run"), `${stop}: nothing starts`);
		assert.deepEqual(h.restarts, {}, `${stop}: the ask is taken, so it cannot act once the stop lifts`);
		assert.ok(h.logs.some(([e, f]) => e === "resident_restart_dropped" && f.state === "paused"), stop);
	}
});

test("a restart of a resident waiting out a crash's backoff starts it now and keeps its restarts counted; a refused entry is never started early (#1191)", async () => {
	const h = harness();
	await h.sup.boot();
	h.handles.at(-1).finish(1);
	await flush();
	h.t += 1_000;
	await h.sup.tick();
	assert.deepEqual(h.calls.at(-1), ["status", "restarting", "restart"]);
	askRestart(h);
	h.t += 1_000;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2, "started inside the backoff, at the person's ask");
	assert.equal(h.sup.snapshot()[0].restarts, 1, "the crash stays counted");
	// A refused start keeps its backoff: an ask does not start it early.
	const r = harness();
	r.preStart = { reason: "credentials-not-built" };
	await r.sup.boot();
	assert.deepEqual([r.sup.snapshot()[0].state, r.sup.snapshot()[0].reason], ["refused", "credentials-not-built"]);
	askRestart(r);
	r.t += 1_000;
	const from = r.calls.length;
	await r.sup.tick();
	assert.ok(!r.names(from).includes("pre-start") && !r.names(from).includes("run"), "no start is tried inside a refusal's backoff");
	assert.ok(r.logs.some(([e, f]) => e === "resident_restart_dropped" && f.state === "refused"));
});

test("a tick that could not read the kill switch or the pauses takes no restart: the resident keeps running and the ask waits (#1191)", async () => {
	for (const unread of ["kill", "pauses"]) {
		const h = harness();
		await h.sup.boot();
		askRestart(h);
		if (unread === "kill") h.killThrows = true;
		else h.pausesUnreadable = true;
		h.t += RESIDENT_TICK_MS;
		const from = h.calls.length;
		await h.sup.tick();
		assert.ok(!h.names(from).includes("restart-take") && !h.names(from).includes("stop"), `${unread}: not taken, not stopped`);
		assert.ok(h.restarts.triage, `${unread}: the ask waits`);
		if (unread === "kill") h.killThrows = false;
		else h.pausesUnreadable = false;
		h.t += RESIDENT_TICK_MS;
		const next = h.calls.length;
		await h.sup.tick();
		assert.equal(h.calls.find((c, i) => i >= next && c[0] === "record-close")?.[2], "restart-asked", `${unread}: read again, it is acted on`);
	}
});

test("a restart a worker could not take (its fence, or a read Valkey did not answer) restarts nothing, and the ask waits (#1191)", async () => {
	const h = harness();
	await h.sup.boot();
	askRestart(h);
	h.takeFenced = true;
	h.t += RESIDENT_TICK_MS;
	let from = h.calls.length;
	await h.sup.tick();
	assert.ok(!h.names(from).includes("stop"), "not taken, not acted on");
	assert.ok(h.restarts.triage, "the ask is still there for the holder");
	assert.ok(h.logs.some(([e, f]) => e === "resident_restart_untaken" && f.fenced === true));
	h.takeFenced = false;
	h.restartsUnreadable = true;
	h.t += RESIDENT_TICK_MS;
	from = h.calls.length;
	await h.sup.tick();
	assert.ok(!h.names(from).includes("stop") && !h.names(from).includes("restart-take"), "an unread tick is no restart, never a stop");
	assert.ok(h.logs.some(([e]) => e === "resident_restarts_unread"));
	h.restartsUnreadable = false;
	h.t += RESIDENT_TICK_MS;
	from = h.calls.length;
	await h.sup.tick();
	assert.equal(h.calls.find((c, i) => i >= from && c[0] === "record-close")?.[2], "restart-asked", "read again, it is taken and acted on");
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
	// A holder whose renews only stopped answering (no "lost") fences once `heldFor` says 15 s passed, at once and with
	// no last renew, so the fence never waits a renew's bound.
	const g = harness();
	await g.sup.boot();
	g.heldFor = false;
	g.t += RESIDENT_TICK_MS;
	const was = g.calls.length;
	await g.sup.tick();
	assert.deepEqual(g.names(was), ["withdraw", "stop", "egress-close", "budget-refresh"]);
});

test("a stop whose lease lapses part-way leaves the rest to the fence: the short grace, the network, and nothing written (#1136)", async () => {
	const h = harness();
	await h.sup.boot();
	h.pauses.triage = { by: "cli@mini2", at: new Date(T0).toISOString(), kind: "person" };
	// The withdrawal that leads the person's stop takes long enough for the lease to lapse.
	h.onWithdraw = () => {
		h.heldFor = false;
		h.onWithdraw = null;
	};
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from), ["lease-renew", "withdraw", "withdraw", "stop", "egress-close", "budget-refresh"], "the fence's steps, and no record, summary, audit or status");
	assert.deepEqual(h.calls.find((c, i) => i >= from && c[0] === "stop"), ["stop", "pi-resident-triage", RESIDENT_FENCE_GRACE_S]);
	assert.equal(h.sup.snapshot()[0].state, "elsewhere");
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
	const spent = harness({ entries: modelBlock(), money: true });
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

test("the status's restarts are those inside the crash-loop window: the list is pruned at every status write, not only at the next failure (#1136)", async () => {
	const h = harness({ entries: block({ heartbeat: false, restart: { maxRestarts: 3, withinMinutes: 10 } }) });
	await h.sup.boot();
	h.handles.at(-1).finish(1);
	await flush();
	h.t += 1_000;
	await h.sup.tick();
	assert.equal(h.statusWrites.at(-1).restarts, 1, "one restart, just now");
	h.t += RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2, "started again after the backoff");
	// Ten minutes on, running healthy with no failure since: the restart is outside the window, so the status says 0.
	h.t += 10 * 60_000;
	await h.sup.tick();
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).restarts], ["running", 0]);
	assert.equal(h.sup.snapshot()[0].restarts, 0);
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

test("the self-fence's arithmetic: a fence starts at most 15 s plus one tick after the last renew, and with a writer's withdrawal's bounded wait its 5 s grace still ends inside the 30 s lease (#1136)", () => {
	assert.ok(RESIDENT_SELF_FENCE_MS + RESIDENT_TICK_MS + RESIDENT_REVOKE_BOUND_MS + RESIDENT_FENCE_GRACE_S * 1000 < RESIDENT_LEASE_TTL_MS, `${RESIDENT_SELF_FENCE_MS} + ${RESIDENT_TICK_MS} + ${RESIDENT_REVOKE_BOUND_MS} + ${RESIDENT_FENCE_GRACE_S * 1000} < ${RESIDENT_LEASE_TTL_MS}`);
	assert.deepEqual([RESIDENT_SELF_FENCE_MS, RESIDENT_TICK_MS, RESIDENT_REVOKE_BOUND_MS, RESIDENT_FENCE_GRACE_S, RESIDENT_LEASE_TTL_MS], [15_000, 5_000, 2_000, 5, 30_000]);
});

/**
 * THE GUARD's rig (issue #1136): two residents, `triage` (model side, its settlement the test's) and `sorter`, each with
 * a lease of its own on the test's clock (`heldFor` counts from its last good acquire or renew), the supervisor's two
 * timers captured so the test fires the guard's by hand, and an ordered log stamped with the clock.
 */
function guardRig({ settle = null, writeStatus = null } = {}) {
	const r = { t: T0, calls: [], intervals: [], handles: {}, leases: {} };
	const log = (...entry) => r.calls.push([...entry, r.t]);
	const leaseFor = (name) =>
		(r.leases[name] ??= (() => {
			const l = { confirmedAt: null, renewFails: false };
			return Object.assign(l, {
				async acquire() {
					log("acquire", name);
					l.confirmedAt = r.t;
					return { held: true, value: `1:mini2:${name}`, generation: 1 };
				},
				async renew() {
					log("renew", name);
					if (l.renewFails) return { ok: false, lost: false, unreadable: "ETIMEDOUT" };
					l.confirmedAt = r.t;
					return { ok: true };
				},
				async release() {
					return { ok: true };
				},
				heldFor: (ms = RESIDENT_SELF_FENCE_MS) => l.confirmedAt !== null && r.t - l.confirmedAt < ms,
				generation: () => 1,
				value: () => `1:mini2:${name}`,
			});
		})());
	const entries = validateResidents(
		{
			triage: { purpose: "triage the inbox", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", heartbeat: false, models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://vault/openrouter" } },
			sorter: { purpose: "sort the queue", image: IMAGE, command: "/sorter", folder: "/srv/sorter", worker: "mini2", venue: "local", heartbeat: false },
		},
		"triggers.json",
	);
	r.sup = makeResidentSupervisor({
		entries: () => entries,
		workerName: "mini2",
		venues: {
			local: {
				options: async () => ({}),
				run: ({ entry }) => {
					log("run", entry.name);
					r.handles[entry.name] = fakeHandle();
					return r.handles[entry.name];
				},
				async stop(container, { graceSeconds } = {}) {
					log("stop", container, graceSeconds ?? null);
					const name = container.replace("pi-resident-", "");
					r.handles[name]?.finish(143, { event: "exit", code: 143, reason: "terminated" });
					return { stopped: true };
				},
				listContainers: async () => [],
				listNetworks: async () => [],
			},
		},
		leaseFor,
		state: {
			readPauses: async () => ({ pauses: {}, unreadable: null }),
			async writeStatus(l, name, fields) {
				log("status", name, fields.state);
				return writeStatus ? writeStatus(name, fields) : { ok: true };
			},
			async pushSegment(l, name) {
				log("segment-push", name);
				return { ok: true };
			},
			async setPaused(name, { kind }) {
				log("set-paused", name, kind);
				return { ok: true };
			},
		},
		egress: { armed: true, ready: async () => ({ ok: true }), open: async () => ({ ok: true }), close: async (v, name) => log("egress-close", name), reattach: async () => ({ ok: true }) },
		records: { open: () => ({ segment: 1 }), close: (name) => log("record-close", name), current: () => null, read: () => null, discard: () => true },
		audit: { append: (row) => log("audit", row.name, row.event) },
		isPaused: async () => false,
		withdraw: async (slot) => log("withdraw", slot.name),
		spend: {
			open: async (entry, t) => ({ hold: { day: new Date(t).toISOString().slice(0, 10), seq: 1, reservedMicros: 1_000, dollarHold: { amountMicros: 1_000, keys: [], ledgers: [] }, jobCost: [], models: [] }, cap: 1_000, todayMicros: 1_000 }),
			async settle(name, hold) {
				log("spend-settle", name);
				return settle ? settle(name, hold) : { settledMicros: 1_000, basis: "reservation", state: "settled", day: hold.day, todayMicros: 1_000 };
			},
			release: async () => {},
			walk: async () => ({ settled: [] }),
		},
		models: { prepare: async () => ({ keys: { OPENROUTER_API_KEY: "sk-test-rig" }, names: ["OPENROUTER_API_KEY"], sessionModel: { provider: "openrouter", model: "nace-ai/drex-max-v2" }, modelsFile: null }) },
		residentsDir: tempDir("resident-guard-"),
		maxTurns: 30,
		now: () => r.t,
		timers: { setInterval: (fn, ms) => (r.intervals.push({ fn, ms }), { unref() {} }), clearInterval: () => {} },
	});
	/** THE GUARD's own timer, fired by hand: the one the supervisor armed with the renew period. */
	r.guard = async () => {
		const timer = r.intervals.find((i) => i.ms === RESIDENT_LEASE_RENEW_MS && i === r.intervals[0]);
		timer.fn();
		for (let i = 0; i < 20; i++) await flush();
	};
	r.since = (from) => r.calls.slice(from);
	return r;
}

test("THE GUARD runs on its own timer: a step hung in a settlement that never answers holds back no renew of another resident and no fence of its own; resumed, the step writes nothing (#1136)", async () => {
	let answer;
	const hung = new Promise((resolve) => (answer = resolve));
	const r = guardRig({ settle: () => hung });
	await r.sup.boot();
	assert.equal(r.intervals[0].ms, RESIDENT_LEASE_RENEW_MS, "the guard's timer is armed first, before the first tick");
	assert.deepEqual(r.calls.filter((c) => c[0] === "run").map((c) => c[1]).sort(), ["sorter", "triage"]);
	// triage's container crashes; the next tick's step for it settles, and the settlement never answers.
	r.handles.triage.finish(1, null, false);
	await flush();
	r.t += RESIDENT_TICK_MS;
	const ticking = r.sup.tick();
	for (let i = 0; i < 20; i++) await flush();
	assert.ok(r.calls.some((c) => c[0] === "spend-settle" && c[1] === "triage"), "the step is in its settlement");
	assert.equal(await Promise.race([ticking.then(() => "ended"), flush().then(() => "running")]), "running", "and the tick with it");
	// From here triage's Valkey answers no renew, while sorter's does. Its last good renew was this tick's.
	r.leases.triage.renewFails = true;
	const lastGood = r.leases.triage.confirmedAt;
	let fencedAt = null;
	for (let i = 1; i <= 6; i++) {
		r.t += RESIDENT_LEASE_RENEW_MS;
		const from = r.calls.length;
		await r.guard();
		assert.ok(r.since(from).some((c) => c[0] === "renew" && c[1] === "sorter" && c.at(-1) === r.t), `sorter renewed at guard tick ${i}, the step still hung`);
		if (fencedAt === null && r.since(from).some((c) => c[0] === "withdraw" && c[1] === "triage")) fencedAt = r.t;
	}
	assert.ok(fencedAt !== null, "triage was fenced while its step hung");
	assert.ok(fencedAt - lastGood >= RESIDENT_SELF_FENCE_MS && fencedAt - lastGood <= RESIDENT_SELF_FENCE_MS + RESIDENT_LEASE_RENEW_MS, `the fence started ${fencedAt - lastGood} ms after the last good renew`);
	assert.ok(r.calls.some((c) => c[0] === "egress-close" && c[1] === "triage" && c.at(-1) === fencedAt), "its egress closed by the fence");
	assert.equal(r.sup.snapshot().find((row) => row.name === "triage").state, "elsewhere");
	// The settlement answers at last: the step resumes behind the lapsed lease and writes nothing.
	const resumed = r.calls.length;
	answer({ settledMicros: 1_000, basis: "reservation", state: "settled", day: "2026-11-29", todayMicros: 1_000 });
	await ticking;
	const after = r.since(resumed).filter((c) => c[1] === "triage").map((c) => c[0]);
	assert.deepEqual(after.filter((n) => ["record-close", "segment-push", "audit", "status", "set-paused", "run"].includes(n)), [], `nothing written after the fence: ${after}`);
});

test("THE GUARD fences a resident whose step is busy with its container running: withdraw, the container stopped with the fence's 5 s grace, egress closed, inside the 30 s lease; the other resident renews throughout (#1136)", async () => {
	let hangTriage = false;
	let release;
	const hung = new Promise((resolve) => (release = resolve));
	const r = guardRig({ writeStatus: (name) => (name === "triage" && hangTriage ? hung : { ok: true }) });
	await r.sup.boot();
	// triage's next status write never answers: its step hangs with its container running.
	hangTriage = true;
	r.t += RESIDENT_TICK_MS;
	const ticking = r.sup.tick();
	for (let i = 0; i < 20; i++) await flush();
	assert.ok(r.calls.some((c) => c[0] === "status" && c[1] === "triage" && c.at(-1) === r.t), "triage's step is in its status write");
	r.leases.triage.renewFails = true;
	const lastGood = r.leases.triage.confirmedAt;
	for (let i = 1; i <= 5; i++) {
		r.t += RESIDENT_LEASE_RENEW_MS;
		const from = r.calls.length;
		await r.guard();
		assert.ok(r.since(from).some((c) => c[0] === "renew" && c[1] === "sorter"), `sorter renewed at guard tick ${i}`);
	}
	const fence = r.calls.filter((c) => c[1] === "triage" || c[1] === "pi-resident-triage").filter((c) => ["withdraw", "stop", "egress-close"].includes(c[0]));
	assert.deepEqual(fence.map((c) => c.slice(0, -1)), [["withdraw", "triage"], ["stop", "pi-resident-triage", RESIDENT_FENCE_GRACE_S], ["egress-close", "triage"]], "the fence's order, with its short grace");
	const started = fence[0].at(-1);
	assert.ok(started - lastGood <= RESIDENT_SELF_FENCE_MS + RESIDENT_LEASE_RENEW_MS, `started ${started - lastGood} ms after the last good renew`);
	assert.equal(RESIDENT_SELF_FENCE_MS + RESIDENT_LEASE_RENEW_MS + RESIDENT_REVOKE_BOUND_MS + RESIDENT_FENCE_GRACE_S * 1000, 27_000, "15 + 5 + 2 + 5 whatever a step does");
	assert.ok(27_000 < RESIDENT_LEASE_TTL_MS);
	assert.ok(!r.calls.some((c) => c[0] === "stop" && c[1] === "pi-resident-sorter"), "sorter kept running");
	const resumed = r.calls.length;
	release({ ok: true });
	await ticking;
	assert.deepEqual(r.since(resumed).filter((c) => c[1] === "triage" && ["record-close", "segment-push", "audit", "run"].includes(c[0])), [], "the resumed step writes nothing");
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

test("the lease is asked once more right before the container: a fence that lapsed since the step began starts nothing, writes nothing, and removes the network it made, the fence's way (#1136)", async () => {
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
	// What was made goes the fence's way (the network), and nothing is written: no start row, no record discarded, no
	// container. The record is the next holder's to close as crashed.
	assert.deepEqual(h.names(), ["egress-open", "record-open", "egress-close"], "no start row and no container behind a lapsed fence");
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

// ── spend in segments (issue #1136, the model side) ──────────────────────────────────────────────────────────────────

test("a model-side start resolves its keys and reserves its hold before anything is made for the container; the reservation is its cap and the keys go in its env (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	assert.deepEqual(h.names(), ["lease-acquire", "spend-walk", "pre-start", "egress-ready", "budget-fits", "budget-refresh", "options", "models-prepare", "spend-open", "egress-open", "record-open", "audit", "run", "status"]);
	assert.deepEqual(h.runArgs[0], { sessionModel: { provider: "anthropic", model: "claude-sonnet-5-5" }, maxCostMicros: 1_500_000, keys: { OPENROUTER_API_KEY: "sk-test-start-1" }, modelsFile: null });
	assert.deepEqual(h.recordFields[0].hold, { day: "2026-11-29", seq: 1, reservedMicros: 1_500_000, settledMicros: null, basis: null, state: "held" }, "the record carries the hold from its open");
	assert.deepEqual(h.recordFields[0].credentials, ["OPENROUTER_API_KEY"], "names, never values");
	const status = h.statusWrites.at(-1);
	assert.deepEqual([status.state, status.reason, status.spend, status.credentials], ["running", null, { todayMicros: 1_500_000, holdMicros: 4_000_000 }, ["OPENROUTER_API_KEY"]]);
});

test("a refused reservation or key is a refused start with its closed reason, nothing made and no restart counted; a model-side entry with no spend wiring is credentials-not-built (#1136)", async () => {
	const capped = harness({ entries: modelBlock(), money: true });
	capped.openAnswer = () => ({ refused: "dollar-cap" });
	await capped.sup.boot();
	assert.deepEqual(capped.calls.at(-1), ["status", "refused", "dollar-cap"]);
	assert.ok(!capped.names().some((n) => ["egress-open", "record-open", "run"].includes(n)));
	assert.equal(capped.sup.snapshot()[0].restarts, 0);
	const keyless = harness({ entries: modelBlock(), money: true });
	keyless.prepareAnswer = { refused: "secret-unresolved" };
	await keyless.sup.boot();
	assert.deepEqual(keyless.calls.at(-1), ["status", "refused", "secret-unresolved"]);
	assert.ok(!keyless.names().includes("spend-open"), "a key refused before anything is reserved");
	const unwired = harness({ entries: modelBlock() });
	await unwired.sup.boot();
	assert.deepEqual(unwired.calls.at(-1), ["status", "refused", "credentials-not-built"]);
	assert.ok(!unwired.names().includes("run"));
});

test("a start given up after its reservation gives the hold back: the network that could not be made, the audit row that could not be written (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	h.auditFails = true;
	await h.sup.boot();
	assert.deepEqual(h.names().slice(h.names().indexOf("spend-open")), ["spend-open", "egress-open", "record-open", "egress-close", "record-discard", "spend-release", "budget-refresh", "status"]);
	assert.ok(!h.names().includes("run"));
});

test("every segment close settles its hold behind the fence, and the record and the summary carry it: a person's pause, the planned midnight end (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.pauses.triage = { by: "cli@mini2", at: new Date(T0).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.names(from), ["lease-renew", "withdraw", "stop", "egress-close", "spend-settle", "record-close", "segment-push", "audit", "budget-refresh", "status"]);
	assert.deepEqual(h.calls.find((c) => c[0] === "spend-settle"), ["spend-settle", 1, true], "the runner's line after the worker's SIGTERM is verified");
	assert.deepEqual(h.closeFields[0].hold, { day: "2026-11-29", seq: 1, reservedMicros: 1_500_000, settledMicros: 400_000, basis: "per-call", state: "settled" });
	assert.deepEqual([h.pushed[0].reservedMicros, h.pushed[0].settledMicros, h.pushed[0].basis], [1_500_000, 400_000, "per-call"]);
	assert.deepEqual(h.statusWrites.at(-1).spend, { todayMicros: 400_000, holdMicros: 4_000_000 }, "today's figure after the settlement");
	const night = harness({ entries: modelBlock(), money: true });
	await night.sup.boot();
	night.t = nextUtcMidnight(T0);
	await night.sup.tick();
	assert.deepEqual(night.calls.filter((c) => c[0] === "spend-settle"), [["spend-settle", 1, true]]);
	assert.deepEqual(night.calls.filter((c) => c[0] === "spend-open"), [["spend-open", "2026-11-29"], ["spend-open", "2026-11-30"]], "the next segment reserves the new day");
});

test("a spent hold restarts keyless for the rest of the UTC day (no key, no session model, cap 0, shown hold-spent), and the next day reserves again with its keys (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.handles.at(-1).finish(2, { event: "exit", code: 2, reason: "resident-hold-spent" });
	await flush();
	h.t += 1_000;
	await h.sup.tick();
	assert.deepEqual(h.calls.filter((c) => c[0] === "models-prepare"), [["models-prepare", true], ["models-prepare", false]]);
	assert.equal(h.calls.filter((c) => c[0] === "spend-open").length, 1, "nothing reserved for the keyless container");
	assert.deepEqual(h.runArgs[1], { sessionModel: null, maxCostMicros: 0, keys: {}, modelsFile: null, keyless: true }, "told it is keyless (PI_RESIDENT_KEYLESS)");
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason, h.statusWrites.at(-1).credentials], ["running", "hold-spent", []]);
	assert.equal(h.recordFields[1].hold, undefined, "a keyless segment holds no hold");
	// Still keyless on the same day, after a restart.
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(h.statusWrites.at(-1).reason, "hold-spent");
	// 00:00:00 UTC ends the keyless container, and the next one reserves the new day with its keys.
	h.t = nextUtcMidnight(T0);
	await h.sup.tick();
	assert.deepEqual(h.calls.filter((c) => c[0] === "spend-open").map((c) => c[1]), ["2026-11-29", "2026-11-30"]);
	assert.deepEqual(h.runArgs[2].keys, { OPENROUTER_API_KEY: "sk-test-start-2" });
	assert.equal(h.runArgs[2].maxCostMicros, 1_500_000);
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason], ["running", null]);
});

/** Issue #1906: a day a crash took, so its container runs with no key; `ask` leaves a person's ask for its worker. */
async function crashedDay() {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.openAnswer = () => ({ keyless: true });
	h.handles.at(-1).finish(137, null);
	await flush();
	for (let i = 0; i < 3 && h.runArgs.length < 2; i += 1) {
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
	}
	assert.deepEqual([h.runArgs[1].keyless, h.statusWrites.at(-1).reason], [true, "hold-spent"]);
	delete h.openAnswer;
	h.ask = (over = {}) => {
		const row = { by: "ops", at: new Date(h.t).toISOString(), day: "2026-11-29", micros: 4_000_000, settled: 4_000_000, ...over };
		h.newLimits = { triage: { ...row, raw: JSON.stringify(row) } };
	};
	h.step = async () => {
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
	};
	return h;
}

test("a new limit for a day a crash took: given, the keyless container is stopped and it starts with its keys the same tick, no restart counted and who asked in the audit file (#1906)", async () => {
	const h = await crashedDay();
	h.ask();
	const before = h.sup.snapshot()[0].restarts;
	await h.step();
	assert.deepEqual(h.calls.filter((c) => c[0] === "spend-renew"), [["spend-renew", 4_000_000, 4_000_000, true]]);
	assert.deepEqual([h.runArgs.length, h.runArgs[2].keyless === true, Object.keys(h.runArgs[2].keys)], [3, false, ["OPENROUTER_API_KEY"]]);
	assert.deepEqual([h.sup.snapshot()[0].restarts, h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason, h.statusWrites.at(-1).newLimit], [before, "running", null, null]);
	assert.deepEqual(h.auditRows.filter((a) => a.event === "new-limit").map((a) => a.by), ["ops"]);
	const reads = h.calls.filter((c) => c[0] === "limit-read").length;
	await h.step();
	assert.deepEqual([h.runArgs.length, h.calls.filter((c) => c[0] === "limit-read").length], [3, reads], "one that runs with its key asks nothing more");
});

test("a new limit that cannot be given changes nothing: the container goes on and the status says why, until one is given or the day ends (#1906)", async () => {
	for (const [answer, ask, word] of [[{ refused: "dollar-cap" }, {}, "dollar-cap"], [{ refused: "not-crashed" }, {}, "not-crashed"], [{ renewed: true }, { day: "2026-11-28" }, "changed"]]) {
		const h = await crashedDay();
		h.renewAnswer = answer;
		h.ask(ask);
		await h.step();
		assert.deepEqual([h.runArgs.length, h.statusWrites.at(-1).reason, h.statusWrites.at(-1).newLimit.refused], [2, "hold-spent", word]);
		await h.step();
		assert.equal(h.statusWrites.at(-1).newLimit.refused, word, "it stays said");
		h.renewAnswer = { renewed: true };
		h.ask();
		await h.step();
		assert.deepEqual([h.runArgs.length, h.statusWrites.at(-1).newLimit], [3, null]);
	}
});

test("a stored pause or the kill switch outranks a new limit, an unread one takes nothing, and a fence that refuses leaves the ask for the next holder (#1906)", async () => {
	for (const stop of [(h) => (h.kill = true), (h) => (h.pauses = { triage: { by: "ops", at: new Date(h.t).toISOString(), kind: "person", raw: "{}" } })]) {
		const h = await crashedDay();
		stop(h);
		h.ask();
		await h.step();
		assert.ok(!h.calls.some((c) => c[0] === "spend-renew"));
		assert.deepEqual([h.runArgs.length, h.newLimits], [2, {}]);
	}
	const h = await crashedDay();
	h.takeFenced = true;
	h.ask();
	await h.step();
	assert.ok(!h.calls.some((c) => c[0] === "spend-renew") && h.newLimits.triage);
});

test("nothing left of the day hold at a reserve is a keyless start too; a keyless container that still ends on a spent hold starts again after the backoff, counted toward no crash loop, still shown hold-spent (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	h.openAnswer = () => ({ keyless: true, todayMicros: 4_000_000 });
	await h.sup.boot();
	assert.deepEqual(h.runArgs[0], { sessionModel: null, maxCostMicros: 0, keys: {}, modelsFile: null, keyless: true });
	assert.deepEqual(h.statusWrites.at(-1).spend, { todayMicros: 4_000_000, holdMicros: 4_000_000 });
	h.handles.at(-1).finish(2, { event: "exit", code: 2, reason: "resident-hold-spent" });
	await flush();
	h.t += 1_000;
	await h.sup.tick();
	assert.equal(h.sup.snapshot()[0].restarts, 0, "never counted toward a crash loop");
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason], ["restarting", "hold-spent"]);
	assert.deepEqual(h.closeFields.at(-1).reason, "hold-spent");
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 1, "and waits out its backoff");
	h.t += RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.equal(h.calls.filter((c) => c[0] === "run").length, 2);
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason], ["running", "hold-spent"]);
});

test("an image that ends every keyless segment on a spent hold, all day: never a stored crash-loop, the backoff growing to its 300 s, shown hold-spent throughout (#1136)", async () => {
	const h = harness({ entries: modelBlock({ restart: { maxRestarts: 2, withinMinutes: 60 } }), money: true });
	h.openAnswer = () => ({ keyless: true, todayMicros: 4_000_000 });
	await h.sup.boot();
	const waits = [];
	for (let i = 0; i < 12; i++) {
		const was = h.t;
		h.handles.at(-1).finish(2, { event: "exit", code: 2, reason: "resident-hold-spent" });
		await flush();
		h.t += 1_000;
		await h.sup.tick();
		assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason], ["restarting", "hold-spent"], `exit ${i + 1}`);
		const runs = h.calls.filter((c) => c[0] === "run").length;
		while (h.calls.filter((c) => c[0] === "run").length === runs) {
			h.t += RESIDENT_TICK_MS;
			await h.sup.tick();
		}
		waits.push(h.t - was);
	}
	assert.ok(!h.calls.some((c) => c[0] === "set-paused"), "no crash-loop (nor any pause) is ever stored");
	assert.equal(h.sup.snapshot()[0].state, "running");
	assert.equal(h.sup.snapshot()[0].restarts, 0);
	assert.ok(waits.at(-1) >= RESIDENT_BACKOFF_MAX_MS && waits.at(-1) < RESIDENT_BACKOFF_MAX_MS + 2 * RESIDENT_TICK_MS, `the backoff grows to its ceiling: ${waits}`);
});

test("the status's day spend is null while no reservation or settlement of today has read it, never a guessed 0 (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	h.openAnswer = () => ({ refused: "budget-unreadable" });
	await h.sup.boot();
	assert.deepEqual([h.statusWrites.at(-1).state, h.statusWrites.at(-1).reason, h.statusWrites.at(-1).spend], ["refused", "budget-unreadable", { todayMicros: null, holdMicros: 4_000_000 }]);
	assert.deepEqual(residentStatusRow({ ...h.statusWrites.at(-1), host: "mini2" }).spend, { todayMicros: null, holdMicros: 4_000_000 }, "the row takes it");
	h.openAnswer = null;
	h.t += RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.deepEqual(h.statusWrites.at(-1).spend, { todayMicros: 1_500_000, holdMicros: 4_000_000 }, "a reservation read it");
});

test("keys are resolved again at every start, so a rotated key reaches the next container (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.handles.at(-1).finish(1, null, false);
	await flush();
	h.t += 1_000;
	await h.sup.tick();
	h.t += RESIDENT_BACKOFF_MIN_MS;
	await h.sup.tick();
	assert.deepEqual(h.runArgs.map((a) => a.keys.OPENROUTER_API_KEY), ["sk-test-start-1", "sk-test-start-2"]);
	assert.deepEqual(h.calls.filter((c) => c[0] === "spend-settle"), [["spend-settle", 1, false]], "a crash with no line settles unverified");
});

test("the walk floors a resident's held holds right after the acquire, before any start; one that fails is a refused start, asked again on the next tick (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	h.walkAnswer = { error: "ETIMEDOUT" };
	await h.sup.boot();
	assert.deepEqual(h.names(), ["lease-acquire", "spend-walk", "status"]);
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "budget-unreadable"]);
	h.walkAnswer = null;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(h.names().includes("run"), "started once the walk answered");
	const after = h.calls.length;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(!h.names(after).includes("spend-walk"), "once per lease");
});

test("a lost lease settles nothing (the next holder's walk floors it); the next holder settles a segment this host left open with no line (#1136)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.renewLost = true;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(!h.names().includes("spend-settle"), "the self-fence writes nothing");
	const next = harness({ entries: modelBlock(), money: true });
	next.segments = 4;
	next.openRecords[4] = { segment: 4, startedAt: new Date(T0 - 60_000).toISOString(), stoppedAt: null, hold: { day: "2026-11-29", seq: 3, reservedMicros: 900_000, settledMicros: null, basis: null, state: "held" } };
	next.settleAnswer = { settledMicros: 900_000, basis: "reservation", state: "settled-crashed", day: "2026-11-29", todayMicros: 900_000 };
	await next.sup.boot();
	assert.deepEqual(next.calls.find((c) => c[0] === "spend-settle"), ["spend-settle", 3, null]);
	assert.deepEqual(next.closeFields[0], { segment: 4, reason: "crashed", hold: { day: "2026-11-29", seq: 3, reservedMicros: 900_000, settledMicros: 900_000, basis: "reservation", state: "settled-crashed" } });
	assert.ok(next.names().indexOf("spend-settle") < next.names().indexOf("spend-walk"), "the record's own hold, then the walk");
	assert.ok(next.names().indexOf("spend-walk") < next.names().indexOf("run"));
});

test("the same process that lost the lease and takes it again settles from the signed line it kept, before the walk, and starts with its models (#1889)", async () => {
	const h = harness({ entries: modelBlock(), money: true });
	await h.sup.boot();
	h.renewLost = true;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.ok(!h.names().includes("spend-settle") && !h.names().includes("record-close"), "nothing is written without the lease");
	h.renewLost = false;
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	assert.deepEqual(h.calls.slice(from).filter((c) => ["spend-settle", "record-close", "spend-walk", "run"].includes(c[0])).map((c) => c.slice(0, 4)), [["spend-settle", 1, true], ["record-close", 1, "crashed", "verified"], ["spend-walk"], ["run", "triage", 2, nextUtcMidnight(T0)]]);
	assert.deepEqual(h.closeFields.at(-1).hold, { day: "2026-11-29", seq: 1, reservedMicros: 1_500_000, settledMicros: 400_000, basis: "per-call", state: "settled" });
	assert.equal(h.runArgs.at(-1).maxCostMicros, 1_500_000);
	// Settled once: the next loss settles its own segment, not this one again.
	h.renewLost = true;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	h.renewLost = false;
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
	assert.deepEqual(h.calls.filter((c) => c[0] === "spend-settle").map((c) => c[1]), [1, 2]);
});

test("a container that had ended by itself when the lease went settles from its own line too; one without a signed line is floored as before (#1889)", async () => {
	for (const [line, verified] of [[{ event: "exit", code: 1, reason: "x" }, true], [null, null]]) {
		const h = harness({ entries: modelBlock(), money: true });
		await h.sup.boot();
		h.handles.at(-1).finish(1, line);
		await flush();
		h.heldFor = false;
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
		h.heldFor = true;
		h.openRecords[1].hold = { day: "2026-11-29", seq: 1, reservedMicros: 1_500_000, settledMicros: null, basis: null, state: "held" };
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
		assert.deepEqual(h.calls.find((c) => c[0] === "spend-settle"), ["spend-settle", 1, verified]);
	}
});

test("a kept line whose settlement Valkey does not take starts nothing and floors nothing until it is asked again, and is given up after a minute of asking (#1889)", async () => {
	for (const answers of [3, Infinity]) {
		const h = harness({ entries: modelBlock(), money: true });
		await h.sup.boot();
		h.renewLost = true;
		h.t += RESIDENT_TICK_MS;
		await h.sup.tick();
		h.renewLost = false;
		h.settleAnswer = { settledMicros: null, basis: null, state: "held", day: "2026-11-29", todayMicros: null };
		const from = h.calls.length;
		let ticks = 0;
		while (!h.names(from).includes("spend-walk") && ticks < 30) {
			if (ticks === answers) h.settleAnswer = null;
			assert.ok(!h.names(from).includes("run"));
			ticks += 1;
			h.t += RESIDENT_TICK_MS;
			await h.sup.tick();
		}
		assert.equal(ticks, answers === 3 ? 4 : 12);
		assert.equal(h.closeFields.at(-1).hold?.settledMicros ?? null, answers === 3 ? 400_000 : null);
		assert.equal(h.logs.some(([event]) => event === "resident_unsettled_dropped"), answers !== 3);
		assert.ok(h.names(from).includes("run"), "and then it starts");
	}
});

/** Act on the harness `h` once, in the middle of its next call named `name`. */
const during = (h, name, act) => {
	const calls = h.calls;
	calls.push = (...rows) => {
		const n = Array.prototype.push.apply(calls, rows);
		if (rows[0][0] === name) {
			delete calls.push;
			act();
		}
		return n;
	};
};
/** One tick later. */
const nextTick = async (h) => {
	h.t += RESIDENT_TICK_MS;
	await h.sup.tick();
};

test("a start that loses its lease before its container ran gives its hold back once it holds the lease again, and starts with its models (#1889)", async () => {
	for (const [at, opened] of [["models-prepare", false], ["spend-open", false], ["egress-open", false], ["record-open", true]]) {
		const h = harness({ entries: modelBlock(), money: true });
		during(h, at, () => (h.heldFor = false));
		await h.sup.boot();
		assert.ok(!h.names().includes("run") && !h.names().includes("spend-release") && !h.names().includes("record-discard"), `${at}: nothing is written without the lease`);
		await nextTick(h);
		h.heldFor = true;
		const from = h.calls.length;
		await nextTick(h);
		const held = at !== "models-prepare";
		assert.deepEqual(h.names(from).filter((n) => ["spend-settle", "spend-release", "record-discard", "record-close", "spend-walk", "run"].includes(n)), [...(held ? ["spend-release"] : []), ...(opened ? ["record-discard"] : []), "spend-walk", "run"], at);
		assert.equal(h.runArgs.at(-1).maxCostMicros, 1_500_000);
	}
});

test("a kept line settles only behind a held lease: one that goes while the left container is stopped writes nothing, and one that goes during the settlement records nothing and settles no second time (#1889)", async () => {
	const lost = async () => {
		const h = harness({ entries: modelBlock(), money: true });
		await h.sup.boot();
		h.renewLost = true;
		await nextTick(h);
		h.renewLost = false;
		return h;
	};
	const h = await lost();
	h.listed = [{ container: "pi-resident-triage", name: "triage" }];
	during(h, "stop", () => (h.heldFor = false));
	await nextTick(h);
	assert.ok(h.names().filter((n) => n === "stop").length === 2 && !h.names().includes("spend-settle"));
	h.listed = [];
	await nextTick(h);
	h.heldFor = true;
	await nextTick(h);
	assert.deepEqual(h.calls.filter((c) => c[0] === "spend-settle"), [["spend-settle", 1, true]], "and it is still there for the next lease");

	const g = await lost();
	g.openRecords[1].hold = { day: "2026-11-29", seq: 1, reservedMicros: 1_500_000, settledMicros: null, basis: null, state: "held" };
	during(g, "spend-settle", () => (g.heldFor = false));
	await nextTick(g);
	assert.ok(!g.names().includes("record-close") && g.names().filter((n) => n === "run").length === 1);
	await nextTick(g);
	g.heldFor = true;
	await nextTick(g);
	assert.deepEqual(g.calls.filter((c) => c[0] === "spend-settle").map((c) => c[2]), [true, null], "what is left is the record alone, and its hold moved already");
});

test("a container that ended while its lease was in doubt keeps its line too, whether the lease was gone before its settlement or went during it, and it settles before the next start (#1889)", async () => {
	for (const [at, settles] of [["egress-close", 1], ["spend-settle", 2]]) {
		const h = harness({ entries: modelBlock(), money: true });
		await h.sup.boot();
		h.handles.at(-1).finish(1, { event: "exit", code: 1, reason: "x" });
		await flush();
		during(h, at, () => {
			h.heldFor = false;
			h.settleAnswer = { settledMicros: null, basis: null, state: "held", day: "2026-11-29", todayMicros: null };
		});
		await nextTick(h);
		h.settleAnswer = null;
		// A renew that was under way is answered after all: the same lease, with no new acquire.
		h.heldFor = true;
		for (let i = 0; i < 4; i += 1) await nextTick(h);
		const money = h.calls.filter((c) => ["spend-settle", "spend-open"].includes(c[0])).map((c) => c[0]);
		assert.deepEqual(money, ["spend-open", ...Array(settles).fill("spend-settle"), "spend-open"], at);
		assert.ok(h.calls.filter((c) => c[0] === "spend-settle").every((c) => c[1] === 1 && c[2] === true), at);
	}
});

test("a planned end whose lease was in doubt for a moment settles its line before the next container starts, and that container is left alone (#1889)", async () => {
	for (const at of ["entry-changed", "segment-end"]) {
		const h = harness({ entries: modelBlock(), money: true });
		await h.sup.boot();
		// The lease is in doubt once, as the network goes: a renew that was under way is answered before the step is over.
		let doubts = 1;
		during(h, "egress-close", () => Object.defineProperty(h, "heldFor", { get: () => doubts-- <= 0 }));
		if (at === "entry-changed") h.entries = modelBlock({ memory: "2g" });
		else h.t = nextUtcMidnight(T0);
		for (let i = 0; i < 4; i += 1) {
			await nextTick(h);
			h.listed = h.names().filter((n) => n === "run").length > 1 ? [{ container: "pi-resident-triage", name: "triage" }] : [];
		}
		assert.deepEqual(h.calls.filter((c) => ["spend-settle", "spend-open", "run"].includes(c[0])).map((c) => c[0]), ["spend-open", "run", "spend-settle", "spend-open", "run"], at);
		assert.equal(h.names().filter((n) => n === "stop").length, 1, `${at}: only the first container was stopped`);
		assert.equal(h.sup.snapshot()[0].state, "running");
	}
});

// ── the writer side (issue #1136): a renewable forge token through the drop, withdrawn before every stop ───────────────

/** A writer entry: the operator's renewable profile, no heartbeat (so a test may move the clock an hour). */
const writerBlock = (over = {}) => block({ forge: { profile: "acme-labeler-app", host: "github.com" }, heartbeat: false, ...over });
const tokenOf = (n) => `ghs_issued_${n}_0123456789`;
/** What the drop says of the forge token right now: the token, null once withdrawn, or "absent" with no drop. */
const dropForge = (h) => {
	try {
		return JSON.parse(fs.readFileSync(join(h.residentsDir, "triage", "credentials", "current.json"), "utf8")).forge;
	} catch {
		return "absent";
	}
};
/**
 * A REAL credentials seam (`makeResidentCredentials`) over fakes writing into the harness's log: the resolver
 * (`resolve`, answering a fresh hour-long token by default), the revocation (`revoke`, with what the drop said at that
 * moment) and the audit rows.
 */
const writerSeam = ({ reply = null, resolveSecrets = null } = {}) => (h) => {
	h.tokensIssued = 0;
	h.refreshTicks = [];
	return makeResidentCredentials({
		residentsDir: h.residentsDir,
		profiles: { "acme-labeler-app": "/opt/resolvers/acme" },
		resolveSecrets,
		spawnFn: (path, args) => {
			h.calls.push(["resolve", args[0]]);
			const child = new EventEmitter();
			child.stdout = new EventEmitter();
			child.stderr = new EventEmitter();
			child.kill = () => {};
			const out = reply ? reply(h) : { stdout: JSON.stringify({ token: tokenOf(++h.tokensIssued), expiresAt: new Date(h.t + 60 * 60_000).toISOString() }) };
			setImmediate(() => {
				if (out.stdout) child.stdout.emit("data", Buffer.from(out.stdout));
				child.emit("close", out.code ?? 0);
			});
			return child;
		},
		realExecutablePath: (p) => p,
		revoke: async (token) => (h.calls.push(["revoke", token, dropForge(h)]), { ok: true, status: 204 }),
		audit: { append: (row) => h.calls.push(["audit", row.event, row.reason ?? row.kind ?? null]) },
		host: "mini2",
		now: () => h.t,
		timers: { setInterval: (fn) => (h.refreshTicks.push(fn), h.refreshTicks.length), clearInterval: () => {} },
		revokeBoundMs: 500,
	});
};

test("a writer's start: its venue checked, then its token from the renewable profile and its drop folder, before the network; the container gets the token, and its renewals are armed (#1136)", async () => {
	const h = harness({ entries: writerBlock(), credentials: writerSeam() });
	await h.sup.boot();
	assert.deepEqual(h.names(), ["lease-acquire", "pre-start", "egress-ready", "budget-fits", "budget-refresh", "options", "resolve", "egress-open", "record-open", "audit", "run", "status"]);
	assert.deepEqual(h.calls.find((c) => c[0] === "resolve"), ["resolve", "triage"], "the resident's name is the resolver's one argument");
	assert.equal(h.runArgs[0].forgeToken, tokenOf(1));
	assert.equal(h.runArgs[0].maxCostMicros, 0, "a writer holds no model key and no cap above 0");
	assert.deepEqual(h.recordFields[0].credentials, ["acme-labeler-app"], "the record names the profile, never the token");
	assert.deepEqual(h.statusWrites.at(-1).credentials, ["acme-labeler-app"]);
	assert.equal(h.refreshTicks.length, 1, "the drop is armed for the container's life, with no activity channel");
	assert.equal(fs.statSync(join(h.residentsDir, "triage", "credentials")).mode & 0o777, 0o700);
});

test("a writer's pages are read with every secret its container was handed: its forge token and its file secrets, beside no model key, so what it writes into /pages is cleaned of them (#1162)", async () => {
	const resolveSecrets = async () => ({ ok: true, secrets: {}, secretFiles: { DEPLOY_KEY: "deploy-key-bytes-0123456789" } });
	const h = harness({ entries: writerBlock({ pages: {}, secretFiles: { DEPLOY_KEY: "op://ci/deploy" } }), credentials: writerSeam({ resolveSecrets }), pages: true });
	await h.sup.boot();
	assert.equal(h.sup.snapshot()[0].state, "running");
	h.t += 60_000;
	await h.sup.tick();
	const reads = h.calls.filter((c) => c[0] === "pages-read");
	assert.equal(reads.length, 1);
	assert.deepEqual([...reads[0][2]].sort(), ["deploy-key-bytes-0123456789", tokenOf(1)], "the token and the file secret's value");
});

test("every stop path withdraws a writer's token FIRST: the drop says forge null, then the token is revoked, and only then is the container stopped (#1136)", async () => {
	const paths = {
		paused: async (h) => {
			h.pauses.triage = { by: "cli@mini2", at: "2026-11-30T12:00:05.000Z", kind: "person" };
			await h.sup.tick();
		},
		"kill-switch": async (h) => {
			h.kill = true;
			await h.sup.tick();
		},
		"entry-changed": async (h) => {
			h.entries = writerBlock({ purpose: "label issues, narrower" });
			await h.sup.tick();
		},
		"worker-stop": async (h) => {
			await h.sup.stop();
		},
		"lease-lost": async (h) => {
			h.heldFor = false;
			await h.sup.tick();
		},
	};
	for (const [path, act] of Object.entries(paths)) {
		const h = harness({ entries: writerBlock(), credentials: writerSeam() });
		await h.sup.boot();
		const from = h.calls.length;
		h.t += RESIDENT_TICK_MS;
		await act(h);
		const after = h.calls.slice(from);
		const revoke = after.findIndex((c) => c[0] === "revoke");
		const stop = after.findIndex((c) => c[0] === "stop");
		assert.ok(revoke >= 0 && stop >= 0, `${path}: withdrawn and stopped`);
		assert.ok(revoke < stop, `${path}: the revocation comes before the container's stop`);
		assert.deepEqual(after[revoke], ["revoke", tokenOf(1), null], `${path}: the drop already said forge null when the token was revoked with itself`);
		assert.ok(after.slice(0, stop).some((c) => c[0] === "audit" && c[1] === "withdrawal" && c[2] === "revoked"), `${path}: the withdrawal is audited before the stop`);
		if (path !== "entry-changed") assert.equal(fs.existsSync(join(h.residentsDir, "triage", "credentials")), false, `${path}: the drop folder goes once the container is gone`);
		else assert.equal(h.runArgs.at(-1).forgeToken, tokenOf(2), "a changed entry starts again with a new token");
	}
});

test("a writer whose token could not be renewed before it ran out is stopped, withdrawn first, and refused credential-expired: no restart counted (#1136)", async () => {
	const h = harness({ entries: writerBlock(), credentials: writerSeam({ reply: (h) => (h.tokensIssued++ === 0 ? { stdout: JSON.stringify({ token: tokenOf(1), expiresAt: new Date(h.t + 60 * 60_000).toISOString() }) } : { code: 1 }) }) });
	await h.sup.boot();
	// The refresher's own check, at the stop margin with nothing newer delivered: its expiry is the supervisor's stop.
	h.t = T0 + 60 * 60_000 - CREDENTIAL_STOP_BEFORE_MS;
	h.refreshTicks[0]();
	const from = h.calls.length;
	await h.sup.tick();
	const after = h.calls.slice(from);
	assert.ok(after.findIndex((c) => c[0] === "revoke") < after.findIndex((c) => c[0] === "stop"));
	assert.deepEqual(after.find((c) => c[0] === "record-close").slice(2), ["credential-expired", "verified"]);
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "credential-expired"]);
	assert.equal(h.sup.snapshot()[0].restarts, 0, "a token that ran out is no crash");
	assert.ok(!after.some((c) => c[0] === "set-paused"), "and never a crash loop");
	// After the refusal's backoff a start asks the resolver again; while it cannot answer, the start is refused by it.
	h.t += 5_000;
	await h.sup.tick();
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "forge-resolver-unreachable"]);
	assert.equal(h.sup.snapshot()[0].restarts, 0);
});

test("a writer's start given up after its token (the network could not be made) withdraws and revokes that token; a writer with no credentials seam is credentials-not-built (#1136)", async () => {
	const h = harness({ entries: writerBlock(), credentials: writerSeam() });
	h.egressOpenFails = true;
	await h.sup.boot();
	assert.deepEqual(h.calls.at(-1), ["status", "refused", "egress-not-ready"]);
	assert.ok(!h.names().includes("run"));
	assert.ok(h.calls.some((c) => c[0] === "revoke" && c[1] === tokenOf(1)), "the token taken for a start that did not happen is revoked");
	assert.equal(fs.existsSync(join(h.residentsDir, "triage", "credentials")), false);
	const unwired = harness({ entries: writerBlock() });
	await unwired.sup.boot();
	assert.deepEqual(unwired.calls.at(-1), ["status", "refused", "credentials-not-built"]);
	assert.ok(!unwired.names().includes("egress-open"));
});

test("the boot sweep withdraws a crashed worker's writer first: the drop on disk becomes forge null and its token is revoked before the container's stop (#1136)", async () => {
	const h = harness({ entries: writerBlock(), credentials: writerSeam() });
	const dir = join(h.residentsDir, "triage", "credentials");
	fs.mkdirSync(dir, { recursive: true });
	fs.writeFileSync(join(dir, "current.json"), `${JSON.stringify({ v: 1, seq: 2, forge: { token: "ghs_left_by_a_crash_0123" }, subscriptions: [] })}\n`);
	h.listed = [{ container: "pi-resident-triage", name: "triage" }];
	await h.sup.boot();
	const revoke = h.calls.findIndex((c) => c[0] === "revoke" && c[1] === "ghs_left_by_a_crash_0123");
	const stop = h.calls.findIndex((c) => c[0] === "stop" && c[1] === "pi-resident-triage");
	assert.ok(revoke >= 0 && revoke < stop, "withdrawn before the orphan is stopped");
	assert.equal(h.calls[revoke][2], null, "the drop said forge null, at seq 3, before the revocation");
	assert.ok(h.calls.some((c) => c[0] === "audit" && c[1] === "withdrawal" && c[2] === "revoked"));
	assert.equal(h.runArgs.at(-1).forgeToken, tokenOf(1), "and the resident then starts with a token of its own");
});

test("an image-capability refusal is logged once per run, naming the capability tokens the image lacks and no text; a start that then succeeds says it no more (#1266)", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.8.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const docker = (stdout) => (cmd, args, opts) => {
		const child = new EventEmitter();
		if (opts?.stdio?.[1] === "pipe") {
			const out = new EventEmitter();
			out.setEncoding = () => {};
			child.stdout = out;
			queueMicrotask(() => out.emit("data", stdout));
		}
		queueMicrotask(() => child.emit("close", 0));
		return child;
	};
	let caps = "resident,exitAuth";
	const h = harness({ entries: block({ heartbeat: false, pages: {}, messages: { people: true } }) });
	// The worker's own reading (start.mjs `residentImageRefusal`): the reason, and for image-capability the tokens it lacks.
	h.options = async (entry) => {
		const job = { image: entry.image, resident: entry };
		const pre = await makeImagePreflight({ image: "pi-job:v", spawnFn: docker(label(caps)) })(job);
		return pre.ok ? { user: null, relabel: false, cgroupParent: "piresident.slice" } : { refused: "image-capability", missing: missingCapabilities(job, declaredCapabilities(pre)) };
	};
	await h.sup.boot();
	const said = () => h.logs.filter(([event]) => event === "resident_start_refused");
	assert.deepEqual(said(), [["resident_start_refused", { name: "triage", reason: "image-capability", missing: ["residentMessages"] }]]);
	h.t += RESIDENT_REFUSAL_BACKOFF_MAX_MS;
	await h.sup.tick();
	assert.equal(said().length, 1, "the same refusal again is not said again");
	caps = "resident,exitAuth,residentMessages";
	h.t += RESIDENT_REFUSAL_BACKOFF_MAX_MS;
	await h.sup.tick();
	assert.equal(h.statusWrites.at(-1).state, "running");
	assert.deepEqual(missingCapabilities({ resident: { messages: { people: true } } }, ["resident"]), ["exitAuth", "residentMessages"], "every token it lacks, in the table's order");
	assert.equal(said().length, 1);
});

test("the image check end to end through the supervisor: a writer needs credentialRefresh, and secretFiles for its file secrets, before any token is taken (#1136)", async () => {
	const label = (caps) => `sha256:abc${FIELD_SEP}1.7.0${FIELD_SEP}github${FIELD_SEP}${caps}\n`;
	const docker = (stdout) => (cmd, args, opts) => {
		const child = new EventEmitter();
		if (opts?.stdio?.[1] === "pipe") {
			const out = new EventEmitter();
			out.setEncoding = () => {};
			child.stdout = out;
			queueMicrotask(() => out.emit("data", stdout));
		}
		queueMicrotask(() => child.emit("close", 0));
		return child;
	};
	const files = { DEPLOY_KEY: "op://ci/deploy" };
	const resolveSecrets = async () => ({ ok: true, secrets: {}, secretFiles: { DEPLOY_KEY: "key bytes" } });
	const cases = [
		["resident,exitAuth", writerBlock(), "image-capability"],
		["resident,exitAuth,credentialRefresh", writerBlock(), null],
		["resident,exitAuth,credentialRefresh", writerBlock({ secretFiles: files }), "image-capability"],
		["resident,exitAuth,credentialRefresh,secretFiles", writerBlock({ secretFiles: files }), null],
		["resident,exitAuth", block(), null],
	];
	for (const [caps, entries, refused] of cases) {
		const h = harness({ entries, credentials: writerSeam({ resolveSecrets }) });
		const preflight = makeImagePreflight({ image: "pi-job:v", spawnFn: docker(label(caps)) });
		// The worker's own reading of the image check (start.mjs `residentImageReason`): ok, or the resident's refusal.
		h.options = async (entry) => ((await preflight({ image: entry.image, resident: entry })).ok ? { user: null, relabel: false, cgroupParent: "piresident.slice" } : { refused: "image-capability" });
		await h.sup.boot();
		if (refused) {
			assert.deepEqual(h.calls.at(-1), ["status", "refused", refused], caps);
			assert.ok(!h.names().includes("resolve"), `${caps}: no token is taken for an image that could not renew it`);
		} else {
			assert.deepEqual(h.calls.at(-1), ["status", "running", null], caps);
		}
	}
});

test("the Assistant: its relay attached once its container runs, and its token withdrawn at the head of its stop; another resident's stop never touches it (#1191)", async () => {
	const chatEntry = { purpose: "the Assistant", image: IMAGE, command: "/fleet-chat", folder: "/srv/fleet-chat", worker: "mini2", venue: "local", models: ["anthropic/claude-sonnet-5-5"], dayHoldUsd: "4", secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, console: true, heartbeat: false };
	const h = harness({ entries: validateResidents({ "fleet-chat": chatEntry }, "triggers.json"), money: true, chat: true });
	await h.sup.boot();
	const attach = h.calls.find((c) => c[0] === "chat-attach");
	assert.ok(attach, h.names().join(","));
	assert.deepEqual([attach[1], attach[3]], ["fleet-chat", true], "attached with the container's channel");
	assert.ok(h.calls.findIndex((c) => c[0] === "run" && c[1] === "fleet-chat") < h.calls.indexOf(attach), "after its container runs");
	// Its own stop: its token first, before its container stops.
	h.pauses["fleet-chat"] = { by: "ops", at: new Date(h.t).toISOString(), kind: "person" };
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	const names = h.names(from);
	assert.ok(names.includes("chat-withdraw"), names.join(","));
	assert.ok(names.indexOf("chat-withdraw") < names.indexOf("stop"), "withdrawn before its container stops");
	// Another resident's start and stop, with the relay present: never attached, never withdrawn.
	const o = harness({ chat: true });
	await o.sup.boot();
	o.pauses.triage = { by: "ops", at: new Date(o.t).toISOString(), kind: "person" };
	o.t += RESIDENT_TICK_MS;
	await o.sup.tick();
	assert.ok(o.names().includes("stop"));
	assert.ok(!o.names().includes("chat-attach") && !o.names().includes("chat-withdraw"), "another resident's never touch the Assistant's token");
});

test("an edit that takes console off the running Assistant still withdraws what its start made: judged by the attach, not the new entry (#1191)", async () => {
	const chatEntry = { purpose: "the Assistant", image: IMAGE, command: "/fleet-chat", folder: "/srv/fleet-chat", worker: "mini2", venue: "local", models: ["anthropic/claude-sonnet-5-5"], dayHoldUsd: "4", secrets: { ANTHROPIC_API_KEY: "op://vault/anthropic" }, console: true, heartbeat: false };
	const h = harness({ entries: validateResidents({ "fleet-chat": chatEntry }, "triggers.json"), money: true, chat: true });
	await h.sup.boot();
	assert.ok(h.names().includes("chat-attach"));
	const { console: _gone, ...plain } = chatEntry;
	h.entries = validateResidents({ "fleet-chat": { ...plain, command: "/something-else" } }, "triggers.json");
	h.t += RESIDENT_TICK_MS;
	const from = h.calls.length;
	await h.sup.tick();
	const names = h.names(from);
	assert.ok(names.includes("chat-withdraw"), names.join(","));
	assert.ok(names.indexOf("chat-withdraw") < names.indexOf("stop"), "first, as every stop of the Assistant");
});

// ── Issue #1218: a model side on a ChatGPT or Claude subscription ────────────────────────────────────────────────────────

const SNAPSHOT = { provider: "anthropic", connectionId: "claude-main", adapter: "pi-anthropic-oauth@0.3.11", generation: 3, expiresAt: T0 + 3_600_000, deadlineAt: T0 + 1_800_000, root: "/opt/pi-global/packages/pi-anthropic-oauth-0.3.11", digest: "a".repeat(64), env: { ANTHROPIC_OAUTH_TOKEN: "sk-ant-oat-lease-1" }, notional: true };
const subscriptionSeam = ({ check = null, prepare = null } = {}) => (h) => ({
	async check(job) {
		h.calls.push(["sub-check", job.kind, job.provider, job.model]);
		return check ? check(job) : { ok: true, managed: [{ provider: "anthropic", extraUsageCreditMicros: 0 }] };
	},
	async prepare(job, opts) {
		h.calls.push(["sub-prepare", opts.renewable, opts.trial, opts.deadlineAt - h.t, job.maxCostMicros]);
		return prepare ? prepare(job, opts) : { ok: true, snapshots: [SNAPSHOT] };
	},
	async extend() {
		return null;
	},
	adapterHostRoot: (root) => `/srv/pi-global/${root.slice("/opt/pi-global/".length)}`,
});
const modelCredentials = (h) => ({
	prepareModel: (entry, { snapshots }) => (h.calls.push(["cred-prepare-model", entry.name, snapshots.length]), { dir: "/tmp/creds" }),
	armModel: (name, opts) => (h.calls.push(["cred-arm-model", name, typeof opts.extend]), true),
	remove: (name) => h.calls.push(["cred-remove", name]),
	withdraw: async () => h.calls.push(["cred-withdraw"]),
});

test("a subscription session: judged before the hold, a notional one reserves no dollar window, a renewable lease without a trial, its drop, its adapter's folder, and renewals armed (#1218)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam() });
	await h.sup.boot();
	const names = h.calls.map((c) => c[0]);
	assert.ok(names.indexOf("sub-check") < names.indexOf("spend-open"), "judged before anything is reserved");
	assert.deepEqual(h.calls.find((c) => c[0] === "sub-check"), ["sub-check", "resident", "anthropic", "claude-sonnet-5-5"]);
	assert.deepEqual(h.calls.find((c) => c[0] === "spend-open").slice(2), ["notional"], "a notional session's allowance is held in no dollar window");
	assert.deepEqual(h.calls.find((c) => c[0] === "sub-prepare"), ["sub-prepare", true, false, 30 * 60_000, 1_500_000], "renewable, never a retest trial, 30 minutes, its cap the allowance");
	assert.ok(names.indexOf("spend-open") < names.indexOf("sub-prepare"), "leased behind the hold");
	assert.deepEqual(h.calls.find((c) => c[0] === "cred-prepare-model"), ["cred-prepare-model", "triage", 1]);
	const run = h.runArgs.at(-1);
	assert.deepEqual(run.subscription, { snapshots: [SNAPSHOT], adapters: [{ host: "/srv/pi-global/packages/pi-anthropic-oauth-0.3.11", container: SNAPSHOT.root }], allowanceMicros: 1_500_000 });
	assert.deepEqual(h.calls.find((c) => c[0] === "cred-arm-model"), ["cred-arm-model", "triage", "function"]);
	assert.equal(h.sup.snapshot()[0].state, "running");
	// Its status says what it signs in with, for doctor and the console's Model login row.
	assert.deepEqual(h.statusWrites.at(-1).login, { providers: ["anthropic"], notional: true });
});

test("a session on a Google AI Ultra plan holds its day as its allowance, as a ChatGPT or Claude one does: its runner counts the plan's calls against it at the Gemini API list price (#1397)", async () => {
	const plan = { ...SNAPSHOT, provider: "google-ai-ultra", connectionId: "ultra", adapter: "google-ai-ultra", root: undefined, env: { PI_DISPATCH_GOOGLE_AI_ULTRA_TOKEN: "ya29.lease-1-google-access" } };
	delete plan.root;
	const seam = subscriptionSeam({ check: () => ({ ok: true, managed: [{ provider: "google-ai-ultra", extraUsageCreditMicros: null }] }), prepare: () => ({ ok: true, snapshots: [plan] }) });
	// The harness's model seam names its own session model; what is judged here is the lease of a plan snapshot.
	const h = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: seam });
	await h.sup.boot();
	assert.deepEqual(h.calls.find((c) => c[0] === "spend-open").slice(2), ["notional"], "held in no dollar window");
	const run = h.runArgs.at(-1);
	assert.deepEqual([run.subscription.snapshots, run.subscription.adapters, run.subscription.allowanceMicros, run.maxCostMicros], [[plan], [], 1_500_000, 1_500_000], "the day hold's rest is its allowance");
	assert.deepEqual(h.statusWrites.at(-1).login, { providers: ["google-ai-ultra"], notional: true });
	assert.equal(h.sup.snapshot()[0].state, "running");
});

test("no resident ever spends its plan's included credit, a day's dollars or not: the job its supervisor builds is refused by its kind (issue #1606)", async () => {
	const asked = [];
	const seam = subscriptionSeam({ check: (job) => { asked.push(job); return { ok: true, managed: [{ provider: "anthropic", connectionId: "work", extraUsageCreditMicros: 0 }] }; }, prepare: (job) => { asked.push(job); return { ok: true, snapshots: [SNAPSHOT] }; } });
	const h = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: seam });
	await h.sup.boot();
	assert.equal(asked.length, 2);
	const open = { provider: "anthropic", routes: [{ provider: "anthropic" }], credit: { usedBy: "every" }, key: "ok", view: { amount: 20_000_000, left: 20_000_000, before: 0, sure: null, closed: null, end: T0 } };
	for (const job of asked) {
		const paid = { ...job, maxCostUsd: "1", maxCostMicros: 1_000_000 };
		assert.equal(creditVerdict({ ...open, job: { ...paid, kind: "github" } }).ok, true, "a job with the same limit could");
		assert.equal(creditVerdict({ ...open, job: paid }).why, "not-for-this-work");
	}
});

test("a resident's lease is taken of the login its check admitted, whatever its host's default does behind the hold (issue #1605)", async () => {
	const asked = [];
	const seam = (login) => subscriptionSeam({
		check: (job) => { asked.push(["check", job.logins ?? null]); return { ok: true, managed: [{ provider: "anthropic", connectionId: login, extraUsageCreditMicros: 0 }] }; },
		prepare: (job) => { asked.push(["prepare", job.logins ?? null]); return { ok: true, snapshots: [SNAPSHOT] }; },
	});
	const h = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: seam("work") });
	await h.sup.boot();
	assert.equal(h.sup.snapshot()[0].state, "running");
	assert.deepEqual(asked, [["check", null], ["prepare", { anthropic: "work" }]]);
});

test("a resident runs on the logins its entry names, then its project's, and never on a key where it was given one (issue #1605)", async () => {
	const seen = [];
	const seam = subscriptionSeam({ check: (job) => { seen.push(job.logins ?? null); return { ok: true, managed: [{ provider: "anthropic", connectionId: "two", extraUsageCreditMicros: 0 }] }; } });
	const projectChoice = (id) => (id === "shop" ? { logins: { anthropic: "shops", openai: "shops-openai" } } : null);
	for (const [over, want] of [[{}, null], [{ project: "shop" }, { anthropic: "shops", openai: "shops-openai" }], [{ project: "shop", logins: { anthropic: "own" } }, { anthropic: "own", openai: "shops-openai" }], [{ project: "gone", logins: { anthropic: "own" } }, { anthropic: "own" }]]) {
		const h = harness({ entries: modelBlock({ heartbeat: false, ...over }), money: true, credentials: modelCredentials, subscriptions: seam, projectChoice });
		await h.sup.boot();
		assert.deepEqual(seen.pop(), want, JSON.stringify(over));
	}
	// A host with no logins at all: its key pays only where nobody chose one.
	const bare = async (over) => {
		const h = harness({ entries: modelBlock({ heartbeat: false, ...over }), money: true, credentials: modelCredentials, projectChoice });
		await h.sup.boot();
		return [h.runArgs.length, h.sup.snapshot()[0].reason ?? null];
	};
	assert.equal((await bare({}))[0], 1);
	assert.deepEqual(await bare({ logins: { anthropic: "own" } }), [0, "auth-connection-missing"]);
	assert.deepEqual(await bare({ project: "shop" }), [0, "auth-connection-missing"]);
	assert.equal((await bare({ logins: { openai: "x" } }))[0], 1, "a login of a provider it does not call");
});

test("#1226's read: a check that found no paid extra usage, then a lease that bills (extra usage came on between them), holds the day again through the dollar windows before it runs (#1218)", async () => {
	const h = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ prepare: () => ({ ok: true, snapshots: [{ ...SNAPSHOT, notional: undefined }] }) }) });
	await h.sup.boot();
	const opens = h.calls.filter((c) => c[0] === "spend-open").map((c) => c.slice(2));
	assert.deepEqual(opens, [["notional"], []], "first held in no window, then again through the windows");
	assert.ok(h.calls.some((c) => c[0] === "spend-release"), "the notional hold given back first");
	assert.ok(h.logs.some(([event]) => event === "resident_subscription_billing_changed"));
	assert.equal(h.runArgs.at(-1).subscription.allowanceMicros, null, "no allowance: its calls count against the cap and the windows");
	assert.equal(h.sup.snapshot()[0].state, "running");
});

test("a subscription session waits for a quota or reserve reset with nothing reserved, refuses by the subscription's own reason, and gives its hold back when the lease is refused (#1218)", async () => {
	const waiting = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ check: () => ({ ok: false, managed: true, wait: "subscription-quota", until: T0 + 3_600_000 }) }) });
	await waiting.sup.boot();
	assert.deepEqual([waiting.sup.snapshot()[0].state, waiting.sup.snapshot()[0].reason], ["restarting", "subscription-quota"], "a wait, never a refusal");
	assert.ok(!waiting.calls.some((c) => c[0] === "spend-open"), "nothing reserved while it waits");
	assert.ok(waiting.logs.some(([event, f]) => event === "resident_subscription_wait" && f.until === T0 + 3_600_000));
	const refused = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ check: () => ({ ok: false, managed: true, reason: "auth-reauth-required" }) }) });
	await refused.sup.boot();
	assert.deepEqual([refused.sup.snapshot()[0].state, refused.sup.snapshot()[0].reason], ["refused", "auth-reauth-required"]);
	const owner = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ check: () => ({ ok: false, managed: true, wait: "subscription-owner", until: T0 + 60_000 }) }) });
	await owner.sup.boot();
	assert.equal(owner.sup.snapshot()[0].reason, "auth-owner-host", "a connection another host owns is a refusal for a resident pinned to its worker");
	const lease = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ prepare: () => ({ ok: false, managed: true, reason: "auth-binding-changed" }) }) });
	await lease.sup.boot();
	assert.deepEqual([lease.sup.snapshot()[0].state, lease.sup.snapshot()[0].reason], ["refused", "auth-binding-changed"]);
	assert.ok(lease.calls.some((c) => c[0] === "spend-release"), "the hold given back");
	assert.ok(!lease.calls.some((c) => c[0] === "run"));
	// A paid connection (extra usage on): its hold goes through the dollar windows as a key's does.
	const paid = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ check: () => ({ ok: true, managed: [{ provider: "anthropic", extraUsageCreditMicros: 5_000_000 }] }), prepare: () => ({ ok: true, snapshots: [{ ...SNAPSHOT, notional: undefined }] }) }) });
	await paid.sup.boot();
	assert.deepEqual(paid.calls.find((c) => c[0] === "spend-open").slice(2), []);
	assert.equal(paid.runArgs.at(-1).subscription.allowanceMicros, null, "no allowance: its calls count against the cap");
	assert.deepEqual(paid.statusWrites.at(-1).login, { providers: ["anthropic"], notional: false });
	// Nothing bound: the key path, as before.
	const keys = harness({ entries: modelBlock({ heartbeat: false }), money: true, credentials: modelCredentials, subscriptions: subscriptionSeam({ check: () => ({ ok: true, managed: [] }) }) });
	await keys.sup.boot();
	assert.equal(keys.runArgs.at(-1).subscription, undefined);
	assert.ok(!keys.calls.some((c) => c[0] === "sub-prepare"));
});
