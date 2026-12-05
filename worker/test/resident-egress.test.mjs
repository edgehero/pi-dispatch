import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mock, test } from "node:test";
import { tempDir } from "./helpers/temp-dir.mjs";
import { GRANTS_TARGET } from "../src/egress-proxy-state.mjs";
import { NETNS_KEEPER } from "../src/netns-keeper.mjs";
import { renderPrivateInclude } from "../src/private-endpoints.mjs";
import { RESIDENT_EGRESS_STEP_MS, makeResidentEgress, residentProbeAddress } from "../src/resident-egress.mjs";
import { validateResidents } from "../src/residents.mjs";

// A resident's egress (issue #1136, DES-RESIDENT-SUPERVISOR "Egress", DES-PRIVATE-ENDPOINT-GRANTS): its own network with
// the proxy on it, its grant (the resident marker, its hosts, its endpoint ids) read back through the SHIPPED helper, the
// grant removed before the network, the running proxy's include held to the static resident lines, and the re-attach.

const IMAGE = `ghcr.io/acme/triage@sha256:${"a".repeat(64)}`;
const NETWORK = "pi-resident-triage-net";
const HELPER = new URL("../../deploy/egress-endpoint-grant", import.meta.url);
const RULES = "http_port 3128\ninclude /etc/pi-dispatch/private/private-endpoints.conf\nhttp_access allow CONNECT allowed\n";
const entry = (over = {}) => validateResidents({ triage: { purpose: "p", image: IMAGE, command: "/triage", folder: "/srv/triage", worker: "mini2", venue: "local", egress: ["api.github.com", "hooks.example.com"], privateEndpoints: ["bench-device"], ...over } }, "t.json").triage;

/**
 * A fake runtime: the proxy's rules and include by `exec ... cat`, the helper's read back run by bash against the real
 * grant folder (`state.helper` false answers ERR to every line, as a helper from before the residents does), the proxy's
 * address on the network (`attached`), the netns keeper's state (`state.keeper`, none by default), `network disconnect`
 * answering `state.disconnectCode` (or never, with `state.hang`, until it is killed), and every other network step
 * answered 0. `steps` records the verbs, `grantsAtRm` how many grant files the folder held when `network rm` ran, and
 * `killed` the signals a step was killed with.
 */
