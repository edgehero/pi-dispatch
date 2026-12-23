import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeHostScrub } from "../src/egress-refusal-scrub.mjs";
import { BOOK_KEEP_MS, DAY_HOSTS_MAX, JOB_HOSTS_MAX, makeJobEgress, makeRefusalBook, makeRefusalReader, makeRefusalStore, parseRefusal, parseRefusalRead, readRefusals, readRefusalsArgs, REFUSAL_READ_BYTES, refusalAutomation, refusalKeyFor, refusalSuggestions, tieRefusals } from "../src/egress-refusals.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1416 (REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY): what the proxy refused, whose job asked, and what is kept of it.

const T0 = Date.UTC(2026, 11, 23, 12);
const NETWORK = "pi-job-j1-net";
const PROXY = "pi-dispatch-egress-proxy";
const SECRET = "ghs_AbCdEfGh1234567890zzYYxxWWvv";
const line = (host, { at = T0, address = "10.77.1.9", method = "CONNECT", port = 443, status = "TCP_DENIED/403" } = {}) => `${Math.floor(at / 1000)}.${String(at % 1000).padStart(3, "0")} ${address} ${method} ${host} ${port} ${status}`;
const read = (...lines) => `== pi-dispatch refusals log ${lines.join("\n").length} 0\n${lines.map((l) => `${l}\n`).join("")}`;

// ── the scrub ────────────────────────────────────────────────────────────────────────────────────────

/** Every way a value is written so that it fits a name, as the proxy logs it: lowercased, dots anywhere. */
function spellings(value) {
	const bytes = Buffer.from(value);
	const bits = [...bytes].map((b) => b.toString(2).padStart(8, "0")).join("");
	const base32 = (lead) => (("0".repeat(lead * 8) + bits).match(/.{5}/g) ?? []).map((five) => "abcdefghijklmnopqrstuvwxyz234567"[parseInt(five, 2)]).join("").slice(Math.ceil((lead * 8) / 5));
	const at = (lead) => Buffer.concat([Buffer.alloc(lead), bytes]).toString("base64url").slice(lead === 0 ? 0 : lead + 1);
	return { literal: value, hex: bytes.toString("hex"), "base64 at 0": at(0), "base64 at 1": at(1), "base64 at 2": at(2), ...Object.fromEntries([0, 1, 2, 3, 4].map((lead) => [`base32 at ${lead}`, base32(lead)])) };
}

test("no spelling of a secret in a refused name is kept, whole, in part, split over labels or in any case", () => {
	const scrub = makeHostScrub([SECRET]);
	for (const [how, text] of Object.entries(spellings(SECRET))) {
		const name = text.toLowerCase().replace(/[^a-z0-9_-]/g, "");
		for (const host of [`${name.slice(0, 39)}.evil.example`, `x-${name.slice(3, 20)}.evil.example`, `${name.slice(4, 8)}.${name.slice(8, 12)}.${name.slice(12, 16)}.evil.example`, `${name.slice(2, 14).toUpperCase()}.evil.example`]) {
			const { host: kept, hidden } = scrub(host);
			assert.equal(hidden, true, `${how}: ${host}`);
			// The label after it goes too where its first letters happen to go on the value.
			assert.match(kept, /^(\[redacted\]\.)+(evil\.)?example$/, `${how}: ${host} -> ${kept}`);
		}
	}
	assert.equal(scrub(`%67hs%5fabcdefgh12.evil.example`).host, "[redacted].evil.example", "percent-encoded");
});

test("a name that holds no secret is kept as it is, a webhook's own host among them", () => {
	const scrub = makeHostScrub([SECRET, "https://hooks.slack.com/services/T00AA/B00BB/XyZsecretpath99", "postgres://app:hunter2hunter2@db.example.com/x", "short"]);
	for (const host of ["registry.npmjs.org", "hooks.slack.com", "db.example.com", "short.example.com", "d111111abcdef8.cloudfront.net", "127.0.0.1"]) assert.deepEqual(scrub(host), { host, hidden: false }, host);
	for (const host of ["xyzsecretpath99.evil.example", "hunter2hunter2.evil.example", "t00aab00bb.evil.example"]) assert.equal(scrub(host).host, "[redacted].evil.example", host);
});

test("a label that could be a value nobody here knows is not kept either: a token's shape, 40 characters, or signs a name has not", () => {
	const scrub = makeHostScrub([]);
	for (const label of ["ghp_abcdefghijklmnop1234", "sk-ant-abcdefghijklmnopqrst", "a".repeat(40), "<b>x", "a b"]) assert.equal(scrub(`${label}.evil.example`).host, "[redacted].evil.example", label);
	assert.deepEqual(makeHostScrub([null, 7, ""])("a.example"), { host: "a.example", hidden: false });
});

