/**
 * Where a project's own views live (issue #1328, `INT-PROJECT-VIEW`). A view is judged by project-view.mjs before it comes here;
 * this module keeps it, says who made it and when, and never lets a proposal become a view without a person.
 *
 * Keys, per project id `<p>` (which holds no colon, so no project's key is another's):
 *   - `project-views:<p>`            what was adopted, JSON `{ v, views, default, repository }`: at most `PROJECT_VIEWS_MAX` views
 *                                    by id, which of them the project opens with (null: the built-in board), and the repository
 *                                    a person chose whose `.pi/views/` files are read (null: none);
 *   - `project-views:<p>:proposals`  what an agent, the fleet chat, a job or an always-on automation asked for, JSON `{ v, list }`,
 *                                    at most `PROJECT_VIEW_PROPOSALS_MAX`, each `PROJECT_VIEW_PROPOSAL_MS` long. A KEY OF ITS OWN:
 *                                    nothing that proposes ever writes the key that holds what was adopted;
 *   - `project-views:<p>:files`      the last read of that repository's files, written by the worker (project-view-files.mjs);
 *   - `project-views:<p>:pages`      the pages people adopted for custom views (issue #1329), a hash of sha256 to the page's own text: a run's
 *                                    file goes with its run, and a view must show what a person looked at. At most one a view, each
 *                                    `PROJECT_VIEW_PAGE_MAX_BYTES`; written and cleaned up under the lock alone;
 *   - `project-views:<p>:file-pages` the same of the repository's own pages, written by the worker beside `:files` and by nobody else;
 *   - `project-views:<p>:opens`      how often each custom view was opened by a person, a hash of its id to a count: a number, no names;
 *   - `project-views-lock:<p>`       one change at a time, 10 seconds, released only by who took it;
 *   - `project-views-reading:<p>`    which machine reads the repository's files in these minutes;
 *   - `project-views-projects`       a hash of every project with one of the keys above, to since when no projects file names it
 *                                    (empty while one does): what the worker cleans up by, a week after a project went.
 * And the audit file, `PI_LOGS_DIR/project-views/YYYY-MM.jsonl`, written BEFORE the store changes: a change whose row cannot be
 * appended is not made. A row holds ids, digests, who and when, and none of a view's title or labels.
 *
 * WHAT COULD NOT BE READ IS SAID. A value that does not decode is `{ corrupt: true }` and one of a newer release `{ newer: true }`:
 * neither is ever taken for "no view", and no change is made over either. One view or proposal among others that this release cannot
 * read is an entry without a spec, which a person may delete or dismiss, and one that has no name here is counted (`more`); a change beside them
 * writes them back as they were.
 *
 * EVERY CHANGE IS BOUND TO WHAT ITS WRITER SAW: `expect`, the digest of the view it replaces, removes or adopts (null: there is
 * none), so a preview that was confirmed after somebody else's change is refused (`stale`) and never overwrites it.
 */
import { createHash, randomUUID } from "node:crypto";
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { FORGE_KINDS } from "./forges.mjs";
import { PROJECT_VIEWS_MAX, PAGE_SHA_RE, PROJECT_VIEW_DEFAULT_ID, PROJECT_VIEW_PAGE_MAX_BYTES, PROJECT_VIEW_PROPOSALS_MAX, PROJECT_VIEW_PROPOSAL_MS, isProjectViewId, judgeProjectView } from "./project-view.mjs";

export const PROJECT_VIEWS_VERSION = 1;
export const PROJECT_VIEWS_LOCK_MS = 10_000;
/**
 * How long a proposal waits for its turn, at least: past the lock's own life, so not even a writer that died with it makes a paid run's proposal lost.
 * It asks often at first, since a change takes a few milliseconds, and then twice a second.
 */
