/**
 * What may be said of how full a plan is (issue #1746, `DES-PLAN-USE-SHOWN`), once for every page of the console and for the terminal, so the
 * same plan has the same number and the same time wherever it stands. Facts alone: each reader writes its own times and links.
 *
 * IT SAYS LESS THAN IT WAS HANDED. A number of more than five minutes ago, of a login that is signed out or of a machine that is off is
 * `old`, and an old number is never a warning and never room. After its reset it is `gone`: the plan began again, and nobody here knows how
 * full it is since. A provider that gives apps no number (`gives` false, ChatGPT) has no limit in the answer at all, whatever was handed in.
 */
import { subscriptionRoute, SUBSCRIPTION_ROUTE_PROVIDERS } from "./subscription-routes.mjs";

/** Used from here on is worth a look, and Home and System name the plan. */
export const PLAN_USE_HIGH = 80;
/** Where a person reads their own use of ChatGPT, which OpenAI asks apps to link to. */
export const CHATGPT_USAGE_URL = "https://chatgpt.com/settings/usage";
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const SAFE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The last day of a plan that its provider calls a pilot, and where it says so. A person moves it here when the provider does. */
export const PLAN_PILOTS = Object.freeze({
	"google-ai-ultra": Object.freeze({ until: "2027-01-09", source: "https://aistudio.google.com/docs/google-ai-plan-in-other-apps" }),
});
/** How long before that day Needs a look names it. */
export const PLAN_PILOT_NOTICE_DAYS = 14;

/**
 * The logins whose plan a run's record says it was on, `[{ provider, id }]`: a login it was started on, by whose provider it was answered at
 * least once. A run that never called, or that the plan's own credit paid for, was not on the plan.
 */
export function plansOfRun(record) {
	if (!object(record) || record.planCredit !== undefined && record.planCredit !== null) return [];
	const rows = Array.isArray(record.usage?.models) ? record.usage.models.filter(object) : [{ provider: record.provider, calls: record.tokens?.calls }];
	return (Array.isArray(record.logins) ? record.logins : []).filter((at) => object(at) && SAFE.test(at.id) && rows.some((row) => row.provider === at.provider && row.calls > 0)).map(({ provider, id }) => ({ provider, id }));
}

const FRESH_MS = 300_000, DAY_MS = 86_400_000;
const ORDER = ["five-hour", "seven-day", "monthly", "other"];
const SPANS = Object.freeze({ "five-hour": "5 hours", "seven-day": "Week", monthly: "Month", other: "Another limit" });
/** A limit by its name: "Week", "Week, Fable only", and one of a kind nobody here knows by the name its provider gives it. */
export function planLimitName({ window, scope, name = null }) {
	const span = SPANS[window] ?? SPANS.other;
	if (scope !== "scoped") return span;
	if (window === "other") return name ?? span;
	return name === null ? `${span}, for some models` : `${span}, ${name} only`;
}
/** Whether a provider says how full its plan is: false for one that gives apps no number, null for a provider nobody here knows. */
export function givesPlanUse(provider) {
	if (!SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider)) return null;
	const { usage, shown } = subscriptionRoute(provider).quota;
	return usage || shown !== null;
}

/** Whether a row of a quota status is a limit of the plan: a refusal that named none leaves a row of its own (`provider-error`, `other`), which is no limit. */
export const planLimitRow = (row) => row.id !== "provider-error" || row.window !== "other";
/**
 * Whether the machine's file leaves a limit out (`quotaWindows`): the 5 hours or the week of the whole plan, not named there. One that is full, or at
 * the login's reserve, holds jobs, so it is always shown.
 */
const leftOut = (login, row) => row.scope === "account" && ["five-hour", "seven-day"].includes(row.window) && Array.isArray(login.quotaWindows) && !login.quotaWindows.includes(row.window)
	&& row.level !== "full" && !(Number.isFinite(login.reservePercent) && row.usedPercent !== null && row.usedPercent >= login.reservePercent);
