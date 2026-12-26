import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { MERGE_SET_LOOK_MS, makeMergeGate, mergeGateJobId } from "../src/merge-gate.mjs";
import { decisionOf } from "../src/merge-gate-store.mjs";
import { SET_LINKS_MS, makeWorkSets } from "../src/work-set-start.mjs";
import { WORK_SETS_MAX, WORK_SET_KEPT_MS, makeWorkSetStore, readWorkSets, workSetKey } from "../src/work-set-store.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1319: a change across repositories against a real Valkey: every part has the real merge gate, looks on a queue of the test's own, and a forge of
// the test's own. Two workers share the Valkey and nothing else.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the tests of the sets REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";
const [API, WEB, OPS] = ["github:acme/api", "github:acme/web", "github:acme/ops"];
const PARENT = `${API}#1`;
const sha = (ref) => Buffer.from(ref).toString("hex").padEnd(40, "0").slice(-40);
const GRANT = { mode: "merge", from: ["label"], paths: ["docs/**"], maxFiles: 3, maxLines: 20, together: true };
const at0 = Date.parse("2026-12-05T03:00:00Z");

async function world(t, { parts = [[`${API}#2`], [`${WEB}#3`, `${API}#2`]], grants = {}, plans = [], parent = PARENT, members = [API, WEB, OPS] } = {}) {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(url, {});
	const project = `t${Math.random().toString(36).slice(2, 12)}`;
	t.after(async () => { await redis.del(workSetKey(project)); redis.disconnect(); });
	const w = { redis, project, at: at0, queue: [], decided: new Map(), merges: [], logs: [], reads: 0, facts: new Map(), items: null, plans, before: null, checks: new Map(), open: new Map(), stop: false, crash: null, byHand: null, reviews: 0 };
	w.issues = new Map(parts.map(([ref, ...blockedBy]) => [ref, { ref, blockedBy, children: [], parent }]));
	if (parent !== null) w.issues.set(parent, { ref: parent, blockedBy: [], children: parts.map(([ref]) => ref), parent: null });
	const repoOf = (ref) => ref.slice("github:".length, ref.indexOf("#"));
	const refOf = (repo) => parts.map(([ref]) => ref).find((ref) => repoOf(ref) === repo);
	const triggersPath = w.triggersPath = join(tempDir("pi-sets-"), "triggers.json");
	// One row matches every repository's label; a repository with a grant of its own has a label of its own.
	const label = (ref) => (grants[ref] === undefined ? "pi:go" : `pi:${repoOf(ref).split("/")[1]}`);
	const row = (any, grant) => ({ on: { type: "label", any: [any] }, run: { kind: "github", flow: "fix", provider: "p", model: "m", ...(grant && { mergeGrant: grant }) } });
	writeFileSync(triggersPath, JSON.stringify({ version: 25, triggers: [row("pi:go", GRANT), ...Object.entries(grants).map(([ref, grant]) => row(label(ref), grant === null ? null : { ...GRANT, ...grant }))] }));
	const store = {
		...barStandIn(),
		record: async ({ runId, decision }) => { if (w.decided.get(runId)?.outcome === "merged") return false; w.decided.set(runId, decisionOf(JSON.stringify(decision))); if (w.crash?.(decision)) throw new Error("the worker died here"); return true; },
		agreement: async () => {}, reviewOf: async () => null, decisionOf: async (runId) => w.decided.get(runId) ?? null,
	};
	const wake = async (jobId) => { const job = w.queue.find((j) => j.jobId === jobId); if (job) job.due = w.at; };
	const worker = () => {
		const sets = makeWorkSets({
			store: makeWorkSetStore({ redis, now: () => w.at }), projects: () => [{ id: project, members }], now: () => w.at, wake, log: (...e) => w.logs.push(e),
			plansOf: async () => w.plans.map((p) => (p.tasks === undefined ? p : { plan: p, raw: JSON.stringify(p) })), itemsOf: async () => w.items, factsOf: async (ref) => w.facts.get(ref) ?? null,
			readerFor: () => async (_member, ref) => { w.reads += 1; const got = w.issues.get(ref); if (got instanceof Error) throw got; return got === undefined ? { missing: true } : got === "closed" ? { closed: true } : { item: got }; },
		});
		const read = {
			issueAuthorCanWrite: async () => true, defaultBranchOf: async () => "main", branchTipOf: async ({ repo }) => sha(refOf(repo)),
			findJobPullRequest: async ({ repo }) => (w.byHand === refOf(repo) ? null : { number: 50, head: sha(refOf(repo)), base: "main", authorId: 42, draft: false }),
			branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }), classicProtectionOf: async () => null,
			mergeBaseOf: async () => "b".repeat(40), readChangeSet: async () => ({ changes: [{ status: "M", srcMode: "100644", dstMode: "100644", path: "docs/a.md" }], lines: 4 }),
			checksStateOf: async ({ repo }) => ({ state: w.checks.get(refOf(repo)) ?? "passed", names: ["test"] }),
			pullRequestStateOf: async ({ repo }) => ({ merged: w.merges.includes(refOf(repo)) || w.byHand === refOf(repo), closed: true, head: sha(refOf(repo)), mergeCommit: "c".repeat(40) }),
		};
		const gate = makeMergeGate({
			triggersPath, read, now: () => w.at, selfId: () => 42, store, workSets: sets, stopped: async () => w.stop, log: (...e) => w.logs.push(e),
			reads: async () => ({ request: null, token: "t" }), taskOpen: async (subject) => w.open.get(`github:${subject.repo}#${subject.target.number}`) ?? null,
			enqueue: async (step, subject, { delayMs }) => { if (step.startsWith("check-")) w.queue.push({ jobId: mergeGateJobId(subject.runId, step), step, subject, due: w.at + delayMs }); },
			enqueueReview: async () => { w.reviews += 1; },
			mergeAccess: async () => ({ request: null }),
			merge: async ({ repo, stopped }) => {
				await w.before?.(refOf(repo));
				if (await stopped()) return { merged: false, reason: "stop-switch" };
				if (w.refuse === refOf(repo)) return { merged: false, reason: "merge-refused" };
				w.merges.push(refOf(repo));
				if (w.dies?.(refOf(repo))) { w.dies = null; throw new Error("the worker died here"); }
				return { merged: true, mergeCommit: "c".repeat(40) };
			},
		});
		return { sets, gate };
	};
	w.workers = [worker(), worker()];
	w.end = (ref, runId = `run-${ref.replace(/\W/g, "-")}`) => {
		const subject = { v: 1, runId, type: "label", kind: "github", repo: repoOf(ref), flow: "fix", target: { type: "issue", number: Number(ref.split("#")[1]) }, trigger: { matched: { index: grants[ref] === undefined ? 0 : 1 + Object.keys(grants).indexOf(ref), type: "label", label: label(ref) } }, clean: true, endedAt: w.at, head: sha(ref), pin: "push" };
		w.queue.push({ jobId: mergeGateJobId(runId, "check-0"), step: "check-0", subject, due: w.at });
		return runId;
	};
	let turn = 0;
	/** Every look that is due by `minutes` from now, oldest first, the workers by turns; `all` runs what is due at once at the same time. */
	w.run = async (minutes = 0, { together = false } = {}) => {
		const until = w.at + minutes * 60_000;
		for (let n = 0; n < 500; n++) {
			w.queue.sort((a, b) => a.due - b.due);
			if (w.queue.length === 0 || w.queue[0].due > until) break;
			w.at = Math.max(w.at, w.queue[0].due);
			const jobs = together ? w.queue.splice(0, w.queue.filter((j) => j.due <= w.at).length) : [w.queue.shift()];
			await Promise.all(jobs.map(async (job) => {
				try { await w.workers[turn++ % 2].gate.check(job.subject, Number(job.step.slice(6))); } catch (error) { if (!/the worker died here/.test(error.message)) throw error; w.crash = null; w.queue.push({ ...job, due: w.at + 1000 }); }
			}));
		}
		w.at = until;
	};
	w.said = (ref) => { const d = w.decided.get(`run-${ref.replace(/\W/g, "-")}`); return d === undefined ? null : [d.outcome, d.reason]; };
	w.set = (ref) => w.decided.get(`run-${ref.replace(/\W/g, "-")}`)?.facts.set;
	w.stored = async () => (await readWorkSets(redis, project, { now: w.at }))[0] ?? null;
	w.off = () => assert.deepEqual(w.logs.filter(([event]) => event !== "merge_gate_decided"), []);
	return w;
}

