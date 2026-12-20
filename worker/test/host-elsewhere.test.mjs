import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { tempDir } from "./helpers/temp-dir.mjs";
import { ELSEWHERE_LIMITS, ELSEWHERE_OPERATIONS, HOST_OPERATIONS, SETUP_EFFECTS, SETUP_REASONS, hostInputOf, validHostResult } from "../src/setup-contract.mjs";
import { makeCronFire, makeResidentLog, makeTriggersCopy, makeTriggersRestore } from "../src/host-elsewhere.mjs";
import { makeHostOperations } from "../src/host-operations.mjs";
import { keptApart, withoutLines } from "../src/host-requests.mjs";
import { KEPT_COPIES_MAX, beforeCopyPath, keptPutBack, readKeptCopy, replaceTriggersText, triggersFileFacts, writeTriggers } from "../src/triggers-file.mjs";
import { CRON_ID_MAX } from "../src/triggers.mjs";
import { residentNameProblem } from "../src/container-names.mjs";
import { residentLogPath } from "../src/resident-records.mjs";
import { manualTriggerJobId } from "../src/job-id.mjs";

/**
 * Work on other machines (issue #1359 row 11, `INT-HOST-REQUESTS`): the three operations a person on another machine's console
 * asks this host's worker for, each over a real temporary triggers file or log folder and fakes for the queue and git.
 */

const sha = (text) => createHash("sha256").update(text).digest("hex");
const NOW = Date.UTC(2026, 11, 20, 15, 39, 12);
const TIDY = Object.freeze({ name: "Tidy the site folder", on: { type: "cron", id: "tidy-site", pattern: "0 4 * * *" }, run: { kind: "local", folder: "/srv/site", flow: "tidy", task: "Tidy the folder." } });
const LABEL = Object.freeze({ on: { type: "label", any: ["pi"] }, run: { kind: "github", flow: "fix" } });
const fileOf = (triggers, extra = {}) => `${JSON.stringify({ triggers, ...extra }, null, 2)}\n`;
const entry = (t) => sha(JSON.stringify(t));

test("the contract: four operations, each input rebuilt from its closed fields, a copy's text only with its own digest and size", () => {
	assert.deepEqual(ELSEWHERE_OPERATIONS, ["cron-fire", "triggers-copy", "resident-log", "triggers-restore"]);
	for (const op of ELSEWHERE_OPERATIONS) assert.ok(HOST_OPERATIONS.includes(op), op);
	assert.deepEqual(hostInputOf("cron-fire", { id: "tidy-site", entry: "a".repeat(64) }), { id: "tidy-site", entry: "a".repeat(64) });
	for (const bad of [{ id: "a:b", entry: "a".repeat(64) }, { id: "x".repeat(CRON_ID_MAX + 1), entry: "a".repeat(64) }, { id: "tidy", entry: "A".repeat(64) }, { id: "tidy", entry: "a".repeat(64), folder: "/x" }, { id: ["tidy"], entry: "a".repeat(64) }]) assert.equal(hostInputOf("cron-fire", bad), null, JSON.stringify(bad));
	// The id's bound is the loader's own.
	assert.ok(hostInputOf("cron-fire", { id: "x".repeat(CRON_ID_MAX), entry: "a".repeat(64) }));
	const text = fileOf([TIDY]);
	const facts = { digest: sha(text), bytes: Buffer.byteLength(text), version: 1 };
	assert.deepEqual(hostInputOf("triggers-copy", facts), facts, "a plan carries the copy's facts alone");
	assert.deepEqual(hostInputOf("triggers-copy", { ...facts, text }), { ...facts, text });
	assert.equal(hostInputOf("triggers-copy", { ...facts, text: `${text} ` }), null, "a text that is not the one its facts name");
	assert.equal(hostInputOf("triggers-copy", { ...facts, digest: sha("other") , text }), null);
	assert.equal(hostInputOf("triggers-copy", { ...facts, bytes: ELSEWHERE_LIMITS.triggersBytes + 1 }), null);
	assert.equal(hostInputOf("triggers-copy", { ...facts, path: "/etc/passwd" }), null);
	assert.deepEqual(hostInputOf("resident-log", { name: "res-triage" }), { name: "res-triage", segment: null });
	assert.deepEqual(hostInputOf("resident-log", { name: "res-triage", segment: 41 }), { name: "res-triage", segment: 41 });
	for (const name of ["res-triage", "a1", "pi-thing", "a--b", "-a", "Res", "../x", "a".repeat(25), "conductor"]) assert.equal(hostInputOf("resident-log", { name }) !== null, residentNameProblem(name) === null, `${name}: the resident name rule is the residents block's`);
	for (const bad of [{ name: "res-triage", segment: 0 }, { name: "res-triage", segment: "41" }, { name: "res-triage", path: "/x" }]) assert.equal(hostInputOf("resident-log", bad), null, JSON.stringify(bad));
	for (const r of ["cron-unknown", "cron-off", "cron-elsewhere", "cron-kind", "cron-entry-differs", "cron-fired-already", "folder-not-repo", "folder-dirty", "folder-unknown", "triggers-unset", "triggers-unreadable", "triggers-invalid", "triggers-newer", "triggers-locked", "triggers-changed", "resident-no-logs", "segment-unknown", "logs-unreadable", "run-roots", "run-allowance", "flow-not-allowed", "kept-missing"]) assert.ok(SETUP_REASONS.includes(r), r);
	for (const e of ["queue-run", "write-triggers", "read-log", "count-start"]) assert.ok(SETUP_EFFECTS.includes(e), e);
	// Put back names the file before the copy and the copy, each its sha256, and never the same.
	assert.deepEqual(hostInputOf("triggers-restore", { before: "a".repeat(64), copy: "b".repeat(64) }), { before: "a".repeat(64), copy: "b".repeat(64) });
	for (const bad of [{ before: "a".repeat(64), copy: "a".repeat(64) }, { before: "a".repeat(64) }, { before: "a".repeat(64), copy: "b".repeat(64), path: "/x" }]) assert.equal(hostInputOf("triggers-restore", bad), null, JSON.stringify(bad));
});

