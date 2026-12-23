import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { QUADLET_FILES, withValkeyListen } from "../src/podman-stack.mjs";
import { validSetupResult } from "../src/setup-contract.mjs";
import { runSetupHost } from "../src/setup-host.mjs";
import { DEPLOYMENT_LABEL, VALKEY_IMAGE, listenAddressProblem, valkeyDockerRunArgs } from "../src/valkey-auth.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the address Valkey listens on besides 127.0.0.1 (valkey-listen.mjs), asked of the setup child alone.

const PASSWORD = "p".repeat(24);
const LAN = "192.168.7.5";
const template = readFileSync(new URL("../deploy/pi-dispatch-valkey.container", import.meta.url), "utf8");

/** Docker with one container, as far as this needs it; `busy` addresses cannot be published on. */
function world({ env = `VALKEY_URL=redis://127.0.0.1:6400\nVALKEY_PASSWORD=${PASSWORD}\n`, labels, binds = [["127.0.0.1", "6400"]], busy = [], platform = "darwin", unit = null, failAt = null } = {}) {
	const dir = realpathSync(tempDir("valkey-listen-"));
	writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	const calls = [];
	const w = { dir, calls, valkey: { image: "docker.io/valkey/valkey:8.0", labels: labels ?? { [DEPLOYMENT_LABEL]: dir }, binds, running: true, id: "c1" } };
	const path = join(dir, ".config", "containers", "systemd", QUADLET_FILES.valkey.file);
	if (unit) { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, unit); w.unit = () => readFileSync(path, "utf8"); w.valkey.binds = null; }
	const publishes = () => [...w.unit().matchAll(/^PublishPort=(.*):(\d+):6379$/gm)].map((m) => [m[1], m[2]]);
	const runValkey = async (bin, args, opts = {}) => {
		calls.push([bin, ...args].join(" "));
		const what = args[0] === "container" ? "inspect" : args[0] === "--user" ? args[1] : args[0];
		if (failAt === what) return { code: 1, stdout: "" };
		if (what === "inspect") return w.valkey ? { code: 0, stdout: JSON.stringify([{ Id: w.valkey.id, Name: "/pi-dispatch-valkey", Config: { Labels: w.valkey.labels, Image: w.valkey.image }, State: { Running: w.valkey.running }, HostConfig: { PortBindings: { "6379/tcp": w.valkey.binds.map(([HostIp, HostPort]) => ({ HostIp, HostPort })) } } }]) } : { code: 1, stdout: "" };
		if (what === "stop") w.valkey.running = false;
		if (what === "rm") w.valkey = null;
		if (what === "run") {
			assert.equal(opts.env.VALKEY_PASSWORD, PASSWORD); assert.equal(args.join(" ").includes(PASSWORD), false, "never on an argv");
			const next = args.flatMap((a, i) => (args[i - 1] === "-p" ? [a.split(":").slice(0, 2)] : []));
			w.valkey = { image: args.find((a) => a.includes("valkey/valkey:")), labels: { [DEPLOYMENT_LABEL]: dir }, binds: next, running: !next.some(([ip]) => busy.includes(ip)), id: `c${calls.length}` };
			return { code: w.valkey.running ? 0 : 125, stdout: "" };
		}
		if (what === "restart") { const up = !publishes().some(([ip]) => busy.includes(ip)); w.valkey.running = up; return { code: up ? 0 : 1, stdout: "" }; }
		if (what === "exec") return { code: w.valkey?.running ? 0 : 1, stdout: "" };
		return { code: 0, stdout: "" };
	};
	const deps = { cwd: dir, home: dir, env: {}, platform, uid: process.getuid(), account: "operator", hostname: () => "host1", resolveEntry: () => ({ entry: "/opt/worker/src/cli.mjs", version: "5.8.1" }), egressDeps: { runValkey, readyMs: 20, pollMs: 1, interfaces: () => ({ en0: [{ address: LAN }, { address: "8.8.4.4" }], lo0: [{ address: "127.0.0.1" }] }) } };
	const ask = async (phase, value, expected) => {
		const got = await runSetupHost({ version: 1, id: "a".repeat(32), phase, operation: value === null ? "setup-env-unset" : "setup-env-set", input: { key: "PI_VALKEY_LISTEN", ...(value === null ? {} : { value }) }, ...(expected ? { expected } : {}) }, deps);
		assert.equal(validSetupResult(got), true, JSON.stringify(got));
		return got;
	};
	w.ask = ask;
	w.change = async (value) => { const plan = await ask("plan", value); assert.equal(plan.state, "planned", plan.reason); return ask("apply", value, plan.plan.digest); };
	w.env = () => readFileSync(join(dir, ".env"), "utf8").split("\n").filter((l) => l !== "" && !l.startsWith("#")).join("\n");
	return w;
}

