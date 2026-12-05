import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ARTIFACTS_REPLY_PREFIX, ARTIFACTS_REQUEST_PREFIX, openHostArtifactTransfer, readHostArtifactsManifest, serveArtifacts } from "../src/artifacts-channel.mjs";
import { ARTIFACT_RUN_DIR_RE, RESIDENT_PAGES_STORE, artifactRunDirOf, residentPagesDirOf, residentPagesManifestOf } from "../src/artifacts-record.mjs";
import { makeArtifactsReaper } from "../src/artifacts.mjs";
import { RESIDENT_PAGES_LEFTOVER_MS, RESIDENT_PAGES_READ_MS, keepResidentPages, makeResidentPagesReaper, makeResidentPagesRuntime, readResidentPageFile, readResidentPagesManifest, residentPagesLimits, residentPagesStoreOf } from "../src/resident-pages.mjs";
import { RESIDENT_PAGE_MAX_BYTES, residentPageMaxBytes } from "../src/resident-page.mjs";

// A resident's pages (issue #1162, INT-ARTIFACTS-STORE-CONTRACT "A resident's pages"): its /pages folder read on a
// cadence into a store of its own under the artifacts store, by the artifacts rules, with the rules a live writer needs
// (temporary names, a file changing while it is read), the store's own reaper, and the artifacts channel's resident kind.

const NOW = Date.parse("2026-11-30T09:00:00.000Z");
const DAY = 24 * 3600 * 1000;
const MiB = 1024 * 1024;
const LIMITS = residentPagesLimits(null, { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 });
const KEY = "sk-or-test-0123456789abcdef";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** A resident's pages folder and an artifacts store, both fresh. */
function setup() {
	const dir = tempDir("pi-resident-pages-dir-");
	const artifactsDir = tempDir("pi-resident-pages-store-");
	return { dir, artifactsDir, store: residentPagesStoreOf(artifactsDir, "triage") };
}
const keep = (s, over = {}) => keepResidentPages({ dir: s.dir, artifactsDir: s.artifactsDir, name: "triage", limits: LIMITS, now: () => NOW, ...over });
const manifestOf = (s) => readResidentPagesManifest(s.artifactsDir, "triage").manifest;
const keptBytes = (s, name) => fs.readFileSync(join(s.store, "files", name));

test("the limits are the smaller of the entry's and the host's, the total the host's per-run total; a host of 0 files keeps none (#1162)", () => {
	assert.deepEqual(residentPagesLimits(null, { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }), { maxFiles: 20, maxFileBytes: 10 * MiB, maxTotalBytes: 25 * MiB });
	assert.deepEqual(residentPagesLimits({ maxFiles: 5, maxFileMb: 2 }, { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }), { maxFiles: 5, maxFileBytes: 2 * MiB, maxTotalBytes: 25 * MiB });
	assert.deepEqual(residentPagesLimits({ maxFiles: 50, maxFileMb: 100 }, { maxFiles: 20, maxFileMb: 10, maxRunMb: 4 }), { maxFiles: 20, maxFileBytes: 4 * MiB, maxTotalBytes: 4 * MiB }, "an entry never widens the host");
	assert.equal(residentPagesLimits({ maxFiles: 5 }, { maxFiles: 0, maxFileMb: 10, maxRunMb: 25 }).maxFiles, 0);
	assert.equal(RESIDENT_PAGES_READ_MS, 60_000);
});

