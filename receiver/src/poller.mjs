/**
 * The polling producer (issue #81, second half): the same trigger gate and the same queue as the
 * webhook receiver, fed by READING api.github.com instead of by being reachable from it. It makes the
 * public webhook URL optional -- no DNS, no tunnel, no inbound port -- at the accepted cost of ~one
 * cycle (default 60s) of latency.
 *
 * TRUST FRAMING, stated once: the webhook path's HMAC gate defends an INBOUND surface, where anyone
 * who can reach the port can hand us a payload. Polling has no inbound surface to defend -- every
 * byte processed here arrived over TLS from api.github.com on a connection this process opened with
 * the operator's own credential. What the HMAC bought there, the outbound TLS handshake buys here.
 *
 * REUSE, NEVER RE-DERIVE -- the design rule this whole module is built around:
 *   - Each REST object is reshaped into the WEBHOOK PAYLOAD it corresponds to, then run through the
 *     receiver's own `parseSubset` and the UNCHANGED `filter()` with the same cfg/selfId. The gate --
 *     label allowlist, author_association, PR author gate, bot-loop guard -- has exactly one
 *     implementation, and the poller cannot drift from it because it never reimplements a byte of it.
 *   - A verdict's job is enqueued via the shared `enqueueGitHubJob`, replica fanout and all,
 *     mirroring receiver.mjs line for line.
 *   - The poller never interprets issue/comment/PR text itself: bodies pass through as DATA into the
 *     same subset fields the webhook path fills (CONST-ISSUE-TEXT-IS-DATA).
 *
 * WHAT IS POLLED, covering all three webhook trigger types:
 *   - label:        GET /repos/{o}/{r}/issues/events -- `labeled` entries cover issues AND PRs (a PR
 *                   is an issue here; `issue.pull_request` marks it, exactly the discriminator the
 *                   webhook subset uses). PR label events fetch the PR object once so the synthesized
 *                   payload carries the same author_association/labels/head/base a `pull_request
 *                   labeled` delivery would.
 *   - comment:      GET /repos/{o}/{r}/issues/comments?since=<cursor> -- PR conversation comments ARE
 *                   issue comments, so one endpoint covers both, as one webhook event does. The
 *                   comment object lacks the issue fields the subset needs (number/title/body/marker),
 *                   so each NEW comment fetches its issue once.
 *   - pull_request: GET /repos/{o}/{r}/pulls?state=open, diffed against a per-PR head-sha snapshot:
 *                   unknown number -> `opened`; known number, new sha -> `synchronize`; a number that
 *                   left the open list and came back -> `reopened` (best-effort: the list shows
 *                   presence, not transitions, so close->reopen inside one cycle is invisible, and a
 *                   reopen that also pushed fires a single `reopened` where webhooks would fire two
 *                   events -- the fresh sha still rides the job's target).
 *   - reviews:      GET /repos/{o}/{r}/pulls/{n}/reviews for each OPEN pr, cursor = last processed
 *                   review id (numeric and monotonic, so the events discipline applies). Issue #66's
 *                   fourth source, and it exists because the alternative was a `review_submitted`
 *                   trigger that loads clean under polling and can never fire -- the silently dead
 *                   trigger this project refuses everywhere else. Only open PRs are swept to bound
 *                   the work; a local reconciliation command can also wake on the separate close feed.
 *                   REST spells `state` in upper case where the webhook spells it
 *                   lower; `parseSubset` folds it, so both transports produce the same job.
 *   - closed:       the SAME /issues/events feed as `label` -- `closed` entries carry the CLOSER as
 *                   `actor` and cover issues AND PRs (`issue.pull_request` is the discriminator again,
 *                   and a MERGED PR emits `closed` here too, which is what lets a close trigger release
 *                   post-merge work). Consumed only when a close rule is armed (hasCloseTriggers), so an
 *                   unarmed deployment's cycle stays byte-identical to a pre-#231 run: no PR fetch, no
 *                   permission traffic. The closer's write access is resolved via the shared
 *                   collaborator-permission lookup BEFORE the gate, mirroring the webhook arm
 *                   (issue #231; see `gate` for the indeterminate-lookup retry bound).
 *
 * DEDUP IDS (REQ-DEDUP-BY-DELIVERY-GUID): polling has no delivery GUID, so each source mints a
 * deterministic stand-in that is stable across retried cycles -- `poll-e<eventId>` (the /issues/events
 * feed: label AND close entries, one feed so one id family),
 * `poll-c<commentId>` (comments), `poll-pr<number>-<headSha7>` (PR actions; sha-keyed so a retried
 * cycle cannot double-enqueue while a real new push mints a new id -- with the honest corollary that
 * a same-sha reopen inside the retention window coalesces with its own `opened` job), and
 * `poll-rv<reviewId>` (reviews; a review id is immutable, so the id alone is the identity). The shared
 * `gh-` prefix is added by enqueueGitHubJob's jobId path, same as for webhook deliveries.
 *
 * CURSORS AND ETAGS live in redis, namespaced per repo:
 *   poll:<owner/repo>:cursor:events    last processed /issues/events id (numeric, monotonic)
 *   poll:<owner/repo>:cursor:comments  newest processed comment updated_at (second-precision ISO)
 *   poll:<owner/repo>:cursor:prs       ISO of when the PR snapshot was armed (presence = armed)
 *   poll:<owner/repo>:cursor:reviews   last processed review id (numeric, monotonic; presence = armed)
 *   poll:<owner/repo>:prs              hash: PR number -> head sha while open, "closed" once gone
 *   poll:<owner/repo>:etag:<endpoint>  conditional-GET validator (endpoint: events|comments|pulls)
 *   poll:<owner/repo>:etag:reviews     hash: PR number -> that PR's reviews-endpoint validator. A HASH
 *                                      rather than a key per PR, so the family below stays enumerable
 *                                      and `touchRepo` can still refresh it as a unit.
 *   poll:<owner/repo>:close-gate:<delivery>  consecutive INDETERMINATE closer-lookup attempts for ONE
 *                                      close event (issue #231). Deliberately OUTSIDE the touched
 *                                      family, with a short ~1-day TTL of its own: the counter must
 *                                      decay with the outage it measures, not live with the repo.
 * All keys carry a ~35-day TTL (`CURSOR_TTL_SECONDS`) and are refreshed TOGETHER at the end of each cycle
 * that polled the repo, to that TTL plus the wait before its next poll (issue #880: the catch-up check reads
 * the remainder as when that poll was due). It deliberately exceeds the gh-* jobId retention (`FORGE_JOB_RETENTION_S`,
 * REQ-DEDUP-BY-DELIVERY-GUID) by four days, and is derived from it: the cursor and
 * the jobId are the poller's two dedup layers, and refreshing/expiring the cursor family as a unit
 * means an actively polled repo always has a coherent live family, while a repo REMOVED from the set
 * decays cleanly past both windows and re-arms from scratch if it ever returns. A partially expired
 * family (say, the armed marker without the sha hash) would misread every open PR as newly opened.
 *
 * FIRST BOOT / NEW REPO: cursors are initialized to NOW / the current ids WITHOUT enqueuing anything.
 * A fresh poller must not replay a repo's backlog -- a label applied months ago was a human approval
 * for THAT moment's issue text and budget, not a standing order; the operator arms polling from now.
 *
 * A POLLER STARTED AGAIN (issue #880) gets the same rule once it has been away longer than the catch-up
 * horizon (POLL_CATCHUP_MINUTES, default 60). Just before a repo's first poll in this process, the poller
 * reads how overdue that poll is: each cycle renews the whole family to CURSOR_TTL_SECONDS plus the wait
 * before the next poll, so CURSOR_TTL_SECONDS minus the events cursor's remaining TTL is the time since the
 * next poll was due, and a planned wait never counts. Inside the horizon the feeds resume from their
 * cursors and catch up (`poll_resumed`, saying how far back); past it the family is deleted and every feed
 * re-arms through its own first-boot branch above (`poll_rearmed`). Before this, any restart inside the
 * 35-day TTL resumed every feed from where it stopped (up to five pages of label events, every comment
 * since), including the events a webhook receiver had already run while the poller was down --
 * `poll-e<id>` and a delivery GUID never share a jobId, and the 10-minute semantic window was long past.
 * The check runs before a repo's first poll in this process (boot, a repo the App installation lists
 * again) and after a wait that ended later than the horizon, which is how a host suspend shows; never on
 * every cycle: inside a running poller, a failed token mint or one repo's outage is a gap the cursors
 * exist to close, and re-arming there would drop events the poller was always going to catch up on.
 *
 * WHICH REPOS: POLL_REPOS wins when set (see poller-config.mjs). With GITHUB_AUTH_SOURCE=app and no
 * POLL_REPOS, the App installation's repository list is the source of truth, refreshed every
 * DISCOVERY_EVERY cycles so an operator who installs the App on a new repo gets polling without a
 * restart. Zero repos from either mechanism fails loud at boot.
 *
 * THE TRIGGERS FILE IS FOLLOWED, NOT WATCHED (issue #947). The poller used to read triggers.json once, at start, while
 * the worker and `serve` follow it live: a label trigger added later had its events dropped for good (the cursor moves
 * past them), and an edited one was queued from the old copy and refused at pickup, until a restart. Now the file is
 * read again at the top of each cycle, before each entry of the events feed (whose close guard reads the rules), and at
 * the top of `gate`, which every source reaches, and regrouped only when what was read changed (`makeTriggersFollower`,
 * config.mjs). A bad edit keeps the last good copy and says so once (`triggers_reload_invalid` with `kept: true`, as
 * `serve` says it); a fresh start on a bad file still exits 2. There is deliberately no `fs.watch`. A
 * watch needs a debounce timer, while no timer the poller armed may outlive `done` and this file may not unref one (the
 * inter-cycle sleep's contract, pinned in its tests). `fs.watch` reports a change differently per platform (issue #295:
 * Linux names the file, macOS its directory, when the directory goes), which once hid a defect on
 * macOS. A watch still judges every event inside its debounce window on the old copy. And it
 * would buy nothing: the poller judges events only inside its cycles, so a read at each judgement is as fresh as any
 * watch could be, for a stat and a small read at each follow point (a label event passes two: before the close guard
 * and at the top of `gate`) and no timer at all. What a read cannot see is stated, not closed: a write made in place
 * and read half done is refused once and taken at the next read, and an event judged in between is judged on the last
 * good copy, so a label event whose rule only the new text holds is dropped as `no-allowlisted-label` and, its cursor
 * moved past it, never judged again; and a container that bind-mounts the single file keeps the inode it started
 * with, as `serve`'s watch does.
 *
 * THE HEARTBEAT (issue #970). A poller that exited 2 on an invalid file used to leave nothing behind but its own error
 * log, while the worker kept its old schedules and `pi-dispatch status` looked healthy. Now the loop publishes a display
 * record (`makePollerBeat`, worker/src/poller-status.mjs, under `poller:h:<workerName>`) that `status` and the console's
 * Connections page read: when it beat, when it next polls, and whether it runs on the current triggers file or keeps an
 * older one, by the follower's `state` and digests, never the reason (which names the file's path). It beats at its
 * own points and arms no timer of its own, so the `done` contract above holds as it was: after `poller_started`, at the
 * top of each cycle after the follow, and between repositories and before each GitHub request once a minute has passed
 * since the last beat, with a TTL of `POLLER_GRACE_MS`, and before each wait with a TTL of that wait plus the grace, so a long cycle and a rate-limit
 * sleep of up to an hour still read as a poller that runs. A stop removes the record
 * before the connections close. Each write is awaited like the loop's own cursor writes, so it adds no wait those do not
 * already have, and a failed one is one `poller_status_unavailable` line per failure streak that changes nothing else.
 *
 * POLITENESS: per-endpoint-per-repo ETags make the idle steady state nearly free (304s do not count
 * against the rate limit, per GitHub's docs); `x-poll-interval` is honored as the MINIMUM cycle
 * delay when present; an exhausted rate limit (403/429 with x-ratelimit-remaining: 0) sleeps until
 * x-ratelimit-reset plus jitter and says so.
 *
 * FAILURE ISOLATION: one repo's API error skips that repo for the cycle, logged, and never kills the
 * loop -- one archived or deleted repo must not stall nine live ones. Config errors are tagged
 * `piDispatchConfig` and exit 2 via the receiver bin's entryExitCode; graceful shutdown on
 * SIGTERM/SIGINT finishes the in-flight repo, prints the cycle summary, and closes redis/queue.
 *
 * no-pii-in-logs, same as the receiver: stable identifiers only (repo full_name, delivery stand-in,
 * flow, reasons, counts) -- never a title, a body, or a login.
 */

import { createSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile as fsReadFile } from "node:fs/promises";
import { configError, lifecycleFeedEnabled, logsDirPath, workerName } from "@edgehero/pi-dispatch/config";
import { judgeValkeyAtStart, makeRedisClient, parseConnection, valkeyClientContext } from "@edgehero/pi-dispatch/connection";
import { makeGitHubAuth } from "@edgehero/pi-dispatch/get-token";
import { enqueueDeferredStartWake, enqueueGitHubJob, makeQueue } from "@edgehero/pi-dispatch/queue";
import { isDateLabel } from "@edgehero/pi-dispatch/deferred-start";
import { FORGE_JOB_RETENTION_S } from "@edgehero/pi-dispatch/retention";
import { RECEIVER_READS } from "@edgehero/pi-dispatch/receiver-status";
import { POLLER_CYCLE_BEAT_MS, POLLER_GRACE_MS, POLLER_TTL_MAX_MS, makePollerBeat, triggersDigest } from "@edgehero/pi-dispatch/poller-status";
import { trySteer } from "./steer.mjs";
import { holdAfterDedup, holdBeforeLabel } from "./held.mjs";
import { filter, hasCloseTriggers, wantsCloserAuthority } from "./filter.mjs";
import { makeResolveGitHubAuthority } from "./github-members.mjs";
import { dropTargetOf, parseSubset } from "./receiver.mjs";
import { LIFECYCLE_REAP_EVERY_MS, lifecycleJobFields, makeLifecycleFeed, makeLifecycleFeedReaper } from "@edgehero/pi-dispatch/lifecycle-feed";
import { loadPollerConfig } from "./poller-config.mjs";
import { lifecycleRetentionDays, makeTriggersFollower, triggersFilePath } from "./config.mjs";
import { retryIdentity } from "./boot-retry.mjs";
import { hasLocalCloseListeners, localEventsWantCloserAuthority, makeLocalEventAdmission } from "./local-event-listeners.mjs";
import { RECEIVER_VERSION } from "./version.mjs";
import { withAskedLogins } from "./trigger-groups.mjs";

const API_URL = "https://api.github.com";
// In SECONDS (`EX`): strictly outlives the gh-* job retention (`FORGE_JOB_RETENTION_S`) by four days, derived so that
// lengthening the retention cannot leave the cursor the shorter of the poller's two dedup layers -- see the header's
// cursor/TTL section.
export const CURSOR_TTL_SECONDS = FORGE_JOB_RETENTION_S + 4 * 86_400;
// The catch-up horizon's ceiling, in minutes (issue #880): the cursor family's own lifetime. A family older than its
// TTL is already gone, so a horizon at or past this resumes every cursor that still exists, which is the poller's
// behaviour from before the horizon existed, and startPoller then reads nothing to decide it.
export const CATCH_UP_CAP_MINUTES = CURSOR_TTL_SECONDS / 60;
// Installation repo-list refresh cadence, in cycles (~10 minutes at the default interval): fresh
// enough that a newly installed repo starts polling soon, cheap enough to be invisible in the quota.
const DISCOVERY_EVERY = 10;
// Page bounds. The events endpoint has no `since`, so a backlog deeper than this is skipped with an
// explicit log line rather than stalling the cycle; comments self-heal (the cursor advances and the
// next cycle picks up the rest); the open-PR list just caps how many open PRs the diff can see.
const MAX_EVENT_PAGES = 5;
const MAX_PR_PAGES = 10;
// How many open PRs one cycle sweeps for reviews. This is a REQUEST bound, not a page bound: the reviews
// endpoint is per-PR, so an unbounded sweep would spend one request per open PR per cycle. 50 covers any
// repo a single poller realistically services, and the overflow is logged rather than silently dropped.
const MAX_REVIEW_PRS = 50;
// The hash value marking a PR that left the open list. Cannot collide with a head sha (hex only).
const CLOSED_MARKER = "closed";
// The closer-authority retry bound (issue #231): how many consecutive cycles an INDETERMINATE
// collaborator-permission lookup may hold the events cursor before the close is dropped loudly.
// ~20 cycles at the default 60s interval is a real outage, not a blip; see `gate` for the tradeoff.
const CLOSE_GATE_MAX_ATTEMPTS = 20;
// The retry counter's own TTL: it measures ONE outage around ONE event, so it decays in a day rather
// than riding the 35-day cursor family (touchRepo never refreshes it -- see the module header).
const CLOSE_GATE_TTL_SECONDS = 24 * 3600;
// How late a wait must end before it is read as a host suspend (issue #880), whatever the horizon: a minute is far
// past any timer's jitter or a busy event loop's delay, and short against any suspend worth re-checking for.
const LATE_WAKE_FLOOR_MS = 60_000;

/** Thrown by the API helper when the credential's quota is exhausted; carries the reset time in ms. */
class RateLimited extends Error {
	constructor(resetMs) {
		super("github rate limit exhausted");
		this.resetMs = resetMs;
	}
}

/**
 * Boot the poller: config, HARD-FAIL identity, repo set, then the cycle loop. Collaborators are
 * injected with real defaults (start.mjs's convention), so the whole producer is testable offline
 * with no GitHub, no Valkey, and no timers:
 *   { fetchFn, redis, queueFn, out, now, random, sleep, signals, selfIdFn, tokenFn, fsDeps }
 * Returns `{ stop, done }`: `stop()` ends the loop after the in-flight work; `done` resolves once
 * owned connections are closed, with the inter-cycle default-sleep timer cleared by then (issue
 * #325) -- after `done`, no timer armed by the poller remains.
 */
