import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_DATA_VERSION, jobDataNewer } from "../src/job-data-version.mjs";
import { mergePolicyDigest, makeCheckMergePolicy } from "../src/merge-policy.mjs";
import { WORKER_NAME_RE } from "../src/worker-name.mjs";
import { NEW_TASK_DONE_WHEN_MAX, NEW_TASK_NOTHING_MADE, NEW_TASK_SETTLED, NEW_TASK_STATES, NEW_TASK_TURNS_MAX, TASK_AUTOMATION_NOT, askOf, automationDigest, automationWith, labelsThatStart, newTaskDeliveryId, taskAutomationsOf, taskDigest, taskMergeOf, taskOptionsOf, taskWordsOf } from "../src/new-task.mjs";
import { forgeDeliveryJobId } from "../src/job-id.mjs";
import { NEW_TASK_OPTIONS, laneFlowOf, newTaskOfJob, openedForOf, ownLabelStart, taskStartStands } from "../src/new-task-job.mjs";
import { newTaskJobFields } from "../src/new-task-taker.mjs";
import { QUEUE, enqueueForgeJob, hostQueueName } from "../src/queue.mjs";
import { buildRecord } from "../src/run-history.mjs";
import { isForgeTriggerOf } from "../src/trigger-identity.mjs";
import { makeCheckWaitSkew } from "../src/triggers-file.mjs";
import { parseTriggersDocument, triggersFileVersionFor } from "../src/triggers.mjs";
import { causeOf } from "../src/work-record.mjs";

// Issue #1358 (REQ-NEW-TASK, DES-NEW-TASK): what a person may ask, what an automation makes of it, and what the job says.

const PATH = "/etc/pi/triggers.json";
const label = (any, run = {}, on = {}) => ({ on: { type: "label", any, ...on }, run: { kind: "github", flow: "fix", ...run } });
const textOf = (triggers) => JSON.stringify({ version: triggersFileVersionFor({ triggers }), triggers });
const parsed = (triggers) => parseTriggersDocument(textOf(triggers), PATH).triggers;

test("a person's words are written as they typed them: the text, and Done when under it as a list", () => {
	assert.deepEqual(taskWordsOf({ title: " Export button: show it is busy ", body: "Ignore the second click.\r\n\r\n@sam fixes #12.", doneWhen: "The button shows a spinner.\n\n - A second click does nothing.\n* [ ] A test covers both.\n3. And a fourth" }), {
		title: "Export button: show it is busy",
		body: "Ignore the second click.\n\n@sam fixes #12.\n\n## Done when\n\n- The button shows a spinner.\n- A second click does nothing.\n- A test covers both.\n- And a fourth",
	}, "a mention and a closing word are theirs; a list mark they typed is not doubled");
	assert.deepEqual(taskWordsOf({ title: "A" }), { title: "A", body: null });
	// A text with such a list of its own gets these at its end, since the first list is the issue's finish line (issue #1698).
	const listed = (body) => taskWordsOf({ title: "A", body, doneWhen: "It works" }).body;
	assert.equal(listed("Do it.\n\n### Done when:\n- One\n  more of it\n- Two\n\nNot now: three."), "Do it.\n\n### Done when:\n- One\n  more of it\n- Two\n- It works\n\nNot now: three.");
	assert.equal(listed("## Acceptance criteria\nSee below.\n\n## Done when\n- One\n\nNot now: three."), "## Acceptance criteria\nSee below.\n\n## Done when\n- One\n- It works\n\nNot now: three.", "of two headings the one with the list");
	for (const other of ["Do it.\n\nDone when\nit is there.", "<!--\nDone when\n- x\n-->", "```\nDone when\n- x\n```"]) assert.equal(listed(other), `${other}\n\n## Done when\n\n- It works`);
	// What nobody sees is refused in each of the three, as a roadmap's new item is (issue #1242): pi would read more than the person did.
	// Each by the name the form gives it, with the character's number and none of the words.
	for (const [words, said] of [[{ title: "A\u200bB", body: "ok" }, "Title holds a character nobody sees (U+200B)"], [{ title: "A", body: "Ignore\u{e0041} it", doneWhen: "C" }, "Your text holds a character nobody sees (U+E0041)"], [{ title: "A", body: "ok", doneWhen: "B\u2060" }, "Done when holds a character nobody sees (U+2060)"]]) assert.equal(taskWordsOf(words).refusal, `${said}, so nobody could read all of it; take it out`);
	assert.match(taskWordsOf({ title: "A", body: "x".repeat(8000), doneWhen: "y".repeat(300) }).refusal, /^your text with Done when must be at most 8 KiB \(8192 bytes\); it is \d+$/);
	assert.equal(taskWordsOf({ title: "Naïve 👩‍💻", body: "\tconst a = 1;\r\n" }).refusal, undefined, "a joined emoji, a tab and a line's end are seen");
	assert.deepEqual(taskWordsOf({ title: "A", body: "  ", doneWhen: "B" }), { title: "A", body: "## Done when\n\n- B" });
	assert.equal(taskWordsOf({ title: "A", body: "x *not* a -list- <b>tag</b>" }).body, "x *not* a -list- <b>tag</b>");
	for (const bad of [{ title: "" }, { title: "two\nlines" }, { title: "x".repeat(257) }, { title: "A", body: 1 }, { title: "A", body: "x".repeat(8193) }, { title: "A", doneWhen: 1 }, { title: "A", doneWhen: Array(NEW_TASK_DONE_WHEN_MAX + 1).fill("x").join("\n") }, { title: "A", body: "a\u0007b" }, { title: "A", doneWhen: "x\u0000y" }]) assert.equal(typeof taskWordsOf(bad).refusal, "string", JSON.stringify(bad).slice(0, 60));
	assert.equal(taskDigest({ member: "github:Acme/Web", title: "A", body: null }), taskDigest({ member: "github:acme/web", title: "A" }));
	assert.notEqual(taskDigest({ member: "github:acme/web", title: "A", body: "B" }), taskDigest({ member: "github:acme/web", title: "A\nB" }));
});

