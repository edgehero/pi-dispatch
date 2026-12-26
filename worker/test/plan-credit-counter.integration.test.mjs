import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Redis } from "ioredis";
import { createAuthStore } from "../src/auth-store.mjs";
import { creditOf } from "../src/plan-credit.mjs";
import { TRIAL_LOOK_MS, PLAN_CREDIT_KEY_PREFIX, PLAN_CREDIT_TTL_MS, checkCreditRow, creditDocument, laterCopy, makeCreditCounter, planCreditKey } from "../src/plan-credit-counter.mjs";
import { restoredJournal } from "../src/plan-credit-restored.mjs";
import { makePlanCredits } from "../src/plan-credit-runtime.mjs";
import { lock } from "./helpers/lock-on-file-time.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1606: the count of a credit against a real Valkey and a real private folder: the reserve is a script there, and what a lost,
// restored or half written copy does is the whole point. Each test has a login id of its own and deletes its one key.
const url = process.env.VALKEY_TEST_URL;
if (!url && process.env.PI_DISPATCH_REQUIRE_WORKER_TESTS === "1") throw new Error("plan-credit-counter.integration REQUIRES VALKEY_TEST_URL when PI_DISPATCH_REQUIRE_WORKER_TESTS=1");
const it = (name, fn) => test(name, { skip: url ? false : "needs VALKEY_TEST_URL" }, fn);
const redis = url ? new Redis(url) : null;
const used = [];
after(async () => { if (redis) { if (used.length > 0) await redis.del(used.map(planCreditKey)); redis.disconnect(); } });

const DAY = 86_400_000;
const at = (text) => Date.parse(text);
const CREDIT = creditOf({ usd: 20, renews: "monthly", nextBilling: "2027-01-10", key: "PI_PLAN_CREDIT_KEY_A", usedBy: "every", confirmsNoPaidCredits: true });
const M = 1_000_000;

function world({ host = "h", dir = join(fs.realpathSync(tempDir("credit-")), "plan-credit"), id = `t-${randomUUID()}`, client = redis, clock = { at: at("2027-01-15T12:00:00Z") } } = {}) {
	used.push(id);
	const store = createAuthStore({ dir, lock, checkRow: checkCreditRow });
	const file = join(dir, `${id}.json`);
	const counter = makeCreditCounter({ redis: client, store, host, now: () => clock.at });
	const seen = async (credit = CREDIT) => { const view = await counter.read(id, credit); return view && { spent: view.spent / M, reserved: view.reserved / M, left: view.left / M, closed: view.closed }; };
	return {
		id, dir, store, clock, counter, file, seen, key: planCreditKey(id),
		take: (hold, usd, credit = CREDIT) => counter.reserve(id, credit, { hold, micros: usd * M }),
		cost: (hold, usd, cycle) => counter.settle(id, hold, usd * M, cycle),
		again: (more) => world({ host, dir, id, client, clock, ...more }),
	};
}

it("a count that a person states where both copies were lost stands when an older copy of either comes back", async () => {
	for (const state of [(w) => w.counter.set(w.id, CREDIT, 18 * M), (w) => w.counter.setUp(w.id, CREDIT, { spent: 18 * M })]) {
		const w = world();
		await w.counter.setUp(w.id, CREDIT, { spent: 4 * M });
		for (const hold of ["a", "b", "c"]) { await w.take(hold, 1); await w.counter.release(w.id, hold); }
		const [valkey, journal] = [await redis.get(w.key), fs.readFileSync(w.file)];
		await redis.del(w.key); fs.rmSync(w.file);
		w.clock.at += 60_000;
		await state(w);
		await redis.set(w.key, valkey);
		assert.equal((await w.seen()).spent, 18, "Valkey's comes back");
		assert.equal((await w.take("d", 3)).ok, false);
		await w.take("d", 1);
		fs.writeFileSync(w.file, journal, { mode: 0o600 });
		assert.deepEqual(await w.again().seen(), { spent: 18, reserved: 1, left: 1, closed: null }, "the journal comes back");
	}
});

it("a credit is spent to its amount and not a micro-dollar further, and what a run did not use comes back", async () => {
	const w = world();
	assert.equal(await w.seen(), null, "nobody set it up");
	assert.deepEqual(await w.take("a", 1), { ok: false, why: "count-unknown", until: null }, "a job never makes the first count");
	assert.deepEqual(await w.counter.setUp(w.id, CREDIT, { spent: 5 * M }), { made: true });
	assert.deepEqual(await w.seen(), { spent: 5, reserved: 0, left: 15, closed: null });
	const got = await w.take("a", 10);
	assert.deepEqual(got, { ok: true, start: at("2027-01-10"), end: at("2027-02-10") });
	assert.deepEqual(await w.take("b", 5.000001), { ok: false, why: "too-little-left", until: got.end });
	assert.equal((await w.take("b", 5)).ok, true, "exactly what is left");
	assert.deepEqual(await w.take("c", 0.000001), { ok: false, why: "used-up", until: got.end });
	await w.cost("a", 2, got);
	assert.deepEqual(await w.seen(), { spent: 7, reserved: 5, left: 8, closed: null });
	await w.cost("b", 6, got);
	assert.deepEqual(await w.seen(), { spent: 13, reserved: 0, left: 7, closed: null }, "a run that cost more than it set aside is counted as it was");
	await assert.rejects((async () => { await w.take("d", 1); await w.take("d", 1); })(), "one attempt takes once");
	assert.deepEqual(await w.counter.release(w.id, "d"), { ok: true });
	assert.deepEqual(await w.counter.release(w.id, "d"), { ok: false });
	assert.equal((await w.seen()).left, 7);
	assert.deepEqual(await w.take("e", 30), { ok: false, why: "too-little-left", until: null }, "no cycle holds it");
	assert.ok(await redis.pttl(w.key) > PLAN_CREDIT_TTL_MS - DAY, "the count outlives a year");
	assert.deepEqual(JSON.parse(await redis.get(w.key)), JSON.parse(fs.readFileSync(w.file, "utf8")).count, "both copies are one document");
	assert.equal(fs.statSync(w.file).mode & 0o777, 0o600);
	assert.ok(w.key.startsWith(PLAN_CREDIT_KEY_PREFIX) && !w.key.includes(w.id));
});

