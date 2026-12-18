// Issue #1508 (REQ-WORKING-MARKER, DES-WORKING-MARKER): the issue's working marker. The processor asks for it on as the
// container starts and off when the run ends; the adapter (working-label.mjs) writes it, issues only, never throwing, and
// keeps it while another job of the issue runs.
import assert from "node:assert/strict";
import { test } from "node:test";
import { runJob } from "../src/processor.mjs";
import { WORKING_LABEL } from "../src/parked.mjs";
import { carriesWorkingLabel, forgeStatusOf, makeWorkingLabel, MARKER_CASE_INSENSITIVE_FORGES } from "../src/working-label.mjs";
import { TASK_DRAFT_KIND } from "../src/task-draft-ref.mjs";

function fakeRedis() {
	let n = 0;
	const redis = { incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, ++n);
	redis.decr = async () => --n;
	redis.expire = async () => {};
	redis.get = async () => null;
	return redis;
}

/** The processor's deps with every call in one ordered list, the marker's included. */
function deps(overrides = {}) {
	const calls = [];
	const base = {
		redis: fakeRedis(),
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		mintToken: async () => (calls.push("mint"), "tok"),
		isDefaultBranchProtected: async () => true,
		prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => (calls.push("run-container"), { code: 0, aborted: false }),
		collectChain: async () => ({ enqueued: 0, refused: 0 }),
		cleanup: async () => {},
		comment: async () => {},
		// An add the forge took answers true, as the adapter does.
		workingLabel: async (_job, on, { queueJobId, ran }) => (calls.push(`working:${on}:${queueJobId}${on ? "" : `:${ran}`}`), on ? true : false),
		queueJobId: "41",
		now: new Date("2026-07-16T10:00:00Z"),
	};
	return { deps: { ...base, ...overrides }, calls };
}

const issueJob = { kind: "github", repo: "acme/web", provider: "anthropic", model: "m", maxTurns: 20, target: { type: "issue", number: 12 } };

test("the marker goes on just before the container and comes off after the run, with the job's queue id", async () => {
	const { deps: d, calls } = deps();
	const r = await runJob(issueJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(calls.filter((c) => c !== "mint"), ["working:true:41", "run-container", "working:false:41:true"]);
});

test("it comes off on every way a run that started ends: a refusal after the start, a cancel, an infrastructure retry", async () => {
	for (const [name, exit, rejects] of [
		["policy exit", { code: 2, aborted: false, turns: 1, tokens: null }, false],
		["cancel", { code: null, aborted: true, abortReason: "operator-cancel", turns: 1, tokens: null }, false],
		["infrastructure exit", { code: 1, aborted: false, turns: 1, tokens: null }, true],
	]) {
		const { deps: d, calls } = deps({ runContainer: async () => (calls.push("run-container"), exit) });
		if (rejects) await assert.rejects(() => runJob(issueJob, d), undefined, name);
		else await runJob(issueJob, d);
		assert.deepEqual(calls.filter((c) => c.startsWith("working") || c === "run-container"), ["working:true:41", "run-container", "working:false:41:true"], name);
	}
});

test("a job refused before its container never puts it on, and still asks for it off as it ends", async () => {
	// Over the day's job cap: refused at the reserve, before the container.
	const { deps: d, calls } = deps({ caps: { day: 0, week: null, month: null } });
	const r = await runJob(issueJob, d);
	assert.notEqual(r.outcome, "completed");
	assert.equal(calls.includes("run-container"), false);
	assert.deepEqual(calls.filter((c) => c.startsWith("working")), ["working:false:41:false"], "the last job of the issue to end takes it off, a refused one too");
});

test("a throw before the container (a hold or a retry the pickup waits out) asks nothing of the marker", async () => {
	const { InfraRetry } = await import("../src/processor.mjs");
	const { deps: d, calls } = deps({ prepareWorkspace: async () => { throw new InfraRetry("clone failed", { reason: "container-never-started" }); } });
	await assert.rejects(() => runJob(issueJob, d));
	assert.deepEqual(calls.filter((c) => c.startsWith("working")), []);
});

test("a park puts the parked marker on, then the working one comes off", async () => {
	const order = [];
	const { deps: d } = deps({
		prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }),
		promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1 }),
		parkedLabel: async (_j, on) => order.push(`parked:${on}`),
		workingLabel: async (_j, on) => order.push(`working:${on}`),
		sessionsDir: "/srv/pi-sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason: "awaiting-input" }),
	});
	const r = await runJob({ ...issueJob, resume: true, awaitInput: true }, d);
	assert.equal(r.reason, "awaiting-input");
	assert.deepEqual(order, ["working:true", "parked:true", "working:false"]);
});

