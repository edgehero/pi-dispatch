// Issue #1362 (DES-AGENT-LIMITS): a person may add a folder for runs from any console, and the machine it lies on refuses one that
// holds, or lies in, what it keeps for itself.
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { envChangeWidens, envKeyOf, envValueProblem } from "../src/env-registry.mjs";
import { planEnvChange } from "../src/host-env-ops.mjs";
import { ownPaths, RUN_ROOT_REASONS, runRootProblem } from "../src/run-roots.mjs";
import { SETUP_REASONS } from "../src/setup-contract.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

function machine(env = "PI_CONCURRENCY=3\n") {
	const top = realpathSync(tempDir("pd-roots-"));
	for (const d of ["home/.ssh", "home/work/site", "home/work/keys", "deploy", "store/jobs"]) mkdirSync(join(top, d), { recursive: true });
	writeFileSync(join(top, "home/work/keys/app.pem"), "x");
	writeFileSync(join(top, "deploy/.env"), env, { mode: 0o600 });
	const settings = { GITHUB_APP_PRIVATE_KEY_PATH: join(top, "home/work/keys/app.pem"), PI_SECRET_RESOLVER_ROOTS: join(top, "resolvers") };
	const own = ownPaths({ env: settings, dir: join(top, "deploy"), config: { jobsDir: join(top, "store/jobs"), model: "/not/a/path/key", logsDir: null }, home: join(top, "home") });
	const at = (p) => join(top, p);
	const plan = (value, over = {}) => { const got = planEnvChange({ op: value === null ? "env-unset" : "env-set", key: "PI_DISPATCH_RUN_ROOTS", value, dir: at("deploy"), processEnv: {}, ownPathsNow: () => own, ...over }); return got.refusal ?? { after: got.after, widens: got.widens }; };
	return { top, at, own, plan, judge: (p) => runRootProblem(at(p), { own }) };
}

test("a folder of work is taken; one that is not there, or a file, is not", () => {
	const m = machine();
	assert.equal(m.judge("home/work/site"), null);
	assert.equal(m.judge("home/gone"), "folder-missing");
	assert.equal(m.judge("home/work/keys/app.pem"), "folder-missing");
});

test("one that holds, or lies in, what the machine keeps for itself is refused, by what the folder is and not by its name", () => {
	const m = machine();
	for (const [p, why] of [["deploy", "the deployment"], ["home", "holds .ssh"], ["home/.ssh", "an account's keys"], ["home/work", "holds the App's key"], ["home/work/keys", "the key's own folder"], ["store", "holds the jobs folder"], ["store/jobs", "the jobs folder"], [".", "above all of it"]]) assert.equal(m.judge(p), "folder-own-files", why);
	mkdirSync(m.at("deploy/sub"));
	assert.equal(m.judge("deploy/sub"), "folder-own-files", "inside the deployment");
	symlinkSync(m.at("deploy"), m.at("home/work/site/link"));
	assert.equal(m.judge("home/work/site/link"), "folder-own-files", "a link to it");
	mkdirSync(m.at("resolvers"));
	assert.equal(m.judge("resolvers"), "folder-own-files", "where secrets are resolved");
	assert.equal(runRootProblem("/", { own: m.own }), "folder-own-files");
	// What the account and the machine run by themselves: a run there would edit what starts next.
	for (const at of ["home/.local/bin", "home/.nvm", "home/bin", "home/Library/LaunchAgents", "home/.dotfiles"]) { mkdirSync(m.at(at), { recursive: true }); assert.equal(runRootProblem(m.at(at), { own: m.own, home: m.at("home") }), "folder-own-files", at); }
	for (const at of [new URL("../src", import.meta.url).pathname, dirname(process.execPath), "/usr", "/etc"]) assert.equal(runRootProblem(at, { own: m.own }), "folder-own-files", at);
	// Where the worker finds programs is the machine's; a node of one's own in ~/bin or /opt/bin claims no more than its folder and library.
	mkdirSync(m.at("home/go/bin"), { recursive: true }); mkdirSync(m.at("opt/bin"), { recursive: true }); mkdirSync(m.at("opt/site"));
	const own = ownPaths({ env: { PATH: `${m.at("home/go/bin")}:${m.at("home/work/site/node_modules/.bin")}:rel` }, dir: m.at("deploy"), home: m.at("home"), execPath: m.at("opt/bin/node") });
	assert.deepEqual(["home/go/bin", "opt/bin", "opt", "opt/site", "home/work/site"].map((at) => runRootProblem(m.at(at), { own, home: m.at("home") })), ["folder-own-files", "folder-own-files", "folder-own-files", null, null]);
	assert.equal(runRootProblem(m.at("home/work/site"), { own: [m.at("home/work/site/later/on/.env")] }), "folder-own-files", "one that will be made in it");
});

