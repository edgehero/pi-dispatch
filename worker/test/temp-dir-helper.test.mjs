import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #507: in a file with a top-level await, `node:test` runs the root `after()` hooks once the tests declared
 * BEFORE the await have finished, while the module is still suspended on it. A test declared after the await still
 * runs, but after those hooks, so the helper's hook never saw its directory: `output-cap.test.mjs` left one per run
 * under a TMPDIR of its own. The helper now also removes its directories on the process `exit` event.
 *
 * Proved in a child `node --test` run per workspace helper, including the gateway's re-export. The fixture reports
 * the order its own root hook and its late test ran in, so the test also
 * shows the hazard is real on this Node: if the hook ever ran after the late test, the fixture would prove nothing.
 */
const root = fileURLToPath(new URL("../../", import.meta.url));
const HELPERS = ["worker", "receiver", "admin", "image/runner", "gateway"].map((ws) => join(root, ws, "test", "helpers", "temp-dir.mjs"));

function runChild(helper) {
	const work = tempDir("pi-dispatch-tla-");
	const reportPath = join(work, "order.txt");
	const fixture = join(work, "child.test.mjs");
	writeFileSync(
		fixture,
		`import { appendFileSync } from "node:fs";
import { after, test } from "node:test";
import { tempDir } from ${JSON.stringify(pathToFileURL(helper).href)};

after(() => appendFileSync(${JSON.stringify(reportPath)}, "hook\\n"));
test("declared before the await", () => {});
await new Promise((resolve) => setTimeout(resolve, 100));
test("declared after the await", () => {
	appendFileSync(${JSON.stringify(reportPath)}, "late " + tempDir("pi-dispatch-tla-late-") + "\\n");
});
`,
	);
	// NODE_TEST_CONTEXT marks the parent runner's own children; inherited, the child would report to a parent that is
	// not listening instead of running the fixture. Dropped so the child is a plain run.
	const env = { ...process.env };
	delete env.NODE_TEST_CONTEXT;
	const child = spawnSync(process.execPath, ["--test", fixture], { env, encoding: "utf8", timeout: 30000 });
	const order = readFileSync(reportPath, "utf8").trim().split("\n");
	const late = order.find((line) => line.startsWith("late "))?.slice("late ".length) ?? null;
	const survived = late !== null && existsSync(late);
	if (late !== null) rmSync(late, { recursive: true, force: true });
	return { status: child.status, order: order.map((line) => line.split(" ")[0]), survived };
}

for (const helper of HELPERS) {
	const name = helper.slice(root.length);
	test(`${name}: a directory made by a test declared after a top-level await is removed, though the root hook ran before that test (#507)`, () => {
		const { status, order, survived } = runChild(helper);
		assert.equal(status, 0);
		assert.deepEqual(order, ["hook", "late"], "the root hook ran before the late test: the case the exit backstop exists for");
		assert.equal(survived, false, "the late test's directory survived the file");
	});
}

/**
 * Issue #1656: a run that is stopped ends by a signal, which runs no hook and no `exit`. A child of its own per case, whose TMPDIR holds
 * nothing but what it makes, stopped once its test has said that its directories are there. `inner` is what else the file does.
 */
async function stopChild(helper, signal, { inner = "", runner = false } = {}) {
	const work = tempDir("pi-dispatch-stop-");
	const tmp = join(work, "tmp");
	mkdirSync(tmp);
	const fixture = join(work, "child.test.mjs");
	writeFileSync(
		fixture,
		`import { writeSync } from "node:fs";
import { test } from "node:test";
import { tempDir } from ${JSON.stringify(pathToFileURL(helper).href)};
${inner}
test("runs until it is stopped", async () => {
	for (let i = 0; i < 3; i += 1) tempDir("pi-dispatch-stop-left-");
	writeSync(2, "made\\n");
	await new Promise((resolve) => setTimeout(resolve, 6000));
});
`,
	);
	const env = { ...process.env, TMPDIR: tmp };
	delete env.NODE_TEST_CONTEXT;
	const child = spawn(process.execPath, [...(runner ? ["--test", "--test-reporter=tap"] : []), fixture], { env, stdio: ["ignore", "pipe", "pipe"] });
	const ended = new Promise((resolve) => child.once("close", (code, by) => resolve({ code, by })));
	const left = () => readdirSync(tmp).filter((name) => name.startsWith("pi-dispatch-stop-left-"));
	let out = "";
	child.stdout.on("data", (part) => { out += part; });
	const made = Date.now() + 15000;
	while (left().length < 3 && Date.now() < made) await new Promise((resolve) => setTimeout(resolve, 20));
	const before = left().length;
	child.kill(signal);
	const end = await ended;
	// The runner stops its files and does not wait for them.
	const gone = Date.now() + 5000;
	while (left().length > 0 && Date.now() < gone) await new Promise((resolve) => setTimeout(resolve, 20));
	return { ...end, before, left: left().length, out };
}

for (const helper of HELPERS) {
	const name = helper.slice(root.length);
	test(`${name}: a file stopped by SIGINT or SIGTERM leaves none of its directories, and still ends as stopped (#1656)`, async () => {
		for (const signal of ["SIGINT", "SIGTERM"]) {
			const { before, left, code, by } = await stopChild(helper, signal);
			assert.deepEqual({ before, left, code, by }, { before: 3, left: 0, code: null, by: signal });
		}
	});
}

