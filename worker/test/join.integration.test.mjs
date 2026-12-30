import { test, after } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Redis } from "ioredis";
import { makeRedisClient } from "../src/connection.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { joinCodeOf, shownCode } from "../src/join-code.mjs";
import { JOIN_ENV_KEYS, JOIN_REFUSALS, joinAddressOf, joinSettingsOf, joinUrl, lastLogLines, namesFor, runJoin } from "../src/join.mjs";
import { deploymentOf } from "../src/disk-keeping.mjs";
import { JOINED_PREFIX, LEFT_AGAIN, applyMachines, machinesPath, makeJoinLine, readMachines } from "../src/valkey-machines.mjs";
import { quadletDir } from "../src/podman-stack.mjs";
import { ENV_REGISTRY as ENV_KEYS } from "../src/env-registry.mjs";

const URL_ = process.env.VALKEY_TEST_URL;
const skip = URL_ ? false : "no VALKEY_TEST_URL";
const db = URL_ ? new Redis(URL_, { maxRetriesPerRequest: 1, lazyConnect: true }) : null;
after(() => db?.disconnect());
const address = URL_ ? new URL(URL_).host + new URL(URL_).pathname : "";

/** Docker as `join` asks it: which containers and networks there are, and what was taken away. */
function engine({ docker = true, podman = false, makes = ["pi-dispatch-egress-proxy"], stood = [], mute = null, volumes = new Map() } = {}) {
	const there = { ps: new Set(["someone-elses", ...stood]), network: new Set(["bridge"]), images: new Set(["mine:1"]) }, removed = [];
	const spawn = (bin, args) => {
		const child = new EventEmitter(); child.stdout = new EventEmitter();
		let code = 0, out = "";
		if (args[0] === "version") code = docker ? 0 : 1;
		else if (args[0] === "info") code = podman ? 0 : 1;
		else if (args.join(" ").startsWith(mute?.what ?? "\0") && mute.when()) code = 1;
		else if (args[0] === "volume" && args[1] === "ls") out = [...volumes].filter(([, by]) => `label=dev.pi-dispatch.deployment=${by}` === args.at(-1)).map(([name]) => name).join("\n");
		else if (args[0] === "volume") for (const name of args.slice(2)) volumes.delete(name);
		else if (args[0] === "ps") out = [...there.ps].join("\n");
		else if (args[0] === "images") out = [...there.images].join("\n");
		else if (args[0] === "network" && args[1] === "ls") out = [...there.network].join("\n");
		else { const name = args.at(-1); if (args[0] === "rm") assert.deepEqual(args.slice(0, -1), ["rm", "-f", "-v"], "its unnamed volumes go too"); removed.push(name); there.ps.delete(name); there.network.delete(name); }
		setImmediate(() => { child.stdout.emit("data", out); child.emit("close", code); });
		return child;
	};
	return { spawn, removed, there, up: () => { for (const m of makes) there.ps.add(m); there.network.add("pi-dispatch-egress"); there.images.add("pi-job:latest"); } };
}

