/**
 * A project's open items and their links, read from each member repository's forge (issue #1254, the roadmap's first
 * part, `INT-ROADMAP-ITEMS`). The roadmap orders a project's open issues and pull requests; this is where pi-dispatch
 * learns which there are, and which block, are blocked by, are a part of or hold which, on GitHub, GitLab, Forgejo and
 * Azure DevOps alike.
 *
 * ON THE HOST, NEVER IN A JOB. The reads take the worker's own forge credentials (`readerFor`, built in start.mjs from
 * the same auth the merge gate reads with), and what they answer is facts: a reference, a kind, a number, when it last
 * changed, whether it is a draft, its author's handle and its links. A title is read too, for an operator's page alone
 * (escaped where it is drawn): the roadmap's job never receives it, and reads the issues' text with its own token
 * (`CONST-ISSUE-TEXT-IS-DATA`).
 *
 * BOUNDED. At most `ROADMAP_REPOS_MAX` member repositories and `ROADMAP_ITEMS_MAX` items a project, each repository's
 * reader handed what is left of the item budget; each link list at most `ROADMAP_LINKS_MAX` long; each request its own
 * deadline (the reader's request carries it). A repository past the bounds is skipped, and said so; one that could not
 * be read is "unread", never empty: a roadmap must not drop an item because a forge did not answer.
 *
 * A REFERENCE is the member's own spelling and the item's number: `github:acme/web#12` (GitHub and Forgejo number issues
 * and pull requests from one sequence, so `#` names either), `gitlab:acme/sub/web!3` for a merge request, `#` for an
 * issue; on Azure DevOps a work item belongs to the Azure project, not the repository (`azure:proj#77`), and a pull
 * request to its repository (`azure:proj/repo!5`). An item two members both read (two Azure repositories of one project
 * see the same work items) is kept once.
 */

/** The most member repositories one project's read visits. */
export const ROADMAP_REPOS_MAX = 10;
/** The most open items one project's read keeps, across its repositories. */
export const ROADMAP_ITEMS_MAX = 400;
/** The most entries of one link list (blocked by, blocks, parts) an item keeps. */
export const ROADMAP_LINKS_MAX = 20;
/** The most items whose links a forge without a list-wide link read (GitLab, Forgejo) is asked about, per repository. */
export const ROADMAP_LINK_READS_MAX = 100;
/** One request's own deadline. */
export const ROADMAP_READ_MS = 10_000;
/** A repository's link reads together (GitLab, Forgejo), so a hundred of them take ten rounds and not a hundred. */
export const ROADMAP_LINK_CONCURRENCY = 10;
/** How long one repository's link reads may take in all; past it the rest stay unread and the read says cut. */
export const ROADMAP_LINKS_MS = 60_000;

/**
 * Each issue's links by `read(issue)`, at most `ROADMAP_LINK_CONCURRENCY` at once and within `ROADMAP_LINKS_MS` in all:
 * `{ links, cut }`, `links[i]` that issue's links or null where its read failed, answered no list, or was not reached.
 * One link read that fails leaves that issue's links unread, never the repository's items. Never throws.
 */
export async function readLinks(issues, read, { max = ROADMAP_LINK_READS_MAX, now = Date.now, deadlineMs = ROADMAP_LINKS_MS } = {}) {
	const links = issues.map(() => null);
	const start = now();
	let cut = issues.length > max;
	for (let i = 0; i < Math.min(issues.length, max); i += ROADMAP_LINK_CONCURRENCY) {
		if (now() - start > deadlineMs) {
			cut = true;
			break;
		}
		const batch = issues.slice(i, Math.min(i + ROADMAP_LINK_CONCURRENCY, max));
		const got = await Promise.all(batch.map(async (issue) => {
			try {
				return await read(issue);
			} catch {
				return null;
			}
		}));
		got.forEach((value, j) => {
			if (value === null) cut = true;
			links[i + j] = value;
		});
	}
	return { links, cut };
}
/** The forges a roadmap reads. */
export const ROADMAP_FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);

