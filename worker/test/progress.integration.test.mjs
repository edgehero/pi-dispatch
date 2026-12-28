import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { artifactsManifestOf } from "../src/artifacts-record.mjs";
import { collectArtifacts, makeArtifactsReaper } from "../src/artifacts.mjs";
import { makeRedisClient } from "../src/connection.mjs";
import { partAt, partFactOf } from "../src/part-state.mjs";
import { makeAskNotes } from "../src/progress-asks.mjs";
import { PATHS_PER_LOOK, makeProgressLook, makeRunningItems } from "../src/progress-look.mjs";
import { WEEK_PICTURE_KEPT_MS, WEEK_PICTURE_MAX_BYTES, makeWeekPictures } from "../src/progress-picture.mjs";
import { makeProgressStore, progressKeys } from "../src/progress-store.mjs";
import { makePartTests } from "../src/progress-tests.mjs";
import { roadmapKeys } from "../src/roadmap-store.mjs";
import { makeWeekReader } from "../src/week-store.mjs";
import { weekAt } from "../src/week-record.mjs";
import { workAliasKey, workFactsKey, workLabelsKey, workOpenKey } from "../src/work-record.mjs";
import { storeRoadmap } from "./helpers/stored-roadmap.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1668: what is kept of a project's parts, over a real Valkey.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the parts' tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "needs VALKEY_TEST_URL";
const NOW = Date.UTC(2026, 9, 28, 12);
const DAY = 86_400_000;
// Names no other file has: the database is shared, so this one takes away its own keys alone.
const REPO = "progress-lab/web";
const WEB = `github:${REPO}`;
const ref = (n) => `${WEB}#${n}`;
const PARTS = [{ id: "checkout", name: "Checkout", label: "checkout", test: "order something" }, { id: "exports", name: "Exports", files: ["src/export/**"], check: "e2e exports" }, { id: "invoices", name: "Invoices", label: "invoices" }];
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("a picture")]);

async function world(t) {
	const redis = makeRedisClient(url, {});
	const mine = async () => [progressKeys.look, ...(await redis.keys("*progress-lab*"))];
	await redis.del(...(await mine()));
	t.after(async () => { await redis.del(...(await mine())); redis.disconnect(); });
	const w = { redis, clock: NOW, logs: [], project: { id: "progress-lab", members: [WEB], progress: { parts: PARTS, repair: ["bug"] } }, busy: [], running: [], paths: {}, asked: [] };
	const now = () => w.clock;
	const log = (event, fields) => w.logs.push({ event, ...fields });
	w.store = makeProgressStore({ redis, now });
	w.dir = tempDir("week-pictures-");
	w.picturesOn = (host, more = {}) => makeWeekPictures({ storeDir: w.dir, host, store: w.store, zone: async () => "Europe/Amsterdam", now, log, ...more });
	w.pictures = w.picturesOn("mini1");
	w.look = makeProgressLook({
		redis, store: w.store, projects: () => [w.project], pictures: w.pictures, now, log,
		busy: async () => { if (w.busy === null) throw Object.assign(new Error("away"), { code: "away" }); return new Set(w.busy); }, running: async () => new Set(w.running),
		readPaths: async (at) => { w.asked.push(at.number); return w.paths[at.number] ?? null; },
	});
	w.tests = makePartTests({ store: w.store, projects: () => [w.project], pictures: w.pictures, known: w.look.known, now, log });
	w.state = async (id) => { const part = (await w.store.parts("progress-lab", [id])).get(id); return partAt(part, w.clock); };
	w.task = async (n, facts, labels) => {
		await redis.zadd(workOpenKey("progress-lab"), 1, ref(n));
		await redis.set(workFactsKey(ref(n)), JSON.stringify({ item: ref(n), itemState: "open", runs: 0, pr: null, ...facts }));
		if (labels) await redis.set(workLabelsKey(ref(n)), JSON.stringify(labels));
	};
	w.lookAgain = async () => { await redis.del(progressKeys.look); w.clock += 1000; return w.look.tick(); };
	return w;
}

