import { randomUUID } from "node:crypto";
import { modelListProblem } from "./model-ref.mjs";
import { parseUsdMicros, optionalUsdMicros } from "./money.mjs";
import { MODEL_ROLE_RE } from "./model-roles.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { recordReadable } from "./run-history.mjs";
import { builtinModel, isBuiltinModel } from "./model-catalog.mjs";
import { splitModelEntry } from "./model-ref.mjs";
import { stoppedLines, untilStopped } from "./canary-instructions.mjs";

/** The providers a canary's proxy lets a replay reach, each by its one first-party host (`canaryProxyPolicy`). */
export const CANARY_PROVIDER_HOSTS = Object.freeze({ anthropic: "api.anthropic.com", openai: "api.openai.com" });

/**
 * Whether a canary can try this candidate at all (issue #1293 PR 6c, the runtime's own rule, asked before anything runs):
 * a pinned first-party chat model of a provider the canary's proxy reaches, whose endpoint is that provider's own host.
 */
export function canaryModelOk(ref) {
	const split = splitModelEntry(ref);
	if (!split || !Object.hasOwn(CANARY_PROVIDER_HOSTS, split.provider)) return false;
	try {
		return isBuiltinModel(split.provider, split.model, { chatOnly: true }) && new URL(builtinModel(split.provider, split.model).baseUrl).hostname === CANARY_PROVIDER_HOSTS[split.provider];
	} catch {
		return false;
	}
}

/** A canary pays for fresh isolated runs, never for a modification to the role map. */
export function canaryOptions({ role, model, flow, count = 3, capUsd }) {
	if (typeof role !== "string" || !MODEL_ROLE_RE.test(role) || role === "inherit") throw new Error("--role must name a configured model role");
	if (modelListProblem([model]) !== null) throw new Error("--model must be provider/model");
	if (typeof flow !== "string" || !SKILL_NAME_RE.test(flow)) throw new Error("--flow must name a flow");
	if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > 10) throw new Error("--count must be 1 to 10");
	const capMicros = parseUsdMicros(capUsd, "--cap-usd");
	return { role, model, flow, count: Number(count), capMicros };
}

/**
 * The completed runs of `options.flow` under `options.role` a canary replays, newest first. A record a newer pi-dispatch
 * wrote is skipped (issue #761, `recordReadable`): only its core fields keep their meaning in every version, and the
 * role, the flow and the cost read here are not among them.
 */
export function selectCanarySources(records, options, { now, windowMs = 7 * 86400_000 }) {
	return records.filter((r) => r && recordReadable(r) && !r.canary && r.modelRole === options.role && r.flow === options.flow && r.outcome === "completed" && typeof r.jobId === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(r.jobId) && Number.isFinite(Date.parse(r.endedAt)) && Date.parse(r.endedAt) <= now && Date.parse(r.endedAt) >= now - windowMs)
		.sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt) || a.jobId.localeCompare(b.jobId)).slice(0, options.count);
}

/** How many runs past those asked for are looked at: a flow that runs every few minutes leaves thousands in a week, and older ones are gone too. */
const LOOKED_PAST_MAX = 100;
/**
 * The sources `judge` takes, newest first and at most `options.count`. One whose sandbox is gone (`sandbox`, issue #1662) or whose job no queue
 * holds any more (`scope`, issue #1650) makes room for the next: both are kept for a day, so the second newest of a daily flow would refuse every
 * canary of it. Any other refusal is thrown. Where no run is left, so is one of these: `scope` where a run still had its sandbox, since that one
 * came nearest.
 */
export async function admittedSources(records, options, { now, judge }) {
	const taken = [];
	let gone = null;
	for (const record of selectCanarySources(records, { ...options, count: options.count + LOOKED_PAST_MAX }, { now })) {
		if (taken.length === options.count) break;
		try { await judge(record); taken.push(record); }
		catch (error) {
			if (error?.reason !== "scope" && error?.reason !== "sandbox") throw error;
			if (error.reason === "scope" || gone?.reason !== "scope") gone = error;
		}
	}
	if (taken.length === 0 && gone !== null) throw gone;
	return taken;
}

/**
 * Allocate the whole experiment before starting. Unreported spend never buys another replay: each
 * original gets at most its fixed share, even if a prior container died without a trustworthy meter.
 * Every source is checked first, so one that cannot be replayed cannot strand a paid partial experiment.
 */
export async function executeCanary(options, { records, now = Date.now, inspectSource, execute, deploymentCapUsd = null, id = () => `canary-${randomUUID()}` }) {
	const sources = [];
	const originals = await admittedSources(records, options, { now: now(), judge: async (original) => { sources.push(await inspectSource(original)); } });
	if (originals.length === 0) throw new Error("no completed jobs of this flow in the last seven days; run the flow with sandbox retention enabled first");
	const share = Math.floor(options.capMicros / sources.length);
	const perJob = Math.min(share, optionalUsdMicros(deploymentCapUsd, "maxCostUsd") ?? share);
	if (perJob < 1) throw new Error("the canary cap is too small to allocate one micro-dollar per job");
	const tried = await untilStopped(originals, async (i, original) => {
		const jobId = id();
		const result = await execute({ source: sources[i], original, jobId, options, maxCostMicros: perJob });
		return { stopped: result.stopped, row: { sourceJobId: original.jobId, jobId, original: { model: `${original.provider}/${original.model}`, outcome: original.outcome, cost: original.tokens?.cost ?? null }, candidate: { model: options.model, outcome: result.outcome, reason: result.reason ?? null, cost: result.tokens?.cost ?? null }, capMicros: result.capMicros ?? perJob } };
	});
	return { role: options.role, flow: options.flow, model: options.model, capMicros: options.capMicros, allocatedMicros: tried.rows.reduce((sum, row) => sum + row.capMicros, 0), whatIf: `/spend/breakdown?whatif=${encodeURIComponent(options.model)}&flow=${encodeURIComponent(options.flow)}`, ...tried };
}

export function canaryText(report) {
	const money = (value) => typeof value === "number" && Number.isFinite(value) ? `$${value.toFixed(6)}` : "unknown";
	return [`Canary ${report.role}: ${report.model}, cap $${(report.capMicros / 1e6).toFixed(6)}`, "Original run | original cost / outcome | candidate run | candidate cost / outcome", ...report.rows.map((r) => `${r.sourceJobId} | ${money(r.original.cost)} / ${r.original.outcome} | ${r.jobId} | ${money(r.candidate.cost)} / ${r.candidate.outcome}${r.candidate.reason ? ` (${r.candidate.reason})` : ""}`), ...stoppedLines(report), `What-if: ${report.whatIf}`, "The role map is unchanged. Workspaces are disposable; forge access is blocked.", ""].join("\n");
}
