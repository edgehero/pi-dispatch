/**
 * The comments pi-dispatch writes on an issue or a pull request by itself, known again by their words (issue #1240). A council
 * counts every comment made since the agent asked, and a person's or another agent's leaves the request without a class. What
 * the worker posts beside its own work says nothing of the request: a run's status, what it kept, that it waits or is done, why
 * a job was refused, that a pull request goes back to its job.
 *
 * Only a comment of the worker's own account is ever asked about here (council-context.mjs `councilItem`). That account may be
 * a person's too, so its words alone are not enough: a text counts as pi-dispatch's only where it is, from its first word to
 * its last, one that the code posts. The fixed ones are read off the tables they are posted from. One that names an image, a
 * lock or a file is known by the sentence around the names (`OWN_SHAPES`).
 *
 * WHAT IS LEFT OUT ON PURPOSE: the trail of an answer given on the console (`answerTrailComment`), which holds a person's words.
 * The trail of a To do's report (`todoTrailComment`) holds none, so it is known here.
 * What a test of main says still fails (`main-check-start.mjs`), and the question about main that quotes it, hold a test's words.
 * `worker/test/own-comments.test.mjs` lists every place in worker/src that posts a comment, so a new one fails there until it
 * is known here or named as one that is not.
 */
import { approvalFirstComments } from "./approval-first.mjs";
import { APPROVAL_EXPIRED_COMMENT, APPROVAL_REVOKED_COMMENT } from "./approval-runtime.mjs";
import { ARTIFACT_DROP_TEXT } from "./artifacts-record.mjs";
import * as tables from "./comment-tables.mjs";
import { DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT } from "./deferred-start.mjs";
import { HELD_EXTRA_REPLY, HELD_RESUME_FAILED_REPLY } from "./held-settle.mjs";
import { STEER_LATE_REPLY } from "./inbox-settle.mjs";
import { REASONS } from "./reason-catalog.mjs";
import { STATUS_OUTCOMES } from "./status-comment.mjs";
import { ENDED_RECEIPT_SENTENCE, HELD_RECEIPT_SENTENCE } from "./terminal-receipt.mjs";