test("a part waits for the other, and then both merge, the one the other needs first", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(5);
	assert.deepEqual([w.said(`${WEB}#3`), w.set(`${WEB}#3`)], [["waiting", "parts-not-ready"], { word: "parts", waits: [{ ref: `${API}#2`, word: "no-pull-request" }] }]);
	w.checks.set(`${API}#2`, "pending");
	w.end(`${API}#2`);
	await w.run(60);
	assert.deepEqual(w.merges, [], "its own conditions first");
	w.checks.delete(`${API}#2`);
	await w.run(12);
	assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`]);
	assert.deepEqual([w.said(`${API}#2`), w.said(`${WEB}#3`)], [["merged", null], ["merged", null]]);
	assert.deepEqual(w.set(`${API}#2`), { word: "merging", order: [`${API}#2`, `${WEB}#3`] });
	assert.equal((await w.stored()).state, "merged");
	assert.deepEqual(w.queue, []);
	w.off();
});

test("the one that comes last lets the first in order go at once, on any worker, and nothing merges twice", { skip }, async (t) => {
	for (let i = 0; i < 6; i++) {
		const w = await world(t, { parts: [[`${API}#2`], [`${WEB}#3`, `${API}#2`], [`${OPS}#4`, `${WEB}#3`]] });
		for (const ref of [`${OPS}#4`, `${API}#2`, `${WEB}#3`]) w.end(ref);
		await w.run(1, { together: true });
		await w.run(20, { together: true });
		assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`, `${OPS}#4`], `round ${i}`);
		assert.equal((await w.stored()).state, "merged");
	}
});

