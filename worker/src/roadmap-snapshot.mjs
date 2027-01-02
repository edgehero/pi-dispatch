/**
 * A roadmap job's input, `/job/roadmap.json` (issue #1254, `INT-ROADMAP-CONTRACT`): what the flow keeps the roadmap
 * from. Built on the host before anything of the job is written, from the project's settings, its stored roadmap and
 * pins, and its open items read fresh (`readRoadmapItems`); written 0444 on the read-only `/job` mount, as a portfolio
 * job's snapshot is.
 *
 * FACTS ONLY. References, kinds, lanes, pins, drafts, change times and links, the person's own goals and limits. No
 * issue text, no title and no author handle: the flow reads what an issue says with its own token, as data
 * (`CONST-ISSUE-TEXT-IS-DATA`). Beside the goals the one text is what a person decided of what the goal waits for (issue #1573): the
 * question as an update asked it, and the answer, with a day and no name. Bounded at `ROADMAP_SNAPSHOT_MAX_BYTES`: a project whose snapshot would not fit is
 * refused before its job spends (`roadmap-snapshot-oversize`), never cut silently.
 */
import { InfraRetry } from "./processor.mjs";
import { roadmapTakesCommand } from "./projects.mjs";
import { keepRoadmapFacts } from "./roadmap-collect.mjs";
import { decisionsOf, misread, openDecisions } from "./roadmap-decisions.mjs";
import { ROADMAP_ALONE, ROADMAP_LANES, positionsOf, roadmapId } from "./roadmap-plan.mjs";

export const ROADMAP_SNAPSHOT_VERSION = 1;
export const ROADMAP_SNAPSHOT_MAX_BYTES = 256 * 1024;
export const ROADMAP_SNAPSHOT_OVERSIZE = "roadmap-snapshot-oversize";
/** A roadmap job whose project is gone from projects.json, or whose roadmap is off, before it spends. */
export const ROADMAP_NO_PROJECT = "roadmap-no-project";
export const ROADMAP_OFF = "roadmap-off";
/** A roadmap job that runs a command its project does not name (`roadmap.command`, issue #1848), before it spends and when its plan is taken. */
export const ROADMAP_COMMAND_NOT_ALLOWED = "roadmap-command-not-allowed";

const iso = (ms) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);

/**
 * The snapshot's body for one project: `{ body }`, or `{ outcome: "policy", reason }`. `settings` the project's roadmap
 * settings, `goal` its goal (`{ name, date }`, or null), `current` the stored `{ id, roadmap }` (or null), `pins` `{ ref: lane }`, `last` the last outcome (or null),
 * `read` `readRoadmapItems`' answer, `decisions` the decisions' record (`decisionsOf`), or null where it could not be read,
 * `workGoals` what `goalsForFlow` made of the goals (issue #1674), or null where they could not be read.
 */
