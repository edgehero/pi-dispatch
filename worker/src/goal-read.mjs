/**
 * Everything the goals are worked out from, read once (issue #1674, `INT-GOALS`): the one reader of the worker's look and of the console, so neither can say something else of a goal.
 *
 * HOW MANY READS does not depend on how many goals there are: each kind of thing is one call to Valkey, for every goal, project and task together.
 *
 * WHAT WAITS FOR A PERSON (`readHolds`): the open questions, To dos and approvals, without what a project's council has now and without a To do somebody holds until a day;
 * and a task whose pull request or last run only a person can move on, by the board's own rule (`laneOf`).
 *
 * WHOLE OR NOT AT ALL for what waits: a list that did not answer throws, or a goal would stop waiting for a moment and its story would say so twice. A
 * roadmap that does not read is left out, and the goals that need it say that their slack is not known.
 */
import { councilHas } from "./council-stands.mjs";
import { councilId } from "./council-record.mjs";
import { goalOrder, goalsNow, partKey } from "./goal-state.mjs";
import { goalOfProject, goalsOf, helpedBy, isEnded, makeTaskGoals } from "./goals.mjs";
import { planOf, plansKey } from "./goal-plan.mjs";
import { pathIndex } from "./goal-path.mjs";
import { partAt, partHolds } from "./part-state.mjs";
import { FOLDER_TASKS_KEY, folderTaskOf } from "./folder-tasks.mjs";
import { LOCAL_ITEM_RE } from "./local-item.mjs";
import { factsHere } from "./progress-record.mjs";
import { partStateOf, progressKeys } from "./progress-store.mjs";
import { partsOf } from "./project-parts.mjs";
import { todoRecordHeld } from "./question-todo.mjs";
import { jobItemRefOf } from "./roadmap-drive.mjs";
import { roadmapKeys, storedRoadmapOf } from "./roadmap-store.mjs";
import { WORK_ITEM_RE, workFactsKey } from "./work-record.mjs";
import { laneOf } from "./work-lanes.mjs";

export const DAY_MS = 86_400_000;
export const dayOf = (at) => Math.floor(at / DAY_MS);
const HOLDS_MAX = 1000;
const LINE_MAX = 200;
/** The most goals a roadmap flow is told of, the ones that come first. */
export const FLOW_GOALS_MAX = 40;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const parsed = (raw) => { try { return typeof raw === "string" ? JSON.parse(raw) : null; } catch { return null; } };
const lower = (v) => String(v).toLowerCase();
const isItem = (v) => typeof v === "string" && WORK_ITEM_RE.test(v);
/** The first line of a request's words, as much as a line of a story holds. */
const lineOf = (words) => {
	const line = typeof words === "string" ? words.split("\n").map((s) => s.replace(/\p{Cc}/gu, " ").trim()).find((s) => s !== "") : undefined;
	return line === undefined ? null : line.length <= LINE_MAX ? line : `${line.slice(0, LINE_MAX - 1).trimEnd()}…`;
};
const answered = (got, what) => {
	if (got?.ok !== true) throw Object.assign(new Error(`${what} could not be read`), { code: got?.error ?? got?.refused ?? "unread" });
	return got;
};

/**
 * What waits for a person now, `[{ id, kind, item, at, line? }]`: `kind` `question`, `todo` or `approval`, `item` its task or pull request, `at` since when, `line` what it asks, for an
 * operator alone. `questions`, `approvals` and `councils` the stores.
 */
