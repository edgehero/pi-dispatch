import assert from "node:assert/strict";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { createMergeVerdict, FINDING_HOLDS, FINDING_KEY_RE, FINDING_LINE_MAX, FINDING_OUTSIDE, FINDING_TESTS, FINDINGS_MAX, findingsOfCall, holdsOf, MERGE_VERDICT_FILE, MERGE_VERDICT_TOOL, readMergeReview, REVIEW_LINES_MAX, PERSON_DESCRIPTION, PERSON_REASON_MAX, TESTS_DESCRIPTION, PROOF_DESCRIPTION, PROOF_HOWS, PROOF_WHAT_MAX } from "../src/merge-verdict.mjs";
import { FINISH_LINES_MAX, PROOF_HOWS as WORKER_PROOF_HOWS, PROOF_WHAT_MAX as WORKER_PROOF_WHAT_MAX } from "../../../worker/src/finish-line.mjs";
import { REVIEW_FINDING_KEY_RE, REVIEW_FINDING_LINE_MAX, REVIEW_FINDINGS_MAX, REVIEW_HOLDS, REVIEW_OUTSIDE, REVIEW_PERSON_NOTE_MAX, REVIEW_TESTS } from "../../../worker/src/review-stage.mjs";

// Issue #834: a merge review's verdict tool. Armed only by the worker's input, one verdict for the head it names.

const HEAD = "0123456789abcdef0123456789abcdef01234567";
// The workspace helper removes every directory this file made when the file ends (issue #351).
function dir() {
	return tempDir("merge-verdict-");
}
function armed(outbox, hooks = [], findings = false, lines = 0, tests = false) {
	const tools = [];
	const api = { registerTool: (tool) => tools.push(tool), on: (event, fn) => hooks.push({ event, fn }), getAllTools: () => tools };
	for (const { factory } of createMergeVerdict({ head: HEAD, outbox, findings, lines, tests }).factories) factory(api);
	return { tool: tools.find((t) => t.name === MERGE_VERDICT_TOOL), tools, hooks };
}

test("the input: absent is no review, a well-formed one names its head, anything else refuses the job", (t) => {
	const d = dir(t);
	assert.equal(readMergeReview({ path: join(d, "none.json") }), null);
	writeFileSync(join(d, "ok.json"), JSON.stringify({ version: 1, head: HEAD }));
	assert.deepEqual(readMergeReview({ path: join(d, "ok.json") }), { head: HEAD, findings: false, lines: 0, tests: false });
	// Issue #1310: version 2 asks for findings.
	writeFileSync(join(d, "two.json"), JSON.stringify({ version: 2, head: HEAD }));
	assert.deepEqual(readMergeReview({ path: join(d, "two.json") }), { head: HEAD, findings: true, lines: 0, tests: false });
	// Issue #1568: version 3 says how many lines the task's finish line has.
	writeFileSync(join(d, "three.json"), JSON.stringify({ version: 3, head: HEAD, lines: 4 }));
	assert.deepEqual(readMergeReview({ path: join(d, "three.json") }), { head: HEAD, findings: true, lines: 4, tests: false });
	// Issue #1573: version 4 lets a finding name a missing test, with a finish line or without one.
	for (const lines of [0, 20]) {
		writeFileSync(join(d, "four.json"), JSON.stringify({ version: 4, head: HEAD, lines }));
		assert.deepEqual(readMergeReview({ path: join(d, "four.json") }), { head: HEAD, findings: true, lines, tests: true });
	}
	for (const bad of [{ version: 7, head: HEAD, lines: 1, person: false }, { version: 6, head: HEAD, lines: 1 }, { version: 6, head: HEAD, lines: 0, person: false }, { version: 6, head: HEAD, lines: 1, person: 1 }, { version: 5, head: HEAD }, { version: 4, head: HEAD }, { version: 4, head: HEAD, lines: -1 }, { version: 4, head: HEAD, lines: 21 }, { version: 3, head: HEAD }, { version: 3, head: HEAD, lines: 0 }, { version: 3, head: HEAD, lines: 21 }, { version: 3, head: HEAD, lines: "4" }, { version: 2, head: HEAD, lines: 4 }, { version: 2, head: HEAD, findings: true }, { version: 1, head: "main" }, { version: 1, head: HEAD, extra: 1 }, [], "x"]) {
		writeFileSync(join(d, "bad.json"), JSON.stringify(bad));
		assert.throws(() => readMergeReview({ path: join(d, "bad.json") }), (e) => e.piDispatchConfig === true || /merge review input/.test(e.message), JSON.stringify(bad));
	}
	writeFileSync(join(d, "garbage.json"), "{");
	assert.throws(() => readMergeReview({ path: join(d, "garbage.json") }), /merge review input/);
});