async function world(t, { settings = {}, dockerish = {}, ...deps } = {}) {
	const path = machinesPath(join(tempDir("join-main-"), "triggers.json"));
	const made = [];
	const client = { call: (...a) => { if (a[1] === "SETUSER") made.push(a[2]); return db.call(...a); } };
	t.after(async () => { if (made.length > 0) { await db.call("ACL", "DELUSER", ...made); await db.del(...made.map((u) => `${JOINED_PREFIX}${u}`), ...made.map((u) => `pi-dispatch:join:${u.slice(5)}`)); } });
	const given = { v: 1, from: "mini1", tz: "Europe/Amsterdam", files: { triggers: '{"triggers":[]}\n', projects: '{"projects":{"web":{}}}\n' }, env: { PI_DAILY_COST_USD: "16", ANTHROPIC_API_KEY: "never-this", PI_LOGS_DIR: "/elsewhere" }, settings: { dailyCap: 9, secretProfiles: { a: "/x" } }, ...settings };
	const { code, user } = await makeJoinLine({ client, path, settings: given });
	const home = tempDir("join-new-"), cwd = join(home, "pi-dispatch"), fake = engine(dockerish), said = [], asked = [], live = new Set(["mini1"]);
	mkdirSync(cwd); writeFileSync(join(cwd, "package.json"), "{}\n");
	let name = null;
	const all = {
		cwd, home, platform: "linux", env: {}, spawn: fake.spawn, out: (s) => said.push(s), hostname: () => "Build4.local", beatMs: 50, sleep: async () => {}, readLog: async () => ["{\"event\":\"host_seal_key\"}", `error: no use for ${/VALKEY_PASSWORD="?([^"\n]*)/.exec(readFileSync(join(cwd, ".env"), "utf8"))[1]}`], ensureFiles: async () => {},
		runUp: async (argv, { out }) => { asked.push(["up", ...argv]); fake.up(); out(`it printed ${/VALKEY_PASSWORD="?([^"\n]*)/.exec(readFileSync(join(cwd, ".env"), "utf8"))[1]}\n`); return 0; },
		setupHost: async (r) => { asked.push([r.operation, r.phase]); if (r.operation === "setup-worker-install" && r.phase === "apply") live.add(/PI_WORKER_NAME="?([\w.-]+)/.exec(readFileSync(join(cwd, ".env"), "utf8"))[1]); return r.phase === "plan" ? { state: "planned", plan: { digest: "a".repeat(64) } } : { state: "applied" }; },
		readHosts: async () => ({ hosts: [...live].map((n) => ({ name: n })) }), ...deps,
	};
	return { code, user, path, client, cwd, home, fake, said, asked, live, go: (argv = [address, shownCode(code)], more = {}) => runJoin(argv, { ...all, ...more }), text: () => said.join("") };
}
const untouched = (w) => { assert.deepEqual(readdirSync(w.cwd), ["package.json"]); assert.deepEqual([...w.fake.there.ps], ["someone-elses"]); assert.deepEqual([...w.fake.there.network], ["bridge"]); };

test("the line's address and names are read as a person has them", () => {
	assert.equal(joinAddressOf("10.0.0.5").shown, "10.0.0.5");
	assert.equal(joinUrl(joinAddressOf("10.0.0.5"), "machine-0a1b2c3d"), "redis://machine-0a1b2c3d@10.0.0.5:6379");
	assert.equal(joinUrl(joinAddressOf("rediss://queue.example.com:6400/2"), "machine-0a1b2c3d"), "rediss://machine-0a1b2c3d@queue.example.com:6400/2");
	for (const bad of ["", "-", "http://10.0.0.5", "redis://:secret@10.0.0.5", "10.0.0.5/x", "10.0.0.5 ; rm"]) assert.equal(joinAddressOf(bad), null, bad);
	const names = namesFor("Build4.example.com");
	assert.deepEqual([names.next().value, names.next().value], ["build4", "build4-2"]);
	assert.equal(namesFor("--").next().value, "machine");
});

test("what a machine gets is limits and never a secret, a path or a script", () => {
	for (const key of JOIN_ENV_KEYS) { assert.ok(ENV_KEYS[key], key); assert.equal(ENV_KEYS[key].secret, false, key); assert.equal(ENV_KEYS[key].class, "remote", key); }
	assert.equal(joinSettingsOf({ v: 1, user: "machine-0a1b2c3d", password: "short", files: {} }), null);
	assert.equal(joinSettingsOf({ v: 1, user: "default", password: "a".repeat(43), files: {} }), null);
	assert.equal(joinSettingsOf({ v: 1, user: "machine-0a1b2c3d", password: "a".repeat(43), files: { triggers: "{" } }), null);
});

test("one line, and the machine is in the fleet with the projects and the limits of the others", { skip }, async (t) => {
	// The user of a line may ask Valkey nothing, INFO included, and the client says so on the terminal unless it is told not to ask.
	const warned = t.mock.method(console, "warn", () => {});
	const w = await world(t);
	assert.equal(await w.go(), 0, w.text());
	assert.deepEqual(warned.mock.calls.map((c) => c.arguments.join(" ")), []);
	const env = readFileSync(join(w.cwd, ".env"), "utf8");
	assert.match(env, /^PI_WORKER_NAME="?build4"?$/m);
	assert.match(env, new RegExp(`^VALKEY_URL="?redis://${w.user}@${new URL(URL_).host.replaceAll(".", "\\.")}`, "m"));
	assert.match(env, /^PI_DAILY_COST_USD="?16"?$/m);
	assert.match(env, /^TZ="?Europe\/Amsterdam"?$/m);
	assert.ok(!env.includes("never-this") && !env.includes("/elsewhere"));
	assert.equal(statSync(join(w.cwd, ".env")).mode & 0o777, 0o600);
	assert.equal(readFileSync(join(w.cwd, "projects.json"), "utf8"), '{"projects":{"web":{}}}\n');
	assert.deepEqual(JSON.parse(readFileSync(join(w.cwd, "settings.json"), "utf8")), { dailyCap: 9 });
	assert.deepEqual(w.asked, [["up", "--yes"], ["setup-worker-install", "plan"], ["setup-worker-install", "apply"]]);
	assert.match(w.text(), /^Docker answers\n.* answers\n[^]*build4 has joined\. You can close this window\.\n$/);
	const password = /^VALKEY_PASSWORD="?([^"\n]*)/m.exec(env)[1];
	assert.equal(password.length, 43);
	for (const secret of [password, joinCodeOf(w.code).key, w.code]) assert.ok(!w.text().includes(secret));
	await applyMachines({ client: w.client, path: w.path, rows: async () => [...w.live].map((name) => ({ name, valkeyUser: w.user })) });
	assert.equal(readMachines(w.path).machines[0].name, "build4");
	// The same line again, on another machine.
	const again = await world(t);
	assert.equal(await again.go([address, shownCode(w.code)]), 2);
	assert.equal(again.said.at(-1), `${JOIN_REFUSALS.code}\n`);
	untouched(again);
});

