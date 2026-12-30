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
const USED_BY = { marked: "Only the automations you allow go on with it, each by the switch on its own Edit tab", every: "Every automation with a dollar limit of its own goes on with it, but for those that turned it off, and so does every other run with one" };
/** The coming billing day, and which part of a day that has passed still counts. */
const renewsLines = ({ nextBilling, renews }, end) => [
	`It starts again on the billing day, next on ${dayOf(end)}: the day the provider's page shows, and a day earlier only where your own clock is ahead of UTC`,
	...(nextBilling < dayOf(end) ? [`${nextBilling} has passed, so only its ${renews === "yearly" ? "day and month count" : "day of the month counts"}`] : []),
];
/** Which credits a list of next logins reaches: `credits` the ones this machine's file has, `away` the logins only another machine can say it of. */
const listPays = ({ credits, away }) => {
	const order = "Each login's included credit goes before the plan of the next";
	const there = away.length === 0 ? [] : [`Whether ${listed(away)} ${away.length === 1 ? "has" : "have"} an included credit is ${away.length === 1 ? "its" : "their"} own machine's to say. A job may go on with it too, right after that login's plan`];
	if (credits === undefined) return [`${order}, for a job that may use it`];
	if (credits.length === 0) return away.length === 0 ? ["None of them has an included credit now, so only their plans pay"] : [order, ...there];
	return [`${order}, for a job that may use it. ${listed(credits)} ${credits.length === 1 ? "has" : "have"} one`, ...there];
};
const KEY_SAYS = { ok: "Its key is in", missing: "It is not used until its key is in", shared: "It is not used while another variable of that file has the same value as" };
/** A run at work was started on the login as it was, and this is one of the fields that say which login it is (auth-policy.mjs). */
const RUNS_AT_WORK = "A run at work on it goes on, but its sign-in is not renewed after this. So a long one can end early, and one that is tried again can be refused. Best is a moment when none is at work";
const textLine = (word, before, after) => (before === after ? [] : [after === null ? `Its ${word} is taken away` : `Its ${word} becomes ${after}`]);