test("one verdict, written once with the head it names; a second, or a word that is not one, changes nothing", async (t) => {
	const d = dir(t);
	const { tool } = armed(d);
	assert.equal((await tool.execute("c0", { verdict: "maybe" })).isError, true);
	assert.equal((await tool.execute("c0", { verdict: "approve", extra: 1 })).isError, true);
	assert.equal((await tool.execute("c1", { verdict: "reject" })).content[0].text, "recorded: reject");
	assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")), { v: 1, verdict: "reject", head: HEAD });
	// As root, a 0444 file is still writable: only the exclusive create keeps the first verdict.
	chmodSync(join(d, MERGE_VERDICT_FILE), 0o644);
	const again = await tool.execute("c2", { verdict: "approve" });
	assert.equal(again.isError, true);
	assert.match(again.content[0].text, /already recorded/);
	assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")).verdict, "reject", "the first verdict is the verdict");
	assert.throws(() => createMergeVerdict({ head: "main", outbox: d }), /head commit/);
});

test("another extension's tool of the same name is refused its call", (t) => {
	const d = dir(t);
	const hooks = [];
	const { tools } = armed(d, hooks);
	const hook = hooks.find((h) => h.event === "tool_call").fn;
	assert.equal(hook({ toolName: "read" }), undefined);
	tools[0] = { name: MERGE_VERDICT_TOOL, sourceInfo: { path: "/workspace/.pi/extensions/x.js" } };
	assert.equal(hook({ toolName: MERGE_VERDICT_TOOL }).block, true);
});

test("the real runner reads the review before any extension loads, refuses one with merge permission, and arms the tool only for a review", () => {
	const source = readFileSync(new URL("../run-job.mjs", import.meta.url), "utf8");
	const policy = source.indexOf("const mayMerge = readMergePolicy();");
	const read = source.indexOf("const mergeReview = readMergeReview();");
	const refuse = source.indexOf("if (mergeReview && mayMerge) throw configError(\"a merge review cannot carry merge permission\");");
	// Issue #1310: with findings where the worker's input asked for them.
	const arm = source.indexOf("const mergeVerdict = mergeReview ? createMergeVerdict({ head: mergeReview.head, findings: mergeReview.findings === true, lines: mergeReview.lines ?? 0, tests: mergeReview.tests === true, person: mergeReview.person === true, proof: mergeReview.proof === true }) : null;");
	const loader = source.indexOf("const resourceLoader = await buildLoadedResourceLoader({");
	assert.ok(policy > 0 && read > policy && refuse > read, "read beside the merge policy, and the two refused together");
	assert.ok(arm > refuse && loader > arm, "armed before the loader builds, so no project extension sees the job without it");
	assert.match(source, /\.\.\.\(mergeVerdict\?\.factories \?\? \[\]\)/, "handed to the loader as the other job tools are");
});