/**
 * WHAT WAS DONE (the owner's question of 7 Dec: "why can't I see what is already done in the timeline?"). Beside the
 * open items, each repository's items closed in the last `ROADMAP_DONE_DAYS` days, so the Timeline draws them as
 * finished bars. Read from the forge's own closed lists, a few bounded pages each, never an item at a time and never
 * counted against `ROADMAP_ITEMS_MAX`: the open items, which the roadmap is judged on, keep their whole budget. At most
 * `ROADMAP_DONE_MAX` are kept for the project, the most recently closed.
 */
export const ROADMAP_DONE_DAYS = 14;
/** The most done items one project's read keeps, across its repositories, and the most one reader is asked for. */
export const ROADMAP_DONE_MAX = 50;
/**
 * The most pages of one closed list a done reader asks for: a list in the order of the last change that takes no
 * `since` (GitHub's and Forgejo's pull requests) is read until a page ends before the window opened. Past it, cut.
 */
export const ROADMAP_DONE_PAGES = 3;
/**
 * How long a read's done reads may take in all, every repository's at once: a forge that hangs leaves its repository's
 * done items unread (the last read's kept) and adds at most this to the read, the one before a roadmap job too.
 */
export const ROADMAP_DONE_MS = 20_000;
/**
 * How an item was closed: `completed` (an issue closed as done), `merged` (a pull request merged), `not-planned` (an
 * issue closed as not planned or as a duplicate, a pull request closed unmerged, an Azure work item Removed) and
 * `closed` (closed, and the forge says no more: a GitLab or Forgejo issue). Closed words, never a forge's own text.
 */
export const ROADMAP_DONE_REASONS = Object.freeze(["completed", "merged", "not-planned", "closed"]);

/** The separator a pull request's reference takes on a forge: `!` where its numbers are its own, `#` where shared. */
const PULL_SEP = Object.freeze({ github: "#", forgejo: "#", gitlab: "!", azure: "!" });

/** A reference: `<kind>:<path><sep><number>`. */
export function itemRef(kind, path, sep, number) {
	return `${kind}:${path}${sep}${number}`;
}

/** A maker's `actor`: the id of the account a forge says opened an item, as text, or nothing where it named none. */
export const openedBy = (id) => (Number.isSafeInteger(id) || (typeof id === "string" && id !== "") ? { actor: String(id) } : {});

/**
 * A link a reader names, `{ path?, number, pull? }` (no path: the item's own repository), as a reference. A forge names
 * a repository in its own spelling; one that is the item's own, ignoring case, takes the member's spelling, so a link
 * and the item it points at carry one reference.
 */
function linkRef(kind, ownPath, link) {
	const number = Number(link?.number);
	if (!Number.isSafeInteger(number) || number <= 0) return null;
	const named = typeof link?.path === "string" && link.path !== "" ? link.path : ownPath;
	const path = named.toLowerCase() === ownPath.toLowerCase() ? ownPath : named;
	return itemRef(kind, path, link?.pull === true ? PULL_SEP[kind] : "#", number);
}

/**
 * The issue a pull request of pi-dispatch's own closes, from its source branch (`pi/issue-<n>`, a replica's
 * `pi/issue-<n>-r<i>`; Azure's `refs/heads/` prefix taken off): `[{ number, path? }]`, or none for any other branch.
 * GitHub says it outright (`closingIssuesReferences`); the other forges' readers read it here, so an issue whose run
 * left an open pull request is worked on every forge.
 */
export function closesOfBranch(branch, path = undefined) {
	const m = /^(?:refs\/heads\/)?pi\/issue-([1-9][0-9]{0,9})(?:-r[0-9]{1,3})?$/.exec(typeof branch === "string" ? branch : "");
	return m ? [{ number: Number(m[1]), ...(path !== undefined && { path }) }] : [];
}

