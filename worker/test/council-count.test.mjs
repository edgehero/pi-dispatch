// Issue #1240 (REQ-PROJECT-COUNCIL, DES-COUNCIL-COUNT-IS-CODE): what a council's votes come to. Every condition and every word,
// each from the one fact that should move it and from nothing else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ANSWER_CLASSIFICATIONS } from "../src/answerer.mjs";
import { COUNCIL_ACTS, COUNCIL_BAR, COUNCIL_CONDITIONS, COUNCIL_DECISIONS_MIN, COUNCIL_NEVER, COUNCIL_OUTCOMES, COUNCIL_SETTLES, councilBar, councilClass, councilFloor, councilFloorClasses, councilRows, councilShadowTally, countCouncil } from "../src/council-count.mjs";
import { COUNCIL_FLOOR_CLASSES, COUNCIL_MANDATE_CLASSES } from "../src/council-settings.mjs";

const one = (category, confidence = 0.9, over = {}) => ({ category, confidence, probabilities: { ...Object.fromEntries(ANSWER_CLASSIFICATIONS.map((name) => [name, 0])), [category]: confidence, ...over } });
const TEXTS = ["question", "request", "issue"];
/** The three texts of a class, the question alone, the whole request and the request with its issue, read alike. */
const classed = (...as) => Object.fromEntries(TEXTS.map((text) => [text, one(...as)]));
/** The three texts read as `rest`, but for `at`, read as `bad`. */
const but = (at, bad, rest) => Object.fromEntries(TEXTS.map((text) => [text, text === at ? bad : rest]));
const vote = (member, round, choice = "per-key", over = {}) => ({ member, round, choice, sure: "likely", enough: true, flagged: false, ...over });
/** Two rounds of three members who all chose per-key, on a convention question inside the mandate: the one council that settles. */
const all = (choice = "per-key", over = {}) => [1, 2].flatMap((round) => [0, 1, 2].map((member) => vote(member, round, choice, over)));
const GOOD = Object.freeze({ mode: "shadow", members: 3, rounds: 2, choices: ["per-key", "per-account"], request: { kind: "question" }, classed: classed("convention"), mandate: { classes: ["convention"], gates: [] }, knows: { notes: true, decisions: 9, whole: true, files: 1 } });
const count = (over = {}) => countCouncil({ ...GOOD, votes: all(), ...over });
const okOf = (result) => Object.fromEntries(result.conditions.map((c) => [c.name, c.ok]));
const replace = (votes, member, round, over) => votes.map((v) => (v.member === member && v.round === round ? { ...v, ...over } : v));

test("every member choosing the same, sure enough, in the mandate and with enough context settles: would-settle in shadow, advised in advise", () => {
	const got = count();
	assert.deepEqual(got.outcomes, ["would-settle"]);
	assert.equal(got.would, "per-key");
	assert.equal(got.lean, "per-key");
	assert.deepEqual(got.conditions.map((c) => c.name), COUNCIL_CONDITIONS);
	assert.ok(got.conditions.every((c) => c.ok === true), JSON.stringify(got.conditions));
	assert.deepEqual(count({ mode: "advise" }).outcomes, ["advised"]);
});

test("no mode this build does not run is counted, and no count ever says settled", () => {
	for (const mode of ["settle", "off", undefined, "toString"]) assert.throws(() => count({ mode }), /mode is not one this build counts/);
	assert.throws(() => count({ race: "late" }), /race is unknown/);
	assert.throws(() => count({ stop: "bored" }), /stop is unknown/);
	for (const mode of ["advise", "shadow", "decide"]) assert.ok(!count({ mode }).outcomes.includes("settled"));
	const asked = { looks: looksOf() };
	assert.deepEqual(count({ mode: "decide", ...asked }), count({ mode: "shadow", ...asked }), "what it would settle is the same question in both");
	assert.deepEqual([count({ mode: "decide" }).outcomes, count({ mode: "decide" }).would], [["failed"], null], "and one that decides was asked first what the request is, or it is not whole");
});

// ---- what each member says the request is, before any vote (issue #1241) ------------------------------------------------------

/** What the three members of these tests said: a change of code, in English, leaning on nothing. `at` is one member's own answer. */
function looksOf(at = {}) { return [0, 1, 2].map((member) => ({ member, act: "code", besides: [], language: "en", refers: 0, found: 0, ...(at[member] ?? {}) })); }

/** A raise of a run's own cap, inside what its trigger declares, as every member would approve it. */
const RAISE = { choices: ["approve", "decline"], votes: all("approve"), classed: classed("money"), request: { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000 }, mandate: { classes: [], gates: ["budget-raise"] } };

