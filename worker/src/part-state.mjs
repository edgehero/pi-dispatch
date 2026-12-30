/**
 * The state of a project's part (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-PROJECT-PROGRESS`): one fold over the facts the worker and a
 * person wrote down of it. Every page and the week's record read a state from here, so two of them can not disagree. Pure: no clock, no store.
 *
 * SIX STATES. `none` (Not started), `planned`, `building`, `works`, `proven` and `broke`.
 *
 * WHO MAY SAY WHAT. A fact is one of these, and nothing else moves a part:
 *   work       what the roadmap, the board, the runs and the open pull requests say of its tasks: `planned`, `building` or `none`;
 *   passed     a test of main said that it works; failed, that it does not; silent, that a test of main said nothing of it;
 *   taken      a merge of it was taken back;
 *   marked     a person said that it works; unmarked, that they no longer do.
 * NO FACT SAYS THAT SOMETHING WAS MERGED, and none holds an agent's own word of its work, so neither can make a part work.
 *
 * WHAT WINS. A test's answer and a merge taken back stand over what is planned or built. Each repository answers for itself: what broke in one is
 * put right by a passed test of that one, of a commit seen after the merge was taken back, and never by another repository's. A person's mark
 * stands from when it was made until a test fails or a merge is taken back, and goes no further than Works. Taken back, it was never there: a
 * part that was broken is broken since then. Being built stays once it was so: that its pull request merged
 * says nothing of whether it works. A part that works while more is built for it keeps its state, and `goesOn` says so.
 *
 * PROVEN is `PROVEN_AFTER_MS` after the first passed test, and a passed test after that one: a part that was tested once and never again
 * has not shown that it lasts. A break starts it over.
 */

export const PART_STATES = Object.freeze(["none", "planned", "building", "works", "proven", "broke"]);
/** The states in which a part works. */
export const PART_WORKS = Object.freeze(["works", "proven"]);
export const PROVEN_AFTER_MS = 7 * 86_400_000;
/** The most facts kept of one part; past it what its tasks did in between goes first, then the oldest. */
export const PART_FACTS_MAX = 400;
export const PART_LINE_MAX = 200;
export const PART_MERGES_MAX = 5;
const WORK = Object.freeze(["planned", "building", "none"]);

const time = (v) => Number.isSafeInteger(v) && v >= 0;
const number = (v) => Number.isSafeInteger(v) && v > 0;
const text = (v, max) => typeof v === "string" && v !== "" && v.length <= max;
const SHA = /^[0-9a-f]{40}$/;
const RUN = /^[A-Za-z0-9._:-]{1,200}$/;
/** The automation whose test it was, by its id. */
const on = (v) => typeof v === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(v);

/** What each fact may hold beside its time, and how each is told from what it is not. */
const FIELDS = Object.freeze({
	work: { word: (v) => WORK.includes(v) },
	passed: { sha: (v) => SHA.test(v), run: (v) => RUN.test(v), member: (v) => text(v, 300), on, seen: time, fix: number, round: number },
	failed: { sha: (v) => SHA.test(v), run: (v) => RUN.test(v), member: (v) => text(v, 300), on, line: (v) => text(v, PART_LINE_MAX), merges: (v) => Array.isArray(v) && v.length > 0 && v.length <= PART_MERGES_MAX && v.every(number) },
	silent: { sha: (v) => SHA.test(v), run: (v) => RUN.test(v), on },
	taken: { member: (v) => text(v, 300), pull: number },
	marked: { by: (v) => text(v, 64) },
	unmarked: { by: (v) => text(v, 64) },
});
export const PART_FACTS = Object.freeze(Object.keys(FIELDS));

/** One fact rebuilt from its known fields, or null for one that is none. A field that does not read is left out, never the fact with it. */
export function partFactOf(raw) {
	if (raw === null || typeof raw !== "object" || !Object.hasOwn(FIELDS, raw.k ?? "") || !time(raw.at)) return null;
	const fields = FIELDS[raw.k];
	const kept = Object.entries(fields).filter(([key, fits]) => raw[key] !== undefined && raw[key] !== null && fits(raw[key])).map(([key]) => [key, raw[key]]);
	if (raw.k === "work" && kept.length === 0) return null;
	return { k: raw.k, at: raw.at, ...Object.fromEntries(kept) };
}

const ANSWERS = Object.freeze(["passed", "failed", "silent"]);
/**
 * Whether `facts` hold this answer already, which a second look or a retried write says again: a run's by its run, a repository's checks', which
 * can turn on one commit, by the last answer of the same automation.
 */
function isSaid(facts, fact) {
	if (fact.run !== undefined) return facts.some((f) => f.k === fact.k && f.run === fact.run);
	const last = facts.findLast((f) => ANSWERS.includes(f.k) && f.on === fact.on);
	return fact.sha !== undefined && last?.k === fact.k && last.run === undefined && last.sha === fact.sha;
}
const sameTaken = (a, b) => a.k === "taken" && b.k === "taken" && a.member === b.member && (a.pull !== undefined && b.pull !== undefined ? a.pull === b.pull : a.at === b.at);

