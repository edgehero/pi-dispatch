import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { ARCH_LABELS, capabilityTokens, hostAgainstNeeds, hostsForNeeds, isRequirableLabel, jobNeeds, parseCaps, REQUIRES_MAX, ROUTE_FRESH_MS, routeForgeJob, serializeCaps } from "../src/capabilities.mjs";
import { archOf } from "../src/daemon-facts.mjs";
import { archLabelOf, heldLabels, HOST_ARCH_KEEP_MS, HOST_ARCH_RETRY_MS, HOST_DESCRIPTION_MAX, HOST_PERSON_KEYS, HOST_PERSON_TEXT_MAX, hostDescriptionProblem, hostLabelsProblem, labelsFromText, makeHostArch, parseHostDescription } from "../src/host-labels.mjs";
import { JOB_DATA_FIELD_VERSIONS, withJobDataVersion } from "../src/job-data-version.mjs";
import { localRunData } from "../src/local-job.mjs";
import { runJob } from "../src/processor.mjs";
import { enqueueForgeJob, enqueueLocalJob } from "../src/queue.mjs";
import { recoveryDataOf } from "../src/recovery-queue.mjs";
import { DRIVE_RUN_FIELDS, driveRunFields } from "../src/roadmap-drive-start.mjs";
import { buildRecord, lacksOfRecord, needsOfRecord } from "../src/run-history.mjs";
import { KNOWN_KEYS, OPERATOR_ONLY_KEYS, readOverlay, readOverlayDocument, writeOverlay } from "../src/runtime-settings.mjs";
import { cronForgeRunData, loadSchedules } from "../src/schedules.mjs";
import { HOST_LIMITS } from "../src/setup-contract.mjs";
import { AUTHORED_NARROWING_FIELDS, LOCK_EXEMPT_FIELDS, makeFindRequires } from "../src/triggers-file.mjs";
import { isRequiresNearMiss, parseTriggers, parseTriggersDocument, TRIGGER_RUN_FIELD_VERSIONS, TRIGGERS_FILE_VERSION, triggersFileVersionFor } from "../src/triggers.mjs";

// Issue #1321: a job goes to a machine that blesses the venue it names and holds the labels it requires. The labels and
// the one-line description are a person's, kept in the machine's own settings; `arch:` is the runtime's word.

const host = (name, caps, { routes = "true", staleMs = 0 } = {}) => ({ name, caps, routes, staleMs });
const RECORDED = JSON.parse(readFileSync(new URL("./fixtures/routes-5.8.1.json", import.meta.url), "utf8"));

// ── Placement ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test("a job that names no venue and requires no label goes exactly where release 5.8.1 sent it, on every recorded fleet", () => {
	// The fixture holds the released module's own answers. Each fleet is asked twice: as it was, and as this release's
	// workers publish it, with their venues, their labels and their architecture beside what they published before.
	assert.equal(RECORDED.cases.length, Object.keys(RECORDED.fleets).length * Object.keys(RECORDED.jobs).length);
	assert.ok(RECORDED.cases.some((c) => c.to.some((to) => to !== null)) && RECORDED.cases.some((c) => c.to.every((to) => to === null)), "both answers are in the record");
	const now = { a: ",b:local,l:gpu", mini1: ",b:local,b:podman,l:arch:arm64,l:gpu", mini2: ",b:local,l:arch:amd64" };
	for (const { fleet, job, needs, to } of RECORDED.cases) {
		const rows = RECORDED.fleets[fleet];
		assert.deepEqual(jobNeeds(RECORDED.jobs[job]), needs, `${job}: the same needs`);
		for (const [how, caps] of [["as it was", (_name, was) => was], ["upgraded", (name, was) => was + (now[name] ?? ",b:local")], ["half upgraded", (name, was) => (name === "mini1" || name === "a" ? was + now[name] : was)]]) {
			const hosts = rows.map(([name, was, routes, staleMs]) => ({ name, caps: caps(name, was), routes, ...(staleMs === null ? {} : { staleMs }) }));
			assert.deepEqual(RECORDED.ids.map((jobId) => routeForgeJob({ hosts, needs: jobNeeds(RECORDED.jobs[job]), jobId })), to, `${fleet}, ${job}, ${how}`);
		}
	}
});

