/**
 * The worker's grants for private endpoints (issue #918, DES-PRIVATE-ENDPOINT-GRANTS, INT-EGRESS-POLICY-CONTRACT).
 *
 * A grant is one file in this runtime's grant folder (`egress-grants/local/` for Docker, `egress-grants/podman/` for
 * rootless Podman, mounted read-only into that runtime's proxy at /etc/pi-dispatch/grants), named after an address the
 * proxy has on ONE job's network, holding a `network <name>` line and the ids of the private endpoints that job may
 * reach. squid's external ACL hands the shipped helper the address a request came in on (`%>la`) and an endpoint's
 * id; the helper answers OK only when the grant at that address names the id. So the proxy's rules never change per
 * job: the grant appears when the job's network is attached and goes before it is removed.
 *
 * THE GUARANTEE is the stale clear at attach (`clearStaleGrants`). Two live networks on one daemon never share a
 * subnet, so when the proxy joins a new network, every grant whose address falls in that network's subnets is left
 * over from a network that is gone (a worker that crashed, a proxy recreated under its networks, a network removed by
 * hand) and is deleted before anything runs on it. The removal at teardown (`removeGrantsOf`) and the boot sweep
 * (`sweepGrants`) are defence in depth, so a stale file does not wait for the next network on its subnet.
 *
 * Every grant is read back through the helper inside the proxy, as squid's own user, before the job starts
 * (`readBackArgs`): what is written is what squid will answer. Values here are addresses, network names and endpoint
 * ids, all the worker's own or the operator's, never a job's: nothing a job chooses reaches a path or a line.
 */

