/**
 * The logins a run was started on, written down by the worker (issue #1605, `REQ-WORK-LOGINS`): what holds a later attempt, a
 * recovery, a woken sandbox and a run that goes on after an answer to the login that paid for the first one, also when a person
 * has changed the choice, the default or the list of next logins since.
 *
 * `dispatch:job-logins:<sha256(run id)>`, a JSON value:
 *   - `logins`: each provider the job may call, to the id of its login, or null where an API key pays;
 *   - `why`: for each login, who chose it (`LOGIN_WHYS`);
 *   - `chosen`: what its automation or project had named, for a job it chains;
 *   - `allowed`: for each provider that work was held to some logins of (issue #1778), which ones, for a job it chains. A pin with it is
 *     version 2: an earlier release would let that job move past them. Every other pin stays version 1;
 *   - `queuedAt`: when the job was queued (BullMQ's own timestamp, which a move between queues keeps), so a later job that got the
 *     same id is not taken for it;
 *   - `host`: the machine that wrote it, which kept those logins then;
 *   - `moved`: only until its first container is asked for, for each provider whose login that machine's list of next logins chose:
 *     `{ from, why }`, the login it would have been and who had chosen that one. While it stands the list may still take it back.
 *     `credit: true` with it where it moved for that login's credit, no plan of the list having room (issue #1606), and `part: true`
 *     where only some of its models were full on its own login (issue #1751). A release before this one does not read `part`, and puts the job back;
 *   - `payers`: for each provider with a login, `plan` or `credit`, whichever a container was asked for on. A provider that is not in
 *     it is undecided: no container of this run started yet. Without the field, a run of the plan, as all were before there was one;
 *   - `extra`: the providers whose container was asked for on paid extra usage of that login (issue #1751). A run that is not in it began inside its
 *     plan and waits for that. A release before this one does not read it;
 *   - `ran: true`: a container of this very job was asked for on a credit, and nothing says since that no tool of it ran. It is not started
 *     again on that credit then (issue #1606);
 *   - `fresh: true`: new work of which no container ran yet, so a limit a person sets since is obeyed (issue #1778). An earlier release keeps to the pin.
 *
 * A STORE OF ITS OWN, not the model choice's. That one is written for a random pool alone, names the queue in its key, so a job
 * that moves to another machine's queue loses it, and its shape is closed, so an older worker would refuse a field more. A
 * checkpoint and a parked session's folder live on one machine, and a fresh run after an answer has neither.
 *
 * ITS LIFE. Written just before the first container, for `LOGIN_PIN_TTL_MS`, and that long again at every later attempt: nothing
 * of a run waits that long. When the job ends and nothing can go on with it, `LOGIN_PIN_FINISHED_TTL_MS`, the finished job's own
 * and a day (`MODEL_ATTEMPT_FINISHED_TTL_MS`), since a console retry can still bring it back; that retry gives it its whole life
 * again. A cancel takes it away with the job. What is read is judged whole: a pin that is damaged is said to be, never skipped.
 *
 * Light on purpose, `node:crypto` and leaves alone, since cancel-state.mjs, which the admin imports, ends it.
 */
import { createHash } from "node:crypto";
import { LOGIN_ID_RE } from "./login-choice.mjs";
import { dropKey } from "./model-attempts.mjs";
import { MODEL_ATTEMPT_FINISHED_TTL_MS } from "./retention.mjs";

export const LOGIN_PIN_VERSION = 2;
/** Longer than anything of a run can wait: a question 30 days, a forge job's retention 31, an approval with no deadline a year. */
export const LOGIN_PIN_TTL_MS = 400 * 86_400_000;
export const LOGIN_PIN_FINISHED_TTL_MS = MODEL_ATTEMPT_FINISHED_TTL_MS;
/** Who chose a login: the automation, the project, nobody (the host's default), or the list of next logins (section 4 of #1605). */
export const LOGIN_WHYS = Object.freeze(["automation", "project", "default", "next"]);

export const loginPinKey = (runId) => `dispatch:job-logins:${createHash("sha256").update(String(runId)).digest("hex")}`;

const PAYERS = ["plan", "credit"];
const PROVIDER = /^[a-z0-9][a-z0-9-]{0,63}$/;
const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const mapOf = (value, fits) => object(value) && Object.keys(value).length <= 16 && Object.entries(value).every(([provider, one]) => PROVIDER.test(provider) && fits(one));

