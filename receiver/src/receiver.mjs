/**
 * The webhook receiver: a thin producer that turns a verified forge webhook into (at most) one queued
 * job -- or, when the matched trigger opted into `run.replicas`, into exactly that many independent ones
 * (REQ-REPLICA-RUNS, on every forge since #187; the poller stays github-only, so replicas on the other
 * three arrive by webhook alone). It composes the three pieces that own the hard parts -- `makeVerifiedHandler` (the
 * HMAC trust boundary), `filter` (the trigger/author gate), and the SHARED `enqueueGitHubJob` -- and adds
 * only the glue: parse the verified body, project the payload subset, route on the filter's verdict, and
 * map the outcome to a status code.
 *
 * DES-TRIGGER-OUTSIDE-PI: the trigger lives outside pi. This module imports the shared `enqueueGitHubJob`
 * and never re-implements `queue.add` -- the queue's jobId/dedup/retention policy has exactly one owner,
 * so there is no drift between what the receiver enqueues and what every other producer does.
 *
 * no-pii-in-logs: logs carry stable non-PII identifiers only -- the delivery GUID, repo full_name, issue
 * number, flow, and a drop/failure reason. Never an issue title/body, a comment body, or a login.
 *
 * DES-ADMIN-VIA-PI-EXTENSION: the receiver exposes only the webhook handler. There is no admin,
 * dashboard, or admin-extension route here -- the admin surface is a pi extension in the operator's
 * session and binds no port.
 */

import { makeReceiverObservations } from "@edgehero/pi-dispatch/receiver-status";

import { makeVerifiedHandler } from "./verify.mjs";
import { filter, wantsCloserAuthority } from "./filter.mjs";
import { enqueueDeferredStartWake, enqueueForgeJob, enqueueGitHubJob, enqueueGitLabJob } from "@edgehero/pi-dispatch/queue";
import { filterGitLab } from "./filter-gitlab.mjs";
import { parseGitLabSubset } from "./gitlab-subset.mjs";
import { makeGitLabVerifiedHandler } from "./verify-gitlab.mjs";
import { filterForgejo } from "./filter-forgejo.mjs";
import { parseForgejoSubset } from "./forgejo-subset.mjs";
import { filterAzure } from "./filter-azure.mjs";
import { parseAzureSubset } from "./azure-subset.mjs";
import { makeAzureVerifiedHandler } from "./verify-azure.mjs";
import { trySteer } from "./steer.mjs";
import { holdAfterDedup, holdBeforeLabel, wantsHoldAfterDedup } from "./held.mjs";
import { makeWatchHandler } from "./watch.mjs";
import { makeWatchStore } from "@edgehero/pi-dispatch/watch-store";
import { enqueueWatchJob } from "@edgehero/pi-dispatch/queue";
import { localEventsWantCloserAuthority, makeLocalEventAdmission } from "./local-event-listeners.mjs";
import { lifecycleJobFields } from "@edgehero/pi-dispatch/lifecycle-feed";
import { withAskedLogins } from "./trigger-groups.mjs";

/** Write a small JSON body with an explicit status; a 204 carries no body. verify's `respond` is private. */
const responseResults = new WeakMap();
const localResponseSummaries = new WeakMap();
function respond(res, status, obj) {
	const localEvents = localResponseSummaries.get(res);
	if (localEvents) {
		if (status === 204) { status = 202; obj = { status: "accepted" }; }
		obj = { ...obj, localEvents };
	}
	// Only our own closed response words disambiguate 202 and 503; no request body is inspected.
	if (status === 202) responseResults.set(res, obj?.status);
	if (status === 503) responseResults.set(res, obj?.error === "enqueue-failed" ? "enqueue-failed" : "lookup-failed");
	if (status === 204) {
		res.writeHead(204);
		res.end();
		return;
	}
	res.writeHead(status, { "content-type": "application/json" });
	res.end(JSON.stringify(obj ?? {}));
}

/**
 * Project ONLY the INT-WEBHOOK-PAYLOAD-SUBSET fields out of a parsed webhook payload. Nothing outside
 * this set flows onward to the filter or the job: the subset is the whole surface the trigger decision
 * and the enqueued job are allowed to see.
 */
export function parseSubset(payload) {
	const pr = payload.pull_request;
	return {
		action: payload.action,
		// `login` is CARRIED since issue #231, where this subset deliberately excluded it before. It is
		// personal data, and it is here only for close authority: the CLOSER's collaborator-permission
		// lookup (GitHub's endpoint takes only usernames), or the exact local `closeActors` grant (#951).
		// As with `sender.login` in the Forgejo subset, it exists only to judge that authority and is
		// never logged (no-pii-in-logs covers everything the resolution path
		// writes down), and it is never enqueued -- the filter's job literal keeps `trigger.sender` at
		// `{ id }`, and `bot: true` where GitHub says the account is one (issue #1241): a council settles nothing a machine started.
		sender: { id: payload.sender?.id, login: payload.sender?.login, ...(payload.sender?.type === "Bot" && { bot: true }) },
		issue: {
			number: payload.issue?.number,
			title: payload.issue?.title,
			body: payload.issue?.body,
			labels: Array.isArray(payload.issue?.labels) ? payload.issue.labels.map((l) => ({ name: l?.name })) : [],
			// Presence marker only: an issue_comment on a PR carries issue.pull_request, so the comment path
			// routes it as a pull_request target. A boolean keeps a URL/login out of the subset.
			pull_request: payload.issue?.pull_request != null,
		},
		comment: { body: payload.comment?.body, author_association: payload.comment?.author_association },
		// The label a `labeled` or `unlabeled` delivery added or took off (issue #1126), its name only: the filter wakes a
		// dated hold when a date label or a job label goes, and drops a `labeled` that names a date label already gone.
		// Present only when the payload carries one, so every other delivery's subset is the one it always was.
		...(payload.label ? { label: { name: payload.label.name } } : {}),
		// pull_request event fields (labeled/opened/synchronize/reopened). head/base are attacker-controlled
		// fork DATA -- projected for the flow's event.json, NEVER used as a clone ref (the worker clones the
		// base default-branch SHA). Absent for non-PR events.
		pull_request: pr
			? {
					number: pr.number,
					title: pr.title,
					body: pr.body,
					author_association: pr.author_association,
					labels: Array.isArray(pr.labels) ? pr.labels.map((l) => ({ name: l?.name })) : [],
					head: { ref: pr.head?.ref, sha: pr.head?.sha, repo: { full_name: pr.head?.repo?.full_name } },
					base: { ref: pr.base?.ref },
				}
			: undefined,
		// pull_request_review event fields (issue #66). Shape-gated like `pull_request` above rather than
		// event-gated, for the same reason: this function never sees the event name, and a payload either
		// carries a review or it does not.
		//
		// `id` is here because a review's INLINE comments ride `pull_request_review_comment`, an event this
		// project deliberately does not ingest -- so the id is the only handle a flow has on them.
		// The reviewer login is transient authorization input for an explicitly allowlisted local listener.
		// The forge job builder still names its review fields individually and never persists this login.
		review: payload.review
			? {
					id: payload.review.id,
					body: payload.review.body,
					// Folded to lower case HERE, the one place both sources converge. The webhook sends
					// `approved`; GET /pulls/{n}/reviews sends `APPROVED`. The poller feeds this same function
					// with REST-derived payloads, so without the fold the identical logical review would produce
					// two different jobs depending on transport, and a polled `COMMENTED` would slip past the
					// empty-body check and buy a container for an empty string. (GitHub docs, not source at a
					// pin: filter.test.mjs drives both casings so the claim is pinned by behaviour.)
					state: typeof payload.review.state === "string" ? payload.review.state.toLowerCase() : payload.review.state,
					author_association: payload.review.author_association,
					...(typeof payload.review.user?.login === "string" ? { authorLogin: payload.review.user.login } : {}),
				}
			: undefined,
		repository: { full_name: payload.repository?.full_name },
	};
}

