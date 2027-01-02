/**
 * Why a job waits (issue #737): the closed vocabulary the worker writes into `defer:job:<id>` when it puts a job back
 * on the delayed set, and the rules a reader holds each field to. A LEAF: it imports nothing but the BullMQ leaf below,
 * so the admin console can import it (`@edgehero/pi-dispatch/defer-reasons`) without pulling the worker's dependencies
 * into its bundle. The writer is `defer-write.mjs`; the reader is the admin's `readWaiting`.
 *
 * The record is the worker's own words for its own decision, written at the moment it defers, so a reader never has to
 * guess a reason from a job's data (which it must not read: `INT-WAIT-PROFILES-CONTRACT`) or from its timing. A job
 * with no record says so ("No reason was recorded"), and one whose record names a reason this console does not know
 * says that; each is true, never a guess. Every value is judged here on the way in (`deferHsetArgs`) and on the way out
 * (`parseDefer`), because the hash lives in a shared Valkey that anything with its URL can write.
 */

/** The hash's key prefix; the job's id follows it. */
export const DEFER_KEY = "defer:job:";

/** The defer record's key for a job id. */
export const deferKey = (jobId) => `${DEFER_KEY}${jobId}`;

/**
 * The buckets a console groups waiting jobs by, in the order it shows them. The last four are the reader's own and no
 * reason in `DEFER_WHYS` is in them: `paused` holds a job in a paused queue, `due` a delayed job whose due instant has
 * passed with no worker taking it (judged from the delayed set and the read's clock, whatever its record says),
 * `unknown` a job whose record names a reason this console does not know (it has the reason charset but is not in
 * `DEFER_WHYS`: most often a newer worker's), and `none` a job with no record, or with one whose reason fails the
 * charset (no reason at all). Each title is true of every job in its bucket, which is why a reason this console cannot
 * explain has a bucket of its own rather than sharing `none`'s "No reason was recorded".
 */
export const DEFER_BUCKETS = Object.freeze(["slot", "run", "check", "retry", "pause", "ready", "paused", "due", "unknown", "none"]);

/** Each bucket's words: a waitlist's title and its short form (a chip, a row's tag). */
export const DEFER_BUCKET_WORDS = Object.freeze({
	slot: Object.freeze({ title: "Waiting for a free slot", short: "Free slot" }),
	run: Object.freeze({ title: "Waiting for another run to finish", short: "Another run" }),
	check: Object.freeze({ title: "Waiting on a time or a check", short: "Time or check" }),
	retry: Object.freeze({ title: "Retry backoff", short: "Retry backoff" }),
	pause: Object.freeze({ title: "In a pause window", short: "Pause window" }),
	ready: Object.freeze({ title: "Waiting for its host to get ready", short: "Host getting ready" }),
	paused: Object.freeze({ title: "In a paused queue", short: "Queue paused" }),
	due: Object.freeze({ title: "Due, and no worker has taken it", short: "Due, not taken" }),
	unknown: Object.freeze({ title: "A reason this console does not know", short: "Unknown reason" }),
	none: Object.freeze({ title: "No reason was recorded", short: "No reason recorded" }),
});

/**
 * The `due` bucket's line, whose `{due}` is the job's due instant (the delayed set's, drawn as a `<time>`). Not a reason
 * in `DEFER_WHYS`: no worker records it, since the job is overdue exactly because no worker has looked at it since.
 */
export const DEFER_DUE_SENTENCE = "Due since {due}; no worker has taken it";

/**
 * Every reason the worker can record: its bucket and the sentence a console shows, whose `{placeholders}` the
 * console fills from the record's own fields (escaped; times drawn as `<time>`). A reason not in this table is
 * written by nobody: `deferHsetArgs` throws on one (a programming error), and `parseDefer` reads one as unknown.
 */
