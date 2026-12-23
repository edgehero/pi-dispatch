import { FOLLOW_UP_HELD, FOLLOW_UP_STOPS, FOLLOW_UP_UNABLE, TASK_ENDED } from "../../src/follow-up.mjs";
import { makeFollowUps } from "../../src/follow-up-start.mjs";
import { makeFollowUpAsks } from "../../src/follow-up-asks.mjs";
import { applyLookFacts, lookAt } from "../../src/pr-look.mjs";
import { enqueueLateForgeJob } from "../../src/queue.mjs";
import { parseTriggers, triggersFileVersionFor } from "../../src/triggers.mjs";
import { emptyWorkRecord, mergeWorkRun, workRunOf } from "../../src/work-record.mjs";

/**
 * A deployment small enough to break rules in (issue #1309 part 3): one Forgejo repository with issue 12, the job's own
 * pull request 40 on `pi/issue-12`, a queue that remembers ids as BullMQ does, and the real look, record merge, follow-up
 * rules, engine and queue builder between them. The forge, the stores and the clock are the test's to move.
 */
export const START = Date.UTC(2026, 11, 13, 12);
export const MIN = 60_000;
export const BOT = 2;
export const PERSON = 3;
export const ITEM = "forgejo:acme/web#12";
/** The words each state may give: a test that meets another one fails, and docs/follow-ups.md explains exactly these. */
const WHYS = { held: FOLLOW_UP_HELD, unable: FOLLOW_UP_UNABLE, stopped: [...FOLLOW_UP_STOPS, TASK_ENDED, "person"], "would-stop": FOLLOW_UP_STOPS };
let commits = 0;
export const sha = () => (++commits).toString(16).padStart(40, "0");

