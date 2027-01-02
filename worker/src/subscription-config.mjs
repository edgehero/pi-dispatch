import * as realFs from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createAuthService, parseAuthConnections } from "./auth-connections.mjs";
import { makeSubscriptionQuotaStore } from "./subscription-quota.mjs";
import { makeSubscriptionRuntime } from "./subscription-runtime.mjs";
import { composedCost, readOverlayModels } from "./model-endpoints.mjs";
import { builtinModel } from "./model-catalog.mjs";
import { failoverModelView } from "./model-status.mjs";
import { CONTAINER_GLOBAL_PI_DIR } from "./container-spec.mjs";
import { readStageManifest, containerPackagePaths } from "./packages.mjs";
import { authError, createAuthStore } from "./auth-store.mjs";
import { PLAN_CREDIT_DIR, checkCreditRow, makeCreditCounter } from "./plan-credit-counter.mjs";
import { makeCreditKeys } from "./plan-credit-keys.mjs";
import { makePlanCredits } from "./plan-credit-runtime.mjs";
import { COMMUNITY_AUTH_ADAPTERS } from "./community-auth-adapters.mjs";
import { insideDirectory, privateStoreExposed } from "./private-store-boundary.mjs";
import { isDeterminateFsCode } from "./transient.mjs";

const inside = insideDirectory;
export function readAuthPolicy(path, { uid = process.getuid?.(), fs = realFs } = {}) {
	try {
		const fd = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
		try {
			const stat = fs.fstatSync(fd);
			if (!stat.isFile() || stat.size > 65_536 || (stat.mode & 0o022) !== 0 || (uid !== undefined && stat.uid !== uid && stat.uid !== 0)) throw Object.assign(new Error("the subscription connection policy must be a private, owned regular file"), { code: "auth-policy-invalid" });
			return parseAuthConnections(fs.readFileSync(fd, "utf8"));
		} finally { fs.closeSync(fd); }
	} catch (error) {
		if (error.code?.startsWith("auth-")) throw error;
		const transient = !isDeterminateFsCode(error?.code) && !(error instanceof SyntaxError);
		throw authError(transient ? "auth-policy-unavailable" : "auth-policy-invalid", { transient });
	}
}

const storeDirOf = (config) => config.authStoreDir ?? resolve(dirname(config.settingsFile), "subscription-auth");
/** This host's count of what was spent of its logins' credits (issue #1606), its journal in a folder of the private store. */
export const creditCounterOf = ({ config, redis, now = Date.now, log }) => makeCreditCounter({ redis, host: config.workerName, now, store: createAuthStore({ dir: join(storeDirOf(config), PLAN_CREDIT_DIR), checkRow: checkCreditRow }), ...(log ? { log } : {}) });

/**
 * Whether a model has a price here, as pi composes it from its catalog and this machine's overlay (issue #1606). The meter counts by that
 * price and the runner holds a run to its limit by it, so a model an overlay rates at nothing, as one with no `cost` is, would spend a
 * credit with no count and no limit. Both rates of a call have to be there; a price that is merely wrong is the overlay's own.
 */
export const overlayPriced = (models) => (ref) => {
	const cost = composedCost({ models: models(), provider: ref.provider, modelId: ref.id, builtinModel });
	return Number.isFinite(cost?.input) && cost.input > 0 && Number.isFinite(cost?.output) && cost.output > 0;
};

/**
 * `reserveGranted(job)` is the worker's read of a job's `run.quotaReserve` (issue #1008, triggers-file.mjs
 * `makeCheckQuotaReserve`); the reserve itself is `config.quotaReservePercent`. Without the read nothing is granted.
 * `optionalNamed(job)` is its read of `run.optionalModels` (issue #1847, `makeFindOptionalModels`), beside `config.optionalModels`.
 * `creditMarked(job)` is its read of `run.planCredit` (issue #1606, `makeFindPlanCredit`), and without it only a credit for every
 * automation is used, and no automation can have turned that off. `counter` in the answer counts what was spent of the credits, and `credits` is what the runtime asks.
 */
export function configuredSubscriptions({ config, redis, now = Date.now, adapters, fetch, reserveGranted, optionalNamed, creditMarked, creditKeys = makeCreditKeys({ dir: process.cwd() }), log } = {}) {
	if (!config.authConnectionsFile) return null;
	const storeDir = storeDirOf(config);
	for (const root of [config.globalPiDir, config.jobsDir, config.sandboxDir]) if (root && privateStoreExposed(root, storeDir)) throw Object.assign(new Error("the private subscription store must be outside every job or overlay root"), { code: "auth-store-location" });
	const readPolicy = () => readAuthPolicy(config.authConnectionsFile);
	readPolicy();
	const auth = createAuthService({ readPolicy, storeDir, host: config.workerName, now, ...(adapters ? { adapters } : {}), ...(fetch ? { fetch } : {}) });
	if (!redis) return { auth, quota: null, runtime: null, storeDir, counter: null, credits: null };
	const counter = creditCounterOf({ config, redis, now, log });
	const credits = makePlanCredits({ creditOf: (id) => auth.creditOf(id), counter, keys: creditKeys, priced: overlayPriced(() => readOverlayModels(config.globalPiDir)), ...(creditMarked ? { marked: creditMarked } : {}), ...(log ? { log } : {}) });
	const quota = makeSubscriptionQuotaStore({ redis, now });
	const runtime = makeSubscriptionRuntime({ auth, quota, credits, now, defaultBackend: config.defaultBackend, quotaReservePercent: config.quotaReservePercent ?? null, ...(reserveGranted ? { reserveGranted } : {}), optionalModels: config.optionalModels ?? null, ...(optionalNamed ? { optionalNamed } : {}), isPrivateStoreExposed: (job) => job.kind === "local" && privateStoreExposed(job.folder, storeDir), lookup: (provider, id) => failoverModelView(`${provider}/${id}`, { models: readOverlayModels(config.globalPiDir) }), packageRootFor: (adapter, login) => {
		// Issue #1605: the job's own login's package, never the first row's with the same adapter.
		const row = readPolicy().connections.find((entry) => entry.id === login && entry.adapter === adapter && entry.ownerHost === config.workerName);
		if (!row?.root || !config.globalPiDir || !inside(resolve(config.globalPiDir, "packages"), row.root)) return null;
		const root = `${CONTAINER_GLOBAL_PI_DIR}/${relative(config.globalPiDir, row.root).split("\\").join("/")}`;
		const manifest = readStageManifest({ globalPiDir: config.globalPiDir });
		if (!manifest || !containerPackagePaths(manifest).includes(root)) return null;
		if (stagedAuthConflict(manifest, adapter)) return { refused: "auth-adapter-conflicting" };
		return { root, digest: row.digest };
	} });
	return { auth, quota, runtime, storeDir, counter, credits };
}

/** Both reviewed Claude packages replace the same provider; this conflict is knowable without executing either. */
export function stagedAuthConflict(manifest, adapter) {
	const selected = COMMUNITY_AUTH_ADAPTERS[adapter];
	return selected?.community === true && (manifest?.packages ?? []).filter((row) => COMMUNITY_AUTH_ADAPTERS[`${row.name}@${row.version}`]?.provider === selected.provider).length > 1;
}