export const DEFER_WHYS = Object.freeze({
	"local-event-debounce": Object.freeze({ bucket: "check", sentence: "Collecting matching events until {until}" }),
	"workspace-unseeded": Object.freeze({ bucket: "ready", sentence: "Waiting for the runtime to identify surviving local jobs" }),
	"workspace-orphan": Object.freeze({ bucket: "run", sentence: "Waiting for a surviving container to release the folder" }),
	canary: Object.freeze({ bucket: "run", sentence: "Waiting for the operator model canary to finish" }),
	"pause-window": Object.freeze({ bucket: "pause", sentence: "In a pause window until {until}" }),
	// Issue #1580: several runs were stopped by one fault, and this job uses what it broke. A run that ends without it, or a person, lets it go on.
	fault: Object.freeze({ bucket: "check", sentence: "Waits for a fault that stopped other runs; it goes on by itself when that is over" }),
	// Issue #1298: a workflow dispatcher a person paused (its own pause, not a pause window), named by `dispatcher`.
	"dispatcher-paused": Object.freeze({ bucket: "pause", sentence: "Its dispatcher is paused; asks again at {until}" }),
	"size-never-fits": Object.freeze({ bucket: "slot", sentence: "Its size fits no slot on {host}; another host may take it" }),
	"host-slot": Object.freeze({ bucket: "slot", sentence: "{host} has no free job slot" }),
	"scope-folder": Object.freeze({ bucket: "slot", sentence: "Its folder is busy with another run" }),
	// Issue #834: a cron run on a repository waits for its schedule's previous run, which works on the same branch.
	"schedule-busy": Object.freeze({ bucket: "slot", sentence: "Its schedule's previous run is still running" }),
	"scope-repo": Object.freeze({ bucket: "slot", sentence: "Its repository's concurrent limit is full" }),
	"scope-project": Object.freeze({ bucket: "slot", sentence: "Its project's concurrent limit is full" }),
	endpoint: Object.freeze({ bucket: "slot", sentence: "Every slot of model endpoint {endpoint} is taken" }),
	// Issue #918: a private endpoint's own words, so the console never calls a device a model endpoint.
	"private-endpoint": Object.freeze({ bucket: "slot", sentence: "Every slot of the private endpoint {endpoint} is taken" }),
	"subscription-quota": Object.freeze({ bucket: "check", sentence: "The subscription account is exhausted; waits for newer evidence, a known reset, an operator trial or, for a refusal that named no reset, the automatic retest six hours on. Asks again at {until}" }),
	"subscription-owner": Object.freeze({ bucket: "ready", sentence: "Waits for the host that owns its subscription connection" }),
	// Issue #1605: which login pays for it is a person's choice this worker cannot read just now, or has just written down for a run
	// that resumes a conversation. Never the host's default instead.
	"login-choice": Object.freeze({ bucket: "check", sentence: "The worker cannot say yet which login this job runs on, so it does not start. Asks again at {until}" }),
	// Issue #1605: only a person's sign-in ends it, for the login the record names; the job then goes on by itself.
	"login-signed-out": Object.freeze({ bucket: "check", sentence: "The login it runs on is signed out. It goes on by itself once a person signs in again. Asks again at {until}" }),
	"subscription-auth": Object.freeze({ bucket: "check", sentence: "Waits until the subscription credential can be renewed at {until}" }),
	// Issue #1008: the deployment's quota reserve, which only triggers marked run.quotaReserve may use.
	"subscription-reserve": Object.freeze({ bucket: "check", sentence: "The subscription account is at or above its quota reserve, which only triggers marked run.quotaReserve may use. Asks again at {until}" }),
	// Issue #1593: a passing fault of the plan's usage read, before anything was spent. The connection is the record's own.
	// It says WHO could not read: "could not be read" is the console's phrase for a read of its own, which draws Not live.
	"subscription-usage": Object.freeze({ bucket: "check", sentence: "The worker could not read how much of its subscription's plan is used, so it does not start yet. Asks again at {until}" }),
	// Issue #1843: an agent other than pi, which has a sign-in and limits of its own, and a trial it must pass on this machine first.
	"agent-limit": Object.freeze({ bucket: "check", sentence: "The plan of its agent is full for its five hours or its week, and pi does not take it over. Asks again at {until}" }),
	"agent-busy": Object.freeze({ bucket: "slot", sentence: "Another job on {host} works with its agent, and one at a time may use that sign-in" }),
	"agent-trial": Object.freeze({ bucket: "ready", sentence: "{host} tries its agent out first, which costs nothing. Asks again at {until}" }),
	"model-cooldown": Object.freeze({ bucket: "check", sentence: "No reviewed model is available; a model is cooling down. Asks again at {until}" }),
	"model-window": Object.freeze({ bucket: "check", sentence: "No reviewed model is available; a model's dollar window is full. Asks again at {until}" }),
	"model-selection": Object.freeze({ bucket: "check", sentence: "Another pickup is committing this run's model choice. Asks again at {until}" }),
	"host-budget": Object.freeze({ bucket: "slot", sentence: "{host}'s budget has no room for it yet" }),
	"bundle-profile": Object.freeze({ bucket: "slot", sentence: "Waits for a host that serves its secret bundle profile" }),
	// Issue #1264: an MCP server it names is signed in to on one host, which takes it.
	"mcp-sign-in-host": Object.freeze({ bucket: "slot", sentence: "Waits for the host that is signed in to an MCP server it uses" }),
	// Issue #1311: the relay that holds this machine's model keys does not answer. A job never gets the key itself instead.
	"model-relay": Object.freeze({ bucket: "check", sentence: "Waits for its machine's model relay to answer; asks again at {until}" }),
	"private-endpoint-host": Object.freeze({ bucket: "slot", sentence: "Waits for a host that declares the private endpoint {endpoint}" }),
	chained: Object.freeze({ bucket: "run", sentence: "Chained after {holder}; starts when its folder is free" }),
	// Issue #1394: a named lock its trigger names (`run.locks`) is held by another job, or an older job is first in line
	// for it. No placeholder: the record's `lock`, `holder`, `place` and `giveUpAt` are each there only where known (a
	// lock store that could not be asked knows no holder), and a page draws what the record holds.
	"lock-busy": Object.freeze({ bucket: "run", sentence: "Waits for a named lock another job holds" }),
	// Issue #1309 part 3: a follow-up met another job of its issue, or of the pull request it goes back to.
	"item-busy": Object.freeze({ bucket: "run", sentence: "Waits for another job of its issue or pull request to end" }),
	"recovery-wait": Object.freeze({ bucket: "run", sentence: "Recovers run {holder}, whose attempt is still running" }),
	// Issue #1298: a recovery whose own start failed before anything ran (a pointer read, a ledger write, a restore that
	// met a lock). It asks again without spending its one attempt.
	"recovery-retry": Object.freeze({ bucket: "retry", sentence: "Recovers run {holder}; its start did not happen, asks again at {until}" }),
	"wait-after": Object.freeze({ bucket: "check", sentence: "Held until {until}" }),
	"wait-hold": Object.freeze({ bucket: "check", sentence: "Held on its wait check; asks again at {until}" }),
	"wait-throttled": Object.freeze({ bucket: "check", sentence: "Its wait check waits for a free check slot" }),
	"wait-supersede": Object.freeze({ bucket: "check", sentence: "Asks again whether the delivery holding its target still waits" }),
	"wait-aborted": Object.freeze({ bucket: "check", sentence: "Its wait check was stopped by a restart or a cancel; asks again soon" }),
	"wait-unclear": Object.freeze({ bucket: "check", sentence: "Its wait check answered in a way the worker cannot read; asks again at {until}" }),
	// Issue #1126: a dated request (a `pi:after:` label, a dated comment, the console's "Run after", `run --after`), and
	// the re-read at its date when the forge did not answer.
	"deferred-start": Object.freeze({ bucket: "check", sentence: "Dated: starts after {until}" }),
	"deferred-start-reread": Object.freeze({ bucket: "check", sentence: "Its date came and reading its item failed; tries the read again at {until}" }),
	"podman-restart": Object.freeze({ bucket: "ready", sentence: "Waits for rootful Podman's service on {host} to restart" }),
	"netns-keeper": Object.freeze({ bucket: "ready", sentence: "Waits for the network keeper on {host} to settle" }),
	// Issue #1895: a file its task was given is on a machine that does not answer.
	"given-host": Object.freeze({ bucket: "ready", sentence: "Waits for the machine that keeps a file its task was given; asks again at {until}" }),
	"newer-release": Object.freeze({ bucket: "ready", sentence: "Queued or configured by a newer pi-dispatch: waits for this host's upgrade" }),
	retry: Object.freeze({ bucket: "retry", sentence: "Attempt {attempt} of {attempts} at {until}" }),
});

