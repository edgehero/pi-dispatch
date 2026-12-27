import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runEgress } from "../src/egress-cli.mjs";
import { renderEndpointsInclude } from "../src/model-endpoints.mjs";
import { runModelRelay } from "../src/model-relay-cli.mjs";
import { newRelayId } from "../src/model-relay-contract.mjs";
import { modelRelayChecks, relayKeyNames } from "../src/model-relay-doctor.mjs";
import { makeRelayFolders, noteRelayAgreement, relayInstalled, relayProven, relayRulePort, setRelayInstalled, setRelayProven, writeRelayGrant } from "../src/model-relay-files.mjs";
import { SERVICE_FS, applyRelayRule, installedUnitPaths, runService, modelRelayOffer, runServiceCommand } from "../src/service.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

const RULE = [
	"# the model relay on this machine",
	"acl pdr_host dstdomain -n host.docker.internal host.containers.internal",
	"acl pdr_port port 7791",
	"acl pdr_local dst ",
	"http_access deny CONNECT pdr_host pdr_port pdr_local",
	"http_access allow CONNECT pdr_host pdr_port",
];

/** `runService` in a real, empty deployment folder: `answer(cmd, args)` is an exit code. */
function machine({ platform = "linux", dotenv = "", answer = () => 0 } = {}) {
	const cwd = tempDir("pd-relay-svc-");
	const home = tempDir("pd-relay-home-");
	if (dotenv !== null) writeFileSync(join(cwd, ".env"), dotenv);
	const ran = [];
	const said = [];
	const rules = [];
	const spawn = (cmd, args) => {
		ran.push([cmd, ...args].join(" "));
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stderr = new EventEmitter();
		child.stdin = Object.assign(new EventEmitter(), { end() {}, write() {} });
		child.kill = () => {};
		queueMicrotask(() => child.emit("close", answer(cmd, args)));
		return child;
	};
	const deps = {
		env: { XDG_RUNTIME_DIR: "/run/user/501" }, platform, euid: 501, cwd, home, user: "tester", execPath: "/n/node", spawn, findBin: () => null,
		out: (text) => said.push(text), err: (text) => said.push(text), relayRule: async (ctx, installed) => { rules.push(installed); setRelayInstalled(cwd, installed); return 0; },
	};
	const unit = join(home, ".config/systemd/user/pi-dispatch-relay.service");
	return { cwd, home, unit, ran, rules, deps, text: () => said.join(""), run: (argv, more = {}) => runService(argv, { ...deps, ...more }), command: (argv, more = {}) => runServiceCommand(argv, { ...deps, ...more }) };
}

test("the relay's unit runs the worker's own CLI and is handed no secret, on every platform", async () => {
	const linux = machine();
	assert.equal(await linux.run(["render", "--relay"]), 0);
	assert.match(linux.text(), /^ExecStart=\/n\/node \S+\/worker\/src\/cli\.mjs relay$/m);
	assert.ok(linux.text().includes(`WorkingDirectory=${linux.cwd}`));
	assert.doesNotMatch(linux.text(), /^EnvironmentFile=/m);
	assert.match(linux.text(), /^Environment=PI_SERVICE_MANAGED=1$/m);
	assert.match(linux.text(), /^WantedBy=default\.target$/m);
	assert.doesNotMatch(linux.text(), /^User=/m);
	const mac = machine({ platform: "darwin" });
	assert.equal(await mac.run(["render", "--relay"]), 0);
	assert.ok(mac.text().includes("<string>com.pi-dispatch.relay</string>") && mac.text().includes("<string>relay</string>") && mac.text().includes("/logs/relay.err.log"));
	assert.match(mac.text(), /<key>PI_WRAPPER_NO_DOTENV<\/key>\s*<string>1<\/string>/);
	assert.match(mac.text(), /<key>PI_SERVICE_MANAGED<\/key>\s*<string>1<\/string>/);
	const windows = machine({ platform: "win32" });
	assert.equal(await windows.run(["render", "--relay"]), 0);
	assert.match(windows.text(), /nssm set pi-dispatch-relay AppEnvironmentExtra PI_WRAPPER_NO_DOTENV=1 PI_SERVICE_MANAGED=1/);
	for (const m of [linux, mac, windows]) assert.deepEqual([m.ran, m.rules], [[], []], "render changes nothing");
	assert.deepEqual(installedUnitPaths("linux", "/h").filter((u) => u.which === "relay").map((u) => u.path), ["/h/.config/systemd/user/pi-dispatch-relay.service", "/etc/systemd/system/pi-dispatch-relay.service"]);
});

