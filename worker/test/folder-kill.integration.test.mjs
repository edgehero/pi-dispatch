import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, utimesSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import Redis from "ioredis";
import { makeFolderApply } from "../src/folder-apply-operation.mjs";
import { readKept } from "../src/folder-kept.mjs";
import { FOLDER_CHANGES_SWEEP_MS, makeFolderTaskTaker } from "../src/folder-task-taker.mjs";
import { FOLDER_APPLY_ASK_MS, FOLDER_WRITING_MS, askApplyStep, askPutBackStep, changeStep, dropStep, endedStep, folderTaskPending, makeFolderTasks, queuedStep } from "../src/folder-tasks.mjs";
import { folderSite, git, put, MASK } from "./helpers/folder-site.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1358 (REQ-FOLDER-TASK): a worker that is killed at any moment of an Apply, or of putting back what one kept, loses nothing of a
// person's. Each moment is a process of its own that is killed there, over a real folder, a real git and a real Valkey; then a worker
// starts again, as it would, and the folder is whole: as it was, or as it was to be.

const url = process.env.VALKEY_TEST_URL;
const skip = !url && "VALKEY_TEST_URL is not set";
const CHILD = fileURLToPath(new URL("./helpers/folder-killed.mjs", import.meta.url));
const ITEM = "local:ops#1";
const AT_ONCE = 6;
/** Every file with its bytes, its mode and its time, and every folder with its mode; git's own are left out, and never change. */
const tree = (folder) => Object.fromEntries(readdirSync(folder, { recursive: true }).filter((name) => !/^\.git(\/|$)/.test(name)).sort().map((name) => {
	const s = statSync(join(folder, name));
	return [name, s.isDirectory() ? `folder ${(s.mode & 0o777).toString(8)}` : `${createHash("sha256").update(readFileSync(join(folder, name))).digest("hex").slice(0, 12)} ${(s.mode & 0o777).toString(8)} ${Math.round(s.mtimeMs)}`];
}));
const bytesOf = (marks) => Object.fromEntries(Object.entries(marks).map(([name, mark]) => [name, mark.split(" ").slice(0, 2).join(" ")]));

/** A folder with committed and uncommitted work of a person's, and what pi made of it: every kind of change there is. */
async function template() {
	const w = folderSite({ "index.html": "<h1>Home</h1>\n", "clean.txt": "clean\n", "img/a.txt": "a\n", "run.sh": "#!/bin/sh\n", "swap.txt": "s\n", "docs/one.md": "1\n", "Case.md": "c\n" });
	const own = (path, text, mode, at) => { put(w.folder, path, text, mode); utimesSync(join(w.folder, path), at, at); };
	own("index.html", "<h1>Mine</h1>\n", 0o640, 1_700_000_000);
	own("notes/new.txt", "never added\n", 0o600, 1_700_000_100);
	own("gone.txt", "never added either\n", 0o644, 1_700_000_200);
	own("swap.txt", "mine too\n", 0o644, 1_700_000_300);
	own("run.sh", "#!/bin/sh\n", 0o755, 1_700_000_400);
	const run = await w.clone({ item: ITEM, uncommitted: true });
	put(run.at, "index.html", "<h1>Pi</h1>\n");
	put(run.at, "notes/new.txt", "pi\n");
	rmSync(join(run.at, "gone.txt"));
	rmSync(join(run.at, "swap.txt"));
	put(run.at, "swap.txt/inner.txt", "pi\n");
	put(run.at, "run.sh", "#!/bin/sh\n", 0o644);
	put(run.at, "clean.txt", "pi\n");
	rmSync(join(run.at, "docs"), { recursive: true });
	put(run.at, "docs", "pi\n");
	put(run.at, "added/deep/by-pi.txt", "pi\n");
	const { change } = await w.keep(run, { item: ITEM });
	assert.deepEqual([change.files, change.blocked], [10, []]);
	return { folder: w.folder, store: w.store, change };
}

