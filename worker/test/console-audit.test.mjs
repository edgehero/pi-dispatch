import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { join } from "node:path";
import { CONSOLE_AUDIT_ACTION_RE, CONSOLE_AUDIT_ACTIONS, CONSOLE_AUDIT_FIELD_MAX, CONSOLE_AUDIT_KEY, CONSOLE_AUDIT_OUTCOME_RE, CONSOLE_AUDIT_OUTCOMES, CONSOLE_AUDIT_READ_MAX, makeConsoleAudit, makeConsoleAuditReaper, mirrorRow, readConsoleAudit, UNSETTLED_MAX, verifyConsoleAudit } from "../src/console-audit.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// The console's audit log (issue #640, INT-CONSOLE-AUDIT-LOG). Every test drives an injected clock: rows land in the
// month file of `at`, and the reaper judges mtimes against `now`.
const T0 = Date.UTC(2026, 9, 14, 12, 0, 0);
const DAY = 86400000;
const sha = (s) => createHash("sha256").update(s).digest("hex");
const actor = { name: "alice", role: "operator", session: "abc123def456" };
const row = (extra = {}) => ({ actor, action: "login", outcome: "ok", ...extra });

function setup(start = T0) {
	const logsDir = tempDir("pd-console-audit-");
	let t = start;
	const clock = { now: () => t, set: (v) => (t = v) };
	const audit = makeConsoleAudit({ logsDir, now: clock.now });
	const dir = join(logsDir, "console-audit");
	const lines = (month) => fs.readFileSync(join(dir, `${month}.jsonl`), "utf8").split("\n").filter((l) => l !== "");
	return { logsDir, dir, audit, clock, lines };
}

test("the vocabularies are frozen and match the contract", () => {
	assert.ok(Object.isFrozen(CONSOLE_AUDIT_ACTIONS) && Object.isFrozen(CONSOLE_AUDIT_OUTCOMES));
	assert.deepEqual([...CONSOLE_AUDIT_ACTIONS], ["login", "login-failed", "login-code", "logout", "refused", "write", "write-applied", "token-added", "token-revoked", "token-rotated", "sessions-ended", "serve-started", "login-device", "device-remembered", "device-ended", "login-approval"]);
	assert.deepEqual([...CONSOLE_AUDIT_OUTCOMES], ["ok", "refused", "failed"]);
});

test("watch audit rows preserve a strict second operator while ordinary rows retain their original shape", async () => {
	const f = setup(), driver = { name: "ops", role: "operator", session: "b".repeat(12) };
	const original = f.audit.append(row());
	assert.equal(Object.hasOwn(original, "driver"), false);
	const watch = f.audit.append(row({ action: "write", kind: "sandbox-watch-start", target: "host/container", driver, question: "PRIVATE" }));
	assert.deepEqual(watch.driver, driver); assert.equal(Object.hasOwn(watch, "question"), false);
	assert.equal(verifyConsoleAudit({ logsDir: f.logsDir }).ok, true);
	const reads = readConsoleAudit({ logsDir: f.logsDir }); assert.deepEqual(reads.rows[0].driver, driver);
	const mirrored = []; await mirrorRow({ lpush: async (_key, text) => mirrored.push(JSON.parse(text)), ltrim: async () => {} }, watch);
	assert.deepEqual(mirrored[0].driver, driver);
	for (const invalid of [null, { ...driver, question: "PRIVATE" }, { ...driver, role: "viewer" }, { ...driver, session: "raw-console-session" }, { ...driver, name: "<img>" }]) assert.throws(() => f.audit.append(row({ action: "write", kind: "sandbox-watch-end", driver: invalid })), /driver/);
	assert.throws(() => f.audit.append(row({ driver })), /driver/);
	assert.equal(f.lines("2026-10").length, 2, "invalid peers produce no partial audit write");
});

test("verification refuses a fabricated peer even on the last row, where no later digest could vouch for it", () => {
	const f = setup(), driver = { name: "ops", role: "operator", session: "b".repeat(12) };
	f.audit.append(row({ action: "write", kind: "sandbox-watch-start", driver }));
	const value = JSON.parse(f.lines("2026-10")[0]); value.driver.token = "PRIVATE";
	fs.writeFileSync(join(f.dir, "2026-10.jsonl"), JSON.stringify(value) + "\n");
	const verdict = verifyConsoleAudit({ logsDir: f.logsDir });
	assert.equal(verdict.ok, false); assert.match(verdict.broken.reason, /watch driver/);
});

test("every action and outcome the console writes has the shape an older verifier links (issue #761)", () => {
	// The shape is the promise a verifier of an older release relies on: a value a later release adds outside it would
	// make that verifier call an intact chain broken, so a list member outside it fails here, in the build that adds it.
	for (const action of CONSOLE_AUDIT_ACTIONS) assert.match(action, CONSOLE_AUDIT_ACTION_RE, action);
	for (const outcome of CONSOLE_AUDIT_OUTCOMES) assert.match(outcome, CONSOLE_AUDIT_OUTCOME_RE, outcome);
	assert.equal(String(CONSOLE_AUDIT_ACTION_RE), String(/^[a-z][a-z0-9-]{0,39}$/));
	assert.equal(String(CONSOLE_AUDIT_OUTCOME_RE), String(/^[a-z][a-z0-9-]{0,39}$/));
});

