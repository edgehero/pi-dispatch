/**
 * A writer-side resident's credentials (issue #1136, `INT-CREDENTIAL-DROP`, `CONST-TOKEN-SCOPED-PER-JOB`,
 * `DES-RESIDENT-SUPERVISOR` "Credentials"): its forge token from the operator's renewable profile, renewed through the
 * credential drop and withdrawn before every stop, and its file secrets.
 *
 *   THE TOKEN. The entry's `forge.profile` names a resolver of `PI_RENEWABLE_PROFILES` (env only, never the overlay).
 *   The worker runs it on the host with the resident's name as its one argument and an environment that holds none of
 *   pi-dispatch's own forge credentials (`ownForgeVariables`): it can mint from the operator's own App only. Its answer
 *   is judged by `judgeRenewableAnswer`: one JSON object, a GitHub App installation token (`ghs_`), more than two minutes
 *   and at most 65 minutes ahead, and not a credential this worker holds or minted. The token goes into the container
 *   as `GH_TOKEN` and `GITHUB_TOKEN` (`residentEnv`, each a bare `-e NAME`).
 *   THE DROP. `<residentsDir>/<name>/credentials/current.json`, the job's version-1 shape with `subscriptions: []`,
 *   written by tmp file and rename (`writeCredentialDrop`) into a folder made fresh at each start (0700) and mounted
 *   read-only at `/run/pi-dispatch/credentials`. Armed for the container's lifetime (`arm`), with no activity channel.
 *   RENEWAL. `makeCredentialRefresher`'s cadence: a check every minute, the resolver asked again 15 minutes before the
 *   delivered token runs out and every minute after a failure; a token two minutes from running out with nothing newer
 *   delivered calls `onExpired`, and the supervisor stops the resident (`credential-expired`).
 *   WITHDRAWAL. `forge: null` at the next `seq`, then every token handed to this container that has not run out is
 *   revoked with itself (`revokeInstallationToken`, best effort, the wait bounded), and only then does the supervisor
 *   stop the container. Each renewal and each withdrawal is a row of the resident audit file.
 *   FILE SECRETS. Resolved at each start through the deployment's resolver (the `default` profile, as a job's
 *   `run.secretFiles` with no profile names one), held to the job path's rule (`secretFileContentsAllowed`), written to
 *   `<residentsDir>/<name>/secret-files/` (0700, each file 0600) and mounted read-only at `/run/secrets`.
 *
 * Every runtime and network step is a seam: the resolver's spawn, the revocation's transport, the clock and the timers.
 * A log line names closed words and the resident, never a token, a reference or a path.
 */

import { spawn as nodeSpawn } from "node:child_process";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { WORKER_ONLY_SECRET_VARS } from "./config.mjs";
import { CREDENTIAL_CHECK_MS, CREDENTIAL_STOP_BEFORE_MS, CREDENTIALS_FILE, makeCredentialRefresher, writeCredentialDrop } from "./credential-refresh.mjs";
import { MINTED_TOKEN_VARS, RECEIVER_ONLY_VARS } from "./forges.mjs";
import { residentPaths } from "./residents.mjs";
import { secretFileContentsAllowed, writePrivateFile } from "./secret-files.mjs";
import { judgeRenewableAnswer } from "./secret-profiles.mjs";
import { realExecutable, runResolver } from "./secrets.mjs";

/** GitHub's revocation of an installation token, asked with the token itself: answers 204. */
export const GITHUB_TOKEN_REVOKE_URL = "https://api.github.com/installation/token";
/** The bound on one revocation request. */
export const RESIDENT_REVOKE_TIMEOUT_MS = 10_000;
/**
 * How long a withdrawal waits for its revocations before the container's stop goes on: short, so the self-fence still
 * has its container gone inside the lease (`RESIDENT_SELF_FENCE_MS`, one tick, this and the fence's grace stay under
 * `RESIDENT_LEASE_TTL_MS`, pinned by a test). A request still out then goes on, and its end is logged.
 */
