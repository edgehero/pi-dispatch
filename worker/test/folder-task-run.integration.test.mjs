import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import * as realFsp from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import { parseConnection } from "../src/connection.mjs";
import { FOLDER_CHANGE_REQUEST_PREFIX, folderChangeAnswerOf, folderKeptAnswerOf, makeFolderApply, readFolderChange, readFolderLook, serveFolderChanges } from "../src/folder-apply-operation.mjs";
import { applyChange } from "../src/folder-apply.mjs";
import { folderLookOf, lookAtFolder, makeFolderLook, makeRefusesFolder } from "../src/folder-look.mjs";
import { FOLDER_TASK_AGREE_MS, FOLDER_TASK_LOOK_MS, FOLDER_TASK_UNSEEN_MS, folderTaskJobFields, makeFolderTaskTaker } from "../src/folder-task-taker.mjs";
import { FOLDER_SAID_FILE, folderTaskWords, makeFolderTaskRuntime } from "../src/folder-task-runtime.mjs";
import { FOLDER_KEPT_MS, FOLDER_TASK_ASK_MS, FOLDER_WRITING_MS, againStep, askApplyStep, askPutBackStep, dropStep, endedStep, makeFolderTasks } from "../src/folder-tasks.mjs";
import { withJobDataVersion } from "../src/job-data-version.mjs";
import { localShort } from "../src/local-item.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { enqueueFolderTaskJob, makeQueue } from "../src/queue.mjs";
import { folderSite, git, put, until, MASK } from "./helpers/folder-site.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1358, a task with no forge from the press to the folder: taken by the host that has it, run on a copy, seen, applied, over a
// real Valkey, a real git and real files.

const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("the folder task run tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; CI requires these tests";

const SKILL = "---\nname: tidy\ndescription: Tidy the site.\nai-trigger: allow\n---\nTidy it.\n";
const FILES = { "index.html": "<h1>Home</h1>\n", "img/a.txt": "a\n", ".gitignore": "dist/\n", ".pi/skills/tidy/SKILL.md": SKILL, ".pi/skills/quiet/SKILL.md": "---\nname: quiet\n---\nNo.\n" };

/** Whether this git makes repositories whose commits have the longer names. */
const sha256Git = () => { try { git(tempDir("sha256-"), "init", "-q", "--object-format=sha256"); return true; } catch { return false; } };

async function world(t) {
	const name = `pi-jobs-ftr-${randomUUID()}`;
	const queue = makeQueue(parseConnection(url), { name });
	const redis = await queue.client;
	const key = `test-ftr-${randomUUID()}`;
	const site = folderSite(FILES);
	const w = { at: Date.UTC(2026, 11, 14, 9), queue, redis, site, logs: [], count: 0, perHour: 5, roots: [site.root], projects: [{ id: "ops", members: [site.folder] }] };
	t.after(async () => {
		const keys = await redis.keys(`${key}*`);
		if (keys.length > 0) await redis.del(...keys);
		await queue.obliterate({ force: true });
		await queue.close();
	});
	const log = (event, fields) => w.logs.push([event, fields]);
	w.tasks = makeFolderTasks({ redis, now: () => w.at, key });
	w.runtime = makeFolderTaskRuntime({ tasks: w.tasks, changesDir: site.store, host: "mini1", redact: (text) => text.replaceAll("sk-secret", "[redacted]"), now: () => w.at, log });
	w.held = new Set();
	w.applyOf = () => makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: site.store, host: "mini1", now: () => Date.now(), log, refuses: (task) => makeRefusesFolder({ projects: () => w.projects, roots: w.roots })(task), hold: (folder) => (w.held.has(folder) ? null : { release: () => {} }) });
	w.apply = w.applyOf();
	w.key = key;
	/** The same machine with its worker started again: nothing of what it had in mind. */
	w.restarted = () => { const apply = w.applyOf(); return w.takerOf({ settleApply: apply.settle, resumeApply: apply.resume }); };
	w.takerOf = (over = {}) => makeFolderTaskTaker({
		tasks: w.tasks, host: "mini1", projects: () => w.projects, roots: w.roots, perHour: w.perHour, count: async () => (w.count += 1), queueName: name,
		enqueue: (_queue, fields, jobId) => enqueueFolderTaskJob(queue, fields, jobId),
		jobOf: async (_queue, jobId) => { const job = await queue.getJob(jobId); return job ? { state: await job.getState(), finishedAt: job.finishedOn ?? null, ...(job.returnvalue ?? {}) } : null; },
		settleApply: w.apply.settle, resumeApply: w.apply.resume, changesDir: site.store, now: () => w.at, log, ...over,
	});
	/** Made as the console makes one: with the digest of what its preview showed, where the uncommitted work goes along. */
	w.ask = async (over = {}) => {
		const work = over.uncommitted ? (await lookAtFolder(site.folder, { roots: w.roots, perHour: w.perHour, scratchRoot: site.store, exact: true })).work.digest : undefined;
		return (await w.tasks.add({ project: "ops", folder: site.folder, by: "ops", title: `Shrink ${randomUUID()}`, body: "On the home page.", flow: "tidy", ...(work && { work }), ...over })).item;
	};
	const prepare = makePrepareWorkspace({ jobsDir: join(site.root, "jobs"), folderTasks: w.runtime, prepareLocal: prepareLocalWorkspace, log, stageLive: null });
	/** One whole run of `item` by pi, who does `work` to its copy. */
	w.run = async (item, work, { completed = true, said } = {}) => {
		await w.takerOf().tick();
		const task = await w.tasks.read(item);
		const job = await queue.getJob(task.run.jobId);
		assert.equal(await w.runtime.stands(job.data), true);
		const prepared = await prepare(job.data, null, { queueJobId: job.id });
		if (prepared.outcome) return { prepared, job };
		await work(prepared.workspace);
		if (said !== undefined) writeFileSync(join(prepared.outboxDir, FOLDER_SAID_FILE), said);
		await w.runtime.collect({ job: job.data, prepared, containerRan: true, completed });
		await w.runtime.ended({ job, record: { outcome: "failed", reason: "container-exit", exitCode: 1 }, final: false });
		assert.equal((await w.tasks.read(item)).run.state, "queued", "an attempt the queue tries again ends nothing");
		await w.runtime.ended({ job, record: { outcome: completed ? "completed" : "failed", reason: completed ? "stop" : "timeout", exitCode: completed ? 0 : 1 }, final: true });
		return { prepared, job, task: await w.tasks.read(item) };
	};
	w.confirm = async (item) => {
		const { change } = await w.apply.show(item);
		return w.tasks.step(item, (task, at) => askApplyStep(task, { digest: change.digest, expected: change.expected, by: "ops", at }));
	};
	return w;
}

