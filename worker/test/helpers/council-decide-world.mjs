// Issue #1241: the world of one council that decides, on a real Valkey: both request stores, the council's and its switch as the worker has them,
// and around them the queue, the forge and the audit file as plain lists. `afterCount` runs once, after the votes were counted and before a settle asks
// anything again, `beforeRead` once, after the last thing somebody else had to say, and `beforeWrite` once, between what it read and its one step.
import { randomBytes } from "node:crypto";
import { approvalCouncilJobId, approvalDueKey, approvalTargetKey, makeApprovalStore } from "../../src/approval-state.mjs";
import { makeCouncilSwitches } from "../../src/council-decide.mjs";
import { COUNCIL_PREFIX, utcDay } from "../../src/council-record.mjs";
import { councilIdentity } from "../../src/council-settings.mjs";
import { makeQuestionStore, QUESTION_PREFIX, questionKeys } from "../../src/question-record.mjs";
import { questionContinuationJobId } from "../../src/question-runtime.mjs";
import { setAnswerOf } from "../../src/question-set.mjs";
import { questionSetText } from "../../src/request-contract.mjs";
import { makeSettled } from "../../src/settled.mjs";
import { makeWorkStore } from "../../src/work-record.mjs";
import { convention, councilWorld, hex, lookedAt, NOW, outputOf, setOutputOf, settingsOf } from "./council-world.mjs";

const RUN = randomBytes(6).toString("hex");
const own = new Set();
/** The members a world put in an index that others use too. */
const members = [];
/** A question asked under the names every other reader uses goes again with the rest: one left open starts the sweep of a worker another test builds. */
const goesAfter = (record) => { const keys = questionKeys(QUESTION_PREFIX); own.add(keys.record(record.id)).add(keys.item(record)); for (const key of [keys.open, keys.due, keys.check]) members.push([key, record.id]); };
let redis = null;
let made = 0;

/** The suite's Valkey, database 0, as the other store tests use it. Every key a world writes has the world's own prefix or is in `own`. */
export async function connectCouncils(url) {
	const { makeRedisClient } = await import("../../src/connection.mjs");
	const live = new URL(url);
	live.pathname = "/0";
	redis = makeRedisClient(live.toString());
	redis.on("error", () => {});
	return redis;
}
export async function closeCouncils() {
	if (redis === null) return;
	for (const key of [...own, ...(await redis.keys(`run:council-decide-${RUN}-*`))]) await redis.del(key);
	for (const [key, member] of members) await redis.zrem(key, member);
	await redis.quit();
}

/** `n` requests the council of `project` (its entry: the council and its repositories) would have settled, newest first, the ones at `missed` answered otherwise by the person. */
export const proofOf = ({ council, members: repositories }, { n = 10, missed = [], at = NOW } = {}) => Array.from({ length: n }, (_, i) => ({ id: hex(`proof ${i}`), at: at - (i + 1) * 60_000, ...councilIdentity(council, repositories), settles: true, look: true, outcomes: ["would-settle"], person: { agreed: !missed.includes(i) } }));
/** What the members answer where they agree, by the kind of request. */
export const agreeOn = (kind) => (kind === "approval" ? outputOf([["approve"], ["approve"], ["approve"], ["approve"]], { classed: convention("money"), looks: lookedAt(2, { act: "money" }) }) : outputOf([["per-key"], ["per-key"], ["per-key"], ["per-key"]]));

/**
 * One request of `kind` waiting in its own store, and the runtime of the worker that asks its council. `switched` false leaves the project with
 * the file's word alone. `questions` makes it a set of them (issue #1566), which a person answers with `world.answers(rows)`. `live` is one under the names every other reader uses, for what finds a council by itself (a cancel).
 * `of` is a question another world asks, `{ prefix, repo, id }`, in place of one of its own (issue #1567).
 */
