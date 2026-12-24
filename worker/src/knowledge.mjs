/**
 * What a project knows (issue #1317, `DES-PROJECT-KNOWLEDGE`): the rules of a standing answer's sources, of who adopted it and
 * when, and of when it is stale. Pure, and imported by the answerer's validator, so it imports none of it.
 *
 * STALE IS JUDGED, NEVER STORED. A host's daily look at a source file (`knowledge-looks.mjs`) keeps the blob id the file has at
 * the default branch's tip, or at the folder's HEAD, and `freshnessOf` compares it with the id the answer recorded. So nothing
 * has to be cleared when a person re-confirms an answer, two answers that rest on one file cost one read, and a file that goes
 * back to what it was makes its answers fresh again by itself.
 *
 * WHAT COULD NOT BE READ says nothing: an answer keeps the last state that was read, and `unreadSince` says how long ago that is.
 */
import { createHash } from "node:crypto";
import { isAbsolute, resolve } from "node:path";
import { FORGE_KINDS } from "./forges.mjs";

/** The bounds of an answer's sources, its review age, and the file a job is given. */
export const KNOWLEDGE_LIMITS = Object.freeze({ sources: 4, pathBytes: 512, folderBytes: 1024, reviewMin: 7, reviewMax: 730 });

/** Days between two looks at a file, and how long after its last good look one is called unread. */
export const DAY_MS = 24 * 60 * 60_000;
export const LOOK_EVERY_MS = DAY_MS;
export const UNREAD_AFTER_MS = 2 * DAY_MS;
/** How far behind the newest look of a folder another host's may be and still count: a host that left does not hold an answer back for ever. */
export const HOST_LOOK_COUNTS_MS = 3 * DAY_MS;

const BLOB_RE = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const REPO_RE = new RegExp(`^(?:${FORGE_KINDS.join("|")}):[A-Za-z0-9_.-]+\\/[A-Za-z0-9_./-]+$`);
/** The console session's name (`TOKEN_NAME_RE`), and the run, draft or place an adoption came from. */
const PERSON_RE = /^[a-z0-9][a-z0-9._-]{0,31}$/;
const FROM_RE = /^[A-Za-z0-9._:-]{1,200}$/;
/** What changes how a line reads, or ends it: the controls, the line separators and the bidi marks (`answerer.mjs`' set, with every line break). */
const UNPLAIN_RE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/u;

const object = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const only = (v, keys) => object(v) && Object.keys(v).every((k) => keys.includes(k));
const instant = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;

export const isBlobId = (v) => typeof v === "string" && BLOB_RE.test(v);

/** A file's path inside its repository or folder, as git names it: relative, whole, and never one of git's own. */
export function isSourcePath(path) {
	if (typeof path !== "string" || path === "" || Buffer.byteLength(path) > KNOWLEDGE_LIMITS.pathBytes || path.includes("\\") || UNPLAIN_RE.test(path) || !path.isWellFormed()) return false;
	return path.split("/").every((part) => part !== "" && part !== "." && part !== ".." && part.toLowerCase() !== ".git");
}

/** A folder as a project names one: absolute, resolved, on one line. */
export const isKnowledgeFolder = (folder) => typeof folder === "string" && isAbsolute(folder) && resolve(folder) === folder && Buffer.byteLength(folder) <= KNOWLEDGE_LIMITS.folderBytes && !UNPLAIN_RE.test(folder);
export const isKnowledgeRepo = (repo) => typeof repo === "string" && repo.length <= 300 && REPO_RE.test(repo);

/** The project member a source, or an answer, belongs to: `github:acme/web`, or a folder. */
export const memberOf = (holder) => holder?.repo ?? holder?.folder ?? null;
/** A member as two spellings of one repository compare: every forge here reads a repository's path without case. A folder is as it is. */
export const memberKey = (member) => (typeof member !== "string" ? null : isAbsolute(member) ? member : member.toLowerCase());
/** Whether `member` is one of a project's own. */
export const ownsMember = (project, member) => Array.isArray(project?.members) && member !== null && project.members.some((own) => memberKey(own) === memberKey(member));

/** Where a source's looks are kept: a digest, so no path or repository name stands in Valkey under it. */
export const sourceKey = ({ repo, folder, path }) => createHash("sha256").update(JSON.stringify([memberKey(repo ?? folder), path])).digest("hex").slice(0, 32);

/** One source without its recorded id, as a person types it: a repository or a folder, and a path. */
export const isSourceRef = (s) => only(s, ["repo", "folder", "path", "sha"]) && (s.repo === undefined) !== (s.folder === undefined) && (s.repo === undefined ? isKnowledgeFolder(s.folder) : isKnowledgeRepo(s.repo)) && isSourcePath(s.path);

