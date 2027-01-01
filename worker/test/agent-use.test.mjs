import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { AGENT_USE_KEY, agentJobsUseField, findAntigravity, makeAgentJobsUse, makeAgentUse, parseAgentJobsUse, overageOf, parseAgentUse, readAgentUse, readAntigravityUse, runAgent, normalizeAntigravityUse } from "../src/agent-use.mjs";
import { AGENT_OVERAGE_WORDS, AGENT_OVERAGES, agentUseView } from "../src/plan-use-view.mjs";
import { PLAN_USE_LOOKED_KEY } from "../src/plan-use.mjs";
import { parseAntigravityBin } from "../src/config.mjs";
import { readSubscriptionStatus } from "../src/subscription-status.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1778, REQ-AGENT-USE-SHOWN: how full Google's own agent is, asked of the program on its machine and shown alone. No test asks Google anything.

const NOW = Date.UTC(2026, 11, 30, 12), MIN = 60_000, HOUR = 60 * MIN;
const WINDOWS = [{ window: "five-hour", scope: "scoped", name: "Gemini models", usedPercent: 42, resetAt: NOW + HOUR, state: "available" }];
/** A Valkey of one hash and one mark, with what was asked of it. */
const valkey = ({ looked = false, stored = null } = {}) => {
	const hash = new Map(stored === null ? [] : [["mini1", stored]]), said = [];
	return { hash, said, looked, hget: async (_key, field) => hash.get(field) ?? null, hgetall: async () => Object.fromEntries(hash), hset: async (key, field, value) => { assert.equal(key, AGENT_USE_KEY); said.push("set"); hash.set(field, value); }, hdel: async (_key, field) => { said.push("del"); hash.delete(field); }, pexpire: async () => 1,
		async get(key) { assert.equal(key, PLAN_USE_LOOKED_KEY); return this.looked ? String(NOW) : null; } };
};

test("where Antigravity is has to be a whole path, and none is off", () => {
	assert.deepEqual([parseAntigravityBin(undefined), parseAntigravityBin(""), parseAntigravityBin("/opt/agy")], [null, null, "/opt/agy"]);
	assert.throws(() => parseAntigravityBin("agy"), (e) => e.piDispatchConfig === true && /PI_ANTIGRAVITY_BIN/.test(e.message));
});

test("whether it goes on with credits is only what its own file says: silence is not off, since the desktop app may have turned it on", () => {
	assert.deepEqual(['{"useG1Credits":true}', '{"useG1Credits":false}', "{}", '{"useG1Credits":"false"}', "not json", ""].map(overageOf), ["on", "off", "unknown", "unknown", "unknown", "unknown"]);
	assert.deepEqual(Object.keys(AGENT_OVERAGE_WORDS), [...AGENT_OVERAGES]);
});

test("a program that is signed out is asked nothing more, so it opens no browser on a machine nobody sits at", async () => {
	const asked = [], run = (codes) => async (bin, args) => { asked.push(args.join(" ")); return codes[asked.length - 1]; };
	const read = (codes) => { asked.length = 0; return readAntigravityUse({ bin: "/opt/agy", now: () => NOW, run: run(codes), env: { HOME: "/home/me" }, readFile: (path) => { assert.equal(path, "/home/me/.gemini/antigravity-cli/settings.json"); return '{"useG1Credits":false}'; } }); };
	assert.deepEqual(await read([{ code: 1, stdout: "" }]), { state: "signed-out", overage: "off", windows: null });
	assert.deepEqual([(await read([{ code: 1, stdout: "", heard: true }])).state, (await read([{ code: 1, stdout: "", heard: false }])).state], ["signed-out", "failed"], "it ends the same way where Google was away, which is no word on the sign-in");
	assert.deepEqual(asked, ["login --status"]);
	assert.equal((await read([{ code: null, stdout: "" }])).state, "failed", "too slow, or not there");
	assert.deepEqual(asked, ["login --status"]);
	assert.equal((await read([{ code: 0, stdout: "" }, { code: 1, stdout: "" }])).state, "failed");
	assert.deepEqual(asked, ["login --status", "usage --json"]);
	// Signed in, with an answer nobody here can read: no number, and no guess.
	for (const stdout of ["", "All good", "[]", '{"left":"99%"}']) assert.deepEqual(await read([{ code: 0, stdout: "" }, { code: 0, stdout }]), { state: "signed-in", overage: "off", windows: null });
});

