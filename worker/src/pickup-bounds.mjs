/**
 * Every bound a job meets between the queue and its container, as one list in the order the worker asks (issue #1325,
 * `DES-PICKUP-ORDER-AS-DATA`): what an automation's page and the event check say applies to its jobs, and in which order,
 * so the first row that would stop a job is the one the worker would name.
 *
 * A BOUND is something a person set, or a state of a machine or a forge, that can hold or refuse a job that is otherwise in
 * order. It is data, never the decision: each gate stays where it is (index.mjs `pickup`, processor.mjs `runAttempt`), and
 * worker/test/pickup-bounds.test.mjs runs the real ones with everything in the way and opens them one at a time, so a gate
 * moved in the code fails there until its row moves too. REJECTED: driving the worker from this list, which would turn
 * a page's table into the money path, and a comment beside each gate, which nothing holds to the code.
 *
 * Each row:
 *   - `key`: its closed name, which a page, the fleet chat and a test share;
 *   - `group`: the heading it is drawn under (`PICKUP_BOUND_GROUPS`, the order a page shows them in). A page groups the
 *     rows and the worker does not: it asks whether a job's size can ever fit (`job-size`, a machine's room) between the
 *     pause windows and the waits. Which row speaks first is this list's order, never the headings';
 *   - `setIn`: where a person sets it (`PICKUP_BOUND_PLACES`);
 *   - `holds`: the waits it records (`DEFER_WHYS`), each kept free of charge and asked again;
 *   - `refuses`: the record reasons it ends a job with (`REASONS`), before anything is spent;
 *   - `refusalAfter`: the row a refusal is said after, where that is not its own place. The model step decides its refusal
 *     where it stands, the worker takes the job's private endpoint slots and its room first, and only then ends it: a job
 *     whose model cannot be chosen waits for a full machine and is refused after. `firstPickupBound` reads it.
 * A row with neither `holds` nor `refuses` is a hold with no record of its own (a paused queue hands out no job).
 *
 * A LEAF with no import, so the console's bundle reads it without the worker's dependencies.
 */

/** The headings, in the order a page shows them. */
export const PICKUP_BOUND_GROUPS = Object.freeze(["when", "slots", "models", "room", "who", "where", "money"]);

/**
 * Where a bound is set: a file of the deployment (`triggers`, `pause-windows`, `scoped-limits`, `settings`, `envelope`,
 * `private-endpoints`, `model-endpoints`, `auth-connections`), a machine's own `.env` (`host`), the kill switch (`queue`),
 * the forge (`forge`), the model's provider (`provider`), or nowhere, a rule of the worker's own (`worker`).
 */
export const PICKUP_BOUND_PLACES = Object.freeze(["triggers", "pause-windows", "scoped-limits", "settings", "envelope", "private-endpoints", "model-endpoints", "auth-connections", "host", "queue", "forge", "provider", "worker"]);

const row = (key, group, setIn, { holds = [], refuses = [], refusalAfter = null } = {}) => Object.freeze({ key, group, setIn, holds: Object.freeze(holds), refuses: Object.freeze(refuses), ...(refusalAfter === null ? {} : { refusalAfter }) });

