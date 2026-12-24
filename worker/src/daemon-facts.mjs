/**
 * daemon-facts.mjs -- what a container runtime's own `info` says, parsed (issue #452, gate round 3).
 *
 * A LEAF, importing nothing of this project's, and that is its reason to exist: the parsers the local venue decides its
 * job user with (`parseDaemonFacts`) and the podman venue decides its observations with (`parsePodmanInfo`) are also
 * what the network detach gate (`netns-keeper.mjs`) reads the runtime with, and that gate is used by `egress.mjs`, which
 * `job-user.mjs` and `backend-podman.mjs` sit above. Moved here unchanged and re-exported from both, so every existing
 * importer and test is untouched and there is still ONE copy of each rule.
 */

/**
 * The one daemon read. `{{json .}}` rather than a narrow template, deliberately and against `DOCKER_ENDPOINT_ARGS`'
 * rule, for a measured reason: a template field one runtime lacks is a TEMPLATE ERROR on the client, exactly what "no
 * daemon" and Podman's docker emulation also produce, while a missing key in a parsed body is just `null`. The body
 * carries proxy settings and storage paths, so it is parsed here, reduced to the facts below, and never logged or
 * returned.
 */
export const DAEMON_FACTS_ARGS = Object.freeze(["info", "--format={{json .}}"]);
export const DAEMON_FACTS_MAX_BUFFER = 256 * 1024;
// Longer than the endpoint read's 5 s: `docker info` counts containers and images, and on a busy host it is the slow
// one. A per-job `unknown` retries the job, so a bound the host routinely misses would retry every job forever. Boot
// is bounded separately (`settleWithin`), and a read still in flight there is joined by the first job.
export const DAEMON_FACTS_TIMEOUT_MS = 15_000;

// Podman's compat API has hard-coded this since v2 (pkg/api/handlers/compat/info.go); Docker CE packages say
// "Community Engine" and Docker Desktop omits the key (measured). Used only to withhold credit, never to grant it.
export const PODMAN_PRODUCT_LICENSE = "Apache-2.0";

/**
 * What a `docker info --format={{json .}}` answer says: `{ facts }`, `{ unreachable: true }`, or `null` when no line
 * parses to either shape.
 *
 * NO DAEMON IS NOT A SHAPE. When the CLI's `/info` request fails, the docker CLI still exits 0 under `--format` and
 * prints a Docker-shaped body with every server field empty and the error in `ServerErrors` (measured on 27.5.1
 * against a missing socket). From 28.1 a CONNECTION failure exits non-zero instead, which the reader already treats
 * as transient, but any other `/info` failure (an authorization plugin, an API version mismatch) still exits 0 with
 * `ServerErrors` on every version (source). Read as facts, that body has no rootless marker and decides `worker`, so it is
 * recognised FIRST: a non-empty `ServerErrors` is `unreachable` (the error text is never read), and a Docker-shaped
 * body with no `ServerVersion` is no shape at all. A daemon that answers `/info` always sets `ServerVersion`
 * (Docker and Podman's compat handler, source).
 *
 * TWO SHAPES, both measured. The real docker CLI against any daemon (Docker, or Podman's compat socket) prints the
 * Docker shape. Podman's docker emulation (podman-docker) prints Podman's own (`host.security.rootless`,
 * `host.serviceIsRemote`, `host.remoteSocket.path`), and that is the only facts source on that route, because it
 * resolves no docker context.
 *
 * `bounds` is `null` whenever the daemon is Podman: its compat `PidsLimit` is hard-coded true and `MemoryLimit`
 * follows the root cgroup's controllers, not whether a container's bounds apply (source; measured on a rootless host
 * reporting both true while applying neither). CPU is never read: rootful Podman reports `CpuCfsQuota: false` while
 * applying `--cpus` (measured).
 */