/** What 1.6.6 answered on a Google AI Ultra account on 2026-12-30, with nothing used; it names no account. */
const answered = (change = () => {}) => {
	const bucket = (id, name, window, reset_time) => ({ id, name, window, remaining_fraction: 1, ...(reset_time ? { reset_time } : {}) });
	const said = { conversation_id: "", status: "SUCCESS", response: "Gemini Models\tWeekly Limit Remaining\t100%\t2027-01-06T16:18:44Z\n", duration_seconds: 0, num_turns: 0, usage: { input_tokens: 0, output_tokens: 0, thinking_tokens: 0, cache_read_tokens: 0, total_tokens: 0 },
		command: { name: "usage", data: { description: "Within each group, models share a weekly limit and a 5-hour limit.", groups: [
			{ name: "Gemini Models", description: "Models within this group: Gemini Neon", buckets: [bucket("gemini-weekly", "Weekly Limit Remaining", "weekly", "2027-01-06T16:18:44Z"), bucket("gemini-5h", "Five Hour Limit Remaining", "5h", "2026-12-30T21:18:44Z")] },
			{ name: "Claude and GPT models", description: "Models within this group: Claude Opus 5.5", buckets: [bucket("3p-weekly", "Weekly Limit Remaining", "weekly"), bucket("3p-5h", "Five Hour Limit Remaining", "5h")] }] } } };
	change(said.command.data.groups, said);
	return said;
};

const SEEN = Date.parse("2026-12-30T16:18:44Z"), limits = (raw) => normalizeAntigravityUse(raw, { observedAt: SEEN });

test("the answer that was seen is read, and a limit nobody used has no reset", () => {
	const row = (name, window) => ({ window, scope: "scoped", name, usedPercent: 0, resetAt: null, state: "available" });
	assert.deepEqual(limits(answered()), ["Gemini Models", "Claude and GPT models"].flatMap((name) => [row(name, "seven-day"), row(name, "five-hour")]));
	const used = (left) => limits(answered(([gemini]) => { gemini.buckets[1].remaining_fraction = left; }))[1];
	assert.deepEqual(used(0.58), { window: "five-hour", scope: "scoped", name: "Gemini Models", usedPercent: 42, resetAt: Date.parse("2026-12-30T21:18:44Z"), state: "available" });
	assert.deepEqual([used(0).usedPercent, used(0).state], [100, "exhausted"]);
	assert.deepEqual([used(0.000001).usedPercent, used(0.000001).state], [99.99, "available"], "a little left is not full");
	// One short question: its share is next to nothing, and the time of the limit has begun all the same.
	assert.deepEqual([used(0.99974686).usedPercent, used(0.99974686).resetAt], [0.03, Date.parse("2026-12-30T21:18:44Z")]);
	assert.deepEqual([used(0.999999).usedPercent, used(0.999999).resetAt], [0, Date.parse("2026-12-30T21:18:44Z")]);
});

test("an answer without a share is never room, and one of another shape is no number", () => {
	for (const left of [undefined, null, "100%", 7, -1, Number.NaN]) {
		const row = limits(answered(([gemini]) => { if (left === undefined) delete gemini.buckets[1].remaining_fraction; else gemini.buckets[1].remaining_fraction = left; }))[1];
		assert.deepEqual([row.usedPercent, row.state, row.resetAt], [null, "unknown", Date.parse("2026-12-30T21:18:44Z")], String(left));
	}
	assert.equal(limits(answered(([gemini]) => { gemini.buckets[0].window = "daily"; }))[0].window, "other");
	assert.equal(limits(answered(([gemini]) => { gemini.name = "<b>"; }))[0].name, null);
	for (const bad of [null, [], {}, "x", answered((_, said) => { said.status = "ERROR"; }), answered((_, said) => { said.command.name = "model"; }), answered((groups) => { groups.length = 0; }), answered((groups) => { for (const group of groups) group.buckets = null; }), answered((_, said) => { delete said.command; })]) assert.equal(limits(bad), null);
});

test("an answer that can be read in part is not known: what is missing may be the full one", () => {
	const with_ = (change) => limits(answered(([gemini]) => change(gemini)));
	for (const change of [(g) => { g.buckets = null; }, (g) => { g.buckets = []; }, (g) => { delete g.buckets; }, (g) => { g.buckets[0] = "exhausted"; }, (g) => { g.buckets = Array.from({ length: 15 }, () => g.buckets[0]); }]) assert.equal(with_(change), null);
	assert.equal(with_((g) => { g.buckets = Array.from({ length: 14 }, () => g.buckets[0]); }).length, 16);
	assert.equal(limits(answered((groups) => { groups.push(null); })), null);
});

test("a reset without a zone, too far ahead or no time at all is none, and a full limit stays full", () => {
	for (const at of ["2026-12-30T21:18:44", "5", "9999-12-31T00:00:00Z", 1798665524, null, {}]) {
		const row = limits(answered(([gemini]) => { Object.assign(gemini.buckets[1], { remaining_fraction: 0, reset_time: at }); }))[1];
		assert.deepEqual([row.usedPercent, row.state, row.resetAt], [100, "exhausted", null], String(at));
	}
	for (const window of [{ toString: 1 }, ["5h"], null, 5]) assert.equal(limits(answered(([gemini]) => { gemini.buckets[1].window = window; }))[1].window, "other");
});