it("two processes that ask at once for the last of it: one gets it", async () => {
	for (const n of [2, 4]) {
		// These processes read the real clock, so the count is made in the cycle of now.
		const w = world({ clock: { at: Date.now() } });
		await w.counter.setUp(w.id, CREDIT, { spent: 17 * M });
		const go = join(w.dir, "..", "go");
		const children = Array.from({ length: n }, (_, i) => {
			const child = spawn(process.execPath, [fileURLToPath(new URL("./helpers/plan-credit-take.mjs", import.meta.url)), url, w.dir, w.id, JSON.stringify(CREDIT), `p${i}`, String(2 * M), go], { stdio: ["ignore", "pipe", "inherit"] });
			let text = "";
			const said = {};
			const ready = new Promise((resolve) => { said.ready = resolve; });
			child.stdout.on("data", (chunk) => { text += chunk; if (text.includes("ready\n")) said.ready(); });
			return { ready, done: new Promise((resolve) => { child.on("close", () => resolve(JSON.parse(text.split("\n")[1]))); }) };
		});
		await Promise.all(children.map((one) => one.ready));
		fs.writeFileSync(go, "");
		const got = await Promise.all(children.map((one) => one.done));
		assert.equal(got.filter((one) => one.ok).length, 1, JSON.stringify(got));
		assert.deepEqual([...new Set(got.filter((one) => !one.ok).map((one) => one.why))], ["too-little-left"]);
		assert.deepEqual(await w.seen(), { spent: 17, reserved: 2, left: 1, closed: null });
	}
});

it("many at once in one process, each with its own connection and store: the sum never passes the amount", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const clients = [new Redis(url), new Redis(url), new Redis(url)];
	try {
		const got = await Promise.all(Array.from({ length: 12 }, (_, i) => w.again({ client: clients[i % 3] }).take(`h${i}`, 3)));
		assert.equal(got.filter((one) => one.ok).length, 6, "six threes in twenty");
		assert.deepEqual(await w.seen(), { spent: 0, reserved: 18, left: 2, closed: null });
	} finally { for (const client of clients) client.disconnect(); }
});

it("without the file's lock two hosts' processes still cannot both take the last of it: Valkey decides", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 17 * M });
	// The same journal copied into folders of their own, so no lock is shared.
	const apart = Array.from({ length: 5 }, () => { const dir = join(fs.realpathSync(tempDir("credit-apart-")), "plan-credit"); fs.cpSync(w.dir, dir, { recursive: true }); fs.chmodSync(dir, 0o700); return w.again({ dir }); });
	const got = await Promise.all(apart.map((one, i) => one.take(`h${i}`, 2)));
	assert.equal(got.filter((one) => one.ok).length, 1);
	assert.equal((await w.seen()).left, 1);
});

it("a lost or older copy never gives money back: the later one counts, and with neither nobody spends", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const first = { valkey: await redis.get(w.key), file: fs.readFileSync(w.file) };
	const got = await w.take("a", 4);
	await w.cost("a", 4, got);
	const now = { valkey: await redis.get(w.key), file: fs.readFileSync(w.file) };
	const stands = { spent: 4, reserved: 0, left: 16, closed: null };
	await redis.del(w.key);
	assert.deepEqual(await w.seen(), stands, "Valkey emptied");
	assert.equal((await w.take("b", 16)).ok, true, "and the next reserve goes on from the file");
	assert.deepEqual(await w.take("c", 1), { ok: false, why: "used-up", until: got.end });
	await w.counter.release(w.id, "b");
	await redis.set(w.key, first.valkey);
	assert.deepEqual(await w.seen(), stands, "Valkey restored from before");
	assert.equal((await w.take("c", 17)).ok, false);
	fs.writeFileSync(w.file, first.file);
	await redis.set(w.key, now.valkey);
	assert.deepEqual(await w.seen(), stands, "the store restored from before");
	fs.writeFileSync(w.file, "{ damaged");
	assert.deepEqual(await w.seen(), stands, "a damaged file");
	assert.equal((await w.take("d", 1)).ok, true, "which the next change writes whole again");
	assert.equal(JSON.parse(fs.readFileSync(w.file, "utf8")).count.cycles[0].spent, 4 * M);
	await redis.set(w.key, "not a count");
	assert.deepEqual(await w.seen(), { spent: 4, reserved: 1, left: 15, closed: null }, "and a damaged key");
	fs.unlinkSync(w.file);
	assert.equal(await w.seen(), null, "neither");
	assert.deepEqual(await w.take("e", 1), { ok: false, why: "count-unknown", until: null });
	await w.cost("d", 1, got);
	assert.equal(await w.seen(), null, "a run that ends does not make one up");
	assert.equal((await redis.get(w.key)), "not a count");
	await w.counter.set(w.id, CREDIT, 12 * M);
	assert.deepEqual(await w.seen(), { spent: 12, reserved: 0, left: 8, closed: null }, "a person says it");
});

