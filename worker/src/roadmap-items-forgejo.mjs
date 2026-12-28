/**
 * A repository's open items on Forgejo, for a roadmap (issue #1254, `INT-ROADMAP-ITEMS`): the open issues
 * (`/issues?state=open&type=issues`) and pull requests (`/pulls?state=open`), and each issue's dependencies
 * (`/issues/{index}/dependencies`, the issues that block it; `/issues/{index}/blocks`, the issues it blocks). Forgejo
 * pages every list at the instance's own maximum, whatever `limit` asks, so a list is read until a page comes back empty
 * (as the merge gate's Forgejo reads learnt on 14.0.5). It has no list-wide dependency read, so the dependencies of at
 * most `ROADMAP_LINK_READS_MAX` issues are read, the first listed; past them the read says cut.
 *
 * Fields as Forgejo's API documents them, measured against Forgejo 14.0.5 (#1274, the recorded answers are tests in
 * roadmap-items.test.mjs). Reads only.
 */
import { closesOfBranch, ROADMAP_DONE_MAX, ROADMAP_DONE_PAGES, ROADMAP_LINK_READS_MAX, readLinks, openedBy } from "./roadmap-items.mjs";

const PAGE = 50;
/** The most pages of each list one repository's read asks for: the bound at ten a page, since an instance may page smaller, and the empty one that is the end. It stops at the bound or the end, so a page of 50 asks nine. */
export const FORGEJO_ITEM_PAGES = 41;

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
		// A repository whose dependencies are switched off answers 404 to `/dependencies` for every issue, which would
		// leave every read of it cut (measured on 14.0.5, #1274), while `/blocks` still answers. Its own setting says so,
		// readable with the read token: there only `/blocks` is read. A repository read that fails changes nothing.
		let dependenciesOff = false;
		try {
			dependenciesOff = (await request("GET", repoPath(repo)))?.internal_tracker?.enable_issue_dependencies === false;
		} catch {
			dependenciesOff = false;
		}
		// Each issue's dependencies both ways; one read that fails or answers no list leaves that issue's links unread and
		// the read cut, never the repository's items.
		const read = await readLinks(issues.list, async (issue) => {
			const n = Number(issue?.number);
			const [by, blocks] = await Promise.all([dependenciesOff ? [] : request("GET", `${repoPath(repo)}/issues/${n}/dependencies?limit=${PAGE}`), request("GET", `${repoPath(repo)}/issues/${n}/blocks?limit=${PAGE}`)]);
			if (!Array.isArray(by) || !Array.isArray(blocks)) return null;
			return { blockedBy: by.map(linkOf), blocks: blocks.map(linkOf) };
		}, { max: linkReads });
		const items = issues.list.map((issue, i) => ({ kind: "issue", number: issue?.number, title: issue?.title, updatedAt: issue?.updated_at, draft: false, author: issue?.user?.login ?? null, labels: issue?.labels, blockedBy: read.links[i]?.blockedBy ?? [], blocks: read.links[i]?.blocks ?? [], ...(!read.links[i] && { linksUnread: true }) }));
		const linksCut = read.cut;
		for (const pr of pulls.list) items.push({ kind: "pr", closes: closesOfBranch(pr?.head?.ref), number: pr?.number, title: pr?.title, updatedAt: pr?.updated_at, draft: pr?.draft === true, author: pr?.user?.login ?? null, labels: pr?.labels });
		const itemsCut = issues.cut || pulls.cut;
		return { items, cut: itemsCut || linksCut, itemsCut };
	};
}

/**
 * What was done (`ROADMAP_DONE_DAYS`): the issues closed since the window opened (`since`, a change after the close
 * counted too) and the closed pull requests, the most recently changed first. Forgejo keeps no reason for a closed
 * issue (`closed`); a pull request is merged (`merged`, `merged_at`) or closed unmerged. Fields as Forgejo's API
 * documents them, faked in the tests.
 *
 * READ UNTIL THE WINDOW. Forgejo pages at the instance's own maximum, whatever `limit` asks, so a short page proves
 * nothing: each list is read until an empty page, and the pull requests (which take no `since`, so an old one changed
 * today sorts among this week's) also until a page's last one changed before the window opened, at most
 * `ROADMAP_DONE_PAGES` pages each; past that the read says cut.
 */