test("what is removed from Valkey when it is answered: a copy's apply (its text) and a log's apply (its lines), never a plan", () => {
	assert.equal(keptApart({ op: "triggers-copy", phase: "apply", input: {} }), true);
	assert.equal(keptApart({ op: "resident-log", phase: "apply", input: {} }), true);
	// A plan is kept as every other: a worker from before these answers it `unsupported`, which the console must be able to read.
	assert.equal(keptApart({ op: "triggers-copy", phase: "plan", input: {} }), false);
	assert.equal(keptApart({ op: "resident-log", phase: "plan", input: {} }), false);
	assert.equal(keptApart({ op: "cron-fire", phase: "apply", input: {} }), false);
});

/**
 * A host with a triggers file, its folder under its run roots, a Fire now's fakes and what they were asked. `/srv/site` in an entry
 * stands for the host's real folder (`site`, made here), so `entryOf` is the entry as this host's file holds it.
 */
function fireWorld({ triggers = [TIDY], dirty = false, repo = null, latchTaken = false, already = false, path: at = undefined, roots = null, perHour = 3, counted = 0, gate = "allow", altered = false, head = "c".repeat(40) } = {}) {
	const dir = tempDir("elsewhere-fire-");
	const path = join(dir, "triggers.json");
	const site = join(dir, "site");
	nodeFs.mkdirSync(site);
	const here = (t) => (t?.run?.folder === "/srv/site" ? { ...t, run: { ...t.run, folder: site } } : t);
	nodeFs.writeFileSync(path, fileOf(triggers.map(here)));
	const asked = { enqueued: [], latched: [], counted: [], gates: [] };
	let hour = counted;
	const fire = makeCronFire({
		host: "mini2",
		triggersPath: () => (at === undefined ? path : at),
		// A fleet's loader: a schedule whose folder is not here is another machine's.
		loadSchedules: (text) => JSON.parse(text).triggers.filter((t) => t.on.type === "cron" && t.off !== true).map((t) => (t.run.folder === "/elsewhere" ? { schedulerId: t.on.id, unserved: "folder-absent" } : { schedulerId: t.on.id, data: { ...t.run } })),
		roots: roots ?? [dir],
		perHour,
		count: async (key, ttl) => { asked.counted.push([key, ttl]); hour += 1; return hour; },
		readCount: async () => hour,
		head: async () => head,
		flowGate: async (q) => { asked.gates.push(q); return { gate, ...(altered ? { altered: true } : {}) }; },
		repoProblem: () => repo,
		dirty: async () => dirty,
		already: async () => already,
		latch: async (queue, jobId) => { asked.latched.push([queue, jobId]); return !latchTaken; },
		enqueue: async (schedule, instant) => { asked.enqueued.push([schedule.schedulerId, instant.getTime()]); return { id: manualTriggerJobId({ triggerId: schedule.schedulerId, now: instant }), existing: false }; },
		queueName: "pi-jobs@mini2",
		jobIdOf: manualTriggerJobId,
		now: () => NOW,
	});
	return { fire, asked, path, site, dir, entryOf: (t) => entry(here(t)) };
}

