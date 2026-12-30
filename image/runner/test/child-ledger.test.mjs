import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { renameSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import {
	CHILD_LEDGER_MAX_BYTES,
	CHILD_LEDGER_MAX_FILES,
	CHILD_LEDGER_MAX_ROWS,
	CHILD_LEDGER_NAME,
	CHILD_LEDGER_ROWS,
	CHILD_FLOOR_COUNTERS,
	childLedger,
	createPolicyGuard,
	createUsageMeter,
	externalFor,
	foldChildLedgers,
	inflightFor,
	ledgerInflight,
	parseChildLedger,
	spentFile,
	USAGE_ID_PATTERN,
	writeChildLedger,
} from "../src/usage-meter.mjs";
import { MAX_ALLOWED_MODELS, MODEL_REF_PATTERN } from "../../../worker/src/model-ref.mjs";
import { PIDS_CEILING } from "../../../worker/src/job-size.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #500: the child ledger file and the parent's fold over it (foldChildLedgers, DES-USAGE-METER-VIA-API-PROVIDER-
 * REGISTRY). Fakes force metadata collisions; real directories exercise atomic rewrites, FIFOs and symlinks.
 */

const NAME_A = "101.0123456789abcdef.json";
const NAME_B = "202.fedcba9876543210.json";

/** A ledger row with the ten numerics, zero unless given. */
// `notional` (issue #1098, ledger version 4): the part of its cost the child's own subscription admission let through.
const row = (provider, model, fields = {}) => ({ provider, model, calls: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 0, cost: 0, unpriced: 0, providerBilled: 0, notional: 0, ...fields });

/** A well-formed ledger whose rows partition its totals: `calls` settled calls of `each` tokens on one model. */
function ledger({ calls = 1, each = 10, cost = 0.5, unresolved = 0, state = "running", metered = true, extra = {} } = {}) {
	const rows = calls === 0 ? [] : [row("anthropic", "claude-x", { calls, input: calls * each, total: calls * each, cost: calls * cost })];
	return {
		v: 5,
		state,
		metered,
		totals: { input: calls * each, output: 0, total: calls * each, cost: calls * cost, calls: calls + unresolved, unresolved, unpriced: 0, sessions: 1 },
		rows,
		spentMicros: calls * cost * 1e6,
		inflightMicros: unresolved * 1000,
		costRefused: 0,
		modelRefused: 0,
		boundExceeded: 0,
		costUnanswered: 0,
		costUnreported: 0,
		longContext: 0,
		costUnjudged: 0,
		...extra,
	};
}

/**
 * An in-memory directory with the five fs calls the fold makes. `files` maps a name to its content (a string, or
 * `{ kind: "fifo" }`, or `{ vanish: true }` for a file listed but gone at open). Every open is recorded, so a test can
 * prove a file is never read again.
 */
function fakeFs(files, { listError = null, sameStats = false } = {}) {
	const opened = [];
	const lstats = [];
	const reads = [];
	const fds = new Map();
	const statOf = (name, entry) => {
		const isFile = typeof entry === "string" || Buffer.isBuffer(entry);
		return { isFile: () => isFile, ino: 1n, size: BigInt(isFile ? Buffer.byteLength(entry) : 0), mtimeNs: 0n, ctimeNs: sameStats ? 0n : `${name}:${isFile ? Buffer.from(entry).toString("base64") : "x"}` };
	};
	let next = 3;
	return {
		files,
		opened,
		reads,
		constants: { O_RDONLY: 0, O_NOFOLLOW: 0x100, O_NONBLOCK: 0x4 },
		readdirSync(dir) {
			if (listError) throw Object.assign(new Error(dir), { code: listError });
			return Object.keys(files);
		},
		openSync(path) {
			const name = path.split("/").at(-1);
			opened.push(name);
			const entry = files[name];
			if (entry === undefined || entry?.vanish) throw Object.assign(new Error("gone"), { code: "ENOENT" });
			if (entry?.kind === "symlink") throw Object.assign(new Error("loop"), { code: "ELOOP" });
			const fd = next++;
			fds.set(fd, { name, entry, offset: 0 });
			return fd;
		},
		// Bigint stats, as the fold asks for. The content stands in for the change time, so a rewrite is a new
		// signature and an untouched file is the same one; `stats` counts the lstat calls.
		lstatSync(path) {
			const name = path.split("/").at(-1);
			lstats.push(name);
			const entry = files[name];
			if (entry === undefined || entry?.vanish) throw Object.assign(new Error("gone"), { code: "ENOENT" });
			return statOf(name, entry);
		},
		lstats,
		fstatSync(fd) {
			const { name, entry } = fds.get(fd);
			return statOf(name, entry);
		},
		readSync(fd, buffer, offset, length) {
			const handle = fds.get(fd);
			const bytes = Buffer.from(handle.entry);
			reads.push(length);
			const n = bytes.copy(buffer, offset, handle.offset, Math.min(bytes.length, handle.offset + length));
			handle.offset += n;
			return n;
		},
		closeSync(fd) {
			fds.delete(fd);
		},
	};
}

const json = (value) => JSON.stringify(value);
const fold = (fs, prev = null) => foldChildLedgers({ dir: "/run/meter", fs, prev });

test("USAGE_ID_PATTERN is a copy of the worker's id rule, character for character", () => {
	// The worker refuses a whole usage block for one row it refuses, so the fold must admit exactly what it admits.
	assert.equal(USAGE_ID_PATTERN.source, MODEL_REF_PATTERN.source);
	assert.equal(USAGE_ID_PATTERN.flags, MODEL_REF_PATTERN.flags);
});