import { spawn as nodeSpawn } from "node:child_process";
import { chmodSync, closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { isIPv4, isIPv6 } from "node:net";
import { join } from "node:path";
import { hasAnySite, hasLists, NO_LISTS } from "./egress-names.mjs";
import { GRANT_HELPER_TARGET, GRANTS_DIR_NAME } from "./egress-proxy-state.mjs";

/** The default fs this module writes through; tests pass their own. */
export const GRANT_FS = Object.freeze({ chmodSync, closeSync, fsyncSync, lstatSync, openSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync });

/** This runtime's grant folder in the deployment folder: `local` for the Docker CLI, `podman` for rootless Podman. */
export function grantsDirOf(cwd, bin) {
	return join(cwd, GRANTS_DIR_NAME, bin === "podman" ? "podman" : "local");
}

/** The inspect format that answers where the proxy sits on each of its networks, on Docker and Podman alike. */
export const PROXY_NETWORKS_FORMAT = "--format={{json .NetworkSettings.Networks}}";

/**
 * The proxy's addresses on `network`, from `PROXY_NETWORKS_FORMAT`'s output, as `{ address, prefix }` (IPv4 first,
 * then IPv6 when the network has one): what a grant is named after, and the subnet a stale grant is cleared from.
 * Empty when the output does not parse or names no address there.
 */
export function proxyAddressesOn(inspectOutput, network) {
	let networks;
	try {
		networks = JSON.parse(String(inspectOutput ?? "").trim());
	} catch {
		return [];
	}
	const on = networks?.[network];
	if (!on || typeof on !== "object") return [];
	const out = [];
	if (typeof on.IPAddress === "string" && isIPv4(on.IPAddress) && Number.isInteger(on.IPPrefixLen)) out.push({ address: on.IPAddress, prefix: on.IPPrefixLen });
	if (typeof on.GlobalIPv6Address === "string" && isIPv6(on.GlobalIPv6Address) && Number.isInteger(on.GlobalIPv6PrefixLen)) out.push({ address: canonicalIPv6(on.GlobalIPv6Address), prefix: on.GlobalIPv6PrefixLen });
	return out;
}

/** An IPv6 address as the compressed lowercase text squid's `%>la` prints it (`inet_ntop`), which a URL also writes. */
function canonicalIPv6(address) {
	try {
		return new URL(`http://[${address}]/`).hostname.slice(1, -1);
	} catch {
		return address.toLowerCase();
	}
}

/** An address as a BigInt, with its width in bits, or null. */
function addressBits(address) {
	if (isIPv4(address)) return { bits: address.split(".").reduce((acc, part) => (acc << 8n) + BigInt(Number(part)), 0n), width: 32 };
	if (!isIPv6(address)) return null;
	const [head, tail = ""] = address.toLowerCase().split("::");
	const left = head === "" ? [] : head.split(":");
	const right = address.includes("::") ? (tail === "" ? [] : tail.split(":")) : [];
	const groups = address.includes("::") ? [...left, ...Array(8 - left.length - right.length).fill("0"), ...right] : left;
	if (groups.length !== 8 || groups.some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
	return { bits: groups.reduce((acc, g) => (acc << 16n) + BigInt(parseInt(g, 16)), 0n), width: 128 };
}

/** Whether `address` lies in the subnet of `base`/`prefix` (same family only). */
export function inSubnet(address, base, prefix) {
	const a = addressBits(address);
	const b = addressBits(base);
	if (!a || !b || a.width !== b.width || !Number.isInteger(prefix) || prefix < 0 || prefix > a.width) return false;
	const shift = BigInt(a.width - prefix);
	return a.bits >> shift === b.bits >> shift;
}

/**
 * Delete every grant in `dir` whose address lies in one of `on`'s subnets (`proxyAddressesOn`). Called right after the
 * proxy joins a new network and before anything runs on it: such a grant names an address this new network now owns,
 * so it is left over from a network that is gone. Returns the names removed. A folder that does not exist holds none
 * (a deployment from before #918). Any other failure to list or delete THROWS: the caller refuses to start a job on a
 * network that may carry another job's grant.
 */
export function clearStaleGrants({ dir, on, fs = GRANT_FS }) {
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (err) {
		if (err?.code === "ENOENT") return [];
		throw err;
	}
	const removed = [];
	for (const name of names) {
		if (!on.some(({ address, prefix }) => inSubnet(name, address, prefix))) continue;
		try {
			fs.unlinkSync(join(dir, name));
			removed.push(name);
		} catch (err) {
			if (err?.code !== "ENOENT") throw err;
		}
	}
	return removed;
}

/** The line that says a grant is a job's lists (issue #1416). Two words, so it can never be read as an endpoint's id. */
export const JOB_LISTS_MARKER = "job lists";

/** The line of a job that may reach any public site (issue #1876). Two words for the same reason. */
export const ANY_SITE_MARKER = "any site";
/** What the helper is asked to prove it: a name under `.invalid`, which no resolver ever answers (RFC 2606). */
const ANY_SITE_PROBE = "pi-dispatch.invalid";

/** Whether a job's own lists are anything a grant file says. */
const ownGrant = (lists) => hasLists(lists) || hasAnySite(lists);

/**
 * A job's grant file's text: the network line, one endpoint id per line, then, for a job with hosts of its own (issue #1416),
 * the marker, a `host` line per host it may reach beside everyone's, a `block` line per host its project blocks and, LAST, `any site` where its project has that on (issue #1876): for a moment
 * after a change Docker Desktop shows the container the new file cut at the old one's length (measured), and a helper that reads `any site` has then read every block too. The ids come
 * first, so the helper of a proxy from before #1416, which read 16 lines, still finds every one. A job with neither has no file.
 */
export function grantText(network, ids, lists = NO_LISTS) {
	const own = ownGrant(lists) ? [JOB_LISTS_MARKER, ...lists.allow.map((host) => `host ${host}`), ...lists.block.map((host) => `block ${host}`), ...(hasAnySite(lists) ? [ANY_SITE_MARKER] : [])] : [];
	return `network ${network}\n${[...ids, ...own].map((line) => `${line}\n`).join("")}`;
}

/** The grant a job is to have, or null for one with no endpoint and no list, which has no file. */
export function wantedGrant(network, ids, lists = NO_LISTS) {
	return ids.length > 0 || ownGrant(lists) ? grantText(network, ids, lists) : null;
}

/**
 * A RESIDENT's grant file's text (issue #1136, `DES-PRIVATE-ENDPOINT-GRANTS`): the network line, the `resident <name>`
 * marker the include's `pi_resident_net` asks about, one `host <name>` line per host its entry lists (what
 * `pi_resident_host` asks about), then its granted endpoint ids. With the marker the resident is held to those hosts; a
 * resident with no host and no endpoint reaches nothing, never everything the allowlist admits. The entry's caps (8 hosts,
 * 4 endpoints) keep the file inside the helper's 16-line read, and a longer one is refused here, never cut.
 */
export function residentGrantText(network, { name, hosts = [], ids = [] }) {
	if (!/^[a-z][a-z0-9-]{0,22}[a-z0-9]$/.test(String(name))) throw new TypeError("residentGrantText: not a resident name");
	if (!hosts.every((h) => typeof h === "string" && /^[a-z0-9][a-z0-9.-]{0,252}$/.test(h))) throw new TypeError("residentGrantText: a host is a lower-case host name");
	const text = `network ${network}\nresident ${name}\n${hosts.map((h) => `host ${h}\n`).join("")}${ids.map((id) => `${id}\n`).join("")}`;
	if (text.split("\n").length - 1 > 16) throw new TypeError("residentGrantText: more lines than the helper reads (16)");
	return text;
}

/** The read back's stdin for a resident's grant: its marker, each host and each endpoint id, at every address. */
export function residentReadBackInput(addresses, { hosts = [], ids = [] }) {
	return addresses.flatMap(({ address }) => [`${address} 0.0.0.0 resident\n`, ...hosts.map((h) => `${address} ${h} host\n`), ...ids.map((id) => `${address} ${id}\n`)]).join("");
}

/**
 * Write one grant per address, each BY RENAME (a temp file beside it, made 0644 whatever the umask, synced, renamed),
 * so the helper never reads half a file and squid's own user can read it. Throws on any failure, after removing the
 * temp file; the caller then removes whatever this network's grants are and refuses to start the job.
 */
export function writeGrant({ dir, network, addresses, ids, fs = GRANT_FS, text = grantText(network, ids) }) {
	for (const { address } of addresses) {
		const path = join(dir, address);
		const tmp = join(dir, `.${address}.tmp-${process.pid}`);
		try {
			fs.writeFileSync(tmp, text, { flag: "wx", mode: 0o644 });
			fs.chmodSync(tmp, 0o644);
			const fd = fs.openSync(tmp, "r");
			try {
				fs.fsyncSync(fd);
			} finally {
				fs.closeSync(fd);
			}
			fs.renameSync(tmp, path);
		} catch (err) {
			try {
				fs.rmSync(tmp, { force: true });
			} catch {
				// a leftover temp file is named by its pid and its dot, and the helper reads no such name
			}
			throw err;
		}
	}
}

/**
 * Delete the grants that name `network`, by their own `network` line (a grant file is small, and the line is first).
 * Returns how many were removed. Throws once every entry was tried when one could not be read or deleted, for the caller
 * to say (`endpoint_grant_unremovable`); the network still goes, since the clear at the next attach in its subnet is
 * what keeps a job from inheriting what is left (`clearStaleGrants`).
 */
export function removeGrantsOf({ dir, network, fs = GRANT_FS }) {
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (err) {
		if (err?.code === "ENOENT") return 0;
		throw err;
	}
	let removed = 0;
	// Every entry is tried: one that cannot be read (a stray folder, another account's file) must not leave this
	// network's own grant behind. The first failure is thrown once all are tried, for the caller to say.
	let failure = null;
	for (const name of names) {
		if (name.startsWith(".")) continue;
		const path = join(dir, name);
		let first = null;
		try {
			first = String(fs.readFileSync(path, "utf8")).split("\n", 1)[0];
		} catch (err) {
			// Gone since the listing is no grant; one that cannot be read may be this network's, so it is said.
			if (err?.code !== "ENOENT") failure ??= err;
			continue;
		}
		if (first !== `network ${network}`) continue;
		try {
			fs.unlinkSync(path);
			removed += 1;
		} catch (err) {
			if (err?.code !== "ENOENT") failure ??= err;
		}
	}
	if (failure !== null) throw failure;
	return removed;
}

/**
 * The boot sweep: delete every grant whose `network` line names a network not in `live` (the job networks that still
 * exist), and every temp file left by a write that died. A grant that cannot be read is deleted too: nothing the
 * worker wrote is unreadable, so it is not one of this worker's live grants. Returns the names removed. Best effort per
 * file: the stale clear at attach is the guarantee.
 */
export function sweepGrants({ dir, live, fs = GRANT_FS }) {
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (err) {
		// No folder holds no grant. Any other failure is thrown for the boot to say: a folder the worker cannot read fails
		// every job's attach, and the boot is where that is first visible.
		if (err?.code === "ENOENT") return [];
		throw err;
	}
	const removed = [];
	for (const name of names) {
		const path = join(dir, name);
		let keep = false;
		if (!name.startsWith(".")) {
			try {
				const first = String(fs.readFileSync(path, "utf8")).split("\n", 1)[0];
				keep = first.startsWith("network ") && live.has(first.slice("network ".length));
			} catch {
				keep = false;
			}
		}
		if (keep) continue;
		try {
			fs.unlinkSync(path);
			removed.push(name);
		} catch {
			// the next boot, or the next attach on its subnet, takes it
		}
	}
	return removed;
}

/** The read back's argv: the helper, run inside the proxy as squid's own user, with the lines on stdin. */
export function readBackArgs(proxy) {
	return ["exec", "-i", "--user", "proxy", proxy, GRANT_HELPER_TARGET];
}

/** The read back's stdin: one `<address> <id>` line per address and id, the line squid writes. */
export function readBackInput(addresses, ids) {
	return addresses.flatMap(({ address }) => ids.map((id) => `${address} ${id}\n`)).join("");
}

/**
 * The read back of a job's lists (issue #1416): `[question, answer]` per list entry at every address. An allowed host is the
 * job's own (`OK`), a blocked one is not clear (`ERR`), and a leading-dot entry is asked by its domain. Any site (issue #1876) is asked
 * with a name nobody has where the job has it, and with `off` too: a change that closes it is proved by its `ERR`.
 */
export function listQuestions(addresses, lists = NO_LISTS, { off = false } = {}) {
	const bare = (host) => host.replace(/^\./, "");
	const any = hasAnySite(lists);
	return addresses.flatMap(({ address }) => [...(any || off ? [[`${address} ${ANY_SITE_PROBE} anysite\n`, any ? "OK" : "ERR"]] : []), ...lists.allow.map((host) => [`${address} ${bare(host)} jobhost\n`, "OK"]), ...lists.block.map((host) => [`${address} ${bare(host)} pass\n`, "ERR"])]);
}

/** Whether the helper's answers are OK for the first `count` lines asked, and after them exactly `rest`. */
export function readBackPassed(stdout, count, rest = []) {
	const lines = String(stdout ?? "").split("\n").filter((l, i, all) => !(i === all.length - 1 && l === ""));
	return lines.length === count + rest.length && lines.every((l, i) => l === (i < count ? "OK" : rest[i - count]));
}

/** One bounded command with stdin, `{ code, stdout }`; `code` null when it could not run or ran out of time. Past `maxStdout` no more is kept. */
export function runWithInput(spawnFn = nodeSpawn, bin, args, input, { timeoutMs = 15_000, maxStdout = 64 * 1024 } = {}) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawnFn(bin, args, { stdio: ["pipe", "pipe", "ignore"] });
		} catch {
			resolve({ code: null, stdout: "" });
			return;
		}
		let stdout = "";
		let done = false;
		const finish = (code) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			resolve({ code, stdout });
		};
		const timer = setTimeout(() => {
			try {
				child.kill("SIGKILL");
			} catch {
				// already gone
			}
			finish(null);
		}, timeoutMs);
		timer.unref?.();
		child.stdout?.on("data", (d) => {
			if (stdout.length < maxStdout) stdout += d;
		});
		child.on("error", () => finish(null));
		child.on("close", (code) => finish(typeof code === "number" ? code : null));
		// A child that exits without reading its stdin must not throw EPIPE out of this process: its exit code answers.
		child.stdin?.on?.("error", () => {});
		try {
			child.stdin?.end(input);
		} catch {
			finish(null);
		}
	});
}

