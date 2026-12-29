/**
 * What a host can serve, and which queue a job that needs one of those things belongs on (issue #57,
 * `OQ-032`).
 *
 * Two trigger fields bind a job to a MACHINE rather than to a repository: `run.secretsProfile` names a
 * resolver the operator declared in that host's `PI_SECRET_PROFILES`, and a `run.waitFor` condition names a
 * check script from its `PI_WAIT_PROFILES`. Both are refused pre-spend when the host popping the job has
 * not declared them, and both refusals are RETURNED rather than thrown, so they are never retried. The
 * same trigger therefore succeeds or fails depending on which worker happened to take the delivery, and it
 * reads like a configuration error rather than a placement one.
 *
 * #57's Gap 2 exempted forge jobs on the grounds that their workspace is a fresh clone that any host can
 * build. Issues #225 and #230 retracted that without saying so: a clone is portable, a resolver on one
 * machine's disk is not.
 *
 * Issue #1321 adds two more. `run.backend` names a VENUE, which only a host whose `PI_BACKENDS` lists it runs, and
 * `run.requires` names machine LABELS, which a person gives a host (and `arch:`, which its container runtime says).
 * Both are refused pre-spend on a host without them (`backend-unblessed`, `host-requirement-unmet`), returned and
 * never retried, so both are placed here by the same rule.
 *
 * WHY THIS IS DECIDED AT ENQUEUE. The obvious alternative is to let any host take the job and defer it if
 * it cannot serve it. That does not work here, and the reason is upstream rather than ours: BullMQ promotes
 * a delayed job on EACH WORKER'S OWN CLOCK (`scripts.js` passes the client clock as the cut-off), so the
 * host whose clock runs fastest wins every attempt, deterministically. If the host that cannot serve the
 * job is the fast one, the job never reaches the one that can. Jitter changes when the attempt happens, not
 * who wins it.
 *
 * THE ONE CAPABILITY DELIBERATELY NOT ROUTED is `run.resume`. A session key is `sha256(kind, repo, ref)`
 * and `session-store.mjs` records that it is "not random... anyone who knows the repository and the branch
 * can compute it", so publishing keys to route on them would disclose which repositories and branches a
 * deployment works on, recoverable by guessing a repo name. That is more disclosing than everything else in
 * the registry combined. A resume that lands on the wrong host cold-starts and says so in the record.
 */

/** Class letters. Open enum: `g:` is reserved for forge credentials, the highest-value follow-on. */
export const CAP_SECRET = "s";
export const CAP_WAIT = "w";
/** Issue #1321: a venue this host blesses (`PI_BACKENDS`), and a label it holds. */
export const CAP_VENUE = "b";
export const CAP_LABEL = "l";
/** A health target's probe (issue #1316): which hosts can measure it. Nothing is routed on it, since a measurement is no job. */
export const CAP_PROBE = "h";
/** Issue #1605: a login this host keeps, `a:<provider>:<id>`. An id alone, never what a person called it or whose account it is. */
export const CAP_LOGIN = "a";

/**
 * The name charset, duplicated from `secret-profiles.mjs` and `wait-for.mjs` deliberately: this module
 * imports nothing, and the two it copies already copy it from `triggers.mjs` for the same reason. What
 * matters here is what the set EXCLUDES -- a comma, so the token list joins unambiguously, and a colon, so
 * `<class>:<name>` decomposes at the first one.
 */
const PROFILE_NAME = /^[A-Za-z0-9._-]+$/;

/** A label a person gives a machine (issue #1321): lower case, no comma and no colon, for the charset's reasons above. */
export const MACHINE_LABEL = /^[a-z0-9][a-z0-9._-]{0,31}$/;
/** The most labels a person gives one machine, and the most one trigger may require. */
export const MACHINE_LABELS_MAX = 8;
export const REQUIRES_MAX = 4;
/**
 * The labels a machine has by itself: its processor architecture, as its default venue's runtime says it
 * (`host-labels.mjs`), never written by a person. The one kind of label with a colon in its name, which is why
 * these two are named whole: `l:arch:arm64` splits at the FIRST colon, so its name is `arch:arm64`, which no charset
 * here admits, and a reader that judged it by one would drop it without a word.
 */
