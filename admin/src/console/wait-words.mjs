/**
 * Issue #1298: one set of words for a job that waits, for every page that shows one, the fleet chat and the pi tools:
 * THAT it waits (its reason, the worker's own sentence), WHAT holds it (the host, the limit row, the pause window, the
 * subscription, the models a pool or a role tried, the run it follows), WHEN that frees up where something says when,
 * and WHAT A PERSON CAN DO about it (a page that changes it, an action, or a command on a host).
 *
 * Pure. `explainWait(row, ctx)` takes a waiting row (`readWaiting`'s, `admin/src/read-model.mjs`) and what the page
 * already read (`ctx`: the scoped limits, the pause windows, the subscription connections, the triggers, the role, the
 * clock) and answers parts, never html: `{ t }` text, `{ code }` a name in the code face, `{ time }` an instant. The
 * console draws parts as html (`partsHtml`), the chat and the CLI as text (`partsText`), so the words are one table and
 * cannot drift between them.
 *
 * Every blocker the worker records is a REFERENCE (`INT-DEFER-REASON-KEY`'s blocker fields: a limit row's scope hash, a
 * pause window's digest, a connection's id), resolved here against the page's own copy of the file. What a reference
 * no longer finds is said so ("a limit row no longer in the file"), never guessed. An operator sees names (a limit's
 * scope, a window's scope, what a person called a login); a viewer the kind of thing, and a login's id; an agent (`role: "agent"`) the
 * kind and the page, and a login's id where a provider has more than one, never an operator's words.
 */
import { DEFAULT_AGENT, JOB_AGENTS } from "@edgehero/pi-dispatch/agents";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { namedOn, passedParts } from "../login-how.mjs";
import { DEFER_DUE_SENTENCE, DEFER_SIZE_LOGIN_SENTENCE, DEFER_TIME_MAX_MS, DEFER_WHYS, DEFER_WHY_RE } from "@edgehero/pi-dispatch/defer-reasons";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { UPGRADE_VERSION_RE } from "@edgehero/pi-dispatch/setup-contract";
import { compareVersions } from "@edgehero/pi-dispatch/updates";
import { hash16 } from "@edgehero/pi-dispatch/fleet-lease";
import { pauseWindowDigest } from "@edgehero/pi-dispatch/pause-windows";
import { faultId, faultNoun } from "../faults-view.mjs";
import { creditNeedsPerson, creditShut } from "@edgehero/pi-dispatch/plan-credit";
import { subscriptionResetSentence } from "../model-words.mjs";
import { NO_EXPLANATION } from "../words.mjs";
import { html } from "./html.mjs";
import { pageHref } from "./kit.mjs";
import { PAGE_PATHS } from "./addresses.mjs";
import { creditUntilOf, creditWhyOf } from "./panels/plan-credit-parts.mjs";
import { PAUSED_UNKNOWN_TEXT, WAIT_BUCKET_WORDS, exactTimeHtml, machineWords, utcText } from "./panels/common.mjs";

// ── Parts ──────────────────────────────────────────────────────────────────────────────────────────────────────────────

const t = (text) => ({ t: text });
const code = (text) => ({ code: text });
const time = (ms) => ({ time: ms });
const instantOf = (ms) => (Number.isSafeInteger(ms) && ms >= 0 && ms <= DEFER_TIME_MAX_MS ? ms : null);
const nameOf = (value) => (typeof value === "string" && value !== "" ? value : null);

/** Parts as html: text escaped, a name in the code face, an instant as the console's `<time>`. */
export function partsHtml(parts) {
	return html`${(Array.isArray(parts) ? parts : []).map((p) => (p?.time !== undefined ? exactTimeHtml(p.time) : p?.code !== undefined ? html`<span class="code">${p.code}</span>` : p?.t ?? ""))}`;
}

/**
 * What a person can do, as html: each page lever a link where `href(page, query)` finds the page for the reader (a
 * page the role cannot open is left out), a command in the code face for an operator, `null` where nothing is left.
 */
