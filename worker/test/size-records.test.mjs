import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SIZING_FLOWS_MAX, SIZING_MTIME_DAYS, SIZING_RECORD_MAX_BYTES, readSizingRecords } from "../src/size-records.mjs";
import { SUGGEST_WINDOW_RUNS } from "../src/size-suggest.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The run records a size suggestion reads (issue #596, phase 3, DES-SIZE-SUGGESTIONS), shared by doctor and the admin:
// an mtime prefilter, a size cap per file, the newest 50 per project. The clock is injected (`nowMs`), and every file's
// mtime is set from it, never left at the wall clock's.

const NOW = Date.parse("2026-10-01T12:00:00.000Z");
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;

// a measured run: `resources` and `size` both present, as every record a suggestion can read carries
function rec({ i = 0, project = "web", ago = i + 1 } = {}) {
	return { jobId: `job-${project}-${i}`, project, endedAt: new Date(NOW - ago * MIN).toISOString(), resources: { memPeak: 1 }, size: { memMiB: 1024, cpuCenti: 100 } };
}
function writer(dir) {
	return (name, body, ageMs = 0) => {
		const p = join(dir, name);
		writeFileSync(p, body);
		const t = (NOW - ageMs) / 1000;
		utimesSync(p, t, t);
		return p;
	};
}

test("the bounds are the plan's: 256 KiB a file, the window plus a day of mtime", () => {
	assert.deepEqual([SIZING_RECORD_MAX_BYTES, SIZING_MTIME_DAYS, SUGGEST_WINDOW_RUNS], [256 * 1024, 31, 50]);
});

test("it reads the window's run records by mtime and skips junk; an absent directory holds none", () => {
	const dir = tempDir("pi-sizing-records-");
	const write = writer(dir);
	write("a.json", JSON.stringify(rec({ i: 1 })));
	write("b.json", JSON.stringify(rec({ i: 2 })), 31 * DAY); // exactly the window plus its day: read
	write("c.json", JSON.stringify(rec({ i: 3 })), 31 * DAY + 1); // a millisecond older: not even opened
	write("d.json", "{ not json");
	write("e.log", JSON.stringify(rec({ i: 5 }))); // a record's own log is never read, whatever it holds
	write("g.json", JSON.stringify({ ...rec({ i: 6 }), project: 7 })); // no string project: no suggestion could read it
	write("h.json", JSON.stringify({ ...rec({ i: 7 }), endedAt: "soon" }));
	mkdirSync(join(dir, "f.json"));
	const got = readSizingRecords(dir, { nowMs: NOW });
	assert.deepEqual([got.records.map((r) => r.jobId).sort(), got.skipped, got.unreachable], [["job-web-1", "job-web-2"], 0, null]);
	assert.deepEqual(readSizingRecords(join(dir, "nope"), { nowMs: NOW }), { records: [], skipped: 0, unreachable: null });
	// a path that is not a directory cannot be listed: unreachable, said
	assert.match(readSizingRecords(join(dir, "a.json"), { nowMs: NOW }).unreachable, /^logs dir unreadable \(ENOTDIR\)$/);
});

test("a file over 256 KiB is skipped and counted, never parsed; one at exactly the cap is read", () => {
	const dir = tempDir("pi-sizing-cap-");
	const write = writer(dir);
	const body = JSON.stringify(rec({ i: 1 }));
	const exact = body + " ".repeat(SIZING_RECORD_MAX_BYTES - Buffer.byteLength(body));
	write("exact.json", exact);
	write("over.json", `${exact} `);
	write("over2.json", `${exact}  `);
	const got = readSizingRecords(dir, { nowMs: NOW });
	assert.deepEqual([got.records.length, got.skipped], [1, 2]);
	// a file that grows between the stat and the read is skipped too
	const growing = { readdirSync: () => ["x.json"], statSync: () => ({ isFile: () => true, mtimeMs: NOW, size: 10 }), readFileSync: () => Buffer.alloc(SIZING_RECORD_MAX_BYTES + 1, 32) };
	assert.deepEqual(readSizingRecords("/logs", { nowMs: NOW, fs: growing }), { records: [], skipped: 1, unreachable: null });
	// the size is judged from the stat, before the file is opened; and only a regular file is opened at all
	const opened = [];
	const fake = (st) => ({ readdirSync: () => ["x.json"], statSync: () => ({ isFile: () => true, mtimeMs: NOW, size: 10, ...st }), readFileSync: (p) => (opened.push(p), Buffer.from(JSON.stringify(rec()))) });
	assert.deepEqual([readSizingRecords("/logs", { nowMs: NOW, fs: fake({ size: SIZING_RECORD_MAX_BYTES + 1 }) }).skipped, opened.length], [1, 0]);
	assert.deepEqual([readSizingRecords("/logs", { nowMs: NOW, fs: fake({ isFile: () => false }) }).records.length, opened.length], [0, 0]);
	assert.deepEqual([readSizingRecords("/logs", { nowMs: NOW, fs: fake({}) }).records.length, opened.length], [1, 1]);
	// an old file over the cap is neither opened nor counted
	write("old.json", `${exact} `, 40 * DAY);
	assert.equal(readSizingRecords(dir, { nowMs: NOW }).skipped, 2);
});