// ── the read ─────────────────────────────────────────────────────────────────────────────────────────

test("a line is a refusal in the proxy's own shape, or nothing", () => {
	assert.deepEqual(parseRefusal(line("ads.example")), { at: T0, address: "10.77.1.9", method: "CONNECT", host: "ads.example", port: 443 });
	assert.equal(parseRefusal(line("ads.example", { status: "TCP_DENIED_ABORTED/403" })).host, "ads.example");
	assert.equal(parseRefusal(line("x.example", { address: "fd07:b51a:cc66:d000::2" })).address, "fd07:b51a:cc66:d000::2");
	for (const bad of ["", "garbage", line("a.example", { status: "TCP_MISS/403" }), line("a.example", { status: "TCP_DENIED/407" }), line("a b"), `${line("a.example")} more`, line("a.example", { address: "evil" })]) assert.equal(parseRefusal(bad), null, bad);
});

test("a read says whether there is a log, what it skipped and whether it could empty it", () => {
	assert.deepEqual(parseRefusalRead("== pi-dispatch refusals none 0 0\n"), { recorded: false, skipped: 0, emptied: true, lines: [], unread: 0 });
	const full = parseRefusalRead(`== pi-dispatch refusals log 99 50\n${line("cut.example")}\n${line("a.example")}\njunk\n== not emptied\n`);
	assert.deepEqual([full.skipped, full.emptied, full.lines.map((l) => l.host), full.unread], [50, false, ["a.example"], 1], "the first line after a skip may be half of one");
	for (const bad of ["", "hello\n", "== pi-dispatch refusals log x 0\n", "== pi-dispatch refusals log 1 0"]) assert.equal(parseRefusalRead(bad), null, bad);
});

test("the shipped read keeps its place, empties what it read, starts again on a new log and skips past its bound", { skip: process.platform !== "linux" }, () => {
	const dir = tempDir("refusals-");
	const log = join(dir, "refused.log");
	const go = () => {
		const script = readRefusalsArgs(PROXY).at(-1).replaceAll("/var/log/pi-egress", dir);
		const res = spawnSync("sh", ["-c", script], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
		assert.equal(res.status, 0, res.stderr);
		return parseRefusalRead(res.stdout);
	};
	assert.equal(go().recorded, false);
	writeFileSync(log, `${line("a.example")}\n`);
	assert.deepEqual(go().lines.map((l) => l.host), ["a.example"]);
	assert.deepEqual(go().lines, []);
	appendFileSync(log, `${line("b.example")}\n${line("c.example")}\n`);
	assert.deepEqual(go().lines.map((l) => l.host), ["b.example", "c.example"]);
	writeFileSync(log, `${line("new.example")}\n`);
	assert.deepEqual(go().lines.map((l) => l.host), ["new.example"], "a log shorter than its place is a new one");
	const many = `${line("m.example")}\n`;
	appendFileSync(log, many.repeat(Math.ceil((REFUSAL_READ_BYTES + 5_000) / many.length)));
	const past = go();
	assert.ok(past.skipped > 0 && past.lines.length > 1_000);
	assert.ok(statSync(log).blocks * 512 < REFUSAL_READ_BYTES || !past.emptied, "what was read takes no room");
});

// ── whose it is ──────────────────────────────────────────────────────────────────────────────────────

const JOB = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 3, type: "label", label: "<script>" } } };
const NO_LISTS = { everyone: { allow: [], block: [] } };
const openJob = (book, { address = "10.77.1.9", secrets = [SECRET], jobId = "j1", job = JOB, bin = "docker" } = {}) => {
	const page = book.open({ bin, network: NETWORK, job, jobId, project: "shop", secrets: () => secrets });
	page.at([{ address }]);
	return page;
};

