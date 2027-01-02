import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { runResident } from "../src/resident-cli.mjs";
import { main } from "../src/cli.mjs";
import { makeResidentLease, residentGenKey, residentLeaseKey } from "../src/resident-lease.mjs";
import { makeResidentRecords, residentAuditDir, residentLogPath } from "../src/resident-records.mjs";
import * as residentState from "../src/resident-state.mjs";
import { RESIDENT_PAUSED_KEY, residentSegmentsKey, residentStatusKey, setResidentPaused, writeResidentStatus } from "../src/resident-state.mjs";

// `pi-dispatch resident <list|pause|resume|logs>` (issue #1136): a person's view of the residents and the two acts a
// person takes on one. Against live Valkey, where the pause hash and the lease really are, and a deployment folder of
// its own: the triggers file, the logs folder and this host's name.

const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("resident-cli tests REQUIRE VALKEY_TEST_URL");
const skip = url ? false : "VALKEY_TEST_URL not set; the CLI reads and writes real Valkey";
let redis;
const names = [];

async function client() {
	if (!redis) {
		const { makeRedisClient } = await import("../src/connection.mjs");
		const liveUrl = new URL(url);
		liveUrl.pathname = "/0";
		redis = makeRedisClient(liveUrl.toString());
		redis.on("error", () => {});
	}
	return redis;
}
test.after(async () => {
	if (!redis) return;
	for (const name of names) {
		await redis.del(residentLeaseKey(name), residentGenKey(name), residentStatusKey(name), residentSegmentsKey(name), `resident:elsewhere:${name}`, `resident:restart:${name}`);
		await redis.hdel(RESIDENT_PAUSED_KEY, name);
	}
	await redis.quit();
});

/** A deployment with two residents of unique names, and a runner of the command against it. */
async function deployment({ fsSeam = fs } = {}) {
	await client();
	const dir = tempDir("resident-cli-");
	const a = `a${randomBytes(6).toString("hex")}`;
	const b = `b${randomBytes(6).toString("hex")}`;
	names.push(a, b);
	const entry = (folder, worker) => ({ purpose: "x", image: IMAGE, command: "/run", folder, worker, venue: "local" });
	const triggersPath = join(dir, "triggers.json");
	fs.writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [], residents: { [a]: entry("/srv/a", "mini2"), [b]: entry("/srv/b", "mini3") } }));
	const logsDir = join(dir, "logs");
	const env = { PI_TRIGGERS_FILE: triggersPath, PI_LOGS_DIR: logsDir, PI_WORKER_NAME: "mini2" };
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const run = async (args, extra = {}) => {
		const out = [];
		const err = [];
		const code = await runResident(args, { env, cwd: dir, write: (s) => out.push(s), writeErr: (s) => err.push(s), now: () => T0, pickUrls: () => ({ urls: [liveUrl.toString()], disagreement: null, note: null }), isTTY: false, fs: fsSeam, ...extra });
		return { code, out: out.join(""), err: err.join("") };
	};
	const auditRows = () => {
		try {
			return fs.readdirSync(residentAuditDir(logsDir)).flatMap((f) => fs.readFileSync(join(residentAuditDir(logsDir), f), "utf8").trim().split("\n").map((l) => JSON.parse(l)));
		} catch {
			return [];
		}
	};
	return { dir, a, b, env, logsDir, run, auditRows };
}

test("usage: each verb's shape, and a name the rule refuses, exit 2 before anything is read (#1136)", async () => {
	const run = (args) => runResident(args, { env: {}, write: () => {}, writeErr: () => {}, pickUrls: () => { throw new Error("must not be read"); } });
	for (const args of [[], ["status"], ["list", "x"], ["pause"], ["resume"], ["restart"], ["logs"], ["pause", "pi-x"], ["restart", "pi-x"], ["pause", "a", "b"], ["restart", "a", "b"], ["pause", "ab", "--lines", "5"], ["list", "--yes"], ["pause", "ab", "--yes"], ["restart", "ab", "--json"], ["logs", "ab", "--json"], ["logs", "ab", "--lines", "0"], ["logs", "ab", "--lines", "2001"], ["list", "--bogus"]]) {
		assert.equal(await run(args), 2, args.join(" "));
	}
});