test("the program gets no key, no input and no updater, and one that hangs is stopped", async () => {
	const dir = tempDir("agy-"), bin = join(dir, "agy");
	const program = (body) => { writeFileSync(bin, `#!${process.execPath}\n${body}\n`); chmodSync(bin, 0o755); };
	program('let got = ""; process.stdin.on("data", (d) => { got += d; }).on("end", () => console.log(JSON.stringify({ env: Object.keys(process.env), update: process.env.AGY_CLI_DISABLE_AUTO_UPDATE, got, cwd: process.cwd(), args: process.argv.slice(2) })));');
	const env = { HOME: dir, PATH: "/usr/bin", GEMINI_API_KEY: "k", GOOGLE_API_KEY: "k", GITHUB_PAT: "k", VALKEY_URL: "k", GOOGLE_GEMINI_BASE_URL: "k" };
	const out = await runAgent(bin, ["usage", "--json"], { env }), said = JSON.parse(out.stdout);
	assert.deepEqual([out.code, said.update, said.got, said.cwd, said.args], [0, "1", "", "/", ["usage", "--json"]]);
	assert.deepEqual(said.env.filter((name) => /KEY|_PAT|URL/.test(name)), []);
	program("process.exit(1);");
	assert.deepEqual(await runAgent(bin, [], { env }), { code: 1, stdout: "" });
	program("setInterval(() => {}, 1000);");
	assert.deepEqual(await runAgent(bin, [], { env, timeoutMs: 300 }), { code: null, stdout: "" });
	assert.deepEqual(await runAgent(join(dir, "gone"), [], { env }), { code: null, stdout: "" });
});

const until = async (ok, ms = 8000) => { for (const end = Date.now() + ms; !ok() && Date.now() < end;) await new Promise((r) => { setTimeout(r, 20); }); return ok(); };
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("nothing it starts is left behind, however it ends, and what holds its output open delays no answer", async () => {
	const dir = tempDir("agy-"), bin = join(dir, "agy"), kept = join(dir, "pid"), env = { HOME: dir, PATH: "/usr/bin:/bin" };
	const run = async (end, opts) => {
		// A server of its own that holds the output open and does not go when asked nicely.
		writeFileSync(bin, `#!${process.execPath}\nconst c = require("node:child_process").spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"], { stdio: ["ignore", "inherit", "ignore"] });\nrequire("node:fs").writeFileSync(${JSON.stringify(kept)}, String(c.pid));\nprocess.on("SIGTERM", () => {});\nprocess.stdout.write("said", () => { ${end} });\n`);
		chmodSync(bin, 0o755);
		const from = Date.now(), out = await runAgent(bin, [], { env, timeoutMs: 15_000, ...opts }), pid = Number(readFileSync(kept, "utf8"));
		assert.equal(await until(() => !alive(pid)), true, `${end}: its server is gone`);
		return { ...out, soon: Date.now() - from < 12_000 };
	};
	assert.deepEqual(await run("process.exit(0)"), { code: 0, stdout: "said", soon: true });
	assert.deepEqual(await run("process.exit(1)"), { code: 1, stdout: "", soon: true }, "signed out is not a failure");
	// Issue #1843: whether it said the words it was listened for, and never the words.
	for (const [said, heard] of [["Error: not signed in (saved credentials are expired or revoked)", true], ["Error: could not verify saved credentials: oauth2: cannot fetch token: 503", false]]) assert.deepEqual(await run(`process.stderr.write(${JSON.stringify(said)}, () => process.exit(1))`, { hear: /not signed in/i }), { code: 1, stdout: "", heard, soon: true });
	assert.deepEqual(await run("setInterval(() => {}, 1000)", { timeoutMs: 1500 }), { code: null, stdout: "", soon: true });
	assert.deepEqual(await run('setInterval(() => process.stdout.write("x".repeat(65536)), 1)'), { code: null, stdout: "", soon: true }, "more than an answer is none");
});

test("a worker that stops ends it, writes nothing of it, and asks no more", async () => {
	const dir = tempDir("agy-"), bin = join(dir, "agy"), kept = join(dir, "pid");
	writeFileSync(bin, `#!${process.execPath}\nrequire("node:fs").writeFileSync(${JSON.stringify(kept)}, String(process.pid)); setInterval(() => {}, 1000);\n`);
	chmodSync(bin, 0o755);
	const redis = valkey({ looked: true }), use = makeAgentUse({ redis, host: "mini1", bin, now: () => NOW });
	const asking = use.tick();
	assert.equal(await until(() => existsSync(kept) && readFileSync(kept, "utf8") !== ""), true);
	const pid = Number(readFileSync(kept, "utf8")), before = redis.said.length;
	use.close();
	await asking;
	assert.equal(await until(() => !alive(pid)), true);
	await use.tick();
	assert.equal(redis.said.length, before);
});

