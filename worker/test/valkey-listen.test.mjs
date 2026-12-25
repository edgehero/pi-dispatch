import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { test } from "node:test";
import * as nodeFs from "node:fs";
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { QUADLET_FILES, stackComponents, withValkeyListen } from "../src/podman-stack.mjs";
import { validSetupResult } from "../src/setup-contract.mjs";
import { runSetupHost } from "../src/setup-host.mjs";
import { acquireSetupLock } from "../src/setup-lock.mjs";
import { UP_FS } from "../src/up.mjs";
import { VALKEY_LISTEN_JOURNAL, finishValkeyListen, finishedListenWords } from "../src/valkey-listen.mjs";
import { DEPLOYMENT_LABEL, VALKEY_IMAGE, listenAddressProblem, valkeyDockerRunArgs } from "../src/valkey-auth.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: the address Valkey listens on besides 127.0.0.1 (valkey-listen.mjs), asked of the setup child alone.

const PASSWORD = "p".repeat(24);
const LAN = "192.168.7.5";
const template = readFileSync(new URL("../deploy/pi-dispatch-valkey.container", import.meta.url), "utf8");

/** Docker with one container, as far as this needs it; `busy` addresses cannot be published on. */
function world({ env = `VALKEY_URL=redis://127.0.0.1:6400\nVALKEY_PASSWORD=${PASSWORD}\n`, labels, binds = [["127.0.0.1", "6400"]], busy = [], platform = "darwin", unit = null, failAt = null, passwordFile = PASSWORD } = {}) {
	const dir = realpathSync(tempDir("valkey-listen-"));
	writeFileSync(join(dir, ".env"), env, { mode: 0o600 });
	const calls = [];
	const w = { dir, calls, given: PASSWORD, valkey: { password: PASSWORD, image: "docker.io/valkey/valkey:8.0", labels: labels ?? { [DEPLOYMENT_LABEL]: dir }, binds, running: true, id: "c1" } };
	const path = join(dir, ".config", "containers", "systemd", QUADLET_FILES.valkey.file);
	if (unit) { mkdirSync(join(path, ".."), { recursive: true }); writeFileSync(path, unit); mkdirSync(join(dir, ".config", "pi-dispatch")); writeFileSync(join(dir, ".config", "pi-dispatch", "valkey.env"), `VALKEY_PASSWORD=${passwordFile}\n`, { mode: 0o600 }); w.unit = () => readFileSync(path, "utf8"); w.valkey.binds = null; }
	const publishes = () => [...w.unit().matchAll(/^PublishPort=(.*):(\d+):6379$/gm)].map((m) => [m[1], m[2]]);
	// Killed at the nth thing that changes something: from there on nothing is written, started or answered.
	let left = Infinity;
	const step = () => { if (left <= 0) throw new Error("killed"); left -= 1; };
	const CHANGES = new Set(["writeFileSync", "renameSync", "rmSync", "unlinkSync"]);
	const mortal = new Proxy(nodeFs, { get: (t, k) => (CHANGES.has(k) ? (...a) => { step(); return t[k](...a); } : t[k]) });
	w.killAt = (n) => { left = n; };
	const runValkey = async (bin, args, opts = {}) => {
		if (["stop", "rm", "run", "daemon-reload", "restart"].includes(args[0] === "--user" ? args[1] : args[0])) step(); else if (left <= 0) throw new Error("killed");
		calls.push([bin, ...args].join(" "));
		const what = args[0] === "container" ? "inspect" : args[0] === "--user" ? args[1] : args[0];
		if (failAt === what) return { code: 1, stdout: "" };
		if (what === "inspect") return w.valkey ? { code: 0, stdout: JSON.stringify([{ Id: w.valkey.id, Name: "/pi-dispatch-valkey", Config: { Labels: w.valkey.labels, Image: w.valkey.image, Env: ["PATH=/bin", `VALKEY_PASSWORD=${w.valkey.password}`] }, State: { Running: w.valkey.running }, HostConfig: { PortBindings: { "6379/tcp": w.valkey.binds.map(([HostIp, HostPort]) => ({ HostIp, HostPort })) } } }]) } : { code: 1, stdout: "" };
		if (what === "stop") w.valkey.running = false;
		if (what === "rm") w.valkey = null;
		if (what === "run") {
			assert.equal(opts.env.VALKEY_PASSWORD, w.given); assert.equal(args.join(" ").includes(PASSWORD), false, "never on an argv");
			const next = args.flatMap((a, i) => (args[i - 1] === "-p" ? [a.split(":").slice(0, 2)] : []));
			w.valkey = { password: opts.env.VALKEY_PASSWORD, image: args.find((a) => a.includes("valkey/valkey:")), labels: { [DEPLOYMENT_LABEL]: dir }, binds: next, running: !next.some(([ip]) => busy.includes(ip)), id: `c${calls.length}` };
			return { code: w.valkey.running ? 0 : 125, stdout: "" };
		}
		if (what === "daemon-reload") w.onReload?.();
		if (what === "restart") {
			// Podman reads the unit's own file at this start: the last line of it, a space or a tab in front of one or not.
			w.valkey.password = readFileSync(join(dir, ".config", "pi-dispatch", "valkey.env"), "utf8").split("\n").map((l) => l.trimStart()).filter((l) => l.startsWith("VALKEY_PASSWORD=")).at(-1)?.slice(16) ?? "";
			w.valkey.binds = publishes();
			w.valkey.running = !w.valkey.binds.some(([ip]) => busy.includes(ip));
			return { code: w.valkey.running ? 0 : 1, stdout: "" };
		}
		if (what === "exec") return { code: w.valkey?.running ? 0 : 1, stdout: "" };
		return { code: 0, stdout: "" };
	};
	const deps = { fs: mortal, cwd: dir, home: dir, env: {}, platform, uid: process.getuid(), account: "operator", hostname: () => "host1", resolveEntry: () => ({ entry: "/opt/worker/src/cli.mjs", version: "5.8.1" }), egressDeps: { runValkey, readyMs: 20, pollMs: 1, interfaces: () => ({ en0: [{ address: LAN }, { address: "10.0.0.7" }, { address: "8.8.4.4" }], lo0: [{ address: "127.0.0.1" }] }) } };
	const ask = async (phase, value, expected) => {
		const got = await runSetupHost({ version: 1, id: "a".repeat(32), phase, operation: value === null ? "setup-env-unset" : "setup-env-set", input: { key: "PI_VALKEY_LISTEN", ...(value === null ? {} : { value }) }, ...(expected ? { expected } : {}) }, deps);
		assert.equal(validSetupResult(got), true, JSON.stringify(got));
		return got;
	};
	w.mortal = mortal;
	w.finish = (fs = nodeFs, kill = Infinity) => { left = kill; return finishValkeyListen({ dir, fs, uid: process.getuid(), platform, env: {}, home: dir, runValkey, readyMs: 20, pollMs: 1 }); };
	w.deps = deps;
	w.ask = ask;
	w.change = async (value) => { const plan = await ask("plan", value); assert.equal(plan.state, "planned", plan.reason); return ask("apply", value, plan.plan.digest); };
	w.env = () => readFileSync(join(dir, ".env"), "utf8").split("\n").filter((l) => l !== "" && !l.startsWith("#")).join("\n");
	return w;
}