export async function readHolds({ questions, approvals, councils = null, now }) {
	const [open, asked] = await Promise.all([questions.openIds(HOLDS_MAX), approvals.open(HOLDS_MAX)]);
	answered(open, "the open questions");
	answered(asked, "the open approvals");
	const [records, requests] = await Promise.all([open.ids.length === 0 ? { ok: true, records: new Map() } : questions.readMany(open.ids), Promise.all(asked.requestIds.map(async (id) => { const got = await approvals.read(id); if (got?.error) throw Object.assign(new Error("an open approval could not be read"), { code: got.error }); return got; }))]);
	const rows = [
		...[...answered(records, "the open questions").records.values()].filter((r) => r !== null && r?.newer !== true && r.state === "open" && !todoRecordHeld(r, now)).map((r) => ({
			id: r.id, kind: r.options === "todo" ? "todo" : "question", item: jobItemRefOf(r), at: r.openedAt ?? r.firstAskedAt ?? r.askedAt, line: lineOf(r.request?.summary ?? r.question), council: councilId({ kind: "question", id: r.id, generation: r.generation }),
		})),
		...requests.map((got) => got?.request).filter((r) => plain(r) && r.state === "pending").map((r) => ({
			id: r.requestId, kind: "approval", item: jobItemRefOf(r), at: r.createdAt, line: lineOf(r.request?.summary ?? r.summary), council: councilId({ kind: "approval", id: r.requestId }),
		})),
	].filter((h) => isItem(h.item) && Number.isSafeInteger(h.at));
	const has = councils === null || rows.length === 0 ? new Map() : await councils.readMany(rows.map((h) => h.council).filter((id) => id !== null));
	return rows.filter((h) => !councilHas(has.get(h.council) ?? null, now)).map(({ council, line, ...h }) => ({ ...h, ...(line !== null && { line }) }));
}

/**
 * `makeGoalReader({ redis, store, projects, holds, busy, now })` -> `read()`. `store` `makeGoalStore`'s, `projects()` the parsed projects.json, `holds()` `readHolds`' rows or a throw, `busy()` a
 * Set of the items with a job in line or at work, in small letters.
 */