test("a pass keeps the folder's files by content, cleans text of the resident's secrets, drops a binary that holds one, and skips temporary names and page.json unsaid (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "overview.html"), `<!doctype html><h1>Open</h1><p>key ${KEY}</p>\n`);
	fs.writeFileSync(join(s.dir, "chart.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]));
	fs.writeFileSync(join(s.dir, "dump.bin"), Buffer.concat([Buffer.from([0, 1, 2]), Buffer.from(KEY)]));
	fs.writeFileSync(join(s.dir, ".overview.html.tmp"), "half written");
	fs.writeFileSync(join(s.dir, "page.json"), "{}");
	fs.writeFileSync(join(s.dir, "bad name.txt"), "x");
	fs.symlinkSync("/etc/hosts", join(s.dir, "hosts.txt"));
	fs.mkdirSync(join(s.dir, "folder"));
	const got = keep(s, { secretValues: [KEY] });
	assert.deepEqual(got, { kept: 2, left: 0, bytes: got.bytes, dropped: { name: 1, secret: 1, type: 2 }, changed: 0, wrote: true });
	const m = manifestOf(s);
	assert.deepEqual(m.files.map((f) => [f.name, f.type, f.scrubbed, f.leftAt]), [["chart.png", "image/png", false, null], ["overview.html", "text/plain", true, null]], "HTML is kept as text: the console decides at serve time");
	assert.equal(m.files.some((f) => f.name === "page.json" || f.name.startsWith(".")), false, "page.json is reserved and a temporary name is never kept");
	assert.doesNotMatch(keptBytes(s, "overview.html").toString(), new RegExp(KEY), "the key is cleaned out");
	assert.equal(m.files.find((f) => f.name === "overview.html").sha256, sha(keptBytes(s, "overview.html")));
	assert.deepEqual([m.resident, m.readAt, m.maxFiles], ["triage", new Date(NOW).toISOString(), 20]);
	assert.equal(fs.statSync(s.store).mode & 0o777, 0o700);
});

test("the count, the size and the total are held, in name order (#1162)", () => {
	const s = setup();
	for (const n of ["a", "b", "c"]) fs.writeFileSync(join(s.dir, `${n}.txt`), n.repeat(600 * 1024));
	fs.writeFileSync(join(s.dir, "0big.txt"), "x".repeat(2 * MiB));
	const got = keep(s, { limits: { maxFiles: 2, maxFileBytes: 1 * MiB, maxTotalBytes: 25 * MiB } });
	assert.deepEqual([got.kept, got.dropped], [2, { size: 1, count: 1 }]);
	assert.deepEqual(manifestOf(s).files.map((f) => f.name), ["a.txt", "b.txt"]);
	const empty = setup();
	fs.rmSync(empty.dir, { recursive: true });
	assert.deepEqual(keep(empty), { kept: 0, left: 0, bytes: 0, dropped: {}, changed: 0, wrote: true }, "no folder: a manifest that holds nothing");
	const t = setup();
	for (const n of ["a", "b"]) fs.writeFileSync(join(t.dir, `${n}.txt`), n.repeat(600 * 1024));
	assert.deepEqual(keep(t, { limits: { maxFiles: 20, maxFileBytes: MiB, maxTotalBytes: MiB } }).dropped, { total: 1 });
});

test("a file written while it is read is not kept from that read: its earlier copy stays, and the next pass takes the new one (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "status.txt"), "first\n");
	const seen = new Map();
	keep(s, { seen });
	const firstSha = manifestOf(s).files[0].sha256;
	fs.writeFileSync(join(s.dir, "status.txt"), "second version\n");
	// An fs whose second fstat of the open file says it grew: the writer appended while the bytes were read.
	let fstats = 0;
	const moving = { ...fs, fstatSync: (fd) => { const st = fs.fstatSync(fd); fstats += 1; return fstats === 2 ? { ...st, isFile: () => true, size: st.size + 5, mtimeMs: st.mtimeMs, ino: st.ino } : st; } };
	const got = keep(s, { seen, fs: moving });
	assert.deepEqual([got.changed, got.kept], [1, 1]);
	assert.equal(manifestOf(s).files[0].sha256, firstSha, "the earlier copy stays");
	assert.equal(keptBytes(s, "status.txt").toString(), "first\n");
	const after = keep(s, { seen, now: () => NOW + 60_000 });
	assert.equal(after.changed, 0);
	assert.equal(keptBytes(s, "status.txt").toString(), "second version\n");
	assert.equal(manifestOf(s).files[0].changedAt, new Date(NOW + 60_000).toISOString(), "the time is when its content changed");
	// A first sight that is caught changing keeps nothing of that name until a pass reads it whole.
	const fresh = setup();
	fs.writeFileSync(join(fresh.dir, "new.txt"), "x");
	fstats = 0;
	assert.deepEqual([keep(fresh, { fs: moving }).kept, manifestOf(fresh).files.length], [0, 0]);
});