test("cli.mjs routes `resident` to the command, and its usage names every verb (#1136)", async () => {
	const out = [];
	const err = [];
	assert.equal(await main(["resident"], {}, { write: (s) => out.push(s), writeErr: (s) => err.push(s) }), 2);
	assert.match(err.join(""), /usage: pi-dispatch resident list \[--json\] \| pause <name> \| resume <name> \[--yes\] \| restart <name> \[--yes\] \| logs <name>/);
	const help = [];
	await main(["--help"], {}, { write: (s) => help.push(s) });
	for (const verb of ["list", "pause <name>", "resume <name> [--yes]", "restart <name> [--yes]", "logs <name>"]) assert.ok(help.join("").includes(`pi-dispatch resident ${verb}`), verb);
});

test("list: every entry of the block, what its worker last said, its pause and its lease; --json the same as data (#1136)", { skip }, async () => {
	const d = await deployment();
	const lease = makeResidentLease({ redis, name: d.a, host: "mini2", now: () => T0 });
	await lease.acquire();
	await writeResidentStatus(lease, d.a, { state: "running", host: "mini2", at: new Date(T0 - 120_000).toISOString(), segment: { number: 3, startedAt: "2026-11-29T00:00:01.000Z" }, heartbeatAgeMs: 4_000, restarts: 2 });
	await setResidentPaused(redis, d.b, { by: "cli@mini3", kind: "person", now: () => T0 });
	const { code, out } = await d.run(["list"]);
	assert.equal(code, 0);
	const [lineA, lineB] = out.trim().split("\n");
	assert.match(lineA, new RegExp(`^${d.a} +running on mini2  segment 3 since 2026-11-29T00:00:01.000Z  heartbeat 4s ago  2 restarts  said 2 min ago$`));
	assert.match(lineB, new RegExp(`^${d.b} +no status: its worker mini3 has not reported it in the last day  paused: person, by cli@mini3 at 2026-11-29T12:00:00.000Z$`));
	const json = JSON.parse((await d.run(["list", "--json"])).out);
	assert.deepEqual(json.residents.map((r) => [r.name, r.worker, r.status?.state ?? null, r.paused?.kind ?? null, r.lease?.host ?? null]), [[d.a, "mini2", "running", null, "mini2"], [d.b, "mini3", null, "person", null]]);
	await lease.release();
	fs.writeFileSync(d.env.PI_TRIGGERS_FILE, JSON.stringify({ triggers: [] }));
	assert.match((await d.run(["list"])).out, /^no residents: .*triggers\.json has no residents block, or an empty one\n$/);
	fs.writeFileSync(d.env.PI_TRIGGERS_FILE, "{");
	const broken = await d.run(["list"]);
	assert.equal(broken.code, 1);
	assert.match(broken.err, /does not load/);
});

test("list: a resident whose egress grant does not hold says since when, what it reaches meanwhile, and that its container keeps running (#1152)", { skip }, async () => {
	const d = await deployment();
	const lease = makeResidentLease({ redis, name: d.a, host: "mini2", now: () => T0 });
	await lease.acquire();
	await writeResidentStatus(lease, d.a, { state: "running", host: "mini2", at: new Date(T0).toISOString(), segment: { number: 3, startedAt: "2026-11-29T00:00:01.000Z" }, heartbeatAgeMs: 4_000, restarts: 0, egress: { lost: { at: "2026-11-29T11:59:30.000Z", why: "grant-unreadable", detach: "failed" } } });
	const { code, out } = await d.run(["list"]);
	assert.equal(code, 0);
	const [lineA] = out.trim().split("\n");
	assert.match(lineA, new RegExp(`^${d.a} +running on mini2  segment 3 since 2026-11-29T00:00:01.000Z  heartbeat 4s ago  egress lost since 2026-11-29T11:59:30.000Z: the proxy's grant helper did not confirm its grant, and the proxy's disconnect from its network failed, so its requests pass as a job's do \\(the egress allowlist's hosts, none of its private endpoints\\) until a check writes its grant again; its container keeps running$`));
	const json = JSON.parse((await d.run(["list", "--json"])).out);
	assert.deepEqual(json.residents.find((r) => r.name === d.a).status.egress, { lost: { at: "2026-11-29T11:59:30.000Z", why: "grant-unreadable", detach: "failed" } });
	await lease.release();
});