export const PROJECT_VIEW_PROPOSE_WAIT_MS = 12_000;
/** Who may have made a view: a person, the fleet chat, an agent's token, a job's run, an always-on automation, a repository's file. */
export const PROJECT_VIEW_AUTHORS = Object.freeze(["person", "chat", "agent", "job", "resident", "repository"]);
/** Who proposes and never adopts: everybody but a person. */
export const PROJECT_VIEW_PROPOSERS = Object.freeze(["chat", "agent", "job", "resident"]);

export const projectViewKeys = (p) => ({ views: `project-views:${p}`, proposals: `project-views:${p}:proposals`, files: `project-views:${p}:files`, pages: `project-views:${p}:pages`, filePages: `project-views:${p}:file-pages`, opens: `project-views:${p}:opens`, lock: `project-views-lock:${p}`, reading: `project-views-reading:${p}` });
/** The projects that have something here, and since when each is gone. */
export const PROJECT_VIEWS_PROJECTS_KEY = "project-views-projects";

/** KEYS: the value, the lock. ARGV: the value read, the new one ("" to remove it), the lock's token, its life in ms ("0": for good). */
export const PROJECT_VIEWS_CAS = `
if redis.call('GET', KEYS[2]) ~= ARGV[3] then return 0 end
if (redis.call('GET', KEYS[1]) or '') ~= ARGV[1] then return 0 end
if ARGV[2] == '' then redis.call('DEL', KEYS[1])
elseif ARGV[4] == '0' then redis.call('SET', KEYS[1], ARGV[2])
else redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[4]) end
return 1`;
export const PROJECT_VIEWS_RELEASE = `if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) end return 0`;

/** The audit file writer: `append` throws on a failure, so an unrecorded change is never made. */
export function makeProjectViewAudit({ logsDir, fs = nodeFs }) {
	const dir = join(logsDir, "project-views");
	return {
		dir,
		append(row) {
			fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
			fs.appendFileSync(join(dir, `${String(row.at).slice(0, 7)}.jsonl`), `${JSON.stringify(row)}\n`, { flag: "a", mode: 0o600 });
		},
	};
}

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
/** A spec's digest, 16 hex: what a preview shows, a change expects and an audit row names. */
export const projectViewDigest = (spec) => createHash("sha256").update(JSON.stringify(spec)).digest("hex").slice(0, 16);

/** A page's own text by the hash a view names it by: 64 hex. */
export const projectViewPageSha = (text) => createHash("sha256").update(text).digest("hex");
/** Whether a view draws a file that one run kept, which goes with its run: what a view may only show as a copy a person adopted. */
export const isRunPage = (spec) => typeof spec?.page?.run === "string";
/** The copy a view's page is kept under, or null for none: a resident's page is read where its machine keeps it. */
const pageShaOf = (spec) => (isRunPage(spec) && PAGE_SHA_RE.test(spec.page.sha256 ?? "") ? spec.page.sha256 : null);
/** `page`, the text a person was shown, is the copy this view names: whole, in size and by its own hash. */
const isPageOf = (spec, page) => typeof page === "string" && Buffer.byteLength(page) <= PROJECT_VIEW_PAGE_MAX_BYTES && projectViewPageSha(page) === pageShaOf(spec);

const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} ._:@/+#-]{0,199}$/u;
/**
 * An author as it is kept: a closed kind, a name of plain characters or none, and for a job which automation started it (`automation`,
 * `proposingAutomation`'s 16 hex), since its name is its run's and each run has another.
 */
export function projectViewAuthor(by) {
	const kind = PROJECT_VIEW_AUTHORS.includes(by?.kind) ? by.kind : null;
	if (kind === null) throw Object.assign(new Error("no such author"), { code: "invalid" });
	return { kind, ...(typeof by.name === "string" && NAME_RE.test(by.name) ? { name: by.name } : {}), ...(kind === "job" && /^[0-9a-f]{16}$/.test(by.automation ?? "") ? { automation: by.automation } : {}) };
}
/** Whether two asks are the same author's: a job's by the automation that started it, and one of no known automation is nobody else's. */
const sameAuthor = (a, b) => a?.kind === b.kind && (b.kind === "job" ? b.automation !== undefined && a.automation === b.automation : a.name === b.name);
const authorOf = (by) => { try { return projectViewAuthor(by); } catch { return null; } };
const at = (v) => (typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : null);