export function buildRoadmapSnapshot({ project, settings, goal = null, current, pins = {}, last = null, read, decisions = decisionsOf(null), workGoals = null }) {
	const roadmap = current?.roadmap ?? null;
	const at = roadmap ? positionsOf(roadmap) : new Map();
	const body = {
		version: ROADMAP_SNAPSHOT_VERSION,
		project,
		roadmap: roadmap ? roadmapId(roadmap) : null,
		mode: settings.mode,
		goals: typeof settings.goals === "string" ? settings.goals : null,
		// Issue #1363: what the project works towards and by when, beside the words its flow steers by. Read as data, never applied.
		goal: goal && typeof goal.name === "string" && typeof goal.date === "string" ? { name: goal.name, date: goal.date } : null,
		// Issue #1674: every goal this project's items work for, and below at each item which. Its presence says that this worker takes `forGoal` in the update: an
		// earlier one refuses the key. Null where the goals could not be read, or where there was no room for them.
		goalList: workGoals === null ? null : workGoals.list,
		// Issue #1242's decision notes join here once a project's council keeps them.
		decisionNotes: [],
		limits: { now: settings.nowLimit, movesPerUpdate: settings.movesPerUpdate },
		alone: Array.isArray(settings.alone) ? [...settings.alone] : [...ROADMAP_ALONE],
		last: last && typeof last.outcome === "string" ? { at: typeof last.at === "string" ? last.at : null, outcome: last.outcome } : null,
		// The items the roadmap in force says wait for a person, and since when (`INT-ROADMAP-CONTRACT` `waitsFor`), so an
		// update that still finds one waiting keeps its day. Whom for and why are the flow's own words and stay out, as its
		// reasons do. Its presence also says this worker takes `waitsFor` in the update: an earlier one refuses the key.
		waitsFor: Object.fromEntries(Object.entries(roadmap?.waitsFor ?? {}).filter(([ref, w]) => at.has(ref) && at.get(ref).lane !== "notPlanned" && typeof w?.since === "string").map(([ref, w]) => [ref, { since: w.since }])),
		decisions: decisionsForFlow(decisions),
		// The pinned forge issue the last update mirrored the roadmap to, so the flow writes the same one again; never an item.
		mirror: typeof last?.mirror?.ref === "string" ? last.mirror.ref : null,
		cut: read?.cut === true,
		repos: (read?.repos ?? []).map((r) => ({ member: r.member, state: r.state, ...(r.cut === true && { cut: true }) })),
		// In the roadmap's order: each lane's items in their place (Now, Next, Later, Not planned), then the items no lane
		// holds yet, in the forge's order. `position` is the item's place in its lane, from 0.
		items: orderOf((read?.items ?? []).filter((i) => i.ref !== last?.mirror?.ref), at).map((i) => ({
			ref: i.ref,
			kind: i.kind,
			lane: at.get(i.ref)?.lane ?? null,
			position: at.get(i.ref)?.index ?? null,
			pinned: Object.hasOwn(pins, i.ref) ? pins[i.ref] : null,
			goal: workGoals?.of.get(i.ref.toLowerCase()) ?? null,
			draft: i.draft === true,
			updatedAt: iso(i.updatedAt),
			blockedBy: i.blockedBy,
			blocks: i.blocks,
			parent: i.parent,
			children: i.children,
			closes: i.closes,
		})),
	};
	let text = JSON.stringify(body);
	// The goals make way first: without them an update says of no move which goal it is for, and nothing else is lost.
	if (Buffer.byteLength(text, "utf8") > ROADMAP_SNAPSHOT_MAX_BYTES && body.goalList !== null) {
		body.goalList = null;
		for (const item of body.items) item.goal = null;
		text = JSON.stringify(body);
	}
	// What a person decided makes way for the items, the oldest first, and the flow is told how many it does not see. Then the choices of
	// what is open, of the one that holds up the least first: they are never why an update is refused.
	if (Buffer.byteLength(text, "utf8") > ROADMAP_SNAPSHOT_MAX_BYTES && body.decisions !== null) {
		const { decided, open } = body.decisions;
		const steps = decided.length + open.length;
		for (let n = 1; n <= steps; n += 1) {
			const kept = Math.max(0, decided.length - n);
			const whole = Math.min(open.length, steps - n);
			const less = JSON.stringify({ ...body, decisions: { open: open.map(({ choices, ...d }, i) => (i < whole ? { ...d, choices } : d)), decided: decided.slice(0, kept), ...(kept < decided.length && { left: decided.length - kept }) } });
			if (Buffer.byteLength(less, "utf8") <= ROADMAP_SNAPSHOT_MAX_BYTES) return { body: less };
		}
	}
	if (Buffer.byteLength(text, "utf8") > ROADMAP_SNAPSHOT_MAX_BYTES) return { outcome: "policy", reason: ROADMAP_SNAPSHOT_OVERSIZE };
	return { body: text };
}

/**
 * What the goal waits for, as the flow reads it (issue #1573): what is still open, `{ id, question, choices, since }`, and what a person decided, the newest
 * first, `{ id, question, answer, at, changed? }`. Its presence says that this worker takes `decisions` in the update: an earlier one refuses the
 * key. Null, so said, where the record could not be read: the flow then leaves the key out, and the list stands.
 */