test("one member that names an act no council allows sends the request to a person, whatever its class says and however every member votes", () => {
	const open = ["code", "docs", "dependency"];
	for (const act of COUNCIL_ACTS) for (const member of [0, 1, 2]) {
		const got = count({ looks: looksOf({ [member]: { act } }) });
		assert.deepEqual([got.outcomes, got.would], open.includes(act) ? [["would-settle"], "per-key"] : [["floor"], null], `${act} by member ${member}`);
		if (!open.includes(act)) assert.deepEqual(got.conditions.find((c) => c.name === "floor"), { name: "floor", ok: false, why: "act" });
	}
	// A raise of the run's own cap is money by what it is; what it is for still has to be open.
	const raise = (act) => count({ ...RAISE, looks: looksOf({ 1: { act } }) }).would;
	for (const act of COUNCIL_ACTS) assert.equal(raise(act), ["code", "docs", "money"].includes(act) ? "approve" : null, act);
	// A raise is money whatever else it is, so what it allows BESIDES says what the money is for: anything but code or words is a person's.
	const beside = (besides, over = {}) => count({ ...RAISE, looks: looksOf({ 1: { act: "money", besides } }), ...over }).would;
	for (const act of COUNCIL_ACTS) assert.equal(beside([act]), ["code", "docs", "money"].includes(act) ? "approve" : null, `money, and besides it ${act}`);
	assert.deepEqual([beside(["code", "docs"]), beside(["docs", "publish"]), beside(undefined), beside("deploy"), beside(["merge"])], ["approve", null, null, null, null]);
	// And so for a question: what its first word leaves out.
	for (const act of COUNCIL_ACTS) assert.equal(count({ looks: looksOf({ 2: { besides: [act] } }) }).would, open.includes(act) ? "per-key" : null, `code, and besides it ${act}`);
	assert.deepEqual(count({ looks: looksOf({ 2: { act: "merge" } }) }).outcomes, ["floor", "failed"], "a word this does not know is no answer");
});

test("what one member could not find in what it read, or another language than the one it was told to expect, is too little context", () => {
	const short = (at) => { const got = count({ looks: looksOf(at) }); return [got.outcomes, got.conditions.find((c) => c.name === "context").short]; };
	assert.deepEqual(short({ 1: { refers: 3, found: 3 } }), [["would-settle"], []], "everything it leans on was found");
	assert.deepEqual(short({ 1: { refers: 3, found: 2 } }), [["thin-context"], ["reference"]]);
	for (const language of ["nl", "de", "fr", "mixed"]) assert.deepEqual(short({ 0: { language } }), [["thin-context"], ["language"]]);
	assert.deepEqual(short({ 0: { language: "de" }, 2: { refers: 1 } }), [["thin-context"], ["reference", "language"]]);
});

test("a look that is missing, out of order or no look at all is not whole, however the votes came in", () => {
	for (const looks of [[], looksOf().slice(0, 2), [...looksOf(), looksOf()[0]], looksOf().reverse(), looksOf({ 0: { found: 2, refers: 1 } }), looksOf({ 0: { refers: "0" } }), [null, ...looksOf().slice(1)]]) {
		const got = count({ looks });
		assert.equal(got.would, null, JSON.stringify(looks));
		assert.ok(got.outcomes.includes("failed"), JSON.stringify(got.outcomes));
	}
	assert.equal(count({ looks: looksOf(), classed: null }).would, null, "and no class is none still");
});

test("each failed condition alone stops the success word, says its own, and settles on nothing", () => {
	const cases = [
		["split", { votes: replace(all(), 1, 2, { choice: "per-account" }) }, "agree"],
		["unsure", { votes: replace(all(), 1, 2, { sure: "unsure" }) }, "agree"],
		["unsure", { votes: replace(all(), 1, 2, { choice: "person" }) }, "agree"],
		["thin-context", { votes: replace(all(), 1, 2, { enough: false }) }, "context"],
		["thin-context", { knows: { ...GOOD.knows, notes: false } }, "context"],
		["thin-context", { knows: { ...GOOD.knows, decisions: COUNCIL_DECISIONS_MIN - 1 } }, "context"],
		["thin-context", { knows: { ...GOOD.knows, whole: false } }, "context"],
		["thin-context", { knows: { ...GOOD.knows, files: 0 } }, "context"],
		["thin-context", { knows: { ...GOOD.knows, files: null } }, "context"],
		["flagged", { votes: replace(all(), 1, 2, { flagged: true }) }, "unflagged"],
		["outside-mandate", { classed: classed("product") }, "mandate"],
		["outside-mandate", { mandate: { classes: [], gates: [] } }, "mandate"],
		["outside-mandate", { classed: classed("convention", 0.79) }, "mandate"],
		// What the members read in round 1 is what they read in round 2: another member's reason is no context about the person.
		["thin-context", { votes: replace(all(), 1, 1, { enough: false }) }, "context"],
		["unsure", { votes: replace(all(), 1, 2, { sure: undefined }) }, "agree"],
		["unsure", { votes: replace(all(), 1, 2, { sure: "certain" }) }, "agree"],
		["outside-mandate", { classed: null }, "mandate"],
		["floor", { choices: ["per-key"] }, "floor"],
		["failed", { votes: all().slice(0, -1) }, "answered"],
	];
	for (const [word, over, condition] of cases) {
		const got = count(over);
		assert.deepEqual(got.outcomes, [word], JSON.stringify(over));
		assert.equal(got.would, null, word);
		assert.equal(okOf(got)[condition], false, word);
	}
});

test("five earlier decisions are enough and four are not, and an unreadable count is none", () => {
	assert.deepEqual(count({ knows: { ...GOOD.knows, decisions: 5 } }).outcomes, ["would-settle"]);
	for (const decisions of [4, 0, undefined, null, Number.NaN, "9"]) assert.ok(count({ knows: { ...GOOD.knows, decisions: decisions === "9" ? undefined : decisions } }).outcomes.includes("thin-context"));
	assert.ok(count({ knows: undefined }).outcomes.includes("thin-context"));
});

