import * as nodeFs from "node:fs";
import { join } from "node:path";
import { SUBSCRIPTION_ROUTE_LIMIT, SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute, subscriptionTokenShaped } from "./subscription-routes.mjs";

/**
 * Credentials renewed for a running job, the worker's half (issue #888, part 3, `INT-CREDENTIAL-DROP`,
 * `CONST-TOKEN-SCOPED-PER-JOB`).
 *
 * Since #888 a job runs as long as it keeps working, and two of the credentials it is handed expire on a clock of their
 * own: a GitHub App installation token lives an hour, and a subscription snapshot carries a bounded authorization
 * lease (at most 30 minutes, clipped to usable token expiry on a compatible image). Without renewal such a job had to keep the
 * 30-minute wall clock. With it, the worker renews each one before it runs out and drops the new values in a folder beside
 * the job directory, mounted read-only at `/run/pi-dispatch/credentials`, where the runner applies them
 * (image/runner/src/credential-refresh.mjs).
 *
 * WHAT STAYS BOUNDED. Each value is exactly what a fresh job would be handed: a GitHub token scoped to the job's one
 * repository that lives an hour, a subscription lease no more than 30 minutes ahead. A local lease does not revoke a
 * stolen bearer: the provider's actual expiry bounds that value. Only a running job keeps receiving replacements.
 *
 * WHEN A RENEWAL FAILS. It is tried again every minute. When the credential it renews is two minutes from running out,
 * the job is stopped (`credential-expired`, never retried): every call it makes after that would fail on a slot it keeps.
 *
 * BUT NOT FOR A HELPER A PERSON SAID IT MAY GO WITHOUT (issue #1847, optional-helpers.mjs). A lease marked `optional` (subscription-runtime.mjs
 * `prepare`: nothing but such helpers uses it) leaves the drop instead, is not renewed again, and is told once (`onHelperEnded`). The runner
 * then refuses that provider's calls by itself, since their lease is over, and the job goes on.
 */

/** The folder beside the job directory that holds the drop, and the drop's file in it. */
export const CREDENTIALS_DIR_SUFFIX = ".credentials";
export const CREDENTIALS_FILE = "current.json";
/** How often the refresher looks at what is due. */
export const CREDENTIAL_CHECK_MS = 60_000;
/** Includes lock acquisition and provider work, not just the HTTP request. */
export const CREDENTIAL_RENEW_TIMEOUT_MS = 60_000;
/** A GitHub App token is renewed this long before it expires. */
export const FORGE_RENEW_BEFORE_MS = 15 * 60_000;
/** A subscription snapshot is renewed this long before its deadline, and extended to this far ahead. */
export const SUBSCRIPTION_RENEW_BEFORE_MS = 10 * 60_000;
export const SUBSCRIPTION_DEADLINE_AHEAD_MS = 30 * 60_000;
/** A credential this close to running out, with no renewal, stops the job. */
export const CREDENTIAL_STOP_BEFORE_MS = 2 * 60_000;

// Held to the runner's parseCredentialDrop and subscription guard by credential-refresh.test.mjs.
// A successful rename is not delivery if the runner must refuse the bytes it contains.
export const credentialDropTokenAllowed = (token) => typeof token === "string" && /^[\x21-\x7e]{8,4096}$/.test(token);
// A row's provider, token variable and token shape are its route's (subscription-routes.mjs, issue #1397); a provider
// with no route makes the row unusable, never another provider's.
const subscriptionShaped = (row) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(row?.provider)
	&& typeof row.connectionId === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(row.connectionId)
	&& [row.generation, row.expiresAt, row.deadlineAt].every((value) => Number.isSafeInteger(value) && value >= 0)
	&& row.expiresAt > row.deadlineAt && credentialDropTokenAllowed(row.token)
	&& subscriptionTokenShaped(row.provider, row.token);
