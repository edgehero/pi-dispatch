import assert from "node:assert/strict";
import { IDLE_BEFORE_WORK_COMMENT } from "../src/comment-tables.mjs";
import { DAEMON_APPLIES_BOUNDS, DOCKER_ENDPOINT_LOCAL, OBSERVATIONS, PODMAN_ADDS_NO_MOUNTS, PODMAN_BOUNDS_DELEGATED, PODMAN_SERVICE_LOCAL, RUNTIME_ADDS_NO_MOUNTS } from "../src/backends.mjs";
import { test } from "node:test";
import { budgetCapsFor, parseScopedLimits, scopeKeyPrefix } from "../src/scoped-limits.mjs";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HELD_TAKEN_COMMENT, InfraRetry, peakReachedLimit, runJob, OBSERVATION_COMMENT, OBSERVATION_COMMENT_UNNAMED, PARKED_COMMENT, PARKED_COMMENT_PR, parkedComment, TERMINAL_COMMENTS } from "../src/processor.mjs";
import { buildRecord, EXIT_OOM_KILLED, MCP_RUNNER_REASONS, RUNNER_POLICY_REASONS } from "../src/run-history.mjs";
import { CONTAINER_EXIT_UNKNOWN, CONTAINER_INFRA_EXIT } from "../src/record-reason.mjs";
import { makePrepareWorkspace } from "../src/prepare.mjs";
import { makeSessionStore } from "../src/session-store.mjs";
import { MCP_REFUSAL_COMMENT } from "../src/mcp-preflight.mjs";
import { tempDir } from "./helpers/temp-dir.mjs";
import { computeZeroTouch } from "../src/zero-touch.mjs";
import { configError } from "../src/config.mjs";
import { makeGitHubHost } from "../src/github-host.mjs";
import { REFUSAL_COMMENTS } from "../src/comment-tables.mjs";
import { buildContainerEnv, buildContainerEnvAndSource, declaredProviderKey } from "../src/env-allowlist.mjs";

// The job-count ledger list the processor takes (issue #499 part B), from a `budgetCapsFor`-shaped object.
const asLedgers = (c) => (c ? [{ scope: c.scope, keyPrefix: scopeKeyPrefix(c.scope), caps: c.caps, reason: "scope-cap" }] : []);

/** A fake redis whose counter we can preset, to force over/under budget. `decrCalls` spies
 *  releaseBudget, so tests assert the slot is (or is not) given back and never double-released.
 *  `tokenSpent` presets the daily TOKEN counter that `checkTokenCap`'s read-only GET consults. */
function fakeRedis(start = 0, tokenSpent = 0) {
	let n = start;
	const redis = { decrCalls: 0, incrCalls: 0 };
	redis.incr = async () => (redis.incrCalls++, ++n);
	redis.decr = async () => (redis.decrCalls++, --n);
	redis.expire = async () => {};
	// The daily token counter is a separate key; GET returns its current value (a string) or null.
	redis.get = async () => (tokenSpent > 0 ? String(tokenSpent) : null);
	return redis;
}

/** Deps with call-order tracking, so tests can assert the money-safety ORDER, not just outcomes. */
function deps(overrides = {}) {
	const calls = [];
	const base = {
		redis: fakeRedis(),
		// The day window is the only one active by default (week/month disabled), so the single-counter
		// fakeRedis stays valid; soft-hold is off unless a test sets it. Mirrors a default deployment.
		caps: { day: 10, week: null, month: null },
		softHoldPct: null,
		mintToken: async (job) => (calls.push(`mint:${job?.repo}`), "tok"),
		isDefaultBranchProtected: async () => (calls.push("branch-check"), true),
		prepareWorkspace: async () => (calls.push("prepare"), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => (calls.push("run-container"), { code: 0, aborted: false }),
		collectChain: async () => (calls.push("collect-chain"), { enqueued: 0, refused: 0 }),
		cleanup: async () => (calls.push("cleanup"), undefined),
		comment: async (_j, t) => calls.push(`comment:${t.slice(0, 12)}`),
		now: new Date("2026-07-16T10:00:00Z"),
	};
	return { deps: { ...base, ...overrides }, calls };
}

const ghJob = { kind: "github", repo: "org/repo", provider: "anthropic", model: "m", maxTurns: 20 };

test("host subscription policy rejects an older image before access preparation, mint, clone or reservation", async () => {
	let prepared = 0;
	const { deps: d, calls } = deps({
		subscriptionAuthRequired: async () => true,
		imagePreflight: async () => ({ ok: true, image: "job:old", capabilities: ["modelPolicy", "costCap"] }),
		prepareSubscriptionAuth: async () => { prepared++; throw new Error("must refuse before credential renewal"); },
	});
	const result = await runJob({ ...ghJob, models: ["anthropic/m"] }, d);
	assert.equal(result.reason, "job-image-subscription-auth-unsupported");
	assert.equal(result.budgetReserved, false);
	assert.equal(d.redis.incrCalls, 0);
	assert.equal(prepared, 0);
	assert.equal(calls.some(value => value.startsWith("mint:")), false);
	assert.equal(calls.includes("prepare"), false);
	assert.equal(calls.includes("run-container"), false);
});

test("a job on a bound Google AI Ultra plan is refused before access preparation, mint or reservation on an image without googleAiUltraAuth, and asks the host which providers are bound (#1397)", async () => {
	const googleJob = { ...ghJob, provider: "google-ai-ultra", model: "gemini-4-hydrogen", models: ["google-ai-ultra/gemini-4-hydrogen"] };
	const lease = ["subscriptionAuth", "subscriptionLease", "credentialRefresh", "idleWatch"];
	for (const [capabilities, refused] of [[lease, true], [[...lease, "googleAiUltraAuth"], false]]) {
		let prepared = 0;
		const asked = [];
		const { deps: d, calls } = deps({
			subscriptionAuthRequired: async () => true,
			subscriptionProviders: async (job) => (asked.push(job.provider), ["google-ai-ultra"]),
			// A preflight that passes whatever it is shown: the processor's own seam check is what must hold.
			imagePreflight: async (_job, trusted) => {
				assert.deepEqual(trusted, { subscriptionAuthRequired: true, subscriptionProviders: ["google-ai-ultra"] });
				return { ok: true, image: "job:img", capabilities };
			},
			prepareSubscriptionAuth: async () => { prepared++; return { ok: true, snapshots: [] }; },
		});
		const result = await runJob(googleJob, d);
		assert.deepEqual(asked, ["google-ai-ultra"]);
		if (refused) {
			assert.equal(result.reason, "job-image-subscription-auth-unsupported");
			assert.equal(result.budgetReserved, false);
			assert.equal(d.redis.incrCalls, 0);
			assert.equal(prepared, 0);
			assert.equal(calls.some(value => value.startsWith("mint:")), false);
			assert.equal(calls.includes("run-container"), false);
		} else {
			assert.equal(result.outcome, "completed", JSON.stringify(result));
			assert.equal(prepared, 1);
		}
	}
	// No binding on this host: the providers are never asked.
	const { deps: unbound } = deps({ subscriptionAuthRequired: async () => false, subscriptionProviders: async () => { throw new Error("asked with nothing bound"); } });
	assert.equal((await runJob(ghJob, unbound)).outcome, "completed");
});

test("the pickup's own wiring: a Google AI Ultra job bound on this host, on a real image preflight without googleAiUltraAuth, is refused before lease, mint or reservation (#1397)", async () => {
	const { EventEmitter } = await import("node:events");
	const { FIELD_SEP, makeImagePreflight } = await import("../src/image-preflight.mjs");
	const { boundSubscriptionProviders } = await import("../src/subscription-runtime.mjs");
	// start.mjs's two deps, built as it builds them, over a connection check that binds the plan alone.
	const check = async (provider) => ({ ok: true, managed: provider === "google-ai-ultra" });
	const wiring = {
		subscriptionAuthRequired: async (job) => (await boundSubscriptionProviders(job, check)).length > 0,
		subscriptionProviders: async (job) => boundSubscriptionProviders(job, check),
	};
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.ok(start.includes("subscriptionAuthRequired: async (job) => (subscriptions ? (await boundSubscriptionProviders(job, subscriptions.auth.check)).length > 0 : false),"), "start.mjs builds the first from the helper");
	assert.ok(start.includes("subscriptionProviders: async (job) => (subscriptions ? boundSubscriptionProviders(job, subscriptions.auth.check) : []),"), "and the second");
	// A real preflight over a fake daemon: the image's label without the plan's capability, then with it.
	const image = (caps) => makeImagePreflight({ image: "pi-job:v", spawnFn: (_cmd, _args, opts) => {
		const child = new EventEmitter();
		if (opts?.stdio?.[1] === "pipe") {
			const out = new EventEmitter();
			out.setEncoding = () => {};
			child.stdout = out;
			queueMicrotask(() => out.emit("data", `sha256:abc${FIELD_SEP}1.9.0${FIELD_SEP}github${FIELD_SEP}${caps.join(",")}\n`));
		}
		queueMicrotask(() => child.emit("close", 0));
		return child;
	} });
	const lease = ["modelPolicy", "subscriptionAuth", "subscriptionLease", "credentialRefresh", "idleWatch"];
	const googleJob = { ...ghJob, provider: "google-ai-ultra", model: "gemini-4-hydrogen", models: ["google-ai-ultra/gemini-4-hydrogen"] };
	for (const [caps, refused] of [[lease, true], [[...lease, "googleAiUltraAuth"], false]]) {
		let prepared = 0;
		const { deps: d, calls } = deps({ ...wiring, imagePreflight: image(caps), prepareSubscriptionAuth: async () => { prepared++; return { ok: true, snapshots: [] }; } });
		const result = await runJob(googleJob, d);
		if (refused) {
			assert.equal(result.reason, "job-image-subscription-auth-unsupported", JSON.stringify(result));
			assert.deepEqual([prepared, d.redis.incrCalls, calls.some((value) => value.startsWith("mint:")), calls.includes("run-container")], [0, 0, false, false], "no lease, no reservation, no mint, no container");
		} else {
			assert.equal(result.outcome, "completed", JSON.stringify(result));
			assert.equal(prepared, 1);
		}
	}
	// A ChatGPT job on the same old image, with the plan bound beside it, is not asked the plan's capability.
	const { deps: chatgpt } = deps({ ...wiring, imagePreflight: image(lease) });
	assert.equal((await runJob({ ...ghJob, provider: "openai", model: "gpt-6.2-sol", models: ["openai/gpt-6.2-sol"] }, chatgpt)).outcome, "completed");
});

test("subscription image requirement is host-owned and leaves legacy jobs and capable images usable", async () => {
	for (const managed of [false, true]) {
		const { deps: d, calls } = deps({ subscriptionAuthRequired: async () => managed, imagePreflight: async (_job, trusted) => {
			assert.equal(trusted.subscriptionAuthRequired, managed);
			return { ok: true, capabilities: managed ? ["subscriptionAuth"] : [] };
		} });
		const result = await runJob({ ...ghJob, subscriptionAuthRequired: !managed }, d);
		assert.equal(result.outcome, "completed");
		assert.equal(calls.includes("run-container"), true);
	}
});

test("happy path: mint -> branch-check -> prepare -> budget -> container, in that order", async () => {
	const { deps: d, calls } = deps();
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(calls, ["mint:org/repo", "branch-check", "prepare", "run-container", "collect-chain", "cleanup"]);
});

test("an unprotected branch refuses BEFORE any container -- and never prepares/spends", async () => {
	const { deps: d, calls } = deps({ isDefaultBranchProtected: async () => false });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "unprotected-branch");
	assert.ok(!calls.includes("run-container"), "must not spend on an unprotected repo");
	assert.ok(!calls.includes("prepare"), "must not even clone an unprotected repo");
});

/**
 * The real GitHub host over a fake client whose default branch read answers `answer` and whose branch rules read
 * answers `rules`, each thrown when an Error (issue #876).
 */
function githubHostAnswering(answer, rules = []) {
	const octokitFor = () => ({
		async request(route) {
			if (route === "GET /repos/{owner}/{repo}") return { data: { default_branch: "main" } };
			const canned = route === "GET /repos/{owner}/{repo}/branches/{branch}" ? answer : route === "GET /repos/{owner}/{repo}/rules/branches/{branch}" ? rules : new Error(`unexpected route: ${route}`);
			if (canned instanceof Error) throw canned;
			return { data: canned };
		},
	});
	return makeGitHubHost({ octokitFor });
}

test("the GitHub host decides through the processor: unprotected and a ruleset that blocks nothing refuse, a classic rule and an approval rule run (issue #876)", async () => {
	for (const [branch, rules, expected] of [
		[{ name: "main", protected: false, protection: { enabled: false } }, [], "unprotected-branch"],
		// github/scientist@main, measured: protected by organization rulesets that require nothing of a push.
		[{ name: "main", protected: true, protection: { enabled: false } }, [{ type: "copilot_code_review" }, { type: "license_compliance_scanning" }], "unprotected-branch"],
		[{ name: "main", protected: true, protection: { enabled: true } }, new Error("a classic rule needs no rules read"), "completed"],
		[{ name: "main", protected: true, protection: { enabled: false } }, [{ type: "pull_request", parameters: { required_approving_review_count: 1 } }], "completed"],
	]) {
		const posted = [];
		const { deps: d, calls } = deps({ isDefaultBranchProtected: (job, token) => githubHostAnswering(branch, rules).isDefaultBranchProtected(job, token), comment: async (_job, text) => posted.push(text) });
		const r = await runJob(ghJob, d);
		if (expected === "completed") {
			assert.equal(r.outcome, "completed", JSON.stringify(branch));
			assert.ok(calls.includes("run-container"));
		} else {
			assert.equal(r.reason, expected, JSON.stringify(rules));
			assert.deepEqual(posted, [REFUSAL_COMMENTS["unprotected-branch"]]);
			assert.ok(!calls.includes("run-container"), "nothing spent");
		}
	}
});
const forbidden403 = (headers) => Object.assign(new Error("Resource not accessible by integration"), { name: "HttpError", status: 403, response: { headers } });

test("a token GitHub will not let read branch protection is refused as branch-protection-unreadable: RETURNED, commented, before any spend (issue #876)", async () => {
	// The real host classifies the 403 and the processor returns its refusal: the two halves of the seam, together.
	const host = githubHostAnswering(forbidden403({ "content-type": "application/json; charset=utf-8", "x-github-request-id": "C0DE:1:2" }));
	const posted = [];
	const logged = [];
	const { deps: d, calls } = deps({
		mintToken: async () => "ghs_minted_for_this_job",
		isDefaultBranchProtected: (job, token) => (calls.push("branch-check"), host.isDefaultBranchProtected(job, token)),
		comment: async (_job, text) => posted.push(text),
		log: (event, fields) => logged.push([event, fields]),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "a determinate refusal RETURNS (CONST-RETRY-INFRA-ONLY): the same token gets the same 403 on every attempt");
	assert.equal(r.reason, "branch-protection-unreadable");
	assert.equal(r.budgetReserved, false);
	assert.equal(r.exitCode, null);
	assert.equal(d.redis.incrCalls, 0, "no budget slot taken");
	assert.ok(!calls.includes("prepare"), "no clone");
	assert.ok(!calls.includes("run-container"), "no container, no spend");
	assert.deepEqual(posted, [REFUSAL_COMMENTS["branch-protection-unreadable"]], "one comment, the table's fixed text");
	assert.match(posted[0], /can read this repository's contents/, "it names what the token must be able to do");
	assert.doesNotMatch(posted[0], /GitHub App|PAT|gh login|Administration/, "no auth source's mechanism: the same 403 reaches all of them");
	assert.doesNotMatch(posted[0], /ghs_minted_for_this_job|org\/repo/, "no token and no repository in a public comment");
	assert.deepEqual(logged.filter(([event]) => event.startsWith("refused_")), [["refused_branch_protection_unreadable", { repo: "org/repo", status: 403, requestId: "C0DE:1:2" }]], "GitHub's status and request id, never its message");
});

test("a rate-limited 403 on the protection read still THROWS for the queue to retry, and posts nothing (issue #876)", async () => {
	const host = githubHostAnswering(forbidden403({ "content-type": "application/json", "x-ratelimit-remaining": "0" }));
	const posted = [];
	const { deps: d, calls } = deps({ isDefaultBranchProtected: (job, token) => host.isDefaultBranchProtected(job, token), comment: async (_job, text) => posted.push(text) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry);
	assert.deepEqual(posted, []);
	assert.ok(!calls.includes("run-container"));
});

test("only the tagged refusal is caught at the protection step: another config error keeps the config-refused backstop (issue #876)", async () => {
	const posted = [];
	const { deps: d } = deps({ isDefaultBranchProtected: async () => { throw configError("some other determinate fault"); }, comment: async (_job, text) => posted.push(text) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "config-refused");
	assert.deepEqual(posted, [REFUSAL_COMMENTS["config-refused"]]);
});

test("an answer draft refused as branch-protection-unreadable posts nothing, like every answer helper refusal (issue #876)", async () => {
	const host = githubHostAnswering(forbidden403({ "content-type": "application/json" }));
	const posted = [];
	const { deps: d } = deps({ isDefaultBranchProtected: (job, token) => host.isDefaultBranchProtected(job, token), comment: async (_job, text) => posted.push(text), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: ["answerDraft", "exitAuth"] }) });
	const r = await runJob({ ...ghJob, answerDraft: { runId: "parent", ruleId: "help" }, purpose: "answer-draft" }, d);
	assert.equal(r.reason, "branch-protection-unreadable");
	assert.deepEqual(posted, []);
});

test("over budget refuses AFTER prepare but BEFORE the container -- no provider spend", async () => {
	// counter starts at cap, so the reservation lands over-cap (base caps.day is 10).
	const { deps: d, calls } = deps({ redis: fakeRedis(10) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "over-budget");
	assert.ok(calls.includes("prepare"), "prepared (free work) before the budget gate");
	assert.ok(!calls.includes("run-container"), "over budget => NO container, no money spent");
});

test("answer helpers retain the ordinary budget and image gates while every refusal comment is suppressed", async () => {
	for (const missingCapability of [false, true]) {
		const { deps: d, calls } = deps({ redis: fakeRedis(10), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: missingCapability ? ["answerDraft"] : ["answerDraft", "exitAuth"] }) });
		const result = await runJob({ ...ghJob, answerDraft: { runId: "parent", ruleId: "help" }, purpose: "answer-draft" }, d);
		assert.equal(result.reason, missingCapability ? "job-image-answer-draft-unsupported" : "over-budget");
		assert.equal(calls.includes("run-container"), false); assert.equal(calls.some(c => c.startsWith("comment:")), false, "even refusal and status paths cannot post for an answer helper");
		if (missingCapability) { assert.equal(d.redis.incrCalls, 0); assert.equal(calls.some(c => c.startsWith("mint:")), false, "untrusted output transport refuses before mint"); }
	}
});

test("issue #1097: a grouping or answer draft job asks for response ids only on an image that declares decisionResponseId", async () => {
	const ask = async (job, capabilities) => {
		let options = null;
		const { deps: d } = deps({ redis: fakeRedis(), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities }), prepareWorkspace: async (_job, _token, given) => ((options = given), { outcome: "policy", reason: "sha-gone" }) });
		await runJob(job, d);
		return options;
	};
	const draft = { ...ghJob, answerDraft: { runId: "parent", ruleId: "help" }, purpose: "answer-draft" };
	assert.equal((await ask(draft, ["answerDraft", "exitAuth", "decisionResponseId"]))?.responseId, true);
	assert.equal(Object.hasOwn(await ask(draft, ["answerDraft", "exitAuth"]) ?? {}, "responseId"), false, "an image without it is never asked");
	assert.equal(Object.hasOwn(await ask(ghJob, ["decisionResponseId"]) ?? {}, "responseId"), false, "an ordinary job never carries the option");
});

test("issue #1097: a dispatcher decision is collected after its container, with what the container did, and needs the watch runner", async () => {
	const decision = { dispatcherId: "infra-dispatch", eventId: "a".repeat(64) };
	const job = { kind: "local", folder: "/srv/x", purpose: "dispatcher-decision", provider: "anthropic", model: "m", maxTurns: 1, maxCostUsd: "0.001", packages: false, github: false, dispatcherDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, dispatcherDecision: decision };
	const collected = [];
	const order = [];
	const runtime = (hold) => ({ hold: async (j) => (order.push("hold"), assert.equal(j.dispatcherDecision, decision), hold), collect: async (args) => collected.push(args) });
	const { deps: d } = deps({ redis: fakeRedis(), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: ["watch", "costCap", "modelPolicy", "exitAuth"] }), prepareWorkspace: async () => (order.push("prepare"), { workspace: "/w", jobDir: "/j", outboxDir: "/j/outbox", workspaceReadOnly: true }), runContainer: async () => (order.push("container"), { code: 0, aborted: false, tokens: { cost: 0.0004 } }), dispatcherRuntime: runtime({}) });
	await runJob(job, d);
	assert.deepEqual(order.filter((step) => ["prepare", "hold", "container"].includes(step)), ["prepare", "hold", "container"], "the hold after prepare, before the container");
	assert.equal(collected.length, 1, "collected once, in the processor's finally");
	assert.equal(collected[0].job.dispatcherDecision, decision);
	assert.equal(collected[0].prepared.outboxDir, "/j/outbox");
	assert.equal(typeof collected[0].completed, "boolean");
	assert.equal(collected[0].containerRan, true);
	// A dispatcher at its day limit refuses at the hold, free: no container, and collect is told none ran.
	collected.length = 0; order.length = 0;
	const { deps: capped, calls } = deps({ redis: fakeRedis(), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: ["watch", "costCap", "modelPolicy", "exitAuth"] }), prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", outboxDir: "/j/outbox", workspaceReadOnly: true }), dispatcherRuntime: runtime({ result: { outcome: "policy", reason: "dispatcher-day-limit", budgetReserved: false } }) });
	const refused = await runJob(job, capped);
	assert.deepEqual([refused.outcome, refused.reason, refused.budgetReserved], ["policy", "dispatcher-day-limit", false]);
	assert.equal(calls.includes("run-container"), false);
	assert.equal(collected.at(-1)?.containerRan, false);
	// The decision runs the watch decision path, so an image without the watch runner is refused by its gate (the
	// preflight's own table, before anything is prepared or reserved).
	const { lackingCapability } = await import("../src/image-preflight.mjs");
	assert.equal(lackingCapability(job, ["costCap", "modelPolicy", "exitAuth"])?.reason, "job-image-watch-unsupported");
	assert.equal(lackingCapability(job, ["watch", "costCap", "modelPolicy", "exitAuth"]), null);
});

test("issue #834: a merge review is collected after its container, skips the folder project check, and needs mergeReview", async () => {
	const mergeReview = { subject: { runId: "repeat:docs:1", repo: "acme/web" }, head: "a".repeat(40), base: "b".repeat(40), pullRequest: 5 };
	const job = { kind: "local", purpose: "merge-review", flow: "review", provider: "anthropic", model: "m", maxTurns: 5, maxCostUsd: "0.30", packages: false, github: false, mergeReview };
	const collected = [];
	const folders = [];
	const caps = ["mergeReview", "costCap", "modelPolicy", "exitAuth"];
	const { deps: d, calls } = deps({ redis: fakeRedis(), imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: caps }), prepareWorkspace: async () => ({ workspace: "/j/workspace", jobDir: "/j", outboxDir: "/j/outbox", sha: mergeReview.head, workspaceReadOnly: true }), mergeReview: { collect: async (args) => collected.push(args) }, folderProject: (folder) => (folders.push(folder), null) });
	await runJob(job, d);
	assert.ok(calls.includes("run-container"));
	assert.equal(collected.length, 1, "collected once, after the container");
	assert.equal(collected[0].job.mergeReview, mergeReview);
	assert.equal(collected[0].prepared.outboxDir, "/j/outbox");
	assert.deepEqual(folders, [], "a review has no folder project");
	assert.equal(calls.some((c) => c.startsWith("comment:")), false, "a review never comments");
	const { lackingCapability } = await import("../src/image-preflight.mjs");
	assert.equal(lackingCapability(job, ["costCap", "modelPolicy", "exitAuth"])?.reason, "job-image-merge-review-unsupported");
	assert.equal(lackingCapability(job, caps), null);
	assert.equal(lackingCapability({ ...job, purpose: undefined, mergeReview: undefined, folder: "/srv/x" }, ["costCap", "modelPolicy", "exitAuth"]), null, "an ordinary local job needs no such capability");
});

test("soft-hold refuses AFTER prepare but BEFORE the container, with a distinct soft-hold reason", async () => {
	// day cap 5, 80% band -> threshold floor(4)=4; counter at 4 makes the reservation land at 5 (in-band).
	const { deps: d, calls } = deps({ redis: fakeRedis(4), caps: { day: 5, week: null, month: null }, softHoldPct: 80 });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "soft-hold", "an in-band reservation is a soft-hold, distinct from over-budget");
	assert.equal(r.budgetReserved, true, "the reservation still counts (no give-back)");
	assert.ok(calls.includes("prepare"), "prepared (free work) before the budget gate");
	assert.ok(!calls.includes("run-container"), "soft-hold => new start paused, NO container, no money spent");
});

test("a prepare policy outcome (sha-gone) RETURNS before reserveBudget -- no cap slot burned", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({
		redis,
		prepareWorkspace: async () => ({ outcome: "policy", reason: "sha-gone" }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "sha-gone");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached on a determinate prepare policy outcome");
	assert.ok(!calls.includes("run-container"), "a sha-gone prepare must never spend on a container");
	assert.equal(r.budgetReserved, false, "the record says nothing was reserved, so the cost fold reads an exact $0 (#507)");
	assert.deepEqual([r.exitCode ?? null, r.tokens ?? null], [null, null]);
});

test("every prepare refusal records budgetReserved false, whatever the preparer returned beside its reason (#507)", async () => {
	for (const reason of ["sha-gone", "pi-too-many-files", "portfolio-snapshot-oversize", "local-folder-not-a-repo"]) {
		const { deps: d } = deps({ redis: fakeRedis(), prepareWorkspace: async () => ({ outcome: "policy", reason, budgetReserved: true }) });
		const r = await runJob(ghJob, d);
		assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", reason, false], reason);
	}
});

// Issue #524: a local job on a folder that is not a repository, through the REAL dispatcher and local preparer. It
// reached the config arm as a throw and was recorded as `config-refused` under "this deployment is misconfigured",
// with its job dir left behind. Now it is its own reason, before the reserve, and the jobs dir is empty after it.
test("a local job whose folder is not a git repository is refused as local-folder-not-a-repo, spending nothing (#524)", async () => {
	const jobsDir = tempDir("pi-jobs-");
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, prepareWorkspace: makePrepareWorkspace({ jobsDir, jobImage: "pi-job:latest" }) });
	const r = await runJob({ kind: "local", folder: tempDir("pi-plain-"), task: "t", provider: "anthropic", model: "m" }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "local-folder-not-a-repo");
	assert.equal(redis.incrCalls, 0, "refused before the reserve");
	assert.ok(!calls.includes("run-container"));
	assert.ok(!calls.some((c) => c.startsWith("comment:Refused: thi")), "not the misconfigured-deployment sentence");
	assert.deepEqual(readdirSync(jobsDir), [], "no jobs/job-* dir remains");
});

test("a local job whose repository has no commit is refused as local-folder-no-commit, spending nothing (#524)", async () => {
	const { execFileSync } = await import("node:child_process");
	const jobsDir = tempDir("pi-jobs-");
	const folder = tempDir("pi-empty-");
	execFileSync("git", ["-C", folder, "init", "-q"]);
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, prepareWorkspace: makePrepareWorkspace({ jobsDir, jobImage: "pi-job:latest" }) });
	const r = await runJob({ kind: "local", folder, task: "t", provider: "anthropic", model: "m" }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "local-folder-no-commit");
	assert.equal(redis.incrCalls, 0, "refused before the reserve");
	assert.ok(!calls.includes("run-container"));
	assert.deepEqual(readdirSync(jobsDir), [], "no jobs/job-* dir remains");
});

test("a local job whose .git git refuses (exit 128) is refused as local-folder-unreadable-repo, spending nothing (PR #528 review)", async () => {
	const { writeFileSync } = await import("node:fs");
	const { join } = await import("node:path");
	const jobsDir = tempDir("pi-jobs-");
	const folder = tempDir("pi-orphan-");
	writeFileSync(join(folder, ".git"), `gitdir: ${join(folder, "gone")}\n`);
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, prepareWorkspace: makePrepareWorkspace({ jobsDir, jobImage: "pi-job:latest" }) });
	const r = await runJob({ kind: "local", folder, task: "t", provider: "anthropic", model: "m" }, d);
	assert.equal(r.outcome, "policy", "returned, so never retried");
	assert.equal(r.reason, "local-folder-unreadable-repo");
	assert.equal(redis.incrCalls, 0, "refused before the reserve");
	assert.ok(!calls.includes("run-container"));
	assert.deepEqual(readdirSync(jobsDir), [], "no jobs/job-* dir remains");
});

test("container exit 0 => success, no retry", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false }) });
	assert.equal((await runJob(ghJob, d)).outcome, "completed");
});

test("container exit 2 => policy, RETURNS (not retried)", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false }) });
	assert.equal((await runJob(ghJob, d)).outcome, "policy");
});

test("container exit 1 => THROWS InfraRetry (BullMQ will retry)", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 1, aborted: false }) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry && e.piDispatchRetry === true && e.reason === CONTAINER_INFRA_EXIT);
});

test("an infrastructure exit and an unknown exit record their own tokens, never the throw's message (#737)", async () => {
	// The message stays what the worker log's job_failed line carries; the record and the failure hook get the token.
	for (const [code, token, message] of [[1, CONTAINER_INFRA_EXIT, "infra failure, container exit 1"], [42, CONTAINER_EXIT_UNKNOWN, "unknown container exit 42"], [3, CONTAINER_EXIT_UNKNOWN, "unknown container exit 3"], [137, CONTAINER_EXIT_UNKNOWN, "unknown container exit 137"]]) {
		const redis = fakeRedis();
		const { deps: d } = deps({ redis, runContainer: async () => ({ code, aborted: false }) });
		let thrown = null;
		await assert.rejects(() => runJob(ghJob, d), (e) => ((thrown = e), e instanceof InfraRetry));
		assert.deepEqual([thrown.reason, thrown.message, thrown.exitCode, thrown.budgetReserved], [token, message, code, true], `exit ${code}`);
		assert.equal(redis.decrCalls, 0, `exit ${code}: the container ran, so its slot is not refunded`);
		const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, error: thrown, startedAt: null, endedAt: null });
		assert.deepEqual([record.outcome, record.reason, record.exitCode], ["failed", token, code], `exit ${code}`);
		assert.ok(!JSON.stringify(record).includes("container exit"), `exit ${code}: the message is in no field of the record`);
	}
	// The never-started codes keep their own token and their refund.
	const { deps: d } = deps({ runContainer: async () => ({ code: 125, aborted: false }) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry && e.reason === "container-never-started" && e.budgetReserved === false);
});

test("a worker-initiated abort (137, aborted) => policy RETURNS worker-abort, never retried", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: true }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "worker-abort", "our own docker stop must not re-run into a second PR");
});

test("a graceful-shutdown SIGTERM (143, aborted) => policy worker-abort, not retried", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 143, aborted: true }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "worker-abort");
});

test("an abort carrying abortReason operator-cancel classifies as operator-cancel (issue #287)", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: true, abortReason: "operator-cancel" }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "operator-cancel", "the record must say an operator did it, not the timer");
	assert.equal(r.budgetReserved, true, "the container ran; the slot stays counted exactly as worker-abort's does");
});

test("an authenticated agent cancellation ends as agent-cancel and never creates a human touch (#766)", async () => {
	const at = Date.UTC(2026, 9, 31, 12);
	const comments = [];
	const { deps: d } = deps({ now: new Date(at), comment: async (_job, text) => comments.push(text), runContainer: async () => ({ code: 137, aborted: true, abortReason: "agent-cancel" }) });
	const result = await runJob(ghJob, d);
	assert.equal(result.reason, "agent-cancel"); assert.equal(result.outcome, "policy");
	assert.deepEqual(comments, [TERMINAL_COMMENTS["agent-cancel"]]);
	const record = buildRecord({ job: { id: "agent-stopped", data: ghJob }, result, touchTracking: true, startedAt: new Date(at - 1000).toISOString(), endedAt: new Date(at).toISOString() });
	const counted = computeZeroTouch({ records: [record], nowMs: at + 1, windowDays: 7, coverage: { fromMs: at - 7 * 86400000 } });
	assert.equal(counted.totals.touched, 0, "the delegated cancel is not relabelled as a person's intervention");
});

