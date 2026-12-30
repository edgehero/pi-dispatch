/**
 * A resident's container (issue #1136, `DES-RESIDENT-SUPERVISOR` "Running the container", `INT-RESIDENT-RUNTIME-CONTRACT`):
 * its argv, its run and the runtime steps the supervisor takes around it. Its OWN path, never the job's
 * (`run-container.mjs` through `makeProcessor`): a job attempt is bounded by the job's limits and, with no activity watch
 * armed, by the 30-minute wall clock (`WALL_CLOCK_FALLBACK_MS`, job-limit-rules.mjs), which would end a resident a
 * half hour into its day. A resident runs until the worker stops it; the heartbeat is its watch.
 *
 *   `buildResidentRunArgs(spec)`  the `docker run` or `podman run` argv: the job's isolation flags (`ISOLATION_FLAGS`),
 *                                 the job's env rule (`jobEnvArgs`), Podman's pinned namespaces, plus a read-only root
 *                                 with a tmpfs `/tmp`, `-i` for the exit key, the resident's own size, parent cgroup,
 *                                 network and mounts. Nothing else: no `-p`, no `-t`, no daemon socket, no other mount.
 *   `runResidentContainer(...)`   the attached run: a fresh exit key down stdin and stdin closed, stdout and stderr to a
 *                                 size-capped segment log on disk, the signed exit line read from a bounded tail of
 *                                 stdout, as a job's is (`authenticExitLines`).
 *   the runtime steps             listing, stopping and removing what is in the resident namespace (`pi-resident-`),
 *                                 anchored, so a `pi-job-` or `pi-sandbox-` container is never touched.
 *
 * Every runtime call goes through an injected spawn or step, so a test never reaches a real docker or podman.
 */

