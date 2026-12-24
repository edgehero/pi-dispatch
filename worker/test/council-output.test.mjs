// Issue #1240 (INT-COUNCIL-JOB): the votes as the worker reads them back. The container wrote the file, so only the bytes its
// signed line named are read, and only in the one shape the runner writes: a file that is nearly right is no votes.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { COUNCIL_OUTPUT_MAX_BYTES, readCouncilOutput } from "../src/council-output.mjs";
import { agreed, convention, hex, lookedAt, outputOf, oneClass, SET, setOutputOf } from "./helpers/council-fixtures.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const record = { asked: true, look: true, members: [{ role: "risk" }, { role: "cost" }], rounds: 2, request: { choices: ["per-key", "per-account"] } };
/** The file as a runner leaves it, with the digest its signed line carried. */
function left(value, { digest, link = false } = {}) {
	const dir = tempDir("pd-council-output-");
	const bytes = typeof value === "string" || Buffer.isBuffer(value) ? value : JSON.stringify(value);
	if (link) { writeFileSync(join(dir, "real.json"), bytes); symlinkSync(join(dir, "real.json"), join(dir, "council.json")); }
	else writeFileSync(join(dir, "council.json"), bytes);
	return { dir, digest: digest === undefined ? createHash("sha256").update(bytes).digest("hex") : digest, record };
}
const read = (value, options) => readCouncilOutput(left(value, options));
const good = () => outputOf(agreed());

test("a whole vote is read: the stop, the class, each vote without its reason, and the reasons apart", () => {
	const got = read(good());
	assert.deepEqual([got.stop, got.classed, got.votes.length], [null, convention(), 4]);
	assert.equal(Object.hasOwn(got.votes[0], "reason"), false);
	assert.deepEqual(got.reasons[2], { member: 0, round: 2, text: "Why 2." });
	for (const stop of ["unanswered", "time", "cost", "lost"]) assert.equal(read({ ...outputOf([["per-key"]]), stop })?.stop, stop, "what came in before it stopped is kept");
	assert.equal(read({ ...outputOf([]), stop: "lost", classed: null }).votes.length, 0);
	assert.equal(read(outputOf(agreed(), { earlier: 7 })).earlier, 7, "how many earlier decisions the members read");
});

test("what each member said the request is comes before every vote, whole and in order, or the file is nobody's (issue #1241)", () => {
	const two = () => lookedAt(2, { refers: 2, found: 1 });
	assert.deepEqual(read(outputOf(agreed(), { looks: two() })).looks, two());
	const at = (i, over) => { const looks = lookedAt(2); Object.assign(looks[i], over); return looks; };
	for (const [what, looks] of Object.entries({
		"one member's missing": lookedAt(1), "none at all": [], "one too many": lookedAt(3), "another order": lookedAt(2).reverse(), "the same member twice": at(1, { member: 0 }), "no list": {}, "nothing": null, "a word no contract knows": at(0, { act: "merge" }), "no act": at(0, { act: undefined }),
		"a language in words": at(0, { language: "English" }), "more found than named": at(0, { found: 1 }), "fewer than none": at(0, { refers: -1, found: -1 }), "a count in words": at(0, { refers: "1" }), "more than the runner allows": at(0, { refers: 21, found: 21 }), "a word of the request": at(0, { what: "the runbook" }), "a cost below nothing": at(0, { costMicros: -1 }),
	})) assert.equal(read(outputOf(agreed(), { looks })), null, what);
	// Ended before the votes, it keeps what it has, and a vote is never read behind half of them.
	assert.equal(read({ ...outputOf([], { looks: lookedAt(1) }), stop: "unanswered" }).looks.length, 1);
	assert.equal(read({ ...outputOf([["per-key"]], { looks: lookedAt(1) }), stop: "time" }), null);
	// A council that was not asked has none, and a file that says otherwise is not its own.
	const unasked = (value) => { const { dir, digest } = left(value); return readCouncilOutput({ dir, digest, record: { ...record, look: undefined } }); };
	assert.deepEqual(unasked(outputOf(agreed(), { looks: [] })).looks, []);
	assert.equal(unasked(outputOf(agreed())), null);
});

test("only the bytes the signed line named: no digest, another file's, a link, too large a file, no file", () => {
	assert.equal(read(good(), { digest: null }), null);
	assert.equal(read(good(), { digest: hex("x") }), null);
	assert.equal(read(good(), { digest: "x" }), null);
	assert.equal(read(good(), { link: true }), null);
	assert.equal(read(`${JSON.stringify(good())}${" ".repeat(COUNCIL_OUTPUT_MAX_BYTES)}`), null);
	assert.equal(readCouncilOutput({ dir: tempDir("pd-council-none-"), digest: hex("x"), record }), null);
	assert.equal(readCouncilOutput({ dir: undefined, digest: hex("x"), record }), null);
	const dir = tempDir("pd-council-dir-");
	mkdirSync(join(dir, "council.json"));
	assert.equal(readCouncilOutput({ dir, digest: hex("x"), record }), null);
	assert.equal(read("{"), null);
	const broken = Buffer.from(JSON.stringify(good()));
	broken[broken.indexOf("Why 0.")] = 0xff;
	assert.equal(read(broken), null, "not UTF-8");
});