/** The apply in a child that is killed: what it answers nobody hears. */
const runSetupHostQuietly = (w, expected) => runSetupHost({ version: 1, id: "a".repeat(32), phase: "apply", operation: "setup-env-set", input: { key: "PI_VALKEY_LISTEN", value: LAN }, expected }, w.deps).catch(() => null);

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
	assert.deepEqual([(await w.change(LAN))].map((g) => [g.state, g.reason]), [["refused", "valkey-closed"]]);
	assert.deepEqual([w.valkey.binds, w.valkey.running, w.env()], [[["127.0.0.1", "6400"]], true, before]);
	// From one address to another that is taken: the first is back, so other machines still reach it.
	const moved = world({ busy: ["10.0.0.7"] });
	assert.equal((await moved.change(LAN)).state, "applied");
	assert.deepEqual([(await moved.change("10.0.0.7"))].map((g) => [g.state, g.reason]), [["refused", "valkey-not-back"]]);
	assert.deepEqual(moved.valkey.binds, [["127.0.0.1", "6400"], [LAN, "6400"]]);
	const stuck = world({ failAt: "stop" });
	assert.equal((await stuck.change(LAN)).state, "refused");
	assert.equal(existsSync(join(stuck.dir, VALKEY_LISTEN_JOURNAL)), false);
	assert.equal(stuck.valkey.running, true, "a Valkey that would not stop is not removed");
});