export const RESIDENT_REVOKE_BOUND_MS = 2_000;
/** The most of a renewable resolver's answer read: one token of at most 4096 bytes and its expiry, as JSON. */
export const RENEWABLE_ANSWER_MAX_BYTES = 8 * 1024;
/** The most of a drop read back by a withdrawal that holds no session: the runner's own cap. */
const DROP_MAX_BYTES = 64 * 1024;
/**
 * pi-dispatch's own GitHub credentials beyond the forges' minted names: the App's id, installation, key and key path,
 * and the PAT variable's default name. None of them is ever a resident's, and none reaches a renewable resolver.
 */
export const OWN_GITHUB_VARS = Object.freeze(["GITHUB_APP_ID", "GITHUB_APP_INSTALLATION_ID", "GITHUB_APP_PRIVATE_KEY", "GITHUB_APP_PRIVATE_KEY_PATH", "GITHUB_PAT", "MERGE_APP_ID", "MERGE_APP_INSTALLATION_ID", "MERGE_APP_PRIVATE_KEY_PATH"]);

const codeOf = (err) => (typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(err.code) ? err.code : "error");

/**
 * The variable names of pi-dispatch's own forge credentials in `hostEnv`'s deployment, upper case: every forge's minted
 * token names (`MINTED_TOKEN_VARS`), the receiver-only token (`RECEIVER_ONLY_VARS`), the worker-only secrets
 * (`WORKER_ONLY_SECRET_VARS`), the GitHub App's settings and the PAT variable (`GITHUB_PAT_VAR` names another).
 */
export function ownForgeVariables(hostEnv = {}) {
	const patVar = typeof hostEnv.GITHUB_PAT_VAR === "string" && /^[A-Za-z_][A-Za-z0-9_]*$/.test(hostEnv.GITHUB_PAT_VAR) ? [hostEnv.GITHUB_PAT_VAR] : [];
	return new Set([...MINTED_TOKEN_VARS, ...RECEIVER_ONLY_VARS, ...WORKER_ONLY_SECRET_VARS, ...OWN_GITHUB_VARS, ...patVar].map((name) => name.toUpperCase()));
}

/**
 * The environment a renewable resolver runs with: the worker's own (it authenticates to whatever holds the operator's
 * App key, as a secret profile's resolver does), WITHOUT pi-dispatch's own forge credentials, compared without regard
 * to case. So the script cannot mint from pi-dispatch's App, or hand back its token, through the variables it inherits.
 */
export function renewableResolverEnv(hostEnv = {}) {
	const own = ownForgeVariables(hostEnv);
	return Object.fromEntries(Object.entries(hostEnv ?? {}).filter(([key]) => !own.has(key.toUpperCase())));
}

/** Whether `token` is the value of one of pi-dispatch's own forge credential variables in `hostEnv`. */
export function heldByWorker(token, hostEnv = {}) {
	const own = ownForgeVariables(hostEnv);
	return Object.entries(hostEnv ?? {}).some(([key, value]) => own.has(key.toUpperCase()) && typeof value === "string" && value.trim() !== "" && value.trim() === token);
}

/**
 * Revoke a GitHub App installation token with the token itself: `DELETE /installation/token`. `{ ok, status, why? }`,
 * never a throw: 204 is revoked, and 401 (GitHub no longer takes it: revoked already, or run out) leaves the token as
 * dead as a revocation would, so both are `ok`; the withdrawal's audit row tells them apart (`revoked` for 204 alone,
 * `rejected` for a 401). `fetchFn` is the transport, injected in every test: no test makes this call.
 */
export async function revokeInstallationToken(token, { fetchFn = globalThis.fetch, timeoutMs = RESIDENT_REVOKE_TIMEOUT_MS } = {}) {
	try {
		const response = await fetchFn(GITHUB_TOKEN_REVOKE_URL, {
			method: "DELETE",
			headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "pi-dispatch", "x-github-api-version": "2022-11-28" },
			signal: AbortSignal.timeout(timeoutMs),
		});
		try {
			await response.body?.cancel?.();
		} catch {
			// a body that cannot be cancelled has already ended
		}
		return { ok: response.status === 204 || response.status === 401, status: response.status };
	} catch (error) {
		return { ok: false, status: null, why: error?.name === "TimeoutError" ? "timeout" : "unreachable" };
	}
}