test("the abortReason match is CLOSED: shutdown and garbage all stay worker-abort", async () => {
	for (const abortReason of ["shutdown", "operator-cancel-2", "idle-ish", "", undefined]) {
		const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: true, abortReason }) });
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, "worker-abort", `${JSON.stringify(abortReason)} must classify conservatively -- a pin bump changing what rides the signal can widen nothing`);
	}
});

test("issue #888: a worker stop names its limit -- idle, stalled, the ceiling, and the 30-minute wall clock as a time limit", async () => {
	for (const [abortReason, reason] of [["idle", "idle"], ["stalled", "stalled"], ["max-minutes", "max-minutes"], ["job-timeout-30m", "max-minutes"]]) {
		const posted = [];
		const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: true, abortReason }), comment: async (_j, t) => posted.push(t) });
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, reason, abortReason);
		assert.equal(r.outcome, "policy", "never retried");
		assert.deepEqual(posted, [TERMINAL_COMMENTS[reason]]);
	}
});

test("an idle stop before the run began to work says that there is no partial work, and every other stop keeps its words (issue #1864)", async () => {
	const told = async (answer, more = {}) => {
		const posted = [];
		const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: true, ...answer }), comment: async (_j, t) => posted.push(t), ...more });
		assert.equal((await runJob(ghJob, d)).outcome, "policy");
		return posted;
	};
	assert.deepEqual(await told({ abortReason: "idle", unbegun: true }), [IDLE_BEFORE_WORK_COMMENT]);
	assert.doesNotMatch(IDLE_BEFORE_WORK_COMMENT, /may exist/);
	assert.deepEqual(await told({ abortReason: "idle" }), [TERMINAL_COMMENTS.idle]);
	assert.deepEqual(await told({ abortReason: "idle", unbegun: true }, { ranBefore: true }), [TERMINAL_COMMENTS.idle], "an earlier attempt may have left something");
	assert.deepEqual(await told({ abortReason: "max-minutes", unbegun: true }), [TERMINAL_COMMENTS["max-minutes"]]);
});

test("issue #888: the runner's own idle or stalled stop is a policy exit under its own name, with its own comment", async () => {
	for (const exitReason of ["idle", "stalled"]) {
		const posted = [];
		const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, exitReason }), comment: async (_j, t) => posted.push(t) });
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, exitReason);
		assert.deepEqual(posted, [TERMINAL_COMMENTS[exitReason]]);
	}
});

// --- the post-spend terminal comments (issue #288) ----------------------------------------------------

test("worker-abort, operator-cancel and runner-policy each comment their own fixed sentence -- the paid failures stop being the silent ones", async () => {
	for (const [runContainer, needle] of [
		[async () => ({ code: 137, aborted: true }), /the worker ended this run/],
		[async () => ({ code: 137, aborted: true, abortReason: "operator-cancel" }), /the operator cancelled this run/],
		[async () => ({ code: 2, aborted: false }), /ended inside the container/],
	]) {
		const posted = [];
		const { deps: d } = deps({ runContainer, comment: async (_j, t) => posted.push(t) });
		await runJob(ghJob, d);
		assert.equal(posted.length, 1, "exactly one comment per terminal");
		assert.match(posted[0], needle, "each reason gets its own sentence, so the requester learns WHICH stop this was");
		assert.match(posted[0], /Not retried\./);
		assert.ok(!posted[0].includes("/"), "fixed and path-free: for a local job this text lands verbatim in a persistent service log");
	}
});

// --- issue #437: a provider's refusal of the credential gets its own label inside exit 2 ---

test("exit 2 with the runner's provider-auth-refused reason returns that reason, comments its own sentence, and records it", async () => {
	const posted = [];
	const { deps: d } = deps({
		runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: { total: 12 }, exitReason: "provider-auth-refused" }),
		comment: async (_j, t) => posted.push(t),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "a determinate refusal RETURNS: never retried (CONST-RETRY-INFRA-ONLY)");
	assert.equal(r.reason, "provider-auth-refused");
	assert.equal(r.exitCode, 2);
	assert.equal(r.budgetReserved, true, "the container ran; the slot stays counted as runner-policy's does");
	assert.equal(posted.length, 1, "exactly one comment per terminal");
	assert.equal(posted[0], "Stopped: the AI provider refused this worker's credentials or access (an authentication or permission error). The operator needs to check the provider key and what it is allowed to use. Not retried.");
	assert.match(posted[0], /Not retried\./);
	assert.ok(!/[/\\]/.test(posted[0]), "fixed and path-free: no provider message, no path");
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r, startedAt: null, endedAt: null });
	assert.equal(record.outcome, "policy");
	assert.equal(record.reason, "provider-auth-refused");
});

// --- issue #950: a provider's explicit refusal of the request gets its own label inside exit 2 ---

test("exit 2 with the runner's provider-stop-refusal reason returns that reason, comments its own sentence once, keeps its spend and records it", async () => {
	const posted = [];
	const tokens = { total: 940, cost: 0.02 };
	const { deps: d } = deps({
		runContainer: async () => ({ code: 2, aborted: false, turns: 3, tokens, exitReason: "provider-stop-refusal" }),
		comment: async (_j, t) => posted.push(t),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "a determinate refusal RETURNS: never retried (CONST-RETRY-INFRA-ONLY)");
	assert.equal(r.reason, "provider-stop-refusal");
	assert.equal(r.exitCode, 2);
	assert.equal(r.budgetReserved, true);
	assert.deepEqual([r.turns, r.tokens], [3, tokens], "the paid run's spend stays on the result");
	// The sentence names the refusal and never the provider's explanation, which the runner keeps off the exit line.
	assert.deepEqual(posted, ["Stopped: the AI model refused to continue this request, and its provider ended the reply with a refusal. The same request is likely to be refused again. Partial work may exist. Not retried."]);
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r, startedAt: null, endedAt: null });
	assert.equal(record.outcome, "policy");
	assert.equal(record.reason, "provider-stop-refusal");
});

test("every RUNNER_POLICY_REASONS member has its own fixed comment and pages the operator", async () => {
	// The set is the one list; these are its two lookups, each of which fails QUIETLY on a missing member:
	// the comment would post `undefined`, and the hook would stay silent on a paid terminal.
	assert.ok(RUNNER_POLICY_REASONS.size > 0);
	for (const reason of RUNNER_POLICY_REASONS) {
		const sentence = TERMINAL_COMMENTS[reason];
		assert.equal(typeof sentence, "string", `${reason} has no TERMINAL_COMMENTS row`);
		assert.notEqual(sentence, TERMINAL_COMMENTS["runner-policy"], `${reason} must say something the generic stop does not`);
		assert.match(sentence, /^Stopped: .* Not retried\.$/);
		assert.ok(!/[/\\]/.test(sentence), "fixed and path-free");
		const posted = [];
		const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, exitReason: reason }), comment: async (_j, t) => posted.push(t) });
		assert.equal((await runJob(ghJob, d)).reason, reason);
		assert.deepEqual(posted, [sentence]);
	}
	// The hook set is DERIVED from the same set, so a new member pages without a second edit.
	const start = readFileSync(new URL("../src/start.mjs", import.meta.url), "utf8");
	assert.match(start, /const HOOK_POLICY_REASONS = new Set\(\["worker-abort", "runner-policy", EXIT_OOM_KILLED, \.\.\.RUNNER_POLICY_REASONS\]\);/);
});

// The runner's refusals of a job's MCP servers read as runner-policy until the worker named them, which hid a server
// that answered 401, or a command the image lacks, behind budget wording in the record, the panel and the comment.
test("exit 2 with a runner MCP refusal records that reason and comments a fixed sentence naming no server, host or variable", async () => {
	assert.deepEqual([...MCP_RUNNER_REASONS].sort(), ["mcp-command-missing", "mcp-config-invalid", "mcp-config-mismatch", "mcp-secret-missing", "mcp-shadowed", "mcp-unavailable"]);
	for (const reason of MCP_RUNNER_REASONS) {
		assert.ok(RUNNER_POLICY_REASONS.has(reason), `${reason} is a runner reason the worker keeps`);
		const posted = [];
		const { deps: d } = deps({
			runContainer: async () => ({ code: 2, aborted: false, turns: 0, tokens: { total: 0 }, exitReason: reason }),
			comment: async (_j, t) => posted.push(t),
		});
		const r = await runJob(ghJob, d);
		assert.equal(r.outcome, "policy", "a determinate refusal RETURNS: never retried");
		assert.equal(r.reason, reason);
		assert.equal(r.budgetReserved, true, "the container ran, so it pages as runner-policy did");
		assert.deepEqual(posted, [TERMINAL_COMMENTS[reason]]);
		assert.match(posted[0], /MCP server/, "the sentence names the cause");
		// No server name (quoted), no host (a dotted name or a port) and no variable (a capitalised name): the exit
		// line's message carries those, and the worker never reads it.
		assert.ok(!/["`]|\w\.\w|:\d|\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/.test(posted[0]), posted[0]);
		const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r, startedAt: null, endedAt: null });
		assert.equal(record.reason, reason);
	}
	// On exit 1 an MCP reason relabels nothing: the exit code alone decides the class, so it is retried.
	const { deps: d } = deps({ runContainer: async () => ({ code: 1, aborted: false, exitReason: "mcp-unavailable" }) });
	await assert.rejects(runJob(ghJob, d), InfraRetry);
});

test("the six MCP sentences are quoted verbatim in REQ-JOB-STATUS-COMMENTS and DES-TERMINAL-COMMENTS-AND-FAILURE-HOOK", () => {
	for (const file of ["requirements.md", "design.md"]) {
		const spec = readFileSync(new URL(`../../specs/${file}`, import.meta.url), "utf8");
		for (const reason of MCP_RUNNER_REASONS) assert.ok(spec.includes(`\`${reason}\` ("${TERMINAL_COMMENTS[reason]}")`), `${file} quotes ${reason}'s sentence as it is`);
	}
});

test("the pickup's free mcp-config-invalid posts its own refusal, never the runner's sentence, and reserves nothing", async () => {
	const posted = [];
	const { deps: d } = deps({ checkMcp: () => ({ refused: "mcp-config-invalid", name: null, why: "the overlay's mcp.json cannot be read whole" }), comment: async (_j, t) => posted.push(t) });
	const r = await runJob({ ...ghJob, mcp: ["docs"] }, d);
	assert.equal(r.reason, "mcp-config-invalid");
	assert.equal(r.budgetReserved, false, "free, so it pages nobody");
	assert.equal(posted.length, 1);
	assert.match(posted[0], /^Refused: /);
	assert.ok(posted[0].includes(MCP_REFUSAL_COMMENT["mcp-config-invalid"]), posted[0]);
	assert.match(posted[0], /mcp\.json in the overlay/);
	assert.notEqual(posted[0], TERMINAL_COMMENTS["mcp-config-invalid"]);
});

test("the exit-line reason never moves a job between classes: exit 1 with a forged provider-auth-refused is still InfraRetry", async () => {
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 1, aborted: false, exitReason: "provider-auth-refused" }) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry && e.piDispatchRetry === true);
	assert.ok(!calls.some((c) => c.startsWith("comment:")), "an infra attempt comments nothing, whatever its stdout claimed");
	// And every other non-2 code the processor knows keeps its own class too.
	for (const [code, aborted, want] of [[0, false, "completed"], [137, true, "policy"]]) {
		const { deps: d2 } = deps({ runContainer: async () => ({ code, aborted, exitReason: "provider-auth-refused" }) });
		const r = await runJob(ghJob, d2);
		assert.equal(r.outcome, want);
		assert.notEqual(r.reason, "provider-auth-refused", `exit ${code}: the label is exit-2-only`);
	}
});

test("exit 2 with any reason outside the closed set, or none, stays runner-policy", async () => {
	for (const exitReason of [undefined, null, "turn_budget", "runner-policy", "worker-abort", "PROVIDER-AUTH-REFUSED", "toString", "__proto__", 2]) {
		const posted = [];
		const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, exitReason }), comment: async (_j, t) => posted.push(t) });
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, "runner-policy", JSON.stringify(exitReason));
		assert.match(posted[0], /ended inside the container/);
	}
});

test("a cost-cap exit names the guard's rule in the record's why, from the closed set only, and nothing else gets one (#507)", async () => {
	for (const exitWhy of ["unboundable", "external", "over-cap", "final-payload", "turn"]) {
		const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: { total: 0 }, exitReason: "cost-cap", exitWhy }) });
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, "cost-cap");
		assert.equal(r.why, exitWhy);
		const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r, startedAt: null, endedAt: null });
		assert.equal(record.why, exitWhy, "the record carries it");
	}
	// A value outside the set (an injected runContainer is not parseExitWhy), a missing one, and a why beside any other reason.
	for (const [exitReason, exitWhy] of [["cost-cap", "qwen2.5:3b"], ["cost-cap", undefined], ["cost-cap", null], ["model-not-allowed", "unboundable"], [undefined, "unboundable"]]) {
		const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, exitReason, exitWhy }) });
		const r = await runJob(ghJob, d);
		assert.equal(Object.hasOwn(r, "why"), false, JSON.stringify([exitReason, exitWhy]));
	}
	// Never on another exit code: the label and its detail are exit-2-only.
	const { deps: d0 } = deps({ runContainer: async () => ({ code: 0, aborted: false, exitReason: "cost-cap", exitWhy: "unboundable" }) });
	assert.equal(Object.hasOwn(await runJob(ghJob, d0), "why"), false);
});

test("a cost-cap exit's refusal numbers ride beside its why into the record, and never without it (issue #985)", async () => {
	const exitCostRefusal = { spentMicros: 47_770_000, inflightMicros: 91_420_000, externalMicros: 0, boundMicros: 27_550_000 };
	const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: { total: 0 }, exitReason: "cost-cap", exitWhy: "over-cap", exitCostRefusal }) });
	const r = await runJob(ghJob, d);
	assert.deepEqual([r.why, r.costRefusal], ["over-cap", exitCostRefusal]);
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r, startedAt: null, endedAt: null });
	assert.deepEqual(record.costRefusal, exitCostRefusal, "the record carries it");
	for (const [code, exitReason, exitWhy] of [[2, "cost-cap", undefined], [2, "cost-cap", "qwen2.5:3b"], [2, "model-not-allowed", "over-cap"], [0, "cost-cap", "over-cap"]]) {
		const { deps: other } = deps({ runContainer: async () => ({ code, aborted: false, exitReason, exitWhy, exitCostRefusal }) });
		assert.equal(Object.hasOwn(await runJob(ghJob, other), "costRefusal"), false, JSON.stringify([code, exitReason, exitWhy]));
	}
	const { deps: none } = deps({ runContainer: async () => ({ code: 2, aborted: false, exitReason: "cost-cap", exitWhy: "unboundable" }) });
	assert.equal(Object.hasOwn(await runJob(ghJob, none), "costRefusal"), false, "a why with no numbers (an older image, an unboundable call)");
});

test("an InfraRetry throw comments NOTHING from runJob -- once-ness for the infra class lives at the terminal seam", async () => {
	for (const code of [1, 99, 125]) {
		const { deps: d, calls } = deps({ runContainer: async () => ({ code, aborted: false }) });
		await runJob(ghJob, d).catch(() => {});
		assert.ok(!calls.some((c) => c.startsWith("comment:")), `exit ${code}: a retried attempt must not post -- a flaky daemon would post three comments for one recovery`);
	}
});

test("an unbidden 137 (aborted:false, kernel OOM) throws InfraRetry -- infra stays retryable", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 137, aborted: false }) });
	await assert.rejects(() => runJob(ghJob, d), InfraRetry);
});

// Issue #596: a runner killed for memory. CONFIRMED only by the image supervisor's signed line (`exitOomKilled`, read
// off a line the per-job key verified) beside the container's own unbidden 137.
const USED = { memPeak: 4294967296, swapPeak: 0, oomKills: 1, memSomeUsec: 9, memFullUsec: 4, cpuUsec: 1000, throttledUsec: 0, throttled: 0, pidsPeak: 30, pidsRefused: 0 };
// The 4g bound every job runs at (containerSpec's default), in bytes: the peak above is AT it, as a cgroup OOM's is.
const LIMIT_4G = 4 * 1024 ** 3;
const oomRun = (over = {}) => async () => ({ code: 137, aborted: false, exitOomKilled: true, memoryLimit: LIMIT_4G, exitAuth: "verified", resources: USED, ...over });

test("a confirmed OOM (signed supervisor line + unbidden 137) RETURNS policy oom-killed: not retried, slot kept, one generic comment", async () => {
	const posted = [];
	const logged = [];
	const { deps: d } = deps({ runContainer: oomRun(), comment: async (_j, t) => posted.push(t), log: (e, f) => logged.push([e, f]) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "returned, so never retried: the same size would be killed the same way");
	assert.equal(r.reason, EXIT_OOM_KILLED);
	assert.equal(EXIT_OOM_KILLED, "oom-killed");
	assert.equal(r.exitCode, 137);
	assert.equal(r.budgetReserved, true, "the container ran: its slot is spent like any paid stop");
	assert.deepEqual(r.resources, USED);
	assert.deepEqual(posted, [TERMINAL_COMMENTS["oom-killed"]]);
	assert.ok(logged.some(([e, f]) => e === "container_exit" && f.oomKilled === true));
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: r });
	assert.equal(record.reason, "oom-killed");
	assert.deepEqual(record.resources, USED);
});

test("a host's OOM is not the job's: the report confirms only when the peak reached 90% of the container's own limit (#596 review)", async () => {
	// `oom_kill` counts the host's OOM killer too, and the runner's score of 1000 makes it the host's first victim.
	const at = (memPeak, memoryLimit = LIMIT_4G) => oomRun({ resources: { ...USED, memPeak }, memoryLimit });
	// Peak AT the limit: the job's own cgroup OOM.
	const { deps: d } = deps({ runContainer: at(LIMIT_4G) });
	assert.equal((await runJob(ghJob, d)).reason, "oom-killed");
	// Exactly 90%, rounded up: still the job's.
	const { deps: d90 } = deps({ runContainer: at(Math.ceil(LIMIT_4G * 0.9)) });
	assert.equal((await runJob(ghJob, d90)).reason, "oom-killed");
	// Peak at HALF the limit: the kill was the host's. InfraRetry, no comment, and the log names the two numbers.
	for (const memPeak of [LIMIT_4G / 2, Math.ceil(LIMIT_4G * 0.9) - 1, 0]) {
		const logged = [];
		const { deps: d2, calls } = deps({ runContainer: at(memPeak), log: (e, f) => logged.push([e, f]) });
		await assert.rejects(() => runJob(ghJob, d2), (e) => e instanceof InfraRetry && e.reason !== EXIT_OOM_KILLED, String(memPeak));
		assert.ok(!calls.some((c) => c.startsWith("comment:")));
		assert.ok(logged.some(([e, f]) => e === "oom_report_below_limit" && f.memPeak === memPeak && f.memoryLimit === LIMIT_4G));
	}
	// A run the worker stopped itself (#596 review round 2): the 137 is the abort's, so no line blames the host's OOM
	// killer, whatever the supervisor's report says. Below the limit and at it alike.
	for (const memPeak of [0, LIMIT_4G / 2, LIMIT_4G]) {
		const logged = [];
		const { deps: dA } = deps({ runContainer: async () => ({ ...(await at(memPeak)()), aborted: true, abortReason: "timeout" }), log: (e, f) => logged.push([e, f]) });
		const r = await runJob(ghJob, dA).catch((e) => e);
		assert.notEqual(r?.reason, EXIT_OOM_KILLED, `aborted at ${memPeak}: the abort wins`);
		assert.ok(!logged.some(([e]) => e === "oom_report_below_limit"), `aborted at ${memPeak}: no host-OOM line`);
		assert.ok(logged.some(([e, f]) => e === "container_exit" && f.aborted === true), "the run did reach the classification");
	}
	// No peak, no block, or no limit known: nothing to compare, so not confirmed.
	for (const over of [{ resources: { ...USED, memPeak: null } }, { resources: null }, { resources: undefined }, { memoryLimit: null }, { memoryLimit: undefined }, { memoryLimit: 0 }]) {
		const { deps: d3 } = deps({ runContainer: oomRun(over) });
		await assert.rejects(() => runJob(ghJob, d3), (e) => e instanceof InfraRetry && e.reason !== EXIT_OOM_KILLED, JSON.stringify(over));
	}
});

test("peakReachedLimit: 90% of a known limit or more, and false for anything it cannot compare", () => {
	assert.equal(peakReachedLimit(100, 100), true);
	assert.equal(peakReachedLimit(90, 100), true);
	assert.equal(peakReachedLimit(89, 100), false);
	assert.equal(peakReachedLimit(200, 100), true, "a peak past the limit (swap, rounding) is still at it");
	for (const [p, l] of [[null, 100], [100, null], [100, 0], [-1, 100], [1.5, 100], ["100", 100], [100, -5], [100, 2 ** 53]]) assert.equal(peakReachedLimit(p, l), false, JSON.stringify([p, l]));
});

test("the oom-killed comment is generic: no size, no project, no number, no path (the TERMINAL_COMMENTS rule)", () => {
	const text = TERMINAL_COMMENTS["oom-killed"];
	assert.match(text, /^Stopped: .* Not retried, because the same size would stop the same way\. The operator can raise this job's memory size\.$/);
	assert.ok(!/[0-9]/.test(text), "no size");
	assert.ok(!/[/\\]/.test(text), "no path");
	assert.notEqual(text, TERMINAL_COMMENTS["runner-policy"]);
});

test("an UNCONFIRMED 137 stays InfraRetry: no supervisor line, an unsigned one, an image without a key, or a line with no kill", async () => {
	for (const over of [{ exitOomKilled: false }, { exitOomKilled: undefined }, { exitAuth: "unverified" }, { exitAuth: undefined }, { exitAuth: null }]) {
		const { deps: d, calls } = deps({ runContainer: oomRun(over) });
		await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry && e.reason !== EXIT_OOM_KILLED, JSON.stringify(over));
		assert.ok(!calls.some((c) => c.startsWith("comment:")), "a retried attempt posts nothing");
	}
	// The resources still ride the throw, so the retried attempt's record says what it used.
	const { deps: d } = deps({ runContainer: oomRun({ exitOomKilled: false }) });
	const e = await runJob(ghJob, d).catch((err) => err);
	assert.deepEqual(e.resources, USED);
	assert.deepEqual(buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, error: e }).resources, USED);
});

test("the OOM report never overrides another class: an abort wins, and a code other than 137 keeps its own outcome", async () => {
	const { deps: d } = deps({ runContainer: oomRun({ aborted: true }) });
	assert.equal((await runJob(ghJob, d)).reason, "worker-abort", "the worker's own stop is classified by its flag first");
	const { deps: d2 } = deps({ runContainer: oomRun({ aborted: true, abortReason: "operator-cancel" }) });
	assert.equal((await runJob(ghJob, d2)).reason, "operator-cancel");
	// A child killed while the runner lived: the runner ends on its own code, and resources.oomKills is the trace.
	const { deps: d3 } = deps({ runContainer: oomRun({ code: 0 }) });
	const done = await runJob(ghJob, d3);
	assert.equal(done.outcome, "completed");
	assert.equal(done.resources.oomKills, 1);
	const { deps: d4 } = deps({ runContainer: oomRun({ code: 2 }) });
	assert.equal((await runJob(ghJob, d4)).reason, "runner-policy");
	const { deps: d5 } = deps({ runContainer: oomRun({ code: 1 }) });
	await assert.rejects(() => runJob(ghJob, d5), InfraRetry);
	const { deps: d6 } = deps({ runContainer: oomRun({ detached: true }) });
	await assert.rejects(() => runJob(ghJob, d6), (e) => e instanceof InfraRetry && e.reason === "container-detached");
});

test("every post-container result carries the run's resources, and a run that reported none carries no key", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, resources: USED }) });
	assert.deepEqual((await runJob(ghJob, d)).resources, USED);
	const { deps: d2 } = deps({ runContainer: async () => ({ code: 137, aborted: true, resources: USED }) });
	assert.deepEqual((await runJob(ghJob, d2)).resources, USED);
	const { deps: d3 } = deps();
	assert.equal("resources" in (await runJob(ghJob, d3)), false, "an older image's result is the object it always was");
});

test("cleanup runs even when the container throws", async () => {
	const { deps: d, calls } = deps({ runContainer: async () => ({ code: 1, aborted: false }) });
	await runJob(ghJob, d).catch(() => {});
	assert.ok(calls.includes("cleanup"), "the job dir must be cleaned up on the infra path too");
});

test("a local-folder job skips minting and branch-check entirely", async () => {
	const { deps: d, calls } = deps();
	const localJob = { kind: "local", folder: "/home/sam/proj", provider: "anthropic", model: "m", maxTurns: 5 };
	const r = await runJob(localJob, d);
	assert.equal(r.outcome, "completed");
	assert.ok(!calls.some((c) => c.startsWith("mint")), "no token for a local job");
	assert.ok(!calls.includes("branch-check"), "no branch check for a non-git folder");
});

test("an empty minted token refuses as a config POLICY return before reserveBudget -- no cap slot burned", async () => {
	// Issue #310: a config-tagged error is a determinate refusal, so it RETURNS (CONST-RETRY-INFRA-ONLY).
	// It used to propagate, which index.mjs wrapped in UnrecoverableError: one attempt either way, but the
	// record said `failed` with a null reason and the raw message became the queue's failedReason.
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, mintToken: async () => "" });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "config-refused");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- no slot burned on a bad token");
	assert.equal(redis.decrCalls, 0, "and nothing to give back, so no release either");
	assert.ok(!calls.includes("run-container"), "an empty credential must never spend");
});

test("a whitespace-only minted token is also refused as a config policy return", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, mintToken: async () => "   " });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "config-refused");
	assert.equal(redis.incrCalls, 0, "whitespace is empty -- no slot burned");
});

test("an unflagged local job does not hit the empty-credential guard (it never mints)", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, mintToken: async () => "" });
	const localJob = { kind: "local", folder: "/home/sam/proj", provider: "anthropic", model: "m", maxTurns: 5 };
	const r = await runJob(localJob, d);
	assert.equal(r.outcome, "completed", "an unflagged local job never mints, so the empty-token guard cannot fire");
});

// ---- run.github opt-in: a local cron job flagged `github: true` mints the same scoped per-job token
// ---- the github path mints (CONST-TOKEN-SCOPED-PER-JOB), with no repo to pass or branch-check.

const flaggedLocalJob = { kind: "local", folder: "/home/sam/proj", github: true, provider: "anthropic", model: "m", maxTurns: 5 };

test("a run.github local job mints with an UNDEFINED repo, skips the branch check, and threads the token through", async () => {
	const minted = [];
	const tokens = { prepare: "unset", container: "unset" };
	const { deps: d, calls } = deps({
		mintToken: async (job) => (minted.push(job), "tok-local"),
		prepareWorkspace: async (_job, token) => ((tokens.prepare = token), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async ({ token }) => ((tokens.container = token), { code: 0, aborted: false }),
	});
	const r = await runJob(flaggedLocalJob, d);
	assert.equal(r.outcome, "completed");
	assert.equal(minted.length, 1, "mintToken is called exactly once");
	// The App path refuses a repo-less mint (get-token.mjs) because an installation token must be scoped to
	// one repo -- so what matters is that the job handed to the minter carries no repo, not that the
	// argument itself is undefined.
	assert.equal(minted[0]?.repo, undefined, "a local job carries no repo for the minter to scope to");
	assert.ok(!calls.includes("branch-check"), "no branch-protection check -- REQ-BRANCH-PROTECTION-PRECONDITION is forge-jobs-only");
	assert.equal(tokens.prepare, "tok-local", "the minted token reaches prepareWorkspace");
	assert.equal(tokens.container, "tok-local", "the minted token reaches runContainer");
});

test("a local job WITHOUT the flag never mints; the container sees a null token (today's behavior)", async () => {
	const tokens = { container: "unset" };
	const { deps: d, calls } = deps({
		runContainer: async ({ token }) => ((tokens.container = token), { code: 0, aborted: false }),
	});
	const localJob = { kind: "local", folder: "/home/sam/proj", provider: "anthropic", model: "m", maxTurns: 5 };
	const r = await runJob(localJob, d);
	assert.equal(r.outcome, "completed");
	assert.ok(!calls.some((c) => c.startsWith("mint")), "no mint for an unflagged local job");
	assert.equal(tokens.container, null, "token stays null exactly as before the opt-in existed");
});

test("a flagged local job whose mint rejects (config-tagged) refuses BEFORE reserveBudget -- no cap slot burned", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({
		redis,
		mintToken: async () => {
			const e = new Error("github jobs and cron triggers with run.github require a working GITHUB_AUTH_SOURCE (gh/pat/app)");
			e.piDispatchConfig = true;
			throw e;
		},
	});
	const r = await runJob(flaggedLocalJob, d);
	assert.equal(r.reason, "config-refused");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- no slot burned on a broken auth source");
	assert.ok(!calls.includes("run-container"), "no container, no provider spend");
});

test("a flagged local job with an empty minted token is refused by the empty-credential guard", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, mintToken: async () => "" });
	assert.equal((await runJob(flaggedLocalJob, d)).reason, "config-refused");
	assert.equal(redis.incrCalls, 0, "no slot burned on an empty credential");
	assert.ok(!calls.includes("run-container"), "an empty credential must never reach a paid run");
});

// --- Issue #310: a provider misconfiguration is a determinate refusal, not an infra failure ---

test("an unconfigured provider refuses BEFORE the mint, the clone and both reserves", async () => {
	// The gate sits with the free determinate gates, which is further than the issue asked for: it is ahead
	// of the image probe, the mint, the clone, the token-cap read and the reserve. Asserting the ABSENCE of
	// each is what proves the placement; the outcome string alone would pass with the gate anywhere.
	const redis = fakeRedis();
	let tokenCapReads = 0;
	const counting = { ...redis, async get(k) { tokenCapReads += 1; return redis.get(k); } };
	const probes = [];
	const { deps: d, calls } = deps({
		redis: counting,
		imagePreflight: async () => (probes.push("image"), { ok: true }),
		egressPreflight: async () => (probes.push("egress"), { ok: true }),
		checkProviderCredential: () => ({ ok: false, message: "provider anthropic has no configured credential in the worker environment" }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "provider-unconfigured");
	assert.equal(r.budgetReserved, false);
	assert.equal(counting.incrCalls, 0, "no job-count slot burned");
	assert.equal(counting.decrCalls, 0, "and nothing reserved means nothing to release");
	assert.equal(tokenCapReads, 0, "the token-cap read never happens either");
	// The image probe DOES run first, and that is deliberate: this file says twice that a missing image
	// blocks every job of every kind on the host, so it is the fault an operator must fix first either way.
	// The credential gate sits immediately after it, and ahead of everything that spawns, mints or clones.
	assert.deepEqual(probes, ["image"], "image first, then the credential gate, and no egress probe after it");
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "must not mint a credential it will not use");
	assert.ok(!calls.includes("prepare"), "must not clone");
	assert.ok(!calls.includes("run-container"), "must not spend");
});

test("the credential gate runs for a LOCAL job too -- a provider is a provider", async () => {
	// The gate is a deployment-level question, not a forge one. A cron job against the operator's own
	// folder still starts a paid container, so it is refused on the same terms.
	const redis = fakeRedis();
	const localJob = { kind: "local", folder: "/home/sam/proj", provider: "anthropic", model: "m", maxTurns: 5 };
	const { deps: d, calls } = deps({ redis, checkProviderCredential: () => ({ ok: false, message: "nope" }) });
	const r = await runJob(localJob, d);
	assert.equal(r.reason, "provider-unconfigured");
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("run-container"), "a local job spends real money too");
});

test("issue #503: the credential gate and runContainer are handed the SAME pickup snapshot, and nothing without endpoints", async () => {
	// One read per pickup (index.mjs), so the gate that admits a keyless provider and the env that writes its
	// PI_DISPATCH_KEYLESS decide on one declaration. Identity, not equality: a second read would be a second object.
	const snapshot = { endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 1, keyless: true }], models: { providers: {} }, set: [] };
	const gateSaw = [];
	const containerSaw = [];
	const { deps: d } = deps({
		modelEndpoints: snapshot,
		checkProviderCredential: (_job, extra) => (gateSaw.push(extra), { ok: true }),
		runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }),
	});
	await runJob(ghJob, d);
	assert.equal(gateSaw[0].modelEndpoints, snapshot);
	assert.equal(containerSaw[0].modelEndpoints, snapshot);
	// None declared (or no seam): the gate is told null-or-empty and the container context gains no key at all.
	for (const modelEndpoints of [undefined, { endpoints: [], models: null, set: [] }]) {
		const saw = [];
		const { deps: e } = deps({ ...(modelEndpoints ? { modelEndpoints } : {}), runContainer: async (ctx) => (saw.push(ctx), { code: 0, aborted: false }) });
		await runJob(ghJob, e);
		assert.equal("modelEndpoints" in saw[0], false);
	}
});

