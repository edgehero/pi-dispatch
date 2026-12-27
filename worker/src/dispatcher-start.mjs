/**
 * What a learning automation may start (issue #1268, `CONST-TRIGGER-AUTHOR-GATE` "Dispatcher exception", `DES-DISPATCHER-STARTS`).
 * A workflow's step names one of the starts its list holds (`workflow.starts`, a list a person wrote), and nothing else: never an
 * issue, a repository, a model or a limit. What it works on follows from the event the workflow has, by the watch rule's own words:
 *
 *   - an `investigation` runs that watch rule's reviewed, read-only investigation on the event. It is real at once, with its cap held
 *     inside the workflow's own dollar limit.
 *   - an `automation` is a label automation, which changes code. It works on the one issue the event's watch rule keeps
 *     (`run.issue`), and on no other; an event whose rule keeps none starts no such job. It begins in SHADOW: every check is made and
 *     what it would have started is written down, for a person to call right or wrong. After nine right of the newest ten a person may
 *     let that one automation start (`dispatcher-start-on`), under what is set at that moment: a change to the step's instruction or
 *     model, to the list, or to the automation itself puts it back in shadow and starts the count again (`startDigestOf`).
 *
 * Every check is made fresh, just before a start, and again for the switch, the list and the stop when the job is picked up
 * (`checkStart`): nothing stopped every start, the learning automation is not paused, the automation is there and on, the queue and
 * its pause windows do not hold it, the issue is open, nothing works on it (no job queued or running, no question parked, no open pull
 * request that closes it), and its own daily limit. Deployment, project and other budgets are the pickup's, as for every job.
 *
 * ONCE. A start is written down before anything else happens for it, under an id made of the workflow, the step and the name; an issue
 * is asked for once in a workflow (the workflow's record, one compare-and-set); and the job's id is the start's, so a start tried again
 * after a crash asks the queue for the same job. A start that cannot be written down does not happen, and neither does one whose row in
 * the audit file cannot be appended.
 *
 * What it starts can start nothing through it: an investigation's event reaches no learning automation, and a code job merges only by
 * its own automation's merge grant. Nothing here merges, comments a word of a model's, or reads one: the note on the issue is fixed.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { START_LIMITS } from "./dispatcher-contract.mjs";
import { START_OPEN_PHASES, STARTS_KEPT, startIdOf } from "./dispatcher-start-store.mjs";
import { DISPATCHER_STARTED_BY } from "./dispatcher-start-job.mjs";
import { updateWorkflow } from "./dispatcher-workflow-runtime.mjs";
import { labelDeferredStart } from "./deferred-start.mjs";
import { forgeDeliveryJobId } from "./job-id.mjs";
import { parseUsdMicros } from "./money.mjs";
import { LABEL_EVENT, driveRunFields, driveScopeOf } from "./roadmap-drive-start.mjs";
import { automationDigest, queuedByOf } from "./trigger-identity.mjs";
import { asWritten, isOff, parseTriggersDocument } from "./triggers.mjs";
import { outOfSight } from "./unseen.mjs";

/** How long one read of a forge before a start may take. */
export const START_READ_TIMEOUT_MS = 15_000;
/** A start nobody wrote for this long is looked at again (`sweep`): a worker that stopped half-way left it. */
export const START_SWEEP_AFTER_MS = 2 * 60_000;
const DAY_MS = 86_400_000;
const names = (dispatcher) => dispatcher?.workflow?.starts ?? [];
const ordered = (v) => (Array.isArray(v) ? v.map(ordered) : v !== null && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, ordered(v[k])])) : v);

/** The entry of a file an automation's name stands for, as it is written (switched off or not), and its row; null where not exactly one has it. */
export function automationNamed(doc, name) {
	const all = (doc?.triggers ?? []).map((entry, index) => ({ entry, index })).filter(({ entry }) => asWritten(entry).name === name || entry.name === name);
	return all.length === 1 ? all[0] : null;
}

/**
 * What a person let an automation start under (issue #1268): the step's instruction and model, the whole list, and the automation as the
 * file has it. Any change to one of them is another thing than the one that was judged.
 */
export function startDigestOf(doc, dispatcher, name) {
	const named = automationNamed(doc, name);
	if (named === null || !dispatcher?.workflow) return null;
	const { task, model } = dispatcher.workflow.step;
	return createHash("sha256").update(JSON.stringify(ordered({ task, model, starts: names(dispatcher), automation: automationDigest(asWritten(named.entry)) }))).digest("hex");
}