test("a path that is no program is no answer, stored with its time, and never a page that waits for one", async () => {
	const dir = tempDir("agy-"), file = join(dir, "agy");
	writeFileSync(file, "\u0000not a program");
	chmodSync(file, 0o755);
	for (const bin of [join(file, "agy"), file, dir, join(dir, "gone"), `/${"a".repeat(5000)}`]) {
		const got = await runAgent(bin, [], { env: { HOME: dir } });
		// Linux gives a file that is no program to `sh`, which ends with 127. macOS starts nothing. Neither is 0, an answer, or 1, signed out.
		assert.deepEqual(got, { code: bin === file && got.code === 127 ? 127 : null, stdout: "" }, bin.slice(0, 60));
		// One that worked until it was replaced: the page says what is so now.
		const redis = valkey({ looked: true, stored: JSON.stringify({ version: 1, at: NOW - HOUR, antigravity: { state: "signed-in", overage: "off", reading: null, askedAt: NOW - HOUR, failedAt: NOW - HOUR } }) });
		await makeAgentUse({ redis, host: "mini1", bin, now: () => NOW }).tick();
		const said = parseAgentUse(redis.hash.get("mini1"), { now: NOW });
		assert.deepEqual([said.state, said.failedAt], ["failed", NOW]);
	}
	const redis = valkey({ looked: true });
	await makeAgentUse({ redis, host: "mini1", bin: "/opt/agy", there: () => true, now: () => NOW, read: () => { throw new Error("x"); } }).tick();
	const thrown = parseAgentUse(redis.hash.get("mini1"), { now: NOW });
	assert.deepEqual([thrown.state, thrown.failedAt], ["failed", NOW]);
	// No file left to open: the child has no pipe, and says why only later.
	const { EventEmitter } = await import("node:events");
	let bare;
	assert.deepEqual(await runAgent("/opt/agy", [], { env: {}, spawnFn: () => { bare = new EventEmitter(); return bare; } }), { code: null, stdout: "" });
	assert.doesNotThrow(() => bare.emit("error", new Error("EMFILE")));
});

test("both questions end with the worker, and an answer whose pipe another program holds is given all the same", async () => {
	const { signal } = new AbortController(), given = [];
	await readAntigravityUse({ bin: "/opt/agy", now: () => NOW, signal, env: {}, readFile: () => "{}", run: async (bin, args, options) => { given.push(options.signal); return { code: 0, stdout: "" }; } });
	assert.deepEqual(given.map((one) => one === signal), [true, true]);
	const { EventEmitter } = await import("node:events"), { PassThrough } = await import("node:stream");
	const child = Object.assign(new EventEmitter(), { stdout: new PassThrough() }), answer = runAgent("/opt/agy", [], { env: {}, timeoutMs: 20_000, spawnFn: () => child });
	child.stdout.write("{}");
	setImmediate(() => child.emit("exit", 0));
	const from = Date.now();
	assert.deepEqual(await answer, { code: 0, stdout: "{}" });
	assert.ok(Date.now() - from < 15_000, "it does not wait for the limit of the whole question");
});

test("it says that it asks before it asks, and says its word again each hour", async () => {
	let now = NOW;
	// Kept and compared after the round, which stores whatever is thrown inside the read.
	let asked;
	const redis = valkey({ looked: true }), use = makeAgentUse({ redis, host: "mini1", bin: "/opt/agy", there: () => true, now: () => now, read: async () => { asked = redis.hash.get("mini1"); return { state: "signed-in", overage: "off", windows: null }; } });
	await use.tick();
	assert.equal(parseAgentUse(asked, { now })?.askedAt, NOW, "a worker that stops half way asks no second time");
	redis.looked = false;
	const said = redis.said.length;
	now += 59 * MIN; await use.tick();
	assert.equal(redis.said.length, said);
	now += 2 * MIN; await use.tick();
	assert.deepEqual([redis.said.length, JSON.parse(redis.hash.get("mini1")).at], [said + 1, now], "so the word of a machine that runs does not end");
});

test("the status every page reads carries it, beside the machine that says it", async () => {
	const word = JSON.stringify({ version: 1, at: NOW, antigravity: { state: "signed-in", overage: "off", reading: null, askedAt: NOW, failedAt: null } });
	const redis = { get: async () => JSON.stringify({ state: "ready", partial: false, connections: [] }), hgetall: async (key) => (key === AGENT_USE_KEY ? { mini1: word } : {}) };
	assert.deepEqual((await readSubscriptionStatus(redis, ["mini1"], { now: () => NOW })).agentUse, { mini1: { antigravity: { state: "signed-in", overage: "off", reading: null, askedAt: NOW, failedAt: null } } });
	assert.equal(Object.hasOwn(await readSubscriptionStatus({ ...redis, hgetall: async () => ({}) }, ["mini1"], { now: () => NOW }), "agentUse"), false);
});