test("Valkey listens on one more address, with its password, its image and its volume, and closes again", async () => {
	const w = world();
	const plan = await w.ask("plan", LAN);
	assert.deepEqual([plan.plan.before, plan.plan.after, plan.plan.widens, plan.plan.effects], [{ set: false, value: null }, { set: true, value: LAN }, true, ["write-env", "restart-valkey"]]);
	assert.equal(w.calls.length, 1, "a look changes nothing");
	const got = await w.ask("apply", LAN, plan.plan.digest);
	assert.deepEqual([got.state, got.effects], ["applied", ["write-env", "restart-valkey"]]);
	assert.deepEqual(w.valkey.binds, [["127.0.0.1", "6400"], [LAN, "6400"]]);
	assert.equal(w.valkey.image, "docker.io/valkey/valkey:8.0", "never another version on the way");
	assert.ok(w.calls.findIndex((c) => c.startsWith("docker stop")) < w.calls.findIndex((c) => c.startsWith("docker rm")), "stopped by its own shutdown first");
	assert.match(w.env(), new RegExp(`^PI_VALKEY_LISTEN=${LAN}$`, "m"));
	assert.equal((await w.ask("plan", LAN)).state, "unchanged");
	assert.equal((await w.change(null)).state, "applied");
	assert.deepEqual(w.valkey.binds, [["127.0.0.1", "6400"]]);
	assert.doesNotMatch(w.env(), /^PI_VALKEY_LISTEN=/m);
});

test("no wildcard, no public address, none this machine lacks, and nothing without a password", async () => {
	for (const value of ["0.0.0.0", "8.8.4.4", "127.0.0.1", "192.168.7.6", "192.168.007.5", "example", "::1"]) assert.equal((await world().ask("plan", value)).reason, "invalid-value", value);
	assert.equal((await world({ env: "VALKEY_URL=redis://127.0.0.1:6400\n" }).ask("plan", LAN)).reason, "valkey-no-password");
	assert.deepEqual(["10.0.0.1", "172.31.1.1", "100.64.0.1", "172.32.0.1", "100.128.0.1", "1.2.3"].map((a) => listenAddressProblem(a) === null), [true, true, true, false, false, false]);
});

test("a Valkey that compose or a person started, another folder's and another machine's are left alone", async () => {
	for (const over of [{ labels: { "com.docker.compose.project.working_dir": "/srv/x/deploy" } }, { labels: { [DEPLOYMENT_LABEL]: "/srv/other" } }, { binds: [["0.0.0.0", "6400"]] }, { binds: [["127.0.0.1", "6400"], ["0.0.0.0", "6400"]] }, { env: `VALKEY_URL=redis://10.0.0.9:6400\nVALKEY_PASSWORD=${PASSWORD}\n` }]) {
		const w = world(over);
		assert.equal((await w.ask("plan", LAN)).reason, "valkey-by-hand", JSON.stringify(over));
		assert.equal(w.calls.some((c) => /stop|rm|run/.test(c)), false);
	}
});

test("where Valkey does not come up on it, the one before is back and so is the .env", async () => {
	const w = world({ busy: [LAN] });
	const before = w.env();
	assert.deepEqual([(await w.change(LAN))].map((g) => [g.state, g.reason]), [["refused", "valkey-not-back"]]);
	assert.deepEqual([w.valkey.binds, w.valkey.running, w.env()], [[["127.0.0.1", "6400"]], true, before]);
	const stuck = world({ failAt: "stop" });
	assert.equal((await stuck.change(LAN)).state, "partial");
	assert.equal(stuck.valkey.running, true, "a Valkey that would not stop is not removed");
});

test("a plan made over another container, or another .env, changes nothing", async () => {
	const w = world();
	const { plan } = await w.ask("plan", LAN);
	w.valkey.id = "c9";
	assert.equal((await w.ask("apply", LAN, plan.digest)).reason, "plan-stale");
	assert.equal(w.valkey.running, true);
});

test("the Quadlet unit gets the line and loses it, and is put back where it does not start", async () => {
	const unit = template.replace("127.0.0.1:6379:6379", "127.0.0.1:6400:6379");
	const w = world({ platform: "linux", unit });
	assert.equal((await w.change(LAN)).state, "applied");
	assert.equal(w.unit(), unit.replace("PublishPort=127.0.0.1:6400:6379\n", `PublishPort=127.0.0.1:6400:6379\nPublishPort=${LAN}:6400:6379\n`));
	assert.deepEqual(w.calls.filter((c) => c.startsWith("systemctl")), ["systemctl --user daemon-reload", "systemctl --user restart pi-dispatch-valkey.service"]);
	assert.equal((await w.change(null)).state, "applied");
	assert.equal(w.unit(), unit);
	const no = world({ platform: "linux", unit, busy: [LAN] });
	assert.equal((await no.change(LAN)).state, "refused");
	assert.equal(no.unit(), unit);
	assert.equal(existsSync(`${join(no.dir, ".config", "containers", "systemd", QUADLET_FILES.valkey.file)}.pi-dispatch-tmp`), false);
});

test("up's container and the installed unit carry the address the .env names", () => {
	assert.deepEqual(valkeyDockerRunArgs({ port: 6400, listen: LAN }).filter((a) => a.endsWith(":6379")), ["127.0.0.1:6400:6379", `${LAN}:6400:6379`]);
	assert.deepEqual(valkeyDockerRunArgs({ port: 6400 }).filter((a) => a.endsWith(":6379")), ["127.0.0.1:6400:6379"]);
	assert.equal(valkeyDockerRunArgs().includes(VALKEY_IMAGE), true);
	assert.equal(withValkeyListen(withValkeyListen(template, 6379, LAN), 6379, null), template);
});