test("PR #520 round 1: a gate with no verdict ({ unavailable }) is an infra retry before any spend, never a refusal", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, checkProviderCredential: () => ({ ok: false, unavailable: "EIO" }) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e.name === "InfraRetry" && e.reason === "container-never-started");
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("run-container"));
	assert.ok(!calls.some((c) => c.startsWith("mint:")));
});

test("a gate that throws something UNTAGGED propagates, rather than becoming a policy refusal", async () => {
	// The seam's own guard, pinned in the processor and not only in the wiring. A bug in the gate, or an fs
	// fault the credential module does not model, must not be reported to the issue author as "your
	// deployment is misconfigured" and quietly completed.
	const { deps: d } = deps({
		checkProviderCredential: () => {
			throw new Error("the gate itself is broken");
		},
	});
	await assert.rejects(() => runJob(ghJob, d), /the gate itself is broken/);
});

test("the unconfigured-provider refusal publishes no filesystem path", async () => {
	// credentialFromPiAuth's messages name auth.json's location, and `comment` posts publicly on the issue.
	// The message rides the LOG, which is host-side; the comment is a fixed sentence.
	let posted = "";
	const { deps: d } = deps({
		checkProviderCredential: () => ({ ok: false, message: 'no credential for provider "anthropic": not in the worker environment, and no pi login at /Users/someone/.pi/agent/auth.json' }),
		comment: async (_j, t) => {
			posted = t;
		},
	});
	const logs = [];
	d.log = (event, fields) => logs.push({ event, fields });
	await runJob(ghJob, d);
	assert.equal(/\/Users\/|auth\.json|\.pi\//.test(posted), false, "no host path may be published");
	assert.match(posted, /doctor/, "it must point somewhere the operator can look");
	assert.match(posted, /anthropic/, "the provider IS named: it is operator config, and the record carries it anyway");
	// The LOG too, not only the comment. credentialFromPiAuth names auth.json's absolute path, prepare-local
	// names the operator's folder, and branch.mjs interpolates a forge payload field: the message is not a
	// string this project may put in a persistent log, and the scoped-budget refusal keeps a host path out of
	// its own log line for the same reason. doctor is where the specific path is printed.
	const line = logs.find((l) => l.event === "refused_provider_unconfigured");
	assert.ok(line, "the refusal is logged at all");
	assert.deepEqual(Object.keys(line.fields), ["provider"], "the provider, and nothing that carries a message");
});

test("a config throw that lands AFTER the reserve releases BOTH ledgers and returns policy, never retried", async () => {
	// The backstop half. The gate above catches the provider case for free, but any other config-tagged
	// throw can still land post-reserve (an unknown forge kind inside buildContainerEnv, a prepare-time
	// refusal), and those kept their slot forever: the catch released only InfraRetry/container-never-started
	// and everything else fell to a bare rethrow. No container started, so refunding is right, and it is the
	// same both-or-neither pair as container-never-started.
	const redis = keyedRedis();
	const { deps: d } = deps({
		redis,
		scopedLedgers: asLedgers(SCOPED),
		runContainer: async () => {
			const e = new Error("githubToken set for an unknown forge kind");
			e.piDispatchConfig = true;
			throw e;
		},
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "a determinate refusal RETURNS (CONST-RETRY-INFRA-ONLY)");
	assert.equal(r.reason, "config-refused");
	assert.equal(r.budgetReserved, false, "the slot was given back, so the record must not claim one is held");
	// The STORE, not `get`: keyedRedis's `get` is a stub for the token-cap read and always answers null.
	assert.equal(redis.store.get(G_DAY), 0, "the global ledger is back where it started: INCR then DECR");
	assert.equal(redis.store.get(S_DAY), 0, "and so is the scoped one: both or neither");
});

test("a config throw AFTER a container ran keeps its slot and is NOT declared free", async () => {
	// The discriminator. Every config-tagged throw site today is pre-container, so this asserts a property
	// rather than a bug: a config error raised after a paid run must not refund a slot the container really
	// spent, and must not post "nothing was spent" to the issue. Without `containerRan` the classifier's own
	// justification would be a claim about where those throws happen to live.
	const redis = keyedRedis();
	let posted = "";
	const { deps: d } = deps({
		redis,
		scopedLedgers: asLedgers(SCOPED),
		collectChain: async () => {
			const e = new Error("config fault raised after the container ran");
			e.piDispatchConfig = true;
			throw e;
		},
		comment: async (_j, t) => {
			posted = t;
		},
	});
	await assert.rejects(() => runJob(ghJob, d), /after the container ran/, "it falls through to the untagged path");
	assert.equal(redis.store.get(G_DAY), 1, "the container spent, so its global slot stays spent");
	assert.equal(redis.store.get(S_DAY), 1, "and so does the scoped one");
	assert.equal(/nothing was spent|misconfigured/.test(posted), false, "and nothing claims the run was free");
});

test("a release that fails during a config refusal does not mask it, and the record says the slot is still out", async () => {
	// releaseBudget is a loop of DECRs and can reject part way (a read-only replica, a dropped connection).
	// Unguarded, the Redis error replaced the refusal: the operator was told their queue was broken when
	// their deployment was misconfigured, and the escaping error was untagged so it was not retried either.
	const redis = keyedRedis();
	redis.decr = async () => {
		const e = new Error("READONLY You can't write against a read only replica.");
		e.code = "READONLY";
		throw e;
	};
	const { deps: d } = deps({
		redis,
		runContainer: async () => {
			const e = new Error("githubToken set for an unknown forge kind");
			e.piDispatchConfig = true;
			throw e;
		},
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "config-refused", "the determinate refusal survives the failed refund");
	assert.equal(r.budgetReserved, true, "and the record admits the slot was NOT given back");
});

test("a config throw from inside a refusal branch cannot double-release the scoped ledger", async () => {
	// The over-budget arm releases the scoped slot and then returns, so the flag and the ledger have to be
	// cleared together: the config classifier below releases on a whole CLASS of error rather than one
	// reason, and releaseBudget is a floorless DECR. Unreachable in the shipped wiring, where `comment` is
	// non-throwing by construction, which is exactly why the invariant lives at the release rather than in
	// the guard of every future reader. Measured before the flag was cleared: the scoped key reached -1.
	const redis = keyedRedis({ [G_DAY]: 10 }); // the global day cap is 10, so the next reserve is over
	const { deps: d } = deps({
		redis,
		scopedLedgers: asLedgers(SCOPED),
		comment: async () => {
			const e = new Error("config fault raised while refusing");
			e.piDispatchConfig = true;
			throw e;
		},
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "config-refused");
	assert.equal(redis.store.get(S_DAY), 0, "released exactly once: a second DECR would make this -1");
	assert.ok(redis.store.get(S_DAY) >= 0, "no ledger may go negative");
});

test("a NON-config throw after the reserve still keeps its slot and still throws", async () => {
	// The boundary. Only the tagged class is a policy return; an untagged throw is our bug or a real fault
	// and index.mjs turns it into an UnrecoverableError, exactly as before. A classifier that swallowed
	// everything would convert every defect in this function into a silent clean refusal.
	const redis = fakeRedis();
	const { deps: d } = deps({
		redis,
		runContainer: async () => {
			throw new Error("container boom");
		},
	});
	await assert.rejects(() => runJob(ghJob, d), /container boom/);
	assert.equal(redis.decrCalls, 0, "an untagged throw releases nothing");
});

test("issue #1422: the attempt after one the machine lost goes on under its run slot, and says when it holds one of its own", async () => {
	const held = [];
	const { deps: d } = deps({ hostRetrySlot: async () => true, noteRunSlot: (on) => held.push(on) });
	const result = await runJob(ghJob, d);
	assert.equal(d.redis.incrCalls, 0, "the job is not counted twice");
	assert.equal(result.budgetReserved, true, "the slot it carries is held");
	const full = deps({ redis: fakeRedis(10), hostRetrySlot: async () => true });
	assert.equal((await runJob(ghJob, full.deps)).outcome, "completed", "its slot is already in the full day");
	const anew = deps({ redis: fakeRedis(10), hostRetrySlot: async () => false });
	assert.equal((await runJob(ghJob, anew.deps)).reason, "over-budget", "one that holds none is counted, and the cap holds");
	held.length = 0;
	const never = deps({ noteRunSlot: (on) => held.push(on), runContainer: async () => { throw new InfraRetry("x", { reason: "container-never-started" }); } });
	await assert.rejects(() => runJob(ghJob, never.deps));
	assert.deepEqual(held, [true, false], "taken, then given back");
	assert.equal(never.deps.redis.decrCalls, 1);
});

test("container-never-started (spawn fault) after reserving RELEASES the slot, still throws InfraRetry", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({
		redis,
		runContainer: async () => {
			throw new InfraRetry("container-never-started", { reason: "container-never-started" });
		},
	});
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.reason === "container-never-started",
	);
	assert.equal(redis.decrCalls, 1, "releaseBudget gives the slot back exactly once -- no double-release");
});

test("exit-1 infra retry KEEPS the slot -- the container ran and spent, so no release", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, runContainer: async () => ({ code: 1, aborted: false }) });
	await assert.rejects(() => runJob(ghJob, d), InfraRetry);
	assert.equal(redis.decrCalls, 0, "a container that ran must not get its slot back");
});

test("a DETACHED run keeps its slot and retries as container-detached, never refunded as never-started (#345)", async () => {
	const redis = fakeRedis();
	const logged = [];
	const { deps: d } = deps({ redis, runContainer: async () => ({ code: 125, aborted: false, detached: true, cutShort: true }), log: (event, fields) => logged.push([event, fields]) });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.reason === "container-detached" && e.exitCode === 125 && e.budgetReserved === true && e.cutShort === true,
	);
	assert.equal(redis.decrCalls, 0, "the container started, so the slot stays spent even though 125 is a never-started code");
	assert.ok(logged.some(([e, f]) => e === "container_exit" && f.detached === true));
	const plain = fakeRedis();
	const { deps: never } = deps({ redis: plain, runContainer: async () => ({ code: 125, aborted: false }) });
	await assert.rejects(() => runJob(ghJob, never), (e) => e.reason === "container-never-started");
	assert.equal(plain.decrCalls, 1, "without detached the same exit is still refunded");
});

test("InfraRetry back-compat: message-only ctor keeps piDispatchRetry and defaults reason to the message", () => {
	const e = new InfraRetry("x");
	assert.equal(e.piDispatchRetry, true);
	assert.equal(e.reason, "x");
	assert.equal(e.message, "x");
	assert.equal(e.exitCode, null, "telemetry fields default null on the message-only ctor");
	assert.equal(e.turns, null);
	assert.equal(e.budgetReserved, null);
	assert.equal(e.session, null, "the repaired session and the ledger trio default null the same way");
	assert.equal(e.usage, null);
	assert.equal(e.provider, null);
	assert.equal(e.model, null);
});

test("a completed return carries exitCode/turns from the container and budgetReserved true", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, turns: 7 }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.equal(r.exitCode, 0);
	assert.equal(r.turns, 7);
	assert.equal(r.budgetReserved, true);
});

test("an over-budget return carries null exit/turns but budgetReserved true (slot kept)", async () => {
	const { deps: d } = deps({ redis: fakeRedis(10) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "over-budget");
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.budgetReserved, true);
});

test("an unprotected-branch return carries null exit/turns and budgetReserved false (pre-reserve)", async () => {
	const { deps: d } = deps({ isDefaultBranchProtected: async () => false });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "unprotected-branch");
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.budgetReserved, false);
});

test("an exit-1 infra throw stamps exitCode/turns and budgetReserved true (container ran and spent)", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 1, aborted: false, turns: 4 }) });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.reason === CONTAINER_INFRA_EXIT && e.exitCode === 1 && e.turns === 4 && e.budgetReserved === true,
	);
});

test("a container-never-started throw stamps budgetReserved false (its slot is refunded)", async () => {
	const { deps: d } = deps({
		runContainer: async () => {
			throw new InfraRetry("container-never-started", { reason: "container-never-started" });
		},
	});
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.reason === "container-never-started" && e.budgetReserved === false,
	);
});

test("a completed run collects the chain and carries chainEnqueued/chainRefused from collectChain", async () => {
	const { deps: d } = deps({
		runContainer: async () => ({ code: 0, aborted: false, turns: 9 }),
		collectChain: async () => ({ enqueued: 2, refused: 1 }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.equal(r.chainEnqueued, 2);
	assert.equal(r.chainRefused, 1);
});

test("collectChain runs BEFORE cleanup deletes the job dir (the outbox is read before deletion)", async () => {
	const order = [];
	const { deps: d } = deps({
		collectChain: async () => (order.push("collect"), { enqueued: 0, refused: 0 }),
		cleanup: async () => (order.push("cleanup"), undefined),
	});
	await runJob(ghJob, d);
	assert.deepEqual(order, ["collect", "cleanup"], "the chain must be collected before jobDir is cleaned up");
});

test("collectChain counts are additive telemetry: they never alter the completed outcome/exit/turns/budget", async () => {
	const { deps: d } = deps({
		runContainer: async () => ({ code: 0, aborted: false, turns: 9 }),
		collectChain: async () => ({ enqueued: 5, refused: 3 }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed", "a chain result never flips the completed outcome");
	assert.equal(r.exitCode, 0);
	assert.equal(r.turns, 9);
	assert.equal(r.budgetReserved, true);
	assert.equal(r.chainEnqueued, 5);
	assert.equal(r.chainRefused, 3);
});

test("collectChain runs ONLY on the completed branch, never on policy / abort / infra / over-budget", async () => {
	// EXIT_POLICY (runner-policy, container exit 2)
	{
		const { deps: d, calls } = deps({ runContainer: async () => (calls.push("run-container"), { code: 2, aborted: false }) });
		const r = await runJob(ghJob, d);
		assert.equal(r.outcome, "policy");
		assert.ok(!calls.includes("collect-chain"), "runner-policy must not chain");
	}
	// worker-abort (137, aborted)
	{
		const { deps: d, calls } = deps({ runContainer: async () => (calls.push("run-container"), { code: 137, aborted: true }) });
		await runJob(ghJob, d);
		assert.ok(!calls.includes("collect-chain"), "a worker abort must not chain");
	}
	// EXIT_INFRA (exit 1 => throws InfraRetry; a retried job would double-chain)
	{
		const { deps: d, calls } = deps({ runContainer: async () => (calls.push("run-container"), { code: 1, aborted: false }) });
		await runJob(ghJob, d).catch(() => {});
		assert.ok(!calls.includes("collect-chain"), "an infra retry must not chain -- it re-runs");
	}
	// over-budget (policy, pre-container)
	{
		const { deps: d, calls } = deps({ redis: fakeRedis(10) });
		await runJob(ghJob, d);
		assert.ok(!calls.includes("collect-chain"), "over-budget must not chain");
	}
	// unprotected-branch (policy, pre-container)
	{
		const { deps: d, calls } = deps({ isDefaultBranchProtected: async () => false });
		await runJob(ghJob, d);
		assert.ok(!calls.includes("collect-chain"), "an unprotected branch must not chain");
	}
});

// ---- daily token cap (issue #25): check-BEFORE reserveBudget, record-AFTER the container ----

test("daily token cap refuses BEFORE reserveBudget when the day is over budget -- no job-count slot burned", async () => {
	// The token counter is preset over the cap; checkTokenCap runs before reserveBudget's INCR.
	const redis = fakeRedis(0, 2000);
	const { deps: d, calls } = deps({ redis, tokenCap: 1500 });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "daily-token-cap");
	assert.equal(r.budgetReserved, false, "a token-cap refusal consumes no job-count slot");
	assert.equal(redis.incrCalls, 0, "reserveBudget (job-count INCR) is never reached");
	assert.ok(!calls.includes("run-container"), "no container, no provider spend");
});

test("under the token cap: the run proceeds and records its spend AFTER the container", async () => {
	const recorded = [];
	const { deps: d } = deps({
		redis: fakeRedis(0, 500),
		tokenCap: 1_000_000,
		runContainer: async () => ({ code: 0, aborted: false, turns: 3, tokens: { input: 4000, output: 1000, total: 5000, cost: 0.1 } }),
		recordSpend: async (_redis, tokens) => (recorded.push(tokens), 5500),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(r.tokens, { input: 4000, output: 1000, total: 5000, cost: 0.1 }, "usage totals thread into the result");
	assert.deepEqual(recorded, [5000], "the job's total tokens are INCRBY'd into the daily counter after the run");
});

test("token spend is recorded even on a runner-policy exit -- the container still spent", async () => {
	const recorded = [];
	const { deps: d } = deps({
		tokenCap: 1_000_000,
		runContainer: async () => ({ code: 2, aborted: false, turns: 9, tokens: { total: 4000 } }),
		recordSpend: async (_redis, tokens) => recorded.push(tokens),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "runner-policy");
	assert.deepEqual(recorded, [4000], "a policy exit that ran a container is accounted, not free");
});

test("with the token cap disabled (null), the counter is never recorded", async () => {
	const recorded = [];
	const { deps: d } = deps({
		// tokenCap omitted => defaults to null
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: { total: 5000 } }),
		recordSpend: async (_redis, tokens) => recorded.push(tokens),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(recorded, [], "nothing reads the counter when the cap is off, so nothing writes it");
});

test("a Redis failure while recording token spend never fails a completed, paid job", async () => {
	const { deps: d } = deps({
		tokenCap: 1_000_000,
		runContainer: async () => ({ code: 0, aborted: false, turns: 2, tokens: { total: 5000 } }),
		recordSpend: async () => {
			throw new Error("valkey down");
		},
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed", "money is already spent -- a counter blip must not turn success into failure");
});

// --- the job image (issue #41): a host that cannot run the image must not pay to find out ---

test("a missing job image refuses BEFORE mint, prepare and reserveBudget -- nothing spent, no slot burned", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, imagePreflight: async () => ({ missing: "my-python:1.2.0" }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "job-image-missing");
	assert.equal(r.budgetReserved, false);
	assert.deepEqual([r.exitCode, r.turns, r.tokens], [null, null, null], "refused pre-container: no exit, turn or token count exists");
	// This gate outranks every other because it needs no credential, no network and no repo -- so a host
	// missing its image never mints a token it will not use or clones a repo it will not read.
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "no credential is minted for a job that cannot run");
	assert.ok(!calls.includes("prepare"), "no clone");
	assert.ok(!calls.includes("run-container"), "no container");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- a misspelled tag must not burn a cap slot");
	assert.ok(
		calls.some((c) => c.startsWith("comment:")),
		"the operator is told, by name, which image is missing",
	);
});

// --- the egress policy (issue #202): a host whose policy cannot serve a job must not pay to find out ---

test("an absent egress proxy refuses BEFORE reserveBudget -- and this gate is worth MORE than the image one", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, egressPreflight: async () => ({ proxyMissing: "pi-dispatch-egress-proxy" }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "egress-proxy-missing");
	assert.equal(r.budgetReserved, false);
	assert.deepEqual([r.exitCode, r.turns, r.tokens], [null, null, null]);
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "no credential for a job that cannot reach anything");
	assert.ok(!calls.includes("prepare"), "no clone");
	assert.ok(!calls.includes("run-container"), "no container");
	// The assertion this whole requirement exists for. WITHOUT this gate the container starts, the provider
	// is unreachable, the runner exits 1 -- the RETRYABLE class -- `attempts: 2` runs it again, and
	// releaseBudget refunds only `container-never-started`, which this is not. Two job-count slots per job,
	// neither refunded, on a schedule nobody is watching.
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- a down proxy must not burn two cap slots");
	assert.ok(
		calls.some((c) => c.startsWith("comment:")),
		"the operator is told which component is down and how to start it",
	);
});

test("a floor the docker endpoint does not meet refuses BEFORE reserveBudget, and says nothing about the endpoint publicly (#278)", async () => {
	const redis = fakeRedis();
	const logged = [];
	const texts = [];
	const { deps: d, calls } = deps({
		redis,
		observationPreflight: async () => ({ refused: true, message: "PI_BACKEND_FLOOR asks for ... tcp://10.1.2.3:2375 ..." }),
		comment: async (_j, t) => (texts.push(t), calls.push(`comment:${t.slice(0, 12)}`)),
		log: (event, fields) => logged.push([event, fields]),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "backend-floor-unobserved");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0, "no slot for a job whose credentials would cross a network the floor forbids");
	assert.ok(!calls.includes("run-container") && !calls.includes("prepare") && !calls.some((c) => c.startsWith("mint:")));
	assert.equal(texts.length, 1);
	assert.doesNotMatch(texts[0], /10\.1\.2\.3|tcp:/, "an internal endpoint never reaches a forge comment");
	assert.ok(logged.some(([e, f]) => e === "refused_backend_floor_unobserved" && /10\.1\.2\.3/.test(f.message)), "it reaches the operator's log");
});

test("a floor refusal's forge comment names each missed observation in fixed words, pinned to the closed list (#345)", async () => {
	assert.deepEqual(Object.keys(OBSERVATION_COMMENT), Object.keys(OBSERVATIONS), "one fixed reason per observation the table can name");
	const texts = [];
	const commentOn = (observations) => deps({ observationPreflight: async () => ({ refused: true, message: "PI_BACKEND_FLOOR asks for ... the daemon is Podman ... /etc/containers/mounts.conf", observations }), comment: async (_j, t) => texts.push(t), log: () => {} }).deps;
	await runJob(ghJob, commentOn([DAEMON_APPLIES_BOUNDS, RUNTIME_ADDS_NO_MOUNTS]));
	assert.ok(texts[0].includes(OBSERVATION_COMMENT[DAEMON_APPLIES_BOUNDS]) && texts[0].includes(OBSERVATION_COMMENT[RUNTIME_ADDS_NO_MOUNTS]), texts[0]);
	assert.doesNotMatch(texts[0], /docker CLI is not observed sending|Podman|mounts\.conf/, "neither the endpoint's reason nor the evidence reaches a forge comment");
	await runJob(ghJob, commentOn(undefined));
	assert.ok(texts[1].includes(OBSERVATION_COMMENT[DOCKER_ENDPOINT_LOCAL]), "a preflight that names no observation keeps the endpoint's words (#278)");
});

test("a floor refusal naming no known observation blames the docker endpoint on local ONLY (#354)", async () => {
	// The endpoint's sentence is right for `local`, whose preflight is the one that could refuse without naming what it
	// missed. Told to a job on another runtime it blames a CLI that job never touched.
	const texts = [];
	const run = (job, observations, blessedBackends) =>
		runJob(job, deps({ blessedBackends, observationPreflight: async () => ({ refused: true, message: "floor", observations }), comment: async (_j, t) => texts.push(t), log: () => {} }).deps);
	// A named non-local venue, and a deployment whose DEFAULT is non-local with a job naming none: both neutral.
	await run({ ...ghJob, backend: "podman" }, undefined, ["local", "podman"]);
	await run(ghJob, [], ["podman"]);
	for (const text of texts) {
		assert.ok(text.includes(OBSERVATION_COMMENT_UNNAMED), text);
		assert.ok(!text.includes(OBSERVATION_COMMENT[DOCKER_ENDPOINT_LOCAL]), "no docker CLI is blamed for a venue that has none");
	}
	// An observation this build has no words for is the neutral sentence on ANY venue, local included, never the
	// endpoint's by default.
	texts.length = 0;
	// (`podmanBoundsDelegated` was this line's example until issue #354 part 2 gave it words; a made-up name now.)
	await run(ghJob, ["someFutureObservation"], ["local"]);
	assert.ok(texts[0].includes(OBSERVATION_COMMENT_UNNAMED) && !texts[0].includes(OBSERVATION_COMMENT[DOCKER_ENDPOINT_LOCAL]), texts[0]);
	// A prototype key is not a known observation either.
	texts.length = 0;
	await run(ghJob, ["toString"], ["local"]);
	assert.ok(texts[0].includes(OBSERVATION_COMMENT_UNNAMED), texts[0]);
	// And the neutral sentence is not one of the closed list's, which stays pinned one-for-one.
	assert.ok(!Object.values(OBSERVATION_COMMENT).includes(OBSERVATION_COMMENT_UNNAMED));
});

test("the endpoint gate runs AHEAD of the image and egress preflights, which talk to the daemon it is about (#278)", async () => {
	// On a redirected CLI an unreachable daemon made the image inspect throw a retry, and a reachable one without
	// the image refused as job-image-missing: the right refusal lost behind the wrong one.
	const { deps: d } = deps({
		observationPreflight: async () => ({ refused: true, message: "floor" }),
		imagePreflight: async () => {
			throw new Error("the image inspect must not reach a daemon the floor refuses");
		},
		egressPreflight: async () => {
			throw new Error("nor the egress inspect");
		},
		log: () => {},
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "backend-floor-unobserved");
});

test("an endpoint that could not be read for a transient reason is retried, not refused (#278)", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, observationPreflight: async () => ({ unavailable: true, reason: "timeout" }) });
	await assert.rejects(() => runJob(ghJob, d), (err) => err instanceof InfraRetry);
	assert.equal(redis.incrCalls, 0);
});

test("the retry's words: docker's on the local venue, as they always were, and the runtime's on any other (#354)", async () => {
	// The message is the job_failed log line and BullMQ's failedReason, so the local venue's must not move.
	const { deps: local } = deps({ redis: fakeRedis(), observationPreflight: async () => ({ unavailable: true, reason: "timeout" }) });
	await assert.rejects(() => runJob(ghJob, local), (err) => err.message === "docker CLI or daemon unavailable, an observation the floor needs could not run");
	const { deps: far } = deps({ redis: fakeRedis(), blessedBackends: ["local", "far"], observationPreflight: async () => ({ unavailable: true, reason: "timeout" }) });
	await assert.rejects(() => runJob({ ...ghJob, backend: "far" }, far), (err) => err.message === "the container runtime or its CLI is unavailable, an observation the floor needs could not run");
	// A job naming no venue runs on the DEFAULT one, which need not be local.
	const { deps: farDefault } = deps({ redis: fakeRedis(), blessedBackends: ["far"], observationPreflight: async () => ({ unavailable: true, reason: "timeout" }) });
	assert.equal(ghJob.backend, undefined);
	await assert.rejects(() => runJob(ghJob, farDefault), (err) => err.message === "the container runtime or its CLI is unavailable, an observation the floor needs could not run");
});

test("a podman job's floor refusal names podman's own observations in fixed words, never docker's (#354)", async () => {
	const texts = [];
	const { deps: d } = deps({
		blessedBackends: ["local", "podman"],
		observationPreflight: async () => ({ refused: true, message: "floor ... /home/pdjob/.config/containers/mounts.conf ... unix:///run/user/1234/podman", observations: [PODMAN_BOUNDS_DELEGATED, PODMAN_ADDS_NO_MOUNTS, PODMAN_SERVICE_LOCAL] }),
		comment: async (_j, t) => texts.push(t),
		log: () => {},
	});
	const r = await runJob({ ...ghJob, backend: "podman" }, d);
	assert.equal(r.reason, "backend-floor-unobserved");
	for (const o of [PODMAN_BOUNDS_DELEGATED, PODMAN_ADDS_NO_MOUNTS, PODMAN_SERVICE_LOCAL]) assert.ok(texts[0].includes(OBSERVATION_COMMENT[o]), `${o}: ${texts[0]}`);
	assert.doesNotMatch(texts[0], /docker|mounts\.conf|\/home\/|unix:/, "no docker word, and none of the evidence, reaches a forge comment");
});

test("the podman bounds comment is true for either cause, controllers or no user manager, and names neither (#453)", () => {
	// Pinned whole: the observation misses when a controller is not delegated AND when no systemd user manager runs for
	// the account while podman info lists every controller, so a sentence blaming the controllers was false for the
	// second. The cause is evidence, and evidence stays in the operator's log.
	assert.equal(OBSERVATION_COMMENT[PODMAN_BOUNDS_DELEGATED], "the worker's rootless Podman is not observed applying a container's pid, memory and cpu bounds");
	assert.doesNotMatch(OBSERVATION_COMMENT[PODMAN_BOUNDS_DELEGATED], /controller|cgroupfs|systemd|manager|session/);
});

test("a proxy on its way somewhere is a retry that names the proxy and its state, never the runtime, and spends nothing (#453 gate 3)", async () => {
	const { deps: d, calls } = deps({ redis: fakeRedis(), egressPreflight: async () => ({ unavailable: "pi-dispatch-egress-proxy", state: "restarting" }) });
	await assert.rejects(runJob(ghJob, d), (err) => err instanceof InfraRetry && err.message === 'egress proxy "pi-dispatch-egress-proxy" is restarting, not running; the job is retried once, then failed');
	assert.ok(!calls.some((c) => c[0] === "incr"), "no budget reserved");
});

test("the image and egress retries name the venue's runtime: docker's words on local byte-identical, podman's on podman (#354)", async () => {
	// The message is the job_failed log line and BullMQ's failedReason. "docker unavailable" on a host with no docker
	// sends the operator after the wrong daemon.
	const retry = async (job, blessedBackends, gate) => {
		const { deps: d } = deps({ redis: fakeRedis(), blessedBackends, ...(gate === "image" ? { imagePreflight: async () => ({ unavailable: "pi-job:latest" }) } : { egressPreflight: async () => ({ unavailable: true }) }) });
		try {
			await runJob(job, d);
		} catch (err) {
			assert.ok(err instanceof InfraRetry, String(err));
			return err.message;
		}
		assert.fail("the gate must throw a retry");
	};
	assert.equal(await retry(ghJob, ["local"], "image"), "docker unavailable, image preflight could not run");
	assert.equal(await retry(ghJob, ["local"], "egress"), "docker unavailable, egress preflight could not run");
	assert.equal(await retry({ ...ghJob, backend: "podman" }, ["local", "podman"], "image"), "podman unavailable, image preflight could not run");
	assert.equal(await retry(ghJob, ["podman"], "egress"), "podman unavailable, egress preflight could not run", "the DEFAULT venue's runtime for a job naming none");
	assert.equal(await retry({ ...ghJob, backend: "far" }, ["local", "far"], "image"), "the container runtime is unavailable, image preflight could not run");
	assert.equal(await retry({ ...ghJob, backend: "toString" }, ["local", "toString"], "egress"), "the container runtime is unavailable, egress preflight could not run", "a prototype key is not a runtime");
});

test("an egress-proxy refusal on the podman venue names the rootless-podman remedy, not the docker compose profile (#354)", async () => {
	const texts = [];
	const run = async (job, blessedBackends, egress) => {
		const { deps: d } = deps({ blessedBackends, egressPreflight: async () => egress, comment: async (_j, t) => texts.push(t), log: () => {} });
		return runJob(job, d);
	};
	await run(ghJob, ["local"], { proxyMissing: "pi-dispatch-egress-proxy" });
	// Issue #480, PR #488's review: `pi-dispatch up` and only that. It works in a folder made without a clone and knows the
	// folder, where a compose line printed here would start a second Valkey in a folder /dispatch setup laid out.
	assert.ok(texts[0].includes("Start it with `pi-dispatch up` from the deployment folder, or set PI_EGRESS=0"), texts[0]);
	assert.doesNotMatch(texts[0], /docker compose/);
	const r = await run({ ...ghJob, backend: "podman" }, ["local", "podman"], { proxyStopped: "pi-dispatch-egress-proxy" });
	assert.equal(r.reason, "egress-proxy-stopped");
	assert.ok(texts[1].includes("Start it under the worker account's own rootless podman, on a named bridge network (docs/podman.md), or set PI_EGRESS=0"), texts[1]);
	assert.doesNotMatch(texts[1], /docker compose/);
	await run(ghJob, ["podman"], { proxyMissing: "p" });
	assert.match(texts[2], /rootless podman/, "the default venue's remedy for a job naming none");
	// PI_EGRESS_PROXY's own proxy: `up` never starts it, so the comment does not say it would (PR #488's review).
	await run(ghJob, ["local"], { proxyStopped: "my-squid" });
	assert.ok(texts[3].includes("PI_EGRESS_PROXY names your own proxy, which `pi-dispatch up` does not start: start my-squid yourself, or set PI_EGRESS=0"), texts[3]);
});

test("a proxy that exists but is STOPPED is its own reason, because the fix is a different one", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, egressPreflight: async () => ({ proxyStopped: "pi-dispatch-egress-proxy" }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "egress-proxy-stopped");
	assert.equal(redis.incrCalls, 0);
});

test("a docker daemon that will not answer the egress probe RETRIES, rather than refusing determinately", async () => {
	// The determinate/indeterminate split, and the direction matters in both. A refusal here would drop
	// real work on a daemon restart; a retry on a genuinely absent proxy would burn the second slot.
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, egressPreflight: async () => ({ unavailable: "pi-dispatch-egress-proxy" }) });
	await assert.rejects(() => runJob(ghJob, d), (e) => e.reason === "container-never-started");
	assert.equal(redis.incrCalls, 0, "still pre-reserve, so the refund path is a no-op and stays honest");
});

test("a deployment with no egress policy is unaffected: the default preflight admits every job", async () => {
	// The wired default and the real factory's unarmed return are the same shape, so a deployment that
	// never turned this on cannot be refused by a gate it does not use.
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis }); // no egressPreflight injected at all
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.ok(calls.includes("run-container"), "the job runs exactly as it did before this gate existed");
});

