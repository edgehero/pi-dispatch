import assert from "node:assert/strict";
import { test } from "node:test";
import { answerConfigDigest, answerRuleConfigDigest, answerStandingSource, validateStandingAnswers } from "../src/answerer.mjs";
import { adoptedMs, DAY_MS, freshnessOf, HOST_LOOK_COUNTS_MS, isSourcePath, outOfSightIn, sourceKey, sourcesToRead, UNREAD_AFTER_MS } from "../src/knowledge.mjs";
import { parseTriggersDocument, TRIGGERS_FILE_VERSION, triggersFileVersionFor } from "../src/triggers.mjs";

// Issue #1317: where a standing answer came from, and when it no longer holds. No clock but the one a test passes.
const A = "a".repeat(40);
const B = "b".repeat(40);
const T0 = Date.parse("2026-12-01T10:00:00.000Z");
const iso = (ms) => new Date(ms).toISOString();
const WEB = { repo: "github:acme/web", path: "package.json", sha: A };
const answer = (over = {}) => ({ id: "tests", title: "Which command runs the tests?", text: "npm test", projects: ["web"], repo: "github:acme/web", ...over });
const adopted = { at: iso(T0), by: "sam", from: "gh-a40b" };
const PROJECTS = [{ id: "web", members: ["github:acme/web", "/srv/shop"] }];

test("a standing answer carries its sources, its adoption and its review age, and every wrong one refuses the list", () => {
	const good = answer({ sources: [WEB, { folder: "/srv/shop", path: "docs/run.md", sha: B }], adopted, reviewAfterDays: 90 });
	assert.deepEqual(validateStandingAnswers([good]), [good]);
	assert.equal(validateStandingAnswers([{ ...answer(), repo: undefined, folder: "/srv/shop" }])[0].folder, "/srv/shop", "an answer about a folder");
	for (const [what, over] of Object.entries({
		"five sources": { sources: ["a", "b", "c", "d", "e"].map((path) => ({ ...WEB, path })) },
		"no source in the list": { sources: [] },
		"one file twice, in another case of its repository": { sources: [WEB, { ...WEB, repo: "github:Acme/Web" }] },
		"a repository and a folder": { sources: [{ ...WEB, folder: "/srv/shop" }] },
		"neither": { sources: [{ path: "a", sha: A }] },
		"no id": { sources: [{ repo: "github:acme/web", path: "a" }] },
		"a short id": { sources: [{ ...WEB, sha: "abc" }] },
		"an unknown field": { sources: [{ ...WEB, note: "x" }] },
		"a folder that is not whole": { sources: [{ folder: "/srv/../etc", path: "passwd", sha: A }] },
		"adopted without its person": { adopted: { at: iso(T0) } },
		"adopted at no instant": { adopted: { ...adopted, at: "yesterday" } },
		"adopted with more": { adopted: { ...adopted, role: "admin" } },
		"six days": { adopted, reviewAfterDays: 6 },
		"731 days": { adopted, reviewAfterDays: 731 },
		"half a day": { adopted, reviewAfterDays: 7.5 },
		"a review age and no day to count from": { reviewAfterDays: 30 },
		"a repository and a folder of its own": { folder: "/srv/shop" },
	})) assert.throws(() => validateStandingAnswers([answer(over)]), /standingAnswers/, what);
	assert.throws(() => validateStandingAnswers([{ ...answer(), repo: undefined }]), /standingAnswers/, "about nothing");
});

test("a source's path stays inside its repository", () => {
	for (const path of ["package.json", "docs/a b.md", "src/ü.ts", "a/.gitignore"]) assert.equal(isSourcePath(path), true, path);
	for (const path of ["", "/etc/passwd", "../x", "a/../../x", "a//b", "./a", "a/", ".git/config", "a/.GIT/x", "a\\b", "a\nb", "a\u202eb", "a\u2028b", "x".repeat(513), "\ud800"]) assert.equal(isSourcePath(path), false, JSON.stringify(path));
});

