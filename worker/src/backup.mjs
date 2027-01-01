/**
 * Backup and restore as commands (issue #1322; REQ-BACKUP-RESTORE, DES-BACKUP-RESTORE, INT-BACKUP-MANIFEST).
 *
 *   pi-dispatch backup <folder> [--drain [--drain-timeout <s>]] [--yes] [--with-sessions] [--deadline-ms <n>] [--report]
 *   pi-dispatch backup <folder> --check [--with-sessions] [--json]
 *   pi-dispatch restore <folder> --check [--expect-manifest <sha256>] [--json]
 *   pi-dispatch restore <folder> [--drain [--drain-timeout <s>]] [--yes] [--files-only] [--expect-manifest <sha256>] [--deadline-ms <n>] [--report]
 *
 * docs/backup.md's six manual steps, done in their order and checked. Two of them fail silently when done wrong (stop the
 * writers outermost first; keep the timestamps, or the retention sweep brings retired run records back for a second
 * window), and a restore brings back older counters, older one-shots and older holds without a word. So:
 *
 *   - RESOLVE every stateful path the way the services do (`BACKUP_STORES`: doctor's durable state line for the run
 *     history and the settings overlay, the `*_FILE` and `*_DIR` settings for the rest, read from this shell and the
 *     deployment's `.env` as every CLI verb reads them, refusing a disagreement);
 *   - STOP the writers in the documented order (worker, receiver, console, sandbox gateway) through `service stop`, see
 *     each one stopped, and refuse to copy while any writer still runs, a hand-run one included (`writerProcesses`);
 *     running jobs are listed and asked about first, and `--drain` waits for them as `service restart --drain` does;
 *   - COPY: the Valkey volume where this host runs the deployment's Valkey (stopped first, as a live BGSAVE is not
 *     enough with AOF on), then every file with its modification time kept, each one's size and sha256 in
 *     `manifest.json`; the session store and the checkpoints only with `--with-sessions`;
 *   - START everything again in reverse, and name the entries that hold secrets.
 *
 * A restore refuses a backup a newer release wrote and a manifest whose checksums do not match, BEFORE anything changes,
 * then says what it brings back (`restoreFindings`): the one-shots that fire again, the spend windows that under-count
 * (doctor's `dollars.window-reset`, judged on the counters the backup recorded), the held jobs that come back, and the
 * run records newer than the backup, which it keeps. It changes nothing with `--check`.
 *
 * What a restore trusts (issue #1322, the security review of #1293 PR 11): every source in the backup is a regular file
 * or folder of this account's, never a link; manifest.json is read again right before the first write and must hash as
 * it did (or as `--expect-manifest` says); each file is hashed as it is copied and renamed into place only when it is
 * the manifest's; a forge key goes back only as a `*.pem` of the folder or where a `.env` names a key path; and a console
 * token revoked since the backup stays revoked. A backup makes its folder itself, exclusively, and any folder under
 * `PI_BACKUP_DIR` (or any, where the caller asks: `strictFolders`) is held to the deployment folder's own rule. A SIGTERM,
 * a SIGINT or the run's own `--deadline-ms` stops the copy and starts everything again (`interrupted`).
 *
 * Issue #1293 (PR 11): the console's Back up now and Restore run these same commands, the host's worker starting them as
 * a run its service manager keeps (`host-backup.mjs`), so three things were added for that caller and hold for a person
 * too:
 *   - `--check` on backup as on restore: what a backup would stop, copy and keep secret, changing nothing; and `--json`
 *     with either check, one line of closed facts (counts, closed words, store and writer ids, never a path or a job's
 *     text) that the worker's preview is built from;
 *   - every refusal and failure carries a closed reason (`BACKUP_ENDING_REASONS`), and `--report` writes the run's
 *     record (`backup-record.mjs`, `.pi-dispatch-backup-run.json` here): running with its pid as it begins, then how it
 *     ended and how long the services were stopped;
 *   - both take the deployment's setup lock (`setup-lock.mjs`) before anything stops, so a backup or a restore never
 *     runs beside an upgrade, a pi update or a setup step. Run by hand in a folder the lock cannot be taken in (another
 *     account could change it) it says so and goes on, as before; with `--report` it refuses.
 *
 * Each host backs up its own files; the host that runs the deployment's Valkey also takes the volume (`scope: "full"`,
 * else `"files-only"`). Nothing here spends: no job, no model call (`CONST-BUDGET-BEFORE-TOKENS`). The run records are
 * read and copied only (`INT-RUN-HISTORY-FILE-CONTRACT`), and so are the run budget ledger's keys, inside the volume
 * (`INT-RUN-BUDGET-LEDGER`).
 */
import { spawn as nodeSpawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { automationNameProblem } from "./automation-name.mjs";
import { artifactsDirPath, checkpointsDirPath, logsDirPath, residentsDirPath, settingsFilePath, workerName } from "./config.mjs";
import { keptTokens, parseTokensFile, tokensFilePath } from "./console-tokens.mjs";
import { DEPLOYMENT_WINDOWS, deploymentWindowsAt, valkeyEndpointTag } from "./dollar-budget.mjs";
import { egressProxyName } from "./egress.mjs";
import { BLOCKLIST_NAME, PRIVATE_DIR_NAME } from "./egress-proxy-state.mjs";
import { markCouncilsRestored } from "./council-restored.mjs";
import { readEnvAssignments } from "./env-file.mjs";
import { HOST_SEAL_KEY_FILE } from "./host-seal.mjs";
import { machinesPath } from "./valkey-machines.mjs";
import { UPGRADE_RECORD_FILE } from "./host-upgrade.mjs";
import { IMAGE_RECORD_FILE } from "./image-record.mjs";
import { MODEL_ENDPOINTS_INCLUDE_NAME } from "./model-endpoints.mjs";
import { openerDirectory } from "./opener-cli.mjs";
import { QUADLET_FILES, quadletDir, valkeyEnvPath, valkeyTarget } from "./podman-stack.mjs";
import { agentAuthDir } from "./agent-auth.mjs";
import { mcpAuthStoreDir } from "./private-store-boundary.mjs";
import { PLAN_CREDIT_DIR } from "./plan-credit-counter.mjs";
import { creditJournalOf, creditsWithoutJournal, restoreCloses, restoredJournal } from "./plan-credit-restored.mjs";
import { cliDeploymentEnv } from "./service-env.mjs";
import { BACKUP_FORMAT, BACKUP_RUN_FILE, DRAIN_TIMEOUT_S, MANIFEST_NAME, parseRunRecord, runRecordText } from "./backup-record.mjs";
import { BACKUP_ID_RE } from "./setup-contract.mjs";
import { acquireSetupLock, setupDeploymentIdentity } from "./setup-lock.mjs";
import { compareVersions } from "./updates.mjs";
import { VALKEY_IMAGE, composeProjectName, isLoopbackHost, valkeyContainerIsOurs } from "./valkey-auth.mjs";

/** The manifest's own format. A restore refuses a higher one: a newer release wrote it. */
// (its format, a restore refusing a higher one, and its name live in the leaf the worker's list of backups reads too)
export { BACKUP_FORMAT, MANIFEST_NAME };
export const VALKEY_ARCHIVE = "valkey.tgz";
const FILES_DIR = "files";

/** How long a stopped writer may take to be seen stopped (the units give the worker 30 s before SIGKILL). */
export const STOP_WAIT_MS = 60_000;
/** How long Valkey may take to answer again after its start, before the writers are started regardless. */
export const READY_WAIT_MS = 60_000;
/**
 * How long a restore waits for its worker to say it is back (its registry row's `startedAt`, issue #1293 PR 11's lab)
 * before it runs doctor: doctor ran 40 ms after the worker's start and said no worker reports to Valkey.
 */
export const WORKER_BACK_WAIT_MS = 30_000;
/** `--drain`'s default wait, `service restart --drain`'s. */
export { DRAIN_TIMEOUT_S };
/** How many of a long list a line names before it says how many more. */
const LISTED = 20;

/**
 * The closed reasons a refusal or failure carries in `ctx.ending` (beside its message on stderr), for a caller that may
 * show no message or path, the console's run. The safety refusals (issue #1322, the security review of #1293 PR 11):
 * `folder-exists` (a backup makes its folder itself), `folder-unsafe` (another account could change the folder or one
 * above it), `entry-unsafe` (a source in the backup is a link, not a regular file or folder, or another account's),
 * `manifest-changed` (manifest.json hashes otherwise than it did, or than `--expect-manifest` says), `entry-changed` (a
 * file copied otherwise than the manifest says: nothing more is put back), `key-path-refused` (a forge key the backup would
 * put back where no `.env` names a key path), `tokens-unreadable` (a tokens file whose revocations cannot be told), and
 * `interrupted` (a signal or the run's own deadline). The older refusals have theirs too.
 */
export const BACKUP_SAFETY_REASONS = Object.freeze(["folder-exists", "folder-unusable", "folder-unsafe", "entry-unsafe", "manifest-changed", "entry-changed", "key-path-refused", "tokens-unreadable", "interrupted", "backup-unreadable", "backup-newer", "backup-unsafe", "checksum-mismatch"]);
/**
 * `--deadline-ms` of a run the console starts: 5 hours 45 minutes, a quarter of an hour inside the six its service
 * manager holds it for, so the run starts everything again itself before the manager ends it.
 */
export const REPORT_DEADLINE_MS = (5 * 60 + 45) * 60_000;
const SHA256_RE = /^[0-9a-f]{64}$/;
/** The two settings that name a forge key's path, the only places a backup's key outside the folder may go back to. */
const FORGE_KEY_SETTINGS = Object.freeze(["GITHUB_APP_PRIVATE_KEY_PATH", "MERGE_APP_PRIVATE_KEY_PATH"]);
const NOFOLLOW = nodeFs.constants.O_NOFOLLOW ?? 0;

/** A run record's temporary file (`<job id>.json.<pid>.<12 hex>.tmp`), never a backup source. */
const RECORD_TMP_RE = /\.json\.\d+\.[0-9a-f]{12}\.tmp$/;
/** A session store's directory a sweep already committed to deleting (#924). */
const RETIRED_RE = /^\.retired-\d+-\d+-\d+$/;

/**
 * The console's seal key pins beside its tokens file (issue #1293, PR 6b). The console's own module names the file
 * (`admin/src/seal-pins.mjs`, `SEAL_PINS_FILE`), and the worker never imports the console, so this copy is held to it by
 * worker/test/backup.test.mjs.
 */
export const SEAL_PINS_FILE = "console-seal-pins.json";

const fileOf = (key, name) => ({ env, cwd }) => (env[key] ? resolve(cwd, env[key]) : join(cwd, name));
const setOnly = (key) => ({ env, cwd }) => (env[key] ? resolve(cwd, env[key]) : null);
const triggersAt = fileOf("PI_TRIGGERS_FILE", "triggers.json");

/**
 * Every store a backup copies, in docs/backup.md's "What is stateful" order, each with where THIS host keeps it. `kind`
 * is `file`, `dir` (walked) or `files` (a list); `secret` marks a store whose entries must be kept encrypted;
 * `sessions` one copied only with `--with-sessions`; `records` the run history, whose newer files a restore keeps;
 * `skip(rel)` leaves a path (and below it) out; `inPlace` restores only into the folder the backup was taken from;
 * `sameHost` restores only on the host whose worker name the backup carries: the seal key IS the host to the console
 * (issue #1293), so a copy on a second host would let either open what is sealed to the other, while the same host
 * restored keeps its key and the console's pin of it, and no value has to be sealed again. The image record is the other:
 * the images a person let THIS machine remove (issue #1422).
 * Not here, on purpose (docs/backup.md, "What is deliberately not backed up"): the jobs and sandbox folders, the
 * service manager's logs, console sign-in codes, egress grants, a staged secret file, and `console-devices/`, which a
 * restore would only bring back a removed browser with.
 */
export const BACKUP_STORES = Object.freeze([
	{ id: "env", kind: "file", secret: true, at: ({ cwd }) => join(cwd, ".env") },
	{ id: "run-history", kind: "dir", records: true, at: ({ env, home, cwd }) => resolve(cwd, logsDirPath(env, home)), skip: (rel) => rel === "councils/seen.json" || rel === "sandbox-gateway-active" || rel.startsWith("sandbox-gateway-active/") || RECORD_TMP_RE.test(rel) },
	{ id: "artifacts", kind: "dir", at: ({ env, home, cwd }) => resolve(cwd, artifactsDirPath(env, home)) },
	{ id: "resident-counters", kind: "dir", at: ({ env, cwd }) => resolve(cwd, residentsDirPath(env)), only: (rel, isDir) => (isDir ? /^[^/]+(\/inbox(\/.*)?)?$/.test(rel) : /^[^/]+\/(inbox\.seq|messages\.seq|inbox\/.+)$/.test(rel)) },
	{ id: "settings", kind: "file", at: ({ env, home, cwd }) => resolve(cwd, settingsFilePath(env, home)) },
	{ id: "subscription-auth", kind: "dir", secret: true, at: ({ env, home, cwd }) => (env.PI_AUTH_STORE_DIR ? resolve(cwd, env.PI_AUTH_STORE_DIR) : join(dirname(resolve(cwd, settingsFilePath(env, home))), "subscription-auth")) },
	{ id: "mcp-auth", kind: "dir", secret: true, at: ({ env, home, cwd }) => mcpAuthStoreDir({ authStoreDir: env.PI_AUTH_STORE_DIR ? resolve(cwd, env.PI_AUTH_STORE_DIR) : null, settingsFile: resolve(cwd, settingsFilePath(env, home)) }) },
	// Issue #1843: the sign-in of an agent that is not pi, for this machine's jobs.
	{ id: "agent-auth", kind: "dir", secret: true, at: ({ env, home, cwd }) => agentAuthDir({ authStoreDir: env.PI_AUTH_STORE_DIR ? resolve(cwd, env.PI_AUTH_STORE_DIR) : null, settingsFile: resolve(cwd, settingsFilePath(env, home)) }) },
	{ id: "auth-connections", kind: "file", at: setOnly("PI_AUTH_CONNECTIONS_FILE") },
	{ id: "triggers", kind: "file", at: triggersAt },
	// Issue #1762: who may sign in to this machine's Valkey, as hashes alone. Without it every machine with a password of its own is shut out.
	{ id: "valkey-machines", kind: "file", at: (c) => machinesPath(triggersAt(c)) },
	{ id: "starters", kind: "dir", at: (c) => join(dirname(triggersAt(c)), "starters") },
	// Issue #1361: the portfolio manager's flow and the person's priorities, as Spend's Budget split writes them (`admin/src/portfolio-manager.mjs`).
	{ id: "portfolio-manager", kind: "dir", at: (c) => join(dirname(triggersAt(c)), "portfolio-manager") },
	{ id: "pause-windows", kind: "file", at: fileOf("PI_PAUSE_WINDOWS_FILE", "pause-windows.json") },
	{ id: "scoped-limits", kind: "file", at: fileOf("PI_SCOPED_LIMITS_FILE", "scoped-limits.json") },
	{ id: "projects", kind: "file", at: fileOf("PI_PROJECTS_FILE", "projects.json") },
	{ id: "envelope", kind: "file", at: setOnly("PI_ENVELOPE_FILE") },
	{ id: "subscriptions", kind: "file", at: fileOf("PI_SUBSCRIPTIONS_FILE", "subscriptions.json") },
	{ id: "pi-packages", kind: "file", at: fileOf("PI_PACKAGES_FILE", "pi-packages.json") },
	{ id: "global-pi", kind: "dir", at: setOnly("PI_GLOBAL_PI_DIR") },
	{ id: "egress-allowlist", kind: "file", at: ({ cwd }) => join(cwd, "egress-allowlist.conf") },
	// Issue #1416: what every job is refused, whatever list allows it.
	{ id: "egress-blocklist", kind: "file", at: ({ cwd }) => join(cwd, BLOCKLIST_NAME) },
	{ id: "model-endpoints", kind: "file", at: fileOf("PI_MODEL_ENDPOINTS_FILE", "model-endpoints.json") },
	// Rendered from the two files above, but the egress proxy mounts them and squid does not start without them, so a
	// restore into a clean folder that left them out would need an `egress render` before doctor is green again.
	{ id: "model-endpoints-rendered", kind: "file", at: ({ cwd }) => join(cwd, MODEL_ENDPOINTS_INCLUDE_NAME) },
	{ id: "private-endpoints", kind: "file", at: fileOf("PI_PRIVATE_ENDPOINTS_FILE", "private-endpoints.json") },
	{ id: "egress-private", kind: "dir", at: ({ cwd }) => join(cwd, PRIVATE_DIR_NAME) },
	{ id: "model-proposals", kind: "file", at: ({ cwd }) => join(cwd, "model-proposals.json") },
	{ id: "host-seal-key", kind: "file", secret: true, sameHost: true, at: ({ cwd }) => join(cwd, HOST_SEAL_KEY_FILE) },
	{ id: "upgrade-record", kind: "file", at: ({ cwd }) => join(cwd, UPGRADE_RECORD_FILE) },
	{ id: "image-record", kind: "file", sameHost: true, at: ({ cwd }) => join(cwd, IMAGE_RECORD_FILE) },
	{ id: "valkey-volume-record", kind: "file", at: ({ cwd }) => join(cwd, ".pi-dispatch-valkey-volume.json") },
	{ id: "console-tokens", kind: "file", secret: true, at: ({ env, cwd }) => tokensFilePath(env, cwd) },
	{ id: "seal-pins", kind: "file", at: ({ env, cwd }) => join(dirname(tokensFilePath(env, cwd)), SEAL_PINS_FILE) },
	{ id: "forge-keys", kind: "files", secret: true, at: forgeKeyPaths },
	{ id: "sandbox-hosts", kind: "file", at: fileOf("PI_SANDBOX_HOSTS_FILE", "sandbox-hosts.json") },
	{ id: "sandbox-gateways", kind: "file", at: fileOf("PI_SANDBOX_GATEWAYS_FILE", "sandbox-gateways.json") },
	{ id: "opener-hosts", kind: "file", at: ({ env, home }) => join(openerDirectory({ ...env, HOME: home }), "hosts.json") },
	{ id: "valkey-env", kind: "file", secret: true, at: ({ home }) => valkeyEnvPath(home) },
	{ id: "deployment-pointer", kind: "file", inPlace: true, at: ({ env, home, cwd }) => (env.PI_DISPATCH_DEPLOYMENT_FILE ? resolve(cwd, env.PI_DISPATCH_DEPLOYMENT_FILE) : join(env.PI_CODING_AGENT_DIR ? resolve(cwd, env.PI_CODING_AGENT_DIR) : join(home, ".pi", "agent"), "pi-dispatch-deployment.json")) },
	{ id: "sessions", kind: "dir", sessions: true, at: setOnly("PI_SESSIONS_DIR"), skip: (rel) => rel.split("/").some((part) => RETIRED_RE.test(part)) },
	{ id: "checkpoints", kind: "dir", sessions: true, at: ({ env, cwd }) => (checkpointsDirPath(env) ? resolve(cwd, checkpointsDirPath(env)) : null) },
]);

/** Every key a store's path reads, which the deployment env is resolved for (`cliDeploymentEnv`). */
export const BACKUP_ENV_KEYS = Object.freeze(["PI_LOGS_DIR", "PI_SETTINGS_FILE", "PI_ARTIFACTS_DIR", "PI_RESIDENTS_DIR", "PI_AUTH_STORE_DIR", "PI_AUTH_CONNECTIONS_FILE", "PI_TRIGGERS_FILE", "PI_PAUSE_WINDOWS_FILE", "PI_SCOPED_LIMITS_FILE", "PI_PROJECTS_FILE", "PI_ENVELOPE_FILE", "PI_SUBSCRIPTIONS_FILE", "PI_PACKAGES_FILE", "PI_GLOBAL_PI_DIR", "PI_MODEL_ENDPOINTS_FILE", "PI_PRIVATE_ENDPOINTS_FILE", "PI_CONSOLE_TOKENS_FILE", "GITHUB_APP_PRIVATE_KEY_PATH", "MERGE_APP_PRIVATE_KEY_PATH", "PI_SANDBOX_HOSTS_FILE", "PI_SANDBOX_GATEWAYS_FILE", "PI_SESSIONS_DIR", "PI_CHECKPOINTS_DIR", "VALKEY_URL", "PI_WORKER_NAME", "PI_BACKUP_DIR"]);

/**
 * The forge keys: each `*.pem` in the deployment folder (the GitHub App's `github-app-<slug>.pem` and its merge identity
 * twin `merge-app-<slug>.pem`, as `setup github` and the console's GitHub App write them), and the two key paths wherever
 * they point. A key held inline in `.env` (`GITHUB_APP_PRIVATE_KEY`, the console's sealed copy) goes with `.env`.
 */
function forgeKeyPaths({ env, cwd, fs = nodeFs }) {
	const found = new Set();
	try {
		for (const name of fs.readdirSync(cwd)) if (name.endsWith(".pem")) found.add(join(cwd, name));
	} catch {}
	for (const key of FORGE_KEY_SETTINGS) if (typeof env[key] === "string" && env[key].trim() !== "") found.add(resolve(cwd, env[key].trim()));
	return [...found].sort();
}

/** Each store's path on this host: `{ id, kind, secret, sessions, records, inPlace, sameHost, path, paths }`. */
export function resolveStores({ env, cwd, home, fs = nodeFs }) {
	return BACKUP_STORES.map((s) => {
		const at = s.at({ env, cwd, home, fs });
		return { id: s.id, kind: s.kind, secret: s.secret === true, sessions: s.sessions === true, records: s.records === true, inPlace: s.inPlace === true, sameHost: s.sameHost === true, path: s.kind === "files" ? null : at, paths: s.kind === "files" ? at : null };
	});
}

const storeDef = (id) => BACKUP_STORES.find((s) => s.id === id);
/** The stores the egress proxy mounts as one file each, so that a running one does not see a file that came back. */
const PROXY_STORES = new Set(["egress-allowlist", "egress-blocklist", "model-endpoints-rendered"]);
const posixRel = (rel) => rel.split(sep).join("/");
const sameOrInside = (child, parent) => {
	const rel = relative(parent, child);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
};

/**
 * The files to copy: one entry per regular file, `{ store, path, rel, name, size, mode, mtimeMs }`. A directory is
 * walked without following a link (links are counted in `links`, never copied); a directory that is another store's
 * root is that store's, so nothing is copied twice. A file store's own path may be a link, which is read through, as
 * the services read it (a symlinked triggers file).
 */
export function collectEntries(stores, { fs = nodeFs, withSessions = false } = {}) {
	const entries = [];
	const links = [];
	// Every dir store's root, the ones left out included: a session store under the run history is still never walked.
	const roots = new Set(stores.filter((s) => s.kind === "dir" && s.path).map((s) => resolve(s.path)));
	const used = new Set();
	const nameFor = (store, rel) => {
		// Only a `files` store's names can meet (two keys of one name in two folders); its entries go back by their path.
		let name = `${FILES_DIR}/${store}/${rel}`;
		for (let i = 2; used.has(name); i += 1) name = `${FILES_DIR}/${store}/${i}-${rel}`;
		used.add(name);
		return name;
	};
	const statFile = (path, follow) => {
		try {
			const st = follow ? fs.statSync(path) : fs.lstatSync(path);
			return st.isFile() ? st : null;
		} catch {
			return null;
		}
	};
	const add = (store, path, rel, st) => entries.push({ store, path, rel, name: nameFor(store, rel), size: st.size, mode: st.mode & 0o777, mtimeMs: st.mtimeMs });
	for (const store of stores) {
		if (store.sessions && !withSessions) continue;
		const def = storeDef(store.id);
		if (store.kind === "file") {
			if (!store.path) continue;
			const st = statFile(store.path, true);
			if (st) add(store.id, store.path, basename(store.path), st);
		} else if (store.kind === "files") {
			for (const path of store.paths ?? []) {
				const st = statFile(path, true);
				if (st) add(store.id, path, basename(path), st);
			}
		} else if (store.path) {
			const root = resolve(store.path);
			const walk = (dir) => {
				let names;
				try {
					names = fs.readdirSync(dir).sort();
				} catch {
					return;
				}
				for (const name of names) {
					const path = join(dir, name);
					const rel = posixRel(relative(root, path));
					if (def?.skip?.(rel)) continue;
					let st;
					try {
						st = fs.lstatSync(path);
					} catch {
						continue;
					}
					if (st.isSymbolicLink()) {
						links.push(path);
					} else if (st.isDirectory()) {
						if (roots.has(path) && path !== root) continue;
						if (def?.only && !def.only(rel, true)) continue;
						walk(path);
					} else if (st.isFile()) {
						if (def?.only && !def.only(rel, false)) continue;
						add(store.id, path, rel, st);
					}
				}
			};
			walk(root);
		}
	}
	return { entries, links };
}

/** Copy `src` to `dst` (created, never over a file), hashing as it goes; the mode and modification time kept. */
export function copyHashed(src, dst, { fs = nodeFs, mode = 0o600, mtimeMs } = {}) {
	fs.mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
	const hash = createHash("sha256");
	const buf = Buffer.allocUnsafe(1 << 20);
	const input = fs.openSync(src, "r");
	let size = 0;
	try {
		const output = fs.openSync(dst, "wx", 0o600);
		try {
			for (;;) {
				const n = fs.readSync(input, buf, 0, buf.length, null);
				if (n === 0) break;
				hash.update(buf.subarray(0, n));
				let off = 0;
				while (off < n) off += fs.writeSync(output, buf, off, n - off);
				size += n;
			}
		} finally {
			fs.closeSync(output);
		}
	} finally {
		fs.closeSync(input);
	}
	fs.chmodSync(dst, mode);
	if (Number.isFinite(mtimeMs)) fs.utimesSync(dst, mtimeMs / 1000, mtimeMs / 1000);
	return { size, sha256: hash.digest("hex") };
}

/** A file's size and sha256, read a MiB at a time; null when it cannot be read (or, with `nofollow`, is a link). */
export function hashFile(path, { fs = nodeFs, nofollow = false } = {}) {
	let fd;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | (nofollow ? NOFOLLOW : 0));
	} catch {
		return null;
	}
	try {
		const hash = createHash("sha256");
		const buf = Buffer.allocUnsafe(1 << 20);
		let size = 0;
		for (;;) {
			const n = fs.readSync(fd, buf, 0, buf.length, null);
			if (n === 0) break;
			hash.update(buf.subarray(0, n));
			size += n;
		}
		return { size, sha256: hash.digest("hex") };
	} finally {
		fs.closeSync(fd);
	}
}