test("installing it writes the unit, starts it and then opens the proxy; a machine where it would hold nothing refuses and writes nothing", async () => {
	const m = machine();
	assert.equal(await m.run(["install", "--relay"]), 0, m.text());
	assert.ok(existsSync(m.unit));
	assert.deepEqual([m.ran, m.rules], [["systemctl --user daemon-reload", "systemctl --user enable --now pi-dispatch-relay.service"], [true]]);
	const failed = machine({ answer: (cmd, args) => (args.includes("enable") ? 1 : 0) });
	assert.notEqual(await failed.run(["install", "--relay"]), 0);
	assert.deepEqual(failed.rules, [], "a relay that did not start opens nothing");
	for (const [dotenv, why] of [["PI_MODEL_RELAY=off\n", /PI_MODEL_RELAY=off/], ["PI_EGRESS=0\n", /egress policy is off/], ["PI_BACKENDS=openshell\n", /Docker and Podman/], ["PI_MODEL_RELAY=on\n", /must be one of/], ["PI_MODEL_RELAY_PORT=80\n", /1024 to 65535/]]) {
		const no = machine({ dotenv });
		assert.equal(await no.run(["install", "--relay"]), 1, dotenv);
		assert.match(no.text(), why);
		assert.deepEqual([no.ran, no.rules, existsSync(no.unit)], [[], [], false], dotenv);
	}
	for (const [argv, why] of [[["render", "--relay", "--console"], /mutually exclusive/], [["restart", "--relay", "--drain"], /--drain applies to the worker alone/], [["install", "--relay", "--env-setup", "/x.sh"], /given no secret/]]) {
		const no = machine();
		assert.equal(await no.run(argv), 1);
		assert.match(no.text(), why);
	}
});

test("uninstalling waits for the jobs that use it, unless forced", async () => {
	const m = machine();
	await m.run(["install", "--relay"]);
	const token = writeRelayGrant(makeRelayFolders(m.cwd), { id: newRelayId(), job: "a", expiresAt: Date.now() + 60_000, providers: { anthropic: { key: "sk-ant-real-key", models: null } } });
	assert.match(token, /^pdr_/);
	assert.equal(await m.run(["uninstall", "--relay"]), 1);
	assert.match(m.text(), /1 running job uses the model relay/);
	assert.ok(existsSync(m.unit));
	assert.equal(await m.run(["uninstall", "--relay", "--force"]), 0);
	assert.deepEqual([existsSync(m.unit), m.rules], [false, [true, false]]);
});

