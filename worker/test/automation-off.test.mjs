import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { makeCheckApprovalPolicy } from "../src/approval-policy.mjs";
import { keepSwitchedOff, offAgainstBackup } from "../src/backup-off.mjs";
import { followUpsStartingAgain } from "../src/backup-follow-ups.mjs";
import { cronFingerprint } from "../src/fingerprint.mjs";
import { followUpPolicyOf } from "../src/follow-up.mjs";
import { forkPolicyDigest, makeCheckForkPolicy } from "../src/fork-policy.mjs";
import { buildLocalEventJob, localEventJobId } from "../src/local-event.mjs";
import { makeLocalEventRuntime } from "../src/local-event-runtime.mjs";
import { makeCheckMergePolicy, mergePolicyDigest } from "../src/merge-policy.mjs";
import { makeCheckModelSelectionPolicy } from "../src/model-selection-policy.mjs";
import { automationWith, taskAutomationsOf } from "../src/new-task.mjs";
import { entryQuestionDigest, makeCheckQuestionPolicy } from "../src/question-runtime.mjs";
import { driveTriggersOf } from "../src/roadmap-drive.mjs";
import { planSandboxPreparation } from "../src/sandbox-prepare.mjs";
import { reloadSchedules } from "../src/cron.mjs";
import { authoredCron, envelopeJobPaths, loadSchedules, offScheduleOf, triggerMounts } from "../src/schedules.mjs";
import { routableFlows } from "../src/trigger-identity.mjs";
import { declaredLocks, disarmTrigger, makeFindRequires, makeFindTriggerSize, makeCheckOnceSpent, makeCheckSwitchedOff, makeDisarmOnce, makeSwitchedOffSince, watchSwitches, makeCheckPortfolioFlag, makeCheckPrivateEndpoints, makeCheckQuotaReserve, makeCheckRoadmapFlag, makeCheckWaitSkew, makeFindLocks, makeFindSecretBundle, makeFindThinkingLevel, writeTriggers } from "../src/triggers-file.mjs";
import { asWritten, entriesAsWritten, isOff, isOffNearMiss, OFF_TYPE, parseTriggers, parseTriggersDocument, TRIGGERS_FILE_VERSION, triggersFileVersionFor } from "../src/triggers.mjs";
import { watchRuleDigest } from "../src/watch-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1359: `off: true` on an entry of triggers.json. It stops what is new, by the loader itself, and changes nothing for
// work already begun: every reader that judges such work reads the entry as the file has it. One test for each of them.

