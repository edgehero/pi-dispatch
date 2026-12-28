import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { test } from "node:test";
import { makeProbeRunner, probeValue } from "../src/health-probe.mjs";
import { parseHealthProbes } from "../src/health-profiles.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const posix = { skip: process.platform === "win32" };
const script = (dir, name, body) => {
	const path = join(dir, name);
	writeFileSync(path, `#!/bin/sh\n${body}\n`);
	chmodSync(path, 0o755);
	return path;
};
const at = { project: "web", target: "coverage" };
// A process that has ended and that nobody waited for still answers signal 0: it is gone all the same. Who waits for an orphan is
// the machine's first process, which in a container may never do it.
// Where there is a `/proc`, one that is not in it was cleaned up since the signal (issue #1696); macOS has none, so there a file that is missing says nothing.
const ended = (pid, { stat = (p) => readFileSync(`/proc/${p}/stat`, "utf8"), platform = process.platform } = {}) => {
	try { return /^\d+ \(.*\) [ZX] /s.test(stat(pid)); } catch (error) { return platform === "linux" && ["ENOENT", "ESRCH"].includes(error?.code); }
};
const alive = (pid, { signal = (p) => process.kill(p, 0), ...seen } = {}) => { try { signal(pid); } catch { return false; } return !ended(pid, seen); };
/** Whether a process ends within two seconds, by the look that said so: a second one could say something else. */
const gone = async (pid, look = alive) => {
	for (let i = 0; i < 100; i += 1) { if (!look(pid)) return true; await sleep(20); }
	return false;
};

test("PI_HEALTH_PROBES: names and absolute paths, refused by place or name and never by path", () => {
	assert.deepEqual({ ...parseHealthProbes(" coverage:/a/b , size:/c/d:e ,") }, { coverage: "/a/b", size: "/c/d:e" });
	assert.deepEqual(Object.keys(parseHealthProbes(undefined)), []);
	assert.equal(parseHealthProbes("").constructor, undefined, "a name nobody declared is found nowhere");
	for (const raw of ["/secret/place", "a:secret/place", "-a:/secret/place", "a:/x,a:/secret/place", "a b:/secret/place", "a:"]) {
		assert.throws(() => parseHealthProbes(raw), (error) => error.piDispatchConfig === true && /PI_HEALTH_PROBES/.test(error.message) && !error.message.includes("secret"), raw);
	}
});

test("the output is one finite number under one key and nothing else", () => {
	assert.deepEqual(['{"value": 91.5}', ' { "value" : -3e2 }\n', '{"value":0}'].map(probeValue), [91.5, -300, 0]);
	for (const text of ["", "91", '{"value":"91"}', '{"value":null}', '{"value":1,"value":2}', '{"value":1,"note":"x"}', '{"value":1} x', 'x {"value":1}', '{"value":1e999}', '{"value":007}', '{"Value":1}', "[1]", '{"value":1}{"value":2}']) assert.equal(probeValue(text), null, text);
});

test("a probe runs with the two ids, no shell and none of the worker's credentials", posix, async () => {
	const dir = tempDir("pd-1316-probe-");
	const seen = join(dir, "seen");
	const path = script(dir, "p", `printf '%s|%s|' "$1" "$2" > ${seen}; env >> ${seen}; echo '{"value": 12.5}'`);
	const run = makeProbeRunner({ probes: { coverage: path }, hostEnv: { ...process.env, GITHUB_TOKEN: "ghp_private", ANTHROPIC_API_KEY: "sk-private", VALKEY_URL: "redis://private" } });
	assert.deepEqual(await run("coverage", at), { value: 12.5 });
	const text = readFileSync(seen, "utf8");
	assert.match(text, /^web\|coverage\|/);
	assert.doesNotMatch(text, /private|GITHUB_TOKEN|ANTHROPIC|VALKEY/);
	assert.match(text, /^(?:.*\n)*PATH=/m);
});

