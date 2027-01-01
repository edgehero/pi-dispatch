import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHmac } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createConnection } from "node:net";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { after, test as plain } from "node:test";
import { fileURLToPath } from "node:url";
import { AGENT_BINS, AGENT_HOMES, AGENT_UID, TALK_MAX_BYTES, filesBelow, holdAgent, openAbove, openApart } from "../src/agent-apart.mjs";
import { apartHere } from "./helpers/apart-here.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** Where a proof or a right is missing the other end may wait for ever: then a test fails, and does not hang. */
const test = (name, run) => plain(name, { timeout: 60_000 }, run);
// And what it then left open would keep this process for ever.
after(() => { setTimeout(() => process.exit(process.exitCode || 1), 10_000).unref(); });

/** A program that plays the agent: `body` is a shell script. */
const program = (root, body) => { const at = join(root, "agent"); writeFileSync(at, `#!/bin/sh\n${body}\n`); chmodSync(at, 0o755); return at; };
const mode = (path) => (statSync(path).mode & 0o777).toString(8);
/** One run of `body` in a folder of its own, with what it said. */
async function ran(body, make = {}, { signIn, spawnFn, during = () => {} } = {}) {
	const root = tempDir("apart-"), { apart, done } = await apartHere({ bin: program(root, body), base: root, open: () => null, signIn, spawnFn }), lines = [], errors = [];
	const run = apart.start((dir) => ({ files: [], args: [], env: { PATH: process.env.PATH }, ...(typeof make === "function" ? make(dir) : make) }), { onLine: (line) => { lines.push(line); if (line === "ready") void Promise.resolve(during(run, root)).then(() => run.end()); }, onError: (part) => errors.push(part) });
	const exit = await run.exited;
	return { root, apart, run, lines, errors: errors.join(""), exit, done };
}
/** Speaks to the runner by hand: what it answers, line by line, and whether it hung up. */
function stranger(port) {
	const socket = createConnection({ host: "127.0.0.1", port }), lines = [], gone = new Promise((resolve) => socket.once("close", resolve));
	socket.on("error", () => {});
	createInterface({ input: socket }).on("line", (line) => lines.push(JSON.parse(line))).on("error", () => {});
	return { say: (message) => socket.write(typeof message === "string" ? message : `${JSON.stringify(message)}\n`), lines, gone, end: () => socket.destroy() };
}
const until = async (what) => { for (let i = 0; i < 200 && !what(); i += 1) await new Promise((resolve) => setTimeout(resolve, 10)); assert.ok(what(), String(what)); };

test("its folder is closed to everyone else, but for the skills, which nobody else can change (issue #1842)", async () => {
	const seen = {};
	const { run, exit, done, root } = await ran("echo ready; cat > /dev/null", {
		files: [{ at: "home/.gemini/config/AGENTS.md", text: "RULES" }, { at: "home/bin/x", text: "x", exec: true }, { at: "skills/tidy/scripts/run.sh", text: "y", exec: true }, { at: "skills/tidy/SKILL.md", data: Buffer.from("TIDY").toString("base64") }], signInAt: "home/.gemini/token",
	}, { signIn: "MADE-UP", during: (one) => {
		for (const at of ["", "home", "temp", "empty", "home/.gemini", "home/.gemini/token", "home/.gemini/config/AGENTS.md", "home/bin/x", "skills", "skills/tidy/scripts", "skills/tidy/scripts/run.sh", "skills/tidy/SKILL.md"]) seen[at] = mode(join(one.dir, at));
		seen.root = mode(join(one.dir, ".."));
		seen.token = readFileSync(join(one.dir, "home/.gemini/token"), "utf8");
	} });
	assert.deepEqual(seen, {
		root: "711", "": "711", home: "700", temp: "700", empty: "700", "home/.gemini": "700", "home/.gemini/token": "600", "home/.gemini/config/AGENTS.md": "600", "home/bin/x": "700",
		skills: "755", "skills/tidy/scripts": "755", "skills/tidy/scripts/run.sh": "755", "skills/tidy/SKILL.md": "644", token: "MADE-UP",
	});
	assert.deepEqual(exit, { code: 0, signal: null, spawned: true });
	run.drop();
	await until(() => !existsSync(run.dir));
	assert.deepEqual(await done(), { proved: true });
	assert.deepEqual(readdirSync(root), ["agent"], "and once it is over there is nothing left");
});