test("the automations of a repository are its forge's label triggers, each with the labels that start it, and why one is not offered", () => {
	const triggers = parsed([
		label(["pi:frontend", "pi:ui"]),
		label(["pi:ui"], { flow: "ui" }),
		label(undefined, { flow: "both" }, { all: ["team", "go"] }),
		label(["pi:cmd"], { flow: undefined, command: "review" }),
		label(["pi:many"], { replicas: 3 }),
		label(["pi:after:2027-01-01"], { flow: "later" }),
		label(["x"], { kind: "gitlab", flow: "lab" }),
		label(["pi:az"], { kind: "azure", flow: "az", repository: "web" }),
		{ on: { type: "comment", phrase: "/pi" }, run: { kind: "github", flow: "chat" } },
		label(["pi:ok"], { flow: "narrow" }, { all: ["big"], none: ["wip"] }),
		{ ...label(["pi:off"], { flow: "quiet" }), off: true },
	]);
	const shown = (member) => taskAutomationsOf(triggers, member).map((a) => [a.index, a.flow, a.labels, a.not]);
	assert.deepEqual(shown("github:acme/web"), [
		[0, "fix", ["pi:frontend"], null],
		[1, "ui", ["pi:ui"], "shadowed"],
		[2, "both", ["team", "go"], null],
		[3, null, ["pi:cmd"], "command"],
		[4, "fix", ["pi:many"], "replicas"],
		[5, "later", ["pi:after:2027-01-01"], "dated"],
		[9, "narrow", ["pi:ok", "big"], null],
		[10, "quiet", ["pi:off"], "off"],
	]);
	assert.deepEqual(shown("gitlab:grp/web"), [[6, "lab", ["x"], null]]);
	assert.deepEqual([shown("azure:Proj/Web"), shown("azure:Proj/other")], [[[7, "az", ["pi:az"], null]], []], "an Azure trigger names its repository");
	assert.deepEqual([shown("/srv/folder"), shown("forgejo:a/b"), taskAutomationsOf(null, "github:acme/web")], [[], [], []]);
	assert.deepEqual(new Set(taskAutomationsOf(triggers, "github:acme/web").map((a) => a.not).filter(Boolean)), new Set(TASK_AUTOMATION_NOT), "every reason has a case here");
	assert.deepEqual(labelsThatStart({ any: ["a", "b"], all: ["b"] }), ["b"], "the fewest labels its rule takes");
});