test("only the newest 50 per project are kept, by endedAt", () => {
	const dir = tempDir("pi-sizing-newest-");
	const write = writer(dir);
	for (let i = 0; i < 60; i++) write(`w${i}.json`, JSON.stringify(rec({ i, project: "web" })));
	for (let i = 0; i < 3; i++) write(`a${i}.json`, JSON.stringify(rec({ i, project: "api" })));
	const got = readSizingRecords(dir, { nowMs: NOW }).records;
	const web = got.filter((r) => r.project === "web").map((r) => Number(r.jobId.split("-").at(-1))).sort((a, b) => a - b);
	assert.deepEqual(web, Array.from({ length: 50 }, (_, i) => i), "the 50 that ended last");
	assert.equal(got.filter((r) => r.project === "api").length, 3);
});

test("a record with no measurements never counts toward the 50: refusals cannot crowd out the evidence", () => {
	const dir = tempDir("pi-sizing-refused-");
	const write = writer(dir);
	// twelve older measured runs, then fifty newer refusals (no container started, so no `resources`)
	for (let i = 0; i < 12; i++) write(`m${i}.json`, JSON.stringify(rec({ i, project: "web", ago: 100 + i })));
	for (let i = 0; i < 50; i++) {
		const { resources, ...refused } = rec({ i: 100 + i, project: "web", ago: i + 1 });
		write(`r${i}.json`, JSON.stringify({ ...refused, reason: "budget-exceeded" }));
	}
	const got = readSizingRecords(dir, { nowMs: NOW }).records;
	assert.deepEqual(got.map((r) => Number(r.jobId.split("-").at(-1))).sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i));
	// each half of the pair is needed, and each must be an object: a null, an array or a number is no measurement
	const one = (r) => readSizingRecords("/logs", { nowMs: NOW, fs: { readdirSync: () => ["x.json"], statSync: () => ({ isFile: () => true, mtimeMs: NOW, size: 10 }), readFileSync: () => Buffer.from(JSON.stringify(r)) } }).records.length;
	assert.deepEqual([one(rec()), one({ ...rec(), size: undefined }), one({ ...rec(), resources: null }), one({ ...rec(), resources: [] }), one({ ...rec(), size: 5 })], [1, 0, 0, 0, 0]);
});

test("a record from a newer pi-dispatch is skipped and counted on its core, before its measurements are looked at (#761)", () => {
	const dir = tempDir("pi-sizing-newer-");
	const write = writer(dir);
	write("a.json", JSON.stringify(rec({ i: 1 })));
	write("b.json", JSON.stringify({ ...rec({ i: 2 }), v: 1 }));
	write("c.json", JSON.stringify({ ...rec({ i: 3 }), v: 2 }));
	write("d.json", JSON.stringify({ ...rec({ i: 4 }), v: 2, resources: "a shape this build does not know", size: null }));
	write("e.json", JSON.stringify({ ...rec({ i: 5 }), v: 2, project: null })); // no project: no suggestion would read it
	const got = readSizingRecords(dir, { nowMs: NOW });
	assert.deepEqual([got.records.map((r) => r.jobId).sort(), got.newerSkipped, got.skipped], [["job-web-1", "job-web-2"], 2, 0]);
	assert.equal(Object.hasOwn(readSizingRecords(join(dir, "nope"), { nowMs: NOW }), "newerSkipped"), false, "absent when there is none");
});

test("the newest 50 are kept for the project's own size and for each flow apart, so a busy sized trigger crowds out neither (#1610)", () => {
	const dir = tempDir("pi-sizing-flows-");
	const write = writer(dir);
	const put = (n, from, flow, source) => { for (let i = 0; i < n; i++) write(`${flow}-${i}.json`, JSON.stringify({ ...rec({ i: from + i }), jobId: `${flow}-${i}`, flow, size: { memMiB: 1024, cpuCenti: 100, source } })); };
	put(70, 0, "review", "trigger");
	put(60, 100, "plan", "project");
	put(5, 200, "build", "trigger");
	const kept = readSizingRecords(dir, { nowMs: NOW }).records;
	const count = (flow) => kept.filter((r) => r.flow === flow).length;
	assert.deepEqual([count("review"), count("plan"), count("build")], [SUGGEST_WINDOW_RUNS, SUGGEST_WINDOW_RUNS, 5]);
	assert.equal(kept.find((r) => r.flow === "review").jobId, "review-0", "newest first");
	assert.equal(kept.some((r) => r.jobId === "review-50"), false);
	// The project's own fifty may span flows, each past its own fifty or not: nothing is kept twice.
	assert.equal(new Set(kept.map((r) => r.jobId)).size, kept.length);
	// A command's runs have no flow, so only the project's own fifty keep them: seventy sized runs newer than they are take none of it.
	const commands = tempDir("pi-sizing-commands-");
	const writeCommand = writer(commands);
	for (let i = 0; i < 80; i++) writeCommand(`${i}.json`, JSON.stringify({ ...rec({ i }), flow: i < 70 ? "review" : null, size: { memMiB: 1024, cpuCenti: 100, source: i < 70 ? "trigger" : "project" } }));
	assert.equal(readSizingRecords(commands, { nowMs: NOW }).records.filter((r) => r.flow === null).length, 10);
	assert.equal(SIZING_FLOWS_MAX, 64);
	const many = tempDir("pi-sizing-many-flows-");
	const writeMany = writer(many);
	for (let i = 0; i < 70; i++) writeMany(`${i}.json`, JSON.stringify({ ...rec({ i }), flow: `f${i}`, size: { memMiB: 1024, cpuCenti: 100, source: "trigger" } }));
	assert.equal(readSizingRecords(many, { nowMs: NOW }).records.length, SIZING_FLOWS_MAX, "the flows that ran last");
});
