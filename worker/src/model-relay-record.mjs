/**
 * What a run's record says of the model relay (issue #1311, `INT-RUN-HISTORY-FILE-CONTRACT`): the relay's counts beside the meter's,
 * for the providers whose key it held. Closed words and whole numbers, never a key, a token or a model's words.
 */

import { MODEL_RELAY_MODES, RELAY_PROVIDER_NAMES, RELAY_REFUSALS } from "./model-relay-contract.mjs";

/** Why a provider's login stayed in the job, each a word of the record and of doctor. */
export const RELAY_STAYS = Object.freeze({
	"not-served": "the relay does not serve this provider yet",
	subscription: "a subscription is signed in inside the job",
	"sign-in-token": "its key is a sign-in token, which works in another way",
	"own-address": "models.json sends this provider's calls to another address",
	"no-key": "it needs no key",
	"given-twice": "the same key is in the job under another name too",
});

const whole = (value) => Number.isSafeInteger(value) && value >= 0;
const COUNTS = Object.freeze(["calls", "failed", "unread", "unpriced", "cut", "outside", "outsideMicros", "costMicros"]);
/** Kept only where there is one: most runs have none. */
const SELDOM = Object.freeze(["cut", "outside", "outsideMicros"]);
/** A row the meter folded over several models names no provider, so its calls may have been the relay's. */
const FOLDED = "other";

/**
 * The meter's half: how many calls it saw at the relayed providers, and what they cost. Null where the run's end did not say, which is
 * not none.
 */
function metered(providers, usage) {
	const rows = usage?.models;
	if (!Array.isArray(rows)) return null;
	const ours = rows.filter((row) => providers.includes(row.provider));
	const folded = rows.some((row) => row.provider === FOLDED);
	const sum = (list, key) => list.reduce((total, row) => total + (Number.isFinite(row[key]) ? row[key] : 0), 0);
	const calls = sum(ours, "calls") + (folded ? sum(rows.filter((row) => row.provider === FOLDED), "calls") : 0);
	return { calls, ...(folded ? {} : { costMicros: Math.round(sum(ours, "cost") * 1e6) }) };
}

/**
 * The record's `relay`, REBUILT, or null for a run whose keys did not go through one: `{ mode, providers, stays?, calls, failed, unread,
 * unpriced, cut?, outside?, outsideMicros?, costMicros, meterCalls?, meterMicros?, unmetered?, refused? }`, or `{ mode, providers, stays?, lost: true }` where the
 * relay's counts could not be read.
 *
 * `unmetered` is how many calls the relay passed on that the run's own meter did not see: a `curl` with the job's token is one, and those are in `outside` too, so what is
 * unmetered and not outside is a call of pi's own that the meter lost. Calls that
 * bill nothing are left out of it, since a client's own retry after an error is one call to the meter and two to the relay.
 */
export function recordedRelay(value, usage = null) {
	if (value === null || typeof value !== "object" || !MODEL_RELAY_MODES.includes(value.mode) || value.mode === "off" || !Array.isArray(value.providers)) return null;
	const providers = value.providers.filter((name) => RELAY_PROVIDER_NAMES.includes(name));
	if (providers.length === 0) return null;
	const stays = Object.fromEntries(Object.entries(value.stays ?? {}).filter(([name, why]) => /^[a-z0-9][a-z0-9._-]{0,63}$/.test(name) && Object.hasOwn(RELAY_STAYS, why)).slice(0, 16));
	const head = { mode: value.mode, providers, ...(Object.keys(stays).length > 0 ? { stays } : {}) };
	const counts = value.counts;
	if (counts === null || typeof counts !== "object" || !COUNTS.every((key) => whole(counts[key]))) return { ...head, lost: true };
	const meter = metered(providers, usage);
	const refused = Object.fromEntries(Object.keys(RELAY_REFUSALS).filter((word) => whole(counts.refused?.[word]) && counts.refused[word] > 0).map((word) => [word, counts.refused[word]]));
	return {
		...head,
		...Object.fromEntries(COUNTS.filter((key) => !SELDOM.includes(key) || counts[key] > 0).map((key) => [key, counts[key]])),
		...(meter === null ? {} : { meterCalls: meter.calls, ...(meter.costMicros === undefined ? {} : { meterMicros: meter.costMicros }), unmetered: Math.max(0, counts.calls - counts.failed - meter.calls) }),
		...(Object.keys(refused).length > 0 ? { refused } : {}),
	};
}

const METERED = Object.freeze(["meterCalls", "meterMicros", "unmetered"]);

/** A record's own `relay`, read back by the same lists: null for anything that is not one, so a page never shows what no worker wrote. */
export function relayOfRecord(relay) {
	const head = recordedRelay({ mode: relay?.mode, providers: relay?.providers, stays: relay?.stays });
	if (head === null || relay.lost === true) return head;
	const own = recordedRelay({ mode: relay.mode, providers: relay.providers, stays: relay.stays, counts: { ...Object.fromEntries(SELDOM.map((key) => [key, 0])), ...relay } });
	return own.lost ? own : { ...own, ...Object.fromEntries(METERED.filter((key) => whole(relay[key])).map((key) => [key, relay[key]])) };
}

/**
 * What the relay counted in two containers of one attempt (a run that slept while it waited goes on in a second one), as the meter's
 * numbers of the two are added up too. Counts of one that could not be read make the whole not known: a part is no total.
 */
export function addRelayCounts(before, after) {
	if (!before || !after) return after ?? before ?? null;
	const [a, b] = [before.counts, after.counts];
	if (!a || !b) return { ...after, counts: null };
	const refused = Object.fromEntries([...new Set([...Object.keys(a.refused ?? {}), ...Object.keys(b.refused ?? {})])].map((word) => [word, (a.refused?.[word] ?? 0) + (b.refused?.[word] ?? 0)]));
	return { ...after, counts: { ...b, ...Object.fromEntries(COUNTS.map((key) => [key, a[key] + b[key]])), refused } };
}

/** How far the two costs of one run may be apart, and how many runs in a row have to agree before a machine moves on to `enforce`. */
export const RELAY_AGREES_WITHIN = 0.01;
export const RELAY_AGREEING_RUNS = 50;

/**
 * Whether a run's two counts agree (`recordedRelay`): true, false, or null for a run that cannot tell. Another program's calls are left
 * out on both sides, since the meter never sees them. A call cut off, or one that did not say what it used, is not the same number twice.
 */
export function relayAgrees(relay) {
	if (relay === null || relay === undefined || relay.lost || relay.meterMicros === undefined || relay.unread + relay.unpriced + (relay.cut ?? 0) > 0) return null;
	const calls = relay.calls - relay.failed - (relay.outside ?? 0);
	if (calls <= 0) return null;
	const cost = relay.costMicros - (relay.outsideMicros ?? 0);
	// Two times nothing says nothing of how either counts.
	if (cost <= 0 && relay.meterMicros === 0) return null;
	// Each call is rounded up to a whole micro-dollar here, and the run as a whole there.
	return calls <= relay.meterCalls && Math.abs(cost - relay.meterMicros) <= Math.max(relay.meterMicros * RELAY_AGREES_WITHIN, calls);
}