export const PICKUP_BOUNDS = Object.freeze([
	// ── index.mjs, before and inside `pickup` ─────────────────────────────────────────────────────────────────────────
	row("queue-pause", "when", "queue"),
	// A file or a record a newer pi-dispatch wrote: asked first, and again at each file's own gate.
	row("newer-release", "when", "host", { holds: ["newer-release"] }),
	// The operator's model canary runs alone, for the minutes it takes.
	row("canary", "slots", "worker", { holds: ["canary"] }),
	row("pause-window", "when", "pause-windows", { holds: ["pause-window"] }),
	// Refused where no other machine can take it, held on a fleet's shared queue.
	row("job-size", "room", "scoped-limits", { holds: ["size-never-fits"], refuses: ["job-size-exceeds-host", "job-size-exceeds-share"] }),
	// The trigger's own `run.waitFor`, and a request's date beside it.
	row("wait-for", "when", "triggers", {
		holds: ["wait-after", "wait-hold", "wait-throttled", "wait-supersede", "wait-aborted", "wait-unclear", "deferred-start", "deferred-start-reread"],
		refuses: ["wait-superseded", "wait-unreadable", "wait-profile-unknown", "wait-after-beyond-max", "wait-expired", "wait-refused", "wait-unanswerable", "deferred-start-invalid", "deferred-start-beyond-max"],
	}),
	// On a machine with no job budget of its own; with one the count is judged with the memory and the CPUs (`host-room`).
	row("host-slots", "slots", "settings", { holds: ["host-slot"] }),
	row("locks", "slots", "triggers", { holds: ["lock-busy"], refuses: ["lock-invalid", "lock-wait-expired"] }),
	row("folder", "slots", "worker", { holds: ["scope-folder"], refuses: ["local-folder-not-a-repo"] }),
	row("schedule", "slots", "worker", { holds: ["schedule-busy"] }),
	row("repository-slots", "slots", "scoped-limits", { holds: ["scope-repo"] }),
	row("project-slots", "slots", "scoped-limits", { holds: ["scope-project"] }),
	// Read once here. A file that does not load refuses the job before a model, an endpoint or a machine's room is looked at.
	row("settings", "when", "settings", { refuses: ["settings-overlay-invalid"] }),
	// How its model is chosen: the pool, the fallback list and the roles, held to the allowed list.
	row("model-choice", "models", "triggers", {
		holds: ["model-selection"],
		refuses: ["auth-route-unbounded", "model-selection-policy-changed", "model-pool-unknown", "model-role-unknown", "model-role-provider-conflict", "model-role-unheld", "model-roles-invalid", "agent-not-allowed", "model-selection-no-candidate", "model-failover-no-candidate"],
		refusalAfter: "host-room",
	}),
	// Issue #1843: a job of an agent that is not pi asks at that agent's own door, in the very place where one of pi's asks for its login.
	row("subscription", "models", "auth-connections", { holds: ["agent-limit", "agent-busy", "agent-trial", "subscription-quota", "subscription-reserve", "subscription-auth", "subscription-owner", "subscription-usage", "login-choice", "login-signed-out"], refuses: [
		"auth-mixed-billing", "auth-binding-changed", "auth-reauth-required", "auth-connection-missing", "login-automation-changed", "login-project-unknown", "login-pin-missing", "login-not-allowed", "login-group-unknown", "auth-credit-cap-required", "auth-refresh-uncertain", "auth-model-not-offered", "auth-model-unverified", "auth-venue-unsupported", "auth-capability-unsupported", "auth-endpoint-unsupported",
		"auth-adapter-unavailable", "auth-adapter-disabled", "auth-adapter-unsupported", "auth-adapter-unapproved", "auth-adapter-conflicting", "auth-policy-invalid", "auth-policy-google-client", "auth-policy-unpaid-terms", "auth-policy-next-terms", "auth-policy-credit", "auth-store-unavailable", "auth-snapshot-too-short", "auth-usage-unavailable", "subscription-usage-unread", "login-sign-in-expired", "plan-credit-closed", "plan-credit-after-tools", "auth-owner-host",
		"subscription-extra-usage", "subscription-stale-binding", "subscription-observation-required", "local-folder-holds-subscription-auth",
		"agent-venue-unsupported", "agent-address-blocked", "agent-trial-failed", "agent-signed-out",
	], refusalAfter: "host-room" }),
	// The next two hold a job whose model is picked at pickup: a pool's draw and a fallback list's walk. A model the rule, the
	// deployment or a role of one names is not looked up here, and a full window refuses it under `dollars-model`. A role that
	// lists candidates passes over a limited one and, with no other of its class, takes it all the same.
	row("model-cooldown", "models", "provider", { holds: ["model-cooldown"] }),
	row("model-window", "models", "scoped-limits", { holds: ["model-window"] }),
	row("model-endpoint", "models", "model-endpoints", { holds: ["endpoint"] }),
	row("private-endpoint-slots", "slots", "private-endpoints", { holds: ["private-endpoint"] }),
	row("host-room", "room", "host", { holds: ["host-budget", "workspace-unseeded", "workspace-orphan"] }),
	// ── processor.mjs, `runJob` then `runAttempt` ─────────────────────────────────────────────────────────────────────
	row("question", "who", "triggers", { refuses: ["question-already-answered", "question-superseded", "question-policy-changed", "question-state-unavailable"] }),
	row("approval", "who", "triggers", { refuses: ["approval-pending", "approval-policy-changed", "approval-expired", "approval-store-unavailable", "approval-state-unavailable"] }),
	row("one-shot", "when", "triggers", { refuses: ["once-already-spent"] }),
	// Switched off by a person (issue #1359). Its jobs are not made at all, so it is the first thing said of one; the pickup asks
	// as well, for a job a receiver that does not read the switch queued, or a schedule another machine still fires.
	row("automation-off", "when", "triggers", { refuses: ["automation-off"] }),
	// A schedule's `run.onlyWhenOff` (issue #1626): its own run ends free while the health target it names is met.
	row("health-target", "when", "triggers", { refuses: ["health-target-met"] }),
	row("private-endpoint", "where", "private-endpoints", { holds: ["private-endpoint-host"], refuses: ["private-endpoint-withdrawn", "private-endpoint-unknown", "private-endpoint-venue-unsupported"] }),
	row("venue", "where", "host", { refuses: [
		"backend-unblessed", "venue-local-folders-unsupported",
		"openshell-gateway-not-local", "openshell-gateway-untested", "openshell-global-policy", "openshell-landlock-missing", "openshell-recover-unsupported", "openshell-credential-reads-value", "openshell-egress-untranslatable", "openshell-bind-mounts-disabled", "openshell-ptrace-scope-unprotected", "openshell-ptrace-scope-too-strict",
		"openshell-bind-sandbox-lingering", "openshell-bundle-endpoint-not-allowed", "openshell-bundle-endpoint-shared", "openshell-bundle-endpoint-unknown", "openshell-bundle-name-taken", "openshell-bundle-unpassable", "openshell-bundle-image-too-old",
	] }),
	// The labels a trigger requires of its machine (issue #1321, `run.requires`), beside the venue it names.
	row("labels", "where", "host", { refuses: ["host-requirement-unmet"] }),
	// What runs it (issue #1320): its agent has to do what the rule's fields ask for.
	row("agent", "where", "triggers", { refuses: ["agent-guarantee-missing"] }),
	row("venue-floor", "where", "host", { holds: ["podman-restart"], refuses: ["backend-floor-unobserved", "job-user-unmappable", "podman-conf-widens-job"] }),
	row("image", "where", "host", { refuses: [
		"job-image-missing", "job-image-forge-unsupported", "job-image-model-failover-unsupported", "job-image-approval-auth-unsupported", "job-image-any-uid-unsupported", "job-image-model-relay-unsupported",
		// What a rule asks of its image: one built before the field is refused for it.
		"job-image-merge-policy-unsupported", "job-image-model-policy-unsupported", "job-image-model-roles-unsupported", "job-image-subscription-roles-unsupported", "job-image-subscription-auth-unsupported", "job-image-subscription-allowance-unsupported", "job-image-cost-cap-unsupported", "job-image-run-thinking-level-unsupported",
		"job-image-approval-gates-unsupported", "job-image-questions-unsupported", "job-image-await-input-unsupported", "job-image-progress-unsupported", "job-image-notes-unsupported", "job-image-view-propose-unsupported", "job-image-steer-unsupported", "job-image-main-check-unsupported", "job-image-recover-unsupported", "job-image-replicas-unsupported", "job-image-commands-unsupported", "job-image-load-exclusions-unsupported",
		"job-image-exclude-tools-unsupported", "job-image-mcp-unsupported", "job-image-mcp-sign-in-unsupported", "job-image-forge-mcp-unsupported", "job-image-secret-files-unsupported", "job-image-sandbox-layout-unsupported", "job-image-observable-runner-unsupported",
	] }),
	row("model-allowed", "models", "host", { refuses: ["model-unknown", "model-not-allowed"] }),
	row("envelope", "money", "envelope", { refuses: ["envelope-mismatch", "portfolio-no-envelope"] }),
	row("model-key", "models", "host", { refuses: ["provider-unconfigured"] }),
	row("egress", "where", "host", { holds: ["netns-keeper"], refuses: ["private-endpoint-proxy-outdated", "egress-lists-unenforced", "egress-helper-outdated", "egress-proxy-missing", "egress-proxy-stopped"] }),
	row("secrets", "where", "triggers", { holds: ["bundle-profile"], refuses: ["secret-profile-unknown", "secret-profile-ambiguous", "secret-unresolved", "secret-name-reserved", "secret-bundle-trigger-changed", "secret-bundle-resume", "secret-bundle-profile-unknown", "secret-bundle-profile-ambiguous", "secret-file-name-conflict", "secret-file-name-invalid", "secret-file-endpoint-conflict", "secret-files-unusable"] }),
	row("branch-protection", "where", "forge", { refuses: ["unprotected-branch", "branch-protection-unreadable"] }),
	// ── Money, narrowest job count first, then every dollar window in one reservation ─────────────────────────────────
	row("tokens-day", "money", "settings", { refuses: ["daily-token-cap"] }),
	row("jobs-scope", "money", "scoped-limits", { refuses: ["scope-cap"] }),
	row("jobs-project", "money", "scoped-limits", { refuses: ["project-cap"] }),
	row("jobs-deployment", "money", "settings", { refuses: ["over-budget", "soft-hold"] }),
	// What one run may cost and how many turns it takes: no hold of its own, and what every window below reserves.
	row("job-cap", "money", "triggers", { refuses: ["config-refused"] }),
	row("dollars-deployment", "money", "settings", { refuses: ["dollar-cap", "allocation-cap"] }),
	row("dollars-scope", "money", "scoped-limits", { refuses: ["dollar-cap", "allocation-cap"] }),
	row("dollars-project", "money", "scoped-limits", { refuses: ["dollar-cap", "allocation-cap"] }),
	row("dollars-other", "money", "envelope", { refuses: ["dollar-cap", "allocation-cap"] }),
	row("dollars-model", "money", "scoped-limits", { refuses: ["dollar-cap"] }),
]);

