import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import {
	RESIDENT_AUDIT_EVENTS,
	RESIDENT_LOG_CAP_BYTES,
	RESIDENT_LOG_LINES_SHOWN,
	RESIDENT_LOG_TAIL_BYTES,
	RESIDENT_SEGMENT_REASONS,
	currentResidentSegment,
	listResidentLogs,
	listResidentSegments,
	readResidentLogTail,
	makeResidentAudit,
	makeResidentAuditReaper,
	makeResidentRecords,
	makeResidentRecordsReaper,
	parseResidentSegmentRecord,
	readResidentAuditRows,
	residentAuditDir,
	residentLogPath,
	residentRecordPath,
	residentSegmentRecord,
} from "../src/resident-records.mjs";

// A resident's records on its host (issue #1136, INT-RUN-HISTORY-FILE-CONTRACT "Resident segments"): one record per
// segment, numbered per host and never repeated, written by tmp and rename at 0600 in a 0700 folder; the audit file by
// O_APPEND at 0600; and both reapers on the log retention.

const T0 = Date.parse("2026-11-29T12:00:00.000Z");
const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const opened = { name: "triage", venue: "local", image: IMAGE, restarts: 0, credentials: [] };
const mode = (path) => fs.statSync(path).mode & 0o777;

test("the paths: records and logs beside each other under residents/, the audit below it, from an admitted name only (#1136)", () => {
	assert.equal(residentRecordPath("/l", "triage", 3), "/l/residents/triage.s3.json");
	assert.equal(residentLogPath("/l", "triage", 3), "/l/residents/triage.s3.log");
	assert.equal(residentAuditDir("/l"), "/l/residents/audit");
	for (const [name, segment] of [["../x", 1], ["pi-x", 1], ["triage", 0], ["triage", 1.5]]) assert.throws(() => residentRecordPath("/l", name, segment), TypeError, `${name} ${segment}`);
});

test("open numbers a resident's segments from 1, one above the highest record, and close rewrites once by rename, 0600 in a 0700 folder (#1136)", () => {
	const logsDir = tempDir("resident-records-");
	let t = T0;
	const records = makeResidentRecords({ logsDir, host: "mini2", now: () => t });
	const first = records.open(opened);
	assert.equal(first.segment, 1);
	assert.deepEqual(first.record, { v: 1, name: "triage", segment: 1, host: "mini2", venue: "local", image: IMAGE, startedAt: "2026-11-29T12:00:00.000Z", stoppedAt: null, reason: null, restarts: 0, exitAuth: null, hold: null, credentials: [] });
	assert.equal(mode(join(logsDir, "residents")), 0o700);
	assert.equal(mode(first.path), 0o600);
	assert.deepEqual(parseResidentSegmentRecord(fs.readFileSync(first.path, "utf8")), first.record);
	t += 60_000;
	const closed = records.close("triage", 1, { reason: "restart", exitAuth: "verified", restarts: 1 });
	assert.deepEqual([closed.stoppedAt, closed.reason, closed.exitAuth, closed.restarts], ["2026-11-29T12:01:00.000Z", "restart", "verified", 1]);
	assert.deepEqual(records.read("triage", 1), closed);
	assert.equal(mode(first.path), 0o600);
	assert.equal(records.open(opened).segment, 2);
	assert.equal(records.open({ ...opened, name: "labeler" }).segment, 1, "numbered per resident");
	assert.deepEqual(listResidentSegments(logsDir, "triage"), [1, 2]);
	assert.equal(currentResidentSegment(logsDir, "triage"), 2);
	assert.equal(currentResidentSegment(logsDir, "sweeper"), null);
	assert.deepEqual(fs.readdirSync(join(logsDir, "residents")).filter((n) => n.endsWith(".tmp")), [], "no tmp left behind");
	assert.equal(records.close("triage", 9, { reason: "crashed" }), null, "a record this host never wrote is not invented");
	// The hold, once the spend build carries one, is held to its shape too.
	const held = records.close("triage", 2, { reason: "segment-end", hold: { day: "2026-11-29", seq: 2, reservedMicros: 4_000_000, settledMicros: 1_000_000, basis: "per-call", state: "settled" } });
	assert.deepEqual(held.hold, { day: "2026-11-29", seq: 2, reservedMicros: 4_000_000, settledMicros: 1_000_000, basis: "per-call", state: "settled" });
});

