import assert from "node:assert/strict";
import { test } from "node:test";
import { FOUND_MAX, finishDigest, finishOf, finishText, finishWith } from "../src/finish-line.mjs";
import { foundBody, foundTitle, joinedBody, leftBody, makeFoundIssues, makeWordsStart } from "../src/found-issues.mjs";
import { TRIGGERS_FILE_VERSION, parseTriggersDocument } from "../src/triggers.mjs";
import { makeWorkReviewNote, workFindingsOf } from "../src/work-record.mjs";

/** Issue #1568 (REQ-FINISH-LINE): what a review found beside a task's finish line becomes an issue of its own, at most once each. */

const AT = Date.parse("2026-12-23T10:00:00Z");
const HEAD = "a".repeat(40);
const ITEM = "github:acme/api#131";
const SUBJECT = { kind: "github", repo: "acme/api", target: { type: "issue", number: 131 }, stage: true };
const LIST = { lines: ["A key gets 60 exports a minute", "The answer says when to try again"], by: "issue", at: AT, found: [] };
const outside = (key, line = `About ${key}.`) => ({ key, line });

function harness({ start = LIST, makeItem = null, error = null, of = ITEM, look = null, comment = () => {}, starts, under = undefined, before = [], joinedBefore = null, failAt = () => false } = {}) {
	const state = { finish: start, made: [], logged: [], writes: [], said: [], looked: [], back: [], titled: [], joined: new Map(before.map((one) => [one, "said"])) };
	// As the work store's: written only through what a reader makes of the text.
	const store = {
		changeFinish: async (item, change) => {
			assert.equal(item, of);
			if (error) return { error };
			const next = change(state.finish);
			if (failAt(next?.found ?? [])) return { error: "ECONNRESET" };
			if (next !== state.finish) { state.finish = finishOf(finishText(next)); state.writes.push(state.finish.found.map((f) => f.state).join()); }
			return { finish: state.finish, ...(under && { item: under }) };
		},
		joinedBefore: async (item, title) => (joinedBefore === null ? state.joined.get(`${item} ${title}`) ?? null : joinedBefore()), noteJoined: async (item, title, how) => { state.joined.set(`${item} ${title}`, how); },
	};
	store.noteTitle = async (item, title) => { state.titled.push([item, title]); };
	const during = () => state.finish.found.map((f) => f.state).join();
	let number = 140;
	const found = makeFoundIssues({ store, now: () => AT, ...(look !== null && { look: async (member, words) => { state.looked.push([member, words]); return typeof look === "function" ? look(during()) : look; } }), ...(starts && { starts }),
		addComment: async (scope, n, text) => { comment(); state.said.push({ scope, number: n, text, during: during() }); }, cameBack: { note: async (item, tried) => { state.back.push([item, tried]); return "ok"; } },
		 log: (event, fields) => state.logged.push([event, fields]), makeItem: async (member, fields) => {
		state.made.push({ member, ...fields, during: during() });
		return makeItem === null ? { number: ++number } : makeItem(state.made.length);
	} });
	const after = (over = {}) => found.after({ subject: SUBJECT, head: HEAD, pullRequest: 140, verdict: "approve", runId: "gh-review-1", at: AT, judged: { digest: finishDigest(LIST), holds: {}, outside: [] }, ...over });
	return { state, after, left: found.left };
}