it("a count a newer release wrote is not read as none, and is not written over", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const newer = JSON.stringify({ ...JSON.parse(await redis.get(w.key)), v: 2 });
	await redis.set(w.key, newer);
	await assert.rejects(w.seen(), { code: "plan-credit-newer" });
	await assert.rejects(w.take("a", 1), { code: "plan-credit-newer" });
	assert.equal(await redis.get(w.key), newer);
});

it("with Valkey away nothing is set aside, and a journal that cannot be written gives the reserve back", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const away = w.again({ client: { get: async () => { throw new Error("gone"); }, eval: async () => { throw new Error("gone"); } } });
	await assert.rejects(away.seen());
	await assert.rejects(away.take("a", 1));
	const credits = makePlanCredits({ priced: () => true, creditOf: () => CREDIT, counter: away.counter, keys: { read: () => ({ state: "ok", value: "sk" }) } });
	const look = await credits.look({ job: { maxCostUsd: 1, maxCostMicros: M }, provider: "openai", routes: [{ provider: "openai" }], id: w.id });
	assert.equal(look.why, "count-unknown");
	// Between the script and the file: the store throws at the write.
	const broken = makeCreditCounter({ redis, host: "h", now: () => w.clock.at, store: { ...w.store, transaction: (id, fn, options) => w.store.transaction(id, (saved) => fn(saved, async () => { throw new Error("disk full"); }), options) } });
	await assert.rejects(broken.reserve(w.id, CREDIT, { hold: "a", micros: M }), /disk full/);
	assert.deepEqual(await w.seen(), { spent: 0, reserved: 0, left: 20, closed: null });
	assert.equal((await w.take("b", 20)).ok, true, "and the count goes on after it");
	// Settling is not taken back: what was spent stays spent in the one copy that has it.
	await assert.rejects(broken.settle(w.id, "b", 3 * M, { start: 0, end: 1 }), /disk full/);
	assert.deepEqual(await w.seen(), { spent: 3, reserved: 0, left: 17, closed: null });
});

it("a process that ended leaves its reserve, and the worker that starts after it counts it as spent", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	// Killed right after Valkey answered, before the file: the file is one step behind.
	const before = fs.readFileSync(w.file);
	await w.take("dead", 6);
	fs.writeFileSync(w.file, before);
	assert.equal((await w.seen()).reserved, 6);
	assert.deepEqual(await w.counter.takeOver(w.id), { holds: 1, micros: 6 * M });
	assert.deepEqual(await w.seen(), { spent: 6, reserved: 0, left: 14, closed: null });
	assert.deepEqual(await w.counter.takeOver(w.id), { holds: 0, micros: 0 });
});

it("a new cycle counts the old one's spending too until the provider's has begun for certain, then only what was still at work in it", async () => {
	const w = world({ clock: { at: at("2027-02-09T23:59:59Z") } });
	await w.counter.setUp(w.id, CREDIT);
	const old = await w.take("late", 15);
	await w.cost(await w.take("x", 5) && "x", 5, old);
	assert.equal((await w.seen()).left, 0);
	w.clock.at = at("2027-02-10T00:00:00Z");
	const sure = at("2027-02-12T00:00:00Z");
	assert.deepEqual(await w.seen(), { spent: 5, reserved: 15, left: 0, closed: null }, "the provider may still take it from the old credit");
	assert.deepEqual(await w.take("new", 5), { ok: false, why: "renewal-pending", until: sure }, "the room is there, but for the old cycle's");
	assert.equal((await w.take("new", 6)).why, "used-up", "and here it is not");
	const { before, sure: until, end } = await w.counter.read(w.id, CREDIT);
	assert.deepEqual([before, until, end], [5 * M, sure, at("2027-03-10")]);
	w.clock.at = sure - 1;
	assert.equal((await w.take("new", 5)).ok, false);
	w.clock.at = sure;
	assert.deepEqual(await w.seen(), { spent: 0, reserved: 15, left: 5, closed: null }, "what the run at work may still take of the new credit");
	assert.equal((await w.take("new", 6)).why, "too-little-left");
	assert.equal((await w.take("new", 5)).start, at("2027-02-10"));
	await w.cost("late", 9, old);
	assert.deepEqual(await w.seen(), { spent: 9, reserved: 5, left: 6, closed: null }, "and so does what it cost");
	const doc = await w.counter.kept(w.id);
	assert.deepEqual(doc.cycles.map((one) => [one.start, one.spent]), [[at("2027-01-10"), 14 * M], [at("2027-02-10"), 0]]);
	// A clock set back opens nothing that was over.
	w.clock.at = at("2027-01-20T00:00:00Z");
	assert.equal((await w.seen()).left, 6);
	assert.equal((await w.take("back", 7)).ok, false);
	// The cycle after that has neither of it.
	await w.cost("new", 1, { start: at("2027-02-10"), end: at("2027-03-10") });
	w.clock.at = at("2027-03-12T00:00:00Z");
	assert.deepEqual(await w.seen(), { spent: 0, reserved: 0, left: 20, closed: null });
});