export function parseDaemonFacts(output) {
	const lines = String(output ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	for (let i = lines.length - 1; i >= 0; i--) {
		let body;
		try {
			body = JSON.parse(lines[i]);
		} catch {
			continue;
		}
		if (!body || typeof body !== "object" || Array.isArray(body)) continue;
		if (Array.isArray(body.ServerErrors) && body.ServerErrors.length > 0) return { unreachable: true };
		if (body.host && typeof body.host === "object") {
			const rootless = body.host.security?.rootless;
			const selinux = body.host.security?.selinuxEnabled;
			const path = body.host.remoteSocket?.path;
			return { facts: {
				shape: "podman",
				podman: true,
				os: typeof body.host.os === "string" ? body.host.os : null,
				rootless: typeof rootless === "boolean" ? rootless : null,
				// Issue #355. Podman's own shape says it outright, so a missing or odd value is no fact rather than `false`.
				selinux: typeof selinux === "boolean" ? selinux : null,
				userns: false,
				bounds: null,
				serviceIsRemote: typeof body.host.serviceIsRemote === "boolean" ? body.host.serviceIsRemote : null,
				// Only a unix path is kept, because only a unix path is ever statted. Podman fills this from the SERVICE's own
				// listener (source): `unix://...` or `tcp://...` for a running service, the bare default path in-process.
				remoteSocketPath: isUnixSocketPath(path) ? path : null,
				serverVersion: displayVersion(body.version?.Version),
				// Issue #596: the runtime's own CPU count, which sets every job's `--cpus` ceiling (`hostCpuCeiling`).
				hostCpus: cpuCount(body.host.cpus),
				// Issue #596, phase 2: the memory the runtime's host has, in MiB, for the host budget's `auto` (`host-budget.mjs`).
				memTotalMiB: memoryMiB(body.host.memTotal),
				// Issue #1321: what the runtime's machine runs, for the host's own `arch:` label (`archOf`).
				arch: archOf(body.host.arch),
				// Issue #596, phase 2: how this runtime manages cgroups, which decides how the jobs' parent cgroup gets its
				// quota (`cpu-reserve.mjs` `reservePlan`). Podman's own words: `host.cgroupManager`, `host.cgroupVersion`.
				cgroupDriver: cgroupWord(body.host.cgroupManager),
				cgroupVersion: cgroupVersionOf(body.host.cgroupVersion),
			} };
		}
		if (typeof body.ServerVersion === "string" && body.ServerVersion !== "" && (typeof body.OperatingSystem === "string" || Array.isArray(body.SecurityOptions))) {
			const options = Array.isArray(body.SecurityOptions) ? body.SecurityOptions.filter((o) => typeof o === "string") : [];
			const named = (name) => options.some((o) => o.split(",").includes(`name=${name}`));
			const podman = body.ProductLicense === PODMAN_PRODUCT_LICENSE;
			return { facts: {
				shape: "docker",
				podman,
				os: typeof body.OperatingSystem === "string" ? body.OperatingSystem : null,
				rootless: named("rootless"),
				// Issue #355, measured through rootful Podman 5.8.1's compat API on an enforcing Fedora 44 host:
				// `["name=seccomp,profile=default","name=selinux"]`. Docker Engine with `selinux-enabled` says the same word,
				// and that route is out of scope, so this fact alone decides nothing (`relabelsPrivateMounts`).
				selinux: named("selinux"),
				userns: named("userns"),
				bounds: podman ? null : { pids: body.PidsLimit === true, memory: body.MemoryLimit === true },
				serviceIsRemote: null,
				remoteSocketPath: null,
				serverVersion: displayVersion(body.ServerVersion),
				// Issue #596: the daemon's CPU count (`NCPU`, the VM's on Docker Desktop, measured 14 there and 4 on Ubuntu),
				// which sets every job's `--cpus` ceiling. Docker refuses a `--cpus` above it, so the worker's own count is
				// never used in its place.
				hostCpus: cpuCount(body.NCPU),
				// Issue #596, phase 2: the daemon's memory (`MemTotal`, bytes; the VM's on Docker Desktop), in MiB, for the host
				// budget's `auto` (`host-budget.mjs`). The worker's own `os.totalmem()` is never used in its place, for NCPU's reason.
				memTotalMiB: memoryMiB(body.MemTotal),
				// Issue #1321: what the daemon's machine runs, for the host's own `arch:` label (`archOf`). The daemon's, not this
				// process's: a worker may drive a runtime on another machine, and an emulated node says its own.
				arch: archOf(body.Architecture),
				// Issue #596: whether the daemon can bound swap (`SwapLimit`). Where it is false, `--memory-swap` cannot be
				// enforced and a job may swap past its memory; doctor warns. null on Podman (its compat value is not read,
				// for `bounds`' reason) and when the key is absent.
				swapLimit: podman || typeof body.SwapLimit !== "boolean" ? null : body.SwapLimit,
				// Issue #596: whether the daemon can set a CPU weight (`CPUShares`). Where it is false, Docker drops
				// `--cpu-shares` with a client warning and the job has no weight. null on Podman and when absent, as above.
				cpuShares: podman || typeof body.CPUShares !== "boolean" ? null : body.CPUShares,
				// Issue #596, phase 2: `CgroupDriver` (`cgroupfs` on Docker Desktop, `systemd` on a systemd host, measured) and
				// `CgroupVersion` (`2`), which decide how the jobs' parent cgroup gets its quota (`cpu-reserve.mjs`).
				cgroupDriver: cgroupWord(body.CgroupDriver),
				cgroupVersion: cgroupVersionOf(body.CgroupVersion),
			} };
		}
	}
	return null;
}

/**
 * A version string fit for doctor's display line (issue #345), or `null`. Display only, never a decision: validated to a
 * short run of version characters so a daemon's answer cannot put anything else on an operator's terminal. Exported for
 * the podman venue's `podman info` read (issue #354), so the two runtimes' versions pass one filter.
 */
export function displayVersion(value) {
	return typeof value === "string" && /^[0-9A-Za-z.+~_-]{1,40}$/.test(value) ? value : null;
}

/** A cgroup driver or manager's name: a short lower-case word, else null (no fact). */
function cgroupWord(value) {
	return typeof value === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(value) ? value : null;
}

/** A cgroup version as `v1` or `v2`, from Docker's `2` or Podman's `v2`, else null. */
function cgroupVersionOf(value) {
	const text = typeof value === "string" ? value : "";
	return /^v?[12]$/.test(text) ? `v${text.replace(/^v/, "")}` : null;
}

/** A runtime's CPU count: a whole number from 1 to 4096, else null (no fact rather than a guess). */
function cpuCount(value) {
	return Number.isSafeInteger(value) && value >= 1 && value <= 4096 ? value : null;
}

/**
 * A runtime's memory in whole MiB (rounded down), from its byte count: a safe integer of at least 64 MiB and at most
 * 64 TiB, else null. A host below 64 MiB runs no job at all, so a smaller value is a parse fault rather than a fact.
 */
export function memoryMiB(bytes) {
	if (!Number.isSafeInteger(bytes) || bytes < 64 * 1048576) return null;
	const mib = Math.floor(bytes / 1048576);
	return mib <= 64 * 1024 * 1024 ? mib : null;
}

function isUnixSocketPath(path) {
	return typeof path === "string" && (path.startsWith("/") || path.startsWith("unix:///"));
}


/**
 * The architecture a container runtime names, as the two words a machine's `arch:` label uses (issue #1321), or null for
 * any other and for none. They do not agree on the word: `docker info` gives the kernel's (`Architecture`: `aarch64` on
 * Docker 27.4.0 on Apple silicon, measured; `x86_64` on Intel and AMD), while `docker version` on the same daemon gives
 * Go's (`arm64`), and `podman info` gives Go's too (`host.arch`: `arm64` on Podman 5.3.2 where `uname -m` says `aarch64`,
 * measured). OpenShell names none of
 * its own: it runs its sandboxes on one of these two engines, whose word is read. A 32-bit or another processor is no
 * fact, so such a host has no `arch:` label rather than one that promises an image nobody built.
 */
export function archOf(value) {
	return typeof value === "string" ? (ARCH_WORDS.get(value.toLowerCase()) ?? null) : null;
}
const ARCH_WORDS = new Map([["aarch64", "arm64"], ["arm64", "arm64"], ["x86_64", "amd64"], ["amd64", "amd64"]]);

/** The one facts read. JSON, not a template: a template field one Podman lacks is an error, a missing key is `null`. */
export const PODMAN_INFO_ARGS = Object.freeze(["info", "--format", "json"]);

/**
 * What `podman info --format json` says, reduced to the facts this venue reads, or `null` when the output is not a JSON
 * object with a `host` object. Every field is `null` when absent or of the wrong type, never a guess: a missing
 * `rootless` must not read as rootless, nor a missing `serviceIsRemote` as local. Nothing else of the body (proxy
 * settings, store paths) survives this function, so nothing else can be logged.
 */
export function parsePodmanInfo(stdout) {
	let body;
	try {
		body = JSON.parse(String(stdout ?? "").trim());
	} catch {
		return null;
	}
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const host = body.host;
	if (!host || typeof host !== "object" || Array.isArray(host)) return null;
	const bool = (value) => (typeof value === "boolean" ? value : null);
	const controllers = Array.isArray(host.cgroupControllers) ? host.cgroupControllers.filter((c) => typeof c === "string" && /^[a-z][a-z0-9_]{0,31}$/.test(c)) : null;
	return {
		rootless: bool(host.security?.rootless),
		// Issue #503: the rootless network helper Podman 5 names (`host.rootlessNetworkCmd`, measured `pasta` on 5.8.1;
		// 4.9.3 has no such field). One of the two known words, lowercased, else no fact.
		rootlessNetworkCmd: typeof host.rootlessNetworkCmd === "string" && /^(?:pasta|slirp4netns)$/i.test(host.rootlessNetworkCmd) ? host.rootlessNetworkCmd.toLowerCase() : null,
		serviceIsRemote: bool(host.serviceIsRemote),
		selinux: bool(host.security?.selinuxEnabled),
		// "v2" or "v1"; anything else is no fact rather than a string an operator's terminal is handed.
		cgroupVersion: typeof host.cgroupVersion === "string" && /^v[0-9]{1,2}$/.test(host.cgroupVersion) ? host.cgroupVersion : null,
		// Issue #453: the cgroup manager Podman actually uses for this call. `cgroupfs` when it was configured so, and when a
		// configured `systemd` could not reach the account's user manager over D-Bus (Podman then warns and falls back).
		// A short lower-case word, else no fact.
		cgroupManager: typeof host.cgroupManager === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(host.cgroupManager) ? host.cgroupManager : null,
		// The controllers of the CALLING process's own cgroup, as `podman info` reports them. Kept for what it is and for
		// nothing else: issue #453 measured it listing all five where no bound was applied, so no observation reads it.
		controllers,
		version: displayVersion(body.version?.Version),
		// Issue #429: the container STORE this account's Podman uses (`store.graphRoot`), which moves with HOME,
		// XDG_DATA_HOME or a storage.conf. Rootless `podman ps -a` over another store answers exit 0 with an EMPTY list
		// (measured, Podman 5.8.1), so a sandbox opened with another store is invisible to the retention sweep; the
		// sandbox and the sweep compare it with the one a run recorded. An absolute path with no control character, else
		// no fact.
		graphRoot: typeof body.store?.graphRoot === "string" && body.store.graphRoot.length <= 4096 && /^\/[^\u0000-\u001f\u007f]*$/.test(body.store.graphRoot) ? body.store.graphRoot : null,
		// Issue #450: where Podman keeps its runtime state (`store.runRoot`, `/run/user/<uid>/containers` by default,
		// measured on 5.8.1 and 4.9.3), under which Podman 5 records this account's rootless network helper. Parsed as
		// graphRoot is: an absolute path with no control character, else no fact (and the live network check refuses).
		runRoot: typeof body.store?.runRoot === "string" && body.store.runRoot.length <= 4096 && /^\/[^\u0000-\u001f\u007f]*$/.test(body.store.runRoot) ? body.store.runRoot : null,
		// Issue #596: the host's CPU count as Podman reports it (`host.cpus`, measured 4 on both lab VMs), which sets every
		// podman job's `--cpus` ceiling. A rootless account's own `cpu.max` may be lower; the host budget reads it (`host-budget.mjs`).
		hostCpus: cpuCount(host.cpus),
		// Issue #596, phase 2: the host's memory as Podman reports it (`host.memTotal`, bytes), in MiB, for the host budget's
		// `auto`. A rootless account's own `memory.max` may be lower; `host-budget.mjs` reads that beside it.
		memTotalMiB: memoryMiB(host.memTotal),
		// Issue #1321: what this host runs (`host.arch`), for the host's own `arch:` label.
		arch: archOf(host.arch),
	};
}
