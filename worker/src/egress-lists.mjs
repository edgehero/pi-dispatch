/**
 * What one job may reach beside, or may not reach despite, everyone's allowlist (issue #1416, REQ-EGRESS-ALLOWLIST,
 * INT-EGRESS-POLICY-CONTRACT). Three levels, each a file a person writes:
 *
 *   everyone       `egress-allowlist.conf` and `egress-blocklist.conf`, read by the proxy itself
 *   a project      `egress: { allow, block }` in projects.json
 *   an automation  `run.egress: { allow }` in triggers.json
 *
 * A job reaches the UNION of the allows, and a block at any level wins over every allow. A project's and an automation's
 * lists hold for their own jobs alone: the worker writes them into the job's grant file (endpoint-grants.mjs), which the proxy
 * reads again for every request, so a change reaches the jobs that already run.
 *
 * Pure: files, clocks and the proxy are its callers'.
 */
import { egressListed, NO_LISTS } from "./egress-names.mjs";
import { memberScopeOf } from "./projects.mjs";

export { hasLists, NO_LISTS } from "./egress-names.mjs";

/**
 * A job's own lists: the hosts its project and its automation allow, and the hosts its project blocks, each once and sorted, so
 * the same lists always write the same file.
 *
 * WHICH PROJECT. As `projectOf`, but a repository is compared without case: every forge reads its path so, and a member spelled
 * another way than the webhook spells it must not be the reason a blocked host is open. A folder's case can tell two folders
 * apart, so a folder's project ALLOWS only where the spelling is the same, and still BLOCKS where it is not.
 */
export function jobListsOf(job, { projects = [], triggerAllow = [] } = {}) {
	const scope = memberScopeOf(job);
	const allow = new Set(triggerAllow);
	const block = new Set();
	if (typeof scope === "string" && scope !== "") {
		for (const project of Array.isArray(projects) ? projects : []) {
			if (project?.egress === undefined || !Array.isArray(project.members)) continue;
			const same = project.members.includes(scope);
			if (!same && !project.members.some((member) => String(member).toLowerCase() === scope.toLowerCase())) continue;
			for (const host of project.egress.block ?? []) block.add(host);
			if (same || job?.kind !== "local") for (const host of project.egress.allow ?? []) allow.add(host);
		}
	}
	return allow.size === 0 && block.size === 0 ? NO_LISTS : { allow: [...allow].sort(), block: [...block].sort() };
}

/** Whether two jobs' lists are the same hosts. Both are sorted (`jobListsOf`). */
export function sameLists(a, b) {
	return a.allow.length === b.allow.length && a.block.length === b.block.length && a.allow.every((host, i) => host === b.allow[i]) && a.block.every((host, i) => host === b.block[i]);
}

/**
 * Why the proxy refused a request, for the page (a closed list):
 *
 *   blocked-everyone  everyone's blocklist names the host
 *   blocked-project   the job's project blocks it
 *   unlisted          no list allows it: the one a person can answer with Allow
 *   port              the host may be reached, or not, but never on this port: a list opens 443, and 80 for plain HTTP
 *   proxy             a list allows it and the proxy refused it still: a name that resolves to this machine, or a list that
 *                     changed since the request
 */
export const REFUSAL_REASONS = Object.freeze(["blocked-everyone", "blocked-project", "unlisted", "port", "proxy"]);

export function refusalReasonOf({ method, host, port }, { everyone = {}, lists = NO_LISTS } = {}) {
	if (egressListed(everyone.block, host) !== null) return "blocked-everyone";
	if (egressListed(lists.block, host) !== null) return "blocked-project";
	if (port !== (method === "CONNECT" ? 443 : 80)) return "port";
	return egressListed(everyone.allow, host) === null && egressListed(lists.allow, host) === null ? "unlisted" : "proxy";
}
