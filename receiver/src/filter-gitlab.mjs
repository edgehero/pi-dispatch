/**
 * The GitLab trigger gate: decide whether a verified GitLab webhook becomes a paid agent job, and with
 * what shape. The counterpart of filter.mjs, and pure for the same reason -- imports nothing side-effecting,
 * touches no I/O, and NEVER throws -- so the security-critical decision is unit testable offline, without a
 * server, a socket, or a GitLab.
 *
 * The evaluation ORDER is fail-closed and load-bearing, mirroring filter.mjs:
 *   0. A non-numeric `user.id` is rejected FIRST, before the self compare -- `undefined === selfId` is
 *      false and would fall through to enqueue, failing OPEN on a malformed payload.
 *   1. The bot-loop guard runs UNCONDITIONALLY. Under a project access token the harness is a project
 *      member and would clear the access gate, so its own status comment is an event that passes -- an
 *      unbounded paid recursion. Gating this behind the access check would reintroduce exactly that loop.
 *   2. THEN the access gate, then the route.
 *
 * WHY THE ACCESS GATE COVERS LABEL TRIGGERS TOO, unlike GitHub.
 *
 * `CONST-TRIGGER-AUTHOR-GATE` rests on "only collaborators can apply labels -- therefore the label IS the
 * human approval step". On GitLab that premise does not hold, in three independent ways: the minimum role
 * for label management has differed across versions, Ultimate's custom roles let an operator grant it at
 * any level, and a Guest can set labels on an issue AT CREATION -- so a stranger can open an issue already
 * carrying the trigger label. A label therefore proves nothing here on its own, and every gitlab trigger
 * is gated on the actor's resolved authority regardless of type. That verdict is produced by the receiver
 * BEFORE this function (gitlab-members.mjs) and passed in, occupying the slot `author_association` holds
 * on the GitHub side: the lookup is a network call, and putting a fetch inside the gate would destroy the
 * purity that makes the gate testable.
 *
 * What crosses that boundary is a BOOLEAN, not GitLab's role integer. Every forge answers "may this actor
 * start a job" in its own vocabulary -- an integer role here, a string enum on Forgejo, a payload field on
 * GitHub, a group membership on Azure DevOps -- and only the answer is common. The `>= 30` threshold lives
 * with the lookup that produces the number; this file owns what to DO about the verdict, which is the part
 * that has to be the same everywhere.
 *
 * WHY A LABEL RULE MATCHES THE DIFF AND NOT THE LABEL SET.
 *
 * GitLab has no `labeled` action. Adding a label arrives as `action: "update"` carrying
 * `changes.labels: { previous, current }`. Matching the CURRENT set -- the shape the GitHub path uses --
 * would re-fire on every subsequent edit of that issue, because the label is still there: retitle it,
 * reassign it, change its milestone, and each one starts another paid run. So the label set a rule is
 * tested against is `current \ previous`, the labels THIS event added, and an `update` carrying no
 * `changes.labels` matches nothing.
 */

import { firstMatchingRule, flowOverrideOf, heldCandidateOr, labelSet, matchedLabel, removalWakes, removedLabels, steerModeOf } from "./predicate.mjs";
import { findCloseRule } from "./close.mjs";
import { hasParkedLabel } from "@edgehero/pi-dispatch/parked";
import { routeCommentOrAnswer } from "./off-comment.mjs";
import { commentDeferredStart, hasDateLabel, labelDeferredStart } from "@edgehero/pi-dispatch/deferred-start";

/**
/** The merge-request actions a trigger may name, mirrored from the loader's gitlab vocabulary. */
export const MR_ACTIONS = new Set(["open", "update", "reopen", "approved"]);

/**
 * Decide. Returns `{ enqueue: false, reason }` or `{ enqueue: true, job }`.
 *
 * `subset` is a `parseGitLabSubset` projection; `triggers` is the gitlab rule group; `authorized` is the
 * receiver's resolved verdict for this actor; `deliveryId` is the stable `webhook-id`, carried into the job
 * for dedup.
 */