export function followUpWorld({ run = {}, kind = "forgejo", acts = undefined, projects = null, triggers = null, deploymentCap = undefined } = {}) {
	const item = `${kind}:acme/web#12`;
	const w = {
		at: START, item, kind,
		file: triggers ?? [{ on: { type: "label", any: ["pi:fix"] }, run: { kind, flow: "fix", resume: true, maxCostUsd: "2.00", ...run } }],
		fileText: null,
		optedOut: false,
		forge: {
			self: BOT, tips: { main: sha(), "pi/issue-12": null }, pushes: {}, issue: { state: "open", title: "Title", body: "Body", authorWrites: true, author: PERSON, closedAt: null, labels: ["pi:fix"] },
			pr: null, failing: [], pending: 0, checksOver: false, checksUnread: false, mainUnread: false, down: null, calls: 0,
		},
		asks: new Set(), others: [], paused: false, pausedQueues: new Set(), added: [], placement: undefined, queue: new Map(), queued: [], enqueueFails: null, comments: [], logs: [], records: new Map(), schedules: [], storeFails: null, between: null,
	};
	const f = w.forge;
	const guard = () => { f.calls += 1; if (f.down !== null) throw f.down; };
	w.read = {
		async findWorkPullRequest() { guard(); return f.pr === null ? null : { number: f.pr.number, state: f.pr.state, draft: f.pr.draft, head: f.pr.head ?? f.tips[f.pr.branch], base: f.pr.base, authorId: f.pr.author }; },
		async lookPullRequestOf({ number }) { guard(); if (f.pr === null) return null; if (f.pr.number !== number) return { etag: null, number, state: "closed", draft: false, head: f.tips[f.pr.branch], branch: f.pr.branch, base: f.pr.base, authorId: f.pr.author, headRepo: f.pr.headRepo, mergeable: null, closedAt: w.at }; return { etag: null, number, state: f.pr.state, draft: f.pr.draft, head: f.pr.head ?? f.tips[f.pr.branch], branch: f.pr.branch, base: f.pr.base, authorId: f.pr.author, headRepo: f.pr.headRepo, mergeable: f.pr.state === "open" ? f.pr.mergeable : null, closedAt: f.pr.state === "open" ? null : w.at }; },
		async checkCountsOf() { guard(); if (f.checksUnread) return { etags: {}, state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [] }; if (f.checksOver) return { etags: {}, state: "unreadable", names: [], passed: 0, failed: 0, pending: 0, failing: [], tooMany: true }; const state = f.failing.length > 0 ? "failed" : f.pending > 0 ? "pending" : "passed"; return { etags: {}, state, names: f.failing.map((c) => c.name), passed: 1, failed: f.failing.length, pending: f.pending, failing: f.failing }; },
		async reviewStateOf() { guard(); return { etag: null, review: "none" }; },
		async itemStateOf() { guard(); return { etag: null, state: f.issue.state, closedAt: f.issue.closedAt }; },
		async defaultBranchOf() { guard(); return "main"; },
		async issueAuthorIdOf() { guard(); return f.issue.author; },
		async branchTipOf({ branch }) { guard(); return f.mainUnread && branch === "main" ? null : f.tips[branch] ?? null; },
		async pushedByOf({ branch, head }) { guard(); const last = f.pushes[branch]; return last !== undefined && last.head === head ? last.by : null; },
	};
	const forge = { kind, reads: async () => { guard(); return { request: async () => ({}) }; }, read: w.read, selfId: () => f.self };
	w.store = {
		async read(ref) { if (w.storeFails) return { error: w.storeFails }; return { record: w.records.has(ref) ? structuredClone(w.records.get(ref)) : null }; },
		async update(ref, change) {
			if (w.storeFails) return { error: w.storeFails };
			const current = w.records.has(ref) ? structuredClone(w.records.get(ref)) : null;
			if (current === null) return "gone";
			let next = change(current, w.at);
			// Someone else wrote the record between the read and the write: the store reads it again and asks once more.
			if (w.between !== null) {
				const between = w.between;
				w.between = null;
				await between();
				next = change(structuredClone(w.records.get(ref)), w.at);
			}
			if (next === null || JSON.stringify(next) === JSON.stringify(w.records.get(ref))) return "unchanged";
			w.records.set(ref, { ...structuredClone(next), gen: w.records.get(ref).gen + 1 });
			return "ok";
		},
		async schedule(ref, k, at) { w.schedules.push([ref, k, at]); return "ok"; },
	};
	// An id holds on one queue, as BullMQ keeps it: `added` says which each add went to, and the same id on another is a second job.
	const queueOn = (on) => ({ async add(name, data, opts) { if (w.enqueueFails) throw w.enqueueFails; w.added.push([opts.jobId, on]); const there = w.queue.get(opts.jobId); if (there === undefined || there.on !== on) { w.queue.set(opts.jobId, { data, state: "waiting", finishedOn: null, on }); w.queued.push({ id: opts.jobId, data, on }); } return { id: opts.jobId }; } });
	w.makeEngine = (over = {}) => makeFollowUps({
		store: w.store, now: () => w.at, log: (event, fields) => w.logs.push({ event, ...fields }), ...(acts !== undefined && { acts }), ...(deploymentCap !== undefined && { deploymentCap }),
		entries: () => parseTriggers(w.fileText ?? JSON.stringify({ version: triggersFileVersionFor({ triggers: w.file }), triggers: w.file }), "/t.json"),
		optedOut: () => w.optedOut,
		forges: { [kind]: forge },
		authorCanWrite: async () => { guard(); return f.issue.authorWrites; },
		readItem: async () => { guard(); return { state: f.issue.state, title: f.issue.title, body: f.issue.body, labels: f.issue.labels }; },
		asked: async () => { if (w.asks instanceof Error) throw w.asks; return w.asks.has("on-hold") ? "on-hold" : w.asks.size > 0; },
		busy: async (items, { except = null } = {}) => { if (w.others instanceof Error) throw w.others; return w.others.some((i) => items.has(i)) || [...w.queue].some(([id, j]) => id !== except && ["waiting", "active", "delayed"].includes(j.state) && j.data.target.number === 12); },
		queuePaused: async (on) => w.paused || w.pausedQueues.has(on),
		...(w.placement !== undefined && { placement: w.placement }),
		jobState: async (id, on = "pi-jobs") => (w.queue.get(id)?.on === on ? { state: w.queue.get(id).state, finishedOn: w.queue.get(id).finishedOn } : null),
		enqueue: (k, fields, on = "pi-jobs") => enqueueLateForgeJob(queueOn(on), k, fields),
		comment: async (target, text) => void w.comments.push({ number: target.target.number, text }),
		...over,
	});
	w.engine = w.makeEngine();
	w.forgeOfLook = forge;
	w.asksOf = makeFollowUpAsks({ store: w.store, now: () => w.at });
	w.record = () => w.records.get(item) ?? null;
	w.followUps = () => w.record()?.followUps ?? null;
	w.state = () => { const s = w.followUps()?.state ?? null; if (s !== null && Object.hasOwn(WHYS, s.word) && !WHYS[s.word].includes(s.why)) throw new Error(`"${s.word} ${s.why}" is in no list, so nothing explains it`); return s === null ? null : `${s.word}${s.why === null ? "" : ` ${s.why}`}`; };
	/** Someone moves a branch to a new commit. */
	w.push = (by, branch = "pi/issue-12") => { f.tips[branch] = sha(); f.pushes[branch] = { head: f.tips[branch], by }; return f.tips[branch]; };
	w.openPr = (over = {}) => { f.pr = { number: 40, state: "open", draft: false, branch: "pi/issue-12", base: "main", author: BOT, headRepo: "acme/web", mergeable: "clean", ...over }; };
	/** A run ends: it pushes unless told not to, and its record lands on the item as the worker's own hook writes it. */
	w.endRun = async ({ data = null, id = `run-${w.records.size}-${w.at}`, pushes = BOT, micros = 500_000, outcome = "completed", reason = null, engine = w.engine, started = true } = {}) => {
		if (pushes !== null) w.push(pushes);
		const job = { id, data: data ?? { kind, repo: "acme/web", flow: "fix", resume: true, target: { type: "issue", number: 12 }, trigger: { matched: { index: 0, type: "label", label: "pi:fix" } } } };
		const fact = workRunOf({ job, record: { jobId: id, outcome, reason, flow: "fix", endedAt: w.at, dollars: { settledMicros: micros }, budgetReserved: started }, final: true, runId: id });
		const current = w.records.get(item) ?? emptyWorkRecord(item, w.at);
		const merged = mergeWorkRun(current, fact, w.at);
		w.records.set(item, { ...merged, type: current.type ?? "issue", gen: current.gen + 1 });
		await engine.afterRun({ job, item, final: true, runId: id, outcome, reason, started });
		if (w.queue.has(id)) Object.assign(w.queue.get(id), { state: "completed", finishedOn: w.at });
	};
	/** One look, as the loop makes it: read, write, then the follow-ups. */
	w.look = async ({ engine = w.engine } = {}) => {
		const { facts } = await lookAt({ record: structuredClone(w.record()), forge, at: w.at });
		let written = null;
		await w.store.update(item, (current, at) => (written = applyLookFacts(current, facts, at)));
		return engine.consider({ item, record: structuredClone(written), forge });
	};
	w.wait = (ms) => { w.at += ms; return w; };
	w.fail = (...names) => { f.failing = names.map((name) => ({ name, conclusion: "failure", url: `https://ci.example/${name}`, summary: `${name} broke` })); };
	/** A worker takes the queued follow-up: its pickup's answer, and the job ended where that refused it. */
	w.pickup = async (job, { attemptsMade = 0, engine = w.engine } = {}) => {
		w.queue.get(job.id).state = "active";
		const got = await engine.checkPickup(job.data, { jobId: job.id, attemptsMade });
		if (got.refused !== undefined) await w.endRun({ data: job.data, id: job.id, pushes: null, micros: 0, outcome: "policy", reason: got.refused, started: false, engine });
		return got;
	};
	/** The queued follow-up runs and ends, pushing a fix (or not), with the checks as `after` leaves them. */
	w.runFollowUp = async (job, { pushes = BOT, after = null, micros = 500_000 } = {}) => { if (after !== null) after(); await w.endRun({ data: job.data, id: job.id, pushes, micros }); };
	return w;
}

/** A world whose first run opened pull request 40 and left it red: the moment a follow-up is due. */
export async function redWorld(options) {
	const w = followUpWorld(options);
	await w.endRun();
	w.openPr();
	w.fail("test");
	w.wait(5 * MIN);
	return w;
}