/**
 * Issue #1669: a file that writes a result to a reader that is gone gets `EPIPE`, and Node ends it with exit code 7, past every handler, hook and `exit`.
 * `node --test` that is stopped does this to a file now and then; here the reader goes first and the file writes after, so it is so every time.
 */
async function unreadChild(helper) {
	const work = tempDir("pi-dispatch-unread-");
	const [tmp, go, fixture] = ["tmp", "go", "child.test.mjs"].map((name) => join(work, name));
	mkdirSync(tmp);
	writeFileSync(
		fixture,
		`import { existsSync, writeSync } from "node:fs";
import { test } from "node:test";
import { tempDir } from ${JSON.stringify(pathToFileURL(helper).href)};

test("ends once nobody reads", async () => {
	for (let i = 0; i < 3; i += 1) tempDir("pi-dispatch-unread-left-");
	writeSync(2, "made\\n");
	while (!existsSync(${JSON.stringify(go)})) await new Promise((resolve) => setTimeout(resolve, 5));
});
test("runs after the failed write", async () => { await new Promise((resolve) => setTimeout(resolve, 5000)); });
`,
	);
	const env = { ...process.env, TMPDIR: tmp };
	delete env.NODE_TEST_CONTEXT;
	const left = () => readdirSync(tmp).filter((name) => name.startsWith("pi-dispatch-unread-left-")).length;
	const child = spawn(process.execPath, [fixture], { env, stdio: ["ignore", "pipe", "pipe"] });
	const ended = new Promise((resolve) => child.once("close", (code, by) => resolve({ code, by })));
	let before = null;
	child.stderr.on("data", () => {
		if (before !== null) return;
		before = left();
		child.stdout.once("close", () => writeFileSync(go, ""));
		child.stdout.destroy();
	});
	return { ...(await ended), before, left: left() };
}

for (const helper of HELPERS) {
	const name = helper.slice(root.length);
	test(`${name}: a file whose reader is gone when it writes leaves none of its directories, and still ends as failed (#1669)`, async () => {
		// Node's own test runner ends such a file: with 7 on Node 22, with 1 since Node 24 (issue #1851). Both are a failure.
		const { code, ...rest } = await unreadChild(helper);
		assert.deepEqual(rest, { by: null, before: 3, left: 0 });
		assert.ok([1, 7].includes(code), `ended with ${code}`);
	});
}

test("under `node --test` a stopped run leaves nothing either, and does not pass (#1656)", async () => {
	for (const signal of ["SIGINT", "SIGTERM"]) {
		const { before, left, code, by, out } = await stopChild(HELPERS[0], signal, { runner: true });
		assert.deepEqual([before, left], [3, 0], signal);
		assert.ok(by === signal || code !== 0, `${signal}: ${code} ${by}\n${out}`);
		assert.doesNotMatch(out, /^ok 1 - runs until it is stopped/m);
	}
});

test("where the code under test listens to the signal itself, the ending is its own; two copies of the helper never wait for each other (#1656)", async () => {
	const own = await stopChild(HELPERS[0], "SIGTERM", { inner: 'let asked = 0; process.on("SIGTERM", () => { asked += 1; setTimeout(() => process.exit(6 + asked), 50); });' });
	assert.deepEqual([own.before, own.left, own.code, own.by], [3, 0, 7, null], "asked to stop once: a second signal often means now");
	const twice = await stopChild(HELPERS[0], "SIGTERM", { inner: `import ${JSON.stringify(`${pathToFileURL(HELPERS[0]).href}?twice`)};` });
	assert.deepEqual([twice.before, twice.left, twice.code, twice.by], [3, 0, null, "SIGTERM"]);
});

test("proper-lockfile's signal-exit, which the auth store and pi's loader load, acts only as the last listener: neither waits for the other (#1656)", async () => {
	// Beside one copy of the helper and beside two. The file must end by the signal, not run on and pass.
	const load = `import { createRequire } from "node:module";\ncreateRequire(${JSON.stringify(join(root, "worker", "package.json"))})("proper-lockfile");\nif (process.__signal_exit_emitter__?.count !== 1) throw new Error("signal-exit is not there: this proves nothing");`;
	// Nothing here loads version 4 yet, so this is its rule by hand: it ends the process only where every listener is its own.
	const four = 'globalThis[Symbol.for("signal-exit emitter")] = { count: 1 };\nfor (const s of ["SIGINT", "SIGTERM"]) { const own = () => { if (process.listeners(s).length !== 1) return; process.removeListener(s, own); process.kill(process.pid, s); }; process.on(s, own); }';
	for (const signal of ["SIGINT", "SIGTERM"]) {
		for (const inner of [load, four, `import ${JSON.stringify(`${pathToFileURL(HELPERS[0]).href}?twice`)};\n${load}`]) {
			const { before, left, code, by } = await stopChild(HELPERS[0], signal, { inner });
			assert.deepEqual({ before, left, code, by }, { before: 3, left: 0, code: null, by: signal });
		}
	}
	const own = await stopChild(HELPERS[0], "SIGTERM", { inner: `${load}\nlet asked = 0; process.on("SIGTERM", () => { asked += 1; setTimeout(() => process.exit(6 + asked), 50); });` });
	assert.deepEqual([own.left, own.code, own.by], [0, 7, null], "and beside a listener of the code's own, the ending is still that one's");
});
