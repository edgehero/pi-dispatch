/**
 * The logins of this host (issue #1605): the rows of its subscription connections file. `bindings` names each provider's
 * default. A job that named none uses it, and a provider with a default is that login's, including on failure. Every call
 * here takes the login by its id (`login`), so a job stays on the one it was admitted on.
 */
import { randomUUID, createHash } from "node:crypto";
import { authError, createAuthStore, estimatedGoogleGrantEnd, validateAuthCredential } from "./auth-store.mjs";
import { connectionRouteProblem } from "./subscription-catalog.mjs";
import { createDefaultAuthAdapters } from "./community-auth-adapters.mjs";
import { credentialDropTokenAllowed } from "./credential-refresh.mjs";
import { accountMark } from "./sign-in-facts.mjs";
import { SIGN_IN_IDLE_MS, SIGN_IN_LASTS, signInEndOf } from "./sign-in-ends.mjs";
import { snapshotLogin } from "./job-logins.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";

import { jobCarriesRoute, JOB_ROUTE_MODES, CONNECTION_TEXT_FIELDS, parseAuthConnections, UNSIGNED_CONNECTION_FIELDS } from "./auth-policy.mjs";
export { JOB_ROUTE_MODES, parseAuthConnections } from "./auth-policy.mjs";

export const AUTH_SNAPSHOT_MARGIN_MS = 5 * 60_000 + 60_000;
// A renewable lease must reach the provider's refresh window. The legacy six-minute
// margin ended it before OpenAI permits renewal; the runner capability proves this shorter floor.
export const AUTH_RENEWABLE_MARGIN_MS = 60_000;
export const AUTH_RENEWABLE_MIN_RUNWAY_MS = 4 * 60_000;
/** An instant this far ahead of now was written by a clock that was wrong, not by one that is a little fast. */
const CLOCK_AHEAD_MS = 24 * 3_600_000;
/** How long a usage read needs its access token: what the read itself may take. */
export const AUTH_USAGE_LEASE_MS = 15_000;
/** What makes a login the login it is: its row, in its written order, without the fields that only people read (`UNSIGNED_CONNECTION_FIELDS`). */
export const authBindingSignature = (connection) => createHash("sha256").update(JSON.stringify(Object.fromEntries(Object.entries(connection).filter(([field]) => !UNSIGNED_CONNECTION_FIELDS.includes(field))))).digest("hex");
function authFailure(error, fallback) {
	const code = typeof error?.code === "string" && /^auth-[a-z-]+$/.test(error.code) ? error.code : null;
	return { ok: false, managed: true, reason: code ?? fallback, unavailable: code === null || error.transient === true };
}

/**
 * Issue #1592: which sign-in a stored credential comes from: a random id that `login` writes and a renewal keeps, or null.
 * The generation cannot say it, since a sign-in and a renewal both raise it, and neither can the account group, which a
 * sign-in keeps for the quota stored under it. So two sign-ins of one account differ too: nothing tells them from two
 * accounts.
 *
 * Kept with the generation it was written at. A release from before this copies the field as it is when it signs in or
 * renews, and raises the generation: the id then names nothing, and never passes for that release's sign-in.
 */
const SIGN_IN_ID_RE = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const signInIdOf = (saved) => (saved?.credential && saved.signIn?.generation === saved.generation && SIGN_IN_ID_RE.test(String(saved.signIn.id)) ? saved.signIn.id : null);

/**
 * Issue #1756: what this store knows of the sign-in it holds: `at` its instant, `endsAt` the end its provider named, `account` the mark of whose it is
 * (`accountMark`). Beside `signIn` and by its id, not in it: a release from before this writes `signIn` anew at each renewal, which would drop them, and
 * copies every other field, also into a sign-in of its own, which has another id. So they count for the sign-in they were written for alone.
 */
