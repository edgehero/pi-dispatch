/**
 * The trigger gate: decide whether a verified webhook becomes a paid agent job, and if so with what
 * shape. This is CONST-TRIGGER-AUTHOR-GATE made executable -- the independent controls it names (label
 * allowlist, comment author_association, pull_request author gate, bot-loop guard) plus the
 * INT-WEBHOOK-PAYLOAD-SUBSET extraction that keeps the job carrying only the named fields.
 *
 * Pure and total: imports nothing, touches no I/O, and NEVER throws. A rejected event returns
 * `{ enqueue: false, reason }`; an accepted one returns `{ enqueue: true, job }`. Purity is the point --
 * the whole gate is decidable offline from its inputs, so the security-critical decision is unit testable
 * without a server, a socket, or a queue.
 *
 * The evaluation ORDER is fail-closed and load-bearing:
 *   0. A non-numeric `sender.id` is rejected FIRST. It must precede the `=== selfId` compare, because
 *      `undefined === selfId` is `false` and would fall through to enqueue -- failing OPEN on a
 *      malformed payload. Missing identity is a reject, never a pass.
 *   1. The bot-loop guard (`sender.id === selfId`) runs UNCONDITIONALLY, before any author/label check.
 *      Under a PAT the harness is repo OWNER and would clear the author gate, so a completion comment the
 *      harness posts -- or the flow's own push to a PR head, which fires `pull_request.synchronize` -- is
 *      an event that passes the gate: an unbounded paid recursion. Gating this drop behind the author
 *      check would reintroduce exactly that loop.
 *   2. Only then route on event + action: issue label, author-gated comment, or pull_request.
 *
 * PR GATE (security-critical), three arms, and WHICH FIELD each reads is the load-bearing part:
 *   - `labeled` is self-gating: only collaborators can apply labels, so the label predicate IS the
 *     approval, exactly as on the issue label path. No author check at all, deliberately.
 *   - auto actions (`opened|synchronize|reopened`) fire only when the PR `author_association` is a
 *     collaborator, so a stranger's fork PR never auto-fires.
 *   - a submitted review (`review_submitted`, issue #66) fires on the REVIEWER's
 *     `review.author_association`, NEVER the PR author's. This is the first GitHub event where the actor
 *     and the PR author are DIFFERENT PEOPLE, which is why the auto-action shortcut of gating on the PR
 *     author does not carry: a collaborator reviewing a stranger's fork PR must run, and a stranger
 *     reviewing their own PR must not. Reading `pr.author_association` here inverts both halves at once.
 * All three are hard-coded here, never config-optional -- an ungated auto-trigger is an unbounded paid run
 * started by whoever opens a fork PR (CONST-TRIGGER-AUTHOR-GATE, job-budget rules).
 *
 * CLOSE ROUTES (issue #231): `issues.closed` and `pull_request.closed` route over the close-trigger
 * groups (`triggers.issue` / `triggers.prClose`) via the ONE shared derivation in ./close.mjs. Their
 * gate is `closerAuthorized`, the OPTIONAL sixth parameter: the receiver's pre-resolved answer to
 * "does the account that closed this item hold write access". It is a parameter because this module
 * is pure and that answer needs a network lookup the receiver performs (only when
 * `wantsCloserAuthority` below says a rule wants this close). Strict `=== true` -- anything else,
 * absence included, fails closed for ordinary forge jobs. A match-only local listener may instead
 * grant its exact configured `closeActors` login (#951); self refusal and close predicates still apply.
 * Existing five-argument call sites keep their behavior.
 *
 * `selfId` is the numeric id of whichever identity posts as the harness (the App's bot user, or the PAT
 * user); `deliveryId` is the `X-GitHub-Delivery` GUID, carried into the job for downstream dedup.
 */
import { selectedLocks } from "@edgehero/pi-dispatch/triggers";
import { findCloseRule } from "./close.mjs";
import { addedMayOpen, flowOverrideOf, heldCandidateOr, labelSet, matchedLabel, matchesRule, removalWakes, steerModeOf } from "./predicate.mjs";
import { hasParkedLabel } from "@edgehero/pi-dispatch/parked";
import { routeCommentOrAnswer } from "./off-comment.mjs";
import { commentDeferredStart, isDateLabel, labelDeferredStart } from "@edgehero/pi-dispatch/deferred-start";

const AUTHOR_ALLOWLIST = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);
const LABEL_ACTIONS = new Set(["opened", "labeled", "reopened"]);
export const PR_ACTIONS = new Set(["labeled", "opened", "synchronize", "reopened"]);
const PR_AUTO_ACTIONS = new Set(["opened", "synchronize", "reopened"]);
// The triggers.json word for a submitted review, and the raw action GitHub sends on the
// `pull_request_review` event. They differ on purpose -- see the routing block below.
const REVIEW_ACTION = "review_submitted";
const REVIEW_EVENT_ACTION = "submitted";
// PR_AUTO_ACTIONS is deliberately NOT extended with REVIEW_ACTION: it exists only to select the
// `pr-author-not-allowed` drop reason, and the review path has reasons of its own.
//
// GitHub's close word (issue #231), byte-equal to PR_CLOSE_ACTIONS.github in the shared forge table
// (worker/src/triggers.mjs). Spelled here rather than imported, deliberately: this file is the GITHUB
// gate and already spells GitHub's action vocabulary in its own Sets above -- pulling the per-forge
// table into it would suggest this gate routes other forges' words, which it never does (each forge
// has a filter of its own, and the config grouping already consumed the table to build the groups this
// file reads). The word cannot drift: it is what the wire sends, and the route arm below matches the
// raw payload action against it.
const CLOSE_ACTION = "closed";
// A label taken off an issue or a pull request (issue #1126). It never starts a job: it may only WAKE a dated hold, so
// the worker reads the item and ends it when its label is gone. Deliberately NOT in PR_ACTIONS, which is the list of
// actions a rule may fire on and is pinned against the loader's vocabulary.
const UNLABELED_ACTION = "unlabeled";

