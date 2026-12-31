import assert from "node:assert/strict";
import { test } from "node:test";
import { FOUND_MAX, finishDigest, finishOf, finishText, finishWith } from "../src/finish-line.mjs";
import { foundBody, foundTitle, leftBody, makeFoundIssues } from "../src/found-issues.mjs";
import { makeWorkReviewNote, workFindingsOf } from "../src/work-record.mjs";

/** Issue #1568 (REQ-FINISH-LINE): what a review found beside a task's finish line becomes an issue of its own, at most once each. */

const AT = Date.parse("2026-12-23T10:00:00Z");
const HEAD = "a".repeat(40);
const ITEM = "github:acme/api#131";
const SUBJECT = { kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, stage: true };
const LIST = { lines: ["A key gets 60 exports a minute", "The answer says when to try again"], by: "issue", at: AT, found: [] };
const outside = (key, line = `About ${key}.`) => ({ key, line });

function harness({ start = LIST, makeItem = null, error = null, of = ITEM } = {}) {
	const state = { finish: start, made: [], logged: [], writes: [] };
	// As the work store's: written only through what a reader makes of the text.
	const store = {
		changeFinish: async (item, change) => {
			assert.equal(item, of);
			if (error) return { error };
			const next = change(state.finish);
			if (next !== state.finish) { state.finish = finishOf(finishText(next)); state.writes.push(state.finish.found.map((f) => f.state).join()); }
			return { finish: state.finish };
		},
	};
	let number = 140;
	const found = makeFoundIssues({ store, now: () => AT, log: (event, fields) => state.logged.push([event, fields]), makeItem: async (member, fields) => {
		state.made.push({ member, ...fields, during: state.finish.found.map((f) => f.state).join() });
		return makeItem === null ? { number: ++number } : makeItem(state.made.length);
	} });
	const after = (over = {}) => found.after({ subject: SUBJECT, head: HEAD, pullRequest: 140, verdict: "approve", runId: "gh-review-1", at: AT, judged: { digest: finishDigest(LIST), holds: {}, outside: [] }, ...over });
	return { state, after, left: found.left };
}

test("each is written down first, asked of the forge once, and links its issue; the review's lines are marked", async () => {
	const { state, after } = harness();
	await after({ verdict: "reject", judged: { digest: finishDigest(LIST), holds: { late: "2", worse: "breaks" }, outside: [outside("a"), outside("b")] } });
	assert.deepEqual(state.finish.judged, { runId: "gh-review-1", head: HEAD, verdict: "reject", at: AT, open: [2] });
	assert.deepEqual(state.made.map((m) => [m.member, m.title, m.during]), [["github:acme/api", "About a", "making"], ["github:acme/api", "About b", "made,making"]]);
	assert.deepEqual(state.finish.found.map((f) => [f.key, f.state, f.ref]), [["a", "made", "github:acme/api#141"], ["b", "made", "github:acme/api#142"]]);
	assert.deepEqual(state.logged, [["review_found_issues", { made: 2 }]], "counts, and no words");
	// The next round finds the first again, and another.
	await after({ runId: "gh-review-2", at: AT + 1, judged: { digest: finishDigest(LIST), holds: {}, outside: [outside("a", "Said otherwise."), outside("c")] } });
	assert.deepEqual(state.made.map((m) => m.title), ["About a", "About b", "About c"]);
	assert.deepEqual(state.finish.judged.open, []);
});

test("issue #1699: what proves the lines is kept with them, and goes on where a later commit is the same change", async () => {
	const { state, after } = harness();
	const proof = [{ line: 1, how: "test", what: "limits.test.ts" }, { line: 2, how: "read", what: "the answer" }];
	await after({ judged: { digest: finishDigest(LIST), holds: {}, outside: [], proof } });
	assert.deepEqual(state.finish.judged, { runId: "gh-review-1", head: HEAD, verdict: "approve", at: AT, open: [], proof });
	await after({ head: "b".repeat(40), runId: "gh-review-2", at: AT + 1, judged: { digest: finishDigest(LIST), holds: {}, outside: [], same: HEAD } });
	assert.deepEqual([state.finish.judged.head, state.finish.judged.proof, state.finish.judged.proofHead], ["b".repeat(40), proof, HEAD]);
	await after({ head: "c".repeat(40), runId: "gh-review-3", verdict: "reject", at: AT + 2, judged: { digest: finishDigest(LIST), holds: { late: "1" }, bare: [2], outside: [], proof: [] } });
	assert.deepEqual(state.finish.judged.open, [1, 2], "a line it neither named nor proved is open too");
});