test("Fire now plans on this host's own file: the schedule this host serves, the entry the console drew, Fire now's kinds and a clean folder", async () => {
	const w = fireWorld();
	const planned = await w.fire.plan({ id: "tidy-site", entry: w.entryOf(TIDY) });
	assert.equal(planned.state, "planned", JSON.stringify(planned));
	assert.deepEqual(planned.plan, { id: "tidy-site", flow: "tidy", queue: "pi-jobs@mini2", already: false });
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "cron-fire", phase: "plan", ...planned }), true);
	const refusal = async (world, input = null) => {
		const x = fireWorld(world);
		return (await x.fire.plan(input ?? { id: "tidy-site", entry: x.entryOf(world.triggers?.[0] ?? TIDY) })).reason;
	};
	assert.equal(await refusal({}, { id: "nightly", entry: entry(TIDY) }), "cron-unknown");
	assert.equal(await refusal({}, { id: "tidy-site", entry: entry({ ...TIDY, name: "Another" }) }), "cron-entry-differs", "the console's copy of the entry is not this host's");
	assert.equal(await refusal({ triggers: [{ ...TIDY, off: true }] }), "cron-off");
	assert.equal(await refusal({ triggers: [{ ...TIDY, run: { ...TIDY.run, folder: "/elsewhere" } }] }), "cron-elsewhere");
	assert.equal(await refusal({ triggers: [{ ...TIDY, run: { ...TIDY.run, portfolio: true } }] }), "cron-kind");
	assert.equal(await refusal({ triggers: [{ ...TIDY, run: { kind: "github", repo: "acme/site", flow: "tidy" } }] }), "cron-kind", "a cron run on a repository is Fire now's refusal too");
	assert.equal(await refusal({ repo: "not a git repository" }), "folder-not-repo");
	assert.equal(await refusal({ dirty: true }), "folder-dirty");
	assert.equal(await refusal({ dirty: "not-in-time" }), "folder-unknown", "a look that did not finish is never a clean folder");
	assert.equal(await refusal({ path: null }), "triggers-unset");
	assert.equal(await refusal({ path: "/nonexistent/triggers.json" }), "triggers-unreadable");
});

test("Fire now from another machine meets every gate a Fire now on this host's own console meets: its run roots, its flow's gate and the hour's starts", async () => {
	const refusal = async (world) => {
		const x = fireWorld(world);
		return (await x.fire.plan({ id: "tidy-site", entry: x.entryOf(TIDY) })).reason;
	};
	// PI_DISPATCH_RUN_ROOTS unset, or not holding the folder: refused, as a Fire now here is.
	assert.equal(await refusal({ roots: [] }), "run-roots");
	assert.equal(await refusal({ roots: ["/nonexistent-root"] }), "run-roots");
	// PI_DISPATCH_RUN_PER_HOUR=0, or this hour's starts all used: refused, and the plan takes none.
	assert.equal(await refusal({ perHour: 0 }), "run-allowance");
	const full = fireWorld({ perHour: 3, counted: 3 });
	assert.equal((await full.fire.plan({ id: "tidy-site", entry: full.entryOf(TIDY) })).reason, "run-allowance");
	assert.equal(full.asked.counted.length, 0, "a plan reads the hour's count and never takes a start");
	// A flow without ai-trigger: allow at its folder's commit, one with no skill there, and objects that are not their commit.
	assert.equal(await refusal({ gate: "deny" }), "flow-not-allowed");
	assert.equal(await refusal({ gate: "no-skill" }), "flow-not-allowed");
	assert.equal(await refusal({ gate: "allow", altered: true }), "flow-not-allowed");
	assert.equal(await refusal({ head: null }), "folder-not-repo", "no commit to read the flow's gate at");
	const w = fireWorld();
	await w.fire.plan({ id: "tidy-site", entry: w.entryOf(TIDY) });
	assert.deepEqual(w.asked.gates, [{ folder: w.site, flow: "tidy", sha: "c".repeat(40) }], "the gate is read at the folder's own commit");
});

test("Fire now applies once: the plan again, one of the hour's starts taken before the minute's latch, then the schedule's own job", async () => {
	const w = fireWorld();
	const input = { id: "tidy-site", entry: w.entryOf(TIDY) };
	const planned = await w.fire.plan(input);
	assert.equal((await w.fire.apply(input, "f".repeat(64))).reason, "plan-stale");
	assert.equal(w.asked.latched.length + w.asked.counted.length, 0, "a stale apply takes no start and no latch");
	const done = await w.fire.apply(input, planned.digest);
	assert.equal(done.state, "applied");
	assert.deepEqual(done.effects, ["count-start", "queue-run"]);
	assert.equal(done.plan.jobId, manualTriggerJobId({ triggerId: "tidy-site", now: new Date(NOW) }));
	assert.equal(w.asked.counted.length, 1, "one start of this hour, taken");
	assert.match(w.asked.counted[0][0], /^dispatch-run:/, "on the hour's shared key every Fire now counts on");
	assert.deepEqual(w.asked.latched, [["pi-jobs@mini2", done.plan.jobId]], "the latch every Fire now takes, by its key");
	assert.deepEqual(w.asked.enqueued, [["tidy-site", NOW]]);
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "cron-fire", phase: "apply", ...done }), true);
	// The file changed since the preview: the digest binds it.
	nodeFs.writeFileSync(w.path, fileOf([{ ...TIDY, run: { ...TIDY.run, folder: w.site } }, LABEL]));
	assert.equal((await w.fire.apply(input, planned.digest)).reason, "plan-stale");
	// The minute's latch taken: the start is used, and said so.
	const taken = fireWorld({ latchTaken: true });
	const tin = { id: "tidy-site", entry: taken.entryOf(TIDY) };
	const again = await taken.fire.apply(tin, (await taken.fire.plan(tin)).digest);
	assert.equal(again.reason, "cron-fired-already");
	assert.deepEqual(again.effects, ["count-start"], "the start it took is said, never given back");
	assert.equal(taken.asked.enqueued.length, 0, "a latch taken queues nothing");
	// Another console took the hour's last start between the preview and the Confirm: refused, the start said used, no latch.
	const late = fireWorld({ perHour: 1 });
	assert.equal((await makeLateCount(late, { id: "tidy-site", entry: late.entryOf(TIDY) })).reason, "run-allowance");
});