test("a name that is taken gets a number", { skip }, async (t) => {
	const w = await world(t);
	w.live.add("build4");
	assert.equal(await w.go(), 0, w.text());
	assert.match(w.text(), /build4-2 has joined/);
});

test("without Docker, in a used folder, with a wrong code or no way there, nothing is done and the code is still good", { skip }, async (t) => {
	const none = await world(t, { dockerish: { docker: false } });
	assert.equal(await none.go(), 2);
	assert.deepEqual(none.said, [`${JOIN_REFUSALS.engine}\n`]);
	untouched(none);
	const wrong = await world(t);
	assert.equal(await wrong.go([address, "2222-2222-2222"]), 2);
	assert.equal(wrong.said.at(-1), `${JOIN_REFUSALS.code}\n`);
	untouched(wrong);
	assert.equal(await wrong.go(["127.0.0.1:1", shownCode(wrong.code)]), 2);
	assert.equal(wrong.said.at(-1), "127.0.0.1:1 does not answer. Look if this machine is on the same network, and if a firewall is between them.\n");
	untouched(wrong);
	writeFileSync(join(wrong.cwd, "triggers.json"), "{}");
	assert.equal(await wrong.go(), 2);
	assert.equal(wrong.said.at(-1), `${JOIN_REFUSALS.folder}\n`);
	assert.equal(readFileSync(join(wrong.cwd, "triggers.json"), "utf8"), "{}");
	// A folder of logs alone is an earlier worker's: it would be taken away with a join that fails.
	rmSync(join(wrong.cwd, "triggers.json")); mkdirSync(join(wrong.cwd, "logs"));
	assert.equal(await wrong.go(), 2);
	assert.equal(wrong.said.at(-1), `${JOIN_REFUSALS.folder}\n`);
	for (const w of [none, wrong]) assert.equal(await db.exists(joinCodeOf(w.code).box), 1);
});

