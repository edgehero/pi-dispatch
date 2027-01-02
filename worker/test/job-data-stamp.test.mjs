import assert from "node:assert/strict";
import { test } from "node:test";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VERSION, JOB_DATA_VERSION_FIELD, jobDataNewer, withJobDataVersion } from "../src/job-data-version.mjs";
import { enqueueForgeJob, enqueueLateForgeJob, enqueueLocalJob, enqueueLocalJobReporting } from "../src/queue.mjs";
import { loadSchedules } from "../src/schedules.mjs";
import { approvalTargetKey } from "../src/approval-state.mjs";

// The job data builders stamp `dataVersion` (issue #761, DES-STORE-VERSION-WHEN-NEEDED): the lowest version the data's
// fields need, never below the version the input arrived with, and nothing at all while that is 1. The shipped table names
// few fields, so a job with none of them is byte-identical; an INJECTED table runs the machinery. Input from a release newer than the
// builder's throws a RangeError (`code: "newer-release"`) before anything is queued.

// A future field: an existing job data key stands in for it, at version 2, with a build that reads version 2.
const V2 = Object.freeze({ table: Object.freeze({ waitFor: 2 }), supported: 2 });
const WAIT = [{ profile: "jira", ticket: "PD-1" }];

function fakeQueue(request = null) {
	const adds = [];
	const redis = {
		eval() {
			throw new Error("binding must only read");
		},
		async get(key) {
			if (request && key === approvalTargetKey({ kind: "github", ...FORGE })) return request.requestId;
			return request ? JSON.stringify(request) : null;
		},
	};
	return {
		adds,
		name: "pi-jobs",
		client: Promise.resolve(redis),
		async add(name, data, opts) {
			adds.push({ name, data, opts });
			return { id: opts.jobId };
		},
		async getJob(id) {
			const added = adds.find((a) => a.opts.jobId === id);
			return added ? { data: added.data, timestamp: 0, getState: async () => "waiting" } : null;
		},
	};
}

const FORGE = { repo: "acme/web", target: { type: "issue", number: 7 }, flow: "fix", trigger: { deliveryId: "d-761", sender: { id: 1 } } };
const LOCAL = { folder: "/srv/site", flow: "tidy", task: "t", now: new Date("2026-11-02T09:00:00Z") };

