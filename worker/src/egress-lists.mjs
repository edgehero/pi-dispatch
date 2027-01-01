/**
 * What one job may reach beside, or may not reach despite, everyone's allowlist (issue #1416, REQ-EGRESS-ALLOWLIST,
 * INT-EGRESS-POLICY-CONTRACT). Three levels, each a file a person writes:
 *
 *   everyone       `egress-allowlist.conf` and `egress-blocklist.conf`, read by the proxy itself
 *   a project      `egress: { allow, block }` in projects.json
 *   an automation  `run.egress: { allow }` in triggers.json
 *
 * A project may also have ANY SITE (issue #1876, `anySite` in projects.json): its jobs reach every public name nobody blocks.
 *
 * A job reaches the UNION of the allows, and a block at any level wins over every allow. A project's and an automation's
 * lists hold for their own jobs alone: the worker writes them into the job's grant file (endpoint-grants.mjs), which the proxy
 * reads again for every request, so a change reaches the jobs that already run.
 *
 * Pure: files, clocks and the proxy are its callers'.
 */
import { egressListed, hasAnySite, NO_LISTS } from "./egress-names.mjs";
import { memberScopeOf } from "./projects.mjs";

export { hasAnySite, hasLists, NO_LISTS, withoutAnySite } from "./egress-names.mjs";

/**
 * The projects whose lists count for a job, `[{ project, allows }]`: what a run is held to, and so what the console judges by.
 *
 * As `projectOf`, but a repository is compared without case: every forge reads its path so, and a member spelled another way than
 * the webhook spells it must not be the reason a blocked host is open. A folder's case can tell two folders apart, so a folder's
 * project ALLOWS (`allows`) only where the spelling is the same, and still BLOCKS where it is not.
 */
export function listProjectsOf(job, projects) {
	const scope = memberScopeOf(job);
	if (typeof scope !== "string" || scope === "") return [];
	return (Array.isArray(projects) ? projects : []).flatMap((project) => {
		if (!Array.isArray(project?.members)) return [];
		const same = project.members.includes(scope);
		if (!same && !project.members.some((member) => String(member).toLowerCase() === scope.toLowerCase())) return [];
		return [{ project, allows: same || job?.kind !== "local" }];
	});
}

/** The id of the project a job's refusals are written down for: the one whose list would open the host, spelled the same first. */
export function listProjectIdOf(job, projects) {
	const found = listProjectsOf(job, projects).filter(({ allows }) => allows);
	return (found.find(({ project }) => project.members.includes(memberScopeOf(job))) ?? found[0])?.project.id ?? null;
}

/**
 * A job's own lists: the hosts its projects (`listProjectsOf`) and its automation allow, and the hosts its projects block, each once
 * and sorted, so the same lists always write the same file. `anySite` is there, and true, only where a project that allows has it on.
 */
export function jobListsOf(job, { projects = [], triggerAllow = [] } = {}) {
	const allow = new Set(triggerAllow);
	const block = new Set();
	let anySite = false;
	for (const { project, allows } of listProjectsOf(job, projects)) {
		anySite ||= allows && project.anySite !== undefined;
		for (const host of project.egress?.block ?? []) block.add(host);
		if (allows) for (const host of project.egress?.allow ?? []) allow.add(host);
	}
	return allow.size === 0 && block.size === 0 && !anySite ? NO_LISTS : { allow: [...allow].sort(), block: [...block].sort(), ...(anySite && { anySite }) };
}

/** Whether two jobs' lists are the same hosts, and the same about any site. Both are sorted (`jobListsOf`). */
export function sameLists(a, b) {
	return hasAnySite(a) === hasAnySite(b) && a.allow.length === b.allow.length && a.block.length === b.block.length && a.allow.every((host, i) => host === b.allow[i]) && a.block.every((host, i) => host === b.block[i]);
}

/**
 * The lists of a job whose model calls go through the relay in enforce mode (issue #1311): each of its providers' own hosts closed. What
 * the job holds is no key there, so the call would fail anyway. A host its project or automation allows by name stays open: a person
 * wrote it for a tool that calls it with a key of its own.
 */
export function withoutRelayed(lists, hosts) {
	const more = hosts.filter((host) => egressListed(lists.allow, host) === null && egressListed(lists.block, host) === null);
	return more.length === 0 ? lists : { ...lists, block: [...lists.block, ...more].sort() };
}

/**
 * Why the proxy refused a request, for the page (a closed list):
 *
 *   blocked-everyone  everyone's blocklist names the host
 *   blocked-project   the job's project blocks it
 *   model-relay       the job's model calls go through this machine's model relay, so the provider's own address is closed to it (issue #1311)
 *   unlisted          no list allows it: the one a person can answer with Allow
 *   not-public        the job may reach any public site, and this is none: an address, a name with no dot, or one that leads to this machine
 *                     or its network (issue #1876). Only a list that names the host opens it
 *   port              the host may be reached, or not, but never on this port: a list opens 443, and 80 for plain HTTP
 *   proxy             a list allows it and the proxy refused it still: a name that resolves to this machine, or a list that
 *                     changed since the request
 */
export const REFUSAL_REASONS = Object.freeze(["blocked-everyone", "blocked-project", "model-relay", "unlisted", "not-public", "port", "proxy"]);

export function refusalReasonOf({ method, host, port }, { everyone = {}, lists = NO_LISTS, relayed = [], anySite = false } = {}) {
	if (egressListed(everyone.block, host) !== null) return "blocked-everyone";
	if (egressListed(lists.block, host) !== null) return "blocked-project";
	if (relayed.includes(host)) return "model-relay";
	if (port !== (method === "CONNECT" ? 443 : 80)) return "port";
	return egressListed(everyone.allow, host) === null && egressListed(lists.allow, host) === null ? (anySite ? "not-public" : "unlisted") : "proxy";
}
