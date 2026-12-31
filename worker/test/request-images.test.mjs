import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import * as channel from "../src/artifacts-channel.mjs";
import { artifactsComment, artifactsCommentText } from "../src/artifacts-comment.mjs";
import { ARTIFACT_IMAGE_TYPES, ARTIFACT_NAME_RE, ARTIFACTS_MANIFEST_FIELD_VERSIONS, ARTIFACTS_MANIFEST_FILE_FIELDS, ARTIFACTS_MANIFEST_VERSION, artifactFilesOf, artifactsManifestOf, REQUEST_IMAGE_HELD } from "../src/artifacts-record.mjs";
import { artifactLimitsOf, artifactTypeOf, collectArtifacts, makeArtifactsReaper, makeArtifactsRuntime } from "../src/artifacts.mjs";
import { makeProcessor } from "../src/index.mjs";
import { askDigestOf, questionFileText } from "../src/question-contract.mjs";
import { makeRedactor } from "../src/redact-secrets.mjs";
import { APPROVAL_FILE, approvalFileText, REQUEST_IMAGE_FILE_RE, requestCounts } from "../src/request-contract.mjs";
import { scrubRequest } from "../src/request-fields.mjs";
import { requestedFiles, settleRequestImages } from "../src/request-images.mjs";
import { buildRecord, requestRecordOf } from "../src/run-history.mjs";
import { versionTableProblems } from "../src/store-version.mjs";
import * as channel563 from "./fixtures/artifacts-5.6.3/artifacts-channel.mjs";
import { artifactsManifestOf as manifestOf563 } from "./fixtures/artifacts-5.6.3/artifacts-record.mjs";
import { withDeferRecords } from "./helpers/defer-redis.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/**
 * Issue #1405, the worker's half: which of an attempt's files its request names, the mark each gets in the store's manifest
 * from its first write, the version that makes a reader of an earlier release refuse rather than serve, what is held back
 * and how it is counted, and that the forge's comment names none of them. `fixtures/artifacts-5.6.3/` is that release's own
 * reader and channel, copied from its tag as they were, so the refusal is the shipped code's and not this test's idea of it.
 */

const NOW = Date.UTC(2026, 11, 13, 9, 0, 0);
const GITHUB = { kind: "github", base: "https://github.com", repo: "o/r" };
const SECRET = "sk-live-0123456789abcdef";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("pixels")]);
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.from("pixels")]);
const SVG = '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const limits = artifactLimitsOf({ maxFiles: 20, maxFileMb: 1, maxRunMb: 5 });

function keep(files, { requested = null, jobId = "gh-1", storeDir = tempDir("pi-request-images-store-"), ...over } = {}) {
	const dir = tempDir("pi-request-images-job-");
	for (const [name, bytes] of Object.entries(files)) writeFileSync(join(dir, name), bytes);
	const counts = collectArtifacts({ dir, storeDir, jobId, limits, retentionDays: 14, now: () => NOW, requested, ...over });
	const text = readFileSync(join(storeDir, jobId, "manifest.json"), "utf8");
	return { counts, storeDir, text, manifest: JSON.parse(text) };
}
const named = (...names) => ({ names, every: false });

test("a file the request names is marked in the manifest it is kept by, whatever its type; a run that names none writes the version 1 it always did", () => {
	const marked = keep({ "shot.png": PNG, "flow.svg": SVG, "report.txt": "14 passed\n" }, { requested: named("shot.png", "flow.svg", "gone.png") });
	assert.equal(marked.manifest.v, 2);
	assert.deepEqual(marked.manifest.files.map((f) => [f.name, f.request]), [["flow.svg", true], ["report.txt", undefined], ["shot.png", true]]);
	assert.deepEqual(marked.counts, { kept: 3, bytes: marked.counts.bytes, dropped: {} }, "the record's facts are numbers, the marked files among them");
	const plain = keep({ "shot.png": PNG, "report.txt": "14 passed\n" });
	assert.equal(plain.manifest.v, 1);
	assert.deepEqual(keep({ "shot.png": PNG, "report.txt": "14 passed\n" }, { requested: named() }).text, plain.text, "byte for byte");
	assert.deepEqual(keep({ "shot.png": PNG, "report.txt": "14 passed\n" }, { requested: named("other.png") }).text, plain.text, "a name it did not keep marks nothing");
	assert.deepEqual(manifestOf563(plain.text), artifactsManifestOf(plain.text), "what an earlier release reads, as it reads it");
	const every = keep({ "shot.png": PNG, "report.txt": "x\n" }, { requested: { names: [], every: true } });
	assert.ok(every.manifest.files.every((f) => f.request === true), "a request that could not be read marks every file");
	assert.equal(every.manifest.requestUnread, true, "and the manifest says that is why");
	assert.equal("requestUnread" in marked.manifest, false);
	// The agent wrote Shot.PNG and named shot.png: not the file the request names, so not drawn, and still the one it means.
	const near = keep({ "Shot.PNG": PNG, "report.txt": "x\n" }, { requested: named("shot.png") });
	assert.deepEqual(near.manifest.files.map((f) => [f.name, f.request ?? false]), [["Shot.PNG", true], ["report.txt", false]]);
});