/** The hash's fields, in the order a reader's HMGET asks for them. `n` is the writer's own nonce, never shown. */
export const DEFER_FIELDS = Object.freeze(["why", "at", "until", "project", "host", "holder", "endpoint", "budgetWhy", "trigger", "attempt", "attempts", "resetAt", "scope", "limit", "window", "connection", "streak", "dispatcher", "strategy", "models", "memMiB", "cpuCenti", "fit", "fitBy", "fitLimit", "newer", "declared", "reads", "release", "lock", "place", "giveUpAt", "fault", "faultCause", "owner", "credit", "payer", "passed", "n"]);

/** `size-never-fits` on the only machine with the login chosen for the job (issue #1605): the record names it in `connection`. */
export const DEFER_SIZE_LOGIN_SENTENCE = "Its size fits no slot on {host}, the only machine with the login it runs on";

/**
 * What blocks the job, beside its reason (issue #1298), so a page can name the blocker and what changes it. A reader
 * asks for fields by name in its own list's order, so an older reader's HMGET never asks for these, and a newer reader
 * over an older worker's record reads each as absent. Each is a reference, never an operator's words or a host path:
 *   - `scope`: the matched limit row's scope as `hash16` (16 hex), for `scope-repo`, `scope-folder` (a folder row),
 *     `scope-project`, and a `chained` child held at that same slot. A reader hashes its own rows' scopes to find the
 *     row; a local row's scope is a host path, so the record never carries it in the clear.
 *   - `limit`: that row's concurrent ceiling.
 *   - `window`: the pause window that ends last among those holding the job, as `pauseWindowDigest` (pause-windows.mjs),
 *     on the processor's own pause gate's `pause-window`.
 *   - `connection`: the subscription connection's id, for `subscription-quota`, `subscription-reserve` and
 *     `subscription-auth`, where one connection's check made the job wait, and for `subscription-usage`, whose reading
 *     failed (absent where the reading named none), and for `login-signed-out`, the login to sign in to. On `size-never-fits` the
 *     login chosen for the job where only this host keeps it (issue #1605): then no other host may take it (`DEFER_SIZE_LOGIN_SENTENCE`).
 *   - `credit`: on a `subscription-quota` wait, why the credit that comes with the plan does not help (`DEFER_CREDIT_WHYS`, issue #1606).
 *   - `owner`: the machine that keeps the login a job was given (issue #1605), for `subscription-owner`, where it is known, and the one
 *     that keeps a file its task was given (issue #1895), for `given-host`.
 *   - `payer`: `credit` where the run started on that credit and is held to it (issue #1606), so its plan having room again is not what
 *     ends the wait. Absent for every other job.
 *   - `passed`: on a `subscription-quota` or `subscription-reserve` wait, the other logins the job could not start on and why (`DEFER_PASSED_WHYS`, issue #1778), at
 *     most `DEFER_MODELS_MAX`: `id|why|until` joined by `;`, as `models`. A reader gets them as `[{ id, why, until }]`.
 *   - `giveUpAt`: also on `login-signed-out`, and on a run held to a credit that only a person opens, the day the job ends at the
 *     earliest (`LOGIN_SIGN_IN_MAX_MS` of such waiting). Absent for a recovery, which its own deadline bounds.
 *   - `streak`: how many wait checks in a row answered in a way the worker cannot read, for `wait-unclear`.
 *   - `dispatcher`: the dispatcher's id, for `dispatcher-paused`.
 *   - `strategy`: how the job's model is chosen (`DEFER_MODEL_STRATEGIES`): a fixed model, a role's candidate, a fallback
 *     list or a random pool, on a model or subscription wait.
 *   - `models`: on a model or subscription wait, each model it looked at, in the order it looked, with what held it and
 *     when that frees up (`DEFER_MODEL_BLOCKERS`), at most `DEFER_MODELS_MAX`: `ref|blocker|freeAt` joined by `;`,
 *     `freeAt` an epoch ms or `-` where nothing says when. A reader gets them as `[{ ref, blocker, freeAt }]`.
 * Issue #1338, on `size-never-fits`, the numbers a person needs to make the job fit:
 *   - `memMiB` and `cpuCenti`: the job's size, its memory in MiB and its CPUs in hundredths (on `host-budget` too, issue #1610:
 *     the size it waits for room for, which its trigger may set);
 *   - `fit`: the dimension that does not fit (`DEFER_FIT_DIMS`), `fitBy` what it does not fit (`DEFER_FIT_BY`: the host's
 *     whole job budget, or its project's `hostShare` of it) and `fitLimit` that limit in the dimension's own unit.
 * Issue #1339, on `newer-release`, what is newer than this host:
 *   - `newer`: the kind of thing a newer pi-dispatch wrote (`DEFER_NEWER_KINDS`): the job's data, the triggers file, the
 *     settings overlay, the pause windows file, a question record, a run's checkpoint, the previous attempt's run record,
 *     the random model policy, a local event's authority or what its task was given;
 *   - `declared` and `reads`: the version that thing declares and the highest this host reads, where the gate knows them
 *     (the job's data version, today), so a person can tell an upgrade from a mistaken newer writer;
 *   - `release`: the pi-dispatch release this host runs.
 * Issue #1394, on `lock-busy`, the named lock the job waits for (`holder`, above, is the job that holds it, where known):
 *   - `lock`: the lock's name (`DEFER_LOCK_RE`), absent where the job's locks could not be read at all;
 *   - `place`: the job's place in the lock's line, 1 for the first;
 *   - `giveUpAt`: the instant it gives up waiting (`PI_LOCK_WAIT_MAX_MS` after it first met the lock).
 * Issue #1580, on `fault`, the fault it waits for: `fault`, its id, and `faultCause`, what kind it is (`DEFER_FAULT_CAUSES`). `host` is the
 * machine that held the job, and the fault is that machine's own or not, as its own record says (INT-FAULTS-KEY).
 */