/**
 * Build the receiver's `node:http` handler.
 *
 * ROUTING BY PATH, not by header (issue #42). Each forge gets its own path, and with it its own secret and
 * its own trust regime, decided before a byte of the body is read. Discriminating on headers instead would
 * hand that choice to the sender: Forgejo emits `X-GitHub-*` on every delivery, so header-sniffing cannot
 * even tell two forges apart reliably, and a request that could select which gate it faced would always
 * select the weakest one available.
 *
 * `/` stays mapped to GitHub -- for a deployment that SERVES GitHub. Existing deployments configured their
 * webhook URL before any path existed, and silently 404-ing them would look exactly like the harness being
 * down, so the path itself never moves.
 *
 * A forge with no configuration gets no route at all -- not a route that answers 401. An endpoint that
 * responds to an unconfigured forge is an endpoint an operator can believe is armed. GitHub is no longer
 * the exception to that rule (issue #99): a GitLab-only / Forgejo-only / Azure-only deployment has
 * `cfg.servesGithub === false`, builds no github handler, and 404s `/`.
 *
 * The github arm is gated on `cfg.servesGithub` being TRUTHY, not on it not being `false`, and that
 * direction is load-bearing. `start.mjs` skips resolving the harness's GitHub identity when the property is
 * off, so a config object that somehow reached here without the property would otherwise mount `/` with
 * `selfId === undefined` -- a live endpoint whose bot-loop guard compares every `sender.id` against
 * undefined, i.e. never drops the harness's own comments. Absent property therefore means no route; the
 * failure of a forgotten property is a 404 an operator sees, never a paid recursion they get billed for.
 */
export function makeReceiver({ queue, selfId, cfg, log, gitlab = null, forgejo = null, azure = null, resolveAuthority, router = null, steerRedis, now = Date.now, watchEnv = process.env, watchStore = null, localEventStore, enqueueWatch = enqueueWatchJob, observations = makeReceiverObservations({ now }), lifecycleFeed = null }) {
	const watch = makeWatchHandler({ cfg, env: watchEnv, now, log: (event, fields) => log?.({ event, ...fields }), store: watchStore ?? Object.fromEntries(["ingest", "appendTrace", "recordVerdict", "noteIssueActivity", "recordLeftOut"].map(method => [method, async (...args) => makeWatchStore(await queue.client, { now })[method](...args)])), enqueue: fields => enqueueWatch(queue, fields, { now }) });
	// The Valkey client comment steering (issue #646) reads the live runs with and pushes into: by default the shared
	// queue's own connection (`queue.client`, BullMQ's promise of its ioredis client), so steering opens no second
	// connection and has no lifecycle of its own to close. Asked only for a job that carries `steerMode`, so a
	// deployment with no steer-armed comment trigger never touches it. `steerRedis` is the seam.
	const steerClient = typeof steerRedis === "function" ? steerRedis : () => queue?.client;
	const steer = { steerClient, now, log };
	const admitLocal = makeLocalEventAdmission({ client: () => queue?.client, store: localEventStore, log });
	// Which queue a delivery is enqueued onto (issue #57, `OQ-032`). The default is the shared queue for
	// EVERY job, which is what this receiver did before multi-host existed -- so a deployment that wires no
	// router, and every test that constructs one without it, is byte-identical.
	const routeTo = router ? (kind, job) => router.queueFor(kind, job) : () => queue;
	// Built only when the deployment serves GitHub. Construction is not free of the secret either: the
	// `new Webhooks({ secret })` inside makeVerifiedHandler throws "options.secret required" on an absent
	// one, so not building the arm is what lets a github-free deployment legitimately have no secret --
	// no placeholder, nothing papered over, and no handler holding a secret nobody chose.
	//
	// `resolveAuthority` is the GITHUB closer resolver (issue #231), riding top-level beside `selfId`
	// because github's dependencies always have -- the other forges bundle theirs in per-forge objects.
	// Optional, because only a close delivery an armed close rule matches ever consults it.
	const github = cfg.servesGithub ? makeGitHubHandler({ queue, routeTo, selfId, cfg, log, resolveAuthority, steer, admitLocal, feed: lifecycleFeed }) : null;

	// A TABLE, built once, rather than one `if` per forge. Two forges made that a single branch; four make
	// it a chain, and a chain is where one arm quietly ends up checked after the fallthrough. A path present
	// with a null handler is a CONFIGURED-OFF forge and answers 404; a path absent from the table entirely
	// falls through to GitHub, which is what keeps `/` working -- and a configured-off GitHub answers the
	// same 404 from the fallthrough itself, below.
	const routes = {
		"/gitlab": gitlab ? makeGitLabHandler({ queue, routeTo, cfg, log, ...gitlab, steer, admitLocal, feed: lifecycleFeed }) : null,
		"/forgejo": forgejo ? makeForgejoHandler({ queue, routeTo, cfg, log, ...forgejo, steer, admitLocal, feed: lifecycleFeed }) : null,
		"/azure": azure ? makeAzureHandler({ queue, routeTo, cfg, log, ...azure, steer, admitLocal, feed: lifecycleFeed }) : null,
	};

	const route = async (req, res) => {
		const path = pathOf(req.url);
		if (path === "/watch" || path.startsWith("/watch/")) return watch(req, res);
		if (Object.hasOwn(routes, path)) {
			const handler = routes[path];
			// Not a 401. An endpoint that answers "unauthorized" for a forge nobody configured is an endpoint
			// an operator can believe is armed and merely mis-keyed.
			if (!handler) return respond(res, 404, { error: `${path.slice(1)} webhooks are not configured` });
			return await handler(req, res);
		}
		// The GitHub fallthrough (`/` and anything unrouted). Absent when the deployment serves no GitHub, and
		// 404 rather than 401 or 405 for the same reason the table's null arms are: a status that discusses
		// credentials or methods says "armed, and you got something wrong", and an operator who reads that
		// about an endpoint that cannot fire anything will go hunting for a mis-keyed secret for an hour. The
		// message is spelled out rather than derived from `path`, which is "/" here and would slice to nothing.
		if (!github) return respond(res, 404, { error: "github webhooks are not configured" });
		return await github(req, res);
	};
	const receiverHandler = async (req, res) => {
		const path = pathOf(req.url);
		if (path === "/watch" || path.startsWith("/watch/")) return route(req, res);
		const forge = ({ "/gitlab": "gitlab", "/forgejo": "forgejo", "/azure": "azure" })[path] ?? "github";
		const end = res.end;
		let counted = false;
		res.end = function (...args) {
			const result = end.apply(this, args);
			if (!counted) {
				counted = true;
				try { observations.observe(forge, res.statusCode, responseResults.get(res)); } catch {}
			}
			return result;
		};
		try { return await route(req, res); }
		finally { res.end = end; responseResults.delete(res); localResponseSummaries.delete(res); }
	};
	return Object.assign(receiverHandler, { observations });
}