/** What one run of a watch rule's investigation may cost at most, in micros: the cap a start of it holds. */
const capOf = (doc, id) => parseUsdMicros(watchRuleOf(doc, id).run.maxCostUsd);
const watchRuleOf = (doc, id) => (doc.triggers ?? []).map(asWritten).find((t) => t.on.type === "watch" && t.on.id === id);

/** One row a start, in a file of the month: `append` throws where it cannot write, and then nothing starts. */
export function makeStartAudit({ logsDir, fs = nodeFs }) {
	const dir = join(logsDir, "dispatcher-starts");
	return {
		append(row) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${String(row.at).slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
		},
	};
}

/**
 * Keeps what a step proposed (issue #1268, `DES-DISPATCHER-TRIGGER-PROPOSALS`): a schedule in the model's own words, already held to its
 * bounds, with every secret this run knew taken out, for a person to read. One that holds a character a reader does not see, or that is
 * no schedule at all, is not kept: a person would sign for what they cannot see. Nothing reads one as configuration.
 */
export function makeProposer({ store, log = () => {} }) {
	return async function propose({ dispatcherId, wfId, step, proposal, redact = (text) => text }) {
		const { title, why, schedule, task, maxTurns } = proposal;
		const words = { title: redact(title.trim()), why: redact(why.trim()), pattern: schedule.trim().replace(/ +/g, " "), task: redact(task.trim()) };
		const verdict = Object.values(words).some((text) => outOfSight(text) !== null) || !/^[0-9A-Za-z*,/#?LW -]{9,100}$/.test(words.pattern)
			? "refused" : (await store.propose(dispatcherId, { ...words, ...(maxTurns !== undefined ? { maxTurns } : {}), from: { wf: wfId, step } })).verdict;
		log("dispatcher_proposal", { dispatcher: dispatcherId, verdict });
		return verdict;
	};
}

/**
 * `store` the starts (`makeStartStore`), `workflows` the workflows' store, `readWatchIssue(args)` the issue a watch rule keeps for an
 * event, `readFinding(id)` whether the event is still kept, `readItem(scope, number)` the issue as the forge has it now,
 * `closedBy(member)` the open items of a repository (`{ items, repos }`, whose pull requests say what they close), `busyRefs()` what is
 * being worked, `queuePaused()`, `pauseHold(target)`, `isPaused(id)` the learning automation's own pause, `enqueueForge(kind, fields,
 * queue)`, `enqueueInvestigation({ findingId, ruleId, start })`, `placement` as the drive's, `jobState(jobId, queue)`, `audit`, `note`.
 */
export function makeDispatcherStarter({ store, workflows, triggersPath, readFile = nodeFs.readFileSync, readWatchIssue, readFinding, readItem, projectIdOf, closedBy, busyRefs, queuePaused = async () => false, pauseHold = () => false, isPaused = async () => false, enqueueForge, enqueueInvestigation, placement = { place: async () => ({}), away: async () => false }, jobState = async () => "unknown", audit, note = async () => {}, now = Date.now, log = () => {}, readTimeoutMs = START_READ_TIMEOUT_MS }) {
	const document = () => parseTriggersDocument(readFile(triggersPath, "utf8"), triggersPath);
	const bounded = (promise) => {
		let timer;
		return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Object.assign(new Error("a read before a start timed out"), { code: "timeout" })), readTimeoutMs); })]).finally(() => clearTimeout(timer));
	};
	const no = (reason) => ({ no: reason });

	/** The issue the event's watch rule keeps, by that rule as the file has it now: `{ kind, repo, number, ref }` or `{ no }`. */
	async function issueOf(doc, event) {
		if (typeof event?.fingerprint !== "string") return no("no-event");
		const rule = watchRuleOf(doc, event.ruleId);
		const target = rule?.on.source === event.source ? rule.run.issue : undefined;
		if (!target) return no("no-issue");
		const kept = await readWatchIssue({ target, source: event.source, ruleId: event.ruleId, fingerprint: event.fingerprint });
		if (kept?.state !== "mapped" || kept.issueId === null) return no("no-issue");
		return { kind: target.kind, repo: target.repo, number: Number(kept.issueId), ref: `${target.kind}:${target.repo}#${kept.issueId}` };
	}

	/** How often a start of this name counted today (UTC): a full page that begins today counts as over, never as unknown. */
	async function overDay(id, listed, own) {
		const rows = (await store.recent(id)).filter((r) => r.id !== own);
		const day = Math.floor(now() / DAY_MS) * DAY_MS;
		const today = rows.filter((r) => (r.judgedAt ?? r.at) >= day && r.kind === listed.kind && r.name === listed.name && (r.phase === "would" || r.phase === "started" || r.phase === "starting" || r.phase === "ended")).length;
		return today >= listed.maxPerDay || (rows.length >= STARTS_KEPT - 1 && rows.at(-1).at >= day);
	}

	/** Whether the workflow set aside what an investigation may cost now: its cap was held when it was asked for, and a person may have raised it since. */
	async function capHeld(doc, record) {
		const asked = (await workflows.read(record.dispatcher, record.wf))?.children?.find((c) => c.id === record.id);
		return Number.isSafeInteger(asked?.capMicros) && watchRuleOf(doc, record.name) !== undefined && capOf(doc, record.name) <= asked.capMicros;
	}

	/** Every check but the switch: `{ no }`, or what is needed to start it. */
	async function checks(doc, dispatcher, listed, record) {
		if ((await store.stopped()) !== null) return no("stopped");
		if (await isPaused(dispatcher.id)) return no("dispatcher-paused");
		if (await queuePaused()) return no("paused");
		if (listed.kind === "investigation") {
			const rule = (doc.triggers ?? []).find((t) => asWritten(t).on.type === "watch" && asWritten(t).on.id === listed.name);
			if (!rule) return no("automation-gone");
			if (isOff(rule)) return no("automation-off");
			if (pauseHold({ kind: "local", folder: asWritten(rule).run.folder })) return no("paused");
			if (typeof record.event?.findingId !== "string") return no("no-event");
			if (!(await readFinding(record.event.findingId))) return no("event-gone");
			if (!(await capHeld(doc, record))) return no("cap-changed");
			if (await overDay(dispatcher.id, listed, record.id)) return no("day-limit");
			return { rule };
		}
		const named = automationNamed(doc, listed.name);
		if (named === null) return no("automation-gone");
		if (isOff(named.entry)) return no("automation-off");
		const issue = await issueOf(doc, record.event);
		if (issue.no) return issue;
		// The issue the workflow asked for, and no other: a mapping that moved since is another issue.
		if (record.ref !== undefined && record.ref !== issue.ref) return no("no-issue");
		const member = `${issue.kind}:${issue.repo}`;
		if (pauseHold({ kind: issue.kind, repo: issue.repo })) return no("paused");
		const scope = await bounded(driveScopeOf({ member, ref: issue.ref, trigger: named.entry, projectIdOf }));
		if (!scope) return no("unread");
		const item = await bounded(Promise.resolve(readItem(scope, issue.number)));
		if (item?.state !== "open") return no("not-open");
		if ((await busyRefs()).has(issue.ref)) return no("busy");
		const read = await bounded(Promise.resolve(closedBy(member)));
		if ((read?.items ?? []).some((i) => i?.kind === "pr" && Array.isArray(i.closes) && i.closes.includes(issue.ref))) return no("open-pull-request");
		const row = (read?.repos ?? []).find((r) => r?.member === member);
		// A repository not read whole may hold a pull request this did not see, and two people on one issue is what this check is for.
		if (row?.state !== "read" || row.cut === true) return no("unread");
		if (await overDay(dispatcher.id, listed, record.id)) return no("day-limit");
		return { named, issue, scope, item };
	}

	/** What the workflow's own record says of a start, changed with its money: a start that will not run gives its hold back. */
	const child = (record, state, extra = {}, money = null) => updateWorkflow(workflows, record.dispatcher, record.wf, (r) => {
		const at = (r?.children ?? []).findIndex((c) => c.id === record.id);
		if (at < 0) return null;
		const c = r.children[at];
		if (["not", "ended"].includes(c.state)) return null;
		const held = c.held === true ? c.capMicros : 0;
		const settled = ["not", "ended"].includes(state) && held > 0;
		const { held: _held, ...rest } = c;
		return {
			...r,
			children: r.children.map((x, i) => (i === at ? { ...(settled ? rest : c), state, ...extra } : x)),
			...(settled ? { heldMicros: Math.max(0, (r.heldMicros ?? 0) - held), spentMicros: (r.spentMicros ?? 0) + (state === "not" ? 0 : money ?? held) } : {}),
		};
	});
	// Only from where it was read: a second worker that finds the issue busy because the first one just started this writes nothing.
	const refuse = async (record, reason) => {
		// The workflow first, so that a worker that stops in between leaves a start the next look refuses again, and never a hold nobody gives back.
		if (!START_OPEN_PHASES.includes(record.phase) || (await store.read(record.dispatcher, record.id))?.phase !== record.phase) return { outcome: "settled" };
		await child(record, "not", { reason });
		await store.update(record.dispatcher, record.id, (r) => (r.phase === record.phase ? { ...r, phase: "not", reason } : null));
		return { outcome: "not", reason };
	};

	/** The id its job has or would have, the same however often it is queued. */
	const jobIdOf = (record) => (record.kind === "investigation" ? `watch-start-${record.id}` : forgeDeliveryJobId(record.ref.slice(0, record.ref.indexOf(":")), record.delivery));

	/** Put the job of a start that is written down as `starting` in the queue: its id is the start's, so twice is once. */
	async function queueIt(record, found) {
		if (record.kind === "investigation") return enqueueInvestigation({ findingId: record.event.findingId, ruleId: record.name, start: { dispatcher: record.dispatcher, workflow: record.wf, id: record.id } });
		const { named, scope, item, issue } = found;
		const { entry, index } = named;
		const deferredStart = labelDeferredStart(item.labels, { any: entry.on?.any, all: entry.on?.all, none: entry.on?.none });
		const queued = await enqueueForge(scope.kind, {
			repo: scope.repo,
			...(scope.projectId !== undefined && { projectId: scope.projectId }),
			target: { type: "issue", number: issue.number, title: item.title, body: item.body },
			...driveRunFields(entry.run, entry.on, scope.repo),
			...(deferredStart !== undefined && { deferredStart }),
			queuedBy: queuedByOf(entry),
			trigger: { event: LABEL_EVENT[scope.kind], action: DISPATCHER_STARTED_BY, deliveryId: record.delivery, sender: {}, matched: { index, type: "label" } },
			startedBy: DISPATCHER_STARTED_BY,
			dispatcherStart: { dispatcher: record.dispatcher, workflow: record.wf, step: record.step, id: record.id },
		}, record.queue);
		return queued?.jobId ?? null;
	}

	return {
		/**
		 * The step's asks written down, before the workflow's own record names them: `[{ id, name, kind, step, key, capMicros?, no? }]`, one
		 * a listed or unlisted name, in the order asked. Throws where one could not be written, and then none of them happens.
		 */
		async ask({ doc, dispatcher, wfId, step, asked, event }) {
			const out = [];
			for (const name of [...new Set(asked)].slice(0, START_LIMITS.starts)) {
				const listed = names(dispatcher).find((s) => s.name === name);
				const id = startIdOf({ dispatcherId: dispatcher.id, wfId, step, name });
				const kind = listed?.kind ?? "automation";
				const issue = kind === "automation" && listed ? await issueOf(doc, event).catch(() => no("unread")) : null;
				const digest = kind === "automation" && listed ? startDigestOf(doc, dispatcher, name) : null;
				const reason = listed === undefined ? "not-listed" : issue?.no ?? null;
				const base = { wf: wfId, step, name, kind, ...(event ? { event } : {}), ...(issue?.ref !== undefined ? { ref: issue.ref } : {}), ...(digest !== null ? { digest } : {}) };
				await store.ask(dispatcher.id, id, base);
				if (reason !== null) await store.update(dispatcher.id, id, (r) => (r.phase === "asked" ? { ...r, phase: "not", reason } : null));
				const cap = kind === "investigation" && listed ? capOf(doc, name) : null;
				out.push({ id, name, kind, step, state: reason === null ? "asked" : "not", ...(reason !== null ? { reason } : {}), key: issue?.ref ?? `${name} ${event?.findingId ?? ""}`, ...(cap !== null ? { capMicros: cap } : {}) });
			}
			return out;
		},

		/** The workflow's record refused a start (asked for before, or past its dollar limit): its own record says so. */
		async refusedByWorkflow(dispatcherId, startId, reason) {
			await store.update(dispatcherId, startId, (r) => (r.phase === "asked" ? { ...r, phase: "not", reason } : null));
		},

		/** One start from where it stands: check, write down, queue. `{ outcome, reason?, jobId? }`; never throws. */
		async go(dispatcherId, startId) {
			let record = null;
			let turn = null;
			try {
				record = await store.read(dispatcherId, startId);
				if (record === null || !["asked", "starting"].includes(record.phase)) return { outcome: "settled" };
				// Written down as starting by a worker that stopped before it said more: its job is asked for by its own id first. One that is
				// there was started, whatever changed since, and only its end settles it. Only a start with no job is judged, and judged whole.
				const again = record.phase === "starting";
				if (again) {
					const jobId = jobIdOf(record);
					const state = await bounded(Promise.resolve(jobState(jobId, record.queue)));
					if (typeof state !== "string" || state === "unknown") throw Object.assign(new Error("the job of a start could not be read"), { code: "job-unread" });
					if (state !== "missing") return await this.started(record, jobId);
				}
				// One start of an automation at a time is judged and written, so two of one moment cannot both be the day's last.
				if (!(await store.turn(dispatcherId, record.name, startId))) return { outcome: "later" };
				turn = record.name;
				// Read again now that nobody else judges it: another worker may have settled it since.
				const phase = record.phase;
				record = await store.read(dispatcherId, startId);
				if (record?.phase !== phase) return { outcome: "settled" };
				const doc = document();
				const dispatcher = doc.dispatchers?.[dispatcherId];
				const listed = dispatcher?.mode === "workflow" ? names(dispatcher).find((s) => s.name === record.name && s.kind === record.kind) : undefined;
				const flow = await workflows.read(dispatcherId, record.wf);
				// A refusal a worker stopped halfway through: the workflow has its hold back, so it stays refused, whatever changed since.
				const settled = flow?.children?.find((c) => c.id === startId && c.state === "not");
				if (settled !== undefined) return await refuse(record, settled.reason);
				if (listed === undefined) return await refuse(record, "not-listed");
				// A person who cancelled the workflow ended what it had only asked for.
				if (["cancelled", "refused", "expired"].includes(flow?.phase)) return await refuse(record, "workflow-ended");
				const found = await checks(doc, dispatcher, listed, record);
				if (found.no) return await refuse(record, found.no);
				const digest = record.kind === "automation" ? startDigestOf(doc, dispatcher, record.name) : null;
				const on = record.kind === "investigation" || (await store.switchOf(dispatcherId, record.name))?.digest === digest;
				if (!on && again) return await refuse(record, "switched-off");
				if (!on) {
					// Shadow: every check held, and nothing is started. It is what a person calls right or wrong.
					const out = await store.update(dispatcherId, startId, (r) => (r.phase === "asked" ? { ...r, phase: "would", digest, judgedAt: now() } : null));
					if (out !== null) await child(record, "would");
					return { outcome: "would" };
				}
				const delivery = `dispatcher-${startId}`;
				const placed = again ? { queue: record.queue } : record.kind === "automation" ? await placement.place(forgeDeliveryJobId(found.scope.kind, delivery), driveRunFields(found.named.entry.run, found.named.entry.on, found.scope.repo)) : {};
				if (await placement.away(placed.queue)) return await refuse(record, "paused");
				// Two learning automations may follow the same event: the first to take the issue has it.
				if (record.ref !== undefined && !(await store.claim(record.ref, startId))) return await refuse(record, "busy");
				if (!again) {
					try {
						audit.append({ at: new Date(now()).toISOString(), outcome: "dispatcher-start", dispatcher: dispatcherId, workflow: record.wf, step: record.step, start: startId, kind: record.kind, name: record.name, ...(record.ref !== undefined ? { ref: record.ref } : {}), writer: { kind: DISPATCHER_STARTED_BY } });
					} catch {
						return await refuse(record, "unrecorded");
					}
					record = await store.update(dispatcherId, startId, (r) => (r.phase === "asked" ? { ...r, phase: "starting", judgedAt: now(), ...(digest !== null ? { digest } : {}), delivery, ...placed } : null));
					// Another worker's sweep took it: that one starts it.
					if (record === null) return { outcome: "settled" };
				} else {
					// The day it is started on is the day it counts for.
					record = await store.update(dispatcherId, startId, (r) => (r.phase === "starting" ? { ...r, judgedAt: now() } : null));
					if (record === null) return { outcome: "settled" };
				}
				return await this.queue(record, found);
			} catch (error) {
				log("dispatcher_start_unavailable", { dispatcher: dispatcherId, code: typeof error?.code === "string" ? error.code : "error" });
				// Written down and not started: the next sweep looks again, and one nobody could read in a day ends there.
				// One that may have a job keeps its hold spent: nobody can say that it cost nothing.
				if (record !== null && now() - (record.at ?? 0) > DAY_MS) await (record.phase === "starting" ? this.ended({ dispatcher: dispatcherId, id: startId }, { ran: true }) : refuse(record, "unread")).catch(() => {});
				return { outcome: "later" };
			} finally {
				if (turn !== null) await store.turnOver(dispatcherId, turn, startId).catch(() => {});
			}
		},

		/** The job, then the record of it. */
		async queue(record, found) {
			const jobId = await queueIt(record, found);
			const out = await this.started(record, jobId);
			log("dispatcher_started", { dispatcher: record.dispatcher, kind: record.kind, jobId });
			if (record.kind === "automation") await Promise.resolve(note(found.scope, found.issue.number, `pi-dispatch's learning automation ${record.dispatcher} started a run on this issue. The watch rule ${record.event.ruleId} keeps this issue for the event the automation follows, and a person let it start this kind of run.`)).catch(() => {});
			return out;
		},

		/** The record of a job that is in the queue, or was. */
		async started(record, jobId) {
			await store.update(record.dispatcher, record.id, (r) => (r.phase === "starting" ? { ...r, phase: "started", jobId, startedAt: now() } : null));
			await child(record, "on", { jobId });
			return { outcome: "started", jobId };
		},

		/** At a job's pickup: whether what was started may still run. A read that fails is a no. */
		async checkStart(job) {
			const ref = job?.dispatcherStart ?? job?.watch?.start;
			if (!ref) return false;
			const record = await store.read(ref.dispatcher, ref.id);
			if (record === null || !["starting", "started"].includes(record.phase) || record.wf !== ref.workflow) return false;
			if ((await store.stopped()) !== null) return false;
			const doc = document();
			const dispatcher = doc.dispatchers?.[ref.dispatcher];
			if (!names(dispatcher).some((s) => s.name === record.name && s.kind === record.kind)) return false;
			if (record.kind === "investigation") return capHeld(doc, record);
			return (await store.switchOf(ref.dispatcher, record.name))?.digest === startDigestOf(doc, dispatcher, record.name);
		},

		/**
		 * A started job ended: `ran` whether a container did, `costMicros` what it is known to have cost (null keeps the whole hold spent).
		 * Settles the workflow's hold once.
		 */
		async ended(ref, { ran, ok = false, costMicros = null, reason = null, jobId = null }) {
			const record = await store.read(ref.dispatcher, ref.id);
			if (record === null || !["starting", "started"].includes(record.phase)) return null;
			if (!ran) return refuse(record, reason === "dispatcher-start-off" ? "switched-off" : "refused-at-pickup");
			// The money first: a worker that stops here leaves a start the sweep ends again, and the workflow settles a start once.
			await child(record, "ended", { ok }, costMicros);
			return store.update(ref.dispatcher, ref.id, (r) => (["starting", "started"].includes(r.phase) ? { ...r, phase: "ended", ok, ...(jobId !== null ? { jobId } : {}), ...(costMicros !== null ? { costMicros } : {}), endedAt: now() } : null));
		},

		/**
		 * Every few minutes: a start a stopped worker left behind goes on from where it stands, one the workflow's record never named does
		 * not happen, and one whose job is gone from the queue ends with its hold kept, since nobody can say what it spent.
		 */
		async sweep() {
			let open = [];
			try {
				open = await store.open(now() - START_SWEEP_AFTER_MS);
			} catch {
				return;
			}
			for (const { id, startId } of open) {
				try {
					const record = await store.read(id, startId);
					if (record === null) {
						await store.forget(id, startId);
						continue;
					}
					if (record.phase === "started") {
						const state = await jobState(record.jobId, record.queue);
						if (["missing", "completed", "failed"].includes(state)) await this.ended({ dispatcher: id, id: startId }, { ran: true });
						continue;
					}
					if (record.phase === "asked") {
						const wf = await workflows.read(id, record.wf);
						const mine = (wf?.children ?? []).find((c) => c.id === startId);
						if (mine?.state !== "asked") {
							await refuse(record, mine?.reason ?? "not-asked");
							continue;
						}
					}
					await this.go(id, startId);
				} catch (error) {
					log("dispatcher_start_sweep_failed", { dispatcher: id, code: typeof error?.code === "string" ? error.code : "error" });
				}
			}
		},
	};
}