test("a pull request, a local job and a job with no target get no marker call at all", async () => {
	for (const job of [{ ...issueJob, target: { type: "pull_request", number: 7 } }, { ...issueJob, kind: "local", target: undefined }]) {
		const { deps: d, calls } = deps();
		await runJob(job, d);
		assert.deepEqual(calls.filter((c) => c.startsWith("working")), [], JSON.stringify(job.target));
	}
});

test("a marker that throws or never answers changes nothing about the run", async () => {
	const thrown = deps({ workingLabel: async () => { throw new Error("forge down"); } });
	assert.equal((await runJob(issueJob, thrown.deps)).outcome, "completed");
	const hung = deps({ workingLabel: () => new Promise(() => {}), workingLabelBoundMs: 20 });
	const started = Date.now();
	assert.equal((await runJob(issueJob, hung.deps)).outcome, "completed");
	assert.ok(Date.now() - started < 5_000, "bounded: neither the start nor the end waits on a forge that does not answer");
});

test("an add that outlives its bound still lands before the removal, and each bound that runs out is logged", async () => {
	const landed = [];
	const logs = [];
	const { deps: d } = deps({
		workingLabel: (_job, on) => (on ? new Promise((resolve) => setTimeout(() => (landed.push("add"), resolve()), 120)) : (landed.push("remove"), Promise.resolve())),
		workingLabelBoundMs: 20,
		log: (event, fields) => logs.push([event, fields]),
	});
	assert.equal((await runJob(issueJob, d)).outcome, "completed");
	await new Promise((resolve) => setTimeout(resolve, 200));
	assert.deepEqual(landed, ["add", "remove"], "the removal waits for the add, past the bound too");
	assert.deepEqual(logs.filter(([event]) => event === "working_label_slow"), [["working_label_slow", { jobId: "41", step: "on" }], ["working_label_slow", { jobId: "41", step: "off" }]]);
});

test("a stopping worker does not wait for the removal, and a stopped job puts no marker on", async () => {
	let stopping = false;
	const asked = [];
	const { deps: d } = deps({
		workingLabel: (_job, on) => (asked.push(on), on ? Promise.resolve() : new Promise(() => {})),
		workingShuttingDown: () => stopping,
		runContainer: async () => ((stopping = true), { code: 0, aborted: false }),
	});
	const started = Date.now();
	await runJob(issueJob, d);
	assert.ok(Date.now() - started < 5_000, "the shutdown's bound stays the record's (wiring.test.mjs)");
	assert.deepEqual(asked, [true, false], "the removal is still sent");
	// Stopped before the container (a cancel, the job's time): no marker goes on.
	const { deps: aborted, calls } = deps({ workingAborted: () => true });
	await runJob(issueJob, aborted);
	assert.equal(calls.some((c) => c.startsWith("working:true")), false);
	// A stopping worker puts none on either.
	const { deps: down, calls: downCalls } = deps({ workingShuttingDown: () => true });
	await runJob(issueJob, down);
	assert.equal(downCalls.some((c) => c.startsWith("working:true")), false);
});

// -- the adapter ------------------------------------------------------------------------------------------------------