export function leversHtml(levers, { href, operator = false } = {}) {
	const links = [];
	for (const lever of Array.isArray(levers) ? levers : []) {
		if (lever?.kind === "page") {
			const base = typeof href === "function" ? href(lever.page, lever.query ?? null) : null;
			if (typeof base !== "string") continue;
			links.push(html`<a class="link" href="${lever.anchor ? `${base}#${lever.anchor}` : base}">${lever.label}</a>`);
		} else if (lever?.kind === "cli" && operator) {
			links.push(html`${lever.label}: <span class="code">${lever.command}</span> on its machine`);
		}
	}
	return links.length === 0 ? null : html`<span class="wl__do">${links.map((l, i) => html`${i === 0 ? null : ", "}${l}`)}</span>`;
}

/** Parts as plain text: a time as `YYYY-MM-DD HH:MM UTC`, as the console's `<time>` reads without its script. */
export function partsText(parts) {
	return (Array.isArray(parts) ? parts : []).map((p) => (p?.time !== undefined ? utcText(p.time) : p?.code ?? p?.t ?? "")).join("");
}

// ── Why: the worker's sentence ─────────────────────────────────────────────────────────────────────────────────────────

/** The machine a job is for alone and that is gone, as the reader says it (`goneHostOf`, read-model.mjs), or null. */
const goneHostIn = (row) => (typeof row?.queue === "string" ? nameOf(row?.goneHost) : null);

/** A sentence placeholder from a row, or null where the row does not hold it by its rule. */
function placeholder(row, key) {
	if (key === "until") {
		const at = instantOf(row.untilAt) ?? instantOf(row.dueAt);
		return at === null ? null : time(at);
	}
	if (key === "due") {
		const at = instantOf(row.dueAt);
		return at === null ? null : time(at);
	}
	if (key === "attempt" || key === "attempts") return Number.isSafeInteger(row[key]) && row[key] > 0 ? t(String(row[key])) : null;
	if (key === "host" || key === "holder" || key === "endpoint") return nameOf(row[key]) === null ? null : t(row[key]);
	return null;
}

/** `sentence` with each `{placeholder}` filled from `row`, as parts, or null when one is missing. */
/** The worker's sentence for the recorded reason `why` (`DEFER_WHYS`), in a page's words (`machineWords`). */
export const waitSentence = (why) => machineWords(DEFER_WHYS[why].sentence);

function filled(sentence, row) {
	const parts = [];
	for (const [i, piece] of sentence.split(/\{([a-z]+)\}/).entries()) {
		if (i % 2 === 0) {
			if (piece !== "") parts.push(t(piece));
			continue;
		}
		const value = placeholder(row, piece);
		if (value === null) return null;
		parts.push(value);
	}
	return parts;
}

/**
 * Why a waiting job waits, as parts: a job past its due says so (`DEFER_DUE_SENTENCE`) whatever it recorded; else the
 * worker's sentence for its recorded reason, filled from the row; a sentence whose placeholder the row lacks says its
 * bucket's title instead; a reason this console does not know is its token with `NO_EXPLANATION`. Null for no row.
 * The one wording the console's rows, the cancel preview, the chat and the pi tools all draw.
 *
 * Issue #1361: a job for one machine that is gone (the reader's `goneHost`) says where it is, after the reason it recorded if it
 * recorded one: only that machine takes a job from its own queue, so it waits for no slot.
 */
export function waitWhy(row) {
	if (row === null || typeof row !== "object") return null;
	if (goneHostIn(row) !== null) {
		const { goneHost: _gone, ...before } = row;
		const reason = typeof row.why === "string" && row.bucket !== "due" ? waitWhy(before) : null;
		return [...(reason === null ? [] : [...reason, t(". ")]), t("It is in "), code(row.queue), t(", whose machine does not answer")];
	}
	if (row.pausedUnknown === true) return [t(PAUSED_UNKNOWN_TEXT)];
	const why = typeof row.why === "string" && DEFER_WHY_RE.test(row.why) ? row.why : null;
	if (row.bucket === "due") {
		const line = filled(DEFER_DUE_SENTENCE, row);
		if (line !== null) return line;
	} else if (why !== null && row.known === true && Object.hasOwn(DEFER_WHYS, why)) {
		const line = filled(why === "size-never-fits" && typeof row.connection === "string" ? machineWords(DEFER_SIZE_LOGIN_SENTENCE) : waitSentence(why), row);
		if (line !== null) return why === "subscription-quota" || why === "subscription-reserve" || why === "agent-limit" ? [...line, t(`. ${subscriptionResetSentence(row.resetAt).slice(0, -1)}`)] : line;
	} else if (why !== null && row.known === false) {
		return [t("Recorded reason: "), code(why), t(`, ${NO_EXPLANATION}`)];
	}
	return [t(WAIT_BUCKET_WORDS[Object.hasOwn(WAIT_BUCKET_WORDS, row.bucket) ? row.bucket : "none"].title)];
}

// ── What holds it ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** A model's limit as a short phrase, by `DEFER_MODEL_BLOCKERS`. */
const MODEL_LIMIT_WORDS = Object.freeze({
	cooldown: "cooling down",
	window: "its dollar window is full",
	endpoint: "every endpoint slot taken",
	"subscription-quota": "subscription used up",
	"subscription-reserve": "subscription at its reserve",
	"subscription-auth": "sign-in renewing",
	"subscription-owner": "its subscription's machine is away",
	"subscription-usage": "the worker could not read its plan's usage",
	"login-signed-out": "its login is signed out",
	"agent-limit": "its agent's plan is full",
	"agent-busy": "its agent is at work",
	"agent-trial": "its agent is being tried out",
	"other-class": "another billing kind, never moved to",
	unavailable: "cannot run on this machine",
});

/** The most models a wait names before it counts the rest. */
export const WAIT_MODELS_SHOWN = 4;

/** The limit row a record names by its scope's hash, from the snapshot's scoped limits, or null. */
function limitRowOf(row, ctx) {
	if (typeof row.scope !== "string") return null;
	const rows = Array.isArray(ctx?.limits) ? ctx.limits : [];
	return rows.find((r) => typeof r?.scope === "string" && hash16(r.scope) === row.scope) ?? null;
}

/** The pause window a record names by its digest, from the snapshot's parsed windows, or null. */
function windowOf(row, ctx) {
	if (typeof row.window !== "string") return null;
	const windows = Array.isArray(ctx?.windows) ? ctx.windows : [];
	return windows.find((w) => pauseWindowDigest(w) === row.window) ?? null;
}

/** The machine that keeps the login a wait names: only that one ever holds a job on it, but where the job waits to be taken there (`owner`). */
export const loginMachine = (row) => nameOf(row.why === "subscription-owner" ? row.owner : row.host);
/**
 * The subscription connection a record names, from the snapshot's subscription status, or null: its owner's row before
 * a row another host published of it (`other-host`, issue #1340), whose state and quota are that host's view.
 *
 * Issue #1605: an id is a login's name on its own machine, and two machines may each have one of that name. So it is the one on the
 * machine the wait is about, and where a record names no machine and two would do, neither.
 */
function connectionOf(row, ctx) {
	if (typeof row.connection !== "string") return null;
	const at = loginMachine(row);
	const rows = (Array.isArray(ctx?.connections) ? ctx.connections : []).filter((c) => c?.id === row.connection && (at === null || typeof c.ownerHost !== "string" || c.ownerHost === at));
	const own = rows.filter((c) => c.state !== "other-host");
	return at === null && new Set(own.map((c) => c.ownerHost)).size > 1 ? null : own[0] ?? rows[0] ?? null;
}

/** The waits that name the login a job runs on. */
export const LOGIN_WAITS = Object.freeze(["subscription-quota", "subscription-reserve", "subscription-auth", "subscription-usage", "subscription-owner", "login-signed-out"]);
/**
 * Whether a wait says which login it is for (issue #1605), and what of its credit (issue #1606): where its provider has more than one, its
 * plan includes a credit, or the worker recorded what only such a worker does. With one login and no credit the words stay what they were.
 */
function loginNamed(row, ctx) {
	if (!LOGIN_WAITS.includes(row.why) || typeof row.connection !== "string") return false;
	if (row.why === "login-signed-out" || row.why === "subscription-owner" || row.payer === "credit") return true;
	const c = connectionOf(row, ctx);
	if (c === null) return creditSaidOf(row, ctx) !== null;
	const others = (Array.isArray(ctx?.connections) ? ctx.connections : []).some((other) => other?.provider === c.provider && other.state !== "other-host" && (other.id !== c.id || other.ownerHost !== c.ownerHost));
	return others || (c.credit !== null && typeof c.credit === "object") || creditSaidOf(row, ctx) !== null;
}
/** A login as this reader knows it: the name a person gave it for an operator, its id for everyone else. */
function loginPart(row, ctx) {
	const name = ctx?.role === "operator" ? (ctx.names?.get(`${loginMachine(row)}\0${row.connection}`) ?? null) : null;
	return name === null ? code(row.connection) : t(name);
}
/**
 * Why the credit that comes with the full plan did not help (`creditWhyOf`), or null. A plan with no credit says nothing of it, unless the
 * job's automation is marked to use one: then that none is set up is why it waits.
 */
function creditSaidOf(row, ctx) {
	if (row.why !== "subscription-quota" || typeof row.credit !== "string") return null;
	const credit = connectionOf(row, ctx)?.credit;
	if ((row.credit === "none" || credit === null) && triggerOf(row, ctx)?.planCredit !== true && row.payer !== "credit") return null;
	const until = row.payer === "credit" ? instantOf(row.resetAt) : creditUntilOf(row.credit, credit);
	return creditWhyOf(row.credit, { until, left: credit?.left ?? null, now: Number.isFinite(ctx?.now) ? ctx.now : null });
}
const CREDIT_NEEDS = Object.freeze(["count-unknown", "key-missing", "key-shared", "key-refused"]);
/** Whether only a person opens the credit a run is held to: the worker's own rule, unless what it lacked has been put right since. */
const creditByPerson = (row, ctx) => row.payer === "credit" && row.why === "subscription-quota" && creditNeedsPerson(row)
	&& !(CREDIT_NEEDS.includes(row.credit) && ((credit) => credit !== null && typeof credit === "object" && creditShut(credit) === null)(connectionOf(row, ctx)?.credit ?? null));

const LOGIN_STATES = Object.freeze({ "reauth-required": ", which needs signing in again", "refresh-uncertain": ", whose renewal is uncertain" });
/** The login a job waits for, as a line of its own: "Waits for Claude, work". Null where the words name none (`loginNamed`). */
const signedInAgain = (row, ctx) => row.why === "login-signed-out" && waitNeedsPerson(row, ctx) === null;
function loginLine(row, ctx) {
	if (goneHostIn(row) !== null || row.bucket === "due" || !loginNamed(row, ctx)) return null;
	const login = loginPart(row, ctx);
	// Issue #1734: somebody signed in since the worker wrote it down, so it waits for nobody.
	if (row.why === "login-signed-out") return [t(signedInAgain(row, ctx) ? "Goes on within minutes, signed in again to " : "Waits for a person to sign in to "), login];
	if (row.why === "subscription-owner") return [t("Waits for the machine that keeps "), login, ...(nameOf(row.owner) === null ? [] : [t(", "), t(row.owner)])];
	if (row.payer === "credit") return [t("Waits for the included credit of "), login];
	return [t("Waits for "), login];
}

/** Issue #1746: of a full plan nobody knows the end of, when one run tries it again. A person's words: an agent reads the kind alone. */
function tryPart(row, c, until, ctx) {
	const next = c?.quota?.retestAt;
	if (row.why !== "subscription-quota" || row.payer === "credit" || until !== null || ctx?.role === "agent" || c?.quota?.state !== "exhausted" || !(instantOf(next) > ctx?.now)) return [];
	return [t(", which did not say until when. The next try is at "), time(next)];
}

/** The trigger a record names by its index in the triggers file, or null. */
function triggerOf(row, ctx) {
	if (!Number.isSafeInteger(row.trigger)) return null;
	const rows = Array.isArray(ctx?.triggers) ? ctx.triggers : [];
	return rows.find((x) => x?.index === row.trigger) ?? null;
}

/** Whether the reader may see an operator's names (a limit's scope, a window's scope, a trigger's id). */
const sees = (ctx) => ctx?.role === "operator";

/**
 * The models a model or subscription wait looked at, each with what held it and until when, at most `WAIT_MODELS_SHOWN`.
 * `signInByPerson`: the wait's connection needs a person to sign in again (issue #1340), so a model its sign-in holds is
 * not said to be renewing, and has no time it frees up.
 */
function modelsParts(models, { signInByPerson = false } = {}) {
	const shown = models.slice(0, WAIT_MODELS_SHOWN);
	const parts = [];
	shown.forEach((m, i) => {
		if (i > 0) parts.push(t("; "));
		const byPerson = signInByPerson && m.blocker === "subscription-auth";
		parts.push(code(m.ref), t(` ${byPerson ? "its sign-in must be renewed" : MODEL_LIMIT_WORDS[m.blocker] ?? m.blocker}`));
		if (m.freeAt !== null && !byPerson && m.blocker !== "other-class" && m.blocker !== "unavailable") parts.push(t(" until "), time(m.freeAt));
	});
	if (models.length > shown.length) parts.push(t(`; and ${models.length - shown.length} more`));
	return parts;
}

/** How a wait's models are introduced, by how they were chosen. */
function modelsLead(strategy) {
	return strategy === "random" ? "Its pool: " : strategy === "failover" ? "Its models in order: " : strategy === "role" ? "Its role's model: " : "Its model: ";
}

/** Memory in MiB as a person reads it: whole GiB where it is one, else MiB (issue #1338). */
const memWords = (mib) => (mib % 1024 === 0 ? `${mib / 1024} GiB` : `${mib} MiB`);
/** CPUs in hundredths as a person reads them: "2 CPUs", "1.5 CPUs", "1 CPU". */
const cpuWords = (centi) => `${centi / 100} ${centi === 100 ? "CPU" : "CPUs"}`;

/**
 * Issue #1338: a size that fits no slot, said with its numbers: what the job needs in the dimension that does not fit and
 * the host's limit for it, its whole job budget or its project's share of it. Null for a record without them (an older
 * worker's), which keeps the sentence alone.
 */
function misfitParts(row) {
	if (!Number.isSafeInteger(row.memMiB) || !Number.isSafeInteger(row.cpuCenti) || !Number.isSafeInteger(row.fitLimit)) return null;
	if (row.fit !== "memory" && row.fit !== "cpu") return null;
	const words = row.fit === "memory" ? memWords : cpuWords;
	const need = row.fit === "memory" ? `${memWords(row.memMiB)} of memory` : cpuWords(row.cpuCenti);
	const host = nameOf(row.host);
	const where = row.fitBy === "share" ? (host === null ? "its project's share of this machine" : `its project's share of ${host}`) : row.fitBy === "host" ? (host === null ? "this machine's job budget" : `${host}'s job budget`) : null;
	if (where === null) return null;
	return [t(`Needs ${need}; ${where} gives at most ${words(row.fitLimit)}`)];
}

/** What a newer pi-dispatch wrote, by the record's `newer` word (issue #1339). */
const NEWER_WORDS = Object.freeze({
	"job-data": "Its job data",
	triggers: "The triggers file",
	settings: "The settings overlay",
	"pause-windows": "The pause windows file",
	question: "A question record or the triggers file",
	checkpoint: "Its run's checkpoint",
	"run-record": "Its previous attempt's run record",
	"model-policy": "The random model policy",
	logins: "The record of which logins the run uses",
	"local-event": "Its local event's record",
	council: "Its council's record",
	given: "What its task was given",
});

/**
 * Issue #1339: what is newer than the host, said with what the record knows: the kind, the version it declares and the
 * one the host reads where the gate knew them ("version not known" where it did not), and the release the host runs.
 * Null for a record that names no kind (an older worker's), which keeps the host alone.
 */
function newerParts(row) {
	if (typeof row.newer !== "string" || !Object.hasOwn(NEWER_WORDS, row.newer)) return null;
	const host = nameOf(row.host);
	const versions = Number.isSafeInteger(row.declared) && Number.isSafeInteger(row.reads) ? ` (version ${row.declared}; this machine reads up to ${row.reads})` : ", version not known";
	const release = nameOf(row.release) === null ? null : t(`. ${host === null ? "This machine" : host} runs pi-dispatch ${row.release}`);
	return [t(`${NEWER_WORDS[row.newer]} was written by a newer pi-dispatch${versions}`), ...(release ? [release] : [])];
}

/** A place in line in words: "first in line", "2nd in line", "11th in line". */
function placeText(place) {
	if (place === 1) return "first in line";
	const tens = place % 100;
	const suffix = tens >= 11 && tens <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[place % 10] ?? "th");
	return `${place}${suffix} in line`;
}