/** The numbers of a machine from before they were kept apart: what its quota status measured. */
const fromQuota = (quota) => (Number.isSafeInteger(quota?.observedAt) ? { observedAt: quota.observedAt, windows: (quota.windows ?? []).filter(planLimitRow).map((row) => ({ ...row, name: row.name ?? row.family ?? null, usedPercent: row.usedPercent ?? null, ...(Number.isSafeInteger(row.observedAt) && row.observedAt < quota.observedAt ? { at: row.observedAt } : {}) })), models: [] } : null);

/**
 * What may be said of `login` (`{ provider, state, quota, use }`) at `now`. `away` says that the machine that keeps it is off.
 * `{ gives, at, old, signedOut, failedAt, limits, models, full, runs7d, runsToday, workedAt }`; `at` is when the numbers were read, null for never,
 * and `limits` is empty where a read brought none. A limit is `{ key, name, window, scope, usedPercent, resetAt, gone, level, readAt }`, `readAt` when an old one that a newer answer left out was read, `level` one of
 * `ok`, `high`, `full`, `old`, and `unknown` for one whose number is missing (`usedPercent` null), which is never 0%. `hidden` counts the
 * limits its machine's file leaves out.
 */
export function planUseView(login, now, { away = false } = {}) {
	const gives = givesPlanUse(login.provider), use = login.use ?? null;
	const reading = gives === true ? use?.reading ?? fromQuota(login.quota) : null;
	const signedOut = login.state === "disconnected" || login.state === "reauth-required";
	// Its machine may know better than this clock: a quota it calls stale is old at any age.
	const stale = login.quota?.fresh === false && login.quota.observedAt === reading?.observedAt;
	const old = reading !== null && (signedOut || away || stale || now - reading.observedAt > FRESH_MS || reading.observedAt > now + 60_000);
	// One that newer answers left out is over with its reset: its provider may never name it again, and it would be "not known" for good.
	const every = (reading?.windows ?? []).filter((row) => !(Number.isSafeInteger(row.at) && row.resetAt !== null && row.resetAt <= now)).map((row) => {
		const gone = row.resetAt !== null && row.resetAt <= now;
		// A limit that the newest answer left out has the age of the answer that had it.
		const readAt = Number.isSafeInteger(row.at) ? row.at : null;
		const level = old || gone || readAt !== null && now - readAt > FRESH_MS ? "old" : row.usedPercent >= 100 || row.state === "exhausted" ? "full" : row.usedPercent === null ? "unknown" : row.usedPercent >= PLAN_USE_HIGH ? "high" : "ok";
		return { key: `${row.window}:${row.scope}:${row.name ?? ""}`, name: planLimitName(row), window: row.window, scope: row.scope, usedPercent: row.usedPercent, resetAt: row.resetAt, gone, level, readAt: level === "old" && !gone ? readAt : null };
	}).sort((a, b) => ORDER.indexOf(a.window) - ORDER.indexOf(b.window) || (a.scope === "scoped") - (b.scope === "scoped"));
	const limits = every.filter((row) => !leftOut(login, row));
	const failedAt = use?.failedAt ?? null;
	return {
		gives, at: reading?.observedAt ?? null, old, signedOut, away, failedAt: gives === true && failedAt !== null && failedAt > (reading?.observedAt ?? -1) ? failedAt : null,
		limits, hidden: every.length - limits.length, models: every.some((row) => row.gone) ? [] : reading?.models ?? [],
		full: fullNow(login, use, now), runs7d: use?.runs7d ?? null, runsToday: use?.runsToday ?? null, workedAt: use?.workedAt ?? null,
	};
}

/**
 * The same of an agent that has limits of its own (issue #1778, agent-use.mjs): Antigravity, by `row`, `{ state, reading, failedAt }`. It is no login of
 * pi-dispatch, so nothing ran on it and nobody was refused.
 */
