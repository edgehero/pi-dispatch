import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, statSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { heldArgs } from "../src/egress-held.mjs";
import { makeHostScrub } from "../src/egress-refusal-scrub.mjs";
import { BOOK_KEEP_MS, DAY_HOSTS_MAX, JOB_HOSTS_MAX, makeJobEgress, makeRefusalBook, makeRefusalReader, makeRefusalStore, START_MARGIN_MS, readRunRefusals, refusalRunKeyFor, parseRefusal, parseRefusalRead, readRefusals, readRefusalsArgs, REFUSAL_READ_BYTES, refusalAutomation, refusalKeyFor, refusalSuggestions, tieRefusals, parseReached, REACHED_KIND, reachedKeyFor, tieReached } from "../src/egress-refusals.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1416 (REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY): what the proxy refused, whose job asked, and what is kept of it.

const T0 = Date.UTC(2026, 11, 23, 12);
const NETWORK = "pi-job-j1-net";
const PROXY = "pi-dispatch-egress-proxy";
const SECRET = "ghs_AbCdEfGh1234567890zzYYxxWWvv";
const line = (host, { at = T0, address = "10.77.1.9", method = "CONNECT", port = 443, status = "TCP_DENIED/403" } = {}) => `${Math.floor(at / 1000)}.${String(at % 1000).padStart(3, "0")} ${address} ${method} ${host} ${port} ${status}`;
const ID = "0b9d1c9e-1111-4222-8333-444455556666";
const BOOT = T0 - 86_400_000;
const NONE = "== pi-dispatch refusals none\n";
/** One read's text, as the command prints it: `at` the proxy's own time, `before` its boot instant at the read before (0 for none). */
const readAt = ({ at = T0, skipped = 0, emptied = 1, id = ID, end = 4_000, boot = BOOT, before = BOOT } = {}, ...lines) => {
	const body = lines.map((l) => `${l}\n`).join("");
	return `== pi-dispatch refusals log ${body.length + skipped} ${skipped} ${emptied} ${id} ${end} ${at} ${boot} ${before}\n${body}`;
};
const read = (...lines) => readAt({}, ...lines);
/** The proxy's clock and this worker's alike, and a read that took no time. */
const SAME = { at: T0, began: T0, ended: T0 };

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