test("the shipped table names what an older worker would misread, and this build reads version 39", () => {
	// Issue #796: an older worker would run a plain paid job in a canary's place. Issue #800: it would run the job with what its trigger takes away.
	// Issue #888: it would run the job under its own fixed 30 minutes, past a ceiling the trigger set or short of a long run it allowed.
	// Issue #1328: it would run the job without the tool its trigger offers, on a clean record.
	// Issue #1268: it would run what a learning automation started with no check of its switch, and count it as a person's.
	assert.deepEqual(JOB_DATA_FIELD_VERSIONS, { dispatcherStart: 29, fixDraft: 28, proposeViews: 28, packageCanary: 2, excludeExtensions: 3, excludeExtensionTools: 3, idleTimeoutMinutes: 4, stallTimeoutMinutes: 4, maxMinutes: 4, mayMerge: 5, mayMergePolicy: 5, localEvent: 6, worker: 6, modelSelection: 7, modelSelectionGeneration: 7, privateEndpoints: 8, secretFiles: 9, duplicateOf: 10, windowEndsAt: 10, auxiliaryModels: 11, maxSubscriptionUsd: 12, deferredStart: 14, deferredStartWake: 14, questionAnswer: 15, questionContinuation: 15, requires: 28, cron: 16, mergeReview: 17, startedBy: 18, roadmapDrive: 18, locks: 19, thinkingLevel: 20, followUp: 21, council: 22, newTask: 23, taskDraft: 24, folderTask: 25, todoReport: 26, byCouncil: 28, councilWord: 28, byChange: 28, mainCheck: 29, loginsAsked: 28, onlyLoginsAsked: 35 });
	// Issue #1605: an older worker would run the job on its host's default login, on a plan its automation did not name.
	// Issue #932: it would read a notice that a request was dropped as a forge job and run its flow, the very request refused.
	// Issue #918: it would start a paid job that cannot reach the device its trigger names.
	// Explicit auxiliary grants need 11: dropping one changes the models and billing routes a reviewed panel may use.
	// Issue #1008: a subscription allowance needs 12: dropping it runs the job's subscription calls with no dollar limit.
	// Issue #996: a random pool's weights need 13, a value rule rather than a field (store-version.test.mjs probes it).
	// Issue #1126: a dated request needs 14: an older worker would run it now, and read a wake notice as a forge job.
	// Issue #917: a question's console answer and its continuation need 15: an older worker would run the answer as a
	// request, or the continuation without its answer and without claiming its question.
	// Issue #834: a cron run on a repository needs 16: an older worker would read it as a webhook job with no target. A
	// merge gate step needs 17, a value rule on `kind` (store-version.test.mjs probes it).
	// Issue #1254: a job drive's real starts queued needs 18: an older worker would run it as a person's label job, without
	// asking at pickup whether drive may still start it.
	// Issue #1394: a carried lock list needs 19: an older worker would run the job beside the jobs it was meant to wait for.
	// Issue #1409: a thinking level needs 20: an older worker would read a trigger's level as a fork's, refuse it for the
	// primary model alone, and hand a fallback a runner that refuses it after the container started.
	// Issue #1309 part 3: a follow-up needs 21: an older worker would run it as a person's label job, without what failed and
	// without asking at pickup whether it may still start.
	// Issue #1240: a council needs 22: an older worker would read its kind as a forge it holds no sign-in for, and the council's
	// record would wait for votes nobody is asked for.
	// Issue #1358: a task a person made in the console needs 23: an older worker would judge one given another skill as a changed
	// trigger's job, and say nowhere that a person started it.
	// Issue #1358 part 2: a draft of a task needs 24: an older worker would read its kind as a forge, and run the job it resolves to
	// as a local job of no folder, with none of a draft's bounds.
	// Issue #1358: the run of a task with no forge needs 25: an older worker would run it in the person's own folder, with no task to read.
	// Issue #1456: a limit at "none" needs 26, by a value rule: an older worker would hand its container a word for a number of turns.
	// Issue #1470: a To do's report needs 26: an older worker would quote the order number and the note it holds on the item.
	// Issue #1310: an automation's own review, its looks and a follow-up for what it found need 27, by value rules: an older
	// worker would record a grant's decision for a run no grant covers, or rebuild no follow-up of the cause review.
	// Issue #1241: a run that goes on by what a project's council settled needs 28: an older worker would run it as one a person answered.
	// Issue #1568, in the same release: a task's last round, and one of more than three rounds, need 28: an older worker would run the one as any follow-up.
	// Issue #1674: a look at the goals needs 31, by a value rule: an older worker would take it for a draft of a task and end it as one that is not there.
	// Issue #1743: one that writes a To do's steps anew needs 33, by the same rule and for the same reason.
	// Issue #1745: a report that sends pi another way needs 34: an older worker would refuse it as no report and drop what a person said.
	// Issue #1778: a job held to some logins needs 35: an older worker would move it to another login when its own is full.
	// Issue #1778: a pool that splits a model between its agents needs 36: an older worker would refuse the pool as one it cannot read.
	// Issue #1697: a task or a draft with pictures needs 37, by value rules: an older worker would run it without them and say nothing of it.
	// Issue #1736: an answer an agent's session sent for a person needs 38, by a value rule: an older worker would name the session as if a person had answered.
	// Issue #1843: work that another agent than pi began needs 39, by a value rule: an older worker has none to go on with.
	// Issue #1848: a command that keeps a roadmap needs 40, by a value rule: an older worker would run it as any command.
	assert.equal(JOB_DATA_VERSION, 40);
	assert.equal(JOB_DATA_VERSION_FIELD, "dataVersion");
});