/** The adapter over fakes, with the looks' timer in the test's hands: `timers` holds what is due, `tick()` runs it. */
function adapter({ running = async () => false, host = {}, auth, log = [], draft = async () => true, forgeFor, recheckMax = 3 } = {}) {
	const writes = [];
	const timers = [];
	const setParkedLabel = host.setParkedLabel ?? (async (_job, target, on, token, label) => writes.push({ number: target.number, on, token, label }));
	const forgeHost = { setParkedLabel, ...(host.readItem ? { readItem: host.readItem } : {}) };
	const working = makeWorkingLabel({
		forgeFor: forgeFor ?? ((job) => (job?.kind === "github" ? { host: forgeHost } : null)),
		ensureAuth: async () => auth ?? { mintToken: async () => "tok" },
		draftReplyMayPost: draft,
		itemRunning: running,
		log: (event, fields) => log.push([event, fields]),
		readBoundMs: 30,
		recheckMs: 60_000,
		recheckMax,
		setTimer: (fn, ms) => timers.push({ fn, ms }),
	});
	const tick = async () => {
		const due = timers.splice(0);
		for (const t of due) await t.fn();
		// A look is async under the timer; let it settle.
		for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
	};
	return { working, writes, log, timers, tick, forgeHost };
}

test("the adapter writes pi-working by name on an issue, on and off", async () => {
	const { working, writes } = adapter();
	await working(issueJob, true, { queueJobId: "41" });
	await working(issueJob, false, { queueJobId: "41" });
	assert.equal(WORKING_LABEL, "pi-working");
	assert.deepEqual(writes, [{ number: 12, on: true, token: "tok", label: "pi-working" }, { number: 12, on: false, token: "tok", label: "pi-working" }]);
});

test("it stays on while another job of the issue is active, asked by the issue's work item with the asking job left out", async () => {
	const asked = [];
	const { working, writes, log } = adapter({ running: async (items, { except }) => (asked.push([[...items], except]), true) });
	await working(issueJob, false, { queueJobId: "41" });
	assert.deepEqual(asked, [[["github:acme/web#12"], "41"]]);
	assert.deepEqual(writes, [], "kept");
	assert.deepEqual(log, [["working_label_kept", { jobId: "41" }]]);
	// The add never asks.
	await working(issueJob, true, { queueJobId: "41" });
	assert.equal(asked.length, 1);
	assert.equal(writes.length, 1);
});

test("a kept marker is looked at again a minute later, and comes off once no other job of the issue is found (the other ended at its pickup)", async () => {
	let others = true;
	const { working, writes, log, timers, tick } = adapter({ running: async () => others, host: { readItem: async () => ({ labels: ["pi:fix", "pi-working"] }) } });
	await working(issueJob, false, { queueJobId: "41" });
	assert.deepEqual(timers.map((t) => t.ms), [60_000], "one look scheduled");
	await tick();
	assert.deepEqual(writes, [], "still another job: kept");
	assert.equal(timers.length, 1, "and looked at again");
	others = false;
	await tick();
	assert.deepEqual(writes.map((w) => w.on), [false], "none left: off");
	assert.equal(timers.length, 0);
	assert.ok(log.some(([event]) => event === "working_label_kept"));
});

test("a look writes only where the issue carries the marker, gives up after its bound, one chain serves an item, and a failed look comes back", async () => {
	let others = true;
	const kept = adapter({ running: async () => others, host: { readItem: async () => ({ labels: ["pi:fix"] }) } });
	await kept.working(issueJob, false, { queueJobId: "41" });
	others = false;
	await kept.tick();
	assert.deepEqual(kept.writes, [], "the issue no longer carries it: nothing is written");
	// Another job found at every look: the chain ends after its bound and says so.
	const long = adapter({ running: async () => true, recheckMax: 3 });
	await long.working(issueJob, false, { queueJobId: "41" });
	await long.working(issueJob, false, { queueJobId: "42" });
	assert.equal(long.timers.length, 1, "a second keep of the same issue joins the chain that runs");
	for (let i = 0; i < 5; i++) await long.tick();
	assert.equal(long.timers.length, 0);
	assert.deepEqual(long.log.filter(([event]) => event === "working_label_recheck_ended"), [["working_label_recheck_ended", { jobId: "41", looks: 3, reason: "still-running", removed: false }]]);
	assert.deepEqual(long.writes, []);
	// A look whose read fails counts as a look and comes back; the next clears the marker.
	let read = "busy";
	const flaky = adapter({ running: async () => { if (read === "fail") throw Object.assign(new Error("x"), { code: "queues-unread" }); return read === "busy"; }, host: { readItem: async () => ({ labels: ["pi-working"] }) } });
	await flaky.working(issueJob, false, { queueJobId: "43" });
	read = "fail";
	await flaky.tick();
	assert.equal(flaky.timers.length, 1);
	assert.deepEqual(flaky.writes, []);
	read = "free";
	await flaky.tick();
	assert.deepEqual(flaky.writes.map((w) => w.on), [false]);
});

