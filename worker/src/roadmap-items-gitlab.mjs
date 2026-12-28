/**
 * A project's open items on GitLab, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`): the open issues
 * (`/projects/:id/issues?state=opened`) and merge requests (`/merge_requests?state=opened`), newest change first, and
 * each issue's links (`/issues/:iid/links`, whose `link_type` is `blocks`, `is_blocked_by` or `relates_to`; a related
 * issue is no dependency and is not kept). GitLab has no list-wide link read, so the links of at most
 * `ROADMAP_LINK_READS_MAX` issues are read, the newest; an issue past them has its links unread, and the read says cut.
 *
 * Fields as GitLab's REST API documents them, measured against GitLab CE 19.6.2 Free (#1274), where blocking links
 * cannot be made. A task (an issue's child item) is listed among the issues and is an item of its own; the REST answer
 * names no parent, so the parents and children of those same issues are read through GitLab's work items API
 * (`HIERARCHY_QUERY`, one GraphQL query a repository, issue #1301), as GitHub's query reads `parent` and `subIssues`.
 * Reads only.
 */
import { makeGitLabRequest } from "./merge-gate-gitlab-reads.mjs";
import { closesOfBranch, ROADMAP_DONE_MAX, ROADMAP_LINK_READS_MAX, ROADMAP_LINKS_MAX, ROADMAP_READ_MS, readLinks, openedBy } from "./roadmap-items.mjs";

const PAGE = 100;
/** The most pages of each list one project's read asks for. */
export const GITLAB_ITEM_PAGES = 5;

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

/** An issue's full reference (`group/proj#12`) as `{ path, number }`, or null for any other (an epic's `group&3`). */
function refLink(full) {
	const m = /^(.+)#(\d+)$/.exec(typeof full === "string" ? full : "");
	return m ? { path: m[1], number: Number(m[2]) } : null;
}

/** A linked issue as `{ path, number }`, its project from `references.full` (`group/proj#12`), or null without one. */
const linkOf = (entry) => refLink(entry?.references?.full);

/**
 * A request for the roadmap's reads (issue #1301): `makeGitLabRequest`'s, with `graphql(query, variables)` beside it,
 * which posts to the same GitLab's `/api/graphql` with the same token header (`PRIVATE-TOKEN`, which GitLab's GraphQL
 * takes as its REST API does; measured on 19.6.2 with the jobs' `read_api` token), bounded per call, no redirects. It
 * answers the parsed body, `errors` and all, or throws an error carrying the HTTP `status` and nothing of the body.
 */
export function makeGitLabRoadmapRequest({ apiUrl = "https://gitlab.com", token, fetchFn = fetch, timeoutMs = ROADMAP_READ_MS }) {
	const request = makeGitLabRequest({ apiUrl, token, fetchFn, timeoutMs });
	const endpoint = `${String(apiUrl).replace(/\/+$/, "")}/api/graphql`;
	request.graphql = async function graphql(query, variables) {
		const res = await fetchFn(endpoint, {
			method: "POST",
			headers: { "PRIVATE-TOKEN": token, Accept: "application/json", "Content-Type": "application/json" },
			body: JSON.stringify({ query, variables }),
			redirect: "error",
			signal: AbortSignal.timeout(timeoutMs),
		});
		const text = await res.text();
		if (!res.ok) throw Object.assign(new Error(`gitlab graphql returned ${res.status}`), { status: res.status });
		if (text.trim() === "") return null;
		return JSON.parse(text);
	};
	return request;
}

/**
 * The parents and children of some of one project's issues (issue #1301): its work items by `iids`, each one's hierarchy
 * widget, a parent and at most `ROADMAP_LINKS_MAX` children by their full reference and type. One page of at most
 * `ROADMAP_LINK_READS_MAX` (GitLab's page maximum, 100), the issues whose links are read. Measured on GitLab CE 19.6.2:
 * a query complexity well inside GitLab's 250; a task names its parent, in its own project or another; an issue lists
 * its tasks, open and closed; a parent the token cannot see answers null (`hasParent` true), with no error.
 */
export const HIERARCHY_QUERY = `query($path: ID!, $iids: [String!]) {
  project(fullPath: $path) {
    workItems(iids: $iids, first: ${ROADMAP_LINK_READS_MAX}) {
      nodes {
        iid
        widgets {
          ... on WorkItemWidgetHierarchy {
            parent { reference(full: true) workItemType { name } }
            children(first: ${ROADMAP_LINKS_MAX}) { nodes { reference(full: true) workItemType { name } } }
          }
        }
      }
    }
  }
}`;

