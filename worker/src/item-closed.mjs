/**
 * A waiting job whose item closed is dropped at pickup, free (issue #1309 part 4, `REQ-WORK-ITEMS`,
 * `DES-ITEM-CLOSED-AT-PICKUP`): a job queued, delayed, dated or held while its issue or pull request was open, and picked
 * up after it closed, ends `item-closed` before the credential check, the job's token, the clone and every reserve
 * (`CONST-BUDGET-BEFORE-TOKENS`), as a returned refusal (`CONST-RETRY-INFRA-ONLY`). A merged pull request is closed, and
 * an item the forge says is gone is too.
 *
 * WHAT IS DROPPED IS THE OLDER REQUEST, NEVER THE CLOSED ITEM. Someone may ask on a closed item on purpose (a comment, a
 * review, a label added after the close, a re-run from the console), and that job starts as it always did. So the question
 * is never "is the item closed" alone but "did it close after this job was last asked for", and a job is dropped only
 * where the answer is a proven yes. Everything else starts, and where the forge or Valkey could not say, the log names why
 * (`item_state_unknown`): dropping a wanted job without a word is worse than starting one nobody needs.
 *
 * WHEN A JOB WAS LAST ASKED FOR is the latest of three times. Its queue time, which stands for the event that made it: no
 * job carries its comment's, its review's or its label's own time, and a label event has none to carry. The queue time is
 * never before the event, so using it can only judge a request later than it was made: a request just before the close may
 * start, as today, and one made after the close is never dropped. `ITEM_CLOSE_SKEW_MS` covers a receiver whose clock runs
 * a little behind the forge's, the one way the queue time could read earlier than the event. A person's Start now, when
 * they pressed it. And the latest request that JOINED it (ask-time.mjs): a request made after the close that met this job
 * still waiting made no job of its own, and dropping this one would lose it.
 */
import { isForgeKind } from "./forges.mjs";
import { PR_CLOSE_ACTIONS } from "./triggers.mjs";
import { causeOf, workItemOf } from "./work-record.mjs";

/** The reason a dropped job ends with. */
export const ITEM_CLOSED_REASON = "item-closed";
/** How old a look, or this worker's own read, may be and still say that the item is open. */
export const ITEM_OPEN_FRESH_MS = 5 * 60_000;
/** How much earlier than the close a job may read as asked for and still count as asked after it (clocks, above). */
export const ITEM_CLOSE_SKEW_MS = 5_000;
/** The most one read of the item may hold a pickup, the token it needs included. */
export const ITEM_READ_TIMEOUT_MS = 10_000;
/** How many jobs this worker remembers having just read the item of, open; past it the oldest job's is read again. */
const OPEN_READS_MAX = 1_000;
/** How often a drop is judged again because another request joined the job meanwhile, before it starts instead. */
const LEAVE_TRIES = 5;

// Each forge's word for a close, an issue's and a pull request's alike. A test holds every issue action to it, so an
// issue trigger that gains an action other than a close has to be judged here first.
const CLOSE_WORDS = new Set(Object.values(PR_CLOSE_ACTIONS));

/** Whether a job is on an issue or a pull request: a forge job with a target, never a cron run on a repository. */
export function isOnItem(data) {
	return isForgeKind(data?.kind) && data.cron !== true && workItemOf(data.kind, data.repo, data.target) !== null;
}

/**
 * Why a job is never asked about its item, or null for one that is:
 *
 *   no-item   no issue or pull request is the job's: a local job (a local close listener's, a cron, roadmap or watch job)
 *             or a cron run on a repository. Notices and merge gate steps end before any job gets this far.
 *   own       pi-dispatch's own run (`purpose`): a merge review, a dispatcher's decision, an answer's draft, which keeps
 *             the item its question was asked on.
 *   close     a close trigger started it: the item being closed is what it was asked about.
 *   answer    it answers or continues a run that asked a person (a question's answer or continuation, an approval's
 *             decision or its deadline, a reply to a parked run), so a person asked for it after the run it belongs to. Not one a council settled.
 *   started   it is under way: a recovery of a run a stopped host left, or a later attempt. A later attempt is also what
 *             a person's Retry of a failed job is, under the first attempt's queue time, and the queue marks neither.
 *
 * A re-run or a fork from the console is none of these: its queue time is when the person asked, so one asked for on a
 * closed item starts by the rule every request starts by.
 */
