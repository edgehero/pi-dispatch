// Issue #1456: what `pi-dispatch doctor` says about the automations that run with a limit lifted on this host, from plain
// facts: the parsed triggers this host serves and the deployment's own limits, overlay over env. Pure: doctor.mjs reads
// both and pushes what this returns.
//
// A FACT AND A WARNING, never a failure: a person may lift any of these, and the worker starts. The warning is for the one
// state in which nothing a person set ends a run by itself: no turns, no dollars, no time. Every line says what is left to end
// such a run, and of a schedule that a run which stalls is paid for again: the lines are where a person who lifted a limit a
// month ago reads what that comes to.

import { effectiveJobLimits } from "./job-limit-rules.mjs";
import { effectiveCostCapMicros } from "./money.mjs";
import { isNoLimit } from "./no-limit.mjs";

/** The most automations a line names; the rest are counted, so a long file cannot fill the page. */
export const NO_LIMIT_NAMED_MAX = 20;

/**
 * The automations whose limits these lines judge, from the parsed entries (so file positions are the raw ones): `{ label,
 * cron, watch, maxTurns, maxCostUsd }` and the three time limits, each as the trigger says it or undefined. A watch rule that
 * only opens an issue is left out, and so are a disarmed one-shot and an automation that is switched off (issue #1359), whose
 * parsed `run` is empty: none of them starts a run. `servedHere` is doctor's own
 * predicate for whether this host runs a trigger's jobs.
 */
export function limitedRunsOf(triggers, { servedHere = () => true, labelOf }) {
	return (Array.isArray(triggers) ? triggers : []).flatMap((t, index) => {
		if (typeof t?.run?.kind !== "string" || (t.on?.type === "watch" && t.run.mode === "issue") || servedHere(t) === false) return [];
		const { maxTurns, maxCostUsd, idleTimeoutMinutes, stallTimeoutMinutes, maxMinutes } = t.run;
		return [{ label: labelOf(t, index), cron: t.on?.type === "cron", watch: t.on?.type === "watch", maxTurns, maxCostUsd, idleTimeoutMinutes, stallTimeoutMinutes, maxMinutes }];
	});
}

const named = (runs) => `${runs.slice(0, NO_LIMIT_NAMED_MAX).map((r) => r.label).join(", ")}${runs.length > NO_LIMIT_NAMED_MAX ? ` and ${runs.length - NO_LIMIT_NAMED_MAX} more` : ""}`;
const count = (n) => `${n} automation${n === 1 ? "" : "s"}`;
const minutes = (values) => {
	const [low, high] = [Math.min(...values), Math.max(...values)];
	return `${low === high ? low : `${low} to ${high}`} minute${high === 1 ? "" : "s"}`;
};

/**
 * The lines, each only when an automation is in it: those with no turn limit, those with no dollar cap, and, as a warning,
 * those with neither that have no time limit either. `deployment` is `{ maxTurns, maxCostUsd, maxMinutes, idleMinutes,
 * stallMinutes, maxTokens }` as the worker resolves them (`maxTurns` a number or the word, null for a limit that is not set).
 * A deployment cap that does not parse is the dollar lines' to say, and no automation is judged for dollars beside it.
 */
export function noLimitChecks({ runs = [], deployment }) {
	const capOf = (run) => {
		try {
			return effectiveCostCapMicros(run.maxCostUsd, deployment.maxCostUsd);
		} catch {
			return undefined;
		}
	};
	const judged = runs.map((run) => ({ ...run, capMicros: capOf(run), unlimited: isNoLimit(run.maxTurns ?? deployment.maxTurns), time: effectiveJobLimits(run, deployment) }));
	const unlimited = judged.filter((run) => run.unlimited);
	const uncapped = judged.filter((run) => run.capMicros === null);
	const bare = unlimited.filter((run) => uncapped.includes(run) && run.time.maxMinutes === null);

	// What is left to end the runs of a line, each said of all of them or of those that have it.
	const left = (of) => {
		const limit = (words, has) => {
			const n = of.filter(has).length;
			return n === 0 ? [] : [n === of.length ? words : `${words} where it has one`];
		};
		const timed = (words, key) => {
			const set = of.map((run) => run.time[key]).filter((value) => value !== null && value > 0);
			return set.length === 0 ? [] : [`${words} (${minutes(set)}${set.length === of.length ? "" : " where one is set"})`];
		};
		return [
			...limit("its turn limit", (run) => !run.unlimited),
			...limit("its dollar cap", (run) => run.capMicros !== null),
			...timed("the idle limit", "idleMinutes"),
			...timed("the stall limit", "stallMinutes"),
			...timed("the time limit", "maxMinutes"),
			...(deployment.maxTokens !== null && deployment.maxTokens !== undefined ? [`PI_MAX_TOKENS (${deployment.maxTokens})`] : []),
			"a subscription's window or allowance",
		].join(", ");
	};
	const again = (of) => (of.some((run) => run.cron) ? ". A schedule's run that stalls, or whose worker is lost, starts again and is paid for again" : "");
	const checks = [];
	if (unlimited.length > 0) checks.push({ ok: true, label: `${count(unlimited.length)} on this host ${unlimited.length === 1 ? "runs" : "run"} with no turn limit: ${named(unlimited)}. What ends such a run early: ${left(unlimited)} and Stop${again(unlimited)}` });
	if (uncapped.length > 0) checks.push({ ok: true, label: `${count(uncapped.length)} on this host ${uncapped.length === 1 ? "runs" : "run"} with no dollar cap, neither ${uncapped.length === 1 ? "its" : "their"} own nor the deployment's (PI_MAX_COST_USD): ${named(uncapped)}. What ends such a run early: ${left(uncapped)} and Stop${again(uncapped)}` });
	if (bare.length > 0) {
		// The worst case, said where it holds: nothing here counts what a busy run on an API key spends.
		const busy = bare.some((run) => run.time.stallMinutes === 0) && (deployment.maxTokens === null || deployment.maxTokens === undefined);
		checks.push({
			ok: false,
			warn: true,
			label: `${count(bare.length)} on this host ${bare.length === 1 ? "has" : "have"} no turn limit, no dollar cap and no time limit: ${named(bare)}. Only ${left(bare)} and Stop end such a run early${busy ? "; on an API key, a run that stays busy ends only by Stop" : ""}${again(bare)}`,
			fix: "set one of them on the automation: run.maxTurns (a number), run.maxCostUsd (dollars) or run.maxMinutes; or for every job, PI_JOB_MAX_MINUTES or PI_MAX_COST_USD",
		});
	}
	return checks;
}
