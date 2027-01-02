/**
 * The resident supervisor (issue #1136, `DES-RESIDENT-SUPERVISOR`): one per worker, for the entries of the `residents`
 * block whose `worker` is this worker's name, and for no other. A resident is never a queue job: no BullMQ job, no
 * processor, no slot, no folder lock. It is started, watched, restarted, stopped and recorded here, outside the job
 * slots, under its own lease.
 *
 * THE STATES are closed (`RESIDENT_STATES`): `starting`, `running`, `restarting` (inside a backoff), `paused` (a person's
 * pause, an exit 2, or the fleet kill switch, which is read from the queues and never stored), `crash-loop`, `stopped`,
 * `refused` (with a closed reason, `RESIDENT_REFUSAL_REASONS`) and `elsewhere` (another holder has the lease). The last is
 * this slot's own word and is never stored (issue #1153): a worker without the lease writes no status, so a reader says
 * it from the lease (`residentElsewhereOf`). A slot that finds the lease held under its own worker name with another
 * token leaves the duplicate-name note instead, every tick while it does (`state.noteElsewhere`, outside the fence,
 * set-only, 60 s), timing that token on its monotonic clock: with it, a second live worker carrying the name is told from
 * this worker's own restart, whose old lease nobody renews and which lapses inside the lease's TTL (`residentTwinOf`).
 *
 * THE TICK, every 5 s, never two at once (a tick that comes while one runs is skipped): read the kill switch
 * (`isPaused`, which FAILS CLOSED: a flag that could not be read starts nothing) and the stored pauses, renew every lease
 * this worker holds, then take one step per resident. The steps run side by side, one at a time per resident; the tick
 * waits for the steps it began, so a step still running (a 30-second stop, a settlement waiting out its bound) holds the
 * next tick's steps back, never a lease. STARTS are one at a time (`tryStart`), so each start's host budget check sees
 * what the start before it reserved.
 *
 * THE GUARD (`guardAll`), on its own 5 s timer from boot until the stop has stopped every resident, and at the head of
 * every tick: each lease this worker holds is renewed, and a lease that has gone 15 s without a successful renew (or
 * was answered "not yours") is fenced at once (`fenceOnce`), each resident on its own, never awaiting any step. So the
 * fence acts on a resident even while its step is busy, and the bound (15 s, plus at most one 5 s guard tick, plus the
 * withdrawal's bounded wait, plus the fence's 5 s grace, under the 30 s TTL) holds whatever a step does. A step that
 * resumes behind a lapsed lease writes nothing: `held(slot)` is asked before every write, and a stop that finds it gone
 * leaves the rest to the fence.
 *
 * THE RESERVATION (`reserves`, `residentReservationsOf`): a resident counts in the host budget from the moment it passes
 * `residentFits` (starting, running, restarting in a backoff), and while another process on THIS host holds its lease
 * (`elsewhere` here: that container runs on this host); never from boot alone, and never while refused, paused, stopped
 * as a crash loop, stopped, or held by another host.
 *
 * ONE STOP ORDER for every stop path (`stopRun`): withdraw the forge credential (a writer's: the drop's `forge` becomes
 * null, then its token is revoked; a model key is not withdrawn first, it leaves with the container), stop the container
 * (SIGTERM, 30 s grace), remove its grant, remove its network, write its record and segment summary and audit row, and
 * release the lease where the resident leaves this worker (removed, moved, the worker stopping). The SELF-FENCE
 * (`selfFence`, run by THE GUARD) after 15 s without a renew stops in the same order, its withdrawal included, with a 5 s
 * grace so the container is gone before the lease can lapse to a successor (15 s, plus at most one 5 s guard tick, plus
 * the withdrawal's bounded wait, plus 5 s, under the 30 s TTL), and writes NOTHING after the network: no record, no
 * summary, no status, no audit, since a successor may already hold the lease.
 * The next holder records that segment `crashed` when it takes the lease (`settleOpen`). A container that ended with its
 * signed line leaves that line and its hold in this process's memory (`slot.unsettled`, issue #1889), and where this
 * same process takes the lease again the hold settles from it, before the walk floors what is still held. An audit row that cannot be
 * written refuses a START; a stop never waits on one. Once the worker is stopping, nothing is started or restarted: an
 * exit seen then is recorded `worker-stop`.
 *
 * EGRESS (`egress`): every 30 s a running resident's proxy is checked on its network with its grant at each address it
 * holds there (`reattach`), and put back where it is not, audited `egress-reattached`. A grant that could not be written
 * again (issue #1152) leaves the proxy taken off its network through the detach gate, or, where the gate refused or the
 * disconnect failed, on it without the grant: the run keeps that fact (`egressLost`) and its status says it
 * (`egress.lost`), audited `egress-lost`, until a later check writes the grant. A check that could not read the proxy
 * at all (issue #1158, `proxy-unread`) keeps its own fact (`egressUnread`, `{ since }`, the first such check), which
 * its status says too, until a later check reads the proxy. The container keeps running.
 *
 * SPEND (issue #1136, a model-side resident, `spend` and `models`): each start resolves the provider keys again and
 * writes the models.json copy (`models.prepare`), then reserves the segment's hold (`spend.open`) before anything is
 * made for the container, so a refused key or reservation is a refused start, never a restart; a start given up after
 * the reserve gives the hold back (one whose lease lapsed meanwhile writes nothing, THE GUARD, and leaves the hold to the
 * next holder's walk). The reservation is the container's cap, its keys and session model go in its env.
 * Every segment close settles its hold behind the fence (`closeSegment`), the self-fence never does: the next holder
 * walks the resident's listed days right after its acquire and floors every hold still held (`spend.walk`), before
 * anything starts. A spent hold (the runner's `resident-hold-spent`) is a planned end, and for the rest of that UTC day
 * the resident starts with no key, no session model and a cap of 0 (`hold-spent`), told so (`PI_RESIDENT_KEYLESS`) so
 * that its runner refuses a model call and goes on, until 00:00:00 UTC ends that container and the next one reserves
 * the new day. A container with no hold that still ends on a spent hold (its code
 * called a model with nothing to spend: an image that does not know the keyless rest of the day, `PI_RESIDENT_KEYLESS`)
 * starts again after the restart backoff, counted toward no crash loop, and is still shown `hold-spent`. The spent day
 * is also marked in its ledger hash (resident-segments.mjs, A SPENT DAY), so a restart or another holder on the same UTC
 * day starts keyless too.
 *
 * CREDENTIALS (issue #1136, a writer-side resident, `credentials`): each start takes a token from the operator's
 * renewable profile, makes the drop folder fresh and stages the file secrets (`credentials.prepare`), before anything is
 * made for the container, so a refused profile, token or file secret is a refused start, never a restart; a start given
 * up after it withdraws the token again. Once the container runs its renewals are armed (`credentials.arm`), with no
 * activity channel. A token that could not be renewed before it ran out stops the resident (`credential-expired`, shown
 * `refused` with its backoff, never counted as a restart). Every stop path withdraws first, the self-fence and the boot
 * sweep included, and removes the drop and file secrets folders once the container is gone (`credentials.remove`).
 *
 * PAGES (issue #1162, an entry with `pages`): the outlet folder is made at each start (and never removed at a stop) and
 * mounted read-write at `/pages`; while the container runs it is read once a minute beside the egress check, and once more
 * at each segment end after the halt and before the credentials are removed (`pages.read`), each time behind the fence
 * and with the secret values the container holds, so what it writes is cleaned of them. Its `page.json` (issue #1164) is
 * judged and published as `resident:page:<name>` on each of those reads, a refusal keeping the last good page, and the
 * key is deleted behind the fence when the entry or its `pages` goes.
 *
 * QUESTIONS (issue #1166, an entry with `pages.questions`, `questions`): its inbox folder is made at each start (and never
 * removed) and mounted read-only at `/inbox`. A page judged with its `question` blocks is synced to their records behind
 * the lease (`questions.sync`) whenever it changed, before it is published; every tick while the container runs, and
 * right before each start, the answers a person gave are written into that folder and claimed (`questions.deliver`), so
 * a stopped resident's answer waits for its next start. An entry that stops asking, or goes, has its open and answered
 * records withdrawn (`questions.withdrawAll`, cause `policy`), once per slot, before its page is deleted.
 *
 * MESSAGES (issue #1266, an entry with `messages`, `messages`): every tick while the container runs, and right before
 * each start, the messages to it are judged against the triggers file as it reads now and delivered into its
 * `/inbox/messages` behind the lease (`messages.deliver`, resident-message-flow.mjs), so a stopped resident's message
 * waits for its next start; an entry that no longer declares the way one came has it refused there, never delivered, and
 * an entry that dropped `messages` has what waited for it refused at its next start. Every tick while it runs, its
 * `/pages/outbox.json` is read when it moved (`messages.outbox`), with the secret values its container holds so what it
 * sends is cleaned of them, and once more at each segment end after the halt, behind the lease, so an entry written in
 * its last seconds is still sent or refused. Its status says `messages: { people }` while its entry declares them.
 * ITEM READS (issue #1263, an entry with `forgeRead`): its outbox is read the same way, its `read` entries judged by the
 * flow's reads runtime (resident-forge-read.mjs), whose forge reads run outside the tick; nothing here waits on a forge.
 *
 * THE BOOT SWEEP (`sweepVenue`), from the first tick, before any lease is taken, whether or not this worker serves a
 * resident: every container and network in the resident namespace on each venue (anchored, so no `pi-job-` or
 * `pi-sandbox-` name). A container lives on ONE host's runtime, so a name whose lease another process on THIS host holds
 * is left (a live twin of the same worker name, or this host's own dead process whose lease is about to lapse) and looked
 * at again every tick until its lease is gone or no longer this host's; every other one (no lease, or a lease another
 * host holds, whose container runs on that host's runtime) is stopped, its network and grant removed, and its open local
 * segment recorded `crashed`. A venue whose listing fails is listed again every tick, and no resident starts there until
 * one succeeds. A host whose triggers file declares no resident and that never kept a resident's folders asks nothing.
 * RIGHT AFTER AN ACQUIRE (`clearOrphan`), a container of the resident's name still on its venue is a lapsed holder's: it
 * is stopped, its network and grant removed and its segment recorded `crashed` before the resident starts.
 *
 * Everything outside this module comes in through its arguments, so a test drives it with fakes and an ordered call log.
 */

import { createHash, randomUUID } from "node:crypto";
import * as nodeFs from "node:fs";
import { residentContainerName, residentNameProblem } from "./container-names.mjs";
import { REATTACH_LOST_REASONS } from "./endpoint-grants.mjs";
import { residentReservationsOf } from "./host-budget.mjs";
import { pinLogins, withLogins } from "./job-logins.mjs";
import { chooseLogins } from "./login-limits.mjs";
import { RESIDENT_SEGMENT_BACKSTOP_REASON } from "./resident-container.mjs";
import { RESIDENT_LEASE_RENEW_MS, parseLeaseValue } from "./resident-lease.mjs";
import { judgeResidentPage, RESIDENT_PAGE_TOO_BIG, residentPageQuestions } from "./resident-page.mjs";
import { RESIDENT_PAGES_READ_MS } from "./resident-pages.mjs";
import { RESIDENT_HOLD_SPENT_REASON, residentDayOf } from "./resident-segments.mjs";
import { residentEntryDigest, residentPaths } from "./residents.mjs";
import { LOGIN_SIGNED_OUT_WAIT } from "./subscription-wait.mjs";
import { parseTriggersDocument } from "./triggers.mjs";

/** How often the supervisor ticks. */
export const RESIDENT_TICK_MS = 5_000;
/** Issue #1218: a resident's subscription lease, as long as a job's (30 minutes), renewed before its deadline. */
export const RESIDENT_SUBSCRIPTION_LEASE_MS = 30 * 60_000;
/** The restart backoff: from 5 s, doubling, to at most 300 s. */
export const RESIDENT_BACKOFF_MIN_MS = 5_000;
export const RESIDENT_BACKOFF_MAX_MS = 300_000;
/** A container that ran this long before it failed starts the backoff over: ten healthy minutes. */
export const RESIDENT_HEALTHY_RESET_MS = 600_000;
/** How often a running resident's proxy attachment is checked (`egress-reattached`). */
export const RESIDENT_EGRESS_CHECK_MS = 30_000;
/**
 * How old the last write of a resident's living page or its refusal may grow before the same one is written again
 * (issue #1164): a day, well inside the key's 35 days (`RESIDENT_STATE_TTL_MS`), so a page that stays as it is never
 * lapses while its resident runs.
 */
export const RESIDENT_PAGE_RENEW_MS = 86_400_000;
/** How often the inbox of an automation that asks no questions any more is looked at: what is there goes with its question (issue #1653). */
export const QUESTIONS_LOOK_MS = 86_400_000;
/** The backoff of a refused start, so a refusal that costs a runtime call is not asked every tick: from 5 s to 60 s. */
export const RESIDENT_REFUSAL_BACKOFF_MAX_MS = 60_000;
/** The grace of the stop at the worker's own stop, shorter so several residents' stops fit the unit's stop timeout. */
export const RESIDENT_WORKER_STOP_GRACE_S = 10;
/** How long a stop waits for the attached client to end after the runtime's stop answered, before it kills the client. */
export const RESIDENT_CLIENT_WAIT_MS = 10_000;
/**
 * The grace of the self-fence's stop, in seconds: short, so a holder that lost its lease has its container gone before
 * the lease can lapse to a successor. The fence starts at most `RESIDENT_SELF_FENCE_MS` plus one tick after the last
 * renew, and this grace after that is still inside `RESIDENT_LEASE_TTL_MS` (resident-lease.mjs; a test pins the sum).
 */