test("discard removes only a record this host opened that is still open: a start given up before its container leaves none, and its number is free again (#1136)", () => {
	const logsDir = tempDir("resident-records-");
	const records = makeResidentRecords({ logsDir, host: "mini2", now: () => T0 });
	const first = records.open(opened);
	records.close("triage", first.segment, { reason: "restart", exitAuth: "verified" });
	const given = records.open(opened);
	assert.equal(records.discard("triage", given.segment), true);
	assert.equal(records.read("triage", given.segment), null);
	assert.equal(currentResidentSegment(logsDir, "triage"), first.segment);
	assert.equal(records.open(opened).segment, given.segment, "no container carried that number, so it is taken again");
	assert.equal(records.discard("triage", first.segment), false, "a closed record stays");
	assert.ok(records.read("triage", first.segment) !== null);
	const other = makeResidentRecords({ logsDir, host: "mini3", now: () => T0 });
	assert.equal(other.discard("triage", given.segment), false, "another host's record stays");
	assert.equal(records.discard("triage", 99), false);
});

test("a number another writer took first is skipped, never shared, and a later open still goes above the highest (#1136)", () => {
	const logsDir = tempDir("resident-records-race-");
	const records = makeResidentRecords({ logsDir, host: "mini2", now: () => T0 });
	records.open(opened);
	// A second writer lands segment 2 between this writer's read of the folder and its link.
	let raced = false;
	const racing = { ...fs, linkSync(from, to) {
		if (!raced && to.endsWith("triage.s2.json")) {
			raced = true;
			fs.writeFileSync(to, "{}\n", { mode: 0o600 });
		}
		return fs.linkSync(from, to);
	} };
	const other = makeResidentRecords({ logsDir, host: "mini2", fs: racing, now: () => T0 });
	assert.equal(other.open(opened).segment, 3);
	assert.equal(fs.readFileSync(residentRecordPath(logsDir, "triage", 2), "utf8"), "{}\n", "the other writer's record is not overwritten");
	assert.equal(records.open(opened).segment, 4);
});

test("a record holds ids, times, counts and closed words only: every field is checked, both ways (#1136)", () => {
	const base = { name: "triage", segment: 1, host: "mini2", venue: "local", image: IMAGE, startedAt: "2026-11-29T12:00:00.000Z" };
	assert.equal(residentSegmentRecord(base).v, 1);
	for (const [over, why] of [[{ venue: "openshell" }, /venue/], [{ image: "ghcr.io/acme/triage:1" }, /digest/], [{ startedAt: "today" }, /startedAt/], [{ stoppedAt: "2026-11-29T12:01:00.000Z" }, /together/], [{ reason: "lease-lost", stoppedAt: "2026-11-29T12:01:00.000Z" }, /reason/], [{ exitAuth: "signed" }, /exitAuth/], [{ credentials: ["sk-live xyz"] }, /names only/], [{ hold: { day: "2026-11-29", seq: 1, reservedMicros: 1, state: "spent" } }, /hold/], [{ host: "a b" }, /host/]]) {
		assert.throws(() => residentSegmentRecord({ ...base, ...over }), why, JSON.stringify(over));
	}
	assert.ok(!RESIDENT_SEGMENT_REASONS.includes("lease-lost"), "a lost lease is not a record reason: the next holder records crashed");
	assert.equal(parseResidentSegmentRecord('{"v":2}'), null);
	assert.equal(parseResidentSegmentRecord("{"), null);
});