it("what the old cycle's run cost counts once at the edge, where it counts in both", async () => {
	const w = world({ clock: { at: at("2027-02-09T23:59:59Z") } });
	await w.counter.setUp(w.id, CREDIT, { spent: 2 * M });
	const old = await w.take("late", 3);
	w.clock.at = at("2027-02-10T06:00:00Z");
	assert.deepEqual(await w.seen(), { spent: 2, reserved: 3, left: 15, closed: null });
	await w.cost("late", 1, old);
	assert.deepEqual(await w.seen(), { spent: 3, reserved: 0, left: 17, closed: null });
	w.clock.at = at("2027-02-12");
	assert.deepEqual(await w.seen(), { spent: 1, reserved: 0, left: 19, closed: null });
});

it("a run over the edge whose worker is killed is spent whole in both, and a person's count takes the place of it", async () => {
	const w = world({ clock: { at: at("2027-02-09T23:59:59Z") } });
	await w.counter.setUp(w.id, CREDIT);
	await w.take("late", 15);
	w.clock.at = at("2027-02-10T06:00:00Z");
	await w.counter.takeOver(w.id);
	assert.deepEqual(await w.seen(), { spent: 15, reserved: 0, left: 5, closed: null });
	await w.counter.set(w.id, CREDIT, 2 * M);
	assert.deepEqual(await w.seen(), { spent: 17, reserved: 0, left: 3, closed: null }, "beside the old one's, which nobody took back");
	w.clock.at = at("2027-02-12");
	assert.deepEqual(await w.seen(), { spent: 2, reserved: 0, left: 18, closed: null });
	assert.equal((await w.counter.kept(w.id)).cycles[0].spent, 15 * M);
});

it("no credit of the provider is asked for more than its amount, wherever in the day and the world it renews", async () => {
	const HOUR = 3_600_000;
	const lastOf = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
	const rows = [["monthly", 10, 0], ["monthly", 31, 0], ["monthly", 1, 0], ["monthly", 29, 1], ["yearly", 10, 1], ["yearly", 29, 1]];
	for (const [renews, billed, month] of rows) for (const [zone, hours] of [[9, [0, 5, 23.9]], [-8, [0, 20, 23.9]], [0, [0, 9, 23.9]]]) for (const hour of hours) {
		const credit = creditOf({ ...CREDIT, renews, nextBilling: new Date(Date.UTC(2028, month, billed - (zone > 0 ? 1 : 0))).toISOString().slice(0, 10) });
		// The provider's own renewals, a shorter month's on its last day, around the first two of them.
		const theirs = Array.from({ length: 4 }, (_, i) => { const index = month + i * (renews === "yearly" ? 12 : 1), year = 2028 + Math.floor(index / 12), of = index % 12; return Date.UTC(year, of, Math.min(billed, lastOf(year, of))) + (hour - zone) * HOUR; });
		const w = world({ clock: { at: theirs[0] + 100 * HOUR } });
		await w.counter.setUp(w.id, credit);
		const asked = new Map();
		let n = 0;
		for (const renewal of theirs.slice(1, 3)) for (let from = -100; from <= 180; from += 7) {
			w.clock.at = renewal + from * HOUR;
			for (;;) {
				const got = await w.take(`r${n}`, 10, credit);
				if (!got.ok) break;
				await w.cost(`r${n++}`, 10, got);
				const of = theirs.filter((one) => one <= w.clock.at).length;
				asked.set(of, (asked.get(of) ?? 0) + 10);
			}
		}
		assert.deepEqual([...asked], [[1, 20], [2, 20], [3, 20]], JSON.stringify([renews, billed, zone, hour, credit.nextBilling]));
	}
});

it("a yearly plan that was monthly before counts every month of its year", async () => {
	const w = world({ clock: { at: at("2027-01-15") } });
	await w.counter.setUp(w.id, CREDIT);
	for (let month = 1; month <= 12; month++) {
		w.clock.at = at(`2027-${String(month).padStart(2, "0")}-15`);
		const got = await w.take(`m${month}`, 1);
		await w.cost(`m${month}`, 1, got);
	}
	assert.equal((await w.seen(creditOf({ ...CREDIT, renews: "yearly", nextBilling: "2028-01-10" }))).spent, 12);
});