test("the manifest's readers keep the mark, tell whose each file is, and refuse a manifest whose mark cannot be told", () => {
	const { text, manifest } = keep({ "shot.png": PNG, "report.txt": "x\n" }, { requested: named("shot.png") });
	const read = artifactsManifestOf(text);
	assert.equal(read.v, 2);
	assert.deepEqual(artifactFilesOf(read).files.map((f) => f.name), ["report.txt"]);
	assert.deepEqual(artifactFilesOf(read).requestFiles.map((f) => f.name), ["shot.png"]);
	assert.deepEqual(artifactFilesOf(null), { files: [], requestFiles: [] });
	assert.deepEqual(artifactsManifestOf(JSON.stringify(read)), read, "what the channel sends reads back as itself");
	const with_ = (over, mark = (f) => f) => JSON.stringify({ ...manifest, ...over, files: manifest.files.map(mark) });
	for (const bad of [with_({ v: 1 }), with_({ v: 3 }), with_({ v: "2" }), with_({ v: 0 }), with_({ v: undefined }), ...[false, "true", 1, null].map((request) => with_({}, (f) => (f.request ? { ...f, request } : f)))]) assert.equal(artifactsManifestOf(bad), null, bad.slice(0, 60));
	// Why every file is marked, where that is why: said by a manifest whose every file is, and by no other.
	const unread = keep({ "shot.png": PNG, "report.txt": "x\n" }, { requested: { names: [], every: true } });
	assert.equal(artifactsManifestOf(unread.text).requestUnread, true);
	assert.deepEqual(artifactFilesOf(artifactsManifestOf(unread.text)), { files: [], requestFiles: artifactsManifestOf(unread.text).files, requestUnread: true });
	assert.equal("requestUnread" in artifactFilesOf(read), false);
	for (const bad of [with_({ requestUnread: true }), JSON.stringify({ ...unread.manifest, requestUnread: false }), JSON.stringify({ ...unread.manifest, requestUnread: "true" })]) assert.equal(artifactsManifestOf(bad), null);
	assert.equal(ARTIFACTS_MANIFEST_VERSION, 2);
	assert.deepEqual(versionTableProblems(ARTIFACTS_MANIFEST_FIELD_VERSIONS, { known: ARTIFACTS_MANIFEST_FILE_FIELDS, version: ARTIFACTS_MANIFEST_VERSION }), []);
});

/** A pub/sub that delivers in process, as Valkey would. */
function bus() {
	const clients = new Set();
	const make = () => {
		const c = new EventEmitter();
		c.channels = new Set();
		clients.add(c);
		c.duplicate = make;
		c.subscribe = async (name) => { c.channels.add(name); };
		c.publish = async (name, body) => { for (const peer of clients) if (peer.channels.has(name)) peer.emit("message", name, body); };
		c.disconnect = () => clients.delete(c);
		return c;
	};
	return make();
}