/**
 * Issue #1394: a named lock's wait, as parts: the lock (its name to an operator, who wrote it; the kind to anyone else),
 * who holds it where the record says (a run id, never a host), its place in line, when it gives up, and that it holds no
 * project slot while it waits. A record with no holder says why there is none: the lock is free with older jobs first, or
 * the lock store or the job's triggers file could not be read.
 */
function lockParts(row, ctx) {
	const name = nameOf(row.lock);
	const head = name === null ? [t("A named lock, not known yet")] : sees(ctx) ? [t("The lock "), code(name)] : [t("A named lock")];
	const holder = nameOf(row.holder);
	const place = Number.isSafeInteger(row.place) && row.place >= 1 ? row.place : null;
	const who = holder !== null ? [t(", held by run "), code(holder)] : place !== null ? [t(", free with older jobs ahead")] : name !== null ? [t(", who holds it is not known: the lock store did not answer")] : [t(": the worker has not yet read its triggers file whole")];
	const line = place !== null ? [t(`; ${placeText(place)}`)] : [];
	const giveUp = instantOf(row.giveUpAt) !== null ? [t("; gives up at "), time(row.giveUpAt)] : [];
	return [...head, ...who, ...line, ...giveUp, t("; it holds no project slot while it waits")];
}

/** A host budget's verdict word in plain words. */
const BUDGET_WORDS = Object.freeze({ memory: "memory", cpu: "CPU", count: "the number of jobs", share: "its project's share", "running-here": "jobs already running here", unseeded: "a budget not read yet", budget: "the budget" });

/** How often a job held by a machine's budget asks again (the worker's `BUDGET_RECHECK_MS`; a test holds the two together). */
export const BUDGET_ASKS_AGAIN = "Asks again about every 9 seconds and keeps its place";

