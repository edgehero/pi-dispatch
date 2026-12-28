/**
 * A repository's open items on GitHub, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`). One GraphQL query a page for
 * the open issues with their sub-issues, parent and dependencies (blocked by, blocking), one for the open pull requests
 * with the issues each closes; so a page of fifty issues is one call, not a call per issue and per link.
 *
 * The fields are GitHub's GraphQL schema as documented (`Issue.subIssues`, `Issue.parent`, `Issue.blockedBy`,
 * `Issue.blocking`, `PullRequest.closingIssuesReferences`), measured against github.com on
 * 2026-12-08 with no `GraphQL-Features` header (#1274). A query GitHub answers with `errors` and no data is an unread repository, never an empty
 * one. Reads only.
 */
import { ROADMAP_DONE_MAX, ROADMAP_DONE_PAGES, ROADMAP_LINKS_MAX, openedBy } from "./roadmap-items.mjs";

/** The most pages of each closed list one repository's done read asks for. */
const GITHUB_DONE_PAGES = ROADMAP_DONE_PAGES;

const PAGE = 50;
/** The most pages of each list one repository's read asks for. */
export const GITHUB_ITEM_PAGES = 8;

/** An item's labels (issue #1668): a part of the project may be told by one. */
const LABELS = `labels(first: 30) { nodes { name } }`;
const LINK = `nodes { number repository { nameWithOwner } }`;
export const ISSUES_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    issues(states: OPEN, first: ${PAGE}, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number title updatedAt author { login } ${LABELS}
        parent { number repository { nameWithOwner } }
        subIssues(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
        blockedBy(first: ${ROADMAP_LINKS_MAX}) { totalCount ${LINK} }
        blocking(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
      }
    }
  }
}`;
export const PULLS_QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: ${PAGE}, after: $after, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number title updatedAt isDraft author { login } ${LABELS} closingIssuesReferences(first: ${ROADMAP_LINKS_MAX}) { ${LINK} } }
    }
  }
}`;

/**
 * Issue #1310: whether a connection may hold more than its answer listed (`totalCount`, asked beside the first
 * `ROADMAP_LINKS_MAX` blockers; an answer with no count and a full page may too): an issue's "blocked by" links are then not
 * read whole, and drive waits for a person.
 */
const moreThanListed = (connection) => {
	const listed = Array.isArray(connection?.nodes) ? connection.nodes.length : 0;
	return Number.isSafeInteger(connection?.totalCount) ? connection.totalCount > listed : listed >= ROADMAP_LINKS_MAX;
};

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
				kind: "issue", number: n?.number, title: n?.title, updatedAt: n?.updatedAt, draft: false, author: n?.author?.login ?? null, labels: n?.labels?.nodes,
				parent: n?.parent ? { path: n.parent.repository?.nameWithOwner ?? null, number: n.parent.number } : null,
				children: links(n?.subIssues), blockedBy: links(n?.blockedBy), blocks: links(n?.blocking),
				...(moreThanListed(n?.blockedBy) && { linksUnread: true }),
			})),
			...pulls.nodes.map((n) => ({ kind: "pr", number: n?.number, title: n?.title, updatedAt: n?.updatedAt, draft: n?.isDraft === true, author: n?.author?.login ?? null, labels: n?.labels?.nodes, closes: links(n?.closingIssuesReferences) })),
		];
		// A pull request past the bound, with the issues using it all, is read once and found: cut, as an issue past it is.
		return { items, cut: issues.cut || pulls.cut };
	};
}

/**
 * What was done (`ROADMAP_DONE_DAYS`): one query for a repository's issues closed and changed since the window opened
 * (`filterBy.since`, which counts a change after the close too: the close time is what is judged) and its pull requests
 * merged or closed, the most recently changed first, pages of at most `ROADMAP_DONE_MAX`. An issue's `stateReason` says
 * how it was closed (`NOT_PLANNED` and `DUPLICATE` are not planned; `COMPLETED` done; none, closed); a pull request is
 * merged or closed unmerged. Fields as GitHub's GraphQL schema documents them, faked in the tests.
 *
 * READ UNTIL THE WINDOW. Pull requests take no `since`, so their list is in the order of their last change, which an old
 * pull request someone commented on today shares with the ones merged this week: a page that ends inside the window may
 * have more of them after it. Each list is read on (`DONE_ISSUES_PAGE`, `DONE_PULLS_PAGE`) while its page says there is
 * more and its last item changed inside the window, at most `ROADMAP_DONE_PAGES` pages; past that the read says cut.
 */
