import * as nodeFs from "node:fs";
import { join } from "node:path";
import { readFlowGate as realReadFlowGate } from "./flow-gate.mjs";
import { chainedJobId } from "./job-id.mjs";
import { isNoLimit } from "./no-limit.mjs";
import { askedLogins } from "./login-choice.mjs";
import { askedOnlyLogins } from "./login-limits.mjs";
import { enqueueLocalJob } from "./queue.mjs";
import { withoutMcpExclusions } from "./triggers.mjs";

/**
 * The outbox chain collector: the host-side reader of a completed LOCAL parent's `/outbox`, the
 * container's ONLY signal channel back to the worker (INT-OUTBOX-CONTRACT, DES-JOB-OUTBOX-CHAINING).
 * The worker is the only enqueuer; the container never learns the queue exists. Every field in a
 * `request-<n>.json` is agent-authored and untrusted, so each is allowlist-validated host-side before
 * a child is enqueued, the child folder is FORCED to the parent's own folder (the outbox `folder`
 * field is ignored -- same-folder-only), and depth is HOST-computed, never read from the outbox.
 *
 * Fault isolation is the whole contract. The parent has already COMPLETED its own result before this
 * runs; a throw here would flip a completed parent to failed/retryable and pay TWICE for one answer
 * (CONST-RETRY-INFRA-ONLY). Therefore the entire body is wrapped in one try/catch and `collectChain`
 * NEVER throws: any internal error is logged and the running `{ enqueued, refused }` counts are
 * returned. This is a PRODUCER-only path -- no budget reserve, no container -- and the enqueued
 * children pass `reserveBudget` consumer-side like any local job (CONST-BUDGET-BEFORE-TOKENS).
 *
 * Logs are PII-free by construction: every line carries `{ jobId, reason, index }` only, never the
 * agent-authored `task`/`flow` content or file bytes (`no-pii-in-logs`). The `task` text is DATA that
 * reaches the child's prompt.md but never a log line or the run-history record.
 */

// The skill-name charset: lowercase kebab/underscore, 1-64 chars, no dots (so no "..") and no
// slashes. Mirrors flow-gate.mjs / materialize.mjs SKILL_NAME_RE -- keep in sync. Rejecting a bad
// `flow` here, BEFORE the gate, is the traversal choke point: an untrusted name never reaches git.
const SKILL_NAME_RE = /^[a-z0-9](?:[a-z0-9_-]{0,62}[a-z0-9])?$/;

// One request file: `request-<n>.json`. The captured `<n>` orders the files numerically so the count
// cap deterministically keeps the lowest-numbered requests.
const REQUEST_RE = /^request-(\d+)\.json$/;

// Per-file size cap (4 KiB), enforced BEFORE any read so a hostile file cannot inflate parse cost.
const MAX_REQUEST_BYTES = 4096;