export const agentUseView = (row, now, { away = false } = {}) => planUseView({ provider: "google-ai-ultra", state: row.state === "signed-out" ? "disconnected" : "connected", use: { reading: row.reading, failedAt: row.failedAt } }, now, { away });
/** Whether it goes on with Google AI credits once its limits are full: it does, it does not, or it does not say. */
export const AGENT_OVERAGES = Object.freeze(["on", "off", "unknown"]);
/** What came of asking: signed in with an answer, signed out, or no answer. `off` is of one that nobody asks: the program is on the machine, and its `.env` does not name it (issue #1841). */
export const AGENT_USE_STATES = Object.freeze(["signed-in", "signed-out", "failed", "off"]);
/** The same of the sign-in of a machine's jobs (issue #1896): `not-tried` where its image is not there yet, so nothing can be asked. */
export const AGENT_JOBS_USE_STATES = Object.freeze(["signed-in", "signed-out", "failed", "not-tried"]);
/** Why there was no answer: no program is where the `.env` says, or the program there could not be run or was too slow. */
export const AGENT_FAILED = Object.freeze(["not-there", "no-answer"]);
export const AGENT_FAILED_WORDS = Object.freeze({
	"not-there": "There is no program where its machine was told that it is, so nothing was asked.",
	"no-answer": "It could not be run, or gave no answer in time.",
});
/**
 * What jobs have to do with it, by how its machine stands with that agent (`agentJobs` on its row, issue #1843): said wherever it is drawn, since the limits shown are those of whoever signed in to the program on the
 * machine itself, and jobs have a sign-in of their own.
 */
export const agentJobsWords = (state) => (Object.hasOwn(AGENT_JOBS_WORDS, String(state)) ? AGENT_JOBS_WORDS[state] : "Whether jobs run with it there is not known.");
const JOBS_RUN = "Jobs sign in apart, without credits, and can share these limits.";
const AGENT_JOBS_WORDS = Object.freeze({
	ready: JOBS_RUN, "trial-needed": JOBS_RUN,
	"signed-out": "No job runs with it there: nobody signed in to it for jobs.",
	"trial-failed": "No job runs with it there: it did not pass its trial.",
	"no-venue": "No job runs with it there: that needs Docker or Podman.",
});
/** What came of asking a program that says nobody is signed in: its own word, and of then, since a machine without a network may say the same. */
export const AGENT_SIGNED_OUT = "It said that nobody is signed in to it there.";
/** What is said of the sign-in of a machine's jobs (issue #1896), beside its numbers or in their place. A job is told to take no credits, whatever its person's own program does. */
export const AGENT_JOBS_USE_WORDS = Object.freeze({
	about: "Jobs never use Google AI credits.",
	asking: "being asked now, reload in a moment",
	again: "asked again now, reload in a moment",
	"signed-out": "Google says this sign-in has ended. Sign in again.",
	failed: "It gave no answer. It is asked again by itself.",
	"not-tried": "Shown once it was tried out there, before the first job.",
});
/** What it does once a limit is full, by its own setting: said always, since it can cost money. */
export const AGENT_OVERAGE_WORDS = Object.freeze({
	on: "When a limit is full it goes on with Google AI credits.",
	off: "When a limit is full it stops: Google AI credits are off.",
	unknown: "Whether it uses Google AI credits once it is full is not known.",
});

/** Since when a plan is full, until when and when it was last: `{ from, until, to }`, `to` null while it is. */
function fullNow(login, use, now) {
	const last = use?.full ?? null;
	if (login.quota?.state === "exhausted" && (login.quota.until === null || login.quota.until === undefined || login.quota.until > now)) return { from: last?.to === null ? last.from : login.quota.observedAt ?? null, until: login.quota.until ?? null, to: null };
	if (last === null) return null;
	return last.to === null && last.until !== null && last.until <= now ? { ...last, to: last.until } : last;
}

/** Whether a plan has room by its provider's own word: every number new, none at its end, and nothing refused since. Never of a provider that gives none. */
export const planHasRoom = (view) => view.gives === true && view.limits.length > 0 && !view.old && (view.full === null || view.full.to !== null) && view.limits.every((row) => !row.gone && row.usedPercent !== null && !["full", "old"].includes(row.level));

