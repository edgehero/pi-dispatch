import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { JOB_DATA_FIELD_VERSIONS, JOB_DATA_VALUE_VERSIONS, JOB_DATA_VERSION, JOB_DATA_VERSION_FIELD, jobDataNewer, jobDataVersionFor, withJobDataVersion, triggerJobDataVersion } from "../src/job-data-version.mjs";
import { neededVersion, underDeclared, valueNeededVersion, valueTableProblems, valueUnderDeclared, versionProblem, versionTableProblems } from "../src/store-version.mjs";

// The one version rule for stores that had none (issue #761). These cases hold the rule itself; each store's own
// tests hold its table, its reader and its writer to it, with a non-empty table injected so the machinery runs while
// every shipped table is still empty.

test("versionProblem: missing is version 1, an integer up to the build's version reads, above it is newer, anything else is broken", () => {
	const at = (declared, supported = 2) => versionProblem(declared, { supported, what: "x file" });
	assert.equal(at(undefined), null);
	assert.equal(at(1), null);
	assert.equal(at(2), null, "the build's own version reads (a > that became >= would refuse it)");
	assert.deepEqual(at(3), { newer: true, message: "x file written by a newer pi-dispatch (version 3; this build understands 2)" });
	for (const broken of [0, -1, 1.5, "1", "2", null, true, [], {}, Number.NaN, 2 ** 60]) {
		const problem = at(broken);
		assert.equal(problem?.newer, false, `${JSON.stringify(broken)} is a broken version, not a newer one`);
		assert.equal(problem.message, 'x file "version" must be an integer of 1 or more');
	}
});

test("versionProblem never repeats the value it judged, and the newer message names only the two integers", () => {
	const problem = versionProblem("<script>secret</script>", { supported: 1, what: "x file" });
	assert.ok(!problem.message.includes("secret"));
	assert.equal(versionProblem(7, { supported: 2, what: "x file" }).message.replace(/[^0-9]/g, ""), "72");
});

test("neededVersion is the largest version of the fields used, 1 without one, and ignores a field the table does not name", () => {
	const table = Object.freeze({ a: 2, b: 3 });
	assert.equal(neededVersion([], table), 1);
	assert.equal(neededVersion(["z"], table), 1);
	assert.equal(neededVersion(["a"], table), 2);
	assert.equal(neededVersion(["a", "b", "z"], table), 3);
	assert.equal(neededVersion(["toString", "__proto__", "constructor"], table), 1, "an inherited name is not a table entry");
	assert.equal(neededVersion(undefined, table), 1);
});

test("underDeclared names the first field whose version is above the declared one (missing reads as 1)", () => {
	const table = Object.freeze({ a: 2, b: 3 });
	assert.equal(underDeclared(["a"], table, 2), null);
	assert.equal(underDeclared(["a", "b"], table, 3), null);
	assert.deepEqual(underDeclared(["a"], table, undefined), { field: "a", needs: 2 });
	assert.deepEqual(underDeclared(["z", "b"], table, 2), { field: "b", needs: 3 });
});

test("versionTableProblems holds a table to the rule: frozen, known fields, values 2 to the version, version = largest", () => {
	assert.deepEqual(versionTableProblems(Object.freeze({}), { known: ["a"], version: 1 }), []);
	assert.deepEqual(versionTableProblems(Object.freeze({ a: 2 }), { known: ["a"], version: 2 }), []);
	assert.deepEqual(versionTableProblems({}, { known: [], version: 1 }), ["the table is not frozen"]);
	assert.deepEqual(versionTableProblems(Object.freeze({ z: 2 }), { known: ["a"], version: 2 }), ["z is not a field this store knows"]);
	assert.deepEqual(versionTableProblems(Object.freeze({ a: 1 }), { known: ["a"], version: 1 }), ["a needs version 1, outside 2 to 1"]);
	assert.deepEqual(versionTableProblems(Object.freeze({ a: 3 }), { known: ["a"], version: 2 }), ["a needs version 3, outside 2 to 2", "the store's version is 2, but its table's largest value is 1"]);
	assert.deepEqual(versionTableProblems(Object.freeze({}), { known: [], version: 2 }), ["the store's version is 2, but its table's largest value is 1"], "a version raised with no field that needs it");
});