test("a pass whose store write fails remembers none of its reads: the store keeps its old copy that pass, and the next pass reads the changed file again and keeps it (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "status.txt"), "first\n");
	const seen = new Map();
	keep(s, { seen });
	fs.writeFileSync(join(s.dir, "status.txt"), "second version\n");
	// A disk that is full while the new folder is staged beside the store: the pass fails before any rename.
	const logs = [];
	const full = { ...fs, mkdirSync: (path, opts) => (String(path).includes(".tmp-") ? (() => { throw Object.assign(new Error("no room"), { code: "ENOSPC" }); })() : fs.mkdirSync(path, opts)) };
	assert.equal(keep(s, { seen, fs: full, now: () => NOW + 60_000, log: (event, fields) => logs.push([event, fields]) }), null);
	assert.deepEqual(logs, [["resident_pages_not_kept", { name: "triage", code: "ENOSPC" }]]);
	assert.equal(keptBytes(s, "status.txt").toString(), "first\n", "the store as it was");
	const after = keep(s, { seen, now: () => NOW + 120_000 });
	assert.equal(after.wrote, true, "read again, and written");
	assert.equal(keptBytes(s, "status.txt").toString(), "second version\n");
	assert.equal(manifestOf(s).files[0].sha256, sha(Buffer.from("second version\n")));
});

test("an unchanged file is not read again: a quiet pass rewrites the manifest alone, and keeps every copy as it was (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "a.txt"), "alpha\n");
	const seen = new Map();
	assert.equal(keep(s, { seen }).wrote, true);
	let opened = 0;
	const counting = { ...fs, openSync: (...args) => { if (String(args[0]).startsWith(s.dir)) opened += 1; return fs.openSync(...args); } };
	const quiet = keep(s, { seen, fs: counting, now: () => NOW + 60_000 });
	assert.deepEqual([quiet.wrote, quiet.kept, opened], [false, 1, 0]);
	assert.equal(manifestOf(s).readAt, new Date(NOW + 60_000).toISOString());
	assert.equal(manifestOf(s).files[0].changedAt, new Date(NOW).toISOString());
});

test("a name the resident no longer keeps stays for the retention after it left, the folder's files first within the limits, then goes (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "old.txt"), "old\n");
	fs.writeFileSync(join(s.dir, "keep.txt"), "keep\n");
	const seen = new Map();
	keep(s, { seen, retentionDays: 2 });
	fs.rmSync(join(s.dir, "old.txt"));
	const left = keep(s, { seen, retentionDays: 2, now: () => NOW + DAY });
	assert.deepEqual([left.kept, left.left], [1, 1]);
	const gone = manifestOf(s).files.find((f) => f.name === "old.txt");
	assert.deepEqual([gone.leftAt, gone.keepUntil], [new Date(NOW + DAY).toISOString(), new Date(NOW + 3 * DAY).toISOString()]);
	assert.equal(keptBytes(s, "old.txt").toString(), "old\n", "its last copy");
	assert.deepEqual(keep(s, { seen, retentionDays: 2, now: () => NOW + 3 * DAY }).left, 0, "past its time");
	assert.equal(fs.existsSync(join(s.store, "files", "old.txt")), false);
	// Within the count: a folder at its limit leaves no room for what left.
	const c = setup();
	fs.writeFileSync(join(c.dir, "x.txt"), "x");
	keep(c, { retentionDays: 2 });
	fs.rmSync(join(c.dir, "x.txt"));
	fs.writeFileSync(join(c.dir, "y.txt"), "y");
	assert.deepEqual(keep(c, { retentionDays: 2, limits: { ...LIMITS, maxFiles: 1 } }), { kept: 1, left: 0, bytes: 1, dropped: {}, changed: 0, wrote: true });
});