test("a console or a host of 5.6.3 that meets a marked manifest refuses it: no name, no digest and no byte of any file", async () => {
	const { storeDir, text, manifest } = keep({ "shot.png": PNG, "report.txt": "x\n" }, { requested: named("shot.png") });
	assert.equal(manifestOf563(text), null, "its reader takes version 1 alone");
	const shot = manifest.files.find((f) => f.name === "shot.png");
	const redis = bus();
	const ask = async (reader, host) => ({
		manifest: await reader.readHostArtifactsManifest({ redis, host, jobId: "gh-1", timeoutMs: 500 }),
		chunk: async (args) => { const t = await reader.openHostArtifactTransfer({ redis, host, jobId: "gh-1" }); try { return await t.chunk({ name: shot.name, sha256: shot.sha256, offset: 0, timeoutMs: 500, ...args }); } finally { t.close(); } },
	});
	const now_ = await channel.serveArtifacts({ redis, host: "now", storeDir });
	const then = await channel563.serveArtifacts({ redis, host: "then", storeDir });
	try {
		// This release's host, an earlier console: the manifest it is sent is one its reader refuses.
		const older = await ask(channel563, "now");
		assert.deepEqual(older.manifest, { error: "artifacts-unreadable" });
		// Told the name and the digest some other way, it still gets nothing: its request does not say an operator asks.
		assert.deepEqual(await older.chunk(), { error: "artifacts-unreadable" });
		// An earlier host, this release's console (a worker rolled back under files a newer one kept).
		const newer = await ask(channel, "then");
		assert.deepEqual(newer.manifest, { error: "artifacts-unreadable" });
		assert.deepEqual(await newer.chunk(), { error: "artifacts-unreadable" });
		assert.deepEqual(await newer.chunk({ operator: true }), { error: "invalid-request" });
		// Both of this release: the manifest comes marked, and a byte only to a request that says who asks.
		const own = await ask(channel, "now");
		assert.equal(own.manifest.manifest.files.find((f) => f.name === "shot.png").request, true);
		assert.deepEqual(await own.chunk(), { error: "artifacts-unreadable" });
		assert.ok((await own.chunk({ operator: true })).data.equals(PNG));
		const report = manifest.files.find((f) => f.name === "report.txt");
		assert.equal((await own.chunk({ name: report.name, sha256: report.sha256 })).data.toString(), "x\n", "a file no request named is sent as before");
	} finally {
		await now_.close();
		await then.close();
	}
});

test("the retention sweep takes a marked run's files at their time, as any run's", async () => {
	const { storeDir } = keep({ "shot.png": PNG }, { requested: named("shot.png") });
	const sweep = (days) => makeArtifactsReaper({ storeDir, retentionDays: 14, now: () => NOW + days * 86_400_000 })();
	assert.deepEqual(await sweep(13), { removed: 0 });
	assert.deepEqual(await sweep(15), { removed: 1 });
	assert.equal(existsSync(join(storeDir, "gh-1")), false);
});

const details = (...images) => [{ title: "Which tests are left", body: "The 14 left all time out.", images }];
const ask = (request) => questionFileText({ ask: { key: "merge", cue: "decision", options: "free-text", question: "Merge now?", request } });

test("what an attempt's request names is read behind its signed digest, from either file; a request that cannot be read names every file", () => {
	const dir = tempDir("pi-request-images-session-");
	const prepared = { session: { hostDir: dir }, requestForge: GITHUB };
	const request = { details: [...details({ file: "a.png", caption: "One" }, { file: "b.png", caption: "Two" }), ...details({ file: "a.png", caption: "Again" })] };
	const text = ask(request);
	writeFileSync(join(dir, "question.json"), text);
	const asked = (digest, over = {}) => ({ askDigest: digest, exitReason: "awaiting-input", ...over });
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(text)), prepared }), { names: ["a.png", "b.png"], every: false });
	const live = { live: { hostDir: dir }, requestForge: GITHUB };
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(text)), prepared: live }).names, ["a.png", "b.png"], "a fresh run's folder too");
	const approval = { action: "budget-raise", toolCallId: "call-1" };
	const file = approvalFileText({ ...approval, summary: "Raise it?", request: { details: details({ file: "c.png", caption: "Three" }) } });
	writeFileSync(join(dir, APPROVAL_FILE), file);
	assert.deepEqual(requestedFiles({ result: { approvalDigest: askDigestOf(file), approval }, prepared }), { names: ["c.png"], every: false });
	// No digest, no request: an ordinary run, and one whose exit line was not signed.
	assert.deepEqual(requestedFiles({ result: { approval }, prepared }), { names: [], every: false });
	assert.deepEqual(requestedFiles({ result: null, prepared }), { names: [], every: false });
	const plain = ask(undefined);
	writeFileSync(join(dir, "question.json"), plain);
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(plain)), prepared }), { names: [], every: false });
	// A signed line that says a request was handed over, and a file that is not it, gone, or of another call: every file, and
	// why, for the one log line that says so.
	for (const [result, why] of [[asked("e".repeat(64)), "question-file-mismatch"], [{ approvalDigest: "e".repeat(64), approval }, "approval-file-mismatch"], [{ approvalDigest: askDigestOf(file), approval: { ...approval, toolCallId: "call-2" } }, "approval-file-other-call"]]) assert.deepEqual(requestedFiles({ result, prepared }), { names: [], every: true, why }, why);
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(text)), prepared: { session: { hostDir: join(dir, "none") }, requestForge: GITHUB } }), { names: [], every: true, why: "question-file-missing" });
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(text)), prepared: {} }), { names: [], every: true, why: "question-file-missing" });
	assert.deepEqual(requestedFiles({ result: asked(askDigestOf(text)), prepared: { get requestForge() { throw new Error("a fault of this code"); } } }), { names: [], every: true, why: "error" }, "a fault names every file too, and never fails the job");
	// A run that asked nothing and withdrew an earlier question signs the same digest: there is no request to have lost.
	for (const exitReason of [null, undefined, "awaiting-approval"]) assert.deepEqual(requestedFiles({ result: { askDigest: "e".repeat(64), exitReason }, prepared }), { names: [], every: false }, String(exitReason));
	const withdrew = questionFileText({ ask: null, withdraw: ["merge"] });
	writeFileSync(join(dir, "question.json"), withdrew);
	assert.deepEqual(requestedFiles({ result: { askDigest: askDigestOf(withdrew), exitReason: null }, prepared }), { names: [], every: false });
});