export function makeGoalReader({ redis, store, projects, holds, busy = async () => new Set(), now = Date.now }) {
	async function mget(keys) { return keys.length === 0 ? [] : redis.mget(...keys); }
	/** Every project's plans in one round trip. */
	async function plansOf(list) {
		if (list.length === 0) return [];
		const all = redis.pipeline();
		for (const p of list) all.hgetall(plansKey(p.id));
		const got = await all.exec();
		return got.flatMap(([error, hash]) => { if (error) throw error; return Object.values(hash ?? {}).map(planOf).filter((p) => p !== null); });
	}
	return async function read() {
		const list = projects() ?? [];
		const parts = list.flatMap((project) => partsOf(project).map((part) => ({ project, part })));
		const [kept, roadmaps, facts, plans, states, waits, working] = await Promise.all([
			store.read(), mget(list.map((p) => roadmapKeys(p.id).roadmap)), mget(list.map((p) => roadmapKeys(p.id).items)), plansOf(list),
			mget(parts.map(({ project, part }) => progressKeys.part(project.id, part.id))), holds(), busy(),
		]);
		const at = now();
		const reads = list.map((p, i) => {
			if (!p.roadmap || p.roadmap.mode === "off") return { id: p.id, roadmap: null, facts: null };
			const [{ roadmap, unread }, held] = [storedRoadmapOf(roadmaps[i]), parsed(facts[i])];
			// Bytes that are no roadmap are one nobody read, never a project without one.
			if (unread) return { id: p.id, unread: true, roadmap: null, facts: null };
			return { id: p.id, roadmap, facts: plain(held) && Array.isArray(held.items) ? held : null };
		});
		const goals = goalsOf({ stored: kept.goals, projects: list, plans });
		// One a newer release wrote is that release's: it never comes back as the file or its plan had it, or the next change would write over it.
		for (const id of kept.unread) goals.delete(id);
		const partStates = new Map(parts.map(({ project, part }, i) => {
			const raw = partStateOf(states[i]);
			if (raw === null || raw.unread) return [partKey(project.id, part.id), null];
			const facts = factsHere(project, part, raw);
			const { state, since } = partAt(facts, at);
			return [partKey(project.id, part.id), { state, since, ...partHolds(facts, at), name: part.name }];
		}));
		// The tasks a goal can be about: what is open, what a look had, what is done, and what somebody or a plan named.
		const index = pathIndex(reads);
		const items = [...new Set([...index.open.keys(), ...kept.set.keys(), ...kept.done.keys(), ...plans.flatMap((p) => p.tasks.map((t) => t.ref)), ...[...kept.kept.values()].flatMap((k) => Object.keys(k.own))].filter(isItem).map(lower))];
		const about = [...goals.values()].some((g) => !isEnded(g) && g.parts.some((p) => partsOf(list.find((x) => x.id === p.project)).find((x) => x.id === p.part)?.files !== undefined));
		// A folder's task is on no forge and on no roadmap (issue #1707): whether it is open is its own record's to say, of which nothing else leaves here.
		const locals = items.filter((item) => LOCAL_ITEM_RE.test(item));
		const [works, changed, folderTasks] = await Promise.all([mget(items.map((item) => workFactsKey(item))), about ? mget(items.map((item) => progressKeys.paths(item))) : [], locals.length === 0 ? [] : redis.hmget(FOLDER_TASKS_KEY, ...locals)]);
		const work = new Map(items.map((item, i) => [item, parsed(works[i])]).filter(([, f]) => plain(f)));
		const folders = [];
		for (const [i, ref] of locals.entries()) {
			const task = folderTaskOf(folderTasks[i]);
			if (task === null) continue;
			if (!task.closed) folders.push({ ref, project: task.project });
			else work.set(ref, { ...work.get(ref), project: task.project, itemState: "closed", closedAt: Date.parse(task.closed.at), closedAs: task.closed.how === "dropped" ? "not-planned" : "completed" });
		}
		const paths = new Map(items.map((item, i) => [item, parsed(changed[i])]).filter(([, p]) => plain(p) && Array.isArray(p.paths)));
		const asks = new Set(waits.map((h) => lower(h.item)));
		const openNow = new Set([...index.open.keys()].map(lower));
		const raised = [...work].flatMap(([item, f]) => {
			const pull = pullOf(item, f);
			const [mine, theirs] = [(set) => set.has(item) || (pull !== null && set.has(lower(pull))), openNow.has(item)];
			if (!theirs || mine(asks) || mine(working)) return [];
			const lane = laneOf(f, {}, at);
			return lane?.lane === "you" ? [{ id: `task:${item}`, kind: "task", item, at: lane.since ?? at }] : [];
		});
		return {
			at, today: dayOf(at), rev: kept.rev, unread: kept.unread, stored: new Map(kept.goals.map((g) => [g.id, g])), goals, set: kept.set, kept: kept.kept, done: kept.done, sorted: kept.sorted,
			projects: list, reads, folders, plans, parts: partStates, work, paths, holds: [...waits, ...raised], ran: new Set([...work].filter(([, f]) => (f.runs ?? 0) > 0).map(([item]) => item)),
		};
	};
}

/** The goal project `id`'s roadmap flow is told, `{ name, day }` or null (`goalOfProject`), over the kept goals: one a newer release wrote is none, never what the file says of it. */
export async function goalForFlow(id, { store, projects }) {
	const { goals: stored, unread, kept } = await store.read();
	const goals = goalsOf({ stored, projects });
	for (const gone of unread) goals.delete(gone);
	return goalOfProject(goals, id, { kept, projects });
}

/**
 * The goals the flow of project `id` weighs its moves by, over what `makeGoalReader` read: `{ list, of }`. `list` `[{ id, name, day, slack, helps }]`, the ones that name the project, are
 * about a part of it or hold one of its tasks, without what is over, in the pages' own order: `day` null for one without a day, `slack` its days of slack, below zero for one that is late, null where
 * nobody can say, and `helps` how many goals it helps. `of` a Map of a task in small letters to its goal's id.
 */
