import { createHash } from "node:crypto";
import { recordedSkillSteps, recordedStepTimes } from "./skill-steps.mjs";
import { STEP_ID_RE, STEPS_MAX } from "./flow-gate.mjs";

/**
 * How long each step of a skill took the last time it ran to its end (issue #1603, `INT-STEP-TIMES-KEY`), so the page of a
 * run at work can say "about 4 min last time" beside a step.
 *
 * ONE SMALL KEY PER SKILL AND PLACE, `run:step-times:<digest>`, the digest over the repository or folder, the source the skill
 * was loaded from and its name. Not per automation: an automation is known by its place in triggers.json, which an edit above
 * it changes, and two automations that run one skill on one repository take the same steps. Written after a completed
 * run's record and read by the worker as the next run starts, which puts it in that run's own steps key: a page reads one key.
 *
 * A LABEL, like the steps themselves. The times come from the session file, which the agent can write, so a wrong one is a
 * wrong word on a page. Nothing is scheduled, stopped or priced by it. A skill whose steps changed since has no last time.
 */
export const STEP_TIMES_KEY_PREFIX = "run:step-times:";
export const STEP_TIMES_TTL_MS = 35 * 86_400_000;
const OP_TIMEOUT_MS = 1_000;
/**
 * A run that ended on a question or an approval did not run its skill to the end. A question whose answer starts a new run
 * leaves no reason in the record, only that this run is the one that asked (`question.role`).
 */
const asked = (record) => ["awaiting-input", "awaiting-approval"].includes(record.reason) || record.question?.role === "ask";

/** The key for `job`'s run of the skill `facts` names, or null for a job with no place to know it by. */
export function stepTimesKeyFor(job, facts) {
	const place = typeof job?.repo === "string" && job.repo !== "" ? job.repo : typeof job?.folder === "string" && job.folder !== "" ? job.folder : null;
	if (place === null || typeof job.kind !== "string") return null;
	return `${STEP_TIMES_KEY_PREFIX}${createHash("sha256").update(JSON.stringify([job.kind, place, facts.source, facts.package ?? null, facts.skill])).digest("hex").slice(0, 32)}`;
}

function bounded(promise, ms) {
	let timer;
	return Promise.race([
		Promise.resolve(promise),
		new Promise((_, reject) => {
			timer = setTimeout(() => reject(new Error("step times timeout")), ms);
		}),
	]).finally(() => clearTimeout(timer));
}

/** Keeps a completed run's times for the next one: `true` when written. A run that measured no step leaves the last times as they are. Never throws. */
export async function keepStepTimes({ redis, job, record, timeoutMs = OP_TIMEOUT_MS, log = () => {} }) {
	const facts = record?.outcome === "completed" && !asked(record) ? recordedSkillSteps(record.skillSteps) : null;
	const key = facts?.took === undefined ? null : stepTimesKeyFor(job, facts);
	if (!redis || key === null) return false;
	try {
		await bounded(redis.set(key, JSON.stringify({ v: 1, steps: facts.steps.map((s) => s.id), took: facts.took }), "PX", STEP_TIMES_TTL_MS), timeoutMs);
		return true;
	} catch {
		log("step_times_unwritten", {});
		return false;
	}
}

/** The last run's times for the steps `facts` declares, one per step and null where unknown, or null for none, for steps that changed, or for no answer. Never throws. */
export async function readStepTimes({ redis, job, facts, timeoutMs = OP_TIMEOUT_MS }) {
	const steps = recordedSkillSteps(facts)?.steps;
	const key = steps === undefined ? null : stepTimesKeyFor(job, facts);
	if (!redis || key === null) return null;
	try {
		const value = JSON.parse(await bounded(redis.get(key), timeoutMs));
		if (value?.v !== 1 || !Array.isArray(value.steps) || value.steps.length > STEPS_MAX || !value.steps.every((id) => typeof id === "string" && STEP_ID_RE.test(id))) return null;
		return JSON.stringify(value.steps) === JSON.stringify(steps.map((s) => s.id)) ? recordedStepTimes(value.took, steps.length) : null;
	} catch {
		return null;
	}
}

/** `skillStepsOf` (skill-steps-read.mjs) with the last run's times on what it answers, as `lastTook`, which the record never keeps. */
export function withLastStepTimes(skillStepsOf, { redis }) {
	return async (job, ...rest) => {
		const facts = await skillStepsOf(job, ...rest);
		const lastTook = facts === null ? null : await readStepTimes({ redis, job, facts });
		return lastTook === null ? facts : { ...facts, lastTook };
	};
}