test("a release before this one reads a row this one publishes, and skips the two new classes", () => {
	// What the released reader answered, recorded; this release's rows are the ones it was asked about.
	for (const { row, reads } of RECORDED.published) {
		assert.deepEqual([...parseCaps(row)].filter((t) => /^[sw]:/.test(t)), reads, row);
		assert.equal(serializeCaps([...parseCaps(row)].sort()), row, "and this release reads all of it");
	}
});

test("a host publishes its venues and labels, sorted, and a label with a colon in its name survives the first-colon split", () => {
	const caps = capabilityTokens({ secretProfiles: { prod: "/x" }, backends: ["podman", "local"], labels: ["gpu", "arch:arm64"] });
	assert.deepEqual(caps, ["b:local", "b:podman", "l:arch:arm64", "l:gpu", "s:prod"]);
	assert.deepEqual([...parseCaps(serializeCaps(caps))], caps, "read back whole");
	assert.deepEqual([...parseCaps("l:arch:riscv64,l:ARCH:arm64,l:Gpu,l:a:b,l:,l:-x,b:../etc,b:a:b,l:ok,z:new")], ["l:ok"], "a name no rule admits is no capability");
	assert.deepEqual(capabilityTokens({ labels: ["Bad", "a,b", "x:y", 7, null] }), []);
	assert.deepEqual(ARCH_LABELS, ["arch:amd64", "arch:arm64"]);
	for (const [name, ok] of [["gpu", true], ["a".repeat(32), true], ["a".repeat(33), false], ["", false], [".a", false], ["arch:arm64", true], ["arch:arm", false], [undefined, false]]) assert.equal(isRequirableLabel(name), ok, String(name));
});

test("a job needs the venue it NAMES and every label it requires, never the default venue", () => {
	assert.deepEqual(jobNeeds({ backend: "openshell" }), ["b:openshell"]);
	assert.deepEqual(jobNeeds({ requires: ["gpu", "arch:arm64"] }), ["l:arch:arm64", "l:gpu"]);
	assert.deepEqual(jobNeeds({ backend: "podman", requires: ["gpu"], secretsProfile: "prod", waitFor: [{ profile: "ci" }] }), ["b:podman", "l:gpu", "s:prod", "w:ci"]);
	assert.deepEqual(jobNeeds({ flow: "fix" }), [], "a job that names no venue runs on whichever machine's own default");
	assert.deepEqual(jobNeeds({ backend: "../x", requires: "gpu" }), []);
});

test("a venue and a label place a job by the same four abstentions", () => {
	const fleet = [host("mini1", "b:local,b:openshell,l:arch:arm64,l:gpu"), host("mini2", "b:local,l:arch:amd64")];
	const to = (job, hosts = fleet) => routeForgeJob({ hosts, needs: jobNeeds(job), jobId: "j" });
	assert.equal(to({ backend: "openshell" }), "mini1");
	assert.equal(to({ requires: ["gpu"] }), "mini1");
	assert.equal(to({ requires: ["arch:amd64"] }), "mini2");
	assert.equal(to({ backend: "local", requires: ["arch:amd64"] }), "mini2", "every need on one machine");
	assert.equal(to({ flow: "fix" }), null, "1: it needs nothing");
	assert.equal(to({ backend: "local" }), null, "2: every live machine serves it");
	assert.equal(to({ requires: ["gpu", "arch:amd64"] }), null, "3: no ONE machine holds all of them");
	assert.equal(to({ backend: "podman" }), null, "3: no machine blesses it");
	assert.equal(to({ requires: ["gpu"] }, [host("mini1", "b:local,l:gpu", { routes: "false" }), fleet[1]]), null, "4: the one that serves it has no queue of its own");
	assert.equal(to({ requires: ["gpu"] }, [host("mini1", "b:local,l:gpu", { staleMs: ROUTE_FRESH_MS + 1 }), fleet[1]]), null, "nor is a machine that stopped beating sent anything");
});

