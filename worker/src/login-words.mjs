/**
 * A change of a host's logins in a person's words (issue #1605): what a plan would do, and why one was refused, the same for the
 * console and for `pi-dispatch auth`. `host` is the machine's name. The words say who pays, since that is what these change.
 */
import { formatMicros, parseUsdMicros } from "./money.mjs";
import { subscriptionRoute } from "./subscription-routes.mjs";

const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const planOf = (provider) => subscriptionRoute(provider).name ?? provider;
const REWRITES = "The connections file becomes version 2: a worker or console from before this release refuses it whole, and with it every subscription on this machine";
const JOBS_STAY = "Jobs that already started keep the login they are on";
const usd = (micros) => `$${formatMicros(micros)}`;
const amountOf = (credit) => usd(parseUsdMicros(credit.usd, "usd"));
const dayOf = (at) => new Date(at).toISOString().slice(0, 10);
const USED_BY = { marked: "Only automations with run.planCredit go on with it", every: "Every automation and every other run with a dollar limit of its own goes on with it" };
const KEY_SAYS = { ok: "Its key is in", missing: "It is not used until its key is in", shared: "It is not used while another variable of that file has the same value as" };
const textLine = (word, before, after) => (before === after ? [] : [after === null ? `Its ${word} is taken away` : `Its ${word} becomes ${after}`]);

/** The lines of a plan that would change something. */
export function loginPlanLines(op, plan, { host }) {
	const about = op === "auth-next" ? planOf(plan.provider) : `${plan.connection} (${planOf(plan.provider)})`;
	const more = plan.rewrites ? [REWRITES] : [];
	switch (op) {
		case "auth-add": return [
			`Add ${about} on ${host}, signed out`,
			...textLine("name", null, plan.after.name), ...textLine("plan", null, plan.after.plan),
			...(plan.from === "login" ? ["It signs in the way this machine's other login of that provider does"] : plan.from === "staged" ? [`It signs in with ${plan.adapter}, the reviewed package staged on this machine`] : []),
			plan.defaultNow === null ? "No work uses it yet: choose it for a project or an automation, or make it the default" : `No work uses it yet: ${plan.defaultNow} stays the default`,
			...(plan.alsoOn === null ? ["Whether another machine has a login of this id could not be read"] : plan.alsoOn.length > 0 ? [`${listed(plan.alsoOn)} ${plan.alsoOn.length === 1 ? "has" : "have"} a login of this id too: work that chooses it runs on either, so sign both in to the same account`] : []),
			...more,
		];
		case "auth-edit": return [`Change what people read of ${about} on ${host}`, ...textLine("name", plan.before.name, plan.after.name), ...textLine("plan", plan.before.plan, plan.after.plan), "No job changes login by it", ...more];
		case "auth-default": return [
			`Make ${about} the default on ${host}`,
			plan.defaultNow === null ? `Work that chose no login runs on it from now on. An API key pays for that work today` : `Work that chose no login runs on it from now on, and not on ${plan.defaultNow}`,
			...(plan.state === "connected" ? [] : ["It is not signed in, so that work waits until it is"]),
			JOBS_STAY, ...more,
		];
		case "auth-next": return [
			...(plan.after === null
				? [`Take away the list of next logins of ${about} on ${host}`, "A job whose login is at its limit waits for it again"]
				: [`New jobs on ${host} go on with the next login of ${about}, in this order: ${listed(plan.after)}`, "They do when the login they would run on is one of these and is at its plan's limit", "You say that you read the terms of these plans and that they allow it. A provider may close accounts that are used to get past a limit"]),
			...(plan.away.length > 0 ? [`${listed(plan.away)} ${plan.away.length === 1 ? "is" : "are"} another machine's: a job that goes on with ${plan.away.length === 1 ? "it" : "one of them"} runs there`] : []),
			JOBS_STAY, ...more,
		];
		case "auth-credit": {
			const { before, after } = plan;
			return [
				before === null ? `Use the API credit that comes with ${about} on ${host}: ${amountOf(after)} a ${after.renews === "yearly" ? "year" : "month"}` : `Change the included credit of ${about} on ${host}: ${amountOf(after)} a ${after.renews === "yearly" ? "year" : "month"}${amountOf(before) === amountOf(after) ? "" : `, not ${amountOf(before)}`}`,
				"It is spent only while the plan is full, and never past that amount",
				USED_BY[after.usedBy],
				`It starts again on the billing day, next on ${after.nextBilling}: the day the provider's page shows, and a day earlier only where your own clock is ahead of UTC`,
				"In a cycle's first two days what was spent of the one before counts too, since the provider's new credit may not be there yet",
				plan.spent === null ? "What was spent of it is not known since a backup was restored, so nothing uses it until you say what was" : plan.counted ? `${usd(plan.spent)} of it is counted as spent this cycle, and that stays` : `${usd(plan.spent)} of it counts as spent this cycle so far`,
				"You say that auto-reload is off and that no credits were bought for that key: whatever else it could pay would be spent uncounted",
				`${KEY_SAYS[plan.keyState]} ${after.key} in the .env of ${host}`,
				...more,
			];
		}
		case "auth-credit-stop": return [`Stop using the included credit of ${about} on ${host}`, "A job on it now ends on it. New work waits until the plan has room again", "What was counted is kept, for when it is used again", ...more];
		case "auth-credit-count": return [`Say that ${usd(plan.after)} of the included credit of ${about} was spent this cycle`, plan.before === null ? "What was spent of it is not known now, so nothing uses it" : `${usd(plan.before)} is counted now`, `What runs at work set aside stays set aside. The cycle ends on ${dayOf(plan.end)}`, ...(plan.previous > 0 ? [`Beside it, ${usd(plan.previous)} of the cycle before counts until ${dayOf(plan.sure)}`] : []), "Take the number from the provider's own page: a number too low spends past the credit", "It is of the cycle that has begun here. Say 0 as long as the credit has not renewed on that page: what it shows then is of the cycle before", ...more];
		case "auth-remove": return [`Take ${about} off ${host}`, "Nothing names it. To use it again, add it and sign it in", ...more];
		default: return [];
	}
}