test("a line is the job's whose network has the address, with the host scrubbed and no word a payload chose", () => {
	const clock = { t: T0 };
	const book = makeRefusalBook({ now: () => clock.t });
	openJob(book);
	const tied = tieRefusals([line(`${SECRET}.evil.example`), line("new.example"), line("x.example", { address: "10.77.2.9" })].map(parseRefusal), { bin: "docker", book, ...NO_LISTS });
	assert.deepEqual(tied, {
		rows: [
			{ row: { host: "[redacted].evil.example", hidden: true, reason: "unlisted", project: "shop", automation: { index: 3, type: "label", flow: "fix" } }, jobId: "j1", at: T0, first: true },
			{ row: { host: "new.example", reason: "unlisted", project: "shop", automation: { index: 3, type: "label", flow: "fix" } }, jobId: "j1", at: T0, first: true },
		],
		untied: 1,
		held: 0,
	});
	assert.ok(!JSON.stringify(tied).toLowerCase().includes(SECRET.toLowerCase().slice(4, 12)));
	assert.ok(!JSON.stringify(tied).includes("script"));
	assert.equal(tieRefusals([parseRefusal(line("new.example"))], { bin: "podman", book, ...NO_LISTS }).untied, 1, "an address of the other runtime is another network's");
	assert.deepEqual(refusalAutomation({ flow: "tidy", trigger: { id: "nightly", pattern: "0 3 * * *" } }), { id: "nightly", flow: "tidy" });
	assert.equal(refusalAutomation({ flow: "tidy" }), null);
	// A label on a GitLab merge request is a `pull_request` entry's: its own word there, or its Allow would find another automation.
	assert.deepEqual(refusalAutomation({ ...JOB, kind: "gitlab", target: { type: "pull_request", number: 4 } }), { index: 3, type: "pull_request", flow: "fix" });
});

test("a credential renewed after a run's first refusal is taken out of the next one", () => {
	const book = makeRefusalBook({ now: () => T0 });
	const secrets = ["alpha-tango-42-kilo"];
	openJob(book, { secrets });
	const host = (name) => tieRefusals([parseRefusal(line(name))], { bin: "docker", book, ...NO_LISTS }).rows[0].row.host;
	assert.equal(host("first.example"), "first.example");
	secrets.push("zulu-hotel-97-oscar");
	assert.equal(host("zuluhotel97oscar.evil.example"), "[redacted].evil.example");
	assert.equal(host("alphatango42kilo.other.example"), "[redacted].other.example", "the one before stays taken out");
});

test("a job in a loop is counted once a minute for each host, and past 100 hosts of one job they are counted and not listed", () => {
	const book = makeRefusalBook({ now: () => T0 });
	openJob(book);
	const tie = (lines) => tieRefusals(lines.map(parseRefusal), { bin: "docker", book, ...NO_LISTS });
	assert.equal(tie(Array.from({ length: 500 }, (_, i) => line("loop.example", { at: T0 + i }))).rows.length, 1);
	const next = tie([line("loop.example", { at: T0 + 60_000 })]);
	assert.deepEqual(next.rows.map((r) => r.first), [false], "counted again a minute later, and not another run");
	const many = tie(Array.from({ length: 300 }, (_, i) => line(`h${i}.example`)));
	assert.deepEqual([many.rows.length, many.held], [JOB_HOSTS_MAX - 1, 201]);
});

test("an address two jobs had: the time picks the job, both jobs' secrets are taken out, and no time picks none", () => {
	const clock = { t: T0 };
	const book = makeRefusalBook({ now: () => clock.t });
	const first = openJob(book, { jobId: "first", secrets: ["alpha-tango-42-kilo"] });
	clock.t = T0 + 5_000;
	first.close();
	clock.t = T0 + 6_000;
	openJob(book, { jobId: "second", secrets: ["zulu-hotel-97-oscar"] });
	const at = (ms, host) => tieRefusals([parseRefusal(line(host, { at: T0 + ms }))], { bin: "docker", book, ...NO_LISTS });
	assert.equal(at(1_000, "a.example").rows[0].jobId, "first");
	assert.equal(at(7_000, "alphatango42kilo.example").rows[0].row.host, "[redacted].example", "a clock a little off must not leave the other job's secret in");
	assert.equal(at(7_000, "b.example").rows[0].jobId, "second");
	assert.deepEqual(at(5_500, "c.example"), { rows: [], untied: 1, held: 0 });
	// Two that ran at once with it (an address freed and taken within the clocks' difference): nobody's, never the first one's.
	const both = makeRefusalBook({ now: () => T0 });
	for (const jobId of ["one", "other"]) openJob(both, { jobId });
	assert.equal(tieRefusals([parseRefusal(line("e.example"))], { bin: "docker", book: both, ...NO_LISTS }).untied, 1);
	// A job that ended owns its address for a minute, and then nobody does.
	clock.t = T0 + 5_000 + BOOK_KEEP_MS + 1;
	assert.equal(book.ranSince("docker", 0), true);
	assert.equal(at(1_000, "d.example").rows[0].jobId, "second", "one job left with the address");
});

// ── the reader ───────────────────────────────────────────────────────────────────────────────────────