/** A stored entry, its spec judged again: what another release or a hand kept that this one would refuse is `broken`, never drawn. `id` null is one of no name here. */
function entryOf(id, raw) {
	const judged = id === null ? { ok: false, field: "id", rule: "is no view's name in this release" } : judgeProjectView(raw?.spec, { id });
	const base = { id, by: authorOf(raw?.by), at: at(raw?.at), ...(raw?.adoptedBy ? { adoptedBy: authorOf(raw.adoptedBy) } : {}) };
	return judged.ok ? { ...base, spec: judged.view, digest: projectViewDigest(judged.view) } : { ...base, spec: null, digest: projectViewDigest(raw?.spec ?? null), broken: { field: judged.field, rule: judged.rule } };
}

function decode(text) {
	if (typeof text !== "string" || text === "") return { value: null };
	let value;
	try { value = JSON.parse(text); } catch { return { corrupt: true }; }
	if (!plain(value)) return { corrupt: true };
	if (Number.isSafeInteger(value.v) && value.v > PROJECT_VIEWS_VERSION) return { newer: true };
	return value.v === PROJECT_VIEWS_VERSION ? { value } : { corrupt: true };
}

/** A repository on a forge, `<forge>:<path>`: a folder gives a project no views, and its path is a machine's own. */
const onForge = (r) => typeof r === "string" && r.length <= 220 && FORGE_KINDS.includes(r.slice(0, Math.max(0, r.indexOf(":"))));

/** `{ views, default, repository, more? }` from the stored text, or `{ corrupt }` or `{ newer }`. Its views in the order they were made; `more` how many this release cannot name. */
export function projectViewsOf(text) {
	const got = decode(text);
	if (got.value === undefined) return got;
	if (got.value === null) return { views: [], default: null, repository: null };
	if (!plain(got.value.views)) return { corrupt: true };
	const ids = Object.keys(got.value.views);
	const views = ids.filter(isProjectViewId).slice(0, PROJECT_VIEWS_MAX).map((id) => entryOf(id, got.value.views[id]));
	const r = got.value.repository;
	const repository = plain(r) && onForge(r.repository) ? { repository: r.repository, by: authorOf(r.by), at: at(r.at) } : null;
	return { views, default: isProjectViewId(got.value.default) ? got.value.default : null, repository, ...(ids.length > views.length ? { more: ids.length - views.length } : {}) };
}

/** Every proposal kept at `now` with its row as it is stored: `[{ raw, entry }]`, `entry` null for one with no key to call it by. One whose time cannot be read stays until a person takes it off. */
function proposalRows(value, now) {
	return (value?.list ?? []).filter((r) => !(now - Date.parse(r?.at) >= PROJECT_VIEW_PROPOSAL_MS)).map((raw) => {
		if (!plain(raw) || !/^[0-9a-f]{16}$/.test(raw.key ?? "")) return { raw, entry: null };
		const made = Date.parse(raw.at);
		return { raw, entry: { key: raw.key, ...entryOf(isProjectViewId(raw.spec?.id) ? raw.spec.id : null, raw), until: Number.isFinite(made) ? new Date(made + PROJECT_VIEW_PROPOSAL_MS).toISOString() : null } };
	});
}