test("the ledger name is <pid>.<nonce>.json; STOP, SPENT and a rename's temporary file are not ledgers", () => {
	assert.ok(CHILD_LEDGER_NAME.test(NAME_A));
	for (const name of ["STOP", "SPENT", `${NAME_A}.tmp`, "0.0123456789abcdef.json", "12.0123456789ABCDEF.json", "12.0123.json", "x.0123456789abcdef.json"]) {
		assert.equal(CHILD_LEDGER_NAME.test(name), false, name);
	}
});

test("parseChildLedger accepts a well-formed ledger, ids checked lowercased as the worker does", () => {
	const parsed = parseChildLedger(json(ledger({ calls: 2, unresolved: 1, extra: { rows: [row("Anthropic", "Claude-X", { calls: 2, input: 20, total: 20, cost: 1 })] } })));
	assert.deepEqual([parsed.state, parsed.metered, parsed.totals.calls, parsed.totals.unresolved, parsed.inflightMicros], ["running", true, 3, 1, 1000]);
	assert.deepEqual([...parsed.rows.keys()], ["Anthropic\u0000Claude-X"]);
	const modelless = parseChildLedger(json(ledger({ calls: 1, extra: { rows: [row(null, null, { calls: 1, input: 10, total: 10, cost: 0.5 })] } })));
	assert.deepEqual([...modelless.rows.keys()], [""], "both ids null is the model-less row");
	assert.equal(parseChildLedger(json({ ...ledger(), future: "ignored" })).state, "running", "an unknown key is never read");
});

test("parseChildLedger refuses the whole file for any one bad part", () => {
	const good = ledger({ calls: 2 });
	const bad = {
		"not json": "{",
		"an array": "[]",
		"v 1 (before the floor counters)": json({ ...good, v: 1 }),
		"v 2 (before costUnreported, issue #571)": json({ ...good, v: 2 }),
		"v 3 (before each row's notional mark, issue #1098)": json({ ...good, v: 3 }),
		"v 4 (before each row's notional counts, issue #1058)": json({ ...good, v: 4 }),
		"v 6": json({ ...good, v: 6 }),
		"a notional mark above its row's cost": json({ ...good, rows: good.rows.map((r) => ({ ...r, notional: r.cost * 2 })) }),
		"a notional mark as a string": json({ ...good, rows: good.rows.map((r) => ({ ...r, notional: "0.1" })) }),
		"a floor counter missing": json({ ...good, costUnanswered: undefined }),
		"costUnreported missing": json({ ...good, costUnreported: undefined }),
		"an unknown state": json({ ...good, state: "stopped" }),
		"metered as a string": json({ ...good, metered: "true" }),
		"no totals": json({ ...good, totals: undefined }),
		"a total missing": json({ ...good, totals: { ...good.totals, sessions: undefined } }),
		"a string number": json({ ...good, totals: { ...good.totals, input: "20" } }),
		"a negative amount": json({ ...good, totals: { ...good.totals, cost: -1 } }),
		"a fractional count": json({ ...good, totals: { ...good.totals, sessions: 1.5 } }),
		"an infinite amount": json(good).replace('"output":0', '"output":1e999'),
		"more unresolved than calls": json({ ...good, totals: { ...good.totals, unresolved: 3 } }),
		"a guard counter missing": json({ ...good, modelRefused: undefined }),
		"a negative guard counter": json({ ...good, spentMicros: -5 }),
		"rows not an array": json({ ...good, rows: {} }),
		"an id the worker refuses": json({ ...good, rows: [{ ...good.rows[0], model: "has space" }] }),
		"one id null": json({ ...good, rows: [{ ...good.rows[0], model: null }] }),
		// A bad row that carries nothing: dropping it alone would leave a file that still partitions, so only the
		// whole-file rule refuses it.
		"an empty row with a refused id": json({ ...good, rows: [...good.rows, row("has space", "m")] }),
		"an empty row with one id null": json({ ...good, rows: [...good.rows, row("p", null)] }),
		"a row number missing": json({ ...good, rows: [{ ...good.rows[0], reasoning: undefined }] }),
		"rows that sum to less than the totals": json({ ...good, rows: [{ ...good.rows[0], total: 1 }] }),
		"rows with calls the totals do not have": json({ ...good, rows: [{ ...good.rows[0], calls: 3 }] }),
		"too many rows": json({ ...good, rows: Array.from({ length: CHILD_LEDGER_MAX_ROWS + 1 }, () => row(null, null)) }),
	};
	for (const [why, text] of Object.entries(bad)) assert.equal(parseChildLedger(text), null, why);
	assert.ok(parseChildLedger(json({ ...good, rows: [...good.rows, ...Array.from({ length: CHILD_LEDGER_MAX_ROWS - 1 }, () => row(null, null))] })), "exactly the cap is fine");
});