test("list: a resident whose egress check could not read the proxy says since when, that no check can confirm or restore its grant, and that its container keeps running (#1158)", { skip }, async () => {
	const d = await deployment();
	const lease = makeResidentLease({ redis, name: d.a, host: "mini2", now: () => T0 });
	await lease.acquire();
	await writeResidentStatus(lease, d.a, { state: "running", host: "mini2", at: new Date(T0).toISOString(), segment: { number: 3, startedAt: "2026-11-29T00:00:01.000Z" }, heartbeatAgeMs: 4_000, restarts: 0, egressUnread: { since: "2026-11-29T11:59:30.000Z" } });
	const { code, out } = await d.run(["list"]);
	assert.equal(code, 0);
	const [lineA] = out.trim().split("\n");
	assert.match(lineA, new RegExp(`^${d.a} +running on mini2  segment 3 since 2026-11-29T00:00:01.000Z  heartbeat 4s ago  egress unread since 2026-11-29T11:59:30.000Z: its egress check could not inspect the proxy \\(removed, or its runtime not answering\\), so no check can confirm or restore its grant until one inspects the proxy again; its container keeps running$`));
	const json = JSON.parse((await d.run(["list", "--json"])).out);
	assert.deepEqual(json.residents.find((r) => r.name === d.a).status.egressUnread, { since: "2026-11-29T11:59:30.000Z" });
	await lease.release();
});