test("every builder's data is unchanged by the stamp today: no dataVersion key, and every key it always had", async () => {
	const q = fakeQueue();
	await enqueueForgeJob(q, "github", { ...FORGE, waitFor: WAIT });
	await enqueueLateForgeJob(q, "github", { ...FORGE, trigger: { ...FORGE.trigger, deliveryId: "d-late" } });
	await enqueueLocalJob(q, LOCAL);
	for (const { data } of q.adds) assert.equal(Object.hasOwn(data, JOB_DATA_VERSION_FIELD), false, JSON.stringify(data));
	// Byte-identical: the exact text of a forge job and a local job, keys in their order, undefined fields dropped.
	assert.equal(JSON.stringify(q.adds[0].data), '{"kind":"github","repo":"acme/web","target":{"type":"issue","number":7},"flow":"fix","trigger":{"deliveryId":"d-761","sender":{"id":1}},"waitFor":[{"profile":"jira","ticket":"PD-1"}]}');
	assert.equal(JSON.stringify(q.adds[2].data), '{"kind":"local","folder":"/srv/site","flow":"tidy","task":"t"}');
	// A version-1 input (written by hand, or by a build that stamped 1) is stored as nothing, version 1's spelling.
	await enqueueForgeJob(q, "github", { ...FORGE, trigger: { ...FORGE.trigger, deliveryId: "d-v1" }, dataVersion: 1 });
	assert.equal(Object.hasOwn(q.adds.at(-1).data, JOB_DATA_VERSION_FIELD), false);
});

test("with an injected table, a forge job using the field is stamped with the lowest version it needs, last, and one without it is not", async () => {
	const q = fakeQueue();
	await enqueueForgeJob(q, "github", { ...FORGE, waitFor: WAIT }, { dataVersions: V2 });
	assert.equal(q.adds[0].data.dataVersion, 2);
	assert.equal(Object.keys(q.adds[0].data).at(-1), "dataVersion");
	await enqueueForgeJob(q, "github", { ...FORGE, trigger: { ...FORGE.trigger, deliveryId: "d-2" } }, { dataVersions: V2 });
	assert.equal(Object.hasOwn(q.adds[1].data, "dataVersion"), false, "unsetting the field drops the stamp");
	await enqueueLateForgeJob(q, "github", { ...FORGE, waitFor: WAIT, trigger: { ...FORGE.trigger, deliveryId: "d-3" } }, { dataVersions: V2 });
	assert.equal(q.adds[2].data.dataVersion, 2, "the late-message path stamps through the same builder");
	await enqueueLocalJob(q, { ...LOCAL, models: ["anthropic/m"] }, { dataVersions: { table: Object.freeze({ models: 2 }), supported: 2 } });
	assert.equal(q.adds[3].data.dataVersion, 2, "and the local builder");
	const reported = await enqueueLocalJobReporting(q, { ...LOCAL, task: "u", models: ["anthropic/m"] }, { dataVersions: { table: Object.freeze({ models: 2 }), supported: 2 } });
	assert.equal(reported.existing, null);
	assert.equal(q.adds[4].data.dataVersion, 2);
});

test("an input's own version is kept when its fields need less (a stored job re-enqueued is never lowered)", async () => {
	const q = fakeQueue();
	await enqueueForgeJob(q, "github", { ...FORGE, dataVersion: 2 }, { dataVersions: { supported: 2 } });
	assert.equal(q.adds[0].data.dataVersion, 2);
	await enqueueLocalJob(q, { ...LOCAL, dataVersion: 2 }, { dataVersions: { supported: 2 } });
	assert.equal(q.adds[1].data.dataVersion, 2);
});

test("input from a newer release (or a version nothing wrote) throws newer-release before anything is queued", async () => {
	const newerRelease = (e) => e instanceof RangeError && e.code === "newer-release" && !/PD-1/.test(e.message);
	for (const dataVersion of [JOB_DATA_VERSION + 1, String(JOB_DATA_VERSION + 1), 0, null]) {
		const q = fakeQueue();
		await assert.rejects(enqueueForgeJob(q, "github", { ...FORGE, waitFor: WAIT, dataVersion }), newerRelease, String(dataVersion));
		await assert.rejects(enqueueLateForgeJob(q, "github", { ...FORGE, dataVersion }), newerRelease);
		await assert.rejects(enqueueLocalJob(q, { ...LOCAL, dataVersion }), newerRelease);
		await assert.rejects(enqueueLocalJobReporting(q, { ...LOCAL, dataVersion }), newerRelease);
		assert.equal(q.adds.length, 0, "nothing queued");
	}
});