it("an attempt is settled once, and a step the client sent twice stands once", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const got = await w.take("a", 5);
	for (let i = 0; i < 3; i++) assert.deepEqual(await w.counter.settle(w.id, "a", 2 * M, got), { ok: true });
	assert.deepEqual(await w.seen(), { spent: 2, reserved: 0, left: 18, closed: null });
	// One taken over as spent was counted whole, and its worker was not gone after all.
	const other = await w.take("b", 5);
	await w.counter.takeOver(w.id);
	await w.counter.settle(w.id, "b", 1 * M, other);
	assert.deepEqual(await w.seen(), { spent: 7, reserved: 0, left: 13, closed: null });
	// The same attempt id may set aside again, and is then settled anew.
	await w.cost("a", 3, await w.take("a", 4));
	assert.equal((await w.seen()).spent, 10);
	const client = Object.assign(Object.create(redis), { get: (key) => redis.get(key), eval: async (...args) => { await redis.eval(...args); return redis.eval(...args); } });
	const twice = w.again({ client });
	const again = await twice.take("c", 4);
	assert.equal(again.ok, true, "the second one did not match, and it is this very step that stands there");
	assert.deepEqual(await w.seen(), { spent: 10, reserved: 4, left: 6, closed: null });
	await twice.cost("c", 1, again);
	assert.deepEqual(await w.seen(), { spent: 11, reserved: 0, left: 9, closed: null });
	assert.deepEqual(JSON.parse(await redis.get(w.key)), JSON.parse(fs.readFileSync(w.file, "utf8")).count, "and the journal has it");
});

it("another amount keeps what was spent, and another billing day or a year gives nothing twice", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 12 * M });
	const lower = creditOf({ ...CREDIT, usd: 10 });
	assert.deepEqual(await w.seen(lower), { spent: 12, reserved: 0, left: -2, closed: null });
	assert.equal((await w.take("a", 1, lower)).why, "used-up");
	assert.deepEqual(await w.counter.setUp(w.id, lower), { made: false }, "setting it again does not start again");
	assert.equal((await w.seen(lower)).spent, 12);
	for (const more of [{ nextBilling: "2027-01-14" }, { nextBilling: "2027-02-01" }, { renews: "yearly", nextBilling: "2027-12-01" }]) {
		const moved = creditOf({ ...CREDIT, ...more });
		assert.equal((await w.seen(moved)).spent, 12, JSON.stringify(more));
		assert.equal((await w.take("a", 9, moved)).ok, false, JSON.stringify(more));
	}
	const moved = creditOf({ ...CREDIT, nextBilling: "2027-01-14" });
	assert.equal((await w.take("b", 8, moved)).ok, true);
	assert.equal((await w.seen()).left, 0, "and set back again it is still counted");
});

it("a person's count takes the place of what was counted, and runs at work keep what they set aside", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const got = await w.take("run", 5);
	await w.counter.close(w.id, CREDIT, "provider-closed");
	assert.deepEqual([(await w.seen()).closed, (await w.take("b", 1)).why], ["provider-closed", "provider-closed"]);
	assert.equal((await w.take("b", 1)).until, got.end);
	const old = { valkey: await redis.get(w.key), file: fs.readFileSync(w.file) };
	await w.counter.set(w.id, CREDIT, 3 * M);
	assert.deepEqual(await w.seen(), { spent: 3, reserved: 5, left: 12, closed: null });
	await redis.set(w.key, old.valkey);
	assert.equal((await w.seen()).spent, 3, "an older copy does not bring the old count back");
	await w.cost("run", 1, got);
	assert.deepEqual(await w.seen(), { spent: 4, reserved: 0, left: 16, closed: null });
});

it("both copies restored from one backup: closed until a person's count, whatever the setting or the provider says, and no older copy opens it", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 5 * M });
	const old = { valkey: await redis.get(w.key), file: fs.readFileSync(w.file, "utf8") };
	await w.take("run", 3);
	const back = () => { fs.writeFileSync(w.file, restoredJournal({ id: w.id, host: "h", backupText: old.file, currentText: fs.readFileSync(w.file, "utf8"), valkeyBack: true, now: w.clock.at })); return redis.set(w.key, old.valkey); };
	await back();
	const shut = async (name) => assert.deepEqual([await w.counter.read(w.id, CREDIT), (await w.take("b", 1)).why], [null, "count-unknown"], name);
	await shut("restored");
	await w.counter.setUp(w.id, CREDIT, { spent: 0 });
	await shut("set up again");
	for (const why of ["provider-closed", "refused-for-now", "key-refused"]) assert.equal((await w.counter.close(w.id, CREDIT, why)).ok, false);
	await redis.set(w.key, old.valkey);
	await shut("an older Valkey copy once more");
	await w.counter.set(w.id, CREDIT, 11 * M);
	assert.deepEqual([(await w.seen()).spent, (await w.seen()).closed, (await w.take("c", 1)).ok], [11, null, true]);
	await redis.set(w.key, old.valkey);
	assert.equal((await w.seen()).spent, 11, "nor does it take the person's count back");
});