test("a file with one of the new fields is stamped 24, and one without keeps its version", () => {
	const file = (over) => ({ triggers: [], standingAnswers: [answer(over)] });
	assert.equal(triggersFileVersionFor(file({ adoptedAt: iso(T0) })), 1);
	for (const over of [{ sources: [WEB] }, { adopted }, { adoptedAt: iso(T0), reviewAfterDays: 30 }]) assert.equal(triggersFileVersionFor(file(over)), 24, JSON.stringify(over));
	const folder = { ...answer(), folder: "/srv/shop" };
	delete folder.repo;
	assert.equal(triggersFileVersionFor({ triggers: [], standingAnswers: [folder] }), 24);
	assert.equal(TRIGGERS_FILE_VERSION, 24);
	for (const key of ["knowledge", "proposeNotes"]) assert.equal(triggersFileVersionFor({ triggers: [{ on: { type: "label", any: ["x"] }, run: { kind: "github", flow: "fix", [key]: true } }] }), 24, key);
});

test("the two switches are booleans of an agent's run, on every trigger that starts one", () => {
	const load = (on, run) => parseTriggersDocument(JSON.stringify({ version: 24, triggers: [{ on, run }] }), "triggers.json").triggers[0].run;
	const flow = { kind: "github", flow: "fix" };
	for (const [on, run] of [
		[{ type: "label", any: ["x"] }, flow], [{ type: "comment", phrase: "/go" }, flow], [{ type: "issue", action: ["closed"] }, flow],
		[{ type: "pull_request", action: ["opened"] }, flow],
		[{ type: "cron", id: "a", pattern: "0 3 * * *" }, { kind: "local", folder: "/srv/shop", flow: "fix", task: "t" }],
		[{ type: "cron", id: "b", pattern: "0 3 * * *" }, { kind: "github", repository: "acme/web", flow: "fix", task: "t" }],
	]) {
		const got = load(on, { ...run, knowledge: true, proposeNotes: false });
		assert.deepEqual([got.knowledge, got.proposeNotes], [true, false], on.type);
		assert.equal(Object.hasOwn(load(on, run), "knowledge"), false, "absent stays absent");
		for (const key of ["knowledge", "proposeNotes"]) assert.throws(() => load(on, { ...run, [key]: "true" }), new RegExp(`run.${key} must be true or false`));
	}
	const label = { type: "label", any: ["x"] };
	assert.throws(() => load(label, { ...flow, proposesNotes: true }), /did you mean run.proposeNotes/);
	assert.throws(() => load(label, { ...flow, Knowledge: true }), /did you mean run.knowledge/);
	// Issues #1328 and #1316: the two other switches of this release that would be dropped in silence.
	for (const [slip, meant] of [["proposeView", "proposeViews"], ["propose_views", "proposeViews"], ["healthrepair", "healthRepair"], ["health_repair", "healthRepair"]]) assert.throws(() => load(label, { ...flow, [slip]: true }), new RegExp(`run\\.${slip} is not a field -- did you mean run\\.${meant}\\?`));
	assert.doesNotThrow(() => load(label, { ...flow, constructor: true }), "a key no slip is like");
	assert.throws(() => load({ type: "cron", id: "a", pattern: "0 3 * * *" }, { kind: "local", folder: "/srv/shop", command: "hi", knowledge: true }), /cannot be set beside run.command/);
});

test("where an answer came from is no part of what a draft is bound to: a re-confirm ends no draft", () => {
	const rule = { id: "r", projects: ["web"] };
	const old = answer({ adoptedAt: iso(T0) });
	const again = { ...old, adopted: { ...adopted, at: iso(T0 + DAY_MS) }, sources: [WEB], reviewAfterDays: 30 };
	assert.equal(answerRuleConfigDigest({ standingAnswers: [old] }, rule), answerConfigDigest({ rule, standing: [old] }), "a file from before digests as it did");
	assert.equal(answerRuleConfigDigest({ standingAnswers: [again] }, rule), answerRuleConfigDigest({ standingAnswers: [old] }, rule));
	assert.equal(answerStandingSource(again).id, answerStandingSource(old).id);
	assert.notEqual(answerRuleConfigDigest({ standingAnswers: [{ ...again, text: "npm run test" }] }, rule), answerRuleConfigDigest({ standingAnswers: [old] }, rule), "other words are");
});