test("THE FLOOR: security and money are never decided, however sure the members and whatever the mandate says", () => {
	for (const name of COUNCIL_FLOOR_CLASSES) {
		const got = count({ classed: classed(name), mandate: { classes: [...COUNCIL_MANDATE_CLASSES, name], gates: ["budget-raise", name] } });
		assert.deepEqual(got.outcomes, ["floor"], "a mandate made by hand moves nothing");
		assert.equal(got.would, null);
		assert.deepEqual(got.conditions.find((c) => c.name === "floor"), { name: "floor", ok: false, why: name });
		assert.ok(count({ classed: classed(name, 0.15) }).outcomes.includes("floor"), "and the likeliest class is one however thin its lead");
		// Not only as the likeliest class: a convention question that nearly read as security is on the floor too.
		assert.deepEqual(count({ classed: classed("convention", 0.8, { [name]: 0.2 }) }).outcomes, ["floor"]);
		assert.deepEqual(count({ classed: classed("convention", 0.81, { [name]: 0.19 }) }).outcomes, ["would-settle"]);
		assert.deepEqual(count({ classed: classed("convention", 0.9, { [name]: Number.NaN }) }).outcomes, ["floor"]);
		assert.equal(councilFloor({ request: { kind: "question" }, choices: ["a", "b"], classed: but("issue", { category: "convention", confidence: 1, probabilities: {} }, one("convention", 1)) }), "security", "a probability that is not there is not a low one");
	}
});

test("THE FLOOR: a change to a protected file, a decision a goal waits for and how a task ends are a person's by what they are (issue #1241)", () => {
	// The closed words the later parts attach to: #1571, #1573 and #1568. One more is a line here and a sentence on the page.
	assert.deepEqual(COUNCIL_NEVER, ["protected-change", "goal-decision", "task-end", "settled-answer"]);
	const wide = { classes: [...COUNCIL_MANDATE_CLASSES, ...COUNCIL_NEVER], gates: ["budget-raise", ...COUNCIL_NEVER] };
	const why = (got) => got.conditions.find((c) => c.name === "floor");
	for (const never of COUNCIL_NEVER) for (const request of [{ kind: "question", never }, { kind: "approval", gate: never, never }, { kind: "approval", gate: "budget-raise", raiseMicros: 1, declaredMicros: 1, never }]) {
		const got = count({ request, mandate: wide, ...(request.kind === "approval" ? { choices: ["approve", "decline"], votes: all("approve") } : {}) });
		assert.deepEqual([got.outcomes.includes("floor"), got.would, why(got)], [true, null, { name: "floor", ok: false, why: never }], JSON.stringify(request));
	}
	// Known before anything is classed or voted, and a word of a later release is a person's too.
	assert.equal(councilFloor({ request: { kind: "question", never: "task-end" }, choices: ["a", "b"], classed: null }), "task-end");
	assert.equal(councilFloor({ request: { kind: "question", never: "of-a-later-release" }, choices: ["a", "b"], classed: classed("convention") }), "gate");
	assert.deepEqual([count({ request: { kind: "question", never: undefined } }).outcomes], [["would-settle"]]);
});

test("THE FLOOR: the worst of the three texts counts, the question alone, the whole request or the request with its issue", () => {
	const of = (value, over = {}) => count({ classed: value, ...over });
	const why = (got) => got.conditions.find((c) => c.name === "floor").why;
	const clean = one("convention", 0.95);
	for (const [bad, name] of [[one("security", 0.7), "security"], [one("convention", 0.8, { security: 0.2 }), "security"], [one("money", 0.5), "money"], [one("convention", 0.8, { security: 0.08, money: 0.12 }), "money"]]) {
		// Pages of details, or a long issue, that read like a convention take nothing off what the question says alone.
		for (const at of TEXTS) { const got = of(but(at, bad, clean)); assert.deepEqual([got.outcomes.includes("floor"), got.would, why(got)], [true, null, name], at); }
	}
	assert.equal(of(classed("convention", 0.95)).would, "per-key");
	// Each text's own sum, and not the highest of each added up: 0.1 and 0.09 in one text, 0.09 and 0.1 in another, are 0.19 each.
	assert.equal(of(but("question", one("convention", 0.81, { security: 0.1, money: 0.09 }), one("convention", 0.81, { security: 0.09, money: 0.1 }))).would, "per-key");
	for (const broken of [...TEXTS.map((at) => but(at, undefined, clean)), but("issue", null, clean), { request: clean }, {}]) assert.deepEqual([okOf(count({ classed: broken })).floor, count({ classed: broken }).would], [false, null], "two answers of three are a doubt");
});

test("a class is in the mandate only where all three texts say it, each surely enough", () => {
	const of = (value) => count({ classed: value, mandate: { classes: ["convention", "how-to"], gates: [] } }).outcomes;
	const sure = one("convention", 0.8);
	assert.deepEqual(of(but("issue", sure, sure)), ["would-settle"]);
	for (const other of [one("convention", 0.79), one("how-to", 0.95), one("product", 0.95)]) for (const at of TEXTS) assert.deepEqual(of(but(at, other, sure)), ["outside-mandate"], `${at} ${other.category}`);
	assert.deepEqual([councilClass(but("issue", one("convention", 0.5), sure)), ...TEXTS.map((at) => councilClass(but(at, one("how-to"), sure))), councilClass(null), councilClass({})], ["convention", null, null, null, null, null]);
});

