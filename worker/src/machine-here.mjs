/**
 * What a rename and a retirement ask and do on this machine itself (issue #1361): whether Valkey is here, whose proxy runs, the
 * worker's service, and the removals `pi-dispatch machine finish` makes. Each removal is by one exact name of this project's, and
 * none of them can be Valkey's.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import * as nodeFs from "node:fs";
import { BlockList, isIP } from "node:net";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { DEFAULT_EGRESS_PROXY } from "./egress.mjs";
import { metricsTimerNow, metricsTimerPaths, METRICS_LABEL, METRICS_UNIT } from "./machine-ops.mjs";
import { ALL_QUADLET_FILES, QUADLET_FILES } from "./podman-stack.mjs";
import { isLoopbackHost } from "./valkey-auth.mjs";

const VALKEY_CONTAINER = QUADLET_FILES.valkey.container;
const LOOKUP_MS = 3_000;
const bounded = (promise, ms) => new Promise((resolve, reject) => {
	const timer = setTimeout(() => reject(new Error("no answer")), ms);
	Promise.resolve(promise).then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); reject(e); });
});

/** An address one way: no brackets, no zone, the shortest IPv6, and an IPv4 one inside it as itself. */
export function plainAddress(address) {
	const bare = String(address).replace(/^\[|\]$/g, "").replace(/%.*$/, "").toLowerCase();
	if (isIP(bare) !== 6) return bare;
	const short = new URL(`http://[${bare}]`).hostname.slice(1, -1);
	const inside = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(short);
	return inside ? inside.slice(1).flatMap((h) => [parseInt(h, 16) >> 8, parseInt(h, 16) & 255]).join(".") : short;
}
const NOWHERE = new Set(["0.0.0.0", "::"]);
const isOwn = (address) => NOWHERE.has(address) || isLoopbackHost(address) || /^127\./.test(address);
/** Interfaces a container runtime makes: what is behind one is on this machine, whoever's it is. */
const BRIDGE = /^(?:docker|br-|podman|cni|veth|virbr|bridge|vmenet)/;
/** Whether `address` is behind a bridge of this machine, by the bridge's own network. */
function behindBridge(address, all) {
	const list = new BlockList();
	for (const [name, rows] of Object.entries(all)) if (BRIDGE.test(name)) for (const r of rows ?? []) {
		const bits = Number(String(r.cidr ?? "").split("/")[1]);
		if (Number.isInteger(bits)) list.addSubnet(String(r.address).replace(/%.*$/, ""), bits, isIP(r.address) === 6 ? "ipv6" : "ipv4");
	}
	return isIP(address) !== 0 && list.check(address, isIP(address) === 6 ? "ipv6" : "ipv4");
}

/**
 * Whether the Valkey this deployment dials is on this machine: true, false, or null where that cannot be told, which both
 * operations refuse. True for a loopback name or a socket, for an address of this machine's own, and wherever pi-dispatch's own
 * Valkey is installed here, whatever the URL says: a machine that holds a Valkey never goes by a button. True too for the address of
 * a container here, whatever it is called; one behind a bridge of this machine that no container says is its own is not known.
 */
