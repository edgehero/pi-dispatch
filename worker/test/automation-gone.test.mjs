import assert from "node:assert/strict";
import { utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { followUpJobFields } from "../src/follow-up-start.mjs";
import { newTaskJobFields } from "../src/new-task-taker.mjs";
import { makePickupFileGates } from "../src/pickup-file-gates.mjs";
import { withTriggerNow } from "../src/question-runtime.mjs";
import { enqueueForgeJob } from "../src/queue.mjs";
import { driveJobFields } from "../src/roadmap-drive-start.mjs";
import { automationDigest, queuedByField, queuedByOf, queuedByRows } from "../src/trigger-identity.mjs";
import { makeCheckAutomationGone, queuedByEntries } from "../src/triggers-file.mjs";
import { parseTriggers, triggersFileVersionFor } from "../src/triggers.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1542: a job says which entry of triggers.json queued it, and the worker refuses one whose entry was deleted.

const label = (name, flow = "fix", run = {}, more = {}) => ({ on: { type: "label", any: [name] }, run: { kind: "github", flow, ...run }, ...more });
const textOf = (triggers) => { const version = triggersFileVersionFor({ triggers }); return JSON.stringify({ ...(version > 1 && { version }), triggers }); };
const load = (triggers) => parseTriggers(textOf(triggers), "/t.json");
/** The job `entries[index]` queues, as the filters say it. */
const jobOf = (entries, index, matched = {}) => {
	const entry = entries[index];
	return { kind: "github", repo: "acme/web", target: { type: "issue", number: 4 }, flow: entry.run.flow, queuedBy: queuedByOf(load(entries)[index]), trigger: { deliveryId: "d", matched: { index, type: entry.on.type, ...(entry.on.any && { label: entry.on.any[0] }), ...matched } } };
};
const QUEUED = 1_700_000_000_000;
/** The answer over a file that holds `triggers`, written `after` ms from when the job was queued. */
async function ask(triggers, job, { after = 60_000, queuedAt = QUEUED, text = textOf(triggers) } = {}) {
	const path = join(tempDir("automation-gone-"), "triggers.json");
	writeFileSync(path, text);
	utimesSync(path, new Date(), new Date(QUEUED + after));
	const said = await makeCheckAutomationGone({ triggersPath: path })(job, { queuedAt });
	// A preview's file has no time of its own: it is the one about to be written.
	const gate = await makePickupFileGates({ triggersPath: path, allowedModels: null, fs: { readFileSync: () => text } })({ ...job }, { queueJobId: "gh-1", queuedAt });
	if (after > 0) assert.equal(gate.refused === "automation-gone", said.gone === true, JSON.stringify(gate));
	return said;
}
const A = label("pi:fix");
const B = label("pi:docs", "docs");
const C = label("pi:plan", "plan");
const GONE = { gone: true };
const OK = { ok: true };

test("a job whose automation was deleted is refused, wherever the others moved, and a moved one goes on", async () => {
	const rows = [A, B, C];
	assert.deepEqual(await ask([B, C], jobOf(rows, 0)), GONE, "deleted, and another entry on its row");
	assert.deepEqual(await ask([], jobOf(rows, 0)), GONE, "deleted, and nothing left");
	assert.deepEqual(await ask([A, B], jobOf(rows, 2)), GONE, "deleted, and no row there");
	assert.deepEqual(await ask([B, C], jobOf(rows, 1)), OK, "the row above it was deleted");
	assert.deepEqual(await ask([C, B, A], jobOf(rows, 0)), OK, "put in another order");
	assert.deepEqual(await ask([{ ...A, off: true }, B], jobOf(rows, 0)), OK, "switched off is not deleted");
	assert.deepEqual(await ask([B], jobOf([{ ...A, off: true }, B], 0)), GONE, "nor is one that was off when it queued");
});

test("a job of an automation that was only edited goes on, whatever part was edited", async () => {
	const job = jobOf([A, B], 0);
	for (const [what, edited] of Object.entries({
		"a setting": label("pi:fix", "fix", { maxCostUsd: "2.00" }), "a second label": { ...A, on: { type: "label", any: ["pi:fix", "bug"] } },
		"what it runs": label("pi:fix", "repair"), "its label": label("pi:repair"), "a name it gained": { ...A, name: "Fix it" },
	})) assert.deepEqual(await ask([edited, B], job), OK, what);
	const rewritten = label("pi:repair", "repair");
	assert.deepEqual(await ask([rewritten, B], job), OK, "its label and what it runs, both: it stands where it stood, among the same ones");
	assert.deepEqual(await ask([rewritten, C], job), GONE, "with another one changed too, and no name, nothing says that it is the same one");
	assert.deepEqual(await ask([B, rewritten], job), GONE, "nor on another row: one was deleted there and another one made");
	assert.deepEqual(await ask([rewritten], job), GONE, "nor in a file that lost one");
	assert.deepEqual(await ask([{ on: { type: "comment", phrase: "@pi" }, run: rewritten.run }, B], job), GONE, "another kind of event is another automation");
	const last = jobOf([B, A], 1);
	assert.deepEqual([await ask([B, rewritten], last), await ask([B], last)], [OK, GONE]);
	const named = jobOf([{ ...A, name: "Fix it" }, B], 0);
	assert.deepEqual(await ask([B, { ...label("pi:repair", "repair"), name: "Fix it" }], named), OK, "its name says so, on any row");
	assert.deepEqual(await ask([label("pi:repair"), B], jobOf([B, A], 1)), GONE, "what runs the same on another row is another automation");
});

test("a comment rule stays the one that queued a job whose flow another rule offered, though it was edited and moved and that rule is gone", async () => {
	const ask1 = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "triage" } };
	const job = { ...jobOf([ask1, B], 0, { phrase: "@pi" }), flow: "docs" };
	assert.deepEqual(await ask([C, { ...ask1, run: { ...ask1.run, maxTurns: 9 } }], job), OK);
	assert.deepEqual(await ask([C, { ...ask1, on: { type: "comment", phrase: "@bot" } }], job), GONE, "another phrase is another rule");
});

