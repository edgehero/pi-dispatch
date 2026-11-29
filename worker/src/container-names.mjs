/** Runtime names shared with operator guidance without importing runtime or provider implementations. */
import { createHash } from "node:crypto";

/**
 * `pi-job-` -- the container-name namespace, and a LOAD-BEARING string rather than a prefix chosen for
 * readability. TWO sweeps match it as a SUBSTRING, both at boot in `start.mjs`: the container reaper's
 * `docker ps` filter and the network reaper's `docker network ls` filter. They share the NAME rule
 * (`isJobNamespace`) and deliberately not the STATE question -- see `reapNetwork` for why one lists running
 * containers and the other asks about members in any state. The sandbox tooling is the
 * counterpart rather than a third sweep -- it names itself `pi-sandbox-` precisely to stay OUTSIDE this
 * namespace, so a worker restart cannot tear down the shell an operator is sitting in, and it reaps its own
 * by job id rather than by name.
 *
 * Exported and imported rather than re-typed at each site for the reason `CONTAINER_GLOBAL_PI_DIR` is: the
 * namespace and the filters that sweep it are ONE fact, and two literals in two modules is how a rename
 * lands in the producer and not in the reaper, leaving every crashed worker's containers behind forever with
 * both test suites green.
 */
export const JOB_NAME_PREFIX = "pi-job-";

/**
 * `pi-job-<jobId>`. The name a running job answers to, for `docker stop` on the 30-minute timeout, for the
 * per-job egress network derived from it, and for the reaper's filter.
 *
 * Sanitised to the runtimes' own name rule, `[a-zA-Z0-9][a-zA-Z0-9_.-]*` (docker's `RestrictedNameChars`, and
 * Podman's, measured), every other character becoming `_`, as `sanitizeJobId` does for file names. It said here that
 * BullMQ ids are already that shape, and a cron job's is not: the job scheduler mints `repeat:<schedulerId>:<millis>`,
 * so `pi-job-repeat:...` was refused at create (exit 125, measured on Podman 5.8.1) and so was its `-net` network, and
 * every cron job ended `container-never-started` before it ever ran (issue #435). The prefix supplies the first
 * character. Deterministic, because every path that must find the container again (the timeout's stop, the cancel,
 * the network, the log sink) asks this function for the name rather than deriving it. Not injective: `repeat:a:1`
 * and a literal `repeat_a_1` share a name. BullMQ ids are unique per queue and no producer here mints an id with `_`
 * where a scheduler id has `:`, so it is a residual rather than a collision anything reaches.
 */
export function jobContainerName(jobId) {
	return `${JOB_NAME_PREFIX}${String(jobId).replace(/[^A-Za-z0-9._-]/g, "_")}`;
}

/**
 * A sandbox's name for a job's container name. OpenShell refuses a sandbox name longer than 19 characters (measured:
 * "name exceeds maximum length (34 > 19)"), and a job's container name is `pi-job-<the queue's job id>`, routinely
 * longer, so the sandbox is named by a hash of it: `pi-job-s` and 11 hex digits, 19 exactly, still inside the job
 * namespace every sweep matches. A name already of that shape is its own sandbox name, so what `list` returned (a
 * leftover the host budget seeded by its sandbox name) maps to itself, and every step, the stop and the gone-check
 * included, goes through this one function.
 */
export const SANDBOX_NAME = /^pi-job-s[0-9a-f]{11}$/;
export function sandboxNameOf(containerName) {
	if (SANDBOX_NAME.test(containerName)) return containerName;
	return `${JOB_NAME_PREFIX}s${createHash("sha256").update(String(containerName)).digest("hex").slice(0, 11)}`;
}