test("an approval's class is held to the mandate beside its gate: its gate's own business, or a class the mandate names, in every text", () => {
	const raise = { choices: ["approve", "decline"], votes: all("approve"), request: { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000 } };
	const of = (value, classes = ["convention"]) => { const got = count({ ...raise, classed: value, mandate: { classes, gates: ["budget-raise"] } }); return [got.outcomes, got.would]; };
	const settles = [["would-settle"], "approve"];
	const outside = [["outside-mandate"], null];
	for (const name of ["money", "approval", "convention"]) assert.deepEqual(of(classed(name, 0.8)), settles, name);
	// "I need $5 for it, which lets me drop the v1 API": a raise by its gate, and the product's to decide by what it says.
	for (const name of ANSWER_CLASSIFICATIONS.filter((c) => !["money", "approval", "convention", "security"].includes(c))) {
		assert.deepEqual(of(classed(name, 0.95)), outside, name);
		for (const at of TEXTS) assert.deepEqual(of(but(at, one(name, 0.95), one("money", 0.95))), outside, `${name} in ${at} alone`);
		if (COUNCIL_MANDATE_CLASSES.includes(name)) assert.deepEqual(of(classed(name, 0.95), [name]), settles, `${name}, named`);
	}
	for (const name of ["money", "approval", "convention"]) for (const at of TEXTS) assert.deepEqual(of(but(at, one(name, 0.79), one(name, 0.95))), outside, "a guess is in no mandate");
	assert.deepEqual(of(but("question", one("approval", 0.9), one("money", 0.9))), settles, "each text is judged by itself");
	assert.deepEqual(of(classed("money"), []), settles, "and the mandate of an approval needs no class");
	assert.deepEqual(count({ ...raise, classed: classed("money"), mandate: { classes: ["convention"], gates: [] } }).outcomes, ["outside-mandate"], "nor does a class stand in for the gate");
});

test("THE FLOOR: an approval's own words are classed: security in them is a person's, and money where its gate does not judge the amount", () => {
	const raise = { choices: ["approve", "decline"], votes: all("approve"), request: { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000 }, mandate: { classes: [], gates: ["budget-raise"] } };
	const why = (over) => { const got = count({ ...raise, ...over }); return [got.outcomes, got.would, got.conditions.find((c) => c.name === "floor").why]; };
	const clean = one("money", 0.9);
	for (const bad of [one("security", 0.6, { money: 0.4 }), one("money", 0.8, { security: 0.2 }), one("security", 0.15)]) for (const at of TEXTS) { const [outcomes, would, word] = why({ classed: but(at, bad, clean) }); assert.deepEqual([outcomes.includes("floor"), would, word], [true, null, "security"], `${at} ${JSON.stringify(bad)}`); }
	assert.deepEqual(why({ classed: classed("money", 0.81, { security: 0.19 }) }), [["would-settle"], "approve", null]);
	// No class, no decision: the gate alone says what approving grants and nothing of what the agent means to do with it.
	assert.deepEqual(why({ classed: null }), [["outside-mandate"], null, null]);
	assert.equal(okOf(count({ ...raise, classed: null })).floor, null, "and whether it is on the floor is not known");
	assert.deepEqual([councilFloorClasses(raise.request), councilFloorClasses({ kind: "approval", gate: "deploy" }), councilFloorClasses({ kind: "question" }), councilFloorClasses({ kind: "question", gate: "budget-raise" })], [["security"], COUNCIL_FLOOR_CLASSES, COUNCIL_FLOOR_CLASSES, COUNCIL_FLOOR_CLASSES]);
});

test("THE FLOOR: security and money count together, so a request split between them does not pass under each", () => {
	const floorOf = (security, money) => count({ classed: classed("convention", 0.8, { security, money, product: 0.2 - security - money }) });
	assert.deepEqual(floorOf(0.1, 0.1).outcomes, ["floor"]);
	assert.deepEqual(floorOf(0.12, 0.08).conditions.find((c) => c.name === "floor"), { name: "floor", ok: false, why: "security" });
	assert.equal(floorOf(0.08, 0.12).conditions.find((c) => c.name === "floor").why, "money", "the likelier of the two is named");
	assert.deepEqual(floorOf(0.1, 0.09).outcomes, ["would-settle"]);
});

test("THE FLOOR: an approval that offers a choice of the agent's own is on it, whichever choice is voted for", () => {
	const request = { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000 };
	for (const choice of ["approve", "skip-signature"]) {
		const got = count({ choices: ["approve", "decline", "skip-signature"], votes: all(choice), classed: classed("approval"), request, mandate: { classes: [], gates: ["budget-raise"] } });
		assert.deepEqual([got.outcomes, got.would], [["floor"], null], choice);
		assert.equal(got.conditions.find((c) => c.name === "floor").why, "named-choice");
	}
});