/** The path portion of a request URL, without query or trailing slash. Never throws on a malformed URL. */
function pathOf(url) {
	const raw = String(url ?? "/").split("?")[0];
	return raw.length > 1 && raw.endsWith("/") ? raw.slice(0, -1) : raw;
}

/**
 * REPLICA FANOUT (REQ-REPLICA-RUNS). The one place a single delivery becomes more than one job, shared by
 * all four forge arms since #187 widened `run.replicas` past github.
 *
 * ONE body rather than four, for the reason `enqueueForgeJob` gives for collapsing its own wrappers
 * (queue.mjs): four copies is four places for one of them to be quietly weakened while every test stays
 * green. What would be weakened here is the `replicas > 1` conditional, whose whole job is byte-identity
 * for an unflagged delivery -- spread `replica: i` unconditionally in one arm and that forge's `data`, its
 * jobId and its dedup id all change for every ordinary job, with no test outside that forge to notice.
 *
 * Absent `replicas` is `1` and the call below is byte-identical to the single enqueue it replaced: no
 * `replica` key on the job, so the jobId, the dedup id and `data` are exactly what they were.
 *
 * A PARTIAL FAILURE LEAVES REPLICAS 1..k-1 QUEUED, and nothing here takes them back. If replica k throws,
 * the caller answers 503 (`answerEnqueueFailed`), and what happens next is the forge's (WHAT A 503 MEANS,
 * below): on GitHub, GitLab and Forgejo nothing, so k-1 of the n jobs run and the rest never queue unless
 * someone sends the delivery again. A GitHub or GitLab redelivery by hand, or Azure's own resend, keeps the
 * delivery id, so replicas 1..k-1 dedup on their taken jobIds, k..n enqueue, and it converges on exactly n.
 * A Forgejo replay is a NEW delivery id: inside the 10-minute semantic window the queued replicas coalesce
 * on their `:r<i>` keys and it still converges on n, but after it all n queue again beside the k-1, so
 * cancel those first. Compensating here was rejected: removing 1..k-1 needs the Valkey that just failed,
 * and one of them may already be running. So the failure says how far it got instead: past one replica,
 * the error that goes up carries `queued` (k-1, created or swallowed by the window) and `replicas` (n) for
 * the `enqueue_failed` line. A single enqueue's error goes up untouched, so its line is byte-identical.
 *
 * `enqueue` is a callback because the four arms spell their enqueue differently (a named github/gitlab
 * wrapper, or `enqueueForgeJob` with an explicit kind); the fanout itself is forge-blind.
 *
 * `feed` and `kind` (issue #1136): each add's line in the job lifecycle feed is written RIGHT AFTER THAT ADD, the job's
 * `admitted` line or the swallow's `deduplicated` line, from the job as it was queued. So a later replica's throw, or a
 * wake notice's add that fails after the fanout, leaves exactly the jobs that exist admitted: the worker admits no job
 * the receiver queued (`workerAdmits`), so a line held back for the answer would be no one's.
 *
 * @returns {Promise<{replicas: number, created: number, deduplicated: Array<{jobId, survivingJobId}>}>}
 *   what actually happened, per replica (issue #289): `created` counts jobs that now EXIST because of
 *   this delivery, and `deduplicated` carries each swallow the semantic window made, with the id that
 *   survived. A bare-id return from an enqueue that predates the shape counts as created -- the old
 *   behaviour exactly.
 */
async function fanout(job, enqueue, { feed = null, kind = null } = {}) {
	const replicas = job.replicas ?? 1;
	let created = 0;
	const deduplicated = [];
	for (let i = 1; i <= replicas; i++) {
		const queued = replicas > 1 ? { ...job, replica: i } : job;
		let r;
		try {
			r = await enqueue(queued);
		} catch (err) {
			if (replicas === 1) throw err;
			throw Object.assign(new Error(err?.message, { cause: err }), { queued: i - 1, replicas });
		}
		if (r && typeof r === "object" && r.deduplicated === true) {
			deduplicated.push({ jobId: r.jobId, survivingJobId: r.survivingJobId, ...dropFacts(r) });
			feed?.write("deduplicated", { survivingJobId: r.survivingJobId, windowEndsAt: Number.isSafeInteger(r.windowEndsAt) ? r.windowEndsAt : null, ...lifecycleJobFields({ ...queued, kind }) });
		} else {
			created += 1;
			feed?.write("admitted", { jobId: typeof r === "string" ? r : r?.jobId, kind, ...lifecycleJobFields({ ...queued, kind }) });
		}
	}
	return { replicas, created, deduplicated };
}

