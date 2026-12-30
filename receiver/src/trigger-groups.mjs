/** The receiver's exact rule grouping, shared with read-only hypothetical matching (#750). */
import { loginsRowDigest, mergePolicyDigest } from "@edgehero/pi-dispatch/merge-policy";
import { DISARMED_TYPE, FORGE_KINDS, PR_CLOSE_ACTIONS, asWritten, isOff, sourceForgeOf } from "@edgehero/pi-dispatch/triggers";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { queuedByOf, routableFlows } from "@edgehero/pi-dispatch/trigger-identity";
import { askedLogins } from "@edgehero/pi-dispatch/login-choice";
import { askedOnlyLogins } from "@edgehero/pi-dispatch/login-limits";

export function groupTriggers(parsed, { watchSources = {} } = {}) {
	// Every forge gets a group whether or not the file names it, so the filter can read
	// `cfg.triggers[kind].label` without a presence check and an unconfigured forge simply matches nothing.
	//
	// Built FROM the forge table rather than written out, because the failure of forgetting one is unusually
	// quiet: `groups[run.kind]` would be undefined, `group.label.push` would throw, and `config.mjs` reload
	// catches everything and KEEPS the previously-loaded triggers. The operator would see one
	// "invalid" message and their old rules would go on firing indefinitely. A test asserts this object's
	// keys are exactly FORGE_KINDS, so the two can never drift.
	const groups = Object.fromEntries(FORGE_KINDS.map((kind) => [kind, emptyGroup()]));
	// The flows a comment's `<phrase> <flow>` may summon. Built by the worker's `routableFlows` (issue #933), the same
	// function its pre-spend checks use to recognise a comment job routed to another trigger's flow, so the set the
	// receiver routes by and the set the worker confirms a routed job by cannot differ. A command trigger (issue #189)
	// has no run.flow and contributes nothing: `undefined` in the set would read as a flow a collaborator could summon.
	const knownFlows = routableFlows(parsed);

	for (const [index, entry] of parsed.entries()) {
		const { on, run } = asWritten(entry);
		// Issue #1542: what a job of this entry says of it, by the row the job matches, so every filter's one builder adds it.
		if (isForgeKind(run.kind) && on.type !== "cron" && on.type !== "watch" && on.type !== DISARMED_TYPE) groups[run.kind].queuedBy[index] = queuedByOf(entry);
		if (isOff(entry)) {
			// Issue #1359: what is off joins no list a filter matches. Its forge counts it, so a deployment whose last GitHub
			// automation is off keeps serving GitHub and switching it on again needs no restart. A comment automation stays as
			// the way a person speaks to what was begun (off-comment.mjs), and the labels that started jobs still
			// wake a dated one when they come off its item (`removalWakes`), which ends a hold and starts nothing.
			const group = groups[sourceForgeOf({ on, run })];
			if (group === undefined) continue;
			group.off = (group.off ?? 0) + 1;
			if (isForgeKind(run.kind) && (on.type === "label" || on.type === "pull_request")) (group.offSelectors ??= []).push({ predicate: { any: on.any, all: on.all }, repository: run.repository });
			if (on.type === "comment" && isForgeKind(run.kind)) group.answers = commentRule(index, on, run);
			continue;
		}
		if (on.type === "cron" || on.type === "watch" || on.type === "after_merge") continue;
		// A local listener is additional work, never a rule that can steal the first forge match. Keep
		// its reviewed configuration whole: the durable signal has no need for any payload-derived job.
		if (run.kind === "local") {
			const group = groups[sourceForgeOf({ on, run })];
			(group.localEvents ??= []).push({ on, run });
			continue;
		}
		const group = groups[run.kind];
		const mergePolicy = run.mayMerge === true ? { mayMerge: true, mayMergePolicy: mergePolicyDigest({ on, run }) } : {};
		if (on.type === "label") {
			group.label.push({ index, predicate: { any: on.any, all: on.all, none: on.none }, flow: run.flow, command: run.command, packages: run.packages, image: run.image, backend: run.backend, excludeTools: run.excludeTools, excludeExtensions: run.excludeExtensions, excludeExtensionTools: run.excludeExtensionTools, mcp: run.mcp, privateEndpoints: run.privateEndpoints, locks: run.locks, ...(run.repositoryLock && { repositoryLock: run.repositoryLock }), thinkingLevel: run.thinkingLevel, requires: run.requires, provider: run.provider, model: run.model, maxTurns: run.maxTurns, models: run.models, fallbackModels: run.fallbackModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}), maxCostUsd: run.maxCostUsd, ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}), idleTimeoutMinutes: run.idleTimeoutMinutes, stallTimeoutMinutes: run.stallTimeoutMinutes, maxMinutes: run.maxMinutes, skillsDir: run.skillsDir, instructions: run.instructions, ...mergePolicy, resume: run.resume, awaitInput: run.awaitInput, ...(run.gates !== undefined ? { gates: run.gates, ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) } : {}), progress: run.progress, proposeViews: run.proposeViews, statusComment: run.statusComment, recover: run.recover, steer: run.steer, secrets: run.secrets, secretFiles: run.secretFiles, secretsProfile: run.secretsProfile, waitFor: run.waitFor, replicas: run.replicas, repository: run.repository });
		} else if (on.type === "comment") {
			group.comment = commentRule(index, on, run);
		} else if (on.type === "pull_request") {
			// The close-only split (issue #231): a close rule routes through the close gate (the CLOSER's
			// resolved authority) and every other PR rule through the author gate, so they live in separate
			// groups and neither route ever re-derives the distinction -- the loader already refused any
			// list mixing the close word with another action, which is what makes this split total. The
			// split reads the SHARED close-word table, never a re-typed word.
			const closeWord = PR_CLOSE_ACTIONS[run.kind];
			if (closeWord !== undefined && on.action.includes(closeWord)) {
				group.prClose.push({ index, actions: new Set(on.action), number: on.number, once: on.once, flow: run.flow, command: run.command, packages: run.packages, image: run.image, backend: run.backend, excludeTools: run.excludeTools, excludeExtensions: run.excludeExtensions, excludeExtensionTools: run.excludeExtensionTools, mcp: run.mcp, privateEndpoints: run.privateEndpoints, locks: run.locks, thinkingLevel: run.thinkingLevel, requires: run.requires, provider: run.provider, model: run.model, maxTurns: run.maxTurns, models: run.models, fallbackModels: run.fallbackModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}), maxCostUsd: run.maxCostUsd, ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}), idleTimeoutMinutes: run.idleTimeoutMinutes, stallTimeoutMinutes: run.stallTimeoutMinutes, maxMinutes: run.maxMinutes, skillsDir: run.skillsDir, instructions: run.instructions, ...mergePolicy, resume: run.resume, awaitInput: run.awaitInput, ...(run.gates !== undefined ? { gates: run.gates, ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) } : {}), progress: run.progress, proposeViews: run.proposeViews, statusComment: run.statusComment, recover: run.recover, steer: run.steer, secrets: run.secrets, secretFiles: run.secretFiles, secretsProfile: run.secretsProfile, waitFor: run.waitFor, replicas: run.replicas });
			} else {
				// `reviewStates` is null rather than an empty Set when unnarrowed: the filter tests it for
				// presence, and an empty Set would read as "no verdict matches" and silently refuse everything.
				group.pullRequest.push({ index, actions: new Set(on.action), reviewStates: on.reviewState ? new Set(on.reviewState) : null, predicate: { any: on.any, all: on.all, none: on.none }, flow: run.flow, command: run.command, packages: run.packages, image: run.image, backend: run.backend, excludeTools: run.excludeTools, excludeExtensions: run.excludeExtensions, excludeExtensionTools: run.excludeExtensionTools, mcp: run.mcp, privateEndpoints: run.privateEndpoints, locks: run.locks, thinkingLevel: run.thinkingLevel, requires: run.requires, provider: run.provider, model: run.model, maxTurns: run.maxTurns, models: run.models, fallbackModels: run.fallbackModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}), maxCostUsd: run.maxCostUsd, ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}), idleTimeoutMinutes: run.idleTimeoutMinutes, stallTimeoutMinutes: run.stallTimeoutMinutes, maxMinutes: run.maxMinutes, skillsDir: run.skillsDir, instructions: run.instructions, ...mergePolicy, resume: run.resume, awaitInput: run.awaitInput, ...(run.gates !== undefined ? { gates: run.gates, ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) } : {}), progress: run.progress, proposeViews: run.proposeViews, statusComment: run.statusComment, recover: run.recover, steer: run.steer, secrets: run.secrets, secretFiles: run.secretFiles, secretsProfile: run.secretsProfile, waitFor: run.waitFor, replicas: run.replicas });
			}
		} else if (on.type === "issue") {
			// The close-trigger kind (issue #231). No predicate and no reviewStates by construction (the
			// loader refused both), and `number`/`once` ride conditionally-present exactly as the loader
			// normalized them -- the filter's close route reads them, nothing else does.
			group.issue.push({ index, actions: new Set(on.action), number: on.number, once: on.once, flow: run.flow, command: run.command, packages: run.packages, image: run.image, backend: run.backend, excludeTools: run.excludeTools, excludeExtensions: run.excludeExtensions, excludeExtensionTools: run.excludeExtensionTools, mcp: run.mcp, privateEndpoints: run.privateEndpoints, locks: run.locks, thinkingLevel: run.thinkingLevel, requires: run.requires, provider: run.provider, model: run.model, maxTurns: run.maxTurns, models: run.models, fallbackModels: run.fallbackModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}), maxCostUsd: run.maxCostUsd, ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}), idleTimeoutMinutes: run.idleTimeoutMinutes, stallTimeoutMinutes: run.stallTimeoutMinutes, maxMinutes: run.maxMinutes, skillsDir: run.skillsDir, instructions: run.instructions, ...mergePolicy, resume: run.resume, awaitInput: run.awaitInput, ...(run.gates !== undefined ? { gates: run.gates, ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) } : {}), progress: run.progress, proposeViews: run.proposeViews, statusComment: run.statusComment, recover: run.recover, steer: run.steer, secrets: run.secrets, secretFiles: run.secretFiles, secretsProfile: run.secretsProfile, waitFor: run.waitFor, replicas: run.replicas });
		}
	}

	// Issue #1605: the logins each automation names and is held to (issue #1778), by its place in the file, for the receiver to put on its jobs in one place
	// (`withAskedLogins`), and which row that is. The row for every job, since the login may be chosen after the job was queued.
	const written = parsed.map(asWritten);
	const logins = written.flatMap(({ run }, index) => (run?.logins === undefined && run?.onlyLogins === undefined ? [] : [[index, { logins: run.logins, onlyLogins: run.onlyLogins }]]));
	return { ...groups, knownFlows, ...(logins.length > 0 && { logins: Object.fromEntries(logins) }), loginRows: written.map(loginsRowDigest), ...(Object.keys(watchSources).length ? { watchSources, watch: parsed.filter(t => t.on.type === "watch") } : {}) };
}