test("a malformed dataVersion (present, not a whole number of 1 or more) is held like a newer one, and its words never say 'above'", async () => {
	// No release writes one. The processor's gate defers such a job (`jobDataNewer` answers for it), which spends nothing
	// and which an operator can cancel; running it would guess at data nothing here wrote. A builder refuses to rebuild it.
	const words = `job data carries a dataVersion this build cannot read (newer than ${JOB_DATA_VERSION}, or not a whole number of 1 or more), so it cannot rebuild it`;
	for (const dataVersion of [null, "1", 1.5, 0]) {
		assert.deepEqual(jobDataNewer({ ...FORGE, dataVersion }), { version: null }, JSON.stringify(dataVersion));
		assert.throws(() => withJobDataVersion({ ...FORGE, dataVersion }), (e) => e instanceof RangeError && e.message === words, JSON.stringify(dataVersion));
		const q = fakeQueue();
		await assert.rejects(enqueueForgeJob(q, "github", { ...FORGE, dataVersion }), (e) => e.code === "newer-release" && e.message === words);
		assert.equal(q.adds.length, 0, "nothing queued");
	}
	// A newer one says the same, with this build's version in it.
	assert.throws(() => withJobDataVersion({ ...FORGE, dataVersion: JOB_DATA_VERSION + 2 }, { supported: JOB_DATA_VERSION + 1 }), (e) => e.message === words.replace(`newer than ${JOB_DATA_VERSION}`, `newer than ${JOB_DATA_VERSION + 1}`));
});

test("with an injected value table, the builders stamp a wider value of an existing field and leave an ordinary one byte-identical", async () => {
	// A condition kind this build does not have stands in for one a later release adds to `waitFor`.
	const valueTable = Object.freeze({ waitFor: (conditions) => (Array.isArray(conditions) && conditions.some((c) => Object.hasOwn(c ?? {}, "issueClosed")) ? JOB_DATA_VERSION + 1 : 1) });
	const q = fakeQueue();
	await enqueueForgeJob(q, "github", { ...FORGE, waitFor: [...WAIT, { issueClosed: 12 }] }, { dataVersions: { valueTable, supported: JOB_DATA_VERSION + 1 } });
	assert.equal(q.adds[0].data.dataVersion, JOB_DATA_VERSION + 1);
	assert.equal(Object.keys(q.adds[0].data).at(-1), "dataVersion");
	assert.deepEqual(jobDataNewer(q.adds[0].data), { version: JOB_DATA_VERSION + 1 }, "a worker of this build's version defers it");
	await enqueueForgeJob(q, "github", { ...FORGE, waitFor: WAIT, trigger: { ...FORGE.trigger, deliveryId: "d-plain" } }, { dataVersions: { valueTable, supported: JOB_DATA_VERSION + 1 } });
	assert.equal(JSON.stringify(q.adds[1].data), '{"kind":"github","repo":"acme/web","target":{"type":"issue","number":7},"flow":"fix","trigger":{"deliveryId":"d-plain","sender":{"id":1}},"waitFor":[{"profile":"jira","ticket":"PD-1"}]}');
	await enqueueLocalJob(q, { ...LOCAL, models: ["anthropic/m"] }, { dataVersions: { valueTable: Object.freeze({ models: (m) => (m.length > 0 ? 3 : 1) }), supported: 3 } });
	assert.equal(q.adds[2].data.dataVersion, 3, "and the local builder");
});

