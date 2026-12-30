/**
 * The job lifecycle feed (issue #1136, `INT-JOB-LIFECYCLE-FEED`): one append-only JSONL file per UTC day in the logs
 * folder, `<logs>/lifecycle/YYYY-MM-DD.jsonl`, that says what happened to each job (admitted, deduplicated, dropped,
 * deferred, started, parked, ended and the optional receipt), so a reader on the host learns a job's course without polling Valkey or reading
 * forge comments. Every value on a line is an id, a time, a count or a closed code: no title, body, comment, label,
 * message or path a payload chose. There is no transport and no Valkey key; a reader tails the file after a cursor.
 *
 * A LEAF the receiver and the console import (`@edgehero/pi-dispatch/lifecycle-feed`): it imports only node's fs and
 * path and the vocabulary leaves below, never the job path.
 *
 * WHO WRITES WHAT. The receiver and its poller write `admitted` for the jobs they queue, `deduplicated` and `dropped`;
 * the worker writes `admitted` at the first pickup of every other job (`workerAdmits`), `deferred`, `started`,
 * `parked`, `ended` and optionally `receipt`. A job removed before it runs ends where it is removed: `pi-dispatch cancel`, the console and
 * the `/dispatch` panel write its `ended` line (`lifecycleRemovalLines`), as the worker does for a cancelled local event
 * its sweep removes, and its `admitted` line first when it never reached a worker that would have written one. So every job that is admitted ends, and every job that ends was
 * admitted. The console and the panel also say when they start a job AGAIN (issue #1780), since its last line, `ended`, would
 * stand until a worker takes it: a retry's `deferred` line, and a re-run's `admitted` one, which the worker that picks the new
 * job up writes once more. Every other job they queue is admitted by that worker alone.
 *
 * A COUNCIL THAT DECIDES (issue #1241) says two things of its own: `settled`, a request it settled with nobody asked and the job that goes on by it, and
 * `switched`, which way a project's switch went and why. They are about no job's course, so neither admits nor ends one.
 *
 * ONE APPEND PER LINE. Each line is one `appendFileSync(path, line, { flag: "a", mode: 0o600 })`, as the allocation
 * audit file is written: the `a` flag is O_APPEND, so one line is one write at the file's end, and lines of at most
 * `LIFECYCLE_LINE_MAX` bytes from two processes on one host never interleave inside a line (measured, and held by a
 * test that two child processes appending at once leave only whole lines). The folder is created 0700 and each file
 * 0600, so the feed is one account's: a process of another account cannot write it.
 *
 * NEVER CUT, NEVER IN THE WAY. A line that would pass the bound is written once more with `target: null` (the one
 * field with no cap in the triggers file), and a line still too long is refused; neither is ever cut. A write never
 * throws: a feed that cannot be written says `lifecycle_feed_unwritable` at most once an hour, and the job goes on.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { SCHEDULER_ID_RE } from "./bullmq-internals.mjs";
import { DEFER_ID_RE, DEFER_LOCK_RE, DEFER_TIME_MAX_MS, DEFER_WHYS } from "./defer-reasons.mjs";
import { FORGE_KINDS, RUN_KINDS, isForgeKind } from "./forges.mjs";
import { isProjectId } from "./project-id.mjs";
import { RECORD_REASON_RE } from "./record-reason.mjs";
import { WORKER_NAME_RE } from "./worker-name.mjs";

/** The feed's folder under the logs folder. */
export const LIFECYCLE_DIR = "lifecycle";

/** What a line can say happened. */
export const LIFECYCLE_EVENTS = Object.freeze(["admitted", "deduplicated", "dropped", "deferred", "started", "parked", "receipt", "ended", "settled", "switched"]);

/**
 * Who wrote a line: the worker, the receiver serving webhooks, the receiver's poller, and, for a job they remove before
 * it runs, `pi-dispatch cancel` (`cli`), the operator console (`console`) and the `/dispatch` panel and its tools
 * (`panel`). The last two also for a job they start again (issue #1780).
 */
export const LIFECYCLE_WRITERS = Object.freeze(["worker", "receiver", "poller", "cli", "console", "panel"]);

/**
 * The `ended` line's `outcome`: a run record's (`INT-RUN-HISTORY-FILE-CONTRACT`), or `removed` for a job removed before
 * it ran, which writes no record. `removed` is the word `pi-dispatch cancel` says such a removal with ("removed <id>").
 */
export const LIFECYCLE_OUTCOMES = Object.freeze(["completed", "policy", "failed", "removed"]);