test("a read that fails: a job that put the marker on takes it off, one that did not writes nothing", async () => {
	for (const [running, code] of [[async () => { throw Object.assign(new Error("x"), { code: "queues-unread" }); }, "queues-unread"], [() => new Promise(() => {}), "timeout"]]) {
		const ran = adapter({ running });
		await ran.working(issueJob, false, { queueJobId: "41" });
		assert.deepEqual(ran.writes.map((w) => w.on), [false], code);
		assert.deepEqual(ran.log, [["working_label_read_failed", { jobId: "41", code }]]);
		const didNot = adapter({ running, host: { readItem: async () => ({ labels: ["pi-working"] }) } });
		await didNot.working(issueJob, false, { queueJobId: "41", ran: false });
		assert.deepEqual(didNot.writes, [], `${code}: a kept marker's own looks clear it`);
	}
});

test("a forge that refuses the write is logged by its status alone, and the adapter never throws", async () => {
	const secret = "token ghs_should_never_be_logged";
	const { working, log } = adapter({ host: { setParkedLabel: async () => { throw Object.assign(new Error(secret), { status: 403 }); } } });
	await working(issueJob, true, { queueJobId: "41" });
	assert.deepEqual(log, [["working_label_failed", { jobId: "41", on: true, forge: "github", status: 403 }]]);
	assert.equal(JSON.stringify(log).includes("ghs_"), false);
	assert.equal(forgeStatusOf(new Error("forgejo-host: POST /x returned 422")), 422);
	assert.equal(forgeStatusOf(new Error("no status here")), null);
	const mintFails = adapter({ auth: { mintToken: async () => { throw new Error("mint"); } } });
	await mintFails.working(issueJob, true);
	assert.equal(mintFails.log[0][0], "working_label_failed");
	const lookupThrows = makeWorkingLabel({ forgeFor: () => { throw new Error("boom"); }, ensureAuth: async () => null, itemRunning: async () => false });
	await lookupThrows(issueJob, true);
});

test("no write for a pull request, a forge with no host, an answer draft or a task draft", async () => {
	// A forge for every job, so only the adapter's own checks keep these out.
	const { working, writes, forgeHost } = adapter();
	const any = adapter({ forgeFor: () => ({ host: forgeHost }) });
	await working({ ...issueJob, target: { type: "pull_request", number: 7 } }, true);
	await working({ ...issueJob, kind: "local" }, true);
	await any.working({ ...issueJob, answerDraft: true }, true);
	await any.working({ ...issueJob, purpose: "answer-draft" }, true);
	await any.working({ ...issueJob, kind: TASK_DRAFT_KIND }, true);
	await any.working({ ...issueJob, kind: "local", purpose: TASK_DRAFT_KIND }, true);
	assert.deepEqual([...writes, ...any.writes], []);
});

test("a draft answer whose source changed puts no marker on, and its removal is still sent", async () => {
	const { working, writes } = adapter({ draft: async (job) => job.console === undefined });
	const drafted = { ...issueJob, console: { draftRunId: "d" } };
	await working(drafted, true);
	assert.deepEqual(writes, []);
	await working(drafted, false);
	assert.deepEqual(writes.map((w) => w.on), [false]);
});

