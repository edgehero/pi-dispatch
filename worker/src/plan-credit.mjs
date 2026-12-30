/**
 * The API credit that comes with a provider plan (issue #1606, `REQ-PLAN-CREDIT`): what a person sets on a login, which days a cycle
 * has, and THE one answer to "the plan is full: may this job go on with the credit?" (`creditVerdict`). Pure: the counter
 * (plan-credit-counter.mjs), the key and the triggers file are read by the caller (plan-credit-runtime.mjs).
 *
 * It is money that is paid for already and that the provider keeps on an API key of its own, so it is spent as an API key's calls
 * are, up to the amount a person said and never past it, and only where the plan itself has no room.
 */
import { formatMicros, parseUsdMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";

/** The providers whose plans can bring one. A row of any other provider that names a credit is refused by name. */
export const CREDIT_PROVIDERS = Object.freeze(["anthropic", "openai"]);
export const CREDIT_RENEWS = Object.freeze(["monthly", "yearly"]);
export const CREDIT_USED_BY = Object.freeze(["marked", "every"]);
/** The fields of `credit` on a login's row. `confirmsNoPaidCredits` says auto-reload is off and no credits were bought. */
export const CREDIT_FIELDS = Object.freeze(["usd", "renews", "nextBilling", "key", "usedBy", "confirmsNoPaidCredits"]);
/** The slot of the host's `.env` a credit's key is in: one a login, never a provider's own variable. */
export const CREDIT_KEY_RE = /^PI_PLAN_CREDIT_KEY_[A-Z0-9](?:[A-Z0-9_]{0,38}[A-Z0-9])?$/;
export const isCreditKeyName = (name) => typeof name === "string" && CREDIT_KEY_RE.test(name);
/** The slot a login gets where a person names none. Two ids that differ only in case or signs get the same one: the second is refused by name. */
export const creditKeyNameOf = (id) => {
	const word = String(id).toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40).replace(/_+$/, "");
	return `PI_PLAN_CREDIT_KEY_${word === "" ? "LOGIN" : word}`;
};

/**
 * Why a full plan's job does not go on with the credit, a closed word for its wait's record, in the order they are asked:
 *   other-provider    the job may call a model of another provider, so two would pay for it
 *   not-for-this-work a canary, a pool check, an always-on automation, the chat, a draft of a task or a dispatcher's decision
 *   held-to-plan      the run started on the plan, and a run never changes who pays
 *   none              the login has no credit set up
 *   not-marked        it is for marked automations, and this is none
 *   no-limit          the job has no dollar limit of its own
 *   no-price          a model the job may call costs nothing by this machine's price list, or its price is not known, so no count and no limit would hold
 *   count-unknown     what was spent of it cannot be known; a person sets it
 *   key-missing       its slot holds no key on the login's host
 *   key-shared        another login there has the same key
 *   key-refused       the provider refused the key
 *   provider-closed   the provider said for certain that it is used up, sooner than the count
 *   refused-for-now   the provider refused a run on it for something that may pass; it is asked again a while later
 *   renewal-pending   a cycle has just begun, and what was spent in the one before counts too until the provider's new credit is there for certain
 *   used-up           nothing of it is left until the next cycle
 *   too-little-left   less is left than this run may spend
 */
export const CREDIT_WHYS = Object.freeze(["other-provider", "not-for-this-work", "held-to-plan", "none", "turned-off", "automation-unread", "not-marked", "no-limit", "no-price", "count-unknown", "key-missing", "key-shared", "key-refused", "provider-closed", "refused-for-now", "renewal-pending", "used-up", "too-little-left"]);
/** How a login's slot stands on its host. `refused` is the count's to say, and joins these where both are read. */
export const CREDIT_KEY_STATES = Object.freeze(["ok", "missing", "shared"]);
/** The ones that end by themselves, with the next cycle or sooner; any other needs a person. */
export const CREDIT_ENDS_ITSELF = Object.freeze(["provider-closed", "refused-for-now", "renewal-pending", "used-up", "too-little-left"]);
/** Whether a run held to the credit waits for a person, and not for the moment that `resetAt` names. */
export const creditNeedsPerson = ({ credit, resetAt }) => typeof credit === "string" && !(CREDIT_ENDS_ITSELF.includes(credit) && Number.isSafeInteger(resetAt));

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const lastDay = (year, month) => new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
/** A real calendar day of this century as `{ year, month, day }` (month from 0), or null. */
function dayOf(text) {
	const match = typeof text === "string" ? DAY.exec(text) : null;
	if (match === null) return null;
	const [year, month, day] = [Number(match[1]), Number(match[2]) - 1, Number(match[3])];
	return year >= 2020 && year <= 2099 && month >= 0 && month <= 11 && day >= 1 && day <= lastDay(year, month) ? { year, month, day } : null;
}

