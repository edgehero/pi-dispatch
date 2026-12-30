/** Issue #1762: what is left of a new machine after the one yes of `up --console` (setup-ready.mjs). No docker, service or network is used. */
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { makePullCount, newSetupReady, queueAnswersHere, readSetupReady, runSetupReady, SETUP_READY_FILE, setupReadyDone, setupReadyOf, writeSetupReady } from "../src/setup-ready.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const AT = Date.UTC(2026, 11, 29, 9), DIGEST = "a".repeat(64);
/** A machine whose engine, `up` and setup host answer as told; `calls` is what was asked of them, in order. */
function machine({ queue = "ok", engine = true, proxy = "running", image = true, upCode = 0, plan = { state: "planned", plan: { digest: DIGEST } }, applied = { state: "applied", reason: "ready" }, prints = [], doc = newSetupReady({ at: AT, by: "rob" }), env = {} } = {}) {
	const dir = tempDir("pd-ready-"), calls = [], seen = [];
	chmodSync(dir, 0o700);
	writeFileSync(join(dir, ".env"), "WEBHOOK_SECRET=x\n", { mode: 0o600 });
	if (doc) writeSetupReady(dir, doc);
	const spawn = (bin, args) => {
		calls.push(`${bin} ${args[0]}`);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		const [code, text] = args[0] === "version" ? [engine ? 0 : 1, ""] : args[0] === "inspect" ? [proxy === null ? 1 : 0, `${proxy}\n`] : [image ? 0 : 1, ""];
		queueMicrotask(() => { child.stdout.emit("data", text); child.emit("close", code); });
		return child;
	};
	const deps = {
		cwd: dir, env: { PATH: "/usr/bin", ...env }, platform: "linux", now: () => AT + 1000, spawn, jobImage: { image: "pi-job:latest" }, queueAnswers: async () => queue,
		runUp: async (argv, opts) => { calls.push(`up ${argv.join(" ")} later=${opts.later.join(",")}`); for (const line of prints) { opts.out(line); seen.push(readSetupReady(dir)); } return upCode; },
		setupHost: async (request) => { calls.push(`${request.operation} ${request.phase}`); return request.phase === "plan" ? plan : applied; },
	};
	return { dir, calls, seen, run: (more = {}) => runSetupReady({ ...deps, ...more }), doc: () => readSetupReady(dir) };
}

test("the proxy and the worker first, the image last, and all four are ready", async () => {
	const m = machine();
	assert.equal(await m.run(), 0);
	assert.deepEqual(m.calls, ["docker version", "up --yes later=image,doctor", "docker inspect", "setup-worker-install plan", "setup-worker-install apply", "up --yes later=doctor", "docker image"]);
	assert.ok(setupReadyDone(m.doc()));
	assert.equal(m.doc().pid, null);
	assert.equal(statSync(join(m.dir, SETUP_READY_FILE)).mode & 0o777, 0o600);
});

test("without the yes of up --console nothing is started, also where the file is another's to write", async () => {
	const none = machine({ doc: null });
	assert.equal(await none.run(), 2);
	assert.deepEqual(none.calls, []);
	assert.ok(!existsSync(join(none.dir, SETUP_READY_FILE)));
	const open = machine();
	chmodSync(join(open.dir, SETUP_READY_FILE), 0o666);
	assert.equal(await open.run(), 2);
	assert.deepEqual(open.calls, []);
});

test("an engine that does not answer is said, and nothing after it is tried", async () => {
	const m = machine({ engine: false });
	assert.equal(await m.run(), 1);
	assert.deepEqual(m.doc().parts.proxy, { state: "failed", reason: "engine" });
	assert.equal(m.doc().parts.worker.state, "to-do");
	assert.deepEqual(m.calls, ["docker version"]);
});

test("a proxy that does not run stops before the worker, and Try again does what is left", async () => {
	const m = machine({ proxy: "exited" });
	assert.equal(await m.run(), 1);
	assert.deepEqual(m.doc().parts, { queue: { state: "ready" }, proxy: { state: "failed", reason: "proxy" }, worker: { state: "to-do" }, image: { state: "to-do" } });
	writeSetupReady(m.dir, { ...m.doc(), parts: { ...m.doc().parts, proxy: { state: "ready" }, worker: { state: "ready" }, image: { state: "failed", reason: "image" } } });
	m.calls.length = 0;
	assert.equal(await m.run(), 0);
	assert.deepEqual(m.calls, ["docker version", "up --yes later=doctor", "docker image"]);
});