/** The proposals still standing at `now`, the newest first, `{ list, more? }`, or `{ corrupt }` or `{ newer }`. */
export function projectViewProposalsOf(text, now) {
	const got = decode(text);
	if (got.value === undefined) return got;
	if (got.value !== null && !Array.isArray(got.value.list)) return { corrupt: true };
	const rows = proposalRows(got.value, now);
	const list = rows.map((r) => r.entry).filter((e) => e !== null).sort((x, y) => (Date.parse(y.at) || 0) - (Date.parse(x.at) || 0)).slice(0, PROJECT_VIEW_PROPOSALS_MAX);
	return { list, ...(rows.length > list.length ? { more: rows.length - list.length } : {}) };
}

const NO_COPY = Object.freeze({ outcome: "invalid", field: "page", rule: "is a run's file, which is kept as a copy when a person adopts it, and no such copy came with it" });
const stored = (e) => ({ spec: e.spec, by: e.by, at: e.at, ...(e.adoptedBy ? { adoptedBy: e.adoptedBy } : {}) });

/**
 * The store over one Valkey client (`get`, `mget`, `set`, `del`, `eval`, `hset`, `hget`, `hkeys`, `hgetall`, `hincrby`, `hdel`). A read answers what it read or says why not, and
 * throws only on infrastructure; a change answers `{ outcome }`: `applied`, `unchanged`, `stale`, `busy`, `full`, `taken`,
 * `missing`, `corrupt` or `newer`.
 */