/**
 * WHAT A 503 MEANS FOR EACH FORGE. Every arm answers 503 when it cannot finish a delivery it would otherwise
 * queue: an INDETERMINATE author lookup (and the GitHub arm's unwired resolver), or an enqueue that throws.
 * The delivery is not queued, and the answer is kept because it is the true one: a 204 would read as a
 * stranger correctly refused, and a 202 would say "queued". What happens to the delivery is the forge's:
 *   - GitHub never resends a failed delivery on its own (docs.github.com, "Handling failed webhook
 *     deliveries"). It is lost unless someone redelivers it from the hook's Recent Deliveries or the REST
 *     API within 3 days; that keeps `X-GitHub-Delivery`, so it queues at most once.
 *   - GitLab never resends a 5xx or a timeout either, and after 4 failures in a row it disables the hook
 *     for a while (on gitlab.com, and a group hook anywhere; on a self-managed instance a project hook only
 *     where the `auto_disabling_web_hooks` feature flag is on). A "Resend Request" (Recent events, 2 days;
 *     the API's resend since 17.4) keeps the `Idempotency-Key` and is signed afresh, so it queues at most
 *     once and the replay window holds.
 *   - Forgejo makes one attempt (`services/webhook/deliver.go`). Its replay, from the UI, is a NEW hook task
 *     with a NEW delivery id: inside the 10-minute semantic window it coalesces with what did queue, after
 *     the window it runs again, which matters for a delivery Forgejo saw fail only because the answer came
 *     after its 5 s `DELIVER_TIMEOUT`, when the job had in fact queued.
 *   - Azure DevOps treats a 503 as transient and resends the notification up to 8 times over about 3
 *     minutes. It resends the same notification, so it carries the same payload `id` and queues at most
 *     once. Past that the subscription goes on probation: Azure retries the failed notification up to 7
 *     more times over about 36 hours, and new events are lost meanwhile. So a delivery someone re-triggers
 *     by hand in that time (a new event, a new `id`) can run twice: a probation retry that lands outside the
 *     10-minute semantic window is not coalesced with it. A 500 is an enduring failure at once.
 * The receiver logs each 503 with the delivery id an operator redelivers by, and the Connections page counts
 * `lookup-failed` and `enqueue-failed` per forge and warns when either is above 0.
 *
 * This function is the enqueue-failure answer, shared by the four arms for the four-copies reason `fanout`
 * gives. Their own try/catch exists so a Valkey-down enqueue is this 503 and not verify's outer 500, which
 * Azure would count as an enduring failure. The `enqueue_failed` line names the delivery and the reason; past
 * one replica it adds how many of the `replicas` were `queued` before the failure (`fanout`), which is what an
 * operator needs before redelivering, and on Forgejo before replaying.
 */
function answerEnqueueFailed({ log, res, delivery, err }) {
	// Past one replica `err` is `fanout`'s wrapper, and the reason is its cause's: a thrown non-Error has no
	// `message`, so its line keeps leaving `reason` out instead of logging the wrapper's empty one.
	const fanned = err?.replicas > 1;
	const partial = fanned ? { queued: err.queued, replicas: err.replicas } : {};
	log?.({ event: "enqueue_failed", delivery, reason: (fanned ? err.cause : err)?.message, ...partial });
	return respond(res, 503, { error: "enqueue-failed" });
}

/**
 * The wake notices a filter asked for (issue #1126, `wakes` on its result), added to the queue `routeTo` names for each:
 * the shared one, since a notice binds no profile. Shared by the four arms for the four-copies reason `fanout` gives.
 * Throws what an add throws, and the arm answers 503: a wake that did not land leaves a hold to wait for its date, which
 * still reads the item then, so the delivery's loss is the early end only. A `woken` line per notice names the delivery,
 * the item in the arm's own grammar and the notice job, never a label or the item's text.
 */
async function addWakes({ routeTo, kind, log, delivery, wakes, targetOf }) {
	for (let i = 0; i < wakes.length; i++) {
		const { jobId } = await enqueueDeferredStartWake(await routeTo(kind, wakes[i]), kind, wakes[i], { part: i });
		log?.({ event: "woken", delivery, repo: wakes[i].repo, target: targetOf(wakes[i]), notice: jobId });
	}
}

/**
 * A filter drop that carried only wake notices (issue #1126): added, then answered `202 {status:"accepted"}`, the word a
 * delivery that was taken but queued no job gets. Null when the drop carried none, and the arm answers it as before.
 */
async function wakeOnlyOr({ routeTo, kind, log, res, delivery, result, targetOf, feed = null, dropTarget = null }) {
	if (result.enqueue || !Array.isArray(result.wakes) || result.wakes.length === 0 || result.heldCandidate !== undefined) return null;
	try {
		await addWakes({ routeTo, kind, log, delivery, wakes: result.wakes, targetOf });
	} catch (err) {
		return answerEnqueueFailed({ log, res, delivery, err });
	}
	log?.({ event: "dropped", delivery, reason: result.reason });
	feed?.write("dropped", { reason: result.reason, forge: kind, target: dropTarget });
	return respond(res, 202, { status: "accepted" });
}

/**
 * Comment steering (issue #646), shared by all four arms for the four-copies reason `fanout` gives. Runs after the gate
 * and before any enqueue, and only for a job the filter marked `steerMode` (a phrase comment from an admitted author on
 * a steer-armed trigger): every other delivery passes through untouched, so its job is byte-identical to before.
 *
 * Returns `{ handled: true }` when a live run took the comment, after answering `202 {status:"steered", runs}`; else
 * `{ job }`, the job to enqueue exactly as today, with `steerMode` removed (`enqueueForgeJob` names its fields and
 * would drop it anyway; removing it here keeps it off every seam a test or a router sees). The `steered` line names the
 * delivery, the target in the arm's own grammar, the mode, and the runs, never the comment's text.
 */
async function steerOrEnqueue({ steer, res, kind, delivery, job, target }) {
	if (job.steerMode === undefined) return { job };
	const { steerMode: mode, ...rest } = job;
	let redis = null;
	try {
		redis = (await steer.steerClient()) ?? null;
	} catch {
		redis = null; // trySteer logs `steer_lookup_failed` for a missing client and the comment is enqueued
	}
	const steered = await trySteer({ redis, job, kind, now: steer.now, log: (line) => steer.log?.(line) });
	if (steered === null) return { job: rest };
	// A redelivery of a delivery steered earlier (its run has ended since): answered, never enqueued. trySteer logged it.
	if (steered.redelivered === true) {
		respond(res, 202, { status: "steered", runs: 0 });
		return { handled: true };
	}
	steer.log?.({ event: "steered", delivery, repo: job.repo, target, mode, runs: steered.steered, runIds: steered.runIds });
	respond(res, 202, { status: "steered", runs: steered.steered });
	return { handled: true };
}

