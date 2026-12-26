/**
 * The Azure DevOps trigger gate. Pure, total, and offline-testable, like its three siblings.
 *
 * The evaluation ORDER is the same fail-closed one, but step 0 does more work here than anywhere else,
 * because Azure is the only forge that identifies an actor two different ways:
 *   0. The actor must resolve to a GUID or a parseable address. Neither is a reject.
 *   1. The bot-loop guard, UNCONDITIONALLY, before any authority or tag check.
 *   2. The authority gate, for every trigger type.
 *   3. Route on the event id.
 *
 * WHY STEP 0 IS THE SHARPEST HAZARD ON THIS FORGE. `filter.mjs` rejects a non-NUMBER `sender.id` first, and
 * its header explains why: `undefined === selfId` is false, so a malformed payload would fall through and
 * ENQUEUE. That guard is correct on GitHub precisely because it demands a number -- and Azure has no
 * numbers. A pull-request actor is a GUID string; a work-item actor is `"Display Name <email>"`. Relaxing
 * the type check is exactly where the fail-open comes back, so `selfId` here is a two-field
 * `{ id, email }` and the comparison is explicit on both, with neither side allowed to be empty. The
 * consequence of getting it wrong is the one `filter-gitlab.mjs:11` exists to prevent: the harness's own
 * work-item comments re-trigger jobs, whose comments re-trigger jobs.
 *
 * TAGS ARE MATCHED ON THE DIFF, NEVER THE SET. Azure has no `labeled` event; a tag change arrives as
 * `workitem.updated` carrying a `{ oldValue, newValue }` pair. Matching the current set would fire the
 * trigger again on every later edit of any field -- a paid run per typo fix, forever. `filter-gitlab.mjs`
 * documents this trap for GitLab's `changes.labels`; Azure is its second customer, and `no-label-change`
 * is the same drop reason on purpose.
 */

import { createHash } from "node:crypto";
import { firstMatchingRule, flowOverrideOf, heldCandidateOr, labelSet, matchedLabel, matchesRule, removalWakes, removedLabels, steerModeOf } from "./predicate.mjs";
import { commentDeferredStart, hasDateLabel, labelDeferredStart } from "@edgehero/pi-dispatch/deferred-start";
import { PR_COMMENT_EVENT, PR_EVENTS, WORK_ITEM_EVENTS } from "./azure-subset.mjs";
import { hasParkedLabel } from "@edgehero/pi-dispatch/parked";
import { routeCommentOrAnswer } from "./off-comment.mjs";

/** The `pull_request` actions a trigger may name, mirrored from the loader's azure vocabulary. */
export const PR_ACTION_FOR = {
	"git.pullrequest.created": "created",
	"git.pullrequest.updated": "updated",
};

/**
 * Decide. Returns `{ enqueue: false, reason }` or `{ enqueue: true, job }`.
 *
 * `selfId` is `{ id, email }` -- see the header for why it is not one value.
 */