/** One stored pin, judged whole: the pin, `{ newer: true }`, or `{ invalid: true }`. */
export function parseLoginPin(raw) {
	let row;
	try { row = JSON.parse(raw); } catch { return { invalid: true }; }
	if (object(row) && Number.isSafeInteger(row.v) && row.v > LOGIN_PIN_VERSION) return { newer: true };
	if (!object(row) || !(row.v === 1 || row.v === LOGIN_PIN_VERSION) || typeof row.runId !== "string" || !Number.isSafeInteger(row.queuedAt)
		|| !mapOf(row.logins, (id) => id === null || (typeof id === "string" && LOGIN_ID_RE.test(id)))
		|| !mapOf(row.why, (why) => LOGIN_WHYS.includes(why))
		|| !mapOf(row.chosen, (id) => typeof id === "string" && LOGIN_ID_RE.test(id))
		|| !(row.allowed === undefined ? row.v === 1 : row.v === 2 && mapOf(row.allowed, (ids) => Array.isArray(ids) && ids.length > 0 && ids.length <= 16 && ids.every((id) => typeof id === "string" && LOGIN_ID_RE.test(id))))
		|| !(row.moved === undefined || mapOf(row.moved, (one) => object(one) && typeof one.from === "string" && LOGIN_ID_RE.test(one.from) && LOGIN_WHYS.includes(one.why) && (one.credit === undefined || one.credit === true) && (one.part === undefined || one.part === true)))
		|| !(row.payers === undefined || mapOf(row.payers, (payer) => PAYERS.includes(payer)))
		|| !(row.ran === undefined || row.ran === true)
		|| !(row.extra === undefined || (Array.isArray(row.extra) && row.extra.length <= 16 && row.extra.every((provider) => typeof provider === "string" && PROVIDER.test(provider))))
		|| !(row.fresh === undefined || row.fresh === true)
		|| !(row.host === null || (typeof row.host === "string" && HOST.test(row.host)))) return { invalid: true };
	return { runId: row.runId, queuedAt: row.queuedAt, logins: row.logins, why: row.why, chosen: row.chosen, allowed: row.allowed ?? {}, host: row.host, moved: row.moved !== undefined && Object.keys(row.moved).length > 0 ? row.moved : null, ...(row.payers === undefined ? {} : { payers: row.payers }), ...(row.fresh === true ? { fresh: true } : {}), ...(row.ran === true ? { ran: true } : {}), ...(row.extra?.length > 0 ? { extra: row.extra } : {}) };
}

/**
 * The pin of the run `runId`, null for none, `{ newer: true }` or `{ invalid: true }`. `queuedAt` where the caller is that very job:
 * a pin another job left under the same id is none of its. Rejects as the client does, for the caller to try again.
 */
export async function readLoginPin(redis, runId, { queuedAt = null } = {}) {
	const raw = await redis.get(loginPinKey(runId));
	if (raw === null || raw === undefined) return null;
	const pin = parseLoginPin(raw);
	if (pin.newer || pin.invalid) return pin;
	if (pin.runId !== String(runId)) return { invalid: true };
	return queuedAt !== null && pin.queuedAt !== queuedAt ? null : pin;
}

/**
 * The login whose included credit the next start of `runId` goes on with (issue #1606), or null: no pin, or none that says a container was
 * asked for on one. `{ unread: true }` for a pin nobody here can read, which is no answer. For a page that says what a start holds.
 */
export async function creditLoginOf(redis, runId, { queuedAt = null } = {}) {
	const pin = await readLoginPin(redis, runId, { queuedAt });
	if (pin === null) return null;
	if (pin.newer || pin.invalid) return { unread: true };
	const provider = Object.keys(pin.payers ?? {}).find((one) => pin.payers[one] === "credit");
	return provider === undefined || typeof pin.logins[provider] !== "string" ? null : { login: pin.logins[provider] };
}

/** Write `runId`'s pin, for its whole life again. Rejects as the client does: the caller starts no container then. */
export async function writeLoginPin(redis, { runId, queuedAt, logins, why = {}, chosen = {}, allowed = {}, host = null, moved = null, payers = null, ran = false, fresh = false, extra = [] }) {
	const raw = JSON.stringify({ v: Object.keys(allowed).length > 0 ? 2 : 1, runId: String(runId), queuedAt, logins, why, chosen, ...(Object.keys(allowed).length > 0 ? { allowed } : {}), host, ...(moved === null ? {} : { moved }), ...(payers === null ? {} : { payers }), ...(ran === true ? { ran: true } : {}), ...(fresh === true ? { fresh: true } : {}), ...(extra.length > 0 ? { extra } : {}) });
	if (parseLoginPin(raw).invalid) throw new Error("invalid login pin");
	await redis.set(loginPinKey(runId), raw, "PX", LOGIN_PIN_TTL_MS);
}

/**
 * Whether a run of `data`, as its queue has it, can be gone on with after it ended: it asks a person, waits for an approval, or keeps its conversation.
 * A task on a folder may always ask, which its data does not say (processor.mjs arms it at the pickup), and its question can stand for months.
 */
export const loginPinOutlives = (data) => data?.awaitInput === true || data?.folderTask !== undefined || data?.resume === true || (Array.isArray(data?.gates) && data.gates.length > 0);

/** The job ended, on the queue's own word: its pin keeps what a retry can still need. Creates nothing for a job that has none. */
export async function finishLoginPin(redis, job) {
	if (!loginPinOutlives(job?.data)) await redis.pexpire(loginPinKey(job.id), LOGIN_PIN_FINISHED_TTL_MS);
}

/** A failed job was brought back: its pin gets its whole life again. Bounded and best-effort, as `keepModelAttempt` is. */
export async function keepLoginPin(redis, runId, timeoutMs = 2_000) {
	if (typeof redis?.pexpire !== "function") return;
	let timer;
	try {
		await Promise.race([Promise.resolve().then(() => redis.pexpire(loginPinKey(runId), LOGIN_PIN_TTL_MS)), new Promise((resolve) => { timer = setTimeout(resolve, timeoutMs); })]);
	} catch {
		// It keeps what is left of its month: the pickup writes it whole again at the next attempt.
	} finally {
		clearTimeout(timer);
	}
}

/** The job was taken out of its queue: nothing goes on with it. Bounded and best-effort. */
export const dropLoginPin = (redis, runId, timeoutMs = 2_000) => dropKey(redis, loginPinKey(runId), timeoutMs);