test("a press to the folder: one job with no word of the person's, a copy, the change seen and applied, and nothing left behind", { skip }, async (t) => {
	const w = await world(t);
	put(w.site.folder, "notes.txt", "mine\n");
	const item = await w.ask({ body: "Use less space. sk-secret", uncommitted: true, options: { provider: "anthropic", model: "claude-haiku-5-5", maxTurns: 9 } });
	await Promise.all([w.takerOf().tick(), w.takerOf({ host: "mini2" }).tick()]);
	const jobs = await w.queue.getJobs(["waiting", "delayed", "prioritized"]);
	assert.equal(jobs.length, 1, "two hosts that have it queue one job");
	assert.equal(w.count, 1, "which is one start of the hour");
	assert.deepEqual(jobs[0].data, { kind: "local", folder: w.site.folder, flow: "tidy", provider: "anthropic", model: "claude-haiku-5-5", maxTurns: 9, folderTask: { item, n: 1 }, dataVersion: 25 });
	assert.equal(jobs[0].id, "folder-task-ops-1-1");

	let seen;
	const { prepared, task } = await w.run(item, (at) => {
		seen = { prompt: readFileSync(join(at, "..", "prompt.md"), "utf8"), notes: readFileSync(join(at, "notes.txt"), "utf8"), remote: git(at, "remote"), log: git(at, "log", "--format=%s") };
		writeFileSync(join(at, "index.html"), "<h1>Small</h1>\n");
		put(at, "img/new.txt", "new\n");
		rmSync(join(at, "img/a.txt"));
		put(at, "dist/out.js", "built\n");
	}, { said: "I made it smaller.\r\nsk-secret \u0007done" });
	assert.notEqual(prepared.workspace, w.site.folder);
	assert.match(seen.prompt, /^Use the "tidy" skill for this task\.[^]*You work on a copy of the person's folder\.[^]*not committed yet[^]*# Shrink [^]*Use less space\./);
	assert.deepEqual([seen.notes, seen.remote, seen.log], ["mine\n", "", "one"]);
	assert.equal(readFileSync(join(w.site.folder, "index.html"), "utf8"), FILES["index.html"], "the folder is untouched by the run");
	assert.deepEqual([task.run.state, task.run.outcome, task.run.ran, task.run.changed, task.change.state, task.change.files, task.said], ["ended", "completed", true, true, "waiting", 3, "I made it smaller.\n[redacted] done"]);
	assert.deepEqual(readdirSync(w.site.store), ["ops-1"], "the copy's scratch is gone");

	const { change } = await w.apply.show(item);
	assert.deepEqual([change.files.map((f) => [f.path, f.how]), change.misfits], [[["img/a.txt", "deleted"], ["img/new.txt", "added"], ["index.html", "changed"]], []]);
	assert.equal((await w.confirm(item)).change.state, "asked");
	assert.equal(readFileSync(join(w.site.folder, "index.html"), "utf8"), FILES["index.html"], "a confirm writes nothing itself");
	await w.takerOf({ host: "mini2" }).tick();
	assert.equal((await w.tasks.read(item)).change.state, "asked", "and no other host does");
	await w.takerOf().tick();
	const done = await w.tasks.read(item);
	assert.deepEqual([done.closed.how, done.closed.by, done.change.state], ["applied", "ops", "applied"]);
	assert.deepEqual([readFileSync(join(w.site.folder, "index.html"), "utf8"), existsSync(join(w.site.folder, "img/a.txt")), existsSync(join(w.site.folder, "dist")), readFileSync(join(w.site.folder, "notes.txt"), "utf8")], ["<h1>Small</h1>\n", false, false, "mine\n"]);
	w.at += 60_000;
	await w.takerOf().tick();
	assert.deepEqual([readdirSync(w.site.store), readdirSync(join(w.site.store, ".apply/ops-1"))], [[".apply"], ["journal.json"]], "nor is the change kept once its task is done, only the word that it is in");
	assert.ok(!readFileSync(join(w.site.store, ".apply/ops-1/journal.json"), "utf8").includes("index.html"));
	assert.equal(JSON.stringify(w.logs).includes("Shrink"), false, "no log names the task's words");
	assert.equal(JSON.stringify(w.logs).includes(w.site.folder), false, "nor the folder");
});

test("a host starts a run only where `run-enqueue` would: its roots, a commit, the skill's own word and the hour, each said and none counted", { skip }, async (t) => {
	const w = await world(t);
	const refusedBy = async (over, fields = {}) => {
		const item = await w.ask(fields);
		const taker = w.takerOf(over);
		await taker.tick();
		assert.equal((await w.tasks.read(item)).run.state, "asked", "left to a host that may, for a while");
		w.at += FOLDER_TASK_AGREE_MS;
		await taker.tick();
		return (await w.tasks.read(item)).run.why;
	};
	assert.equal(await refusedBy({ roots: [] }), "run-roots");
	assert.equal(await refusedBy({ roots: [join(w.site.root, "other")] }), "run-roots");
	assert.equal(await refusedBy({ perHour: 0 }), "allowance");
	assert.equal(await refusedBy({}, { flow: "quiet" }), "not-allowed");
	assert.equal(await refusedBy({}, { flow: "none" }), "no-skill");
	put(w.site.folder, ".pi/skills/own/SKILL.md", SKILL);
	assert.equal(await refusedBy({}, { flow: "own" }), "no-skill", "a skill that is not committed is nobody's word");
	const bare = join(w.site.root, "bare");
	mkdirSync(bare);
	w.projects[0].members.push(bare);
	assert.equal(await refusedBy({}, { folder: bare }), "no-repo");
	git(bare, "init", "-q");
	assert.equal(await refusedBy({}, { folder: bare }), "no-repo", "nor one with no commit");
	assert.equal(w.count, 0, "nothing was counted");
	assert.equal((await w.queue.getJobs(["waiting"])).length, 0);

	// The hour is full: the start that found it so is counted, as a `run-enqueue` is, and no job is added.
	const item = await w.ask();
	w.count = w.perHour;
	await w.takerOf().tick();
	assert.deepEqual([(await w.tasks.read(item)).run.why, (await w.queue.getJobs(["waiting"])).length], ["allowance", 0]);
	// A host that does not have it says nothing, and after five minutes nobody is waited for.
	const gone = await w.ask({ folder: "/srv/elsewhere" });
	w.projects[0].members.push("/srv/elsewhere");
	w.at += FOLDER_TASK_AGREE_MS * 2;
	await w.takerOf().tick();
	assert.equal((await w.tasks.read(gone)).run.state, "asked");
	w.at += FOLDER_TASK_ASK_MS;
	assert.equal((await w.tasks.read(gone)).run.why, "no-host");
});

test("a job that went out of the line ends its run, and one whose task moved on starts nothing", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	const taker = w.takerOf();
	await taker.tick();
	const job = await w.queue.getJob((await w.tasks.read(item)).run.jobId);
	w.at += FOLDER_TASK_UNSEEN_MS;
	await taker.tick();
	assert.equal((await w.tasks.read(item)).run.state, "queued", "a job in line is left alone");
	await job.remove();
	await taker.tick();
	assert.equal((await w.tasks.read(item)).run.state, "queued", "not looked up at every look");
	w.at += FOLDER_TASK_LOOK_MS;
	await taker.tick();
	assert.equal((await w.tasks.read(item)).run.why, "gone");
	assert.equal(await w.runtime.stands(job.data), false);
	assert.equal(await w.runtime.words(job.data), null);
	await w.tasks.step(item, (task, at) => againStep(task, 1, { by: "ops", on: "folder", note: "Only the header", at }));
	await taker.tick();
	const second = await w.tasks.read(item);
	assert.equal(await w.runtime.stands(job.data), false, "run 1 is not run 2");
	assert.equal(await w.runtime.stands({ ...job.data, folderTask: { item, n: 2 } }), true);
	assert.match(await w.runtime.words({ ...job.data, folderTask: { item, n: 2 } }), /# What the person says for this run\n\nOnly the header$/);
	assert.equal(second.run.jobId, "folder-task-ops-1-2");
	// An add that never came: said at once, and the job's id is never used for it again.
	const other = await w.ask();
	await w.takerOf({ enqueue: async () => { throw new Error("Valkey went away"); } }).tick();
	assert.equal((await w.tasks.read(other)).run.why, "gone");
});

test("the folder moved between the preview and the confirm: nothing is written, the file is named, and a new look has another digest", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	await w.run(item, (at) => { writeFileSync(join(at, "index.html"), "<h1>Small</h1>\n"); put(at, "b.txt", "b\n"); });
	const first = (await w.apply.show(item)).change;
	await w.confirm(item);
	put(w.site.folder, "index.html", "<h1>Mine</h1>\n");
	await w.takerOf().tick();
	let task = await w.tasks.read(item);
	assert.deepEqual([task.change.state, task.change.undone.why, task.change.undone.path, task.closed], ["waiting", "changed", "index.html", null]);
	assert.deepEqual([readFileSync(join(w.site.folder, "index.html"), "utf8"), existsSync(join(w.site.folder, "b.txt"))], ["<h1>Mine</h1>\n", false]);
	const next = (await w.apply.show(item)).change;
	assert.notEqual(next.expected, first.expected);
	assert.deepEqual(next.misfits, [{ path: "index.html", why: "changed" }]);
	// Put back as it was, and then the person saves pi's own version of one file: every file still fits, and it is not what was shown.
	put(w.site.folder, "index.html", FILES["index.html"]);
	await w.confirm(item);
	put(w.site.folder, "index.html", "<h1>Small</h1>\n");
	await w.takerOf().tick();
	assert.deepEqual([(await w.tasks.read(item)).change.undone.why, existsSync(join(w.site.folder, "b.txt")), (await w.apply.show(item)).change.misfits], ["changed", false, []], "another state of the folder asks for a new preview");
	// As it was again, and a job works in the folder itself: not now. Then it goes in.
	put(w.site.folder, "index.html", FILES["index.html"]);
	await w.confirm(item);
	w.held.add(w.site.folder);
	await w.takerOf().tick();
	assert.equal((await w.tasks.read(item)).change.undone.why, "in-use");
	w.held.clear();
	await w.confirm(item);
	await w.takerOf().tick();
	task = await w.tasks.read(item);
	assert.deepEqual([task.closed.how, readFileSync(join(w.site.folder, "b.txt"), "utf8")], ["applied", "b\n"]);
});

