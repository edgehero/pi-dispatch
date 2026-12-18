import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

// Issue #1358 part 2: where a draft of a task is wired in the worker's start, its pickup and its processor. What each step does is
// task-draft.integration.test.mjs', over the real processor; this holds the places no test of its own reaches.
const source = (name) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");

test("pickup resolves a draft before the boundaries and the slot, both pickup paths settle one that did not complete, and so does a throw", () => {
	const index = source("index.mjs");
	const pickup = index.indexOf("if (isTaskDraft(job.data)) {");
	assert.ok(pickup > 0 && pickup < index.indexOf("const sandboxBoundary = await deps.checkSandboxWorkspace"));
	assert.equal([...index.matchAll(/if \(isTaskDraft\(job\.data\) && result\?\.outcome !== "completed"\) await deps\.taskDrafts\?\.refused\(job\.data, result\)\.catch\(\(\) => \{\}\);/g)].length, 2, "with and without the host budget");
	assert.match(index, /if \(!deferred && isTaskDraft\(job\.data\)\) await deps\.taskDrafts\?\.refused\(job\.data, error\)\.catch\(\(\) => \{\}\);/);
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
	const block = start.slice(start.indexOf("taskDrafts = makeTaskDraftRuntime({"), start.indexOf("\n\t});", start.indexOf("taskDrafts = makeTaskDraftRuntime({")));
	for (const part of ["makeTaskDrafts({ redis })", "capMicros: config.taskDraftCapMicros", "projects: () => projects.current", 'readTokenFor(repo, kind, "a task\'s draft")', "publishRedactor(secretValuesIn(env))", "onceTriggersFile"]) assert.ok(block.includes(part), part);
	assert.match(start, /const readTokenFor = [^]{0,400}permissions: \{ contents: "read", metadata: "read" \}/);
	assert.equal([...start.matchAll(/\n\t{3,4}taskDrafts,\n/g)].length, 2, "handed to the pickup and to the preparer");
	assert.equal([...start.matchAll(/\|\| isTaskDraft\(job\)\) return(?: true)?;/g)].length, 2);
});

test("its container and its credential check get none of the names the deployment forwards, its container nothing to write or load; its end makes no roadmap due", () => {
	const [start, container] = [source("start.mjs"), source("run-container.mjs")];
	assert.match(start, /resolveProviderCredential\(\{ provider: job\.provider, [^\n]*forwardEnv: job\.answerDraft \|\| job\.taskDraft \|\| [^?\n]*\? \[\] : config\.forwardEnv/);
	for (const field of ["allowGlobalExtensions", "forwardEnv", "workspaceReadOnly"]) assert.ok(container.split("\n").find((l) => l.trimStart().startsWith(`${field}:`) && l.includes("job.taskDraft")), field);
	assert.match(start, /roadmapCadence && [^\n]*!isTaskDraft\(job\?\.data\) && [^\n]*\(record\.outcome === "failed"/);
});
