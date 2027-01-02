/**
 * Which ends of a run are a fault (issue #1580, INT-FAULT-REASONS): something the run needed was broken (the network, a provider, the
 * job image, a machine, the deployment's own setup), so the next job that needs it ends the same way. A failed test, a limit, a
 * question, a cancel, a refusal by a rule and a memory limit never are. The list is closed: a reason it does not name is no fault.
 * `docs/reasons.md` says the same of each, and `fault-reasons.test.mjs` holds the two and the reason catalogue together.
 */

/**
 * The causes, each with what it can be about. Every one of these alone could be what is broken: a cause never blames what cannot be behind
 * it, or jobs would wait that nothing keeps. `venue`, `image`, `secrets` and `bundle` are of one machine: the same tag, or the same profile, may
 * be sound on another. So are the three with `Here`, which say of an automation, a provider or a forge that it is that one FROM ONE MACHINE:
 * where another machine reaches GitHub and this one reaches GitLab, what is left is GitHub from here, and not everything on this machine.
 */
export const FAULT_CAUSES = Object.freeze({
	runtime: Object.freeze(["machine", "venue", "image", "automation", "automationHere"]),
	network: Object.freeze(["machine", "venue"]),
	image: Object.freeze(["image"]),
	provider: Object.freeze(["machine", "provider", "payer", "providerHere"]),
	secrets: Object.freeze(["secrets", "bundle", "automationHere"]),
	forge: Object.freeze(["machine", "forge", "forgeHere"]),
	// A refusal about the deployment's setup, or an MCP server that does not answer: what needs it is what the automation asks for. Never the
	// machine alone, or every job there would wait for a server that one automation names. `SETUP_ABOUT` has the few that every job meets.
	setup: Object.freeze(["automationHere"]),
	// The worker met an error it has no word for.
	unknown: Object.freeze(["machine", "forge", "automation", "automationHere", "forgeHere"]),
});

const VENUE = Object.freeze(["venue"]);
/** The setup refusals that every job of a machine, or of a venue there, meets, whatever it asks for. */
const SETUP_ABOUT = Object.freeze({
	"settings-overlay-invalid": Object.freeze(["machine"]),
	"backend-unblessed": VENUE, "backend-floor-unobserved": VENUE, "podman-conf-widens-job": VENUE,
	"openshell-gateway-not-local": VENUE, "openshell-global-policy": VENUE, "openshell-landlock-missing": VENUE, "openshell-gateway-untested": VENUE,
	"openshell-bind-mounts-disabled": VENUE, "openshell-ptrace-scope-unprotected": VENUE, "openshell-ptrace-scope-too-strict": VENUE,
});
/** What a job must use at all for a fault of the cause to say anything of it: a folder's job is not stopped by a forge, and shows nothing of one. */
const NEEDS = Object.freeze({ provider: "provider", forge: "forge" });

/** What a run or a job uses that a fault of this `{ cause, group }` can be about, of its `facts`: nothing where it does not use the thing at all. */
export function aboutFault({ cause, group }, facts) {
	if (NEEDS[cause] !== undefined && typeof facts?.[NEEDS[cause]] !== "string") return {};
	const about = (group.startsWith("setup:") ? SETUP_ABOUT[group.slice("setup:".length)] : undefined) ?? FAULT_CAUSES[cause];
	return Object.fromEntries(about.filter((dim) => typeof facts?.[dim] === "string" && facts[dim] !== "").map((dim) => [dim, facts[dim]]));
}

const of = (cause, ...reasons) => reasons.map((reason) => [reason, cause]);