test("valueNeededVersion is the highest version any own field's rule answers, 1 when none answers an integer above 1", () => {
	const rules = Object.freeze({ a: (v) => (v === "wide" ? 2 : 1), b: (v) => (Array.isArray(v) && v.includes("wider") ? 3 : 1) });
	assert.equal(valueNeededVersion({}, rules), 1);
	assert.equal(valueNeededVersion({ a: "narrow", b: [] }, rules), 1);
	assert.equal(valueNeededVersion({ a: "wide" }, rules), 2);
	assert.equal(valueNeededVersion({ a: "wide", b: ["wider"] }, rules), 3);
	assert.equal(valueNeededVersion({ b: ["wider"], a: "wide" }, rules), 3, "the highest, in any order");
	assert.equal(valueNeededVersion({ z: "wide" }, rules), 1, "a field without a rule needs nothing");
	assert.equal(valueNeededVersion(null, rules), 1);
	assert.equal(valueNeededVersion("text", rules), 1);
	// What a rule answers counts only as a whole number above 1, and a rule that throws on a value it was not written for
	// answers nothing: the store's own validator judges that value.
	for (const odd of [1.5, "2", 0, -3, null, Number.NaN, 2 ** 60]) assert.equal(valueNeededVersion({ a: 1 }, { a: () => odd }), 1, String(odd));
	assert.equal(valueNeededVersion({ a: null, b: ["wider"] }, { a: (v) => v.length, b: rules.b }), 3, "a throwing rule answers 1 and the others still count");
	assert.equal(valueNeededVersion({ a: 1 }, { a: "not a function" }), 1);
	// Own names only: an inherited rule or field is not a table entry.
	const parsed = JSON.parse('{"__proto__": "wide", "toString": "wide"}');
	assert.equal(valueNeededVersion(parsed, rules), 1);
	assert.equal(valueNeededVersion(parsed, Object.freeze({ __proto__: null, toString: () => 2 })), 2, "a field named toString with its own rule");
});

test("valueUnderDeclared names the first field whose value needs more than the declared version (missing reads as 1)", () => {
	const rules = Object.freeze({ a: (v) => (v === "wide" ? 2 : 1), b: (v) => (v === "wider" ? 3 : 1) });
	assert.equal(valueUnderDeclared({ a: "wide" }, rules, 2), null);
	assert.deepEqual(valueUnderDeclared({ a: "wide" }, rules, undefined), { field: "a", needs: 2 });
	assert.deepEqual(valueUnderDeclared({ a: "wide", b: "wider" }, rules, 2), { field: "b", needs: 3 });
	assert.equal(valueUnderDeclared({ a: "narrow" }, rules, undefined), null);
	assert.equal(valueUnderDeclared(null, rules, undefined), null);
});

test("valueTableProblems holds a value table to the rule: frozen, known fields, a function each, and a version of 1 or more", () => {
	assert.deepEqual(valueTableProblems(Object.freeze({}), { known: [], version: 1 }), []);
	assert.deepEqual(valueTableProblems(Object.freeze({ a: () => 2 }), { known: ["a"], version: 2 }), []);
	assert.deepEqual(valueTableProblems({}, { known: [], version: 1 }), ["the table is not frozen"]);
	assert.deepEqual(valueTableProblems(Object.freeze({ z: () => 2 }), { known: ["a"], version: 2 }), ["z is not a field this store knows"]);
	assert.deepEqual(valueTableProblems(Object.freeze({ a: 2 }), { known: ["a"], version: 2 }), ["a's rule is not a function of the value"]);
	assert.deepEqual(valueTableProblems(Object.freeze({}), { known: [], version: 0 }), ["the store's version is 0, not an integer of 1 or more"]);
});

