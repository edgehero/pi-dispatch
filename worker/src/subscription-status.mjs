import { SUBSCRIPTION_CONNECTION_LIMIT, SUBSCRIPTION_QUOTA_BYTES } from "./subscription-limits.mjs";
import { connectionRouteProblem } from "./subscription-catalog.mjs";
import { publishedAdmission } from "./subscription-quota.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

// One maximum quota record per connection plus its bounded safe projection fields.
export const SUBSCRIPTION_STATUS_BYTES = SUBSCRIPTION_CONNECTION_LIMIT * (SUBSCRIPTION_QUOTA_BYTES + 16_384);
export const subscriptionStatusKey = (host) => `dispatch:subscription-status:${host}`;
const SAFE_HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A bounded, ephemeral projection. Credential data and binding digests never enter this keyspace. */
export async function publishSubscriptionStatus(redis, host, runtime) {
	if (!SAFE_HOST.test(host)) throw new Error("invalid subscription owner host");
	const status = await runtime.status();
	const connections = status.connections.map(({ accountGroup, generation, signInId, quota, ...row }) => ({ ...row, ...(quota ? { quota: Object.fromEntries(Object.entries(quota).filter(([key]) => !["accountDigest", "generation", "bucket"].includes(key))) } : {}) }));
	const payload = JSON.stringify({ ...status, connections });
	if (connections.length > SUBSCRIPTION_CONNECTION_LIMIT || Buffer.byteLength(payload) > SUBSCRIPTION_STATUS_BYTES) throw new Error("subscription status exceeds its bounds");
	await redis.set(subscriptionStatusKey(host), payload, "PX", 90_000);
}
/**
 * Every host's published status, merged: `connections`, each as its owner publishes it, and `hosts` (issue #1325), what
 * each host says of itself: `{ bound: { provider: { id, ownerHost } } }`, which connection carries each provider's calls
 * on that host; `{ bound: {} }` for a live host that publishes nothing, since one with a connections file publishes every
 * 15 seconds; null for one whose status could not be read. Each host reads its own file, so the merged rows alone cannot
 * say which provider runs on a plan where.
 *
 * `partial` says that this is not every live host's own word. Issue #1361 tells its two halves apart, since only one of them
 * is a failure: `missing`, something was published and did not arrive whole (a damaged or an oversized status, one that calls
 * itself partial, a host past the bound, a connection whose owner did not say how it stands), and `silent`, a live host
 * published nothing, as one with no connections file does, so what it holds is not said here.
 */
export async function readSubscriptionStatus(redis, hosts, { timeoutMs = 2500 } = {}) {
	const requested = [...new Set(hosts)].filter((host) => SAFE_HOST.test(host));
	const names = requested.slice(0, 64);
	let timer;
	let results;
	try { results = await Promise.race([Promise.all(names.map((name) => redis.get(subscriptionStatusKey(name)))), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("subscription status unavailable")), timeoutMs); timer.unref?.(); })]); }
	finally { clearTimeout(timer); }
	const silent = names.length === 0 || results.some((raw) => raw === null);
	let missing = requested.length > names.length;
	const connections = new Map();
	const said = {};
	for (const [index, raw] of results.entries()) {
		said[names[index]] = raw === null ? { bound: {} } : null;
		if (raw === null) continue;
		const bound = {};
		try {
			if (Buffer.byteLength(raw) > SUBSCRIPTION_STATUS_BYTES) throw new Error("oversized status");
			const value = JSON.parse(raw);
			if (value.state !== "ready" || !Array.isArray(value.connections) || value.connections.length > SUBSCRIPTION_CONNECTION_LIMIT) throw new Error("invalid status");
			if (value.partial !== false) missing = true;
			for (const row of value.connections) {
				if (!row || !SAFE_HOST.test(row.ownerHost) || !SAFE_HOST.test(row.id)) { missing = true; continue; }
				if (row.active === true && SUBSCRIPTION_ROUTE_PROVIDERS.includes(row.provider)) bound[row.provider] = { id: row.id, ownerHost: row.ownerHost };
				const key = `${row.ownerHost}:${row.id}`;
				const owner = row.ownerHost === names[index];
				if (owner || !connections.has(key)) connections.set(key, { owner, row: owner ? row : { ...row, state: "other-host" } });
			}
			said[names[index]] = { bound };
		} catch { missing = true; }
	}
	if ([...connections.values()].some((value) => !value.owner)) missing = true;
	const partial = missing || silent;
	return { state: partial ? "partial" : "ready", partial, missing, silent, connections: [...connections.values()].map((value) => value.row), hosts: said };
}

/**
 * What a host's connection check answers for `provider`, read off the published status (issue #1325): the shape of the
 * auth service's `check` (auth-connections.mjs), or null where the status does not say. It holds no credential and decides
 * nothing of its own: the owner, the route and the sign-in's state are the published row's, in the check's order, which
 * subscription-status.test.mjs holds to the real service over every state it publishes. `status` without `hosts` (a value
 * from before the field) is read as one file every host shares.
 */
export function publishedConnection(status, host, provider, requested = {}) {
	if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return { ok: true, managed: false };
	const rows = Array.isArray(status?.connections) ? status.connections : [];
	let row;
	if (status?.hosts && Object.hasOwn(status.hosts, host)) {
		if (status.hosts[host] === null) return null;
		const bound = status.hosts[host].bound?.[provider];
		if (bound === undefined) return { ok: true, managed: false };
		row = rows.find((entry) => entry.id === bound.id && entry.ownerHost === bound.ownerHost);
		if (row === undefined) return null;
	} else {
		row = rows.find((entry) => entry?.active === true && entry.provider === provider);
		if (row === undefined) return status?.state === "ready" ? { ok: true, managed: false } : null;
	}
	const refused = (reason) => ({ ok: false, managed: true, reason, unavailable: false });
	if (row.ownerHost !== host) return refused("auth-owner-host");
	if (row.state === "adapter-unavailable") return refused("auth-adapter-unavailable");
	const unfit = connectionRouteProblem(row, requested);
	if (unfit !== null) return refused(unfit);
	if (row.state === "refresh-uncertain") return refused("auth-refresh-uncertain");
	if (row.state === "reauth-required" || row.state === "disconnected") return refused("auth-reauth-required");
	if (row.state !== "connected") return null;
	// The account is published nowhere: one word stands for it, so two reads of one binding agree and no more is claimed.
	return { ...row, ok: true, managed: true, connectionId: row.id, accountGroup: "not published", generation: 0, bindingSignature: null, extraUsageCreditMicros: row.extraUsageCreditMicros ?? null };
}

/**
 * The two readers `makeSubscriptionRuntime` asks, over the published status: its `check` and `inspectPolicy` then answer
 * for `host` by their own rules. A fact the status does not hold throws through `unread`, never a guess.
 */
export function publishedSubscriptions(status, host, { now, unread }) {
	const check = async (provider, requested) => publishedConnection(status, host, provider, requested) ?? unread("plans");
	return {
		auth: { check },
		quota: { admit: async ({ connectionId }, options) => {
			const row = status.connections.find((entry) => entry.id === connectionId && entry.ownerHost === host);
			if (row?.quota === undefined || row.quota === null) return unread("plans");
			return publishedAdmission(row.quota, { provider: row.provider, at: now(), modelRef: options.modelRef, allowExtraUsage: options.allowExtraUsage, maxCreditMicros: options.maxCreditMicros, requireExtraUsageKnownDisabled: options.requireExtraUsageKnownDisabled });
		} },
	};
}