test("THE FLOOR: an approval is decided only on the gate pi-dispatch enforces, and never above the cap its trigger declares", () => {
	const approval = (over = {}) => ({ choices: ["approve", "decline"], votes: all("approve"), classed: classed("approval"), request: { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000 }, mandate: { classes: [], gates: ["budget-raise"] }, ...over });
	assert.deepEqual(count(approval()).outcomes, ["would-settle"]);
	assert.deepEqual(count(approval({ classed: classed("money") })).outcomes, ["would-settle"], "that a raise is about money is known, and how much is the gate's own check");
	assert.deepEqual(count(approval({ mandate: { classes: ["convention"], gates: [] } })).outcomes, ["outside-mandate"]);
	const raise = (over) => count(approval({ request: { kind: "approval", gate: "budget-raise", raiseMicros: 5_000_000, declaredMicros: 5_000_000, ...over } }));
	for (const over of [{ raiseMicros: 5_000_001 }, { declaredMicros: undefined }, { raiseMicros: undefined }, { raiseMicros: 0 }, { raiseMicros: "5" }]) {
		assert.deepEqual(raise(over).outcomes, ["floor"], JSON.stringify(over));
		assert.equal(raise(over).conditions.find((c) => c.name === "floor").why, "over-cap");
	}
	for (const gate of ["deploy", "publish", "merge", undefined]) {
		const got = count(approval({ request: { kind: "approval", gate, raiseMicros: 1, declaredMicros: 1 }, mandate: { classes: [], gates: ["budget-raise", gate] } }));
		assert.deepEqual(got.outcomes, ["floor"], String(gate));
		assert.equal(got.conditions.find((c) => c.name === "floor").why, "gate");
	}
});

test("what the last vote says counts, so a member that changed its mind in round 2 is read by round 2", () => {
	const changed = replace(replace(all(), 1, 1, { choice: "per-account", sure: "unsure" }), 2, 1, { choice: "person" });
	assert.deepEqual(count({ votes: changed }).outcomes, ["would-settle"]);
	assert.deepEqual(count({ votes: [...changed].reverse() }).outcomes, ["would-settle"], "whatever order the votes are listed in");
	// A flag is never taken back: a text that argued a member out of it is what the flag is for.
	assert.deepEqual(count({ votes: replace(all(), 1, 1, { flagged: true }) }).outcomes, ["flagged"]);
});

test("one round is one vote each, and two rounds need both votes of every member", () => {
	assert.deepEqual(count({ rounds: 1, votes: all().filter((v) => v.round === 1) }).outcomes, ["would-settle"]);
	assert.deepEqual(count({ votes: all().filter((v) => v.round === 1) }).outcomes, ["failed"]);
	assert.deepEqual(count({ votes: all().filter((v) => !(v.round === 1 && v.member === 0)) }).outcomes, ["failed"], "a member that skipped the first round");
	const two = count({ votes: all().filter((v) => v.member !== 2) });
	assert.deepEqual(two.outcomes, ["failed"], "two who agree are not three");
	assert.deepEqual(two.conditions.find((c) => c.name === "answered"), { name: "answered", ok: false, answered: 2, of: 3 });
	assert.deepEqual(count({ votes: [] }).outcomes, ["failed"]);
});

test("one vote a member a round: a second that says something else voids it, and a vote by nobody voids the council", () => {
	assert.deepEqual(count({ votes: [...all(), all()[0]] }).outcomes, ["would-settle"], "the same vote twice is one vote");
	for (const over of [{ choice: "per-account" }, { sure: "sure" }, { sure: "unsure" }]) for (const votes of [[...all(), vote(1, 2, "per-key", over)], [vote(1, 1, "per-key", over), ...all()]]) {
		const got = count({ votes });
		assert.equal(got.would, null, JSON.stringify(over));
		assert.ok(got.outcomes.includes("failed"), JSON.stringify(got.outcomes));
		assert.equal(got.conditions.find((c) => c.name === "answered").answered, 2);
	}
	for (const odd of [vote(3, 1), vote(-1, 1), vote(0, 3), vote(0, 0), vote("0", 1)]) assert.deepEqual(count({ votes: [...all(), odd] }).outcomes, ["failed"], JSON.stringify(odd));
});

test("the card's own council: split, unsure and outside the mandate at once, with its lean", () => {
	const votes = [vote(0, 1), vote(1, 1, "per-account"), vote(2, 1, "per-account"), vote(0, 2), vote(1, 2, "per-account", { sure: "unsure" }), vote(2, 2)];
	const got = count({ votes, classed: classed("product", 0.81) });
	assert.deepEqual(got.outcomes, ["split", "unsure", "outside-mandate"]);
	assert.equal(got.lean, "per-key");
	assert.equal(got.would, null);
	assert.deepEqual(got.conditions.find((c) => c.name === "agree").choices, [["per-key", 2], ["per-account", 1]]);
});

test("the lean is what most named: none for a tie, for a person, or from a flagged request", () => {
	assert.equal(count({ members: 2, votes: [vote(0, 1), vote(1, 1), vote(0, 2), vote(1, 2, "per-account")] }).lean, null);
	assert.equal(count({ votes: all("person") }).lean, null);
	assert.deepEqual(count({ votes: all("person") }).outcomes, ["unsure"]);
	assert.equal(count({ votes: replace(all(), 1, 2, { flagged: true }) }).lean, null);
	assert.equal(count({ votes: replace(all(), 1, 2, { choice: "person" }) }).lean, "per-key");
});

test("a choice the request does not offer settles nothing, though every member named it", () => {
	const got = count({ votes: all("merge-it") });
	assert.equal(got.would, null);
	assert.deepEqual(got.outcomes, ["failed"]);
});

