import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { EventEmitter } from "node:events";
import { runDoctor } from "./helpers/doctor.mjs";
import { machineNeedChecks, machineWaitChecks, readMachineWaits, venueServedElsewhere } from "../src/machine-needs-doctor.mjs";
import { jobNeeds } from "../src/capabilities.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

/** A child process that says nothing and ends well: what each command answers is another test's. */
const quietSpawn = () => {
	const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), stdin: { write() {}, end() {}, on() {} }, kill() {} });
	setImmediate(() => { child.emit("exit", 0, null); child.emit("close", 0, null); });
	return child;
};

// Issue #1321: doctor's lines for the triggers that ask a venue or a label of a host: a warning for one no live host can run, and
// never one a host that was not read, or a release that says no venue, might run.

const row = (name, caps, more = {}) => ({ name, caps, staleMs: 1_000, routes: "true", ...more });
const ask = (label, run, more = {}) => ({ label, backend: run.backend, requires: run.requires, own: null, needs: jobNeeds(run), served: true, ...more });
const TWO = [row("build1", "b:local,l:arch:arm64"), row("build2", "b:local,b:podman,l:arch:amd64,l:gpu")];

test("a trigger no live host can run is one warning that names the need, the hosts and the reason its jobs get", () => {
	const [label, venue, none] = machineNeedChecks({ hosts: TWO, selfName: "build1", asks: [ask('"Bench"', { requires: ["tpu", "gpu"] }), ask('"Boxed"', { backend: "openshell" }), ask('"Fine"', { backend: "podman", requires: ["gpu"] })] });
	assert.equal(none, undefined, "one a live host can run says nothing");
	assert.equal(label.warn, true);
	assert.equal(label.label, 'no live host can run "Bench": it asks for the label gpu and the label tpu, and none of build1, build2 has them all, so its jobs are refused before they spend anything (host-requirement-unmet)');
	assert.match(label.fix, /`hostLabels`/);
	assert.equal(venue.label, 'no live host can run "Boxed": it asks for the venue openshell, and none of build1, build2 has it, so its jobs are refused before they spend anything (backend-unblessed)');
	assert.match(venue.fix, /PI_BACKENDS/);
	// Each half on one host, and both on none: no host can run it, and which reason a job gets goes by the host that takes it.
	const [split] = machineNeedChecks({ hosts: [row("a", "b:podman"), row("b", "b:local,l:gpu")], asks: [ask("x", { backend: "podman", requires: ["gpu"] })] });
	assert.match(split.label, /\(backend-unblessed or host-requirement-unmet\)$/);
	assert.match(split.fix, /^add the venue to PI_BACKENDS .*; or give a host the label .* on that trigger, so that one host has them all\./);
});

test("a secret on one host and the label on another is one warning, and a profile no host has is its own line's", () => {
	const run = { requires: ["gpu"], secretsProfile: "prod", secrets: { A: "ref" } };
	const [split, ...more] = machineNeedChecks({ hosts: [row("a", "b:local,s:prod"), row("b", "b:local,l:gpu")], asks: [ask('"Bench"', run)] });
	assert.deepEqual(more, []);
	assert.equal(split.warn, true);
	assert.equal(split.label, 'no live host can run "Bench": it asks for the label gpu and the secret profile prod, and none of a, b has them all, so its jobs are refused before they spend anything');
	assert.match(split.fix, /^give one host all of them/);
	const said = (hosts, more = {}) => machineNeedChecks({ hosts, asks: [ask("x", run, more)] }).length;
	assert.equal(said([row("a", "b:local,s:prod,l:gpu"), row("b", "b:local")]), 0, "one has both");
	assert.equal(said([row("a", "b:local"), row("b", "b:local,l:gpu")]), 0, "no host has the profile");
	assert.equal(said([row("a", "b:local,s:prod"), row("b", "b:local,l:gpu")], { own: "b" }), 0, "a schedule's own host is judged by its own lines");
});