export function goalsForFlow(id, read) {
	const now = standing(read);
	const of = new Map([...now.tasks].filter(([ref, at]) => at.goal !== null && now.index.projectOf(ref) === id).map(([ref, at]) => [lower(ref), at.goal]));
	const held = new Set(of.values());
	const over = (g) => isEnded(g) || now.goals.get(g.id).steps !== null;
	const about = (g) => held.has(g.id) || g.projects.includes(id) || g.parts.some((p) => p.project === id);
	const list = goalOrder(read.goals, now.goals).map((x) => read.goals.get(x)).filter((g) => !over(g) && about(g)).slice(0, FLOW_GOALS_MAX).map((g) => {
		const { day, slack } = now.goals.get(g.id);
		return { id: g.id, name: g.name, day, slack: slack.days, helps: helpedBy(read.goals, g).length };
	});
	return { list, of };
}

/** The pull request of a task by its facts, as a reference, or null. */
export function pullOf(item, facts) {
	if (!Number.isSafeInteger(facts?.pr?.number)) return null;
	const at = /^(github|gitlab|forgejo):([^#!]+)[#!]\d+$/.exec(item);
	return at === null ? null : `${at[1]}:${at[2]}${at[1] === "gitlab" ? "!" : "#"}${facts.pr.number}`;
}

/** The done tasks by goal, a Map of the goal's id to `[{ ref, project, at, pull?, micros }]`. */
export function doneByGoal(done) {
	const out = new Map();
	for (const [ref, d] of done) out.set(d.goal, [...(out.get(d.goal) ?? []), { ref, ...d }]);
	return out;
}

/** How every goal stands by `read`, with what is `changed` of it in place of what was read: `{ goals, set, done, kept }`. */
export function standing(read, changed = {}) {
	const { goals, set, done, kept, sorted } = { ...read, ...changed };
	const did = doneByGoal(done);
	// What somebody, a plan or an earlier look said is a goal's and nothing says is over: a read that left it out leaves the goal's slack unknown.
	const over = (item) => done.has(item) || read.work.get(item)?.itemState === "closed" || read.work.get(item)?.pr?.state === "merged";
	const said = new Map([...goals.keys()].map((id) => [id, []]));
	for (const [item, v] of set) if (v?.shut !== true && !over(item)) said.get(v?.goal)?.push(item);
	for (const [id, k] of kept) for (const ref of Object.keys(k.own ?? {})) if (!over(lower(ref)) && set.get(lower(ref)) === undefined) said.get(id)?.push(ref);
	return goalsNow({
		goals, projects: read.projects, reads: read.reads, folders: read.folders ?? [], goalOf: makeTaskGoals({ goals, set, plans: read.plans, projects: read.projects }), paths: read.paths, ran: read.ran, parts: read.parts, holds: read.holds,
		kept: new Map([...goals.keys()].map((id) => [id, { began: kept.get(id)?.began === true, done: did.get(id) ?? [], ...(kept.has(id) && { at: kept.get(id).at, parts: kept.get(id).parts, seen: kept.get(id).seen, steps: kept.get(id).steps, alone: kept.get(id).alone, reachedAt: kept.get(id).reachedAt }) }])), begun: sorted, said, today: read.today, at: read.at,
	});
}

/** What a goal cost, its subgoals' with it: every task once, however many of them it is under. `tasks` the open tasks' goals (`goalsNow`). */
export function costOf(ids, { read, tasks }) {
	const mine = new Set(ids);
	const items = new Map([...read.done].filter(([, d]) => mine.has(d.goal)).map(([ref, d]) => [ref, d.micros]));
	for (const [ref, at] of tasks) if (at.goal !== null && mine.has(at.goal)) items.set(lower(ref), read.work.get(lower(ref))?.spentMicros ?? 0);
	return [...items.values()].reduce((sum, n) => sum + n, 0);
}