export function makeCollectChain({ queue, enqueue = enqueueLocalJob, readFlowGate = realReadFlowGate, config, fs = nodeFs, log = () => {} }) {
	return async function collectChain({ job, prepared, parentThinkingLevel, parentAgent, parentLogins, parentOnlyLogins }) {
		let enqueued = 0;
		let refused = 0;
		const refuse = (reason, index) => {
			refused++;
			log(reason, { jobId: job?.id, reason, index });
		};

		try {
			// Belt-and-suspenders: a github parent has no /outbox mount at all (the request channel does not
			// exist for it), but guard here too so a stray dir cannot chain off an untrusted issue author.
			if (job?.data?.kind !== "local") return { enqueued: 0, refused: 0 };
			// A collector signature is not a human's permission to start a write-capable child.
			if (job.data.watch) { refuse("watch-human-required", 0); return { enqueued, refused }; }

			const outboxDir = join(prepared.jobDir, "outbox");
			let names;
			try {
				names = fs.readdirSync(outboxDir);
			} catch {
				return { enqueued: 0, refused: 0 }; // no outbox dir is the normal no-request case
			}

			const requests = names
				.map((name) => {
					const m = REQUEST_RE.exec(name);
					return m ? { name, n: Number(m[1]) } : null;
				})
				.filter((r) => r !== null)
				.sort((a, b) => a.n - b.n);

			// Depth is host-computed from the parent's own chainDepth, NEVER read from the outbox. A
			// chainDepthMax of 0 is the kill-switch: childDepth is always >= 1, so every request refuses.
			const childDepth = (job.data.chainDepth ?? 0) + 1;

			for (let i = 0; i < requests.length; i++) {
				// Count cap first: only the lowest-numbered `chainMaxPerJob` files are ever read, so parse
				// cost is bounded before any file is opened.
				if (i >= config.chainMaxPerJob) {
					refuse("chain-count-cap", i);
					continue;
				}

				const filePath = join(outboxDir, requests[i].name);

				// Size cap before reading/parsing.
				let size;
				try {
					size = fs.statSync(filePath).size;
				} catch {
					refuse("chain-not-regular-file", i);
					continue;
				}
				if (size > MAX_REQUEST_BYTES) {
					refuse("chain-oversize", i);
					continue;
				}

				// Regular-file-only: lstat (NOT stat) so a symlink is rejected on its own inode, not followed.
				let isFile;
				try {
					isFile = fs.lstatSync(filePath).isFile();
				} catch {
					refuse("chain-not-regular-file", i);
					continue;
				}
				if (!isFile) {
					refuse("chain-not-regular-file", i);
					continue;
				}

				// Read + JSON parse + object-root check.
				let req;
				try {
					req = JSON.parse(fs.readFileSync(filePath, "utf8"));
				} catch {
					refuse("chain-parse-error", i);
					continue;
				}
				if (typeof req !== "object" || req === null || Array.isArray(req)) {
					refuse("chain-parse-error", i);
					continue;
				}

				// Commands are NEVER AI-reachable (issue #189): a request naming one refuses outright,
				// with no opt-in to widen. The flow gate below reads a COMMITTED artifact -- the target
				// repo's SKILL.md frontmatter at the pinned sha, merge-gated and reviewable -- but a
				// command is an operator-staged pi extension with no committed artifact a gate could
				// read, so there is nothing to gate ON and fail-closed is the only honest answer. First
				// in the semantic ladder, before the charset check: which field the request used is
				// decided before any opinion about its spelling. A completed command job's OWN /outbox
				// may still chain INTO flows through the unchanged gate below; nothing chains into a
				// command.
				if (req.command !== undefined) {
					refuse("chain-command-refused", i);
					continue;
				}

				// Explicit property reads ONLY -- `req` is never spread into job data.
				const flow = req.flow;
				const task = req.task;

				// Flow-name charset, BEFORE the gate: a bad name never reaches git.
				if (typeof flow !== "string" || !SKILL_NAME_RE.test(flow)) {
					refuse("chain-bad-flow-name", i);
					continue;
				}

				// Host-computed depth cap.
				if (childDepth > config.chainDepthMax) {
					refuse("chain-depth-cap", i);
					continue;
				}

				// ai-trigger gate at the parent's pre-agent SHA: only an exact `allow` passes.
				const { gate, altered } = await readFlowGate({ folder: prepared.workspace, flow, sha: prepared.sha });
				if (gate !== "allow") {
					refuse(altered === true ? "chain-repository-altered" : "chain-gate-deny", i);
					continue;
				}

				// Enqueue an ordinary local job on the parent's OWN folder (folder is forced, not read from
				// the outbox). The child id is retry-idempotent so a retried parent dedups instead of fanning out.
				// The folder AS THE PARENT NAMED IT (issue #504 part B), never `prepared.workspace`, which is now the folder
				// resolved at prepare: the named spelling is what matched the parent's scoped-limits row, its project member and
				// its folder mutex, and the child's own prepare resolves and judges it again.
				await enqueue(queue, {
					folder: job.data?.folder ?? prepared.workspace,
					flow,
					task,
					// The child runs the parent's OWN folder, so it needs the parent's toolchain by definition: a
					// fallback IMAGE gives a child that cannot find its tools, writes a plausible report and exits 0,
					// which is the queue-reports-success failure class arriving by the back door. Read off `job.data`
					// -- the parent's own validated job data -- and NEVER off `req`: the agent cannot choose its
					// child's image any more than it can choose its folder or depth (INT-OUTBOX-CONTRACT's
					// explicit-property-reads rule). Undefined stays undefined, so a parent with no image chains a
					// child whose data is byte-identical to today's.
					image: job.data?.image,
					// Issue #502: provider, model and the allowed-model list are INHERITED, and they used not to be.
					// The old reason was "a fallback provider still runs the flow", true while a model was only a
					// preference. Once a trigger can name the models its jobs may call, a child on the deployment
					// default is a child outside the parent's policy: a cheap-model triage trigger would chain a
					// child on the dearest model, and a listed parent would chain an unlisted child. Off `job.data`
					// (the parent's own trigger fields, before the overlay and env fill), never off `req`, so the
					// agent can neither pick its child's model nor drop the list by omitting a key. A parent whose
					// trigger named none chains a child that resolves the default at its own start, as before, and
					// a parent on the deployment's PI_ALLOWED_MODELS chains a child the same env list governs.
					provider: job.data?.provider,
					model: job.data?.model,
					models: job.data?.models,
					fallbackModels: job.data?.fallbackModels,
					...(job.data?.modelSelection !== undefined && { modelSelection: job.data.modelSelection }),
					...(job.data?.auxiliaryModels !== undefined && { auxiliaryModels: job.data.auxiliaryModels }),
					// Issue #501's per-job dollar cap, by the same narrowing rule: a child that dropped it would run
					// uncapped. Passed through whenever the parent's data carries it; absent stays absent. The lifted cap too
					// (issue #1456): it is the parent's grant to its pool, which the child draws from, and the deployment's cap still holds.
					maxCostUsd: job.data?.maxCostUsd,
					// Issue #1456: the parent's own turn limit, by the same rule, where it is a number: a trigger of 5 turns chained a
					// child of the deployment's, and with the deployment's lifted, one with no limit. Never the word: a person said it
					// of the trigger's run, and this task is an agent's. A child of a lifted parent carries none, and takes the
					// deployment's number, or 30 where that is lifted too (`turnLimitOf`).
					maxTurns: isNoLimit(job.data?.maxTurns) ? undefined : job.data?.maxTurns,
					// Issue #1008: the parent's list-price allowance for subscription calls, by the same rule: a child that
					// dropped it would run its subscription calls with no dollar limit. Absent stays absent.
					maxSubscriptionUsd: job.data?.maxSubscriptionUsd,
					// Issue #888: the parent's limits, by the same narrowing rule: a child that dropped a ceiling would run longer
					// than its trigger allows. Absent stays absent.
					idleTimeoutMinutes: job.data?.idleTimeoutMinutes,
					stallTimeoutMinutes: job.data?.stallTimeoutMinutes,
					maxMinutes: job.data?.maxMinutes,
					// Issue #1409: the parent's thinking level, INHERITED with its model policy above and off `job.data`, never off
					// `req`, so the agent can neither raise its child's thinking nor drop it. Not a managed fork's own chosen level:
					// that was a person's choice for one frozen model, and a child is a different job. Absent stays absent.
					// The level the parent ran with: its data's, else the one its pickup read from its live trigger
					// (`parentThinkingLevel`, the processor's), so a parent queued before its trigger set a level chains a child at it.
					...(job.data?.fork === undefined && (job.data?.thinkingLevel ?? parentThinkingLevel) !== undefined && { thinkingLevel: job.data?.thinkingLevel ?? parentThinkingLevel }),
					// Issue #1778: a parent that is held to pi has children that are, off its data or what its pickup read. Never off `req`.
					...((job.data?.agent ?? parentAgent) !== undefined && { agent: job.data?.agent ?? parentAgent }),
					// #227, and INHERITED for the reason `image` directly above is: a chained child continues its
					// parent's work, so it belongs in the venue the parent's trigger chose, not silently back on
					// the deployment default. Written down rather than left to inference because this file's
					// convention is that every inherit/don't-inherit decision here carries its reason -- and the
					// distinction it turns on is the same one `secrets` is excluded by: a venue is toolchain, a
					// resolved credential is a capability. The agent cannot choose it any more than it can choose
					// its child's image: the value comes off `job.data`, never off the request file.
					backend: job.data?.backend,
					// Issue #1321: and the labels its machine must hold, by the same rule and off `job.data`: a child continues the
					// work its parent needed that machine for. It is queued where its parent ran, so it changes nothing there; it
					// says so to a worker that meets the child after that label was taken away.
					...(job.data?.requires !== undefined && { requires: job.data.requires }),
					// Issue #1605: and the logins a person chose for its parent, its automation's and its project's. They hold the child back from a
					// worker of an earlier release, and from any that finds its parent's own record of them gone (login-source.mjs). They never choose.
					...askedLogins({ logins: parentLogins }),
					// Issue #1778: and that it is held to some of them. Which ones is in its parent's own record.
					...askedOnlyLogins({ onlyLogins: Object.fromEntries((parentOnlyLogins ?? []).map((provider) => [provider, true])) }),
					// The parent's injected skills follow the child, off validated JOB DATA and never off the
					// request file (REQ-PER-TRIGGER-SKILLS). Same reason `image` does: a chained child runs the
					// same operator's flows and, without them, would look up a skill that is not there, write a
					// plausible report and exit 0. It is NOT part of chainedJobId, for the reason stated below.
					skillsDir: job.data?.skillsDir,
					// #291, INHERITED -- and here the destructive direction is INVERTED from every line above.
					// For image/skillsDir the hazard of dropping the inheritance is a child MISSING a toolchain;
					// here it is the child GAINING tools the parent's trigger took away: a read-only triage
					// parent would chain a child that can edit and run bash, a widening no operator wrote.
					// Off `job.data`, never off `req` -- the request file can neither set nor drop it (explicit
					// property reads only, above), so the agent cannot widen its child by omitting a key.
					// Less the names of the parent's MCP tools: the child connects no server (`mcp` below), its runner knows
					// none of them, and they would refuse it at start while removing nothing.
					excludeTools: withoutMcpExclusions(job.data?.excludeTools),
					// Issue #800, both by #291's inverted direction: dropped, a child loads what its parent's trigger took away and
					// keeps the tool. Whole, unlike the line above. A child connects no server, but it does load extensions, so a
					// name here still removes something, and an unmatched one widens nothing: the runner stops only a job with no
					// parent (`PI_EXCLUDE_TOOLS_STRICT`, run-container.mjs).
					excludeExtensions: job.data?.excludeExtensions,
					excludeExtensionTools: job.data?.excludeExtensionTools,
					// `"packages": false`, by the same inverted direction, and the line those two left a hole beside: with only them, a trigger
					// that withheld every staged package chained a child holding all of them, while one that named a package kept it out. `image`'s
					// toolchain argument does not stand against it: a child's flow is its repository's, which is what the gate above reads, so a child
					// without the packages is a child with what its parent had. Off `job.data`, so the request file cannot set it.
					packages: job.data?.packages,
					// `secrets`/`secretsProfile` are deliberately ABSENT, and the two lines above are exactly why
					// this comment exists: their reasoning reads as though it should apply here too, and it must
					// not. An image and a skills directory are toolchain; a resolved credential is a capability.
					// A child's `task` is AGENT-AUTHORED (read off the request file below), so inheriting the
					// binding would let a completed agent re-run itself against the operator's vault with a prompt
					// it wrote for itself. The operator's grant was to the trigger they reviewed, not to whatever
					// that job decides to queue next. A chained child that genuinely needs a secret gets it from a
					// trigger of its own, which is an operator edit to a reviewed file.
					// `portfolio` (issue #505) is ABSENT for the same reason, and more plainly: it is budget authority, granted
					// to one cron trigger the operator reviewed. A child is an agent's request, so inheriting the flag would let
					// a portfolio job queue a second plan writer of its own choosing.
					// `mcp` (REQ-MCP-OPERATOR-SERVERS) is ABSENT for the secrets' reason: a server is reached with the
					// credentials its trigger maps, a capability granted to the trigger the operator reviewed. A child
					// without it connects no server, which is the narrowing direction.
					// `locks` (issue #1394) is ABSENT by the owner's answer to Q8: a chained child does not inherit its parent's
					// named locks, and the worker takes none for a job with a parent even if one were carried. A known gap, said
					// on the console's Locks page and in docs/triggers.md: a deploy's chained child can run beside another deploy.
					chainDepth: childDepth,
					parentJobId: job.id,
					// chainedJobId deliberately does NOT take the image: the child's identity is (parent, flow, task).
					// Folding the image in would let an operator's triggers.json edit fan out a duplicate paid child
					// from a retried parent. The image is derived from the parent's own data, so it is already stable
					// across that parent's retries.
					jobId: chainedJobId({ parentJobId: job.id, flow, task }),
				});
				enqueued++;
				log("chain-enqueued", { jobId: job.id, reason: "chain-enqueued", index: i });
			}
		} catch {
			// Never propagate: a throw would flip a completed parent to retryable and double-spend. The
			// reason is a fixed enum, never the raw error message, so no host path can leak into a log line.
			log("chain-collect-error", { jobId: job?.id, reason: "chain-collect-error" });
		}

		return { enqueued, refused };
	};
}
