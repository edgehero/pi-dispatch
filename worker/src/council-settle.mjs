/**
 * A project's council settles a request with no person (issue #1241, `REQ-PROJECT-COUNCIL`, `CONST-TRIGGER-AUTHOR-GATE`'s council
 * clause): the last step of a council that decides, after its votes met every condition. Here and nowhere else a paid run goes on by
 * something that is no person's word, so this file is read as the author gate is.
 *
 * ASKED AGAIN, ALL OF IT, IN THE STEP THAT WRITES. The votes took minutes, and whatever they stood on may have moved. First what only
 * somebody else can say: every live worker reads a council's decision, the item is open and says what the members read, the trigger still
 * declares it, and no other job is on that item, which may be a person's answer waiting for its slot. Then the request, the council's record and the switch are read, and `judge`
 * says from those bytes and the projects file on disk, with no wait between, whether the council still decides this: the file's mode, the
 * settings it voted under, the switch, its bar, the request's words, and the whole count once more. The store's script compares those
 * bytes and writes the decision and the record in one step. Whatever is missing, unreadable or moved leaves the request to its person.
 *
 * A RUN THAT ASKS AGAIN IS A LOOP NOBODY SEES. What a council settled on an item it does not settle there again (`askOf`, by the question's words and never by the
 * key an agent gave it), it settles at most three requests of an item in 35 days whatever their words, and at most ten of a project in the last 24 hours
 * by Valkey's own clock (`COUNCIL_SETTLES`). And no run goes on by it that has no dollar cap at all: asked here, and again by the worker that takes the run,
 * whose own `PI_MAX_COST_USD` is the one it gets (`giveBack`).
 *
 * ONCE. Only the council's own collect settles, right after its votes. A worker that dies before the write leaves a record that says what
 * the council would have settled, and nothing tries again: a retry, a sweep and a second council never settle. A worker that dies after the write leaves a
 * decided request, and `carryOut` does what is left of it: its one job under its own id, and the one comment.
 *
 * WHAT GOES ON is the run that asked, under its own trigger, with that trigger's gates, limits and secrets, and it meets every gate and
 * takes its own reserve as any run does. The decision names the council in the store it waits in, and everything that says who decided
 * reads it there: no field of a job, which a queue can hold, says so.
 *
 * A PERSON WHO STEERS OR ENDS THAT RUN OVERRULES THE COUNCIL (council-overrule.mjs): the request counts as missed, and a council that
 * falls below its bar by it is back in shadow in that same write.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { APPROVAL_END_PREFIX } from "./approval-runtime.mjs";
import { approvalCouncilJobId } from "./approval-state.mjs";
import { councilModeNow, councilNoWords, councilRepliers, hostsWithoutCouncils } from "./council-decide.mjs";
import { choiceShown, choicesShown, COUNCIL_LISTED, councilJobId } from "./council-record.mjs";
import { councilRequestDigest, councilRequestOf, councilRequestOutcome } from "./council-request.mjs";
import { closeIfRestored } from "./council-restored.mjs";
import { ITEM_CLOSED_REASON } from "./item-closed.mjs";
import { lifecycleJobFields } from "./lifecycle-feed.mjs";
import { councilOn, councilSettingsDigest } from "./council-settings.mjs";
import { projectOf } from "./projects.mjs";
import { questionContinuationJobId } from "./question-runtime.mjs";
import { setAnswerOf } from "./question-set.mjs";

/**
 * Why a council that decides left one it would have settled to its person, as the record's `why` (`kept-<word>`): `fleet` a live worker that does not read
 * its decision, or nobody knows; `item` the issue closed, changed, commented on or unread; `request` the request or its trigger moved; `waits` another job on the item;
 * `ending` how its task ends is a person's to say now, or was said; `before` the same was settled there once; `item-full` three were, `day-full` the project had its ten in the last 24 hours; `uncapped` the run would go on at no dollar cap; `unstarted` it was settled, and its run ended before it started; `restored` Valkey's
 * data was put back; `settings` the file; `switch` the switch or its bar; `count` the votes; `unrecorded` the audit file; `moved` something in the
 * moment of the write; `unread` a store that did not answer.
 */