/**
 * Everything the worker does when the proxy has just joined a job's network (`run-container.mjs`): clear what a gone
 * network left in this subnet, then, for a job granted private endpoints, write its grant and read it back through the
 * helper. Returns `{ ok: true, addresses }`, or `{ ok: false, why }` with a log-safe reason (no path, no id). Asks the
 * runtime nothing when the job holds no grant and the folder holds nothing to clear.
 *
 * `resident` (issue #1136), `{ name, hosts }`, makes it a resident's grant (`residentGrantText`): ALWAYS written, even with
 * no endpoint and no host, since the marker is what holds a resident's network to its own hosts, and read back through
 * the helper's resident questions as well as its endpoint ids.
 *
 * `lists` (issue #1416) are the job's own hosts (egress-lists.mjs), written into the same file and read back with it. A resident
 * has none: its own hosts are its entry's.
 */
export async function grantOnAttach({ spawnFn = nodeSpawn, bin, proxy, network, dir, ids, fs = GRANT_FS, run = runWithInput, resident = null, lists = NO_LISTS }) {
	const nothing = ids.length === 0 && resident === null && !ownGrant(lists);
	let pending = true;
	if (nothing) {
		try {
			pending = fs.readdirSync(dir).length > 0;
		} catch (err) {
			if (err?.code === "ENOENT") return { ok: true, addresses: [] };
			return { ok: false, why: "grant-folder-unreadable" };
		}
		if (!pending) return { ok: true, addresses: [] };
	}
	const inspect = await run(spawnFn, bin, ["inspect", PROXY_NETWORKS_FORMAT, proxy], "");
	const addresses = inspect.code === 0 ? proxyAddressesOn(inspect.stdout, network) : [];
	if (addresses.length === 0) return { ok: false, why: "proxy-address-unread" };
	try {
		clearStaleGrants({ dir, on: addresses, fs });
	} catch {
		return { ok: false, why: "stale-grant-unremovable" };
	}
	if (nothing) return { ok: true, addresses };
	return writeAndReadBack({ spawnFn, bin, proxy, network, addresses, dir, ids, fs, run, resident, lists });
}