test("the approval binding adds a field after the build, and the stored data is stamped for it too", async () => {
	const request = { version: 1, requestId: "request-1", state: "pending", runId: "run", kind: "github", repo: "acme/web", target: FORGE.target, action: "deploy:staging", toolCallId: "call-1", configDigest: "digest", sessionKey: "key", host: "host-1", createdAt: 1 };
	const q = fakeQueue(request);
	const input = { ...FORGE, resume: true, gates: ["deploy:staging"], trigger: { ...FORGE.trigger, comment: { body: "/approve" } } };
	await enqueueForgeJob(q, "github", input, { dataVersions: { table: Object.freeze({ approvalRequestId: 2 }), supported: 2 } });
	assert.equal(q.adds[0].data.approvalRequestId, "request-1");
	assert.equal(q.adds[0].data.dataVersion, 2);
	const plain = fakeQueue(request);
	await enqueueForgeJob(plain, "github", input);
	assert.equal(Object.hasOwn(plain.adds[0].data, "dataVersion"), false, "and nothing with the shipped table");
});

test("the cron template is stamped like every builder: nothing today, the lowest version needed with an injected table", () => {
	const cron = (run) => JSON.stringify({ triggers: [{ on: { type: "cron", id: "nightly", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/proj", flow: "tidy", task: "t", ...run } }] });
	const load = (text, dataVersions) => loadSchedules({ triggersFile: "/triggers.json" }, { readFileSync: () => text, existsSync: () => true, ...(dataVersions ? { dataVersions } : {}) })[0].data;
	const today = load(cron({ models: ["anthropic/m"] }));
	assert.equal(Object.hasOwn(today, "dataVersion"), false);
	assert.equal(JSON.stringify(today), '{"kind":"local","folder":"/proj","flow":"tidy","task":"t","models":["anthropic/m"],"trigger":{"id":"nightly","pattern":"0 3 * * *"}}');
	const table = { table: Object.freeze({ models: 2 }), supported: 2 };
	assert.equal(load(cron({ models: ["anthropic/m"] }), table).dataVersion, 2);
	assert.equal(Object.hasOwn(load(cron({}), table), "dataVersion"), false, "a schedule without the field needs nothing");
});

test("a question's answer and continuation (issue #917) are rebuilt from their two fields, stamped 15, and a malformed one is refused", async () => {
	const ref = { id: "a".repeat(64), generation: 2 };
	const q = { adds: [], add: async (name, data, opts) => { q.adds.push({ name, data, opts }); return {}; } };
	await enqueueLateForgeJob(q, "github", { ...FORGE, questionContinuation: { ...ref, extra: "dropped" } });
	assert.deepEqual(q.adds.at(-1).data.questionContinuation, ref, "only the two fields ride");
	assert.equal(q.adds.at(-1).data[JOB_DATA_VERSION_FIELD], 15);
	await enqueueLateForgeJob(q, "github", { ...FORGE, trigger: { ...FORGE.trigger, deliveryId: "d-917" }, questionAnswer: ref });
	assert.deepEqual(q.adds.at(-1).data.questionAnswer, ref);
	assert.equal(q.adds.at(-1).data[JOB_DATA_VERSION_FIELD], 15);
	for (const bad of [{ id: "x", generation: 1 }, { id: "a".repeat(64), generation: 0 }, { id: "a".repeat(64) }, "ref"]) {
		await assert.rejects(enqueueLateForgeJob(q, "github", { ...FORGE, questionAnswer: bad }), /question-answer-invalid/);
		await assert.rejects(enqueueLateForgeJob(q, "github", { ...FORGE, questionContinuation: bad }), /question-continuation-invalid/);
	}
	// Issue #1470: a To do's report rides beside the answer it belongs to, cleaned and bounded, and asks for version 26.
	await enqueueLateForgeJob(q, "github", { ...FORGE, questionAnswer: ref, todoReport: { outcome: "done", reference: " AB-1 ", note: "" } });
	assert.deepEqual([q.adds.at(-1).data.todoReport, q.adds.at(-1).data[JOB_DATA_VERSION_FIELD]], [{ outcome: "done", reference: "AB-1" }, 26]);
	for (const bad of [{ questionAnswer: ref, todoReport: { outcome: "cannot" } }, { questionAnswer: ref, todoReport: { outcome: "done", reference: "AB-1\u202e" } }, { questionAnswer: ref, todoReport: { outcome: "done", photo: "x" } }, { todoReport: { outcome: "done" } }]) await assert.rejects(enqueueLateForgeJob(q, "github", { ...FORGE, ...bad }), /todo-report-invalid/);
});