/** Issue #1264: one MCP server's access token as the drop carries it. `expiresAt` null is a vendor's token without an end. */
const MCP_SERVER_RE = /^(?=[a-z0-9-]{1,32}$)[a-z0-9]+(?:-[a-z0-9]+)*$/;
const mcpShaped = (row) => typeof row?.server === "string" && MCP_SERVER_RE.test(row.server) && (row.expiresAt === null || (Number.isSafeInteger(row.expiresAt) && row.expiresAt > 0)) && credentialDropTokenAllowed(row.token);
const mcpRow = (grant) => ({ server: grant.server, expiresAt: grant.expiresAt, token: grant.token });
const subscriptionRow = (snapshot) => ({ provider: snapshot.provider, connectionId: snapshot.connectionId, generation: snapshot.generation, expiresAt: snapshot.expiresAt, deadlineAt: snapshot.deadlineAt, token: SUBSCRIPTION_ROUTE_PROVIDERS.includes(snapshot.provider) ? snapshot.env?.[subscriptionRoute(snapshot.provider).env] : undefined });

/**
 * Make the drop folder beside `jobDir`, fresh and owner-only (0700, the inbox's rule), and return its path, or null when it
 * cannot be made. A leftover from a crashed attempt is removed first: it holds credentials of a run that is gone.
 */
export function makeCredentialsDir(jobDir, { fs = nodeFs } = {}) {
	if (typeof jobDir !== "string" || jobDir === "") return null;
	const dir = `${jobDir}${CREDENTIALS_DIR_SUFFIX}`;
	try {
		fs.rmSync(dir, { recursive: true, force: true });
		fs.mkdirSync(dir, { mode: 0o700 });
		return dir;
	} catch {
		return null;
	}
}

/** Remove the drop folder. Best effort: the boot sweep removes a leftover one beside a crashed job's directory. */
export function removeCredentialsDir(dir, { fs = nodeFs } = {}) {
	if (typeof dir !== "string" || dir === "") return;
	try {
		fs.rmSync(dir, { recursive: true, force: true });
	} catch {}
}

/**
 * Write one drop, atomically: a temp file (0444, the inbox files' mode, inside the 0700 folder), then a rename over
 * `current.json`. Throws on a failed write, so the caller can count it as a renewal that did not land.
 */
export function writeCredentialDrop(dir, payload, { fs = nodeFs } = {}) {
	const tmp = join(dir, `.${CREDENTIALS_FILE}.${payload.seq}.tmp`);
	fs.writeFileSync(tmp, `${JSON.stringify(payload)}\n`, { mode: 0o444, flag: "wx" });
	fs.renameSync(tmp, join(dir, CREDENTIALS_FILE));
}

/**
 * Issue #1567: what a run that slept starts its next container with: a new forge token and each lease that is near its end renewed, since the ones it began
 * with may have run out while it slept. `refresh` is what `makeCredentialRefresher` is given. Answers `{ token, refresh }`, `token` undefined
 * where the forge's does not expire. Throws where one is not to be had: that container is then not started, as one is not thawed. `ended` are the
 * providers of the optional leases (issue #1847) that were not to be had, which the next container goes without.
 */
export async function renewedForStart(refresh, { now = () => Date.now(), renewalTimeout = () => AbortSignal.timeout(CREDENTIAL_RENEW_TIMEOUT_MS) } = {}) {
	const within = async (ask) => {
		const signal = renewalTimeout();
		const late = new Promise((_, reject) => signal.addEventListener("abort", () => reject(new Error("the renewal took too long")), { once: true }));
		return Promise.race([ask(signal), late]);
	};
	const ended = [];
	const [minted, leases] = await Promise.all([
		refresh.forge ? within((signal) => refresh.forge.mint({ signal })) : null,
		Promise.all((refresh.subscriptions ?? []).map(async (lease) => {
			if (now() < lease.deadlineAt - SUBSCRIPTION_RENEW_BEFORE_MS) return lease;
			const got = async () => {
				const next = await within((signal) => refresh.extend(lease, { deadlineAt: now() + SUBSCRIPTION_DEADLINE_AHEAD_MS, signal }));
				if (!subscriptionShaped(subscriptionRow(next ?? {})) || next.connectionId !== lease.connectionId || next.provider !== lease.provider || next.deadlineAt <= now() + CREDENTIAL_STOP_BEFORE_MS) throw new Error("no usable lease");
				return { ...lease, ...next };
			};
			if (lease.optional !== true) return got();
			return got().catch(() => (ended.push(lease.provider), null));
		})),
	]);
	const subscriptions = leases.filter((lease) => lease !== null);
	if (minted !== null && (!credentialDropTokenAllowed(minted?.token) || !Number.isSafeInteger(minted.expiresAt) || minted.expiresAt <= now() + CREDENTIAL_STOP_BEFORE_MS)) throw new Error("no usable token");
	return { ended, ...(minted !== null ? { token: minted.token } : {}), refresh: { ...refresh, ...(minted !== null ? { forge: { ...refresh.forge, expiresAt: minted.expiresAt } } : {}), subscriptions } };
}

