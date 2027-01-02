import { spawn } from "node:child_process";
import { imageRefProblem } from "./image-ref.mjs";
import { FORGE_MCP_SERVER_NAME } from "./mcp-config.mjs";
import { PROTECTED_CHANGE_GATE } from "./protected-paths.mjs";
import { SUBSCRIPTION_ROUTE_PROVIDERS, subscriptionRoute } from "./subscription-routes.mjs";

/**
 * Which image a job runs in, and whether it is on this host.
 *
 * Two facts, one module, because they must never disagree: the tag the preflight checked has to be the tag
 * `docker run` is handed. Both sides resolve through `resolveJobImage`, so there is one answer by
 * construction rather than by two call sites happening to match.
 *
 * This module imports nothing but `node:child_process` and the import-free `image-ref.mjs` -- deliberately.
 * `run-container.mjs` pulls in `env-allowlist.mjs` and therefore `@earendil-works/pi-ai`, which is why its tests sit
 * behind a node-version skip guard. This is a money gate: it decides whether a budget slot is spent, so its tests
 * must run everywhere, unconditionally.
 */

/**
 * The image this job runs in: the job's own `image` when it carries one (a trigger's `run.image`, the CLI's `--image`),
 * otherwise the deployment default (`PI_JOB_IMAGE`). The preflight and the argv builder must never disagree about which
 * tag they mean, and one function is how that is guaranteed rather than hoped for.
 */
export function resolveJobImage(job, defaultImage) {
	const image = job?.image ?? defaultImage;
	// The one image rule (`image-ref.mjs`, issue #471 gate round 1), where every consumer resolves the image: a job queued
	// with a value it refuses (enqueued before the rule reached the CLI, or by any other producer) is a config error here,
	// which the processor refuses as `config-refused` before any spend, since the preflight resolves first. So no argv is
	// ever handed a flag where the image belongs.
	// A caller with no default and a job with none (`prepare.mjs`'s unwired stamp) resolves to nothing, as before.
	if (image === null || image === undefined) return image;
	const problem = imageRefProblem(image);
	if (problem) throw Object.assign(new Error(`the job image ${problem.reason} (got ${JSON.stringify(image)})`), { piDispatchConfig: true });
	return image;
}

/**
 * Build the pre-spend image check. `image` is the deployment default; each call resolves the per-job value
 * against it.
 *
 * Resolves one of:
 *   { ok: true, image }   -- present on this host
 *   { missing: image }    -- the daemon answered and does not have it  => POLICY, refuse, do not retry
 *   { unavailable: image} -- docker itself did not answer              => INFRA, retry
 *   { forgeUnsupported }  -- present, but declares it cannot serve this job's forge => POLICY, refuse
 *   { <gate.result>, declared } -- present, but does not declare a capability this job needs, one key per
 *                            CAPABILITY_GATES row (replicaUnsupported, commandUnsupported, commandSourceUnsupported,
 *                            excludeToolsUnsupported, loadExclusionsUnsupported, modelPolicyUnsupported, costCapUnsupported, mcpUnsupported,
 *                            forgeMcpUnsupported, awaitInputUnsupported, progressUnsupported, recoverUnsupported,
 *                            steerUnsupported, subscriptionAllowanceUnsupported, subscriptionRolesUnsupported,
 *                            questionsUnsupported, residentUnsupported, notesUnsupported)
 *                            => POLICY
 *
 * A non-zero `docker image inspect` is AMBIGUOUS -- an absent image and an unreachable daemon both exit 1 --
 * so the failure path disambiguates POSITIVELY with `docker info` rather than by matching docker's stderr.
 * Matching text would be the cheaper option and is the wrong one: the wording differs across CLI versions
 * and platforms, and a mismatch would turn a transient daemon blip into a permanent, un-retried refusal of
 * a job whose image is fine. The extra probe runs ONLY on the failure path, so the happy path still costs
 * exactly one spawn.
 *
 * Racy in both directions, and correct in both: if the daemon dies between the two probes we report
 * `unavailable` and retry; if it comes up between them we report `missing` on an image that is genuinely
 * absent. Nothing is cached, deliberately -- see the note at the call site in start.mjs.
 */
export function makeImagePreflight({ image, spawnFn = spawn, bin = "docker", copies = false, brokered = false }) {
	// Issue #683: `copies` is the venue's, not the job's: a venue that copies the job's files into the box (`binds:
	// false`, `openshell`) needs the `sandboxLayout` row below on EVERY job, and a binding venue never does. A boolean
	// and nothing else, so a truthy string from a hand-built bundle cannot arm a gate it did not mean.
	if (typeof copies !== "boolean") throw new TypeError("makeImagePreflight: `copies` must be a boolean");
	// Issue #730: `brokered` is the venue's too: a venue whose every connection is mediated by a broker that reads the
	// caller's memory (both OpenShell venues, copy and bind) needs the `observableRunner` row below on EVERY job. A
	// boolean, for the same reason.
	if (typeof brokered !== "boolean") throw new TypeError("makeImagePreflight: `brokered` must be a boolean");
	// Issue #354: `bin` is the venue's CLI. Both probes go through it, because a `podman image inspect` answered by one
	// store and an `info` answered by another daemon would tell "absent" from "unavailable" about two different hosts.
	return async function imagePreflight(job, { subscriptionAuthRequired = false, subscriptionProviders = [], mcpSignIn = false } = {}) {
		if (typeof mcpSignIn !== "boolean") throw new TypeError("imagePreflight: mcpSignIn must be a boolean");
		if (typeof subscriptionAuthRequired !== "boolean") throw new TypeError("imagePreflight: subscriptionAuthRequired must be a boolean");
		// Issue #1397: the providers of the job's routes this host binds to a subscription, which a route's token mode reads.
		if (!Array.isArray(subscriptionProviders) || subscriptionProviders.some((provider) => typeof provider !== "string")) throw new TypeError("imagePreflight: subscriptionProviders must be a list of provider ids");
		const wanted = resolveJobImage(job, image);
		// --format keeps docker from serialising the whole image manifest to a pipe we ignore.
		//
		// The pi version rides the SAME inspect rather than a second one, so the happy path still costs
		// exactly one spawn. It is needed pre-spend because a transcript outlives the pi that wrote it and
		// pi's own docs say what then breaks: an older session's stored tool-call arguments may not match
		// the current schema (docs/extensions.md, on prepareArguments). We cannot fix that mid-run -- the
		// repair hook is an extension-author API and we do not own pi's built-in tool schemas -- so the
		// answer is to refuse the resume, which needs the version before the container starts.
		//
		// The FORGES label rides the same inspect, for a different failure. `run.image` is optional, so an
		// azure trigger that forgets it runs on the default image, finds no `az`, and fails INSIDE a paid
		// container -- on every single delivery. The image declares which forges it can serve and this
		// refuses before the budget slot is taken.
		//
		// The CAPABILITIES label rides it too, for a failure the forges label cannot catch. A replica job's
		// user prompt names `pi/issue-<n>-r2`, but an image built before REQ-REPLICA-RUNS bakes a
		// HARD_RULES.md whose rule 3 hard-codes `pi/issue-<n>` -- and that is the SYSTEM prompt, which the
		// model treats as authoritative. Both replicas would converge on one branch and the feature would
		// become the push race it exists to avoid, with nothing in the run record saying so.
		const probe = await runDocker(bin, spawnFn, ["image", "inspect", `--format={{.Id}}${FIELD_SEP}${PI_VERSION_TEMPLATE}${FIELD_SEP}${FORGES_TEMPLATE}${FIELD_SEP}${CAPABILITIES_TEMPLATE}${FIELD_SEP}${REPO_DIGESTS_TEMPLATE}`, wanted], true);
		if (probe.code === 0) {
			const [piVersion, forges, capabilities, imageDigest, repoDigests] = parseLabels(probe.stdout);
			const kind = job?.kind;
			// Absent label => ALLOW. The polarity matters and is the opposite of what "declare your
			// capabilities" suggests: every operator-built image predating this label (OQ-012) declares
			// nothing, and refusing those would break working deployments with no warning first. Only a label
			// that is PRESENT and excludes this job's forge refuses.
			if (forges !== null && kind !== undefined && kind !== "local" && !forges.includes(kind)) {
				return { forgeUnsupported: wanted, kind, declared: forges };
			}
			// Absent label => REFUSE, which is the OPPOSITE polarity to `forges` directly above, and the
			// asymmetry is deliberate rather than an oversight. `forges` is an EXCLUSION list, so no claim
			// excludes nothing; `capabilities` is an INCLUSION list, so no claim includes nothing. One rule
			// underlies both -- an image that declares nothing gets no benefit of the doubt about what it
			// contains -- and neither costs an UNFLAGGED job anything: each gate below is unreachable unless
			// the job actually carries the feature it guards. The gates, their order and why each exists are
			// the CAPABILITY_GATES table; the first one this job needs and the image lacks refuses.
			const lacking = lackingCapability(job, capabilities, { copies, brokered, subscriptionAuthRequired, subscriptionProviders, mcpSignIn });
			if (lacking) return { [lacking.result]: wanted, declared: capabilities ?? [] };
			// `capabilities` rides the ok result for issue #341's job-user gate, which needs `anyUid` and runs after
			// this preflight; an image that declares nothing reads as [].
			// `fromJob`: a run on an image its job named says nothing of the image this host runs everything else on, which only
			// this function can tell, since it alone holds both (the record's `imageFromJob`, loaded-record.mjs). A job naming this
			// host's own default ran on this host's own image, so it is no such run.
			return { ok: true, image: wanted, piVersion, imageDigest, capabilities: capabilities ?? [], ...(repoDigests.length > 0 ? { repoDigests } : {}), ...(wanted !== image ? { fromJob: true } : {}) };
		}
		if ((await runDocker(bin, spawnFn, ["info"])).code === 0) return { missing: wanted };
		return { unavailable: wanted };
	};
}