test("it is asked only while somebody looks, and once in five minutes", async () => {
	let now = NOW, asked = 0, answer = { state: "signed-in", overage: "off", windows: WINDOWS };
	const redis = valkey(), use = makeAgentUse({ redis, host: "mini1", bin: "/opt/agy", there: () => true, now: () => now, read: async () => { asked++; return answer; } });
	const stored = () => parseAgentUse(redis.hash.get("mini1"), { now });
	await use.tick();
	assert.deepEqual([asked, redis.said], [0, []], "nobody looks");
	redis.looked = true;
	await Promise.all([use.tick(), use.tick()]);
	await use.tick();
	assert.equal(asked, 1);
	assert.deepEqual(stored(), { state: "signed-in", overage: "off", reading: { observedAt: NOW, windows: WINDOWS, models: [] }, askedAt: NOW, failedAt: null });
	now += 6 * MIN;
	answer = { state: "failed", overage: "unknown", windows: null };
	await use.tick();
	assert.deepEqual([asked, stored().state, stored().reading.observedAt, stored().failedAt], [2, "failed", NOW, now], "the old number stays with its time");
	now += 6 * MIN;
	answer = { state: "signed-out", overage: "unknown", windows: null };
	await use.tick();
	assert.deepEqual([stored().state, stored().reading], ["signed-out", null], "who signs in next may be somebody else");
	// A worker that starts again asks no more often, and one whose program was taken away says nothing any more.
	const again = makeAgentUse({ redis, host: "mini1", bin: "/opt/agy", there: () => true, now: () => now, read: async () => { asked++; return answer; } });
	await again.tick();
	assert.equal(asked, 3);
	await makeAgentUse({ redis, host: "mini1", bin: null, find: () => null, now: () => now }).tick();
	assert.deepEqual(await readAgentUse(redis, { now: () => now }), {});
});

test("what is stored is read field by field, and a damaged word is none", async () => {
	const good = { version: 1, at: NOW, antigravity: { state: "signed-in", overage: "on", reading: { observedAt: NOW, windows: [...WINDOWS, { window: "monthly", usedPercent: 1 }, { ...WINDOWS[0], usedPercent: 400 }, { ...WINDOWS[0], name: "<b>x</b>" }] }, askedAt: NOW, failedAt: "x", email: "me@example.com" } };
	const read = parseAgentUse(JSON.stringify(good), { now: NOW });
	assert.deepEqual(read, { state: "signed-in", overage: "on", reading: { observedAt: NOW, windows: [WINDOWS[0], { ...WINDOWS[0], name: null }], models: [] }, askedAt: NOW, failedAt: null });
	for (const bad of [null, "x", "[]", JSON.stringify({ ...good, version: 2 }), JSON.stringify({ ...good, antigravity: { state: "fine" } }), "x".repeat(70_000)]) assert.equal(parseAgentUse(bad, { now: NOW }), null);
	assert.equal(parseAgentUse(JSON.stringify(good), { now: NOW + 91 * 24 * HOUR }), null);
	assert.equal(parseAgentUse(JSON.stringify({ ...good, antigravity: { state: "signed-in", overage: "maybe" } }), { now: NOW }).overage, "unknown");
});

test("a page says it as it says a plan: old is no room, and signed out is no number", () => {
	const row = { state: "signed-in", reading: { observedAt: NOW, windows: WINDOWS, models: [] }, failedAt: null };
	const at = (more, now = NOW, opts) => agentUseView({ ...row, ...more }, now, opts);
	assert.deepEqual(at({}).limits.map((l) => [l.name, l.usedPercent, l.level]), [["5 hours, Gemini models only", 42, "ok"]]);
	assert.deepEqual([at({}, NOW + 6 * MIN).limits[0].level, at({}, NOW, { away: true }).limits[0].level, at({}, NOW + 2 * HOUR).limits[0].gone], ["old", "old", true]);
	assert.deepEqual([at({ state: "signed-out", reading: null }).signedOut, at({ reading: null }).limits], [true, []]);
});

test("with the setting off the program is looked for and never started, and one that is there is said with its path (issue #1841)", async () => {
	const dir = tempDir("agy-home-"), own = join(dir, ".local", "bin"), other = join(dir, "other"), started = join(dir, "started");
	const put = (folder, mode = 0o755) => { mkdirSync(folder, { recursive: true }); writeFileSync(join(folder, "agy"), `#!/bin/sh\ntouch ${started}\n`); chmodSync(join(folder, "agy"), mode); };
	const env = { HOME: dir, PATH: `relative:.::${dir}/gone:${other}` };
	assert.equal(findAntigravity({ env }), null);
	put(other);
	assert.equal(findAntigravity({ env }), join(other, "agy"));
	put(own, 0o644);
	assert.equal(findAntigravity({ env }), join(other, "agy"), "a file that is no program is none");
	put(own);
	assert.equal(findAntigravity({ env }), join(own, "agy"), "where its own installer puts it comes first");
	mkdirSync(join(dir, "folder", "agy"), { recursive: true });
	assert.equal(findAntigravity({ env: { HOME: join(dir, "nobody"), PATH: join(dir, "folder") } }), null, "a folder of that name is no program");
	assert.equal(findAntigravity({ env: { HOME: "/home/me", PATH: "/a\nb:/ok" }, there: () => true }), "/home/me/.local/bin/agy");
	assert.equal(findAntigravity({ env: { HOME: "/home/a\u202eb", PATH: "/a\nb:/ok" }, there: () => true }), "/ok/agy", "a path that no line can hold is passed over");

	let now = NOW;
	const redis = valkey({ looked: true }), stored = () => parseAgentUse(redis.hash.get("mini1"), { now });
	const use = makeAgentUse({ redis, host: "mini1", bin: null, find: () => findAntigravity({ env }), now: () => now, read: () => { throw new Error("asked"); } });
	for (let i = 0; i < 3; i += 1) { await use.tick(); now += 6 * MIN; }
	assert.deepEqual(stored(), { state: "off", overage: "unknown", reading: null, askedAt: null, failedAt: null, path: join(own, "agy") });
	assert.deepEqual([redis.said, existsSync(started)], [["set"], false], "said once, and nothing was started");
	now += HOUR;
	await use.tick();
	assert.deepEqual(redis.said, ["set", "set"], "and again each hour, so the word of a machine that runs does not end");
	rmSync(join(own, "agy"));
	rmSync(join(other, "agy"));
	now += 6 * MIN;
	await use.tick();
	assert.equal(stored(), null, "one that was removed is not shown");
});