test("a part refused after another merged stops the set, names both, and nothing else of it merges", { skip }, async (t) => {
	const w = await world(t, { parts: [[`${API}#2`], [`${WEB}#3`, `${API}#2`], [`${OPS}#4`, `${WEB}#3`]] });
	w.refuse = `${WEB}#3`;
	for (const ref of [`${API}#2`, `${WEB}#3`, `${OPS}#4`]) w.end(ref);
	await w.run(20);
	assert.deepEqual(w.merges, [`${API}#2`]);
	const partly = { word: "partly", merged: [`${API}#2`], why: "merge-refused", of: `${WEB}#3` };
	assert.deepEqual([w.said(`${WEB}#3`), w.set(`${WEB}#3`)], [["left", "set-partly-merged"], partly]);
	assert.deepEqual([w.said(`${OPS}#4`), w.set(`${OPS}#4`)], [["left", "set-partly-merged"], partly], "the last one hears it at once");
	assert.deepEqual([(await w.stored()).state, w.queue], ["partly", []]);
	// A new run of the part is judged, and is a person's to merge: the set does not go on by itself.
	w.refuse = null;
	w.end(`${WEB}#3`, "run-later");
	await w.run(20);
	assert.deepEqual([w.decided.get("run-later").outcome, w.decided.get("run-later").reason, w.merges.length], ["left", "set-partly-merged", 1]);
	w.off();
});

test("a stop pressed half way through a set stops it", { skip }, async (t) => {
	const w = await world(t);
	w.before = async (ref) => { if (ref === `${WEB}#3`) w.stop = true; };
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(20);
	assert.deepEqual([w.merges, w.said(`${WEB}#3`), w.set(`${WEB}#3`).why], [[`${API}#2`], ["left", "set-partly-merged"], "stop-switch"]);
});

test("a part refused before any merged stops nothing: the others wait for its next run", { skip }, async (t) => {
	const w = await world(t);
	w.checks.set(`${API}#2`, "failed");
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(20);
	assert.deepEqual([w.said(`${API}#2`), w.said(`${WEB}#3`), w.merges], [["left", "checks-failed"], ["waiting", "parts-not-ready"], []]);
	w.checks.clear();
	w.end(`${API}#2`, "run-second");
	await w.run(12);
	assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`]);
});

test("something opens on a later part between ready and its merge: it waits, and the first one does not go ahead alone", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(2);
	// The other part is not ready any more, which its own next look says; the first merge is judged against that look.
	w.open.set(`${WEB}#3`, "run-open");
	await w.run(10);
	w.end(`${API}#2`);
	await w.run(3);
	assert.deepEqual([w.merges, w.said(`${API}#2`)], [[], ["waiting", "parts-not-ready"]]);
	w.open.clear();
	await w.run(20);
	assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`]);
});

test("a part that stops being ready while the first one is at the forge holds that merge", { skip }, async (t) => {
	const w = await world(t);
	w.before = async () => { w.before = null; await w.workers[1].sets.waits({ kind: "github", repo: "acme/web", number: 3, runId: "run-github-acme-web-3" }); };
	w.end(`${WEB}#3`); w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.merges, w.said(`${API}#2`)], [[], ["waiting", "parts-not-ready"]]);
	await w.run(25);
	assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`]);
});

test("a worker that dies between a merge and its record: the forge says it merged, and the next part goes", { skip }, async (t) => {
	const w = await world(t);
	w.crash = (d) => d.outcome === "merged";
	const kept = w.decided.set.bind(w.decided);
	w.decided.set = (runId, d) => (w.crash !== null && d.outcome === "merged" ? w.decided : kept(runId, d));
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(20);
	assert.deepEqual([w.merges, w.said(`${API}#2`), w.said(`${WEB}#3`)], [[`${API}#2`, `${WEB}#3`], ["merged", null], ["merged", null]]);
});

test("a worker that dies at the forge, right after it merged: the next look finds the merge and lets the rest go", { skip }, async (t) => {
	const w = await world(t);
	w.dies = (ref) => ref === `${API}#2`;
	w.end(`${WEB}#3`); w.end(`${API}#2`);
	await w.run(2);
	assert.deepEqual([w.merges, w.said(`${API}#2`), w.said(`${WEB}#3`)], [[`${API}#2`, `${WEB}#3`], ["merged", null], ["merged", null]]);
});

