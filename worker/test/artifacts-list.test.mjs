import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, symlinkSync, utimesSync, writeFileSync, promises as fsp } from "node:fs";
import { join } from "node:path";
import { EventEmitter } from "node:events";
import { tempDir } from "./helpers/temp-dir.mjs";
import { artifactLimitsOf, collectArtifacts } from "../src/artifacts.mjs";
import {
	ARTIFACTS_LIST_AHEAD_MS, ARTIFACTS_LIST_BYTES_MAX, ARTIFACTS_LIST_CONCURRENCY, ARTIFACTS_LIST_END_MS, ARTIFACTS_LIST_FOLDERS_MAX, ARTIFACTS_LIST_LOOK_MS, ARTIFACTS_LIST_MAX,
	ARTIFACTS_LIST_NAMES_MAX, ARTIFACTS_LIST_READ_MS, ARTIFACTS_LIST_STUCK_MAX, ARTIFACTS_READ_MS, ARTIFACTS_REPLY_MAX,
	ARTIFACTS_REPLY_PREFIX, ARTIFACTS_REQUEST_MAX, ARTIFACTS_REQUEST_PREFIX, keptOrder, listKeptFiles, readHostArtifactsList, readHostArtifactsManifest, serveArtifacts,
} from "../src/artifacts-channel.mjs";
import { serveArtifacts as serve563 } from "./fixtures/artifacts-5.6.3/artifacts-channel.mjs";

// Issue #1271, INT-ARTIFACTS-CHANNEL "The list": what a host keeps, newest first, a page of entries at a time. On a fake
// pub/sub (artifacts-channel.test.mjs's) over stores written as the collector and the resident's pages pass write them.

const T0 = Date.parse("2026-11-20T09:00:00Z");
const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const nonce = (n) => n.toString(16).padStart(32, "0");
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const SHA = "a".repeat(64);
const file = (name, extra = {}) => ({ name, size: 12, sha256: SHA, type: "text/plain", scrubbed: true, ...extra });

/** A run's folder in `store`, kept at `at`; `v` 2 where a file is marked, its time on disk that of its manifest. */
function run(store, jobId, at, files, extra = {}) {
	const dir = join(store, jobId.replace(/[^A-Za-z0-9._-]/g, "_"));
	mkdirSync(join(dir, "files"), { recursive: true });
	const v = files.some((f) => f.request === true) ? 2 : 1;
	writeFileSync(join(dir, "manifest.json"), JSON.stringify({ v, jobId, createdAt: iso(at), keepUntil: iso(at + 30 * 24 * 60 * MIN), files, dropped: {}, ...extra }));
	utimesSync(dir, at / 1000, at / 1000);
	return dir;
}

/** A resident's pages folder in `store`. */
function resident(store, name, files, extra = {}) {
	const dir = join(store, ".residents", name);
	mkdirSync(join(dir, "files"), { recursive: true });
	writeFileSync(join(dir, "manifest.json"), JSON.stringify({ v: 1, resident: name, readAt: iso(T0), maxFiles: 20, files, dropped: {}, ...extra }));
	return dir;
}

function bus() {
	const clients = new Set();
	const published = [];
	const make = () => {
		const c = new EventEmitter();
		c.channels = new Set();
		clients.add(c);
		c.duplicate = make;
		c.subscribe = async (channel) => { c.channels.add(channel); };
		c.publish = async (channel, body) => {
			published.push({ channel, body });
			for (const peer of clients) if (peer.channels.has(channel)) peer.emit("message", channel, body);
		};
		c.disconnect = () => clients.delete(c);
		return c;
	};
	return { redis: make(), clients, published };
}

/** The first raw reply to `body` on `host`'s channel, or null when none comes within `wait` ms. */
async function ask(redis, host, body, wait = 1000) {
	const id = body.id ?? nonce(1);
	const sub = redis.duplicate();
	const got = [];
	sub.on("message", (channel, text) => { if (channel === ARTIFACTS_REPLY_PREFIX + id) got.push(JSON.parse(text)); });
	await sub.subscribe(ARTIFACTS_REPLY_PREFIX + id);
	try {
		await redis.publish(ARTIFACTS_REQUEST_PREFIX + host, JSON.stringify(body));
		for (let waited = 0; got.length === 0 && waited < wait; waited += 2) await tick(2);
		return got[0] ?? null;
	} finally {
		sub.disconnect();
	}
}

/** A host that answers every request with `reply` (an object, or what a function of the request returns). */
async function fakeHost(redis, host, reply) {
	const sub = redis.duplicate();
	const asked = [];
	sub.on("message", (_, body) => {
		const m = JSON.parse(body);
		asked.push(m);
		void redis.publish(ARTIFACTS_REPLY_PREFIX + m.id, JSON.stringify(typeof reply === "function" ? reply(m) : reply));
	});
	await sub.subscribe(ARTIFACTS_REQUEST_PREFIX + host);
	return asked;
}

const served = async (store, fn, extra = {}) => {
	const b = bus();
	const service = await serveArtifacts({ redis: b.redis, host: "worker-a", storeDir: store, ...extra });
	try { return await fn(b); } finally { await service.close(); }
};