export function filter(eventName, subset, cfg, selfId, deliveryId, closerAuthorized, { matchOnly = false, reviewAuthors, closeActors } = {}) {
	// (0) Fail-closed on identity. MUST precede the self compare -- see header, ordering constraint.
	if (typeof subset?.sender?.id !== "number") {
		return { enqueue: false, reason: "missing-sender-id" };
	}

	// (1) Bot-loop guard: unconditional, independent of the author/label outcome below.
	if (subset.sender.id === selfId) {
		return { enqueue: false, reason: "self" };
	}

	// (2) Route on event + action -> resolve { flow, target } or a drop reason.
	// Only the GITHUB rule group is ever read here: rules are grouped per forge at load
	// (receiver/src/config.mjs), so a rule an operator wrote for another forge is not merely unmatched,
	// it is unreachable from this gate.
	const action = subset.action;
	const triggers = cfg?.triggers?.github ?? {};
	let resolved;

	if (eventName === "issues" && LABEL_ACTIONS.has(action)) {
		resolved = routeIssueLabel(subset, triggers);
	} else if (eventName === "issue_comment" && action === "created") {
		resolved = routeCommentOrAnswer(triggers, (group) => routeComment(subset, group, cfg?.triggers?.knownFlows));
	} else if (eventName === "pull_request" && PR_ACTIONS.has(action)) {
		resolved = routePullRequest(subset, triggers, action);
	} else if (eventName === "pull_request_review" && action === REVIEW_EVENT_ACTION) {
		// A SECOND event name on the SAME route, not a fifth on.type (issue #66): a review is an event about
		// a pull request, and GitLab's analogue `approved` already rides on.type "pull_request", so a new
		// type would make one forge's review a type and the other's an action. The route is handed the
		// CANONICAL word because that is what triggers.json spells and what the rule loop matches --
		// `submitted` alone would be meaningless in a pull_request action list.
		//
		// `edited` and `dismissed` fall through to unhandled-event deliberately: an edit would re-fire on
		// text the harness has already been paid to read, and a dismissal removes a verdict rather than
		// stating one.
		resolved = routePullRequest(subset, triggers, REVIEW_ACTION, matchOnly ? reviewAuthors : undefined);
	} else if (eventName === "issues" && action === CLOSE_ACTION) {
		// The issue close-trigger route (issue #231). The closer-authority gate lives INSIDE the route,
		// after the rule match -- see routeClose for why it cannot sit up here.
		resolved = routeIssueClose(subset, triggers, closerAuthorized === true || (matchOnly && localCloseActorAllowed(subset, closeActors)));
	} else if (eventName === "pull_request" && action === CLOSE_ACTION) {
		// `closed` is deliberately NOT in PR_ACTIONS: a close rule gates on the CLOSER's resolved write
		// access while every other PR rule gates on the author's association or a collaborator's label,
		// and one route cannot gate on two different actors -- the same line config.mjs's prClose split
		// draws, which is what makes `triggers.prClose` the only list this arm ever reads.
		resolved = routePrClose(subset, triggers, closerAuthorized === true || (matchOnly && localCloseActorAllowed(subset, closeActors)));
	} else if ((eventName === "issues" || eventName === "pull_request") && action === UNLABELED_ACTION) {
		// Issue #1126: a removed date label, or a removed job label of a rule, may cancel a dated hold. Guards 0 and 1
		// above already ran, so the harness's own removals and a payload with no sender wake nothing. Any other removal
		// is the `unhandled-event` it always was.
		resolved = routeUnlabeled(eventName, subset, triggers);
	} else {
		return { enqueue: false, reason: "unhandled-event" };
	}

	// A drop is returned as it is, except a phrase-free reply that failed ONLY for the missing parked marker (issue #638,
	// DES-AWAIT-INPUT-ENDS-THE-JOB): that one also carries `heldCandidate`, the job the parked-reply route would have
	// built, through the SAME `build` below, so the receiver can hold it for a run that is parking right now and the job
	// that run starts is byte for byte the one the marker would have produced. Still a drop: nothing here enqueues it.
	// Local listeners reuse this authorization and predicate decision, but none of the forge job's
	// text or execution metadata. The author exception above is unreachable on a normal forge job.
	if (matchOnly) return { enqueue: resolved.enqueue === true, ...(resolved.reason ? { reason: resolved.reason } : {}) };
	// The wake notice a route asked for (issue #1126), as `wakes` beside the result: where the item is and which delivery
	// said so, nothing the item said. The receiver adds it to the queue, and the worker promotes that item's held dated
	// jobs. Split off the route first, so no drop or job carries the route's own `wake`.
	const { wake, ...route } = resolved;
	const wakes = wake !== undefined ? [{ repo: subset.repository?.full_name, target: wake, trigger: { event: eventName, action, deliveryId, sender: { id: subset.sender.id } } }] : [];
	const withWakes = (result) => wakes.length > 0 ? { ...result, wakes } : result;
	if (!route.enqueue) return withWakes(heldCandidateOr(route, build));
	return withWakes(build(route));

	// The job from a resolved route. One function for every route and for the held candidate (issue #638), declared
	// here so it closes over this delivery's subset and ids.
	function build(resolved) {
		// (3) Build the job from the INT-WEBHOOK-PAYLOAD-SUBSET fields only. No sender.login (not in the
		// subset), provider/model/maxTurns only when the matched rule named them (absent, the worker fills the
		// deployment default, #502), no field outside the subset --
		// with two trigger-context additions (issue #49): `matched` is harness-computed, the filter's own
		// decision record naming the triggers.json entry that fired (not payload data at all); `comment`,
		// present only on the comment route, carries the invoking comment's body/author_association, both
		// fields INT-WEBHOOK-PAYLOAD-SUBSET already names.
		//
		// `packages` and `image` are harness-computed EXECUTION knobs read off the matched triggers.json entry
		// (like `matched`), never payload data -- REQ-GLOBAL-PI-OVERLAY's per-trigger control over loading the
		// operator-staged pi packages, and INT-TRIGGERS-FILE-CONTRACT's per-trigger container image. Both sit at
		// JOB level, NOT inside `trigger`: `trigger` is the descriptive context object carried verbatim into
		// /job/event.json (INT-CONTAINER-JOB-INPUTS) and must stay descriptive, so an execution switch has no
		// business there. Both are omitted entirely when the matched rule did not set them, so an unflagged
		// trigger's job literal is byte-identical to today's.
		const job = {
			repo: subset.repository?.full_name,
			target: resolved.target,
			// EXACTLY ONE of flow/command, decided by the matched rule (issue #189; the shared parser enforces
			// the exclusivity at load). A command rule dispatches a registered pi extension command instead of
			// resolving a flow, and its job must carry NO flow key at all -- a present-and-undefined flow would
			// change the enqueued bytes for every consumer that serializes the job. The spread keeps a flow
			// rule's literal byte-identical to what it always was.
			...(resolved.command !== undefined ? { command: resolved.command } : { flow: resolved.flow }),
			...(resolved.packages !== undefined ? { packages: resolved.packages } : {}),
			...(resolved.image !== undefined ? { image: resolved.image } : {}),
			// #227. A SEPARATE spread, and this is the whole of the bug it replaces: folded into the `image`
			// conditional above, a trigger that named a venue but no image had its venue silently dropped here --
			// it loaded, validated, reached this function on the rule, and then ran on the default. That is
			// exactly the destructive absence `validateBackend`'s near-miss sweep refuses a misspelling for,
			// arriving through the plumbing instead of the spelling, one file downstream of the guard.
			...(resolved.backend !== undefined ? { backend: resolved.backend } : {}),
			// #291. A separate spread, the backend line's rule one field over: folded into a neighbour's
			// conditional, a trigger that named only exclusions would have them silently dropped here -- and a
			// dropped exclusion runs the job WITH the tool, the destructive absence the loader's own sweep
			// refuses a misspelling for, arriving through the plumbing instead of the spelling.
			...(resolved.excludeTools !== undefined ? { excludeTools: resolved.excludeTools } : {}),
			// Issue #800, each its own spread by the same rule: a dropped list runs the job with what the file takes away.
			...(resolved.excludeExtensions !== undefined ? { excludeExtensions: resolved.excludeExtensions } : {}),
			...(resolved.excludeExtensionTools !== undefined ? { excludeExtensionTools: resolved.excludeExtensionTools } : {}),
			// REQ-MCP-OPERATOR-SERVERS. Its own spread, the excludeTools rule above: a dropped list runs
			// the job without its servers.
			...(resolved.mcp !== undefined ? { mcp: resolved.mcp } : {}),
			...(resolved.privateEndpoints !== undefined ? { privateEndpoints: resolved.privateEndpoints } : {}),
			// Issue #1394: the named locks, its own spread by the same rule: a dropped list runs the job beside the jobs it waits for.
			...(resolved.locks !== undefined ? { locks: resolved.locks } : {}),
			// Issue #1409: the thinking level, its own spread by the same rule: a dropped level runs the job at pi's default.
			...(resolved.thinkingLevel !== undefined ? { thinkingLevel: resolved.thinkingLevel } : {}),
			// Issue #1321: the labels a machine must hold to run the job, which this service places it by. Absent, none.
			...(resolved.requires !== undefined ? { requires: resolved.requires } : {}),
			// #502. One spread PER FIELD, the excludeTools rule above: folded into one conditional, a trigger
			// that named only a model would have its provider's absence decide whether the model survives,
			// and a dropped model runs the job on the deployment default while the file reads as chosen.
			...(resolved.provider !== undefined ? { provider: resolved.provider } : {}),
			...(resolved.model !== undefined ? { model: resolved.model } : {}),
			...(resolved.maxTurns !== undefined ? { maxTurns: resolved.maxTurns } : {}),
			...(resolved.models !== undefined ? { models: resolved.models } : {}), ...(resolved.fallbackModels !== undefined ? { fallbackModels: resolved.fallbackModels } : {}), ...(resolved.modelSelection !== undefined ? { modelSelection: resolved.modelSelection } : {}), ...(resolved.auxiliaryModels !== undefined ? { auxiliaryModels: resolved.auxiliaryModels } : {}),
			// #501. Its own spread, the rule above: a dropped cap runs the job under the deployment's cap, or none,
			// while the file reads as narrowed.
			...(resolved.maxCostUsd !== undefined ? { maxCostUsd: resolved.maxCostUsd } : {}),
			// Issue #1008: the list-price allowance for subscription calls, its own spread by the same rule: a dropped one runs the
			// job's subscription calls with no dollar limit at all, while the file reads as limited.
			...(resolved.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: resolved.maxSubscriptionUsd } : {}),
			// Issue #888: the trigger's limits, each its own spread by the rule above: a dropped ceiling runs the job longer than
			// the file allows, and a dropped idle or stall limit under the deployment's, while the file reads as though it set one.
			...(resolved.idleTimeoutMinutes !== undefined ? { idleTimeoutMinutes: resolved.idleTimeoutMinutes } : {}),
			...(resolved.stallTimeoutMinutes !== undefined ? { stallTimeoutMinutes: resolved.stallTimeoutMinutes } : {}),
			...(resolved.maxMinutes !== undefined ? { maxMinutes: resolved.maxMinutes } : {}),
			// The trigger's injected skills dir (REQ-PER-TRIGGER-SKILLS), at JOB level beside image/packages and
			// NEVER inside `trigger`. That placement is sharpest here of all: `trigger` is carried into
			// /job/event.json, and a worker-host path in an agent-readable file is the leak prepare-local's
			// basename(folder) restraint already exists to prevent.
			...(resolved.skillsDir !== undefined ? { skillsDir: resolved.skillsDir } : {}),
			// REQ-TRIGGER-SECRETS. Conditional exactly like skillsDir above, so a trigger that binds no
			// secret enqueues the job data it always has. The map holds REFERENCES, never values: the
			// receiver has no resolver and reaches no vault -- the worker resolves them pre-spend.
			...(resolved.secrets !== undefined ? { secrets: resolved.secrets } : {}),
			...(resolved.secretFiles !== undefined ? { secretFiles: resolved.secretFiles } : {}),
			...(resolved.secretsProfile !== undefined ? { secretsProfile: resolved.secretsProfile } : {}),
			...(resolved.waitFor !== undefined ? { waitFor: resolved.waitFor } : {}),
			// Issue #1126: the requester's date, from the item's labels or the comment's `after`, its own spread by the
			// excludeTools rule above: a dropped date runs the job now, the one thing the person who wrote it asked not to.
			...(resolved.deferredStart !== undefined ? { deferredStart: resolved.deferredStart } : {}),
			...(resolved.instructions !== undefined ? { instructions: resolved.instructions } : {}),
			...(resolved.mayMerge === true ? { mayMerge: true, mayMergePolicy: resolved.mayMergePolicy } : {}),
			// Conditional like packages/image, and for the same reason: an unflagged job's data must stay
			// byte-identical to today's, so the key is absent rather than present-and-undefined.
			...(resolved.resume !== undefined ? { resume: resolved.resume } : {}),
			// REQ-AWAIT-INPUT (issue #625): whether the job may end awaiting a person's answer. Present only when armed,
			// resume's rule, so an unflagged job's data stays byte-identical.
			...(resolved.awaitInput === true ? { awaitInput: true } : {}),
			...(resolved.gates !== undefined ? { gates: resolved.gates, ...(resolved.gateTimeout !== undefined ? { gateTimeout: resolved.gateTimeout } : {}), ...(resolved.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: resolved.gateBudgetRaiseUsd } : {}) } : {}),
			// Issue #644: the progress tool and the forge status comment, each present only when armed, awaitInput's rule.
			...(resolved.progress === true ? { progress: true } : {}),
			...(resolved.proposeViews === true ? { proposeViews: true } : {}),
			...(resolved.statusComment === true ? { statusComment: true } : {}),
			// Issue #645: durable runs, present only when armed, the same rule.
			...(resolved.recover === true ? { recover: true } : {}),
			// Issue #646: steering a running job, present only when armed, the same rule.
			...(resolved.steer === true ? { steer: true } : {}),
			// Issue #646: how this phrase comment steers a job of its trigger that is already running, set only on the comment
			// route of a steer-armed trigger (never a parked reply, never a command). The receiver reads it to try the run's
			// inbox before it enqueues, and `enqueueForgeJob` names its fields, so it never reaches a queue. At JOB level, never
			// inside `trigger`, which is copied verbatim into /job/event.json.
			...(resolved.steerMode !== undefined ? { steerMode: resolved.steerMode } : {}),
			// A phrase-free reply to a parked issue (issue #625): the worker gates it on the `parked` sidecar before any spend.
			...(resolved.parkedReply === true ? { parkedReply: true } : {}),
			// How many independent sandboxes race this flow (REQ-REPLICA-RUNS). At JOB level like the rest, never
			// inside `trigger`, and for the sharpest version of that reason: this is the caller's fanout count --
			// receiver.mjs reads it to decide how many times to enqueue -- and a descriptive context object copied
			// into /job/event.json is no place for the number of jobs to create.
			...(resolved.replicas !== undefined ? { replicas: resolved.replicas } : {}),
			// Issue #1542: the entry that queued it, so the worker can tell at pickup that it was deleted. At JOB level, never inside
			// `trigger`, which the agent reads.
			...(triggers.queuedBy?.[resolved.matched?.index] !== undefined ? { queuedBy: triggers.queuedBy[resolved.matched.index] } : {}),
			trigger: {
				event: eventName,
				action,
				deliveryId,
				sender: { id: subset.sender.id, ...(subset.sender.bot === true && { bot: true }) },
				matched: resolved.matched,
				...(resolved.comment ? { comment: resolved.comment } : {}),
				// The invoking review, present only on the review route (issue #66), sibling of `comment` and
				// carried for the same reason: without it a "Request changes: rename the helper" review starts a
				// job that cannot know what was asked. All four fields are named by INT-WEBHOOK-PAYLOAD-SUBSET and
				// the body stays DATA all the way down (CONST-ISSUE-TEXT-IS-DATA).
				//
				// NOTE the pair above: `event` is `pull_request_review` and `action` is the raw `submitted`,
				// byte-for-byte what GitHub sent. `matched.action` is the canonical `review_submitted`, because
				// `matched` names the triggers.json entry that fired rather than the payload. This is the first
				// GitHub case where the two differ, and INT-CONTAINER-JOB-INPUTS says so.
				...(resolved.review ? { review: resolved.review } : {}),
			},
		};
		return { enqueue: true, job };
	}
}