function runtime({ dir, rules = RULES, include = renderPrivateInclude([]), attached = true, oldHelper = false }) {
	const steps = [];
	const grantsAtRm = [];
	const killed = [];
	const state = { attached, address: "192.168.150.2", helper: !oldHelper, keeper: null, disconnectCode: 0, hang: false };
	const spawnFn = (bin, args) => {
		steps.push([bin, ...args]);
		const child = new EventEmitter();
		child.stdout = new EventEmitter();
		child.stdout.setEncoding = () => {};
		child.kill = (signal) => {
			killed.push(signal);
			queueMicrotask(() => child.emit("close", null));
		};
		const answer = (code, stdout = "") =>
			queueMicrotask(() => {
				if (stdout) child.stdout.emit("data", stdout);
				child.emit("close", code);
			});
		// The helper's read back answers what it is asked on stdin; every other step answers at once.
		child.stdin = {
			on: () => {},
			write: () => {},
			end: (input = "") => {
				if (!(args[0] === "exec" && args.includes("--user"))) return;
				// A helper from before the residents knows only `<address> <id>` and answers ERR to everything else.
				if (!state.helper) return answer(0, String(input).split("\n").filter(Boolean).map(() => "ERR").join("\n") + "\n");
				const script = readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${dir}`);
				const res = spawnSync("bash", ["-c", script], { input, encoding: "utf8" });
				answer(res.status ?? 1, res.stdout);
			},
		};
		if (args[0] === "exec" && args.includes("--user")) return child;
		if (args[0] === "exec") answer(args.at(-1).endsWith("squid.conf") ? (rules === null ? 1 : 0) : include === null ? 1 : 0, args.at(-1).endsWith("squid.conf") ? rules ?? "" : include ?? "");
		else if (args[0] === "inspect" && args.at(-1) === NETNS_KEEPER) answer(state.keeper === null ? 1 : 0, state.keeper ?? "");
		else if (args[0] === "inspect") answer(0, JSON.stringify(state.attached ? { [NETWORK]: { IPAddress: state.address, IPPrefixLen: 24 } } : { bridge: { IPAddress: "172.17.0.2", IPPrefixLen: 16 } }));
		else if (args[0] === "info") answer(0, JSON.stringify({ ServerVersion: "27.4.0", OperatingSystem: "Docker Desktop" }));
		else if (args[0] === "network" && args[1] === "disconnect") {
			if (state.hang) return child;
			if (state.disconnectCode === 0) state.attached = false;
			answer(state.disconnectCode);
		} else {
			if (args[0] === "network" && args[1] === "rm") grantsAtRm.push(readdirSync(dir).length);
			if (args[0] === "network" && args[1] === "connect") state.attached = true;
			answer(0);
		}
		return child;
	};
	return { spawnFn, steps, grantsAtRm, state, killed };
}

test("open: the network, the proxy on it, then the resident's grant (marker, hosts, endpoint ids), read back through the shipped helper (#1136)", async () => {
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const egress = makeResidentEgress({ armed: true, proxy: "pi-dispatch-egress-proxy", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } } });
	assert.deepEqual(await egress.open("local", entry()), { ok: true });
	assert.equal(readFileSync(join(dir, "192.168.150.2"), "utf8"), `network ${NETWORK}\nresident triage\nhost api.github.com\nhost hooks.example.com\nbench-device\n`);
	const verbs = rt.steps.map((s) => s.slice(1, 3).join(" "));
	assert.ok(verbs.indexOf("network create") < verbs.indexOf("network connect"), "the network, then the proxy on it");
	assert.ok(rt.steps.some((s) => s.includes("--internal") && s.includes(NETWORK)), "an --internal network of the resident's own name");
	assert.ok(verbs.lastIndexOf("exec -i") > verbs.indexOf("network connect"), "the read back after the attach");
	assert.equal(verbs.at(-1), "exec -i", "the read back is open's last step: it answers, and the container may start, only once the grant reads back");
	// A resident with no host and no endpoint still gets its marker: it reaches nothing, never all the allowlist admits.
	const bare = tempDir("resident-grants-");
	const rt2 = runtime({ dir: bare });
	const e2 = makeResidentEgress({ armed: true, proxy: "p", venues: { local: { bin: "docker", spawnFn: rt2.spawnFn, grantsDir: bare } } });
	assert.deepEqual(await e2.open("local", entry({ egress: undefined, privateEndpoints: undefined })), { ok: true });
	assert.equal(readFileSync(join(bare, "192.168.150.2"), "utf8"), `network ${NETWORK}\nresident triage\n`);
});

test("close removes the grant BEFORE the network, so a freed subnet never meets a grant naming one of its addresses (#1136)", async () => {
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const egress = makeResidentEgress({ armed: true, proxy: "pi-dispatch-egress-proxy", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } } });
	await egress.open("local", entry());
	rt.grantsAtRm.length = 0;
	await egress.close("local", "triage");
	assert.deepEqual(rt.grantsAtRm, [0], "the folder held no grant when the network was removed");
	assert.deepEqual(readdirSync(dir), []);
});

test("ready: the running proxy's rules must include the private include and that include must end with the resident lines; PI_EGRESS=0 is egress-off (#1136)", async () => {
	const dir = tempDir("resident-grants-");
	const ready = async (opts) => makeResidentEgress({ armed: true, proxy: "p", venues: { local: { bin: "docker", spawnFn: runtime({ dir, ...opts }).spawnFn, grantsDir: dir } } }).ready("local");
	assert.deepEqual(await ready({}), { ok: true });
	assert.deepEqual(await ready({ include: "# rendered before residents\n" }), { ok: false, reason: "egress-not-ready", why: "include-predates-residents" });
	assert.deepEqual(await ready({ rules: "http_port 3128\nhttp_access allow CONNECT allowed\n" }), { ok: false, reason: "egress-not-ready", why: "rules-predate-include" });
	assert.deepEqual(await ready({ rules: null }), { ok: false, reason: "egress-not-ready", why: "rules-unread" });
	assert.deepEqual(await ready({ include: null }), { ok: false, reason: "egress-not-ready", why: "include-unread" });
	// The include holds the lines but the helper predates them: every resident question would answer ERR, and a resident
	// would reach what the allowlist admits. The probe grant asks it, and is gone afterwards.
	assert.deepEqual(await ready({ oldHelper: true }), { ok: false, reason: "egress-not-ready", why: "helper-predates-residents" });
	assert.deepEqual(readdirSync(dir), [], "the probe grant is removed");
	assert.deepEqual(await makeResidentEgress({ armed: false, proxy: "p", venues: {} }).ready("local"), { ok: false, reason: "egress-off" });
});

test("reattach: a proxy still on the network asks nothing more; one that lost it is connected again and the grant written at its address (#1136)", async () => {
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const egress = makeResidentEgress({ armed: true, proxy: "pi-dispatch-egress-proxy", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } } });
	await egress.open("local", entry());
	assert.deepEqual(await egress.reattach("local", entry()), { reattached: false, ok: true });
	rt.state.attached = false;
	writeFileSync(join(dir, "192.168.150.2"), "network gone\n");
	const before = rt.steps.length;
	assert.deepEqual(await egress.reattach("local", entry()), { reattached: true, ok: true });
	assert.ok(rt.steps.slice(before).some((s) => s[1] === "network" && s[2] === "connect" && s[3] === NETWORK));
	assert.match(readFileSync(join(dir, "192.168.150.2"), "utf8"), /^network pi-resident-triage-net\nresident triage\n/);
	assert.ok(existsSync(join(dir, "192.168.150.2")));
});

test("reattach: a proxy still on the network whose grant is not the resident's own (lost, or left at an address it no longer holds) is granted again where it sits, audited as reattached (#1136)", async () => {
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const egress = makeResidentEgress({ armed: true, proxy: "pi-dispatch-egress-proxy", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } } });
	await egress.open("local", entry());
	const own = readFileSync(join(dir, "192.168.150.2"), "utf8");
	// The marker gone from the file: the resident's requests would read as a job's.
	writeFileSync(join(dir, "192.168.150.2"), `network ${NETWORK}\n`);
	assert.deepEqual(await egress.reattach("local", entry()), { reattached: true, ok: true });
	assert.equal(readFileSync(join(dir, "192.168.150.2"), "utf8"), own);
	// The proxy restarted at another address on the same network: its grant is written there.
	rt.state.address = "192.168.150.3";
	const before = rt.steps.length;
	assert.deepEqual(await egress.reattach("local", entry()), { reattached: true, ok: true });
	assert.equal(readFileSync(join(dir, "192.168.150.3"), "utf8"), own);
	assert.ok(!existsSync(join(dir, "192.168.150.2")), "the grant at the address it left is gone");
	assert.ok(!rt.steps.slice(before).some((s) => s[1] === "network" && s[2] === "connect"), "still attached: nothing is connected again");
	// A grant that reads back changed hosts is not the entry's either.
	assert.deepEqual(await egress.reattach("local", entry({ egress: ["api.github.com"] })), { reattached: true, ok: true });
	assert.deepEqual(await egress.reattach("local", entry({ egress: ["api.github.com"] })), { reattached: false, ok: true }, "and once written, it holds");
});

/** A resident whose grant stops holding after its start: the helper answers ERR, and the marker is gone from its file. */
async function grantStopsHolding({ venue = "local", bin = "docker", readRuntime }) {
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const logs = [];
	const egress = makeResidentEgress({ armed: true, proxy: "pi-dispatch-egress-proxy", venues: { [venue]: { bin, spawnFn: rt.spawnFn, grantsDir: dir, ...(readRuntime ? { readRuntime } : {}) } }, log: (event, fields) => logs.push([event, fields]) });
	assert.deepEqual(await egress.open(venue, entry({ venue })), { ok: true });
	rt.state.helper = false;
	writeFileSync(join(dir, "192.168.150.2"), `network ${NETWORK}\n`);
	return { dir, rt, logs, egress, from: rt.steps.length };
}
const disconnects = (steps) => steps.filter((s) => s[1] === "network" && s[2] === "disconnect");

test("reattach: a grant that does not hold takes the proxy off through the detach gate, on the venue's admitted runtime: a keeper that does not hold disconnects nothing, and it is said (#1152)", async () => {
	// A rootless Podman 4.x, as the venue was admitted on, whose rootless network keeper is not running: a disconnect of the
	// running proxy there tears the account's network namespace down (issue #458), so the gate refuses it.
	const asked = [];
	const { dir, rt, logs, egress, from } = await grantStopsHolding({ venue: "podman", bin: "podman", readRuntime: async () => (asked.push("runtime"), { podman: true, rootless: true, version: "4.9.3" }) });
	assert.deepEqual(await egress.reattach("podman", entry({ venue: "podman" })), { reattached: false, ok: false, why: "grant-unreadable", detach: "blocked" });
	const after = rt.steps.slice(from);
	assert.deepEqual(asked, ["runtime"], "the venue's own runtime, not a read of its own");
	assert.ok(!after.some((s) => s[1] === "info"), "no runtime read beside it");
	assert.ok(after.some((s) => s[1] === "inspect" && s.at(-1) === NETNS_KEEPER), "the keeper read at that instant");
	assert.deepEqual(disconnects(after), [], "nothing is disconnected");
	assert.equal(rt.state.attached, true, "the proxy stays on the network");
	assert.deepEqual(readdirSync(dir), [], "without the resident's grant");
	assert.deepEqual(logs.filter(([event]) => event === "resident_egress_detach_blocked"), [["resident_egress_detach_blocked", { network: NETWORK, reason: "keeper-not-holding" }]]);
});

test("reattach: a disconnect that does not exit 0 is read and said, and each step of the detach is bounded (#1152)", async () => {
	// Docker Engine, which the gate lets through after its own read of the runtime (no admitted runtime handed in).
	const failed = await grantStopsHolding({});
	failed.rt.state.disconnectCode = 1;
	assert.deepEqual(await failed.egress.reattach("local", entry()), { reattached: false, ok: false, why: "grant-unreadable", detach: "failed" });
	const after = failed.rt.steps.slice(failed.from);
	assert.ok(after.findIndex((s) => s[1] === "info") < after.findIndex((s) => s[1] === "network" && s[2] === "disconnect"), "the gate asked first");
	assert.deepEqual(disconnects(after), [["docker", "network", "disconnect", "-f", NETWORK, "pi-dispatch-egress-proxy"]]);
	assert.deepEqual(failed.logs.filter(([event]) => event === "resident_egress_detach_blocked"), [["resident_egress_detach_blocked", { network: NETWORK, reason: "disconnect-failed" }]]);
	// A disconnect that never answers is killed at the step's bound, and reads as one that failed.
	const hung = await grantStopsHolding({});
	hung.rt.state.hang = true;
	mock.timers.enable({ apis: ["setTimeout"] });
	try {
		const answer = hung.egress.reattach("local", entry());
		for (let i = 0; i < 200 && disconnects(hung.rt.steps.slice(hung.from)).length === 0; i++) await new Promise((resolve) => setImmediate(resolve));
		assert.equal(disconnects(hung.rt.steps.slice(hung.from)).length, 1, "the disconnect was sent");
		mock.timers.tick(RESIDENT_EGRESS_STEP_MS - 1);
		assert.deepEqual(hung.rt.killed, [], "not before the bound");
		mock.timers.tick(1);
		assert.deepEqual(await answer, { reattached: false, ok: false, why: "grant-unreadable", detach: "failed" });
		assert.deepEqual(hung.rt.killed, ["SIGKILL"]);
	} finally {
		mock.timers.reset();
	}
	// One taken off: the resident reaches nothing until a check writes its grant again, and no detach is said.
	const off = await grantStopsHolding({});
	assert.deepEqual(await off.egress.reattach("local", entry()), { reattached: false, ok: false, why: "grant-unreadable" });
	assert.equal(off.rt.state.attached, false);
	assert.deepEqual(off.logs.filter(([event]) => event === "resident_egress_detach_blocked"), []);
	// The next check connects it again and writes the grant where it sits.
	off.rt.state.helper = true;
	assert.deepEqual(await off.egress.reattach("local", entry()), { reattached: true, ok: true });
});

test("every network disconnect in worker/src is egress.mjs's detachEndpoints, behind the detach gate: no caller spells its own (#1152)", () => {
	const dir = new URL("../src/", import.meta.url);
	const spelled = readdirSync(dir)
		.filter((file) => file.endsWith(".mjs"))
		.filter((file) => /["']disconnect["']/.test(readFileSync(new URL(file, dir), "utf8")));
	assert.deepEqual(spelled, ["egress.mjs"]);
});

test("ready: each probe takes an address of its own in 0.0.0.0/8, never 0.0.0.0, and two callers at once share one read (#1136)", async () => {
	const seen = new Set();
	for (let i = 0; i < 200; i++) {
		const address = residentProbeAddress();
		assert.match(address, /^0\.\d{1,3}\.\d{1,3}\.\d{1,3}$/);
		assert.notEqual(address, "0.0.0.0");
		seen.add(address);
	}
	assert.ok(seen.size > 190, "addresses differ from call to call");
	let calls = 0;
	assert.equal(residentProbeAddress(() => (calls++ === 0 ? Buffer.from([0, 0, 0]) : Buffer.from([0, 0, 7]))), "0.0.0.7", "an all-zero draw is drawn again");
	// Two callers at once (two residents' first starts, or doctor beside the worker): one probe, one answer for both.
	const dir = tempDir("resident-grants-");
	const rt = runtime({ dir });
	const probes = [];
	const egress = makeResidentEgress({ armed: true, proxy: "p", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } }, probeAddress: () => (probes.push(1), `0.0.${probes.length}.1`) });
	const [a, b] = await Promise.all([egress.ready("local"), egress.ready("local")]);
	assert.deepEqual([a, b], [{ ok: true }, { ok: true }]);
	assert.equal(probes.length, 1, "one probe for both");
	assert.equal(rt.steps.filter((s) => s[1] === "exec" && s[2] === "-i").length, 1);
	assert.deepEqual(readdirSync(dir), []);
	// The helper's address rule takes a probe address: the shipped helper answers OK for its marker there.
	const probeDir = tempDir("resident-grants-");
	writeFileSync(join(probeDir, "0.12.34.56"), "network pi-dispatch-resident-probe\nresident probe\n");
	const script = readFileSync(HELPER, "utf8").replace(`grants=${GRANTS_TARGET}`, `grants=${probeDir}`);
	assert.equal(spawnSync("bash", ["-c", script], { input: "0.12.34.56 0.0.0.0 resident\n", encoding: "utf8" }).stdout, "OK\n");
});

test("a probe grant a crash left is removed by the boot's grant sweep: its network is no live network (#1136)", async () => {
	const { sweepGrants } = await import("../src/endpoint-grants.mjs");
	const dir = tempDir("resident-grants-");
	writeFileSync(join(dir, "0.9.8.7"), "network pi-dispatch-resident-probe\nresident probe\n");
	writeFileSync(join(dir, "192.168.150.2"), `network ${NETWORK}\nresident triage\n`);
	assert.deepEqual(sweepGrants({ dir, live: new Set([NETWORK]) }), ["0.9.8.7"]);
});

test("open: the model endpoints the entry's models dial join its grant, and an include without their lines refuses the open (#1219)", async () => {
	const dir = tempDir("resident-grants-");
	const ollama = { id: "ollama", host: "host.docker.internal", port: 11434 };
	const rt = runtime({ dir, include: renderPrivateInclude([], { modelEndpoints: [ollama] }) });
	const egress = makeResidentEgress({ armed: true, proxy: "p", venues: { local: { bin: "docker", spawnFn: rt.spawnFn, grantsDir: dir } }, modelEndpointIdsOf: () => ["ollama"] });
	assert.deepEqual(await egress.ready("local"), { ok: true });
	assert.deepEqual(await egress.open("local", entry()), { ok: true });
	assert.equal(readFileSync(join(dir, "192.168.150.2"), "utf8"), `network ${NETWORK}\nresident triage\nhost api.github.com\nhost hooks.example.com\nbench-device\nollama\n`, "after the entry's own private endpoints");
	assert.deepEqual(await egress.reattach("local", entry()), { reattached: false, ok: true }, "the grant read back is the one open wrote");
	// The running proxy's include predates the endpoint: refused before anything is made.
	const stale = tempDir("resident-grants-");
	const rt2 = runtime({ dir: stale });
	const logged = [];
	const e2 = makeResidentEgress({ armed: true, proxy: "p", venues: { local: { bin: "docker", spawnFn: rt2.spawnFn, grantsDir: stale } }, modelEndpointIdsOf: () => ["ollama"], log: (event, f) => logged.push([event, f]) });
	assert.deepEqual(await e2.ready("local"), { ok: true });
	const before = rt2.steps.length;
	assert.deepEqual(await e2.open("local", entry()), { ok: false, why: "include-predates-model-endpoints" });
	assert.equal(rt2.steps.length, before, "no network or grant made");
	assert.deepEqual(logged, [["resident_model_endpoint_not_rendered", { name: "triage", ids: ["ollama"] }]]);
});
