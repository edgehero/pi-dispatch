import {
	copyFileSync,
	fstatSync,
	lstatSync,
	mkdirSync,
	openSync,
	closeSync,
	readSync,
	readFileSync,
	readdirSync,
	renameSync,
	rmSync,
	unlinkSync,
	writeFileSync,
} from "node:fs";
import { rm } from "node:fs/promises";
import { makeRetentionRemover } from "./retention-remove.mjs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { scrubCredentials } from "./redact.mjs";
import { FORK_SESSION_KEY_PATTERN, SESSION_KEY_PATTERN, sessionKeyFor } from "./session-key.mjs";
import { resolveBackendName } from "./backend-registry.mjs";
import { UNATTRIBUTED_BACKEND } from "./backends.mjs";
import { billingValid } from "./billing-class.mjs";
import { MODEL_REF_PATTERN, splitModelEntry } from "./model-ref.mjs";
import { AGENT_NAME_RE, DEFAULT_AGENT } from "./agents.mjs";
import { TRIAL_AGENTS } from "./agent-trial-record.mjs";

/**
 * session-store.mjs -- the host side of a resumable session (INT-SESSION-STORE-CONTRACT).
 *
 * THE CANONICAL STORE IS NEVER MOUNTED. A job gets a per-job COPY, under its own jobDir, and only a
 * `completed` run's output is promoted back. Three properties fall out of that one decision, and each
 * would need its own mechanism otherwise:
 *
 *   - CONST-RETRY-INFRA-ONLY survives. A policy or infra exit discards the container's writes entirely,
 *     so attempt 2 starts from exactly what attempt 1 did. Promote on every exit and "retry" quietly
 *     stops meaning re-run and starts meaning continue.
 *   - CONST-ISOLATION-CONTAINER-PER-JOB's "every mount operator- or worker-supplied, none host-wide"
 *     stays true verbatim: /session is per-job exactly as /job is. A container can name its own copy and
 *     nothing else, so a compromised agent that computes another repo's key still cannot reach it -- the
 *     mount is the capability, and the hash is not one.
 *   - The validation happens host-side, on both edges, where the agent cannot influence it.
 *
 * NEVER THROWS. Every path returns `{ resume, reason, ... }` or null-ish, because a disk fault must not
 * fail a prepare that only asked whether there was a transcript -- the posture makeFindPreviousRun
 * already sets. The one fail-CLOSED case lives in the processor, not here, and it is a gate this module is
 * never asked: runJob returns a `sessions-dir-unset` policy refusal for a job whose trigger armed
 * `run.resume` while `sessionsDir` is null (processor.mjs, before the mint and before reserveBudget), so a
 * job that reaches `resolveSession` at all has already been proven to have somewhere to persist to.
 * Refused rather than run, because running it silently without persistence is the failure
 * validatePackagesFlag's own comment describes.
 */

/** Container-side name, fixed. Nothing key-derived crosses the boundary -- see makeSessionStore. */
export const SESSION_FILE_NAME = "current.jsonl";
const PI_VERSION_FILE = "pi-version";
const LOCK_FILE = "lock";
/**
 * How many times in a row this key's transcript has been HANDED TO A CONTAINER. A counter rather than a
 * derivation, because there is nothing to derive it from: the run record deliberately carries no session
 * key (DES-SESSION-KEY-IS-DERIVED-NOT-INDEXED), so counting past runs would need the key->record index
 * that entry refuses. One integer beside the transcript it describes is not that index; it is keyed state
 * written where the key already is, and it answers exactly one question rather than being a query
 * surface. Maintained even when no bound is set, deliberately -- see the write in promoteSession.
 *
 * IT COUNTS THE HOST'S DELIVERIES, NOT PI'S CONTINUATIONS, and that is the whole security of this bound.
 * It counted pi's `resumed` first, on the reasoning that a transcript pi declined to continue extended
 * nothing. That reasoning is wrong here, because the agent owns /session and therefore chooses what pi
 * makes of the file: a transcript carrying a valid header and payload on lines pi's parser DROPS is
 * delivered by the host every run while pi reports zero messages, so the counter reset every run and the
 * chain bound never fired -- measured, not theorised. The host's own decision to hand the file over is
 * the one fact in this exchange that nothing inside the container can influence.
 */
const RESUME_CHAIN_FILE = "resume-chain";
/**
 * How full the context was when the run that wrote this transcript ended, as `<tokens> <window>`. Both
 * numbers, not a precomputed percentage: the denominator is what makes the numerator readable later, and
 * an operator looking at a refusal should be able to see what it was judged against.
 *
 * Reported BY THE CONTAINER, which is the only place the number exists: pi computes it from the session
 * it is holding. That puts it at the same trust level as `turns` and `tokens`, and the residual is
 * recorded in OQ-003 rather than papered over -- there is no host-side alternative that is not equally
 * agent-influenced, since the transcript itself is agent-written.
 */
const CONTEXT_FILE = "context";
/**
 * The venue whose container produced the transcript beside it (issue #277): a backend name, one line.
 *
 * A SIDECAR, NOT KEY MATERIAL. `DES-SESSION-KEY-IS-DERIVED-NOT-INDEXED` makes the key a pure function of
 * (kind, repo, ref), and a venue in the key would fork a trigger moved between venues into a second lineage
 * that nothing ever sweeps. As a sidecar it GATES the one lineage instead: the move costs one cold start.
 *
 * ABSENT READS AS `UNATTRIBUTED_BACKEND`, never as the deployment default. Every transcript written before this
 * stamp existed ran on `local`, and the default is a setting that can move under it.
 */
const VENUE_FILE = "venue";
/**
 * The run that wrote the transcript beside it ended `awaiting-input` (REQ-AWAIT-INPUT, issue #625): it asked a person
 * a question and ended so that the next run on this key resumes with the answer. One line, the promotion's
 * `now()` in milliseconds. Keyed state written where the key already is, like `resume-chain`, so it is not the
 * index `DES-SESSION-KEY-IS-DERIVED-NOT-INDEXED` refuses: it answers one question about this key and nothing
 * looks it up by anything else. Written and REMOVED by promotion alone, under the promotion lock: a parked run
 * writes it, any other completed run on the key removes it, so it never outlives the transcript it describes.
 */
export const PARKED_FILE = "parked";
export const MODEL_SELECTION_FILE = "model-selection";
/**
 * Issue #1843: the talk of an agent that is not pi, beside the session file its run wrote in pi's form. The agent goes on from this one, which came from its own user and never went through the job's hands. Only a session such an agent wrote has one.
 */
export const AGENT_TALK_FILE = "agent-talk";
const AGENT_TALK_MAX_BYTES = 96 * 1024 * 1024;
/**
 * What wrote a session, in `PI_VERSION_FILE`: pi's version, or `antigravity@1.6.7`. No pi has such a version, so the one gate that every release has keeps each agent out of another's talk, and a newer version of it out of an older one's.
 */
export const talkStamp = (agent, piVersion) => (agent === undefined || agent === DEFAULT_AGENT ? piVersion : `${agent}@${TRIAL_AGENTS[agent]?.version ?? "unknown"}`);
/** The agent such a stamp names: pi for each that names no other. */
export const agentOfStamp = (stamp) => { const [name, version] = String(stamp ?? "").split("@"); return version !== undefined && AGENT_NAME_RE.test(name) ? name : DEFAULT_AGENT; };
/**
 * What the venue stamp reads while a promotion is swapping the transcript under it. It matches no venue:
 * parentheses are outside the charset every backend name is validated against (a test pins every name this
 * build knows to it), so a key left holding this cold-starts on every venue until a promotion completes.
 */
const VENUE_PENDING = "(pending)";

/**
 * Per-promotion suffix for the transcript's in-flight copy, paired with the pid.
 *
 * The tmp name USED to be a fixed `<canonical>.incoming`, which was self-cleaning and harmless while the
 * per-key lock guaranteed one writer. The stale-lock takeover concedes a window with two, and a SHARED tmp
 * path voids exactly the atomicity the swap exists for: B's unlink removes A's in-flight copy, B's copy
 * replaces it, and whichever renames second can put the other's half-written file at the canonical path --
 * an agent handed a truncated conversation with no gate able to see it. `triggers-file.mjs` learned this
 * on `triggers.json` and its `tmpPathFor` says the same thing.
 *
 * RANDOM BYTES, not just a pid and a counter, and the pid is why: two workers can share one. Two
 * containers where node is pid 1, or two hosts on one shared `PI_SESSIONS_DIR` -- which is the very
 * `OQ-031` shape the takeover's own skew analysis invokes -- produce byte-identical `<canonical>.1.0.incoming`
 * names, measured, and a shared destination does tear (two processes copying 4 MiB to one path mixed both
 * writers' bytes in 1 sample of 110). A pid-and-counter name separates two promotions inside ONE process,
 * which is the one case that cannot happen, and leaves the case that can. The random half is what actually
 * separates writers; the pid and counter stay because they make a straggler attributable.
 *
 * The cost is that a crash between the copy and the rename leaves a uniquely named straggler instead of one
 * the next promotion overwrites; the reaper's recursive sweep of the key takes it with everything else --
 * except under `PI_SESSIONS_TTL_DAYS=0`, where that sweep does not run at all, so stragglers accumulate
 * there where the old shared name was self-cleaning. The same TTL-0 caveat the lock's takeover carries.
 *
 * The SIDECAR temps keep the shared name deliberately, and the asymmetry is the point rather than an
 * oversight: a sidecar's worst case under a concurrent writer is a missing or half-written sidecar, and
 * every one of those reads back as `null` and produces a cold start, which this store already treats as
 * the safe outcome. The transcript's worst case is a corrupt transcript, which it does not.
 */
let tmpSeq = 0;

/**
 * A promotion lock older than this is a crashed writer's, not a live one's.
 *
 * `triggers-file.mjs` holds the same idiom at ten seconds; this is 360 times that, because the work under
 * the two locks is not comparable. A trigger write is a read, one mutate and two syscalls. A
 * promotion is a COPY of the container's transcript -- up to `PI_SESSION_MAX_BYTES`, 8 MiB by default --
 * plus a rename and four small sidecar writes.
 *
 * AN ASSERTION ABOUT STORAGE, NOT A DERIVATION, and said plainly because `PI_SESSION_MAX_BYTES=0` is a
 * supported setting and there is then no configured bound to derive from. An hour covers roughly three
 * gigabytes at a megabyte a second, which is a slower store than anything this project will meet.
 *
 * WHAT MAKES A GENEROUS NUMBER THE RIGHT TRADE IS THE ASYMMETRY. Too short steals a LIVE writer's lock,
 * and with the release-by-path residual below that degrades into the lock being functionally absent. Too
 * long only delays recovery on a key nobody is watching, at one extra cold start per job until it passes.
 *
 * A CONSTANT RATHER THAN A KNOB, on triggers-file's precedent: the one value an operator would reach for
 * is zero, and zero here means no lock at all.
 */
const LOCK_STALE_MS = 3_600_000;
/** Every sidecar format is a handful of bytes. Generous, and still nowhere near a job's wall clock. */
const SIDECAR_MAX_BYTES = 4096;
/**
 * The host-effective provider and model as one token, or null when the job names neither.
 *
 * CONSERVATIVE BY CONSTRUCTION: the sidecar is whitespace-delimited, so a value carrying a space would
 * split the record and be read back as a different field. Rather than escape, refuse: a provider or model
 * that fails the run record's own id rule (MODEL_REF_PATTERN, model-ref.mjs) is no identity, and no
 * identity means the reading stays usable rather than being thrown away.
 *
 * Each HALF is held to that rule, not the joined string, so this cannot drift from the record's charset
 * again: it used to carry its own copy of the record's old pattern, and when issues #501/#502 widened the
 * record to admit `@cf/...` and `~alias` ids, a job on one of those got no stamp and its reading was used
 * for any other model on the same key. The old 128-character cap on the joined id was never load-bearing:
 * the reader splits on whitespace and compares the whole token, and the sidecar is bounded by
 * SIDECAR_MAX_BYTES; two 64-character halves make at most 129.
 */