export const ARCH_LABELS = Object.freeze(["arch:amd64", "arch:arm64"]);

/** Whether `name` may be required of a machine: a label a person can give one, or one of the two it has by itself. */
export function isRequirableLabel(name) {
	return typeof name === "string" && (MACHINE_LABEL.test(name) || ARCH_LABELS.includes(name));
}

/**
 * How fresh a host's registry row must be before a job is ROUTED to it.
 *
 * Not the 90s TTL, and the difference is the point. The TTL is a crash backstop: it answers "has this host
 * definitely gone", and it is deliberately six missed beats so a blip cannot evict a working host from the
 * panel. A routing decision needs the opposite polarity -- evidence of LIFE, not absence of expiry --
 * because a job routed onto a dead host's queue sits there until that host comes back, and nothing else
 * will take it. Three beats is late enough to ride out a slow beat and early enough that a stopped host
 * stops attracting work long before its row expires.
 */
export const ROUTE_FRESH_MS = 45_000;

/** One token, or null when the name is not one this deployment would accept. */
function token(cls, name) {
	return typeof name === "string" && PROFILE_NAME.test(name) ? `${cls}:${name}` : null;
}

/** A label's token, or null: judged by the label rule, whose two `arch:` names carry a colon the charset refuses. */
function labelToken(name) {
	return isRequirableLabel(name) ? `${CAP_LABEL}:${name}` : null;
}

/**
 * A login's token, or null. A provider and an id by their own charsets, which hold no comma and no colon, so the name splits at its
 * one colon. The ids are `login-choice.mjs`'s `LOGIN_ID_RE`, spelled again for this module's reason (it imports nothing) and pinned.
 */