it("a refusal that may pass closes for a quarter of an hour, twice as long at each next one, six hours at most, and an accepted run begins again", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const MINUTE = 60_000;
	const refuse = () => w.counter.close(w.id, CREDIT, "refused-for-now");
	for (const minutes of [15, 30, 60, 120, 240, 360, 360]) {
		const until = w.clock.at + minutes * MINUTE;
		assert.deepEqual(await refuse(), { ok: true, why: "refused-for-now", until });
		w.clock.at += MINUTE;
		assert.deepEqual(await refuse(), { ok: true, why: "refused-for-now", until }, "one more run it refused meanwhile changes nothing");
		assert.deepEqual([await w.take("a", 1), (await w.counter.read(w.id, CREDIT)).opens], [{ ok: false, why: "refused-for-now", until }, until]);
		assert.equal((await w.counter.accepted(w.id, CREDIT)).ok, false, "a run from before it says nothing of now");
		w.clock.at = until - 1;
		assert.equal((await w.seen()).closed, "refused-for-now");
		w.clock.at = until;
		assert.equal((await w.seen()).closed, null);
	}
	assert.equal((await w.counter.accepted(w.id, CREDIT)).ok, true);
	assert.equal((await refuse()).until, w.clock.at + 15 * MINUTE);
	// A certain word takes its place, and never the other way round.
	await w.counter.close(w.id, CREDIT, "key-refused", { mark: "0123456789abcdef" });
	assert.deepEqual(await refuse(), { ok: true, why: "key-refused", until: null });
	// What a person sets asks again.
	await w.counter.setUp(w.id, CREDIT);
	assert.equal((await refuse()).until, w.clock.at + 15 * MINUTE);
	await w.counter.set(w.id, CREDIT, 0);
	assert.equal((await w.seen()).closed, null);
});

it("a settlement that could not be written down is written at the next look or reserve, as what the run cost and in the cycle it ended in, and once", async () => {
	for (const next of ["look", "reserve", "count"]) {
		const w = world();
		await w.counter.setUp(w.id, CREDIT);
		const [paid, whole, back] = [await w.take("paid", 3), await w.take("whole", 2), await w.take("back", 1)];
		const { transaction } = w.store;
		w.store.transaction = async () => { throw new Error("no space left"); };
		await assert.rejects(w.cost("paid", 1.25, paid));
		await assert.rejects(w.cost("whole", 2, whole));
		await assert.rejects(w.counter.release(w.id, "back"));
		assert.deepEqual(await w.seen(), { spent: 0, reserved: 6, left: 14, closed: null }, "still not: all of it stays set aside");
		w.store.transaction = transaction;
		void back;
		w.clock.at = at("2027-02-15");
		if (next === "look") await w.seen();
		if (next === "reserve") assert.equal((await w.take("next", 20)).ok, true, "all of the new cycle");
		if (next === "count") await w.counter.set(w.id, CREDIT, 0);
		const { cycles } = await w.counter.kept(w.id);
		assert.deepEqual([cycles[0].spent, cycles[0].late, Object.keys(cycles[0].holds)], [3.25 * M, null, []], next);
		assert.equal((await w.seen()).spent, 0, "the run was over before this cycle began");
		// Said again it changes nothing.
		await w.cost("paid", 1.25, paid);
		assert.equal((await w.counter.kept(w.id)).cycles[0].spent, 3.25 * M);
	}
	// A step that stood in Valkey and not on disk is no second one.
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const got = await w.take("a", 3);
	const { transaction } = w.store;
	w.store.transaction = (id, edit, options) => transaction(id, (saved) => edit(saved, async () => { throw new Error("no space left"); }), options);
	await assert.rejects(w.cost("a", 1, got));
	w.store.transaction = transaction;
	assert.deepEqual(await w.seen(), { spent: 1, reserved: 0, left: 19, closed: null });
	assert.deepEqual(await w.seen(), { spent: 1, reserved: 0, left: 19, closed: null });
});

it("a person's count in a cycle's first two days takes nothing back: what it takes off this cycle is the old one's until hour 48", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 14 * M });
	w.clock.at = at("2027-02-10T03:00:00Z");
	const got = await w.take("a", 3);
	await w.cost("a", 3, got);
	assert.deepEqual(await w.seen(), { spent: 17, reserved: 0, left: 3, closed: null });
	// The provider's page has not renewed yet, so a person says 0.
	await w.counter.set(w.id, CREDIT, 0);
	assert.deepEqual([await w.seen(), (await w.counter.read(w.id, CREDIT)).before], [{ spent: 17, reserved: 0, left: 3, closed: null }, 17 * M]);
	assert.equal((await w.take("b", 4)).why, "renewal-pending");
	// More than was counted takes nothing off, and the same again changes nothing.
	await w.counter.set(w.id, CREDIT, 1 * M);
	assert.equal((await w.seen()).spent, 18);
	await w.counter.set(w.id, CREDIT, 1 * M);
	assert.equal((await w.seen()).spent, 18);
	w.clock.at = at("2027-02-12");
	assert.deepEqual(await w.seen(), { spent: 1, reserved: 0, left: 19, closed: null }, "and then the new cycle has what a person said");
	// After that a person's count is all there is.
	await w.counter.set(w.id, CREDIT, 0);
	assert.equal((await w.seen()).spent, 0);
});

