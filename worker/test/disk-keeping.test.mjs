// Issue #1422: what the planner is told of the deployment. A source that did not read whole must stop every removal, since
// "nobody names this image" is only true where everybody was asked.
import assert from "node:assert/strict";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { deploymentOf, isRunOf, keptRuns, makeDiskKeeping, QUEUED_READ_MAX, readReferences, readUsageNow, SANDBOX_YOUNG_MS, sandboxHoldsNow } from "../src/disk-keeping.mjs";
import { namedImages } from "../src/disk-plan.mjs";
import { makeFolderTasks } from "../src/folder-tasks.mjs";
import { makeNewTasks } from "../src/new-task.mjs";
import { SANDBOX_MANIFEST } from "../src/sandbox-store.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.parse("2026-12-23T12:00:00Z");
const OLD = "2026-12-20T00:00:00Z";
const questions = (records = [], over = {}) => ({
	openIds: async () => ({ ok: true, ids: records.map((r) => r.id), total: records.length }),
	readMany: async () => ({ ok: true, records: new Map(records.map((r) => [r.id, r])) }), ...over,
});
const queueOf = (jobs) => ({ getJobs: async (states) => { assert.deepEqual([...states].sort(), ["active", "delayed", "paused", "prioritized", "waiting"]); return jobs; } });
function site({ manifests = {}, triggers = true } = {}) {
	const dir = tempDir("pi-disk-keeping-");
	const sandboxDir = join(dir, "sandboxes"), triggersPath = join(dir, "triggers.json");
	mkdirSync(sandboxDir);
	if (triggers) writeFileSync(triggersPath, JSON.stringify({ version: 1, triggers: [] }));
	for (const [name, manifest] of Object.entries(manifests)) {
		mkdirSync(join(sandboxDir, name));
		writeFileSync(join(sandboxDir, name, SANDBOX_MANIFEST), JSON.stringify(manifest));
	}
	return { dir, sandboxDir, triggersPath };
}
const base = (s, over = {}) => ({ jobImage: "job:1", triggersPath: s.triggersPath, sandboxDir: s.sandboxDir, queues: [queueOf([])], questions: questions(), ...over });