test("pause: stores a person's pause and its audit row; already paused or not in the block changes nothing (#1136)", { skip }, async () => {
	const d = await deployment();
	const first = await d.run(["pause", d.a]);
	assert.equal(first.code, 0, first.err);
	assert.match(first.out, new RegExp(`^paused ${d.a}: its worker stops it on its next tick, withdrawing its credential first, and it stays stopped until pi-dispatch resident resume ${d.a}\\n$`));
	assert.deepEqual(JSON.parse(await redis.hget(RESIDENT_PAUSED_KEY, d.a)), { by: "cli@mini2", at: "2026-11-29T12:00:00.000Z", kind: "person" });
	assert.deepEqual(d.auditRows(), [{ at: "2026-11-29T12:00:00.000Z", host: "mini2", event: "pause", name: d.a, by: "cli@mini2", kind: "person" }]);
	const again = await d.run(["pause", d.a]);
	assert.equal(again.code, 0);
	assert.match(again.out, /is already stopped by a stored pause \(a person's pause, by cli@mini2 at 2026-11-29T12:00:00\.000Z\); nothing was changed/);
	assert.equal(d.auditRows().length, 1, "no second row for nothing done");
	const stranger = await d.run(["pause", "zz-not-there"]);
	assert.equal(stranger.code, 1);
	assert.match(stranger.err, /no resident is named zz-not-there in .*triggers\.json/);
});

test("list: where a resident runs elsewhere comes from its lease, by the rule doctor and the console use: held by another worker name, or two workers carrying this one (#1153)", { skip }, async () => {
	const d = await deployment();
	const other = makeResidentLease({ redis, name: d.a, host: "mini3", now: () => T0 });
	await other.acquire();
	await writeResidentStatus(other, d.a, { state: "running", host: "mini3", at: new Date(T0).toISOString(), segment: { number: 1, startedAt: "2026-11-29T11:00:00.000Z" }, heartbeatAgeMs: null, restarts: 0 });
	assert.match((await d.run(["list"])).out.split("\n")[0], new RegExp(`^${d.a} +running on mini3  segment 1 since 2026-11-29T11:00:00.000Z  lease held by mini3, not mini2$`));
	await other.release();
	// Held by mini2, while a second process of that name has seen the same holder past the lease TTL.
	const holder = makeResidentLease({ redis, name: d.a, host: "mini2", now: () => T0 });
	await holder.acquire();
	const token = holder.value().split(":")[2];
	await residentState.writeResidentElsewhereNote(redis, d.a, { host: "mini2", holder: token, seenMs: 40_000, at: new Date(T0).toISOString(), writer: "w-twin" });
	const { out } = await d.run(["list"]);
	assert.match(out.split("\n")[0], /  lease held by mini2, and two workers carry that name$/);
	const json = JSON.parse((await d.run(["list", "--json"])).out);
	assert.deepEqual(json.residents.find((r) => r.name === d.a).lease, { generation: 2, host: "mini2", twin: true });
	assert.ok(!JSON.stringify(json).includes(token), "no lease token is printed");
	await holder.release();
});

test("pause: a pause its worker stores between this command's read and its write is kept, and said, never written over (#1153)", { skip }, async () => {
	const d = await deployment();
	const { makeRedisClient } = await import("../src/connection.mjs");
	// This command's own client, whose first read of the pauses is followed, before its write, by the supervisor's crash-loop stop.
	const redisFn = (u) => {
		const real = makeRedisClient(u);
		let first = true;
		return new Proxy(real, {
			get(target, prop) {
				if (prop !== "hgetall") return typeof target[prop] === "function" ? target[prop].bind(target) : target[prop];
				return async (...args) => {
					const answer = await target.hgetall(...args);
					if (first) {
						first = false;
						await setResidentPaused(redis, d.a, { by: "mini2", kind: "crash-loop", now: () => T0 - 1_000 });
					}
					return answer;
				};
			},
		});
	};
	const out = await d.run(["pause", d.a], { redisFn });
	assert.equal(out.code, 0, out.err);
	assert.equal(out.out, `${d.a} is already paused (crash-loop by mini2): its pause was stored after this command read the pauses; nothing was changed\n`);
	assert.deepEqual(JSON.parse(await redis.hget(RESIDENT_PAUSED_KEY, d.a)), { by: "mini2", at: "2026-11-29T11:59:59.000Z", kind: "crash-loop" }, "the crash loop's row stands");
	assert.deepEqual(d.auditRows(), [], "no row for a pause that did not happen");
});

test("pause: a row that beat this command's write and is gone again by its re-read, or one this release cannot read, is said for what it is, never as one Valkey did not answer (#1153)", { skip }, async () => {
	const d = await deployment();
	const { makeRedisClient } = await import("../src/connection.mjs");
	/** This command's own client: `between` runs after its read of the pauses, `afterWrite` after its set-if-absent. */
	const seam = ({ between, afterWrite }) => (u) => {
		const real = makeRedisClient(u);
		let read = false;
		return new Proxy(real, {
			get(target, prop) {
				if (prop === "hgetall" && !read) {
					return async (...args) => {
						const answer = await target.hgetall(...args);
						read = true;
						await between();
						return answer;
					};
				}
				if (prop === "hsetnx") {
					return async (...args) => {
						const answer = await target.hsetnx(...args);
						await afterWrite();
						return answer;
					};
				}
				return typeof target[prop] === "function" ? target[prop].bind(target) : target[prop];
			},
		});
	};
	// Its worker's crash loop is stored after the read, and a person's resume clears it before the re-read.
	const gone = await d.run(["pause", d.a], { redisFn: seam({ between: () => setResidentPaused(redis, d.a, { by: "mini2", kind: "crash-loop", now: () => T0 }), afterWrite: () => redis.hdel(RESIDENT_PAUSED_KEY, d.a) }) });
	assert.equal(gone.code, 1);
	assert.equal(gone.err, `error: a pause of ${d.a} was stored after this command read the pauses, and it is gone again (resumed meanwhile): ${d.a} is not paused and nothing was changed; run pi-dispatch resident pause ${d.a} again\n`);
	assert.equal(await redis.hget(RESIDENT_PAUSED_KEY, d.a), null);
	// A row a newer release wrote, which this release does not read as a pause.
	const odd = await d.run(["pause", d.b], { redisFn: seam({ between: () => redis.hset(RESIDENT_PAUSED_KEY, d.b, JSON.stringify({ by: "mini3", at: "2026-11-29T12:00:00.000Z", kind: "maintenance" })), afterWrite: async () => {} }) });
	assert.equal(odd.code, 1);
	assert.equal(odd.err, `error: a pause row of ${d.b} is stored that this release cannot read (a newer release may have written it), so a worker of this release does not stop it for that row, and nothing was changed\n`);
	assert.deepEqual(d.auditRows(), [], "no row for a pause that did not happen");
});

test("pause is a stop: an audit row that cannot be written still pauses, and says so (#1136)", { skip }, async () => {
	const full = { ...fs, appendFileSync: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } };
	const d = await deployment({ fsSeam: full });
	const out = await d.run(["pause", d.a]);
	assert.equal(out.code, 0);
	assert.match(out.err, /the pause is stored, but its row in the resident audit file could not be written \(ENOSPC\)/);
	assert.equal(JSON.parse(await redis.hget(RESIDENT_PAUSED_KEY, d.a)).kind, "person");
});

test("resume: confirmed at a terminal or with --yes, says it admits from the current configuration, and clears only the pause it showed (#1136)", { skip }, async () => {
	const d = await deployment();
	await setResidentPaused(redis, d.a, { by: "mini2", kind: "crash-loop", now: () => T0 });
	const headless = await d.run(["resume", d.a]);
	assert.equal(headless.code, 2);
	assert.match(headless.err, /resume starts a resident that may spend: confirm at a terminal, or pass --yes/);
	assert.match(headless.out, /Resume admits it again from the current configuration in .*triggers\.json: its next container starts with the entry as the file says now, and it may spend again/);
	const declined = await d.run(["resume", d.a], { isTTY: true, ask: async () => "n" });
	assert.equal(declined.code, 0);
	assert.match(declined.out, /not resumed; nothing was changed/);
	assert.notEqual(await redis.hget(RESIDENT_PAUSED_KEY, d.a), null);
	assert.equal(d.auditRows().length, 0);
	// Changed while the person was asked: the newer pause stands.
	const raced = await d.run(["resume", d.a], { isTTY: true, ask: async () => { await setResidentPaused(redis, d.a, { by: "cli@mini3", kind: "person", now: () => T0 + 1 }); return "y"; } });
	assert.equal(raced.code, 1);
	assert.match(raced.err, /pause changed while you were asked .* nothing was cleared/);
	assert.equal(JSON.parse(await redis.hget(RESIDENT_PAUSED_KEY, d.a)).by, "cli@mini3");
	const asked = [];
	const yes = await d.run(["resume", d.a], { isTTY: true, ask: async (q) => (asked.push(q), "yes") });
	assert.equal(yes.code, 0, yes.err);
	assert.deepEqual(asked, [`Resume ${d.a}? [y/N] `]);
	assert.match(yes.out, new RegExp(`resumed ${d.a}: its worker admits it again from the current configuration on its next tick\\n$`));
	assert.equal(await redis.hget(RESIDENT_PAUSED_KEY, d.a), null);
	assert.equal(d.auditRows().at(-1).event, "resume");
	assert.equal(d.auditRows().at(-1).kind, "person");
	await setResidentPaused(redis, d.b, { by: "mini3", kind: "exit-2", now: () => T0 });
	assert.equal((await d.run(["resume", d.b, "--yes"])).code, 0);
	assert.equal(await redis.hget(RESIDENT_PAUSED_KEY, d.b), null);
	assert.match((await d.run(["resume", d.b, "--yes"])).out, /has no stored pause; nothing was changed/);
});

test("resume admits a start, so an audit row that cannot be written refuses it and the pause stays (#1136)", { skip }, async () => {
	const full = { ...fs, appendFileSync: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } };
	const d = await deployment({ fsSeam: full });
	await setResidentPaused(redis, d.a, { by: "cli@mini2", kind: "person", now: () => T0 });
	const out = await d.run(["resume", d.a, "--yes"]);
	assert.equal(out.code, 1);
	assert.match(out.err, /the resident audit file could not be written \(ENOSPC\), so .* was not resumed/);
	assert.equal(JSON.parse(await redis.hget(RESIDENT_PAUSED_KEY, d.a)).kind, "person");
});