test("a person's tests left open are two by their lines, whatever key the reviewer gave them", async () => {
	const { state, left } = harness();
	const key = "k".repeat(40);
	const tests = ["Print one label.", "Press the button.", "Print one label."].map((line) => ({ key, line, test: true }));
	await left({ item: ITEM, kind: "github", repo: "acme/api", pullRequest: 140, runId: "gh-review-1", findings: tests });
	assert.deepEqual(state.finish.found.map((f) => [f.key, f.line, f.state]), [[key, "Print one label.", "made"], [`${"k".repeat(36)}-2`, "Press the button.", "made"]]);
});

test("a refusal and an answer that does not say are kept as what they are, and neither is asked again", async () => {
	const failing = (status) => () => { throw Object.assign(new Error("no"), status === null ? {} : { status }); };
	for (const [makeItem, want] of [[failing(403), { state: "refused", status: 403 }], [failing(502), { state: "unknown", status: 502 }], [failing(null), { state: "unknown" }], [() => ({}), { state: "unknown" }]]) {
		const { state, after } = harness({ makeItem });
		const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
		await after({ judged });
		await after({ judged, runId: "gh-review-2", at: AT + 1 });
		const { state: was, status } = state.finish.found[0];
		assert.deepEqual({ state: was, ...(status !== undefined ? { status } : {}) }, want);
		assert.equal(state.made.length, 1);
	}
});

test("a task with no list keeps them beside an empty one, which a run, the issue or a person may still write", async () => {
	const { state, after } = harness({ start: null });
	await after({ judged: { digest: null, holds: {}, outside: [outside("a")] } });
	assert.deepEqual([state.finish.lines, state.finish.judged, state.finish.found.map((f) => [f.key, f.state])], [[], undefined, [["a", "made"]]]);
	for (const by of ["pi", "issue", "person"]) assert.deepEqual([finishWith(state.finish, { lines: ["One"], by, at: AT }).lines, finishWith(state.finish, { lines: ["One"], by, at: AT }).found.length], [["One"], 1], by);
});

test("what a review left open on a change a person merges as it is becomes issues too, and says so", async () => {
	const { state, left } = harness();
	await left({ item: ITEM, kind: "github", repo: "acme/api", pullRequest: 140, runId: "gh-review-3", findings: [outside("a"), outside("b")] });
	await left({ item: ITEM, kind: "github", repo: "acme/api", pullRequest: 140, runId: "gh-review-3", findings: [outside("a"), outside("b")] });
	assert.deepEqual(state.made.map((m) => [m.member, m.title]), [["github:acme/api", "About a"], ["github:acme/api", "About b"]], "once each, however often a look comes back to it");
	assert.equal(state.made[0].body, leftBody({ line: "About a.", task: "#131", change: "#140" }));
	assert.match(state.made[0].body, /^The review of #140 found this while pi worked on #131, and a person chose to merge that change as it is\.\n/);
	const down = harness({ error: "ECONNRESET" });
	await assert.rejects(down.left({ item: ITEM, kind: "github", repo: "acme/api", pullRequest: 140, runId: "r", findings: [outside("a")] }), "whoever asked comes back to it");
	assert.equal(down.state.made.length, 0);
});

test("no verdict, no item, a full list and a store that fails ask the forge for nothing", async () => {
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const full = { ...LIST, found: Array.from({ length: FOUND_MAX }, (_, i) => ({ key: `k${i}`, line: "x", runId: "g", at: AT, state: "unknown" })) };
	for (const [options, over] of [[{}, { verdict: null }], [{}, { subject: { ...SUBJECT, target: null } }], [{}, { judged: null }], [{ start: full }, {}]]) {
		const { state, after } = harness(options);
		await after({ judged, ...over });
		assert.equal(state.made.length, 0, JSON.stringify([Object.keys(options), over]));
	}
	const down = harness({ error: "ECONNRESET" });
	await down.after({ judged });
	assert.deepEqual([down.state.made.length, down.state.logged], [0, [["review_found_unwritten", { reason: "ECONNRESET" }]]]);
});

test("lines a person changed while the review ran are marked by nothing, and what it found beside the old ones is still an issue", async () => {
	const { state, after } = harness({ start: { ...LIST, lines: ["Another line"], by: "person" } });
	await after({ judged: { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] } });
	assert.equal(state.finish.judged, undefined);
	assert.equal(state.finish.found[0].state, "made");
});