test("the audit file: one O_APPEND line per row in the UTC month's file, 0600 in 0700, closed fields only, and a failure throws (#1136)", () => {
	const logsDir = tempDir("resident-audit-");
	let t = Date.parse("2026-11-30T23:59:59.999Z");
	const audit = makeResidentAudit({ logsDir, host: "mini2", now: () => t });
	assert.deepEqual(audit.append({ event: "pause", name: "triage", by: "cli@mini2", kind: "person" }), { at: "2026-11-30T23:59:59.999Z", host: "mini2", event: "pause", name: "triage", by: "cli@mini2", kind: "person" });
	t += 1;
	audit.append({ event: "start", name: "triage", segment: 4, generation: 2 });
	const dir = residentAuditDir(logsDir);
	assert.deepEqual(fs.readdirSync(dir).sort(), ["2026-11.jsonl", "2026-12.jsonl"], "the month of the row, in UTC");
	assert.equal(mode(dir), 0o700);
	assert.equal(mode(join(dir, "2026-11.jsonl")), 0o600);
	assert.deepEqual(JSON.parse(fs.readFileSync(join(dir, "2026-12.jsonl"), "utf8")), { at: "2026-12-01T00:00:00.000Z", host: "mini2", event: "start", name: "triage", segment: 4, generation: 2 });
	const appends = [];
	const recording = { ...fs, appendFileSync: (path, text, options) => { appends.push(options); return fs.appendFileSync(path, text, options); } };
	makeResidentAudit({ logsDir, host: "mini2", fs: recording, now: () => t }).append({ event: "resume", name: "triage", by: "cli@mini2" });
	assert.deepEqual(appends, [{ flag: "a", mode: 0o600 }], "one append with the a flag per row");
	for (const [row, why] of [[{ event: "deleted", name: "triage" }, /event/], [{ event: "stop", name: "pi-x" }, /resident name/], [{ event: "stop", name: "triage", path: "/srv" }, /holds no path/], [{ event: "stop", name: "triage", reason: "Some Text" }, /closed word/], [{ event: "stop", name: "triage", by: "a\nb" }, /short name/], [{ event: "stop", name: "triage", segment: 0 }, /whole number/]]) {
		assert.throws(() => audit.append(row), why, JSON.stringify(row));
	}
	const full = { ...fs, appendFileSync: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } };
	assert.throws(() => makeResidentAudit({ logsDir, host: "mini2", fs: full, now: () => t }).append({ event: "start", name: "triage" }), (error) => error.code === "ENOSPC");
	for (const event of ["start", "stop", "pause", "resume", "egress-reattached", "egress-lost", "renewal", "withdrawal"]) assert.ok(RESIDENT_AUDIT_EVENTS.includes(event), event);
	assert.throws(() => makeResidentAudit({ logsDir, host: "a:b", now: () => t }), /worker name/);
});

test("the records reaper: past the retention goes, each resident's newest record and log stay, other names are never touched (#1136)", async () => {
	const logsDir = tempDir("resident-reap-");
	const records = makeResidentRecords({ logsDir, host: "mini2", now: () => T0 });
	for (let n = 0; n < 3; n++) records.open(opened);
	records.open({ ...opened, name: "labeler" });
	const dir = join(logsDir, "residents");
	for (const n of [1, 2, 3]) fs.writeFileSync(residentLogPath(logsDir, "triage", n), "out\n");
	fs.writeFileSync(join(dir, "notes.txt"), "mine\n");
	const old = (T0 - 40 * 86_400_000) / 1000;
	for (const name of fs.readdirSync(dir)) if (name !== "audit") fs.utimesSync(join(dir, name), old, old);
	const lines = [];
	await makeResidentRecordsReaper({ logsDir, retentionDays: 30, now: () => T0, log: (event, fields) => lines.push([event, fields]) })();
	assert.deepEqual(fs.readdirSync(dir).sort(), ["labeler.s1.json", "notes.txt", "triage.s3.json", "triage.s3.log"]);
	assert.equal(lines.filter(([event]) => event === "reaped_resident_record").length, 4);
	assert.equal(records.open(opened).segment, 4, "the count goes on above the kept record");
	await makeResidentRecordsReaper({ logsDir, retentionDays: 0, now: () => T0 + 1e12 })();
	assert.ok(fs.readdirSync(dir).includes("triage.s4.json"), "0 keeps everything");
	await makeResidentRecordsReaper({ logsDir: join(logsDir, "absent"), retentionDays: 30 })();
});