test("INT-CONSOLE-AUDIT-LOG lists exactly the actions, outcomes and actor roles the console writes (issue #761)", async () => {
	// The contract's three lists are hand-written copies of what the code writes, so they are held to it here (AGENTS.md,
	// "Rules that bite"): `write-applied` was written for a release while the contract still listed eleven actions. Each
	// list is read between its own fixed words, so a name in backticks elsewhere in its bullet is never taken for a member.
	const text = fs.readFileSync(new URL("../../specs/interfaces.md", import.meta.url), "utf8");
	const from = text.indexOf("\n## INT-CONSOLE-AUDIT-LOG\n");
	assert.ok(from >= 0, "specs/interfaces.md has an INT-CONSOLE-AUDIT-LOG section");
	const end = text.indexOf("\n## ", from + 1);
	const section = text.slice(from, end < 0 ? undefined : end).replace(/\s*\n\s*/g, " ");
	const between = (start, stop) => {
		const a = section.indexOf(start);
		assert.ok(a >= 0, `the section says ${JSON.stringify(start)}`);
		const b = section.indexOf(stop, a + start.length);
		assert.ok(b >= 0, `and ${JSON.stringify(stop)} after it`);
		return [...section.slice(a + start.length, b).matchAll(/`([^`]+)`/g)].map((m) => m[1]);
	};
	assert.deepEqual(between("`action`: the writer writes exactly one of", "(`CONSOLE_AUDIT_ACTIONS`)"), [...CONSOLE_AUDIT_ACTIONS]);
	assert.deepEqual(between("`outcome`: the writer writes exactly one of", "(`CONSOLE_AUDIT_OUTCOMES`)"), [...CONSOLE_AUDIT_OUTCOMES]);
	// The roles: a session's is its token's (`TOKEN_ROLES`); the panel's and the extension's tools' are their actor
	// functions'; the CLI's and a request's without a session are constants in the console's source, read from it here so
	// that one renamed fails rather than leaving the contract naming a role nothing writes.
	const { TOKEN_ROLES } = await import("../src/console-tokens.mjs");
	const { panelActor, agentActor } = await import("../../admin/src/audited-write.mjs");
	const constantRole = (file, name) => {
		const source = fs.readFileSync(new URL(`../../admin/src/console/${file}`, import.meta.url), "utf8");
		const found = [...source.matchAll(new RegExp(`^const ${name} = Object\\.freeze\\(\\{ name: "[a-z]+", role: "([a-z]+)", session: null \\}\\);$`, "gm"))];
		assert.equal(found.length, 1, `admin/src/console/${file} declares ${name} once, in the shape this test reads`);
		return found[0][1];
	};
	const user = () => ({ username: "rob" });
	const written = new Set([...TOKEN_ROLES, panelActor(user).role, agentActor(user).role, constantRole("cli.mjs", "SHELL"), constantRole("server.mjs", "ANONYMOUS")]);
	assert.deepEqual(between("The roles written are", ":").sort(), [...written].sort());
	// The audit page's role filter offers the same list, so each role it offers is one some row can carry: it offered
	// `anonymous`, the name of the actor without a session, whose role is `none` (issue #808).
	const { AUDIT_ACTOR_ROLES } = await import("../../admin/src/console/audit-view.mjs");
	assert.deepEqual([...AUDIT_ACTOR_ROLES].sort(), [...written].sort(), "the audit page's role filter offers exactly the roles written");
});

test("append stamps at, seq and prev (sha256 of the previous raw line), into a 0700 dir and a 0600 month file", () => {
	const { dir, audit, clock, lines } = setup();
	const first = audit.append(row());
	assert.equal(first.at, new Date(T0).toISOString());
	assert.equal(first.seq, 1);
	assert.equal(first.prev, null, "only the very first row has no prev");
	clock.set(T0 + 1000);
	const second = audit.append(row({ action: "write", target: "pause-windows", beforeDigest: "aa", afterDigest: "bb", ticket: "t1" }));
	const raw = lines("2026-10");
	assert.equal(raw.length, 2);
	assert.equal(second.seq, 2);
	assert.equal(second.prev, sha(raw[0]));
	assert.deepEqual(JSON.parse(raw[1]), second);
	assert.deepEqual(Object.keys(second), ["at", "seq", "prev", "actor", "action", "target", "outcome", "beforeDigest", "afterDigest", "ticket"]);
	assert.deepEqual(audit.head(), { seq: 2, hash: sha(raw[1]) });
	if (process.platform !== "win32") {
		assert.equal(fs.statSync(dir).mode & 0o777, 0o700);
		assert.equal(fs.statSync(join(dir, "2026-10.jsonl")).mode & 0o777, 0o600);
	}
});

test("a new writer recovers the head from the newest month file, across a month boundary", () => {
	const { logsDir, audit, lines } = setup(Date.UTC(2026, 9, 31, 23, 59, 0));
	audit.append(row());
	audit.append(row({ action: "logout" }));
	// A second process (the CLI beside `serve`), a month later: it links to the October file's last line.
	const later = makeConsoleAudit({ logsDir, now: () => Date.UTC(2026, 10, 1, 0, 1, 0) });
	const next = later.append(row({ action: "token-added", actor: { name: "shell", role: "shell", session: null } }));
	assert.equal(next.seq, 3);
	assert.equal(next.prev, sha(lines("2026-10")[1]));
	assert.equal(lines("2026-11").length, 1);
	// And the first writer, which has appended before, sees the CLI's row rather than a stale head of its own.
	const after = audit.append(row({ action: "logout" }));
	assert.equal(after.seq, 4);
	assert.equal(after.prev, sha(lines("2026-11")[0]));
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 4, startsAt: null });
});

test("a clock stepped back across a month keeps appending to the newest file, so the chain stays in file order", () => {
	const { logsDir, audit, clock, lines } = setup(Date.UTC(2026, 10, 1, 0, 0, 5));
	audit.append(row());
	clock.set(Date.UTC(2026, 9, 31, 23, 59, 59));
	audit.append(row({ action: "logout" }));
	assert.equal(lines("2026-11").length, 2);
	assert.equal(fs.existsSync(join(logsDir, "console-audit", "2026-10.jsonl")), false);
	assert.equal(verifyConsoleAudit({ logsDir }).ok, true);
});

test("an unknown action or outcome, or a missing actor, throws and writes nothing", () => {
	const { dir, audit } = setup();
	assert.throws(() => audit.append(row({ action: "delete-everything" })), /unknown action/);
	assert.throws(() => audit.append(row({ outcome: "maybe" })), /unknown outcome/);
	assert.throws(() => audit.append({ action: "login", outcome: "ok" }), /actor must be an object/);
	assert.throws(() => audit.append(row({ actor: { name: 7, role: "operator" } })), /actor\.name must be a string/);
	assert.equal(fs.existsSync(dir), false);
});

test("string fields have their control characters written out and are capped at 200 code points", () => {
	const { audit, lines } = setup();
	const esc = String.fromCharCode(27);
	const bell = String.fromCharCode(7);
	const stored = audit.append(row({ action: "refused", outcome: "refused", target: `evil${esc}[2Jhost${bell}`, reason: "x".repeat(500) }));
	assert.equal(stored.target, "evil\\u{001B}[2Jhost\\u{0007}");
	assert.equal([...stored.reason].length, CONSOLE_AUDIT_FIELD_MAX);
	const raw = lines("2026-10")[0];
	assert.equal([...raw].some((c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127), false, "no raw control byte reaches the file");
	// The cap counts code points, so an astral character is never cut in half.
	const astral = audit.append(row({ reason: "\u{1F600}".repeat(300) }));
	assert.equal([...astral.reason].length, CONSOLE_AUDIT_FIELD_MAX);
	assert.equal(astral.reason.isWellFormed(), true);
});

test("append throws when the file cannot be written, and when the head is not a row", () => {
	const { logsDir, dir, audit } = setup();
	audit.append(row());
	const failing = makeConsoleAudit({ logsDir, now: () => T0, fs: { ...fs, appendFileSync: () => { throw Object.assign(new Error("disk full"), { code: "ENOSPC" }); } } });
	assert.throws(() => failing.append(row()), /disk full/);
	fs.appendFileSync(join(dir, "2026-10.jsonl"), "not json\n");
	assert.throws(() => audit.append(row()), /is not an audit row/);
});

test("a symlinked month file is refused, never written through", { skip: process.platform === "win32" }, () => {
	const { logsDir, dir, audit } = setup();
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const elsewhere = join(logsDir, "elsewhere.jsonl");
	fs.writeFileSync(elsewhere, "");
	fs.symlinkSync(elsewhere, join(dir, "2026-10.jsonl"));
	assert.throws(() => audit.append(row()), /is a symlink/);
	assert.equal(fs.readFileSync(elsewhere, "utf8"), "");
});

function chain(n = 5) {
	const s = setup();
	for (let i = 0; i < n; i++) {
		s.clock.set(T0 + i * 1000);
		s.audit.append(row({ target: `t${i}` }));
	}
	const file = join(s.dir, "2026-10.jsonl");
	const rewrite = (fn) => fs.writeFileSync(file, `${fn(s.lines("2026-10")).join("\n")}\n`);
	return { ...s, rewrite };
}

test("verify passes an intact chain and an empty or missing log", () => {
	const { logsDir } = chain();
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 5, startsAt: null });
	assert.deepEqual(verifyConsoleAudit({ logsDir: tempDir("pd-console-audit-none-") }), { ok: true, rows: 0, startsAt: null });
});

test("verify names a tampered field by the broken link of the row after it", () => {
	const { logsDir, rewrite } = chain();
	rewrite((ls) => ls.map((l, i) => (i === 1 ? l.replace('"t1"', '"tX"') : l)));
	const v = verifyConsoleAudit({ logsDir });
	assert.equal(v.ok, false);
	assert.deepEqual({ file: v.broken.file, line: v.broken.line }, { file: "2026-10.jsonl", line: 3 });
	assert.match(v.broken.reason, /prev does not match/);
	assert.equal(v.rows, 2);
});

test("verify names a deleted middle row, reordered rows and a non-JSON line", () => {
	const deleted = chain();
	deleted.rewrite((ls) => ls.filter((_, i) => i !== 2));
	assert.deepEqual(verifyConsoleAudit({ logsDir: deleted.logsDir }).broken.line, 3);

	const swapped = chain();
	swapped.rewrite((ls) => [ls[0], ls[2], ls[1], ls[3], ls[4]]);
	const v = verifyConsoleAudit({ logsDir: swapped.logsDir });
	assert.equal(v.broken.line, 2);
	assert.match(v.broken.reason, /changed, removed or moved/);

	const junk = chain();
	junk.rewrite((ls) => [ls[0], ls[1], "{not json", ls[2]]);
	const j = verifyConsoleAudit({ logsDir: junk.logsDir });
	assert.deepEqual(j.broken, { file: "2026-10.jsonl", line: 3, reason: "the line is not a JSON row (damaged, or written by something else)" });
});

test("verify reports where a chain whose head was reaped starts, instead of failing", () => {
	const { logsDir, dir, audit, clock } = setup(Date.UTC(2026, 8, 30, 12, 0, 0));
	audit.append(row());
	audit.append(row());
	clock.set(T0);
	audit.append(row());
	audit.append(row());
	fs.unlinkSync(join(dir, "2026-09.jsonl"));
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 2, startsAt: { file: "2026-10.jsonl", seq: 3 } });
	// A forged restart (prev null past seq 1) is not a reaped head: it is broken.
	const forged = chain(2);
	forged.rewrite((ls) => [JSON.stringify({ ...JSON.parse(ls[0]), seq: 7 })]);
	assert.match(verifyConsoleAudit({ logsDir: forged.logsDir }).broken.reason, /first row has no prev but seq 7/);
});

test("the reaper removes month files past retention by mtime, keeps the newest and every other name", async () => {
	const { logsDir, dir } = setup();
	fs.mkdirSync(dir, { recursive: true });
	for (const name of ["2026-07.jsonl", "2026-08.jsonl", "2026-09.jsonl", "notes.txt", "2026-7.jsonl"]) fs.writeFileSync(join(dir, name), "");
	const old = (T0 - 100 * DAY) / 1000;
	for (const name of ["2026-07.jsonl", "2026-08.jsonl", "2026-09.jsonl", "notes.txt", "2026-7.jsonl"]) fs.utimesSync(join(dir, name), old, old);
	fs.utimesSync(join(dir, "2026-08.jsonl"), (T0 - 10 * DAY) / 1000, (T0 - 10 * DAY) / 1000);
	const events = [];
	await makeConsoleAuditReaper({ logsDir, retentionDays: 30, now: () => T0, log: (e, f) => events.push([e, f]) })();
	assert.deepEqual(fs.readdirSync(dir).sort(), ["2026-08.jsonl", "2026-09.jsonl", "2026-7.jsonl", "notes.txt"], "the newest file holds the head and stays, however old");
	assert.deepEqual(events, [["reaped_console_audit", { file: "2026-07.jsonl" }]]);
	await makeConsoleAuditReaper({ logsDir, retentionDays: 0, now: () => T0 + 1000 * DAY })();
	assert.equal(fs.readdirSync(dir).length, 4, "0 keeps everything");
	await makeConsoleAuditReaper({ logsDir: tempDir("pd-console-audit-empty-"), retentionDays: 30, now: () => T0 })();
});

test("mirrorRow pushes then trims console:audit, and never throws", async () => {
	const calls = [];
	const redis = { lpush: async (...a) => calls.push(["lpush", ...a]), ltrim: async (...a) => calls.push(["ltrim", ...a]) };
	const r = { at: "x", seq: 1 };
	assert.equal(await mirrorRow(redis, r, 3), true);
	assert.deepEqual(calls, [["lpush", CONSOLE_AUDIT_KEY, JSON.stringify(r)], ["ltrim", CONSOLE_AUDIT_KEY, 0, 2]]);
	assert.equal(await mirrorRow({ lpush: async () => { throw new Error("down"); } }, r), false);
	assert.equal(await mirrorRow(null, r), false);
});

test("two processes appending at once take turns under the append lock: one unbroken chain, no seq written twice", async () => {
	const { logsDir } = setup();
	const { spawn } = await import("node:child_process");
	const src = new URL("../src/console-audit.mjs", import.meta.url).href;
	const script = `import { makeConsoleAudit } from ${JSON.stringify(src)};
const audit = makeConsoleAudit({ logsDir: process.argv[1] });
for (let i = 0; i < 150; i++) audit.append({ actor: { name: "w", role: "operator", session: null }, action: "login", outcome: "ok" });`;
	const run = () => new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["--input-type=module", "-e", script, logsDir], { stdio: ["ignore", "ignore", "pipe"] });
		let err = "";
		child.stderr.on("data", (c) => (err += c));
		child.on("error", reject);
		child.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`writer exited ${code}: ${err}`))));
	});
	await Promise.all([run(), run()]);
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 300, startsAt: null });
	assert.equal(fs.existsSync(join(logsDir, "console-audit", ".append.lock")), false, "the lock is removed after the last append");
});

test("the append lock: a dead holder's lock is taken over, a live one makes append throw and writes nothing, and age never decides", () => {
	const { logsDir, dir, lines } = setup();
	const dead = 4242;
	const audit = makeConsoleAudit({ logsDir, now: () => T0, alive: (pid) => pid !== dead });
	audit.append(row());
	const lock = join(dir, ".append.lock");
	fs.writeFileSync(lock, `${dead}\n`);
	assert.equal(audit.append(row()).seq, 2, "a dead pid's lock is a crashed holder's");
	assert.equal(fs.existsSync(lock), false);
	// A live holder whose lock LOOKS a year old (an mtime far behind this clock, as on a skewed mount or under the
	// clock-shifted CI run) is still live: age never decides.
	fs.writeFileSync(lock, `${process.pid}\n`);
	const old = (Date.now() - 365 * DAY) / 1000;
	fs.utimesSync(lock, old, old);
	assert.throws(() => audit.append(row()), (e) => e.code === "EAUDITLOCKED" && /locked by another writer .*pid \d+/.test(e.message));
	assert.equal(lines("2026-10").length, 2, "nothing was appended while another writer held the lock");
	assert.equal(fs.readFileSync(lock, "utf8"), `${process.pid}\n`, "a refused append leaves the holder's lock alone");
});

test("the append lock removes only a lock that still holds this writer's own token", () => {
	const { logsDir, dir, lines } = setup();
	const lock = join(dir, ".append.lock");
	// While this writer appends, it is judged dead and another writer takes the lock over: the finally must leave the
	// other writer's lock in place, or a third writer would get in beside it.
	const other = `${process.pid} feedfacefeedface\n`;
	let ours = null;
	const takenOver = {
		...fs,
		appendFileSync(...args) {
			ours = fs.readFileSync(lock, "utf8");
			fs.unlinkSync(lock);
			fs.writeFileSync(lock, other);
			return fs.appendFileSync(...args);
		},
	};
	const audit = makeConsoleAudit({ logsDir, now: () => T0, fs: takenOver });
	assert.equal(audit.append(row()).seq, 1);
	assert.match(ours, /^\d+ [0-9a-f]{16}\n$/, "the lock holds the holder's pid and a token of its own");
	assert.equal(fs.readFileSync(lock, "utf8"), other, "another holder's lock is not removed");
	assert.equal(lines("2026-10").length, 1);
});

test("a takeover removes the dead lock only while it still holds the text judged dead", () => {
	const { logsDir, dir } = setup();
	const dead = 4242;
	const lock = join(dir, ".append.lock");
	fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
	const stale = `${dead} 0000000000000000\n`;
	const fresh = `${process.pid} 1111111111111111\n`;
	fs.writeFileSync(lock, stale);
	// Another writer that judged the same dead lock removes it and creates its fresh one between this writer's judging
	// read and its unlink. The fresh lock must survive; it goes away only when its holder finishes (here, a few reads on).
	let reads = 0;
	const removed = [];
	const racing = {
		...fs,
		readFileSync(p, ...rest) {
			if (p === lock) {
				reads += 1;
				if (reads === 1) {
					const text = fs.readFileSync(p, ...rest);
					fs.unlinkSync(lock);
					fs.writeFileSync(lock, fresh);
					return text;
				}
				if (reads === 4) fs.unlinkSync(lock);
			}
			return fs.readFileSync(p, ...rest);
		},
		unlinkSync(p) {
			if (p === lock) removed.push(fs.readFileSync(lock, "utf8"));
			return fs.unlinkSync(p);
		},
	};
	const audit = makeConsoleAudit({ logsDir, now: () => T0, fs: racing, alive: (pid) => pid !== dead });
	assert.equal(audit.append(row()).seq, 1);
	assert.equal(removed.includes(fresh), false, "the other writer's fresh lock was never unlinked by this one");
});

test("verify names a seq that does not rise by one, and an action or outcome not of the shape the console writes", () => {
	const skipped = chain(3);
	// Re-link row 3 to row 2 so only its seq is wrong: prev still matches.
	skipped.rewrite((ls) => [ls[0], ls[1], JSON.stringify({ ...JSON.parse(ls[2]), seq: 5 })]);
	const s = verifyConsoleAudit({ logsDir: skipped.logsDir });
	assert.equal(s.ok, false);
	assert.deepEqual({ line: s.broken.line, reason: s.broken.reason }, { line: 3, reason: "seq 5 follows seq 2" });

	for (const change of [{ action: "Delete-Everything" }, { outcome: "may be" }]) {
		const odd = chain(2);
		odd.rewrite((ls) => [ls[0], JSON.stringify({ ...JSON.parse(ls[1]), ...change })]);
		const v = verifyConsoleAudit({ logsDir: odd.logsDir });
		assert.equal(v.ok, false, JSON.stringify(change));
		assert.deepEqual({ line: v.broken.line, reason: v.broken.reason }, { line: 2, reason: "the row's action or outcome is not of the shape the console writes" });
	}
	// A shaped word the console does not write is linked, as a newer console writes it (issue #761, below): the last row
	// has no successor whose link it could break, so it verifies.
	for (const change of [{ action: "delete-everything" }, { outcome: "maybe" }]) {
		const newer = chain(2);
		newer.rewrite((ls) => [ls[0], JSON.stringify({ ...JSON.parse(ls[1]), ...change })]);
		assert.deepEqual(verifyConsoleAudit({ logsDir: newer.logsDir }), { ok: true, rows: 2, startsAt: null, unknown: 1 }, JSON.stringify(change));
	}
});

test("append refuses a tail that is one partial line longer than the bounded read, and writes nothing", () => {
	const { dir, audit, lines } = setup();
	audit.append(row());
	const file = join(dir, "2026-10.jsonl");
	// A line longer than the tail read (a damaged or foreign write): the read starts mid-line and cannot vouch for it.
	fs.appendFileSync(file, `${"x".repeat(70000)}\n`);
	const before = fs.readFileSync(file, "utf8");
	assert.throws(() => audit.append(row()), /ends in a line longer than 65536 bytes/);
	assert.equal(fs.readFileSync(file, "utf8"), before);
	assert.equal(lines("2026-10").length, 2);
});

test("a symlinked audit directory is refused, never written through", { skip: process.platform === "win32" }, () => {
	const { logsDir, dir, audit } = setup();
	const elsewhere = join(logsDir, "elsewhere");
	fs.mkdirSync(elsewhere, { mode: 0o700 });
	fs.symlinkSync(elsewhere, dir);
	assert.throws(() => audit.append(row()), /audit directory .* is a symlink/);
	assert.deepEqual(fs.readdirSync(elsewhere), []);
});

test("verify walks a file larger than its read chunk, rows with multi-byte characters straddling the chunk edges", () => {
	const { logsDir, dir, audit } = setup();
	// About 3 MiB of rows, each with a target of two-byte and four-byte characters, so chunk edges fall inside them.
	const target = "é😀".repeat(60);
	for (let i = 0; i < 6000; i++) audit.append(row({ action: "refused", outcome: "refused", target }));
	assert.ok(fs.statSync(join(dir, "2026-10.jsonl")).size > 3 * 1024 * 1024);
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 6000, startsAt: null });
	// and a damaged row deep in the file is still found, at its own line
	const path = join(dir, "2026-10.jsonl");
	const lines = fs.readFileSync(path, "utf8").split("\n");
	lines[4321] = lines[4321].replace('"refused","target"', '"refused" ,"target"');
	fs.writeFileSync(path, lines.join("\n"));
	const res = verifyConsoleAudit({ logsDir });
	assert.equal(res.ok, false);
	assert.equal(res.broken.line, 4323, "the row after the edited one breaks, at its 1-based line");
});

// --- readConsoleAudit (issue #641) ---------------------------------------------------------------------------------

test("readConsoleAudit: newest first across month files, paged by a file-and-line cursor, each row as stored", () => {
	const { logsDir, audit, clock } = setup(Date.UTC(2026, 8, 30, 12, 0, 0));
	for (let i = 0; i < 3; i++) audit.append(row({ target: `sep-${i}` }));
	clock.set(T0);
	for (let i = 0; i < 4; i++) audit.append(row({ target: `oct-${i}` }));
	const all = readConsoleAudit({ logsDir });
	assert.deepEqual(all.rows.map((r) => r.seq), [7, 6, 5, 4, 3, 2, 1]);
	assert.equal(all.next, null);
	assert.equal(all.rows[0].target, "oct-3");
	assert.equal(all.rows[0].prev.length, 64, "the stored row, prev and all");
	const p1 = readConsoleAudit({ logsDir, limit: 3 });
	assert.deepEqual([p1.rows.map((r) => r.seq), p1.next], [[7, 6, 5], "2026-10:2"]);
	const p2 = readConsoleAudit({ logsDir, limit: 3, before: p1.next });
	assert.deepEqual([p2.rows.map((r) => r.seq), p2.next], [[4, 3, 2], "2026-09:2"], "across the month boundary");
	const p3 = readConsoleAudit({ logsDir, limit: 3, before: p2.next });
	assert.deepEqual([p3.rows.map((r) => r.seq), p3.next], [[1], null]);
	// A row appended while an operator pages lands above every cursor handed out.
	audit.append(row({ target: "late" }));
	assert.deepEqual(readConsoleAudit({ logsDir, limit: 3, before: p1.next }).rows.map((r) => r.seq), [4, 3, 2]);
	assert.equal(readConsoleAudit({ logsDir, limit: 1 }).rows[0].target, "late");
});

test("readConsoleAudit returns a damaged line in its place as broken, never skipping it, and a page can end on one", () => {
	const { logsDir, dir, audit } = setup();
	for (let i = 0; i < 4; i++) audit.append(row({ target: `t${i}` }));
	const path = join(dir, "2026-10.jsonl");
	const lines = fs.readFileSync(path, "utf8").split("\n").filter((l) => l !== "");
	// line 1 good (seq 1), a junk line, seq 2, a JSON value that is not a row, seq 3, seq 4
	fs.writeFileSync(path, [lines[0], "not json {", lines[1], "[1,2]", lines[2], lines[3]].join("\n") + "\n");
	const all = readConsoleAudit({ logsDir });
	assert.deepEqual(all.rows.map((r) => (r.broken ? `broken:${r.line}` : r.seq)), [4, 3, "broken:4", 2, "broken:2", 1]);
	assert.deepEqual(all.rows[2], { broken: true, file: "2026-10.jsonl", line: 4 });
	// Every page size walks the same sequence exactly once.
	for (const limit of [1, 2, 3, 4]) {
		const seen = [];
		let before = null;
		for (let i = 0; i < 10; i++) {
			const page = readConsoleAudit({ logsDir, limit, before });
			seen.push(...page.rows.map((r) => (r.broken ? `broken:${r.line}` : r.seq)));
			if (page.next === null) break;
			before = page.next;
		}
		assert.deepEqual(seen, [4, 3, "broken:4", 2, "broken:2", 1], `limit ${limit}`);
	}
	// A file whose first line is damaged: it sorts before that file's first good row.
	fs.writeFileSync(path, ["{oops", lines[0], lines[1]].join("\n") + "\n");
	assert.deepEqual(readConsoleAudit({ logsDir }).rows.map((r) => (r.broken ? `broken:${r.line}` : r.seq)), [2, 1, "broken:1"]);
});

test("readConsoleAudit: bounded limit, a cursor that is not a number, no directory, an unreadable file", () => {
	const { logsDir, audit } = setup();
	assert.deepEqual(readConsoleAudit({ logsDir }), { rows: [], next: null }, "no directory yet: no rows");
	for (let i = 0; i < 3; i++) audit.append(row());
	assert.equal(readConsoleAudit({ logsDir, limit: 0 }).rows.length, 1, "at least one");
	assert.equal(readConsoleAudit({ logsDir, limit: 10_000 }).rows.length, 3);
	assert.equal(CONSOLE_AUDIT_READ_MAX, 500);
	// Not a cursor: the old numeric seq cursor, a line 0, a padded line, a month without its line, a line too large.
	for (const bad of ["x", 5, "5", 12.5, "2026-10", "2026-10:0", "2026-10:01", "2026-10:-1", " 2026-10:1", "2026-10:1 ", "2026-1:1", `2026-10:${"9".repeat(16)}`, `2026-10:${"9".repeat(17)}`]) {
		assert.match(readConsoleAudit({ logsDir, before: bad }).unreadable, /cursor/, JSON.stringify(bad));
	}
	assert.equal(readConsoleAudit({ logsDir, before: "2026-10:3" }).rows.length, 2, "a cursor is taken");
	const failing = { ...fs, openSync: (p, ...a) => (String(p).endsWith(".jsonl") ? (() => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); })() : fs.openSync(p, ...a)) };
	assert.deepEqual(readConsoleAudit({ logsDir, fs: failing }).rows, [{ broken: true, file: "2026-10.jsonl", line: 0, reason: "EACCES" }]);
	const blind = { ...fs, readdirSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } };
	assert.match(readConsoleAudit({ logsDir, fs: blind }).unreadable, /cannot be read \(EACCES\)/);
});

test("readConsoleAudit: a cursor deep in a long file returns the rows just below it, through the ring buffer", () => {
	const { logsDir, audit } = setup();
	for (let i = 0; i < 1200; i++) audit.append(row({ action: "refused", outcome: "refused" }));
	const page = readConsoleAudit({ logsDir, limit: 5, before: "2026-10:600" });
	assert.deepEqual(page.rows.map((r) => r.seq), [599, 598, 597, 596, 595]);
	assert.equal(page.next, "2026-10:595");
});

// Month files written by hand: the reader judges only whether a line is a row, never the chain, so a fixture can place a
// damaged line exactly where a page edge falls.
function auditFiles(months) {
	const logsDir = tempDir("pd-console-audit-read-");
	const dir = join(logsDir, "console-audit");
	fs.mkdirSync(dir, { recursive: true });
	for (const [month, lines] of Object.entries(months)) {
		const text = lines.map((l) => (typeof l === "number" ? JSON.stringify({ at: `${month}-01T00:00:00.000Z`, seq: l, prev: null, actor, action: "login", outcome: "ok" }) : l));
		fs.writeFileSync(join(dir, `${month}.jsonl`), text.join("\n") + "\n");
	}
	return logsDir;
}
const label = (r) => (r.broken ? `${r.file.slice(0, 7)}:broken:${r.line}` : r.seq);
function walk(logsDir, limit) {
	const seen = [];
	const cursors = [];
	let before = null;
	for (let i = 0; i < 50; i++) {
		const page = readConsoleAudit({ logsDir, limit, before });
		seen.push(...page.rows.map(label));
		if (page.next === null) break;
		cursors.push(page.next);
		before = page.next;
	}
	return { seen, cursors };
}

test("readConsoleAudit: every entry has its own place, so a page ending inside a run of damaged lines skips none (#641)", () => {
	// Two damaged lines trailing September's last row and two leading October's first: the old half-step cursor gave
	// each pair one position, and gave the two pairs the SAME one (seq 2 + 0.5 and seq 3 - 0.5).
	const logsDir = auditFiles({ "2026-09": [1, 2, "junk a", "junk b"], "2026-10": ["{oops", "[1]", 3, 4] });
	const want = [4, 3, "2026-10:broken:2", "2026-10:broken:1", "2026-09:broken:4", "2026-09:broken:3", 2, 1];
	assert.deepEqual(readConsoleAudit({ logsDir }).rows.map(label), want);
	for (let limit = 1; limit <= want.length; limit++) assert.deepEqual(walk(logsDir, limit).seen, want, `limit ${limit}`);
	// The page edge exactly between the two leading damaged lines, and the cursor it hands out.
	const p1 = readConsoleAudit({ logsDir, limit: 3 });
	assert.deepEqual([p1.rows.map(label), p1.next], [[4, 3, "2026-10:broken:2"], "2026-10:2"]);
	assert.deepEqual(readConsoleAudit({ logsDir, limit: 1, before: p1.next }).rows.map(label), ["2026-10:broken:1"], "the second of the pair, not skipped");
});

test("readConsoleAudit: a leading damaged line's place is its own line, so the next page starts in the older file", () => {
	const logsDir = auditFiles({ "2026-09": [1, 2], "2026-10": ["not json", 3] });
	const p1 = readConsoleAudit({ logsDir, limit: 2 });
	assert.deepEqual([p1.rows.map(label), p1.next], [[3, "2026-10:broken:1"], "2026-10:1"]);
	const p2 = readConsoleAudit({ logsDir, limit: 2, before: p1.next });
	assert.deepEqual([p2.rows.map(label), p2.next], [[2, 1], null]);
});

test("readConsoleAudit: a page that fills exactly at the end of a month file still says there is more", () => {
	const logsDir = auditFiles({ "2026-08": [1], "2026-09": [2, 3, 4], "2026-10": [5, 6, 7] });
	// Said WITHOUT opening the older file: learning whether it holds a line would read it whole, for a page with no room.
	const opened = [];
	const watching = { ...fs, openSync: (p, ...a) => (opened.push(String(p).slice(-13)), fs.openSync(p, ...a)) };
	const p1 = readConsoleAudit({ logsDir, limit: 3, fs: watching });
	assert.deepEqual([p1.rows.map(label), p1.next], [[7, 6, 5], "2026-10:1"], "October filled the page exactly");
	assert.deepEqual(opened, ["2026-10.jsonl"]);
	const p2 = readConsoleAudit({ logsDir, limit: 3, before: p1.next });
	assert.deepEqual([p2.rows.map(label), p2.next], [[4, 3, 2], "2026-09:1"], "and September did too");
	const p3 = readConsoleAudit({ logsDir, limit: 3, before: p2.next });
	assert.deepEqual([p3.rows.map(label), p3.next], [[1], null]);
	// The oldest file filling a page exactly is the end.
	assert.equal(readConsoleAudit({ logsDir, limit: 1, before: "2026-08:2" }).next, null);
});

test("readConsoleAudit: never more than CONSOLE_AUDIT_READ_MAX rows, and a long run of damaged lines costs one page of memory", () => {
	const many = auditFiles({ "2026-10": Array.from({ length: 600 }, (_, i) => i + 1) });
	const big = readConsoleAudit({ logsDir: many, limit: 10_000 });
	assert.equal(big.rows.length, CONSOLE_AUDIT_READ_MAX);
	assert.deepEqual([big.rows[0].seq, big.rows[499].seq, big.next], [600, 101, "2026-10:101"]);
	// A thousand damaged lines before the file's first row: the newest five, then the five under them.
	const junk = auditFiles({ "2026-10": [...Array.from({ length: 1000 }, (_, i) => `junk ${i}`), 1] });
	const p1 = readConsoleAudit({ logsDir: junk, limit: 5 });
	assert.deepEqual([p1.rows.map(label), p1.next], [[1, "2026-10:broken:1000", "2026-10:broken:999", "2026-10:broken:998", "2026-10:broken:997"], "2026-10:997"]);
	const p2 = readConsoleAudit({ logsDir: junk, limit: 5, before: p1.next });
	assert.deepEqual(p2.rows.map(label), ["2026-10:broken:996", "2026-10:broken:995", "2026-10:broken:994", "2026-10:broken:993", "2026-10:broken:992"]);
	assert.equal(walk(junk, 97).seen.length, 1001, "paged to the end, every line once");
});

test("readConsoleAudit: a file newer than the cursor is never opened, and one that fails part-way is a damaged entry in its place", () => {
	const logsDir = auditFiles({ "2026-09": [1, 2], "2026-10": [3, 4] });
	const opened = [];
	const watching = { ...fs, openSync: (p, ...a) => (opened.push(String(p).slice(-13)), fs.openSync(p, ...a)) };
	assert.deepEqual(readConsoleAudit({ logsDir, before: "2026-09:3", fs: watching }).rows.map(label), [2, 1]);
	assert.deepEqual(opened, ["2026-09.jsonl"]);
	// A read that fails after the first chunk: the line it read, then the failure one line under it.
	let reads = 0;
	const flaky = { ...fs, readSync: (...a) => (++reads > 1 ? (() => { throw Object.assign(new Error("EIO"), { code: "EIO" }); })() : fs.readSync(...a)) };
	const res = readConsoleAudit({ logsDir: auditFiles({ "2026-10": [1, 2] }), fs: flaky });
	assert.deepEqual(res.rows.map(label), ["2026-10:broken:0", 2, 1]);
	assert.equal(res.rows[0].reason, "EIO");
});

// Issue #642: the panel's writes and the console's action table add three optional fields to a write row and a new actor
// role. The action vocabulary stays closed; `kind` only names which write.
test("a write row takes optional kind, reserve and count, in reading order, and the panel role; rows without them still verify", () => {
	const { logsDir, audit, clock, lines } = setup();
	audit.append(row());
	clock.set(T0 + 1000);
	const panel = { name: "rob", role: "panel", session: null };
	const stored = audit.append({ actor: panel, action: "write", kind: "trigger-add", target: "/d/triggers.json", outcome: "ok", reserve: 0, count: 3, ticket: "0123456789ab" });
	assert.deepEqual(Object.keys(stored), ["at", "seq", "prev", "actor", "action", "kind", "target", "outcome", "reserve", "count", "ticket"]);
	assert.equal(stored.actor.role, "panel");
	assert.equal(stored.reserve, 0, "a reserve of zero is a figure (a zero-rated model), not an absence");
	clock.set(T0 + 2000);
	const plain = audit.append({ actor: panel, action: "write", target: "/d/settings.json", outcome: "failed", reason: "rejected" });
	assert.equal("kind" in plain || "reserve" in plain || "count" in plain, false, "absent stays absent");
	assert.equal(lines("2026-10").length, 3);
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: 3, startsAt: null });
});

test("a malformed kind, reserve or count throws and writes nothing; the action vocabulary stays closed", () => {
	const { dir, audit } = setup();
	const bad = [
		{ kind: "Trigger-Add" },
		{ kind: "x".repeat(41) },
		{ kind: "a b" },
		{ kind: 7 },
		{ kind: "" },
		{ reserve: -1 },
		{ reserve: 1.5 },
		{ reserve: "10" },
		{ reserve: Number.MAX_SAFE_INTEGER + 1 },
		{ count: 0 },
		{ count: 2.5 },
		{ count: "3" },
	];
	for (const extra of bad) assert.throws(() => audit.append(row({ action: "write", ...extra })), /kind|reserve|count/, JSON.stringify(extra));
	assert.throws(() => audit.append(row({ action: "trigger-add" })), /unknown action/, "a kind is never an action");
	assert.equal(fs.existsSync(join(dir, "2026-10.jsonl")), false);
	// The edges that ARE allowed.
	audit.append(row({ action: "write", kind: "a", reserve: Number.MAX_SAFE_INTEGER, count: 1 }));
	audit.append(row({ action: "write", kind: "x".repeat(40) }));
});

test("verify names a row whose kind, reserve or count is not one the console writes", () => {
	for (const field of [{ kind: "BAD KIND" }, { reserve: -5 }, { count: 0 }]) {
		const { logsDir, dir, audit, clock } = setup();
		audit.append(row());
		clock.set(T0 + 1000);
		audit.append(row({ action: "write", kind: "pause-windows" }));
		const path = join(dir, "2026-10.jsonl");
		const rows = fs.readFileSync(path, "utf8").split("\n").filter((l) => l !== "");
		// Forge the LAST row in place: no successor breaks, so only the field check can see it.
		rows[1] = JSON.stringify({ ...JSON.parse(rows[1]), ...field });
		fs.writeFileSync(path, `${rows.join("\n")}\n`);
		const res = verifyConsoleAudit({ logsDir });
		assert.equal(res.ok, false, JSON.stringify(field));
		assert.deepEqual(res.broken, { file: "2026-10.jsonl", line: 2, reason: "the row's kind, reserve or count is not one the console writes" });
	}
});

// Issue #737: the console's audit screen marks each row by its place in the chain, so the reader and the verifier can
// each hand back places, opt-in. Without the options both answer exactly as above (every deepEqual in this file).

test("readConsoleAudit with positions: each entry's own place beside it, the cursor's form, damaged lines and failures included", () => {
	const logsDir = auditFiles({ "2026-09": [1, 2], "2026-10": [3, "not json {", 4] });
	const all = readConsoleAudit({ logsDir, positions: true });
	assert.deepEqual(all.rows.map(label), [4, "2026-10:broken:2", 3, 2, 1]);
	assert.deepEqual(all.positions, ["2026-10:3", "2026-10:2", "2026-10:1", "2026-09:2", "2026-09:1"]);
	assert.deepEqual(Object.keys(all), ["rows", "next", "positions"]);
	// Every place is a cursor, and a page's `next` is its last entry's place: paging by either agrees.
	const page = readConsoleAudit({ logsDir, limit: 2, positions: true });
	assert.deepEqual([page.positions, page.next], [["2026-10:3", "2026-10:2"], "2026-10:2"]);
	const below = readConsoleAudit({ logsDir, limit: 2, before: page.positions[1], positions: true });
	assert.deepEqual([below.rows.map(label), below.positions], [[3, 2], ["2026-10:1", "2026-09:2"]]);
	// A file that cannot be opened is one entry at line 1 of it; a refused cursor and a blind directory hold no places.
	const failing = { ...fs, openSync: (p, ...a) => (String(p).endsWith("2026-10.jsonl") ? (() => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); })() : fs.openSync(p, ...a)) };
	const shut = readConsoleAudit({ logsDir, fs: failing, positions: true });
	assert.deepEqual([shut.rows.map(label), shut.positions], [["2026-10:broken:0", 2, 1], ["2026-10:1", "2026-09:2", "2026-09:1"]]);
	assert.deepEqual(readConsoleAudit({ logsDir, before: "x", positions: true }), { rows: [], next: null, positions: [], unreadable: "the cursor is not an audit position (YYYY-MM:line)" });
	const blind = { ...fs, readdirSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } };
	assert.deepEqual(readConsoleAudit({ logsDir, fs: blind, positions: true }).positions, []);
	// Off by default, and on only for `true`'s truthiness, never a reshaped default.
	assert.deepEqual(Object.keys(readConsoleAudit({ logsDir })), ["rows", "next"]);
	assert.equal(readConsoleAudit({ logsDir, positions: false }).positions, undefined);
});

test("verifyConsoleAudit with withLast: the last row that verified, by file, line and seq, in every result shape", () => {
	const intact = chain(3);
	assert.deepEqual(verifyConsoleAudit({ logsDir: intact.logsDir, withLast: true }), { ok: true, rows: 3, startsAt: null, last: { file: "2026-10.jsonl", line: 3, seq: 3 }, suspect: null, files: [{ file: "2026-10.jsonl", seq: 1, rows: 3 }] });
	// A first line that is junk: nothing verified, nothing indexed.
	const junk = chain(2);
	junk.rewrite((ls) => ["{oops", ...ls]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: junk.logsDir, withLast: true }), { ok: false, rows: 0, broken: { file: "2026-10.jsonl", line: 1, reason: "the line is not a JSON row (damaged, or written by something else)" }, last: null, suspect: null, files: [] });
	// A junk line later on: it shows no prev that matches the row before it, so that row is not vouched for either.
	const later = chain(4);
	later.rewrite((ls) => [ls[0], ls[1], "{oops", ls[2], ls[3]]);
	const j = verifyConsoleAudit({ logsDir: later.logsDir, withLast: true });
	assert.deepEqual([j.broken.line, j.last, j.suspect], [3, { file: "2026-10.jsonl", line: 1, seq: 1 }, { file: "2026-10.jsonl", line: 2, seq: 2 }]);
	// So is a seq that does not follow a prev that matched: the row before it is what that prev hashed.
	const skipped = chain(3);
	skipped.rewrite((ls) => [ls[0], ls[1], JSON.stringify({ ...JSON.parse(ls[2]), seq: 9 })]);
	const s = verifyConsoleAudit({ logsDir: skipped.logsDir, withLast: true });
	assert.deepEqual([s.broken.reason, s.last, s.suspect], ["seq 9 follows seq 2", { file: "2026-10.jsonl", line: 2, seq: 2 }, null]);
	// Across a month boundary, the last good row is in the newer file and each file is indexed by its first row; an empty
	// log and a blind directory have none.
	const { logsDir, audit, clock } = setup(Date.UTC(2026, 8, 30, 12, 0, 0));
	audit.append(row());
	audit.append(row());
	clock.set(T0);
	audit.append(row());
	const months = verifyConsoleAudit({ logsDir, withLast: true });
	assert.deepEqual([months.last, months.files], [{ file: "2026-10.jsonl", line: 1, seq: 3 }, [{ file: "2026-09.jsonl", seq: 1, rows: 2 }, { file: "2026-10.jsonl", seq: 3, rows: 1 }]]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: tempDir("pd-console-audit-none-"), withLast: true }), { ok: true, rows: 0, startsAt: null, last: null, suspect: null, files: [] });
	const blind = { ...fs, readdirSync: () => { throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } };
	const shut = verifyConsoleAudit({ logsDir, fs: blind, withLast: true });
	assert.deepEqual([shut.ok, shut.broken.file, shut.last, shut.suspect, shut.files], [false, null, null, null, []]);
	// A file that fails part-way: the rows before the failure verified.
	let reads = 0;
	const flaky = { ...fs, readSync: (...a) => (++reads > 1 ? (() => { throw Object.assign(new Error("EIO"), { code: "EIO" }); })() : fs.readSync(...a)) };
	const part = verifyConsoleAudit({ logsDir: intact.logsDir, fs: flaky, withLast: true });
	assert.deepEqual([part.ok, part.last, part.suspect], [false, { file: "2026-10.jsonl", line: 3, seq: 3 }, null]);
	// Off by default: the shape doctor and the CLI compare whole.
	for (const k of ["last", "suspect", "files"]) assert.equal(Object.hasOwn(verifyConsoleAudit({ logsDir: intact.logsDir }), k), false, k);
});

test("verifyConsoleAudit with withLast: a broken prev vouches for neither end of the link, so an edited outcome is not vouched for", () => {
	// A tamper: row 2's outcome edited from refused to ok. Its own line still parses and its seq still
	// follows; what breaks is row 3's prev, which no longer matches row 2's hash. Row 2 is the edit, but the chain alone
	// cannot tell that from row 3's prev being the edit, so row 2 is not vouched for: the last vouched row is row 1.
	const s = setup();
	for (let i = 0; i < 4; i++) {
		s.clock.set(T0 + i * 1000);
		s.audit.append(row(i === 1 ? { action: "login-failed", outcome: "refused", reason: "no token matched" } : {}));
	}
	const file = join(s.dir, "2026-10.jsonl");
	fs.writeFileSync(file, `${s.lines("2026-10").map((l, i) => (i === 1 ? l.replace('"outcome":"refused"', '"outcome":"ok"') : l)).join("\n")}\n`);
	assert.match(s.lines("2026-10")[1], /"outcome":"ok"/, "the edit landed");
	const v = verifyConsoleAudit({ logsDir: s.logsDir, withLast: true });
	assert.deepEqual(v, {
		ok: false,
		rows: 2,
		broken: { file: "2026-10.jsonl", line: 3, reason: "prev does not match the row before it (seq 2): a row was changed, removed or moved" },
		last: { file: "2026-10.jsonl", line: 1, seq: 1 },
		suspect: { file: "2026-10.jsonl", line: 2, seq: 2 },
		files: [{ file: "2026-10.jsonl", seq: 1, rows: 2 }],
	});
	// The default shape is untouched: doctor and the CLI still read the first broken link and the rows before it.
	assert.deepEqual(verifyConsoleAudit({ logsDir: s.logsDir }), { ok: false, rows: 2, broken: v.broken });
	// A broken link across a month boundary: the suspect is the old month's last row, the last vouched the one before.
	const m = setup(Date.UTC(2026, 8, 30, 12, 0, 0));
	m.audit.append(row());
	m.audit.append(row({ target: "t-old" }));
	m.clock.set(T0);
	m.audit.append(row());
	const sep = join(m.dir, "2026-09.jsonl");
	fs.writeFileSync(sep, fs.readFileSync(sep, "utf8").replace('"t-old"', '"t-new"'));
	const x = verifyConsoleAudit({ logsDir: m.logsDir, withLast: true });
	assert.deepEqual([x.broken.file, x.broken.line, x.last, x.suspect], ["2026-10.jsonl", 1, { file: "2026-09.jsonl", line: 1, seq: 1 }, { file: "2026-09.jsonl", line: 2, seq: 2 }]);
	// The very first row before a broken prev: nothing is vouched for.
	const first = chain(2);
	first.rewrite((ls) => [ls[0].replace('"t0"', '"tX"'), ls[1]]);
	const f = verifyConsoleAudit({ logsDir: first.logsDir, withLast: true });
	assert.deepEqual([f.broken.line, f.last, f.suspect], [2, null, { file: "2026-10.jsonl", line: 1, seq: 1 }]);
});

test("verifyConsoleAudit with withLast: a row is vouched for only by a next line whose prev matches it, whatever else breaks there", () => {
	// Five rows, row 4's outcome edited: its own line still parses, and what would show the edit is line 5's prev. Each
	// way line 5 can break without showing a prev that matches row 4 (not JSON, no valid prev, a prev that does not match
	// under an action the console never writes) leaves row 4 vouched for by nothing: the last row vouched for is row 3.
	const edited = (ls) => ls.map((l, i) => (i === 3 ? l.replace('"outcome":"ok"', '"outcome":"refused"') : l));
	const cases = {
		"a garbled line": { edit: (ls) => [...edited(ls).slice(0, 4), ls[4].slice(0, 20)], reason: "the line is not a JSON row (damaged, or written by something else)" },
		"a malformed action": { edit: (ls) => [...edited(ls).slice(0, 4), ls[4].replace('"action":"login"', '"action":"Z Z"')], reason: "the row's action or outcome is not of the shape the console writes" },
		// A shaped action this build does not know passes its own check (issue #761), so what names the line is its link.
		"an unknown action": { edit: (ls) => [...edited(ls).slice(0, 4), ls[4].replace('"action":"login"', '"action":"zz"')], reason: "prev does not match the row before it (seq 4): a row was changed, removed or moved" },
		"a prev that is not a hash": { edit: (ls) => [...edited(ls).slice(0, 4), JSON.stringify({ ...JSON.parse(ls[4]), prev: "x" })], reason: "the row has no valid seq and prev" },
		"a prev that does not match": { edit: (ls) => [...edited(ls).slice(0, 4), ls[4]], reason: "prev does not match the row before it (seq 4): a row was changed, removed or moved" },
		// The fields check comes after the prev is judged too: a line whose kind, reserve or count the console never writes
		// does not vouch for the row before it when its prev does not match that row either.
		...Object.fromEntries(Object.entries({ kind: "BAD KIND", reserve: -5, count: 0 }).map(([k, v]) => [`a ${k} the console never writes`, { edit: (ls) => [...edited(ls).slice(0, 4), JSON.stringify({ ...JSON.parse(ls[4]), [k]: v })], reason: "the row's kind, reserve or count is not one the console writes" }])),
	};
	for (const [what, { edit, reason }] of Object.entries(cases)) {
		const c = chain(5);
		c.rewrite(edit);
		assert.match(c.lines("2026-10")[3], /"outcome":"refused"/, `${what}: the edit landed`);
		const broken = { file: "2026-10.jsonl", line: 5, reason };
		assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir, withLast: true }), { ok: false, rows: 4, broken, last: { file: "2026-10.jsonl", line: 3, seq: 3 }, suspect: { file: "2026-10.jsonl", line: 4, seq: 4 }, files: [{ file: "2026-10.jsonl", seq: 1, rows: 4 }] }, what);
		// The default shape, which doctor reads, is what it always was: the first break and the rows walked before it.
		assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir }), { ok: false, rows: 4, broken }, `${what}: the default shape`);
	}
	// A last line cut short by a crash looks the same as a garbled one: the row before it is not verified either.
	const cut = chain(5);
	cut.rewrite((ls) => [...ls.slice(0, 4), ls[4].slice(0, 40)]);
	const c = verifyConsoleAudit({ logsDir: cut.logsDir, withLast: true });
	assert.deepEqual([c.broken.line, c.last, c.suspect], [5, { file: "2026-10.jsonl", line: 3, seq: 3 }, { file: "2026-10.jsonl", line: 4, seq: 4 }]);
	// A line whose prev DOES match the row before it vouches for that row, and is damaged alone whatever else it gets
	// wrong: an action not of the shape the console writes, a seq that is not a number, a seq that does not follow, a
	// kind, reserve or count the console never writes.
	const alone = {
		"a malformed action": (l) => l.replace('"action":"login"', '"action":"Z Z"'),
		"a seq that is not a number": (l) => JSON.stringify({ ...JSON.parse(l), seq: "five" }),
		"a seq that does not follow": (l) => JSON.stringify({ ...JSON.parse(l), seq: 9 }),
		"a kind the console never writes": (l) => JSON.stringify({ ...JSON.parse(l), kind: "BAD KIND" }),
		"a reserve the console never writes": (l) => JSON.stringify({ ...JSON.parse(l), reserve: -5 }),
		"a count the console never writes": (l) => JSON.stringify({ ...JSON.parse(l), count: 0 }),
	};
	for (const [what, damage] of Object.entries(alone)) {
		const d = chain(5);
		d.rewrite((ls) => [...ls.slice(0, 4), damage(ls[4])]);
		const v = verifyConsoleAudit({ logsDir: d.logsDir, withLast: true });
		assert.deepEqual([v.broken.line, v.last, v.suspect], [5, { file: "2026-10.jsonl", line: 4, seq: 4 }, null], what);
	}
});

// Issue #761: a chain a newer console wrote into. The writer stays closed; the verifier links a row whose action and
// outcome have the console's shape, counts the ones it does not know, and still refuses a malformed one.

/** Rows linked as the writer links them (seq from 1, prev the sha256 of the line before), whatever action they hold. */
function linkedChain(rows) {
	const logsDir = tempDir("pd-console-audit-newer-");
	const dir = join(logsDir, "console-audit");
	fs.mkdirSync(dir, { recursive: true });
	const lines = [];
	let prev = null;
	rows.forEach((extra, i) => {
		const line = JSON.stringify({ at: new Date(T0 + i * 1000).toISOString(), seq: i + 1, prev, actor, action: "login", target: `t${i}`, outcome: "ok", ...extra });
		lines.push(line);
		prev = sha(line);
	});
	const file = join(dir, "2026-10.jsonl");
	fs.writeFileSync(file, `${lines.join("\n")}\n`);
	return { logsDir, file, lines };
}

test("verify links rows whose action or outcome a newer console wrote, and counts them as unknown", () => {
	const c = linkedChain([{}, { action: "token-expired" }, {}, { outcome: "deferred" }, {}]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir }), { ok: true, rows: 5, startsAt: null, unknown: 2 });
	assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir, withLast: true }), { ok: true, rows: 5, startsAt: null, unknown: 2, last: { file: "2026-10.jsonl", line: 5, seq: 5 }, suspect: null, files: [{ file: "2026-10.jsonl", seq: 1, rows: 5 }] });
	// Both words unknown on one row is one row.
	assert.equal(verifyConsoleAudit({ logsDir: linkedChain([{}, { action: "token-expired", outcome: "deferred" }]).logsDir }).unknown, 1);
	// The longest shaped word, and the writer's own words, still verify; a chain of known rows has no `unknown` at all.
	assert.equal(verifyConsoleAudit({ logsDir: linkedChain([{ action: `a${"-".repeat(39)}` }]).logsDir }).unknown, 1);
	const known = verifyConsoleAudit({ logsDir: linkedChain([{}, { action: "write", outcome: "failed" }]).logsDir, withLast: true });
	assert.equal(Object.hasOwn(known, "unknown"), false, "absent, never 0: doctor and the CLI compare the result whole");
});

test("verify refuses an action or outcome that is not of the shape the console writes, with its own reason", () => {
	const reason = "the row's action or outcome is not of the shape the console writes";
	const malformed = { "upper case": "Login", "a space": "a b", "41 characters": `a${"b".repeat(40)}`, "a number": 7, null: null, missing: undefined, "a leading dash": "-x", "a leading digit": "7x", empty: "", "an array": ["login"] };
	for (const [what, value] of Object.entries(malformed)) {
		for (const field of ["action", "outcome"]) {
			const c = linkedChain([{}, { [field]: value }, {}]);
			assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir }), { ok: false, rows: 1, broken: { file: "2026-10.jsonl", line: 2, reason } }, `${field}: ${what}`);
		}
	}
});

test("an edited unknown row is named by the broken link after it, and a broken result counts no row as unknown", () => {
	// Row 2 is a newer console's; editing it to another shaped word moves its hash, which only line 3's prev shows. Row 2
	// is then the suspect row: it passed its own checks and is among `rows`, but nothing vouches for it, so it is not
	// counted as unknown (no `unknown` at all on a broken result, which no reader shows).
	const c = linkedChain([{}, { action: "token-expired" }, {}, {}]);
	fs.writeFileSync(c.file, `${c.lines.map((l, i) => (i === 1 ? l.replace('"token-expired"', '"token-renewed"') : l)).join("\n")}\n`);
	const broken = { file: "2026-10.jsonl", line: 3, reason: "prev does not match the row before it (seq 2): a row was changed, removed or moved" };
	assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir }), { ok: false, rows: 2, broken });
	assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir, withLast: true }), { ok: false, rows: 2, broken, last: { file: "2026-10.jsonl", line: 1, seq: 1 }, suspect: { file: "2026-10.jsonl", line: 2, seq: 2 }, files: [{ file: "2026-10.jsonl", seq: 1, rows: 2 }] });
	// Nor a row the line after it vouches for: its prev matched, and the break is that line's own seq.
	const vouched = linkedChain([{}, { outcome: "deferred" }, { seq: 9 }]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: vouched.logsDir, withLast: true }), { ok: false, rows: 2, broken: { file: "2026-10.jsonl", line: 3, reason: "seq 9 follows seq 2" }, last: { file: "2026-10.jsonl", line: 2, seq: 2 }, suspect: null, files: [{ file: "2026-10.jsonl", seq: 1, rows: 2 }] });
	// The row AT a break is never counted: its prev matched, but its seq does not follow.
	const at = linkedChain([{}, {}, { action: "token-expired", seq: 9 }]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: at.logsDir }), { ok: false, rows: 2, broken: { file: "2026-10.jsonl", line: 3, reason: "seq 9 follows seq 2" } });
});

test("the writer stays closed: an action or outcome it does not list throws and writes nothing, however well shaped", () => {
	const { dir, audit } = setup();
	assert.throws(() => audit.append(row({ action: "delete-everything" })), /unknown action "delete-everything"/);
	assert.throws(() => audit.append(row({ outcome: "deferred" })), /unknown outcome "deferred"/);
	assert.equal(fs.existsSync(join(dir, "2026-10.jsonl")), false);
	// A console of this release appends after a newer console's row: the head needs only its seq.
	const c = linkedChain([{}, { action: "token-expired" }]);
	const after = makeConsoleAudit({ logsDir: c.logsDir, now: () => T0 + 5000 }).append(row());
	assert.deepEqual([after.seq, after.prev], [3, sha(c.lines[1])]);
	assert.deepEqual(verifyConsoleAudit({ logsDir: c.logsDir }), { ok: true, rows: 3, startsAt: null, unknown: 1 });
});

// ---- issue #1072: the write intents nothing follows (`withOutcomes`) ----

/** One write's rows as `auditedWrite` appends them: its intent, then what became of it ("landed", "failed", "noted", or nothing). */
function write(audit, role, ticket, end, { kind = "setting-set", target = "/d/s.json" } = {}) {
	const base = { actor: { name: role === "agent" ? "bot" : "ops", role, session: null }, action: "write", kind, target, ticket };
	const intent = audit.append({ ...base, outcome: "ok" });
	if (end === "landed" || end === "noted") {
		if (end === "noted") audit.append({ ...base, outcome: "ok", reason: "the list of queues may be short" });
		audit.append({ ...base, action: "write-applied", outcome: "ok" });
	}
	if (end === "failed") audit.append({ ...base, outcome: "failed", reason: "refused" });
	if (end === "noted-only") audit.append({ ...base, outcome: "ok", reason: "the list of queues may be short" });
	return intent.seq;
}

test("withOutcomes names the intents nothing settles, from each role's own first receipt on, and only on an intact chain (#1072)", () => {
	const { logsDir, audit, dir } = setup();
	// An older console: an agent's writes have receipts, a person's and the panel's never do.
	write(audit, "agent", "a00000000001", "landed");
	const oldPerson = write(audit, "operator", "a00000000002", null);
	const oldPanel = write(audit, "panel", "a00000000003", null);
	const agentLost = write(audit, "agent", "a00000000004", null);
	// This release: a person's first receipt, then every way a write can end.
	write(audit, "operator", "a00000000005", "landed");
	write(audit, "operator", "a00000000006", "failed");
	write(audit, "operator", "a00000000007", "noted");
	write(audit, "operator", "a00000000008", "noted-only");
	const personLost = write(audit, "operator", "a00000000009", null);
	// A pi session still on the older release: its panel intents have no receipt, and its role has none yet.
	const panelOld = write(audit, "panel", "a00000000010", null);
	// A row with no ticket (a gateway's, a shell's) is no intent.
	audit.append({ actor: { name: "ops", role: "operator", session: null }, action: "write", kind: "sandbox-browser-launch", target: "h:1", outcome: "ok" });
	const got = verifyConsoleAudit({ logsDir, withOutcomes: true });
	assert.equal(got.ok, true);
	assert.deepEqual(got.unsettled, [agentLost, personLost], "the agent's lost write (receipts since #766) and the person's after its first receipt");
	assert.ok(![oldPerson, oldPanel, panelOld].some((seq) => got.unsettled.includes(seq)), "before its role's first receipt an intent reads as it did");
	assert.equal(got.unsettledMore, undefined);
	// Opt-in: without it the result is exactly as before.
	assert.deepEqual(verifyConsoleAudit({ logsDir }), { ok: true, rows: got.rows, startsAt: null });
	// The panel's first receipt is its cutover: a lone panel intent after it counts.
	write(audit, "panel", "a00000000011", "landed");
	const panelLost = write(audit, "panel", "a00000000012", null);
	assert.deepEqual(verifyConsoleAudit({ logsDir, withOutcomes: true }).unsettled, [agentLost, personLost, panelLost]);
	// A write that lands later settles its intent, whenever its receipt comes.
	audit.append({ actor: { name: "ops", role: "operator", session: null }, action: "write-applied", kind: "setting-set", target: "/d/s.json", ticket: "a00000000009", outcome: "ok" });
	assert.deepEqual(verifyConsoleAudit({ logsDir, withOutcomes: true }).unsettled, [agentLost, panelLost]);
	// A broken chain says nothing of outcomes: a receipt may be past the break.
	const file = join(dir, "2026-10.jsonl");
	const lines = fs.readFileSync(file, "utf8").split("\n").filter((l) => l !== "");
	fs.writeFileSync(file, `${lines.map((l, i) => (i === 3 ? l.replace('"ops"', '"opz"') : l)).join("\n")}\n`);
	const broken = verifyConsoleAudit({ logsDir, withOutcomes: true });
	assert.equal(broken.ok, false);
	assert.equal(broken.unsettled, undefined);
});

test("withOutcomes names the newest UNSETTLED_MAX intents and counts the rest (#1072)", () => {
	const { logsDir, audit } = setup();
	write(audit, "operator", "b00000000000", "landed");
	const lost = [];
	for (let i = 1; i <= UNSETTLED_MAX + 2; i++) lost.push(write(audit, "operator", `b${String(i).padStart(11, "0")}`, null));
	const got = verifyConsoleAudit({ logsDir, withOutcomes: true });
	assert.equal(got.unsettled.length, UNSETTLED_MAX);
	assert.deepEqual([got.unsettled[0], got.unsettled.at(-1), got.unsettledMore], [lost[2], lost.at(-1), 2]);
});

test("a session's words are kept beside whom it acted for, bounded, and a row without them is the bytes it was (#1736)", () => {
	const f = setup();
	const plainRow = f.audit.append(row({ action: "write", kind: "question-withdraw", target: "q" }));
	for (const key of ["for", "onWordOf", "why", "link"]) assert.equal(Object.hasOwn(plainRow, key), false, key);
	const said = f.audit.append(row({ actor: { ...actor, role: "agent" }, action: "write", kind: "question-withdraw", target: "q", for: "rob", onWordOf: "yes\u202e, close it", why: "w".repeat(400), link: "acme/web#12" }));
	assert.deepEqual([said.for, said.link, said.why.length], ["rob", "acme/web#12", 300]);
	assert.equal(said.onWordOf, "yes\\u{202E}, close it");
	assert.equal(f.audit.append(row({ action: "write", kind: "question-withdraw", onWordOf: "x".repeat(900) })).onWordOf.length, 500);
	assert.equal(verifyConsoleAudit({ logsDir: f.logsDir }).ok, true);
	const read = readConsoleAudit({ logsDir: f.logsDir }).rows;
	assert.equal(read.length, 3);
	assert.ok(read.some((r) => r.for === "rob" && r.why === said.why));
});