const LOGIN = /^[a-z0-9][a-z0-9-]{0,63}:[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export function loginToken(provider, id) {
	const name = `${provider}:${id}`;
	return typeof provider === "string" && typeof id === "string" && LOGIN.test(name) ? `${CAP_LOGIN}:${name}` : null;
}

/**
 * The logins a job needs of its machine (issue #1605): what its automation named when it was queued (`loginsAsked`), for the
 * providers the job may call. A job that names no model yet runs on its host's default one, of a provider nobody here knows, so
 * all of them count. None is a need of one that draws from a shared pool (issue #1683), whose models only the start of a job knows: two
 * logins on two machines would leave no machine for it. They are its wishes instead (`loginWishes`). What it says never chooses a login: it only places the job, and the pickup reads the files (login-source.mjs).
 */
function loginNeeds(job) {
	const asked = job?.loginsAsked;
	if (asked === null || typeof asked !== "object" || Array.isArray(asked)) return [];
	const refs = [job.fallbackModels, job.auxiliaryModels, job.modelSelection?.candidates].flatMap((list) => (Array.isArray(list) ? list : [])).map((ref) => String(ref).split("/")[0]);
	const named = typeof job.provider === "string" && job.provider !== "" ? [job.provider, ...refs] : job.modelSelection !== undefined ? refs : null;
	return Object.entries(asked).filter(([provider]) => named === null || named.includes(provider)).map(([provider, id]) => loginToken(provider, id)).filter((t) => t !== null);
}

/**
 * The logins a job of a shared pool may draw a model for (issue #1683), as tokens. No need, a preference: where such a job goes to one
 * machine for another reason, a machine that keeps none of them could only leave it in line, for nothing moves it from there.
 */
export function loginWishes(job) {
	const pool = job?.modelSelection?.pool;
	const asked = job?.loginsAsked;
	if (typeof pool !== "string" || asked === null || typeof asked !== "object" || Array.isArray(asked)) return [];
	return Object.entries(asked).map(([provider, id]) => loginToken(provider, id)).filter((t) => t !== null);
}

/**
 * Whether a peer's row says which logins it keeps, none among them (issue #1605). A worker that shows a label of its architecture
 * (issue #1321) is of the release that shows its logins too; an earlier one shows neither, and says nothing by it.
 */
export const saysLogins = (raw) => [...parseCaps(raw)].some((t) => t.startsWith(`${CAP_LABEL}:arch:`) || t.startsWith(`${CAP_LOGIN}:`));

/**
 * What THIS host can serve, from its own config, as a sorted token list. `backends` is the venues it blesses and
 * `labels` the labels it holds, its architecture's among them (issue #1321). `logins` the logins it owns (issue #1605), `[{ provider, id }]`.
 *
 * Sorted so the published string is stable: an unstable one would make the row differ every beat and any
 * future fingerprint over it useless.
 */
export function capabilityTokens({ secretProfiles, waitProfiles, backends, labels, healthProbes, logins } = {}) {
	const out = new Set();
	for (const name of Object.keys(secretProfiles ?? {})) {
		const t = token(CAP_SECRET, name);
		if (t) out.add(t);
	}
	for (const name of Object.keys(waitProfiles ?? {})) {
		const t = token(CAP_WAIT, name);
		if (t) out.add(t);
	}
	for (const name of backends ?? []) {
		const t = token(CAP_VENUE, name);
		if (t) out.add(t);
	}
	for (const name of labels ?? []) {
		const t = labelToken(name);
		if (t) out.add(t);
	}
	for (const name of Object.keys(healthProbes ?? {})) {
		const t = token(CAP_PROBE, name);
		if (t) out.add(t);
	}
	for (const login of logins ?? []) {
		const t = loginToken(login?.provider, login?.id);
		if (t) out.add(t);
	}
	return [...out].sort();
}

/** The registry value. Comma-joined, which the charset makes unambiguous. */
export function serializeCaps(tokens) {
	return (tokens ?? []).join(",");
}

/**
 * A peer's tokens, from its registry row. Peer-written, so every element is re-validated here rather than
 * trusted: a row is written by another process and this one decides where money-spending work goes.
 */
export function parseCaps(raw) {
	const out = new Set();
	for (const part of String(raw ?? "").split(",")) {
		const at = part.indexOf(":");
		if (at <= 0) continue;
		const cls = part.slice(0, at);
		const name = part.slice(at + 1);
		if ((cls === CAP_SECRET || cls === CAP_WAIT || cls === CAP_VENUE || cls === CAP_PROBE) && PROFILE_NAME.test(name)) out.add(part);
		else if (cls === CAP_LABEL && isRequirableLabel(name)) out.add(part);
		else if (cls === CAP_LOGIN && LOGIN.test(name)) out.add(part);
	}
	return out;
}

/**
 * The implicit profile, `DEFAULT_SECRETS_PROFILE` in `secrets.mjs`, copied rather than imported for the
 * reason the charset above is: that module spawns resolvers and this one is loaded by the receiver. A test
 * holds the two equal.
 */
export const IMPLICIT_SECRET_PROFILE = "default";

/**
 * The profile a job's secrets resolve through, or undefined when it asked for none. `secretsArmed`'s rule
 * (`secrets.mjs`), spelled again here for the same reason as the constant: an explicit profile, or a
 * non-empty `secrets` map, which then resolves through the implicit `default` (issue #704). Before #704 only
 * the explicit field was a need, so a trigger that never wrote `run.secretsProfile` was never routed and took
 * the coin flip this module exists to remove.
 *
 * UPGRADE THE WORKERS BEFORE THE RECEIVER (and the console, whose re-run routes by this rule too). The router
 * only ever picks a host that ADVERTISES every need, so the new need never sends a job to a host that cannot
 * serve it. But an older worker advertises `s:default` only when its ENV declares it: one whose `default`
 * lives in the overlay serves it without saying so. For a job with only this need that costs nothing (no
 * advertiser is abstention 3, the shared queue it used before). For a job with a SECOND need it can regress:
 * `run.secrets` without a profile plus a `w:ci` wait, an older host A declaring `w:ci` and serving `default`
 * from its overlay, host B declaring neither. Before #704 the job needed `[w:ci]` and was routed to A; under
 * a new receiver it needs `[s:default, w:ci]`, no host advertises both, and the shared queue lets B pop it
 * and refuse. Once every worker runs this release, A advertises its overlay `default` and the job is routed
 * to A again. An older receiver computes no such need and routes as before.
 */
// Exported (issue #712) for the run record's `secretsProfile` (run-history.mjs), which must name the profile this rule
// routes by and `resolveSecrets` resolves through, and must not import secrets.mjs, which spawns.
export function secretProfileNeeded(job) {
	const named = job?.secretsProfile;
	if (typeof named === "string" && named !== "") return named;
	for (const secrets of [job?.secrets, job?.secretFiles]) {
		if (secrets !== null && typeof secrets === "object" && Object.keys(secrets).length > 0) return IMPLICIT_SECRET_PROFILE;
	}
	return undefined;
}

/**
 * What a JOB needs, from the same fields the worker's own refusals read: the secret profile, the wait profiles, and
 * since issue #1321 the venue it NAMES and the labels it requires. A job that names no venue runs on whichever host's
 * own default, so it needs none; the default's name is deliberately not a need.
 *
 * `waitProfileNames`-shaped inline rather than imported, because this module is loaded by the RECEIVER and
 * `wait-for.mjs` carries the whole wait engine. The extraction is three lines and the charset check below
 * is the same one that module makes.
 */
export function jobNeeds(job) {
	const needs = new Set();
	const secret = token(CAP_SECRET, secretProfileNeeded(job));
	if (secret) needs.add(secret);
	if (Array.isArray(job?.waitFor)) {
		for (const condition of job.waitFor) {
			const wait = token(CAP_WAIT, condition?.profile);
			if (wait) needs.add(wait);
		}
	}
	const venue = token(CAP_VENUE, job?.backend);
	if (venue) needs.add(venue);
	if (Array.isArray(job?.requires)) {
		for (const name of job.requires) {
			const label = labelToken(name);
			if (label) needs.add(label);
		}
	}
	for (const login of loginNeeds(job)) needs.add(login);
	return [...needs].sort();
}

/** Whether a row was written recently enough to be evidence of life (`ROUTE_FRESH_MS`). `staleMs` is derived by the
 * reader; a row without one is a row we cannot date, and an undatable row is not evidence of life. */
function isFresh(host, freshMs) {
	const stale = Number(host?.staleMs);
	return Number.isFinite(stale) && stale <= freshMs;
}

/** Whether a row's tokens say which venues its host blesses: every worker since #1321 blesses, and publishes, at least one. */
const saysVenues = (caps) => [...caps].some((t) => t.startsWith(`${CAP_VENUE}:`));

/** Whether every live host says which venues it runs, which each worker does since issue #1321: no live one is of a release before it. */
export const liveHostsSayVenues = (hosts, { freshMs = ROUTE_FRESH_MS } = {}) => (Array.isArray(hosts) ? hosts : []).filter((h) => isFresh(h, freshMs)).every((h) => saysVenues(parseCaps(h?.caps)));

/**
 * One host against a job's needs (issue #1321): `{ serves, lacks, unknown }`. `serves` is true when it holds every
 * need, false when it certainly lacks one (`lacks` names them), and null when the only needs it does not show are
 * venues and its row says nothing about venues (`unknown` names them): a worker from before that release, which may
 * well bless the venue. For the doctor's warning and the console, which must not say "no live host can run this"
 * over a machine that never said. A LABEL such a row lacks is certain: that worker cannot read `run.requires` either.
 */
export function hostAgainstNeeds(host, needs) {
	const caps = parseCaps(host?.caps);
	const missing = (needs ?? []).filter((n) => !caps.has(n));
	const unknown = saysVenues(caps) ? [] : missing.filter((n) => n.startsWith(`${CAP_VENUE}:`));
	const lacks = missing.filter((n) => !unknown.includes(n));
	return { serves: lacks.length > 0 ? false : unknown.length > 0 ? null : true, lacks, unknown };
}

/**
 * The live hosts a job with `needs` can run on (issue #1321), over the rows `routeForgeJob` reads and its rule for
 * live: `{ live, serving, unsure, lacking }`, host names in the rows' order. `nobody` is true only when there is a live
 * host and every one certainly lacks something.
 */
export function hostsForNeeds({ hosts, needs, freshMs = ROUTE_FRESH_MS } = {}) {
	const live = (Array.isArray(hosts) ? hosts : []).filter((h) => isFresh(h, freshMs));
	const out = { live: live.map((h) => h.name), serving: [], unsure: [], lacking: [] };
	for (const h of live) {
		const { serves } = hostAgainstNeeds(h, needs);
		(serves === true ? out.serving : serves === null ? out.unsure : out.lacking).push(h.name);
	}
	return { ...out, nobody: live.length > 0 && out.serving.length === 0 && out.unsure.length === 0 };
}

/**
 * Which queue this job belongs on: a host queue name, or `null` for the shared queue.
 *
 * FOUR ABSTENTIONS, and each one lands on today's behaviour rather than on something new. That is what
 * makes this safe to put in front of every forge delivery: the rule can only ever move a job that would
 * otherwise have had a coin flip decide whether it ran.
 *
 *   1. The job needs nothing host-specific. The overwhelming majority of deliveries.
 *   2. EVERY live host can serve it. The shared queue is then strictly better than picking one, because it
 *      load-balances, and it is what the docs tell operators to aim for by declaring the same profiles
 *      everywhere. A deployment that follows that advice is byte-identical to before.
 *   3. NO host can serve it. Routing cannot help, and the shared queue produces the existing pre-spend
 *      refusal (`secret-profile-unknown` / `wait-profile-unknown`), which is the honest answer and already
 *      names what to fix. Inventing a new terminal state here would be worse than the one that exists.
 *   4. No CAPABLE host has a queue of its own, or the registry could not be read. Nothing to route to.
 *
 * A LOGIN (issue #1605) needs no rule of its own: a host that shows none keeps none for this purpose, an older one too, which
 * leaves such a job alone by its data version. With nobody showing it the job goes on the shared queue, and the pickup says why.
 *
 * A FLEET MID-UPGRADE (issue #1321). A worker from before that release blesses its venues and publishes no `b:`, so by
 * the rule above every upgraded host would look like the only one that can serve a job naming a venue, and would be
 * sent all of them, while the older host that serves it as well got none; and a job that names a venue BESIDE a
 * secret or wait profile would lose the older host it was rightly routed to, since that host would no longer show
 * every need. So while ANY live host says nothing about venues, the venue is left out of the decision and the job
 * goes where it went before that release. The other classes need no such rule: a host that shows no `l:` has no
 * label, whether it is older or not, and an older one defers a job that carries `run.requires` (its job data version).
 * Workers are upgraded first, then the receiver and the console, for `secretProfileNeeded`'s reason too.
 *
 * Otherwise the job goes to a capable host, chosen by hashing its jobId: deterministic, so a redelivery of
 * the same job lands the same way and dedup still works, and spread, so a delivery fanned out into replicas
 * does not pile every replica onto one machine.
 *
 * AMONG THE CAPABLE, THE ONE THAT HOLDS THE SIGN-IN (issue #1264). A job on a machine's own queue is handed to no other, so where
 * it names an MCP server (`mcp`) another machine is signed in to, that queue could only refuse it. Where one of them holds the
 * sign-in it goes there. It is a preference and no need: with nothing else to route by, the shared queue hands such a job on, as
 * before. A row says nothing of a subscription's owner or a project's secret bundle, so those are the operator's (docs/multi-host.md).
 *
 * THEN THE ONES THAT KEEP MOST OF ITS LOGINS (`wishes`, issue #1683), for a job of a shared pool, by the same reason and as no need either.
 */
export function routeForgeJob({ hosts, needs, jobId, mcp, wishes, now = () => Date.now(), freshMs = ROUTE_FRESH_MS, but = null } = {}) {
	const routable = hostsPlacedOn({ hosts, needs, mcp, wishes, freshMs, but });
	return routable.length === 0 ? null : routable[hashIndex(String(jobId ?? ""), routable.length)];
}

/** The live hosts that have every one of `needs`, how many are live, and how many needs could be judged (a fleet mid-upgrade, above). */
export function capableHosts({ hosts, needs, freshMs = ROUTE_FRESH_MS }) {
	const live = hosts.filter((h) => isFresh(h, freshMs)).map((h) => ({ host: h, caps: parseCaps(h?.caps) }));
	const judged = live.every((h) => saysVenues(h.caps)) ? needs : needs.filter((n) => !n.startsWith(`${CAP_VENUE}:`));
	return { live: live.length, judged: judged.length, capable: live.filter((h) => judged.every((n) => h.caps.has(n))).map((h) => h.host) };
}

/**
 * The hosts a job with `needs` may be placed on, sorted, or an empty list where the rule above abstains and it goes on the
 * shared queue. Which of them takes one job comes with that job's id; the console says all of them, before there is one. `but` is a live
 * machine the job leaves (issue #1715): it counts for what every host can serve, since it reads the shared queue too, and is never chosen.
 */
export function hostsPlacedOn({ hosts, needs, mcp, wishes = [], freshMs = ROUTE_FRESH_MS, but = null } = {}) {
	if (!Array.isArray(needs) || needs.length === 0) return []; // (1)
	if (!Array.isArray(hosts) || hosts.length === 0) return []; // (4) unreadable registry, or nobody home

	const { live, judged, capable } = capableHosts({ hosts, needs, freshMs });
	if (live === 0 || judged === 0) return []; // (1), for a job whose one need is a venue some live host says nothing about
	if (capable.length === 0) return []; // (3)
	if (capable.length === live) return []; // (2)

	// Only a host that DECLARED a name drains a queue of its own; an undeclared one reads the shared queue
	// only, so routing to it would be routing into a queue nothing drains. With none of them left, (4).
	const routable = capable.filter((h) => h?.routes === true || h?.routes === "true").map((h) => h?.name).filter((n) => typeof n === "string" && n !== "" && n !== but);
	const owner = signInOwner(hosts, mcp);
	if (routable.includes(owner)) return [owner];
	const kept = new Map(capable.map(({ name, caps }) => { const has = parseCaps(caps); return [name, wishes.filter((login) => has.has(login)).length]; }));
	const most = Math.max(...routable.map((name) => kept.get(name)));
	return routable.filter((name) => kept.get(name) === most).sort();
}

/** The one machine that keeps the sign-ins to the servers of `mcp`, as the live rows say it, or null for none or for more than one. */
export function signInOwner(hosts, mcp) {
	if (!Array.isArray(mcp) || mcp.length === 0) return null;
	const rows = hosts.flatMap((h) => (Array.isArray(h?.mcpSignIns) ? h.mcpSignIns : [])).filter((r) => r?.state !== "left-over" && mcp.includes(r?.server));
	const owners = new Set(rows.map((r) => r.ownerHost));
	return owners.size === 1 ? [...owners][0] : null;
}

/**
 * A stable index from a string. FNV-1a, inline: this module imports nothing, and a cryptographic hash would
 * be a strange dependency for choosing between two machines.
 */
function hashIndex(text, modulo) {
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) {
		h ^= text.charCodeAt(i);
		h = Math.imul(h, 0x01000193) >>> 0;
	}
	return h % modulo;
}