test("each is written down first, asked of the forge once, and links its issue; the review's lines are marked", async () => {
	const { state, after } = harness();
	await after({ verdict: "reject", judged: { digest: finishDigest(LIST), holds: { late: "2", worse: "breaks" }, outside: [outside("a"), outside("b")] } });
	assert.deepEqual(state.finish.judged, { runId: "gh-review-1", head: HEAD, verdict: "reject", at: AT, open: [2] });
	assert.deepEqual(state.made.map((m) => [m.member, m.title, m.during]), [["github:acme/api", "About a", "making,making"], ["github:acme/api", "About b", "made,making"]]);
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

test("issue #1835: what is there already gets a comment and no second issue, and the task links it", async () => {
	const { state, after } = harness({ look: { to: { ref: "github:acme/api#90", number: 90, scope: { kind: "github", repo: "acme/api" } }, back: null, like: [], blind: false } });
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	await after({ judged });
	assert.deepEqual([state.made.length, state.said.map((s) => [s.number, s.scope.repo, s.during])], [0, [[90, "acme/api", "made"]]]);
	assert.deepEqual(state.writes.filter(Boolean), ["making", "made", "made"], "a worker that stops while it asks leaves the issue named, and that nobody knows");
	assert.equal(state.said[0].text, joinedBody({ line: "About a.", task: "#131", change: "#140" }));
	assert.match(state.said[0].text, /^The review of #140 found this too, while pi worked on #131:\n/);
	assert.deepEqual(state.finish.found.map(({ state: s, ref, joined, unsaid }) => [s, ref, joined, unsaid]), [["made", "github:acme/api#90", true, undefined]]);
	assert.deepEqual(state.looked, [["github:acme/api", { title: "About a", not: [ITEM, "github:acme/api#140"] }]], "the task it was found on is never the one it goes to");
	assert.deepEqual(state.logged, [["review_found_issues", { joined: 1 }]]);
	await after({ judged, runId: "gh-review-2", at: AT + 1 });
	assert.equal(state.said.length, 1, "written once, however often it is found");
	assert.equal(state.looked.length, 1, "and one this task has is not looked for again");
	// Under another key it is the same line on the same issue: this task said it there.
	await after({ judged: { ...judged, outside: [{ key: "a-again", line: "About a." }] }, runId: "gh-review-3", at: AT + 2 });
	assert.deepEqual([state.said.length, state.made.length, state.finish.found.map((f) => [f.key, f.ref, f.joined, f.unsaid])], [1, 0, [["a", "github:acme/api#90", true, undefined], ["a-again", "github:acme/api#90", true, undefined]]]);
});

test("issue #1835: the same words go on one issue once, whichever task's review finds them", async () => {
	const look = { to: { ref: "github:acme/api#90", number: 90, scope: { kind: "github", repo: "acme/api" } }, back: null, like: [], blind: false };
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const again = harness({ look, before: ["github:acme/api#90 About a"], starts: () => assert.fail("nothing is written, so nothing can start") });
	await again.after({ judged });
	assert.deepEqual([again.state.said.length, again.state.made.length, again.state.finish.found.map((f) => [f.state, f.ref, f.joined, f.unsaid])], [0, 0, [["made", "github:acme/api#90", true, undefined]]]);
	// This task said it there in nearly the same words, which are kept under another name: once is enough.
	const near = harness({ look });
	await near.after({ judged });
	await near.after({ judged: { ...judged, outside: [{ key: "a2", line: "It is about the a." }] }, runId: "gh-review-3", at: AT + 1 });
	assert.deepEqual([near.state.said.length, near.state.finish.found.map((f) => [f.key, f.joined, f.unsaid])], [1, [["a", true, undefined], ["a2", true, undefined]]]);
	// Other words are said there too, and one that was refused is not kept as said.
	const other = harness({ look, before: ["github:acme/api#90 About b"] });
	await other.after({ judged });
	assert.deepEqual([other.state.said.length, [...other.state.joined]], [1, [["github:acme/api#90 About b", "said"], ["github:acme/api#90 About a", "said"]]]);
	const refused = harness({ look, comment: () => { throw Object.assign(new Error("no"), { status: 403 }); } });
	await refused.after({ judged });
	assert.deepEqual([refused.state.made.length, refused.state.joined.size], [1, 0]);
	let asked = 0;
	const lost = harness({ look, comment: () => { asked += 1; throw Object.assign(new Error("no"), { status: 502 }); } });
	await lost.after({ judged });
	assert.deepEqual([...lost.state.joined.values()], ["unknown"], "it may be there, so nobody writes it again");
	// And nobody says that it is there: this task's next finding with those words, and another task's.
	await lost.after({ judged: { ...judged, outside: [{ key: "a-again", line: "About a." }] }, runId: "gh-review-3", at: AT + 1 });
	assert.deepEqual([asked, lost.state.finish.found.map((f) => [f.joined, f.unsaid])], [1, [[true, true], [true, true]]]);
	const later = harness({ look, joinedBefore: () => "unknown" });
	await later.after({ judged });
	assert.deepEqual([later.state.said.length, later.state.finish.found.map((f) => [f.ref, f.joined, f.unsaid])], [0, [["github:acme/api#90", true, true]]]);
});

test("issue #1835: where nothing was sent the issue opens, and no later review is told that it was said", async () => {
	const look = { to: { ref: "github:acme/api#90", number: 90, scope: { kind: "github", repo: "acme/api" } }, back: null, like: [], blind: false };
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const unread = harness({ look, joinedBefore: () => { throw Object.assign(new Error("no"), { code: "ECONNRESET" }); } });
	await unread.after({ judged });
	assert.deepEqual([unread.state.said.length, unread.state.made.length, unread.state.joined.size, unread.state.finish.found.map((f) => [f.state, f.ref, f.joined])], [0, 1, 0, [["made", "github:acme/api#141", undefined]]]);
	// What names the issue before the forge is asked was not written.
	const unwritten = harness({ look, failAt: (found) => found.some((f) => f.unsaid === true) });
	await unwritten.after({ judged });
	assert.deepEqual([unwritten.state.said.length, unwritten.state.made.length, unwritten.state.joined.size], [0, 1, 0]);
	// And one that was said, where only that could not be written: nobody opens a second, and the next review knows.
	const after = harness({ look, failAt: (found) => after.state.said.length > 0 && found.some((f) => f.joined === true && f.unsaid === undefined) });
	await after.after({ judged });
	assert.deepEqual([after.state.said.length, after.state.made.length, [...after.state.joined.values()], after.state.finish.found.map((f) => f.unsaid)], [1, 0, ["said"], [true]]);
});

test("issue #1835: a worker that stops while it looks leaves the finding on the task, for a review is judged once and nothing else would name it", async () => {
	const { state, after } = harness({ look: (during) => { assert.equal(during, "making"); throw Object.assign(new Error("stopped"), { code: "stopped" }); } });
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	await after({ judged });
	assert.deepEqual([state.finish.found.map((f) => [f.state, f.line]), state.made.length], [[["making", "About a."]], 0]);
	await after({ judged });
	assert.deepEqual([state.finish.found.length, state.made.length, state.looked.length], [1, 0, 1], "and another worker that has it at the same time opens nothing");
	// All that the review found stands there before the first is looked for; what a person chose to merge is handed over again, so there each waits for its turn.
	const stops = () => { throw Object.assign(new Error("stopped"), { code: "stopped" }); };
	const three = harness({ look: stops });
	await three.after({ judged: { ...judged, outside: ["a", "b", "c"].map((key) => outside(key)) } });
	assert.deepEqual(three.state.finish.found.map((f) => [f.key, f.state]), [["a", "making"], ["b", "making"], ["c", "making"]]);
	let up = false;
	const again = harness({ look: () => (up ? { to: null, back: null, like: [], blind: false } : stops()) });
	const merged = { item: ITEM, kind: "github", repo: "acme/api", pullRequest: 140, runId: "gh-review-1", findings: ["a", "b"].map((key) => outside(key)) };
	await assert.rejects(again.left(merged));
	up = true;
	await again.left(merged);
	assert.deepEqual(again.state.finish.found.map((f) => [f.key, f.state]), [["a", "making"], ["b", "made"]]);
});

test("issue #1835: a finding never goes to the task it was found on, by any of its names", async () => {
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const look = { to: null, back: null, like: [], blind: false };
	// A run that started on the pull request, which is joined to its issue.
	const joined = harness({ of: "github:acme/api#140", under: "github:acme/api#131", look });
	await joined.after({ judged, subject: { ...SUBJECT, target: { type: "pull_request", number: 140 } } });
	assert.deepEqual(joined.state.looked[0][1].not, ["github:acme/api#140", "github:acme/api#131"]);
	assert.match(joined.state.made[0].body, /^The review of #140 found this while pi worked on #131\./);
	// Where merge requests are counted apart, the issue of the same number is another thing.
	for (const [kind, repo, item] of [["gitlab", "acme/api", "gitlab:acme/api#131"], ["azure", "shop/api", "azure:shop/api#131"]]) {
		const { state, after } = harness({ of: item, look });
		await after({ judged, subject: { ...SUBJECT, kind, repo } });
		assert.deepEqual(state.looked[0][1].not, [item], kind);
	}
});

test("issue #1835: a comment nobody knows of stays that, and one that was refused, or would start a run, opens the issue after all", async () => {
	const to = { ref: "github:acme/api#90", number: 90, scope: { kind: "github", repo: "acme/api" } };
	const failing = (more) => () => { throw Object.assign(new Error("no"), more); };
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const look = { to, back: null, like: [], blind: false };
	const lost = harness({ look, comment: failing({ status: 502 }) });
	await lost.after({ judged });
	assert.deepEqual([lost.state.made.length, lost.state.finish.found.map((f) => [f.state, f.ref, f.joined, f.unsaid])], [0, [["made", "github:acme/api#90", true, true]]]);
	for (const [name, options] of [["refused", { comment: failing({ status: 403 }) }], ["not sent", { comment: failing({ notSent: true }) }], ["a phrase", { starts: () => true }]]) {
		const { state, after } = harness({ look, ...options });
		await after({ judged });
		assert.equal(state.said.length, 0, name);
		assert.match(state.made[0].body, /\n\nIs this the same as #90\? Then keep that one and close this one\.$/, name);
		assert.deepEqual(state.finish.found.map((f) => [f.state, f.ref, f.joined]), [["made", "github:acme/api#141", undefined]], name);
	}
});

test("issue #1835: one that is back names what was tried and asks for a test; what only looks the same, and a look that failed, stand in the text", async () => {
	const back = [{ ref: "github:acme/api#70", title: "About a", at: AT, pr: 71 }];
	const judged = { digest: finishDigest(LIST), holds: {}, outside: [outside("a")] };
	const again = harness({ look: { to: null, back, like: [], blind: false } });
	await again.after({ judged });
	const { body } = again.state.made[0];
	assert.match(body, /## It came back\n\nThis was solved before, and it is back\.[^\n]*\n\n- #70, closed on 23 Dec 2026 with pull request #71\n\n## Done when\n\n- A test fails without the fix and passes with it\.$/);
	assert.deepEqual(again.state.back, [["github:acme/api#141", back]], "counted for the next time");
	assert.deepEqual(again.state.titled, [["github:acme/api#141", "About a"]], "the next look knows it at once");
	const near = harness({ look: { to: null, back: null, like: ["github:acme/api#8", "github:acme/api#9"], blind: true } });
	await near.after({ judged });
	assert.match(near.state.made[0].body, /\n\nIs this the same as #8 and #9\? Then keep that one and close this one\. pi-dispatch could not look whether this was asked for before\.$/);
	const plain = harness();
	await plain.after({ judged });
	assert.equal(plain.state.made[0].body, foundBody({ line: "About a.", task: "#131", change: "#140" }), "nothing found says nothing");
});

test("issue #1835: the words of a comment start a run where they hold the phrase of that repository's automation, or nobody can say", () => {
	const triggers = parseTriggersDocument(JSON.stringify({ triggers: [
		{ on: { type: "comment", phrase: "/pi fix" }, run: { kind: "github", flow: "fix" } },
	] }), "triggers.json").triggers;
	const starts = makeWordsStart(() => triggers);
	const text = joinedBody({ line: "The help says /pi fix, which nobody reads.", task: null, change: "#140" });
	// Whichever forge it is for, on or off: what listens can be a script of any machine too, and a comment that starts nothing is worth less than one that does costs.
	assert.deepEqual([starts("github:acme/api", text), starts("gitlab:acme/api", text), starts("github:acme/api", joinedBody({ line: "The help is old.", task: null, change: "#140" }))], [true, true, false]);
	const list = [{ on: { type: "comment", phrase: "@sweep", forge: "github", id: "sweeper", debounceSeconds: 10 }, run: { kind: "local", folder: "/srv/automation", command: "sweep", worker: "runner-a" } }, { off: true, on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "fix" } }];
	const more = makeWordsStart(() => parseTriggersDocument(JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: list }), "triggers.json").triggers);
	assert.deepEqual(["The help says @sweep cleans it.", "The help says @pi does.", "The help says so."].map((line) => more("github:acme/api", line)), [true, true, false], "a script that hears the forge, and one that is off");
	assert.equal(makeWordsStart(() => { throw new Error("no file"); })("github:acme/api", "x"), true);
});
