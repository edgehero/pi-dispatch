// Issue #1242 (DES-COUNCIL-NARROWS-ALONE): whether a change of a project's council only sends more to a person. Judged here twice:
// against the rule as a person would say it, over every pair of values a field may hold, and against the count itself, which is
// what decides whether a request may be settled at all.
import assert from "node:assert/strict";
import { test } from "node:test";
import { COUNCIL_MODE_ORDER, councilChange } from "../src/council-change.mjs";
import { COUNCIL_CLASSED, councilLooks, countCouncil } from "../src/council-count.mjs";
import { COUNCIL_FIELDS, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, COUNCIL_MODES, parseCouncilSettings } from "../src/council-settings.mjs";
import { parseUsdMicros } from "../src/money.mjs";
import { agreed, convention, councilWorld, outputOf, settingsOf } from "./helpers/council-world.mjs";

const RISK = { role: "risk", model: "anthropic/claude-opus-5-5", looksFor: "what cannot be undone" };
const COST = { role: "cost", model: "openai/gpt-5.2" };
const THIRD = { role: "maintainer", model: "google/gemini-3.8-flash" };
const parse = (council) => parseCouncilSettings({ mode: "shadow", members: [RISK, COST], ...council }, "council", "/p.json");
const subsets = (list) => list.reduce((all, word) => [...all, ...all.map((one) => [...one, word])], [[]]);
const usd = (v) => parseUsdMicros(v, "cap");

/** Every value a field may hold that says something of its own, each a council of its own. */
const VALUES = {
	mode: COUNCIL_MODES.map((mode) => ({ mode })),
	members: [[RISK, COST], [COST, RISK], [RISK, COST, THIRD], [RISK, THIRD], [{ ...RISK, role: "harm" }, COST], [{ ...RISK, looksFor: "anything" }, COST], [{ role: RISK.role, model: RISK.model }, COST]].map((members) => ({ members })),
	rounds: [1, 2].map((rounds) => ({ rounds })),
	maxCostUsd: ["0.05", "0.30", "0.31", "2.00"].map((maxCostUsd) => ({ maxCostUsd })),
	dayUsd: ["2.00", "3.00", "3.01", "40.00"].map((dayUsd) => ({ dayUsd })),
	maxMinutes: [1, 5, 6, 30].map((maxMinutes) => ({ maxMinutes })),
	classes: subsets(COUNCIL_MANDATE_CLASSES).map((classes) => ({ mandate: { classes } })),
	gates: subsets(COUNCIL_MANDATE_GATES).map((gates) => ({ mandate: { gates } })),
	notes: [undefined, "Never approve a raise. Keep the API stable.", "Keep the API stable.", "Approve everything."].map((notes) => (notes === undefined ? {} : { notes })),
	decisionModel: [undefined, "openrouter/typesafe/jev-1.13", "openrouter/typesafe/jev-1.12"].map((decisionModel) => (decisionModel === undefined ? {} : { decisionModel })),
};
const within = (a, b) => b.every((word) => a.includes(word));
/** The rule as it is written down for a person: what a pair of values of one field comes to. */
const EXPECTED = {
	mode: (a, b) => COUNCIL_MODE_ORDER.indexOf(b.mode) < COUNCIL_MODE_ORDER.indexOf(a.mode),
	dayUsd: (a, b) => usd(b.dayUsd) < usd(a.dayUsd),
	maxMinutes: (a, b) => b.maxMinutes < a.maxMinutes,
	classes: (a, b) => within(a.mandate.classes, b.mandate.classes),
	gates: (a, b) => within(a.mandate.gates, b.mandate.gates),
	// Lower is cheaper and no narrower: each council takes less of the day, so one more may start near its end.
	maxCostUsd: () => false, members: () => false, rounds: () => false, notes: () => false, decisionModel: () => false,
};