test("while a live machine says nothing about venues, a venue decides nothing: the upgraded one is not sent every job", () => {
	const old = host("old", "s:prod,w:ci"), upgraded = host("new", "b:local,b:podman,s:prod"), plain = host("bare", "b:local");
	const to = (job, hosts) => routeForgeJob({ hosts, needs: jobNeeds(job), jobId: "j" });
	assert.equal(to({ backend: "podman" }, [old, upgraded]), null, "the older one may bless podman as well: the shared queue, as before");
	assert.equal(to({ backend: "podman", waitFor: [{ profile: "ci" }] }, [old, upgraded]), "old", "and a job rightly placed on the older one by another need keeps its place");
	assert.equal(to({ backend: "podman", secretsProfile: "prod" }, [old, upgraded, plain]), routeForgeJob({ hosts: [old, upgraded, plain], needs: ["s:prod"], jobId: "j" }), "the other needs still place it");
	assert.equal(to({ backend: "podman" }, [upgraded, plain]), "new", "once every worker is upgraded the venue places it");
	assert.equal(to({ backend: "podman" }, [upgraded, plain, host("gone", "s:prod", { staleMs: ROUTE_FRESH_MS + 1 })]), "new", "an older worker that stopped no longer counts");
	assert.equal(to({ backend: "podman", requires: ["gpu"] }, [old, host("g", "b:podman,l:gpu"), upgraded]), "g", "a label is certain either way: a worker that publishes none holds none");
});

test("which live machines can run a job: yes, no, and not known from one that never said its venues", () => {
	const hosts = [host("old", "s:prod"), host("new", "b:local,l:gpu"), host("off", "b:podman", { staleMs: ROUTE_FRESH_MS + 1 })];
	assert.deepEqual(hostsForNeeds({ hosts, needs: ["b:podman"] }), { live: ["old", "new"], serving: [], unsure: ["old"], lacking: ["new"], nobody: false });
	assert.deepEqual(hostsForNeeds({ hosts, needs: ["l:tpu"] }), { live: ["old", "new"], serving: [], unsure: [], lacking: ["old", "new"], nobody: true });
	assert.deepEqual(hostsForNeeds({ hosts, needs: ["l:gpu"] }).serving, ["new"]);
	assert.equal(hostsForNeeds({ hosts: [hosts[2]], needs: ["b:podman"] }).nobody, false, "with no live machine nothing is said of any");
	assert.deepEqual(hostAgainstNeeds(hosts[0], ["b:podman", "l:gpu"]), { serves: false, lacks: ["l:gpu"], unknown: ["b:podman"] });
});

// ── The trigger's field ───────────────────────────────────────────────────────────────────────────────────────────────

const doc = (triggers, version = TRIGGERS_FILE_VERSION) => JSON.stringify({ version, triggers });
const load = (entry, version) => parseTriggers(doc([entry], version), "/triggers.json")[0];
const LABEL = { on: { type: "label", any: ["pi:build"] }, run: { kind: "github", flow: "build", requires: ["gpu", "arch:arm64"] } };
const CRON = { on: { type: "cron", id: "bench", pattern: "0 3 * * *" }, run: { kind: "local", folder: "/srv/bench", flow: "bench", task: "run the bench", requires: ["gpu"] } };
const CRON_FORGE = { on: { type: "cron", id: "nightly", pattern: "0 2 * * *" }, run: { kind: "github", repository: "acme/web", flow: "deploy", task: "deploy main", requires: ["gpu"] } };

test("run.requires loads on every kind of automation but a watch, and needs triggers file version 24", () => {
	assert.equal(TRIGGER_RUN_FIELD_VERSIONS.requires, 24);
	for (const [kind, on] of [["github", LABEL.on], ["gitlab", { type: "label", any: ["x"] }], ["forgejo", { type: "comment", phrase: "@pi" }], ["azure", { type: "label", any: ["x"] }], ["github", { type: "issue", action: ["closed"] }], ["github", { type: "pull_request", action: ["opened"] }]]) {
		assert.deepEqual(load({ on, run: { kind, flow: "x", requires: ["gpu"], ...(kind === "azure" ? { repository: "repo" } : {}) } }).run.requires, ["gpu"], `${kind} ${on.type}`);
	}
	assert.deepEqual(load(CRON).run.requires, ["gpu"]);
	assert.deepEqual(load(CRON_FORGE).run.requires, ["gpu"]);
	assert.equal(Object.hasOwn(load({ on: LABEL.on, run: { kind: "github", flow: "x" } }).run, "requires"), false, "absent stays absent");
	assert.equal(triggersFileVersionFor({ triggers: [{ on: LABEL.on, run: { kind: "github", flow: "x" } }] }), 1, "a file without it keeps its version");
	assert.equal(triggersFileVersionFor({ triggers: [LABEL] }), 24);
	assert.throws(() => load(LABEL, 23), /run\.requires needs triggers file version 24, and the file declares 23/);
	assert.throws(() => parseTriggersDocument(doc([LABEL]), "/t.json", { supported: 23 }), (error) => error.newer === true, "what a receiver of the last release meets");
	assert.throws(() => load({ on: { type: "watch", id: "w", source: "queue", every: 60 }, run: { mode: "observe", requires: ["gpu"] } }));
});