test("the audit reaper: month files past the retention go, others stay, and nothing else is touched (#1136)", async () => {
	const logsDir = tempDir("resident-audit-reap-");
	const audit = makeResidentAudit({ logsDir, host: "mini2", now: () => T0 });
	audit.append({ event: "start", name: "triage" });
	const dir = residentAuditDir(logsDir);
	fs.writeFileSync(join(dir, "2026-09.jsonl"), "{}\n");
	fs.writeFileSync(join(dir, "keep.txt"), "mine\n");
	const old = (T0 - 40 * 86_400_000) / 1000;
	for (const name of ["2026-09.jsonl", "keep.txt"]) fs.utimesSync(join(dir, name), old, old);
	await makeResidentAuditReaper({ logsDir, retentionDays: 30, now: () => T0 })();
	assert.deepEqual(fs.readdirSync(dir).sort(), ["2026-11.jsonl", "keep.txt"]);
});

test("the console's read of one resident's audit rows: newest first across this month and the last, held to append's rules, bounded, no link followed (#1136)", () => {
	const logs = tempDir("resident-audit-read-");
	const dec = Date.parse("2026-12-01T08:00:00.000Z");
	let clock = T0;
	const audit = makeResidentAudit({ logsDir: logs, host: "mini2", now: () => clock });
	audit.append({ event: "pause", name: "triage", by: "ops", kind: "person" });
	clock = T0 + 60_000;
	audit.append({ event: "start", name: "labeler", by: "mini2", segment: 3 });
	clock = dec;
	audit.append({ event: "resume", name: "triage", by: "ops", kind: "person" });
	clock = dec + 1000;
	audit.append({ event: "start", name: "triage", by: "mini2", segment: 7, generation: 4 });
	// A hand-written line that is no row, and one with a field the writer never writes, are left out.
	fs.appendFileSync(join(residentAuditDir(logs), "2026-12.jsonl"), `not json\n${JSON.stringify({ at: new Date(dec).toISOString(), host: "mini2", event: "start", name: "triage", path: "/srv" })}\n`);
	const read = readResidentAuditRows(logs, "triage", { now: () => dec + 5000 });
	assert.deepEqual(read.rows.map((r) => [r.event, r.at]), [["start", new Date(dec + 1000).toISOString()], ["resume", new Date(dec).toISOString()], ["pause", new Date(T0).toISOString()]], "newest first, November's row after December's, labeler's left out");
	assert.deepEqual(read.rows[0], { at: new Date(dec + 1000).toISOString(), host: "mini2", event: "start", name: "triage", by: "mini2", segment: 7, generation: 4 });
	assert.equal(readResidentAuditRows(logs, "triage", { limit: 1, now: () => dec }).rows.length, 1, "the limit holds");
	assert.deepEqual(readResidentAuditRows(logs, "nobody", { now: () => dec }), { rows: [] });
	assert.deepEqual(readResidentAuditRows(tempDir("resident-audit-none-"), "triage", { now: () => dec }), { rows: [], absent: true }, "no audit folder on this host: no rows, and not found");
	const quiet = tempDir("resident-audit-quiet-");
	fs.mkdirSync(residentAuditDir(quiet), { recursive: true });
	assert.deepEqual(readResidentAuditRows(quiet, "triage", { now: () => dec }), { rows: [] }, "a folder with no month file this month or last: found, no row");
	// A month file that is a link is never read through.
	const linked = tempDir("resident-audit-link-");
	fs.mkdirSync(residentAuditDir(linked), { recursive: true });
	fs.symlinkSync(join(residentAuditDir(logs), "2026-12.jsonl"), join(residentAuditDir(linked), "2026-12.jsonl"));
	const refused = readResidentAuditRows(linked, "triage", { now: () => dec });
	assert.equal(refused.rows, null);
	assert.equal(typeof refused.unreadable, "string");
	assert.throws(() => readResidentAuditRows(logs, "pi-x", { now: () => dec }), /not a resident name/);
});