export function forgejoRoadmapDoneReader({ request }) {
	return async function readDone(repo, { since, limit }) {
		const per = Math.max(1, Math.min(ROADMAP_DONE_MAX, limit));
		let cut = false;
		const list = async (path, { untilWindow }) => {
			const out = [];
			for (let page = 1; ; page += 1) {
				const data = await request("GET", `${repoPath(repo)}/${path}&limit=${per}&page=${page}`);
				if (!Array.isArray(data)) throw Object.assign(new Error("forgejo answered no list"), { status: null });
				if (data.length === 0) return out;
				out.push(...data);
				const last = Date.parse(data[data.length - 1]?.updated_at ?? "");
				if (untilWindow && last < since) return out;
				if (page >= ROADMAP_DONE_PAGES) {
					cut = true;
					return out;
				}
			}
		};
		const issues = await list(`issues?state=closed&type=issues&since=${encodeURIComponent(new Date(since).toISOString())}`, { untilWindow: false });
		const pulls = await list("pulls?state=closed&sort=recentupdate", { untilWindow: true });
		const items = [
			...issues.map((i) => ({ kind: "issue", number: i?.number, createdAt: i?.created_at, closedAt: i?.closed_at, reason: "closed" })),
			...pulls.map((pr) => ({ kind: "pr", number: pr?.number, createdAt: pr?.created_at, closedAt: pr?.merged === true ? (pr?.merged_at ?? pr?.closed_at) : pr?.closed_at, reason: pr?.merged === true ? "merged" : "not-planned" })),
		];
		return { items, cut };
	};
}

/**
 * ONE ITEM (issue #1294): `/repos/{owner}/{repo}/issues/{index}`, which answers an issue or a pull request (one with
 * `pull_request` set), read alone; a pull request's draft and branch from `/pulls/{index}`, an issue's dependencies both
 * ways as the list reads them (and `/blocks` alone where the repository switched them off). Nothing of its text is kept.
 * Open is `state` `open`; a 404 is `{ missing: true }`. Measured on Forgejo 14.0.5, 2026-12-08 (`INT-ROADMAP-ITEMS`).
 */
export function forgejoRoadmapItemReader({ request }) {
	return async function readOne(repo, { number }) {
		const n = Number(number);
		let issue;
		try {
			issue = await request("GET", `${repoPath(repo)}/issues/${n}`);
		} catch (error) {
			if (error?.status === 404) return { missing: true };
			throw error;
		}
		if (issue === null || typeof issue !== "object") throw Object.assign(new Error("forgejo answered no item"), { status: null });
		if (issue.state !== "open") return { closed: true };
		if (issue.pull_request) {
			const pr = await request("GET", `${repoPath(repo)}/pulls/${n}`);
			return { item: { kind: "pr", number: issue.number, updatedAt: pr?.updated_at ?? issue.updated_at, draft: pr?.draft === true, closes: closesOfBranch(pr?.head?.ref) } };
		}
		let dependenciesOff = false;
		try {
			dependenciesOff = (await request("GET", repoPath(repo)))?.internal_tracker?.enable_issue_dependencies === false;
		} catch {
			dependenciesOff = false;
		}
		let blockedBy = [];
		let blocks = [];
		// Issue #1310: links that went unread, or a full page that may hold more, are said, never taken for none: drive waits.
		let linksUnread = true;
		try {
			const [by, them] = await Promise.all([dependenciesOff ? [] : request("GET", `${repoPath(repo)}/issues/${n}/dependencies?limit=${PAGE}`), request("GET", `${repoPath(repo)}/issues/${n}/blocks?limit=${PAGE}`)]);
			if (Array.isArray(by) && Array.isArray(them)) {
				blockedBy = by.map(linkOf);
				blocks = them.map(linkOf);
				linksUnread = by.length >= PAGE;
			}
		} catch {
			// Its links unread: the item still is.
		}
		return { item: { kind: "issue", number: issue.number, updatedAt: issue.updated_at, draft: false, blockedBy, blocks, ...(linksUnread && { linksUnread: true }) } };
	};
}

/**
 * MAKE ONE (issue #1294): `POST /repos/{owner}/{repo}/issues` with the person's `title` and `body`, with the jobs' own
 * token. Answers `{ number, actor }`, `actor` the id of the account that opened it, as text; a refusal throws with Forgejo's HTTP `status`, and a timeout or a body that is no answer
 * throws with none (roadmap-asks.mjs never asks again). Measured on Forgejo 14.0.5, 2026-12-08: a 201 whose body's
 * `number` is the new issue's.
 */
export function forgejoRoadmapMaker({ request }) {
	return async function make(repo, { title, body = null }) {
		let path;
		try {
			path = repoPath(repo);
		} catch {
			throw Object.assign(new Error("not an owner/name repository"), { notSent: true });
		}
		const got = await request("POST", `${path}/issues`, { title, ...(typeof body === "string" && body !== "" && { body }) });
		return { number: got?.number, ...openedBy(got?.user?.id) };
	};
}