export async function startPoller(env = process.env, deps = {}) {
	const {
		fetchFn = globalThis.fetch,
		out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`),
		now = Date.now,
		random = Math.random,
		sleep,
		// The signal gate, decoupled from the sleep default (issue #325): `sleep === undefined` used to
		// double as the "real run" flag, which made the REAL default timer unarmable under test without
		// also registering process-wide SIGTERM/SIGINT handlers -- the exact leak the gate exists to
		// prevent. A test that arms the real sleep passes `signals: false`; the one production caller
		// (cli.mjs, no deps) keeps handlers exactly as before through this default.
		signals = sleep === undefined,
		redis,
		queueFn,
		// Issue #1126: how a wake notice is added, `(wake) => Promise`. Left out beside an injected `queueFn`, a wake is
		// logged and added nowhere, so a test that wires only the job seam sees no queue built for it.
		wakeFn,
		localEventStore,
		selfIdFn,
		tokenFn,
		readFile = fsReadFile,
		fsDeps = {},
		makeAuth = makeGitHubAuth,
		makeQueueFn = makeQueue,
		// Issue #464 (gate round 3): how the poller builds its own Valkey client; a seam, so a test sees none built.
		makeRedisFn = makeRedisClient,
		makeResolveGitHubAuthority: makeResolveGitHubAuthorityFn = makeResolveGitHubAuthority,
		// Issue #464 (gate round 3): the start-time judgement of VALKEY_URL, as the receiver's (start.mjs).
		judgeValkey = (url, opts) => judgeValkeyAtStart(url, valkeyClientContext({ env: opts.env }), { now: opts.now, log: opts.log, ...(opts.sleep ? { sleep: opts.sleep } : {}) }),
		// Issue #970: the heartbeat's writer, `{ beat(fields), remove() }`, injected as start.mjs injects the receiver's publisher.
		makePollerStatusFn = makePollerBeat,
		// Issue #1136: the job lifecycle feed's writer, `{ write(event, fields) }`, and the reaper of its day files. Left out
		// beside an injected `queueFn`, neither is built, as for a wake: a test that wires only the job seam writes and
		// removes no file in a logs folder.
		lifecycleFeed,
		reapLifecycleFeed,
	} = deps;

	// THE BOOT LOAD'S OWN READ is the follower's baseline (issue #947, through the read seam as serve records its own for
	// issue #386): the window an edit hides in runs from this read to the first follow, across the identity gate below,
	// which retries for up to RECEIVER_IDENTITY_RETRY_SECONDS. An edit made there differs from this text and is taken at
	// the first cycle; a quiet boot reads the same text and follows with no reload and no line.
	const triggersPath = triggersFilePath(env);
	const bootRead = fsDeps.readFile ?? readFileSync;
	let triggersAtBoot = null;
	const cfg = loadPollerConfig(env, {
		...fsDeps,
		readFile: (file, enc) => {
			const text = bootRead(file, enc);
			if (file === triggersPath) triggersAtBoot = text;
			return text;
		},
	});
	// Judged under the boot load's own environment and not as `serve` (the poller's cfg carries no `command`), so a file
	// the boot took is taken again and no watch source's secret is asked for (issues #994, #1006).
	const triggersFollower = makeTriggersFollower(env, cfg, { readFile: fsDeps.readFile, fileExists: fsDeps.fileExists, baseline: triggersAtBoot, log: out, now });
	// Issue #1136: PI_LIFECYCLE_FEED is judged with the rest of the configuration, before any client is built, so a value
	// the switch refuses stops the poller as a configuration error and leaves nothing open.
	const feedOn = lifecycleFeedEnabled(env);

	// HARD-FAIL identity resolution, exactly start.mjs's boot gate and for the same reason: selfId is
	// the bot-loop guard's sole input, and a poller running without it would read the harness's own
	// completion comment next cycle and enqueue it -- an unbounded paid recursion, only slower than the
	// webhook version. No try/catch: an unresolvable identity must prevent the loop from ever starting.
	// A TRANSIENT failure retries in-process under the same window serve uses (issue #318): a
	// pure-polling deployment loses work to a stopped process just as surely as a webhook one.
	//
	// The default sleep sits above the gate because the gate sleeps too (issue #318); the boot retry
	// simply awaits its cancellable promise to completion, so `cancel` is the LOOP's concern alone.
	const sleepFn = sleep ?? cancellableSleep;
	let auth = null;
	// `auth ??= await ...` assigns only when the mint RESOLVES, so a retried getAuth re-invokes
	// makeAuth. Caching the PROMISE instead would memoize the first failure and turn the retry loop
	// into a rethrow spinner -- pinned by the poller's retry test.
	// Issue #530: the GitHub client's own warnings go through this JSON log, never Octokit's plain console lines.
	const getAuth = async () => (auth ??= await makeAuth(cfg.github, { log: (event, fields) => out({ event, ...fields }) }));
	const selfId = await retryIdentity(
		() => (selfIdFn ? selfIdFn(cfg.github) : getAuth().then((a) => a.selfId)),
		{ forge: "github", windowMs: cfg.identityRetryWindowMs, log: out, now, sleep: sleepFn },
	);
	out({ event: "self_identity", id: selfId, source: cfg.github.source });

	// The polling credential comes from the same auth config the worker validates. pat/gh hand back
	// the operator's own token via the shared mintToken; the app source mints an installation token
	// itself (below) because the worker's mint is per-repo-scoped BY DESIGN (CONST-TOKEN-SCOPED-PER-JOB
	// bounds a token that enters a sandbox) while this one never leaves this process and must both read
	// every polled repo and list the installation -- a scope no single-repo token can carry.
	const mintToken = tokenFn ?? (cfg.github.source === "app"
		? makeAppInstallationTokenFn(cfg.github, { fetchFn, readFile, now })
		: async () => (await getAuth()).mintToken());

	// The closer-authority resolver (issue #231), built over the poller's OWN mint above -- the injected
	// factory default, start.mjs's convention. On the app source that mint hands back the CACHED,
	// UNSCOPED installation token (makeAppInstallationTokenFn below), and the resolver's job-shaped
	// `{ repo }` argument is simply ignored by it. That is fine for what this token does here: one
	// read-only permission lookup that never leaves this process. The webhook arm's per-delivery
	// metadata:read narrowing (start.mjs) is the stricter posture; the poller's cache is the deliberate
	// cost tradeoff its own header already records (the credential must read every polled repo anyway),
	// and github-members.mjs names this cache as the recorded fallback to per-delivery minting.
	const resolveCloserAuthority = makeResolveGitHubAuthorityFn({ mintToken, fetchFn });

	// Cursor store. ioredis is imported lazily so tests injecting a fake never load the driver. The
	// client rides out disconnects (ioredis reconnects on its own) -- same posture as the receiver's
	// queue connection: a long-running producer should survive a Valkey restart.
	let redisClient = redis ?? null;
	let ownRedis = false;
	// Issue #464 (gate round 3): judged before this process builds its own Valkey clients: a refusal exits 2, nothing
	// answering for 20 s exits 1, never a poller running on a queue that cannot connect.
	if (redisClient === null || queueFn === undefined || queueFn === null) await judgeValkey(cfg.valkeyUrl, { env, now, sleep, log: (event, fields) => out({ event, ...fields }) });
	if (redisClient === null) {
		// Through connection.mjs, as every Valkey client of this project (issue #464): it judges and pins the address.
		redisClient = makeRedisFn(cfg.valkeyUrl);
		ownRedis = true;
	}

	// The enqueue seam. The default is the shared enqueueGitHubJob over a real queue -- never a local
	// re-spelling of queue.add (DES-TRIGGER-OUTSIDE-PI's producer rule: dedup/retention has one owner).
	let queue = null;
	let enqueue = queueFn ?? null;
	if (enqueue === null) {
		queue = makeQueueFn(parseConnection(cfg.valkeyUrl));
		// Issue #932: a request the window drops against an ended job gets a notice the worker answers on the issue.
		enqueue = (job) => enqueueGitHubJob(queue, job, { noticeOnDrop: true, now });
	}
	// Issue #1126: a removed date or job label wakes the item's dated holds, through the same queue as the jobs.
	const enqueueWake = wakeFn ?? (queue ? (wake) => enqueueDeferredStartWake(queue, "github", wake) : async () => {});

	const closeOwned = async () => {
		if (queue) await queue.close();
		if (ownRedis) await redisClient.quit();
	};

	// The heartbeat's writer (issue #970), on the poller's own client, under the name a worker on this host takes. A name
	// the worker would refuse publishes nothing and says so once: it never stops the poller, which needs no name to poll.
	let pollerName = null;
	try {
		pollerName = workerName(env);
	} catch {
		// makePollerBeat logs poller_status_unavailable for the missing name.
	}
	const pollerStatus = makePollerStatusFn({ client: redisClient, name: pollerName, version: RECEIVER_VERSION, reads: RECEIVER_READS, now, log: (event, fields) => out({ event, ...fields }) });
	// Issue #1136 (`INT-JOB-LIFECYCLE-FEED`): the poller's lines of the job lifecycle feed, in this host's logs folder under
	// the name a worker here takes, the receiver's own writer with the `poller` word.
	const realFeed = queueFn === undefined || queueFn === null;
	const feed = lifecycleFeed ?? (realFeed ? makeLifecycleFeed({ logsDir: logsDirPath(env), writer: "poller", host: pollerName, enabled: feedOn, now, log: (event, fields) => out({ event, ...fields }) }) : null);
	// The feed's day files on PI_LOG_RETENTION_DAYS (read leniently, as the receiver reads it), at the start and then daily,
	// so a host that runs this poller with no receiver and no worker still prunes them. The reaper never throws; its timer
	// is unref'd and cleared once the loop below ends.
	const reapFeed = reapLifecycleFeed ?? (realFeed ? makeLifecycleFeedReaper({ logsDir: logsDirPath(env), retentionDays: lifecycleRetentionDays(env, { log: (event, fields) => out({ event, ...fields }) }), now, log: (event, fields) => out({ event, ...fields }) }) : null);
	let reapTimer = null;
	if (reapFeed !== null) {
		void Promise.resolve().then(() => reapFeed()).catch(() => {});
		reapTimer = setInterval(() => void Promise.resolve().then(() => reapFeed()).catch(() => {}), LIFECYCLE_REAP_EVERY_MS);
		reapTimer.unref?.();
	}

	const admitLocal = makeLocalEventAdmission({ client: () => redisClient, store: localEventStore, log: out });
	const ctx = { cfg, selfId, fetchFn, redis: redisClient, enqueue, enqueueWake, admitLocal, out, now, random, resolveCloserAuthority, followTriggers: triggersFollower.follow, feed };

	// The repo set: explicit POLL_REPOS, or the App installation's list (cfg.repos === null only when
	// the source is app -- poller-config enforces it). An empty discovery is a config error, not an
	// idle loop: a poller watching nothing must refuse to start, not report healthy cycles forever.
	let repos = cfg.repos;
	if (repos === null) {
		try {
			repos = await discoverRepos(ctx, makeApi(ctx, await mintToken(), emptyStats()));
		} catch (err) {
			await closeOwned();
			throw err;
		}
		if (repos.length === 0) {
			await closeOwned();
			throw configError(
				"the App installation grants no repositories -- install the GitHub App on the repos to poll, or set POLL_REPOS=owner/name[,owner/name...] explicitly",
			);
		}
		out({ event: "poll_repos_discovered", repos: repos.length });
	}

	out({ event: "poller_started", repos: repos.length, intervalSeconds: cfg.intervalSeconds, valkey: cfg.valkeyUrl, discovery: cfg.repos === null });
	// One beat (issue #970): `ttlMs` is how long the record outlives it, `nextAt` when the next cycle starts (null inside a
	// cycle). The rest is read at each beat: the repo count and what the follower runs on, as digests.
	let beatAt = now();
	const beat = (ttlMs, nextAt) => {
		beatAt = now();
		return pollerStatus.beat({ ttlMs, nextAt, intervalSeconds: cfg.intervalSeconds, repos: repos.length, ...followerFacts(triggersFollower.state) });
	};
	// Inside a cycle, once POLLER_CYCLE_BEAT_MS has passed since the last beat by the injected clock: between two
	// repositories and before each GitHub request (`makeApi`'s `get`, through `ctx`), so neither a cycle of many repositories
	// on a slow API (130 at a second a request took six and a half minutes) nor one repository's long request loop (50 open
	// pull requests' reviews at six seconds each took five) outlives the grace of the last beat and reads as no poller
	// while it polls. Gated by the clock, so a fast cycle writes nothing more, and still no timer.
	const beatWithin = () => (now() - beatAt >= POLLER_CYCLE_BEAT_MS ? beat(POLLER_GRACE_MS, null) : undefined);
	ctx.beatWithin = beatWithin;
	await beat(POLLER_GRACE_MS, null);

	// The catch-up horizon (issue #880; the header's "A POLLER STARTED AGAIN"). Every repo starts in `unchecked` and
	// is checked JUST BEFORE this process first polls it, not at boot: a first cycle whose token mint fails for hours,
	// or a rate limit that holds a repo back, would otherwise let it be polled later from cursors much older than the
	// age the boot read. A repo the installation lists again and every repo after a late wake (below) go back in. A
	// check Valkey answers with an error keeps its repo out of the cycle, loudly, and is tried again before each cycle
	// would poll it: polling it would resume from cursors nobody dated, the replay the check exists to refuse. Those
	// failed cycles count toward the repo's age when the check does run, the safe direction. At the cap nothing is
	// ever checked, so nothing is read.
	const horizonMinutes = Math.min(cfg.catchUpMinutes, CATCH_UP_CAP_MINUTES);
	const checking = horizonMinutes < CATCH_UP_CAP_MINUTES;
	const unchecked = new Set(checking ? repos : []);
	const checkBeforePoll = async (repo) => {
		try {
			await catchUpOrRearm(ctx, repo, horizonMinutes);
			unchecked.delete(repo);
			return true;
		} catch (err) {
			out({ event: "poll_catchup_check_failed", repo, reason: err?.message });
			return false;
		}
	};
	// The end-of-cycle renewal: every listed repo's family to CURSOR_TTL_SECONDS plus the wait before its next poll, so
	// the check can read when that poll was DUE (see touchRepo). One repo's Valkey error is one line, never the loop's.
	const renewFamilies = async (list, delayMs) => {
		const ttl = CURSOR_TTL_SECONDS + Math.ceil(delayMs / 1000);
		for (const repo of list) {
			await beatWithin();
			try {
				await touchRepo(ctx, repo, ttl);
			} catch (err) {
				out({ event: "poll_renew_failed", repo, reason: err?.message });
			}
		}
	};

	let stopped = false;
	let wake;
	const stopWaker = new Promise((resolve) => {
		wake = resolve;
	});
	const stop = () => {
		stopped = true;
		wake();
	};

	const done = (async () => {
		let cycleNo = 0;
		while (!stopped) {
			// Each cycle starts on the file as it is (issue #947), so an edit is taken, or refused and said once, within a
			// cycle even when no event arrives to be judged.
			ctx.followTriggers();
			// And says so (issue #970): a cycle that has not beaten again within the grace is no longer polling.
			await beat(POLLER_GRACE_MS, null);
			const stats = emptyStats();
			const startedAt = now();
			let rateResetMs = null;
			// For the renewal at the end of the cycle: the repos polled through, and the ones whose poll failed.
			const polled = [];
			const failed = new Set();

			// A token-mint failure (network blip, gh relogin) skips the cycle with a log line rather than
			// killing the loop: genuinely bad auth config already hard-failed at the identity boot gate.
			let token = null;
			try {
				token = await mintToken();
			} catch (err) {
				out({ event: "poll_token_failed", reason: err?.message });
			}

			if (token !== null) {
				const api = makeApi(ctx, token, stats);

				// Low-frequency installation-list refresh. A refresh failure KEEPS the current list -- a
				// discovery outage must not stop polling the repos already armed.
				if (cfg.repos === null && cycleNo > 0 && cycleNo % DISCOVERY_EVERY === 0) {
					try {
						const found = await discoverRepos(ctx, api);
						if (found.length > 0) {
							// A repo the installation lists AGAIN may still hold a live family from before it left, and
							// resuming that is the same replay as a restart's: it is checked before its first poll back.
							if (checking) for (const r of found) if (!repos.includes(r)) unchecked.add(r);
							for (const r of unchecked) if (!found.includes(r)) unchecked.delete(r);
							repos = found;
						} else out({ event: "poll_discovery_empty", kept: repos.length });
					} catch (err) {
						if (err instanceof RateLimited) rateResetMs = err.resetMs;
						else out({ event: "poll_discovery_failed", reason: err?.message });
					}
				}

				if (rateResetMs === null) {
					for (const repo of repos) {
						if (stopped) break; // graceful: finish the in-flight repo, not the whole roster
						await beatWithin();
						// Still undated: its line is written and its cursors stay untouched until a check succeeds.
						if (unchecked.has(repo) && !(await checkBeforePoll(repo))) continue;
						try {
							await pollRepo(ctx, api, repo, stats);
							polled.push(repo);
						} catch (err) {
							if (err instanceof RateLimited) {
								// The quota is credential-global, so one repo hitting it means they all would:
								// abort the roster and sleep out the reset instead of burning N more refusals.
								rateResetMs = err.resetMs;
								out({ event: "poll_rate_limited", resetAt: new Date(err.resetMs).toISOString() });
								break;
							}
							// One repo's failure is one repo's failure: log and keep going -- an archived or
							// deleted repo must not stall the live ones. Its cursors simply do not advance, so
							// nothing is lost if it comes back.
							failed.add(repo);
							out({ event: "poll_repo_failed", repo, reason: err?.message });
						}
					}
				}
			}

			cycleNo++;
			// `steered` (issue #646) only when a comment steered a run this cycle, so a cycle line without one is unchanged;
			// `held` (issue #638) by the same rule, when a reply was held for a parking run.
			out({ event: "poll_cycle", repos: repos.length, fetched: stats.fetched, enqueued: stats.enqueued, notModified: stats.notModified, ...(stats.steered > 0 ? { steered: stats.steered } : {}), ...(stats.held > 0 ? { held: stats.held } : {}), ...(stats.localAccepted > 0 ? { localAccepted: stats.localAccepted } : {}), ...(stats.woken > 0 ? { woken: stats.woken } : {}), ms: now() - startedAt });
			if (stopped) {
				// No wait follows a stop, so the families this cycle polled are due at once: a restart reads the
				// stop itself.
				await renewFamilies(polled, 0);
				break;
			}

			// The delay: the configured interval, raised by any x-poll-interval hint seen this cycle, and
			// raised again past the rate-limit reset (plus jitter, so a fleet of pollers does not return
			// in one synchronized stampede).
			let delayMs = Math.max(cfg.intervalSeconds, stats.minDelaySeconds) * 1000;
			if (rateResetMs !== null) delayMs = Math.max(delayMs, rateResetMs - now() + jitterMs(random));
			// Issue #880: renew with the wait just decided, whatever made it (the interval, GitHub's x-poll-interval, a
			// rate-limit reset), so a stop during the wait is never counted as time away. A rate-limited cycle defers
			// every repo it did not fail on, the ones it never reached included, because the reset is when each of them
			// is next due. A failed repo is left to age from its last full poll, and an unchecked one keeps the age of
			// the stop it has not been checked for. A cycle whose token mint failed polled nothing and renews nothing.
			await renewFamilies(rateResetMs === null ? polled : repos.filter((r) => !failed.has(r) && !unchecked.has(r)), delayMs);
			// Issue #970: the beat before the wait outlives the wait, whatever decided it, so a rate-limit sleep of up to an
			// hour is a poller that runs and says when it polls next, never one that went quiet.
			await beat(Math.min(Math.ceil(delayMs) + POLLER_GRACE_MS, POLLER_TTL_MAX_MS), Math.ceil(now() + delayMs));
			// Hold the sleep so the LOSER can be cleared: when stop() wins this race, an uncancelled
			// default timer stays armed for up to a full poll interval after `done` resolves (issue
			// #325) -- masked in production by the signal handler's process.exit(0) below, and real for
			// every caller that stops the poller without exiting. Optional-chained because injected
			// test sleeps are plain promises carrying no cancel; their call count and arguments are
			// untouched, and a rejecting one still propagates through the finally.
			const napAt = now();
			const nap = sleepFn(delayMs);
			try {
				await Promise.race([nap, stopWaker]);
			} finally {
				nap.cancel?.();
			}
			// A host suspend is a stop this process never sees: the wait's timer runs on the monotonic clock, which
			// stands still while the host sleeps, so the wait ends late by the length of the suspend while the wall
			// clock (and Valkey's TTLs) moved on. A wake late by more than the horizon puts every repo back through the
			// check, which then dates each family from Valkey, not from this clock. The floor keeps timer jitter and a
			// slow event loop from re-checking every cycle under a horizon of 0.
			const lateMs = now() - napAt - delayMs;
			if (!stopped && checking && lateMs > Math.max(horizonMinutes * 60_000, LATE_WAKE_FLOOR_MS)) {
				out({ event: "poll_woke_late", lateMinutes: Math.ceil(lateMs / 60_000), horizonMinutes });
				for (const repo of repos) unchecked.add(repo);
			}
		}
		// Both ways out of the loop (a stop during a cycle, or during the wait) pass here: the record goes before the
		// connection it is deleted on closes (issue #970), so a stopped poller reads as none at once, not after its TTL.
		await pollerStatus.remove();
		await closeOwned();
		if (reapTimer !== null) clearInterval(reapTimer);
	})();

	// Signal handlers only on a real run (`signals`, defaulting from the sleep seam) -- start.mjs's
	// rule, same reason: under test injection the fakes are per-test, and a process-wide handler would
	// leak across tests. Its own seam since issue #325, so a test can arm the REAL default sleep
	// without inheriting the handlers.
	if (signals) {
		// `process.on`, kept for the process's life, and a repeat changes nothing (issue #1465): a one-shot listener
		// leaves a later signal-exit counting itself alone, and it then sends the signal again and cuts the stop short
		// (`DES-STOP-HANDLERS-STAY-ARMED`).
		let stopSignal = null;
		const shutdown = async (signal) => {
			if (stopSignal !== null) return;
			stopSignal = signal;
			out({ event: "poller_stopping", signal });
			stop();
			await done;
			process.exit(0);
		};
		process.on("SIGTERM", () => void shutdown("SIGTERM"));
		process.on("SIGINT", () => void shutdown("SIGINT"));
	}

	return { stop, done };
}

/**
 * What the heartbeat says of the triggers file (issue #970), from the follower's `state`: current or kept, why it was
 * not taken, and the 16-hex digests of the text the poller runs on and of the text it refused (null when nothing could
 * be read). Never the texts and never the reason, which names the file's path: `pi-dispatch status` judges its own copy
 * and compares digests. A poller with no recorded running text (none: the boot load's read is its baseline) carries a
 * null digest, which the record refuses, so that beat is not written rather than written with a digest of nothing.
 */
function followerFacts(state) {
	return {
		triggers: state.triggers,
		refusal: state.refusal,
		running: typeof state.runningText === "string" ? triggersDigest(state.runningText) : null,
		rejected: typeof state.rejectedText === "string" ? triggersDigest(state.rejectedText) : null,
		rejectedAt: state.triggers === "kept" ? state.rejectedAt : null,
	};
}

function emptyStats() {
	return { fetched: 0, enqueued: 0, notModified: 0, minDelaySeconds: 0, steered: 0, held: 0 };
}

/** 1-30s of jitter for the post-rate-limit wake, spread by the injected `random`. */
function jitterMs(random) {
	return 1_000 + Math.floor(random() * 29_000);
}

/**
 * The default inter-cycle sleep: a REF'D setTimeout whose promise carries its own `cancel` (issue
 * #325). Ref'd deliberately -- the poller IS its process's main loop and holding the loop through the
 * delay is the point (`DES-RETENTION-SWEEPS-ON-A-TIMER`'s rejected list records the contrast; between
 * cycles this timer is the only thing keeping a pure-poll process alive, cli.mjs's "awaiting done").
 * The defect was never the ref, only survival past stop(): "unref'd is not cleaned up" has a ref'd
 * twin, a cleared-nothing timer that holds the loop for up to a full interval after `done` resolved.
 * A cancelled sleep never resolves, which is safe here because its only awaiter is a race `stopWaker`
 * has already settled, and cancel on an already-fired timer is a no-op, so the winning side's clear
 * costs nothing. EXPORTED for `settleWithin`'s reason (worker/src/start.mjs): the cleared-timer
 * guarantee deserves a deterministic async_hooks pin on the helper, not a census of a full boot.
 */
export function cancellableSleep(ms) {
	let timer;
	const p = new Promise((resolve) => {
		timer = setTimeout(resolve, ms);
	});
	p.cancel = () => clearTimeout(timer);
	return p;
}

/** The redis key family for one repo -- see the schema table in the module header. */
function keyNames(repo) {
	const p = `poll:${repo}`;
	return {
		events: `${p}:cursor:events`,
		comments: `${p}:cursor:comments`,
		prsArmed: `${p}:cursor:prs`,
		prs: `${p}:prs`,
		etagEvents: `${p}:etag:events`,
		etagComments: `${p}:etag:comments`,
		etagPulls: `${p}:etag:pulls`,
		reviews: `${p}:cursor:reviews`,
		etagReviews: `${p}:etag:reviews`,
	};
}

async function setWithTtl(ctx, key, value) {
	await ctx.redis.set(key, value, "EX", CURSOR_TTL_SECONDS);
}

/** The whole family as one list: what touchRepo refreshes as a unit is, by construction, what a re-arm deletes. */
function familyKeys(repo) {
	return Object.values(keyNames(repo));
}

/**
 * Refresh the whole key family together -- coherence over per-key precision (see module header). `ttl` is
 * CURSOR_TTL_SECONDS plus the wait before the repo's next poll (issue #880), so what a family has left says when that
 * poll was due: CURSOR_TTL_SECONDS minus it is how long the poll is overdue, and below zero inside the wait. An EXPIRE
 * on a missing key is a no-op, so a renewal never makes a key, and never a partial family.
 */
async function touchRepo(ctx, repo, ttl) {
	for (const key of familyKeys(repo)) {
		await ctx.redis.expire(key, ttl);
	}
}

/**
 * The catch-up check for one repo, run just before this process first polls it (issue #880; the header's "A POLLER
 * STARTED AGAIN").
 *
 * The clock is the events cursor's TTL. At the end of each cycle the family is renewed to CURSOR_TTL_SECONDS plus the
 * wait before the repo's next poll (touchRepo), so CURSOR_TTL_SECONDS minus what is left is how long that poll is
 * OVERDUE: a planned wait (the interval, GitHub's x-poll-interval, a rate-limit reset) never counts as time away, and a
 * restart inside it reads below zero, clamped. The first version counted from the last poll, so a stop one minute
 * into an hour's interval read as 61 minutes and dropped a label applied in that hour, with no webhook anywhere. A
 * mid-cycle write renews the events cursor to CURSOR_TTL_SECONDS ("due now"), which is right for a crash just after
 * it. Rejected: a "last polled" or "next due" key of its own, one more key for the family to keep coherent and absent
 * from every family an older release wrote. Those families, renewed to CURSOR_TTL_SECONDS alone, read their last
 * planned wait as time away, once (a minute at the default interval); a family written under a different TTL (a
 * release that moves the job retention) is mis-dated by the difference, once.
 *
 * TTL -2 (no events cursor) or -1 (one with no expiry, which nothing here writes) leaves the age unknown, and an
 * unknown age is treated as an old one: whatever is left of the family is deleted, because a comments cursor or a
 * PR snapshot with no events cursor beside it is the partial family the header warns about, and resuming it would
 * replay a gap nobody can measure. On a first boot nothing is there, DEL removes nothing and no line is written;
 * the feeds' own `poll_armed` lines say it.
 *
 * Past the horizon the WHOLE family goes in ONE DEL, which Valkey runs atomically, so no half-deleted family is ever
 * read (the armed marker without the sha hash would read every open PR as opened). The ETags go with it: keeping
 * them saves one full body per endpoint on the arming cycle, which never sends a validator anyway, and would leave
 * a mix of state no branch was written for (the comments validator answered a `since=` query that no longer
 * exists). The `close-gate:<delivery>` counters stay: they count attempts on events the re-armed cursor is already
 * past, so nothing reads them again, and their own one-day TTL removes them. A residual, named because there is no
 * cheap guard: two pollers on one Valkey polling one repo (not a documented setup) can race, one's DEL landing
 * between the other's read of the armed marker and of the snapshot, which then reads every open PR as opened.
 *
 * `stoppedMinutes` is rounded UP, so a re-arm always logs more minutes than the horizon it passed. Throws on a Valkey
 * error reply, for the caller to keep the repo out of the cycle until a check succeeds.
 */
async function catchUpOrRearm(ctx, repo, horizonMinutes) {
	const ttl = await ctx.redis.ttl(keyNames(repo).events);
	const stoppedSeconds = Number.isInteger(ttl) && ttl >= 0 ? Math.max(0, CURSOR_TTL_SECONDS - ttl) : null;
	const stoppedMinutes = stoppedSeconds === null ? null : Math.ceil(stoppedSeconds / 60);
	// 0 is "never catch up", not "catch up on a gap of 0 seconds": a restart inside the same second re-arms too.
	if (stoppedSeconds !== null && horizonMinutes > 0 && stoppedSeconds <= horizonMinutes * 60) {
		ctx.out({ event: "poll_resumed", repo, stoppedMinutes, horizonMinutes });
		return;
	}
	const removed = await ctx.redis.del(...familyKeys(repo));
	if (removed > 0) ctx.out({ event: "poll_rearmed", repo, stoppedMinutes, horizonMinutes });
}

/** Second-precision ISO (GitHub's own timestamp shape), so cursor comparisons never mix precisions. */
function isoSeconds(ms) {
	return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/**
 * A per-cycle GitHub API view: one token, one stats object, ETag discipline in one place.
 *
 * `get(path, etagKey, revalidate)`: when `etagKey` is set the stored validator is sent as
 * If-None-Match and a 200 returns `commitEtag`, called only AFTER the feed's admissions and cursor are
 * durable; a 304 is counted and returned as `{ notModified }`. Publishing the validator at fetch time
 * would let a failed admission's next attempt get 304 forever, skipping work before its unchanged cursor.
 * `revalidate: false` (used while ARMING, i.e. no cursor yet) still stages the response's ETag but
 * never sends one -- arming needs the body, and a stray stored validator answering 304 on an unarmed
 * endpoint would leave it unarmed forever.
 *
 * `etagKey` may also be `{ key, field }`, which stores the validator in a HASH field instead. That form
 * exists for the per-PR reviews endpoint (issue #66): one validator per open PR would otherwise mean an
 * unbounded key family that `touchRepo` cannot enumerate, and the whole TTL argument in the header rests
 * on the family being refreshable as a unit. The conditional-GET discipline stays in this one place.
 *
 * An exhausted quota (403/429 with x-ratelimit-remaining: 0) throws RateLimited for the cycle loop
 * to sleep out; any other non-2xx throws a plain error for per-repo isolation to log.
 */
function makeApi(ctx, token, stats) {
	return {
		async get(path, etagKey = null, revalidate = true) {
			// The heartbeat's in-cycle beat (issue #970), clock-gated to once a minute; absent while the boot discovers repos.
			await ctx.beatWithin?.();
			const headers = {
				accept: "application/vnd.github+json",
				"user-agent": "pi-dispatch-poller",
				"x-github-api-version": "2022-11-28",
				authorization: `Bearer ${token}`,
			};
			if (etagKey && revalidate) {
				const etag = etagKey.field === undefined ? await ctx.redis.get(etagKey) : await ctx.redis.hget(etagKey.key, etagKey.field);
				if (etag) headers["if-none-match"] = etag;
			}
			const res = await ctx.fetchFn(`${API_URL}${path}`, { headers });

			const pollHint = Number(res.headers?.get?.("x-poll-interval"));
			if (Number.isFinite(pollHint) && pollHint > stats.minDelaySeconds) stats.minDelaySeconds = pollHint;

			if (res.status === 304) {
				stats.notModified += 1;
				return { notModified: true };
			}
			if ((res.status === 403 || res.status === 429) && res.headers?.get?.("x-ratelimit-remaining") === "0") {
				const reset = Number(res.headers.get("x-ratelimit-reset"));
				throw new RateLimited(Number.isFinite(reset) && reset > 0 ? reset * 1000 : ctx.now() + 60_000);
			}
			if (!res.ok) {
				throw new Error(`GET ${path} -> HTTP ${res.status}`);
			}
			const tag = etagKey && res.headers?.get?.("etag");
			const commitEtag = async () => {
				if (tag && etagKey.field === undefined) {
					await ctx.redis.set(etagKey, tag, "EX", CURSOR_TTL_SECONDS);
				} else if (tag) {
					await ctx.redis.hset(etagKey.key, etagKey.field, tag);
					await ctx.redis.expire(etagKey.key, CURSOR_TTL_SECONDS);
				}
			};
			stats.fetched += 1;
			return { json: await res.json(), commitEtag };
		},
	};
}

/**
 * List the App installation's repositories (paginated). Archived repos are not filtered here: an
 * archived repo simply produces nothing, and per-repo error isolation covers any oddity -- fewer
 * special cases beats a slightly shorter roster.
 */
async function discoverRepos(ctx, api) {
	const names = [];
	for (let page = 1; page <= 10; page++) {
		const r = await api.get(`/installation/repositories?per_page=100&page=${page}`);
		const batch = Array.isArray(r.json?.repositories) ? r.json.repositories : [];
		for (const item of batch) {
			if (typeof item?.full_name === "string" && item.full_name !== "") names.push(item.full_name);
		}
		if (batch.length < 100) break;
	}
	return names;
}

/**
 * One repo, one cycle: the three endpoints. The TTL touch that ages the key family as a unit is the cycle's, at its
 * end (issue #880: startPoller's renewFamilies), because only then is the wait before the next poll known.
 */
async function pollRepo(ctx, api, repo, stats) {
	await pollLabelEvents(ctx, api, repo, stats);
	await pollComments(ctx, api, repo, stats);
	await pollPulls(ctx, api, repo, stats);
}

/**
 * The label feed: /issues/events, cursor = last processed event id (numeric and monotonic, which is
 * what makes per-event cursor advancement safe here -- each processed event's own id IS the resume
 * point, so a mid-list failure retries exactly the unprocessed tail and nothing twice).
 */
async function pollLabelEvents(ctx, api, repo, stats) {
	const k = keyNames(repo);
	const cursorRaw = await ctx.redis.get(k.events);
	const armed = cursorRaw !== null;

	const first = await api.get(`/repos/${repo}/issues/events?per_page=100`, k.etagEvents, armed);
	if (first.notModified) return;
	const pageOne = Array.isArray(first.json) ? first.json : [];

	if (!armed) {
		// ARM WITHOUT REPLAY: record the newest id and enqueue nothing -- the backlog's labels were
		// approvals for a different moment (module header). An empty repo arms at 0.
		const maxId = pageOne.reduce((m, e) => (typeof e?.id === "number" && e.id > m ? e.id : m), 0);
		await setWithTtl(ctx, k.events, String(maxId));
		await first.commitEtag();
		ctx.out({ event: "poll_armed", repo, endpoint: "events", cursor: maxId });
		return;
	}

	const cursor = Number(cursorRaw);
	// The endpoint is newest-first with no `since`, so page deeper only while the OLDEST fetched entry
	// is still newer than the cursor. Beyond the page bound the remainder is skipped -- said out loud,
	// because a silent gap here would be labels that never fire.
	let events = pageOne;
	let page = 2;
	while (events.length > 0 && lastId(events) > cursor && page <= MAX_EVENT_PAGES) {
		const more = await api.get(`/repos/${repo}/issues/events?per_page=100&page=${page}`);
		const batch = Array.isArray(more.json) ? more.json : [];
		if (batch.length === 0) break;
		events = events.concat(batch);
		page++;
	}
	if (events.length > 0 && lastId(events) > cursor && page > MAX_EVENT_PAGES) {
		ctx.out({ event: "poll_events_gap", repo, cursor });
	}

	const fresh = events
		.filter((e) => typeof e?.id === "number" && e.id > cursor)
		.sort((a, b) => a.id - b.id); // oldest first: process in the order the webhooks would have fired
	// Issue #1126: each label entry routes on the labels at ITS moment, as the webhook for it would have carried them.
	const labelsAt = labelsAtEachEntry(fresh);
	for (const ev of fresh) {
		// Before the close guard reads the rules (issue #947): a cycle can start before an edit while its fetch returns an
		// event made after it, so a close rule added meanwhile must decide whether this `closed` entry is consumed.
		ctx.followTriggers();
		if (ev.event === "labeled" && ev.issue) {
			await handleLabeledEvent(ctx, api, repo, atItsMoment(ev, labelsAt), stats);
		} else if (ev.event === "unlabeled" && ev.issue) {
			// Issue #1126: a label taken off may cancel a dated hold. Before this, `unlabeled` entries took the do-nothing
			// path below; the gate still drops every removal that is neither a date label nor a rule's job label.
			await handleUnlabeledEvent(ctx, repo, atItsMoment(ev, labelsAt), stats);
		} else if (ev.event === "closed" && ev.issue && (hasCloseTriggers(ctx.cfg?.triggers?.github) || hasLocalCloseListeners(ctx.cfg?.triggers?.github))) {
			// The coarse hasCloseTriggers guard IS the byte-identity switch (issue #231): with no close
			// rule armed, a `closed` entry takes the same do-nothing path every unhandled event always
			// has -- no PR fetch, no permission traffic, a cycle indistinguishable from a pre-#231 run.
			// An entry with no `issue` field is malformed and skipped the same way, never thrown on.
			try {
				await handleClosedEvent(ctx, api, repo, ev, stats);
			} catch (err) {
				// The scoped catch that keeps a close-gate spell from starving the WHOLE repo: a throw
				// here (an indeterminate closer lookup below its bound, a PR fetch blip) must hold THIS
				// feed's cursor before the failed event -- a monotone cursor cannot skip one entry and
				// come back -- but the comment and pull feeds have their OWN cursors and their own real
				// work, so ending only the events feed for this cycle lets pollRepo continue to them.
				// RateLimited still propagates: the quota is credential-global and pollRepo's caller
				// sleeps the whole roster out, which no per-feed catch may swallow.
				if (err instanceof RateLimited) throw err;
				ctx.out({ event: "poll_close_gate_retry", repo, delivery: `poll-e${ev.id}`, reason: err?.message });
				return;
			}
		}
		// Advance ONLY after the event is handled: an enqueue/fetch failure above leaves the cursor on
		// the last success, so the retry next cycle resumes at the exact failed event. Unmatched and
		// unarmed closes advance past here exactly like every unhandled event always has.
		await setWithTtl(ctx, k.events, String(ev.id));
	}
	await first.commitEtag();
}

function lastId(events) {
	const id = events[events.length - 1]?.id;
	return typeof id === "number" ? id : Number.MAX_SAFE_INTEGER; // malformed tail: stop paging, keep what we have
}

/**
 * One `labeled` event -> the webhook payload it corresponds to -> the unchanged gate.
 *
 * The issue-vs-PR split mirrors the webhook exactly: the events feed hands us the ISSUE view, whose
 * `pull_request` field is the same presence marker parseSubset reads on an issue_comment. An issue
 * routes as `issues labeled` with the issue object as-is. A PR must route as `pull_request labeled`,
 * and the issue view lacks what that path gates on (author_association, the PR's own labels,
 * head/base), so the PR object is fetched once per event -- the price of field-for-field parity with
 * the webhook subset, paid only on NEW labeled events.
 */
async function handleLabeledEvent(ctx, api, repo, ev, stats) {
	const deliveryId = `poll-e${ev.id}`;
	if (ev.issue.pull_request != null) {
		const pr = (await api.get(`/repos/${repo}/pulls/${ev.issue.number}`)).json;
		// Issue #1126: the pull request as it is now, with the labels it had at this entry's moment.
		const atMoment = pr !== null && typeof pr === "object" && Array.isArray(ev.issue.labels) ? { ...pr, labels: ev.issue.labels } : pr;
		const payload = { action: "labeled", sender: { id: ev.actor?.id, type: ev.actor?.type }, pull_request: atMoment, ...labelOf(ev), repository: { full_name: repo } };
		await gate(ctx, "pull_request", payload, deliveryId, stats);
	} else {
		const payload = { action: "labeled", sender: { id: ev.actor?.id, type: ev.actor?.type }, issue: ev.issue, ...labelOf(ev), repository: { full_name: repo } };
		await gate(ctx, "issues", payload, deliveryId, stats);
	}
}

/**
 * Each `labeled` and `unlabeled` entry's labels at ITS moment (issue #1126), by entry id, for the items that carry or
 * change a date label: what the webhook for each entry would have carried. The feed gives every entry the item's labels
 * as they are NOW, so one cycle that saw a date label added, the job label added and the date label taken off again
 * shows the job label's entry beside no date label, and it would build an undated job that runs now. So, for such an
 * item, start from the labels as now (its newest entry carries them) and walk the cycle's entries newest first: an
 * entry's labels are the set after it, and undoing it (taking out a label it added, putting back one it removed) gives
 * the set before it. Each entry then routes as its webhook would have: the job label beside the date label it had then
 * queues a dated job, and the later removal wakes and cancels it.
 *
 * Only those items. An item whose cycle adds or removes no date label, and whose labels now carry none, is left out
 * and routes on the labels as now, exactly as before dated requests existed: a job label added and taken off again
 * inside one cycle starts nothing, and nor does one gone by the fetch with no removal listed (the feed lagging, or a
 * label deleted from the repository). Within a walked item, too, a label absent now with no removal in the cycle
 * counts as absent; a date label in that state is answered by the gate's stale-date drop, a wake and no job. Entries
 * of other kinds read no labels and are not given any.
 */
export function labelsAtEachEntry(fresh) {
	const byItem = new Map();
	for (const e of fresh) {
		if ((e?.event !== "labeled" && e?.event !== "unlabeled") || !Number.isInteger(e?.issue?.number)) continue;
		const list = byItem.get(e.issue.number) ?? [];
		list.push(e);
		byItem.set(e.issue.number, list);
	}
	const at = new Map();
	for (const entries of byItem.values()) {
		const now = entries[entries.length - 1].issue.labels;
		const state = new Map();
		for (const label of Array.isArray(now) ? now : []) {
			const name = typeof label === "string" ? label : label?.name;
			if (typeof name === "string") state.set(name, label);
		}
		if (![...state.keys()].some(isDateLabel) && !entries.some((e) => isDateLabel(e.label?.name))) continue;
		for (let i = entries.length - 1; i >= 0; i--) {
			const e = entries[i];
			const name = e.label?.name;
			at.set(e.id, [...state.values()]);
			if (typeof name !== "string") continue;
			if (e.event === "labeled") state.delete(name);
			else if (!state.has(name)) state.set(name, { name });
		}
	}
	return at;
}

/** The entry with its item's labels as they were at its moment (`labelsAtEachEntry`), or as it came. */
function atItsMoment(ev, labelsAt) {
	const labels = labelsAt.get(ev.id);
	return labels === undefined ? ev : { ...ev, issue: { ...ev.issue, labels } };
}

/**
 * The event's label as the webhook carries it (issue #1126): its name only, and only when the entry names one. The
 * item's labels in this feed are as they are NOW, so the gate needs the label the event was about to tell a date label
 * that was added and taken off again before this cycle from one that is still there.
 */
function labelOf(ev) {
	return typeof ev?.label?.name === "string" ? { label: { name: ev.label.name } } : {};
}

/**
 * One `unlabeled` event -> the webhook payload it corresponds to -> the unchanged gate (issue #1126). No pull request
 * fetch, unlike the labeled twin: a removal never builds a job, and the wake it may produce needs only the number.
 */
async function handleUnlabeledEvent(ctx, repo, ev, stats) {
	const deliveryId = `poll-e${ev.id}`;
	const isPr = ev.issue.pull_request != null;
	const payload = { action: "unlabeled", sender: { id: ev.actor?.id, type: ev.actor?.type }, ...(isPr ? { pull_request: { number: ev.issue.number, labels: ev.issue.labels } } : { issue: ev.issue }), ...labelOf(ev), repository: { full_name: repo } };
	await gate(ctx, isPr ? "pull_request" : "issues", payload, deliveryId, stats);
}

/**
 * One `closed` event -> the webhook payload it corresponds to -> the unchanged gate (issue #231).
 * handleLabeledEvent's twin, split on the same discriminator: the events feed hands us the ISSUE
 * view, and `issue.pull_request` marks a PR. An issue routes as `issues closed` with the issue object
 * as-is; a PR must route as `pull_request closed`, and the issue view lacks the PR fields the job's
 * target carries (title/body/head/base as the webhook subset shapes them), so the PR object is
 * fetched once per event -- field-for-field parity again, paid only on NEW closed events under an
 * ARMED close rule (the caller's hasCloseTriggers guard). A MERGED PR emits `closed` in this feed
 * too, exactly as the webhook's `closed` action covers merged -- which is what lets a prClose
 * trigger release post-merge work over polling.
 *
 * A failing PR fetch rides the labeled twin's own retry discipline: the throw holds the events
 * cursor and retries next cycle (scoped to this feed since #231). Unbounded on purpose -- unlike an
 * indeterminate LOOKUP, a fetch failure here has no counter, because the one input that could make
 * it permanent (a deleted PR) is a GitHub-support-only operation the labeled path has carried
 * unbounded since it shipped, and a bound would spend its complexity on a case nobody can produce.
 *
 * `sender` carries the closer's LOGIN as well as the id, alone among this module's synthesized
 * payloads: the collaborator-permission lookup is by username because that is the only key GitHub's
 * endpoint takes. Same justification and same obligation as the webhook subset's `sender.login`
 * (parseSubset): it exists to have been asked about, it is never logged, and the job literal keeps
 * `trigger.sender` at `{ id }` alone.
 */
async function handleClosedEvent(ctx, api, repo, ev, stats) {
	const deliveryId = `poll-e${ev.id}`;
	const sender = { id: ev.actor?.id, login: ev.actor?.login, type: ev.actor?.type };
	if (ev.issue.pull_request != null) {
		const pr = (await api.get(`/repos/${repo}/pulls/${ev.issue.number}`)).json;
		const payload = { action: "closed", sender, pull_request: pr, repository: { full_name: repo } };
		await gate(ctx, "pull_request", payload, deliveryId, stats);
	} else {
		const payload = { action: "closed", sender, issue: ev.issue, repository: { full_name: repo } };
		await gate(ctx, "issues", payload, deliveryId, stats);
	}
}

/**
 * The comment feed: /issues/comments?since=<cursor>, cursor = newest processed updated_at.
 *
 * `since` selects by UPDATE time, but the webhook path only ever consumes `issue_comment created` --
 * so a returned comment counts as NEW exactly when its created_at is later than the cycle-start
 * cursor; an edit of an older comment is skipped, as the webhook filter would have skipped the
 * `edited` action. The strict compare leaves a sub-second race (a comment created in the same second
 * as the cursor, after the fetch) which the NEXT cycle's inclusive `since` cannot re-distinguish; the
 * alternative (>=) would re-enqueue the boundary comment every idle cycle forever, leaning on jobId
 * dedup to absorb the noise. One-second blindness loses to permanent noise.
 *
 * The cursor is persisted once, AFTER the list: comment timestamps are not identities, so a per-item
 * cursor could strand a same-second neighbor on a crash. A mid-list failure therefore retries the
 * whole batch next cycle, and `gh-poll-c<id>` jobId dedup absorbs the overlap.
 */
async function pollComments(ctx, api, repo, stats) {
	const k = keyNames(repo);
	const cursor = await ctx.redis.get(k.comments);
	if (cursor === null) {
		// ARM WITHOUT REPLAY, and without even a fetch: "everything before now is history" needs no body.
		await setWithTtl(ctx, k.comments, isoSeconds(ctx.now()));
		ctx.out({ event: "poll_armed", repo, endpoint: "comments" });
		return;
	}

	const r = await api.get(
		`/repos/${repo}/issues/comments?sort=updated&direction=asc&since=${encodeURIComponent(cursor)}&per_page=100`,
		k.etagComments,
	);
	if (r.notModified) return;
	const comments = Array.isArray(r.json) ? r.json : [];

	let advanced = cursor;
	for (const c of comments) {
		if (typeof c?.id === "number" && typeof c?.created_at === "string" && c.created_at > cursor) {
			await handleComment(ctx, api, repo, c, stats);
		}
		if (typeof c?.updated_at === "string" && c.updated_at > advanced) advanced = c.updated_at;
	}
	if (advanced !== cursor) await setWithTtl(ctx, k.comments, advanced);
	await r.commitEtag();
	// A backlog deeper than one page self-heals: the cursor advanced to this page's newest update, so
	// the next cycle's `since` picks up the remainder -- no pagination loop to bound here.
}

/**
 * One new comment -> the `issue_comment created` payload -> the unchanged gate. The comment object
 * names its issue only by URL, so the issue is fetched once per NEW comment (rare and cheap) to fill
 * the subset's issue fields -- number, title, body, and the pull_request marker that makes a PR
 * conversation comment route as a pull_request target, exactly as the webhook payload's issue does.
 */
async function handleComment(ctx, api, repo, c, stats) {
	const number = issueNumberOf(c.issue_url);
	if (number === null) return;
	const issue = (await api.get(`/repos/${repo}/issues/${number}`)).json;
	const payload = {
		action: "created",
		sender: { id: c.user?.id, type: c.user?.type },
		issue,
		comment: { body: c.body, author_association: c.author_association },
		repository: { full_name: repo },
	};
	await gate(ctx, "issue_comment", payload, `poll-c${c.id}`, stats);
}

/** `.../repos/o/r/issues/17` -> 17, or null when the URL does not end in an issue number. */
function issueNumberOf(issueUrl) {
	const m = /\/issues\/(\d+)$/.exec(String(issueUrl ?? ""));
	return m ? Number(m[1]) : null;
}

/**
 * The PR feed: the full open list, diffed against the per-PR head-sha snapshot (see module header
 * for the opened/synchronize/reopened derivation and its stated approximations). One more is worth
 * naming here: the list has no "who did this", so `sender` is the PR AUTHOR -- exact for `opened`,
 * an approximation for `synchronize`/`reopened` where the webhook names the pusher/reopener. The
 * bot-loop guard consequence is the safe direction for the common case: the harness's own PRs carry
 * its own user id and stay self-filtered on every action.
 */
async function pollPulls(ctx, api, repo, stats) {
	const k = keyNames(repo);
	const armed = (await ctx.redis.get(k.prsArmed)) !== null;

	const first = await api.get(`/repos/${repo}/pulls?state=open&sort=updated&direction=asc&per_page=100`, k.etagPulls, armed);
	if (first.notModified) {
		// Reviews still sweep on this path, and that is deliberate rather than defensive. Whether submitting
		// a review perturbs the open-PR LIST is GitHub's business, not a property this project should bet
		// correctness on: if it does not, an unswept 304 cycle would mean review triggers that fire only when
		// something else happens to touch the PR. `null` tells pollReviews to take its sweep set from the
		// snapshot hash instead of a list it does not have.
		await pollReviews(ctx, api, repo, null, stats);
		return;
	}
	let open = Array.isArray(first.json) ? first.json : [];
	let batch = open;
	let page = 2;
	while (batch.length === 100 && page <= MAX_PR_PAGES) {
		const more = await api.get(`/repos/${repo}/pulls?state=open&sort=updated&direction=asc&per_page=100&page=${page}`);
		batch = Array.isArray(more.json) ? more.json : [];
		open = open.concat(batch);
		page++;
	}

	if (!armed) {
		// ARM WITHOUT REPLAY: snapshot the open set so the next cycle diffs against reality. The hash is
		// written before the armed marker, so a crash between the two re-arms cleanly (marker-without-
		// hash is the dangerous order -- it would read every open PR as newly opened).
		for (const pr of open) {
			if (pr?.number != null) await ctx.redis.hset(k.prs, String(pr.number), pr.head?.sha ?? "");
		}
		await ctx.redis.expire(k.prs, CURSOR_TTL_SECONDS);
		await setWithTtl(ctx, k.prsArmed, isoSeconds(ctx.now()));
		await first.commitEtag();
		ctx.out({ event: "poll_armed", repo, endpoint: "pulls", open: open.length });
		// Reviews arm on this cycle too. Returning without them would leave the reviews cursor unset for a
		// whole extra cycle, and the first cycle that DID arm it would silently swallow every review
		// submitted in between -- arming twice against one snapshot, losing the window between the two.
		await pollReviews(ctx, api, repo, open, stats);
		return;
	}

	const known = await ctx.redis.hgetall(k.prs);
	const seen = new Set();
	for (const pr of open) {
		if (pr?.number == null) continue;
		const field = String(pr.number);
		seen.add(field);
		const sha = pr.head?.sha ?? "";
		const prev = known[field];
		let action = null;
		if (prev === undefined) action = "opened";
		else if (prev === CLOSED_MARKER) action = "reopened";
		else if (prev !== sha) action = "synchronize";
		if (action === null) continue;

		const payload = { action, sender: { id: pr.user?.id, type: pr.user?.type }, pull_request: pr, repository: { full_name: repo } };
		await gate(ctx, "pull_request", payload, `poll-pr${pr.number}-${sha.slice(0, 7)}`, stats);
		// Snapshot after the gate, so a failed enqueue retries this PR next cycle at the same sha.
		await ctx.redis.hset(k.prs, field, sha);
	}
	// A known PR absent from the full open list left it (closed one way or another); mark it so a
	// later reappearance reads as `reopened` rather than as brand new.
	for (const field of Object.keys(known)) {
		if (!seen.has(field) && known[field] !== CLOSED_MARKER) {
			await ctx.redis.hset(k.prs, field, CLOSED_MARKER);
		}
	}
	await first.commitEtag();

	// Reviews ride the SAME open-PR list this function already paid for -- one /pulls response feeds both
	// sources, which is the whole reason this call lives here rather than in its own pollRepo step.
	await pollReviews(ctx, api, repo, open, stats);
}

/**
 * The review feed (issue #66): GET /repos/{o}/{r}/pulls/{n}/reviews per OPEN pr, cursor = last processed
 * review id.
 *
 * Review ids are numeric and monotonic, but this sweep reads MANY endpoints (one per open PR) whose ids
 * interleave, so the cursor is persisted ONCE at the end -- the comments-feed discipline, not the label
 * feed's per-item one. Advancing per review would be actively wrong here: PR #1's review 200 followed by
 * PR #2's review 150 would leave the cursor at 150 and re-enqueue 200 next cycle, or (writing the running
 * max) would strand 150 forever if the sweep died between the two. Persisting once means a mid-sweep
 * failure retries the WHOLE sweep, and the reviews already enqueued dedup on their `gh-poll-rv<id>`
 * jobIds -- the same idempotence the replica fanout in `gate` leans on.
 *
 * COST is why the per-PR ETag exists. Without it a 50-open-PR repo spends 50 requests a cycle forever;
 * with it the idle steady state is 50 * 304, which GitHub does not charge against the rate limit. The
 * validators live in one hash (see keyNames) so the key family stays enumerable for touchRepo.
 *
 * A review on a CLOSED pr is never seen: the open list bounds the sweep. Local reconciliation commands
 * inherit that polling limitation; the separate close feed can wake one when the PR closes.
 */
async function pollReviews(ctx, api, repo, open, stats) {
	const k = keyNames(repo);
	const cursorRaw = await ctx.redis.get(k.reviews);
	const armed = cursorRaw !== null;
	const cursor = armed ? Number(cursorRaw) : 0;

	// The sweep set. `open` is the list pollPulls just fetched; `null` means it got a 304 and the snapshot
	// hash is the only record of which PRs are open. Numbers are enough to drive the sweep -- the PR OBJECT
	// is only needed for a PR that turns out to have a new review, and is fetched lazily below, which is
	// the same once-per-new-event fetch handleLabeledEvent and handleComment already do.
	let numbers;
	if (open !== null) {
		numbers = open.filter((pr) => pr?.number != null).map((pr) => pr.number);
	} else {
		const known = await ctx.redis.hgetall(k.prs);
		numbers = Object.entries(known)
			.filter(([, sha]) => sha !== CLOSED_MARKER)
			.map(([field]) => Number(field))
			.filter((n) => Number.isFinite(n))
			.sort((a, b) => a - b);
	}

	// Bounded, and said out loud when it bites: a silent cap reads as coverage.
	if (numbers.length > MAX_REVIEW_PRS) {
		ctx.out({ event: "poll_reviews_gap", repo, open: numbers.length, swept: MAX_REVIEW_PRS });
	}
	const bounded = numbers.slice(0, MAX_REVIEW_PRS);
	const byNumber = new Map((open ?? []).filter((pr) => pr?.number != null).map((pr) => [pr.number, pr]));

	let maxId = cursor;
	const validators = [];
	for (const number of bounded) {
		const field = String(number);
		// While ARMING, `revalidate: false` for the same reason every other source uses it: arming needs
		// the body, and a stored validator answering 304 on an unarmed endpoint would strand it unarmed.
		const res = await api.get(`/repos/${repo}/pulls/${number}/reviews?per_page=100`, { key: k.etagReviews, field }, armed);
		if (res.notModified) continue;
		validators.push(res.commitEtag);
		const reviews = Array.isArray(res.json) ? res.json : [];

		let pr = byNumber.get(number) ?? null;
		for (const review of reviews) {
			if (typeof review?.id !== "number" || review.id <= cursor) continue;
			if (review.id > maxId) maxId = review.id;
			if (!armed) continue; // ARM WITHOUT REPLAY: learn the high-water mark, enqueue nothing.

			// Lazily, and at most once per PR per cycle: only a PR with a genuinely new review costs this.
			if (pr === null) {
				pr = (await api.get(`/repos/${repo}/pulls/${number}`)).json ?? null;
				byNumber.set(number, pr);
			}

			// The webhook's own payload shape, so the SAME parseSubset + filter decide. `sender` is the
			// REVIEWER, which is what keeps the bot-loop guard correct: a review the harness itself posted
			// carries our own id and drops as `self` before any gate runs. `state` arrives upper-case from
			// REST and parseSubset folds it; that fold is what makes this job identical to the webhook twin's.
			const payload = { action: "submitted", sender: { id: review.user?.id, type: review.user?.type }, pull_request: pr, review, repository: { full_name: repo } };
			await gate(ctx, "pull_request_review", payload, `poll-rv${review.id}`, stats);
		}
	}

	// Once, after the whole sweep -- see the header of this function for why per-item would be wrong.
	// Arming ALWAYS writes, even at 0: a repo whose open PRs carry no reviews yet must still become armed,
	// or it stays on the `revalidate: false` path and re-fetches every PR in full, every cycle, forever.
	if (!armed) {
		await setWithTtl(ctx, k.reviews, String(maxId));
		ctx.out({ event: "poll_armed", repo, endpoint: "reviews", cursor: maxId });
	} else if (maxId !== cursor) {
		await setWithTtl(ctx, k.reviews, String(maxId));
	}
	// Review ids interleave across PRs. No validator may acknowledge the sweep before its shared cursor;
	// a later PR's failure or a crash leaves all fetched endpoints available to retry from that cursor.
	for (const commitEtag of validators) await commitEtag();
}

/**
 * The single choke point every synthesized payload passes through, and deliberately the receiver's
 * exact pipeline: parseSubset -> (closer-authority resolution, close deliveries only) -> filter
 * (UNCHANGED, same cfg/selfId) -> replica fanout -> enqueueGitHubJob, with the receiver's own log
 * shapes. Partial replica failure is idempotent for the same reason it is there: the failed cycle
 * re-runs, replicas 1..k-1 dedup on their taken jobIds.
 *
 * The authority step (issue #231) mirrors the webhook arm's placement exactly -- after the subset,
 * before the gate -- and `wantsCloserAuthority` is the same shared derivation, so only a close
 * delivery an armed close rule matches ever costs a lookup: it is false by construction for every
 * other source this module synthesizes (label, comment, PR diff, review), for a self-close, and for
 * a close nothing wants. A DETERMINATE answer rides into filter as the sixth argument, so a
 * stranger's close is the filter's own `closer-not-allowed` drop and the events cursor advances
 * past it -- an unauthorized close never wedges the feed.
 *
 * An INDETERMINATE lookup has no honest verdict, and the webhook arm's answer (a 503, which GitHub
 * never resends, so it waits for a hand redelivery) has no analogue here -- the poller IS its own
 * retry. So: bounded retry, then a loud skip. Below the bound this THROWS, on purpose, into
 * pollLabelEvents' scoped catch: the cycle
 * logs `poll_close_gate_retry`, the events cursor is still sitting BEFORE this event (the caller
 * advances it only after a handler returns), so the next cycle retries exactly this close -- and
 * only the EVENTS feed ends for the cycle, because a monotone cursor cannot skip an entry and come
 * back, while the comment and pull feeds run on their own cursors and must not starve behind a
 * close-gate spell. The attempt counter lives in redis (INCR + its own short TTL), not in memory,
 * so a restart mid-outage cannot reset the bound. AT the bound the close is dropped WITHOUT
 * enqueueing and the cursor advances: one close dropped loudly (`poll_close_gate_gave_up`, with the
 * delivery id an operator can act on) beats later label and close events wedged forever behind a
 * lookup that may never come back -- after ~20 cycles this is an outage, not a blip. A crash
 * between the give-up log and the cursor write re-logs the give-up once on restart (attempt 21):
 * self-limiting, and preferable to advancing before the operator has a line to act on. The counter
 * is not deleted on a determinate answer; its TTL decays it, and the cursor has moved past the
 * delivery id for good.
 */
async function gate(ctx, eventName, payload, deliveryId, stats) {
	// Every source reaches this line, so every event is judged on the file as it is now (issue #947). One follow, before
	// the first read of the rules: nothing else follows while this judgement awaits (the loop is one chain of awaits), so
	// the authority test, the local admission and the filter below all read one version of the file.
	ctx.followTriggers();
	const subset = parseSubset(payload);

	let closerAuthorized;
	if (wantsCloserAuthority(eventName, subset, ctx.cfg?.triggers?.github, ctx.selfId) || localEventsWantCloserAuthority(eventName, subset, ctx.cfg?.triggers?.github, ctx.selfId)) {
		const repo = subset.repository?.full_name;
		const resolved = await ctx.resolveCloserAuthority(repo, subset.sender?.login);
		if (resolved.indeterminate) {
			const counterKey = `poll:${repo}:close-gate:${deliveryId}`;
			const attempts = await ctx.redis.incr(counterKey);
			await ctx.redis.expire(counterKey, CLOSE_GATE_TTL_SECONDS);
			if (attempts < CLOSE_GATE_MAX_ATTEMPTS) {
				// The reason names the lookup, never the actor (no-pii-in-logs): resolver reasons are
				// fixed tokens, and this message becomes pollRepo's poll_repo_failed line.
				throw new Error(`closer permission lookup indeterminate (${resolved.indeterminate})`);
			}
			ctx.out({ event: "poll_close_gate_gave_up", repo, delivery: deliveryId, reason: resolved.indeterminate });
			return;
		}
		closerAuthorized = resolved.authorized;
	}

	// Admission throws before this feed advances its cursor. A retry signals the same receipt, even when
	// another listener or the ordinary forge enqueue failed after this listener had already accepted it.
	const local = await ctx.admitLocal({ kind: "github", event: eventName, subset, triggers: ctx.cfg.triggers, selfId: ctx.selfId, authorized: closerAuthorized, deliveryId });
	if (local.length > 0) stats.localAccepted = (stats.localAccepted ?? 0) + local.length;
	const result = filter(eventName, subset, ctx.cfg, ctx.selfId, deliveryId, closerAuthorized);
	// Issue #1126: the wake notices the gate asked for, added before anything else so a throw holds the cursor before this
	// event and the next cycle adds them again (a replay is the same notice id, so it adds nothing twice).
	for (const wake of result.wakes ?? []) {
		await ctx.enqueueWake(wake);
		stats.woken = (stats.woken ?? 0) + 1;
		ctx.out({ event: "woken", delivery: deliveryId, repo: wake.repo, target: `${wake.target.type}#${wake.target.number}` });
	}
	if (!result.enqueue) {
		// Issue #638, the webhook arms' `heldBeforeLabelOr` at the poller's seam: a phrase-free reply that missed only the
		// parked marker is held for an awaitInput run parking on its target; otherwise today's drop.
		let rescued = null;
		if (result.heldCandidate !== undefined) {
			const c = result.heldCandidate;
			rescued = await holdBeforeLabel({ redis: ctx.redis, candidate: c, kind: "github", now: ctx.now, log: ctx.out, delivery: deliveryId, target: `${c.target.type}#${c.target.number}` });
			if (rescued !== null && rescued.enqueue !== true) {
				stats.held = (stats.held ?? 0) + 1;
				return;
			}
		}
		// A run just parked on the target (held.mjs): the reply is the parked reply it would have been, enqueued below.
		if (rescued?.enqueue !== true) {
			if (local.length === 0) {
				ctx.out({ event: "dropped", delivery: deliveryId, reason: result.reason });
				ctx.feed?.write("dropped", { reason: result.reason, forge: "github", target: dropTargetOf("github", subset) });
			}
			return;
		}
	}
	// Comment steering (issue #646), the webhook arms' `steerOrEnqueue` at the poller's seam: the same `trySteer` over
	// the poller's own Valkey client, before any enqueue, only for a job the filter marked `steerMode`. A null falls
	// through to the enqueue below unchanged, minus the marker.
	let job = result.enqueue ? result.job : result.heldCandidate;
	if (job.steerMode !== undefined) {
		const { steerMode: mode, ...rest } = job;
		const steered = await trySteer({ redis: ctx.redis, job, kind: "github", now: ctx.now, log: ctx.out });
		// A retried cycle's comment steered before: trySteer logged `steer_redelivered`; nothing to enqueue.
		if (steered?.redelivered === true) return;
		if (steered !== null) {
			stats.steered = (stats.steered ?? 0) + 1;
			ctx.out({ event: "steered", delivery: deliveryId, repo: job.repo, target: `${job.target.type}#${job.target.number}`, mode, runs: steered.steered, runIds: steered.runIds });
			return;
		}
		job = rest;
	}
	const replicas = job.replicas ?? 1;
	let created = 0;
	const deduplicated = [];
	for (let i = 1; i <= replicas; i++) {
		const queued = replicas > 1 ? { ...job, replica: i } : job;
		const r = await ctx.enqueue(withAskedLogins(ctx.cfg.triggers, queued));
		// Issue #289, the receiver arms' honesty rule at the poller's own seam: a semantic-window swallow
		// gets its own line with the surviving id, `enqueued` counts only what was CREATED, and a bare-id
		// return from an enqueue seam predating the shape counts as created -- the old behaviour exactly.
		if (r && typeof r === "object" && r.deduplicated === true) {
			ctx.out({ event: "deduplicated", delivery: deliveryId, repo: job.repo, target: `${job.target.type}#${job.target.number}`, flow: job.flow, jobId: r.jobId, survivingJobId: r.survivingJobId, ...(r.survivor === "ended" || r.survivor === "live" ? { survivor: r.survivor } : {}), ...(typeof r.notice === "string" ? { notice: r.notice } : {}), ...(r.noticeFailed === true ? { noticeFailed: true } : {}) });
			deduplicated.push({ jobId: r.jobId, survivingJobId: r.survivingJobId });
			// Issue #1136: the swallow's line in the lifecycle feed, ids and codes only, as the receiver's arms write it.
			ctx.feed?.write("deduplicated", { survivingJobId: r.survivingJobId, windowEndsAt: Number.isSafeInteger(r.windowEndsAt) ? r.windowEndsAt : null, ...lifecycleJobFields({ ...job, kind: "github" }) });
		} else {
			created += 1;
			// Issue #1136: the job's `admitted` line, written by the producer that queued it (the worker admits no job the
			// poller queued: `workerAdmits`).
			ctx.feed?.write("admitted", { jobId: typeof r === "string" ? r : r?.jobId, kind: "github", ...lifecycleJobFields({ ...queued, kind: "github" }) });
		}
	}
	// Issue #638: a resume comment the window swallowed against an awaitInput run still going is held for that run's
	// settle (held.mjs asks nothing of Valkey unless the job and the swallow say so); `held` lines are its own.
	if (deduplicated.length > 0) {
		const held = await holdAfterDedup({ redis: ctx.redis, job, kind: "github", outcome: { created, deduplicated }, now: ctx.now, log: ctx.out, delivery: deliveryId, target: `${job.target.type}#${job.target.number}` });
		if (held !== null) stats.held = (stats.held ?? 0) + 1;
	}
	stats.enqueued += created;
	if (created > 0) ctx.out({ event: "enqueued", delivery: deliveryId, repo: job.repo, target: `${job.target.type}#${job.target.number}`, flow: job.flow, replicas: created });
}

