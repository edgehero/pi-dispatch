import assert from "node:assert/strict";
import { test } from "node:test";
import { cronPlacement, envelopeJobPaths, loadSchedules } from "../src/schedules.mjs";
import { TRIGGERS_FILE_VERSION } from "../src/triggers.mjs";

// loadSchedules selects the cron subset of the unified triggers file over injected fs -- no real
// filesystem, no bullmq. The shared validator (triggers.test.mjs) owns the exhaustive validation cases;
// here we cover selection, the folder-existence check, and normalization to the scheduler shape.
const CONFIG = { triggersFile: "/triggers.json" };

const CRON = { on: { type: "cron", id: "nightly-tidy", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/proj", flow: "tidy", task: "run the tidy pass" } };
const LABEL = { on: { type: "label", any: ["pi:frontend"] }, run: { kind: "github", flow: "frontend-fix" } };
const PR = { on: { type: "pull_request", action: ["opened"] }, run: { kind: "github", flow: "review" } };

// Serialize `triggers` and feed them through injected fakes. existsSync defaults to true for both the
// triggers file and every folder; override it to fail a specific path.
function load(triggers, { existsSync = () => true, config = CONFIG } = {}) {
	return loadSchedules(config, {
		readFileSync: () => JSON.stringify({ triggers }),
		existsSync,
	});
}

const isConfigError = (e) => e.piDispatchConfig === true;

test("null triggersFile -> [] (cron disabled)", () => {
	assert.deepEqual(loadSchedules({ ...CONFIG, triggersFile: null }, { readFileSync: () => "", existsSync: () => true }), []);
});

test("absent triggersFile -> [] (cron disabled)", () => {
	const { triggersFile, ...rest } = CONFIG;
	assert.deepEqual(loadSchedules(rest, { readFileSync: () => "", existsSync: () => true }), []);
});

test("set-but-missing triggers file is a config error naming the path", () => {
	assert.throws(
		() => loadSchedules(CONFIG, { readFileSync: () => "", existsSync: () => false }),
		(e) => isConfigError(e) && e.message.includes("/triggers.json"),
	);
});

test("malformed JSON is a config error naming the file", () => {
	assert.throws(
		() => loadSchedules(CONFIG, { readFileSync: () => "{ not json", existsSync: () => true }),
		(e) => isConfigError(e) && e.message.includes("/triggers.json"),
	);
});

test("only cron entries are selected; webhook triggers are ignored by the worker", () => {
	const result = load([LABEL, CRON, PR]);
	assert.equal(result.length, 1);
	assert.equal(result[0].schedulerId, "nightly-tidy");
});

test("a triggers file with no cron entries -> [] (worker cron disabled)", () => {
	assert.deepEqual(load([LABEL, PR]), []);
});

test("nonexistent run.folder (existsSync -> false) is a config error naming the folder", () => {
	// The triggers file exists; only the folder is missing.
	assert.throws(() => load([CRON], { existsSync: (p) => p === "/triggers.json" }), (e) => isConfigError(e) && e.message.includes("/proj"));
});

test("a valid cron trigger normalizes to the scheduler shape; omitted provider/model/maxTurns pass through absent", () => {
	const [s] = load([CRON]);

	assert.equal(s.schedulerId, "nightly-tidy");
	assert.equal(s.name, "local");
	assert.equal(s.pattern, "0 3 * * *");

	assert.deepEqual(s.data, {
		kind: "local",
		folder: "/proj",
		flow: "tidy",
		task: "run the tidy pass",
		provider: undefined,
		model: undefined,
		maxTurns: undefined,
		github: undefined,
		// `packages` is asserted PRESENT-and-undefined, not omitted: this is a whole-object deepEqual under
		// assert/strict, which counts an own key holding undefined, and the normalizer builds the key by
		// construction. Asserting it honestly pins the real shape -- the key exists, the flag does not --
		// and JSON serialization still drops it, so the upserted schedule stays byte-identical to today's.
		packages: undefined,
		image: undefined,
		// Same present-and-undefined shape, for the same reason. An unflagged schedule stays byte-identical
		// to today's once serialized, so a cron trigger that never asked to resume writes nothing to disk.
		resume: undefined,
		// The cron-only field carried into the local /job/event.json (INT-CONTAINER-JOB-INPUTS).
		trigger: { id: "nightly-tidy", pattern: "0 3 * * *" },
	});

	// opts: retention only -- no jobId, attempts, or backoff.
	assert.equal("jobId" in s.opts, false);
	assert.equal("attempts" in s.opts, false);
	assert.equal("backoff" in s.opts, false);
	// Its own day and week; the age is the whole set's (issue #1594).
	assert.deepEqual([s.opts.removeOnComplete, s.opts.removeOnFail], [{ age: 31 * 24 * 3600, own: 24 * 3600 }, { age: 31 * 24 * 3600, own: 7 * 24 * 3600 }]);
});

test("run-level provider/model/maxTurns pass through verbatim into data", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, provider: "openai", model: "gpt-x", maxTurns: 5 } }]);
	assert.equal(s.data.provider, "openai");
	assert.equal(s.data.model, "gpt-x");
	assert.equal(s.data.maxTurns, 5);
});