/**
 * A row's `credit` as the file holds it, checked and rebuilt with its defaults, or null where it is not one. `usd` is a plain dollar
 * amount above 0; there is no default amount, no default renewal and no default day.
 */
export function creditOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !Object.keys(value).every((key) => CREDIT_FIELDS.includes(key))) return null;
	try { parseUsdMicros(value.usd, "credit.usd"); } catch { return null; }
	if (!CREDIT_RENEWS.includes(value.renews) || dayOf(value.nextBilling) === null || !isCreditKeyName(value.key)) return null;
	if (value.usedBy !== undefined && !CREDIT_USED_BY.includes(value.usedBy)) return null;
	if (value.confirmsNoPaidCredits !== true) return null;
	return { usd: value.usd, renews: value.renews, nextBilling: value.nextBilling, key: value.key, usedBy: value.usedBy ?? "marked", confirmsNoPaidCredits: true };
}
export const creditMicros = (credit) => parseUsdMicros(credit.usd, "credit.usd");
/** What a person says was spent, in micro-dollars: a dollar amount, or 0, which no other dollar setting may be. Null for anything else. */
export function spentMicrosOf(value) {
	if (value === 0 || (typeof value === "string" && /^0(\.0{1,6})?$/.test(value))) return 0;
	try { return parseUsdMicros(value, "spent"); } catch { return null; }
}
export const creditUsdOf = (micros) => Number(formatMicros(micros));

/**
 * How long after the latest day that a written one can mean the provider's own cycle has begun for certain. Ours starts at 00:00 UTC, and
 * theirs at an hour nobody names, in a time zone nobody names: a day that a page shows lies between 14 hours before that midnight and 36 after it.
 */
export const CYCLE_EDGE_MS = 48 * 3_600_000;

/**
 * The cycle `at` (ms) is in: `{ start, end, sure }`, ms, the end not in it. It starts at 00:00 UTC on the billing day, a day of every month
 * or of one month a year. It may never start later than the provider's own, or what the old one had left would be spent from the new credit;
 * and until `sure` the provider's may not have begun, so what the old one spent counts too (plan-credit-counter.mjs `creditView`).
 *
 * A person writes the day the provider's page shows, or the day before where their clock is ahead of UTC, from a month that has that day.
 * Which of the two it was is not known, and where months differ in length both must hold:
 * - A 28th, 29th or 30th may be the day before a 29th, 30th or 31st, which a shorter month has on its last day: there ours starts one
 *   day before its last.
 * - The last day of a month may be the day before a first, which comes after the last day of every month, however long it is: `sure` is counted from that.
 */
export function creditCycle(credit, at) {
	const anchor = dayOf(credit.nextBilling);
	const { day } = anchor;
	const monthEnd = day === lastDay(anchor.year, anchor.month);
	const yearly = credit.renews === "yearly";
	const step = yearly ? 12 : 1;
	const on = (index, dayIn) => { const year = Math.floor(index / 12), month = index - year * 12; return Date.UTC(year, month, dayIn(lastDay(year, month))); };
	const starts = (index) => on(index, (last) => Math.min(day, monthEnd ? last : last - 1));
	const latest = (index) => on(index, (last) => (monthEnd ? last : Math.min(day, last)));
	const date = new Date(at);
	let index = date.getUTCFullYear() * 12 + (yearly ? anchor.month : date.getUTCMonth());
	if (starts(index) > at) index -= step;
	return { start: starts(index), end: starts(index + step), sure: latest(index) + CYCLE_EDGE_MS };
}

const micros = (value) => Number.isSafeInteger(value);
/**
 * What a machine published of one login's credit (plan-credit-runtime.mjs `view`), rebuilt field by field, or null for anything it would
 * not have written. A count nobody there could read has no amounts but the whole, and is closed by that word.
 */