export function filterAzure(subset, triggers, knownFlows, selfId, authorized, deliveryId, { matchOnly = false } = {}) {
	const actor = subset?.actor ?? {};
	const hasId = typeof actor.id === "string" && actor.id !== "";
	const hasEmail = typeof actor.email === "string" && actor.email !== "";

	// (0) Fail-closed on identity. MUST precede the self compare.
	if (!hasId && !hasEmail) {
		return { enqueue: false, reason: "missing-sender-id" };
	}

	// (1) Bot-loop guard, unconditional. Both forms are compared, and an EMPTY side never matches: a
	// deployment whose selfId resolved only one of the two must not silently match every actor on the
	// other.
	const selfGuid = typeof selfId?.id === "string" && selfId.id !== "" ? selfId.id : null;
	const selfEmail = typeof selfId?.email === "string" && selfId.email !== "" ? selfId.email.toLowerCase() : null;
	if ((hasId && selfGuid !== null && actor.id === selfGuid) || (hasEmail && selfEmail !== null && actor.email === selfEmail)) {
		return { enqueue: false, reason: "self" };
	}

	// (2) The authority gate, for EVERY trigger type. Strict `!== true`, so anything that is not an
	// explicit yes refuses.
	if (authorized !== true) {
		return { enqueue: false, reason: "author-not-allowed" };
	}

	// (3) Route on the Service Hook event id.
	const event = subset.eventType;
	const group = triggers ?? {};
	let resolved;

	if (WORK_ITEM_EVENTS.has(event)) {
		resolved = event === "workitem.commented" ? routeCommentOrAnswer(group, (rules) => routeComment(subset, rules, knownFlows, "issue")) : routeWorkItemTag(subset, group, event);
	} else if (event === PR_COMMENT_EVENT) {
		resolved = routeCommentOrAnswer(group, (rules) => routeComment(subset, rules, knownFlows, "pull_request"));
	} else if (PR_EVENTS.has(event)) {
		resolved = routePullRequest(subset, group, PR_ACTION_FOR[event]);
	} else {
		return { enqueue: false, reason: "unhandled-event" };
	}

	// A drop is returned as it is, except a phrase-free reply that failed ONLY for the missing parked marker (issue #638,
	// DES-AWAIT-INPUT-ENDS-THE-JOB): that one also carries `heldCandidate`, the job the parked-reply route would have
	// built, through the SAME `build` below, so the receiver can hold it for a run that is parking right now and the job
	// that run starts is byte for byte the one the marker would have produced. Still a drop: nothing here enqueues it.
	if (matchOnly) return { enqueue: resolved.enqueue === true, ...(resolved.reason ? { reason: resolved.reason } : {}) };
	// Issue #1126: an update whose `System.Tags` lost a date tag, or a positive selector of a tag rule, wakes the work
	// item's dated holds, whatever the route decided (a date moved is one update that adds and removes). A work item has
	// no repository of its own: a rule names it, so a dated job is keyed on the rule's, and one wake goes to each
	// repository a tag rule names. Waking one that holds nothing costs a lookup; missing one leaves a hold to its date.
	const removed = event === "workitem.updated" && subset.tagChanges ? removedLabels(subset.tagChanges.previous, subset.tagChanges.current) : null;
	const wakes = [];
	if (removed !== null && Number.isInteger(subset.target?.number) && removalWakes(removed, [group.label, group.offSelectors])) {
		for (const repository of new Set([...(group.label ?? []), ...(group.offSelectors ?? [])].map((rule) => rule.repository).filter((name) => typeof name === "string" && name !== ""))) {
			const scope = resolveScope(subset, { repository });
			if (scope !== null) wakes.push({ repo: scope.repo, azure: scope.azure, target: { type: "issue", number: subset.target.number }, trigger: { event, action: "updated", deliveryId, sender: { id: hasId ? actor.id : stableActorId(actor.email) } } });
		}
	}
	const withWakes = (result) => wakes.length > 0 ? { ...result, wakes } : result;
	if (!resolved.enqueue) return withWakes(heldCandidateOr(resolved, build));
	return withWakes(build(resolved));

	// The job from a resolved route. One function for every route and for the held candidate (issue #638), declared
	// here so it closes over this delivery's subset and ids.
	function build(resolved) {
		// WHICH REPOSITORY the job clones. A pull-request event names its own and that is authoritative. A WORK
		// ITEM names none -- Azure work items belong to a project, and a project may hold many repositories --
		// so the matched rule's `run.repository` supplies it. The loader requires that field on exactly the
		// azure trigger types a work item can fire, so reaching here without one is not possible; the guard is
		// here anyway because "not possible" and "cannot happen" are different claims and only one is testable.
		const scope = resolveScope(subset, resolved);
		if (scope === null) {
			return { enqueue: false, reason: "no-repository" };
		}
		resolved.repo = scope.repo;
		resolved.azure = scope.azure;

		const job = {
			// `<project>/<repository>`, WITHOUT the organization -- exactly as a gitlab job's `repo` omits the
			// instance. A deployment has one AZURE_ORG_URL, so the org is constant across every azure job here
			// and repeating it in a pause-window scope and a run-record label would be noise, not information.
			repo: resolved.repo,
			// The structured triple the API paths need, alongside the human-readable label -- the same split
			// gitlab makes when it carries `projectId` next to `repo`.
			azure: resolved.azure,
			target: resolved.target,
			// EXACTLY ONE of flow/command, decided by the matched rule (issue #189; the shared parser enforces
			// the exclusivity at load). A command rule dispatches a registered pi extension command instead of
			// resolving a flow, and its job must carry NO flow key at all. The spread keeps a flow rule's
			// literal byte-identical to what it always was -- the same move filter.mjs makes.
			...(resolved.command !== undefined ? { command: resolved.command } : { flow: resolved.flow }),
			...(resolved.packages !== undefined ? { packages: resolved.packages } : {}),
			...(resolved.image !== undefined ? { image: resolved.image } : {}),
			// #227. A SEPARATE spread, and this is the whole of the bug it replaces: folded into the `image`
			// conditional above, a trigger that named a venue but no image had its venue silently dropped here --
			// it loaded, validated, reached this function on the rule, and then ran on the default. That is
			// exactly the destructive absence `validateBackend`'s near-miss sweep refuses a misspelling for,
			// arriving through the plumbing instead of the spelling, one file downstream of the guard.
			...(resolved.backend !== undefined ? { backend: resolved.backend } : {}),
			// #291. A separate spread, filter.mjs's backend rule: a dropped exclusion runs the job WITH the tool.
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
			// Issue #1126: the requester's date, its own spread: a dropped date runs the job now.
			...(resolved.deferredStart !== undefined ? { deferredStart: resolved.deferredStart } : {}),
			...(resolved.instructions !== undefined ? { instructions: resolved.instructions } : {}),
			...(resolved.mayMerge === true ? { mayMerge: true, mayMergePolicy: resolved.mayMergePolicy } : {}),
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
			// How many independent sandboxes race this flow (REQ-REPLICA-RUNS). At JOB level and conditional for the
			// reasons filter.mjs states in full: receiver.mjs reads this to decide how many times to enqueue, and an
			// unflagged job's data must stay byte-identical to today's.
			...(resolved.replicas !== undefined ? { replicas: resolved.replicas } : {}),
			// Issue #1542: the entry that queued it, so the worker can tell at pickup that it was deleted. At JOB level, never inside
			// `trigger`, which the agent reads.
			...(triggers.queuedBy?.[resolved.matched?.index] !== undefined ? { queuedBy: triggers.queuedBy[resolved.matched.index] } : {}),
			trigger: {
				event,
				action: resolved.action,
				deliveryId,
				// A GUID when the delivery carried one, else a HASH of the address -- never the address itself.
				// A work-item payload offers nothing but `"Display Name <email>"`, and this object is copied
				// verbatim into /job/event.json and summarised into the durable run record, both of which are
				// PII-free BY CONSTRUCTION. Hashing keeps "the same actor twice" answerable without putting
				// somebody's email in a file the agent reads and an operator greps -- the same move
				// `session-key.mjs` makes for branch names.
				sender: { id: hasId ? actor.id : stableActorId(actor.email) },
				matched: resolved.matched,
				...(resolved.comment ? { comment: resolved.comment } : {}),
			},
		};
		return { enqueue: true, job };
	}
}