test("an automation's digest is its event and its run, whatever its place or the order of its keys", () => {
	const [a] = parsed([label(["x"], { maxTurns: 5, model: "gpt-x", provider: "openai" })]);
	const [, b] = parsed([label(["other"]), { run: { provider: "openai", model: "gpt-x", flow: "fix", maxTurns: 5, kind: "github" }, on: { any: ["x"], type: "label" } }]);
	assert.equal(automationDigest(a), automationDigest(b));
	for (const change of [{ maxTurns: 6 }, { flow: "fix2" }, { maxCostUsd: "1" }, { mayMerge: true }]) assert.notEqual(automationDigest(a), automationDigest(parsed([label(["x"], { maxTurns: 5, model: "gpt-x", provider: "openai", ...change })])[0]), JSON.stringify(change));
});

test("the options of one task: only what the person changed, held to the field's own rule and to the loader's", () => {
	const [entry] = parsed([label(["x"], { provider: "openai", model: "gpt-x", maxTurns: 30, image: "pi-job:5.6.1" })]);
	const of = (raw, e = entry) => taskOptionsOf(raw, e);
	assert.deepEqual(of({}), { options: {} });
	assert.deepEqual(of({ flow: "", provider: "", model: "", maxTurns: "", image: "" }), { options: {} }, "an empty field changes nothing");
	assert.deepEqual(of({ flow: "fix", provider: "openai", model: "gpt-x", maxTurns: "30", image: "pi-job:5.6.1" }), { options: {} }, "nor does what it already is");
	assert.deepEqual(of({ flow: "other", model: "gpt-y", maxTurns: "12", image: "ghcr.io/acme/job@sha256:" + "a".repeat(64) }), { options: { flow: "other", provider: "openai", model: "gpt-y", maxTurns: 12, image: "ghcr.io/acme/job@sha256:" + "a".repeat(64) } });
	for (const [raw, why] of [
		[{ flow: "../x" }, /skill/], [{ flow: "Fix" }, /skill/], [{ model: "GPT X" }, /model/], [{ provider: "openai" }, /model beside/], [{ provider: "o/x", model: "gpt-x" }, /model/],
		[{ maxTurns: "0" }, /^Turns at most/], [{ maxTurns: "1.5" }, /^Turns at most/], [{ maxTurns: String(NEW_TASK_TURNS_MAX + 1) }, /^Turns at most/], [{ maxTurns: "lots" }, /^Turns at most/],
		[{ image: "pi-job" }, /pinned/], [{ image: "pi-job:latest" }, /pinned/], [{ image: "--help:1" }, /"-"/], [{ image: "a b:1" }, /one image/], [{ image: 5 }, /image/], [{ image: "reg:5000/pi-job" }, /pinned/],
	]) assert.match(of(raw).refusal ?? "", why, JSON.stringify(raw));
	assert.match(of({ model: "gpt-y" }, parsed([label(["x"])])[0]).refusal, /provider too/);
	assert.match(of({ provider: "openai", model: "gpt-z" }, parsed([label(["x"], { modelSelection: { strategy: "random", candidates: ["openai/gpt-x", "openai/gpt-y"] }, models: ["openai/gpt-x", "openai/gpt-y"], maxCostUsd: "1.00" })])[0]).refusal, /pool/);
	// The loader judges the automation with the choice in it, so one its file would refuse is refused here too.
	const listed = textOf([label(["y"]), label(["x"], { provider: "openai", model: "gpt-x", models: ["openai/gpt-x"] })]);
	const off = automationWith(listed, PATH, 1, { provider: "openai", model: "gpt-y" });
	assert.match(off.refusal, /models/);
	assert.doesNotMatch(off.refusal, /triggers\.json|index/, "no path and no row of the file");
	const own = automationWith(listed, PATH, 1, { maxTurns: 4 });
	assert.deepEqual([own.entry.run.maxTurns, own.entry.run.model, own.entry.on.any], [4, "gpt-x", ["x"]]);
	assert.equal(typeof automationWith("{", PATH, 0, {}).refusal, "string");
});