test("an image that cannot serve this job's forge refuses pre-spend, and names run.image as the fix", async () => {
	// Same money gate, a different cause: the image is PRESENT and says it ships no CLI for this forge.
	// Without this the job runs, finds no such command, and fails at step 3 inside a paid container -- on
	// every delivery, looking exactly like a bad agent run rather than a missing tool.
	const redis = fakeRedis();
	// The shared fake truncates comment text, so this test captures it whole -- the WORDING is the point
	// here, not merely that something was posted.
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		comment: async (_j, t) => posted.push(t),
		imagePreflight: async () => ({ forgeUnsupported: "pi-job:latest", kind: "azure", declared: ["github", "gitlab", "forgejo"] }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "job-image-forge-unsupported");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0, "a trigger that forgot run.image must not burn a cap slot to find out");
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "no credential is minted for a job that cannot run");
	assert.ok(!calls.includes("run-container"), "no container");
	assert.ok(posted[0]?.includes("run.image"), "the message names the likely cause, not the label that detected it");
	assert.ok(posted[0]?.includes("azure"), "and which forge it could not serve");
});

test("a missing job image is RETURNED, never thrown -- retrying cannot make a misspelled tag appear", async () => {
	// Throwing would make BullMQ retry and burn a SECOND slot on a determinate config fault. This is the
	// same policy-not-infra call CONST-RETRY-INFRA-ONLY makes for settings-overlay-invalid.
	const { deps: d } = deps({ imagePreflight: async () => ({ missing: "nope:1" }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy", "a determinate refusal returns");
});

test("an unreachable docker daemon at preflight THROWS InfraRetry (transient), not a policy refusal", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, imagePreflight: async () => ({ unavailable: "pi-job:latest" }) });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.reason === "container-never-started",
		"a daemon blip must be retried, not turned into a permanent refusal of a job whose image is fine",
	);
	assert.equal(redis.incrCalls, 0, "and it still burns no slot");
	assert.ok(!calls.includes("run-container"));
});

test("docker exits 125/126/127 throw container-never-started and RELEASE the slot", async () => {
	// docker never handed control to the runner in any of the three, so nothing was spent. These used to
	// fall to the unknown-exit branch, which KEPT the slot and retried -- burning a second one.
	for (const code of [125, 126, 127]) {
		const redis = fakeRedis();
		const { deps: d } = deps({ redis, runContainer: async () => ({ code, aborted: false }) });
		await assert.rejects(
			() => runJob(ghJob, d),
			(e) => e instanceof InfraRetry && e.reason === "container-never-started" && e.budgetReserved === false,
			`exit ${code} means the container never ran`,
		);
		assert.equal(redis.decrCalls, 1, `exit ${code} gives the slot back exactly once`);
	}
});

test("an unrecognised container exit still falls to the unknown-exit InfraRetry and KEEPS its slot", async () => {
	// Pins that the 125/126/127 case NARROWED `default:` rather than replacing it: a code we did not foresee
	// means the container may well have run and spent, so its slot stays reserved.
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, runContainer: async () => ({ code: 42, aborted: false }) });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && /unknown container exit 42/.test(e.message) && e.reason === CONTAINER_EXIT_UNKNOWN && e.budgetReserved === true,
	);
	assert.equal(redis.decrCalls, 0, "an unknown exit is not assumed to have spent nothing");
});

test("a CONTAINER exiting 3 is still unrecognised -- the wait participant's hold code is not shared", async () => {
	// Issue #230 gave exit 3 a meaning ("not yet, ask again later") for the WAIT PARTICIPANT only. That
	// widening is per-participant by construction, and this is the pin that keeps it so: a container has no
	// way to say "hold me", so a 3 from one is still a code we cannot reason about, still infra-retryable,
	// and still holding its budget slot. If this test ever goes green on a `policy` or a deferral, the
	// protocol amendment leaked into the classifier it promised not to touch.
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, runContainer: async () => ({ code: 3, aborted: false }) });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && /unknown container exit 3/.test(e.message) && e.reason === CONTAINER_EXIT_UNKNOWN && e.budgetReserved === true,
	);
	assert.equal(redis.decrCalls, 0, "and no refund, exactly as for any other unrecognised code");
});

test("a completed run promotes its transcript; a policy or infra exit does NOT", async () => {
	// Completed-only promotion is what keeps CONST-RETRY-INFRA-ONLY true: promote on every exit and a
	// retry inherits the failed attempt's residue, so attempt 2 stops being the same run as attempt 1.
	const calls = [];
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 42 } };
	const { deps: base } = deps({
		prepareWorkspace: async () => prepared,
		promoteSession: (s, opts) => {
			calls.push({ key: s.key, piVersion: opts.piVersion });
			return { promoted: true, reason: "promoted", bytes: 99 };
		},
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
	});

	const ok = await runJob(ghJob, { ...base, runContainer: async () => ({ code: 0, aborted: false, turns: 3, tokens: null, session: { resumed: true, reason: "resumed" } }) });
	assert.equal(ok.outcome, "completed");
	assert.deepEqual(calls, [{ key: "abc", piVersion: "0.80.7" }], "the promotion must carry the image's pi version, or the next run cannot tell whether the schema moved");
	assert.equal(ok.session.resumed, true);

	calls.length = 0;
	const policy = await runJob(ghJob, { ...base, runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" } }) });
	assert.equal(policy.outcome, "policy");
	assert.deepEqual(calls, [], "a policy exit must leave the canonical transcript byte-identical");

	calls.length = 0;
	await assert.rejects(() => runJob(ghJob, { ...base, runContainer: async () => ({ code: 1, aborted: false, turns: 1, tokens: null, session: null }) }));
	assert.deepEqual(calls, [], "an infra exit must not promote either -- the retry would otherwise continue rather than re-run");
});

test("a run that ended awaiting-input is completed, promoted with the key marked parked, and posts the one fixed comment (issue #625)", async () => {
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 42 } };
	const run = (job, exitReason) => {
		const promotions = [];
		const posted = [];
		const { deps: d } = deps({
			prepareWorkspace: async () => prepared,
			promoteSession: (_s, opts) => {
				promotions.push(opts.parked);
				return { promoted: true, reason: "promoted", bytes: 99 };
			},
			imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
			comment: async (_j, t) => posted.push(t),
			sessionsDir: "/srv/pi-sessions",
		});
		return runJob(job, { ...d, runContainer: async () => ({ code: 0, aborted: false, turns: 2, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason }) }).then((r) => ({ r, promotions, posted }));
	};
	const armed = { ...ghJob, resume: true, awaitInput: true };

	const parked = await run(armed, "awaiting-input");
	assert.equal(parked.r.outcome, "completed", "a parked run is a completed run, never retried (CONST-RETRY-INFRA-ONLY)");
	assert.equal(parked.r.reason, "awaiting-input");
	assert.deepEqual(parked.promotions, [true]);
	assert.deepEqual(parked.posted, [PARKED_COMMENT]);

	// A run that did not park is the completed run it always was: no reason, no mark, no comment.
	const done = await run(armed, null);
	assert.equal("reason" in done.r, false);
	assert.deepEqual(done.promotions, [false]);
	assert.deepEqual(done.posted, []);

	// A line that claims a park on a job that was never offered the tool is ignored.
	const unarmed = await run({ ...ghJob, resume: true }, "awaiting-input");
	assert.equal("reason" in unarmed.r, false);
	assert.deepEqual(unarmed.promotions, [false]);
	assert.deepEqual(unarmed.posted, []);
});

test("a phrase-free reply runs only on a parked key: otherwise refused before any spend, silently, and the stale marker cleared (issue #625)", async () => {
	const job = { ...ghJob, target: { type: "issue", number: 7 }, resume: true, parkedReply: true };
	const labels = [];
	const posted = [];
	const { deps: d, calls } = deps({
		isParked: () => false,
		parkedLabel: async (_j, on) => labels.push(on),
		comment: async (_j, t) => posted.push(t),
		sessionsDir: "/srv/pi-sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
	});
	const r = await runJob(job, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "not-parked");
	assert.equal(r.budgetReserved, false);
	assert.equal(calls.some((c) => c.startsWith("mint:")), false, "decided before the mint");
	assert.equal(calls.includes("run-container"), false);
	assert.deepEqual(labels, [false], "the stale marker is cleared");
	assert.deepEqual(posted, [], "no comment: the person was talking to people");

	// Parked: it runs, and a run that does not park again clears the marker.
	const ran = [];
	const { deps: ok } = deps({
		isParked: () => true,
		parkedLabel: async (_j, on) => ran.push(on),
		sessionsDir: "/srv/pi-sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
	});
	const done = await runJob(job, ok);
	assert.equal(done.outcome, "completed");
	assert.deepEqual(ran, [false]);
});

// What the receiver makes of a phrase comment while the comment automation is switched off (issue #1359, off-comment.mjs).
test("a reply with the phrase starts nothing where no run waits, says why, and leaves the marker alone (issue #1359)", async () => {
	const spoke = { ...ghJob, target: { type: "issue", number: 7 }, resume: true, parkedReply: true, trigger: { matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi option B" } } };
	const run = async (job, over = {}) => {
		const seen = [];
		const { deps: d, calls } = deps({
			isParked: () => false,
			parkedLabel: async (_j, on) => seen.push(["label", on]),
			comment: async (_j, t) => seen.push(["comment", t]),
			sessionsDir: "/srv/pi-sessions",
			imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
			prepareWorkspace: async (j) => (calls.push("prepare"), { workspaceDir: "/w", jobDir: "/j", session: j.resume ? { key: "k1", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } : null }),
			...over,
		});
		return { r: await runJob(job, d), seen, spent: calls.filter((c) => /^(mint|branch|prepare|run-container)/.test(c)), incr: d.redis.incrCalls };
	};
	const said = [["comment", REFUSAL_COMMENTS["automation-off"]]];
	const none = await run(spoke);
	assert.deepEqual([none.r.outcome, none.r.reason, none.r.budgetReserved, none.seen, none.spent], ["policy", "automation-off", false, said, []]);
	assert.equal((await run(spoke, { isParked: () => true })).r.outcome, "completed", "a run that waits there goes on with it");
	// A command takes no session, so nothing it could go on with waits, whatever the item's key says. Nor does a rule that does not
	// resume: the key is the item's branch alone, so ANOTHER automation's run that waits there reads as parked, and the job
	// would be a fresh paid run beside it.
	for (const job of [{ ...spoke, resume: undefined, command: "tidy" }, { ...spoke, resume: undefined }]) {
		const beside = await run(job, { isParked: () => true });
		assert.deepEqual([beside.r.reason, beside.seen, beside.spent], ["automation-off", said, []], JSON.stringify(job.command));
	}
	// A run waits and its session cannot be resumed (too old, another venue): a fresh start in its place is a start too.
	const cold = { isParked: () => true, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "k1", hostDir: "/j/session", resume: false, reason: "too-old", bytes: null } }) };
	const stale = await run(spoke, cold);
	assert.deepEqual([stale.r.reason, stale.r.budgetReserved, stale.seen, stale.spent.includes("run-container"), stale.incr], ["automation-off", false, said, false, 0]);
	const plain = { ...spoke, trigger: { ...spoke.trigger, comment: { body: "option B" } } };
	assert.equal((await run(plain, { ...cold, checkSwitchedOff: async () => ({ ok: true, off: true }) })).r.reason, "automation-off", "nor one without the phrase");
	assert.equal((await run(plain, cold)).r.outcome, "completed", "while it is on, a reply starts afresh there as it always did");
	assert.equal((await run({ ...spoke, recoveryOf: "gh-1" }, cold)).r.reason === "automation-off", false, "a recovery brings its own conversation");
	// An operator's answer that happens to hold the phrase is the console's, and is refused as one.
	assert.equal((await run({ ...spoke, console: { by: "operator" } })).r.reason, "not-parked");

	// On a pull request the session is named by its head branch, so it is asked after the mint, and before anything else.
	const pull = { ...spoke, target: { type: "pull_request", number: 9 } };
	const head = { headRef: "pi/issue-7", headRepo: "org/repo" };
	const onHead = (_job, resolved) => resolved?.headRef === "pi/issue-7";
	const forge = (answer) => ({ isParked: onHead, resolvePullRequestHead: async (_job, token) => { assert.equal(token, "tok"); if (answer instanceof Error) throw answer; return answer; } });
	assert.equal((await run(pull, forge(head))).r.outcome, "completed");
	for (const answer of [{ headRef: "other", headRepo: "org/repo" }, null, Object.assign(new Error("gone"), { status: 404 })]) {
		const refused = await run(pull, forge(answer));
		assert.deepEqual([refused.r.reason, refused.r.budgetReserved, refused.seen, refused.spent, refused.incr], ["automation-off", false, said, ["mint:org/repo"], 0], String(answer));
	}
	await assert.rejects(run(pull, forge(Object.assign(new Error("bad gateway"), { status: 502 }))), (e) => e instanceof InfraRetry, "a forge that did not answer is asked again");
	// One that decided an approval there goes on with that request's own session, whatever else the branch holds.
	const asked = { requestId: "r1", sessionKey: "k1" };
	const approved = await run({ ...pull, trigger: { ...pull.trigger, deliveryId: "d-1" } }, { ...forge({ headRef: "other", headRepo: "org/repo" }), approvalRuntime: { before: async () => ({ ok: true, request: asked }), finish: async () => ({ ok: true, request: asked }) }, prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "k1", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }) });
	assert.notEqual(approved.r.reason, "automation-off", JSON.stringify(approved.r));
	assert.ok(approved.spent.includes("run-container"), JSON.stringify(approved.r));
	// One that keeps no session has no key to ask for: refused without a token.
	assert.deepEqual((await run({ ...pull, resume: undefined }, forge(head))).spent, []);
});

test("over the real session store: a comment while its automation is off resumes the run that waits on the item, or starts nothing (issue #1359)", async () => {
	const root = tempDir("processor-off-reply-");
	const sessionsDir = join(root, "sessions");
	mkdirSync(sessionsDir);
	// The store holds its clock against the files' own times, which the disk writes: so its clock here is the disk's (issue #284).
	const at = statSync(sessionsDir).mtimeMs;
	const store = makeSessionStore({ sessionsDir, ttlDays: 14, maxBytes: 1_000_000, maxAgeDays: 0, maxResumeChain: 0, maxContextPct: null, defaultBackend: "local", now: () => at });
	const stage = (job) => { const jobDir = mkdtempSync(join(root, "job-")); return { workspaceDir: "/w", jobDir, session: job.resume === true ? store.resolveSession(job, { jobDir, piVersion: "1.7.0" }) : null }; };
	// Another automation's run, started by a label, that keeps its session and waits for an answer.
	const item = { ...ghJob, target: { type: "issue", number: 7 } };
	const waits = stage({ ...item, resume: true }).session;
	writeFileSync(join(waits.hostDir, "current.jsonl"), `${JSON.stringify({ type: "session", version: 3, id: "s-1", cwd: "/workspace" })}\n`);
	assert.equal(store.promoteSession(waits, { piVersion: "1.7.0", parked: true }).promoted, true);
	const reply = (resume) => ({ ...item, flow: "planner", ...(resume && { resume }), parkedReply: true, trigger: { deliveryId: "d-1", matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi option B" } } });
	const run = async (job) => {
		let seen = null;
		const { deps: d } = deps({ isParked: store.isParked, comment: async () => {}, sessionsDir, imagePreflight: async () => ({ ok: true, piVersion: "1.7.0" }), prepareWorkspace: async (j) => stage(j), runContainer: async ({ prepared }) => { seen = prepared.session; return { code: 0, aborted: false }; } });
		return { r: await runJob(job, d), seen };
	};
	const fresh = await run(reply(false));
	assert.deepEqual([fresh.r.reason, fresh.seen], ["automation-off", null], "its rule keeps no session, so it would be a second run beside the one that waits");
	const went = await run(reply(true));
	assert.deepEqual([went.r.outcome, went.seen?.resume, went.seen?.key], ["completed", true, waits.key], "the very session that waits");
});

test("a comment an earlier receiver queued after the switch goes on with what waits for it, as this release's own reply does (issue #1359)", async () => {
	const refused = { checkSwitchedOff: async () => ({ refused: true }) };
	const spoke = { ...ghJob, target: { type: "issue", number: 7 }, resume: true, trigger: { deliveryId: "d-1", matched: { index: 0, type: "comment", phrase: "@pi" }, comment: { body: "@pi /approve" } } };
	const run = async (job, over) => {
		const posted = [];
		const { deps: d, calls } = deps({ isParked: () => false, comment: async (_j, t) => posted.push(t), sessionsDir: "/srv/pi-sessions", imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }), prepareWorkspace: async () => ({ workspaceDir: "/w", jobDir: "/j", session: { key: "k1", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }), ...refused, ...over });
		return { r: await runJob(job, d), posted, ran: calls.includes("run-container") };
	};
	assert.deepEqual([(await run(spoke)).r.reason, (await run(spoke)).posted], ["automation-off", [REFUSAL_COMMENTS["automation-off"]]], "nothing waits: a start");
	assert.equal((await run(spoke, { isParked: () => true })).ran, true, "its parked run");
	assert.equal((await run({ ...spoke, resume: undefined }, { isParked: () => true })).r.reason, "automation-off", "another automation's parked run, which it would start beside");
	// The decision is made and the request is claimed before this gate: refused here, it would be used up and nothing go on.
	const ended = [];
	const approval = { before: async () => ({ ok: true, request: { requestId: "r1", sessionKey: "k1" } }), finish: async (x) => (ended.push(x.requestId), { ok: true, request: {} }) };
	const approved = await run(spoke, { approvalRuntime: approval });
	assert.deepEqual([approved.ran, approved.r.reason, ended], [true, undefined, ["r1"]]);
	// A label is nobody's reply.
	const labelled = { ...spoke, trigger: { deliveryId: "d-2", matched: { index: 0, type: "label", label: "pi:fix" } } };
	assert.equal((await run(labelled, { isParked: () => true })).r.reason, "automation-off");
});

test("a parked run sets the marker, and its comment says how to continue by target", async () => {
	const labels = [];
	const posted = [];
	const { deps: d } = deps({
		prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }),
		promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1 }),
		parkedLabel: async (_j, on) => labels.push(on),
		comment: async (_j, t) => posted.push(t),
		sessionsDir: "/srv/pi-sessions",
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason: "awaiting-input" }),
	});
	await runJob({ ...ghJob, target: { type: "issue", number: 7 }, resume: true, awaitInput: true }, d);
	assert.deepEqual(labels, [true]);
	assert.deepEqual(posted, [PARKED_COMMENT]);
	assert.equal(parkedComment({ type: "pull_request", number: 9 }), PARKED_COMMENT_PR, "a pull request's reply keeps the phrase");
	assert.notEqual(PARKED_COMMENT, PARKED_COMMENT_PR);
});

test("the park sequence: promote, marker on, release the window, take the held replies, comment; a resumed park too, and only a park (DES-AWAIT-INPUT-ENDS-THE-JOB, issue #638)", async () => {
	const run = async (job, exitReason, releaseParkedWindow, takeHeldReplies) => {
		const order = [];
		const posted = [];
		const { deps: d } = deps({
			prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 1 } }),
			promoteSession: (_s, opts) => (order.push(`promote:${opts.parked}`), { promoted: true, reason: "promoted", bytes: 1 }),
			parkedLabel: async (_j, on) => order.push(`label:${on}`),
			comment: async (_j, text) => (order.push("comment"), posted.push(text)),
			isParked: () => true,
			sessionsDir: "/srv/pi-sessions",
			imagePreflight: async () => ({ ok: true, piVersion: "0.80.7", capabilities: ["awaitInput"] }),
			runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, exitReason }),
			releaseParkedWindow: releaseParkedWindow ?? (async () => order.push("release")),
			takeHeldReplies: takeHeldReplies ?? (async () => (order.push("take"), null)),
		});
		const r = await runJob(job, d);
		return { r, order, posted };
	};
	const armed = { ...ghJob, target: { type: "issue", number: 7 }, resume: true, awaitInput: true };

	// The marker BEFORE the release: a phrase-free reply in between routes as a parked reply, meets the window this run
	// still holds and is held for the take, so no reply slips past both. The comment LAST: it invites an answer.
	const first = await run(armed, "awaiting-input");
	assert.deepEqual(first.order, ["promote:true", "label:true", "release", "take", "comment"]);
	assert.deepEqual(first.posted, [PARKED_COMMENT], "nothing taken: the parked comment exactly as before");

	// A held reply taken as the answer: the comment says the run continues, never "Reply here", and the marker stays on.
	const took = await run(armed, "awaiting-input", undefined, async () => ({ resumed: 1, answered: 0, dropped: 0 }));
	assert.deepEqual(took.posted, [HELD_TAKEN_COMMENT]);
	assert.equal(took.order.includes("label:false"), false);
	// Another job the window showed already holds the answer (it got in between the release and the take): the run has its
	// resumed job, so "Reply here" would invite a second answer to an answered question (review round 2).
	const other = await run(armed, "awaiting-input", undefined, async () => ({ resumed: 0, answered: 1, dropped: 0, taken: "other" }));
	assert.deepEqual(other.posted, [HELD_TAKEN_COMMENT]);
	const declined = await run(armed, "awaiting-input", undefined, async () => ({ resumed: 0, answered: 1, dropped: 0 }));
	assert.deepEqual(declined.posted, [PARKED_COMMENT], "a take that started nothing leaves the parked comment");
	const throwing = await run(armed, "awaiting-input", undefined, async () => {
		throw new Error("x");
	});
	assert.deepEqual(throwing.posted, [PARKED_COMMENT], "a take that throws costs nothing");

	// The answer's own run parks again: the same path, so its window closes too, or the second answer is swallowed.
	const again = await run({ ...armed, parkedReply: true }, "awaiting-input");
	assert.deepEqual(again.order, ["promote:true", "label:true", "release", "take", "comment"]);

	// A run that did not park keeps its window: coalescing rapid duplicates is what the window is for.
	const done = await run(armed, null);
	assert.equal(done.order.includes("release"), false);
	assert.equal(done.order.includes("take"), false, "only a park takes held replies; the final settle drops them");
	const unarmed = await run({ ...armed, awaitInput: undefined }, "awaiting-input");
	assert.equal(unarmed.order.includes("release"), false, "a park line on a job never offered the tool is ignored");

	// Fail open: a seam that throws anyway costs neither the comment nor the marker, and the run stays completed.
	const faulty = await run(armed, "awaiting-input", async () => {
		throw new Error("valkey went away");
	});
	assert.equal(faulty.r.outcome, "completed");
	assert.deepEqual(faulty.order, ["promote:true", "label:true", "take", "comment"]);
});

test("PARKED_COMMENT is fixed, path-free and carries no model text", () => {
	assert.equal(typeof PARKED_COMMENT, "string");
	assert.doesNotMatch(PARKED_COMMENT, /\/|\$\{/);
});

test("the record's session merges host intent with what the container actually did", async () => {
	// Both halves, because either alone lies. A host that staged a transcript while the runner reports
	// resumed:false is a degrade, and with one number it is indistinguishable from an ordinary cold start.
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 7 } };
	const { deps: d } = deps({ prepareWorkspace: async () => prepared, imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }) });

	const degraded = await runJob(ghJob, { ...d, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "unparseable" } }) });
	assert.equal(degraded.session.resumed, false, "the runner observed the outcome, so its verdict wins");
	assert.equal(degraded.session.reason, "unparseable");

	// PII-free by construction: a boolean, a fixed enum, an integer. No key, no branch, no path.
	assert.deepEqual(Object.keys(degraded.session).sort(), ["bytes", "reason", "resumed"]);
	// The KEY and the branch name must never reach the record: its PII-free-by-construction property
	// rests on holding no attacker-chosen string, and a branch name is exactly that.
	assert.equal("key" in degraded.session, false);
	assert.equal(JSON.stringify(degraded.session).includes(prepared.session.key), false);
});

test("the promotion carries the container's context reading, or the bound it feeds can never fire", async () => {
	// The join between the two halves of the context bound, and it was unpinned: the runner's emit and the
	// store's gate each had tests, while the one line that carries the number between them had none, so
	// deleting it left the whole suite green and the knob permanently inert on a wired worker.
	// deepEqual on the OPTIONS OBJECT, not a property probe, so a dropped key and a stray one both fail.
	const calls = [];
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "abc", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 42 } };
	const { deps: base } = deps({
		prepareWorkspace: async () => prepared,
		promoteSession: (s, opts) => {
			calls.push(opts);
			return { promoted: true, reason: "promoted", bytes: 99 };
		},
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
	});

	await runJob(ghJob, {
		...base,
		runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, context: { tokens: 5000, window: 200000 } }),
	});
	assert.deepEqual(calls, [{ piVersion: "0.80.7", context: { tokens: 5000, window: 200000 }, parked: false }]);

	// A container that reported none passes null through rather than omitting the key, so the store's
	// "leave the last real reading alone" branch is reached rather than its "no key" one.
	calls.length = 0;
	await runJob(ghJob, { ...base, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: true, reason: "resumed" }, context: null }) });
	assert.deepEqual(calls, [{ piVersion: "0.80.7", context: null, parked: false }]);
});

test("a host gate that refused outranks the runner's absent, so the record names WHICH gate", async () => {
	// The repair. A refused read stages a 0-byte file rather than nothing, the container is handed it
	// either way, and pi opens it and finds no messages -- so the runner reports `absent` on EVERY host
	// refusal. While that won, `expired` and `pi-version-changed` reached no completed record at all and
	// docs/sessions.md's promise that every cold start is nameable in the record was false for them.
	// The LIMIT of this loop, since it reads like coverage of the store: it proves the PRECEDENCE rule holds
	// for each token, not that the store can produce any of them. That is session-store.test.mjs's job.
	for (const token of ["expired", "conversation-too-old", "compaction-summary-empty", "venue-changed", "pi-version-changed", "transcript-replaced", "too-large", "not-a-regular-file", "key-not-a-directory", "unparseable"]) {
		const prepared = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: false, reason: token, bytes: null } };
		const { deps: d } = deps({
			prepareWorkspace: async () => prepared,
			imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
			promoteSession: () => ({ promoted: true, reason: "promoted", bytes: 1234 }),
		});
		const r = await runJob(ghJob, { ...d, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "absent" } }) });
		assert.equal(r.outcome, "completed");
		assert.equal(r.session.reason, token, `a completed run must name the gate that refused, not the container's restatement of it`);
		assert.equal(r.session.resumed, false);
	}

	// Not exit-code specific: a policy exit masked it identically before the repair.
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: false, reason: "expired", bytes: null } };
	const { deps: d } = deps({ prepareWorkspace: async () => prepared, imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }) });
	const policy = await runJob(ghJob, { ...d, runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "absent" } }) });
	assert.equal(policy.session.reason, "expired");
});

test("the override is narrow: a staged transcript the runner would not resume still reports the runner", async () => {
	// The disagreement this object exists to show. The host resolved a real transcript (resume:true) and
	// the container found nothing usable in it -- a corrupt file, a degrade -- and collapsing that into the
	// host's cheerful `resumed` would hide the one event worth seeing.
	const prepared = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: true, reason: "resumed", bytes: 7 } };
	const { deps: d } = deps({ prepareWorkspace: async () => prepared, imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }) });

	const disagree = await runJob(ghJob, { ...d, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "absent" } }) });
	assert.equal(disagree.session.reason, "absent", "host said resume, runner says absent: that is the degrade, not a gate");
	assert.equal(disagree.session.resumed, false);

	// The other half of "narrow": the override is keyed on the runner's token being exactly `absent`. A
	// host gate that refused AND a runner that quarantined the file it was handed is a mount fault worth
	// seeing, and a wider override would report the gate and hide it.
	const refused = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: false, reason: "expired", bytes: null } };
	const { deps: q } = deps({ prepareWorkspace: async () => refused, imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }) });
	const quarantined = await runJob(ghJob, { ...q, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "unparseable" } }) });
	assert.equal(quarantined.session.reason, "unparseable", "the runner saw something the host could not, so it keeps the line");

	// And a refused PROMOTION still outranks both, because it says why the NEXT run will cold start.
	const refusedPrepared = { workspace: "/w", jobDir: "/j", session: { key: "k", hostDir: "/j/session", resume: false, reason: "expired", bytes: null } };
	const { deps: locked } = deps({
		prepareWorkspace: async () => refusedPrepared,
		imagePreflight: async () => ({ ok: true, piVersion: "0.80.7" }),
		promoteSession: () => ({ promoted: false, reason: "locked" }),
	});
	const r = await runJob(ghJob, { ...locked, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: { resumed: false, reason: "absent" } }) });
	assert.equal(r.session.reason, "locked");
});

test("a job with no session records session:null and never calls the store", async () => {
	let promoted = 0;
	const { deps: d } = deps({ prepareWorkspace: async () => ({ workspace: "/w", jobDir: "/j" }), promoteSession: () => { promoted += 1; return null; } });
	const r = await runJob(ghJob, { ...d, runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, session: null }) });
	assert.equal(r.session, null, "an unarmed job's record must look exactly as it did before this feature");
	assert.equal(promoted, 0);
});

// ---- REQ-RESUMABLE-SESSION's ONE fail-CLOSED case. Every other outcome in that feature degrades to a
// ---- named cold start; an armed trigger with no store to persist into is a pre-spend policy refusal,
// ---- because the alternative is a green run that persisted nothing and looked like it worked.

const armedJob = { ...ghJob, resume: true };

test("an armed run.resume with PI_SESSIONS_DIR unset refuses BEFORE the mint, the clone and the budget", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, sessionsDir: null });
	const r = await runJob(armedJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "sessions-dir-unset");
	assert.equal(r.budgetReserved, false, "refused pre-reserve, so no daily slot was consumed");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- the gate is free by construction");
	assert.equal(redis.decrCalls, 0, "and with nothing reserved there is nothing to give back");
	// The refusal comment is the ONLY side effect: no mint (no credential created to be discarded), no
	// branch-check API call, no clone, no container -- and no cleanup, because nothing was prepared.
	assert.deepEqual(calls, ["comment:Refused: thi"]);
	// Attribution rides even a pre-container refusal (INT-RUN-HISTORY-FILE-CONTRACT); no ledger exists.
	assert.equal(r.provider, "anthropic");
	assert.equal(r.model, "m");
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.tokens, null);
	assert.equal("usage" in r, false, "nothing ran, so there is no ledger key");
	// RETURNED, never thrown: this await resolving IS the not-retried assertion. An unset environment
	// variable is determinate, and BullMQ retrying it would refuse identically N times (CONST-RETRY-INFRA-ONLY).
});

