/**
 * A resident's egress (issue #1136, `DES-RESIDENT-SUPERVISOR` "Egress", `DES-PRIVATE-ENDPOINT-GRANTS`,
 * `REQ-EGRESS-ALLOWLIST`): its own `--internal` network with the egress proxy on it, a grant file that marks the network
 * as a resident's and lists its hosts and endpoints, and the checks around them.
 *
 *   ready(venue)        whether the RUNNING proxy can hold a resident to its hosts: its rules include the private include
 *                       (`rulesIncludePrivate`), that include ends with the residents' static lines
 *                       (`includeHasResidentRules`), both read inside the proxy, so what is checked is what it mounts,
 *                       and the helper it runs answers a resident's question (a probe grant at an address of its
 *                       own). `egress-off` under `PI_EGRESS=0`, `egress-not-ready` otherwise. Remembered for 30 s, and
 *                       asked once at a time per venue: a second caller shares the answer the first is waiting for.
 *                       Whether squid has RELOADED the include since it was written no read here can see.
 *   open(venue, entry)  the network (`createJobNetwork`, the job's own builder) and the grant (`grantOnAttach` with the
 *                       resident's marker, hosts and endpoint ids), read back through the helper before anything runs. A
 *                       network or grant of the same name left by a crash is removed first. On a failure, whatever was made
 *                       is removed and `{ ok: false, why }` says which step.
 *   close(venue, name)  the grant, then the network: a grant goes before its network, so the subnet the network frees never
 *                       meets a grant naming one of its addresses (`run-container.mjs`'s order).
 *   reattach(venue, entry)  the 30-second check: the proxy still on the network (a proxy recreated, a Podman Quadlet
 *                       restart, leaves the network without it), and the grant at each of its addresses there the
 *                       resident's own, marker and hosts as written (a proxy restarted at another address, or a grant
 *                       removed, would leave the resident's requests reading as a job's). If not, connect it again where
 *                       it left, and write the grant again at its address. `{ reattached: true }` is what the supervisor
 *                       audits as `egress-reattached`. The check is `reattachProxy` (endpoint-grants.mjs), which a running
 *                       job's network gets too (issue #1147). A grant that does not hold is removed and the proxy taken
 *                       off the network through the detach gate (issue #1152), whose outcome is read: `{ ok: false, why,
 *                       detach? }`, `detach` `blocked` or `failed` where the proxy stayed on the network, logged
 *                       `resident_egress_detach_blocked`.
 *
 * Every runtime call goes through the venue's injected spawn, so a test never reaches a real docker or podman.
 */

import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { boundedSpawn, createJobNetwork, detachProxy, removeJobNetwork } from "./egress.mjs";
import { join } from "node:path";
import { GRANT_FS, detachStayed, grantOnAttach, grantsHoldAt, readBackArgs, reattachProxy, removeGrantsOf, residentGrantText, runWithInput } from "./endpoint-grants.mjs";
import { residentNetworkName } from "./container-names.mjs";
import { PRIVATE_INCLUDE_TARGET, rulesIncludePrivate } from "./egress-proxy-state.mjs";
import { includeHasModelEndpoint, includeHasResidentRules } from "./private-endpoints.mjs";

/** The shipped proxy's rules inside it (compose's and `up`'s mount alike). */
export const PROXY_RULES_TARGET = "/etc/squid/squid.conf";
/** How long a `ready` answer is kept: a start is rare, and a proxy re-rendered meanwhile is read again soon. */
export const RESIDENT_EGRESS_READY_TTL_MS = 30_000;
/** The bound on one runtime step here, a reattach's detach included (each of the gate's reads and the disconnect). */
export const RESIDENT_EGRESS_STEP_MS = 15_000;
/**
 * The probe grant's network, and its address: an IPv4 address in `0.0.0.0/8`, which no runtime gives a container, so no
 * request ever arrives on it and the stale clear at an attach never meets it. Each probe takes an address of its own
 * (`residentProbeAddress`), so two probes at once (doctor beside the worker, which share the grant folder) never remove
 * each other's file, and `0.0.0.0` itself is never one. The helper reads any dotted quad, and the boot's grant sweep
 * removes a probe a crash left, since its network is no network.
 */
export const RESIDENT_PROBE_NETWORK = "pi-dispatch-resident-probe";

/** A fresh probe address: `0.a.b.c` from random bytes, never `0.0.0.0`. */
export function residentProbeAddress(random = randomBytes) {
	for (;;) {
		const [a, b, c] = random(3);
		if (a !== 0 || b !== 0 || c !== 0) return `0.${a}.${b}.${c}`;
	}
}