test("a job that never put the marker on reads the issue first and writes only where the marker is", async () => {
	for (const [readItem, expected, why] of [
		[async () => ({ labels: ["pi:fix"] }), [], "no marker: no write"],
		[async () => ({ labels: ["pi:fix", "pi-working"] }), [false], "a marker another job left: off"],
		[async () => { throw new Error("read failed"); }, [false], "a read that fails writes"],
	]) {
		const { working, writes } = adapter({ host: { readItem } });
		await working(issueJob, false, { queueJobId: "41", ran: false });
		assert.deepEqual(writes.map((w) => w.on), expected, why);
	}
	// A job that put it on removes without reading.
	const { working, writes } = adapter({ host: { readItem: async () => { throw new Error("must not read"); } } });
	await working(issueJob, false, { queueJobId: "41", ran: true });
	assert.deepEqual(writes.map((w) => w.on), [false]);
});

test("a run's end says ran only when its add was taken: a skipped or refused add reads the issue first", async () => {
	for (const [answer, expected] of [[true, "working:false:41:true"], [false, "working:false:41:false"], [undefined, "working:false:41:false"]]) {
		const calls = [];
		const { deps: d } = deps({ workingLabel: async (_job, on, { queueJobId, ran }) => (calls.push(`working:${on}:${queueJobId}${on ? "" : `:${ran}`}`), on ? answer : false) });
		await runJob(issueJob, d);
		assert.equal(calls.at(-1), expected, String(answer));
	}
	// The adapter's own answers: true for an add the forge took, false for a refused one and for every removal.
	const took = adapter();
	assert.equal(await took.working(issueJob, true, { queueJobId: "41" }), true);
	assert.equal(await took.working(issueJob, false, { queueJobId: "41" }), false);
	const refused = adapter({ host: { setParkedLabel: async () => { throw Object.assign(new Error("x"), { status: 403 }); } } });
	assert.equal(await refused.working(issueJob, true, { queueJobId: "41" }), false);
	assert.equal(await took.working({ ...issueJob, target: { type: "pull_request", number: 3 } }, true), false);
});

test("a look asks with no job left out, and a second keep restarts the count of the chain that runs", async () => {
	const excepts = [];
	const h = adapter({ running: async (_items, { except }) => (excepts.push(except), true), recheckMax: 3 });
	await h.working(issueJob, false, { queueJobId: "41" });
	await h.tick();
	await h.tick();
	assert.deepEqual(excepts, ["41", null, null], "the run's end leaves itself out; a look leaves out nobody");
	// Two looks taken; a second keep restarts the count, so three more looks run before the chain ends.
	await h.working(issueJob, false, { queueJobId: "42" });
	await h.tick();
	await h.tick();
	assert.equal(h.timers.length, 1, "without the restart the third look would have ended the chain");
	await h.tick();
	assert.equal(h.timers.length, 0);
	assert.deepEqual(h.log.filter(([event]) => event === "working_label_recheck_ended").map(([, f]) => f.looks), [3]);
});

test("a chain whose last look cannot read the queues takes the marker off where it is, and says why", async () => {
	let first = true;
	const h = adapter({
		running: async () => { if (first) { first = false; return true; } throw Object.assign(new Error("down"), { code: "queues-unread" }); },
		host: { readItem: async () => ({ labels: ["pi-working"] }) },
		recheckMax: 3,
	});
	await h.working(issueJob, false, { queueJobId: "41" });
	for (let i = 0; i < 4; i++) await h.tick();
	assert.equal(h.timers.length, 0);
	assert.deepEqual(h.writes.map((w) => w.on), [false], "nothing is known to run: read the issue, take it off");
	assert.deepEqual(h.log.filter(([event]) => event === "working_label_recheck_ended").map(([, f]) => f.reason), ["read-failed"]);
	// The same chain where the issue no longer carries it writes nothing.
	let again = true;
	const gone = adapter({ running: async () => { if (again) { again = false; return true; } throw new Error("down"); }, host: { readItem: async () => ({ labels: [] }) }, recheckMax: 2 });
	await gone.working(issueJob, false, { queueJobId: "41" });
	for (let i = 0; i < 3; i++) await gone.tick();
	assert.deepEqual(gone.writes, []);
});