export function makeProjectViewStore({ redis, audit, host = "worker", token = randomUUID, now = () => Date.now(), log = () => {}, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), random = Math.random }) {
	const keys = projectViewKeys;
	/** A change asked again while another one is being written, for `PROJECT_VIEW_PROPOSE_WAIT_MS` and no longer: then its `busy` or `stale` is the answer. */
	async function inTurn(ask) {
		let waited = 0;
		for (let n = 0; ; n++) {
			const got = await ask();
			if (!["busy", "stale"].includes(got.outcome) || waited >= PROJECT_VIEW_PROPOSE_WAIT_MS) return got;
			const ms = Math.round((n < 20 ? 50 : 500) * (0.5 + random()));
			await sleep(ms);
			waited += ms;
		}
	}
	/** Take away the pages and the counts no view names any more: `held` the views as just written, under the lock they were written under. */
	async function tidy(p, held) {
		try {
			const shas = new Set(held.map((spec) => pageShaOf(spec)).filter((sha) => sha !== null));
			const gone = (await redis.hkeys(keys(p).pages)).filter((sha) => !shas.has(sha));
			if (gone.length > 0) await redis.hdel(keys(p).pages, ...gone);
		} catch (error) {
			// The view stands as it was written; what is left over goes with the next change.
			log("project_view_pages_untidied", { code: typeof error?.code === "string" ? error.code : "error" });
		}
	}
	/** Change the value at `key` under the lock: `change(text)` answers `{ outcome }` to stop, or `{ next, row, px?, more? }` to write. */
	async function changeAt(p, key, change) {
		const mine = `${host}#${token()}`;
		const took = await redis.set(keys(p).lock, mine, "PX", PROJECT_VIEWS_LOCK_MS, "NX");
		if (took === null || took === undefined) return { outcome: "busy" };
		try {
			const text = await redis.get(key);
			const got = change(text);
			if (got.outcome !== undefined) return got;
			const row = { at: new Date(now()).toISOString(), project: p, ...got.row };
			audit.append(row);
			// Before the value: a project that has one is always in the list it is cleaned up by.
			await redis.hset(PROJECT_VIEWS_PROJECTS_KEY, p, "");
			// A view's page before the view that names it, and never the other way round: a view without its page draws nothing.
			if (got.page !== undefined) await redis.hset(keys(p).pages, got.page.sha256, got.page.text);
			const won = Number(await redis.eval(PROJECT_VIEWS_CAS, 2, key, keys(p).lock, text ?? "", got.next === null ? "" : JSON.stringify(got.next), mine, String(got.px ?? 0))) === 1;
			if (won && got.tidy !== undefined) await tidy(p, got.tidy);
			if (won) return { outcome: "applied", ...got.more };
			// The row above said what was about to be made; this one says it was not.
			try { audit.append({ ...row, outcome: "apply-failed", reason: "stale" }); } catch (error) { log("project_view_audit_unwritten", { code: typeof error?.code === "string" ? error.code : "error" }); }
			return { outcome: "stale" };
		} finally {
			try { await redis.eval(PROJECT_VIEWS_RELEASE, 1, keys(p).lock, mine); } catch (error) { log("project_view_lock_release_failed", { code: typeof error?.code === "string" ? error.code : "error" }); }
		}
	}
	/** Change what was adopted: `change(state)` over the decoded state, whose `views` it answers changed. */
	const changeViews = (p, change) => changeAt(p, keys(p).views, (text) => {
		const state = projectViewsOf(text);
		if (state.corrupt || state.newer) return { outcome: state.corrupt ? "corrupt" : "newer" };
		const got = change(state);
		if (got.outcome !== undefined) return got;
		const s = { ...state, ...got.state };
		// The text's own entries for what this release calls broken or has no name for, so a change beside one never rewrites it or loses it.
		const was = decode(text).value ?? { views: {} };
		const [seen, stands] = [new Set(state.views.map((v) => v.id)), new Map(s.views.map((e) => [e.id, e]))];
		const kept = Object.entries(was.views).filter(([id]) => !seen.has(id) || stands.has(id)).map(([id, raw]) => { const e = stands.get(id); return [id, e === undefined || e.spec === null ? raw : stored(e)]; });
		const made = s.views.filter((e) => !Object.hasOwn(was.views, e.id)).map((e) => [e.id, stored(e)]);
		return { next: { v: PROJECT_VIEWS_VERSION, views: Object.fromEntries([...kept, ...made]), default: Object.hasOwn(got.state, "default") ? s.default : was.default ?? null, repository: Object.hasOwn(got.state, "repository") ? s.repository : was.repository ?? null }, row: got.row, more: got.more, ...(got.page === undefined ? {} : { page: got.page }), tidy: [...kept, ...made].map(([, e]) => e?.spec ?? null) };
	});
	const writer = (by) => { const a = projectViewAuthor(by); return { kind: a.kind, by: a.name ?? null }; };
	/** What a change writes beside a view whose page is a run's: the copy, where the caller brought one. */
	const copied = (spec, page) => (isRunPage(spec) && page !== null ? { page: { sha256: pageShaOf(spec), text: page } } : {});
	const put = (state, entry) => (state.views.some((v) => v.id === entry.id) ? state.views.map((v) => (v.id === entry.id ? entry : v)) : [...state.views, entry]);
	return {
		/** `{ views, default, repository, proposals }`, each part as its reader above gives it. */
		async read(p) {
			const [views, proposals] = await redis.mget(keys(p).views, keys(p).proposals);
			return { ...projectViewsOf(views), proposals: projectViewProposalsOf(proposals, now()) };
		},
		/** Make a view, or change one of the same id: a person's act alone. `expect` its digest as the person saw it, null for a new one. */
		async set(p, spec, { by, expect = null, page = null }) {
			const author = projectViewAuthor(by);
			if (PROJECT_VIEW_PROPOSERS.includes(author.kind) || author.kind === "repository") return { outcome: "refused" };
			const judged = judgeProjectView(spec);
			if (!judged.ok) return { outcome: "invalid", field: judged.field, rule: judged.rule };
			// The same page again needs no second copy: what is kept is that very text.
			const again = isRunPage(judged.view) && page === null && pageShaOf(judged.view) !== null && (await this.page(p, pageShaOf(judged.view))) !== null;
			if (isRunPage(judged.view) && !again && !isPageOf(judged.view, page)) return NO_COPY;
			return changeViews(p, (state) => {
				const held = state.views.find((v) => v.id === judged.view.id) ?? null;
				if ((held?.digest ?? null) !== expect) return { outcome: "stale" };
				const digest = projectViewDigest(judged.view);
				if (held?.digest === digest) return { outcome: "unchanged" };
				if (held === null && state.views.length + (state.more ?? 0) >= PROJECT_VIEWS_MAX) return { outcome: "full" };
				return { state: { views: put(state, { id: judged.view.id, spec: judged.view, by: author, at: new Date(now()).toISOString() }) }, ...copied(judged.view, page), row: { outcome: "set", view: judged.view.id, digest, from: expect, writer: writer(by) }, more: { id: judged.view.id, digest } };
			});
		},
		/** Delete a view: a person's act alone. The project opens with the built-in board again where it was the one it opened with. */
		async remove(p, id, { by, expect }) {
			if (projectViewAuthor(by).kind !== "person") return { outcome: "refused" };
			return changeViews(p, (state) => {
				const held = state.views.find((v) => v.id === id);
				if (held === undefined) return { outcome: "missing" };
				if (held.digest !== expect) return { outcome: "stale" };
				return { state: { views: state.views.filter((v) => v.id !== id), ...(state.default === id ? { default: null } : {}) }, row: { outcome: "deleted", view: id, digest: held.digest, writer: writer(by) }, more: { wasDefault: state.default === id, held } };
			}).then(async (done) => {
				// Its count goes with it, so another view of that name starts at none.
				if (done.outcome === "applied") await redis.hdel(keys(p).opens, id).catch(() => {});
				return done;
			});
		},
		/**
		 * Which view the project opens with: the built-in board's id, or one that was adopted. `files` are the ids its repository's
		 * last read holds, which count as adopted once merged; a proposal's id is in neither, so nobody opens a project with one.
		 */
		async setDefault(p, id, { by, files = [], expect }) {
			return changeViews(p, (state) => {
				const next = id === PROJECT_VIEW_DEFAULT_ID ? null : id;
				if (expect !== undefined && state.default !== expect) return { outcome: "stale" };
				if (next !== null && !state.views.some((v) => v.id === next && v.spec !== null) && !files.includes(next)) return { outcome: "missing" };
				if (state.default === next) return { outcome: "unchanged" };
				return { state: { default: next }, row: { outcome: "default", view: next ?? PROJECT_VIEW_DEFAULT_ID, from: state.default ?? PROJECT_VIEW_DEFAULT_ID, writer: writer(by) }, more: { from: state.default } };
			});
		},
		/** Whose `.pi/views/` files are read, `<forge>:<path>` of one of the project's own repositories, or null for none: a person's choice. */
		async setRepository(p, repository, { by, expect }) {
			if (projectViewAuthor(by).kind !== "person") return { outcome: "refused" };
			// A folder is no repository: nothing reads views from one, and its path is this machine's own.
			if (repository !== null && !onForge(repository)) return { outcome: "invalid", field: "repository", rule: "must be one on a forge, as github:acme/web" };
			const done = await changeViews(p, (state) => {
				const held = state.repository?.repository ?? null;
				if (expect !== undefined && held !== expect) return { outcome: "stale" };
				if (held === repository) return { outcome: "unchanged" };
				return { state: { repository: repository === null ? null : { repository, by: projectViewAuthor(by), at: new Date(now()).toISOString() } }, row: { outcome: "repository", repository, from: held, writer: writer(by) }, more: { from: held } };
			});
			// What was read of the old one is nobody's any more; the next read writes the new one's.
			if (done.outcome === "applied") await redis.del(keys(p).files, keys(p).reading, keys(p).filePages);
			return done;
		},
		/**
		 * Ask for a view: `{ outcome: "applied", key }`. The same author's proposal of the same id is replaced by its new one, so a
		 * job that runs every day asks once, and another automation's of that id stays; the same spec asked again changes nothing. It writes the proposals' key
		 * alone, and waits its turn (`inTurn`), so runs that end together all leave theirs.
		 */
		async propose(p, spec, { by }) {
			const author = projectViewAuthor(by);
			if (!PROJECT_VIEW_PROPOSERS.includes(author.kind)) return { outcome: "refused" };
			const judged = judgeProjectView(spec);
			if (!judged.ok) return { outcome: "invalid", field: judged.field, rule: judged.rule };
			const digest = projectViewDigest(judged.view);
			return inTurn(() => changeAt(p, keys(p).proposals, (text) => {
				const got = projectViewProposalsOf(text, now());
				if (got.corrupt || got.newer) return { outcome: got.corrupt ? "corrupt" : "newer" };
				const rows = proposalRows(decode(text).value, now());
				const same = rows.find((r) => r.entry?.spec && r.entry.digest === digest);
				if (same) return { outcome: "unchanged", key: same.entry.key };
				// What this release cannot read is never taken for the same ask: it stays for a person to look at.
				const rest = rows.filter(({ entry }) => !(entry?.spec && entry.id === judged.view.id && sameAuthor(entry.by, author)));
				if (rest.length >= PROJECT_VIEW_PROPOSALS_MAX) return { outcome: "full" };
				const key = createHash("sha256").update(`${digest}\0${token()}`).digest("hex").slice(0, 16);
				const next = [{ key, spec: judged.view, by: author, at: new Date(now()).toISOString() }, ...rest.map((r) => r.raw)];
				return { next: { v: PROJECT_VIEWS_VERSION, list: next }, px: PROJECT_VIEW_PROPOSAL_MS, row: { outcome: "proposed", view: judged.view.id, digest, key, writer: writer(by) }, more: { key, digest } };
			}));
		},
		/**
		 * Make a proposal the project's own: a person's act alone. `as` gives it another id; `replace` is the digest of the view it
		 * takes the place of, said by the person, and without it an id that is taken is refused (`taken`): what an agent named
		 * after a view that exists never overwrites it by being adopted. Its author is kept beside who adopted it. `page` is the text of the
		 * run's file a custom view draws, as the person saw it: it is kept, and the view names it by its hash.
		 */
		async adopt(p, key, { by, digest, as = null, replace = null, page = null }) {
			if (projectViewAuthor(by).kind !== "person") return { outcome: "refused" };
			const asked = projectViewProposalsOf(await redis.get(keys(p).proposals), now());
			if (asked.corrupt || asked.newer) return { outcome: asked.corrupt ? "corrupt" : "newer" };
			const proposal = asked.list.find((r) => r.key === key);
			if (proposal === undefined) return { outcome: "missing" };
			if (proposal.spec === null) return { outcome: "invalid", field: proposal.broken.field, rule: proposal.broken.rule };
			if (proposal.digest !== digest) return { outcome: "stale" };
			const copy = isRunPage(proposal.spec) && typeof page === "string" ? { page: { ...proposal.spec.page, sha256: projectViewPageSha(page) } } : {};
			const judged = judgeProjectView({ ...proposal.spec, ...copy, id: as ?? proposal.id });
			if (!judged.ok) return { outcome: "invalid", field: judged.field, rule: judged.rule };
			if (isRunPage(judged.view) && !isPageOf(judged.view, page)) return NO_COPY;
			const done = await changeViews(p, (state) => {
				const held = state.views.find((v) => v.id === judged.view.id) ?? null;
				if (held !== null && replace === null) return { outcome: "taken" };
				if (held !== null && held.digest !== replace) return { outcome: "stale" };
				if (held === null && replace !== null) return { outcome: "stale" };
				if (held === null && state.views.length + (state.more ?? 0) >= PROJECT_VIEWS_MAX) return { outcome: "full" };
				return { state: { views: put(state, { id: judged.view.id, spec: judged.view, by: proposal.by, adoptedBy: projectViewAuthor(by), at: new Date(now()).toISOString() }) }, ...copied(judged.view, page), row: { outcome: "adopted", view: judged.view.id, digest: projectViewDigest(judged.view), from: replace, key, author: proposal.by, writer: writer(by) }, more: { id: judged.view.id, digest: projectViewDigest(judged.view) } };
			});
			// The view stands from here; a proposal that could not be taken off the list is asked again and changes nothing.
			if (done.outcome === "applied") await this.dismiss(p, key, { by, outcome: "taken-off" }).catch(() => {});
			return done;
		},
		/** Take a proposal off the list: a person's act alone. */
		async dismiss(p, key, { by, outcome = "dismissed" }) {
			if (projectViewAuthor(by).kind !== "person") return { outcome: "refused" };
			return changeAt(p, keys(p).proposals, (text) => {
				const got = projectViewProposalsOf(text, now());
				if (got.corrupt || got.newer) return { outcome: got.corrupt ? "corrupt" : "newer" };
				const held = got.list.find((r) => r.key === key);
				if (held === undefined) return { outcome: "missing" };
				const rest = proposalRows(decode(text).value, now()).filter((r) => r.entry?.key !== key).map((r) => r.raw);
				return { next: rest.length === 0 ? null : { v: PROJECT_VIEWS_VERSION, list: rest }, px: PROJECT_VIEW_PROPOSAL_MS, row: { outcome, view: held.id, digest: held.digest, key, writer: writer(by) }, more: { id: held.id } };
			});
		},
		/** The last read of the repository's files as the worker kept it, or null. */
		async files(p) {
			const text = await redis.get(keys(p).files);
			if (text === null || text === undefined) return null;
			const got = decode(text);
			return got.value === undefined ? got : got.value;
		},
		/** `pages`, a map of sha256 to text, are the pages the files name now, written before them; the ones they no longer name go after. Without `pages` they stay. */
		async setFiles(p, files, pages = null) {
			if (pages !== null) for (const [sha, text] of pages) await redis.hset(keys(p).filePages, sha, text);
			await redis.set(keys(p).files, JSON.stringify({ v: PROJECT_VIEWS_VERSION, ...files }));
			if (pages === null) return;
			const gone = (await redis.hkeys(keys(p).filePages)).filter((sha) => !pages.has(sha));
			if (gone.length > 0) await redis.hdel(keys(p).filePages, ...gone);
		},
		/** A kept page's text by its hash, or null where there is none or it is not that text any more. `from` is `"files"` for a repository's. */
		async page(p, sha256, { from = "adopted" } = {}) {
			if (!PAGE_SHA_RE.test(sha256 ?? "")) return null;
			const text = await redis.hget(from === "files" ? keys(p).filePages : keys(p).pages, sha256);
			return typeof text === "string" && projectViewPageSha(text) === sha256 ? text : null;
		},
		/** A person opened this custom view: one more. */
		async opened(p, id) {
			if (isProjectViewId(id)) await redis.hincrby(keys(p).opens, id, 1);
		},
		/** How often each custom view was opened, `{ id: n }`, of the ids asked for. */
		async opens(p, ids) {
			const all = (await redis.hgetall(keys(p).opens)) ?? {};
			return Object.fromEntries(ids.map((id) => [id, Number(all[id])]).filter(([, n]) => Number.isSafeInteger(n) && n > 0));
		},
		/** Everything of a project that is gone, its audit row first: the worker's own act, a week after no projects file names it. */
		async forget(p) {
			audit.append({ at: new Date(now()).toISOString(), project: p, outcome: "forgotten", writer: { kind: "worker", by: host } });
			await redis.del(keys(p).views, keys(p).proposals, keys(p).files, keys(p).reading, keys(p).pages, keys(p).filePages, keys(p).opens);
			await redis.hdel(PROJECT_VIEWS_PROJECTS_KEY, p);
		},
	};
}
