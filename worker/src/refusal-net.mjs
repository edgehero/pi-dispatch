/**
 * The refusal net (issue #969, `REQ-JOB-STATUS-COMMENTS`, `DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK`).
 *
 * A forge job refused before it spent anything must say why on the item that asked for it: a label trigger fires on the
 * add, so a refusal that posts nothing leaves the requester (a person, or a dispatcher that reads the label as "a job is
 * requested") waiting for a job that will never come. Most refusals post their own fixed sentence at their call site.
 * Several did not: the pickup's model selection (`auth-mixed-billing`, `model-selection-policy-changed`, the other
 * `auth-*` and `subscription-*` refusals), `settings-overlay-invalid`, the processor's subscription admission, and the
 * prepare stage's refusals (`sha-gone`, the `pi-*` caps, the `skills-dir-*` refusals; OQ-023, accepted as "noticed rather
 * than designed").
 *
 * WHY ONE NET AND NOT A COMMENT AT EACH SITE. There are more than eighty returned refusals between the pickup and the
 * container, and every silent one found was silent by omission, not by decision. A comment added at each site fixes
 * those and misses the next one written. So the pickup counts what an attempt posts (`attemptComment`), and an attempt
 * that ends as a refusal before spend having posted NOTHING posts the reason catalog's sentence for its reason. The
 * catalog's sentences are fixed and path-free by its own rule and test, so each one may be posted as it stands, and an
 * operator reading `docs/reasons.md` reads word for word what the issue was told.
 *
 * WHAT IT NEVER DOES. It never throws, never changes the result, never retries, and never runs for a throw (a deferral,
 * an infrastructure retry, a held wait), so `CONST-RETRY-INFRA-ONLY` and `CONST-BUDGET-BEFORE-TOKENS` stand as they were:
 * it posts after the refusal, through the same adapter every refusal comment uses, which mints exactly as they do.
 *
 * WHAT IT LEAVES ALONE, and why each:
 *   - a local job: `REQ-LOCAL-JOB-VISIBILITY` already puts the reason on the `job_completed` line, and a cron package
 *     canary (always local) has no item to tell;
 *   - an answer draft, a watch and a question grouping: each has its own surface and its own refusal handling;
 *   - a person's report of a To do (issue #1470): it was given on the console, not on its item, and the question step decides
 *     what its item hears of a refusal (issue #1501: the net posted on the item what that step had kept off it);
 *   - a lost-lock replay: the first attempt already ran this net before its completion was refused;
 *   - the reasons in SILENT_REFUSALS, each silent by a recorded decision.
 *
 * NO PHRASE GUARD, unlike the label receipt (terminal-receipt.mjs): no refusal comment has ever carried one, the bot-loop
 * guard drops the worker's own comments before any phrase is matched (receiver/src/filter.mjs), and the sentence posted
 * here is one the catalog already holds for that reason.
 */

import { CANCELLED_BEFORE_START_COMMENT, REFUSED_UNEXPLAINED_COMMENT } from "./comment-tables.mjs";
import { isForgeKind } from "./forges.mjs";
import { explainReason } from "./reason-catalog.mjs";

/**
 * Refusals before spend that stay silent on the item by decision, each with its why. A test holds every key to the
 * reason catalog and to the list in `DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK`, both ways.
 */
