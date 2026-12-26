/**
 * A change that spans repositories (issue #1319, `REQ-WORK-SETS`): which tasks belong together, in which order they merge, and how the
 * set stands. A leaf the console bundles too: no forge client and no Valkey here (work-set-store.mjs keeps a set, work-set-start.mjs
 * reads the links and answers the merge gate).
 *
 * WHERE A SET COMES FROM: a goal's plan a person confirmed (goal-plan.mjs), or an issue's children as the forge links them. Never from an
 * issue's text (`CONST-ISSUE-TEXT-IS-DATA`). A task belongs to one set: the plan's where it is in both.
 *
 * WHAT IS NO SET: tasks that are all in one repository. Each of those merges as its own grant says, as it did before there were sets.
 */
import { refParts } from "./roadmap-items.mjs";

export const SET_V = 1;
/** The bounds of a set (the owner's decision of 9 Dec): its parts, its repositories, and how long a part stays ready without a new look. */
export const SET_PARTS_MIN = 2;
export const SET_PARTS_MAX = 8;
export const SET_REPOS_MAX = 5;
export const SET_READY_MS = 30 * 60_000;
/** How a set stands: parts still to come, all ready for a person, merging, stopped half way, or merged. */
export const SET_STATES = Object.freeze(["open", "ready", "merging", "partly", "merged"]);
/** Why a set can never merge as it is, whatever its parts do: a person merges them, or changes the links. */
export const SET_WHY = Object.freeze(["too-many", "too-many-repositories", "outside", "cycle", "parent-closed", "part-closed"]);
/** How one part stands: merged, ready (`person`: only a person can merge it), or why it is not. */
export const PART_WORDS = Object.freeze(["merged", "ready", "person", "unknown", "not-made", "no-pull-request", "draft", "conflict", "checks", "not-approved", "gate-waits", "closed"]);