test("a list the loader cannot hold to is refused by name: empty, over four, twice, off the charset, an unknown arch", () => {
	const bad = (requires) => () => load({ on: LABEL.on, run: { kind: "github", flow: "x", requires } });
	for (const value of [[], "gpu", null, {}, 1]) assert.throws(bad(value), /run\.requires must be a non-empty array/);
	assert.throws(bad(["a", "b", "c", "d", "e"]), new RegExp(`more than ${REQUIRES_MAX}`));
	assert.throws(bad(["gpu", "gpu"]), /names "gpu" twice/);
	for (const name of ["GPU", "a b", "a,b", "x:y", "arch:riscv64", "arch:", "", 7, "a".repeat(33)]) assert.throws(bad([name]), /run\.requires\[0\] must be a machine label/, String(name));
	for (const key of ["require", "Requires", "host_labels", "machineLabels", "runsOn"]) {
		assert.equal(isRequiresNearMiss(key), true, key);
		assert.throws(() => load({ on: LABEL.on, run: { kind: "github", flow: "x", [key]: ["gpu"] } }), /did you mean run\.requires/, key);
	}
	assert.throws(() => load({ on: { ...LABEL.on, requires: ["gpu"] }, run: { kind: "github", flow: "x" } }), /on\.requires is not a field/);
});

test("every producer carries it, stamps the job with version 28, and adds nothing to a job without it", async () => {
	assert.equal(JOB_DATA_FIELD_VERSIONS.requires, 28);
	const [schedule] = loadSchedules({ triggersFile: "/t.json" }, { readFileSync: () => doc([CRON]), existsSync: () => true });
	assert.deepEqual([schedule.data.requires, schedule.data.dataVersion], [["gpu"], 28]);
	assert.deepEqual(cronForgeRunData(load(CRON_FORGE).run).requires, ["gpu"]);
	assert.deepEqual(localRunData(load(CRON).run).requires, ["gpu"]);
	assert.ok(DRIVE_RUN_FIELDS.includes("requires"));
	assert.deepEqual(driveRunFields(load(LABEL).run).requires, ["gpu", "arch:arm64"]);
	const stored = [];
	const queue = { add: async (_name, data, opts) => (stored.push(JSON.parse(JSON.stringify(data))), { id: opts.jobId }) };
	const forge = { repo: "acme/web", target: { type: "issue", number: 7 }, flow: "build", trigger: { deliveryId: "d-1", matched: { index: 0 } } };
	await enqueueForgeJob(queue, "github", { ...forge, requires: ["gpu"] });
	await enqueueForgeJob(queue, "github", { ...forge, trigger: { deliveryId: "d-2", matched: { index: 0 } } });
	await enqueueLocalJob(queue, { folder: "/srv/a", flow: "tidy", task: "t", requires: ["gpu"], jobId: "child-1" });
	assert.deepEqual([stored[0].requires, stored[0].dataVersion], [["gpu"], 28]);
	assert.deepEqual([Object.hasOwn(stored[1], "requires"), Object.hasOwn(stored[1], "dataVersion")], [false, false], "unstamped, as before");
	assert.deepEqual([stored[2].requires, stored[2].dataVersion], [["gpu"], 28]);
	assert.deepEqual(recoveryDataOf(stored[0], { runId: "gh-1", n: 1, recoverBy: 1 }).requires, ["gpu"]);
	assert.equal(withJobDataVersion({ kind: "local", requires: ["gpu"] }).dataVersion, 28);
});

