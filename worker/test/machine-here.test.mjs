import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { plainAddress, removeWorker, valkeyIsHere } from "../src/machine-here.mjs";
import { ALL_QUADLET_FILES, QUADLET_FILES } from "../src/podman-stack.mjs";
import { runService } from "../src/service.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";

// Issue #1361: whether Valkey is on this machine, which both operations refuse, and that no removal here can be Valkey's.

const OWN = { eth0: [{ address: "192.168.1.5", cidr: "192.168.1.5/24" }, { address: "fe80::1%eth0", cidr: "fe80::1/64" }], docker0: [{ address: "172.17.0.1", cidr: "172.17.0.1/16" }] };
/** What this machine says of the Valkey at `url`, whose name is `addresses`. */
function ask(url, { addresses = null, containers = [], ps = 0, inspect = 0, bins = ["docker"] } = {}) {
	const run = async (_bin, args) => {
		if (args[0] === "ps" && args.includes("--format")) return { code: ps, stdout: "" };
		if (args[0] === "ps") return { code: ps, stdout: containers.map((_, i) => `c${i}`).join("\n") };
		return { code: inspect, stdout: containers.map((ip) => `${ip}\n\n`).join("") };
	};
	return valkeyIsHere({ url, home: null, run, bins, interfaces: () => OWN, lookup: async (host) => (addresses ?? [host]).map((address) => ({ address })) });
}

test("an address one way, however it is written", () => {
	for (const [a, b] of [["[::1]", "::1"], ["::ffff:192.168.1.5", "192.168.1.5"], ["[::FFFF:C0A8:105]", "192.168.1.5"], ["0:0:0:0:0:ffff:c0a8:0105", "192.168.1.5"], ["fe80::1%eth0", "fe80::1"], ["2001:0db8:0::1", "2001:db8::1"], ["valkey.example", "valkey.example"]]) assert.equal(plainAddress(a), b);
});

test("a Valkey on this machine is known by any spelling of its address, and by any container here that has it", async () => {
	for (const url of ["redis://127.0.0.1:6379", "redis://localhost:6379", "redis://[::1]:6379", "redis://[::ffff:127.0.0.1]:6379", "redis://127.9.9.9", "redis://0.0.0.0:6379", "redis://[::]:6379", "redis://192.168.1.5:6379", "redis://[::ffff:192.168.1.5]:6379", "redis://[::ffff:c0a8:105]:6379", "unix:///run/valkey.sock"]) assert.equal(await ask(url), true, url);
	assert.equal(await ask("redis://hub.example:6379", { addresses: ["127.0.1.1"] }), true, "a name of its own in the hosts file");
	assert.equal(await ask("redis://172.17.0.9:6379", { containers: ["172.17.0.4", "172.17.0.9"] }), true, "a container's own address, whatever it is called");
	assert.equal(await ask("redis://192.168.1.9:6379"), false);
	assert.equal(await ask("redis://valkey.example:6379", { addresses: ["192.168.1.9", "192.168.1.5"] }), true, "one of its addresses");
});

test("where it cannot be told, it is not known", async () => {
	assert.equal(await ask("redis://172.17.0.9:6379", { containers: ["172.17.0.4"] }), null, "behind a bridge of this machine, and nobody's that says so");
	assert.equal(await ask("redis://192.168.1.9:6379", { ps: 1 }), null);
	assert.equal(await ask("redis://192.168.1.9:6379", { containers: ["172.17.0.4"], inspect: 1 }), null);
	assert.equal(await ask("not an address"), null);
	assert.equal(await ask("redis://[fe80::1%25eth0]:6379"), null);
	assert.equal(await valkeyIsHere({ url: "redis://gone.example", home: null, run: async () => ({ code: 0, stdout: "" }), interfaces: () => OWN, lookup: async () => { throw new Error("ENOTFOUND"); } }), null);
});

test("the worker's service goes through the real uninstall, and Valkey's units stay", async () => {
	const home = tempDir("machine-here-"), dir = join(home, ".config", "containers", "systemd");
	mkdirSync(dir, { recursive: true });
	for (const q of ALL_QUADLET_FILES) writeFileSync(join(dir, q.file), "[Unit]\n");
	const ran = [];
	const world = { platform: "linux", home };
	const serviceDeps = { env: { XDG_RUNTIME_DIR: home, DBUS_SESSION_BUS_ADDRESS: "unix:path=/x" }, cwd: home, platform: "linux", home, euid: 1001, spawn: (bin, args) => { ran.push([bin, ...args].join(" ")); const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter() }); setImmediate(() => child.emit("close", 0)); return child; } };
	const said = [];
	const got = await removeWorker({ state: async () => ({ installed: false }), runService: (argv, deps) => runService(argv, { ...deps, out: (t) => said.push(t), err: (t) => said.push(t) }), serviceDeps, world });
	assert.equal(got, "done", said.join(""));
	const left = ALL_QUADLET_FILES.filter((q) => existsSync(join(dir, q.file))).map((q) => q.file).sort();
	assert.deepEqual(left, [QUADLET_FILES.valkey.file, QUADLET_FILES.valkeyNetwork.file].sort());
	assert.ok(!ran.some((line) => line.includes("valkey")), ran.join("\n"));
	assert.equal(await removeWorker({ state: async () => ({ installed: false }), runService: async () => { throw new Error("nothing is left"); }, serviceDeps, world }), "nothing");
});