/** `grantOnAttach`'s last half, over addresses already read: the file written at each, then every line of it asked back. */
async function writeAndReadBack({ spawnFn, bin, proxy, network, addresses, dir, ids, fs, run, resident = null, lists = NO_LISTS, off = false }) {
	let text;
	try {
		text = resident === null ? grantText(network, ids, lists) : residentGrantText(network, { name: resident.name, hosts: resident.hosts ?? [], ids });
		writeGrant({ dir, network, addresses, ids, fs, text });
	} catch {
		return { ok: false, why: "grant-unwritable" };
	}
	const input = resident === null ? readBackInput(addresses, ids) : residentReadBackInput(addresses, { hosts: resident.hosts ?? [], ids });
	const asked = input.split("\n").length - 1;
	const own = resident === null ? listQuestions(addresses, lists, { off }) : [];
	const answer = await run(spawnFn, bin, readBackArgs(proxy), `${input}${own.map(([question]) => question).join("")}`);
	if (answer.code !== 0 || !readBackPassed(answer.stdout, asked, own.map(([, expected]) => expected))) return { ok: false, why: "grant-unreadable" };
	return { ok: true, addresses };
}

/**
 * Give a RUNNING job's network other lists (issue #1416), at the addresses its proxy holds there now: the new file is renamed over
 * the old one, so a request finds one or the other and never neither, and is read back. A job left with no list and no endpoint
 * loses its file. `{ ok }`, or `{ ok: false, why }` with `grantOnAttach`'s words; the old file may then still be there, and the
 * caller asks again. An open connection is not cut: the proxy judged it when it opened.
 */