// ── The pickup ────────────────────────────────────────────────────────────────────────────────────────────────────────

function liveFile(run) {
	const file = { text: doc([{ on: { type: "label", any: ["pi:go"] }, run: { kind: "github", flow: "fix", ...run } }]), mtimeMs: 1 };
	return { file, fs: { statSync: () => ({ mtimeMs: file.mtimeMs, size: file.text.length }), readFileSync: () => file.text } };
}
const arrived = (extra = {}) => ({ trigger: { matched: { index: 0, type: "label", label: "pi:go" } }, kind: "github", flow: "fix", ...extra });

test("the pickup reads what the job carries and what its trigger names now, together", () => {
	assert.equal(AUTHORED_NARROWING_FIELDS.some((row) => row.key === "requires"), false, "a label added to a busy trigger refuses nothing by itself");
	const { file, fs } = liveFile({ requires: ["gpu"] });
	const logs = [];
	const find = makeFindRequires({ triggersPath: "/t.json", fs, log: (event, fields) => logs.push({ event, ...fields }) });
	assert.deepEqual(find(arrived()), { requires: ["gpu"] }, "queued before the label was added");
	assert.deepEqual(find(arrived({ requires: ["arch:arm64", "big"] })), { requires: ["arch:arm64", "big", "gpu"] }, "one taken off still binds a job queued under it");
	for (const key of LOCK_EXEMPT_FIELDS) assert.deepEqual(find(arrived({ requires: ["big"], [key]: 1 })), { requires: ["big"] }, `${key}: a copy of a run keeps what it carries`);
	assert.deepEqual(find({ kind: "local", folder: "/srv/a", flow: "fix" }), { requires: [] }, "no trigger's run");
	for (const bad of [[], "gpu", ["GPU"], ["a", "a"]]) assert.deepEqual(find(arrived({ requires: bad })), { invalid: true }, JSON.stringify(bad));
	file.text = "{ broken";
	file.mtimeMs = 2;
	assert.deepEqual(find(arrived()), { requires: ["gpu"] }, "the last version that validated");
	assert.deepEqual(logs, [{ event: "requires_last_good", why: "invalid", kept: true }]);
	const never = makeFindRequires({ triggersPath: "/t.json", fs: { statSync: () => ({ mtimeMs: 1, size: 1 }), readFileSync: () => "{ broken" } });
	assert.deepEqual(never(arrived({ requires: ["big"] })), { requires: ["big"], unreadable: "invalid" }, "what it was placed by still binds");
	assert.deepEqual(makeFindRequires({ triggersPath: "" })(arrived()), { requires: [] });
});

const ISSUE = { kind: "github", repo: "org/repo", target: { type: "issue", number: 7 }, flow: "fix", provider: "anthropic", model: "m", maxTurns: 10, trigger: { deliveryId: "11111111-1111-4111-8111-111111111111", matched: { index: 0, type: "label", label: "pi:go" } } };
/** A pickup whose every step is written down in order, so "before the mint and every reserve" is the empty list. */
function pickup(overrides = {}) {
	const steps = [], comments = [], logs = [];
	const step = (name, value) => async () => (steps.push(name), value);
	return { steps, comments, logs, deps: {
		redis: { get: async () => null, incr: step("reserve", 1), incrby: step("reserve", 1), expire: async () => {}, decr: async () => 0, decrby: async () => 0 },
		caps: { day: 10, week: null, month: null }, now: new Date("2026-12-23T10:00:00Z"), hostName: "mini1",
		imagePreflight: step("image", { ok: true, piVersion: "1.11.0" }), mintToken: step("mint", "scoped"), isDefaultBranchProtected: step("branch", true),
		resolveSecrets: step("secrets", { ok: true, secrets: {} }), prepareWorkspace: step("clone", { workspace: "/w", jobDir: "/j", sha: "a".repeat(40) }),
		runContainer: step("container", { code: 0, aborted: false }), comment: async (_job, text) => { comments.push(text); }, cleanup: async () => {},
		log: (event, fields) => logs.push([event, fields]),
		...overrides,
	} };
}
const holds = (labels, archUnknown = false) => ({ machineLabels: async () => ({ labels, archUnknown }) });

