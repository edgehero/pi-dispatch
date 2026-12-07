/**
 * A project's open items on GitLab, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`): the open issues
 * (`/projects/:id/issues?state=opened`) and merge requests (`/merge_requests?state=opened`), newest change first, and
 * each issue's links (`/issues/:iid/links`, whose `link_type` is `blocks`, `is_blocked_by` or `relates_to`; a related
 * issue is no dependency and is not kept). GitLab has no list-wide link read, so the links of at most
 * `ROADMAP_LINK_READS_MAX` issues are read, the newest; an issue past them has its links unread, and the read says cut.
 *
 * Fields as GitLab's REST API documents them, faked in the tests and not yet measured against a live GitLab (a lab is
 * a follow-up). Reads only.
 */
import { closesOfBranch, ROADMAP_LINK_READS_MAX, readLinks } from "./roadmap-items.mjs";

const PAGE = 100;
/** The most pages of each list one project's read asks for. */
export const GITLAB_ITEM_PAGES = 4;

const project = (repo) => `/projects/${encodeURIComponent(repo)}`;

/** Every page of one list up to `limit` entries: `{ list, cut }`. A page that is not a list throws (unread). */
async function pages(request, path, limit) {
	const list = [];
	for (let page = 1; page <= GITLAB_ITEM_PAGES; page += 1) {
		const data = await request("GET", `${path}&per_page=${PAGE}&page=${page}`);
		if (!Array.isArray(data)) throw Object.assign(new Error("gitlab answered no list"), { status: null });
		for (const entry of data) {
			if (list.length >= limit) return { list, cut: true };
			list.push(entry);
		}
		if (data.length < PAGE) return { list, cut: false };
	}
	return { list, cut: true };
}

/** A linked issue as `{ path, number }`, its project from `references.full` (`group/proj#12`), or null without one. */
function linkOf(entry) {
	const full = typeof entry?.references?.full === "string" ? entry.references.full : "";
	const m = /^(.+)#(\d+)$/.exec(full);
	return m ? { path: m[1], number: Number(m[2]) } : null;
}

/** A reader for `readRoadmapItems`: `request` is a `makeGitLabRequest` request with a token that may read the project. */
export function gitlabRoadmapReader({ request, linkReads = ROADMAP_LINK_READS_MAX }) {
	return async function read(repo, { limit }) {
		const issues = await pages(request, `${project(repo)}/issues?state=opened&order_by=updated_at&sort=desc`, limit);
		const merges = await pages(request, `${project(repo)}/merge_requests?state=opened&order_by=updated_at&sort=desc`, Math.max(0, limit - issues.list.length));
		// Each issue's links, a failed or odd read leaving that issue's links unread and the read cut.
		const read = await readLinks(issues.list, async (issue) => {
			const linked = await request("GET", `${project(repo)}/issues/${Number(issue?.iid)}/links`);
			if (!Array.isArray(linked)) return null;
			return { blocks: linked.filter((e) => e?.link_type === "blocks").map(linkOf).filter(Boolean), blockedBy: linked.filter((e) => e?.link_type === "is_blocked_by").map(linkOf).filter(Boolean) };
		}, { max: linkReads });
		const items = issues.list.map((issue, i) => ({ kind: "issue", number: issue?.iid, title: issue?.title, updatedAt: issue?.updated_at, draft: false, author: issue?.author?.username ?? null, blockedBy: read.links[i]?.blockedBy ?? [], blocks: read.links[i]?.blocks ?? [] }));
		const linksCut = read.cut;
		for (const mr of merges.list) items.push({ kind: "pr", closes: closesOfBranch(mr?.source_branch), number: mr?.iid, title: mr?.title, updatedAt: mr?.updated_at, draft: mr?.draft === true || mr?.work_in_progress === true, author: mr?.author?.username ?? null });
		return { items, cut: issues.cut || merges.cut || linksCut };
	};
}