const USE = { default: () => "the default", next: () => "the list of next logins", project: (name) => `project ${name}`, automation: (name) => name, resident: (name) => `resident ${name}`, job: (name) => `job ${name}`, run: (name) => `run ${name}, which waits for a person`, machine: (name) => `the default or the list on ${name}` };
const UNREAD = { projects: "the projects file", automations: "the triggers file", jobs: "the jobs in line", runs: "the runs that wait for a person", machines: "the other machines" };

/** What uses a login, in one sentence, from a refused removal's plan. */
export const loginUsesLine = (plan) => listed([...(plan?.uses ?? []).map(({ kind, name }) => USE[kind]?.(name) ?? name), ...(plan?.usesMore > 0 ? [`${plan.usesMore} more`] : [])]);

/**
 * What to do about each use. No operation takes a default away, and none reaches into another machine's file: those are an edit by hand,
 * said here with what it changes, since an API key pays for work that chose no login where there is no default.
 */
function giveUp({ uses = [], usesMore = 0, only = false, provider }, it, host) {
	const has = (kind) => uses.some((use) => use.kind === kind);
	const lines = [];
	if (has("default")) lines.push(only
		? `It is ${host}'s only login of that provider, and no command takes a default away: remove "${provider}" from "bindings" in the connections file there by hand. Work that chose no login then uses the provider's API key, which is billed by use.`
		: "Make another login of that provider the default first.");
	for (const { name } of uses.filter((use) => use.kind === "machine")) lines.push(`On ${name}, take ${it} out of "bindings" and "next" in the connections file there by hand. Without a default there, work that chose no login uses the provider's API key on that machine.`);
	if (usesMore > 0 || uses.some((use) => !["default", "machine"].includes(use.kind))) lines.push("Give the work that names it another login, and let the jobs and runs on it end first.");
	return lines.join(" ");
}

/** Why a change was refused, or null for a reason that is not one of these. */
export function loginReasonWords(reason, { host, connection = null, plan = null } = {}) {
	const it = connection ?? "the login";
	return {
		"login-exists": `${host} already has a login called ${it}. Give the new one another id.`,
		"login-name-taken": "Another login on this machine has that name. Choose another one.",
		"login-file-full": `The connections file on ${host} holds as much as it can. Remove a login first.`,
		"login-file-invalid": `The connections file on ${host} is not one the worker takes, so nothing is written over it. Repair it there: pi-dispatch doctor says what is wrong.`,
		"login-file-unsafe": `The connections file on ${host} is a link, is open to others, or belongs to another account, so it is not written. Make it the worker's own closed file.`,
		"login-package-missing": `${host} has no reviewed Claude package to sign in with. Stage one there (docs/subscription-auth.md) and add the login again.`,
		"login-package-unclear": `${host} has more than one reviewed Claude package, so which one is meant is not known. Keep one, or write the login in the file by hand.`,
		"login-client-missing": "Say which Google client signs it in: pi, or a login of this machine whose client it takes. A client of your own that no login uses yet is written in the file by hand.",
		"login-terms-missing": "Read the terms first, and say that you did and that they allow it.",
		"login-in-use": plan ? `${it} is used by ${loginUsesLine(plan)}. ${giveUp(plan, it, host)}` : `${it} is used.`,
		"login-use-unread": `Whether ${it} is still used is not known: ${listed((plan?.unread ?? []).map((word) => UNREAD[word])) || "something"} could not be read. Nothing was removed.`,
		"login-signed-in": `${it} is not signed out on ${host}. Sign it out first, so that its credentials go too.`,
		"credit-provider": "Only a Claude or a ChatGPT plan comes with an API credit that is used here.",
		"credit-unconfirmed": "Say first that auto-reload is off for that key and that no credits were bought: whatever else it could pay would be spent uncounted.",
		"credit-key-taken": "Another login on this machine has its credit's key in that slot. Two logins never share a key: choose another slot.",
		"credit-missing": `${it} has no included credit set up on ${host}.`,
		"credit-count-unwritten": `What was spent of the credit could not be written down on ${host}, so nothing was changed. Try again when Valkey and the private subscription store there answer.`,
		"auth-connection-unknown": `${host}'s connections file has no such login.`,
		"auth-other-host": `${it} belongs to another machine. Change it there.`,
	}[reason] ?? null;
}