function reading({ answer = { code: 0, stdout: read(line("new.example")) }, store = { record: async () => {} }, clock = { t: T0 } } = {}) {
	const logs = [];
	const calls = [];
	const state = { answer };
	const timers = { setInterval: (fn, ms) => ((timers.ms = ms), (timers.fn = fn), 1), clearInterval: () => (timers.cleared = true) };
	const book = makeRefusalBook({ now: () => clock.t });
	const recorded = [];
	const reader = makeRefusalReader({ proxies: [{ bin: "docker", proxy: PROXY }], book, store: { record: async (r) => (recorded.push(r), store.record(r)) }, everyone: () => ({ allow: [], block: [] }), listsOf: () => ({ allow: [], block: [] }), run: async (_s, bin, args, _i, opts) => (calls.push([bin, args[0], opts]), typeof state.answer === "function" ? state.answer() : state.answer), log: (event, fields) => logs.push([event, fields]), now: () => clock.t, timers });
	return { reader, book, calls, logs, recorded, clock, state, timers };
}

test("the log is read every 10 seconds while jobs run and once after the last, never on an idle host", async () => {
	const h = reading();
	assert.equal(h.timers.ms, 10_000);
	await h.reader.tick();
	assert.equal(h.calls.length, 0, "no job has run");
	const page = openJob(h.book);
	await h.reader.tick();
	h.clock.t += 10_000;
	await h.reader.tick();
	assert.equal(h.calls.length, 2);
	h.clock.t += 5_000;
	page.close();
	h.clock.t += 5_000;
	await h.reader.tick();
	assert.equal(h.calls.length, 3, "what the job was refused in its last seconds");
	h.clock.t += 10_000;
	await h.reader.tick();
	assert.equal(h.calls.length, 3);
	assert.deepEqual(h.calls[0], ["docker", "exec", { timeoutMs: 8_000, maxStdout: REFUSAL_READ_BYTES + 4096 }]);
	assert.equal(h.recorded[0].rows[0].row.host, "new.example");
	h.reader.stop();
	assert.equal(h.timers.cleared, true);
});

test("a command that hangs is never joined by a second one, and one that fails is asked again and said once", async () => {
	let release;
	const h = reading({ answer: () => new Promise((resolve) => (release = resolve)) });
	const page = openJob(h.book);
	const first = h.reader.tick();
	await h.reader.tick();
	assert.equal(h.calls.length, 1);
	h.clock.t += 1;
	page.close();
	release({ code: null, stdout: "" });
	await first;
	h.state.answer = { code: 1, stdout: "" };
	await h.reader.tick();
	await h.reader.tick();
	assert.equal(h.calls.length, 3, "not answered: the ended job's lines are still asked for");
	assert.deepEqual(h.logs, [["egress_refusals_unread", { proxy: PROXY }]]);
});

test("a proxy with no log, a log that cannot be emptied, a skipped part and a store that fails are each said, with no host", async () => {
	const h = reading({ answer: { code: 0, stdout: "== pi-dispatch refusals none 0 0\n" }, store: { record: async () => { throw new Error("secret.example"); } } });
	openJob(h.book);
	await h.reader.tick();
	h.state.answer = { code: 0, stdout: `== pi-dispatch refusals log 10 5\nx\n== not emptied\n` };
	await h.reader.tick();
	h.state.answer = { code: 0, stdout: read(line("new.example")) };
	await h.reader.tick();
	assert.deepEqual(h.logs, [["egress_refusals_not_recorded", { proxy: PROXY }], ["egress_refusals_not_emptied", { proxy: PROXY }], ["egress_refusals_skipped", { proxy: PROXY, bytes: 5 }], ["egress_refusals_unsaved", { proxy: PROXY }]]);
	assert.doesNotMatch(JSON.stringify(h.logs), /example/);
});

test("the run's page: its address from the grant, or asked beside the start where there was none", async () => {
	const book = makeRefusalBook({ now: () => T0 });
	const asked = [];
	const egress = makeJobEgress({ projects: () => [], triggerEgress: () => ({ ok: true, allow: [] }), heldBy: async () => ({ held: true }), book, projectOf: () => "shop", run: async (_s, bin, args) => (asked.push([bin, args.at(-1)]), { code: 0, stdout: JSON.stringify({ [NETWORK]: { IPAddress: "10.77.1.9", IPPrefixLen: 24 } }) }) });
	const at = { bin: "docker", proxy: PROXY, network: NETWORK, job: JOB, secrets: () => [] };
	egress.opened({ ...at, jobId: "granted", addresses: [{ address: "10.77.5.9" }] });
	assert.deepEqual(asked, []);
	egress.opened({ ...at, jobId: "plain" });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(asked, [["docker", PROXY]]);
	assert.equal(book.of("docker", "10.77.1.9", T0).entry.jobId, "plain");
	assert.equal(book.of("docker", "10.77.5.9", T0).entry.jobId, "granted");
	assert.equal(book.of("docker", "10.77.5.9", T0).entry.project, "shop");
});