it("while the folder cannot be written a look takes one short try at what is owed, and says what stands", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const [one, two] = [await w.take("one", 3), await w.take("two", 3)];
	const { transaction } = w.store;
	w.store.transaction = async () => { throw new Error("no space left"); };
	await assert.rejects(w.cost("one", 1, one));
	await assert.rejects(w.cost("two", 1, two));
	w.store.transaction = transaction;
	fs.chmodSync(w.dir, 0o500);
	try {
		let tries = 0;
		w.store.transaction = (...args) => { tries++; return transaction(...args); };
		const from = performance.now();
		assert.deepEqual(await w.seen(), { spent: 0, reserved: 6, left: 14, closed: null });
		assert.equal(tries, 1);
		assert.ok(performance.now() - from < 5_000, `${performance.now() - from} ms`);
	} finally { fs.chmodSync(w.dir, 0o700); w.store.transaction = transaction; }
	assert.deepEqual(await w.seen(), { spent: 2, reserved: 0, left: 18, closed: null });
});

it("a clock that was once ahead gives no second amount by itself, and a person's count takes the clock as it is, for every cycle after it", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 20 * M });
	const now = w.clock.at;
	w.clock.at = at("2030-06-15");
	await w.cost("a", 3, await w.take("a", 3));
	const open = await w.take("open", 2);
	for (const day of ["2027-01-16", "2027-02-20", "2029-02-20"]) { w.clock.at = at(day); assert.deepEqual(await w.seen(), { spent: 3, reserved: 2, left: 15, closed: null }, day); }
	w.clock.at = now;
	await w.counter.set(w.id, CREDIT, 5 * M);
	assert.deepEqual(await w.seen(), { spent: 5, reserved: 2, left: 13, closed: null });
	assert.equal((await w.counter.read(w.id, CREDIT)).end, at("2027-02-10"));
	await w.cost("open", 2, open);
	assert.deepEqual(await w.seen(), { spent: 7, reserved: 0, left: 13, closed: null }, "what was at work then is of now");
	for (const day of ["2027-02-15", "2027-03-15", "2030-06-15"]) { w.clock.at = at(day); assert.deepEqual(await w.seen(), { spent: 0, reserved: 0, left: 20, closed: null }, day); await w.cost(day, 1, await w.take(day, 1)); }
});

it("when a pause is over one run tries first, and the others wait until it was taken, refused or is gone", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	const refuse = () => w.counter.close(w.id, CREDIT, "refused-for-now");
	const opened = async () => { w.clock.at = (await refuse()).until; };
	const alone = async (first, other, client = w) => {
		assert.equal((await w.take(first, 1)).ok, true, first);
		const seen = await client.counter.read(w.id, CREDIT);
		assert.deepEqual([seen.closed, seen.opens], ["refused-for-now", w.clock.at + TRIAL_LOOK_MS], "and a later look");
		assert.deepEqual(await client.take(other, 1), { ok: false, why: "refused-for-now", until: w.clock.at + TRIAL_LOOK_MS });
		assert.equal((await w.counter.read(w.id, CREDIT, { hold: first })).closed, null, "it is open to the one that tries");
	};
	const cycle = { start: at("2027-01-10"), end: at("2027-02-10") };
	await opened();
	await alone("a", "b");
	assert.equal((await w.counter.accepted(w.id, CREDIT)).ok, false, "a run from before the pause says nothing of it");
	// Refused: the pause is the next one, and then one tries again. Another that took some between its settlement and its word changes nothing of it.
	await w.cost("a", 0, cycle);
	assert.equal((await w.take("quick", 1)).ok, true);
	assert.equal((await refuse()).until, w.clock.at + 30 * 60_000);
	await w.counter.release(w.id, "quick");
	w.clock.at += 30 * 60_000;
	await alone("b", "c");
	// Never started, or ended with no word on the credit: the next one tries.
	await w.counter.release(w.id, "b");
	await alone("c", "d");
	await w.cost("c", 1, cycle);
	// Its worker is gone: the next one counts what it had as spent, and tries.
	await alone("d", "e", w.again());
	await w.again().counter.takeOver(w.id);
	await alone("e", "f");
	// Taken: open to all.
	await w.cost("e", 1, cycle);
	assert.equal((await w.counter.accepted(w.id, CREDIT)).ok, true);
	assert.deepEqual([(await w.take("f", 1)).ok, (await w.take("g", 1)).ok], [true, true]);
});

it("used up for certain closes until the next cycle, but in a cycle's first two days it may be the last one that is, and closes for a while", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT);
	w.clock.at = (await w.counter.read(w.id, CREDIT)).end;
	const { start, end } = await w.counter.read(w.id, CREDIT);
	w.clock.at = start + 48 * 3_600_000 - 1;
	assert.deepEqual(await w.counter.close(w.id, CREDIT, "provider-closed"), { ok: true, why: "refused-for-now", until: w.clock.at + 15 * 60_000 });
	w.clock.at = start + 48 * 3_600_000;
	assert.deepEqual(await w.counter.close(w.id, CREDIT, "provider-closed"), { ok: true, why: "provider-closed", until: end });
});