test("the same armed job proceeds untouched once a session store is configured", async () => {
	const { deps: d, calls } = deps({ sessionsDir: "/srv/pi-sessions" });
	const r = await runJob(armedJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(
		calls,
		["mint:org/repo", "branch-check", "prepare", "run-container", "collect-chain", "cleanup"],
		"the gate is the only thing run.resume changes in this file -- same order as the unarmed happy path",
	);
});

test("resume:false and an absent resume never reach the gate, store or no store", async () => {
	// Strict `=== true`, the same test prepare-github.mjs uses to decide whether to resolve a session at
	// all. Absent and false are today's behaviour exactly, and refusing either would refuse a job that
	// asked for nothing.
	for (const job of [{ ...ghJob, resume: false }, ghJob]) {
		const { deps: d, calls } = deps({ sessionsDir: null });
		const r = await runJob(job, d);
		assert.equal(r.outcome, "completed", `resume=${JSON.stringify(job.resume)} must not be refused`);
		assert.ok(calls.includes("run-container"));
	}
});

test("the gate is kind-agnostic: an armed LOCAL job refuses on the same terms", async () => {
	// No local job can arm the flag today -- triggers.mjs refuses run.resume on a cron trigger, and a CLI
	// or chained job has no trigger entry that could set it. The gate covers the kind anyway, because a
	// gate written as an enumeration of kinds is a gate the next kind skips silently.
	const { deps: d, calls } = deps({ sessionsDir: null });
	const r = await runJob({ kind: "local", folder: "/home/sam/proj", resume: true, provider: "anthropic", model: "m" }, d);
	assert.equal(r.reason, "sessions-dir-unset");
	assert.equal(r.budgetReserved, false);
	assert.ok(!calls.includes("run-container"));
});

test("the sessionsDir default is the PI_SESSIONS_DIR read, so an unpassed dep cannot false-refuse", async () => {
	// Load-bearing choice: a bare `null` default would refuse EVERY armed job under a wiring that omits the
	// key, and that false refusal is indistinguishable from the true one. config.mjs derives its own
	// `sessionsDir` from this same variable (`env.PI_SESSIONS_DIR || null`), so the two cannot disagree.
	const saved = process.env.PI_SESSIONS_DIR;
	try {
		process.env.PI_SESSIONS_DIR = "/srv/pi-sessions";
		const { deps: withStore } = deps(); // deliberately no sessionsDir key
		assert.equal((await runJob(armedJob, withStore)).outcome, "completed", "a configured store must admit the job with no wiring change");
		delete process.env.PI_SESSIONS_DIR;
		const { deps: noStore } = deps();
		assert.equal((await runJob(armedJob, noStore)).reason, "sessions-dir-unset", "and an unset variable is the real refusal");
	} finally {
		if (saved === undefined) delete process.env.PI_SESSIONS_DIR;
		else process.env.PI_SESSIONS_DIR = saved;
	}
});

// ---- per-(provider,model) usage ledger (INT-RUN-HISTORY-FILE-CONTRACT): the exit line's rebuilt
// ---- `usage` block and the host-effective provider/model thread through results AND throws.

/** A minimal valid rebuilt ledger, as the sink would hand it back after parseExitUsage. */
const LEDGER = { v: 1, piAi: "0.80.7", truncated: 0, models: [{ provider: "anthropic", model: "claude-x", calls: 1, input: 10, output: 5, cacheRead: 0, cacheWrite: 0, cacheWrite1h: 0, reasoning: 0, total: 15, cost: 0.01, unpriced: 0 }] };

test("a completed run's result carries the host-effective provider/model and the container's usage block", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 0, aborted: false, turns: 2, tokens: { total: 15 }, usage: LEDGER }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	// runJob's `job` IS the effectiveJob, so these are the overlay-resolved dispatch facts -- what the
	// HOST ran with -- never anything the container printed.
	assert.equal(r.provider, "anthropic");
	assert.equal(r.model, "m");
	assert.deepEqual(r.usage, LEDGER);
});

test("a runner-policy exit carries the ledger too -- a policy container still spent real money", async () => {
	const { deps: d } = deps({ runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: { total: 15 }, usage: LEDGER }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "runner-policy");
	assert.deepEqual(r.usage, LEDGER);
	assert.equal(r.provider, "anthropic");
	assert.equal(r.model, "m");
});

test("a pre-container policy refusal carries provider/model but NO usage key", async () => {
	const { deps: d } = deps({ isDefaultBranchProtected: async () => false });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "unprotected-branch");
	assert.equal(r.provider, "anthropic", "even a refusal attributes which (provider, model) it was dispatched for");
	assert.equal(r.model, "m");
	assert.equal("usage" in r, false, "no container ran, so no ledger key exists -- buildRecord defaults the field null");
});

test("an exit-1 infra throw preserves usage, provider, model AND session on the InfraRetry", async () => {
	// The session half pins the latent-drop repair: the EXIT_INFRA throw always PASSED session, but the
	// InfraRetry constructor never read it, so every infra-retry record stored session:null and a degrade
	// seen only on a retried attempt vanished. The ledger fields joining the constructor is what surfaced it.
	const { deps: d } = deps({
		runContainer: async () => ({ code: 1, aborted: false, turns: 4, tokens: { total: 15 }, session: { resumed: true, reason: "resumed" }, usage: LEDGER }),
	});
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) =>
			e instanceof InfraRetry &&
			e.provider === "anthropic" &&
			e.model === "m" &&
			JSON.stringify(e.usage) === JSON.stringify(LEDGER) &&
			e.session?.resumed === true &&
			e.session?.reason === "resumed",
	);
});

test("a replica job on an image that does not declare replica support refuses pre-spend, pre-reserve", async () => {
	// The stale-image gate (REQ-REPLICA-RUNS). The image is PRESENT and its baked guardrails predate the
	// feature, so rule 3 still hard-codes `pi/issue-<n>` as a SYSTEM rule and would override the user prompt
	// naming `-r2`. Both replicas converge on one branch: nothing errors, and the operator pays twice for
	// one pull request. Determinate, so a refusal and not a retry.
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		comment: async (_j, t) => posted.push(t),
		imagePreflight: async () => ({ replicaUnsupported: "pi-job:stale", declared: [] }),
	});
	const r = await runJob({ ...ghJob, replica: 2, replicas: 2 }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "job-image-replicas-unsupported");
	assert.equal(r.budgetReserved, false);
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.tokens, null);
	assert.equal(redis.incrCalls, 0, "a stale image must not burn a cap slot to find out");
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "no credential is minted for a job that cannot run correctly");
	assert.ok(!calls.includes("run-container"), "no container -- this is the whole point of a pre-spend gate");
	assert.ok(posted[0]?.includes("dev.pi-dispatch.capabilities"), "the message names the label so it can be grepped for");
	assert.ok(posted[0]?.includes("Rebuild"), "and names the fix, not merely the symptom");
});

test("a command job on an image that does not declare command support refuses pre-spend, pre-reserve", async () => {
	// The replica gate's twin (issue #189). The image is PRESENT but its runner predates run.command: it
	// reads no PI_COMMAND, so the bare `/name args` prompt reaches the model as prose -- no handler, an
	// improvised run, a clean exit 0 the queue records as success. The runner-side refusal
	// (command-unregistered) does not exist on such an image, which is why the host refuses first.
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		comment: async (_j, t) => posted.push(t),
		imagePreflight: async () => ({ commandUnsupported: "pi-job:stale", declared: [] }),
	});
	const r = await runJob({ kind: "local", folder: "/proj", command: "wf run", provider: "anthropic", model: "m", maxTurns: 5 }, d);
	assert.equal(r.outcome, "policy", "a policy RETURN, never a throw -- determinate refusals do not retry");
	assert.equal(r.reason, "job-image-commands-unsupported");
	assert.equal(r.budgetReserved, false);
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.tokens, null);
	assert.equal(redis.incrCalls, 0, "a stale image must not burn a cap slot to find out");
	assert.ok(!calls.includes("prepare"), "no clone for a job that cannot run correctly");
	assert.ok(!calls.includes("run-container"), "no container -- this is the whole point of a pre-spend gate");
	assert.ok(posted[0]?.includes("dev.pi-dispatch.capabilities"), "the message names the label so it can be grepped for");
	assert.ok(posted[0]?.includes("Rebuild"), "and names the fix, not merely the symptom");
});

test("a job carrying exclusions on an image that does not declare exclude-tools support refuses pre-spend, pre-reserve", async () => {
	// The command gate's twin (issue #291), guarding the quietest stale-image failure of the three: a
	// runner that predates run.excludeTools reads no PI_EXCLUDE_TOOLS, so a "read-only" trigger's job
	// runs with a working editor and shell and records a clean exit -- a permission quietly not enforced,
	// which is why the host refuses before anything is spent rather than letting the container fail open.
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		comment: async (_j, t) => posted.push(t),
		imagePreflight: async () => ({ excludeToolsUnsupported: "pi-job:stale", declared: [] }),
	});
	const r = await runJob({ kind: "local", folder: "/proj", flow: "f", task: "t", excludeTools: ["bash", "edit"], provider: "anthropic", model: "m", maxTurns: 5 }, d);
	assert.equal(r.outcome, "policy", "a policy RETURN, never a throw -- determinate refusals do not retry");
	assert.equal(r.reason, "job-image-exclude-tools-unsupported");
	assert.equal(r.budgetReserved, false);
	assert.equal(r.exitCode, null);
	assert.equal(r.turns, null);
	assert.equal(r.tokens, null);
	assert.equal(redis.incrCalls, 0, "a stale image must not burn a cap slot to find out");
	assert.ok(!calls.includes("prepare"), "no clone for a job that would fail open");
	assert.ok(!calls.includes("run-container"), "no container -- this is the whole point of a pre-spend gate");
	assert.ok(posted[0]?.includes("dev.pi-dispatch.capabilities"), "the message names the label so it can be grepped for");
	assert.ok(posted[0]?.includes("Rebuild"), "and names the fix, not merely the symptom");
});

test("a job carrying a dollar cap on an image without `costCap` refuses pre-spend, pre-reserve, through the REAL preflight table (#501)", async () => {
	// An image built before the cost guard reads no PI_MAX_COST_MICROS: the job would run with NO cap and record
	// a clean exit. Driven through makeImagePreflight itself (a fake docker printing the labels), so removing
	// the table row fails here, not only in the table's own test.
	const { makeImagePreflight, FIELD_SEP } = await import("../src/image-preflight.mjs");
	const { EventEmitter } = await import("node:events");
	const docker = (caps) => (_cmd, _args, opts) => {
		const child = new EventEmitter();
		if (opts?.stdio?.[1] === "pipe") {
			const out = new EventEmitter();
			out.setEncoding = () => {};
			child.stdout = out;
			queueMicrotask(() => out.emit("data", `sha256:abc${FIELD_SEP}0.99.1${FIELD_SEP}github${FIELD_SEP}${caps}\n`));
		}
		queueMicrotask(() => child.emit("close", 0));
		return child;
	};
	const job = { kind: "local", folder: "/proj", flow: "f", task: "t", provider: "anthropic", model: "m", maxTurns: 5, maxCostMicros: 0 };
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({ redis, comment: async (_j, t) => posted.push(t), imagePreflight: makeImagePreflight({ image: "pi-job:stale", spawnFn: docker("replicas,commands,excludeTools,anyUid") }) });
	const r = await runJob(job, d);
	assert.equal(r.outcome, "policy", "a policy RETURN, never a throw");
	assert.equal(r.reason, "job-image-cost-cap-unsupported");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0, "no budget slot to find out");
	assert.ok(!calls.includes("prepare"), "no clone");
	assert.ok(!calls.includes("run-container"), "no container: an uncapped run is exactly what this gate exists to stop");
	assert.ok(posted[0]?.includes("dev.pi-dispatch.capabilities") && posted[0]?.includes("Rebuild"), "names the label and the fix");

	// The same job with NO cap on the same old image is not this gate's business.
	const { deps: d2 } = deps({ redis: fakeRedis(), imagePreflight: makeImagePreflight({ image: "pi-job:stale", spawnFn: docker("replicas,commands,excludeTools,anyUid") }) });
	const r2 = await runJob({ ...job, maxCostMicros: null }, d2);
	assert.notEqual(r2.reason, "job-image-cost-cap-unsupported");
});

// ---- REQ-PER-TRIGGER-SKILLS: a trigger that named a skills dir the worker cannot see.

// ---- REQ-PACKAGE-UPDATES (issue #796): a canary spends nothing until its candidate is proven installable.

const CANARY = { name: "@a/b", version: "1.1.0" };
const canaryRuntime = ({ check = { ok: true, canary: CANARY, replaces: "a__b" }, install = { replaces: "a__b", tree: "a__b--1.1.0--abcd1234" }, calls = [] } = {}) => ({
	check: async () => { calls.push("canary-check"); if (check instanceof Error) throw check; return check; },
	install: async (_job, jobDir) => { calls.push("canary-install"); if (install instanceof Error) throw install; return install; },
});

test("a canary refused for free stops before the mint, the clone and the budget, and is not retried", async () => {
	for (const reason of ["package-canary-invalid", "package-canary-packages-off", "package-canary-excluded", "package-canary-not-staged", "package-canary-adapter", "package-canary-version-missing"]) {
		const redis = fakeRedis();
		const { deps: d, calls } = deps({ redis, packageCanary: canaryRuntime({ check: { refused: reason } }) });
		const r = await runJob({ ...ghJob, packageCanary: CANARY }, d);
		assert.equal(r.outcome, "policy");
		assert.equal(r.reason, reason);
		assert.equal(r.budgetReserved, false);
		assert.equal(redis.incrCalls, 0, "reserveBudget never reached");
		assert.deepEqual(calls, [], "no mint, no branch check, no clone, no container");
	}
});

test("a canary with no runtime is refused, never run as the trigger's plain paid job", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis });
	const r = await runJob({ ...ghJob, packageCanary: CANARY }, d);
	assert.equal(r.reason, "package-canary-invalid");
	assert.equal(redis.incrCalls, 0);
	assert.deepEqual(calls, []);
});

test("a registry that cannot be asked retries as infrastructure and has spent nothing (CONST-RETRY-INFRA-ONLY)", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, packageCanary: canaryRuntime({ check: new Error("ETIMEDOUT") }) });
	await assert.rejects(runJob({ ...ghJob, packageCanary: CANARY }, d), (error) => error instanceof InfraRetry && error.reason === "container-never-started" && error.budgetReserved === false);
	assert.equal(redis.incrCalls, 0);
	assert.deepEqual(calls, []);
});

test("a candidate that cannot be installed refuses before the reservation, after the prepare that made its directory", async () => {
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, packageCanary: canaryRuntime({ install: { refused: "package-canary-refused" } }) });
	const r = await runJob({ ...ghJob, packageCanary: CANARY }, d);
	assert.equal(r.reason, "package-canary-refused");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0, "no slot was taken");
	assert.ok(calls.includes("prepare"), "the directory exists");
	assert.ok(calls.at(-1) === "cleanup", "and is removed on the way out");
	assert.equal(calls.includes("run"), false, "no container started");
});

test("an install that fails on infrastructure retries, with no slot taken", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, packageCanary: canaryRuntime({ install: new Error("ENOTFOUND") }) });
	await assert.rejects(runJob({ ...ghJob, packageCanary: CANARY }, d), (error) => error instanceof InfraRetry && error.budgetReserved === false);
	assert.equal(redis.incrCalls, 0);
});

test("the candidate reaches the container, and what the runner said reaches the result whichever way the job ended", async () => {
	let seen;
	const completed = deps({ redis: fakeRedis(), packageCanary: canaryRuntime(), runContainer: async ({ prepared }) => { seen = prepared.packageCanary; return { code: 0, aborted: false, turns: 1, tokens: null, canaryLoad: "loaded" }; } });
	const r = await runJob({ ...ghJob, packageCanary: CANARY }, completed.deps);
	assert.deepEqual(seen, { replaces: "a__b", tree: "a__b--1.1.0--abcd1234" });
	assert.equal(r.outcome, "completed");
	assert.equal(r.canaryLoad, "loaded");
	const refused = deps({ redis: fakeRedis(), packageCanary: canaryRuntime(), runContainer: async () => ({ code: 2, aborted: false, turns: 1, tokens: null, exitReason: "cost-cap", canaryLoad: "failed" }) });
	const policy = await runJob({ ...ghJob, packageCanary: CANARY }, refused.deps);
	assert.equal(policy.outcome, "policy");
	assert.equal(policy.canaryLoad, "failed");
	const infra = deps({ redis: fakeRedis(), packageCanary: canaryRuntime(), runContainer: async () => ({ code: 1, aborted: false, turns: 0, tokens: null, canaryLoad: "loaded" }) });
	await assert.rejects(runJob({ ...ghJob, packageCanary: CANARY }, infra.deps), (error) => error.canaryLoad === "loaded");
});

test("a job that is not a canary never asks the runtime anything", async () => {
	const calls = [];
	const { deps: d } = deps({ packageCanary: canaryRuntime({ calls }), runContainer: async () => ({ code: 0, aborted: false, turns: 1, tokens: null, canaryLoad: "loaded" }) });
	const r = await runJob(ghJob, d);
	assert.deepEqual(calls, []);
	assert.equal(r.canaryLoad, undefined, "and a line claiming a load on a job that is no canary is not carried");
});

test("an absent run.skillsDir refuses BEFORE the mint, the clone and the budget", async () => {
	// Free and determinate -- one lstat -- so it belongs among the free gates and strictly before anything
	// that spends. Without it the job runs its flow WITHOUT the skills it was written against, writes a
	// plausible report, and exits 0.
	const redis = fakeRedis();
	const { deps: d, calls } = deps({ redis, isReadableDir: () => false });
	const r = await runJob({ ...ghJob, skillsDir: "/srv/gone" }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "skills-dir-missing");
	assert.equal(r.budgetReserved, false, "refused pre-reserve, so no daily slot was consumed");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached -- the gate is free by construction");
	assert.deepEqual(calls, ["comment:Refused: thi"], "no mint, no branch check, no clone, no container");
});

test("a readable run.skillsDir does not refuse, and the gate is skipped entirely when the field is absent", async () => {
	let probed = 0;
	const ok = await runJob({ ...ghJob, skillsDir: "/srv/skills" }, deps({ isReadableDir: () => { probed++; return true; } }).deps);
	assert.equal(ok.outcome, "completed");
	assert.equal(probed, 1);
	const none = await runJob(ghJob, deps({ isReadableDir: () => { probed++; return false; } }).deps);
	assert.equal(none.outcome, "completed", "a job with no run.skillsDir must not be gated on one");
	assert.equal(probed, 1, "and the probe must not even run");
});

test("the skills-dir refusal names the FIELD and never the host path -- the comment is posted publicly", async () => {
	const said = [];
	const d = deps({ isReadableDir: () => false }).deps;
	const r = await runJob({ ...ghJob, skillsDir: "/srv/acme-internal/layout/skills" }, { ...d, comment: async (_j, text) => said.push(text) });
	assert.equal(r.reason, "skills-dir-missing");
	assert.ok(said[0].includes("run.skillsDir"), "the operator must be told which field");
	assert.ok(!said.join(" ").includes("acme-internal"), "a host path was published on the issue");
});

// --- run.secrets: the pre-spend gate (REQ-TRIGGER-SECRETS, issue #225) ---