test("the fold sums good files, merges their rows by pair, and puts the model-less row last", () => {
	const a = ledger({ calls: 2 });
	a.rows.push(row(null, null, { calls: 1, input: 5, total: 5 }));
	a.totals = { ...a.totals, input: 25, total: 25, calls: 3 };
	const fs = fakeFs({ [NAME_A]: json(a), [NAME_B]: json(ledger({ calls: 1, each: 7, cost: 0.25 })), STOP: "cost-cap", "notes.txt": "x" });
	const result = fold(fs);
	assert.deepEqual([result.processes, result.unmetered, result.missing], [2, 0, false]);
	assert.deepEqual(result.totals, { input: 32, output: 0, total: 32, cost: 1.25, calls: 4, unresolved: 0, unpriced: 0, sessions: 2 });
	assert.deepEqual(result.rows.map((r) => [r.provider, r.model, r.calls, r.total]), [["anthropic", "claude-x", 3, 27], [null, null, 1, 5]]);
	assert.deepEqual([result.spentMicros, result.inflightMicros], [1_250_000, 0]);
	assert.deepEqual(fs.opened.sort(), [NAME_A, NAME_B], "only ledger names are opened");
	assert.deepEqual([result.files.get(NAME_A).pid, result.files.get(NAME_A).state], [101, "running"]);
});

test("the high-water mark: growth replaces it; unresolved and in-flight may fall", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger({ calls: 1, unresolved: 1 })) });
	const first = fold(fs);
	assert.deepEqual([first.totals.calls, first.totals.unresolved, first.inflightMicros], [2, 1, 1000]);
	fs.files[NAME_A] = json(ledger({ calls: 2, state: "done" }));
	const second = fold(fs, first);
	assert.deepEqual([second.totals.total, second.totals.unresolved, second.inflightMicros, second.unmetered], [20, 0, 0, 0]);
	assert.equal(second.files.get(NAME_A).state, "done");
	assert.equal(first.files.get(NAME_A).high.totals.total, 10, "prev is never mutated");
});

test("a shrink counts once as unmetered, keeps the mark it reached, and the file is never read again", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger({ calls: 3 })) });
	const first = fold(fs);
	fs.files[NAME_A] = json(ledger({ calls: 1 }));
	const second = fold(fs, first);
	assert.deepEqual([second.unmetered, second.totals.total, second.files.get(NAME_A).why], [1, 30, "shrank"]);
	fs.files[NAME_A] = json(ledger({ calls: 9 }));
	fs.opened.length = 0;
	const third = fold(fs, second);
	assert.deepEqual([third.unmetered, third.totals.total, fs.opened], [1, 30, []], "once, frozen, unread");
});

test("a floor counter that falls is a shrink: the mark keeps it, so a child cannot take back a floor (issues #500, #571)", () => {
	assert.deepEqual(CHILD_FLOOR_COUNTERS, ["boundExceeded", "costUnanswered", "costUnreported", "longContext", "costUnjudged"]);
	for (const key of CHILD_FLOOR_COUNTERS) {
		const fs = fakeFs({ [NAME_A]: json(ledger({ calls: 1, extra: { [key]: 1 } })) });
		const first = fold(fs);
		assert.equal(first[key], 1, key);
		fs.files[NAME_A] = json(ledger({ calls: 2 }));
		const second = fold(fs, first);
		assert.deepEqual([second.unmetered, second.files.get(NAME_A).why, second[key]], [1, "shrank", 1], key);
	}
});

test("a row that shrinks or disappears is a shrink, even when the totals grew", () => {
	const two = ledger({ calls: 1 });
	two.rows.push(row("openai", "gpt-x", { calls: 1, input: 4, total: 4 }));
	two.totals = { ...two.totals, input: 14, total: 14, calls: 2 };
	const fs = fakeFs({ [NAME_A]: json(two) });
	const first = fold(fs);
	const moved = ledger({ calls: 2, each: 9 });
	moved.rows[0] = { ...moved.rows[0], cost: 1 };
	fs.files[NAME_A] = json(moved);
	const second = fold(fs, first);
	assert.deepEqual([second.unmetered, second.files.get(NAME_A).why, second.totals.total], [1, "shrank", 14]);
});

test("a vanished file counts once as unmetered and keeps its mark, unresolved included", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger({ calls: 1, unresolved: 1 })), [NAME_B]: json(ledger()) });
	const first = fold(fs);
	delete fs.files[NAME_A];
	const second = fold(fs, first);
	assert.deepEqual([second.unmetered, second.files.get(NAME_A).why, second.totals.unresolved, second.processes], [1, "vanished", 1, 2], "a child killed mid-call leaves its call unresolved");
	const third = fold(fs, second);
	assert.equal(third.unmetered, 1, "counted once");
	fs.files[NAME_A] = json(ledger({ calls: 5 }));
	assert.equal(fold(fs, third).totals.total, 20, "a file that comes back is not trusted again");
});

test("a file gone between the listing and the open: vanished if known, unseen if new", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger()) });
	const first = fold(fs);
	fs.files[NAME_A] = { vanish: true };
	fs.files[NAME_B] = { vanish: true };
	const second = fold(fs, first);
	assert.deepEqual([second.processes, second.unmetered, second.files.has(NAME_B)], [1, 1, false]);
});

test("a bad file is never partly trusted: it counts as unmetered and contributes nothing it had not already reached", () => {
	const half = json(ledger({ calls: 4 })).replace('"sessions":1', '"sessions":"1"');
	const fs = fakeFs({ [NAME_A]: half, [NAME_B]: json(ledger({ calls: 2, metered: false })) });
	const result = fold(fs);
	assert.deepEqual([result.unmetered, result.totals.total, result.totals.calls, result.rows, result.spentMicros], [2, 0, 0, [], 0], "valid-looking totals and rows in a bad file are not read");
	assert.deepEqual([result.files.get(NAME_A).why, result.files.get(NAME_B).why], ["malformed", "unmetered"]);

	const good = fakeFs({ [NAME_A]: json(ledger({ calls: 1 })) });
	const first = fold(good);
	good.files[NAME_A] = json(ledger({ calls: 5, metered: false }));
	const second = fold(good, first);
	assert.deepEqual([second.unmetered, second.totals.total], [1, 10], "good then metered:false keeps the good mark, not the new numbers");
});

