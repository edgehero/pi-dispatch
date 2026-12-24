/**
 * A project's views from its repository (issue #1328, `INT-PROJECT-VIEW` "From a repository"): `.pi/views/<id>.json` of the
 * default branch of the one repository a person chose, read by a worker that holds that forge's credential and kept in Valkey
 * with the commit they were read at. A merged file counts as adopted: whoever may merge there may say how the project is shown.
 *
 * THE READ is the Skills page's (`readRepositoryHead`), with every bound of it: no checkout, no code, the files' bytes asked for
 * by object id, a limit on each file, on the memory and on the time. Only a plain file (mode 100644) named `<id>.json` straight in the
 * folder is a view; a link, a folder, another name, one past 8 KiB or one that is not UTF-8 is named with why and never drawn.
 * Each is judged by the one validator, under the file's own name.
 *
 * A READ THAT FAILED KEEPS THE LAST ONE and says when it was tried and why it failed; with none kept the files are not known,
 * which is never "none". The files are read again every few minutes, by one machine at a time, and an unchanged commit costs one
 * question to the forge. No model, no job, no money.
 *
 * WHERE AN ID IS TAKEN, the view a person adopted stands and the file's is named as covered by it (`projectViewsInForce`), so nobody
 * who may only merge changes what a person made; and no file ever becomes the view a project opens with by itself.
 */
import { PROJECT_VIEWS_MAX, PROJECT_VIEW_MAX_BYTES, isProjectViewId, judgeProjectView } from "./project-view.mjs";
import { PROJECT_VIEWS_PROJECTS_KEY, projectViewDigest, projectViewKeys, projectViewsOf } from "./project-view-store.mjs";
import { commitFacts, oidOf, readRepositoryHead, REPOSITORY_SKILLS_LIMITS } from "./repository-skills.mjs";

export const PROJECT_VIEW_FILES_PREFIX = ".pi/views/";
/** How often a worker looks, how long one machine's read keeps the others off, and how long a gone project's views are kept. */
export const PROJECT_VIEW_FILES_TICK_MS = 60_000;
export const PROJECT_VIEW_FILES_EVERY_MS = 5 * 60_000;
export const PROJECT_VIEWS_GONE_MS = 7 * 86_400_000;
const FILES_A_TICK = 4;
/** Why a file under the folder is no view, for the words the console gives each. */
export const PROJECT_VIEW_FILE_WHYS = Object.freeze(["name", "not-a-file", "too-large", "not-utf8", "invalid"]);

const nameShown = (name) => (/^[A-Za-z0-9._-]{1,64}$/.test(name) ? name : null);