export const DEFER_BLOCKER_FIELDS = Object.freeze(["scope", "limit", "window", "connection", "streak", "dispatcher", "strategy", "models", "memMiB", "cpuCenti", "fit", "fitBy", "fitLimit", "newer", "declared", "reads", "release", "lock", "place", "giveUpAt", "fault", "faultCause", "owner", "credit", "payer", "passed"]);

/** What a fault can be about. The keys of `FAULT_CAUSES` (fault-reasons.mjs), pinned equal by a test, since this leaf imports nothing. */
export const DEFER_FAULT_CAUSES = Object.freeze(["runtime", "network", "image", "provider", "secrets", "forge", "setup", "unknown"]);

/**
 * Why a full plan's job does not go on with the credit that comes with the plan (issue #1606), each word with what a page says of it. The
 * words are plan-credit.mjs' `CREDIT_WHYS`, copied because this leaf imports nothing and pinned to them by a test.
 */
export const DEFER_CREDIT_WHYS = Object.freeze({
	"other-provider": "The job may call a model of another provider, so the plan's included credit cannot pay for all of it",
	"not-for-this-work": "This kind of work never spends a plan's included credit",
	"held-to-plan": "This run started on the plan, and a run never changes what pays for it",
	none: "No included credit is set up for this login",
	"turned-off": "This automation is set not to use the plan's included credit",
	"automation-unread": "What this automation says of the included credit is not known, since it was changed or deleted or its file was broken, and it may have turned it off",
	"not-marked": "The included credit is for automations that are marked for it, and this is none",
	"no-limit": "The run has no dollar limit of its own, which the included credit needs",
	"no-price": "A model of this job has no price on the login's machine, so what it spends of the included credit could not be counted",
	"count-unknown": "What was spent of the included credit is not known, so it is closed until a person sets it",
	"key-missing": "The included credit's key is not stored on the login's machine",
	"key-shared": "The included credit's key is in another variable of that machine too",
	"key-refused": "The provider refused the included credit's key",
	"provider-closed": "The provider says the included credit is used up, sooner than was counted",
	"refused-for-now": "The provider refused the included credit for something that may pass, so it is asked again a while later",
	"renewal-pending": "The included credit's new cycle has just begun, and what was spent of the old one counts until the provider's new credit is there for certain",
	"used-up": "The included credit is used up until its next cycle",
	"too-little-left": "Less is left of the included credit than this run may spend",
});