/**
 * `pi-resident-` (issue #1136, `DES-CONCURRENCY-3`): the namespace of a resident's container and its network, a THIRD
 * prefix beside `pi-job-` and `pi-sandbox-`, each swept only by its own sweep. The job reaper's `--filter name=pi-job-`
 * and the sandbox sweep's are SUBSTRING matches on the runtime's side, re-anchored here (`isJobNamespace`, the sandbox
 * shape), so a resident's names must never hold either string anywhere: that is why a resident's NAME may not contain
 * `pi-` at all (`residentNameProblem`), and `pi-resident-<name>` then holds `pi-` only where it starts.
 */
export const RESIDENT_NAME_PREFIX = "pi-resident-";

/** The suffix of a resident's own `--internal` network, after `jobNetworkFor`'s `-net` for a job. */
export const RESIDENT_NETWORK_SUFFIX = "-net";

/**
 * A resident's name as the `residents` block keys it (`INT-RESIDENTS-BLOCK`): 2 to 24 of a-z, 0-9 and `-`, starting
 * with a letter and ending with a letter or digit. Short enough that `pi-resident-<name>-net` stays a short runtime name,
 * and the runtimes' own name rule (`[a-zA-Z0-9][a-zA-Z0-9_.-]*`) holds without any sanitising, so a name maps to ONE
 * container and ONE network and back.
 */
export const RESIDENT_NAME_RE = /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/;

/**
 * Why `name` is not a resident's name, as a clause, or null when it is one. Besides `RESIDENT_NAME_RE`: no `--` (a name
 * reads as one word in a log line and a status row), and no `pi-` ANYWHERE, so the container and network never match a
 * substring filter for another pi-dispatch prefix (`pi-job-`, `pi-sandbox-`, `pi-resident-` itself). The name is never
 * echoed here; the caller names the entry.
 */
export function residentNameProblem(name) {
	if (typeof name !== "string" || !RESIDENT_NAME_RE.test(name)) return "must be 2 to 24 of a-z, 0-9 and -, starting with a letter and ending with a letter or digit";
	if (name.includes("--")) return "must not hold -- (two dashes together)";
	if (name.includes("pi-")) return "must not contain pi- anywhere, so its container and network can never match another pi-dispatch prefix's substring filter";
	return null;
}

/** `pi-resident-<name>`: the one name a resident's container answers to, for the stop, the boot sweep and the logs. */
export function residentContainerName(name) {
	return `${RESIDENT_NAME_PREFIX}${name}`;
}

/** `pi-resident-<name>-net`: the resident's own `--internal` network, the one the egress proxy is attached to. */
export function residentNetworkName(name) {
	return `${RESIDENT_NAME_PREFIX}${name}${RESIDENT_NETWORK_SUFFIX}`;
}

/**
 * Whether a runtime name is in the resident namespace: ANCHORED at the start, as `isJobNamespace` is for jobs, because a
 * runtime's `--filter name=pi-resident-` is a substring match and also returns an operator's own `my-pi-resident-notes`.
 * A non-string is false, never a throw.
 */
export function isResidentNamespace(name) {
	return typeof name === "string" && name.startsWith(RESIDENT_NAME_PREFIX);
}

/**
 * The resident a container name belongs to, or null: `pi-resident-<name>` whose `<name>` passes the name rule. For the
 * boot sweep, which lists the namespace and must tell its own containers from a name that only starts the same way.
 */
export function residentOfContainer(containerName) {
	if (!isResidentNamespace(containerName)) return null;
	const name = containerName.slice(RESIDENT_NAME_PREFIX.length);
	return residentNameProblem(name) === null ? name : null;
}

/** The resident a network name belongs to, or null: `pi-resident-<name>-net` whose `<name>` passes the name rule. */
export function residentOfNetwork(networkName) {
	if (!isResidentNamespace(networkName) || !networkName.endsWith(RESIDENT_NETWORK_SUFFIX)) return null;
	const name = networkName.slice(RESIDENT_NAME_PREFIX.length, -RESIDENT_NETWORK_SUFFIX.length);
	return residentNameProblem(name) === null ? name : null;
}