test("a change is written only where this host's own projects file still has the folder: a record that names another folder, or one that left the project, writes nothing", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	await w.run(item, (at) => put(at, "authorized_keys", "ssh-ed25519 AAAA\n"));
	const other = join(w.site.root, "home");
	mkdirSync(other);
	const { change } = await w.apply.show(item);
	const confirm = (folder) => w.tasks.step(item, (task, at) => ({ ...askApplyStep(task, { digest: change.digest, expected: change.expected, by: "ops", at }), folder }));
	await confirm(other);
	await w.takerOf().tick();
	let task = await w.tasks.read(item);
	assert.deepEqual([task.change.state, task.change.undone.why, readdirSync(other)], ["waiting", "folder-gone", []]);
	w.projects = [{ id: "ops", members: [] }];
	await confirm(w.site.folder);
	await w.takerOf().tick();
	task = await w.tasks.read(item);
	assert.deepEqual([task.change.undone.why, existsSync(join(w.site.folder, "authorized_keys"))], ["folder-gone", false]);
	// Back in its project, on a machine that lets no run start there any more.
	w.projects = [{ id: "ops", members: [w.site.folder] }];
	w.roots = [];
	await confirm(w.site.folder);
	await w.takerOf().tick();
	assert.deepEqual([(await w.tasks.read(item)).change.undone.why, existsSync(join(w.site.folder, "authorized_keys"))], ["run-roots", false]);
});

test("two Applies at one moment on one worker's process: neither reads the process's file mask, and nothing new is open to everyone (issue #1611)", { skip }, async (t) => {
	const worlds = [await world(t), await world(t)];
	const deep = (at) => { for (let i = 0; i < 25; i++) put(at, `new/folder-${i}/page.html`, `${i}\n`); put(at, "index.html", "<h1>Pi</h1>\n"); };
	const items = [];
	for (const w of worlds) {
		items.push(await w.ask());
		await w.run(items.at(-1), deep);
		await w.confirm(items.at(-1));
	}
	const real = process.umask;
	let read = 0;
	t.after(() => { process.umask = real; });
	process.umask = (...args) => { if (args.length === 0) read += 1; return real.apply(process, args); };
	const loose = () => worlds.flatMap((w) => readdirSync(w.site.folder, { recursive: true }).filter((path) => !String(path).startsWith(".git")).filter((path) => (statSync(join(w.site.folder, path)).mode & 0o777 & MASK) !== 0));
	await Promise.all(worlds.map(async (w, i) => w.apply.settle(await w.tasks.read(items[i]))));
	for (const [i, w] of worlds.entries()) assert.equal((await w.tasks.read(items[i])).change.state, "applied", String(i));
	assert.deepEqual([read, loose()], [0, []]);
	assert.equal(existsSync(join(worlds[0].site.folder, "new/folder-24/page.html")), true);
});