test("every source that names an image is read: automations switched off too, residents, kept runs, jobs in line, lost jobs and open questions", async () => {
	const s = site({ manifests: { "gh-1": { jobId: "gh-1", image: "job:kept", createdAt: OLD } } });
	writeFileSync(s.triggersPath, JSON.stringify({ version: 24, triggers: [
		{ off: true, on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/proj", flow: "tidy", task: "tidy", image: "job:off" } },
	] }));
	const got = await readReferences(base(s, {
		queues: [queueOf([{ id: "1", data: { image: "job:queued" } }]), queueOf([{ id: "2", data: {} }])],
		lostJobs: async () => [{ id: "3", data: { image: "job:lost" } }],
		questions: questions([{ id: "q1", continueJob: { image: "job:question" } }]),
		folderTasks: { rows: async () => [{ item: "t1", task: { options: { image: "job:task" } } }, { item: "t2", task: { closed: true, options: { image: "job:over" } } }, { item: "t3", task: {} }] },
		newTasks: { rows: async () => [{ id: "n1", ask: { state: "asked", options: { image: "job:ask" } } }, { id: "n2", ask: { state: "started", options: { image: "job:made" } } }] },
	}));
	assert.equal(got.unread, undefined, JSON.stringify(got));
	assert.equal(got.jobImage, "job:1");
	assert.deepEqual(namedImages(got).map((n) => [n.ref, n.by.what]), [["job:1", "default"], ["job:off", "trigger"], ["job:kept", "sandbox"], ["job:queued", "queued"], ["job:lost", "queued"], ["job:question", "question"], ["job:task", "task"], ["job:ask", "task"]]);
	assert.deepEqual(got.sandboxes, [{ jobId: "gh-1", image: "job:kept" }]);
	assert.deepEqual(got.queued.map((q) => q.image), ["job:queued", undefined, "job:lost"]);
	assert.deepEqual(got.questions, [{ id: "q1", image: "job:question" }]);
	assert.deepEqual((await readReferences(base(site()))).triggers, [], "a worker that started without the file has no automation");
});
test("the two task stores answer in the shapes the reader expects", async () => {
	// The real stores over a hash: a shape read wrong here would stop every removal, or miss an image.
	const rows = new Map();
	const redis = { hgetall: async (key) => rows.get(key) ?? {}, time: async () => ["1", "0"], hget: async () => null, eval: async () => null };
	const both = { folderTasks: makeFolderTasks({ redis }), newTasks: makeNewTasks({ redis }) };
	assert.deepEqual((await readReferences(base(site(), both))).tasks, []);
	const hgetall = redis.hgetall;
	redis.hgetall = async (key) => (assert.match(key, /task/), { x: "{}" });
	assert.deepEqual(await readReferences(base(site(), both)), { unread: "tasks" });
	redis.hgetall = hgetall;
});
test("a source that does not read whole says which, and nothing else", async () => {
	const s = site();
	writeFileSync(s.triggersPath, "{ not json");
	assert.deepEqual(await readReferences(base(s)), { unread: "triggers" });
	const t = site();
	const many = Array.from({ length: QUEUED_READ_MAX + 1 }, (_, i) => ({ id: String(i), data: {} }));
	assert.deepEqual(await readReferences(base(t, { queues: [queueOf(many)] })), { unread: "queue" });
	assert.deepEqual(await readReferences(base(t, { queues: [{ getJobs: async () => { throw new Error("down"); } }] })), { unread: "queue" });
	assert.deepEqual(await readReferences(base(t, { lostJobs: async () => { throw new Error("down"); } })), { unread: "queue" });
	for (const [why, q] of [
		["refused", questions([], { openIds: async () => ({ refused: "x" }) })], ["thrown", questions([], { openIds: async () => { throw new Error("down"); } })],
		["more than were listed", questions([], { openIds: async () => ({ ok: true, ids: ["q1"], total: 2 }) })],
		["a newer release's", questions([{ id: "q1", newer: true }])], ["one unreadable", questions([{ id: "q1" }], { readMany: async () => ({ refused: "state-invalid" }) })],
	]) assert.deepEqual(await readReferences(base(t, { questions: q })), { unread: "questions" }, why);
	for (const rows of [async () => [{ item: "t1", id: "t1", task: null, ask: null }], async () => { throw new Error("down"); }]) for (const store of ["folderTasks", "newTasks"]) assert.deepEqual(await readReferences(base(t, { [store]: { rows } })), { unread: "tasks" }, store);
	const eio = { readdirSync: () => { throw Object.assign(new Error("io"), { code: "EIO" }); }, readFileSync: () => JSON.stringify({ version: 1, triggers: [] }) };
	assert.deepEqual(await readReferences(base(t, { fs: eio })), { unread: "sandboxes" });
	// Missing is not empty: the disk it is on may not be mounted.
	assert.deepEqual(await readReferences(base(site({ triggers: false }))), { unread: "triggers" });
	assert.deepEqual(await readReferences(base(t, { sandboxDir: join(t.dir, "none") })), { unread: "sandboxes" });
	assert.equal((await readReferences(base(t, { sandboxDir: join(t.dir, "none"), sandboxDirSet: false }))).unread, undefined);
	for (const half of ["", '{"jobId":"a","ima', "[]", null]) {
		const u = site({ manifests: { a: {} } });
		if (half === null) rmSync(join(u.sandboxDir, "a", SANDBOX_MANIFEST));
		else writeFileSync(join(u.sandboxDir, "a", SANDBOX_MANIFEST), half);
		assert.deepEqual(await readReferences(base(u)), { unread: "sandboxes" }, String(half));
	}
	const u = site();
	writeFileSync(join(u.sandboxDir, ".DS_Store"), "x");
	assert.deepEqual((await readReferences(base(u))).sandboxes, [], "a file is no kept run");
});
test("a kept run stays while a question of its run is open, and while it is young", async () => {
	const open = questions([{ id: "q1", askedRunId: "gh-2", runs: ["gh-1", "gh-2"] }]);
	const holds = await sandboxHoldsNow({ questions: open, now: () => AT });
	const old = { createdAt: OLD };
	for (const name of ["gh-1", "gh-2", "gh-2.attempt-2", "gh-2.r1"]) assert.equal(holds(name, { ...old, jobId: "x" }), true, name);
	assert.equal(holds("folder", { ...old, jobId: "gh-2" }), true, "by its manifest");
	for (const name of ["gh-3", "gh-20", "gh"]) assert.equal(holds(name, { ...old, jobId: name }), false, name);
	assert.equal(holds("gh-9", { jobId: "gh-9", createdAt: new Date(AT - SANDBOX_YOUNG_MS + 1).toISOString() }), true);
	assert.equal(holds("gh-9", { jobId: "gh-9", createdAt: new Date(AT - SANDBOX_YOUNG_MS - 1).toISOString() }), false);
	await assert.rejects(() => sandboxHoldsNow({ questions: questions([], { openIds: async () => ({ refused: "x" }) }), now: () => AT }));
	assert.equal(isRunOf("gh-1", []), false);
});
test("the split says what may go, and says null where it did not read", async () => {
	const s = site({ manifests: { a: { jobId: "a", createdAt: OLD }, b: { jobId: "b", createdAt: OLD, keepUntil: "2027-01-01T00:00:00Z" }, c: { jobId: "c", createdAt: OLD } } });
	for (const n of ["a", "b", "c"]) writeFileSync(join(s.sandboxDir, n, "f"), "x".repeat(20_000));
	const docker = { usage: async () => ({ cache: 900, cacheOld: 400, valkey: 7, images: 1000, volumes: 27, containers: 5, unique: { old: 100, now: 200, theirs: 300 } }) };
	const plan = { remove: [{ id: "old" }], keep: [{ id: "now", reason: "named" }, { id: "theirs", reason: "not-marked" }] };
	const read = (over = {}) => readUsageNow({ plan, docker, cacheHours: 72, sandboxDir: s.sandboxDir, retentionHours: 24, runDirs: [], holds: async () => (name) => name === "c", ...over }).then((rows) => Object.fromEntries(rows.map((r) => [r.id, r])));
	const got = await read();
	assert.deepEqual([got["build-cache"].bytes, got["build-cache"].removable], [900, 400]);
	assert.deepEqual([got["job-images"].bytes, got["job-images"].removable], [300, 100]);
	assert.deepEqual([got.valkey.bytes, got.valkey.removable, got["docker-other"].bytes, got["docker-other"].removable], [7, 0, 700 + 20 + 5, 0]);
	assert.ok(got.sandboxes.removable > 0 && got.sandboxes.removable * 3 <= got.sandboxes.bytes + 1, "one of the three: not the pinned one, nor the one with a question");
	const none = await read({ plan: null, docker: { usage: async () => null }, holds: async () => { throw new Error("no"); } });
	for (const use of ["build-cache", "job-images", "docker-other"]) assert.deepEqual([none[use].bytes, none[use].removable === 0 ? null : none[use].removable], [null, null], use);
	assert.equal(none.sandboxes.removable, null);
	assert.deepEqual(Object.keys(await read({ docker: null, plan: null })), ["sandboxes", "run-files"], "no Docker venue, no Docker rows");
	assert.equal(keptRuns(join(s.dir, "none")), null, "a folder somebody chose: its disk may not be mounted");
	assert.deepEqual(keptRuns(join(s.dir, "none"), { set: false }), [], "the default one is made by the first run that is kept");
	assert.equal(keptRuns(s.triggersPath, { set: false }), null, "no folder at all is still not read");
});
test("a survey names exactly what a clean up would take, and what it could not read", async () => {
	const s = site({ manifests: { a: { jobId: "a", createdAt: OLD }, b: { jobId: "b", createdAt: OLD, keepUntil: "2027-01-01T00:00:00Z" } } });
	const make = (store, exec) => makeDiskKeeping({
		config: { workerName: "mini1", diskLowPercent: 15, diskCriticalPercent: 5, diskLowGb: 30, diskCriticalGb: 10, buildCacheKeepHours: 72, backends: exec ? ["local"] : ["podman"], jobImage: "job:1", sandboxDir: s.sandboxDir, sandboxRetentionHours: 24, defaultBackend: "local" },
		redis: { hgetall: async () => ({}) }, deployDir: s.dir, triggersPath: s.triggersPath, queues: [], queueOf: () => null, questions: store, backends: { containerGone: async () => null, containerName: () => "x" },
		reapSandboxes: async () => ({}), reapRunFiles: async () => {}, supervisor: () => null, notice: () => {}, tell: () => {}, giveUp: () => {}, afterRetry: () => {}, log: () => {}, now: () => AT, ...(exec ? { exec } : {}),
	});
	const got = await make(questions()).survey();
	assert.deepEqual([got.sandboxes, got.images, got.unread], [["a"], [], []]);
	const blind = await make(questions([], { openIds: async () => ({ refused: "x" }) }), async () => ({ code: null, stdout: "", stderr: "", ended: "error" })).survey();
	assert.deepEqual([blind.sandboxes, blind.images, blind.unread], [null, null, ["docker", "questions"]]);
});

test("a triggers file that is missing is not read, also where the worker started without it", async () => {
	const s = site({ triggers: false });
	const daemon = async (args) => ({ code: 0, stderr: "", ended: "close", stdout: args[0] === "image" && args[1] === "inspect" ? "sha256:" + "1".repeat(64) : "" });
	const make = () => makeDiskKeeping({
		config: { workerName: "mini1", diskLowPercent: 15, diskCriticalPercent: 5, diskLowGb: 30, diskCriticalGb: 10, buildCacheKeepHours: 72, backends: ["local"], jobImage: "job:1", sandboxDir: s.sandboxDir, sandboxRetentionHours: 24, defaultBackend: "local" },
		redis: { hgetall: async () => ({}) }, deployDir: s.dir, triggersPath: s.triggersPath, queues: [], queueOf: () => null, questions: questions(), backends: { containerGone: async () => null, containerName: () => "x" },
		reapSandboxes: async () => ({}), reapRunFiles: async () => {}, supervisor: () => null, notice: () => {}, tell: () => {}, giveUp: () => {}, afterRetry: () => {}, log: () => {}, now: () => AT, exec: daemon,
	});
	const without = make();
	assert.deepEqual((await without.survey()).unread, ["triggers"]);
	writeFileSync(s.triggersPath, JSON.stringify({ version: 1, triggers: [] }));
	const having = make();
	for (const k of [without, having]) assert.deepEqual((await k.survey()).unread, []);
	rmSync(s.triggersPath);
	for (const k of [without, having]) assert.deepEqual((await k.survey()).unread, ["triggers"]);
});

test("what this deployment uses is said again as a file that names it changes, and once a change", async (t) => {
	const s = site();
	writeFileSync(s.triggersPath, JSON.stringify({ version: 1, triggers: [] }));
	const projectsFile = join(s.dir, "projects.json");
	let up = true, claims = 0;
	const daemon = async (args) => {
		if (!up) return { code: null, stderr: "", ended: "error", stdout: "" };
		if (args[0] === "volume" && args[1] === "create") claims++;
		return { code: 0, stderr: "", ended: "close", stdout: args[0] === "image" && args[1] === "inspect" ? "sha256:" + "1".repeat(64) : "" };
	};
	t.mock.timers.enable({ apis: ["setInterval"] });
	const keeping = makeDiskKeeping({
		config: { workerName: "mini1", diskLowPercent: 15, diskCriticalPercent: 5, diskLowGb: 30, diskCriticalGb: 10, buildCacheKeepHours: 72, backends: ["local"], jobImage: "job:1", sandboxDir: s.sandboxDir, sandboxRetentionHours: 24, defaultBackend: "local", projectsFile },
		redis: { hgetall: async () => ({}), smembers: async () => [] }, deployDir: s.dir, triggersPath: s.triggersPath, queues: [], queueOf: () => null, questions: questions(), backends: { containerGone: async () => null, containerName: () => "x" },
		reapSandboxes: async () => ({}), reapRunFiles: async () => {}, supervisor: () => null, notice: () => {}, tell: () => {}, giveUp: () => {}, afterRetry: () => {}, log: () => {}, now: () => AT, exec: daemon,
		guardSeams: { setTimeoutFn: () => 0, clearTimeoutFn: () => {}, paths: [], docker: null },
	});
	keeping.start();
	const turn = async () => { t.mock.timers.tick(30_000); await new Promise((r) => setTimeout(r, 30)); return claims; };
	assert.equal(await turn(), 0, "nothing changed since the start");
	writeFileSync(s.triggersPath, JSON.stringify({ version: 1, triggers: [ ] }) + "\n");
	assert.equal(await turn(), 1);
	assert.equal(await turn(), 1);
	writeFileSync(projectsFile, "[]");
	assert.equal(await turn(), 2);
	up = false;
	writeFileSync(join(s.dir, ".pi-dispatch-images.json"), JSON.stringify({ version: 1, images: {} }));
	assert.equal(await turn(), 2);
	up = true;
	assert.equal(await turn(), 3, "a daemon that was away is told later");
	await keeping.close();
});

test("a deployment is its folder, and its workers share one image list", () => {
	const a = tempDir("pi-disk-deploy-"), b = tempDir("pi-disk-deploy-");
	assert.deepEqual(deploymentOf(a, ""), deploymentOf(a, ""));
	assert.notEqual(deploymentOf(a, "").list, deploymentOf(b, "").list);
	assert.equal(deploymentOf(a, "x").list, deploymentOf(a, "y").list);
	assert.notEqual(deploymentOf(a, "x").by, deploymentOf(a, "y").by);
});