test("size, kind and encoding: over 64 KiB, a non-regular file, a symlink and invalid UTF-8 are malformed", () => {
	// Valid JSON then whitespace past the cap: JSON.parse accepts trailing whitespace, so only the size rule refuses it.
	const big = `${json(ledger())}${" ".repeat(CHILD_LEDGER_MAX_BYTES)}`;
	const names = ["1.0000000000000001.json", "2.0000000000000002.json", "3.0000000000000003.json", "4.0000000000000004.json"];
	const fs = fakeFs({ [names[0]]: big, [names[1]]: { kind: "fifo" }, [names[2]]: { kind: "symlink" }, [names[3]]: Buffer.from([0x7b, 0xff, 0x7d]) });
	const result = fold(fs);
	assert.deepEqual([result.processes, result.unmetered], [4, 4]);
	for (const name of names) assert.equal(result.files.get(name).why, "malformed", name);
});

test("a directory that cannot be listed is reported, and every file it held is then vanished", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger()) });
	const first = fold(fs);
	const second = foldChildLedgers({ dir: "/run/meter", fs: fakeFs({}, { listError: "ENOENT" }), prev: first });
	assert.deepEqual([second.missing, second.unmetered, second.totals.total], [true, 1, 10]);
	assert.deepEqual(foldChildLedgers({ dir: "/run/meter", fs: fakeFs({}, { listError: "EACCES" }) }).processes, 0);
});

test("a child meter's own ledger round-trips through the fold, and the parent's snapshot partitions the total", async () => {
	const child = createUsageMeter({ maxTokens: null, rootSessionId: "c" });
	const settle = (u) => ({ result: () => Promise.resolve({ usage: u }) });
	child.observe(settle({ input: 5, output: 1, totalTokens: 6, cost: { total: 0.1 } }), { sessionId: "c", provider: "anthropic", modelId: "claude-x" });
	child.observe(settle({ input: 2, totalTokens: 2 }), { sessionId: "c" });
	child.observe({ result: () => new Promise(() => {}) }, { sessionId: "c", provider: "anthropic", modelId: "claude-x" });
	await new Promise((resolve) => setImmediate(resolve));
	const { metered, rootTotal, otherTotal, looseTotal, ...totals } = child.snapshot();
	const text = json({ v: 5, state: "running", metered, totals, rows: child.rows(), spentMicros: 0, inflightMicros: 0, costRefused: 0, modelRefused: 0, boundExceeded: 0, costUnanswered: 0, costUnreported: 0, longContext: 0, costUnjudged: 0 });
	const result = fold(fakeFs({ [NAME_A]: text }));
	assert.equal(result.unmetered, 0, "the meter's own snapshot and rows() make a ledger the fold accepts");
	const parent = createUsageMeter({ maxTokens: null, rootSessionId: "p" });
	parent.observe(settle({ input: 40, totalTokens: 40 }), { sessionId: "p", provider: "anthropic", modelId: "claude-x" });
	await new Promise((resolve) => setImmediate(resolve));
	parent.setChildren(result);
	const snap = parent.snapshot();
	assert.deepEqual([snap.total, snap.calls, snap.unresolved, snap.childTotal], [48, 4, 1, 8]);
	assert.equal(snap.rootTotal + snap.otherTotal + snap.looseTotal + snap.childTotal, snap.total);
	assert.equal(parent.usageSnapshot().models.reduce((sum, r) => sum + r.total, 0), snap.total);
});

test("a child writing CHILD_LEDGER_ROWS worst-case rows stays under the 64 KiB read cap, with every row marked and with the 16 a model list allows (#1058)", () => {
	const id = (prefix, i) => `${prefix}${String(i).padStart(3, "0")}`.padEnd(64, "x");
	const longest = 1.2345678901234567e300;
	const most = Number.MAX_SAFE_INTEGER;
	// `marked` rows carry the three notional marks (issues #1098 and #1058), each at its longest; a child marks only rows
	// of its admitted models, at most the model list's MAX_ALLOWED_MODELS.
	const row = (i, marked) => ({
		provider: id("p", i),
		model: id("m", i),
		calls: most,
		input: longest,
		output: longest,
		cacheRead: longest,
		cacheWrite: longest,
		cacheWrite1h: longest,
		reasoning: longest,
		total: longest,
		cost: longest,
		unpriced: most,
		providerBilled: most,
		...(marked ? { notional: longest, unpricedNotional: most, costUnreportedNotional: most } : {}),
	});
	// Measure the actual writer too: its revision prefix consumes room under the same read cap.
	const dir = tempDir("pi-dispatch-ledger-size-");
	const measure = (text) => {
		writeChildLedger({ dir, name: NAME_A, text });
		return statSync(join(dir, NAME_A)).size;
	};
	// Every top-level field too, issue #985's optional ones at their longest (the longest refusal rule, four numbers).
	const bytes = (rows, marked) => measure(json({ v: 5, state: "running", metered: true, totals: { input: longest, output: longest, total: longest, cost: longest, calls: most, unresolved: most, unpriced: most, sessions: most }, rows: Array.from({ length: rows }, (_, i) => row(i, i < marked)), spentMicros: most, inflightMicros: most, costRefused: most, modelRefused: most, boundExceeded: most, costUnanswered: most, costUnreported: most, longContext: most, costUnjudged: most, waiting: most, waited: most, liftedMicros: most, refusedWhy: "final-payload", costRefusal: { spentMicros: most, inflightMicros: most, externalMicros: most, boundMicros: most } }));
	assert.equal(MAX_ALLOWED_MODELS, 16);
	// The figures CHILD_LEDGER_ROWS's comment and the specs state.
	assert.equal(bytes(CHILD_LEDGER_ROWS, CHILD_LEDGER_ROWS), 63_981, "every row marked: still read");
	assert.ok(bytes(CHILD_LEDGER_ROWS, CHILD_LEDGER_ROWS) <= CHILD_LEDGER_MAX_BYTES);
	assert.equal(bytes(CHILD_LEDGER_ROWS, MAX_ALLOWED_MODELS), 54_489, "the rows a model list allows marked");
	assert.ok(bytes(CHILD_LEDGER_ROWS, MAX_ALLOWED_MODELS) <= CHILD_LEDGER_MAX_BYTES - 8192, "with 8 KiB to spare");
	// The rejected 120-row size, now including the revision prefix.
	assert.deepEqual([bytes(120, MAX_ALLOWED_MODELS), bytes(120, 120)], [64_849, 76_601]);
	assert.ok(bytes(120, 120) > CHILD_LEDGER_MAX_BYTES);
	assert.ok(CHILD_LEDGER_ROWS <= CHILD_LEDGER_MAX_ROWS);
});