/** Issue label path: the label allowlist IS the human approval gate -- only collaborators can label. */
function routeIssueLabel(subset, triggers) {
	const L = labelSet(subset.issue?.labels);
	const stale = staleDateLabel(subset, L, { type: "issue", number: subset.issue?.number });
	if (stale !== null) return stale;
	// Issue #1852: the label this event added opens a rule of its own, never the first rule some label on the item fits.
	const added = subset.label?.name;
	const rule = (triggers.label ?? []).find((one) => addedMayOpen(added, one.predicate) && matchesRule(L, one.predicate));
	if (rule === undefined) {
		return { enqueue: false, reason: "no-allowlisted-label" };
	}
	const locks = selectedLocks(rule, subset.repository?.full_name);
	if (locks === null) return { enqueue: false, reason: "no-repository" };
	return {
		enqueue: true,
		// A command rule (issue #189) skips flow resolution entirely: the label match IS the dispatch.
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
		packages: rule.packages, // the MATCHED rule's fields -- rules in one file may differ on them
		image: rule.image, backend: rule.backend, excludeTools: rule.excludeTools, excludeExtensions: rule.excludeExtensions, excludeExtensionTools: rule.excludeExtensionTools, mcp: rule.mcp, privateEndpoints: rule.privateEndpoints, locks, thinkingLevel: rule.thinkingLevel, requires: rule.requires,
		provider: rule.provider, model: rule.model, maxTurns: rule.maxTurns, models: rule.models, fallbackModels: rule.fallbackModels, ...(rule.modelSelection !== undefined ? { modelSelection: rule.modelSelection } : {}), ...(rule.auxiliaryModels !== undefined ? { auxiliaryModels: rule.auxiliaryModels } : {}), maxCostUsd: rule.maxCostUsd, ...(rule.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: rule.maxSubscriptionUsd } : {}), idleTimeoutMinutes: rule.idleTimeoutMinutes, stallTimeoutMinutes: rule.stallTimeoutMinutes, maxMinutes: rule.maxMinutes,
		skillsDir: rule.skillsDir,
		secrets: rule.secrets,
		secretFiles: rule.secretFiles,
		secretsProfile: rule.secretsProfile,
		waitFor: rule.waitFor,
		instructions: rule.instructions,
		mayMerge: rule.mayMerge, mayMergePolicy: rule.mayMergePolicy,
		resume: rule.resume,
		awaitInput: rule.awaitInput, gates: rule.gates, gateTimeout: rule.gateTimeout, gateBudgetRaiseUsd: rule.gateBudgetRaiseUsd,
		progress: rule.progress,
		proposeViews: rule.proposeViews,
		statusComment: rule.statusComment,
		recover: rule.recover,
		steer: rule.steer,
		replicas: rule.replicas,
		matched: { index: rule.index, type: "label", label: typeof added === "string" && L.has(added) && !isDateLabel(added) ? added : matchedLabel(L, rule.predicate) },
		// Issue #1126: a `pi:after:` label on the item dates the job, whichever label's event fired the rule.
		deferredStart: labelDeferredStart(subset.issue?.labels, rule.predicate),
		target: { type: "issue", number: subset.issue?.number, title: subset.issue?.title, body: subset.issue?.body },
	};
}