test("a part is planned from the roadmap or the line, built by a run or an open pull request, and a merge makes nothing work", { skip }, async (t) => {
	const w = await world(t);
	await w.look.tick();
	assert.deepEqual(await Promise.all(PARTS.map(async (p) => (await w.state(p.id)).state)), ["none", "none", "none"]);
	await storeRoadmap(w.redis, "progress-lab", { lanes: { now: ["github:Progress-Lab/web#7"] } }, w.clock);
	await w.redis.set(roadmapKeys("progress-lab").items, JSON.stringify({ items: [{ ref: "github:Progress-Lab/web#7", kind: "issue", labels: ["invoices"] }] }));
	await w.task(1, {}, ["checkout"]);
	await w.lookAgain();
	assert.deepEqual([(await w.state("invoices")).state, (await w.state("checkout")).state], ["planned", "planned"], "on the roadmap, and followed with nothing run");
	w.running = w.busy = ["github:Progress-Lab/Web#1"];
	await w.lookAgain();
	assert.equal((await w.state("checkout")).state, "building");
	w.running = w.busy = [];
	await w.task(1, { runs: 1, itemState: "closed", pr: { number: 11, state: "merged", movedAt: 5 } }, ["checkout"]);
	await w.lookAgain();
	assert.equal((await w.state("checkout")).state, "building", "merged, and nothing says yet that it works");
	assert.equal((await w.store.parts("progress-lab", ["checkout"])).get("checkout").open, 0);
});

test("a part told by its files alone starts when a pull request touches one, read once for each time it moved", { skip }, async (t) => {
	const w = await world(t);
	await w.task(2, { runs: 1 });
	await w.lookAgain();
	assert.equal((await w.state("exports")).state, "none", "an issue names no file");
	w.paths[22] = { paths: ["src/export/pdf.js"], whole: true };
	await w.task(2, { runs: 1, pr: { number: 22, state: "open", movedAt: 1 } });
	await w.lookAgain();
	await w.lookAgain();
	assert.equal((await w.state("exports")).state, "building");
	assert.deepEqual(w.asked, [22], "asked once");
	await w.task(2, { runs: 1, pr: { number: 22, state: "open", movedAt: 2 } });
	await w.lookAgain();
	assert.deepEqual(w.asked, [22, 22], "and again once it moved");
	for (let n = 100; n < 130; n++) await w.task(n, { runs: 1, pr: { number: n, state: "open", movedAt: 1 } });
	w.asked = [];
	await w.lookAgain();
	assert.equal(w.asked.length, PATHS_PER_LOOK, "a look asks a forge so many times and no more");
	w.project = { ...w.project, progress: { parts: [PARTS[0]], repair: [] } };
	w.asked = [];
	await w.lookAgain();
	assert.deepEqual(w.asked, [], "a project whose parts name no file asks nothing");
});

test("a pull request that closes an issue is that issue's, and one worker looks in five minutes", { skip }, async (t) => {
	const w = await world(t);
	await w.redis.set(roadmapKeys("progress-lab").items, JSON.stringify({ items: [{ ref: ref(3), kind: "issue", labels: ["checkout"] }, { ref: ref(31), kind: "pr", number: 31, closes: [ref(3)], labels: [], updatedAt: 4 }] }));
	assert.equal(await w.look.tick(), 1);
	assert.equal((await w.state("checkout")).state, "building", "a person's own pull request builds it too");
	assert.equal(await w.look.tick(), 0, "the claim stands");
	await w.redis.set(workAliasKey(ref(40)), ref(4));
	await w.redis.set(workLabelsKey(ref(4)), JSON.stringify(["invoices"]));
	w.running = w.busy = [ref(40)];
	await w.lookAgain();
	assert.equal((await w.state("invoices")).state, "building", "a job on the pull request is its issue's");
});

test("a look that can not read everything changes nothing", { skip }, async (t) => {
	const w = await world(t);
	await w.task(1, { runs: 0 }, ["checkout"]);
	await w.lookAgain();
	const before = await w.redis.get(progressKeys.part("progress-lab", "checkout"));
	await w.redis.zrem(workOpenKey("progress-lab"), ref(1));
	w.busy = null;
	await w.lookAgain();
	assert.equal(await w.redis.get(progressKeys.part("progress-lab", "checkout")), before);
	assert.deepEqual(w.logs.at(-1), { event: "parts_not_looked_at", project: null, code: "away" });
	assert.deepEqual([...(await makeRunningItems({ queues: async () => [{ getJobs: async (states) => (assert.deepEqual(states, ["active"]), [{ data: "a" }, null]) }], refOf: (d) => d ?? null })())], ["a"]);
});

