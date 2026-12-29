import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Issue #1358 part 2: where a draft of a task is wired in the worker's start, its pickup and its processor. What each step does is
// task-draft.integration.test.mjs', over the real processor; this holds the places no test of its own reaches.
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

test("pickup resolves a draft before the boundaries and the slot, both pickup paths settle one that did not complete, and so does a throw", () => {
	const index = source("index.mjs");
	const pickup = index.indexOf("if (isDraftJob(job.data)) {");
	assert.ok(pickup > 0 && pickup < index.indexOf("const sandboxBoundary = await deps.checkSandboxWorkspace"));
	assert.equal([...index.matchAll(/if \(isDraftJob\(job\.data\) && result\?\.outcome !== "completed"\) await draftsOf\(job\.data\)\?\.refused\(job\.data, result\)\.catch\(\(\) => \{\}\);/g)].length, 2, "with and without the host budget");
	assert.match(index, /if \(!deferred && isDraftJob\(job\.data\)\) await draftsOf\(job\.data\)\?\.refused\(job\.data, error\)\.catch\(\(\) => \{\}\);/);
});

test("its one step from waiting to begun is after every gate that may put the job off and before everything that reserves", () => {
	const processor = source("processor.mjs");
	const begin = processor.indexOf("await deps.taskDrafts.begin(job)");
	assert.ok(begin > 0 && processor.split("taskDrafts.begin(").length === 2);
	const reserves = ["reserveDollars(redis, {", "reserveHold("].map((call) => processor.lastIndexOf(call));
	for (const at of reserves) assert.ok(begin < at);
	assert.ok(begin > processor.lastIndexOf("checkProviderCredential("), "a refusal before it costs nothing and leaves the draft to ask for again");
});

test("start gives the runtime this host's projects, its triggers file, a token that reads one repository, its cap and its redactor, and hands it to the pickup and the preparer; nothing is posted for a draft", () => {
	const start = source("start.mjs");
	const blockOf = (opens) => { const at = start.indexOf(opens); assert.ok(at > 0, opens); return start.slice(at, start.indexOf("\n\t});", at)); };
	const block = blockOf("draftedTasks = makeTaskDraftRuntime({");
	for (const part of ["makeTaskDrafts({ redis })", "capMicros: config.taskDraftCapMicros", "projects: () => projects.current", 'readTokenFor(repo, kind, "a task\'s draft")', "publishRedactor(secretValuesIn(env))", "onceTriggersFile"]) assert.ok(block.includes(part), part);
	// Issue #1668: the parts of a project go the same way, and which of the two a job is is its own reference's to say.
	const parts = blockOf("draftedParts = makePartsDraftRuntime({");
	for (const part of ["makePartsDrafts({ redis })", "capMicros: config.taskDraftCapMicros", "projects: () => projects.current", 'readTokenFor(repo, kind, "a project\'s parts")', "gateForges[kind].reads(repo)", "publishRedactor(secretValuesIn(env))"]) assert.ok(parts.includes(part), part);
	// Issue #1674: and a look at the goals, which gets no way to make a token and a store that writes its audit rows.
	const [round, goals] = [blockOf("const goalsRound = {").split("\n\t};")[0], start.split("\n").find((l) => l.includes("lookedGoals = makeGoalsDraftRuntime("))];
	for (const part of ["makeGoalsDrafts({ redis })", "makeGoalsPi({ redis, now })", "read: () => readGoalsNow()", "capMicros: config.goalsLookCapMicros", "workStore.titlesOf(refs)"]) assert.ok(round.includes(part), part);
	for (const part of ["...goalsRound", "store: auditedGoals", "publishRedactor(secretValuesIn(env))"]) assert.ok(goals.includes(part), part);
	assert.ok(start.includes("const auditedGoals = makeGoalStore({ redis, now, audit: makeRoadmapAudit({ logsDir: config.logsDir }) });"));
	// The goal picked on New task is written by the same store, once the forge made the issue.
	assert.ok(start.includes("giveGoal: makeGiveGoal({ read: readGoalsNow, store: auditedGoals, now }),"));
	assert.ok(!/mint|[tT]oken/.test(round + goals));
	assert.match(start, /extraClosers\.push\(makeGoalsLookClock\(\{ \.\.\.goalsRound, terms: \(\) => \{ const \{ provider, model \} = getSettings\(\); return \{ provider, model \}; \}, enqueue: \(id\) => enqueueGoalsDraftJob\(runtimeQueue, \{ id \}\) \}\)\.start\(\)\);/);
	assert.match(start, /taskDrafts = draftsBySubject\(\{ tasks: draftedTasks, parts: draftedParts, goals: lookedGoals, plans: draftedPlans, steps: draftedSteps \}\);/);
	assert.match(start, /const readTokenFor = [^]{0,400}permissions: \{ contents: "read", metadata: "read" \}/);
	assert.equal([...start.matchAll(/\n\t{3,4}taskDrafts,\n/g)].length, 2, "handed to the pickup and to the preparer");
	assert.equal([...start.matchAll(/\|\| isDraftJob\(job\)\) return(?: true)?;/g)].length, 2);
});

test("its container and its credential check get none of the names the deployment forwards, its container nothing to write or load; its end makes no roadmap due", () => {
	const [start, container] = [source("start.mjs"), source("run-container.mjs")];
	assert.match(start, /resolveProviderCredential\(\{ provider: job\.provider, [^\n]*forwardEnv: job\.answerDraft \|\| job\.taskDraft \|\| [^?\n]*\? \[\] : config\.forwardEnv/);
	for (const field of ["allowGlobalExtensions", "workspaceReadOnly"]) assert.ok(container.split("\n").find((l) => l.trimStart().startsWith(`${field}:`) && l.includes("job.taskDraft")), field);
	assert.match(start, /roadmapCadence && [^\n]*!isDraftJob\(job\?\.data\) && [^\n]*\(record\.outcome === "failed"/);
});

test("a drafted fix (issue #1314) goes the same way, off its own record: begun at the same place, collected at the end, with no way to make a token", () => {
	const [index, processor, start, prepare] = ["index.mjs", "processor.mjs", "start.mjs", "prepare.mjs"].map(source);
	assert.match(index, /const draftsOf = \(data\) => \(isFixDraft\(data\) \? deps\?\.fixDrafts : deps\?\.taskDrafts\) \?\? null;/);
	const begin = processor.indexOf("await deps.fixDrafts.begin(job)");
	assert.ok(begin > processor.lastIndexOf("checkProviderCredential(") && begin < processor.lastIndexOf("reserveDollars(redis, {") && begin < processor.lastIndexOf("reserveHold("));
	assert.equal(processor.split("deps.fixDrafts?.collect(").length, 2);
	assert.match(prepare, /if \(job\.fixDraft\) return discardOnPolicy\(/);
	const block = start.slice(start.indexOf("fixDrafts = makeFixDraftRuntime({"), start.indexOf("\n\t});", start.indexOf("fixDrafts = makeFixDraftRuntime({")));
	for (const part of ["makeFixDrafts({ redis })", "groups: questionGroupStore", "projects: () => projects.current", "publishRedactor(secretValuesIn(env))", "readManifest({ sandboxDir: config.sandboxDir, jobId })"]) assert.ok(block.includes(part), part);
	assert.ok(!/mint|[tT]oken/.test(block.replace("No token is made", "")), "it is handed none");
	assert.equal([...start.matchAll(/\n\t{3,4}fixDrafts,\n/g)].length, 2, "handed to the pickup and to the preparer");
});