/** The dimension of a job's size that does not fit (issue #1338). */
export const DEFER_FIT_DIMS = Object.freeze(["memory", "cpu"]);

/** What a size does not fit (issue #1338): the host's whole job budget, or its project's `hostShare` of it. */
export const DEFER_FIT_BY = Object.freeze(["host", "share"]);

/** The largest memory a record names, in MiB (16 TiB), and the most CPUs, in hundredths (1024 CPUs). */
export const DEFER_MEM_MIB_MAX = 16_777_216;
export const DEFER_CPU_CENTI_MAX = 102_400;

/**
 * What a newer pi-dispatch wrote that holds a job (issue #1339), one word per store a gate defers on: the job's own data,
 * the triggers file (read by every free gate, the approval and question checks included), the settings overlay, the
 * pause windows file, a question record, a run's checkpoint or a model binding kept with it, the previous attempt's run
 * record, the random model policy, and a local event's generation authority.
 */
export const DEFER_NEWER_KINDS = Object.freeze(["job-data", "triggers", "settings", "pause-windows", "question", "checkpoint", "run-record", "model-policy", "local-event", "council", "logins", "given"]);

/** The highest store version a record names: far past any store's today. */
export const DEFER_STORE_VERSION_MAX = 10_000;

/** A pi-dispatch release as a record names it: `major.minor.patch`, with an optional prerelease tag. */
export const DEFER_RELEASE_RE = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}(?:-[0-9A-Za-z.]{1,32})?$/;

/** How a job's model is chosen, as a model wait's record says it (issue #1298). */
export const DEFER_MODEL_STRATEGIES = Object.freeze(["fixed", "role", "failover", "random"]);

/**
 * What held one model a wait looked at (issue #1298): a cooldown after a provider's refusal, its full dollar window, every
 * slot of its endpoint taken, its subscription used up, at its quota reserve, renewing its sign-in, owned by another
 * host or its plan's usage not read (issue #1593), its login signed out (issue #1605), a candidate of another billing class this job may not move to, or one this host cannot run at all (unknown,
 * unpriced, no credential, its host not on the egress list, no cost cap for its window).
 */
export const DEFER_MODEL_BLOCKERS = Object.freeze(["cooldown", "window", "endpoint", "subscription-quota", "subscription-reserve", "subscription-auth", "subscription-owner", "subscription-usage", "login-signed-out", "agent-limit", "agent-busy", "agent-trial", "other-class", "unavailable"]);

/** Why a login was passed over: `LOGIN_PASSED` of login-pins.mjs, pinned equal by a test, since this leaf imports nothing. */
export const DEFER_PASSED_WHYS = Object.freeze(["full", "less-room", "as-much", "later", "reserve", "cooling", "signed-out", "not-known", "not-listed", "not-allowed"]);

/** The most models a record names: a pool or a fallback list holds at most 16. */
export const DEFER_MODELS_MAX = 16;

/**
 * A model reference as a record holds it: `provider/model`, the shapes `model-ref.mjs` accepts (its `PROVIDER_REF_PATTERN`
 * and `MODEL_REF_PATTERN`, case-insensitive as `splitModelEntry` reads them), copied because this leaf imports nothing;
 * a test pins it against `splitModelEntry`. Never `|` or `;`, which the field joins with.
 */
export const DEFER_MODEL_REF_RE = /^(?=[^/]{1,64}\/)[A-Za-z0-9][A-Za-z0-9._-]*\/(?=.{1,64}$)[~@]?[A-Za-z0-9][A-Za-z0-9._:/@_-]*$/;