/**
 * `makeCredentialRefresher({ dir, forge, subscriptions, extend, now, timers, onExpired, log, write })` ->
 * `{ start(), stop(), check(), state }`.
 *
 *   - `forge`: `{ expiresAt, mint }` for a GitHub App token, or null. `mint()` resolves `{ token, expiresAt }` (a FRESH
 *     token, never the auth library's cache) or throws.
 *   - `subscriptions`: the snapshots the job started with; `extend(snapshot, { deadlineAt })` resolves the renewed
 *     snapshot for the same connection, { wait: true, until } for expected eligibility waiting, or null.
 *   - `mcp` (issue #1264): the grants the job started with (`mcp-grants.mjs`); `mcpCurrent(grant, { renew, signal })` resolves
 *     that server's grant as the host holds it now, renewed first where `renew` is true and it is due, or null. A sibling job's renewal and
 *     a new sign-in reach this job the same way: a higher `generation` is delivered, at the watch's word or the next check.
 *   - `relay` (issue #1311): the job's grant at the model relay (`openRelayGrant`), whose token is replaced as a sandbox goes on.
 *   - `check()` renews what is due, publishes each independent renewal, and asks for a stop (`onExpired()`, once)
 *     when a credential that could not be renewed is CREDENTIAL_STOP_BEFORE_MS from running out.
 * Logs `credential_renewed { forge, subscriptions, seq }` and `credential_renew_failed { kind }`, never a value.
 */
