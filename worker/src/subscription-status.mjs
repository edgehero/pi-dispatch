import { SUBSCRIPTION_CONNECTION_LIMIT, SUBSCRIPTION_QUOTA_BYTES } from "./subscription-limits.mjs";
import { connectionRouteProblem } from "./subscription-catalog.mjs";
import { publishedAdmission } from "./subscription-quota.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";
import { CONNECTION_TEXT_FIELDS } from "./auth-policy.mjs";
import { creditSaid } from "./plan-credit.mjs";
import { readAgentUse } from "./agent-use.mjs";
import { readPlanUse } from "./plan-use.mjs";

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
 * each host says of itself: `bound`, `{ provider: { id, ownerHost } }`, its default login of each provider, and `logins`
 * (issue #1605), `{ id: { provider, ownerHost } }`, every login its own file holds; both empty for a live host that
 * publishes nothing, since one with a connections file publishes every 15 seconds; null for one whose status could not be
 * read. `next`, `{ provider: [id] }`, is on a host whose file lets a job go on with another login. Each host reads its own file, so the merged rows alone cannot say which login a host has.
 *
 * `partial` says that this is not every live host's own word. Issue #1361 tells its two halves apart, since only one of them
 * is a failure: `missing`, something was published and did not arrive whole (a damaged or an oversized status, one that calls
 * itself partial, a host past the bound, a connection whose owner did not say how it stands), and `silent`, a live host
 * published nothing, as one with no connections file does, so what it holds is not said here.
 *
 * `uses` (issue #1746, plan-use.mjs), `{ host: { id: row } }`, is how full each plan was when it was last read, also of a machine that is off, for
 * showing it and nothing else: no reader that lets a job start looks at it. It is not here where it could not be read.
 *
 * `agentUse` (issue #1778, agent-use.mjs), `{ host: { antigravity: row } }`, is the same for an agent with limits of its own, where a machine has one.
 *
 * What a person called a login and which plan they say it is (`CONNECTION_TEXT_FIELDS`), and where a program is on a machine (issue #1841), is an operator's, so it is left out
 * here, for every reader, unless the caller asks (`text: true`): one that shows it to an operator alone.
 */
export async function readSubscriptionStatus(redis, hosts, { timeoutMs = 2500, text = false, now = Date.now } = {}) {
	const requested = [...new Set(hosts)].filter((host) => SAFE_HOST.test(host));
	const names = requested.slice(0, 64);
	let timer;
	let results;
	// Beside the status and inside its time, and a failure of it is none of the status's.
	const beside = (read) => (typeof redis.hgetall === "function" ? Promise.race([read(redis, { now }), new Promise((resolve) => { setTimeout(resolve, timeoutMs, null).unref?.(); })]).catch(() => null) : null);
	const shown = beside(readPlanUse), agents = beside(readAgentUse);
	try { results = await Promise.race([Promise.all(names.map((name) => redis.get(subscriptionStatusKey(name)))), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("subscription status unavailable")), timeoutMs); timer.unref?.(); })]); }
	finally { clearTimeout(timer); }
	const uses = await shown, read = await agents;
	const agentUse = read === null || text ? read : Object.fromEntries(Object.entries(read).map(([host, rows]) => [host, Object.fromEntries(Object.entries(rows).map(([agent, { path, found, ...row }]) => [agent, row]))]));
	const silent = names.length === 0 || results.some((raw) => raw === null);
	let missing = requested.length > names.length;
	const connections = new Map();
	const said = {};
	for (const [index, raw] of results.entries()) {
		said[names[index]] = raw === null ? { bound: {}, logins: {} } : null;
		if (raw === null) continue;
		const bound = {};
		const logins = {};
		try {
			if (Buffer.byteLength(raw) > SUBSCRIPTION_STATUS_BYTES) throw new Error("oversized status");
			const value = JSON.parse(raw);
			if (value.state !== "ready" || !Array.isArray(value.connections) || value.connections.length > SUBSCRIPTION_CONNECTION_LIMIT) throw new Error("invalid status");
			if (value.partial !== false) missing = true;
			for (const published of value.connections) {
				const row = text || published === null || typeof published !== "object" ? published : Object.fromEntries(Object.entries(published).filter(([field]) => !CONNECTION_TEXT_FIELDS.includes(field)));
				// Issue #1606: the credit that comes with the plan, as its machine counts it: null where it says there is none, no field where it does not say.
				const credit = creditSaid(row?.credit ?? null);
				if (row && row.credit !== undefined && row.credit !== null) { if (credit === null) delete row.credit; else row.credit = credit; }
				if (!row || !SAFE_HOST.test(row.ownerHost) || !SAFE_HOST.test(row.id)) { missing = true; continue; }
				if (row.active === true && SUBSCRIPTION_ROUTE_PROVIDERS.includes(row.provider)) bound[row.provider] = { id: row.id, ownerHost: row.ownerHost };
				logins[row.id] = { provider: row.provider, ownerHost: row.ownerHost };
				const key = `${row.ownerHost}:${row.id}`;
				const owner = row.ownerHost === names[index];
				if (owner || !connections.has(key)) connections.set(key, { owner, row: owner ? row : { ...row, state: "other-host" } });
			}
			// Issue #1605: the lists of logins that stand in for each other there, by id, only where it has one.
			const next = Object.entries(value.next ?? {}).filter(([provider, ids]) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && Array.isArray(ids) && ids.every((id) => SAFE_HOST.test(id)));
			said[names[index]] = { bound, logins, ...(next.length === 0 ? {} : { next: Object.fromEntries(next) }) };
		} catch { missing = true; }
	}
	if ([...connections.values()].some((value) => !value.owner)) missing = true;
	const partial = missing || silent;
	return { state: partial ? "partial" : "ready", partial, missing, silent, connections: [...connections.values()].map((value) => value.row), hosts: said, ...(uses === null ? {} : { uses }), ...(agentUse === null || Object.keys(agentUse).length === 0 ? {} : { agentUse }) };
}