test("each way a probe can fail has its own word, and none is an answer", posix, async () => {
	const dir = tempDir("pd-1316-probe-bad-");
	const plain = join(dir, "plain");
	writeFileSync(plain, "x");
	chmodSync(plain, 0o644);
	symlinkSync(script(dir, "real", `echo '{"value": 1}'`), join(dir, "link"));
	const probes = { plain, gone: join(dir, "gone"), dir, link: join(dir, "link"), words: script(dir, "words", "echo done"), two: script(dir, "two", `echo '{"value": 1}'; echo '{"value": 2}'`), code: script(dir, "code", `echo '{"value": 1}'; exit 3`), silent: script(dir, "silent", "exit 0"), big: script(dir, "big", "yes 0123456789 | head -c 200000"), format: join(dir, "format") };
	writeFileSync(probes.format, "\u0000\u0001 no program");
	chmodSync(probes.format, 0o755);
	const run = makeProbeRunner({ probes });
	const said = Object.fromEntries(await Promise.all([...Object.keys(probes), "undeclared", "toString"].map(async (name) => [name, await run(name, at)])));
	assert.deepEqual(said, {
		plain: { unknown: "probe-unknown" }, gone: { unknown: "probe-unknown" }, dir: { unknown: "probe-unknown" }, undeclared: { unknown: "probe-unknown" }, toString: { unknown: "probe-unknown" },
		link: { value: 1 }, words: { unknown: "probe-invalid" }, two: { unknown: "probe-invalid" }, code: { unknown: "probe-invalid" }, silent: { unknown: "probe-invalid" }, big: { unknown: "probe-invalid" }, format: { unknown: "probe-invalid" },
	});
});

test("a process that is cleaned up between the signal and the look at it is gone, and one that runs is alive (#1696)", posix, async () => {
	const missing = (code) => ({ signal: () => true, stat: () => { throw Object.assign(new Error(code), { code }); } });
	for (const code of ["ENOENT", "ESRCH"]) assert.deepEqual(["linux", "darwin"].map((platform) => alive(7, { ...missing(code), platform })), [false, true], code);
	assert.equal(alive(7, { ...missing("EACCES"), platform: "linux" }), true, "one that may not be read is not known to be gone");
	const reads = (state) => ({ signal: () => true, stat: () => `7 (a) b) ${state} 1 7`, platform: "linux" });
	assert.deepEqual(["Z", "X", "S", "R"].map((state) => alive(7, reads(state))), [false, false, true, true]);
	assert.equal(alive(process.pid), true);
	// Gone in the first look and cleaned up by the second: what the first said stands.
	const looks = [true, false, true];
	assert.equal(await gone(7, () => looks.shift()), true);
	assert.equal(looks.length, 1, "nobody looks again");
});

test("a probe past its time is ended with every process it started, and so is what a good one leaves behind", posix, async () => {
	const dir = tempDir("pd-1316-probe-group-");
	const pidOf = async (name) => {
		for (let i = 0; i < 100 && !existsSync(join(dir, name)); i += 1) await sleep(20);
		return Number(readFileSync(join(dir, name), "utf8"));
	};
	const slow = script(dir, "slow", `sleep 60 & echo $! > ${join(dir, "slow.tmp")}; mv ${join(dir, "slow.tmp")} ${join(dir, "slow.pid")}; wait`);
	const leaves = script(dir, "leaves", `sleep 60 & echo $! > ${join(dir, "leaves.pid")}; echo '{"value": 5}'`);
	const hung = makeProbeRunner({ probes: { slow }, timeoutMs: 1500 })("slow", at);
	const child = await pidOf("slow.pid");
	assert.deepEqual(await hung, { unknown: "probe-timeout" });
	assert.equal(await gone(child), true, "the script's own child is ended too");
	assert.deepEqual(await makeProbeRunner({ probes: { leaves } })("leaves", at), { value: 5 }, "a good answer is not held back by what holds the pipe");
	assert.equal(await gone(await pidOf("leaves.pid")), true);
});

test("a worker that stops ends the probe and learns nothing", posix, async () => {
	const dir = tempDir("pd-1316-probe-abort-");
	const stop = new AbortController();
	const run = makeProbeRunner({ probes: { slow: script(dir, "slow", "sleep 60") } });
	const going = run("slow", { ...at, signal: stop.signal });
	stop.abort();
	assert.deepEqual(await going, { aborted: true });
	assert.deepEqual(await run("slow", { ...at, signal: stop.signal }), { aborted: true });
});