/** A GitLab that answers these codes alone has no such field or argument: an older one, with no hierarchy to read. */
const SCHEMA_ERRORS = new Set(["undefinedField", "argumentNotAccepted", "undefinedType", "missingRequiredArguments"]);
/** A project's item, never a group's (an epic, on a paid tier): `{ path, number }`, or null. */
const hierarchyLink = (node) => (node?.workItemType?.name === "Epic" ? null : refLink(node?.reference));

/**
 * The hierarchy of the issues numbered `iids` in `repo`: `{ of }`, a map from an issue's number to `{ parent, children }`
 * (an issue the answer leaves out has none); `{ none: true }` where there is nothing to read (a request with no
 * `graphql`, no issue, or a GitLab whose schema has no such field); or null where it went unread (a failed or refused
 * call, any other error, an answer with no project), which leaves the read cut, as a failed link read does.
 */
async function readHierarchy(request, repo, iids) {
	if (typeof request?.graphql !== "function" || iids.length === 0) return { none: true };
	let answer;
	try {
		answer = await request.graphql(HIERARCHY_QUERY, { path: repo, iids: iids.map(String) });
	} catch {
		return null;
	}
	const errors = Array.isArray(answer?.errors) ? answer.errors : [];
	if (errors.length > 0 && errors.every((e) => SCHEMA_ERRORS.has(e?.extensions?.code))) return { none: true };
	const nodes = answer?.data?.project?.workItems?.nodes;
	if (errors.length > 0 || !Array.isArray(nodes)) return null;
	const of = new Map();
	for (const node of nodes) {
		const widget = (Array.isArray(node?.widgets) ? node.widgets : []).find((w) => w !== null && typeof w === "object" && ("parent" in w || "children" in w));
		if (!widget) continue;
		const children = (Array.isArray(widget.children?.nodes) ? widget.children.nodes : []).map(hierarchyLink).filter(Boolean);
		of.set(Number(node.iid), { parent: hierarchyLink(widget.parent), children });
	}
	return { of };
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
		// The parents and children of the same issues whose links are read, in one query (issue #1301); past them the read is
		// cut already. A hierarchy that went unread leaves the items without one and the read cut, never the items unread.
		const iids = issues.list.slice(0, Math.min(linkReads, ROADMAP_LINK_READS_MAX)).map((issue) => Number(issue?.iid)).filter((n) => Number.isSafeInteger(n) && n > 0);
		const hierarchy = await readHierarchy(request, repo, iids);
		const items = issues.list.map((issue, i) => {
			const family = hierarchy?.of?.get(Number(issue?.iid));
			return { kind: "issue", number: issue?.iid, title: issue?.title, updatedAt: issue?.updated_at, draft: false, author: issue?.author?.username ?? null, labels: issue?.labels, blockedBy: read.links[i]?.blockedBy ?? [], blocks: read.links[i]?.blocks ?? [], ...(!read.links[i] && { linksUnread: true }), parent: family?.parent ?? null, children: family?.children ?? [] };
		});
		const linksCut = read.cut || hierarchy === null;
		for (const mr of merges.list) items.push({ kind: "pr", closes: closesOfBranch(mr?.source_branch), number: mr?.iid, title: mr?.title, updatedAt: mr?.updated_at, draft: mr?.draft === true || mr?.work_in_progress === true, author: mr?.author?.username ?? null, labels: mr?.labels });
		const itemsCut = issues.cut || merges.cut;
		return { items, cut: itemsCut || linksCut, itemsCut };
	};
}

/**
 * What was done (`ROADMAP_DONE_DAYS`): the issues closed and the merge requests merged or closed, each list one page of
 * at most `ROADMAP_DONE_MAX` changed since the window opened (`updated_after`), the most recently changed first. GitLab
 * keeps no reason for a closed issue (`closed`); a merge request is merged (`merged_at`) or closed unmerged. Fields as
 * GitLab's REST API documents them, faked in the tests.
 */