test("it is started with the variables it is handed and no other, in an empty folder, and hears what it is told", async () => {
	process.env.APART_SECRET = "not-its-business";
	const given = [];
	const { lines, errors, exit, done, run } = await ran('pwd; ls -A | wc -l; echo ready; read said; echo "heard $said"; echo "$1 $2"; echo oops >&2; exit 3', { args: ["a b", "c"], env: { PATH: process.env.PATH, MINE: "1" } }, { during: (one) => one.say("Do it."), spawnFn: (bin, args, options) => { given.push(Object.keys(options.env).sort()); return spawn(bin, args, options); } }).finally(() => { delete process.env.APART_SECRET; });
	assert.deepEqual(given, [["HOME", "MINE", "PATH", "TMPDIR"]]);
	assert.ok(lines[0].endsWith(`${run.dir.split("/").at(-2)}/1/empty`), lines[0]);
	assert.deepEqual(lines.slice(1).map((line) => line.trim()), ["0", "ready", "heard Do it.", "a b c"]);
	assert.deepEqual([errors, exit.code], ["oops\n", 3]);
	await done();
});

test("without a sign-in of its own it gets none, and a program that is not there says so", async () => {
	const none = await ran("ls -A ../home", { signInAt: "home/token" });
	assert.deepEqual(none.lines, []);
	await none.done();
	const unasked = await ran("ls -A ../home", {}, { signIn: "MADE-UP" });
	assert.deepEqual(unasked.lines, [], "a run that is signed out is not handed the one its holder has");
	await unasked.done();
	const root = tempDir("apart-"), { apart, done } = await apartHere({ bin: "/nowhere/agent", base: root, open: () => null });
	assert.deepEqual(await apart.start(() => ({ files: [], args: [], env: {} }), { onLine: () => {}, onError: () => {} }).exited, { code: null, signal: null, spawned: false });
	assert.equal(await apart.version(), null);
	await done();
});

test("no file is written outside the run's folder, however it is named, and a wrong one starts nothing", async () => {
	for (const at of ["../out", "home/../../out", "/etc/out", "skills/../../out", ""]) {
		const { exit, lines, done, root } = await ran("echo started", { files: [{ at, text: "x" }] });
		// A path from the root of the machine stands below the run's folder, where it does no harm.
		if (at === "/etc/out") assert.equal(exit.code, 0); else assert.deepEqual([exit.spawned, lines], [false, []], at);
		await done();
		assert.deepEqual(readdirSync(root), ["agent"], at);
	}
	const twice = await ran("echo started", { files: [{ at: "home/a", text: "x" }, { at: "home/a", text: "y" }] });
	assert.deepEqual([twice.exit.spawned, twice.exit.why], [false, "EEXIST"]);
	await twice.done();
});