/**
 * A `labeled` delivery that names a date label its own labels do not carry (issue #1126). Dropped as
 * `deferred-start-label-gone` with a wake notice, and never a job: a job built from it would read the labels left and,
 * with the date gone, run now. Null for every other delivery.
 *
 * Still needed where the labels a delivery carries cannot show the label it added. The poller gives each entry the
 * labels at its own moment by undoing the cycle's later entries (`labelsAtEachEntry`, poller.mjs), which shows every
 * removal the feed lists, but not one it does not: a label deleted from the repository leaves the items it was on with
 * no `unlabeled` entry. And a webhook delivered late, or sent again, can carry labels from after the removal.
 */
function staleDateLabel(subset, L, target) {
	if (subset.action !== "labeled") return null;
	const added = subset.label?.name;
	if (!isDateLabel(added) || L.has(added)) return null;
	return { enqueue: false, reason: "deferred-start-label-gone", wake: target };
}

/**
 * A label taken off an issue or a pull request (issue #1126): a wake notice when the removed label is a date label or a
 * positive selector of a label or pull-request rule, else the `unhandled-event` every removal was before. Never a job.
 */
function routeUnlabeled(eventName, subset, triggers) {
	const removed = subset.label?.name;
	if (typeof removed !== "string" || !removalWakes([removed], [triggers.label, triggers.pullRequest, triggers.offSelectors])) return { enqueue: false, reason: "unhandled-event" };
	const number = eventName === "pull_request" ? subset.pull_request?.number : subset.issue?.number;
	if (!Number.isInteger(number)) return { enqueue: false, reason: "unhandled-event" };
	return { enqueue: false, reason: "deferred-start-wake", wake: { type: eventName === "pull_request" ? "pull_request" : "issue", number } };
}