function knownOf(saved) {
	const known = saved?.signInKnown;
	if (known === null || typeof known !== "object" || !SIGN_IN_ID_RE.test(String(known.id)) || known.id !== saved.signIn?.id) return {};
	return saved.credential && signInIdOf(saved) === null ? {} : known;
}
/** Until when a stored row is signed in (sign-in-ends.mjs). An instant of this machine that is still to come was a wrong clock's, and no day follows from it, nor from what its provider named: that was counted from the same clock, at least where it was named at the sign-in. */
function signInEnd(provider, saved, at) {
	const own = knownOf(saved), past = (instant) => (instant > at + CLOCK_AHEAD_MS ? null : instant ?? null);
	return signInEndOf(provider, { at: past(saved?.credential?.grantStartedAt ?? own.at), renewedAt: past(saved?.lastRefreshAt), endsAt: own.at > at + CLOCK_AHEAD_MS ? null : own.endsAt ?? null });
}

const outSinceOf = (saved) => (Number.isSafeInteger(saved?.outSince) && saved.outSince > 0 ? saved.outSince : null);

/**
 * Issue #1605: whether two of this host's logins are one account, as a closed word for its status: `same-as:<id>` (the first
 * other login of the provider in the file, whose limit this one very likely shares), else `unknown`. Only here, where the
 * credentials are: the account's own id goes nowhere, and neither does anything made of it.
 *
 * Only ChatGPT names the account: the validated `sub` of its sign-in. Two equal ones are one account. Two that differ prove
 * nothing: every sign-in here registers a client of its own, and OpenAI's documentation (read 2026-12-24) does not say that
 * an account keeps one `sub` across clients. So "a different account" is never said. Null for the only login of its
 * provider on this host, which has nothing to be compared with.
 */
function sameAccountOf(row, kept) {
	const others = [...kept.keys()].filter((other) => other.id !== row.id && other.provider === row.provider);
	if (others.length === 0) return null;
	const account = (entry) => { const saved = kept.get(entry); return saved?.credential && typeof saved.registration?.subject === "string" && saved.registration.subject !== "" ? saved.registration.subject : null; };
	const own = account(row);
	const same = own === null ? undefined : others.find((other) => account(other) === own);
	return same === undefined ? "unknown" : `same-as:${same.id}`;
}

