/**
 * A project's council (issue #1240, `REQ-PROJECT-COUNCIL`, `DES-COUNCIL-IS-A-STAGE-OF-THE-ASKING-RUN`): members on different
 * models vote on a request before it reaches a person. A council advises, or records what it would have settled, and a person decides. One
 * a person let decide (issue #1241) settles what meets every condition itself (council-settle.mjs).
 *
 * ONE JOB, A STAGE OF THE RUN THAT ASKED. When a run parks on an approval, or asks a question with named choices, in a project
 * whose council is on, `afterPark` writes the council's record and queues `{ kind: "council", council: { id } }`, a reference
 * and nothing else. The run's own gate admitted that work, as a merge grant's review is admitted; nothing but a park starts
 * a council, and the request waits for its person all the while. The id is the request's, so a park seen twice asks once.
 *
 * At pickup `resolve` asks everything again, free and before any credential: the project's settings as they stand, the request
 * as it stands. `prepare` reads the project's files at the run's base and the issue, with tokens that never leave the host.
 * `hold` takes the council's whole cap on the project's day, last before the reserves and the container. `collect` counts
 * the votes after it, whatever became of the container, and settles the hold. There is one attempt.
 *
 * WHO WINS. A person, an expiry or a withdrawal while it votes is `taken-over`; a request asked again, or settings changed, is
 * `request-changed`. Either way the votes stay as advice and settle nothing. The record is judged as it is at the moment it
 * is written (`store.update`), never as it was when the votes came in. The same three questions are asked at pickup, at the
 * hold and after the votes: what became of the request, whether it, the settings and its project are still the same, and whether
 * the trigger it was asked under still stands: still declares what approving grants, or still asks questions as it did.
 *
 * MEMORY. A request a council was asked about adds one earlier decision when a person decides it: what was asked, what was
 * chosen, by whom. They are what the members read as the person's own habits, and without five that name a choice a council has
 * too little context to settle anything, so a new project's requests all reach a person first. A reply that asks something
 * back decides nothing and is none.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { COUNCIL_DECISIONS_MIN, COUNCIL_UNASKED, councilClass, councilLooks, proofAt } from "./council-count.mjs";
import { councilCounted, councilEnded } from "./council-end.mjs";
import { requestsDecided } from "./council-bounds.mjs";
import { commentsDigest, councilData, councilGiven, councilItem, filesShown, requestReadable } from "./council-context.mjs";
import { approvalActor } from "./approval-policy.mjs";
import { councilModeNow } from "./council-decide.mjs";
import { makeCouncilOverrule } from "./council-overrule.mjs";
import { COUNCIL_ASK_MAX, COUNCIL_LISTED, councilId, councilJobId, utcDay } from "./council-record.mjs";
import { askedThere, councilTakes, councilWordOf } from "./council-said.mjs";
import { councilRequestDigest, councilRequestOf, councilRequestOutcome } from "./council-request.mjs";
import { COUNCIL_ROADMAP_MAX } from "./council-roadmap.mjs";
import { councilOn, councilSettingsDigest, councilSetupDigest } from "./council-settings.mjs";
import { askDigest, councilAfterComment, councilChose, makeCouncilSettle } from "./council-settle.mjs";
import { COUNCIL_SET_VERSION } from "./council-set.mjs";
import { closeIfRestored } from "./council-restored.mjs";
import { readCouncilOutput, votesSoFar } from "./council-output.mjs";
import { createAskpassHelper, defaultHostGit, hardenedCloneArgs, hostCloneEnvironment } from "./host-clone.mjs";
import { inputOnlyClassifier } from "./model-status.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { parseUsdMicros } from "./money.mjs";
import { projectOf } from "./projects.mjs";
import { readReply } from "./question-runtime.mjs";
import { makeRedactor } from "./redact-secrets.mjs";
import { requestCounts } from "./request-contract.mjs";
import { settledEntries } from "./settled.mjs";
import { workItemOf } from "./work-record.mjs";

export const COUNCIL_KIND = "council";
/** The reasons this runtime gives a council's job that ends without a vote (reason-catalog.mjs words them). */
export const COUNCIL_REASONS = Object.freeze(["council-unavailable", "council-not-needed", "council-taken-over", "council-request-changed", "council-trigger-changed", "council-no-files", "council-no-class", "council-day-cap", "council-late"]);
/** How long after it was asked a council may still start. A vote that comes a day late is advice nobody waited for. */
export const COUNCIL_START_MS = 6 * 60 * 60_000;
/** How long past its own minutes a vote may still settle before the sweep ends it, and how often the sweep looks. */
export const COUNCIL_SETTLE_GRACE_MS = 15 * 60_000;
export const COUNCIL_LOOK_MS = 10 * 60_000;
/** How often a run that a person said no to is told to stop again, while nobody confirmed that it did. */
const STOP_AGAIN_MS = 60_000;
/** How often the votes that are in are counted while a council votes, for whoever is looking. */
export const COUNCIL_FOLLOW_MS = 2000;
/** How long a resume-mode reply is given to say what it chose (`decided`) before the sweep records that nobody knows. */
const REPLY_GRACE_MS = 10 * 60_000;
const GIT_MS = 60_000;
const ITEM_MS = 10_000;
const FILE_MAX_BYTES = 64 * 1024;
const SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
/** Refusals that were a cap with no room: the council did not start, and spent nothing. */
const CAP_REASONS = /(?:^|-)(?:cap|budget|hold)$/;

/** Whether queue data is a council, its reference or the local job it resolved to. */
export const isCouncil = (data) => data?.kind === COUNCIL_KIND || data?.council !== undefined;
const refOf = (data) => (/^[a-f0-9]{64}$/.test(data?.council?.id ?? "") ? data.council.id : null);
const policy = (reason) => ({ outcome: "policy", reason, exitCode: null, turns: null, tokens: null, budgetReserved: false });
const usd = (v) => parseUsdMicros(v, "council cap");
/** What a store or the console writes for a choice, which is no word of the person's: the command, or `Chosen: <key> (<label>)`. */
const COMMAND = /^\s*(?:\/(?:approve|decline)\b|\/choose[ \t]+[a-z][a-z0-9-]{0,23}(?![a-z0-9-])|Chosen: [a-z][a-z0-9-]{0,23} \([^\n]{0,60}\)(?=\s|$))/;
/** The person's own words beside their choice, whichever it was: why they declined, what they added, or a whole answer that named none. */
const wordsOf = (choice, said) => clean(makeRedactor()(choice === null ? String(said ?? "") : String(said ?? "").replace(COMMAND, "")), COUNCIL_ASK_MAX);
const clean = (text, max) => (typeof text === "string" && text.trim() !== "" ? Array.from(text.replace(/\s+/g, " ").trim()).slice(0, max).join("") : null);

/**
 * `projects()` is the live projects list; `approvals` and `questions` the two request stores; `approvalPolicy(job, request)` the
 * live check of a parked approval's declaration (`approvalPolicyOf`) and `questionPolicy(record)` that of the trigger a question
 * was asked under (`makeCheckQuestionPolicy`); `councilOff({ job, triggerIndex })` whether that trigger leaves the council out
 * (`makeCheckCouncilOff`); `taskEnds(source)` whether how the item's task ends is a person's to say now or was said (`taskEnding`, follow-up.mjs), throwing where
 * nobody knows; `settledAnswers` what people settled on an item (`makeSettled`), which a person's word on a settled request joins; `roadmapRequests` the requests of a project's roadmap (`makeRoadmapRequests`, null where none are read);
 * `standingAnswers()` the reviewed answers no source or review date holds back (issue #1317), of the triggers
 * file, throwing an error marked `newer` for a file a later release wrote; `mint(source)` and `remoteUrlFor(source)` a token that
 * reads the item's repository and its address; `readItem({ repo, type, number, signal })` the item with the worker's own
 * credential (`makeResidentForgeReader`) and `selfId(kind)` the account it has there; `resolveClassifier` the decision model as a job resolves it; `enqueue(reference,
 * jobId)` and `jobState(jobId)` the shared queue. `switches` are the projects' switches of decide mode (`makeCouncilSwitches`) and `settling` what a settle
 * asks beside them (`makeCouncilSettle`: `projectsNow`, `hosts`, `answerWaits`, `capped`, `seen`, `audit`, `enqueue`, `comment`, and `stop({ runId, request, by })`, which ends
 * the run a settle started and says whether there was one to end): without both, `decide` is shadow.
 */