test("a hint that Valkey did not keep is written at the next round, and not an hour later (issue #1841)", async () => {
	let now = NOW, down = true;
	const redis = valkey(), kept = redis.hset, logged = [];
	redis.hset = async (...args) => { if (down) throw new Error("away"); return kept(...args); };
	const use = makeAgentUse({ redis, host: "mini1", bin: null, find: () => "/home/me/.local/bin/agy", now: () => now, log: (event) => logged.push(event) });
	await use.tick();
	assert.deepEqual([redis.hash.size, logged], [0, ["agent_use_unavailable"]]);
	[down, now] = [false, now + MIN];
	await use.tick();
	assert.equal(parseAgentUse(redis.hash.get("mini1"), { now })?.path, "/home/me/.local/bin/agy");
	// And a path that moved while it was away.
	[down, now] = [true, now + 6 * MIN];
	const moved = makeAgentUse({ redis, host: "mini1", bin: null, find: () => (now > NOW + 10 * MIN ? "/opt/agy" : "/home/me/.local/bin/agy"), now: () => now, log: () => {} });
	down = false; await moved.tick(); [down, now] = [true, now + 6 * MIN]; await moved.tick(); [down, now] = [false, now + MIN]; await moved.tick();
	assert.equal(parseAgentUse(redis.hash.get("mini1"), { now })?.path, "/opt/agy");
});

test("a setting that names no program is said with the path that was found, and starts nothing (issue #1841)", async () => {
	const redis = valkey({ looked: true, stored: JSON.stringify({ version: 1, at: NOW, antigravity: { state: "off", path: "/home/me/.local/bin/agy" } }) });
	const use = (more) => makeAgentUse({ redis, host: "mini1", bin: "/opt/agy", now: () => NOW, ...more }), stored = () => parseAgentUse(redis.hash.get("mini1"), { now: NOW });
	await use({ there: () => false, find: () => "/home/me/.local/bin/agy", read: () => { throw new Error("asked"); } }).tick();
	assert.deepEqual(stored(), { state: "failed", overage: "unknown", reading: null, askedAt: NOW, failedAt: NOW, why: "not-there", path: "/opt/agy", found: "/home/me/.local/bin/agy" });
	redis.hash.delete("mini1");
	await use({ there: () => false, find: () => null }).tick();
	assert.equal(Object.hasOwn(stored(), "found"), false);
	redis.hash.delete("mini1");
	await use({ there: () => true, read: async () => ({ state: "failed", overage: "off", windows: null }) }).tick();
	assert.deepEqual([stored().why, stored().path], ["no-answer", "/opt/agy"]);
	redis.hash.delete("mini1");
	await use({ there: () => true, read: async () => ({ state: "signed-in", overage: "off", windows: WINDOWS }) }).tick();
	assert.deepEqual([Object.hasOwn(stored(), "why"), Object.hasOwn(stored(), "path")], [false, false], "one that answers needs neither");
	for (const [bad, field] of [[{ path: "agy" }, "path"], [{ path: "/a\nb" }, "path"], [{ path: `/${"a".repeat(1100)}` }, "path"], [{ found: 1 }, "found"], [{ why: "x" }, "why"]]) {
		assert.equal(Object.hasOwn(parseAgentUse(JSON.stringify({ version: 1, at: NOW, antigravity: { state: "failed", ...bad } }), { now: NOW }), field), false, JSON.stringify(bad));
	}
});