async function world(t) {
	const redis = new Redis(url);
	const keys = [];
	t.after(async () => {
		for (const key of keys) { const all = await redis.keys(`${key}*`); if (all.length > 0) await redis.del(...all); }
		redis.disconnect();
	});
	const made = await template();
	/** That folder and store over again, its task's change confirmed by a person; with `applied`, in the folder and asked back. */
	const site = async ({ applied = false } = {}) => {
		const root = realpathSync(tempDir("folder-kill-"));
		const s = { folder: join(root, "site"), store: join(root, "changes"), key: `test-folder-kill-${randomUUID()}` };
		keys.push(s.key);
		for (const of of ["folder", "store"]) cpSync(made[of], s[of], { recursive: true, preserveTimestamps: true });
		s.tasks = makeFolderTasks({ redis, key: s.key });
		s.apply = (tasks = s.tasks) => makeFolderApply({ umask: MASK, tasks, changesDir: s.store, host: "mini1" });
		await s.tasks.add({ project: "ops", folder: s.folder, by: "ops", title: "T", flow: "tidy", uncommitted: true });
		await s.tasks.step(ITEM, (x, at) => queuedStep(x, { host: "mini1", jobId: "folder-task-ops-1-1", at }));
		await s.tasks.step(ITEM, (x) => changeStep(x, 1, { change: made.change }));
		await s.tasks.step(ITEM, (x, at) => endedStep(x, 1, { at, outcome: "completed", reason: "stop", ran: true }));
		const { change } = await s.apply().show(ITEM);
		assert.deepEqual([change.misfits, change.keeps.files], [[], 5]);
		await s.tasks.step(ITEM, (x, at) => askApplyStep(x, { digest: change.digest, expected: change.expected, by: "ops", at }));
		if (!applied) return s;
		await s.apply().settle(await s.tasks.read(ITEM));
		const { kept } = await s.apply().showKept(ITEM);
		assert.deepEqual(kept.misfits, []);
		await s.tasks.step(ITEM, (x, at) => askPutBackStep(x, { expected: kept.expected, by: "ops", at }));
		return s;
	};
	/** One worker that is killed before its `at`th change, or lives with 0 and says how many there were. */
	const worker = (s, at) => new Promise((resolve, reject) => {
		execFile(process.execPath, [CHILD, JSON.stringify({ store: s.store, folder: s.folder, key: s.key, item: ITEM, at })], { env: { ...process.env, VALKEY_TEST_URL: url }, encoding: "utf8" }, (error, stdout, stderr) => {
			if (at === 0 ? error : error?.signal !== "SIGKILL") return reject(new Error(`the worker was to ${at === 0 ? "live" : `be killed at ${at}`}: ${error?.signal ?? error?.code ?? "it lived"} ${stderr}`));
			resolve(Number(stdout));
		});
	});
	/** The worker started again: what it does at every look, until nothing is asked any more. */
	const again = async (s) => {
		for (let i = 0; i < 4; i += 1) {
			const apply = s.apply();
			await apply.resume(await s.tasks.rows());
			const task = await s.tasks.read(ITEM);
			if (folderTaskPending(task) === null) return task;
			await apply.settle(task);
		}
		return assert.fail("it never ended");
	};
	return { redis, site, worker, again };
}
/** `each(at)` for every moment, a few at once. */
async function every(count, each) {
	const left = Array.from({ length: count }, (_, i) => i + 1);
	await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (left.length > 0) await each(left.shift()); }));
}
const clean = (s, said) => {
	assert.equal(readdirSync(s.folder).some((name) => name.startsWith(".pi-dispatch")), false, `${said}: nothing of ours is left in the folder`);
	assert.equal(git(s.folder, "status", "--porcelain", "--", "img"), "", `${said}: nor is what was not in the change another`);
};

test("a worker killed at any write of an Apply: the folder is as it was, or whole with what it held kept, and the page is told which", { skip, timeout: 600_000 }, async (t) => {
	const w = await world(t);
	const whole = await w.site();
	const before = tree(whole.folder);
	const count = await w.worker(whole, 0);
	const after = tree(whole.folder);
	assert.ok(count >= 90, String(count));
	assert.notDeepEqual(after, before);
	const ends = { applied: 0, undone: 0 };
	await every(count, async (at) => {
		const s = await w.site();
		const own = tree(s.folder);
		assert.deepEqual(own, before);
		await w.worker(s, at);
		const task = await w.again(s);
		const said = `killed at ${at} of ${count}`;
		clean(s, said);
		if (task.closed) {
			ends.applied += 1;
			assert.deepEqual([task.closed.how, bytesOf(tree(s.folder)), task.kept.files, task.kept.state], ["applied", bytesOf(after), 5, "kept"], said);
			// What it held is all there, and goes back as it was.
			const { kept } = await s.apply().showKept(ITEM);
			await s.tasks.step(ITEM, (x, when) => askPutBackStep(x, { expected: kept.expected, by: "ops", at: when }));
			assert.equal((await w.again(s)).kept.state, "back", said);
			assert.deepEqual(tree(s.folder), before, `${said}: put back`);
		} else {
			ends.undone += 1;
			assert.deepEqual([task.change.state, task.change.undone?.why ?? "host-stopped", task.left], ["waiting", "host-stopped", undefined], said);
			assert.deepEqual(tree(s.folder), before, `${said}: bytes, modes and times`);
		}
	});
	assert.ok(ends.applied > 0 && ends.undone > 30, JSON.stringify(ends));
});

