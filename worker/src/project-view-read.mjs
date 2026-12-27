/**
 * A project's views as a page takes them (issue #1328, `INT-PROJECT-VIEW`): what the worker last read of the chosen repository's files,
 * judged again, and the one list of what stands. Pure, and apart from the reader (project-view-files.mjs): that one clones through the
 * forge hosts, whose imports reach pi's model code, and the console's bundle holds none of it (`console-bundle.test.mjs`).
 */
import { PAGE_SHA_RE, PROJECT_VIEWS_MAX, isProjectViewId, judgeProjectView } from "./project-view.mjs";
import { projectViewDigest } from "./project-view-store.mjs";

/** Why a file under the folder is no view, for the words the console gives each. */
export const PROJECT_VIEW_FILE_WHYS = Object.freeze(["name", "not-a-file", "too-large", "not-utf8", "invalid", "page-missing", "page-not-a-file", "page-too-large", "page-not-utf8", "page-not-html"]);
/** A file's name as it may be repeated, or null. */
export const projectViewFileNameShown = (name) => (/^[A-Za-z0-9._-]{1,64}$/.test(name) ? name : null);

/** The last read as a page takes it: each spec judged again, `{ state, commit, branch, at, views, refused, more, lastTry }`, or null for none. */
export function projectViewFilesOf(doc, repository) {
	if (doc === null || doc === undefined) return null;
	if (doc.corrupt || doc.newer || typeof doc.state !== "string") return { state: "unread", why: "failed", views: [], refused: [], more: 0 };
	// Of another repository than the one chosen now: nothing is known of this one yet.
	if (doc.repository !== repository) return null;
	const kept = Array.isArray(doc.views) ? doc.views : [];
	const judged = kept.slice(0, PROJECT_VIEWS_MAX).map((v) => ({ v, got: isProjectViewId(v?.id) ? judgeProjectView(v?.spec, { id: v.id, repository: true }) : { ok: false, field: "id", rule: "is no view's name in this release" } }));
	const views = judged.filter((j) => j.got.ok).map(({ v, got }) => ({ id: got.view.id, spec: got.view, digest: projectViewDigest(got.view), ...(PAGE_SHA_RE.test(v.page ?? "") ? { page: v.page } : {}) }));
	// A file another release took for a view and this one does not is said beside the others that are none, never left out.
	const not = judged.filter((j) => !j.got.ok).map(({ v, got }) => ({ file: isProjectViewId(v?.id) ? `${v.id}.json` : null, why: "invalid", field: got.field, rule: got.rule }));
	const word = (v, re) => (typeof v === "string" && re.test(v) ? v : null);
	const refused = (Array.isArray(doc.refused) ? doc.refused : []).slice(0, PROJECT_VIEWS_MAX * 2).map((r) => ({ file: typeof r?.file === "string" ? projectViewFileNameShown(r.file) : null, why: PROJECT_VIEW_FILE_WHYS.includes(r?.why) ? r.why : null, ...(typeof r?.field === "string" && typeof r.rule === "string" ? { field: r.field, rule: r.rule } : {}) }));
	return {
		state: ["read", "over", "empty", "unread"].includes(doc.state) ? doc.state : "unread",
		commit: word(doc.commit, /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/), branch: word(doc.branch, /^[A-Za-z0-9][A-Za-z0-9._/+@-]{0,99}$/), author: typeof doc.author === "string" ? doc.author.slice(0, 64) : null, committedAt: typeof doc.committedAt === "string" ? doc.committedAt : null,
		at: typeof doc.at === "string" ? doc.at : null, views, refused: [...not, ...refused], more: (Number.isSafeInteger(doc.more) && doc.more > 0 ? doc.more : 0) + Math.max(0, kept.length - PROJECT_VIEWS_MAX),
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