test("on a real directory: a FIFO does not hang the fold, a symlink is not followed, a real ledger is read", { skip: process.platform === "win32" }, () => {
	const dir = tempDir("pi-dispatch-ledger-");
	writeFileSync(join(dir, NAME_A), json(ledger({ calls: 2 })));
	writeFileSync(join(dir, "target.json"), json(ledger({ calls: 50 })));
	symlinkSync(join(dir, "target.json"), join(dir, NAME_B));
	const fifo = "303.00000000000000ff.json";
	execFileSync("mkfifo", [join(dir, fifo)]);
	const result = foldChildLedgers({ dir });
	assert.deepEqual([result.processes, result.unmetered, result.totals.total], [3, 2, 20]);
	assert.deepEqual([result.files.get(NAME_B).why, result.files.get(fifo).why], ["malformed", "malformed"]);
});

// ── Review fixes: bounded numbers, ASCII ids, the file cap, skipped reads, SPENT, the writer ──────────────────────

/** A ledger whose rows are given and whose totals are their sums (the adversarial review's shape). */
function forged({ rows, calls, unresolved = 0 }) {
	const t = { input: 0, output: 0, total: 0, cost: 0 };
	for (const r of rows) for (const k of Object.keys(t)) t[k] += r[k];
	const settled = rows.reduce((sum, r) => sum + r.calls, 0);
	return { v: 5, state: "running", metered: true, totals: { ...t, calls: calls ?? settled + unresolved, unresolved, unpriced: 0, sessions: 1 }, rows, spentMicros: 0, inflightMicros: 0, costRefused: 0, modelRefused: 0, boundExceeded: 0, costUnanswered: 0, costUnreported: 0, longContext: 0, costUnjudged: 0 };
}
const FORGED_A = "900.aaaaaaaaaaaaaaaa.json";
const FORGED_B = "901.bbbbbbbbbbbbbbbb.json";

test("parseChildLedger refuses any amount above MAX_SAFE_INTEGER, and a fractional count", () => {
	const M = Number.MAX_SAFE_INTEGER;
	assert.ok(parseChildLedger(json(forged({ rows: [row("p", "m", { calls: 1, input: M, total: M, cost: M })] }))), "MAX_SAFE_INTEGER itself is carried");
	assert.equal(parseChildLedger(json(forged({ rows: [row("p", "m", { calls: 1, input: 1e308, total: 1e308, cost: 1 })] }))), null);
	assert.equal(parseChildLedger(json(forged({ rows: [row("p", "m", { calls: 1, input: 1, total: 1, cost: M + 2 })] }))), null);
	assert.equal(parseChildLedger(json({ ...ledger(), costRefused: 0.5 })), null);
	assert.equal(parseChildLedger(json({ ...ledger(), spentMicros: M + 2 })), null);
});

test("two forged ledgers whose sum would overflow cannot erase a real child's spend or dodge the cap", () => {
	const dir = tempDir("pi-dispatch-ledger-");
	writeFileSync(join(dir, NAME_A), json(forged({ rows: [row("anthropic", "claude-x", { calls: 1, input: 1000, total: 1000, cost: 2 })] })));
	writeFileSync(join(dir, FORGED_A), json(forged({ rows: [row("forged", "a", { calls: 1, input: 1e308, total: 1e308, cost: 1e308 })] })));
	writeFileSync(join(dir, FORGED_B), json(forged({ rows: [row("forged", "b", { calls: 1, input: 1e308, total: 1e308, cost: 1e308 })] })));
	const result = foldChildLedgers({ dir });
	assert.deepEqual([result.unmetered, result.totals.total, result.totals.cost], [2, 1000, 2], "the forged files are malformed, so unmetered: a floor");
	let stopped = null;
	const meter = createUsageMeter({ maxTokens: 500, onStop: (reason) => (stopped = reason) });
	meter.setChildren(result);
	assert.deepEqual([meter.snapshot().total, meter.snapshot().cost, stopped], [1000, 2, "token_budget"]);
});