test("cut short at any step, it is finished or put back from there: Valkey runs, and the .env says where", async () => {
	const unit = template.replace("127.0.0.1:6379:6379", "127.0.0.1:6400:6379");
	// By the console with all of node:fs, and by `pi-dispatch up` with the few functions that has.
	for (const [fs, over] of [nodeFs, UP_FS].flatMap((f) => [{}, { busy: [LAN] }, { platform: "linux", unit }].map((o) => [f, o]))) {
		let kills = 0;
		for (let n = 1; ; n += 1) {
			const w = world(over);
			const plan = await w.ask("plan", LAN);
			w.killAt(n);
			await runSetupHostQuietly(w, plan.plan.digest);
			const cut = existsSync(join(w.dir, ".pi-dispatch-setup.lock"));
			const got = await w.finish(fs);
			if (!cut) { assert.equal(got, null); break; }
			kills += 1;
			assert.equal(existsSync(join(w.dir, VALKEY_LISTEN_JOURNAL)), false, `${n}: ${got?.state}`);
			assert.equal(w.valkey?.running, true, `${n}: Valkey runs`);
			if (got !== null) assert.ok(["applied", "back"].includes(got.state), `${n}: ${got.state}`);
			const listen = unit === over.unit ? (w.unit().includes(LAN) ? LAN : null) : w.valkey.binds[1]?.[0] ?? null;
			assert.equal(/^PI_VALKEY_LISTEN=(.*)$/m.exec(w.env())?.[1] ?? null, listen, `${n}: the .env says the same`);
			if (got !== null) assert.equal(got.listen, listen);
			if (over.busy) assert.equal(listen, null);
			assert.equal(w.valkey.image, "docker.io/valkey/valkey:8.0");
		}
		assert.ok(kills >= 7, `${kills} steps`);
	}
});

test("a finish that is itself cut short, at any step: the next one goes on, and nobody has a file to remove", async () => {
	let kills = 0;
	const unnamed = [];
	for (let n = 0; ; n += 1) {
		const w = world();
		const plan = await w.ask("plan", LAN);
		w.killAt(8);
		await runSetupHostQuietly(w, plan.plan.digest);
		const first = await w.finish(w.mortal, n).catch(() => null);
		if (["applied", "back"].includes(first?.state) && !existsSync(join(w.dir, ".pi-dispatch-setup.lock"))) break;
		kills += 1;
		const got = await w.finish();
		// Between its lock and the journal that names it, two writes: `locked` once that process is gone (below), here it still runs.
		if (got?.state === "busy") { unnamed.push(n); continue; }
		// Null where only the lock's own removal was cut: the change was over.
		assert.ok(got === null || ["applied", "back"].includes(got.state), `${n}: ${got?.state}`);
		assert.deepEqual([existsSync(join(w.dir, VALKEY_LISTEN_JOURNAL)), w.valkey?.running], [false, true], String(n));
	}
	assert.ok(unnamed.length <= 2, unnamed.join(", "));
	assert.ok(kills >= 6, `${kills} steps`);
});

