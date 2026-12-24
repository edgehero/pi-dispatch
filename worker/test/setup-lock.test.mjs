import { test } from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { acquireSetupLock } from "../src/setup-lock.mjs";

test("the shared deployment lock excludes a second caller and releases only its own entry", () => {
	const dir = tempDir("setup-lock-");
	const first = acquireSetupLock(dir);
	assert.equal(first.refusal, undefined);
	assert.equal(acquireSetupLock(dir).refusal, "setup-busy");
	const path = join(dir, ".pi-dispatch-setup.lock");
	assert.equal(fs.statSync(path).mode & 0o077, 0);
	fs.unlinkSync(path);
	const next = acquireSetupLock(dir);
	first.release();
	assert.equal(acquireSetupLock(dir).refusal, "setup-busy", "an older release cannot delete its replacement");
	next.release();
	assert.equal(fs.existsSync(path), false);
});

test("existing and crash-stale locks fail closed without racing an unlink against another caller", () => {
	const dir = tempDir("setup-lock-stale-");
	const path = join(dir, ".pi-dispatch-setup.lock");
	for (const text of [`2147483647:${"a".repeat(32)}`, "invalid lock"]) {
		fs.writeFileSync(path, text, { mode: 0o600 });
		assert.equal(acquireSetupLock(dir).refusal, "setup-busy");
		assert.equal(fs.readFileSync(path, "utf8"), text);
	}
});

test("unsafe deployment roots and nonsticky writable ancestors cannot acquire setup authority", () => {
	const parent = tempDir("setup-lock-parent-");
	const dir = join(parent, "deployment");
	fs.mkdirSync(dir);
	fs.chmodSync(parent, 0o777);
	assert.equal(acquireSetupLock(dir).refusal, "unsafe-deployment");
	fs.chmodSync(parent, 0o700);
	fs.chmodSync(dir, 0o777);
	assert.equal(acquireSetupLock(dir).refusal, "unsafe-deployment");
	assert.equal(fs.existsSync(join(dir, ".pi-dispatch-setup.lock")), false);
});

test("a lock whose holder is gone is said as such for a host request, never removed but by its holder's text (#1322, the PR 11 lab)", async () => {
	const { acquireSetupLockNamingStale, removeSetupLockIfHolds, setupLockHolder } = await import("../src/setup-lock.mjs");
	const dir = tempDir("setup-lock-holder-");
	const path = join(dir, ".pi-dispatch-setup.lock");
	const dead = `2147483646:${"b".repeat(32)}`;
	fs.writeFileSync(path, dead, { mode: 0o600 });
	assert.deepEqual(setupLockHolder(dir), { pid: 2147483646, text: dead });
	assert.deepEqual(acquireSetupLockNamingStale(dir, { alive: () => false }), { refusal: "setup-lock-stale" });
	assert.equal(fs.readFileSync(path, "utf8"), dead, "said, never removed");
	assert.equal(acquireSetupLockNamingStale(dir, { alive: () => true }).refusal, "setup-busy", "a live holder is busy");
	// Removed only where it still says exactly the holder's text.
	assert.equal(removeSetupLockIfHolds(dir, `2147483646:${"c".repeat(32)}`), false);
	assert.equal(fs.existsSync(path), true);
	assert.equal(removeSetupLockIfHolds(dir, dead), true);
	assert.equal(fs.existsSync(path), false);
	// A lock that does not read as `<pid>:<32 hex>`, or one others can read, names no holder.
	for (const [text, mode] of [["invalid lock", 0o600], [`12:${"a".repeat(31)}`, 0o600], [`12:${"a".repeat(32)}`, 0o644]]) {
		fs.writeFileSync(path, text, { mode });
		fs.chmodSync(path, mode);
		assert.equal(setupLockHolder(dir), null, text);
		assert.equal(acquireSetupLockNamingStale(dir, { alive: () => false }).refusal, "setup-busy", "no holder named, so busy as before");
		fs.unlinkSync(path);
	}
	// None held: the lock is taken as ever.
	const held = acquireSetupLockNamingStale(dir);
	assert.equal(held.refusal, undefined);
	held.release();
});

test("a lock that says who took it is freed by its own kind once that process is gone, and by nobody else", () => {
	const dir = tempDir("setup-lock-by-");
	const path = join(dir, ".pi-dispatch-setup.lock");
	const gone = 2147483646;
	const take = (by, pid = gone) => acquireSetupLock(dir, { by, pid });
	const first = take("setup");
	assert.match(first.text, /^2147483646:[a-f0-9]{32}$/);
	for (const by of [null, "worker", "console"]) assert.equal(take(by, process.pid).refusal, "setup-busy", String(by));
	assert.equal(fs.readFileSync(path, "utf8"), first.text);
	const next = take("setup", process.pid);
	assert.ok(next.text, "its own kind");
	assert.equal(take("setup").refusal, "setup-busy", "one that runs is not freed, this very process's included");
	next.release();
	// The mark is of these very random digits: another's put behind them is none.
	fs.writeFileSync(path, `${first.text.slice(0, -8)}${"0".repeat(8)}`, { mode: 0o600 });
	assert.equal(take("setup").refusal, "setup-busy");
});

test("of two that find the same dead lock at once, one takes it, and the later never takes away what the earlier has since", () => {
	const dir = tempDir("setup-lock-race-");
	const path = join(dir, ".pi-dispatch-setup.lock");
	const gone = 2147483646;
	acquireSetupLock(dir, { by: "worker", pid: gone });
	let other;
	// The other process (the parent's pid stands in for it: one that runs) comes between the look and the unlink of this one.
	const between = new Proxy(fs, { get: (t, k) => (k !== "lstatSync" ? t[k] : (p, ...rest) => {
		const seen = t.lstatSync(p, ...rest);
		if (p.endsWith("setup.lock") && other === undefined) other = acquireSetupLock(dir, { by: "worker", pid: process.ppid });
		return seen;
	}) });
	const mine = acquireSetupLock(dir, { by: "worker", fs: between });
	assert.equal(other.refusal, "setup-busy");
	assert.equal(fs.readFileSync(path, "utf8"), mine.text);
	mine.release();
	assert.deepEqual(fs.readdirSync(dir), [], "nothing is left beside it");
	// One that was ended while it removed a dead lock is in nobody's way; one that runs is waited for.
	const word = "a".repeat(32);
	for (const [pid, taken] of [[gone, true], [process.ppid, false]]) {
		const dead = acquireSetupLock(dir, { by: "worker", pid: gone });
		fs.writeFileSync(`${path}.free`, `${pid}:${word}`, { mode: 0o600 });
		const got = acquireSetupLock(dir, { by: "worker" });
		assert.equal(got.text !== undefined, taken, String(pid));
		if (taken) got.release();
		else assert.equal(fs.readFileSync(path, "utf8"), dead.text);
	}
});
