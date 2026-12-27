/**
 * A project's views from its repository (issue #1328, `INT-PROJECT-VIEW` "From a repository"): `.pi/views/<id>.json` of the
 * default branch of the one repository a person chose, read by a worker that holds that forge's credential and kept in Valkey
 * with the commit they were read at. A merged file counts as adopted: whoever may merge there may say how the project is shown.
 *
 * THE READ is the Skills page's (`readRepositoryHead`), with every bound of it: no checkout, no code, the files' bytes asked for
 * by object id, a limit on each file, on the memory and on the time. Only a plain file (mode 100644) named `<id>.json` straight in the
 * folder is a view; a link, a folder, another name, one past 8 KiB or one that is not UTF-8 is named with why and never drawn.
 * Each is judged by the one validator, under the file's own name. A custom view (issue #1329) names the page beside it, `<id>.html`, of at most
 * 256 KiB, which is kept with it by its hash; one whose page is missing, too large, no text or no HTML page is no view, and says which.
 *
 * A READ THAT FAILED KEEPS THE LAST ONE and says when it was tried and why it failed; with none kept the files are not known,
 * which is never "none". The files are read again every few minutes, by one machine at a time, and an unchanged commit costs one
 * question to the forge. No model, no job, no money.
 *
 * WHERE AN ID IS TAKEN, the view a person adopted stands and the file's is named as covered by it (`projectViewsInForce`, project-view-read.mjs), so nobody
 * who may only merge changes what a person made; and no file ever becomes the view a project opens with by itself.
 */
import { htmlDocument } from "./artifacts-record.mjs";
import { PROJECT_VIEWS_MAX, PROJECT_VIEW_MAX_BYTES, PROJECT_VIEW_PAGE_MAX_BYTES, isProjectViewId, judgeProjectView } from "./project-view.mjs";
import { projectViewFileNameShown as nameShown } from "./project-view-read.mjs";
import { PROJECT_VIEWS_PROJECTS_KEY, projectViewDigest, projectViewKeys, projectViewPageSha, projectViewsOf } from "./project-view-store.mjs";
import { commitFacts, oidOf, readRepositoryHead, REPOSITORY_SKILLS_LIMITS } from "./repository-skills.mjs";

export const PROJECT_VIEW_FILES_PREFIX = ".pi/views/";
/** How often a worker looks, how long one machine's read keeps the others off, and how long a gone project's views are kept. */
export const PROJECT_VIEW_FILES_TICK_MS = 60_000;
export const PROJECT_VIEW_FILES_EVERY_MS = 5 * 60_000;
export const PROJECT_VIEWS_GONE_MS = 7 * 86_400_000;
const FILES_A_TICK = 4;
/** What this release takes from the folder, raised when it takes more (2: custom views and their pages): what an earlier one read is read again, also at the same commit. */
const READS = 2;

/** One record's text, or why it cannot be read as one: `{ text }` or `{ why }`. */
async function textOf(record, max, { run, gitDir }) {
	if (!record.startsWith("100644 blob ")) return { why: "not-a-file" };
	let bytes;
	try {
		bytes = await run(gitDir, ["cat-file", "blob", oidOf(record)], { raw: true, maxBuffer: max });
	} catch (error) {
		if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { why: "too-large" };
		throw error;
	}
	try { return { text: new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes), bytes }; } catch { return { why: "not-utf8" }; }
}

/** One record of the folder as a view, `{ id, spec, digest, page? }`, or what is wrong with it, `{ file, why, field?, rule? }`. `pages` are the folder's `.html` files by name. */
async function fileOf(record, pages, { run, gitDir }) {
	const name = record.slice(record.indexOf("\t") + 1 + PROJECT_VIEW_FILES_PREFIX.length);
	const file = nameShown(name);
	const id = name.endsWith(".json") ? name.slice(0, -5) : null;
	if (!isProjectViewId(id)) return { file, why: "name" };
	const got = await textOf(record, PROJECT_VIEW_MAX_BYTES, { run, gitDir });
	if (got.why !== undefined) return { file, why: got.why };
	const judged = judgeProjectView(got.text, { id, repository: true });
	if (!judged.ok) return { file, why: judged.reason === "view-oversize" ? "too-large" : "invalid", field: judged.field, rule: judged.rule };
	const view = { id, spec: judged.view, digest: projectViewDigest(judged.view) };
	if (judged.view.page?.file === undefined) return view;
	// Issue #1329: the page beside it, whole or not at all, so what is drawn is always the merged file.
	const beside = pages.get(judged.view.page.file);
	const page = beside === undefined ? { why: "page-missing" } : await textOf(beside, PROJECT_VIEW_PAGE_MAX_BYTES, { run, gitDir });
	if (page.why !== undefined) return { file, why: page.why === "page-missing" ? page.why : `page-${page.why}` };
	if (!htmlDocument(page.bytes)) return { file, why: "page-not-html" };
	return { ...view, page: projectViewPageSha(page.text), text: page.text };
}