test("an unflagged job never calls the resolver at all -- the probe must not even run", async () => {
	// The call-order pin one test up asserts the happy path stays byte-identical; this asserts the
	// mechanism. A dep that ran unconditionally would spawn a subprocess for every job on the host to
	// learn nothing, and would make the "free gates cost nothing when the feature is off" claim false.
	const probes = [];
	const { deps: d, calls } = deps({ resolveSecrets: async () => (probes.push("resolve"), { ok: true, secrets: {} }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(probes, [], "an unflagged job must not reach the resolver");
	assert.deepEqual(calls, ["mint:org/repo", "branch-check", "prepare", "run-container", "collect-chain", "cleanup"]);
});

test("a job whose profile cannot be resolved refuses BEFORE the mint, the clone and the budget", async () => {
	const { deps: d, calls } = deps({ resolveSecrets: async () => ({ profileUnknown: "prod" }) });
	const r = await runJob({ ...ghJob, secrets: { A: "op://a/b/c" }, secretsProfile: "prod" }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "secret-profile-unknown");
	assert.equal(r.budgetReserved, false);
	// Every one of these is money or a credential, and CONST-BUDGET-BEFORE-TOKENS puts all of them after
	// a determinate refusal. Asserting the ABSENCE is what proves the placement, not the outcome string.
	assert.ok(!calls.includes("run-container"), "must not spend");
	assert.ok(!calls.includes("prepare"), "must not clone");
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "must not create a credential only to discard it");
	assert.equal(d.redis.incrCalls, 0, "must not reserve a budget slot");
});

test("a queued job binding a load-time reserved name refuses pre-spend, before ANY resolver runs (#511)", async () => {
	// parseTriggers refuses these at load, but a job queued before an upgrade widened the set, a cron
	// scheduler template stored in Valkey, or an older receiver hands the worker `secrets` that never passed
	// the current validator. The check is at the call site, so an injected resolver cannot skip it: this one
	// fails the test if it is ever reached.
	for (const name of ["google_application_credentials", "PI_CODING_AGENT_DIR", "AZURE_OPENAI_BASE_URL", "GITHUB_TOKEN", "PI_OFFLINE"]) {
		let posted = "";
		const { deps: d, calls } = deps({
			resolveSecrets: async () => assert.fail("a load-time reserved name must refuse before the resolver is called"),
			comment: async (_j, t) => {
				posted = t;
			},
		});
		const r = await runJob({ ...ghJob, secrets: { STRIPE_KEY: "op://ci/s/k", [name]: "op://Engineering-Prod/x/y" } }, d);
		assert.equal(r.reason, "secret-name-reserved", name);
		assert.equal(r.budgetReserved, false);
		assert.ok(!calls.includes("run-container"), "must not spend");
		assert.ok(!calls.some((c) => c.startsWith("mint:")), "must not mint");
		assert.ok(posted.includes(name), "the key is named");
		assert.match(posted, /refuses at load/);
		assert.equal(/op:\/\//.test(posted), false, "a reference must never be published");
	}
	// And the bound: an operator's own name, and a lowercase spelling nothing reads, reach the resolver.
	let reached = false;
	const { deps: d } = deps({
		resolveSecrets: async () => {
			reached = true;
			return { profileUnknown: "prod" };
		},
	});
	await runJob({ ...ghJob, secrets: { STRIPE_KEY: "op://ci/s/k", openai_base_url: "op://ci/x/y" } }, d);
	assert.equal(reached, true);
});

test("a reserved credential variable refuses pre-spend, names the variable, and never the reference", async () => {
	// The `resolved.reserved` branch had NO test at all before issue #309, which is how the gate behind it
	// could reserve nothing on every auth.json deployment and stay green. Three properties, one path: the
	// refusal is determinate (a return, so the queue does not retry it), it is free (nothing minted, cloned
	// or reserved), and it publishes the operator's own variable NAME while publishing no reference.
	let posted = "";
	const { deps: d, calls } = deps({
		resolveSecrets: async () => ({ reserved: "ANTHROPIC_API_KEY" }),
		comment: async (_j, t) => {
			posted = t;
		},
	});
	const r = await runJob({ ...ghJob, secrets: { ANTHROPIC_API_KEY: "op://Engineering-Prod/anthropic/key" } }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "secret-name-reserved");
	assert.equal(r.budgetReserved, false);
	assert.ok(!calls.includes("run-container"), "must not spend");
	assert.ok(!calls.includes("prepare"), "must not clone");
	assert.ok(!calls.some((c) => c.startsWith("mint:")), "must not mint");
	assert.equal(d.redis.incrCalls, 0, "must not reserve a budget slot");
	assert.match(posted, /ANTHROPIC_API_KEY/, "the operator's own variable name is the actionable half");
	assert.equal(/op:\/\//.test(posted), false, "a reference must never be published");
	assert.equal(/Engineering-Prod/.test(posted), false, "no part of a reference, either");
});

test("the refusal names the FIELD and the operator's own profile label, never a path or a reference", async () => {
	// `comment` posts publicly on the issue. A resolver path there publishes the operator's filesystem
	// layout; a reference publishes their vault topology. This is processor.mjs's oldest restraint,
	// applied to a field that carries more of both than any before it.
	let posted = "";
	const { deps: d } = deps({ resolveSecrets: async () => ({ profileUnknown: "prod" }), comment: async (_j, t) => { posted = t; } });
	await runJob({ ...ghJob, secrets: { STRIPE_KEY: "op://Engineering-Prod/aws-root/password" }, secretsProfile: "prod" }, d);
	assert.match(posted, /run\.secrets/);
	assert.equal(/op:\/\//.test(posted), false, "a reference must never be published");
	assert.equal(/Engineering-Prod|aws-root|password/.test(posted), false, "no part of a reference, either");
	assert.equal(/\/opt\/|\.sh\b/.test(posted), false, "no resolver path may be published");
	assert.match(posted, /doctor/, "it must point somewhere the operator can actually look");
});

test("the resolver dep FAILS CLOSED: an armed job under a wiring that omits it refuses, never runs", async () => {
	// The default is the security property, not a convenience. imagePreflight and egressPreflight default
	// to admitting because a deployment without those features is the normal case; a job that ASKED for
	// secrets and got none is never normal, and starting it would look exactly like the feature working.
	for (const armed of [{ secrets: { A: "op://a/b/c" } }, { secretsProfile: "prod", secrets: { A: "x" } }]) {
		const { deps: d, calls } = deps(); // no resolveSecrets override: the real default runs
		const r = await runJob({ ...ghJob, ...armed }, d);
		assert.equal(r.outcome, "policy", `${JSON.stringify(armed)} must refuse`);
		assert.equal(r.reason, "secret-profile-unknown");
		assert.ok(!calls.includes("run-container"));
	}
});

test("a cron job may bind secrets, and its refusal reaches the operator through the log seam", async () => {
	// Extending to local jobs is deliberate (run.replicas refuses them for a reason that does not
	// transfer), so the gate must be reachable there. A local job has no issue to comment on; the
	// `comment` seam falls through to stdout, which REQ-LOCAL-JOB-VISIBILITY makes the completion signal.
	const { deps: d, calls } = deps({ resolveSecrets: async () => ({ profileUnknown: "default" }) });
	const r = await runJob({ kind: "local", folder: "/srv/site", flow: "deploy", provider: "anthropic", model: "m", maxTurns: 20, secrets: { DEPLOY_KEY: "op://ci/deploy/key" } }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "secret-profile-unknown");
	assert.ok(calls.some((c) => c.startsWith("comment:")), "the operator must still be told");
});

// --- the one-shot pre-spend gate (issue #231, DES-ONE-SHOT-DISARM-IN-THE-FILE) ---

// runJob's job is the effectiveJob: the receiver's matched rides trigger.matched directly on it.
const onceJob = { ...ghJob, target: { type: "issue", number: 40 }, trigger: { matched: { index: 0, type: "issue", action: "closed", number: 40, once: true } } };

test("a once job with a foreign-spent check refuses FIRST on the ladder -- nothing else runs at all", async () => {
	const redis = fakeRedis();
	const posted = [];
	const events = [];
	const { deps: d, calls } = deps({
		redis,
		checkOnceSpent: async () => (calls.push("check-once"), { refused: true, at: "2026-08-28T09:00:00.000Z", jobId: "gh-first" }),
		// The deps factory leaves imagePreflight to runJob's default, which the calls trace never sees --
		// so this override exists purely to make its ABSENCE from the trace provable.
		imagePreflight: async () => (calls.push("image-preflight"), { ok: true }),
		comment: async (_j, t) => (posted.push(t), calls.push("comment")),
		log: (event) => events.push(event),
	});
	const r = await runJob(onceJob, d);
	assert.equal(r.outcome, "policy", "a spent one-shot is a determinate refusal, RETURNED (never retried)");
	assert.equal(r.reason, "once-already-spent");
	assert.equal(r.budgetReserved, false, "refused before reserveBudget, so no cap slot was consumed");
	assert.deepEqual([r.exitCode, r.turns, r.tokens], [null, null, null], "refused pre-container: no exit, turn or token count exists");
	assert.deepEqual([r.provider, r.model], ["anthropic", "m"], "attribution rides even this refusal");
	// THE LADDER-POSITION PIN. The trace IS the assertion: the check ran, the comment posted, and
	// NOTHING else -- not the image inspect (this check is one file read, cheaper than the docker
	// inspect, so it goes first), not the mint, not the clone, not the reservation, not a container.
	assert.deepEqual(calls, ["check-once", "comment"], "one file read and one comment are the refusal's entire cost");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached");
	assert.equal(posted.length, 1, "the comment posts exactly once");
	assert.ok(posted[0].includes("already spent"), "the comment names the condition");
	assert.ok(posted[0].includes("Not run."), "and the outcome, in the family wording every refusal ends with");
	assert.ok(posted[0].includes("at 2026-08-28T09:00:00.000Z"), "the mark's harness-written at rides the comment");
	assert.ok(posted[0].includes("by job gh-first"), "and its provenance jobId -- never payload text");
	assert.ok(events.includes("refused_once_already_spent"), "the refusal leaves its log line");
});

test("a start made after its automation was switched off is refused with one comment, before anything is read, minted or reserved (#1359)", async () => {
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		checkSwitchedOff: async () => (calls.push("check-off"), { refused: true }),
		imagePreflight: async () => (calls.push("image-preflight"), { ok: true }),
		comment: async (_j, t) => (posted.push(t), calls.push("comment")),
	});
	const r = await runJob(ghJob, d);
	assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", "automation-off", false]);
	assert.deepEqual(calls, ["check-off", "comment"]);
	assert.equal(redis.incrCalls, 0);
	assert.match(posted[0], /this automation was switched off when this request came in, so nothing was started.*Not run\.$/);
});

test("a wait-skew refusal is pre-spend, and its cost is one file read and one comment (#230)", async () => {
	const redis = fakeRedis();
	const posted = [];
	const events = [];
	const { deps: d, calls } = deps({
		redis,
		checkWaitSkew: async () => (calls.push("check-skew"), { skewed: true, conditions: 2 }),
		imagePreflight: async () => (calls.push("image-preflight"), { ok: true }),
		comment: async (_j, t) => (posted.push(t), calls.push("comment")),
		log: (event) => events.push(event),
	});
	const r = await runJob(ghJob, d);

	assert.equal(r.outcome, "policy", "a skewed job is determinate: no version of it can succeed until a service is upgraded");
	assert.equal(r.reason, "wait-skew");
	assert.equal(r.budgetReserved, false);
	// The ladder position IS the assertion: this refusal exists to stop a paid run, so it must precede
	// everything that costs, including the docker inspect.
	assert.deepEqual(calls, ["check-skew", "comment"], "one file read and one comment are the whole cost");
	assert.equal(redis.incrCalls, 0, "reserveBudget never reached");
	assert.ok(posted[0].includes("2 wait conditions"), "the comment counts what was authored");
	assert.ok(!posted[0].includes("jira"), "and never says WHAT they were -- the count is the actionable part");
	assert.ok(posted[0].includes("below the version"), "it names the fix, which is an upgrade rather than an edit");
	assert.ok(posted[0].includes("Not run."));
	assert.ok(events.includes("refused_wait_skew"));
});

test("the default checkWaitSkew admits, so an unwired processor is unchanged (#230)", async () => {
	const { deps: d } = deps({});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed", "the seam is off until the wiring turns it on");
});

test("a once job whose check answers ok runs exactly the happy path, with the check in front", async () => {
	const { deps: d, calls } = deps({ checkOnceSpent: async () => (calls.push("check-once"), { ok: true }) });
	const r = await runJob(onceJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual(
		calls,
		["check-once", "mint:org/repo", "branch-check", "prepare", "run-container", "collect-chain", "cleanup"],
		"an armed-and-unspent one-shot changes nothing but the one read in front of the ladder",
	);
});

test("a NON-once job never calls checkOnceSpent -- the probe must not even run", async () => {
	// The arming test lives at the CALL SITE (job.trigger?.matched?.once === true), not inside the dep:
	// an injected checker running on every delivery would be a per-job file read nobody asked for, the
	// probe-nobody-wanted shape the resolveSecrets comment warns about.
	const probes = [];
	for (const job of [ghJob, { ...ghJob, trigger: { matched: { index: 0, type: "label", label: "dispatch" } } }]) {
		const { deps: d, calls } = deps({
			checkOnceSpent: async () => {
				probes.push(job);
				return { refused: true, at: null, jobId: null };
			},
		});
		const r = await runJob(job, d);
		assert.equal(r.outcome, "completed", "even a checker that would REFUSE cannot touch an unflagged job");
		assert.ok(calls.includes("run-container"), "the job runs exactly as before the gate existed");
	}
	assert.deepEqual(probes, [], "zero probes for jobs without matched.once === true");
});

test("the default admits everything: a once job under a deps set WITHOUT checkOnceSpent runs", async () => {
	// An unwired processor behaves exactly as before the gate existed -- imagePreflight's and
	// egressPreflight's posture, and the opposite of resolveSecrets' fail-closed default, because an
	// omitted wiring here risks one duplicate run, not a silently inverted credential.
	const { deps: d, calls } = deps(); // deliberately no checkOnceSpent key
	const r = await runJob(onceJob, d);
	assert.equal(r.outcome, "completed");
	assert.ok(calls.includes("run-container"), "the job runs; once-enforcement is the wired deployment's property");
});

// ── scoped budget windows (issue #242, INT-SCOPED-LIMITS-FILE-CONTRACT) ─────────────────────────────

/**
 * A KEYED fake redis (budget.test.mjs's shape), because the whole point of these tests is that the
 * scoped `budget:s:<h16>:*` keys and the global `budget:*` keys move independently -- the
 * single-counter fake above cannot express that.
 */
function keyedRedis(preset = {}) {
	const store = new Map(Object.entries(preset));
	return {
		store,
		async incr(k) {
			const v = (store.get(k) ?? 0) + 1;
			store.set(k, v);
			return v;
		},
		async decr(k) {
			const v = (store.get(k) ?? 0) - 1;
			store.set(k, v);
			return v;
		},
		async expire() {},
		async get() {
			return null;
		},
	};
}

// deps()'s clock is 2026-07-16, so the day keys are fixed strings the assertions can pin.
const G_DAY = "budget:2026-07-16";
const S_PREFIX = scopeKeyPrefix("org/repo");
const S_DAY = `${S_PREFIX}:2026-07-16`;
const SCOPED = { scope: "org/repo", caps: { day: 1, week: null, month: null } };

test("scope-cap: the scoped window refuses PRE-SPEND with the global ledger untouched and its own count kept", async () => {
	const redis = keyedRedis({ [S_DAY]: 1 }); // the scope already spent its day: 1
	const logs = [];
	const comments = [];
	const { deps: d } = deps({ redis, scopedLedgers: asLedgers(SCOPED), log: (e, f) => logs.push({ e, f }), comment: async (_j, t) => comments.push(t) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "scope-cap");
	assert.equal(r.budgetReserved, false, "budgetReserved stays GLOBAL-only: the global slot was never touched");
	assert.equal(redis.store.get(S_DAY), 2, "the scoped INCR is kept -- refused-still-counts, per ledger");
	assert.equal(redis.store.has(G_DAY), false, "the global key was never created, let alone incremented");
	assert.equal(comments[0], "Over the day run cap for org/repo (1). Not run.");
	const scoped = logs.find((l) => l.e === "over_scope_budget");
	assert.deepEqual(scoped.f, { scopeKey: S_PREFIX, window: "day", reserved: 2, cap: 1, kind: "forge" });
	assert.ok(!JSON.stringify(scoped.f).includes("org/repo"), "the raw scope never rides the log line");
});

test("a GLOBAL refusal after a scoped reserve RELEASES the scoped slot -- a storm cannot drain a scope's windows", async () => {
	const redis = keyedRedis({ [G_DAY]: 10 }); // the global day cap (10) is already exhausted
	const { deps: d } = deps({ redis, scopedLedgers: asLedgers({ scope: "org/repo", caps: { day: 5, week: null, month: null } }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.reason, "over-budget", "the global window is what refused");
	assert.equal(r.budgetReserved, true, "the global refused-reservation still counts, as ever");
	assert.equal(redis.store.get(S_DAY), 0, "the scoped reserve was given back: INCR then DECR, net zero");
	assert.equal(redis.store.get(G_DAY), 11, "the global counter keeps its refused reservation");
});

test("container-never-started refunds BOTH ledgers; a container that ran refunds NEITHER", async () => {
	// exit 125: docker spawn fault -> refund both.
	{
		const redis = keyedRedis();
		const { deps: d } = deps({ redis, scopedLedgers: asLedgers(SCOPED), runContainer: async () => ({ code: 125, aborted: false }) });
		await assert.rejects(() => runJob(ghJob, d), (e) => e.reason === "container-never-started");
		assert.equal(redis.store.get(S_DAY), 0, "scoped slot refunded");
		assert.equal(redis.store.get(G_DAY), 0, "global slot refunded");
	}
	// exit 1: the container RAN and spent -> both slots stay spent through the infra retry.
	{
		const redis = keyedRedis();
		const { deps: d } = deps({ redis, scopedLedgers: asLedgers(SCOPED), runContainer: async () => ({ code: 1, aborted: false }) });
		await assert.rejects(() => runJob(ghJob, d), (e) => e instanceof InfraRetry && e.reason !== "container-never-started");
		assert.equal(redis.store.get(S_DAY), 1, "scoped slot kept -- the run spent real money");
		assert.equal(redis.store.get(G_DAY), 1, "global slot kept");
	}
});

test("softHoldPct is GLOBAL-only: a scoped window deep inside what would be its band still admits", async () => {
	// Scoped day 8/10 spent = 80%, inside a 50% hold band IF the band applied to scoped windows. It must
	// not: scoped windows are hard caps (DES-SCOPED-LIMITS-AND-FOLDER-MUTEX).
	const redis = keyedRedis({ [S_DAY]: 8 });
	const { deps: d } = deps({ redis, softHoldPct: 50, caps: { day: 100, week: null, month: null }, scopedLedgers: asLedgers({ scope: "org/repo", caps: { day: 10, week: null, month: null } }) });
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed", "the scoped window has no soft-hold band");
});

test("byte-identity: a run with no scopedLedgers creates exactly the pre-#242 key set -- no budget:s: key ever", async () => {
	const redis = keyedRedis();
	const { deps: d } = deps({ redis }); // scopedLedgers takes its empty default
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.deepEqual([...redis.store.keys()], [G_DAY], "key for key, the store is what it was before #242");
});

test("a LOCAL scope-cap keeps the folder path out of the comment text too -- the local adapter LOGS it", async () => {
	// start.mjs's forgeFor has no `local` entry, so the wiring's comment adapter falls through to
	// log("comment", { jobId, text }) -- the text reaches the worker log and must be path-free.
	const localScoped = { scope: "/Users/someone/work/site", caps: { day: 1, week: null, month: null } };
	const sPrefix = scopeKeyPrefix("/Users/someone/work/site");
	const redis = keyedRedis({ [`${sPrefix}:2026-07-16`]: 1 });
	const comments = [];
	const logs = [];
	const { deps: d } = deps({ redis, scopedLedgers: asLedgers(localScoped), comment: async (_j, t) => comments.push(t), log: (e, f) => logs.push({ e, f }) });
	const localJob = { kind: "local", folder: "/Users/someone/work/site", flow: "tidy", provider: "anthropic", model: "m" };
	const r = await runJob(localJob, d);
	assert.equal(r.reason, "scope-cap");
	assert.equal(comments[0], "Over the day run cap for this folder (1). Not run.");
	assert.ok(!comments[0].includes("/Users/"), "the host path never enters the comment text");
	assert.ok(!JSON.stringify(logs).includes("/Users/someone"), "and never any log field");
});

test("issue #498: a day: 1 row on forgejo:acme/web refuses the second Forgejo job, the GitHub job reserves, and one budget:s: key moved", async () => {
	const limits = parseScopedLimits(JSON.stringify({ version: 2, limits: [{ scope: "forgejo:acme/web", day: 1 }] }), "sl.json");
	const fj = { kind: "forgejo", repo: "acme/web", provider: "anthropic", model: "m", maxTurns: 20 };
	const gh = { kind: "github", repo: "acme/web", provider: "anthropic", model: "m", maxTurns: 20 };
	const redis = keyedRedis();
	const comments = [];
	// deps() pins `now` (2026-07-16), so every key below is a fixed string.
	const run = (job) => runJob(job, deps({ redis, scopedLedgers: asLedgers(budgetCapsFor(job, limits)), comment: async (_j, t) => comments.push(t) }).deps);
	assert.equal((await run(fj)).outcome, "completed");
	const refused = await run(fj);
	assert.equal(refused.reason, "scope-cap");
	assert.equal(comments.at(-1), "Over the day run cap for acme/web (1). Not run.", "the comment names the repo without the forge prefix");
	assert.equal((await run(gh)).outcome, "completed", "the GitHub job for the same repo is not capped by the Forgejo row");
	const scopedKeys = [...redis.store.keys()].filter((k) => k.startsWith("budget:s:"));
	assert.deepEqual(scopedKeys, [`${scopeKeyPrefix("forgejo:acme/web")}:2026-07-16`], "exactly one scoped key, the ROW's");
	assert.equal(redis.store.get(scopedKeys[0]), 2, "both Forgejo jobs counted, the refused one included");
	assert.equal(redis.store.get(G_DAY), 2, "the global ledger saw the two jobs that ran");
});

// --- issue #341: the job-user gate ------------------------------------------------------------------------------

test("the job-user gate sits after the image probe and before the credential gate, the mint and the reserve", async () => {
	const order = [];
	const redis = fakeRedis();
	const { deps: d, calls } = deps({
		redis,
		observationPreflight: async () => (order.push("observation"), { ok: true, endpoint: { local: true } }),
		imagePreflight: async () => (order.push("image"), { ok: true, image: "pi-job:x", capabilities: ["anyUid"] }),
		jobUserPreflight: async (_job, { capabilities, observed }) => {
			order.push("job-user");
			assert.deepEqual(capabilities, ["anyUid"], "the gate is handed the image's capabilities");
			assert.deepEqual(observed, { ok: true, endpoint: { local: true } }, "and the observation's answer, so one job reads the endpoint once");
			return { refused: "job-user-unmappable", cause: "rootless" };
		},
		checkProviderCredential: () => (order.push("credential"), { ok: true }),
		log: () => {},
	});
	const r = await runJob(ghJob, d);
	assert.deepEqual(order, ["observation", "image", "job-user"]);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "job-user-unmappable");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("prepare") && !calls.includes("run-container") && !calls.some((c) => c.startsWith("mint:")));
});

// --- issue #428: a podman account whose containers.conf widens every job ------------------------------------------

test("a widening podman containers.conf is a venue refusal that RETURNS before the image probe, the mint and the reserve (#428)", async () => {
	const order = [];
	const texts = [];
	const logged = [];
	const redis = fakeRedis();
	const message = "Refused: /home/op/.config/containers/containers.conf sets pasta_options, ...; remove that key (issue #428).";
	const { deps: d, calls } = deps({
		redis,
		observationPreflight: async () => (order.push("observation"), { ok: true, podman: { answered: true }, podmanConfRefused: { reason: "podman-conf-widens-job", key: "pasta_options", message } }),
		imagePreflight: async () => (order.push("image"), { ok: true, image: "pi-job:x", capabilities: ["anyUid"] }),
		egressPreflight: async () => (order.push("egress"), { ok: true }),
		jobUserPreflight: async () => (order.push("job-user"), { user: "1234:1234", home: "/home/pi" }),
		comment: async (_j, t) => texts.push(t),
		log: (e, f) => logged.push([e, f]),
	});
	// Resolved, never rejected: a thrown refusal would be retried by the queue forever (CONST-RETRY-INFRA-ONLY).
	const r = await runJob(ghJob, d);
	assert.deepEqual(order, ["observation"], "nothing after the observation ran, the image probe included");
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "podman-conf-widens-job");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("prepare") && !calls.includes("run-container") && !calls.some((c) => c.startsWith("mint:")));
	assert.equal(texts.length, 1);
	assert.match(texts[0], /^Refused: the worker host's Podman configuration lets a job's container reach more than this venue allows/);
	assert.doesNotMatch(texts[0], /\/home\/|pasta_options|containers\.conf/, "the host path and the key go to the log, never the forge");
	assert.deepEqual(logged.find(([e]) => e === "refused_podman_conf_widens_job"), ["refused_podman_conf_widens_job", { key: "pasta_options", message }]);
});

test("a podman conf that could not be read whole is refused without claiming it widens; one read failing for a moment is retried (#428)", async () => {
	const run = async (podmanConfRefused) => {
		const texts = [];
		const redis = fakeRedis();
		const { deps: d, calls } = deps({
			redis,
			observationPreflight: async () => ({ ok: true, podmanConfRefused }),
			imagePreflight: async () => {
				throw new Error("the image preflight ran");
			},
			comment: async (_j, t) => texts.push(t),
			log: () => {},
		});
		try {
			return { r: await runJob(ghJob, d), texts, incr: redis.incrCalls, calls };
		} catch (error) {
			return { error, texts, incr: redis.incrCalls, calls };
		}
	};
	const unread = await run({ reason: "podman-conf-widens-job", key: null, message: "Refused: CONTAINERS_CONF is set, ..." });
	assert.equal(unread.r.reason, "podman-conf-widens-job");
	assert.match(unread.texts[0], /could not be read in full, or is written in a form the worker does not decode, so whether it lets a job's container reach more than this venue allows is not known/);
	assert.doesNotMatch(unread.texts[0], /configuration lets a job's container reach more/, "an unread conf is not said to widen");
	const busy = await run({ reason: "podman-conf-widens-job", key: null, message: "Not read yet: ...", transient: true, evidence: "/etc/containers/containers.conf could not be read (EMFILE)" });
	assert.ok(busy.error instanceof InfraRetry, "a transient read is infrastructure: thrown, so the queue retries it");
	assert.equal(busy.error.message, "the podman venue's containers.conf or running rootless network could not be read just now, so whether it widens a job is not known (/etc/containers/containers.conf could not be read (EMFILE))");
	assert.deepEqual([busy.texts.length, busy.incr], [0, 0], "no comment, nothing reserved");
	// Issue #450: the RUNNING rootless network is not configuration. Unread, it says the network could not be read; still
	// widened after the key went, it says the network must be restarted, not the configuration changed.
	const liveUnread = await run({ reason: "podman-conf-widens-job", key: null, live: true, message: "Refused: /proc/10/cmdline could not be read (EACCES), ..." });
	assert.equal(liveUnread.r.reason, "podman-conf-widens-job");
	assert.equal(liveUnread.texts[0], "Refused: the worker host's running Podman network could not be read, so whether it lets a job's container reach more than this venue allows is not known, and the operator must fix that before podman jobs run. Not run.");
	const liveWide = await run({ reason: "podman-conf-widens-job", key: "pasta_options", live: true, message: "Refused: this account's running rootless network ..." });
	assert.equal(liveWide.texts[0], "Refused: the worker host's running Podman network still lets a job's container reach the host's own services, with an option from a configuration since changed, so the operator must restart that network before podman jobs run. Not run.");
	for (const r of [liveUnread, liveWide]) assert.doesNotMatch(r.texts[0], /configuration could not be read|must change it/);
	// Issue #448: the LOCAL venue on rootful Podman's Docker API hands back the same refusal marked `rootful`, with its
	// own sentences: a key, a running service older than its configuration (a restart, not an edit), a spelling.
	const rootfulKey = await run({ reason: "podman-conf-widens-job", key: "env", rootful: true, message: "Refused: /etc/containers/containers.conf sets env, ..." });
	assert.deepEqual([rootfulKey.r.reason, rootfulKey.r.budgetReserved, rootfulKey.incr], ["podman-conf-widens-job", false, 0]);
	assert.equal(rootfulKey.texts[0], "Refused: the worker host's Podman configuration adds to every job's container what this venue does not allow (variables, the Podman service's groups, looser limits and filters, or the programs that run it), so the operator must change it before local jobs run. Not run.");
	// Gate round 1 of PR #473: a service older than its configuration (or a clock behind a change time) heals by itself, so
	// it is a RETRY, pre-reserve, with no comment and no final policy outcome.
	for (const extra of [{ restart: true }, { skew: true }]) {
		const retried = await run({ reason: "podman-conf-widens-job", key: null, rootful: true, ...extra, retry: true, message: "Not run yet: ...", evidence: "/etc/containers/containers.conf changed after the running podman.service started, ..." });
		assert.ok(retried.error instanceof InfraRetry, JSON.stringify(extra));
		// Gate round 2 of PR #473: marked a HOLD, which makeProcessor defers without spending an attempt (hold.test.mjs).
		assert.deepEqual([retried.error.holdUntilRestart, retried.error.name], [true, "PodmanRestartHold"], JSON.stringify(extra));
		assert.match(retried.error.message, /^rootful Podman's service may still hold a containers\.conf older than the files, so this job waits for it to restart \(\/etc\/containers\/containers\.conf changed after/);
		assert.deepEqual([retried.texts.length, retried.incr], [0, 0]);
	}
	const rootfulSpelling = await run({ reason: "podman-conf-widens-job", key: null, rootful: true, message: "Refused: ... escaped key ..." });
	assert.match(rootfulSpelling.texts[0], /^Refused: the worker host's Podman configuration could not be read in full, or is written in a form the worker does not decode, [^]*before local jobs run\. Not run\.$/);
	for (const r of [rootfulKey, rootfulSpelling]) assert.doesNotMatch(r.texts[0], /podman jobs|\/etc|\/root/, "the local venue's words, and no path in a forge comment");
	const rootfulBusy = await run({ reason: "podman-conf-widens-job", key: null, rootful: true, transient: true, message: "Not read yet: ...", evidence: "/root/.config/containers/containers.conf could not be read (EIO)" });
	assert.ok(rootfulBusy.error instanceof InfraRetry);
	assert.equal(rootfulBusy.error.holdUntilRestart, undefined, "a moment's failed read is the queue's ordinary retry, not a hold");
	assert.equal(rootfulBusy.error.message, "rootful Podman's containers.conf or podman.service could not be read just now, so whether it widens a job is not known (/root/.config/containers/containers.conf could not be read (EIO))");
	assert.deepEqual([rootfulBusy.texts.length, rootfulBusy.incr], [0, 0]);
});

test("an unmappable job user comments fixed text and logs the cause; an image without anyUid is named in the comment", async () => {
	for (const [refusal, reason, pattern, event] of [
		[{ refused: "job-user-unmappable", cause: "docker-group" }, "job-user-unmappable", /cannot give this job a non-root user/, "refused_job_user_unmappable"],
		[{ refused: "job-user-unmappable", cause: "runtime-unreadable" }, "job-user-unmappable", /answered in a form the worker cannot read/, "refused_job_user_unmappable"],
		[{ refused: "job-image-any-uid-unsupported", cause: "any-uid-unsupported" }, "job-image-any-uid-unsupported", /pi-job:old.*does not declare `anyUid`/, "refused_job_image_any_uid_unsupported"],
	]) {
		const texts = [];
		const logged = [];
		const redis = fakeRedis();
		const { deps: d } = deps({
			redis,
			imagePreflight: async () => ({ ok: true, image: "pi-job:old", capabilities: [] }),
			jobUserPreflight: async () => refusal,
			comment: async (_j, t) => texts.push(t),
			log: (e, f) => logged.push([e, f]),
		});
		const r = await runJob(ghJob, d);
		assert.equal(r.reason, reason);
		assert.equal(r.outcome, "policy");
		assert.equal(r.budgetReserved, false, `${refusal.cause}: nothing was reserved, and the record must not say otherwise`);
		assert.equal(redis.incrCalls, 0);
		assert.match(texts[0], pattern);
		assert.doesNotMatch(texts[0], /docker-group|rootless|runtime-unreadable/, "the cause goes to the log, never the forge");
		assert.ok(logged.some(([e]) => e === event), event);
	}
});

test("an undecidable job user is retried as never-started, before any reserve", async () => {
	const redis = fakeRedis();
	const logged = [];
	const { deps: d } = deps({ redis, jobUserPreflight: async () => ({ unavailable: true, reason: "endpoint-unresolved" }), log: (e, f) => logged.push([e, f]) });
	await assert.rejects(() => runJob(ghJob, d), (err) => err instanceof InfraRetry && err.reason === "container-never-started" && !/docker info/.test(err.message));
	assert.equal(redis.incrCalls, 0);
	assert.deepEqual(logged.find(([e]) => e === "job_user_unavailable")?.[1], { reason: "endpoint-unresolved" }, "why it keeps retrying is in the log");
});

test("the user the gate decided is the user that runs, and prepare stamps it for the sandbox", async () => {
	let ran = null;
	let prepOpts = null;
	const { deps: d } = deps({
		jobUserPreflight: async () => ({ user: "1234:1234", home: "/home/pi" }),
		prepareWorkspace: async (_j, _t, opts) => ((prepOpts = opts), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async (ctx) => ((ran = ctx), { code: 0, aborted: false }),
	});
	const r = await runJob(ghJob, d);
	assert.equal(r.outcome, "completed");
	assert.equal(ran.user, "1234:1234");
	assert.equal(ran.home, "/home/pi");
	assert.deepEqual(prepOpts.jobUser, { user: "1234:1234", home: "/home/pi" });
	assert.equal(Object.hasOwn(prepOpts, "podmanStore"), false, "no store from the gate, none handed on");
	// Issue #429: a podman gate's store reaches prepare, so the retained run records the store its container lived in.
	let storedOpts = null;
	const { deps: p } = deps({
		jobUserPreflight: async () => ({ user: "1234:1234", home: "/home/pi", store: "/home/op/.local/share/containers/storage" }),
		prepareWorkspace: async (_j, _t, opts) => ((storedOpts = opts), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async () => ({ code: 0, aborted: false }),
	});
	await runJob(ghJob, p);
	assert.equal(storedOpts.podmanStore, "/home/op/.local/share/containers/storage");
	assert.deepEqual(storedOpts.jobUser, { user: "1234:1234", home: "/home/pi" }, "the stamp stays the uid only");
});

test("the gate's relabel reaches runContainer as a boolean, and only a true one relabels (issue #355)", async () => {
	for (const [answer, want] of [
		[{ user: "1234:1234", home: "/home/pi", relabel: true }, true],
		[{ user: null, home: null, relabel: true }, true],
		[{ user: "1234:1234", home: "/home/pi" }, false],
		[{ user: null, home: null, relabel: "true" }, false],
	]) {
		let ran = null;
		let prepOpts = null;
		const { deps: d } = deps({
			jobUserPreflight: async () => answer,
			prepareWorkspace: async (_j, _t, opts) => ((prepOpts = opts), { workspaceDir: "/w", jobDir: "/j" }),
			runContainer: async (ctx) => ((ran = ctx), { code: 0, aborted: false }),
		});
		await runJob(ghJob, d);
		assert.equal(ran.relabel, want, JSON.stringify(answer));
		assert.equal(ran.user, answer.user);
		assert.deepEqual(prepOpts.jobUser, { user: answer.user, home: answer.home }, "the sandbox stamp stays the uid only: a sandbox re-reads its own daemon");
	}
	let plain = null;
	const { deps: d } = deps({ runContainer: async (ctx) => ((plain = ctx), { code: 0, aborted: false }) });
	await runJob(ghJob, d);
	assert.equal(plain.relabel, false, "a wiring without the gate relabels nothing");
});

test("the pickup's size reaches prepare and runContainer, and the gate's CPU count reaches runContainer, as arguments only (issue #596)", async () => {
	let ran = null;
	let prepOpts = null;
	const size = { memMiB: 1536, cpuCenti: 50, source: "project" };
	const { deps: d } = deps({
		jobSize: size,
		jobUserPreflight: async () => ({ user: "1234:1234", home: "/home/pi", hostCpus: 14, unenforced: ["--memory-swap"] }),
		prepareWorkspace: async (_j, _t, opts) => ((prepOpts = opts), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async (ctx) => ((ran = ctx), { code: 0, aborted: false }),
	});
	await runJob(ghJob, d);
	assert.deepEqual([ran.size, ran.hostCpus, ran.unenforced], [size, 14, ["--memory-swap"]], "and the flags the same read says the runtime drops");
	assert.deepEqual(prepOpts.size, size, "the retained run's manifest records it, so a sandbox reopens at it");
	assert.equal(Object.hasOwn(ran.job, "size"), false, "never through the job's data");
	// A bare wiring passes neither, so runContainer's own defaults (4g and 2, no ceiling) apply.
	let bare = null;
	let bareOpts = null;
	const { deps: b } = deps({
		jobUserPreflight: async () => ({ user: null, home: null, hostCpus: "14" }),
		prepareWorkspace: async (_j, _t, opts) => ((bareOpts = opts), { workspaceDir: "/w", jobDir: "/j" }),
		runContainer: async (ctx) => ((bare = ctx), { code: 0, aborted: false }),
	});
	await runJob(ghJob, b);
	assert.deepEqual([Object.hasOwn(bare, "size"), Object.hasOwn(bare, "hostCpus"), Object.hasOwn(bareOpts, "size"), Object.hasOwn(bare, "unenforced")], [false, false, false, false], "and a CPU count that is not an integer is not passed");
});

test("a wiring without the gate runs every job as the image's own user, exactly as before", async () => {
	let ran = null;
	const { deps: d } = deps({ runContainer: async (ctx) => ((ran = ctx), { code: 0, aborted: false }) });
	await runJob(ghJob, d);
	assert.equal(ran.user, null);
	assert.equal(ran.home, null);
});

test("an observation that could not read a host file for a moment is retried with the file named, not a runtime outage (#428)", async () => {
	const redis = fakeRedis();
	const { deps: d } = deps({ redis, observationPreflight: async () => ({ unavailable: true, reason: "file-unread", message: "/home/op/.config/containers/mounts.conf could not be read (EMFILE)" }), log: () => {} });
	await assert.rejects(
		() => runJob(ghJob, d),
		(e) => e instanceof InfraRetry && e.message === "a host file an observation the floor needs could not be read just now (/home/op/.config/containers/mounts.conf could not be read (EMFILE))",
	);
	assert.equal(redis.incrCalls, 0);
});

test("a podman keeper that does not hold RETRIES pre-spend with the keeper's own sentence, never the runtime's (#458)", async () => {
	const redis = fakeRedis();
	const logged = [];
	const keeper = "the rootless network keeper pi-dispatch-netns-keeper is not under this account's Podman, and on Podman 4.9.3 ...";
	const { deps: d, calls } = deps({ redis, egressPreflight: async () => ({ unavailable: "pi-dispatch-egress-proxy", keeper }), log: (event, fields) => logged.push([event, fields]) });
	// Its own fixed token (PR #463 round 2), for the run record, the failure hook and the terminal comment.
	await assert.rejects(() => runJob(ghJob, d), (e) => e.reason === "netns-keeper-not-holding" && e.message === keeper && e.budgetReserved === false);
	assert.equal(redis.incrCalls, 0, "nothing reserved");
	assert.ok(!calls.includes("run-container"));
	assert.ok(logged.some(([e, f]) => e === "egress_keeper_not_holding" && f.proxy === "pi-dispatch-egress-proxy" && f.reason === keeper), "the whole sentence, logged");
});

// ---- REQ-MCP-OPERATOR-SERVERS: a trigger that named MCP servers its job cannot use.

test("run.mcp: the job's proxy is asked whether it can give any site before the check, and only for a job that names a server (issue #1876)", async () => {
	for (const mcp of [["docs"], undefined]) {
		const order = [];
		const { deps: d } = deps({ proveAnySite: async (job) => { await null; order.push(["prove", job.repo]); }, checkMcp: () => (order.push(["check"]), { refused: "mcp-egress-unreachable", name: "docs", why: "x" }) });
		await runJob({ ...ghJob, ...(mcp && { mcp }) }, d);
		assert.deepEqual(order, mcp ? [["prove", ghJob.repo], ["check"]] : [["check"]]);
	}
});

test("run.mcp: a server refused for a closed site while the proxy did not say whether it gives any site is tried again, and every other refusal is final (issue #1876)", async () => {
	for (const [unread, refused, opens, again] of [[true, "mcp-egress-unreachable", true, true], [true, "mcp-egress-unreachable", false, false], [false, "mcp-egress-unreachable", true, false], [true, "mcp-package-runner", true, true], [true, "mcp-server-unknown", false, false]]) {
		const { deps: d, calls } = deps({ proveAnySite: async () => unread, checkMcp: (_job, { proved = false } = {}) => (proved && opens ? { ok: true, document: null } : { refused, name: "docs", why: "x" }) });
		const ran = runJob({ ...ghJob, mcp: ["docs"] }, d);
		if (again) await assert.rejects(ran, (e) => e.name === "InfraRetry" && e.reason === "container-never-started");
		else assert.equal((await ran).reason, refused);
		assert.ok(!calls.includes("run-container"));
	}
});

test("run.mcp: a refusal returns before the secrets resolver, the mint, the clone and the budget, and its comment names no host", async () => {
	const redis = fakeRedis();
	const posted = [];
	const { deps: d, calls } = deps({
		redis,
		checkMcp: () => ({ refused: "mcp-egress-unreachable", name: "docs", why: "internal.corp.example is not in egress-allowlist.conf" }),
		resolveSecrets: async () => (calls.push("resolve-secrets"), { ok: true, secrets: {} }),
		comment: async (_j, t) => posted.push(t),
	});
	const r = await runJob({ ...ghJob, mcp: ["docs"] }, d);
	assert.equal(r.outcome, "policy");
	assert.equal(r.reason, "mcp-egress-unreachable");
	assert.equal(r.budgetReserved, false);
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("resolve-secrets") && !calls.includes("prepare") && !calls.some((c) => c.startsWith("mint")), JSON.stringify(calls));
	assert.match(posted[0], /MCP server "docs"/);
	assert.match(posted[0], /egress policy does not let a job reach that server/);
	assert.doesNotMatch(posted[0], /internal\.corp|allowlist\.conf/, "the reason's detail is for the log, never the public thread");
});

test("run.mcp: an overlay that may read on a retry is retried (InfraRetry), never refused", async () => {
	const { deps: d } = deps({ checkMcp: () => ({ unavailable: "EIO" }) });
	await assert.rejects(runJob({ ...ghJob, mcp: ["docs"] }, d), (e) => e instanceof InfraRetry);
});

test("run.mcp: the passed document reaches prepare, and a job with none prepares exactly as before", async () => {
	const document = { version: 1, servers: { docs: { type: "http", url: "https://h/mcp" } }, refs: { docs: [] } };
	const seen = [];
	const { deps: d } = deps({ checkMcp: () => ({ ok: true, document }), prepareWorkspace: async (_job, _token, options) => (seen.push(options), { workspaceDir: "/w", jobDir: "/j" }) });
	assert.equal((await runJob({ ...ghJob, mcp: ["docs"] }, d)).outcome, "completed");
	assert.equal(seen[0].mcp, document);
	const plain = [];
	const { deps: d2 } = deps({ prepareWorkspace: async (_job, _token, options) => (plain.push(options), { workspaceDir: "/w", jobDir: "/j" }) });
	assert.equal((await runJob(ghJob, d2)).outcome, "completed");
	assert.equal("mcp" in plain[0], false);
});

test("run.mcp: an unwired processor refuses a job that names a server, and passes one that names none", async () => {
	const { deps: d } = deps({});
	delete d.checkMcp;
	assert.equal((await runJob({ ...ghJob, mcp: ["docs"] }, d)).reason, "mcp-config-invalid");
	// Any list present, not only a well-formed one: a shape the loader never writes must not pass as "none".
	for (const mcp of [null, "docs", { docs: true }, []]) assert.equal((await runJob({ ...ghJob, mcp }, d)).reason, "mcp-config-invalid", JSON.stringify(mcp));
	assert.equal((await runJob(ghJob, d)).outcome, "completed");
});

test("run.mcp: prepare writes the document to the job folder, read-only, and nothing when there is none", async () => {
	const jobsDir = tempDir("pi-dispatch-mcp-prep-");
	const prepare = makePrepareWorkspace({ jobsDir, preparers: { github: async (_job, _token, { jobDir }) => ({ workspaceDir: jobDir, jobDir }) } });
	const document = { version: 1, autoEnableCodemode: true, codemodeModels: false, servers: { docs: { type: "http", url: "https://h/mcp" } }, refs: { docs: ["T"] } };
	const prepared = await prepare(ghJob, "tok", { mcp: document });
	const file = `${prepared.jobDir}/mcp.json`;
	assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), document);
	const { statSync } = await import("node:fs");
	assert.equal(statSync(file).mode & 0o777, 0o444);
	const none = await prepare(ghJob, "tok", {});
	assert.ok(!readdirSync(none.jobDir).includes("mcp.json"));
});

test("a venue's own refusal (#683) is a policy result before any spend, with the venue's fixed sentence and the reason it names", async () => {
	const redis = fakeRedis();
	const texts = [];
	const logged = [];
	const { deps: d, calls } = deps({
		redis,
		observationPreflight: async () => ({ venueRefused: { reason: "openshell-gateway-not-local", comment: "Refused: fixed words. Not run." } }),
		comment: async (_j, t) => texts.push(t),
		log: (event, fields) => logged.push([event, fields]),
	});
	const r = await runJob(ghJob, d);
	assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", "openshell-gateway-not-local", false]);
	assert.equal(redis.incrCalls, 0, "nothing reserved");
	assert.ok(!calls.includes("run-container") && !calls.includes("prepare") && !calls.some((c) => c.startsWith("mint:")));
	assert.deepEqual(texts, ["Refused: fixed words. Not run."]);
	assert.ok(logged.some(([e, f]) => e === "refused_venue" && f.reason === "openshell-gateway-not-local"));
});

test("a folder job on a venue that declares localFolders absent is refused before any spend, the loader's blind spot (#683)", async () => {
	// A trigger with no run.backend on a deployment whose DEFAULT is such a venue: the loader could not see it.
	const redis = fakeRedis();
	const texts = [];
	const { deps: d, calls } = deps({ redis, blessedBackends: ["openshell"], comment: async (_j, t) => texts.push(t), log: () => {} });
	const r = await runJob({ kind: "local", folder: "/home/sam/proj", task: "t", provider: "anthropic", model: "m", maxTurns: 5 }, d);
	assert.deepEqual([r.outcome, r.reason, r.budgetReserved], ["policy", "venue-local-folders-unsupported", false]);
	assert.equal(redis.incrCalls, 0);
	assert.ok(!calls.includes("run-container"));
	assert.match(texts[0], /copies a job's files/);
	// The same job on a binding venue is not refused for it.
	const { deps: ok } = deps({ redis: fakeRedis(), blessedBackends: ["local"], observationPreflight: async () => ({ venueRefused: { reason: "stop-here", comment: "x" } }), comment: async () => {}, log: () => {} });
	assert.equal((await runJob({ kind: "local", folder: "/home/sam/proj", task: "t", provider: "anthropic", model: "m", maxTurns: 5 }, ok)).reason, "stop-here", "past the folder check, stopped at the next gate");
});

test("watch classifier credential is probed before mint, prepare, token reads or budget reservation", async () => {
	const redis = fakeRedis(); const probes = []; const logs = []; let tokenReads = 0;
	const { deps: d, calls } = deps({ redis: { ...redis, get() { tokenReads++; return null; } }, checkProviderCredential: (job) => { probes.push(job.provider); return job.provider === "openrouter" ? { ok: false, message: "private credential-path detail" } : { ok: true }; }, log: (event, fields) => logs.push({ event, fields }) });
	const job = { kind: "local", folder: "/srv/shop", provider: "anthropic", model: "m", maxTurns: 5, watch: { findingId: "a".repeat(64) }, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" } };
	const result = await runJob(job, d);
	assert.equal(result.reason, "provider-unconfigured"); assert.equal(result.budgetReserved, false);
	assert.deepEqual(probes, ["anthropic", "openrouter"]); assert.equal(redis.incrCalls, 0); assert.equal(tokenReads, 0);
	assert.equal(calls.includes("prepare"), false); assert.equal(calls.includes("run-container"), false); assert.equal(calls.some((call) => call.startsWith("mint:")), false);
	assert.equal(JSON.stringify(logs).includes("private credential-path"), false); assert.equal(logs.find((row) => row.event === "refused_provider_unconfigured").fields.provider, "openrouter");
});
test("an indeterminate classifier credential read retries infrastructure without reserving or running", async () => {
	const redis = fakeRedis(); const { deps: d, calls } = deps({ redis, checkProviderCredential: (job) => job.provider === "openrouter" ? { ok: false, unavailable: "EIO" } : { ok: true } });
	await assert.rejects(() => runJob({ kind: "local", folder: "/srv/shop", provider: "anthropic", model: "m", maxTurns: 5, watch: {}, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" } }, d), (error) => error.name === "InfraRetry" && error.reason === "container-never-started");
	assert.equal(redis.incrCalls, 0); assert.equal(calls.includes("run-container"), false);
});

test("watch classifier credential bindings refuse before invoking a secret resolver", async () => {
	const { deps: d, calls } = deps({ resolveSecrets() { assert.fail("a known classifier key collision is refused before reading any secret"); }, checkProviderCredential: () => ({ ok: true }) });
	const result = await runJob({ kind: "local", folder: "/srv/shop", provider: "anthropic", model: "m", maxTurns: 5, watch: {}, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, secrets: { OPENROUTER_API_KEY: "opaque-secret-reference" } }, d);
	assert.equal(result.reason, "secret-name-reserved"); assert.equal(result.budgetReserved, false);
	assert.equal(d.redis.incrCalls, 0); assert.equal(calls.includes("prepare"), false); assert.equal(calls.includes("run-container"), false);
});

test("subscription preparation refuses before mint, workspace and either budget reservation", async () => {
	const { deps: d, calls } = deps({ prepareSubscriptionAuth: async () => ({ ok: false, reason: "auth-reauth-required" }) });
	const result = await runJob(ghJob, d);
	assert.equal(result.reason, "auth-reauth-required");
	assert.equal(result.budgetReserved, false);
	assert.equal(d.redis.incrCalls, 0);
	assert.deepEqual(calls, []);
});

test("only a private access snapshot reaches the container, and final binding validation precedes spawn", async () => {
	const snapshot = { provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "private-access" } };
	const { deps: d, calls } = deps({ prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [snapshot] }), validateSubscriptionAuth: async (entries) => (calls.push("auth-validate"), entries[0] === snapshot), runContainer: async (bag) => {
		assert.equal(bag.subscriptionAuth[0], snapshot);
		assert.equal(JSON.stringify(bag.job).includes("private-access"), false);
		calls.push("run-container");
		return { code: 0, aborted: false };
	} });
	const result = await runJob(ghJob, d);
	assert.equal(result.outcome, "completed");
	assert.ok(calls.indexOf("auth-validate") < calls.indexOf("run-container"));
	assert.equal(JSON.stringify(result).includes("private-access"), false);
});

test("subscription refresh infrastructure failures retry without a paid container", async () => {
	const { deps: d, calls } = deps({ prepareSubscriptionAuth: async () => ({ ok: false, reason: "auth-network-unavailable", unavailable: true }) });
	await assert.rejects(() => runJob(ghJob, d), InfraRetry);
	assert.equal(d.redis.incrCalls, 0);
	assert.deepEqual(calls, []);
});

// Issue #1172: `job_failed` logs the retry's message alone, so the message says which answer it was, as a token only.
test("an unavailable subscription answer names its branch in the retry's message, never text that is no token", async () => {
	for (const [answer, message] of [
		[{ reason: "auth-usage-unavailable", why: "subscription-stale-state" }, "subscription authentication unavailable (usage: subscription-stale-state)"],
		[{ reason: "auth-usage-unavailable", why: "auth-binding-changed" }, "subscription authentication unavailable (usage: auth-binding-changed)"],
		[{ reason: "auth-store-unavailable" }, "subscription authentication unavailable (auth-store-unavailable)"],
		[{ reason: "auth-usage-unavailable", why: "Usage endpoint answered 500" }, "subscription authentication unavailable (auth-usage-unavailable)"],
		[{ reason: "The store at /home/op said no" }, "subscription authentication unavailable"],
	]) {
		const { deps: d, calls } = deps({ prepareSubscriptionAuth: async () => ({ ok: false, managed: true, unavailable: true, ...answer }) });
		await assert.rejects(() => runJob(ghJob, d), error => error instanceof InfraRetry && error.message === message && error.reason === "container-never-started" && error.budgetReserved === false);
		assert.deepEqual(calls, []);
	}
});

// Issue #800: what a job loaded rides the same two ways out as the canary's word (`runJob`), so no InfraRetry list knows it.
const LOADED_IMAGE = { ok: true, image: "pi-job:4.3.1", imageDigest: `sha256:${"a".repeat(64)}`, piVersion: "1.5.0", capabilities: ["exitAuth"] };
const reportedLoaded = (over = {}) => ({ v: 1, runner: "reported", at: "session", cut: null, image: null, imageDigest: null, imagePi: null, pi: "1.5.0", flow: null, sources: [], mcp: [{ name: "linear", state: "timeout", tools: 0 }], tools: { active: 4, own: ["read"], job: [] }, problems: { failed: 0, dropped: 0, mcp: 1 }, leftOut: { tools: [], packages: false, overlayExtensions: false, restricted: false }, ...over });

test("`loaded` rides a completed run's result, with the image's facts the worker read itself", async () => {
	const { deps: d } = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 0, aborted: false, loaded: reportedLoaded({ at: "ready" }) }) });
	const result = await runJob(ghJob, d);
	assert.equal(result.outcome, "completed");
	assert.equal(result.loaded.runner, "reported");
	assert.equal(result.loaded.at, "ready");
	assert.deepEqual([result.loaded.image, result.loaded.imageDigest, result.loaded.imagePi], [LOADED_IMAGE.image, LOADED_IMAGE.imageDigest, "1.5.0"]);
	assert.equal(buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result }).loaded.image, LOADED_IMAGE.image);
});

test("a server that timed out exits 1 and retries, and that attempt's record still says which server stopped it", async () => {
	const { deps: d } = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 1, aborted: false, exitReason: null, loaded: reportedLoaded() }) });
	let thrown;
	await assert.rejects(() => runJob(ghJob, d), (e) => ((thrown = e), e instanceof InfraRetry && e.reason === CONTAINER_INFRA_EXIT));
	assert.deepEqual(thrown.loaded.mcp, [{ name: "linear", state: "timeout", tools: 0 }], "on the throw itself, with no InfraRetry list naming it");
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, error: thrown });
	assert.equal(record.outcome, "failed");
	assert.deepEqual(record.loaded.mcp, [{ name: "linear", state: "timeout", tools: 0 }]);
	assert.equal(record.loaded.image, LOADED_IMAGE.image);
	assert.deepEqual(Object.keys(record).slice(-2), ["loaded", "v"]);
});