test("what a finish leaves alone: a change that still runs, a Valkey a person started, and a file that is no journal", async () => {
	const cut = async () => { const w = world(); const plan = await w.ask("plan", LAN); w.killAt(8); await runSetupHostQuietly(w, plan.plan.digest); return w; };
	assert.equal(await world().finish(), null);
	const w = await cut();
	const journal = join(w.dir, VALKEY_LISTEN_JOURNAL);
	assert.ok(existsSync(journal) && !readFileSync(journal, "utf8").includes(PASSWORD));
	const lock = join(w.dir, ".pi-dispatch-setup.lock");
	const mine = readFileSync(lock, "utf8");
	writeFileSync(lock, `1:${"a".repeat(32)}`);
	assert.deepEqual([(await w.finish()).state, existsSync(journal)], ["busy", true]);
	// A finish that was itself ended before the journal had its lock: the file in the way is named, not a change that runs.
	writeFileSync(lock, `${spawnSync(process.execPath, ["-e", ""]).pid}:${"a".repeat(32)}`);
	assert.deepEqual([(await w.finish()).state, existsSync(journal)], ["locked", true]);
	assert.match(finishedListenWords({ state: "locked", listen: null }), /\.pi-dispatch-setup\.lock in this folder is in the way/);
	writeFileSync(lock, mine);
	// Somebody ran `docker start`, or up, on the address before: that is not closed or opened again behind their back.
	w.valkey = { password: PASSWORD, image: "docker.io/valkey/valkey:8.0", labels: { [DEPLOYMENT_LABEL]: w.dir }, binds: [["127.0.0.1", "6400"]], running: true, id: "c5" };
	const before = w.calls.length;
	assert.deepEqual(await w.finish(), { state: "back", listen: null });
	assert.ok(!w.calls.slice(before).some((c) => /docker (?:stop|rm|run)/.test(c)));
	assert.doesNotMatch(w.env(), /^PI_VALKEY_LISTEN=/m);
	writeFileSync(journal, JSON.stringify({ v: 1, carrier: "docker", port: 6400, from: null, to: "0.0.0.0", image: "x", lock: "" }), { mode: 0o600 });
	assert.equal((await w.finish()).state, "unreadable");
	for (const to of ["8.8.4.4", "192.168.7.5/24", "::"]) for (const [f, t] of [[null, to], [to, null]]) {
		writeFileSync(journal, JSON.stringify({ v: 1, carrier: "docker", port: 6400, from: f, to: t, image: "x", lock: "" }), { mode: 0o600 });
		assert.equal((await w.finish()).state, "unreadable", "an address in the journal is held to the action's own rule");
	}
	for (const state of ["applied", "back", "closed", "busy", "locked", "down", "unreadable"]) assert.match(finishedListenWords({ state, listen: LAN }), /^[✓⚠✗] .+\n$/);
});

test("a change cut short where the password is gone or bad since: 127.0.0.1 alone on either carrier, from any step, and it says why", async () => {
	const unit = template.replace("127.0.0.1:6379:6379", "127.0.0.1:6400:6379");
	const other = "10.0.0.8";
	const rest = "VALKEY_URL=redis://127.0.0.1:6400\n";
	for (const over of [{}, { platform: "linux", unit }]) for (const [line, given] of [["", ""], ["VALKEY_PASSWORD=abc\n", "abc"], ["VALKEY_PASSWORD='a b'\n", ""]]) for (const n of [2, 5, 8, 11]) {
		const w = world(over);
		// From one address to another, so going back is an address too.
		const plan = await w.ask("plan", LAN);
		w.killAt(n);
		await runSetupHostQuietly(w, plan.plan.digest);
		const path = join(w.dir, VALKEY_LISTEN_JOURNAL);
		if (!existsSync(path)) continue;
		writeFileSync(path, JSON.stringify({ ...JSON.parse(readFileSync(path, "utf8")), from: other }));
		writeFileSync(join(w.dir, ".env"), `${rest}${line}PI_VALKEY_LISTEN=${LAN}\n`, { mode: 0o600 });
		w.given = given;
		const got = await w.finish();
		const said = `${over.platform ?? "docker"}, ${JSON.stringify(line)}, cut at ${n}`;
		assert.deepEqual([got.state, got.listen], ["closed", null], said);
		assert.match(got.why, /^VALKEY_PASSWORD in \.env: it /, said);
		assert.match(finishedListenWords(got), /it runs again\. Valkey listens on 127\.0\.0\.1 alone, and not on the address/);
		if (over.unit) assert.equal(w.unit(), unit, said); else assert.deepEqual(w.valkey.binds, [["127.0.0.1", "6400"]], said);
		assert.deepEqual([w.valkey.running, /PI_VALKEY_LISTEN/.test(w.env()), existsSync(path)], [true, false, false], said);
	}
});

