/**
 * The model relay's two folders (issue #1311, `INT-MODEL-RELAY`): grants, which the worker writes and the relay only reads, and
 * counts, which the relay writes and the worker only reads.
 *
 * A grant is one file named after the sha256 of a job's token, so neither the name nor the file holds the token. It does hold the
 * provider's key, as `bundle-env.json` holds a bundle's values: mode 0600 in a 0700 folder, gone when the attempt ends or its sandbox
 * waits. The relay reads it at every call, so what the worker removes is refused from the next call on. Every write is a new file
 * renamed into place, so nobody reads half of one.
 */

import * as nodeFs from "node:fs";
import { constants } from "node:fs";
import { join } from "node:path";
import { MODEL_RELAY_DIR, MODEL_RELAY_VERSION, modelRelayPort, modelRelaySetting, RELAY_COUNTS_DIR, RELAY_GRANTS_DIR, RELAY_GRANT_NAME_RE, RELAY_ID_RE, newRelayId, newRelayToken, parseRelayCounts, parseRelayGrant, relayTokenDigest } from "./model-relay-contract.mjs";
import { ownerOfThisProcess, secretFileProcessIdentity } from "./secret-files.mjs";

export const RELAY_GRANT_MAX_BYTES = 256 * 1024;
/** Room for every answer the counts keep (`RELAY_REPLIES_KEPT`), at under 48 bytes each. */
export const RELAY_COUNTS_MAX_BYTES = 256 * 1024;

export function relayFolders(cwd) {
	const root = join(cwd, MODEL_RELAY_DIR);
	return { root, grants: join(root, RELAY_GRANTS_DIR), counts: join(root, RELAY_COUNTS_DIR) };
}

/**
 * The relay's folder where a job's key can be in it, for the check that no job's folder holds it. A machine whose relay was taken away keeps
 * the folder and writes no key there any more, so once the last job that used it has ended the folder is one like another.
 */
export function heldRelayFolder(cwd, { setting = "auto", fs = nodeFs } = {}) {
	const folders = relayFolders(cwd);
	if (setting === "off" || !fs.existsSync(folders.grants)) return null;
	return setting !== "auto" || relayInstalled(cwd, { fs }) || relayGrantCount(folders, { fs }) > 0 ? folders.root : null;
}

/** Make the folders, owner-only. A folder that is there keeps its contents and gets its mode back; a link in its place is refused. */
export function makeRelayFolders(cwd, { fs = nodeFs } = {}) {
	const folders = relayFolders(cwd);
	for (const dir of [folders.root, folders.grants, folders.counts]) {
		fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
		if (!fs.lstatSync(dir).isDirectory()) throw new Error(`${dir} is not a folder of its own`);
		fs.chmodSync(dir, 0o700);
	}
	return folders;
}

const PLACE_FILE = "place.json";
/**
 * A random name for this folder, made by whoever asks first: a relay says it, and a worker compares. So a relay that was started in
 * another deployment's folder, and would know none of this one's grants, is told apart before a job counts on it.
 */
export function relayPlace(folders, { fs = nodeFs } = {}) {
	const path = join(folders.counts, PLACE_FILE);
	const read = () => {
		try {
			const { place } = JSON.parse(readSmall(path, 1_024, fs) ?? "null") ?? {};
			return typeof place === "string" && RELAY_ID_RE.test(place) ? place : null;
		} catch {
			return null;
		}
	};
	const there = read();
	if (there !== null) return there;
	try {
		writeWhole(folders.counts, PLACE_FILE, { version: 1, place: newRelayId() }, fs);
	} catch {
		// Told apart below: a folder nobody can write in has no name.
	}
	return read();
}

/** A regular file's text, never through a link and never past `max`. Null where it is not there or is not such a file. */
function readSmall(path, max, fs) {
	let fd;
	try {
		fd = fs.openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
	} catch {
		return null;
	}
	try {
		const stat = fs.fstatSync(fd);
		return stat.isFile() && stat.size <= max ? fs.readFileSync(fd, "utf8") : null;
	} catch {
		return null;
	} finally {
		fs.closeSync(fd);
	}
}

function writeWhole(dir, name, value, fs) {
	const tmp = join(dir, `.${name}.${process.pid}.tmp`);
	fs.rmSync(tmp, { force: true });
	fs.writeFileSync(tmp, `${JSON.stringify(value)}\n`, { mode: 0o600, flag: "wx" });
	fs.renameSync(tmp, join(dir, name));
}

/**
 * Write one attempt's grant and give back its token. `id` names the counts and stays the same when the token changes (after a wait),
 * so an attempt has one set of counts. Throws where the grant is not one the relay would take, before anything is written.
 */