test("a file outside the one shape is no votes at all, never a smaller council", () => {
	const vote = (i, over) => { const out = good(); Object.assign(out.votes[i], over); return out; };
	// Broken in the last text alone: two good answers do not carry the third.
	const both = (odd) => ({ ...convention(), issue: odd });
	const cases = {
		"another version": { ...good(), version: 2 },
		"an unknown field": { ...good(), winner: "per-key" },
		"a missing field": (({ classed: _classed, ...rest }) => rest)(good()),
		"an unknown stop": { ...good(), stop: "won" },
		"earlier decisions that are no number": { ...good(), earlier: "5" },
		"fewer than none of them": { ...good(), earlier: -1 },
		"a vote short with no stop": { ...good(), votes: good().votes.slice(0, 3) },
		"a vote too many": { ...good(), votes: [...good().votes, good().votes[0]] },
		"a member voting twice in a round": vote(1, { member: 0 }),
		"the second round first": vote(0, { round: 2 }),
		"a member nobody named": vote(0, { member: 5 }),
		"a choice the request has not": vote(0, { choice: "both" }),
		"a certainty that is no word": vote(0, { sure: "certain" }),
		"enough that is not yes or no": vote(0, { enough: "yes" }),
		"a flag that is not yes or no": vote(0, { flagged: null }),
		"no reason": vote(0, { reason: null }),
		"a reason past its bound": vote(0, { reason: "x".repeat(601) }),
		"a cost below nothing": vote(0, { costMicros: -1 }),
		"a vote with a field more": vote(0, { note: "x" }),
		"a flagged vote the runner went on past": vote(1, { flagged: true }),
		"a class no word knows": { ...good(), classed: both({ ...oneClass(), category: "easy" }) },
		"two classes of three": { ...good(), classed: { question: oneClass(), request: oneClass() } },
		"a class and nothing for another": { ...good(), classed: { ...convention(), request: null } },
		"a fourth class": { ...good(), classed: { ...convention(), more: oneClass() } },
		"the three as a list": { ...good(), classed: [oneClass(), oneClass(), oneClass()] },
		"one class on its own": { ...good(), classed: oneClass() },
		"a class that is not the likeliest": { ...good(), classed: both({ ...oneClass(), category: "security", confidence: oneClass().probabilities.security }) },
		"a class with a distribution that does not add up": { ...good(), classed: both({ ...oneClass(), probabilities: { ...oneClass().probabilities, security: 0.9 } }) },
		"a confidence that is not its probability": { ...good(), classed: both({ ...oneClass(), confidence: 0.99 }) },
		"a class missing a word": { ...good(), classed: both({ ...oneClass(), probabilities: { convention: 1 } }) },
	};
	for (const [what, value] of Object.entries(cases)) assert.equal(read(value), null, what);
	const text = JSON.stringify(good());
	for (const other of [text.replace('"stop":null', '"stop":"flagged","stop":null'), text.replace('"flagged":false', '"flagged":true,"flagged":false'), `${text} `, text.replace('"member":0', '"member":-0')]) assert.equal(read(other), null, "not as the runner writes it");
	assert.ok(read(outputOf([["person", { flagged: true }]], { stop: "flagged" })), "a flagged vote is the last one");
	assert.ok(read(vote(0, { reason: "\u{1F642}".repeat(600) })), "the bound is in characters");
	assert.ok(read(vote(0, { costMicros: null, ms: null })), "a cost nobody metered is said as none");
});

test("a set's votes are one row a question it was asked about, in order, and a flag ends them; anything else is nobody's (issue #1566)", () => {
	const questions = [...SET.map((q) => ({ key: q.key, choices: q.choices.map((c) => c.key), vote: true, asked: true })), { key: "who", choices: [], vote: false, asked: false }];
	const four = Array(4).fill(["per-key", "gradual", null]);
	const of = (value) => { const { dir, digest } = left(value); return readCouncilOutput({ dir, digest, record: { ...record, questions, request: { choices: [] } } }); };
	const whole = () => setOutputOf(four, [...SET, { key: "who" }]);
	const got = of(whole());
	assert.deepEqual([got.votes.length, got.questions.map((q) => q.votes?.map((v) => v.choice) ?? null), got.reasons.length], [4, [Array(4).fill("per-key"), Array(4).fill("gradual"), null], 8]);
	const after = (change) => { const out = whole(); change(out); return of(out); };
	for (const [what, change] of Object.entries({
		"two questions in another order": (out) => out.votes[1].questions.reverse(),
		"one question twice": (out) => { out.votes[0].questions[1].key = "limit"; out.votes[0].questions[1].choice = "per-key"; },
		"one left out": (out) => out.votes[3].questions.pop(),
		"a vote on one nobody was asked about": (out) => out.votes[0].questions.push({ ...out.votes[0].questions[0], key: "who" }),
		"a choice of the question beside it": (out) => { out.votes[0].questions[0].choice = "gradual"; },
		"looks in another order": (out) => out.looks[0].questions.reverse(),
		"a class too few": (out) => out.classed.pop(),
		"a flag before the last vote": (out) => { out.votes[1].flagged = true; out.stop = "cost"; },
		"a flag that ended nothing": (out) => { out.votes[3].flagged = true; },
		"the version of a single request": (out) => { out.version = 1; },
	})) assert.equal(after(change), null, what);
	assert.equal(after((out) => { out.votes.length = 2; out.votes[1].flagged = true; out.stop = "flagged"; }).votes[1].flagged, true);
	assert.equal(read(whole()), null, "nor is a set's file the votes of a single request");
});
