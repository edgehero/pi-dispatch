/**
 * What the four forge hosts' `readComments` share (issue #1263, `DES-RESIDENT-FORGE-READ-ON-THE-HOST`): how many of an
 * item's newest comments one read takes, and how a forge's paging is followed to them. A leaf: no forge, no client.
 *
 * GitHub and Forgejo list an item's comments oldest first and page them with a `Link` header (RFC 8288), so the newest
 * are on the page `rel="last"` names, and a short last page needs the one before it. GitLab answers newest first when
 * asked (`sort=desc`) and pages by `X-Next-Page`. Azure DevOps answers a work item's newest first when asked
 * (`order=desc`) and a pull request's threads whole. Each host reads at most `FORGE_COMMENT_PAGES_MAX` pages, so a
 * forge that pages without end cannot hold a read.
 */

/** The newest comments one read takes. */
export const FORGE_COMMENTS_MAX = 20;
/** The most pages one comments read asks for, its first page included. */
export const FORGE_COMMENT_PAGES_MAX = 3;

/**
 * The page number a `Link` header names for `rel` (`last`, `next`), or null. Only a `page` query value of 1 to 6 digits
 * is taken: a header the forge did not write names no page.
 */
export function linkPage(link, rel) {
	if (typeof link !== "string" || link.length > 4096) return null;
	for (const part of link.split(",")) {
		const m = /^\s*<([^>]*)>\s*;(.*)$/.exec(part);
		const rels = m ? /(?:^|;)\s*rel\s*=\s*"?([^";]*)"?/i.exec(m[2]) : null;
		if (!rels || !rels[1].trim().split(/\s+/).includes(rel)) continue;
		const page = /[?&]page=([1-9][0-9]{0,5})(?:&|$)/.exec(m[1]);
		return page ? Number(page[1]) : null;
	}
	return null;
}

/**
 * A time a forge wrote, in milliseconds, or null where it wrote none that can be read (absent, null, no date, or the
 * year 1 Azure DevOps sends for a date never set). Each host's `readItem` says when its item closed with it.
 */
export function forgeTimeOf(text) {
	const ms = typeof text === "string" ? Date.parse(text) : Number.NaN;
	return Number.isFinite(ms) && ms > 0 ? ms : null;
}

/**
 * One comment as a read hands it on: `{ author, at, body }`, `author` a short name or `""`, `at` an ISO time or null,
 * `body` a string (`""` where the forge gave none). Never the raw object. A council also asks who wrote it and whether it was
 * changed since (issue #1240): `by`, the account's id as the worker knows its own, and `editedAt`, each there only where the
 * forge says it. A comment on code (issue #1383) says where it stands, `on`: `{ file, line }`, `line` null for one on the whole
 * file or on a line the change no longer has.
 */
export function commentOf(author, at, body, { by, editedAt, file, line } = {}) {
	const iso = (time) => (typeof time === "string" && Number.isFinite(Date.parse(time)) ? new Date(Date.parse(time)).toISOString() : null);
	const edited = iso(editedAt);
	return {
		author: typeof author === "string" ? author : "", at: iso(at), body: typeof body === "string" ? body : "",
		...(typeof by === "number" || (typeof by === "string" && by !== "") ? { by: String(by) } : {}), ...(edited !== null && edited !== iso(at) ? { editedAt: edited } : {}),
		...(typeof file === "string" && file !== "" ? { on: { file, line: Number.isSafeInteger(line) && line > 0 ? line : null } } : {}),
	};
}

/**
 * The newest `max` comments of an oldest-first list read by `Link` paging: `fetchPage(page)` answers `{ list, link,
 * total? }` (`list` the page's comments, oldest first; `link` its `Link` header; `total` the count the forge gave, where
 * it gave one). The first page is read; where its header names a later last page, that page is read, and the one before
 * it too while the comments are fewer than `max`. `{ list, older }`: the comments oldest first, and how many older ones
 * are left out (the forge's total where it said one, else counted from the full pages before the last, `perPage` or the
 * first page's length).
 */
export async function newestByLinkPaging(fetchPage, max = FORGE_COMMENTS_MAX, { perPage = null } = {}) {
	const first = await fetchPage(1);
	const told = (page) => (Number.isSafeInteger(page?.total) && page.total >= 0 ? page.total : null);
	const last = linkPage(first.link, "last");
	if (last === null || last <= 1) {
		const list = first.list.slice(-max);
		return { list, older: Math.max(0, (told(first) ?? first.list.length) - list.length) };
	}
	const lastPage = await fetchPage(last);
	let list = lastPage.list;
	const total = told(first) ?? (last - 1) * (Number.isSafeInteger(perPage) && perPage > 0 ? perPage : first.list.length) + lastPage.list.length;
	let asked = 2;
	for (let page = last - 1; list.length < max && page >= 1; page--) {
		// The first page is in hand already; any other is one more request, within the bound.
		if (page === 1) {
			list = [...first.list, ...list];
			break;
		}
		if (asked >= FORGE_COMMENT_PAGES_MAX) break;
		list = [...(await fetchPage(page)).list, ...list];
		asked++;
	}
	const kept = list.slice(-max);
	return { list: kept, older: Math.max(0, total - kept.length) };
}

/**
 * A pull request's comments from the lists its forge keeps them in (issue #1383: the conversation, the comments on code, what
 * its reviews say), each `{ comments, older }`: the newest `max` of all of them together, oldest first, and how many are left
 * out, null where one of them does not say. Comments of one moment stay in the order the lists are given.
 */
export function newestOfAll(lists, max = FORGE_COMMENTS_MAX) {
	const all = lists.flatMap((list) => list.comments).map((comment, i) => ({ comment, i, ms: Date.parse(comment.at) || 0 }));
	all.sort((a, b) => a.ms - b.ms || a.i - b.i);
	const comments = all.slice(-max).map((entry) => entry.comment);
	const older = lists.some((list) => list.older === null) ? null : lists.reduce((n, list) => n + list.older, all.length - comments.length);
	return { comments, older };
}