/**
 * What a job that waits for a machine's budget is short of (issue #1610), one sentence for every page that lists it: its memory, its
 * CPUs, its project's share, or the number of jobs that may run there (`PI_CONCURRENCY`), which room for a smaller job does not raise.
 */
export function budgetShortText(row) {
	const why = Object.hasOwn(BUDGET_WORDS, row?.budgetWhy ?? "") ? row.budgetWhy : null;
	if (why === null) return "What it is short of was not recorded";
	if (why === "running-here") return "Another pickup of it still runs there";
	if (why === "unseeded") return "The machine has not yet read which jobs run there";
	if (why === "count") return "All of its job slots are taken (PI_CONCURRENCY), whatever memory and CPUs are free";
	return `Short of ${BUDGET_WORDS[why]}`;
}

/**
 * What holds the job, as parts, or null where the record names nothing more than its sentence says: a host, a run or an
 * endpoint a sentence already names is not said twice, and a job past its due (the record describes an earlier wait) has
 * none.
 */
function blockerOf(row, ctx) {
	const why = row.why;
	if (row.bucket === "due" || goneHostIn(row) !== null) return null;
	// Issue #1340: a subscription wait names its subscription first, and its state, since #1304 writes the models it held
	// on every such wait too: a sign-in only a person can renew must never read as one renewing itself. A pool's or a
	// list's other models follow, where there are others.
	if (why === "subscription-owner" && typeof row.connection === "string") return [...loginLine(row, ctx), ...(nameOf(row.owner) === null ? [t(", which none that could be read does")] : [])];
	if (LOGIN_WAITS.includes(why) && typeof row.connection === "string") {
		const c = connectionOf(row, ctx);
		const signInByPerson = c?.state === "reauth-required" || c?.state === "refresh-uncertain";
		const state = LOGIN_STATES[c?.state] ?? "";
		const line = loginLine(row, ctx), credit = creditSaidOf(row, ctx), ends = instantOf(row.giveUpAt), until = instantOf(row.resetAt);
		// An agent reads the kind; a person the connection's id, as Connections names it.
		const head = line === null ? (ctx?.role === "agent" ? [t(`A subscription${state}`)] : [t("Subscription "), code(row.connection), t(state), ...tryPart(row, c, until, ctx)])
			: [...line, ...(why === "login-signed-out" ? [] : [t(state)]), ...(why === "subscription-reserve" ? [t(", which is at its reserve")] : []), ...(until === null || signInByPerson ? [] : [t(" until "), time(until)]),
				...tryPart(row, c, until, ctx), ...(row.payer === "credit" ? [t(". This run never moves to the plan")] : []),
				...(credit === null ? [] : [t(`. ${credit.words}`), ...(credit.at === null || credit.at === until ? [] : [t(`; ${credit.opens} `), time(credit.at)])]),
				...(ends === null || signedInAgain(row, ctx) ? [] : [t(". If nobody does that, the job ends at "), time(ends)])];
		const passed = ctx?.role === "agent" ? [] : passedParts(row.passed, { now: Number.isFinite(ctx?.now) ? ctx.now : null });
		// Each other login as a page names one: what a person called it, else its id as it is written. A login this machine has with no name is not called what another one's is.
		const known = passed.length === 0 || ctx?.role !== "operator" ? [] : [...(ctx.names ?? [])].map(([key, name]) => { const [host, id] = key.split("\0"); return { host, id, name }; }).concat((ctx.connections ?? []).map((one) => ({ host: one?.ownerHost, id: one?.id, name: null })));
		if (passed.length > 0) head.push(t(". Of the others, "), ...passed.map((part) => (part.text !== undefined ? t(part.text) : part.at !== undefined ? time(part.at) : ((name) => (name === null ? code(part.login) : t(name)))(namedOn(known, part.login, loginMachine(row))))));
		const others = Array.isArray(row.models) && row.models.length > 1 ? [t(`; ${modelsLead(row.strategy).toLowerCase()}`), ...modelsParts(row.models, { signInByPerson })] : [];
		return [...head, ...others];
	}
	if (Array.isArray(row.models) && row.models.length > 0) return [t(modelsLead(row.strategy)), ...modelsParts(row.models)];
	if (why === "scope-repo" || why === "scope-folder" || why === "scope-project" || (why === "chained" && typeof row.scope === "string")) {
		if (typeof row.scope !== "string") return null;
		const limit = limitRowOf(row, ctx);
		const ceiling = Number.isSafeInteger(row.limit) ? t(`, ${row.limit} at once`) : null;
		// A page that did not read the limits (`ctx.limits` absent) says the kind, never "no longer in the file".
		if (limit === null && Array.isArray(ctx?.limits)) return [t("A limit row no longer in the file"), ...(ceiling ? [ceiling] : [])];
		if (limit === null) return [t(why === "scope-project" ? "Its project's limit" : "A limit on its repository or folder"), ...(ceiling ? [ceiling] : [])];
		return sees(ctx) ? [t("The limit "), code(limit.scope), ...(ceiling ? [ceiling] : [])] : [t(why === "scope-project" ? "Its project's limit" : "A limit on its repository or folder"), ...(ceiling ? [ceiling] : [])];
	}
	if (why === "pause-window") {
		if (typeof row.window !== "string") return null;
		const w = windowOf(row, ctx);
		// A dispatcher's decision or step waits here too (issue #1586), and it runs on neither.
		if (w === null && !Array.isArray(ctx?.windows)) return [t("A pause window")];
		if (w === null) return [t("A pause window no longer in this console's copy of the file")];
		return sees(ctx) ? [t("The pause window "), code(w.scope), t(` ${w.from} to ${w.to} ${w.tz ?? "UTC"}`)] : [t(w.scope === "*" ? "A pause window over everything" : "A pause window over its repository or folder")];
	}
	// Issue #1340: a dispatcher's id is an operator's name, as a trigger's is (`sees`); a person's link still opens that
	// dispatcher (as a trigger's opens it by index), an agent's opens the list.
	if (why === "dispatcher-paused" && nameOf(row.dispatcher) !== null) return sees(ctx) ? [t("Dispatcher "), code(row.dispatcher), t(", paused by a person")] : [t("Its dispatcher, paused by a person")];
	// Issue #1580: what it waits for, by the fault's own row; without one the sentence says enough. The kind alone to anyone but an operator.
	if (why === "fault") {
		const fault = (ctx?.faults ?? []).find((one) => one.id === row.fault) ?? null;
		return fault === null ? null : [t(faultNoun(fault, { viewer: !sees(ctx) }))];
	}
	if (why === "host-budget") return [t(`${Object.hasOwn(BUDGET_WORDS, row.budgetWhy ?? "") ? `${budgetShortText(row)}. ` : ""}${BUDGET_ASKS_AGAIN}`)];
	// Issues #1338 and #1339: the numbers a size needs, and what is newer, where the record names them.
	if (why === "size-never-fits") {
		// Issue #1605: and the login it runs on, where only this machine has it. An agent reads that and not its name.
		if (typeof row.connection !== "string") return misfitParts(row);
		const size = misfitParts(row);
		return [...(size === null ? [] : [...size, t("; ")]), ...(ctx?.role === "agent" ? [t("its login")] : [t(size === null ? "Login " : "login "), loginPart(row, ctx)]), t(" is on this machine alone")];
	}
	if (why === "given-host") return nameOf(row.owner) === null ? null : [t("Machine "), code(row.owner), t(" has a file this task was given, and does not answer or does not have its disk now. Start it or mount the disk, or take the file away on the task's page")];
	if (why === "newer-release") return newerParts(row) ?? (nameOf(row.host) !== null ? [t("Machine "), code(row.host)] : null);
	if (why === "lock-busy") return lockParts(row, ctx);
	if (why === "wait-supersede" && nameOf(row.holder) !== null) return [t("Run "), code(row.holder)];
	if (why === "wait-unclear" && Number.isSafeInteger(row.streak)) return [t(`Its wait check answered unreadably ${row.streak} ${row.streak === 1 ? "time" : "times"} in a row`)];
	if ((why === "wait-hold" || why === "wait-after" || why === "wait-unclear" || why === "wait-throttled" || why === "wait-aborted") && triggerOf(row, ctx) !== null && sees(ctx)) {
		const trig = triggerOf(row, ctx);
		return [t("The wait check of trigger "), code(automationName(trig, trig.index, () => nameOf(trig.id) ?? `#${trig.index + 1}`))];
	}
	return null;
}