/** The fullest limit that is known now, or null: of the newest answer where that has one, since it is named with the time of that answer. */
export const fullestLimit = (view) => view.limits.filter((row) => !row.gone && row.usedPercent !== null).sort((a, b) => (a.readAt !== null) - (b.readAt !== null) || b.usedPercent - a.usedPercent)[0] ?? null;

/** Whether a plan is worth a look: `signed-out`, `full`, `high`, or null. An old number is no reason, and neither is one after its reset. */
export function planWorthALook(view) {
	if (view.signedOut) return "signed-out";
	if (view.full !== null && view.full.to === null || view.limits.some((row) => row.level === "full")) return "full";
	return view.limits.some((row) => row.level === "high") ? "high" : null;
}

/** The pilots that end within the notice or have ended, `[{ provider, until, days, source }]`, `days` until the end of that day and negative after it. */
export function pilotsEnding(now, { providers, pilots = PLAN_PILOTS } = {}) {
	return Object.entries(pilots).filter(([provider]) => providers.includes(provider)).map(([provider, { until, source }]) => {
		const day = Date.parse(`${until}T00:00:00Z`);
		return { provider, until: day, days: Math.round((day - Math.floor(now / DAY_MS) * DAY_MS) / DAY_MS), source };
	}).filter((row) => row.days <= PLAN_PILOT_NOTICE_DAYS);
}

const DAY_NAMES = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
const MONTHS = Object.freeze(["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]);
/** A time in one line of text, by the clock every page has (UTC): "15:41", "Mon 09:00" within a week, else "3 Dec". */
export function planClock(at, now) {
	const d = new Date(at), clock = d.toISOString().slice(11, 16), days = Math.floor(at / DAY_MS) - Math.floor(now / DAY_MS);
	return days === 0 ? clock : Math.abs(days) < 7 ? `${DAY_NAMES[d.getUTCDay()]} ${clock}` : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
}
/** A share as every page writes it: 61.4 is 61%, and 99.6 is no full plan. */
export const planShare = (value) => `${value >= 100 ? Math.round(value) : Math.min(99, Math.round(value))}%`;
/**
 * A plan as lines of text, for a terminal: the same numbers with the same time as the pages draw, and for a provider that gives apps no number
 * what pi-dispatch knows by itself, never a percent. `company` is who gives the number.
 */
export function planUseText(view, now, { company }) {
	const lines = view.limits.map((row) => (row.gone ? `${row.name}: not known since ${planClock(row.resetAt, now)}` : row.usedPercent === null ? `${row.name}: ${row.level !== "full" ? "not known" : row.resetAt === null ? "full" : `full until ${planClock(row.resetAt, now)}`}` : `${row.name}: ${planShare(row.usedPercent)}${row.readAt !== null ? `, read ${planClock(row.readAt, now)}` : row.resetAt === null ? "" : `, resets ${planClock(row.resetAt, now)}`}`));
	if (view.gives === true && view.at === null) lines.push(view.failedAt === null ? "not read yet" : `could not be read at ${planClock(view.failedAt, now)}`);
	else if (view.gives === true && lines.length === 0) lines.push(view.hidden > 0 ? "its machine's file leaves its limits out" : `${company} gave no number, so how much is used is not known`);
	if (view.gives === false) lines.push(`${company} gives apps no number`, ...(view.runs7d === null ? [] : [`pi-dispatch did ${view.runs7d} run${view.runs7d === 1 ? "" : "s"} on it in 7 days`]), ...(view.workedAt === null ? [] : [`last worked ${planClock(view.workedAt, now)}`]));
	if (view.full !== null) lines.push(view.full.to !== null ? `last full ${planClock(view.full.from, now)}` : view.full.until === null ? `full${view.full.from === null ? "" : ` since ${planClock(view.full.from, now)}`}, and ${company} did not say until when` : `full until ${planClock(view.full.until, now)}`);
	const read = view.at === null ? null : `read ${planClock(view.at, now)}${view.signedOut ? ", then signed out" : view.away ? ", its machine is off" : view.failedAt !== null ? ", not since" : view.old ? ", old" : ""}`;
	return { read, lines };
}