// ── the counts ───────────────────────────────────────────────────────────────────────────────────────

/** The hash commands the store uses, as Valkey answers them. */
function fakeRedis() {
	const keys = new Map();
	const of = (key) => keys.get(key) ?? keys.set(key, new Map()).get(key);
	const expires = new Map();
	return {
		keys, expires,
		hsetnx: async (key, field, value) => (of(key).has(field) ? 0 : (of(key).set(field, value), 1)),
		hincrby: async (key, field, by) => (of(key).set(field, String(Number(of(key).get(field) ?? 0) + by)), Number(of(key).get(field))),
		hset: async (key, ...pairs) => { for (let i = 0; i < pairs.length; i += 2) of(key).set(pairs[i], pairs[i + 1]); return 1; },
		hdel: async (key, field) => (of(key).delete(field) ? 1 : 0),
		hgetall: async (key) => Object.fromEntries(keys.get(key) ?? []),
		expire: async (key, seconds) => (expires.set(key, seconds), 1),
	};
}
const rowOf = (host, extra = {}) => ({ host, reason: "unlisted", project: "shop", automation: { index: 3, type: "label", flow: "fix" }, ...extra });

test("the counts add up over runs and days, are kept 7 days, and say the first, the last and its run", async () => {
	const redis = fakeRedis();
	const store = makeRefusalStore({ redis });
	const day = 86_400_000;
	await store.record({ rows: [{ row: rowOf("new.example"), jobId: "a", at: T0 - day, first: true }, { row: rowOf("new.example"), jobId: "a", at: T0 - day + 60_000, first: false }], untied: 0, held: 0 }, T0 - day);
	await store.record({ rows: [{ row: rowOf("new.example"), jobId: "b/1", at: T0, first: true }, { row: rowOf("new.example", { reason: "port" }), jobId: "b/1", at: T0 + 5, first: true }], untied: 2, held: 7 }, T0);
	assert.deepEqual([...redis.expires], [[refusalKeyFor(T0 - day), 7 * 86_400], [refusalKeyFor(T0), 7 * 86_400]]);
	const back = await readRefusals(redis, { now: () => T0 });
	assert.deepEqual(back.rows.map((r) => [r.host, r.reason, r.count, r.runs, r.first, r.last]), [["new.example", "port", 1, 1, T0 + 5, T0 + 5], ["new.example", "unlisted", 3, 2, T0 - day, T0]]);
	assert.deepEqual([back.more, back.untied, back.total], [7, 2, 11]);
	assert.doesNotMatch(back.rows[1].lastRun, /\//, "a job id as every key writes it");
	assert.equal((await readRefusals(redis, { now: () => T0 + 6 * day })).rows.length, 2, "the older day has gone");
	assert.equal((await readRefusals(redis, { now: () => T0 + 7 * day })).total, 0);
});

test("past 500 hosts in a day the rest are counted and not listed, and a listed one still counts", async () => {
	const redis = fakeRedis();
	const store = makeRefusalStore({ redis });
	const rows = Array.from({ length: DAY_HOSTS_MAX + 20 }, (_, i) => ({ row: rowOf(`h${i}.example`), jobId: "a", at: T0, first: true }));
	await store.record({ rows, untied: 0, held: 0 }, T0);
	await store.record({ rows: [rows[0], rows[510]], untied: 0, held: 0 }, T0);
	const back = await readRefusals(redis, { now: () => T0 });
	assert.deepEqual([back.rows.length, back.more], [DAY_HOSTS_MAX, 21]);
	assert.equal(back.rows.find((r) => r.host === "h0.example").count, 2);
	assert.equal(back.rows.some((r) => r.host === "h510.example"), false);
});

test("a proposal is a host no list allows that three runs of one automation were refused at, and never one with a part hidden", () => {
	const of = (extra) => ({ ...rowOf("new.example"), runs: 3, last: T0, hidden: false, ...extra });
	assert.deepEqual(refusalSuggestions([of()]), [{ host: "new.example", project: "shop", automation: { index: 3, type: "label", flow: "fix" }, runs: 3, last: T0 }]);
	for (const no of [{ runs: 2 }, { reason: "port" }, { reason: "blocked-project" }, { reason: "blocked-everyone" }, { reason: "proxy" }, { hidden: true }, { automation: null }]) assert.deepEqual(refusalSuggestions([of(no)]), [], JSON.stringify(no));
});