/** Why a standing answer's own fields of this issue do not hold, in words for the file's author, or null. */
export function knowledgeFieldsProblem(answer) {
	if ((answer.repo === undefined) === (answer.folder === undefined)) return "standingAnswers needs a repo or a folder, one of the two";
	if (answer.folder !== undefined && !isKnowledgeFolder(answer.folder)) return "standingAnswers folder must be an absolute folder, written whole";
	if (answer.sources !== undefined) {
		const s = answer.sources;
		if (!Array.isArray(s) || s.length === 0 || s.length > KNOWLEDGE_LIMITS.sources || !s.every((one) => isSourceRef(one) && isBlobId(one.sha)) || new Set(s.map(sourceKey)).size !== s.length) return `standingAnswers sources must be 1 to ${KNOWLEDGE_LIMITS.sources} different files, each { repo or folder, path, sha } with the file's git blob id`;
	}
	if (answer.adopted !== undefined && !(only(answer.adopted, ["at", "by", "from"]) && instant(answer.adopted.at) && PERSON_RE.test(answer.adopted.by ?? "") && (answer.adopted.from === undefined || FROM_RE.test(answer.adopted.from)))) return "standingAnswers adopted is written by the console: { at, by, from }";
	if (answer.reviewAfterDays !== undefined) {
		if (!Number.isInteger(answer.reviewAfterDays) || answer.reviewAfterDays < KNOWLEDGE_LIMITS.reviewMin || answer.reviewAfterDays > KNOWLEDGE_LIMITS.reviewMax) return `standingAnswers reviewAfterDays must be a whole number of days from ${KNOWLEDGE_LIMITS.reviewMin} to ${KNOWLEDGE_LIMITS.reviewMax}`;
		// With no day to count from it would never pass, on an answer that reads as though it is looked at again.
		if (adoptedMs(answer) === null) return "standingAnswers reviewAfterDays needs a day to count from: add the answer in the console, or write its adoptedAt";
	}
	return null;
}

/** The fields an older build knows nothing of, any of which needs the file's version (`TRIGGERS_BLOCK_VALUE_VERSIONS`). */
export const KNOWLEDGE_FIELDS = Object.freeze(["sources", "adopted", "reviewAfterDays", "folder"]);

/**
 * When an answer was last agreed to by a person, in ms, or null. `adopted.at` where it has one, else `adoptedAt`: an answer
 * adopted before issue #1317 holds that one alone, a re-confirm adds `adopted` beside it and leaves it, and the newer build reads `adopted`.
 */
export function adoptedMs(answer) {
	const at = Date.parse(answer?.adopted?.at ?? answer?.adoptedAt ?? "");
	return Number.isFinite(at) ? at : null;
}

/**
 * An answer as its rule's draft jobs are bound to it: what it says and for whom, never where it came from. Its digest is the
 * revision a draft cites, so a re-confirm (new `sources` ids, a new `adopted`) ends no draft that is under way, and a file
 * without the new fields digests as it did before them.
 */
export function answerAsCited(answer) {
	const { sources: _s, adopted: _a, reviewAfterDays: _r, ...cited } = answer;
	return cited;
}

/**
 * How one source stands: `{ state, at?, host?, since?, why? }`.
 *
 *   same       the newest look that counts has the recorded id
 *   changed    a look that counts has another id
 *   gone       a look that counts found no such file at a tip it could read
 *   unread     no look has been made since the answer was agreed to: what the answer recorded still stands
 *
 * `rows` are the looks of every host: `{ host, at, sha, triedAt, why }`, `at` null while a host never read it, `sha` null for a
 * file that is gone. Only a look made AFTER the answer was agreed to says anything about it. One of a repository is the forge's
 * own word, so the newest counts. Folders are each host's own copy: every host whose look is recent counts, and one that
 * differs is enough, since a job there would be told what that copy does not say.
 */
export function sourceState(source, rows, { adoptedAt = null, now }) {
	const read = (rows ?? []).filter((row) => Number.isSafeInteger(row.at) && row.at > (adoptedAt ?? 0)).sort((a, b) => b.at - a.at);
	const failed = (rows ?? []).filter((row) => row.why && Number.isSafeInteger(row.triedAt)).sort((a, b) => b.triedAt - a.triedAt)[0];
	const newest = read[0];
	const last = newest?.at ?? adoptedAt;
	// A failure a later good look followed is over, whichever host made it.
	const unread = failed && failed.triedAt > (last ?? 0) && (last === null || now - last > UNREAD_AFTER_MS) ? { since: last ?? failed.triedAt, why: failed.why } : {};
	if (!newest) return { state: "unread", ...unread };
	const counts = source.repo !== undefined ? [newest] : read.filter((row) => newest.at - row.at <= HOST_LOOK_COUNTS_MS);
	const off = counts.find((row) => row.sha !== source.sha);
	const said = off ?? newest;
	return { state: off ? (off.sha === null ? "gone" : "changed") : "same", at: said.at, ...(said.host && { host: said.host }), ...unread };
}

/**
 * Whether an answer may be told to anything: `{ stale, why, sources, reviewAt, unreadSince }`. `why` lists `changed`, `gone` and
 * `review`; `unreadSince` is the oldest last look of a source that cannot be read now, null when all can.
 * `looks` is a Map from `sourceKey` to that source's rows.
 */
export function freshnessOf(answer, looks, { now }) {
	const adoptedAt = adoptedMs(answer);
	const sources = (answer.sources ?? []).map((source) => ({ ...sourceState(source, looks.get(sourceKey(source)), { adoptedAt, now }), source }));
	const reviewAt = answer.reviewAfterDays === undefined || adoptedAt === null ? null : adoptedAt + answer.reviewAfterDays * DAY_MS;
	const why = ["changed", "gone"].filter((word) => sources.some((s) => s.state === word));
	if (reviewAt !== null && now >= reviewAt) why.push("review");
	const since = sources.map((s) => s.since).filter(Number.isSafeInteger);
	return { stale: why.length > 0, why, sources, reviewAt, unreadSince: since.length > 0 ? Math.min(...since) : null };
}

/** The source files a sweep reads: every answer's, once, that are of a project the answer names. One of no such project is never read: a file could otherwise ask about any folder or repository this host reaches. */
export function sourcesToRead(answers, projects) {
	const out = new Map();
	for (const answer of answers ?? []) {
		const own = (projects ?? []).filter((project) => answer.projects.includes(project.id));
		for (const { sha: _sha, ...source } of answer.sources ?? []) {
			if (own.some((project) => ownsMember(project, memberOf(source)))) out.set(sourceKey(source), source);
		}
	}
	return out;
}