/** The capability of a runner that opens a job's login where no pi session does (issue #1840, image/runner/src/login-alone.mjs). */
export const LOGIN_ALONE_CAPABILITY = "loginAlone";
/** Whether `job` asks its model straight on the runner's runtime, with no pi session: the modes run-job.mjs returns from before it builds a loader. */
export const asksWithNoSession = (job) => Boolean(job?.questionGrouping || job?.modelPoolCheck || job?.dispatcherDecision || job?.council || job?.taskDraft || job?.fixDraft);

/**
 * The image capability gates, ONE table (issues #501, #502 made it one; each row predates them). A row is a
 * feature a job may carry and the `dev.pi-dispatch.capabilities` token an image must declare before a job
 * carrying it runs there, because an image built before the feature silently ignores it: the runner reads no
 * such variable and the job records a clean exit having done something else. The preflight refuses the first
 * row whose `needed(job)` holds and whose `token` the image does not declare, before any spend.
 *
 *   token    the capability the image must declare
 *   also     optional: further capabilities the row needs beside `token` (issue #917's `questions` needs `exitAuth`)
 *   alsoFor  optional: further capabilities this job needs beside those, given the job (issue #1136's writer resident
 *            needs `credentialRefresh`, a resident with no forge credential does not)
 *   needed   whether this job carries the feature (a job that does not pays nothing for the row), given the job and
 *            the venue's `{ copies }` (issue #683: the one row a venue rather than a trigger arms)
 *   result   the key the preflight result names the image under, which the processor branches on
 *   reason   the run record's reason for the refusal
 *   event    the worker log event
 *   comment  the forge comment, given the image and the `declared` phrase the processor builds; it names
 *            the FIX rather than the label that noticed it, because an operator reading "rebuild the image"
 *            is already where they need to be
 *
 * A new image-gated feature (`costCap`, `modelPolicy`) is a row here, not another branch in two files. Order
 * is the order the branches had, so a job carrying several features is refused for the same one as before.
 */
export const SECRET_FILES_CAPABILITY = "secretFiles";