test("on one worker a removal decided before a new job's add never lands after that add", async () => {
	// The reviewer's race: a look reads no job, then reads the issue and removes slowly; meanwhile a new job of the issue is
	// picked up and its container starts. The add waits for the removal, and the marker is on while the new job runs.
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	let labelOn = true;
	const landed = [];
	let active = new Set(["other"]);
	const timers = [];
	const host = {
		readItem: async () => (await sleep(30), { labels: labelOn ? ["pi-working"] : [] }),
		setParkedLabel: async (_job, _target, on) => {
			await sleep(on ? 2 : 30);
			labelOn = on;
			landed.push(on ? "add" : "remove");
		},
	};
	const working = makeWorkingLabel({
		forgeFor: () => ({ host }),
		ensureAuth: async () => ({ mintToken: async () => "tok" }),
		itemRunning: async (_items, { except }) => [...active].some((id) => id !== except),
		setTimer: (fn) => timers.push(fn),
	});
	await working(issueJob, false, { queueJobId: "A" });
	active = new Set();
	timers.shift()();
	await sleep(5);
	active.add("B");
	await working(issueJob, true, { queueJobId: "B" });
	await sleep(120);
	assert.deepEqual(landed, ["remove", "add"]);
	assert.equal(labelOn, true, "the marker is on while B runs");
});

test("a chain whose looks found the other job, then could not read, leaves the marker to that job", async () => {
	let n = 0;
	const h = adapter({
		// The keep, then a look that finds the other job, then reads that fail.
		running: async () => { n++; if (n <= 2) return true; throw Object.assign(new Error("down"), { code: "queues-unread" }); },
		host: { readItem: async () => ({ labels: ["pi-working"] }) },
		recheckMax: 3,
	});
	await h.working(issueJob, false, { queueJobId: "41" });
	for (let i = 0; i < 4; i++) await h.tick();
	assert.deepEqual(h.writes, [], "a job seen running since the keep is a run: its own end asks");
	assert.deepEqual(h.log.filter(([event]) => event === "working_label_recheck_ended").map(([, f]) => [f.reason, f.removed]), [["read-failed", false]]);
});

test("whether an issue carries the marker is read by its forge's own rule of case", async () => {
	assert.deepEqual(MARKER_CASE_INSENSITIVE_FORGES, ["github", "azure"]);
	for (const [kind, labels, expected] of [
		["azure", ["triaged", "PI-Working"], true],
		["github", [{ name: "PI-Working" }], true],
		["github", ["pi-working"], true],
		["gitlab", ["PI-Working"], false],
		["forgejo", [{ name: "PI-Working" }], false],
		["forgejo", ["pi-working"], true],
		["azure", ["triaged"], false],
	]) assert.equal(carriesWorkingLabel(kind, labels), expected, `${kind} ${JSON.stringify(labels)}`);
	// The reviewer's case: an Azure tag spelled PI-Working is taken off by a look and by an answer's end.
	for (const kind of ["azure", "github"]) {
		const writes = [];
		const timers = [];
		let running = true;
		const host = { readItem: async () => ({ labels: ["triaged", "PI-Working"] }), setParkedLabel: async (_j, _t, on) => writes.push(on) };
		const w = makeWorkingLabel({ forgeFor: () => ({ host }), ensureAuth: async () => ({ mintToken: async () => "t" }), itemRunning: async () => running, setTimer: (fn) => timers.push(fn) });
		const job = { kind, repo: "Fabrikam/web", target: { type: "issue", number: 7 } };
		await w(job, false, { queueJobId: "A", ran: true });
		running = false;
		timers.shift()();
		await new Promise((resolve) => setTimeout(resolve, 20));
		await w(job, false, { queueJobId: "B", ran: false });
		assert.deepEqual(writes, [false, false], kind);
	}
});