test("`mcp-unavailable` (exit 2) and an unknown exit keep what the job loaded the same way", async () => {
	const stopped = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 2, aborted: false, exitReason: "mcp-unavailable", loaded: reportedLoaded({ mcp: [{ name: "linear", state: "failed", tools: 0 }] }) }) });
	const refused = await runJob(ghJob, stopped.deps);
	assert.equal(refused.reason, "mcp-unavailable");
	assert.deepEqual(refused.loaded.mcp, [{ name: "linear", state: "failed", tools: 0 }]);
	const killed = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 137, aborted: false, loaded: reportedLoaded() }) });
	await assert.rejects(() => runJob(ghJob, killed.deps), (e) => e instanceof InfraRetry && e.reason === CONTAINER_EXIT_UNKNOWN && e.loaded.at === "session");
});

test("a line from an older runner gives `absent`, the image's facts kept: the container's value stands in for nothing", async () => {
	const { deps: d } = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 0, aborted: false }) });
	const result = await runJob(ghJob, d);
	assert.equal(result.loaded.runner, "absent");
	assert.equal(result.loaded.at, null);
	assert.deepEqual(result.loaded.sources, []);
	assert.equal(result.loaded.image, LOADED_IMAGE.image);
});

test("a refusal after the image is known names the image and has no runner part, and one before it has no key at all", async () => {
	const overBudget = deps({ redis: fakeRedis(10), imagePreflight: async () => LOADED_IMAGE });
	const refused = await runJob(ghJob, overBudget.deps);
	assert.equal(refused.reason, "over-budget");
	assert.equal(overBudget.calls.includes("run-container"), false);
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: refused });
	assert.deepEqual(record.loaded, { v: 1, runner: "absent", at: null, cut: null, image: LOADED_IMAGE.image, imageDigest: LOADED_IMAGE.imageDigest, imagePi: "1.5.0", pi: null, flow: null, sources: [], mcp: null, tools: null, problems: null, leftOut: null });

	const missing = deps({ imagePreflight: async () => ({ missing: "nope:1" }) });
	assert.equal(Object.hasOwn(await runJob(ghJob, missing.deps), "loaded"), false, "no image on this host: byte-identical to before");
	const forge = deps({ imagePreflight: async () => ({ forgeUnsupported: "pi-job:1", kind: "github", declared: ["gitlab"] }) });
	assert.equal(Object.hasOwn(await runJob(ghJob, forge.deps), "loaded"), false);
	const noName = deps({ imagePreflight: async () => ({ ok: true }) });
	assert.equal(Object.hasOwn(await runJob(ghJob, noName.deps), "loaded"), false, "a preflight that names no image adds nothing");
	await assert.rejects(() => runJob(ghJob, deps({ imagePreflight: async () => ({ unavailable: "pi-job:1" }) }).deps), (e) => e instanceof InfraRetry && !Object.hasOwn(e, "loaded"));
});

// Issue #800: which commit the repository's part came from, beside the image's facts and by the same two ways out.
const LOADED_BASE = "c".repeat(40);
const preparedAtBase = async () => ({ workspace: "/w", jobDir: "/j", sha: LOADED_BASE });

test("the base commit is what the worker prepared, on every way out of a run that reached its container", async () => {
	const reported = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => ({ code: 0, aborted: false, loaded: reportedLoaded({ at: "ready" }) }) });
	const result = await runJob(ghJob, reported.deps);
	assert.equal(result.loaded.baseSha, LOADED_BASE);
	assert.equal(buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result }).loaded.baseSha, LOADED_BASE);

	const silent = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => ({ code: 0, aborted: false }) });
	const absent = await runJob(ghJob, silent.deps);
	assert.deepEqual([absent.loaded.runner, absent.loaded.baseSha], ["absent", LOADED_BASE], "a container that said nothing still ran at it");

	const infra = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => ({ code: 1, aborted: false, exitReason: null, loaded: reportedLoaded() }) });
	await assert.rejects(() => runJob(ghJob, infra.deps), (e) => e instanceof InfraRetry && e.loaded.baseSha === LOADED_BASE, "a retried attempt's record, the one a person opens to find out why");

	const wrapped = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => { throw new InfraRetry("the provider failure could not be recorded", { reason: "container-infra-exit", exitCode: 1, loaded: reportedLoaded() }); } });
	await assert.rejects(() => runJob(ghJob, wrapped.deps), (e) => e.loaded.runner === "reported" && e.loaded.baseSha === LOADED_BASE, "a throw that holds the line keeps it, with the worker's facts added");

	const unimaged = deps({ imagePreflight: async () => ({ ok: true }), prepareWorkspace: preparedAtBase, runContainer: async () => ({ code: 0, aborted: false, loaded: reportedLoaded({ at: "ready" }) }) });
	assert.equal((await runJob(ghJob, unimaged.deps)).loaded.baseSha, LOADED_BASE, "a preflight that names no image takes nothing from what the prepare said");
});

test("the base commit is never the container's to say, and a run prepared at none has no key", async () => {
	const forged = "f".repeat(40);
	const lying = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => ({ code: 0, aborted: false, loaded: reportedLoaded({ at: "ready", baseSha: forged }) }) });
	assert.equal((await runJob(ghJob, lying.deps)).loaded.baseSha, LOADED_BASE);
	const wrapped = deps({ imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase, runContainer: async () => { throw new InfraRetry("x", { reason: "container-infra-exit", exitCode: 1, loaded: reportedLoaded({ baseSha: forged }) }); } });
	await assert.rejects(() => runJob(ghJob, wrapped.deps), (e) => e.loaded.baseSha === LOADED_BASE);
	const noSha = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => ({ code: 0, aborted: false, loaded: reportedLoaded({ at: "ready" }) }) });
	assert.equal(Object.hasOwn((await runJob(ghJob, noSha.deps)).loaded, "baseSha"), false, "this file's default preparer names none");
});

test("a refusal before the container stays as it is: the prepare's commit is noted only when the container is about to start", async () => {
	const overBudget = deps({ redis: fakeRedis(10), imagePreflight: async () => LOADED_IMAGE, prepareWorkspace: preparedAtBase });
	const refused = await runJob(ghJob, overBudget.deps);
	assert.equal(refused.reason, "over-budget");
	const record = buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result: refused });
	assert.deepEqual(record.loaded, { v: 1, runner: "absent", at: null, cut: null, image: LOADED_IMAGE.image, imageDigest: LOADED_IMAGE.imageDigest, imagePi: "1.5.0", pi: null, flow: null, sources: [], mcp: null, tools: null, problems: null, leftOut: null });
});

test("a throw out of the run's wrapper that holds a verified line keeps it, with the image's facts added: `runJob` does not put the image alone over it", async () => {
	const { deps: d } = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => { throw new InfraRetry("the provider failure could not be recorded", { reason: "container-infra-exit", exitCode: 1, loaded: reportedLoaded() }); } });
	let thrown;
	await assert.rejects(() => runJob(ghJob, d), (e) => ((thrown = e), e instanceof InfraRetry));
	assert.equal(thrown.loaded.runner, "reported");
	assert.equal(thrown.loaded.at, "session");
	assert.deepEqual(thrown.loaded.mcp, [{ name: "linear", state: "timeout", tools: 0 }]);
	assert.deepEqual([thrown.loaded.image, thrown.loaded.imageDigest, thrown.loaded.imagePi], [LOADED_IMAGE.image, LOADED_IMAGE.imageDigest, "1.5.0"]);
	const noImage = deps({ imagePreflight: async () => ({ ok: true }), runContainer: async () => { throw new InfraRetry("x", { reason: "container-infra-exit", loaded: reportedLoaded() }); } });
	await assert.rejects(() => runJob(ghJob, noImage.deps), (e) => e.loaded.runner === "reported" && e.loaded.image === null, "a preflight that named no image takes nothing from it");
});

test("an InfraRetry holds `loaded` only when it was given one, so no other throw claims to hold what a job loaded", () => {
	assert.equal(Object.hasOwn(new InfraRetry("x", {}), "loaded"), false);
	assert.equal(Object.hasOwn(new InfraRetry("x", { loaded: undefined }), "loaded"), false);
	assert.equal(Object.hasOwn(new InfraRetry("x", { loaded: null }), "loaded"), false);
	const held = reportedLoaded();
	assert.equal(new InfraRetry("x", { loaded: held }).loaded, held);
});

test("a throw before the container started keeps the image alone, and never a line of an earlier attempt", async () => {
	const { deps: d } = deps({ imagePreflight: async () => LOADED_IMAGE, runContainer: async () => { throw new InfraRetry("container-never-started", { reason: "container-never-started" }); } });
	let thrown;
	await assert.rejects(() => runJob(ghJob, d), (e) => ((thrown = e), e instanceof InfraRetry));
	assert.equal(thrown.loaded.runner, "absent");
	assert.equal(thrown.loaded.image, LOADED_IMAGE.image);
});


test("short subscription leases require host-observed renewal support, never a queued opt-in", async () => {
	const full = ["subscriptionAuth", "idleWatch", "credentialRefresh", "subscriptionLease"];
	for (const missing of [null, "subscriptionLease", "idleWatch", "credentialRefresh", "stop", "extend"]) {
		let mode;
		const { deps: d } = deps({
			imagePreflight: async () => ({ ok: true, capabilities: full.filter((cap) => cap !== missing) }),
			activityLimits: { idleMinutes: 15, stallMinutes: 240 },
			requestStop: missing === "stop" ? undefined : () => {},
			extendSubscriptionAuth: missing === "extend" ? undefined : async () => null,
			prepareSubscriptionAuth: async (_job, options) => { mode = options.renewable; return { ok: true, snapshots: [] }; },
		});
		assert.equal((await runJob({ ...ghJob, renewable: true, subscriptionLease: true }, d)).outcome, "completed");
		assert.equal(mode, missing === null, String(missing));
	}
});

// --- Issue #967: a declared run secret is the main provider's credential ---

const declaredJob = { kind: "github", repo: "org/repo", provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 20, secrets: { OPENROUTER_API_KEY: "op://ci/or/key" } };
/** The wired gate's answers (start.mjs): the declared name before the resolver, the value's verdict after it. */
const declaringGate = (seen = []) => (job, options = {}) => {
	seen.push({ provider: job.provider, secrets: options.secrets ?? null });
	if (job.provider !== "openrouter") return { ok: true };
	if (options.secrets === undefined || options.secrets === null) return { ok: true, declared: "OPENROUTER_API_KEY" };
	return typeof options.secrets.OPENROUTER_API_KEY === "string" && options.secrets.OPENROUTER_API_KEY !== "" ? { ok: true, declared: "OPENROUTER_API_KEY" } : { ok: false, message: "the declared run secret OPENROUTER_API_KEY has no value" };
};

test("issue #967: the declared main credential's name reaches the resolver, the re-check and runContainer, and nothing else", async () => {
	const seen = [];
	const resolverSaw = [];
	const containerSaw = [];
	const logs = [];
	const secrets = { OPENROUTER_API_KEY: "sk-or-declared-private" };
	const { deps: d } = deps({
		checkProviderCredential: declaringGate(seen),
		resolveSecrets: async (_job, options) => (resolverSaw.push(options), { ok: true, secrets }),
		runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }),
		log: (event, fields) => logs.push({ event, fields }),
	});
	const result = await runJob(declaredJob, d);
	assert.equal(result.outcome, "completed");
	assert.deepEqual(resolverSaw, [{ mainCredential: "OPENROUTER_API_KEY" }]);
	assert.deepEqual(seen.map((row) => row.secrets), [null, secrets], "asked again with the resolved values, before anything spent");
	assert.equal(containerSaw[0].mainCredential, "OPENROUTER_API_KEY", "an argument of its own");
	assert.equal(containerSaw[0].job.mainCredential, undefined, "never a job field");
	assert.deepEqual(logs.find((row) => row.event === "provider_credential_declared")?.fields, { provider: "openrouter", name: "OPENROUTER_API_KEY" });
	assert.equal(JSON.stringify(logs).includes("sk-or-declared-private"), false, "names only, never the value");
	assert.equal(JSON.stringify(logs).includes("op://ci/or/key"), false, "nor the reference");

	// A job that declares nothing resolves and runs exactly as before: no option, no argument, no second ask.
	const plainSeen = [];
	const plainResolver = [];
	const plainContainer = [];
	const { deps: e } = deps({
		checkProviderCredential: declaringGate(plainSeen),
		resolveSecrets: async (_job, options) => (plainResolver.push(options), { ok: true, secrets: { STRIPE_KEY: "x" } }),
		runContainer: async (ctx) => (plainContainer.push(ctx), { code: 0, aborted: false }),
	});
	assert.equal((await runJob({ ...ghJob, secrets: { STRIPE_KEY: "op://ci/stripe" } }, e)).outcome, "completed");
	assert.deepEqual(plainResolver, [{}]);
	assert.equal(plainSeen.length, 1);
	assert.equal("mainCredential" in plainContainer[0], false);
});

test("issue #967: a role provider's declared verdict is not the main job's credential", async () => {
	// The watch classifier's verdict, declared or not, never names the main one: since issue #997 a declared role key
	// reaches the container as an argument of its own (`secondaryCredential`), pinned below.
	const resolverSaw = [];
	const { deps: d } = deps({
		checkProviderCredential: (job) => (job.provider === "openrouter" ? { ok: true, declared: "OPENROUTER_API_KEY" } : { ok: true }),
		resolveSecrets: async (_job, options) => (resolverSaw.push(options), { profileUnknown: "default" }),
	});
	const result = await runJob({ kind: "local", folder: "/srv/shop", provider: "anthropic", model: "m", maxTurns: 5, watch: {}, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, secrets: { STRIPE_KEY: "op://ci/stripe" } }, d);
	assert.equal(result.reason, "secret-profile-unknown");
	assert.deepEqual(resolverSaw, [{}]);
});

test("issue #967: a declared credential the resolved values do not carry refuses as provider-unconfigured, before mint, clone or any reserve", async () => {
	for (const resolvedSecrets of [{}, { OPENROUTER_API_KEY: "" }]) {
		const redis = fakeRedis();
		let tokenReads = 0;
		const posted = [];
		const { deps: d, calls } = deps({
			redis: { ...redis, get: async () => (tokenReads++, null) },
			checkProviderCredential: declaringGate(),
			resolveSecrets: async () => ({ ok: true, secrets: resolvedSecrets }),
			comment: async (_job, text) => posted.push(text),
		});
		const result = await runJob(declaredJob, d);
		assert.deepEqual([result.outcome, result.reason, result.budgetReserved], ["policy", "provider-unconfigured", false]);
		assert.equal(tokenReads, 0);
		assert.equal(redis.incrCalls, 0);
		assert.ok(!calls.some((call) => call.startsWith("mint:") || call === "prepare" || call === "run-container"));
		assert.match(posted[0], /no usable credential for the "openrouter" provider/);
	}
});

test("issue #967: a re-check that no longer declares the same name refuses as provider-unconfigured, never trusting the pickup's answer", async () => {
	// A backstop the wired gate does not reach (it derives the name from the same job both times), held at the seam.
	for (const after of [{ ok: true }, { ok: true, declared: "OTHER_API_KEY" }]) {
		const redis = fakeRedis();
		const { deps: d, calls } = deps({ redis, checkProviderCredential: (_job, options = {}) => (options.secrets ? after : { ok: true, declared: "OPENROUTER_API_KEY" }), resolveSecrets: async () => ({ ok: true, secrets: { OPENROUTER_API_KEY: "sk-or-declared" } }) });
		const result = await runJob(declaredJob, d);
		assert.deepEqual([result.reason, result.budgetReserved], ["provider-unconfigured", false], JSON.stringify(after));
		assert.equal(redis.incrCalls, 0);
		assert.ok(!calls.some((call) => call.startsWith("mint:") || call === "run-container"));
	}
});

test("issue #967: a provider bound to a subscription after the pickup refuses the declared binding as secret-name-reserved; an unread verdict retries", async () => {
	const managedAfter = (verdict) => (job, options = {}) => (options.secrets ? verdict : { ok: true, declared: "OPENROUTER_API_KEY" });
	for (const [over, expected] of [
		[{ checkProviderCredential: managedAfter({ ok: false, managed: true, reason: "auth-reauth-required", unavailable: false }) }, "secret-name-reserved"],
		[{ checkProviderCredential: managedAfter({ ok: true, managed: true }) }, "secret-name-reserved"],
		// The access snapshot taken between the two asks covers the provider, though the gate still says declared.
		[{ checkProviderCredential: declaringGate(), prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [{ provider: "openrouter", env: { OPENROUTER_API_KEY: "subscription" } }] }) }, "secret-name-reserved"],
		[{ checkProviderCredential: managedAfter({ ok: false, managed: true, reason: "auth-store-unavailable", unavailable: true }) }, "retry"],
	]) {
		const redis = fakeRedis();
		const posted = [];
		const { deps: d, calls } = deps({ redis, resolveSecrets: async () => ({ ok: true, secrets: { OPENROUTER_API_KEY: "sk-or-declared" } }), comment: async (_job, text) => posted.push(text), ...over });
		if (expected === "retry") await assert.rejects(() => runJob(declaredJob, d), (error) => error.name === "InfraRetry" && error.reason === "container-never-started");
		else {
			const result = await runJob(declaredJob, d);
			assert.deepEqual([result.reason, result.budgetReserved], [expected, false]);
			assert.match(posted[0], /`OPENROUTER_API_KEY`/);
			assert.equal(posted[0].includes("sk-or-declared"), false);
		}
		assert.equal(redis.incrCalls, 0);
		assert.ok(!calls.some((call) => call.startsWith("mint:") || call === "prepare" || call === "run-container"));
	}
});

test("auxiliary credentials are resolved from declared secrets before mint, clone or any budget hold", async () => {
	for (const unavailable of [false, true]) {
		const redis = fakeRedis();
		let tokenReads = 0;
		const secrets = { OPENROUTER_API_KEY: "declared-private-key" };
		const probes = [];
		const { deps: d, calls } = deps({ redis: { ...redis, get: async () => (tokenReads++, null) }, resolveSecrets: async () => ({ secrets }), checkProviderCredential: (candidate, options) => {
			probes.push(candidate.provider);
			if (candidate.provider !== "openrouter") return { ok: true };
			assert.equal(options.secrets, secrets);
			return unavailable ? { ok: false, unavailable: "EIO" } : { ok: false };
		} });
		const panel = { ...ghJob, secrets: { OPENROUTER_API_KEY: "env:OPENROUTER_API_KEY" }, models: ["anthropic/m", "openrouter/frontier"], auxiliaryModels: ["openrouter/frontier"], maxCostMicros: 1_000_000 };
		if (unavailable) await assert.rejects(() => runJob(panel, d), error => error.name === "InfraRetry" && error.reason === "container-never-started");
		else { const result = await runJob(panel, d); assert.equal(result.reason, "provider-unconfigured"); assert.equal(result.budgetReserved, false); }
		assert.deepEqual(probes, ["anthropic", "openrouter"]);
		assert.equal(tokenReads, 0);
		assert.equal(redis.incrCalls, 0);
		assert.ok(!calls.some(call => call.startsWith("mint:") || call === "prepare" || call === "run-container"));
	}
});

test("issue #999: a declared key for an auxiliary provider bound to a subscription is refused as secret-name-reserved before the mint, as the main one is", async () => {
	const panel = { ...ghJob, provider: "openrouter", model: "deepseek/deepseek-chat", models: ["openrouter/deepseek/deepseek-chat", "anthropic/claude-sonnet-4-5"], auxiliaryModels: ["anthropic/claude-sonnet-4-5"], maxCostMicros: 1_000_000, secrets: { ANTHROPIC_API_KEY: "op://ci/a/key" } };
	const run = async (job, over) => {
		const posted = [];
		const { deps: d, calls } = deps({ resolveSecrets: async () => ({ ok: true, secrets: Object.fromEntries(Object.keys(job.secrets).map((name) => [name, "sk-ant-api03-private"])) }), comment: async (_job, text) => posted.push(text), ...over });
		return { result: await runJob(job, d), calls, posted };
	};
	// Bound when the gate asks after the resolver, or by the access snapshot taken since the pickup.
	const managed = { checkProviderCredential: (job) => (job.provider === "anthropic" ? { ok: true, managed: true } : { ok: true }) };
	const snapshot = { checkProviderCredential: () => ({ ok: true }), prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "subscription" } }] }) };
	for (const over of [managed, snapshot]) {
		const { result, calls, posted } = await run(panel, over);
		assert.deepEqual([result.reason, result.budgetReserved], ["secret-name-reserved", false]);
		assert.match(posted.at(-1), /`ANTHROPIC_API_KEY`/);
		assert.equal(posted.join("").includes("sk-ant-api03-private"), false);
		assert.ok(!calls.some((call) => call.startsWith("mint:") || call === "prepare" || call === "run-container"));
	}
	// Without the binding the bound auxiliary provider runs on its subscription, as before.
	const plain = await run({ ...panel, secrets: { STRIPE_KEY: "op://ci/stripe" } }, managed);
	assert.equal(plain.result.outcome, "completed", JSON.stringify(plain.result));
});

// --- Issue #997: a watch rule's decide model takes a declared key on the main provider's rule ---

test("issue #997: a watch classifier's declared key passes the gate, the reserved names and the re-check, and reaches the container as its own argument", async () => {
	const watchJob = { kind: "local", folder: "/srv/shop", provider: "anthropic", model: "m", maxTurns: 5, watch: { findingId: "a".repeat(64) }, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, secrets: { OPENROUTER_API_KEY: "op://ci/or", STRIPE_KEY: "op://ci/stripe" } };
	const gate = (job, options = {}) => {
		if (job.provider !== "openrouter") return { ok: true };
		if (!options.secrets) return { ok: true, declared: "OPENROUTER_API_KEY" };
		return typeof options.secrets.OPENROUTER_API_KEY === "string" && options.secrets.OPENROUTER_API_KEY !== "" ? { ok: true, declared: "OPENROUTER_API_KEY" } : { ok: false };
	};
	const run = async (over, resolved = { OPENROUTER_API_KEY: "sk-or-role-private", STRIPE_KEY: "stripe" }) => {
		const containerSaw = [];
		const logs = [];
		const { deps: d, calls } = deps({ checkProviderCredential: gate, resolveSecrets: async () => ({ ok: true, secrets: { ...resolved } }), runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }), log: (event, fields) => logs.push({ event, fields }), ...over });
		return { result: await runJob(watchJob, d), containerSaw, logs, calls };
	};
	const ran = await run({});
	assert.equal(ran.containerSaw.length, 1, JSON.stringify(ran.result));
	assert.equal(ran.containerSaw[0].secondaryCredential, "OPENROUTER_API_KEY");
	assert.equal("mainCredential" in ran.containerSaw[0], false, "the investigation's provider keeps the host's credential");
	assert.equal(ran.containerSaw[0].secrets.OPENROUTER_API_KEY, "sk-or-role-private");
	assert.deepEqual(ran.logs.find((row) => row.event === "provider_credential_declared")?.fields, { provider: "openrouter", name: "OPENROUTER_API_KEY" });
	assert.equal(JSON.stringify(ran.logs).includes("sk-or-role-private"), false);
	// The value is judged after the resolver: an empty one refuses, and a provider bound since the pickup owns its credentials.
	const empty = await run({}, { OPENROUTER_API_KEY: "", STRIPE_KEY: "stripe" });
	assert.deepEqual([empty.result.reason, empty.result.budgetReserved], ["provider-unconfigured", false]);
	const bound = await run({ checkProviderCredential: (job, options = {}) => (job.provider === "openrouter" && options.secrets ? { ok: true, managed: true } : gate(job, options)) });
	assert.deepEqual([bound.result.reason, bound.result.budgetReserved], ["secret-name-reserved", false]);
	// An access snapshot taken since the pickup covers the classifier's provider while the service answers unmanaged.
	const snapshot = await run({ prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [{ provider: "openrouter", env: { OPENROUTER_API_KEY: "subscription" } }] }) });
	assert.deepEqual([snapshot.result.reason, snapshot.result.budgetReserved], ["secret-name-reserved", false]);
	for (const refused of [empty, bound, snapshot]) assert.ok(!refused.calls.some((call) => call.startsWith("mint:") || call === "prepare" || call === "run-container"));
});

