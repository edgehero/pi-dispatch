/**
 * The reasons a run could not start, or could not go on before its first turn, until a person changes how pi-dispatch is
 * set up, or at least asks for another one (issue #1357): a trigger, a setting, a host, a job image, a key. Nothing runs on
 * the item by itself after one, so it waits for a person (`work-lanes.mjs` `laneOf`), with the catalogue's sentence and next
 * step for its reason (`reason-catalog.mjs`).
 *
 * Not here: a budget or a cap, which a new day or a person's raise frees; a pause, a wait that ended or a request another
 * job carries; a run that did start and stopped; an item that closed; and every reason no run on an issue or a pull request
 * can end with. `worker/test/setup-reasons.test.mjs` sorts the whole catalogue into this list or one of those, so a new
 * reason fails there until someone says which it is.
 *
 * A LEAF: it imports nothing, as `work-lanes.mjs`, which reads it, imports nothing else.
 */
export const SETUP_REASONS = Object.freeze([
	// Its trigger, and the services that read it.
	"trigger-skew", "automation-gone", "merge-policy-invalid", "merge-policy-unavailable", "merge-policy-changed",
	"private-endpoint-withdrawn", "private-endpoint-unknown", "private-endpoint-proxy-outdated",
	"private-endpoint-venue-unsupported", "egress-lists-unenforced", "egress-helper-outdated", "wait-skew", "wait-unreadable", "wait-profile-unknown",
	"wait-after-beyond-max", "wait-unanswerable", "lock-invalid", "approval-config-invalid",
	"approval-without-session", "approval-shadowed", "approval-policy-unavailable", "await-input-shadowed",
	"await-input-without-session", "report-progress-shadowed", "note-propose-shadowed", "exclude-tool-not-loaded", "steer-inbox-missing",
	"steer-no-exit-key", "recover-store-unset", "sessions-dir-unset",
	// Its model, its provider's key and its subscription.
	"model-unknown", "model-not-allowed", "model-failover-no-candidate", "model-policy-unenforceable",
	"model-selection-no-candidate", "model-selection-policy-changed", "model-pool-unknown", "model-role-unknown",
	"model-role-provider-conflict", "model-role-unheld", "model-agents-invalid", "model-roles-invalid",
	"model-roles-shadowed", "thinking-level-unsupported", "provider-unconfigured", "provider-auth-refused", "model-relay-refused",
	"cost-cap-unenforceable", "auth-policy-invalid", "auth-policy-google-client", "auth-policy-unpaid-terms", "auth-policy-next-terms", "auth-policy-credit",
	"auth-adapter-unsupported", "auth-adapter-unapproved", "auth-adapter-unavailable", "auth-adapter-conflicting",
	"auth-adapter-disabled", "auth-owner-host", "auth-capability-unsupported", "auth-endpoint-unsupported",
	"auth-model-not-offered", "auth-model-unverified", "auth-reauth-required", "auth-connection-missing", "auth-refresh-uncertain",
	"auth-store-unavailable", "auth-route-unbounded", "auth-venue-unsupported", "auth-credit-cap-required",
	"auth-mixed-billing", "auth-binding-changed", "auth-usage-unavailable", "login-sign-in-expired", "login-not-allowed", "login-group-unknown", "plan-credit-closed", "subscription-usage-unread", "subscription-extra-usage",
	// The job image: one to fetch, or one too old for what the trigger asks.
	"job-image-missing", "job-image-forge-unsupported", "job-image-merge-policy-unsupported",
	"job-image-replicas-unsupported", "job-image-commands-unsupported", "job-image-command-source-unsupported", "job-image-load-exclusions-unsupported",
	"job-image-exclude-tools-unsupported", "job-image-model-policy-unsupported",
	"job-image-model-failover-unsupported", "job-image-model-roles-unsupported",
	"job-image-subscription-roles-unsupported", "job-image-subscription-auth-unsupported",
	"job-image-cost-cap-unsupported", "job-image-subscription-allowance-unsupported", "job-image-any-uid-unsupported",
	"job-image-mcp-unsupported", "job-image-mcp-sign-in-unsupported", "job-image-forge-mcp-unsupported", "job-image-await-input-unsupported",
	"job-image-model-relay-unsupported", "job-image-questions-unsupported", "job-image-approval-gates-unsupported", "job-image-approval-auth-unsupported",
	"job-image-progress-unsupported", "job-image-notes-unsupported", "job-image-view-propose-unsupported", "job-image-recover-unsupported", "job-image-secret-files-unsupported",
	"job-image-steer-unsupported", "job-image-run-thinking-level-unsupported", "job-image-sandbox-layout-unsupported",
	"job-image-observable-runner-unsupported",
	// The host: its settings, its size, its container runtime, its egress proxy.
	"config-refused", "settings-overlay-invalid", "envelope-mismatch", "job-size-exceeds-host",
	"job-size-exceeds-share", "backend-unblessed", "host-requirement-unmet", "agent-guarantee-missing", "agent-not-allowed", "agent-tool-refused", "agent-venue-unsupported", "agent-address-blocked", "agent-trial-failed", "agent-signed-out", "agent-did-nothing", "agent-stopped", "agent-tools-lost", "agent-model-unknown", "backend-floor-unobserved", "job-user-unmappable",
	"podman-conf-widens-job", "podman-service-restart-hold-expired", "netns-keeper-not-holding",
	"netns-keeper-crash-loop", "egress-proxy-missing", "egress-proxy-stopped", "openshell-gateway-not-local",
	"openshell-global-policy", "openshell-landlock-missing", "openshell-recover-unsupported",
	"openshell-credential-reads-value", "openshell-gateway-untested", "openshell-egress-untranslatable",
	"openshell-bind-mounts-disabled", "openshell-ptrace-scope-unprotected", "openshell-ptrace-scope-too-strict",
	"openshell-bundle-endpoint-not-allowed", "openshell-bundle-endpoint-shared", "openshell-bundle-endpoint-unknown",
	"openshell-bundle-name-taken", "openshell-bundle-unpassable", "openshell-bundle-image-too-old",
	// Its secrets and its MCP servers.
	"secret-profile-unknown", "secret-profile-ambiguous", "secret-name-reserved", "secret-unresolved",
	"secret-resolver-unreachable", "secret-bundle-profile-unknown", "secret-bundle-profile-ambiguous",
	"secret-bundle-resume", "secret-bundle-trigger-changed", "secret-file-name-invalid", "secret-file-name-conflict",
	"secret-file-endpoint-conflict", "secret-files-unusable", "secret-files-placement-unsafe", "mcp-list-invalid",
	"mcp-config-invalid", "mcp-server-unknown", "mcp-secret-unmapped", "mcp-secret-reserved", "mcp-excluded",
	"mcp-egress-unreachable", "mcp-package-runner", "mcp-unavailable", "mcp-config-mismatch", "mcp-secret-missing",
	"mcp-command-missing", "mcp-shadowed", "mcp-sign-in-needed", "mcp-sign-in-ended", "mcp-sign-in-changed",
	"mcp-sign-in-unconfirmed", "mcp-sign-in-other-host", "mcp-sign-in-split", "mcp-sign-in-venue",
	// The repository's protection and its `.pi/` folder, and the host's skills folder.
	"unprotected-branch", "branch-protection-unreadable", "repository-altered", "pi-too-many-files", "pi-file-too-large", "pi-too-large",
	"pi-path-collision", "skills-dir-missing", "skills-dir-empty", "skills-dir-too-large",
	"skills-dir-too-many-files", "skills-dir-too-deep", "skills-dir-unreadable",
]);

/**
 * The ones a host may mend by itself, so the job is tried again: its run ends `failed`, with the reason, once the retries are
 * spent or the hold is over. Every other one is refused once, `policy`.
 */
export const SETUP_FAILED_REASONS = Object.freeze(["secret-resolver-unreachable", "netns-keeper-not-holding", "netns-keeper-crash-loop", "podman-service-restart-hold-expired", "subscription-usage-unread", "login-sign-in-expired", "plan-credit-closed"]);

/**
 * Whether a run that ended `failed` never began: it waited for its setup, a login or a credit until its time was up, and no container of it
 * ran. As a refusal (`policy`) it did no work, so it is no try, no round and nobody's word where those are counted.
 */
export const neverBegan = (run) => run.ran !== true && SETUP_FAILED_REASONS.includes(run.reason);

/**
 * The ones that may be over by now: the trigger or what it allows changed while the job waited, or an older service queued it.
 * A new run is judged as things stand now, but only a person asks for one.
 */
export const SETUP_RERUN_REASONS = Object.freeze(["trigger-skew", "merge-policy-changed", "private-endpoint-withdrawn", "lock-invalid", "model-selection-policy-changed", "secret-bundle-trigger-changed"]);