test("a host that stopped in an Apply finishes what it began, once, whatever its task's record says: put back where it was halfway, done where it was whole", { skip }, async (t) => {
	const w = await world(t);
	/** The task at the moment its host went away: `half` with the second file in, `whole` with all of them in and nobody told. */
	const stopped = async (state, n) => {
		const item = await w.ask();
		await w.run(item, (at) => { writeFileSync(join(at, "index.html"), `<h1>${state}</h1>\n`); put(at, `${state}-${n}.txt`, "x\n"); put(at, `${state}-${n}-too.txt`, "x\n"); });
		await w.confirm(item);
		const asked = await w.redis.hget(w.key, item);
		let links = 0;
		const fs = { ...realFsp, link: async (from, to) => { if ((links += 1) === 2 && state === "half") await new Promise(() => {}); return realFsp.link(from, to); } };
		let gone;
		const left = new Promise((resolve) => { gone = resolve; });
		const dying = makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: w.site.store, host: "mini1", write: async (args) => { const got = applyChange({ ...args, fs }); if (state === "whole") { await got; gone(); } await new Promise(() => {}); } });
		void dying.settle(await w.tasks.read(item));
		if (state === "whole") await left;
		else await until(() => links >= 2);
		assert.equal((await w.tasks.read(item)).change.state, "applying");
		return { item, asked };
	};
	const half = await stopped("half", 1);
	// A minute after it was written, by the disk's own time for it.
	const written = statSync(join(w.site.store, ".apply", localShort(half.item), "journal.json")).mtimeMs;
	const mini2 = makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: w.site.store, host: "mini2", now: () => written + 60_000 });
	await mini2.resume(await w.tasks.rows());
	assert.equal((await w.tasks.read(half.item)).change.state, "applying", "a machine of another name that has the same store leaves it alone");
	await w.restarted().tick();
	let task = await w.tasks.read(half.item);
	assert.deepEqual([task.change.state, task.change.undone.why, readFileSync(join(w.site.folder, "index.html"), "utf8"), existsSync(join(w.site.folder, "half-1.txt"))], ["waiting", "host-stopped", FILES["index.html"], false]);
	// A Valkey that lost its last second: the record says asked, or that nobody asked at all, and the disk knows better.
	for (const [n, back] of [[2, (raw) => raw], [3, (raw) => { const t = JSON.parse(raw); const { expected, by, stateAt, ...change } = t.change; return JSON.stringify({ ...t, change: { ...change, state: "waiting" } }); }]]) {
		const again = await stopped("half", n);
		await w.redis.hset(w.key, again.item, back(again.asked));
		await w.restarted().tick();
		assert.equal(readFileSync(join(w.site.folder, "index.html"), "utf8"), FILES["index.html"], `half, record ${n}`);
		task = await w.tasks.read(again.item);
		assert.deepEqual([task.change.state, task.change.undone.why, readdirSync(w.site.folder).some((name) => name.startsWith("half"))], ["waiting", "host-stopped", false], `half, record ${n}`);
	}
	const whole = await stopped("whole", 4);
	await w.redis.hset(w.key, whole.item, whole.asked);
	await w.restarted().tick();
	task = await w.tasks.read(whole.item);
	assert.deepEqual([task.closed.how, task.closed.by, readFileSync(join(w.site.folder, "whole-4.txt"), "utf8")], ["applied", "ops", "x\n"]);
	// And back in time once more, long after its journal was cleared: the receipt says that it is in, and it is not written twice.
	put(w.site.folder, "whole-4.txt", "mine since\n");
	await w.redis.hset(w.key, whole.item, whole.asked);
	await w.restarted().tick();
	task = await w.tasks.read(whole.item);
	assert.deepEqual([task.closed.how, readFileSync(join(w.site.folder, "whole-4.txt"), "utf8")], ["applied", "mine since\n"]);
});