test("PI_ARTIFACTS_MAX_FILES=0 keeps no file, and the manifest says the host keeps none (#1162)", () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "a.txt"), "a");
	keep(s);
	const off = keep(s, { limits: residentPagesLimits(null, { maxFiles: 0, maxFileMb: 10, maxRunMb: 25 }) });
	assert.deepEqual([off.kept, off.left, off.dropped], [0, 0, {}]);
	assert.deepEqual([manifestOf(s).maxFiles, manifestOf(s).files], [0, []]);
	assert.deepEqual(fs.readdirSync(join(s.store, "files")), []);
});

test("the store is never a run's: no run id names it, and the runs' reaper, an older one's rule included, never touches it (#1162)", async () => {
	assert.equal(ARTIFACT_RUN_DIR_RE.test(RESIDENT_PAGES_STORE), false, "the leading dot fails the run folder pattern every release reaps by");
	assert.equal(artifactRunDirOf(RESIDENT_PAGES_STORE), null);
	assert.equal(RESIDENT_PAGES_STORE, ".residents");
	const s = setup();
	fs.writeFileSync(join(s.dir, "a.txt"), "a");
	keep(s);
	const old = Date.now() - 400 * DAY;
	fs.utimesSync(join(s.artifactsDir, RESIDENT_PAGES_STORE), old / 1000, old / 1000);
	const reaped = await makeArtifactsReaper({ storeDir: s.artifactsDir, retentionDays: 1, now: () => NOW + 30 * DAY })();
	assert.deepEqual(reaped, { removed: 0 });
	assert.equal(fs.existsSync(join(s.store, "files", "a.txt")), true);
});

test("its own reaper: a leftover after an hour, a resident this host no longer keeps pages for after the retention, what left at its time; nothing of a resident when the entries could not be read (#1162)", async () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "a.txt"), "a");
	fs.writeFileSync(join(s.dir, "b.txt"), "b");
	const seen = new Map();
	keep(s, { seen, retentionDays: 3 });
	fs.rmSync(join(s.dir, "b.txt"));
	keep(s, { seen, retentionDays: 3, now: () => NOW + DAY });
	const leftover = join(s.artifactsDir, RESIDENT_PAGES_STORE, ".tmp-triage-0123456789ab");
	fs.mkdirSync(leftover);
	fs.utimesSync(leftover, (NOW + DAY) / 1000, (NOW + DAY) / 1000);
	const at = (ms) => makeResidentPagesReaper({ storeDir: s.artifactsDir, retentionDays: 3, served: () => ["triage"], now: () => ms });
	assert.deepEqual(await at(NOW + DAY)(), { removed: 0 }, "nothing is past its time");
	assert.deepEqual(await at(NOW + DAY + RESIDENT_PAGES_LEFTOVER_MS + 1000)(), { removed: 1 }, "the leftover, after an hour");
	assert.equal(fs.existsSync(leftover), false, "the leftover went");
	assert.deepEqual(manifestOf(s).files.map((f) => f.name), ["a.txt", "b.txt"]);
	assert.deepEqual(await at(NOW + 4 * DAY + 1000)(), { removed: 1 }, "b.txt, three days after it left");
	assert.deepEqual(manifestOf(s).files.map((f) => f.name), ["a.txt"]);
	assert.equal(fs.existsSync(join(s.store, "files", "b.txt")), false);
	// Not kept here any more: gone after the retention from its last read, and never while the entries are unread.
	const t = setup();
	fs.writeFileSync(join(t.dir, "a.txt"), "a");
	keep(t);
	const moved = (served, ms) => makeResidentPagesReaper({ storeDir: t.artifactsDir, retentionDays: 3, served, now: () => ms })();
	assert.deepEqual(await moved(() => [], NOW + 2 * DAY), { removed: 0 });
	assert.deepEqual(await moved(() => null, NOW + 9 * DAY), { removed: 0 }, "entries that could not be read remove no resident's pages");
	assert.deepEqual(await moved(() => { throw new Error("x"); }, NOW + 9 * DAY), { removed: 0 });
	assert.deepEqual(await moved(() => [], NOW + 9 * DAY), { removed: 1 });
	assert.equal(fs.existsSync(t.store), false);
});