// The timeout turns a bound that never fires into a failure on every Node: without it Node 24 and newer wait for good, and
// Node 22 ends the file with only "the event loop has already resolved". It must be shorter than the hold below, since
// node:test's own timer is unref'd and, once the hold ran out, would never fire either.
test("a step that holds an issue's turn past its bound lets the next go ahead, and says so", { timeout: 5_000 }, async (t) => {
	const log = [];
	const order = [];
	let call = 0;
	const host = {
		setParkedLabel: (_j, _t, on) => {
			call++;
			// The first write (a run's removal) stalls for good; the next job's add must not wait for it.
			if (call === 1) return new Promise(() => {});
			order.push(on ? "add" : "remove");
			return Promise.resolve();
		},
	};
	const stepBoundMs = 20;
	const w = makeWorkingLabel({ forgeFor: () => ({ host }), ensureAuth: async () => ({ mintToken: async () => "t" }), itemRunning: async () => false, log: (event, fields) => log.push([event, fields]), stepBoundMs });
	// The bound's own timer is unref'd, as a worker's must be (a stalled forge call must not keep a stopping worker alive),
	// and the stalled write holds no handle, so while 42 waits for its turn nothing else keeps this process's event loop
	// open: on Node 22 the file then ends with this test still pending ("the event loop has already resolved"), as the
	// release pull request of 5.7.7 showed in its contract job. Hold it open here, and catch the bound's timers to pin the
	// unref, which no other test would miss.
	const realSetTimeout = globalThis.setTimeout;
	const bounds = [];
	const hold = realSetTimeout(() => {}, 10_000);
	globalThis.setTimeout = (fn, ms, ...rest) => {
		const timer = realSetTimeout(fn, ms, ...rest);
		if (ms === stepBoundMs) bounds.push(timer);
		return timer;
	};
	// After, not finally: a timeout leaves the await below unsettled, so a finally would never run.
	t.after(() => {
		globalThis.setTimeout = realSetTimeout;
		clearTimeout(hold);
	});
	void w(issueJob, false, { queueJobId: "41" });
	const started = Date.now();
	assert.equal(await w(issueJob, true, { queueJobId: "42" }), true);
	assert.ok(Date.now() - started < 2_000);
	globalThis.setTimeout = realSetTimeout;
	clearTimeout(hold);
	assert.equal(bounds.length, 2, "one bound for each job's step");
	assert.ok(bounds.every((timer) => timer.hasRef() === false), "a step's bound keeps no stopping worker alive");
	assert.deepEqual(order, ["add"]);
	assert.deepEqual(log.filter(([event]) => event === "working_label_step_slow"), [["working_label_step_slow", { jobId: "41", boundMs: 20 }]]);
});

test("the bound counts from a step's start: a fast step queued behind a stalled one keeps its turn, and its removal lands before a later add", { timeout: 5_000 }, async () => {
	const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	let otherRunning = false;
	let call = 0;
	const landed = [];
	const host = {
		setParkedLabel: async (_j, _t, on) => {
			call++;
			// X's removal stalls at the forge for good.
			if (call === 1) return new Promise(() => {});
			// A's removal takes 50 ms, well under its own bound.
			if (!on) await sleep(50);
			landed.push(on ? "add(B)" : "remove(A)");
		},
	};
	const log = [];
	const w = makeWorkingLabel({ forgeFor: () => ({ host }), ensureAuth: async () => ({ mintToken: async () => "t" }), itemRunning: async () => otherRunning, log: (event, fields) => log.push([event, fields.jobId]), stepBoundMs: 100, setTimer: () => {} });
	void w(issueJob, false, { queueJobId: "X", ran: true });
	void w(issueJob, false, { queueJobId: "A", ran: true });
	// X's bound passes; A starts, reads no other job, and its removal is in flight when B starts.
	await sleep(110);
	otherRunning = true;
	await w(issueJob, true, { queueJobId: "B" });
	await sleep(100);
	assert.deepEqual(landed, ["remove(A)", "add(B)"]);
	assert.deepEqual(log.filter(([event]) => event === "working_label_step_slow"), [["working_label_step_slow", "X"]]);
});