test("a machine without a label refuses the job before the mint and every reserve, returned and never thrown", async () => {
	const p = pickup(holds(["big", "arch:arm64"]));
	const result = await runJob({ ...ISSUE, requires: ["gpu", "big", "tpu"] }, p.deps);
	assert.deepEqual(result, { outcome: "policy", reason: "host-requirement-unmet", exitCode: null, turns: null, tokens: null, provider: "anthropic", model: "m", budgetReserved: false, requires: ["gpu", "big", "tpu"], lacksLabels: ["gpu", "tpu"] });
	assert.deepEqual(p.steps, [], "nothing was inspected, minted, resolved, cloned or reserved");
	assert.deepEqual(p.comments, ['Refused: this trigger\'s jobs run only on a machine that holds the labels "gpu", "tpu", and the machine that took this one does not. Not run.']);
	assert.deepEqual(p.logs.filter(([event]) => event === "refused_host_requirement"), [["refused_host_requirement", { missing: ["gpu", "tpu"], invalid: false }]]);
	const ran = pickup(holds(["gpu", "arch:arm64"]));
	assert.equal((await runJob({ ...ISSUE, requires: ["gpu", "arch:arm64"] }, ran.deps)).outcome, "completed");
	assert.ok(ran.steps.includes("container"));
});

test("a wiring that forgot the labels refuses a job that asks for one, a carried list nobody can read is refused, and a job that asks nothing is never asked about", async () => {
	assert.equal((await runJob({ ...ISSUE, requires: ["gpu"] }, pickup().deps)).reason, "host-requirement-unmet");
	const { fs } = liveFile({});
	const bad = pickup({ ...holds(["gpu"]), findRequires: makeFindRequires({ triggersPath: "/t.json", fs }) });
	assert.equal((await runJob({ ...ISSUE, requires: ["GPU"] }, bad.deps)).reason, "host-requirement-unmet");
	assert.match(bad.comments[0], /labels this worker cannot read/);
	const plain = pickup({ machineLabels: async () => { throw new Error("asked"); } });
	assert.equal((await runJob(ISSUE, plain.deps)).outcome, "completed");
	// A label the trigger gained after the job was queued, through the live file.
	const later = pickup({ ...holds([]), findRequires: makeFindRequires({ triggersPath: "/t.json", fs: liveFile({ requires: ["gpu"] }).fs }) });
	const refused = await runJob(ISSUE, later.deps);
	assert.deepEqual([refused.reason, refused.requires, refused.lacksLabels], ["host-requirement-unmet", ["gpu"], ["gpu"]]);
	assert.match(later.comments[0], /holds the label "gpu"/);
	// Its record names the label, though the job never carried it; and of two, only the one that was missing is said to be.
	const recordOf = (data, result) => buildRecord({ job: { id: "gh-1", name: "github", data }, result, startedAt: 0, endedAt: 1 });
	assert.deepEqual([recordOf(ISSUE, refused).needs, recordOf(ISSUE, refused).lacks], [["l:gpu"], ["l:gpu"]]);
	const some = pickup({ ...holds(["ssd"]), findRequires: makeFindRequires({ triggersPath: "/t.json", fs: liveFile({ requires: ["gpu"] }).fs }) });
	const half = recordOf({ ...ISSUE, requires: ["ssd"] }, await runJob({ ...ISSUE, requires: ["ssd"] }, some.deps));
	assert.deepEqual([half.needs, half.lacks], [["l:gpu", "l:ssd"], ["l:gpu"]]);
	assert.deepEqual(lacksOfRecord({ lacks: ["l:gpu", "/etc/passwd"] }), ["l:gpu"]);
	assert.equal(Object.hasOwn(recordOf({ ...ISSUE, requires: ["ssd"] }, { outcome: "completed", reason: "ok" }), "lacks"), false);
});

test("a machine whose runtime has not named its processor gives the attempt back, unless another label is missing for certain", async () => {
	const asked = [];
	const unknown = pickup({ machineLabels: async (q) => (asked.push(q), { labels: ["gpu"], archUnknown: true }) });
	await assert.rejects(runJob({ ...ISSUE, requires: ["arch:arm64", "gpu"] }, unknown.deps), (error) => error.name === "InfraRetry" && error.reason === "container-never-started" && error.budgetReserved === false);
	assert.deepEqual([asked, unknown.steps], [[{ arch: true }], []]);
	assert.equal((await runJob({ ...ISSUE, requires: ["arch:arm64", "tpu"] }, unknown.deps)).reason, "host-requirement-unmet");
	await runJob({ ...ISSUE, requires: ["gpu"] }, unknown.deps);
	assert.deepEqual(asked.at(-1), { arch: false }, "the runtime is asked only for an arch: label");
});