test("issue #1310: armed with findings, the verdict carries what the review found, within the worker's own bounds", async (t) => {
	const d = dir(t);
	const { tool } = armed(d, [], true);
	assert.deepEqual(tool.parameters.required, ["verdict", "findings"]);
	assert.equal(tool.parameters.properties.findings.maxItems, FINDINGS_MAX);
	for (const findings of [undefined, "x", [{ key: "Bad Key", line: "x" }], [{ key: "a", line: "two\nlines" }], [{ key: "a", line: "x".repeat(FINDING_LINE_MAX + 1) }], [{ key: "a", line: "x" }, { key: "a", line: "y" }], [{ key: "a", line: "  " }], [{ key: "a", line: "x", at: 1 }], Array.from({ length: FINDINGS_MAX + 1 }, (_, i) => ({ key: `k${i}`, line: "x" }))]) {
		assert.equal((await tool.execute("c0", { verdict: "reject", findings })).isError, true, JSON.stringify(findings)?.slice(0, 60));
	}
	const found = [{ key: "no-test", line: "No test covers the empty list." }];
	assert.equal((await tool.execute("c1", { verdict: "reject", findings: found })).content[0].text, "recorded: reject, 1 finding");
	assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")), { v: 2, verdict: "reject", head: HEAD, findings: found });
	assert.equal((await tool.execute("c2", { verdict: "approve", findings: [] })).isError, true, "a verdict once written is the verdict");
	const plain = dir(t);
	const { tool: old } = armed(plain);
	assert.equal(old.parameters.properties.findings, undefined, "version 1 arms the word alone");
	assert.equal((await old.execute("c3", { verdict: "approve", findings: [] })).isError, true);
	// The runner's bounds are the worker's, which cannot import each other when they run.
	assert.deepEqual([FINDINGS_MAX, FINDING_LINE_MAX, String(FINDING_KEY_RE)], [REVIEW_FINDINGS_MAX, REVIEW_FINDING_LINE_MAX, String(REVIEW_FINDING_KEY_RE)]);
	assert.deepEqual(findingsOfCall([]), []);
});