// ---------------------------------------------------------------------------------------------------------------------
// The writers, and what still runs
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Processes that write the deployment's state, from a `ps` listing (`[{ pid, command }]`), with this process left out:
 * the worker (`cli.mjs worker`, the `pi-dispatch worker` bin, or the launchd wrapper that runs it), the receiver, the
 * console's `serve` and the sandbox gateway. Seen this way, a writer someone runs by hand in a terminal is as much a
 * writer as one a service manager runs, and the copy waits for both.
 */
export function writerProcesses(listing, selfPid = process.pid) {
	const kinds = [
		["worker", /(?:\bcli\.mjs|\bpi-dispatch)\s+worker(?:\s|$)/],
		["receiver", /receiver\/src\/start\.mjs|\bpi-dispatch-receiver(?:\s|$)/],
		["console", /\bconsole\.mjs\s+serve\b|\bpi-dispatch-console\s+serve\b/],
		["sandbox gateway", /pi-dispatch-sandbox-gateway|sandbox-gateway\/dist\/cli\.mjs/],
	];
	const found = [];
	for (const p of Array.isArray(listing) ? listing : []) {
		if (!Number.isSafeInteger(p?.pid) || p.pid === selfPid || typeof p.command !== "string") continue;
		const kind = kinds.find(([, re]) => re.test(p.command));
		const named = /\s--deployment[ =](\S+)/.exec(p.command)?.[1] ?? null;
		if (kind) found.push({ pid: p.pid, writer: kind[0], ...(named ? { deployment: named } : {}) });
	}
	return found;
}

/**
 * The writer processes of THIS deployment among `found` (`writerProcesses`): `{ ours, others }`. A process is another
 * deployment's only when what it says proves it: its working directory (`cwdOf`, a service's is its deployment folder)
 * is known and is another folder, and it names no `--deployment` that is this one. Anything unknown counts as ours, so
 * a doubt refuses the copy rather than lets a writer run through it.
 */
export async function ownWriterProcesses(found, { cwd, cwdOf, realpath = (p) => nodeFs.realpathSync(p) }) {
	const real = (p) => {
		try {
			return realpath(p);
		} catch {
			return resolve(p);
		}
	};
	const here = real(cwd);
	const ours = [];
	const others = [];
	for (const p of found) {
		if (p.deployment && real(resolve(cwd, p.deployment)) === here) {
			ours.push(p);
			continue;
		}
		const at = await cwdOf(p.pid);
		if (typeof at === "string" && at !== "" && real(at) !== here) others.push(p);
		else ours.push(p);
	}
	return { ours, others };
}

/** A process's working directory: `/proc/<pid>/cwd` on Linux, `lsof` on macOS; null where it cannot be read. */
async function defaultProcessCwd(pid, { spawn = nodeSpawn, platform = process.platform } = {}) {
	if (platform === "linux") {
		try {
			return nodeFs.readlinkSync(`/proc/${pid}/cwd`);
		} catch {
			return null;
		}
	}
	if (platform !== "darwin") return null;
	const res = await runCmd(spawn, "lsof", ["-a", "-p", String(pid), "-d", "cwd", "-Fn"], { timeoutMs: 10_000 });
	return res.code === 0 ? (/^n(.+)$/m.exec(res.stdout)?.[1] ?? null) : null;
}

/** `ps -A -o pid=,command=` as `[{ pid, command }]`, or null where it cannot be asked (Windows, no `ps`). */
async function defaultProcesses({ spawn = nodeSpawn, platform = process.platform } = {}) {
	if (platform === "win32") return null;
	const res = await runCmd(spawn, "ps", ["-A", "-o", "pid=,command="]);
	if (res.code !== 0) return null;
	return res.stdout.split("\n").map((line) => /^\s*(\d+)\s+(.*)$/.exec(line)).filter(Boolean).map((m) => ({ pid: Number(m[1]), command: m[2] }));
}

/**
 * A command's exit code and its output, or code null when it could not be started. Never throws. `stdinFd` is a
 * descriptor the caller opened, judged and closes; `signal` (an AbortSignal) ends the child with a SIGTERM.
 */
function runCmd(spawn, cmd, args, { stdinFile = null, stdinFd = null, stdoutFile = null, timeoutMs = 0, fs = nodeFs, signal = null } = {}) {
	return new Promise((resolvePromise) => {
		let child;
		let inFd = null;
		let outFd = null;
		try {
			inFd = stdinFile ? fs.openSync(stdinFile, "r") : null;
			outFd = stdoutFile ? fs.openSync(stdoutFile, "wx", 0o600) : null;
			child = spawn(cmd, args, { stdio: [stdinFd ?? inFd ?? "ignore", outFd ?? "pipe", "pipe"] });
		} catch (error) {
			for (const fd of [inFd, outFd]) if (fd !== null) fs.closeSync(fd);
			resolvePromise({ code: null, stdout: "", stderr: String(error?.message ?? error) });
			return;
		}
		let stdout = "";
		let stderr = "";
		const timer = timeoutMs > 0 ? setTimeout(() => child.kill("SIGKILL"), timeoutMs) : null;
		const onAbort = () => child.kill("SIGTERM");
		if (signal?.aborted) onAbort();
		else signal?.addEventListener?.("abort", onAbort, { once: true });
		child.stdout?.on("data", (d) => (stdout += d));
		child.stderr?.on("data", (d) => (stderr += d));
		const done = (code) => {
			if (timer) clearTimeout(timer);
			signal?.removeEventListener?.("abort", onAbort);
			for (const fd of [inFd, outFd]) if (fd !== null) {
				try {
					fs.closeSync(fd);
				} catch {}
			}
			resolvePromise({ code, stdout, stderr });
		};
		child.on("error", () => done(null));
		child.on("close", (code) => done(code));
	});
}

/**
 * The writers in the order they stop (docs/backup.md: worker, receiver, console, sandbox gateway), each a controller
 * `{ id, label, state(), stop(), start() }`: `state()` resolves `{ running, cannot? }` (`running` null when it could not
 * be read; `cannot` when this command may not stop it), `stop()` and `start()` an exit code. The first three are the
 * units `pi-dispatch service` installs, stopped and started through it; the receiver may instead be the compose
 * receiver container of this folder. The gateway is a hand-installed systemd unit on Linux (user or system scope).
 */
export function defaultWriters({ env, cwd, home, platform, spawn = nodeSpawn, out, err }) {
	const serviceWriter = (which, label) => ({
		id: which,
		label,
		async state() {
			const { serviceUnitState } = await import("./service.mjs");
			const s = await serviceUnitState({ which, platform, home, spawn });
			if (s.system) return { running: true, cannot: `a system unit runs it (${s.system}), and this command never runs a root command: \`sudo systemctl stop ${s.system}\` first, and start it again yourself afterwards` };
			return { running: s.running };
		},
		async stop() {
			const { runService } = await import("./service.mjs");
			return runService(["stop", ...(which === "worker" ? [] : [`--${which}`])], { env, cwd, home, platform, spawn, out, err });
		},
		async start() {
			const { runService } = await import("./service.mjs");
			return runService(["start", ...(which === "worker" ? [] : [`--${which}`])], { env, cwd, home, platform, spawn, out, err });
		},
	});
	const writers = [serviceWriter("worker", "the worker"), serviceWriter("receiver", "the receiver")];
	writers.push(composeReceiverWriter({ cwd, spawn }));
	writers.push(serviceWriter("console", "the console"));
	if (platform === "linux") writers.push(gatewayWriter({ home, spawn }));
	return writers;
}

/** The compose receiver container of this folder (deploy/docker-compose.yml's `receiver` profile), when one runs. */
function composeReceiverWriter({ cwd, spawn }) {
	const names = [...new Set([`${composeProjectName(cwd)}-receiver-1`, "deploy-receiver-1"])];
	let mine = null;
	const find = async () => {
		for (const name of names) {
			const res = await runCmd(spawn, "docker", ["container", "inspect", name], { timeoutMs: 15_000 });
			if (res.code !== 0) continue;
			let info;
			try {
				info = JSON.parse(res.stdout)[0];
			} catch {
				continue;
			}
			const wd = info?.Config?.Labels?.["com.docker.compose.project.working_dir"];
			if (wd === cwd || wd === join(cwd, "deploy")) return { name, running: info?.State?.Running === true };
		}
		return null;
	};
	return {
		id: "receiver-container",
		label: "the receiver container",
		async state() {
			mine = await find();
			return { running: mine?.running === true };
		},
		async stop() {
			return (await runCmd(spawn, "docker", ["stop", mine.name], { timeoutMs: 120_000 })).code;
		},
		async start() {
			return (await runCmd(spawn, "docker", ["start", mine.name], { timeoutMs: 120_000 })).code;
		},
	};
}