/** The markers a receipt opens with (terminal-receipt.mjs). Any other hidden text in a comment is somebody's, and stays in it. */
const MARKER = /<!-- pi-dispatch-(?:terminal|ended):v1 [A-Za-z0-9 =._:-]{1,400} -->/g;
/** What a forge that keeps comments as HTML writes around a text. A tag with more to it than its name is not taken off. */
const TAG = /<\/?(?:div|p|br|span|code|pre|ul|ol|li|strong|em|b|i)\s*\/?>|<a href="[^"<>]{1,2048}">|<\/a>/gi;
const ENTITY = Object.freeze({ "&nbsp;": " ", "&#39;": "'", "&apos;": "'", "&quot;": '"', "&lt;": "<", "&gt;": ">", "&amp;": "&" });
const wordsOf = (text) => String(text ?? "").replace(MARKER, " ").replace(TAG, " ").replace(/&(?:nbsp|#39|apos|quot|lt|gt|amp);/g, (entity) => ENTITY[entity]).replace(/\s+/g, " ").trim();

const stringsOf = (value) => (typeof value === "string" ? [value] : value !== null && typeof value === "object" ? Object.values(value).flatMap(stringsOf) : []);
/** What an older release wrote where this one says something else: the opening comment of a choice question took its choices alone until issue #1566. */
const OLDER = ["This run asked the question above and ended. Reply with this repository's pi-dispatch comment phrase followed by /choose and one of the keys the question names, or choose from the operator console. A new run of the same flow then starts with the choice. Any other comment runs as usual."];
let fixed = null;
/** Every whole sentence the tables hold, and the reason catalog's, which a refusal nobody else explained is told in (refusal-net.mjs). Made once, on the first ask. */
const fixedWords = () => (fixed ??= new Set([
	...stringsOf({ ...tables }), ...["free-text", "approve-decline", "choice", "todo"].map((options) => [tables.questionOpenComment(options, { unsaved: true }), tables.questionOpenComment(options, { waits: true })]).flat(),
	...[{}, { unsaved: true }, { waits: true }].map((how) => tables.questionOpenComment("free-text", { ...how, set: true })),
	...Object.keys(tables.TODO_WHERE_COMMENTS).flatMap((where) => [{}, { unsaved: true }, { waits: true }].map((how) => tables.questionOpenComment("todo", { ...how, where }))), ...["issue", "pull_request"].map((type) => tables.parkedComment({ type }, { set: true })), ...Object.values(REASONS).map((reason) => reason.sentence),
	...OLDER, ...OLDER.map((text) => `${text} ${tables.QUESTION_UNSAVED_COMMENT}`),
	APPROVAL_EXPIRED_COMMENT, APPROVAL_REVOKED_COMMENT, DEFERRED_START_INVALID_COMMENT, DEFERRED_START_UNREADABLE_COMMENT, HELD_EXTRA_REPLY, HELD_RESUME_FAILED_REPLY, STEER_LATE_REPLY, HELD_RECEIPT_SENTENCE, ENDED_RECEIPT_SENTENCE, ...WAIT_SENTENCES, ...approvalFirstComments(),
].map(wordsOf).filter((text) => text.includes(" "))));

const literal = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * Every comment that names something of the job's, as the code writes it, `{}` where a name or a number goes: an image, a lock, a
 * cap. The words around the names are the whole rule, so "Refused by me, it leaks keys. Not run." is nobody's notice but the
 * person's who wrote it. `(...)` stands for the middle of a long one: its opening and its end are enough to know it by.
 */
export const OWN_SHAPES = Object.freeze([
	// A refusal at pickup (processor.mjs).
	"Refused: {}. No fork container was started. Check the source run, current trigger policy and retained workspace points.",
	"Refused: {}. Check the pending approval and current trigger declaration. Not run.",
	"Refused: this one-shot trigger was already spent{}. The close that armed it has already produced a run; delete on.disarmed from the trigger entry to re-arm it. Not run.",
	"Refused: this trigger sets `run.{}`, but the job reached the worker without it, so it would have run as though the trigger did not set it. (...) still reading an older copy of the triggers file and in need of a restart. Not run.",
	"Refused: this trigger declares {} wait condition{}, but the job reached the worker without them, which means it would have run immediately. (...) still running against an older copy of the triggers file and needs restarting. Not run.",
	"Refused: this trigger asks to run on the \"{}\" backend, which this deployment does not bless. Not run.",
	"Refused: this trigger's jobs run with {} this worker does not have. Nothing was spent, and no other agent took its place. Not run.",
	"Refused: this job needs an agent that can {}. \"{}\" can't, or was never tried for it. Nothing was spent, and no other agent took its place. Not run.",
	"Refused: this trigger's jobs run only on a machine that holds {}, and the machine that took this one does not. Not run.",
	"Refused: this job runs against a folder on this machine, and its venue \"{}\" copies a job's files instead of editing a folder in place. Run it on a venue that mounts folders (local or podman). Not run.",
	"Refused: this deployment's PI_BACKEND_FLOOR requires a guarantee this host is not observed to provide right now ({}). Not run.",
	"Refused: this deployment has no usable credential for the \"{}\" provider, so no container was started and nothing was spent. Ask the operator to run `pi-dispatch doctor`. Not run.",
	"Refused: this deployment runs jobs behind an egress policy and its allowlist proxy \"{}\" {}, so the job could not reach the provider and would burn its budget slot proving it. {}, or set PI_EGRESS=0 to run without an egress policy. Not run.",
	"Refused: this job's secret bindings include `{}`, a name the triggers file refuses at load because (...) Rename it in the triggers file. Not run.",
	"Refused: this trigger's secret bindings include `{}`, which is a variable this deployment already uses for the job's own credentials. (...) Not run.",
	"Refused: this trigger declares secrets, and the resolver for `{}` {}. The job would have started with that variable unset, (...) this comment carries neither the reference, nor the resolver's path, nor a byte of what it printed. Not run.",
	"Refused: this job's project has a secret bundle, and its resolver {}. The job would have started without the project's environment, (...) this comment carries neither the reference, nor the resolver's path, nor a byte of what it printed. Not run.",
	"Refused: the auxiliary provider {} has no usable credentials. Configure its host authentication or a declared run secret. Not run.",
	// Its image, as it is named on the host and by every row of `CAPABILITY_GATES` (image-preflight.mjs).
	"Refused: the job image \"{}\" is not present on the worker host. Not run.",
	"Refused: the job image \"{}\" does not support {} jobs (it declares: {}). Set this trigger's `run.image` to an image that does. Not run.",
	"Refused: the job image \"{}\" does not declare {} (`dev.pi-dispatch.capabilities`{}), so {}. Rebuild the image from a version that has this feature. Not run.",
	// Its servers (mcp-preflight.mjs `mcpRefusalComment`).
	"Refused: this trigger names MCP server{} in `run.mcp`, and {}. The job would have run without the servers its flow was written against; the worker's log says why (`refused_mcp`). Not run.",
	// Its money and its tokens.
	"Over the daily token cap ({}/{} tokens). Not run.", "Over the {} budget cap ({}). Not run.", "Over the {} run cap for {} ({}). Not run.",
	"Soft-hold: {} spend {}/{} is inside the {}% hold band. New starts paused; not run.",
	"Refused: {} dollar budget for {} is smaller than this run's cost limit, so no run with this limit can start until the operator raises the budget or lowers the limit. No container was started and nothing was spent. Not run.",
	"Refused: {} dollar budget for {} has no room left for this run's cost limit, so no container was started and nothing was spent. Not run.",
	"Refused: {} share of the budget split for {} is smaller than this run's cost limit, so no container was started and nothing was spent. The split changes with the next priorities plan or an envelope change. Not run.",
	"Refused: {} share of the budget split for {} has no room left for this run's cost limit, so no container was started and nothing was spent. Not run.",
	// What it waited for (index.mjs, comment-tables.mjs `lockWaitExpiredComment`).
	"Refused: this job carries {} wait condition{} this worker cannot read, so it cannot honour them. The worker is older than the service that enqueued this job. Not run.",
	"Refused: this job's target cannot be handed to a wait check, so `{}` can never be asked. Not run.",
	"Waiting on `{}` is not something this deployment can answer: no such wait profile is declared here. Not run.", "Waiting on `{}` is not something this deployment can answer. Not run.",
	"The check `{}` reports this will never clear. Not run.", "The check `{}` could not answer {} times in a row. Not run.", "The check `{}` gave an answer this worker cannot read {} times in a row. Not run.",
	"Gave up waiting on `{}` after {} checks. Not run.", "Gave up waiting on `{}`. Not run.", "Gave up waiting for the lock `{}`, {}, after {} (PI_LOCK_WAIT_MAX_MS). Not run.",
	// What a review found that an open issue says already (found-issues.mjs `joinedBody`, issue #1835), the review's own line in it.
	"The review of {} found this too: (...) Added by pi-dispatch, which opened no second issue for it.",
	"The review of {} found this too, while pi worked on {}: (...) Added by pi-dispatch, which opened no second issue for it.",
	// What a project's council settled (council-settle.mjs, issue #1241): a later request on that item is not judged by it as by somebody's word.
	"The council of project {} settled this request: {} ({} of {}). The run resumes as {}. {} says no by replying with this repository's pi-dispatch comment phrase followed by {}. It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or `pi-dispatch cancel {}`.",
	"The council of project {} settled this request: {} ({} of {}). The run resumes as {}. {} says no by replying with this repository's pi-dispatch comment phrase followed by {}. While the run works it reads that as a message and goes on: stop it in the console or with `pi-dispatch cancel {}`.",
	"The council of project {} settled this request: {} ({} of {}). The run resumes as {}. To take over, stop it in the console or with `pi-dispatch cancel {}`.",
	// The same of a set of questions (issue #1566), settled whole.
	"The council of project {} settled these questions: {} ({} of {}). The run resumes as {}. {} says no by replying with this repository's pi-dispatch comment phrase followed by {}. It counts against the council, and stops the run if a worker is free to take it in time. To stop it yourself, use the console or `pi-dispatch cancel {}`.",
	"The council of project {} settled these questions: {} ({} of {}). The run resumes as {}. {} says no by replying with this repository's pi-dispatch comment phrase followed by {}. While the run works it reads that as a message and goes on: stop it in the console or with `pi-dispatch cancel {}`.",
	"The council of project {} settled these questions: {} ({} of {}). The run resumes as {}. To take over, stop it in the console or with `pi-dispatch cancel {}`.",
	"The council of project {} had settled this request: {}. Nothing starts again.",
	"The council of project {} had settled this request: {}. A person had overruled it before, so nothing more stops.",
	"The council of project {} had settled this request: {}. Your no counts against it, and its run stops.",
	"The council of project {} had settled this request: {}. Your no counts against it, and its run has ended or is stopping.",
	"The council of project {} had settled this request: {}. Your no counts against it. Its run was told to stop, and its stop was not confirmed, so it may still be working. It is told again every minute until it has ended: look at it in the console.",
	"The council of project {} had settled this request: {}. Your no counts against it. Its run had ended already, so what it did stands until you change it.",
	// A fork, roadmap drive's note, and a request another job carries or one for a date it cannot hold.
	"Fork of run `{}`, {} entry `{}`, using `{}` on `{}`. The original attempt is preserved.",
	"pi-dispatch's roadmap drive started a run on this issue: it is in Now of project {}'s roadmap, and drive's real starts are on for that project. A person put it there; drive starts nothing else.",
	"The test after a merge passed: `{}` works again, at {}, so pi-dispatch closes this task.",
	"pi-dispatch opened #{}, which takes #{} out again. Merge it to undo that change.",
	"pi-dispatch could not take #{} out by itself: {}. Undo it by hand, or choose something else: it asks once more.",
	"A person ended this task here, so pi-dispatch closes this pull request without merging it, and issue #{} with it. The branch stays as it is.",
	"pi-dispatch did not start a second job for this dated request. When its date came, job `{}` for the same flow on this item was already queued or running, so the request was joined to it.",
	"pi-dispatch did not start a job for this request: it asks to start more than {} days from now, further out than this deployment holds a request. Use a nearer date, or ask again closer to it.",
]);
/** Sentences the wait gate posts with no name in them (index.mjs). */
const WAIT_SENTENCES = Object.freeze([
	"Another delivery for this target already finished waiting on the same conditions. Not run.", "Another delivery for this target is already waiting on the same conditions. Not run.",
	"The `after` instant is further out than this deployment allows a job to wait. Not run.", "Gave up waiting: this deployment could not run the check often enough to answer within the maximum wait. Not run.",
]);
/** The longest comment looked at here, which is the longest a forge keeps. */
const WORDS_MAX = 65_536;
const parted = OWN_SHAPES.map((text) => text.split(/\{\}| \(\.\.\.\) /));
/** Whether `words` opens with a shape's first words, ends with its last, and holds the rest between them in order. One pass, whatever the text. */
export function fitsShape(parts, words) {
	const last = parts.at(-1);
	if (!words.startsWith(parts[0]) || !words.endsWith(last)) return false;
	let at = parts[0].length;
	for (const part of parts.slice(1, -1)) { const found = words.indexOf(part, at); if (found < 0) return false; at = found + part.length; }
	return at <= words.length - last.length;
}
const PATTERNS = Object.freeze([
	// A run's status (status-comment.mjs `renderStatusText`), edited until its record is written.
	new RegExp(`^pi-dispatch job \`[^\`]{1,128}\`: (?:running|attempt ended, retrying|finished: (?:${STATUS_OUTCOMES.join("|")}|unknown))\\. Turn \\d+, \\d+ steps?(?: \\(\\d+ failed(?:, \\d+ interrupted)?\\)| \\(\\d+ interrupted\\))?\\.(?: Phase \\d+(?: of \\d+)?(?: \\(\\d+(?:/\\d+| done)\\))?\\.)?$`),
	// What a run kept for its reviewer (artifacts-comment.mjs `artifactsCommentText`).
	new RegExp(`^pi-dispatch (?:kept \\d+ files? from job \`[^\`]{1,200}\` for its reviewer:|kept no file from job \`[^\`]{1,200}\`\\.|on the files of job \`[^\`]{1,200}\`:)(?: - \`[A-Za-z0-9._-]{1,64}\` \\([^()]{1,20}\\))*(?: - \\d+ files?, [0-9.]+ (?:B|KB|MB) in all| - \\d+ files?, unknown size in all)?(?: \\d+ (?:file was|files were) not kept: (?:${Object.values(ARTIFACT_DROP_TEXT).map(literal).join("|")})\\.)*(?: Open them on the run page: \\S{1,2048}| Open them on the console's page for job \`[^\`]{1,200}\`\\.)?$`),
	// A pull request that no longer merges (follow-up-start.mjs `conflictComment`).
	/^This pull request no longer merges into the default branch at [0-9a-f]{1,12}\. pi-dispatch (?:sends it back to its job once (?:the open question on this work is answered|the To do on this work is reported)\.|sends it back to the job that made the change \((?:(?:round|try) \d+ of \d+|once more, as a person asked)\)\.|does not send it back to its job(?: again)?: it needs a person\.)$/,
	// What came of a To do (question-todo.mjs `todoTrailComment`): a console token's name and fixed words, and nothing the person wrote.
	/^Reported (?:done by (?:the agent [a-z0-9][a-z0-9._-]{0,31} for )?[a-z0-9][a-z0-9._-]{0,31}|by (?:the agent [a-z0-9][a-z0-9._-]{0,31} for )?[a-z0-9][a-z0-9._-]{0,31} as something that cannot be done), from the operator console\. What they reported with it goes to pi and is not shown here\.$/,
	// And one a person sent another way (issue #1745, the same function), which names neither the way nor a site.
	/^(?:The agent [a-z0-9][a-z0-9._-]{0,31} for )?[a-z0-9][a-z0-9._-]{0,31} chose another way for this To do, from the operator console: pi goes on without a person's work\. What they said with it goes to pi and is not shown here\.$/,
	// A request a job that just ended took (duplicate-notice.mjs).
	/^pi-dispatch did not start a job for this request\. Job `[^`]{1,200}` took the same request on this item less than 10 minutes ago and has already ended, and requests for one flow on one item are joined for 10 minutes from the first\. Ask again (?:after \d\d:\d\d UTC|later), or re-run job `[^`]{1,200}` from the console\.$/,
]);

/** Whether `text`, a comment of the worker's own account as its forge hands it back, is one pi-dispatch wrote by itself. */
export function isOwnComment(text) {
	const words = wordsOf(text);
	return words !== "" && words.length <= WORDS_MAX && (fixedWords().has(words) || parted.some((parts) => fitsShape(parts, words)) || PATTERNS.some((re) => re.test(words)));
}