test("each image is settled by what the attempt kept: shown with its size, or held back by one word and counted by it", () => {
	const request = { priority: "high", details: details({ file: "shot.png", caption: "The run" }, { file: "flow.svg", caption: "The flow" }, { file: "notes.txt", caption: "Notes" }, { file: "gone.png", caption: "Gone" }, { file: "unmarked.png", caption: "Another attempt's" }), held: { secrets: 2, links: 1 } };
	const kept = { files: [{ name: "shot.png", size: 14, type: "image/png", svg: false, requested: true }, { name: "flow.svg", size: 9, type: "text/plain", svg: true, requested: true }, { name: "notes.txt", size: 9, type: "text/plain", svg: false, requested: true }, { name: "unmarked.png", size: 9, type: "image/png", svg: false, requested: false }] };
	const before = structuredClone(request);
	const out = settleRequestImages(request, { kept, host: "mini1" });
	assert.deepEqual(request, before, "the request handed in is not changed");
	assert.deepEqual(out.details[0].images, [
		{ file: "shot.png", caption: "The run", size: 14 },
		{ file: "flow.svg", caption: "The flow", held: "svg" },
		{ file: "notes.txt", caption: "Notes", held: "not-image" },
		{ file: "gone.png", caption: "Gone", held: "not-kept" },
		{ file: "unmarked.png", caption: "Another attempt's", held: "not-kept" },
	]);
	assert.deepEqual(out.held, { secrets: 2, links: 1, images: { svg: 1, "not-image": 1, "not-kept": 2 } });
	assert.equal(out.imagesHost, "mini1");
	assert.deepEqual(requestCounts(out), { priority: "high", blocks: 0, choices: 0, details: 1, links: 0, images: 1 }, "the record counts what is shown");
	const off = settleRequestImages({ details: details({ file: "shot.png", caption: "The run" }) }, { kept: null, host: "mini1" });
	assert.deepEqual(off, { details: details({ file: "shot.png", caption: "The run", held: "off" }), held: { secrets: 0, links: 0, images: { off: 1 } } }, "a worker that keeps no files holds every image back, and names no host");
	assert.equal("images" in requestCounts(off), false);
	const none = { priority: "low", details: [{ title: "t", body: "b" }] };
	assert.equal(settleRequestImages(none, { kept, host: "mini1" }), none, "a request without images is as it was");
	// Issue #1704: an always-on automation's keeper says itself why it kept no picture of that name.
	const own = settleRequestImages({ details: details({ file: "a.png", caption: "A" }, { file: "b.png", caption: "B" }, { file: "c.png", caption: "C" }) }, { kept: { files: [], why: new Map([["a.png", "size"], ["b.png", "full"], ["c.png", "leaks"]]) }, host: "mini1" });
	assert.deepEqual(own.held.images, { size: 1, full: 1, leaks: 1 });
	const words = new Set([...Object.keys(out.held.images), ...Object.keys(own.held.images), "off", "secret"]);
	assert.deepEqual([...words].sort(), [...REQUEST_IMAGE_HELD].sort(), "every word has its case here");
	const contract = /- \*\*A detail's images \(AMENDED 2026-12-13, #1405\)\*\*: a detail may carry[^]*?\n- \*\*Traces/.exec(readFileSync(new URL("../../specs/interfaces.md", import.meta.url), "utf8"))[0];
	for (const word of REQUEST_IMAGE_HELD) assert.ok(contract.includes(`\`${word}\``), `INT-REQUEST-FIELDS-CONTRACT names ${word}`);
});