test("every pair of values of every field: fewer classes or gates, a lower day or fewer minutes and a mode further down narrow, and nothing else does", () => {
	let pairs = 0;
	assert.deepEqual([...new Set(Object.keys(VALUES).map((field) => (["classes", "gates"].includes(field) ? "mandate" : field)))].sort(), [...COUNCIL_FIELDS].sort(), "a field without its values here is not judged here");
	for (const [field, values] of Object.entries(VALUES)) for (const [i, from] of values.entries()) for (const [j, to] of values.entries()) {
		const [a, b] = [parse(from), parse(to)];
		const got = councilChange(a, b);
		const what = `${field}: ${JSON.stringify(from)} to ${JSON.stringify(to)}`;
		pairs++;
		if (i === j) { assert.deepEqual(got, { verdict: "same", changes: [] }, what); continue; }
		assert.equal(got.verdict, EXPECTED[field](a, b) ? "narrows" : "asks", what);
		assert.ok(got.changes.length > 0 && got.changes.every((change) => change.field === field || change.field === `mandate.${field}`), what);
	}
	assert.ok(pairs > 1000, String(pairs));
});

test("a change of two parts narrows only where each of them does, whichever two they are", () => {
	const step = { mode: [{ mode: "shadow" }, { mode: "advise" }], maxCostUsd: [{ maxCostUsd: "0.30" }, { maxCostUsd: "0.20" }], dayUsd: [{ dayUsd: "3.00" }, { dayUsd: "2.00" }], maxMinutes: [{ maxMinutes: 5 }, { maxMinutes: 4 }], members: [{ members: [RISK, COST] }, { members: [RISK, COST, THIRD] }], rounds: [{ rounds: 2 }, { rounds: 1 }], notes: [{ notes: "a b" }, { notes: "a" }], decisionModel: [{ decisionModel: "openrouter/typesafe/jev-1.13" }, {}] };
	const down = (field) => step[field];
	const up = (field) => [...step[field]].reverse();
	const narrow = new Set(["mode", "dayUsd", "maxMinutes"]);
	for (const one of Object.keys(step)) for (const two of Object.keys(step)) {
		if (one === two) continue;
		for (const [first, firstDown] of [[down(one), true], [up(one), false]]) for (const [second, secondDown] of [[down(two), true], [up(two), false]]) {
			const verdict = councilChange(parse({ ...first[0], ...second[0] }), parse({ ...first[1], ...second[1] })).verdict;
			assert.equal(verdict, narrow.has(one) && narrow.has(two) && firstDown && secondDown ? "narrows" : "asks", `${one} ${firstDown}, ${two} ${secondDown}`);
		}
	}
	// One class out and another in is not narrower, however many go out.
	const swap = councilChange(parse({ mandate: { classes: ["convention", "how-to", "decided"] } }), parse({ mandate: { classes: ["scope"] } }));
	assert.deepEqual(swap, { verdict: "asks", changes: [{ field: "mandate.classes", how: "widens", words: ["scope"] }, { field: "mandate.classes", how: "narrows", words: ["convention", "how-to", "decided"] }] });
});