/** A row's place in the worker's order, by key, or -1. */
export const pickupBoundIndex = (key) => PICKUP_BOUNDS.findIndex((bound) => bound.key === key);

/**
 * The row that stops a job first, by key, or null when none does. `stateOf(key)` answers `"holds"`, `"refuses"` or anything
 * else for a row that lets it through. The list's order, with `refusalAfter`: a refusal decided early is kept, the model
 * rows after it are never asked, a hold met before it is said speaks first, and it speaks where the worker says it.
 */
export function firstPickupBound(stateOf) {
	let kept = null;
	for (const bound of PICKUP_BOUNDS) {
		const state = kept !== null && bound.group === kept.group ? null : stateOf(bound.key);
		if (state === "refuses" && bound.refusalAfter !== undefined) kept = bound;
		else if (state === "holds" || state === "refuses") return bound.key;
		if (kept !== null && bound.key === kept.refusalAfter) return kept.key;
	}
	return null;
}

/**
 * What else can stop a job on its way to a container and is NO bound of an automation: it says nothing of how many of its
 * jobs run, when, where or for how much. Each by its name with the reason it is none. worker/test/pickup-bounds.test.mjs
 * holds every wait the worker records, every refusal index.mjs and processor.mjs name by a literal before a container, and
 * every reason of the families those two hand on from elsewhere (`auth-`, `subscription-`, `mcp-`, `merge-policy-`,
 * `job-image-`, `deferred-start-`, `openshell-`, `secret-`, `local-folder-`) to a row above or a line here. WHAT IT CANNOT
 * SEE: a reason another module answers with, of no such family, that reaches the result through a variable. Such a gate is
 * written here by whoever adds it.
 */