export function gitlabRoadmapDoneReader({ request }) {
	return async function readDone(repo, { since, limit }) {
		const per = Math.max(1, Math.min(ROADMAP_DONE_MAX, limit));
		const after = encodeURIComponent(new Date(since).toISOString());
		const list = async (path) => {
			const data = await request("GET", `${project(repo)}/${path}&updated_after=${after}&order_by=updated_at&sort=desc&per_page=${per}&page=1`);
			if (!Array.isArray(data)) throw Object.assign(new Error("gitlab answered no list"), { status: null });
			return data;
		};
		const [issues, merged, closed] = [await list("issues?state=closed"), await list("merge_requests?state=merged"), await list("merge_requests?state=closed")];
		const items = [
			...issues.map((i) => ({ kind: "issue", number: i?.iid, createdAt: i?.created_at, closedAt: i?.closed_at, reason: "closed" })),
			...merged.map((mr) => ({ kind: "pr", number: mr?.iid, createdAt: mr?.created_at, closedAt: mr?.merged_at ?? mr?.closed_at, reason: "merged" })),
			...closed.map((mr) => ({ kind: "pr", number: mr?.iid, createdAt: mr?.created_at, closedAt: mr?.closed_at, reason: "not-planned" })),
		];
		return { items, cut: [issues, merged, closed].some((l) => l.length >= per) };
	};
}

/**
 * ONE ITEM (issue #1294): an issue (`/projects/:id/issues/:iid`, with its links and, issue #1301, its parent and
 * children as the list reads them) or a merge request (`/merge_requests/:iid`) by its number, read alone; nothing of its
 * text is kept. Open is `state` `opened` (closed, merged and locked are not); a 404 is `{ missing: true }`. A link or
 * hierarchy read that fails leaves the issue with none, as the list's does. Measured on GitLab CE 19.6.2, 2026-12-08
 * (`INT-ROADMAP-ITEMS`).
 */
export function gitlabRoadmapItemReader({ request }) {
	return async function readOne(repo, { number, pull }) {
		let got;
		try {
			got = await request("GET", `${project(repo)}/${pull ? "merge_requests" : "issues"}/${Number(number)}`);
		} catch (error) {
			if (error?.status === 404) return { missing: true };
			throw error;
		}
		if (got === null || typeof got !== "object") throw Object.assign(new Error("gitlab answered no item"), { status: null });
		if (got.state !== "opened") return { closed: true };
		if (pull) return { item: { kind: "pr", number: got.iid, updatedAt: got.updated_at, draft: got.draft === true || got.work_in_progress === true, closes: closesOfBranch(got.source_branch) } };
		let blocks = [];
		let blockedBy = [];
		// Issue #1310: links that went unread are said, never taken for none: drive waits.
		let linksUnread = true;
		try {
			const linked = await request("GET", `${project(repo)}/issues/${Number(number)}/links`);
			if (Array.isArray(linked)) {
				blocks = linked.filter((e) => e?.link_type === "blocks").map(linkOf).filter(Boolean);
				blockedBy = linked.filter((e) => e?.link_type === "is_blocked_by").map(linkOf).filter(Boolean);
				linksUnread = false;
			}
		} catch {
			// Its links unread: the item still is.
		}
		// Its parent and children as the list reads them (issue #1301); one that went unread leaves it with none.
		const iid = Number(got.iid);
		const family = Number.isSafeInteger(iid) && iid > 0 ? (await readHierarchy(request, repo, [iid]))?.of?.get(iid) : undefined;
		return { item: { kind: "issue", number: got.iid, updatedAt: got.updated_at, draft: false, blockedBy, blocks, parent: family?.parent ?? null, children: family?.children ?? [], ...(linksUnread && { linksUnread: true }) } };
	};
}

/**
 * MAKE ONE (issue #1294): `POST /projects/:id/issues` with the person's `title` and `description`, with the jobs' own
 * token. Answers `{ number, actor }`, the new issue's `iid` and the id of the account that opened it, as text; a refusal throws with GitLab's HTTP `status`, and a timeout or a
 * body that is no answer throws with none (roadmap-asks.mjs never asks again). Measured on GitLab CE 19.6.2,
 * 2026-12-08: a 201 whose body's `iid` is the issue's number in its project.
 */
export function gitlabRoadmapMaker({ request }) {
	return async function make(repo, { title, body = null }) {
		const got = await request("POST", `${project(repo)}/issues`, { title, ...(typeof body === "string" && body !== "" && { description: body }) });
		return { number: got?.iid, ...openedBy(got?.author?.id) };
	};
}