test("a failed test that names a part breaks it, the next passed one puts it right with its fix, each said once", { skip }, async (t) => {
	const w = await world(t);
	const at = { kind: "github", repo: REPO, automation: "main", sha: "a".repeat(40) };
	await w.tests.tested({ ...at, runId: "r1", rows: [{ id: "checkout", result: "works" }, { id: "exports", result: "not-tested" }, { id: "gone", result: "works" }] });
	assert.equal((await w.state("checkout")).state, "works");
	const exports = await w.state("exports");
	assert.deepEqual([exports.state, exports.untested], ["none", { since: null }], "a test that says nothing of a part moves nothing");
	w.clock += DAY;
	const broke = { ...at, runId: "r2", rows: [{ id: "checkout", result: "broke", what: "pay answers 500" }], suspects: [{ number: 214 }] };
	await w.tests.tested(broke);
	w.clock += DAY;
	await w.tests.tested(broke);
	const state = await w.state("checkout");
	assert.deepEqual([state.state, state.since, state.steps.at(-1).fact.line, state.steps.at(-1).fact.merges], ["broke", w.clock - DAY, "pay answers 500", [214]], "the same run again moves nothing");
	await w.tests.tested({ ...at, runId: "r3", rows: [{ id: "checkout", result: "works" }], fix: { number: 221, round: 2 } });
	assert.deepEqual([(await w.state("checkout")).state, (await w.state("checkout")).steps.at(-1).fact.fix], ["works", 221]);
	assert.equal(await w.redis.exists(progressKeys.part("progress-lab", "gone")), 0, "a part the project does not name gets nothing");
	await w.tests.tested({ ...at, repo: "acme/other", runId: "r4", rows: [{ id: "checkout", result: "broke", what: "x" }] });
	assert.equal((await w.state("checkout")).state, "works", "another repository's test");
});

test("a repository's own checks speak only for the part that names one", { skip }, async (t) => {
	const w = await world(t);
	const at = { kind: "github", repo: REPO, automation: "main" };
	await w.tests.checked({ ...at, sha: "a".repeat(40), passed: ["build", "e2e  exports"], failed: [] });
	assert.deepEqual([(await w.state("exports")).state, (await w.state("checkout")).state], ["works", "none"]);
	await w.tests.checked({ ...at, sha: "b".repeat(40), passed: ["build"], failed: ["e2e exports"] });
	assert.equal((await w.state("exports")).steps.at(-1).fact.line, "the check e2e exports failed");
	await w.tests.checked({ ...at, sha: "c".repeat(40), passed: ["build"], failed: [] });
	assert.equal((await w.state("exports")).state, "broke", "a check that did not run says nothing");
	const silent = async () => (await w.store.parts("progress-lab", ["exports"])).get("exports").facts.filter((f) => f.k === "silent").length;
	assert.equal(await silent(), 1);
	await w.tests.checked({ ...at, sha: "d".repeat(40), passed: ["build"], failed: ["lint"], waiting: ["e2e exports"] });
	assert.equal(await silent(), 1, "one that still runs is told when it ends");
	const lines = [];
	const lost = makePartTests({ store: { note: async () => { throw new Error("away"); } }, projects: () => [w.project], log: (event, more) => lines.push([event, more]) });
	await lost.checked({ ...at, sha: "e".repeat(40), passed: ["e2e exports"], failed: [] });
	assert.deepEqual(lines, [["part_fact_not_kept", { project: "progress-lab", code: "error" }]], "without the part's id, which has its name in it");
});

test("a merge that was taken back breaks the parts its task belongs to, and no other", { skip }, async (t) => {
	const w = await world(t);
	await w.redis.set(workLabelsKey(ref(1)), JSON.stringify(["checkout"]));
	for (const id of ["checkout", "invoices"]) await w.store.note("progress-lab", id, { k: "marked", at: NOW - DAY, by: "sam" });
	const back = { kind: "github", repo: REPO, item: ref(1), pull: 11, at: NOW };
	await w.tests.takenBack(back);
	await w.tests.takenBack(back);
	assert.deepEqual([(await w.state("checkout")).state, (await w.state("invoices")).state], ["broke", "works"]);
	assert.equal((await w.store.parts("progress-lab", ["checkout"])).get("checkout").facts.filter((f) => f.k === "taken").length, 1);
});