const LABEL = { on: { type: "label", any: ["pi:triage"] }, run: { kind: "github", flow: "triage" } };
const COMMENT = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "planner", resume: true } };
const PULL = { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review" } };
const CLOSE = { on: { type: "issue", action: ["closed"], number: 40, once: true }, run: { kind: "github", flow: "deploy" } };
const CRON = { on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs" } };
const LOCAL = { on: { type: "issue", forge: "github", id: "maintenance", action: ["closed"], debounceSeconds: 10 }, run: { kind: "local", folder: "/srv/ops", command: "tidy", worker: "mini1" } };
const WATCH = { on: { type: "watch", id: "disk", source: "prod", fingerprint: ["service"], minCount: 1, window: "1s", cooldown: "1m", maxPerDay: 1 }, run: { kind: "local", folder: "/srv/ops", flow: "triage", task: "Look", maxCostUsd: "0.40" } };
const BLOCKS = { watchSources: { prod: { verify: "hmac-sha256", secretEnv: "WATCH_SECRET" } } };
const KINDS = { label: LABEL, comment: COMMENT, pull_request: PULL, issue: CLOSE, cron: CRON, local: LOCAL, watch: WATCH };

const textOf = (triggers, extra = BLOCKS) => { const doc = { ...extra, triggers }; const version = triggersFileVersionFor(doc); return JSON.stringify({ ...(version > 1 && { version }), ...doc }); };
const load = (triggers, extra) => parseTriggers(textOf(triggers, extra), "/t.json");
const off = (entry) => ({ ...entry, off: true });
const fsOf = (get) => ({ readFileSync: () => (typeof get === "function" ? get() : get), statSync: () => null });
const file = (triggers, extra = {}) => { const path = join(tempDir("automation-off-"), "triggers.json"); writeFileSync(path, textOf(triggers, extra)); return path; };
const matched = (type, more = {}) => ({ trigger: { matched: { index: 0, type, ...more } } });

test("an entry of every kind may be off: nothing to match, its place kept, and the entry itself beside it as written", () => {
	for (const [kind, entry] of Object.entries(KINDS)) {
		const [on] = load([entry]);
		const [got, after] = load([off(entry), { ...LABEL, on: { type: "label", any: ["pi:other"] } }]);
		assert.equal(got.on.type, OFF_TYPE, kind);
		assert.deepEqual([Object.keys(got.on), got.run], [["type"], {}], `${kind}: no selector, no id, no flow`);
		assert.deepEqual(got.written, on, `${kind}: validated whole, as the file has it`);
		assert.deepEqual([isOff(got), isOff(on), asWritten(got), asWritten(on)], [true, false, on, on]);
		assert.equal(after.on.any[0], "pi:other", `${kind}: the row after it did not move`);
		assert.deepEqual(load([{ ...entry, off: false }]), [on], `${kind}: false is what absent is`);
	}
	assert.deepEqual(entriesAsWritten(null), null);
	assert.throws(() => parseTriggers(JSON.stringify({ triggers: [{ on: { type: OFF_TYPE }, run: LABEL.run }] }), "/t.json"), /on\.type must be one of/, "the sentinel is nobody's to write");
});

test("off is strictly boolean, beside on and run, and a near miss is refused by its name", () => {
	const refuses = (entry, why) => assert.throws(() => load([entry]), why, JSON.stringify(entry));
	for (const value of ["true", 1, null, "yes", {}]) refuses({ ...LABEL, off: value }, /^Error: trigger row 1 \(index 0\): off must be true or false \(got /);
	for (const key of ["disabled", "enabled", "Off", "is_off", "switchedOff", "paused", "active"]) refuses({ ...LABEL, [key]: false }, new RegExp(`trigger row 1 \\(index 0\\): ${key} is not a field -- did you mean "off": true`));
	for (const entry of [CRON, WATCH, LOCAL, LABEL]) {
		refuses({ ...entry, on: { ...entry.on, off: true } }, /on\.off is not a field -- did you mean "off": true, beside "on" and "run"\?/);
		refuses({ ...entry, run: { ...entry.run, disabled: true } }, /run\.disabled is not a field/);
	}
	assert.deepEqual([isOffNearMiss("off"), isOffNearMiss("offset"), isOffNearMiss("ENABLED")], [false, false, true]);
	assert.doesNotThrow(() => load([{ ...LABEL, starter: "triage@1" }]), "any other key of an entry is still ignored");
});

test("an entry that is off is validated in full, and holds its id and its forge's one comment place", () => {
	assert.throws(() => load([off({ ...LABEL, run: { kind: "github", flow: "Bad Flow" } })]), /trigger row 1 \(index 0\)/);
	assert.throws(() => load([off(CRON), CRON]), /duplicate on\.id/);
	assert.throws(() => load([off(WATCH), WATCH]), /duplicate trigger id/);
	assert.throws(() => load([off(LOCAL), LOCAL]), /duplicate local event on\.id/);
	assert.throws(() => load([off(COMMENT), { ...COMMENT, on: { type: "comment", phrase: "/pi" } }]), /comment/);
});

test("a file with an automation that is off is version 21, so an older build waits instead of running it; off: false and a name move nothing", () => {
	assert.equal(TRIGGERS_FILE_VERSION, 25);
	assert.equal(triggersFileVersionFor({ triggers: [off(LABEL)] }), 21);
	for (const same of [{ ...LABEL, off: false }, { ...LABEL, name: "Morning triage" }, LABEL]) assert.equal(triggersFileVersionFor({ triggers: [same] }), 1);
	assert.throws(() => parseTriggers(JSON.stringify({ version: 20, triggers: [off(LABEL)] }), "/t.json"), /trigger row 1 \(index 0\): off holds a value that needs triggers file version 21, and the file declares 20/);
	assert.throws(() => parseTriggersDocument(textOf([off(LABEL)]), "/t.json", { supported: 20 }), (e) => e.newer === true);
	// The writer stamps it, and takes the stamp away with the switch.
	const path = file([LABEL]);
	writeTriggers({ triggersPath: path, mutate: (list) => list.map(off) });
	assert.deepEqual([JSON.parse(readFileSync(path, "utf8")).version, JSON.parse(readFileSync(path, "utf8")).triggers[0].off], [21, true]);
	writeTriggers({ triggersPath: path, mutate: (list) => list.map(({ off: _off, ...rest }) => rest) });
	assert.equal(readFileSync(path, "utf8"), `${JSON.stringify({ triggers: [LABEL] }, null, 2)}\n`);
});

test("a dispatcher that names a watch rule that is off leaves the file loading", () => {
	const decide = { model: "openrouter/typesafe/jev-1.13", maxCostUsd: "0.001", questions: { act: { type: "choice", criteria: { investigate: "A new failure worth a look.", ignore: "Noise that needs nothing." } } }, act: { investigate: 0.7, ignore: 0.9 }, fields: ["service"] };
	const dispatchers = { night: { purpose: "Decide each admitted event.", mode: "shadow", inputs: [{ watchRule: "disk" }], decide, would: { investigate: "start triage" }, limits: { decisionsPerDay: 200, maxUsdPerDay: "0.50" } } };
	const read = (triggers) => parseTriggersDocument(textOf(triggers, { ...BLOCKS, dispatchers }), "/t.json").dispatchers.night;
	assert.deepEqual(read([off(WATCH)]), read([WATCH]), "judged as it is while the rule is on");
	assert.throws(() => read([LABEL]), /disk/, "a rule the file does not hold still refuses it");
});

// ── nothing new ─────────────────────────────────────────────────────────────────────────────────────────────────────

test("no schedule is made for one that is off, whose folder is not looked for, and hosts that differ in it disagree", () => {
	const config = { triggersFile: "/t.json", maxCostUsd: null };
	const io = (triggers) => ({ readFileSync: () => textOf(triggers), existsSync: (p) => p === "/t.json" || p === "/srv/docs" });
	assert.deepEqual(loadSchedules(config, io([off(CRON), { ...CRON, on: { ...CRON.on, id: "weekly" } }])).map((s) => s.schedulerId), ["weekly"]);
	assert.throws(() => loadSchedules(config, io([{ ...CRON, run: { ...CRON.run, folder: "/gone" } }])), /run\.folder does not exist/);
	assert.deepEqual(loadSchedules(config, io([off({ ...CRON, run: { ...CRON.run, folder: "/gone" } })])), [], "a folder that went is a reason to switch it off, never to refuse the start");
	const prints = [[CRON], [off(CRON)], [{ ...CRON, name: "Nightly docs" }]].map((t) => cronFingerprint(authoredCron(config, io(t)), { tz: "UTC" }));
	assert.notEqual(prints[0], prints[1]);
	assert.equal(prints[0], prints[2], "a name is no schedule's");
	// A cap above the deployment's is refused while it is off, as it would be the moment it is switched on.
	assert.throws(() => loadSchedules({ ...config, maxCostUsd: "1.00" }, io([off({ ...LABEL, run: { ...LABEL.run, maxCostUsd: "2.00" } })])), /trigger row 1 \(index 0\): run\.maxCostUsd is above/);
});

test("a schedule switched off is taken away though another one does not load or is refused, and only where the machines agree", async () => {
	const folder = tempDir("automation-off-folder-");
	const at = (id, over = {}) => ({ ...CRON, on: { ...CRON.on, id }, run: { ...CRON.run, folder, ...over } });
	const queue = (upsert = () => "key") => { const removed = []; return { removed, upsertJobScheduler: async (id) => upsert(id), getJobSchedulers: async () => [{ key: "nightly" }, { key: "weekly" }], removeJobScheduler: async (id) => (removed.push(id), true) }; };
	const reload = async (triggers, q, registry) => {
		const logged = [];
		const ref = { current: [{ schedulerId: "nightly" }, { schedulerId: "weekly" }] };
		const res = await reloadSchedules({ triggersFile: file(triggers), maxCostUsd: null }, q, { log: (event, fields) => logged.push([event, fields.schedulerId]), ref, registry });
		return { res, ref: ref.current.map((s) => s.schedulerId), logged };
	};
	// The folder of "weekly" is gone, which refuses the whole set and keeps the schedules that run.
	const gone = queue();
	const kept = await reload([off(at("nightly")), at("weekly", { folder: "/gone" })], gone);
	assert.match(kept.res.invalid, /run\.folder does not exist/);
	assert.deepEqual([gone.removed, kept.ref], [["nightly"], ["weekly"]], "the one that is off goes, and is no schedule this host goes on with");
	assert.ok(kept.logged.some(([event, id]) => event === "scheduler_removed_off" && id === "nightly"));
	// BullMQ refuses the pattern of "weekly": the reconcile stops before its prune.
	const refused = queue((id) => { if (id === "weekly") throw new Error("bad pattern"); return "key"; });
	assert.ok((await reload([off(at("nightly")), at("weekly")], refused)).res.failed);
	assert.deepEqual(refused.removed, ["nightly"]);
	// Another machine's file says something else: nothing is taken away on either path, as with every change of a schedule.
	const apart = queue();
	const registry = { publish: async () => {}, livePeers: async () => ({ hosts: [{ name: "mini2", fpCron: "0123456789abcdef" }] }) };
	await reload([off(at("nightly")), at("weekly", { folder: "/gone" })], apart, registry);
	assert.deepEqual(apart.removed, []);
	// A file that does not parse says nothing of what is off.
	const broken = queue();
	const path = file([CRON]);
	writeFileSync(path, "{");
	await reloadSchedules({ triggersFile: path, maxCostUsd: null }, broken, {});
	assert.deepEqual(broken.removed, []);
});

test("a start an older receiver made after the switch is refused, free, and everything that was begun before or goes on runs", async () => {
	const at = Date.parse("2026-12-15T10:00:00.000Z");
	const one = { ...LABEL, run: { ...LABEL.run } };
	let triggers = [one];
	let changed = at - 3_600_000;
	const fs = { readFileSync: () => textOf(triggers), statSync: () => ({ mtimeMs: changed, ctimeMs: changed }) };
	const since = makeSwitchedOffSince({ triggersPath: "/t.json", fs });
	const check = makeCheckSwitchedOff({ since });
	const job = { kind: "github", repo: "acme/web", flow: "triage", target: { type: "issue", number: 7 }, trigger: { deliveryId: "d-1", sender: { id: 5 }, matched: { index: 0, type: "label", label: "pi:triage" } } };
	assert.deepEqual(await check(job, { queuedAt: at }), { ok: true }, "on");
	triggers = [off(one)];
	changed = at;
	since.look();
	// A later edit of another line moves the file's time and not the switch's.
	triggers = [off(one), CRON];
	changed = at + 3_600_000;
	assert.deepEqual(await check(job, { queuedAt: at - 1 }), { ok: true }, "in line before the switch");
	assert.deepEqual(await check(job, { queuedAt: at + 5_000 }), { ok: true }, "two machines' clocks may be this far apart");
	assert.deepEqual(await check(job, { queuedAt: at + 60_000 }), { refused: true });
	const later = { queuedAt: at + 60_000 };
	for (const [what, more] of [["an approval's decision", { approvalRequestId: "r-1" }], ["a question's run", { questionContinuation: { id: "a".repeat(64), generation: 1 } }], ["a follow-up", { followUp: {} }], ["a recovery", { recoveryOf: "gh-1" }]]) assert.deepEqual(await check({ ...job, ...more }, later), { ok: true }, what);
	assert.deepEqual(await check({ ...job, parkedReply: true }, later), { ok: true, off: true }, "a reply goes on, and only with a run that waits (processor.mjs)");
	assert.deepEqual(await check({ ...job, parkedReply: true }, { queuedAt: at - 60_000 }), { ok: true }, "one given before the switch is judged as it was then");
	assert.deepEqual(await check({ ...job, parkedReply: true, replyReceivedAt: at - 60_000 }, later), { ok: true }, "by when it was given, not when the worker queued it");
	assert.deepEqual(await check({ ...job, parentJobId: "gh-1", chainDepth: 1 }, later), { ok: true }, "a job a run chained");
	assert.deepEqual(await check({ ...job, flow: "fix" }, later), { ok: true }, "another trigger's job: the row moved");
	// What the worker itself queues later than it was said is judged by when it was said.
	for (const said of ["replyReceivedAt", "commentAt"]) {
		assert.deepEqual(await check({ ...job, [said]: at - 60_000 }, later), { ok: true }, said);
		assert.deepEqual(await check({ ...job, [said]: at + 30_000 }, later), { refused: true }, said);
	}
	assert.deepEqual(await check(job, {}), { ok: true }, "a job with no time");
	// On again, and off again: the new switch's time counts.
	triggers = [one];
	since.look();
	triggers = [off(one)];
	changed = at + 7_200_000;
	assert.deepEqual(await check(job, later), { ok: true });
	assert.deepEqual(await check(job, { queuedAt: at + 7_300_000 }), { refused: true });
	// A file put back with an older time of its own is judged by when this machine wrote it.
	const restored = makeSwitchedOffSince({ triggersPath: "/t.json", fs: { ...fs, statSync: () => ({ mtimeMs: at - 86_400_000, ctimeMs: at }) } });
	assert.equal(restored.after(load([one])[0], at - 60_000, 0), false);
	// Refused for the switch, a one-shot is still armed.
	const disarmed = [];
	const disarmOnce = makeDisarmOnce({ triggersPath: "/t.json", disarm: async (x) => (disarmed.push(x.jobId), { ok: true }) });
	const once = { id: "gh-1", data: { ...job, trigger: { ...job.trigger, matched: { index: 0, type: "issue", number: 40, once: true } } } };
	await disarmOnce({ job: once, endedAt: "t", result: { outcome: "policy", reason: "automation-off" } });
	assert.deepEqual(disarmed, []);
	await disarmOnce({ job: once, endedAt: "t", result: { outcome: "completed" } });
	assert.deepEqual(disarmed, ["gh-1"]);
});

test("a schedule's run that came due after the switch is refused where the file has it off, though another machine's file keeps it firing", async () => {
	const at = Date.parse("2026-12-15T10:00:00.000Z");
	const day = 86_400_000;
	let [triggers, changed] = [[LABEL, CRON], at - 3 * day];
	const check = makeCheckSwitchedOff({ since: makeSwitchedOffSince({ triggersPath: "/t.json", fs: { readFileSync: () => textOf(triggers), statSync: () => ({ mtimeMs: changed, ctimeMs: changed }) } }) });
	const [schedule] = loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => textOf([CRON]), existsSync: () => true });
	const run = { ...schedule.data };
	// BullMQ queues a run as the one before it starts, so each was in line a day before it was due.
	const ask = (ms, { prefix = "repeat", data = run, queuedAt = ms - day } = {}) => check(data, { queuedAt, queueJobId: `${prefix}:nightly:${ms}` });
	assert.deepEqual(await ask(at + day), { ok: true }, "on");
	triggers = [LABEL, off(CRON)];
	changed = at;
	assert.deepEqual(await ask(at - 1), { ok: true }, "due before the switch: it was begun");
	assert.deepEqual(await ask(at + 1), { refused: true }, "due a moment after it, with no grace: the instant is the schedule's, no clock's");
	assert.deepEqual(await ask(at + day), { refused: true }, "in line since before the switch, and due after it");
	assert.deepEqual(await ask(at + day, { data: { ...run, task: "Another task", folder: "/srv/other" } }), { refused: true }, "as the other machine's file has it");
	// By hand and for a roadmap's due, on a machine whose file has it on: queued as it started, by that machine's clock.
	for (const prefix of ["manual", "roadmap-due"]) {
		assert.deepEqual(await ask(at, { prefix, queuedAt: at + 5_000 }), { ok: true }, prefix);
		assert.deepEqual(await ask(at - day, { prefix, queuedAt: at + 60_000 }), { refused: true }, prefix);
	}
	// A repository's schedule is a forge's job, with the same id.
	const onForge = { on: CRON.on, run: { kind: "github", repository: "acme/web", flow: "docs", task: "Update the docs" } };
	assert.deepEqual(await ask(at + day, { data: { kind: "github", repo: "acme/web", cron: true, flow: "docs", task: "Update the docs", trigger: { id: "nightly", pattern: "0 3 * * *" } } }), { refused: true });
	triggers = [off(onForge)];
	assert.deepEqual(await ask(at + day), { refused: true });
	triggers = [LABEL, off(CRON)];
	// Goes on: what a run began, another schedule's, and a local event's or a watch rule's of the same id, whose own runtimes judge it.
	for (const [what, more] of [["a recovery", { recoveryOf: "repeat:nightly:1" }], ["a chained job", { parentJobId: "repeat:nightly:1" }], ["another schedule", { trigger: { id: "weekly" } }], ["a local event", { localEvent: { id: "nightly" } }], ["a watch rule", { watch: { ruleId: "nightly" } }]]) assert.deepEqual(await ask(at + day, { data: { ...run, ...more } }), { ok: true }, what);
});

test("each row has a switch of its own: a twin's, a row that moved and one edited while it is off keep the time they had", async () => {
	const at = Date.parse("2026-12-15T10:00:00.000Z");
	const hour = 3_600_000;
	let [triggers, changed] = [[], at];
	const since = makeSwitchedOffSince({ triggersPath: "/t.json", fs: { readFileSync: () => textOf(triggers), statSync: () => ({ mtimeMs: changed, ctimeMs: changed }) } });
	const write = (list, when) => { triggers = list; changed = when; since.look(); };
	const [entry] = load([LABEL]);
	const after = (index, when, as = entry) => since.after(as, when, index);
	const other = { ...LABEL, on: { type: "label", any: ["pi:other"] } };
	write([off(LABEL), LABEL], at);
	write([off(LABEL), off(LABEL)], at + hour);
	assert.deepEqual([after(0, at + hour / 2), after(1, at + hour / 2), after(1, at + 2 * hour)], [true, false, true], "what the second started before its own switch runs");
	write([LABEL, off(LABEL)], at + 2 * hour);
	assert.deepEqual([after(0, at + 3 * hour), after(1, at + hour / 2), after(1, at + 2 * hour)], [false, false, true], "the first on again takes nothing of the second's");
	write([off(LABEL), LABEL], at + 3 * hour);
	assert.equal(after(0, at + 2.5 * hour), false, "switched over: its own new time, not the twin's");
	// A row put above it, and an edit of its run, are no switch.
	write([off(LABEL)], at + 4 * hour);
	write([other, off(LABEL)], at + 5 * hour);
	assert.equal(after(1, at + 4.5 * hour), true);
	const dearer = { ...LABEL, run: { ...LABEL.run, maxTurns: 9 } };
	write([other, off(dearer)], at + 6 * hour);
	assert.equal(after(1, at + 4.5 * hour, load([dearer])[0]), true);
	write([other, off(CRON)], at + 7 * hour);
	assert.deepEqual([after(1, at + 6.5 * hour), since.after(load([CRON])[0], at + 8 * hour), since.after(load([CRON])[0], at + 6.5 * hour)], [false, true, false], "another automation at that row has a time of its own");
});

test("the switches are looked at again at every change of the file, and once more when the watch is armed", async () => {
	const looks = [];
	let [onChange, closed, unref] = [null, 0, 0];
	const watcher = { unref: () => unref++, close: () => closed++, on() {} };
	const armed = watchSwitches({ triggersPath: "/srv/pi/triggers.json", look: () => looks.push(1), watchFn: (dir, fn) => { assert.equal(dir, "/srv/pi"); onChange = fn; return watcher; } });
	assert.deepEqual([looks.length, unref], [1, 1], "what changed before it was armed is seen");
	onChange("rename", "triggers.json");
	onChange("change", "projects.json");
	onChange("rename", null);
	assert.equal(looks.length, 3, "its own file, and a change with no name");
	await armed.close();
	onChange("rename", "triggers.json");
	assert.deepEqual([looks.length, closed], [3, 1]);
	const logged = [];
	const none = watchSwitches({ triggersPath: "/gone/triggers.json", look: () => looks.push(1), log: (event, fields) => logged.push([event, fields.reason]), watchFn: () => { throw Object.assign(new Error("no such folder"), { code: "ENOENT" }); } });
	assert.deepEqual([looks.length, logged], [4, [["switches_watch_unavailable", "ENOENT"]]]);
	await none.close();
});

test("New task names it and does not offer it, it shadows no other, and no roadmap drives it", () => {
	const twin = { ...LABEL, run: { kind: "github", flow: "fix" } };
	const rows = (triggers) => taskAutomationsOf(load(triggers), "github:acme/web").map((a) => [a.index, a.name ?? null, a.flow, a.not]);
	assert.deepEqual(rows([LABEL, twin]), [[0, null, "triage", null], [1, null, "fix", "shadowed"]]);
	assert.deepEqual(rows([{ ...off(LABEL), name: "Morning triage" }, twin]), [[0, "Morning triage", "triage", "off"], [1, null, "fix", null]]);
	assert.equal(taskAutomationsOf(load([off(LABEL)]), "github:acme/web")[0].digest, taskAutomationsOf(load([LABEL]), "github:acme/web")[0].digest, "an ask confirmed before it was switched off finds it again");
	assert.equal(automationWith(textOf([off(LABEL)]), "/t.json", 0, { maxTurns: 3 }).entry.run.maxTurns, 3);
	const drive = { ...LABEL, run: { ...LABEL.run, roadmapDrive: { project: "docs" } } };
	assert.deepEqual([driveTriggersOf(load([drive]), "docs").length, driveTriggersOf(load([off(drive)]), "docs").length], [1, 0]);
});

test("a comment cannot summon a flow that only an automation that is off would run", () => {
	assert.deepEqual([...routableFlows(load([off(LABEL), COMMENT]))], ["planner"]);
	assert.deepEqual([...routableFlows(entriesAsWritten(load([off(LABEL), COMMENT])))], ["triage", "planner"], "and one summoned before is still that flow's job");
});

// ── work already begun ──────────────────────────────────────────────────────────────────────────────────────────────

/** `judge(text)` answers for a job of the automation: the same while it is on, off, and named, and not the same once it changed. */
function goesOn(entry, judge, { changed, refuses }) {
	const before = judge(textOf([entry]));
	assert.deepEqual(judge(textOf([off(entry)])), before, "off");
	assert.deepEqual(judge(textOf([{ ...off(entry), name: "Morning triage" }])), before, "off and named");
	assert.deepEqual(judge(textOf([{ ...entry, name: "Morning triage" }])), before, "named");
	const other = judge(textOf([off(changed)]));
	assert.deepEqual(other, refuses, "what changed beside the switch still counts");
	assert.notDeepEqual(before, other);
	return before;
}

test("a random pool's job in line keeps its reviewed pool", () => {
	const modelSelection = { strategy: "random", candidates: ["openai/gpt-5.4", "anthropic/claude-haiku-4-5"] };
	const entry = { ...LABEL, run: { ...LABEL.run, models: modelSelection.candidates, modelSelection } };
	const job = { kind: "github", flow: "triage", modelSelection, ...matched("label", { label: "pi:triage" }) };
	const changed = { ...entry, run: { ...entry.run, modelSelection: { ...modelSelection, candidates: ["openai/gpt-5.4"] } } };
	assert.deepEqual(goesOn(entry, (text) => makeCheckModelSelectionPolicy({ triggersPath: "/t.json", fs: fsOf(text) })(job), { changed, refuses: { refused: "model-selection-policy-changed" } }), { ok: true });
	// And the retry of a one-shot's own job, which spent it on an earlier attempt, after it was switched off.
	const once = { on: CLOSE.on, run: { ...CLOSE.run, models: modelSelection.candidates, modelSelection } };
	const spent = { ...once, on: { ...once.on, disarmed: { at: "2026-12-10T10:00:00.000Z", jobId: "job-1" } } };
	const again = { kind: "github", flow: "deploy", modelSelection, ...matched("issue", { action: "closed", number: 40, once: true }) };
	const check = (entryNow, queueJobId) => makeCheckModelSelectionPolicy({ triggersPath: "/t.json", fs: fsOf(textOf([entryNow])) })(again, { queueJobId });
	assert.deepEqual([check(off(spent), "job-1"), check(off(spent), "job-2")], [{ ok: true }, { refused: "model-selection-policy-changed" }]);
});

test("a job that may merge keeps its permission, which a name is no part of", () => {
	const entry = { ...LABEL, run: { ...LABEL.run, mayMerge: true } };
	const [parsed] = load([entry]);
	const digest = mergePolicyDigest(parsed);
	assert.equal(mergePolicyDigest(load([{ ...entry, name: "Morning triage" }])[0]), digest, "a receiver of another release makes the same one");
	const job = { kind: "github", flow: "triage", mayMerge: true, mayMergePolicy: digest, ...matched("label", { label: "pi:triage" }) };
	assert.deepEqual(goesOn(entry, (text) => makeCheckMergePolicy({ triggersPath: "/t.json", fs: fsOf(text) })(job), { changed: { ...entry, run: { ...entry.run, maxTurns: 3 } }, refuses: { refused: "merge-policy-changed" } }), { ok: true });
});

test("a queued fork keeps its trigger's authority", () => {
	const job = { kind: "github", flow: "planner", ...matched("comment", { phrase: "@pi" }) };
	const forkPolicy = forkPolicyDigest({ triggersPath: "/t.json", job, fs: fsOf(textOf([COMMENT])) }).digest;
	assert.deepEqual(goesOn(COMMENT, (text) => makeCheckForkPolicy({ triggersPath: "/t.json", fs: fsOf(text) })({ ...job, forkPolicy }), { changed: { ...COMMENT, run: { ...COMMENT.run, maxTurns: 3 } }, refuses: { refused: "fork-trigger-changed" } }), { ok: true });
});

test("an approval that waits is still decided, and an open question is not withdrawn", () => {
	const gated = { ...LABEL, run: { ...LABEL.run, resume: true, gates: ["deploy"] } };
	const job = { ...gated.run, ...matched("label", { label: "pi:triage" }) };
	assert.equal(goesOn(gated, (text) => makeCheckApprovalPolicy({ triggersPath: "/t.json", parseTriggers, fs: fsOf(text) })(job), { changed: { ...gated, run: { ...gated.run, gates: ["release"] } }, refuses: { refused: "approval-policy-changed" } }).ok, true);
	const asks = { ...LABEL, run: { ...LABEL.run, resume: true, awaitInput: true } };
	const configDigest = entryQuestionDigest(load([asks])[0]);
	// What it answers holds the entry its run goes on with (issue #1470): as written, and a name changes nothing of that run.
	const policy = (text) => {
		const { entry, ...rest } = makeCheckQuestionPolicy({ triggersPath: "/t.json", parseTriggers, fs: fsOf(text) })({ triggerIndex: 0, configDigest });
		return entry === undefined ? rest : { ...rest, run: entry.run };
	};
	assert.deepEqual(goesOn(asks, policy, { changed: { ...asks, run: { ...asks.run, flow: "planner" } }, refuses: { refused: "question-policy-changed" } }), { ok: true, index: 0, run: load([asks])[0].run });
});

test("a pull request's follow-ups still find it", () => {
	const entry = { ...LABEL, run: { ...LABEL.run, resume: true } };
	assert.deepEqual(followUpPolicyOf(asWritten(load([off(entry)])[0])), followUpPolicyOf(load([entry])[0]));
	assert.equal(followUpPolicyOf(load([off(entry)])[0]), null, "and the sentinel itself has none, which is why they ask for it as written");
});

test("a local command's event that came in before still runs", async () => {
	const [trigger] = load([LOCAL]);
	const generation = "a".repeat(32);
	const job = { id: localEventJobId(generation), data: JSON.parse(JSON.stringify(buildLocalEventJob(trigger, generation))) };
	const check = (entry) => makeLocalEventRuntime({ store: { async read() { return { current: { generation, phase: "claimed", dueAt: 0 } }; } }, worker: "mini1", triggersPath: "/t.json", now: () => 1, readFile: () => textOf([entry]) }).check(job);
	assert.deepEqual([await check(LOCAL), await check(off(LOCAL)), await check({ ...off(LOCAL), name: "Tidy" })], Array(3).fill({ ok: true, index: 0 }));
	assert.equal((await check(off({ ...LOCAL, run: { ...LOCAL.run, command: "other" } }))).reason, "local-event-trigger-changed");
});

test("a finding admitted before is the same rule's, named or not", () => {
	const digest = (entry) => watchRuleDigest(asWritten(load([entry])[0]));
	assert.deepEqual([digest(off(WATCH)), digest({ ...WATCH, name: "Disk" })], [digest(WATCH), digest(WATCH)]);
	assert.notEqual(digest({ ...WATCH, run: { ...WATCH.run, task: "Other" } }), digest(WATCH));
});

test("every pickup read of the live file answers for an automation that is off as it did while it was on", async () => {
	const cronJob = { kind: "local", folder: "/srv/docs", flow: "docs", task: "Update the docs", trigger: { id: "nightly" } };
	const labelJob = { kind: "github", repo: "acme/web", flow: "triage", ...matched("label", { label: "pi:triage" }) };
	const ask = async (entry, make, ...args) => Promise.all([entry, off(entry), { ...off(entry), name: "x" }].map((e) => make({ triggersPath: file([e], {}) })(...args)));
	const same = async (entry, make, want, ...args) => assert.deepEqual(await ask(entry, make, ...args), Array(3).fill(want), make.name);
	await same({ ...CRON, run: { ...CRON.run, portfolio: true } }, makeCheckPortfolioFlag, true, cronJob);
	await same({ ...CRON, run: { ...CRON.run, roadmap: { project: "docs" } } }, makeCheckRoadmapFlag, "docs", cronJob);
	await same({ ...LABEL, run: { ...LABEL.run, privateEndpoints: ["bench"] } }, makeCheckPrivateEndpoints, { ok: true, ids: ["bench"] }, { ...labelJob, privateEndpoints: ["bench"] });
	await same({ ...LABEL, run: { ...LABEL.run, quotaReserve: true } }, makeCheckQuotaReserve, true, labelJob);
	await same({ ...LABEL, run: { ...LABEL.run, locks: ["build"] } }, makeFindLocks, { locks: ["build"] }, labelJob);
	await same({ ...LABEL, run: { ...LABEL.run, thinkingLevel: "high" } }, makeFindThinkingLevel, { level: "high" }, labelJob);
	await same({ ...LABEL, run: { ...LABEL.run, requires: ["gpu"] } }, makeFindRequires, { requires: ["gpu"] }, labelJob);
	await same({ ...LABEL, run: { ...LABEL.run, memory: "6g", cpus: 1 } }, makeFindTriggerSize, { memory: "6g", cpus: 1 }, labelJob);
	await same({ ...LABEL, run: { ...LABEL.run, maxTurns: 3, models: ["openai/gpt-5.4"] } }, makeCheckWaitSkew, { skewed: true, field: "models" }, labelJob);
	await same(CLOSE, makeCheckOnceSpent, { ok: true }, { kind: "github", flow: "deploy", ...matched("issue", { number: 40, once: true }) });
	assert.deepEqual([...declaredLocks({ triggersPath: file([off({ ...LABEL, run: { ...LABEL.run, locks: ["build"] } })]) })], [["build", [{ index: 0, type: "label" }]]]);
	const bundles = { secretBundles: { docs: { profile: "lab", ref: "vault://docs", project: "docs" } } };
	const bundleOf = (entry) => makeFindSecretBundle({ triggersPath: file([entry], bundles) })(labelJob, { project: "docs" });
	assert.deepEqual([bundleOf(off(LABEL)), bundleOf(off({ ...LABEL, run: { ...LABEL.run, secretBundle: false } })).optedOut], [bundleOf(LABEL), true]);
});

test("a one-shot that is off is still armed, and a run of it that ends while it is off spends it", async () => {
	assert.equal(asWritten(load([off(CLOSE)])[0]).on.once, true);
	const at = "2026-12-10T10:00:00.000Z";
	const now = () => Date.parse(at);
	const path = file([off(CLOSE)]);
	assert.deepEqual(await disarmTrigger({ triggersPath: path, index: 0, number: 40, flow: "deploy", jobId: "job-1", at, now }), { ok: true });
	const [entry] = JSON.parse(readFileSync(path, "utf8")).triggers;
	assert.deepEqual([entry.off, entry.on.disarmed], [true, { at, jobId: "job-1" }]);
	assert.equal(asWritten(parseTriggers(readFileSync(path, "utf8"), path)[0]).on.type, "disarmed", "switched on again, it is spent");
	// A local event's one-shot is found by its definition, which the switch is no part of.
	const once = { ...LOCAL, on: { ...LOCAL.on, once: true, number: 7 } };
	const job = buildLocalEventJob(load([once])[0], "a".repeat(32));
	assert.deepEqual(await disarmTrigger({ triggersPath: file([off(once)]), number: 7, command: "tidy", localEvent: job.localEvent, jobId: "job-2", at, now }), { ok: true });
});

test("a run dated by hand before the schedule was switched off still finds its trigger, and a folder is still kept from what may hold it", () => {
	const config = { triggersFile: "/t.json", maxCostUsd: null };
	const io = (triggers) => ({ readFileSync: () => textOf(triggers), existsSync: () => true });
	assert.deepEqual(offScheduleOf(config, "nightly", io([off(CRON)])), loadSchedules(config, io([CRON]))[0]);
	assert.deepEqual([offScheduleOf(config, "nightly", io([CRON])), offScheduleOf(config, "gone", io([off(CRON)])), offScheduleOf({ triggersFile: null }, "nightly")], [null, null, null]);
	assert.deepEqual(envelopeJobPaths(config, io([off(CRON), off(LOCAL)])).cronFolders, ["/srv/docs", "/srv/ops"]);
	const skilled = { ...LABEL, run: { ...LABEL.run, skillsDir: "/srv/skills" } };
	assert.deepEqual(triggerMounts(load([off(CRON), off(skilled)])), { triggerFolders: ["/srv/docs"], skillsDirs: ["/srv/skills"] }, "which no resident's folder may be or hold");
});

test("a sandbox is prepared from it as from a spent one-shot", () => {
	const config = { workerName: "mini1", triggersFile: "/t.json", sandboxRetentionHours: 4, backends: ["local"], defaultBackend: "local", egress: true, egressProxy: "proxy", jobImage: "pi-job:1" };
	const plan = (entry) => planSandboxPreparation({ request: { host: "mini1", repo: "acme/web", triggerIndex: 0 }, config, triggersText: textOf([entry]) });
	assert.equal(plan(off({ ...LABEL, run: { ...LABEL.run, image: "ghcr.io/acme/job:2" } })).plan?.image, "ghcr.io/acme/job:2");
});

// ── a backup ────────────────────────────────────────────────────────────────────────────────────────────────────────

test("a restore leaves off what a person switched off since the backup, wherever it stands, and switches nothing else", () => {
	const other = { ...LABEL, on: { type: "label", any: ["pi:other"] } };
	const then = textOf([CRON, LABEL, COMMENT]);
	const now = textOf([other, { ...off(LABEL), name: "Morning triage" }, { ...off(CRON) }, COMMENT]);
	assert.deepEqual(offAgainstBackup(now, then).stays.map((r) => [r.index, r.flow]), [[0, "docs"], [1, "triage"]], "by what each is, not by its row");
	const kept = keepSwitchedOff(then, now);
	assert.deepEqual(JSON.parse(kept).triggers.map((t) => t.off ?? false), [true, true, false]);
	assert.equal(JSON.parse(kept).version, 21);
	assert.doesNotThrow(() => parseTriggers(kept, "/t.json"));
	assert.deepEqual(JSON.parse(keepSwitchedOff(textOf([off(LABEL)]), textOf([LABEL]))).triggers[0].off, true, "one the backup has off comes back off");
	for (const none of [null, "{", "[]", textOf([LABEL])]) assert.equal(keepSwitchedOff(then, none), then, "the very text");
	assert.equal(keepSwitchedOff("{", now), "{", "a file nothing loads starts nothing");
});

test("a restore finds an automation by its id or its forge, else by its name or its row, never takes a twin for it, and says which it did not find", () => {
	const edited = (entry) => ({ ...entry, run: { ...entry.run, maxTurns: 9 } });
	const X = { ...LABEL, on: { type: "label", any: ["pi:x"] }, run: { ...LABEL.run, flow: "fix" } };
	const found = (now, then) => { const got = offAgainstBackup(textOf(now), textOf(then)); return [got.stays.map((r) => r.index), got.unmatched.map((r) => r.index)]; };
	// What the file holds once is found by that, though its run was edited and the rows above it are gone.
	for (const [kind, entry] of Object.entries({ cron: CRON, watch: WATCH, local: LOCAL, comment: COMMENT })) {
		assert.deepEqual(found([off(edited(entry.run.command ? { ...entry, run: { ...entry.run, command: "sweep" } } : { ...entry, run: { ...entry.run, flow: "other" } }))], [X, entry]), [[1], []], kind);
	}
	assert.deepEqual(found([off({ ...CRON, on: { ...CRON.on, id: "weekly" } })], [CRON]), [[], [0]], "another id is another schedule");
	assert.deepEqual(found([off(COMMENT)], [{ ...COMMENT, run: { ...COMMENT.run, kind: "gitlab" } }]), [[], [0]], "another forge's comment rule is another one");
	// The others: the same row with the same skill, or the name a person gave it.
	assert.deepEqual(found([off(edited(LABEL))], [LABEL]), [[0], []]);
	assert.deepEqual(found([{ ...off(edited(LABEL)), name: "Triage" }], [X, { ...LABEL, name: "Triage" }]), [[1], []]);
	assert.deepEqual(found([X, off(edited(LABEL))], [LABEL]), [[0], []], "edited and moved: its event and what it runs still tell it");
	// Two label automations of one skill, the first deleted here since: the second is never taken for it (the review's case).
	const [a, b] = ["pi:a", "pi:b"].map((name) => ({ on: { type: "label", any: [name] }, run: { kind: "github", flow: "fix" } }));
	assert.deepEqual(found([off(edited(b))], [a, b]), [[1], []]);
	const wider = { ...b, on: { type: "label", any: ["pi:b", "pi:c"] } };
	assert.deepEqual(found([off(wider)], [a, b]), [[], [0]], "its labels changed too: said, and never the other one switched off for it");
	assert.deepEqual(found([off({ ...wider, name: "Bugs" })], [a, { ...b, name: "Bugs" }]), [[1], [0]], "by its name alone: off, and said as not certain");
	assert.deepEqual(found([{ ...off(b), name: "Triage" }, { ...a, name: "Old" }], [{ ...a, name: "Triage" }, b]), [[1], []], "a name given to another automation since");
	assert.deepEqual(found([off({ ...LABEL, run: { ...LABEL.run, flow: "planner" } })], [LABEL]), [[], [0]], "another skill at that row is another one");
	// Twins: by their names, then their rows, then their order. One that is on keeps its own row.
	const second = { ...LABEL, name: "second" };
	assert.deepEqual(found([LABEL, off(second)], [LABEL, second]), [[1], []]);
	assert.deepEqual(found([off({ ...LABEL, name: "first" }), second], [second, { ...LABEL, name: "first" }]), [[1], []]);
	assert.deepEqual(found([LABEL, off(LABEL)], [LABEL, LABEL]), [[1], []]);
	assert.deepEqual(found([X, LABEL, off(LABEL)], [LABEL, LABEL]), [[1], []], "a row put above them since moved both");
	assert.deepEqual(found([X, { ...LABEL, name: "first" }, off(LABEL)], [LABEL, LABEL]), [[1], []], "and a name given since tells nothing of the other");
	assert.deepEqual(found([LABEL, off(LABEL)], [LABEL, LABEL, LABEL]), [[1], []], "one more there: each its own row");
	assert.deepEqual(found([off(LABEL)], [LABEL, LABEL]), [[0, 1], []], "a twin deleted here since would start what was stopped");
	// Off here and off there: found, and there is nothing to say.
	assert.deepEqual(found([off(LABEL)], [off(LABEL)]), [[], []]);
	// A file that does not load still says what a person switched off in it.
	const broken = JSON.stringify({ version: 99, triggers: [off(CRON), "not an entry", { ...off(LABEL), disabled: true }] });
	assert.throws(() => parseTriggers(broken, "/t.json"));
	assert.deepEqual(offAgainstBackup(broken, textOf([LABEL, CRON])).stays.map((r) => r.label), ["label trigger #1", 'cron "nightly"']);
	assert.deepEqual(offAgainstBackup(broken, textOf([CRON])).unmatched, [{ index: 2, label: "label trigger #3", flow: "triage" }], "by its row in the file as it stands");
});

test("switching an automation off ended none of its follow-ups, so a restore starts none again", () => {
	const entry = { ...LABEL, run: { ...LABEL.run, resume: true } };
	assert.deepEqual(followUpsStartingAgain({ triggers: textOf([off(entry)]), projects: null }, { triggers: textOf([entry]), projects: null }), []);
});
