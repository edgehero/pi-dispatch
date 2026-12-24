/**
 * The host's half of the wait's contract (issue #1567, `INT-QUESTION-WAIT-CONTRACT`; the container's is
 * image/runner/src/question-wait.mjs): the folder an answer is dropped in, and the sum of what a run used over the containers
 * it slept between.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { removeCredentialsDir } from "./credential-refresh.mjs";

/** The folder beside the job directory, as the renewed credentials' is: `/job` is merge-gated input only. */
export const ANSWER_DIR_SUFFIX = ".answer";
const ANSWER_FILE = "answer.json";
const ANSWER_FILE_VERSION = 1;
/** The runner reads no answer file above this (`ANSWER_FILE_MAX_BYTES` there). */
export const ANSWER_FILE_MAX_BYTES = 256 * 1024;

/** Made fresh and owner-only. An answer left by a crashed attempt goes first. Null when it cannot be made. */
export function makeAnswerDir(jobDir, { fs = nodeFs } = {}) {
	if (typeof jobDir !== "string" || jobDir === "") return null;
	const dir = `${jobDir}${ANSWER_DIR_SUFFIX}`;
	try {
		fs.rmSync(dir, { recursive: true, force: true });
		fs.mkdirSync(dir, { mode: 0o700 });
		return dir;
	} catch {
		return null;
	}
}
export const removeAnswerDir = removeCredentialsDir;

/**
 * Put the answer to one wait in the folder, whole or not at all: a temporary name, then a rename. `wait` is the id off the signed
 * line. Throws where it could not, or where the runner would refuse it, so nothing is thawed for an answer that never lands.
 */
export function writeAnswerFile(dir, { wait, waitedMs, text, settled = null }, { fs = nodeFs } = {}) {
	const bytes = `${JSON.stringify({ v: ANSWER_FILE_VERSION, wait, waitedMs, text, ...(Array.isArray(settled) ? { settled } : {}) })}\n`;
	if (Buffer.byteLength(bytes) > ANSWER_FILE_MAX_BYTES) throw new Error("the answer is larger than the runner reads");
	const tmp = join(dir, `.${ANSWER_FILE}.${wait}.tmp`);
	fs.rmSync(tmp, { force: true });
	fs.writeFileSync(tmp, bytes, { mode: 0o444, flag: "wx" });
	fs.renameSync(tmp, join(dir, ANSWER_FILE));
}

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const sumNumbers = (a, b) => {
	const out = { ...a };
	for (const [key, value] of Object.entries(b)) if (typeof value === "number") out[key] = (typeof out[key] === "number" ? out[key] : 0) + value;
	return out;
};

/** The most rows a usage ledger holds, eight named and one folded: the bound every reader refuses a longer one by. */
const USAGE_ROWS = 9;

/**
 * What a run used over two containers, `before` the sleep and since: `{ turns, tokens, usage }` of an exit line, summed. A side that
 * does not say makes the sum unknown (null), which settles at the whole reservation, never at the half that is known. A ledger
 * that would outgrow its bound is null for the same reason; the totals beside it still stand.
 */
export function addRunCounts(before, since) {
	if (!before) return since;
	const turns = Number.isSafeInteger(before.turns) && Number.isSafeInteger(since.turns) ? before.turns + since.turns : null;
	const known = isRecord(before.tokens) && isRecord(since.tokens);
	// The cap is no count: the second container's is what the first left of it, so the run's own is the first's.
	const tokens = known ? { ...sumNumbers(before.tokens, since.tokens), ...("costCapMicros" in before.tokens || "costCapMicros" in since.tokens ? { costCapMicros: since.tokens.costCapMicros === undefined ? undefined : before.tokens.costCapMicros } : {}), ...(typeof before.tokens.metered === "boolean" || typeof since.tokens.metered === "boolean" ? { metered: before.tokens.metered === true && since.tokens.metered === true } : {}) } : null;
	let usage = null;
	if (isRecord(before.usage) && isRecord(since.usage) && before.usage.v === since.usage.v) {
		const rows = new Map(before.usage.models.map((row) => [`${row.provider}/${row.model}`, row]));
		for (const row of since.usage.models) {
			const key = `${row.provider}/${row.model}`;
			rows.set(key, rows.has(key) ? { ...rows.get(key), ...sumNumbers(rows.get(key), row) } : row);
		}
		const truncated = before.usage.truncated === null || since.usage.truncated === null ? null : before.usage.truncated + since.usage.truncated;
		if (rows.size <= USAGE_ROWS) usage = { ...since.usage, truncated, models: [...rows.values()] };
	}
	return { turns, tokens, usage };
}

/**
 * The job a container that goes on after a sleep is started with: every limit less what the run used, since its runner counts from
 * nothing. `used` is `addRunCounts`' with `paidMicros`, what the run's money settled at. At least one turn, or it could not answer.
 */
export function withWhatIsLeft(job, { turns, tokens, paidMicros }) {
	const less = (limit, spent, floor = 0) => (Number.isSafeInteger(limit) ? Math.max(floor, limit - (Number.isSafeInteger(spent) ? spent : limit)) : limit);
	return {
		...job,
		maxTurns: less(job.maxTurns, turns, 1),
		...(job.maxTokens !== undefined ? { maxTokens: less(job.maxTokens, tokens?.total, 1) } : {}),
		...(job.maxCostMicros !== undefined ? { maxCostMicros: less(job.maxCostMicros, paidMicros) } : {}),
		...(job.maxSubscriptionMicros !== undefined ? { maxSubscriptionMicros: less(job.maxSubscriptionMicros, typeof tokens?.costNotional === "number" ? Math.ceil(tokens.costNotional * 1e6) : undefined) } : {}),
	};
}

/** A job directory whose sandbox waits says so by its age, or another worker's boot on this host would sweep it as one left behind (recovery-queue.mjs). Never throws. */
export function keepJobDirYoung(dir, { fs = nodeFs, now = () => Date.now() } = {}) {
	try {
		fs.utimesSync(dir, now() / 1000, now() / 1000);
	} catch {}
}