import { starterDeskPath } from "./starter-format.mjs";
import { spawn as nodeSpawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname } from "node:path";
import { CONTAINER_HOME, SIZE_LABEL_CPU, SIZE_LABEL_MEM, assertJobUser } from "./container-spec.mjs";
import { isResidentNamespace, residentContainerName, residentNameProblem, residentNetworkName, residentOfContainer, residentOfNetwork } from "./container-names.mjs";
import { BARE_ENV_NAME, ISOLATION_FLAGS, PODMAN_PINNED_FLAGS, assertJobEnvArgv, jobClientEnv, jobEnvArgs } from "./docker-run.mjs";
import { runWithInput } from "./endpoint-grants.mjs";
import { secretFileNameAllowed, secretFileNamesDistinct } from "./secret-file-names.mjs";
import { CPU_SHARES_MAX, PARENTLESS_SHARES_MAX, cpuSharesOf, formatCpus, formatMemory, pidsLimitOf, shmMiBOf } from "./job-size.mjs";
import { modelListProblem } from "./model-ref.mjs";
import { subscriptionAuthValue } from "./env-allowlist.mjs";
import { RESIDENT_HEARTBEAT_CONTAINER_PATH, RESIDENT_HEARTBEAT_MOUNT, mountableHostPath, residentPaths } from "./residents.mjs";
import { RESIDENT_LOG_CAP_BYTES, residentLogPath } from "./resident-records.mjs";
import { RESIDENT_PAGE_VERSION } from "./resident-page.mjs";
import { authenticExitLines } from "./run-history.mjs";
import { createChatFrameWriter, createChatRecordReader } from "./fleet-chat-channel.mjs";
import { keyFrame } from "./steer-framing.mjs";
import { SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";
/**
 * The variables a route's token travels in (subscription-routes.mjs `env`). One of pi-dispatch's own (`PI_DISPATCH_...`,
 * issue #1397, for a provider pi reads no key variable for) is a subscription token's variable too; any other `PI_` name
 * in a snapshot is refused, as before.
 */
const ROUTE_ENV_NAMES = new Set(SUBSCRIPTION_ROUTE_PROVIDERS.map((provider) => subscriptionRoute(provider).env));

/**
 * The parent cgroup every resident runs under (`DES-HOST-BUDGET`): its own slice beside the jobs' `pidispatch.slice`,
 * so the jobs' quota (the host's CPU budget less the residents' reservations) never covers a resident, and each resident
 * is held to its own hard `--cpus`. Created by the runtime on first use, as the jobs' parent is.
 */
export const RESIDENT_CGROUP_PARENT = "piresident.slice";

/** The mounts' container paths (`INT-RESIDENT-RUNTIME-CONTRACT`, "Mounts"). */
export const RESIDENT_MOUNTS = Object.freeze({
	state: "/state",
	heartbeat: RESIDENT_HEARTBEAT_MOUNT,
	feed: "/feed",
	exchangeOut: "/exchange/out",
	exchangeIn: "/exchange/in",
	credentials: "/run/pi-dispatch/credentials",
	secretFiles: "/run/secrets",
	// Issue #1136, spend: the per-resident copy of the overlay's models.json, where a job's overlay puts it.
	models: "/opt/pi-global/models.json",
	// Issue #1162: the pages outlet, read-write, for an entry with `pages`. The worker reads it on its own cadence.
	pages: "/pages",
	// Issue #1166: the answers to its page's questions, read-only, for an entry with `pages.questions`. Only the worker writes it.
	inbox: "/inbox",
	// Issue #1193: a desk's starter, its desk/ folder only, read-only. The console wrote it at the starter's Confirm.
	starter: "/starter",
});

/**
 * The names a writer's forge token goes in under, the job's own (`FORGES.github.tokenVars`): the runner renews and
 * withdraws exactly these (`FORGE_TOKEN_VARS`, image/runner/src/credential-refresh.mjs), which is why a writer is
 * `github.com` only.
 */
export const RESIDENT_FORGE_TOKEN_VARS = Object.freeze(["GH_TOKEN", "GITHUB_TOKEN"]);

/**
 * PI_ALLOWED_MODELS of a resident that lists no models (a writer, or an entry with none): the one value the runner and
 * every pi child's meter parse as "no model at all" (image/runner/src/config.mjs `NO_MODELS_VALUE`), so a child the
 * resident starts inherits the list it is held to, rather than finding no list and running unrestricted.
 */
export const RESIDENT_NO_MODELS_VALUE = "none";

/** How long the worker's stop waits for the resident to end on its own after SIGTERM, in seconds. */
export const RESIDENT_STOP_GRACE_S = 30;
/** The segment log's cap in bytes (`resident-records.mjs`, where its readers read it too): past it the log keeps its newest part. */
export { RESIDENT_LOG_CAP_BYTES };
/** What the log keeps of itself when it passes the cap. */
export const RESIDENT_LOG_KEEP_BYTES = 64 * 1024;
/** The bounded tail of stdout the exit line is read from, the job sink's (`TAIL_CAP_BYTES`, run-history.mjs). */
export const RESIDENT_EXIT_TAIL_BYTES = 8 * 1024;
/**
 * The Docker daemon's copy of the container's output, bounded: `local` is a built-in driver that takes these options
 * whatever the daemon's default driver is (the default `json-file` keeps everything for a container's life, a day for a
 * resident). The worker reads the attached stream, never this copy. Podman keeps its own default: its options depend on
 * the account's driver, and an option the driver does not take refuses the run, which nothing here has measured.
 */
export const RESIDENT_DOCKER_LOG_FLAGS = Object.freeze(["--log-driver=local", "--log-opt=max-size=10m", "--log-opt=max-file=2"]);
/** The bound on one listing or stop step, beyond a stop's own grace. */
export const RESIDENT_STEP_TIMEOUT_MS = 15_000;

const DIGEST_IMAGE = /^[^\s"\\\x00-\x1f\x7f-][^\s"\\\x00-\x1f\x7f]{0,511}@sha256:[0-9a-f]{64}$/;

function checkedHostPath(field, path, { optional = false } = {}) {
	if (optional && (path === null || path === undefined)) return null;
	// One `-v` token holds `host:container[:options]`: a `:` or a control byte in the host path would move where the
	// container path starts, and a relative path names a volume. The loader holds an entry's folders to the same rule.
	if (!mountableHostPath(path)) throw new Error(`resident run: refusing ${field}: not an absolute host path a mount can carry`);
	return path;
}

/**
 * The resident's container env (the closed map, `INT-RESIDENT-RUNTIME-CONTRACT` "Environment"), built from nothing but
 * its arguments: `name`, `command` (the entry's, with its slash), `heartbeat` (false for none), `segmentEndMs`,
 * `maxTurns`, `maxCostMicros` (0 for a resident that holds no model key), `egressEnv` (the proxy variables of a job on an
 * egress network) and `user` (with a job user, HOME is the image's home, the job path's pairing). The exit key is
 * stdin's, never here.
 *
 * Issue #1136, spend: `models` is the entry's model list (`provider/id` strings) or null, passed as PI_ALLOWED_MODELS,
 * the model guard's own variable, on EVERY container of a model-side resident, the keyless one after a spent hold
 * included, so the runtime is restricted to them (`resident-model-unlisted`); with none it is `RESIDENT_NO_MODELS_VALUE`,
 * which the runner and its pi children read as no model at all, so the runner allows no model at
 * all. `sessionModel` is `{ provider, model }` or null: the session model, PI_PROVIDER and PI_MODEL as a job's, only
 * while a model key is held (the entry's first listed chat model, chosen by the caller), and on the list.
 *
 * `keys` is the model side's provider keys, variable -> value, resolved by the caller at this start
 * (`resolveResidentModelKeys`), or none. Each goes in the map under its own name, so the argv carries it as a bare
 * `-e NAME` and its value travels in the runtime client's environment, never on the argv (issue #1114, `jobEnvArgs`). A
 * name is a variable a shell can spell, never one of the map's own (`PI_*` but a keyless endpoint's fixed variable) or
 * the proxy's.
 *
 * `keyless` is the rest of a UTC day whose hold was spent (or of which nothing was left): no key, no session model and
 * a cap of 0, with `PI_RESIDENT_KEYLESS=1`, so the runner answers each model call with its refusal and goes on rather
 * than end the segment on it.
 *
 * Issue #1136, the writer side: `forgeToken` is the token of the operator's renewable profile, resolved at this start
 * (`resident-credentials.mjs`), or null. It goes in as `GH_TOKEN` and `GITHUB_TOKEN`, each a bare `-e NAME` like a job's
 * minted token, with `PI_CREDENTIAL_REFRESH=1`, so the runner applies each renewal the worker drops and removes both on
 * a drop whose `forge` is null (`INT-CREDENTIAL-DROP`). `secretFileNames` are the entry's `secretFiles` names: each is
 * set to its file's path under `/run/secrets`, never its value, and `PI_SECRET_FILES` lists them, the job path's
 * contract (#919) that the runner verifies before anything loads. Never beside a provider key: one kind of credential.
 *
 * Issue #1218: `subscriptions` are the leased snapshots of a model-side resident on a ChatGPT or Claude subscription
 * (`subscriptionRuntime.prepare`), each token under its own variable as a bare `-e NAME`, their closed metadata as
 * `PI_SUBSCRIPTION_AUTH` (the job path's spelling, `subscriptionAuthValue`), and `PI_CREDENTIAL_REFRESH=1`, so the
 * runner applies each renewal the worker drops. `allowanceMicros` is the day hold's rest at list price for a notional
 * session (a connection with no paid extra usage), as `PI_SUBSCRIPTION_ALLOWANCE_MICROS`: the runner bounds those calls by
 * it as the cap bounds paid ones.
 */
export function residentEnv({ name, command, heartbeat, segmentEndMs, maxTurns, maxCostMicros = 0, egressEnv = {}, user = null, models = null, sessionModel = null, keys = {}, keyless = false, forgeToken = null, secretFileNames = [], fleetChat = false, subscriptions = [], allowanceMicros = null, questions = false, messages = false, forgeRead = false, proposeNotes = false }) {
	if (residentNameProblem(name) !== null) throw new TypeError("residentEnv: not a resident name");
	if (typeof messages !== "boolean") throw new TypeError("residentEnv: messages says whether the entry declares messages");
	// Issue #1263: a flag, never a credential: the read is its worker's, with the worker's own token, on the host.
	if (typeof forgeRead !== "boolean" || (forgeRead && (forgeToken !== null || fleetChat))) throw new TypeError("residentEnv: forgeRead says whether the entry's worker reads items for it, and a writer or the Assistant takes none");
	if (typeof proposeNotes !== "boolean" || (proposeNotes && fleetChat)) throw new TypeError("residentEnv: proposeNotes says whether the entry may propose notes, and the Assistant may not");
	if (typeof command !== "string" || !command.startsWith("/") || command.length < 2) throw new TypeError("residentEnv: command is the entry's /name args");
	if (!Number.isSafeInteger(segmentEndMs) || segmentEndMs <= 0) throw new TypeError("residentEnv: segmentEndMs is an epoch in milliseconds");
	if (!Number.isSafeInteger(maxTurns) || maxTurns < 1) throw new TypeError("residentEnv: maxTurns is a positive integer");
	if (!Number.isSafeInteger(maxCostMicros) || maxCostMicros < 0) throw new TypeError("residentEnv: maxCostMicros is a count of micro-dollars");
	if (models !== null && modelListProblem(models) !== null) throw new TypeError("residentEnv: models is the entry's list of provider/model refs, or null");
	if (sessionModel !== null && !(models !== null && typeof sessionModel?.provider === "string" && typeof sessionModel?.model === "string" && models.includes(`${sessionModel.provider}/${sessionModel.model}`))) {
		throw new TypeError("residentEnv: sessionModel is one of the listed models, or null");
	}
	if (keys === null || typeof keys !== "object" || Array.isArray(keys)) throw new TypeError("residentEnv: keys is an object of variable names to values");
	for (const [key, value] of Object.entries(keys)) {
		if (!BARE_ENV_NAME.test(key) || (key.startsWith("PI_") && key !== "PI_DISPATCH_KEYLESS") || Object.hasOwn(egressEnv ?? {}, key) || typeof value !== "string" || value === "") throw new TypeError("residentEnv: a key is a provider variable with a value");
	}
	if (forgeToken !== null && (typeof forgeToken !== "string" || !/^[\x21-\x7e]{8,4096}$/.test(forgeToken))) throw new TypeError("residentEnv: forgeToken is the renewable profile's token, or null");
	if (!Array.isArray(secretFileNames) || !secretFileNamesDistinct(secretFileNames) || secretFileNames.some((file) => !secretFileNameAllowed(file) || file.startsWith("PI_") || RESIDENT_FORGE_TOKEN_VARS.includes(file) || file === "HOME" || Object.hasOwn(egressEnv ?? {}, file))) {
		throw new TypeError("residentEnv: secretFileNames are the entry's file secret names");
	}
	if ((forgeToken !== null || secretFileNames.length > 0) && (Object.keys(keys).length > 0 || models !== null)) throw new TypeError("residentEnv: a resident holds a model key or a forge credential, never both");
	// The keyless rest of a spent day: a model-side container with nothing to spend and nothing to spend it with.
	if (typeof keyless !== "boolean" || (keyless && (models === null || maxCostMicros !== 0 || sessionModel !== null || Object.keys(keys).length > 0))) throw new TypeError("residentEnv: keyless is a model-side container with no key, no session model and a cap of 0");
	// Issue #1191: the fleet chat, a model side whose one command is built into the image, on the stdin frame channel.
	if (typeof fleetChat !== "boolean" || (fleetChat && (models === null || command !== "/fleet-chat" || forgeToken !== null))) throw new TypeError("residentEnv: fleetChat is a model side running /fleet-chat");
	// At most as many snapshots as the subscription route table has providers (subscription-routes.mjs, issue #1397).
	if (!Array.isArray(subscriptions) || subscriptions.length > SUBSCRIPTION_ROUTE_LIMIT || subscriptions.some((s) => s === null || typeof s !== "object" || typeof s.provider !== "string" || s.env === null || typeof s.env !== "object")) throw new TypeError("residentEnv: subscriptions are the leased snapshots");
	if (subscriptions.length > 0 && (models === null || forgeToken !== null || keyless)) throw new TypeError("residentEnv: a subscription session is a model side holding a model login");
	if (allowanceMicros !== null && (!Number.isSafeInteger(allowanceMicros) || allowanceMicros < 0 || subscriptions.length === 0)) throw new TypeError("residentEnv: allowanceMicros is a notional session's day allowance");
	const subscriptionEnv = {};
	for (const snapshot of subscriptions) {
		for (const [key, value] of Object.entries(snapshot.env)) {
			if (!BARE_ENV_NAME.test(key) || (key.startsWith("PI_") && !ROUTE_ENV_NAMES.has(key)) || Object.hasOwn(egressEnv ?? {}, key) || typeof value !== "string" || value === "") throw new TypeError("residentEnv: a subscription token is a provider variable with a value");
			subscriptionEnv[key] = value;
		}
	}
	const subscription = subscriptions.length === 0 ? {} : { ...subscriptionEnv, PI_SUBSCRIPTION_AUTH: subscriptionAuthValue(subscriptions), PI_CREDENTIAL_REFRESH: "1", ...(allowanceMicros !== null ? { PI_SUBSCRIPTION_ALLOWANCE_MICROS: String(allowanceMicros) } : {}) };
	const forge = forgeToken === null ? {} : { ...Object.fromEntries(RESIDENT_FORGE_TOKEN_VARS.map((variable) => [variable, forgeToken])), PI_CREDENTIAL_REFRESH: "1" };
	const files = secretFileNames.length === 0 ? {} : { ...Object.fromEntries(secretFileNames.map((file) => [file, `${RESIDENT_MOUNTS.secretFiles}/${file}`])), PI_SECRET_FILES: secretFileNames.join(",") };
	return {
		...keys,
		...subscription,
		...files,
		...forge,
		...egressEnv,
		PI_RESIDENT: "1",
		PI_RESIDENT_NAME: name,
		...(heartbeat === false ? {} : { PI_RESIDENT_HEARTBEAT: RESIDENT_HEARTBEAT_CONTAINER_PATH }),
		PI_RESIDENT_SEGMENT_END_MS: String(segmentEndMs),
		// The runner adds the slash back (`parseCommand`, image/runner/src/config.mjs).
		PI_COMMAND: command.slice(1),
		PI_MAX_TURNS: String(maxTurns),
		PI_MAX_COST_MICROS: String(maxCostMicros),
		PI_ALLOWED_MODELS: models !== null ? models.join(",") : RESIDENT_NO_MODELS_VALUE,
		...(keyless ? { PI_RESIDENT_KEYLESS: "1" } : {}),
		...(sessionModel !== null ? { PI_PROVIDER: sessionModel.provider, PI_MODEL: sessionModel.model } : {}),
		// Issue #1191: the fleet chat keeps its stdin open after the key, as frame 1 of the frame channel its messages follow.
		PI_EXIT_AUTH: fleetChat ? "stdin-frames" : "stdin",
		...(fleetChat ? { PI_FLEET_CHAT: "1" } : {}),
		// Issue #1193: whether its page may ask questions (`pages.questions`), so a starter's desk asks only where the worker
		// takes a question block; its /inbox is mounted for its pins either way.
		// Issue #1462: and the newest page version its worker reads: 2 may ask for a To do, 3 (issue #1743) may hold a step's command, page or message. An older worker sets
		// none, which a resident reads as 1: a To do there would refuse its whole page (resident-page.mjs).
		...(questions ? { PI_RESIDENT_QUESTIONS: "1", PI_RESIDENT_PAGE_VERSION: String(RESIDENT_PAGE_VERSION) } : {}),
		// Issue #1266: whether its entry declares messages, so its runner offers the message tools and its desk reads them.
		// What a message may say and who may send it are the worker's to judge; the runner only reads and writes files.
		...(messages ? { PI_RESIDENT_MESSAGES: "1" } : {}),
		// Issue #1263: whether its worker reads an item's text for it, so its runner offers item_text and its desk may ask.
		// The value is "1" and nothing else: no forge token, repository list or address of the forge rides with it.
		...(forgeRead ? { PI_RESIDENT_FORGE_READ: "1" } : {}),
		// Issue #1317: whether it may propose notes about its project, so its runner offers note_propose and its desk may. Never
		// a job's PI_PROPOSE_NOTES, whose tool writes an /outbox no resident has.
		...(proposeNotes ? { PI_RESIDENT_PROPOSE_NOTES: "1" } : {}),
		// The name a runner log line and the exit line carry, as a job's carry its container's.
		PI_JOB_ID: residentContainerName(name),
		// The job's narrowing, for the job's reason: nothing in a resident installs a package at run time.
		PI_OFFLINE: "1",
		...(user !== null ? { HOME: CONTAINER_HOME } : {}),
	};
}

/**
 * The `docker run` or `podman run` argv for one resident container (the leading binary excluded). `spec`:
 *
 *   bin            `docker` or `podman`: Podman's argv carries `--userns=keep-id` and its pinned namespaces after the
 *                  user, as a podman job's does (`podmanArgsFromSpec`), and needs a user for it
 *   name, image    the entry's name and its digest-pinned image
 *   memMiB, cpuCenti  the entry's size: `--memory` with swap equal to it, its own hard `--cpus`, the CPU weight and
 *                  `/dev/shm` from the job's rules
 *   cgroupParent   `RESIDENT_CGROUP_PARENT`, or null where the runtime cannot take a parent (`cgroupParentFor`)
 *   user           `"<uid>:<gid>"` or null for the image's own user, the job path's decision for that venue
 *   relabel        true where the runtime confines containers with SELinux: the worker's own per-resident folders
 *                  (heartbeat, feed, credentials, file secrets, pages, inbox) carry `:Z`; the operator's `/state` and exchange
 *                  directories never do, as a local job's workspace never does
 *   mounts         `{ state, heartbeat, feed, exchangeOut?, exchangeIn?, credentials?, secretFiles?, models?, pages?, inbox?, starter?, adapters? }`
 *                  host paths; `models` is the per-resident models.json copy, mounted read-only as a file at
 *                  `RESIDENT_MOUNTS.models`, `pages` the pages outlet (issue #1162), read-write at `RESIDENT_MOUNTS.pages`,
 *                  and `inbox` the answers to its questions (issue #1166) and to its pins (issue #1192), read-only at
 *                  `RESIDENT_MOUNTS.inbox`, for every entry with `pages`
 *   env            the closed map, `residentEnv`'s
 *
 * Throws on anything outside those rules: a builder refusal is a resident that does not start, never a container with
 * less isolation.
 */
export function buildResidentRunArgs(spec) {
	const { bin, name, image, memMiB, cpuCenti, cgroupParent = RESIDENT_CGROUP_PARENT, user = null, relabel = false, mounts = {}, env = {} } = spec ?? {};
	if (bin !== "docker" && bin !== "podman") throw new Error("resident run: bin must be docker or podman");
	if (residentNameProblem(name) !== null) throw new Error("resident run: not a resident name");
	if (typeof image !== "string" || !DIGEST_IMAGE.test(image)) throw new Error("resident run: the image must be pinned by its digest");
	if (!Number.isSafeInteger(memMiB) || memMiB < 64 || !Number.isSafeInteger(cpuCenti) || cpuCenti < 1) throw new Error("resident run: memMiB and cpuCenti are the entry's size");
	if (cgroupParent !== RESIDENT_CGROUP_PARENT && cgroupParent !== null) throw new Error(`resident run: the cgroup parent is ${RESIDENT_CGROUP_PARENT} or none`);
	if (typeof relabel !== "boolean") throw new Error("resident run: relabel must be a boolean");
	assertJobUser(user);
	if (bin === "podman" && user === null) throw new Error("resident run: a podman resident runs keep-id, which needs a user");
	const memory = formatMemory(memMiB);
	const shares = cpuSharesOf(cpuCenti);
	const args = ["run", `--name=${residentContainerName(name)}`, ...ISOLATION_FLAGS, `--pids-limit=${pidsLimitOf(memMiB)}`, `--memory=${memory}`, `--memory-swap=${memory}`, `--cpus=${formatCpus(cpuCenti)}`];
	args.push(`--cpu-shares=${Math.min(cgroupParent === null ? PARENTLESS_SHARES_MAX : CPU_SHARES_MAX, shares)}`, `--shm-size=${formatMemory(shmMiBOf(memMiB))}`);
	if (cgroupParent !== null) args.push(`--cgroup-parent=${cgroupParent}`);
	args.push(`--label=${SIZE_LABEL_MEM}=${memMiB}`, `--label=${SIZE_LABEL_CPU}=${cpuCenti}`);
	args.push(`--network=${residentNetworkName(name)}`);
	if (user !== null) args.push(`--user=${user}`);
	if (bin === "podman") args.push("--userns=keep-id", ...PODMAN_PINNED_FLAGS);
	// A read-only root: `/state` is the one place that survives a restart, and `/tmp` is memory, inside `--memory`.
	args.push("--read-only", "--tmpfs", "/tmp", "-i");
	if (bin === "docker") args.push(...RESIDENT_DOCKER_LOG_FLAGS);
	args.push(...jobEnvArgs(env).args);
	const own = relabel ? ["Z"] : [];
	const mount = (host, container, readOnly, options) => {
		const list = [...(readOnly ? ["ro"] : []), ...options];
		args.push("-v", `${host}:${container}${list.length > 0 ? `:${list.join(",")}` : ""}`);
	};
	mount(checkedHostPath("state", mounts.state), RESIDENT_MOUNTS.state, false, []);
	mount(checkedHostPath("heartbeat", mounts.heartbeat), RESIDENT_MOUNTS.heartbeat, false, own);
	mount(checkedHostPath("feed", mounts.feed), RESIDENT_MOUNTS.feed, true, own);
	const out = checkedHostPath("exchangeOut", mounts.exchangeOut, { optional: true });
	const into = checkedHostPath("exchangeIn", mounts.exchangeIn, { optional: true });
	if (out !== null) mount(out, RESIDENT_MOUNTS.exchangeOut, false, []);
	if (into !== null) mount(into, RESIDENT_MOUNTS.exchangeIn, true, []);
	const credentials = checkedHostPath("credentials", mounts.credentials, { optional: true });
	const secretFiles = checkedHostPath("secretFiles", mounts.secretFiles, { optional: true });
	if (credentials !== null) mount(credentials, RESIDENT_MOUNTS.credentials, true, own);
	if (secretFiles !== null) mount(secretFiles, RESIDENT_MOUNTS.secretFiles, true, own);
	const models = checkedHostPath("models", mounts.models, { optional: true });
	if (models !== null) mount(models, RESIDENT_MOUNTS.models, true, own);
	const pages = checkedHostPath("pages", mounts.pages, { optional: true });
	if (pages !== null) mount(pages, RESIDENT_MOUNTS.pages, false, own);
	const inbox = checkedHostPath("inbox", mounts.inbox, { optional: true });
	if (inbox !== null) mount(inbox, RESIDENT_MOUNTS.inbox, true, own);
	// No `:Z`: the folder is the deployment's, which two desks of one starter share, as `/state` is never relabelled.
	const starter = checkedHostPath("starter", mounts.starter, { optional: true });
	if (starter !== null) mount(starter, RESIDENT_MOUNTS.starter, true, []);
	// Issue #1218: a Claude subscription's reviewed adapter package, only its own staged folder, read-only at the path the
	// snapshot names under /opt/pi-global/packages (never the whole overlay). No `:Z`: the jobs' overlay shares the label.
	for (const adapter of Array.isArray(mounts.adapters) ? mounts.adapters : []) {
		if (typeof adapter?.container !== "string" || !/^\/opt\/pi-global\/packages\/[A-Za-z0-9._@/-]+$/.test(adapter.container) || adapter.container.includes("..")) throw new Error("resident run: an adapter mount is a folder under /opt/pi-global/packages");
		mount(checkedHostPath("adapter", adapter.host), adapter.container, true, []);
	}
	args.push(`--workdir=${RESIDENT_MOUNTS.state}`, image);
	return args;
}

/**
 * The signed exit line of a finished run: the last line in `tail` signed with `key` (`authenticExitLines`), parsed, or
 * null. `verified` is true when there is one and its `code` is the container's own exit code.
 */
export function residentExitOf(tail, key, code) {
	const lines = authenticExitLines(String(tail ?? ""), key);
	if (lines === "") return { line: null, verified: false };
	let line = null;
	try {
		line = JSON.parse(lines.split("\n").at(-1));
	} catch {
		line = null;
	}
	return { line, verified: line !== null && Number.isSafeInteger(code) && line.code === code };
}

/**
 * One attached resident container. `bin` and `args` are the venue's CLI and `buildResidentRunArgs`'s argv, `env` the
 * closed map they were built from (each bare `-e NAME` takes its value from the CLI's environment, `jobClientEnv`, and
 * the argv is held to the map first, `assertJobEnvArgv`), `logPath` the segment log (`residentLogPath`).
 *
 * Returns `{ key, done, kill }` at once, or throws when nothing could be started (the log could not be opened, the argv
 * is not the map's). `done` resolves `{ code, line, verified, error }` when the CLI child has closed: `code` the
 * container's exit code (null when the child died on a signal or never ran, `error` then naming why), `line` and
 * `verified` `residentExitOf`'s. `kill(signal)` ends the CLI child; it does not stop the container, which the
 * supervisor's stop does by name.
 *
 * The key is minted here, written down stdin and stdin closed at once, as a job's is: never in the argv, the env or a
 * log. Output goes to the log by `writeSync` on one descriptor, never collected in memory past the 8 KiB tail of stdout
 * the exit line is read from and the part a cut keeps; past `logCap` bytes the file is cut to its newest part (at most
 * `RESIDENT_LOG_KEEP_BYTES`, a quarter of the cap) and goes on.
 */
export function runResidentContainer({ bin, args, env, logPath, spawnFn = nodeSpawn, fs = nodeFs, hostEnv = process.env, mintExitKey = () => randomBytes(32).toString("hex"), logCap = RESIDENT_LOG_CAP_BYTES, chat = false }) {
	const clientEnv = jobClientEnv(env, hostEnv);
	assertJobEnvArgv(args, env, clientEnv);
	// What a cut keeps: the newest part, never more than a quarter of the cap, so a cut always makes room.
	const keepBytes = Math.min(RESIDENT_LOG_KEEP_BYTES, Math.floor(logCap / 4));
	const key = mintExitKey();
	fs.mkdirSync(dirname(logPath), { recursive: true, mode: 0o700 });
	const fd = fs.openSync(logPath, "w", 0o600);
	let size = 0;
	let recent = Buffer.alloc(0);
	let tail = Buffer.alloc(0);
	let closed = false;
	const keepTail = (buf, chunk, cap) => {
		const joined = Buffer.concat([buf, chunk]);
		return joined.length > cap ? joined.subarray(joined.length - cap) : joined;
	};
	const write = (chunk) => {
		if (closed) return;
		const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		try {
			if (size + data.length > logCap) {
				// Cut to the newest part rather than stop: what the resident said last is what a person reading the log
				// after a crash wants, and the file never grows past the cap.
				fs.ftruncateSync(fd, 0);
				const keep = keepTail(recent, data, keepBytes);
				fs.writeSync(fd, keep, 0, keep.length, 0);
				size = keep.length;
			} else {
				fs.writeSync(fd, data, 0, data.length, size);
				size += data.length;
			}
		} catch {
			// A log that cannot be written loses output, never the run: the exit line is read from the tail below.
		}
		recent = keepTail(recent, data, keepBytes);
	};
	let settle;
	const done = new Promise((resolve) => {
		settle = resolve;
	});
	let finished = false;
	const finish = (code, error = null) => {
		if (finished) return;
		finished = true;
		closed = true;
		try {
			fs.closeSync(fd);
		} catch {
			// already closed
		}
		const exit = residentExitOf(tail.toString("utf8"), key, code);
		settle({ code, line: exit.line, verified: exit.verified, error });
	};
	let child;
	try {
		child = spawnFn(bin, args, { stdio: ["pipe", "pipe", "pipe"], env: clientEnv });
	} catch (error) {
		finish(null, typeof error?.code === "string" ? error.code : "spawn-failed");
		return { key, done, kill() {} };
	}
	child.stdout?.on("data", (chunk) => {
		const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
		tail = keepTail(tail, data, RESIDENT_EXIT_TAIL_BYTES);
		write(data);
	});
	// Issue #1191: the fleet chat's stderr carries its signed records beside its own output. Records go to the relay (held
	// until one listens, a few at most: the relay listens as soon as the run starts), everything else to the log, so a
	// conversation's words never land in the host's log files.
	let chatListener = null;
	let chatQueued = [];
	const chatDrops = { count: 0 };
	const records = chat
		? createChatRecordReader({
				key,
				onRecord: (record) => (chatListener ? chatListener(record) : chatQueued.length < 64 && chatQueued.push(record)),
				onDrop: () => (chatDrops.count += 1),
				onOther: (bytes) => write(bytes),
			})
		: null;
	child.stderr?.on("data", (chunk) => (records ? records.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))) : write(chunk)));
	child.stderr?.on?.("end", () => records?.end());
	child.on("error", (error) => finish(null, typeof error?.code === "string" ? error.code : "spawn-failed"));
	child.on("close", (code, signal) => finish(typeof code === "number" ? code : null, typeof code === "number" ? null : signal ? "signal" : "no-code"));
	// The runner drains stdin to EOF before anything else runs, so the key is out of the pipe before any code of the
	// resident's exists. A child that exits without reading it must not throw EPIPE out of the worker.
	child.stdin?.on?.("error", () => {});
	// Issue #1191: the fleet chat's key is frame 1 of the frame channel, and its stdin stays open for the frames after it.
	let frames = null;
	try {
		if (chat) {
			const first = keyFrame(key);
			child.stdin?.write(first);
			frames = createChatFrameWriter({ key, consumed: first.length, write: (bytes) => child.stdin?.write(bytes) });
		} else child.stdin?.end(`${key}\n`);
	} catch {
		// the close above answers
	}
	return {
		key,
		done,
		...(chat
			? {
					chat: {
						/** One frame to the runner; false once the budget or the pipe is gone. */
						send: (payload) => (frames ? frames.send(payload) : false),
						/** The relay's listener for records, handed any that came before it. */
						listen(fn) {
							chatListener = fn;
							const queued = chatQueued;
							chatQueued = [];
							for (const record of queued) fn(record);
						},
						drops: () => chatDrops.count,
						close() {
							frames?.close();
							try {
								child.stdin?.end();
							} catch {
								// already gone
							}
						},
					},
				}
			: {}),
		kill(sig = "SIGKILL") {
			try {
				child.kill?.(sig);
			} catch {
				// already gone
			}
		},
	};
}