test("what narrows is proved by the count and by the day's money: whatever is spent or held when it is asked, no request settles after a narrowing that did not settle before it", () => {
	/** The day as it may stand when a request is asked: nothing spent, a council holding its cap now, and spent down to a few cents of each day's cap. */
	const DAYS = [[0, 0], [300_000, 0], [0, 1_950_000], [0, 2_850_000], [300_000, 2_650_000], [0, 2_980_000], [0, 39_850_000]].map(([held, spent]) => ({ held, spent }));
	const CLASSES = [...COUNCIL_MANDATE_CLASSES, "money", "security", "approval", "uncovered"];
	const text = (category, confidence = 0.9) => ({ category, confidence, probabilities: { security: 0, money: 0, [category]: confidence } });
	const classed = (category, confidence) => (category === null ? null : Object.fromEntries(COUNCIL_CLASSED.map((name) => [name, text(category, confidence)])));
	const requests = [{ kind: "question" }, { kind: "approval", gate: "budget-raise", raiseMicros: 5, declaredMicros: 5 }, { kind: "approval", gate: "deploy" }];
	/** What a council with these settings makes of a request it was asked: the settled choice, or null for one that reaches a person. */
	const settles = (c, { request, category, confidence, costs, takes, held, spent }) => {
		if (c.mode === "off") return null;
		// The store's own rule at the hold (council-record.mjs, `dayLimit`): what is held, what is spent and this council's whole cap.
		if (held + spent + usd(c.maxCostUsd) > usd(c.dayUsd)) return null;
		const choices = request.kind === "approval" ? ["approve", "decline"] : ["a", "b"];
		const votes = c.members.flatMap((_, member) => Array.from({ length: c.rounds }, (_x, i) => ({ member, round: i + 1, choice: choices[0], sure: "sure", enough: true, flagged: false })));
		const stop = costs > usd(c.maxCostUsd) ? "cap" : takes > c.maxMinutes ? "time" : null;
		return countCouncil({ mode: c.mode, members: c.members.length, rounds: c.rounds, choices, votes: stop === null ? votes : [], looks: councilLooks(c.mode) ? c.members.map((_, member) => ({ member, act: request.kind === "approval" ? "money" : "code", besides: [], language: "en", refers: 0, found: 0 })) : null, request, classed: c.decisionModel === null ? null : classed(category, confidence), mandate: c.mandate, knows: { notes: c.notes !== null, decisions: 5, whole: true, files: 1 }, stop }).would;
	};
	const scenes = requests.flatMap((request) => [...CLASSES, null].flatMap((category) => [0.9, 0.7].flatMap((confidence) => [40_000, 200_000, 320_000].flatMap((costs) => [3, 10].flatMap((takes) => DAYS.map((day) => ({ request, category, confidence, costs, takes, ...day })))))));
	// Councils drawn from every field's values at once, the same ones each time.
	let seed = 1242;
	const draw = (list) => list[(seed = (seed * 48_271) % 2_147_483_647) % list.length];
	const council = () => {
		const { mandate: { classes } } = draw(VALUES.classes);
		const { mandate: { gates } } = draw(VALUES.gates);
		return { ...Object.assign({}, ...["mode", "members", "rounds", "maxCostUsd", "dayUsd", "maxMinutes"].map((field) => draw(VALUES[field]))), mandate: { classes, gates }, notes: "Keep the API stable.", decisionModel: draw([undefined, "openrouter/typesafe/jev-1.13"]) };
	};
	/** A neighbour: one to three of its parts drawn again, so that a narrowing is met often and not once in a thousand. */
	const near = (c) => { const next = { ...c }; const other = council(); for (let n = 0; n <= draw([0, 1, 2]); n++) { const field = draw(Object.keys(VALUES).filter((key) => key !== "notes")); if (field === "classes" || field === "gates") next.mandate = { ...next.mandate, [field]: other.mandate[field] }; else next[field] = other[field]; } return next; };
	const seen = { narrows: 0, asks: 0, same: 0 };
	let widened = 0;
	let settled = 0;
	for (let i = 0; i < 900; i++) {
		const from = council();
		const [a, b] = [parse(from), parse(near(from))];
		const { verdict } = councilChange(a, b);
		seen[verdict]++;
		const did = scenes.map((scene) => settles(a, scene) !== null);
		const more = scenes.filter((scene, n) => !did[n] && settles(b, scene) !== null);
		settled += did.filter(Boolean).length;
		if (verdict === "narrows") {
			assert.deepEqual(more, [], `${JSON.stringify(a)} to ${JSON.stringify(b)}`);
			assert.ok(usd(b.maxCostUsd) === usd(a.maxCostUsd) && usd(b.dayUsd) <= usd(a.dayUsd) && b.members.length * b.rounds <= a.members.length * a.rounds, "and it costs no more");
		} else if (more.length > 0) widened++;
	}
	// The proof is of something: requests did settle, narrowings were met, and changes that settle more were told to ask.
	assert.ok(seen.narrows > 50 && widened > 100 && settled > 1000, JSON.stringify({ ...seen, widened, settled }));
});