/** Which automations a new amount stops on its login (login-over.mjs); what could not be read is said, and is never none. */
const stopsLines = ({ after, stops, stopsMore, unread }) => {
	if (unread.length > 0) return [`Which automations that stops is not known: ${listed(unread.map((word) => UNREAD[word]))} could not be read on this machine`];
	if (stops.length === 0) return ["No automation that uses this login has such a limit now"];
	const names = [...stops.map(({ kind, name }) => USE[kind](name)), ...(stopsMore > 0 ? [`${stopsMore} more`] : [])];
	return [`That stops ${listed(names)} on it. Give ${stops.length + stopsMore === 1 ? "it" : "each"} a limit of ${usd(after)} or less first, or another login`];
};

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
			...(plan.alsoOn === null ? ["Whether another machine has a login of this id could not be read"] : plan.alsoOn.length > 0 ? [`${listed(plan.alsoOn)} ${plan.alsoOn.length === 1 ? "has" : "have"} a login of this id too: work that chooses it runs on either, so sign both in to the same account. No credential is copied`] : []),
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
				? [`Take away the list of next logins of ${about} on ${host}`, "A job whose login is at its limit goes on with no other login. It waits, or uses that login's own included credit where it may"]
				: [`New jobs on ${host} go on with the next login of ${about}, in this order: ${listed(plan.after)}`, "They do when the login they would run on is one of these and is at its plan's limit", "You say that you read the terms of these plans and that they allow it. A provider may close accounts that are used to get past a limit", ...listPays(plan)]),
			...(plan.away.length > 0 ? [`${listed(plan.away)} ${plan.away.length === 1 ? "is" : "are"} another machine's: a job that goes on with ${plan.away.length === 1 ? "it" : "one of them"} runs there`] : []),
			JOBS_STAY, ...more,
		];
		case "auth-credit": {
			const { before, after } = plan;
			return [
				before === null ? `Use the API credit that comes with ${about} on ${host}: ${amountOf(after)} a ${after.renews === "yearly" ? "year" : "month"}` : `Change the included credit of ${about} on ${host}: ${amountOf(after)} a ${after.renews === "yearly" ? "year" : "month"}${amountOf(before) === amountOf(after) ? "" : `, not ${amountOf(before)}`}`,
				"It is spent only while the plan is full, and never past that amount",
				USED_BY[after.usedBy],
				...renewsLines(after, plan.end),
				"In a cycle's first two days what was spent of the one before counts too, since the provider's new credit may not be there yet",
				plan.spent === null ? "What was spent of it is not known since a backup was restored, so nothing uses it until you say what was" : plan.counted ? `${usd(plan.spent)} of it is counted as spent this cycle, and that stays` : `${usd(plan.spent)} of it counts as spent this cycle so far`,
				"You say that auto-reload is off and that no credits were bought for that key: whatever else it could pay would be spent uncounted",
				`${KEY_SAYS[plan.keyState]} ${after.key} in the .env of ${host}`,
				...more,
			];
		}
		case "auth-credit-stop": return [`Stop using the included credit of ${about} on ${host}`, "A job on it now ends on it. New work waits until the plan has room again, or goes on with another login where a list of next logins is on", "What was counted is kept, for when it is used again", ...more];
		case "auth-credit-count": return [`Say that ${usd(plan.after)} of the included credit of ${about} was spent this cycle`, plan.before === null ? "What was spent of it is not known now, so nothing uses it" : `${usd(plan.before)} is counted now`, `What runs at work set aside stays set aside. The cycle ends on ${dayOf(plan.end)}`, ...(plan.previous > 0 ? [`Beside it, ${usd(plan.previous)} of the cycle before counts until ${dayOf(plan.sure)}`] : []), "Take the number from the provider's own page: a number too low spends past the credit", "It is of the cycle that has begun here. Say 0 as long as the credit has not renewed on that page: what it shows then is of the cycle before", ...more];
		case "auth-extra": {
			const claude = plan.provider === "anthropic", amount = usd(plan.after);
			return [
				plan.before === null ? `Let a job on ${about} on ${host} cost up to ${amount} that you pay for beside the plan` : `Let a job on ${about} on ${host} cost up to ${amount} that you pay for beside the plan, not ${usd(plan.before)}`,
				claude ? "Anthropic bills it as extra usage, once the plan is full and only while extra usage is on there" : "Set this where credits were bought for this ChatGPT account, which OpenAI then takes by itself. It lets no job past a full plan: new jobs still wait for its reset",
				"From now on every call on this login counts for a job's dollar limit and for this deployment's, also the calls inside the plan",
				`A job that has no dollar limit, or one above ${amount}, does not start on it`,
				...stopsLines(plan),
				...(claude ? ["It goes last: a job starts on it only where the plan is full and neither an included credit nor a next login can carry it. A plan that fills up during a run is billed for the rest of that run"] : []),
				RUNS_AT_WORK, ...more,
			];
		}
		case "auth-extra-stop": return [
			`Take away the ${usd(plan.before)} that a job on ${about} on ${host} may cost beside the plan`,
			...(plan.provider === "anthropic" ? ["Its jobs stay inside the plan, and wait when it is full or go on with what else you allowed", "Turn extra usage off at Anthropic too: while it is on there, or not known to be off, no job starts on this login"]
				: ["Its calls count for no dollar limit any more. Where the account still has bought credits, OpenAI can take them and nothing here counts it"]),
			RUNS_AT_WORK, ...more,
		];
		case "auth-remove": return [`Take ${about} off ${host}`, "Nothing names it. To use it again, add it and sign it in", ...more];
		case "auth-link": return [
			`Name ${about} on ${plan.owner} in the connections file of ${host}`,
			`It stays signed in on ${plan.owner} alone: no credential comes to ${host}, and its jobs run on ${plan.owner}`,
			`No work changes login by it. A list of next logins on ${host} can have it from now on`,
			...more,
		];
		case "auth-unlink": return [`Take ${about} on ${plan.owner} out of the connections file of ${host}`, `On ${plan.owner} nothing changes: it stays signed in there, and work that chose it runs there`, ...more];
		default: return [];
	}
}

