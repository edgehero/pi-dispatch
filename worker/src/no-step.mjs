import { activityKinds } from "./job-limit-rules.mjs";
import { sanitizeJobId } from "./run-history.mjs";

/**
 * A run that has taken no step for an hour (issue #1634, `REQ-JOB-ACTIVITY-LIMITS`, `INT-RUN-NO-STEP-KEY`): said, never
 * stopped. A job that stays busy without a step is kept (the owner's decision in #895), and until this nothing said that it
 * was, or what kept it: one held its slot for hours beside a browser an earlier call had left behind.
 *
 * WHERE IT COMES FROM. The worker's activity backstop (job-limits.mjs), which stamps the runner's counters with this
 * worker's clock: when the last step was seen, and `by`, what the runner says keeps the job going. The agent can write the
 * counters file too, so this is display only and decides nothing: a time of this worker's own and a closed list of kinds.
 *
 * A KEY OF ITS OWN, beside `run:progress:`, because that key's readers refuse a field they do not know, so an older console
 * would lose the whole progress of such a run. It is written again every minute and lives for five, so a worker that died
 * leaves nothing standing for longer, and it goes at the next step, as the container ends, and while the run waits for a person.
 */

/** How long a run goes without a step before it is said. */
export const NO_STEP_AFTER_MS = 60 * 60_000;
/** The key's life, and how often it is written again while it holds. */
export const NO_STEP_TTL_MS = 5 * 60_000;
export const NO_STEP_WRITE_MS = 60_000;
export const NO_STEP_KEY_PREFIX = "run:no-step:";
/** One run's key, by its RUN id, as its progress key is. */
export const noStepKeyFor = (jobId) => `${NO_STEP_KEY_PREFIX}${sanitizeJobId(jobId)}`;

/** What keeps a job without a step going, as the runner's `by` names it, in words. */
const KIND_WORDS = Object.freeze({ output: "its command's output", cpu: "processor use in the background", network: "network traffic" });
/** "network traffic", "processor use in the background and network traffic"; null where nobody said. */
export function noStepWords(by) {
	const words = (activityKinds(by) ?? []).map((kind) => KIND_WORDS[kind]);
	return words.length === 0 ? null : words.length === 1 ? words[0] : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

/** The key's value as `{ since, by }` (`since` in ms, `by` null where the image does not say), or null for anything else. */
export function parseNoStep(raw) {
	if (typeof raw !== "string" || raw.length > 256) return null;
	try {
		const value = JSON.parse(raw);
		if (value === null || typeof value !== "object" || value.v !== 1 || !Number.isSafeInteger(value.since) || value.since < 0 || value.since > 8.64e15) return null;
		return { since: value.since, by: activityKinds(value.by) };
	} catch {
		return null;
	}
}

/**
 * `makeNoStepNotice({ redis, jobId, log, now })` -> `{ look({ lastStepAt, by }), clear() }`, both synchronous and never
 * throwing. `look` is called at every reading of the counters: from `NO_STEP_AFTER_MS` on it writes the key (once a minute,
 * and at once when what keeps the run going changed) and one `run_no_step` line for each spell; at a step it clears.
 *
 * `standing` is whether a key may be there: true at first, because an attempt whose worker died leaves its own for the next
 * one of the same run, and until a DEL is answered, so one that Valkey did not take is sent again at the next reading.
 */
export function makeNoStepNotice({ redis = null, jobId, log = () => {}, now = () => Date.now() }) {
	let said = null;
	let wrote = null;
	let standing = true;
	let writes = 0;
	const send = (what, done = () => {}) => {
		try {
			if (redis === null || (typeof redis.status === "string" && redis.status !== "ready")) return;
			Promise.resolve(what(redis)).then(done, () => {});
		} catch {}
	};
	const clear = () => {
		said = null;
		wrote = null;
		if (!standing) return;
		const before = writes;
		send((r) => r.del(noStepKeyFor(jobId)), () => {
			if (writes === before) standing = false;
		});
	};
	return {
		look({ lastStepAt, by } = {}) {
			const at = now();
			if (!Number.isSafeInteger(lastStepAt) || at - lastStepAt < NO_STEP_AFTER_MS) return clear();
			const kinds = activityKinds(by);
			if (said !== lastStepAt) {
				said = lastStepAt;
				log("run_no_step", { jobId, since: new Date(lastStepAt).toISOString(), minutes: Math.floor((at - lastStepAt) / 60_000), ...(kinds === null ? {} : { by: kinds }) });
			}
			const value = JSON.stringify({ v: 1, since: lastStepAt, ...(kinds === null ? {} : { by: kinds }) });
			if (wrote !== null && wrote.value === value && at - wrote.at < NO_STEP_WRITE_MS) return;
			wrote = { value, at };
			standing = true;
			writes += 1;
			send((r) => r.set(noStepKeyFor(jobId), value, "PX", NO_STEP_TTL_MS));
		},
		clear,
	};
}

/** "2 h 10 min", "1 h", "3 d 4 h": how long, as the console and `status` say it. */
export function noStepFor(ms) {
	const minutes = Math.floor(Math.max(0, ms) / 60_000);
	const [big, small, ofBig, ofSmall] = minutes >= 1440 ? [Math.floor(minutes / 1440), Math.floor((minutes % 1440) / 60), "d", "h"] : [Math.floor(minutes / 60), minutes % 60, "h", "min"];
	return [big > 0 ? `${big} ${ofBig}` : null, small > 0 || big === 0 ? `${small} ${ofSmall}` : null].filter(Boolean).join(" ");
}

/** The whole sentence: "No step for 2 h 10 min. Kept alive by network traffic." */
export function noStepText({ since, by }, now) {
	const words = noStepWords(by);
	return `No step for ${noStepFor(now - since)}.${words === null ? "" : ` Kept alive by ${words}.`}`;
}

/** A queue job's RUN id, from its job id alone: a recovery (`.r1`) goes on as the run it continues, whose keys it writes. */
const runOfJobId = (jobId) => jobId.replace(/\.r[1-9][0-9]{0,5}$/, "");

/** The runs of the active `jobIds` that have taken no step for an hour, `[{ run, since, by }]`, the longest first. Throws what the client throws. */
export async function readNoSteps(redis, jobIds) {
	const ids = [...new Set(jobIds.map(runOfJobId))];
	if (ids.length === 0) return [];
	const values = await redis.mget(...ids.map(noStepKeyFor));
	return ids.flatMap((run, i) => {
		const got = parseNoStep(values[i]);
		return got === null ? [] : [{ run, ...got }];
	}).sort((a, b) => a.since - b.since);
}