test("the two adoption fields: adopted counts, adoptedAt where it is alone", () => {
	assert.equal(adoptedMs(answer()), null);
	assert.equal(adoptedMs(answer({ adoptedAt: iso(T0) })), T0);
	assert.equal(adoptedMs(answer({ adoptedAt: iso(T0), adopted: { ...adopted, at: iso(T0 + DAY_MS) } })), T0 + DAY_MS);
	validateStandingAnswers([answer({ adoptedAt: iso(T0), adopted })]);
});

const row = (over = {}) => ({ host: "mini1", at: T0 + DAY_MS, sha: A, commit: B, triedAt: T0 + DAY_MS, why: null, ...over });
const judge = (over, rows, now) => freshnessOf(answer({ sources: [WEB], adopted, ...over }), new Map([[sourceKey(WEB), rows]]), { now, projects: PROJECTS });

test("stale: a changed file, a file that is gone, a passed review date; and back when the file is", () => {
	const now = T0 + 2 * DAY_MS;
	assert.deepEqual([judge({}, [row()], now).stale, judge({}, [row()], now).sources[0].state], [false, "same"]);
	assert.deepEqual(judge({}, [row({ sha: B })], now).why, ["changed"]);
	assert.deepEqual(judge({}, [row({ sha: null })], now).why, ["gone"]);
	assert.deepEqual(judge({}, [row({ sha: B }), row({ host: "mini2", at: now })], now).why, [], "a repository's newest look is the forge's word");
	assert.deepEqual(judge({ reviewAfterDays: 7 }, [row()], T0 + 7 * DAY_MS - 1).why, []);
	assert.deepEqual(judge({ reviewAfterDays: 7 }, [row()], T0 + 7 * DAY_MS).why, ["review"]);
});

test("a look from before the person agreed says nothing of what they agreed to", () => {
	const before = row({ sha: B, at: T0 - 1, triedAt: T0 - 1 });
	assert.deepEqual([judge({}, [before], T0 + 5).stale, judge({}, [before], T0 + 5).sources[0].state], [false, "unread"]);
	assert.equal(judge({}, [{ ...before, at: T0 + 1 }], T0 + 5).stale, true);
});

test("a read that fails keeps the last state, fresh or stale, and says since when", () => {
	const now = T0 + 10 * DAY_MS;
	const failed = { triedAt: now, why: "no-answer" };
	const fresh = judge({}, [row(failed)], now);
	assert.deepEqual([fresh.stale, fresh.unreadSince, fresh.sources[0].why], [false, T0 + DAY_MS, "no-answer"]);
	const stale = judge({}, [row({ sha: B, ...failed })], now);
	assert.deepEqual([stale.stale, stale.unreadSince], [true, T0 + DAY_MS]);
	const never = judge({}, [row({ at: null, sha: null, commit: null, ...failed })], now);
	assert.deepEqual([never.stale, never.sources[0].state, never.unreadSince], [false, "unread", T0], "never read since it was agreed to");
	assert.equal(judge({}, [row({ triedAt: T0 + DAY_MS + 5, why: "no-answer" })], T0 + DAY_MS + UNREAD_AFTER_MS - 1).unreadSince, null, "one missed look is no news");
	assert.equal(judge({}, [row({ ...failed, at: null, sha: null }), row({ host: "mini2", at: now + 1, triedAt: now + 1 })], now + 2).unreadSince, null, "another host reads it");
});