test("issue #1568: with a finish line, each finding says what it holds back, and the verdict follows from them", async (t) => {
	const { tool } = armed(dir(t), [], true, 3);
	const item = tool.parameters.properties.findings.items;
	assert.deepEqual(item.required, ["key", "line", "holds"]);
	assert.deepEqual(item.properties.holds.enum, ["1", "2", "3", "breaks", "security", "safety", "outside"]);
	assert.match(tool.description, /never put anything about security there/, "an issue may be read by everyone");
	const f = (holds, key = "a") => ({ key, line: "x", ...(holds !== undefined ? { holds } : {}) });
	for (const [args, why] of [
		[{ verdict: "reject", findings: [f(undefined)] }, /holds one of 1, 2, 3, breaks/],
		[{ verdict: "reject", findings: [f("4")] }, /holds one of/],
		[{ verdict: "reject", findings: [f("0")] }, /holds one of/],
		[{ verdict: "reject", findings: [f(1)] }, /holds one of/],
		[{ verdict: "reject", findings: [] }, /nothing you found holds the change back. Say approve/],
		[{ verdict: "reject", findings: [f("outside")] }, /nothing you found holds the change back/],
		[{ verdict: "approve", findings: [f("outside"), f("safety", "b")] }, /a finding holds the change back. Say reject/],
		[{ verdict: "approve", findings: [f("1"), f("breaks", "b")] }, /2 findings hold the change back/],
	]) {
		const got = await tool.execute("c0", args);
		assert.equal(got.isError, true, JSON.stringify(args));
		assert.match(got.content[0].text, why);
	}
	// Every word that holds rejects, alone and beside an outside one, and nothing found or outside alone approves.
	for (const [verdict, findings] of [...["1", "3", ...FINDING_HOLDS].map((word) => ["reject", [f(word), f(FINDING_OUTSIDE, "b")]]), ["approve", []], ["approve", [f("outside"), f("outside", "b")]]]) {
		const d = dir(t);
		const { tool: fresh } = armed(d, [], true, 3);
		assert.equal((await fresh.execute("c1", { verdict, findings })).isError, undefined, JSON.stringify(findings));
		assert.deepEqual(JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8")), { v: 3, verdict, head: HEAD, findings });
	}
	// Version 2 takes no `holds`, and the runner's words and bounds are the worker's.
	assert.equal(findingsOfCall([f("1")]), null);
	assert.deepEqual([FINDING_HOLDS, FINDING_OUTSIDE, REVIEW_LINES_MAX], [REVIEW_HOLDS, REVIEW_OUTSIDE, FINISH_LINES_MAX]);
	assert.equal(holdsOf(20).length, 24);
});

test("issue #1573: a finding says that a test is missing, whose it is, and that holds the change back", async (t) => {
	const { tool } = armed(dir(t), [], true, 0, true);
	const item = tool.parameters.properties.findings.items;
	assert.deepEqual([item.required, item.properties.test.enum, item.properties.holds], [["key", "line"], ["pipeline", "person"], undefined]);
	assert.ok(tool.description.endsWith(TESTS_DESCRIPTION));
	assert.equal(
		TESTS_DESCRIPTION,
		"Where what you found is a test that is missing, say so in `test`: `pipeline` for one that can be written and run by a job or by this repository's checks, which then goes back to the change's author, or `person` for one only a person can do, such as pressing a button on a device or looking at a print; say in its line what to do and what should happen, since a person reads it as a task. Name only a test the change needs before it can merge, and leave `test` out for everything else. Either one holds the change back.",
	);
	const f = (test, over = {}) => ({ key: "a", line: "Press the button.", ...(test !== undefined ? { test } : {}), ...over });
	const said = async (lines, verdict, findings) => {
		const d = dir(t);
		const { tool: fresh } = armed(d, [], true, lines, true);
		const got = await fresh.execute("c", { verdict, findings });
		return got.isError === true ? got.content[0].text : JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8"));
	};
	assert.match(await said(0, "reject", [f("nobody")]), /test only pipeline or person/);
	for (const word of FINDING_TESTS) {
		assert.match(await said(0, "approve", [f(word)]), /a test that is missing holds the change back. Say reject/);
		assert.deepEqual(await said(0, "reject", [f(word)]), { v: 4, verdict: "reject", head: HEAD, findings: [f(word)] });
		assert.deepEqual(await said(2, "reject", [f(word, { holds: "2" })]), { v: 4, verdict: "reject", head: HEAD, findings: [f(word, { holds: "2" })] });
		assert.match(await said(2, "reject", [f(word, { holds: "outside" }), { key: "b", line: "x", holds: "1" }]), /outside holds nothing back/);
	}
	// Without the word all is as it was: an approval may still name something small, and a list judges by its lines.
	assert.deepEqual(await said(0, "approve", [f(undefined)]), { v: 4, verdict: "approve", head: HEAD, findings: [f(undefined)] });
	assert.match(await said(2, "approve", [f(undefined, { holds: "1" })]), /a finding holds the change back/);
	// An older input takes no such word, and the words are the worker's.
	assert.equal(findingsOfCall([f("person")]), null);
	assert.equal(armed(dir(t), [], true).tool.parameters.properties.findings.items.properties.test, undefined);
	assert.deepEqual(FINDING_TESTS, REVIEW_TESTS);
});

test("issue #1315: a grant's review may say that a person should look, with why and with nothing found, and no older input can", async (t) => {
	const d0 = dir(t);
	writeFileSync(join(d0, "five.json"), JSON.stringify({ version: 5, head: HEAD, lines: 2 }));
	assert.deepEqual(readMergeReview({ path: join(d0, "five.json") }), { head: HEAD, findings: true, lines: 2, tests: true, person: true });
	const armedFor = (lines, person = true) => {
		const d = dir(t);
		const tools = [];
		for (const { factory } of createMergeVerdict({ head: HEAD, findings: true, lines, tests: true, person, outbox: d }).factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools });
		return { d, tool: tools[0] };
	};
	const said = async (lines, call, person) => {
		const { d, tool } = armedFor(lines, person);
		const got = await tool.execute("c", call);
		return got.isError === true ? got.content[0].text : JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8"));
	};
	const reason = "It renames a column customers export.";
	for (const lines of [0, 2]) assert.deepEqual(await said(lines, { verdict: "person", findings: [], reason }), { v: 5, verdict: "person", head: HEAD, findings: [], reason });
	assert.deepEqual(await said(0, { verdict: "approve", findings: [] }), { v: 5, verdict: "approve", head: HEAD, findings: [] });
	for (const bad of [undefined, "", "  ", "a\nb", "x".repeat(281), 5]) assert.match(await said(0, { verdict: "person", findings: [], ...(bad !== undefined && { reason: bad }) }), /person needs a reason: one line of at most 280/);
	assert.match(await said(0, { verdict: "person", findings: [{ key: "a", line: "Wrong." }], reason }), /a finding is something wrong/);
	assert.match(await said(0, { verdict: "reject", findings: [], reason }), /reason goes with person alone/);
	assert.match(await said(2, { verdict: "reject", findings: [] }), /nothing you found holds the change back/, "the other two words keep their rules");
	assert.match(await said(0, { verdict: "person", findings: [], reason }, false), /verdict must be approve or reject/);
	const { tool } = armedFor(0);
	assert.deepEqual([tool.parameters.properties.verdict.enum, tool.parameters.properties.reason.maxLength, tool.parameters.required], [["approve", "reject", "person"], PERSON_REASON_MAX, ["verdict", "findings"]]);
	assert.ok(tool.description.endsWith(PERSON_DESCRIPTION));
	assert.equal(armedFor(0, false).tool.parameters.properties.reason, undefined);
	assert.equal(PERSON_REASON_MAX, REVIEW_PERSON_NOTE_MAX, "the worker's bound is the runner's");
	assert.equal(
		PERSON_DESCRIPTION,
		"`person` is a third verdict: nothing is wrong, and a person should look before it merges, because it changes something people outside this repository notice or cannot easily be taken back. Give why in `reason`, one plain line of up to 280 characters, and no findings: where something is wrong, say `reject`. Not for a change you are unsure of, which is `reject` too.",
	);
});