test("a venue no machine blesses is still backend-unblessed, ahead of a label it lacks", async () => {
	const p = pickup(holds([]));
	assert.equal((await runJob({ ...ISSUE, backend: "podman", requires: ["gpu"] }, p.deps)).reason, "backend-unblessed");
});

test("the run record keeps what its job was placed by, and nothing for a job that asked nothing", () => {
	const record = (data) => buildRecord({ job: { id: "gh-1", name: "github", data: { ...ISSUE, ...data } }, result: { outcome: "policy", reason: "host-requirement-unmet" }, startedAt: 0, endedAt: 1 });
	assert.deepEqual(record({ backend: "podman", requires: ["gpu", "arch:arm64"], secretsProfile: "prod" }).needs, ["b:podman", "l:arch:arm64", "l:gpu", "s:prod"]);
	assert.equal(Object.hasOwn(record({}), "needs"), false);
	assert.deepEqual(needsOfRecord({ needs: ["l:gpu", "/etc/passwd", "z:new", 7, "l:arch:amd64"] }), ["l:gpu", "l:arch:amd64"], "read back through the same rule");
	assert.deepEqual(needsOfRecord({ needs: "l:gpu" }), []);
});

// ── What a machine says of itself, and what a person says of it ───────────────────────────────────────────────────────

test("the runtime's two words for each processor are one label, and any other processor is none", () => {
	for (const [word, arch] of [["aarch64", "arm64"], ["arm64", "arm64"], ["x86_64", "amd64"], ["amd64", "amd64"], ["AARCH64", "arm64"], ["armv7l", null], ["riscv64", null], ["", null], [undefined, null]]) assert.equal(archOf(word), arch, String(word));
	assert.equal(archLabelOf("arm64"), "arch:arm64");
	assert.equal(archLabelOf("riscv64"), null);
	assert.deepEqual(heldLabels({ labels: ["gpu"], arch: "arm64" }), ["gpu", "arch:arm64"]);
	assert.deepEqual(heldLabels({}), []);
});

test("the architecture is read when it is due, never waited for by a beat, and kept through a read that gives none", async () => {
	let clock = 0, answer = null, reads = 0;
	const arch = makeHostArch({ read: async () => { reads += 1; if (answer instanceof Error) throw answer; return answer; }, now: () => clock });
	assert.equal(arch.current(), null, "the beat gets what is known");
	await new Promise(setImmediate);
	assert.equal(reads, 1);
	assert.equal(arch.current(), null);
	assert.equal(reads, 1, "not asked again within the minute");
	answer = "arm64";
	assert.equal(await arch.resolve(), "arm64", "the pickup waits for an answer");
	clock += HOST_ARCH_RETRY_MS;
	assert.equal(arch.current(), "arm64");
	assert.equal(reads, 2, "a known one is kept ten minutes");
	answer = new Error("daemon restarting");
	clock += HOST_ARCH_KEEP_MS;
	arch.current();
	await new Promise(setImmediate);
	assert.deepEqual([arch.current(), reads], ["arm64", 3], "a daemon restarting did not change its processor");
	assert.equal(makeHostArch({ read: async () => "arm64", seed: "amd64", now: () => 0 }).current(), "amd64");
	assert.equal(await makeHostArch({ read: async () => "riscv64" }).resolve(), null);
});

test("a person's labels: one to eight, lower case, none twice, and never an arch:", () => {
	assert.equal(hostLabelsProblem(["gpu", "rack-2", "a.b_c"]), null);
	assert.equal(hostLabelsProblem(Array.from({ length: 8 }, (_, i) => `l${i}`)), null);
	for (const [bad, why] of [[[], /1 to 8/], ["gpu", /1 to 8/], [Array.from({ length: 9 }, (_, i) => `l${i}`), /at most 8/], [["gpu", "gpu"], /twice/], [["GPU"], /lower-case/], [["a".repeat(33)], /lower-case/], [["arch:arm64"], /never takes an arch:/], [["Arch:x"], /never takes an arch:/], [[7], /lower-case/]]) assert.match(hostLabelsProblem(bad), why, JSON.stringify(bad));
	assert.deepEqual(labelsFromText(" gpu, rack-2  big,"), ["gpu", "rack-2", "big"]);
});