test("the follow-ups that wait for a machine that is gone are counted off the items whose looks are due, one warning a machine", async () => {
	const fact = (followUp) => JSON.stringify({ followUp });
	const away = (machine) => fact({ word: "held", why: "machine-away", cause: "checks", try: 1, of: 3, machine });
	const facts = { "work:f:github:acme/web#1": away("mini2"), "work:f:github:acme/web#2": away("mini2"), "work:f:forgejo:acme/web#3": away("mini3"), "work:f:github:acme/web#4": fact({ word: "held", why: "busy", machine: "mini4" }), "work:f:github:acme/web#5": "{" };
	const due = { "work:due:github": ["web github:acme/web#1", "- github:acme/web#2", "web github:acme/web#4", "web github:acme/web#5", "web github:acme/web#6"], "work:due:forgejo": ["- forgejo:acme/web#3"] };
	const client = { zrange: async (key) => due[key] ?? [], mget: async (...keys) => keys.map((key) => facts[key] ?? null) };
	const waits = await readMachineWaits(client);
	assert.deepEqual(waits, { mini2: 2, mini3: 1 });
	assert.deepEqual(await readMachineWaits({ zrange: async () => [], mget: async () => assert.fail("nothing to read") }), {});
	const checks = machineWaitChecks({ waits, hosts: [row("mini3", "")] });
	assert.deepEqual(checks.map((c) => [c.warn, c.label]), [[true, "2 follow-ups wait for mini2, which is not running, and go to no other machine"]]);
	assert.match(checks[0].fix, /given up after an hour, and its task then asks a person/);
	assert.deepEqual(machineWaitChecks({ waits, hosts: [], whole: false }), [], "a host that was not read may be running");
	assert.deepEqual(machineWaitChecks({ waits: null, hosts: [] }), []);
});

test("the reason and what to do name what is lacking: a venue nobody runs is the venue's, whatever labels are held", () => {
	const check = (hosts, run) => machineNeedChecks({ hosts, asks: [ask("x", run)] })[0];
	const venue = check([row("a", "b:local,l:gpu"), row("b", "b:local")], { backend: "podman", requires: ["gpu"] });
	assert.match(venue.label, /\(backend-unblessed\)$/, "each host's pickup judges the venue first");
	assert.match(venue.fix, /^add the venue to PI_BACKENDS/);
	assert.doesNotMatch(venue.fix, /give a host the label/, "gpu is held");
	const label = check([row("a", "b:podman"), row("b", "b:podman")], { backend: "podman", requires: ["gpu"] });
	assert.match(label.label, /\(host-requirement-unmet\)$/);
	assert.match(label.fix, /^give a host the label/);
	assert.doesNotMatch(label.fix, /PI_BACKENDS/, "podman is run");
	const both = check([row("a", "b:local")], { backend: "podman", requires: ["gpu"] });
	assert.match(both.label, /\(backend-unblessed\)$/);
	assert.match(both.fix, /^add the venue .*; and give a host the label/);
});

test("nothing is said to be impossible where a host was not read, none is live, or a release says no venue", () => {
	const asks = [ask("x", { requires: ["tpu"] })];
	assert.deepEqual(machineNeedChecks({ hosts: TWO, whole: false, asks }), [], "a registry read in part");
	assert.deepEqual(machineNeedChecks({ hosts: [], asks }), []);
	assert.deepEqual(machineNeedChecks({ hosts: [row("old", "s:work"), row("new", "b:local")], asks: [ask("x", { backend: "podman" })] }), [], "an older release may run it");
	assert.equal(machineNeedChecks({ hosts: [row("old", "s:work"), row("new", "b:local")], asks }).length, 1, "a label it certainly has not");
	assert.deepEqual(machineNeedChecks({ hosts: TWO, asks: [] }), []);
});