// ── When it frees up ───────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * When the block lifts, where something says when, or null: a window's or a date's end, a retry's next attempt, a model
 * wait's earliest freeing model, a subscription's known reset. Never a polling deadline described as a reset.
 */
function freeAtOf(row) {
	const why = row.why;
	if (why === "pause-window" || why === "wait-after" || why === "deferred-start" || why === "retry" || why === "local-event-debounce") return instantOf(row.untilAt) ?? instantOf(row.dueAt);
	if (Array.isArray(row.models) && row.models.length > 0) {
		const known = row.models.filter((m) => m.blocker !== "other-class" && m.blocker !== "unavailable").map((m) => m.freeAt).filter((v) => instantOf(v) !== null);
		if (known.length > 0) return Math.min(...known);
	}
	return instantOf(row.resetAt);
}

// ── What a person can do ───────────────────────────────────────────────────────────────────────────────────────────────

/** A link to a page that changes the block. `page` is a console page name; `query` and `anchor` optional. */
const page = (label, name, query = null, anchor = null) => ({ kind: "page", label, page: name, ...(query ? { query } : {}), ...(anchor ? { anchor } : {}) });
/** A command a person runs on a host. */
const cli = (label, command) => ({ kind: "cli", label, command });

// Issue #1359: its Edit tab, where the fields that make it wait are changed.
const editTrigger = (row) => (Number.isSafeInteger(row.trigger) ? [page("Edit its trigger", "trigger-edit", { index: row.trigger })] : []);
const hostPage = (row) => (nameOf(row.host) !== null ? [page(`Open ${row.host}`, "host", { name: row.host })] : [page("Open Fleet", "fleet")]);
const holderRun = (row) => (nameOf(row.holder) !== null ? [page("Open the run it waits for", "run", { id: row.holder })] : []);
const limits = page("Change the limit", "settings-defaults", null, "p-wdfc-xlim");
/**
 * Issue #1361: where the limit of a full machine budget is changed. A project's share of a machine is a scoped limit; the machine's own
 * memory, CPUs and number of jobs are its Settings, which only an operator opens; a budget not read yet has no limit to change.
 */
const budgetLimit = (row, ctx) => (row.budgetWhy === "share" || nameOf(row.host) === null ? [limits] : sees(ctx) && row.budgetWhy !== "running-here" && row.budgetWhy !== "unseeded" ? [page("Change the limit", "host-settings", { name: row.host }, "p-whsc-f2")] : []);
const pauseWindows = page("Edit the pause windows", "settings-defaults", null, "p-wdfc-xwin");
const models = page("See the models", "models-all", null, "p-wm2-pools");
/**
 * Issue #1751: what helps a job that a full plan's credit can't carry, by why it can't: its automation's own switch, or the credit on
 * Subscriptions. A dollar limit helps the next jobs alone, and says so: this one keeps the limit it was queued with. Nothing helps a run that began on the plan: it never changes what pays for it.
 */
const CREDIT_SPEND = Object.freeze({ "no-limit": "Give its next jobs a dollar limit", "too-little-left": "Lower its next jobs' limit", "turned-off": "Let it use the credit", "not-marked": "Let it use the credit" });
const creditHelp = (row) => [
	...(Object.hasOwn(CREDIT_SPEND, row.credit ?? "") && Number.isSafeInteger(row.trigger) ? [page(CREDIT_SPEND[row.credit], "trigger-edit", { index: row.trigger }, "p-waec-spend")] : []),
	...(CREDIT_NEEDS.includes(row.credit) ? [page("Put its credit right", "connections-subscriptions", null, "p-wlgc-credit")] : ["used-up", "provider-closed", "too-little-left"].includes(row.credit) ? [page("See its credit", "connections-subscriptions", null, "p-wlgc-credit")] : []),
];
/** Issue #1337: where a person clears a model's cooldown. */
const cooldowns = page("Clear a cooldown", "models-all", null, "p-wm2-cool");
/** Issue #1336: where a person starts a held job now: its own run page, which draws the button. */
const startNowPage = (row) => (typeof row.jobId === "string" && row.jobId !== "" ? [page("Open its run", "run", { id: row.jobId })] : []);
const subscriptions = page("See the subscription", "connections-subscriptions");

/**
 * Each reason's entry: `short`, a phrase after a count on In line ("3 held on a wait check"); `selfClears`, whether the
 * block lifts with no one doing anything; `levers(row)`, what a person can do. Every key of `DEFER_WHYS` is here (a
 * test holds it), so a new reason must say these before it ships.
 */
