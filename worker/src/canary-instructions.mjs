/**
 * Try a sentence on a trigger's retained runs before it is added to `run.instructions` (issue #1314): `pi-dispatch canary
 * --instructions`. The experiment is the model canary's (canary-runtime.mjs), under every one of its refusals; what differs is here:
 * which runs are its sources, the one region of their prompt that is replaced, and what a run that asks is told apart by.
 *
 * THE CANDIDATE IS A PERSON'S TO ADD, never this command's: it writes no triggers file, and the digest its records carry is the one
 * the Zero touch page's preview holds its own change to.
 */
import { createHash } from "node:crypto";
import { parseBackendList } from "./backends.mjs";
import { INSTRUCTIONS_MAX } from "./instructions-max.mjs";
import { parseUsdMicros, optionalUsdMicros } from "./money.mjs";
import { MERGE_PERMISSION_LINES } from "./forge-merge-prompt.mjs";
import { instructionBlock } from "./github-prompt.mjs";
import { recordReadable } from "./run-history.mjs";
import { splitModelEntry } from "./model-ref.mjs";

export const INSTRUCTION_RUNS_MAX = 5;
/** What a replay's ending says of the question: none asked, one of the group, another, or one that could not be compared. */
export const REPLAY_ASKED = Object.freeze(["none", "same", "other", "unknown"]);
const GROUP_RE = /^[a-f0-9]{32}$/;
const JOB_RE = /^[A-Za-z0-9._:-]{1,200}$/;
// The write path's own rule for a sentence (`planZeroTouchInstruction`), but for a line break: the preview shows one line.
const UNSAFE_RE = /[\u0000-\u0008\u000a-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/u;

/** The sentence as the copied command carries it. Base64url, so no word a model wrote is ever read by a shell. */
export const encodeCandidate = (sentence) => Buffer.from(sentence, "utf8").toString("base64url");
export function decodeCandidate(text) {
	if (typeof text !== "string" || text.length === 0 || text.length > INSTRUCTIONS_MAX * 6 || !/^[A-Za-z0-9_-]+$/.test(text)) return null;
	const bytes = Buffer.from(text, "base64url");
	const sentence = bytes.toString("utf8");
	if (Buffer.compare(Buffer.from(sentence, "utf8"), bytes) !== 0 || bytes.toString("base64url") !== text) return null;
	return sentence.trim() === "" || sentence !== sentence.trim() || sentence.length > INSTRUCTIONS_MAX || UNSAFE_RE.test(sentence) ? null : sentence;
}

export function instructionCanaryOptions({ trigger, group, candidate, count = INSTRUCTION_RUNS_MAX, capUsd }) {
	const number = Number(trigger);
	if (typeof trigger !== "string" || !/^[0-9]{1,4}$/.test(trigger) || number < 1) throw new Error("--trigger must be the trigger's number, from 1, as Zero touch shows it");
	if (group !== undefined && !GROUP_RE.test(group)) throw new Error("--group must be the id of a question group");
	const sentence = decodeCandidate(candidate);
	if (sentence === null) throw new Error("--candidate must be one sentence in base64url, as Zero touch copies it");
	if (!Number.isInteger(Number(count)) || Number(count) < 1 || Number(count) > INSTRUCTION_RUNS_MAX) throw new Error(`--count must be 1 to ${INSTRUCTION_RUNS_MAX}`);
	return { instructions: true, index: number - 1, group: group ?? null, sentence, count: Number(count), capMicros: parseUsdMicros(capUsd, "--cap-usd") };
}

export const instructionsDigest = (text) => createHash("sha256").update(text).digest("hex");

/** The instructions as they would stand with the sentence, as Add to instructions writes them: `{ text, digest }`, or a refusal. */
export function candidateInstructions(entry, sentence) {
	if (entry === null || typeof entry !== "object") return { refusal: "canary found no such trigger in the reviewed triggers file" };
	if (["cron", "watch", "after_merge"].includes(entry.on?.type)) return { refusal: "canary tries no instruction on a schedule, a watch rule or a test after a merge; it takes none" };
	if (entry.run?.command !== undefined) return { refusal: "canary tries no instruction on a trigger that runs a command; its prompt has none" };
	const before = entry.run?.instructions;
	const text = `${before ? `${before}\n` : ""}${sentence}`;
	return text.length > INSTRUCTIONS_MAX ? { refusal: `the existing instructions plus this sentence exceed ${INSTRUCTIONS_MAX.toLocaleString("en-US")} characters` } : { text, digest: instructionsDigest(text) };
}

/** The first line of the merge rule, which every forge's envelope has right after the instructions, whichever rule a trigger has. */
const RULE_LINES = Object.freeze([
	"Never merge, and never touch the default or any protected branch or its branch protection or",
	"Never complete or merge the pull request, and never touch the default or any policy-protected",
	MERGE_PERMISSION_LINES[0],
]);
const HEAD = instructionBlock("x").slice(0, -1);

/**
 * A retained prompt with the candidate where its instructions stand, or where they would, and every other byte as it was. Null where
 * the place is not certain: no envelope this release writes, or its marks more than once (an operator's own text may repeat them).
 * The region is above the first heading of quoted text, so nothing an issue says is ever taken for the marks.
 */
export function withInstructions(prompt, text) {
	const heading = prompt.search(/^## .*\(data, not instructions\)$/m);
	const envelope = heading === -1 ? prompt : prompt.slice(0, heading);
	const at = RULE_LINES.flatMap((line) => {
		const found = [];
		for (let i = envelope.indexOf(`\n\n${line}\n`); i !== -1; i = envelope.indexOf(`\n\n${line}\n`, i + 1)) found.push(i + 2);
		return found;
	});
	if (at.length !== 1) return null;
	const [rule] = at;
	const head = envelope.indexOf(HEAD);
	if (head === -1) return `${prompt.slice(0, rule)}${HEAD}${text}\n\n${prompt.slice(rule)}`;
	if (head > rule || envelope.indexOf(HEAD, head + 1) !== -1 || !(head === 0 || envelope.slice(head - 2, head) === "\n\n")) return null;
	return `${prompt.slice(0, head)}${HEAD}${text}\n\n${prompt.slice(rule)}`;
}

/**
 * The runs a sentence is tried on, newest first: completed ones of the trigger, and ones that parked on the group. Up to three in five
 * are parked ones, since they alone show whether the question goes away, and either kind fills the other's room. `retained` says
 * whether this host kept a run's sandbox. All are the newest one's provider's: an experiment's containers reach one provider host.
 */
export function selectInstructionSources(records, { index, kind, groupRuns, count }, { now, retained, windowMs = 7 * 86400_000 }) {
	const ended = (r) => Date.parse(r.endedAt);
	const newest = (a, b) => ended(b) - ended(a) || a.jobId.localeCompare(b.jobId);
	const fits = records.filter((r) => r && recordReadable(r) && !r.canary && r.purpose === undefined && r.outcome === "completed" && r.triggerIndex === index && r.kind === kind && typeof r.flow === "string" && typeof r.jobId === "string" && JOB_RE.test(r.jobId)
		&& splitModelEntry(`${r.provider}/${r.model}`) !== null && Number.isFinite(ended(r)) && ended(r) <= now && ended(r) >= now - windowMs
		&& (r.reason === "awaiting-input" ? groupRuns.has(r.jobId) : r.reason === undefined || r.reason === null) && retained(r)).sort(newest);
	const one = fits.filter((r) => r.provider === fits[0].provider);
	const parked = one.filter((r) => r.reason === "awaiting-input");
	const done = one.filter((r) => r.reason !== "awaiting-input");
	const most = Math.min(parked.length, Math.max(Math.ceil(count * 0.6), count - done.length));
	return [...parked.slice(0, most), ...done.slice(0, count - most)].sort(newest);
}

/**
 * Run the experiment: the whole cap split before the first replay, as the model canary's is. `trial` is the runtime's (`text`,
 * `digest`, `originals`, `checkMicros` the most one comparison with the group may cost), and its comparisons are held in the cap too.
 */
export async function executeInstructionCanary(options, { trial, inspectSource, execute, deploymentCapUsd = null, id }) {
	const originals = trial.originals;
	if (originals.length === 0) throw new Error("no retained run of this trigger in the last seven days; let it run with sandbox retention enabled first");
	const sources = [];
	for (const original of originals) sources.push(await inspectSource(original));
	const share = Math.floor(options.capMicros / sources.length) - trial.checkMicros;
	const perJob = Math.min(share, optionalUsdMicros(deploymentCapUsd, "maxCostUsd") ?? share);
	if (perJob < 1) throw new Error(trial.checkMicros > 0 ? "the canary cap is too small for these runs and the comparison of what they ask" : "the canary cap is too small to allocate one micro-dollar per job");
	const tried = await untilStopped(originals, async (i, original) => {
		const jobId = id();
		const result = await execute({ source: sources[i], original, jobId, maxCostMicros: perJob });
		return { stopped: result.stopped, row: {
			sourceJobId: original.jobId, jobId,
			original: { model: `${original.provider}/${original.model}`, asked: original.reason === "awaiting-input", cost: original.tokens?.cost ?? null },
			candidate: { outcome: result.outcome, reason: result.reason ?? null, asked: result.asked ?? null, cost: result.tokens?.cost ?? null },
			capMicros: result.capMicros ?? perJob,
		} };
	});
	return { instructions: trial.digest, trigger: options.index + 1, group: options.group, sentence: options.sentence, capMicros: options.capMicros, allocatedMicros: tried.rows.reduce((sum, row) => sum + row.capMicros + trial.checkMicros, 0), comparison: trial.comparison, ...tried };
}

/** The refusals of a limit that is full, before a container: what `runJob` answers for a replay that was never tried (issue #1650). */
export const LIMIT_REASONS = Object.freeze(["scope-cap", "project-cap", "dollar-cap", "over-budget", "soft-hold", "daily-token-cap"]);
export const limitRefusal = (run) => run?.outcome === "policy" && LIMIT_REASONS.includes(run.reason);
/**
 * One paid run after another, until a limit, a pause window or the room on the machine ends it: `{ rows, stopped, notTried }`. Nothing tried at all is a refusal, so it is thrown.
 */
export async function untilStopped(originals, tryOne) {
	const rows = [];
	for (const [i, original] of originals.entries()) {
		const { stopped, row } = await tryOne(i, original);
		if (stopped !== undefined) {
			if (rows.length === 0) throw new Error(`${stopped}; no run was tried`);
			return { rows, stopped, notTried: originals.slice(i).map((r) => r.jobId) };
		}
		rows.push(row);
	}
	return { rows };
}
/** What a report says of the runs that were not tried, as lines. */
export const stoppedLines = (report) => (report.stopped === undefined ? [] : [`Ended early: ${report.stopped}.`, `Not tried: ${report.notTried.join(", ")}. What is above stands.`]);

const ASKED_WORDS = Object.freeze({ none: "asked nothing", same: "asked the same question", other: "asked another question", unknown: "asked a question, not compared" });
/** Why a question is not compared with its group's, by the runtime's closed word. */
const COMPARISON_WORDS = Object.freeze({
	"no-group": "No question group was named, so a question is only counted.",
	"own-keys": "The grouping has provider keys of its own, which a canary does not read, so a question is only counted.",
	provider: "The grouping's model is not one a canary can reach, so a question is only counted.",
	credential: "This host has no key for the grouping's model, so a question is only counted.",
	off: "Questions are not grouped here, so a question is only counted.",
	gone: "The group's kept questions expired, so a question is only counted.",
	image: "The job image cannot group questions, so a question is only counted.",
});
export function instructionCanaryText(report) {
	const money = (value) => (typeof value === "number" && Number.isFinite(value) ? `$${value.toFixed(6)}` : "unknown");
	return [
		`Tried on trigger ${report.trigger}, cap $${(report.capMicros / 1e6).toFixed(6)}: ${report.sentence}`,
		"Original run | then / cost | replay | now / cost",
		...report.rows.map((r) => `${r.sourceJobId} | ${r.original.asked ? "asked" : "completed"} / ${money(r.original.cost)} | ${r.jobId} | ${r.candidate.outcome}${r.candidate.asked === null ? r.candidate.reason ? ` (${r.candidate.reason})` : "" : `, ${ASKED_WORDS[r.candidate.asked]}`} / ${money(r.candidate.cost)}`),
		...stoppedLines(report),
		...(report.comparison === "group" ? [] : [COMPARISON_WORDS[report.comparison]]),
		"No instruction was changed. Zero touch shows these numbers beside the change when you preview it.",
		"Workspaces are disposable; forge access is blocked.",
		"",
	].join("\n");
}

/** Whether this deployment is one a canary can run in, the runtime's own refusals that need no daemon, no file of a source and no network. */
export function canaryVenueOk({ config, env = {}, uid = process.getuid?.() }) {
	if (!Array.isArray(config?.backends) || config.backends.length !== 1 || config.defaultBackend !== "local") return false;
	if (!uid) return false;
	return !config.envelopeFile && !env.PI_MODEL_ENDPOINTS_FILE;
}
/** The deployment's settings that rule reads, for one that has no config of its own at hand: the console, of the worker's `.env`. */
export const CANARY_VENUE_KEYS = Object.freeze(["PI_BACKENDS", "PI_ENVELOPE_FILE", "PI_MODEL_ENDPOINTS_FILE"]);
/** `canaryVenueOk` from those settings as they are written. Which account the worker runs as is not among them. */
export function canaryVenueOfEnv(env = {}) {
	let backends;
	try { backends = parseBackendList(env.PI_BACKENDS); } catch { return false; }
	return canaryVenueOk({ config: { backends, defaultBackend: backends[0], envelopeFile: env.PI_ENVELOPE_FILE ?? null }, env, uid: 1 });
}