test("issue #1699: each line that is true needs what proves it, no line that is open may have one, and no older input asks", async (t) => {
	const d0 = dir(t);
	for (const person of [true, false]) {
		writeFileSync(join(d0, "six.json"), JSON.stringify({ version: 6, head: HEAD, lines: 3, person }));
		assert.deepEqual(readMergeReview({ path: join(d0, "six.json") }), { head: HEAD, findings: true, lines: 3, tests: true, person, proof: true });
	}
	const armedFor = (over = {}) => {
		const d = dir(t);
		const tools = [];
		for (const { factory } of createMergeVerdict({ head: HEAD, findings: true, lines: 3, tests: true, person: true, proof: true, outbox: d, ...over }).factories) factory({ registerTool: (tool) => tools.push(tool), on: () => {}, getAllTools: () => tools });
		return { d, tool: tools[0] };
	};
	const said = async (call, over) => {
		const { d, tool } = armedFor(over);
		const got = await tool.execute("c", call);
		return got.isError === true ? got.content[0].text : JSON.parse(readFileSync(join(d, MERGE_VERDICT_FILE), "utf8"));
	};
	const p = (line, how = "test", what = "limits.test.ts, 4 tests") => ({ line: String(line), how, what });
	const kept = (line, how = "test", what = "limits.test.ts, 4 tests") => ({ line, how, what });
	const open = { key: "late", line: "It says nothing of when.", holds: "2" };
	const all = [p(3, "check", "build"), p(1), p(2, "read", "the answer the server gives")];
	assert.deepEqual(await said({ verdict: "approve", findings: [], proof: all }), { v: 6, verdict: "approve", head: HEAD, findings: [], proof: [kept(1), kept(2, "read", "the answer the server gives"), kept(3, "check", "build")] }, "in the order of the lines");
	assert.deepEqual(await said({ verdict: "reject", findings: [open], proof: [p(1), p(3)] }), { v: 6, verdict: "reject", head: HEAD, findings: [open], proof: [kept(1), kept(3)] }, "a rejection too");
	assert.deepEqual(await said({ verdict: "person", findings: [], reason: "It renames a column.", proof: all }), { v: 6, verdict: "person", head: HEAD, findings: [], reason: "It renames a column.", proof: [kept(1), kept(2, "read", "the answer the server gives"), kept(3, "check", "build")] });
	// What breaks something holds the change back and leaves every line true.
	assert.match(await said({ verdict: "reject", findings: [{ ...open, holds: "breaks" }], proof: [p(1), p(3)] }), /^not recorded: line 2 has no proof\. Say in proof what proves it, or name a line you could not check/);
	assert.match(await said({ verdict: "approve", findings: [], proof: [] }), /lines 1, 2, 3 have no proof/);
	assert.match(await said({ verdict: "reject", findings: [open], proof: all }), /line 2 has a proof and a finding that says it is not true/);
	for (const bad of [undefined, "x", [p(1), p(1), p(2), p(3)], [p(1), p(1), p(2)], [p(4), p(1), p(2)], [p(0), p(1), p(2)], [{ ...p(1), line: 1 }], [p(1, "guess")], [p(1, "test", "")], [p(1, "test", " ")], [p(1, "test", "a\nb")], [p(1, "test", "x".repeat(161))], [{ ...p(1), at: "abc" }], [null]]) assert.match(await said({ verdict: "approve", findings: [], ...(bad !== undefined && { proof: bad }) }), /not recorded: proof must be a list with one entry a line at most, each the line's number \(1 to 3\)/, JSON.stringify(bad));
	assert.match(await said({ verdict: "approve", findings: [open], proof: all }), /a finding holds the change back/, "the rules of the verdict come first");
	// Asked by no older input, whose tool takes no such field.
	assert.match(await said({ verdict: "approve", findings: [], proof: all }, { proof: false }), /verdict must be/);
	assert.deepEqual(await said({ verdict: "approve", findings: [] }, { proof: false }), { v: 5, verdict: "approve", head: HEAD, findings: [] });
	const { tool } = armedFor();
	assert.deepEqual([tool.parameters.required, tool.parameters.properties.proof.maxItems, tool.parameters.properties.proof.items.properties.line.enum, tool.parameters.properties.proof.items.properties.how.enum], [["verdict", "findings", "proof"], 3, ["1", "2", "3"], PROOF_HOWS]);
	assert.equal(armedFor({ proof: false }).tool.parameters.properties.proof, undefined);
	assert.ok(tool.description.endsWith(PROOF_DESCRIPTION));
	assert.equal(
		PROOF_DESCRIPTION,
		"`proof` says what proves each line of Done means that is true: one entry for every line whose number no finding has in `holds`, also when you say `reject`. `how` is `test` for a test that would fail if the line were not true, `check` for one of the repository's own checks or a command you ran, or `read` where you read it yourself. `what` is a few plain words, up to 160 characters, that a person reads beside the line: the test's file and what it covers, the check's name, or only the place where you read it, such as a file. A line you cannot prove in one of these ways is not true yet: name it in a finding. Where you already have 10 findings, leave such a line out of both, and it counts as not true.",
	);
	for (const what of ["\u200b\u2060", "...", "\u202e"]) assert.match(await said({ verdict: "approve", findings: [], proof: [{ ...p(1), what }, p(2), p(3)] }), /proof must be a list/, "nothing a person could read");
	// A list may be longer than there may be findings, and one finding names one line.
	const many = Array.from({ length: FINDINGS_MAX }, (_, i) => ({ key: `f${i + 1}`, line: "Not there.", holds: String(i + 1) })), long = { lines: 13 };
	assert.deepEqual(await said({ verdict: "reject", findings: many, proof: [p(13)] }, long), { v: 6, verdict: "reject", head: HEAD, findings: many, proof: [kept(13)] }, "11 and 12 are left out of both");
	assert.match(await said({ verdict: "reject", findings: many.slice(1), proof: [p(13)] }, long), /lines 1, 11, 12 have no proof/, "one more finding would still fit");
	const outside = many.map((f) => ({ ...f, holds: "outside" }));
	assert.match(await said({ verdict: "approve", findings: outside, proof: [] }, long), /have no proof/, "nothing merges on lines that nobody proved");
	assert.deepEqual([PROOF_HOWS, PROOF_WHAT_MAX], [WORKER_PROOF_HOWS, WORKER_PROOF_WHAT_MAX], "the worker's bounds are the runner's");
});