/** A Confirm that meets an hour another console used up since its preview: its count answers above the allowance. */
async function makeLateCount(world, input) {
	const fire = makeCronFire({
		host: "mini2", triggersPath: () => world.path, loadSchedules: (text) => JSON.parse(text).triggers.map((t) => ({ schedulerId: t.on.id, data: { ...t.run } })),
		roots: [world.dir], perHour: 1, count: async () => 2, readCount: async () => 0, head: async () => "c".repeat(40), flowGate: async () => ({ gate: "allow" }),
		latch: async () => { throw new Error("no latch after a refused count"); }, enqueue: async () => { throw new Error("nothing queued"); }, queueName: "pi-jobs@mini2", jobIdOf: manualTriggerJobId, now: () => NOW,
	});
	const got = await fire.apply(input, (await fire.plan(input)).digest);
	assert.deepEqual(got.effects, ["count-start"]);
	return got;
}

/** A host's triggers file and its copy's operation. */
function copyWorld({ text = fileOf([TIDY]), supported = 23, path: at = undefined } = {}) {
	const dir = tempDir("elsewhere-copy-");
	const path = join(dir, "triggers.json");
	if (text !== null) nodeFs.writeFileSync(path, text);
	const copy = makeTriggersCopy({ host: "build3", triggersPath: () => (at === undefined ? path : at), fingerprint: (t) => sha(`fp:${t}`).slice(0, 16), tz: "Europe/Amsterdam", supported, now: () => NOW });
	return { copy, path };
}
const factsOf = (text) => ({ digest: sha(text), bytes: Buffer.byteLength(text), version: 1 });

test("a copy's plan says this host's file as rows and blocks, never a value, and an identical file is unchanged", async () => {
	const mine = fileOf([LABEL], { residents: { conductor: { worker: "build3" } } });
	const { copy } = copyWorld({ text: mine });
	const theirs = fileOf([TIDY, LABEL]);
	const planned = await copy.plan(factsOf(theirs));
	assert.equal(planned.state, "planned");
	assert.equal(planned.plan.tz, "Europe/Amsterdam");
	assert.equal(planned.plan.file.digest, sha(mine));
	assert.deepEqual(planned.plan.file.rows.map((r) => [r.row, r.type, r.id]), [[1, "label", null]]);
	assert.deepEqual(planned.plan.file.blocks.map((b) => b.name), ["residents"]);
	assert.doesNotMatch(JSON.stringify(planned.plan), /build3"|conductor|"pi"/, "no field's value: the block's name alone");
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "triggers-copy", phase: "plan", ...planned }), true);
	const same = await copy.plan(factsOf(mine));
	assert.equal(same.state, "unchanged");
	assert.equal((await copy.plan({ ...factsOf(theirs), version: 24 })).reason, "triggers-newer");
	assert.equal((await copyWorld({ path: null }).copy.plan(factsOf(theirs))).reason, "triggers-unset");
	// No file here yet: the copy is its first.
	const none = await copyWorld({ text: null }).copy.plan(factsOf(theirs));
	assert.equal(none.state, "planned");
	assert.equal(none.plan.file, null);
});

test("a copy is written byte for byte, under the lock, only over the file the plan read and only where this host's loader takes it", async () => {
	const { copy, path } = copyWorld();
	// Another machine's layout: not this writer's two spaces, and it must arrive as it is.
	const theirs = `{"triggers":[${JSON.stringify(TIDY)},${JSON.stringify(LABEL)}]}\n`;
	const input = { ...factsOf(theirs), text: theirs };
	const planned = await copy.plan(factsOf(theirs));
	assert.equal((await copy.apply(input, "e".repeat(64))).reason, "plan-stale");
	const done = await copy.apply(input, planned.digest);
	assert.equal(done.state, "applied");
	assert.deepEqual(done.effects, ["write-triggers"]);
	assert.equal(done.plan.written, sha(theirs));
	assert.equal(nodeFs.readFileSync(path, "utf8"), theirs, "the bytes the person previewed");
	assert.equal(nodeFs.readFileSync(beforeCopyPath(path, sha(fileOf([TIDY])), sha(theirs)), "utf8"), fileOf([TIDY]), "the file it replaced, kept beside it by its digest and the copy's: the way back");
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "triggers-copy", phase: "apply", ...done }), true);
	// A file this host's loader refuses is not written.
	const bad = copyWorld();
	const broken = `{"triggers":[{"on":{"type":"cron","id":"a:b","pattern":"0 4 * * *"},"run":{"kind":"local","folder":"/x","flow":"f"}}]}\n`;
	const p2 = await bad.copy.plan(factsOf(broken));
	assert.equal((await bad.copy.apply({ ...factsOf(broken), text: broken }, p2.digest)).reason, "triggers-invalid");
	assert.equal(nodeFs.readFileSync(bad.path, "utf8"), fileOf([TIDY]), "nothing written");
	// The file changed between the plan and the apply: the digest the plan bound is no longer the file's.
	const moved = copyWorld();
	const p3 = await moved.copy.plan(factsOf(theirs));
	nodeFs.writeFileSync(moved.path, fileOf([LABEL]));
	assert.equal((await moved.copy.apply({ ...factsOf(theirs), text: theirs }, p3.digest)).reason, "plan-stale");
	assert.equal(nodeFs.readFileSync(moved.path, "utf8"), fileOf([LABEL]));
});

