/**
 * What a rename and a retirement ask and do on this machine itself (issue #1361): whether Valkey is here, whose proxy runs, the
 * worker's service, and the removals `pi-dispatch machine finish` makes. Each removal is by one exact name of this project's, and
 * none of them can be Valkey's.
 */
import { lookup as dnsLookup } from "node:dns/promises";
import * as nodeFs from "node:fs";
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

/**
 * Whether the Valkey this deployment dials is on this machine: true, false, or null where that cannot be told, which both
 * operations refuse. True for a loopback name or a socket, for an address of this machine's own, and wherever pi-dispatch's own
 * Valkey is installed here, whatever the URL says: a machine that holds a Valkey never goes by a button.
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
	if (host === "" || isLoopbackHost(host)) return true;
	let addresses;
	try { addresses = (await bounded(lookup(host.replace(/^\[|\]$/g, ""), { all: true }), LOOKUP_MS)).map((a) => a.address); } catch { return null; }
	const own = new Set(Object.values(interfaces()).flat().map((i) => i?.address));
	return addresses.length === 0 ? null : addresses.some((a) => own.has(a) || isLoopbackHost(a));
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
