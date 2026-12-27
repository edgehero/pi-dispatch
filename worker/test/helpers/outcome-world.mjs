/**
 * A follower over a forge a test scripts (issue #1308): the real follower and the real forge reads, a request that answers from
 * a table, a store in memory, and a clock the test moves. `run()` takes every look that is due, as the queue would.
 */
import { readFileSync } from "node:fs";
import * as github from "../../src/merge-gate-reads.mjs";
import * as forgejo from "../../src/merge-gate-forgejo-reads.mjs";
import { makeOutcomeFollower } from "../../src/outcome-follow.mjs";
import { cleanOutcome } from "../../src/outcome-record.mjs";

export const DAY = 86_400_000;
export const MINUTE = 60_000;
export const T0 = Date.parse("2026-12-01T10:00:00.000Z");
export const sha = (c) => c.repeat(40).slice(0, 40);
export const lab = (forge) => JSON.parse(readFileSync(new URL(`../fixtures/outcome-lab/${forge}.json`, import.meta.url), "utf8"));
const refused = (status) => Object.assign(new Error(`status ${status}`), { status });

export function memoryStore(clock, { retentionDays = 30 } = {}) {
	const records = new Map();
	const before = new Map();
	const due = new Map();
	return {
		records, before, due,
		expiresAt: (endedAt) => endedAt + retentionDays * DAY,
		async initialize() {},
		async create(value) { const record = cleanOutcome(value); if (record === null) throw new TypeError("outcome record out of range"); if (records.has(record.runId)) return false; records.set(record.runId, record); return true; },
		async get(runId) { return { record: records.get(runId) ?? null }; },
		async getMany(ids) { return ids.map((id) => records.get(id) ?? null); },
		async update(runId, change) { const now = records.get(runId); if (!now) return null; const next = cleanOutcome(change(now)); if (next === null) throw new TypeError("outcome record out of range"); records.set(runId, next); return next; },
		async markStart(runId) { if (before.has(runId)) return false; before.set(runId, { at: clock.at, read: "unread", tip: null, requests: 0 }); return true; },
		async setBefore(runId, value) { before.set(runId, { ...before.get(runId), requests: 0, tip: null, ...value }); },
		async beforeOf(runId) { return before.get(runId) ?? null; },
		async addDue({ step, subject }, at) { due.set(JSON.stringify({ step, subject }), at); },
		async dueNow() { return [...due].filter(([, at]) => at <= clock.at).sort((a, b) => a[1] - b[1]).map(([member]) => ({ member, ...JSON.parse(member) })); },
		async postponeDue(member, at) { if (due.has(member)) due.set(member, at); },
		async dropDue(member) { due.delete(member); },
		folders: new Map(),
		async keepFolders(runId, folders) { this.folders.set(runId, folders); },
	};
}

/**
 * A forge in GitHub's or Forgejo's own answers, from what a test says is true of it: `tip` (a commit, null for no branch), `pr`,
 * `checks` by commit, `files`, `commits`, and on GitHub `timeline` (its events) and `others` (the pull requests it names, by
 * number, as GitHub answers them), on Forgejo `openPage` (what every page of the open list answers). Any part set to a number answers that status. `asked` is every request made.
 */