/**
 * Work-item tag path. The DIFF is the trigger.
 *
 * `workitem.created` has no diff and is matched on the set it arrived with, which is correct and not an
 * exception: a work item created already carrying the tag has changed from having none.
 */
function routeWorkItemTag(subset, triggers, event) {
	if (event === "workitem.updated") {
		const changes = subset.tagChanges;
		if (changes === undefined) {
			// An update that changed no tags. Dropping it here is what stops every later edit of any field on
			// a tagged work item from starting another paid run.
			return { enqueue: false, reason: "no-label-change" };
		}
		// Verbatim, matching `labelSet`'s own semantics -- it does not case-fold, and a diff that did would
		// disagree with the predicate that runs against it two lines later.
		const previous = labelSet(changes.previous);
		const added = changes.current.filter((t) => !previous.has(t.name));
		if (added.length === 0) {
			// Tags changed, but only by REMOVAL. Removing a tag must never start a paid run -- the same rule
			// Forgejo's `label_cleared` gets.
			return { enqueue: false, reason: "no-label-change" };
		}
		// Issue #1126: an ADDED date tag matches the rules against the whole new set, so a date put on a work item that
		// already carries its job tag dates that job; any other addition still matches only what it added.
		return matchLabelRules(subset, triggers, hasDateLabel(added) ? changes.current : added, "updated", changes.current);
	}
	return matchLabelRules(subset, triggers, subset.tags ?? [], "created", subset.tags ?? []);
}