test("nothing but its seven days takes what an Apply kept: not a Drop, whether the machine was lost in between or a file was saved meanwhile, not a project that goes, not a record that is gone", { skip }, async (t) => {
	const w = await world(t);
	w.at = Date.now();
	const looks = async (after = 31_000, over = {}) => { w.at += after; const apply = w.applyOf(); await w.takerOf({ settleApply: apply.settle, resumeApply: apply.resume, ...over }).tick(); };
	const drop = (item) => w.tasks.step(item, (x, at) => dropStep(x, { by: "kim", at }));
	const mine = (name, text) => { put(w.site.folder, name, text); return () => readFileSync(join(w.site.folder, name), "utf8"); };
	const setsOf = (item) => { const dir = join(w.site.store, ".kept", item.replace("local:", "").replace("#", "-")); return existsSync(dir) ? readdirSync(dir) : []; };
	const asked = async (edit) => { const item = await w.ask({ uncommitted: true }); await w.run(item, edit); await w.confirm(item); return item; };

	// All of it written, the machine gone before anyone was told; a person gives it up and drops the task; the machine is back.
	const [a, b] = [mine("a.txt", "a, mine\n"), mine("b.txt", "b, mine\n")];
	const item = await asked((at) => { put(at, "a.txt", "pi\n"); put(at, "b.txt", "pi\n"); });
	let whole;
	const left = new Promise((resolve) => { whole = resolve; });
	const dying = makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: w.site.store, host: "mini1", write: async (args) => { await applyChange(args); whole(); await new Promise(() => {}); } });
	void dying.settle(await w.tasks.read(item));
	await left;
	w.at += FOLDER_WRITING_MS + 1;
	assert.equal((await w.tasks.read(item)).change.undone.why, "host-lost");
	assert.equal((await drop(item)).closed.how, "dropped");
	await looks();
	await looks();
	let task = await w.tasks.read(item);
	assert.deepEqual([a(), task.closed.how, task.closed.by, task.kept.files, task.kept.state], ["pi\n", "applied", "ops", 2, "kept"], "it says what is in the folder, and what was kept");
	assert.deepEqual([task.kept.paths, task.kept.bytes], [["a.txt", "b.txt"], "a, mine\nb, mine\n".length], "by their names, and with the size of all of it");
	// What they committed after the Apply is written over, so the preview names it, through the answer the console reads.
	put(w.site.folder, "b.txt", "b, and I went on\n");
	git(w.site.folder, "add", "b.txt");
	git(w.site.folder, "commit", "-q", "-m", "mine since", "--", "b.txt");
	const { kept } = folderKeptAnswerOf(JSON.stringify(await w.apply.showKept(item)), item);
	assert.deepEqual(kept.files.filter((f) => f.committed).map((f) => f.path), ["b.txt"]);
	await w.tasks.step(item, (x, at) => askPutBackStep(x, { expected: kept.expected, by: "kim", at }));
	await looks();
	assert.deepEqual([(await w.tasks.read(item)).kept.state, a(), b(), git(w.site.folder, "show", "HEAD:b.txt")], ["back", "a, mine\n", "b, mine\n", "b, and I went on"]);

	// A file saved while it was written: what it held before is the person's, through a Drop, a project that goes and a record that is gone.
	const c = mine("c.txt", "c, mine\n");
	const saved = await asked((at) => { put(at, "c.txt", "pi\n"); put(at, "d.txt", "pi\n"); });
	const fs = { ...realFsp, link: async (from, to) => { if (String(to).endsWith("/d.txt") && String(from).endsWith(".new")) { put(w.site.folder, "c.txt", "c, saved just now\n"); throw Object.assign(new Error("no room"), { code: "ENOSPC" }); } return realFsp.link(from, to); } };
	const full = makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: w.site.store, host: "mini1", write: (args) => applyChange({ ...args, fs }) });
	await full.settle(await w.tasks.read(saved));
	task = await w.tasks.read(saved);
	assert.deepEqual([c(), task.change.state, task.left.map((l) => l.paths), task.copies], ["c, saved just now\n", "waiting", [["c.txt"]], undefined]);
	// The copies made before one that did not go in stay their days too, and are said, with their size, where that is much.
	const other = await asked((at) => { put(at, "c.txt", "pi\n"); put(at, "d.txt", "pi\n"); });
	const never = { ...realFsp, link: async (from, to) => { if (String(to).endsWith("/d.txt")) throw Object.assign(new Error("no room"), { code: "ENOSPC" }); return realFsp.link(from, to); } };
	const size = c().length;
	for (const [much, says] of [[size, undefined], [size - 1, [size, 1]]]) {
		await makeFolderApply({ umask: MASK, tasks: w.tasks, changesDir: w.site.store, host: "mini1", much, write: (args) => applyChange({ ...args, fs: never }) }).settle(await w.tasks.read(other));
		const got = await w.tasks.read(other);
		const copies = got.copies?.map((x) => [x.bytes, x.files]);
		assert.deepEqual([c(), got.change.undone.why, copies], ["c, saved just now\n", "write-failed", says && [says]], String(much));
		if (says) assert.ok(setsOf(other).includes(got.copies[0].id), "under the name it has on the disk");
		await w.confirm(other);
	}
	const { id } = task.left[0];
	const before = () => readFileSync(join(w.site.store, ".kept", saved.replace("local:", "").replace("#", "-"), id, "0"), "utf8");
	assert.equal((await drop(saved)).left.length, 1);
	const DAY = 24 * 60 * 60_000;
	for (const [after, over] of [[31_000], [DAY], [DAY, { projects: () => [] }], [3 * DAY]]) {
		await looks(after, over);
		assert.equal(before(), "c, mine\n");
	}
	assert.deepEqual((await w.tasks.read(saved)).left.map((l) => l.gone), [undefined], "and its page has it for as long");
	await w.redis.hdel(w.key, saved);
	await looks(DAY);
	assert.equal(before(), "c, mine\n");
	// A clock of this machine's that ran ahead takes nothing: Valkey's has to have come as far.
	const at = w.at;
	await looks(31_000, { now: () => at + 400 * DAY });
	assert.equal(before(), "c, mine\n");
	assert.equal(setsOf(saved).length, 2);
	await looks(2 * DAY);
	assert.deepEqual([setsOf(saved), setsOf(item)], [[], []], "past its seven days it goes");
});

