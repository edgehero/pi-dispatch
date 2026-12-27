import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { comparedRowOf, countedClassOf, heldAfter, makeMergeBar, mergedRowOf } from "../src/merge-bar.mjs";
import { classMode, classOfChange, grantMerges, grantRecordDigest, mergeGrantDigest, modeClassesOf } from "../src/merge-grant.mjs";
import { gateSubjectOf, judgeFiles, makeMergeGate } from "../src/merge-gate.mjs";
import { countsOf, makeMergeGateStore, readMergeCompared } from "../src/merge-gate-store.mjs";
import { makeMergeReview } from "../src/merge-review.mjs";
import { reviewIdentityOf, reviewPersonNoteOf, stageReviewKey } from "../src/review-stage.mjs";
import { barText, SHADOW_BAR, shadowBar } from "../src/shadow-bar.mjs";
import { parseTriggers, parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { barStandIn } from "./helpers/merge-bar.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1315: the classes of a merge grant, the deployment's own floor, and the bar a class meets before anything of it is merged.

const GRANT = { paths: ["docs/**", "src/**"], maxFiles: 10, maxLines: 300, review: { flow: "review" } };
const CLASSES = { low: ["docs/**", "**/*.md"], person: ["src/billing/**"] };
const entryOf = (grant) => ({ on: { type: "cron", id: "docs", pattern: "0 3 * * *" }, run: { kind: "github", repository: "acme/web", flow: "tidy", task: "Tidy.", mergeGrant: { ...GRANT, ...grant } } });
const text = (entries, more = {}) => JSON.stringify({ version: 25, ...more, triggers: entries });
const load = (grant, more) => parseTriggers(text([entryOf(grant)], more), "t")[0];
const refuse = (grant, words) => assert.throws(() => load(grant), (e) => e?.piDispatchConfig === true && e.message.includes(words), words);

test("classes and a mode for each load as written, and a grant without them loads as it did", () => {
	assert.deepEqual(load({ classes: CLASSES }).run.mergeGrant.classes, CLASSES);
	assert.deepEqual(load({ classes: CLASSES, mode: { low: "merge" } }).run.mergeGrant.mode, { low: "merge", normal: "shadow" }, "a class the object leaves out stays in shadow");
	assert.deepEqual(load({ mode: { normal: "merge" } }).run.mergeGrant.mode, { low: "shadow", normal: "merge" });
	const plain = load({});
	assert.equal(plain.run.mergeGrant.mode, "shadow");
	assert.equal(Object.hasOwn(plain.run.mergeGrant, "classes"), false);
	refuse({ classes: {} }, "must be an object that lists");
	refuse({ classes: [] }, "must be an object that lists");
	refuse({ classes: { normal: ["a"] } }, "a file in neither low nor person is normal");
	refuse({ classes: { high: ["a"] } }, "run.mergeGrant.classes.high is not a field");
	refuse({ classes: { low: [] } }, "run.mergeGrant.classes.low must list 1 to 32");
	refuse({ classes: { low: ["../x"] } }, "run.mergeGrant.classes.low: ");
	refuse({ classes: { low: Array.from({ length: 33 }, (_, i) => `a${i}`) } }, "1 to 32");
	refuse({ mode: {} }, "one of them for each of low and normal");
	refuse({ mode: { person: "merge" } }, "always a person's to merge");
	refuse({ mode: { high: "merge" } }, "is not a class");
	refuse({ mode: { normal: "land" } }, "run.mergeGrant.mode.normal must be shadow or merge");
	refuse({ mode: { low: "merge" } }, "needs run.mergeGrant.classes.low");
	const gitlab = entryOf({ mode: { normal: "merge" } });
	assert.deepEqual(parseTriggers(text([{ ...gitlab, run: { ...gitlab.run, kind: "gitlab" } }]), "t")[0].run.mergeGrant.mode, { low: "shadow", normal: "merge" }, "GitLab too, class by class (issue #1250)");
	assert.deepEqual([classMode({ mode: "merge" }, "person"), classMode({ mode: "merge" }, "low"), classMode({}, "normal"), classMode({ mode: { normal: "merge" } }, "low")], ["shadow", "merge", "shadow", "shadow"]);
	assert.deepEqual([grantMerges({}), grantMerges({ mode: "merge" }), grantMerges({ mode: { low: "merge", normal: "shadow" } }), grantMerges(undefined)], [false, true, true, false]);
	assert.deepEqual([modeClassesOf({}), modeClassesOf({ classes: { low: ["a"] } })], [["normal"], ["low", "normal"]]);
});

test("the deployment's floor loads at the top of the file, a near miss of it is refused, and each needs its version", () => {
	assert.deepEqual(parseTriggersDocument(text([], { mergeFloor: ["infra/**"] }), "t").mergeFloor, ["infra/**"]);
	assert.equal(Object.hasOwn(parseTriggersDocument(text([]), "t"), "mergeFloor"), false);
	for (const key of ["mergefloor", "merge_floor", "mergeFloors", "mergeFloorPaths", "grantFloor"]) assert.throws(() => parseTriggersDocument(text([], { [key]: ["a"] }), "t"), /did you mean "mergeFloor"/, key);
	for (const bad of [[], "infra/**", ["/x"], ["a", "a"], Array.from({ length: 65 }, (_, i) => `a${i}`)]) assert.throws(() => parseTriggersDocument(text([], { mergeFloor: bad }), "t"), /mergeFloor/, JSON.stringify(bad).slice(0, 40));
	assert.throws(() => parseTriggersDocument(JSON.stringify({ version: 24, triggers: [], mergeFloor: ["a"] }), "t"), /"mergeFloor" needs triggers file version 25/);
	assert.throws(() => parseTriggers(JSON.stringify({ version: 24, triggers: [entryOf({ classes: CLASSES })] }), "t"), /mergeGrant holds a value that needs triggers file version 25/);
	assert.equal(triggersFileVersionFor({ triggers: [entryOf({ mode: "merge" })] }) < 25, true, "an ordinary grant keeps the version it had");
	assert.equal(triggersFileVersionFor({ triggers: [entryOf({ mode: { normal: "merge" } })] }), 25);
});

const M = (path) => ({ status: "M", srcMode: "100644", dstMode: "100644", path });
const judge = (paths, grant = {}, { floor = [], seen = null, changes = paths.map(M) } = {}) => judgeFiles({ changes, lines: 4 }, load(grant).run.mergeGrant, seen, floor);

test("a change has its riskiest file's class, the code's floor and the grant's paths come first, and no list takes a file off either", () => {
	const of = (paths, options) => { const { facts, reason } = judge(paths, { classes: CLASSES }, options); return [facts.class ?? null, reason, facts.person ?? null]; };
	assert.deepEqual(of(["docs/a.md"]), ["low", null, null]);
	assert.deepEqual(of(["docs/a.md", "src/x.md"]), ["low", null, null]);
	assert.deepEqual(of(["docs/a.md", "src/a.js"]), ["normal", null, null]);
	assert.deepEqual(of(["docs/a.md", "src/billing/a.js"]), ["person", "class-person", "grant"]);
	assert.deepEqual(of(["src/a.js"], { floor: ["src/a.js"] }), ["person", "class-person", "deployment"]);
	assert.deepEqual(of(["src/billing/a.js"], { floor: ["src/**"] }), ["person", "class-person", "deployment"], "the deployment's word first");
	assert.deepEqual(of(["docs/package.json"]), [null, "floor", null], "low takes nothing off the code's floor");
	assert.deepEqual(of(["lib/a.md"]), [null, "file-off-paths", null], "a class sorts only files inside the grant's paths");
	assert.equal(judge(["docs/package.json"], { allowManifests: true }, { floor: ["**/package.json"] }).reason, "class-person", "allowManifests lifts nothing off the deployment's floor");
	const plain = judge(["src/a.js"]);
	assert.deepEqual(plain, { facts: { state: "read", files: 1, lines: 4 }, reason: null }, "without classes or a floor nothing is recorded that was not before");
	assert.equal(judge(["src/a.js"], {}, { floor: ["infra/**"] }).facts.class, "normal");
	const many = judge(Array.from({ length: 11 }, (_, i) => `docs/${i}.md`), { classes: CLASSES });
	assert.deepEqual([many.facts.class, many.reason], ["low", "too-many-files"], "the limits hold for every class");
	assert.deepEqual(classOfChange([], load({ classes: CLASSES }).run.mergeGrant), { class: "normal" });
});

test("a file on the deployment's floor that is exactly what a person approved does not send the change to a person again, and any other line does", () => {
	const changes = [{ ...M("infra/main.tf"), srcBlob: "a".repeat(40), dstBlob: "b".repeat(40) }, M("src/a.js")];
	const seen = (path, _was, now) => path === "infra/main.tf" && now.blob === "b".repeat(40);
	const options = { floor: ["infra/**"], changes };
	assert.deepEqual([judge([], {}, { ...options, seen }).reason, judge([], {}, { ...options, seen }).facts.approved], [null, 1]);
	assert.equal(judge([], {}, options).reason, "file-off-paths");
	assert.equal(judge([], {}, { ...options, seen, changes: [{ ...changes[0], dstBlob: "c".repeat(40) }] }).reason, "file-off-paths");
	assert.equal(judge([], { paths: ["**"] }, { ...options, seen, changes: [{ ...changes[0], dstBlob: "c".repeat(40) }] }).reason, "class-person");
});

test("the bar: nine of the newest ten, and how far a record is in words", () => {
	const rows = (...same) => same.map((s) => ({ same: s === 1 }));
	assert.deepEqual(SHADOW_BAR, { compared: 10, same: 9 });
	assert.deepEqual(shadowBar(rows(0, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0)), { compared: 10, same: 9, met: true }, "the newest ten alone");
	assert.equal(shadowBar(rows(1, 1, 1, 1, 1, 1, 1, 1, 1)).met, false);
	assert.equal(shadowBar(null).met, false);
	const say = (...same) => barText(shadowBar(rows(...same)));
	assert.equal(say(), "no decision compared yet: it takes 10, with 9 agreeing");
	assert.equal(say(1, 1, 1, 0, 1, 1, 1, 1, 1), "8 of the last 9 agreed: 1 more decision to the bar");
	assert.match(say(0, 0, 1), /so the ones that did not agree have to be followed by better ones$/);
	assert.equal(say(0, 0, 1, 1, 1, 1, 1, 1, 1, 1), "8 of the last 10 agreed: it takes 9 of the newest 10");
	assert.equal(say(1, 1, 1, 1, 1, 1, 1, 1, 1, 1), "10 of the last 10 agreed, which is the bar");
});

test("what counts: a pull request the gate would have merged and a person then decided, never one it left, and a merge once it is known whether it held", () => {
	const d = (over = {}) => ({ v: 1, runId: "r1", at: 5, outcome: "would-merge", reason: null, facts: { files: { class: "low" } }, record: "a".repeat(64), ...over });
	assert.deepEqual(comparedRowOf(d(), "merged"), { digest: "a".repeat(64), cls: "low", row: { run: "r1", at: 5, same: true } });
	assert.equal(comparedRowOf(d(), "closed").row.same, false);
	for (const [decision, person] of [[d(), "open"], [d(), "moved"], [d({ outcome: "left", reason: "class-person" }), "merged"], [d({ outcome: "left", reason: "checks-failed" }), "closed"], [d({ outcome: "merged" }), "merged"], [d({ record: undefined }), "merged"], [d({ facts: { files: { class: "person" } } }), "merged"], [null, "merged"]]) assert.equal(comparedRowOf(decision, person), null);
	assert.equal(countedClassOf(d({ facts: {} })), "normal");
	assert.deepEqual(mergedRowOf(d({ outcome: "merged" }), false).row, { run: "r1", at: 5, same: false, merged: true });
	assert.equal(mergedRowOf(d(), true), null);
	assert.equal(mergedRowOf(d({ outcome: "merged" }), undefined), null);
	// A person who merges what the grant said is a person's agreed with nobody.
	const left = (reason, person) => ({ outcome: "left", reason, agreement: { person } });
	assert.deepEqual(countsOf([left("class-person", "merged"), left("review-person", "closed"), left("checks-failed", "merged")]), { wouldMerge: 0, merged: 0, left: 3, waiting: 0, agreed: 0, disagreed: 1, pending: 0 });
});

test("a record stands under the grant without its mode, wherever its entry is and whatever it is called", () => {
	const digest = (entry) => grantRecordDigest(parseTriggers(text([entry]), "t")[0]);
	const base = digest(entryOf({}));
	assert.equal(digest(entryOf({ mode: "merge" })), base);
	assert.equal(digest({ ...entryOf({}), name: "Docs" }), base);
	assert.equal(digest({ ...entryOf({}), on: { type: "cron", id: "docs", pattern: "0 4 * * *" } }), base);
	for (const other of [entryOf({ maxFiles: 11 }), entryOf({ classes: CLASSES }), entryOf({ review: { flow: "strict" } }), { ...entryOf({}), on: { type: "cron", id: "other", pattern: "0 3 * * *" } }, { ...entryOf({}), run: { ...entryOf({}).run, repository: "acme/api" } }]) assert.notEqual(digest(other), base);
});

// -- the gate ----------------------------------------------------------------------------------------------------------

const SHA = "c".repeat(40);
const LOADED = { runner: "reported", at: "ready", flow: { tier: "repo" }, problems: { failed: 0 } };
const job = { id: "repeat:docs:1", data: { kind: "github", repo: "acme/web", cron: true, flow: "tidy", task: "Tidy.", trigger: { id: "docs", pattern: "0 3 * * *" } } };
const NOW = Date.parse("2026-12-25T03:12:00Z");
const subject = { ...gateSubjectOf(job, { jobId: "repeat:docs:1", outcome: "completed", endedAt: "2026-12-25T03:10:00.000Z", loaded: LOADED }), head: SHA, pin: "push", checksSeen: "test" };

function world({ grant = {}, floor, files = ["src/a.js"], store = {}, access = { request: "id" }, review = { v: 1, head: SHA, verdict: "approve" } } = {}) {
	const triggersPath = join(tempDir("pi-merge-classes-"), "triggers.json");
	const write = (g, f = floor) => writeFileSync(triggersPath, text([entryOf(g)], f === undefined ? {} : { mergeFloor: f }));
	write(grant);
	const w = { write, recorded: [], queued: [], reviews: [], merges: [], reads: 0 };
	w.gate = makeMergeGate({
		triggersPath, now: () => NOW, selfId: () => 42, reads: async () => ({ request: null, token: "t" }),
		read: {
			defaultBranchOf: async () => "main", findJobPullRequest: async () => ({ number: 5, head: SHA, base: "main", authorId: 42, draft: false }),
			branchRequirementsOf: async () => ({ approvals: 1, dismissStale: true, lastPush: false, checks: ["test"] }), mergeBaseOf: async () => "d".repeat(40),
			readChangeSet: async () => { w.reads += 1; return { changes: files.map(M), lines: 4 }; }, checksStateOf: async () => ({ state: "passed", names: ["test"] }),
			classicProtectionOf: async () => null, branchTipOf: async () => SHA, pullRequestStateOf: async () => ({ merged: true, closed: true, head: SHA }),
		},
		store: { ...barStandIn({ fromBefore: async () => false }), record: async ({ decision }) => { w.recorded.push(decision); return true; }, agreement: async () => {}, reviewOf: async () => review, setReview: async () => true, decisionOf: async () => w.decision ?? null, ...store },
		enqueue: async (step, s) => { w.queued.push({ step, subject: s }); }, enqueueReview: async (r) => { w.reviews.push(r); },
		mergeAccess: async () => access, merge: async (args) => { w.merges.push(args); return { merged: true, mergeCommit: "e".repeat(40) }; },
	});
	w.last = () => w.recorded.at(-1);
	return w;
}
const met = Array.from({ length: 10 }, (_, i) => ({ run: `r${i}`, at: i, same: true }));

test("a person's file leaves the pull request before a review is asked, and a low change is merged on its checks with none", async () => {
	const w = world({ grant: { classes: CLASSES }, files: ["src/billing/a.js"], review: null });
	assert.deepEqual(await w.gate.check(subject), { outcome: "left", reason: "class-person" });
	assert.deepEqual([w.reviews.length, w.last().facts.files.class, w.last().facts.files.person], [0, "person", "grant"]);
	const floored = world({ floor: ["src/a.js"], review: null });
	assert.deepEqual(await floored.gate.check(subject), { outcome: "left", reason: "class-person" });
	assert.equal(floored.last().facts.files.person, "deployment");
	const low = world({ grant: { classes: CLASSES }, files: ["docs/a.md"], review: null });
	assert.deepEqual(await low.gate.check(subject), { outcome: "would-merge", reason: null });
	assert.deepEqual([low.reviews.length, low.last().facts.review, low.last().facts.files.class], [0, "skipped-low", "low"]);
	const normal = world({ grant: { classes: CLASSES }, review: null });
	assert.equal((await normal.gate.check(subject)).outcome, "waiting");
	assert.equal(normal.reviews.length, 1, "a normal change is reviewed as before");
});

test("a class merges only once its own record meets the bar: until then it is judged in shadow and says so", async () => {
	const w = world({ grant: { classes: CLASSES, mode: "merge" }, store: { comparedOf: async (_digest, cls) => (cls === "low" ? met : met.slice(1)) } });
	assert.deepEqual(await w.gate.check(subject), { outcome: "would-merge", reason: null });
	assert.deepEqual([w.merges.length, w.last().mode, w.last().facts.bar, w.last().facts.identity], [0, "shadow", "not-met", undefined]);
	const low = world({ grant: { classes: CLASSES, mode: "merge" }, files: ["docs/a.md"], store: { comparedOf: async (_digest, cls) => (cls === "low" ? met : []) } });
	assert.deepEqual(await low.gate.check(subject), { outcome: "merged", reason: null });
	assert.deepEqual([low.merges.length, low.last().mode, low.last().facts.bar], [1, "merge", undefined]);
	const half = world({ grant: { classes: CLASSES, mode: { low: "merge" } }, store: { comparedOf: async () => met } });
	assert.deepEqual(await half.gate.check(subject), { outcome: "would-merge", reason: null });
	assert.deepEqual([half.last().mode, half.last().facts.bar], ["shadow", undefined], "a class a person left in shadow is not held by the bar");
	// Below the bar there is no merge identity to ask for, so a missing one does not spoil the class's own record.
	const bare = world({ grant: { mode: "merge" }, access: null });
	assert.deepEqual(await bare.gate.check({ ...subject, pin: "first-look" }), { outcome: "would-merge", reason: null });
	await assert.rejects(world({ grant: { mode: "merge" }, store: { comparedOf: async () => { throw new Error("connection lost"); } } }).gate.check(subject), /connection lost/, "a record nobody can read merges nothing and is tried again");
});

test("a grant or a floor that changed between two looks is judged on the files again", async () => {
	const w = world({ grant: { classes: CLASSES }, review: null });
	await w.gate.check(subject);
	const next = w.queued.at(-1).subject;
	assert.equal(next.judged.reason, null);
	await w.gate.check(next);
	assert.equal(w.reads, 1, "the same files of the same head are read once");
	w.write({ classes: CLASSES }, ["src/**"]);
	assert.deepEqual(await w.gate.check(next), { outcome: "left", reason: "class-person" });
	assert.equal(w.reads, 2);
});

test("what a person does with a would-merge is counted, once a run, and a merge that went wrong counts against its class", async () => {
	const compared = [];
	const w = world({ store: { compare: async (row) => compared.push(row) } });
	w.decision = { v: 1, runId: "repeat:docs:1", at: 7, outcome: "would-merge", reason: null, facts: { files: { class: "normal" } }, record: "a".repeat(64) };
	await w.gate.agreement({ ...subject, pullRequest: 5 });
	assert.deepEqual(compared, [{ digest: "a".repeat(64), cls: "normal", row: { run: "repeat:docs:1", at: 7, same: true } }]);
	assert.equal(await w.gate.mergeHeld({ runId: "repeat:docs:1", held: false }), false, "the gate did not merge it");
	w.decision = { ...w.decision, outcome: "merged" };
	assert.equal(await w.gate.mergeHeld({ runId: "repeat:docs:1", held: false }), true);
	assert.deepEqual(compared.at(-1).row, { run: "repeat:docs:1", at: 7, same: false, merged: true });
});

const IMAGE = ["reviewFindings", "reviewFinishLine", "reviewMissingTest", "mergeVerdictPerson"];

test("a reviewer who wants a person to look leaves the pull request, sends nothing back to pi, and its reason is one plain line", async () => {
	const said = { v: 1, head: SHA, verdict: "reject", person: true, note: "It renames a column customers export." };
	const left = world({ grant: { mode: "merge" }, review: said, store: { comparedOf: async () => met } });
	assert.deepEqual(await left.gate.check(subject), { outcome: "left", reason: "review-person" });
	assert.deepEqual([left.merges.length, left.last().facts.review, left.last().facts.said], [0, "person", subject.runId]);
	assert.equal(JSON.stringify(left.last()).includes("column"), false, "the decision holds no words of the reviewer's");
	assert.equal(reviewPersonNoteOf(" It\u200b renames\n a column. "), "It renames a column.");
	assert.deepEqual([reviewPersonNoteOf(""), reviewPersonNoteOf("\u200b"), reviewPersonNoteOf(5), reviewPersonNoteOf("x".repeat(2000))], [null, null, null, null]);
	assert.equal([...reviewPersonNoteOf("x".repeat(300))].length, 280);

	const triggersPath = join(tempDir("pi-merge-person-"), "triggers.json");
	writeFileSync(triggersPath, text([entryOf({})]));
	const { run } = load({});
	const key = stageReviewKey("github", "acme/web", SHA, reviewIdentityOf(run.mergeGrant.review, run));
	const reviewed = async (answer, { capabilities = IMAGE, stage = false } = {}) => {
		const got = { stored: [], notes: [], logs: [] };
		const review = makeMergeReview({
			triggersPath, now: () => NOW, enqueueStep: async () => {}, mint: async () => "t", materialize: async () => ({ written: [] }), git: async () => "", log: (...line) => got.logs.push(line), redact: (line) => line.replaceAll("hunter2", "[secret]"),
			store: { reviewOf: async () => null, setReview: async (r) => (got.stored.push(r), true), markReviewMissed: async () => 1 }, onReview: async (note) => { got.notes.push(note); },
		});
		const mergeReview = { subject: { ...subject, reviewKey: key, ...(stage && { stage: true }) }, head: SHA, base: "d".repeat(40), pullRequest: 5 };
		const jobDir = tempDir("pi-merge-person-job-");
		const local = { kind: "local", purpose: "merge-review", flow: "review", mergeReview };
		const prepared = await review.prepare(local, { jobDir, capabilities });
		got.input = JSON.parse(readFileSync(join(jobDir, "merge-review.json"), "utf8"));
		got.prompt = readFileSync(join(jobDir, "prompt.md"), "utf8");
		writeFileSync(join(prepared.outboxDir, "merge-verdict.json"), JSON.stringify(answer));
		got.verdict = (await review.collect({ job: local, prepared, completed: true })).verdict;
		return got;
	};
	const answer = { v: 5, verdict: "person", head: SHA, findings: [], reason: "It prints hunter2 to customers." };
	const asked = await reviewed(answer);
	assert.deepEqual([asked.input, asked.verdict], [{ version: 5, head: SHA, lines: 0 }, "reject"]);
	assert.match(asked.prompt, /- `person`, with your reason, when nothing is wrong/);
	assert.deepEqual([...new Set(asked.stored.map((r) => JSON.stringify([r.review.verdict, r.review.person, r.review.note])))], [JSON.stringify(["reject", true, "It prints [secret] to customers."])]);
	assert.deepEqual([asked.notes[0].verdict, asked.notes[0].reason, asked.notes[0].findings], ["reject", "person", []], "a rejection with nothing found, which no follow-up answers");
	assert.equal(JSON.stringify([asked.logs, asked.notes]).includes("customers"), false, "its reason is in no log and on no work record");
	for (const bad of [{ ...answer, reason: "" }, { ...answer, findings: [{ key: "a", line: "b" }] }, { ...answer, v: 4 }, { ...answer, extra: 1 }]) assert.equal((await reviewed(bad)).verdict, null, JSON.stringify(bad));
	assert.equal((await reviewed({ v: 5, verdict: "approve", head: SHA, findings: [] })).verdict, "approve");
	const older = await reviewed(answer, { capabilities: IMAGE.slice(0, 3) });
	assert.deepEqual([older.input.version, older.verdict], [4, null]);
	assert.doesNotMatch(older.prompt, /`person`, with your reason/);
	assert.equal((await reviewed(answer, { stage: true })).input.version, 4, "an automation's own review merges nothing, so it has no such word");
});

// -- the store and the bar, over a real Valkey ----------------------------------------------------------------------------

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the merge bar's tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires this test";

async function kept(t) {
	const { default: Redis } = await import("ioredis");
	const redis = new Redis(url, { maxRetriesPerRequest: 1 });
	const prefix = `t1315:${randomBytes(6).toString("hex")}`;
	t.after(async () => {
		const keys = await redis.keys(`${prefix}:*`);
		if (keys.length > 0) await redis.del(...keys);
		await redis.quit();
	});
	return { redis, prefix, store: makeMergeGateStore({ redis, prefix }) };
}

test("a class's record keeps one row a run, newest decision first, fifty of them and no end", { skip }, async (t) => {
	const { redis, prefix, store } = await kept(t);
	const digest = "a".repeat(64);
	for (const at of [3, 1, 2]) await store.compare({ digest, cls: "low", row: { run: `r${at}`, at, same: true } });
	await store.compare({ digest, cls: "low", row: { run: "r2", at: 2, same: false } });
	assert.deepEqual((await store.comparedOf(digest, "low")).map((r) => [r.run, r.same]), [["r3", true], ["r2", false], ["r1", true]]);
	assert.deepEqual(await store.comparedOf(digest, "normal"), [], "each class has its own");
	for (let at = 10; at < 70; at++) await store.compare({ digest, cls: "low", row: { run: `r${at}`, at, same: true } });
	const rows = await readMergeCompared(redis, digest, "low", { prefix });
	assert.deepEqual([rows.length, rows[0].at, rows.at(-1).at], [50, 69, 20]);
	assert.equal(await redis.pttl(`${prefix}:compared:${digest}:low`), -1);
	await redis.set(`${prefix}:compared:${digest}:low`, "not json");
	assert.deepEqual(await store.comparedOf(digest, "low"), []);
	await store.compare({ digest, cls: "low", row: { run: "r1", at: 1, same: true } });
	assert.equal((await store.comparedOf(digest, "low")).length, 1);
	await assert.rejects(store.compare({ digest, cls: "person", row: { run: "r", at: 1, same: true } }), TypeError);
	await assert.rejects(store.compare({ digest: "../x", cls: "low", row: { run: "r", at: 1, same: true } }), TypeError);
});

test("ten runs on one pull request are one row, and what the gate merged says more of it than an earlier run's", { skip }, async (t) => {
	const { store } = await kept(t);
	const digest = "b".repeat(64);
	const one = (run, at, more) => store.compare({ digest, cls: "normal", row: { run, at, same: true, change: "github:acme/web#7", ...more } });
	for (let i = 1; i <= 10; i++) await one(`r${i}`, i);
	assert.deepEqual((await store.comparedOf(digest, "normal")).map((r) => r.run), ["r10"]);
	await one("r11", 11, { merged: true });
	await one("r11", 11, { merged: true, same: false });
	await one("r3", 3);
	assert.deepEqual((await store.comparedOf(digest, "normal")).map((r) => [r.run, r.same]), [["r11", false]], "taken back, whatever was agreed on before");
	await one("other", 12, { change: "github:acme/api#7" });
	assert.equal((await store.comparedOf(digest, "normal")).length, 2);
	const decision = { runId: "r", at: 1, outcome: "would-merge", record: digest, change: "github:acme/web#7", facts: {} };
	assert.equal(comparedRowOf(decision, "merged").row.change, "github:acme/web#7");
	assert.equal(mergedRowOf({ ...decision, outcome: "merged" }, false).row.change, "github:acme/web#7");
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /onAfter: async \(\{ runId, after, subject, record \}\) => \{[\s\S]{0,400}mergeGate\.mergeHeld\(\{ runId, held: heldAfter\(after\) \}\)/, "and the worker tells the gate so");
	assert.deepEqual(["stable", "reverted", "red", "unknown"].map(heldAfter), [true, false, false, false]);
});

test("only the very grant that merged is one from before the bar: another on its row, or the same one changed, has to meet it", { skip }, async (t) => {
	const label = (any, grant) => ({ on: { type: "label", any: [any] }, run: { kind: "github", flow: "tidy", mergeGrant: { ...GRANT, from: ["label"], mode: "merge", ...grant } } });
	const at = (...rows) => parseTriggers(text(rows), "t");
	const [was] = at(label("a", {}));
	for (const [name, rows, index, mode] of [
		["changed", [label("a", { paths: ["**"] })], 0, "shadow"],
		["another on its row", [label("b", {}), label("a", {})], 0, "shadow"],
		["the same one, moved", [label("b", {}), label("a", {})], 1, "merge"],
	]) {
		const { store } = await kept(t);
		for (const row of [0, 1]) await store.record({ key: `rule:${row}`, runId: `run-${row}`, decision: { v: 1, runId: `run-${row}`, at: 5, mode: row === 0 ? "merge" : "shadow", digest: row === 0 ? mergeGrantDigest(was) : "c".repeat(64), outcome: "left", reason: "checks-failed", facts: {} } });
		const file = at(...rows);
		assert.equal((await makeMergeBar({ store, entries: () => file }).modeOf(file[index], "normal")).mode, mode, name);
	}
});

test("a grant that merged before the bar goes on until it changes or is put back, and one written later has to meet it", { skip }, async (t) => {
	const { store } = await kept(t);
	const entry = (id, grant) => parseTriggers(text([{ ...entryOf(grant), on: { type: "cron", id, pattern: "0 3 * * *" } }]), "t")[0];
	const [old, never, shadow] = [entry("old", { mode: "merge" }), entry("never", { mode: "merge" }), entry("shadow", { mode: "merge" })];
	const decided = (id, mode, at, grant = { mode: "merge" }) => store.record({ key: `cron:${id}`, runId: `repeat:${id}:${at}`, decision: { v: 1, runId: `repeat:${id}:${at}`, at, mode, digest: mergeGrantDigest(entry(id, grant)), outcome: "left", reason: "checks-failed", facts: {} } });
	await decided("old", "shadow", 1);
	await decided("old", "merge", 2);
	await decided("shadow", "merge", 1);
	await decided("shadow", "shadow", 2);
	let file = [old, never, shadow];
	const bar = () => makeMergeBar({ store, entries: () => file });
	assert.deepEqual(await bar().modeOf(old, "normal"), { mode: "merge" });
	assert.deepEqual(await bar().modeOf(never, "normal"), { mode: "shadow", bar: "not-met" }, "it never merged, so it is not one from before");
	assert.deepEqual(await bar().modeOf(shadow, "normal"), { mode: "shadow", bar: "not-met" }, "its last decision was made in shadow");
	const edited = entry("old", { mode: "merge", maxFiles: 11 });
	assert.deepEqual(await bar().modeOf(edited, "normal"), { mode: "shadow", bar: "not-met" });
	// Marked once: a grant that turns merge mode on later is never taken for one from before.
	await decided("late", "merge", 9);
	file = [entry("late", { mode: "merge" })];
	assert.equal((await bar().modeOf(file[0], "normal")).bar, "not-met");
	assert.deepEqual(await bar().modeOf(old, "normal"), { mode: "merge" }, "it still stands");
	assert.deepEqual(await bar().modeOf(entry("old", {}), "normal"), { mode: "shadow" });
	assert.deepEqual(await bar().modeOf(old, "normal"), { mode: "shadow", bar: "not-met" }, "back in shadow ends it, however that was written");
	for (let i = 0; i < 10; i++) await store.compare({ digest: grantRecordDigest(old), cls: "normal", row: { run: `r${i}`, at: i, same: i > 0 } });
	assert.deepEqual(await bar().modeOf(old, "normal"), { mode: "merge" });
	await store.compare({ digest: grantRecordDigest(old), cls: "normal", row: { run: "r20", at: 20, same: false } });
	await store.compare({ digest: grantRecordDigest(old), cls: "normal", row: { run: "r21", at: 21, same: false } });
	assert.deepEqual(await bar().modeOf(old, "normal"), { mode: "shadow", bar: "not-met" }, "a class that goes wrong is back in shadow by itself");
});