export function itemClosedExempt(data, { attemptsMade = 0 } = {}) {
	if (data?.purpose !== undefined || data?.answerDraft !== undefined) return "own";
	if (!isOnItem(data)) return "no-item";
	const matched = data.trigger?.matched;
	if ((matched?.type === "issue" || matched?.type === "pull_request") && CLOSE_WORDS.has(matched.action)) return "close";
	// `replyReceivedAt` is set only on a reply held while its run was parking, and started by the worker once it had. What a project's
	// council settled (issue #1241) is nobody's answer, whatever the run before it was started by: its item closed, so it is dropped.
	const cause = causeOf(data);
	if (cause !== "council" && (["answer", "expiry"].includes(cause) || data.replyReceivedAt !== undefined)) return "answer";
	if (data.recoveryOf !== undefined || (Number.isSafeInteger(attemptsMade) && attemptsMade > 0)) return "started";
	return null;
}

/**
 * What the last look at the item itself read, `{ state, at }` (`at` the look's time), or null where the record does not
 * say. A look that could not read the item keeps what an earlier one saw under its own newer time, so only a look that
 * read it counts: `unreadable` says so for the pull request, and for the issue a missing ETag does (the look drops it with
 * a read that failed).
 */
export function itemSeen(record, target) {
	if (!itemEverRead(record, target) || !Number.isSafeInteger(record.lookedAt)) return null;
	if (target.type === "pull_request" ? record.unreadable === true : typeof record.etags?.item !== "string") return null;
	return { state: target.type === "pull_request" ? record.pr.state : record.itemState, at: record.lookedAt };
}

/**
 * Whether any look ever read this item with the jobs' credentials: an issue's state, or the head of the pull request,
 * whose record holds a stand-in without one until it was read. A 404 is the forge's answer for an item that is gone and
 * for one the credential may not see, and only this tells the two apart.
 */
export function itemEverRead(record, target) {
	if (record === null || typeof record !== "object") return false;
	// The pull request's own record, or the record of the issue it was joined to.
	if (target?.type === "pull_request") return record.pr?.number === target.number && typeof record.pr.head === "string";
	return record.type === "issue" && (record.itemState === "open" || record.itemState === "closed");
}

/**
 * Whether the item closed after the job was asked for: `{ closed: state }`, `{ ok: true }`, or `{ ok: true, unknown: why }`.
 * `fact` is the item as the forge just said it stands, `{ state, closedAt }` with `state` `open`, `closed`, `merged` or
 * `gone`; `askedAt` when the job was last asked for; `seen` the record's last look (`itemSeen`), however old.
 *
 * With no close time, the ask is compared with that look instead: an item seen open at or after it closed later still, so
 * the request is the older of the two. Nothing is dropped on less than that. An item that is gone needs no time at all:
 * nobody can ask on an item that is not there.
 */
export function closedSince(fact, { askedAt = null, seen = null } = {}) {
	if (fact.state === "open") return { ok: true };
	if (fact.state === "gone") return { closed: "gone" };
	if (!Number.isSafeInteger(askedAt)) return { ok: true, unknown: "ask-time" };
	if (Number.isSafeInteger(fact.closedAt)) return fact.closedAt > askedAt + ITEM_CLOSE_SKEW_MS ? { closed: fact.state } : { ok: true };
	return seen?.state === "open" && seen.at >= askedAt ? { closed: fact.state } : { ok: true, unknown: "close-time" };
}

/**
 * The pickup's check, `(data, { askedAt, attemptsMade, jobId, answers })` => `{ ok: true }` or `{ closed: state }`,
 * `askedAt` the later of the job's queue time and a Start now, `answers` true for a job the processor knows to answer a run
 * that asked (it is then exempt, as `answer` is above).
 *
 * ONLY THE FORGE'S OWN ANSWER DROPS A JOB, read now (`readItem`, the dated request's), bounded at ten seconds. The work
 * record can only save that read: a look that saw the item open in the last five minutes starts the job. So does this
 * worker's own read FOR THIS JOB, which a job handed back every minute (by a host without its secret bundle, say) would
 * otherwise make again each time; remembered per job and never per item, since two jobs wait on one item and the first may
 * be what closed it. A look newer than that read which says closed ends the memory. A record that says closed decides
 * nothing by itself, since the item may have been opened again since: the forge is asked.
 *
 * THE LAST WORD IS THE JOB'S OWN RECORD OF WHO JOINED IT (`asks`, ask-time.mjs), read only once the job would be dropped,
 * and then ended over in one step, so a request that joins in between is judged too, or keeps a job of its own. A job
 * that starts takes back an `ended` of its own: a drop or a join whose answer was lost may have written it, and while it
 * stood every request arriving during the run would make a second job for the same work.
 *
 * Never throws: a forge or a store that does not answer starts the job as before this check, with a line that says why.
 * The read mints the worker's own credential, as a status comment does, never the job's token, which is minted only past
 * the free refusals (`CONST-TOKEN-SCOPED-PER-JOB`).
 */