export async function valkeyIsHere({ url, home, fs = nodeFs, run, bins = [], lookup = dnsLookup, interfaces = networkInterfaces }) {
	if (home && fs.existsSync(join(home, ".config", "containers", "systemd", QUADLET_FILES.valkey.file))) return true;
	for (const bin of bins) {
		const seen = await run(bin, ["ps", "-a", "--filter", `name=${VALKEY_CONTAINER}`, "--format", "{{.Names}}"]);
		if (seen.code !== 0) return null;
		if (String(seen.stdout).split("\n").some((n) => n.trim() === VALKEY_CONTAINER)) return true;
	}
	let host;
	try {
		const u = new URL(url);
		if (!["redis:", "rediss:", "valkey:", "valkeys:"].includes(u.protocol)) return true;
		host = u.hostname;
	} catch { return null; }
	if (host === "" || isOwn(plainAddress(host))) return true;
	let addresses;
	try { addresses = (await bounded(lookup(plainAddress(host), { all: true }), LOOKUP_MS)).map((a) => plainAddress(a.address)); } catch { return null; }
	const all = interfaces();
	const own = new Set(Object.values(all).flat().map((i) => plainAddress(i?.address)));
	if (addresses.length === 0) return null;
	if (addresses.some((a) => own.has(a) || isOwn(a))) return true;
	for (const bin of bins) {
		const ids = await run(bin, ["ps", "-aq", "--no-trunc"]);
		if (ids.code !== 0) return null;
		const list = String(ids.stdout).split("\n").map((l) => l.trim()).filter(Boolean);
		if (list.length === 0) continue;
		const seen = await run(bin, ["inspect", "--format", "{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{println .GlobalIPv6Address}}{{end}}", ...list]);
		if (seen.code !== 0) return null;
		const theirs = new Set(String(seen.stdout).split("\n").map((l) => l.trim()).filter(Boolean).map(plainAddress));
		if (addresses.some((a) => theirs.has(a))) return true;
	}
	return addresses.some((a) => behindBridge(a, all)) ? null : false;
}

/** The runtimes that hold this deployment's egress proxy, running or not: Docker's by a mount of this folder, Podman's by its unit. */
export async function proxiesHere({ dir, home, fs = nodeFs, run, bins = [], realpath = nodeFs.realpathSync }) {
	const found = [];
	if (bins.includes("docker")) {
		const seen = await run("docker", ["inspect", "--format", "{{range .Mounts}}{{println .Source}}{{end}}", DEFAULT_EGRESS_PROXY]);
		let folder = dir;
		try { folder = realpath(dir); } catch { /* the folder as it is named */ }
		if (seen.code === 0 && String(seen.stdout).split("\n").some((s) => s.trim() === `${folder}/deploy/egress-proxy.conf` || s.trim().endsWith(`${folder}/deploy/egress-proxy.conf`))) found.push("docker");
	}
	if (home && fs.existsSync(join(home, ".config", "containers", "systemd", QUADLET_FILES.proxy.file))) found.push("podman");
	return found;
}

/** Docker's proxy container, by its one name. Podman's went with the worker's service (`doUninstall`). */
export async function removeProxies(world) {
	if (!(await proxiesHere(world)).includes("docker")) return "nothing";
	return (await world.run("docker", ["rm", "-f", DEFAULT_EGRESS_PROXY])).code === 0 ? "done" : "failed";
}

/** The podman venue's units here that are not Valkey's: they go with the worker, or after it where a removal was cut short. */
const stackLeft = ({ platform, home, fs = nodeFs }) => platform === "linux" && ALL_QUADLET_FILES.some((q) => q !== QUADLET_FILES.valkey && q !== QUADLET_FILES.valkeyNetwork && fs.existsSync(join(home, ".config", "containers", "systemd", q.file)));

/** The worker's service, stopped and removed through `service uninstall`, Valkey's units kept. */
export async function removeWorker({ state, runService, serviceDeps, world }) {
	const seen = await state();
	if (!seen.installed && !stackLeft(world)) return "nothing";
	return (await runService(["uninstall"], { ...serviceDeps, keepValkey: true, out: () => {}, err: () => {} })) === 0 ? "done" : "failed";
}

/** Our metrics timer and no other's. */
export async function removeTimer({ platform, home, fs = nodeFs, uid, run }) {
	if (!["linux", "darwin"].includes(platform)) return "nothing";
	const now = metricsTimerNow({ platform, home, fs });
	if (now.foreign || !now.on) return "nothing";
	if (platform === "linux") await run("systemctl", ["--user", "disable", "--now", `${METRICS_UNIT}.timer`]);
	else await run("/bin/launchctl", ["bootout", `gui/${uid}/${METRICS_LABEL}`]);
	for (const path of metricsTimerPaths({ platform, home })) fs.rmSync(path, { force: true });
	if (platform === "linux") await run("systemctl", ["--user", "daemon-reload"]);
	return "done";
}