test("a question, an approval and a To do count once each time they are asked, and what a council settled does not", { skip }, async (t) => {
	const w = await world(t);
	const notes = makeAskNotes({ store: w.store, projects: () => [w.project], now: () => w.clock });
	const record = (id, generation, more = {}) => ({ id, generation, kind: "github", repo: REPO, ...more });
	const answers = [];
	const questions = notes.questions({ publish: async () => answers.shift(), settle: async () => answers.shift(), giveBack: async () => answers.shift(), read: () => "as it was" });
	const count = () => w.store.askedIn("progress-lab", NOW - DAY, NOW + DAY);
	for (const answer of [
		{ ok: true, role: "opened", record: record("q1", 1) }, { ok: true, role: "unchanged", record: record("q1", 1) }, { ok: true, role: "re-asked", record: record("q1", 2, { same: { from: 1, to: 2 } }) },
		{ ok: true, role: "re-asked", record: record("q1", 3) }, { ok: false, refused: "question-rate" }, { ok: true, role: "opened", record: { ...record("q2", 1), repo: "acme/other" } }, { ok: true, role: "opened", record: record("shop-1", 1, { kind: "local", repo: "progress-lab" }) },
	]) { answers.push(answer); assert.equal(await questions.publish({}), answer, "the answer is the store's own"); }
	assert.equal(await count(), 3, "the first ask, the one with other words, and the folder's");
	const approvals = notes.approvals({ publish: async () => ({ ok: true, request: { requestId: "a1", kind: "github", repo: REPO } }), settle: async () => ({ ok: true, request: { requestId: "a1", kind: "github", repo: REPO } }) });
	await approvals.publish({}, { sentBack: "no" });
	assert.equal(await count(), 3, "one that went straight back waited for nobody");
	await approvals.publish({});
	assert.equal(await count(), 4);
	await approvals.settle({});
	answers.push({ ok: true, record: record("q1", 3) });
	await questions.settle({});
	assert.equal(await count(), 2);
	for (const back of [{ ok: false, refused: "x" }, { ok: true, record: record("q1", 3, { state: "claimed" }) }]) { answers.push(back); assert.equal(await questions.giveBack({}), back); }
	assert.equal(await count(), 2);
	for (const id of ["q1", "shop-1"]) { answers.push({ ok: true, record: { ...record(id, id === "q1" ? 3 : 1, { state: "open" }), ...(id === "shop-1" && { kind: "local", repo: "progress-lab" }) } }); await questions.giveBack({}); }
	assert.equal(await count(), 3, "the council's run never started, so a person has to look; one a person answered counted already");
	assert.equal(questions.read(), "as it was");
	const broken = makeAskNotes({ store: { asked: async () => { throw new Error("away"); } }, projects: () => [w.project] }).questions({ publish: async () => ({ ok: true, role: "opened", record: record("q9", 1) }) });
	assert.equal((await broken.publish({})).ok, true, "a question is asked whatever becomes of the count");
});

test("the picture of a week: the newest stands, a year is kept, and the reaper of the runs' files leaves it", { skip }, async (t) => {
	const w = await world(t);
	const run = (jobId, files) => {
		const dir = tempDir("artifacts-");
		for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
		collectArtifacts({ dir, storeDir: w.dir, jobId, limits: { maxFiles: 9, maxFileBytes: 9e6, maxRunBytes: 9e7 }, retentionDays: 1, now: () => w.clock });
		const manifest = artifactsManifestOf(readFileSync(join(w.dir, jobId, "manifest.json"), "utf8"));
		return w.tests.looked({ kind: "github", repo: REPO, jobId, files: manifest.files, what: "main" });
	};
	const { week } = weekAt(NOW, "Europe/Amsterdam");
	await run("main-1", { "a.png": PNG, "Screen.png": Buffer.concat([PNG, Buffer.from("!")]), "notes.txt": "x" });
	let [picture] = await w.store.pictures("progress-lab", [week]);
	assert.deepEqual([picture.host, picture.name, picture.type, picture.size, picture.what, picture.run], ["mini1", "screen.png", "image/png", PNG.length + 1, "main", "main-1"], "the one named screen");
	const folder = join(w.dir, ".weeks", `progress-lab.${week}`);
	const manifest = artifactsManifestOf(readFileSync(join(folder, "manifest.json"), "utf8"));
	assert.deepEqual([manifest.v, manifest.files[0].request, manifest.files[0].sha256], [2, true, picture.sha256], "an operator's alone, to a reader of any release");
	w.clock += 1000;
	await run("main-2", { "b.png": PNG, "big.png": Buffer.concat([PNG, Buffer.alloc(WEEK_PICTURE_MAX_BYTES)]) });
	[picture] = await w.store.pictures("progress-lab", [week]);
	assert.deepEqual([picture.size, picture.run], [PNG.length, "main-2"], "the newest, and never one past the limit");
	await run("main-3", { "notes.txt": "no image" });
	assert.equal((await w.store.pictures("progress-lab", [week]))[0].run, "main-2");
	assert.equal(await w.store.keepPicture("progress-lab", week, { ...picture, run: "older", at: NOW - 1 }), false, "an older one takes no place");
	const bytes = readFileSync(join(folder, "files", picture.name));
	assert.equal(await w.pictures.fromRun({ project: "progress-lab", jobId: "main-1", files: artifactsManifestOf(readFileSync(join(w.dir, "main-1", "manifest.json"), "utf8")).files, at: NOW }), false);
	assert.deepEqual(readFileSync(join(folder, "files", picture.name)), bytes, "nor on the disk");
	await makeArtifactsReaper({ storeDir: w.dir, retentionDays: 1, now: () => w.clock + 30 * DAY })();
	assert.deepEqual([existsSync(join(w.dir, "main-2")), existsSync(folder)], [false, true]);
	mkdirSync(join(w.dir, ".weeks", ".tmp-left"));
	utimesSync(join(w.dir, ".weeks", ".tmp-left"), 1, 1);
	assert.equal(w.pictures.sweep(), 1);
	w.clock += WEEK_PICTURE_KEPT_MS + DAY;
	assert.equal(w.pictures.sweep(), 1);
	assert.deepEqual(readdirSync(join(w.dir, ".weeks")), []);
	assert.equal(makeWeekPictures({ storeDir: null, host: "mini1", store: w.store }).on, false);
});

