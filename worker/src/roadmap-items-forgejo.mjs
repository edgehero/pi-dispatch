/**
 * A repository's open items on Forgejo, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`): the open issues
 * (`/issues?state=open&type=issues`) and pull requests (`/pulls?state=open`), and each issue's dependencies
 * (`/issues/{index}/dependencies`, the issues that block it; `/issues/{index}/blocks`, the issues it blocks). Forgejo
 * pages every list at the instance's own maximum, whatever `limit` asks, so a list is read until a page comes back empty
 * (as the merge gate's Forgejo reads learnt on 14.0.5). It has no list-wide dependency read, so the dependencies of at
 * most `ROADMAP_LINK_READS_MAX` issues are read, the first listed; past them the read says cut.
 *
 * Fields as Forgejo's API documents them, faked in the tests and not yet measured against a live Forgejo for these
 * routes (a lab is a follow-up). Reads only.
 */
import { closesOfBranch, ROADMAP_LINK_READS_MAX, readLinks } from "./roadmap-items.mjs";

const PAGE = 50;
/** The most pages of each list one repository's read asks for. */
export const FORGEJO_ITEM_PAGES = 8;

function repoPath(repo) {
	const parts = String(repo).split("/");
	if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { status: 404 });
	const [owner, name] = parts;
	return `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`;
}

/** Every page of one list up to `limit` entries, until an empty page: `{ list, cut }`. */
async function pages(request, path, limit) {
	const list = [];
	for (let page = 1; page <= FORGEJO_ITEM_PAGES; page += 1) {
		const data = await request("GET", `${path}&limit=${PAGE}&page=${page}`);
		if (!Array.isArray(data)) throw Object.assign(new Error("forgejo answered no list"), { status: null });
		if (data.length === 0) return { list, cut: false };
		for (const entry of data) {
			if (list.length >= limit) return { list, cut: true };
			list.push(entry);
		}
	}
	return { list, cut: true };
}

/** A dependency as `{ path, number }`: its repository's `full_name`, else the issue's own. */
const linkOf = (issue) => ({ path: issue?.repository?.full_name ?? null, number: Number(issue?.number) });

/** A reader for `readRoadmapItems`: `request` is a `makeForgejoRequest` request with a token that may read the repository. */
export function forgejoRoadmapReader({ request, linkReads = ROADMAP_LINK_READS_MAX }) {
	return async function read(repo, { limit }) {
		const issues = await pages(request, `${repoPath(repo)}/issues?state=open&type=issues`, limit);
		const pulls = await pages(request, `${repoPath(repo)}/pulls?state=open`, Math.max(0, limit - issues.list.length));
		// Each issue's dependencies both ways; one read that fails (dependencies switched off answers 404) or answers no
		// list leaves that issue's links unread and the read cut, never the repository's items.
		const read = await readLinks(issues.list, async (issue) => {
			const n = Number(issue?.number);
			const [by, blocks] = await Promise.all([request("GET", `${repoPath(repo)}/issues/${n}/dependencies?limit=${PAGE}`), request("GET", `${repoPath(repo)}/issues/${n}/blocks?limit=${PAGE}`)]);
			if (!Array.isArray(by) || !Array.isArray(blocks)) return null;
			return { blockedBy: by.map(linkOf), blocks: blocks.map(linkOf) };
		}, { max: linkReads });
		const items = issues.list.map((issue, i) => ({ kind: "issue", number: issue?.number, title: issue?.title, updatedAt: issue?.updated_at, draft: false, author: issue?.user?.login ?? null, blockedBy: read.links[i]?.blockedBy ?? [], blocks: read.links[i]?.blocks ?? [] }));
		const linksCut = read.cut;
		for (const pr of pulls.list) items.push({ kind: "pr", closes: closesOfBranch(pr?.head?.ref), number: pr?.number, title: pr?.title, updatedAt: pr?.updated_at, draft: pr?.draft === true, author: pr?.user?.login ?? null });
		return { items, cut: issues.cut || pulls.cut || linksCut };
	};
}