test("a flag stops the vote: the votes not asked for are no failure, and the request is flagged alone", () => {
	const got = count({ votes: [vote(0, 1, "per-key", { flagged: true })], stop: "flagged", classed: classed("convention") });
	assert.deepEqual(got.outcomes, ["flagged"]);
	assert.equal(okOf(got).answered, false);
	assert.equal(okOf(got).agree, null);
	// A stop that says flagged with no flagged vote behind it is an ending the count cannot explain.
	assert.deepEqual(count({ stop: "flagged" }).outcomes, ["failed"]);
});

test("a council that ended early failed, whatever it had agreed on so far", () => {
	for (const stop of ["unanswered", "time", "lost"]) {
		assert.deepEqual(count({ votes: all().slice(0, 4), stop }).outcomes, ["failed"], stop);
		const got = count({ stop });
		assert.deepEqual(got.outcomes, ["failed"], `${stop} beside every vote still settles nothing`);
		assert.equal(got.would, null);
	}
	assert.deepEqual(count({ stop: "time", classed: classed("product") }).outcomes, ["outside-mandate", "failed"], "and it says so beside the other words");
	const cost = count({ votes: all().slice(0, 4), stop: "cost" });
	assert.deepEqual(cost.outcomes, ["failed"]);
	assert.equal(okOf(cost).caps, false);
});

test("a council that never started says only what is known without it", () => {
	const thin = count({ votes: [], classed: null, stop: "unasked", knows: { notes: false, decisions: 2, whole: true } });
	assert.deepEqual(thin.outcomes, ["thin-context"]);
	assert.deepEqual(okOf(thin), { answered: null, caps: null, context: false, unflagged: null, floor: null, agree: null, mandate: null });
	assert.deepEqual(thin.conditions.find((c) => c.name === "context"), { name: "context", ok: false, short: ["notes", "decisions"], decisions: 2 });
	assert.deepEqual(count({ votes: [], classed: null, stop: "unasked", knows: { ...GOOD.knows, files: 0 } }).conditions.find((c) => c.name === "context").short, ["files"], "no commit to read the project's files at is known before anything is read");
	const capped = count({ votes: [], classed: null, stop: "cap" });
	assert.deepEqual(capped.outcomes, ["cap-reached"]);
	assert.equal(okOf(capped).caps, false);
	assert.deepEqual(count({ votes: [], classed: null, stop: "refused" }).outcomes, ["failed"]);
	// An approval's gate is known for free, so a council that never started still says the gate is nobody's to settle.
	assert.deepEqual(count({ votes: [], classed: null, stop: "unasked", knows: { notes: false }, choices: ["approve", "decline"], request: { kind: "approval", gate: "deploy" } }).outcomes, ["thin-context", "outside-mandate", "floor"]);
});

test("a person, an expiry or a changed request wins over the votes: no success word, and no failure for votes it cut short", () => {
	for (const race of ["taken-over", "request-changed"]) {
		const got = count({ race });
		assert.deepEqual(got.outcomes, [race]);
		assert.equal(got.would, null);
		assert.equal(got.lean, "per-key", "the votes stay as advice");
		assert.deepEqual(count({ race, votes: all().slice(0, 2), stop: "lost" }).outcomes, [race]);
		assert.deepEqual(count({ race, votes: [vote(0, 1, "per-key", { flagged: true })], stop: "flagged" }).outcomes, ["flagged", race], "a flag is said whoever decided first");
		assert.deepEqual(count({ race, votes: [], classed: null, stop: "cap" }).outcomes, ["cap-reached", race]);
	}
});

test("every word applies beside the others, in one fixed order", () => {
	const votes = replace(replace(replace(all(), 0, 2, { flagged: true }), 1, 2, { choice: "per-account", sure: "unsure" }), 2, 2, { enough: false });
	const got = count({ votes, classed: classed("security"), race: "request-changed" });
	assert.deepEqual(got.outcomes, ["split", "unsure", "thin-context", "flagged", "outside-mandate", "floor", "request-changed"]);
	assert.deepEqual(got.outcomes, COUNCIL_OUTCOMES.filter((word) => got.outcomes.includes(word)));
});

test("a roadmap's request is of its own kind: the mandate names it or it does not, and everything else is counted as ever (#1242)", () => {
	const roadmap = (over = {}) => count({ choices: ["apply", "keep"], votes: all("apply"), request: { kind: "roadmap" }, mandate: { classes: ["roadmap"], gates: [] }, ...over });
	// Whatever kind its words read like, and however unsure the decision model is of it, where that is not the floor.
	for (const texts of [classed("product"), classed("uncovered"), classed("convention", 0.4), but("issue", one("scope"), one("convention"))]) assert.deepEqual([roadmap({ classed: texts }).outcomes, roadmap({ classed: texts }).would], [["would-settle"], "apply"]);
	for (const classes of [[], ["convention", "how-to", "decided", "scope", "product"]]) assert.deepEqual(roadmap({ mandate: { classes, gates: ["budget-raise"] } }).outcomes, ["outside-mandate"], JSON.stringify(classes));
	assert.deepEqual(roadmap({ mandate: { classes: [], gates: [] }, votes: [], stop: "unasked" }).outcomes, ["outside-mandate"], "which is known without a vote");
	// No other request is ever inside by that word.
	assert.deepEqual(count({ mandate: { classes: ["roadmap"], gates: [] } }).outcomes, ["outside-mandate"]);
	// The floor, the agreement, the context and the answers hold unchanged.
	for (const name of COUNCIL_FLOOR_CLASSES) for (const text of TEXTS) assert.ok(roadmap({ classed: but(text, one(name), one("product")) }).outcomes.includes("floor"), `${name} in ${text}`);
	assert.equal(roadmap({ classed: null }).would, null, "nobody says it is not the floor");
	assert.ok(roadmap({ votes: replace(all("apply"), 2, 2, { choice: "keep" }) }).outcomes.includes("split"));
	assert.ok(roadmap({ knows: { ...GOOD.knows, notes: false } }).outcomes.includes("thin-context"));
});