test("a photo a person added waits for a machine that keeps files, and is gone from Valkey once it has it", { skip }, async (t) => {
	const w = await world(t);
	await w.store.leavePhoto("progress-lab", { data: PNG.toString("base64"), type: "image/png", at: NOW, by: "sam" });
	assert.equal(await makeWeekPictures({ storeDir: null, host: "mini2", store: w.store }).takePhoto("progress-lab"), false);
	assert.equal(await w.store.photoWaits("progress-lab"), true, "one that keeps none leaves it");
	await w.redis.set(progressKeys.look, "another worker looks");
	await w.look.tick();
	const { week } = weekAt(NOW, "Europe/Amsterdam");
	assert.deepEqual([(await w.store.pictures("progress-lab", [week]))[0].by, await w.store.photoWaits("progress-lab")], ["sam", false], "whoever looks now");
	await w.store.leavePhoto("progress-lab", { data: Buffer.from("<html>").toString("base64"), type: "image/png", at: NOW + 5, by: "sam" });
	await w.look.tick();
	assert.deepEqual([(await w.store.pictures("progress-lab", [week]))[0].at, await w.store.photoWaits("progress-lab")], [NOW, false], "what is no image is never a picture");
});

test("two workers that write one part at the same time lose nothing, and what a newer release wrote is left alone", { skip }, async (t) => {
	const w = await world(t);
	await Promise.all(Array.from({ length: 6 }, (_, i) => w.store.note("progress-lab", "checkout", { k: i % 2 ? "failed" : "passed", at: NOW + i * 1000, run: `r${i}` })));
	assert.equal((await w.store.parts("progress-lab", ["checkout"])).get("checkout").facts.length, 6);
	const newer = JSON.stringify({ v: 2, named: 1, facts: [], more: true });
	await w.redis.set(progressKeys.part("progress-lab", "checkout"), newer);
	assert.deepEqual(await w.store.note("progress-lab", "checkout", { k: "marked", at: NOW, by: "sam" }), { unread: true });
	assert.equal(await w.redis.get(progressKeys.part("progress-lab", "checkout")), newer);
	assert.equal(partFactOf({ k: "passed", at: NOW, run: "a b" }).run, undefined);
});

test("the week that runs is read with its parts, and a project without them gets the record it always got", { skip }, async (t) => {
	const w = await world(t);
	const at = { kind: "github", repo: REPO, automation: "main", sha: "a".repeat(40) };
	await w.look.tick();
	await w.tests.tested({ ...at, runId: "r1", rows: [{ id: "checkout", result: "works" }] });
	await w.store.asked("progress-lab", "q1:1", NOW);
	const reader = makeWeekReader({ redis: w.redis, logsDir: "/nowhere", localHost: "mini1", now: () => w.clock + 1, liveHosts: async () => new Set(["mini1"]), readRecords: async () => ({ records: [], mirrorState: "ok", coverage: { skipped: 0, localHosts: ["mini1"], local: { fromMs: 0 }, hosts: [] } }) });
	const weeks = [weekAt(NOW, "Europe/Amsterdam")];
	const [record] = await reader.read({ project: w.project, weeks });
	assert.deepEqual(record.progress.parts.map((p) => [p.name, p.state]), [["Checkout", "works"], ["Exports", "none"], ["Invoices", "none"]]);
	assert.equal(record.progress.asked, 1);
	const [plain] = await reader.read({ project: { id: "progress-lab", members: [WEB] }, weeks });
	const { progress: _parts, ...rest } = record;
	assert.deepEqual(plain, rest);
});