export function makeCouncilRuntime({ store, switches = null, settling = null, projects, approvals, questions, approvalPolicy, questionPolicy, councilOff = () => false, taskEnds = async () => false, settledAnswers = null, roadmapRequests = null, standingAnswers = () => [], mint, remoteUrlFor, readItem = null, selfId = () => null, resolveClassifier = () => null, enqueue, jobState = async () => "unknown", pauseMarks = null, git = defaultHostGit, askpass = createAskpassHelper, env = process.env, fs = nodeFs, now = Date.now, every = setInterval, stopEvery = clearInterval, log = () => {} }) {
	const redact = makeRedactor();
	/** From when the hours a council has to start count: when it was asked, or the end of the last pause window over everything that held it (issue #1604). */
	const waitsSince = async (record) => Math.max(record.at, (pauseMarks === null ? null : await pauseMarks.heldUntil(record.jobId)) ?? 0);
	const projectNow = (project) => (projects() ?? []).find((p) => p?.id === project) ?? null;
	const settingsOf = (project) => projectNow(project)?.council ?? null;
	const readRequest = async (kind, id, record = null) => {
		if (kind === "roadmap") {
			if (roadmapRequests === null) throw new Error("council request could not be read");
			return roadmapRequests.read(record.project, { id, ask: record.request.change ?? null, at: record.request.at ?? 0 });
		}
		const got = await (kind === "approval" ? approvals : questions).read(id);
		if (!got?.ok) throw new Error("council request could not be read");
		return kind === "approval" ? got.request : got.record;
	};
	/**
	 * Whether the project is still the one that asked: its council on and the same, and the item's repository still its member.
	 * Read off the live projects alone, so it is asked again inside the write itself.
	 */
	const projectMoved = (record) => {
		const settings = settingsOf(record.project);
		return !councilOn(settings) || councilSettingsDigest(settings) !== record.settingsDigest || projectOf({ kind: record.source?.kind, repo: record.source?.repo }, projects()) !== record.project;
	};
	/**
	 * Everything a record was asked under that could have moved since, read now: `{ view, settings, race, why }` with `race` null where
	 * nothing did and `why` the reason of one that did, or `{ newer }` where a later release wrote the file that would say so.
	 * Throws where something cannot be read.
	 */
	async function standing(record) {
		const { kind, id, generation } = record.request;
		const raw = await readRequest(kind, id, record);
		const outcome = councilRequestOutcome(kind, raw, { generation, now: now() });
		const view = councilRequestOf(kind, raw);
		let race = outcome !== null ? (outcome.ended === "asked-again" ? "request-changed" : "taken-over")
			: view === null || councilRequestDigest(view) !== record.requestDigest || projectMoved(record) ? "request-changed" : null;
		let why = race === null ? null : `council-${race}`;
		// The request was read when the run asked, under the trigger as it then stood. The trigger must still declare what approving
		// grants, or still ask questions the way it did: an answer to one it no longer asks would be refused, whoever gave it.
		if (race === null) {
			// A roadmap that still asks is its project's own to ask, and its trigger says only whether the council looks.
			const checked = kind === "roadmap" ? { ok: true } : await (kind === "approval" ? approvalPolicy(raw.resumeJob, raw) : questionPolicy(raw));
			if (checked?.newer === true) return { newer: "the triggers file" };
			if (checked?.refused === `${kind}-policy-changed`) [race, why] = ["request-changed", "council-trigger-changed"];
			else if (checked?.ok !== true) throw new Error("council request policy could not be read");
			// Its trigger may have been told since to leave the council out (issue #1242).
			else if (councilOff(kind === "approval" ? { job: raw.resumeJob } : kind === "roadmap" ? { roadmap: record.project } : { triggerIndex: checked.index ?? raw.triggerIndex }) === true) [race, why] = ["request-changed", "council-trigger-changed"];
		}
		return { view, settings: settingsOf(record.project), race, why };
	}
	/** A record's last write (council-end.mjs), off the open index. What a person did is read off the record it is handed. */
	const ended = (record, over, fields = {}) => councilEnded(record, over, { ...fields, at: now() });
	/** End a council that never asked a member. Answers the record, or null where it had already moved on. */
	async function endUnasked(id, over, why, knew = {}) {
		const got = await store.update(id, (record) => (["pending", "queued"].includes(record.state) ? { record: ended(record, over, { why, knows: { ...record.knows, ...knew } }), open: null } : null));
		if (got.ok) log("council_ended", { council: id, outcomes: got.record.outcomes, why });
		return got.ok ? got.record : null;
	}
	const publish = async (record) => {
		await enqueue({ id: record.id }, record.jobId);
		await store.update(record.id, (stored) => (stored.state === "pending" ? { record: { ...stored, state: "queued" }, open: now() + COUNCIL_LOOK_MS } : null));
	};

	/**
	 * A person's decision, or the end of a request nobody decided, on the council it was asked of. Told the moment it is known
	 * (`decided`) and found by the sweep otherwise; whichever comes first writes it, with the earlier decision it makes.
	 */
	async function notePerson(id, outcome) {
		const text = outcome.person ? await store.readText(id) : null;
		const got = await store.update(id, (record) => {
			if (record.person) return null;
			if (Array.isArray(record.questions)) return notedSet(record, outcome, text);
			const choice = outcome.person && record.request.choices.includes(outcome.person.choice) ? outcome.person.choice : null;
			const person = outcome.person ? { choice, by: "person", at: outcome.person.at ?? now(), ended: null, agreed: null } : { choice: null, by: null, at: outcome.at ?? now(), ended: outcome.ended ?? "unknown", agreed: null };
			// Decided before the votes were counted, and told only now: the person was first, so nothing here was settled.
			const first = record.state === "finished" && person.at < record.endedAt;
			const told = first ? { ...record, ...councilCounted(record, { stop: record.stop, race: person.ended === "asked-again" ? "request-changed" : "taken-over" }) } : record;
			const next = { ...told, person: { ...person, agreed: told.would !== null && outcome.person ? choice === told.would : null } };
			const decision = outcome.person ? {
				at: person.at, kind: record.request.kind, class: record.request.kind === "roadmap" ? "roadmap" : councilClass(record.classed), gate: record.request.gate, choice, label: text?.choices.find((c) => c.key === choice)?.label ?? null,
				by: "person", who: outcome.person.who, ask: clean(redact(text?.ask || text?.summary || ""), COUNCIL_ASK_MAX) ?? "", said: wordsOf(choice, outcome.person.said), runId: record.request.runId,
			} : undefined;
			// A reply to an approval that approves, declines and chooses nothing asks the agent something and lets it run on: no decision.
			const decides = decision !== undefined && !(record.request.kind === "approval" && choice === null);
			// A council still waiting for its slot has nothing left to do. One that votes is ended by its own collect, which reads
			// this note, and keeps the votes it paid for.
			const waits = ["pending", "queued"].includes(record.state);
			return { record: waits ? ended(next, { stop: "unasked" }, { why: "council-taken-over" }) : next, waiting: null, ...(waits ? { open: null } : {}), ...(decides ? { decisions: [decision] } : {}) };
		});
		if (got.ok) log("council_request_decided", { council: id, ended: got.record.person.ended, agreed: got.record.person.agreed });
		// What a person chose beside what this council would have settled counts at once for the switch it may stand on (issue #1241): a council that
		// decides goes on only while the newest ten say so, and those go on coming in wherever it left a request to its person.
		if (got.ok && switches !== null) await countBeside(got.record);
		return got.ok === true;
	}

	/**
	 * The same of a set (issue #1566), which a person answers whole: agreed only where they chose on every question what the council would have, so one other choice, or
	 * their own words, makes it one miss, and so does an answer nobody can hold to its questions (a comment on the forge). One that asks something back has decided nothing yet,
	 * and counts neither way. Each question they did decide is an earlier decision by itself, since the next run may ask any of them alone.
	 */
	function notedSet(record, { person: said = null, at = null, ended: how = null }, text) {
		const asks = said?.asks === true;
		const answered = (q) => said?.answers?.find((row) => row.key === q.key) ?? null;
		const person = said === null ? { choice: null, by: null, at: at ?? now(), ended: how ?? "unknown", agreed: null } : { choice: null, by: "person", at: said.at ?? now(), ended: null, agreed: null, asks };
		const first = record.state === "finished" && person.at < record.endedAt;
		const told = first ? { ...record, ...councilCounted(record, { stop: record.stop, race: person.ended === "asked-again" ? "request-changed" : "taken-over" }) } : record;
		const questions = told.questions.map((q) => {
			const row = answered(q);
			const choice = row?.way === "choice" && q.choices.includes(row.choice) ? row.choice : null;
			return { ...q, chose: said === null || row === null || row.way === null || row.way === "ask" ? null : { choice, agreed: q.would === null ? null : choice === q.would } };
		});
		const whole = said !== null && !asks && questions.every((q) => q.would !== null);
		const next = { ...told, questions, person: { ...person, agreed: whole ? questions.every((q) => q.chose?.agreed === true) : null } };
		const row = { at: person.at, kind: record.request.kind, gate: null, by: "person", who: said?.who ?? null, runId: record.request.runId, set: record.id };
		const asked = (words) => clean(redact(words ?? ""), COUNCIL_ASK_MAX) ?? "";
		const decisions = said === null || (asks && said.answers === null) ? [] : said.answers === null ? [{ ...row, class: null, choice: null, label: null, ask: asked(text?.ask), said: wordsOf(null, said.said) }]
			: questions.flatMap((q) => {
				const got = answered(q);
				if (!["choice", "words"].includes(got?.way)) return [];
				return [{ ...row, class: councilClass(q.classed), choice: q.chose.choice, label: got.label ?? null, ask: asked(got.question), said: got.way === "words" ? wordsOf(null, got.words) : null }];
			});
		const waits = ["pending", "queued"].includes(record.state);
		return { record: waits ? ended(next, { stop: "unasked" }, { why: "council-taken-over" }) : next, waiting: null, ...(waits ? { open: null } : {}), ...(decisions.length > 0 ? { decisions } : {}) };
	}

	/** One request this council would have settled and a person decided, into the list its switch stands on. Best effort: every settle reads the records as well. */
	async function countBeside(record) {
		if (!record.settles || !record.look || !record.outcomes.includes("would-settle") || typeof record.person?.agreed !== "boolean") return;
		await switches.count({ project: record.project, id: record.id, at: proofAt(record), agreed: record.person.agreed, ask: record.ask, setup: record.setup, mandate: record.mandate }).catch(() => log("council_unavailable", { code: "counted" }));
	}

	/**
	 * A roadmap's request as it is put to a council now, or null for one that was. The next update asks the same thing again, and that is
	 * the same request, so it has one council; and ONE more, its second and last, where the first ended for a reason that is gone:
	 *   - it changed under it (`request-changed`): its reason was written anew, the council's settings moved, or the automation's switch;
	 *   - nobody was asked because too little was known (`thin-context`), and what was short is there now: the notes, enough earlier
	 *     decisions, the whole request, or files at a newer commit.
	 * What the members themselves found too little is not asked again: those votes are paid for, and nothing says what they missed.
	 */
	async function turnOf(view, settings, project, headAt) {
		const first = await store.stored(councilId(view));
		if (first === null) return view;
		const again = { ...view, generation: 1 };
		if (first.newer || first.state !== "finished" || (await store.read(councilId(again))) !== null) return null;
		if (first.outcomes.includes("request-changed")) return again;
		if (!["thin-context", "council-no-files", "request-unreadable"].includes(first.why)) return null;
		const { notes, decisions, whole, files } = first.knows ?? {};
		const head = files === 0 ? await headAt(view.source) : null;
		return (notes === true || settings.notes !== null) && (decisions >= COUNCIL_DECISIONS_MIN || (await known(project)) >= COUNCIL_DECISIONS_MIN)
			&& (whole === true || requestReadable(view)) && (files !== 0 || (head !== null && head !== first.baseSha)) ? again : null;
	}
	/**
	 * The mode a request is asked under (issue #1241): the file's, and `decide` only while a person's switch is on for this very council, for a
	 * request a council may ever settle (`settles`, council-request.mjs). Anything else, and a switch nobody could read, is shadow: the
	 * council votes as it would and a person decides.
	 */
	async function modeFor(view, project, settings) {
		if (settings.mode !== "decide") return settings.mode;
		if (switches === null || settling === null || view.settles !== true) return "shadow";
		try {
			const [{ held }, { records }] = await Promise.all([switches.read(project), store.list(project, { limit: COUNCIL_LISTED })]);
			return councilModeNow(projectNow(project), held, records).mode;
		} catch { log("council_switch_unread", { project }); return "shadow"; }
	}
	/** How many different requests a person decided with a choice, each question once and a set once: what a council settled says nothing of what the person would have. */
	const known = async (project) => requestsDecided(await store.decisions(project));

	/**
	 * Put one request to its project's council: the record, and its job unless what is known for free settles it. `base` is the commit
	 * its members read the project's files at, `given` the item as the run had it, `change` what a roadmap's request would change.
	 * Answers `{ council: <id> }`, or null for a request of another project.
	 */
	async function ask({ view, project, settings, base, given, taken = false, change = null }) {
		const id = councilId(view);
		if (projectOf({ kind: view.source.kind, repo: view.source.repo }, projects()) !== project) return null;
		// The project's files are read at the run's commit, so with none there are none to read.
		const decisions = await known(project);
		const knows = { notes: settings.notes !== null, decisions, whole: requestReadable(view), files: base === null ? 0 : null };
		const mode = await modeFor(view, project, settings);
		const at = now();
		const record = {
			v: view.questions ? COUNCIL_SET_VERSION : 1, id, project, mode, state: "pending",
			request: { kind: view.kind, id: view.id, generation: view.generation, runId: view.runId, item: view.item, gate: view.gate, raiseMicros: view.raiseMicros, declaredMicros: view.raiseMicros, ...(view.never === undefined ? {} : { never: view.never }), choices: view.choices.map((c) => c.key), counts: requestCounts(view.fields, { choices: view.choices.length }), ...(change === null ? {} : { change, at: view.at }) },
			source: { kind: view.source.kind, repo: view.source.repo }, requestDigest: councilRequestDigest(view), settingsDigest: councilSettingsDigest(settings), setup: councilSetupDigest(settings, projectNow(project).members), settles: view.settles === true, ask: view.settles === true ? askDigest(view) : null, knows,
			members: settings.members.map((m) => ({ role: m.role, model: m.model })), rounds: settings.rounds, capMicros: usd(settings.maxCostUsd), dayMicros: usd(settings.dayUsd), minutes: settings.maxMinutes,
			mandate: settings.mandate, at, jobId: councilJobId(id), baseSha: base, itemDigest: given?.digest ?? null,
			// Each member is asked what the request is before it votes, in shadow as well as where the council decides: what shadow proves is what
			// would settle. A roadmap's request is a move on a board, whose act is known, and no council settles one.
			look: councilLooks(mode) && view.kind !== "roadmap", looks: [], votes: [], classed: null, costMicros: null, conditions: [], outcomes: [], lean: null, would: null, person: null,
			// A set (issue #1566): each question by itself, with no text of it (`councilRecordOf`).
			...(view.questions ? { questions: view.questions.map((q) => ({ key: q.key, choices: q.choices.map((c) => c.key), vote: q.vote && view.never === undefined, never: q.never ?? null, classable: null, asked: null, classed: null, looks: [], votes: [], conditions: [], outcomes: [], lean: null, would: null, chose: null })) } : {}),
		};
		const text = { ask: view.ask, summary: view.fields.summary ?? null, choices: view.choices, reasons: [], ...(view.questions ? { questions: view.questions.map((q) => ({ key: q.key, name: q.name, ask: q.ask, choices: q.choices })) } : {}) };
		// The issue as the run had it, for the members to read: it may be edited before they do.
		if (given !== null) text.item = { title: given.title, body: given.body, cut: given.cut };
		// A reply is already on its way to the run, or the members would know too little to settle anything whatever they said:
		// both are known for free, so nothing is queued and nothing is spent. The record still says what came of it.
		const thin = !knows.notes || knows.decisions < COUNCIL_DECISIONS_MIN || !knows.whole || knows.files === 0;
		// Known before a member is asked: this one is a person's whatever they would say, so nobody is paid to say it.
		const persons = COUNCIL_UNASKED.includes(view.never) || view.questions?.some((q) => q.vote) === false;
		const first = taken || persons || thin ? ended(record, { stop: "unasked", race: taken ? "taken-over" : null }, { why: taken ? "council-taken-over" : persons ? "floor" : knows.whole ? "thin-context" : "request-unreadable" }) : record;
		const opened = await store.open(first, text, { open: first.state === "finished" ? null : at + 60_000, waiting: at + COUNCIL_LOOK_MS });
		if (!opened) return { council: id };
		// Whether it may answer before the person does (issue #1326): one that only advises, or that nobody was asked for, never does.
		const decides = first.state === "pending" && mode === "decide";
		log("council_asked", { council: id, project, state: first.state, why: first.why ?? null });
		if (first.state === "pending") await publish(first).catch(() => log("council_enqueue_unavailable", { council: id }));
		return { council: id, ...(decides ? { decides } : {}) };
	}

	/**
	 * Whether the request's item is open and still says what the members read of it, asked once more before a settle: its words as the run had
	 * them, every comment they were given and none since. An item whose forge does not say it is open is a person's.
	 */
	async function itemStands(record) {
		const raw = await readRequest(record.request.kind, record.request.id, record);
		const view = councilRequestOf(record.request.kind, raw);
		if (view === null || !record.itemDigest || !record.commentsDigest || record.read?.classed !== "whole") return false;
		const live = await itemNow(view.source);
		if (live?.state !== "open") return false;
		const item = councilItem({ live, given: { digest: record.itemDigest }, askedAt: view.at, selfId: selfId(view.source.kind), on: forgeOf(view.source), redact });
		return !item.unread && !item.changed && !item.cut && item.since === 0 && item.commentsLeftOut === 0 && commentsDigest(item) === record.commentsDigest;
	}
	const overruled = switches === null ? async () => false : makeCouncilOverrule({ store, switches, now, log });
	const settler = switches === null || settling === null ? null : makeCouncilSettle({ ...settling, store, switches, approvals, questions, standing, counted: councilCounted, itemStands, taskEnds, overruled, now, log });

	const api = {
		/**
		 * A run parked on a request, or asked one. `request` is `{ kind, id }` with a question's `generation`; `taken` says that a
		 * reply held while the run parked already answers it. Answers whether the council has the request (`{ council: <id> }`),
		 * which the answer draft then leaves alone, or null. Never throws: a council that cannot start leaves the request exactly
		 * where it was, with its person.
		 */
		async afterPark({ job, project, baseSha, request, taken = false }) {
			try {
				if (typeof project !== "string" || !request || job?.purpose !== undefined) return null;
				const settings = settingsOf(project);
				if (!councilOn(settings) || councilOff({ job }) === true) return null;
				const raw = await readRequest(request.kind, request.id);
				const seen = councilRequestOf(request.kind, raw);
				if (seen === null || (request.kind === "question" && seen.generation !== request.generation)) return null;
				const view = seen.never === undefined && (await taskEnds(seen.source)) !== false ? { ...seen, never: "task-end", settles: false } : seen;
				return await ask({ view, project, settings, base: SHA.test(baseSha ?? "") ? baseSha : null, given: councilGiven(job?.target, { redact, on: forgeOf(view.source) }), taken });
			} catch (error) {
				log("council_unavailable", { code: typeof error?.code === "string" ? error.code : "error" });
				return null;
			}
		},

		/**
		 * A roadmap update was kept, and some of what it asked waits for a person (issue #1242): each of those requests goes to the
		 * project's council where its mandate names `roadmap` and it has a decision model, with the update's `job` as the run that asked.
		 * The members read the item as it is when it is asked about, and the project's files at its repository's newest commit, since an
		 * update has no base of its own there. The ones a council had already are left out first, then at most `COUNCIL_ROADMAP_MAX` go, and
		 * the log says how many are left for the next update. Answers `{ asked, left }`. Never throws.
		 */
		async afterRoadmap({ job, project }) {
			const told = { asked: 0, left: 0 };
			try {
				const settings = typeof project === "string" ? settingsOf(project) : null;
				if (roadmapRequests === null || !councilOn(settings) || !settings.mandate.classes.includes("roadmap") || settings.decisionModel === null || councilOff({ job }) === true) return told;
				const heads = new Map();
				const headAt = async (source) => {
					const where = `${source.kind}:${source.repo}`;
					if (!heads.has(where)) heads.set(where, await headOf(source));
					return heads.get(where);
				};
				const next = [];
				for (const raw of await roadmapRequests.waiting(project)) {
					const seen = councilRequestOf("roadmap", raw);
					const view = seen === null ? null : await turnOf(seen, settings, project, headAt);
					if (view !== null) next.push({ view, change: raw.ask });
				}
				told.left = Math.max(0, next.length - COUNCIL_ROADMAP_MAX);
				for (const { view, change } of next.slice(0, COUNCIL_ROADMAP_MAX)) {
					const item = view.item === null ? null : await itemNow(view.source);
					const got = await ask({ view, project, settings, base: await headAt(view.source), given: item === null ? null : councilGiven(item, { redact, on: forgeOf(view.source) }), change });
					if (got !== null) told.asked++;
				}
				if (next.length > 0) log("council_roadmap", { project, asked: told.asked, left: told.left });
			} catch (error) {
				log("council_unavailable", { code: typeof error?.code === "string" ? error.code : "error" });
			}
			return told;
		},

		/** Pickup: `{ data }`, `{ result }`, or `{ newer }` for a file a later release wrote. A throw fails the job, which ends the council. */
		async resolve(data, jobId) {
			const id = refOf(data);
			const record = id === null ? null : await store.stored(id);
			if (record?.newer) return { newer: "a council's record" };
			// Settled, or started by an attempt that is gone (its hold is the sweep's to settle): a Retry of a council buys nothing.
			if (record === null || !["pending", "queued"].includes(record.state) || record.jobId !== jobId) return { result: policy("council-not-needed") };
			if (now() - await waitsSince(record) > COUNCIL_START_MS) { await endUnasked(id, { stop: "refused" }, "council-late"); return { result: policy("council-late") }; }
			const live = await standing(record);
			if (live.newer) return { newer: live.newer };
			if (live.race !== null) {
				await endUnasked(id, { stop: "unasked", race: live.race }, live.why);
				return { result: policy(live.why) };
			}
			let answers;
			try { answers = await standingAnswers(); } catch (error) { if (error?.newer === true) return { newer: "the triggers file" }; throw new Error("council standing answers could not be read"); }
			const { settings, view } = live;
			const repo = `${view.source.kind}:${view.source.repo}`.toLowerCase();
			// A class is the decision model's, resolved as the job resolves it, and only one the job can bound under its cap. Every
			// request is classed, an approval too: its gate says what approving grants, and its words what the agent means to do with
			// it. Without a class a request is in no mandate.
			const decision = settings.decisionModel !== null ? splitModelEntry(settings.decisionModel) : null;
			const classifier = decision ? await Promise.resolve().then(() => resolveClassifier({ provider: decision.provider, id: decision.model })).catch(() => null) : null;
			const decisionModel = decision && inputOnlyClassifier(classifier) ? { provider: decision.provider, id: decision.model } : null;
			if (decision && !decisionModel) log("council_decision_model_unusable", { council: id });
			// Nothing but its class says whether a roadmap's request is a person's alone, so votes on one without it are paid for nothing.
			if (view.kind === "roadmap" && decisionModel === null) {
				await endUnasked(id, { stop: "unasked" }, "council-no-class");
				return { result: policy("council-no-class") };
			}
			const council = { id };
			// In memory only: a deferral that persists the job's data must not write what the members read into the queue.
			Object.defineProperties(council, {
				item: { value: view.item === null ? null : view.item.slice(view.item.indexOf(":") + 1) },
				// Its image has to ask about each question of a set (image-preflight.mjs).
				set: { value: view.questions !== undefined },
				project: { value: record.project }, itemDigest: { value: record.itemDigest ?? null },
				input: { value: { view, settings, baseSha: record.baseSha, look: record.look === true, decisionModel, standing: answers.filter((a) => a.projects.includes(record.project) && a.repo?.toLowerCase() === repo).map((a) => ({ title: a.title, text: a.text })) } },
			});
			const models = [...new Set([...settings.members.map((m) => m.model), ...(decisionModel ? [settings.decisionModel] : [])])];
			const [main, ...others] = models;
			const { provider, model } = splitModelEntry(main);
			return { data: {
				kind: "local", purpose: COUNCIL_KIND, provider, model, models, ...(others.length > 0 ? { auxiliaryModels: others } : {}), maxCostUsd: settings.maxCostUsd, maxTurns: 1,
				// Past the members' own time, for the files, the issue and the container's start. The runner ends the vote itself.
				maxMinutes: settings.maxMinutes + 5, packages: false, secretBundle: false, github: false, council,
			} };
		},

		/**
		 * The job folder: an empty read-only workspace, an outbox and `/job/council.json`. The project's files are read at the asking
		 * run's base, never from that run's workspace, whose files its agent could have written; the token that fetches them stays
		 * on the host. A fetch that fails ends the council, and so does a repository that gives none of those files, free: members who
		 * know nothing of the project settle nothing. An issue or a file that cannot be read is said to the members and the record.
		 */
		async prepare(job, { jobDir }) {
			const given = job?.council?.input;
			if (!given) return policy("council-not-needed");
			const { view, settings, baseSha } = given;
			const files = baseSha === null ? [] : await filesAt(view.source, baseSha);
			const kept = job.council.itemDigest === null ? null : (await store.readText(job.council.id))?.item ?? null;
			const item = councilItem({ live: await itemNow(view.source), given: kept === null ? null : { ...kept, digest: job.council.itemDigest }, askedAt: view.at, selfId: selfId(view.source.kind), on: forgeOf(view.source), redact });
			// A key someone wrote into the file by hand stays here: the notes and what a member looks for go to each member's provider.
			const said = (text) => (text === null ? null : redact(text));
			const { data, earlier, asks, read } = councilData({ view, project: job.council.project, base: baseSha, notes: said(settings.notes), files, item, standing: given.standing, decisions: await store.decisions(job.council.project) });
			if (filesShown(data) === 0) {
				await endUnasked(job.council.id, { stop: "unasked" }, "council-no-files", { files: 0 });
				return policy("council-no-files");
			}
			const workspace = join(jobDir, "workspace");
			const outboxDir = join(jobDir, "outbox");
			fs.mkdirSync(workspace, { recursive: true });
			fs.mkdirSync(outboxDir, { recursive: true });
			fs.writeFileSync(join(jobDir, "prompt.md"), "", { mode: 0o444 });
			fs.writeFileSync(join(jobDir, "event.json"), JSON.stringify({ source: COUNCIL_KIND }), { mode: 0o444 });
			const input = councilInputOf({ settings: { ...settings, members: settings.members.map((m) => ({ ...m, looksFor: said(m.looksFor) })) }, decisionModel: given.decisionModel, view, data, earlier, asks, look: given.look });
			fs.writeFileSync(join(jobDir, "council.json"), JSON.stringify(input), { mode: 0o444 });
			Object.defineProperty(job.council, "outbox", { value: outboxDir, configurable: true });
			Object.defineProperty(job.council, "read", { value: read, configurable: true });
			Object.defineProperty(job.council, "comments", { value: commentsDigest(item), configurable: true });
			// Whether a class was asked for at all, which is when one may come back (council-output.mjs).
			Object.defineProperty(job.council, "asked", { value: view.questions ? view.questions.map((q) => input.questions.find((row) => row.key === q.key)?.asks != null) : input.asks !== null, configurable: true });
			Object.defineProperty(job.council, "files", { value: filesShown(data), configurable: true });
			return { workspace, jobDir, outboxDir, sha: null, materialised: [], workspaceReadOnly: true };
		},

		/**
		 * In the processor, past every gate that can refuse or defer the job and before every reserve and the container: the
		 * council's whole cap on the project's UTC day, or no council. `{}` when held, else `{ result }`.
		 */
		async hold(job) {
			const id = refOf(job);
			const given = job?.council?.input;
			if (id === null || !given) return { result: policy("council-not-needed") };
			const day = utcDay(now());
			const waiting = await store.stored(id);
			// All of it again: the files took their time, and from here on it costs money.
			const live = waiting && !waiting.newer && ["pending", "queued"].includes(waiting.state) ? await standing(waiting) : { race: null, why: null };
			// Nothing can defer a job from here, so a file this release cannot read ends the council, free.
			if (live.newer) return { result: policy("council-unavailable") };
			const held = await store.update(id, (record) => {
				if (!["pending", "queued"].includes(record.state)) return null;
				// The project's part is judged in the write itself: a day's cap a person lowered while this job was prepared binds it.
				if (live.race !== null || projectMoved(record)) return null;
				const startedAt = now();
				return {
					record: { ...record, state: "voting", startedAt, deadlineAt: startedAt + record.minutes * 60_000, day, heldMicros: record.capMicros, read: job.council.read ?? null, commentsDigest: job.council.comments ?? null, asked: Array.isArray(job.council.asked) ? job.council.asked.includes(true) : job.council.asked === true, knows: { ...record.knows, files: job.council.files ?? 0 },
						...(record.questions ? { questions: record.questions.map((q, i) => ({ ...q, asked: job.council.asked?.[i] === true, classable: job.council.read?.questions?.[i] ?? null })) } : {}) },
					open: startedAt + record.minutes * 60_000 + COUNCIL_SETTLE_GRACE_MS, hold: record.capMicros, count: 1, day, dayLimit: usd(settingsOf(record.project).dayUsd),
				};
			});
			if (held.ok) { follow(job.council, held.record); return {}; }
			// Closed by `refused`, as every other cap with no room for it is.
			if (held.capped) return { result: policy("council-day-cap") };
			const waits = held.declined && ["pending", "queued"].includes(held.record.state);
			const race = waits && live.race !== "taken-over" ? "request-changed" : "taken-over";
			const why = race === live.race ? live.why : `council-${race}`;
			if (waits) await endUnasked(id, { stop: "unasked", race }, why);
			return { result: policy(why) };
		},

		/**
		 * After the container, or after any way out between the hold and it. With no container the hold goes back whole and the
		 * council waits again, for `refused` to say why. Otherwise the votes are read off the digest the signed line carried, the
		 * request and the settings are read once more, and the record is counted as it stands when it is written.
		 */
		async collect({ job, prepared, containerRan = true, usage = null }) {
			const id = refOf(job);
			if (id === null) return null;
			job.council.unfollow?.();
			if (!containerRan) {
				await store.update(id, (record) => (record.state === "voting" ? { record: { ...record, ...(record.questions ? { questions: record.questions.map((q) => ({ ...q, asked: null, classable: null })) } : {}), state: "queued", startedAt: null, deadlineAt: null, heldMicros: 0, voted: null, read: null, commentsDigest: null, knows: { ...record.knows, files: null } }, open: now() + COUNCIL_LOOK_MS, hold: -(record.heldMicros ?? 0), count: -1, day: record.day } : null));
				return null;
			}
			const stored = await store.stored(id);
			if (stored === null || stored.newer) return null;
			const output = readCouncilOutput({ dir: prepared?.outboxDir, digest: prepared?.councilDigest, record: stored, fs });
			const reason = prepared?.councilReason ?? null;
			let race = null;
			let moved = null;
			let unread = false;
			try { const live = await standing(stored); race = live.race ?? null; moved = live.why ?? null; unread = live.newer !== undefined; } catch { unread = true; }
			// Why the votes ended: the runner's own word, or what its line said before any call, or nothing that can be trusted.
			const stop = reason === "council-over-cap" ? "cap" : output ? (output.stop ?? (unread ? "lost" : null)) : reason === "council-refused" ? "refused" : "lost";
			const costMicros = Number.isFinite(usage?.costUsd) && usage.costUsd >= 0 ? Math.ceil(usage.costUsd * 1e6) : null;
			const text = output ? await store.readText(id).catch(() => null) : null;
			const got = await store.update(id, (record) => {
				if (record.state !== "voting") return null;
				// What the meter counted, or the whole cap where nothing signed says: a spend nobody can read is the most it could be.
				const spend = costMicros ?? record.heldMicros ?? 0;
				// What the members read is what counts, and only the runner knows which earlier decisions those were.
				const knew = output ? { knows: { ...record.knows, decisions: output.earlier }, read: record.read ? { ...record.read, decisions: output.earlier } : null } : {};
				const late = race ?? (unread || !projectMoved(record) ? null : "request-changed");
				// A trigger that changed is its own reason beside the votes; any other race is said by its outcome.
				const why = moved === "council-trigger-changed" && !record.person ? moved : unread && stop === "lost" ? "council-unavailable" : reason ?? null;
				return {
					record: ended(record, { stop, race: late }, { ...knew, votes: output?.votes ?? [], looks: output?.looks ?? [], classed: output?.classed ?? null, ...(output?.questions ? { questions: output.questions } : {}), costMicros, heldMicros: 0, why }),
					open: null, hold: -(record.heldMicros ?? 0), spend, day: record.day,
					...(text && output ? { text: { ...text, reasons: output.reasons.map((r) => ({ ...r, text: clean(redact(r.text), 600) ?? "" })) } } : {}),
				};
			});
			if (got.ok) log("council_ended", { council: id, outcomes: got.record.outcomes, votes: got.record.votes.length, costMicros });
			if (!got.ok) return null;
			// What it would settle is written before it is settled: a worker that dies in between leaves the request to its person.
			return (settler === null ? null : await settler.settle(id)) ?? got.record;
		},

		/** The job ended with no container and its council still waiting: a cap had no room for it, or something refused it. Free either way. */
		async refused(data, result) {
			const id = refOf(data);
			if (id === null) return null;
			const reason = typeof result?.reason === "string" ? result.reason : null;
			return endUnasked(id, { stop: reason !== null && CAP_REASONS.test(reason) ? "cap" : "refused" }, reason ?? "council-unavailable").catch(() => { log("council_unavailable", { code: "refused" }); return null; });
		},

		/**
		 * What became of a request, told the moment this worker knows it: `{ kind, id }`, and for a resume-mode question the reply
		 * itself (`reply`, `phrase`, `who`), whose choice no store keeps. `at` is when the reply reached pi-dispatch: the store
		 * dates a decision at the pickup of its job, and a reply that waited for a slot while the members voted was first all
		 * the same. Never throws.
		 */
		async decided({ kind, id, at = null, reply = null, phrase = null, who = null }) {
			try {
				const raw = await readRequest(kind, id);
				const generation = kind === "question" ? raw?.generation : 0;
				const council = councilId({ kind, id, generation });
				if (council === null || (await store.read(council)) === null) return false;
				let outcome = councilRequestOutcome(kind, raw, { generation });
				// A council's own decision is no person's, and no earlier decision of one.
				if (outcome?.ended === "council") return false;
				if (outcome?.replied) {
					if (typeof reply !== "string") return false;
					const said = readReply(reply, { phrase });
					// The console sends a choice in resume mode as the words the conversation reads (admin job-actions.mjs).
					const chosen = said.choice ?? /^Chosen: ([a-z][a-z0-9-]{0,23}) \(/.exec(said.text)?.[1] ?? null;
					outcome = { person: { choice: said.decision === "approved" ? "approve" : said.decision === "declined" ? "decline" : chosen, said: said.text, who, at: outcome.at } };
				}
				if (outcome?.person && Number.isSafeInteger(at) && at < outcome.person.at) outcome = { person: { ...outcome.person, at } };
				return outcome === null ? false : await notePerson(council, outcome);
			} catch { log("council_unavailable", { code: "decided" }); return false; }
		},

		/**
		 * A run starts by what a council settled (`council`, as the request's own store names it), or the run that asked goes on with it in its own
		 * sandbox (issue #1567): kept by the run's id, so that a person who steers or ends it is known to overrule that council. And the record names it
		 * as the run that goes on, for its pages, which until then named the one queued for the answer. Never throws.
		 */
		async started({ council, runId }) {
			try {
				await store.noteRun(runId, council);
				const goesOn = runId.replace(/\.r[1-9]$/, "");
				await store.update(council, (record) => (record.settled && record.settled.runId !== goesOn ? { record: { ...record, settled: { ...record.settled, runId: goesOn } } } : null));
			} catch { log("council_unavailable", { code: "started" }); }
		},
		/** The run `runId` that was to go on by `council` has no dollar cap on this worker, so its request is a person's again. Answers whether it is. Throws where a store did not answer. */
		uncapped: async ({ council, runId }) => {
			const got = settler === null ? { ok: false } : await settler.giveBack({ council, runId });
			if (got.error) throw new Error("question could not be given back");
			return got.ok === true;
		},
		/** The question runtime's `councilBack`: what `council` answered, given back since its run ended before it started. */
		giveBack: (asked) => (settler === null ? { error: "council-unavailable" } : settler.giveBack(asked)),
		/** A person steered or ended the run `runId`: `ended` is `steered`, `cancelled` or `closed`. Nothing for a run no council settled. Never throws. */
		overruled: ({ runId, ended }) => overruled({ runId, ended }),
		/**
		 * The run `runId` that went on by a council has ended. Where its issue closed while it worked, and by anybody but this worker's own account, a person was
		 * done with it: they overruled the council. A run that waited in its sandbox started before it settled (issue #1567), so only what closed since then counts. A forge that does not say who closed it counts as one. Never throws.
		 */
		async runEnded({ runId, startedAt }) {
			try {
				const id = await store.ofRun(runId);
				const record = id === null ? null : await store.stored(id);
				if (!record?.settled || record.person || typeof readItem !== "function") return false;
				const raw = await readRequest(record.request.kind, record.request.id, record);
				const view = raw === null ? null : councilRequestOf(record.request.kind, raw);
				const item = view === null ? null : await itemNow(view.source);
				if (item === null || item.state === "open" || !Number.isFinite(item.closedAt) || item.closedAt < Math.max(startedAt, record.settled.at)) return false;
				const self = selfId(view.source.kind);
				if (item.closedBy !== null && item.closedBy !== undefined && self !== null && String(item.closedBy).toLowerCase() === String(self).toLowerCase()) return false;
				return await overruled({ council: id, ended: "closed" });
			} catch { log("council_unavailable", { code: "closed" }); return false; }
		},
		/**
		 * A person's bare answer on an item whose request a council settled already (`/approve`, `/decline`, `/choose <key>`), where nothing on it waits for one: what it
		 * means for that council, and never a paid run of its own. Null for every other comment. `{ word: "overruled" | "same", text }`: another choice than the council's
		 * counts as missed and stops its run where that can be, the same one starts nothing again. `{ error: true }` where a council did settle there and the rest did not
		 * answer: tried again, since the ordinary way is a paid run. Never throws.
		 */
		async personSays({ job }) {
			let settledThere = false;
			try {
				const word = settler === null ? null : councilWordOf(job);
				if (word === null) return null;
				const { said, reply, item } = word;
				const ids = await store.settledOn(item);
				if (ids.length === 0) return null;
				settledThere = true;
				const waits = await askedThere(job, { questions, approvals });
				if (waits?.error) return { error: true };
				if (waits) return null;
				for (const id of ids) {
					const record = await store.stored(id);
					if (!councilTakes(record, said)) continue;
					// A set takes no key of its own: `/decline` says no to all of it, and answers none of its questions (issue #1566).
					const set = Array.isArray(record.questions);
					// A person's own answer to the question, in words of its keys: settled on the task as any answer is (issue #1568), which the council's never was.
					if (record.request.kind === "question" && !set) await keepAnswer({ job, record, reply });
					const answer = (word, how) => ({ word, text: councilAfterComment({ project: record.project, choice: councilChose(record), how }) });
					if (!set && said === record.would) return answer("same", "same");
					// This very comment's no, whose reply never got out: it is told what came of its own, and not that somebody was before it.
					const delivery = typeof job.trigger.deliveryId === "string" ? job.trigger.deliveryId : null;
					if (record.person && !record.unstopped) return answer("overruled", delivery !== null && record.saidBy === delivery ? "noted" : "before");
					// Noted before anything is told to stop: a worker that dies on the way leaves the rest to the next look, and to this job's own retry.
					if (!(await store.update(id, (stored) => ({ record: { ...stored, saidBy: stored.saidBy ?? delivery, unstopped: stored.unstopped ?? { at: now(), by: approvalActor(job)?.id ?? null } }, waiting: now() + STOP_AGAIN_MS }))).ok) return { error: true };
					return answer("overruled", await stopOverruled(id));
				}
				return null;
			} catch {
				log("council_unavailable", { code: "says" });
				// An item no council settled on is the ordinary way's, whatever did not answer. On one that a council did, the answer is tried again: the ordinary way starts a run.
				return settledThere ? { error: true } : null;
			}
		},

		/**
		 * Every minute, on every worker: a council whose job was never queued is queued, one whose job is gone is ended, and a
		 * decision nobody told this of is found in the request's own store. Whatever the projects say now: a council turned off
		 * while its worker was dead still holds its project's money. Two small reads where there is none. Never throws.
		 */
		async tick() {
			let looked = 0;
			const each = async (index, look) => {
				let ids = [];
				try { ids = await store.due(index); } catch { log("council_sweep_unavailable", { index }); }
				for (const id of ids) {
					looked++;
					try { await look(id); } catch { log("council_sweep_unavailable", { index }); await store.lookAgain(index, id, now() + COUNCIL_LOOK_MS).catch(() => {}); }
				}
			};
			await each("open", lookAtJob);
			await each("waiting", lookAtPerson);
			// A switch that another council stands beside by now goes off, and one that went off by itself is said once (issue #1241). By the file on
			// disk: the copy this worker holds may be a moment older than the press that wrote the file and put the switch on.
			if (settler !== null) try { await closeIfRestored({ switches, store, seen: settling.seen, log }); for (const { project, held } of await switches.look(settling.projectsNow())) await settler.tellBack(project, held); } catch { log("council_sweep_unavailable", { index: "switch" }); }
			return { looked };
		},
	};

	/**
	 * While the members vote: how many votes are in, on the record, so that a person who looks sees them come and can decide not to
	 * wait. It looks at the file the runner writes after each vote and stops when the votes are collected, or at the council's own
	 * end for a job that never gets there. A venue that copies the folder back only at the end shows none, and nothing here fails.
	 */
	function follow(council, { id, deadlineAt }) {
		let last = 0;
		let busy = false;
		const stop = () => stopEvery(timer);
		const timer = every(async () => {
			if (now() > deadlineAt + COUNCIL_SETTLE_GRACE_MS) return stop();
			const voted = busy ? null : votesSoFar({ dir: council.outbox, fs });
			if (voted === null || voted <= last) return undefined;
			busy = true;
			try {
				const got = await store.update(id, (record) => (record.state === "voting" ? { record: { ...record, voted } } : null));
				last = voted;
				if (!got.ok) stop();
			} catch {} finally { busy = false; }
			return undefined;
		}, COUNCIL_FOLLOW_MS);
		timer?.unref?.();
		Object.defineProperty(council, "unfollow", { value: stop, configurable: true });
	}

	async function lookAtJob(id) {
		const record = await store.stored(id);
		if (record === null || record.newer || record.state === "finished") return store.lookAgain("open", id, null);
		if (record.state === "pending") {
			if (now() - record.at <= COUNCIL_START_MS) return publish(record);
			return endUnasked(id, { stop: "refused" }, "council-late");
		}
		const state = await jobState(record.jobId);
		if (["missing", "completed", "failed"].includes(state) || (record.state === "queued" && now() - await waitsSince(record) > COUNCIL_START_MS + COUNCIL_LOOK_MS)) {
			if (record.state === "queued") return endUnasked(id, { stop: "refused" }, "council-unavailable");
			// Its worker died with the hold taken and no word of what it spent, so the day keeps the whole of it.
			await store.update(id, (stored) => (stored.state === "voting" ? { record: ended(stored, { stop: "lost" }, { why: "council-unavailable", costMicros: null, heldMicros: 0 }), open: null, hold: -(stored.heldMicros ?? 0), spend: stored.heldMicros ?? 0, day: stored.day } : null));
			return undefined;
		}
		return store.lookAgain("open", id, now() + COUNCIL_LOOK_MS);
	}

	/** Best effort: an answer that was not kept costs a question asked twice, and must not cost the no it came with. */
	async function keepAnswer({ job, record, reply }) {
		if (settledAnswers === null) return;
		try {
			const raw = await readRequest("question", record.request.id);
			// Asked again since: what they said is to the question as it was, and that one is not there any more.
			if (raw === null || raw.generation !== record.request.generation) return;
			const choice = raw.options === "choice" ? (raw.choices ?? []).find((c) => c.key === reply.choice) ?? null : null;
			const answered = settledEntries(raw, { words: reply.text, decision: raw.options === "approve-decline" ? reply.decision : null, choice, at: now(), by: "forge" });
			await settledAnswers.forRun({ item: workItemOf(job.kind, job.repo, job.target), answered });
		} catch { log("settled_unread", { reason: "council" }); }
	}
	/**
	 * The run of an overruled council told to stop, now and at every look until it has ended: a no that nobody confirmed is a run that may still be working and spending. Answers
	 * `makeCouncilStop`'s word. The no itself counts whatever the word is.
	 */
	async function stopOverruled(id) {
		const { settled, request, unstopped, person } = await store.stored(id);
		const found = await settling.stop({ runId: settled.runId, request, by: unstopped?.by ?? null }).catch(() => "unconfirmed");
		// Its job failed, and what may go on from it is not queued: it has ended where a look before this one, `STOP_AGAIN_MS` apart, found the same. By this worker's clock alone or
		// another's of the fleet, never by the host's that failed.
		const how = found !== "follows" ? found : Number.isSafeInteger(unstopped?.failed) && now() - unstopped.failed >= STOP_AGAIN_MS / 2 ? "ended" : "unconfirmed";
		if (found === "follows" && how === "unconfirmed" && unstopped && unstopped.failed === undefined) await store.update(id, (stored) => (stored.unstopped ? { record: { ...stored, unstopped: { ...stored.unstopped, failed: now() } } } : null));
		// What ends a run by its own door tells the council of it too, and the first word is the one that stands.
		if (!person) await overruled({ council: id, ended: "declined" });
		if (!(await store.stored(id))?.person) throw new Error("a person's no could not be noted");
		if (how !== "unconfirmed") await store.update(id, (stored) => ({ record: { ...stored, unstopped: null }, waiting: null }));
		return how;
	}

	async function lookAtPerson(id) {
		const record = await store.stored(id);
		if (record?.unstopped && settler !== null) {
			// The next look first: several workers look, and one of them is enough.
			await store.lookAgain("waiting", id, now() + STOP_AGAIN_MS);
			const how = await stopOverruled(id).catch(() => "unconfirmed");
			return log("council_stop_again", { council: id, state: how });
		}
		if (record === null || record.newer || record.person) return store.lookAgain("waiting", id, null);
		if (record.settled) return settler === null ? store.lookAgain("waiting", id, now() + COUNCIL_LOOK_MS) : settler.carryOut(record);
		const outcome = councilRequestOutcome(record.request.kind, await readRequest(record.request.kind, record.request.id, record), { generation: record.request.generation });
		if (outcome === null || (outcome.replied && now() - (outcome.at ?? 0) < REPLY_GRACE_MS)) return store.lookAgain("waiting", id, now() + COUNCIL_LOOK_MS);
		if (outcome.ended === "council") return store.lookAgain("waiting", id, null);
		return notePerson(id, outcome.replied ? { ended: "answered", at: outcome.at } : outcome);
	}

	/**
	 * `AGENTS.md` and `README.md` at one commit, through git's own objects: nothing is checked out, and a link is not followed. One
	 * that is there and cannot be handed over is said so (`missing`); one the repository does not have is not.
	 */
	async function filesAt(source, sha) {
		return withRepository(source, async (run) => {
			await run(["fetch", "--depth=1", "--no-tags", "--no-recurse-submodules", "origin", sha], true);
			const files = [];
			for (const name of ["AGENTS.md", "README.md"]) {
				const [entry] = String(await run(["ls-tree", "-l", sha, "--", name])).split("\n");
				if (entry.trim() === "") continue;
				const size = /^100(?:644|755) blob [a-f0-9]+ +(\d+)\t/.exec(entry)?.[1];
				const missing = size === undefined ? (entry.startsWith("120000 ") ? "link" : "unreadable") : Number(size) > FILE_MAX_BYTES ? "large" : null;
				const text = missing === null ? await run(["show", `${sha}:${name}`]).then((out) => redact(String(out)), () => null) : null;
				if (text !== null) files.push({ name, text });
				else files.push({ name, missing: missing ?? "unreadable", bytes: Number(size ?? 0) });
				if (text === null) log("council_file_missing", { name, why: missing ?? "unreadable" });
			}
			return files;
		});
	}

	/** The newest commit of a repository's default branch, or null where the forge does not say: a council with none is told so and asks nobody. */
	async function headOf(source) {
		try {
			const said = String(await withRepository(source, (run) => run(["ls-remote", "origin", "HEAD"], true)));
			return /^([a-f0-9]{40}|[a-f0-9]{64})\tHEAD$/m.exec(said)?.[1] ?? null;
		} catch { log("council_head_unread", {}); return null; }
	}

	/** `work(run)` in an empty repository whose `origin` is `source`'s, with the token only where a command reaches it. Gone afterwards. */
	async function withRepository(source, work) {
		const token = await mint(source);
		const helper = askpass();
		try {
			const dir = join(helper.dir, "repository");
			fs.mkdirSync(dir, { recursive: true });
			// env-internal PATH: the worker's own search path, so the fetch finds git's helpers (`git-upload-pack`).
			const base = hostCloneEnvironment({ home: join(helper.dir, "home"), path: env.PATH });
			const run = (args, net = false) => git(dir, hardenedCloneArgs(args), { timeout: GIT_MS, env: net ? { ...base, GIT_TERMINAL_PROMPT: "0", GIT_ASKPASS: helper.path, GIT_ASKPASS_TOKEN: token } : base });
			await run(["init", "-q"]);
			await run(["remote", "add", "origin", remoteUrlFor(source)]);
			return await work(run);
		} finally {
			fs.rmSync(helper.dir, { recursive: true, force: true });
		}
	}

	/** The forge an item is on, as its texts are compared (council-context.mjs `comparable`): its kind, what the item is and the repository's address. */
	function forgeOf(source) {
		let base = null;
		try { base = String(remoteUrlFor(source)).replace(/\.git$/, ""); } catch {}
		return { kind: source.kind, type: source.target?.type ?? null, base };
	}

	/** The issue or pull request as its forge shows it now, as it came, or null. */
	async function itemNow(source) {
		if (typeof readItem !== "function" || source.target === undefined) return null;
		try {
			return await readItem({ repo: `${source.kind}:${source.repo}`, type: source.target.type, number: source.target.number, signal: AbortSignal.timeout(ITEM_MS) });
		} catch { log("council_item_unread", {}); return null; }
	}
	return api;
}

/**
 * `/job/council.json` as the runner reads it (`validateCouncilInput`, image/runner/src/council.mjs), for one council. A set's (issue #1566) is `version` 2 and names
 * the questions its members are asked about, each with its own choices and the texts of its own class, null for one that has none: `councilSets` is the image that reads it.
 */
export function councilInputOf({ settings, decisionModel = null, view, data, earlier = [], asks = null, look = false }) {
	const asked = view.questions?.map((q, i) => ({ vote: q.vote, key: q.key, choices: q.choices.map((c) => c.key), asks: decisionModel === null ? null : asks[i] })).filter((q) => q.vote).map(({ vote: _vote, ...row }) => row) ?? null;
	return {
		version: asked === null ? 1 : 2,
		members: settings.members.map((m) => { const { provider, model } = splitModelEntry(m.model); return { role: m.role, looksFor: m.looksFor, model: { provider, id: model } }; }),
		rounds: settings.rounds, limitMs: settings.maxMinutes * 60_000,
		// No text whole enough to class is no class asked: the decision model is named only beside the text it reads.
		...(asked === null ? { decisionModel: asks === null ? null : decisionModel, choices: view.choices.map((c) => c.key), asks: decisionModel === null ? null : asks } : { decisionModel: asked.some((q) => q.asks !== null) ? decisionModel : null, questions: asked }),
		look, data, earlier,
	};
}