function modelIdentity(job) {
	const provider = typeof job?.provider === "string" ? job.provider : "";
	const model = typeof job?.model === "string" ? job.model : "";
	if (provider === "" || model === "") return null;
	// Lowercased first, the same normalisation the run record's own model ids get, so a trigger written
	// `Claude-Sonnet` and one written `claude-sonnet` are one model rather than two -- and so that a
	// perfectly ordinary id does not fall out of the charset below and silently stop stamping.
	const lowerProvider = provider.toLowerCase();
	const lowerModel = model.toLowerCase();
	if (!MODEL_REF_PATTERN.test(lowerProvider) || !MODEL_REF_PATTERN.test(lowerModel)) return null;
	return `${lowerProvider}/${lowerModel}`;
}

/**
 * A venue name as the store handles it: a non-empty string, else `null`. A promotion stamps `String(venue)`,
 * and `String(undefined)` is the word `undefined`, which is a valid-looking name; normalising first means a
 * session with no resolvable venue is stamped with nothing rather than with that.
 */
function normaliseVenue(venue) {
	return typeof venue === "string" && venue !== "" ? venue : null;
}

/**
 * Read-path outcomes. Every one is a named cold start rather than a bare `false`: a feature that fails
 * open is otherwise indistinguishable from a feature nobody switched on, which is precisely how "we
 * never resumed once in three months" goes unnoticed.
 */
const COLD = (reason) => ({ resume: false, reason, bytes: null });

/**
 * The text pi 0.99.1 puts around a model's words in a compaction summary (issue #535). pi's `compact()`
 * joins a split turn's two summaries with SPLIT_TURN_MARKER (`compaction.js`), and then appends the files
 * the folded turns read and changed (`formatFileOperations`, `utils.js`). None of it is the model's, so
 * none of it counts as a summary. A pin bump that rewords either is held by the runner's integration test
 * (`compaction-refused.integration.test.mjs`), which feeds pi's own output through this check.
 */
const SPLIT_TURN_MARKER = "\n\n---\n\n**Turn Context (split turn):**\n\n";
/**
 * pi's two lists, in the REVERSE of the order `formatFileOperations` appends them (read, then modified), because
 * they are taken off the end. Each is `\n\n<tag>\n...\n</tag>`, and either may be absent.
 */
const FILE_LIST_TAGS_FROM_END = ["modified-files", "read-files"];

/**
 * pi's exact file-list suffix for the lists a compaction entry records in `details`, or null when `details`
 * does not hold two lists of strings. The same text pi's `formatFileOperations` builds (utils.js, held to it
 * by the runner's integration test): each non-empty list as `<tag>\n<path per line>\n</tag>`, read first,
 * joined by a blank line, and the whole led by one. No lists is the empty string.
 */
export function fileListSuffix(details) {
	const read = details?.readFiles;
	const modified = details?.modifiedFiles;
	const strings = (list) => Array.isArray(list) && list.every((item) => typeof item === "string");
	if (!strings(read) || !strings(modified)) return null;
	const sections = [];
	if (read.length > 0) sections.push(`<read-files>\n${read.join("\n")}\n</read-files>`);
	if (modified.length > 0) sections.push(`<modified-files>\n${modified.join("\n")}\n</modified-files>`);
	return sections.length === 0 ? "" : `\n\n${sections.join("\n\n")}`;
}

/**
 * Whether a compaction summary holds nothing the model wrote, so a resumed session would go on without
 * the turns it replaced.
 *
 * pi writes a refused summarization call as an EMPTY summary, not as a failed compaction: the runner's
 * hard stop is `stopReason: "aborted"`, and pi rejects only `"error"` and `"length"`. Three shapes were
 * measured at the pin, each optionally followed by the file lists:
 *   - `""`, when the cut fell on a user message and the one call was refused;
 *   - `"\n\n---\n\n**Turn Context (split turn):**\n\n"`, a split turn whose two calls were both refused;
 *   - `"No prior history." + marker`, a split turn with no history to summarise and its one call refused.
 * So the check strips pi's file lists from the END only (exactly, from the entry's `details`, when it has
 * them), splits on the LAST marker, and calls the summary empty when ANY part is blank. A summary of the history with no summary of the split turn still lost that
 * turn's opening. The last marker, because the history part can be a previous summary that holds a marker of
 * its own.
 *
 * A summary that is not a string is empty: an entry with no summary carries none. Whitespace is blank, so
 * a provider that answered a summary with only a newline is caught too.
 */
export function compactionSummaryIsEmpty(summary, details) {
	if (typeof summary !== "string") return true;
	let text = summary;
	// FIRST CHOICE: the entry's own `details` say which files pi listed, so the exact suffix pi appended is
	// rebuilt and taken off with one `endsWith`. That is the only strip a path cannot fool: pi copies a
	// tool call's path verbatim, so a path holding a list header would misplace any search for one.
	const exact = fileListSuffix(details);
	if (exact !== null && text.endsWith(exact)) {
		text = text.slice(0, text.length - exact.length);
	} else {
		// FALLBACK, for an entry with no usable `details`: pi appends at most two lists, read then modified, so
		// they come off the END, modified first, each at most once. A list is taken only when the text ENDS in
		// its closer, and from that list's LAST opener: nothing before it is searched, so a list the model
		// quoted mid-text, or one inside a previous summary that pi reused as a split turn's history, is never
		// taken for pi's own. Linear, with no regular expression.
		for (const tag of FILE_LIST_TAGS_FROM_END) {
			if (!text.endsWith(`\n</${tag}>`)) continue;
			const open = text.lastIndexOf(`\n\n<${tag}>\n`);
			if (open !== -1) text = text.slice(0, open);
		}
	}
	const at = text.lastIndexOf(SPLIT_TURN_MARKER);
	const parts = at === -1 ? [text] : [text.slice(0, at), text.slice(at + SPLIT_TURN_MARKER.length)];
	return parts.some((part) => part.trim() === "");
}

/**
 * Whether a transcript holds ANY compaction whose summary is empty (issue #535).
 *
 * Any, not only the last. A later compaction is built on the earlier one's summary, so an empty one
 * anywhere means the turns it replaced are gone from every summary after it. A compaction on a branch
 * the session has left is judged too; that can only cost a cold start, the safe direction.
 *
 * A line is parsed only when it names `"compaction"` at all, and a line that does not parse is skipped,
 * as pi's own reader skips it. Never throws.
 */
export function hasEmptyCompaction(transcript) {
	if (typeof transcript !== "string") return false;
	for (const line of transcript.split("\n")) {
		if (!line.includes('"compaction"')) continue;
		let entry;
		try {
			entry = JSON.parse(line);
		} catch {
			continue;
		}
		if (entry?.type === "compaction" && compactionSummaryIsEmpty(entry.summary, entry.details)) return true;
	}
	return false;
}