test("a description is one line of 1 to 80 characters, with nothing that is not drawn", () => {
	assert.equal(hostDescriptionProblem("The Mac mini under the stairs, <b>loud</b> & warm"), null, "markup is text, escaped where it is drawn");
	assert.equal(hostDescriptionProblem("é".repeat(HOST_DESCRIPTION_MAX)), null);
	for (const bad of ["", " x", "x ", "a\nb", "a\u0007b", "a\u202eb", "a\u200bb", "a\u2028b", "x".repeat(81), "/srv/box", "C:/box", "a\\b", 7, null, undefined]) {
		assert.notEqual(hostDescriptionProblem(bad), null, JSON.stringify(bad));
		assert.equal(parseHostDescription(bad), null, `${JSON.stringify(bad)}: and a row that holds it reads as none`);
	}
	// What a person can type fits the request that carries it: eight full labels, 80 characters of two units.
	assert.ok(HOST_PERSON_TEXT_MAX >= 8 * 34 && HOST_PERSON_TEXT_MAX >= HOST_DESCRIPTION_MAX * 2);
	assert.equal(HOST_LIMITS.overlayValueMax, HOST_PERSON_TEXT_MAX);
});

test("both are a person's keys: the settings file holds them, and no key list a tool offers names them", () => {
	assert.deepEqual(HOST_PERSON_KEYS, ["hostLabels", "hostDescription"]);
	for (const key of HOST_PERSON_KEYS) {
		assert.equal(KNOWN_KEYS.includes(key), false, key);
		assert.ok(OPERATOR_ONLY_KEYS.includes(key), key);
	}
	const read = (value) => readOverlay("/s.json", { fs: { readFileSync: () => JSON.stringify(value) } });
	assert.deepEqual(read({ hostLabels: ["gpu"], hostDescription: "Under the stairs" }).overlay, { hostLabels: ["gpu"], hostDescription: "Under the stairs" });
	for (const bad of [{ hostLabels: ["GPU"] }, { hostLabels: "gpu" }]) assert.equal(typeof read(bad).invalid, "string", JSON.stringify(bad));
	// A description decides nothing about a job, so a bad one typed into the file is left out and refuses none of them; a write of one is refused.
	const long = "x".repeat(81);
	assert.deepEqual(read({ hostDescription: long, hostLabels: ["gpu"] }).overlay, { hostLabels: ["gpu"] });
	const events = [];
	const kept = readOverlayDocument("/s.json", { fs: { readFileSync: () => JSON.stringify({ hostDescription: "secret\nplace", maxTurns: 5 }) }, log: (event, fields) => events.push([event, JSON.stringify(fields).includes("secret")]) });
	assert.deepEqual(events, [["settings_host_description_ignored", false]], "the line names the rule, never the text");
	const writes = [];
	const fs = { mkdirSync() {}, writeFileSync: (_, text) => writes.push(JSON.parse(text)), renameSync() {}, unlinkSync() {}, rmSync() {} };
	assert.ok(writeOverlay("/s.json", { hostDescription: long }, { fs }).invalid);
	assert.deepEqual(writes, []);
	writeOverlay("/s.json", { maxTurns: 6 }, { fs, carry: kept.carry });
	writeOverlay("/s.json", { maxTurns: 5, hostDescription: "Under the stairs" }, { fs, carry: kept.carry });
	assert.deepEqual(writes, [{ hostDescription: "secret\nplace", maxTurns: 6 }, { hostDescription: "Under the stairs", maxTurns: 5 }], "kept by a write of another key, and replaced by a good one");
	assert.ok(writeOverlay("/s.json", { hostLabels: ["arch:arm64"] }, { fs: { mkdirSync() {}, writeFileSync() { throw new Error("written"); }, renameSync() {} } }).invalid);
});