/** A reason's charset: what `parseDefer` takes as a reason word at all (a word outside the table reads as unknown). */
export const DEFER_WHY_RE = /^[a-z][a-z0-9-]{0,31}$/;
/** The writer's nonce: 16 hex characters, so a compare-and-delete can tell its own record from another worker's. */
export const DEFER_N_RE = /^[0-9a-f]{16}$/;
/** A job id the record may name (`holder`). Pinned equal to the admin reader's `RUN_ID_RE` by a test. */
export const DEFER_ID_RE = /^[A-Za-z0-9._:-]{1,200}$/;
/** A project id. A copy of `project-id.mjs`'s `PROJECT_ID_RE`, pinned equal to it by a test (this module imports nothing). */
export const DEFER_PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
/** A host's name. A copy of `worker-name.mjs`'s `WORKER_NAME_RE`, pinned equal to it by a test. */
export const DEFER_HOST_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A model endpoint's id. A copy of `model-endpoints.mjs`'s `MODEL_ENDPOINT_ID_RE`, pinned equal to it by a test. */
export const DEFER_ENDPOINT_RE = /^[a-z0-9-]{1,32}$/;
/** A named lock's name. A copy of `named-locks.mjs`'s `LOCK_NAME_RE`, pinned equal to it by a test. */
export const DEFER_LOCK_RE = /^[a-z0-9-]{1,32}$/;
/** A digest a record names a limit row or a pause window by: `hash16`'s 16 hex characters. */
export const DEFER_DIGEST_RE = /^[0-9a-f]{16}$/;
/** A subscription connection's id. A copy of `auth-store.mjs`'s `AUTH_ID_RE`, pinned equal to it by a test. */
export const DEFER_CONNECTION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** A dispatcher's id. A copy of `dispatcher-contract.mjs`'s `DISPATCHER_ID_RE`, pinned equal to it by a test. */
export const DEFER_DISPATCHER_RE = /^[a-z][a-z0-9-]{0,47}$/;

/**
 * The last instant a UTC date-time can be written with a four-digit year: 9999-12-31T23:59:59.999Z. Every instant this
 * leaf passes on (`at`, `until`, a due time) is at most this, so a console can always draw it. NOT the latest instant a
 * JavaScript Date holds (8.64e15 ms, in the year 275760): `toISOString` writes a year past 9999 as six digits with a
 * sign (`+275760-09-13T00:00:00.000Z`), and a console that draws the first sixteen characters as `YYYY-MM-DD HH:MM`
 * would show a date that is not the instant's.
 */
export const DEFER_TIME_MAX_MS = 253402300799999;

/** How long a record outlives the job's due time, so a record is still there while the job is promoted and picked up. */
export const DEFER_TTL_SLACK_MS = 60_000;
/** A due job gets this clock-skew grace before readers report it as waiting for pickup, whatever its record says. */
export const WAITING_DUE_GRACE_MS = 10_000;
/** A retry's due can be a little after the record's until; a larger difference belongs to an earlier episode. */
const DEFER_STALE_MS = 5_000;

/** Shared by console and CLI: a delayed score agrees with the record's span, allowing bounded clock/write skew. */
export function recordMatchesDue(record, dueAt) {
	if (record === null || record.until === null || dueAt === null) return true;
	const latest = Math.max(record.until, record.at ?? record.until);
	return dueAt >= record.until - DEFER_STALE_MS && dueAt <= latest + DEFER_STALE_MS;
}

/** A record's lifetime: until the job is due, plus the slack, and never less than the slack. */
export const deferTtlMs = (untilMs, nowMs) => Math.max(DEFER_TTL_SLACK_MS, untilMs - nowMs + DEFER_TTL_SLACK_MS);

/**
 * The delayed set's score and a scheduler's next run are BullMQ's facts, so they live in `bullmq-internals.mjs` (issue
 * #761) and are re-exported here, where they were first published: a reader of this subpath keeps every name.
 */
export { DELAYED_SCORE_SHIFT, dueOfScore, isSchedulerNext } from "./bullmq-internals.mjs";

/** A decimal safe integer, from a number or its string form, or null. */
function intOf(value) {
	if (typeof value === "number") return Number.isSafeInteger(value) ? value : null;
	if (typeof value !== "string" || !/^(?:0|[1-9][0-9]{0,15})$/.test(value)) return null;
	const n = Number(value);
	return Number.isSafeInteger(n) ? n : null;
}

/** An integer within [lo, hi], or null. */
function intIn(value, lo, hi) {
	const n = intOf(value);
	return n !== null && n >= lo && n <= hi ? n : null;
}

/** A string that passes `re`, or null. */
const textOf = (value, re) => (typeof value === "string" && re.test(value) ? value : null);