export function makeSessionStore({
	sessionsDir,
	ttlDays,
	maxBytes,
	maxAgeDays = 0,
	maxResumeChain = 0,
	maxContextPct = null,
	remove = rm,
	// The deployment's default venue, `PI_BACKENDS[0]`, for a job that names none (#277). `null` is a
	// dependency-injection seam, and a job whose venue cannot be resolved never resumes.
	defaultBackend = null,
	log = () => {},
	now = () => Date.now(),
	fs = { copyFileSync, fstatSync, lstatSync, mkdirSync, openSync, closeSync, readSync, readFileSync, readdirSync, renameSync, rmSync, unlinkSync, writeFileSync },
}) {
	const retire = makeRetentionRemover({ fs, remove, now });
	/**
	 * Stage this job's /session directory and decide whether it resumes.
	 *
	 * @param {object} job - the job data.
	 * @param {object} opts - `{ jobDir, resolved, piVersion }`. `resolved` is `{ headRef, headRepo }` from
	 *   the FORGE API for a pull/merge-request target; `piVersion` is the job image's declared version.
	 * @returns {object|null} `{ hostDir, resume, reason, bytes, key }`, or `null` when this job gets no
	 *   /session mount at all (unarmed, or no key) -- which is byte-identical to a pre-feature job.
	 */
	function resolveSession(job, { jobDir, resolved = {}, piVersion = null } = {}) {
		// Declared outside the try so a fault can take back what this call staged (below).
		let hostDir = null;
		try {
			// Unreachable in a wired worker, and deliberately kept: resolveSession is only ever called for a
			// job that armed run.resume (prepare-github.mjs), and processor.mjs refuses exactly that job
			// pre-spend when this is null -- the `sessions-dir-unset` policy return. This stays as the
			// DI-seam backstop, because both the store and the preparer are injected and neither can assume
			// the caller came through that gate; a null here is the same no-mount, nothing-written shape a
			// pre-feature job had.
			if (!sessionsDir) return null;
			const key = sessionKeyFor(job, resolved);
			// No key is not a failure and not a degradation: this job has no durable identity (a fork PR, a
			// CLI run, an unresolvable head ref), so it gets no mount and no transcript on disk.
			if (key === null) return null;

			// The model this job will actually run, for the context bound. A key is (kind, repo, ref) and
			// carries NO model, so two triggers on one issue can name different ones, and the same token
			// count is 78% of a 32k window and 2.5% of a 1M one. Carried on the session object rather than
			// read again at promote time, so the reading is stamped with the model that produced it.
			const modelId = modelIdentity(job);
			// The venue this job will run in, resolved exactly as the registry dispatches it (#277). Carried on
			// the session like `modelId`, so the promotion stamps the venue that produced the transcript rather
			// than re-deriving one later.
			const venue = normaliseVenue(resolveBackendName(job, defaultBackend));
			hostDir = join(jobDir, "session");
			const staged = join(hostDir, SESSION_FILE_NAME);
			fs.mkdirSync(hostDir, { recursive: true, mode: 0o700 });

			// The identity is split off the verdict rather than carried on it: this return is spread onto the
			// session object the processor holds for the WHOLE run, and an inode number is bookkeeping for the
			// next few lines, not state a promotion an hour later should be able to read.
			const { ident: judged = null, dirIdent: judgedDir = null, ...judgedVerdict } = readCanonical(key, talkStamp(job.agent, piVersion), modelId, venue);
			let verdict = judgedVerdict;
			// Without its own talk another agent can't go on, though the file in pi's form is there.
			const other = job.agent !== undefined && job.agent !== DEFAULT_AGENT, agentTalk = other && verdict.resume ? readAgentTalk(key, job.agent, judged) : null;
			if (other && verdict.resume && agentTalk === null) verdict = COLD("agent-talk-missing");
			if (verdict.resume) {
				// THE BYTES COME OFF THE DESCRIPTOR THAT WAS JUDGED, never off the path a second time.
				//
				// The gates above ran by PATH, and so did this copy until issue #375's gate round: it was
				// `copyFileSync(canonicalFile(key), staged)` followed by re-checks that also re-resolved the path.
				// Every one of those resolutions is a separate walk of the same name, so an attacker who is a
				// symlink DURING the copy and the original directory again before the re-check matched all three
				// arms while the bytes came from somewhere else entirely. Measured on the pre-fix code by a plain
				// second process doing rename/symlink/rename in a loop: 195 of 757 successful resumes in the
				// review round's own harness, and 23 of 654 in a 90-second run of this file's, staged an
				// attacker's transcript and reported `resumed`. The same shape one level down -- the
				// A, B, A round trip on `current.jsonl` itself -- is what this contract used to state as a
				// residual the identity re-check could only shrink.
				//
				// One `open` answers both. The descriptor is bound to the inode at the instant it is taken, so
				// `fstat` on it cannot be lied to by a later swap, and bytes read from it cannot come from a file
				// that replaced the name afterwards. What a swap can still do is make this refuse: the identity
				// will not match what the gates judged, and the job cold-starts, which is the safe direction.
				//
				// Streamed in bounded chunks rather than read whole: `PI_SESSION_MAX_BYTES` defaults to 8 MiB but
				// `0` means NO CAP, and buffering an uncapped transcript into memory to copy it would be a new
				// way to hurt a host that the old `copyFileSync` never had.
				let fd = null;
				try {
					fd = fs.openSync(canonicalFile(key), "r");
					const opened = identityOf(fs.fstatSync(fd));
					// TWO CHECKS, and neither subsumes the other. The gate round proved that the hard way, twice.
					//
					// The DESCRIPTOR check says the bytes about to be staged come off the inode this open took,
					// and nothing can re-point it afterwards. It is what closes the A, B, A across the copy.
					//
					// The BY-PATH check after the copy says the name still resolves to the file the GATES judged.
					// It is what the descriptor cannot say: every gate above ran by path, so a link planted after
					// the first of those lstats has the whole ladder judge the attacker's files, and then the
					// descriptor agrees with a `judged` that is already the attacker's. Dropping this check for
					// one round reintroduced exactly that (measured: 2 attacker transcripts staged in 16,594
					// resumes, where the by-path version staged none), and it is also what keeps the venue arm
					// reachable: a promotion that wrote its `(pending)` sentinel and has not yet swapped moves no
					// identity at all, so an identity-gated ladder never asks about it.
					const swapped = () => {
						const dirNow = inspectKeyDir(key);
						return dirNow.reason === "key-not-a-directory"
							? "key-not-a-directory"
							: dirNow.ident !== judgedDir
								? "transcript-replaced" // another REAL directory at the name: the gates judged its files
								: readVenue(key) !== venue
									? "venue-changed"
									: readIdentity(canonicalFile(key)) !== judged
										? "transcript-replaced"
										: null;
					};
					// VENUE FIRST inside `swapped()`, as it has been since #277: a cross-venue promotion trips
					// both and `venue-changed` names WHY where `transcript-replaced` only says something moved.
					// The directory arm is ahead of both (issue #375), because a name that is not a directory is
					// neither a venue move nor a swap.
					const raced = opened !== judged ? (swapped() ?? "transcript-replaced") : null;
					if (raced !== null) {
						// A 0-byte staged file, the shape every cold start gets. If emptying fails, the catch
						// below removes the staged directory rather than leave a copy behind.
						fs.writeFileSync(staged, "");
						verdict = COLD(raced);
					} else {
						copyFromDescriptor(fd, staged, verdict.bytes);
						const after = swapped();
						if (after !== null) {
							fs.writeFileSync(staged, "");
							verdict = COLD(after);
						}
					}
				} finally {
					if (fd !== null) fs.closeSync(fd);
				}
			} else {
				// A 0-BYTE FILE, not an absent one. pi's setSessionFile then takes its empty-file branch and
				// writes its own header at this exact path, which marks the manager flushed -- so _persist
				// never reaches its openSync(path, "wx"), and the EEXIST race stops being a race. The host
				// never has to know pi's file format to get that.
				fs.writeFileSync(staged, "");
			}
			log("session_resolved", { key, resume: verdict.resume, reason: verdict.reason });
			// Bind answer lineage to the descriptor's transcript, not an earlier park lookup. Another flow on
			// this issue may have promoted a different park while this job was passing its admission gates.
			const parkedSource = verdict.resume ? readBoundParkedSource(key, judged) : null;
			const binding = job.modelSelectionContinuation ? readModelSelectionBinding(job, { sessionKey: key, required: true }) : null;
			const modelSelectionBound = !job.modelSelectionContinuation || verdict.resume && binding?.ref === job.modelSelectionContinuation.ref && binding?.transcriptIdentity === judged && binding?.transcriptIdentity === job.modelSelectionContinuation.transcriptIdentity
				&& binding?.parkedSource?.runId === job.modelSelectionContinuation.parkedSource?.runId && binding?.parkedSource?.at === job.modelSelectionContinuation.parkedSource?.at
				&& binding?.billing === job.modelSelectionContinuation.billing && binding?.binding === job.modelSelectionContinuation.binding;
			return { hostDir, key, modelId, venue, ...verdict, ...(other ? { agent: job.agent, agentTalk: verdict.resume ? agentTalk : null } : {}), ...(parkedSource ? { parkedSource } : {}), ...(job.modelSelectionContinuation ? { modelSelectionBound } : {}) };
		} catch (err) {
			// A history fault must never fail the prepare that asked.
			log("session_store_failed", { phase: "resolve", reason: err?.message });
			// `null` means NO MOUNT AND NOTHING WRITTEN, so make the second half true, best effort. A fault after
			// the copy -- a partial copy, or the venue re-check failing to empty a transcript another venue just
			// promoted (#277) -- would otherwise leave that file under the job dir, which is mounted `/job:ro`:
			// no `/session`, but the transcript readable at `/job/session/current.jsonl` all the same.
			if (hostDir !== null) {
				try {
					fs.rmSync(hostDir, { recursive: true, force: true });
				} catch {
					// If this fails too, the copy stays under the job dir, which the container mounts before
					// teardown removes it. Two consecutive disk faults on one path; nothing further to try.
				}
			}
			return null;
		}
	}

	/**
	 * Promote the container's transcript back into the store. Called ONLY for a `completed` exit.
	 *
	 * Validates the agent's output before it becomes an input to a future job, then swaps it in under an
	 * exclusive per-key lock. A job that cannot take the lock discards rather than clobbers: two jobs on
	 * one key is a real shape (REQ-QUEUE-BURST-NO-DROP), and last-write-wins there would interleave two
	 * agents' turns into one transcript.
	 */
	/**
	 * Take the per-key promotion lock, with ONE stale takeover. Returns `{ fd }`, or `{ locked: true }` when
	 * a LIVE writer holds it. Throws only for non-EEXIST failures, which is the doctrine this call site
	 * already carried: a read-only directory, a full disk or a vanished store all fail to create the lock
	 * too, and reporting those as `locked` sends an operator hunting a stuck file that does not exist.
	 *
	 * WITHOUT THIS, A PROCESS KILLED INSIDE THE LOCK WEDGED THE KEY FOREVER (issue #336). Later promotions
	 * reported `locked` until the reaper swept the key, and the reaper keys on the TRANSCRIPT's mtime: a key
	 * whose first promotion died before any transcript landed had none to key on, and with
	 * `PI_SESSIONS_TTL_DAYS=0` the reaper does not run at all. A takeover works in both of those, which is
	 * why it is the primary fix and the reaper's own repair is the secondary one.
	 *
	 * `lstatSync`, never `statSync`. The injected `fs` deliberately carries no `statSync`, this module's
	 * whole doctrine is lstat-in-a-key-directory, and a DANGLING link planted at this name throws ENOENT
	 * under `stat` on every attempt, which is the same wedge in a different coat.
	 *
	 * TWO DIFFERENT CLOCKS, and the comparison is between them: `now()` is this process's, `mtimeMs` is the
	 * FILESYSTEM's, which on a network mount is a server's. `OQ-031` already records two hosts sharing one
	 * working tree as a live hazard, and a shared `PI_SESSIONS_DIR` is exactly that shape. Both signs of the
	 * skew are bad, and differently. A server more than `LOCK_STALE_MS` BEHIND makes every live lock read as
	 * stale, so the takeover fires on every attempt and the conceded double-take window stops being rare;
	 * worse, `releaseLock` unlinks by PATH rather than by fd, so once A's lock is stolen A's release deletes
	 * B's. A server AHEAD makes the difference negative, so a genuinely crashed writer's lock is NEVER
	 * swept -- which is precisely today's behaviour, so under that skew this degrades to the status quo
	 * rather than to something worse. Nothing here closes either; `triggers-file.mjs` states the same pair.
	 */
	function takeLock(dir, key) {
		const lock = join(dir, LOCK_FILE);
		let sweptAgeMs = null;
		for (let attempt = 0; attempt < 2; attempt++) {
			try {
				const fd = fs.openSync(lock, "wx"); // exclusive create IS the lock; no daemon, no lease
				// Logged only AFTER the retake create SUCCEEDED. The unlink alone proves nothing, since a rival
				// sweeper can win the recreate race, and a takeover line for a lock we did not get would send an
				// operator reading a history that never happened.
				if (sweptAgeMs !== null) log("session_lock_stale_taken", { key, ageMs: sweptAgeMs });
				return { fd };
			} catch (err) {
				if (err?.code !== "EEXIST") throw err;
				let mtimeMs;
				try {
					mtimeMs = fs.lstatSync(lock).mtimeMs;
				} catch {
					// Released between our open and our stat: the next create answers.
					continue;
				}
				if (now() - mtimeMs <= LOCK_STALE_MS) return { locked: true };
				try {
					fs.unlinkSync(lock);
				} catch {
					// Someone else swept it first; the retry create answers who won.
				}
				sweptAgeMs = Math.round(now() - mtimeMs);
			}
		}
		return { locked: true };
	}

	/**
	 * Make the key directory, or answer that the name is not one (issue #375). The write-side twin of
	 * `inspectKeyDir`, separate because it CREATES: the read path must never make a directory for a key it is
	 * only asking about.
	 *
	 * An lstat that fails with anything but ENOENT is re-thrown, which the outer catch reports as
	 * `promote-failed`: a disk fault is not evidence about the shape of the name, and reporting it as one
	 * would send an operator hunting a symlink that does not exist. That is `takeLock`'s doctrine one step
	 * earlier.
	 */
	function ensureKeyDir(dir) {
		let st = null;
		try {
			st = fs.lstatSync(dir);
		} catch (err) {
			if (err?.code !== "ENOENT") throw err;
		}
		if (st === null) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			st = fs.lstatSync(dir); // the second lstat: a link planted between the two is caught here
		}
		return st.isDirectory() ? `${st.dev}:${st.ino}` : null;
	}

	function promoteSession(session, { piVersion = null, agentTalk = null, context = null, parked = false, parkedSource = null, modelSelectionRef = null, modelSelectionBilling = null, modelSelectionBinding = null } = {}) {
		// The second DI-seam backstop, and unreachable for the same reason as the `!sessionsDir` return
		// above: sessionKeyFor is total and binary (null, or 32 hex chars), so resolveSession returns null
		// rather than a keyless session, and processor.mjs only calls this when prepare handed it one. Kept
		// because the store and the preparer are separately injected and neither can assume the other. It is
		// NOT in INT-RUN-HISTORY-FILE-CONTRACT's session.reason enum, deliberately: a token no wired worker
		// can emit does not belong in the record's vocabulary, and `promote-failed` below does.
		if (!session?.key) return { promoted: false, reason: "no-key" };
		try {
			const staged = join(session.hostDir, SESSION_FILE_NAME);
			const check = inspectFile(staged);
			if (!check.ok) {
				log("session_promote_skipped", { key: session.key, reason: check.reason });
				return { promoted: false, reason: check.reason };
			}

			const dir = keyDir(session.key);
			if (!ensureForkParents(session.key)) return { promoted: false, reason: "key-not-a-directory" };
			// LSTAT BEFORE CREATE, and again after (issue #375). Recursive `mkdir` succeeds silently on an
			// existing link to a directory, so asking it first and checking afterwards would accept exactly the
			// shape this refuses; asking first means nothing already at the name is ever handed to `mkdir` at all,
			// and the outcome does not depend on how `mkdir` treats a link, a file or a dangling link. Placed
			// BEFORE `takeLock`, so a refused promotion never creates a lock file through a link either.
			//
			// The entry is NOT removed. It is not ours: this store creates key directories and nothing else, so
			// whatever is sitting there was put there by an operator or by an attacker, and a sweep that deletes
			// either is a worse answer than a refusal an operator can read. The key stays cold until they clear
			// it, which is the loud direction.
			const madeDir = ensureKeyDir(dir);
			if (madeDir === null) {
				log("session_promote_skipped", { key: session.key, reason: "key-not-a-directory" });
				return { promoted: false, reason: "key-not-a-directory" };
			}
			// Is the key directory still the one `ensureKeyDir` made or found? SHAPE ALONE IS NOT ENOUGH, and
			// the gate round proved it: a swap to another REAL directory passed a shape-only re-check and the
			// promotion wrote the transcript and all four sidecars into it while reporting `promoted: true`.
			const sameDir = () => inspectKeyDir(session.key).ident === madeDir;

			const lock = join(dir, LOCK_FILE);
			// `locked` still means a LIVE writer and nothing else. A lock older than any plausible promotion is
			// taken over rather than believed (see `takeLock`); anything that is not EEXIST still falls through
			// to the outer catch and reports `promote-failed`, which is what actually happened.
			const taken = takeLock(dir, session.key);
			if (taken.locked) {
				log("session_promote_skipped", { key: session.key, reason: "locked" });
				return { promoted: false, reason: "locked" };
			}
			const fd = taken.fd;
			try {
				// RE-CHECKED UNDER THE LOCK (issue #375's gate round). `ensureKeyDir` ran before the lock, so a
				// link swapped in between the two would take every write below it outside the store: measured on
				// the first draft, the transcript and all four sidecars landed in the attacker's directory and
				// the promotion still reported `promoted: true`. Asking again here closes that segment, and
				// costs one lstat on a path already in the page cache.
				//
				// It does NOT close the whole window, and the residual is stated rather than implied: a swap
				// after THIS check still redirects the writes, because Node exposes no `openat`/`renameat` and
				// every write below therefore resolves the name again. What the re-check after the swap does is
				// make that case reportable rather than silent.
				//
				// What the refusal costs where the swap landed after the lock was taken: the lock file is in the
				// REAL key and `releaseLock` unlinks by path, which now resolves elsewhere, so the real key keeps
				// a lock nobody holds and the next promotions report `locked` until the staleness takeover sweeps
				// it an hour later. That is the same unlink-by-path residual `takeLock` already states for a
				// takeover, reached by a different route, and it is the honest cost of refusing here rather than
				// writing into whatever the name now points at.
				if (!sameDir()) {
					log("session_promote_skipped", { key: session.key, reason: "key-not-a-directory" });
					return { promoted: false, reason: "key-not-a-directory" };
				}
				// Atomic swap: a reader either sees the old file or the new one, never a half-written one.
				// PER WRITER (see `tmpSeq`), not the fixed `.incoming` this shared before the lock could be taken
				// over. The random half is what separates two writers; the pid and counter are there to make a
				// straggler attributable, and neither is a writer identity on its own. The removal below stays
				// regardless: a name that is hard to guess is not a name that cannot be guessed.
				const tmp = `${canonicalFile(session.key)}.${process.pid}.${tmpSeq++}.${randomBytes(6).toString("hex")}.incoming`;
				// `copyFileSync` follows a link at the DESTINATION, so anything left at this name would receive
				// the whole transcript. `removeTemp` takes every shape; see its own comment for why one call
				// could not.
				removeTemp(tmp);
				fs.copyFileSync(staged, tmp);
				// THE VENUE STAMP IS INVALIDATED BEFORE THE SWAP, and fatally (#277). Removing a stamp does not
				// invalidate it, because an absent stamp reads as `local`; stamping only after the rename would
				// leave a window, and a failed post-swap write a permanent state, in which one venue's transcript
				// sits under another venue's stamp and the next job there resumes it. So every promotion first
				// writes a stamp no venue matches. If that write fails, nothing has been swapped and the outer
				// catch reports `promote-failed`; if the process dies after it, the key cold-starts everywhere
				// until a promotion completes. A process KILLED inside this lock also leaks the lock itself, as it
				// always has -- but it no longer wedges the key in the shapes that used to be permanent: the next
				// promotion takes a lock older than `LOCK_STALE_MS` over, and the reaper reaches a key with no
				// transcript through the directory's own mtime (issue #336). A lock whose mtime is in the FUTURE is
				// still never stale, so under `PI_SESSIONS_TTL_DAYS=0` such a key stays wedged. Unconditional rather than only
				// on a venue change, so the decision needs no read of the stamp under the lock and there is no
				// branch to get wrong.
				replaceSidecar(dir, VENUE_FILE, VENUE_PENDING);
				// The temp's identity, read BEFORE the rename, is what makes the A, B, A reportable (issue #390).
				// `rename` preserves the inode, so after a rename that landed where it was meant to, the canonical
				// name holds THIS file. If the directory was swapped for the rename and swapped back afterwards,
				// the canonical name resolves into the real key again and holds its OLD transcript, or nothing --
				// a different inode either way. That is a fact the shape re-check below cannot see, because by
				// then the shape is right again.
				const tmpIdent = readIdentity(tmp);
				fs.renameSync(tmp, canonicalFile(session.key));
				// DETECTION for the segment prevention cannot reach (issue #375's gate round). A link swapped in
				// after the check above takes this rename and every sidecar write with it, and the old code then
				// reported `promoted: true` for a transcript that landed outside the store: the operator's record
				// said the next run would resume work that is not there. This cannot undo the write, the bytes
				// being already wherever the name pointed, and it catches such a swap only while it is STILL
				// STANDING here.
				if (!sameDir()) {
					log("session_promote_skipped", { key: session.key, reason: "key-not-a-directory" });
					return { promoted: false, reason: "key-not-a-directory" };
				}
				// AND THE A, B, A, which the check above cannot see because by then the shape is right again
				// (issue #390). Measured with a deterministic probe before this existed: `{"promoted":true,
				// "reason":"promoted"}` with the transcript in the attacker's directory and the real key holding
				// only `pi-version`, `resume-chain` and `venue` -- the next job on that key cold-starts as
				// `absent` while the record says the work was promoted, which is the silent no-op `AGENTS.md`
				// calls the worst outcome available. A 45 second unsynchronised live race did not hit the exact
				// ordering (16,591 promotions, 3 refusals, 0 lies), so this is a deterministic-window finding
				// rather than a frequent one, and its precondition is the one the whole store concedes: write
				// access to `PI_SESSIONS_DIR`.
				//
				// DETECTION, NOT PREVENTION, like its neighbour: the bytes are already wherever the name pointed
				// and nothing here can recall them. What it buys is that the RECORD stops claiming otherwise.
				// A shape-only comparison would not do it -- the round that added the checks above proved a swap
				// to another REAL directory passes one -- so this compares the inode the rename preserved.
				if (tmpIdent === null || readIdentity(canonicalFile(session.key)) !== tmpIdent) {
					log("session_promote_skipped", { key: session.key, reason: "transcript-diverted" });
					return { promoted: false, reason: "transcript-diverted" };
				}
				// The real stamp FIRST of the post-swap writes, and the ordering is the contract. It is the only one
				// whose absence MISATTRIBUTES rather than cold-starts: between the rename and this write the key reads
				// `(pending)` and cold-starts on every venue, so every write placed ahead of it lengthens that window,
				// and `pi-version`, the chain counter and the context reading all degrade to a cold start instead.
				// (It used to be ordered ahead of the pi-version write because THAT write could throw. It no longer
				// can, and the ordering that survives is this one.) A session with no venue (a DI seam) leaves the
				// sentinel on purpose: no stamp is better than a guessed one.
				const venue = normaliseVenue(session.venue);
				if (venue !== null) writeSidecar(dir, VENUE_FILE, session.key, venue);
				// THROUGH `writeSidecar` like every other sidecar (issue #336). It was the one plain write left, and
				// it carried both halves of that exception: `writeFileSync` FOLLOWS a link, so a symlink planted at
				// this name -- at a path anyone who knows the repository and the branch can compute -- turned a
				// promotion into a truncating write of the link's target with the pi version as its payload; and it
				// sat inside the try, so a failure AFTER the swap reported `promote-failed` for a promotion that had
				// landed.
				//
				// A FAILED STAMP IS SAFE IN BOTH DIRECTIONS, which is why this one needs no sentinel of its own and
				// the venue stamp does. With no prior stamp the next read gets `null` and cold-starts. With one, it
				// survives beside the new transcript -- and it is still TRUE, because this job resumed only if that
				// stamp already matched its own image's pi, and a job runs one image. The remaining case, a job that
				// cold-started under a new pi and then failed this write, leaves the OLD version beside the new
				// transcript, and the next job on that image reads a mismatch and cold-starts. Stale-but-true, or a
				// cold start. Never a transcript resumed under a version that did not write it.
				//
				// `String(piVersion ?? "")` is load-bearing and must not be simplified to skipping the write: an empty
				// file is refused by `readSidecar`'s own size check and reads as `null`, so a promotion that knows no
				// version INVALIDATES the stamp. Skipping instead would leave a PREVIOUS version beside a transcript
				// written by an unknown pi, and the next matching job would resume it.
				writeSidecar(dir, PI_VERSION_FILE, session.key, String(talkStamp(session.agent, piVersion) ?? ""));
				// A talk that could not be kept leaves none, and the next run starts anew: an older one here would not know what this run did.
				removeSidecar(dir, AGENT_TALK_FILE, session.key);
				if (session.agent !== undefined && agentTalk !== null) writeSidecar(dir, AGENT_TALK_FILE, session.key, JSON.stringify({ v: 1, agent: session.agent, transcriptIdentity: readIdentity(canonicalFile(session.key)), talk: agentTalk }));
				// The chain and context sidecars, immediately after the swap and under the same lock. NOT part of
				// the swap itself, which is one rename and cannot be widened: what the lock buys them is that no
				// other job can interleave, and what the ordering buys them is that they never describe a
				// transcript older than the one now in place.
				//
				// EACH IS CAUGHT SEPARATELY, and that is not defensiveness for its own sake. These writes
				// run AFTER the transcript is already promoted, so letting one throw would return
				// `promote-failed` for a promotion that demonstrably happened -- a record that says the next
				// run will cold start when it will in fact resume, which is worse than the bookkeeping loss
				// it is reporting.
				writeSidecar(dir, RESUME_CHAIN_FILE, session.key, chainValue(session));
				writeContextSidecar(dir, session, context);
				// Bind the exact host-selected model to this promotion, never to agent-written transcript fields.
				if (parked && splitModelEntry(modelSelectionRef)) {
					writeSidecar(dir, MODEL_SELECTION_FILE, session.key, JSON.stringify({ version: 1, ref: modelSelectionRef, billing: modelSelectionBilling, binding: modelSelectionBinding, transcriptIdentity: readIdentity(canonicalFile(session.key)) }));
				} else removeSidecar(dir, MODEL_SELECTION_FILE, session.key);
				writeParkedSidecar(dir, session, parked, parkedSource);
			} finally {
				fs.closeSync(fd);
				try {
					fs.unlinkSync(lock);
				} catch {
					// A lock left behind here is taken over by the next promotion once it is stale (`takeLock`).
					// Logged, never thrown: the promotion itself succeeded.
					log("session_lock_stuck", { key: session.key });
				}
			}
			log("session_promoted", { key: session.key, bytes: check.bytes });
			return { promoted: true, reason: "promoted", bytes: check.bytes, ...(parked ? conversationEnd(staged) : {}) };
		} catch (err) {
			log("session_store_failed", { phase: "promote", reason: err?.message });
			return { promoted: false, reason: "promote-failed" };
		}
	}

	/**
	 * Issue #1470: until when a conversation saved just now can be resumed, `{ keptUntil }`, by the two clocks a later job asks:
	 * the time to live since it was saved, and the age since it began (`conversation-too-old`), whichever comes first. `{}` where
	 * neither bounds it, and where it is past one already or says no time, since the next job then starts without it whenever it
	 * comes. A To do that waits for a person is held no longer than this.
	 */
	function conversationEnd(file) {
		const at = now();
		const ends = ttlDays > 0 ? [at + ttlDays * 86400000] : [];
		if (maxAgeDays > 0) {
			let started = Number.NaN;
			let fd;
			try {
				// The header is the first line, and short; a transcript can be many megabytes.
				fd = fs.openSync(file, "r");
				const head = Buffer.alloc(8192);
				const read = fs.readSync(fd, head, 0, head.length, 0);
				started = Date.parse(JSON.parse(head.subarray(0, read).toString("utf8").split("\n", 1)[0]).timestamp);
			} catch {
				// no header to read: the next job starts without it
			} finally {
				if (fd !== undefined) fs.closeSync(fd);
			}
			ends.push(Number.isFinite(started) ? started + maxAgeDays * 86400000 : at);
		}
		const end = Math.floor(Math.min(...ends));
		return ends.length > 0 && end > at ? { keptUntil: end } : {};
	}

	/**
	 * The counter's next value. `session.resume` is the HOST's own decision to hand this key's transcript
	 * to a container, which is the only half of the exchange the container cannot influence; `resumed` (the
	 * container's verdict) is deliberately ignored for the counter and kept in the signature only because
	 * the record's own merge still wants it. A cold start resets, so a lineage always gets a fresh start
	 * from its next COMPLETED run -- a run that never completes promotes nothing and resets nothing, which
	 * is the safe direction: the key simply keeps cold-starting.
	 */
	function chainValue(session) {
		return String(session.resume === true ? readResumeChain(session.key) + 1 : 0);
	}

	/**
	 * One sidecar write. Two properties, both deliberate.
	 *
	 * **It cannot write THROUGH a link.** `writeFileSync` follows one, which would turn a planted symlink
	 * in a key directory into a truncating write of any worker-writable file, with the container's own
	 * integers as the payload. Writing a temp and renaming over the name replaces whatever is there --
	 * link included -- with a regular file, and never opens the link's target. The temp is unlinked first
	 * for the same reason, since a planted link at THAT name would be the same hole one step along. The
	 * read side's `lstat` guard is the other half of this; neither is sufficient alone.
	 *
	 * **It is never fatal.** This runs AFTER the transcript is already promoted, so throwing would return
	 * `promote-failed` for a promotion that demonstrably happened, telling an operator the next run will
	 * cold start when it will in fact resume. The bookkeeping loss is logged and the truth is kept.
	 */
	function removeSidecar(dir, name, key) {
		try { fs.unlinkSync(join(dir, name)); }
		catch (error) { if (error?.code !== "ENOENT") log("session_sidecar_failed", { key, file: name, reason: error?.code ?? "error" }); }
	}

	function writeSidecar(dir, name, key, value) {
		try {
			replaceSidecar(dir, name, value);
		} catch (err) {
			log("session_sidecar_failed", { key, file: name, reason: err?.message });
		}
	}

	/**
	 * Remove whatever is at a temp path, whatever SHAPE it has, before anything writes there.
	 *
	 * ONE RULE BECAUSE CHOOSING BETWEEN THE TWO CALLS WAS GOT WRONG TWICE, in opposite directions.
	 * `unlinkSync` alone cannot remove a DIRECTORY planted at the name, and at the venue sentinel -- the one
	 * sidecar write that is fatal -- that wedged every promotion on the key forever. `rmSync` alone does not
	 * remove a DANGLING SYMLINK: it resolves the path, finds nothing, and with `force` reports success while
	 * leaving the link (measured, and it is the same measurement the reaper's removal note records further down
	 * this file -- measured there for the reaper, and not carried here until it had cost a round). The next write then follows the surviving link and creates a file at its target, which
	 * is the write-through-a-link hole this whole series exists to close, and if that target is unreachable
	 * the write throws and the key is wedged again.
	 *
	 * So: `unlinkSync` first, which takes a file or a link INCLUDING a dangling one; then `rmSync` for the
	 * one shape it cannot take. A directory is removed with its subtree, which is bounded to a temp name
	 * inside the key directory and is the point rather than a side effect: nothing may be left at that name.
	 */
	function removeTemp(path) {
		try {
			fs.unlinkSync(path);
			return;
		} catch (err) {
			if (err?.code === "ENOENT") return; // absent is the desired state
		}
		try {
			fs.rmSync(path, { recursive: true, force: true });
		} catch {
			// Nothing further to try HERE, and the honest bound is worth stating: if both calls fail, anything
			// left at the name is still there and the write that follows may go THROUGH it. The only way both
			// fail is a key directory this process cannot write, and `takeLock`'s own exclusive create fails
			// first in that state, so a promotion never reaches here with it -- which is why this is a bound
			// rather than a hole.
		}
	}

	/**
	 * `writeSidecar`'s link-safe temp-and-rename, and it THROWS. For the one write whose failure must stop a
	 * promotion rather than be logged past it: the venue sentinel, which runs before the swap (#277).
	 */
	function replaceSidecar(dir, name, value) {
		const file = join(dir, name);
		const tmp = `${file}.incoming`;
		removeTemp(tmp);
		fs.writeFileSync(tmp, value, { mode: 0o600 });
		fs.renameSync(tmp, file);
	}

	/**
	 * The context sidecar, whose three cases are all different.
	 *
	 * A run that RESUMED and measured nothing keeps the previous reading: the transcript it promoted is
	 * the old one extended, so the last real measurement is the closest true statement available, and a
	 * zero would read as "the context emptied", which cannot have happened.
	 *
	 * A COLD START, though, promoted a transcript that shares nothing with the one the old reading
	 * described, so the reading must GO. Keeping it is what turned a single high measurement into a key
	 * that refused itself forever: the gate read a stale number, cold-started, and the cold start left the
	 * same number behind for the next run to read. That loop had no exit that did not involve deleting the
	 * store by hand.
	 */
	function writeContextSidecar(dir, session, context) {
		const file = join(dir, CONTEXT_FILE);
		if (session.resume !== true) {
			try {
				fs.unlinkSync(file);
			} catch {
				// Absent is the desired state, so failing to remove what is not there is success.
			}
			return;
		}
		if (!context) return;
		// The model rides along because the ratio is meaningless without it: a key is (kind, repo, ref) and
		// carries no model, so two triggers on one issue can run different ones, and 25k tokens is 78% of a
		// 32k window and 2.5% of a 1M one. A reading from another model is not a reading about this one.
		const stamp = session.modelId ? ` ${session.modelId}` : "";
		writeSidecar(dir, CONTEXT_FILE, session.key, `${context.tokens} ${context.window}${stamp}`);
	}

	// Issue #625: `parked` is set by a run that ended awaiting-input, and cleared by every other promotion, so the
	// marker always describes the transcript beside it. Caught like its siblings: the promotion already happened.
	// Issue #1470: a run that parked on a To do is marked as one (`todo: true`): its conversation waits for a person's report,
	// so it is bound to its model as any park's is, and no reply on the forge continues it (`isParked`).
	function writeParkedSidecar(dir, session, parked, parkedSource = null) {
		if (parked === true) {
			const at = now();
			const transcriptIdentity = readIdentity(canonicalFile(session.key));
			const source = transcriptIdentity && typeof parkedSource?.runId === "string" && /^[A-Za-z0-9._:-]{1,200}$/.test(parkedSource.runId) ? { v: 2, runId: parkedSource.runId, at, transcriptIdentity, ...(parkedSource.todo === true ? { todo: true } : {}) } : null;
			// With no source to name there is nothing to say it of, and a plain mark would let a reply take the To do for a question.
			if (source === null && parkedSource?.todo === true) return void removeSidecar(dir, PARKED_FILE, session.key);
			writeSidecar(dir, PARKED_FILE, session.key, source ? JSON.stringify(source) : String(at));
			return;
		}
		try {
			fs.unlinkSync(join(dir, PARKED_FILE));
		} catch {
			// Absent is the desired state, so failing to remove what is not there is success.
		}
	}

	function keyDir(key) {
		const fork = FORK_SESSION_KEY_PATTERN.exec(key);
		if (fork) return join(sessionsDir, fork[1], "forks", fork[2]);
		if (!SESSION_KEY_PATTERN.test(key)) throw new Error("invalid session key");
		return join(sessionsDir, key);
	}
	function forkParents(key) {
		const fork = FORK_SESSION_KEY_PATTERN.exec(key);
		return fork ? [join(sessionsDir, fork[1]), join(sessionsDir, fork[1], "forks")] : [];
	}
	function ensureForkParents(key) {
		for (const dir of forkParents(key)) if (ensureKeyDir(dir) === null) return false;
		return true;
	}
	function canonicalFile(key) {
		return join(keyDir(key), SESSION_FILE_NAME);
	}

	/**
	 * Copy an already-open transcript to `dest`, in bounded chunks, and never more than `bytes`.
	 *
	 * The source is a DESCRIPTOR rather than a path, which is the whole point (issue #375): the bytes a job
	 * resumes must come off the same inode the gates judged, and any second resolution of the name is a second
	 * chance for something else to be standing there. `copyFileSync` cannot take one, so this is the copy.
	 *
	 * BOUNDED BY THE JUDGED SIZE, not by what the file turns out to hold. `inspectFile` capped the size
	 * against `PI_SESSION_MAX_BYTES` and the record reports that number, and a transcript still being written
	 * grows between the two: measured on the first draft of this copy, a file growing under it staged 2,460,306
	 * bytes against a 1,000,000 cap while the record said 306. Reading exactly what was judged makes the cap
	 * and the record true again. A SHORT read is refused rather than truncated silently, because a transcript
	 * cut off mid-line is a transcript pi will reject anyway. What REFUSES either case is the by-path identity
	 * re-check in `resolveSession`, since a transcript that grew or shrank has an identity that moved; this
	 * bound is what stops an unbounded append from being read at all, and it is deliberately not the thing
	 * that decides the verdict. A short read therefore needs no flag of its own: the re-check has it.
	 *
	 * 64 KiB because it is one buffer per resume and a transcript is usually a few hundred KiB; the loop is
	 * what keeps an uncapped `PI_SESSION_MAX_BYTES` from becoming a memory bound.
	 *
	 * THREE EQUIVALENT MUTANTS LIVE IN THIS FUNCTION, recorded so the next reader does not re-derive them
	 * (issue #391), because the lines around them ARE pinned and the difference is not visible by reading:
	 *
	 *   - the buffer SIZING, `Math.min(64 * 1024, Math.max(1, bytes))` to a bare `64 * 1024`. The per-read
	 *     clamp in the loop (`Math.min(buf.length, bytes - copied)`) is what bounds the read, so the sizing
	 *     only decides how much memory a small file allocates.
	 *   - the LOOP CONDITION, `copied < bytes` to `copied <= bytes`, for the same reason.
	 *   - `Math.max(1, bytes)` to `bytes`, which is dead defensive code: `inspectFile` refuses a 0-byte
	 *     transcript as `absent`, so `bytes === 0` never reaches this function at all. That unreachability
	 *     is the thing a next reader is most likely to re-derive, which is why it is written down.
	 *
	 * All three were run against the whole suite and produce byte-identical staged output across transcript
	 * sizes either side of 64 KiB. What is NOT equivalent, and IS pinned by a descriptor count: the close
	 * below, the one in `resolveSession` that opened the descriptor this is handed, and the LOCK's close in
	 * `promoteSession` -- each of which leaks one descriptor per resume or per promotion in a process
	 * designed to run for weeks.
	 */
	function copyFromDescriptor(fd, dest, bytes) {
		const buf = Buffer.allocUnsafe(Math.min(64 * 1024, Math.max(1, bytes)));
		let out = null;
		let copied = 0;
		try {
			out = fs.openSync(dest, "w");
			while (copied < bytes) {
				const read = fs.readSync(fd, buf, 0, Math.min(buf.length, bytes - copied), null);
				if (read === 0) break;
				fs.writeFileSync(out, buf.subarray(0, read));
				copied += read;
			}
		} finally {
			if (out !== null) fs.closeSync(out);
		}
	}

	/**
	 * Is the key's own name a real directory? `inspectFile`'s rule, one level up (issue #375).
	 *
	 * Every other read and write in here is an `lstat` on a name INSIDE the key directory, which is exactly
	 * what a key directory that is ITSELF a symlink defeats: the link is the directory, so each of those
	 * lstats resolves through it and every guarantee in this file lands wherever it points. Measured before
	 * the fix: a link planted at the derived path made `resolveSession` return `resumed` from a transcript
	 * outside the store, and `promoteSession` write `current.jsonl`, `pi-version`, `venue` and `resume-chain`
	 * through it. `mkdirSync(dir, { recursive: true })` succeeds on an existing link to a directory, so
	 * nothing on the write path noticed either.
	 *
	 * THE FINAL COMPONENT ONLY, deliberately. `PI_SESSIONS_DIR` and its ancestors may legitimately be links:
	 * macOS's own temp root is `/var -> private/var`, and moving the whole store behind a link is a supported
	 * layout. A `realpath` or an ancestor walk would refuse those, and would refuse every test fixture on
	 * this platform. The name this checks is the DERIVED one, which is what an attacker who knows the
	 * repository and the branch can precompute, and which nothing but this module should be creating.
	 *
	 * It answers the SHAPE only. It carried a `dev:ino` identity for the post-copy re-check in the first draft
	 * of this change, and the gate round removed the need for it: the staged bytes now come off one descriptor
	 * (see `resolveSession`), so a directory swapped under a job cannot change what that job reads, and there
	 * is nothing left for a directory identity to protect.
	 */
	function inspectKeyDir(key) {
		let st;
		try {
			for (const dir of forkParents(key)) if (!fs.lstatSync(dir).isDirectory()) return { ok: false, reason: "key-not-a-directory" };
			st = fs.lstatSync(keyDir(key));
		} catch {
			// EVERY failure reads as `absent`, not only ENOENT, and that is this edge's posture rather than an
			// oversight: `inspectFile` one level down has always done the same, and a read that cannot ask costs a
			// job its history and nothing else. Its write-side twin `ensureKeyDir` takes the opposite trade
			// deliberately, because a promotion that cannot ask must not report the key's SHAPE as the reason.
			// The cost, stated: an unreadable store cold-starts silently, indistinguishable from a fresh key.
			return { ok: false, reason: "absent" };
		}
		if (!st.isDirectory()) return { ok: false, reason: "key-not-a-directory" };
		// `dev:ino` and NOTHING else. The file rule's `dev:ino:size:mtime` is wrong for a directory: both move
		// on every entry a promotion creates inside the key (64 -> 96 -> 1376 bytes on APFS, measured), so a
		// re-check built on it reports a race on every quiet run. BOTH edges compare this identity: the write
		// edge against what `ensureKeyDir` made or found, the read edge against what the gates were computed
		// from. Comparing the SHAPE alone on either edge lets a swap for another REAL directory through, which
		// is how it was found on the write edge and, one round later, on this one.
		return { ok: true, ident: `${st.dev}:${st.ino}` };
	}

	/** The read path, gate by gate. The FIRST miss wins and names itself. */
	function readCanonical(key, piVersion, modelId, venue) {
		// FIRST, because every gate below it is an lstat inside this directory and none of them can see that
		// the directory is not one. A regular file or a link to one read as `absent` before this arm existed,
		// through the ENOTDIR their inner lstat threw; they are now named for what they are.
		const dirCheck = inspectKeyDir(key);
		if (!dirCheck.ok) return COLD(dirCheck.reason);


		const file = canonicalFile(key);
		const check = inspectFile(file);
		if (!check.ok) return COLD(check.reason);

		if (ttlDays > 0 && now() - check.mtimeMs > ttlDays * 86400000) return COLD("expired");

		// The VENUE the transcript was written in (#277). Placed HERE, after the arms a venue move cannot cause
		// -- a transcript that is absent, not a regular file, too large or past its TTL is all of those on every
		// venue -- and AHEAD of both pi-version arms, because a venue move CAN cause those: image preflight is
		// dispatched per venue, so another venue can report another pi or none. The first miss names itself,
		// and before this arm a venue move named itself as a version change. Without it, a trigger moved
		// between venues staged the old venue's transcript into the new venue's container with nothing refusing.
		//
		// FAILS CLOSED: a job whose venue cannot be resolved (a DI seam) never resumes, the pi-version gate's
		// polarity. The token also covers a stamp left pending by an interrupted promotion and a stamp that is
		// present but unreadable -- a misnaming stated rather than hidden, as `pi-version-changed` already does
		// for an unreadable version stamp.
		if (venue === null || readVenue(key) !== venue) return COLD("venue-changed");

		// A transcript outlives the pi that wrote it, and pi's own docs record what then breaks: an older
		// session's stored tool-call arguments may no longer match the current tool schema. We cannot
		// repair that mid-run, so a version change is a cold start rather than a mid-run failure. An
		// image that declares no version never resumes -- the safe direction, never "assume it matches".
		if (piVersion === null) return COLD("pi-version-changed");
		// Through the same guarded read as the other sidecars. This one predates them and was the
		// one unguarded read left in the key directory; a symlink here would have decided a gate on the
		// contents of some other file entirely.
		const stamped = readSidecar(key, PI_VERSION_FILE);
		if (stamped === null || stamped !== piVersion) return COLD("pi-version-changed");

		// How many times in a row this key has already been resumed. Placed HERE, ahead of the header read,
		// for two reasons. It is a small sidecar read exactly like the pi-version arm above it, so refusing
		// on it skips pulling a transcript that may be megabytes; and unlike every other arm it asks about
		// the LINEAGE rather than the file, so it needs nothing the file could tell it.
		//
		// The cost of that placement, stated rather than left to be discovered: a transcript that is both
		// chain-exhausted AND corrupt reports the chain. That is the intentional refusal of the two, and the
		// corruption is not hidden, only deferred -- this cold start's own promotion resets the counter, so
		// the very next run reads the file and reports `unparseable`.
		//
		// FAILS OPEN on absence, which is the opposite of the age gate one arm down and deliberate. Every
		// key that existed before this counter did has no file, and reading that as "already exhausted"
		// would cold-start an operator's entire store the day they set the bound.
		if (maxResumeChain > 0 && readResumeChain(key) >= maxResumeChain) return COLD("resume-chain-too-long");

		// How full the context already is, against a ceiling the HOST owns. Not a duplicate of pi's own
		// compaction threshold and deliberately not read from it: pi's is settable in a serviced repo's
		// .pi/settings.json, so it is a line the repository can move, and this one cannot be. Past that
		// threshold what a resumed job replays is not the transcript but a model-written summary of it,
		// produced while that model was reading attacker-authored text (OQ-003), so this is a safety bound
		// before it is an economic one.
		//
		// FAILS OPEN and INVENTS NO DENOMINATOR. No sidecar (every key promoted before this shipped, and
		// every key under an image whose runner predates it), a compaction that left pi's own count
		// unknown, or a window of zero all mean the gate has nothing to act on, and a gate with nothing to
		// act on passes. A bytes-against-window guess was rejected rather than used as a fallback: the
		// transcript is the whole branch INCLUDING what compaction folded away, so it over-reads exactly
		// past the threshold this exists to catch, and there is no bytes-to-tokens calibration here to
		// make it mean anything.
		if (maxContextPct !== null) {
			const seen = readContext(key);
			// A reading STAMPED WITH ANOTHER MODEL is not a reading about this one, and using it is wrong in
			// both directions: it refuses a job whose window is far larger than the one that was measured,
			// and it passes one whose window is far smaller. Unknown on either side stays usable, so a
			// deployment that names no model per trigger keeps the bound it had.
			const foreign = seen !== null && seen.modelId !== null && modelId !== null && seen.modelId !== modelId;
			if (seen !== null && !foreign && (seen.tokens * 100) / seen.window >= maxContextPct) return COLD("context-too-full");
		}

		// Cheapest real shape check, and the last one before the header's own contents are used: the first
		// line must be a pi session header. Anything else the runner would throw on, so refusing here keeps
		// the container's degrade path for genuine surprises rather than for a file we could already tell
		// was wrong.
		let header = null;
		let transcript = "";
		try {
			transcript = String(fs.readFileSync(file, "utf8"));
			const head = transcript.split("\n", 1)[0];
			header = JSON.parse(head);
			if (header?.type !== "session") return COLD("unparseable");
		} catch {
			return COLD("unparseable");
		}

		// The CONVERSATION's age, and it is a DIFFERENT CLOCK from `expired` above rather than a finer
		// setting of it. The TTL reads the transcript's mtime, which the PROMOTE rename refreshes -- and only
		// that: `copyFileSync` stamps its destination, never its source, so the resolve half leaves the
		// canonical file's mtime alone (measured, because the obvious reading of the two call sites says
		// otherwise). So `expired` is time since the last COMPLETED run on this key, and a lineage whose runs
		// keep completing never expires however old its first turn is. pi's header carries the instant the
		// session was created, so this
		// costs no new persisted state -- the line is already read and parsed one gate up, and until now
		// only its `type` was looked at.
		//
		// The arm is LAST because the earlier gates are cheaper and because a corrupt file is corrupt rather
		// than old: `unparseable` must keep winning over this, or a damaged transcript would be reported as
		// a lineage that aged out.
		//
		// UNREADABLE FAILS CLOSED, on the pi-version gate's precedent one arm up: a header with no usable
		// timestamp cannot be shown to be young enough, and "assume it matches" is the direction that
		// silently keeps resuming. Like `pi-version-changed`, one token covers all three causes (absent,
		// wrong type, unparseable).
		//
		// A timestamp in the FUTURE passes, deliberately. It buys nothing to refuse one: the agent owns
		// /session, so anything able to write a future timestamp is equally able to write the current one,
		// and refusing would convert ordinary clock skew between a container and its host into a cold start
		// for every key on the deployment.
		if (maxAgeDays > 0) {
			const started = Date.parse(typeof header.timestamp === "string" ? header.timestamp : "");
			if (!Number.isFinite(started)) return COLD("conversation-too-old");
			if (now() - started > maxAgeDays * 86400000) return COLD("conversation-too-old");
		}

		// A compaction with nothing in its summary (issue #535). pi replaces the turns a compaction folds away
		// with its summary, so a resumed job would go on without that context and nothing would say so. The
		// runner's brake is the measured cause: pi records a refused summarization call as an empty summary
		// rather than failing the compaction. That run stops with a policy exit and is never promoted, but a
		// provider that answers a summary with no text writes the same shape on a run that completes.
		//
		// ALWAYS ON, unlike the bounds above: it is not an operator's limit but a transcript that cannot be
		// resumed as what it claims to be. LAST, because it is the one arm that reads past the header, and a
		// damaged or aged-out transcript should name itself first. A cold start, like every arm here, and not
		// a failed job: only a completed run replaces the canonical transcript, so a refusal that failed the
		// job would refuse that key on every later run as well.
		if (hasEmptyCompaction(transcript)) return COLD("compaction-summary-empty");
		return { resume: true, reason: "resumed", bytes: check.bytes, ident: check.ident, dirIdent: dirCheck.ident };
	}

	/**
	 * Every sidecar read goes through here, and it is the same load-bearing check `inspectFile` makes on
	 * the transcript: **`lstat`, regular files only.** The canonical store is host-only and never mounted,
	 * so nothing in a container can plant a link here -- but the directory NAME is derived rather than
	 * random (`sha256(kind, repo, ref)`), so anyone who knows the repository and the branch can compute it
	 * and pre-create the path. `readFileSync` and `writeFileSync` both follow links, which would turn a
	 * planted symlink into a read of any worker-readable file on the gate's path, and a promotion into a
	 * truncating write of any worker-writable one. The transcript has been guarded against exactly this
	 * since the feature shipped; these files inherit it rather than being the exception.
	 *
	 * SIZE-BOUNDED for the same reason the transcript is. Both formats are a handful of bytes, `maxBytes`
	 * does not cover them, and reading a 2.5 GiB file on the job's own path costs half a minute of wall
	 * clock before any container starts.
	 */
	function readSidecar(key, name) {
		try {
			const file = join(keyDir(key), name);
			const st = fs.lstatSync(file);
			if (!st.isFile() || st.size === 0 || st.size > SIDECAR_MAX_BYTES) return null;
			return String(fs.readFileSync(file, "utf8")).trim();
		} catch {
			return null;
		}
	}

	/**
	 * The venue stamped beside a key's transcript (#277).
	 *
	 * ABSENT and UNREADABLE are different answers, and conflating them either way is a defect. An absent stamp
	 * is a transcript from before venues were recorded, which ran on `local`. A stamp that exists but cannot
	 * be read -- not a regular file, empty, oversized, unreadable -- matches nothing (`null`), so the key
	 * cold-starts. Absence is decided by `lstat` and ENOENT ALONE: `stat` or `existsSync` would follow a
	 * DANGLING symlink planted at this name, report it absent, and resume a transcript as `local` on the
	 * strength of a link that points nowhere. Any other `lstat` failure is not absence either.
	 */
	function readVenue(key) {
		try {
			fs.lstatSync(join(keyDir(key), VENUE_FILE));
		} catch (err) {
			return err?.code === "ENOENT" ? UNATTRIBUTED_BACKEND : null;
		}
		return readSidecar(key, VENUE_FILE);
	}

	/**
	 * The consecutive-delivery counter for a key, or 0 when there is not a readable one. Never throws and
	 * never guesses: a missing, empty, corrupt or negative counter is 0, so the only way to be refused by
	 * the chain bound is for this store to have written a number that reaches it.
	 */
	function readResumeChain(key) {
		const raw = readSidecar(key, RESUME_CHAIN_FILE);
		if (raw === null) return 0;
		const n = Number.parseInt(raw, 10);
		// `String(n) === raw` is the same anti-truncation guard config.mjs applies to every integer knob,
		// and it is what keeps a corrupt "3.5" from being read as a chain of three.
		return Number.isInteger(n) && n > 0 && String(n) === raw ? n : 0;
	}

	/**
	 * The stored context occupancy for a key, or `null` when there is no measurement. Never throws, never
	 * guesses, and never returns a partial: anything it cannot read as two positive integers is no
	 * measurement at all, which the caller treats as "pass" rather than as zero.
	 */
	function readContext(key) {
		const raw = readSidecar(key, CONTEXT_FILE);
		if (raw === null) return null;
		const [rawTokens, rawWindow, rawModel] = raw.split(/\s+/);
		const tokens = Number.parseInt(rawTokens, 10);
		const window = Number.parseInt(rawWindow, 10);
		if (!Number.isInteger(tokens) || !Number.isInteger(window) || tokens < 0 || window <= 0) return null;
		if (String(tokens) !== rawTokens || String(window) !== rawWindow) return null;
		return { tokens, window, modelId: rawModel ?? null };
	}

	/**
	 * lstat, REGULAR FILES ONLY -- and this is the one line in the file that is load-bearing security
	 * rather than hygiene.
	 *
	 * The agent owns /session. A symlink it plants there resolves on the HOST when we read it back, so a
	 * plain `stat` + `readFileSync` would hand the next job on this key the contents of any file the
	 * worker user can read. INT-CONTAINER-JOB-INPUTS already documents this attack in the other direction
	 * (`fs.readFile` off the clone following a symlink into a worker-host file). The repo's own habit is
	 * the wrong one here: makeLogReaper uses statSync, which follows.
	 */
	/**
	 * The canonical file's IDENTITY as one comparable token: device, inode, size, mtime.
	 *
	 * ONE STRING RATHER THAN FOUR FIELDS, so the comparison is one `!==` and there is no partial compare to
	 * get wrong. `ino` is the field that does the work: a promotion renames a freshly created `.incoming`
	 * file into place, so the inode behind the canonical path is a DIFFERENT one after every completed swap
	 * -- including the A, B, A round trip whose venue stamp matches again, which is why this catches what the
	 * venue re-check cannot. `dev` is what makes `ino` meaningful, since an inode number is unique per
	 * device. `size` and `mtimeMs` narrow the inode-REUSE residual and nothing else: the swapped-away inode
	 * is freed by its own rename and its number may be handed straight back to the next `.incoming` file.
	 */
	function identityOf(st) {
		return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}`;
	}

	/**
	 * The identity now at a path, or `null` when there is nothing readable there -- which compares unequal to
	 * every real identity, so a transcript that VANISHED between the gate and the re-check cold-starts too.
	 */
	function readIdentity(file) {
		try {
			return identityOf(fs.lstatSync(file));
		} catch {
			return null;
		}
	}

	function inspectFile(file) {
		let st;
		try {
			st = fs.lstatSync(file);
		} catch {
			return { ok: false, reason: "absent" };
		}
		if (!st.isFile()) return { ok: false, reason: "not-a-regular-file" };
		if (st.size === 0) return { ok: false, reason: "absent" }; // a staged-but-unwritten transcript
		if (maxBytes > 0 && st.size > maxBytes) return { ok: false, reason: "too-large" };
		return { ok: true, bytes: st.size, mtimeMs: st.mtimeMs, ident: identityOf(st) };
	}

	/**
	 * The DISK sweep: at boot, and on the retention timer thereafter (`PI_SWEEP_INTERVAL_HOURS`, issue
	 * #292). A SIBLING of makeLogReaper rather than a widening of it: that one's `.log`/`.json` filter and
	 * logsDir scope are a documented contract, and these files have a different retention policy and a
	 * different PII class. Same never-throws shape, same `0 = keep forever` sentinel, and safe to re-run --
	 * it carries no state between calls.
	 *
	 * Age on disk is the smaller half. The gate that matters is the one in readCanonical, which runs at
	 * OPEN, because a stale transcript is a live INPUT to a future job rather than debris. Until #292 that
	 * gate was also carrying the disk half alone, since a worker that never restarts never re-swept
	 * (OQ-007, RESOLVED).
	 */
	async function reapSessions({ stopped = () => false } = {}) {
		if (!sessionsDir) return;
		const cutoff = now() - ttlDays * 86400000;
		let names;
		try {
			await retire.leftovers(sessionsDir, { stopped });
			if (ttlDays === 0 || stopped()) return;
			names = fs.readdirSync(sessionsDir);
		} catch (err) {
			log("session_reaper_skipped", { reason: scrubCredentials(err?.message) });
			return;
		}
		for (const name of names) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) return;
			// ONLY A KEY-SHAPED NAME IS JUDGED (issue #645). Until then every entry of the store was taken for a key, so a
			// directory that is not one -- the checkpoint store's default home, `<PI_SESSIONS_DIR>/.checkpoints`, or anything
			// an operator parks here -- was removed whole once its own directory mtime aged past the TTL, by a pass that only
			// ever had the right to expire sessions. A key is a hash this store mints (session-key.mjs), so the shape is an
			// exact test and nothing that is a key can fail it.
			//
			// A DOT name is skipped silently: that is the namespace for the store's own siblings (`.checkpoints`) and for
			// tooling litter (`.DS_Store`), and logging them would put a line in every pass that nobody can act on. Any OTHER
			// non-key name is a verdict, `session_not_reaped` rather than `session_reaper_skipped`, for the reason the #375
			// comment below gives: the pass established what the entry is and decided to leave it. Once per name per pass,
			// which the loop gives for free since `readdirSync` names each entry once.
			if (!SESSION_KEY_PATTERN.test(name)) {
				if (!name.startsWith(".")) log("session_not_reaped", { key: name, reason: "not-a-key" });
				continue;
			}
			try {
				const dir = join(sessionsDir, name);
				// THE ENTRY ITSELF FIRST (issue #375), so nothing here is ever judged THROUGH a link. Before this,
				// a link whose target held a transcript was judged on that target's mtime, and the link was
				// removed once the target aged: the sweep's decision came from a file outside the store. Now only
				// a real directory is a key on this path, on both edges, which is the same rule `resolveSession`
				// and `promoteSession` now apply.
				//
				// `session_not_reaped`, NOT `session_reaper_skipped`. OQ-007's #337 amendment reserves the
				// `*_reaper_skipped` names for what a pass could not establish, and says that giving an everyday
				// verdict the fault's name puts an ordinary outcome into the grep an operator reads as trouble.
				// This pass established exactly what this entry is and decided to leave it, which is a verdict.
				const entry = fs.lstatSync(dir);
				if (!entry.isDirectory()) {
					log("session_not_reaped", { key: name, reason: "key-not-a-directory" });
					continue;
				}
				const retainForks = await reapForks(name, dir, cutoff, stopped);
				if (stopped()) return;
				let mtimeMs;
				try {
					mtimeMs = fs.lstatSync(join(dir, SESSION_FILE_NAME)).mtimeMs;
				} catch (err) {
					// ENOENT ALONE falls back to the DIRECTORY's own mtime (issue #336). A key whose first promotion
					// died before any transcript landed has none to key on, so this loop used to log-and-skip it on
					// every pass forever, and anything leaked inside it -- a lock, an in-flight copy -- outlived the
					// store. A directory's mtime moves on every entry created or removed inside it, so a live key is
					// refreshed by its own promotions and a dead one is stamped at whatever last touched it.
					//
					// ENOENT-ONLY rather than unconditional, and that is the whole safety of it: an EIO or an EACCES
					// on the transcript is a disk fault, and a disk fault is not evidence that a key is old. Those
					// keep today's log-and-skip.
					if (err?.code !== "ENOENT") throw err;
					const dst = fs.lstatSync(dir); // fork cleanup may have yielded beside a promotion
					// The entry was already proven a real directory above (issue #375), so this arm is now only about
					// a key that has no transcript yet, and `dst` is that same stat rather than a second one.
					//
					// What the removal below is and is not, measured rather than assumed, because the obvious reading
					// is wrong: `rmSync(p, { recursive: true, force: true })` does NOT follow a symlink. On a link to
					// a real directory it removes the LINK and leaves the target untouched, and on a dangling link it
					// does nothing at all. So a link's TARGET was never at risk here even before this change; what
					// has changed is that a link is no longer JUDGED, which it was whenever its target held a
					// readable transcript -- the sweep's decision then came from a file outside the store entirely.
					mtimeMs = dst.mtimeMs;
				}
				if (mtimeMs < cutoff && !retainForks) {
					await retireSession(dir, name, cutoff, mtimeMs);
				}
			} catch (err) {
				log("session_reaper_skipped", { key: name, reason: scrubCredentials(err?.message) });
			}
		}
	}

	/** Forks have their own expiry clock; an old original must never recursively remove a newer fork. */
	async function reapForks(rootKey, rootDir, cutoff, stopped) {
		const dir = join(rootDir, "forks");
		let st;
		try { st = fs.lstatSync(dir); } catch (error) { if (error.code === "ENOENT") return false; throw error; }
		if (!st.isDirectory()) return true;
		await retire.leftovers(dir, { stopped });
		for (const id of fs.readdirSync(dir)) {
			await new Promise((resolve) => setImmediate(resolve));
			if (stopped()) return true;
			if (!/^[0-9a-f]{32}$/.test(id)) continue;
			const child = join(dir, id);
			try {
				const entry = fs.lstatSync(child);
				if (!entry.isDirectory()) continue;
				let modified;
				try { modified = fs.lstatSync(join(child, SESSION_FILE_NAME)).mtimeMs; }
				catch (error) { if (error.code !== "ENOENT") throw error; modified = entry.mtimeMs; }
				if (modified < cutoff) {
					await retireSession(child, `${rootKey}.${id}`, cutoff, modified);
				}
			} catch (error) { log("session_reaper_skipped", { key: `${rootKey}.${id}`, reason: scrubCredentials(error?.message) }); }
		}
		return fs.readdirSync(dir).length > 0;
	}


	/** The promotion lock protects the decision through detach; no await can admit a same-process writer there. */
	async function retireSession(dir, key, cutoff, fallbackMtime) {
		const taken = takeLock(dir, key);
		if (taken.locked) { log("session_not_reaped", { key, reason: "locked" }); return; }
		let tomb = null;
		try {
			if (!fs.lstatSync(dir).isDirectory()) return;
			let modified = fallbackMtime;
			try { modified = fs.lstatSync(join(dir, SESSION_FILE_NAME)).mtimeMs; }
			catch (error) { if (error.code !== "ENOENT") throw error; }
			if (modified >= cutoff) return;
			// reapForks yielded. A fork can be published after its empty answer but before this root's decision.
			if (SESSION_KEY_PATTERN.test(key)) {
				try {
					const forks = join(dir, "forks");
					if (!fs.lstatSync(forks).isDirectory() || fs.readdirSync(forks).length > 0) return;
				} catch (error) { if (error.code !== "ENOENT") throw error; }
			}
			tomb = retire.detach(dir);
		} finally {
			fs.closeSync(taken.fd);
			// A new promotion may recreate the public name after detach. Never unlink its lock.
			if (!tomb) fs.unlinkSync(join(dir, LOCK_FILE));
		}
		if (tomb) { await retire.remove(tomb); log("reaped_session", { key }); }
	}

	/**
	 * Whether the key a job resolves to holds a `parked` mark (issue #625): the TRUTH the worker gates a phrase-free reply
	 * on, where the forge label was only the receiver's hint. Free, read-only and never throws, so it can answer before
	 * the mint. An issue's key is a pure function of the job (`pi/issue-<n>`); a pull request's needs its head branch,
	 * which costs a token to read, which is why a phrase-free reply is routed on issues only and this resolves no PR.
	 * The key's own name must `lstat` as a real directory, resolveSession's first gate, so a planted link answers no.
	 */
	function readParkedInfo(job) {
		if (!sessionsDir || job?.target?.type === "pull_request") return null;
		const key = sessionKeyFor(job);
		if (!key) return null;
		try { if (!inspectKeyDir(key).ok) return null; } catch { return null; }
		const raw = readSidecar(key, PARKED_FILE);
		try {
			const value = JSON.parse(raw);
			if ([1, 2].includes(value?.v) && /^[A-Za-z0-9._:-]{1,200}$/.test(value.runId ?? "") && Number.isSafeInteger(value.at) && value.at >= 0) return value.todo === true ? null : { runId: value.runId, at: value.at };
		} catch {}
		// An older timestamp still proves a park, but cannot name a source run or manufacture answer lineage.
		return null;
	}

	function readBoundParkedSource(key, transcriptIdentity) {
		try {
			const value = JSON.parse(readSidecar(key, PARKED_FILE));
			if (transcriptIdentity && value?.v === 2 && value.transcriptIdentity === transcriptIdentity && /^[A-Za-z0-9._:-]{1,200}$/.test(value.runId ?? "") && Number.isSafeInteger(value.at) && value.at >= 0) return { runId: value.runId, at: value.at, ...(value.todo === true ? { todo: true } : {}) };
		} catch {}
		return null;
	}

	/** Whether a mark says its run parked on a To do (issue #1470), which a person's report continues and a reply does not. */
	function parkedOnTodo(raw) {
		try {
			return JSON.parse(raw)?.todo === true;
		} catch {
			return false;
		}
	}

	// `resolved` is a pull request's head as the forge says it (`resolvePullRequestHead`): without one it has no key, so none is
	// parked as far as this can tell.
	function isParked(job, resolved = {}) {
		if (!sessionsDir) return false;
		const key = sessionKeyFor(job, resolved);
		if (!key) return false;
		try {
			if (!inspectKeyDir(key).ok) return false;
		} catch {
			return false;
		}
		const raw = readSidecar(key, PARKED_FILE);
		return raw !== null && !parkedOnTodo(raw);
	}

	/**
	 * Stage a RECOVERED run's transcript (issue #645, durable runs): the checkpoint's `transcript.jsonl`, copied to
	 * `jobDir/session/current.jsonl`, the path every job's transcript file has (a resume job's staged copy, or the live
	 * file of issue #643). Returns the session object the processor carries, with `resume: true` and
	 * `reason: "recovered"`, or `null` when nothing could be staged (the caller then does not start the run: a recovery
	 * without its conversation is not a recovery).
	 *
	 * NOT `resolveSession`, and the store is not read at all: the canonical transcript is the one from BEFORE the crashed
	 * run, and the checkpoint is that run's own continuation, written by this worker into its checkpoint store and
	 * hash-checked against its manifest (workspace-checkpoint.mjs `readManifest`). None of resolveSession's gates (age,
	 * chain, context, venue, pi version) applies: the processor already refused a checkpoint from another pi version or
	 * venue before calling this.
	 *
	 * A KEY FOR A RESUME JOB OR AN EXPLICIT MANAGED FORK. Either consent, with a valid derived key, gives the session
	 * its key, model and venue, so a completed recovery promotes exactly as the crashed run would have (`promoteSession`
	 * is unchanged). Any other job gets `key: null`: its transcript is the live file, nothing is promoted, and the
	 * processor hands it over as `prepared.live`, not as a session. `resolved` is the pull request head the preparer
	 * resolved from the forge (`recoveryResolved`), never a payload field: the same rule `resolveSession` keys on.
	 *
	 * Never throws: a fault is logged by phase and returns null, and anything it staged is removed.
	 */
	function stageRecovered({ jobDir, transcriptPath, piVersion: _piVersion = null, job = null, resolved = {} } = {}) {
		let hostDir = null;
		let fd = null;
		try {
			if (typeof jobDir !== "string" || jobDir === "" || typeof transcriptPath !== "string" || transcriptPath === "") return null;
			// lstat, and a regular file: a link at the checkpoint's name is not the checkpoint, whatever it points at.
			const st = fs.lstatSync(transcriptPath);
			if (!st.isFile()) {
				log("session_store_failed", { phase: "stage-recovered", reason: "not-a-regular-file" });
				return null;
			}
			hostDir = join(jobDir, "session");
			fs.mkdirSync(hostDir, { recursive: true, mode: 0o700 });
			const staged = join(hostDir, SESSION_FILE_NAME);
			// Copied off the descriptor whose identity was checked, never re-resolved by path (resolveSession's rule).
			fd = fs.openSync(transcriptPath, "r");
			const opened = fs.fstatSync(fd);
			if (!opened.isFile() || identityOf(opened) !== identityOf(st)) {
				log("session_store_failed", { phase: "stage-recovered", reason: "transcript-replaced" });
				fs.rmSync(hostDir, { recursive: true, force: true });
				return null;
			}
			copyFromDescriptor(fd, staged, opened.size);
			// An explicit managed fork is retention consent in its own right. A recovery keeps that fork's namespace
			// even when the trigger did not opt ordinary runs into canonical resume; sessionKeyFor validates its root/id.
			const key = sessionsDir && (job?.resume === true || job?.fork !== undefined) ? sessionKeyFor(job, resolved ?? {}) : null;
			log("session_resolved", { key, resume: true, reason: "recovered" });
			return {
				hostDir,
				key,
				...(key ? { modelId: modelIdentity(job), venue: normaliseVenue(resolveBackendName(job, defaultBackend)) } : {}),
				resume: true,
				reason: "recovered",
				bytes: opened.size,
			};
		} catch (err) {
			log("session_store_failed", { phase: "stage-recovered", reason: err?.code ?? "error" });
			if (hostDir !== null) {
				try {
					fs.rmSync(hostDir, { recursive: true, force: true });
				} catch {
					// the job dir is removed at teardown either way
				}
			}
			return null;
		} finally {
			if (fd !== null) {
				try {
					fs.closeSync(fd);
				} catch {
					// already closed or never valid
				}
			}
		}
	}

	/** Read-only authority for a human continuation, before choosing or pricing a model. */
	function readModelSelectionBinding(job, { sessionKey = null, required = false, sourceRunId = null } = {}) {
		// A pull request's key is not known before the mint, so a reply to one is held to its parked run later (processor.mjs).
		required ||= job?.parkedReply === true && job?.target?.type !== "pull_request";
		const refused = { refused: "model-selection-continuation-unavailable" };
		if (job?.resume !== true && !required) return null;
		const key = sessionKey ?? sessionKeyFor(job);
		if (!key || !sessionsDir) return required ? refused : null;
		if (!SESSION_KEY_PATTERN.test(key) && !FORK_SESSION_KEY_PATTERN.test(key)) return refused;
		if (!inspectKeyDir(key).ok) return required ? refused : null;
		const parked = readSidecar(key, PARKED_FILE);
		if (!required && parked === null) return null;
		try {
			const row = JSON.parse(readSidecar(key, MODEL_SELECTION_FILE));
			if (row?.version > 1) return { newer: true };
			const identity = readIdentity(canonicalFile(key));
			const parkedSource = readBoundParkedSource(key, identity);
			if (row?.version !== 1 || !splitModelEntry(row.ref) || !billingValid(row.billing, row.binding) || !identity || row.transcriptIdentity !== identity || !parkedSource) return refused;
			// A queued answer cannot answer a replacement question merely because it shares the issue's
			// session key. Approval has an exact origin; ordinary replies have their host receipt instant.
			if (sourceRunId !== null && parkedSource.runId !== sourceRunId) return refused;
			if (Number.isSafeInteger(job?.replyReceivedAt) && parkedSource.at > job.replyReceivedAt) return refused;
			return { ref: row.ref, key, transcriptIdentity: identity, parkedSource, billing: row.billing, binding: row.binding };
		} catch { return refused; }
	}

	/**
	 * Issue #1778: whose talk this machine keeps of what a job goes on in, an agent's name, or null where it keeps none. A task stays with the agent that had it whatever a person chose for its
	 * models since: no agent reads the talk of another. Whether it is there and not past the days a talk is kept: `resolveSession` judges whether it
	 * can still be used, and a talk that can't be is still work that agent began. A pull request's key needs its head branch, which only the prepare step reads, so it answers null for one
	 * unless `sessionKey` names it, as an approval does.
	 */
	function talkAgent(job, { sessionKey = null } = {}) {
		if (!sessionsDir || (sessionKey === null && job?.resume !== true)) return null;
		try {
			const key = sessionKey ?? sessionKeyFor(job);
			const kept = key === null || !(SESSION_KEY_PATTERN.test(key) || FORK_SESSION_KEY_PATTERN.test(key)) ? null : fs.lstatSync(canonicalFile(key));
			return kept?.isFile() === true && !(ttlDays > 0 && now() - kept.mtimeMs > ttlDays * 86400000) ? agentOfStamp(readSidecar(key, PI_VERSION_FILE)) : null;
		} catch {
			return null;
		}
	}
	/** The talk of `agent` that belongs to this very session file, `{ conversation, files }`, or null. */
	function readAgentTalk(key, agent, identity) {
		try {
			const file = join(keyDir(key), AGENT_TALK_FILE), st = fs.lstatSync(file);
			if (!st.isFile() || st.size > AGENT_TALK_MAX_BYTES) return null;
			const { v, agent: wrote, transcriptIdentity, talk } = JSON.parse(String(fs.readFileSync(file, "utf8")));
			return v === 1 && wrote === agent && identity !== null && transcriptIdentity === identity && typeof talk?.conversation === "string" && Array.isArray(talk.files) && talk.files.every((one) => typeof one?.at === "string" && typeof one.data === "string") ? { conversation: talk.conversation, files: talk.files.map(({ at, data }) => ({ at, data })) } : null;
		} catch {
			return null;
		}
	}
	return { talkAgent, resolveSession, promoteSession, reapSessions, isParked, readParkedInfo, readModelSelectionBinding, stageRecovered };
}