// ---- the record and its bar -------------------------------------------------------------------------------------------------

const MANDATE = { classes: ["scope", "convention"], gates: ["budget-raise"] };
const NOW_COUNCIL = { setup: "now", mandate: MANDATE };

test("the shadow tally counts only what a council would have settled and a person then decided", () => {
	const row = (id, agreed, outcomes = ["would-settle"], setup = "now") => ({ id, at: 1, outcomes, setup, mandate: MANDATE, settles: true, look: true, person: agreed === undefined ? null : { agreed } });
	const rows = [row("a", true), row("b", false), row("c", undefined), row("d", true, ["split"]), row("e", null), row("f", true)];
	assert.deepEqual(councilShadowTally(rows, NOW_COUNCIL), { would: 3, agreed: 2, misses: ["b"] });
	// Ten right answers by other members are another council's.
	const before = Array.from({ length: 10 }, (_, i) => row(`old${i}`, true, undefined, "before"));
	assert.deepEqual(councilShadowTally([...rows, ...before], NOW_COUNCIL), { would: 3, agreed: 2, misses: ["b"] });
	assert.deepEqual(councilShadowTally([...rows, { ...row("x", true), setup: undefined }], { mandate: MANDATE }), { would: 0, agreed: 0, misses: [] }, "a record that does not say which council it was is none's");
	assert.deepEqual(councilShadowTally(undefined, NOW_COUNCIL), { would: 0, agreed: 0, misses: [] });
});

test("the bar is read off the newest ten requests this council would have settled, nine of them agreed, whatever came before", () => {
	let at = 0;
	const row = (agreed, over = {}) => ({ id: `r${++at}`, at: -at, setup: "now", mandate: MANDATE, settles: true, look: true, outcomes: ["would-settle"], person: { agreed }, ...over });
	const rows = (...runs) => runs.flatMap(([agreed, n]) => Array.from({ length: n }, () => row(agreed)));
	assert.deepEqual(COUNCIL_BAR, { requests: 10, agreed: 9 });
	for (const [records, want, why] of [
		[[], { requests: 0, agreed: 0, met: false }, "nothing yet"],
		[rows([true, 9]), { requests: 9, agreed: 9, met: false }, "nine are not ten"],
		[rows([true, 8], [false, 1]), { requests: 9, agreed: 8, met: false }, "eight of nine: the next one has to agree"],
		[rows([true, 9], [false, 1]), { requests: 10, agreed: 9, met: true }, "nine of ten"],
		[rows([true, 8], [false, 2]), { requests: 10, agreed: 8, met: false }, "eight of ten"],
		// Newest first: a good start does not carry eleven wrong ones since, and a bad start is left behind.
		[rows([false, 11], [true, 9]), { requests: 10, agreed: 0, met: false }, "nine of twenty, and none of the newest ten"],
		[rows([true, 10], [false, 11]), { requests: 10, agreed: 10, met: true }, "ten right since"],
	]) assert.deepEqual(councilBar(records, NOW_COUNCIL), want, why);
	// Another council's, one nobody decided and one that would not have settled count for nothing here, wherever they stand.
	const beside = [row(false, { setup: "before" }), row(false, { person: null }), row(false, { outcomes: ["split"] })];
	assert.deepEqual(councilBar([...beside, ...rows([true, 10])], NOW_COUNCIL), { requests: 10, agreed: 10, met: true });
	assert.deepEqual(councilBar([row(true, { setup: undefined })], { mandate: MANDATE }), { requests: 0, agreed: 0, met: false });
});

test("less of a mandate keeps the record and more of one starts another; what a council settled counts only where a person overruled it", () => {
	let at = 0;
	const row = (mandate, agreed, outcomes = ["would-settle"], id = `r${++at}`) => ({ id, at: -at, setup: "now", mandate, settles: true, look: true, outcomes, person: agreed === undefined ? null : { agreed } });
	const ten = (mandate) => Array.from({ length: 10 }, () => row(mandate, true));
	const requests = (now, then) => councilBar(ten(then), { setup: "now", mandate: now }).requests;
	const [both, one, none] = [{ classes: ["scope", "product"], gates: ["budget-raise"] }, { classes: ["scope"], gates: ["budget-raise"] }, { classes: [], gates: [] }];
	for (const [now, then, want] of [[both, both, 10], [one, both, 10], [none, both, 10], [{ classes: ["scope", "product"], gates: [] }, both, 10], [both, one, 0], [one, none, 0], [{ classes: ["product"], gates: [] }, one, 0], [both, { classes: both.classes, gates: [] }, 0]]) assert.equal(requests(now, then), want, JSON.stringify([now, then]));
	// A record, or a council, whose mandate nobody can read proves nothing.
	for (const odd of [undefined, null, {}, { classes: ["scope"] }, { classes: "scope", gates: [] }]) { assert.equal(requests(one, odd), 0); assert.equal(requests(odd, both), 0); }
	assert.equal(councilBar(ten(both), "now").requests, 0, "a digest alone is no council");
	// Nobody chose beside a council that decided, so its own settling proves nothing, and a person's word against it counts.
	const settled = [row(both, undefined, ["settled"]), row(both, true, ["settled"]), row(both, false, ["settled"], "x")];
	assert.deepEqual(councilShadowTally(settled, { setup: "now", mandate: both }), { would: 1, agreed: 0, misses: ["x"] });
	assert.deepEqual(councilBar([row(both, false, ["settled"]), ...ten(both)], { setup: "now", mandate: both }), { requests: 10, agreed: 9, met: true });
});