/**
 * Comment path: author_association is the approval gate (no label event to carry it).
 *
 * `knownFlows` is passed separately because it is NOT a per-forge rule -- it is the whole file's flow
 * vocabulary, and it bounds which names a comment may summon rather than which rules may match.
 */
function routeComment(subset, triggers, knownFlows, assumeParked = false) {
	if (!AUTHOR_ALLOWLIST.has(subset.comment?.author_association)) {
		return { enqueue: false, reason: "author-not-allowed" };
	}
	const phrase = triggers.comment?.phrase;
	const body = subset.comment?.body;
	const phraseHit = typeof phrase === "string" && typeof body === "string" && body.includes(phrase);
	// A reply WITHOUT the phrase resumes a parked issue (issue #625, parked.mjs): only on an issue (a pull request's key
	// needs its head branch, which costs a token to read, so its reply keeps the phrase), only when the comment
	// trigger arms run.resume and is not a command, and only when the forge says the issue carries the marker. The
	// author gate above already ran: this widens WHICH comments start a job, never WHO may. The marker is a hint; the
	// worker refuses the job before any spend unless the key's `parked` sidecar exists.
	const parkedCandidate = !phraseHit && typeof phrase === "string" && typeof body === "string" && triggers.comment?.resume === true && triggers.comment?.command === undefined && subset.issue?.pull_request !== true;
	const parkedReply = parkedCandidate && (assumeParked || hasParkedLabel(subset.issue?.labels));
	if (!phraseHit && !parkedReply) {
		// Issue #638: a reply that fails ONLY for the missing marker (the run asked its question and is still parking, so
		// the label is not on yet) is still a drop, but it carries the route the marker would have taken, built by this
		// same function with the marker assumed (so every other rule above still decided it). The receiver holds it for a
		// run that is parking on this target, or drops it exactly as today.
		if (parkedCandidate) {
			const held = routeComment(subset, triggers, knownFlows, true);
			if (held.enqueue) return { enqueue: false, reason: "no-trigger-phrase", heldResolved: held };
		}
		return { enqueue: false, reason: "no-trigger-phrase" };
	}
	// On a COMMAND rule (issue #189) the whole flow-resolution block below -- default flow, the `<phrase>
	// <flow>` trailing-word override, and the `no-flow` refusal -- is deliberately UNREACHABLE: the phrase
	// alone fires the command, and everything after it is comment DATA (the handler can read the full
	// delivery via /job/event.json), never a flow lookup. Routing trailing words through the override
	// would hand any collaborator two levers this trigger's author never granted: retarget the command
	// trigger onto a known flow by appending its name, or suppress it outright (the `no-flow` arm) with a
	// word that resolves nowhere. Which flows exist is the operator's file's business, not the commenter's.
	const command = triggers.comment.command;
	let flow;
	if (command === undefined) {
		// Default to the configured flow; an explicit `<phrase> <flow>` overrides only when `<flow>` is a
		// known flow name, so a comment cannot summon an unlisted flow.
		flow = flowOverrideOf(body, phrase, knownFlows) ?? triggers.comment.defaultFlow;
		if (flow === null || flow === undefined || flow === "") {
			return { enqueue: false, reason: "no-flow" };
		}
	}
	// An issue_comment on a PR carries issue.pull_request; its issue.number IS the PR number and the
	// issue title/body are the PR's. Route it as a pull_request target so the flow gets PR context and
	// does not mint a fresh pi/issue-<n> branch. head/base are absent here (not in the comment payload);
	// the flow resolves them from the number via `gh`.
	const isPR = subset.issue?.pull_request === true;
	// Issue #1126: `<phrase> [<flow>] after <instant>` dates the request. Only a phrase comment of a flow rule: a command
	// rule keeps every trailing word as data (above), and a parked reply answers a run that is waiting now.
	const deferredStart = phraseHit && command === undefined ? commentDeferredStart(body, phrase, knownFlows) : undefined;
	return {
		enqueue: true,
		...(command !== undefined ? { command } : { flow }),
		// The single comment trigger IS the matched rule here, so its opt-in is the job's. A `<phrase>
		// <flow>` override changes WHICH flow runs, never which triggers.json entry authorized it.
		packages: triggers.comment.packages,
		image: triggers.comment.image, backend: triggers.comment.backend, excludeTools: triggers.comment.excludeTools, excludeExtensions: triggers.comment.excludeExtensions, excludeExtensionTools: triggers.comment.excludeExtensionTools, mcp: triggers.comment.mcp, privateEndpoints: triggers.comment.privateEndpoints, locks: triggers.comment.locks, thinkingLevel: triggers.comment.thinkingLevel, requires: triggers.comment.requires,
		provider: triggers.comment.provider, model: triggers.comment.model, maxTurns: triggers.comment.maxTurns, models: triggers.comment.models, fallbackModels: triggers.comment.fallbackModels, ...(triggers.comment.modelSelection !== undefined ? { modelSelection: triggers.comment.modelSelection } : {}), ...(triggers.comment.auxiliaryModels !== undefined ? { auxiliaryModels: triggers.comment.auxiliaryModels } : {}), maxCostUsd: triggers.comment.maxCostUsd, ...(triggers.comment.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: triggers.comment.maxSubscriptionUsd } : {}), idleTimeoutMinutes: triggers.comment.idleTimeoutMinutes, stallTimeoutMinutes: triggers.comment.stallTimeoutMinutes, maxMinutes: triggers.comment.maxMinutes,
		skillsDir: triggers.comment.skillsDir,
		secrets: triggers.comment.secrets,
		secretFiles: triggers.comment.secretFiles,
		secretsProfile: triggers.comment.secretsProfile,
		waitFor: triggers.comment.waitFor,
		instructions: triggers.comment.instructions,
		mayMerge: triggers.comment.mayMerge, mayMergePolicy: triggers.comment.mayMergePolicy,
		resume: triggers.comment.resume,
		awaitInput: triggers.comment.awaitInput, gates: triggers.comment.gates, gateTimeout: triggers.comment.gateTimeout, gateBudgetRaiseUsd: triggers.comment.gateBudgetRaiseUsd,
		progress: triggers.comment.progress,
		proposeViews: triggers.comment.proposeViews,
		statusComment: triggers.comment.statusComment,
		recover: triggers.comment.recover,
		steer: triggers.comment.steer,
		replicas: triggers.comment.replicas,
		matched: { index: triggers.comment.index, type: "comment", phrase },
		...(parkedReply && { parkedReply: true }),
		// Issue #646: a phrase comment on a steer-armed trigger may steer a run of it that is already going. Only with the
		// phrase (a parked reply is an answer to a parked run, never a steer) and never on a command rule (the loader refuses
		// `steer` beside `command`; checked again here so a drifted file cannot reach a run). The author gate above already
		// ran: this changes where an admitted comment goes, never who may send one. The `later` grammar is `steerModeOf`'s.
		// Issue #1126: never on a dated comment, which asks for a later start and must not be pushed into a run going now.
		...(phraseHit && command === undefined && triggers.comment.steer === true && deferredStart === undefined && { steerMode: steerModeOf(body, phrase) }),
		...(deferredStart !== undefined && { deferredStart }),
		// The invoking comment rides on the trigger: body and author_association are both named by
		// INT-WEBHOOK-PAYLOAD-SUBSET, and the body stays DATA all the way down (CONST-ISSUE-TEXT-IS-DATA).
		comment: { body: subset.comment.body, author_association: subset.comment.author_association },
		target: { type: isPR ? "pull_request" : "issue", number: subset.issue?.number, title: subset.issue?.title, body: subset.issue?.body },
	};
}