test("the runtime reads an entry with pages only, from its own pages folder, under the smaller limits (#1162)", () => {
	const residentsDir = tempDir("pi-resident-pages-residents-");
	const artifactsDir = tempDir("pi-resident-pages-store-");
	const runtime = makeResidentPagesRuntime({ residentsDir, storeDir: artifactsDir, limits: { maxFiles: 20, maxFileMb: 10, maxRunMb: 25 }, now: () => NOW });
	fs.mkdirSync(join(residentsDir, "triage", "pages"), { recursive: true });
	for (const n of ["a", "b", "c"]) fs.writeFileSync(join(residentsDir, "triage", "pages", `${n}.txt`), n);
	assert.equal(runtime.read({ name: "triage" }), null, "no pages, nothing read");
	assert.deepEqual(runtime.read({ name: "triage", pages: { maxFiles: 2, maxFileMb: null } }).dropped, { count: 1 });
	assert.equal(makeResidentPagesRuntime({ residentsDir, storeDir: "" }).read({ name: "triage", pages: {} }), null);
});

test("the manifest's validator takes exactly its shape, and a resident's folder is named only by a resident's name (#1162)", () => {
	const good = { v: 1, resident: "triage", readAt: "2026-11-30T09:00:00.000Z", maxFiles: 20, files: [{ name: "a.txt", size: 1, sha256: "a".repeat(64), type: "text/plain", scrubbed: false, changedAt: "2026-11-30T09:00:00.000Z", leftAt: null, keepUntil: null }], dropped: { count: 1 } };
	assert.deepEqual(residentPagesManifestOf(JSON.stringify(good)), good);
	for (const [why, bad] of [["a newer version", { ...good, v: 2 }], ["no resident", { ...good, resident: "pi-x" }], ["page.json listed", { ...good, files: [{ ...good.files[0], name: "page.json" }] }], ["an unknown type", { ...good, files: [{ ...good.files[0], type: "text/html" }] }], ["a bad time", { ...good, files: [{ ...good.files[0], leftAt: "yesterday" }] }], ["an unknown drop", { ...good, dropped: { other: 1 } }], ["a negative count", { ...good, maxFiles: -1 }]]) assert.equal(residentPagesManifestOf(JSON.stringify(bad)), null, why);
	assert.equal(residentPagesDirOf("triage"), ".residents/triage");
	for (const name of ["../x", "pi-x", "a--b", ".residents", "Triage", ""]) assert.equal(residentPagesDirOf(name), null, name);
});

/** A pub/sub that delivers in process, as Valkey would (artifacts-channel.test.mjs's). */
function bus() {
	const clients = new Set();
	const make = () => {
		const c = new EventEmitter();
		c.channels = new Set();
		clients.add(c);
		c.duplicate = make;
		c.subscribe = async (channel) => { c.channels.add(channel); };
		c.publish = async (channel, body) => { for (const peer of clients) if (peer.channels.has(channel)) peer.emit("message", channel, body); };
		c.disconnect = () => clients.delete(c);
		return c;
	};
	return { redis: make(), clients };
}

