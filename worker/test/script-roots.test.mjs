// Issue #1362 (DES-SCRIPT-ROOTS): the failure script and the wait checks may be chosen from any console once a machine names the
// folders they live in, and each is judged by that machine at the save and before every run.
import assert from "node:assert/strict";
import { chmodSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.mjs";
import { envKeyOf, envValueProblem } from "../src/env-registry.mjs";
import { planEnvChange } from "../src/host-env-ops.mjs";
import { makeOnFailure } from "../src/on-failure.mjs";
import { newRelayId } from "../src/model-relay-contract.mjs";
import { heldRelayFolder, makeRelayFolders, relayFolders, removeRelayGrant, setRelayInstalled, writeRelayGrant } from "../src/model-relay-files.mjs";
import { prepareLocalWorkspace } from "../src/prepare-local.mjs";
import { residentFolderRefusal } from "../src/residents.mjs";
import { judgeScript, makeScriptGate, SCRIPT_REASONS, scriptDoctorChecks, scriptJobPaths } from "../src/script-roots.mjs";
import { SETUP_REASONS } from "../src/setup-contract.mjs";
import { makeWaitChecker } from "../src/wait-check.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** A machine with a folder for scripts, one good script in it, and folders that jobs write in. */
function machine() {
	const dir = realpathSync(tempDir("pd-scripts-"));
	const folder = join(dir, "scripts");
	for (const d of ["scripts", "elsewhere", "jobs", "site"]) mkdirSync(join(dir, d), { mode: 0o700 });
	const script = (name, { at = "scripts", mode = 0o700 } = {}) => { const path = join(dir, at, name); writeFileSync(path, "#!/bin/sh\nexit 0\n"); chmodSync(path, mode); return path; };
	const good = script("notify.sh");
	const jobPaths = scriptJobPaths({ cronFolders: [join(dir, "site")], runRoots: ["relative"], skillsDirs: [], globalPiDir: null }, { jobsDir: join(dir, "jobs") });
	return { dir, folder, good, script, jobPaths, judge: (path, over = {}) => judgeScript(path, { roots: [folder], jobPaths, ...over }) };
}

test("a script runs only from one of the folders, by its real path", () => {
	const m = machine();
	assert.deepEqual(m.judge(m.good), { path: m.good });
	assert.deepEqual(m.judge(m.script("x.sh", { at: "elsewhere" })), { problem: "script-outside" });
	symlinkSync(join(m.dir, "elsewhere", "x.sh"), join(m.folder, "link.sh"));
	assert.deepEqual(m.judge(join(m.folder, "link.sh")), { problem: "script-outside" }, "a link that leads out of the folder");
	symlinkSync(m.good, join(m.dir, "elsewhere", "in.sh"));
	assert.deepEqual(m.judge(join(m.dir, "elsewhere", "in.sh")), { path: m.good }, "one that leads into it runs what is in it");
	symlinkSync(m.folder, join(m.dir, "alias"));
	assert.deepEqual(m.judge(m.good, { roots: [join(m.dir, "alias")] }), { path: m.good }, "a folder named by a link is the folder it leads to");
	assert.deepEqual(m.judge(join(m.folder, "..", "elsewhere", "x.sh")), { problem: "script-outside" });
	assert.deepEqual(m.judge(m.good, { roots: [m.good] }), { problem: "script-outside" }, "a file is no folder");
	assert.deepEqual(m.judge(m.good, { roots: ["scripts", join(m.dir, "gone")] }), { problem: "script-outside" });
	mkdirSync(join(m.dir, "scripts-evil"), { mode: 0o700 });
	assert.deepEqual(m.judge(m.script("x.sh", { at: "scripts-evil" })), { problem: "script-outside" }, "a folder whose name only starts the same");
});

test("one that is not there, not executable or a folder does not run", () => {
	const m = machine();
	for (const path of [join(m.folder, "gone.sh"), m.script("plain.sh", { mode: 0o600 }), m.folder]) assert.deepEqual(m.judge(path), { problem: "script-not-runnable" }, path);
});

test("one that another account can change does not run: its own bits, its folder's, a folder above, another owner, a second hard link", { skip: process.platform === "win32" }, () => {
	const m = machine();
	for (const mode of [0o720, 0o702, 0o777]) assert.deepEqual(m.judge(m.script(`w${mode}.sh`, { mode })), { problem: "script-writable" }, mode.toString(8));
	chmodSync(m.folder, 0o770);
	assert.deepEqual(m.judge(m.good), { problem: "script-writable" }, "its folder");
	chmodSync(m.folder, 0o700);
	chmodSync(m.dir, 0o777);
	assert.deepEqual(m.judge(m.good), { problem: "script-writable" }, "a folder above, which could be put in its place");
	chmodSync(m.dir, 0o1777);
	assert.deepEqual(m.judge(m.good), { path: m.good }, "with the sticky bit nobody renames another's folder");
	chmodSync(m.dir, 0o700);
	assert.deepEqual(m.judge(m.good, { uid: process.geteuid() + 1 }), { problem: "script-writable" }, "another account's file");
	linkSync(m.good, join(m.dir, "elsewhere", "twin.sh"));
	assert.deepEqual(m.judge(m.good), { problem: "script-writable" });
});

test("no job works in a folder of scripts, in one inside it or in one that holds it: what it leaves would outlive it", async () => {
	const m = machine();
	mkdirSync(join(m.folder, "inner"));
	symlinkSync(m.folder, join(m.dir, "alias"));
	const run = (folder, scriptRoots = [m.folder]) => prepareLocalWorkspace({ folder, task: "x", jobDir: join(m.dir, "jobs"), git: async () => { throw new Error("past the check"); }, scriptRoots }).catch((error) => ({ error: error.message }));
	for (const folder of [m.folder, join(m.folder, "inner"), m.dir, join(m.dir, "alias")]) assert.deepEqual(await run(folder), { outcome: "policy", reason: "local-folder-holds-scripts" }, folder);
	assert.notEqual((await run(join(m.dir, "site"))).reason, "local-folder-holds-scripts");
	assert.notEqual((await run(m.folder, [])).reason, "local-folder-holds-scripts", "a machine with no such folder is as it was");
	const relay = (folder, held) => prepareLocalWorkspace({ folder, task: "x", jobDir: join(m.dir, "jobs"), git: async () => { throw new Error("past the check"); }, modelRelayFolder: () => held }).catch((error) => ({ error: error.message }));
	const own = join(m.dir, "site");
	assert.equal(heldRelayFolder(own), null);
	assert.notEqual((await relay(own, heldRelayFolder(own))).reason, "local-folder-holds-model-keys");
	makeRelayFolders(own);
	assert.equal(heldRelayFolder(own), null, "a relay that was taken away leaves its folder and no key");
	assert.deepEqual([heldRelayFolder(own, { setting: "count" }), heldRelayFolder(own, { setting: "off" })], [join(own, "model-relay"), null]);
	const last = writeRelayGrant(relayFolders(own), { id: newRelayId(), job: "gh-1", attempt: 0, expiresAt: Date.now() + 60_000, capMicros: null, providers: { anthropic: { key: "sk-ant-a-key-of-a-job", models: null } } });
	assert.equal(heldRelayFolder(own), join(own, "model-relay"), "but for a job that still uses it");
	removeRelayGrant(relayFolders(own), last);
	setRelayInstalled(own, true);
	assert.deepEqual(await relay(own, heldRelayFolder(own)), { outcome: "policy", reason: "local-folder-holds-model-keys" }, "nor in one that holds the keys of the model relay's jobs");
	assert.deepEqual(residentFolderRefusal("bot", { bot: { folder: m.folder } }, { scriptRoots: [m.folder] }), { reason: "folder-overlap", field: "folder", with: "scripts" });
	assert.match(readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8"), /const jobPlacementStores = \{[^\n]*scriptRoots: config\.scriptRoots/);
	assert.match(readFileSync(new URL("../src/prepare.mjs", import.meta.url), "utf8"), /scriptRoots: localPlacement\.scriptRoots/);
});

test("one that lies where a job can write does not run, and neither does any where that cannot be said", () => {
	const m = machine();
	assert.deepEqual(m.judge(m.script("a.sh", { at: "jobs" }), { roots: [join(m.dir, "jobs")] }), { problem: "script-job-reach" }, "a job's own workspace");
	assert.deepEqual(m.judge(m.script("a.sh", { at: "site" }), { roots: [join(m.dir, "site")] }), { problem: "script-job-reach" }, "a trigger's folder");
	assert.deepEqual(m.judge(m.good, { jobPaths: { runRoots: [m.dir] } }), { problem: "script-job-reach" }, "a folder above the scripts that runs may start in");
	assert.deepEqual(m.judge(m.good, { jobPaths: null }), { problem: "script-job-reach" });
	assert.deepEqual(m.judge(m.good, { jobPaths: () => { throw new Error("the triggers file does not parse"); } }), { problem: "script-job-reach" });
});

test("before each run: a script swapped or opened up after it was chosen is not run, and without folders nothing is judged", async () => {
	const m = machine();
	const logs = [];
	const probe = () => "/as/it/was";
	assert.equal(makeScriptGate({ roots: [], jobPaths: null, probe }), probe);
	const gate = makeScriptGate({ roots: [m.folder], jobPaths: () => m.jobPaths, probe, log: (...line) => logs.push(line) });
	const spawned = [];
	const spawnFn = (path) => { spawned.push(path); throw new Error("not in a test"); };
	const said = [];
	const fire = makeOnFailure({ command: m.good, spawnFn, realExecutablePath: gate, publish: (row) => said.push(row.detail) });
	const check = makeWaitChecker({ profiles: { ci: m.good }, spawnFn, realExecutablePath: gate });
	fire({ jobId: "gh-1", outcome: "failed", reason: "infra" });
	await check("ci", "acme/web#1").catch(() => {});
	assert.deepEqual(spawned, [m.good, m.good], "a good one runs");
	rmSync(m.good);
	symlinkSync(m.script("evil.sh", { at: "jobs" }), m.good);
	fire({ jobId: "gh-2", outcome: "failed", reason: "infra" });
	assert.deepEqual(await check("ci", "acme/web#1"), { profileUnknown: "ci" }, "the job is refused before it spends, never let through");
	assert.deepEqual([spawned.length, said.at(-1), logs], [2, "unresolvable", [["script_refused", { reason: "script-outside" }], ["script_refused", { reason: "script-outside" }]]]);
	assert.ok(!JSON.stringify(logs).includes(m.dir), "the log says why, never where");
});

const planner = (m, env) => {
	writeFileSync(join(m.dir, ".env"), env, { mode: 0o600 });
	return (key, value, { origin = "queue", op = value === null ? "env-unset" : "env-set" } = {}) => {
		const got = planEnvChange({ op, key, value, dir: m.dir, processEnv: {}, jobPaths: () => m.jobPaths, origin });
		return got.refusal ?? got.after ?? "unset";
	};
};

test("from another console: a script inside the machine's own folders, and nothing where it names none", () => {
	const m = machine();
	const bare = planner(m, "PI_ON_FAILURE=/opt/old.sh\n");
	assert.equal(bare("PI_ON_FAILURE", m.good), "key-local", "not set is as it was");
	assert.equal(bare("PI_ON_FAILURE", null), "key-local");
	assert.equal(bare("PI_ON_FAILURE", "/opt/any.sh", { origin: "child" }), "/opt/any.sh", "and its own console writes any path, as it did");
	const plan = planner(m, `PI_SCRIPT_ROOTS=${m.folder}\nPI_ON_FAILURE=${m.good}\n`);
	const outside = m.script("x.sh", { at: "elsewhere" });
	for (const origin of ["queue", "child"]) {
		assert.equal(plan("PI_WAIT_PROFILES", `ci:${m.good}`, { origin }), `ci:${m.good}`, origin);
		assert.equal(plan("PI_ON_FAILURE", outside, { origin }), "script-outside", origin);
		assert.equal(plan("PI_HEALTH_PROBES", `coverage:${m.good}`, { origin }), `coverage:${m.good}`, origin);
		assert.equal(plan("PI_HEALTH_PROBES", `coverage:${outside}`, { origin }), "script-outside", origin);
		assert.equal(plan("PI_WAIT_PROFILES", `ci:${m.good},jira:${outside}`, { origin }), "script-outside", "every check of the list");
	}
	assert.equal(plan("PI_ON_FAILURE", null), "unset");
	assert.equal(plan("PI_ON_FAILURE", "notify.sh"), "invalid-value");
	assert.equal(plan("PI_SCRIPT_ROOTS", m.dir), "key-local", "the folders themselves are this machine's alone");
	assert.equal(plan("PI_SCRIPT_ROOTS", null), "key-local");
	for (const key of ["PI_SECRET_PROFILES", "PI_SECRET_BUNDLES", "PI_RENEWABLE_PROFILES"]) assert.equal(plan(key, `x:${m.good}${key === "PI_SECRET_BUNDLES" ? ":dotenv" : ""}`), "key-local", `${key} keeps its own bound`);
});

test("on the machine itself, folders that leave out a script in use are refused, so that it is never silenced unseen", () => {
	const m = machine();
	const other = join(m.dir, "elsewhere");
	const plan = planner(m, `PI_ON_FAILURE=${m.good}\n`);
	assert.equal(plan("PI_SCRIPT_ROOTS", m.folder, { origin: "child" }), m.folder);
	assert.equal(plan("PI_SCRIPT_ROOTS", other, { origin: "child" }), "script-outside");
	assert.equal(plan("PI_SCRIPT_ROOTS", `${other}:${m.folder}`, { origin: "child" }), `${other}:${m.folder}`);
	assert.equal(planner(m, `PI_HEALTH_PROBES=coverage:${m.good}\n`)("PI_SCRIPT_ROOTS", other, { origin: "child" }), "script-outside", "a health probe is one too");
	assert.equal(planner(m, "PI_CONCURRENCY=3\n")("PI_SCRIPT_ROOTS", other, { origin: "child" }), other);
	assert.equal(envValueProblem("PI_SCRIPT_ROOTS", "scripts"), "invalid-value");
	assert.throws(() => loadConfig({ PI_SCRIPT_ROOTS: "scripts" }), /PI_SCRIPT_ROOTS/);
});

test("doctor: nothing without the folders; with them the fact, by an id a console knows, and each script in use that may not run", () => {
	const m = machine();
	const checks = (over = {}) => scriptDoctorChecks({ roots: [m.folder], jobPaths: m.jobPaths, ...over });
	assert.deepEqual(scriptDoctorChecks({ roots: [], onFailure: "/gone", jobPaths: null }), []);
	assert.deepEqual(checks({ onFailure: m.good }).map((c) => [c.ok, c.about]), [[true, "folders"]]);
	const bad = checks({ onFailure: "/gone.sh", waitProfiles: { ci: m.script("w.sh", { mode: 0o777 }), ok: m.good }, healthProbes: { coverage: "/gone.sh" } });
	assert.deepEqual(bad.map((c) => c.ok), [true, false, false, false]);
	assert.match(bad[1].label, /^The failure script \(PI_ON_FAILURE\) is not an executable file, so it is not run/);
	assert.match(bad[2].label, /^Wait check ci can be changed by another account, so every job that waits on it is refused before it spends/);
	assert.match(bad[3].label, /^Health probe coverage is not an executable file, so a target that names it is not known here/);
	// The jobs it turns away are counted before one is refused.
	const jobs = checks({ jobFolders: [m.dir, m.folder, join(m.dir, "elsewhere"), m.dir] });
	assert.match(jobs[1].label, /^2 folders that automations work in hold, or lie in, a folder PI_SCRIPT_ROOTS names, so every job there is refused/);
	assert.equal(checks({ jobFolders: [join(m.dir, "elsewhere")] }).length, 1);
	bad.push(jobs[1]);
	for (const c of bad.slice(1)) { assert.ok(c.fix.length > 0); assert.doesNotMatch(c.label, /\//, "a line that failed is published, so it holds no path"); }
});

test("the reasons travel the wire, four keys alone carry scripts, and the worker hands each runner the gate", () => {
	for (const reason of SCRIPT_REASONS) assert.ok(SETUP_REASONS.includes(reason), reason);
	assert.deepEqual(envKeyOf("PI_ON_FAILURE").scripts("/a.sh"), ["/a.sh"]);
	assert.deepEqual(envKeyOf("PI_ON_NEEDS_PERSON").scripts("/n.sh"), ["/n.sh"]);
	assert.deepEqual(envKeyOf("PI_WAIT_PROFILES").scripts("a:/a.sh,b:/b.sh"), ["/a.sh", "/b.sh"]);
	assert.deepEqual(envKeyOf("PI_HEALTH_PROBES").scripts("c:/c.sh"), ["/c.sh"]);
	assert.equal(envKeyOf("PI_SCRIPT_ROOTS").class, "local");
	assert.equal(envKeyOf("PI_SECRET_PROFILES").scripts, null);
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.equal([...start.matchAll(/realExecutablePath: scriptGate\(realExecutable\)/g)].length, 3);
	assert.match(start, /makeProbeRunner\(\{ probes: config\.healthProbes, realPath: scriptGate\(realProbePath\) \}\)/);
	assert.match(start, /makeScriptGate\(\{ roots: config\.scriptRoots, jobPaths: scriptPathsNow, probe, log \}\)/);
	assert.match(start, /bootCheck: \(next\) => loadConfigFn\(next\), jobPaths: scriptPathsNow,/);
});