/** Each reason that is a fault, with the cause it has where the place that ended the run gave none of its own. */
export const FAULT_REASONS = Object.freeze(Object.fromEntries([
	...of("runtime", "container-never-started", "container-exit-unknown", "container-detached", "podman-service-restart-hold-expired",
		"recovery-cap", "recovery-checkpoint-absent", "recovery-unsafe-extensions", "recovery-failed"),
	...of("network", "egress-proxy-missing", "egress-proxy-stopped", "netns-keeper-not-holding", "netns-keeper-crash-loop"),
	...of("image", "job-image-missing"),
	...of("provider", "container-infra-exit", "provider-auth-refused", "provider-unconfigured", "credential-expired", "subscription-usage-unread",
		"auth-reauth-required", "auth-refresh-uncertain", "auth-store-unavailable", "auth-usage-unavailable", "auth-snapshot-too-short", "auth-adapter-unavailable", "agent-signed-out"),
	...of("secrets", "secret-unresolved", "secret-resolver-unreachable"),
	...of("setup", "config-refused", "model-relay-refused", "settings-overlay-invalid", "backend-unblessed", "backend-floor-unobserved", "agent-trial-failed", "job-user-unmappable", "podman-conf-widens-job",
		"egress-lists-unenforced", "egress-helper-outdated", "private-endpoint-unknown", "private-endpoint-proxy-outdated",
		"openshell-gateway-not-local", "openshell-global-policy", "openshell-landlock-missing", "openshell-gateway-untested", "openshell-bind-mounts-disabled",
		"openshell-ptrace-scope-unprotected", "openshell-ptrace-scope-too-strict",
		"secret-profile-unknown", "secret-profile-ambiguous", "secret-bundle-profile-unknown", "secret-bundle-profile-ambiguous",
		"sessions-dir-unset", "recover-store-unset", "skills-dir-missing", "skills-dir-unreadable",
		"mcp-config-invalid", "mcp-server-unknown", "mcp-sign-in-needed", "mcp-sign-in-ended", "mcp-sign-in-changed", "mcp-sign-in-unconfirmed", "mcp-unavailable", "mcp-command-missing",
		"job-image-forge-unsupported", "job-image-replicas-unsupported", "job-image-commands-unsupported", "job-image-command-source-unsupported", "job-image-exclude-tools-unsupported",
		"job-image-load-exclusions-unsupported", "job-image-model-policy-unsupported", "job-image-model-failover-unsupported", "job-image-model-roles-unsupported",
		"job-image-merge-policy-unsupported", "job-image-subscription-auth-unsupported", "job-image-subscription-roles-unsupported",
		"job-image-subscription-allowance-unsupported", "job-image-cost-cap-unsupported", "job-image-any-uid-unsupported", "job-image-mcp-unsupported",
		"job-image-mcp-sign-in-unsupported", "job-image-forge-mcp-unsupported", "job-image-notes-unsupported", "job-image-view-propose-unsupported", "job-image-await-input-unsupported", "job-image-questions-unsupported",
		"job-image-approval-gates-unsupported", "job-image-approval-auth-unsupported", "job-image-model-relay-unsupported", "job-image-progress-unsupported", "job-image-recover-unsupported",
		"job-image-secret-files-unsupported", "job-image-steer-unsupported", "job-image-main-check-unsupported", "job-image-run-thinking-level-unsupported",
		"job-image-sandbox-layout-unsupported", "job-image-observable-runner-unsupported"),
	...of("unknown", "worker-error"),
]));

/** Whether a run that ended for `reason` was stopped by a fault, and by nothing about its own task. */
export const isFaultReason = (reason) => typeof reason === "string" && Object.hasOwn(FAULT_REASONS, reason);

/** The provider's own words that are about this one request and not about the provider: `providerFailure.kind` (provider-failure.mjs). */
const OF_THE_REQUEST = new Set(["context-overflow"]);

/**
 * The fault behind one end, or null where it was none: `{ cause, group }`. `cause` is the word of the place that ended the run where it gave
 * one. Runs of one `group` alone are compared: two setup refusals are one fault only where they were refused for the same thing.
 */
export function faultOf({ reason, cause = null, providerFailure = null } = {}) {
	if (!isFaultReason(reason) || OF_THE_REQUEST.has(providerFailure?.kind)) return null;
	const word = typeof cause === "string" && Object.hasOwn(FAULT_CAUSES, cause) ? cause : FAULT_REASONS[reason];
	return { cause: word, group: word === "setup" ? `setup:${reason}` : word };
}

/** The doctor's sections that can say what is behind a cause. */
const LOOKS_AT = Object.freeze({
	runtime: ["docker", "podman", "openshell", "venues", "images", "image", "job-user"], network: ["egress"], image: ["image", "images"], provider: ["provider", "models"],
	secrets: ["secrets"], forge: ["github", "forges"], setup: ["triggers", "venues", "egress", "openshell", "podman", "secrets", "images", "sessions", "job-user"], unknown: [],
});
/** The first failed check that fits the fault, `{ id, label }`, or null. */
export function findingOf(checks, cause) {
	const hit = (Array.isArray(checks) ? checks : []).find((check) => check?.level === "fail" && LOOKS_AT[cause]?.includes(String(check.id).split(".")[0]));
	return hit ? { id: hit.id, label: String(hit.label ?? "").slice(0, 300) } : null;
}