test("the issue says where it was found in pi-dispatch's words, and nothing the review wrote calls a person or closes anything", () => {
	assert.equal(foundTitle("Exports of an expired key count too."), "Exports of an expired key count too");
	const long = foundTitle(`${"word ".repeat(60)}end`);
	assert.ok([...long].length <= 120 && long.endsWith("word…"), long);
	assert.equal([...foundTitle("x".repeat(300))].length, 120);
	const body = foundBody({ line: "Fixes #1, @ada ```", task: "#131", change: "#140" });
	assert.match(body, /^The review of #140 found this while pi worked on #131\. It is beside what that task is done by/);
	assert.match(body, /\n````text\nFixes #1, @ada ```\n````\n/, "fenced past its own fence");
	assert.doesNotMatch(body.replace(/````text[\s\S]*````/, ""), /[Ff]ixes|@/);
	assert.match(foundBody({ line: "x", task: null, change: "#140" }), /^The review of #140 found this\. It is beside/, "a change that a time started, and no issue asked for");
});

test("on GitLab and Azure a change is named as the forge names it, and the issue is the same project's", async () => {
	for (const [kind, repo, mark, of] of [["gitlab", "acme/platform/api", "!", "gitlab:acme/platform/api#131"], ["azure", "acme/shop/api", "!", "azure:acme/shop/api#131"], ["forgejo", "acme/api", "#", "forgejo:acme/api#131"]]) {
		const { state, after } = harness({ of });
		await after({ subject: { ...SUBJECT, kind, repo }, judged: { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] } });
		assert.equal(state.made[0].member, `${kind}:${repo}`);
		assert.match(state.made[0].body, new RegExp(`review of ${mark}140 found`));
		assert.equal(state.finish.found[0].state, "made", kind);
	}
});

test("the review's note keeps for what each finding holds, under the issue the pull request is of", async () => {
	const kept = [];
	const store = { aliasOf: async () => ITEM, noteFindings: async (item, entry) => { kept.push([item, entry.holds, ...("bare" in entry ? [entry.bare] : [])]); return "ok"; }, update: async () => "ok" };
	const note = makeWorkReviewNote({ store });
	const seen = { subject: { ...SUBJECT, runId: "gh-1" }, head: HEAD, pullRequest: 140, verdict: "reject", findings: [{ key: "late", line: "x" }], runId: "gh-review-1", at: AT };
	await note({ ...seen, judged: { digest: "d", holds: { late: "2" }, outside: [outside("a")] } });
	await note(seen);
	await note({ ...seen, judged: { digest: "d", holds: { late: "2" }, outside: [], bare: [3] } });
	assert.deepEqual(kept, [[ITEM, { late: "2" }], [ITEM, undefined], [ITEM, { late: "2" }, [3]]], "and the lines it had no room to name (issue #1699)");
	const read = (bare) => workFindingsOf(JSON.stringify({ v: 1, reviews: [{ runId: "r", head: HEAD, at: AT, findings: [], bare }] }))[0].bare;
	assert.deepEqual([read([3, 3, 12]), read([0, 21, "2", null]), read("3"), read([])], [[3, 12], undefined, undefined, undefined]);
});

test("a change that a time started, and no issue asked for, keeps its list and its findings under the pull request", async () => {
	const items = [];
	const found = makeFoundIssues({ store: { changeFinish: async (item, change) => { items.push(item); return { finish: change(LIST) }; } }, makeItem: async (_member, { body }) => { items.push(/^The review of #140 found this\. /.test(body)); return { number: 1 }; }, now: () => AT });
	await found.after({ subject: { kind: "github", repo: "acme/api", type: "cron", stage: true }, head: HEAD, pullRequest: 140, verdict: "approve", runId: "r", at: AT, judged: { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] } });
	assert.deepEqual([...new Set(items)], ["github:acme/api#140", true]);
});