test("run.github: true flows into the scheduler data (the token opt-in reaches the job template)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, github: true } }]);
	assert.equal(s.data.github, true);
});

test("an unflagged cron trigger's data.github is undefined -- drops out at JSON serialization, schedule byte-identical to today's", () => {
	const [s] = load([CRON]);
	assert.equal(s.data.github, undefined);
});

test("run.packages: true flows into the scheduler data (the pi-packages opt-in reaches the job template)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, packages: true } }]);
	assert.equal(s.data.packages, true);
	const [f] = load([{ ...CRON, run: { ...CRON.run, packages: false } }]);
	assert.equal(f.data.packages, false, "an explicit opt-out reaches the template too, never coerced away");
});

test("an unflagged cron trigger's data.packages is undefined -- no third-party code by default", () => {
	const [s] = load([CRON]);
	assert.equal(s.data.packages, undefined);
});

test("run.image flows into the scheduler data -- the toolchain reaches the job template", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, image: "my-python:1.2.0" } }]);
	assert.equal(s.data.image, "my-python:1.2.0");
});

test("an unflagged cron trigger's data.image is undefined -- the deployment default is resolved at job start", () => {
	// Writing PI_JOB_IMAGE in here would freeze today's default into every stored repeatable, so an operator
	// changing the deployment image would silently keep running the old one on every existing schedule.
	const [s] = load([CRON]);
	assert.equal(s.data.image, undefined);
});

test("github and packages reach the scheduler data independently -- neither opt-in implies the other", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, github: true, packages: true } }]);
	assert.equal(s.data.github, true);
	assert.equal(s.data.packages, true);
	const [g] = load([{ ...CRON, run: { ...CRON.run, github: true } }]);
	assert.equal(g.data.packages, undefined, "a token opt-in must not smuggle in third-party code");
});

test("run.command rides the cron data; flow/task hold undefined and drop at serialization", () => {
	// Issue #189. A command trigger carries no flow/task at all (the validator enforces the XOR), so the
	// normalizer's unconditional flow/task keys hold undefined here and JSON serialization drops them --
	// the stored repeatable's data is exactly kind/folder/command plus the shared fields.
	const CMD = { on: { type: "cron", id: "nightly-cmd", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/proj", command: "wf run nightly" } };
	const [s] = load([CMD]);
	assert.equal(s.data.command, "wf run nightly");
	assert.equal(s.data.flow, undefined);
	assert.equal(s.data.task, undefined);
	assert.equal(s.data.folder, "/proj");
});

test("a flow trigger's data grows NO command key -- byte-identical to before the feature", () => {
	// `in` rather than an undefined compare: the conditional spread must not even create the key, or a
	// present-and-undefined command would survive the whole-object deepEqual pin above by accident.
	const [s] = load([CRON]);
	assert.equal("command" in s.data, false);
});

test("multiple valid cron entries with distinct ids all normalize in order", () => {
	const result = load([CRON, { ...CRON, on: { type: "cron", id: "weekly-audit", pattern: "0 4 * * 0" } }]);
	assert.equal(result.length, 2);
	assert.deepEqual(result.map((s) => s.schedulerId), ["nightly-tidy", "weekly-audit"]);
});

test("the diagonal is enforced at load: a cron -> github trigger throws", () => {
	assert.throws(() => load([{ ...CRON, run: { ...CRON.run, kind: "github" } }]), isConfigError);
});

test("a cron trigger's load exclusions reach the scheduler data, stamped, and an unflagged one carries neither (#800)", () => {
	for (const [field, value] of [["excludeExtensions", ["pi-lint"]], ["excludeExtensionTools", ["lint_run"]]]) {
		const text = JSON.stringify({ version: 2, triggers: [{ ...CRON, run: { ...CRON.run, [field]: value } }] });
		const [s] = loadSchedules(CONFIG, { existsSync: () => true, readFileSync: () => text });
		assert.deepEqual(s.data[field], value, field);
		assert.equal(s.data.dataVersion, 3, `${field}: every tick of this schedule says what it needs`);
	}
	const [plain] = load([CRON]);
	assert.equal("excludeExtensions" in plain.data || "excludeExtensionTools" in plain.data || "dataVersion" in plain.data, false);
});

test("a cron trigger's excludeTools reaches the scheduler data, and an unflagged one carries no key (#291)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, excludeTools: ["bash", "edit"] } }]);
	assert.deepEqual(s.data.excludeTools, ["bash", "edit"]);
	// Absent must DROP OUT at JSON serialization: a stored repeatable that grew a key would claim a
	// narrowing the operator never wrote, the packages/github rule one block up.
	const [plain] = load([CRON]);
	assert.equal("excludeTools" in plain.data, false);
});

test("a cron trigger's models reach the scheduler data, and an unlisted one carries no key (#502)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, models: ["openai/qwen2.5:0.5b"] } }]);
	assert.deepEqual(s.data.models, ["openai/qwen2.5:0.5b"]);
	const [plain] = load([CRON]);
	assert.equal("models" in plain.data, false, "an unrestricted schedule's stored data keeps its keys");
});