test("a Valkey that runs on an address without a password is closed by the finish, and with a good one in the .env it starts again with that", async () => {
	const at = async (over, password) => {
		const w = world(over);
		w.valkey.password = password;
		w.valkey.binds = [["127.0.0.1", "6400"], [LAN, "6400"]];
		writeFileSync(join(w.dir, VALKEY_LISTEN_JOURNAL), JSON.stringify({ v: 1, lock: "", carrier: "docker", port: 6400, from: null, to: LAN, image: "docker.io/valkey/valkey:8.0" }), { mode: 0o600 });
		return w;
	};
	const none = await at({ env: "VALKEY_URL=redis://127.0.0.1:6400\n" }, "");
	none.given = "";
	assert.deepEqual([(await none.finish()).state, none.valkey.binds], ["back", [["127.0.0.1", "6400"]]]);
	const open = await at({}, "");
	assert.deepEqual([await open.finish(), open.valkey.binds.length, open.valkey.password], [{ state: "applied", listen: LAN }, 2, PASSWORD]);
});

test("the Quadlet Valkey starts with a file of its own: where that has another password than the .env, no address", async () => {
	const unit = template.replace("127.0.0.1:6379:6379", "127.0.0.1:6400:6379");
	const w = world({ platform: "linux", unit, passwordFile: "" });
	assert.equal((await w.ask("plan", LAN)).reason, "valkey-no-password");
	writeFileSync(join(w.dir, VALKEY_LISTEN_JOURNAL), JSON.stringify({ v: 1, lock: "", carrier: "podman", port: 6400, from: null, to: LAN, image: null }), { mode: 0o600 });
	const got = await w.finish();
	assert.deepEqual([got.state, got.listen, w.unit()], ["back", null, unit]);
	assert.match(got.why, /is not the one Valkey's unit starts with: run `pi-dispatch service install --force`$/);
});

test("the Quadlet Valkey that comes up without a password after all is closed again, and no such end is applied", async () => {
	const unit = template.replace("127.0.0.1:6379:6379", "127.0.0.1:6400:6379");
	const file = (w) => join(w.dir, ".config", "pi-dispatch", "valkey.env");
	const cut = (w) => writeFileSync(join(w.dir, VALKEY_LISTEN_JOURNAL), JSON.stringify({ v: 1, lock: "", carrier: "podman", port: 6400, from: null, to: LAN, image: null }), { mode: 0o600 });
	// The file is emptied between the look at it and the start.
	const w = world({ platform: "linux", unit });
	cut(w);
	w.onReload = () => writeFileSync(file(w), "");
	const got = await w.finish();
	assert.deepEqual([got.state, got.listen, w.unit(), w.valkey.binds], ["back", null, unit, [["127.0.0.1", "6400"]]]);
	// The same in the change itself, which nothing had cut.
	const asked = world({ platform: "linux", unit });
	asked.onReload = () => writeFileSync(file(asked), "");
	assert.notEqual((await asked.change(LAN)).state, "applied");
	assert.deepEqual(asked.valkey.binds, [["127.0.0.1", "6400"]]);
	// A later line that only Podman read is read here too, and starts nothing on the address.
	for (const lead of [" ", "\t"]) {
		const odd = world({ platform: "linux", unit });
		writeFileSync(file(odd), `VALKEY_PASSWORD=${PASSWORD}\n${lead}VALKEY_PASSWORD=\n`);
		assert.equal((await odd.ask("plan", LAN)).reason, "valkey-no-password");
	}
	const good = world({ platform: "linux", unit });
	cut(good);
	assert.deepEqual([(await good.finish()).state, good.valkey.binds.length], ["applied", 2]);
});

test("a change that ended between its lock and its journal is not in the way of the next one", async () => {
	const w = world();
	acquireSetupLock(w.dir, { pid: spawnSync(process.execPath, ["-e", ""]).pid, by: "setup" });
	assert.equal((await w.change(LAN)).state, "applied");
	assert.equal(existsSync(join(w.dir, ".pi-dispatch-setup.lock")), false);
	const held = acquireSetupLock(w.dir, { pid: spawnSync(process.execPath, ["-e", ""]).pid });
	assert.ok(held.text);
	const plan = await w.ask("plan", null);
	assert.equal((await w.ask("apply", null, plan.plan.digest)).reason, "setup-busy", "one nobody marked is a person's to remove");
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
	assert.deepEqual(valkeyDockerRunArgs({ port: 6400, listen: LAN, password: PASSWORD }).filter((a) => a.endsWith(":6379")), ["127.0.0.1:6400:6379", `${LAN}:6400:6379`]);
	assert.deepEqual(valkeyDockerRunArgs({ port: 6400 }).filter((a) => a.endsWith(":6379")), ["127.0.0.1:6400:6379"]);
	assert.equal(valkeyDockerRunArgs().includes(VALKEY_IMAGE), true);
	assert.equal(withValkeyListen(withValkeyListen(template, 6379, LAN, PASSWORD), 6379, null), template);
	assert.notEqual(withValkeyListen(template, 6379, LAN, PASSWORD), template);
	// And never without a good password, whoever asks.
	for (const password of [undefined, null, "", "abc", "p p p p p p p p p p"]) {
		assert.deepEqual(valkeyDockerRunArgs({ port: 6400, listen: LAN, password }).filter((a) => a.endsWith(":6379")), ["127.0.0.1:6400:6379"], String(password));
		assert.equal(withValkeyListen(withValkeyListen(template, 6379, LAN, PASSWORD), 6379, LAN, password), template, String(password));
		const got = stackComponents({ venues: { localUsed: false }, env: {}, includeValkey: true, armed: false, valkeyListen: LAN, valkeyPassword: password });
		assert.deepEqual([got.valkeyListen, got.notes.length], [undefined, 1], String(password));
		assert.match(got.notes[0], /^Valkey listens on 127\.0\.0\.1 alone, and not on the address in PI_VALKEY_LISTEN \(VALKEY_PASSWORD in \.env: /);
	}
	assert.deepEqual(stackComponents({ venues: { localUsed: false }, env: {}, includeValkey: true, armed: false, valkeyListen: LAN, valkeyPassword: PASSWORD }).valkeyListen, LAN);
	assert.match(stackComponents({ venues: { localUsed: false }, env: {}, includeValkey: true, armed: false, valkeyListen: "0.0.0.0", valkeyPassword: PASSWORD }).notes[0], /PI_VALKEY_LISTEN: it is not on a private network/);
});

test("`setup-host --finish` has one word for the console and the same in words for a person", async () => {
	const { runSetupHostFinish } = await import("../src/setup-host.mjs");
	const dir = tempDir("listen-finish-");
	const said = async () => { const got = { out: "", err: "" }; const code = await runSetupHostFinish({ out: (t) => { got.out += t; }, err: (t) => { got.err += t; }, cwd: dir, env: {} }); return [code, got.out, got.err]; };
	assert.deepEqual(await said(), [0, "nothing\n", ""]);
	nodeFs.writeFileSync(join(dir, VALKEY_LISTEN_JOURNAL), "{}"); // no record of this release: nothing is started for it
	const [code, out, err] = await said();
	assert.deepEqual([code, out], [1, "unreadable\n"]);
	assert.equal(err, finishedListenWords({ state: "unreadable" }));
	assert.match(finishedListenWords({ state: "closed", listen: null, why: "it is empty" }), /127\.0\.0\.1 alone.*it is empty/);
});