const SET_ID_RE = /^(?:plan:[a-f0-9]{16}|(?:github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}#[1-9][0-9]{0,9})$/u;
export const isSetId = (v) => typeof v === "string" && SET_ID_RE.test(v);
export const planSetId = (id) => `plan:${id}`;
/** Every forge here reads a repository's path without case, so two spellings of one item are one part. */
export const sameRef = (a, b) => typeof a === "string" && typeof b === "string" && a.toLowerCase() === b.toLowerCase();
const has = (list, ref) => list.some((other) => sameRef(other, ref));

/** An item's repository as the members spell it, `github:acme/api`; an Azure DevOps work item's is its project, `azure:shop`. */
export function repositoryOf(ref) {
	const parts = refParts(ref);
	return parts === null ? null : `${parts.kind}:${parts.path}`;
}

/** Whether an item is one of the project's: its repository is a member, or for Azure DevOps a member of its project. */
export function isMemberItem(ref, members) {
	const at = repositoryOf(ref)?.toLowerCase();
	return at !== undefined && (Array.isArray(members) ? members : []).some((m) => {
		const member = String(m).toLowerCase();
		return member === at || (at.startsWith("azure:") && member.startsWith(`${at}/`));
	});
}

/**
 * The parts in the order they merge: one that another is blocked by goes first, and otherwise they keep the order they are listed in.
 * `null` where they wait for each other, which has no order. A need outside the set orders nothing here: the forge holds that one.
 */
export function mergeOrder(parts) {
	const left = [...parts];
	const out = [];
	while (left.length > 0) {
		const i = left.findIndex((p) => !p.needs.some((need) => left.some((other) => other !== p && sameRef(other.ref, need))));
		if (i === -1) return null;
		out.push(...left.splice(i, 1));
	}
	return out;
}

/**
 * The set `parts` make in a project with `members`: `null` for none, `{ id, parent, plan, parts, why }`, `parts` in merge order. A part is
 * `{ ref, needs }`; `ref` is null for a task of a plan whose issue is not known yet, with its number `n`. `why` is a word of `SET_WHY` where they
 * cannot merge as one.
 */
export function setOf({ id, parent = null, plan = null, parts, members, more = false }) {
	const own = parts.map((p) => ({ ref: p.ref, ...(p.ref === null && { n: p.n }), needs: p.needs.filter((need) => !sameRef(need, p.ref)) }));
	const made = (why, list = own) => ({ id, parent, plan, parts: list, why });
	// More than the forge named: whether they are all in one repository is not known either.
	if (more) return made("too-many", own.slice(0, SET_PARTS_MAX));
	if (own.length < SET_PARTS_MIN) return null;
	const at = new Set(parts.map((p) => (p.repository ?? repositoryOf(p.ref))?.toLowerCase()));
	if (at.size < 2) return null;
	if (own.length > SET_PARTS_MAX) return made("too-many", own.slice(0, SET_PARTS_MAX));
	if (at.size > SET_REPOS_MAX) return made("too-many-repositories");
	if (own.some((p) => p.ref !== null && !isMemberItem(p.ref, members))) return made("outside");
	const order = mergeOrder(own);
	return order === null ? made("cycle") : made(null, order);
}

/** The states of a plan that says what belongs together: a person confirmed it, and it did not run out before a host took it. */
const PLAN_COUNTS = Object.freeze(["making", "open", "done", "closed"]);

/** The set a goal's plan makes, or null. A task that was refused, or never made before the plan ended, is no part of it any more. */
export function setOfPlan(plan, members) {
	if (plan === null || !PLAN_COUNTS.includes(plan.state)) return null;
	const ended = plan.state === "done" || plan.state === "closed";
	const tasks = plan.tasks.filter((t) => t.state === "made" || (!ended && t.state !== "refused"));
	const refOf = (n) => tasks.find((t) => t.n === n)?.ref ?? null;
	return setOf({
		id: planSetId(plan.id), plan: plan.id, members,
		parts: tasks.map((t) => ({ ref: t.state === "made" ? t.ref ?? null : null, n: t.n, repository: t.member, needs: t.needs.map(refOf).filter((ref) => ref !== null) })),
	});
}

/** The set a parent's children make, or null: `children` their references, `needsOf(ref)` what blocks one. `more`: the forge has more than it listed. */
export function setOfParent({ parent, children, needsOf, members, more = false }) {
	const refs = [];
	for (const ref of children) if (!has(refs, ref) && !sameRef(ref, parent)) refs.push(ref);
	return setOf({ id: parent, parent, members, more, parts: refs.map((ref) => ({ ref, needs: needsOf(ref) })) });
}

export const partOf = (set, ref) => set?.parts.find((p) => sameRef(p.ref, ref)) ?? null;

/** What the project's stored reads know of its sets: its plans, and the last read of its open items. A task is in one set, a plan's first. */
export function knownSets({ members, plans = [], items = [], linksMax = 20 }) {
	const sets = [];
	const take = (set) => {
		if (set !== null && !set.parts.some((p) => p.ref !== null && sets.some((other) => partOf(other, p.ref) !== null))) sets.push(set);
	};
	for (const plan of plans) take(setOfPlan(plan, members));
	const at = new Map(items.map((i) => [i.ref.toLowerCase(), i]));
	const needsOf = (ref) => at.get(ref.toLowerCase())?.blockedBy ?? [];
	const parents = new Map();
	// A parent's own list names its closed children too; a child that names its parent is one whether or not that list was read.
	for (const i of items) {
		if (i.children.length > 0) parents.set(i.ref.toLowerCase(), { ref: i.ref, children: [...i.children], more: i.children.length >= linksMax });
	}
	for (const i of items) {
		if (i.parent === null) continue;
		const p = parents.get(i.parent.toLowerCase()) ?? { ref: i.parent, children: [], more: false };
		p.children.push(i.ref);
		parents.set(i.parent.toLowerCase(), p);
	}
	for (const p of parents.values()) take(setOfParent({ parent: p.ref, children: p.children, needsOf, members, more: p.more }));
	return sets;
}

/** The merge gate's reasons that are about a part's set: its own grant would have merged it (merge-gate.mjs). */
export const SET_GATE_REASONS = Object.freeze(["parts-not-ready", "set-partly-merged"]);
/**
 * How one part stands by its work record's facts, for a part no gate look of its own keeps ready: merged, or ready for a person to merge
 * (`person`), or the word for why not. Its pull request has to be open and no draft, its checks passed, and its grant's gate would merge
 * it, or without a grant somebody approved it. `page`: as a person reads it, who may merge what its gate left once somebody approved it, or
 * left for its set alone, and who is told that a gate still waits. The gate itself waits for such a part until it merged.
 */
export function partWordOf(facts, { page = false } = {}) {
	const pr = facts?.pr ?? null;
	if (pr?.state === "merged") return "merged";
	if (facts?.itemState === "closed" && pr?.state !== "open") return "closed";
	if (pr === null) return "no-pull-request";
	if (pr.state !== "open") return "closed";
	if (pr.draft === true) return "draft";
	if (facts.mergeable === "conflict") return "conflict";
	if (facts.checks?.state !== "passed") return "checks";
	const gate = facts.gate ?? null;
	if (page && gate?.outcome === "waiting") return "gate-waits";
	if (page && gate?.outcome === "left" && (facts.review === "approved" || SET_GATE_REASONS.includes(gate.reason))) return "person";
	return (gate === null ? facts.review === "approved" : gate.outcome === "would-merge") ? "person" : "not-approved";
}

/**
 * What a part's work record says against the gate's word that it is ready, or null: a look at the forge after the gate's own found it merged,
 * closed, a draft or in conflict. A `page` takes what its checks say too: they may be ones the gate does not ask for.
 */
export function laterWordOf(facts, mark, { page = false } = {}) {
	if (!(facts?.lookedAt > mark.at)) return null;
	const word = partWordOf(facts);
	return ["merged", "closed", "draft", "conflict", ...(page ? ["checks"] : [])].includes(word) ? word : null;
}

/**
 * How a set stands now. `record` its stored state (`setRecordOf`, or null), `factsOf(ref)` a part's work facts or null. Answers `{ parts: [{ ref, word, waits }],
 * ready, byGate, next }` in merge order: `ready` when every part is merged or ready, `byGate` when the merge gate may merge every one that is
 * left, `next` the first part that is not merged. `page` as `partWordOf` and `laterWordOf` have it.
 */
export function setStands(set, { record = null, factsOf = () => null, now = Date.now(), page = false } = {}) {
	let byGate = true;
	const parts = set.parts.map((p) => {
		if (p.ref === null) return { ref: null, n: p.n ?? null, word: "not-made" };
		const done = keyOf(record?.merged, p.ref);
		if (done !== null) return { ref: p.ref, word: "merged" };
		const mark = keyOf(record?.marks, p.ref);
		if (mark !== null && now - mark.at <= SET_READY_MS && laterWordOf(factsOf(p.ref), mark, { page }) === null) {
			if (!mark.merges) byGate = false;
			return { ref: p.ref, word: "ready" };
		}
		const word = partWordOf(factsOf(p.ref), { page });
		if (word !== "merged") byGate = false;
		return { ref: p.ref, word };
	});
	return { parts, ready: set.why === null && parts.every((p) => ["merged", "ready", "person"].includes(p.word)), byGate, next: parts.find((p) => p.word !== "merged")?.ref ?? null };
}

/** Whether a stored value nobody can read holds `ref`, a whole JSON string of it, in any case. */
export const namesRef = (raw, ref) => typeof raw === "string" && raw.toLowerCase().includes(JSON.stringify(ref).toLowerCase());

/** The value kept for `ref` in a map by reference, whatever case either is spelled in, or null. */
export function keyOf(map, ref) {
	for (const [key, value] of Object.entries(map ?? {})) if (sameRef(key, ref)) return value;
	return null;
}

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** A stored set, or null for none and for one this release does not read (work-set-store.mjs tells the two apart: the second holds its parts). */
export function setRecordOf(raw) {
	let r;
	try { r = JSON.parse(raw); } catch { return null; }
	const ok = plain(r) && r.v === SET_V && isSetId(r.id) && SET_STATES.includes(r.state) && Number.isSafeInteger(r.at) && Array.isArray(r.parts) && r.parts.length <= SET_PARTS_MAX
		&& r.parts.every((p) => plain(p) && (p.ref === null || typeof p.ref === "string") && Array.isArray(p.needs)) && plain(r.marks) && plain(r.merged)
		&& (r.why === null || SET_WHY.includes(r.why));
	return ok ? r : null;
}

/** The parts the merge gate itself merged, in merge order: what makes a later refusal a set merged half way. */
export const gateMerged = (record) => (record?.parts ?? []).filter((p) => p.ref !== null && keyOf(record.merged, p.ref)?.by === "gate").map((p) => p.ref);