export async function changeGrant({ spawnFn = nodeSpawn, bin, proxy, network, dir, ids, lists, fs = GRANT_FS, run = runWithInput }) {
	const inspect = await run(spawnFn, bin, ["inspect", PROXY_NETWORKS_FORMAT, proxy], "");
	const addresses = inspect.code === 0 ? proxyAddressesOn(inspect.stdout, network) : [];
	if (addresses.length === 0) return { ok: false, why: "proxy-address-unread" };
	if (wantedGrant(network, ids, lists) === null) {
		try {
			removeGrantsOf({ dir, network, fs });
		} catch {
			return { ok: false, why: "stale-grant-unremovable" };
		}
		return { ok: true, addresses };
	}
	return writeAndReadBack({ spawnFn, bin, proxy, network, addresses, dir, ids, fs, run, lists, off: true });
}

/** The bound on one runtime step of a reattach (`reattachProxy`). */
export const REATTACH_STEP_MS = 15_000;

/**
 * The words a reattach that did not hold answers with (`reattachProxy`): its own two (`proxy-unread`, the proxy could not
 * be inspected; `connect`, it could not join the network again) and `grantOnAttach`'s. Closed: a job's run record keeps
 * one of them (issue #1147, run-history.mjs `recordedEgressProxy`).
 */
export const REATTACH_FAILURES = Object.freeze(["proxy-unread", "connect", "grant-folder-unreadable", "proxy-address-unread", "stale-grant-unremovable", "grant-unwritable", "grant-unreadable"]);
/**
 * The reattach failures that leave a network without its grant: the proxy off the network and not put back, or its grant
 * not holding (`REATTACH_FAILURES` but `proxy-unread`, which says only that the proxy could not be read). A job's record
 * keeps one as `egressProxy.lost.why` (issue #1147), a resident's status as `egress.lost.why` (issue #1152).
 */
export const REATTACH_LOST_REASONS = Object.freeze(REATTACH_FAILURES.filter((why) => why !== "proxy-unread"));
/** Why the proxy stayed on the network after a grant that did not hold (`detachStayed`'s `state`). */
export const DETACH_STAYED_STATES = Object.freeze(["blocked", "failed"]);