test("a job that runs on one host asks that host alone, and this host's own venue is not said twice", () => {
	const own = (run) => [ask('cron "nightly"', run, { own: "build1" })];
	const [bad] = machineNeedChecks({ hosts: TWO, selfName: "build2", asks: own({ requires: ["gpu"] }) });
	assert.match(bad.label, /it asks for the label gpu, and build1, the host its jobs run on, has not that/);
	assert.equal(machineNeedChecks({ hosts: TWO, selfName: "build2", asks: own({ backend: "podman" }) }).length, 1);
	assert.deepEqual(machineNeedChecks({ hosts: TWO, selfName: "build1", asks: own({ backend: "podman" }) }), [], "the PI_BACKENDS line says it");
});

test("a venue only this host lacks is served elsewhere only where the routing rule sends every such job past it", () => {
	const asks = [ask("x", { backend: "podman" })];
	assert.deepEqual(venueServedElsewhere({ hosts: TWO, selfName: "build1", asks }), ["build2"]);
	assert.deepEqual(venueServedElsewhere({ hosts: TWO, selfName: "build2", asks }), [], "this host is the one");
	assert.deepEqual(venueServedElsewhere({ hosts: TWO, whole: false, selfName: "build1", asks }), []);
	assert.deepEqual(venueServedElsewhere({ hosts: [...TWO, row("old", "")], selfName: "build1", asks }), [], "an older worker takes any of them off the shared queue");
	assert.deepEqual(venueServedElsewhere({ hosts: [TWO[0], { ...TWO[1], routes: "false" }], selfName: "build1", asks }), [], "the other declared no name");
	assert.deepEqual(venueServedElsewhere({ hosts: TWO, selfName: "build1", asks: [...asks, ask("y", { backend: "podman" }, { own: "build1" })] }), [], "a schedule of this host's stays here");
});

test("doctor says both: a label nobody has is a warning, and a venue another host runs is no failure", async () => {
	const dir = tempDir("pd-1321-doctor-");
	const file = join(dir, "triggers.json");
	const lines = async (run, hosts, more = {}) => {
		writeFileSync(file, JSON.stringify({ version: run.requires ? 24 : 1, triggers: [{ on: { type: "label", any: ["pi:x"] }, run: { kind: "github", flow: "fix", ...run } }] }));
		const out = [];
		const code = await runDoctor(
			{ PI_PROVIDER: "anthropic", ANTHROPIC_API_KEY: "sk-x", PI_EGRESS: "0", PI_WORKER_NAME: "build1", PI_TRIGGERS_FILE: file, GITHUB_TOKEN: "t" },
			{ out: (s) => out.push(s), cwd: tmpdir(), spawn: quietSpawn, readHosts: async () => ({ hosts, ...more }), fileExists: () => true, nodeVersion: "22.19.0", agentDir: join(dir, "none") },
		);
		return { code, text: out.join("") };
	};
	const nobody = await lines({ requires: ["tpu"] }, TWO);
	assert.match(nobody.text, /⚠ no live host can run .*it asks for the label tpu, and none of build1, build2 has it/);
	assert.doesNotMatch((await lines({ requires: ["gpu"] }, TWO)).text, /no live host can run/);
	const routed = await lines({ backend: "podman" }, TWO);
	assert.match(routed.text, /✓ run\.backend "podman" is not in this host's PI_BACKENDS \(local\); the jobs of .* go to build2, which runs it, once the receiver and the console run this release too: an earlier one, which doctor cannot see, still queues them for any host, and this one refuses its share \(backend-unblessed\)/);
	assert.match((await lines({ backend: "podman" }, [TWO[0]])).text, /✗ run\.backend "podman" is not in this host's PI_BACKENDS/);
	assert.doesNotMatch((await lines({}, TWO)).text, /no live host|PI_BACKENDS \(local\)/, "a trigger that asks nothing");
	assert.match((await lines({}, TWO, { machineWaits: { gone: 1, build2: 1 } })).text, /⚠ 1 follow-up waits for gone, which is not running, and goes to no other machine/);
	assert.doesNotMatch((await lines({}, TWO, { machineWaits: { build2: 1 } })).text, /follow-up waits for/);
});