test("the writer refuses under its lock: a live writer's lock, a file changed after its own read, a newer file", () => {
	const dir = tempDir("elsewhere-replace-");
	const path = join(dir, "triggers.json");
	const before = fileOf([TIDY]);
	nodeFs.writeFileSync(path, before);
	const text = fileOf([LABEL]);
	nodeFs.writeFileSync(`${path}.lock`, "");
	// The lock's age is judged by the clock the writer reads: stamp it through that same clock, so a run with the clock
	// moved ahead (the 399-day check, #284) still sees a live writer's lock.
	const at = Date.now() / 1000;
	nodeFs.utimesSync(`${path}.lock`, at, at);
	assert.deepEqual(replaceTriggersText({ triggersPath: path, text, expectDigest: sha(before), now: () => Date.now() }), { refused: "locked" });
	nodeFs.rmSync(`${path}.lock`);
	assert.deepEqual(replaceTriggersText({ triggersPath: path, text, expectDigest: sha("another") }), { refused: "changed" });
	assert.equal(nodeFs.readFileSync(path, "utf8"), before);
	assert.equal(nodeFs.readdirSync(dir).filter((n) => n.endsWith(".tmp")).length, 0, "its tmp file goes with its refusal");
	assert.deepEqual(replaceTriggersText({ triggersPath: path, text: fileOf([LABEL], { version: 99 }), expectDigest: sha(before) }), { refused: "newer" });
	assert.deepEqual(replaceTriggersText({ triggersPath: path, text, expectDigest: sha(before), validate: () => { throw new Error("its cap"); } }), { refused: "invalid" });
	assert.deepEqual(replaceTriggersText({ triggersPath: path, text, expectDigest: sha(before) }), { ok: true, kept: sha(before) });
	assert.equal(nodeFs.readFileSync(path, "utf8"), text);
});

test("a file's facts: each row's key is its text's, its type and cron id where they have the loader's shapes, the blocks by key", () => {
	const facts = triggersFileFacts(fileOf([TIDY, LABEL, { name: "x".repeat(200), on: { type: "cron", id: "a:b" } }], { version: 3, residents: {}, dispatchers: [] }));
	assert.deepEqual(facts.rows.map((r) => [r.row, r.type, r.id, r.name]), [[1, "cron", "tidy-site", "Tidy the site folder"], [2, "label", null, null], [3, "cron", null, null]]);
	assert.deepEqual(facts.blocks.map((b) => b.name), ["dispatchers", "residents"]);
	assert.equal(facts.version, 3);
	assert.equal(facts.cron, 2);
	assert.equal(triggersFileFacts("[1]"), null);
	assert.equal(triggersFileFacts("{"), null);
});

/** A run history with a resident's segment logs on this host. */
function logWorld(logs = { 41: "first\nsecond\n", 42: "a\nb\nc\n" }) {
	const dir = tempDir("elsewhere-log-");
	nodeFs.mkdirSync(join(dir, "residents"), { recursive: true });
	for (const [seg, text] of Object.entries(logs)) nodeFs.writeFileSync(residentLogPath(dir, "res-triage", Number(seg)), text);
	return { dir, log: makeResidentLog({ host: "mini2", logsDir: () => dir }) };
}

test("a log is listed at the plan and read at the apply, the newest segment's by default, through the one reader of a log's end", async () => {
	const { log } = logWorld();
	const planned = await log.plan({ name: "res-triage", segment: null });
	assert.equal(planned.state, "planned");
	assert.deepEqual(planned.plan, { name: "res-triage", segments: [{ segment: 42, size: 6 }, { segment: 41, size: 13 }], more: 0, current: 42, shown: null });
	const done = await log.apply({ name: "res-triage", segment: null }, planned.digest);
	assert.equal(done.state, "applied");
	assert.deepEqual(done.plan.shown, { segment: 42, lines: ["a", "b", "c"], size: 6, cut: false, dropped: 0, long: 0 });
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "resident-log", phase: "apply", ...done }), true);
	const older = await log.plan({ name: "res-triage", segment: 41 });
	assert.deepEqual((await log.apply({ name: "res-triage", segment: 41 }, older.digest)).plan.shown.lines, ["first", "second"]);
	assert.equal((await log.plan({ name: "res-triage", segment: 7 })).reason, "segment-unknown");
	assert.equal((await log.plan({ name: "res-other", segment: null })).reason, "resident-no-logs", "another resident's name reads only its own files, here none");
	assert.equal((await makeResidentLog({ host: "mini2", logsDir: () => null }).plan({ name: "res-triage", segment: null })).reason, "logs-unreadable");
});