export function createAuthService({ policy = null, readPolicy = () => policy, storeDir, host, adapters = null, now = () => Date.now(), fetch = globalThis.fetch, fs, store = createAuthStore({ dir: storeDir, ...(fs ? { fs } : {}) }), marginMs = AUTH_SNAPSHOT_MARGIN_MS, jobRouteModes = JOB_ROUTE_MODES } = {}) {
	adapters ??= createDefaultAuthAdapters({ now, fetch });
	const read = async () => parseAuthConnections(await readPolicy());
	// Whether the login is still the one that was decided: its row stands, with the same signature. Not whether it is still the
	// default: a default that moves is for the jobs that start after it.
	const rowStillStands = async (row) => { const held = (await read()).connections.find((entry) => entry.id === row.id); return held !== undefined && authBindingSignature(held) === authBindingSignature(row); };
	const connection = async (id) => { const row = (await read()).connections.find((entry) => entry.id === id); if (!row) throw authError("auth-connection-missing"); return row; };
	const initial = (row) => ({ version: 1, id: row.id, provider: row.provider, adapter: row.adapter, generation: 0, accountGroup: randomUUID(), state: "disconnected", credential: null, registration: { hostId: randomUUID() }, lastRefreshAt: null });
	function matching(row, saved) { return saved && saved.provider === row.provider && saved.adapter === row.adapter; }
	// Issue #1397: a credential issued under a configuration the row no longer names (a Google AI Ultra grant of a client
	// the policy changed) needs a new sign-in, said without a call to the provider. An adapter without the hook has none.
	const issuedFor = (adapter, row, saved) => typeof adapter?.issuedFor !== "function" || !saved?.credential || adapter.issuedFor({ connection: row, credential: saved.credential }) === true;
	async function validate(row) {
		if (row.ownerHost !== host) throw authError("auth-owner-host");
		const adapter = adapters[row.adapter];
		if (!adapter) throw authError("auth-adapter-unavailable");
		await adapter.validate?.(row);
		return adapter;
	}
	function safe(row, saved, active, state = saved?.state ?? "disconnected", compatibility = state === "adapter-unavailable" ? "unavailable" : state === "other-host" ? "unknown" : "verified") {
		// A Google AI Ultra row has no quota windows (auth-policy.mjs, issue #1397): an empty list, never the default pair.
		const status = { id: row.id, provider: row.provider, adapter: row.adapter, ownerHost: row.ownerHost, active, state, compatibility, expiresAt: saved?.credential?.expires ?? null, generation: saved?.generation ?? 0, accountGroup: saved?.accountGroup ?? null, signInId: signInIdOf(saved), lastRefreshAt: saved?.lastRefreshAt ?? null, extraUsage: saved?.extraUsage ?? "unknown", extraUsageCreditMicros: row.extraUsageCreditMicros ?? null, quotaWindows: [...(row.quotaWindows ?? [])] };
		if (row.ownerHost === host) {
			status.loginEnds = state === "connected" ? signInEnd(row.provider, saved, now()) : null;
			// Since when it is out: only of one that was in, and only from this release on.
			if (saved && state === saved.state && state !== "connected" && outSinceOf(saved) !== null) status.outSince = saved.outSince;
		}
		// Issue #1605: the owner's words for its login, from the owner's own file. Every reader for a viewer, an agent or
		// `/api/state` leaves them out (subscription-status.mjs `readSubscriptionStatus`).
		if (row.ownerHost === host) for (const field of CONNECTION_TEXT_FIELDS) if (row[field] !== undefined) status[field] = row[field];
		// Another host's file need not match the owner's. Never copy `client` (it can hold a secret), or show a
		// previous client's grant as the current one's when the policy changed and a new sign-in is required.
		if (row.provider === "google-ai-ultra" && row.ownerHost === host) {
			status.googleClientKind = row.client === "pi" ? "pi" : "own";
			status.acceptsGoogleUnpaidServicesTerms = row.acceptsGoogleUnpaidServicesTerms;
			status.estimatedGrantEndAt = state === "connected" ? estimatedGoogleGrantEnd(saved?.credential) : null;
		}
		return status;
	}
	/** Each provider's default login on this host, by id (`bindings`), as the file says it now. Throws where it cannot be read. */
	const defaults = async () => ({ ...(await read()).bindings });
	/** Issue #1605: every login this host owns, signed in or not, `{ provider, id }`: where a job on one has to run. */
	const kept = async () => (await read()).connections.filter((row) => row.ownerHost === host).map(({ provider, id }) => ({ provider, id }));
	/** The machine this host's file names as the owner of a login, null where it does not hold it. */
	const ownerOf = async (provider, id) => (await read()).connections.find((row) => row.id === id && row.provider === provider)?.ownerHost ?? null;
	/** Issue #1606: the included credit of a login this host owns, as its row says it, or null. Its key's slot goes no further than the worker. */
	const creditOf = async (id) => (await read()).connections.find((row) => row.id === id && row.ownerHost === host)?.credit ?? null;
	/** Issue #1605: the lists of logins that stand in for each other (auth-policy.mjs `next`), empty for none. Throws where the file cannot be read. */
	const next = async () => (await read()).next ?? {};
	/** Every login of this host's file, or the one named `only`, whose store alone is then read. */
	async function status({ only = null } = {}) {
		const config = await read();
		const kept = new Map();
		const listed = only === null ? config.connections : config.connections.filter((row) => row.id === only);
		const rows = await Promise.all(listed.map(async (row) => {
			if (row.ownerHost !== host) return safe(row, null, config.bindings[row.provider] === row.id, "other-host");
			let saved;
			let adapter;
			kept.set(row, null);
			try { saved = store.read(row.id); if (matching(row, saved)) kept.set(row, saved); if (saved && !matching(row, saved)) return safe(row, null, config.bindings[row.provider] === row.id, "adapter-unavailable"); adapter = await validate(row); }
			catch (error) { const compatibility = ["ENOENT", "auth-adapter-unstaged"].includes(error.code) ? "unstaged" : error.code === "auth-adapter-version-mismatch" ? "version-mismatch" : ["auth-adapter-source-mismatch", "auth-adapter-unpinned"].includes(error.code) ? "unpinned" : "unavailable"; return safe(row, null, config.bindings[row.provider] === row.id, "adapter-unavailable", compatibility); }
			if (saved?.state === "connected" && !issuedFor(adapter, row, saved)) return safe(row, saved, config.bindings[row.provider] === row.id, "reauth-required");
			return safe(row, saved, config.bindings[row.provider] === row.id);
		}));
		return rows.map((status, at) => {
			const row = listed[at];
			const word = kept.has(row) ? sameAccountOf(row, kept) : null;
			return word === null ? status : { ...status, sameAccount: word };
		});
	}
	/**
	 * What `provider`'s login on this host answers a job: `login` is the id the job uses, undefined for the default
	 * (`bindings`). A named login is answered for itself alone: one this host's file does not hold, or holds for another
	 * provider, is `auth-connection-missing` and managed, never the default in its place and never a provider without a
	 * login, which an API key would then pay for.
	 */
	async function check(provider, { login, ...requested } = {}) {
		let config;
		try { config = await read(); } catch (error) { return authFailure(error, "auth-policy-unavailable"); }
		const id = login === undefined ? config.bindings[provider] : login;
		if (login === undefined && !id) return { ok: true, managed: false };
		// Issue #1605: a run an API key paid for goes on with one, never on a login that became the default since.
		if (login === null) return config.bindings[provider] ? { ok: false, managed: true, reason: "auth-binding-changed", unavailable: false } : { ok: true, managed: false };
		const row = config.connections.find((entry) => entry.id === id && entry.provider === provider);
		try {
			if (!row) throw authError("auth-connection-missing");
			const adapter = await validate(row);
			// Issue #1397: a route the job path does not carry (auth-policy.mjs `JOB_ROUTE_MODES`), before anything is leased.
			if (!jobCarriesRoute(provider, jobRouteModes)) throw authError("auth-capability-unsupported");
			const unfit = connectionRouteProblem(row, requested);
			if (unfit !== null) throw authError(unfit);
			const judge = async (saved) => {
				if (!matching(row, saved) || !saved.credential || saved.state !== "connected" || !issuedFor(adapter, row, saved)) throw authError(saved?.state === "refresh-uncertain" ? "auth-refresh-uncertain" : "auth-reauth-required");
				const publicRow = safe(row, saved, config.bindings[provider] === id);
				for (const field of CONNECTION_TEXT_FIELDS) delete publicRow[field];
				return { ok: true, managed: true, ...publicRow, connectionId: id, connection: publicRow, bindingSignature: authBindingSignature(row), extraUsageCreditMicros: row.extraUsageCreditMicros ?? null };
			};
			const saved = store.read(id);
			// Ordinary metadata reads are atomic and write nothing. Workers wait out an in-flight renewal;
			// doctor explicitly asks for readOnly and reports its observed marker without acquiring a lock.
			return await (saved?.state === "refresh-uncertain" && requested.readOnly !== true ? store.transaction(id, judge) : judge(saved));
		} catch (error) { return authFailure(error, "auth-store-unavailable"); }
	}
	/** What the adapter heard beside the tokens of a credential it just got (sign-in-facts.mjs), or nothing. */
	const saidOf = (adapter, credential) => { try { return adapter.said?.(credential.access) ?? {}; } catch { return {}; } };
	/**
	 * A person signs in, the first time or again (issue #1756). The browser step holds no lock and changes nothing: the sign-in in use goes on
	 * serving and renewing for the jobs that run, and is replaced in one short step once the new one is in hand. A cancel, a wrong code, a time
	 * that ran out, another account and a process that ends in between all leave it as it was.
	 *
	 * ANOTHER ACCOUNT is refused where the provider says which one it is: ChatGPT by its own check in the adapter, Claude and Google by the mark this
	 * store keeps (`accountMark`). It is a login of its own. Where a person signed this one out there is nothing to protect: Claude and Google then
	 * take the new account, with a group of its own, so no limit of the old one is held against it. ChatGPT's adapter refuses it there too, as it did.
	 *
	 * REJECTED: ending the old sign-in at the provider after the swap. Nothing says that a provider keeps the new one then, and the old one ends by itself.
	 */
	async function login(id, { interaction, signal } = {}) {
		const row = await connection(id);
		const adapter = await validate(row);
		// Under the lock for a moment: a folder that cannot be written is said before a person signs in, and a renewal that runs now is waited for.
		const begun = await store.transaction(id, async (saved) => (matching(row, saved) ? saved : initial(row)), { signal });
		const result = await adapter.login({ interaction, signal, connection: row, previous: begun });
		const credential = validateAuthCredential(result.credential ?? result, { provider: row.provider });
		if (credential.expires <= now()) throw authError("auth-credential-expired");
		const { endsAt, accountId } = saidOf(adapter, credential);
		return store.transaction(id, async (saved, write) => {
			// The login as it is NOW: one that was taken out or given another client while the browser was open is another login.
			const held = (await read()).connections.find((entry) => entry.id === id);
			if (!held || ["provider", "adapter", "ownerHost"].some((field) => held[field] !== row[field]) || !issuedFor(adapter, held, { credential })) throw authError("auth-binding-changed");
			const current = matching(row, saved) ? saved : begun;
			// Signed out by someone, or signed in and out, while the browser was open: what was done last stands.
			if (current.state === "disconnected" && current.generation !== begun.generation) throw authError("auth-binding-changed");
			const registration = result.registration ?? current.registration ?? begun.registration;
			// ChatGPT's adapter compared with the login as it was before the browser. Another sign-in may have been first since.
			const subject = current.registration?.subject;
			if (typeof subject === "string" && typeof registration.subject === "string" && subject !== registration.subject) throw authError("auth-account-changed");
			const before = knownOf(current).account ?? null;
			const account = accountId === undefined ? null : accountMark(row.provider, registration.hostId, accountId);
			const another = account !== null && before !== null && account !== before;
			if (another && current.state !== "disconnected") throw authError("auth-account-changed");
			// The person cancelled while the code was exchanged: nothing is written, so that a cancel is one.
			signal?.throwIfAborted();
			const generation = current.generation + 1, signInId = randomUUID();
			const next = {
				...current, generation, state: "connected", credential, ...(another ? { accountGroup: randomUUID() } : {}),
				signIn: { id: signInId, generation }, signInKnown: { id: signInId, at: now(), ...(endsAt === undefined ? {} : { endsAt }), ...(account === null ? {} : { account }) },
				registration, lastRefreshAt: now(), outSince: undefined,
			};
			// Read before the write: once it is stored nothing may fail and call it failed.
			const active = (await read()).bindings[row.provider] === id;
			await write(next);
			return safe(held, next, active);
		}, { signal });
	}
	/** One renewal under the login's lock, its marker first: `{ row }`, the row as it now stands, or `{ failed }`, the refusal, with the store as that failure leaves it. */
	async function renew(row, adapter, saved, write) {
		await write({ ...saved, state: "refresh-uncertain" });
		try {
			// Once renewal begins, caller cancellation cannot discard a rotated replacement.
			const credential = validateAuthCredential(await adapter.refresh({ credential: saved.credential, connection: row, previous: saved, signal: AbortSignal.timeout(15_000) }), { provider: row.provider });
			const generation = saved.generation + 1;
			const { endsAt, accountId } = saidOf(adapter, credential);
			// A login of before issue #1756 learns whose it is here, so that the next sign-in can be held to it.
			const id = signInIdOf(saved), known = knownOf(saved);
			const learns = accountId !== undefined && saved.registration !== undefined && known.account === undefined ? { account: accountMark(row.provider, saved.registration.hostId, accountId) } : {};
			const next = { ...saved, credential, state: "connected", generation, signIn: id === null ? undefined : { id, generation }, signInKnown: id === null ? undefined : { ...known, id, ...(endsAt === undefined ? {} : { endsAt }), ...learns }, lastRefreshAt: now() };
			await write(next);
			return { row: next };
		} catch (error) {
			// Only the adapter's read-only preflight, or a request that never left, can prove the old grant never reached a provider. Issue #1397: an
			// adapter whose grant a refresh never rotates may also say a refusal left it as it was (`grantKept`, Google's
			// `invalid_client`): the grant is kept, and the refusal is not retried.
			if (error.beforeRefresh === true || error.grantKept === true) await write(saved);
			else if (error.code?.startsWith("auth-") && error.uncertain !== true) await write({ ...saved, state: error.transient ? "connected" : "reauth-required", ...(error.transient ? {} : { credential: null, outSince: now() }) });
			// Nobody can use it until a person signs in: the marker stays, now with since when. One of a renewal under way has none.
			else await write({ ...saved, state: "refresh-uncertain", outSince: now() });
			return { failed: { ok: false, reason: error.code?.startsWith("auth-") ? error.code : "auth-refresh-uncertain", unavailable: error.transient === true } };
		}
	}
	/**
	 * Issue #1756: renews what no job does. Each login of this host whose sign-in lasts by its renewals (ChatGPT's) and that nothing renewed for a
	 * week, so that it does not end. And each that can have ended by its day, once its access token is over: that is how the machine finds out
	 * that it is out, where a person would else hear it from the job that needed it. And once each Google login whose end nobody named yet (`asks`). On the path a job uses, under the same lock, and never one whose state is in doubt. Answers what it did,
	 * `[{ id, ok, reason? }]`. One that fails for something that passes is tried at the next look.
	 *
	 * A process that ended in the middle of a renewal left its marker, and nobody can say whether the provider answered. With the lock free no
	 * renewal is under way, so the login is out, and since now: that is what a person is told by.
	 *
	 * A CLOCK CAN BE WRONG, then or now. A login last renewed at an instant that is still to come would wait for it, and end meanwhile. But a machine
	 * that starts with its clock behind sees every login so. So that alone renews one only if the next look finds it still so, and only a login that lasts by it.
	 * `earliestRefreshAt` is the provider's own instant, and holds in each case.
	 */
	const aheadAt = new Map();
	async function renewIdle({ idleMs = SIGN_IN_IDLE_MS } = {}) {
		const done = [];
		const ahead = (id, saved) => {
			if (!(saved.lastRefreshAt > now() + CLOCK_AHEAD_MS)) { aheadAt.delete(id); return false; }
			if (aheadAt.get(id)?.of !== saved.lastRefreshAt) aheadAt.set(id, { of: saved.lastRefreshAt, look });
			return aheadAt.get(id).look !== look;
		}, look = Symbol("look");
		const left = (saved) => saved?.state === "refresh-uncertain" && outSinceOf(saved) === null;
		const due = (saved, { id, provider }) => {
			if (saved?.state !== "connected" || !saved.credential) return false;
			if (saved.credential.earliestRefreshAt > now()) return false;
			if (SIGN_IN_LASTS[provider]?.renews === true) return ahead(id, saved) || !(saved.lastRefreshAt !== null && saved.lastRefreshAt + idleMs > now());
			if (!(saved.credential.expires <= now())) return false;
			const { from } = signInEnd(provider, saved, now()), known = knownOf(saved);
			// Its access lasts far longer than a minute, so a renewal after the sign-in was asked already. One of a release before this dropped the answer.
			const unasked = SIGN_IN_LASTS[provider]?.asks === true && signInIdOf(saved) !== null && known.endsAt === undefined
				&& (known.id === undefined || !(saved.lastRefreshAt > (known.at ?? saved.credential.grantStartedAt ?? 0) + 60_000));
			return unasked || (from !== null && from <= now());
		};
		for (const row of (await read()).connections) {
			if (row.ownerHost !== host) continue;
			try {
				const seen = store.read(row.id);
				if (!matching(row, seen)) continue;
				if (left(seen)) { await store.transaction(row.id, async (saved, write) => { if (matching(row, saved) && left(saved)) await write({ ...saved, outSince: now() }); }); continue; }
				if (!due(seen, row)) continue;
				const adapter = await validate(row);
				const said = await store.transaction(row.id, async (saved, write) => (!matching(row, saved) || !due(saved, row) || !issuedFor(adapter, row, saved) || !(await rowStillStands(row)) ? null : renew(row, adapter, saved, write)));
				if (said !== null) done.push(said.failed ? { id: row.id, ok: false, reason: said.failed.reason } : { id: row.id, ok: true });
			} catch (error) { done.push({ id: row.id, ok: false, reason: authFailure(error, "auth-store-unavailable").reason }); }
		}
		return done;
	}
	/** How each login of this host stands, for its own watch alone (sign-in-watch.mjs): by its sign-in's id, which outlives the credential here and is published nowhere. */
	async function signIns() {
		return (await read()).connections.flatMap((row) => {
			if (row.ownerHost !== host) return [];
			let saved = null;
			try { saved = store.read(row.id); } catch { return []; }
			if (!matching(row, saved)) return [];
			return [{ id: row.id, provider: row.provider, state: saved.state, signIn: SIGN_IN_ID_RE.test(String(saved.signIn?.id)) ? saved.signIn.id : null, ends: saved.state === "connected" ? signInEnd(row.provider, saved, now()) : null, renewedAt: SIGN_IN_LASTS[row.provider]?.renews === true ? saved.lastRefreshAt ?? null : null, outSince: outSinceOf(saved), tokenWorks: saved.credential?.expires > now() }];
		});
	}
	/**
	 * An access token until `deadlineAt`, or for `leaseMs` from when this login is this call's alone (issue #1639): a usage read has no
	 * deadline of its own, and one counted from before the wait for the lock ended a valid sign-in as too short on a busy host.
	 */
	async function prepareSnapshotWithPolicy(provider, { login, deadlineAt: until, leaseMs = null, signal, renewable = false, extending = false, refresh = true } = {}) {
		if (leaseMs === null && (!Number.isSafeInteger(until) || until <= now())) return { ok: false, reason: "auth-deadline-invalid" };
		const checked = await check(provider, { login });
		if (!checked.ok || !checked.managed) return { ...checked, ...(!checked.managed ? { snapshot: null } : {}) };
		const row = await connection(checked.connectionId);
		const adapter = await validate(row);
		return store.transaction(row.id, async (saved, write) => {
			if (!(await rowStillStands(row))) return { ok: false, reason: "auth-binding-changed" };
			if (!matching(row, saved) || saved.state !== "connected" || !saved.credential) return { ok: false, reason: saved?.state === "refresh-uncertain" ? "auth-refresh-uncertain" : "auth-reauth-required" };
			const margin = renewable ? AUTH_RENEWABLE_MARGIN_MS : marginMs;
			const deadlineAt = leaseMs === null ? until : now() + leaseMs;
			const leaseEnd = (credential) => renewable ? Math.min(deadlineAt, credential.expires - margin - 1) : deadlineAt;
			const minimum = renewable && !extending ? AUTH_RENEWABLE_MIN_RUNWAY_MS : 0;
			const neededUntil = deadlineAt + margin;
			let current = saved;
			const tooEarly = Number.isSafeInteger(current.credential.earliestRefreshAt) && current.credential.earliestRefreshAt > now();
			if (current.credential.expires <= neededUntil && tooEarly && (!renewable || leaseEnd(current.credential) <= now() + minimum)) return { ok: false, reason: "auth-refresh-too-early", wait: "subscription-auth", until: current.credential.earliestRefreshAt, unavailable: false, connection: row.id };
			if (current.credential.expires <= neededUntil && !tooEarly) {
				if (!refresh) return { ok: false, reason: "auth-snapshot-too-short" };
				const renewed = await renew(row, adapter, current, write);
				if (renewed.failed) return renewed.failed;
				current = renewed.row;
			}
			signal?.throwIfAborted();
			if (!(await rowStillStands(row))) return { ok: false, reason: "auth-binding-changed" };
			const leaseDeadline = leaseEnd(current.credential);
			// A usage read has no moment to be late for: time that a renewal took says nothing of the sign-in, unless its token ended meanwhile.
			if (current.credential.expires <= leaseDeadline + margin || (leaseMs === null ? leaseDeadline <= now() + minimum : current.credential.expires <= now())) return { ok: false, reason: "auth-snapshot-too-short" };
			// The private store accepts larger provider bearers than the version-1 drop. Starting one
			// on a renewable lease would make its first unchanged-token extension impossible to deliver.
			// Keep a rotated grant above durable even when this transport cannot carry its access value.
			if (renewable && !credentialDropTokenAllowed(current.credential.access)) return { ok: false, managed: true, reason: "auth-capability-unsupported", unavailable: false };
			const variable = subscriptionRoute(provider).env;
			return { ok: true, managed: true, snapshot: { kind: "subscription", provider, connectionId: row.id, adapter: row.adapter, accountGroup: current.accountGroup, signInId: signInIdOf(current), generation: current.generation, expiresAt: current.credential.expires, deadlineAt: leaseDeadline, ...(renewable ? { renewable: true, refreshAt: current.credential.earliestRefreshAt ?? null } : {}), bindingSignature: authBindingSignature(row), env: { [variable]: current.credential.access } } };
		}, { signal });
	}
	async function prepareSnapshot(provider, options = {}) {
		try { return await prepareSnapshotWithPolicy(provider, options); }
		catch (error) { if (options.signal?.aborted) throw error; return authFailure(error, "auth-state-unavailable"); }
	}
	async function validateSnapshot(snapshot) {
		const checked = await check(snapshot?.provider, { login: snapshotLogin(snapshot) });
		const margin = snapshot?.renewable === true ? AUTH_RENEWABLE_MARGIN_MS : marginMs;
		const minimum = snapshot?.renewable === true ? AUTH_RENEWABLE_MIN_RUNWAY_MS : 0;
		if (!(checked.ok === true && checked.managed === true && snapshot.kind === "subscription" && checked.connectionId === snapshot.connectionId && checked.bindingSignature === snapshot.bindingSignature && checked.generation === snapshot.generation && checked.accountGroup === snapshot.accountGroup && snapshot.expiresAt > snapshot.deadlineAt + margin && snapshot.deadlineAt > now() + minimum)) return false;
		return store.transaction(snapshot.connectionId, async (saved) => {
			const variable = subscriptionRoute(snapshot.provider).env;
			return saved?.state === "connected" && saved.generation === snapshot.generation && saved.adapter === snapshot.adapter && saved.credential?.expires === snapshot.expiresAt && snapshot.env && Object.keys(snapshot.env).length === 1 && snapshot.env[variable] === saved.credential.access && (snapshot.renewable !== true || credentialDropTokenAllowed(saved.credential.access));
		});
	}
	async function logout(id, { signal } = {}) {
		const row = await connection(id);
		if (row.ownerHost !== host) throw authError("auth-owner-host");
		return store.transaction(id, async (saved, write) => {
			const current = matching(row, saved) ? saved : initial(row);
			await write({ ...current, generation: current.generation + 1, state: "disconnected", credential: null, ...(current.credential ? { outSince: now() } : {}) });
			let confirmed = false;
			try { const adapter = await validate(row); confirmed = current.credential ? (await adapter.revoke?.({ credential: current.credential, signal: signal ?? AbortSignal.timeout(15_000) }))?.confirmed === true : !saved?.credential; } catch {}
			return { id, state: "disconnected", remoteRevocationConfirmed: confirmed };
		}, { signal });
	}
	/**
	 * What the provider says of the plan. `renew: false` is a read that nobody waits for (issue #1746, a page was opened): it asks with the token
	 * that is there, and with none that lasts it asks nothing. A renewal that gets no answer leaves the login on `refresh-uncertain`, where no job
	 * runs until a person signs in again, and a page that is looked at must never be able to do that.
	 */
	async function usage(id, { signal, renew = true } = {}) {
		const row = await connection(id);
		// Any login this host owns, the default or not: a job may run on it, and its plan is read before that.
		const prepared = await prepareSnapshot(row.provider, { login: id, leaseMs: AUTH_USAGE_LEASE_MS, refresh: renew, signal });
		if (!prepared.ok || prepared.snapshot?.connectionId !== id) return { kind: "unavailable", reason: prepared.reason ?? "auth-connection-inactive" };
		const adapter = await validate(row);
		if (!adapter.usage) return { kind: "unavailable", reason: "auth-usage-unsupported" };
		return { kind: "observation", observedAt: now(), connectionId: id, provider: row.provider, ownerHost: row.ownerHost, accountGroup: prepared.snapshot.accountGroup, generation: prepared.snapshot.generation, payload: await adapter.usage({ access: Object.values(prepared.snapshot.env)[0], signal }) };
	}
	return {
		status, defaults, kept, ownerOf, next, creditOf, check, login, logout, renewIdle, signIns, prepareSnapshot, validateSnapshot, usage,
		// Reading a sibling's committed replacement must never rotate a provider grant itself.
		readSnapshot: (provider, options) => prepareSnapshot(provider, { ...options, refresh: false }),
		watch: (id, changed) => store.watch?.(id, changed),
	};
}
