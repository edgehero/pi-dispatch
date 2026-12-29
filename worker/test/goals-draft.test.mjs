import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { GOAL_CHANGES_MAX, GOAL_MADE_MAX, GOAL_REASON_MAX, backOf, goalChangeKey } from "../src/goal-changes.mjs";
import { goalKeyOf } from "../src/project-goal.mjs";
import { heldChange } from "../src/goal-turn.mjs";
import {
	GOALS_DRAFT_KEEP_MS, GOALS_DRAFT_RUN_MS, GOALS_DRAFT_WAIT_MS, GOALS_LIMITS, aboutNow, askOn, changesFrom, goalsAsk, goalsDraftDigest, goalsDraftStands, goalsInput, goalsWordsProblem, openProposal, standingChanges, stillAbout, storedGoalsDraft,
} from "../src/goals-draft.mjs";
import { GOALS_LOOK_GAP_MS, goalsLookDue } from "../src/goals-draft-clock.mjs";
import { goalsRefs } from "../src/goals-draft-runtime.mjs";
import { jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { GOALS_DRAFT_FIXED_BYTES, GOALS_DRAFT_MAX_TOKENS, TASK_DRAFT_MAX_TOKENS, draftNeedsMicros, goalsDraftRequestBytes } from "../src/task-draft-cost.mjs";
import { GOALS_LOOK_CAP_MICROS, goalsLookCap } from "../src/task-draft-cap.mjs";
import { goalsDraftJobId, isGoalsDraft, isPartsDraft, isTaskDraft } from "../src/task-draft-ref.mjs";
import * as runner from "../../image/runner/src/goals-draft.mjs";
import { NOW, OPS, day, goal, id, readOf, ref } from "./helpers/goal-read-fixture.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1674 (INT-GOALS-DRAFTS): what a look at the goals reads, what of its answer stands, and how one is kept.
const redact = (text) => text.replaceAll("s3cret", "[secret]");
const PI = { at: NOW, by: "pi", role: "pi" };
const titlesOf = (names) => new Map(Object.entries(names).map(([n, t]) => [ref(n), t]));
const said = (changes, over = {}) => ({ version: 1, shown: 9, changes: changes.map(([k, of, to, why = null]) => ({ k, of, to, why })), ...over });
const READ = readOf({ goals: [goal(1, { name: "Customers can pay", why: "They ask s3cret\nfor it", day: day(9) }), goal(2, { name: "Exports", helps: [id(1), id(3)] }), goal(3, { ended: { at: 5, by: "ops", role: "person" } }), goal(4, { reached: { at: 5, by: "ops", role: "person" } })], tasks: { 1: {}, 2: { goal: 1 }, 3: {}, 4: {}, 5: { goal: 2 }, 6: { goal: null } } });
const TITLES = titlesOf({ 1: "Pay with\u200B a s3cret\ncard", 2: "Refund a charge", 3: "Cursor pages", 6: "Tidy" });

test("a look reads the goals that go on and the open tasks that have a title, the ones it did not see before first, with no secret, nothing hidden and no line of theirs", () => {
	const { input, keys, free } = goalsInput(READ, { titles: TITLES, seen: [ref(1)], redact });
	assert.deepEqual(input.goals.map((g) => [g.key, g.name, g.why, g.day, g.helps, g.open]), [["g1", "Customers can pay", "They ask [secret] for it", day(9), [], 1], ["g2", "Exports", null, null, ["g1"], 1]]);
	assert.deepEqual(input.tasks, [{ key: "t1", project: "api", goal: null, title: "Cursor pages" }, { key: "t2", project: "api", goal: null, title: "Pay with a [secret] card" }, { key: "t3", project: "api", goal: "g1", title: "Refund a charge" }], "one a person said is for none is not asked about, nor one whose title nobody has");
	assert.deepEqual([keys.goals.get("g2"), keys.tasks.get("t1"), free], [id(2), ref(3), [ref(3), ref(1)]]);
	assert.deepEqual([input.version, input.today, input.words, input.before], [1, day(0), null, []]);
	assert.equal(goalsInput(READ, { titles: TITLES, words: "For s3cret", redact }).input.words, "For [secret]");
	assert.equal(goalsInput(readOf(), { titles: new Map(), redact }).input, null);
	assert.deepEqual(goalsRefs(READ).sort(), [1, 2, 3, 4, 5, 6].map(ref));
});

test("the runner reads what the worker writes, at its most as well, and their limits are the same", async () => {
	const { readGoalsDraft, GOALS_LIMITS: L, GOALS_DRAFT_MAX_TOKENS: most, executeGoalsDraft } = runner;
	assert.deepEqual({ ...L }, { ...GOALS_LIMITS });
	assert.equal(most, GOALS_DRAFT_MAX_TOKENS);
	const reads = (input) => { const path = join(tempDir("goals-in-"), "goals-draft.json"); writeFileSync(path, JSON.stringify(input)); return readGoalsDraft({ path }); };
	const goals = Array.from({ length: 70 }, (_, i) => goal(i + 1, { name: `Goal ${i} ${"\"é".repeat(40)}`, why: "why ".repeat(149), day: day(i), helps: i > 0 && i < 9 ? [id(1)] : [] }));
	const tasks = Object.fromEntries(Array.from({ length: 260 }, (_, i) => [i + 1, i % 2 ? { goal: 1 + (i % 70) } : {}]));
	const read = readOf({ goals, tasks });
	const before = [{ k: "new", goal: id(99), name: "Billing", why: "Because" }, { k: "task", ref: ref(1), goal: id(99), why: null }, { k: "help", goal: id(99), on: id(98), why: null }];
	const { input } = goalsInput(read, { titles: titlesOf(Object.fromEntries(Object.keys(tasks).map((n) => [n, `Task ${n} ${"\"é".repeat(200)}`]))), words: "Do ``` less\nplease", before, redact });
	assert.deepEqual([input.goals.length, input.tasks.length, input.before], [60, 200, ["NEW | n1 | Billing | Because", "TASK | t1 | n1 |"]], "a change of a goal that is not there is not repeated");
	assert.deepEqual(reads(input), input);
	assert.deepEqual(reads(goalsInput(READ, { titles: TITLES, redact }).input).tasks.length, 3);
	// What the console weighs a press by holds the least request the runner makes of the longest lists.
	const chat = { provider: "x", id: "m", api: "anthropic-messages", maxTokens: 9999, contextWindow: 1_000_000 };
	const short = { ...input, goals: input.goals.map((g) => ({ ...g, name: g.key, why: null })), tasks: input.tasks.map((t) => ({ ...t, title: t.key })), before: Array(100).fill("TASK | t1 | g1 | x") };
	for (const lists of [input, short]) for (const words of [null, input.words, "`".repeat(600)]) {
		let least = 0;
		const got = await executeGoalsDraft({ input: { ...lists, words }, provider: "x", model: "m", capMicros: 1, env: {}, runtime: { getModel: () => chat }, bound: (_call, _model, context) => { least = Buffer.byteLength(JSON.stringify({ ...context, shape: undefined })); return 2; } });
		assert.equal(got.refused, "cost-cap");
		const over = goalsDraftRequestBytes({ words }) - least;
		assert.ok(over >= 0 && over < 1300, `${over} over`);
	}
	assert.ok(goalsDraftRequestBytes() === GOALS_DRAFT_FIXED_BYTES);
	const rates = { input: 1, output: 10, cacheRead: 0, cacheWrite: 0 };
	const priced = { api: "openai-completions", baseUrl: "https://api.openai.com/v1", id: "m", provider: "openai", maxTokens: 9999, cost: rates };
	assert.equal(draftNeedsMicros(priced, 100, GOALS_DRAFT_MAX_TOKENS) - draftNeedsMicros(priced, 100), 10 * (GOALS_DRAFT_MAX_TOKENS - TASK_DRAFT_MAX_TOKENS));
});

test("what comes back names only what was sent, over the goals as they are by then", () => {
	const { keys } = goalsInput(READ, { titles: TITLES, redact });
	const from = (changes, more = {}, over = {}) => changesFrom(said(changes, over), { read: READ, keys, who: PI, redact, newId: () => id(50), ...more });
	const got = from([["task", "t1", "g2", "The s3cret\u200B endpoint"], ["task", "t9", "g1"], ["task", "t2", "g9"], ["new", "n1", "Refunds"], ["task", "t2", "n1"], ["new", "n2", "Nothing is for it"], ["help", "g1", "g2"], ["reached", "g1", null], ["constructor", "g1", null], ["day", "g2", "2026-02-31"], ["name", "g1", "\u200B"], ["join", "g2", "n1"]]);
	assert.deepEqual(got, { shown: 9, changes: [{ k: "task", ref: keys.tasks.get("t1"), goal: id(2), why: "The [secret] endpoint" }, { k: "new", goal: id(50), name: "Refunds", why: null }, { k: "task", ref: keys.tasks.get("t2"), goal: id(50), why: null }] });
	for (const bad of [null, [], said([], { version: 2 }), said([], { more: 1 }), said([], { shown: "9" }), said([], { shown: -1 }), said([["task", 1, "g1"]]), said([["task", "t1", 1]]), said([["task", "t1", "g1", 5]]), said(Array(GOAL_CHANGES_MAX + 1).fill(["task", "t1", "g1"])), { version: 1, shown: 1, changes: [{ k: "task", of: "t1", to: "g1" }] }]) assert.equal(changesFrom(bad, { read: READ, keys, who: PI, redact }), null, JSON.stringify(bad)?.slice(0, 80));
	// What a person left out is left out again, with what hangs on it, whatever the new goal's id is this time; what nobody answered comes along.
	const no = new Set([`new:${goalKeyOf("refunds")}`]);
	assert.deepEqual(from([["new", "n1", "Refunds"], ["task", "t2", "n1"], ["task", "t1", "g1"]], { no }).changes.map((c) => c.ref), [keys.tasks.get("t1")]);
	const more = [{ k: "day", goal: id(2), day: day(3), why: "Old" }, { k: "task", ref: keys.tasks.get("t1"), goal: id(2), why: "Old" }];
	assert.deepEqual(from([["task", "t1", "g1"]], { more }).changes, [{ k: "task", ref: keys.tasks.get("t1"), goal: id(1), why: null }, more[0]], "its newer word on one task counts");
	const now = readOf({ goals: [goal(1), goal(2)], tasks: { 1: { goal: 1 }, 3: {} } });
	assert.deepEqual(from([["task", "t2", "g1"], ["task", "t1", "g1"]], { read: now }).changes.length, 1, "and one that is so by now is none");
	assert.equal(standingChanges(more, { read: READ, who: PI, no: new Set([goalChangeKey(more[0])]) }).length, 1);
	// Eight goals are the most one look makes, and what is for a ninth goes with it.
	let made = 60;
	const many = from(Array.from({ length: 10 }, (_, i) => [["new", `n${i}`, `New ${i}`], ["help", `n${i}`, i % 2 ? "g1" : "g2"]]).flat(), { newId: () => id(made += 1), read: readOf({ goals: [goal(1), goal(2)] }), keys: { ...keys, goals: new Map([["g1", id(1)], ["g2", id(2)]]) } }).changes;
	assert.deepEqual([many.filter((c) => c.k === "new").length, many.filter((c) => c.k === "help").length], [GOAL_MADE_MAX, GOAL_MADE_MAX]);
});

test("a proposal is out of date once a goal or a task it names is another, and not for anything else", () => {
	const proposed = [{ k: "task", ref: ref(1), goal: id(2), why: null }, { k: "new", goal: id(9), name: "X", why: null }, { k: "help", goal: id(9), on: id(2), why: null }];
	const draft = { proposed, about: JSON.parse(JSON.stringify(aboutNow(proposed, READ))) };
	assert.deepEqual([draft.about.goals.map(([g]) => g), draft.about.tasks], [[id(2)], [[ref(1), "none"]]]);
	assert.ok(stillAbout(draft, READ));
	const other = (more) => { const goals = new Map(READ.goals); for (const [n, over] of Object.entries(more.goals ?? {})) goals.set(id(n), { ...goals.get(id(n)), ...over }); return { ...READ, goals, ...(more.set && { set: new Map([...READ.set, ...more.set]) }) }; };
	assert.ok(stillAbout(draft, other({ goals: { 1: { name: "Another" } }, set: [[ref(3), { goal: id(1), ...OPS }]] })));
	for (const change of [{ goals: { 2: { name: "Another" } } }, { goals: { 2: { day: day(2) } } }, { goals: { 2: { helps: [] } } }, { goals: { 2: { ended: OPS } } }, { set: [[ref(1), { goal: id(1), ...OPS }]] }]) assert.ok(!stillAbout(draft, other(change)), JSON.stringify(change));
	const without = readOf({ goals: [...READ.stored.values()], tasks: { 3: {} } });
	assert.ok(!stillAbout(draft, without), "nor for a task that is closed by now");
});

test("a look is due once a day where a goal is another, and an hour after the last for a new task; not without a goal, twice for the same, or after one that failed that day", () => {
	const at = Date.UTC(2026, 11, 28, 12), HOUR = 3_600_000;
	const ask = { count: 2, goals: "a", free: [ref(1), ref(2)] };
	const last = { at: at - 30 * HOUR, goals: "a", free: [ref(1), ref(2)] };
	const why = (over = {}) => { const got = goalsLookDue({ ask, last, drafts: [], titled: new Set(ask.free), at, ...over }); return got.due ? "due" : got.why; };
	assert.equal(why({ last: null }), "due");
	assert.equal(why({ last: null, ask: { ...ask, count: 0 } }), "no-goal");
	assert.equal(why(), "nothing-new");
	assert.equal(why({ last: { ...last, goals: "b" } }), "due");
	assert.equal(why({ last: { ...last, goals: "b", at: at - 2 * HOUR } }), "today", "a goal alone waits for the next day");
	const fresh = { ...last, free: [ref(1)] };
	assert.deepEqual([why({ last: fresh }), why({ last: { ...fresh, at: at - 2 * HOUR } }), why({ last: { ...fresh, at: at - GOALS_LOOK_GAP_MS + 1 } }), why({ last: fresh, titled: new Set([ref(1)]) })], ["due", "due", "just-looked", "nothing-new"], "one whose title nobody has waits until there is one");
	assert.equal(why({ last: { ...last, free: [...last.free, ref(3)] } }), "nothing-new", "a task that got a goal is nothing to look for");
	const draft = (state, auto, ago) => ({ state, auto, at: new Date(at - ago).toISOString() });
	assert.deepEqual([why({ last: null, drafts: [draft("running", false, 0)] }), why({ last: null, drafts: [draft("pending", true, 0)] }), why({ last: null, drafts: [draft("failed", true, HOUR)] }), why({ last: null, drafts: [draft("lost", true, HOUR)] }), why({ last: null, drafts: [draft("failed", true, 13 * HOUR)] }), why({ last: null, drafts: [draft("failed", false, HOUR)] }), why({ last: null, drafts: [draft("drafted", true, HOUR)] }), why({ last: null, drafts: [draft("drafted", false, HOUR), draft("failed", true, 2 * HOUR)] })], ["in-hand", "in-hand", "failed-today", "failed-today", "due", "failed-today", "due", "due"], "whoever asked for the one that failed; an answer since says that it works again");
});

test("a stored look is rebuilt from its fields, and one with a field nobody knows the value of is none", () => {
	const proposed = [{ k: "task", ref: ref(1), goal: id(2), why: "It fits." }, { k: "day", goal: id(1), day: day(3), why: null }];
	const held = heldChange(READ, { set: new Map([[ref(3), { goal: id(1), ...PI }]]) }, PI);
	const back = JSON.parse(JSON.stringify(backOf(READ, held.change)));
	const base = { v: 1, id: "0123456789abcdef", at: "2026-12-28T10:00:00.000Z", by: "pi", auto: true, state: "drafted", same: "a".repeat(64), on: "b".repeat(64), provider: "anthropic", model: "claude-x", capMicros: 400_000, proposed, did: [{ k: "task", ref: ref(3), goal: id(1), why: null }], about: aboutNow(proposed, READ), back, costMicros: 12 };
	const rebuilt = (over) => storedGoalsDraft(JSON.stringify({ ...base, ...over }));
	assert.deepEqual(rebuilt({ more: 1, over: true }), base);
	const answer = { at: base.at, by: "sam", kept: [0], back };
	assert.deepEqual(rebuilt({ answer: { ...answer, x: 1 } }).answer, answer);
	assert.deepEqual(rebuilt({ answer: { at: base.at, by: "sam", no: true, kept: [0] } }).answer, { at: base.at, by: "sam", no: true });
	for (const bad of [{ v: 2 }, { id: "x" }, { state: "kept" }, { at: "soon" }, { by: "a b" }, { auto: "yes" }, { on: "x" }, { words: "" }, { words: "x\u0000" }, { before: "x" }, { capMicros: 0 }, { capMicros: 2_000_000 }, { model: "a b" }, { state: "running" }, { proposed: undefined }, { proposed: [{ k: "end", goal: id(1) }] }, { did: [] }, { back: undefined }, { back: { goals: [], set: [[ref(1), "x", null]] } }, { back: { goals: [[id(1), null, goal(2)]], set: [] } }, { about: { goals: [], tasks: [["x", "none"]] } }, { answer: { ...answer, kept: [2] } }, { answer: { ...answer, by: "" } }, { answer: { ...answer, back: null } }]) assert.equal(rebuilt(bad), null, JSON.stringify(bad));
	assert.equal(storedGoalsDraft("{"), null);
	const at = Date.parse(base.at);
	assert.deepEqual([goalsDraftStands({ ...base, state: "pending" }, at + GOALS_DRAFT_WAIT_MS + 1).state, goalsDraftStands({ ...base, state: "running", startedAt: base.at }, at + GOALS_DRAFT_RUN_MS + 1).state, goalsDraftStands(base, at + GOALS_DRAFT_KEEP_MS + 1), goalsDraftStands(base, at + 1) === base], ["expired", "lost", null, true]);
	assert.deepEqual([openProposal([{ state: "failed" }, base]) === base, openProposal([base, { ...base, id: "1" }]) === base, openProposal([{ ...base, proposed: [] }, base]), openProposal([{ ...base, answer }]), openProposal([])], [true, true, null, null, null]);
});

test("its words, its cost, its job and what makes two asks the same", () => {
	for (const good of ["Group the exports", "a\nb", "x".repeat(GOALS_LIMITS.wordsChars)]) assert.equal(goalsWordsProblem(good), null);
	for (const bad of ["", "  ", "x".repeat(GOALS_LIMITS.wordsChars + 1), "a\u0007", "a\tb", "a\u200Bb", 5, null]) assert.notEqual(goalsWordsProblem(bad), null, JSON.stringify(bad));
	assert.deepEqual([goalsLookCap({}), GOALS_LOOK_CAP_MICROS, goalsLookCap({ PI_GOALS_LOOK_COST_USD: "" }), goalsLookCap({ PI_GOALS_LOOK_COST_USD: "0" }), goalsLookCap({ PI_GOALS_LOOK_COST_USD: "0.10" }), goalsLookCap({ PI_GOALS_LOOK_COST_USD: "1.00" })], [400_000, 400_000, 400_000, 0, 100_000, 1_000_000]);
	for (const bad of ["1.01", "-1", "x"]) assert.throws(() => goalsLookCap({ PI_GOALS_LOOK_COST_USD: bad }), /PI_GOALS_LOOK_COST_USD/);
	const data = { kind: "task-draft", taskDraft: { id: "0123456789abcdef", goals: true } };
	assert.deepEqual([isGoalsDraft(data), isPartsDraft(data), isTaskDraft(data), isGoalsDraft({ kind: "task-draft", taskDraft: { id: "a", parts: true } }), isGoalsDraft({ kind: "github" })], [true, false, true, false, false]);
	assert.match(goalsDraftJobId(data.taskDraft.id), /^goals-draft-[0-9a-f]{16}$/);
	const stamped = withJobDataVersion(data);
	assert.equal(stamped.dataVersion, 31);
	assert.equal(jobDataNewer(stamped), null);
	const ask = goalsAsk(READ);
	assert.deepEqual([ask.count, ask.free], [2, [1, 3, 4].map(ref)]);
	const local = { ...READ, folders: [{ ref: "local:api#7", project: "api" }], set: new Map([...READ.set, ["local:api#7", { goal: id(3), ...OPS }]]) };
	assert.deepEqual(goalsAsk(local).free, ask.free, "one on a folder, whose words no look reads, is no reason for one");
	const other = goalsAsk({ ...READ, goals: new Map([...READ.goals, [id(1), { ...READ.goals.get(id(1)), name: "Another" }]]) });
	assert.notEqual(ask.goals, other.goals);
	assert.equal(new Set([askOn(ask), askOn(other), askOn({ ...ask, free: [] })]).size, 3);
	assert.equal(new Set([goalsDraftDigest({ on: "a" }), goalsDraftDigest({ on: "a", words: "b" }), goalsDraftDigest({ on: "a", before: "b" }), goalsDraftDigest({ on: "a", words: null, auto: true })]).size, 3);
	assert.ok(GOAL_REASON_MAX === GOALS_LIMITS.reasonChars);
});