export const PICKUP_NOT_BOUNDS = Object.freeze({
	holds: Object.freeze({
		"local-event-debounce": "a command a forge event starts collects events first",
		fault: "one fault that stopped several runs, which the job would hit too (issue #1580)",
		"dispatcher-paused": "a dispatcher's own step, paused by a person",
		chained: "a job another run started, waiting for that run's folder: the folder row in its own words",
		"item-busy": "a follow-up behind another job of its issue",
		"recovery-wait": "a recovery behind the attempt it recovers",
		"recovery-retry": "a recovery whose own start failed",
		"mcp-sign-in-host": "its MCP servers, which its own page lists with the host that is signed in to each",
		"model-relay": "its machine's model relay does not answer, which holds every job whose key it keeps (issue #1311)",
		"given-host": "a file its task was given is on a machine that does not answer (issue #1895)",
		retry: "an attempt that failed on infrastructure, asked again",
	}),
	refuses: Object.freeze({
		// A fork or a recovery a person or the worker asked for, and the reply to a parked run.
		"not-parked": "a reply to a run that is not parked",
		"approval-session-unavailable": "a reply whose saved session is gone",
		"model-selection-continuation-unavailable": "a continuation whose model cannot be read",
		"question-answered": "a question's answer, or the run an earlier answer queued, that the paused sandbox took (issue #1567)",
		"deferred-start-pending": "a label job beside its own dated request",
		"recovery-cap": "a recovery",
		"recovery-checkpoint-absent": "a recovery",
		"recovery-unsafe-extensions": "a recovery",
		// The deployment's own jobs, which no automation's event starts.
		"answer-draft-unavailable": "a draft answer",
		"answer-draft-config-changed": "a draft answer",
		"job-image-answer-draft-unsupported": "a draft answer",
		"council-unavailable": "a council",
		"dispatcher-unavailable": "a dispatcher's decision",
		"main-check-not-needed": "a test of main after a merge (issue #1581)",
		"main-answered": "a person's answer about main that needs no run (issue #1581)",
		"merge-review-invalid": "a merge grant's review",
		"model-pool-check-unavailable": "a pool check",
		"question-group-unavailable": "a question grouping",
		"question-group-config-changed": "a question grouping",
		"task-draft-invalid": "a draft of a task",
		"task-draft-not-needed": "a draft of a task",
		"fix-draft-invalid": "a drafted fix",
		"fix-draft-not-needed": "a drafted fix",
		"package-canary-invalid": "a package canary",
		"watch-unavailable": "a watch source's finding",
		"watch-project-mismatch": "a watch source's finding",
		"roadmap-drive-off": "a start by a roadmap's drive",
		"dispatcher-start-off": "a start by a learning automation",
		"local-event-unavailable": "a command a forge event starts",
		"local-event-wrong-worker": "a command a forge event starts",
		...Object.fromEntries(["council", "dispatcher-workflow", "model-pool-check", "package-canary", "question-grouping", "task-draft", "parts-draft", "goals-draft", "plan-draft", "steps-draft", "fix-draft", "watch", "merge-review"].map((what) => [`job-image-${what}-unsupported`, "the deployment's own jobs, on an image from before them"])),
		"job-image-login-alone-unsupported": "the deployment's own small jobs on a login, on an image from before them (issue #1840)",
		"subscription-limit-after-tools": "a job that ran, and met its subscription's limit after its tools did (issue #1592)",
		// A dated request that another event, or its own item, changed after it was asked.
		...Object.fromEntries(["duplicate", "replaced", "label-removed", "cancelled", "item-gone", "unreadable", "joined", "trigger-gone"].map((what) => [`deferred-start-${what}`, "a dated request that changed while it waited"])),
		// A rule's own MCP servers, judged from the rule, the repository and the machine together: its page lists them.
		...Object.fromEntries(["list-invalid", "config-invalid", "server-unknown", "secret-unmapped", "secret-reserved", "excluded", "egress-unreachable", "package-runner", "unavailable", ...["needed", "ended", "changed", "unconfirmed", "other-host", "split", "venue"].map((what) => `sign-in-${what}`)].map((what) => [`mcp-${what}`, "its MCP servers, which its own page lists"])),
		...Object.fromEntries(["config-mismatch", "secret-missing", "command-missing", "shadowed"].map((what) => [`mcp-${what}`, "said by a container that started"])),
		"subscription-allowance": "said by a container that started",
		"subscription-quota": "said by a container that started: before one it is a wait",
		// The permission to land its own change, read again from the file the rule stands in.
		"merge-policy-invalid": "a permission to merge, which acts after a run",
		"merge-policy-unavailable": "a permission to merge, which acts after a run",
		"merge-policy-changed": "a permission to merge, which acts after a run",
		// What the folder itself is, which a person sees there and no file of the deployment says.
		...Object.fromEntries(["is-sandbox", "changed", "no-commit", "unreadable-repo", "escaped", "holds-envelope", "holds-mcp-sign-ins", "holds-model-keys", "holds-scripts", "project-changed"].map((what) => [`local-folder-${what}`, "the folder's own state, looked at as its run starts"])),
		// A queued job checked against the file as it stands now: a new job is made from that file, so it always agrees.
		"automation-gone": "a job whose automation was deleted while it waited",
		"trigger-skew": "a job queued before its trigger gained a field",
		"wait-skew": "a job queued before its trigger gained a wait",
		// What a machine is missing, which doctor names and nobody sets as a limit.
		"secret-files-placement-unsafe": "a machine's secret folder, which doctor names",
		"sessions-dir-unset": "a machine's setup, which doctor names",
		"recover-store-unset": "a machine's setup, which doctor names",
		"skills-dir-missing": "a machine's setup, which doctor names",
		"model-agents-invalid": "a repository's own agents",
		"secret-resolver-unreachable": "a secret store that did not answer, asked again",
		"thinking-level-unsupported": "a thinking level no model has",
	}),
});