test("the save, from any console: only a folder the change adds is judged, and a longer list is a widening", () => {
	const m = machine();
	const site = m.at("home/work/site");
	assert.deepEqual(m.plan(site), { after: site, widens: true });
	assert.equal(m.plan(m.at("deploy")), "folder-own-files");
	assert.equal(m.plan(m.at("deploy"), { origin: "child" }), "folder-own-files", "on its own console too");
	assert.equal(m.plan(`${site}:${m.at("gone")}`), "folder-missing");
	assert.equal(m.plan("site"), "invalid-value");
	assert.equal(m.plan(site, { ownPathsNow: () => { throw new Error("the settings do not load"); } }), "folder-own-files", "what cannot be said is no all-clear");
	const old = machine();
	writeFileSync(old.at("deploy/.env"), `PI_DISPATCH_RUN_ROOTS=${old.at("deploy")}:${old.at("home/work/site")}\n`, { mode: 0o600 });
	assert.deepEqual(old.plan(old.at("deploy")), { after: old.at("deploy"), widens: false }, "another one is taken away, and what was there is left as it was");
	assert.deepEqual(old.plan(null), { after: null, widens: false });
});

test("the three limits are a person's from any console, each widening said, and the reasons travel the wire", () => {
	for (const key of ["PI_DISPATCH_RUN_ROOTS", "PI_DISPATCH_RUN_PER_HOUR", "PI_DISPATCH_AGENT_WRITES"]) assert.equal(envKeyOf(key).class, "remote", key);
	assert.equal(envKeyOf("PI_DISPATCH_AGENT_WRITES").input, "switch");
	assert.equal(envValueProblem("PI_DISPATCH_AGENT_WRITES", "true"), "invalid-value");
	const widens = (key, before, after) => envChangeWidens(key, before, after);
	assert.deepEqual([widens("PI_DISPATCH_AGENT_WRITES", null, "1"), widens("PI_DISPATCH_AGENT_WRITES", "0", "1"), widens("PI_DISPATCH_AGENT_WRITES", "1", "0"), widens("PI_DISPATCH_AGENT_WRITES", "1", null)], [true, true, false, false]);
	assert.deepEqual([widens("PI_DISPATCH_RUN_PER_HOUR", null, "4"), widens("PI_DISPATCH_RUN_PER_HOUR", "6", "2"), widens("PI_DISPATCH_RUN_PER_HOUR", "2", null)], [true, false, true]);
	assert.deepEqual([widens("PI_DISPATCH_RUN_ROOTS", "/a", "/a:/b"), widens("PI_DISPATCH_RUN_ROOTS", "/a:/b", "/b"), widens("PI_DISPATCH_RUN_ROOTS", null, "/a")], [true, false, true]);
	for (const reason of RUN_ROOT_REASONS) assert.ok(SETUP_REASONS.includes(reason), reason);
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /ownPathsNow: \(\) => ownPaths\(\{ env, dir: deployDir, config \}\)/);
});