/**
 * What a host's connection check answers for `provider`, read off the published status (issue #1325): the shape of the
 * auth service's `check` (auth-connections.mjs), or null where the status does not say. It holds no credential and decides
 * nothing of its own: the owner, the route and the sign-in's state are the published row's, in the check's order, which
 * subscription-status.test.mjs holds to the real service over every state it publishes. `status` without `hosts` (a value
 * from before the field) is read as one file every host shares.
 *
 * `login` (issue #1605) is the login the job uses, as `check` takes it: judged for itself, and `auth-connection-missing`
 * where that host's file does not hold it for this provider. Undefined is the host's default.
 */
export function publishedConnection(status, host, provider, { login, ...requested } = {}) {
	const refused = (reason) => ({ ok: false, managed: true, reason, unavailable: false });
	if (login === undefined && !SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return { ok: true, managed: false };
	// Held to no login (job-logins.mjs `loginOf`): as `check` answers it, by whether this host has a default.
	if (login === null) {
		const now = publishedConnection(status, host, provider, requested);
		return now === null ? null : now.managed ? refused("auth-binding-changed") : now;
	}
	const rows = Array.isArray(status?.connections) ? status.connections : [];
	let row;
	if (status?.hosts && Object.hasOwn(status.hosts, host)) {
		if (status.hosts[host] === null) return null;
		const bound = status.hosts[host].bound?.[provider];
		if (login === undefined && bound === undefined) return { ok: true, managed: false };
		// Its default by id is its default, also where an earlier release published no list of its logins.
		if (login !== undefined && login === bound?.id) return publishedConnection(status, host, provider, requested);
		const named = login !== undefined && Object.hasOwn(status.hosts[host].logins ?? {}, login) ? status.hosts[host].logins[login] : undefined;
		if (login !== undefined && named?.provider !== provider) return refused("auth-connection-missing");
		const at = login === undefined ? bound : { id: login, ownerHost: named.ownerHost };
		row = rows.find((entry) => entry.id === at.id && entry.ownerHost === at.ownerHost);
		if (row === undefined) return null;
	} else if (login !== undefined) {
		row = rows.find((entry) => entry?.id === login && entry.provider === provider);
		if (row === undefined) return status?.state === "ready" ? refused("auth-connection-missing") : null;
	} else {
		row = rows.find((entry) => entry?.active === true && entry.provider === provider);
		if (row === undefined) return status?.state === "ready" ? { ok: true, managed: false } : null;
	}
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

/** Each provider's default login on `host` by id, as its connections file binds it (`bindings`), off the published status (issue #1605). */
export function publishedDefaults(status, host) {
	if (status?.hosts && Object.hasOwn(status.hosts, host)) return Object.fromEntries(Object.entries(status.hosts[host]?.bound ?? {}).map(([provider, { id }]) => [provider, id]));
	return Object.fromEntries((Array.isArray(status?.connections) ? status.connections : []).filter((row) => row?.active === true).map((row) => [row.provider, row.id]));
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
			return publishedAdmission(row.quota, { provider: row.provider, at: now(), modelRef: options.modelRef, allowExtraUsage: options.allowExtraUsage, extraUsagePastLimit: options.extraUsagePastLimit, maxCreditMicros: options.maxCreditMicros, requireExtraUsageKnownDisabled: options.requireExtraUsageKnownDisabled });
		} },
	};
}