test("a line of more than an hour gets the same answer as a wrong one", { skip }, async (t) => {
	const w = await world(t);
	await applyMachines({ client: w.client, path: w.path, now: () => Date.now() + 61 * 60_000 });
	assert.equal(await w.go(), 2);
	assert.equal(w.said.at(-1), `${JOIN_REFUSALS.code}\n`);
	// The first four signs are right here, so the box is read, and the rest does not open it.
	const half = await world(t), code = shownCode(half.code);
	assert.equal(await half.go([address, `${code.slice(0, -1)}${code.endsWith("2") ? "3" : "2"}`]), 2);
	assert.equal(half.said.at(-1), `${JOIN_REFUSALS.code}\n`);
	untouched(half);
	untouched(w);
});

for (const [what, deps, reason] of [
	["the proxy does not come up", { runUp: async () => 1 }, "up"],
	["up throws", { runUp: async () => { throw new Error("no space left"); } }, "up"],
	["the service is refused", { setupHost: async (r) => (r.operation === "setup-worker-uninstall" ? { state: "unchanged" } : { state: "refused", reason: "manager-unavailable" }) }, "service"],
	["it never reports", { readHosts: async () => ({ hosts: [{ name: "mini1" }] }) }, "beat"],
]) test(`when ${what} it says so and leaves nothing behind`, { skip }, async (t) => {
	const w = await world(t, deps);
	assert.equal(await w.go(), 1);
	assert.ok(w.text().includes(JOIN_REFUSALS[reason].replace("{at}", joinAddressOf(address).shown)), w.text());
	assert.match(w.text(), deps.runUp ? /\nNothing of it is left on this machine\.\n$/ : /\nOnly the images it fetched are left, so a next try is quicker\. To remove them: docker rmi pi-job:latest\n$/);
	untouched(w);
	// Its password ends too, and the line with it.
	await applyMachines({ client: w.client, path: w.path, rows: async () => [] });
	assert.deepEqual(readMachines(w.path).machines, []);
	assert.ok(!(await db.call("ACL", "USERS")).includes(w.user));
	assert.equal(await db.exists(`${JOINED_PREFIX}${w.user}`), 0);
	assert.ok(existsSync(w.cwd));
});