export function filterGitLab(subset, triggers, knownFlows, selfId, authorized, deliveryId, { matchOnly = false } = {}) {
	// (0) Fail-closed on identity. MUST precede the self compare -- see header.
	if (typeof subset?.user?.id !== "number") {
		return { enqueue: false, reason: "missing-sender-id" };
	}

	// (1) Bot-loop guard: unconditional, independent of the access outcome below.
	if (subset.user.id === selfId) {
		return { enqueue: false, reason: "self" };
	}

	// (2) The access gate, for EVERY trigger type. See the header for why a label does not substitute.
	// Strict `!== true`, so anything that is not an explicit yes -- undefined, a stray truthy value, a
	// resolver that returned the wrong shape -- refuses rather than passes.
	if (authorized !== true) {
		return { enqueue: false, reason: "author-not-allowed" };
	}

	// (3) Route on the object kind.
	const kind = subset.objectKind;
	let resolved;
	if (kind === "issue") {
		if (subset.action === "close") {
			// The close trigger (issue #231), tried FIRST -- and the label walk only as a FALLBACK -- because
			// a real GitLab delivery can close and label in one call (a quick action comment, or the sidebar
			// edited during close). One delivery, one job: when an armed close rule wants this close it fires
			// and the label rule does NOT, so the two rule kinds cannot double-bill a single click.
			resolved = routeIssueClose(subset, triggers, authorized);
			if (!resolved.enqueue && resolved.reason !== "closer-not-allowed" && subset.labelChanges) {
				// No close rule took it, and this close also MOVED labels (`changes.labels`, the exact field
				// `addedLabels` reads for every non-open action). Label rules fired on such closes before close
				// routing existed and must keep doing so byte-identically -- including on ANY close refusal, so
				// a one-shot armed for a DIFFERENT item cannot eat a label trigger it was never about, and
				// including the label walk's own refusal reasons when nothing matches. The `closer-not-allowed`
				// exclusion is belt-and-braces with the route's own unreachable gate: a close a drifted
				// resolver refused must stay refused, never demoted into a label job.
				resolved = routeLabel(subset, triggers, "issue");
			}
		} else {
			resolved = routeLabel(subset, triggers, "issue");
		}
	} else if (kind === "merge_request") {
		// An MR close routes over `group.prClose` ALONE (issue #231), with no label fallback: unlike the
		// issue arm above, MR_ACTIONS never contained "close", so no MR rule ever fired on a close and
		// there is nothing for a fallback to keep working. MR_ACTIONS stays untouched for the same reason
		// in the other direction -- close rules can never reach routeMergeRequest, because the loader split
		// them into `prClose` at group time, so the two rule kinds are mutually unreachable by construction.
		resolved = subset.action === "close" ? routeMergeRequestClose(subset, triggers, authorized) : routeMergeRequest(subset, triggers);
	} else if (kind === "note") {
		resolved = routeCommentOrAnswer(triggers, (group) => routeNote(subset, group, knownFlows));
	} else {
		return { enqueue: false, reason: "unhandled-event" };
	}

	// A drop is returned as it is, except a phrase-free reply that failed ONLY for the missing parked marker (issue #638,
	// DES-AWAIT-INPUT-ENDS-THE-JOB): that one also carries `heldCandidate`, the job the parked-reply route would have
	// built, through the SAME `build` below, so the receiver can hold it for a run that is parking right now and the job
	// that run starts is byte for byte the one the marker would have produced. Still a drop: nothing here enqueues it.
	if (matchOnly) return { enqueue: resolved.enqueue === true, ...(resolved.reason ? { reason: resolved.reason } : {}) };
	// Issue #1126: an issue or merge request update whose `changes.labels` took off a date label, or a positive selector
	// of a label or merge request rule, wakes that item's dated holds, whatever the route decided: a removal and an
	// addition can arrive in one update (a date moved), and a close can move labels too. A wake notice says where the item
	// is and which delivery said so, nothing the item said.
	const removed = (kind === "issue" || kind === "merge_request") && subset.labelChanges ? removedLabels(subset.labelChanges.previous, subset.labelChanges.current) : null;
	const wakes = removed !== null && Number.isInteger(subset.target?.iid) && removalWakes(removed, [triggers?.label, triggers?.pullRequest, triggers?.offSelectors])
		? [{ repo: subset.project?.path, projectId: subset.project?.id, target: { type: kind === "merge_request" ? "pull_request" : "issue", number: subset.target.iid }, trigger: { event: kind, action: subset.action, deliveryId, sender: { id: subset.user.id } } }]
		: [];
	const withWakes = (result) => wakes.length > 0 ? { ...result, wakes } : result;
	if (!resolved.enqueue) return withWakes(heldCandidateOr(resolved, build));
	return withWakes(build(resolved));

	// The job from a resolved route. One function for every route and for the held candidate (issue #638), declared
	// here so it closes over this delivery's subset and ids.
	function build(resolved) {
		// (4) Build the job from the INT-GITLAB-PAYLOAD-SUBSET fields only. `user.username` is deliberately
		// NOT carried: it exists so the receiver could resolve an access level, and it is personal data with no
		// downstream reader (no-pii-in-logs). `projectId` rides the job because every GitLab API path the
		// worker needs takes the numeric id -- a `group/subgroup/project` path has no fixed segment count, and
		// splitting one is how a nested project silently becomes its own parent group.
		const job = {
			repo: subset.project?.path,
			projectId: subset.project?.id,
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
			// How many independent sandboxes race this flow (REQ-REPLICA-RUNS). At JOB level and conditional for the
			// reasons filter.mjs states in full: receiver.mjs reads this to decide how many times to enqueue, and an
			// unflagged job's data must stay byte-identical to today's.
			...(resolved.replicas !== undefined ? { replicas: resolved.replicas } : {}),
			// Issue #1542: the entry that queued it, so the worker can tell at pickup that it was deleted. At JOB level, never inside
			// `trigger`, which the agent reads.
			...(triggers.queuedBy?.[resolved.matched?.index] !== undefined ? { queuedBy: triggers.queuedBy[resolved.matched.index] } : {}),
			trigger: {
				event: kind,
				action: subset.action,
				deliveryId,
				sender: { id: subset.user.id, ...(subset.user.bot === true && { bot: true }) },
				matched: resolved.matched,
				...(resolved.comment ? { comment: resolved.comment } : {}),
			},
		};
		return { enqueue: true, job };
	}
}