export function writeRelayGrant(folders, { id, job, attempt = 0, expiresAt, capMicros = null, providers }, { fs = nodeFs, token = newRelayToken(), owner = ownerOfThisProcess() } = {}) {
	const grant = { version: MODEL_RELAY_VERSION, id, job, attempt, expiresAt, capMicros, providers, owner: { pid: owner.pid, start: owner.start ?? null } };
	if (parseRelayGrant(JSON.stringify(grant)) === null) throw new Error("a model relay grant that the relay would refuse");
	writeWhole(folders.grants, `${relayTokenDigest(token)}.json`, grant, fs);
	return token;
}

/** How many tokens are out: the jobs that use the relay now. */
export function relayGrantCount(folders, { fs = nodeFs } = {}) {
	try {
		return fs.readdirSync(folders.grants).filter((name) => name.endsWith(".json") && RELAY_GRANT_NAME_RE.test(name.slice(0, -5))).length;
	} catch {
		return 0;
	}
}

/** The grant a token opens, or null. */
export function readRelayGrant(folders, token, { fs = nodeFs } = {}) {
	const text = readSmall(join(folders.grants, `${relayTokenDigest(token)}.json`), RELAY_GRANT_MAX_BYTES, fs);
	return text === null ? null : parseRelayGrant(text);
}

/** Withdraw a token. Throws where the file is there and cannot be removed: the caller must know that a token still works. */
export function removeRelayGrant(folders, token, { fs = nodeFs } = {}) {
	fs.rmSync(join(folders.grants, `${relayTokenDigest(token)}.json`), { force: true });
}

export function writeRelayCounts(folders, counts, { fs = nodeFs } = {}) {
	writeWhole(folders.counts, `${counts.id}.json`, counts, fs);
}
export function readRelayCounts(folders, id, { fs = nodeFs } = {}) {
	if (!RELAY_ID_RE.test(id)) return null;
	const text = readSmall(join(folders.counts, `${id}.json`), RELAY_COUNTS_MAX_BYTES, fs);
	const counts = text === null ? null : parseRelayCounts(text);
	return counts?.id === id ? counts : null;
}
export function removeRelayCounts(folders, id, { fs = nodeFs } = {}) {
	if (RELAY_ID_RE.test(id)) fs.rmSync(join(folders.counts, `${id}.json`), { force: true });
}

/** How many jobs hold a token for the relay now. Their files' names are enough: no grant is opened. */
export function openRelayGrants(cwd, { fs = nodeFs } = {}) {
	try {
		return fs.readdirSync(relayFolders(cwd).grants).filter((name) => name.endsWith(".json") && RELAY_GRANT_NAME_RE.test(name.slice(0, -5))).length;
	} catch {
		return 0;
	}
}

/** Counts hold no secret. One this old belongs to no attempt: a sandbox waits a day at most. */
const RELAY_COUNTS_KEPT_MS = 48 * 60 * 60_000;

/**
 * Clear what a worker that died left: its grants hold a provider's key. A grant whose writer still runs stays, since two workers may
 * share a folder; a process number that was given out again is not that writer (`secretFileProcessIdentity`). One past its end goes
 * whoever wrote it, and so do a write's leftovers. Gives back how many grants went, and never throws: one that could not go is said in `failed`.
 */
export function sweepRelayFiles(folders, { identity = secretFileProcessIdentity, now = Date.now(), fs = nodeFs } = {}) {
	const out = { removed: 0, failed: 0 };
	const known = new Map();
	const writerRuns = (owner) => {
		if (!known.has(owner.pid)) known.set(owner.pid, identity(owner.pid));
		const live = known.get(owner.pid);
		return live.alive !== false && !(owner.start !== null && typeof live.start === "string" && live.start !== owner.start);
	};
	const each = (dir, goes) => {
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch {
			return;
		}
		for (const name of names) {
			const path = join(dir, name);
			try {
				const what = goes(name, path);
				if (what === null) continue;
				fs.rmSync(path, { force: true });
				if (what === "grant") out.removed += 1;
			} catch {
				out.failed += 1;
			}
		}
	};
	const old = (path, ms) => now - fs.lstatSync(path).mtimeMs > ms;
	// Another worker may be between a write and its rename this very moment.
	const leftover = (name, path) => name.startsWith(".") && name.endsWith(".tmp") && old(path, 60_000);
	each(folders.grants, (name, path) => {
		if (leftover(name, path)) return "write";
		if (!name.endsWith(".json") || !RELAY_GRANT_NAME_RE.test(name.slice(0, -5))) return null;
		const text = readSmall(path, RELAY_GRANT_MAX_BYTES, fs);
		const grant = text === null ? null : parseRelayGrant(text);
		return grant !== null && grant.expiresAt > now && writerRuns(grant.owner) ? null : "grant";
	});
	each(folders.counts, (name, path) => (leftover(name, path) || (name.endsWith(".json") && RELAY_ID_RE.test(name.slice(0, -5)) && old(path, RELAY_COUNTS_KEPT_MS)) ? "counts" : null));
	return out;
}