test("two alike: the job of the one that stays is found by its own entry, and the other's by its own", () => {
	const [first, second] = [A, label("pi:fix", "fix", { maxTurns: 9 })];
	const rows = [first, second];
	const [one, two] = [jobOf(rows, 0), jobOf(rows, 1)];
	assert.deepEqual([queuedByRows(load(rows), one), queuedByRows(load(rows), two)], [{ same: [0], edited: [] }, { same: [1], edited: [] }]);
	const edited = [label("pi:fix", "fix", { maxTurns: 40 }), second];
	assert.deepEqual([queuedByRows(load(edited), one), queuedByRows(load(edited), two)], [{ same: [], edited: [0], sure: true }, { same: [1], edited: [] }], "its own was edited and nothing else: it is still the one on its row");
	assert.deepEqual(queuedByRows(load([...edited, C]), one), { same: [], edited: [0, 1] }, "beside another change it may be either's, and is never taken for the other's alone");
	const twins = [A, A], twin = jobOf(twins, 0);
	assert.deepEqual(queuedByRows(load([label("pi:fix", "fix", { maxTurns: 40 }), A]), twin), { same: [], edited: [0], sure: true }, "nor a twin's, which has its digest");
	const named = [{ ...A, name: "one" }, { ...A, name: "two" }];
	assert.deepEqual(queuedByRows(load([C, { ...label("pi:x", "x"), name: "one" }, named[1]]), jobOf(named, 0)), { same: [], edited: [1], sure: true }, "a name says it before the digest");
	assert.deepEqual(queuedByRows(load([named[1], named[0]]), jobOf(named, 0)), { same: [1], edited: [] });
});

test("a spent one-shot's own job goes on, and a job that says nothing of its entry is as before", async () => {
	const once = { on: { type: "issue", action: ["closed"], number: 40, once: true }, run: { kind: "github", flow: "deploy" } };
	const spent = { ...once, on: { ...once.on, disarmed: { at: "2026-12-25T00:00:00Z", jobId: "gh-1" } } };
	const job = jobOf([once, A], 0, { action: "closed", once: true });
	assert.deepEqual(await ask([spent, A], job), OK);
	assert.deepEqual(await ask([A], job), GONE);
	// Firing changes no automation: another one that was rewritten whole is known beside it, whenever that was.
	const rewritten = label("pi:repair", "repair");
	for (const [then, now] of [[once, spent], [spent, spent], [once, once]]) assert.deepEqual(await ask([now, rewritten], jobOf([then, A], 1)), OK);
	assert.deepEqual(await ask([{ ...once, run: { ...once.run, maxTurns: 3 } }, rewritten], jobOf([spent, A], 1)), GONE);
	assert.throws(() => queuedByEntries("{", "/t.json"));
	const { queuedBy: _said, ...older } = jobOf([A, B], 0);
	assert.deepEqual(await ask([B], older), OK, "an older worker or receiver queued it");
	assert.deepEqual(await ask([B], { ...older, queuedBy: { digest: "x" } }), OK, "nor is what this cannot read a proof");
});

test("a comment that chose another automation's skill is its comment rule's, also once that skill's automation is gone", async () => {
	const rule = { on: { type: "comment", phrase: "@pi" }, run: { kind: "github", flow: "planner" } };
	const job = { ...jobOf([rule, B], 0, { phrase: "@pi" }), flow: "docs" };
	assert.deepEqual(await ask([{ ...rule, run: { ...rule.run, maxTurns: 5 } }], job), OK);
	assert.deepEqual(await ask([B], job), GONE);
});