test("issue #1266: a message's and an item read's rows, with peer, message, digest and item and never a text, read back; an unknown field still drops a row", () => {
	const logs = tempDir("resident-audit-messages-");
	const at = Date.parse("2026-12-09T10:00:00.000Z");
	const audit = makeResidentAudit({ logsDir: logs, host: "mini2", now: () => at });
	const id = "0123456789abcdef0123456789abcdef";
	const digest = "a".repeat(64);
	const rows = [
		{ event: "message-sent", name: "triage", by: "mini2", kind: "resident", peer: "labeler", message: id, digest },
		{ event: "message-replied", name: "triage", by: "mini2", kind: "person", peer: "ops.rob", message: id, digest },
		{ event: "message-delivered", name: "triage", by: "mini2", kind: "person", peer: "ops.rob", message: id, digest, segment: 3 },
		{ event: "message-refused", name: "triage", by: "mini2", kind: "resident", peer: "labeler", message: id, digest, reason: "not-declared" },
		{ event: "item-read", name: "triage", by: "mini2", item: "github:acme/app#140" },
		{ event: "item-read-refused", name: "triage", by: "mini2", item: "gitlab:acme/group/app!12", reason: "not-read" },
	];
	for (const row of rows) assert.deepEqual(audit.append(row), { at: new Date(at).toISOString(), host: "mini2", ...row });
	for (const event of ["message-sent", "message-replied", "message-delivered", "message-refused", "item-read", "item-read-refused"]) assert.ok(RESIDENT_AUDIT_EVENTS.includes(event), event);
	// Written in the one order, `by` to `generation` as before, then peer, message, digest and item.
	const lines = fs.readFileSync(join(residentAuditDir(logs), "2026-12.jsonl"), "utf8").trim().split("\n");
	assert.equal(lines[2], `{"at":"2026-12-09T10:00:00.000Z","host":"mini2","event":"message-delivered","name":"triage","by":"mini2","kind":"person","segment":3,"peer":"ops.rob","message":"${id}","digest":"${digest}"}`);
	const read = readResidentAuditRows(logs, "triage", { now: () => at });
	assert.deepEqual(read.rows, rows.map((row) => ({ at: new Date(at).toISOString(), host: "mini2", ...row })).reverse(), "every new row reads back, newest first");
	// Each new field is held to its rule by the writer, which never writes a text.
	for (const [row, why] of [
		[{ event: "message-sent", name: "triage", text: "hello" }, /holds no text/],
		[{ event: "message-sent", name: "triage", peer: "Ops Rob" }, /peer must be/],
		[{ event: "message-sent", name: "triage", message: "x".repeat(32) }, /message must be a message id/],
		[{ event: "message-sent", name: "triage", digest: "abc" }, /digest must be a sha256/],
		[{ event: "item-read", name: "triage", item: "github:acme/app" }, /item must be an item's reference/],
		[{ event: "item-read", name: "triage", item: "https://github.com/acme/app/issues/1" }, /item must be/],
	]) assert.throws(() => audit.append(row), why, JSON.stringify(row));
	// The reader holds a line to the same rules: a field the writer never writes, or a new field outside its rule, drops it.
	const file = join(residentAuditDir(logs), "2026-12.jsonl");
	const stamp = new Date(at + 1000).toISOString();
	fs.appendFileSync(file, `${JSON.stringify({ at: stamp, host: "mini2", event: "message-sent", name: "triage", peer: "labeler", text: "hello" })}\n`);
	fs.appendFileSync(file, `${JSON.stringify({ at: stamp, host: "mini2", event: "message-sent", name: "triage", digest: "not a digest" })}\n`);
	fs.appendFileSync(file, `${JSON.stringify({ at: stamp, host: "mini2", event: "item-read", name: "triage", item: "github:acme/app#0" })}\n`);
	assert.equal(readResidentAuditRows(logs, "triage", { now: () => at }).rows.length, rows.length, "none of the three reads back");
});

test("issue #1359: a resident's segment logs on this host, newest first with their sizes, and the end of one: never past a link, its first partial line dropped where the read starts inside it", () => {
	const logs = tempDir("resident-logs-");
	assert.deepEqual(listResidentLogs(logs, "triage"), [], "no folder yet: none");
	fs.mkdirSync(join(logs, "residents"), { recursive: true });
	fs.writeFileSync(residentLogPath(logs, "triage", 41), "a\nb\nc\n");
	fs.writeFileSync(residentLogPath(logs, "triage", 42), "now\n");
	fs.writeFileSync(residentLogPath(logs, "labeler", 9), "another's\n");
	fs.writeFileSync(join(logs, "residents", "triage.s42.json"), "{}");
	// A link where a log belongs is never followed: left out of the list, and refused by the reader.
	fs.symlinkSync("/etc/hosts", residentLogPath(logs, "triage", 43));
	assert.deepEqual(listResidentLogs(logs, "triage"), [{ segment: 42, size: 4 }, { segment: 41, size: 6 }]);
	assert.deepEqual(readResidentLogTail(logs, "triage", 41, { lines: 2 }), { lines: ["b", "c"], size: 6, cut: false });
	assert.throws(() => readResidentLogTail(logs, "triage", 43), (error) => ["ELOOP", "EMLINK", "ENOTFILE"].includes(error.code));
	assert.equal(readResidentLogTail(logs, "triage", 44), null, "not there: none");
	assert.throws(() => listResidentLogs(logs, "pi-x"), TypeError);
	// Past its last 256 KiB only the tail is read, from a whole line on.
	const long = `${"x".repeat(RESIDENT_LOG_TAIL_BYTES)}\nlast one\n`;
	fs.writeFileSync(residentLogPath(logs, "triage", 45), long);
	const tail = readResidentLogTail(logs, "triage", 45);
	assert.deepEqual([tail.lines, tail.cut, tail.size], [["last one"], true, Buffer.byteLength(long)]);
	// One line of 600 KiB: the window holds no newline, so no partial line of its whole size is handed on.
	fs.writeFileSync(residentLogPath(logs, "triage", 46), "y".repeat(600 * 1024));
	assert.deepEqual(readResidentLogTail(logs, "triage", 46), { lines: [], size: 600 * 1024, cut: true });
	fs.writeFileSync(residentLogPath(logs, "triage", 47), `${"z".repeat(600 * 1024)}\n`);
	assert.deepEqual(readResidentLogTail(logs, "triage", 47).lines, [], "its one newline the last byte: still no line");
	assert.equal(RESIDENT_LOG_LINES_SHOWN, 100);
	assert.equal(RESIDENT_LOG_CAP_BYTES, 16 * 1024 * 1024);
});

test("issue #1359: a FIFO where a segment's log or a month's audit file belongs is refused at once, never waited on", async () => {
	const { execFileSync, spawnSync } = await import("node:child_process");
	const logs = tempDir("resident-logs-fifo-");
	fs.mkdirSync(join(logs, "residents"), { recursive: true });
	execFileSync("mkfifo", [residentLogPath(logs, "triage", 50)]);
	const audit = join(logs, "residents", "audit");
	fs.mkdirSync(audit, { recursive: true });
	const month = new Date(Date.UTC(2026, 9, 8)).toISOString().slice(0, 7);
	execFileSync("mkfifo", [join(audit, `${month}.jsonl`)]);
	// In a child with a deadline: a blocking open would hang this whole file, where the child's timeout says so.
	const records = new URL("../src/resident-records.mjs", import.meta.url).href;
	const script = `const m = await import(${JSON.stringify(records)}); let tail; try { m.readResidentLogTail(${JSON.stringify(logs)}, "triage", 50); tail = "read"; } catch (e) { tail = e.code; } const rows = m.readResidentAuditRows(${JSON.stringify(logs)}, "triage", { now: () => Date.UTC(2026, 9, 8, 12) }); console.log(JSON.stringify({ tail, audit: rows.unreadable ?? "read" }));`;
	const run = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 10_000 });
	assert.equal(run.error?.code ?? null, null, "it answered before its deadline");
	assert.equal(run.status, 0, run.stderr);
	assert.deepEqual(JSON.parse(run.stdout), { tail: "ENOTFILE", audit: "ENOTFILE" });
});