test("cronPlacement is the rule loadSchedules places by, row for row (issue #433: doctor asks the same function)", () => {
	// The four rows, and what the worker's own loader does with each, so the exported predicate and the loader cannot
	// part ways: doctor judges a trigger's venue by this predicate alone, and must judge exactly what the worker runs.
	for (const [exists, fleet, placement] of [
		[true, false, "here"],
		[true, true, "here"],
		[false, true, "elsewhere"],
		[false, false, "refused"],
	]) {
		const existsSync = (p) => p !== "/proj" || exists;
		assert.equal(cronPlacement(CRON.run, { existsSync, fleet }), placement, `exists=${exists} fleet=${fleet}`);
		const run = () => loadSchedules(CONFIG, { readFileSync: () => JSON.stringify({ triggers: [CRON] }), existsSync, fleet });
		if (placement === "refused") assert.throws(run, (e) => isConfigError(e) && e.message.includes("run.folder does not exist"));
		else assert.equal(run()[0].unserved, placement === "elsewhere" ? "folder-absent" : undefined);
	}
});

test("an explicitly owned cron is installed only by its named worker, even when another host has that folder (#911)", () => {
	const owned = { ...CRON, run: { ...CRON.run, worker: "owner" } };
	const text = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [owned] });
	for (const [name, declared, expected] of [["owner", true, undefined], ["other", true, "worker-mismatch"], ["owner", false, "worker-mismatch"]]) {
		const [s] = loadSchedules({ ...CONFIG, workerName: name, workerNameDeclared: declared }, { fleet: declared, readFileSync: () => text, existsSync: () => true });
		assert.equal(s.unserved, expected);
		if (!expected) assert.equal(s.data.worker, "owner");
	}
	assert.equal(cronPlacement(owned.run, { workerName: "other", existsSync: () => assert.fail("another host's filesystem was inspected") }), "elsewhere");
	assert.equal(cronPlacement(owned.run, { workerName: "owner", fleet: true, existsSync: () => false }), "refused", "a missing folder on the declared owner is a fault, not another host's work");
});

test("event-local folders join the protected writable path inventory without becoming schedules (#911)", () => {
	const event = { on: { type: "label", forge: "github", id: "event", any: ["wake"] }, run: { kind: "local", worker: "owner", folder: "/event-folder", command: "reconcile" } };
	const text = JSON.stringify({ version: TRIGGERS_FILE_VERSION, triggers: [CRON, event] });
	const seams = { readFileSync: () => text, existsSync: () => true };
	assert.deepEqual(envelopeJobPaths(CONFIG, seams).cronFolders, ["/proj", "/event-folder"]);
	assert.deepEqual(loadSchedules(CONFIG, seams).map((s) => s.schedulerId), ["nightly-tidy"]);
});