export function makeCredentialRefresher({ dir, forge = null, subscriptions = [], extend = async () => null, current = null, watch = null, mcp = [], mcpCurrent = async () => null, mcpWatch = null, relay = null, now = () => Date.now(), timers = { setInterval, clearInterval }, onExpired = () => {}, onHelperEnded = () => {}, onCredentials = () => {}, log = () => {}, renewalTimeout = () => AbortSignal.timeout(CREDENTIAL_RENEW_TIMEOUT_MS), write = (payload) => writeCredentialDrop(dir, payload), checkMs = CREDENTIAL_CHECK_MS }) {
	const state = {
		seq: 0,
		forge: forge ? { expiresAt: forge.expiresAt, token: null } : null,
		subscriptions: subscriptions.map((s) => ({ ...s })),
		mcp: mcp.map((grant) => ({ ...grant })),
		// What the RUNNER holds: the expiries of the values last written (or handed at the start). The stop rule reads these,
		// never the renewed values a failed write left only here.
		delivered: { forge: forge ? forge.expiresAt : null, subscriptions: subscriptions.map((s) => s.deadlineAt), mcp: mcp.map((grant) => grant.expiresAt) },
		// Issue #1311: the job's token for the model relay, once it has another than it started with.
		relay: null,
		dirty: false,
		renewals: 0,
		failures: 0,
		expired: false,
	};
	let timer = null;
	let stopped = false;
	let suspended = false;
	const pending = new Set();
	const controllers = new Set();
	const nextChecks = subscriptions.map(() => 0);
	/** Issue #1847: the optional leases that ended, by their place. Out of the drop and not renewed again while this container runs. */
	const gone = new Set();
	const syncWanted = new Set();
	const mcpSyncWanted = new Set();
	const unwatch = [];
	const say = (event, fields) => { try { log(event, fields); } catch {} };

	const payload = () => ({
		v: 1,
		seq: state.seq,
		forge: state.forge?.token ? { token: state.forge.token } : null,
		subscriptions: state.subscriptions.filter((_lease, i) => !gone.has(i)).map(subscriptionRow),
		// Absent for a job without one, so every other job's drop is the bytes it was.
		...(state.mcp.length > 0 ? { mcp: state.mcp.map(mcpRow) } : {}),
		...(state.relay !== null ? { relay: { token: state.relay } } : {}),
	});

	const expire = (kind) => {
		if (state.expired) return;
		state.expired = true;
		say("credential_expired", { kind });
		try {
			onExpired(kind);
		} catch {}
	};

	// This watchdog never awaits a mint or a store lock. Even a hung adapter cannot
	// keep a slot alive after the last credential published to the runner runs out.
	function checkExpiry() {
		if (stopped || suspended || state.expired) return;
		const at = now();
		if (state.delivered.forge !== null && at >= state.delivered.forge - CREDENTIAL_STOP_BEFORE_MS) return expire("forge-token");
		for (const [i, deadline] of state.delivered.subscriptions.entries()) {
			if (gone.has(i) || at < deadline - CREDENTIAL_STOP_BEFORE_MS) continue;
			if (state.subscriptions[i].optional !== true) return expire("subscription");
			gone.add(i);
			say("helper_login_ended", { provider: state.subscriptions[i].provider });
			try {
				onHelperEnded(state.subscriptions[i].provider);
			} catch {}
		}
		if (state.delivered.mcp.some((ends) => ends !== null && at >= ends - CREDENTIAL_STOP_BEFORE_MS)) expire("mcp-sign-in");
	}
	function failed(kind, provider) {
		state.failures += 1;
		say("credential_renew_failed", { kind, ...(provider ? { provider } : {}) });
	}
	function publish() {
		if (!state.dirty || stopped || state.expired) return;
		try {
			const drop = payload();
			if (!Number.isSafeInteger(drop.seq) || drop.seq < 1 || (drop.forge !== null && !credentialDropTokenAllowed(drop.forge.token)) || drop.subscriptions.length > SUBSCRIPTION_ROUTE_LIMIT || !drop.subscriptions.every(subscriptionShaped) || !(drop.mcp ?? []).every(mcpShaped)) throw new Error("unusable credential drop");
			// Register new literal secrets before a tool can print one. A failed collector
			// prevents publication, just like a failed disk write.
			onCredentials(drop);
			write(drop);
			state.dirty = false;
			state.renewals += 1;
			state.delivered = { forge: state.forge ? state.forge.expiresAt : null, subscriptions: state.subscriptions.map((s) => s.deadlineAt), mcp: state.mcp.map((grant) => grant.expiresAt) };
			say("credential_renewed", { seq: state.seq, forge: Boolean(drop.forge), subscriptions: drop.subscriptions.length, ...(drop.mcp ? { mcp: drop.mcp.length } : {}) });
		} catch { failed("drop"); }
	}
	async function renew(key, call, accept, kind, provider) {
		const lane = kind === "subscription" ? Number(key.slice("subscription:".length)) : null;
		if (pending.has(key)) return;
		pending.add(key);
		const controller = new AbortController();
		controllers.add(controller);
		const signal = AbortSignal.any([controller.signal, renewalTimeout()]);
		let abort;
		// A timed-out rotation may still need to persist its replacement. Keep this
		// lane occupied until it settles, but neither wait on it nor accept its late result.
		const work = Promise.resolve().then(() => call(signal));
		try {
			const cancelled = new Promise((_, reject) => {
				abort = () => reject(new Error("credential renewal ended"));
				if (signal.aborted) abort();
				else signal.addEventListener("abort", abort, { once: true });
			});
			const result = await Promise.race([work, cancelled]);
			if (stopped || state.expired || signal.aborted || gone.has(lane)) return;
			if (accept(result)) {
				state.seq += 1;
				state.dirty = true;
				publish();
			}
		} catch { if (!stopped && !state.expired) failed(kind, provider); }
		finally {
			signal.removeEventListener("abort", abort);
			// A timed-out rotation keeps the lane until its durable write settles. A watch arriving
			// during it is replayed afterwards, never raced against an older extension result.
			void work.catch(() => {}).finally(() => {
				pending.delete(key); controllers.delete(controller);
				for (const i of syncWanted) if (key === `subscription:${i}`) { syncWanted.delete(i); void synchronize(i); }
				if (mcpSyncWanted.delete(key)) void synchronizeMcp(Number(key.slice("mcp:".length)));
			});
		}
	}
	async function synchronize(i) {
		if (!current || stopped || suspended || state.expired || gone.has(i)) return;
		const key = `subscription:${i}`;
		if (pending.has(key)) { syncWanted.add(i); return; }
		const before = state.subscriptions[i];
		await renew(key, (signal) => current(before, { signal }), (next) => {
			if (!next) return false;
			const present = state.subscriptions[i];
			if (!subscriptionShaped(subscriptionRow(next)) || next.connectionId !== present.connectionId || next.provider !== present.provider || next.generation <= present.generation || next.deadlineAt !== present.deadlineAt || next.deadlineAt <= now() + CREDENTIAL_STOP_BEFORE_MS) return false;
			state.subscriptions[i] = { ...present, ...next };
			return true;
		}, "subscription", before.provider);
	}
	/**
	 * Issue #1264: one server's token as the host holds it now. `renew` asks the host to renew one that is due; without it, this only picks up
	 * what a sibling's renewal or a new sign-in left there. Nothing newer changes nothing, and a renewal that failed is tried at the next
	 * check: the token in the job serves until it ends, which `checkExpiry` holds the job to.
	 */
	async function synchronizeMcp(i, { due = false, thawing = false } = {}) {
		// Issue #1567: nothing in a frozen container uses it. What changed meanwhile is read as it is thawed.
		if (stopped || state.expired || (suspended && !thawing)) return;
		const key = `mcp:${i}`;
		if (pending.has(key)) { mcpSyncWanted.add(key); return; }
		const before = state.mcp[i];
		await renew(key, (signal) => mcpCurrent(before, { renew: due, signal }), (next) => {
			// Signed out, or an entry that is another server by now: nothing more is handed over, and only a renewal that was due is a failure.
			if (!next) { if (due) throw new Error("no usable grant"); return false; }
			if (next.generation <= before.generation) return false;
			if (next.server !== before.server || next.binding !== before.binding || !mcpShaped(mcpRow(next)) || (next.expiresAt !== null && next.expiresAt <= now() + CREDENTIAL_STOP_BEFORE_MS)) throw new Error("no usable grant");
			state.mcp[i] = { ...next };
			return true;
		}, "mcp-sign-in");
	}
	async function check() {
		checkExpiry();
		if (stopped || suspended || state.expired) return;
		publish();
		const at = now();
		const work = [];
		if (state.forge && at >= state.forge.expiresAt - FORGE_RENEW_BEFORE_MS) work.push(renewForge());
		for (let i = 0; i < state.subscriptions.length; i++) {
			if (gone.has(i)) continue;
			const current = state.subscriptions[i];
			if (at < current.deadlineAt - SUBSCRIPTION_RENEW_BEFORE_MS || at < nextChecks[i]) {
				// The watch is prompt; periodic reads cover missed events without holding up
				// another provider or the forge's independent renewal lane.
				work.push(synchronize(i));
				continue;
			}
			work.push(renewSubscription(i));
		}
		for (let i = 0; i < state.mcp.length; i++) work.push(synchronizeMcp(i, { due: state.mcp[i].renewAt !== null && at >= state.mcp[i].renewAt }));
		await Promise.all(work);
		checkExpiry();
	}
	const renewForge = () => renew("forge", (signal) => forge.mint({ signal }), (minted) => {
		if (!credentialDropTokenAllowed(minted?.token) || !Number.isSafeInteger(minted.expiresAt) || minted.expiresAt <= now() + CREDENTIAL_STOP_BEFORE_MS) throw new Error("no usable token");
		state.forge = { expiresAt: minted.expiresAt, token: minted.token };
		return true;
	}, "forge-token");
	const renewSubscription = (i) => {
		const current = state.subscriptions[i];
		return renew(`subscription:${i}`, (signal) => extend(current, { deadlineAt: now() + SUBSCRIPTION_DEADLINE_AHEAD_MS, signal }), (next) => {
			if (next?.wait === true && Number.isSafeInteger(next.until) && next.until > now()) { nextChecks[i] = next.until; return false; }
			const usable = next && subscriptionShaped(subscriptionRow(next)) && next.connectionId === current.connectionId && next.provider === current.provider && next.generation >= current.generation && next.deadlineAt > current.deadlineAt && next.deadlineAt > now() + CREDENTIAL_STOP_BEFORE_MS;
			if (!usable) throw new Error("no usable lease");
			state.subscriptions[i] = { ...current, ...next };
			return true;
		}, "subscription", current.provider);
	};
	/**
	 * Issue #1567: the job's container is frozen, so nothing in it uses a credential and none has to outlive the wait: a renewal every
	 * hour for nobody would be a key made for nothing, and one that ran out would stop a job that is not running.
	 */
	function suspend() {
		suspended = true;
	}
	/**
	 * The container is about to be thawed: a new forge token always, each lease that is near its end, and each MCP server's token as
	 * the host holds it now, renewed where it is due (issue #1264), in the drop folder before anything in the job runs again. True only when what the runner will hold is good for the time a renewal gets; then the checks
	 * go on. False leaves it suspended, since a job that is not thawed needs no watch.
	 */
	async function resume() {
		if (stopped || state.expired) return false;
		const at = now();
		if (relay !== null) {
			// Its last token ended as it began to wait (`openRelayGrant`), so this one is there before anything in the job runs again.
			try {
				state.relay = relay.reissue();
			} catch {
				failed("model-relay");
				return false;
			}
			state.seq += 1;
			state.dirty = true;
		}
		await Promise.all([
			...(state.forge ? [renewForge()] : []),
			...state.subscriptions.map((lease, i) => (!gone.has(i) && at >= lease.deadlineAt - SUBSCRIPTION_RENEW_BEFORE_MS ? renewSubscription(i) : null)),
			...state.mcp.map((grant, i) => synchronizeMcp(i, { due: grant.renewAt !== null && at >= grant.renewAt, thawing: true })),
		]);
		publish();
		const soon = now() + CREDENTIAL_STOP_BEFORE_MS;
		const good = !stopped && !state.expired && !state.dirty && (state.delivered.forge === null || state.delivered.forge > at + FORGE_RENEW_BEFORE_MS) && state.delivered.subscriptions.every((deadline, i) => deadline > soon || state.subscriptions[i].optional === true) && state.delivered.mcp.every((ends) => ends === null || ends > soon);
		if (good) suspended = false;
		return good;
	}

	return {
		state,
		suspend,
		resume,
		check,
		checkExpiry,
		start() {
			if (timer !== null || stopped) return;
			for (let i = 0; i < state.subscriptions.length; i++) {
				try {
					const stop = watch?.(state.subscriptions[i], (event) => {
						if (event?.watchFailed === true) say("credential_watch_unavailable", { kind: "subscription" });
						void synchronize(i);
					});
					if (typeof stop === "function") unwatch.push(stop);
					else if (current) say("credential_watch_unavailable", { kind: "subscription" });
				} catch { say("credential_watch_unavailable", { kind: "subscription" }); }
				// Subscribe before reading: a rotation between admission and start cannot be lost.
				void synchronize(i);
			}
			for (let i = 0; i < state.mcp.length; i++) {
				try {
					const stop = mcpWatch?.(state.mcp[i], () => void synchronizeMcp(i));
					if (typeof stop === "function") unwatch.push(stop);
				} catch { say("credential_watch_unavailable", { kind: "mcp-sign-in" }); }
				void synchronizeMcp(i);
			}
			timer = timers.setInterval(() => void check(), checkMs);
			timer?.unref?.();
		},
		stop() {
			stopped = true;
			for (const stop of unwatch.splice(0)) { try { stop(); } catch {} }
			syncWanted.clear();
			mcpSyncWanted.clear();
			for (const controller of controllers) controller.abort();
			if (timer !== null) timers.clearInterval(timer);
			timer = null;
		},
	};
}