test("an older run of a part that ends later stops nothing: the newest one has the say", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`, "run-old");
	await w.run(1);
	w.before = async (ref) => { if (ref === `${WEB}#3`) await w.workers[0].sets.ended({ kind: "github", repo: "acme/web", number: 3, runId: "run-old", pr: 50 }, { reason: "head-moved" }); };
	w.queue.length = 0;
	w.end(`${WEB}#3`); w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.merges, (await w.stored()).state], [[`${API}#2`, `${WEB}#3`], "merged"]);
});

test("with one part in shadow, or merged by a person only, nothing of the set merges and every part's record says the order", { skip }, async (t) => {
	const w = await world(t, { grants: { [`${WEB}#3`]: { mode: "shadow" } } });
	w.end(`${WEB}#3`);
	await w.run(3);
	assert.deepEqual(w.said(`${WEB}#3`), ["waiting", "parts-not-ready"], "in shadow it says so too");
	w.end(`${API}#2`);
	await w.run(1);
	const ready = { word: "ready", order: [`${API}#2`, `${WEB}#3`] };
	assert.deepEqual([w.said(`${API}#2`), w.set(`${API}#2`), w.said(`${WEB}#3`), w.set(`${WEB}#3`), w.merges, w.queue], [["would-merge", null], ready, ["would-merge", null], ready, [], []]);
	assert.equal((await w.stored()).state, "ready");

	const bare = await world(t);
	bare.facts.set(`${WEB}#3`, { itemState: "open", pr: { number: 9, state: "open", draft: false }, checks: { state: "passed" }, review: "approved", gate: null });
	bare.end(`${API}#2`);
	await bare.run(1);
	assert.deepEqual([bare.said(`${API}#2`), bare.merges], [["would-merge", null], []], "a part with no grant is a person's");
});

test("a part a person merged by hand counts as merged, and is no merge of the gate's", { skip }, async (t) => {
	const w = await world(t);
	w.facts.set(`${API}#2`, { itemState: "closed", pr: { number: 9, state: "merged" } });
	w.refuse = `${WEB}#3`;
	w.end(`${WEB}#3`);
	await w.run(1);
	assert.deepEqual(w.said(`${WEB}#3`), ["left", "merge-refused"], "so its refusal is no set merged half way");
	assert.equal((await w.stored()).merged[`${API}#2`].by, "person");
});

test("links that could not be read hold the set, and so does a part the read did not see", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${API}#2`);
	const hidden = w.issues.get(`${WEB}#3`);
	w.issues.delete(`${WEB}#3`);
	await w.run(1);
	assert.deepEqual([w.said(`${API}#2`), w.set(`${API}#2`).word], [["waiting", "parts-not-ready"], "unknown"]);
	w.issues.set(`${WEB}#3`, new Error("down"));
	await w.run(10);
	assert.equal(w.set(`${API}#2`).word, "unknown");
	w.issues.set(`${WEB}#3`, { ...hidden, linksUnread: true });
	await w.run(10);
	assert.equal(w.set(`${API}#2`).word, "unknown", "who goes first is not known");
	w.issues.set(`${WEB}#3`, hidden);
	w.issues.set(`${API}#2`, { ...w.issues.get(`${API}#2`), parent: null, familyUnread: true });
	await w.run(10);
	assert.equal(w.set(`${API}#2`).word, "unknown", "a parent the token does not reach");
	w.issues.set(`${API}#2`, { ...w.issues.get(`${API}#2`), familyUnread: undefined });
	w.items = { items: [{ ref: PARENT, children: [`${API}#2`, `${WEB}#3`], blockedBy: [], parent: null }] };
	await w.run(10);
	assert.deepEqual([w.set(`${API}#2`).word, w.merges], ["unknown", []], "the project's last read knows a parent this one does not show");
});

test("a task in no set, or whose set is one repository, merges alone", { skip }, async (t) => {
	const alone = await world(t, { parts: [[`${API}#2`]], parent: null });
	alone.end(`${API}#2`);
	await alone.run(1);
	assert.deepEqual([alone.merges, alone.set(`${API}#2`), await alone.stored()], [[`${API}#2`], undefined, null]);
	const other = await world(t, { parts: [[`${API}#2`]] });
	other.issues.get(PARENT).children.push(`${API}#7`);
	other.issues.set(`${API}#7`, "closed");
	other.end(`${API}#2`);
	await other.run(1);
	assert.deepEqual(other.merges, [`${API}#2`]);
});

test("a set outside its bounds is a person's at once", { skip }, async (t) => {
	const w = await world(t);
	w.issues.get(PARENT).children.push("github:else/where#5");
	w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.said(`${API}#2`), w.set(`${API}#2`), w.queue], [["left", "parts-not-ready"], { word: "outside" }, []]);
});

test("the links are read again before the first merge, and a task linked in between is waited for", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(2);
	const reads = w.reads;
	await w.run(SET_LINKS_MS / 60_000 - 4);
	assert.equal(w.reads, reads, "while it waits they are taken as read");
	w.issues.set(`${OPS}#4`, { ref: `${OPS}#4`, blockedBy: [], children: [], parent: PARENT });
	w.issues.get(PARENT).children.push(`${OPS}#4`);
	w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.merges, w.set(`${API}#2`).waits], [[], [{ ref: `${OPS}#4`, word: "no-pull-request" }]]);
	// And one unlinked again is not.
	w.issues.get(PARENT).children.pop();
	await w.run(40);
	assert.deepEqual(w.merges, [`${API}#2`, `${WEB}#3`]);
});