/** The most bytes one write may hold, its newline included. */
export const LIFECYCLE_LINE_MAX = 2048;

/** The most lines, and the most bytes of lines, one read returns. */
export const LIFECYCLE_READ_LINES_MAX = 500;
export const LIFECYCLE_READ_BYTES_MAX = 1024 * 1024;

/** How often a receiver, which has no retention sweep of its own, runs the feed's reaper after its boot pass. */
export const LIFECYCLE_REAP_EVERY_MS = 24 * 3_600_000;

/** How often the feed may say it cannot write, or refused a line. */
export const LIFECYCLE_LOG_EVERY_MS = 3_600_000;

/**
 * How long after a UTC day ends a reader still waits for its lines before it moves on to a later day's file. A line's
 * file is its `ts` day, and `ts` is read in the same synchronous call as the append, so a line of a day that has ended
 * lands within milliseconds of its end; the minute keeps a reader that sees the next day's file appear from stepping
 * past a line still landing in the day before.
 */
export const LIFECYCLE_DAY_GRACE_MS = 60_000;

/**
 * Every reason the receiver and its poller log on a drop today: the filters' verdicts (`receiver/src/filter*.mjs`) and
 * the close rule's (`receiver/src/close.mjs`), enumerated, the `review-` and `deferred-start-` ones included. A drop
 * whose reason is not here is written as `RECEIVER_DROP_OTHER`. `lifecycle-feed-receiver.test.mjs` holds this list to
 * the receiver's source both ways.
 */
export const RECEIVER_DROP_REASONS = Object.freeze([
	"action-not-actionable",
	"author-not-allowed",
	"close-number-not-matched",
	"closer-not-allowed",
	"deferred-start-label-gone",
	"deferred-start-wake",
	"missing-issue-number",
	"missing-pull-request",
	"missing-sender-id",
	"no-allowlisted-label",
	"no-flow",
	"no-label-change",
	"no-matching-close-trigger",
	"no-matching-pr-trigger",
	"no-repository",
	"no-review-body",
	"no-trigger-phrase",
	"pr-author-not-allowed",
	"review-author-not-allowed",
	"review-state-not-matched",
	"self",
	"unhandled-event",
]);

/** A drop's reason when it is none of `RECEIVER_DROP_REASONS`. */
export const RECEIVER_DROP_OTHER = "other";

/** A day file's name, the only names the reader opens and the reaper removes. */
const DAY_FILE_RE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/;
/**
 * A trigger's id as a line names it: a cron schedule's, a local event listener's or a watch rule's. The cron id is the
 * widest of the three: the triggers loader takes any `on.id` of its charset (`ID_CHARSET` in triggers.mjs, a leading
 * `.`, `_` or `-` included) of at most `CRON_ID_MAX` characters, under 200, which is the scheduler id rule the readers of
 * a cron id share (`SCHEDULER_ID_RE`, bullmq-internals.mjs). A local event listener's id (`LOCAL_EVENT_ID_RE`) and a
 * watch rule's (`WATCH_ID_RE`) are each a subset of it, so every id the loader accepts passes.
 */
export const LIFECYCLE_TRIGGER_ID_RE = SCHEDULER_ID_RE;
const TRIGGER_ID_RE = LIFECYCLE_TRIGGER_ID_RE;
/** A forge item's type as its job data names it (`target.type`), the word the run record reads its separator by. */
const TARGET_TYPES = Object.freeze(["issue", "pull_request"]);
/** A forge repository as its job data names it: no control byte, quote or backslash, at most 512 characters. */
const REPO_RE = /^[^\s"\\\x00-\x1f\x7f][^"\\\x00-\x1f\x7f]{0,511}$/;
/** A venue's name, `backends.mjs`'s `HOST_VENUE_NAME_RE`. */
const VENUE_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** An ISO UTC time as `toISOString` writes it. */
const TIME_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const DAY_MS = 86_400_000;

const own = (list, value) => typeof value === "string" && list.includes(value);
const count = (value, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(value) && value >= 0 && value <= max ? value : null);

