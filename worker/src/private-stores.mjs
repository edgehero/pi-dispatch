/**
 * The private stores that stand on this machine now, for a shell in a kept folder (issue #1843): `storeInFolder`'s own list (`private-store-boundary.mjs`), read from a deployment's settings without the worker.
 * A job's list also holds a store that is about to come, since a sign-in may be made while it runs. A shell has no need of that: who signs in looks for an open one first.
 */
import * as realFs from "node:fs";
import { dirname, resolve } from "node:path";
import { agentAuthDir, makeAgentAuth } from "./agent-auth.mjs";
import { heldRelayFolder } from "./model-relay-files.mjs";
import { heldPrivateStore, mcpAuthStoreDir } from "./private-store-boundary.mjs";
import { settingsFilePath } from "./config.mjs";
import { deploymentServiceEnv } from "./service-env.mjs";

/** What says where they are. A shell is opened by a program that is not the service, so these come from the deployment's `.env`, as its service reads it. */
export const PRIVATE_STORE_KEYS = Object.freeze(["PI_AUTH_STORE_DIR", "PI_SETTINGS_FILE", "PI_MODEL_RELAY"]);

export function standingStores({ authStoreDir = null, settingsFile, modelRelay = null }, { cwd = process.cwd() } = {}) {
	const at = { authStoreDir, settingsFile };
	return {
		authStoreDir: heldPrivateStore(authStoreDir ?? resolve(dirname(settingsFile), "subscription-auth")),
		mcpAuthStore: () => heldPrivateStore(mcpAuthStoreDir(at)),
		agentAuthStore: () => { const dir = agentAuthDir(at); makeAgentAuth({ dir }).leave(); return heldPrivateStore(dir); },
		modelRelayFolder: () => heldRelayFolder(cwd, modelRelay?.setting === undefined ? {} : { setting: modelRelay.setting }),
	};
}

/** Stands for stores whose place nobody can tell: each look says why. `openSandbox` still opens a clone, which stands in the kept run's own folder. */
export const unknownStores = (why) => ({ agentAuthStore: () => { throw Object.assign(new Error(why), { unknownStores: true }); } });
/** Why a line of a deployment's `.env` leaves that open. */
export const unreadStoreLine = (key) => `the ${key} line of this deployment's .env can't be read the way its service reads it`;

/**
 * The same for the deployment in `dir`, asked from a program of its own such as pi's panel: by its `.env` alone, and by `env` and `settingsFile` only where it has none. What another environment says of it
 * may be old, and the service never sees it.
 */
export function deploymentStores(dir, { env = {}, settingsFile = null, home, read = deploymentServiceEnv } = {}) {
	const got = read({ dir, env: {}, keys: PRIVATE_STORE_KEYS, fs: realFs }), key = got.unread?.[0]?.key ?? got.hazardSkipped?.[0];
	if (got.unreadable || got.untrusted) return unknownStores(`this deployment's .env ${got.untrusted ?? "can't be read"}`);
	if (key !== undefined) return unknownStores(unreadStoreLine(key));
	if (got.shellRunsLine) return unknownStores(`line ${got.shellRunsLine} of this deployment's .env is one that its service's shell runs`);
	const said = got.absent ? { ...env, PI_SETTINGS_FILE: env.PI_SETTINGS_FILE || settingsFile } : got.env, at = (path) => resolve(dir, path);
	// Where it names no settings file they are beside the service's own default, below this account's home.
	return standingStores({ authStoreDir: said.PI_AUTH_STORE_DIR ? at(said.PI_AUTH_STORE_DIR) : null, settingsFile: at(settingsFilePath(said, home)), modelRelay: said.PI_MODEL_RELAY ? { setting: said.PI_MODEL_RELAY } : null }, { cwd: dir });
}