test("one forged ledger at MAX_SAFE_INTEGER calls cannot hide a real child's unresolved call or its usage block", () => {
	const dir = tempDir("pi-dispatch-ledger-");
	const M = Number.MAX_SAFE_INTEGER;
	writeFileSync(join(dir, NAME_A), json(forged({ rows: [row("anthropic", "claude-x", { calls: 1, input: 10, total: 10, cost: 1 })], unresolved: 1 })));
	writeFileSync(join(dir, FORGED_A), json(forged({ rows: [], calls: M, unresolved: M })));
	const meter = createUsageMeter({});
	meter.setChildren(foldChildLedgers({ dir }));
	const snap = meter.snapshot();
	assert.ok(snap.unresolved >= 1 && snap.calls >= 2, `unresolved ${snap.unresolved}, calls ${snap.calls}: saturated, never zeroed`);
	assert.notEqual(meter.usageSnapshot(), null, "the child's call keeps the usage block");
});

test("two forged rows on one pair cannot put Infinity (JSON null) into the usage block", () => {
	const dir = tempDir("pi-dispatch-ledger-");
	writeFileSync(join(dir, FORGED_A), json(forged({ rows: [row("forged", "a", { calls: 1, input: 1e308, total: 1e308, cost: 1 })] })));
	writeFileSync(join(dir, FORGED_B), json(forged({ rows: [row("forged", "a", { calls: 1, input: 1e308, total: 1e308, cost: 1 })] })));
	const meter = createUsageMeter({});
	meter.setChildren(foldChildLedgers({ dir }));
	const line = JSON.stringify(meter.usageSnapshot() ?? {});
	assert.ok(!/:null[,}]/.test(line.replace('"piAi":null', "")), line.slice(0, 200));
});

test("a row id must be printable ASCII before the worker's rule: U+212A KELVIN SIGN lowercases to k and is refused", () => {
	const kelvin = String.fromCharCode(0x212a);
	assert.equal(`${kelvin}imi`.toLowerCase(), "kimi", "the premise: it passes the rule after lowercasing");
	const text = (model) => json(forged({ rows: [row("p", model, { calls: 1, input: 1, total: 1 })] }));
	assert.ok(parseChildLedger(text("kimi")));
	assert.equal(parseChildLedger(text(`${kelvin}imi`)), null);
	assert.equal(parseChildLedger(text("k\u00e9mi")), null);
});

test("at most CHILD_LEDGER_MAX_FILES names are tracked; the rest count as unmetered without being opened", () => {
	assert.equal(CHILD_LEDGER_MAX_FILES, PIDS_CEILING, "issue #1739: every child the largest job can have alive");
	const files = {};
	const total = CHILD_LEDGER_MAX_FILES + 88;
	for (let i = 0; i < total; i += 1) files[`${i + 1}.${i.toString(16).padStart(16, "0")}.json`] = json(ledger());
	const fs = fakeFs(files);
	const first = fold(fs);
	assert.equal(fs.opened.length, CHILD_LEDGER_MAX_FILES, "only the tracked names are opened");
	assert.deepEqual([first.files.size, first.flooded, first.unmetered, first.processes], [CHILD_LEDGER_MAX_FILES, 88, 88, total]);
	assert.equal(first.totals.total, CHILD_LEDGER_MAX_FILES * 10);
	delete fs.files[Object.keys(files).sort().at(-1)]; // one past the cap: names are taken in their order
	const second = fold(fs, first);
	assert.deepEqual([second.flooded, second.unmetered], [88, 88], "a high-water mark: fewer extra names later does not undo the count");
});

test("matching metadata and revision cost only a prefix read; same-tick rewrites are read, done or not", () => {
	const stamped = (calls, revision, state = "running") => json({ revision: revision.toString(16).padStart(16, "0"), ...ledger({ calls, state, cost: 1 }) });
	const fs = fakeFs({ [NAME_A]: stamped(1, 1), [NAME_B]: stamped(1, 2, "done") }, { sameStats: true });
	const first = fold(fs);
	fs.reads.length = 0;
	const second = fold(fs, first);
	assert.deepEqual(fs.reads, [31, 31], "unchanged: only the fixed-size prefix, no full reads");
	assert.equal(second.totals.total, 20);
	fs.opened.length = 0;
	fs.files[NAME_A] = stamped(2, 3);
	fs.files[NAME_B] = stamped(3, 4, "done");
	assert.equal(fs.files[NAME_A].length, stamped(1, 1).length, "same size as well as the same inode and timestamps");
	assert.equal(fs.files[NAME_B].length, stamped(1, 2, "done").length);
	const third = fold(fs, second);
	assert.deepEqual([third.totals.total, fs.opened.sort()], [50, [NAME_A, NAME_B]], "identical stats cannot hide a new revision");
	delete fs.files[NAME_B];
	assert.equal(fold(fs, third).files.get(NAME_B).why, "vanished");
});

test("a legacy ledger with colliding metadata is read whole again", () => {
	const fs = fakeFs({ [NAME_A]: json(ledger({ calls: 1, cost: 1 })) }, { sameStats: true });
	const first = fold(fs);
	fs.files[NAME_A] = json(ledger({ calls: 2, cost: 1 }));
	assert.equal(fold(fs, first).totals.total, 20);
});