/** An instant: epoch milliseconds (a writer's) or the ISO string a line holds (a reader's), as an ISO string, or null. */
function timeOf(value) {
	// Whole milliseconds: a writer's arithmetic (a jittered delay) need not produce one.
	if (typeof value === "number") return Number.isFinite(value) && value >= 0 && value <= DEFER_TIME_MAX_MS ? new Date(Math.floor(value)).toISOString() : null;
	return typeof value === "string" && TIME_RE.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

/**
 * A job line's target: `{ repo, type, number }` for a forge item, the repository forge-qualified and `type` its job
 * data's `issue` or `pull_request` (a GitLab issue and merge request, or an Azure work item and pull request, can share a
 * number, which the type tells apart, as the run record's separator does), `{ folder }` (an absolute path), or null.
 */
function targetOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
	if (typeof value.repo === "string") {
		const colon = value.repo.indexOf(":");
		const forge = colon > 0 ? value.repo.slice(0, colon) : null;
		const number = Number.isSafeInteger(value.number) && value.number > 0 ? value.number : null;
		if (!own(FORGE_KINDS, forge) || !REPO_RE.test(value.repo.slice(colon + 1))) return null;
		// Issue #834: a cron run on a repository has no item, so its target is the repository alone.
		if (value.type === undefined && value.number === undefined) return { repo: value.repo };
		return own(TARGET_TYPES, value.type) && number !== null ? { repo: value.repo, type: value.type, number } : null;
	}
	if (typeof value.folder === "string") return value.folder.startsWith("/") && value.folder.length <= 4096 && !/[\x00-\x1f\x7f]/.test(value.folder) ? { folder: value.folder } : null;
	return null;
}

/** Each field's rule: its value as a line holds it, or null when it fails (`reason` on a drop: `RECEIVER_DROP_OTHER`). */
const FIELD_RULES = Object.freeze({
	jobId: (v) => (typeof v === "string" && DEFER_ID_RE.test(v) ? v : null),
	recoveryOf: (v) => (typeof v === "string" && DEFER_ID_RE.test(v) ? v : null),
	// Issue #1394: on a `lock-busy` deferral, the named lock and the job holding it (a job id, never a host).
	holder: (v) => (typeof v === "string" && DEFER_ID_RE.test(v) ? v : null),
	lock: (v) => (typeof v === "string" && DEFER_LOCK_RE.test(v) ? v : null),
	survivingJobId: (v) => (typeof v === "string" && DEFER_ID_RE.test(v) ? v : null),
	kind: (v) => (own(RUN_KINDS, v) ? v : null),
	trigger: (v) => (Number.isSafeInteger(v) && v >= 0 ? v : typeof v === "string" && TRIGGER_ID_RE.test(v) ? v : null),
	target: targetOf,
	finishedAt: timeOf,
	end: (v) => own(["completed", "failed", "refused", "stopped", "held"], v) ? v : null,
	windowEndsAt: timeOf,
	until: timeOf,
	why: (v) => (typeof v === "string" && Object.hasOwn(DEFER_WHYS, v) ? v : null),
	forge: (v) => (own(FORGE_KINDS, v) ? v : null),
	venue: (v) => (typeof v === "string" && VENUE_RE.test(v) ? v : null),
	attempt: (v) => (Number.isSafeInteger(v) && v >= 1 && v <= 1_000_000 ? v : null),
	outcome: (v) => (own(LIFECYCLE_OUTCOMES, v) ? v : null),
	budgetReservedMicros: (v) => count(v),
	costMicros: (v) => count(v),
	settledMicros: (v) => count(v),
	// Issue #1241: a project's council that decides: its project, the settled request's kind, the council, and which way its switch went.
	project: (v) => (typeof v === "string" && isProjectId(v) ? v : null),
	request: (v) => (own(["approval", "question"], v) ? v : null),
	council: (v) => (typeof v === "string" && /^[a-f0-9]{64}$/.test(v) ? v : null),
	switch: (v) => (own(["on", "off"], v) ? v : null),
});

/** The fields each event carries, in the order a line writes them. */
export const LIFECYCLE_FIELDS = Object.freeze({
	admitted: Object.freeze(["jobId", "kind", "trigger", "target"]),
	deduplicated: Object.freeze(["survivingJobId", "windowEndsAt", "trigger", "target"]),
	dropped: Object.freeze(["reason", "forge", "target"]),
	deferred: Object.freeze(["jobId", "recoveryOf", "until", "why", "lock", "holder", "trigger", "target"]),
	started: Object.freeze(["jobId", "recoveryOf", "venue", "attempt", "trigger", "target"]),
	parked: Object.freeze(["jobId", "recoveryOf", "trigger", "target"]),
	receipt: Object.freeze(["jobId", "finishedAt", "end", "reason", "target"]),
	ended: Object.freeze(["jobId", "recoveryOf", "outcome", "reason", "budgetReservedMicros", "costMicros", "settledMicros", "trigger", "target"]),
	settled: Object.freeze(["jobId", "project", "council", "request", "trigger", "target"]),
	switched: Object.freeze(["project", "switch", "reason"]),
});