test("a path on a machine is an operator's: the status every page reads has none, and the read that asks for text has it (issue #1841)", async () => {
	const word = (more) => JSON.stringify({ version: 1, at: NOW, antigravity: { state: "failed", why: "not-there", path: "/home/me/agy", found: "/home/me/.local/bin/agy", ...more } });
	const redis = { get: async () => JSON.stringify({ state: "ready", partial: false, connections: [] }), hgetall: async (key) => (key === AGENT_USE_KEY ? { mini1: word() } : {}) };
	const read = async (text) => (await readSubscriptionStatus(redis, ["mini1"], { now: () => NOW, text })).agentUse.mini1.antigravity;
	const plain = await read(false), whole = await read(true);
	assert.deepEqual([plain.why, Object.hasOwn(plain, "path"), Object.hasOwn(plain, "found")], ["not-there", false, false]);
	assert.deepEqual([whole.path, whole.found], ["/home/me/agy", "/home/me/.local/bin/agy"]);
});

test("nothing that lets a job start reads it", () => {
	const readers = ["index.mjs", "processor.mjs", "pickup-read.mjs", "login-next.mjs", "login-source.mjs", "subscription-runtime.mjs", "subscription-quota.mjs", "pickup-bounds.mjs"];
	for (const file of readers) assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /agent-use|agentUse/, file);
});

/** The word of the sign-in of a machine's jobs (issue #1896), with what the runtime says of it. */
function jobsWord({ looked = true, answer = { state: "signed-in", windows: WINDOWS }, stored = null, since = NOW - HOUR } = {}) {
	const redis = valkey({ looked }), at = { now: NOW, since, heard: null, answer, asked: 0, saved: null };
	if (stored !== null) redis.hash.set("mini1:jobs", JSON.stringify({ version: 1, at: NOW - MIN, antigravity: stored }));
	const make = () => makeAgentJobsUse({ redis, host: "mini1", now: () => at.now, known: () => (at.since === null ? null : { since: at.since, heard: at.heard }), limits: async ({ before }) => {
		if (!["busy", "closed", "not-tried", "gone"].includes(at.answer.state)) { await before(); at.saved = parseAgentJobsUse(redis.hash.get("mini1:jobs")); at.asked += 1; }
		return typeof at.answer.then === "function" || typeof at.answer === "function" ? at.answer() : at.answer;
	} });
	return { redis, at, make, use: make(), word: () => parseAgentJobsUse(redis.hash.get("mini1:jobs") ?? null, { now: at.now }) };
}

test("the sign-in of the jobs is asked while somebody looks, once in five minutes, and its word stands apart (issue #1896)", async () => {
	const { redis, at, use, make, word } = jobsWord({ looked: false }), none = { state: "signed-in", since: NOW - HOUR, reading: null, askedAt: null, failedAt: null };
	await use.tick();
	assert.deepEqual([at.asked, word()], [0, none], "a page can say that it will be asked, before anybody looked");
	redis.looked = true;
	await Promise.all([use.tick(), use.tick()]);
	await use.tick();
	assert.deepEqual([at.asked, at.saved.askedAt, word()], [1, NOW, { ...none, reading: { observedAt: NOW, windows: WINDOWS, models: [] }, askedAt: NOW }], "a worker that stops half way asks no second time");
	await make().tick();
	assert.equal(at.asked, 1, "nor does one that starts again");
	at.now += 6 * MIN; at.answer = { state: "failed", windows: null };
	await use.tick();
	assert.deepEqual([at.asked, word().state, word().reading.observedAt, word().failedAt], [2, "failed", NOW, at.now], "the old number stays with its time");
	at.now += 6 * MIN; at.answer = { state: "signed-in", windows: null };
	await use.tick();
	assert.deepEqual([word().state, word().reading.observedAt, word().failedAt], ["signed-in", NOW, at.now]);
	at.now += 6 * MIN; at.answer = { state: "signed-out", windows: null };
	await use.tick();
	assert.deepEqual([word().state, word().reading], ["signed-out", null]);
	redis.hash.set("mini1", JSON.stringify({ version: 1, at: NOW, antigravity: { state: "off", overage: "unknown" } }));
	assert.deepEqual(Object.keys((await readAgentUse(redis, { now: () => at.now })).mini1), ["antigravity", "antigravityJobs"]);
	assert.equal(agentJobsUseField("mini1"), "mini1:jobs");
});

test("who signs out takes the numbers along, and another sign-in begins without them (issue #1896)", async () => {
	const { redis, at, use, word } = jobsWord();
	await use.tick();
	assert.notEqual(word().reading, null);
	at.since = NOW + MIN; at.now += 2 * MIN;
	redis.looked = false;
	await use.tick();
	assert.deepEqual([word().since, word().reading, word().askedAt], [NOW + MIN, null, null], "it can be another account");
	redis.looked = true;
	await use.tick();
	assert.deepEqual([at.asked, word().reading.observedAt], [2, at.now], "and it is asked at once, not five minutes after the other");
	at.since = null;
	await use.tick();
	assert.deepEqual([redis.hash.has("mini1:jobs"), redis.said.at(-1)], [false, "del"]);
	const said = redis.said.length;
	await use.tick();
	assert.equal(redis.said.length, said, "once is enough");
	const left = jobsWord({ since: null, stored: { state: "signed-in", since: NOW - HOUR, reading: null, askedAt: null, failedAt: null } });
	await left.use.tick();
	assert.equal(left.redis.hash.size, 0, "a word that an earlier worker left goes too");
});

