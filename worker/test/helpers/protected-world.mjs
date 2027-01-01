import { randomBytes } from "node:crypto";
import { APPROVAL_OPEN_KEY, approvalChangeJobId, approvalDueKey, approvalTargetKey, changeOf, makeApprovalStore } from "../../src/approval-state.mjs";
import { approvalConfigDigest, approvalRequestId } from "../../src/approval-policy.mjs";
import { changeApprovalFields, makeApprovalRuntime } from "../../src/approval-runtime.mjs";
import { makeProtectedChanges } from "../../src/protected-change.mjs";
import { makeProtectedChangeStore, protectedBranchKey, protectedPullKey } from "../../src/protected-change-store.mjs";
import { withScratchRepo } from "../../src/protected-patch.mjs";
import { protectedSite } from "./protected-site.mjs";

export const SELF = 41;
const DIGEST = "a".repeat(64);

/**
 * A run that proposes a change to a protected file, with the real approval store, ledger and git, and a forge whose reads answer
 * off that git (issue #1571). `pr` and `checks` are what the forge says; `clock.at` the time.
 */
export async function protectedWorld(redis, { site: siteOptions = {}, gateTimeout, kind = "github" } = {}) {
	const site = await protectedSite(siteOptions);
	const repo = `o/web-${randomBytes(6).toString("hex")}`;
	// Its own host: a sweep takes every due request of its host, and these tests share one Valkey.
	const host = `host-${repo.slice(6)}`;
	const asked = new Set();
	const clock = { at: 1_790_200_000_000 };
	const now = () => clock.at;
	const pr = { number: 9, authorId: SELF, state: "open", merged: false, headRepo: repo };
	const world = { site, repo, clock, pr, checks: { state: "pending", names: [] }, jobs: new Map(), audit: [], back: [], minted: [], identity: site.token, git: undefined, stands: { ok: true }, off: null };
	const read = {
		findJobPullRequest: async ({ branch }) => (pr.state !== "open" ? null : pr.ambiguous ? { ambiguous: true } : { number: pr.number, head: world.named ?? site.tip(), base: "main", authorId: pr.authorId, draft: false, branch }),
		lookPullRequestOf: async ({ number }) => ({ number, state: pr.state, head: world.named ?? site.tip(), branch: pr.branch ?? site.branch, authorId: pr.authorId, headRepo: pr.headRepo }),
		pullRequestStateOf: async () => (world.away ? null : { merged: pr.state === "merged", closed: pr.state !== "open", head: world.named ?? site.tip() }),
		checksStateOf: async ({ sha }) => { world.checkedSha = sha; return world.checks; },
	};
	const approvals = makeApprovalStore({ redis, now });
	// The branches to look at are one list in one Valkey, and each of these worlds looks at its own.
	const openKey = `run:protected:open:${repo}`;
	const storeOf = (over = {}) => makeProtectedChangeStore({ redis, openKey, now, ...over });
	const ledger = storeOf();
	const gates = ["protected-change"];
	const run = { kind, flow: "ship", resume: true, awaitInput: true, gates, ...(gateTimeout ? { gateTimeout } : {}) };
	const config = approvalConfigDigest(run);
	world.job = (n = 1) => ({ id: `run-${n}-${repo.slice(6)}`, ...run, repo, target: { type: "issue", number: 7 }, trigger: { matched: { index: 0, type: "label" }, deliveryId: `d-${n}` } });
	const forges = { [kind]: { reads: async () => ({ request: null, token: site.token }), read, selfId: () => SELF, remoteUrl: () => site.remoteUrl, mint: async (_, ask) => { world.minted.push(ask); return world.identity; } } };
	/** A worker of its own beside the first: the same Valkey, forge and clock, and a git of its own (`over.git`). */
	const workerOf = (over = {}) => makeProtectedChanges({
		approvals, ledger: over.ledger ?? ledger, forges, now, stands: async () => world.stands, off: () => world.off, askedAgain: (back) => { world.back.push(back); return world.tell?.(back); }, audit: (row) => world.audit.push(row),
		goOn: async (request) => { const id = approvalChangeJobId(request); if (!world.jobs.has(id)) world.jobs.set(id, { id, ...changeApprovalFields(request) }); },
		scratch: (at, use) => withScratchRepo({ ...at, ...(over.git ?? world.git ? { git: over.git ?? world.git } : {}) }, use),
	});
	const changes = workerOf();
	const runtime = makeApprovalRuntime({ store: approvals, validateConfig: () => {}, checkPolicy: () => ({ ok: true, digest: config }), now, host, requireSessionDigest: true, enqueueExpiry: async () => ({ ok: true }), carryChange: async (request) => (await changes.carry(request)).queued === true });
	return Object.assign(world, {
		approvals, ledger, changes, runtime, workerOf, storeOf, openKey, at: { kind, repo, branch: site.branch },
		/** What the worker does once the run has parked: judge its patch, and ask or send back. */
		async park(patch, { n = 1, redact = (text) => text } = {}) {
			const job = world.job(n);
			const proposed = await changes.propose({ kind, repo, target: job.target, patch, redact });
			if (proposed.given !== undefined) return { proposed };
			const published = await runtime.afterPark({ job, session: { key: "session", digest: DIGEST }, metadata: { action: "protected-change", toolCallId: `call-${n}` }, handed: { summary: "why" }, proposed });
			asked.add(published.request?.requestId);
			return { proposed, published, requestId: approvalRequestId(job.id, `call-${n}`) };
		},
		request: async (id) => (await approvals.read(id)).request,
		change: async (id) => changeOf((await approvals.read(id)).request),
		/** A press on Approve, by somebody who looks at what comes of it, or by the queue trying that press again. */
		approve: async (id, by = "ops", watched = true) => changes.apply({ requestId: id, digest: changeOf((await approvals.read(id)).request)?.digest, by, watched }),
		async close() {
			for (const id of [...asked].filter(Boolean)) {
				await redis.del(`run:approval:request:${id}`);
				for (const key of ["run:approval:due", approvalDueKey(host), APPROVAL_OPEN_KEY]) await redis.zrem(key, id);
			}
			const at = [site.branch, "pull-9"].map((branch) => protectedBranchKey({ kind, repo, branch }));
			await redis.del(openKey, ...[protectedBranchKey({ kind, repo, branch: site.branch })].map((key) => key.replace(":branch:", ":lease:")), approvalTargetKey(world.job()), protectedPullKey({ kind, repo, pr: pr.number }), ...at, ...at.map((key) => key.replace(":branch:", ":tries:")));
			await site.close();
		},
	});
}