// Issue #501: a trigger's run.maxCostUsd may only NARROW the deployment's PI_MAX_COST_USD, so the worker's load of
// the file (boot, and every live reload, which keeps the running schedules on a throw) refuses one above it.
test("a trigger whose run.maxCostUsd is above PI_MAX_COST_USD refuses the load, any kind, naming the trigger and never the value", () => {
	const capped = { ...CONFIG, maxCostUsd: "5" };
	const over = (entry, maxCostUsd) => ({ on: entry.on, run: { ...entry.run, maxCostUsd } });
	const cron2 = { on: { ...CRON.on, id: "weekly-tidy" }, run: CRON.run };
	for (const [i, triggers] of [[1, [CRON, over(cron2, "5.000001")]], [1, [LABEL, over(PR, 9)]], [0, [over(LABEL, "6"), CRON]]]) {
		assert.throws(
			() => load(triggers, { config: capped }),
			(e) => isConfigError(e) && e.message.startsWith(`trigger row ${i + 1} (index ${i}): run.maxCostUsd is above this deployment's PI_MAX_COST_USD`) && !e.message.includes("5.000001") && e.message.includes("/triggers.json"),
		);
	}
	// At or below the cap loads, and so does any value when the deployment sets no cap (the trigger's cap applies alone).
	assert.equal(load([over(CRON, "5"), over(LABEL, 0.5)], { config: capped }).length, 1);
	assert.equal(load([over(CRON, "500")]).length, 1);
	assert.equal(load([over(CRON, "500")], { config: { ...CONFIG, maxCostUsd: null } }).length, 1);
	// The cron schedule carries the trigger's cap into its job data, as written.
	assert.equal(load([over(CRON, "2.50")], { config: capped })[0].data.maxCostUsd, "2.50");
});

test("run.portfolio rides the scheduler data at JOB level, never inside trigger (issue #505)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, portfolio: true } }]);
	assert.equal(s.data.portfolio, true);
	// `trigger` is copied verbatim into /job/event.json; the flag is the worker's to re-check, not the agent's to read.
	assert.deepEqual(s.data.trigger, { id: "nightly-tidy", pattern: "0 3 * * *" });
	const [f] = load([{ ...CRON, run: { ...CRON.run, portfolio: false } }]);
	assert.equal(f.data.portfolio, false);
});

test("run.progress rides the scheduler data at JOB level only when armed (issue #644)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, progress: true } }]);
	assert.equal(s.data.progress, true);
	assert.deepEqual(s.data.trigger, { id: "nightly-tidy", pattern: "0 3 * * *" });
	const [f] = load([{ ...CRON, run: { ...CRON.run, progress: false, statusComment: false } }]);
	assert.equal("progress" in f.data, false, "false is the default: the stored schedule grows no key");
	assert.equal("statusComment" in f.data, false, "a cron job never carries a status comment");
});

test("run.recover never reaches a cron schedule: the load refuses true, and false grows no key (issue #645)", () => {
	assert.throws(() => load([{ ...CRON, run: { ...CRON.run, recover: true } }]), (e) => isConfigError(e) && /run\.recover is only available on a forge trigger/.test(e.message));
	const [f] = load([{ ...CRON, run: { ...CRON.run, recover: false } }]);
	assert.equal("recover" in f.data, false, "a cron job never carries recover");
});

test("run.steer rides the scheduler data at JOB level only when armed, never inside trigger (issue #646)", () => {
	const [s] = load([{ ...CRON, run: { ...CRON.run, steer: true } }]);
	assert.equal(s.data.steer, true);
	assert.deepEqual(s.data.trigger, { id: "nightly-tidy", pattern: "0 3 * * *" }, "an execution knob, never in /job/event.json");
	const [f] = load([{ ...CRON, run: { ...CRON.run, steer: false } }]);
	assert.equal("steer" in f.data, false, "false is the default: the stored schedule grows no key");
	const [plain] = load([CRON]);
	assert.equal("steer" in plain.data, false);
});

test("an unflagged cron trigger's data grows no portfolio key: the stored schedule is byte-identical (issue #505)", () => {
	const [s] = load([CRON]);
	assert.equal("portfolio" in s.data, false);
	assert.equal(JSON.stringify(s.data), JSON.stringify({ kind: "local", folder: "/proj", flow: "tidy", task: "run the tidy pass", trigger: { id: "nightly-tidy", pattern: "0 3 * * *" } }));
});

test("cron fallbackModels reach scheduler data in reviewed order (#716)", () => {
	const fallbackModels = ["anthropic/claude-x", "openai/gpt-x"];
	const [s] = load([{ ...CRON, run: { ...CRON.run, fallbackModels } }]);
	assert.deepEqual(s.data.fallbackModels, fallbackModels);
	assert.equal("fallbackModels" in load([CRON])[0].data, false);
});