const DONE_ISSUES = (after) => `issues(states: CLOSED, first: $first${after ? ", after: $after" : ""}, filterBy: { since: $since }, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number createdAt closedAt updatedAt stateReason }
    }`;
const DONE_PULLS = (after) => `pullRequests(states: [MERGED, CLOSED], first: $first${after ? ", after: $after" : ""}, orderBy: { field: UPDATED_AT, direction: DESC }) {
      pageInfo { hasNextPage endCursor }
      nodes { number createdAt closedAt updatedAt merged mergedAt }
    }`;
export const DONE_QUERY = `query($owner: String!, $name: String!, $since: DateTime!, $first: Int!) {
  repository(owner: $owner, name: $name) {
    ${DONE_ISSUES(false)}
    ${DONE_PULLS(false)}
  }
}`;
export const DONE_ISSUES_PAGE = `query($owner: String!, $name: String!, $since: DateTime!, $first: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    ${DONE_ISSUES(true)}
  }
}`;
export const DONE_PULLS_PAGE = `query($owner: String!, $name: String!, $first: Int!, $after: String!) {
  repository(owner: $owner, name: $name) {
    ${DONE_PULLS(true)}
  }
}`;

/** GitHub's state reason as the roadmap's closed word. */
const issueReason = (reason) => (reason === "NOT_PLANNED" || reason === "DUPLICATE" ? "not-planned" : reason === "COMPLETED" ? "completed" : "closed");

/** Whether a page of a list in the order of last change may have more of the window after it. */
const moreAfter = (conn, since) => {
	const nodes = Array.isArray(conn?.nodes) ? conn.nodes : [];
	const last = nodes.length > 0 ? nodes[nodes.length - 1]?.updatedAt : null;
	const at = typeof last === "string" ? Date.parse(last) : Number(last);
	// A last item with no readable change time may be anywhere: read on, as one inside the window.
	return conn?.pageInfo?.hasNextPage === true && nodes.length > 0 && !(at < since);
};

/** A done reader for `readRoadmapItems`: one call a repository while its lists end inside a page, `{ items, cut }`. */
export function githubRoadmapDoneReader({ request }) {
	return async function readDone(repo, { since, limit }) {
		const parts = String(repo).split("/");
		if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { status: 404 });
		const first = Math.max(1, Math.min(ROADMAP_DONE_MAX, limit));
		const variables = { owner: parts[0], name: parts[1], since: new Date(since).toISOString(), first };
		const data = await query(request, DONE_QUERY, variables);
		const lists = { issues: data?.repository?.issues, pullRequests: data?.repository?.pullRequests };
		if (!Array.isArray(lists.issues?.nodes) || !Array.isArray(lists.pullRequests?.nodes)) throw Object.assign(new Error("github answered no closed items"), { status: 404 });
		const nodes = { issues: [...lists.issues.nodes], pullRequests: [...lists.pullRequests.nodes] };
		let cut = false;
		for (const [field, text] of [["issues", DONE_ISSUES_PAGE], ["pullRequests", DONE_PULLS_PAGE]]) {
			let conn = lists[field];
			for (let page = 1; moreAfter(conn, since); page += 1) {
				// Past the bound, or a page that names no cursor to go on from: what is left is unread, and said so.
				if (page >= GITHUB_DONE_PAGES || typeof conn.pageInfo.endCursor !== "string") {
					cut = true;
					break;
				}
				const next = await query(request, text, { ...variables, after: conn.pageInfo.endCursor });
				conn = next?.repository?.[field];
				if (!Array.isArray(conn?.nodes)) throw Object.assign(new Error(`github answered no ${field}`), { status: 404 });
				nodes[field].push(...conn.nodes);
			}
		}
		const items = [
			...nodes.issues.map((n) => ({ kind: "issue", number: n?.number, createdAt: n?.createdAt, closedAt: n?.closedAt, reason: issueReason(n?.stateReason) })),
			...nodes.pullRequests.map((n) => ({ kind: "pr", number: n?.number, createdAt: n?.createdAt, closedAt: n?.merged === true ? (n?.mergedAt ?? n?.closedAt) : n?.closedAt, reason: n?.merged === true ? "merged" : "not-planned" })),
		];
		return { items, cut };
	};
}