test("each host has its own copy of a folder: one that differs holds the answer back, until it is long gone", () => {
	const source = { folder: "/srv/shop", path: "run.md", sha: A };
	const judged = (rows, now) => freshnessOf(answer({ sources: [source], adopted }), new Map([[sourceKey(source), rows]]), { now, projects: PROJECTS }).why;
	const now = T0 + 9 * DAY_MS;
	assert.deepEqual(judged([row({ at: now }), row({ host: "mini2", at: now - HOST_LOOK_COUNTS_MS, sha: B })], now), ["changed"]);
	assert.deepEqual(judged([row({ at: now }), row({ host: "mini2", at: now - HOST_LOOK_COUNTS_MS - 1, sha: B })], now), []);
	assert.deepEqual(judged([row({ at: now - 8 * DAY_MS, sha: B })], now), ["changed"], "the only host's last word stands however old");
});

test("a source no project of the answer has any more: held back for good, never fresh again when its look is pruned", () => {
	const rows = new Map([[sourceKey(WEB), [row()]]]);
	const at = (projects, looks = rows) => freshnessOf(answer({ sources: [WEB], adopted }), looks, { now: T0 + 9 * DAY_MS, projects });
	assert.deepEqual([at(PROJECTS).stale, at(PROJECTS).sources[0].state], [false, "same"]);
	for (const projects of [[], [{ id: "web", members: ["github:acme/other"] }], [{ id: "shop", members: ["github:acme/web"] }]]) {
		for (const looks of [rows, new Map()]) assert.deepEqual([at(projects, looks).stale, at(projects, looks).why, at(projects, looks).sources[0].state], [true, ["unowned"], "unowned"]);
	}
	assert.deepEqual([at(null).stale, at(null).why], [null, []], "projects nobody could read: not known, and only false may be told");
	assert.equal(freshnessOf(answer({ adopted }), rows, { now: T0, projects: null }).stale, false, "an answer without files needs none");
	assert.deepEqual(at([{ id: "web", members: ["github:Acme/Web"] }]).why, [], "a forge's own case");
});

test("words with a character nobody sees are held back and never stop the file; a path or a folder with one refuses it", () => {
	const hidden = "\u{e0041}";
	for (const over of [{ text: `npm test${hidden}` }, { title: `Tests?${hidden}` }]) {
		assert.equal(validateStandingAnswers([answer(over)]).length, 1, "a file an earlier release wrote still loads");
		assert.deepEqual([freshnessOf(answer(over), new Map(), { now: T0 }).stale, freshnessOf(answer(over), new Map(), { now: T0 }).why], [true, ["hidden"]]);
	}
	assert.deepEqual(freshnessOf(answer({ text: "npm test\r\n\tnode 22 👩‍💻" }), new Map(), { now: T0 }).why, [], "a form's line ends, a tab and an emoji are a person's own");
	assert.throws(() => validateStandingAnswers([answer({ sources: [{ ...WEB, path: `a${hidden}.json` }] })]));
	assert.throws(() => validateStandingAnswers([{ ...answer(), repo: undefined, folder: `/srv/shop${hidden}` }]));
	assert.throws(() => validateStandingAnswers([answer({ repo: `github:acme/web${hidden}` })]));
	assert.match(outOfSightIn({ title: "a", text: "b", sources: [{ path: "ok" }, { path: `x${hidden}` }] }), /^The path of source 2 has a character nobody sees \(U\+E0041\)/);
	assert.match(outOfSightIn({ title: "a", text: `b${" ".repeat(9)}c` }), /^The text has a gap/);
	assert.equal(outOfSightIn(answer({ sources: [WEB] })), null);
});

test("a sweep reads only a file of a project the answer names, and one file once", () => {
	const projects = [{ id: "web", members: ["github:Acme/Web"] }, { id: "ops", members: ["/srv/shop"] }];
	const got = sourcesToRead([
		answer({ sources: [WEB, { folder: "/srv/shop", path: "x", sha: A }, { repo: "github:other/secret", path: "x", sha: A }] }),
		answer({ id: "two", sources: [{ ...WEB, sha: B }] }),
	], projects);
	assert.deepEqual([...got.values()], [{ repo: "github:acme/web", path: "package.json" }]);
});