export const COUNCIL_KEPT = Object.freeze(["fleet", "item", "request", "waits", "ending", "before", "item-full", "day-full", "uncapped", "unstarted", "restored", "settings", "switch", "count", "unrecorded", "moved", "unread"]);
const NO_REPLY = Object.freeze({ "/decline": "/decline", "/approve": "/approve", "/choose": "/choose and another of the keys the question names" });
const sayNoHere = ({ kind, way, no, runId }) => {
	const stop = `in the console or with \`pi-dispatch cancel ${runId}\`.`;
	if (way === null) return `To take over, stop it ${stop}`;
	const who = councilRepliers(kind);
	const reply = `${who[0].toUpperCase()}${who.slice(1)} says no by replying with this repository's pi-dispatch comment phrase followed by ${NO_REPLY[no]}.`;
	// No more than what holds: a reply is heard once a worker has a slot for it, and a run that takes messages reads it as one. The console and the command line need neither.
	return way === "steer" ? `${reply} While the run works it reads that as a message and goes on: stop it ${stop}` : `${reply} It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or \`pi-dispatch cancel ${runId}\`.`;
};
/**
 * The one comment on the request's item. Closed words, a choice with its label, two counts and a run's id: never a reason, never a name. Its end says how a person
 * says no, in words that arrive: `kind` is its forge, for who may, `way` is what a reply comes to there (`councilReplyWay`), and `no` what the reply says after the phrase (`councilNoWords`).
 */
export const councilSettledComment = ({ project, choice, label = null, choices = null, agreed, of, runId, kind = null, way = null, no = "/decline" }) => `The council of project ${project} settled ${choices === null ? `this request: ${choiceShown(choice, label)}` : `these questions: ${choicesShown(choices)}`} (${agreed} of ${of}). The run resumes as ${runId}. ${sayNoHere({ kind, way, no, runId })}`;
/** What a settled record's council chose, as a comment names it: its one choice, or a set's in the questions' order. */
export const councilChose = (record) => (Array.isArray(record.questions) ? choicesShown(record.questions.map((q) => ({ choice: q.would }))) : record.would);
/** What the run that goes on reads where a person's words would be. It says whose word it is not. */
export const councilSettledText = ({ project, choice }) => `The council of project ${project} settled this request, and no person did: ${choice}.`;

/**
 * The audit file of what councils did (`councils/YYYY-MM.jsonl`), beside the roadmaps'. `append` throws on a failure, so a settle that
 * cannot be recorded does not happen. A row names the council by its project and its record: ids, closed words, counts and times.
 */
export function makeCouncilAudit({ logsDir, fs = nodeFs }) {
	const dir = join(logsDir, "councils");
	return {
		dir,
		append(row) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${row.at.slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
		},
	};
}

/** What a person's bare answer on that item afterwards came to (council-runtime.mjs `personSays`), as it is said to them. */
const AFTER = Object.freeze({
	same: "Nothing starts again.",
	before: "A person had overruled it before, so nothing more stops.",
	noted: "Your no counts against it, and its run has ended or is stopping.",
	stopped: "Your no counts against it, and its run stops.",
	unconfirmed: "Your no counts against it. Its run was told to stop, and its stop was not confirmed, so it may still be working. It is told again every minute until it has ended: look at it in the console.",
	ended: "Your no counts against it. Its run had ended already, so what it did stands until you change it.",
});
export const COUNCIL_AFTER = Object.freeze(Object.keys(AFTER));
export const councilAfterComment = ({ project, choice, how }) => `The council of project ${project} had settled this request: ${choice}. ${AFTER[how]}`;

/**
 * What one request asks, whichever run asks it and whatever name it gives it: a question by its item, its flow and its own words (their letters alone: case, marks,
 * spaces and digits say nothing new), an approval by its item and its gate. A council settles one of these once. A run that goes on and asks the same again
 * did not do what it was told, or spent what it was given, and the next turn of that would be paid for with nobody looking.
 */
export const askOf = (view) => JSON.stringify(view.kind === "approval" ? ["approval", view.item.toLowerCase(), view.gate] : ["question", view.item.toLowerCase(), view.flow, lettersOf(view.ask)]);
/** The same as one digest, which a record keeps: how often a council agreed is counted over what was asked, and no text is in it. */
export const askDigest = (view) => createHash("sha256").update(askOf(view)).digest("hex");
/**
 * Everything one settle asks: that one request, or each question of a set (issue #1566) as it would be asked alone, so that a run which asks one of them again, by itself or
 * in another set, is not answered again either.
 */