test("a schedule is found by its id, and an event or a watch rule is left to its own check", async () => {
	const cron = (id, more = {}) => ({ on: { type: "cron", id, pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/docs", flow: "docs", task: "t", ...more } });
	const job = { kind: "local", folder: "/srv/docs", flow: "docs", task: "t", trigger: { id: "nightly", pattern: "0 3 * * *" } };
	assert.deepEqual(await ask([cron("weekly"), cron("nightly", { task: "other" })], job), OK);
	assert.deepEqual(await ask([cron("weekly")], job), GONE);
	assert.deepEqual(await ask([cron("weekly")], { ...job, localEvent: {} }), OK);
	assert.deepEqual(await ask([cron("weekly")], { ...job, watch: {} }), OK);
	assert.deepEqual(await ask([], { kind: "local", folder: "/srv/docs", flow: "docs" }), OK, "a run started by hand is no automation's");
});

test("a file last written before the job was asked for is an older copy, not a delete", async () => {
	const job = jobOf([A, B], 0);
	assert.deepEqual(await ask([B], job, { after: -60_000 }), OK, "a machine that has not been given the new automation yet");
	assert.deepEqual(await ask([B], job, { queuedAt: null }), OK, "no time says nothing");
	// Asked for before the file was written, and queued after it.
	for (const field of ["commentAt", "replyReceivedAt", "recoveryOfCreatedAt"]) assert.deepEqual(await ask([B], { ...job, [field]: QUEUED - 120_000 }, { after: -60_000 }), GONE, field);
});

test("no file, a broken one and a newer release's are never a refusal, and an edit is read at once", async () => {
	const job = jobOf([A, B], 0);
	assert.deepEqual(await makeCheckAutomationGone({ triggersPath: "" })(job, { queuedAt: QUEUED }), OK);
	assert.deepEqual(await makeCheckAutomationGone({ triggersPath: "/nowhere/t.json" })(job, { queuedAt: QUEUED }), OK);
	assert.deepEqual(await ask([], job, { text: '{"triggers":[{"on":{}}]}' }), OK);
	assert.deepEqual(await ask([], job, { text: '{"version":9999,"triggers":[]}' }), { newer: true });
	const path = join(tempDir("automation-gone-"), "triggers.json");
	const check = makeCheckAutomationGone({ triggersPath: path });
	writeFileSync(path, textOf([A, B]));
	assert.deepEqual(await check(job, { queuedAt: QUEUED }), OK);
	writeFileSync(path, textOf([B]));
	assert.deepEqual(await check(job, { queuedAt: QUEUED }), GONE);
});

test("what a job says is closed: the entry in one value, what it runs, and its name", () => {
	const [entry] = load([{ ...A, name: "Fix it", off: true }]);
	const by = queuedByOf(entry);
	assert.deepEqual([Object.keys(by), by.digest, by.name], [["digest", "on", "run", "name"], automationDigest(entry.written), "Fix it"]);
	const [bare] = load([A]);
	assert.deepEqual(Object.keys(queuedByOf(bare)), ["digest", "on", "run", "beside"], "what stands beside it is said of one with no name alone");
	assert.deepEqual(Object.keys(queuedByOf({ ...bare })), ["digest", "on", "run"], "and not of one that no file holds");
	assert.deepEqual(queuedByField(queuedByOf(bare)), queuedByOf(bare));
	assert.deepEqual(queuedByField({ ...by, more: 1 }), by);
	for (const bad of [null, [], "x", { ...by, digest: "x" }, { ...by, run: 7 }, { ...by, on: undefined }, { ...by, beside: "x" }, { ...by, name: "a\nb" }, { digest: by.digest }]) assert.equal(queuedByField(bad), null, JSON.stringify(bad));
});

test("every job this worker makes of an automation says which one, and the queue keeps it", async () => {
	const [entry] = load([A]);
	const by = queuedByOf(entry);
	const item = { title: "T", body: "", labels: [] };
	const scope = { kind: "github", repo: "acme/web" };
	const jobs = {
		drive: driveJobFields({ trigger: entry, index: 0, scope, number: 4, item, project: "web", roadmapId: "0123456789abcdef", deliveryId: "d" }),
		followUp: followUpJobFields({ found: { entry, index: 0 }, made: { repo: "acme/web", matched: { index: 0, type: "label", label: "pi:fix" } }, number: 4, item, policy: {}, followUp: {}, deliveryId: "d" }),
		// What a person chose for this one task is not the automation's: it stays the one the file has.
		newTask: newTaskJobFields({ ask: { id: "a", title: "T", options: { maxTurns: 5 }, project: "web", by: "rob", automation: { index: 0, labels: ["pi:fix"] } }, entry: { ...entry, run: { ...entry.run, maxTurns: 5 } }, base: entry, scope, number: 4 }),
		// A question goes on as its automation is now, so it says that one.
		question: withTriggerNow({ ...jobOf([label("pi:fix", "fix", { maxTurns: 3 })], 0) }, entry),
	};
	for (const [what, job] of Object.entries(jobs)) assert.deepEqual(job.queuedBy, by, what);
	const added = [];
	const queue = { name: "pi-jobs", add: async (name, data, opts) => { added.push(data); return { id: opts.jobId, data }; }, getJob: async () => null };
	await enqueueForgeJob(queue, "github", { ...jobOf([A], 0), queuedBy: { ...by, more: 1 } });
	assert.deepEqual(added.map((d) => [d.queuedBy, d.trigger.queuedBy, d.dataVersion]), [[by, undefined, undefined]], "at job level, and an older worker takes it as before");
	await assert.rejects(enqueueForgeJob(queue, "github", { ...jobOf([A], 0), queuedBy: { digest: "x" } }), /queued-by-invalid/);
});