/**
 * Issue path. Fires on the labels THIS event added, never on the labels the issue happens to carry.
 *
 * `open` is included because an issue can be created with labels already on it, and that is a real
 * trigger -- but only because the access gate above has already established the creator is a member. On
 * GitHub the same case is safe for a different reason (only collaborators can apply labels at all).
 */
function routeLabel(subset, triggers, targetType) {
	const added = addedLabels(subset);
	if (added === null) return { enqueue: false, reason: "no-label-change" };

	// Issue #1126: an ADDED date label matches the rules against the whole current set, so a date put on an item that
	// already carries its job label dates that job, as it does on GitHub. Any other addition still matches only what it
	// added, so adding an unrelated label to a labelled item fires nothing, as before.
	const current = currentLabels(subset);
	const L = hasDateLabel([...added]) ? labelSet(current) : added;
	const rule = firstMatchingRule(triggers?.label, L);
	if (!rule) return { enqueue: false, reason: "no-allowlisted-label" };
	return {
		enqueue: true,
		// A command rule (issue #189) skips flow resolution entirely: the label match IS the dispatch.
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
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
		deferredStart: labelDeferredStart(current, rule.predicate),
		target: buildTarget(subset, targetType),
	};
}

/** The item's labels as they are after this event: `changes.labels.current` when labels moved, else the item's own. */
function currentLabels(subset) {
	return subset.labelChanges?.current ?? subset.target?.labels ?? [];
}

/**
 * The label set an event ADDED, or `null` when it added none.
 *
 * `open` is the one case where there is no diff and the whole set is the addition: the issue did not
 * exist before, so every label on it arrived with it. Every other action needs `changes.labels`, and its
 * absence means no label moved -- which is precisely the case that must not re-fire.
 */
function addedLabels(subset) {
	if (subset.action === "open") {
		const L = labelSet(subset.target?.labels);
		return L.size > 0 ? L : null;
	}
	const changes = subset.labelChanges;
	if (!changes) return null;
	const previous = labelSet(changes.previous);
	const added = new Set();
	for (const name of labelSet(changes.current)) {
		if (!previous.has(name)) added.add(name);
	}
	return added.size > 0 ? added : null;
}

/**
 * Merge-request path. A rule carrying a positive selector is label-gated and matches the added labels
 * exactly as an issue rule does; a rule without one fires on its named actions alone -- which is safe here
 * only because the access gate already ran, and is why the loader does not demand a positive selector on
 * a gitlab MR rule the way it does on a github `labeled` one.
 */