function decisionsForFlow(record) {
	if (record === null || record.newer || record.corrupt) return null;
	const day = (ms) => new Date(ms).toISOString().slice(0, 10);
	return {
		// With its choices, since an answer stands for them too: a flow that asks it again needs their exact words.
		open: openDecisions(record).map((d) => ({ id: d.id, question: d.question, choices: d.choices.map((c) => ({ label: c.label, ...(c.effect !== undefined && { effect: c.effect }) })), since: day(d.since) })),
		// An answer the flow would read under an open question is not one to plan by.
		decided: record.decided.filter((e) => !misread(record, e)).map((e) => ({ id: e.id, question: e.question, answer: e.answer, at: day(e.at), ...(e.changed !== undefined && { changed: e.changed }) })),
	};
}

/** The items in the roadmap's order: placed ones by lane and place, then the rest as read. */
function orderOf(items, at) {
	const rank = (i) => {
		const p = at.get(i.ref);
		return p ? ROADMAP_LANES.indexOf(p.lane) * 100_000 + p.index : Number.MAX_SAFE_INTEGER;
	};
	return items.map((item, n) => ({ item, n })).sort((a, b) => rank(a.item) - rank(b.item) || a.n - b.n).map(({ item }) => item);
}

/**
 * The builder prepare.mjs asks for a confirmed roadmap job: `(job, project) => { body } | { outcome: "policy", reason }`.
 * `projects()` is the live parsed projects.json, `store` the roadmap store, `readItems(members)` `readRoadmapItems` over
 * the host's readers. A store that does not answer throws, and the job's attempt retries; a forge that does not answer
 * is an unread repository the snapshot says, never a refusal. `goalOf(project)` the goal it is kept for, `{ name, day }` or null, `workGoalsOf(project)` its goals
 * (`goalsForFlow`; issue #1674): where those do not read, the flow is told so and still keeps the roadmap.
 */
export function makeRoadmapSnapshot({ projects = () => [], store, readItems, goalOf = async () => null, workGoalsOf = async () => null, now = () => Date.now(), log = () => {} }) {
	return async function roadmapSnapshot(job, project) {
		const entry = (projects() ?? []).find((p) => p.id === project);
		if (!entry) return { outcome: "policy", reason: ROADMAP_NO_PROJECT };
		if (!entry.roadmap || entry.roadmap.mode === "off") return { outcome: "policy", reason: ROADMAP_OFF };
		if (job?.command !== undefined && !roadmapTakesCommand(entry.roadmap, job.command)) return { outcome: "policy", reason: ROADMAP_COMMAND_NOT_ALLOWED };
		let current, pins, last, decisions, goal;
		try {
			[current, pins, last, decisions, goal] = await Promise.all([store.current(project), store.pins(project), store.last(project), store.decisions(project), goalOf(project)]);
		} catch (error) {
			// Valkey did not answer: the attempt retries (`CONST-RETRY-INFRA-ONLY`), as a portfolio snapshot's does.
			throw new InfraRetry("the roadmap snapshot could not be read", { cause: error });
		}
		const [read, workGoals] = await Promise.all([
			readItems(entry.members),
			Promise.resolve().then(() => workGoalsOf(project)).catch((error) => { log("roadmap_goals_unread", { project, code: typeof error?.code === "string" ? error.code : "error" }); return null; }),
		]);
		// The Roadmap page's facts, from the read this job's snapshot is built from (issue #1254, the Roadmap tab).
		const mirrorRef = last && !last.corrupt && typeof last.mirror?.ref === "string" ? last.mirror.ref : null;
		await keepRoadmapFacts(store, project, mirrorRef === null ? read : { ...read, items: (read?.items ?? []).filter((i) => i.ref !== mirrorRef), ...(Array.isArray(read?.done) && { done: read.done.filter((i) => i.ref !== mirrorRef) }) }, now(), log, { roadmap: current && !current.corrupt ? current.roadmap ?? null : null });
		return buildRoadmapSnapshot({ project, settings: entry.roadmap, goal: goal === null ? null : { name: goal.name, date: goal.day }, current: current?.corrupt ? null : current, pins, last: last?.corrupt ? null : last, read, decisions, workGoals });
	};
}