test("a worker killed at any write of an Apply, and the task dropped before it is back: the folder is whole either way, what it held is there, and the page has the way back", { skip, timeout: 600_000 }, async (t) => {
	const w = await world(t);
	const whole = await w.site();
	const before = tree(whole.folder);
	const count = await w.worker(whole, 0);
	const after = bytesOf(tree(whole.folder));
	const ends = { applied: 0, dropped: 0 };
	await every(count, async (at) => {
		const s = await w.site();
		await w.worker(s, at);
		const said = `killed at ${at} of ${count}, and dropped`;
		// Nobody heard of it for a quarter of an hour, so the person may give it up, and does.
		const later = Date.now() + FOLDER_WRITING_MS + FOLDER_APPLY_ASK_MS;
		const tasks = makeFolderTasks({ redis: w.redis, key: s.key, now: () => later });
		if (!(await tasks.read(ITEM)).closed) assert.equal((await tasks.step(ITEM, (x, when) => dropStep(x, { by: "kim", at: when })))?.closed.how, "dropped", said);
		// The machine is back, and looks twice, its sweep of what no task has any more among it.
		for (const ms of [0, FOLDER_CHANGES_SWEEP_MS + 1]) {
			const apply = s.apply(tasks);
			await makeFolderTaskTaker({ tasks, host: "mini1", projects: () => [{ id: "ops", members: [s.folder] }], roots: [], perHour: 0, count: async () => assert.fail("nothing starts"), queueName: "q", enqueue: async () => {}, jobOf: async () => null, settleApply: apply.settle, resumeApply: apply.resume, changesDir: s.store, now: () => later + ms }).tick();
		}
		const task = await tasks.read(ITEM);
		clean(s, said);
		assert.equal(task.left, undefined, said);
		ends[task.closed.how] += 1;
		if (task.closed.how === "dropped") return assert.deepEqual(tree(s.folder), before, `${said}: bytes, modes and times`);
		assert.deepEqual([bytesOf(tree(s.folder)), task.kept.files], [after, 5], said);
		const { kept } = await s.apply(tasks).showKept(ITEM);
		await tasks.step(ITEM, (x, when) => askPutBackStep(x, { expected: kept.expected, by: "ops", at: when }));
		await s.apply(tasks).settle(await tasks.read(ITEM));
		assert.deepEqual([(await tasks.read(ITEM)).kept.state, tree(s.folder)], ["back", before], `${said}: put back`);
	});
	assert.ok(ends.applied > 0 && ends.dropped > 30, JSON.stringify(ends));
});

test("a worker killed at any write of putting back: the folder is as the Apply left it, or as it was before that, and the copies are there either way", { skip, timeout: 600_000 }, async (t) => {
	const w = await world(t);
	const whole = await w.site({ applied: true });
	const applied = bytesOf(tree(whole.folder));
	const count = await w.worker(whole, 0);
	const before = tree(whole.folder);
	assert.ok(count >= 70, String(count));
	assert.match(before["index.html"], / 640 1700000000000$/);
	const ends = { back: 0, undone: 0 };
	await every(count, async (at) => {
		const s = await w.site({ applied: true });
		await w.worker(s, at);
		const task = await w.again(s);
		const said = `killed at ${at} of ${count}`;
		clean(s, said);
		assert.equal((await readKept(s.store, ITEM, task.kept.id)).files.length, 10, `${said}: the copies stay their seven days`);
		if (task.kept.state === "back") ends.back += 1;
		else {
			ends.undone += 1;
			assert.deepEqual([task.kept.state, task.kept.undone.why, bytesOf(tree(s.folder))], ["kept", "host-stopped", applied], said);
			const { kept } = await s.apply().showKept(ITEM);
			await s.tasks.step(ITEM, (x, when) => askPutBackStep(x, { expected: kept.expected, by: "ops", at: when }));
			assert.equal((await w.again(s)).kept.state, "back", `${said}: asked again it goes`);
		}
		assert.deepEqual(tree(s.folder), before, `${said}: bytes, modes and times`);
	});
	assert.ok(ends.back > 0 && ends.undone > 20, JSON.stringify(ends));
});

test("a worker killed while it puts right what another kill left half done, at any write of that: it goes on where it was", { skip, timeout: 600_000 }, async (t) => {
	const w = await world(t);
	const half = await w.site();
	const before = tree(half.folder);
	const total = await w.worker(await w.site(), 0);
	// Where most of it is in and nothing says so yet.
	const mid = Math.floor(total * 0.75);
	await w.worker(half, mid);
	assert.notDeepEqual(tree(half.folder), before);
	const count = await w.worker(half, 0);
	assert.ok(count >= 20, String(count));
	await every(count, async (at) => {
		const s = await w.site();
		await w.worker(s, mid);
		await w.worker(s, at);
		const task = await w.again(s);
		clean(s, `killed at ${mid}, and then at ${at}`);
		assert.deepEqual([task.change.state, task.left, tree(s.folder)], ["waiting", undefined, before], `killed at ${mid}, and then at ${at} of ${count}`);
	});
});