test("an answer that comes after a sign-out or another sign-in is not said of it (issue #1896)", async () => {
	for (const [since, left] of [[null, null], [NOW + 1, null]]) {
		const { redis, at, use, word } = jobsWord();
		at.answer = Object.assign(() => { at.since = since; return { state: "signed-in", windows: WINDOWS }; }, { state: "signed-in" });
		await use.tick();
		assert.equal(word()?.reading ?? null, left);
		assert.equal(redis.hash.has("mini1:jobs"), since !== null);
	}
});

test("a job's own question is shown as it is, and a page waits where a job has the sign-in (issue #1896)", async () => {
	const { at, use, word } = jobsWord({ answer: { state: "busy", windows: null } });
	await use.tick();
	assert.deepEqual([at.asked, word().askedAt, word().state], [0, null, "signed-in"], "it is asked at a later look");
	at.heard = { at: NOW + MIN, windows: WINDOWS }; at.now += 2 * MIN;
	await use.tick();
	assert.deepEqual([at.asked, word().reading.observedAt, word().askedAt], [0, NOW + MIN, NOW + MIN]);
	at.now += 2 * MIN; at.answer = { state: "signed-in", windows: WINDOWS };
	await use.tick();
	assert.equal(at.asked, 0, "that number is new enough");
	at.heard = { at: NOW, windows: [] };
	at.now += 10 * MIN;
	await use.tick();
	assert.deepEqual([at.asked, word().reading.observedAt], [1, at.now]);
	at.heard = { at: NOW + MIN, windows: [{ ...WINDOWS[0], usedPercent: 7 }] };
	await use.tick();
	assert.deepEqual([word().reading.observedAt, word().reading.windows[0].usedPercent], [at.now, 42], "an older one takes no newer one's place");
});

test("a machine that can't ask it yet says so, and one that runs no job with it says nothing (issue #1896)", async () => {
	const { redis, at, use, word } = jobsWord({ answer: { state: "not-tried", windows: null } });
	await use.tick();
	assert.deepEqual([word().state, word().askedAt], ["not-tried", null]);
	const said = redis.said.length;
	await use.tick();
	assert.equal(redis.said.length, said);
	at.answer = { state: "signed-in", windows: WINDOWS };
	await use.tick();
	assert.deepEqual([word().state, word().reading.observedAt], ["signed-in", NOW]);
	at.now += 6 * MIN; at.answer = { state: "closed", windows: null };
	await use.tick();
	assert.equal(redis.hash.size, 0);
});

test("a worker that stops waits for a question that is out, since only its answer has a renewed sign-in (issue #1896)", async () => {
	const { at, use, word } = jobsWord();
	let end;
	at.answer = Object.assign(() => new Promise((resolve) => { end = () => resolve({ state: "signed-in", windows: WINDOWS }); }), { state: "signed-in" });
	const round = use.tick();
	while (end === undefined) await new Promise(setImmediate);
	let closed = false;
	const close = use.close().then(() => { closed = true; });
	for (let i = 0; i < 20; i += 1) await new Promise(setImmediate);
	assert.equal(closed, false);
	end();
	await Promise.all([round, close]);
	await use.tick();
	assert.deepEqual([at.asked, word().reading.observedAt], [1, NOW], "and it asks no more");
});

test("the word of the jobs' sign-in is read field by field, and an older release reads none of it (issue #1896)", async () => {
	const good = { state: "signed-in", since: NOW, reading: { observedAt: NOW, windows: [...WINDOWS, { window: "monthly", usedPercent: 1 }] }, askedAt: NOW, failedAt: "x", email: "me@example.com", path: "/opt/agy" }, raw = (said, more = {}) => JSON.stringify({ version: 1, at: NOW, antigravity: said, ...more });
	assert.deepEqual(parseAgentJobsUse(raw(good), { now: NOW }), { state: "signed-in", since: NOW, reading: { observedAt: NOW, windows: WINDOWS, models: [] }, askedAt: NOW, failedAt: null });
	for (const bad of [null, "x", "[]", raw(good, { version: 2 }), raw({ ...good, state: "off" }), raw({ ...good, since: null }), "x".repeat(70_000)]) assert.equal(parseAgentJobsUse(bad, { now: NOW }), null);
	assert.equal(parseAgentJobsUse(raw(good), { now: NOW + 91 * 24 * HOUR }), null);
	const redis = { hgetall: async () => ({ "mini1:jobs": raw(good), "mini 2:jobs": raw(good), ":jobs": raw(good) }) };
	assert.deepEqual(Object.keys(await readAgentUse(redis, { now: () => NOW })), ["mini1"]);
	assert.equal(Object.hasOwn((await readAgentUse(redis, { now: () => NOW })).mini1, "antigravity"), false);
});