test("a log's answer is kept to its bound, whole lines, the rest counted; a link where a log belongs is never read", async () => {
	const long = Array.from({ length: 100 }, (_, i) => `${String(i).padStart(3, "0")} ${"x".repeat(4000)}`).join("\n");
	const { log } = logWorld({ 42: `${long}\n` });
	const planned = await log.plan({ name: "res-triage", segment: null });
	const done = await log.apply({ name: "res-triage", segment: null }, planned.digest);
	const shown = done.plan.shown;
	assert.ok(Buffer.byteLength(JSON.stringify(shown.lines)) <= ELSEWHERE_LIMITS.logAnswerBytes);
	assert.ok(shown.dropped > 0);
	assert.ok(shown.cut, "the end of a log longer than the reader's window");
	assert.ok(shown.lines.length + shown.dropped <= 100, "every line read is shown or counted");
	assert.match(shown.lines.at(-1), /^099 /, "its newest lines are the ones kept");
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "resident-log", phase: "apply", ...done }), true);
	// A link to another file where segment 43's log belongs: never listed, never read.
	const linked = logWorld({ 42: "a\n" });
	nodeFs.symlinkSync("/etc/hosts", residentLogPath(linked.dir, "res-triage", 43));
	const p = await linked.log.plan({ name: "res-triage", segment: null });
	assert.equal(p.plan.current, 42, "the link is not a log");
	assert.equal((await linked.log.plan({ name: "res-triage", segment: 43 })).reason, "segment-unknown");
});

test("the host operations hand the three on, a log read whatever else runs; one this build has not wired is unsupported", async () => {
	const seen = [];
	const stub = (op) => ({ plan: async (input) => { seen.push([op, "plan", input]); return { state: "planned", reason: "ready", digest: "d".repeat(64), plan: {} }; }, apply: async (input, expected) => { seen.push([op, "apply", expected]); return { state: "applied", reason: "ready" }; } });
	const ops = makeHostOperations({ host: "mini2", elsewhere: { "cron-fire": stub("cron-fire"), "triggers-copy": stub("triggers-copy"), "resident-log": stub("resident-log") }, backup: () => ({ running: () => true, plan: async () => ({}), apply: async () => ({}) }) });
	assert.equal((await ops.plan("resident-log", { name: "res-triage", segment: null })).state, "planned", "a log is read while a backup runs");
	assert.equal((await ops.plan("cron-fire", { id: "tidy-site", entry: "a".repeat(64) })).reason, "backup-running", "a Start now waits for the backup");
	const quiet = makeHostOperations({ host: "mini2", elsewhere: { "cron-fire": stub("cron-fire"), "triggers-copy": stub("triggers-copy"), "resident-log": stub("resident-log") } });
	assert.equal((await quiet.apply("triggers-copy", {}, "d".repeat(64))).state, "applied");
	const none = makeHostOperations({ host: "mini2" });
	for (const op of ELSEWHERE_OPERATIONS) assert.equal((await none.plan(op, {})).reason, "unsupported", op);
});

test("the file a copy replaced is kept by its digest and the copy's, through a rename that never follows a link, one per copy and at most four", async () => {
	const { copy, path } = copyWorld();
	const dir = join(path, "..");
	// A link planted where the kept file of this host's file would go: replaced, never written through.
	const victim = join(dir, "victim.txt");
	nodeFs.writeFileSync(victim, "untouched\n");
	nodeFs.symlinkSync(victim, beforeCopyPath(path, sha(fileOf([TIDY])), sha(fileOf([LABEL]))));
	const texts = [fileOf([LABEL]), fileOf([TIDY, LABEL]), fileOf([LABEL, TIDY]), fileOf([]), fileOf([TIDY]), fileOf([LABEL, LABEL])];
	const seen = [fileOf([TIDY])];
	for (const theirs of texts) {
		const planned = await copy.plan(factsOf(theirs));
		if (planned.state === "unchanged") continue;
		const done = await copy.apply({ ...factsOf(theirs), text: theirs }, planned.digest);
		assert.equal(done.state, "applied", JSON.stringify(done));
		seen.push(theirs);
	}
	assert.equal(nodeFs.readFileSync(victim, "utf8"), "untouched\n", "the link's target is never written");
	assert.ok(!nodeFs.existsSync(beforeCopyPath(path, sha(fileOf([TIDY])), sha(fileOf([LABEL]))) ) || !nodeFs.lstatSync(beforeCopyPath(path, sha(fileOf([TIDY])), sha(fileOf([LABEL])))).isSymbolicLink(), "the link itself was replaced by the kept file");
	const kept = nodeFs.readdirSync(dir).filter((n) => n.startsWith("triggers.json.before-copy-"));
	assert.ok(kept.length <= KEPT_COPIES_MAX, `at most ${KEPT_COPIES_MAX}: ${kept.join(", ")}`);
	// The newest copy's own way back is always there, and read only at its whole digest.
	const last = seen.at(-2);
	assert.equal(readKeptCopy(path, sha(last), sha(seen.at(-1))), last);
	assert.equal(readKeptCopy(path, sha("another"), sha(seen.at(-1))), null);
	assert.equal(readKeptCopy(path, sha(last), sha("another copy")), null, "only for the copy that kept it");
});