/**
 * What `fact` does to `broken`, the facts by which a part is broken, one for each repository: `broke`, `passed` where its word counts, or null. A
 * test of a commit from before a merge was taken back says nothing of what is there now, and a pass of one repository mends no other's break.
 */
function judge(broken, fact) {
	if (fact.k === "failed" || fact.k === "taken") {
		broken.set(fact.member, fact);
		return "broke";
	}
	const was = broken.get(fact.member);
	if (fact.k !== "passed" || (was?.k === "taken" && fact.seen < was.at)) return null;
	broken.delete(fact.member);
	return broken.size === 0 ? "passed" : null;
}
/** For each fact, how many passes that count stand before it since the part last broke. */
function passesBefore(facts) {
	const broken = new Map();
	let n = 0;
	return facts.map((fact) => {
		const before = n;
		const did = judge(broken, fact);
		n = did === "broke" ? 0 : did === "passed" ? n + 1 : n;
		return before;
	});
}

/**
 * `facts` (oldest first) with `fact` in its place by time, or `facts` itself where it says nothing new: a test's answer that is there, the
 * same work seen again. What nobody would miss goes: of one repository's passed tests in a row the last, and the first two that count, say all there
 * is, of its failed ones and of one automation's silent ones the first and the last. Past `PART_FACTS_MAX` the oldest of what its tasks did goes, but for the first time it
 * was built, which stays said, and the last; so no amount of work takes away what a test or a person said.
 */
export function withPartFact(facts, fact) {
	if (ANSWERS.includes(fact.k) && isSaid(facts, fact)) return facts;
	if (facts.some((f) => sameTaken(f, fact))) return facts;
	if (fact.k === "work" && (facts.findLast((f) => f.k === "work")?.word ?? "none") === fact.word) return facts;
	const place = facts.findLastIndex((f) => f.at <= fact.at) + 1;
	const next = [...facts.slice(0, place), fact, ...facts.slice(place)];
	const passes = passesBefore(next);
	const thin = next.filter((f, i) => {
		if (!ANSWERS.includes(f.k)) return true;
		// What stands between two answers and says nothing against them does not part them: work, silence, and for a pass another repository's pass,
		// for a failure what another repository's test said, for a silence another automation's.
		const apart = f.k === "failed" ? ["passed", "failed"] : [f.k];
		const whose = f.k === "silent" ? "on" : "member";
		const answers = (list) => list.filter((g) => g.k !== "work" && (g.k !== "silent" || f.k === "silent") && !(apart.includes(g.k) && g[whose] !== f[whose]));
		const before = answers(next.slice(0, i));
		const run = before.length - 1 - before.findLastIndex((g) => g.k !== f.k);
		if (answers(next.slice(i + 1))[0]?.k !== f.k) return true;
		return f.k === "passed" ? run < 2 || passes[i] < 2 : run < 1;
	});
	const over = thin.length - PART_FACTS_MAX;
	if (over <= 0) return thin;
	const [built, last] = [thin.findIndex((f) => f.k === "work" && f.word === "building"), thin.findLastIndex((f) => f.k === "work")];
	const gone = new Set(thin.flatMap((f, i) => (f.k === "work" && i !== built && i !== last ? [i] : [])).slice(0, over));
	return thin.filter((_, i) => !gone.has(i)).slice(-PART_FACTS_MAX);
}

/** Every step of a part up to `until`, oldest first: `[{ state, at, by?, fact? }]`, one where its state changed. The first is `none`, at `named`. */
function stepsOf({ named, facts }, until) {
	const known = facts.filter((f) => f.at <= until);
	const steps = [{ state: "none", at: named }];
	let [work, tested, mark] = ["none", null, null];
	// What is broken, by the repository that said so.
	const broken = new Map();
	const say = (at, fact) => {
		const now = tested?.state === "broke" && mark === null ? { state: "broke" } : tested !== null && tested.state !== "broke" ? { state: tested.state } : mark !== null ? { state: "works", by: mark.by } : { state: work };
		const last = steps.at(-1);
		if (last.state === now.state && last.by === now.by) return;
		// Two in one moment are one step: the later fact's.
		if (last.at === at && steps.length > 1) steps.pop();
		if (steps.at(-1).state === now.state && steps.at(-1).by === now.by) return;
		steps.push({ ...now, at: Math.max(at, named), ...(fact && { fact }) });
	};
	/** Whether a part turned Proven by `at`: said before what happened at that moment. */
	const prove = (at) => {
		if (tested?.state !== "works" || tested.second === undefined) return;
		const when = Math.max(tested.first + PROVEN_AFTER_MS, tested.second);
		if (when > at) return;
		tested = { ...tested, state: "proven" };
		say(when, null);
	};
	for (const fact of known) {
		prove(fact.at);
		if (fact.k === "work") work = work === "building" ? work : fact.word;
		else if (["passed", "failed", "taken"].includes(fact.k)) {
			const did = judge(broken, fact);
			if (did === "broke") [tested, mark] = [{ state: "broke" }, null];
			else if (did === "passed") tested = tested === null || tested.state === "broke" ? { state: "works", first: fact.at } : { ...tested, second: tested.second ?? fact.at };
			// It is broken since the first of them, and why is what still is.
			const last = steps.at(-1);
			if (last.state === "broke" && broken.size > 0 && ![...broken.values()].includes(last.fact)) steps[steps.length - 1] = { ...last, fact: [...broken.values()].sort((a, b) => a.at - b.at).at(-1) };
		} else if (fact.k === "marked") mark = { by: fact.by };
		else if (fact.k === "unmarked") {
			if (mark !== null && tested?.state === "broke") while (steps.at(-1).by !== undefined) steps.pop();
			mark = null;
		}
		if (fact.k !== "silent") say(fact.at, fact);
		prove(fact.at);
	}
	prove(until);
	return steps;
}