test("an image's type is its bytes': a name says nothing, and every type a request may show is judged one", () => {
	const gif = Buffer.from("GIF89a..");
	const webp = Buffer.concat([Buffer.from("RIFF"), Buffer.alloc(4), Buffer.from("WEBP")]);
	assert.deepEqual([PNG, JPEG, gif, webp].map(artifactTypeOf).sort(), [...ARTIFACT_IMAGE_TYPES].sort());
	const files = { "page.png": "<!doctype html><script>1</script>", "photo.txt": JPEG, "drawing.png": SVG, "late.svg": "no markup here\n", "drawn.png": "\ufeff <!-- made by a tool -->\n<!DOCTYPE svg PUBLIC \"x\">\n<SVG width='1'></SVG>", "report.html": "<!doctype html><p>All 14:</p><svg width='1'></svg>", "zip.png": Buffer.from([0x50, 0x4b, 3, 4, 0]) };
	const prepared = { jobDir: tempDir("pi-request-images-run-") };
	const runtime = makeArtifactsRuntime({ storeDir: tempDir("pi-request-images-store-"), limits, retentionDays: 14, now: () => NOW });
	runtime.stage({ kind: "github" }, prepared);
	for (const [name, bytes] of Object.entries(files)) writeFileSync(join(prepared.artifactsDir, name), bytes);
	runtime.collect("gh-9", prepared, { requested: named(...Object.keys(files)) });
	const out = settleRequestImages({ details: details(...Object.keys(files).map((file) => ({ file, caption: "x" }))) }, { kept: prepared.keptFiles });
	assert.deepEqual(Object.fromEntries(out.details[0].images.map((i) => [i.file, i.held ?? "shown"])), { "page.png": "not-image", "photo.txt": "shown", "drawing.png": "svg", "late.svg": "svg", "drawn.png": "svg", "report.html": "not-image", "zip.png": "not-image" });
});

test("a caption is scrubbed as every text of a request is; a file name that holds a secret is held back whole, and said by count alone", () => {
	const redact = makeRedactor({ values: [SECRET] });
	const out = scrubRequest({ details: details({ file: "shot.png", caption: `The key ${SECRET} is in the log` }, { file: `${SECRET}.png`, caption: "Two" }) }, { redact, forge: GITHUB });
	assert.deepEqual(out.details[0].images, [{ file: "shot.png", caption: "The key [redacted] is in the log" }]);
	assert.deepEqual(out.held, { secrets: 2, links: 0, images: { secret: 1 } });
	assert.equal(JSON.stringify(out).includes(SECRET), false);
	const split = scrubRequest({ details: details({ file: "shot.png", caption: `The key ${SECRET.slice(0, 9)}\u200b${SECRET.slice(9)}\u{e0041}` }) }, { redact, forge: GITHUB });
	assert.equal(split.details[0].images[0].caption, "The key [redacted]", "a caption is cleaned of what nobody sees before the redactor looks, as every text is");
	assert.deepEqual(settleRequestImages(out, { kept: { files: [] } }).held.images, { secret: 1, "not-kept": 1 });
	const only = scrubRequest({ details: details({ file: `${SECRET}.png`, caption: "Two" }) }, { redact, forge: GITHUB });
	assert.equal("images" in only.details[0], false, "never an empty list: the stores' scripts would write it as an object");
	assert.equal(scrubRequest({ details: details({ file: "a.png", caption: "c".repeat(140) }) }, { redact: (t) => `${t}xx`.replace("a.pngxx", "a.png"), forge: GITHUB }).details[0].images[0].caption.length, 140, "cut to its bound");
});

test("the run record counts the images a request shows, and a record without the count reads as it did", () => {
	const base = { priority: "high", blocks: 0, choices: 0, details: 1, links: 0 };
	assert.deepEqual(requestRecordOf({ ...base, images: 2, caption: "x" }), { ...base, images: 2 });
	assert.deepEqual(requestRecordOf(base), base);
	for (const images of [0, 5, -1, "2", 1.5, null]) assert.equal(requestRecordOf({ ...base, images }), null, String(images));
});