test("the worker's install brings its relay, once, and its uninstall takes it along", async () => {
	const m = machine();
	assert.equal(await m.command(["install"]), 0, m.text());
	assert.ok(existsSync(m.unit) && existsSync(m.unit.replace("dispatch-relay", "dispatch-worker")));
	assert.deepEqual(m.rules, [true]);
	assert.equal(await m.command(["install"]), 1, "the worker is there already");
	assert.deepEqual(m.rules, [true]);
	assert.equal(await m.command(["install", "--force"]), 0, m.text());
	assert.deepEqual(m.rules, [true, true], "and is replaced with it");
	assert.equal(await m.command(["uninstall"]), 0, m.text());
	assert.deepEqual([existsSync(m.unit), m.rules.at(-1)], [false, false]);
	for (const dotenv of ["PI_MODEL_RELAY=off\n", "PI_EGRESS=0\n"]) {
		const no = machine({ dotenv });
		assert.equal(await no.command(["install"]), 0, no.text());
		assert.deepEqual([existsSync(no.unit), no.rules], [false, []], dotenv);
	}
	for (const argv of [["render"], ["status"], ["install", "--receiver"], ["install", "--system"]]) {
		const other = machine();
		await other.command(argv, { resolveReceiver: () => "/r/start.mjs", tmp: other.home });
		assert.deepEqual(other.rules, [], argv.join(" "));
	}
	const system = machine();
	assert.equal(await system.command(["install", "--system"], { tmp: system.home }), 0, system.text());
	assert.match(system.text(), /The model relay is a service of its own.*\n {2}pi-dispatch service install --system --relay\n$/s);
	const broken = machine({ answer: (cmd, args) => (args.includes("pi-dispatch-relay.service") ? 1 : 0) });
	assert.equal(await broken.command(["install"]), 0, "the worker runs all the same");
	assert.match(broken.text(), /its model relay is not: see above\. Until it is, jobs hold the model key themselves/);
});

test("up offers the relay where it fits and is not there yet, and says whether the worker is a service", () => {
	const offer = (dotenv, then = () => {}) => {
		const m = machine({ dotenv });
		then(m);
		return modelRelayOffer({ env: {}, platform: "linux", home: m.home, deployDir: m.cwd, fs: { ...SERVICE_FS, existsSync: (path) => path.startsWith(m.home) && existsSync(path) } });
	};
	assert.deepEqual(offer(""), { fits: true, worker: false });
	assert.deepEqual(offer("PI_BACKENDS=local,openshell\n"), { fits: true, worker: false });
	for (const no of ["PI_MODEL_RELAY=off\n", "PI_EGRESS=0\n", "PI_BACKENDS=openshell\n"]) assert.deepEqual(offer(no), { fits: false, worker: false }, no);
	assert.deepEqual(offer("", (m) => setRelayInstalled(m.cwd, true)), { fits: false, worker: false });
	assert.deepEqual(offer("", (m) => { mkdirSync(dirname(m.unit), { recursive: true }); writeFileSync(m.unit.replace("dispatch-relay", "dispatch-worker"), ""); }), { fits: true, worker: true });
});

test("a system unit is the person's own sudo: the first run prints how and marks nothing, the second one opens the proxy", async () => {
	const m = machine();
	assert.equal(await m.run(["install", "--relay", "--system"], { tmp: m.home }), 0, m.text());
	assert.deepEqual([m.rules, relayInstalled(m.cwd), m.ran], [[], false, []], "a relay that was only printed holds nothing up");
	assert.match(m.text(), /sudo systemctl enable --now pi-dispatch-relay\.service\n {2}pi-dispatch service install --system --relay\n/);
	const there = { ...SERVICE_FS, existsSync: (path) => path === "/etc/systemd/system/pi-dispatch-relay.service" || existsSync(path) };
	assert.equal(await m.run(["install", "--relay", "--system"], { tmp: m.home, fs: there }), 0, m.text());
	assert.deepEqual([m.rules, m.ran], [[true], []]);
	const printed = m.text().length;
	assert.equal(await m.run(["install", "--relay", "--system", "--force"], { tmp: m.home, fs: there }), 0);
	assert.match(m.text().slice(printed), /sudo systemctl enable --now pi-dispatch-relay\.service/, "--force prints the commands again");
	assert.deepEqual(m.rules, [true]);
	const off = machine({ dotenv: "PI_MODEL_RELAY=off\n" });
	assert.equal(await off.command(["install", "--system"], { tmp: off.home }), 0, off.text());
	assert.doesNotMatch(off.text(), /model relay is a service/);
	const never = machine();
	assert.equal(await never.run(["uninstall", "--relay"]), 1);
	assert.deepEqual(never.rules, [], "what was never set up has no rule to take out");
	const gone = machine();
	setRelayInstalled(gone.cwd, true);
	const worker = { ...SERVICE_FS, existsSync: (path) => path === "/etc/systemd/system/pi-dispatch-worker.service" || existsSync(path) };
	assert.equal(await gone.command(["uninstall", "--system"], { tmp: gone.home, fs: worker }), 1, "it prints the sudo commands and ran none");
	assert.match(gone.text(), /still set up.*pi-dispatch service uninstall --system --relay/s);
	assert.equal(await gone.run(["uninstall", "--relay", "--system"], { tmp: gone.home, fs: there }), 1);
	assert.match(gone.text(), /sudo systemctl disable --now pi-dispatch-relay\.service/);
	assert.deepEqual([gone.rules, relayInstalled(gone.cwd)], [[false], false], "no job waits for a relay a person took away");
	const stuck = machine({ answer: () => 1 });
	setRelayInstalled(stuck.cwd, true);
	mkdirSync(dirname(stuck.unit), { recursive: true });
	writeFileSync(stuck.unit, readFileSync(m.home + "/pi-dispatch-relay.service", "utf8"));
	assert.deepEqual([await stuck.run(["uninstall", "--relay"]), existsSync(stuck.unit), relayInstalled(stuck.cwd)], [1, true, true], "a unit that is still there keeps its mark");
	assert.deepEqual(stuck.rules, []);
});