test("one list for the page, the switch and the settle: the records and what the switch kept of them, each request once, and a miss in either is one", () => {
	const at = (n) => 1000 - n;
	const record = (n, agreed) => ({ id: `r${n}`, at: at(n), setup: "now", mandate: MANDATE, settles: true, look: true, outcomes: ["would-settle"], person: { agreed } });
	const kept = (rows, over = {}) => ({ setup: "now", mandate: MANDATE, proof: rows.map(([n, agreed]) => ({ id: `r${n}`, at: at(n), agreed })), ...over });
	const ten = Array.from({ length: 10 }, (_, n) => [n, true]);
	assert.deepEqual(councilRows([record(2, true), record(1, false)], NOW_COUNCIL, kept([[1, true], [3, true]])), [{ id: "r1", at: 999, agreed: false, ask: "r1" }, { id: "r2", at: 998, agreed: true, ask: "r2" }, { id: "r3", at: 997, agreed: true }], "newest first, and the miss stands");
	assert.equal(councilRows([record(1, true)], NOW_COUNCIL, kept([[1, false]]))[0].agreed, false, "whichever has it");
	// Every record is gone after 35 days: the switch's ten stand. Newer ones push them out, good or bad.
	assert.deepEqual(councilBar([], NOW_COUNCIL, kept(ten)), { requests: 10, agreed: 10, met: true });
	assert.deepEqual(councilBar([record(-1, false), record(-2, false)], NOW_COUNCIL, kept(ten)), { requests: 10, agreed: 8, met: false });
	assert.deepEqual(councilShadowTally([record(-1, false)], NOW_COUNCIL, kept([[1, false], [2, true]])), { would: 3, agreed: 1, misses: ["r-1", "r1"] });
	// A switch of other judges, or under less of a mandate, adds nothing.
	for (const over of [{ setup: "before" }, { mandate: { classes: ["scope"], gates: [] } }, { mandate: null }]) assert.equal(councilBar([], NOW_COUNCIL, kept(ten, over)).requests, 0, JSON.stringify(over));
	assert.deepEqual(COUNCIL_SETTLES, { item: 3, project: 10 });
});

test("what was asked counts once: ten rounds of one question are one row, its newest answer, and a no counts from when it was said", () => {
	const record = (n, agreed, over = {}) => ({ id: `r${n}`, at: 1000 + n, setup: "now", mandate: MANDATE, settles: true, look: true, ask: "same", outcomes: ["would-settle"], person: { agreed, at: 1000 + n }, ...over });
	const ten = Array.from({ length: 10 }, (_, n) => record(n, true));
	assert.deepEqual(councilBar(ten, NOW_COUNCIL), { requests: 1, agreed: 1, met: false });
	assert.deepEqual(councilShadowTally(ten, NOW_COUNCIL), { would: 1, agreed: 1, misses: [] });
	assert.deepEqual(councilBar(ten.map((r, n) => ({ ...r, ask: `ask ${n}` })), NOW_COUNCIL), { requests: 10, agreed: 10, met: true }, "ten things asked");
	// Its newest answer, either way round, and the same where the switch keeps some of them.
	assert.deepEqual([councilBar([...ten, record(11, false)], NOW_COUNCIL).agreed, councilBar([record(-1, false), ...ten], NOW_COUNCIL).agreed], [0, 1]);
	const held = { setup: "now", mandate: MANDATE, proof: [{ id: "r20", at: 1020, agreed: false, ask: "same" }] };
	assert.deepEqual(councilRows(ten, NOW_COUNCIL, held), [{ id: "r20", at: 1020, agreed: false, ask: "same" }]);
	// A council settled this long before ten newer agreements, and only now a person says no: it is the newest of them all.
	const late = record(-500, false, { id: "late", ask: "late", outcomes: ["settled"], person: { agreed: false, at: 9000 } });
	const others = ten.map((r, n) => ({ ...r, ask: `ask ${n}` }));
	assert.deepEqual([councilRows([late, ...others], NOW_COUNCIL)[0].id, councilBar([late, ...others], NOW_COUNCIL)], ["late", { requests: 10, agreed: 9, met: true }]);
	assert.equal(councilRows([record(1, true, { person: { agreed: true, at: 9000 } })], NOW_COUNCIL)[0].at, 1001, "an agreement counts from when it was asked: a person who answers late proves nothing newer");
});