/** A list of links, as references, deduplicated and bounded. */
function linkRefs(kind, ownPath, links) {
	const out = [];
	for (const link of Array.isArray(links) ? links : []) {
		const ref = linkRef(kind, ownPath, link);
		if (ref !== null && !out.includes(ref)) out.push(ref);
		if (out.length >= ROADMAP_LINKS_MAX) break;
	}
	return out;
}

/** A forge-qualified member (`github:acme/web`) as `{ kind, repo }`, or null for a folder or any other spelling. */
export function memberRepo(member) {
	const m = /^([a-z]+):(.+)$/.exec(String(member ?? ""));
	return m && ROADMAP_FORGES.includes(m[1]) ? { kind: m[1], repo: m[2] } : null;
}

/**
 * The names an item's work record may have, its own first. An Azure work item belongs to its whole project (`azure:shop#7`), and a run on it is
 * noted under the repository it ran in (`azure:shop/web#7`), so there each of `members` in that project is asked too. Everything else has one.
 */
export function workNamesOf(ref, members = []) {
	const item = String(ref).toLowerCase();
	const [, project, number] = /^azure:([^/#!]+)#([0-9]+)$/.exec(item) ?? [];
	if (project === undefined) return [item];
	const repos = members.map(memberRepo).filter((m) => m?.kind === "azure" && m.repo.toLowerCase().split("/")[0] === project);
	return [...new Set([item, ...repos.map((m) => `azure:${m.repo.toLowerCase()}#${number}`)])];
}

/** What `read(name)` first answers that is not null, over the names `ref`'s record may have (`workNamesOf`); null where none has one. */
export async function readByNames(ref, members, read) {
	for (const name of workNamesOf(ref, members)) {
		const got = await read(name);
		if (got !== null && got !== undefined) return got;
	}
	return null;
}

/**
 * One reader's item, `{ kind: "issue"|"pr", number, path?, title, updatedAt, draft, author, blockedBy, blocks, parent,
 * children, closes, labels?, linksUnread? }` (links as `{ path?, number, pull? }`; `path` where the item's own path is not its repository's,
 * as an Azure work item's project), as the item a roadmap keeps, or null for one that is not an item.
 */
function itemOf(kind, repo, raw) {
	const number = Number(raw?.number);
	if (!Number.isSafeInteger(number) || number <= 0 || (raw?.kind !== "issue" && raw?.kind !== "pr")) return null;
	const path = typeof raw.path === "string" && raw.path !== "" ? raw.path : repo;
	const at = typeof raw.updatedAt === "string" ? Date.parse(raw.updatedAt) : Number(raw.updatedAt);
	const parent = raw.parent ? linkRef(kind, path, raw.parent) : null;
	return {
		ref: itemRef(kind, path, raw.kind === "pr" ? PULL_SEP[kind] : "#", number),
		member: `${kind}:${repo}`,
		kind: raw.kind,
		number,
		title: typeof raw.title === "string" ? raw.title.slice(0, 300) : null,
		updatedAt: Number.isFinite(at) ? at : null,
		draft: raw.draft === true,
		author: typeof raw.author === "string" && raw.author !== "" ? raw.author.slice(0, 100) : null,
		blockedBy: linkRefs(kind, path, raw.blockedBy),
		blocks: linkRefs(kind, path, raw.blocks),
		parent,
		children: linkRefs(kind, path, raw.children),
		closes: linkRefs(kind, path, raw.closes),
		// Issue #1668: its labels, where the forge listed them, for the parts of a project. No agent is handed them.
		...(Array.isArray(raw.labels) && { labels: raw.labels.map((l) => (typeof l === "string" ? l : l?.name)).filter((l) => typeof l === "string").slice(0, 50) }),
		// Issue #1310: its "blocked by" links not read whole (a links read that failed, or more than the forge's answer held).
		...(raw.linksUnread === true && { linksUnread: true }),
		// Issue #1319: its parent or children may be more than this read could see.
		...(raw.familyUnread === true && { familyUnread: true }),
	};
}

/** A reference as `{ kind, path, pull, number }` (`pull` for a `!`, a GitLab merge request or an Azure pull request), or null. */
export function refParts(ref) {
	const m = /^([a-z]+):(.+)([#!])([1-9][0-9]{0,9})$/.exec(typeof ref === "string" ? ref : "");
	return m && ROADMAP_FORGES.includes(m[1]) ? { kind: m[1], path: m[2], pull: m[3] === "!", number: Number(m[4]) } : null;
}

/**
 * ONE ITEM, READ ALONE (issue #1294: an item a person adds by its reference that the last read does not hold, or one just
 * made). `readerFor(kind)` answers that forge's item reader, `async (repo, { number, pull }) => { item } | { closed: true } |
 * { missing: true }` (`item` in a list reader's shape, open), or null where this host cannot read that forge; a read that
 * fails throws, with its HTTP `status` where it had one. Answers `{ item }` (kept as `readRoadmapItems` keeps an item, its
 * reference the member's own spelling), `{ closed: true }`, `{ missing: true }` (no such item of that member, or a
 * reference that is not one of its items) or `{ noReader: true }`. Facts only: a reader asks for no title and no text.
 */
export async function readRoadmapItem({ member, ref, readerFor }) {
	const m = memberRepo(member);
	const parts = refParts(ref);
	if (m === null || parts === null || parts.kind !== m.kind) return { missing: true };
	let reader = null;
	try {
		reader = typeof readerFor === "function" ? readerFor(m.kind) : null;
	} catch {
		reader = null;
	}
	if (typeof reader !== "function") return { noReader: true };
	const got = await reader(m.repo, { number: parts.number, pull: parts.pull });
	if (got?.closed === true) return { closed: true };
	const item = got?.item ? itemOf(m.kind, m.repo, got.item) : null;
	// Every forge here reads a repository's path without case, so a member spelled another way than the item's link is the same one.
	if (item === null || item.ref.toLowerCase() !== String(ref).toLowerCase()) return { missing: true };
	return { item: { ...item, title: null, author: null } };
}

/** A time a reader answers (ISO text or epoch ms) as epoch ms, or null. */
function msOf(value) {
	const at = typeof value === "string" ? Date.parse(value) : Number(value);
	return Number.isFinite(at) && value !== null && value !== undefined && value !== "" ? at : null;
}

/**
 * One done reader's item, `{ kind: "issue"|"pr", number, path?, createdAt, closedAt, reason }`, as the done item a
 * roadmap keeps: `{ ref, member, kind, createdAt, closedAt, reason }`, or null for one that is not an item, names no
 * close time, or a reason outside `ROADMAP_DONE_REASONS`. No title, no author, no text.
 */
function doneItemOf(kind, repo, raw) {
	const number = Number(raw?.number);
	if (!Number.isSafeInteger(number) || number <= 0 || (raw?.kind !== "issue" && raw?.kind !== "pr")) return null;
	const closedAt = msOf(raw.closedAt);
	if (closedAt === null || !ROADMAP_DONE_REASONS.includes(raw.reason)) return null;
	const path = typeof raw.path === "string" && raw.path !== "" ? raw.path : repo;
	return { ref: itemRef(kind, path, raw.kind === "pr" ? PULL_SEP[kind] : "#", number), member: `${kind}:${repo}`, kind: raw.kind, createdAt: msOf(raw.createdAt), closedAt, reason: raw.reason };
}

/**
 * One read's readers over one request a repository (`readerFor` and `doneReaderFor` for `readRoadmapItems`): the first
 * read of a repository makes its request (`requestFor(kind, repo)`, which mints the host's token for it), and its done
 * read takes the same one, so a read mints one token a repository, never two. `readers` and `doneReaders` are each
 * forge's reader factory (`({ request }) => reader`), `serves(kind)` whether this host reads that forge at all.
 */
export function readersOverOneRequest({ requestFor, readers, doneReaders = {}, serves = () => true }) {
	const requests = new Map();
	const requestOf = (kind, repo) => {
		const key = `${kind}:${repo}`;
		if (!requests.has(key)) requests.set(key, Promise.resolve().then(() => requestFor(kind, repo)));
		return requests.get(key);
	};
	const over = (table) => (kind) => (serves(kind) && typeof table?.[kind] === "function" ? async (repo, options) => table[kind]({ request: await requestOf(kind, repo) })(repo, options) : null);
	return { readerFor: over(readers), doneReaderFor: over(doneReaders) };
}

/**
 * One project's open items: `{ items, repos, cut }`. `members` are the project's members as projects.json stores them;
 * `readerFor(kind)` answers that forge's reader, `async (repo, { limit }) => { items, cut }` (a reader that throws
 * leaves its repository unread, the error's HTTP `status` kept when it has one), or null where this host cannot read
 * that forge. `repos` says, member by member, `read` (with `count`, and `cut` where its reader stopped at its bound),
 * `unread`, `no-reader`, `not-a-repository` (a folder member) or `skipped` (past the repository or item bound). A row that is
 * cut says `itemsWhole` where its reader answered `itemsCut: false`: it holds every open item, and only links went unread. `cut` is
 * whether the project's read stopped short anywhere. Never throws.
 *
 * With `doneReaderFor(kind)` (that forge's done reader, `async (repo, { since, limit, context }) => { items, cut }`), each
 * repository whose open items were read has its items closed since `now() - ROADMAP_DONE_DAYS` read too: the answer adds
 * `done` (the `ROADMAP_DONE_MAX` most recently closed across the project, newest first, never an item the open read
 * holds) and `doneCut`, and each repository's row its `done` state, `read` (and `doneCut` where its reader stopped at its
 * bound), `unread` or `no-reader`. A done read that fails leaves the open items as they were read: what was done is a
 * picture, never what the roadmap is judged on. The done reads run once the open ones are done, every repository's at
 * once, within `doneDeadlineMs` in all (`ROADMAP_DONE_MS`): a repository whose done read has not answered by then is
 * `unread`, as one that failed.
 */
export async function readRoadmapItems({ members, readerFor, doneReaderFor = null, maxItems = ROADMAP_ITEMS_MAX, maxRepos = ROADMAP_REPOS_MAX, now = Date.now, doneDeadlineMs = ROADMAP_DONE_MS }) {
	const items = [];
	const seen = new Set();
	const repos = [];
	// What a reader keeps for the rest of this read: an Azure project whose work items one member already read.
	const context = { azureProjects: new Set() };
	// The done reads' own: an Azure project's closed work items are read once too, by its first member.
	const doneContext = { azureProjects: new Set() };
	const withDone = typeof doneReaderFor === "function";
	const since = Number(now()) - ROADMAP_DONE_DAYS * 86_400_000;
	let doneCut = false;
	// The repositories whose open items were read, each with its row, for the done reads after the loop.
	const doneOf = [];
	let visited = 0;
	let cut = false;
	for (const member of Array.isArray(members) ? members : []) {
		const m = memberRepo(member);
		if (m === null) {
			repos.push({ member, state: "not-a-repository" });
			continue;
		}
		if (visited >= maxRepos || items.length >= maxItems) {
			repos.push({ member, state: "skipped" });
			cut = true;
			continue;
		}
		visited += 1;
		let reader = null;
		try {
			reader = typeof readerFor === "function" ? readerFor(m.kind) : null;
		} catch {
			reader = null;
		}
		if (typeof reader !== "function") {
			repos.push({ member, state: "no-reader" });
			continue;
		}
		let got;
		try {
			got = await reader(m.repo, { limit: maxItems - items.length, context });
		} catch (error) {
			repos.push({ member, state: "unread", ...(Number.isSafeInteger(error?.status) && { status: error.status }) });
			cut = true;
			continue;
		}
		let count = 0;
		// Issue #1310: a repository whose items the project's bound cut short is said cut on its own row, since drive judges
		// a blocker closed only by a read of its own repository that holds every open item.
		let trimmed = false;
		for (const raw of Array.isArray(got?.items) ? got.items : []) {
			if (items.length >= maxItems) {
				cut = true;
				trimmed = true;
				break;
			}
			const item = itemOf(m.kind, m.repo, raw);
			if (item === null || seen.has(item.ref)) continue;
			seen.add(item.ref);
			items.push(item);
			count += 1;
		}
		if (got?.cut === true) cut = true;
		// Issue #1688: a read cut by links alone left no item out, and a goal's days left are then still of all the work.
		const row = { member, state: "read", count, ...((got?.cut === true || trimmed) && { cut: true }), ...(got?.cut === true && got.itemsCut === false && !trimmed && { itemsWhole: true }) };
		if (withDone) doneOf.push({ m, row });
		repos.push(row);
	}
	if (!withDone) return { items, repos, cut };
	// Every repository's done read at once, within one deadline, each answering its own list; merged in the members'
	// order, so an item two repositories list (one Azure project's) is the first one's.
	// The deadline holds the process until it fires or the reads end (it is cleared then): a timer that did not would let a
	// process with nothing else to wait for end in the middle of a read whose forge hangs.
	let timer = null;
	const late = new Promise((resolve) => {
		timer = setTimeout(() => resolve({ state: { done: "unread" }, items: [] }), doneDeadlineMs);
	});
	const lists = await Promise.all(doneOf.map(({ m }) => Promise.race([readDone(m), late])));
	clearTimeout(timer);
	const done = [];
	const doneSeen = new Set();
	lists.forEach((got, i) => {
		Object.assign(doneOf[i].row, got.state);
		if (got.state.doneCut === true) doneCut = true;
		for (const item of got.items) {
			if (doneSeen.has(item.ref)) continue;
			doneSeen.add(item.ref);
			done.push(item);
		}
	});
	// The most recently closed first, then the bound; an item the open read holds was reopened, so it is not done.
	const kept = done.filter((d) => !seen.has(d.ref)).sort((a, b) => b.closedAt - a.closedAt);
	if (kept.length > ROADMAP_DONE_MAX) doneCut = true;
	return { items, repos, cut, done: kept.slice(0, ROADMAP_DONE_MAX), doneCut };

	/** One repository's done read: `{ state, items }`, its row's `done` state and its done items. Never throws. */
	async function readDone(m) {
		let reader = null;
		try {
			reader = doneReaderFor(m.kind);
		} catch {
			reader = null;
		}
		if (typeof reader !== "function") return { state: { done: "no-reader" }, items: [] };
		let got;
		try {
			got = await reader(m.repo, { since, limit: ROADMAP_DONE_MAX, context: doneContext });
		} catch {
			// A read that failed is not a bound: the repository's row says `unread`, and the page says so in its own words.
			return { state: { done: "unread" }, items: [] };
		}
		// The most recently closed first, whatever order the reader's lists came in (issues before pull requests on most
		// forges), so the bound keeps the newest and not the first list's.
		const fresh = [];
		const listed = new Set();
		for (const raw of Array.isArray(got?.items) ? got.items : []) {
			const item = doneItemOf(m.kind, m.repo, raw);
			if (item === null || item.closedAt < since || listed.has(item.ref)) continue;
			listed.add(item.ref);
			fresh.push(item);
		}
		fresh.sort((a, b) => b.closedAt - a.closedAt);
		const cutHere = got?.cut === true || fresh.length > ROADMAP_DONE_MAX;
		return { state: { done: "read", ...(cutHere && { doneCut: true }) }, items: fresh.slice(0, ROADMAP_DONE_MAX) };
	}
}