test("the list's bounds are pinned by their numbers", () => {
	assert.deepEqual([ARTIFACTS_LIST_MAX, ARTIFACTS_LIST_NAMES_MAX, ARTIFACTS_LIST_LOOK_MS, ARTIFACTS_LIST_FOLDERS_MAX, ARTIFACTS_LIST_BYTES_MAX, ARTIFACTS_LIST_CONCURRENCY], [100, 100000, 2500, 2000, 33554432, 1]);
	assert.deepEqual([ARTIFACTS_LIST_READ_MS, ARTIFACTS_LIST_END_MS, ARTIFACTS_LIST_STUCK_MAX, ARTIFACTS_LIST_AHEAD_MS], [4000, 4500, 2, 60000]);
	assert.ok(ARTIFACTS_LIST_LOOK_MS < ARTIFACTS_LIST_READ_MS && ARTIFACTS_LIST_READ_MS < ARTIFACTS_LIST_END_MS && ARTIFACTS_LIST_END_MS < ARTIFACTS_READ_MS, "each time inside the next, and all of them inside its reader's wait");
});

test("a store the real collector wrote is listed over the channel: whose, name, size, type, when kept and until when, and nothing else", async () => {
	const job = tempDir("pi-artifacts-list-job-");
	writeFileSync(join(job, "report.txt"), "14 passed\n");
	const store = tempDir("pi-artifacts-list-");
	assert.equal(collectArtifacts({ dir: job, storeDir: store, jobId: "gh:1", limits: artifactLimitsOf({ maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }), retentionDays: 30, now: () => T0 }).kept, 1);
	resident(store, "triage", [
		file("today.html", { changedAt: iso(T0 + MIN), leftAt: null, keepUntil: null }),
		file("old.html", { changedAt: iso(T0 - MIN), leftAt: iso(T0), keepUntil: iso(T0 + 9 * MIN) }),
	]);
	await served(store, async ({ redis, clients, published }) => {
		const got = await readHostArtifactsList({ redis, host: "worker-a" });
		assert.deepEqual(got, { list: { more: false, cut: false, unread: 0, ahead: 0, entries: [
			{ resident: "triage", name: "today.html", size: 12, type: "text/plain", at: iso(T0 + MIN), until: null },
			{ run: "gh:1", name: "report.txt", size: 10, type: "text/plain", at: iso(T0), until: iso(T0 + 30 * 24 * 60 * MIN) },
			{ resident: "triage", name: "old.html", size: 12, type: "text/plain", at: iso(T0 - MIN), until: iso(T0 + 9 * MIN), left: true },
		] } });
		const reply = published.find((p) => p.channel.startsWith(ARTIFACTS_REPLY_PREFIX)).body;
		for (const never of ["sha256", store, "gh_1", ".residents", "manifest", "files/"]) assert.ok(!reply.includes(never), `the answer holds no ${never}`);
		assert.equal(clients.size, 2, "the reader closed its own subscription");
	});
});

test("pages follow one another behind the last entry held, with no file twice and none skipped, whatever was kept meanwhile", async () => {
	const store = tempDir("pi-artifacts-list-");
	// Three runs in one instant, so whose and the name order them, and one with more files than a page.
	run(store, "c", T0, [file("b.txt"), file("a.txt")]);
	run(store, "a", T0, Array.from({ length: 5 }, (_, i) => file(`f${i}.txt`)));
	resident(store, "triage", [file("z.txt", { changedAt: iso(T0), leftAt: null, keepUntil: null })]);
	run(store, "b", T0 - MIN, [file("last.txt")]);
	await served(store, async ({ redis }) => {
		const seen = [];
		let after = null;
		for (let page = 0; page < 9; page++) {
			const { list } = await readHostArtifactsList({ redis, host: "worker-a", limit: 2, after });
			seen.push(...list.entries.map((e) => `${e.run ?? e.resident}/${e.name}`));
			if (page === 1) run(store, "new", T0 + MIN, [file("newer.txt")]);
			if (!list.more) break;
			after = list.entries.at(-1);
			after = { at: after.at, ...(after.run ? { run: after.run } : { resident: after.resident }), name: after.name };
		}
		assert.deepEqual(seen, ["triage/z.txt", "a/f0.txt", "a/f1.txt", "a/f2.txt", "a/f3.txt", "a/f4.txt", "c/a.txt", "c/b.txt", "b/last.txt"]);
	});
});