/** One field of `event` through its rule. `reason` is the one field whose rule depends on the event. */
function fieldOf(event, name, value) {
	if (name === "reason") {
		if (event === "dropped") return typeof value === "string" && RECEIVER_DROP_REASONS.includes(value) ? value : RECEIVER_DROP_OTHER;
		return typeof value === "string" && RECORD_REASON_RE.test(value) ? value : null;
	}
	return FIELD_RULES[name](value);
}

/**
 * A line rebuilt through the rules: the envelope (`v`, `ts`, `event`, `writer`, `host`) and the event's own fields,
 * nothing else, each value its rule's or null. Null for a value that is no line of this version (no object, another
 * `v`, an event outside `LIFECYCLE_EVENTS`). The writer builds every line through it, and the reader rebuilds every
 * line it returns through it, so a file edited by hand returns nothing a writer could not have written.
 */
export function lifecycleLineOf(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value) || value.v !== 1 || !own(LIFECYCLE_EVENTS, value.event)) return null;
	const line = { v: 1, ts: timeOf(value.ts), event: value.event, writer: own(LIFECYCLE_WRITERS, value.writer) ? value.writer : null, host: typeof value.host === "string" && WORKER_NAME_RE.test(value.host) ? value.host : null };
	for (const name of LIFECYCLE_FIELDS[value.event]) line[name] = fieldOf(value.event, name, value[name]);
	// A damaged receipt must not resemble a successful scheduling claim. Other feed lines may
	// contain unknowns, but a reader cannot reconstruct a missing target, end or transition.
	if (value.event === "receipt") {
		// Do not import the current worker's reason catalog into this shared leaf. A later
		// worker may add a token. The writer intersects reasons with its catalog, and the
		// reader preserves only the bounded token, never interpreting one it does not know.
		const delivery = /^gh-poll-e([1-9][0-9]{0,15})$/.exec(line.jobId);
		if (line.writer !== "worker" || !line.host || !line.end || !delivery || !Number.isSafeInteger(Number(delivery[1])) ||
			value.recoveryOf != null || !line.ts || !line.finishedAt ||
			new Date(line.ts).toISOString() !== line.ts || new Date(line.finishedAt).toISOString() !== line.finishedAt ||
			!line.target?.number || !/^github:[a-z0-9_-]+\/[a-z0-9_.-]+$/i.test(line.target.repo) ||
			(value.reason != null && (!line.reason || line.end === "completed"))) return null;
	}
	return line;
}

/**
 * A job line's `trigger`, `target` and `recoveryOf`, from the job's own data (its BullMQ `data`, or the job object a
 * producer builds before it queues it, with its forge `kind`), the fields the run record reads for its trigger
 * attribution, target and recovery (`buildRecord`, `targetFor`, `recordedRecoveryOf`): `trigger` is the matched forge
 * trigger's index (`trigger.matched.index`), a cron schedule's or a local event listener's id (`trigger.id`) or a watch
 * rule's (`watch.ruleId`); `target` is the forge item (`repo`, forge-qualified as a resident's `reads.repos` names it,
 * `target.type` and `target.number`) or a local job's folder; `recoveryOf` is the run a recovery job (`<runId>.r<n>`)
 * continues, so a reader joins its lines to that run's. Each is null when the data has none. Never throws.
 */
export function lifecycleJobFields(data) {
	const d = data !== null && typeof data === "object" ? data : {};
	let trigger = null;
	let target = null;
	let recoveryOf = null;
	try {
		const index = d.trigger?.matched?.index;
		if (Number.isSafeInteger(index) && index >= 0) trigger = index;
		else if (typeof d.trigger?.id === "string" && TRIGGER_ID_RE.test(d.trigger.id)) trigger = d.trigger.id;
		else if (typeof d.watch?.ruleId === "string" && TRIGGER_ID_RE.test(d.watch.ruleId)) trigger = d.watch.ruleId;
		if (isForgeKind(d.kind) && typeof d.repo === "string") target = d.cron === true ? targetOf({ repo: `${d.kind}:${d.repo}` }) : d.target ? targetOf({ repo: `${d.kind}:${d.repo}`, type: d.target.type, number: d.target.number }) : null;
		else if (d.kind === "local" && typeof d.folder === "string") target = targetOf({ folder: d.folder });
		recoveryOf = FIELD_RULES.recoveryOf(d.recoveryOf);
	} catch {
		// A getter that throws on job data leaves the fields unknown; the line is still written.
	}
	return { trigger, target, recoveryOf };
}