test("who does not have this run's key is told nothing and does not take the holder's place", async () => {
	const root = tempDir("apart-"), bin = program(root, "echo mine");
	let given, held;
	const apart = await openApart({ ask: async (one) => {
		given = one;
		const guess = stranger(one.port), early = stranger(one.port), noise = stranger(one.port);
		guess.say({ nonce: "n" });
		await until(() => guess.lines.length === 1);
		// It proves itself to whoever asks, and only the one with the key can tell.
		assert.equal(guess.lines[0].proof, createHmac("sha256", one.key).update("runner:n").digest("hex"));
		guess.say({ proof: createHmac("sha256", "guessed").update(`holder:${guess.lines[0].nonce}`).digest("hex"), root: "/tmp/mine" });
		early.say({ op: "start" });
		noise.say("no json\n");
		await Promise.all([guess.gone, early.gone, noise.gone]);
		// Its own answer sent back to it is no proof either: each side signs who it is.
		const mirror = stranger(one.port);
		mirror.say({ nonce: "a" });
		await until(() => mirror.lines.length === 1);
		mirror.say({ nonce: mirror.lines[0].nonce });
		await until(() => mirror.lines.length === 2);
		mirror.say({ proof: mirror.lines[1].proof, root: "/tmp/mine" });
		await mirror.gone;
		held = holdAgent({ given: one, bin, base: root, open: () => null });
	} });
	assert.notEqual(apart.root, "/tmp/mine");
	const late = createConnection({ host: "127.0.0.1", port: given.port });
	assert.equal(await new Promise((resolve) => { late.once("error", (error) => resolve(error.code)); late.once("connect", () => { late.destroy(); resolve("connected"); }); }), "ECONNREFUSED", "once it has come, nobody listens any more");
	apart.close();
	assert.deepEqual(await held, { proved: true });
});

test("a holder that is answered by somebody else hands over nothing and leaves nothing", async () => {
	const { createServer } = await import("node:net"), root = tempDir("apart-"), heard = [];
	const server = createServer((socket) => { socket.on("error", () => {}); createInterface({ input: socket }).on("line", (line) => { heard.push(JSON.parse(line)); socket.write(`${JSON.stringify({ proof: "00".repeat(32), nonce: "x" })}\n${JSON.stringify({ op: "start", run: 1, files: [], args: [], env: {}, signInAt: "home/t" })}\n`); }).on("error", () => {}); });
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	assert.deepEqual(await holdAgent({ given: { port: server.address().port, key: "k".repeat(43), signIn: "MADE-UP" }, bin: "/nowhere", base: root, open: () => null }), { proved: false });
	assert.deepEqual([heard.map((one) => Object.keys(one)), readdirSync(root)], [[["nonce"]], []]);
	server.close();
});

test("one that never comes is said within its time, and one that goes ends every run of it", async () => {
	await assert.rejects(openApart({ ask: () => {}, waitMs: 60 }), (error) => error.code === "agent-apart-late");
	const root = tempDir("apart-"), stop = new AbortController();
	let held;
	const apart = await openApart({ ask: (given) => { held = holdAgent({ given, bin: program(root, "echo $$; exec sleep 60"), base: root, open: () => null, signal: stop.signal }); } }), lines = [];
	const run = apart.start(() => ({ files: [], args: [], env: { PATH: process.env.PATH } }), { onLine: (line) => { lines.push(line); }, onError: () => {} });
	await until(() => lines.length === 1);
	// The worker that started it is gone: so is its stdin, and with it everything of the agent.
	stop.abort();
	await held;
	assert.deepEqual(await run.exited, { code: null, signal: null, spawned: true, lost: true });
	assert.equal(await Promise.race([run.kept(["home"]), new Promise((resolve) => setTimeout(() => resolve("waits"), 300))]), null, "and what is asked of it after that has an answer too");
	const after = apart.start(() => assert.fail("nothing is made ready for it"), { onLine: () => {}, onError: () => {} });
	assert.equal((await after.exited).lost, true);
	after.say("x");
	await until(() => { try { process.kill(Number(lines[0]), 0); return false; } catch { return true; } });
	assert.deepEqual(readdirSync(root), ["agent"]);
});

test("what it keeps comes back as it takes it again, without a link, and not past its size", async () => {
	const { run, done } = await ran('mkdir -p "$HOME/talk/deep"; printf TALK > "$HOME/talk/deep/one"; ln -s /etc/hosts "$HOME/talk/link"; printf SECRET > "$HOME/other"');
	assert.deepEqual(await run.kept(["home/talk", "home/none"]), [{ at: "home/talk/deep/one", data: Buffer.from("TALK").toString("base64") }]);
	assert.deepEqual([await run.look("SECRET"), await run.look("NOT-THERE")], [true, false]);
	assert.equal(await run.kept(["../.."]), null, "and nothing outside its own folder");
	await done();
	const large = await ran(`dd if=/dev/zero of="$HOME/big" bs=1048576 count=${TALK_MAX_BYTES / 1048576 + 1} 2>/dev/null; mkdir "$HOME/t"; mv "$HOME/big" "$HOME/t/big"`);
	assert.equal(await large.run.kept(["home/t"]), null);
	await large.done();
});