function routeMergeRequest(subset, triggers) {
	const action = subset.action;
	if (!MR_ACTIONS.has(action)) return { enqueue: false, reason: "unhandled-event" };

	const added = addedLabels(subset);
	// Issue #1126: an added date label matches against the whole current set, routeLabel's rule.
	const L = added !== null && hasDateLabel([...added]) ? labelSet(currentLabels(subset)) : added;
	for (const rule of triggers?.pullRequest ?? []) {
		if (!rule.actions.has(action)) continue;
		const positive = (rule.predicate?.any?.length ?? 0) + (rule.predicate?.all?.length ?? 0) > 0;
		if (positive) {
			if (L === null || !firstMatchingRule([rule], L)) continue;
			return mrResult(subset, rule, { index: rule.index, type: "label", label: matchedLabel(L, rule.predicate) });
		}
		return mrResult(subset, rule, { index: rule.index, type: "pull_request", action });
	}
	return { enqueue: false, reason: "no-matching-pr-trigger" };
}

function mrResult(subset, rule, matched) {
	return {
		enqueue: true,
		// A command rule (issue #189) skips flow resolution entirely: the rule match IS the dispatch.
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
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
		matched,
		// Issue #1126: a date label on the merge request dates its label and action jobs alike.
		deferredStart: labelDeferredStart(currentLabels(subset), rule.predicate),
		target: buildTarget(subset, "pull_request"),
	};
}

/**
 * Issue close path (issue #231). `findCloseRule` is the ONE derivation of "which close rule wants
 * this delivery" (close.mjs), shared with the receiver's pre-lookup check -- two hand-rolled copies
 * a network call apart is the drift that module's header warns against.
 *
 * The `closer-not-allowed` gate below is belt-and-braces and UNREACHABLE today: gate (2) in
 * `filterGitLab` already refused every non-true verdict before routing, and on a webhook close
 * delivery the ACTOR is the closer, so the verdict that gate consumed is the closer's. It stays
 * anyway, because this route's own contract is the closer's authority: if the global gate ever
 * moves, or a resolver starts returning a shape it never has, a close must fail closed under its own
 * token rather than route on a stale assumption about the caller.
 */
function routeIssueClose(subset, triggers, authorized) {
	const number = subset.target?.iid;
	// Integer or refuse, the github arms' rule: an UNNARROWED rule matches an undefined number, so a
	// degenerate shape would otherwise enqueue a numberless target. GitLab sends integer iids.
	if (!Number.isInteger(number)) {
		return { enqueue: false, reason: "missing-issue-number" };
	}
	// "close" is PR_CLOSE_ACTIONS.gitlab -- the forge's own word, the one the loader validated the
	// rule's action list against. GitLab really does say "close", not "closed".
	const found = findCloseRule(triggers?.issue, "close", number);
	if (found.rule === undefined) {
		return { enqueue: false, reason: found.reason };
	}
	if (authorized !== true) {
		return { enqueue: false, reason: "closer-not-allowed" };
	}
	const rule = found.rule;
	return {
		enqueue: true,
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
		// `once: true` rides `matched` ONLY when armed (spreading false is a no-op), so the enqueue path
		// can see a disarm is owed without re-reading the rule table -- and a plain close rule's matched
		// record stays byte-identical to the other routes' shape.
		matched: { index: rule.index, type: "issue", action: "close", number, ...(rule.once === true && { once: true }) },
		target: buildTarget(subset, "issue"),
	};
}

/** MR close path (issue #231). Same shape and same belt-and-braces closer gate as routeIssueClose. */
function routeMergeRequestClose(subset, triggers, authorized) {
	// The issue arm's integer guard, same reason.
	if (!Number.isInteger(subset.target?.iid)) {
		return { enqueue: false, reason: "missing-pull-request" };
	}
	const found = findCloseRule(triggers?.prClose, "close", subset.target?.iid);
	if (found.rule === undefined) {
		return { enqueue: false, reason: found.reason };
	}
	if (authorized !== true) {
		return { enqueue: false, reason: "closer-not-allowed" }; // unreachable behind gate (2) -- see routeIssueClose
	}
	const rule = found.rule;
	return {
		enqueue: true,
		...(rule.command !== undefined ? { command: rule.command } : { flow: rule.flow }),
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
		// No `number` on an MR close's matched record -- parallel to routeMergeRequest's, where the item
		// number is the target's business; the issue route carries it because the github design does.
		matched: { index: rule.index, type: "pull_request", action: "close", ...(rule.once === true && { once: true }) },
		target: buildTarget(subset, "pull_request"),
	};
}