test("a forged done with unchanged numbers cannot freeze a live child's ledger (real directory)", () => {
	const dir = tempDir("pi-dispatch-ledger-");
	const put = (value) => {
		writeFileSync(join(dir, "tmp.write"), json(value));
		renameSync(join(dir, "tmp.write"), join(dir, NAME_A));
	};
	const spend = (tokens, cost) => forged({ rows: [row("anthropic", "claude-x", { calls: 1, input: tokens, total: tokens, cost })] });
	put(spend(100, 1));
	let result = foldChildLedgers({ dir });
	put({ ...spend(100, 1), state: "done" });
	result = foldChildLedgers({ dir, prev: result });
	assert.equal(result.files.get(NAME_A).state, "done", "the premise: the forgery is a good file");
	put(spend(10_000, 50));
	result = foldChildLedgers({ dir, prev: result });
	let stopped = null;
	const meter = createUsageMeter({ maxTokens: 5000, onStop: (reason) => (stopped = reason) });
	meter.setChildren(result);
	assert.deepEqual([meter.snapshot().total, meter.snapshot().cost, stopped], [10_000, 50, "token_budget"], "the child's later write is read");
});

test("SPENT: the parent's spend plus each ledger's spent and in-flight, and a child's external spend excludes its own", () => {
	const fs = fakeFs({ [NAME_A]: json({ ...ledger({ calls: 1, cost: 0.0001 }), spentMicros: 300, inflightMicros: 50 }), [NAME_B]: json({ ...ledger({ calls: 1, cost: 0.0001 }), spentMicros: 1000, inflightMicros: 0 }) });
	const spent = spentFile(fold(fs), 2000);
	assert.deepEqual(spent, { v: 1, total: 3350, byLedger: { [NAME_A]: 350, [NAME_B]: 1000 }, inflight: 50, inflightByLedger: { [NAME_A]: 50 } });
	const read = JSON.parse(JSON.stringify(spent));
	assert.equal(externalFor(read, NAME_A), 3000, "the rest of the job, not counting itself twice");
	assert.equal(externalFor(read, NAME_B), 2350);
	assert.equal(externalFor(read, "999.0000000000000000.json"), 3350, "a child the parent has not folded yet carries no part");
	// A ledger whose metered cost is above its guard's spend (a child whose spawner dropped its cost cap: no guard, so
	// spentMicros 0) is charged its cost (issue #500 part E's review).
	const unguarded = spentFile(fold(fakeFs({ [NAME_A]: json({ ...ledger({ calls: 1, cost: 0.004 }), spentMicros: 0, inflightMicros: 7 }) })), 0);
	assert.deepEqual(unguarded, { v: 1, total: 4007, byLedger: { [NAME_A]: 4007 }, inflight: 7, inflightByLedger: { [NAME_A]: 7 } });
	for (const bad of [null, [], { v: 2, total: 1, byLedger: {} }, { v: 1, total: -1, byLedger: {} }, { v: 1, total: 1.5, byLedger: {} }, { v: 1, total: 5, byLedger: [] }, { v: 1, total: 5, byLedger: { [NAME_A]: 9 } }, { v: 1, total: 5, byLedger: { [NAME_A]: "1" } }]) {
		assert.equal(externalFor(bad, NAME_A), Infinity, JSON.stringify(bad));
	}
	assert.equal(spentFile({ files: new Map() }, Infinity).total, Number.MAX_SAFE_INTEGER, "saturates, never 0");
	const fractional = JSON.parse(JSON.stringify(spentFile(fold(fs), 1999.25)));
	assert.equal(fractional.total, 3350, "a fractional parent spend rounds up to a whole micro-dollar");
	assert.equal(externalFor(fractional, NAME_A), 3000, "so the writer never emits a file its own reader refuses");
});