test("only plain files of a skill are taken along", () => {
	const root = tempDir("below-");
	mkdirSync(join(root, "a"));
	writeFileSync(join(root, "a", "x"), "x");
	symlinkSync("/etc/hosts", join(root, "a", "out"));
	symlinkSync("/etc", join(root, "folder"));
	assert.deepEqual(filesBelow(root, "skills/s"), [{ at: "skills/s/a/x", data: Buffer.from("x").toString("base64"), exec: false }]);
});

test("the holder starts as its own user alone, for an agent there is", () => {
	const holder = fileURLToPath(new URL("../agent-holder.mjs", import.meta.url)), start = (...args) => { const got = spawnSync(process.execPath, [holder, ...args], { input: "{}\n", encoding: "utf8" }); return [got.status, got.stderr.trim()]; };
	assert.notEqual(process.getuid(), AGENT_UID);
	assert.deepEqual(start("antigravity"), [2, "the agent's holder has to run as the agent's own user"]);
	for (const args of [[], ["constructor"], ["pi"]]) assert.deepEqual(start(...args), [2, "usage: agent-holder.mjs <agent> [--tell]"]);
	assert.deepEqual(Object.keys(AGENT_BINS), ["antigravity"]);
	// It is handed the sign-in, so it loads Node and one file of ours, and nothing a package could have changed.
	for (const file of ["../agent-holder.mjs", "../src/agent-apart.mjs"]) for (const [, from] of readFileSync(new URL(file, import.meta.url), "utf8").matchAll(/^import .* from "([^"]+)";$/gm)) assert.ok(from.startsWith("node:") || from === "./src/agent-apart.mjs", from);
});

test("it starts nowhere that somebody else may write above: what stands there runs as the agent's user at its next start", async () => {
	const dir = (mode, uid = 0) => ({ mode: 0o040000 | mode, uid });
	const sound = { "/": dir(0o755), "/opt": dir(0o755), "/opt/run": dir(0o711, AGENT_UID) };
	const of = (over = {}) => openAbove("/opt/run", { uid: AGENT_UID, stat: (at) => ({ ...sound, ...over })[at] });
	assert.equal(of(), null);
	assert.equal(of({ "/opt": dir(0o1777) }), "/opt", "a folder that is everybody's, as /tmp is, though each may take away only its own");
	assert.equal(of({ "/opt": dir(0o775) }), "/opt", "one of a group");
	assert.equal(of({ "/": dir(0o755, 1001) }), "/", "one of the job's user");
	assert.equal(of({ "/opt/run": dir(0o711, 1001) }), "/opt/run", "its own place, where that is another's");
	assert.equal(of({ "/opt": { mode: 0o120777, uid: 0 } }), "/opt", "a link");
	assert.throws(() => openAbove("/opt/run", { uid: AGENT_UID, stat: () => { throw Object.assign(new Error("no"), { code: "ENOENT" }); } }), { code: "ENOENT" });
	assert.ok(AGENT_HOMES.startsWith("/opt/pi-dispatch/"), "and never below a folder that is everybody's");
	// It says so before it speaks to anybody, and leaves nothing.
	const root = tempDir("apart-"), asked = [];
	await assert.rejects(holdAgent({ given: { port: 1, key: "k".repeat(43), signIn: "MADE-UP" }, bin: "/nowhere", base: root, open: (at) => { asked.push(at); return "/tmp"; } }), { code: "agent-apart-open" });
	assert.deepEqual([asked, readdirSync(root)], [[root], []]);
});
