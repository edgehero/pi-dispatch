import * as realFs from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { isDeterminateFsCode } from "./transient.mjs";

export const LOCAL_FOLDER_HOLDS_SUBSCRIPTION_AUTH = "local-folder-holds-subscription-auth";

/** A job's folder that holds this host's sign-ins to MCP servers (issue #1264, `mcp-auth.mjs`). */
export const LOCAL_FOLDER_HOLDS_MCP_SIGN_INS = "local-folder-holds-mcp-sign-ins";
/** A job's folder that holds the grants of this host's model relay, and so the keys of every job that runs (issue #1311). */
export const LOCAL_FOLDER_HOLDS_MODEL_KEYS = "local-folder-holds-model-keys";
export const LOCAL_FOLDER_HOLDS_SCRIPTS = "local-folder-holds-scripts";

/**
 * Where those sign-ins are kept: beside the subscription store where that one has a place of its own, else beside the
 * settings file.
 */
export function mcpAuthStoreDir({ authStoreDir = null, settingsFile }) {
	return resolve(dirname(authStoreDir ?? settingsFile), "mcp-auth");
}

/**
 * That folder where it exists, or where one is about to: `asked()` says whether mcp.json gives this host a sign-in, since a
 * person may sign in while a job runs. Null otherwise: a host that keeps none has nothing a job's folder could expose, so a
 * job whose folder is above it (a home folder) goes on running as before.
 */
export function heldMcpAuthStore(dir, { fs = realFs, asked = () => false } = {}) {
	if (asked() === true) return dir;
	try { fs.lstatSync(dir); return dir; } catch (error) { return ["ENOENT", "ENOTDIR"].includes(error?.code) ? null : dir; }
}

export function insideDirectory(base, path) {
	const rel = relative(resolve(base), resolve(path));
	return rel === "" || rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function boundaryError(error) {
	return Object.assign(new Error("the private subscription store boundary could not be read"), {
		code: isDeterminateFsCode(error?.code) ? error.code : "EIO",
		transient: !isDeterminateFsCode(error?.code),
	});
}

/** Resolve existing parents even before login creates the store. A dangling symlink still has a target. */
export function canonicalFuturePath(path, { fs = realFs } = {}) {
	let cursor = resolve(path);
	let pending = [];
	let links = 0;
	for (;;) {
		try {
			return resolve((fs.realpathSync?.native ?? fs.realpathSync)(cursor), ...pending);
		} catch (error) {
			if (!["ENOENT", "ENOTDIR"].includes(error?.code)) throw boundaryError(error);
		}
		try {
			if (fs.lstatSync(cursor).isSymbolicLink()) {
				if (++links > 40) throw Object.assign(new Error(), { code: "ELOOP" });
				cursor = resolve(dirname(cursor), fs.readlinkSync(cursor), ...pending);
				pending = [];
				continue;
			}
		} catch (error) {
			if (!["ENOENT", "ENOTDIR"].includes(error?.code)) throw boundaryError(error);
		}
		const parent = dirname(cursor);
		if (parent === cursor) throw boundaryError({ code: "ENOENT" });
		pending.unshift(basename(cursor));
		cursor = parent;
	}
}

function identityAt(path, fs) {
	try {
		const stat = fs.statSync(path, { bigint: true });
		return `${stat.dev}:${stat.ino}`;
	} catch (error) {
		if (["ENOENT", "ENOTDIR"].includes(error?.code)) return null;
		throw boundaryError(error);
	}
}

/** Whether a job in `folder` could write in one of the folders this machine runs scripts from, or lies in one (issue #1362). */
export const scriptsExposed = (folder, scriptRoots, { fs = realFs, resolvedFolder = null } = {}) => scriptRoots.some((root) => privateStoreExposed(folder, root, { fs, resolvedFolder }) || privateStoreExposed(root, resolvedFolder ?? canonicalFuturePath(folder, { fs }), { fs }));

/** Host-only mount check, repeated at preparation against the exact resolved /workspace source. */
export function privateStoreExposed(folder, storeDir, { fs = realFs, resolvedFolder = null } = {}) {
	if (!storeDir || typeof folder !== "string" || folder.length === 0) return false;
	const mount = resolvedFolder ?? canonicalFuturePath(folder, { fs });
	const store = canonicalFuturePath(storeDir, { fs });
	if (insideDirectory(mount, store)) return true;
	// Directory identity also catches case aliases, firmlinks and bind aliases whose realpath spellings differ.
	const mountedId = identityAt(mount, fs);
	if (mountedId === null) return false;
	for (let ancestor = store;; ancestor = dirname(ancestor)) {
		if (identityAt(ancestor, fs) === mountedId) return true;
		if (dirname(ancestor) === ancestor) return false;
	}
}