/** Read one repository's view files: `readRepositoryHead`'s answers, or `{ state: "read", commit, branch?, author?, committedAt?, views, pages, refused, more }`, `pages` the custom views' pages by sha256. */
export function readRepositoryViews({ limits = REPOSITORY_SKILLS_LIMITS, ...given }) {
	return readRepositoryHead({ ...given, limits: { ...limits, entries: 256 }, paths: [PROJECT_VIEW_FILES_PREFIX], past: (at) => ({ state: "over", ...at }), take: async ({ run, gitDir, at, listed }) => {
		const nameOf = (record) => record.slice(record.indexOf("\t") + 1 + PROJECT_VIEW_FILES_PREFIX.length);
		const folder = listed.filter((record) => record.slice(record.indexOf("\t") + 1).startsWith(PROJECT_VIEW_FILES_PREFIX) && !nameOf(record).includes("/"));
		const pages = new Map(folder.filter((record) => nameOf(record).endsWith(".html")).map((record) => [nameOf(record), record]));
		// A page is no view of its own: one that no view beside it names is said, as any other file is.
		const inFolder = folder.filter((record) => !pages.has(nameOf(record)) || !folder.some((other) => nameOf(other) === nameOf(record).replace(/\.html$/, ".json")));
		const looked = inFolder.slice(0, PROJECT_VIEWS_MAX * 2);
		const got = [];
		for (const record of looked) got.push(await fileOf(record, pages, { run, gitDir }));
		const views = got.filter((f) => f.id !== undefined);
		const kept = views.slice(0, PROJECT_VIEWS_MAX);
		return { state: "read", ...at, ...(await commitFacts(run, gitDir, at.commit)), views: kept.map(({ text: _text, ...v }) => v), pages: new Map(kept.filter((v) => v.page !== undefined).map((v) => [v.page, v.text])), refused: got.filter((f) => f.why !== undefined), more: inFolder.length - looked.length + Math.max(0, views.length - PROJECT_VIEWS_MAX) };
	} });
}

/**
 * The worker's timer: `tick()` reads the files of each project of this host's projects file whose repository a person chose, where
 * this host serves its forge, and takes away what is left of a project that no host's file has named for a week: long enough for an
 * Undo, and for a machine whose file names it to have been off. `projects()` is the parsed projects file, or null where this host
 * has none or it does not load: then nothing is judged gone.
 */
export function makeProjectViewFiles({ redis, store, host, projects, serves, readRepository, now = () => Date.now(), log = () => {}, everyMs = PROJECT_VIEW_FILES_EVERY_MS }) {
	const stopped = new AbortController();
	let timer = null;
	let looking = false;
	let failing = false;

	async function readFor(p, chosen) {
		const at = chosen.indexOf(":");
		const kind = chosen.slice(0, at);
		const repo = chosen.slice(at + 1);
		if (!serves(kind)) return false;
		const claim = projectViewKeys(p).reading;
		const got = await redis.set(claim, `${host}:${chosen}`, "PX", everyMs, "NX");
		if (got === null || got === undefined) return false;
		const before = await store.files(p);
		const kept = before !== null && !before.corrupt && !before.newer && before.repository === chosen && ["read", "over", "empty"].includes(before.state) ? before : null;
		let read;
		try {
			read = await readRepository({ kind, repo, known: kept?.reads === READS ? kept.commit ?? null : null, signal: stopped.signal });
		} catch (error) {
			read = { state: "unread", why: [401, 403].includes(error?.status) ? "refused" : error?.status === 404 ? "not-found" : error?.piDispatchConfig === true ? "no-credential" : "no-answer" };
		}
		if (stopped.signal.aborted) return true;
		// The choice may have changed while this was read, which took the claim away with the old files: what it brought is nobody's.
		if (await redis.get(claim) !== `${host}:${chosen}`) return true;
		const when = new Date(now()).toISOString();
		const { v: _v, lastTry: _t, ...last } = kept ?? {};
		if (read.state === "same" && kept !== null) await store.setFiles(p, { ...last, at: when });
		else if (read.state === "unread" && kept !== null) await store.setFiles(p, { ...last, lastTry: { at: when, why: read.why } });
		else {
			const { pages = new Map(), ...said } = read;
			await store.setFiles(p, { repository: chosen, reads: READS, at: when, ...said }, pages);
		}
		log("project_view_files_read", { project: p, kind, state: read.state, ...(read.why ? { why: read.why } : {}) });
		return true;
	}

	/** A project no projects file has named for `PROJECT_VIEWS_GONE_MS`: an Undo of its delete, or another host's file, keeps its views. */
	async function sweep(named) {
		for (const [p, since] of Object.entries((await redis.hgetall(PROJECT_VIEWS_PROJECTS_KEY)) ?? {})) {
			if (named.has(p)) {
				if (since !== "") await redis.hset(PROJECT_VIEWS_PROJECTS_KEY, p, "");
			} else if (since === "" || !Number.isFinite(Number(since))) await redis.hset(PROJECT_VIEWS_PROJECTS_KEY, p, String(now()));
			else if (now() - Number(since) >= PROJECT_VIEWS_GONE_MS) await store.forget(p);
		}
	}

	const files = {
		start() {
			if (timer === null) {
				timer = setInterval(() => void files.tick(), PROJECT_VIEW_FILES_TICK_MS);
				timer.unref?.();
			}
			return files;
		},
		close() {
			clearInterval(timer);
			stopped.abort();
		},
		async tick() {
			if (looking || stopped.signal.aborted) return;
			looking = true;
			try {
				const listed = projects();
				if (!Array.isArray(listed)) return;
				await sweep(new Set(listed.map((project) => project.id)));
				const texts = listed.length === 0 ? [] : await redis.mget(...listed.map((project) => projectViewKeys(project.id).views));
				let read = 0;
				for (const [i, project] of listed.entries()) {
					if (read >= FILES_A_TICK || stopped.signal.aborted) break;
					const chosen = projectViewsOf(texts[i]).repository?.repository ?? null;
					// One of the project's own repositories, whatever the store says: a member that left is read no more.
					if (chosen === null || !(project.members ?? []).includes(chosen)) continue;
					if (await readFor(project.id, chosen)) read++;
				}
				failing = false;
			} catch (error) {
				if (!failing && !stopped.signal.aborted) log("project_view_files_failed", { code: typeof error?.code === "string" ? error.code : "error" });
				failing = true;
			} finally {
				looking = false;
			}
		},
	};
	return files;
}