export const asksOf = (view) => (view.questions ? view.questions.map((q) => askOf({ kind: view.kind, item: view.item, flow: view.flow, ask: q.ask })) : [askOf(view)]);
const lettersOf = (text) => text.replace(/\p{Cf}/gu, "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\P{L}+/gu, " ").trim();
/** The job of the run that asked, as its store keeps it. */
const jobOf = (kind, request) => (kind === "approval" ? request?.resumeJob : request?.continueJob) ?? null;

/** Whether `record` is a council that decides, done, with every condition met and nobody's word on it yet. */
const maySettle = (record) => record !== null && record.newer !== true && record.state === "finished" && record.mode === "decide" && !record.person && !record.taken && !record.settled && record.outcomes?.length === 1 && record.outcomes[0] === "would-settle";

/**
 * `approvals` and `questions` are the two request stores, with their one-step `settle`; `standing(record)` and `counted(record)` the
 * runtime's own judgement of a record as it stands; `itemStands(record)` whether the item is open and what the members read of it still is all there
 * is; `taskEnds(source)` whether how the item's task ends is asked or was said (issue #1568); `projectsNow()` the projects file as it is on disk at this moment, throwing where it does not load; `hosts()` the live host rows, or
 * null where they are not all known; `answerWaits(source)` whether any other job is on that item, waiting or running, since it may carry a person's answer
 * or move what was judged; `capped(request)` whether the run a question's answer would start, under its
 * trigger as it is now, has a dollar cap, its own or the deployment's; `seen` what this host has seen of Valkey
 * (`makeCouncilSeen`); `feed(event, fields)` writes a line of the job lifecycle feed; `overruled` `makeCouncilOverrule`'s; `audit` `makeCouncilAudit`'s;
 * `enqueue(kind, request)` queues the run that goes on, under its own id; `waitsPaused(kind, request)` whether the run that asked waits in its sandbox and takes the
 * decision there (issue #1567), so that the comment names that one; `replyWay(kind, request)` what a reply on its item comes to (`councilReplyWay`), throwing
 * where nobody can say, and then the comment names the way that always holds; `comment(kind, request, text)` posts on its item.
 */
export function makeCouncilSettle({ store, switches, approvals, questions, standing, counted, itemStands, taskEnds, projectsNow, hosts, answerWaits, capped, seen, overruled, feed = () => {}, audit, enqueue, waitsPaused = async () => false, replyWay, comment, now, log }) {
	const rowOf = (record, phase, over = {}) => ({
		v: 1, at: new Date(now()).toISOString(), actor: "council", action: "council-settle", phase, project: record.project, council: record.id,
		request: { kind: record.request.kind, id: record.request.id, generation: record.request.generation, item: record.request.item }, askedRunId: record.request.runId, ...over,
	});
	const wayTo = (kind, request) => { try { return replyWay(kind, request); } catch { return null; } };
	const voted = (record) => ({ ...(record.questions ? { choices: record.questions.map((q) => [q.key, q.would]) } : { choice: record.would }), agreed: record.members.length, of: record.members.length });

	/**
	 * Settle the council `id`, or leave its request to its person. Answers the record as it then is, or null for one that stays a person's.
	 * Never throws.
	 */
	async function settle(id) {
		let why = "unread";
		// Said on the record too, for the page that shows the request: a council that decides and did not is what a person asks about.
		const stays = async () => {
			log("council_not_settled", { council: id, why });
			const said = await store.update(id, (record) => (maySettle(record) ? { record: { ...record, why: `kept-${why}` } } : null)).catch(() => null);
			return said?.ok ? said.record : null;
		};
		try {
			const first = await store.stored(id);
			if (!maySettle(first)) return null;
			why = "restored";
			if (await closeIfRestored({ switches, store, seen, log })) return stays();
			why = "fleet";
			const behind = hostsWithoutCouncils(await hosts());
			if (behind === null || behind.length > 0) return stays();
			why = "item";
			if ((await itemStands(first)) !== true) return stays();
			why = "request";
			const live = await standing(first);
			if (live.newer || live.race !== null) return stays();
			why = "waits";
			if ((await answerWaits({ ...live.view.source, runId: first.request.runId })) !== false) return stays();
			why = "unread";
			const ends = await taskEnds(live.view.source);
			why = "ending";
			if (ends !== false) return stays();
			// Taken now and never given back: where the write then loses, the next one is closer to a person.
			const room = await store.takeSettle({ id, project: first.project, item: live.view.item, asks: asksOf(live.view) });
			if (room !== "ok") { why = room; return stays(); }
			why = "unread";
			// The one list behind the bar: what people chose beside this council, up to this moment.
			const { records, unreadable } = await store.list(first.project, { limit: COUNCIL_LISTED });
			const held = await switches.read(first.project);
			const { raw, key, record } = await store.bytes(id);
			if (!maySettle(record) || unreadable > 0) return stays();
			const { kind, generation } = record.request;
			/** The whole question once more, on what is there at this moment. No wait in it: the store's script compares what it read. */
			const judge = (request) => {
				why = "request";
				const view = councilRequestOf(kind, request);
				if (councilRequestOutcome(kind, request, { generation, now: now() }) !== null || view === null || view.settles !== true || councilRequestDigest(view) !== record.requestDigest) return null;
				why = "uncapped";
				if (kind === "question" && capped(request) !== true) return null;
				why = "settings";
				const projects = projectsNow();
				const project = projects.find((p) => p?.id === record.project) ?? null;
				const settings = project?.council ?? null;
				if (!councilOn(settings) || councilSettingsDigest(settings) !== record.settingsDigest || projectOf({ kind: record.source.kind, repo: record.source.repo }, projects) !== record.project) return null;
				why = "switch";
				if (councilModeNow(project, held.held, records).mode !== "decide") return null;
				why = "count";
				// What approving raises is the request's own amount, and what its trigger declares is what the request was parked under.
				const again = counted({ ...record, mandate: settings.mandate, request: { ...record.request, gate: view.gate, raiseMicros: view.raiseMicros, declaredMicros: record.request.declaredMicros, never: view.never } });
				if (again.outcomes.length !== 1 || again.outcomes[0] !== "would-settle") return null;
				if (record.questions ? !again.questions.every((q, i) => q.would !== null && q.would === record.questions[i].would) : again.would === null || again.would !== record.would) return null;
				// A set's answer is the text a person's would be, each question by its choice, under a line that says whose it is.
				const text = record.questions ? setAnswerOf(request.request?.questions, record.questions.map((q) => ({ key: q.key, choice: q.would })), { council: record.project }).text : councilSettledText({ project: record.project, choice: record.would });
				if (text === undefined) return null;
				const runId = kind === "approval" ? approvalCouncilJobId(request) : questionContinuationJobId(request, "council");
				why = "unrecorded";
				audit.append(rowOf(record, "settling", { ...voted(record), runId }));
				why = "moved";
				return {
					choice: record.would, text, continuation: runId,
					beside: [{ key, was: raw, next: JSON.stringify({ ...record, outcomes: ["settled"], settled: { at: now(), runId } }) }, { key: switches.key(record.project), was: held.raw }],
				};
			};
			const got = kind === "approval" ? await approvals.settle({ requestId: record.request.id, council: id, judge }) : await questions.settle({ id: record.request.id, generation, council: id, decisionId: councilJobId(id), judge });
			if (!got.ok) {
				// An answer that never came may still have been a yes: the record says which, and the next look reads it.
				if (got.error === undefined && why === "moved") try { audit.append(rowOf(record, "not-settled", voted(record))); } catch { log("council_audit_unavailable", { council: id }); }
				return stays();
			}
			const settled = await store.stored(id);
			log("council_settled", { council: id, project: record.project, runId: settled?.settled?.runId ?? null });
			await switches.wrote().then((wrote) => seen.write(wrote)).catch(() => log("council_unavailable", { code: "seen" }));
			// Best effort from here: what is left of it, the next look does.
			await carryOut(settled).catch(() => log("council_carry_out_later", { council: id }));
			return await store.read(id);
		} catch {
			return stays();
		}
	}

	/**
	 * What a settled request still needs, whoever asks and however often: its run in the queue while nothing took it, under an id the
	 * queue keeps once, and after that the audit's second row and the comment, once. Throws where something did not answer.
	 */
	async function carryOut(record) {
		const { kind, id } = record.request;
		const got = await (kind === "approval" ? approvals : questions).read(id);
		if (!got?.ok) throw new Error("council request could not be read");
		const request = kind === "approval" ? got.request : got.record;
		const actor = kind === "approval" ? request?.decision?.actor : request?.answer?.actor;
		if (actor?.kind === "council" && actor.id === record.id) {
			if (request.state === (kind === "approval" ? "decided" : "answered")) {
				// By its run's id from before it is in line, so that the run's page and whoever cancels it are told whose it is. Its pickup says it again.
				await store.noteRun(record.settled.runId, record.id).catch(() => {});
				await enqueue(kind, request);
			}
			if (await store.once(`settled:${record.id}`)) {
				const said = { ...voted(record), runId: (await waitsPaused(kind, request)) ? record.request.runId : record.settled.runId };
				await switches.keep(record.project).catch(() => {});
				try { audit.append(rowOf(record, "settled", said)); } catch { log("council_audit_unavailable", { council: record.id }); }
				feed("settled", { jobId: said.runId, project: record.project, council: record.id, request: kind, ...lifecycleJobFields(jobOf(kind, request)) });
				const view = kind === "question" ? councilRequestOf(kind, request) : null;
				const label = view?.choices.find((c) => c.key === said.choice)?.label ?? null;
				const choices = record.questions?.map((q, i) => ({ choice: q.would, label: view?.questions?.[i]?.choices.find((c) => c.key === q.would)?.label ?? null })) ?? null;
				await Promise.resolve(comment(kind, request, councilSettledComment({ project: record.project, ...said, label, choices, kind: request.kind, way: wayTo(kind, request), no: councilNoWords(record.request.choices, record.would) }))).catch(() => log("council_comment_unavailable", { council: record.id }));
			}
		}
		// A person who takes the decision back before its run took it, in the console or from the line, overrules the council however they did it: looked for until
		// the run has it or the request is over.
		const byHand = actor?.kind === "council" && (kind === "approval" ? request.state === "finished" && String(request.jobId ?? "").startsWith(APPROVAL_END_PREFIX) : request?.state === "withdrawn" && (request.closed?.cause === "operator" || (request.closed?.cause === "cancel" && request.closed.by !== "agent")));
		if (byHand) await overruled({ council: record.id, ended: "withdrawn" });
		await store.lookAgain("waiting", record.id, actor?.kind === "council" && ["decided", "answered"].includes(request.state) ? now() + LOOK_MS : null);
	}

	/**
	 * The run `runId` that was to go on by `council` ended for `reason` before its container started: met a worker that knows no dollar cap for it
	 * (processor.mjs, `council-uncapped`), or any refusal or failure on the way (question-runtime.mjs `putBack`). The question, or the whole set, is its person's again, in one step
	 * with the council's record, which then says what the council would have settled and why it was kept. One a person overruled already stays overruled,
	 * and its question goes back all the same: they said what they did not want. Answers as the question store's own `giveBack`, whose `settled` is
	 * the sweep's look at the job; `id` is the question's, for a council whose own record is gone. An approval has none: its raise is a cap, and its request ends with its run.
	 */
	async function giveBack({ council, id = null, runId, reason = "council-uncapped", settled = false }) {
		// Closed before its run began, as while it works: whoever closed the item was done with what the council chose.
		if (reason === ITEM_CLOSED_REASON) await overruled({ council, ended: "closed" });
		const { raw, key, record } = await store.bytes(council);
		if (record?.newer) return { error: "council-newer" };
		if (record !== null && record.request.kind !== "question") return { refused: "question-council" };
		const why = reason === "council-uncapped" ? "uncapped" : "unstarted";
		const next = record?.settled && !record.person ? { ...record, outcomes: ["would-settle"], settled: null, why: `kept-${why}` } : null;
		const got = await questions.giveBack({ id: record?.request.id ?? id, jobId: runId, reason, settled, beside: record === null ? [] : [{ key, was: raw, ...(next === null ? {} : { next: JSON.stringify(next) }) }] });
		// Somebody wrote on the council's record in between: read again at the next look, and never taken for an answer that stays.
		if (got.refused === "question-moved") return { error: "council-moved" };
		if (!got.ok || got.already === true || next === null) return got;
		log("council_not_settled", { council, why });
		try { audit.append(rowOf(record, "given-back", { ...voted(record), runId })); } catch { log("council_audit_unavailable", { council }); }
		// What the person then chooses is told by their answer's own pickup; this look finds it where that one was lost.
		await store.update(council, (stored) => (stored.person ? null : { record: stored, waiting: now() + LOOK_MS })).catch(() => log("council_unavailable", { code: "given-back" }));
		return got;
	}

	/** Say once, in the audit file, that a council went back to shadow by itself: below its bar, another council by now, or Valkey's data put back. */
	async function tellBack(project, held) {
		if (held === null || held.newer || held.on || !["bar", "changed", "restored"].includes(held.ended.why) || now() - held.ended.at > BACK_TOLD_MS) return;
		if (!(await store.once(`back:${project}:${held.ended.at}`))) return;
		log("council_back_in_shadow", { project, why: held.ended.why });
		audit.append({ v: 1, at: new Date(held.ended.at).toISOString(), actor: "council", action: "council-back-to-shadow", phase: "done", project, why: held.ended.why });
		feed("switched", { project, switch: "off", reason: held.ended.why });
	}
	return { settle, carryOut, giveBack, tellBack };
}
/** How often a settled request whose run has not taken it is looked at again. */
const LOOK_MS = 10 * 60_000;
/** How long after it a switch that went off by itself is still told of: shorter than the mark that says it was. */
const BACK_TOLD_MS = 7 * 86_400_000;