test("a goal a person confirmed is a set, whatever the forge links", { skip }, async (t) => {
	const plan = { id: "0123456789abcdef", state: "open", tasks: [{ n: 1, member: WEB, needs: [], state: "made", ref: `${WEB}#3` }, { n: 2, member: API, needs: [1], state: "made", ref: `${API}#2` }] };
	const w = await world(t, { parent: null, plans: [plan] });
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(15);
	assert.deepEqual([w.merges, w.reads, (await w.stored()).id], [[`${WEB}#3`, `${API}#2`], 0, "plan:0123456789abcdef"]);
});

test("a part that waited a week is left for a person, and the wait is counted from when it was ready", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(6 * 24 * 60);
	assert.equal(w.said(`${WEB}#3`)[0], "waiting");
	assert.equal(w.queue[0].due - w.at <= MERGE_SET_LOOK_MS, true);
	await w.run(2 * 24 * 60);
	assert.deepEqual([w.said(`${WEB}#3`), w.queue], [["left", "parts-not-ready"], []]);
});

test("a grant without together never asks, and neither does a change something else holds", { skip }, async (t) => {
	const w = await world(t, { grants: { [`${API}#2`]: { together: false } } });
	w.end(`${API}#2`);
	w.checks.set(`${WEB}#3`, "failed");
	w.end(`${WEB}#3`);
	await w.run(1);
	assert.deepEqual([w.merges, w.said(`${WEB}#3`), w.reads, await w.stored()], [[`${API}#2`], ["left", "checks-failed"], 0, null]);
});

test("taking together off lets a part that waits go on by itself", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(5);
	assert.equal(w.said(`${WEB}#3`)[0], "waiting");
	writeFileSync(w.triggersPath, readFileSync(w.triggersPath, "utf8").replace('"together":true', '"together":false'));
	await w.run(15);
	assert.deepEqual([w.merges, w.said(`${WEB}#3`)], [[`${WEB}#3`], ["merged", null]]);
});

test("a set that merged holds nothing: a new change of one part merges, and stops no set", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(15);
	assert.equal(w.merges.length, 2);
	for (const ref of w.merges) w.facts.set(ref, { itemState: "closed", pr: { number: 50, state: "merged" } });
	w.end(`${API}#2`, "run-again");
	await w.run(15);
	assert.deepEqual([w.decided.get("run-again").outcome, w.merges.length, (await w.stored()).state], ["merged", 3, "merged"]);
	w.merges.length = 0;
	w.refuse = `${API}#2`;
	w.end(`${API}#2`, "run-refused");
	await w.run(15);
	assert.deepEqual([w.decided.get("run-refused").reason, (await w.stored()).state], ["merge-refused", "open"], "what merged before is no half of this change");
});

test("a part that merged and changes again while the rest still waits goes first again", { skip }, async (t) => {
	const w = await world(t);
	w.before = async (ref) => { if (ref === `${API}#2`) w.open.set(`${WEB}#3`, "unanswered"); };
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(1);
	assert.deepEqual([w.merges, (await w.stored()).state], [[`${API}#2`], "partly"]);
	// The same between the two: it waits for another run there, so nothing stopped.
	const s = await world(t);
	await makeWorkSetStore({ redis: s.redis, now: () => s.at }).update(s.project, PARENT, () => ({ parent: PARENT, plan: null, why: null, parts: [{ ref: `${API}#2`, needs: [] }, { ref: `${WEB}#3`, needs: [`${API}#2`] }], state: "merging", since: 1, readAt: s.at, marks: { [`${WEB}#3`]: { runId: "r", pr: 50, head: "h", merges: true, at: s.at, since: s.at, jobId: null } }, merged: { [`${API}#2`]: { pr: 40, at: 1, by: "gate" } }, stopped: null }));
	s.end(`${API}#2`, "run-again");
	await s.run(1);
	assert.deepEqual([s.merges, s.decided.get("run-again").outcome], [[`${API}#2`], "merged"]);
});

test("a part that closed after the gate said it was ready stops the one before it from merging", { skip }, async (t) => {
	const w = await world(t);
	w.end(`${WEB}#3`);
	await w.run(1);
	w.facts.set(`${WEB}#3`, { itemState: "open", pr: { number: 50, state: "closed" }, lookedAt: w.at + 1 });
	w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.merges, w.set(`${API}#2`).waits], [[], [{ ref: `${WEB}#3`, word: "closed" }]]);
});