test("the channel's resident kind: a resident's pages manifest and a file cross from the host that keeps them; a run's request and a resident's never cross (#1162)", async () => {
	const s = setup();
	fs.writeFileSync(join(s.dir, "overview.html"), "<!doctype html><p>hello</p>\n");
	keep(s);
	const { redis } = bus();
	const service = await serveArtifacts({ redis, host: "mini2", storeDir: s.artifactsDir });
	try {
		const read = await readHostArtifactsManifest({ redis, host: "mini2", resident: "triage" });
		assert.deepEqual(read, { manifest: manifestOf(s) });
		const entry = read.manifest.files[0];
		const transfer = await openHostArtifactTransfer({ redis, host: "mini2", resident: "triage" });
		const chunk = await transfer.chunk({ name: entry.name, sha256: entry.sha256, offset: 0 });
		assert.equal(chunk.last, true);
		assert.equal(chunk.data.toString(), "<!doctype html><p>hello</p>\n");
		transfer.close();
		assert.deepEqual(await readHostArtifactsManifest({ redis, host: "mini2", resident: "labeler" }), { missing: true });
		assert.deepEqual(await readHostArtifactsManifest({ redis, host: "mini2", jobId: "triage" }), { missing: true }, "a run of that name is no resident's folder");
		assert.deepEqual(await readHostArtifactsManifest({ redis, host: "mini2", resident: "pi-x" }), { error: "invalid-request" }, "refused before it is asked");
	} finally {
		await service.close();
	}
});

test("a host of an earlier release answers a resident's request invalid-request, which the readers say as host-earlier; a run's stays as it came (#1162)", async () => {
	const { redis } = bus();
	// The rule a host from before issue #1162 holds a request to: a run, and nothing else.
	const sub = redis.duplicate();
	sub.on("message", (_channel, body) => {
		const m = JSON.parse(body);
		void redis.publish(ARTIFACTS_REPLY_PREFIX + m.id, JSON.stringify(typeof m.run === "string" ? { missing: true } : { error: "invalid-request" }));
	});
	await sub.subscribe(`${ARTIFACTS_REQUEST_PREFIX}mini1`);
	assert.deepEqual(await readHostArtifactsManifest({ redis, host: "mini1", resident: "triage", timeoutMs: 500 }), { error: "host-earlier" });
	const transfer = await openHostArtifactTransfer({ redis, host: "mini1", resident: "triage" });
	assert.deepEqual(await transfer.chunk({ name: "a.txt", sha256: "a".repeat(64), offset: 0, timeoutMs: 500 }), { error: "host-earlier" });
	transfer.close();
	assert.deepEqual(await readHostArtifactsManifest({ redis, host: "mini1", jobId: "gh-1", timeoutMs: 500 }), { missing: true });
	sub.disconnect();
});

test("a request naming both a run and a resident, or a resident's with a run's keys, gets invalid-request (#1162)", async () => {
	const s = setup();
	const { redis } = bus();
	const service = await serveArtifacts({ redis, host: "mini2", storeDir: s.artifactsDir });
	const ask = async (body) => {
		const sub = redis.duplicate();
		const got = [];
		sub.on("message", (_c, text) => got.push(JSON.parse(text)));
		await sub.subscribe(ARTIFACTS_REPLY_PREFIX + body.id);
		await redis.publish(`${ARTIFACTS_REQUEST_PREFIX}mini2`, JSON.stringify(body));
		for (let i = 0; got.length === 0 && i < 500; i++) await new Promise((r) => setTimeout(r, 2));
		sub.disconnect();
		return got[0];
	};
	try {
		assert.deepEqual(await ask({ id: "1".repeat(32), run: "gh-1", resident: "triage", op: "manifest" }), { error: "invalid-request" });
		assert.deepEqual(await ask({ id: "2".repeat(32), resident: "triage", op: "manifest", extra: 1 }), { error: "invalid-request" });
		assert.deepEqual(await ask({ id: "3".repeat(32), resident: 7, op: "manifest" }), { error: "invalid-request" });
		assert.deepEqual(await ask({ id: "4".repeat(32), resident: "triage", op: "manifest" }), { missing: true });
	} finally {
		await service.close();
	}
});