test("restart: confirmed at a terminal or with --yes, asks its worker once for 2 minutes, and writes its audit row first (#1191)", { skip }, async () => {
	const d = await deployment();
	const headless = await d.run(["restart", d.a]);
	assert.equal(headless.code, 2);
	assert.match(headless.err, /restart starts a new segment of a resident that may spend: confirm at a terminal, or pass --yes/);
	assert.match(headless.out, /Restart stops .* on its worker's next tick and starts it again at once from the current configuration in .*triggers\.json: its next container starts with the entry as the file says now, it counts no restart toward a crash loop, and it starts a new segment\./);
	const declined = await d.run(["restart", d.a], { isTTY: true, ask: async () => "n" });
	assert.equal(declined.code, 0);
	assert.match(declined.out, /not restarted; nothing was changed/);
	assert.equal(await redis.get(`resident:restart:${d.a}`), null);
	assert.equal(d.auditRows().length, 0);
	const asked = [];
	const yes = await d.run(["restart", d.a], { isTTY: true, ask: async (q) => (asked.push(q), "y") });
	assert.equal(yes.code, 0, yes.err);
	assert.deepEqual(asked, [`Restart ${d.a}? [y/N] `]);
	assert.match(yes.out, /asked: .*'s worker stops it and starts it again on its next tick \(an ask its worker has not taken within 2 minutes lapses, and restarts nothing\)\n$/);
	assert.deepEqual(JSON.parse(await redis.get(`resident:restart:${d.a}`)), { by: "cli@mini2", at: new Date(T0).toISOString() });
	const ttl = await redis.pttl(`resident:restart:${d.a}`);
	assert.ok(ttl > 100_000 && ttl <= 120_000, `${ttl}`);
	assert.deepEqual([d.auditRows().at(-1).event, d.auditRows().at(-1).by], ["restart", "cli@mini2"]);
	// A second ask while the first waits asks nothing more.
	const again = await d.run(["restart", d.a, "--yes"]);
	assert.equal(again.code, 0);
	assert.match(again.out, /a restart of .* is already asked \(by cli@mini2 at .*\): its worker takes it on its next tick; nothing was changed/);
	assert.equal(d.auditRows().filter((r) => r.event === "restart").length, 1);
	// A resident stopped by a stored pause is resumed, never restarted; one not in the block is refused.
	await setResidentPaused(redis, d.b, { by: "mini3", kind: "crash-loop", now: () => T0 });
	const paused = await d.run(["restart", d.b, "--yes"]);
	assert.equal(paused.code, 1);
	assert.match(paused.err, /is stopped by a stored pause \(a crash loop: it failed more often than its restart window allows, by mini3 at .*\), so a restart would start nothing: pi-dispatch resident resume .* starts it; nothing was changed/);
	assert.equal(await redis.get(`resident:restart:${d.b}`), null);
	assert.match((await d.run(["restart", "nosuchresident", "--yes"])).err, /no resident is named nosuchresident in/);
});

test("restart admits a start, so an audit row that cannot be written refuses it and nothing is asked (#1191)", { skip }, async () => {
	const full = { ...fs, appendFileSync: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } };
	const d = await deployment({ fsSeam: full });
	const out = await d.run(["restart", d.a, "--yes"]);
	assert.equal(out.code, 1);
	assert.match(out.err, /the resident audit file could not be written \(ENOSPC\), so .* was not restarted/);
	assert.equal(await redis.get(`resident:restart:${d.a}`), null);
});

test("logs: the tail of the current segment's log on this host, which host runs it otherwise, and nothing invented (#1136)", { skip }, async () => {
	const d = await deployment();
	const missing = await d.run(["logs", d.a]);
	assert.equal(missing.code, 1);
	assert.match(missing.err, /no segment log of .* on this host \(mini2\)/);
	const records = makeResidentRecords({ logsDir: d.logsDir, host: "mini2", now: () => T0 });
	records.open({ name: d.a, venue: "local", image: IMAGE, restarts: 0, credentials: [] });
	records.open({ name: d.a, venue: "local", image: IMAGE, restarts: 0, credentials: [] });
	fs.writeFileSync(residentLogPath(d.logsDir, d.a, 1), "old segment\n");
	fs.writeFileSync(residentLogPath(d.logsDir, d.a, 2), Array.from({ length: 150 }, (_, i) => `line ${i + 1}`).join("\n") + "\n");
	const tail = await d.run(["logs", d.a]);
	assert.equal(tail.code, 0, tail.err);
	assert.equal(tail.out.split("\n").length - 1, 100, "the default, 100 lines");
	assert.match(tail.out, /^line 51\n[^]*line 150\n$/);
	assert.equal((await d.run(["logs", d.a, "--lines", "2"])).out, "line 149\nline 150\n");
	// Issue #1359: what its program wrote never drives the terminal: an escape sequence and a bidi mark are written out.
	fs.writeFileSync(residentLogPath(d.logsDir, d.a, 2), "plain\n\u001b[31mred\u001b[0m \u202ehidden\n");
	assert.equal((await d.run(["logs", d.a])).out, "plain\n\\u{001B}[31mred\\u{001B}[0m \\u{202E}hidden\n");
	const lease = makeResidentLease({ redis, name: d.a, host: "mini3", now: () => T0 });
	await lease.acquire();
	const elsewhere = await d.run(["logs", d.a]);
	assert.equal(elsewhere.code, 0);
	assert.equal(elsewhere.out, `${d.a} runs on mini3: its segment log is on that host (pi-dispatch resident logs ${d.a}, there)\n`);
	await lease.release();
	// A link in place of the log is not followed.
	fs.rmSync(residentLogPath(d.logsDir, d.a, 2));
	fs.symlinkSync("/etc/hosts", residentLogPath(d.logsDir, d.a, 2));
	const link = await d.run(["logs", d.a]);
	assert.equal(link.code, 1);
	assert.match(link.err, /the segment log of .* on this host could not be read \(ELOOP\)/);
	assert.equal(link.out, "");
});

test("a shell and a deployment that name different Valkeys: refused until --valkey-url says which (#1136)", async () => {
	const dir = tempDir("resident-cli-two-");
	const triggersPath = join(dir, "triggers.json");
	fs.writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [], residents: { triage: { purpose: "x", image: IMAGE, command: "/run", folder: "/srv/a", worker: "mini2", venue: "local" } } }));
	const err = [];
	const code = await runResident(["pause", "triage"], { env: { PI_TRIGGERS_FILE: triggersPath, PI_LOGS_DIR: join(dir, "logs"), PI_WORKER_NAME: "mini2" }, cwd: dir, write: () => {}, writeErr: (s) => err.push(s), pickUrls: () => ({ urls: ["redis://192.0.2.1:7000/0", "redis://192.0.2.1:7001/0"], disagreement: "VALKEY_URL differs", note: null }), redisFn: () => { throw new Error("must not connect"); } });
	assert.equal(code, 1);
	assert.match(err.join(""), /VALKEY_URL differs: a resident's state lives in one of them\. Say which: pi-dispatch resident pause triage --valkey-url <url>/);
});