function matchLabelRules(subset, triggers, labels, action, current) {
	const L = labelSet(labels);
	const rule = firstMatchingRule(triggers.label, L);
	if (rule === undefined) {
		return { enqueue: false, reason: "no-allowlisted-label" };
	}
	return {
		enqueue: true,
		action,
		// A command rule (issue #189) skips flow resolution entirely: the tag match IS the dispatch.
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
		repository: rule.repository,
		packages: rule.packages,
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
		matched: { index: rule.index, type: "label", label: matchedLabel(L, rule.predicate) },
		// Issue #1126: a `pi:after:` tag on the work item dates the job.
		deferredStart: labelDeferredStart(current, rule.predicate),
		target: { type: "issue", number: subset.target?.number, title: subset.target?.title, body: subset.target?.body },
	};
}

/** Comment path, on either a work item or a pull request. The authority gate above has already run. */
function routeComment(subset, triggers, knownFlows, targetType, assumeParked = false) {
	const phrase = triggers.comment?.phrase;
	const body = subset.comment;
	const phraseHit = typeof phrase === "string" && typeof body === "string" && body.includes(phrase);
	// A reply WITHOUT the phrase resumes a parked issue (issue #625, parked.mjs): only on an issue (a pull request's key
	// needs its head branch, which costs a token to read, so its reply keeps the phrase), only when the comment
	// trigger arms run.resume and is not a command, and only when the forge says the issue carries the marker. The
	// author gate above already ran: this widens WHICH comments start a job, never WHO may. The marker is a hint; the
	// worker refuses the job before any spend unless the key's `parked` sidecar exists.
	const parkedCandidate = !phraseHit && typeof phrase === "string" && typeof body === "string" && triggers.comment?.resume === true && triggers.comment?.command === undefined && targetType === "issue";
	const parkedReply = parkedCandidate && (assumeParked || hasParkedLabel(subset.tags));
	if (!phraseHit && !parkedReply) {
		// Issue #638: a reply that fails ONLY for the missing marker (the run asked its question and is still parking, so
		// the label is not on yet) is still a drop, but it carries the route the marker would have taken, built by this
		// same function with the marker assumed (so every other rule above still decided it). The receiver holds it for a
		// run that is parking on this target, or drops it exactly as today.
		if (parkedCandidate) {
			const held = routeComment(subset, triggers, knownFlows, targetType, true);
			if (held.enqueue) return { enqueue: false, reason: "no-trigger-phrase", heldResolved: held };
		}
		return { enqueue: false, reason: "no-trigger-phrase" };
	}
	// On a COMMAND rule (issue #189) the flow-resolution block below -- default flow, the `<phrase> <flow>`
	// trailing-word override, and the `no-flow` refusal -- is deliberately UNREACHABLE: the phrase alone
	// fires, and trailing comment text stays DATA (the handler reads the delivery via /job/event.json). An
	// active override would hand any authorized member two levers the trigger's author never granted:
	// retarget the command onto a known flow by appending its name, or veto it (the `no-flow` arm) with a
	// word that resolves nowhere. Same rationale, same shape as filter.mjs's routeComment.
	const command = triggers.comment.command;
	let flow;
	if (command === undefined) {
		flow = flowOverrideOf(body, phrase, knownFlows) ?? triggers.comment?.defaultFlow;
		if (flow === null || flow === undefined || flow === "") {
			return { enqueue: false, reason: "no-flow" };
		}
	}
	// Issue #1126: the dated grammar, on a phrase comment of a flow rule only (filter.mjs's routeComment says why).
	const deferredStart = phraseHit && command === undefined ? commentDeferredStart(body, phrase, knownFlows) : undefined;
	return {
		enqueue: true,
		action: "commented",
		...(command !== undefined ? { command } : { flow }),
		repository: triggers.comment.repository,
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
		...(phraseHit && command === undefined && triggers.comment.steer === true && deferredStart === undefined && { steerMode: steerModeOf(body, phrase) }),
		...(deferredStart !== undefined && { deferredStart }),
		// No author_association: Azure has none, and the authority that admitted this comment was resolved
		// from the graph, not read off the body.
		comment: { body },
		target: { type: targetType, number: subset.target?.number, title: subset.target?.title, body: subset.target?.body },
	};
}