test("issue #997: a watch classifier on the investigation's provider shares the main declared key", async () => {
	const containerSaw = [];
	const resolverSaw = [];
	const { deps: d } = deps({
		checkProviderCredential: (job) => (job.provider === "openrouter" ? { ok: true, declared: "OPENROUTER_API_KEY" } : { ok: true }),
		resolveSecrets: async (_job, options) => (resolverSaw.push(options), { ok: true, secrets: { OPENROUTER_API_KEY: "sk-or-shared" } }),
		runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }),
	});
	const result = await runJob({ kind: "local", folder: "/srv/shop", provider: "openrouter", model: "deepseek/deepseek-chat", maxTurns: 5, watch: { findingId: "b".repeat(64) }, watchDecisionModel: { provider: "openrouter", id: "typesafe/jev-1.13" }, secrets: { OPENROUTER_API_KEY: "op://ci/or" } }, d);
	assert.equal(result.outcome, "completed", JSON.stringify(result));
	assert.deepEqual(resolverSaw, [{ mainCredential: "OPENROUTER_API_KEY" }]);
	assert.equal(containerSaw[0].mainCredential, "OPENROUTER_API_KEY");
	assert.equal("secondaryCredential" in containerSaw[0], false);
});

// --- Issue #1013: an answer draft's models take the keys their answer rule declares ---

/** The credential gate as the worker wires it (start.mjs `checkProviderCredential`) for a provider no subscription binds:
 * the real `declaredProviderKey`, the declared NAME before the resolver and a non-empty value after it. */
const declaredGate = (job, { secrets = null } = {}) => {
	const declared = declaredProviderKey(job);
	if (declared === null) return { ok: true };
	if (secrets === null) return { ok: true, declared };
	return typeof secrets[declared] === "string" && secrets[declared] !== "" ? { ok: true, declared } : { ok: false, message: `the declared run secret ${declared} has no value` };
};

test("issue #1013: an answer draft's declared keys pass the real gate as its main and decision model's credentials, reach the container as their own arguments, and an empty value or an unknown profile refuses before spend", async () => {
	const draftJob = { ...ghJob, provider: "openai", model: "gpt-5-mini", purpose: "answer-draft", secretBundle: false, answerDraft: { runId: "parent", ruleId: "help" }, answerDecisionModel: { provider: "anthropic", id: "claude-haiku-4-5" }, secrets: { OPENAI_API_KEY: "op://ci/openai", ANTHROPIC_API_KEY: "op://ci/anthropic" }, secretsProfile: "vault" };
	const run = async (resolved) => {
		const containerSaw = [], resolverSaw = [], logs = [], posted = [];
		const { deps: d, calls } = deps({
			imagePreflight: async () => ({ ok: true, piVersion: "1.4.0", capabilities: ["answerDraft", "exitAuth"] }),
			checkProviderCredential: declaredGate,
			resolveSecrets: async (job, options) => (resolverSaw.push({ profile: job.secretsProfile, names: Object.keys(job.secrets), options }), resolved),
			runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }),
			comment: async (_job, text) => posted.push(text),
			log: (event, fields) => logs.push({ event, fields }),
		});
		return { result: await runJob(draftJob, d), containerSaw, resolverSaw, logs, calls, posted };
	};
	const ran = await run({ ok: true, secrets: { OPENAI_API_KEY: "sk-declared-openai-private", ANTHROPIC_API_KEY: "sk-ant-api03-declared-private" } });
	assert.equal(ran.result.outcome, "completed", JSON.stringify(ran.result));
	assert.deepEqual(ran.resolverSaw, [{ profile: "vault", names: ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"], options: { mainCredential: "OPENAI_API_KEY" } }]);
	const ctx = ran.containerSaw[0];
	assert.deepEqual([ctx.mainCredential, ctx.secondaryCredential], ["OPENAI_API_KEY", "ANTHROPIC_API_KEY"]);
	assert.deepEqual(ran.logs.filter((row) => row.event === "provider_credential_declared").map((row) => row.fields), [{ provider: "openai", name: "OPENAI_API_KEY" }, { provider: "anthropic", name: "ANTHROPIC_API_KEY" }]);
	assert.equal(JSON.stringify(ran.logs).includes("private"), false, "names only, never a value");
	// What the container builder makes of that call, as run-container hands it on (the decision model's provider is the
	// secondary one): the declared values, and neither of the host's keys.
	const env = buildContainerEnv({ provider: ctx.job.provider, secondaryProvider: ctx.job.answerDecisionModel.provider, model: ctx.job.model, maxTurns: ctx.job.maxTurns, jobId: "draft", githubToken: "tok", forgeKind: "github", hostEnv: { OPENAI_API_KEY: "host-openai", ANTHROPIC_API_KEY: "host-anthropic" }, secrets: ctx.secrets, mainCredential: ctx.mainCredential, secondaryCredential: ctx.secondaryCredential });
	assert.deepEqual([env.OPENAI_API_KEY, env.ANTHROPIC_API_KEY], ["sk-declared-openai-private", "sk-ant-api03-declared-private"]);
	// An empty declared value refuses at the re-check after the resolver, and an undeclared profile at the resolver, both
	// before the mint, the clone and the container, and silently, as every answer helper refusal is.
	for (const [resolved, reason] of [[{ ok: true, secrets: { OPENAI_API_KEY: "sk-declared-openai-private", ANTHROPIC_API_KEY: "" } }, "provider-unconfigured"], [{ ok: true, secrets: { OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "sk-ant-api03-declared-private" } }, "provider-unconfigured"], [{ profileUnknown: "vault" }, "secret-profile-unknown"]]) {
		const refused = await run(resolved);
		assert.deepEqual([refused.result.reason, refused.result.budgetReserved], [reason, false], JSON.stringify(resolved));
		assert.ok(!refused.calls.some((call) => call.startsWith("mint:") || call === "prepare" || call === "run-container"), reason);
		assert.deepEqual(refused.posted, []);
	}
});

// --- Issue #998: the run record says where the main model's credential came from ---

/** A runContainer that builds its env as run-container does, through the real builder, and answers with its source. */
const containerBuiltOn = (hostEnv, extra = {}) => async (ctx) => {
	const { mainCredentialSource } = buildContainerEnvAndSource({ provider: ctx.job.provider, model: ctx.job.model, maxTurns: ctx.job.maxTurns, jobId: "attempt", githubToken: ctx.token ?? undefined, forgeKind: ctx.job.kind, hostEnv, secrets: ctx.secrets, mainCredential: ctx.mainCredential ?? null, subscriptionAuth: ctx.subscriptionAuth ?? [], ...extra });
	return { code: 0, aborted: false, mainCredentialSource };
};
const recordOfRun = (job, result) => buildRecord({ job: { id: "gh-1", data: job }, result: result instanceof Error ? undefined : result, error: result instanceof Error ? result : undefined, startedAt: "2026-07-16T10:00:00.000Z", endedAt: "2026-07-16T10:01:00.000Z" });

test("issue #998: each credential source the container builder answers reaches the run record, a declared key by its name and never its value", async () => {
	const run = async (job, over) => {
		const { deps: d, calls } = deps(over);
		const result = await runJob(job, d);
		return { result, record: recordOfRun(job, result), calls };
	};
	const host = await run(ghJob, { runContainer: containerBuiltOn({ ANTHROPIC_API_KEY: "sk-host-private" }) });
	assert.deepEqual(host.record.mainCredential, { source: "host-env" });
	const login = await run(ghJob, { runContainer: containerBuiltOn({ HOME: "/root" }, { authFromPi: true, agentDir: "/home/u/.pi/agent", readFile: () => JSON.stringify({ anthropic: { type: "api_key", key: "sk-from-pi-private" } }) }) });
	assert.deepEqual(login.record.mainCredential, { source: "pi-login" });
	const keyless = await run({ ...ghJob, provider: "local-ollama", model: "qwen2.5:0.5b" }, { runContainer: containerBuiltOn({ HOME: "/root" }, { modelEndpoints: { endpoints: [{ id: "mac-ollama", host: "host.docker.internal", port: 11434, slots: 1, keyless: true }], models: { providers: { "local-ollama": { api: "openai-completions", baseUrl: "http://host.docker.internal:11434/v1", apiKey: "$PI_DISPATCH_KEYLESS", models: [{ id: "qwen2.5:0.5b" }] } } } } }) });
	assert.deepEqual(keyless.record.mainCredential, { source: "keyless" });
	// A key the trigger declares, through the real gate's rule: its variable's name, never the value.
	const declaredJob = { ...ghJob, provider: "openrouter", model: "deepseek/deepseek-chat", secrets: { OPENROUTER_API_KEY: "op://ci/or" } };
	const declared = await run(declaredJob, { checkProviderCredential: (job, { secrets = null } = {}) => (declaredProviderKey(job) === null ? { ok: true } : { ok: true, declared: declaredProviderKey(job) }), resolveSecrets: async () => ({ ok: true, secrets: { OPENROUTER_API_KEY: "sk-or-declared-private" } }), runContainer: containerBuiltOn({ PATH: "/usr/bin" }) });
	assert.deepEqual(declared.record.mainCredential, { source: "run-secret", variable: "OPENROUTER_API_KEY" });
	// A subscription connection's access snapshot for the job's provider.
	const subscribed = await run(ghJob, { prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [{ provider: "anthropic", env: { ANTHROPIC_OAUTH_TOKEN: "subscription-private" } }] }), validateSubscriptionAuth: async () => true, runContainer: containerBuiltOn({ ANTHROPIC_API_KEY: "sk-host-private" }) });
	assert.deepEqual(subscribed.record.mainCredential, { source: "subscription" });
	for (const { result, record } of [host, login, keyless, declared, subscribed]) {
		assert.equal(result.outcome, "completed", JSON.stringify(result));
		assert.equal(JSON.stringify(record).includes("private"), false, "never a value");
	}
});

test("issue #998: a refusal before the container records no credential source, and each attempt, a failover attempt's included, records its own", async () => {
	// Refused over budget after the clone and before the container: no source, though the run was about to start.
	const refused = await runJob(ghJob, deps({ redis: fakeRedis(10), runContainer: containerBuiltOn({ ANTHROPIC_API_KEY: "sk-host" }) }).deps);
	assert.equal(refused.reason, "over-budget");
	assert.equal("mainCredential" in recordOfRun(ghJob, refused), false);
	// An attempt whose container failed after it ran (a copying venue's collect throwing) keeps its own source on the throw,
	// and the next attempt, the failover onto another provider with a declared key, records its own, not the first's.
	const first = await runJob(ghJob, deps({ runContainer: async (ctx) => { const { mainCredentialSource } = await containerBuiltOn({ ANTHROPIC_API_KEY: "sk-host" })(ctx); throw Object.assign(new InfraRetry("output collection failed", { reason: "container-infra-exit" }), { mainCredentialSource }); } }).deps).catch((error) => error);
	assert.ok(first instanceof Error, String(first));
	assert.deepEqual(recordOfRun(ghJob, first).mainCredential, { source: "host-env" });
	const failover = { ...ghJob, provider: "openrouter", model: "deepseek/deepseek-chat", secrets: { OPENROUTER_API_KEY: "op://ci/or" } };
	const second = await runJob(failover, deps({ checkProviderCredential: (job) => (declaredProviderKey(job) === null ? { ok: true } : { ok: true, declared: declaredProviderKey(job) }), resolveSecrets: async () => ({ ok: true, secrets: { OPENROUTER_API_KEY: "sk-or-declared" } }), runContainer: containerBuiltOn({ ANTHROPIC_API_KEY: "sk-host" }) }).deps);
	assert.deepEqual(recordOfRun(failover, second).mainCredential, { source: "run-secret", variable: "OPENROUTER_API_KEY" });
});

// --- Issue #1002: a random pool's run secret that is another candidate's API key stays out of this draw ---

test("issue #1002: a subscription draw's container gets no other candidate's API key from the run secrets, the name is logged and the value never is", async () => {
	const pool = { strategy: "random", candidates: ["anthropic/claude-sonnet-4-5", "openrouter/deepseek/deepseek-chat"] };
	const resolved = { OPENROUTER_API_KEY: "sk-or-pool-private", STRIPE_KEY: "stripe-private" };
	const draw = (provider, model, over = {}) => ({ ...ghJob, provider, model, models: [`${provider}/${model}`], modelSelection: pool, secrets: { OPENROUTER_API_KEY: "op://ci/or/key", STRIPE_KEY: "op://ci/stripe" }, ...over });
	const run = async (job) => {
		const containerSaw = [];
		const logs = [];
		const { deps: d } = deps({
			imagePreflight: async () => ({ ok: true, image: "job:current", capabilities: ["exitAuth"] }),
			checkProviderCredential: () => ({ ok: true }),
			resolveSecrets: async () => ({ ok: true, secrets: { ...resolved } }),
			runContainer: async (ctx) => (containerSaw.push(ctx), { code: 0, aborted: false }),
			log: (event, fields) => logs.push({ event, fields }),
		});
		await runJob(job, d);
		assert.equal(containerSaw.length, 1, JSON.stringify(logs.map((row) => row.event)));
		return { secrets: containerSaw[0].secrets, withheld: logs.filter((row) => row.event === "run_secret_withheld"), logs };
	};
	const subscription = await run(draw("anthropic", "claude-sonnet-4-5"));
	assert.deepEqual(subscription.secrets, { STRIPE_KEY: "stripe-private" }, "a key no candidate uses still reaches the job");
	assert.deepEqual(subscription.withheld.map((row) => row.fields), [{ provider: "anthropic", names: ["OPENROUTER_API_KEY"] }]);
	assert.equal(JSON.stringify(subscription.logs).includes("sk-or-pool-private"), false, "names only, never the value");
	// The draw on the key's own provider keeps it, and so does a draw whose auxiliary model uses that provider.
	const own = await run(draw("openrouter", "deepseek/deepseek-chat"));
	assert.deepEqual(own.secrets, resolved);
	assert.deepEqual(own.withheld, []);
	const panel = await run(draw("anthropic", "claude-sonnet-4-5", { models: pool.candidates, auxiliaryModels: ["openrouter/deepseek/deepseek-chat"], maxCostMicros: 1_000_000 }));
	assert.deepEqual(panel.secrets, resolved);
	assert.deepEqual(panel.withheld, []);
});

// --- Issue #1030: a fallback's run secret reaches only the failover attempts that read it ---

test("issue #1030: each failover attempt's container, built by the real container builder, holds a fallback's key only where its own or an auxiliary provider reads it", async () => {
	const resolved = { OPENROUTER_API_KEY: "sk-or-fallback-private", STRIPE_KEY: "stripe-private" };
	const attempt = (provider, model, over = {}) => ({ ...ghJob, provider, model, models: [`${provider}/${model}`], fallbackModels: ["openrouter/deepseek/deepseek-chat"], secrets: { OPENROUTER_API_KEY: "op://ci/or/key", STRIPE_KEY: "op://ci/stripe" }, ...over });
	// The wired gate's answers (start.mjs): a bound provider is managed, the openrouter attempt declares its key.
	const run = async (job, { bound = null, failoverPrimary } = {}) => {
		const envs = [];
		const logs = [];
		const { deps: d } = deps({
			...(failoverPrimary ? { failoverPrimary } : {}),
			imagePreflight: async () => ({ ok: true, image: "job:current", capabilities: ["exitAuth"] }),
			checkProviderCredential: (candidate) => (candidate.provider === bound ? { ok: true, managed: true } : candidate.provider === "openrouter" ? { ok: true, declared: "OPENROUTER_API_KEY" } : candidate.provider === "openai" && Object.hasOwn(candidate.secrets ?? {}, "OPENAI_API_KEY") ? { ok: true, declared: "OPENAI_API_KEY" } : { ok: true }),
			...(bound ? { prepareSubscriptionAuth: async () => ({ ok: true, snapshots: [{ provider: bound, env: { ANTHROPIC_OAUTH_TOKEN: "subscription" } }] }), validateSubscriptionAuth: async () => true } : {}),
			resolveSecrets: async () => ({ ok: true, secrets: { ...resolved } }),
			runContainer: async (ctx) => {
				envs.push(buildContainerEnv({ provider: ctx.job.provider, model: ctx.job.model, maxTurns: ctx.job.maxTurns, jobId: "attempt", githubToken: ctx.token ?? undefined, forgeKind: ctx.job.kind, hostEnv: { OPENAI_API_KEY: "host-openai" }, allowedModels: ctx.job.models, auxiliaryModels: ctx.job.auxiliaryModels ?? null, subscriptionAuth: ctx.subscriptionAuth ?? [], secrets: ctx.secrets, mainCredential: ctx.mainCredential ?? null }));
				return { code: 0, aborted: false };
			},
			log: (event, fields) => logs.push({ event, fields }),
		});
		const result = await runJob(job, d);
		assert.equal(envs.length, 1, JSON.stringify(result));
		return { env: envs[0], withheld: logs.filter((row) => row.event === "run_secret_withheld").map((row) => row.fields), logs };
	};
	// A subscription primary: the walk never leaves it for the API-key fallback, and its container holds no key of it.
	const primary = await run(attempt("anthropic", "claude-sonnet-4-5"), { bound: "anthropic" });
	assert.equal("OPENROUTER_API_KEY" in primary.env, false, "the subscription primary's container");
	assert.equal(primary.env.ANTHROPIC_OAUTH_TOKEN, "subscription");
	assert.equal(primary.env.STRIPE_KEY, "stripe-private", "a key no fallback uses still reaches the job");
	assert.deepEqual(primary.withheld, [{ provider: "anthropic", names: ["OPENROUTER_API_KEY"] }]);
	assert.equal(JSON.stringify(primary.logs).includes("sk-or-fallback-private"), false, "names only, never the value");
	// The failover attempt on the fallback is a container of its own, built for its provider, and spends its key.
	const onFallback = await run(attempt("openrouter", "deepseek/deepseek-chat"));
	assert.equal(onFallback.env.OPENROUTER_API_KEY, "sk-or-fallback-private");
	assert.deepEqual(onFallback.withheld, []);
	// An all-API list the same way: the primary's attempt on the host's key holds no fallback's key.
	const api = await run(attempt("openai", "gpt-5"));
	assert.equal("OPENROUTER_API_KEY" in api.env, false);
	assert.equal(api.env.OPENAI_API_KEY, "host-openai");
	assert.deepEqual(api.withheld, [{ provider: "openai", names: ["OPENROUTER_API_KEY"] }]);
	// An auxiliary model on the fallback's provider reads the key on every attempt, the subscription primary's included.
	const aux = await run(attempt("anthropic", "claude-sonnet-4-5", { models: ["anthropic/claude-sonnet-4-5", "openrouter/deepseek/deepseek-chat"], auxiliaryModels: ["openrouter/deepseek/deepseek-chat"], maxCostMicros: 1_000_000 }), { bound: "anthropic" });
	assert.equal(aux.env.OPENROUTER_API_KEY, "sk-or-fallback-private");
	assert.deepEqual(aux.withheld, []);
	// The primary declares its own key too. Its attempt spends it; the fallback's attempt, told the walk's primary by the
	// pickup (`failoverPrimary`, a dep), holds only its own.
	resolved.OPENAI_API_KEY = "sk-openai-primary-private";
	const keyed = (provider, model) => attempt(provider, model, { secrets: { OPENAI_API_KEY: "op://ci/openai/key", OPENROUTER_API_KEY: "op://ci/or/key", STRIPE_KEY: "op://ci/stripe" } });
	const ownPrimary = await run(keyed("openai", "gpt-5"), { failoverPrimary: "openai/gpt-5" });
	assert.equal(ownPrimary.env.OPENAI_API_KEY, "sk-openai-primary-private");
	assert.deepEqual(ownPrimary.withheld, [{ provider: "openai", names: ["OPENROUTER_API_KEY"] }]);
	const fallbackOnly = await run(keyed("openrouter", "deepseek/deepseek-chat"), { failoverPrimary: "openai/gpt-5" });
	assert.equal(fallbackOnly.env.OPENROUTER_API_KEY, "sk-or-fallback-private");
	assert.equal("OPENAI_API_KEY" in fallbackOnly.env, false, "the primary's declared key on the fallback's attempt");
	assert.deepEqual(fallbackOnly.withheld, [{ provider: "openrouter", names: ["OPENAI_API_KEY"] }]);
	assert.equal(JSON.stringify(fallbackOnly.logs).includes("sk-openai-primary-private"), false);
});

// --- Issue #1029: an auxiliary model's declared key is said like the main one's ---

test("issue #1029: an auxiliary model's declared key is logged by provider and name, once, and never by value", async () => {
	const panel = { ...ghJob, provider: "anthropic", model: "claude-sonnet-4-5", models: ["anthropic/claude-sonnet-4-5", "openrouter/deepseek/deepseek-chat"], auxiliaryModels: ["openrouter/deepseek/deepseek-chat"], maxCostMicros: 1_000_000 };
	const run = async (job, resolved) => {
		const logs = [];
		const { deps: d } = deps({ checkProviderCredential: (candidate) => (candidate.provider === "openrouter" && job.secrets.OPENROUTER_API_KEY ? { ok: true, declared: "OPENROUTER_API_KEY" } : { ok: true }), resolveSecrets: async () => ({ ok: true, secrets: { ...resolved } }), log: (event, fields) => logs.push({ event, fields }) });
		const result = await runJob(job, d);
		assert.equal(result.outcome, "completed", JSON.stringify(result));
		return { declared: logs.filter((row) => row.event === "provider_credential_declared").map((row) => row.fields), text: JSON.stringify(logs) };
	};
	const aux = await run({ ...panel, secrets: { OPENROUTER_API_KEY: "op://ci/or/key" } }, { OPENROUTER_API_KEY: "sk-or-aux-private" });
	assert.deepEqual(aux.declared, [{ provider: "openrouter", name: "OPENROUTER_API_KEY" }]);
	assert.equal(aux.text.includes("sk-or-aux-private") || aux.text.includes("op://ci/or/key"), false, "names only");
	// An auxiliary model on the host's credential says nothing, and one on the main provider shares the main line.
	assert.deepEqual((await run({ ...panel, secrets: { STRIPE_KEY: "op://ci/stripe" } }, { STRIPE_KEY: "x" })).declared, []);
	const shared = await run({ ...panel, provider: "openrouter", model: "deepseek/deepseek-chat", models: ["openrouter/deepseek/deepseek-chat", "openrouter/qwen/qwen3"], auxiliaryModels: ["openrouter/qwen/qwen3"], secrets: { OPENROUTER_API_KEY: "op://ci/or/key" } }, { OPENROUTER_API_KEY: "sk-or-aux-private" });
	assert.deepEqual(shared.declared, [{ provider: "openrouter", name: "OPENROUTER_API_KEY" }]);
});

test("issue #1055: the job's ceiling reaches runContainer as index.mjs handed it, to an image whatever it declares, and a malformed one is none", async () => {
	const left = () => 42_000;
	const seen = [];
	for (const [timeLimit, forwarded] of [[{ limitMs: 60_000, left }, true], [undefined, false], [null, false], [{ limitMs: 0, left }, false], [{ limitMs: 60_000.5, left }, false], [{ limitMs: 60_000, left: 42_000 }, false]]) {
		const { deps: d } = deps({ imagePreflight: async () => ({ ok: true, capabilities: [] }), runContainer: async (ctx) => (seen.push(ctx), { code: 0, aborted: false }), ...(timeLimit !== undefined ? { timeLimit } : {}) });
		assert.equal((await runJob(ghJob, d)).outcome, "completed");
		const ctx = seen.at(-1);
		assert.equal(Object.hasOwn(ctx, "timeLimit"), forwarded, JSON.stringify(timeLimit ?? null));
		if (forwarded) assert.equal(ctx.timeLimit.left, left, "the reader itself, read when the environment is built");
	}
});

// --- Issue #1355: the steps a job's skill declares ---

const STEP_FACTS = { skill: "fix", source: "repository", commit: "a".repeat(40), steps: [{ id: "read", name: "Read" }, { id: "change", name: "Change" }], reported: true };
const REPORTED_STEPS = { ...STEP_FACTS, reached: [0], last: 0 };

test("the declared steps are read once the job is prepared and about to start, with the image's capabilities, handed to the container and put on every way out of it (#1355)", async () => {
	const image = { ok: true, image: "pi-job:x", capabilities: ["reportProgress", "progressSteps"] };
	const prepared = { workspace: "/w", jobDir: "/j", sha: "a".repeat(40) };
	const run = (over) => {
		const asked = [];
		const { deps: d, calls } = deps({ imagePreflight: async () => image, prepareWorkspace: async () => prepared, skillStepsOf: async (...args) => {
			asked.push(args);
			calls.push("steps asked");
			await new Promise((resolve) => setTimeout(resolve, 20));
			calls.push("steps");
			return STEP_FACTS;
		}, ...over });
		return { d, calls, asked };
	};
	let handed;
	const done = run({ runContainer: async (ctx) => ((handed = ctx.skillSteps), done.calls.push("container"), { code: 0, aborted: false, skillSteps: REPORTED_STEPS }) });
	const result = await runJob({ ...ghJob, flow: "fix", progress: true }, done.d);
	assert.deepEqual(result.skillSteps, REPORTED_STEPS, "with what the run reported");
	assert.equal(handed, STEP_FACTS);
	assert.deepEqual(done.calls.filter((call) => ["steps asked", "steps", "container"].includes(call)), ["steps asked", "steps", "container"], "the container waits for a read that takes its time");
	assert.equal(done.asked.length, 1);
	assert.equal(done.asked[0][0].flow, "fix");
	assert.equal(done.asked[0][1], prepared);
	assert.deepEqual(done.asked[0][2], { image: "pi-job:x", capabilities: image.capabilities });
	assert.deepEqual(buildRecord({ job: { id: "gh-1", name: "github", data: ghJob, attemptsMade: 0 }, result }).skillSteps, REPORTED_STEPS);

	const silent = run({ runContainer: async () => ({ code: 0, aborted: false }) });
	assert.deepEqual((await runJob(ghJob, silent.d)).skillSteps, STEP_FACTS, "a run nothing read keeps what was declared");
	const infra = run({ runContainer: async () => ({ code: 1, aborted: false, exitReason: null, skillSteps: REPORTED_STEPS }) });
	await assert.rejects(() => runJob(ghJob, infra.d), (e) => e instanceof InfraRetry && e.skillSteps === REPORTED_STEPS);
	const never = run({ runContainer: async () => { throw new InfraRetry("container-never-started", { reason: "container-never-started" }); } });
	await assert.rejects(() => runJob(ghJob, never.d), (e) => e.skillSteps === STEP_FACTS);
});

test("steps decide nothing: a refusal before the container asks for none, a reader that throws costs only the steps, and a job without any is as it was (#1355)", async () => {
	const asked = [];
	const over = deps({ redis: fakeRedis(10), skillStepsOf: () => (asked.push(1), STEP_FACTS) });
	const refused = await runJob(ghJob, over.deps);
	assert.deepEqual([refused.reason, asked.length, Object.hasOwn(refused, "skillSteps")], ["over-budget", 0, false]);
	const lines = [];
	const broken = deps({ log: (event, fields) => lines.push([event, fields]), skillStepsOf: async () => { await new Promise((resolve) => setTimeout(resolve, 20)); throw Object.assign(new Error("no"), { code: "EIO" }); }, runContainer: async () => { lines.push(["container", {}]); return { code: 0, aborted: false }; } });
	const result = await runJob(ghJob, broken.deps);
	assert.deepEqual([result.outcome, Object.hasOwn(result, "skillSteps")], ["completed", false]);
	assert.deepEqual(lines.filter(([event]) => ["skill_steps_failed", "container"].includes(event)), [["skill_steps_failed", { code: "EIO" }], ["container", {}]], "and the container starts after it failed");
	let ctx;
	const none = deps({ skillStepsOf: () => null, runContainer: async (c) => ((ctx = c), { code: 0, aborted: false }) });
	const plain = await runJob(ghJob, none.deps);
	assert.deepEqual([Object.hasOwn(ctx, "skillSteps"), Object.hasOwn(plain, "skillSteps")], [false, false]);
});

test("cleanup only gets a numbered sandbox for an infrastructure throw with retry capacity", async () => {
	for (const [code, available, expected] of [[1, 1, 1], [1, undefined, undefined], [0, 1, undefined], [2, 1, undefined]]) {
		const seen = [];
		const { deps: d } = deps({ runContainer: async () => ({ code, aborted: false }),
			cleanup: async (_prepared, options) => { seen.push(options.retrySandboxAttempt); } });
		d.retrySandboxAttempt = available;
		if (code === 1) await assert.rejects(() => runJob(ghJob, d), InfraRetry);
		else await runJob(ghJob, d);
		assert.deepEqual(seen, [expected]);
	}
});

// --- Issue #1311: a job's forge tokens end with it ---

test("issue #1311: every way out of an attempt that was handed a token revokes it, after its last use and before the result", async () => {
	const job = { ...ghJob };
	const run = async (over = {}, jobOver = {}) => {
		const { deps: d, calls } = deps({ revokeForgeToken: async (of, token) => (calls.push(`revoke:${of.repo}:${token}`), { ok: true, status: 204 }), ...over });
		const out = await runJob({ ...job, ...jobOver }, d).then((result) => result, (error) => error);
		return { out, calls };
	};
	const done = await run();
	assert.deepEqual([done.out.outcome, done.out.forgeTokenEnd], ["completed", "revoked"]);
	assert.deepEqual(done.calls.filter((c) => c.startsWith("revoke:")), ["revoke:org/repo:tok"], "once");
	assert.ok(done.calls.indexOf("revoke:org/repo:tok") > done.calls.indexOf("cleanup"), "after the teardown, the last thing that could use it");
	// Refused after the mint, before anything was spent.
	const refused = await run({ isDefaultBranchProtected: async () => false });
	assert.deepEqual([refused.out.outcome, refused.out.budgetReserved, refused.out.forgeTokenEnd], ["policy", false, "revoked"]);
	assert.equal(refused.calls.includes("run-container"), false);
	// Thrown, so the queue tries again with a token of its own.
	const thrown = await run({ prepareWorkspace: async () => { throw new InfraRetry("the clone failed", { reason: "container-never-started" }); } });
	assert.ok(thrown.out instanceof InfraRetry);
	assert.equal(thrown.out.forgeTokenEnd, "revoked");
	// No token, so no word: refused before the mint, or a local job that asked for none.
	const before = await run({}, { provider: "nobody", models: ["anthropic/m"] });
	assert.equal(before.calls.some((c) => c.startsWith("mint:")), before.calls.some((c) => c.startsWith("revoke:")));
	const local = await run({}, { kind: "local", repo: undefined, folder: "/w" });
	assert.equal(local.calls.some((c) => c.startsWith("revoke:")), false);
	assert.equal(Object.hasOwn(local.out, "forgeTokenEnd"), false);
});

test("issue #1311: a revocation that fails, never comes back or is not pi-dispatch's to make changes nothing of the run but its word", async () => {
	for (const [revokeForgeToken, word] of [[async () => ({ ok: false, status: 500 }), "revoke-failed"], [async () => { throw new Error("down"); }, "revoke-failed"], [async () => ({ ok: true, status: 401 }), "rejected"], [async () => null, "not-revocable"]]) {
		const { deps: d } = deps({ revokeForgeToken });
		const { forgeTokenEnd, ...out } = await runJob({ ...ghJob }, d);
		assert.equal(forgeTokenEnd, word);
		assert.deepEqual(out, await runJob({ ...ghJob }, deps().deps), "the same result as without it");
	}
});