test("a worker that does not stay running is shown with its own last words, and its service goes though it ends meanwhile", { skip }, async (t) => {
	let stale = 2;
	const looked = [], start = Date.now(), asked = [], w = await world(t, { readLog: async ({ since }) => { looked.push(since); return ['{"event":"host_seal_key"}', `error: no use for ${/VALKEY_PASSWORD="?([^"\n]*)/.exec(readFileSync(join(w.cwd, ".env"), "utf8"))[1]}`]; }, setupHost: async (r) => {
		asked.push(`${r.operation} ${r.phase}`);
		if (r.phase === "plan") return { state: "planned", plan: { digest: "a".repeat(64) } };
		if (r.operation === "setup-worker-install") return { state: "unknown", reason: "readback-unavailable" };
		return stale-- > 0 ? { state: "refused", reason: "plan-stale" } : { state: "applied", reason: "ready" };
	} });
	assert.equal(await w.go(), 1);
	assert.match(w.text(), /pi-dispatch was installed here, and it does not stay running\.\nThis is the last of what it printed:\n\{"event":"host_seal_key"\}\nerror: no use for \[redacted[^\n]*\n/);
	assert.doesNotMatch(w.text(), /^it printed|its service/m, "what up printed is over, and nothing of the service is left");
	assert.equal(asked.filter((a) => a === "setup-worker-uninstall apply").length, 3);
	assert.ok(looked.length > 0 && looked.every((since) => since >= start), "what an earlier worker of this machine printed is not shown");
	untouched(w);
	// The same for one that ran, and ended by itself before it reported: three looks in a row, and fewer is a restart.
	for (const [states, looks] of [[["unchanged", "unchanged", "unchanged"], 3], [["unchanged", "unchanged", "applied", "unchanged", "unchanged", "unchanged"], 6]]) {
		const seen = [], ended = await world(t, { beatMs: 60_000, readHosts: async () => ({ hosts: [{ name: "mini1" }] }), setupHost: async (r) => (r.phase === "plan" ? { state: "planned", plan: { digest: "a".repeat(64) } } : r.phase === "status" ? { state: seen[seen.push(states[seen.length]) - 1] } : { state: "applied" }) });
		assert.equal(await ended.go(), 1);
		assert.ok(ended.text().includes(`${JOIN_REFUSALS.stops}\n`), ended.text());
		assert.equal(seen.length, looks);
	}
	// One that is an old plan each time is said to be left, after a few tries.
	stale = Infinity; asked.length = 0;
	const again = await world(t, { setupHost: async (r) => { asked.push(r.phase); return r.phase === "plan" ? { state: "planned", plan: { digest: "a".repeat(64) } } : r.operation === "setup-worker-install" ? { state: "unknown", reason: "process-failed" } : { state: "refused", reason: "plan-stale" }; } });
	assert.equal(await again.go(), 1);
	assert.match(again.text(), /This is left on this machine: its service\./);
	assert.ok(asked.length < 20);
});

test("why a worker ended is read from its own log since its install, without a secret of its settings", async () => {
	const dir = tempDir("join-log-"), secret = "s3cret-of-the-webhook-0123456789";
	writeFileSync(join(dir, ".env"), `WEBHOOK_SECRET=${secret}\nVALKEY_PASSWORD="another-long-secret-1"\n`);
	const T = Date.UTC(2026, 11, 30, 10), entry = (at, text) => JSON.stringify({ MESSAGE: text, __REALTIME_TIMESTAMP: String(at * 1000) });
	// The newest first, as `journalctl -r` gives them.
	const run = async () => ({ code: 0, stdout: [entry(T + 2000, `error: ${secret} and another-long-secret-1`), entry(T, "worker starts"), entry(T - 1000, "last year's worker, with old-password")].join("\n") });
	const linux = await lastLogLines({ host: "build4", dir, platform: "linux", since: T, run });
	assert.equal(linux.length, 2); assert.match(linux[0], /worker starts$/); assert.match(linux[1], /error: \[redacted\] and \[redacted\]$/);
	mkdirSync(join(dir, "logs")); writeFileSync(join(dir, "logs", "worker.out.log"), Array.from({ length: 12 }, (_, i) => `line ${i}\n`).join("")); writeFileSync(join(dir, "logs", "worker.err.log"), `error: no ${secret}\n`);
	const mac = await lastLogLines({ host: "build4", dir, platform: "darwin", since: Infinity });
	assert.deepEqual([mac.length, mac[0], mac.at(-1)], [8, "line 5", "error: no [redacted]"]);
});

test("on Podman alone it runs its jobs there", { skip }, async (t) => {
	const w = await world(t, { dockerish: { docker: false, podman: true } });
	assert.equal(await w.go(), 0, w.text());
	assert.match(readFileSync(join(w.cwd, ".env"), "utf8"), /^PI_BACKENDS="?podman"?$/m);
	assert.match(w.text(), /^Podman answers\n/);
});

test("with Podman a failure takes its units along, and a machine that runs pi-dispatch already keeps it", { skip }, async (t) => {
	const removed = [];
	const w = await world(t, { dockerish: { docker: false, podman: true, makes: [] }, runService: async (argv, { home }) => { removed.push(...argv); rmSync(quadletDir(home), { recursive: true }); return 0; } });
	const units = () => { mkdirSync(quadletDir(w.home), { recursive: true }); writeFileSync(join(quadletDir(w.home), "pi-dispatch-egress-proxy.container"), "[Container]\n"); };
	w.fake.up = units;
	assert.equal(await w.go(), 1, w.text());
	assert.deepEqual(removed, ["uninstall"], "the proxy did not come up, so the worker was never installed and the units went");
	assert.ok(!w.asked.some(([operation]) => operation === "setup-worker-install"));
	assert.ok(w.text().includes(JOIN_REFUSALS.up) && w.text().endsWith("Nothing of it is left on this machine.\n"), w.text());
	untouched(w);
	assert.deepEqual(readdirSync(w.home), [".config", "pi-dispatch"]);

	const here = await world(t);
	mkdirSync(join(here.home, ".config", "systemd", "user"), { recursive: true });
	writeFileSync(join(here.home, ".config", "systemd", "user", "pi-dispatch-worker.service"), "[Unit]\n");
	assert.equal(await here.go(), 2);
	assert.deepEqual(here.said, [`${JOIN_REFUSALS.runs}\n`]);
	assert.equal(await db.exists(joinCodeOf(here.code).box), 1, "and the code is still good");
	untouched(here);
});

test("a list that did not come begins nothing, and one that does not come later takes nothing away", { skip }, async (t) => {
	for (const what of ["ps -a", "network ls", "images"]) {
		const w = await world(t, { dockerish: { stood: ["pi-dispatch-valkey"], mute: { what, when: () => true } } });
		assert.equal(await w.go(), 2);
		assert.deepEqual(w.said, [`${JOIN_REFUSALS.lists.replace("{engine}", "Docker")}\n`]);
		assert.deepEqual([[...w.fake.there.ps], w.fake.removed], [["someone-elses", "pi-dispatch-valkey"], []]);
		assert.equal(await db.exists(joinCodeOf(w.code).box), 1, "and the code is still good");
	}
	let up = false;
	const w = await world(t, { runUp: async () => { up = true; return 1; }, dockerish: { stood: ["pi-dispatch-valkey"], mute: { what: "ps -a", when: () => up } } });
	assert.equal(await w.go(), 1);
	assert.deepEqual(w.fake.removed, []);
	assert.match(w.text(), /This is left on this machine: maybe its containers, which docker did not list\.\n$/);
});

test("a failure names a job that may have begun here and takes none away, nor anyone's containers or files", { skip }, async (t) => {
	const w = await world(t, { readHosts: async () => ({ hosts: [{ name: "mini1" }] }), dockerish: { stood: ["pi-dispatch-valkey", "pi-job-1"], makes: ["pi-dispatch-egress-proxy", "pi-job-7"] } });
	mkdirSync(join(w.home, ".pi-dispatch"));
	writeFileSync(join(w.home, ".pi-dispatch", "mine.txt"), "mine");
	const up = w.fake.up;
	w.fake.up = () => { up(); w.fake.there.network.add("pi-job-7-net"); };
	assert.equal(await w.go(), 1);
	assert.deepEqual([...w.fake.there.ps], ["someone-elses", "pi-dispatch-valkey", "pi-job-1", "pi-job-7"]);
	assert.deepEqual([...w.fake.there.network], ["bridge", "pi-job-7-net"]);
	assert.match(w.text(), /This is left on this machine: maybe the job pi-job-7, if it began here \(docker rm -f pi-job-7; docker network rm pi-job-7-net\)\./);
	assert.equal(readFileSync(join(w.home, ".pi-dispatch", "mine.txt"), "utf8"), "mine");

	// With no service of ours nothing here began a job: one that came is another's, and is not spoken of.
	const none = await world(t, { runUp: async () => { none.fake.up(); return 1; }, dockerish: { makes: ["pi-dispatch-egress-proxy", "pi-job-7"] } });
	assert.equal(await none.go(), 1);
	assert.ok(none.fake.there.ps.has("pi-job-7") && !none.text().includes("pi-job-7"), none.text());
});

test("what the worker said of its images goes with it, by this folder and this name, and only once it was a service", { skip }, async (t) => {
	const by = (w) => deploymentOf(w.cwd, "build4").by, volumes = new Map();
	const make = (more) => world(t, { readHosts: async () => ({ hosts: [{ name: "mini1" }] }), dockerish: { volumes }, ...more });
	const w = await make();
	volumes.set(`pi-dispatch-images-${by(w)}-aa`, by(w)).set("pi-dispatch-images-feedbeef-aa", "feedbeef").set("pi-dispatch-valkey-data", null);
	assert.equal(await w.go(), 1);
	assert.deepEqual([...volumes.keys()], ["pi-dispatch-images-feedbeef-aa", "pi-dispatch-valkey-data"]);
	const none = await make({ runUp: async () => 1 });
	volumes.set(`pi-dispatch-images-${by(none)}-aa`, by(none));
	assert.equal(await none.go(), 1);
	assert.equal(volumes.size, 3, "no worker ran here, so none of them is of this join");
});

test("a connection that was cut is made again, before the machine reports and to say that it left", { skip }, async (t) => {
	let last = null;
	const makeClient = (...args) => (last = makeRedisClient(...args));
	let looks = 0;
	const w = await world(t, { makeClient });
	const all = { makeClient, readHosts: async (client) => { looks += 1; if (looks === 2) last.disconnect(); await client.ping(); return { hosts: [...w.live].map((n) => ({ name: n })) }; } };
	assert.equal(await w.go(undefined, all), 0, w.text());
	assert.ok(looks > 2);

	const cut = await world(t);
	assert.equal(await cut.go(undefined, { makeClient, runUp: async () => { last.disconnect(); return 1; } }), 1);
	assert.equal(await db.get(`${JOINED_PREFIX}${cut.user}`), LEFT_AGAIN);

	// While it connects again a command is refused at once, in words of its own: that is no answer either, and not a proxy that did not come up.
	const between = await world(t);
	const refusing = (...args) => { const client = makeRedisClient(...args), { set } = client; client.set = (key, value, ...rest) => (value === "build4" ? Promise.reject(new Error("Stream isn't writeable and enableOfflineQueue options is false")) : set.call(client, key, value, ...rest)); return client; };
	assert.equal(await between.go(undefined, { makeClient: refusing }), 1);
	assert.match(between.text(), /does not answer/);
	assert.doesNotMatch(between.text(), /did not come up here/);
});

test("stopped halfway it takes itself away, and its password is in nothing it prints", { skip }, async (t) => {
	const signal = { aborted: false };
	let password = null;
	const w = await world(t, { signal });
	const runUp = async (argv, { out }) => { password = /VALKEY_PASSWORD="?([^"\n]*)/.exec(readFileSync(join(w.cwd, ".env"), "utf8"))[1]; out(`it printed ${password}\n`); w.fake.up(); signal.aborted = true; return 0; };
	assert.equal(await w.go(undefined, { runUp }), 1);
	assert.ok(w.text().includes(JOIN_REFUSALS.stopped) && w.text().includes("it printed "));
	assert.equal(password.length, 43);
	assert.ok(!w.text().includes(password));
	untouched(w);
});

test("without the proxy of its jobs it does not go on", { skip }, async (t) => {
	const w = await world(t, { dockerish: { makes: [] } });
	assert.equal(await w.go(), 1);
	assert.ok(w.text().includes(JOIN_REFUSALS.up));
	assert.ok(!w.asked.some(([operation]) => operation === "setup-worker-install"));
	untouched(w);
});

test("a file of a name it would write is somebody's, and stays", { skip }, async (t) => {
	for (const name of ["projects.json", "settings.json", "scoped-limits.json", "pause-windows.json"]) {
		const w = await world(t);
		writeFileSync(join(w.cwd, name), "mine");
		assert.equal(await w.go(), 2, name);
		assert.equal(w.said.at(-1), `${JOIN_REFUSALS.folder}\n`);
		assert.equal(readFileSync(join(w.cwd, name), "utf8"), "mine");
	}
});