/** The sandbox gateway's systemd unit (deploy/sandbox-gateway.service), user scope stopped here, system scope named. */
function gatewayWriter({ home, spawn }) {
	const unit = "sandbox-gateway.service";
	const active = async (args) => {
		const res = await runCmd(spawn, "systemctl", [...args, "show", "--property=ActiveState", unit], { timeoutMs: 15_000 });
		if (res.code !== 0) return null;
		const state = /^ActiveState=(\S*)$/m.exec(res.stdout)?.[1];
		return state === undefined ? null : !["inactive", "failed"].includes(state);
	};
	const userUnit = join(home, ".config", "systemd", "user", unit);
	return {
		id: "sandbox-gateway",
		label: "the sandbox gateway",
		async state() {
			if (nodeFs.existsSync(join("/etc/systemd/system", unit)) && (await active([])) !== false) return { running: true, cannot: `a system unit runs it (${unit}), and this command never runs a root command: \`sudo systemctl stop ${unit}\` first, and start it again yourself afterwards` };
			if (!nodeFs.existsSync(userUnit)) return { running: false };
			return { running: await active(["--user"]) };
		},
		async stop() {
			return (await runCmd(spawn, "systemctl", ["--user", "stop", unit], { timeoutMs: 120_000 })).code;
		},
		async start() {
			return (await runCmd(spawn, "systemctl", ["--user", "start", unit], { timeoutMs: 120_000 })).code;
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// The deployment's Valkey on this host
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Where this host runs the deployment's Valkey, the way `up` and the deploy files run it:
 *   - `{ none: why }`: VALKEY_URL names another host, or no Valkey of this deployment runs here (the backup is then
 *     `files-only`);
 *   - `{ unknown: why }`: it could not be told (docker did not answer), which refuses rather than guess;
 *   - else a host: `{ kind, describe, volume, image, isRunning(), stop(), start(), othersOnVolume(), archive(to),
 *     restore(from) }`. The rootless Podman venue's Quadlet unit (`pi-dispatch-valkey.service`, stopped and started
 *     through systemd, since it runs its container with `--rm`), else the container `up` starts (`pi-dispatch-valkey`)
 *     or compose's `valkey` of this folder, each only when it is PROVABLY this deployment's (`valkeyContainerIsOurs`),
 *     its volume read off the container's own mounts.
 * The archive streams the volume through `tar` in a short-lived container of the Valkey's own image, so nothing new is
 * pulled, no folder is bind-mounted, and the archive is owned by this account.
 */
export async function findValkeyHost({ env, cwd, home, spawn = nodeSpawn, fs = nodeFs, realpath = (p) => fs.realpathSync(p) }) {
	const target = valkeyTarget(env.VALKEY_URL);
	if (target.error) return { unknown: target.error };
	if (!isLoopbackHost(target.host)) return { none: `VALKEY_URL names ${target.host}, so this host keeps files only; the host that runs the Valkey takes the volume` };
	const quadlet = join(quadletDir(home), "pi-dispatch-valkey.container");
	if (fs.existsSync(quadlet)) {
		let image = `docker.io/${VALKEY_IMAGE}`;
		try {
			image = /^Image=(.+)$/m.exec(fs.readFileSync(quadlet, "utf8"))?.[1]?.trim() || image;
		} catch {}
		return volumeHost({ kind: "podman", bin: "podman", spawn, fs, volume: "pi-dispatch-valkey-data", image, describe: "the pi-dispatch-valkey Quadlet unit (rootless Podman)", unit: "pi-dispatch-valkey.service" });
	}
	let deployment = cwd;
	try {
		deployment = realpath(cwd);
	} catch {}
	const dirs = [deployment, cwd];
	const names = [...new Set(["pi-dispatch-valkey", `${composeProjectName(cwd)}-valkey-1`, "deploy-valkey-1"])];
	let answered = false;
	for (const name of names) {
		const res = await runCmd(spawn, "docker", ["container", "inspect", name], { timeoutMs: 15_000 });
		if (res.code === null) return { none: "docker is not installed here, so no Valkey container of this deployment runs on this host" };
		if (res.code !== 0) {
			if (/no such (container|object)/i.test(res.stderr)) {
				answered = true;
				continue;
			}
			return { unknown: `docker container inspect ${name} exited ${res.code}` };
		}
		answered = true;
		let info;
		try {
			info = JSON.parse(res.stdout)[0];
		} catch {
			return { unknown: `docker container inspect ${name} printed no record` };
		}
		if (!valkeyContainerIsOurs(info, { dirs, port: target.port })) continue;
		const mount = (info?.Mounts ?? []).find((m) => m?.Destination === "/data" && m?.Type === "volume" && typeof m?.Name === "string");
		if (!mount) return { unknown: `${name} keeps its data in no named volume at /data, so there is no volume to archive` };
		return volumeHost({ kind: "docker", bin: "docker", spawn, fs, volume: mount.Name, image: info?.Config?.Image ?? VALKEY_IMAGE, describe: `the ${name} container`, container: name });
	}
	return { none: answered ? "no Valkey container of this deployment runs on this host" : "docker did not answer" };
}

function volumeHost({ kind, bin, spawn, fs, volume, image, describe, unit = null, container = null }) {
	const stopTimeout = { timeoutMs: 120_000 };
	return {
		kind,
		describe,
		volume,
		image,
		container,
		unit,
		async isRunning() {
			if (unit) {
				const res = await runCmd(spawn, "systemctl", ["--user", "show", "--property=ActiveState", unit], { timeoutMs: 15_000 });
				const state = /^ActiveState=(\S*)$/m.exec(res.stdout)?.[1];
				return res.code !== 0 || state === undefined ? null : !["inactive", "failed"].includes(state);
			}
			const res = await runCmd(spawn, bin, ["container", "inspect", "--format", "{{.State.Running}}", container], { timeoutMs: 15_000 });
			return res.code !== 0 ? null : res.stdout.trim() === "true";
		},
		async stop() {
			return (unit ? await runCmd(spawn, "systemctl", ["--user", "stop", unit], stopTimeout) : await runCmd(spawn, bin, ["stop", container], stopTimeout)).code === 0;
		},
		async start() {
			return (unit ? await runCmd(spawn, "systemctl", ["--user", "start", unit], stopTimeout) : await runCmd(spawn, bin, ["start", container], stopTimeout)).code === 0;
		},
		/** Running containers that mount the volume, by name, or null when that could not be read. */
		async othersOnVolume() {
			const res = await runCmd(spawn, bin, ["ps", "--filter", `volume=${volume}`, "--format", "{{.Names}}"], { timeoutMs: 15_000 });
			return res.code !== 0 ? null : res.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
		},
		/** A stop (`signal`) ends the tar, and the backup with it: a volume only read is left as it was. */
		async archive(to, { signal = null } = {}) {
			const res = await runCmd(spawn, bin, ["run", "--rm", "--network", "none", "-v", `${volume}:/data:ro`, "--entrypoint", "tar", image, "czf", "-", "-C", "/data", "."], { stdoutFile: to, timeoutMs: 30 * 60_000, fs, signal });
			return res.code === 0 ? { ok: true } : { ok: false, why: `${bin} run tar exited ${res.code}${res.stderr ? `: ${res.stderr.trim().split("\n").pop()}` : ""}` };
		},
		/**
		 * Never stopped part way: a volume half written must not be started on. `fd` is the archive as the restore judged
		 * and hashed it (`openVerified`), so what tar reads is what was checked, whatever the path holds by then.
		 */
		async restore(from, { fd = null } = {}) {
			const res = await runCmd(spawn, bin, ["run", "--rm", "-i", "--network", "none", "-v", `${volume}:/data`, "--entrypoint", "sh", image, "-c", "find /data -mindepth 1 -delete && tar xzf - -C /data"], { ...(fd !== null ? { stdinFd: fd } : { stdinFile: from }), timeoutMs: 30 * 60_000, fs });
			return res.code === 0 ? { ok: true } : { ok: false, why: `${bin} run tar exited ${res.code}${res.stderr ? `: ${res.stderr.trim().split("\n").pop()}` : ""}` };
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// What Valkey says: running jobs, the drain, the facts a later --check judges
// ---------------------------------------------------------------------------------------------------------------------

/** This host's queues, as `service restart --drain` names them: the shared one, and its own when PI_WORKER_NAME is set. */
async function hostQueueNames(env) {
	const { QUEUE, hostQueueName } = await import("./queue.mjs");
	return env.PI_WORKER_NAME ? [QUEUE, hostQueueName(workerName(env))] : [QUEUE];
}

const within = (promise, ms, what) =>
	new Promise((resolvePromise, reject) => {
		const t = setTimeout(() => reject(new Error(`${what} did not answer within ${Math.round(ms / 1000)} s`)), ms);
		Promise.resolve(promise).then(
			(v) => (clearTimeout(t), resolvePromise(v)),
			(e) => (clearTimeout(t), reject(e)),
		);
	});

/**
 * The reads and writes the commands make in the deployment's Valkey, every one through a fail-fast client opened for
 * it and closed after, since Valkey itself is stopped and started in between:
 *   runningJobs()  this host's running jobs `[{ id, what, waits? }]` (its own queue's, and the shared queue's it processes), `waits`
 *                  where one only waits in a paused sandbox for an answer (issue #1567): stopping the worker closes that, and nothing waits for it;
 *   pause()        pauses this host's queues not already paused, `{ held, kept }`;
 *   resume(names)  resumes those;
 *   facts(nowMs)   `{ valkey, dollarWindows, held }` for a later `restore --check`;
 *   heldNow()      the held job ids now (`wait:held`);
 *   ready()        whether it answers PING.
 */
export function defaultLive({ env, cwd }) {
	const urlOf = async () => (await import("./connection.mjs")).cliValkeyUrl(env, { cwd, warn: () => {} });
	const withClient = async (fn) => {
		const { makeRedisClient, valkeyClientContext } = await import("./connection.mjs");
		const client = makeRedisClient(await urlOf(), { failFast: true, lazyConnect: true, disconnectTimeoutMs: 0, context: valkeyClientContext({ env, cwd }) });
		client.on?.("error", () => {});
		try {
			await within(client.connect(), 10_000, "Valkey");
			return await within(fn(client), 15_000, "Valkey");
		} finally {
			try {
				client.disconnect();
			} catch {}
		}
	};
	const withQueues = async (fn) => {
		const { makeQueue } = await import("./queue.mjs");
		const { parseConnection, valkeyClientContext } = await import("./connection.mjs");
		const url = await urlOf();
		const names = await hostQueueNames(env);
		const queues = [];
		try {
			for (const name of names) queues.push({ name, queue: makeQueue(parseConnection(url, { failFast: true, context: valkeyClientContext({ env, cwd }) }), { name, metaWrite: false }) });
			return await within(fn(queues), 20_000, "Valkey");
		} finally {
			for (const { queue } of queues) await queue.close().catch(() => {});
		}
	};
	return {
		async runningJobs() {
			const { QUEUE } = await import("./queue.mjs");
			const { targetFor } = await import("./run-history.mjs");
			const { restingIn } = await import("./question-pause-store.mjs");
			const me = workerName(env);
			return withQueues(async (queues) => {
				const jobs = [];
				for (const { name, queue } of queues) {
					const resting = await restingIn(queue, name);
					for (const job of await queue.getJobs(["active"], 0, 999)) {
						if (!job || (name === QUEUE && job.processedBy !== me)) continue;
						let target = null;
						try {
							target = targetFor(job.data?.kind ?? job.name, job.data ?? {});
						} catch {}
						jobs.push({ id: String(job.id), what: [job.data?.kind ?? job.name, target, job.data?.flow ? `flow ${job.data.flow}` : null].filter(Boolean).join(", "), ...(resting.has(String(job.id)) ? { waits: true } : {}) });
					}
				}
				return jobs;
			});
		},
		async pause() {
			return withQueues(async (queues) => {
				const held = [];
				const kept = [];
				for (const { name, queue } of queues) {
					if ((await queue.isPaused()) === true) kept.push(name);
					else {
						await queue.pause();
						held.push(name);
					}
				}
				return { held, kept };
			});
		},
		async resume(names) {
			return withQueues(async (queues) => {
				for (const { name, queue } of queues) if (names.includes(name)) await queue.resume();
			});
		},
		async facts(nowMs) {
			const url = await urlOf();
			return withClient(async (client) => {
				const at = deploymentWindowsAt(nowMs);
				const keys = DEPLOYMENT_WINDOWS.map((w) => at[w].key);
				const values = await client.mget(...keys);
				const dollarWindows = Object.fromEntries(keys.map((k, i) => [k, values[i] ?? null]));
				const ids = (await client.smembers("wait:held")).sort().slice(0, 500);
				const held = [];
				for (const id of ids) {
					const [target, label] = await client.hmget(`wait:job:${id}`, "target", "label");
					if (target === null && label === null) continue;
					held.push({ id, target, label });
				}
				return { valkey: valkeyEndpointTag(url), dollarWindows, held };
			});
		},
		async heldNow() {
			return withClient(async (client) => new Set(await client.smembers("wait:held")));
		},
		async ready() {
			try {
				return (await withClient((client) => client.ping())) === "PONG";
			} catch {
				return false;
			}
		},
		// Issue #1293 (PR 11's lab): when this host's worker last started, as its registry row says (`host:h:<name>`'s
		// `startedAt`, this host's own clock), or null where the row is not there or does not say.
		async workerStartedAt(host) {
			const { hostKey } = await import("./host-registry.mjs");
			return withClient(async (client) => {
				const n = Number(await client.hget(hostKey(host), "startedAt"));
				return Number.isSafeInteger(n) && n > 0 ? n : null;
			});
		},
	};
}

// ---------------------------------------------------------------------------------------------------------------------
// The commands
// ---------------------------------------------------------------------------------------------------------------------

const BACKUP_USAGE = `pi-dispatch backup <folder> [--drain [--drain-timeout <s>]] [--yes] [--with-sessions] [--deadline-ms <n>]
  makes <folder> (it must not exist), stops the writers (worker, receiver, console, sandbox gateway), copies the Valkey
  volume where this host runs it and every stateful file with its timestamps, writes manifest.json, and starts
  everything again (docs/backup.md)
pi-dispatch restore <folder> --check [--expect-manifest <sha256>]
  changes nothing: refuses a backup a newer release wrote or whose checksums do not match, and lists what it brings back
pi-dispatch restore <folder> [--drain [--drain-timeout <s>]] [--yes] [--files-only] [--expect-manifest <sha256>] [--deadline-ms <n>]
  stops the writers, puts the files and the volume back, starts everything again and runs doctor
pi-dispatch backup <folder> --check [--with-sessions] [--json]
  changes nothing: says what a backup would stop, how much it would copy and which entries hold secrets
A SIGTERM, a SIGINT or --deadline-ms stops either run part way and starts everything it stopped again.
--json prints a check as one line of closed facts (the console's preview); --report writes the run's record in this
folder (the console's run, held to every folder rule, its deadline 5 h 45 min unless one is given)
`;

/** The seams and their defaults, shared by both commands. `onContext` sees the context once made (its `ending` after the run). */
function contextOf(deps) {
	const ctx = makeContext(deps);
	deps.onContext?.(ctx);
	return ctx;
}

function makeContext(deps) {
	const env = deps.env ?? process.env;
	const platform = deps.platform ?? process.platform;
	const out = deps.out ?? ((s) => process.stdout.write(s));
	const err = deps.err ?? ((s) => process.stderr.write(s));
	const spawn = deps.spawn ?? nodeSpawn;
	const fs = deps.fs ?? nodeFs;
	return {
		env,
		platform,
		out,
		err,
		spawn,
		fs,
		cwd: deps.cwd ?? process.cwd(),
		// The account's home, as every store default is resolved under it.
		home: deps.home ?? homedir(),
		now: deps.now ?? (() => Date.now()),
		sleep: deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms))),
		isTTY: deps.isTTY ?? process.stdin.isTTY === true,
		ask: deps.ask ?? defaultAsk,
		pid: deps.pid ?? process.pid,
		stopWaitMs: deps.stopWaitMs ?? STOP_WAIT_MS,
		readyWaitMs: deps.readyWaitMs ?? READY_WAIT_MS,
		pollMs: deps.pollMs ?? 1000,
		deploymentEnv: deps.deploymentEnv ?? ((e, keys, opts) => cliDeploymentEnv(e, keys, opts)),
		writers: deps.writers ?? null,
		processes: deps.processes ?? (() => defaultProcesses({ spawn, platform })),
		processCwd: deps.processCwd ?? ((pid) => defaultProcessCwd(pid, { spawn, platform })),
		valkeyHost: deps.valkeyHost ?? ((c) => findValkeyHost({ ...c, spawn, fs })),
		live: deps.live ?? ((c) => defaultLive(c)),
		runDoctor: deps.runDoctor ?? (async (e) => (await import("./doctor.mjs")).runDoctor(e, { publish: true })),
		versions: deps.versions ?? ownVersions,
		// The account every source and folder must belong to (undefined on Windows, where none is checked).
		uid: deps.uid !== undefined ? deps.uid : typeof process.geteuid === "function" ? process.geteuid() : undefined,
		// Every folder held to `backupFolderProblem`, not only those under PI_BACKUP_DIR: the console's run asks for it.
		strictFolders: deps.strictFolders === true,
		// `--deadline-ms` where none is given: none for a person's run; the console's run passes REPORT_DEADLINE_MS.
		defaultDeadlineMs: deps.defaultDeadlineMs ?? null,
		signals: deps.signals ?? process,
		setTimer:
			deps.setTimer ??
			((ms, fn) => {
				const timer = setTimeout(fn, ms);
				timer.unref?.();
				return () => clearTimeout(timer);
			}),
		// How the run ended, `{ state, reason }` (`BACKUP_SAFETY_REASONS`), for a caller that reports it.
		ending: null,
		// Issue #1293 (PR 11): the deployment's setup lock; the run's record (`--report`), a check's facts and `--json`.
		lock: deps.lock ?? ((dir) => acquireSetupLock(dir, { fs })),
		report: null,
		reportFacts: null,
		json: false,
		check: null,
		// The closed reason of the last step's failure (`because`), and when the first service stopped and everything was
		// started again, for the report's `stoppedSec`.
		failReason: null,
		marks: { stopped: null, back: null, restarting: null },
		// How long a restore waits for its worker's registry row to say it started again before doctor runs.
		workerBackWaitMs: deps.workerBackWaitMs ?? WORKER_BACK_WAIT_MS,
		// Why the run is stopping part way (a signal, its deadline), or null; `abort` ends a step that may be ended.
		stopping: null,
		abort: new AbortController(),
	};
}

async function defaultAsk(question) {
	const { createInterface } = await import("node:readline/promises");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	try {
		return await rl.question(question);
	} catch {
		return "";
	} finally {
		rl.close();
	}
}

/** This release and the components found beside it: `{ "pi-dispatch", receiver, console }` (null where none is). */
function ownVersions() {
	const read = (path) => {
		try {
			return JSON.parse(nodeFs.readFileSync(path, "utf8")).version ?? null;
		} catch {
			return null;
		}
	};
	const near = (specifier, up) => {
		try {
			return read(join(dirname(fileURLToPath(import.meta.resolve(specifier))), ...up, "package.json"));
		} catch {
			return null;
		}
	};
	return { "pi-dispatch": read(fileURLToPath(new URL("../package.json", import.meta.url))), receiver: near("@edgehero/pi-dispatch-receiver/start", [".."]), console: near("@edgehero/pi-dispatch-admin/dist/console.mjs", [".."]) };
}

/**
 * A refusal (nothing was changed: `refused`) or a failure (something was: `failed`): its message on stderr, and its closed
 * reason (`BACKUP_SAFETY_REASONS`) kept in `ctx.ending` for a caller that reports the run.
 */
const refuse = (ctx, message, reason = null, state = "refused") => {
	ctx.err(`error: ${message}\n`);
	ctx.ending = { state, reason, ...(ctx.did ? { did: { ...ctx.did } } : {}) };
	return 1;
};
const usage = (ctx, message) => {
	ctx.err(`error: ${message}\n${BACKUP_USAGE}`);
	ctx.ending = { state: "refused", reason: "usage" };
	return 2;
};

/**
 * `--report`: the run's record in the deployment folder (`BACKUP_RUN_FILE`), rewritten as the run begins. A record the
 * worker wrote for this very run (`starting`, the same operation and backup) keeps its id, who asked, when, and the unit;
 * anything else (a person passing `--report` by hand) starts a record of its own. A record that cannot be written is said
 * and the run goes on: a backup is never refused for its report alone.
 */
function beginReport(ctx, op, folder) {
	const path = join(ctx.cwd, BACKUP_RUN_FILE);
	const backup = BACKUP_ID_RE.test(basename(folder)) ? basename(folder) : null;
	let before = null;
	try {
		const st = ctx.fs.lstatSync(path);
		if (st.isFile()) before = parseRunRecord(ctx.fs.readFileSync(path, "utf8"));
	} catch {}
	const ours = before && before.state === "starting" && before.op === op && before.backup === backup ? before : null;
	const record = { v: 1, id: ours?.id ?? null, op, backup, by: ours?.by ?? null, askedAt: ours?.askedAt ?? ctx.now(), manager: ours?.manager ?? null, unit: ours?.unit ?? null, state: "running", reason: null, pid: ctx.pid, startedAt: ctx.now(), endedAt: null, stoppedSec: null, facts: {} };
	try {
		writeAtomically(path, runRecordText(record), ctx.fs);
		ctx.report = record;
	} catch (error) {
		ctx.out(`note: the run's record could not be written (${error?.code ?? error?.message}), so it goes unreported\n`);
	}
}

/** `--report`'s last write: how the run ended (`ctx.ending`), how long the services were stopped, and its counts. */
function endReport(ctx, facts = {}) {
	if (!ctx.report) return;
	const ending = ctx.ending ?? { state: "failed", reason: "interrupted" };
	const { stopped, back } = ctx.marks;
	const stoppedSec = Number.isFinite(stopped) && Number.isFinite(back) && back >= stopped ? Math.round((back - stopped) / 1000) : null;
	// What the run's own ending did (`ctx.ending.did`: the half-written folder it removed, Valkey, the queues and the
	// writers it started again), with its counts.
	const did = ending.did ?? ctx.did ?? null;
	const didFacts = did ? { folderRemoved: did.folderRemoved === true, valkeyStarted: did.valkeyStarted === true, queuesResumed: Number(did.queuesResumed) || 0, servicesStarted: Number(did.servicesStarted) || 0 } : {};
	const record = { ...ctx.report, state: ending.state, reason: ending.reason ?? null, endedAt: ctx.now(), stoppedSec, facts: { ...facts, ...didFacts } };
	try {
		writeAtomically(join(ctx.cwd, BACKUP_RUN_FILE), runRecordText(record), ctx.fs);
	} catch (error) {
		ctx.err(`error: the run's record could not be written (${error?.code ?? error?.message})\n`);
	}
}

/**
 * The deployment's setup lock, held from before anything stops until everything has started again: `{ release() }`, or
 * null after a refusal. `setup-busy` (an upgrade, a pi update or a setup step holds it) refuses; a folder the lock cannot
 * be taken in (`unsafe-deployment`: another account could change it) refuses with `--report` and is said otherwise.
 */
function takeLock(ctx, nothing) {
	let held;
	try {
		held = ctx.lock(ctx.cwd);
	} catch {
		held = { refusal: "unsafe-deployment" };
	}
	if (held?.refusal === "setup-busy") {
		refuse(ctx, `an upgrade, a pi update or a setup step holds this deployment's setup lock (.pi-dispatch-setup.lock) now. ${nothing}; run this again once it has finished`, "setup-busy");
		return null;
	}
	if (held?.refusal) {
		if (ctx.report) {
			refuse(ctx, `this deployment folder, or a folder above it, can be changed by another account, so its setup lock cannot be taken. ${nothing}`, "unsafe-deployment");
			return null;
		}
		ctx.out("note: this deployment folder, or a folder above it, can be changed by another account, so the setup lock was not taken\n");
		return { release() {} };
	}
	return held;
}
/**
 * `--report` makes a run the console's (issue #1293 PR 11): every folder it trusts is held to the deployment folder's own
 * rule (`strictFolders`), and it stops at the console's deadline (`REPORT_DEADLINE_MS`) unless `--deadline-ms` names one.
 */
function reportRun(ctx) {
	ctx.strictFolders = true;
	ctx.defaultDeadlineMs ??= REPORT_DEADLINE_MS;
}

/**
 * The queues a drain paused and has not resumed yet, written into the run's record (`paused`) as they are paused and as
 * they are resumed, so a run that dies with no handler run leaves the worker the names to resume (`host-backup.mjs`
 * resumes them only once this process is gone, so the two never resume one twice). A record that cannot be written
 * changes nothing here.
 */
function reportPaused(ctx, paused) {
	if (!ctx.report) return;
	ctx.report = { ...ctx.report, paused: [...paused] };
	try {
		writeAtomically(join(ctx.cwd, BACKUP_RUN_FILE), runRecordText(ctx.report), ctx.fs);
	} catch (error) {
		ctx.err(`error: the run's record could not say which queues it paused (${error?.code ?? error?.message})\n`);
	}
}

/** The closed reason of a step's failure, kept beside its words for the refusal that says them. */
const because = (ctx, reason, message) => {
	ctx.failReason = reason;
	return message;
};

/** `--deadline-ms`: a positive whole number of milliseconds, else the context's default (none for a person's run). */
function deadlineOf(ctx, values) {
	if (values["deadline-ms"] === undefined) return { ms: ctx.defaultDeadlineMs };
	const ms = Number(values["deadline-ms"]);
	return Number.isSafeInteger(ms) && ms > 0 ? { ms } : { error: `--deadline-ms must be a positive whole number of milliseconds, got: ${values["deadline-ms"]}` };
}

/**
 * Stops the run gracefully on a SIGTERM or a SIGINT (a service manager's stop or its RuntimeMaxSec, a person's Ctrl-C)
 * and at its own deadline (`--deadline-ms`): `ctx.stopping` says why, the step that may be ended is (`ctx.abort`: a volume
 * being archived), nothing more is copied, and the run goes to its own end, which starts everything it stopped again
 * (Valkey, the writers in reverse, the queues a drain paused) and ends `interrupted`. Node's default for a SIGTERM is to
 * exit at once, which left every writer, Valkey and the paused queues down; launchd bounds nothing at all, hence the
 * deadline of its own. A volume being restored is never ended part way (it must not be started on half written): the
 * stop takes effect once it is back. Returns the function that takes the handlers and the deadline away.
 */
function watchStops(ctx, deadlineMs) {
	ctx.did = newDid();
	const halt = (why) => {
		if (ctx.stopping) {
			ctx.err(`note: ${why} as well: already stopping, starting everything again first\n`);
			return;
		}
		ctx.stopping = why;
		ctx.err(`note: stopping on ${why}: nothing more is copied, and everything this stopped is started again\n`);
		ctx.abort.abort();
	};
	const onTerm = () => halt("a SIGTERM");
	const onInt = () => halt("a SIGINT");
	ctx.signals.on("SIGTERM", onTerm);
	ctx.signals.on("SIGINT", onInt);
	const clearDeadline = Number.isSafeInteger(deadlineMs) && deadlineMs > 0 ? ctx.setTimer(deadlineMs, () => halt(`its deadline (--deadline-ms ${deadlineMs})`)) : () => {};
	return () => {
		ctx.signals.off?.("SIGTERM", onTerm);
		ctx.signals.off?.("SIGINT", onInt);
		clearDeadline();
	};
}

/** Lets a signal's handler run between two steps that would otherwise never give the event loop a turn. */
const turn = () => new Promise((r) => setImmediate(r));
const stoppedBy = (ctx) => `stopped by ${ctx.stopping} before it finished`;

/**
 * Whether `folder` may hold a backup by the deployment folder's own rule (`setupDeploymentIdentity`): the folder itself a
 * real directory of this account's that nobody else can write, never a link; every folder above it this account's or
 * root's and writable by nobody else (or sticky, as /tmp is); and every link on the way this account's or root's, in a
 * folder that holds to the same rule, since whoever can write a link's folder can point it elsewhere. null, or the
 * sentence saying what is wrong. Windows, with no owner to check, passes.
 */
export function backupFolderProblem(folder, { fs = nodeFs, uid = process.geteuid?.() } = {}) {
	if (!Number.isInteger(uid)) return null;
	let st;
	try {
		st = fs.lstatSync(folder);
	} catch (error) {
		return `${folder} cannot be read (${error?.code ?? "error"})`;
	}
	if (st.isSymbolicLink()) return `${folder} is a symbolic link`;
	if (!st.isDirectory()) return `${folder} is not a folder`;
	if (setupDeploymentIdentity(folder, { fs, uid }) === null) return `${folder}, or a folder above it, can be changed by another account (it must be this account's, writable by nobody else, under folders that are this account's or root's and writable by nobody else)`;
	const ancestorsOk = (dir) => {
		try {
			for (let at = fs.realpathSync(dir); ; at = dirname(at)) {
				const a = fs.statSync(at);
				if (!a.isDirectory() || (a.uid !== uid && a.uid !== 0) || (a.mode & 0o022 && !(a.mode & 0o1000))) return false;
				if (at === dirname(at)) return true;
			}
		} catch {
			return false;
		}
	};
	for (let at = dirname(resolve(folder)); at !== dirname(at); at = dirname(at)) {
		let link;
		try {
			link = fs.lstatSync(at);
		} catch (error) {
			return `${at} cannot be read (${error?.code ?? "error"})`;
		}
		if (link.isSymbolicLink() && ((link.uid !== uid && link.uid !== 0) || !ancestorsOk(dirname(at)))) return `${at} is a link another account could point elsewhere`;
	}
	return null;
}

/**
 * The folder a run is about to trust, held to `backupFolderProblem` where that is asked for: always for the console's run
 * (`strictFolders`), and for any folder under the deployment's `PI_BACKUP_DIR`, which is then held to it as well. null or
 * the sentence.
 */
function folderTrustProblem(ctx, env, folder) {
	const raw = typeof env.PI_BACKUP_DIR === "string" ? env.PI_BACKUP_DIR.trim() : "";
	const configured = raw === "" ? null : resolve(ctx.cwd, raw);
	const under = configured !== null && sameOrInside(folder, configured);
	if (!ctx.strictFolders && !under) return null;
	return backupFolderProblem(folder, { fs: ctx.fs, uid: ctx.uid }) ?? (under ? backupFolderProblem(configured, { fs: ctx.fs, uid: ctx.uid }) : null);
}

/**
 * Makes a backup's folder: the folders above it where missing (0700), then the folder itself EXCLUSIVELY, so one that
 * exists, even empty, is refused: a folder another account made beforehand could hold a link where a file is about to be
 * written, or be read as the backup is written. 0700, and seen after to be this account's real directory. `{ ok }` or
 * `{ error }` (`exists`, `unsafe` or the system's code).
 */
function makeBackupFolder(folder, { fs, uid }) {
	try {
		fs.mkdirSync(dirname(folder), { recursive: true, mode: 0o700 });
	} catch {}
	try {
		fs.mkdirSync(folder, { mode: 0o700 });
	} catch (error) {
		return { error: error?.code === "EEXIST" ? "exists" : (error?.code ?? "error") };
	}
	try {
		fs.chmodSync(folder, 0o700);
		const st = fs.lstatSync(folder);
		if (st.isSymbolicLink() || !st.isDirectory() || (Number.isInteger(uid) && st.uid !== uid)) return { error: "unsafe" };
		return { ok: true, dev: st.dev, ino: st.ino };
	} catch (error) {
		return { error: error?.code ?? "error" };
	}
}
const listed = (items) => (items.length > LISTED ? `${items.slice(0, LISTED).join("; ")}; and ${items.length - LISTED} more` : items.join("; "));

function drainTimeoutOf(values) {
	if (values["drain-timeout"] !== undefined && !values.drain) return { error: "--drain-timeout goes with --drain" };
	const s = Number(values["drain-timeout"] ?? DRAIN_TIMEOUT_S);
	return Number.isFinite(s) && s > 0 ? { seconds: s } : { error: `--drain-timeout must be a positive number of seconds, got: ${values["drain-timeout"]}` };
}

/** The deployment env, or a refusal: this shell's values, else the `.env`'s, refusing a disagreement (`cliDeploymentEnv`). */
function deploymentOf(ctx) {
	const got = ctx.deploymentEnv(ctx.env, BACKUP_ENV_KEYS, { cwd: ctx.cwd, platform: ctx.platform });
	return got.problem ? { problem: got.problem } : { env: { ...ctx.env, ...got.env } };
}

/**
 * Asks about this host's running jobs before anything stops: none, or `--drain`, or `--yes`, or a person's yes on a
 * terminal goes on; anything else refuses with the list. A list that cannot be read goes on only with `--yes`.
 */
async function runningJobsGate(ctx, live, values, verb) {
	let jobs;
	try {
		jobs = await live.runningJobs();
	} catch (error) {
		if (values.yes) {
			ctx.out(`note: which jobs run on this host could not be read (${error.message}); --yes goes on\n`);
			return true;
		}
		refuse(ctx, `which jobs run on this host could not be read (${error.message}), so nothing was stopped. Pass --yes to ${verb} anyway (a running job is interrupted)`, "jobs-unread");
		return false;
	}
	const waits = jobs.filter((j) => j.waits === true).length;
	jobs = jobs.filter((j) => j.waits !== true);
	if (waits > 0) ctx.out(`note: ${waits} job(s) wait in a paused sandbox for an answer. Stopping the worker closes them; their questions stay open, and an answer starts a new run.\n`);
	if (jobs.length === 0) return true;
	ctx.out(`${jobs.length} job(s) run on this host now: ${listed(jobs.map((j) => `${j.id} (${j.what})`))}\n`);
	if (values.drain) return true;
	if (values.yes) {
		ctx.out("--yes: stopping the worker interrupts them, as `pi-dispatch service stop` does\n");
		return true;
	}
	if (!ctx.isTTY) {
		refuse(ctx, `nothing was stopped: there is no terminal to ask whether to interrupt them. Pass --drain to let them finish first (this host's queues are paused meanwhile), or --yes to interrupt them`, "jobs-running");
		return false;
	}
	const answer = String((await ctx.ask(`Stop the worker now and interrupt ${jobs.length === 1 ? "it" : "them"}? (--drain waits for them instead) [y/N] `)) ?? "").trim();
	if (/^y(es)?$/i.test(answer)) return true;
	refuse(ctx, "nothing was stopped", "cancelled");
	return false;
}

/** `--drain`: this host's queues paused, then a wait until no job runs here. `{ held }`, or null after a refusal. */
async function drainFirst(ctx, live, seconds) {
	let paused;
	try {
		paused = await live.pause();
	} catch (error) {
		refuse(ctx, `could not pause this host's queues (${error.message}), so nothing was stopped`, "drain-failed");
		return null;
	}
	ctx.out(`paused ${paused.held.join(" and ") || "nothing (already paused)"}: no new job starts here; waiting for the running ones to finish\n`);
	if (paused.held.length > 0) reportPaused(ctx, paused.held);
	const deadline = ctx.now() + seconds * 1000;
	let looked = false;
	for (;;) {
		if (ctx.stopping) {
			if (await resumeHeld(ctx, live, paused.held)) (ctx.did ?? (ctx.did = newDid())).queuesResumed += paused.held.length;
			refuse(ctx, `${stoppedBy(ctx)}: it was waiting for the running jobs, so nothing was stopped, and the queues it paused were resumed`, "interrupted");
			return null;
		}
		let jobs;
		try {
			jobs = await live.runningJobs();
		} catch (error) {
			jobs = null;
			ctx.out(`  could not read the running jobs (${error.message}), asking again\n`);
		}
		// One that waits paused is not waited for, but may have been about to go on as the queues were paused: looked at once more.
		const running = jobs === null ? null : jobs.filter((j) => j.waits !== true).length;
		if (running === 0 && (looked || jobs.length === 0)) return paused;
		looked = running === 0;
		if (running !== 0 && ctx.now() >= deadline) {
			await resumeHeld(ctx, live, paused.held);
			refuse(ctx, `the drain timed out after ${seconds} s with job(s) still running, so nothing was stopped`, "drain-timeout");
			return null;
		}
		if (running > 0) ctx.out(`  ${running} running, waiting\n`);
		await ctx.sleep(2000);
	}
}

async function resumeHeld(ctx, live, held) {
	if (!held || held.length === 0) return true;
	try {
		await live.resume(held);
		ctx.out(`resumed ${held.join(" and ")}\n`);
		if (ctx.report) reportPaused(ctx, (ctx.report.paused ?? []).filter((q) => !held.includes(q)));
		return true;
	} catch (error) {
		ctx.err(`error: ${held.join(" and ")} STAY PAUSED (${error.message}): run \`pi-dispatch resume\` once Valkey answers\n`);
		return false;
	}
}

async function waitStopped(ctx, check) {
	const deadline = ctx.now() + ctx.stopWaitMs;
	for (;;) {
		if ((await check()) === false) return true;
		if (ctx.stopping) return false;
		if (ctx.now() >= deadline) return false;
		await ctx.sleep(ctx.pollMs);
	}
}

/**
 * Stops the running writers in order and sees each one stopped, then looks for any writer process still running (a
 * hand-run one). Every writer it stopped is pushed onto `stopped`, so the caller starts each again whatever happens.
 * Resolves null when all are stopped, else the refusal's words.
 */
async function stopWriters(ctx, writers, stopped, nothing = "Nothing was copied") {
	const lower = nothing[0].toLowerCase() + nothing.slice(1);
	for (const w of writers) {
		if (ctx.stopping) return `${stoppedBy(ctx)}. ${nothing}`;
		const s = await w.state();
		if (s.cannot) return because(ctx, "writer-system-unit", `${w.label}: ${s.cannot}. ${nothing}`);
		if (s.running === null) return because(ctx, "writer-unknown", `whether ${w.label} runs could not be read from its service manager, so ${lower}`);
		if (!s.running) continue;
		ctx.out(`stopping ${w.label}\n`);
		stopped.push(w);
		ctx.marks.stopped ??= ctx.now();
		const code = await w.stop();
		if (code !== 0) return because(ctx, "writer-did-not-stop", `${w.label} did not stop (exit ${code}), so ${lower}`);
		if (!(await waitStopped(ctx, async () => (await w.state()).running))) return ctx.stopping ? `${stoppedBy(ctx)}. ${nothing}` : because(ctx, "writer-did-not-stop", `${w.label} still runs ${Math.round(ctx.stopWaitMs / 1000)} s after its stop, so ${lower}`);
	}
	const listing = await ctx.processes();
	if (listing === null) {
		ctx.out("note: the process list could not be read here, so only the service units were checked for writers\n");
		return null;
	}
	const { ours: left, others } = await ownWriterProcesses(writerProcesses(listing, ctx.pid), { cwd: ctx.cwd, cwdOf: ctx.processCwd });
	if (others.length > 0) ctx.out(`note: left running, another deployment folder's: ${others.map((p) => `${p.writer} (pid ${p.pid})`).join(", ")}\n`);
	if (left.length > 0) return because(ctx, "writers-running", `writers still run: ${left.map((p) => `${p.writer} (pid ${p.pid})`).join(", ")}. Stop each first (one run by hand stops with Ctrl-C in its terminal; one of another deployment on this host stops as that deployment does) and run this again. ${nothing}`);
	return null;
}

/**
 * Everything the run stopped, started again: Valkey first (a paused queue is resumed through it), then the queues a drain
 * paused, then the writers in reverse of the order they stopped in. What it did is counted in `ctx.did` (the run's last
 * report says it). True when everything came back.
 */
async function startAgain(ctx, { valkey, stopped, live, drained }) {
	let ok = true;
	ctx.marks.restarting = ctx.now();
	const did = ctx.did ?? (ctx.did = newDid());
	if (valkey) {
		ctx.out(`starting ${valkey.describe}\n`);
		if (!(await valkey.start())) {
			ok = false;
			ctx.err(`error: ${valkey.describe} did not start: start it by hand (\`pi-dispatch up\`, or its unit)\n`);
		} else {
			did.valkeyStarted = true;
			const deadline = ctx.now() + ctx.readyWaitMs;
			while (!(await live.ready())) {
				if (ctx.now() >= deadline) {
					ctx.err(`error: Valkey started but does not answer after ${Math.round(ctx.readyWaitMs / 1000)} s; the writers are started anyway and wait for it\n`);
					break;
				}
				await ctx.sleep(ctx.pollMs);
			}
		}
	}
	if (drained) {
		const resumed = await resumeHeld(ctx, live, drained.held);
		if (resumed) did.queuesResumed += drained.held.length;
		ok = resumed && ok;
	}
	for (const w of [...stopped].reverse()) {
		ctx.out(`starting ${w.label}\n`);
		const code = await w.start();
		if (code !== 0) {
			ok = false;
			ctx.err(`error: ${w.label} did not start again (exit ${code}): start it by hand\n`);
		} else did.servicesStarted += 1;
	}
	ctx.marks.back = ctx.now();
	return ok;
}

/**
 * Waits, bounded (`workerBackWaitMs`), for the worker this run started again to say so in its registry row (a `startedAt`
 * at or after the run began starting things again), so the doctor that follows sees it. A Valkey that does not answer,
 * or a row that never says, ends the wait at its bound with a note; doctor runs either way.
 */
async function waitWorkerBack(ctx, live, host) {
	if (typeof live.workerStartedAt !== "function") return;
	const since = ctx.marks.restarting ?? ctx.now();
	const deadline = ctx.now() + ctx.workerBackWaitMs;
	for (;;) {
		let at = null;
		try {
			at = await live.workerStartedAt(host);
		} catch {
			at = null;
		}
		if (Number.isSafeInteger(at) && at >= since) return;
		if (ctx.now() >= deadline) {
			ctx.out(`note: the worker did not say it started again within ${Math.round(ctx.workerBackWaitMs / 1000)} s, so doctor may not see it yet\n`);
			return;
		}
		await ctx.sleep(ctx.pollMs);
	}
}

/** What a run's ending did, for its report: the half-written folder it removed, and what it started and resumed again. */
const newDid = () => ({ folderRemoved: false, valkeyStarted: false, queuesResumed: 0, servicesStarted: 0 });

/** Stops the deployment's Valkey and sees it stopped, with no other container on its volume. Null, or the refusal. */
async function stopValkey(ctx, valkey) {
	ctx.out(`stopping ${valkey.describe}\n`);
	ctx.marks.stopped ??= ctx.now();
	if (!(await valkey.stop())) return because(ctx, "valkey-did-not-stop", `${valkey.describe} did not stop`);
	if (!(await waitStopped(ctx, () => valkey.isRunning()))) return ctx.stopping ? stoppedBy(ctx) : because(ctx, "valkey-did-not-stop", `${valkey.describe} still runs after its stop`);
	const others = await valkey.othersOnVolume();
	if (others === null) return because(ctx, "valkey-volume-busy", `which containers mount ${valkey.volume} could not be read`);
	if (others.length > 0) return because(ctx, "valkey-volume-busy", `${valkey.volume} is still mounted by ${others.join(", ")}, so a copy of it would not be consistent`);
	return null;
}

/** `pi-dispatch backup <folder>`, and its `--check`. */
export async function runBackup(argv = [], deps = {}) {
	const ctx = contextOf(deps);
	const code = await backupCommand(argv, ctx);
	return finishRun(ctx, code);
}

/** The end of either command: `--json`'s one line, `--report`'s last write, and the exit code as it was. */
function finishRun(ctx, code) {
	if (ctx.json) ctx.jsonOut(`${JSON.stringify(code === 0 && ctx.check ? ctx.check : { v: 1, ok: false, reason: ctx.ending?.reason ?? "usage" })}\n`);
	if (ctx.report) {
		if (ctx.ending === null) ctx.ending = code === 0 ? { state: "completed", reason: null } : { state: "failed", reason: "interrupted" };
		endReport(ctx, ctx.reportFacts ?? {});
	}
	return code;
}

/** `--json` (with `--check` alone): the human lines go nowhere, and one line of facts goes to stdout at the end. */
function jsonMode(ctx, values) {
	if (!values.json) return;
	ctx.json = true;
	ctx.jsonOut = ctx.out;
	ctx.out = () => {};
}

/**
 * The writers that run now, by id, for a check: each one's state read, none stopped. A system unit this command may not
 * stop, or a writer whose manager could not be asked, refuses here as it would at the stop.
 */
async function writersNow(ctx, writers) {
	const running = [];
	for (const w of writers) {
		const s = await w.state();
		if (s.cannot) return { refusal: { message: `${w.label}: ${s.cannot}`, reason: "writer-system-unit" } };
		if (s.running === null) return { refusal: { message: `whether ${w.label} runs could not be read from its service manager`, reason: "writer-unknown" } };
		if (s.running) running.push(w);
	}
	return { running };
}

async function backupCommand(argv, ctx) {
	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { drain: { type: "boolean", default: false }, "drain-timeout": { type: "string" }, yes: { type: "boolean", default: false }, "with-sessions": { type: "boolean", default: false }, "deadline-ms": { type: "string" }, check: { type: "boolean", default: false }, json: { type: "boolean", default: false }, report: { type: "boolean", default: false } } }));
	} catch (error) {
		return usage(ctx, error.message);
	}
	if (positionals.length !== 1) return usage(ctx, "backup takes one folder");
	const timeout = drainTimeoutOf(values);
	if (timeout.error) return usage(ctx, timeout.error);
	if (values.report && !values.check) reportRun(ctx);
	const deadline = deadlineOf(ctx, values);
	if (deadline.error) return usage(ctx, deadline.error);
	if (values.json && !values.check) return usage(ctx, "--json goes with --check");
	if (values.check && (values.drain || values.yes || values.report || values["deadline-ms"] !== undefined)) return usage(ctx, "--check changes nothing, so it takes no --drain, --yes, --report or --deadline-ms");
	jsonMode(ctx, values);
	const folder = resolve(ctx.cwd, positionals[0]);
	if (values.report) beginReport(ctx, "backup", folder);
	const fs = ctx.fs;
	try {
		fs.lstatSync(folder);
		return refuse(ctx, `${folder} already exists: a backup makes a new folder of its own (0700), even where an empty one is there, so two backups never mix and nothing another account prepared in it is used. Nothing was stopped`, "folder-exists");
	} catch (error) {
		if (error?.code !== "ENOENT") return refuse(ctx, `${folder} cannot be used (${error?.code ?? error?.message}). Nothing was stopped`, "folder-unusable");
	}
	const dep = deploymentOf(ctx);
	if (dep.problem) return refuse(ctx, `${dep.problem}. Nothing was stopped`, "env-unsafe");
	const withSessions = values["with-sessions"];
	const stores = resolveStores({ env: dep.env, cwd: ctx.cwd, home: ctx.home, fs });
	const inStore = stores.filter((s) => (s.path && (sameOrInside(folder, s.path) || sameOrInside(s.path, folder)) && s.kind === "dir")).map((s) => `${s.id} (${s.path})`);
	if (inStore.length > 0) return refuse(ctx, `${folder} overlaps a store it copies: ${inStore.join(", ")}. Choose a folder outside them. Nothing was stopped`, "folder-in-store");
	if (values.check) {
		// A check makes no folder and stops nothing: what would stop, what it would copy, which stores hold secrets.
		const valkey = await ctx.valkeyHost({ env: dep.env, cwd: ctx.cwd, home: ctx.home });
		if (valkey.unknown) return refuse(ctx, `whether this host runs the deployment's Valkey could not be told (${valkey.unknown}). Nothing was stopped`, "valkey-unknown");
		const scope = valkey.none ? "files-only" : "full";
		const writers = ctx.writers ?? defaultWriters({ env: dep.env, cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, spawn: ctx.spawn, out: ctx.out, err: ctx.err });
		return backupCheck(ctx, { stores, writers, valkey, scope, withSessions });
	}
	const made = makeBackupFolder(folder, { fs, uid: ctx.uid });
	if (made.error === "exists") return refuse(ctx, `${folder} already exists: a backup makes a new folder of its own. Nothing was stopped`, "folder-exists");
	if (made.error) return refuse(ctx, `${folder} could not be made as this account's own folder (${made.error}). Nothing was stopped`, "folder-unusable");
	// The folder this run made, and only that very folder (its device and inode as made), taken away again whole when the
	// run ends without a manifest: a refusal, a failure, a signal or the deadline leaves no half-written backup behind.
	const removeOwnFolder = () => {
		try {
			const st = fs.lstatSync(folder);
			if (st.isSymbolicLink() || !st.isDirectory() || st.dev !== made.dev || st.ino !== made.ino) return false;
			fs.rmSync(folder, { recursive: true, force: true });
			return true;
		} catch {
			return false;
		}
	};
	const early = (code) => {
		const removed = removeOwnFolder();
		if (ctx.did) ctx.did.folderRemoved = removed;
		if (ctx.ending?.did) ctx.ending.did.folderRemoved = removed;
		return code;
	};
	const trust = folderTrustProblem(ctx, dep.env, folder);
	if (trust) return early(refuse(ctx, `${trust}, so the backup's secrets could be read or changed there by another account. Nothing was stopped`, "folder-unsafe"));
	const valkey = await ctx.valkeyHost({ env: dep.env, cwd: ctx.cwd, home: ctx.home });
	if (valkey.unknown) return early(refuse(ctx, `whether this host runs the deployment's Valkey could not be told (${valkey.unknown}). Nothing was stopped`, "valkey-unknown"));
	const scope = valkey.none ? "files-only" : "full";
	ctx.out(scope === "full" ? `scope: full (this host runs the deployment's Valkey: ${valkey.describe}, volume ${valkey.volume})\n` : `scope: files-only (${valkey.none})\n`);
	const live = ctx.live({ env: dep.env, cwd: ctx.cwd, now: ctx.now });
	// The deployment's setup lock, from before anything stops until everything has started again (issue #1293 PR 11).
	const lock = takeLock(ctx, "Nothing was stopped");
	if (!lock) return early(1);
	const unwatch = watchStops(ctx, deadline.ms);
	try {
		if (!(await runningJobsGate(ctx, live, values, "back up"))) return early(1);
		const drained = values.drain ? await drainFirst(ctx, live, timeout.seconds) : null;
		if (values.drain && !drained) return early(1);
		const writers = ctx.writers ?? defaultWriters({ env: dep.env, cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, spawn: ctx.spawn, out: ctx.out, err: ctx.err });
		const stopped = [];
		let valkeyStopped = false;
		let manifest = null;
		let failed = null;
		try {
			failed = await stopWriters(ctx, writers, stopped);
			if (!failed && ctx.stopping) failed = stoppedBy(ctx);
			if (!failed) {
				let facts;
				try {
					facts = await live.facts(ctx.now());
				} catch (error) {
					facts = { error: String(error?.message ?? error) };
					ctx.out(`note: the counters and the wait list could not be read (${facts.error}), so a later \`restore --check\` cannot judge them\n`);
				}
				fs.mkdirSync(join(folder, FILES_DIR), { recursive: true, mode: 0o700 });
				const entries = [];
				let valkeyEntry = null;
				if (!valkey.none && !ctx.stopping) {
					valkeyStopped = true;
					failed = await stopValkey(ctx, valkey);
					if (!failed && !ctx.stopping) {
						ctx.out(`archiving ${valkey.volume}\n`);
						const to = join(folder, VALKEY_ARCHIVE);
						const done = await valkey.archive(to, { signal: ctx.abort.signal });
						if (ctx.stopping) failed = stoppedBy(ctx);
						else if (!done.ok) failed = because(ctx, "archive-failed", `the volume could not be archived (${done.why})`);
						else {
							const h = hashFile(to, { fs, nofollow: true });
							if (!h) failed = because(ctx, "archive-failed", "the volume's archive could not be read back");
							else valkeyEntry = { store: "valkey", path: `volume:${valkey.volume}`, rel: VALKEY_ARCHIVE, name: VALKEY_ARCHIVE, size: h.size, sha256: h.sha256, mode: 0o600, mtimeMs: null };
						}
					}
				}
				if (!failed && ctx.stopping) failed = stoppedBy(ctx);
				if (!failed) {
					const { entries: files, links } = collectEntries(stores, { fs, withSessions });
					for (const e of files) {
						// A turn of the event loop between files, so a SIGTERM's handler runs before the next copy, not after the last.
						await turn();
						if (ctx.stopping) {
							failed = stoppedBy(ctx);
							break;
						}
						const copied = copyHashed(e.path, join(folder, ...e.name.split("/")), { fs, mode: e.mode, mtimeMs: e.mtimeMs });
						entries.push({ ...e, size: copied.size, sha256: copied.sha256 });
					}
					if (!failed) {
						if (valkeyEntry) entries.push(valkeyEntry);
						if (links.length > 0) ctx.out(`note: ${links.length} symbolic link(s) inside the stores were not followed or copied: ${listed(links)}\n`);
						const secretStores = new Set(stores.filter((s) => s.secret).map((s) => s.id));
						const versions = ctx.versions();
						manifest = {
							format: BACKUP_FORMAT,
							at: new Date(ctx.now()).toISOString(),
							scope,
							host: workerName(dep.env),
							deployment: ctx.cwd,
							withSessions,
							versions: { ...versions, triggersFile: triggersVersionOf(stores, fs), valkeyImage: valkey.none ? null : valkey.image },
							stores: stores.filter((s) => withSessions || !s.sessions).map((s) => ({ id: s.id, kind: s.kind, path: s.path ?? null, paths: s.paths ?? undefined, secret: s.secret })),
							valkey: valkey.none ? null : { kind: valkey.kind, volume: valkey.volume, image: valkey.image, name: VALKEY_ARCHIVE },
							facts,
							entries: entries.map((e) => ({ store: e.store, path: e.path, name: e.name, size: e.size, sha256: e.sha256, mode: e.mode, mtimeMs: e.mtimeMs })),
							secret: entries.filter((e) => secretStores.has(e.store)).map((e) => e.name),
						};
						writeAtomically(join(folder, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`, fs);
					}
				}
			}
		} catch (error) {
			failed = because(ctx, "copy-failed", `the copy failed (${error?.code ?? error?.message ?? error})`);
		} finally {
			// In this order: nothing more is copied (above), the half-written folder goes, then everything is started again.
			if (manifest === null) ctx.did.folderRemoved = removeOwnFolder();
			const back = await startAgain(ctx, { valkey: valkeyStopped ? valkey : null, stopped, live, drained });
			if (!back && !failed) failed = because(ctx, "start-failed", "the copy is complete, but not everything started again (above)");
		}
		if (failed) {
			const partial = manifest === null ? (ctx.did.folderRemoved ? ` ${folder}, written only in part, was removed.` : fs.existsSync(folder) ? ` ${folder} holds no manifest.json, so it is no backup: remove it before trying again.` : "") : "";
			const what = ctx.stopping ? `${failed}: everything it stopped was started again` : failed;
			return refuse(ctx, `${what}.${partial}`, ctx.stopping ? "interrupted" : ctx.failReason, "failed");
		}
		ctx.ending = { state: "completed", reason: null };
		ctx.reportFacts = { entries: manifest.entries.length, bytes: manifest.entries.reduce((sum, e) => sum + e.size, 0), scope, secret: manifest.secret.length };
		ctx.out(`backup written to ${folder}: ${manifest.entries.length} entr${manifest.entries.length === 1 ? "y" : "ies"}, scope ${scope}, at ${manifest.at}\n`);
		if (manifest.secret.length > 0) ctx.out(`SECRET, keep these encrypted and never in a repository: ${listed(manifest.secret)}\n`);
		ctx.out("the Valkey archive and the run history are personal data (issue text in queued jobs, ids in records): keep the whole folder private\n");
		return 0;
	} finally {
		unwatch();
		lock.release?.();
	}
}

/** `backup --check`: what would stop, how much would be copied, which stores hold secrets; nothing stopped or written. */
async function backupCheck(ctx, { stores, writers, valkey, scope, withSessions }) {
	const now = await writersNow(ctx, writers);
	if (now.refusal) return refuse(ctx, `${now.refusal.message}. Nothing was stopped`, now.refusal.reason);
	const { entries, links } = collectEntries(stores, { fs: ctx.fs, withSessions });
	const secretStores = new Set(stores.filter((s) => s.secret).map((s) => s.id));
	const secret = BACKUP_STORES.map((s) => s.id).filter((id) => secretStores.has(id) && entries.some((e) => e.store === id));
	const bytes = entries.reduce((sum, e) => sum + e.size, 0);
	ctx.out(`would stop: ${now.running.length > 0 ? now.running.map((w) => w.label).join(", ") : "nothing (no writer runs here now)"}${valkey.none ? "" : `, then ${valkey.describe}`}\n`);
	ctx.out(`would copy ${entries.length} file(s), ${bytes} bytes${valkey.none ? "" : `, and the ${valkey.volume} volume`}${withSessions ? ", the sessions and checkpoints included" : ""}\n`);
	if (secret.length > 0) ctx.out(`secret, to keep encrypted: ${secret.join(", ")}\n`);
	ctx.out("--check: nothing was stopped or copied\n");
	ctx.check = { v: 1, ok: true, op: "backup", scope, valkey: valkey.none ? null : valkey.kind, writers: now.running.map((w) => w.id), entries: entries.length, bytes, links: links.length, secret, sessions: withSessions };
	return 0;
}


function triggersVersionOf(stores, fs) {
	const path = stores.find((s) => s.id === "triggers")?.path;
	try {
		const raw = JSON.parse(fs.readFileSync(path, "utf8"));
		return Array.isArray(raw) ? 1 : Number.isSafeInteger(raw?.version) ? raw.version : 1;
	} catch {
		return null;
	}
}

function writeAtomically(path, text, fs, mode = 0o600) {
	const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	fs.writeFileSync(tmp, text, { mode, flag: "wx" });
	fs.renameSync(tmp, path);
}

// ---------------------------------------------------------------------------------------------------------------------
// Restore
// ---------------------------------------------------------------------------------------------------------------------

/** An archive name a manifest may carry: under `files/` (or the Valkey archive), relative, no `..`, no empty part. */
function safeName(name) {
	if (typeof name !== "string" || name === "" || name.includes("\\") || name.includes("\0")) return false;
	if (name === VALKEY_ARCHIVE) return true;
	const parts = name.split("/");
	return parts[0] === FILES_DIR && parts.length >= 3 && parts.every((p) => p !== "" && p !== "." && p !== "..");
}

/**
 * What is wrong with one source of a backup, or null: the backup folder, every folder on the way to `name`, and the file
 * itself, each looked at without following it, must be a real folder (a regular file at the end) of this account's
 * (issue #1322, the security review of #1293 PR 11). A source that is not there is the checksum's to name (`missing`).
 */
function sourceProblem(folder, name, { fs, uid }) {
	const parts = name.split("/");
	let at = folder;
	try {
		for (let i = -1; i < parts.length; i += 1) {
			if (i >= 0) at = join(at, parts[i]);
			const st = fs.lstatSync(at);
			const dir = i < parts.length - 1;
			if (st.isSymbolicLink()) return `${at} is a symbolic link`;
			if (dir ? !st.isDirectory() : !st.isFile()) return `${at} is not ${dir ? "a folder" : "a regular file"}`;
			if (Number.isInteger(uid) && st.uid !== uid) return `${at} belongs to another account (uid ${st.uid})`;
		}
	} catch (error) {
		return error?.code === "ENOENT" ? null : `${at} cannot be read (${error?.code ?? "error"})`;
	}
	return null;
}

/** manifest.json's bytes and their sha256, read through a descriptor that never follows a link: `{ bytes, sha256 }` or `{ error }`. */
function manifestBytes(folder, fs) {
	let fd;
	try {
		fd = fs.openSync(join(folder, MANIFEST_NAME), nodeFs.constants.O_RDONLY | NOFOLLOW);
		if (!fs.fstatSync(fd).isFile()) return { error: "not a regular file" };
		const bytes = fs.readFileSync(fd);
		return { bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
	} catch (error) {
		return { error: error?.code ?? "error" };
	} finally {
		if (fd !== undefined) {
			try {
				fs.closeSync(fd);
			} catch {}
		}
	}
}

/**
 * Reads `manifest.json` and refuses what this release must not restore, before anything changes: a manifest or an entry
 * that is a link, not a regular file or another account's (`entry-unsafe`), no manifest or one this release cannot read
 * (`backup-unreadable`), one a newer release wrote (`backup-newer`), an archive name outside the folder
 * (`backup-unsafe`), and an entry whose file is missing or whose size or sha256 does not match (`checksum-mismatch`).
 * `{ manifest, sha256 }`, the sha256 of manifest.json's bytes as read (the restore reads them again before its first
 * write), or `{ refused, reason }`.
 */
export function readManifest(folder, { fs = nodeFs, own = ownVersions()["pi-dispatch"], uid = process.geteuid?.() } = {}) {
	const unsafeManifest = sourceProblem(folder, MANIFEST_NAME, { fs, uid });
	if (unsafeManifest) return { refused: `${unsafeManifest}: a restore reads only this account's own folders and regular files from a backup, never a link. Nothing was changed`, reason: "entry-unsafe" };
	const read = manifestBytes(folder, fs);
	if (read.error) return { refused: `${join(folder, MANIFEST_NAME)} could not be read (${read.error}): this is no backup \`pi-dispatch backup\` finished`, reason: "backup-unreadable" };
	let manifest;
	try {
		manifest = JSON.parse(read.bytes.toString("utf8"));
	} catch {
		return { refused: `${join(folder, MANIFEST_NAME)} could not be read (not JSON): this is no backup \`pi-dispatch backup\` finished`, reason: "backup-unreadable" };
	}
	if (!Number.isSafeInteger(manifest?.format) || manifest.format < 1) return { refused: "the manifest names no format this release reads", reason: "backup-unreadable" };
	const wrote = manifest.versions?.["pi-dispatch"];
	if (manifest.format > BACKUP_FORMAT || (typeof wrote === "string" && typeof own === "string" && compareVersions(wrote, own) > 0)) {
		return { refused: `a newer pi-dispatch wrote this backup (${typeof wrote === "string" ? wrote : `format ${manifest.format}`}; this is ${own ?? "an unknown release"}): upgrade this host first, then restore. Nothing was changed`, reason: "backup-newer" };
	}
	if (!Array.isArray(manifest.entries)) return { refused: "the manifest lists no entries", reason: "backup-unreadable" };
	const bad = manifest.entries.filter((e) => !safeName(e?.name));
	if (bad.length > 0) return { refused: `the manifest names ${bad.length} archive path(s) outside its folder, so it is not restored`, reason: "backup-unsafe" };
	const unsafe = manifest.entries.map((e) => sourceProblem(folder, e.name, { fs, uid })).filter(Boolean);
	if (unsafe.length > 0) return { refused: `${unsafe.length} entr${unsafe.length === 1 ? "y is" : "ies are"} not this account's own regular file${unsafe.length === 1 ? "" : "s"} in the backup: ${listed(unsafe)}. A restore never reads through a link or another account's file; nothing was changed`, reason: "entry-unsafe" };
	const mismatched = [];
	for (const e of manifest.entries) {
		const h = hashFile(join(folder, ...e.name.split("/")), { fs, nofollow: true });
		if (!h) mismatched.push(`${e.name} (missing)`);
		else if (h.size !== e.size || h.sha256 !== e.sha256) mismatched.push(`${e.name} (${h.size !== e.size ? `size ${h.size}, the manifest says ${e.size}` : "its sha256 differs"})`);
	}
	if (mismatched.length > 0) return { refused: `${mismatched.length} entr${mismatched.length === 1 ? "y does" : "ies do"} not match the manifest: ${listed(mismatched)}. The backup was changed or cut short since it was written; nothing was changed`, reason: "checksum-mismatch" };
	return { manifest, sha256: read.sha256 };
}

/**
 * Where each forge key entry goes back (issue #1322, the security review of #1293 PR 11): `{ targets, refused }`. A key
 * the backup took from its deployment folder as a `*.pem` directly in it (`forgeKeyPaths`) goes back into this folder
 * the same way; any other path, in the folder or outside it, goes back only where it is exactly a key path the backup's
 * `.env` or this deployment's names (`GITHUB_APP_PRIVATE_KEY_PATH`, `MERGE_APP_PRIVATE_KEY_PATH`). A manifest's path is
 * never otherwise a place to write: one written by someone else could name any file this account can write.
 */
function forgeKeyTargets({ manifest, folder, env, cwd, fs }) {
	const named = new Set();
	const add = (value) => {
		if (typeof value === "string" && value.trim() !== "") named.add(resolve(cwd, value.trim()));
	};
	for (const key of FORGE_KEY_SETTINGS) add(env[key]);
	const envEntry = manifest.entries.find((e) => e.store === "env");
	if (envEntry) {
		try {
			const read = readEnvAssignments(fs.readFileSync(join(folder, ...envEntry.name.split("/")), "utf8"), FORGE_KEY_SETTINGS);
			for (const key of FORGE_KEY_SETTINGS) if (read[key]?.plain) add(read[key].value);
		} catch {}
	}
	const targets = new Map();
	const refused = [];
	for (const e of manifest.entries.filter((x) => x.store === "forge-keys")) {
		const from = String(e.path ?? "");
		const inFolder = typeof manifest.deployment === "string" && isAbsolute(from) && sameOrInside(from, manifest.deployment);
		const to = inFolder ? join(cwd, relative(manifest.deployment, from)) : isAbsolute(from) ? resolve(from) : null;
		const plainKey = inFolder && dirname(to) === resolve(cwd) && to.endsWith(".pem");
		if (to !== null && (plainKey || named.has(to))) targets.set(e.name, to);
		else refused.push(`${e.name} (${from})`);
	}
	return { targets, refused };
}

/** A file's text, read through a descriptor that never follows a link and must be a regular file. */
function readNoFollow(path, fs) {
	const fd = fs.openSync(path, nodeFs.constants.O_RDONLY | NOFOLLOW);
	try {
		if (!fs.fstatSync(fd).isFile()) throw Object.assign(new Error("not a regular file"), { code: "ENOTREG" });
		return fs.readFileSync(fd, "utf8");
	} finally {
		fs.closeSync(fd);
	}
}

/**
 * The console tokens a restore leaves out (issue #1322, the security review of #1293 PR 11): revoking a token only takes
 * its entry out of the tokens file, so restoring the file whole would bring every token revoked (or rotated) since the
 * backup back. `{ revoked, current }`: each entry of the backup's file whose secret this deployment's file no longer
 * holds, by name and role alone, never a hash, and the current file's text (null where this deployment has none, and
 * then nothing is left out: there is no revocation to keep); or `{ refused }` where either file cannot be read as a
 * tokens file, since then what was revoked cannot be told.
 */
export function tokensRevokedSince({ backupText, currentPath, fs = nodeFs }) {
	let currentText;
	try {
		currentText = readNoFollow(currentPath, fs);
	} catch (error) {
		if (error?.code === "ENOENT") return { revoked: [], current: null };
		return { refused: `this deployment's console tokens file ${currentPath} could not be read (${error?.code ?? "error"})` };
	}
	let now;
	let then;
	try {
		now = parseTokensFile(currentText, currentPath);
		then = parseTokensFile(backupText, "in the backup");
	} catch (error) {
		return { refused: String(error?.message ?? error) };
	}
	const held = new Set([...now.tokens, ...keptTokens(now)].map((t) => t.sha256));
	const gone = [...then.tokens, ...keptTokens(then)].filter((t) => !held.has(t.sha256));
	return { revoked: gone.map((t) => `${t.name} (${t.role})`), tokens: gone.map((t) => ({ name: t.name, role: t.role })), current: currentText };
}

/**
 * The backup's tokens file with this deployment's revocations kept: every entry whose secret the current file no longer
 * holds taken out, and the sign-out generation the higher of the two (an "end all sessions" since the backup stays). The
 * rest of the file is as the backup wrote it, carried fields and keys included.
 */
function keepRevocations(backupText, currentText) {
	const raw = JSON.parse(backupText);
	const now = parseTokensFile(currentText, "this deployment's");
	const held = new Set([...now.tokens, ...keptTokens(now)].map((t) => t.sha256));
	raw.tokens = raw.tokens.filter((t) => held.has(t?.sha256));
	raw.generation = Math.max(Number.isSafeInteger(raw.generation) ? raw.generation : 0, now.generation);
	return `${JSON.stringify(raw, null, 2)}\n`;
}

/** A triggers file's entries, or null. */
function triggerEntries(text) {
	try {
		const raw = JSON.parse(text);
		const list = Array.isArray(raw) ? raw : raw?.triggers;
		return Array.isArray(list) ? list : null;
	} catch {
		return null;
	}
}

/**
 * One-shots spent in `current` (`on.disarmed`) whose entry at the same place in `backup` is not spent, each
 * `{ index, type, number, flow, at, jobId }` as the current file says it (`oneShotsFiringAgain` puts them in words). One that
 * is switched off in the backup, or stays off through the restore (issue #1359, backup-off.mjs), fires at nothing.
 */
export function oneShotRows(currentText, backupText) {
	const now = triggerEntries(currentText);
	const then = triggerEntries(backupText);
	if (!now || !then) return [];
	const found = [];
	now.forEach((t, i) => {
		if (t?.on?.disarmed === undefined || t.on.once !== true || t.off === true) return;
		const old = then[i];
		if (!old || old.on?.once !== true || old.on?.disarmed !== undefined || old.off === true) return;
		if (old.on?.number !== t.on.number || old.run?.flow !== t.run?.flow || old.on?.type !== t.on.type) return;
		found.push({ index: i, type: t.on.type ?? null, number: t.on.number ?? null, flow: t.run?.flow ?? null, at: t.on.disarmed?.at ?? null, jobId: t.on.disarmed?.jobId ?? null, ...(automationNameProblem(t.name) === null && { name: t.name.trim() }) });
	});
	return found;
}

/** One one-shot's row in words, counted from 1 as every page counts it. */
const oneShotLine = (r) => `trigger ${r.index + 1} (${r.name === undefined ? "" : `"${r.name}", `}${r.type ?? "?"} #${r.number ?? "?"}${r.flow ? `, flow ${r.flow}` : ""}), spent ${r.at ?? "?"} by job ${r.jobId ?? "?"}`;

/** One-shots spent in `current` (`on.disarmed`) whose entry at the same place in `backup` is not spent. */
export function oneShotsFiringAgain(currentText, backupText) {
	return oneShotRows(currentText, backupText).map(oneShotLine);
}

/**
 * What restoring `manifest` from `folder` brings back, judged on this host now: `{ oneShots, staysOff, offUnmatched, followUps, windows, held, newer,
 * revoked, notes }`, each a list of lines, and `tokensProblem` (a sentence, or null). Changes nothing.
 *   - one-shots spent now and not in the backup's `triggers.json`: they fire again;
 *   - automations switched off now and on in the backup's `triggers.json`: they stay off (`keepSwitchedOff`), and those
 *     that are off now and could not be told for certain in it, which a person looks for in it before they restore;
 *   - automations whose follow-ups the backup's files start and this host's do not: they start again by themselves;
 *   - the deployment dollar windows doctor's `dollars.window-reset` would warn about once the backup's counters are
 *     back (`doctorDollarWindows`, its counter read answered from the manifest's facts), against this host's records;
 *   - the held jobs of the backup's wait list that are not held now: they come back held;
 *   - the run records newer than the backup, which a restore keeps as they are;
 *   - the logins whose plan's credit closes until a person sets its count (`plan-credit-restored.mjs`), `valkeyBack` saying whether Valkey goes back too.
 */
export async function restoreFindings({ folder, manifest, env, cwd, home, live, now = () => Date.now(), fs = nodeFs, judgeWindows = null, valkeyBack = false }) {
	const notes = [];
	// The same findings as closed facts (issue #1293 PR 11, `--json`): one-shot rows, each window and its shortfall, the
	// held jobs' ids, the count of newer records, and which notes apply.
	const rows = { oneShots: [], staysOff: [], offUnmatched: [], followUps: [], windows: [], held: [], newer: 0, notes: [], revoked: [] };
	const stores = resolveStores({ env, cwd, home, fs });
	const pathOf = (id) => stores.find((s) => s.id === id)?.path ?? null;
	const entryOf = (id) => manifest.entries.find((e) => e.store === id);
	const read = (path) => {
		try {
			return fs.readFileSync(path, "utf8");
		} catch {
			return null;
		}
	};
	const triggersEntry = entryOf("triggers");
	rows.oneShots = triggersEntry ? oneShotRows(read(pathOf("triggers")), read(join(folder, ...triggersEntry.name.split("/")))) : [];
	const oneShots = rows.oneShots.map(oneShotLine);
	if (triggersEntry) {
		const { offAgainstBackup } = await import("./backup-off.mjs");
		const off = offAgainstBackup(read(pathOf("triggers")), read(join(folder, ...triggersEntry.name.split("/"))));
		rows.staysOff = off.stays;
		rows.offUnmatched = off.unmatched;
	}
	const staysOff = rows.staysOff.map((r) => r.label);
	const offUnmatched = rows.offUnmatched.map((r) => r.label);
	// A file the backup does not hold stays as it is here, so it is on both sides.
	const here = { triggers: read(pathOf("triggers")), projects: pathOf("projects") === null ? null : read(pathOf("projects")) };
	const projectsEntry = entryOf("projects");
	const { followUpLine, followUpsStartingAgain } = await import("./backup-follow-ups.mjs");
	rows.followUps = followUpsStartingAgain(here, {
		triggers: triggersEntry ? read(join(folder, ...triggersEntry.name.split("/"))) : here.triggers,
		projects: projectsEntry ? read(join(folder, ...projectsEntry.name.split("/"))) : here.projects,
	});
	const followUps = rows.followUps.map(followUpLine);
	let windows = [];
	const facts = manifest.facts ?? {};
	if (facts.error || !facts.dollarWindows) {
		notes.push(`the backup recorded no counters (${facts.error ?? "none read"}), so the spend windows are not judged`);
		rows.notes.push("no-counters");
	} else {
		const settingsEntry = entryOf("settings");
		const judgeEnv = settingsEntry ? { ...env, PI_SETTINGS_FILE: join(folder, ...settingsEntry.name.split("/")) } : env;
		const counters = facts.dollarWindows;
		const judge = judgeWindows ?? (async (args) => (await import("./doctor.mjs")).doctorDollarWindows(args));
		const url = (await import("./connection.mjs")).cliValkeyUrl(env, { cwd, warn: () => {} });
		const checks = await judge({ env: judgeEnv, home, url, localHost: workerName(env), seams: { wallClock: now, readDollarCounters: async ({ keys }) => keys.map((k) => (Object.hasOwn(counters, k) ? counters[k] : null)), onFound: (found) => (rows.windows = found) } });
		windows = (Array.isArray(checks) ? checks : []).map((c) => c.label);
	}
	let held = [];
	if (Array.isArray(facts.held)) {
		let now = null;
		try {
			now = await live.heldNow();
		} catch (error) {
			notes.push(`the wait list now could not be read (${error.message}), so every held job of the backup is listed`);
			rows.notes.push("wait-list-unread");
		}
		const back = facts.held.filter((h) => !now || !now.has(h.id));
		rows.held = back.map((h) => h.id);
		held = back.map((h) => `${h.id}${h.target ? ` (${h.target}${h.label ? `, ${h.label}` : ""})` : ""}`);
	}
	const newer = [];
	const atMs = Date.parse(manifest.at);
	const logs = pathOf("run-history");
	if (logs && Number.isFinite(atMs)) {
		try {
			for (const name of fs.readdirSync(logs).sort()) {
				if (!name.endsWith(".json")) continue;
				const st = fs.statSync(join(logs, name));
				if (st.isFile() && st.mtimeMs > atMs) newer.push(name.slice(0, -5));
			}
		} catch {}
	}
	// The console tokens revoked or rotated since the backup, which stay so (`tokensRevokedSince`).
	let revoked = [];
	let tokensProblem = null;
	const tokensEntry = entryOf("console-tokens");
	if (tokensEntry) {
		const backupText = read(join(folder, ...tokensEntry.name.split("/")));
		const judged = backupText === null ? { refused: "the backup's console tokens file could not be read" } : tokensRevokedSince({ backupText, currentPath: pathOf("console-tokens"), fs });
		if (judged.refused) tokensProblem = judged.refused;
		else {
			revoked = judged.revoked;
			rows.revoked = judged.tokens ?? [];
		}
	}
	rows.newer = newer.length;
	// Issue #1606: which logins' credit closes, by name on this host's own lines alone.
	const planCredits = manifest.entries.flatMap((entry) => {
		const id = creditJournalOf(entry);
		const path = id === null ? null : targetOf(entry, stores, new Map());
		return path !== null && restoreCloses({ id, currentText: read(path), valkeyBack }) ? [id] : [];
	});
	return { planCredits, oneShots, staysOff, offUnmatched, followUps, windows, held, newer, revoked, tokensProblem, notes, rows };
}

function printFindings(ctx, f) {
	ctx.out(f.oneShots.length > 0 ? `one-shots that FIRE AGAIN (spent now, armed in the backup; delete their \`on.disarmed\` mark from the restored file only if a second run is wanted, else put it back after the restore): ${listed(f.oneShots)}\n` : "one-shots that fire again: none\n");
	if (f.staysOff.length > 0) ctx.out(`automations that STAY OFF (off now, on in the backup; switch one on after the restore if it should start runs again): ${listed(f.staysOff)}\n`);
	if (f.offUnmatched.length > 0) ctx.out(`automations that are off now and could NOT BE TOLD FOR CERTAIN in the backup (newer than it, or changed since; where the backup has one under another event, name or row, it comes back ON): ${listed(f.offUnmatched)}\n`);
	if (f.followUps.length > 0) ctx.out(`follow-ups that START AGAIN by themselves, each a paid run (off now, on once the backup's triggers.json and projects.json are back; turn them off again after the restore if they should stay off): ${listed(f.followUps)}\n`);
	ctx.out(f.windows.length > 0 ? `spend windows that UNDER-COUNT once the backup's counters are back: ${f.windows.join("; ")}\n` : "spend windows that under-count: none this host's records show\n");
	ctx.out(f.held.length > 0 ? `held jobs that COME BACK (held in the backup, not held now): ${listed(f.held)}\n` : "held jobs that come back: none\n");
	ctx.out(f.newer.length > 0 ? `run records newer than the backup, kept as they are: ${f.newer.length} (${listed(f.newer)})\n` : "run records newer than the backup: none\n");
	ctx.out(f.revoked.length > 0 ? `console tokens that STAY REVOKED (in the backup, revoked or rotated since; not put back): ${listed(f.revoked)}\n` : "console tokens revoked since the backup: none\n");
	if (f.planCredits.length > 0) ctx.out(`included credit of a plan that CLOSES until you say what was spent of it (what was spent since the backup is not in it; \`pi-dispatch auth credit-count <login> --spent <amount>\`, from the provider's own page): ${listed(f.planCredits)}\n`);
	for (const n of f.notes) ctx.out(`note: ${n}\n`);
}

/** Where an entry goes on this host: its store's path now (a forge key: its judged target), or null where there is none. */
function targetOf(entry, stores, keyTargets) {
	const store = stores.find((s) => s.id === entry.store);
	const rel = entry.name.split("/").slice(2).join("/");
	if (!store) return null;
	if (store.kind === "files") return keyTargets.get(entry.name) ?? null;
	if (!store.path) return null;
	if (store.kind === "file") return store.path;
	return join(store.path, ...rel.split("/"));
}

/**
 * Puts one entry back, `{ ok }` or `{ changed }` (issue #1322, the security review of #1293 PR 11): the source read
 * through a descriptor that never follows a link and is judged by its own fstat (a regular file of this account's),
 * copied into a temp file beside its target while hashed, and renamed into place only when its size and sha256 are the
 * manifest's. A file changed since `readManifest` checked it (the backup folder swapped while the drain waited, say) is
 * refused with nothing renamed, and the caller puts nothing more back. `transform` (the console tokens,
 * `keepRevocations`, and the triggers file, `keepSwitchedOff`) rewrites the verified bytes before they are written.
 */
function putBack(src, dst, entry, { fs, uid, transform = null }) {
	let input;
	try {
		input = fs.openSync(src, nodeFs.constants.O_RDONLY | NOFOLLOW);
	} catch (error) {
		return { changed: `${src} could not be opened (${error?.code ?? "error"})` };
	}
	const tmp = `${dst}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
	let output = null;
	try {
		const st = fs.fstatSync(input);
		if (!st.isFile() || (Number.isInteger(uid) && st.uid !== uid)) return { changed: `${src} is no longer a regular file of this account's` };
		fs.mkdirSync(dirname(dst), { recursive: true, mode: 0o700 });
		const hash = createHash("sha256");
		const chunks = transform ? [] : null;
		if (!transform) output = fs.openSync(tmp, "wx", 0o600);
		const buf = Buffer.allocUnsafe(1 << 20);
		let size = 0;
		for (;;) {
			const n = fs.readSync(input, buf, 0, buf.length, null);
			if (n === 0) break;
			hash.update(buf.subarray(0, n));
			size += n;
			if (chunks) chunks.push(Buffer.from(buf.subarray(0, n)));
			else {
				let off = 0;
				while (off < n) off += fs.writeSync(output, buf, off, n - off);
			}
		}
		if (output !== null) {
			fs.closeSync(output);
			output = null;
		}
		const sha256 = hash.digest("hex");
		if (size !== entry.size || sha256 !== entry.sha256) {
			fs.rmSync(tmp, { force: true });
			return { changed: `${src} is not what the manifest says (${size !== entry.size ? `size ${size}, the manifest says ${entry.size}` : "its sha256 differs"})` };
		}
		if (transform) fs.writeFileSync(tmp, transform(Buffer.concat(chunks).toString("utf8")), { mode: 0o600, flag: "wx" });
		fs.chmodSync(tmp, Number.isSafeInteger(entry.mode) ? entry.mode : 0o600);
		if (Number.isFinite(entry.mtimeMs)) fs.utimesSync(tmp, entry.mtimeMs / 1000, entry.mtimeMs / 1000);
		fs.renameSync(tmp, dst);
		return { ok: true };
	} catch (error) {
		try {
			fs.rmSync(tmp, { force: true });
		} catch {}
		throw error;
	} finally {
		if (output !== null) {
			try {
				fs.closeSync(output);
			} catch {}
		}
		fs.closeSync(input);
	}
}

/**
 * The volume's archive opened for the restore: `{ fd }` once that descriptor (never a link) is a regular file of this
 * account's that nobody else can write, and its bytes hash as the manifest says, read by position so the descriptor
 * stays at its start for tar; or `{ changed }`. The caller hands that very descriptor to tar and closes it, so what is
 * restored is what was checked, whatever the path holds by then.
 */
function openVerified(path, entry, { fs, uid }) {
	let fd;
	try {
		fd = fs.openSync(path, nodeFs.constants.O_RDONLY | NOFOLLOW);
	} catch (error) {
		return { changed: `${path} could not be opened (${error?.code ?? "error"})` };
	}
	const no = (changed) => {
		try {
			fs.closeSync(fd);
		} catch {}
		return { changed };
	};
	try {
		const st = fs.fstatSync(fd);
		if (!st.isFile() || (Number.isInteger(uid) && st.uid !== uid) || st.mode & 0o022) return no(`${path} is no longer a regular file only this account can write`);
		const hash = createHash("sha256");
		const buf = Buffer.allocUnsafe(1 << 20);
		let size = 0;
		for (;;) {
			const n = fs.readSync(fd, buf, 0, buf.length, size);
			if (n === 0) break;
			hash.update(buf.subarray(0, n));
			size += n;
		}
		if (size !== entry?.size || hash.digest("hex") !== entry?.sha256) return no(`${path} is not what the manifest says`);
		return { fd };
	} catch (error) {
		return no(`${path} could not be read (${error?.code ?? "error"})`);
	}
}

/**
 * The tokens file's put-back as a transform (`keepRevocations`), or null where this deployment has no tokens file at the
 * target (nothing was revoked here, so the backup's goes back whole). Throws `{ reason: "tokens-unreadable" }` where the
 * current file cannot be read as a tokens file.
 */
function tokensTransform(target, fs) {
	let currentText;
	try {
		currentText = readNoFollow(target, fs);
	} catch (error) {
		if (error?.code === "ENOENT") return null;
		throw Object.assign(new Error(`this deployment's console tokens file ${target} could not be read (${error?.code ?? "error"})`), { reason: "tokens-unreadable" });
	}
	try {
		parseTokensFile(currentText, target);
	} catch (error) {
		throw Object.assign(new Error(String(error?.message ?? error)), { reason: "tokens-unreadable" });
	}
	return (backupText) => keepRevocations(backupText, currentText);
}

/**
 * The triggers file's put-back as a transform (`keepSwitchedOff`, issue #1359) from the file the services read until now, or
 * null where there is none. One that cannot be read says nothing about what is off, and the restore may be what repairs it, so it goes back
 * as the backup has it; a file that is there and unread is said (`printFindings` judged the same file).
 */
async function triggersTransform(target, ctx) {
	let currentText;
	try {
		currentText = readNoFollow(target, ctx.fs);
	} catch (error) {
		if (error?.code !== "ENOENT") ctx.out(`note: ${target} could not be read (${error?.code ?? "error"}), so an automation switched off since the backup comes back as the backup has it\n`);
		return null;
	}
	const { keepSwitchedOff } = await import("./backup-off.mjs");
	return (backupText) => keepSwitchedOff(backupText, currentText);
}

/** The councils' mark in every logs folder this host may read it from: the one it had, and the one the `.env` that went back names. The error's code where one could not be written, else null. */
function markRestored(ctx, env, fs) {
	const envs = [env, deploymentOf(ctx).env ?? env];
	const folders = new Set(envs.map((each) => resolveStores({ env: each, cwd: ctx.cwd, home: ctx.home, fs }).find((store) => store.id === "run-history").path));
	try { for (const logsDir of folders) markCouncilsRestored({ logsDir, fs }); return null; } catch (error) { return error?.code ?? "error"; }
}

/**
 * Issue #1606: a credit's journal as it goes back (plan-credit-restored.mjs), from the one that is here now. One that is here and cannot be read counts
 * as none, and the credit is closed.
 */
function creditTransform(id, target, { valkeyBack, host, now, fs }) {
	let currentText = null;
	try { currentText = readNoFollow(target, fs); } catch {}
	return (backupText) => restoredJournal({ id, host, backupText, currentText, valkeyBack, now: Number(now()) });
}

/**
 * Issue #1606: Valkey went back, and a login with a credit has a journal neither here nor in the backup, so the old count in Valkey would stand alone:
 * it gets one that says so. The error's code where one could not be written, else null.
 */
function closeUncounted(ctx, env, fs) {
	try {
		const now = deploymentOf(ctx).env ?? env;
		const stores = resolveStores({ env: now, cwd: ctx.cwd, home: ctx.home, fs });
		const pathOf = (id) => stores.find((store) => store.id === id)?.path ?? null;
		const [connections, storeDir] = [pathOf("auth-connections"), pathOf("subscription-auth")];
		if (connections === null || storeDir === null || !fs.existsSync(connections)) return null;
		const host = workerName(now);
		for (const id of creditsWithoutJournal({ connectionsText: fs.readFileSync(connections, "utf8"), storeDir, host, stat: (path) => fs.lstatSync(path) })) {
			const dir = join(storeDir, PLAN_CREDIT_DIR);
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			const mine = join(dir, `.${id}.${randomBytes(6).toString("hex")}.tmp`);
			fs.writeFileSync(mine, restoredJournal({ id, host, backupText: null, currentText: null, valkeyBack: true, now: Number(ctx.now()) }), { mode: 0o600, flag: "wx" });
			fs.renameSync(mine, join(dir, `${id}.json`));
		}
		return null;
	} catch (error) { return error?.code ?? "error"; }
}

/** `pi-dispatch restore <folder> [--check]`. */
export async function runRestore(argv = [], deps = {}) {
	const ctx = contextOf(deps);
	const code = await restoreCommand(argv, ctx, deps);
	return finishRun(ctx, code);
}

async function restoreCommand(argv, ctx, deps) {
	let values;
	let positionals;
	try {
		({ values, positionals } = parseArgs({ args: argv, allowPositionals: true, options: { check: { type: "boolean", default: false }, drain: { type: "boolean", default: false }, "drain-timeout": { type: "string" }, yes: { type: "boolean", default: false }, "files-only": { type: "boolean", default: false }, "expect-manifest": { type: "string" }, "deadline-ms": { type: "string" }, json: { type: "boolean", default: false }, report: { type: "boolean", default: false } } }));
	} catch (error) {
		return usage(ctx, error.message);
	}
	if (positionals.length !== 1) return usage(ctx, "restore takes one folder");
	const timeout = drainTimeoutOf(values);
	if (timeout.error) return usage(ctx, timeout.error);
	if (values.report) reportRun(ctx);
	const deadline = deadlineOf(ctx, values);
	if (deadline.error) return usage(ctx, deadline.error);
	if (values.check && (values.drain || values.yes || values["files-only"] || values["deadline-ms"] !== undefined || values.report)) return usage(ctx, "--check changes nothing, so it takes no --drain, --yes, --files-only, --deadline-ms or --report");
	if (values.json && !values.check) return usage(ctx, "--json goes with --check");
	jsonMode(ctx, values);
	const expected = values["expect-manifest"];
	if (expected !== undefined && !SHA256_RE.test(expected)) return usage(ctx, `--expect-manifest takes the sha256 of manifest.json, 64 lower-case hex characters, got: ${expected}`);
	const folder = resolve(ctx.cwd, positionals[0]);
	if (values.report) beginReport(ctx, "restore", folder);
	const fs = ctx.fs;
	const got = readManifest(folder, { fs, own: ctx.versions()["pi-dispatch"], uid: ctx.uid });
	if (got.refused) return refuse(ctx, got.refused, got.reason);
	if (expected !== undefined && got.sha256 !== expected) return refuse(ctx, `${join(folder, MANIFEST_NAME)} is not the manifest expected (its sha256 is ${got.sha256}; --expect-manifest says ${expected}): the backup changed since it was looked at. Nothing was changed`, "manifest-changed");
	const { manifest } = got;
	const dep = deploymentOf(ctx);
	if (dep.problem) return refuse(ctx, `${dep.problem}. Nothing was changed`, "env-unsafe");
	const trust = folderTrustProblem(ctx, dep.env, folder);
	if (trust) return refuse(ctx, `${trust}, so what it holds could have been put there by another account. Nothing was changed`, "folder-unsafe");
	ctx.out(`backup of ${manifest.at}, scope ${manifest.scope}, written by pi-dispatch ${manifest.versions?.["pi-dispatch"] ?? "?"} on ${manifest.host ?? "?"}: ${manifest.entries.length} entries, every checksum matches\n`);
	const keys = forgeKeyTargets({ manifest, folder, env: dep.env, cwd: ctx.cwd, fs });
	if (keys.refused.length > 0) return refuse(ctx, `the backup would put forge key(s) back where neither its .env nor this deployment's names a key path (${FORGE_KEY_SETTINGS.join(", ")}): ${listed(keys.refused)}. A backup's own paths are never a place to write; nothing was changed`, "key-path-refused");
	const archive = manifest.entries.find((e) => e.store === "valkey");
	let valkey = null;
	if (archive && !values["files-only"]) {
		valkey = await ctx.valkeyHost({ env: dep.env, cwd: ctx.cwd, home: ctx.home });
		if (valkey.unknown) return refuse(ctx, `whether this host runs the deployment's Valkey could not be told (${valkey.unknown}). Nothing was changed`, "valkey-unknown");
		if (valkey.none) return refuse(ctx, `the backup holds a Valkey volume, and ${valkey.none}. Start this deployment's Valkey here first (\`pi-dispatch up\` makes one), or pass --files-only to restore the files alone. Nothing was changed`, "valkey-absent");
		ctx.out(`the volume goes back into ${valkey.describe} (${valkey.volume})\n`);
	} else if (archive) ctx.out("--files-only: the backup's Valkey volume is left out\n");
	const live = ctx.live({ env: dep.env, cwd: ctx.cwd, now: ctx.now });
	const findings = await restoreFindings({ folder, manifest, env: dep.env, cwd: ctx.cwd, home: ctx.home, live, now: ctx.now, fs, judgeWindows: deps.judgeWindows ?? null, valkeyBack: valkey !== null });
	if (findings.tokensProblem) return refuse(ctx, `${findings.tokensProblem}: which console tokens were revoked since the backup cannot be told, and a revoked one must not come back. Nothing was changed`, "tokens-unreadable");
	printFindings(ctx, findings);
	const writersOf = () => ctx.writers ?? defaultWriters({ env: dep.env, cwd: ctx.cwd, home: ctx.home, platform: ctx.platform, spawn: ctx.spawn, out: ctx.out, err: ctx.err });
	if (values.check) {
		if (ctx.json) {
			// What stops comes from the writers' own states, read only for the preview: a person's check prints none of it.
			const now = await writersNow(ctx, writersOf());
			if (now.refusal) return refuse(ctx, `${now.refusal.message}. Nothing was changed`, now.refusal.reason);
			ctx.check = await restoreCheckFacts({ folder, manifest, sha256: got.sha256, findings, valkey, archive, writers: now.running.map((w) => w.id), env: dep.env });
		}
		ctx.out("--check: nothing was changed\n");
		ctx.ending = { state: "completed", reason: null };
		return 0;
	}
	if (!values.yes) {
		if (!ctx.isTTY) return refuse(ctx, "nothing was changed: there is no terminal to confirm the restore. Read the lines above and pass --yes", "cancelled");
		const answer = String((await ctx.ask("Restore this backup over this host's state? [y/N] ")) ?? "").trim();
		if (!/^y(es)?$/i.test(answer)) return refuse(ctx, "nothing was changed", "cancelled");
	}
	// The deployment's setup lock, from before anything stops until everything has started again (issue #1293 PR 11).
	const lock = takeLock(ctx, "Nothing was changed");
	if (!lock) return 1;
	const unwatch = watchStops(ctx, deadline.ms);
	try {
		if (!(await runningJobsGate(ctx, live, values, "restore"))) return 1;
		const drained = values.drain ? await drainFirst(ctx, live, timeout.seconds) : null;
		if (values.drain && !drained) return 1;
		const writers = writersOf();
		const stopped = [];
		let valkeyStopped = false;
		let volumeBack = false;
		let failed = null;
		let why = null;
		let wrote = false;
		let restored = 0;
		let kept = 0;
		const skipped = [];
		try {
			failed = await stopWriters(ctx, writers, stopped, "Nothing was changed");
			if (!failed && ctx.stopping) failed = `${stoppedBy(ctx)}. Nothing was changed`;
			if (!failed) {
				// The manifest once more, right before the first write: the drain may have waited minutes, and whoever can write
				// the folder could have swapped it meanwhile. It must hash as it did, or as the caller expects.
				const again = manifestBytes(folder, fs);
				const want = expected ?? got.sha256;
				if (again.sha256 !== want) {
					failed = `${join(folder, MANIFEST_NAME)} changed since it was checked (${again.error ?? `its sha256 is ${again.sha256}, not ${want}`}), so nothing was put back`;
					why = "manifest-changed";
				}
			}
			if (!failed && valkey && !valkey.none) {
				valkeyStopped = true;
				failed = await stopValkey(ctx, valkey);
				if (!failed && ctx.stopping) failed = `${stoppedBy(ctx)}. Nothing was changed`;
				if (!failed) {
					const opened = openVerified(join(folder, VALKEY_ARCHIVE), archive, { fs, uid: ctx.uid });
					if (opened.changed) {
						failed = `${opened.changed} since it was checked, so nothing was put back`;
						why = "entry-changed";
					} else {
						ctx.out(`restoring ${valkey.volume}\n`);
						let done;
						try {
							wrote = true;
							volumeBack = true;
							done = await valkey.restore(join(folder, VALKEY_ARCHIVE), { fd: opened.fd });
						} finally {
							try {
								fs.closeSync(opened.fd);
							} catch {}
						}
						if (!done.ok) {
							failed = `the volume could not be restored (${done.why}); it may be half written: restore again before starting the writers`;
							why = "restore-failed";
						}
					}
				}
			}
			if (!failed) {
				const atMs = Date.parse(manifest.at);
				const files = manifest.entries.filter((e) => e.store !== "valkey");
				// `.env` first: the other stores' paths are then resolved from the restored file, as the services will read them.
				let env = dep.env;
				// Where the services read their triggers until now: the restored .env may name another file, and what is off is in this one.
				const triggersHere = resolveStores({ env, cwd: ctx.cwd, home: ctx.home, fs }).find((s) => s.id === "triggers")?.path;
				passes: for (const pass of ["env", "rest"]) {
					const stores = resolveStores({ env, cwd: ctx.cwd, home: ctx.home, fs });
					for (const e of files.filter((x) => (pass === "env") === (x.store === "env"))) {
						await turn();
						if (ctx.stopping) {
							failed = `${stoppedBy(ctx)}, with ${restored} file(s) put back: run the restore again before relying on this host`;
							break passes;
						}
						const def = storeDef(e.store);
						if (def?.inPlace && manifest.deployment !== ctx.cwd) {
							skipped.push(`${e.name} (it names the folder the backup was taken from)`);
							continue;
						}
						if (def?.sameHost && manifest.host !== workerName(env)) {
							const whose = `it is ${manifest.host ?? "another host"}'s`;
							skipped.push(e.store === "image-record" ? `${e.name} (${whose} list of the images it may remove, and this host is ${workerName(env)}: it keeps its own)` : `${e.name} (${whose} seal key, and this host is ${workerName(env)}: it makes its own at its next start)`);
							continue;
						}
						const to = targetOf(e, stores, keys.targets);
						if (!to) {
							skipped.push(`${e.name} (this host sets no path for ${e.store})`);
							continue;
						}
						if (def?.records && Number.isFinite(atMs)) {
							try {
								if (fs.statSync(to).mtimeMs > atMs) {
									kept += 1;
									continue;
								}
							} catch {}
						}
						const credit = creditJournalOf(e);
						const transform = credit !== null ? creditTransform(credit, to, { valkeyBack: volumeBack, host: workerName(env), now: ctx.now, fs }) : e.store === "console-tokens" ? tokensTransform(to, fs) : e.store === "triggers" ? await triggersTransform(triggersHere ?? to, ctx) : null;
						const put = putBack(join(folder, ...e.name.split("/")), to, e, { fs, uid: ctx.uid, transform });
						if (put.changed) {
							failed = `${put.changed} since it was checked, so nothing more was put back (${restored} file(s) were): restore again from a backup you trust`;
							why = "entry-changed";
							break passes;
						}
						restored += 1;
						wrote = true;
					}
					if (pass === "env") {
						const again = deploymentOf(ctx);
						if (again.problem) {
							failed = `${again.problem} (after the restored .env), so the other files were not put back`;
							why = "restore-failed";
							break;
						}
						env = again.env;
					}
				}
			}
		} catch (error) {
			failed = error?.reason === "tokens-unreadable" ? `${error.message}, so the tokens file and what follows it were not put back (${restored} file(s) were)` : `the restore failed partway (${error?.code ?? error?.message ?? error}); run it again before starting anything by hand`;
			why = error?.reason ?? "restore-failed";
		} finally {
			// Issue #1241: what councils settled since the backup is gone from Valkey, and so is a switch a person turned off since. Said before a worker
			// starts on it, whether or not the rest went back: the next one that looks closes every switch.
			if (volumeBack) {
				const unmarked = markRestored(ctx, dep.env, fs);
				if (unmarked !== null) {
					ctx.err(`the councils could not be told that Valkey went back (${unmarked}): set every project's council to shadow in projects.json, or write {"restored":true} to councils/seen.json in the logs folder\n`);
					failed ??= "Valkey went back, and the councils that decide could not be told (above)";
					why ??= "restore-failed";
				}
				const uncounted = closeUncounted(ctx, dep.env, fs);
				if (uncounted !== null) {
					ctx.err(`the credit of a plan could not be closed (${uncounted}), and its count in Valkey is the backup's: run \`pi-dispatch auth credit-count <login> --spent <amount>\` for each login that has one, before work starts on it\n`);
					failed ??= "Valkey went back, and the count of a plan's credit could not be closed (above)";
					why ??= "restore-failed";
				}
			}
			const back = await startAgain(ctx, { valkey: valkeyStopped ? valkey : null, stopped, live, drained });
			if (!back && !failed) {
				failed = "the restore is complete, but not everything started again (above)";
				why = "start-failed";
			}
		}
		if (skipped.length > 0) ctx.out(`left out: ${listed(skipped)}\n`);
		ctx.reportFacts = { restored, kept, skipped: skipped.length };
		if (failed) {
			const reason = why ?? (ctx.stopping ? "interrupted" : ctx.failReason);
			const what = reason === "interrupted" ? `${failed}; everything this stopped was started again` : failed;
			return refuse(ctx, what, reason, wrote ? "failed" : "refused");
		}
		ctx.out(`restored ${restored} file(s)${kept > 0 ? `, kept ${kept} run record(s) newer than the backup` : ""}${valkeyStopped ? ` and the ${valkey.volume} volume` : ""}; running doctor\n`);
		// Issue #1416: each file came back by rename, and a running container's mount still holds the one it was started with.
		if (manifest.entries.some((e) => PROXY_STORES.has(e.store))) ctx.out(`a running egress proxy keeps the lists from before the restore until it is started again, which cuts the connections of running jobs: \`docker restart ${egressProxyName(deploymentOf(ctx).env ?? dep.env)}\`, or on rootless Podman \`systemctl --user restart ${QUADLET_FILES.proxy.unit}\`\n`);
		if (stopped.some((w) => w.id === "worker")) await waitWorkerBack(ctx, live, workerName(deploymentOf(ctx).env ?? dep.env));
		const doctorCode = await ctx.runDoctor(deploymentOf(ctx).env ?? dep.env);
		ctx.ending = doctorCode === 0 ? { state: "completed", reason: null } : { state: "completed", reason: "doctor-failed" };
		return doctorCode === 0 ? 0 : 1;
	} finally {
		unwatch();
		lock.release?.();
	}
}

/**
 * `restore --check --json`'s one line: the backup's own facts, what it brings back as closed facts (each one-shot's
 * trigger type, number and flow; each window's shortfall in micro-dollars; the held jobs' ids as a registry row publishes
 * one; how many records are newer), and what stops. The manifest's own sha256 too, which the host's preview binds.
 */
async function restoreCheckFacts({ manifest, sha256, findings, valkey, archive, writers, env }) {
	const { publishedJobId } = await import("./live-jobs.mjs");
	const { WORKER_NAME_RE } = await import("./worker-name.mjs");
	const rows = findings.rows;
	const release = manifest.versions?.["pi-dispatch"];
	const flowOk = (v) => typeof v === "string" && /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/.test(v);
	const typeOk = (v) => ["cron", "label", "comment", "pull_request", "issue", "watch", "after_merge"].includes(v);
	const held = rows.held.map((id) => publishedJobId(String(id))).filter(Boolean);
	const revokedRows = (rows.revoked ?? []).filter((t) => typeof t?.name === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(t.name) && typeof t?.role === "string" && /^[a-z][a-z0-9-]{0,31}$/.test(t.role)).map((t) => ({ name: t.name, role: t.role }));
	const at = Date.parse(manifest.at);
	return {
		v: 1,
		ok: true,
		op: "restore",
		manifestSha256: typeof sha256 === "string" ? sha256 : null,
		at: Number.isFinite(at) ? at : 0,
		release: typeof release === "string" && /^\d{1,9}\.\d{1,9}\.\d{1,9}(?:-[0-9A-Za-z.-]{1,40})?$/.test(release) ? release : null,
		from: typeof manifest.host === "string" && WORKER_NAME_RE.test(manifest.host) ? manifest.host : null,
		sameHost: manifest.host === workerName(env),
		scope: manifest.scope === "full" ? "full" : "files-only",
		entries: manifest.entries.length,
		bytes: manifest.entries.reduce((sum, e) => sum + (Number.isSafeInteger(e.size) ? e.size : 0), 0),
		secret: Array.isArray(manifest.secret) ? manifest.secret.length : 0,
		withSessions: manifest.withSessions === true,
		volume: Boolean(archive),
		valkey: valkey && !valkey.none ? valkey.kind : null,
		oneShots: rows.oneShots.slice(0, LISTED).map((r) => ({ type: typeOk(r.type) ? r.type : null, number: Number.isSafeInteger(r.number) && r.number >= 0 ? r.number : null, flow: flowOk(r.flow) ? r.flow : null })),
		oneShotsMore: Math.max(0, rows.oneShots.length - LISTED),
		// Said where there is one: a console of an earlier release knows no such field, and refuses a plan it cannot read whole.
		// Issue #1359, the same way: the automations that stay off though the backup has them on, by row, skill and name, and those off here that the
		// backup was not found to hold, by their row here.
		...(rows.staysOff.length > 0 && { staysOff: rows.staysOff.slice(0, LISTED).map((r) => ({ row: r.index + 1, flow: flowOk(r.flow) ? r.flow : null, name: r.name ?? null })), staysOffMore: Math.max(0, rows.staysOff.length - LISTED) }),
		...(rows.offUnmatched.length > 0 && { offUnmatched: rows.offUnmatched.slice(0, LISTED).map((r) => ({ row: r.index + 1, flow: flowOk(r.flow) ? r.flow : null, name: r.name ?? null })), offUnmatchedMore: Math.max(0, rows.offUnmatched.length - LISTED) }),
		...(rows.followUps.length > 0 && { followUps: rows.followUps.slice(0, LISTED).map((r) => ({ row: r.index + 1, flow: flowOk(r.flow) ? r.flow : null, forge: r.forge, ...(r.name !== undefined && { name: r.name }) })), followUpsMore: Math.max(0, rows.followUps.length - LISTED) }),
		...(findings.planCredits.length > 0 && { planCredits: findings.planCredits.length }),
		windows: rows.windows.filter((w) => ["day", "week", "month"].includes(w.window)).map((w) => ({ window: w.window, shortMicros: Math.max(0, (Number(w.floor) || 0) - (Number(w.counter) || 0)) })),
		held: held.slice(0, LISTED),
		heldMore: Math.max(0, held.length - LISTED),
		newer: rows.newer,
		notes: [...new Set(rows.notes)],
		// The console's sign-in tokens that stay revoked, by name and role (a name off a token's shape is left out).
		revoked: revokedRows.slice(0, LISTED),
		revokedMore: Math.max(0, revokedRows.length - LISTED),
		writers,
	};
}


export { BACKUP_USAGE };
// The posix join is used by the tests to name archive paths the way the manifest does.
export const archiveName = (store, rel) => posix.join(FILES_DIR, store, rel);
