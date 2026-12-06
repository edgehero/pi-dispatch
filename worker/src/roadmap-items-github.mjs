/**
 * A repository's open items on GitHub, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`). One GraphQL query a page for
 * the open issues with their sub-issues, parent and dependencies (blocked by, blocking), one for the open pull requests
 * with the issues each closes; so a page of fifty issues is one call, not a call per issue and per link.
 *
 * The fields are GitHub's GraphQL schema as documented (`Issue.subIssues`, `Issue.parent`, `Issue.blockedBy`,
 * `Issue.blocking`, `PullRequest.closingIssuesReferences`), faked in the tests and not yet measured against a live
 * GitHub; a lab is a follow-up. A query GitHub answers with `errors` and no data is an unread repository, never an empty
 * one. Reads only.
 */
import { ROADMAP_LINKS_MAX } from "./roadmap-items.mjs";

const PAGE = 50;
/** The most pages of each list one repository's read asks for. */
export const GITHUB_ITEM_PAGES = 4;

const LINK = `nodes { number repository { nameWithOwner } }`;
export const ISSUES_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${PAGE}, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title updatedAt author { login }
        parent { number repository { nameWithOwner } }
        subIssues(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
        blockedBy(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
        blocking(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
      }
    }
  }
}`;
export const PULLS_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: ${PAGE}, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number title updatedAt isDraft author { login } closingIssuesReferences(first: ${ROADMAP_LINKS_MAX}) { ${LINK} } }
    }
  }
}`;

/** GitHub's link nodes as `{ path, number }`: the other repository's `owner/name`, or the item's own. */
const links = (connection) => (Array.isArray(connection?.nodes) ? connection.nodes : []).map((n) => ({ path: n?.repository?.nameWithOwner ?? null, number: n?.number }));

/** One GraphQL answer's data, or a thrown error carrying no body (an answer with errors and no data is unread). */
async function query(request, text, variables) {
	const res = await request("POST /graphql", { query: text, variables });
	const body = res?.data ?? null;
	if (!body || typeof body !== "object" || body.data === null || body.data === undefined) throw Object.assign(new Error("github graphql answered no data"), { status: Number.isSafeInteger(res?.status) ? res.status : null });
	return body.data;
}

/** Every page of one connection up to `limit` nodes: `{ nodes, cut }`. */
async function pages(request, text, repo, field, limit) {
	const parts = String(repo).split("/");
	if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { status: 404 });
	const [owner, name] = parts;
	const nodes = [];
	let after = null;
	for (let page = 0; page < GITHUB_ITEM_PAGES; page += 1) {
		const data = await query(request, text, { owner, name, after });
		const conn = data?.repository?.[field];
		if (!conn || !Array.isArray(conn.nodes)) throw Object.assign(new Error(`github answered no ${field}`), { status: 404 });
		for (const n of conn.nodes) {
			if (nodes.length >= limit) return { nodes, cut: true };
			nodes.push(n);
		}
		if (conn.pageInfo?.hasNextPage !== true) return { nodes, cut: false };
		after = conn.pageInfo.endCursor;
	}
	return { nodes, cut: true };
}

/**
 * A reader for `readRoadmapItems`: `request` is an Octokit `request` with a token that may read the repository's
 * issues and pull requests. Answers `{ items, cut }`.
 */
export function githubRoadmapReader({ request }) {
	return async function read(repo, { limit }) {
		const issues = await pages(request, ISSUES_QUERY, repo, "issues", limit);
		const pulls = await pages(request, PULLS_QUERY, repo, "pullRequests", Math.max(0, limit - issues.nodes.length));
		const items = [
			...issues.nodes.map((n) => ({
				kind: "issue", number: n?.number, title: n?.title, updatedAt: n?.updatedAt, draft: false, author: n?.author?.login ?? null,
				parent: n?.parent ? { path: n.parent.repository?.nameWithOwner ?? null, number: n.parent.number } : null,
				children: links(n?.subIssues), blockedBy: links(n?.blockedBy), blocks: links(n?.blocking),
			})),
			...pulls.nodes.map((n) => ({ kind: "pr", number: n?.number, title: n?.title, updatedAt: n?.updatedAt, draft: n?.isDraft === true, author: n?.author?.login ?? null, closes: links(n?.closingIssuesReferences) })),
		];
		// A pull request past the bound, with the issues using it all, is read once and found: cut, as an issue past it is.
		return { items, cut: issues.cut || pulls.cut };
	};
}