it("closed by the provider until the next cycle, or for the refused key until it is another one", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 7 * M });
	await w.counter.close(w.id, CREDIT, "provider-closed");
	assert.equal((await w.counter.read(w.id, CREDIT)).counted, 7 * M, "what was counted when it said so");
	w.clock.at = at("2027-02-10T00:00:00Z");
	assert.equal((await w.seen()).closed, null);
	const slot = { state: "ok", value: "sk-one" };
	const credits = makePlanCredits({ priced: () => true, creditOf: () => CREDIT, counter: w.counter, keys: { read: () => slot } });
	const asked = { job: { maxCostUsd: 2, maxCostMicros: 2 * M }, provider: "openai", routes: [{ provider: "openai" }], id: w.id };
	await credits.close(w.id, "key-refused", { key: "sk-one" });
	assert.equal((await credits.look(asked)).why, "key-refused");
	assert.equal((await credits.take({ ...asked, hold: "a" })).why, "key-refused");
	w.clock.at = at("2027-03-10T00:00:00Z");
	assert.equal((await credits.look(asked)).why, "key-refused", "a cycle does not mend a key");
	slot.value = "sk-two";
	const got = await credits.take({ ...asked, hold: "a" });
	assert.deepEqual(got, { ok: true, key: "sk-two", micros: 2 * M, cycle: { start: at("2027-03-10"), end: at("2027-04-10") } });
	assert.equal((await w.seen()).closed, null);
	await credits.close(w.id, "key-refused", { key: "sk-two" });
	await w.counter.setUp(w.id, CREDIT);
	assert.equal((await w.seen()).closed, null, "and setting it again asks again");
	const kept = `${await redis.get(w.key)}${fs.readFileSync(w.file, "utf8")}${JSON.stringify(await credits.view(w.id))}`;
	assert.doesNotMatch(kept, /sk-|PI_PLAN_CREDIT/, "no key and no slot in the count or in what is published");
});

it("one machine counts a login: another that has its id spends nothing until a person sets it up there", async () => {
	const w = world();
	await w.counter.setUp(w.id, CREDIT, { spent: 4 * M });
	const other = w.again({ host: "other", dir: join(fs.realpathSync(tempDir("credit-other-")), "plan-credit") });
	assert.equal(await other.seen(), null);
	assert.equal((await other.take("a", 1)).why, "count-unknown");
	assert.deepEqual(await other.counter.takeOver(w.id), { holds: 0, micros: 0 });
	assert.deepEqual(await other.counter.setUp(w.id, CREDIT), { made: false });
	assert.deepEqual(await other.seen(), { spent: 4, reserved: 0, left: 16, closed: null }, "it goes on from the same count");
	assert.equal(await w.seen(), null, "and the first one spends no more");
	assert.equal((await w.take("b", 1)).why, "count-unknown");
});

it("a machine that got another name by hand has no count of its own under it, never a fresh one, and what it spent is kept for the person who sets it", async () => {
	const w = world({ host: "mini1" });
	await w.counter.setUp(w.id, CREDIT, { spent: 12 * M });
	await w.take("run", 2);
	// Its folder and Valkey are what they were: the copies say whose count it is, and the journal comes back where Valkey lost it.
	for (const lost of [false, true]) {
		if (lost) await redis.del(w.key);
		const renamed = w.again({ host: "attic" });
		assert.equal(await renamed.seen(), null);
		assert.deepEqual(await renamed.take("next", 0.01), { ok: false, why: "count-unknown", until: null });
		assert.deepEqual(await w.again().seen(), { spent: 12, reserved: 2, left: 6, closed: null }, "called back, it goes on where it was");
	}
	const renamed = w.again({ host: "attic" });
	assert.deepEqual(await renamed.counter.setUp(w.id, CREDIT), { made: false });
	assert.deepEqual(await renamed.seen(), { spent: 12, reserved: 2, left: 6, closed: null }, "set up under the new name, it goes on from the count");
});

test("of two copies the later one is known, and of the same step the higher of each", () => {
	const doc = (epoch, seq, spent, holds = {}) => ({ v: 1, id: "a", host: "h", epoch, seq, at: 5, cycles: [{ start: 1, end: 9, spent, late: null, holds }], settled: [], closed: null });
	assert.equal(laterCopy(null, null), null);
	assert.equal(laterCopy(doc(0, 3, 5), null).seq, 3);
	assert.equal(laterCopy(doc(0, 9, 5), doc(1, 2, 0)).epoch, 1, "a person's count wins over a longer history without it");
	assert.equal(laterCopy(doc(0, 3, 5), doc(0, 4, 1)).seq, 4);
	assert.deepEqual(laterCopy(doc(0, 3, 5, { a: 1 }), doc(0, 3, 2, { a: 4, b: 2 })).cycles[0], { start: 1, end: 9, spent: 5, late: null, holds: { a: 4, b: 2 } });
	for (const bad of [null, [], {}, { ...doc(0, 1, 1), v: 2 }, { ...doc(0, 1, 1), host: "" }, doc(0, 1, -1), doc(0, 1, 1.5), doc(0, 1, 1, { "a b": 1 }), { ...doc(0, 1, 1), closed: { why: "x" } }]) assert.equal(creditDocument(bad), null, JSON.stringify(bad));
	assert.equal(creditDocument(doc(0, 1, 1), "other"), null, "a file under another login's name");
});