/**
 * Whether the actor behind a PR event clears the write-access gate -- and WHICH actor that is.
 *
 * One expression rather than a branch inside the rule loop, deliberately (issue #66). A review is the
 * REVIEWER's say-so, never the PR author's: a collaborator reviewing a stranger's fork PR must run, and a
 * stranger reviewing their own PR must not. Reading `pr.author_association` for a review inverts both
 * halves at once, and an `authorOk` that means two different things depending on which `if` you are
 * standing in is exactly how that inversion gets silently reintroduced later. `labeled` reaches neither
 * branch: it is gated by its label predicate instead.
 */
function prAuthorOk(action, pr, review) {
	if (action === REVIEW_ACTION) return AUTHOR_ALLOWLIST.has(review?.author_association);
	return AUTHOR_ALLOWLIST.has(pr?.author_association);
}

/**
 * A `commented` review carrying nothing to act on.
 *
 * A review made only of INLINE comments arrives here with an empty body, because those comments ride
 * `pull_request_review_comment` -- an event this project does not ingest. The payload carries no
 * line-comment count and this module is pure, so it cannot tell "empty because it has line comments" from
 * "empty because it is empty", and buying a container for an empty string is the worse of the two errors.
 * The residual (a Comment-type review of line comments only never fires) is stated in SECURITY.md rather
 * than left to a drop reason.
 *
 * `approved` and `changes_requested` still fire with no body: there the verdict IS the signal.
 * Case-insensitive on `state` as belt-and-braces; `parseSubset` has already folded it.
 */
function isEmptyCommentedReview(review) {
	return String(review?.state ?? "").toLowerCase() === "commented" && String(review?.body ?? "").trim() === "";
}

/**
 * Pull-request path, three gates by action. `labeled` is gated by the label predicate
 * (collaborator-applied label = approval); auto actions (`opened|synchronize|reopened`) by the PR
 * author_association; `review_submitted` by the REVIEWER's (see `prAuthorOk`). A match-only local
 * listener may additionally name exact reviewers; ordinary forge jobs never receive that exception.
 * A trigger's optional label predicate only narrows; an empty predicate is vacuously true.
 * First matching rule (in file order) wins.
 */