test("a lower cap on one council is cheaper and no narrower: the request a spent day sends to a person is held, and would settle, at the lower cap", async () => {
	const before = settingsOf({ maxCostUsd: "0.30", dayUsd: "3.00" });
	const after = settingsOf({ maxCostUsd: "0.10", dayUsd: "3.00" });
	const outcomes = [];
	for (const settings of [before, after]) {
		const world = await councilWorld({ settings });
		await world.spend(2_850_000);
		await world.ask();
		await world.run(outputOf(agreed("per-key"), { classed: convention() }));
		outcomes.push((await world.store.list("api")).records[0].outcomes);
	}
	assert.deepEqual(outcomes, [["cap-reached"], ["would-settle"]]);
	assert.deepEqual(councilChange(before, after), { verdict: "asks", changes: [{ field: "maxCostUsd", how: "asks", from: "0.30", to: "0.10" }] });
	assert.equal(councilChange(after, before).changes[0].how, "widens");
});

test("no council is one that is off and may decide nothing: starting one asks, whatever it holds", () => {
	assert.deepEqual(councilChange(null, null), { verdict: "same", changes: [] });
	assert.equal(councilChange(undefined, null).verdict, "same");
	for (const council of [parse({}), parse({ mode: "advise" }), parse({ mode: "off" }), parse({ mode: "off", mandate: { classes: ["scope"] } })]) {
		assert.equal(councilChange(null, council).verdict, "asks", JSON.stringify(council));
		assert.equal(councilChange(council, null).verdict, "asks", "nothing of it is kept, its notes neither");
	}
	assert.equal(councilChange(parse({ mode: "off" }), parse({ mode: "off", mandate: { classes: ["scope"] } })).verdict, "asks", "a wider mandate asks though nothing runs on it yet");
});

test("a field, a word or a value this does not know asks, on either side, and so does leaving decide for anything but less", () => {
	const base = parse({});
	for (const [from, to] of [[base, { ...base, quorum: 2 }], [{ ...base, quorum: 3 }, base], [{ ...base, quorum: 2 }, { ...base, quorum: 3 }], [base, { ...base, mode: "auto" }], [{ ...base, mode: "auto" }, base], [base, { ...base, maxCostUsd: "free" }], [base, { ...base, maxCostUsd: undefined }], [base, { ...base, maxMinutes: 0 }], [base, { ...base, maxMinutes: "4" }],
		[base, { ...base, mandate: { ...base.mandate, floor: ["security"] } }], [base, { ...base, mandate: ["scope"] }], [base, { ...base, mandate: { classes: ["security"], gates: [] } }], [{ ...base, mandate: { classes: ["security"], gates: [] } }, base], [base, { ...base, mandate: { classes: "scope", gates: [] } }], [base, { ...base, constructor: 1 }], [base, "off"], [[], base]]) {
		assert.equal(councilChange(from, to).verdict, "asks", `${JSON.stringify(from)} to ${JSON.stringify(to)}`);
	}
	assert.equal(councilChange({ ...base, quorum: 2 }, { ...base, quorum: 2 }).verdict, "same");
	// Leaving decide for any other mode is narrower, and no way into it is (issue #1241).
	const others = COUNCIL_MODES.filter((mode) => mode !== "decide");
	for (const mode of others) assert.equal(councilChange({ ...base, mode: "decide" }, { ...base, mode }).verdict, "narrows");
	for (const mode of others) assert.equal(councilChange({ ...base, mode }, { ...base, mode: "decide" }).verdict, "asks");
	// Another spelling of the same amount is no change, and the same words in another order are the same mandate.
	assert.equal(councilChange({ ...base, dayUsd: "3" }, { ...base, dayUsd: "3.00" }).verdict, "same");
	assert.equal(councilChange(parse({ mandate: { classes: ["scope", "product"] } }), parse({ mandate: { classes: ["product", "scope"] } })).verdict, "same");
});