test("Put back writes the file a copy kept, only while this host's file is still that copy, through the same lock and loader", async () => {
	const { copy, path } = copyWorld();
	const mine = fileOf([TIDY]);
	const theirs = fileOf([TIDY, LABEL]);
	const planned = await copy.plan(factsOf(theirs));
	await copy.apply({ ...factsOf(theirs), text: theirs }, planned.digest);
	const back = makeTriggersRestore({ host: "build3", triggersPath: () => path, tz: "Europe/Amsterdam", supported: 23 });
	const input = { before: sha(mine), copy: sha(theirs) };
	const plan = await back.plan(input);
	assert.equal(plan.state, "planned");
	assert.deepEqual(plan.plan.file.rows.map((r) => r.id), ["tidy-site"], "its plan says the file that comes back, as a copy's says this one");
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "triggers-restore", phase: "plan", ...plan }), true);
	assert.equal((await back.apply(input, "e".repeat(64))).reason, "plan-stale");
	const done = await back.apply(input, plan.digest);
	assert.equal(done.state, "applied");
	assert.equal(nodeFs.readFileSync(path, "utf8"), mine, "this host's own file, byte for byte");
	assert.equal((await back.plan(input)).state, "unchanged", "put back already");
	// The file changed since the copy: nothing is put back over another person's edit.
	nodeFs.writeFileSync(path, fileOf([LABEL]));
	assert.equal((await back.plan(input)).reason, "triggers-changed");
	// A kept file that is gone, or is not the one its digest names.
	const other = copyWorld();
	const t2 = fileOf([LABEL]);
	const p2 = await other.copy.plan(factsOf(t2));
	await other.copy.apply({ ...factsOf(t2), text: t2 }, p2.digest);
	nodeFs.writeFileSync(beforeCopyPath(other.path, sha(mine), sha(t2)), "tampered\n");
	const back2 = makeTriggersRestore({ host: "build3", triggersPath: () => other.path, supported: 23 });
	assert.equal((await back2.plan({ before: sha(mine), copy: sha(t2) })).reason, "kept-missing");
});

test("a log's newest line longer than its whole answer is left out and counted, and the lines before it still shown", async () => {
	const short = Array.from({ length: 50 }, (_, i) => `15:${String(i).padStart(2, "0")} ok line ${i}`).join("\n");
	// A progress bar's worth of control bytes, each written out six times its size in the answer's JSON.
	const { log } = logWorld({ 42: `${short}\n${"\u001b".repeat(40_000)}\n` });
	const planned = await log.plan({ name: "res-triage", segment: null });
	const done = await log.apply({ name: "res-triage", segment: null }, planned.digest);
	const shown = done.plan.shown;
	assert.equal(shown.long, 1, "the one line over the bound, counted");
	assert.equal(shown.lines.length, 50, "every line before it, shown");
	assert.equal(shown.lines.at(-1), "15:49 ok line 49");
	assert.equal(shown.dropped, 0);
	assert.equal(validHostResult({ version: 1, id: "1".repeat(32), op: "resident-log", phase: "apply", ...done }), true);
});

test("a copy's plan counts the jobs in line on this host, each of which meets the file as it is when it starts", async () => {
	const dir = tempDir("elsewhere-line-");
	const path = join(dir, "triggers.json");
	nodeFs.writeFileSync(path, fileOf([TIDY]));
	const theirs = fileOf([LABEL]);
	const counted = makeTriggersCopy({ host: "build3", triggersPath: () => path, inLine: async () => 3, supported: 23 });
	assert.equal((await counted.plan(factsOf(theirs))).plan.inLine, 3);
	const unread = makeTriggersCopy({ host: "build3", triggersPath: () => path, inLine: async () => { throw new Error("no queue"); }, supported: 23 });
	assert.equal((await unread.plan(factsOf(theirs))).plan.inLine, null, "not read is never none");
});