/**
 * WHETHER THE WORKER ADMITS A JOB AT ITS PICKUP (the rule for every enqueue path but the receiver's). The receiver and
 * its poller write `admitted` when they queue a job, and they queue every forge job they build from a delivery
 * through `enqueueForgeJob`, under the delivery's semantic window. So the worker admits a job at its first pickup
 * unless the job's own state says the receiver did: a forge job (`kind`) queued under a semantic window
 * (`deduplicationId`, the window's id BullMQ keeps on the job), whose delivery id is not one the console mints
 * (`console-`), and that is not a held reply the worker started itself (`replyReceivedAt`: the held settle sets it, and
 * so does the console's parked answer, whose `console-` delivery id already makes it the worker's). Everything else is
 * the worker's: cron and local jobs, chained and forked jobs, watch jobs (the receiver queues them, without a window),
 * the console's fires, re-runs and answers, a late message's or a question's continuation (queued without a window), and
 * a duplicate notice. A deferred-start wake notice is no request and is admitted by nobody. Only attempt 0 and the first
 * pickup (`attemptsStarted`, which BullMQ counts on every move to active, deferrals included), and never a recovery
 * (`<runId>.r<n>`, whose `recoveryOf` names the run it continues, which was admitted already).
 */
export function workerAdmits(job) {
	try {
		const data = job?.data ?? {};
		if (Number.isInteger(job?.attemptsMade) && job.attemptsMade !== 0) return false;
		if (Number.isInteger(job?.attemptsStarted) && job.attemptsStarted > 1) return false;
		if (data.recoveryOf !== undefined) return false;
		if (data.deferredStartWake !== undefined) return false;
		const delivery = data.trigger?.deliveryId;
		const receiverQueued = isForgeKind(data.kind) && typeof job?.deduplicationId === "string" && job.deduplicationId !== "" && !(typeof delivery === "string" && delivery.startsWith("console-")) && data.replyReceivedAt === undefined;
		return !receiverQueued;
	} catch {
		return false;
	}
}

/** An `admitted` line's fields for a job the worker admits: its id, its kind (the data's, else the queue job's name). */
export function lifecycleAdmittedFields(job) {
	let kind = null;
	try {
		kind = job?.data?.kind ?? job?.name ?? null;
	} catch {
		// A getter that throws leaves the kind unknown.
	}
	return { jobId: job?.id, kind, ...lifecycleJobFields(job?.data) };
}

/**
 * Whether the feed follows a job at all: every job but a deferred-start wake notice, which is no request, is admitted by
 * nobody and so never ends either. Never throws.
 */
export function lifecycleFollows(data) {
	try {
		return !(data !== null && typeof data === "object" && data.deferredStartWake !== undefined);
	} catch {
		return false;
	}
}

/**
 * The lines of a job removed before it ran (`removeQueuedJob`, `removeHeldJob`, the local event reconciler), written
 * through `feed` by the process that removed it, once its removal succeeded: its `ended` line, outcome `removed`, with
 * no reason and no money (a removal writes no run record and spends nothing), and before it its `admitted` line when no
 * process wrote one: a job the worker admits at its first pickup (`workerAdmits`) that never reached a worker
 * (`attemptsStarted` 0). A job the receiver queued was admitted when it was queued, and a job a worker took once was
 * admitted then. So a job removed before any pickup still has both lines. Nothing for a wake notice. Never throws.
 */
export function lifecycleRemovalLines(feed, job) {
	try {
		if (typeof feed?.write !== "function" || !lifecycleFollows(job?.data)) return;
		const started = Number.isInteger(job?.attemptsStarted) && job.attemptsStarted > 0;
		if (!started && workerAdmits(job)) feed.write("admitted", lifecycleAdmittedFields(job));
		feed.write("ended", { jobId: job?.id, outcome: "removed", reason: null, budgetReservedMicros: null, costMicros: null, settledMicros: null, ...lifecycleJobFields(job?.data) });
	} catch {
		// A line about a removal is never a reason for the removal to fail.
	}
}