/**
 * One log-and-answer for a fanout outcome, shared by all four arms so a weakened copy cannot hide (the
 * four-copies doctrine above). Issue #289's honesty rule: `enqueued` is logged only when something was
 * CREATED, with `replicas` meaning jobs that now exist; every semantic-window swallow gets its own
 * `deduplicated` line naming the surviving job's id (every field forge- or worker-minted, no payload
 * text); and a delivery that created NOTHING answers `202 {status:"deduplicated"}` -- still a 2xx,
 * because a non-2xx would record a delivery that was handled as failed in the forge's own history, count
 * toward GitLab disabling the hook, and make Azure resend it, but no longer
 * "queued", because a receiver that logs the swallow while answering success on the wire would be the
 * honest-log/lying-wire split this project refuses. Each arm passes its own target grammar.
 */
function respondEnqueueOutcome({ log, res, delivery, repo, target, flow, outcome, held = null }) {
	for (const d of outcome.deduplicated) {
		log?.({ event: "deduplicated", delivery, repo, target, flow, jobId: d.jobId, survivingJobId: d.survivingJobId, ...dropFacts(d) });
	}
	if (outcome.created > 0) {
		log?.({ event: "enqueued", delivery, repo, target, flow, replicas: outcome.created });
		return respond(res, 202, { status: "queued" });
	}
	// Issue #638: a swallow a parking run took as its held answer is not "nothing happened" either; the `held` lines
	// were written by held.mjs, and the wire says so the same honest way.
	if (held !== null) return respond(res, 202, { status: "held", runs: held.held });
	return respond(res, 202, { status: "deduplicated" });
}

/**
 * The enqueue options every arm passes (issue #932): add a notice when the window drops a delivery against a job that
 * has already ended, so the item says the request was dropped (the worker posts it: this process writes to no forge),
 * dated by the receiver's own clock, which `steer` carries.
 */
const dropNotice = (steer) => ({ noticeOnDrop: true, now: typeof steer?.now === "function" ? steer.now : Date.now });

/**
 * What a swallow's enqueue said of the job that kept the window and of the notice (issue #932, duplicate-notice.mjs):
 * `survivor` ("ended" or "live") when it was read, `notice` (the notice job's id) when one was added, and
 * `noticeFailed` when adding it threw. Present only when said, so a swallow from an older enqueue logs as it did.
 */
function dropFacts(r) {
	return {
		...(r?.survivor === "ended" || r?.survivor === "live" ? { survivor: r.survivor } : {}),
		...(typeof r?.notice === "string" ? { notice: r.notice } : {}),
		...(r?.noticeFailed === true ? { noticeFailed: true } : {}),
	};
}

/** The Valkey client held replies use: the steer one (`steer.steerClient()`), null when there is none. */
async function heldClientOf(steer) {
	try {
		return (await steer?.steerClient?.()) ?? null;
	} catch {
		return null;
	}
}

/**
 * The fanout outcome, answered, with held replies (issue #638) in between, shared by the four arms. Only a delivery
 * `wantsHoldAfterDedup` names (a resume comment of an awaitInput trigger that the window swallowed) asks Valkey at all,
 * so every other delivery's log lines and answer are exactly `respondEnqueueOutcome`'s as they were.
 */
async function answerEnqueueOutcome({ steer, kind, log, res, delivery, job, target, outcome }) {
	let held = null;
	if (wantsHoldAfterDedup(job, outcome)) {
		held = await holdAfterDedup({ redis: await heldClientOf(steer), job, kind, outcome, now: steer?.now, log: (line) => log?.(line), delivery, target });
	}
	return respondEnqueueOutcome({ log, res, delivery, repo: job.repo, target, flow: job.flow, outcome, held });
}

/**
 * The item a verified delivery the filter dropped is about, for its `dropped` line in the lifecycle feed (issue #1136):
 * the repository, forge-qualified as the job it would have made names it, the item's type (`issue` or `pull_request`,
 * the word the job's `target.type` would carry, as each arm's filter decides it) and its number, read from the subset
 * each arm parsed after the signature verified; null when the subset names no repository or no number (an Azure work
 * item, whose repository only a tag rule decides). Only a verified delivery is ever asked: a request whose signature
 * fails is answered before any subset exists, and writes no line.
 */
export function dropTargetOf(kind, subset) {
	const s = subset ?? {};
	const pick = ({ repo, type, number }) => (typeof repo === "string" && repo !== "" && Number.isSafeInteger(number) && number > 0 ? { repo: `${kind}:${repo}`, type, number } : null);
	// A comment on a pull request arrives as an issue event: GitHub marks it `issue.pull_request`, Forgejo `isPull`.
	if (kind === "github" || kind === "forgejo") {
		const pull = s.pull_request?.number !== undefined || (kind === "github" ? s.issue?.pull_request === true : s.isPull === true);
		return pick({ repo: s.repository?.full_name, type: pull ? "pull_request" : "issue", number: s.pull_request?.number ?? s.issue?.number });
	}
	// GitLab names a merge request by its object kind, or by the noteable of a comment on one.
	if (kind === "gitlab") return pick({ repo: s.project?.path, type: s.objectKind === "merge_request" || (s.objectKind === "note" && s.noteableType === "MergeRequest") ? "pull_request" : "issue", number: s.target?.iid });
	// An Azure subset with a repository is a pull request's: a work item's names none.
	if (kind === "azure") return pick({ repo: typeof s.project?.name === "string" && typeof s.repository?.name === "string" ? `${s.project.name}/${s.repository.name}` : null, type: "pull_request", number: s.target?.number });
	return null;
}

/** The two target grammars the arms log in: `type#n` (github, forgejo) and `repo#n` / `repo!n` (gitlab, azure). */
const hashTarget = (j) => `${j?.target?.type}#${j?.target?.number}`;
const sepTarget = (j) => `${j?.repo}${j?.target?.type === "pull_request" ? "!" : "#"}${j?.target?.number}`;

/**
 * A filter drop that carries `heldCandidate` (issue #638): held under every awaitInput run live on its target, then
 * answered `202 {status:"held", runs}` and "held". "enqueue" when a run parked on the target within the last minute
 * (held.mjs): the caller enqueues the candidate as the parked reply it is. Null for every other drop, and for a
 * candidate nothing took, and the caller answers its drop exactly as before. A missing client is today's behaviour.
 */