test("what is kept is there for exactly as long as its page says: after a machine that was off for days, a clock that was wrong, a telling that failed or was told twice, and a record that went back in time", { skip }, async (t) => {
	const DAY = 24 * 60 * 60_000;
	const HOUR = 60 * 60_000;
	/** A folder with two files of the person's and an Apply over both, this host's clock `off` from Valkey's. */
	const of = async ({ off = 0, write = applyChange, tasks } = {}) => {
		const w = await world(t);
		w.at = Date.now();
		w.off = off;
		const host = () => w.at + w.off;
		put(w.site.folder, "a.txt", "a, mine\n");
		put(w.site.folder, "b.txt", "b, mine\n");
		const item = await w.ask({ uncommitted: true });
		await w.run(item, (at) => { put(at, "a.txt", "pi\n"); put(at, "b.txt", "pi\n"); });
		await w.confirm(item);
		const store = join(w.site.store, ".kept", item.replace("local:", "").replace("#", "-"));
		const applyOf = (over = {}) => makeFolderApply({ umask: MASK, tasks: tasks?.(w) ?? w.tasks, changesDir: w.site.store, host: "mini1", now: host, ...over });
		w.look = async (after = 0) => { w.at += after; const apply = applyOf(); await w.takerOf({ settleApply: apply.settle, resumeApply: apply.resume, now: host }).tick(); };
		w.sets = () => (existsSync(store) ? readdirSync(store) : []);
		w.raw = () => w.redis.hget(w.key, item);
		/** All of it written, and the machine gone before anyone was told. */
		w.dies = async () => { let whole; const left = new Promise((resolve) => { whole = resolve; }); void applyOf({ write: async (args) => { await write(args); whole(); await new Promise(() => {}); } }).settle(await w.tasks.read(item)); await left; };
		/** The day the page says, and that the copies are there until then and not for ever after. */
		w.holds = async (what) => {
			const task = await w.tasks.read(item);
			const kept = task.kept ?? task.left[0];
			const till = Date.parse(kept.at) + FOLDER_KEPT_MS;
			assert.ok(till >= w.at + 7 * DAY - 2 * HOUR, `${what}: seven days from when the person was told`);
			await w.look(till - w.at - HOUR);
			assert.ok(w.sets().includes(kept.id), `${what}: there an hour before the day the page says`);
			const still = await w.tasks.read(item);
			assert.deepEqual([still.kept?.state ?? "kept", still.left?.[0].gone], ["kept", undefined], what);
			await w.look(Math.max(0, w.off < 0 ? -w.off : 0) + 3 * HOUR);
			assert.equal(w.sets().includes(kept.id), false, `${what}: and then it goes`);
			const over = await w.tasks.read(item);
			assert.ok(over.kept?.state === "gone" || over.left?.[0].gone === true, `${what}: which the page says`);
		};
		return Object.assign(w, { item });
	};
	for (const days of [3, 8]) for (const drop of [false, true]) {
		const w = await of();
		await w.dies();
		w.at += FOLDER_WRITING_MS + 1;
		if (drop) assert.equal((await w.tasks.step(w.item, (x, at) => dropStep(x, { by: "ops", at }))).closed.how, "dropped");
		await w.look(days * DAY);
		assert.equal((await w.tasks.read(w.item)).kept.files, 2);
		await w.holds(`off for ${days} days${drop ? ", dropped" : ""}`);
	}
	// Told after eight days, and then Valkey loses the task: the set has the day itself.
	const lost = await of();
	await lost.dies();
	await lost.look(8 * DAY);
	await lost.redis.hdel(lost.key, lost.item);
	await lost.look(7 * DAY - HOUR);
	assert.equal(lost.sets().length, 1);
	await lost.look(3 * HOUR);
	assert.equal(lost.sets().length, 0);
	// This host's clock is thirty days behind as it writes, and right a minute later; and one that is an hour ahead.
	const behind = await of({ off: -30 * DAY });
	await behind.look();
	behind.off = 0;
	await behind.look(60_000);
	await behind.holds("a clock put right");
	const ahead = await of({ off: HOUR });
	await ahead.look();
	await ahead.holds("a clock that is ahead");
	// What was left to a person, by a machine that was off for eight days.
	const saved = await of({ write: (args) => { let done = false; return applyChange({ ...args, fs: { ...realFsp, link: async (from, to) => { if (String(to).endsWith("/b.txt") && !done) { done = true; writeFileSync(to, "saved just now\n"); } return realFsp.link(from, to); } } }); } });
	await saved.dies();
	await saved.look(8 * DAY);
	assert.deepEqual((await saved.tasks.read(saved.item)).left.map((l) => l.paths), [["b.txt"]]);
	assert.equal(saved.sets().length, 2, "and the set of the Apply itself stays as long");
	await saved.holds("left to the person");
	// The record cannot be written at the first look, which sweeps as well: nothing goes, and the next look tells it.
	let down = true;
	const failing = await of({ tasks: (w) => ({ ...w.tasks, ...Object.fromEntries(["read", "step"].map((name) => [name, async (...args) => { if (down) throw Object.assign(new Error("no answer"), { code: "ETIMEDOUT" }); return w.tasks[name](...args); }])) }) });
	const dying = makeFolderApply({ umask: MASK, tasks: failing.tasks, changesDir: failing.site.store, host: "mini1", now: () => failing.at, write: async (args) => { await applyChange(args); await new Promise(() => {}); } });
	void dying.settle(await failing.tasks.read(failing.item));
	await until(() => failing.sets().length === 1 && existsSync(join(failing.site.store, ".apply", `${failing.item.replace("local:", "").replace("#", "-")}`, "journal.json")) && JSON.parse(readFileSync(join(failing.site.store, ".apply", `${failing.item.replace("local:", "").replace("#", "-")}`, "journal.json"), "utf8")).state === "written", "the whole of it written");
	await failing.look(9 * DAY);
	assert.deepEqual([failing.sets().length, (await failing.tasks.read(failing.item)).kept], [1, undefined]);
	down = false;
	await failing.look(DAY);
	await failing.holds("told a day late");
	// Told, and gone before its journal was closed: told again two days later it says the same day.
	const twice = await of();
	const asked = await twice.raw();
	await twice.dies();
	const journal = join(twice.site.store, ".apply", twice.item.replace("local:", "").replace("#", "-"), "journal.json");
	const open = readFileSync(journal, "utf8");
	await twice.look(DAY);
	const day = (await twice.tasks.read(twice.item)).kept.at;
	writeFileSync(journal, open);
	await twice.look(2 * DAY);
	assert.equal((await twice.tasks.read(twice.item)).kept.at, day);
	// A record that went back in time since is put right with that day too, not with a new one the copies are not there for.
	await twice.redis.hset(twice.key, twice.item, asked);
	await twice.look(2 * DAY);
	assert.deepEqual([(await twice.tasks.read(twice.item)).closed.how, (await twice.tasks.read(twice.item)).kept.at, twice.sets().length], ["applied", day, 1]);
});

test("a run that changed nothing, one that did not finish, one on top of the last, and one whose change could not be kept", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	let task = (await w.run(item, () => {}, { said: "Which page do you mean?" })).task;
	assert.deepEqual([task.change, task.run.changed, task.said], [null, undefined, "Which page do you mean?"]);
	const again = (n, over = {}) => w.tasks.step(item, (x, at) => againStep(x, n, { by: "ops", on: "folder", at, ...over }));
	await again(1);
	task = (await w.run(item, (at) => put(at, "one.txt", "1\n"), { completed: false })).task;
	assert.deepEqual([task.change.partial, task.change.n, task.run.outcome, task.said], [true, 2, "failed", undefined]);
	await again(2, { on: "change", note: "Go on" });
	task = (await w.run(item, (at) => { assert.equal(readFileSync(join(at, "one.txt"), "utf8"), "1\n"); put(at, "two.txt", "2\n"); })).task;
	assert.deepEqual([task.change.n, task.change.files, task.change.partial], [3, 2, undefined], "the folder is still what it is told against");
	await again(3, { on: "change" });
	task = (await w.run(item, (at) => { rmSync(join(at, "one.txt")); rmSync(join(at, "two.txt")); })).task;
	assert.equal(task.change, null, "it took all of it back");
	await again(4);
	const broken = makeFolderTaskRuntime({ tasks: w.tasks, changesDir: w.site.store, host: "mini1", keep: async () => { throw Object.assign(new Error("full"), { code: "ENOSPC" }); }, log: (...row) => w.logs.push(row) });
	await w.takerOf().tick();
	const job = await w.queue.getJob((await w.tasks.read(item)).run.jobId);
	const prepared = { folderTask: { item, n: 5, scratch: join(w.site.store, ".run-x"), start: new Map(), gitlinks: [] }, workspace: w.site.folder, folder: w.site.folder };
	await broken.collect({ job: job.data, prepared, containerRan: true, completed: true });
	task = await w.tasks.read(item);
	assert.deepEqual([task.change, task.run.unkept, task.run.changed], [null, true, undefined]);
	assert.deepEqual(w.logs.at(-2), ["folder_change_unkept", { item, n: 5, code: "ENOSPC" }]);
});