const INSTALLED_FILE = "installed.json";
/** Whether `service install --relay` set the relay up for this folder, and `uninstall` has not taken it away since. */
export function relayInstalled(cwd, { fs = nodeFs } = {}) {
	return fs.existsSync(join(relayFolders(cwd).root, INSTALLED_FILE));
}
export function setRelayInstalled(cwd, installed, { fs = nodeFs } = {}) {
	const path = join(relayFolders(cwd).root, INSTALLED_FILE);
	if (!installed) return fs.rmSync(path, { force: true });
	makeRelayFolders(cwd, { fs });
	fs.writeFileSync(path, `${JSON.stringify({ version: 1 })}\n`, { mode: 0o600 });
}

/** The settings the proxy's rule is made of, as the worker reads them. */
export const RELAY_RULE_ENV_KEYS = Object.freeze(["PI_MODEL_RELAY", "PI_MODEL_RELAY_PORT"]);
/**
 * The port the egress proxy opens on this host for the relay, or null for none. Open only where a relay is meant to be: this machine
 * says `count` or `enforce`, or the relay was installed here. A rule on every machine would open a port of the host to every
 * job, whatever listens there. Throws on a setting the worker would not start on.
 */
export function relayRulePort(cwd, env, { fs = nodeFs } = {}) {
	const setting = modelRelaySetting(env.PI_MODEL_RELAY);
	const port = modelRelayPort(env.PI_MODEL_RELAY_PORT);
	return setting !== "off" && (setting !== "auto" || relayInstalled(cwd, { fs })) ? port : null;
}

const PROVEN_FILE = "proven.json";
/** Whether a job of this machine has reached the relay before: from then on it is due, and a job waits for it. */
export function relayProven(cwd, { fs = nodeFs } = {}) {
	return fs.existsSync(join(relayFolders(cwd).root, PROVEN_FILE));
}
export function setRelayProven(cwd, proven, { fs = nodeFs, now = () => Date.now() } = {}) {
	const path = join(relayFolders(cwd).root, PROVEN_FILE);
	if (!proven) return fs.rmSync(path, { force: true });
	makeRelayFolders(cwd, { fs });
	fs.writeFileSync(path, `${JSON.stringify({ version: 1, at: new Date(now()).toISOString() })}\n`, { mode: 0o600 });
}

const AGREEMENT_FILE = "agreement.json";
const NO_AGREEMENT = Object.freeze({ runs: 0, enforceSince: null, off: null });
/**
 * How the relay's counts have compared with the meters' on this machine: `runs` in a row that agreed, `enforceSince` the time it moved
 * on to `enforce` (`auto`), and `off` the last run where the two did not agree. A file that cannot be read has agreed on nothing yet.
 */
export function relayAgreement(cwd, { fs = nodeFs } = {}) {
	try {
		const { version, runs, enforceSince, off } = JSON.parse(fs.readFileSync(join(relayFolders(cwd).root, AGREEMENT_FILE), "utf8"));
		if (version !== 1 || !Number.isSafeInteger(runs) || runs < 0) return { ...NO_AGREEMENT };
		return { runs, enforceSince: typeof enforceSince === "string" ? enforceSince : null, off: off !== null && typeof off === "object" ? off : null };
	} catch {
		return { ...NO_AGREEMENT };
	}
}
/** One run's answer (`relayAgrees`) added. True the once that this machine moves on. A run that disagrees starts the count again. */
export function noteRelayAgreement(cwd, { agrees, relay, wanted, at }, { fs = nodeFs } = {}) {
	if (agrees === null) return false;
	const before = relayAgreement(cwd, { fs });
	const runs = agrees ? before.runs + 1 : 0;
	const moves = before.enforceSince === null && runs >= wanted;
	const next = { version: 1, runs, enforceSince: before.enforceSince ?? (moves ? at : null), off: agrees ? before.off : { at, calls: relay.calls, meterCalls: relay.meterCalls, costMicros: relay.costMicros, meterMicros: relay.meterMicros } };
	const path = join(makeRelayFolders(cwd, { fs }).root, AGREEMENT_FILE);
	fs.writeFileSync(`${path}.next`, `${JSON.stringify(next)}\n`, { mode: 0o600 });
	fs.renameSync(`${path}.next`, path);
	return moves;
}
