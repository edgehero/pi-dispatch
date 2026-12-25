import assert from "node:assert/strict";
import { test } from "node:test";
import { TRIGGERS_FILE_VERSION, parseTriggersDocument } from "../src/triggers.mjs";
import { triggersFileText } from "../src/triggers-file.mjs";
import { triggersCheckSecrets } from "../src/triggers-check.mjs";
import { HEALTH_TARGETS_MAX, healthRepo, isHealthSource, normalizeWatchSources, watchSecretsMissing } from "../src/watch-contract.mjs";

const targets = () => [
	{ id: "ci-green", measure: "ci-red-hours", repo: "github:acme/web", max: 4 },
	{ id: "security-open", measure: "open-items", repo: "github:acme/web", label: "security", max: 0 },
	{ id: "triage-age", measure: "oldest-open-days", repo: "gitlab:acme/sub/web", label: "bug", max: 14 },
	{ id: "coverage", measure: "probe", probe: "coverage", min: 85 },
];
const source = (patch = {}, health = {}) => ({ project: "web", health: { intervalMinutes: 30, targets: targets(), ...health }, ...patch });
const rule = (on = {}, run = {}) => ({ on: { type: "watch", id: "web-health", source: "web-health", fingerprint: ["target"], window: "1m", cooldown: "30m", maxPerDay: 20, ...on }, run: { kind: "local", mode: "issue", issue: { kind: "github", repo: "acme/web", closeAfter: "6h" }, ...run } });
const doc = (sources, triggers = [rule()], version = 24) => JSON.stringify({ ...(version !== null && { version }), watchSources: sources, triggers });
const parse = (text) => parseTriggersDocument(text, "triggers.json");

test("the issue's own example loads, with the source's day cap made to fit its targets", () => {
	const { watchSources } = parse(doc({ "web-health": source() }));
	assert.deepEqual(watchSources["web-health"], { project: "web", maxPerDay: 1000, health: { intervalMinutes: 30, targets: targets() } });
	assert.equal(isHealthSource(watchSources["web-health"]), true);
	const many = Array.from({ length: HEALTH_TARGETS_MAX }, (_, i) => ({ id: `t${i}`, measure: "probe", probe: "p", max: 1 }));
	assert.equal(normalizeWatchSources({ a: source({}, { intervalMinutes: 15, targets: many }) }).a.maxPerDay, 16 * 96);
});

test("a health source is refused by name for each thing it may not hold", () => {
	const one = (patch) => source({}, { targets: [{ ...targets()[0], ...patch }] });
	const count = (patch) => source({}, { targets: [{ ...targets()[1], ...patch }] });
	const cases = [
		[source({ verify: "hmac-sha256" }), /verify is for a source that sends findings/],
		[source({ secretEnv: "WATCH_X" }), /secretEnv is for a source that sends findings/],
		[source({ maxBodyBytes: 10 }), /maxBodyBytes is for a source/],
		[source({ pull: { kind: "file" } }), /pull is for a source/],
		[source({ project: undefined }), /needs the id of its project/],
		[source({ project: "Web" }), /needs the id of its project/],
		[source({ other: 1 }), /unknown field/],
		[source({ health: [] }), /health must be an object/],
		[source({}, { every: 1 }), /unknown field/],
		[source({}, { intervalMinutes: 14 }), /15 to 1440/], [source({}, { intervalMinutes: 1441 }), /15 to 1440/], [source({}, { intervalMinutes: 30.5 }), /15 to 1440/],
		[source({}, { targets: [] }), /1 to 16 targets/], [source({}, { targets: Array(17).fill(targets()[3]) }), /1 to 16 targets/],
		[source({}, { targets: [targets()[0], targets()[0]] }), /two targets have this id/],
		[one({ id: "a b" }), /needs an id/], [one({ id: "" }), /needs an id/],
		[one({ measure: "stars" }), /measure must be one of/], [one({ measure: ["open-items"] }), /measure must be one of/],
		[one({ label: "x" }), /takes repo beside its limit/], [one({ path: "\/x" }), /takes repo beside its limit/],
		[one({ repo: "acme/web" }), /with its forge/], [one({ repo: "github:acme" }), /with its forge/], [one({ repo: "github:a/b/c" }), /with its forge/], [one({ repo: "github:../x" }), /with its forge/],
		[one({ repo: "azure:proj/web" }), /not measured on Azure DevOps/], [count({ repo: "azure:proj/web" }), /not measured on Azure DevOps/], [one({ repo: "gitea:a/b" }), /must start with one of/],
		[one({ max: undefined }), /max must be a number/], [one({ min: 1 }), /exactly one of max and min/], [one({ max: "4" }), /max must be a number/],
		[count({ label: "" }), /one label/], [count({ label: "a,b" }), /one label/], [count({ label: "x\n" }), /one label/], [count({ label: undefined }), /one label/],
		[count({ repo: "gitlab:a/b", label: "None" }), /GitLab reads the label/],
		[source({}, { targets: [{ id: "p", measure: "probe", probe: "-x", max: 1 }] }), /probe must be a name/],
		[source({}, { targets: [{ id: "p", measure: "probe", probe: "x", repo: "github:a/b", max: 1 }] }), /takes probe beside its limit/],
	];
	for (const [bad, message] of cases) assert.throws(() => normalizeWatchSources({ s: bad }), message, JSON.stringify(bad));
	const { max: _max, ...none } = targets()[0];
	assert.throws(() => normalizeWatchSources({ s: source({}, { targets: [none] }) }), /exactly one of max and min/);
	assert.throws(() => normalizeWatchSources({ s: { verify: "hmac-sha256" } }), /secretEnv/, "a source that sends findings is judged as before");
	assert.deepEqual([healthRepo("gitlab:a/b/c"), healthRepo("nope"), healthRepo(7)], [{ kind: "gitlab", repo: "a/b/c" }, null, null]);
});