/** Each field's rule: the value as the record holds it (a number or a string), or null when it fails. */
const FIELD_RULES = Object.freeze({
	why: (v) => (typeof v === "string" && Object.hasOwn(DEFER_WHYS, v) ? v : null),
	at: (v) => intIn(v, 0, DEFER_TIME_MAX_MS),
	until: (v) => intIn(v, 0, DEFER_TIME_MAX_MS),
	resetAt: (v) => intIn(v, 0, DEFER_TIME_MAX_MS),
	project: (v) => textOf(v, DEFER_PROJECT_RE),
	host: (v) => textOf(v, DEFER_HOST_RE),
	holder: (v) => textOf(v, DEFER_ID_RE),
	endpoint: (v) => textOf(v, DEFER_ENDPOINT_RE),
	budgetWhy: (v) => textOf(v, DEFER_WHY_RE),
	trigger: (v) => intIn(v, 0, 9999),
	attempt: (v) => intIn(v, 1, 1000),
	attempts: (v) => intIn(v, 1, 1000),
	n: (v) => textOf(v, DEFER_N_RE),
	scope: (v) => textOf(v, DEFER_DIGEST_RE),
	limit: (v) => intIn(v, 1, 10000),
	window: (v) => textOf(v, DEFER_DIGEST_RE),
	connection: (v) => textOf(v, DEFER_CONNECTION_RE),
	owner: (v) => textOf(v, DEFER_HOST_RE),
	credit: (v) => (typeof v === "string" && Object.hasOwn(DEFER_CREDIT_WHYS, v) ? v : null),
	payer: (v) => (v === "credit" ? v : null),
	passed: (v) => passedText(v),
	streak: (v) => intIn(v, 1, 1000),
	dispatcher: (v) => textOf(v, DEFER_DISPATCHER_RE),
	strategy: (v) => (typeof v === "string" && DEFER_MODEL_STRATEGIES.includes(v) ? v : null),
	models: (v) => modelsText(v),
	memMiB: (v) => intIn(v, 1, DEFER_MEM_MIB_MAX),
	cpuCenti: (v) => intIn(v, 1, DEFER_CPU_CENTI_MAX),
	fit: (v) => (typeof v === "string" && DEFER_FIT_DIMS.includes(v) ? v : null),
	fitBy: (v) => (typeof v === "string" && DEFER_FIT_BY.includes(v) ? v : null),
	fitLimit: (v) => intIn(v, 0, DEFER_MEM_MIB_MAX),
	newer: (v) => (typeof v === "string" && DEFER_NEWER_KINDS.includes(v) ? v : null),
	declared: (v) => intIn(v, 1, DEFER_STORE_VERSION_MAX),
	reads: (v) => intIn(v, 1, DEFER_STORE_VERSION_MAX),
	release: (v) => textOf(v, DEFER_RELEASE_RE),
	lock: (v) => textOf(v, DEFER_LOCK_RE),
	place: (v) => intIn(v, 1, 10000),
	giveUpAt: (v) => intIn(v, 0, DEFER_TIME_MAX_MS),
	fault: (v) => textOf(v, DEFER_DIGEST_RE),
	faultCause: (v) => (typeof v === "string" && DEFER_FAULT_CAUSES.includes(v) ? v : null),
});

/** One login that was passed over, judged: `{ id, why, until }` or null. */
function passedState(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const id = textOf(entry.id, DEFER_CONNECTION_RE), none = entry.until === null || entry.until === undefined, until = none ? null : intIn(entry.until, 0, DEFER_TIME_MAX_MS);
	return id === null || !DEFER_PASSED_WHYS.includes(entry.why) || (!none && until === null) ? null : { id, why: entry.why, until };
}
/** The `passed` text read back, or null: whole or not at all, as `models` is. */
function passedOf(text) {
	if (typeof text !== "string" || text === "" || text.length > 4096) return null;
	const rows = text.split(";").map((entry) => { const [id, why, until, ...more] = entry.split("|"); return until === undefined || more.length > 0 ? null : passedState({ id, why, until: until === "-" ? null : until }); });
	return rows.length > DEFER_MODELS_MAX || rows.includes(null) ? null : rows;
}
function passedText(value) {
	const rows = Array.isArray(value) ? value.map(passedState) : passedOf(value);
	return rows === null || rows.length === 0 || rows.length > DEFER_MODELS_MAX || rows.includes(null) ? null : rows.map(({ id, why, until }) => `${id}|${why}|${until ?? "-"}`).join(";");
}

/** One model's state, judged: `{ ref, blocker, freeAt }` or null. */
function modelState(entry) {
	if (entry === null || typeof entry !== "object") return null;
	const ref = textOf(entry.ref, DEFER_MODEL_REF_RE);
	const blocker = typeof entry.blocker === "string" && DEFER_MODEL_BLOCKERS.includes(entry.blocker) ? entry.blocker : null;
	const freeAt = entry.freeAt === null || entry.freeAt === undefined ? null : intIn(entry.freeAt, 0, DEFER_TIME_MAX_MS);
	if (ref === null || blocker === null || (entry.freeAt !== null && entry.freeAt !== undefined && freeAt === null)) return null;
	return { ref, blocker, freeAt };
}