/** A forge's one comment rule as its filter reads it. */
function commentRule(index, on, run) {
	const mergePolicy = run.mayMerge === true ? { mayMerge: true, mayMergePolicy: mergePolicyDigest({ on, run }) } : {};
	return { index, phrase: on.phrase, defaultFlow: run.flow, command: run.command, packages: run.packages, image: run.image, backend: run.backend, excludeTools: run.excludeTools, excludeExtensions: run.excludeExtensions, excludeExtensionTools: run.excludeExtensionTools, mcp: run.mcp, privateEndpoints: run.privateEndpoints, locks: run.locks, thinkingLevel: run.thinkingLevel, requires: run.requires, provider: run.provider, model: run.model, maxTurns: run.maxTurns, models: run.models, fallbackModels: run.fallbackModels, ...(run.modelSelection !== undefined ? { modelSelection: run.modelSelection } : {}), ...(run.auxiliaryModels !== undefined ? { auxiliaryModels: run.auxiliaryModels } : {}), maxCostUsd: run.maxCostUsd, ...(run.maxSubscriptionUsd !== undefined ? { maxSubscriptionUsd: run.maxSubscriptionUsd } : {}), idleTimeoutMinutes: run.idleTimeoutMinutes, stallTimeoutMinutes: run.stallTimeoutMinutes, maxMinutes: run.maxMinutes, skillsDir: run.skillsDir, instructions: run.instructions, ...mergePolicy, resume: run.resume, awaitInput: run.awaitInput, ...(run.gates !== undefined ? { gates: run.gates, ...(run.gateTimeout !== undefined ? { gateTimeout: run.gateTimeout } : {}), ...(run.gateBudgetRaiseUsd !== undefined ? { gateBudgetRaiseUsd: run.gateBudgetRaiseUsd } : {}) } : {}), progress: run.progress, proposeViews: run.proposeViews, statusComment: run.statusComment, recover: run.recover, steer: run.steer, secrets: run.secrets, secretFiles: run.secretFiles, secretsProfile: run.secretsProfile, waitFor: run.waitFor, replicas: run.replicas, repository: run.repository }; // parseTriggers guarantees at most one per forge
}

function emptyGroup() {
	return { label: [], comment: null, pullRequest: [], issue: [], prClose: [], queuedBy: {} };
}

/**
 * `job` with the logins its automation names (issue #1605, `LOGINS_ASKED`), which place it on a machine that keeps them and make a
 * worker of an earlier release leave it alone. One step for every way in, by the automation's place in the file, so no filter has
 * to carry it. With them the digest of that row (`loginsRow`), for an automation that names none too: the pickup finds the row by it
 * after the file moved. The same object where no row of the file matched.
 */
export function withAskedLogins(triggers, job) {
	const index = job?.trigger?.matched?.index;
	const row = triggers?.loginRows?.[index];
	return row === undefined ? job : { ...job, ...askedLogins(triggers.logins?.[index]), ...askedOnlyLogins(triggers.logins?.[index]), loginsRow: row };
}