/**
 * A part as it stands at `at`: `{ state, since, by?, goesOn?, untested?, steps }`. `since` when it came into its state; `by` who marked it,
 * where its state is a person's word; `goesOn` that it works, or broke, while a task of it is planned or built; `untested` that a test of main has said nothing of it
 * since: `{ since }`, the time of the last answer it had, or null where it never had one. `facts` oldest first, `named` when a person named the part.
 */
export function partAt(part, at) {
	const steps = stepsOf(part, at);
	const now = steps.at(-1);
	const known = part.facts.filter((f) => f.at <= at);
	const answer = known.findLast((f) => f.k === "passed" || f.k === "failed");
	// Of two automations that test one repository, each for its own files, only the one that spoke of this part leaves it out.
	const silent = known.findLast((f) => f.k === "silent" && (answer?.on === undefined || f.on === undefined || f.on === answer.on));
	const work = known.findLast((f) => f.k === "work")?.word ?? "none";
	return {
		state: now.state, since: now.at,
		...(now.by !== undefined && { by: now.by }),
		...(["works", "proven", "broke"].includes(now.state) && work !== "none" && { goesOn: true }),
		...(silent !== undefined && (answer === undefined || answer.at < silent.at) && { untested: { since: answer?.at ?? null } }),
		steps,
	};
}

/**
 * What a goal is held to of its part at `at` (goal-steps.mjs): `{ works, passed }`, `works` since when it works without a break, null where it does not, and `passed` the last test of
 * main that counted for it since it last broke, null for none.
 */
export function partHolds(part, at) {
	const steps = stepsOf(part, at);
	const run = steps.slice(steps.findLastIndex((s) => !PART_WORKS.includes(s.state)) + 1);
	const broken = new Map();
	let passed = null;
	for (const fact of part.facts) {
		if (fact.at > at) break;
		const did = judge(broken, fact);
		if (did !== null) passed = did === "passed" ? fact.at : null;
	}
	return { works: run[0]?.at ?? null, passed };
}

/**
 * What one week was for a part, `[fromMs, toMs)` with `nowMs` where it is not over: `{ state, since, broke?, fixed?, moved }`, or null for a week
 * before its part was named. A week in which it broke is `broke`, also where it was put right in that week; any other is what it was as
 * the week ended. `broke` and `fixed` are those steps with their facts, `moved` whether its state is another than the week began with.
 */
export function partInWeek(part, { fromMs, toMs }, nowMs) {
	if (part.named >= toMs || part.named > nowMs) return null;
	const end = Math.min(toMs - 1, nowMs);
	const { steps, ...stands } = partAt(part, end);
	const within = steps.filter((s, i) => i > 0 && s.at >= fromMs);
	const at = within.findLastIndex((s) => s.state === "broke");
	// As that week stood while it ran: a mark that was taken back since stood then.
	const began = partAt(part, fromMs - 1).state;
	const broke = at === -1 ? null : within[at];
	// Put right in this week, whichever week it broke in.
	const fixed = within.findLast((s, i) => PART_WORKS.includes(s.state) && (i === 0 ? began : within[i - 1].state) === "broke") ?? null;
	return { ...stands, ...(broke !== null && { state: "broke", since: broke.at }), moved: broke !== null || stands.state !== began, ...(broke !== null && { broke: factOf(broke) }), ...(fixed !== null && { fixed: factOf(fixed) }), ...(broke !== null && fixed !== null && fixed.at > broke.at && { ended: stands.state }) };
}
const factOf = (step) => ({ at: step.at, ...(step.by !== undefined && { by: step.by }), ...(step.fact && Object.fromEntries(Object.entries(step.fact).filter(([key]) => ["k", "line", "merges", "member", "pull", "fix", "round", "run"].includes(key)))) });