function routePullRequest(subset, triggers, action, reviewAuthors) {
	const pr = subset.pull_request;
	if (pr === null || typeof pr !== "object") {
		return { enqueue: false, reason: "missing-pull-request" };
	}
	const L = labelSet(pr.labels);
	const stale = staleDateLabel(subset, L, { type: "pull_request", number: pr.number });
	if (stale !== null) return stale;
	const isReview = action === REVIEW_ACTION;
	const review = subset.review;
	const login = typeof review?.authorLogin === "string" ? review.authorLogin.toLowerCase() : null;
	const authorOk = prAuthorOk(action, pr, review) || (isReview && login !== null && Array.isArray(reviewAuthors) && reviewAuthors.includes(login));

	// The review path refuses BEFORE the rule loop, in the order routeComment uses (author, then is there
	// anything to act on, then which rule). Two consequences worth stating rather than discovering:
	// security beats content when both are true, so a stranger's empty review reports the author refusal;
	// and an operator with no review rule armed sees these reasons rather than `no-matching-pr-trigger`,
	// which `pr-author-not-allowed` below already does and which is the right trade -- "nobody may start a
	// job this way" and "there is nothing here to act on" are both facts about the DELIVERY, true whatever
	// the trigger file says.
	if (isReview) {
		if (!authorOk) return { enqueue: false, reason: "review-author-not-allowed" };
		if (isEmptyCommentedReview(review)) return { enqueue: false, reason: "no-review-body" };
	}

	let stateSkipped = false;
	for (const rule of triggers.pullRequest ?? []) {
		if (!rule.actions.has(action)) continue;
		if (action === "labeled") {
			if (!addedMayOpen(subset.label?.name, rule.predicate) || !matchesRule(L, rule.predicate)) continue; // issue #1852, as on an issue
		} else {
			// Auto action or review -- author_association is the hard gate; the predicate (if any) narrows.
			if (!authorOk) continue;
			if (!matchesRule(L, rule.predicate)) continue;
		}
		// The optional `on.reviewState` narrowing, checked LAST among a rule's tests so the flag below means
		// the verdict was the ONLY thing that failed. Unnarrowed rules carry null and fire on every verdict.
		if (isReview && rule.reviewStates !== null && rule.reviewStates !== undefined && !rule.reviewStates.has(review?.state)) {
			stateSkipped = true;
			continue;
		}
		return {
			enqueue: true,
			// A command rule (issue #189) skips flow resolution entirely: the rule match IS the dispatch.
			...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
			packages: rule.packages, // the MATCHED rule's fields -- rules in one file may differ on them
			image: rule.image, backend: rule.backend, excludeTools: rule.excludeTools, excludeExtensions: rule.excludeExtensions, excludeExtensionTools: rule.excludeExtensionTools, mcp: rule.mcp, privateEndpoints: rule.privateEndpoints, locks: rule.locks, thinkingLevel: rule.thinkingLevel, requires: rule.requires,
			provider: rule.provider, model: rule.model, maxTurns: rule.maxTurns, models: rule.models, fallbackModels: rule.fallbackModels, ...(rule.modelSelection !== undefined ? { modelSelection: rule.modelSelection } : {}), ...(rule.auxiliaryModels !== undefined ? { auxiliaryModels: rule.auxiliaryModels } : {}), maxCostUsd: rule.maxCostUsd, ...(rule.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: rule.maxSubscriptionUsd } : {}), idleTimeoutMinutes: rule.idleTimeoutMinutes, stallTimeoutMinutes: rule.stallTimeoutMinutes, maxMinutes: rule.maxMinutes,
			skillsDir: rule.skillsDir,
			secrets: rule.secrets,
			secretFiles: rule.secretFiles,
			secretsProfile: rule.secretsProfile,
			waitFor: rule.waitFor,
			instructions: rule.instructions,
			mayMerge: rule.mayMerge, mayMergePolicy: rule.mayMergePolicy,
			resume: rule.resume,
			awaitInput: rule.awaitInput, gates: rule.gates, gateTimeout: rule.gateTimeout, gateBudgetRaiseUsd: rule.gateBudgetRaiseUsd,
			progress: rule.progress,
			proposeViews: rule.proposeViews,
			statusComment: rule.statusComment,
			recover: rule.recover,
			steer: rule.steer,
			replicas: rule.replicas,
			matched: { index: rule.index, type: "pull_request", action },
			...(isReview ? { review: { id: review.id, body: review.body, state: review.state, author_association: review.author_association } } : {}),
			// Issue #1126: a date label on the pull request dates its label, auto and review jobs alike.
			deferredStart: labelDeferredStart(pr.labels, rule.predicate),
			target: buildPrTarget(pr),
		};
	}

	// "Your rule exists, this verdict was not in your list" is a different operator response from "no rule
	// matched at all", so it gets its own reason -- the same call filter-forgejo.mjs makes for a recognised
	// but unactionable action.
	if (stateSkipped) {
		return { enqueue: false, reason: "review-state-not-matched" };
	}
	// Surface the security-relevant author drop distinctly from a plain no-match so it is observable.
	if (PR_AUTO_ACTIONS.has(action) && !authorOk) {
		return { enqueue: false, reason: "pr-author-not-allowed" };
	}
	return { enqueue: false, reason: "no-matching-pr-trigger" };
}

/** Build the pull_request target. head/base are carried as DATA only -- never a clone ref (see header). */
function buildPrTarget(pr) {
	const target = { type: "pull_request", number: pr.number, title: pr.title, body: pr.body };
	if (pr.head) target.head = { ref: pr.head.ref, sha: pr.head.sha, repo: pr.head.repo?.full_name };
	if (pr.base) target.base = { ref: pr.base.ref };
	return target;
}

/**
 * Issue close path (issue #231). `matched.number` is the CLOSED ITEM's number, not the rule's
 * narrowing -- an unnarrowed rule fires for any issue, and the decision record must still name which
 * one spent it, or a once disarm is unexplainable back to an item.
 */
function routeIssueClose(subset, triggers, closerAuthorized) {
	const number = subset.issue?.number;
	// Integer or refuse, the PR arm's missing-object guard sharpened for BOTH arms: parseSubset always
	// fabricates `subset.issue` as an object, so object presence proves nothing here, and an UNNARROWED
	// rule matches on the action alone -- without this line a signed body replayed under a swapped
	// event header enqueues a paid job whose target has no number at all (and a crafted string number
	// would ride verbatim into event.json). GitHub only ever sends integers; anything else is a shape
	// this route must not spend on.
	if (!Number.isInteger(number)) {
		return { enqueue: false, reason: "missing-issue-number" };
	}
	return routeClose(
		triggers.issue,
		number,
		closerAuthorized,
		(rule) => ({ index: rule.index, type: "issue", action: CLOSE_ACTION, number, ...(rule.once === true && { once: true }) }),
		() => ({ type: "issue", number, title: subset.issue?.title, body: subset.issue?.body }),
	);
}

/**
 * PR close path (issue #231), the same guard shape routePullRequest opens with: no pull_request
 * object is a malformed delivery, refused before any rule is consulted. `matched` carries no number
 * here -- the target does, exactly as on every other pull_request match.
 */
function routePrClose(subset, triggers, closerAuthorized) {
	const pr = subset.pull_request;
	// Object AND integer number, the issue arm's rule: a pull_request object without an integer
	// number is the same malformed delivery wearing a shape, and the dedup key would otherwise read
	// `#undefined`. One reason for both cases -- to an operator they are one fact.
	if (pr === null || typeof pr !== "object" || !Number.isInteger(pr.number)) {
		return { enqueue: false, reason: "missing-pull-request" };
	}
	return routeClose(
		triggers.prClose,
		pr.number,
		closerAuthorized,
		(rule) => ({ index: rule.index, type: "pull_request", action: CLOSE_ACTION, ...(rule.once === true && { once: true }) }),
		() => buildPrTarget(pr),
	);
}