/** The agent such a job waits for, by its name while there is one it can be: a waiting row keeps the reason, and not whose. */
const OTHERS = JOB_AGENTS.filter((name) => name !== DEFAULT_AGENT), THEIR_AGENT = OTHERS.length === 1 ? agentLabel(OTHERS[0]) : "their agent";
export const WAIT_REASONS = Object.freeze({
	"local-event-debounce": { short: "collecting events", selfClears: true, levers: () => [] },
	"workspace-unseeded": { short: "waiting for its machine to start", selfClears: true, levers: hostPage },
	"workspace-orphan": { short: "waiting for an old container to let go of its folder", selfClears: true, levers: hostPage },
	canary: { short: "behind the model canary", selfClears: true, levers: () => [] },
	"pause-window": { short: "in a pause window", selfClears: true, levers: () => [pauseWindows] },
	// Issue #1580: what stopped other runs would stop these too. It is tried by itself, and the request on Needs you says what it is.
	fault: { short: "waiting for a fault to be over", selfClears: true, levers: (row) => [page("See the fault", "fault", faultId(row.fault) === null ? null : { id: row.fault })] },
	"dispatcher-paused": { short: "on a paused dispatcher", selfClears: false, levers: (row, ctx) => [page("Resume the dispatcher", "dispatchers", nameOf(row.dispatcher) === null || ctx?.role === "agent" ? null : { id: row.dispatcher })] },
	// Issue #1338: the project's size and its share of the host are both its row in the scoped limits; another host is Fleet. Its trigger may set the size too (issue #1610).
	"size-never-fits": { short: "too big for this machine", selfClears: false, levers: (row) => [...hostPage(row), page(row.fitBy === "share" ? "Change its project's size or share" : "Change its project's size", "settings-defaults", null, "p-wdfc-xlim"), ...editTrigger(row), typeof row.connection === "string" ? subscriptions : page("See the other machines", "fleet")] },
	"host-slot": { short: "waiting for a job slot", selfClears: true, levers: (row) => [...hostPage(row), page("Change the slots", "settings-defaults", null, "p-wdfc-xall")] },
	"scope-folder": { short: "on a busy folder", selfClears: true, levers: (row) => (typeof row.scope === "string" ? [limits] : []) },
	"schedule-busy": { short: "behind their schedule's previous run", selfClears: true, levers: editTrigger },
	"scope-repo": { short: "on a full repository limit", selfClears: true, levers: () => [limits] },
	"scope-project": { short: "on a full project limit", selfClears: true, levers: () => [limits] },
	endpoint: { short: "on a busy model endpoint", selfClears: true, levers: () => [page("See the endpoints", "connections", null, "p-wcc-ends")] },
	"private-endpoint": { short: "on a busy private endpoint", selfClears: true, levers: () => [page("See the private endpoints", "connections", null, "p-wcc-private")] },
	"subscription-quota": { short: "on a used-up subscription", selfClears: true, levers: (row) => [subscriptions, ...creditHelp(row), models, ...(typeof row.connection === "string" ? [cli("Let one job try it now", `pi-dispatch auth trial ${row.connection}`)] : []), ...editTrigger(row)] },
	"login-choice": { short: "waiting until the login is known", selfClears: true, levers: () => [subscriptions] },
	// Issue #1605: only a person ends it, and then it goes on by itself.
	"login-signed-out": { short: "on a login that is signed out", selfClears: false, levers: (row) => [subscriptions, ...(typeof row.connection === "string" ? [cli("Sign it in there", `pi-dispatch auth login ${row.connection}`)] : [])] },
	"subscription-owner": { short: "waiting for their subscription's machine", selfClears: false, levers: () => [subscriptions] },
	"subscription-auth": { short: "on a sign-in that is renewing", selfClears: true, levers: () => [subscriptions] },
	"subscription-reserve": { short: "on a subscription at its reserve", selfClears: true, levers: (row) => [subscriptions, ...editTrigger(row)] },
	"subscription-usage": { short: "on a subscription whose usage the worker could not read", selfClears: true, levers: (row) => [subscriptions, ...(typeof row.connection === "string" ? [cli("Read it now", `pi-dispatch auth usage ${row.connection}`)] : [])] },
	// Issue #1843: an agent that is not pi, with its own sign-in and limits.
	"agent-limit": { short: `on the full plan of ${THEIR_AGENT}`, selfClears: true, levers: (row) => [models, ...editTrigger(row)] },
	"agent-busy": { short: `behind another job of ${THEIR_AGENT}`, selfClears: true, levers: () => [] },
	"agent-trial": { short: `waiting until ${THEIR_AGENT} is tried out`, selfClears: true, levers: () => [models] },
	"model-cooldown": { short: "on models cooling down", selfClears: true, levers: (row) => [models, cooldowns, ...editTrigger(row)] },
	"model-window": { short: "on a model's full dollar window", selfClears: true, levers: (row) => [limits, models, ...editTrigger(row)] },
	"model-selection": { short: "choosing a model", selfClears: true, levers: () => [] },
	"host-budget": { short: "on a full machine budget", selfClears: true, levers: (row, ctx) => [...hostPage(row), ...budgetLimit(row, ctx)] },
	"bundle-profile": { short: "waiting for a machine that serves their secrets", selfClears: false, levers: () => [page("See the secrets", "secrets")] },
	// Issue #1264: the host that is signed in to an MCP server they use is away, or full.
	"mcp-sign-in-host": { short: "waiting for the machine signed in to their MCP server", selfClears: false, levers: () => [page("See the MCP servers", "connections-mcp")] },
	// Issue #1311: the process that keeps this machine's model keys is not running, or its proxy does not let jobs reach it.
	"model-relay": { short: "waiting for their machine's model relay", selfClears: false, levers: hostPage },
	"private-endpoint-host": { short: "waiting for a machine with their endpoint", selfClears: false, levers: () => [page("See the private endpoints", "connections", null, "p-wcc-private")] },
	chained: { short: "chained after another run", selfClears: true, levers: holderRun },
	// Issue #1394: a named lock another job holds; it lifts when that job's container is gone.
	"lock-busy": { short: "waiting for a named lock", selfClears: true, levers: (row) => [...holderRun(row), page("See the locks", "locks", null, nameOf(row.lock) !== null ? `lock-${row.lock}` : null), ...editTrigger(row)] },
	// Issue #1309 part 3: a follow-up behind a person's own run, or any other job, of its issue or its pull request.
	"item-busy": { short: "behind another job of their issue", selfClears: true, levers: () => [] },
	"recovery-wait": { short: "recovering a run still running", selfClears: true, levers: holderRun },
	"recovery-retry": { short: "recovering a run, asking again", selfClears: true, levers: holderRun },
	"wait-after": { short: "held until a time", selfClears: true, levers: editTrigger },
	"wait-hold": { short: "held on a wait check", selfClears: true, levers: (row) => [...startNowPage(row), ...editTrigger(row)] },
	"wait-throttled": { short: "waiting for a check slot", selfClears: true, levers: startNowPage },
	"wait-supersede": { short: "behind another delivery", selfClears: true, levers: holderRun },
	"wait-aborted": { short: "with a stopped wait check", selfClears: true, levers: () => [] },
	"wait-unclear": { short: "on an unreadable wait check", selfClears: false, levers: (row) => [...startNowPage(row), ...editTrigger(row)] },
	"deferred-start": { short: "dated", selfClears: true, levers: startNowPage },
	"deferred-start-reread": { short: "dated, their item unread", selfClears: true, levers: () => [] },
	"podman-restart": { short: "waiting for Podman to restart", selfClears: true, levers: hostPage },
	"netns-keeper": { short: "waiting for the network keeper", selfClears: true, levers: hostPage },
	// Issue #1895: it goes on once that machine answers, or once a person takes the file away.
	"given-host": { short: "waiting for the machine that keeps a file they need", selfClears: false, levers: (row) => hostPage({ host: row.owner }) },
	"newer-release": { short: "waiting for their machine's upgrade", selfClears: false, levers: (row) => [...hostPage(row), page("See the update", "updates")] },
	retry: { short: "in retry backoff", selfClears: true, levers: () => [] },
});

/**
 * The reader's own buckets, for rows with no recorded reason (`readWaiting`'s `slot`, `paused`, `due`, `unknown`, `none`).
 * `selfClears` is null where the console does not know (issue #1340): a reason it cannot read, none recorded, or a pause
 * flag it could not read.
 */
const BUCKET_REASONS = Object.freeze({
	slot: { short: "waiting for a free slot", selfClears: true, levers: () => [page("Open Fleet", "fleet")] },
	paused: { short: "in a paused queue", selfClears: false, levers: () => [page("Resume it on Jobs", "jobs", null, "p-wjc-qall")] },
	due: { short: "due and not taken", selfClears: false, levers: () => [page("Open Fleet", "fleet")] },
	unknown: { short: "for a reason this console does not know", selfClears: null, levers: () => [] },
	// A row whose queue's paused flag was not read (issue #1036): no reason is unknown, the flag is.
	"slot-or-pause": { short: "on a queue whose pause could not be read", selfClears: null, levers: () => [page("Open Jobs", "jobs", null, "p-wjc-qall")] },
	none: { short: "with no reason recorded", selfClears: null, levers: () => [] },
	// Issue #1361: it starts once that machine is back, or once a person retires it, which moves its jobs. Its page has both.
	gone: { short: "for a machine that is gone", selfClears: null, levers: (row) => [page(`Open ${row.goneHost}, where Retire moves its jobs`, "host", { name: row.goneHost })] },
});