export async function decideWorld(kind, { settings = settingsOf({ mode: "decide" }), switched = true, live = false, request: over = {}, questions = null, of = null } = {}) {
	const n = `${RUN}-${++made}`;
	const project = live ? `api-${n}` : "api";
	const prefix = live ? COUNCIL_PREFIX : `run:council-decide-${n}:`;
	const asked = of?.prefix ?? (live ? QUESTION_PREFIX : prefix);
	const repo = of?.repo ?? `acme/api-${n}`;
	const seams = (w) => {
		const now = () => w.clock.at;
		const raced = { ...Object.fromEntries(["get", "exists", "smembers", "zrangebyscore", "set"].map((name) => [name, (...a) => redis[name](...a)])), eval: async (...a) => { const act = w.beforeWrite; w.beforeWrite = null; if (act) await act(); const answer = await redis.eval(...a); if (w.lostAnswer) { w.lostAnswer = false; throw Object.assign(new Error("gone"), { code: "ECONNRESET" }); } return answer; } };
		w.approvals = makeApprovalStore({ redis, now });
		w.questions = makeQuestionStore({ redis, now, prefix: asked });
		w.switches = makeCouncilSwitches({ redis, now, prefix });
		const more = { openOnItem: (...a) => w.questions.openOnItem(...a), find: (...a) => w.approvals.find(...a) };
		const readable = (store, name) => ({ read: async (id) => (w.readable[name] ? store.read(id) : { error: "timeout" }), settle: store.settle, giveBack: store.giveBack, ...more });
		return {
			approvals: readable(makeApprovalStore({ redis: raced, now }), "approval"), questions: readable(makeQuestionStore({ redis: raced, now, prefix: asked }), "question"), switches: w.switches,
			// Issue #1568: whether how the item's task ends is asked, and what people settled on it.
			taskEnds: async (source) => { w.endsAsked = source; if (w.ends instanceof Error) throw w.ends; return typeof w.ends === "function" ? w.ends() : w.ends; },
			settledAnswers: (w.settledAnswers = makeSettled({ store: makeWorkStore({ redis, now, prefix: `run:council-decide-${n}:work:` }) })),
			settling: {
				projectsNow: () => { if (w.file instanceof Error) throw w.file; return w.file ?? w.projects; },
				hosts: async () => { const act = w.afterCount; w.afterCount = null; if (act) await act(); if (w.hosts instanceof Error) throw w.hosts; return w.hosts; },
				answerWaits: async (source) => { w.sourceAsked = source; const act = w.beforeRead; w.beforeRead = null; if (act) await act(); return w.answerWaits; },
				capped: (request) => { w.cappedAsked = request.continueJob; return w.capped; },
				seen: { read: () => { if (w.saw instanceof Error) throw w.saw; return w.saw; }, write: (id) => { if (!(w.saw instanceof Error)) w.saw = id; }, over: (id) => { w.saw = id; } },
				stop: async (asked) => { w.stopped.push(asked); if (w.stops instanceof Error) throw w.stops; return typeof w.stops === "function" ? w.stops(asked) : w.stops; },
				feed: (event, fields) => { w.feed.push([event, fields]); },
				audit: { append: (row) => { if (w.auditFails) throw new Error("disk full"); w.audit.push(row); } },
				enqueue: async (which, request) => { if (w.queueFails) throw new Error("queue"); w.adds++; const id = which === "approval" ? approvalCouncilJobId(request) : questionContinuationJobId(request, request.answer.actor.kind); if (!w.runs.has(id)) w.runs.set(id, request); },
				waitsPaused: async (which, request) => w.waitsPaused?.(which, request) ?? false,
				replyWay: (which, request) => { if (w.replyWay instanceof Error) throw w.replyWay; w.wayAsked = [which, request.kind]; return w.replyWay ?? null; },
				comment: async (_which, _request, text) => { if (w.commentFails) throw new Error("forge"); w.comments.push(text); },
			},
		};
	};
	const runtime = (w) => { Object.assign(w, { ends: false, afterCount: null, beforeRead: null, beforeWrite: null, lostAnswer: false, capped: true, saw: null, stopped: [], stops: "stopped", feed: [], hosts: [{ name: "a", jobDataVersion: 28 }], answerWaits: false, audit: [], runs: new Map(), adds: 0, comments: [] }); return seams(w); };
	const world = await councilWorld({ settings, redis, prefix, project, members: [`github:${repo}`], runtime });
	Object.assign(world, { kind, prefix, repo, settings, project });
	world.entry = () => world.projects[0];
	/** The switch on by a person's Confirm, on ten requests this council got right, or on `records`. */
	world.open = (records = proofOf(world.entry()), over = {}) => world.switches.open({ project: world.entry(), records, by: "ops", uncapped: [], ...over });
	/** A person's answer beside this council, straight onto its switch. */
	world.miss = (id, over = {}) => world.switches.count({ project, id: hex(id), at: NOW, agreed: false, ...councilIdentity(settings, world.entry().members), ...over });
	if (switched) { const opened = await world.open(); if (!opened.ok) throw new Error(JSON.stringify(opened)); }
	const item = { kind: "github", repo, target: { type: "issue", number: 131 } };
	if (kind === "approval") {
		const request = { requestId: hex(`approval ${n}`), runId: `gh-${n}`, ...item, action: "budget-raise", toolCallId: "call-1", configDigest: "abc", sessionKey: "session-1", sessionDigest: hex("session"), host: `host-${n}`, createdAt: NOW - 5000, expiresAt: NOW + 3_600_000, summary: "The suite needs a second pass.", resumeJob: { ...item, flow: "fix", resume: true, gates: ["budget-raise"], gateBudgetRaiseUsd: "5.00", maxCostUsd: "2.00", trigger: { deliveryId: "d-1", matched: { type: "label", index: 0 }, sender: { id: 7 } } }, ...over };
		for (const key of [`run:approval:request:${request.requestId}`, approvalTargetKey(request), approvalDueKey(request.host)]) own.add(key);
		const got = await world.approvals.publish(request);
		if (!got.ok) throw new Error(JSON.stringify(got));
		Object.assign(world, { id: request.requestId, generation: 0, host: request.host, person: (value = "declined", decisionId = "person-1") => world.approvals.decide({ requestId: request.requestId, decisionId, decision: value, actor: { kind: "operator", id: "ops" }, text: "" }) });
	} else if (of !== null) Object.assign(world, { id: of.id, generation: 1 });
	else {
		const got = await world.questions.publish({ ...item, flow: "triage", key: "limits", cue: "decision", options: "choice", choices: [{ key: "per-key", label: "Per API key" }, { key: "per-account", label: "Per account" }], mode: "fresh", runId: `gh-${n}`, at: NOW - 5000, text: "Per API key, or per account?", triggerIndex: 2, configDigest: hex("trigger"), continueJob: { ...item, flow: "triage", awaitInput: true, trigger: { deliveryId: "d-1", matched: { type: "label", index: 2 }, sender: { id: 7 } } }, queue: "pi-jobs", ...(questions === null ? {} : { options: "free-text", choices: undefined, text: questionSetText(questions), request: { questions } }), ...over });
		if (!got.ok) throw new Error(JSON.stringify(got));
		const { id } = got.record;
		if (live) goesAfter(got.record);
		Object.assign(world, { id, generation: 1, person: (choice = "per-account", decisionId = "person-1") => world.questions.answer({ id, generation: 1, decisionId, actor: { kind: "operator", id: "ops" }, choice, text: "Chosen", continuation: questionContinuationJobId(got.record) }), answers: (rows, decisionId = "person-1") => world.questions.answer({ id, generation: 1, decisionId, actor: { kind: "operator", id: "ops" }, text: setAnswerOf(questions, rows).text, continuation: questionContinuationJobId(got.record) }) });
	}
	const ask = world.ask;
	world.ask = () => ask({ kind, id: world.id, generation: world.generation });
	/** Ask, and run the council's job with members that agree, or `output`. */
	world.decide = async (steps = {}, output = questions === null ? agreeOn(kind) : setOutputOf(Array(4).fill(questions.map((q) => q.choices?.[0]?.key ?? null)), questions)) => { const { council } = await world.ask(); world.council = council; if (live) { for (const key of ["r", "t", "i"]) own.add(`${prefix}${key}:${council}`); for (const key of ["p", "d", "decide"]) own.add(`${prefix}${key}:${project}`); own.add(`${prefix}once:settled:${council}`).add(`${prefix}day:${project}:${utcDay(NOW)}`); for (const key of ["open", "waiting"]) members.push([`${prefix}${key}`, council]); } return world.run(output, steps); };
	world.request = async () => (kind === "approval" ? (await world.approvals.read(world.id)).request : (await world.questions.read(world.id)).record);
	/** Who decided the request, `null` while it waits. */
	world.by = async () => { const request = await world.request(); return request?.decision?.actor?.kind ?? request?.answer?.actor?.kind ?? null; };
	/** The run that went on asks the same thing again: the question under its key, or another raise on the item. */
	world.askAgain = async ({ key = "limits", text = null } = {}) => {
		if (kind === "question") {
			const record = (await world.questions.read(world.id)).record;
			await world.questions.claim({ id: world.id, generation: world.generation, jobId: record.answer.continuation });
			const got = await world.questions.publish({ ...item, flow: "triage", key, cue: "decision", options: "choice", choices: record.choices, mode: "fresh", runId: record.answer.continuation, at: world.clock.at, text: text ?? record.text, triggerIndex: 2, configDigest: hex("trigger"), continueJob: record.continueJob, queue: "pi-jobs" });
			if (live) goesAfter(got.record);
			world.id = got.record.id;
			world.generation = got.record.generation;
			return;
		}
		const { state: _state, decision, version: _version, jobId: _jobId, ...request } = (await world.approvals.read(world.id)).request;
		await world.approvals.claim({ requestId: world.id, jobId: decision.decisionId });
		await world.approvals.finish({ requestId: world.id, jobId: decision.decisionId });
		world.id = hex(`again ${world.id}`);
		own.add(`run:approval:request:${world.id}`);
		const got = await world.approvals.publish({ ...request, requestId: world.id, runId: decision.decisionId, createdAt: world.clock.at - 1 });
		if (!got.ok) throw new Error(JSON.stringify(got));
	};
	/** The stored request with other words, in the one field its council read, as no store here writes it. */
	world.reword = async (words) => { const key = kind === "approval" ? `run:approval:request:${world.id}` : `${asked}q:${world.id}`; const raw = JSON.parse(await redis.get(key)); await redis.set(key, JSON.stringify({ ...raw, [kind === "approval" ? "summary" : "text"]: words })); };
	world.record = () => world.store.read(world.council);
	world.held = async () => (await world.switches.read(project)).held;
	return world;
}