export const CAPABILITY_GATES = Object.freeze([	// REQ-REPLICA-RUNS: an image built before it bakes a HARD_RULES.md whose rule 3 hard-codes `pi/issue-<n>`
	// as a SYSTEM rule, which the model treats as authoritative over the user prompt naming `pi/issue-<n>-r2`.
	// Both replicas would push to one branch: the push race the feature exists to avoid, two runs billed.
	Object.freeze({
		token: "replicas",
		needed: (job) => job?.replica !== undefined,
		result: "replicaUnsupported",
		reason: "job-image-replicas-unsupported",
		event: "refused_image_replicas_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare replica support (\`dev.pi-dispatch.capabilities\` ${declared}), so its baked guardrails would name the wrong branch. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #189: a runner that predates run.command reads no PI_COMMAND, so the bare `/name args` prompt
	// reaches the model as PROSE -- no handler runs, the agent improvises, and the queue records a clean exit 0.
	// The runner's own command-unregistered refusal does not exist on such an image, so the host refuses first.
	Object.freeze({
		token: "commands",
		needed: (job) => job?.command !== undefined,
		result: "commandUnsupported",
		reason: "job-image-commands-unsupported",
		event: "refused_image_commands_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare command support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would not dispatch \`run.command\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #291: a runner that predates run.excludeTools reads no PI_EXCLUDE_TOOLS, so a "read-only" trigger's
	// job would run with every tool the file says to remove and record a clean exit: a PERMISSION quietly not
	// enforced, the silent fail-open this repo brands the worst outcome available.
	Object.freeze({
		token: "excludeTools",
		needed: (job) => job?.excludeTools !== undefined,
		result: "excludeToolsUnsupported",
		reason: "job-image-exclude-tools-unsupported",
		event: "refused_image_exclude_tools_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare exclude-tools support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.excludeTools\` and run this trigger with every tool it says to remove. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #502: a runner that predates the model guard either ignores PI_ALLOWED_MODELS (an image older than the
	// policy seams) or refuses it before any call as `model-policy-unenforceable`, after the budget was reserved. The
	// first runs every model the list forbids on a clean exit, the second spends a slot to learn what the label
	// already says. `needed` reads the EFFECTIVE list (index.mjs `effectiveJobOf`), so a deployment-wide
	// PI_ALLOWED_MODELS is gated the same as a trigger's `run.models`.
	Object.freeze({
		token: "modelPolicy",
		needed: (job) => Array.isArray(job?.models) && job.models.length > 0,
		result: "modelPolicyUnsupported",
		reason: "job-image-model-policy-unsupported",
		event: "refused_image_model_policy_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare allowed-model support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner cannot hold this job to the models it may use. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #501: a runner that predates the cost guard reads no PI_MAX_COST_MICROS, so a job with a dollar cap
	// would run UNCAPPED and record a clean exit: a money limit quietly not kept. Needed whenever the job carries
	// a cap, 0 included (`!== null`, buildContainerEnv's rule: 0 is the tightest cap, not none). The refusal is
	// pre-spend like every row: nothing minted, nothing cloned, no budget reserved (`budgetReserved: false`).
	Object.freeze({
		token: "costCap",
		needed: (job) => job?.maxCostMicros !== null && job?.maxCostMicros !== undefined,
		result: "costCapUnsupported",
		reason: "job-image-cost-cap-unsupported",
		event: "refused_image_cost_cap_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare cost-cap support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore the per-job dollar cap and run this job with no cap at all. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// REQ-MCP-OPERATOR-SERVERS: a runner that predates run.mcp reads no /job/mcp.json, so the job would run without
	// the servers its flow was written against and record a clean exit while the file reads as though it named them.
	Object.freeze({
		token: "mcp",
		needed: (job) => Array.isArray(job?.mcp) && job.mcp.length > 0,
		result: "mcpUnsupported",
		reason: "job-image-mcp-unsupported",
		event: "refused_image_mcp_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare MCP support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would not connect the servers \`run.mcp\` names. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// DES-FORGE-MCP: `forge` in run.mcp starts a server the IMAGE carries (github-mcp-server, mcp-gitlab), not one the
	// overlay names. An image with `mcp` and without them would pass every gate, reserve the budget, and refuse at the
	// container's start as mcp-command-missing; this row says so before anything is spent.
	Object.freeze({
		token: "forgeMcp",
		needed: (job) => Array.isArray(job?.mcp) && job.mcp.includes(FORGE_MCP_SERVER_NAME),
		result: "forgeMcpUnsupported",
		reason: "job-image-forge-mcp-unsupported",
		event: "refused_image_forge_mcp_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare the forge's own MCP server (\`dev.pi-dispatch.capabilities\` ${declared}), so it does not carry the server \`run.mcp\` names as \`forge\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #625: a runner that predates run.awaitInput reads no PI_AWAIT_INPUT, so the agent is never offered the tool a
	// parked run ends on: it guesses or gives up, and the run ends without the question the trigger was armed for.
	Object.freeze({
		token: "awaitInput",
		needed: (job) => job?.awaitInput === true,
		result: "awaitInputUnsupported",
		reason: "job-image-await-input-unsupported",
		event: "refused_image_await_input_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for stopping to wait for an answer (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.awaitInput\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #644: a runner that predates run.progress reads no PI_REPORT_PROGRESS, so the agent is never offered the
	// report_progress tool and the trigger's phases never appear, on a run that otherwise reads as fine. Refused for the
	// awaitInput row's reason: the trigger asked for something this image cannot give.
	Object.freeze({
		token: "reportProgress",
		needed: (job) => job?.progress === true,
		result: "progressUnsupported",
		reason: "job-image-progress-unsupported",
		event: "refused_image_progress_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for reporting progress (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.progress\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #645: a runner that predates run.recover reads no PI_RECOVER and keeps no checkpoint, so a run the worker
	// loses would fail exactly as an unarmed one does while the trigger promised it would continue. Refused for the
	// awaitInput row's reason: the trigger asked for something this image cannot give, and saying so costs nothing.
	Object.freeze({
		token: "recover",
		needed: (job) => job?.recover === true,
		result: "recoverUnsupported",
		reason: "job-image-recover-unsupported",
		event: "refused_image_recover_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for continuing a lost run from its checkpoint (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.recover\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #646: a runner that predates run.steer reads no PI_STEER and never looks at /inbox, so every message an
	// operator sent would be accepted and then never reach the agent. Refused for the recover row's reason: the trigger
	// asked for something this image cannot give, and saying so costs nothing.
	Object.freeze({
		token: "steer",
		needed: (job) => job?.steer === true,
		result: "steerUnsupported",
		reason: "job-image-steer-unsupported",
		event: "refused_image_steer_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for receiving messages while it runs (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.steer\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #683: on a venue that copies the job's files (`openshell`), a runner that predates PI_JOB_LAYOUT looks for
	// /job, finds nothing in a sandbox whose files sit under /sandbox, and exits "missing job input" after the sandbox
	// was made and the budget reserved; and without /opt/pi-dispatch/pi-landlock its /job would be writable by the
	// agent. Armed by the VENUE, on every job there, never by a trigger, so a binding venue never reads the token.
	Object.freeze({
		token: "sandboxLayout",
		needed: (_job, { copies } = {}) => copies === true,
		result: "sandboxLayoutUnsupported",
		reason: "job-image-sandbox-layout-unsupported",
		event: "refused_image_sandbox_layout_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for a venue that copies the job's files into its sandbox (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would not find them, and could not keep the agent from rewriting them. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #730: on a venue whose connections are mediated by a broker that must read the caller's memory (OpenShell,
	// both modes), a runner started from the exec-only node cannot be read, so its own provider call and every tool's
	// connection below it are refused: the job would reserve, start, and fail its first model call. An image that has
	// the readable copy and the entrypoint that chooses it declares `observableRunner`. Armed by the VENUE, on every job
	// there, never by a trigger.
	Object.freeze({
		token: "observableRunner",
		needed: (_job, { brokered } = {}) => brokered === true,
		result: "observableRunnerUnsupported",
		reason: "job-image-observable-runner-unsupported",
		event: "refused_image_observable_runner_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for a venue whose sandbox must observe the runner to let it reach the network (\`dev.pi-dispatch.capabilities\` ${declared}), so the job could reach neither its model nor anything else. Rebuild the image from a version that has this feature. Not run.`,
	}),
	Object.freeze({
		token: "fork",
		// A fork's chosen level rides PI_THINKING_LEVEL, which this token covers. Since issue #1409 a job WITHOUT a fork may
		// carry a thinking level too, its trigger's, which rides PI_RUN_THINKING_LEVEL and is the `runThinkingLevel` row's.
		needed: (job) => job?.fork !== undefined,
		result: "forkUnsupported",
		reason: "job-image-fork-unsupported",
		event: "refused_image_fork_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare managed session forks (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore the selected entry or thinking level. Rebuild the image from a version that has this feature. Not run.`,
	}),
	Object.freeze({
		token: "approvalGates",
		// Issue #1571: a run that proposes a change to protected files needs the runner that reads and hands over its patch.
		alsoFor: (job) => (job.gates.includes(PROTECTED_CHANGE_GATE) ? ["protectedChange"] : []),
		needed: (job) => Array.isArray(job?.gates) && job.gates.length > 0,
		result: "approvalGatesUnsupported",
		reason: "job-image-approval-gates-unsupported",
		event: "refused_image_approval_gates_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare approval gates (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.gates\`. Rebuild the image from a version that has this feature. Not run.`,
	}),

	Object.freeze({
		token: "modelFailover",
		needed: (job) => job?.fallbackModels !== undefined || job?.modelSelection !== undefined,
		result: "modelFailoverUnsupported",
		reason: "job-image-model-failover-unsupported",
		event: "refused_image_model_failover_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare model-failover support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner cannot report the authenticated failure and replay evidence this job requires. Rebuild the image from a version that has this feature. Not run.`,
	}),
	Object.freeze({ token: "modelRoles", needed: (job) => job?.modelRoles !== undefined, result: "modelRolesUnsupported", reason: "job-image-model-roles-unsupported", event: "refused_image_model_roles_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare modelRoles support (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot resolve reviewed roles before child calls. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #1097: a dispatcher decision runs the watch decision path, so it needs the runner the watch rows need.
	Object.freeze({ token: "watch", needed: (job) => Boolean(job?.watch || job?.dispatcherDecision), result: "watchUnsupported", reason: "job-image-watch-unsupported", event: "refused_image_watch_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare watch isolation (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot enforce read-only investigations. Rebuild the image from a version that has this feature. Not run.` }),
	Object.freeze({ token: "questionGrouping", needed: (job) => Boolean(job?.questionGrouping), result: "questionGroupingUnsupported", reason: "job-image-question-grouping-unsupported", event: "refused_image_question_grouping_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare isolated question grouping (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot run a classifier without loading an agent. Rebuild the image from a version that has this feature. Not run.` }),
	Object.freeze({ token: "answerDraft", needed: (job) => Boolean(job?.answerDraft), result: "answerDraftUnsupported", reason: "job-image-answer-draft-unsupported", event: "refused_image_answer_draft_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare restricted answer drafts (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot enforce source-only drafting without posting tools. Rebuild the image from a version that has this feature. Not run.` }),
	// Only trusted host connection policy arms this gate. Queued input cannot claim or suppress authentication.
	// Issue #1397: a bound route whose token is an `oauth` stand-in and an `Authorization` bearer (Google AI Ultra) needs the
	// runner that carries it, `googleAiUltraAuth` (subscriptionHeaderTokens). An older one refuses the entry as a config
	// error inside a started container, so the job is refused here, before spend, with the tokens it lacks in the log line.
	Object.freeze({ token: "subscriptionAuth", needed: (_job, { subscriptionAuthRequired = false } = {}) => subscriptionAuthRequired === true, alsoFor: (_job, facts = {}) => subscriptionHeaderTokens(facts.subscriptionProviders), result: "subscriptionAuthUnsupported", reason: "job-image-subscription-auth-unsupported", event: "refused_image_subscription_auth_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare the subscription authentication this job's connection needs (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot verify the admitted access snapshot, community adapter or final request cost, or carry the connection's token. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #800: a runner that predates them reads no PI_EXCLUDE_EXTENSIONS and no PI_EXCLUDE_EXTENSION_TOOLS, so the overlay extension loads, the tool
	// stays, and the job records a clean exit. A permission quietly not enforced, as the `excludeTools` row says. A package the worker left out of
	// PI_PACKAGES stays out on any image, but the worker cannot know a name is only that, so either field arms this.
	// `run.excludeTools` beside a role map arms it too. That runner reads PI_EXCLUDE_TOOLS for its own session, so the `excludeTools` row above passes, and then
	// starts a role child on pi's CLI with no `--exclude-tools`, so the child keeps what the trigger removed and the job reads clean. `job.modelRoles` is what says
	// a child can start: `resolveModelRoles` set it at this pickup, a queued one never survives that, and with no map there is no `subagent` tool. An image with no
	// role machinery at all never reaches this for that reason: the `modelRoles` row stands above and answers first, in its own words. A list of only a server's
	// names arms it as well, though a child connects no server: the row's words hold of it, the fix is the same rebuild, and this module holds no table of those names.
	// One sentence for all of these. REJECTED: naming the keys and the role child, which said "would start a role child" of a job with no role map on an image with no role machinery.
	Object.freeze({ token: "loadExclusions", needed: (job) => job?.excludeExtensions !== undefined || job?.excludeExtensionTools !== undefined || (job?.excludeTools !== undefined && job?.modelRoles !== undefined), result: "loadExclusionsUnsupported", reason: "job-image-load-exclusions-unsupported", event: "refused_image_load_exclusions_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare support for this job's exclusions (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would not honour them. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #796: an image too old to report whether a canary's candidate loaded could only ever read "not reported", on a paid run.
	Object.freeze({ token: "packageCanary", needed: (job) => job?.packageCanary !== undefined, result: "packageCanaryUnsupported", reason: "job-image-package-canary-unsupported", event: "refused_image_package_canary_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare package canaries (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not report whether the candidate loaded. Rebuild the image from a version that has this feature. Not run.` }),
	// An old image would put its unconditional system rule above the opted-in user prompt.
	Object.freeze({ token: "mergePolicy", needed: (job) => job?.mayMerge === true, result: "mergePolicyUnsupported", reason: "job-image-merge-policy-unsupported", event: "refused_image_merge_policy_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare per-job merge permission (\`dev.pi-dispatch.capabilities\` ${declared}), so its system rules would contradict \`run.mayMerge\`. Rebuild the image from a version that has this feature. Not run.` }),
	Object.freeze({
		token: SECRET_FILES_CAPABILITY,
		needed: (job) => Object.keys(job?.secretFiles ?? {}).length > 0,
		result: "secretFilesUnsupported",
		reason: "job-image-secret-files-unsupported",
		event: "refused_image_secret_files_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare secret files (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot verify their owner, permissions and paths. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1008: a runner that predates the subscription allowance reads no PI_SUBSCRIPTION_ALLOWANCE_MICROS, so a job
	// whose trigger set run.maxSubscriptionUsd would run its subscription calls with no dollar limit at all and record a
	// clean exit. Needed whenever the job carries one, 0 included (`!== null`, the cap row's rule: 0 is a malformed
	// value's fail-closed reading, not none). Last in the table, so a job that also lacks an older feature is refused for
	// that one, as before.
	Object.freeze({
		token: "subscriptionAllowance",
		needed: (job) => job?.maxSubscriptionMicros !== null && job?.maxSubscriptionMicros !== undefined,
		result: "subscriptionAllowanceUnsupported",
		reason: "job-image-subscription-allowance-unsupported",
		event: "refused_image_subscription_allowance_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare the subscription allowance (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore the trigger's run.maxSubscriptionUsd and run this job's subscription calls with no dollar limit at all. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #946: a runner that predates it starts a subscription job's role child as a separate pi process, which holds the
	// access token but not the runner's admission, so the child's first call is refused and the whole job stops as
	// model-not-allowed, after the parent has spent. Needed by a job with a role map that holds a subscription (the
	// `subscriptionAuthRequired` the pickup already works out), on no other: an API-key job's children are pi processes on
	// every image. Last, so a job that also lacks an older feature is refused for that one, as before.
	Object.freeze({
		token: "subscriptionRoles",
		needed: (job, { subscriptionAuthRequired = false } = {}) => subscriptionAuthRequired === true && job?.modelRoles !== undefined,
		result: "subscriptionRolesUnsupported",
		reason: "job-image-subscription-roles-unsupported",
		event: "refused_image_subscription_roles_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare subscription role children (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would start this job's subagent as a separate pi process, which the subscription refuses, and the job would stop at the first child call. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #917: a fresh-mode question (`run.awaitInput` without `run.resume`). A runner that predates it refuses
	// PI_AWAIT_INPUT=fresh as a config error after the reservation, and one that cannot sign its exit line hands over a
	// question file the worker never trusts, so the job would run, ask, and publish nothing. `also` is the second token
	// the row needs: the question's digest is read off the SIGNED line only (`exitAuth`, EXIT_AUTH_CAPABILITY below).
	Object.freeze({
		token: "questions",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => job?.awaitInput === true && job?.resume !== true,
		result: "questionsUnsupported",
		reason: "job-image-questions-unsupported",
		event: "refused_image_questions_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare questions a fresh job answers, which take both \`questions\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner could not ask the question \`run.awaitInput\` arms without \`run.resume\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1108: a model pool check makes one call in a mode of its own (image/runner/src/model-pool-check.mjs). A runner
	// without it would read no check input and run an agent on an empty prompt, so an older image refuses the check
	// before anything is reserved or started.
	Object.freeze({ token: "modelPoolCheck", needed: (job) => Boolean(job?.modelPoolCheck), result: "modelPoolCheckUnsupported", reason: "job-image-model-pool-check-unsupported", event: "refused_image_model_pool_check_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare model pool checks (\`dev.pi-dispatch.capabilities\` ${declared}), so it cannot make one capped call without loading an agent. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #1136 (INT-RESIDENT-RUNTIME-CONTRACT): a resident's image, judged before its container starts and never for a
	// job (`job.resident` is the resident's entry, which only the supervisor hands over). A runner that predates resident
	// mode reads no PI_RESIDENT: it refuses a keyless resident's environment for its missing model, or runs the command
	// as a job's, under the job's limits and with no backstop past the segment's end, so a container whose worker died
	// would run on. `also`: `exitAuth`, since a segment settles per call only on a line signed with its container's own
	// key. `alsoFor`: a writer's `credentialRefresh`, since its token is renewed through the credential drop that only such
	// a runner reads, and its `secretFiles` when it is granted file secrets, since only such a runner verifies them before
	// anything loads (#919). The reason is the resident's own status code (`refused`, `image-capability`), not a job record's.
	// Issue #834: a merge grant's review needs a runner that arms merge_verdict from its /job input. An older one would run
	// the review with no way to record a verdict: a paid run whose only result is review-missing.
	Object.freeze({
		token: "mergeReview",
		needed: (job) => job?.purpose === "merge-review",
		result: "mergeReviewUnsupported",
		reason: "job-image-merge-review-unsupported",
		event: "refused_image_merge_review_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare merge review support (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner cannot record a review's verdict. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1358: a draft of a task runs in a mode of its own (image/runner/src/task-draft.mjs) that loads nothing of the
	// repository's and hands its draft back signed. An older runner would run an ordinary agent on the prompt.
	Object.freeze({
		token: "taskDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => Boolean(job?.taskDraft),
		result: "taskDraftUnsupported",
		reason: "job-image-task-draft-unsupported",
		event: "refused_image_task_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare drafts of a task, which take both \`taskDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not draft one read only and hand it back signed. Rebuild the image from a version that has this feature. Not run.`,
	}),
	Object.freeze({
		token: "resident",
		also: Object.freeze(["exitAuth"]),
		// Issue #1191: the fleet chat's entry needs the image that hosts its built-in command, `fleetChat`.
		// Issue #1218: a model side whose provider this host binds to a subscription (`subscribed`, the worker's own judgment
		// at the start) needs the runner that reads its lease, renews it and bounds its calls by the allowance. Issue #1397:
		// and `googleAiUltraAuth` when one of those providers (`subscriptionProviders`) is a Google AI Ultra plan.
		// Issue #1193: a starter's desk (`/desk <skill>`) needs the runner that hosts that built-in command, `desk`.
		// Issue #1266: an entry with `messages` needs the runner that offers the message tools, reads PI_RESIDENT_MESSAGES
		// and hands a desk its framed messages, `residentMessages`: an older one refuses the variable as a config error.
		// Issue #1263: an entry with `forgeRead` needs the runner that reads PI_RESIDENT_FORGE_READ, offers item_text and
		// lets a desk ask for items, `residentForgeRead`: an older one refuses the variable as a config error too.
		// Issue #1317: an entry with `proposeNotes` needs the runner that reads PI_RESIDENT_PROPOSE_NOTES and offers a resident
		// `note_propose`, `notePropose`, the token a job's switch asks for: both came in one release.
		// Each token once (`new Set`): a writer on a subscription asks `credentialRefresh` twice, and a Google AI Ultra plan
		// asks `subscriptionLease` and `credentialRefresh` again (issue #1397).
		alsoFor: (job) => [...new Set([...(typeof job?.resident?.command === "string" && job.resident.command.startsWith("/desk ") ? ["desk"] : []), ...(job?.resident?.messages ? ["residentMessages"] : []), ...(job?.resident?.forgeRead === true ? ["residentForgeRead"] : []), ...(job?.resident?.proposeNotes === true ? ["notePropose"] : []), ...(job?.resident?.forge ? ["credentialRefresh"] : []), ...(job?.resident?.forge && job.resident.secretFiles && Object.keys(job.resident.secretFiles).length > 0 ? ["secretFiles"] : []), ...(job?.resident?.console === true ? ["fleetChat"] : []), ...(job?.resident?.subscribed === true ? ["residentSubscription", "subscriptionLease", "credentialRefresh", ...subscriptionHeaderTokens(job.resident.subscriptionProviders)] : [])])],
		needed: (job) => job?.resident !== undefined,
		result: "residentUnsupported",
		reason: "image-capability",
		event: "refused_image_resident_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare resident support, which takes \`resident\` and \`exitAuth\`, \`credentialRefresh\` for a resident that holds a forge credential (with \`secretFiles\` for its file secrets), \`fleetChat\` for the Assistant, \`desk\` for a starter's desk, \`residentMessages\` for one that declares messages, \`residentForgeRead\` for one whose worker reads items for it, \`notePropose\` for one that may propose notes, and \`residentSubscription\` with \`subscriptionLease\` and \`credentialRefresh\` for one on a subscription (with \`googleAiUltraAuth\` on a Google AI Ultra plan) (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner could not run this resident without a model, end its segment by itself, or sign the line its segment is settled by. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #789: a workflow dispatcher's step needs the dispatcher_wait tool and the wait file's digest on the signed line,
	// with `watch` (its read-only investigation path) and `exitAuth` (the signed line that proves its wait), #1226's read.
	// Issue #1268: `dispatcherStarts` for a workflow that may start or propose something, since an earlier runner refuses the file that
	// says so (`/job/workflow.json` version 2) after its container started.
	Object.freeze({ token: "dispatcherWorkflow", also: Object.freeze(["watch", "exitAuth"]), alsoFor: (job) => (job.workflowStep.workflowFile?.version === 2 ? ["dispatcherStarts"] : []), needed: (job) => Boolean(job?.workflowStep), result: "dispatcherWorkflowUnsupported", reason: "job-image-dispatcher-workflow-unsupported", event: "refused_image_dispatcher_workflow_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare workflow dispatcher steps (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner cannot say when the workflow waits. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #1409: a trigger's `run.thinkingLevel`, which reaches the runner as PI_RUN_THINKING_LEVEL. A runner from before it
	// reads no such variable and runs the job at pi's default, `medium`, on a record that reads as the trigger's. Refused
	// here, before spend, so the image is rebuilt rather than the level silently lost. REJECTED: sending a trigger's level
	// as PI_THINKING_LEVEL, which an image with `fork` already reads, because that runner refuses any model the level does
	// not fit, after its container started, which is a fork's rule and exactly what a fallback list must not meet. A fork's
	// own level is the `fork` row's, so this row asks nothing of a fork.
	Object.freeze({ token: "runThinkingLevel", needed: (job) => job?.thinkingLevel !== undefined && job?.fork === undefined, result: "runThinkingLevelUnsupported", reason: "job-image-run-thinking-level-unsupported", event: "refused_image_run_thinking_level_unsupported", comment: (image, declared) => `Refused: the job image "${image}" does not declare support for a trigger's thinking level (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would run the job at pi's default level instead of \`run.thinkingLevel\`. Rebuild the image from a version that has this feature. Not run.` }),
	// Issue #1240: a council's votes, a mode of its own (image/runner/src/council.mjs). An older runner reads no council input
	// and would run an agent on an empty prompt with the members' models and the council's cap. `also`: `exitAuth`, since the
	// worker trusts the votes only off the digest on a signed line; and `councilLooks` (issue #1241), since a runner from
	// before the members are first asked what a request is refuses the input as a whole, after its container started. And for a
	// set of questions (issue #1566) `councilSets`, since an earlier runner knows one request with its choices and refuses the set the same way.
	Object.freeze({
		token: "council",
		also: Object.freeze(["exitAuth", "councilLooks"]),
		alsoFor: (job) => (job.council.set === true ? ["councilSets"] : []),
		needed: (job) => Boolean(job?.council),
		result: "councilUnsupported",
		reason: "job-image-council-unsupported",
		event: "refused_image_council_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare councils, which take \`council\`, \`councilLooks\` and \`exitAuth\`, with \`councilSets\` for a set of questions (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner could not ask a council's members for their votes. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1264: a server this job's host is signed in to. The fact is the host's, read from its mcp.json (`jobTakesMcpToken`), since
	// the job names a server and not how it signs in. A runner from before it refuses the token's variable as its own, inside a started
	// container. `also`: the token is renewed while the job runs, through the drop, on a job whose clock the activity watch keeps.
	Object.freeze({
		token: "mcpSignIn",
		also: Object.freeze(["credentialRefresh", "idleWatch"]),
		needed: (_job, { mcpSignIn = false } = {}) => mcpSignIn === true,
		result: "mcpSignInUnsupported",
		reason: "job-image-mcp-sign-in-unsupported",
		event: "refused_image_mcp_sign_in_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare MCP servers a host signs in to (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner could not use the access token this job would be handed, or the one that replaces it. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1317: a runner that predates run.proposeNotes reads no PI_PROPOSE_NOTES, so no job of the trigger ever proposes a note,
	// on runs that read as though there was nothing to propose. Refused for the awaitInput row's reason.
	Object.freeze({
		token: "notePropose",
		needed: (job) => job?.proposeNotes === true,
		result: "notesUnsupported",
		reason: "job-image-notes-unsupported",
		event: "refused_image_notes_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for proposing notes (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.proposeNotes\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1328: a runner that predates run.proposeViews offers no view_propose, so the trigger's jobs would propose nothing on a
	// run that reads as fine. Refused for `reportProgress`' reason, before anything is spent.
	Object.freeze({
		token: "viewPropose",
		needed: (job) => job?.proposeViews === true,
		result: "viewProposeUnsupported",
		reason: "job-image-view-propose-unsupported",
		event: "refused_image_view_propose_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for proposing a project's view (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would ignore \`run.proposeViews\`. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1581: a runner that predates it offers no `main_verdict`, so a test of main would run, cost money and say nothing.
	Object.freeze({
		token: "mainVerdict",
		needed: (job) => job?.mainCheck !== undefined,
		result: "mainVerdictUnsupported",
		reason: "job-image-main-check-unsupported",
		event: "refused_image_main_check_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare support for a test of main (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner could not say whether the test passed. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1314: a drafted fix, in a mode of its own (image/runner/src/fix-draft.mjs), for `taskDraft`'s reason: an older runner would
	// run an ordinary agent on an empty prompt.
	Object.freeze({
		token: "fixDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => Boolean(job?.fixDraft),
		result: "fixDraftUnsupported",
		reason: "job-image-fix-draft-unsupported",
		event: "refused_image_fix_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare drafted fixes, which take both \`fixDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not draft one and hand it back signed. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1668: a draft's job that proposes a project's parts, which it reads from an input an older runner does not know: that one would run
	// an ordinary agent on an empty prompt.
	Object.freeze({
		token: "partsDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => job?.taskDraft?.parts === true,
		result: "partsDraftUnsupported",
		reason: "job-image-parts-draft-unsupported",
		event: "refused_image_parts_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare proposing a project's parts, which takes both \`partsDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not propose any and hand them back signed. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1674: and one that looks at the goals, which it reads from an input an older runner does not know: that one would run
	// an ordinary agent on an empty prompt.
	Object.freeze({
		token: "goalsDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => job?.taskDraft?.goals === true,
		result: "goalsDraftUnsupported",
		reason: "job-image-goals-draft-unsupported",
		event: "refused_image_goals_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare looking at the goals, which takes both \`goalsDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not look at them and hand back signed what it would change. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1707: and one that drafts the tasks of a goal, for the same reason.
	Object.freeze({
		token: "planDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => job?.taskDraft?.plan === true,
		result: "planDraftUnsupported",
		reason: "job-image-plan-draft-unsupported",
		event: "refused_image_plan_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare drafting a goal's tasks, which takes both \`planDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not draft them and hand them back signed. Rebuild the image from a version that has this feature. Not run.`,
	}),	// Issue #1743: and one that writes a To do's steps anew, for the same reason.
	Object.freeze({
		token: "stepsDraft",
		also: Object.freeze(["exitAuth"]),
		needed: (job) => job?.taskDraft?.steps === true,
		result: "stepsDraftUnsupported",
		reason: "job-image-steps-draft-unsupported",
		event: "refused_image_steps_draft_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare writing a request's steps anew, which takes both \`stepsDraft\` and \`exitAuth\` (\`dev.pi-dispatch.capabilities\` ${declared}), so it could not write them and hand them back signed. Rebuild the image from a version that has this feature. Not run.`,
	}),
	// Issue #1840: a job that asks a model with no pi session, on a login. A subscription admits a call only once its guard is sealed, and an older runner seals it
	// at a session's start alone: each such call was refused as `model-not-allowed` inside a started container, whatever the provider. On a login that signs in with a
	// reviewed package (Claude's) a watch rule's agent and an answer draft need it too, whose loader takes no staged package on an older runner. A job that withholds the
	// staged packages and loads the ordinary way needs nothing: that one package is in its PI_PACKAGES, which every runner loads. Last, so an older feature is named first.
	Object.freeze({
		token: LOGIN_ALONE_CAPABILITY,
		needed: (job, { subscriptionAuthRequired = false, subscriptionProviders = [] } = {}) => subscriptionAuthRequired === true && (asksWithNoSession(job) || (Boolean(job?.watch || job?.answerDraft) && subscriptionProviders.some((provider) => !subscriptionRoute(provider).native))),
		result: "loginAloneUnsupported",
		reason: "job-image-login-alone-unsupported",
		event: "refused_image_login_alone_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare small jobs on a subscription (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would refuse this job's one call to the login it runs on. Rebuild the image from a version that has this feature. Not run.`,
	}),

	// Issue #1848: a runner that predates it runs whichever extension registered the name, a repository's own too, and a roadmap is
	// written by the deployment's command alone.
	Object.freeze({
		token: "commandSource",
		needed: (job) => job?.command !== undefined && job?.roadmap !== undefined,
		result: "commandSourceUnsupported",
		reason: "job-image-command-source-unsupported",
		event: "refused_image_command_source_unsupported",
		comment: (image, declared) => `Refused: the job image "${image}" does not declare command sources (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would not check that the command writing this roadmap is the deployment's own. Rebuild the image from a version that has this feature. Not run.`,
	}),
]);

/**
 * The CAPABILITY_GATES rows this job needs of the image it runs on, in the table's order, each with every token it needs
 * (`token`, `also`, `alsoFor`). `facts` are what a row's `needed` reads beside the job: the venue's `copies` and
 * `brokered`, and the host's `subscriptionAuthRequired` and `mcpSignIn`. ONE rule (issue #1155) for this module's preflight and the
 * console's model role edit preview, which asks it of each job in line under the role map as it stands and as proposed,
 * against the tokens a host publishes for its image (`imageCaps`, host-registry.mjs).
 */
export function imageCapabilityNeeds(job, facts = {}) {
	return CAPABILITY_GATES.filter((gate) => gate.needed(job, facts)).map((gate) => ({ gate, tokens: [gate.token, ...(gate.also ?? []), ...(gate.alsoFor?.(job, facts) ?? [])] }));
}

/**
 * The capability tokens a preflight answer read off the image (issue #1155): a pass's `capabilities`, and a capability
 * gate's refusal's `declared`, which is the same label. Null for any other answer: a missing image, docker not answering,
 * and a forge refusal, whose `declared` is the forges label.
 */
export function declaredCapabilities(answer) {
	if (answer?.ok === true) return Array.isArray(answer.capabilities) ? answer.capabilities : null;
	return Array.isArray(answer?.declared) && CAPABILITY_GATES.some((gate) => Object.hasOwn(answer, gate.result)) ? answer.declared : null;
}

/**
 * Every token `imageCapabilityNeeds` names for `job` that an image declaring `capabilities` (null: nothing) lacks, in the
 * table's order, each once: what a refusal's log line names, so an operator reads which capability to build in.
 */
export function missingCapabilities(job, capabilities, facts = {}) {
	const declared = capabilities ?? [];
	return [...new Set(imageCapabilityNeeds(job, facts).flatMap(({ tokens }) => tokens).filter((token) => !declared.includes(token)))];
}

/** The first row `imageCapabilityNeeds` names that an image declaring `capabilities` (null: nothing) lacks a token of, or null. */
export function lackingCapability(job, capabilities, facts = {}) {
	const declared = capabilities ?? [];
	return imageCapabilityNeeds(job, facts).find(({ tokens }) => !tokens.every((token) => declared.includes(token)))?.gate ?? null;
}

/**
 * The capability an image declares when its runner signs its exit line with a per-job key read from stdin, and runs
 * under an exec-only node its job's tools cannot read (issue #545). NOT a gate: no job is refused for lacking it. The
 * processor hands a key only to an image that declares it, and reads only a signed exit line from such an image; an
 * image without it runs and is read exactly as before, under the #542 trust rule alone.
 */
export const EXIT_AUTH_CAPABILITY = "exitAuth";

/**
 * The capability an image declares when its runner mirrors the session file over stderr as records signed with the exit
 * key, on PI_TRANSCRIPT=stderr (issue #686, image/runner/src/transcript-mirror.mjs). NOT a gate, like `exitAuth`: no job
 * is refused for lacking it. On a venue that copies the job's files (`openshell`) it is what the live transcript, run
 * progress and the status comment come from; an image without it runs there without them (`live_transcript_skipped`,
 * reason `no-capability`). A binding venue never reads it.
 */
export const TRANSCRIPT_STDERR_CAPABILITY = "transcriptStderr";

/**
 * The capability an image declares when its runner reads steer messages as MAC'd frames on stdin, on
 * PI_EXIT_AUTH=stdin-frames (issue #686, image/runner/src/steer-frames.mjs): the key as frame 1, read before pi loads,
 * the stream moved off fd 0 so a tool child inherits /dev/null. NOT a gate, like `transcriptStderr`: `steer` stays the
 * gate a `run.steer` job needs. On a venue that copies the job's files (`openshell`) it is what steering comes over; an
 * image without it runs there unsteered (`steerSkipped: "venue-copies"`, as before it existed). A binding venue never
 * reads it: it keeps the read-only `/inbox` mount, which the agent cannot withdraw a message from.
 */
export const STEER_STDIN_CAPABILITY = "steerStdin";

/**
 * The capability an image declares when its runner reads PI_BUNDLE_ENV=1: a project secret bundle's plain variables
 * from `bundle-env.json` in the job directory into its own environment (issue #704 part 3, image/runner/src/
 * bundle-env.mjs). A gate on the OpenShell venues only, judged by their bundle gate rather than a CAPABILITY_GATES row
 * (the need is known only once the bundle is read, which is after those rows run): a job there that would carry plain
 * bundle variables on an image without it is refused before spend (`openshell-bundle-image-too-old`), since an older
 * runner would ignore the file and the job would run without them. Every other venue hands the values as env and never
 * reads it.
 */
export const BUNDLE_ENV_FILE_CAPABILITY = "bundleEnvFile";

/**
 * The capability an image declares when its runner reads PI_JOB_IDLE_MS and PI_JOB_STALL_MS, stops an idle or stalled
 * job itself and writes its activity counters (issue #888, image/runner/src/activity.mjs). NOT a gate: no job is refused
 * for lacking it. A job on an image without it keeps the 30-minute wall clock, and its record says so
 * (`limits.basis: "wall-clock"`, `limits.why: "image"`).
 */
export const IDLE_WATCH_CAPABILITY = "idleWatch";

/**
 * The capability an image declares when its runner reads PI_CREDENTIAL_REFRESH and applies the credentials the worker
 * renews for a running job from the read-only drop (issue #888 part 3, image/runner/src/credential-refresh.mjs). NOT a
 * gate: a job holding an expiring credential on an image without it keeps the 30-minute wall clock (`limits.why`).
 */
export const CREDENTIAL_REFRESH_CAPABILITY = "credentialRefresh";
/**
 * Issue #1311: the runner sends a job's model calls to its host's relay, with the job's own token (image/runner/src/model-relay.mjs). A
 * gate, by the processor beside the relay's own question: only a job whose key the relay keeps needs it.
 */
export const MODEL_RELAY_CAPABILITY = "modelRelay";
/** What the refusal posts where the image has no `modelRelay`. */
export const modelRelayImageComment = (image, declared) => `Refused: the job image "${image}" does not declare the model relay (\`dev.pi-dispatch.capabilities\` ${declared}), so its runner would send this job's token to the provider, which knows nothing of it. Rebuild the image from a version that has this feature. Not run.`;
/** Issue #1264: the runner sends an MCP server's access token per request, and takes a renewed one from the drop. A gate, by its row. */
export const MCP_SIGN_IN_CAPABILITY = "mcpSignIn";
/**
 * The capability an image declares when its runner can wait inside `await_human_input` for an answer the worker drops into a read-only
 * folder, and go on from a conversation that slept in such a call (issue #1567, image/runner/src/question-wait.mjs). NOT a gate: a
 * question on an image without it ends its run as it always did, and the page says why.
 */
export const QUESTION_PAUSE_CAPABILITY = "questionPause";
/**
 * The capability an image declares when its runner takes a project's folder task in place of a forge in PI_REQUEST_FIELDS (issue #1474), and tells the
 * agent of its page and its next copy. NOT a gate: on an image without it the task is not offered the tool, and pi writes down what it needs to
 * know, as it did before.
 */
export const FOLDER_QUESTIONS_CAPABILITY = "folderQuestions";
/**
 * The capability an image declares when its runner reads PI_MAIN_PARTS and its `main_verdict` takes a word for each part of the project (issue
 * #1668). NOT a gate: on an image without it a test of main says what it always said, and the project's page says why no part was tested.
 */
export const MAIN_PARTS_CAPABILITY = "mainParts";
/** The runner accepts renewable subscription leases with a one-minute expiry floor (#895). */
export const SUBSCRIPTION_LEASE_CAPABILITY = "subscriptionLease";

/**
 * Issue #1397: the capability an image declares when its runner carries a subscription whose token is an `oauth` stand-in
 * in pi's store and the `Authorization` bearer of each request (subscription-routes.mjs `store`, `inject`: the Google AI
 * Ultra plan; image/runner/src/subscription-credentials.mjs). A gate, through `subscriptionHeaderTokens`.
 */
export const GOOGLE_AI_ULTRA_AUTH_CAPABILITY = "googleAiUltraAuth";

/**
 * The tokens a subscription on any of `providers` needs beyond `subscriptionAuth` (issue #1397): for a route whose token
 * is an `oauth` stand-in or an `Authorization` bearer, `googleAiUltraAuth`, and `subscriptionLease` with
 * `credentialRefresh`, since its access token lives an hour and a job past that needs the renewed one the drop brings.
 * Nothing for every other route, so a ChatGPT or Claude job asks what it asked before. A provider with no route adds none.
 */
export function subscriptionHeaderTokens(providers) {
	const header = (Array.isArray(providers) ? providers : []).some((provider) => SUBSCRIPTION_ROUTE_PROVIDERS.includes(provider) && (subscriptionRoute(provider).store === "oauth" || subscriptionRoute(provider).inject === "authorization"));
	return header ? [GOOGLE_AI_ULTRA_AUTH_CAPABILITY, SUBSCRIPTION_LEASE_CAPABILITY, CREDENTIAL_REFRESH_CAPABILITY] : [];
}

/**
 * The capability an image declares when its runner reads `responseId: true` in a question grouping or answer draft input
 * and writes each classify answer's provider id beside its result (issue #1097, the #1094 leftover). NOT a gate: the
 * worker asks for the ids only on an image that declares it, so an older runner, which refuses the input key, never
 * meets it, and an older worker, whose readers take the output's exact keys, never asks.
 */
export const DECISION_RESPONSE_ID_CAPABILITY = "decisionResponseId";

/**
 * The capability an image declares when its runner reads the job input progress-steps.json and then takes a declared step's
 * id in place of a phase (issue #1355, `DES-SKILL-STEPS`). NOT a gate, unlike `reportProgress`: declared steps are labels,
 * so a job is never refused for them. An older runner refuses the `step` argument, so on an image without this the worker
 * writes no such file, the run reports phases as before, and the log line, the record and the run page say so
 * (`skill_steps_not_reported`, reason `image`).
 */
export const PROGRESS_STEPS_CAPABILITY = "progressSteps";

/**
 * Exported so the test cannot drift from the format string above. `|` because an image id is
 * `sha256:<hex>` and a version is a version, so neither can contain one -- and because a literal control
 * character in source is the kind of thing that survives a copy/paste and then does not.
 */
export const FIELD_SEP = "|";
const PI_VERSION_LABEL = "dev.pi-dispatch.pi-version";
const PI_VERSION_TEMPLATE = `{{index .Config.Labels "${PI_VERSION_LABEL}"}}`;
export const FORGES_LABEL = "dev.pi-dispatch.forges";
const FORGES_TEMPLATE = `{{index .Config.Labels "${FORGES_LABEL}"}}`;
export const CAPABILITIES_LABEL = "dev.pi-dispatch.capabilities";
const CAPABILITIES_TEMPLATE = `{{index .Config.Labels "${CAPABILITIES_LABEL}"}}`;
/** Issue #1193: the image's registry digests, as JSON, the probe's fifth field. */
const REPO_DIGESTS_TEMPLATE = "{{json .RepoDigests}}";

/**
 * The image's declared pi version, forge list and capability list, each `null` when it declares none.
 *
 * `null` is the SAFE answer and is treated as "never resume" downstream, not as "assume it matches". An
 * operator-built image (OQ-012) that omits the label therefore runs every job cold rather than resuming
 * into a pi whose tool schemas may have moved -- the conformance checklist in
 * INT-CONTAINER-RUNTIME-CONTRACT gains this item, and like every other item on it, the failure it
 * prevents is a silent one.
 *
 * Go's text/template renders a missing map key as the literal "<no value>", which is why that string is
 * not a version rather than being compared as one.
 */
function parseLabels(stdout) {
	// A SPLIT, not two indexOf calls: the format string now has four fields, and the image id (which is
	// `sha256:<hex>`) is the first. Neither a version nor a comma-separated list can contain `|`, so the
	// split is unambiguous. A short line -- an older docker, a truncated pipe -- yields nulls, which is
	// the safe answer on every field. On `capabilities` "safe" means the caller refuses a replica job,
	// which is the same direction a genuinely unlabelled image goes.
	const parts = String(stdout ?? "").trim().split(FIELD_SEP);
	// Field 0 is `{{.Id}}`, the image's own digest. It has been fetched on every job since this format
	// string had four fields and was thrown away until issue #57, which needs it to answer "are these two
	// hosts running the same image?" -- a question `OQ-012` records as unanswerable and which turns out to
	// cost nothing to answer, because the inspect that would have asked it already runs.
	const imageDigest = normalizeImageId(label(parts[0]));
	const piVersion = label(parts[1]);
	// A label that is present but parses to nothing usable is treated as ABSENT rather than as an empty
	// list -- on `forges` the latter would refuse every job on an image whose label was merely malformed.
	// Field 4 (issue #1193) is the image's registry digests, `repo@sha256:<hex>` as the runtime can run it by: what a
	// resident's entry pins, which the console fills in for a person so setup never asks for a digest. Absent on an
	// older runtime's line, or malformed, is none.
	return [piVersion, list(parts[2]), list(parts[3]), imageDigest, repoDigestsOf(parts[4])];
}

/** The registry digests of `{{json .RepoDigests}}`: at most 4 `repo@sha256:<64 hex>`, any other value dropped. */
export function repoDigestsOf(raw) {
	if (typeof raw !== "string" || raw.trim() === "") return [];
	let list;
	try {
		list = JSON.parse(raw.trim());
	} catch {
		return [];
	}
	if (!Array.isArray(list)) return [];
	return [...new Set(list.filter((d) => typeof d === "string" && /^[a-z0-9][a-z0-9._/:-]{0,255}@sha256:[0-9a-f]{64}$/.test(d)))].slice(0, 4);
}

/**
 * One spelling of an image id across runtimes (issue #354): Podman's `{{.Id}}` is the bare 64-hex digest where docker's
 * carries `sha256:` (both measured). The id is published to the fleet registry and compared host against host by
 * `doctor`, so without this a podman host and a docker host running one image would disagree on every read. ONLY the
 * exact bare form gains the prefix; anything else passes through untouched, so a string this rule does not recognise is
 * never made to look like a digest it is not.
 */
export function normalizeImageId(id) {
	return typeof id === "string" && /^[0-9a-f]{64}$/.test(id) ? `sha256:${id}` : id;
}

/** One comma-separated label value as a non-empty array, or `null` when it declares nothing usable. */
function list(raw) {
	const value = label(raw);
	if (value === null) return null;
	const items = value.split(",").map((s) => s.trim()).filter((s) => s !== "");
	return items.length > 0 ? items : null;
}

/** One label value, or `null`. Go's text/template renders a missing map key as the literal "<no value>". */
function label(raw) {
	const value = String(raw ?? "").trim();
	return value === "" || value === "<no value>" ? null : value;
}

/**
 * A spawned docker command's `{ code, stdout }`; `code` is `null` when it could not be launched at all.
 * `null !== 0` falls through to the same branch a non-zero exit does, which is what we want: no docker
 * binary is no answer. Same shape as doctor.mjs's own runCmd -- the two probes here are literally the two
 * doctor already runs, so doctor and the worker agree on what "present" means.
 *
 * `capture` is opt-in so the `docker info` disambiguation keeps its `stdio: "ignore"`: it exists only to
 * answer "did the daemon reply", and piping output we would not read is how a probe becomes a place a
 * large payload can arrive.
 */
function runDocker(bin, spawnFn, args, capture = false) {
	return new Promise((resolve) => {
		let child;
		try {
			child = spawnFn(bin, args, { stdio: capture ? ["ignore", "pipe", "ignore"] : "ignore" });
		} catch {
			resolve({ code: null, stdout: "" });
			return;
		}
		let stdout = "";
		if (capture && child.stdout) {
			child.stdout.setEncoding?.("utf8");
			// Bounded: a --format string we control produces one short line, and a runaway pipe on a money
			// gate should not become the worker's memory problem.
			child.stdout.on("data", (chunk) => {
				if (stdout.length < 4096) stdout += chunk;
			});
		}
		child.on("error", () => resolve({ code: null, stdout: "" })); // ENOENT etc. -- docker is not on PATH
		child.on("close", (code) => resolve({ code, stdout }));
	});
}