test("a rule on a health source that could never do anything is refused", () => {
	const load = (on) => parse(doc({ "web-health": source() }, [rule(on)]));
	assert.throws(() => load({ fingerprint: ["target", "value"] }), /the fingerprint is \["target"\]/);
	assert.throws(() => load({ fingerprint: ["value"] }), /the fingerprint is \["target"\]/);
	assert.throws(() => load({ match: { severity: ["error"] } }), /have the severity warning/);
	assert.throws(() => load({ match: { labels: { value: ["1"] } } }), /can name target alone/);
	assert.throws(() => load({ match: { labels: { target: ["gone"] } } }), /which its source does not have/);
	assert.throws(() => load({ minCount: 2 }), /minCount 2 is never reached/);
	assert.equal(load({ minCount: 3, window: "1h" }).triggers.length, 1, "0, 30 and 60 minutes are three");
	assert.throws(() => load({ minCount: 4, window: "1h" }), /never reached/);
	assert.equal(load({ match: { severity: ["warning"], labels: { target: ["coverage"] } } }).triggers.length, 1);
});

test("a file with a health source needs version 24, so an older build waits instead of refusing it as broken", () => {
	assert.equal(TRIGGERS_FILE_VERSION, 24);
	assert.throws(() => parse(doc({ "web-health": source() }, [rule()], 23)), /"watchSources" holds a value that needs triggers file version 24/);
	assert.throws(() => parse(doc({ "web-health": source() }, [rule()], null)), /needs triggers file version 24/);
	const signed = { prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD" } };
	assert.equal(JSON.parse(triggersFileText([], { triggers: [], watchSources: signed })).version, undefined, "signed sources move no file");
	assert.equal(JSON.parse(triggersFileText([rule()], { triggers: [], watchSources: { "web-health": source() } })).version, 24, "the writer stamps it");
	// What a build before it does with the file: the version is judged first, and says so.
	assert.throws(() => parseTriggersDocument(doc({ "web-health": source() }), "triggers.json", { supported: 23 }), (error) => error.newer === true);
});

test("no reader of a source's secret asks one of a health source", () => {
	const { watchSources } = parse(doc({ "web-health": source(), prod: { verify: "hmac-sha256", secretEnv: "WATCH_PROD" } }));
	assert.deepEqual(watchSecretsMissing(watchSources, {}), [{ source: "prod", secretEnv: "WATCH_PROD" }]);
	assert.deepEqual(triggersCheckSecrets(doc({ "web-health": source() }), "triggers.json", {}), []);
});

test("run.healthRepair is a label trigger's, one project, one run, never a command's", () => {
	const label = (run, on = { type: "label", any: ["pi-fix"] }) => JSON.stringify({ version: 24, triggers: [{ on, run: { kind: "github", flow: "fix", healthRepair: { project: "web" }, ...run } }] });
	assert.deepEqual(parse(label({})).triggers[0].run.healthRepair, { project: "web" });
	for (const [run, message] of [[{ healthRepair: true }, /must be \{ "project"/], [{ healthRepair: { project: "web", mode: "on" } }, /must be \{ "project"/], [{ healthRepair: { project: "W" } }, /must be a project id/], [{ command: "x", flow: undefined }, /beside run\.command/], [{ replicas: 2 }, /beside run\.replicas/]]) assert.throws(() => parse(label(run)), message);
	assert.throws(() => parse(label({}, { type: "issue", action: ["opened"] })), /only available on a label trigger/);
	assert.throws(() => parse(JSON.stringify({ version: 24, triggers: [{ on: { type: "cron", id: "a", pattern: "0 0 * * *" }, run: { kind: "local", folder: "/x", flow: "f", task: "t", healthRepair: { project: "web" } } }] })), /only available on a label trigger/);
	assert.throws(() => parse(label({}).replace('"version":24', '"version":23')), /run\.healthRepair needs triggers file version 24/);
});