test("a part whose looks give up is not ready, so the first one does not go ahead of it", { skip }, async (t) => {
	const w = await world(t);
	const id = w.end(`${WEB}#3`);
	const { subject } = w.queue.at(-1);
	await w.run(1);
	w.queue.length = 0;
	// The look's own subject: it was queued before anybody knew of a set.
	await w.workers[0].gate.giveUp(subject, "check-0");
	assert.equal(w.decided.get(id).reason, "unknown");
	w.end(`${API}#2`);
	await w.run(30);
	assert.deepEqual([w.merges, w.set(`${API}#2`).waits.map((p) => p.ref)], [[], [`${WEB}#3`]]);
});

test("a part a person merges by hand while the set merges is a part that merged, and the rest goes on", { skip }, async (t) => {
	const w = await world(t, { parts: [[`${API}#2`], [`${WEB}#3`, `${API}#2`], [`${OPS}#4`, `${WEB}#3`]] });
	w.before = async (ref) => { if (ref === `${API}#2`) w.byHand = `${WEB}#3`; };
	for (const ref of [`${API}#2`, `${WEB}#3`, `${OPS}#4`]) w.end(ref);
	await w.run(30);
	assert.deepEqual([w.merges, w.said(`${WEB}#3`)], [[`${API}#2`, `${OPS}#4`], ["left", "no-pull-request"]]);
	const { state, merged } = await w.stored();
	assert.deepEqual([state, merged[`${WEB}#3`].by], ["merged", "person"]);
});

test("a stored set this release cannot read holds its parts and is never written over", { skip }, async (t) => {
	const w = await world(t);
	const raw = JSON.stringify({ v: 2, id: PARENT, at: w.at, parts: [{ ref: `${API}#2` }, { ref: `${WEB}#3` }], state: "partly" });
	await w.redis.hset(workSetKey(w.project), PARENT, raw);
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(30);
	assert.deepEqual([w.merges, w.set(`${API}#2`).word, await w.redis.hget(workSetKey(w.project), PARENT)], [[], "unknown", raw]);
	// Beside it, a set of other tasks is kept as ever, and this one stays when old ones are cleared away.
	const store = makeWorkSetStore({ redis: w.redis, now: () => w.at });
	await store.update(w.project, `${API}#70`, () => ({ parent: null, plan: null, why: null, parts: [{ ref: `${API}#71`, needs: [] }], state: "open", since: 1, readAt: 1, marks: {}, merged: {}, stopped: null }));
	assert.deepEqual([(await store.ofPart(w.project, `${API}#71`)).id, await w.redis.hget(workSetKey(w.project), PARENT)], [`${API}#70`, raw]);
	await assert.rejects(store.update(w.project, PARENT, (r) => ({ ...r })), /cannot be read/);
});

test("a goal's plan that cannot be read holds its parts, and one that went away leaves them together", { skip }, async (t) => {
	const plan = { id: "0123456789abcdef", state: "open", tasks: [{ n: 1, member: API, needs: [], state: "made", ref: `${API}#2` }, { n: 2, member: WEB, needs: [1], state: "made", ref: `${WEB}#3` }] };
	const unread = await world(t, { parent: null, plans: [{ plan: null, raw: JSON.stringify({ v: 9, tasks: [{ ref: `github:Acme/web#3` }] }) }] });
	unread.end(`${WEB}#3`);
	await unread.run(30);
	assert.deepEqual([unread.merges, unread.set(`${WEB}#3`).word], [[], "unknown"]);
	const other = await world(t, { parent: null, plans: [{ plan: null, raw: JSON.stringify({ v: 9, tasks: [{ ref: `${WEB}#31` }] }) }] });
	other.end(`${WEB}#3`);
	await other.run(5);
	assert.deepEqual(other.merges, [`${WEB}#3`], "a damaged plan of other tasks holds nothing");
	const gone = await world(t, { parent: null, plans: [plan] });
	gone.end(`${WEB}#3`);
	await gone.run(5);
	// Another plan of the project that is damaged says nothing of these parts.
	gone.plans = [{ plan: null, raw: JSON.stringify({ v: 9, tasks: [{ ref: `${WEB}#31` }] }) }];
	await gone.run(60);
	assert.deepEqual([gone.merges, gone.set(`${WEB}#3`).word], [[], "parts"]);
	gone.end(`${API}#2`);
	await gone.run(15);
	assert.deepEqual(gone.merges, [`${API}#2`, `${WEB}#3`]);
	// A part that was closed when the plan was there, and is open again once it is gone: the reason goes with it.
	const back = await world(t, { parent: null, plans: [plan] });
	back.facts.set(`${WEB}#3`, { itemState: "closed", pr: { number: 9, state: "closed" } });
	back.end(`${API}#2`);
	await back.run(3);
	assert.deepEqual([back.said(`${API}#2`), (await back.stored()).why], [["left", "parts-not-ready"], "part-closed"]);
	back.plans = [];
	back.end(`${API}#2`);
	await back.run(3);
	assert.deepEqual([back.merges, back.set(`${API}#2`)], [[], { word: "part-closed" }], "still closed, with the plan gone");
	back.facts.delete(`${WEB}#3`);
	back.end(`${API}#2`); back.end(`${WEB}#3`);
	await back.run(30);
	assert.deepEqual([back.merges, (await back.stored()).why], [[`${API}#2`, `${WEB}#3`], null]);
});