test("the forge's comment leaves a request's files out, by name and by count; a run that kept nothing else says nothing", () => {
	const { storeDir, manifest } = keep({ "shot.png": PNG, "flow.svg": SVG, "report.txt": "x\n" }, { requested: named("shot.png", "flow.svg") });
	const counts = { kept: 3, bytes: 999, dropped: {} };
	const said = artifactsComment({ jobId: "gh-1", counts, storeDir });
	assert.match(said, /^pi-dispatch kept 1 file from job `gh-1` for its reviewer:\n- `report\.txt` \(2 B\)\n/);
	assert.doesNotMatch(said, /shot|flow|request/);
	assert.match(artifactsCommentText({ jobId: "gh-1", counts, manifest, withNames: false }), /- 1 file, 2 B in all/, "counted without them too");
	const own = { ...manifest, files: manifest.files.filter((f) => f.request === true) };
	assert.equal(artifactsCommentText({ jobId: "gh-1", counts, manifest: own }), null);
	const only = keep({ "shot.png": PNG }, { requested: named("shot.png") });
	const why = [];
	const comment = (over) => artifactsComment({ jobId: "gh-1", counts, storeDir: only.storeDir, onSkip: (reason) => why.push(reason), ...over });
	assert.equal(comment({}), null);
	assert.equal(comment({ storeDir, phrase: "file" }), null);
	assert.equal(typeof comment({ storeDir }), "string");
	const lost = keep({ "shot.png": PNG }, { requested: { names: [], every: true } });
	assert.equal(comment({ storeDir: lost.storeDir }), null);
	assert.deepEqual(why, ["request-files", "phrase-collision", "request-unread"], "the worker's log says which of them it was");
	const dropped = artifactsCommentText({ jobId: "gh-1", counts, manifest: { ...own, dropped: { size: 2 } } });
	assert.match(dropped, /^pi-dispatch on the files of job `gh-1`:\n2 files were not kept: /);
	assert.doesNotMatch(dropped, /kept no file|Open them/, "some were kept, and nobody on the forge is told of them");
});

test("the file name a request may name is the store's own rule", () => {
	assert.equal(REQUEST_IMAGE_FILE_RE.source, ARTIFACT_NAME_RE.source);
	assert.equal(REQUEST_IMAGE_FILE_RE.flags, ARTIFACT_NAME_RE.flags);
});

/**
 * The worker's whole processor around one run that parks, with the real artifacts runtime: what is kept, published and
 * recorded. The request is an approval's, or with `question` a question's, through the other file and the other store.
 */