export const RESIDENT_FENCE_GRACE_S = 5;
/** How many ticks in a row a kept line's settlement is asked for before its hold is floored after all (issue #1889). */
const UNSETTLED_TRIES_MAX = 12;
/** How often a failed boot listing of a venue is said: at most once a minute, while it is asked again every tick. */
export const RESIDENT_SWEEP_SAY_MS = 60_000;
/** The bound on the kill switch's read: an answer later than this reads as unreadable, and nothing starts. */
export const RESIDENT_KILL_SWITCH_BOUND_MS = 2_000;
/**
 * How often a running resident's page questions are synced again while its page stays the same (issue #1166): a record
 * whose life ended (expired, or delivered and kept its time) while its block stayed on the page is asked again within
 * this, and on an unchanged record the sync writes nothing.
 */
export const RESIDENT_QUESTIONS_RESYNC_MS = 3_600_000;
/**
 * The verified exit line's reason for a planned end the runner makes on its own (`INT-RUNNER-EXIT-CODE-PROTOCOL`): a spent
 * hold (code 2, the spend build's), never a crash or an `exit-2` stop. resident-segments.mjs's, whose settle marks the day.
 */
export { RESIDENT_HOLD_SPENT_REASON };

const iso = (ms) => new Date(ms).toISOString();
const codeOf = (err) => (typeof err?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(err.code) ? err.code : "error");
/** An error's class as a log word (`TypeError`, `RangeError`), never its message: what a step that threw says. */
const classOf = (err) => (typeof err?.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,47}$/.test(err.name) ? err.name : "unknown");
/** The states in which a resident that passed `residentFits` keeps its reservation. */
const RESERVING_STATES = Object.freeze(["starting", "running", "restarting"]);

/** The next 00:00:00.000 UTC strictly after `t`: where a segment that starts at `t` ends at the latest. */
export function nextUtcMidnight(t) {
	const d = new Date(t);
	return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1);
}

/**
 * Whether a resident's heartbeat is missed at `t` (`DES-RESIDENT-SUPERVISOR` "Heartbeat"): the beat file `lstat`ed, its
 * mtime alone read, never its content. Only a regular file is a beat: a symlink, a folder or anything else is none. The
 * beat's age counts from the later of its mtime and this container's start, so the first beat is counted from the start
 * and a beat a previous container left never counts for this one; missed when that age is past `missedAfterSeconds`.
 * `heartbeat: false` is never missed and has no age. The age is a whole number of milliseconds (floored): an mtime has a
 * fraction after any plain write on APFS, ext4 or xfs, and the status row holds counts.
 */
export function heartbeatState({ beatPath, heartbeat, startedAt, t, fs = nodeFs }) {
	if (heartbeat === false) return { missed: false, ageMs: null };
	const windowMs = heartbeat.missedAfterSeconds * 1000;
	let since = startedAt;
	try {
		const st = fs.lstatSync(beatPath);
		if (st.isFile() && st.mtimeMs > since) since = st.mtimeMs;
	} catch {
		// no beat yet: counted from the start
	}
	const age = Math.max(0, t - since);
	return { missed: age > windowMs, ageMs: Math.floor(age) };
}

/**
 * The fleet kill switch for residents (the `recovery-queue.mjs` precedent): `async () => boolean`, whether any of
 * `queues` (`pi-jobs`, and this worker's own host queue) is paused, so a fleet pause and a pause of this host both stop
 * every resident here. FAILS CLOSED: an answer that is not a boolean for every queue, or none within `boundMs`, is a
 * throw, which the supervisor reads as unreadable and starts nothing on.
 */
export function residentKillSwitch(queues, { boundMs = RESIDENT_KILL_SWITCH_BOUND_MS } = {}) {
	return async () => {
		let timer;
		const answers = await Promise.race([
			Promise.all(queues.map((q) => q.isPaused())),
			new Promise((_resolve, reject) => {
				timer = setTimeout(() => reject(new Error("no answer")), boundMs);
			}),
		]).finally(() => clearTimeout(timer));
		if (!Array.isArray(answers) || answers.length !== queues.length || !answers.every((a) => typeof a === "boolean")) throw new Error("not a pause flag");
		return answers.includes(true);
	};
}

/**
 * `() => entries | null`: the `residents` block of the worker's own triggers file, read through the loader's one rule
 * (`parseTriggersDocument`) and kept by mtime and size, so an edited file reaches the supervisor on its next tick
 * without a restart. A file missing holds none. A file that cannot be read or does not validate NOW is answered from the
 * last version that did, said once per failure (`residents_last_good`); a process that never had a good read answers
 * null, and the supervisor then starts nothing. A file a newer release wrote is that kind of failure too.
 */