async function heldBeforeLabelOr({ steer, res, kind, delivery, result, targetOf }) {
	if (result?.heldCandidate === undefined) return null;
	const candidate = result.heldCandidate;
	const held = await holdBeforeLabel({ redis: await heldClientOf(steer), candidate, kind, now: steer?.now, log: (line) => steer?.log?.(line), delivery, target: targetOf(candidate) });
	if (held === null) return null;
	if (held.enqueue === true) return "enqueue";
	respond(res, 202, { status: "held", runs: held.held });
	return "held";
}

/** Partial listener admission is durable; a redelivery retries the remaining listeners using their own receipts. */
async function admitLocalOrFail({ admitLocal, res, log, kind, event, subset, cfg, selfId, authorized, delivery }) {
	try {
		const results = await admitLocal({ kind, event, subset, triggers: cfg.triggers, selfId, authorized, deliveryId: delivery });
		if (results.length > 0) localResponseSummaries.set(res, { accepted: results.length, coalesced: results.filter(result => result.coalesced === true).length });
		return true;
	} catch (err) {
		answerEnqueueFailed({ log, res, delivery, err });
		return false;
	}
}

/**
 * The GitHub arm. Returns `makeVerifiedHandler`'s handler directly, so it only ever sees an already-verified
 * request. `onVerified` owns parse, filter, enqueue, and response; a good signature is the sole
 * precondition D2 guarantees before it runs.
 *
 * One step the pre-#231 arm did not have, and the ONLY GitHub path that pays a network call before the
 * gate: a close delivery an armed close rule matches has the CLOSER's authority resolved here, between
 * verification and the gate, because the payload carries no association for the closer at all
 * (github-members.mjs). `wantsCloserAuthority` is the same findCloseRule derivation the filter's route
 * uses, so a lookup is never spent on a delivery the gate then ignores -- every label, comment, PR and
 * review delivery, and every close nothing wants, stays payload-only and byte-identical to before.
 */
function makeGitHubHandler({ queue, routeTo, selfId, cfg, log, resolveAuthority, steer, admitLocal, feed = null }) {
	return makeVerifiedHandler({ secret: cfg.webhookSecret }, async ({ rawBody, event, delivery }, res) => {
		let subset;
		try {
			subset = parseSubset(JSON.parse(rawBody));
		} catch {
			return respond(res, 400, { error: "invalid-json" });
		}

		let closerAuthorized;
		if (wantsCloserAuthority(event, subset, cfg?.triggers?.github, selfId) || localEventsWantCloserAuthority(event, subset, cfg?.triggers?.github, selfId)) {
			if (!resolveAuthority) {
				// Defensive only: unreachable in a wired receiver -- start.mjs hard-fails on github auth
				// before `/` is ever mounted, and the resolver is built over that same auth object. Fail
				// closed with a 503, a failed delivery in the hook's history that can be redelivered once
				// the wiring is fixed, because a wiring fault must not read on the wire as a stranger
				// being correctly refused.
				return respond(res, 503, { error: "permission-lookup-failed" });
			}
			const resolved = await resolveAuthority(subset.repository?.full_name, subset.sender?.login);
			if (resolved.indeterminate) {
				// The reason names the lookup, never the actor -- `sender.login` is personal data and exists
				// here only to have been asked about (no-pii-in-logs).
				log?.({ event: "github_permission_lookup_failed", delivery, reason: resolved.indeterminate });
				// 503, and GitHub never resends it on its own (WHAT A 503 MEANS, above `answerEnqueueFailed`):
				// the close is lost unless someone redelivers it within 3 days, which keeps the GUID jobId and
				// so queues it at most once. The polling transport's closed source is the backstop on a repo
				// the poller already polls, with its own bounded retry against the same lookup; a
				// webhook-only deployment has none.
				return respond(res, 503, { error: "permission-lookup-failed" });
			}
			closerAuthorized = resolved.authorized;
		}

		if (!await admitLocalOrFail({ admitLocal, res, log, kind: "github", event, subset, cfg, selfId, authorized: closerAuthorized, delivery })) return;

		let result = filter(event, subset, cfg, selfId, delivery, closerAuthorized);
		if (await wakeOnlyOr({ routeTo, kind: "github", log, res, delivery, result, targetOf: hashTarget, feed, dropTarget: dropTargetOf("github", subset) }) !== null) return;
		if (!result.enqueue) {
			// Issue #638: a phrase-free reply that missed only the parked marker is held for a run parking on its target, or
			// enqueued as a parked reply when a run just parked there; otherwise this is today's drop, byte for byte.
			const rescued = await heldBeforeLabelOr({ steer, res, kind: "github", delivery, result, targetOf: hashTarget });
			if (rescued === "held") return;
			if (rescued === "enqueue") {
				result = { enqueue: true, job: result.heldCandidate };
			} else {
				if (!localResponseSummaries.has(res)) {
					log?.({ event: "dropped", delivery, reason: result.reason });
					feed?.write("dropped", { reason: result.reason, forge: "github", target: dropTargetOf("github", subset) });
				}
				return respond(res, 204);
			}
		}

		const target = `${result.job.target.type}#${result.job.target.number}`;
		const steered = await steerOrEnqueue({ steer, res, kind: "github", delivery, job: result.job, target });
		if (steered.handled) return;
		const job = steered.job;

		// Fanout (REQ-REPLICA-RUNS) lives in `fanout` above; the 202/503 decision stays here, where it always was.
		let outcome;
		try {
			outcome = await fanout(withAskedLogins(cfg.triggers, job), async (j) => await enqueueGitHubJob(await routeTo("github", j), j, dropNotice(steer)), { feed, kind: "github" });
			if (result.wakes) await addWakes({ routeTo, kind: "github", log, delivery, wakes: result.wakes, targetOf: hashTarget });
		} catch (err) {
			// Lost unless redelivered by hand within 3 days; the redelivery keeps the GUID (WHAT A 503 MEANS).
			return answerEnqueueFailed({ log, res, delivery, err });
		}

		return await answerEnqueueOutcome({ steer, kind: "github", log, res, delivery, job, target, outcome });
	});
}

/**
 * The GitLab arm. Same shape as the GitHub one -- verify, project, gate, enqueue, respond -- with one step
 * the GitHub path does not need: the actor's project access level is RESOLVED here, between verification
 * and the gate, because GitLab puts no `author_association` in the payload (gitlab-members.mjs).
 *
 * That resolution is a network call, and its three outcomes are deliberately not two:
 *   - a determinate verdict (authorized or not) is handed to the gate, which decides;
 *   - an INDETERMINATE lookup is a 503. GitLab never resends it on its own (WHAT A 503 MEANS, above
 *     `answerEnqueueFailed`), so the delivery waits for a "Resend Request", which keeps the `webhook-id`
 *     and so queues at most once. Answering 204 would drop real work during an outage behind a success
 *     nobody would think to resend, and it would look on the wire exactly like a stranger being correctly
 *     refused.
 * The lookup runs only for events that could still fire -- after verification, and after the payload has
 * been projected -- so an unauthenticated flood cannot make this project call GitLab at all.
 */