test("a part its own gate left stays waited for after somebody approved it, and the rest goes on once it is merged", { skip }, async (t) => {
	const w = await world(t);
	w.facts.set(`${WEB}#3`, { itemState: "open", pr: { number: 50, state: "open", draft: false }, checks: { state: "passed" }, review: "approved", mergeable: "clean", gate: { outcome: "left", reason: "class-person" } });
	w.end(`${API}#2`);
	await w.run(12);
	assert.deepEqual([w.merges, w.said(`${API}#2`)], [[], ["waiting", "parts-not-ready"]]);
	w.facts.set(`${WEB}#3`, { itemState: "closed", pr: { number: 50, state: "merged" } });
	await w.run(20);
	assert.deepEqual(w.merges, [`${API}#2`]);
});

test("a project that spells a member in another case holds its parts all the same", { skip }, async (t) => {
	const w = await world(t, { members: ["github:Acme/API", "github:Acme/web", OPS] });
	w.end(`${WEB}#3`);
	await w.run(15);
	assert.deepEqual([w.merges, w.set(`${WEB}#3`).word], [[], "parts"]);
});

test("a part whose repository is spelled with capitals is found by its record, which is kept in lower case", { skip }, async (t) => {
	const CAPS = "github:Acme/API#2";
	const w = await world(t, { parts: [[CAPS], [`${WEB}#3`]] });
	w.facts.set(CAPS.toLowerCase(), { pr: { number: 50, state: "merged" } });
	const said = await w.workers[0].sets.look({ kind: "github", repo: "acme/web", number: 3, target: { type: "issue", number: 3 }, runId: "r1", pr: 51, head: "a".repeat(40), merges: true, jobId: "j1" });
	assert.equal(said.go, true, JSON.stringify(said));
});

test("a closed parent leaves its open parts to a person at once", { skip }, async (t) => {
	const w = await world(t);
	w.issues.set(PARENT, "closed");
	w.end(`${API}#2`);
	await w.run(1);
	assert.deepEqual([w.said(`${API}#2`), w.set(`${API}#2`), w.queue], [["left", "parts-not-ready"], { word: "parent-closed" }, []]);
	assert.deepEqual([(await w.stored()).why, (await w.stored()).state], ["parent-closed", "open"], "kept, so that a page can say so");
	// Opened again: its parts are as the links say now, and the reason is gone.
	w.issues.set(PARENT, { ref: PARENT, blockedBy: [], children: [`${API}#2`, `${WEB}#3`], parent: null });
	w.end(`${API}#2`); w.end(`${WEB}#3`);
	await w.run(15);
	assert.deepEqual([w.merges, (await w.stored()).why], [[`${API}#2`, `${WEB}#3`], null]);
});

test("a part that was closed and never merged leaves the rest to a person at once; one that was merged is a part that merged", { skip }, async (t) => {
	const w = await world(t);
	w.issues.set(`${API}#2`, "closed");
	w.end(`${WEB}#3`);
	await w.run(1);
	assert.deepEqual([w.said(`${WEB}#3`), w.set(`${WEB}#3`), w.queue], [["left", "parts-not-ready"], { word: "part-closed" }, []]);
	assert.deepEqual([(await w.stored()).why, (await w.stored()).parts.map((p) => p.ref)], ["part-closed", [`${API}#2`, `${WEB}#3`]]);
	// A plan's part is one whose own record says so; one nobody has a record of has not ended.
	const plan = { id: "0123456789abcdef", state: "open", tasks: [{ n: 1, member: API, needs: [], state: "made", ref: `${API}#2` }, { n: 2, member: WEB, needs: [1], state: "made", ref: `${WEB}#3` }] };
	const planned = await world(t, { parent: null, plans: [plan] });
	planned.end(`${WEB}#3`);
	await planned.run(5);
	assert.equal(planned.set(`${WEB}#3`).word, "parts");
	planned.facts.set(`${API}#2`, { itemState: "closed", pr: { number: 9, state: "closed" } });
	await planned.run(40);
	assert.deepEqual([planned.said(`${WEB}#3`), planned.set(`${WEB}#3`), planned.merges], [["left", "parts-not-ready"], { word: "part-closed" }, []]);
	// A person merges the pull request, which closes its issue: the record hears of it minutes later.
	const late = await world(t);
	late.issues.set(`${API}#2`, "closed");
	late.facts.set(`${API}#2`, { itemState: "open", pr: { number: 9, state: "open" } });
	late.end(`${WEB}#3`);
	await late.run(5);
	assert.deepEqual([late.merges, late.set(`${WEB}#3`).word], [[], "parts"]);
	late.facts.set(`${API}#2`, { itemState: "closed", pr: { number: 9, state: "merged" } });
	await late.run(12);
	assert.deepEqual(late.merges, [`${WEB}#3`]);
	const done = await world(t);
	done.issues.set(`${API}#2`, "closed");
	done.facts.set(`${API}#2`, { itemState: "closed", pr: { number: 9, state: "merged" } });
	done.end(`${WEB}#3`);
	await done.run(5);
	assert.deepEqual(done.merges, [`${WEB}#3`]);
});