async function parkedRun({ files, request, artifacts = true, tamper = null, question = false, withdrewOnly = false, staged = true }) {
	const root = tempDir("pi-request-images-proc-");
	const storeDir = join(root, "store");
	const jobDir = join(root, "job");
	const runtime = makeArtifactsRuntime({ storeDir, limits: artifacts ? limits : artifactLimitsOf({ maxFiles: 0 }), retentionDays: 14, now: () => NOW });
	const published = [];
	const manifests = [];
	const logs = [];
	const redis = withDeferRecords({ async incr() { return 1; }, async decr() { return 0; }, async incrby() { return 1; }, async decrby() { return 0; }, async expire() {}, async eval() { return [0, 0]; } });
	const processor = makeProcessor({
		cancelJob() {}, stopContainer() {}, redis, hostName: "mini1", now: () => NOW, timeoutMs: 100_000,
		getSettings: () => ({ provider: "anthropic", model: "m", maxTurns: 30, dailyCap: 10, weeklyCap: null, monthlyCap: null, concurrency: 3, softHoldPct: null }),
		recordRun: () => {},
		deps: {
			artifacts: { ...runtime, ...(staged ? {} : { stage: () => null }), collect: (...args) => { const out = runtime.collect(...args); manifests.push(existsSync(join(storeDir, "gh-415", "manifest.json")) ? JSON.parse(readFileSync(join(storeDir, "gh-415", "manifest.json"), "utf8")) : null); return out; } },
			approvalRuntime: { async before() { return { ok: true }; }, async finish() { return { ok: true }; }, async afterPark(input) { published.push(input.handed); return { ok: true, audit: { requestId: "c".repeat(64), action: "budget-raise" } }; } },
			questionRuntime: { async before() { return { pass: true }; }, async resumed() { return { ok: true, closed: [] }; }, async afterRun({ handoff }) { published.push(handoff?.ask ?? null); return { question: { id: "d".repeat(64), generation: 1, role: "ask", mode: "resume", cue: "decision" }, opened: null, superseded: [], withdrawn: [], failed: null }; } },
			hostName: "mini1", sessionsDir: "/sessions", isParked: () => true,
			imagePreflight: async () => ({ ok: true, piVersion: "1.10.0", capabilities: ["exitAuth", "approvalGates", "awaitInput", "questions"] }),
			mintToken: async () => "token", isDefaultBranchProtected: async () => true,
			prepareWorkspace: async () => { mkdirSync(join(jobDir, "session"), { recursive: true }); return { workspace: jobDir, workspaceDir: jobDir, jobDir, session: { key: "session-1", resume: true, hostDir: join(jobDir, "session") } }; },
			runContainer: async ({ prepared }) => {
				Object.defineProperty(prepared, "questionRedact", { value: makeRedactor({ values: [SECRET] }), configurable: true });
				Object.defineProperty(prepared, "requestForge", { value: GITHUB, configurable: true });
				Object.defineProperty(prepared, "credentialSecretValues", { value: [SECRET], configurable: true });
				for (const [name, bytes] of Object.entries(files)) if (prepared.artifactsDir) writeFileSync(join(prepared.artifactsDir, name), bytes);
				if (question) {
					const text = withdrewOnly ? questionFileText({ ask: null, withdraw: ["merge"] }) : ask(request);
					if (tamper !== "gone") writeFileSync(join(jobDir, "session", "question.json"), tamper ?? text);
					return { code: 0, aborted: false, exitAuth: "verified", exitReason: withdrewOnly ? null : "awaiting-input", askDigest: askDigestOf(text) };
				}
				const approval = { action: "budget-raise", toolCallId: "call-2" };
				const text = approvalFileText({ ...approval, summary: "Raise the cap.", request });
				writeFileSync(join(jobDir, "session", APPROVAL_FILE), tamper ?? text);
				return { code: 0, aborted: false, exitAuth: "verified", exitReason: "awaiting-approval", approval, approvalDigest: askDigestOf(text) };
			},
			promoteSession: () => ({ promoted: true }), collectChain: async () => ({ enqueued: 0, refused: 0 }), cleanup: async () => {}, parkedLabel: async () => {}, releaseParkedWindow: async () => {}, takeHeldReplies: async () => null, comment: async () => {}, log: (event, fields) => logs.push([event, fields]),
		},
	});
	const data = { kind: "github", repo: "o/r", target: { type: "issue", number: 415 }, flow: "fix", resume: true, awaitInput: true, ...(question ? {} : { gates: ["budget-raise"] }), trigger: { deliveryId: "gh-415", sender: { id: 1 }, matched: { index: 0, type: "label", label: "pi" } } };
	const result = await processor({ id: "gh-415", name: "github", attemptsMade: 0, opts: { attempts: 2 }, data, async updateData() {} }, "tok", new AbortController().signal);
	return { result, published, manifests, logs: logs.filter(([event]) => event.startsWith("request_")), record: buildRecord({ job: { id: "gh-415", data }, result, startedAt: new Date(NOW).toISOString(), endedAt: new Date(NOW).toISOString() }) };
}

test("through the worker: the mark is in the first manifest written, the request published says what is shown and what is held, and the record counts it", async () => {
	const request = { priority: "high", details: details({ file: "shot.png", caption: `The run, key ${SECRET}` }, { file: "flow.svg", caption: "The flow" }) };
	const run = await parkedRun({ files: { "shot.png": PNG, "flow.svg": SVG, "report.txt": "x\n" }, request });
	assert.equal(run.result.reason, "awaiting-approval");
	assert.equal(run.manifests.length, 1);
	assert.equal(run.manifests[0].v, 2);
	assert.deepEqual(run.manifests[0].files.map((f) => [f.name, f.request ?? false]), [["flow.svg", true], ["report.txt", false], ["shot.png", true]]);
	assert.deepEqual(run.published[0].request, {
		priority: "high",
		details: [{ title: "Which tests are left", body: "The 14 left all time out.", images: [{ file: "shot.png", caption: "The run, key [redacted]", size: PNG.length }, { file: "flow.svg", caption: "The flow", held: "svg" }] }],
		held: { secrets: 1, links: 0, images: { svg: 1 } },
		imagesHost: "mini1",
	});
	assert.deepEqual(run.record.request, { priority: "high", blocks: 0, choices: 0, details: 1, links: 0, images: 1 });
	assert.doesNotMatch(JSON.stringify(run.record), /shot\.png|flow\.svg|The run|The flow/, "no name and no caption in the record");
});