test("the proxy's rule: written and loaded when the relay comes, taken out with it, and what cannot be done is said", async () => {
	const m = machine();
	const include = join(m.cwd, "model-endpoints.conf");
	writeFileSync(include, renderEndpointsInclude([]));
	const real = (installed, env = {}, more = {}) => applyRelayRule({ ...m.deps, deployDir: m.cwd }, installed, env, more);
	setRelayProven(m.cwd, true);
	assert.equal(await real(true), 0, m.text());
	const lines = readFileSync(include, "utf8").split("\n");
	for (const line of RULE) assert.ok(lines.some((l) => l.startsWith(line)), line);
	assert.ok(lines.filter((l) => l.startsWith("http_access allow")).length === 1);
	assert.deepEqual(m.ran, ["docker exec pi-dispatch-egress-proxy squid -k reconfigure"]);
	assert.deepEqual([relayInstalled(m.cwd), relayProven(m.cwd)], [true, true]);
	assert.equal(await real(false), 0);
	assert.equal(readFileSync(include, "utf8"), renderEndpointsInclude([]), "byte for byte as before the relay");
	assert.deepEqual([relayInstalled(m.cwd), relayProven(m.cwd)], [false, false], "no job waits for a relay its owner took away");
	assert.equal(await real(false, { PI_MODEL_RELAY: "count" }), 0);
	assert.match(m.text(), /PI_MODEL_RELAY=count is still in \.env, so jobs wait/);
	assert.equal(await real(true, {}, { render: async () => 1 }), 1);
	assert.match(m.text(), /was not written, so no job reaches the relay yet/);
	const down = machine({ answer: () => 1 });
	writeFileSync(join(down.cwd, "model-endpoints.conf"), renderEndpointsInclude([]));
	assert.equal(await applyRelayRule({ ...down.deps, deployDir: down.cwd }, true, {}), 0);
	assert.match(down.text(), /did not reload .* reads the rule when it starts/);
});