test("the living page's file is read whatever the store keeps: absent, too big unread, a link refused, written while read waits, and the runtime hands it back (#1164)", () => {
	const s = setup();
	assert.deepEqual(readResidentPageFile(s.dir), { absent: true });
	fs.writeFileSync(join(s.dir, "page.json"), "{}");
	assert.deepEqual(readResidentPageFile(s.dir), { bytes: Buffer.from("{}") });
	fs.writeFileSync(join(s.dir, "page.json"), "x".repeat(RESIDENT_PAGE_MAX_BYTES + 1));
	let opened = 0;
	assert.deepEqual(readResidentPageFile(s.dir, { fs: { ...fs, openSync: (...a) => (opened++, fs.openSync(...a)) } }), { tooBig: true });
	assert.equal(opened, 0, "a page past the limit is never read");
	fs.rmSync(join(s.dir, "page.json"));
	fs.symlinkSync("/etc/hosts", join(s.dir, "page.json"));
	assert.deepEqual(readResidentPageFile(s.dir), { unreadable: "not-a-file" });
	fs.rmSync(join(s.dir, "page.json"));
	fs.writeFileSync(join(s.dir, "page.json"), "{}");
	let fstats = 0;
	const moving = { ...fs, fstatSync: (fd) => { const st = fs.fstatSync(fd); fstats += 1; return fstats === 2 ? { ...st, isFile: () => true, ino: st.ino, size: st.size, mtimeMs: st.mtimeMs + 1 } : st; } };
	assert.deepEqual(readResidentPageFile(s.dir, { fs: moving }), { changing: true });
	// The runtime reads it beside the files, also on a host that keeps none.
	const residentsDir = tempDir("pi-resident-page-residents-");
	fs.mkdirSync(join(residentsDir, "triage", "pages"), { recursive: true });
	fs.writeFileSync(join(residentsDir, "triage", "pages", "page.json"), "{}");
	const off = makeResidentPagesRuntime({ residentsDir, storeDir: tempDir("pi-resident-page-store-"), limits: { maxFiles: 0, maxFileMb: 10, maxRunMb: 25 }, now: () => NOW });
	assert.deepEqual(off.read({ name: "triage", pages: {} }).page, { bytes: Buffer.from("{}") });
});

test("the living page's file is read to the bound its entry's questions set: 64 KiB without them, 64 KiB and 8 KiB per question block a page may hold with them, past which it is not read (#1166)", () => {
	const residentsDir = tempDir("pi-resident-page-residents-");
	const dir = join(residentsDir, "triage", "pages");
	fs.mkdirSync(dir, { recursive: true });
	const runtime = makeResidentPagesRuntime({ residentsDir, storeDir: tempDir("pi-resident-page-store-"), limits: { maxFiles: 0, maxFileMb: 10, maxRunMb: 25 }, now: () => NOW });
	const asks = { name: "triage", pages: { questions: true } };
	const quiet = { name: "triage", pages: {} };
	const bigger = Buffer.alloc(RESIDENT_PAGE_MAX_BYTES + 1, 0x20);
	fs.writeFileSync(join(dir, "page.json"), bigger);
	assert.deepEqual(runtime.read(quiet).page, { tooBig: true });
	assert.deepEqual(runtime.read(asks).page, { bytes: bigger }, "read, and judged by its own count of questions");
	const most = residentPageMaxBytes({ questions: true });
	fs.writeFileSync(join(dir, "page.json"), Buffer.alloc(most, 0x20));
	assert.equal(runtime.read(asks).page.bytes.length, most);
	fs.writeFileSync(join(dir, "page.json"), Buffer.alloc(most + 1, 0x20));
	assert.deepEqual(runtime.read(asks).page, { tooBig: true }, "past the hard bound, never read");
	assert.deepEqual(readResidentPageFile(dir), { tooBig: true }, "the reader's own default is the 64 KiB");
});