/**
 * A folder made fresh for this container, owner only (0700, whatever the umask), inside the resident's own 0700 folder:
 * anything a crashed one left is gone.
 */
function freshPrivateDir(fs, dir) {
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
	fs.mkdirSync(dir, { mode: 0o700 });
	fs.chmodSync(dir, 0o700);
}

/**
 * Write a writer's file secrets into `dir`, made fresh (0700), each file created exclusively at 0600 under its name: the
 * job path's rule for the contents (`secretFileContentsAllowed`), refused whole when one entry is outside it. Throws on a
 * failure, and leaves no partial folder.
 */
export function stageResidentSecretFiles(dir, contents, { fs = nodeFs } = {}) {
	if (!secretFileContentsAllowed(contents)) throw Object.assign(new Error("file secrets outside the rule"), { code: "EINVAL" });
	try {
		freshPrivateDir(fs, dir);
		for (const [name, value] of Object.entries(contents)) writePrivateFile(fs, join(dir, name), Buffer.from(value, "utf8"));
	} catch (error) {
		try {
			fs.rmSync(dir, { recursive: true, force: true });
		} catch {
			// the boot sweep removes it with the resident's other folders
		}
		throw error;
	}
	return dir;
}

/** A drop read back, `{ seq, token }` (`token` null for a withdrawn one), or null: no file, not a regular file, or out of shape. */
function readDrop(fs, dir) {
	const path = join(dir, CREDENTIALS_FILE);
	try {
		const st = fs.lstatSync(path);
		if (!st.isFile() || st.size > DROP_MAX_BYTES) return null;
		const value = JSON.parse(fs.readFileSync(path, "utf8"));
		if (value?.v !== 1 || !Number.isSafeInteger(value.seq) || value.seq < 1) return null;
		if (value.forge === null) return { seq: value.seq, token: null };
		return typeof value.forge?.token === "string" && /^[\x21-\x7e]{8,4096}$/.test(value.forge.token) ? { seq: value.seq, token: value.forge.token } : null;
	} catch {
		return null;
	}
}

/**
 * The writer side's seam for the supervisor. Arguments:
 *
 *   residentsDir      `PI_RESIDENTS_DIR`, where each resident's drop and file secrets folders are (`residentPaths`)
 *   profiles          `PI_RENEWABLE_PROFILES`, parsed: name -> resolver path
 *   resolveSecrets    the deployment's one secrets resolver (`makeSecretsResolver`), for the file secrets
 *   overlayProfiles   `() => profiles`, the settings overlay's secret profiles, as a job's resolve is handed them
 *   hostEnv           the worker's environment: the resolver's (less pi-dispatch's own forge credentials), and what a
 *                     token may not equal
 *   isOwnToken        `(token) => boolean`: whether this worker's own forge auth minted it (`expiryOf`, get-token.mjs)
 *   revoke            `(token) => { ok }`, the revocation's transport (`revokeInstallationToken`)
 *   audit             `makeResidentAudit`'s, for the renewal and withdrawal rows; `host` this worker's name
 *   spawnFn, timeoutMs, realExecutablePath, now, timers, checkMs, revokeBoundMs, fs, log  seams
 *
 * Returns `{ prepare, arm, withdraw, remove, held, secretValues }`:
 *   prepare(entry)    before the container: the token, the fresh drop folder and the file secrets. `{ token, names }` or
 *                     `{ refused }`, a closed word of `RESIDENT_REFUSAL_REASONS`; a refusal after the token was taken
 *                     withdraws it first.
 *   arm(name, { segment, generation, onExpired })  once the container runs: the renewals start.
 *   withdraw(name, { segment, generation })  the first step of every stop: `{ withdrawn, revoked }`, `revoked` true
 *                     only when GitHub revoked every live token (204). With no session in this process (a crashed
 *                     worker's container, found by the boot sweep), the drop on disk is withdrawn: its token revoked
 *                     when it holds one. Its audit row's reason is `revoked` (every token answered 204), `rejected`
 *                     (every one answered, one or more with 401: GitHub no longer took it, so nothing was revoked by
 *                     this call), `revoke-failed` (an answer that was neither, or none inside the bound) or
 *                     `token-unknown` (a drop on disk with no token written down).
 *   remove(name)      after the container stopped: its drop and file secrets folders go.
 *   held(name)        whether a token is held for it now.
 *   secretValues(name)  every token and file secret this process handed its container (issue #1162), for the pages.
 */