/** A row's entry: its recorded reason's, else its bucket's. */
function entryOf(row) {
	if (goneHostIn(row) !== null) return BUCKET_REASONS.gone;
	if (row?.pausedUnknown === true) return BUCKET_REASONS["slot-or-pause"];
	const why = typeof row?.why === "string" && row.known === true && Object.hasOwn(WAIT_REASONS, row.why) ? row.why : null;
	if (row?.bucket === "due") return BUCKET_REASONS.due;
	if (why !== null) return WAIT_REASONS[why];
	return BUCKET_REASONS[Object.hasOwn(BUCKET_REASONS, row?.bucket) ? row.bucket : "none"];
}

/** How long a used-up subscription with no known reset waits for its automatic retest (the worker's `SUBSCRIPTION_RETEST_MS`, pinned by a test). */
export const WAIT_RETEST_MS = 6 * 3_600_000;
/** How many wait checks in a row must answer unreadably before the job needs a person. */
export const WAIT_UNCLEAR_NEEDS_STREAK = 3;

/** The phrase In line counts a person-only wait under. */
const PERSON_SHORT = Object.freeze({ "included-credit": "on an included credit that a person must open", "subscription-sign-in": "on a sign-in a person must renew", "subscription-used": "on a subscription used up six hours or more", "wait-unclear": "on a wait check that keeps failing" });

/**
 * Issue #1298 (the owner's decision of 8 Dec): whether a waiting row is one only a person can clear, and which kind, else
 * null. ONE rule for Needs you, In line's words and the chat:
 *   - `subscription-sign-in`: its subscription's sign-in must be renewed by a person (`reauth-required`) or its renewal is
 *     uncertain (`refresh-uncertain`), or the worker itself waits for that (`login-signed-out`, issue #1605) and nothing read since
 *     says it was signed in;
 *   - `subscription-used`: its subscription is used up with no known reset and no trial a person has granted, and has
 *     been so for the automatic retest's six hours or longer (the status's `exhaustedSince`, issue #1340) with no trial
 *     claimed in them, so its retest, where it has one, did not clear it;
 *   - `included-credit`: its run started on the credit that comes with a plan and is held to it (issue #1606), and what closes that
 *     credit is a person's to put right: its key, its count, or the automation's mark or limit;
 *   - `wait-unclear`: its wait check answered unreadably `WAIT_UNCLEAR_NEEDS_STREAK` times in a row.
 * `ctx` is `waitContextOf`'s (the connections and the clock); without them nothing is judged person-only.
 */
export function waitNeedsPerson(row, ctx = {}) {
	if (goneHostIn(row) !== null) return null;
	if (row?.why === "wait-unclear") return Number.isSafeInteger(row.streak) && row.streak >= WAIT_UNCLEAR_NEEDS_STREAK ? "wait-unclear" : null;
	if (row !== null && typeof row === "object" && creditByPerson(row, ctx)) return "included-credit";
	if (row?.why === "login-signed-out") return typeof row.connection === "string" && connectionOf(row, ctx)?.state !== "connected" ? "subscription-sign-in" : null;
	if (typeof row?.connection !== "string" || typeof row.why !== "string" || !row.why.startsWith("subscription-")) return null;
	const c = connectionOf(row, ctx);
	// A run that is held to its plan's credit waits for that, whatever the plan does.
	if (c === null || row.payer === "credit") return null;
	if (c.state === "reauth-required" || c.state === "refresh-uncertain") return "subscription-sign-in";
	const q = c.quota ?? null;
	// Issue #1340: judged by how long the SUBSCRIPTION has been used up (`exhaustedSince`, kept across a retest that met
	// the limit again), never by the job's age: a job queued for hours meets a subscription refused a minute ago. A worker
	// that publishes no `exhaustedSince` (an older one) says nothing here, so nothing is claimed. And counted from a trial
	// claimed since (`trialClaimedAt`: a retest, or a person's trial, whose job may still be running, or ended without
	// an answer and is tried again six hours after its claim), so a retest under way is never called one that failed; a
	// retest that met the limit again drops its trial, and then the exhaustion's own start counts.
	const since = Number.isSafeInteger(q?.exhaustedSince) ? q.exhaustedSince : null;
	const from = since === null ? null : Math.max(since, Number.isSafeInteger(q?.trialClaimedAt) ? q.trialClaimedAt : since);
	const usedPastRetest = Number.isFinite(ctx?.now) && from !== null && from <= ctx.now && ctx.now - from >= WAIT_RETEST_MS;
	return row.why === "subscription-quota" && q?.state === "exhausted" && !Number.isSafeInteger(q.until) && q.trialAvailable !== true && usedPastRetest ? "subscription-used" : null;
}

/**
 * The whole explanation of one waiting row: `{ why, blocker, freeAt, nextLookAt, levers, selfClears, short }`. `why` and
 * `blocker` are parts (`blocker` null where the record names nothing more); `freeAt` when the block lifts where known;
 * `nextLookAt` when the worker asks again; `levers` what a person can do (pages, a command), each for every role but an
 * action, which the page adds where the role may act; `selfClears` whether it lifts with no one doing anything; `short`
 * the phrase In line counts it under. Null for no row.
 */
export function explainWait(row, ctx = {}) {
	if (row === null || typeof row !== "object") return null;
	const entry = entryOf(row);
	// Issue #1298: a wait only a person can clear says so wherever it is shown (Needs you counts the same ones).
	const person = waitNeedsPerson(row, ctx);
	return {
		why: waitWhy(row),
		blocker: blockerOf(row, ctx),
		// Issue #1340: a block only a person lifts has no time it lifts.
		freeAt: person === null && goneHostIn(row) === null ? freeAtOf(row) : null,
		nextLookAt: goneHostIn(row) === null ? instantOf(row.untilAt) ?? instantOf(row.dueAt) : null,
		levers: entry.levers(row, ctx),
		selfClears: person !== null ? false : entry.selfClears,
		short: person === null ? entry.short : PERSON_SHORT[person],
		...(person === null ? {} : { needsPerson: person }),
		...((line) => (line === null ? {} : { login: line }))(loginLine(row, ctx)),
		...((credit) => (credit === null || goneHostIn(row) !== null || row.bucket === "due" ? {} : { credit }))(creditSaidOf(row, ctx)),
	};
}

/** One job's wait in a few words, inside a sentence: the login it waits for where its words name one ("waits for Claude, work"), else its reason's phrase. */
export const waitShort = (ex) => (ex.login === undefined ? ex.short : partsHtml([t(`${ex.login[0].t.charAt(0).toLowerCase()}${ex.login[0].t.slice(1)}`), ...ex.login.slice(1)]));

/**
 * The top reasons among `rows`, `[{ short, count }]` by count then by first seen, at most `max`, and how many rows the
 * rest hold: In line's line under a bucket ("6 held on a wait check, 2 dated").
 */
export function topReasons(rows, max = 3, ctx = {}) {
	const counts = new Map();
	for (const row of Array.isArray(rows) ? rows : []) {
		const short = explainWait(row, ctx)?.short ?? entryOf(row).short;
		counts.set(short, (counts.get(short) ?? 0) + 1);
	}
	const sorted = [...counts].map(([short, count]) => ({ short, count })).sort((a, b) => b.count - a.count);
	return { top: sorted.slice(0, max), rest: sorted.slice(max).reduce((n, r) => n + r.count, 0) };
}

/**
 * What a page knows that a wait's references resolve against, from its snapshot: the scoped limits, the parsed pause
 * windows, the subscription connections and the triggers, and the reader's role (`operator` sees names, `viewer` and
 * `agent` the kind of thing).
 */