/**
 * A runtime step for the supervisor and the boot sweep: `(bin, args, { timeoutMs }) => Promise<{ code, stdout }>`, never
 * a throw (`code` null when it could not run or ran out of time), over `spawnFn`.
 */
export function residentStep(spawnFn = nodeSpawn) {
	return (bin, args, { timeoutMs = RESIDENT_STEP_TIMEOUT_MS } = {}) => runWithInput(spawnFn, bin, args, "", { timeoutMs });
}

const lines = (stdout) => String(stdout ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

/**
 * The resident containers a runtime holds, in any state, as `[{ container, name }]`: the namespace filter narrows on the
 * runtime's side (a substring match there), and the name is re-anchored here (`residentOfContainer`), so an operator's
 * `my-pi-resident-notes` and every `pi-job-` or `pi-sandbox-` name are left alone. Throws when the runtime did not
 * answer: a sweep that could not look must not read as one that found nothing.
 */
export async function listResidentContainers({ step, bin }) {
	const answer = await step(bin, ["ps", "-a", "--filter", "name=pi-resident-", "--format", "{{.Names}}"]);
	if (answer?.code !== 0) throw Object.assign(new Error(`${bin} ps did not answer`), { code: "runtime-unavailable" });
	return lines(answer.stdout).filter(isResidentNamespace).map((container) => ({ container, name: residentOfContainer(container) })).filter((row) => row.name !== null);
}

/** The resident networks a runtime holds, as `[{ network, name }]`, anchored as the containers are. Throws as they do. */
export async function listResidentNetworks({ step, bin }) {
	const answer = await step(bin, ["network", "ls", "--filter", "name=pi-resident-", "--format", "{{.Name}}"]);
	if (answer?.code !== 0) throw Object.assign(new Error(`${bin} network ls did not answer`), { code: "runtime-unavailable" });
	return lines(answer.stdout).map((network) => ({ network, name: residentOfNetwork(network) })).filter((row) => row.name !== null);
}

/**
 * Stop a resident's container by its name: SIGTERM, `graceSeconds` for it to end on its own (the runner writes its
 * signed line at once), then the runtime's SIGKILL; then remove whatever is left (`--rm` usually took it). Refuses a name
 * outside the namespace. `{ stopped }` says whether the stop answered; the removal's answer is not needed, a name already
 * gone is the goal.
 */
export async function stopResidentContainer({ step, bin, container, graceSeconds = RESIDENT_STOP_GRACE_S }) {
	if (residentOfContainer(container) === null) throw new Error("stopResidentContainer: not a resident container");
	const stop = await step(bin, ["stop", "-t", String(graceSeconds), container], { timeoutMs: graceSeconds * 1000 + RESIDENT_STEP_TIMEOUT_MS });
	await step(bin, ["rm", "-f", container]);
	return { stopped: stop?.code === 0 };
}

/**
 * The runner's reason when its backstop ended a segment a minute past its end with no SIGTERM
 * (`INT-RUNNER-EXIT-CODE-PROTOCOL`, image/runner/src/resident.mjs `RESIDENT_SEGMENT_BACKSTOP`): a planned end, read by
 * the supervisor as the segment's end, never as a crash.
 */
export const RESIDENT_SEGMENT_BACKSTOP_REASON = "resident-segment-backstop";

/**
 * One venue's runner for the supervisor: everything it asks of a runtime, bound to that venue's CLI.
 *
 *   venue, bin       `local` with `docker`, or `podman` with `podman`
 *   spawnFn, step    the spawn the run goes through and the bounded step the listings and stops go through
 *   logsDir          the run history, where `residentLogPath` puts each segment's log
 *   residentsDir     `PI_RESIDENTS_DIR`, the per-resident folders mounted into the container (`residentPaths`)
 *   startersDir      the deployment's starters folder (`startersDirOf`), whose `<starter>/desk` a desk mounts (issue #1193)
 *   egressEnv        the proxy variables a container on an egress network gets
 *   options(entry)   `async`: `{ user, relabel, cgroupParent }` from this venue's own job-user and cgroup decisions, the
 *                    ones its jobs are run under, or `{ refused: reason }` when the venue cannot run it now
 *
 * Returns `{ venue, bin, options, check, run, stop, listContainers, listNetworks }`. `check` builds the argv `run` would
 * build and runs nothing: the supervisor asks it before anything is made, so an entry this venue cannot run (a Podman
 * resident with no job user to map, a path the builder refuses) is a refused start, never a container that failed.
 */
export function makeResidentRunner({ venue, bin, spawnFn = nodeSpawn, step = residentStep(spawnFn), logsDir, residentsDir, startersDir = null, egressEnv = {}, options, fs = nodeFs, hostEnv = process.env, mintExitKey }) {
	if ((venue === "local" && bin !== "docker") || (venue === "podman" && bin !== "podman") || (venue !== "local" && venue !== "podman")) throw new Error("makeResidentRunner: local runs docker, podman runs podman");
	if (typeof options !== "function") throw new TypeError("makeResidentRunner: options is required");
	/** The env and the argv of one segment's container, built from the entry and the venue's decisions; throws on a refusal. */
	// Issue #1136: the entry's model list always (the keyless container after a spent hold included); the session model,
	// the cap, the provider keys and the models.json copy are the caller's, for a container that holds a model key, and
	// default to none, 0, none and none. A writer's drop folder and file secrets folder are mounted from its own folders
	// (`residentPaths`), and its token is the caller's (`forgeToken`, null for `check`, which builds the same mounts).
	const argvOf = ({ entry, segmentEndMs, maxTurns, options: chosen, sessionModel = null, maxCostMicros = 0, keys = {}, keyless = false, modelsFile = null, forgeToken = null, subscription = null }) => {
		const paths = residentPaths(residentsDir, entry.name);
		const user = chosen?.user ?? null;
		const writer = entry.side === "writer";
		const secretFileNames = writer && entry.secretFiles ? Object.keys(entry.secretFiles) : [];
		// Issue #1218: a subscription session's snapshots, its drop folder (the writer's own folder, mounted the same way) and
		// its adapter's staged folder, each read-only.
		const snapshots = Array.isArray(subscription?.snapshots) ? subscription.snapshots : [];
		const env = residentEnv({ name: entry.name, command: entry.command, heartbeat: entry.heartbeat, segmentEndMs, maxTurns, maxCostMicros, egressEnv, user, models: entry.models ?? null, sessionModel, keys, keyless, forgeToken, secretFileNames, fleetChat: entry.console === true, subscriptions: snapshots, allowanceMicros: subscription?.allowanceMicros ?? null, questions: entry.pages?.questions === true, messages: entry.messages !== undefined && entry.messages !== null, forgeRead: entry.forgeRead === true, proposeNotes: entry.proposeNotes === true });
		const args = buildResidentRunArgs({
			bin,
			name: entry.name,
			image: entry.image,
			memMiB: entry.memMiB,
			cpuCenti: entry.cpuCenti,
			cgroupParent: chosen?.cgroupParent === null ? null : RESIDENT_CGROUP_PARENT,
			user,
			relabel: chosen?.relabel === true,
			mounts: { state: entry.folder, heartbeat: paths.heartbeat, feed: paths.feed, exchangeOut: entry.exchange?.out ?? null, exchangeIn: entry.exchange?.in ?? null, models: modelsFile, credentials: writer || snapshots.length > 0 ? paths.credentials : null, secretFiles: secretFileNames.length > 0 ? paths.secretFiles : null, pages: entry.pages ? paths.pages : null, inbox: entry.pages ? paths.inbox : null, starter: typeof entry.starter === "string" && typeof startersDir === "string" ? starterDeskPath(startersDir, entry.starter) : null, adapters: Array.isArray(subscription?.adapters) ? subscription.adapters : [] },
			env,
		});
		return { env, args };
	};
	return {
		venue,
		bin,
		options,
		/** The argv `run` would build for these inputs, built and dropped: throws exactly where `run` would. */
		check(inputs) {
			argvOf(inputs);
		},
		/**
		 * Start one segment's container: `runResidentContainer`'s handle. Throws when the argv is refused, and for a writer
		 * handed no token: its container never starts without the credential its entry grants.
		 */
		run({ entry, segment, segmentEndMs, maxTurns, options: chosen, sessionModel = null, maxCostMicros = 0, keys = {}, keyless = false, modelsFile = null, forgeToken = null, subscription = null }) {
			if (entry.side === "writer" && forgeToken === null) throw new TypeError("resident run: a writer's container starts with its forge token");
			const { env, args } = argvOf({ entry, segmentEndMs, maxTurns, options: chosen, sessionModel, maxCostMicros, keys, keyless, modelsFile, forgeToken, subscription });
			return runResidentContainer({ bin, args, env, logPath: residentLogPath(logsDir, entry.name, segment), spawnFn, fs, hostEnv, ...(mintExitKey ? { mintExitKey } : {}), chat: entry.console === true });
		},
		stop: (container, { graceSeconds } = {}) => stopResidentContainer({ step, bin, container, ...(Number.isSafeInteger(graceSeconds) ? { graceSeconds } : {}) }),
		listContainers: () => listResidentContainers({ step, bin }),
		listNetworks: () => listResidentNetworks({ step, bin }),
	};
}