export function makeResidentCredentials({ residentsDir, profiles = {}, resolveSecrets = null, overlayProfiles = () => ({}), hostEnv = process.env, isOwnToken = () => false, revoke = (token) => revokeInstallationToken(token), audit = null, host, spawnFn = nodeSpawn, timeoutMs = 10_000, realExecutablePath = realExecutable, now = () => Date.now(), timers = { setInterval, clearInterval }, checkMs = CREDENTIAL_CHECK_MS, revokeBoundMs = RESIDENT_REVOKE_BOUND_MS, fs = nodeFs, log = () => {} }) {
	/** name -> the session of the container this process started for it. */
	const sessions = new Map();
	const say = (event, fields) => {
		try {
			log(event, fields);
		} catch {
			// a logger that throws never stops a withdrawal
		}
	};
	/** One audit row; a row that cannot be written is said, and never stops a renewal or a withdrawal. */
	const auditRow = (row) => {
		if (!audit) return;
		const fields = Object.fromEntries(Object.entries(row).filter(([, value]) => value !== null && value !== undefined));
		try {
			audit.append(fields);
		} catch (err) {
			say("resident_audit_unwritable", { name: row.name, event: row.event, code: codeOf(err) });
		}
	};
	const own = (token) => heldByWorker(token, hostEnv) || isOwnToken(token) === true;

	/** One answer of the entry's renewable resolver: `{ token, expiresAt }` or `{ refused, why }`. */
	const resolveToken = async (entry, { signal } = {}) => {
		const profile = entry.forge?.profile;
		const declared = typeof profile === "string" && Object.hasOwn(profiles, profile) ? profiles[profile] : undefined;
		if (typeof declared !== "string") return { refused: "forge-profile-unknown", why: "undeclared" };
		let path;
		try {
			path = realExecutablePath(declared);
		} catch {
			path = null;
		}
		if (!path) return { refused: "forge-profile-unknown", why: "not-executable" };
		const outcome = await runResolver(spawnFn, path, entry.name, { timeoutMs, hostEnv: renewableResolverEnv(hostEnv), signal, maxBytes: RENEWABLE_ANSWER_MAX_BYTES });
		if (outcome.failure === "infra") return { refused: "forge-resolver-unreachable", why: outcome.detail ?? "exit" };
		if (outcome.failure) return { refused: "forge-token-refused", why: outcome.detail === "exit" ? "denied" : (outcome.detail ?? "denied") };
		// More than the stop margin left, so a token the refresher would stop on at once is never taken.
		const judged = judgeRenewableAnswer(outcome.value, { now: now(), minLeftMs: CREDENTIAL_STOP_BEFORE_MS, isOwnToken: own });
		if (judged.refused) return { refused: "forge-token-refused", why: judged.refused };
		return judged;
	};

	/** The file secrets of `entry`, resolved now by the job's rule: `{ contents }` or `{ refused }` by the job's words. */
	const resolveFiles = async (entry) => {
		if (typeof resolveSecrets !== "function") return { refused: "secret-profile-unknown" };
		let resolved;
		try {
			resolved = await resolveSecrets({ secretFiles: entry.secretFiles }, { overlayProfiles: overlayProfiles() ?? {} });
		} catch {
			resolved = { unreachable: true };
		}
		if (resolved?.profileUnknown) return { refused: "secret-profile-unknown" };
		if (resolved?.ambiguous) return { refused: "secret-profile-ambiguous" };
		if (resolved?.reserved !== undefined) return { refused: "secret-name-reserved" };
		if (resolved?.unreachable) return { refused: "secret-resolver-unreachable" };
		if (resolved?.ok !== true || !secretFileContentsAllowed(resolved.secretFiles)) return { refused: "secret-unresolved" };
		return { contents: resolved.secretFiles };
	};

	/**
	 * Revoke `tokens` with themselves, side by side, as the audit row's word: `revoked` when every one answered 204 within
	 * `revokeBoundMs` (none left live also reads so), `rejected` when every one answered and one or more with 401,
	 * `revoke-failed` otherwise. A request still out after the bound goes on, and its end is logged.
	 */
	const revokeAll = async (name, tokens) => {
		if (tokens.length === 0) return "revoked";
		const work = Promise.all(
			tokens.map(async (token) => {
				let out;
				try {
					out = await revoke(token);
				} catch {
					out = { ok: false, why: "error" };
				}
				if (out?.ok !== true) say("resident_token_revoke_failed", { resident: name, status: Number.isSafeInteger(out?.status) ? out.status : null, why: typeof out?.why === "string" ? out.why : null });
				return out?.ok !== true ? "revoke-failed" : out.status === 204 ? "revoked" : "rejected";
			}),
		).then((words) => (words.includes("revoke-failed") ? "revoke-failed" : words.includes("rejected") ? "rejected" : "revoked"));
		let timer;
		const bounded = await Promise.race([work, new Promise((resolve) => (timer = setTimeout(() => resolve(null), revokeBoundMs)))]).finally(() => clearTimeout(timer));
		if (bounded !== null) return bounded;
		say("resident_token_revoke_pending", { resident: name });
		void work.then((word) => say(word === "revoke-failed" ? "resident_token_revoke_failed" : "resident_token_revoked", { resident: name, late: true }));
		return "revoke-failed";
	};

	/** `forge: null` at `seq` in `dir`; false when it could not be written (the stop still follows, and the revocation). */
	const writeWithdrawal = (name, dir, seq) => {
		try {
			writeCredentialDrop(dir, { v: 1, seq, forge: null, subscriptions: [] }, { fs });
			return true;
		} catch (err) {
			say("resident_withdrawal_unwritten", { resident: name, code: codeOf(err) });
			return false;
		}
	};

	async function withdraw(name, { segment = null, generation = null } = {}) {
		const session = sessions.get(name);
		if (session !== undefined) {
			if (session.withdrawn) return { withdrawn: false, revoked: null };
			session.withdrawn = true;
			// The renewals end first, so no renewal can publish a token after the withdrawal.
			session.refresher?.stop();
			writeWithdrawal(name, session.dir, (session.refresher?.state?.seq ?? 0) + 1);
			// Issue #1218: a model session's leases are a subscription's, never a forge token: nothing is revoked (no
			// installation token to revoke, and a lease runs out on its own within 30 minutes).
			if (session.model === true) return { withdrawn: true, revoked: null };
			const t = now();
			const live = [...session.tokens].filter(([, expiresAt]) => expiresAt > t).map(([token]) => token);
			const word = await revokeAll(name, live);
			auditRow({ event: "withdrawal", name, by: host, reason: word, segment: segment ?? session.segment, generation: generation ?? session.generation });
			return { withdrawn: true, revoked: word === "revoked" };
		}
		// No container of this process holds it: what a crashed worker's container was handed is on disk, if anything.
		let dir;
		try {
			dir = residentPaths(residentsDir, name).credentials;
		} catch {
			return { withdrawn: false, revoked: null };
		}
		let isDir = false;
		try {
			isDir = fs.lstatSync(dir).isDirectory();
		} catch {
			isDir = false;
		}
		if (!isDir) return { withdrawn: false, revoked: null };
		const drop = readDrop(fs, dir);
		if (drop !== null && drop.token === null) return { withdrawn: false, revoked: null };
		writeWithdrawal(name, dir, (drop?.seq ?? 0) + 1);
		// The token it started with was never written to disk, and runs out within the hour; a renewed one is revoked.
		const word = drop === null ? "token-unknown" : await revokeAll(name, [drop.token]);
		auditRow({ event: "withdrawal", name, by: host, reason: word, segment, generation });
		return { withdrawn: true, revoked: word === "token-unknown" ? null : word === "revoked" };
	}

	function remove(name) {
		const session = sessions.get(name);
		session?.refresher?.stop();
		sessions.delete(name);
		let paths;
		try {
			paths = residentPaths(residentsDir, name);
		} catch {
			return;
		}
		for (const dir of [paths.credentials, paths.secretFiles]) {
			try {
				fs.rmSync(dir, { recursive: true, force: true });
			} catch (err) {
				say("resident_credentials_unremoved", { resident: name, code: codeOf(err) });
			}
		}
	}

	async function prepare(entry) {
		if (entry?.side !== "writer" || !entry.forge) return { refused: "credentials-not-built" };
		// A session an earlier start left (a start given up without its withdrawal) is withdrawn before a new token.
		if (sessions.has(entry.name)) {
			await withdraw(entry.name);
			remove(entry.name);
		}
		const paths = residentPaths(residentsDir, entry.name);
		const got = await resolveToken(entry);
		if (got.refused) {
			say("resident_forge_refused", { resident: entry.name, reason: got.refused, why: got.why });
			return { refused: got.refused };
		}
		const session = { entry, dir: paths.credentials, tokens: new Map([[got.token, got.expiresAt]]), fileValues: [], expiresAt: got.expiresAt, refresher: null, withdrawn: false, segment: null, generation: null };
		sessions.set(entry.name, session);
		const giveUp = async (reason) => {
			await withdraw(entry.name);
			remove(entry.name);
			return { refused: reason };
		};
		try {
			freshPrivateDir(fs, paths.credentials);
		} catch (err) {
			say("resident_credentials_unwritable", { resident: entry.name, code: codeOf(err) });
			return giveUp("residents-dir-unwritable");
		}
		const granted = entry.secretFiles && Object.keys(entry.secretFiles).length > 0;
		if (granted) {
			const files = await resolveFiles(entry);
			if (files.refused) return giveUp(files.refused);
			try {
				stageResidentSecretFiles(paths.secretFiles, files.contents, { fs });
				session.fileValues = Object.values(files.contents).filter((value) => typeof value === "string");
			} catch (err) {
				say("resident_secret_files_unwritable", { resident: entry.name, code: codeOf(err) });
				return giveUp("residents-dir-unwritable");
			}
		} else {
			try {
				fs.rmSync(paths.secretFiles, { recursive: true, force: true });
			} catch {
				// an older folder left there is never mounted: only a writer granted file secrets gets the mount
			}
		}
		return { token: got.token, names: [entry.forge.profile] };
	}

	/**
	 * Issue #1218: a model-side resident on a ChatGPT or Claude subscription: a fresh private drop folder for its leased
	 * snapshots, which the runner reads renewed values from (`armModel`), the job path's credential drop. Nothing to
	 * withdraw at a stop: a lease runs out on its own (30 minutes at most) and the connection's store is the host's.
	 * `{ dir }` or `{ refused }`.
	 */
	function prepareModel(entry, { snapshots = [] } = {}) {
		if (entry?.side !== "model" || !Array.isArray(snapshots) || snapshots.length === 0) return { refused: "credentials-not-built" };
		if (sessions.has(entry.name)) remove(entry.name);
		const paths = residentPaths(residentsDir, entry.name);
		try {
			freshPrivateDir(fs, paths.credentials);
		} catch (err) {
			say("resident_credentials_unwritable", { resident: entry.name, code: codeOf(err) });
			return { refused: "residents-dir-unwritable" };
		}
		const tokens = new Map();
		for (const snapshot of snapshots) for (const value of Object.values(snapshot?.env ?? {})) if (typeof value === "string" && value !== "") tokens.set(value, snapshot.deadlineAt ?? null);
		sessions.set(entry.name, { entry, dir: paths.credentials, tokens, fileValues: [], expiresAt: null, refresher: null, withdrawn: false, segment: null, generation: null, model: true, snapshots });
		return { dir: paths.credentials };
	}

	/**
	 * Issue #1218: a model-side session's renewals, for its container's life: each leased snapshot extended before its
	 * deadline (`extend`, the subscription runtime's), kept in step when a job on the same connection rotates the refresh
	 * token (`current`, `watch`), and a renewal that cannot be made before the last delivered deadline stops the resident
	 * (`credential-expired`), the job path's refresher with no forge token.
	 */
	function armModel(name, { segment = null, generation = null, extend, current = null, watch = null, onExpired = () => {} } = {}) {
		const session = sessions.get(name);
		if (session === undefined || session.model !== true || session.refresher !== null) return false;
		session.segment = segment;
		session.generation = generation;
		session.refresher = makeCredentialRefresher({
			dir: session.dir,
			subscriptions: session.snapshots,
			extend,
			current,
			watch,
			now,
			timers,
			checkMs,
			log: (event, fields) => say(event, { resident: name, ...fields }),
			// Each renewed token joins the values cleaned out of what the resident writes, before it is published.
			onCredentials: (drop) => {
				for (const row of Array.isArray(drop?.subscriptions) ? drop.subscriptions : []) if (typeof row?.token === "string" && row.token !== "") session.tokens.set(row.token, row.deadlineAt ?? null);
			},
			write: (payload) => {
				writeCredentialDrop(session.dir, payload, { fs });
				auditRow({ event: "renewal", name, by: host, segment: session.segment, generation: session.generation });
			},
			onExpired: () => {
				try {
					onExpired("credential-expired");
				} catch {
					// the supervisor reads the expiry on its next tick either way
				}
			},
		});
		session.refresher.start();
		return true;
	}

	function arm(name, { segment = null, generation = null, onExpired = () => {} } = {}) {
		const session = sessions.get(name);
		if (session === undefined || session.withdrawn || session.refresher !== null) return false;
		session.segment = segment;
		session.generation = generation;
		const { entry } = session;
		session.refresher = makeCredentialRefresher({
			dir: session.dir,
			forge: {
				expiresAt: session.expiresAt,
				mint: async ({ signal } = {}) => {
					const got = await resolveToken(entry, { signal });
					if (got.refused) {
						say("resident_forge_refused", { resident: name, reason: got.refused, why: got.why });
						throw new Error(got.refused);
					}
					const t = now();
					for (const [token, expiresAt] of session.tokens) if (expiresAt <= t) session.tokens.delete(token);
					session.tokens.set(got.token, got.expiresAt);
					// A token that came back after the withdrawal is never published, and is revoked at once.
					if (session.withdrawn) {
						void revokeAll(name, [got.token]);
						throw new Error("withdrawn");
					}
					return got;
				},
			},
			now,
			timers,
			checkMs,
			log: (event, fields) => say(event, { resident: name, ...fields }),
			write: (payload) => {
				writeCredentialDrop(session.dir, payload, { fs });
				auditRow({ event: "renewal", name, by: host, segment: session.segment, generation: session.generation });
			},
			onExpired: () => {
				try {
					onExpired("credential-expired");
				} catch {
					// the supervisor reads the expiry on its next tick either way
				}
			},
		});
		session.refresher.start();
		return true;
	}

	return {
		prepare,
		arm,
		prepareModel,
		armModel,
		withdraw,
		remove,
		held: (name) => sessions.has(name) && sessions.get(name).withdrawn === false,
		/**
		 * Issue #1162: the secret values this process handed `name`'s container that may still work: each token of its
		 * session not yet run out (a withdrawn one included, since its code may have written it down) and the contents of
		 * its file secrets, for cleaning what the resident writes into `/pages`. [] once its session is removed, or with none.
		 */
		secretValues(name) {
			const session = sessions.get(name);
			return session === undefined ? [] : [...session.tokens.keys(), ...session.fileValues];
		},
	};
}