/**
 * `venues` maps a venue name (`local`, `podman`) to `{ bin, spawnFn?, grantsDir, readRuntime? }`: its CLI, the spawn its
 * steps go through (node's own by default; a test passes a fake), its grant folder (`grantsDirOf`), and the runtime the
 * venue's residents were admitted on, for the detach gate (`makeDetachGate`'s `readRuntime`: `undefined` where it has no
 * answer of its own, and the gate then reads the runtime itself). `armed` is `PI_EGRESS`'s answer, `proxy` the proxy's
 * name. `modelEndpointIdsOf(entry)` (issue #1219) is the model endpoints the entry's models dial (resident-models.mjs
 * `residentModelEndpointIds`): their ids join its grant beside its private endpoints, and its `open` is refused
 * (`include-predates-model-endpoints`) unless the include the running proxy mounts carries each one's lines.
 */
export function makeResidentEgress({ armed, proxy, venues = {}, grantFs = GRANT_FS, now = () => Date.now(), log = () => {}, probeAddress = residentProbeAddress, modelEndpointIdsOf = () => [] }) {
	const readyAt = new Map();
	/** venue -> the private include's text the last `ready` read inside the running proxy (issue #1219). */
	const includeAt = new Map();
	const modelIdsOf = (entry) => {
		try {
			const ids = modelEndpointIdsOf(entry);
			return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
		} catch {
			return [];
		}
	};
	/** The endpoint ids a resident's grant lists: those its entry names, then the model endpoints its models dial. */
	const grantIdsOf = (entry) => [...entry.privateEndpoints, ...modelIdsOf(entry).filter((id) => !entry.privateEndpoints.includes(id))];
	/** venue -> the `ready` read in flight, which a second caller shares rather than probing beside it. */
	const readying = new Map();
	const venueOf = (venue) => {
		const v = venues[venue];
		if (!v || (v.bin !== "docker" && v.bin !== "podman")) throw new Error(`resident egress: no venue ${venue}`);
		return typeof v.spawnFn === "function" ? v : { ...v, spawnFn: nodeSpawn };
	};
	const removeGrant = (v, network) => {
		try {
			removeGrantsOf({ dir: v.grantsDir, network, fs: grantFs });
		} catch (err) {
			log("resident_grant_unremovable", { network, code: typeof err?.code === "string" ? err.code : null });
		}
	};
	const close = async (venue, name) => {
		const v = venueOf(venue);
		const network = residentNetworkName(name);
		removeGrant(v, network);
		await removeJobNetwork(v.spawnFn, { network, proxy, bin: v.bin });
	};
	/**
	 * Whether the helper the proxy runs answers the residents' questions: a helper from before them answers ERR to every
	 * one, and the residents' rules would then never match, leaving a resident with the allowlist's reach. Asked with a
	 * probe grant at an address no network gives a proxy (`residentProbeAddress`), written and removed here; a probe left
	 * by a crash names no live network, so the boot's grant sweep removes it.
	 */
	const helperAnswersResidents = async (v) => {
		const address = probeAddress();
		const path = join(v.grantsDir, address);
		try {
			grantFs.writeFileSync(path, `network ${RESIDENT_PROBE_NETWORK}\nresident probe\n`, { mode: 0o644 });
			grantFs.chmodSync(path, 0o644);
		} catch {
			return "probe-unwritable";
		}
		try {
			const answer = await runWithInput(v.spawnFn, v.bin, readBackArgs(proxy), `${address} 0.0.0.0 resident\n`, { timeoutMs: RESIDENT_EGRESS_STEP_MS });
			return answer.code === 0 && String(answer.stdout).trim() === "OK" ? null : "helper-predates-residents";
		} finally {
			try {
				grantFs.rmSync(path, { force: true });
			} catch {
				// the boot's grant sweep removes it
			}
		}
	};
	const grant = (v, entry, network) => grantOnAttach({ spawnFn: v.spawnFn, bin: v.bin, proxy, network, dir: v.grantsDir, ids: grantIdsOf(entry), fs: grantFs, resident: { name: entry.name, hosts: [...entry.egress] } });
	/** Whether the grant at each of `addresses` is exactly the one `open` writes for `entry` on `network`. */
	const grantsHold = (v, entry, network, addresses) => {
		let want;
		try {
			want = residentGrantText(network, { name: entry.name, hosts: [...entry.egress], ids: grantIdsOf(entry) });
		} catch {
			return false;
		}
		return grantsHoldAt({ dir: v.grantsDir, addresses, want, fs: grantFs });
	};
	const readyNow = async (venue) => {
		const v = venueOf(venue);
		const read = (path) => runWithInput(v.spawnFn, v.bin, ["exec", proxy, "cat", path], "", { timeoutMs: RESIDENT_EGRESS_STEP_MS });
		const rules = await read(PROXY_RULES_TARGET);
		const include = rules.code === 0 && rulesIncludePrivate(rules.stdout) ? await read(PRIVATE_INCLUDE_TARGET) : null;
		let why = rules.code !== 0 ? "rules-unread" : include === null ? "rules-predate-include" : include.code !== 0 ? "include-unread" : !includeHasResidentRules(include.stdout) ? "include-predates-residents" : null;
		if (include !== null && include.code === 0) includeAt.set(venue, String(include.stdout));
		if (why === null) why = await helperAnswersResidents(v);
		const answer = why === null ? { ok: true } : { ok: false, reason: "egress-not-ready", why };
		readyAt.set(venue, { at: now(), answer });
		return answer;
	};
	return {
		armed: armed === true,
		ready(venue) {
			if (armed !== true) return Promise.resolve({ ok: false, reason: "egress-off" });
			const kept = readyAt.get(venue);
			if (kept && now() - kept.at < RESIDENT_EGRESS_READY_TTL_MS) return Promise.resolve(kept.answer);
			const inFlight = readying.get(venue);
			if (inFlight) return inFlight;
			const asked = readyNow(venue).finally(() => readying.delete(venue));
			readying.set(venue, asked);
			return asked;
		},
		async open(venue, entry) {
			const v = venueOf(venue);
			const network = residentNetworkName(entry.name);
			// Issue #1219: a model endpoint the entry's models dial must be in the include the running proxy mounts, or its
			// first call would be refused; `ready` read that include moments ago.
			const missing = modelIdsOf(entry).filter((id) => !includeHasModelEndpoint(includeAt.get(venue), id));
			if (missing.length > 0) {
				log("resident_model_endpoint_not_rendered", { name: entry.name, ids: missing });
				return { ok: false, why: "include-predates-model-endpoints" };
			}
			// A network of this name is a crash's leftover (the boot sweep could not remove it, or a self-fence's removal
			// failed): removed first, with its grant, so the create below is this container's own.
			await close(venue, entry.name);
			if (!(await createJobNetwork(v.spawnFn, { network, proxy, bin: v.bin }))) return { ok: false, why: "network" };
			const answer = await grant(v, entry, network);
			if (!answer.ok) {
				log("resident_grant_failed", { network, why: answer.why });
				await close(venue, entry.name);
				return { ok: false, why: answer.why };
			}
			return { ok: true };
		},
		close,
		// The check a job's network gets too (issue #1147, `reattachProxy`): each address the proxy holds on the network must
		// carry this resident's own grant, and one that lost the network is connected again and granted where it now sits.
		// Without its marker the resident's requests would read as a job's and pass the allowlist, so a grant that does not
		// hold takes the proxy off the network again: the resident reaches nothing until the next check writes it.
		// That detach goes through the detach gate (issue #1152, `detachProxy`, as a running job's), on the venue's admitted
		// runtime and with each step bounded, so a rootless Podman 4.x whose keeper does not hold never loses its network
		// namespace to it (issue #458). A detach the gate refuses or a disconnect that fails leaves the proxy on the network
		// without the resident's grant, where its requests pass as a job's: said here, and answered as `detach`.
		async reattach(venue, entry) {
			const v = venueOf(venue);
			const network = residentNetworkName(entry.name);
			const answer = await reattachProxy({
				spawnFn: v.spawnFn,
				bin: v.bin,
				proxy,
				network,
				timeoutMs: RESIDENT_EGRESS_STEP_MS,
				holds: (addresses) => grantsHold(v, entry, network, addresses),
				grant: () => grant(v, entry, network),
				removeGrant: () => removeGrant(v, network),
				detach: () => detachProxy(boundedSpawn(v.spawnFn, RESIDENT_EGRESS_STEP_MS), { network, proxy, bin: v.bin, ...(typeof v.readRuntime === "function" ? { readRuntime: v.readRuntime } : {}) }),
				onGrantFailed: (why) => log("resident_grant_failed", { network, why }),
			});
			const { detach, ...rest } = answer;
			const stayed = detachStayed(detach, proxy);
			if (stayed === null) return rest;
			log("resident_egress_detach_blocked", { network, reason: stayed.reason });
			return { ...rest, detach: stayed.state };
		},
	};
}