/**
 * The shared close route: one body for both arms, driving the ONE rule derivation in ./close.mjs --
 * the same findCloseRule call `wantsCloserAuthority` makes, so "which close does a rule want" can
 * never drift between the receiver's pre-lookup question and this routing answer.
 *
 * `once` rides `matched` only when literally true, mirroring how every optional job field is absent
 * rather than present-and-false: matched is the downstream disarm signal, and its consumers test
 * presence, not truthiness.
 */
function routeClose(rules, number, closerAuthorized, matchedFor, targetFor) {
	const found = findCloseRule(rules, CLOSE_ACTION, number);
	if (found.rule === undefined) {
		return { enqueue: false, reason: found.reason };
	}
	// The authority gate sits INSIDE the route and AFTER the match, deliberately. The receiver performs
	// the closer's permission lookup only for a delivery some close rule actually wants (that is what
	// `wantsCloserAuthority` exists for), so a gate BEFORE the rule loop would emit `closer-not-allowed`
	// for closes no rule matches -- a security token no lookup ever backed, telling an operator an
	// authority decision was made about a delivery nobody ever resolved. A close nothing wants is
	// `no-matching-close-trigger`, whoever closed it.
	//
	// Strict `!== true`, never truthiness: the value is the receiver's RESOLVED answer, and anything
	// else reaching here -- undefined from an unwired caller, an indeterminate lookup, a "true" string
	// or a count from a parse bug -- is a wiring fault that must fail CLOSED, the direction every gate
	// in this file already takes (CONST-TRIGGER-AUTHOR-GATE).
	if (closerAuthorized !== true) {
		return { enqueue: false, reason: "closer-not-allowed" };
	}
	const rule = found.rule;
	return {
		enqueue: true,
		// A command rule (issue #189) skips flow resolution entirely: the rule match IS the dispatch.
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
		packages: rule.packages, // the MATCHED rule's fields -- rules in one file may differ on them
		image: rule.image, backend: rule.backend, excludeTools: rule.excludeTools, excludeExtensions: rule.excludeExtensions, excludeExtensionTools: rule.excludeExtensionTools, mcp: rule.mcp, privateEndpoints: rule.privateEndpoints, locks: rule.locks, thinkingLevel: rule.thinkingLevel, requires: rule.requires,
		provider: rule.provider, model: rule.model, maxTurns: rule.maxTurns, models: rule.models, fallbackModels: rule.fallbackModels, ...(rule.modelSelection !== undefined ? { modelSelection: rule.modelSelection } : {}), ...(rule.auxiliaryModels !== undefined ? { auxiliaryModels: rule.auxiliaryModels } : {}), maxCostUsd: rule.maxCostUsd, ...(rule.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: rule.maxSubscriptionUsd } : {}), idleTimeoutMinutes: rule.idleTimeoutMinutes, stallTimeoutMinutes: rule.stallTimeoutMinutes, maxMinutes: rule.maxMinutes,
		skillsDir: rule.skillsDir,
		secrets: rule.secrets,
		secretFiles: rule.secretFiles,
		secretsProfile: rule.secretsProfile,
		waitFor: rule.waitFor,
		instructions: rule.instructions,
		mayMerge: rule.mayMerge, mayMergePolicy: rule.mayMergePolicy,
		resume: rule.resume,
		awaitInput: rule.awaitInput, gates: rule.gates, gateTimeout: rule.gateTimeout, gateBudgetRaiseUsd: rule.gateBudgetRaiseUsd,
		progress: rule.progress,
		proposeViews: rule.proposeViews,
		statusComment: rule.statusComment,
		recover: rule.recover,
		steer: rule.steer,
		replicas: rule.replicas,
		matched: matchedFor(rule),
		target: targetFor(),
	};
}

/**
 * Does this forge group arm any close trigger at all? Pure, for the receiver/poller arm: whether the
 * closer-authority machinery is worth wiring up for a delivery stream is a per-group fact, and
 * deriving it anywhere else would be a second spelling of "which groups are the close groups".
 */
export function hasCloseTriggers(group) {
	return group?.issue?.length > 0 || group?.prClose?.length > 0;
}

/**
 * Should the receiver spend a permission lookup on this delivery before calling `filter`? Pure, and
 * the SINGLE derivation shared with the route above: it calls the same findCloseRule over the same
 * groups, so the pre-lookup question and the routing answer cannot drift -- a delivery never costs a
 * lookup the route then ignores, and never routes a close the lookup never gated (./close.mjs's
 * header names exactly this hazard).
 */
export function wantsCloserAuthority(eventName, subset, group, selfId) {
	// Filter's own step-0/1 guards, replicated FIRST and in the same order (fail-closed identity, then
	// the unconditional bot-loop guard): the harness closing its own issue -- the natural last act of
	// the very flow a close trigger arms -- must not cost a lookup, and an INDETERMINATE lookup on a
	// self-delivery would answer 503 (a failed delivery in the hook's history and a `lookup-failed` count on the
	// Connections page) for traffic the filter would only ever drop as `self`.
	if (typeof subset?.sender?.id !== "number") return false;
	if (subset.sender.id === selfId) return false;
	if (eventName === "issues" && subset.action === CLOSE_ACTION) {
		// The routes' own shape guards, replicated for the same one-derivation reason as the step-0/1
		// guards above: an UNNARROWED rule matches an undefined number, so without these lines a
		// degenerate payload costs a token mint and a lookup the route then drops -- the exact "lookup
		// the route ignores" this function exists to make impossible.
		if (!Number.isInteger(subset.issue?.number)) return false;
		return findCloseRule(group?.issue, CLOSE_ACTION, subset.issue.number).rule !== undefined;
	}
	if (eventName === "pull_request" && subset.action === CLOSE_ACTION) {
		if (subset.pull_request === null || typeof subset.pull_request !== "object" || !Number.isInteger(subset.pull_request.number)) return false;
		return findCloseRule(group?.prClose, CLOSE_ACTION, subset.pull_request.number).rule !== undefined;
	}
	return false;
}

/**
 * Issue #951: an installed App is not a collaborator. Only a reviewed local listener may add its
 * exact closer login; the normal forge route still needs resolved write access. Shared with the
 * local pre-lookup question so a granted listener never depends on a redundant permission read.
 */
export function localCloseActorAllowed(subset, closeActors) {
	const login = typeof subset?.sender?.login === "string" ? subset.sender.login.toLowerCase() : null;
	return login !== null && Array.isArray(closeActors) && closeActors.includes(login);
}