/**
 * The writer, one per process. `logsDir` is the logs folder (`logsDirPath(env)`), `writer` one of
 * `LIFECYCLE_WRITERS` (another throws: a wiring defect), `host` the writing worker's or receiver's name (a name outside
 * `WORKER_NAME_RE` is written as null), `enabled` false writes nothing, `now` the clock a line's `ts` and its file are
 * read from, `log(event, fields)` the process's own log. `lineMax` is the bound, for a test of the refusal alone.
 *
 * `write(event, fields)` builds the line through the rules (`lifecycleLineOf`), appends it to the file of its `ts`'s
 * UTC day, and answers true when it was written; false when the feed is off, the event is unknown, the line was
 * refused, or the write failed. It never throws, whatever `fs`, `now` or `log` do.
 *
 * `mark()` is for a line about a job a worker may take at the same moment (issue #1780: a retry, a re-run). Call it before the
 * job is queued: it answers a `write` that says nothing where a line of that job was added since. Measured with an idle worker
 * on one host: its `started` stood before the console's line in 9 of 300 retries, and its `ended` in 2, in all 300 where the
 * console was busy for 25 ms. A `deferred` after that `ended` would leave a reader waiting for a job that is over. The look and
 * the write are one step of this process, so what is left is another process's line between two system calls. Where the look
 * fails nothing is written either: no line is what a reader had before, a late one is wrong.
 */
export function makeLifecycleFeed({ logsDir, writer, host = null, enabled = true, fs = nodeFs, now = () => Date.now(), log = () => {}, lineMax = LIFECYCLE_LINE_MAX } = {}) {
	if (!LIFECYCLE_WRITERS.includes(writer)) throw new TypeError(`makeLifecycleFeed needs a writer of ${LIFECYCLE_WRITERS.join(", ")}`);
	const dir = typeof logsDir === "string" && logsDir !== "" ? join(logsDir, LIFECYCLE_DIR) : null;
	const name = typeof host === "string" && WORKER_NAME_RE.test(host) ? host : null;
	const said = { unwritable: -Infinity, tooLong: -Infinity };
	// Every line about the feed goes through `say`, at most once an hour each: a logger or a clock that throws is
	// swallowed, since a line about the feed must never become a throw into the job it describes.
	const say = (which, event, fields) => {
		try {
			const at = now();
			if (at - said[which] < LIFECYCLE_LOG_EVERY_MS) return;
			said[which] = at;
			log(event, fields);
		} catch {
			// The line is lost; the job goes on.
		}
	};
	const write = (event, fields = {}) => put(event, fields, () => false);
	// `spoken` is asked last of all, with the line made and its folder there, so nothing but the append comes after its look.
	const put = (event, fields, spoken) => {
		if (enabled !== true || dir === null) return false;
		try {
			if (!LIFECYCLE_EVENTS.includes(event)) return false;
			const ts = new Date(now()).toISOString();
			const raw = fields !== null && typeof fields === "object" ? fields : {};
			const value = lifecycleLineOf({ ...raw, v: 1, ts, event, writer, host: name });
			if (value === null) return false;
			let line = JSON.stringify(value);
			if (event !== "receipt" && Buffer.byteLength(line) + 1 > lineMax) line = JSON.stringify({ ...value, target: null });
			if (Buffer.byteLength(line) + 1 > lineMax) {
				say("tooLong", "lifecycle_line_too_long", { event });
				return false;
			}
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			if (spoken()) return false;
			fs.appendFileSync(join(dir, `${ts.slice(0, 10)}.jsonl`), `${line}\n`, { flag: "a", mode: 0o600 });
			return true;
		} catch (error) {
			say("unwritable", "lifecycle_feed_unwritable", { reason: typeof error?.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(error.code) ? error.code : "error" });
			return false;
		}
	};
	const dayOf = () => new Date(now()).toISOString().slice(0, 10);
	const sizeOf = (day) => {
		try {
			return fs.statSync(join(dir, `${day}.jsonl`)).size;
		} catch (error) {
			return error?.code === "ENOENT" ? 0 : null;
		}
	};
	/** Whether a line of `jobId` was added to `day`'s file past `from`; null where that could not be read, or is more than one look takes. */
	const saidSince = (jobId, day, from) => {
		const size = from === null ? null : sizeOf(day);
		if (size === null || size - from > LIFECYCLE_READ_BYTES_MAX) return null;
		if (size <= from) return false;
		const buf = Buffer.alloc(size - from);
		const fd = fs.openSync(join(dir, `${day}.jsonl`), (fs.constants?.O_RDONLY ?? 0) | (fs.constants?.O_NOFOLLOW ?? 0));
		try {
			if (fs.readSync(fd, buf, 0, buf.length, from) !== buf.length) return null;
		} finally {
			fs.closeSync(fd);
		}
		return buf.includes(`"jobId":${JSON.stringify(jobId)},`);
	};
	const mark = () => {
		if (enabled !== true || dir === null) return () => false;
		let day = null;
		let from = null;
		try {
			day = dayOf();
			from = sizeOf(day);
		} catch {
			// A clock that throws marks nothing, so nothing is written.
		}
		const spoken = (jobId) => {
			try {
				const today = dayOf();
				return day === null || saidSince(jobId, day, from) !== false || (today !== day && saidSince(jobId, today, 0) !== false);
			} catch {
				return true;
			}
		};
		return (event, fields = {}) => put(event, fields, () => spoken(fields.jobId));
	};
	return { write, mark, dir };
}