test("a copy that cannot be made is refused before any spend, and one whose task was dropped meanwhile too", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	await w.takerOf().tick();
	const job = await w.queue.getJob((await w.tasks.read(item)).run.jobId);
	const base = { jobDir: join(w.site.root, "j"), outboxDir: join(w.site.root, "j", "outbox"), workspace: w.site.folder, sha: "0".repeat(40) };
	mkdirSync(base.outboxDir, { recursive: true });
	assert.deepEqual([(await w.runtime.copy(base, job.data)).reason, readdirSync(w.site.store)], ["folder-copy-unsettled", []], "the folder got a commit between");
	await w.tasks.step(item, (x, at) => endedStep(x, 1, { at, why: "gone" }));
	await w.tasks.step(item, (x, at) => dropStep(x, { by: "ops", at }));
	assert.equal((await w.runtime.copy({ ...base, sha: w.site.sha }, job.data)).reason, "folder-task-moved-on");
	const prepare = makePrepareWorkspace({ jobsDir: join(w.site.root, "jobs"), folderTasks: w.runtime, prepareLocal: async () => assert.fail("nothing is prepared"), stageLive: null });
	assert.equal((await prepare(job.data, null, { queueJobId: job.id })).reason, "folder-task-moved-on");
	assert.equal((await makePrepareWorkspace({ jobsDir: join(w.site.root, "jobs"), stageLive: null })(job.data, null, { queueJobId: job.id })).reason, "folder-task-moved-on", "nor where nothing is wired");
	assert.deepEqual(readdirSync(join(w.site.root, "jobs")), []);
});

test("a run whose folder is not what the person was shown copies none of it and costs nothing, and one with no word of what they were shown neither; asked again with what is there now it goes", { skip }, async (t) => {
	const w = await world(t);
	put(w.site.folder, "notes.txt", "mine\n");
	for (const [over, change] of [[{}, () => put(w.site.folder, "passwords.txt", "hunter2\n")], [{ work: undefined }, () => {}], [{ work: "f".repeat(64) }, () => {}]]) {
		const item = await w.ask({ uncommitted: true, ...over });
		change();
		const { prepared } = await w.run(item, () => assert.fail("nothing runs"));
		assert.deepEqual([prepared.outcome, prepared.reason, prepared.budgetReserved], ["policy", "folder-work-changed", false]);
		assert.deepEqual(readdirSync(join(w.site.root, "jobs")), [], "no copy of it is left either");
	}
	const item = await w.ask({ uncommitted: true });
	put(w.site.folder, "notes.txt", "mine, and more\n");
	const { job } = await w.run(item, () => {});
	await w.runtime.ended({ job, record: { outcome: "policy", reason: "folder-work-changed" }, final: true });
	const { work } = await lookAtFolder(w.site.folder, { roots: w.roots, perHour: w.perHour, scratchRoot: w.site.store, exact: true });
	await w.tasks.step(item, (x, at) => againStep(x, 1, { by: "ops", on: "folder", uncommitted: true, work: work.digest, at }));
	await w.run(item, (at) => assert.deepEqual(["notes.txt", "passwords.txt"].map((path) => readFileSync(join(at, path), "utf8")), ["mine, and more\n", "hunter2\n"]));
	assert.deepEqual([(await w.tasks.read(item)).run.outcome, (await w.tasks.read(item)).work], ["completed", work.digest]);
	// Without the work the next time, the digest goes with it.
	await w.tasks.step(item, (x, at) => againStep(x, 2, { by: "ops", on: "folder", at }));
	assert.deepEqual([(await w.tasks.read(item)).uncommitted, (await w.tasks.read(item)).work], [undefined, undefined]);
});

test("the sweep takes away what no open task has: a closed one's change, a copy a day old, and never a name it did not write", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	await w.run(item, (at) => put(at, "b.txt", "b\n"));
	for (const name of ["ops-99", ".run-old", ".run-new", "keep me", "ops-1.bak"]) mkdirSync(join(w.site.store, name));
	const real = Date.now() + 25 * 3_600_000;
	utimesSync(join(w.site.store, ".run-new"), real / 1000, real / 1000);
	await w.takerOf({ now: () => real }).tick();
	assert.deepEqual(readdirSync(w.site.store).sort(), [".run-new", "keep me", "ops-1", "ops-1.bak"]);
	await w.tasks.step(item, (x, at) => dropStep(x, { by: "ops", at }));
	await w.takerOf({ now: () => real }).tick();
	assert.deepEqual(readdirSync(w.site.store).sort(), [".run-new", "keep me", "ops-1.bak"]);
	assert.equal(statSync(w.site.store).mode & 0o077, 0, "the store is this account's alone");
});

test("a console on another machine sees a change over the channel: by the task's name alone, rebuilt from its closed fields, or not at all", { skip }, async (t) => {
	const w = await world(t);
	const item = await w.ask();
	await w.run(item, (at) => writeFileSync(join(at, "index.html"), "<h1>Small</h1>\n"));
	const host = `h-${randomUUID().slice(0, 8)}`;
	const served = await serveFolderChanges({ redis: w.redis, host, show: w.apply.show });
	t.after(() => served.close());
	const { change } = await readFolderChange({ redis: w.redis, host, item });
	assert.deepEqual(change.files, [{ path: "index.html", how: "changed", was: 14, now: 15, added: 1, removed: 1, lines: [["at", "@@ -1 +1 @@"], ["del", "<h1>Home</h1>"], ["add", "<h1>Small</h1>"]] }]);
	assert.match(change.expected, /^[a-f0-9]{64}$/);
	assert.deepEqual(await readFolderChange({ redis: w.redis, host, item: "local:ops#99", timeoutMs: 200 }), { error: "host-unavailable" }, "one that is not here is silence: another machine may have it");
	assert.deepEqual(await readFolderChange({ redis: w.redis, host: `${host}x`, item, timeoutMs: 200 }), { error: "host-unavailable" });
	assert.deepEqual(await readFolderChange({ redis: w.redis, host, item: "../x" }), { error: "host-unavailable" });
	// What a request may say: an item and nothing more. A path is no item.
	const heard = [];
	const sub = w.redis.duplicate();
	t.after(() => sub.disconnect());
	sub.on("message", (_c, body) => heard.push(JSON.parse(body)));
	const id = "a".repeat(32);
	await sub.subscribe(`folder-change:reply:${id}`);
	for (const body of [{ id, item, path: "/etc/passwd" }, { id, item: "local:../../x#1" }, { id }]) await w.redis.publish(FOLDER_CHANGE_REQUEST_PREFIX + host, JSON.stringify(body));
	for (let i = 0; i < 40 && heard.length < 3; i += 1) await new Promise((r) => setTimeout(r, 25));
	assert.deepEqual(heard, [{ error: "invalid-request" }, { error: "invalid-request" }, { error: "invalid-request" }]);
	assert.equal((await w.redis.keys("folder-change:*")).length, 0, "nothing of it rests in Valkey");
	// A change on this disk that is not the one the task has is never shown as it.
	const other = join(w.site.store, "ops-1", "change.json");
	const { changeDigest } = await import("../src/folder-change.mjs");
	const kept = JSON.parse(readFileSync(other, "utf8"));
	const files = kept.files.map((f) => ({ ...f, now: { ...f.now, exec: true } }));
	writeFileSync(other, JSON.stringify({ ...kept, files, digest: changeDigest(files) }));
	assert.deepEqual(await readFolderChange({ redis: w.redis, host, item }), { error: "change-other" });
	for (const bad of ["{", "[]", JSON.stringify({ change: { ...change, item: "local:ops#2" } }), JSON.stringify({ change: { ...change, expected: "x" } }), JSON.stringify({ change: { ...change, files: [{ path: 1 }] } })]) assert.equal(folderChangeAnswerOf(bad, item), null, bad.slice(0, 40));
});