export function makeItemClosedCheck({ store = null, asks, readItem, now = Date.now, log = () => {}, readTimeoutMs = ITEM_READ_TIMEOUT_MS }) {
	const openReads = new Map();
	const fresh = (at) => Number.isSafeInteger(at) && Math.abs(now() - at) <= ITEM_OPEN_FRESH_MS;
	/** The item's record, through the join of a job's own pull request to its issue; null when there is none to read. */
	async function recordOf(own, target) {
		if (store === null) return null;
		try {
			const item = target.type === "pull_request" ? ((await store.aliasOf(own)) ?? own) : own;
			return (await store.read(item)).record ?? null;
		} catch {
			return null;
		}
	}
	async function readNow(data) {
		let timer;
		const late = new Promise((_, reject) => {
			timer = setTimeout(() => reject(Object.assign(new Error("the item read timed out"), { code: "timeout" })), readTimeoutMs);
		});
		try {
			return await Promise.race([Promise.resolve().then(() => readItem(data)), late]);
		} finally {
			clearTimeout(timer);
		}
	}
	function rememberOpen(jobId) {
		if (jobId === null) return;
		openReads.delete(jobId);
		openReads.set(jobId, now());
		if (openReads.size > OPEN_READS_MAX) openReads.delete(openReads.keys().next().value);
	}
	async function judge(data, { askedAt, attemptsMade, jobId, answers }) {
		if (answers || itemClosedExempt(data, { attemptsMade }) !== null) return { ok: true };
		const unknown = (why, fields = {}) => {
			log("item_state_unknown", { jobId, forge: data.kind, why, ...fields });
			return { ok: true, unknown: why };
		};
		const record = await recordOf(workItemOf(data.kind, data.repo, data.target), data.target);
		const seen = itemSeen(record, data.target);
		if (seen?.state === "open" && fresh(seen.at)) return { ok: true };
		const readOpenAt = openReads.get(jobId);
		if (fresh(readOpenAt) && !(seen !== null && seen.at > readOpenAt)) return { ok: true };
		let fact;
		try {
			fact = await readNow(data);
		} catch (error) {
			// 410 says the item was deleted. A 404 says so only where a look read the item before: a credential that may not
			// see a repository gets the same answer for an item that is open.
			if (error?.status !== 410 && !(error?.status === 404 && itemEverRead(record, data.target))) return unknown("read-failed", Number.isSafeInteger(error?.status) ? { status: error.status } : error?.code === "timeout" ? { timeout: true } : {});
			fact = { state: "gone", closedAt: null };
		}
		// An Azure DevOps work item's closed states are its process template's own words, so its state is not read (`OQ-060`).
		if (!["open", "closed", "merged", "gone"].includes(fact?.state)) return unknown("no-state");
		if (fact.state === "open") {
			rememberOpen(jobId);
			return { ok: true };
		}
		let latest = askedAt;
		for (let tries = 0; tries < LEAVE_TRIES; tries++) {
			const verdict = closedSince(fact, { askedAt: latest, seen });
			if (verdict.unknown !== undefined) return unknown(verdict.unknown);
			if (verdict.closed === undefined) return { ok: true };
			try {
				const joined = await asks.read(jobId);
				if (joined.at !== null && joined.at > latest) {
					latest = joined.at;
					continue;
				}
				if (await asks.leave(jobId, joined.raw)) return { closed: verdict.closed };
			} catch {
				return unknown("ask-time");
			}
		}
		return unknown("ask-time");
	}
	return async (data, { askedAt = null, attemptsMade = 0, jobId = null, answers = false } = {}) => {
		const verdict = await judge(data, { askedAt, attemptsMade, jobId, answers });
		// A fault here is Valkey's, and the reserve that comes next meets it too.
		if (verdict.closed === undefined && jobId !== null && isOnItem(data)) await asks.start(jobId).catch(() => {});
		return verdict;
	};
}
