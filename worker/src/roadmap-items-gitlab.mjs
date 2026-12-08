/**
 * A project's open items on GitLab, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`): the open issues
 * (`/projects/:id/issues?state=opened`) and merge requests (`/merge_requests?state=opened`), newest change first, and
 * each issue's links (`/issues/:iid/links`, whose `link_type` is `blocks`, `is_blocked_by` or `relates_to`; a related
 * issue is no dependency and is not kept). GitLab has no list-wide link read, so the links of at most
 * `ROADMAP_LINK_READS_MAX` issues are read, the newest; an issue past them has its links unread, and the read says cut.
 *
 * Fields as GitLab's REST API documents them, measured against GitLab CE 19.6.2 Free (#1274), where blocking links
 * cannot be made. A task (an issue's child item) is listed among the issues and read as an item of its own; the REST
 * answer names no parent, so its parent is not read. Reads only.
 */
import { closesOfBranch, ROADMAP_DONE_MAX, ROADMAP_LINK_READS_MAX, readLinks } from "./roadmap-items.mjs";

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
 * ONE ITEM (issue #1294): an issue (`/projects/:id/issues/:iid`, with its links as the list reads them) or a merge request
 * (`/merge_requests/:iid`) by its number, read alone; nothing of its text is kept. Open is `state` `opened` (closed,
 * merged and locked are not); a 404 is `{ missing: true }`. A link read that fails leaves the issue with none, as the
 * list's does. Measured on GitLab CE 19.6.2, 2026-12-08 (`INT-ROADMAP-ITEMS`).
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
		try {
			const linked = await request("GET", `${project(repo)}/issues/${Number(number)}/links`);
			if (Array.isArray(linked)) {
				blocks = linked.filter((e) => e?.link_type === "blocks").map(linkOf).filter(Boolean);
				blockedBy = linked.filter((e) => e?.link_type === "is_blocked_by").map(linkOf).filter(Boolean);
			}
		} catch {
			// Its links unread: the item still is.
		}
		return { item: { kind: "issue", number: got.iid, updatedAt: got.updated_at, draft: false, blockedBy, blocks } };
	};
}

/**
 * MAKE ONE (issue #1294): `POST /projects/:id/issues` with the person's `title` and `description`, with the jobs' own
 * token. Answers `{ number }`, the new issue's `iid`; a refusal throws with GitLab's HTTP `status`, and a timeout or a
 * body that is no answer throws with none (roadmap-asks.mjs never asks again). Measured on GitLab CE 19.6.2,
 * 2026-12-08: a 201 whose body's `iid` is the issue's number in its project.
 */
export function gitlabRoadmapMaker({ request }) {
	return async function make(repo, { title, body = null }) {
		const got = await request("POST", `${project(repo)}/issues`, { title, ...(typeof body === "string" && body !== "" && { description: body }) });
		return { number: got?.iid };
	};
}