/**
 * The reaper of the day files, on `PI_LOG_RETENTION_DAYS` like the run history, run by the worker and by the receiver:
 * a file whose last write (mtime) is older than the retention goes, 0 keeps everything. Only `YYYY-MM-DD.jsonl` names
 * in `lifecycle/` are touched, through `lstat`, so a symlink is never followed and never removed, and nothing an
 * operator put there goes. Never throws.
 */
export function makeLifecycleFeedReaper({ logsDir, retentionDays, fs = nodeFs, now = () => Date.now(), log = () => {} } = {}) {
	const dir = join(String(logsDir), LIFECYCLE_DIR);
	const say = (event, fields) => {
		try {
			log(event, fields);
		} catch {
			// A line about the sweep is never a reason for it to throw.
		}
	};
	return async function reapLifecycleFeed({ stopped = () => false } = {}) {
		if (!Number.isSafeInteger(retentionDays) || retentionDays <= 0) return;
		let names;
		try {
			names = fs.readdirSync(dir);
		} catch (err) {
			if (err?.code !== "ENOENT") say("lifecycle_feed_reaper_skipped", { reason: typeof err?.code === "string" ? err.code : "error" });
			return;
		}
		let cutoff;
		try {
			cutoff = now() - retentionDays * DAY_MS;
		} catch {
			return;
		}
		for (const file of names) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) return;
			if (!DAY_FILE_RE.test(file)) continue;
			try {
				const st = fs.lstatSync(join(dir, file));
				if (st.isFile() && st.mtimeMs < cutoff) {
					fs.unlinkSync(join(dir, file));
					say("reaped_lifecycle_feed", { file });
				}
			} catch (err) {
				say("lifecycle_feed_reaper_skipped", { file, reason: typeof err?.code === "string" ? err.code : "error" });
			}
		}
	};
}

/**
 * A reader's cursor, `YYYY-MM-DD:<byte offset>` (a real UTC day, a decimal offset with no leading zero), as
 * `{ day, offset }`, or null for anything else. A malformed cursor is never read as the start.
 */
export function parseLifecycleCursor(text) {
	if (typeof text !== "string" || text.length > 32) return null;
	const m = /^(\d{4}-\d{2}-\d{2}):(0|[1-9]\d{0,15})$/.exec(text);
	if (!m) return null;
	const start = Date.parse(`${m[1]}T00:00:00.000Z`);
	if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== m[1]) return null;
	const offset = Number(m[2]);
	return Number.isSafeInteger(offset) ? { day: m[1], offset } : null;
}

/**
 * Read the feed after a cursor. `after` is a cursor from an earlier read, or absent to start at the oldest day file;
 * `limit` (1 to 500) and `maxBytes` (`LIFECYCLE_LINE_MAX` to 1 MiB) bound the read, a value outside its range read as
 * the nearest bound. Answers `{ lines, next }`: the lines in file order, each rebuilt through `lifecycleLineOf` (a line
 * that does not parse is passed over), and the cursor after the last line read, or `after` itself when nothing was
 * read (null when there was no cursor and no file). A partial last line is left for the next read, which returns it
 * whole. At the end of a day's file the read goes on into the next day file only once that day has ended and
 * `LIFECYCLE_DAY_GRACE_MS` has passed, so no line still landing in it is stepped over; a day that has ended that long
 * ago and ends in a partial line (a write cut short by a crash) has that tail passed over.
 *
 * `{ refused: "cursor-invalid" }` for a cursor `parseLifecycleCursor` refuses; `{ unreadable: <code> }` when the
 * folder or a file could not be read. Never throws. Only `YYYY-MM-DD.jsonl` names are read, opened with O_NOFOLLOW, so
 * a symlink planted in the folder is never followed.
 */