test("the port opens only where a relay is meant to be, and only that port", async () => {
	const cwd = tempDir("pd-relay-rule-");
	const port = (env) => relayRulePort(cwd, env);
	assert.deepEqual([{}, { PI_MODEL_RELAY: "auto" }, { PI_MODEL_RELAY: "off" }, { PI_MODEL_RELAY: "count" }, { PI_MODEL_RELAY: "enforce", PI_MODEL_RELAY_PORT: "9000" }].map(port), [null, null, null, 7791, 9000]);
	setRelayInstalled(cwd, true);
	assert.deepEqual([{}, { PI_MODEL_RELAY_PORT: "9000" }, { PI_MODEL_RELAY: "off" }].map(port), [7791, 9000, null]);
	assert.throws(() => port({ PI_MODEL_RELAY: "yes" }), /must be one of/);
	const endpoint = [{ id: "host", host: "gpu.lan", port: 8000 }];
	assert.ok(renderEndpointsInclude(endpoint, { relayPort: 7791 }).startsWith(renderEndpointsInclude(endpoint)), "the declared ones keep their lines");
	for (const bad of [0, 70000, "7791", 1.5]) assert.throws(() => renderEndpointsInclude([], { relayPort: bad }), /bad relay port/);
	writeFileSync(join(cwd, ".env"), "PI_MODEL_RELAY=sometimes\n");
	const said = [];
	assert.equal(await runEgress(["render"], { env: {}, cwd, platform: "linux", out: () => {}, err: (text) => said.push(text) }), 1);
	assert.match(said.join(""), /PI_MODEL_RELAY must be one of/);
	assert.ok(!existsSync(join(cwd, "model-endpoints.conf")), "a setting nobody can read writes no rule");
});

test("once an upgrade has replaced its files it stops with 75, at a moment without calls, and only under a service manager", { timeout: 20_000 }, async () => {
	let onDisk = "1.0.0";
	let busy = true;
	const events = [];
	const create = () => ({ server: Object.assign(new EventEmitter(), { listen: (port, address, ready) => ready(), address: () => ({ port: 1 }) }), busy: () => busy, close: async () => events.push("closed") });
	const start = (env, signals = new EventEmitter()) => runModelRelay([], { env, cwd: tempDir("pd-relay-up-"), signals, create, version: () => onDisk, checkMs: 5, out: (text) => events.push(JSON.parse(text).event) });
	const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
	const running = start({ PI_SERVICE_MANAGED: "1" });
	await pause(30);
	onDisk = null;
	await pause(30);
	onDisk = "1.1.0";
	await pause(30);
	assert.deepEqual(events, ["model_relay_ready"], "npm half way, and then a call under way");
	busy = false;
	assert.equal(await running, 75);
	assert.deepEqual(events, ["model_relay_ready", "closed", "model_relay_stopped"]);
	const signals = new EventEmitter();
	onDisk = "1.0.0";
	const byHand = start({}, signals);
	await pause(10);
	onDisk = "1.1.0";
	await pause(30);
	signals.emit("SIGTERM");
	assert.equal(await byHand, 0);
});