/**
 * The `models` field as the record holds it, from a list of `{ ref, blocker, freeAt }` (the writer's) or the text (a
 * reader's), or null: the WHOLE field is dropped when any entry fails, when there are none, or more than
 * `DEFER_MODELS_MAX`, so a record never names part of what a wait looked at as if it were all of it.
 */
function modelsText(value) {
	const list = Array.isArray(value) ? value : modelsOf(value);
	if (!Array.isArray(list) || list.length === 0 || list.length > DEFER_MODELS_MAX) return null;
	const states = list.map(modelState);
	if (states.some((state) => state === null)) return null;
	return states.map((state) => `${state.ref}|${state.blocker}|${state.freeAt === null ? "-" : state.freeAt}`).join(";");
}

/** The `models` text read back, `[{ ref, blocker, freeAt }]`, or null when it is not one this leaf would write. */
function modelsOf(text) {
	if (typeof text !== "string" || text === "" || text.length > 4096) return null;
	const entries = text.split(";");
	if (entries.length > DEFER_MODELS_MAX) return null;
	const out = [];
	for (const entry of entries) {
		const parts = entry.split("|");
		if (parts.length !== 3) return null;
		const freeAt = parts[2] === "-" ? null : intIn(parts[2], 0, DEFER_TIME_MAX_MS);
		if (parts[2] !== "-" && freeAt === null) return null;
		const state = modelState({ ref: parts[0], blocker: parts[1], freeAt });
		if (state === null) return null;
		out.push(state);
	}
	return out;
}

/**
 * The HSET arguments for a record, `[field, value, ...]`, each value judged by its field's rule and left out when it
 * fails (a record with a missing field is still worth writing; one with a wrong field is not worth trusting). A
 * reason not in `DEFER_WHYS` throws: every call site names its reason by a literal, so an unknown one is a bug.
 */
export function deferHsetArgs(rec) {
	const why = rec?.why;
	if (typeof why !== "string" || !Object.hasOwn(DEFER_WHYS, why)) throw new RangeError(`defer-reasons: unknown reason ${JSON.stringify(why)}`);
	const args = [];
	for (const field of DEFER_FIELDS) {
		const value = FIELD_RULES[field](rec[field]);
		if (value !== null) args.push(field, String(value));
	}
	return args;
}

/**
 * A record from an HMGET of `DEFER_FIELDS`, in that order: null when there is no `why` (no record, or none worth
 * reading); otherwise every field, each null when it is absent or fails its rule. A `why` with the reason charset but
 * not in the table is read as unknown (`known` false, bucket `unknown`): a newer worker's reason an older console does
 * not know. A `why` outside the charset is no reason at all (`why` null, bucket `none`). The nonce `n` is the writer's
 * and is never returned. The blocker fields (`DEFER_BLOCKER_FIELDS`, issue #1298) are present only where the record holds
 * a valid one, so a record an older worker wrote reads exactly as it did.
 */
export function parseDefer(values) {
	if (!Array.isArray(values)) return null;
	const raw = values[0];
	if (raw === null || raw === undefined || raw === "") return null;
	const why = typeof raw === "string" && DEFER_WHY_RE.test(raw) ? raw : null;
	const known = why !== null && Object.hasOwn(DEFER_WHYS, why);
	const at = (i) => values[i];
	return {
		why,
		known,
		bucket: known ? DEFER_WHYS[why].bucket : why !== null ? "unknown" : "none",
		at: FIELD_RULES.at(at(1)),
		until: FIELD_RULES.until(at(2)),
		project: FIELD_RULES.project(at(3)),
		host: FIELD_RULES.host(at(4)),
		holder: FIELD_RULES.holder(at(5)),
		endpoint: FIELD_RULES.endpoint(at(6)),
		budgetWhy: FIELD_RULES.budgetWhy(at(7)),
		trigger: FIELD_RULES.trigger(at(8)),
		attempt: FIELD_RULES.attempt(at(9)),
		attempts: FIELD_RULES.attempts(at(10)),
		...(FIELD_RULES.resetAt(at(11)) !== null ? { resetAt: FIELD_RULES.resetAt(at(11)) } : {}),
		// Issue #1298: each blocker field only where the record holds a valid one, so a record without them reads as it did.
		...Object.fromEntries(DEFER_BLOCKER_FIELDS.flatMap((field) => {
			const value = FIELD_RULES[field](at(DEFER_FIELDS.indexOf(field)));
			// `models` and `passed` read back as the list they were written from.
			return value === null ? [] : [[field, field === "models" ? modelsOf(value) : field === "passed" ? passedOf(value) : value]];
		})),
	};
}