/**
 * The default app-source polling credential: a self-minted, UNSCOPED installation token, cached until
 * ~5 minutes before its 1-hour expiry.
 *
 * Two deliberate departures from the worker's mint, both explained by where the token goes. The
 * worker's `mintToken` scopes to ONE repo because its token enters a sandbox with adversarial text
 * (CONST-TOKEN-SCOPED-PER-JOB bounds that blast radius); this token never leaves this process, and it
 * must read every polled repo AND call GET /installation/repositories -- a scope no single-repo token
 * has. And the mint is a hand-rolled RS256 App JWT + one POST rather than @octokit/auth-app, because
 * the receiver package does not depend on that library and a hoisted import it never declared would
 * break a standalone install; the mint is small enough to own (node:crypto signs, fetch posts).
 */
function makeAppInstallationTokenFn(github, { fetchFn, readFile, now }) {
	let cached = null; // { token, expiresAtMs }
	return async () => {
		if (cached !== null && cached.expiresAtMs - now() > 5 * 60_000) return cached.token;
		// Inline key (GITHUB_APP_PRIVATE_KEY) when the operator supplied one, the file otherwise. The shared
		// loadGitHubAuth normalised and shape-checked it at load and refuses both-set, so there is nothing to
		// decide here (issue #208).
		const pem = github.privateKey ?? (await readFile(github.privateKeyPath, "utf8"));
		const jwt = appJwt(github.appId, pem, now());
		const res = await fetchFn(`${API_URL}/app/installations/${github.installationId}/access_tokens`, {
			method: "POST",
			headers: {
				accept: "application/vnd.github+json",
				"user-agent": "pi-dispatch-poller",
				"x-github-api-version": "2022-11-28",
				authorization: `Bearer ${jwt}`,
			},
		});
		if (!res.ok) throw new Error(`installation token mint -> HTTP ${res.status}`);
		const body = await res.json();
		if (typeof body?.token !== "string" || body.token === "") {
			// The money-hole invariant, same as get-token.mjs: an empty token must never flow onward.
			throw new Error("installation token mint returned no token");
		}
		cached = { token: body.token, expiresAtMs: Date.parse(body.expires_at ?? "") || now() + 55 * 60_000 };
		return cached.token;
	};
}

/** GitHub App JWT (RS256): iat backdated 60s for clock skew, 9-minute expiry (below the 10-min cap). */
function appJwt(appId, privateKeyPem, nowMs) {
	const b64 = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64url");
	const iat = Math.floor(nowMs / 1000) - 60;
	const unsigned = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({ iat, exp: iat + 600, iss: String(appId) })}`;
	const signature = createSign("RSA-SHA256").update(unsigned).sign(privateKeyPem).toString("base64url");
	return `${unsigned}.${signature}`;
}