test("a worker that is installed already is started, and one that cannot start says so", async () => {
	const m = machine({ plan: { state: "refused", reason: "service-exists" } });
	assert.equal(await m.run(), 1);
	assert.deepEqual(m.calls.filter((c) => c.startsWith("setup-worker")), ["setup-worker-install plan", "setup-worker-start plan"]);
	assert.deepEqual(m.doc().parts.worker, { state: "failed", reason: "worker" });
	const busy = machine({ applied: { state: "refused", reason: "setup-busy" } });
	await busy.run();
	assert.deepEqual(busy.doc().parts.worker, { state: "failed", reason: "busy" });
});

test("the image counts its parts while it comes, and one that did not arrive is a failure whatever up answered", async () => {
	const m = machine({ prints: ["0123456789ab: Pulling fs layer\nba9876543210: Pulling fs layer\n", "0123456789ab: Pull complete\n"], image: false });
	assert.equal(await m.run(), 1);
	assert.deepEqual(m.seen.map((d) => d.parts.image).filter((p) => p.of), [{ state: "working", done: 0, of: 2 }, { state: "working", done: 1, of: 2 }]);
	assert.deepEqual(m.doc().parts.image, { state: "failed", reason: "image" });
	const count = makePullCount();
	assert.equal(count("nothing of the kind"), null);
	assert.deepEqual(count("0123456789ab: Pulling fs layer\n0123456789ab: Download complete\nba9876543210: Already exists\n"), { done: 1, of: 2 });
	assert.deepEqual(count("0123456789ab: Pull complete\n"), { done: 2, of: 2 });
});

test("one that is at it is left alone, and one that was ended is not", async () => {
	const m = machine({ doc: { ...newSetupReady({ at: AT, by: "rob" }), pid: 4242 } });
	assert.equal(await m.run({ alive: () => true }), 2);
	assert.deepEqual(m.calls, []);
	assert.equal(await m.run({ alive: () => false }), 0);
	const old = machine({ doc: { ...newSetupReady({ at: AT, by: "rob" }), pid: 4242 } });
	assert.equal(await old.run({ alive: () => true, now: () => AT + 11 * 60_000 }), 0, "a pid from before a restart can be anybody's");
});

test("what it saw is kept without a key, and the file is held to its shape", async () => {
	const m = machine({ proxy: null, prints: ["pulling with sk-secret-value-123\n"], env: { SOME_API_KEY: "sk-secret-value-123" } });
	await m.run();
	const text = readFileSync(join(m.dir, SETUP_READY_FILE), "utf8");
	assert.ok(!text.includes("sk-secret-value-123"));
	assert.match(m.doc().saw, /pulling with/);
	const good = newSetupReady({ at: AT, by: "rob" });
	for (const bad of [null, [], { ...good, v: 2 }, { ...good, yes: { at: AT, by: "<b>" } }, { ...good, parts: { ...good.parts, image: { state: "gone" } } }, { ...good, parts: {} }]) assert.equal(setupReadyOf(bad), null);
	assert.deepEqual(setupReadyOf({ ...good, parts: { ...good.parts, image: { state: "failed", reason: "<script>" } } }).parts.image, { state: "failed", reason: "image" });
});

test("the queue is asked itself: an up that ends well over a Valkey that does not answer, or another's, starts no worker", async () => {
	for (const queue of ["unreachable", "wrongpass", "noauth", "open"]) {
		const m = machine({ queue, doc: newSetupReady({ at: AT, by: "rob", queue: false }) });
		assert.equal(await m.run(), 1, queue);
		assert.deepEqual(m.doc().parts.queue, { state: "failed", reason: "queue" });
		assert.match(m.doc().saw, /Valkey/, "and it says what it saw");
		assert.ok(!m.calls.some((c) => c.startsWith("setup-worker")), "nothing is started against it");
	}
});

test("a Valkey that takes any password is another's, wherever this deployment keeps its own", async () => {
	const dir = tempDir("setup-ready-queue-"), asked = [];
	const answers = (anyone) => async (url, { withoutPassword = false } = {}) => { asked.push([new URL(url).port, withoutPassword]); return { state: withoutPassword && !anyone ? "noauth" : "ok" }; };
	const here = (env, anyone) => queueAnswersHere(dir, { env, authState: answers(anyone) });
	for (const env of [{ VALKEY_URL: "redis://127.0.0.1:1", VALKEY_PASSWORD: "hush" }, { VALKEY_URL: "redis://:hush@127.0.0.1:1" }]) {
		assert.equal(await here(env, true), "open");
		assert.equal(await here(env, false), "ok");
	}
	asked.length = 0;
	assert.equal(await here({ VALKEY_URL: "redis://127.0.0.1:1" }, true), "ok");
	assert.deepEqual(asked, [["1", false]], "without a password of one's own there is nothing to compare");
});