/**
 * Note (comment) path. `noteable_type` states whether the comment is on an issue or a merge request --
 * GitHub infers the same thing from the presence of `issue.pull_request`. Routing it wrong would mint an
 * issue branch for something that is already a merge request: wrong work, no error, and it looks like a
 * successful run.
 */
function routeNote(subset, triggers, knownFlows, assumeParked = false) {
	if (subset.action !== "create") return { enqueue: false, reason: "unhandled-event" };

	const phrase = triggers?.comment?.phrase;
	const body = subset.note;
	const phraseHit = typeof phrase === "string" && typeof body === "string" && body.includes(phrase);
	// A reply WITHOUT the phrase resumes a parked issue (issue #625, parked.mjs): only on an issue (a pull request's key
	// needs its head branch, which costs a token to read, so its reply keeps the phrase), only when the comment
	// trigger arms run.resume and is not a command, and only when the forge says the issue carries the marker. The
	// author gate above already ran: this widens WHICH comments start a job, never WHO may. The marker is a hint; the
	// worker refuses the job before any spend unless the key's `parked` sidecar exists.
	const parkedCandidate = !phraseHit && typeof phrase === "string" && typeof body === "string" && triggers?.comment?.resume === true && triggers?.comment?.command === undefined && subset.noteableType !== "MergeRequest";
	const parkedReply = parkedCandidate && (assumeParked || hasParkedLabel(subset.target?.labels));
	if (!phraseHit && !parkedReply) {
		// Issue #638: a reply that fails ONLY for the missing marker (the run asked its question and is still parking, so
		// the label is not on yet) is still a drop, but it carries the route the marker would have taken, built by this
		// same function with the marker assumed (so every other rule above still decided it). The receiver holds it for a
		// run that is parking on this target, or drops it exactly as today.
		if (parkedCandidate) {
			const held = routeNote(subset, triggers, knownFlows, true);
			if (held.enqueue) return { enqueue: false, reason: "no-trigger-phrase", heldResolved: held };
		}
		return { enqueue: false, reason: "no-trigger-phrase" };
	}
	// On a COMMAND rule (issue #189) the flow-resolution block below -- default flow, the `<phrase> <flow>`
	// trailing-word override, and the `no-flow` refusal -- is deliberately UNREACHABLE: the phrase alone
	// fires, and trailing note text stays DATA (the handler reads the delivery via /job/event.json). An
	// active override would hand any authorized member two levers the trigger's author never granted:
	// retarget the command onto a known flow by appending its name, or veto it (the `no-flow` arm) with a
	// word that resolves nowhere. Same rationale, same shape as filter.mjs's routeComment.
	const command = triggers.comment.command;
	let flow;
	if (command === undefined) {
		// Default to the configured flow; an explicit `<phrase> <flow>` overrides only when `<flow>` is a
		// known flow name, so a comment cannot summon an unlisted flow.
		flow = flowOverrideOf(body, phrase, knownFlows) ?? triggers.comment?.defaultFlow;
		if (flow === null || flow === undefined || flow === "") {
			return { enqueue: false, reason: "no-flow" };
		}
	}
	const targetType = subset.noteableType === "MergeRequest" ? "pull_request" : "issue";
	// Issue #1126: the dated grammar, on a phrase note of a flow rule only (filter.mjs's routeComment says why).
	const deferredStart = phraseHit && command === undefined ? commentDeferredStart(body, phrase, knownFlows) : undefined;
	return {
		enqueue: true,
		...(command !== undefined ? { command } : { flow }),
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
		...(phraseHit && command === undefined && triggers?.comment?.steer === true && deferredStart === undefined && { steerMode: steerModeOf(body, phrase) }),
		...(deferredStart !== undefined && { deferredStart }),
		target: buildTarget(subset, targetType),
		// The invoking comment rides the job as DATA (CONST-ISSUE-TEXT-IS-DATA). No author_association
		// counterpart exists on GitLab: the approval is the resolved access level, which is a harness
		// decision and belongs in `matched`, not in a field that looks like payload.
		comment: { body },
	};
}

/**
 * The job's target. `iid` is the per-project number a human sees and an API path takes; `id` would be a
 * global key naming somebody else's issue. `type` uses the SHARED vocabulary (`issue` / `pull_request`)
 * rather than GitLab's nouns, because it discriminates a job shape the worker already understands.
 */
function buildTarget(subset, type) {
	return {
		type,
		number: subset.target?.iid,
		title: subset.target?.title,
		body: subset.target?.description,
	};
}
