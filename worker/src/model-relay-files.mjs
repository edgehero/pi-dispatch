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
import { MODEL_RELAY_DIR, MODEL_RELAY_VERSION, RELAY_COUNTS_DIR, RELAY_GRANTS_DIR, RELAY_GRANT_NAME_RE, RELAY_ID_RE, newRelayToken, parseRelayCounts, parseRelayGrant, relayTokenDigest } from "./model-relay-contract.mjs";

export const RELAY_GRANT_MAX_BYTES = 256 * 1024;
export const RELAY_COUNTS_MAX_BYTES = 16 * 1024;

export function relayFolders(cwd) {
	const root = join(cwd, MODEL_RELAY_DIR);
	return { root, grants: join(root, RELAY_GRANTS_DIR), counts: join(root, RELAY_COUNTS_DIR) };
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
export function writeRelayGrant(folders, { id, job, attempt = 0, expiresAt, capMicros = null, providers }, { fs = nodeFs, token = newRelayToken() } = {}) {
	const grant = { version: MODEL_RELAY_VERSION, id, job, attempt, expiresAt, capMicros, providers };
	if (parseRelayGrant(JSON.stringify(grant)) === null) throw new Error("a model relay grant that the relay would refuse");
	writeWhole(folders.grants, `${relayTokenDigest(token)}.json`, grant, fs);
	return token;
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

/**
 * Clear what no running attempt holds. The worker does it at its start, with `keep` the ids of attempts it goes on with: a worker
 * that died left grants with a key in them. A grant past its end goes whoever holds it, and so do a write's leftovers. Gives back
 * how many grants went, and never throws: one that could not go is said in `failed`.
 */
export function sweepRelayFiles(folders, { keep = new Set(), now = Date.now(), fs = nodeFs } = {}) {
	const out = { removed: 0, failed: 0 };
	const each = (dir, judge) => {
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch {
			return;
		}
		for (const name of names) {
			const grant = judge(name);
			if (grant === null) continue;
			try {
				fs.rmSync(join(dir, name), { force: true });
				if (grant) out.removed += 1;
			} catch {
				out.failed += 1;
			}
		}
	};
	each(folders.grants, (name) => {
		if (name.startsWith(".") && name.endsWith(".tmp")) return false;
		if (!name.endsWith(".json") || !RELAY_GRANT_NAME_RE.test(name.slice(0, -5))) return null;
		const text = readSmall(join(folders.grants, name), RELAY_GRANT_MAX_BYTES, fs);
		const grant = text === null ? null : parseRelayGrant(text);
		return grant !== null && keep.has(grant.id) && grant.expiresAt > now ? null : true;
	});
	each(folders.counts, (name) => {
		if (name.startsWith(".") && name.endsWith(".tmp")) return false;
		return name.endsWith(".json") && RELAY_ID_RE.test(name.slice(0, -5)) && !keep.has(name.slice(0, -5)) ? false : null;
	});
	return out;
}