export function creditSaid(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || !CREDIT_USED_BY.includes(value.usedBy) || !CREDIT_RENEWS.includes(value.renews) || !micros(value.amount) || value.amount <= 0 || !CREDIT_KEY_STATES.includes(value.key)) return null;
	const said = { usedBy: value.usedBy, renews: value.renews, amount: value.amount, key: value.key };
	const { spent, reserved, left, before, sure, start, end, counted } = value;
	if (left === null) return { ...said, spent: null, reserved: null, left: null, before: null, sure: null, start: null, end: null, closed: "count-unknown", opens: null, counted: null };
	if (![spent, reserved, left, before, start, end].every(micros) || !(sure === null || micros(sure)) || !(value.closed === null || CREDIT_WHYS.includes(value.closed)) || !(counted === null || micros(counted)) || !(value.opens === null || micros(value.opens))) return null;
	return { ...said, spent, reserved, left, before, sure, start, end, closed: value.closed, opens: value.opens, counted };
}

/**
 * Why nothing is spent of a published credit now, one word (`DEFER_CREDIT_WHYS` has its sentence), or null while it can be used. Where the new
 * cycle has nothing left only because the one before counts too until it is certain (`sure`), that moment ends it, as in `creditRoom`.
 */
export function creditShut(said) {
	if (said.left === null) return "count-unknown";
	if (said.key !== "ok") return `key-${said.key}`;
	if (said.closed !== null) return said.closed;
	if (said.left > 0) return null;
	return said.sure !== null && said.before > 0 && said.left + said.before > 0 ? "renewal-pending" : "used-up";
}

/** A job's own dollar limit in micro-dollars, or null: the deployment's does not count, since nobody chose it for this work. */
export function ownCapMicros(job) {
	if (job?.maxCostUsd === undefined || job.maxCostUsd === null || isNoLimit(job.maxCostUsd)) return null;
	try { parseUsdMicros(job.maxCostUsd, "maxCostUsd"); } catch { return null; }
	return Number.isSafeInteger(job.maxCostMicros) && job.maxCostMicros > 0 ? job.maxCostMicros : null;
}

/**
 * What a verified end of a run on the credit says of the credit, from `failure` and `refusal`, its `providerFailure` and `providerRefusal`,
 * and whether it ended as a refused credential (`refused`): the word that closes it, or null where nothing does.
 *
 *   provider-closed   the provider named the used-up balance in its own code or words, which no wait mends: until the next cycle
 *   key-refused       a 401: until the key or the setting changes
 *   refused-for-now   all that may pass: a 403, which may be one model or a gateway; "used up" with no code of the provider, which a 429
 *                     that says nothing reads as; and any refused credential of an image from before `providerRefusal`, which does not
 *                     say which. It closes for a while (plan-credit-counter.mjs `close`)
 *
 * A throttle that names its own end closes nothing.
 */
export function creditRefusalOf({ failure = null, refusal = null, refused = false }) {
	if (refusal === "balance-exhausted") return "provider-closed";
	if (refusal === "key-refused") return "key-refused";
	if (refused || refusal === "access-refused") return "refused-for-now";
	return failure?.kind === "quota-exhausted" && failure.subscriptionCode !== "rate_limit_exceeded" ? "refused-for-now" : null;
}

/**
 * What a run used, for its settlement. A call that failed before an answer counts as `costUnanswered`, as one whose answer was lost may be billed,
 * and that would take the job's whole limit from the credit at each refusal. Where the run made one call and the provider's own answer to it was
 * that refusal (`said`, of a verified exit; null else), nothing was lost: it was not billed. pi sends some refused calls again, so an image counts
 * the calls that were refused whole (`refusedCalls`; null from an image before it), and a run is free where that is every call it made. One call
 * that is not known to be refused leaves the whole limit counted.
 */
export function refusedTokens(tokens, said) {
	if (said === null || !(tokens?.calls > 0) || tokens.costUnanswered !== tokens.calls || tokens.total !== 0 || tokens.cost !== 0) return tokens;
	const free = said.refusedCalls === tokens.calls || (tokens.calls === 1 && creditRefusalOf(said) !== null);
	return free ? { ...tokens, costUnanswered: 0 } : tokens;
}