/**
 * Whether the grant at each of `addresses` in `dir` is `want`, byte for byte, or, with `want` null, whether no grant is
 * there at all (a job granted nothing: a file at its proxy's address would grant it another network's endpoints). An
 * unreadable file is no grant that holds.
 */
export function grantsHoldAt({ dir, addresses, want, fs = GRANT_FS }) {
	return addresses.every(({ address }) => {
		try {
			const text = String(fs.readFileSync(join(dir, address), "utf8"));
			return want !== null && text === want;
		} catch (err) {
			return want === null && err?.code === "ENOENT";
		}
	});
}

/**
 * THE REATTACH (issue #1136 for a resident, issue #1147 for a running job), one for both: whether the egress proxy is
 * still on `network` with the grant it was given at each address it holds there, and if not, put back. A proxy recreated
 * under its networks (a compose recreate, a Podman Quadlet restart, `docker rm -f` and `up`) comes back on none of them,
 * and one connected again may hold another address than its grant names, so the network reaches nothing, or nothing the
 * grant allowed.
 *
 *   1. `inspect` the proxy (`PROXY_NETWORKS_FORMAT`): no answer is `proxy-unread`.
 *   2. On the network and `holds(addresses)`: `{ reattached: false, ok: true }`, nothing more is asked.
 *   3. Off it: `network connect` (`connect` when it fails), then, either way, the grant again: `removeGrant()` (the one at
 *      an address it left included), `grant()`, which writes and reads it back where the proxy now sits.
 *   4. A grant that does not hold: removed again, and the proxy taken off the network (`detach()`), so nothing passes
 *      without what the grant says (a resident's requests would read as a job's, a job's private endpoints are refused
 *      anyway). `onGrantFailed(why)` then, for the caller's line, and the next check tries again.
 *
 * `holds`, `grant`, `removeGrant` and `detach` are the caller's: a resident's grant carries its marker and hosts
 * (`residentGrantText`), a job's its endpoint ids (`grantText`) or nothing; both detach through the detach gate (egress.mjs
 * `detachProxy`, a job's since issue #1147, a resident's since issue #1152), each on its own admitted runtime where it is
 * known. Answers `{ reattached, ok, why? }`, and beside a failed grant `detach`, what `detach()` answered, where it
 * answered anything (`detachStayed` reads it); every runtime call here goes through `spawnFn`, each bounded by
 * `timeoutMs`.
 */
export async function reattachProxy({ spawnFn = nodeSpawn, bin, proxy, network, holds, grant, removeGrant, detach, onGrantFailed = () => {}, timeoutMs = REATTACH_STEP_MS }) {
	const inspect = await runWithInput(spawnFn, bin, ["inspect", PROXY_NETWORKS_FORMAT, proxy], "", { timeoutMs });
	if (inspect.code !== 0) return { reattached: false, ok: false, why: "proxy-unread" };
	const addresses = proxyAddressesOn(inspect.stdout, network);
	if (addresses.length > 0) {
		if (holds(addresses)) return { reattached: false, ok: true };
	} else {
		const connect = await runWithInput(spawnFn, bin, ["network", "connect", network, proxy], "", { timeoutMs });
		if (connect.code !== 0) return { reattached: false, ok: false, why: "connect" };
	}
	removeGrant();
	const answer = await grant();
	if (answer.ok) return { reattached: true, ok: true };
	removeGrant();
	const detached = await detach();
	onGrantFailed(answer.why);
	return { reattached: false, ok: false, why: answer.why, ...(detached !== undefined ? { detach: detached } : {}) };
}

/**
 * Whether the proxy stayed on the network after a reattach's detach (`reattachProxy`'s `detach`, which is `detachProxy`'s
 * `{ blocked, detached }`): null where it was taken off, or where no detach ran (`undefined`); else `{ state, reason }`,
 * `state` `blocked` (the detach gate refused, `reason` its token) or `failed` (the proxy is not among what was detached:
 * its disconnect did not exit 0, `reason` `disconnect-failed`). One reading for a running job's check and a resident's
 * (issues #1147 and #1152): the grant is already removed, so a proxy that stayed gives the network the job allowlist's
 * reach and no private endpoint.
 */
export function detachStayed(detach, proxy) {
	if (detach === undefined) return null;
	if (typeof detach?.blocked === "string") return { state: "blocked", reason: detach.blocked };
	return Array.isArray(detach?.detached) && detach.detached.includes(proxy) ? null : { state: "failed", reason: "disconnect-failed" };
}