/** One record of the folder as a view, `{ id, spec, digest }`, or what is wrong with it, `{ file, why, field?, rule? }`. */
async function fileOf(record, { run, gitDir }) {
	const name = record.slice(record.indexOf("\t") + 1 + PROJECT_VIEW_FILES_PREFIX.length);
	const file = nameShown(name);
	const id = name.endsWith(".json") ? name.slice(0, -5) : null;
	if (!isProjectViewId(id)) return { file, why: "name" };
	if (!record.startsWith("100644 blob ")) return { file, why: "not-a-file" };
	let bytes;
	try {
		bytes = await run(gitDir, ["cat-file", "blob", oidOf(record)], { raw: true, maxBuffer: PROJECT_VIEW_MAX_BYTES });
	} catch (error) {
		if (error?.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER") return { file, why: "too-large" };
		throw error;
	}
	let text;
	try { text = new TextDecoder("utf-8", { fatal: true }).decode(bytes); } catch { return { file, why: "not-utf8" }; }
	const judged = judgeProjectView(text, { id });
	return judged.ok ? { id, spec: judged.view, digest: projectViewDigest(judged.view) } : { file, why: judged.reason === "view-oversize" ? "too-large" : "invalid", field: judged.field, rule: judged.rule };
}

/** Read one repository's view files: `readRepositoryHead`'s answers, or `{ state: "read", commit, branch?, author?, committedAt?, views, refused, more }`. */
export function readRepositoryViews({ limits = REPOSITORY_SKILLS_LIMITS, ...given }) {
	return readRepositoryHead({ ...given, limits: { ...limits, entries: 256 }, paths: [PROJECT_VIEW_FILES_PREFIX], past: (at) => ({ state: "over", ...at }), take: async ({ run, gitDir, at, listed }) => {
		const inFolder = listed.filter((record) => { const path = record.slice(record.indexOf("\t") + 1); return path.startsWith(PROJECT_VIEW_FILES_PREFIX) && !path.slice(PROJECT_VIEW_FILES_PREFIX.length).includes("/"); });
		const looked = inFolder.slice(0, PROJECT_VIEWS_MAX * 2);
		const got = [];
		for (const record of looked) got.push(await fileOf(record, { run, gitDir }));
		const views = got.filter((f) => f.id !== undefined);
		return { state: "read", ...at, ...(await commitFacts(run, gitDir, at.commit)), views: views.slice(0, PROJECT_VIEWS_MAX), refused: got.filter((f) => f.why !== undefined), more: inFolder.length - looked.length + Math.max(0, views.length - PROJECT_VIEWS_MAX) };
	} });
}

/** The last read as a page takes it: each spec judged again, `{ state, commit, branch, at, views, refused, more, lastTry }`, or null for none. */
export function projectViewFilesOf(doc, repository) {
	if (doc === null || doc === undefined) return null;
	if (doc.corrupt || doc.newer || typeof doc.state !== "string") return { state: "unread", why: "failed", views: [], refused: [], more: 0 };
	// Of another repository than the one chosen now: nothing is known of this one yet.
	if (doc.repository !== repository) return null;
	const views = (Array.isArray(doc.views) ? doc.views : []).slice(0, PROJECT_VIEWS_MAX).flatMap((v) => { const judged = judgeProjectView(v?.spec, { id: v?.id }); return judged.ok ? [{ id: judged.view.id, spec: judged.view, digest: projectViewDigest(judged.view) }] : []; });
	const word = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
	const refused = (Array.isArray(doc.refused) ? doc.refused : []).slice(0, PROJECT_VIEWS_MAX * 2).filter((r) => PROJECT_VIEW_FILE_WHYS.includes(r?.why)).map((r) => ({ file: typeof r.file === "string" ? nameShown(r.file) : null, why: r.why, ...(typeof r.field === "string" && typeof r.rule === "string" ? { field: r.field, rule: r.rule } : {}) }));
	return {
		state: ["read", "over", "empty", "unread"].includes(doc.state) ? doc.state : "unread",
		commit: word(doc.commit, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/), branch: word(doc.branch, /^[A-Za-z0-9][A-Za-z0-9._/+@-]{0,99}$/), author: typeof doc.author === "string" ? doc.author.slice(0, 64) : null, committedAt: typeof doc.committedAt === "string" ? doc.committedAt : null,
		at: typeof doc.at === "string" ? doc.at : null, views, refused, more: Number.isSafeInteger(doc.more) && doc.more > 0 ? doc.more : 0,
		why: word(doc.why, /^[a-z-]{1,32}$/), lastTry: doc.lastTry && typeof doc.lastTry.at === "string" ? { at: doc.lastTry.at, why: word(doc.lastTry.why, /^[a-z-]{1,32}$/) } : null,
	};
}

/**
 * The views a project has, adopted and from its repository, in one list, and which of them it opens with: `{ views, covered,
 * default, missingDefault }`. `adopted` is `projectViewsOf`'s, `files` `projectViewFilesOf`'s. The rule where both have an id: the
 * adopted one stands, and the file's is in `covered`. A chosen default that is no longer there leaves the built-in board, said by id.
 */
export function projectViewsInForce(adopted, files) {
	const own = adopted.views;
	const taken = new Set(own.map((v) => v.id));
	const from = (files?.views ?? []).map((v) => ({ ...v, by: { kind: "repository", name: files.commit?.slice(0, 7) ?? undefined }, at: files.committedAt ?? files.at, commit: files.commit, repository: adopted.repository?.repository ?? null }));
	const views = [...own, ...from.filter((v) => !taken.has(v.id))];
	const chosen = adopted.default !== null ? views.find((v) => v.id === adopted.default && v.spec !== null) ?? null : null;
	return { views, covered: from.filter((v) => taken.has(v.id)).map((v) => v.id), default: chosen?.id ?? null, missingDefault: adopted.default !== null && chosen === null ? adopted.default : null };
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
			read = await readRepository({ kind, repo, known: kept?.commit ?? null, signal: stopped.signal });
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
		else await store.setFiles(p, { repository: chosen, at: when, ...read });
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