/**
 * ONE ITEM (issue #1294): an issue or a pull request by its number, read alone, its facts and links as the list reads
 * them and nothing of its text (no title, no author, no body). `issueOrPullRequest` answers either kind, as GitHub numbers
 * both from one sequence. An open one is `{ item }`; one closed or merged `{ closed: true }`; a number that names nothing
 * `{ missing: true }` (GitHub answers it with `issueOrPullRequest: null` and a `NOT_FOUND` error beside the data); a
 * repository it cannot read throws, as an unread one does. Measured on github.com, 2026-12-08 (`INT-ROADMAP-ITEMS`).
 */
export const ITEM_QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    issueOrPullRequest(number: $number) {
      __typename
      ... on Issue {
        number state updatedAt
        parent { number repository { nameWithOwner } }
        subIssues(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
        blockedBy(first: ${ROADMAP_LINKS_MAX}) { totalCount ${LINK} }
        blocking(first: ${ROADMAP_LINKS_MAX}) { ${LINK} }
      }
      ... on PullRequest { number state isDraft updatedAt closingIssuesReferences(first: ${ROADMAP_LINKS_MAX}) { ${LINK} } }
    }
  }
}`;

/** An item reader for `readRoadmapItem`: `request` as the list reader's. */
export function githubRoadmapItemReader({ request }) {
	return async function readOne(repo, { number }) {
		const parts = String(repo).split("/");
		if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { status: 404 });
		const res = await request("POST /graphql", { query: ITEM_QUERY, variables: { owner: parts[0], name: parts[1], number } });
		const data = res?.data?.data;
		if (!data || typeof data !== "object" || !data.repository) throw Object.assign(new Error("github answered no repository"), { status: Number.isSafeInteger(res?.status) ? res.status : null });
		// An answer with an error beside its data left something out: a parent in a repository the token does not reach reads as none.
		const partial = Array.isArray(res.data.errors) && res.data.errors.length > 0;
		const n = data.repository.issueOrPullRequest;
		if (n === null || n === undefined) return { missing: true };
		if (n.state !== "OPEN") return { closed: true };
		if (n.__typename === "PullRequest") return { item: { kind: "pr", number: n.number, updatedAt: n.updatedAt, draft: n.isDraft === true, closes: links(n.closingIssuesReferences) } };
		return { item: { kind: "issue", number: n.number, updatedAt: n.updatedAt, draft: false, parent: n.parent ? { path: n.parent.repository?.nameWithOwner ?? null, number: n.parent.number } : null, children: links(n.subIssues), blockedBy: links(n.blockedBy), blocks: links(n.blocking), ...(moreThanListed(n.blockedBy) && { linksUnread: true }), ...(partial && { familyUnread: true }) } };
	};
}

/**
 * MAKE ONE (issue #1294): a new issue on `repo`, `POST /repos/{owner}/{repo}/issues` with the person's title and
 * description, made with the worker's own identity (the App's token, minted with Issues write for that repository).
 * Answers `{ number, actor, id }`, `actor` the id of the account that opened it, as text, `id` the issue's own id; a refusal throws with GitHub's HTTP
 * `status`, and anything that is not an answer (a timeout, which Octokit throws as a 500) throws too: the caller never
 * asks again (roadmap-asks.mjs, new-task-taker.mjs). Measured on github.com, 2026-12-08: a 201 whose body's `number` is
 * the new issue's.
 */
export function githubRoadmapMaker({ request }) {
	return async function make(repo, { title, body = null }) {
		const parts = String(repo).split("/");
		if (parts.length !== 2 || parts.some((p) => p === "")) throw Object.assign(new Error("not an owner/name repository"), { notSent: true });
		const res = await request("POST /repos/{owner}/{repo}/issues", { owner: parts[0], repo: parts[1], title, ...(typeof body === "string" && body !== "" && { body }) });
		// Its own id too (issue #1310): GitHub's blocked-by link names the issue that blocks by that id, never by its number.
		return { number: res?.data?.number, ...openedBy(res?.data?.user?.id), ...(Number.isSafeInteger(res?.data?.id) && { id: res.data.id }) };
	};
}