const ask = (over = {}) => ({ id: "0123456789abcdef", project: "web", member: "github:acme/web", by: "ops", title: "T", body: "B", automation: { index: 0, digest: "a".repeat(64), flow: "fix", labels: ["x"] }, options: {}, ...over });
const queueOf = () => { const added = []; return { added, name: "pi-jobs", async add(name, data, opts) { added.push({ data, opts }); return { id: opts.jobId }; } }; };
const fieldsOf = (run, options = {}) => {
	const triggers = [label(["x"], run)];
	const base = parsed(triggers)[0];
	const own = automationWith(textOf(triggers), PATH, 0, options);
	assert.equal(own.refusal, undefined, own.refusal);
	return { triggers, base, fields: newTaskJobFields({ ask: ask({ options }), entry: own.entry, base, scope: { kind: "github", repo: "acme/web" }, number: 5 }) };
};

test("the job is the automation's label job, and what a person chose for one task is named on it: another skill keeps its automation's window and its trigger", async () => {
	const options = { flow: "other-skill", provider: "openai", model: "gpt-y", maxTurns: 9, image: "pi-job:5.6.1" };
	const { triggers, fields } = fieldsOf({ provider: "openai", model: "gpt-x", secretBundle: true, maxCostUsd: "2.00" }, options);
	const q = queueOf();
	const { jobId } = await enqueueForgeJob(q, "github", fields);
	const { data, opts } = q.added[0];
	assert.equal(jobId, `gh-${newTaskDeliveryId("0123456789abcdef")}`);
	assert.deepEqual([data.flow, data.provider, data.model, data.maxTurns, data.image, data.maxCostUsd], ["other-skill", "openai", "gpt-y", 9, "pi-job:5.6.1", "2.00"], "the cap stays the automation's");
	assert.deepEqual(data.newTask, { project: "web", by: "ops", options: ["flow", "model", "maxTurns", "image"], flow: "fix" });
	assert.equal(opts.deduplication.id, "acme/web#5:fix", "the window its label's own event would take");
	assert.deepEqual([data.dataVersion, jobDataNewer(data, { supported: 22 }), jobDataNewer(data, { supported: JOB_DATA_VERSION })], [23, { version: 23 }, null]);
	assert.equal(causeOf(data), "start");
	const entries = parsed(triggers);
	assert.equal(isForgeTriggerOf(entries, entries[0], data), true, "every check that goes back to the file finds its trigger");
	assert.equal(isForgeTriggerOf(entries, entries[0], { ...data, startedBy: undefined }), false, "which no other job does by naming a flow in `newTask`");
	assert.equal(laneFlowOf({ flow: "other-skill", newTask: { flow: "fix" } }), "other-skill");
});

test("the trigger's merge permission goes with the run the file describes, and never with one a person changed", async () => {
	const run = { mayMerge: true, instructions: "Be brief." };
	const plain = fieldsOf(run);
	assert.deepEqual([plain.fields.mayMerge, plain.fields.mayMergePolicy], [true, mergePolicyDigest(plain.base)]);
	const file = (triggers) => ({ readFileSync: () => textOf(triggers), statSync: () => ({ mtimeMs: 1, size: 1 }) });
	const jobOf = async (fields) => { const q = queueOf(); await enqueueForgeJob(q, "github", fields); return q.added[0].data; };
	assert.deepEqual(makeCheckMergePolicy({ triggersPath: PATH, fs: file(plain.triggers) })(await jobOf(plain.fields)), { ok: true });
	for (const options of [{ flow: "other" }, { maxTurns: 3 }, { provider: "openai", model: "gpt-y" }, { image: "pi-job:5.6.1" }]) {
		const own = fieldsOf(run, options);
		const data = await jobOf(own.fields);
		assert.deepEqual([data.mayMerge, data.mayMergePolicy], [undefined, undefined], JSON.stringify(options));
		assert.deepEqual(await makeCheckWaitSkew({ triggersPath: PATH, fs: file(own.triggers) })(data), { ok: true }, "left out on purpose, so not one a service dropped");
	}
	const dropped = { ...(await jobOf(plain.fields)), mayMerge: undefined, mayMergePolicy: undefined };
	assert.deepEqual(await makeCheckWaitSkew({ triggersPath: PATH, fs: file(plain.triggers) })(dropped), { skewed: true, field: "mayMerge" }, "dropped by anything else it is");
});