/** Pull-request path. */
function routePullRequest(subset, triggers, action) {
	if (typeof action !== "string") {
		return { enqueue: false, reason: "unhandled-event" };
	}
	// Azure attaches no labels to a pull request, so a predicate cannot narrow one and a rule that carries
	// a positive selector would never match. The loader refuses such a rule at load; here the action alone
	// selects, and the actor's membership is the gate.
	for (const rule of triggers.pullRequest ?? []) {
		if (!rule.actions.has(action)) continue;
		return {
			enqueue: true,
			action,
			// A command rule (issue #189) skips flow resolution entirely: the rule match IS the dispatch.
			...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
			repository: rule.repository,
			packages: rule.packages,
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
			target: {
				type: "pull_request",
				number: subset.target?.number,
				title: subset.target?.title,
				body: subset.target?.body,
				head: subset.target?.head,
				base: subset.target?.base,
			},
		};
	}
	return { enqueue: false, reason: "no-matching-pr-trigger" };
}

/**
 * The `{ repo, azure }` scope for this job, or `null` when the delivery and the rule between them do not
 * name a repository.
 *
 * The project comes from the payload in both cases -- a delivery always names its project. Only the
 * REPOSITORY differs: present on a pull-request event, absent on a work item and supplied by the rule.
 */
function resolveScope(subset, resolved) {
	const project = subset.project?.name;
	const projectId = subset.project?.id;
	const repository = subset.repository?.name ?? resolved.repository;
	if (typeof project !== "string" || project === "" || typeof repository !== "string" || repository === "") {
		return null;
	}
	return {
		repo: `${project}/${repository}`,
		azure: {
			project,
			...(typeof projectId === "string" && projectId !== "" ? { projectId } : {}),
			repository,
			// The repository ID is what every Azure git API path actually takes. It is present on a
			// pull-request delivery and absent on a work item, where the host resolves it by name instead.
			...(typeof subset.repository?.id === "string" && subset.repository.id !== "" ? { repositoryId: subset.repository.id } : {}),
		},
	};
}

/**
 * A stable, opaque id for an actor known only by email address.
 *
 * Truncated to 16 hex characters: long enough that a collision is not a practical concern for the number
 * of humans in one Azure DevOps organization, short enough to read in a log line. Not reversible, and not
 * meant to be -- its only job is to let two records be compared for "same person".
 */
function stableActorId(email) {
	return `azid-${createHash("sha256").update(String(email)).digest("hex").slice(0, 16)}`;
}