test("a file a request named is left out whole unless the request says operator, and nothing tells that one was", async () => {
	const store = tempDir("pi-artifacts-list-");
	run(store, "asked", T0, [file("open.txt"), file("private.png", { type: "image/png", request: true })]);
	run(store, "all-asked", T0 - MIN, [file("secret-plan.png", { type: "image/png", request: true })], { requestUnread: true });
	await served(store, async ({ redis, published }) => {
		const viewer = await readHostArtifactsList({ redis, host: "worker-a", limit: 1 });
		assert.deepEqual(viewer, { list: { more: false, cut: false, unread: 0, ahead: 0, entries: [{ run: "asked", name: "open.txt", size: 12, type: "text/plain", at: iso(T0), until: iso(T0 + 30 * 24 * 60 * MIN) }] } }, "not even `more` tells of one");
		assert.doesNotMatch(published.at(-1).body, /private|secret-plan|all-asked|request/);
		const operator = await readHostArtifactsList({ redis, host: "worker-a", operator: true });
		assert.deepEqual(operator.list.entries.map((e) => [e.run, e.name, e.request ?? false]), [["asked", "open.txt", false], ["asked", "private.png", true], ["all-asked", "secret-plan.png", true]]);
		assert.doesNotMatch(published.at(-1).body, /aaaa/, "an operator's list holds no digest either");
	});
	// A host that sends one anyway, to a reader that did not ask as an operator: the whole answer is refused.
	const { redis } = bus();
	const entry = { run: "asked", name: "private.png", size: 1, type: "image/png", at: iso(T0), until: null, request: true };
	await fakeHost(redis, "worker-a", { list: { entries: [entry], more: false, cut: false, unread: 0, ahead: 0 } });
	assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a" }), { error: "artifacts-unreadable" });
	assert.equal((await readHostArtifactsList({ redis, host: "worker-a", operator: true })).list.entries.length, 1);
});