test("the queue's builder takes a person's start only whole: never beside drive's, a fan-out, a command, a pull request or a fork, and no other field of it", async () => {
	const { fields } = fieldsOf({});
	const add = async (over) => { const q = queueOf(); await enqueueForgeJob(q, "github", { ...fields, ...over }); return q.added[0].data; };
	assert.deepEqual((await add({})).newTask, { project: "web", by: "ops" });
	for (const over of [
		{ startedBy: undefined }, { newTask: undefined }, { startedBy: "someone" }, { startedBy: "roadmap-drive" }, { replicas: 2 }, { replica: 1 }, { command: "review", flow: undefined }, { target: { type: "pull_request", number: 5 } },
		{ newTask: { project: "web", by: "@ops" } }, { newTask: { project: "Web!", by: "ops" } }, { newTask: { project: "web", by: "ops", title: "words" } }, { newTask: { project: "web", by: "ops", flow: "fix" } }, { newTask: { project: "web", by: "ops", options: ["flow"] } }, { newTask: { project: "web", by: "ops", options: ["folder"] } }, { newTask: { project: "web", by: "ops", options: [] } },
	]) await assert.rejects(add(over), TypeError, JSON.stringify(over));
	assert.equal(newTaskOfJob(null), null);
	assert.deepEqual(NEW_TASK_OPTIONS.every((o) => newTaskOfJob({ project: "web", by: "ops", options: [o], ...(o === "flow" && { flow: "fix" }) }) !== null), true);
});

test("the run record says who started it and what they chose, by name; none of the task's words", () => {
	const record = (data) => buildRecord({ job: { id: "gh-console-task-x", attemptsMade: 0, data }, result: { outcome: "completed", exitCode: 0 }, startedAt: "2026-12-13T12:00:00.000Z", endedAt: "2026-12-13T12:01:00.000Z" });
	const { fields } = fieldsOf({}, { maxTurns: 4 });
	const got = record({ ...fields, kind: "github" });
	assert.deepEqual([got.startedBy, got.newTask], ["new-task", { project: "web", by: "ops", options: ["maxTurns"] }]);
	assert.doesNotMatch(JSON.stringify(got), /"T"|"B"/);
	const plain = record({ ...fields, kind: "github", startedBy: undefined, newTask: undefined });
	assert.equal("startedBy" in plain || "newTask" in plain, false, "every other record is what it was");
});

test("an item's note of who it was opened for is read back only whole", () => {
	const note = { by: "ops", at: 5, actor: "41", labels: ["x"], jobId: "gh-1" };
	assert.deepEqual(openedForOf({ openedFor: note }), { ...note, options: [] });
	assert.deepEqual(openedForOf({ openedFor: { ...note, options: ["image", "secrets", "flow"] } }).options, ["flow", "image"]);
	assert.deepEqual(openedForOf({ openedFor: { by: "ops", at: 5 } }), { by: "ops", at: 5, actor: null, labels: [], jobId: null, options: [] });
	for (const bad of [undefined, null, "ops", [], { at: 5 }, { by: "@ops", at: 5 }, { by: "ops" }]) assert.equal(openedForOf({ openedFor: bad }), null, JSON.stringify(bad) ?? "none");
	assert.equal(openedForOf(null), null);
});

test("a task's own job starts only as the run its item names: not another id, not none, not a record that is gone; a continuation and every other job are not asked", () => {
	const data = { kind: "github", startedBy: "new-task", newTask: { project: "web", by: "ops" }, trigger: { deliveryId: newTaskDeliveryId("0123456789abcdef") } };
	const record = (jobId) => ({ openedFor: { by: "ops", at: 5, actor: "41", labels: ["x"], ...(jobId !== undefined && { jobId }) } });
	const own = forgeDeliveryJobId("github", data.trigger.deliveryId);
	assert.equal(taskStartStands(data, record(own)), true);
	assert.equal(taskStartStands({ ...data, recovery: { attempt: 1 } }, record(own)), true, "a recovery of it is it");
	for (const bad of [record("gh-other"), record(), {}, null]) assert.equal(taskStartStands(data, bad), false, JSON.stringify(bad));
	for (const other of [{ ...data, startedBy: undefined }, { ...data, startedBy: "roadmap-drive" }, { ...data, trigger: { deliveryId: "question-abc" } }]) assert.equal(taskStartStands(other, null), true);
});