test("an answer kept apart is returned to its job without a log's lines, which BullMQ's events stream would keep", () => {
	const result = { version: 1, id: "1".repeat(32), op: "resident-log", phase: "apply", state: "applied", reason: "ready", plan: { name: "res-triage", segments: [], more: 0, current: 1, shown: { segment: 1, lines: ["secret"], size: 7, cut: false, dropped: 0, long: 0 } } };
	assert.equal(withoutLines(result).plan.shown, null);
	assert.equal(validHostResult(withoutLines(result)), true);
	assert.equal(withoutLines({ state: "refused", reason: "plan-stale" }).reason, "plan-stale");
});

test("Put back takes only the file the copy it names kept: after two copies, the first copy's kept file never comes back over the second", async () => {
	// The recheck's repro (zz-attack-putback.mjs): A, then copy C1, then copy C2. C2 kept C1, never A.
	const { copy, path } = copyWorld({ text: fileOf([TIDY]) });
	const A = fileOf([TIDY]);
	const C1 = fileOf([LABEL]);
	const C2 = fileOf([TIDY, LABEL]);
	for (const text of [C1, C2]) {
		const planned = await copy.plan(factsOf(text));
		assert.equal((await copy.apply({ ...factsOf(text), text }, planned.digest)).state, "applied");
	}
	const back = makeTriggersRestore({ host: "build3", triggersPath: () => path, supported: 23 });
	assert.equal((await back.plan({ before: sha(A), copy: sha(C2) })).reason, "kept-missing", "A was kept by C1, not by C2");
	assert.equal(nodeFs.readFileSync(path, "utf8"), C2, "nothing put back");
	// What C2 kept, C1, is the one Put back takes, and what the host publishes for it.
	assert.deepEqual(keptPutBack(path), { before: sha(C1), copy: sha(C2) });
	const plan = await back.plan({ before: sha(C1), copy: sha(C2) });
	assert.equal((await back.apply({ before: sha(C1), copy: sha(C2) }, plan.digest)).state, "applied");
	assert.equal(nodeFs.readFileSync(path, "utf8"), C1);
	// The file is C1 now, the first copy: its own kept file (A, by C1) is what is offered next, never C2 again.
	assert.deepEqual(keptPutBack(path), { before: sha(A), copy: sha(C1) });
	nodeFs.writeFileSync(path, fileOf([]));
	assert.equal(keptPutBack(path), null, "a file no copy made offers no Put back");
});

test("a writer's tmp file is made exclusively: a link at its name is removed by name and never written through", async () => {
	const dir = tempDir("elsewhere-tmp-");
	const path = join(dir, "triggers.json");
	const before = fileOf([TIDY]);
	nodeFs.writeFileSync(path, before);
	const victim = join(dir, "victim.txt");
	nodeFs.writeFileSync(victim, "untouched\n");
	// An fs that plants a link at the tmp name a writer is about to make, right before it makes it: once, or every time.
	const planting = (always) => {
		let planted = 0;
		return { ...nodeFs, constants: nodeFs.constants, writeFileSync: (p, data, opts) => {
			if (String(p).endsWith(".tmp") && (always || planted === 0)) {
				planted += 1;
				nodeFs.symlinkSync(victim, p);
			}
			return nodeFs.writeFileSync(p, data, opts);
		} };
	};
	// A link there each time it looks: nothing is written, through the link or over the file.
	assert.throws(() => replaceTriggersText({ triggersPath: path, text: fileOf([LABEL]), expectDigest: sha(before), fs: planting(true) }), /EEXIST/);
	assert.throws(() => writeTriggers({ triggersPath: path, fs: planting(true), mutate: (list) => [...list, LABEL] }), /EEXIST/);
	assert.equal(nodeFs.readFileSync(victim, "utf8"), "untouched\n", "the link's target is never written");
	assert.equal(nodeFs.readFileSync(path, "utf8"), before, "the file is whole");
	const left = nodeFs.readdirSync(dir).filter((n) => n.endsWith(".tmp"));
	assert.equal(left.length, 2, "a tmp this writer did not make is never removed as its own");
	for (const n of left) assert.ok(nodeFs.lstatSync(join(dir, n)).isSymbolicLink());
	// A link there once (or a crashed writer's leftover): removed by its name, the write made exclusively, the target untouched.
	const done = replaceTriggersText({ triggersPath: path, text: fileOf([LABEL]), expectDigest: sha(before), fs: planting(false) });
	assert.equal(done.ok, true, JSON.stringify(done));
	assert.equal(nodeFs.readFileSync(path, "utf8"), fileOf([LABEL]));
	assert.equal(nodeFs.readFileSync(victim, "utf8"), "untouched\n");
	assert.equal(nodeFs.readdirSync(dir).filter((n) => n.endsWith(".tmp")).length, 2, "the link at its own name went, by name");
	const wrote = writeTriggers({ triggersPath: path, fs: planting(false), mutate: (list) => [...list, TIDY] });
	assert.equal(wrote.ok, true, JSON.stringify(wrote));
	assert.equal(nodeFs.readFileSync(victim, "utf8"), "untouched\n");
	assert.deepEqual(JSON.parse(nodeFs.readFileSync(path, "utf8")).triggers.map((t) => t.on.type), ["label", "cron"]);
});