export const SILENT_REFUSALS = Object.freeze({
	"not-parked": "a phrase-free reply to an item that is not parked is an ordinary comment, not a request; taking the stale parked label off is the visible act, and a comment on every such reply is the every-delivery hazard OQ-023 named",
	"recovery-superseded": "the outcome that superseded the recovery already said what it had to (processor.mjs), and docs/reasons.md says nothing is posted",
	"answer-draft-refused": "the draft's provenance check gates every credential mint, a refusal comment's included, and the adapter would drop the post anyway",
	"answer-draft-config-changed": "as answer-draft-refused: the provenance check gates every credential mint, and the adapter would drop the post anyway",
	"duplicate-request": "the notice posts its own fixed comment, and a notice too malformed to word is answered by the record alone (duplicate-notice.mjs)",
	// Issue #1126: the dated request's ends that are not refusals of the request. Each is a request carried elsewhere (a
	// held twin, a newer date, a live job), or one its requester withdrew (a label taken off), or an item that is gone:
	// a comment on each would be the noise a label change already explains on the item itself.
	"deferred-start-duplicate": "another job holds the same request for the same date, and starts at that date; a comment for every re-fired label would be the label spam the dated lease exists to absorb",
	"deferred-start-replaced": "the request's date was moved and the job holding the new date carries it; the person who moved the date already knows",
	"deferred-start-pending": "a job label re-fired while a dated hold waits on the item; the hold was woken and decides, and a comment on every forge re-fire would be noise",
	"deferred-start-label-removed": "the person who removed the job label withdrew the request themselves, and the removal is on the item",
	"deferred-start-cancelled": "the person who removed the date label cancelled the request themselves, and the removal is on the item",
	"deferred-start-item-gone": "the item no longer exists, so there is nothing to comment on",
	// Issue #1309 part 4: the item closed while the job waited, so the request ended with it.
	"item-closed": "the item is closed, and its close already says why nothing started: a comment there would call people back to work that is done",
	// Issue #1358: the task's own run is there, and the person asked for one.
	"task-already-started": "pi-dispatch put the label on itself, and the run the person asked for is there: a comment would say that something they asked for did not start",
	"task-not-started": "the task's page said that its run was not started and how to start it, and a person may have started it since: a comment would answer nothing they asked. A job that outwaited its item's record is on its task and in the runs with the reason",
	// Issue #1309 part 3: a follow-up is the worker's own start, so there is nobody on the item to tell that it did not go.
	"follow-up-cap": "nobody asked for this run on the item; the item's record and card say that following stopped and why",
	"follow-up-repeat": "nobody asked for this run on the item; the item's record and card say that following stopped and why",
	"follow-up-item-spend": "nobody asked for this run on the item; the item's record and card say that following stopped and why",
	"follow-up-head-taken": "nobody asked for this run on the item, and whoever pushed to the branch knows it",
	"follow-up-off": "a person turned it off, and nobody asked for this run on the item",
	"follow-up-stale": "what the follow-up was for is gone, and nobody asked for this run on the item",
	"deferred-start-trigger-gone": "a cron trigger fired by hand has no item to tell, and the command line and the record say it",
});

/**
 * Wrap the comment adapter for ONE attempt and count the calls made through it. The count is of calls MADE, not of
 * posts that succeeded: the adapter swallows a failed POST and logs it, and a second post after it would put the same
 * refusal on the item twice. `comment` is null when there is no adapter, so `if (said.comment)` reads as `if (deps.comment)`
 * did. Never shared between jobs: the processor's deps are, so the count must not live on them.
 *
 * With `wait` (issue #1580) what the attempt says before its container starts is kept until `go`, or left unsaid by `drop`: one that a fault
 * stopped goes back in line, and its item hears that instead of a refusal at every try. After `go` each text is posted at once.
 */
export function attemptComment(comment, { wait = false } = {}) {
	let count = 0;
	let kept = wait ? [] : null;
	return {
		comment: typeof comment === "function" ? (data, text) => {
			count += 1;
			return kept === null ? comment(data, text) : void kept.push([data, text]);
		} : null,
		posted: () => count,
		async go() {
			const texts = kept ?? [];
			kept = null;
			for (const [data, text] of texts) await Promise.resolve().then(() => comment(data, text)).catch(() => {});
		},
		drop: () => { kept = null; },
	};
}

/**
 * The text the net posts for this attempt, or null when it posts nothing: `{ text, unexplained }`, where `unexplained`
 * says the catalog had no sentence for the reason and the fixed fallback was chosen. Pure, and never throws.
 */
export function refusalNetText({ data, result, posted = 0, replay = false } = {}) {
	try {
		if (result === null || typeof result !== "object" || result.outcome !== "policy" || result.budgetReserved !== false) return null;
		const reason = result.reason;
		if (typeof reason !== "string" || reason === "") return null;
		if (posted !== 0 || replay === true) return null;
		// The item heard why by another way than this attempt's own adapter: a question that opened again says so itself (issue #1567).
		if (result.itemTold === true) return null;
		if (data === null || typeof data !== "object" || !isForgeKind(data.kind)) return null;
		if (data.target === null || typeof data.target !== "object") return null;
		if (data.answerDraft || data.purpose === "answer-draft" || data.watch || data.questionGrouping || data.modelPoolCheck || data.dispatcherDecision || data.taskDraft || data.fixDraft || data.todoReport !== undefined) return null;
		if (Object.hasOwn(SILENT_REFUSALS, reason)) return null;
		// The pickup's cancel rewrite (index.mjs) turns a refusal that ended after the operator's cancel was acknowledged
		// into `operator-cancel`; the catalog's sentence for that token is the general one shared with a cancel mid-run,
		// so the net posts the before-start sentence the pickup's own cancel posts.
		if (reason === "operator-cancel") return { text: CANCELLED_BEFORE_START_COMMENT, unexplained: false };
		const explained = explainReason(reason, { why: typeof result.why === "string" ? result.why : null });
		if (explained.known === true && typeof explained.sentence === "string" && explained.sentence !== "") return { text: explained.sentence, unexplained: false };
		return { text: REFUSED_UNEXPLAINED_COMMENT, unexplained: true };
	} catch {
		return null;
	}
}