export function waitContextOf(s, role = "viewer", now = null, text = null) {
	const list = (value) => (Array.isArray(value) ? value : []);
	// A file read whole is the rows it holds; one that is not there (no path set on this console, or no file) or could not
	// be read is not known (null), and a reference into it is then said by its kind, never as "no longer in the file":
	// the worker may read a file this console does not.
	const rows = (read, key) => (Array.isArray(read?.[key]) ? read[key] : null);
	// Issue #1605: what a person called each login, from an operator's own read of it (`data.loginText`). Nobody else's words name one.
	const names = role !== "operator" ? null : new Map(list(text?.connections).flatMap((c) => (typeof c?.name === "string" && c.name !== "" ? [[`${c.ownerHost}\0${c.id}`, c.name]] : [])));
	return { role, now, ...(names === null || names.size === 0 ? {} : { names }), limits: rows(s?.scopedLimits, "limits"), windows: rows(s?.pauseWindows, "windows"), connections: list(s?.subscriptionAuth?.connections), triggers: list(s?.triggers?.triggers), faults: list(s?.faults?.rows) };
}

/**
 * What a row's sentence leaves out, as html to follow it on a page: what holds the job, when the first of a model wait's
 * models frees up, and what a person can do (`leversHtml`). `drop(lever)` leaves out a lever the row already draws as
 * its own button. `href(page, query)` finds a page for the reader; null where nothing is added.
 */
export function waitMoreHtml(row, { ctx = {}, href = () => null, operator = false, drop = () => false } = {}) {
	const ex = explainWait(row, ctx);
	if (ex === null) return null;
	const blocker = ex.blocker === null ? null : html`. ${partsHtml(ex.blocker)}`;
	// The sentence already says a window's or a date's end, and a subscription's reset; a model wait's earliest model is new.
	const free = ex.freeAt !== null && ex.freeAt !== ex.nextLookAt && Array.isArray(row.models) && row.models.length > 1 ? html`. The first frees up at ${exactTimeHtml(ex.freeAt)}` : null;
	const levers = leversHtml(ex.levers.filter((l) => !drop(l)), { href, operator });
	// An operator acts; a viewer, who cannot, is shown where an operator changes it.
	const lead = operator ? "What you can do" : "Where an operator changes it";
	return blocker === null && free === null && levers === null ? null : html`${blocker}${free}${levers === null ? null : html`. ${lead}: ${levers}`}`;
}

/** Every console page's address as a page table, for a page whose view carries none (`kit.pageHref`). */
export function waitLinksOf(paths) {
	return Object.freeze(Object.fromEntries(Object.entries(paths).map(([name, path]) => [name, { path }])));
}

/** Every page's address, for an agent's levers. */
const AGENT_LINKS = waitLinksOf(PAGE_PATHS);

/**
 * One waiting row for an agent (the fleet chat, the pi `dispatch_waiting`), as plain values: `says` the worker's
 * sentence, `holds` what holds it (by kind, never an operator's words: an agent's context is `role: "agent"`), `freeAt`
 * and `nextLookAt` as epoch ms, `selfClears`, and `canDo`, each a page's path or a command, with its label. Null for no
 * row. `login` (issue #1605): the login it waits for where its words name one, by its id and its machine, with what is left by its
 * machine's count of the credit its plan includes (issue #1606): `includedCredit: { leftMicros, closed }`, `leftMicros` null where that is not
 * known. Never the name a person gave it.
 */
export function waitForAgent(row, ctx = {}) {
	const ex = explainWait(row, { ...ctx, role: "agent" });
	if (ex === null) return null;
	// A command names a connection, an operator's word, and `command` is a field the agent read withholds: an agent is given
	// the pages, and the page says the command.
	const canDo = ex.levers.flatMap((l) => {
		if (l.kind === "cli") return [];
		const base = pageHref(AGENT_LINKS, l.page, l.query ?? null);
		return typeof base === "string" ? [{ label: l.label, page: l.anchor ? `${base}#${l.anchor}` : base }] : [];
	});
	const credit = ex.login === undefined ? null : connectionOf(row, ctx)?.credit ?? null;
	const login = ex.login === undefined ? {} : { login: { id: row.connection, host: loginMachine(row), ...(credit === null ? {} : { includedCredit: { leftMicros: Number.isSafeInteger(credit.left) ? Math.max(0, credit.left) : null, closed: creditShut(credit) } }) } };
	// Issue #1340: when it was queued, so the chat can say how long it has waited, as the card does.
	return { says: partsText(ex.why), holds: ex.blocker === null ? null : partsText(ex.blocker), ...login, queuedAt: instantOf(row.queuedAt), freeAt: ex.freeAt, nextLookAt: ex.nextLookAt, selfClears: ex.selfClears, ...(ex.needsPerson ? { needsPerson: ex.needsPerson } : {}), canDo };
}

// ── The levers a person works on the row itself ──────────────────────────────────────────────────────────────────────

/**
 * Issue #1336: the reasons Start now lifts, with what it skips: a dated request's date, or the wait check (held on it,
 * waiting for a check slot, or answering unreadably). One table, read by the pages that draw the button and by the
 * planner, which refuses any other reason.
 */
export const START_NOW_WHYS = Object.freeze({ "deferred-start": "date", "wait-hold": "check", "wait-throttled": "check", "wait-unclear": "check" });

/**
 * The actions a person may take on a waiting row itself, beside the pages its levers link (issues #1336, #1337), as
 * `{ action, label, fields }` for a page to draw as a button where the reader may act: Start now for a row delayed on a
 * reason Start now lifts, and Clear cooldown for a row whose record names a model held by its cooldown (the first one,
 * in the order the wait looked at them: the model the job would take first). Pure; a row past its due (`due`) or one
 * whose reason this console does not know gets none, since what it waits on is no longer what its record says.
 *
 * Issue #1339 (PR 8 of #1293): Upgrade for a row held as `newer-release` on a host that runs an older release than this
 * console (`ctx.upgradeTo`, the console's own; the record's `release`, else the host's row through `ctx.hostVersion`),
 * where the page may ask that host (`ctx.canAsk`): "Upgrade build3 to 5.7.0". A page that passes no `ctx` gets none.
 */
export function waitActionsOf(row, ctx = {}) {
	// Issue #1361: nothing starts a job of a machine that is gone (`goneHost`), so it is offered no start.
	if (row === null || typeof row !== "object" || row.bucket === "due" || goneHostIn(row) !== null || row.known !== true || typeof row.jobId !== "string") return [];
	const out = [];
	if (row.state === "delayed" && Object.hasOwn(START_NOW_WHYS, row.why) && typeof row.queue === "string") out.push({ action: "start-now", label: "Start now", fields: [["jobId", row.jobId], ["queue", row.queue]] });
	const cooling = Array.isArray(row.models) ? row.models.find((m) => m?.blocker === "cooldown" && typeof m.ref === "string") : null;
	if (cooling) out.push({ action: "cooldown-clear", label: "Clear cooldown", fields: [["model", cooling.ref]] });
	const to = ctx?.upgradeTo;
	if (row.why === "newer-release" && nameOf(row.host) !== null && typeof to === "string" && UPGRADE_VERSION_RE.test(to)) {
		const runs = nameOf(row.release) ?? (typeof ctx.hostVersion === "function" ? ctx.hostVersion(row.host) : null);
		if (typeof runs === "string" && UPGRADE_VERSION_RE.test(runs) && compareVersions(runs, to) < 0 && (typeof ctx.canAsk !== "function" || ctx.canAsk(row.host) === true)) out.push({ action: "host-upgrade", label: `Upgrade ${row.host} to ${to}`, fields: [["host", row.host], ["version", to]] });
	}
	return out;
}
