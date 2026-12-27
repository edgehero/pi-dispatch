/**
 * `host-logins.mjs` put together from a host's own configuration (issue #1605), the same for its worker and for `pi-dispatch auth`
 * on that machine: which file, which reviewed packages are staged, what names a login, and what the other machines say of theirs.
 */
import { dirname, join } from "node:path";
import { verifyCommunityAuthAdapter, communityPackageDigest } from "./community-auth-adapters.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-metadata.mjs";
import { loginToken, parseCaps } from "./capabilities.mjs";
import { makeLoginOperations } from "./host-logins.mjs";
import { makeOverExtra } from "./login-over.mjs";
import { makeLoginUses, otherMachines } from "./login-uses.mjs";
import { makeCreditKeys } from "./plan-credit-keys.mjs";
import { PACKAGES_SUBDIR, readStageManifest } from "./packages.mjs";
import { SETUP_LOCK_FILE, acquireSetupLockNamingStale } from "./setup-lock.mjs";
import { readSubscriptionStatus } from "./subscription-status.mjs";

/**
 * The reviewed packages staged in the overlay, each with the digest of the tree as it lies there, checked as a job's start checks
 * it. One that is not as it was reviewed is left out, so it is said as missing and never written into the file.
 */
export function stagedLoginPackages(globalPiDir) {
	return (readStageManifest({ globalPiDir })?.packages ?? []).flatMap((entry) => {
		const adapter = `${entry.name}@${entry.version}`;
		if (COMMUNITY_AUTH_ADAPTERS[adapter]?.community !== true) return [];
		const root = join(globalPiDir, PACKAGES_SUBDIR, entry.dir);
		try { return [{ adapter, root, digest: verifyCommunityAuthAdapter({ adapter, root, digest: communityPackageDigest(root) }).digest }]; } catch { return []; }
	});
}

/**
 * The lock a change of the file is written under: its own folder's, whatever folder the worker or a command was started in, so both
 * always take the same one. For most deployments that is the deployment's own setup lock. `lockFileOf` is its path, for a person.
 */
export const lockFileOf = (path) => join(dirname(path), SETUP_LOCK_FILE);

/** `by` says who takes that lock (setup-lock.mjs). `fleet()` is `readLiveHosts`' answer; one that is not whole is no answer. `queues()` every queue a job can be on. */
export function wireLoginOperations({ config, redis, auth, queues, sourceOf, fleet, counter = null, creditKeys = makeCreditKeys({ dir: process.cwd() }), by = null, lock = () => acquireSetupLockNamingStale(dirname(config.authConnectionsFile), { by }), changed, now = Date.now }) {
	const host = config.workerName;
	const others = async () => {
		const read = await fleet();
		if (read?.unreachable || read?.incomplete || !Array.isArray(read?.hosts)) throw new Error("the machines could not be read");
		return read.hosts.filter((row) => row.name !== host);
	};
	return makeLoginOperations({
		host, lock, changed, now, counter,
		keyState: (slot) => creditKeys.read(slot).state,
		overExtra: makeOverExtra({ host, config }),
		path: auth ? config.authConnectionsFile : null,
		stagedAdapters: () => stagedLoginPackages(config.globalPiDir),
		stateOf: async (id) => (await auth.status({ only: id }))[0]?.state,
		alsoOn: async ({ provider, id }) => {
			try { return (await others()).filter((row) => parseCaps(row.caps).has(loginToken(provider, id))).map((row) => row.name); } catch { return null; }
		},
		usesOf: makeLoginUses({
			redis, queues, sourceOf, now, projectsFile: config.projectsFile, triggersFile: config.triggersFile,
			machines: async () => {
				const names = (await others()).map((row) => row.name);
				// More than the reader takes would be left out in silence.
				if (names.length > 64) throw new Error("too many machines to read");
				return names.length === 0 ? [] : otherMachines(await readSubscriptionStatus(redis, names), host);
			},
		}),
	});
}