export function makeResidentEntriesReader({ triggersPath, fs = nodeFs, log = () => {} }) {
	let cache = null;
	let lastGood = null;
	let failing = null;
	const fail = (why) => {
		cache = null;
		if (failing !== why) {
			failing = why;
			log("residents_last_good", { why, kept: lastGood !== null });
		}
		return lastGood;
	};
	const good = (entries, st) => {
		lastGood = entries;
		failing = null;
		cache = st ? { mtimeMs: st.mtimeMs, size: st.size } : null;
		return entries;
	};
	return function residentEntriesNow() {
		if (typeof triggersPath !== "string" || triggersPath === "") return good({}, null);
		let st;
		try {
			st = fs.statSync(triggersPath);
		} catch (error) {
			if (error?.code === "ENOENT") return good({}, null);
			return fail(codeOf(error));
		}
		if (cache && lastGood && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return lastGood;
		try {
			return good(parseTriggersDocument(fs.readFileSync(triggersPath, "utf8"), triggersPath).residents ?? {}, st);
		} catch (error) {
			if (error?.code === "ENOENT") return good({}, null);
			return fail(error?.newer === true ? "newer" : "invalid");
		}
	};
}

/**
 * The supervisor. Arguments:
 *
 *   entries       `() => block | null`, the current `residents` block (`makeResidentEntriesReader`), or the block itself
 *   workerName    this worker's name: the entries whose `worker` it is are served here, and no other
 *   host          the name the lease, the records and the audit carry (the worker's name by default)
 *   venues        venue name -> `makeResidentRunner`'s runner: `options`, `check`, `run`, `stop`, `listContainers`,
 *                 `listNetworks`
 *   leaseFor      `(name) => lease` (`makeResidentLease` bound to the worker's Valkey client)
 *   readLease     `async (name) => holder`: who holds a resident's lease now (`readResidentLease`): `{ host, token }`,
 *                 null for nobody, `{ unreadable }` when Valkey did not answer. What the boot sweep judges a name by
 *   state         `{ readPauses, setPaused, writeStatus, pushSegment, noteElsewhere, writePage, refusePage, clearPage,
 *                 readRestarts, takeRestart }`, `resident-state.mjs`'s, bound to the client (`noteElsewhere` is
 *                 `writeResidentElsewhereNote`; without it no note is left; the page's three, issue #1164, each behind the
 *                 fence, and without them no page is kept; `readRestarts` and `takeRestart`, issue #1191, a person's
 *                 restart, read once a tick and taken behind the fence, and without them no restart is acted on;
 *                 `readNewLimit` and `takeNewLimit`, issue #1906, a new limit for a day a crash took, likewise)
 *   hostBudget    `() => budget | null`: `residentFits(extra)` and `refresh()` (`makeHostBudget`'s)
 *   egress        `makeResidentEgress`'s: `armed`, `ready`, `open`, `close`, `reattach`
 *   records       `makeResidentRecords`'s, with `current(name)`, the newest segment this host holds
 *                 (`currentResidentSegment`); `audit` `makeResidentAudit`'s
 *   feedFilter    `makeResidentFeedFilter`'s, or null
 *   isPaused      `async () => boolean`: whether `pi-jobs` or this worker's host queue is paused; a throw is unreadable
 *                 (`residentKillSwitch`)
 *   preStart      `async (entry) => null | { reason, field? }`: the start refusals that need the deployment and the
 *                 runtime (`credentials-not-built` and the other entry refusals, the folder overlap, the image
 *                 capability), in that order
 *   withdraw      `async (slot) => void`: the credential withdrawal that leads every stop; by default the
 *                 `credentials` seam's own, for the slot's name, and nothing without one
 *   spend         `makeResidentSegments`'s (`open`, `settle`, `release`, `walk`), or null: then a model-side entry is
 *                 refused `credentials-not-built`
 *   models        `makeResidentModelStart`'s (`prepare(entry, { keys })`), or null, likewise
 *   credentials   `makeResidentCredentials`'s (`prepare`, `arm`, `withdraw`, `remove`, `secretValues`), or null: then a
 *                 writer-side entry is refused `credentials-not-built`
 *   pages         `makeResidentPagesRuntime`'s (`read(entry, { secretValues })`), or null: an entry's `pages` folder is
 *                 made and mounted either way, and read only with it (issue #1162); its answer's `page` is the living
 *                 page, published through `state.writePage`, `state.refusePage` and deleted by `state.clearPage` (#1164)
 *   pins          `makeResidentPinsSync`'s (`sync`), or null: a resident's own pins, from its `/pages/pins.json`, reconciled
 *                 on each pages pass behind the lease, the answer written into its `/inbox` (issue #1192)
 *   roadmap       `makeResidentRoadmapSync`'s (`sync`), or null: an entry with a `project` asks its roadmap's changes in its
 *                 `/pages/roadmap.json`, applied on each pages pass behind the lease, the answer in its `/inbox` (issue #1254)
 *   notes         `makeResidentNotes`'s (`sync`), or null: an entry with `proposeNotes` proposes notes about its project in its
 *                 `/pages/notes.json`, judged beside each pages pass and never inside it, the answer in its `/inbox` (issue #1317)
 *   views         `makeResidentViewsSync`'s (`sync`), or null: an entry with a `project` proposes views of it in its
 *                 `/pages/views.json`, read on each pages pass behind the lease, the answer in its `/inbox` (issue #1328)
 *   chat          `makeFleetChatRelay`'s (`attach`, `withdraw`), or null: the fleet chat's relay (issue #1191), attached once
 *                 its container runs, its console token withdrawn at the head of every stop of the fleet chat's own slot
 *   questions     `makeResidentQuestions`'s (`sync`, `deliver`, `withdrawAll`), or null: an entry's inbox folder is made and
 *                 mounted either way, and its page's questions are kept and answered only with it (issue #1166)
 *   messages      `makeResidentMessageFlow`'s (`deliver`, `outbox`, `forget`), or null: a resident's messages, delivered into
 *                 its `/inbox/messages` and sent from its `/pages/outbox.json` only with it (issue #1266)
 *   residentsDir  `PI_RESIDENTS_DIR`; `maxTurns` the turns bound a resident's container gets
 *   now, timers, fs, log  seams; `monotonic` the clock the duplicate-name note times a holder by (issue #1153), never
 *                 stepped as the wall clock may be
 *
 * Returns `{ boot, tick, stop, snapshot, reservations }`.
 */
export function makeResidentSupervisor({ entries, workerName, host = workerName, venues = {}, leaseFor, readLease = async () => null, state, hostBudget = () => null, egress, records, audit, feedFilter = null, isPaused, preStart = async () => null, withdraw = null, spend = null, models = null, credentials = null, subscriptions = null, projectChoice = () => null, loginGroups = () => ({}), pages = null, questions = null, messages = null, pins = null, roadmap = null, notes = null, views = null, chat = null, forgeHosts = {}, residentsDir, maxTurns, now = () => Date.now(), monotonic = () => performance.now(), timers = { setInterval, clearInterval }, fs = nodeFs, log = () => {} }) {
	const entriesNow = typeof entries === "function" ? entries : () => entries ?? {};
	/**
	 * The withdrawal that leads every stop: the caller's, else the credentials seam's for the slot's name, with the
	 * lease's generation and the running segment for its audit row. Never throws: a stop goes on whatever it answered.
	 */
	const withdrawOf = withdraw ?? (credentials ? (slot) => credentials.withdraw(slot.name, { segment: slot.run?.segment ?? null, generation: slot.lease?.generation?.() ?? null }) : async () => {});
	/**
	 * Issue #1191: whether `slot` is the fleet chat's, by its own entry or, for a slot the boot sweep holds with none, by
	 * the block's: only its stop withdraws the fleet chat's console token, whose name is fixed, never another resident's.
	 */
	// Judged by what was attached first (`run.chat`): an edit that takes `console` off the running entry changes
	// `slot.entry` before the stop it causes, and that stop must still withdraw what its start made.
	const isChat = (slot) => slot.run?.chat === true || slot.entry?.console === true || (slot.entry == null && entriesNow()?.[slot.name]?.console === true);
	const withdrawFirst = async (slot) => {
		try {
			await withdrawOf(slot);
		} catch (err) {
			log("resident_withdraw_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
		// The fleet chat's console token goes first too, beside a writer's forge token: no console call is made for it once
		// its stop began (worker/src/fleet-chat-relay.mjs).
		if (chat !== null && isChat(slot)) {
			try {
				await chat.withdraw(slot.name);
			} catch (err) {
				log("resident_withdraw_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
			}
		}
	};
	/** A writer's drop and file secrets folders, removed once its container is gone. */
	const removeCredentials = (name) => {
		try {
			credentials?.remove?.(name);
		} catch (err) {
			log("resident_credentials_unremoved", { name, code: codeOf(err) });
		}
	};
	/**
	 * Issue #1162: read the resident's `/pages` into its store, with the secret values its container holds (the run's
	 * provider keys and the writer's tokens and file secrets). Behind the fence, so a holder that lost its lease keeps
	 * nothing; and never a throw, so a pass that fails never stops a step or a stop.
	 */
	/** The secret values a run's container holds: its provider keys and session logins, and a writer's tokens and file secrets. */
	const secretValuesOf = (slot, run) => [...(run?.secretValues ?? []), ...(credentials?.secretValues?.(slot.name) ?? [])];
	const readPages = async (slot, entry, run) => {
		if (pages === null || !entry?.pages || !held(slot)) return;
		const secretValues = secretValuesOf(slot, run);
		let got = null;
		try {
			got = pages.read(entry, { secretValues });
		} catch (err) {
			log("resident_pages_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
		if (got?.page) await publishPage(slot, got.page, secretValues);
		// Issue #1192: its own pins, as its pins file lists them, and what happened, into its /inbox (`resident-pins.mjs`).
		if (pins !== null && got && held(slot)) await pins.sync({ name: slot.name, host, file: got.pinsFile, kept: got.kept ?? [], inbox: residentPaths(residentsDir, slot.name).inbox, held: () => held(slot) });
		// Issue #1254: its roadmap's changes, for an entry of a project, through the one applier jobs use (`resident-roadmap.mjs`).
		if (roadmap !== null && got && entry.project && held(slot)) await roadmap.sync({ name: slot.name, project: entry.project, file: got.roadmapFile, inbox: residentPaths(residentsDir, slot.name).inbox, held: () => held(slot) });
		// Issue #1317: the notes it proposes, for an entry with `proposeNotes`. Not waited for: its files are looked up on a forge, which may take
		// minutes, and this pass is part of a tick (`resident-notes.mjs`, which never throws and judges one file of a resident at a time).
		if (notes !== null && got?.notesFile && entry.project && held(slot)) void notes.sync({ name: slot.name, project: entry.project, file: got.notesFile, secretValues, inbox: residentPaths(residentsDir, slot.name).inbox, held: () => held(slot) });
		// Issue #1328: the views it proposes of its project (`resident-views.mjs`), which a person adopts.
		if (views !== null && got && entry.project && held(slot)) await views.sync({ name: slot.name, project: entry.project, file: got.viewsFile, inbox: residentPaths(residentsDir, slot.name).inbox, held: () => held(slot) });
	};
	/**
	 * Issue #1164: the living page, judged (`judgeResidentPage`) and published behind the fence (`state.writePage`, or
	 * `state.refusePage` with the reason, the last good page kept). A page that is not there or is being written changes
	 * nothing; one that could not be read is said once per run of failures. What was last published is remembered, so an
	 * unchanged page costs no write (the stored digest is the script's own guard after a restart) until that write is a
	 * day old (`RESIDENT_PAGE_RENEW_MS`), when it is written again so the key's time to live starts over.
	 */
	const publishPage = async (slot, file, secretValues) => {
		if (typeof state.writePage !== "function" || file.absent || file.changing) return;
		if (file.unreadable) {
			if (slot.pageUnread !== file.unreadable) log("resident_page_unread", { name: slot.name, code: file.unreadable });
			slot.pageUnread = file.unreadable;
			return;
		}
		slot.pageUnread = null;
		// Issue #1166: a `question` block is the page's only where its entry asks questions.
		const asks = slot.entry?.pages?.questions === true;
		// A page past the limit was never read: its refusal is the reader's word (`page-too-big`), and a page's, not a start's.
		const judged = file.tooBig ? { refused: RESIDENT_PAGE_TOO_BIG } : judgeResidentPage(file.bytes, { secretValues, questions: asks, forgeHosts });
		const at = iso(now());
		try {
			// The key lives 35 days from its last write. Once that write is a day old, what was published is forgotten here,
			// so this read writes it again behind the fence: the same page keeps the time it was first read
			// (`writeResidentPage`), and the same refusal is written with the time it was first said.
			const renewing = slot.pagePublished !== null && now() - slot.pagePublished.writtenAt >= RESIDENT_PAGE_RENEW_MS ? slot.pagePublished : null;
			if (renewing !== null) slot.pagePublished = null;
			if (judged.refused) {
				if (slot.pagePublished?.refusal === judged.refused || !held(slot)) return;
				const said = renewing?.refusal === judged.refused ? renewing.refusalAt : null;
				const out = await state.refusePage(slot.lease, slot.name, { reason: judged.refused, at: said ?? at });
				if (out?.ok) slot.pagePublished = { ...slot.pagePublished, refusal: judged.refused, refusalAt: said ?? at, writtenAt: now() };
				if (said === null) log("resident_page_refused", { name: slot.name, reason: judged.refused });
				return;
			}
			const sha = createHash("sha256").update(JSON.stringify(judged.page)).digest("hex");
			// Issue #1166: its questions to their records, behind the fence, whenever the page changed since the last sync
			// that took (kept apart from the page's own write, so a sync that failed is tried again on the next read), and
			// at least hourly on an unchanged page, so a block whose record's life ended asks again.
			if (asks && questions !== null && (slot.questionsSynced !== sha || now() - slot.questionsSyncedAt >= RESIDENT_QUESTIONS_RESYNC_MS) && held(slot)) {
				const synced = await questions.sync({ name: slot.name, lease: slot.lease, worker: workerName, questions: residentPageQuestions(judged.page), pages: slot.entry.pages, secretValues });
				// A sync the hourly open bound stopped (`limited`) is not done: the next read asks the rest once the window lets it. Nor is one
				// with a question whose picture is still being written (`waiting`, issue #1704).
				if (synced?.fenced !== true && synced?.failed === 0 && !synced.limited && !synced.waiting) {
					slot.questionsSynced = sha;
					slot.questionsSyncedAt = now();
				} else if (synced?.failed) log("resident_questions_unsynced", { name: slot.name, code: typeof synced.failed === "string" ? synced.failed : "partial" });
			}
			if ((slot.pagePublished?.sha === sha && !slot.pagePublished.refusal) || !held(slot)) return;
			const out = await state.writePage(slot.lease, slot.name, { page: judged.page, head: judged.head, sha, at });
			if (out?.ok) slot.pagePublished = { sha, refusal: null, writtenAt: now() };
		} catch (err) {
			log("resident_page_unwritten", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1164: delete the page behind the fence where the entry has no `pages` (once per slot, again whenever `pages`
	 * comes back and goes) or is gone, before the lease is given up. Never a throw.
	 */
	const clearPage = async (slot) => {
		if (typeof state.clearPage !== "function" || !held(slot)) return;
		try {
			const out = await state.clearPage(slot.lease, slot.name);
			if (out?.ok) {
				slot.pageCleared = true;
				slot.pagePublished = null;
			}
		} catch (err) {
			log("resident_page_unwritten", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1166: the answers a person gave this resident's questions, into its `/inbox` and claimed, behind the fence
	 * (`questions.deliver`, which asks `held` again before each file). Never a throw.
	 */
	const deliverAnswers = async (slot, { force = false } = {}) => {
		if (questions === null || slot.entry?.pages?.questions !== true || !held(slot)) return;
		try {
			await questions.deliver({ name: slot.name, lease: slot.lease, held: () => held(slot), force });
		} catch (err) {
			log("resident_answers_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1266: the messages to this resident, judged against the block as it reads now and delivered into its
	 * `/inbox/messages` behind the fence (`messages.deliver`, which asks `held` again before each file). An entry without
	 * `messages` is asked only when forced (right before a start), so what waited for it when it dropped them is refused
	 * once and nothing is read every tick for a resident that never had any. Never a throw.
	 */
	const deliverMessages = async (slot, { force = false } = {}) => {
		if (messages === null || !held(slot) || (!slot.entry?.messages && !force)) return;
		try {
			const out = await messages.deliver({ name: slot.name, block: entriesNow(), lease: slot.lease, held: () => held(slot), force });
			// Said once per run of the same failure, as a page that cannot be read is: the next tick tries again anyway.
			const failed = out?.failed ? (typeof out.failed === "string" ? out.failed : "partial") : null;
			if (failed !== null && slot.messagesFailed !== failed) log("resident_messages_failed", { name: slot.name, code: failed });
			slot.messagesFailed = failed;
		} catch (err) {
			log("resident_messages_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1266: its `/pages/outbox.json`, sent and answered behind the fence, with the secret values its container
	 * holds (`messages.outbox`, which reads the file only when it moved). For an entry with `messages`, or (issue #1263)
	 * `forgeRead`, whose item reads go through the same file. Never a throw.
	 */
	const readOutbox = async (slot, run, { force = false } = {}) => {
		if (messages === null || !(slot.entry?.messages || slot.entry?.forgeRead === true) || !held(slot)) return;
		try {
			const out = await messages.outbox({ name: slot.name, block: entriesNow(), lease: slot.lease, held: () => held(slot), secretValues: secretValuesOf(slot, run), force });
			const failed = out?.failed ? (typeof out.failed === "string" ? out.failed : "partial") : null;
			if (failed !== null && slot.outboxFailed !== failed) log("resident_outbox_failed", { name: slot.name, code: failed });
			slot.outboxFailed = failed;
		} catch (err) {
			log("resident_outbox_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1266: an entry that no longer declares `messages`, or went: its outbox's settlements dropped behind the
	 * fence (`messages.clearOutbox`), once per slot until it declares them again, since no outbox of its is read now and
	 * a settlement has no time to live of its own. Never a throw.
	 */
	const clearOutbox = async (slot) => {
		if (messages === null || typeof messages.clearOutbox !== "function" || !held(slot)) return;
		try {
			const out = await messages.clearOutbox({ name: slot.name, lease: slot.lease });
			if (out?.ok) slot.outboxCleared = true;
		} catch (err) {
			log("resident_outbox_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/**
	 * Issue #1166: the entry stopped asking questions, or went: its open and answered records withdrawn behind the fence
	 * (`questions.withdrawAll`, cause `policy`), once per slot until it asks again, and once a day after that, since what is in
	 * its inbox goes with its question (issue #1653). `gone`: the entry was removed, so the delivered ones end too and their files go. Never a throw.
	 */
	const withdrawQuestions = async (slot, { gone = false } = {}) => {
		if (questions === null || !held(slot)) return;
		try {
			const out = await questions.withdrawAll({ name: slot.name, lease: slot.lease, ...(gone && { gone: true }) });
			if (out?.fenced !== true && out?.failed === 0) {
				slot.questionsWithdrawn = true;
				slot.questionsLookedAt = now();
			}
		} catch (err) {
			log("resident_questions_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
		}
	};
	/** Issue #1653: whether the block, read now, has no such automation at all: not one that moved, and not where the block cannot be read. */
	const isGone = (name) => {
		try {
			const block = entriesNow();
			return block !== null && typeof block === "object" && block[name] === undefined;
		} catch {
			return false;
		}
	};
	/** Whether the block still holds `name` for another worker (moved, not removed); false where it cannot be read. */
	const movedAway = (name) => {
		try {
			const entry = entriesNow()?.[name];
			return entry !== undefined && entry !== null && entry.worker !== workerName;
		} catch {
			return false;
		}
	};
	/** name -> slot: what this worker knows of one resident it serves. */
	const slots = new Map();
	/** This process's own id on the duplicate-name notes it leaves: its refresh is the only rewrite a note takes. */
	const noteWriter = randomUUID();
	let interval = null;
	/** THE GUARD's own timer, from boot until the stop has stopped every resident. */
	let guardInterval = null;
	let stopping = false;
	let booting = null;
	/** The tick running now, or null: a tick never runs beside another, and a stop waits for the one in flight. */
	let ticking = null;
	/** The chain every start joins, so starts run one at a time (`tryStart`). */
	let startChain = Promise.resolve();
	/** The venues whose boot listing succeeded; a resident starts on no other (`sweepVenue`). */
	const swept = new Set();
	/** venue -> when its failed listing was last said. */
	const sweepSaidAt = new Map();
	/** `<venue> <name>` -> what the sweep left because another process on this host holds its lease, asked every tick. */
	const pending = new Map();

	const slotFor = (name) => {
		let slot = slots.get(name);
		if (!slot) {
			slot = { name, entry: null, digest: null, lease: null, leaseLost: false, orphanChecked: false, walked: false, state: "stopped", reason: null, fitted: false, elsewhereHere: false, noteSeen: null, run: null, restarts: [], newLimit: null, backoffMs: 0, refusalBackoffMs: 0, notBefore: 0, egressCheckedAt: 0, pagesReadAt: 0, pagePublished: null, pageCleared: false, pageUnread: null, questionsSynced: null, questionsSyncedAt: 0, questionsWithdrawn: false, messagesFailed: null, outboxFailed: null, outboxCleared: false, refusalSaid: null, heartbeatAgeMs: null, pendingPause: null, pauseFresh: false, busy: null, guarding: null, fencing: null, unsettled: null, holdSpentDay: null, today: null };
			slots.set(name, slot);
		}
		return slot;
	};
	const budget = () => {
		try {
			return hostBudget();
		} catch {
			return null;
		}
	};
	const refreshBudget = () => {
		try {
			budget()?.refresh?.();
		} catch {
			// a refresh that throws is the budget's to say; the reservations are read again on its own tick
		}
	};
	/** Whether a resident counts in the host budget now (see THE RESERVATION above). */
	const reserves = (slot) => slot !== undefined && ((slot.fitted && RESERVING_STATES.includes(slot.state)) || (slot.state === "elsewhere" && slot.elsewhereHere));
	/**
	 * The one place a slot's state changes. A state outside `RESERVING_STATES` ends what passing `residentFits` reserved
	 * (`fitted`, which only `{ fitted: true }` sets), and `{ here }` says whether an `elsewhere` holder is on this host. A
	 * change in what the slot reserves refreshes the host budget at once.
	 */
	const set = (slot, stateWord, reason = null, { fitted = false, here = false } = {}) => {
		const before = reserves(slot);
		slot.state = stateWord;
		slot.reason = reason;
		if (fitted) slot.fitted = true;
		else if (!RESERVING_STATES.includes(stateWord)) slot.fitted = false;
		slot.elsewhereHere = stateWord === "elsewhere" && here === true;
		if (reserves(slot) !== before) refreshBudget();
	};
	const auditSafe = (row) => {
		try {
			audit.append(row);
			return true;
		} catch (err) {
			log("resident_audit_unwritable", { name: row.name, event: row.event, code: codeOf(err) });
			return false;
		}
	};
	const held = (slot) => slot.lease !== null && !slot.leaseLost && slot.lease.heldFor();

	/** The client's own end, or null after `ms`. */
	const within = (promise, ms) =>
		new Promise((resolve) => {
			const timer = setTimeout(() => resolve(null), ms);
			timer.unref?.();
			promise.then((value) => {
				clearTimeout(timer);
				resolve(value);
			});
		});

	/** Stop a running container and wait for its client: the first two steps of every stop. */
	const haltContainer = async (slot, run, graceSeconds) => {
		const venue = venues[run.venue];
		try {
			await venue.stop(residentContainerName(slot.name), { graceSeconds });
		} catch (err) {
			log("resident_stop_failed", { name: slot.name, code: codeOf(err) });
		}
		let result = await within(run.handle.done, RESIDENT_CLIENT_WAIT_MS);
		if (result === null) {
			run.handle.kill();
			result = (await within(run.handle.done, 2_000)) ?? { code: null, line: null, verified: false, error: "client-killed" };
		}
		return result;
	};

	/**
	 * Settle a segment's hold (`spend.settle`), or null when it could not be asked. The day's figure is kept for the
	 * status while it is today's.
	 */
	const settleHold = async (slot, hold, result) => {
		try {
			const out = await spend.settle(slot.name, hold, result);
			if (out?.day === residentDayOf(now()) && Number.isSafeInteger(out.todayMicros)) slot.today = { day: out.day, micros: out.todayMicros };
			return out;
		} catch (err) {
			log("resident_settle_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
			return null;
		}
	};

	/**
	 * Issue #1889: what a segment that ended without its lease would have settled with, kept in memory alone: its hold as
	 * it was reserved and the container's signed last line. Without such a line there is nothing to keep, and the hold is
	 * floored as before. The ledger moves a hold once, so where another holder floored it meanwhile, that answer stands.
	 */
	const keepUnsettled = (slot, run, result) => {
		if (spend === null || !run.hold?.dollarHold || result?.verified !== true || !result.line) return;
		keep(slot, { segment: run.segment, hold: run.hold, result, tries: 0 });
	};
	/** Kept for the next look before a start (`clearOrphan`), also where a renew still under way keeps the lease after all. */
	const keep = (slot, unsettled) => {
		slot.unsettled = unsettled;
		slot.orphanChecked = false;
	};

	/**
	 * The settlement, the record, the segment summary and the audit row of a segment that ended: written only behind a
	 * held fence, so a holder that lost its lease settles nothing (`keepUnsettled`, and the next holder's walk floors the
	 * hold). `run.money` is a settlement already made (`settleOpen`).
	 */
	const closeSegment = async (slot, run, reason, result) => {
		if (!held(slot)) return keepUnsettled(slot, run, result);
		const money = run.money ?? (run.hold && spend !== null ? await settleHold(slot, run.hold, result) : null);
		// Asked again after the settlement's wait: nothing more is written behind a lease that lapsed meanwhile.
		if (!held(slot)) {
			if (money === null || money.state === "held") keepUnsettled(slot, run, result);
			return;
		}
		const hold = run.hold ? { day: run.hold.day, seq: run.hold.seq, reservedMicros: run.hold.reservedMicros, settledMicros: money?.settledMicros ?? null, basis: money?.basis ?? null, state: money?.state ?? "held" } : undefined;
		const stoppedAt = iso(now());
		try {
			records.close(slot.name, run.segment, { stoppedAt, reason, exitAuth: result?.verified === true ? "verified" : "unverified", restarts: slot.restarts.length, ...(hold ? { hold } : {}) });
		} catch (err) {
			log("resident_record_unwritable", { name: slot.name, segment: run.segment, code: codeOf(err) });
		}
		const pushed = await state.pushSegment(slot.lease, slot.name, { segment: run.segment, host, startedAt: iso(run.startedAt), stoppedAt, reason, reservedMicros: hold?.reservedMicros ?? null, settledMicros: hold?.settledMicros ?? null, basis: hold?.basis ?? null });
		if (!pushed.ok) log("resident_segment_unwritten", { name: slot.name, segment: run.segment, fenced: pushed.fenced === true });
		if (!held(slot)) return;
		auditSafe({ event: "stop", name: slot.name, by: host, reason, segment: run.segment, generation: slot.lease.generation() ?? undefined });
	};

	/**
	 * Every stop path but the self-fence: withdraw, stop, grant, network, record, in that order. Each step behind the
	 * fence: a lease no longer held part-way (THE GUARD) leaves the rest to the fence, which stops the container with its
	 * short grace and writes nothing.
	 */
	const stopRun = async (slot, reason, { graceSeconds } = {}) => {
		const run = slot.run;
		if (run === null) return;
		run.stopping = reason;
		if (!held(slot)) return fenceOnce(slot);
		await withdrawFirst(slot);
		if (!held(slot)) return fenceOnce(slot);
		const result = run.exited ?? (await haltContainer(slot, run, graceSeconds));
		if (!held(slot)) return fenceOnce(slot);
		// Issue #1162: once more at the segment's end, with its writer gone, before its secrets are forgotten.
		await readPages(slot, slot.entry, run);
		// Issue #1266: and its outbox, whatever its file's facts say, so an entry written in its last seconds is still sent
		// or refused.
		await readOutbox(slot, run, { force: true });
		removeCredentials(slot.name);
		await egress.close(run.venue, slot.name);
		await closeSegment(slot, run, reason, result);
		slot.run = null;
	};

	/**
	 * The self-fence: the stop's first four steps, with the short grace (`RESIDENT_FENCE_GRACE_S`) so the container is
	 * gone before the lease can lapse to a successor, and nothing written after them. Its signed last line is kept in
	 * memory (`keepUnsettled`), for this same process to settle from once it holds the lease again.
	 */
	const selfFence = async (slot) => {
		log("resident_lease_lost", { name: slot.name, generation: slot.lease?.generation?.() ?? null });
		const run = slot.run;
		if (run !== null) {
			run.stopping = "lease-lost";
			await withdrawFirst(slot);
			keepUnsettled(slot, run, run.exited ?? (await haltContainer(slot, run, RESIDENT_FENCE_GRACE_S)));
			removeCredentials(slot.name);
			await egress.close(run.venue, slot.name);
			slot.run = null;
		}
		slot.lease = null;
		slot.leaseLost = false;
		set(slot, "elsewhere", "lease-lost");
	};

	/** The self-fence once per lapse: THE GUARD, a step and a stop that meet the same lapsed lease share one fence. */
	const fenceOnce = (slot) => {
		slot.fencing ??= selfFence(slot)
			.catch((err) => log("resident_fence_failed", { name: slot.name, code: codeOf(err), error: classOf(err) }))
			.finally(() => {
				slot.fencing = null;
			});
		return slot.fencing;
	};

	/**
	 * THE GUARD for one resident: its lease renewed while it is held, then fenced when it is not (lost, or 15 s without a
	 * successful renew). A lease already past its 15 s is fenced without a last renew, so the fence starts at most one
	 * guard tick after the 15 s whatever a renew would have waited. True when this call fenced. Never awaits a step.
	 */
	const guardSlot = async (slot) => {
		const lease = slot.lease;
		if (lease === null) return false;
		if (slot.fencing === null && !slot.leaseLost && lease.heldFor()) {
			const answer = await lease.renew();
			if (!answer.ok && answer.lost && slot.lease === lease) slot.leaseLost = true;
		}
		if (slot.lease === null || !(slot.leaseLost || !slot.lease.heldFor())) return false;
		await fenceOnce(slot);
		return true;
	};

	/**
	 * THE GUARD for every resident, each on its own (a renew or a fence of one never waits for another's), and a resident
	 * whose guard is still running is asked by joining it. Resolves to the set of slots this call fenced.
	 */
	const guardAll = () => {
		const fenced = new Set();
		const asked = [...slots.values()].map((slot) => {
			slot.guarding ??= guardSlot(slot)
				.catch((err) => {
					log("resident_guard_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
					return false;
				})
				.finally(() => {
					slot.guarding = null;
				});
			return slot.guarding.then((didFence) => {
				if (didFence) fenced.add(slot);
			});
		});
		return Promise.all(asked).then(() => fenced);
	};

	const release = async (slot) => {
		if (slot.lease === null) return;
		const lease = slot.lease;
		slot.lease = null;
		await lease.release();
	};

	/** The record of a start that never ran a container goes. */
	const discardRecord = (slot, segment) => {
		try {
			records.discard?.(slot.name, segment);
		} catch (err) {
			log("resident_record_unwritable", { name: slot.name, segment, code: codeOf(err) });
		}
	};

	/**
	 * A segment this host left open (a crash, a lost lease): recorded `crashed` by the next holder, once it holds the
	 * lease. Where this process ended it itself and kept its line (`slot.unsettled`, issue #1889), its hold settles from
	 * that line first, so a short lease loss costs the day what the segment used and not the whole rest. False when that
	 * settlement must be asked again on the next tick, which comes before the walk: at most `UNSETTLED_TRIES_MAX` times,
	 * after which the hold is floored, so a ledger that never takes it holds no resident down. A start that lost the lease
	 * before its container began used nothing: its hold is given back, once, and its record goes, as any start given up.
	 */
	const settleOpen = async (slot) => {
		if (!held(slot)) return false;
		const kept = slot.unsettled;
		let money = null;
		if (kept?.unstarted) {
			slot.unsettled = null;
			await spend.release(slot.name, kept.hold);
			if (!held(slot)) return false;
			if (kept.segment !== null) discardRecord(slot, kept.segment);
		} else if (kept !== null) {
			money = await settleHold(slot, kept.hold, kept.result);
			if (money === null || money.state === "held") {
				kept.tries += 1;
				if (kept.tries < UNSETTLED_TRIES_MAX) return false;
				log("resident_unsettled_dropped", { name: slot.name, segment: kept.segment });
				money = null;
			}
			slot.unsettled = null;
			if (!held(slot)) return false;
		}
		let open = null;
		try {
			const segment = records.current(slot.name);
			const record = segment === null ? null : records.read(slot.name, segment);
			if (record !== null && record.stoppedAt === null) open = record;
		} catch (err) {
			log("resident_record_unread", { name: slot.name, code: codeOf(err) });
			return true;
		}
		if (open === null) return true;
		if (money !== null && open.segment === kept.segment) {
			await closeSegment(slot, { segment: open.segment, startedAt: Date.parse(open.startedAt), hold: kept.hold, money }, "crashed", kept.result);
			return true;
		}
		// Its hold, if it held one, settles with no line: at the reservation, `settled-crashed`.
		const hold = open.hold?.state === "held" ? { day: open.hold.day, seq: open.hold.seq, reservedMicros: open.hold.reservedMicros } : null;
		await closeSegment(slot, { segment: open.segment, startedAt: Date.parse(open.startedAt), hold }, "crashed", null);
		return true;
	};

	/**
	 * A segment this host left open for a resident it no longer serves (removed from the block, or moved to another
	 * worker), closed `crashed` in its local record by the boot sweep: no lease is taken for such a name, so no summary
	 * goes to Valkey, and the record would otherwise stay open. A name this worker serves is left for `settleOpen`, which
	 * runs behind the lease and writes the summary too.
	 */
	const recordCrashedHere = (name) => {
		try {
			const segment = records.current(name);
			const record = segment === null ? null : records.read(name, segment);
			if (record === null || record.stoppedAt !== null) return;
			records.close(name, segment, { reason: "crashed", exitAuth: "unverified" });
			auditSafe({ event: "stop", name, by: host, reason: "crashed", segment });
		} catch (err) {
			log("resident_record_unwritable", { name, code: codeOf(err) });
		}
	};

	/** Hold the lease, or say why not. True when this worker may act for the resident. */
	const takeLease = async (slot) => {
		if (slot.lease !== null) return held(slot);
		// No lease is taken once the worker is stopping: its stop never meets a resident it began after the stop did.
		if (stopping) return false;
		const lease = leaseFor(slot.name);
		const answer = await lease.acquire();
		if (answer.held === true) {
			slot.lease = lease;
			slot.leaseLost = false;
			slot.orphanChecked = false;
			slot.walked = false;
			slot.noteSeen = null;
			// Another holder may have written the page meanwhile: nothing published by this process is taken as stored.
			slot.pagePublished = null;
			slot.pageCleared = false;
			// Nor its questions (issue #1166): the next read syncs them again, and a policy withdraw is asked again.
			slot.questionsSynced = null;
			slot.questionsWithdrawn = false;
			// Nor its messages (issue #1266): its thread and its outbox are read again whole, and settlements cleared again.
			messages?.forget?.(slot.name);
			slot.outboxCleared = false;
			return true;
		}
		if (answer.unreadable) set(slot, "refused", "lease-unreadable");
		else {
			// Another process on this host holds it: that container runs on this host, so its room stays reserved here.
			const here = answer.holder?.host === host;
			set(slot, "elsewhere", null, { here });
			if (here && typeof answer.holder.token === "string") await leaveElsewhereNote(slot, answer.holder.token);
			else slot.noteSeen = null;
		}
		return false;
	};

	/**
	 * The duplicate-name note (issue #1153): the lease is held under this worker's own name with another token, which is
	 * this worker's own old lease after a restart, or a second live worker carrying the name. Written every tick while it
	 * holds, with how long this worker has seen that token (`seenMs`, by its monotonic clock, so a step of its wall clock
	 * changes nothing), so a reader tells the two apart (`residentTwinOf`). Outside the fence (this worker holds no lease)
	 * and never deleted: it ends 60 s after its last write. A write that fails is said once per run of failures, and
	 * changes nothing else.
	 */
	const leaveElsewhereNote = async (slot, token) => {
		const seenAt = monotonic();
		if (slot.noteSeen?.token !== token) slot.noteSeen = { token, since: seenAt, failing: slot.noteSeen?.failing === true };
		let out;
		try {
			out = await state.noteElsewhere?.(slot.name, { host, holder: token, seenMs: Math.max(0, Math.floor(seenAt - slot.noteSeen.since)), at: iso(now()), writer: noteWriter });
		} catch (err) {
			out = { ok: false, unreadable: codeOf(err) };
		}
		if (out?.ok === false) {
			if (!slot.noteSeen.failing) log("resident_elsewhere_unwritten", { name: slot.name, code: out.unreadable ?? "error" });
			slot.noteSeen.failing = true;
		} else slot.noteSeen.failing = false;
	};

	/** Say a venue's failed listing, at most once a minute (`RESIDENT_SWEEP_SAY_MS`). */
	const saySweepFailed = (venueName, step, err) => {
		const t = now();
		const at = sweepSaidAt.get(venueName);
		if (at !== undefined && t - at < RESIDENT_SWEEP_SAY_MS) return;
		sweepSaidAt.set(venueName, t);
		log("resident_boot_sweep_failed", { venue: venueName, step, code: codeOf(err) });
	};

	/**
	 * Right after this worker takes a lease and before anything else (`DES-RESIDENT-SUPERVISOR`, "Boot"): a container of
	 * the resident's name still on the entry's venue belongs to a holder whose lease lapsed (this host's own process that
	 * died, most often), so it is stopped, its network and grant removed, and its segment recorded `crashed`, and only then
	 * does the resident start. This also keeps a `docker run --name` from meeting the old name. False when the venue could
	 * not be listed: nothing starts, and the next tick asks again.
	 */
	const clearOrphan = async (slot, entry) => {
		const venue = venues[entry.venue];
		if (venue) {
			let listed;
			try {
				listed = await venue.listContainers();
			} catch (err) {
				saySweepFailed(entry.venue, "containers", err);
				return false;
			}
			const container = residentContainerName(slot.name);
			// The listing waited: a lease that lapsed meanwhile acts on nothing (the next holder clears it).
			if (!held(slot)) return false;
			if (listed.some((row) => row.container === container)) {
				await withdrawFirst(slot);
				try {
					await venue.stop(container, {});
				} catch (err) {
					log("resident_stop_failed", { name: slot.name, code: codeOf(err) });
				}
				removeCredentials(slot.name);
				await egress.close(entry.venue, slot.name);
				log("resident_orphan_stopped", { venue: entry.venue, name: slot.name });
			}
		}
		if (!(await settleOpen(slot))) return false;
		slot.orphanChecked = true;
		return true;
	};

	/**
	 * A refused start: its state, its backoff, and (issue #1266) one `resident_start_refused` line per run of the same
	 * refusal, naming its closed reason and, for `image-capability`, the capability tokens the image lacks (`missing`,
	 * the venue's own reading), never a text, so the log says what to build in rather than only that something was missing.
	 */
	const refuse = (slot, reason, t, { missing = null } = {}) => {
		const tokens = Array.isArray(missing) ? missing.filter((token) => typeof token === "string" && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(token)).slice(0, 16) : [];
		const said = `${reason} ${tokens.join(",")}`;
		if (slot.refusalSaid !== said) log("resident_start_refused", { name: slot.name, reason, ...(tokens.length > 0 ? { missing: tokens } : {}) });
		slot.refusalSaid = said;
		set(slot, "refused", reason);
		slot.refusalBackoffMs = slot.refusalBackoffMs ? Math.min(slot.refusalBackoffMs * 2, RESIDENT_REFUSAL_BACKOFF_MAX_MS) : RESIDENT_BACKOFF_MIN_MS;
		slot.notBefore = t + slot.refusalBackoffMs;
	};

	/**
	 * A failure that counts as a restart (a crash, an OOM kill, a return, a thrown handler, a missed beat): backoff, or,
	 * when this one would be the `maxRestarts + 1`-th inside `withinMinutes`, a crash loop. Answers the record's reason.
	 */
	const countFailure = (slot, kind, t, ranMs) => {
		const { maxRestarts, withinMinutes } = slot.entry.restart;
		slot.restarts = slot.restarts.filter((at) => t - at < withinMinutes * 60_000);
		if (slot.restarts.length >= maxRestarts) return "crash-loop";
		slot.restarts.push(t);
		backOff(slot, t, ranMs);
		return kind;
	};

	/** The restart backoff alone: from 5 s, doubling to 300 s, from 5 s again after ten healthy minutes. */
	const backOff = (slot, t, ranMs) => {
		slot.backoffMs = ranMs >= RESIDENT_HEALTHY_RESET_MS || slot.backoffMs === 0 ? RESIDENT_BACKOFF_MIN_MS : Math.min(slot.backoffMs * 2, RESIDENT_BACKOFF_MAX_MS);
		slot.notBefore = t + slot.backoffMs;
	};

	/** The state a stored pause of `kind` shows: `crash-loop` its own state, the rest `paused` with the kind as the reason. */
	const showPause = (slot, kind) => set(slot, kind === "crash-loop" ? "crash-loop" : "paused", kind === "person" ? "paused" : kind);

	/**
	 * Store the supervisor's own stop (`exit-2`, `crash-loop`) in `resident:paused`, behind the fence, and audit it. Until
	 * the row is written the resident stays stopped here (`pendingPause`, asked again every tick), so a write Valkey did
	 * not take never turns into a restart; once written, the tick that wrote it starts nothing either (`pauseFresh`), since
	 * the pauses it read were read before.
	 */
	const storePause = async (slot, kind) => {
		slot.pendingPause = kind;
		showPause(slot, kind);
		if (!held(slot)) return;
		const stored = await state.setPaused(slot.name, { by: host, kind, lease: slot.lease });
		if (!stored.ok) {
			log("resident_pause_unwritten", { name: slot.name, kind });
			return;
		}
		slot.pendingPause = null;
		slot.pauseFresh = true;
		auditSafe({ event: "pause", name: slot.name, by: host, kind, generation: slot.lease.generation() ?? undefined });
	};

	/** After a failure's stop: a crash loop is stored and shown, anything else waits out its backoff. */
	const afterFailure = async (slot, reason) => {
		if (reason !== "crash-loop") {
			set(slot, "restarting", reason);
			return;
		}
		await storePause(slot, "crash-loop");
	};

	/** A container that ended without the worker's stop. */
	const onExit = async (slot, t) => {
		const run = slot.run;
		const result = run.exited;
		const code = result.code;
		const reason = result.verified === true ? result.line?.reason : null;
		if (stopping) {
			// The worker is stopping (a signal its unit sent the attached client may have reached the container first): no
			// restart and no stored pause, only the stop the worker was about to make.
			await stopRun(slot, "worker-stop");
			set(slot, "stopped", "worker-stop");
			return;
		}
		if (code === 2 && reason === RESIDENT_HOLD_SPENT_REASON && run.hold === null) {
			// A container that held nothing to spend and still ended on a spent hold: its code called a model while keyless,
			// on an image whose runner ends the segment there (one that knows PI_RESIDENT_KEYLESS refuses the call and goes
			// on). Still the rest of a spent day, never a crash: it starts again after the restart backoff, so it does not
			// start every tick, counted toward no crash loop, and shown `hold-spent` meanwhile.
			backOff(slot, t, t - run.startedAt);
			await stopRun(slot, "hold-spent");
			set(slot, "restarting", "hold-spent");
			return;
		}
		if (code === 2 && reason === RESIDENT_HOLD_SPENT_REASON) {
			// A planned end: for the rest of that UTC day the resident starts with no key and a cap of 0.
			slot.holdSpentDay = residentDayOf(run.startedAt);
			await stopRun(slot, "hold-spent");
			set(slot, "starting", null);
			return;
		}
		if (code === 2) {
			// Exit 2 is this project's determinate refusal (`RestartPreventExitStatus=2`, DES-SERVICE-ENV-SETUP-SEAM): never
			// restarted until a person resumes it, whether the runner wrote the line or the resident's own code exited 2.
			await stopRun(slot, "exit-2");
			await storePause(slot, "exit-2");
			return;
		}
		if (reason === RESIDENT_SEGMENT_BACKSTOP_REASON) {
			// The runner's own end a minute past midnight: a planned end, not a crash.
			await stopRun(slot, "segment-end");
			set(slot, "starting", null);
			return;
		}
		const recorded = countFailure(slot, "restart", t, t - run.startedAt);
		await stopRun(slot, recorded);
		await afterFailure(slot, recorded);
	};

	/** Start one resident from its current entry, or refuse with a closed reason: one start at a time on this worker. */
	const tryStart = (slot, t) => {
		const next = () => startNow(slot, t);
		const p = startChain.then(next, next);
		startChain = p.catch(() => {});
		return p;
	};

	const startNow = async (slot, t) => {
		// A line kept during this very step (`keep`) settles first, on the next tick: the look before it would take what starts here for a left container.
		if (stopping || !held(slot) || !slot.orphanChecked) return;
		const entry = slot.entry;
		const venue = venues[entry.venue];
		if (!venue) return refuse(slot, "venue-unsupported", t);
		let refusal = null;
		try {
			refusal = await preStart(entry);
		} catch (err) {
			log("resident_prestart_failed", { name: slot.name, code: codeOf(err) });
			refusal = { reason: "runtime-unavailable" };
		}
		if (refusal) return refuse(slot, refusal.reason, t);
		if (!egress.armed) return refuse(slot, "egress-off", t);
		const ready = await egress.ready(entry.venue);
		if (!ready.ok) return refuse(slot, ready.reason ?? "egress-not-ready", t);
		// A resident the reservations already count passes nothing more; one not counted yet passes its size, and counts
		// from the moment it passes, so the next start (they run one at a time) is judged with it.
		const counted = reserves(slot);
		const fits = budget()?.residentFits?.(counted ? null : { memMiB: entry.memMiB, cpuCenti: entry.cpuCenti }) ?? { fits: true };
		if (fits.fits === false) return refuse(slot, "host-budget", t);
		set(slot, "starting", null, { fitted: true });
		let options;
		try {
			options = await venue.options(entry);
		} catch {
			options = { refused: "runtime-unavailable" };
		}
		if (options?.refused) return refuse(slot, options.refused, t, { missing: options.missing });
		const segmentEnd = nextUtcMidnight(t);
		// The argv built once and dropped: an entry this venue cannot run is a refused start, never a failed container.
		if (typeof venue.check === "function") {
			try {
				venue.check({ entry, segmentEndMs: segmentEnd, maxTurns, options });
			} catch (err) {
				log("resident_run_refused", { name: slot.name, error: classOf(err) });
				return refuse(slot, "run-args-refused", t);
			}
		}
		const paths = residentPaths(residentsDir, slot.name);
		try {
			// Issue #1162: the pages outlet too, kept across restarts (nothing removes it at a stop), for an entry with `pages`,
			// and its inbox likewise: issue #1166's answers for an entry that asks questions, and since issue #1192 the
			// answer to its pins for every entry with `pages`.
			for (const dir of [paths.dir, paths.heartbeat, paths.feed, ...(entry.pages ? [paths.pages, paths.inbox] : [])]) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			// A beat from the last container never counts for this one.
			fs.rmSync(paths.beat, { force: true });
		} catch {
			return refuse(slot, "residents-dir-unwritable", t);
		}
		// Issue #1166: the answers that waited while it was stopped, in its /inbox before its container starts. Free, so
		// before anything that reserves; a refused start later leaves them there for the next. Read whole, whatever the
		// resident's `v` says (`force`).
		await deliverAnswers(slot, { force: true });
		// Issue #1266: likewise its messages, judged against the file as it reads now (one whose way is no longer declared
		// is refused here), read whole.
		await deliverMessages(slot, { force: true });
		// The model side: keys, models file and the reservation, before anything is made for the container.
		if (!held(slot)) return;
		let money = entry.side === "model" ? await prepareMoney(slot, entry, t) : null;
		if (money?.lapsed) return;
		// Issue #1218: a quota or reserve wait of the subscription its session model is bound to: `restarting` until the
		// reset (or midnight), with nothing reserved and no backoff growing; never a refusal.
		const waitFor = (answer) => {
			set(slot, "restarting", answer.wait);
			slot.notBefore = Math.min(Number.isSafeInteger(answer.until) ? answer.until : t + 60_000, nextUtcMidnight(t));
			log("resident_subscription_wait", { name: slot.name, wait: answer.wait, until: slot.notBefore });
		};
		if (money?.wait) return waitFor(money);
		if (money?.refused) return refuse(slot, money.refused, t);
		// Then its lease (at most 30 minutes, renewed all day), its drop folder and its adapter's folder, behind the hold.
		const subscription = money?.subscription ? await leaseSubscription(slot, entry, money, t) : null;
		if (subscription?.lapsed || subscription?.wait || subscription?.refused) {
			if (money?.hold) await spend.release(slot.name, money.hold);
			if (subscription.lapsed) return;
			if (subscription.wait) return waitFor(subscription);
			return refuse(slot, subscription.refused, t);
		}
		// #1226's read: the check before the hold found no paid extra usage, so the day was held in no dollar window, but
		// the lease bills its calls (extra usage came on between them). Its day is held again through the dollar windows,
		// as a key's, before anything runs on it: a paid session never spends outside the deployment's windows.
		if (subscription && money?.subscription?.notional === true && subscription.notional !== true) {
			log("resident_subscription_billing_changed", { name: slot.name });
			if (money.hold) await spend.release(slot.name, money.hold);
			const reopened = await spend.open(entry, t, {});
			if (reopened.refused) return refuse(slot, reopened.refused, t);
			// Nothing of the day left in its windows: the next start runs keyless, as a spent hold's does.
			if (reopened.keyless || !reopened.hold) {
				slot.holdSpentDay = residentDayOf(t);
				return;
			}
			money = { ...money, hold: reopened.hold, cap: reopened.cap, subscription: { ...money.subscription, notional: false } };
		}
		/**
		 * A start whose lease lapsed while it waited writes nothing more (THE GUARD): what it took is undone the fence's way,
		 * the writer's token withdrawn and the network it made removed, and nothing else. A hold it reserved and a record it
		 * opened are kept in memory (`slot.unsettled`, issue #1889) and given back once this process holds the lease again;
		 * another holder that comes first floors the hold, and this host's next process closes the record `crashed`.
		 */
		const lapsed = async ({ forge = null, network = false, segment = null } = {}) => {
			if (money?.hold) keep(slot, { unstarted: true, segment, hold: money.hold });
			if (forge !== null) {
				await withdrawFirst(slot);
				removeCredentials(slot.name);
			}
			if (network) await egress.close(entry.venue, slot.name);
		};
		if (!held(slot)) return lapsed();
		// The writer side: the token from the operator's renewable profile, the drop folder and the file secrets, likewise.
		const forge = entry.side === "writer" ? await prepareForge(slot, entry) : null;
		if (forge?.refused) return refuse(slot, forge.refused, t);
		const giveBack = async () => {
			if (money?.hold) await spend.release(slot.name, money.hold);
			if (forge !== null) {
				await withdrawFirst(slot);
				removeCredentials(slot.name);
			}
			// Issue #1218: a subscription session's drop folder; its lease runs out on its own.
			if (subscription !== null) removeCredentials(slot.name);
		};
		if (!held(slot)) return lapsed({ forge });
		feedFilter?.sync(entry);
		const opened = await egress.open(entry.venue, entry);
		if (!held(slot)) return lapsed({ forge, network: opened.ok });
		if (!opened.ok) {
			await giveBack();
			return refuse(slot, "egress-not-ready", t);
		}
		let record;
		try {
			const hold = money?.hold ? { hold: { day: money.hold.day, seq: money.hold.seq, reservedMicros: money.hold.reservedMicros, settledMicros: null, basis: null, state: "held" } } : {};
			record = records.open({ name: slot.name, venue: entry.venue, image: entry.image, restarts: slot.restarts.length, credentials: money?.names ?? forge?.names ?? [], startedAt: iso(t), ...hold });
		} catch {
			await egress.close(entry.venue, slot.name);
			await giveBack();
			return refuse(slot, "history-unwritable", t);
		}
		/** A start given up before its container: its network and grant go, its record, since nothing ran under it, and its hold. */
		const abandon = async () => {
			await egress.close(entry.venue, slot.name);
			discardRecord(slot, record.segment);
			await giveBack();
		};
		// The lease and the stop asked once more right before the container: a start never begins behind a fence that
		// lapsed (what it made goes the fence's way), nor once the worker began to stop. From here to `slot.run` nothing
		// awaits, so THE GUARD cannot act between this check and the container it then finds and stops.
		if (!held(slot)) return lapsed({ forge, network: true, segment: record.segment });
		if (stopping) {
			await abandon();
			return;
		}
		// The audit row last, right before the container: a start whose row cannot be written does not happen, and no
		// `start` row is written for a start that any step above refused.
		if (!auditSafe({ event: "start", name: slot.name, by: host, segment: record.segment, generation: slot.lease.generation() ?? undefined })) {
			await abandon();
			return refuse(slot, "history-unwritable", t);
		}
		// Issue #1218: the segment's subscription login, published on its status for doctor and the console.
		const login = subscription && Array.isArray(subscription.snapshots) && subscription.snapshots.length > 0 ? { providers: [...new Set(subscription.snapshots.map((snap) => snap.provider).filter((p) => typeof p === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(p)))].slice(0, 4), notional: subscription.notional === true } : null;
		const run = { venue: entry.venue, segment: record.segment, startedAt: t, segmentEnd, digest: slot.digest, login: login?.providers.length ? login : null, handle: null, exited: null, stopping: null, hold: money?.hold ?? null, keyless: money?.keyless === true, names: money?.names ?? forge?.names ?? [], credentialExpired: false, egressLost: null, egressUnread: null, subscription: subscription !== null, notional: subscription?.notional === true, secretValues: [...Object.values(money?.keys ?? {}), ...(subscription?.snapshots ?? []).flatMap((s) => Object.values(s.env ?? {}))].filter((value) => typeof value === "string") };
		try {
			// A keyless container (after a spent hold, or nothing of the day hold left) is told so (PI_RESIDENT_KEYLESS): its runner
			// refuses a model call and goes on, rather than end the segment on it.
			run.handle = venue.run({ entry, segment: record.segment, segmentEndMs: segmentEnd, maxTurns, options, sessionModel: money?.sessionModel ?? null, maxCostMicros: money?.cap ?? 0, keys: money?.keys ?? {}, modelsFile: money?.modelsFile ?? null, ...(money?.keyless === true ? { keyless: true } : {}), ...(forge !== null ? { forgeToken: forge.token } : {}), ...(subscription !== null ? { subscription: { snapshots: subscription.snapshots, adapters: subscription.adapters, allowanceMicros: subscription.notional ? money.cap : null } } : {}) });
		} catch (err) {
			// `check` built this argv already, so what is left is the segment log that could not be opened (a code of the
			// filesystem), or a defect: either way a refused start, never a restart.
			log("resident_run_refused", { name: slot.name, code: codeOf(err), error: classOf(err) });
			await abandon();
			return refuse(slot, typeof err?.code === "string" && /^E[A-Z]+$/.test(err.code) ? "history-unwritable" : "run-args-refused", t);
		}
		slot.run = run;
		run.handle.done.then((result) => {
			if (slot.run === run) run.exited = result;
		});
		// Issue #1191: the fleet chat's relay, once its container runs: it makes the console token in this process and carries
		// the chat's messages. A start that cannot make it still runs, and the relay answers each turn with why.
		if (entry.console === true && chat !== null && run.handle.chat) {
			try {
				run.chat = true;
				chat.attach({ name: slot.name, chat: run.handle.chat, segment: record.segment });
			} catch (err) {
				log("resident_chat_unattached", { name: slot.name, code: codeOf(err), error: classOf(err) });
			}
		}
		// Issue #1218: a subscription session's renewals, for this container's life, kept in step with jobs on the same
		// connection; a lease that cannot be renewed before it runs out stops it on the next tick (`credential-expired`).
		if (subscription !== null) {
			credentials.armModel?.(slot.name, {
				segment: record.segment,
				generation: slot.lease.generation() ?? null,
				extend: (snapshot, opts) => subscriptions.extend(snapshot, opts),
				current: typeof subscriptions.current === "function" ? (snapshot) => subscriptions.current(snapshot) : null,
				watch: typeof subscriptions.watch === "function" ? (snapshot, fn) => subscriptions.watch(snapshot, fn) : null,
				onExpired: () => {
					if (slot.run === run) run.credentialExpired = true;
				},
			});
		}
		// A writer's renewals, for this container's life: a token not renewed before it runs out stops it on the next tick.
		if (forge !== null) {
			credentials.arm(slot.name, {
				segment: record.segment,
				generation: slot.lease.generation() ?? null,
				onExpired: () => {
					if (slot.run === run) run.credentialExpired = true;
				},
			});
		}
		slot.refusalBackoffMs = 0;
		slot.refusalSaid = null;
		slot.egressCheckedAt = t;
		slot.pagesReadAt = t;
		slot.heartbeatAgeMs = entry.heartbeat === false ? null : 0;
		set(slot, "running", run.keyless ? "hold-spent" : null);
	};

	/**
	 * A model-side start's keys, models file and reservation (SPEND above): `{ hold, cap, keys, names, sessionModel,
	 * modelsFile, keyless }` or `{ refused }`. Keyless (no hold, cap 0, no key, no session model) once the day's hold
	 * is spent, or when nothing of it is left; the models file and the model list stay, so any call is refused before
	 * it is sent.
	 */
	const prepareMoney = async (slot, entry, t) => {
		if (spend === null || models === null) return { refused: "credentials-not-built" };
		const day = residentDayOf(t);
		const keyless = (modelsFile) => ({ hold: null, cap: 0, keys: {}, names: [], sessionModel: null, modelsFile, keyless: true });
		const ask = async (withKeys) => {
			try {
				return await models.prepare(entry, { keys: withKeys });
			} catch (err) {
				log("resident_models_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
				return { refused: "runtime-unavailable" };
			}
		};
		if (slot.holdSpentDay === day) {
			const prepared = await ask(false);
			return prepared.refused ? prepared : keyless(prepared.modelsFile ?? null);
		}
		const prepared = await ask(true);
		if (prepared.refused) return prepared;
		// The keys' resolve waited: no reservation is written behind a lease that lapsed meanwhile.
		if (!held(slot)) return { lapsed: true };
		// Issue #1218: a session model bound to a subscription here is judged first (binding, quota, reserve, adapter), so
		// a quota wait reserves nothing and a notional session reserves its allowance in no dollar window.
		const sub = prepared.sessionModel ? await checkSubscription(slot, entry, prepared.sessionModel) : null;
		if (sub?.wait || sub?.refused) return sub;
		if (!held(slot)) return { lapsed: true };
		const opened = await spend.open(entry, t, sub?.notional === true ? { notional: true } : {});
		if (opened.refused) return opened;
		if (Number.isSafeInteger(opened.todayMicros)) slot.today = { day, micros: opened.todayMicros };
		if (opened.keyless) {
			slot.holdSpentDay = day;
			return keyless(prepared.modelsFile ?? null);
		}
		return { hold: opened.hold, cap: opened.cap, keys: prepared.keys ?? {}, names: prepared.names ?? [], sessionModel: prepared.sessionModel ?? null, modelsFile: prepared.modelsFile ?? null, keyless: false, subscription: sub };
	};

	/** A subscription runtime's answer as the supervisor acts on it: a wait, the owner host's refusal, or its own refusal. */
	const subscriptionAnswer = (answer) => {
		if (answer?.wait === "subscription-owner") return { refused: "auth-owner-host" };
		// Issue #1605: a job waits for a person's sign-in. A resident says that it cannot start, as ever, and starts again by itself.
		if (answer?.wait === LOGIN_SIGNED_OUT_WAIT) return { refused: answer.reason };
		if (typeof answer?.wait === "string") return { wait: answer.wait, until: answer.until ?? null };
		return { refused: typeof answer?.reason === "string" ? answer.reason : "auth-store-unavailable" };
	};
	/**
	 * The logins a person chose for `entry` (issue #1605): its own, and its project's for a provider it names none for, held to the ones its
	 * project may use (issue #1778, login-limits.mjs). It never goes on with a next login, so of a group it uses the first.
	 */
	const loginsSaid = (entry) => chooseLogins({ automation: { logins: entry.logins }, project: entry.project ? projectChoice(entry.project) : null, groups: loginGroups() ?? {} });
	const chosenLogins = (entry) => {
		const { logins = {} } = loginsSaid(entry);
		return Object.keys(logins).length === 0 ? null : logins;
	};
	/**
	 * The job-like request a resident's session is judged by, its day hold the bound of a paid connection's credit. `logins`
	 * (issue #1605) are the ones it uses, as a job's are: its entry's, and behind the hold the ones its check admitted.
	 */
	const subscriptionJob = (entry, sessionModel, maxCostMicros, logins = chosenLogins(entry)) => withLogins({ kind: "resident", provider: sessionModel.provider, model: sessionModel.model, models: [...(entry.models ?? [])], maxCostMicros, backend: entry.venue }, logins);

	/**
	 * Issue #1218, before the hold: whether the session model's provider is bound to a subscription here, judged as a job's
	 * routes are (`subscriptions.check`: the binding, the quota windows, the reserve, the adapter). Null for a session on a
	 * key (nothing bound), `{ managed: true, notional, logins }` (notional: no paid extra usage on any of its connections;
	 * logins: the ones it was admitted on, which its lease is taken of whatever the host's default does meanwhile), a wait,
	 * or a refusal.
	 */
	const checkSubscription = async (slot, entry, sessionModel) => {
		const said = loginsSaid(entry);
		if (said.refused) return { refused: said.refused };
		if (subscriptions === null || typeof subscriptions.check !== "function") {
			// A host with no logins: a session a login was chosen for does not run on its key instead.
			const chosen = chosenLogins(entry) ?? {};
			return [`${sessionModel.provider}/`, ...(entry.models ?? [])].some((ref) => Object.hasOwn(chosen, ref.slice(0, ref.indexOf("/")))) ? { refused: "auth-connection-missing" } : null;
		}
		const asked = subscriptionJob(entry, sessionModel, entry.dayHoldMicros ?? 0);
		let checked;
		try {
			checked = await subscriptions.check(asked);
		} catch (err) {
			log("resident_subscription_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
			return { refused: "auth-store-unavailable" };
		}
		if (!checked?.ok) return subscriptionAnswer(checked);
		if (!Array.isArray(checked.managed) || checked.managed.length === 0) return null;
		return { managed: true, logins: pinLogins(asked, checked.managed).logins, notional: checked.managed.every((row) => !(Number.isSafeInteger(row?.extraUsageCreditMicros) && row.extraUsageCreditMicros > 0)) };
	};

	/**
	 * Issue #1218, behind the hold: a lease of at most 30 minutes (`prepare`, renewable, and never a retest trial, which the
	 * segment would hold all day), its drop folder (`credentials.prepareModel`) and each Claude adapter's staged folder to
	 * mount. `{ snapshots, adapters, notional }`, a wait, a refusal, or `{ lapsed }` when the lease went meanwhile.
	 */
	const leaseSubscription = async (slot, entry, money, t) => {
		let prepared;
		try {
			prepared = await subscriptions.prepare(subscriptionJob(entry, money.sessionModel, money.cap, money.subscription.logins), { deadlineAt: t + RESIDENT_SUBSCRIPTION_LEASE_MS, renewable: true, attemptId: `resident:${slot.name}:${t}`, trial: false });
		} catch (err) {
			log("resident_subscription_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
			return { refused: "auth-store-unavailable" };
		}
		if (!prepared?.ok) return subscriptionAnswer(prepared);
		if (!held(slot)) return { lapsed: true };
		const made = credentials?.prepareModel?.(entry, { snapshots: prepared.snapshots }) ?? { refused: "credentials-not-built" };
		if (made.refused) return { refused: made.refused };
		const adapters = [];
		for (const snapshot of prepared.snapshots) {
			if (typeof snapshot.root !== "string") continue;
			const hostRoot = subscriptions.adapterHostRoot?.(snapshot.root) ?? null;
			if (typeof hostRoot !== "string") return { refused: "auth-adapter-unavailable" };
			adapters.push({ host: hostRoot, container: snapshot.root });
		}
		const notional = prepared.snapshots.length > 0 && prepared.snapshots.every((s) => s.notional === true);
		log("resident_subscription_leased", { name: slot.name, providers: prepared.snapshots.map((s) => s.provider), notional });
		return { snapshots: prepared.snapshots, adapters, notional };
	};

	/**
	 * A writer-side start's token, drop folder and file secrets (CREDENTIALS above): `{ token, names }` or `{ refused }`.
	 * Without the seam the writer side is not built here, and the entry is refused `credentials-not-built`.
	 */
	const prepareForge = async (slot, entry) => {
		if (credentials === null) return { refused: "credentials-not-built" };
		try {
			return await credentials.prepare(entry);
		} catch (err) {
			log("resident_credentials_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
			return { refused: "runtime-unavailable" };
		}
	};

	/**
	 * A check whose grant did not hold (issue #1152): the run's `egressLost`, `{ at, why, detach? }`, which its status
	 * carries until a later check writes the grant again, so the resident is never shown held to its hosts meanwhile. `at`
	 * is the first such check; `detach` where the proxy stayed on the network (the gate refused, or the disconnect failed).
	 * Audited `egress-lost` when the fact begins or changes, not at every check. A proxy that could not be read
	 * (`proxy-unread`, the one failure outside `REATTACH_LOST_REASONS`) says nothing of the grant, so it leaves the fact as
	 * it was (`noteEgressUnread` keeps that one). The container keeps running: taken off
	 * its network the proxy serves it nothing, and one that stayed serves it a job's reach, which the fact says.
	 */
	const noteEgressLost = (slot, run, answer, t) => {
		if (!REATTACH_LOST_REASONS.includes(answer.why)) return;
		const detach = answer.detach === "blocked" || answer.detach === "failed" ? answer.detach : null;
		const was = run.egressLost;
		run.egressLost = { at: was?.at ?? iso(t), why: answer.why, ...(detach !== null ? { detach } : {}) };
		if (was?.why === answer.why && (was?.detach ?? null) === detach) return;
		if (held(slot)) auditSafe({ event: "egress-lost", name: slot.name, by: host, segment: run.segment, reason: answer.why, ...(detach !== null ? { kind: detach } : {}), generation: slot.lease.generation() ?? undefined });
	};

	/**
	 * A check's answer for the run's `egressUnread` (issue #1158), the job's rule for `egressProxy.unread`
	 * (run-container.mjs `watchJobEgress`): one that could not read the proxy at all (`proxy-unread`: removed, or not
	 * answering) cannot say whether the grant holds, so the run keeps `{ since }`, the first such check, which its status
	 * carries; any other answer read the proxy, so it clears the fact. Logged `resident_egress_unchecked` as before, and
	 * not audited: the audit file's egress events say what a check did or found, and this one could read nothing.
	 */
	const noteEgressUnread = (run, answer, t) => {
		run.egressUnread = !answer.ok && answer.why === "proxy-unread" ? { since: run.egressUnread?.since ?? iso(t) } : null;
	};

	/** One resident's step at `t`, under the tick's reads `ctx`. */
	const step = async (slot, ctx, t) => {
		const entry = ctx.assigned.get(slot.name) ?? null;
		// The fence first: a holder whose lease lapsed acts on nothing else (THE GUARD's fence, joined when it runs).
		if (slot.lease !== null && (slot.leaseLost || !slot.lease.heldFor())) {
			await fenceOnce(slot);
			if (entry === null) slots.delete(slot.name);
			return;
		}
		if (entry === null) {
			// Removed from the block, or moved to another worker: stopped, its questions withdrawn where it was removed (issue
			// #1166: one moved keeps them, for the worker that runs it now) and its page deleted (issue #1164), the lease given
			// up, the slot forgotten.
			if (slot.run !== null) await stopRun(slot, "entry-removed");
			const gone = isGone(slot.name);
			if (gone || (!slot.questionsWithdrawn && !movedAway(slot.name))) await withdrawQuestions(slot, { gone });
			await clearPage(slot);
			// Issue #1266: removed, its outbox's settlements go too; moved, they stay for the worker that runs it now.
			if (!movedAway(slot.name)) await clearOutbox(slot);
			messages?.forget?.(slot.name);
			await release(slot);
			slots.delete(slot.name);
			refreshBudget();
			return;
		}
		const digest = residentEntryDigest(entry);
		const changed = slot.digest !== null && slot.digest !== digest;
		if (changed) {
			// A changed entry is asked again at once, whatever an earlier refusal's backoff said.
			slot.notBefore = 0;
			slot.refusalBackoffMs = 0;
		}
		slot.entry = entry;
		slot.digest = digest;
		// Its size may be another now, and what it reserves is read from the current entry.
		if (changed && reserves(slot)) refreshBudget();
		if (slot.lease === null && venues[entry.venue] && !swept.has(entry.venue)) {
			// The venue's boot listing has not succeeded yet: no lease is taken (another host carrying this worker's name may
			// run it meanwhile), nothing starts here before it does, and no restart is counted.
			set(slot, "starting", null);
			return;
		}
		if (!(await takeLease(slot))) return;
		// Issue #1166: an entry that asks no questions has none open; one left by an earlier entry or holder is withdrawn,
		// once, and asked again from its page once the entry asks again.
		if (entry.pages?.questions !== true && (!slot.questionsWithdrawn || now() - slot.questionsLookedAt >= QUESTIONS_LOOK_MS)) await withdrawQuestions(slot);
		else if (entry.pages?.questions === true && slot.questionsWithdrawn) {
			slot.questionsWithdrawn = false;
			slot.questionsSynced = null;
		}
		// Issue #1266: an entry without `messages` (nor, issue #1263, `forgeRead`) reads no outbox; settlements an earlier entry
		// or holder left go, once.
		const outboxRead = Boolean(entry.messages) || entry.forgeRead === true;
		if (!outboxRead && !slot.outboxCleared) await clearOutbox(slot);
		else if (outboxRead) slot.outboxCleared = false;
		// Issue #1164: an entry without `pages` has no page; one left by an earlier entry or holder is deleted, once.
		if (!entry.pages && !slot.pageCleared) await clearPage(slot);
		else if (entry.pages) slot.pageCleared = false;
		if (!slot.orphanChecked && !(await clearOrphan(slot, entry))) {
			if (!stopping) set(slot, "starting", null);
			await writeStatus(slot, t);
			return;
		}
		if (spend !== null && !slot.walked && slot.run === null && held(slot)) {
			// The boot settlement, right after the acquire and before anything starts: every hold of this resident still held
			// on a listed day belongs to a segment no one runs now, so it is floored. Asked again every tick until it answers.
			const walked = await spend.walk(slot.name);
			if (walked?.error) {
				log("resident_walk_failed", { name: slot.name, code: walked.error });
				if (!stopping) refuse(slot, "budget-unreadable", t);
				await writeStatus(slot, t);
				return;
			}
			slot.walked = true;
		}
		if (slot.run !== null && slot.run.exited !== null) await onExit(slot, t);
		// A fence that acted while this step waited (THE GUARD) left the resident elsewhere: nothing more is decided here.
		if (slot.lease === null) return set(slot, "elsewhere", "lease-lost");
		const pause = ctx.pauses?.[slot.name] ?? null;
		// Issue #1191: a person's restart, taken (deleted behind the fence) before it is acted on, so two ticks or a holder
		// that lost its lease never act on one ask twice. A kill switch or a stored pause outranks it: the ask is dropped,
		// said in the log, and nothing starts. A tick that could not read either is no restart and takes nothing: acted on,
		// the stop would leave the resident refused (`pause-unreadable`) until a read answers, where an unread flag never
		// stops a running resident; left, the ask waits for a tick that reads both.
		const readable = ctx.kill !== "unreadable" && ctx.pauses !== null;
		const asked = await takeRestart(slot, readable ? (ctx.restarts?.[slot.name] ?? null) : null);
		// Issue #1906: a new limit for a day a crash took starts it again with its keys, by the restart's own steps.
		const restart = (await takeNewLimit(slot, entry, t, { free: readable && ctx.kill !== "paused" && pause === null, readable })) || asked;
		if (slot.lease === null) return set(slot, "elsewhere", "lease-lost");
		let restartUsed = false;
		if (slot.run !== null) {
			const run = slot.run;
			if (ctx.kill === "paused") {
				await stopRun(slot, "kill-switch");
				set(slot, "paused", "kill-switch");
			} else if (pause !== null) {
				await stopRun(slot, "paused");
				showPause(slot, pause.kind);
			} else if (restart) {
				// Stopped in the stop's one order and started again below, this tick, from the entry as it reads now: a
				// planned end, so no restart is counted toward a crash loop and no backoff starts.
				restartUsed = true;
				await stopRun(slot, "restart-asked");
				set(slot, "starting", null);
			} else if (run.digest !== digest) {
				// A changed entry restarts from the current configuration at once: a narrowed entry is narrow from its next
				// container, and a planned end counts no restart.
				await stopRun(slot, "entry-changed");
			} else if (t >= run.segmentEnd) {
				await stopRun(slot, "segment-end");
			} else if (run.credentialExpired) {
				// A writer whose token could not be renewed before it ran out: stopped, and refused with its backoff until a
				// start's own resolve answers again. Not a crash, so no restart is counted toward a crash loop.
				await stopRun(slot, "credential-expired");
				refuse(slot, "credential-expired", t);
			} else {
				const beat = heartbeatState({ beatPath: residentPaths(residentsDir, slot.name).beat, heartbeat: entry.heartbeat, startedAt: run.startedAt, t, fs });
				slot.heartbeatAgeMs = beat.ageMs;
				if (beat.missed) {
					const recorded = countFailure(slot, "missed-heartbeat", t, t - run.startedAt);
					await stopRun(slot, recorded);
					await afterFailure(slot, recorded);
				} else {
					if (t - slot.egressCheckedAt >= RESIDENT_EGRESS_CHECK_MS && held(slot)) {
						slot.egressCheckedAt = t;
						const answer = await egress.reattach(run.venue, entry);
						if (answer.ok) run.egressLost = null;
						noteEgressUnread(run, answer, t);
						if (answer.reattached && held(slot)) auditSafe({ event: "egress-reattached", name: slot.name, by: host, segment: run.segment, generation: slot.lease.generation() ?? undefined });
						else if (!answer.ok) {
							log("resident_egress_unchecked", { name: slot.name, why: answer.why ?? null });
							noteEgressLost(slot, run, answer, t);
						}
					}
					// Issue #1162: the pages, once a minute beside the egress check.
					if (entry.pages && t - slot.pagesReadAt >= RESIDENT_PAGES_READ_MS && held(slot)) {
						slot.pagesReadAt = t;
						await readPages(slot, entry, run);
					}
					// Issue #1166: every tick, the answers a person gave since, into its /inbox.
					await deliverAnswers(slot);
					// Issue #1266: and its messages, then what its outbox asks.
					await deliverMessages(slot);
					await readOutbox(slot, run);
					if (held(slot)) feedFilter?.sync(entry);
					if (slot.run === run) set(slot, "running", run.keyless ? "hold-spent" : null);
				}
			}
		}
		if (slot.lease === null) return set(slot, "elsewhere", "lease-lost");
		if (slot.run === null && !stopping) {
			if (slot.pendingPause !== null) {
				await storePause(slot, slot.pendingPause);
			} else if (slot.pauseFresh) {
				slot.pauseFresh = false;
			} else if (ctx.kill === "unreadable" || ctx.pauses === null) {
				// Fail closed: a resident never starts on a pause flag that could not be read.
				set(slot, "refused", "pause-unreadable");
			} else if (ctx.kill === "paused") {
				set(slot, "paused", "kill-switch");
			} else if (pause !== null) {
				showPause(slot, pause.kind);
				// Resumed later, it starts afresh: a new restart window and no backoff.
				slot.restarts = [];
				slot.backoffMs = 0;
				slot.notBefore = 0;
			} else if (t < slot.notBefore && !(restart && slot.refusalBackoffMs === 0)) {
				if (slot.state !== "refused") set(slot, "restarting", slot.reason);
			} else {
				// A person's restart of a resident waiting out a crash's backoff starts it now; its restarts stay counted,
				// so a crash loop still stops it. A refused start is never tried early: its backoff is the refusal's, which
				// `refusalBackoffMs` says until a start succeeds, whatever state word a kill switch wrote over it since.
				if (restart) restartUsed = true;
				await tryStart(slot, t);
			}
		}
		if (restart && !restartUsed) log("resident_restart_dropped", { name: slot.name, state: slot.state, reason: slot.reason });
		await writeStatus(slot, t);
	};

	/** Take the tick's restart ask for `slot` behind its fence: true only when this holder deleted that very ask. */
	const takeRestart = async (slot, asked) => {
		if (asked === null || typeof state.takeRestart !== "function" || !held(slot)) return false;
		const out = await state.takeRestart(slot.lease, slot.name, asked.raw);
		if (out?.ok && out.taken) {
			log("resident_restart_taken", { name: slot.name, by: asked.by });
			return true;
		}
		if (!out?.ok) log("resident_restart_untaken", { name: slot.name, fenced: out?.fenced === true, code: out?.unreadable ?? null });
		return false;
	};

	/**
	 * Issue #1906: a person's ask for a new limit for today, looked for only while `slot` has no key to spend with. Taken
	 * behind the fence before it is acted on, as a restart is. True where the day has its limit again: the caller then
	 * stops the keyless container and starts it. Where it is refused nothing changes, the container goes on, and its
	 * status says why until the day ends (`newLimit`), since the person who asked is not here to be told.
	 */
	const takeNewLimit = async (slot, entry, t, { free, readable }) => {
		if (!readable || spend === null || models === null || typeof spend.renew !== "function" || typeof state.readNewLimit !== "function") return false;
		// Waiting out a backoff, or running with no key: nobody asks for one that starts now or spends its day.
		if (entry.side !== "model" || !(slot.run === null ? t < slot.notBefore : slot.run.keyless) || !held(slot)) return false;
		const read = await state.readNewLimit(slot.name);
		if (!read?.row || !held(slot)) return false;
		const out = await state.takeNewLimit(slot.lease, slot.name, read.raw);
		if (!out?.ok || !out.taken) return false;
		const day = residentDayOf(t);
		const answer = async () => {
			if (!free) return { why: "paused" };
			if (read.row.day !== day) return { why: "changed" };
			let prepared;
			try {
				prepared = await models.prepare(entry, { keys: true });
			} catch (err) {
				log("resident_models_failed", { name: slot.name, code: codeOf(err), error: classOf(err) });
				return { refused: "runtime-unavailable" };
			}
			if (prepared.refused) return { refused: prepared.refused };
			const sub = prepared.sessionModel ? await checkSubscription(slot, entry, prepared.sessionModel) : null;
			if (sub?.wait || sub?.refused) return { refused: sub.wait ?? sub.refused };
			if (!held(slot)) return { why: "lease-lost" };
			return spend.renew(entry, t, { amountMicros: read.row.micros, settledMicros: read.row.settled, notional: sub?.notional === true, keyless: slot.holdSpentDay === day });
		};
		const { renewed = false, refused: refusal = null, why = refusal } = await answer();
		log(renewed ? "resident_new_limit_taken" : "resident_new_limit_refused", { name: slot.name, by: read.row.by, ...(why !== null && { reason: why }) });
		slot.newLimit = renewed ? null : { day, at: iso(t), refused: why };
		if (!renewed) return false;
		auditSafe({ event: "new-limit", name: slot.name, by: read.row.by, generation: slot.lease?.generation() ?? undefined });
		slot.holdSpentDay = null;
		return true;
	};

	const writeStatus = async (slot, t) => {
		// Issue #1153: `elsewhere` is never a status row; a slot that has just taken the lease says its next state first.
		if (!held(slot) || slot.state === "elsewhere") return;
		const run = slot.run;
		// The status's `restarts` are those inside the crash-loop window (`residentStatusRow`), so the list is pruned to the
		// window at every write: pruned only at the next failure, a restart hours old was still counted, and a reader showed
		// it as one "in the last 10 minutes".
		if (slot.entry?.restart) slot.restarts = slot.restarts.filter((at) => t - at < slot.entry.restart.withinMinutes * 60_000);
		const out = await state.writeStatus(slot.lease, slot.name, {
			state: slot.state,
			reason: slot.reason,
			host,
			at: iso(t),
			segment: run !== null ? { number: run.segment, startedAt: iso(run.startedAt) } : null,
			heartbeatAgeMs: run !== null ? slot.heartbeatAgeMs : null,
			restarts: slot.restarts.length,
			// A model-side resident's day: what its segments of today settled or hold, against its day hold.
			// Null until a reservation or a settlement of today has read it (a fresh worker, a new UTC day), never a guessed 0.
			spend: slot.entry?.side === "model" ? { todayMicros: slot.today?.day === residentDayOf(t) ? slot.today.micros : null, holdMicros: Number.isSafeInteger(slot.entry.dayHoldMicros) ? slot.entry.dayHoldMicros : 0 } : null,
			credentials: run?.names ?? [],
			exchange: slot.entry?.exchange?.with ?? null,
			// Issue #1152: the running segment's grant, where a check found it not holding and none has written it since.
			egress: run?.egressLost ? { lost: run.egressLost } : null,
			// Issue #1158: since when no check could read the proxy, where none has read it since.
			egressUnread: run?.egressUnread ?? null,
			// Issue #1906: why the new limit a person asked for today was not given.
			newLimit: slot.newLimit?.day === residentDayOf(t) ? { at: slot.newLimit.at, refused: slot.newLimit.refused } : null,
			// Issue #1218: the running segment's subscription login, where it has one.
			login: run?.login ?? null,
			// Issue #1266: while its entry declares messages, whether people may send them: a console reads its presence as
			// this worker delivering them. Absent otherwise.
			...(slot.entry?.messages ? { messages: { people: slot.entry.messages.people === true } } : {}),
		});
		if (!out.ok && out.fenced) slot.leaseLost = true;
	};

	/** The tick's reads, once for every resident: the kill switch, the stored pauses, the block. */
	const readContext = async () => {
		let kill;
		try {
			kill = (await isPaused()) === true ? "paused" : "clear";
		} catch {
			kill = "unreadable";
		}
		const read = await state.readPauses();
		const block = entriesNow();
		const assigned = new Map();
		if (block !== null) for (const [name, entry] of Object.entries(block)) if (entry?.worker === workerName) assigned.set(name, entry);
		// Issue #1191: a person's restart for any resident this worker serves, in one read. Unread is no restart this tick,
		// never a stop: the ask waits out its life and the next tick reads it again.
		let restarts = {};
		if (typeof state.readRestarts === "function" && assigned.size > 0) {
			const asked = await state.readRestarts([...assigned.keys()]);
			if (asked?.restarts) restarts = asked.restarts;
			else if (asked?.unreadable) log("resident_restarts_unread", { code: asked.unreadable });
		}
		return { kill, pauses: read.pauses, restarts, assigned, known: block !== null };
	};

	/** Whether this host ever kept a resident's folders: a resident's name under `PI_RESIDENTS_DIR`. */
	const keptHere = () => {
		try {
			return fs.readdirSync(residentsDir).some((name) => residentNameProblem(name) === null);
		} catch {
			return false;
		}
	};

	/**
	 * One name the sweep found on `venueName`, its container, its network or both (THE BOOT SWEEP above): left, and
	 * remembered in `pending`, while another process on this host holds its lease (or its lease cannot be read); stopped
	 * otherwise, its network and grant removed and, for a name this worker does not serve, its open local segment
	 * recorded `crashed` (`recordCrashedHere`; one it serves is recorded by `settleOpen` once its lease is taken).
	 */
	const sweepName = async (venueName, row, serves) => {
		const key = `${venueName} ${row.name}`;
		let holder;
		try {
			holder = await readLease(row.name);
		} catch (err) {
			holder = { unreadable: codeOf(err) };
		}
		if (holder?.unreadable !== undefined) {
			pending.set(key, row);
			return;
		}
		if (holder !== null && holder.host === host) {
			const mine = slots.get(row.name)?.lease?.value?.() ?? null;
			// This worker's own lease: the check after its acquire (`clearOrphan`) has already taken what was there.
			if (mine !== null && parseLeaseValue(mine)?.token === holder.token) pending.delete(key);
			else pending.set(key, row);
			return;
		}
		pending.delete(key);
		const venue = venues[venueName];
		await withdrawFirst({ name: row.name, run: null, lease: null });
		if (row.container !== null) {
			try {
				await venue.stop(row.container, {});
				log("resident_boot_stopped", { venue: venueName, name: row.name });
			} catch (err) {
				log("resident_stop_failed", { name: row.name, code: codeOf(err) });
			}
		}
		removeCredentials(row.name);
		await egress.close(venueName, row.name);
		if (row.network) log("resident_boot_network_removed", { venue: venueName, name: row.name });
		if (!serves(row.name)) recordCrashedHere(row.name);
	};

	/** The boot listing of one venue, containers and networks, each name judged by `sweepName`. Throws nothing. */
	const sweepVenue = async (venueName, venue, serves) => {
		let containers;
		let networks;
		try {
			containers = await venue.listContainers();
		} catch (err) {
			saySweepFailed(venueName, "containers", err);
			return;
		}
		try {
			networks = await venue.listNetworks();
		} catch (err) {
			saySweepFailed(venueName, "networks", err);
			return;
		}
		const rows = new Map();
		for (const { container, name } of containers) rows.set(name, { venue: venueName, name, container, network: false });
		for (const { name } of networks) rows.set(name, { ...(rows.get(name) ?? { venue: venueName, name, container: null }), network: true });
		await Promise.all([...rows.values()].map((row) => sweepName(venueName, row, serves)));
		swept.add(venueName);
		sweepSaidAt.delete(venueName);
	};

	const tick = () => {
		if (stopping || ticking !== null) return Promise.resolve();
		ticking = tickNow().finally(() => {
			ticking = null;
		});
		return ticking;
	};

	const tickNow = async () => {
		const block = entriesNow();
		// The block not read yet (a file that never validated): nothing is started or stopped on a guess.
		if (block === null) return;
		const serves = (name) => block[name]?.worker === workerName;
		// The boot sweep, before any lease is taken, on every venue not listed yet: asked while the file declares a resident
		// for any worker, or this host kept a resident's folders before. A host with neither asks nothing at all.
		const unswept = Object.entries(venues).filter(([venueName]) => !swept.has(venueName));
		if (unswept.length > 0 && (Object.keys(block).length > 0 || keptHere())) for (const [venueName, venue] of unswept) await sweepVenue(venueName, venue, serves);
		// What the sweep left for another process on this host, looked at again: swept once its lease is gone or another host's.
		for (const row of [...pending.values()]) await sweepName(row.venue, row, serves);
		if (stopping) return;
		// A host that serves no resident and holds none reads nothing in Valkey.
		if (slots.size === 0 && !Object.values(block).some((entry) => entry?.worker === workerName)) return;
		const t = now();
		const ctx = await readContext();
		if (!ctx.known) return;
		for (const name of ctx.assigned.keys()) slotFor(name);
		// Every lease renewed, and every lapsed one fenced, before any step (THE GUARD, which its own timer also runs
		// without waiting for this tick). A resident fenced here takes no step until the next tick, as a fence a step
		// made never did.
		const fenced = await guardAll();
		const started = [];
		for (const slot of [...slots.values()]) {
			if (slot.busy !== null) continue;
			if (fenced.has(slot)) {
				if (!ctx.assigned.has(slot.name)) slots.delete(slot.name);
				continue;
			}
			const p = step(slot, ctx, t)
				.catch((err) => log("resident_step_failed", { name: slot.name, code: codeOf(err), error: classOf(err) }))
				.finally(() => {
					slot.busy = null;
				});
			slot.busy = p;
			started.push(p);
		}
		await Promise.all(started);
	};

	const api = {
		/**
		 * THE GUARD's 5-second timer, then the first tick, then the tick's 5-second timer. The first tick sweeps the resident
		 * namespace (`sweepVenue`) before any lease is taken, then takes the leases and starts each resident fresh. Never
		 * throws.
		 */
		boot() {
			booting ??= (async () => {
				// THE GUARD first, so no tick, however long its steps take, ever holds a renew or a fence back.
				if (!stopping && guardInterval === null) {
					guardInterval = timers.setInterval(() => void guardAll().catch((err) => log("resident_guard_failed", { code: codeOf(err) })), RESIDENT_LEASE_RENEW_MS);
					guardInterval?.unref?.();
				}
				try {
					await tick();
				} catch (err) {
					log("resident_tick_failed", { code: codeOf(err) });
				}
				if (!stopping && interval === null) {
					interval = timers.setInterval(() => void tick().catch((err) => log("resident_tick_failed", { code: codeOf(err) })), RESIDENT_TICK_MS);
					interval?.unref?.();
				}
			})();
			return booting;
		},
		tick,
		/**
		 * Stop every resident this worker runs (`worker-stop` unless told otherwise), in the stop order, with the shorter
		 * grace, side by side, and give up every lease. Waits for a tick in flight, and every step and start it began,
		 * first: nothing is started after it, and nothing it stops is started again. THE GUARD keeps renewing and fencing
		 * until every resident is stopped, then ends. Joins the worker's closers.
		 */
		async stop({ reason = "worker-stop" } = {}) {
			stopping = true;
			if (interval !== null) timers.clearInterval(interval);
			interval = null;
			await booting;
			if (ticking !== null) await ticking.catch(() => {});
			await Promise.all([...slots.values()].map((slot) => slot.busy ?? Promise.resolve()));
			await startChain;
			await Promise.all(
				[...slots.values()].map(async (slot) => {
					if (slot.run !== null) {
						if (slot.lease !== null && (slot.leaseLost || !slot.lease.heldFor())) await fenceOnce(slot);
						else await stopRun(slot, reason, { graceSeconds: RESIDENT_WORKER_STOP_GRACE_S });
					}
					set(slot, "stopped", reason);
					await writeStatus(slot, now());
					await release(slot);
				}),
			);
			if (guardInterval !== null) timers.clearInterval(guardInterval);
			guardInterval = null;
			await Promise.all([...slots.values()].map((slot) => slot.guarding ?? Promise.resolve()));
		},
		/** The worker's closer: `stop` with `worker-stop`. */
		close: () => api.stop({ reason: "worker-stop" }),
		/** What this worker knows of each resident it serves, for doctor and the CLI: words and counts only. */
		snapshot() {
			return [...slots.values()].map((slot) => ({
				name: slot.name,
				state: slot.state,
				reason: slot.reason,
				venue: slot.entry?.venue ?? null,
				segment: slot.run?.segment ?? null,
				startedAt: slot.run ? iso(slot.run.startedAt) : null,
				heartbeatAgeMs: slot.run ? slot.heartbeatAgeMs : null,
				restarts: slot.restarts.length,
				generation: slot.lease?.generation?.() ?? null,
			}));
		},
		/**
		 * What the residents reserve on this host, for the host budget (`residentReservations`, `DES-HOST-BUDGET`): each
		 * entry of the block for this worker whose slot reserves now (THE RESERVATION above, `residentReservationsOf`), at
		 * the entry's current size.
		 */
		reservations() {
			let block = null;
			try {
				block = entriesNow();
			} catch {
				block = null;
			}
			const { memMiB, cpuCenti, count } = residentReservationsOf({ entries: block ?? {}, workerName, counts: (name) => reserves(slots.get(name)) });
			return { memMiB, cpuCenti, count };
		},
	};
	return api;
}