function makeGitLabHandler({ routeTo, queue, cfg, log, mode, secret, selfId, resolveAuthority, now, steer, admitLocal, feed = null }) {
	return makeGitLabVerifiedHandler({ mode, secret, ...(now ? { now } : {}) }, async ({ rawBody, delivery }, res) => {
		let subset;
		try {
			subset = parseGitLabSubset(JSON.parse(rawBody));
		} catch {
			return respond(res, 400, { error: "invalid-json" });
		}

		const resolved = await resolveAuthority(subset.project?.id, subset.user?.id);
		if (resolved.indeterminate) {
			// The reason names the lookup, never the actor -- `user.username` is personal data and exists
			// only to have been asked about (no-pii-in-logs).
			log?.({ event: "gitlab_access_lookup_failed", delivery, reason: resolved.indeterminate });
			// Lost unless resent from Recent events within 2 days (WHAT A 503 MEANS): GitLab never resends.
			return respond(res, 503, { error: "access-lookup-failed" });
		}

		if (!await admitLocalOrFail({ admitLocal, res, log, kind: "gitlab", subset, cfg, selfId, authorized: resolved.authorized, delivery })) return;

		let result = filterGitLab(subset, cfg.triggers?.gitlab, cfg.triggers?.knownFlows, selfId, resolved.authorized, delivery);
		if (await wakeOnlyOr({ routeTo, kind: "gitlab", log, res, delivery, result, targetOf: sepTarget, feed, dropTarget: dropTargetOf("gitlab", subset) }) !== null) return;
		if (!result.enqueue) {
			// Issue #638: a phrase-free reply that missed only the parked marker is held for a run parking on its target, or
			// enqueued as a parked reply when a run just parked there; otherwise this is today's drop, byte for byte.
			const rescued = await heldBeforeLabelOr({ steer, res, kind: "gitlab", delivery, result, targetOf: sepTarget });
			if (rescued === "held") return;
			if (rescued === "enqueue") {
				result = { enqueue: true, job: result.heldCandidate };
			} else {
				if (!localResponseSummaries.has(res)) {
					log?.({ event: "dropped", delivery, reason: result.reason });
					feed?.write("dropped", { reason: result.reason, forge: "gitlab", target: dropTargetOf("gitlab", subset) });
				}
				return respond(res, 204);
			}
		}

		// `!` for a merge request, `#` for an issue -- GitLab's own notation, and the same discrimination
		// the semantic dedup key makes, because the two are separate number sequences.
		const sep = result.job.target.type === "pull_request" ? "!" : "#";
		const target = `${result.job.repo}${sep}${result.job.target.number}`;
		const steered = await steerOrEnqueue({ steer, res, kind: "gitlab", delivery, job: result.job, target });
		if (steered.handled) return;
		const job = steered.job;

		let outcome;
		try {
			outcome = await fanout(withAskedLogins(cfg.triggers, job), async (j) => await enqueueGitLabJob(await routeTo("gitlab", j), j, dropNotice(steer)), { feed, kind: "gitlab" });
			if (result.wakes) await addWakes({ routeTo, kind: "gitlab", log, delivery, wakes: result.wakes, targetOf: sepTarget });
		} catch (err) {
			// Lost unless resent by hand within 2 days; the resend keeps the webhook-id (WHAT A 503 MEANS).
			return answerEnqueueFailed({ log, res, delivery, err });
		}

		return await answerEnqueueOutcome({ steer, kind: "gitlab", log, res, delivery, job, target, outcome });
	});
}

/**
 * The Forgejo arm. Structurally the GitLab one -- verify, project, RESOLVE, gate, enqueue, respond -- with
 * one difference that is worth stating because it is invisible in the code: the verification step is
 * GITHUB'S, unmodified.
 *
 * Forgejo signs the raw body with HMAC-SHA256 and sends `X-Hub-Signature-256`, `X-GitHub-Delivery` and
 * `X-GitHub-Event`, which is byte-for-byte what `makeVerifiedHandler` already reads. So
 * CONST-HMAC-OVER-RAW-BODY is satisfied here by EXISTING code rather than new code, and
 * REQ-DEDUP-BY-DELIVERY-GUID's mechanism transfers with no adaptation at all (what it cannot see is a replay,
 * which Forgejo sends under a new GUID: WHAT A 503 MEANS). What Forgejo needs is its own SECRET,
 * which is why it is a separate handler and a separate path: `makeVerifiedHandler` closes over one secret
 * per construction, and serving two sources from one would mean either sharing a secret between forges or
 * letting the request choose which one it was checked against.
 */