test("a secret written backwards is not kept either, in any of those spellings, and one turned run hides its own labels alone", () => {
	const scrub = makeHostScrub([SECRET]);
	for (const [how, text] of Object.entries(spellings(SECRET))) {
		const name = [...text.toLowerCase().replace(/[^a-z0-9_-]/g, "")].reverse().join("");
		for (const host of [`${name.slice(0, 39)}.evil.example`, `x-${name.slice(3, 20)}.evil.example`, `${name.slice(4, 8)}.${name.slice(8, 12)}.${name.slice(12, 16)}.evil.example`]) {
			const { host: kept, hidden } = scrub(host);
			assert.equal(hidden, true, `${how}, backwards: ${host}`);
			assert.match(kept, /^(\[redacted\]\.)+(evil\.)?example$/, `${how}, backwards: ${host} -> ${kept}`);
		}
	}
	const turned = [...SECRET.toLowerCase().replace(/[^a-z0-9]/g, "")].reverse().join("");
	assert.equal(scrub(`first.${turned.slice(0, 8)}.0.last.example`).host, "first.[redacted].0.last.example");
	assert.deepEqual(scrub(`${turned.slice(0, 7)}.0.example`), { host: `${turned.slice(0, 7)}.0.example`, hidden: false }, "seven in a row, as forwards");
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

test("a read says whether there is a log, what it skipped, whether it could empty it, its place and whether the clock ran on", () => {
	assert.deepEqual(parseRefusalRead(NONE), { recorded: false, skipped: 0, emptied: true, lines: [], unread: 0, place: null, at: null, steady: false });
	const full = parseRefusalRead(readAt({ skipped: 50, emptied: 0 }, line("cut.example"), line("a.example"), "junk"));
	assert.deepEqual([full.skipped, full.emptied, full.lines.map((l) => l.host), full.unread], [50, false, ["a.example"], 1], "the first line after a skip may be half of one");
	assert.deepEqual([full.place, full.at, full.steady], [{ id: ID, end: 4_000, boot: BOOT }, T0, true]);
	for (const [before, steady] of [[0, false], [BOOT - 501, false], [BOOT + 501, false], [BOOT + 500, true]]) assert.equal(parseRefusalRead(readAt({ before }, line("a.example"))).steady, steady, String(before - BOOT));
	const whole = read(line("a.example"), line("b.example"));
	for (const bad of ["", "hello\n", "== pi-dispatch refusals log x 0\n", NONE.trim(), whole.slice(0, -20), whole.replace(ID, "../../etc/passwd")]) assert.equal(parseRefusalRead(bad), null, bad);
});

test("only a place this proxy could have answered reaches the command", () => {
	const plain = readRefusalsArgs(PROXY);
	for (const bad of [{ id: "$(id)", end: 1, boot: 1 }, { id: ID, end: "1; id", boot: 1 }, { id: ID, end: -1, boot: 1 }, { id: ID, end: 1 }, {}]) assert.deepEqual(readRefusalsArgs(PROXY, bad), plain, JSON.stringify(bad));
	assert.ok(readRefusalsArgs(PROXY, { id: ID, end: 7, boot: 9 }).at(-1).includes(`"$i" = ${ID} ] && [ 7 -ge $o ]`));
});

test("no script in the proxy asks `date` for %3N, which one `date` answers wrong in the first tenth of every second", () => {
	for (const args of [readRefusalsArgs(PROXY), heldArgs(PROXY)]) {
		assert.ok(args.at(-1).includes("$(date +%s%N | cut -c1-13)"));
		assert.doesNotMatch(args.at(-1), /%\dN/);
	}
});

test("the shipped read empties only what a read before it brought, starts again on a new log and skips past its bound", { skip: process.platform !== "linux" }, () => {
	const dir = tempDir("refusals-");
	const log = join(dir, "refused.log");
	const go = (confirm) => {
		const script = readRefusalsArgs(PROXY, confirm).at(-1).replaceAll("/var/log/pi-egress", dir);
		const res = spawnSync("sh", ["-c", script], { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
		assert.equal(res.status, 0, res.stderr);
		return parseRefusalRead(res.stdout);
	};
	const hosts = (got) => got.lines.map((l) => l.host);
	assert.equal(go().recorded, false);
	writeFileSync(log, `${line("a.example")}\n`);
	const first = go();
	assert.deepEqual([hosts(first), first.steady], [["a.example"], false], "nothing to hold the clock against yet");
	assert.deepEqual(hosts(go()), ["a.example"], "a read nobody confirmed is read again");
	appendFileSync(log, `${line("b.example")}\n${line("c.example")}\n`);
	const second = go(first.place);
	assert.deepEqual([hosts(second), second.steady], [["b.example", "c.example"], true]);
	assert.deepEqual(hosts(go({ ...second.place, id: ID })), ["b.example", "c.example"], "another log's place confirms nothing");
	assert.deepEqual(hosts(go(second.place)), []);
	assert.deepEqual(hosts(go(first.place)), [], "a place it is past takes nothing back");
	writeFileSync(log, `${line("new.example")}\n`);
	const fresh = go(second.place);
	assert.deepEqual([hosts(fresh), fresh.steady], [["new.example"], false], "a log shorter than its place is a new one");
	const many = `${line("m.example")}\n`;
	appendFileSync(log, many.repeat(Math.ceil((REFUSAL_READ_BYTES + 5_000) / many.length)));
	const past = go(fresh.place);
	assert.ok(past.skipped > 0 && past.lines.length > 1_000);
	const last = go(past.place);
	assert.ok(statSync(log).blocks * 512 < REFUSAL_READ_BYTES || !last.emptied, "what was confirmed takes no room");
});

// ── whose it is ──────────────────────────────────────────────────────────────────────────────────────

const JOB = { kind: "github", repo: "acme/web", flow: "fix", trigger: { matched: { index: 3, type: "label", label: "<script>" } } };
const NO_LISTS = { clock: SAME, everyone: { allow: [], block: [] } };
/** A book whose job was opened long enough before T0 for T0's lines to be its own. */
const bookBefore = (ms = 60_000) => {
	const clock = { t: T0 - ms };
	return { clock, book: makeRefusalBook({ now: () => clock.t }) };
};
const openJob = (book, { address = "10.77.1.9", secrets = [SECRET], jobId = "j1", job = JOB, bin = "docker" } = {}) => {
	const page = book.open({ bin, network: NETWORK, job, jobId, project: "shop", secrets: typeof secrets === "function" ? secrets : () => secrets });
	page.at([{ address }]);
	return page;
};

test("a line is the job's whose network has the address, with the host scrubbed and no word a payload chose", () => {
	const { clock, book } = bookBefore();
	openJob(book);
	clock.t = T0;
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
	assert.deepEqual(refusalAutomation(JOB, "a1".repeat(8)), { mark: "a1".repeat(8), type: "label", flow: "fix" }, "with its own mark, its place is not kept: rows move");
	assert.deepEqual(refusalAutomation({ flow: "tidy", trigger: { id: "nightly" } }, "a1".repeat(8)), { id: "nightly", flow: "tidy" }, "a schedule is its id, whatever is changed of it");
	// A label on a GitLab merge request is a `pull_request` entry's: its own word there, or its Allow would find another automation.
	assert.deepEqual(refusalAutomation({ ...JOB, kind: "gitlab", target: { type: "pull_request", number: 4 } }), { index: 3, type: "pull_request", flow: "fix" });
});

test("a credential renewed after a run's first refusal is taken out of the next one", () => {
	const { book } = bookBefore();
	const secrets = ["alpha-tango-42-kilo"];
	openJob(book, { secrets });
	const host = (name) => tieRefusals([parseRefusal(line(name))], { bin: "docker", book, ...NO_LISTS }).rows[0].row.host;
	assert.equal(host("first.example"), "first.example");
	secrets.push("zulu-hotel-97-oscar");
	assert.equal(host("zuluhotel97oscar.evil.example"), "[redacted].evil.example");
	assert.equal(host("alphatango42kilo.other.example"), "[redacted].other.example", "the one before stays taken out");
});

test("a job in a loop is counted once a minute for each host, and past 100 hosts of one job they are counted and not listed", () => {
	const { book } = bookBefore();
	openJob(book);
	const tie = (lines) => tieRefusals(lines.map(parseRefusal), { bin: "docker", book, ...NO_LISTS });
	assert.equal(tie(Array.from({ length: 500 }, (_, i) => line("loop.example", { at: T0 + i }))).rows.length, 1);
	const next = tie([line("loop.example", { at: T0 + 60_000 })]);
	assert.deepEqual(next.rows.map((r) => r.first), [false], "counted again a minute later, and not another run");
	const many = tie(Array.from({ length: 300 }, (_, i) => line(`h${i}.example`)));
	assert.deepEqual([many.rows.length, many.held], [JOB_HOSTS_MAX - 1, 201]);
});

/** What one line at `ms` after T0 is tied to, read by clocks that agree: the job's id, or null for nobody's. */
let asked = 0;
const whose = (book, ms, { clock = SAME } = {}) => {
	// Another host each time: one host of one job counts once a minute.
	const tied = tieRefusals([parseRefusal(line(`h${(asked += 1)}.example`, { at: T0 + ms }))], { bin: "docker", book, clock, everyone: { allow: [], block: [] } });
	assert.equal(tied.rows.length + tied.untied, 1);
	return tied.rows[0]?.jobId ?? null;
};

test("one job known at an address is no proof: a request from before the proxy was seen there, or after the job's end, is nobody's", () => {
	const clock = { t: T0 };
	const book = makeRefusalBook({ now: () => clock.t });
	const page = book.open({ bin: "docker", network: NETWORK, job: JOB, jobId: "b", secrets: () => [] });
	clock.t = T0 + 3_000;
	page.at([{ address: "10.77.1.9" }]);
	// The job before it at this address is one this worker never knew: it ran before a restart, or was a shell or a resident.
	for (const ms of [-60_000, -1, 0, 2_999, 3_000, 3_000 + START_MARGIN_MS - 1]) assert.equal(whose(book, ms), null, `${ms}`);
	assert.equal(whose(book, 3_000 + START_MARGIN_MS), "b");
	clock.t = T0 + 20_000;
	page.at([{ address: "10.77.1.9" }]);
	assert.equal(whose(book, 5_000), "b", "seen there again takes nothing away");
	page.close();
	assert.equal(whose(book, 20_000), "b");
	assert.equal(whose(book, 20_001), null, "a shell on the address after it");
	const tied = tieRefusals([parseRefusal(line("q7zk93mxv2lpt0.evil.example", { at: T0 }))], { bin: "docker", book, ...NO_LISTS });
	assert.deepEqual(tied, { rows: [], untied: 1, held: 0 }, "its host is nowhere in what is counted");
});

test("an address two jobs had: the time picks the one, both jobs' secrets are taken out, and the time between is nobody's", () => {
	const clock = { t: T0 };
	const book = makeRefusalBook({ now: () => clock.t });
	const first = openJob(book, { jobId: "first", secrets: ["alpha-tango-42-kilo"] });
	clock.t = T0 + 5_000;
	first.close();
	clock.t = T0 + 5_200;
	openJob(book, { jobId: "second", secrets: ["zulu-hotel-97-oscar"] });
	for (const [ms, id] of [[1_000, "first"], [5_000, "first"], [5_100, null], [5_200, null], [6_199, null], [6_200, "second"]]) assert.equal(whose(book, ms), id, `${ms}`);
	assert.equal(tieRefusals([parseRefusal(line("alphatango42kilo.example", { at: T0 + 7_000 }))], { bin: "docker", book, ...NO_LISTS }).rows[0].row.host, "[redacted].example");
	// Two known at once: nobody's, never the first one's.
	const { book: both } = bookBefore();
	for (const jobId of ["one", "other"]) openJob(both, { jobId });
	assert.equal(whose(both, 0), null);
	// Read late: the first job is forgotten, and its line is not the second's.
	clock.t = T0 + 5_000 + BOOK_KEEP_MS + 1;
	assert.equal(book.ranSince("docker", 0), true);
	assert.equal(whose(book, 1_000), null);
	assert.equal(whose(book, 7_000), "second");
});

test("the proxy's clock is held against this worker's at each read, as wide as the read took", () => {
	const clock = { t: T0 };
	const book = makeRefusalBook({ now: () => clock.t });
	const page = openJob(book, { jobId: "b" });
	clock.t = T0 + 30_000;
	page.close();
	// The proxy's machine runs an hour ahead, and the read took between 0 and 400 ms of this worker's time.
	const ahead = { at: T0 + 3_600_000 + 31_000, began: T0 + 31_000, ended: T0 + 31_400 };
	const at = (ms) => whose(book, 3_600_000 + ms, { clock: ahead });
	for (const [ms, id] of [[999, null], [1_000, "b"], [29_600, "b"], [29_601, null]]) assert.equal(at(ms), id, `${ms}`);
	assert.equal(whose(book, 5_000, { clock: ahead }), null);
	assert.equal(whose(book, 5_000, { clock: null }), null, "a clock was set: nothing can be compared");
});

test("this worker's clock set, or its machine asleep, starts every job's time again and forgets the ended ones", () => {
	for (const step of [-3_600_000, 3_600_000, 501]) {
		const clock = { t: T0, mono: 0 };
		const book = makeRefusalBook({ now: () => clock.t, mono: () => clock.mono });
		const pass = (ms) => ((clock.t += ms), (clock.mono += ms));
		openJob(book, { jobId: "ended", address: "10.77.3.9" }).close();
		openJob(book, { jobId: "b" });
		pass(10_000);
		const era = book.era();
		assert.equal(whose(book, 9_000), "b");
		clock.t += step;
		assert.notEqual(book.era(), era);
		const set = clock.t - T0;
		assert.deepEqual([whose(book, set - 1), whose(book, set + START_MARGIN_MS - 1), whose(book, set + START_MARGIN_MS)], [null, null, "b"], String(step));
		assert.deepEqual(book.of("docker", "10.77.3.9", { first: T0 + 1_500, last: T0 + 1_500 }), { had: [], entry: null });
		const after = book.era();
		pass(60_000);
		assert.equal(book.era(), after, "time that passes is no step");
	}
});

test("a host whose job's secrets are not at hand is counted and not kept", () => {
	const { book } = bookBefore();
	openJob(book, { secrets: () => { throw new Error("gone"); } });
	assert.equal(whose(book, 0), null);
	const { book: none } = bookBefore();
	openJob(none, { secrets: () => null });
	assert.equal(whose(none, 0), null);
});

// ── the reader ───────────────────────────────────────────────────────────────────────────────────────

function reading({ answer = { code: 0, stdout: read(line("new.example")) }, store = { record: async () => {} }, clock = { t: T0, mono: T0 }, mono = () => clock.t } = {}) {
	const logs = [];
	const calls = [];
	const state = { answer };
	const timers = { setInterval: (fn, ms) => ((timers.ms = ms), (timers.fn = fn), 1), clearInterval: () => (timers.cleared = true) };
	const book = makeRefusalBook({ now: () => clock.t, mono });
	const recorded = [];
	const reader = makeRefusalReader({ proxies: [{ bin: "docker", proxy: PROXY }], book, store: { record: async (r) => (recorded.push(r), store.record(r)) }, everyone: () => ({ allow: [], block: [] }), listsOf: () => ({ allow: [], block: [] }), run: async (_s, bin, args, _i, opts) => (calls.push([bin, args[0], opts, args.at(-1)]), typeof state.answer === "function" ? state.answer() : state.answer), log: (event, fields) => logs.push([event, fields]), now: () => clock.t, timers });
	return { reader, book, calls, logs, recorded, clock, state, timers };
}

test("the log is read every 10 seconds while jobs run and once after the last, never on an idle host", async () => {
	const h = reading();
	assert.equal(h.timers.ms, 10_000);
	await h.reader.tick();
	assert.equal(h.calls.length, 0, "no job has run");
	const page = openJob(h.book);
	h.clock.t += 10_000;
	h.state.answer = { code: 0, stdout: readAt({ at: T0 + 10_000 }, line("new.example", { at: T0 + 5_000 })) };
	await h.reader.tick();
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
	assert.deepEqual(h.calls[0].slice(0, 3), ["docker", "exec", { timeoutMs: 8_000, maxStdout: REFUSAL_READ_BYTES + 4096 }]);
	assert.equal(h.recorded[0].rows[0].row.host, "new.example");
	h.reader.stop();
	assert.equal(h.timers.cleared, true);
});

test("issue #1745: settle counts what was refused until now, also where a read that began before is still under way", async () => {
	let end;
	const h = reading({ answer: () => new Promise((resolve) => (end = resolve)) });
	openJob(h.book);
	h.clock.t += 10_000;
	const first = h.reader.tick();
	let settled = false;
	const done = h.reader.settle().then(() => (settled = true));
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual([h.calls.length, settled], [1, false], "it waits for the read that runs");
	end({ code: 0, stdout: readAt({ at: T0 + 10_000 }, "") });
	await first;
	for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual([h.calls.length, settled], [2, false], "and then asks once more, since that one began too early");
	end({ code: 0, stdout: readAt({ at: T0 + 10_000 }, line("new.example", { at: T0 + 9_000 })) });
	await done;
	assert.equal(h.recorded.at(-1).rows[0].row.host, "new.example");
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

test("a read confirms the last one that came whole, and never one that was cut short or did not answer", async () => {
	const h = reading();
	openJob(h.book);
	const confirms = () => /"\$i" = (\S+) \] && \[ (\d+) -ge/.exec(h.calls.at(-1)[3])?.slice(1) ?? null;
	await h.reader.tick();
	assert.equal(confirms(), null, "nothing read yet");
	h.state.answer = { code: null, stdout: readAt({ end: 9_000 }, line("a.example")) };
	await h.reader.tick();
	assert.deepEqual(confirms(), [ID, "4000"]);
	h.state.answer = { code: 0, stdout: readAt({ end: 9_000 }, line("a.example")).slice(0, -9) };
	await h.reader.tick();
	assert.deepEqual(confirms(), [ID, "4000"], "killed");
	h.state.answer = { code: 0, stdout: readAt({ end: 9_000 }, line("a.example")) };
	await h.reader.tick();
	assert.deepEqual(confirms(), [ID, "4000"], "cut short");
	await h.reader.tick();
	assert.deepEqual(confirms(), [ID, "9000"]);
});

test("a clock that was set makes a whole read nobody's: the proxy's since the read before, or this worker's during it", async () => {
	const clock = { t: T0, mono: T0 };
	const h = reading({ clock, mono: () => clock.mono });
	const pass = (ms) => ((clock.t += ms), (clock.mono += ms));
	openJob(h.book);
	pass(10_000);
	const lines = [line("new.example", { at: T0 + 5_000 })];
	const tick = async (answer) => {
		h.state.answer = answer;
		await h.reader.tick();
		const { rows, untied } = h.recorded.at(-1);
		return [rows.length, untied];
	};
	assert.deepEqual(await tick({ code: 0, stdout: readAt({ at: T0 + 10_000, before: 0 }, ...lines) }), [0, 1], "the first read of a log");
	assert.deepEqual(await tick({ code: 0, stdout: readAt({ at: T0 + 10_000, before: BOOT - 2_000 }, ...lines) }), [0, 1]);
	assert.deepEqual(await tick(() => ((clock.t += 700), { code: 0, stdout: readAt({ at: T0 + 10_000 }, ...lines) })), [0, 1]);
	pass(10_000);
	assert.deepEqual(await tick({ code: 0, stdout: readAt({ at: clock.t }, line("new.example", { at: clock.t - 5_000 })) }), [1, 0]);
});

test("a proxy with no log, a log that cannot be emptied, a skipped part and a store that fails are each said, with no host", async () => {
	const h = reading({ answer: { code: 0, stdout: NONE }, store: { record: async () => { throw new Error("secret.example"); } } });
	openJob(h.book);
	await h.reader.tick();
	h.state.answer = { code: 0, stdout: readAt({ skipped: 5, emptied: 0 }, "x") };
	await h.reader.tick();
	h.state.answer = { code: 0, stdout: read(line("new.example")) };
	await h.reader.tick();
	assert.deepEqual(h.logs, [["egress_refusals_not_recorded", { proxy: PROXY }], ["egress_refusals_not_emptied", { proxy: PROXY }], ["egress_refusals_skipped", { proxy: PROXY, bytes: 5 }], ["egress_refusals_unsaved", { proxy: PROXY }]]);
	assert.doesNotMatch(JSON.stringify(h.logs), /example/);
});

test("the run's page: its address from the grant, or asked beside the start where there was none", async () => {
	const book = makeRefusalBook({ now: () => T0 });
	const asked = [];
	const egress = makeJobEgress({ projects: () => [], triggerEgress: () => ({ ok: true, allow: [], mark: "b2".repeat(8) }), heldBy: async () => ({ held: true }), book, projectOf: () => "shop", run: async (_s, bin, args) => (asked.push([bin, args.at(-1)]), { code: 0, stdout: JSON.stringify({ [NETWORK]: { IPAddress: "10.77.1.9", IPPrefixLen: 24 } }) }) });
	const at = { bin: "docker", proxy: PROXY, network: NETWORK, job: JOB, secrets: () => [] };
	egress.opened({ ...at, jobId: "granted", addresses: [{ address: "10.77.5.9" }] });
	assert.deepEqual(asked, []);
	egress.opened({ ...at, jobId: "plain" });
	await new Promise((resolve) => setImmediate(resolve));
	assert.deepEqual(asked, [["docker", PROXY]]);
	const then = { first: T0 + START_MARGIN_MS, last: T0 + START_MARGIN_MS };
	assert.equal(book.of("docker", "10.77.1.9", then).entry.jobId, "plain");
	assert.equal(book.of("docker", "10.77.5.9", then).entry.jobId, "granted");
	assert.equal(book.of("docker", "10.77.5.9", then).entry.project, "shop");
	assert.equal(book.of("docker", "10.77.5.9", then).entry.mark, "b2".repeat(8), "the automation's mark as the job starts");
	const tied = tieRefusals([parseRefusal(line("new.example", { address: "10.77.5.9" }))].map((l) => ({ ...l, at: l.at + 60_000 })), { bin: "docker", book, everyone: { allow: [], block: [] }, clock: { at: T0, began: T0, ended: T0 } });
	assert.deepEqual(tied.rows.map(({ row }) => row.automation), [{ mark: "b2".repeat(8), type: "label", flow: "fix" }]);
});

test("issue #1843: a job of another agent reaches what that agent needs, that job alone, under every block; and what it reports about itself is refused and asked of nobody", () => {
	const HOSTS = ["daily-cloudcode-pa.googleapis.com", "oauth2.googleapis.com", "www.googleapis.com"], projects = (egress) => () => [{ id: "shop", members: ["github:acme/web"], egress }];
	const listsOf = (job, egress, automation = { ok: true, allow: ["own.example"] }, before) => makeJobEgress({ projects: projects(egress), triggerEgress: () => automation, heldBy: async () => ({ held: true }), book: null }).listsOf(job, before);
	const other = { ...JOB, repo: "acme/web", agent: "antigravity" };
	assert.deepEqual(listsOf(other, {}), { allow: [HOSTS[0], HOSTS[1], "own.example", HOSTS[2]], block: [], triggerAllow: ["own.example"] });
	for (const agent of [undefined, "pi", "nobody"]) assert.deepEqual(listsOf({ ...other, agent }, {}).allow, ["own.example"], String(agent));
	assert.deepEqual(listsOf(other, { block: [HOSTS[2]] }).block, [HOSTS[2]], "a block is handed on, and the proxy judges it first");
	// A file caught mid-edit takes nothing away, and the agent's own never become the automation's.
	assert.deepEqual(listsOf(other, {}, { ok: false }, { triggerAllow: ["kept.example"] }), { allow: [HOSTS[0], "kept.example", HOSTS[1], HOSTS[2]], block: [], triggerAllow: ["kept.example"] });
	const refused = (agent, everyone = { allow: [], block: [] }) => {
		const book = makeRefusalBook({ now: () => T0 });
		book.open({ bin: "docker", network: NETWORK, job: { ...JOB, ...(agent === undefined ? {} : { agent }) }, jobId: "one" }).at([{ address: "10.77.1.9" }]);
		return tieRefusals(["play.googleapis.com", "new.example"].map((host) => ({ ...parseRefusal(line(host)), at: T0 + 60_000 })), { bin: "docker", book, everyone, clock: { at: T0, began: T0, ended: T0 } }).rows.map(({ row }) => [row.host, row.reason]);
	};
	assert.deepEqual(refused("antigravity"), [["new.example", "unlisted"]]);
	assert.deepEqual(refused(undefined), [["play.googleapis.com", "unlisted"], ["new.example", "unlisted"]], "any other job is told");
	assert.deepEqual(refused("antigravity", { allow: [], block: ["play.googleapis.com"] }), [["play.googleapis.com", "blocked-everyone"], ["new.example", "unlisted"]], "a block that a person wrote is said as it is");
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
	assert.deepEqual([...redis.expires], [refusalKeyFor(T0 - day), refusalRunKeyFor("a"), refusalKeyFor(T0), refusalRunKeyFor("b/1")].map((key) => [key, 7 * 86_400]));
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

test("issue #1745: a run's own rows say how often it was refused each, at the pace its day counts, and one of before says that nobody counted", async () => {
	const redis = fakeRedis();
	const store = makeRefusalStore({ redis });
	const seen = (jobId, n) => Array.from({ length: n }, (_, i) => ({ row: rowOf("parcels.example"), jobId, at: T0 + i * 60_000, first: i === 0 }));
	await store.record({ rows: [...seen("a", 3), ...seen("b", 1), { row: rowOf("other.example"), jobId: "a", at: T0, first: true }], untied: 0, held: 0 }, T0);
	const back = await readRefusals(redis, { now: () => T0 });
	const of = async (run) => (await readRunRefusals(redis, run, back)).map((r) => [r.host, r.count]);
	assert.deepEqual([await of("a"), await of("b")], [[["parcels.example", 3], ["other.example", 1]], [["parcels.example", 1]]]);
	// What an earlier release left: when it was refused, and no count.
	await redis.hset(refusalRunKeyFor("old"), back.rows.find((r) => r.host === "other.example").id, String(T0));
	assert.deepEqual(await of("old"), [["other.example", null]]);
});

test("a row says which machines refused it, and a run's own page has that run's rows alone, a retried one's among them", async () => {
	const redis = fakeRedis();
	const at = (host) => makeRefusalStore({ redis, host });
	await at("mini1").record({ rows: [{ row: rowOf("new.example"), jobId: "a", at: T0, first: true }, { row: rowOf("other.example"), jobId: "b", at: T0, first: true }], untied: 3, held: 0 }, T0);
	await at("mini-2.lan").record({ rows: [{ row: rowOf("new.example"), jobId: "a", at: T0 + 60_000, first: false }], untied: 0, held: 0 }, T0);
	const back = await readRefusals(redis, { now: () => T0 });
	const row = (host) => back.rows.find((r) => r.host === host);
	assert.deepEqual([row("new.example").machines, row("other.example").machines], [["mini1", "mini-2.lan"], ["mini1"]]);
	assert.deepEqual((await readRunRefusals(redis, "a", back)).map((r) => [r.host, r.last]), [["new.example", T0 + 60_000]]);
	assert.deepEqual(await readRunRefusals(redis, "none", back), []);
	assert.match(refusalRunKeyFor("b/1:*"), /^egress:refused:run:b_1__$/, "a job id as every key writes it");
	// A row past the day's 500 is not listed, and leaves nothing under its run.
	const full = fakeRedis();
	await makeRefusalStore({ redis: full }).record({ rows: Array.from({ length: DAY_HOSTS_MAX + 1 }, (_, i) => ({ row: rowOf(`h${i}.example`), jobId: i === DAY_HOSTS_MAX ? "late" : "a", at: T0, first: true })), untied: 0, held: 0 }, T0);
	assert.equal(full.keys.has(refusalRunKeyFor("late")), false);
});

test("a proposal is a host no list allows that three runs of one automation were refused at, and never one with a part hidden", () => {
	const automation = { mark: "a1".repeat(8), type: "label", flow: "fix" };
	const of = (extra) => ({ ...rowOf("new.example"), automation, runs: 3, last: T0, hidden: false, ...extra });
	assert.deepEqual(refusalSuggestions([of()]), [{ host: "new.example", project: "shop", automation, runs: 3, last: T0 }]);
	assert.equal(refusalSuggestions([of({ automation: { id: "nightly", flow: "tidy" } })]).length, 1);
	assert.deepEqual(refusalSuggestions([of({ automation: { index: 3, type: "label", flow: "fix" } })]), [], "a place alone does not say which automation it was");
	for (const no of [{ runs: 2 }, { reason: "port" }, { reason: "blocked-project" }, { reason: "blocked-everyone" }, { reason: "proxy" }, { hidden: true }, { automation: null }]) assert.deepEqual(refusalSuggestions([of(no)]), [], JSON.stringify(no));
});

// ── what was reached (issue #1876) ────────────────────────────────────────────────────────────────────

const reached = (host, o = {}) => line(host, { status: "TCP_TUNNEL/200", ...o });

test("a line of the other log is a host that was reached, one that was not, or nothing (#1876)", () => {
	assert.deepEqual(parseReached(reached("parcels.example")), { at: T0, address: "10.77.1.9", method: "CONNECT", host: "parcels.example", port: 443 });
	assert.equal(parseReached(reached("parcels.example", { method: "GET", port: 80, status: "TCP_MISS/404" })).host, "parcels.example", "its own answer, whatever it was");
	for (const status of ["TCP_DENIED/403", "TCP_TUNNEL/503", "NONE_NONE/503", "TCP_TUNNEL/000", "TCP_MISS_ABORTED/000"]) assert.equal(parseReached(reached("gone.example", { status })), false, status);
	for (const bad of ["", "garbage", reached("a b"), `${reached("a.example")} more`, reached("a.example", { address: "evil" }), reached("a.example", { status: "hit/200" })]) assert.equal(parseReached(bad), null, bad);
	const read = parseRefusalRead(readAt({}, reached("a.example"), reached("b.example", { status: "TCP_DENIED/403" }), "junk"), parseReached);
	assert.deepEqual([read.lines.map((l) => l.host), read.unread], [["a.example"], 1]);
});

test("what a job with any site reached is its own, without its secrets, once a minute and a hundred hosts at most (#1876)", () => {
	const book = makeRefusalBook({ now: () => T0 - 60_000 });
	openJob(book);
	const tie = (...lines) => tieReached(lines.map(parseReached), { bin: "docker", book, clock: SAME });
	const got = tie(reached("parcels.example"), reached("parcels.example"), reached(`${SECRET}.evil.example`), reached("x.example", { address: "10.77.2.9" }));
	assert.deepEqual([got.rows.map((r) => [r.row.host, r.row.hidden === true, r.row.reason, r.row.project, r.first]), got.untied], [[["parcels.example", false, "any-site", "shop", true], ["[redacted].evil.example", true, "any-site", "shop", true]], 1]);
	assert.equal(tie(...Array.from({ length: JOB_HOSTS_MAX }, (_, i) => reached(`h${i}.example`))).held, 2);
	assert.deepEqual(tieReached([parseReached(reached("parcels.example"))], { bin: "docker", book, clock: null }).untied, 1);
});

test("the other log is read only while a job with any site runs or has just ended, from a path and keys of its own (#1876)", async () => {
	const clock = { t: T0 };
	const calls = [];
	const first = [];
	const book = makeRefusalBook({ now: () => clock.t, onAnySite: (bin) => first.push(bin) });
	const redis = fakeRedis();
	const answer = { text: readAt({ at: T0 + 20_000 }, reached("parcels.example", { at: T0 + 15_000 })) };
	const reader = makeRefusalReader({ proxies: [{ bin: "docker", proxy: PROXY }], book, store: makeRefusalStore({ redis, host: "mini1", keyFor: reachedKeyFor, runKeyFor: null }), everyone: () => ({ allow: [], block: [] }), run: async (_s, _b, args) => (calls.push(args.at(-1)), { code: 0, stdout: answer.text }), now: () => clock.t, timers: { setInterval: () => 1, clearInterval: () => {} }, kind: REACHED_KIND });
	const page = openJob(book);
	await reader.tick();
	assert.deepEqual([calls.length, first], [0, []], "its project has it off");
	page.anySite(true);
	page.anySite(true);
	assert.deepEqual(first, ["docker"], "told once, so that the log's first read comes before the job's first request");
	clock.t += 20_000;
	await reader.tick();
	assert.ok(calls[0].includes("f=/var/log/pi-egress/reached.log; p=/var/log/pi-egress/reached.log.read"));
	const back = await readRefusals(redis, { now: () => clock.t, keyFor: reachedKeyFor });
	assert.deepEqual(back.rows.map((r) => [r.host, r.reason, r.project, r.count, r.runs, r.machines, r.lastRun]), [["parcels.example", "any-site", "shop", 1, 1, ["mini1"], "j1"]]);
	assert.deepEqual([...redis.keys.keys()].filter((key) => !key.startsWith("egress:reached:")), [], "nothing among the refusals");
	page.anySite(false);
	page.close();
	clock.t += 10_000;
	await reader.tick();
	assert.equal(calls.length, 2, "a connection that closed with the job");
	clock.t += 120_000;
	await reader.tick();
	assert.equal(calls.length, 2);
});

test("a request refused while the job had any site is not one to allow; one from before it was turned on is (#1876)", () => {
	const clock = { t: T0 - 60_000 };
	const book = makeRefusalBook({ now: () => clock.t });
	const page = openJob(book);
	clock.t = T0 - 10_000;
	page.anySite(true);
	clock.t = T0;
	page.anySite(false);
	const why = (at) => tieRefusals([parseRefusal(line(`h${at - T0}.example`, { at }))], { bin: "docker", book, clock: SAME, everyone: {}, listsOf: () => ({ allow: [], block: [] }) }).rows[0].row.reason;
	assert.deepEqual([why(T0 - 20_000), why(T0 - 5_000), why(T0 + 1)], ["unlisted", "not-public", "unlisted"]);
});