test("doctor says whether jobs reach it, what a relay that is away means here, and whose key stays out of the job", async () => {
	const cwd = tempDir("pd-relay-doc-");
	const check = (more = {}) => modelRelayChecks({ env: {}, cwd, armed: true, bins: [{ bin: "docker" }], proxy: "p", provider: "anthropic", model: "claude-opus-5-6", keys: { ANTHROPIC_API_KEY: "sk-ant-api-real", OPENAI_API_KEY: "sk-real-openai" }, spawnFn: () => assert.fail("not asked"), ask: async () => ({ up: true }), ...more });
	const words = (rows) => rows.map((row) => [row.ok, row.warn === true, row.label]);
	assert.deepEqual(words(await check({ ask: () => assert.fail("not asked") })), [[false, true, "Model relay: not set up, so every job holds its model key itself"]]);
	assert.deepEqual(words(await check({ env: { PI_MODEL_RELAY: "off" } })), [[true, false, "Model relay: off here (PI_MODEL_RELAY=off), so every job holds its model key itself"]]);
	assert.deepEqual([await check({ armed: false }), await check({ bins: [] })], [[], []]);
	assert.match((await check({ env: { PI_MODEL_RELAY: "yes" } }))[0].label, /the worker does not start/);
	setRelayInstalled(cwd, true);
	assert.deepEqual(words(await check()).slice(0, 2), [[true, false, "Model relay: jobs reach it (port 7791)"], [true, false, "Model relay: the key stays out of the job for anthropic, openai"]]);
	const kept = await check({ provider: "google", model: "gemini-3-pro", keys: { ANTHROPIC_API_KEY: "sk-ant-oat01-a-sign-in", OPENAI_API_KEY: "sk-real-openai" }, subscriptions: ["openai"] });
	assert.equal(kept.at(-1).label, "Model relay: these keep their login in the job: google (the relay does not serve this provider yet), anthropic (its key is a sign-in token, which works in another way), openai (a subscription is signed in inside the job)");
	const away = async (why, env = {}) => (await check({ env, ask: async () => ({ up: false, why }) }))[0];
	assert.deepEqual([(await away("down")).warn, /Until it answers once, jobs hold their model key/.test((await away("down")).label)], [true, true]);
	assert.deepEqual([(await away("down", { PI_MODEL_RELAY: "count" })).warn, /Jobs wait for it/.test((await away("down", { PI_MODEL_RELAY: "count" })).label)], [false, true]);
	const image = async (knows) => words(await check({ imageKnows: async () => (knows === null ? null : { image: "my-job:1", knows }) })).filter(([, , label]) => /job image/.test(label));
	assert.deepEqual([await image(null), await image(true)], [[], []]);
	assert.deepEqual(words(await check({ provider: "google", model: "gemini-3-pro", keys: {}, imageKnows: async () => ({ image: "my-job:1", knows: false }) })).filter(([ok]) => !ok), [], "where no key would go there, no job is refused");
	assert.deepEqual(await image(false), [[false, false, "Model relay: the job image my-job:1 is from before it, so each job whose key would go to the relay is refused"]]);
	setRelayProven(cwd, true);
	for (const why of ["rules", "down", "other", "unread"]) {
		const row = await away(why);
		assert.ok(row.ok === false && row.warn === false && row.fix.length > 20 && !row.label.includes("undefined"), why);
	}
	const all = JSON.stringify(await check());
	assert.ok(!all.includes("sk-"), "never a key");
	assert.deepEqual(["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "OPENROUTER_API_KEY", "MY_TOOL"].filter((name) => !relayKeyNames({ PI_FORWARD_ENV: "MY_TOOL, X" }).includes(name)), []);
	// How the two counts compare, said wherever a key goes through the relay.
	const last = async (more) => words(await check(more)).slice(2);
	const run = { calls: 9, meterCalls: 10, costMicros: 120_000, meterMicros: 100_000 };
	const note = (agrees, times = 1) => { for (let i = 0; i < times; i += 1) noteRelayAgreement(cwd, { agrees, relay: run, wanted: 50, at: "2026-12-27T01:02:03.000Z" }); };
	assert.deepEqual(await last(), [[true, false, "Model relay: it counts beside the job's own meter. 0 of 50 jobs in a row agreed, and then it keeps each job to its cost cap too"]]);
	assert.deepEqual(await last({ env: { PI_MODEL_RELAY: "enforce" } }), [[true, false, "Model relay: it keeps each job to its cost cap too, beside the job's own meter"]]);
	note(false);
	note(true, 2);
	assert.deepEqual(await last(), [
		[true, false, "Model relay: it counts beside the job's own meter. 2 of 50 jobs in a row agreed, and then it keeps each job to its cost cap too"],
		[false, true, "Model relay: the two counts were apart: on 2026-12-27 a job's relay counted 9 calls and $0.1200, its own meter 10 and $0.1000"],
	]);
	note(true, 48);
	assert.deepEqual(await last(), [[true, false, "Model relay: it keeps each job to its cost cap too, beside the job's own meter"]]);
	assert.deepEqual(await last({ env: { PI_MODEL_RELAY: "count" } }), [[true, false, "Model relay: it only counts beside the job's own meter (PI_MODEL_RELAY=count)"]]);
});