test("through the worker: a question's images go the same way, through its own file", async () => {
	const request = { summary: "Merge what works now?", details: details({ file: "shot.png", caption: "The run" }, { file: "gone.png", caption: "Gone" }) };
	const run = await parkedRun({ files: { "shot.png": PNG }, request, question: true });
	assert.equal(run.result.reason, "awaiting-input");
	assert.deepEqual(run.manifests[0].files.map((f) => [f.name, f.request]), [["shot.png", true]]);
	assert.deepEqual(run.published[0].request, { summary: "Merge what works now?", details: [{ title: "Which tests are left", body: "The 14 left all time out.", images: [{ file: "shot.png", caption: "The run", size: PNG.length }, { file: "gone.png", caption: "Gone", held: "not-kept" }] }], held: { secrets: 0, links: 0, images: { "not-kept": 1 } }, imagesHost: "mini1" });
	assert.equal(run.record.request.images, 1);
});

test("through the worker: with kept files off, or a venue that brings none back, every image is held back and said", async () => {
	const request = { details: details({ file: "shot.png", caption: "The run" }) };
	const off = await parkedRun({ files: { "shot.png": PNG }, request, artifacts: false });
	assert.deepEqual(off.published[0].request.details[0].images, [{ file: "shot.png", caption: "The run", held: "off" }]);
	assert.deepEqual(off.published[0].request.held.images, { off: 1 });
	assert.equal(off.record.request.images, undefined);
	const copied = await parkedRun({ files: {}, request });
	assert.deepEqual(copied.published[0].request.details[0].images, [{ file: "shot.png", caption: "The run", held: "not-kept" }]);
});

test("through the worker: a request that was handed over and cannot be read leaves every file of the run an operator's", async () => {
	const run = await parkedRun({ files: { "shot.png": PNG, "report.txt": "x\n" }, request: { details: details({ file: "shot.png", caption: "The run" }) }, tamper: "{}" });
	assert.equal(run.published[0], null, "the request parks without its fields, as before");
	assert.ok(run.manifests[0].files.every((f) => f.request === true));
	assert.equal(run.manifests[0].requestUnread, true);
	// A reviewer lost two files for it, for good where the retention is 0: one line says so, and why.
	assert.deepEqual(run.logs, [["request_files_operator_only", { jobId: "gh-415", reason: "approval-file-mismatch", kept: 2 }]]);
	// A file that is gone is left out of the processor's own lines on purpose, so this is the only word of it.
	const gone = await parkedRun({ files: { "shot.png": PNG }, request: { details: details({ file: "shot.png", caption: "The run" }) }, question: true, tamper: "gone" });
	assert.deepEqual(gone.logs, [["request_files_operator_only", { jobId: "gh-415", reason: "question-file-missing", kept: 1 }]]);
	const fine = await parkedRun({ files: { "shot.png": PNG }, request: { details: details({ file: "shot.png", caption: "The run" }) } });
	assert.deepEqual(fine.logs, []);
});

test("through the worker: a run that only withdrew a question keeps its files for its reviewer, whatever became of the file that says so", async () => {
	for (const tamper of [null, "{}", "gone"]) {
		const run = await parkedRun({ files: { "shot.png": PNG }, question: true, withdrewOnly: true, tamper });
		assert.equal(run.manifests[0].v, 1, String(tamper));
		assert.deepEqual(run.logs, []);
	}
});

test("through the worker: a folder that could not be made is a run that kept nothing, never a worker that keeps no files", async () => {
	const run = await parkedRun({ files: {}, request: { details: details({ file: "shot.png", caption: "The run" }) }, staged: false });
	assert.deepEqual(run.published[0].request.held.images, { "not-kept": 1 });
});

test("through the worker: a request without images parks, keeps and records exactly what it did", async () => {
	const run = await parkedRun({ files: { "shot.png": PNG }, request: { priority: "high", details: [{ title: "t", body: "b" }] } });
	assert.equal(run.manifests[0].v, 1);
	assert.deepEqual(run.published[0].request, { priority: "high", details: [{ title: "t", body: "b" }] });
	assert.deepEqual(run.record.request, { priority: "high", blocks: 0, choices: 0, details: 1, links: 0 });
});