const USE = { default: () => "the default", next: () => "the list of next logins", project: (name) => `project ${name}`, automation: (name) => name, resident: (name) => `resident ${name}`, dispatcher: (name) => `learning automation ${name}`, group: (name) => `the group ${name}`, job: (name) => `job ${name}`, run: (name) => `run ${name}, which waits for a person`, machine: (name) => `the connections file on ${name}` };
const UNREAD = { projects: "the projects file", automations: "the triggers file", jobs: "the jobs in line", runs: "the runs that wait for a person", machines: "the other machines", settings: "the settings" };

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
	for (const { name } of uses.filter((use) => use.kind === "machine")) lines.push(`On ${name}, take ${it} off the list of next logins, then out of its file: on Connections there is a button for it, or pi-dispatch auth unlink ${it} on that machine. A worker of an earlier release has neither: upgrade it, or take the row out by hand. If it is the default there, make another login the default first, or remove it from "bindings" by hand. Without a default there, work that chose no login uses the provider's API key on that machine.`);
	const groups = uses.filter((use) => use.kind === "group").map(({ name }) => name);
	if (groups.length > 0) lines.push(`Take ${it} out of the ${groups.length === 1 ? "group" : "groups"} ${listed(groups)} first, under Groups of logins on Subscriptions.`);
	if (usesMore > 0 || uses.some((use) => !["default", "machine", "group"].includes(use.kind))) lines.push("Give the work that names it another login, and let the jobs and runs on it end first.");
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
		"login-in-use": plan?.owner !== undefined ? `${it} is used by ${loginUsesLine(plan)} on ${host}. ${plan.uses.some((use) => use.kind === "next") ? "Take it off that list first." : "Make another login the default there first."}`
			: plan ? `${it} is used by ${loginUsesLine(plan)}. ${giveUp(plan, it, host)}` : `${it} is used.`,
		"login-use-unread": `Whether ${it} is still used is not known: ${listed((plan?.unread ?? []).map((word) => UNREAD[word])) || "something"} could not be read. Nothing was removed.`,
		"login-signed-in": `${it} is not signed out on ${host}. Sign it out first, so that its credentials go too.`,
		"credit-provider": "Only a Claude or a ChatGPT plan comes with an API credit that is used here.",
		"credit-unconfirmed": "Say first that auto-reload is off for that key and that no credits were bought: whatever else it could pay would be spent uncounted.",
		"credit-key-taken": `Another login on this machine has its credit's key in that slot. Two logins never share a key. So set this one up on ${host} with pi-dispatch auth credit ${it}, and give it a slot of its own after --key-slot.`,
		"credit-missing": `${it} has no included credit set up on ${host}.`,
		"credit-count-unwritten": `What was spent of the credit could not be written down on ${host}, so nothing was changed. Try again when Valkey and the private subscription store there answer.`,
		"extra-provider": "Only a Claude or a ChatGPT login can cost money beside its plan. Google sells none.",
		"extra-unconfirmed": "Say first that the provider can put this on your bill.",
		"extra-missing": `${it} has no paid extra usage set on ${host}.`,
		"link-own": `${it} would be ${host}'s own login. Add it instead, and sign it in.`,
		"link-owner-missing": `That machine does not run now, or does not say that it keeps ${it}. Start it, or look at the id on its card, then try again.`,
		"link-owner-unread": "The other machines could not be read just now, so whether one of them keeps this login is not known. Try again.",
		"link-missing": `${it} is ${host}'s own login, not one that another machine keeps. Remove takes it away.`,
		"auth-connection-unknown": `${host}'s connections file has no such login.`,
		"auth-other-host": `${it} belongs to another machine. Change it there.`,
	}[reason] ?? null;
}