function makeForgejoHandler({ routeTo, queue, cfg, log, secret, selfId, resolveAuthority, steer, admitLocal, feed = null }) {
	return makeVerifiedHandler({ secret }, async ({ rawBody, event, delivery }, res) => {
		let subset;
		try {
			subset = parseForgejoSubset(JSON.parse(rawBody));
		} catch {
			return respond(res, 400, { error: "invalid-json" });
		}

		const resolved = await resolveAuthority(subset.repository?.full_name, subset.sender?.login);
		if (resolved.indeterminate) {
			// The reason names the lookup, never the actor -- `sender.login` is personal data and exists here
			// only to have been asked about (no-pii-in-logs).
			log?.({ event: "forgejo_permission_lookup_failed", delivery, reason: resolved.indeterminate });
			// Lost unless replayed from the hook's history (WHAT A 503 MEANS): Forgejo makes one attempt.
			return respond(res, 503, { error: "permission-lookup-failed" });
		}

		if (!await admitLocalOrFail({ admitLocal, res, log, kind: "forgejo", event, subset, cfg, selfId, authorized: resolved.authorized, delivery })) return;

		let result = filterForgejo(event, subset, cfg.triggers?.forgejo, cfg.triggers?.knownFlows, selfId, resolved.authorized, delivery);
		if (await wakeOnlyOr({ routeTo, kind: "forgejo", log, res, delivery, result, targetOf: hashTarget, feed, dropTarget: dropTargetOf("forgejo", subset) }) !== null) return;
		if (!result.enqueue) {
			// Issue #638: a phrase-free reply that missed only the parked marker is held for a run parking on its target, or
			// enqueued as a parked reply when a run just parked there; otherwise this is today's drop, byte for byte.
			const rescued = await heldBeforeLabelOr({ steer, res, kind: "forgejo", delivery, result, targetOf: hashTarget });
			if (rescued === "held") return;
			if (rescued === "enqueue") {
				result = { enqueue: true, job: result.heldCandidate };
			} else {
				if (!localResponseSummaries.has(res)) {
					log?.({ event: "dropped", delivery, reason: result.reason });
					feed?.write("dropped", { reason: result.reason, forge: "forgejo", target: dropTargetOf("forgejo", subset) });
				}
				return respond(res, 204);
			}
		}

		const target = `${result.job.target.type}#${result.job.target.number}`;
		const steered = await steerOrEnqueue({ steer, res, kind: "forgejo", delivery, job: result.job, target });
		if (steered.handled) return;
		const job = steered.job;

		let outcome;
		try {
			outcome = await fanout(withAskedLogins(cfg.triggers, job), async (j) => await enqueueForgeJob(await routeTo("forgejo", j), "forgejo", j, dropNotice(steer)), { feed, kind: "forgejo" });
			if (result.wakes) await addWakes({ routeTo, kind: "forgejo", log, delivery, wakes: result.wakes, targetOf: hashTarget });
		} catch (err) {
			// Lost unless replayed by hand, and a replay is a new GUID: only the semantic window coalesces it.
			return answerEnqueueFailed({ log, res, delivery, err });
		}

		return await answerEnqueueOutcome({ steer, kind: "forgejo", log, res, delivery, job, target, outcome });
	});
}

/**
 * The Azure DevOps arm. The same five steps, with two things no other arm has.
 *
 * THE DELIVERY ID COMES OUT OF THE BODY. Azure sends no delivery-id header, so the dedup key
 * (REQ-DEDUP-BY-DELIVERY-GUID) is the payload's own top-level `id` GUID. `verify-gitlab.mjs` refuses to do
 * this and 400s instead -- correctly, for a forge that HAS a header. Azure has none, so the choice is a
 * body-derived key or no dedup at all, and the ordering is unaffected: the body is parsed here, inside
 * `onVerified`, after the credential check. A delivery with no `id` is refused rather than run
 * undeduplicated.
 *
 * THE ACTOR MAY BE AN EMAIL. A pull-request delivery names a GUID; a work item names only
 * `"Display Name <email>"`. Both the resolver and the bot-loop guard handle both forms -- see
 * filter-azure.mjs, where the ordering constraint is stated in full.
 */
function makeAzureHandler({ routeTo, queue, cfg, log, mode, secret, headerName, selfId, resolveAuthority, steer, admitLocal, feed = null }) {
	return makeAzureVerifiedHandler({ mode, secret, headerName }, async ({ rawBody }, res) => {
		let subset;
		try {
			subset = parseAzureSubset(JSON.parse(rawBody));
		} catch {
			return respond(res, 400, { error: "invalid-json" });
		}

		const delivery = subset.id;
		if (typeof delivery !== "string" || delivery === "") {
			// Without it there is no dedup key, and a redelivery would be billed as new work. A synthesised
			// key would dedup some redeliveries and bill for the rest -- a weaker guarantee wearing
			// REQ-DEDUP-BY-DELIVERY-GUID's name, which is worse than a clear refusal.
			return respond(res, 400, { error: "missing-delivery-id" });
		}

		const resolved = await resolveAuthority(subset.project?.id, subset.actor);
		if (resolved.indeterminate) {
			// The reason names the lookup, never the actor -- an email address is personal data and exists
			// here only to have been asked about (no-pii-in-logs).
			log?.({ event: "azure_membership_lookup_failed", delivery, reason: resolved.indeterminate });
			// Azure resends the same notification up to 8 times over about 3 minutes, so with the same `id`,
			// then retries it on probation for about 36 hours (WHAT A 503 MEANS).
			return respond(res, 503, { error: "membership-lookup-failed" });
		}

		if (!await admitLocalOrFail({ admitLocal, res, log, kind: "azure", subset, cfg, selfId, authorized: resolved.authorized, delivery })) return;

		let result = filterAzure(subset, cfg.triggers?.azure, cfg.triggers?.knownFlows, selfId, resolved.authorized, delivery);
		if (await wakeOnlyOr({ routeTo, kind: "azure", log, res, delivery, result, targetOf: sepTarget, feed, dropTarget: dropTargetOf("azure", subset) }) !== null) return;
		if (!result.enqueue) {
			// Issue #638: a phrase-free reply that missed only the parked marker is held for a run parking on its target, or
			// enqueued as a parked reply when a run just parked there; otherwise this is today's drop, byte for byte.
			const rescued = await heldBeforeLabelOr({ steer, res, kind: "azure", delivery, result, targetOf: sepTarget });
			if (rescued === "held") return;
			if (rescued === "enqueue") {
				result = { enqueue: true, job: result.heldCandidate };
			} else {
				if (!localResponseSummaries.has(res)) {
					log?.({ event: "dropped", delivery, reason: result.reason });
					feed?.write("dropped", { reason: result.reason, forge: "azure", target: dropTargetOf("azure", subset) });
				}
				return respond(res, 204);
			}
		}

		// `!` for a pull request, `#` for a work item -- Azure numbers them separately, and this is the same
		// discrimination the semantic dedup key makes.
		const sep = result.job.target.type === "pull_request" ? "!" : "#";
		const target = `${result.job.repo}${sep}${result.job.target.number}`;
		const steered = await steerOrEnqueue({ steer, res, kind: "azure", delivery, job: result.job, target });
		if (steered.handled) return;
		const job = steered.job;

		let outcome;
		try {
			outcome = await fanout(withAskedLogins(cfg.triggers, job), async (j) => await enqueueForgeJob(await routeTo("azure", j), "azure", j, dropNotice(steer)), { feed, kind: "azure" });
			if (result.wakes) await addWakes({ routeTo, kind: "azure", log, delivery, wakes: result.wakes, targetOf: sepTarget });
		} catch (err) {
			// Azure resends the same notification, so the same `id`, for about 3 minutes, then on probation
			// for about 36 hours, losing new events meanwhile (WHAT A 503 MEANS).
			return answerEnqueueFailed({ log, res, delivery, err });
		}

		return await answerEnqueueOutcome({ steer, kind: "azure", log, res, delivery, job, target, outcome });
	});
}