test("live Valkey: list shows a model-side resident's spend today from its day ledger (hold, settled, held), the same read --json gives, and none for a resident without models (#1136)", { skip }, async () => {
	await client();
	const { makeRunBudgetLedger } = await import("../src/run-budget-ledger.mjs");
	const { RESIDENT_BUDGET_PREFIX } = await import("../src/resident-state.mjs");
	const dir = tempDir("resident-cli-spend-");
	const c = `c${randomBytes(6).toString("hex")}`;
	const d = `d${randomBytes(6).toString("hex")}`;
	names.push(c, d);
	const triggersPath = join(dir, "triggers.json");
	fs.writeFileSync(triggersPath, JSON.stringify({ version: 14, triggers: [], residents: { [c]: { purpose: "x", image: IMAGE, command: "/run", folder: "/srv/c", worker: "mini2", venue: "local", models: ["openrouter/nace-ai/drex-max-v2"], dayHoldUsd: "4", secrets: { OPENROUTER_API_KEY: "op://v/k" } }, [d]: { purpose: "x", image: IMAGE, command: "/run", folder: "/srv/d", worker: "mini2", venue: "local" } } }));
	// The day of T0: one segment settled at $0.70 of its $1.50, one still holding $2.50.
	const ledger = makeRunBudgetLedger({ redis, keyPrefix: RESIDENT_BUDGET_PREFIX, now: () => T0 });
	const day = `${c}:2026-11-29`;
	assert.equal(await ledger.nextSeq(day), 1);
	assert.equal((await ledger.reserveHold(day, 1, { ledgers: [], amountMicros: 1_500_000, now: new Date(T0) })).allowed, true);
	assert.deepEqual(await ledger.settleHold(day, 1, { amountMicros: 1_500_000, keys: [] }, { deltas: [], settledMicros: 700_000 }), { moved: true, statuses: [] });
	assert.equal(await ledger.nextSeq(day), 2);
	assert.equal((await ledger.reserveHold(day, 2, { ledgers: [], amountMicros: 2_500_000, now: new Date(T0) })).allowed, true);
	const liveUrl = new URL(url);
	liveUrl.pathname = "/0";
	const run = async (args) => {
		const out = [];
		const code = await runResident(args, { env: { PI_TRIGGERS_FILE: triggersPath, PI_LOGS_DIR: join(dir, "logs"), PI_WORKER_NAME: "mini2" }, cwd: dir, write: (s) => out.push(s), writeErr: () => {}, now: () => T0, pickUrls: () => ({ urls: [liveUrl.toString()], disagreement: null, note: null }), isTTY: false });
		return { code, out: out.join("") };
	};
	try {
		const list = await run(["list"]);
		assert.equal(list.code, 0);
		const [lineC, lineD] = list.out.trim().split("\n");
		assert.match(lineC, /today \(UTC 2026-11-29\): hold \$4\.00, settled \$0\.70, held \$2\.50/);
		assert.doesNotMatch(lineD, /today/, "a resident without models holds no day ledger");
		const json = JSON.parse((await run(["list", "--json"])).out);
		assert.deepEqual(json.residents.find((r) => r.name === c).spend, { day: "2026-11-29", settledMicros: 700_000, heldMicros: 2_500_000, crashedMicros: 0, spent: false }, "the day ledger's spent mark too, the worker's word on whether the hold is spent");
		assert.equal(Object.hasOwn(json.residents.find((r) => r.name === d), "spend"), false);
		// Issue #1889: the running segment is floored after a crash, and its hold was the rest of the day.
		assert.doesNotMatch(lineC, /after a crash/);
		await ledger.settleCrashed(day, 3);
		assert.equal(await ledger.nextSeq(day), 3);
		assert.equal((await ledger.reserveHold(day, 3, { ledgers: [], amountMicros: 800_000, now: new Date(T0) })).allowed, true);
		assert.doesNotMatch((await run(["list"])).out, /after a crash/, "some of the day is still held by a segment");
		await ledger.settleCrashed(day, 4);
		assert.match((await run(["list"])).out, /hold \$4\.00, settled \$4\.00, held \$0\.00, counted as spent after a crash, AI off until 00:00 UTC/);
	} finally {
		await redis.del(`${RESIDENT_BUDGET_PREFIX}${day}`);
	}
});