export function scriptedForge(kind, facts, { self = 7, limit = 50 } = {}) {
	const asked = [];
	const answer = (value) => { const v = typeof value === "function" ? value() : value; if (typeof v === "number") throw refused(v); if (v instanceof Error) throw v; return v; };
	const iso = (ms) => (ms === null || ms === undefined ? null : new Date(ms).toISOString());
	const pull = (pr) => {
		const base = { number: pr.number, state: pr.state === "open" ? "open" : "closed", draft: false, merged: pr.state === "merged", created_at: iso(pr.openedAt), merged_at: iso(pr.mergedAt), closed_at: iso(pr.closedAt ?? pr.mergedAt), merge_commit_sha: pr.mergeCommit ?? null, user: { id: pr.by ?? self }, base: { ref: pr.base ?? "main" }, head: { ref: pr.branch, sha: pr.head, repo: { full_name: pr.headRepo ?? "acme/web" } }, mergeable: true, title: "A title nobody keeps" };
		return kind === "github" ? base : { ...base, changed_files: Array.isArray(facts.files) ? facts.files.length : 0 };
	};
	const githubRequest = async (route, params) => {
		asked.push(route);
		if (route === "GET /repos/{owner}/{repo}/branches/{branch}") { const tip = answer(facts.tip); if (tip === null) throw refused(404); return { data: { commit: { sha: tip } } }; }
		if (route === "GET /repos/{owner}/{repo}/pulls") { const pr = answer(facts.pr); return { data: pr === null || params.head !== `acme:${pr.branch}` ? [] : [pull(pr)] }; }
		if (route === "GET /repos/{owner}/{repo}/pulls/{pull_number}" && facts.others?.[params.pull_number] !== undefined) return { headers: {}, data: answer(facts.others[params.pull_number]) };
		if (route === "GET /repos/{owner}/{repo}/issues/{issue_number}/timeline") { const events = answer(facts.timeline ?? []); return { headers: events.length > 100 ? { link: '<x?page=2>; rel="next"' } : {}, data: events.slice(0, 100) }; }
		if (route === "GET /repos/{owner}/{repo}/pulls/{pull_number}") { const pr = answer(facts.pr); if (pr === null) throw refused(404); return { headers: {}, data: pull(pr) }; }
		if (route === "GET /repos/{owner}/{repo}") return { data: { default_branch: answer(facts.defaultBranch ?? "main") } };
		if (route === "GET /repos/{owner}/{repo}/pulls/{pull_number}/files") { const files = answer(facts.files); return { headers: files.length > 100 ? { link: '<x?page=2>; rel="next"' } : {}, data: files.slice(0, 100).map((filename) => (typeof filename === "string" ? { filename } : filename)) }; }
		if (route.endsWith("/check-runs")) { const runs = answer(facts.checks?.[params.ref] ?? []); return { headers: {}, data: { total_count: runs.length, check_runs: runs.map(([name, conclusion]) => ({ name, status: conclusion === null ? "in_progress" : "completed", conclusion })) } }; }
		if (route.endsWith("/status")) return { headers: {}, data: { total_count: 0, statuses: [] } };
		if (route === "GET /repos/{owner}/{repo}/commits") return { data: answer(facts.commits).map((c) => ({ sha: c.sha, parents: Array.from({ length: c.parents }, () => ({})), commit: { message: c.message, committer: { date: iso(c.at) } } })) };
		throw new Error(`unscripted ${route}`);
	};
	const forgejoRequest = async (method, path) => {
		asked.push(`${method} ${path}`);
		const page = Number(/[?&]page=(\d+)/.exec(path)?.[1] ?? 1);
		if (path.startsWith("/repos/acme/web/branches/")) { const tip = answer(facts.tip); if (tip === null) throw refused(404); return { commit: { id: tip } }; }
		if (path.startsWith("/repos/acme/web/pulls?") && facts.openPage !== undefined) return answer(facts.openPage);
		if (path.startsWith("/repos/acme/web/pulls?")) { const pr = answer(facts.pr); return page > 1 || pr === null || pr.state !== "open" ? [] : [pull(pr)]; }
		if (/^\/repos\/acme\/web\/pulls\/\d+\/files/.test(path)) return answer(facts.files).slice(0, limit).map((filename) => (typeof filename === "string" ? { filename } : filename));
		if (/^\/repos\/acme\/web\/pulls\/\d+$/.test(path)) { const pr = answer(facts.pr); if (pr === null) throw refused(404); return pull(pr); }
		if (path.startsWith("/repos/acme/web/pulls/")) { const pr = answer(facts.pr); if (pr === null || !path.endsWith(`/${pr.branch}`)) throw refused(404); return pull(pr); }
		if (path === "/repos/acme/web") return { default_branch: answer(facts.defaultBranch ?? "main") };
		if (path.includes("/status?")) { const runs = answer(facts.checks?.[path.split("/")[5]] ?? []); return { statuses: page > 1 || runs.length === 0 ? null : runs.map(([context, word]) => ({ context, status: word === null ? "pending" : word === "success" ? "success" : "failure" })) }; }
		if (path.startsWith("/repos/acme/web/commits?")) return answer(facts.commits).map((c) => ({ sha: c.sha, parents: Array.from({ length: c.parents }, () => ({})), commit: { message: c.message, committer: { date: iso(c.at) } } }));
		throw new Error(`unscripted ${path}`);
	};
	return { asked, forge: { kind, selfId: () => self, read: kind === "github" ? github : forgejo, reads: async () => ({ request: kind === "github" ? githubRequest : forgejoRequest }) } };
}

export function outcomeWorld({ kind = "github", facts = {}, gates = null, work = null, enabled = true, self = 7, retentionDays = 30, store: given = null, onAfter } = {}) {
	const clock = { at: T0 };
	const lines = [];
	const { asked, forge } = scriptedForge(kind, facts, { self });
	const store = given ?? memoryStore(clock, { retentionDays });
	const queued = [];
	const follower = makeOutcomeFollower({ store, forges: { [kind]: forge }, gates, work, enabled, ...(onAfter && { onAfter }), paused: async () => world.paused, now: () => clock.at, log: (event, fields) => lines.push([event, fields]), enqueue: async (step, subject) => { queued.push({ step, subject }); } });
	const job = (over = {}, id = "run-1") => ({ id, data: { kind, repo: "acme/web", target: { type: "issue", number: 5 }, flow: "fix", trigger: { matched: { type: "label", index: 0 } }, ...over } });
	const record = (over = {}) => ({ jobId: "run-1", kind, target: "acme/web#5", outcome: "completed", reason: null, exitCode: 0, startedAt: new Date(T0).toISOString(), endedAt: new Date(clock.at).toISOString(), ...over });
	const world = {
		paused: false, clock, facts, asked, store, queued, lines, follower, job, record,
		/** Take every look due up to `until`, each at its own time. */
		async run(until) {
			for (;;) {
				const next = Math.min(...store.due.values());
				if (!(next <= until)) break;
				clock.at = Math.max(clock.at, next);
				await follower.sweep();
				for (const one of queued.splice(0)) await follower.step(one, { last: true });
			}
			clock.at = Math.max(clock.at, until);
			return store.records.get("run-1") ?? null;
		},
	};
	return world;
}

/** A run from start to record: the branch as `tipBefore`, then as `facts` says, ended `minutes` later. */
export async function finishedRun(world, { tipBefore = null, minutes = 10, job = {}, record = {}, gate = null } = {}) {
	const after = world.facts.tip;
	world.facts.tip = tipBefore;
	await world.follower.noteStart(world.job(job));
	world.facts.tip = after;
	world.clock.at += minutes * MINUTE;
	return world.follower.afterRun({ job: world.job(job), record: world.record(record), gate });
}