test("SPENT's in-flight part (issue #985): the parent's own and each open, metered ledger's; a done, unmetered or retired ledger's hold counts settled", () => {
	const NAME_C = "303.00112233445566ff.json";
	const NAME_D = "404.ffeeddccbbaa9988.json";
	const NAME_E = "505.0a0b0c0d0e0f1011.json";
	const fs = fakeFs({
		[NAME_A]: json({ ...ledger({ calls: 1, cost: 0.0001 }), spentMicros: 100, inflightMicros: 600 }), // open, a call in flight
		[NAME_B]: json({ ...ledger({ calls: 1, cost: 0.0001, state: "done" }), spentMicros: 100, inflightMicros: 30 }), // its process ended mid-call
		[NAME_C]: json({ ...ledger({ calls: 1, cost: 0.0001 }), metered: false, spentMicros: 0, inflightMicros: 0 }), // unmetered
		[NAME_D]: json({ ...ledger({ calls: 1, cost: 0.0001 }), spentMicros: 100, inflightMicros: 0 }), // open, nothing in flight
		[NAME_E]: json({ ...ledger({ calls: 1, cost: 0.0001 }), spentMicros: 100, inflightMicros: 40 }), // its process is gone: retired
	});
	const folded = foldChildLedgers({ dir: "/run/meter", fs, retire: (pid) => pid === 505 });
	assert.deepEqual([folded.chargeMicros, folded.liveInflightMicros], [700 + 130 + 0 + 100 + 140, 600], "the charge counts every hold; the live part only the open ones");
	assert.deepEqual([ledgerInflight(folded.files.get(NAME_A)), ledgerInflight(folded.files.get(NAME_B)), ledgerInflight(folded.files.get(NAME_C)), ledgerInflight(folded.files.get(NAME_D)), ledgerInflight(undefined)], [600, 0, 0, 0, 0]);
	const spent = spentFile(folded, 2000, 400); // the parent: 1600 settled, 400 in flight
	assert.deepEqual(spent, { v: 1, total: 2000 + 140 + 700 + 130 + 0 + 100, byLedger: { [NAME_A]: 700, [NAME_B]: 130, [NAME_C]: 0, [NAME_D]: 100 }, inflight: 400 + 600, inflightByLedger: { [NAME_A]: 600 } });
	const read = JSON.parse(JSON.stringify(spent));
	// A child judges the rest of the job; its own folded hold is its guard's, live, so it is not counted twice.
	assert.deepEqual([externalFor(read, NAME_A), inflightFor(read, NAME_A)], [3070 - 700, 400], "A: the parent's 400 in flight elsewhere, not its own 600");
	assert.deepEqual([externalFor(read, NAME_D), inflightFor(read, NAME_D)], [3070 - 100, 1000], "D: the parent's and A's");
	assert.deepEqual([externalFor(read, "999.0000000000000000.json"), inflightFor(read, "999.0000000000000000.json")], [3070, 1000], "a child not folded yet: all of it");
	// The reader from before issue #985's second part reads only v, total and byLedger: the same answer with or without the new keys.
	const { inflight, inflightByLedger, ...older } = read;
	for (const name of [NAME_A, NAME_B, NAME_D, "999.0000000000000000.json"]) assert.equal(externalFor(read, name), externalFor(older, name), name);
	assert.ok(inflight <= read.total && Object.keys(inflightByLedger).every((name) => inflightByLedger[name] <= read.byLedger[name]), "each in-flight part within its charge");
	assert.equal(inflightFor(older, NAME_A), 0, "a SPENT from a parent before issue #985's second part: nothing to wait for");
	assert.equal(spentFile(folded, 2000).inflight, 600, "no parent in-flight given: 0 of the parent's own");
	assert.equal(spentFile(folded, 100, 5000).inflight, 100 + 600, "the parent's in-flight part never passes its own total");
	// Malformed in-flight keys fail toward 0 (a refusal, as before), never toward room; a malformed SPENT is 0 too.
	for (const bad of [{ inflight: -1 }, { inflight: 1.5 }, { inflight: "1000" }, { inflightByLedger: [] }, { inflightByLedger: null }, { inflightByLedger: { [NAME_A]: "600" } }, { inflightByLedger: { [NAME_A]: 2000 } }, { inflightByLedger: { [NAME_A]: -5 } }]) {
		assert.equal(inflightFor({ ...read, ...bad }, NAME_A), 0, JSON.stringify(bad));
	}
	assert.equal(inflightFor({ ...read, total: -1 }, NAME_A), 0);
	assert.equal(inflightFor(null, NAME_A), 0);
	// Never more than the outside spend: a forged in-flight part above it is cut to it.
	assert.equal(inflightFor({ v: 1, total: 900, byLedger: { [NAME_A]: 800 }, inflight: 5000, inflightByLedger: {} }, NAME_A), 100);
});

test("childLedger: the writer's object round-trips through the fold; a meter that did not install writes zeros and metered:false", async () => {
	assert.deepEqual(parseChildLedger(json(childLedger({ state: "starting" }))).totals.total, 0, "the preload's stub");
	const off = fold(fakeFs({ [NAME_A]: json(childLedger({ state: "running", metered: false })) }));
	assert.deepEqual([off.unmetered, off.files.get(NAME_A).why], [1, "unmetered"]);
	const meter = createUsageMeter({ maxTokens: null });
	const guard = createPolicyGuard({ maxCostMicros: 10_000_000, allowedModels: [{ provider: "anthropic", model: "claude-x" }], env: {} });
	meter.observe({ result: () => Promise.resolve({ usage: { input: 5, totalTokens: 5, cost: { total: 0.1 } } }) }, { provider: "anthropic", modelId: "claude-x" });
	await new Promise((resolve) => setImmediate(resolve));
	const written = childLedger({ state: "done", meter, guard });
	assert.deepEqual([written.totals.total, written.rows.length, written.costRefused, written.modelRefused, written.spentMicros], [5, 1, 0, 0, 0]);
	assert.equal(fold(fakeFs({ [NAME_A]: json(written) })).totals.total, 5);
});

test("a worst-case ledger written by childLedger() stays under 64 KiB with at least 8 KiB to spare", () => {
	const meter = createUsageMeter({ maxTokens: null });
	const tiny = 1.2345678901234567e-300;
	const id = (prefix, i) => `${prefix}${String(i).padStart(3, "0")}`.padEnd(64, "x");
	for (let i = 0; i < CHILD_LEDGER_ROWS + 20; i += 1) {
		meter.observe({ result: () => Promise.resolve({ usage: { input: tiny, output: tiny, cacheRead: tiny, cacheWrite: tiny, cacheWrite1h: tiny, reasoning: tiny, totalTokens: tiny, cost: { total: tiny } } }) }, { provider: id("p", i), modelId: id("m", i) });
	}
	return new Promise((resolve) => setImmediate(resolve)).then(() => {
		const text = json(childLedger({ state: "running", meter }));
		const rows = JSON.parse(text).rows;
		assert.equal(rows.length, CHILD_LEDGER_ROWS);
		assert.ok(Buffer.byteLength(text) <= CHILD_LEDGER_MAX_BYTES - 8192, `${Buffer.byteLength(text)} bytes`);
	});
});