// Every `data.<key>` and `job.<key>` any worker module reads: a lenient superset of the job data fields (comments add
// names), which is enough to refuse a table row naming a field nothing reads. A lookahead also sees data.worker
// inside job.data.worker: consuming job.data would otherwise hide that nested access.
const jobDataFields = () => {
	const fields = new Set();
	for (const name of readdirSync(new URL("../src/", import.meta.url))) {
		if (!name.endsWith(".mjs")) continue;
		for (const m of readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8").matchAll(/\b(?=(?:data|job)\??\.(\w+))/g)) fields.add(m[1]);
	}
	return [...fields];
};

test("a trigger's run.followUp needs no job data version: it is the file's word, and only the follow-up itself carries the job field (#1309)", () => {
	assert.equal(triggerJobDataVersion({ flow: "fix", followUp: { mode: "off" } }), 1);
	assert.equal(triggerJobDataVersion({ flow: "fix", followUp: {}, thinkingLevel: "high" }), 20);
	assert.equal(triggerJobDataVersion(undefined), 1);
	assert.equal(jobDataVersionFor({ followUp: {} }), 21);
	assert.equal(jobDataVersionFor({ kind: "council", council: { id: "a".repeat(64) } }), 22);
});

test("the job data tables hold the rule", () => {
	assert.equal(JOB_DATA_VERSION, 40, "a command that keeps a roadmap at 40 (issue #1848), work that another agent than pi began at 39 (issue #1843), an answer an agent's session sent for a person at 38 (issue #1736), a task or a draft that came with pictures at 37 (issue #1697), a pool that splits a model between its agents at 36 and only this login at 35 (issue #1778), a no to a To do at 34 (issue #1745), new steps for a request at 33 (issue #1743), a draft of a goal's tasks at 32 (issue #1707), a look at the goals at 31 (issue #1674), a shared pool by its name at 30 (issue #1683), a follow-up without a session at 29 (issue #1569), a task's last round and one of more than three at 28 (issue #1568), and a run a council let go on (issue #1241), an automation's own review, its looks and a follow-up for what it found at 27 (issue #1310), a job with a limit lifted (issue #1456) and a To do's report (issue #1470) at 26, a run of a task on a folder at 25 (issue #1358), a draft of a task at 24 (issue #1358), a task a person made in the console at 23 (issue #1358), a council at 22 (issue #1240), a follow-up at 21 (issue #1309), a carried thinking level at 20 (issue #1409), a carried lock list at 19 (issue #1394), drive's real starts at 18 (issue #1254), a merge gate step at 17 and a cron run on a repository at 16 (issue #834), a question's answer and continuation at 15 (issue #917), a dated request at 14 (issue #1126), a random pool's weights at 13");
	assert.equal(JOB_DATA_VERSION_FIELD, "dataVersion");
	const known = jobDataFields();
	assert.ok(known.includes("waitFor") && known.includes("models"), "the job data fields were found");
	// A value rule can raise the version with no field-table row, which neither check can see, so each rule's answer for
	// the value that needs it joins the field table here, and the largest of them all must be the version.
	const weightedPool = JOB_DATA_VALUE_VERSIONS.modelSelection({ strategy: "random", candidates: ["openai/a", "openai/b"], weights: { "openai/a": 3 } });
	const namedPool = JOB_DATA_VALUE_VERSIONS.modelSelection({ strategy: "random", pool: "strong" });
	assert.equal(namedPool, 30, "issue #1683");
	const splitPool = JOB_DATA_VALUE_VERSIONS.modelSelection({ strategy: "random", candidates: ["google-ai-ultra/a"], agents: { "google-ai-ultra/a": { pi: 1 } } });
	assert.equal(splitPool, 36, "issue #1778");
	const gateStep = JOB_DATA_VALUE_VERSIONS.kind("merge-gate");
	assert.deepEqual(versionTableProblems(Object.freeze({ ...JOB_DATA_FIELD_VERSIONS, modelSelection: Math.max(JOB_DATA_FIELD_VERSIONS.modelSelection, weightedPool, namedPool, splitPool), agent: JOB_DATA_VALUE_VERSIONS.agent("antigravity"), command: JOB_DATA_VALUE_VERSIONS.command("plan", { roadmap: { project: "web" } }), console: JOB_DATA_VALUE_VERSIONS.console({ by: "mac", for: "rob" }), kind: gateStep, todoReport: JOB_DATA_VALUE_VERSIONS.todoReport({ outcome: "self" }), taskDraft: JOB_DATA_VALUE_VERSIONS.taskDraft({ id: "a", pictures: true }), newTask: JOB_DATA_VALUE_VERSIONS.newTask({ id: "a", pictures: [] }), folderTask: JOB_DATA_VALUE_VERSIONS.folderTask({ item: "local:web#1", n: 1, pictures: 1 }), startedBy: JOB_DATA_VALUE_VERSIONS.startedBy("new-task"), maxTurns: JOB_DATA_VALUE_VERSIONS.maxTurns("none"), maxCostUsd: JOB_DATA_VALUE_VERSIONS.maxCostUsd("none"), mergeGate: JOB_DATA_VALUE_VERSIONS.mergeGate({ step: "check-0", subject: { stage: true } }), followUp: Math.max(JOB_DATA_FIELD_VERSIONS.followUp, JOB_DATA_VALUE_VERSIONS.followUp({ cause: "review", of: 3, end: "last", fresh: true })) }), { known, version: JOB_DATA_VERSION }), []);
	assert.deepEqual(valueTableProblems(JOB_DATA_VALUE_VERSIONS, { known, version: JOB_DATA_VERSION }), []);
	// Every value rule, named and probed (issue #996: a weighted pool at 13, one without weights at the field table's 7).
	assert.deepEqual(Object.keys(JOB_DATA_VALUE_VERSIONS), ["command", "agent", "modelSelection", "kind", "taskDraft", "todoReport", "gates", "startedBy", "newTask", "folderTask", "console", "maxTurns", "maxCostUsd", "mergeGate", "mergeReview", "followUp"]);
	// Issue #1848: a command beside the roadmap it keeps, at 40; either alone keeps its stamp.
	assert.deepEqual([{ command: "plan", roadmap: { project: "web" } }, { command: "plan" }, { roadmap: { project: "web" } }].map((data) => jobDataVersionFor(data)), [40, jobDataVersionFor({ command: "plan" }), jobDataVersionFor({ roadmap: { project: "web" } })]);
	assert.ok(jobDataVersionFor({ command: "plan" }) < 40 && jobDataVersionFor({ roadmap: { project: "web" } }) < 40);
	assert.equal(triggerJobDataVersion({ kind: "local", command: "plan", roadmap: { project: "web" } }), 40, "and so does its schedule's own job");
	// Issue #1843: work that another agent than pi began, at 39; pi's keeps its stamp.
	assert.deepEqual(["antigravity", "pi", undefined].map(JOB_DATA_VALUE_VERSIONS.agent), [39, 1, 1]);
	// Issue #1736: whom an agent's session answered for, at 38; a person's own answer keeps its stamp.
	assert.deepEqual([{ by: "mac", for: "rob" }, { by: "rob" }, { by: "panel" }, null, undefined].map(JOB_DATA_VALUE_VERSIONS.console), [38, 1, 1, 1, 1]);
	// Issue #1697: pictures that came with a task, at 37, on its own first job and on its draft's; one without keeps its stamp.
	assert.deepEqual([JOB_DATA_VALUE_VERSIONS.taskDraft({ id: "a", pictures: true }), JOB_DATA_VALUE_VERSIONS.newTask({ id: "a", pictures: [] })], [37, 37]);
	assert.deepEqual([JOB_DATA_VALUE_VERSIONS.folderTask({ item: "local:web#1", n: 2, pictures: 1 }), JOB_DATA_VALUE_VERSIONS.folderTask({ item: "local:web#1", n: 1 })], [37, 1], "every run of a folder's task that has some");
	assert.deepEqual([{ id: "a" }, null, undefined].map(JOB_DATA_VALUE_VERSIONS.newTask), [1, 1, 1]);
	// Issue #1668: a draft's job that proposes parts, at 29, which an older worker would resolve as a draft of a task; that one keeps its stamp.
	assert.deepEqual([{ id: "a", parts: true }, { id: "a" }, null, undefined].map(JOB_DATA_VALUE_VERSIONS.taskDraft), [29, 1, 1, 1]);
	// Issue #1674: and one that looks at the goals, at 31.
	assert.equal(JOB_DATA_VALUE_VERSIONS.taskDraft({ id: "a", goals: true }), 31);
	// Issue #1707: and one that drafts a goal's tasks, at 32.
	assert.equal(JOB_DATA_VALUE_VERSIONS.taskDraft({ id: "a", plan: true }), 32);
	// Issue #1743: and one that writes a request's steps, at 33.
	assert.equal(JOB_DATA_VALUE_VERSIONS.taskDraft({ id: "a", steps: true }), 33);
	// Issue #1745: and a report that sends pi another way, at 34, where one that is done stays as it was.
	assert.deepEqual([{ outcome: "done" }, { outcome: "cannot", note: "x" }, { outcome: "self" }, { outcome: "lookup", hosts: ["a.example"] }].map((report) => JOB_DATA_VALUE_VERSIONS.todoReport(report)), [1, 1, 34, 34]);
	// Issue #1571: a person's step on a protected change, and a run whose gate asks for one, at 28; every other gate keeps its stamp.
	assert.deepEqual(["protected-change", "merge-gate"].map(JOB_DATA_VALUE_VERSIONS.kind), [28, 17]);
	assert.deepEqual([["protected-change"], ["deploy", "protected-change"], ["deploy"], [], undefined].map(JOB_DATA_VALUE_VERSIONS.gates), [28, 28, 1, 1, 1]);
	// Issue #1310: a subject marked `stage` (an automation's own review), and a follow-up of the cause `review`, at 27; a grant's
	// look, review and every other follow-up keep their stamps.
	assert.deepEqual([{ step: "check-0", subject: { stage: true } }, { step: "check-0", subject: {} }, null, undefined].map(JOB_DATA_VALUE_VERSIONS.mergeGate), [27, 1, 1, 1]);
	assert.deepEqual([{ subject: { stage: true } }, { subject: { runId: "gh-1" } }, null].map(JOB_DATA_VALUE_VERSIONS.mergeReview), [27, 1, 1]);
	assert.deepEqual([{ cause: "review" }, { cause: "checks" }, { cause: "conflict" }, null].map(JOB_DATA_VALUE_VERSIONS.followUp), [27, 1, 1, 1]);
	// Issue #1568: how a person ended the task, whatever the round is for, and more rounds than an older worker rebuilds.
	assert.deepEqual([{ cause: "checks", of: 3, end: "last" }, { cause: "review", of: 3, end: "smaller" }, { cause: "conflict", of: 4 }, { cause: "checks", of: 3 }, { cause: "checks", of: 3, fresh: true }].map(JOB_DATA_VALUE_VERSIONS.followUp), [28, 28, 28, 1, 29]);
	assert.equal(jobDataVersionFor({ kind: "merge-review", mergeReview: { subject: { stage: true } } }), 27);
	assert.equal(jobDataVersionFor({ kind: "merge-review", mergeReview: { subject: { runId: "gh-1" } } }), 17);
	// Issue #1456: only the word; a number, whatever it is, and an absent field keep the stamp they had.
	for (const field of ["maxTurns", "maxCostUsd"]) assert.deepEqual(["none", 30, "5.00", 0, null, undefined, "None"].map(JOB_DATA_VALUE_VERSIONS[field]), [26, 1, 1, 1, 1, 1, 1], field);
	assert.equal(jobDataVersionFor({ kind: "github", maxTurns: 40, maxCostUsd: "5.00" }), 1);
	assert.deepEqual([JOB_DATA_VALUE_VERSIONS.startedBy("new-task"), JOB_DATA_VALUE_VERSIONS.startedBy("roadmap-drive")], [23, 1], "issue #1358: a person's start, beside drive's, which the field table stamps");
	assert.equal(gateStep, 17, "issue #834: a merge gate step");
	assert.equal(JOB_DATA_VALUE_VERSIONS.kind("task-draft"), 24, "issue #1358: a draft of a task");
	assert.equal(JOB_DATA_VALUE_VERSIONS.kind("fix-draft"), 28, "issue #1314: a drafted fix");
	assert.equal(JOB_DATA_FIELD_VERSIONS.folderTask, 25, "issue #1358: a run of a task on a folder");
	assert.equal(JOB_DATA_VALUE_VERSIONS.kind("github"), 1, "every other kind keeps its stamp");
	assert.equal(weightedPool, 13);
	assert.equal(JOB_DATA_VALUE_VERSIONS.modelSelection({ strategy: "random", candidates: ["openai/a", "openai/b"] }), 1);
	assert.equal(jobDataVersionFor({ modelSelection: { strategy: "random", candidates: ["openai/a", "openai/b"] } }), 7, "a pool without weights keeps its stamp");
});

test("jobDataNewer: no field or a readable integer passes; above the build, or anything that is not an integer, cannot be read", () => {
	assert.equal(jobDataNewer({ repo: "a/b" }), null);
	assert.equal(jobDataNewer({ dataVersion: 1 }), null);
	assert.equal(jobDataNewer({ dataVersion: 2 }, { supported: 2 }), null);
	assert.equal(jobDataNewer({ dataVersion: 3 }), null);
	assert.equal(jobDataNewer({ dataVersion: 4 }), null);
	assert.deepEqual(jobDataNewer({ dataVersion: JOB_DATA_VERSION + 1 }), { version: JOB_DATA_VERSION + 1 });
	for (const odd of ["2", 0, 1.5, null, {}]) assert.deepEqual(jobDataNewer({ dataVersion: odd }), { version: null }, JSON.stringify(odd));
	assert.equal(jobDataNewer(null), null);
	assert.equal(jobDataNewer("x"), null);
});

test("withJobDataVersion writes nothing while the data needs version 1, so today's job data is unchanged", () => {
	const data = { kind: "github", repo: "a/b", models: ["m"] };
	const out = withJobDataVersion(data);
	assert.deepEqual(out, data);
	assert.equal(JSON.stringify(out), JSON.stringify(data), "byte-identical, key order included");
	assert.deepEqual(withJobDataVersion({ ...data, dataVersion: 1 }), data, "a stamp of 1 is dropped");
});

test("withJobDataVersion stamps the lowest version a field needs, keeps a higher declared one, and refuses a newer one", () => {
	const table = Object.freeze({ narrowing: 2 });
	assert.deepEqual(withJobDataVersion({ repo: "a/b", narrowing: true }, { table, supported: 2 }), { repo: "a/b", narrowing: true, dataVersion: 2 });
	assert.deepEqual(withJobDataVersion({ repo: "a/b" }, { table, supported: 2 }), { repo: "a/b" }, "unsetting the field drops the stamp");
	assert.deepEqual(withJobDataVersion({ repo: "a/b", dataVersion: 2 }, { table, supported: 2 }), { repo: "a/b", dataVersion: 2 }, "a re-enqueue keeps the version the job arrived with");
	assert.throws(() => withJobDataVersion({ repo: "a/b", dataVersion: 3 }, { table, supported: 2 }), RangeError, "a builder never re-enqueues a newer job under a lower version");
	assert.throws(() => withJobDataVersion({ repo: "a/b", dataVersion: JOB_DATA_VERSION + 1 }), RangeError, "above this build's own version");
	assert.equal(jobDataVersionFor({ narrowing: true, dataVersion: 9 }, { table }), 2, "the version field is not a field that needs a version");
});

test("with an injected value table, a wider value is stamped, an ordinary one is not, and the processor's gate sees the stamp", () => {
	// A condition kind this build does not have stands in for one a later release adds to `waitFor`.
	const valueTable = Object.freeze({ waitFor: (conditions) => (Array.isArray(conditions) && conditions.some((c) => c !== null && typeof c === "object" && Object.hasOwn(c, "issueClosed")) ? JOB_DATA_VERSION + 1 : 1) });
	const wider = { kind: "github", waitFor: [{ profile: "jira" }, { issueClosed: 12 }] };
	assert.equal(jobDataVersionFor(wider, { valueTable }), JOB_DATA_VERSION + 1);
	const stamped = withJobDataVersion(wider, { valueTable, supported: JOB_DATA_VERSION + 1 });
	assert.deepEqual(stamped, { ...wider, dataVersion: JOB_DATA_VERSION + 1 });
	assert.deepEqual(jobDataNewer(stamped), { version: JOB_DATA_VERSION + 1 }, "a build that reads less defers it as newer, never refuses it as unreadable");
	assert.equal(jobDataNewer(stamped, { supported: JOB_DATA_VERSION + 1 }), null, "and the build that wrote it reads it");
	const ordinary = { kind: "github", waitFor: [{ profile: "jira" }] };
	assert.equal(JSON.stringify(withJobDataVersion(ordinary, { valueTable, supported: JOB_DATA_VERSION + 1 })), JSON.stringify(ordinary), "byte-identical");
	assert.equal(jobDataVersionFor({ ...wider, dataVersion: 1 }, { valueTable }), JOB_DATA_VERSION + 1, "the version field itself is never a value a rule judges");
	assert.equal(jobDataVersionFor(wider), 1, "the shipped table stamps nothing");
});

test("both modules are leaves the receiver and the console can import: no import but the shared rule, the word for no limit and the list of protected files", () => {
	const strip = (src) => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
	const rule = strip(readFileSync(new URL("../src/store-version.mjs", import.meta.url), "utf8"));
	assert.doesNotMatch(rule, /\bimport\b|\brequire\(/);
	const job = strip(readFileSync(new URL("../src/job-data-version.mjs", import.meta.url), "utf8"));
	assert.deepEqual([...job.matchAll(/^import .* from "([^"]+)";$/gm)].map((m) => m[1]), ["./no-limit.mjs", "./protected-paths.mjs", "./store-version.mjs"]);
	assert.doesNotMatch(strip(readFileSync(new URL("../src/protected-paths.mjs", import.meta.url), "utf8")), /\bimport\b|\brequire\(/, "the list is a leaf too");
	assert.doesNotMatch(strip(readFileSync(new URL("../src/no-limit.mjs", import.meta.url), "utf8")), /\bimport\b|\brequire\(/, "the word's own module is a leaf too");
});