test("a second look at a pull request the gate merged leaves the merge the gate's", { skip }, async (t) => {
	const w = await world(t, { parts: [[`${API}#2`], [`${WEB}#3`, `${API}#2`], [`${OPS}#4`, `${WEB}#3`]] });
	const parts = [{ ref: `${API}#2`, needs: [] }, { ref: `${WEB}#3`, needs: [`${API}#2`] }, { ref: `${OPS}#4`, needs: [`${WEB}#3`] }];
	const kept = () => ({ parent: PARENT, plan: null, why: null, parts, state: "merging", since: 1, readAt: w.at, marks: {}, merged: { [`${API}#2`]: { pr: 50, at: 1, by: "gate" } }, stopped: null });
	const store = makeWorkSetStore({ redis: w.redis, now: () => w.at });
	await store.update(w.project, PARENT, kept);
	const { sets } = w.workers[0];
	const look = (pr) => sets.look({ kind: "github", repo: "acme/api", number: 2, runId: "run-late", pr, head: sha(API), merges: true, jobId: "j" });
	await look(50);
	assert.equal((await w.stored()).merged[`${API}#2`]?.by, "gate");
	await look(51);
	assert.equal((await w.stored()).merged[`${API}#2`], undefined, "another pull request of the same task is another change");
});

test("a set that stopped half way buys no review for a new run of its parts", { skip }, async (t) => {
	const w = await world(t, { grants: { [`${WEB}#3`]: { review: { flow: "review" } } } });
	await makeWorkSetStore({ redis: w.redis, now: () => w.at }).update(w.project, PARENT, () => ({ parent: PARENT, plan: null, why: null, parts: [{ ref: `${API}#2`, needs: [] }, { ref: `${WEB}#3`, needs: [] }], state: "partly", since: 1, readAt: w.at, marks: {}, merged: { [`${API}#2`]: { pr: 50, at: 1, by: "gate" } }, stopped: { ref: `${WEB}#3`, reason: "checks-failed", runId: "x", at: 1 } }));
	w.end(`${WEB}#3`);
	await w.run(15);
	assert.deepEqual([w.said(`${WEB}#3`), w.set(`${WEB}#3`).of, w.reviews], [["left", "set-partly-merged"], `${WEB}#3`, 0]);
});

test("a run is told the other parts and the branches theirs push to", { skip }, async (t) => {
	const w = await world(t);
	const ask = (number, repo = "acme/api") => w.workers[0].sets.besides({ kind: "github", repo, number });
	assert.equal(await ask(2), null);
	w.items = { items: [{ ref: PARENT, children: [`${API}#2`, `${WEB}#3`], blockedBy: [], parent: null }] };
	assert.deepEqual(await ask(2), [{ ref: `${WEB}#3`, branch: "pi/issue-3" }]);
	assert.equal(await ask(8), null);
	assert.equal(await ask(2, "other/repo"), null);
	assert.equal(w.reads, 0);
});

test("the store keeps the newest sets, forgets old ones, and two writers never lose a change", { skip }, async (t) => {
	const w = await world(t);
	const store = makeWorkSetStore({ redis: w.redis, now: () => w.at });
	const blank = { parent: null, plan: null, why: null, parts: [{ ref: `${API}#2`, needs: [] }], state: "open", since: 1, readAt: 1, marks: {}, merged: {}, stopped: null };
	for (let i = 1; i <= WORK_SETS_MAX + 3; i++) { w.at += 1; await store.update(w.project, `${API}#${i}`, () => blank); }
	const kept = await readWorkSets(w.redis, w.project, { now: w.at });
	assert.deepEqual([kept.length, kept[0].id, await store.read(w.project, `${API}#1`)], [WORK_SETS_MAX, `${API}#${WORK_SETS_MAX + 3}`, null]);
	await Promise.all(Array.from({ length: 5 }, (_, i) => store.update(w.project, `${API}#50`, (r) => ({ ...r, marks: { ...r.marks, [`${API}#${i}`]: { at: i } } }))));
	assert.equal(Object.keys((await store.read(w.project, `${API}#50`)).marks).length, 5);
	w.at += WORK_SET_KEPT_MS + 1;
	assert.deepEqual(await readWorkSets(w.redis, w.project, { now: w.at }), []);
	await store.update(w.project, `${API}#900`, () => blank);
	assert.equal(await w.redis.hlen(workSetKey(w.project)), 1);
});