/**
 * The fields of work that never spends a credit, whoever it is for, and beside them a resident, which its kind names (the chat is one). A draft of a task or of a fix and a dispatcher's decision are bought once and marked as
 * begun before their money is set aside, so one that then found the credit gone could not come back: they wait for the plan from the first.
 */
const NEVER = Object.freeze(["canary", "packageCanary", "modelPoolCheck", "taskDraft", "fixDraft", "dispatcherDecision"]);
export const neverOnCredit = (job) => job?.kind === "resident" || NEVER.some((field) => job?.[field] !== undefined && job[field] !== null && job[field] !== false);

/**
 * Whether `micros` fit in what is left, for a look and for the reserve itself: `{ ok: true }`, or `{ ok: false, why, until }`. `view` is the
 * counter's: `before` is what the cycle before spent of `left` until `sure`, so a run that would fit without it waits for that moment and no longer.
 * `cap` is the job's whole limit: above the whole amount it fits in no cycle, which is a person's to change and never a wait for the next one.
 */
export function creditRoom(view, micros, cap = micros) {
	if (view.left > 0 && micros <= view.left) return { ok: true };
	if (view.sure !== null && view.before > 0 && micros <= view.left + view.before) return { ok: false, why: "renewal-pending", until: view.sure };
	return view.left <= 0 ? { ok: false, why: "used-up", until: view.end } : { ok: false, why: "too-little-left", until: cap > view.amount ? null : view.end };
}

/**
 * What an automation says of its login's credit (`run.planCredit`, triggers-file.mjs `makeFindPlanCredit`): `true` marks it, `false` turns the
 * credit off for it (issue #1751), null says nothing, and "unread" is an automation nobody can read now, which may have turned it off.
 *
 * Why a credit is closed to such work, or null where it is open: one for every automation is, but for those that turned it off; any other
 * only to work that is marked. `null` where the word is not known yet, for a credit's own view, asks the credit alone.
 */
export const creditClosedTo = (credit, marked = null) => (marked === true ? null : marked === false ? "turned-off" : marked === "unread" ? "automation-unread" : credit.usedBy === "every" ? null : "not-marked");
export const creditOpenTo = (credit, marked = null) => creditClosedTo(credit, marked) === null;

/**
 * THE one answer. `credit` the login's own as `creditOf` gives it, or null; `marked` what the job's automation says of it
 * now (`creditClosedTo`); `cap` the job's own limit (`ownCapMicros`); `priced` whether every
 * model of the job has a price here; `view` the counter's (`creditView`), null where it cannot
 * be known; `micros` what would be set aside, the whole limit unless a run that waited has spent some of it; `key` one of `ok`, `missing`, `shared`, `refused`. Answers `{ ok: true }` or `{ ok: false, why, until }`, `until` the end of
 * the cycle where that is what ends it.
 */
export function creditVerdict({ job, provider, routes, credit, marked = null, priced = true, view = null, key = "missing", micros = null }) {
	const no = (why, until = null) => ({ ok: false, why, until });
	if (!routes.every((ref) => ref.provider === provider)) return no("other-provider");
	if (neverOnCredit(job)) return no("not-for-this-work");
	if (credit === null) return no("none");
	const closed = creditClosedTo(credit, marked);
	if (closed !== null) return no(closed);
	const cap = ownCapMicros(job);
	if (cap === null) return no("no-limit");
	if (priced !== true) return no("no-price");
	if (view === null) return no("count-unknown");
	if (key !== "ok") return no(`key-${key === "shared" || key === "refused" ? key : "missing"}`);
	if (view.closed !== null) return no(view.closed, view.opens ?? null);
	return creditRoom(view, micros ?? cap, cap);
}

/** The same answer over what a machine published of a login's credit (`creditSaid`), null where it has none: a count it could not read has nothing left to give. */
export function saidVerdict(said, { job, provider, routes, marked = null, priced = true }) {
	const view = said === null || said.left === null ? null : { amount: said.amount, left: said.left, before: said.before, sure: said.sure, closed: said.closed, opens: said.opens, end: said.end };
	return creditVerdict({ job, provider, routes, credit: said === null ? null : { usedBy: said.usedBy }, marked, priced, view, key: said?.key ?? "missing" });
}