test("New task asks every host of a folder by its path's digest alone, and the one that has it says what it is: its skills, what is not committed, and whether it starts a run there", { skip }, async (t) => {
	const w = await world(t);
	const [host, other] = [`h-${randomUUID().slice(0, 8)}`, `h-${randomUUID().slice(0, 8)}`];
	const serve = async (name, over = {}) => { const served = await serveFolderChanges({ redis: w.redis, host: name, show: w.apply.show, look: makeFolderLook({ projects: () => w.projects, roots: w.roots, perHour: w.perHour, scratchRoot: w.site.store, ...over }) }); t.after(() => served.close()); };
	await serve(host);
	await serve(other, { projects: () => [] });
	const ask = (over = {}) => readFolderLook({ redis: w.redis, hosts: [other, host, "bad name"], folder: w.site.folder, ...over });
	put(w.site.folder, "notes.txt", "mine\n");
	put(w.site.folder, "deep/er/x.txt", "x\n");
	put(w.site.folder, "index.html", "changed\n");
	put(w.site.folder, "dist/built.js", "left out\n");
	const look = await ask();
	put(w.site.folder, ".env", "KEY=mine\n");
	const again = await ask();
	assert.deepEqual(look, { host, git: "ok", starts: "ok", work: { count: 3, files: [{ path: "index.html" }, { path: "deep/er/x.txt" }, { path: "notes.txt" }], filesMore: 0, left: [], leftMore: 0, over: false }, skills: [{ name: "quiet", may: false }, { name: "tidy", may: true }] });
	assert.deepEqual(again.work.left, [{ path: ".env", why: "secret" }]);
	const exact = await ask({ exact: true });
	assert.deepEqual([/^[a-f0-9]{64}$/.test(exact.work.digest), exact.work.count, again.work.digest], [true, again.work.count, undefined], "the digest is for who asks for it");
	assert.equal((await lookAtFolder(w.site.folder, { roots: w.roots, perHour: 3, scratchRoot: w.site.store, exact: true })).work.digest, exact.work.digest);
	// The same files the copy brings along, and the one that stays is in no container.
	const item = await w.ask({ uncommitted: true });
	await w.run(item, (at) => assert.equal(existsSync(join(at, ".env")), false));
	assert.equal(w.logs.find(([event]) => event === "folder_task_copied")[1].uncommitted, look.work.count);
	assert.deepEqual(readdirSync(w.site.store), [], "and nothing of the look is left");
	assert.deepEqual(await ask({ folder: "/srv/none", timeoutMs: 200 }), { error: "host-unavailable" });
	const bare = join(w.site.root, "bare");
	mkdirSync(bare);
	w.projects[0].members.push(bare);
	assert.deepEqual((({ git: g, work, skills }) => ({ g, work, skills }))(await ask({ folder: bare })), { g: "no-repo", work: null, skills: [] });
	git(bare, "init", "-q");
	assert.equal((await ask({ folder: bare })).git, "no-commit");
	assert.equal((await lookAtFolder(w.site.folder, { roots: [], perHour: 3, scratchRoot: w.site.store })).starts, "run-roots");
	assert.equal((await lookAtFolder(w.site.folder, { roots: w.roots, perHour: 0, scratchRoot: w.site.store })).starts, "allowance");
	for (const bad of [null, {}, { git: "x", starts: "ok", skills: [] }, { git: "ok", starts: "ok" }]) assert.equal(folderLookOf(bad), null);
	assert.deepEqual(folderLookOf({ git: "ok", starts: "ok", work: { count: -1 }, skills: [{ name: "../x", may: true }, { name: "a", may: "yes" }], path: "/srv" }), { git: "ok", starts: "ok", work: null, skills: [{ name: "a", may: false }] });
});

test("a folder whose commits have the longer names is copied and kept as any other", { skip: skip || !sha256Git() }, async (t) => {
	const w = await world(t);
	rmSync(join(w.site.folder, ".git"), { recursive: true });
	git(w.site.folder, "init", "-q", "-b", "main", "--object-format=sha256");
	git(w.site.folder, "add", "-A");
	git(w.site.folder, "commit", "-q", "-m", "one");
	const item = await w.ask();
	const { task } = await w.run(item, (at) => writeFileSync(join(at, "index.html"), "<h1>Small</h1>\n"));
	assert.deepEqual([task.change.files, (await w.apply.show(item)).change.files[0].removed], [1, 1]);
});

test("a job names its run and never the person's words, and the words say what the copy holds", () => {
	const task = { item: "local:ops#1", folder: "/srv/site", title: "T", body: "B", flow: "tidy", run: { n: 2, on: "change", note: "N" } };
	assert.deepEqual(folderTaskJobFields(task), { kind: "local", folder: "/srv/site", flow: "tidy", folderTask: { item: "local:ops#1", n: 2 } });
	// Issue #1697: with pictures it says how many, which an earlier worker leaves alone: it reads no such task, and would end the run.
	const pictured = withJobDataVersion(folderTaskJobFields({ ...task, pictures: [{}, {}] }));
	assert.deepEqual([pictured.folderTask, pictured.dataVersion], [{ item: "local:ops#1", n: 2, pictures: 2 }, 37]);
	const words = folderTaskWords(task);
	assert.match(words, /what the last run of this task changed/);
	assert.doesNotMatch(words, /not committed yet/);
	assert.ok(words.indexOf("# T") > words.indexOf("/outbox/"), "the rules come before the person's words");
});