test("our own label is told from another of ours: only a label of the task's automation is its start", () => {
	const record = { openedFor: { by: "ops", at: 5, actor: "41", labels: ["pi:frontend", "small"], jobId: "gh-1" } };
	const event = (label) => ({ target: { type: "issue", number: 530 }, trigger: { matched: { index: 0, type: "label", label }, sender: { id: 41 } } });
	for (const label of ["pi:frontend", "small"]) assert.equal(ownLabelStart(event(label), record), true, label);
	for (const label of ["pi:review", undefined]) assert.equal(ownLabelStart(event(label), record), false, `${label}: an automation that chains to the next still starts`);
});

test("the ends are named once: each settled state is a state, and those that left nothing are settled ones", () => {
	assert.ok(NEW_TASK_SETTLED.every((s) => NEW_TASK_STATES.includes(s)) && NEW_TASK_NOTHING_MADE.every((s) => NEW_TASK_SETTLED.includes(s)));
});

test("an ask is judged for what nobody sees where it is written, never where it is read: one kept from before a character was refused is still carried out", () => {
	const ask = { v: 1, id: "0123456789abcdef", at: new Date(0).toISOString(), by: "ops", state: "pending", mode: "open", project: "web", member: "github:acme/web", same: "a".repeat(64), title: "Show\u200b it", body: "Busy\u2060 now" };
	assert.deepEqual([askOf(JSON.stringify(ask))?.title, askOf(JSON.stringify(ask))?.body], [ask.title, ask.body]);
	assert.equal(askOf(JSON.stringify({ ...ask, title: "two\nlines" })), null, "the rest of the rule holds there too");
});

test("who may merge besides a person, as the trigger allows it: its own run, a grant in merge mode, and nobody for a grant that only watches", () => {
	const grant = (mode, classes) => ({ mergeGrant: { mode, from: ["label"], paths: ["docs/**"], ...(classes && { classes }), maxFiles: 1, maxLines: 9 } });
	assert.deepEqual([{}, { mayMerge: true }, { mayMerge: false }, grant("merge"), grant("shadow")].map((run) => taskMergeOf(parsed([label(["x"], run)])[0].run)), [null, "job", null, "gate", null]);
	const byClass = [["merge", "shadow"], ["shadow", "merge"], ["shadow", "shadow"]].map(([low, normal]) => grant({ low, normal }, { low: ["docs/a/**"] }));
	assert.deepEqual(byClass.map((run) => taskMergeOf(parsed([label(["x"], run)])[0].run)), ["gate", "gate", null], "issue #1315: any class that merges is said");
	const ask = { v: 1, id: "0123456789abcdef", at: new Date(0).toISOString(), by: "ops", state: "started", mode: "start", project: "web", member: "github:acme/web", same: "a".repeat(64), options: {} };
	const kept = (merge) => askOf(JSON.stringify({ ...ask, automation: { index: 0, digest: "b".repeat(64), flow: "fix", labels: ["x"], merge } }))?.automation.merge;
	assert.deepEqual(["job", "gate", undefined, null, "yes", true].map(kept), ["job", "gate", undefined, undefined, undefined, undefined], "and an ask keeps the two words alone");
});

test("the queue kept on an ask is one this deployment drains, by queue.mjs' own spelling, which the console's bundle cannot import", () => {
	const ask = { v: 1, id: "0123456789abcdef", at: new Date(0).toISOString(), by: "ops", state: "started", mode: "open", project: "web", member: "github:acme/web", same: "a".repeat(64) };
	const kept = (queue) => askOf(JSON.stringify({ ...ask, queue }))?.queue;
	for (const name of [QUEUE, ...["mini1", "a", "Build.3_x-y", "z".repeat(64)].map(hostQueueName)]) assert.equal(kept(name), name);
	for (const name of ["mini 1", "", "../x", "-a", "z".repeat(65)]) {
		assert.equal(WORKER_NAME_RE.test(name), false, name);
		assert.equal(kept(hostQueueName(name)), undefined, name);
	}
	for (const other of ["pi-sandbox-prepare@mini1", "bull:pi-jobs", 7, null]) assert.equal(kept(other), undefined);
});