test("a link, a manifest of another folder, a path in a manifest and a manifest nobody can read are counted, never listed; the store's own folders are passed by", async () => {
	const store = tempDir("pi-artifacts-list-");
	const outside = tempDir("pi-artifacts-outside-");
	run(outside, "evil", T0, [file("evil.txt")]);
	run(store, "good", T0, [file("good.txt")]);
	symlinkSync(join(outside, "evil"), join(store, "linked"));
	renameSync(run(store, "other", T0, [file("other.txt")]), join(store, "not-other"));
	run(store, "path-in-name", T0, [file("../../etc/passwd")]);
	run(store, "path-in-id", T0, [file("x.txt")], { jobId: "../../etc" });
	run(store, "newer", T0, [file("x.txt")], { v: 99 });
	const swapped = run(store, "swapped", T0, [file("x.txt")]);
	renameSync(join(swapped, "manifest.json"), join(outside, "manifest.json"));
	symlinkSync(join(outside, "manifest.json"), join(swapped, "manifest.json"));
	for (const name of [".tmp-1", ".reap-good-2"]) renameSync(run(store, "moved", T0, [file("moved.txt")]), join(store, name));
	run(join(store, ".folder-changes"), "task", T0, [file("change.txt")]);
	writeFileSync(join(store, "stray"), "");
	mkdirSync(join(store, "no-manifest"));
	resident(store, "triage", [], { resident: "someone-else" });
	resident(store, "Not_A_Name", [file("x.txt", { changedAt: iso(T0), leftAt: null, keepUntil: null })]);
	const seen = [];
	const fs = { ...fsp, lstat: (p) => { seen.push(p); return fsp.lstat(p); }, open: (p, f) => { seen.push(p); return fsp.open(p, f); }, opendir: (p) => { seen.push(p); return fsp.opendir(p); } };
	const got = await listKeptFiles({ fs, storeDir: store, operator: true });
	assert.deepEqual(got.entries.map((e) => e.name), ["good.txt"]);
	assert.equal(got.unread, 7, "linked, not-other, path-in-name, path-in-id, newer, swapped, triage");
	assert.ok(seen.every((p) => p.startsWith(store) && !p.includes("/files") && !/\.tmp-|\.reap-|folder-changes|Not_A_Name|\/linked\//.test(p)), "nothing outside the store, under files/ or behind a link was opened");
});

test("a residents' store or a store that is a link is not read through; no store at all keeps nothing", async () => {
	const real = tempDir("pi-artifacts-real-");
	run(real, "a", T0, [file("a.txt")]);
	resident(real, "triage", [file("p.txt", { changedAt: iso(T0), leftAt: null, keepUntil: null })]);
	const store = tempDir("pi-artifacts-list-");
	run(store, "b", T0, [file("b.txt")]);
	symlinkSync(join(real, ".residents"), join(store, ".residents"));
	const got = await listKeptFiles({ storeDir: store });
	assert.deepEqual([got.entries.map((e) => e.name), got.unread], [["b.txt"], 1]);
	const link = join(tempDir("pi-artifacts-list-"), "store");
	symlinkSync(real, link);
	await served(link, async ({ redis }) => assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a" }), { error: "artifacts-unreadable" }));
	await served(join(real, "nowhere"), async ({ redis }) => assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a" }), { list: { entries: [], more: false, cut: false, unread: 0, ahead: 0 } }));
	assert.equal(existsSync(join(real, "nowhere")), false, "a list writes nothing");
});

test("a huge store ends at each bound and says so, the newest kept: names, folders and bytes", async () => {
	/** A store of `count` runs that exists only in this fs, run `i` kept `i` minutes before T0. */
	const fake = (count, pad = 0) => {
		const opened = [];
		const got = { bytes: 0 };
		const none = () => { throw Object.assign(new Error("no"), { code: "ENOENT" }); };
		const fs = {
			async lstat(p) {
				const m = /\/r(\d+)$/.exec(p);
				if (p !== "/s" && !m) none();
				return { isDirectory: () => true, isSymbolicLink: () => false, mtimeMs: m ? T0 - Number(m[1]) * MIN : 0 };
			},
			async opendir() { return (async function* () { for (let i = count - 1; i >= 0; i--) yield { name: `r${i}` }; })(); },
			async open(p) {
				const i = Number(/\/r(\d+)\//.exec(p)[1]);
				opened.push(i);
				const text = Buffer.from(JSON.stringify({ v: 1, jobId: `r${i}`, createdAt: iso(T0 - i * MIN), keepUntil: null, files: [file("f.txt")], dropped: {} }) + " ".repeat(pad));
				return { stat: async () => ({ isFile: () => true, size: text.length }), read: async (b, off, len, pos) => { const bytesRead = text.copy(b, off, pos, Math.min(text.length, pos + len)); got.bytes += bytesRead; return { bytesRead }; }, close: async () => {} };
			},
		};
		return { fs, opened, got };
	};
	const folders = fake(ARTIFACTS_LIST_FOLDERS_MAX + 5);
	const a = await listKeptFiles({ fs: folders.fs, storeDir: "/s", limit: 3 });
	assert.deepEqual([a.entries.map((e) => e.run), a.more, a.cut, folders.opened.length], [["r0", "r1", "r2"], true, "older", ARTIFACTS_LIST_FOLDERS_MAX]);
	assert.ok(!folders.opened.includes(ARTIFACTS_LIST_FOLDERS_MAX), "what the bound leaves out is the oldest");
	const whole = await listKeptFiles({ fs: fake(ARTIFACTS_LIST_FOLDERS_MAX).fs, storeDir: "/s", limit: 3 });
	assert.equal(whole.cut, false, "a store at the bound was read whole");
	const bytes = fake(200, 256 * 1024 - 400);
	const b = await listKeptFiles({ fs: bytes.fs, storeDir: "/s", limit: 100 });
	assert.equal(b.cut, "older");
	assert.ok(bytes.got.bytes <= ARTIFACTS_LIST_BYTES_MAX && bytes.got.bytes > ARTIFACTS_LIST_BYTES_MAX - 256 * 1024, `at most 32 MiB of manifests: ${bytes.got.bytes} read`);
	const looked = new Set();
	const names = fake(ARTIFACTS_LIST_NAMES_MAX + 1);
	const c = await listKeptFiles({ fs: { ...names.fs, lstat: (p) => { looked.add(p); return names.fs.lstat(p); } }, storeDir: "/s", limit: 1 });
	assert.equal(c.cut, "any", "one past the bound was not looked at, and it can be the newest");
	assert.ok(looked.size <= ARTIFACTS_LIST_NAMES_MAX + 2, "no name past the bound is looked at");
});

test("a list looks at every folder's time before it reads one, and says \"any\" where it could not", async () => {
	/** A store in this fs alone: `names` in the folder's own order, each with its time; `slow` runs at each look. */
	const store = (names, times, slow = () => {}) => {
		const opened = [];
		return { opened, fs: {
			async lstat(p) {
				const name = p.split("/").at(-1);
				if (p.endsWith(".residents") && !names.some((n) => times.resident?.has(n))) throw Object.assign(new Error("no"), { code: "ENOENT" });
				if (p !== "/s" && name !== ".residents") slow();
				return { isDirectory: () => true, isSymbolicLink: () => false, mtimeMs: times.at(name) ?? 0 };
			},
			async opendir(p) { return (async function* () { for (const name of names) if ((times.resident?.has(name) ?? false) === p.endsWith(".residents")) yield { name }; })(); },
			async open(p) {
				const name = p.split("/").at(-2);
				opened.push(name);
				const own = times.resident?.has(name) ? { v: 1, resident: name, files: [file("p.txt", { changedAt: iso(T0 - MIN), leftAt: null, keepUntil: null })], dropped: {} } : { v: 1, jobId: name, createdAt: iso(times.at(name)), keepUntil: null, files: [file("f.txt")], dropped: {} };
				const text = Buffer.from(JSON.stringify(own));
				return { stat: async () => ({ isFile: () => true, size: text.length }), read: async (b, off, len, pos) => ({ bytesRead: text.copy(b, off, pos, Math.min(text.length, pos + len)) }), close: async () => {} };
			},
		} };
	};
	const at = (name) => (name === "newest" ? T0 + MIN : T0 - Number(name.slice(1)) * MIN);
	// The newest folder first, last and in the middle of 25000 names: found wherever the directory gives it.
	const many = Array.from({ length: 25_000 }, (_, i) => `r${i}`);
	for (const place of [0, 12_500, 25_000]) {
		const s = store(many.toSpliced(place, 0, "newest"), { at });
		const got = await listKeptFiles({ fs: s.fs, storeDir: "/s", limit: 2 });
		assert.deepEqual([got.entries.map((e) => e.run), got.cut, s.opened.length], [["newest", "r0"], "older", ARTIFACTS_LIST_FOLDERS_MAX], `at ${place}`);
	}
	// The look has a time of its own: past it the list goes on with what it saw, and says any file may be missing.
	let clock = 0;
	const late = store([...many.slice(0, 100), "newest"], { at }, () => { clock += 80; });
	const slow = await listKeptFiles({ fs: late.fs, storeDir: "/s", limit: 5, now: () => clock });
	assert.equal(slow.cut, "any");
	assert.ok(slow.entries.length === 5 && !slow.entries.some((e) => e.run === "newest"));
	assert.equal(late.opened.length, 32, "at 80 ms a look, 16 at once, the time was up after the second lot");
	const quick = await listKeptFiles({ fs: store([...many.slice(0, 100), "newest"], { at }).fs, storeDir: "/s", limit: 1, now: () => clock });
	assert.deepEqual([quick.entries[0].run, quick.cut], ["newest", false]);
	// Residents' folders are read first, so where they fill the bound a run is left out however new it is.
	const residents = Array.from({ length: ARTIFACTS_LIST_FOLDERS_MAX + 1 }, (_, i) => `a${i}`);
	const full = store([...residents, "newest"], { at: (n) => (n === "newest" ? T0 + MIN : T0), resident: new Set(residents) });
	assert.equal((await listKeptFiles({ fs: full.fs, storeDir: "/s", limit: 1 })).cut, "any");
	const fits = store([...residents.slice(1), "newest"], { at: (n) => (n === "newest" ? T0 + MIN : T0), resident: new Set(residents.slice(1)) });
	assert.equal((await listKeptFiles({ fs: fits.fs, storeDir: "/s", limit: 1 })).cut, "any", "every resident was read and no run, the newest file's among them");
	assert.equal(fits.opened.length, ARTIFACTS_LIST_FOLDERS_MAX);
	const one = store([...residents.slice(2), "newest", "r9"], { at: (n) => (n === "newest" ? T0 + MIN : T0), resident: new Set(residents.slice(2)) });
	assert.equal((await listKeptFiles({ fs: one.fs, storeDir: "/s", limit: 1 })).cut, "older", "the newest run was read, and an older one was not");
});

test("a page of the longest entries fits a reply many times over, and a request with the longest cursor fits its bound", async () => {
	const store = tempDir("pi-artifacts-list-");
	const long = "r".repeat(200);
	run(store, long, T0, Array.from({ length: 150 }, (_, i) => file(`${String(i).padStart(3, "0")}${"n".repeat(61)}`, { type: "application/octet-stream", size: 2 ** 40 })));
	await served(store, async ({ redis, published }) => {
		const { list } = await readHostArtifactsList({ redis, host: "worker-a" });
		assert.deepEqual([list.entries.length, list.more], [100, true]);
		const next = await readHostArtifactsList({ redis, host: "worker-a", operator: true, after: { at: list.entries.at(-1).at, run: long, name: list.entries.at(-1).name } });
		assert.deepEqual([next.list.entries.length, next.list.more], [50, false]);
		assert.ok(published.filter((p) => p.channel.startsWith(ARTIFACTS_REPLY_PREFIX)).every((p) => Buffer.byteLength(p.body) < ARTIFACTS_REPLY_MAX / 4));
		assert.ok(published.filter((p) => p.channel.startsWith(ARTIFACTS_REQUEST_PREFIX)).every((p) => Buffer.byteLength(p.body) < ARTIFACTS_REQUEST_MAX));
	});
});

test("a list's request is held to its shape, and the reader refuses one before asking", async () => {
	const store = tempDir("pi-artifacts-list-");
	run(store, "a", T0, [file("a.txt")]);
	const id = nonce(1);
	const good = { id, op: "list", limit: 5, asOf: iso(T0 + MIN) };
	const after = { at: iso(T0), run: "a", name: "a.txt" };
	await served(store, async ({ redis, published }) => {
		assert.ok((await ask(redis, "worker-a", good)).list);
		assert.ok((await ask(redis, "worker-a", { ...good, after })).list);
		for (const bad of [
			{ id, op: "list", limit: 5 }, { ...good, asOf: T0 }, { ...good, asOf: "now" }, { ...good, limit: 0 }, { ...good, limit: 101 }, { ...good, limit: 1.5 }, { ...good, limit: "5" }, { ...good, run: "a" }, { ...good, resident: "triage" },
			{ ...good, path: "/etc" }, { ...good, operator: false }, { ...good, operator: 1 }, { ...good, after: null }, { ...good, after: "a" }, { ...good, after: { ...after, run: "../a" } },
			{ ...good, after: { ...after, name: "../a" } }, { ...good, after: { ...after, at: "yesterday" } }, { ...good, after: { ...after, at: "2026-99-99T00:00:00Z" } }, { ...good, after: { ...after, resident: "triage" } },
			{ ...good, after: { at: iso(T0), name: "a.txt" } }, { ...good, after: { ...after, sha256: SHA } },
		]) assert.deepEqual(await ask(redis, "worker-a", bad), { error: "invalid-request" }, JSON.stringify(bad));
		const before = published.length;
		assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a", limit: 101 }), { error: "invalid-request" });
		assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a", after: { at: iso(T0), run: "/etc", name: "x" } }), { error: "invalid-request" });
		assert.equal(published.length, before, "neither was sent");
	});
});

test("one list at a time, the next is host-busy, and a run's files are still served beside it", async () => {
	const store = tempDir("pi-artifacts-list-");
	run(store, "a", T0, [file("a.txt")]);
	let open;
	const gate = new Promise((resolve) => { open = resolve; });
	const fs = { ...fsp, opendir: async (p) => { await gate; return fsp.opendir(p); } };
	await served(store, async ({ redis }) => {
		const first = readHostArtifactsList({ redis, host: "worker-a" });
		await tick(10);
		assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a" }), { error: "host-busy" });
		assert.equal((await readHostArtifactsManifest({ redis, host: "worker-a", jobId: "a" })).manifest.jobId, "a");
		open();
		assert.equal((await first).list.entries.length, 1);
		assert.equal((await readHostArtifactsList({ redis, host: "worker-a" })).list.entries.length, 1, "its slot is free again");
	}, { fs });
});

/** `fsp`, with `hung(path)` calls that nothing answers until `free()`, after which none hangs; `asked` counts them. */
function hangs(hung) {
	let on = true;
	const held = [];
	const asked = [];
	const until = (path, go) => {
		if (!on || !hung(path)) return go();
		asked.push(path);
		return new Promise((resolve) => held.push(resolve)).then(go);
	};
	return { asked, free: () => { on = false; for (const go of held.splice(0)) go(); }, fs: { ...fsp, lstat: (p) => until(p, () => fsp.lstat(p)), opendir: (p) => until(p, () => fsp.opendir(p)), open: (p, f) => until(p, () => fsp.open(p, f)) } };
}

test("a slow disk is read for as long as its reader waits, and the answer says which files can be missing", async () => {
	const store = tempDir("pi-artifacts-list-");
	for (let i = 0; i < 40; i++) run(store, `r${i}`, T0 - i * MIN, [file("f.txt")]);
	const slow = (ms) => {
		let clock = 0;
		// The look is quick, and each lot of sixteen manifests takes `ms`.
		return { now: () => clock, fs: { ...fsp, open: (p, f) => { clock += ms / 16; return fsp.open(p, f); } } };
	};
	const two = await listKeptFiles({ ...slow(3000), storeDir: store });
	assert.deepEqual([two.entries.length, two.cut, two.entries[0].run], [32, "older", "r0"], "no lot is begun past the bound");
	const all = await listKeptFiles({ ...slow(1000), storeDir: store });
	assert.deepEqual([all.entries.length, all.cut], [40, false]);
	// Two residents before the runs, and the time up with the first lot: the runs' newest was read, so the oldest are missing.
	for (const name of ["one", "two"]) resident(store, name, [file("p.txt", { changedAt: iso(T0 - 99 * MIN), leftAt: null, keepUntil: null })]);
	const some = await listKeptFiles({ ...slow(5000), storeDir: store });
	assert.deepEqual([some.entries.length, some.entries[0].run, some.cut], [16, "r0", "older"]);
	for (let i = 0; i < 14; i++) resident(store, `more${i}`, []);
	const none = await listKeptFiles({ ...slow(5000), storeDir: store });
	assert.deepEqual([none.entries.map((e) => e.resident), none.cut], [["one", "two"], "any"], "no run was read");
});

test("a disk call that never returns ends its list in time with what was read, frees its place, and is not asked again until it answers", { timeout: 20_000 }, async () => {
	const store = tempDir("pi-artifacts-list-");
	for (let i = 0; i < 20; i++) run(store, `r${String(i).padStart(2, "0")}`, T0 - i * MIN, [file("f.txt")]);
	const disk = hangs((p) => p.includes("/r17/"));
	await served(store, async ({ redis }) => {
		const read = () => readHostArtifactsList({ redis, host: "worker-a" });
		const first = await read();
		assert.deepEqual([first.list?.entries.length, first.list?.cut], [16, "older"], "the lot before it");
		// Its place is free, and what hangs is passed by: every other file, and one more folder that could not be read.
		for (let again = 0; again < 5; again++) {
			const { list } = await read();
			assert.deepEqual([list.entries.length, list.cut, list.unread], [19, false, 1]);
		}
		assert.equal(disk.asked.length, 1, "one call hangs, however many lists were asked for");
		disk.free();
		await tick(20);
		const whole = await read();
		assert.deepEqual([whole.list.entries.length, whole.list.unread], [20, 0], "read again once the disk answered");
	}, { fs: disk.fs, listEndMs: 1500 });
});

test("a store that hangs is asked once and then refused at once, and so is one with two calls open; a file is still served beside it", { timeout: 20_000 }, async () => {
	const store = tempDir("pi-artifacts-list-");
	for (const id of ["a", "b", "c"]) run(store, id, T0, [file("f.txt")]);
	const unreadable = { error: "artifacts-unreadable" };
	for (const [hung, calls] of [[(p) => p === store, 1], [(p) => p === join(store, "a") || p === join(store, "b"), 2]]) {
		const disk = hangs(hung);
		await served(store, async ({ redis }) => {
			const read = () => readHostArtifactsList({ redis, host: "worker-a" });
			assert.deepEqual(await read(), unreadable, "no folder's time is known, so there is nothing to answer with");
			const at = performance.now();
			for (let again = 0; again < 5; again++) assert.deepEqual(await read(), unreadable);
			assert.ok(performance.now() - at < 1400, "none of the five waited its time out");
			assert.equal(disk.asked.length, calls);
			assert.equal((await readHostArtifactsManifest({ redis, host: "worker-a", jobId: "c" })).manifest.jobId, "c");
			disk.free();
			await tick(20);
			assert.equal((await read()).list.entries.length, 3);
		}, { fs: disk.fs, listEndMs: 1500 });
	}
});

test("a time still to come tops no list: it stands behind every other, is counted, and pages follow on", async () => {
	const store = tempDir("pi-artifacts-list-");
	run(store, "real", T0 - 5 * MIN, [file("a.txt")]);
	run(store, "old", T0 - 500 * MIN, [file("a.txt")]);
	run(store, "minute", T0 + MIN, [file("a.txt")]);
	run(store, "past-it", T0 + MIN + 1, [file("a.txt"), file("asked.png", { request: true })]);
	run(store, "y9999", Date.parse("9999-01-01T00:00:00Z"), [file("a.txt")], { keepUntil: null });
	await served(store, async ({ redis }) => {
		const read = (over) => readHostArtifactsList({ redis, host: "worker-a", asOf: T0, ...over });
		const { list } = await read();
		assert.deepEqual(list.entries.map((e) => e.run), ["minute", "real", "old", "y9999", "past-it"], "a minute ahead is two clocks that are never equal");
		assert.equal(list.ahead, 2, "and nothing tells of the file its request named");
		assert.equal((await read({ operator: true })).list.ahead, 3);
		const seen = [];
		let after = null;
		for (let page = 0; page < 9; page++) {
			const { list: got } = await read({ limit: 1, after });
			seen.push(...got.entries.map((e) => e.run));
			if (!got.more) break;
			after = { at: got.entries[0].at, run: got.entries[0].run, name: got.entries[0].name };
		}
		assert.deepEqual(seen, ["minute", "real", "old", "y9999", "past-it"]);
	});
});

test("folders whose own time is still to come are read after the rest, and where one is left out any file can be missing", async () => {
	const none = () => { throw Object.assign(new Error("no"), { code: "ENOENT" }); };
	// Runs in this fs alone: r0 the newest, and `ahead` of them from a clock in the year 9999.
	const fake = (count, ahead) => ({
		async lstat(p) {
			const m = /\/(r|f)(\d+)$/.exec(p);
			if (p !== "/s" && !m) none();
			return { isDirectory: () => true, isSymbolicLink: () => false, mtimeMs: !m ? 0 : m[1] === "f" ? 253_370_764_800_000 : T0 - Number(m[2]) * MIN };
		},
		async opendir() { return (async function* () { for (let i = 0; i < ahead; i++) yield { name: `f${i}` }; for (let i = 0; i < count; i++) yield { name: `r${i}` }; })(); },
		async open(p) {
			const text = Buffer.from(JSON.stringify({ v: 1, jobId: p.split("/").at(-2), createdAt: p.includes("/f") ? "9999-01-01T00:00:00.000Z" : iso(T0), keepUntil: null, files: [file("f.txt")], dropped: {} }));
			return { stat: async () => ({ isFile: () => true, size: text.length }), read: async (b, off, len, pos) => ({ bytesRead: text.copy(b, off, pos, Math.min(text.length, pos + len)) }), close: async () => {} };
		},
	});
	const read = (count, ahead) => listKeptFiles({ fs: fake(count, ahead), storeDir: "/s", limit: 1, asOf: T0, now: () => 0 });
	const crowd = await read(5, ARTIFACTS_LIST_FOLDERS_MAX);
	assert.deepEqual([crowd.entries[0].run, crowd.cut], ["r0", "any"], "two thousand of them do not crowd out the five that are real");
	assert.equal((await read(ARTIFACTS_LIST_FOLDERS_MAX + 1, 0)).cut, "older");
	assert.equal((await read(5, 3)).cut, false);
});

test("an answer that breaks one rule is refused whole; another shape is ignored; a silent host is unavailable; nothing throws", async () => {
	const e = (name, extra = {}) => ({ run: "a", name, size: 1, type: "text/plain", at: iso(T0), until: null, ...extra });
	const list = (entries, extra = {}) => ({ list: { entries, more: false, cut: false, unread: 0, ahead: 0, ...extra } });
	const read = async (reply, args = {}) => {
		const { redis, clients } = bus();
		await fakeHost(redis, "worker-a", reply);
		const got = await readHostArtifactsList({ redis, host: "worker-a", timeoutMs: 40, ...args });
		assert.equal(clients.size, 2, "the reader closed its own subscription");
		return got;
	};
	assert.equal((await read(list([e("a"), e("b")]))).list.entries.length, 2);
	const unreadable = { error: "artifacts-unreadable" };
	for (const [why, reply, args] of [
		["out of order", list([e("b"), e("a")])],
		["one twice", list([e("a"), e("a")])],
		["not behind the cursor", list([e("a")]), { after: { at: iso(T0), run: "a", name: "a" } }],
		["more than asked", list([e("a"), e("b")]), { limit: 1 }],
		["more, with nothing to go on from", list([], { more: true })],
		["a path as a name", list([e("../a")])],
		["a path as a run", list([e("a", { run: "../../etc" })])],
		["markup as a name", list([e("<b>a</b>")])],
		["both a run and a resident", list([e("a", { resident: "triage" })])],
		["neither", list([{ name: "a", size: 1, type: "text/plain", at: iso(T0), until: null }])],
		["a key of its own", list([e("a", { host: "worker-b" })])],
		["an unknown type", list([e("a", { type: "text/html" })])],
		["a run's file that left", list([e("a", { left: true })])],
		["a size below zero", list([e("a", { size: -1 })])],
		["a time that is none", list([e("a", { at: "2026-13-45T99:00:00Z" })])],
		["a count below zero", list([], { unread: -1 })],
		["files ahead that are no count", list([], { ahead: true })],
		["a time to come before the rest", list([e("a", { at: iso(T0 + 9 * MIN) }), e("b")]), { asOf: T0 }],
		...[true, "newer", null, undefined].map((cut) => [`a bound of no known word: ${cut}`, list([], { cut })]),
		["no list at all", { list: null }],
	]) assert.deepEqual(await read(reply, args ?? {}), unreadable, why);
	assert.deepEqual(await read({ list: { entries: [] }, host: "worker-b" }), { error: "host-unavailable" }, "a shape no answer has");
	assert.deepEqual(await read({ missing: true }), { error: "host-unavailable" });
	assert.deepEqual(await read({ error: "host-busy" }), { error: "host-busy" });
	assert.deepEqual(await read({ error: "whatever it says" }), { error: "host-unavailable" });
	const { redis } = bus();
	assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a", timeoutMs: 20 }), { error: "host-unavailable" });
	assert.deepEqual(await readHostArtifactsList({ redis, host: "../x" }), { error: "host-unavailable" });
	assert.deepEqual(await readHostArtifactsList({ redis: { duplicate() { throw new Error("gone"); } }, host: "worker-a" }), { error: "host-unavailable" });
});

test("a host of the release before the list refuses it, which reads as an earlier version", async () => {
	const store = tempDir("pi-artifacts-list-");
	run(store, "a", T0, [file("a.txt")]);
	const { redis } = bus();
	const service = await serve563({ redis, host: "worker-a", storeDir: store });
	try {
		assert.deepEqual(await readHostArtifactsList({ redis, host: "worker-a" }), { error: "host-earlier" });
		assert.equal((await readHostArtifactsManifest({ redis, host: "worker-a", jobId: "a" })).manifest.jobId, "a", "and still answers what it knows");
	} finally {
		await service.close();
	}
});

test("the order is the newest first, then whose, then the name", () => {
	const e = (at, whose, name) => ({ at: iso(at), ...whose, name });
	const sorted = [e(T0, { run: "b" }, "a"), e(T0, { run: "a" }, "b"), e(T0, { run: "a" }, "a"), e(T0, { resident: "zed" }, "z"), e(T0 + 1, { run: "z" }, "z")].sort(keptOrder);
	assert.deepEqual(sorted.map((x) => `${x.run ?? x.resident}/${x.name}`), ["z/z", "zed/z", "a/a", "a/b", "b/a"]);
	const clocks = [e(T0 + 3 * MIN, { run: "c" }, "a"), e(T0 + 2 * MIN, { run: "b" }, "a"), e(T0 - MIN, { run: "a" }, "a")];
	assert.deepEqual(clocks.toSorted((a, b) => keptOrder(a, b, T0 + MIN)).map((x) => x.run), ["b", "a", "c"], "by the reader's clock");
});

const valkeyUrl = process.env.VALKEY_TEST_URL;
test("live: a list crosses a real Valkey's pub/sub, and no key is written", { skip: valkeyUrl ? false : "VALKEY_TEST_URL is not set" }, async () => {
	const { makeRedisClient } = await import("../src/connection.mjs");
	const redis = makeRedisClient(valkeyUrl);
	redis.on("error", () => {});
	const host = `artifacts-list-${randomBytes(6).toString("hex")}`;
	const store = tempDir("pi-artifacts-list-");
	run(store, "a", T0, [file("a.txt")]);
	let service = null;
	try {
		service = await serveArtifacts({ redis, host, storeDir: store });
		assert.deepEqual((await readHostArtifactsList({ redis, host })).list.entries.map((e) => e.name), ["a.txt"]);
		assert.deepEqual(await redis.keys("artifacts:*"), []);
	} finally {
		await service?.close();
		await redis.quit().catch(() => redis.disconnect());
	}
});