export function readLifecycleFeed({ logsDir, after = null, limit = LIFECYCLE_READ_LINES_MAX, maxBytes = LIFECYCLE_READ_BYTES_MAX, fs = nodeFs, now = () => Date.now() } = {}) {
	const from = after === null || after === undefined ? null : parseLifecycleCursor(after);
	if (after !== null && after !== undefined && from === null) return { refused: "cursor-invalid" };
	const lineCap = Number.isSafeInteger(limit) ? Math.min(Math.max(limit, 1), LIFECYCLE_READ_LINES_MAX) : LIFECYCLE_READ_LINES_MAX;
	const byteCap = Number.isSafeInteger(maxBytes) ? Math.min(Math.max(maxBytes, LIFECYCLE_LINE_MAX), LIFECYCLE_READ_BYTES_MAX) : LIFECYCLE_READ_BYTES_MAX;
	const codeOf = (err) => (typeof err?.code === "string" && /^[A-Z][A-Z0-9_]{0,31}$/.test(err.code) ? err.code : "error");
	const dir = join(String(logsDir), LIFECYCLE_DIR);
	let names;
	try {
		names = fs.readdirSync(dir);
	} catch (err) {
		if (err?.code === "ENOENT") names = [];
		else return { unreadable: codeOf(err) };
	}
	const days = names.map((name) => DAY_FILE_RE.exec(name)?.[1]).filter((day) => day !== undefined && (from === null || day >= from.day)).sort();
	let clock;
	try {
		clock = now();
	} catch {
		clock = Date.now();
	}
	const ended = (day) => clock >= Date.parse(`${day}T00:00:00.000Z`) + DAY_MS + LIFECYCLE_DAY_GRACE_MS;
	const lines = [];
	let bytes = 0;
	let next = from === null ? null : `${from.day}:${from.offset}`;
	// The day the cursor is in: a read leaves it for a later file only once it has ended (`ended`).
	let current = from?.day ?? null;
	const flags = fs.constants?.O_RDONLY ?? 0;
	const noFollow = fs.constants?.O_NOFOLLOW ?? 0;
	for (const day of days) {
		if (current !== null && day !== current && !ended(current)) break;
		let pos = from !== null && day === from.day ? from.offset : 0;
		current = day;
		next = `${day}:${pos}`;
		let fd;
		try {
			fd = fs.openSync(join(dir, `${day}.jsonl`), flags | noFollow);
		} catch (err) {
			// Reaped since the listing, or a symlink O_NOFOLLOW refused: there is nothing of this day to read.
			if (err?.code === "ENOENT" || err?.code === "ELOOP") continue;
			return { unreadable: codeOf(err) };
		}
		try {
			const st = fs.fstatSync(fd);
			if (!st.isFile()) continue;
			const size = st.size;
			if (pos > size) pos = size;
			while (lines.length < lineCap && pos < size && bytes < byteCap) {
				const want = Math.min(size - pos, byteCap - bytes);
				const buf = Buffer.alloc(want);
				const got = fs.readSync(fd, buf, 0, want, pos);
				if (got <= 0) break;
				let start = 0;
				let took = 0;
				for (let nl = buf.indexOf(10, 0); nl !== -1 && nl < got && lines.length < lineCap; nl = buf.indexOf(10, start)) {
					let parsed = null;
					try {
						parsed = lifecycleLineOf(JSON.parse(buf.toString("utf8", start, nl)));
					} catch {
						parsed = null;
					}
					if (parsed !== null) lines.push(parsed);
					took += nl + 1 - start;
					start = nl + 1;
				}
				pos += took;
				bytes += took;
				if (took > 0) continue;
				// No whole line in what was read. At the file's end that is a line still being written, left for the next
				// read, unless its day has long ended (a write a crash cut short), which is passed over. A run longer than a
				// fresh budget with no newline is no line this feed writes: it is passed over, and the next read starts in it
				// and passes over its tail, which does not parse.
				if (pos + got >= size) {
					if (ended(day)) pos = size;
				} else if (bytes === 0) {
					pos += got;
				}
				break;
			}
			next = `${day}:${pos}`;
			if (pos < size) break;
		} catch (err) {
			return { unreadable: codeOf(err) };
		} finally {
			try {
				fs.closeSync(fd);
			} catch {
				// A descriptor that will not close has nothing left to give.
			}
		}
	}
	return { lines, next };
}
