/**
 * pi's proposal of a project's parts (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-PARTS-DRAFTS`): what a person may ask for, how it is kept and
 * what a proposal may hold. The console and the worker read this one module; the job is parts-draft-runtime.mjs.
 *
 * IT NAMES NOTHING. A proposal fills a form that a person changes, looks at and confirms, and their confirm (`parts-add`) is a write of
 * projects.json like any other. What nobody confirmed goes after a day.
 *
 * IT IS BOUGHT ONCE (draft-store.mjs). The same project, with the same repositories and the parts it has, is the same ask, whoever presses.
 * Another is bought only by a person who saw the last one end (`again`).
 *
 * WHAT A MODEL WROTE IS HELD TO WHAT IS THERE (`proposedPartsOf`): a label the repository does not have and a folder that is not in its newest
 * commit go, and so does a part that is left with neither, since no task would ever belong to it.
 */
import { createHash } from "node:crypto";
import { TOKEN_NAME_RE } from "./console-tokens.mjs";
import { makeDraftStore } from "./draft-store.mjs";
import { globProblem } from "./merge-grant.mjs";
import { modelIdProblem, providerIdProblem } from "./model-ref.mjs";
import { isProjectId } from "./project-id.mjs";
import { PART_FILES_MAX, PART_ID_RE, PARTS_MAX, partFilesProblem, partNameKey, partNameProblem, partsOf, partTestProblem } from "./project-parts.mjs";
import { memberRepo } from "./roadmap-items.mjs";
import { TASK_DRAFT_CAP_MAX_MICROS } from "./task-draft-cap.mjs";
import { isTaskDraftId } from "./task-draft-ref.mjs";
import { taskLabelProblem } from "./task-kinds.mjs";
import { withoutHidden } from "./unseen.mjs";

export { isTaskDraftId as isPartsDraftId, partsDraftJobId } from "./task-draft-ref.mjs";

export const PARTS_DRAFTS_KEY = "projects:part-drafts";
/** The most repositories one proposal reads, in the project's own order. */
export const PARTS_DRAFT_REPOS = 5;
/** What is read of each, at most: lines of folders, labels, and bytes of its README. */
export const PARTS_DRAFT_FOLDERS = 400;
export const PARTS_DRAFT_LABELS = 100;
export const PARTS_DRAFT_README_BYTES = 8192;
export const PARTS_DRAFT_MINUTES = 5;
/** How long an ask waits for a worker, how long one that began is waited for, and how long it is kept after it was asked for. */
export const PARTS_DRAFT_WAIT_MS = 10 * 60_000;
export const PARTS_DRAFT_RUN_MS = 15 * 60_000;
export const PARTS_DRAFT_KEEP_MS = 24 * 60 * 60_000;
/** The most asked for in one UTC day, the most that wait or run at once, and the most kept, over the whole deployment. */
export const PARTS_DRAFTS_DAY = 20;
export const PARTS_DRAFTS_IN_HAND = 4;
export const PARTS_DRAFTS_MAX = 64;

/** The states of one, each as task-draft.mjs's `TASK_DRAFT_STATES` words them. */
export const PARTS_DRAFT_STATES = Object.freeze(["pending", "running", "drafted", "failed", "stopped", "expired", "lost"]);
/**
 * Why there is none, a closed word each, which the console says in its own words: `repository` none of the project's could be read, `changed` the
 * project's repositories or parts are others since the confirm, or drafts were turned off, `no-draft` it ended with none, or with nothing
 * that is in the repositories; the others as task-draft.mjs's `TASK_DRAFT_WHY` words them.
 */
export const PARTS_DRAFT_WHY = Object.freeze(["cap", "bound", "budget", "model", "image", "repository", "changed", "no-draft", "stopped"]);

const DIGEST_RE = /^[a-f0-9]{64}$/;
const REASON_RE = /^[a-z][a-z0-9-]{0,63}$/;
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const timeOf = (v) => typeof v === "string" && Number.isFinite(Date.parse(v));
const iso = (ms) => new Date(ms).toISOString();
const only = (v, keys) => isObject(v) && Object.keys(v).sort().join() === keys;

/** The repositories a proposal for `project` reads: those of its members that are on a forge, the first few. A folder has no labels and its machine may be away. */
export const partsDraftMembers = (project) => (project?.members ?? []).filter((m) => typeof m === "string" && memberRepo(m) !== null).slice(0, PARTS_DRAFT_REPOS);
/** What is asked of a project as it is now: `{ project, members, parts }`, `parts` the ids it has. */
export const partsDraftAsk = (project) => ({ project: project.id, members: partsDraftMembers(project), parts: partsOf(project).map((p) => p.id) });
/** What makes two presses the same ask. */
export const partsDraftDigest = ({ project, members, parts }) => createHash("sha256").update(JSON.stringify([project, [...members].sort(), [...parts].sort()])).digest("hex");

/** The part of a path rule before its first wildcard, or null for a rule that starts with one, which is no folder of any repository. */
function fixedOf(rule) {
	const parts = rule.split("/");
	const wild = parts.findIndex((part) => /[*?[{]/.test(part));
	const fixed = (wild === -1 ? parts : parts.slice(0, wild)).join("/").replace(/\/+$/, "");
	return fixed === "" ? null : fixed;
}

/**
 * A rule as a person means it. The model is shown a folder as `src/checkout/ (2 files)`, so it may name one with its slash or its count, and a
 * folder without a wildcard would match no file: every folder that is there becomes what is in it, and a file is itself.
 */
function ruleOf(raw, among) {
	const rule = raw.replace(/\s*\(\d+ files?\)/g, "").trim().replace(/\/{2,}/g, "/").replace(/\/$/, "");
	const file = rule.replace(/\/\*\*$/, "");
	if (among.some((r) => r.paths.get(file) === "file")) return file;
	return among.some((r) => r.paths.get(rule) === "folder") ? `${rule}/**` : rule;
}

/**
 * What a runner handed back, `{ version: 1, parts: [{ name, test, label, files, repo }] }`, as parts a form can take, or null for one that does not
 * read or that has none left. `repositories` is what the model was given of each: `{ key, member, labels, paths }`, `paths` every folder and
 * file of its newest commit, a Map to which of the two it is; `room` the most there may be and `taken` the names the project has.
 */
export function proposedPartsOf(value, { repositories, room, taken = [], several = repositories.length > 1 }) {
	if (!only(value, "parts,version") || value.version !== 1 || !Array.isArray(value.parts) || value.parts.length > PARTS_MAX) return null;
	const seen = (text) => withoutHidden(text.replace(/[\p{Zl}\p{Zp}\u2800]/gu, " ")).trim();
	const names = new Set(taken.map(partNameKey));
	const out = [];
	for (const raw of value.parts) {
		if (!only(raw, "files,label,name,repo,test") || typeof raw.name !== "string" || !Array.isArray(raw.files) || raw.files.some((f) => typeof f !== "string")) return null;
		if (![raw.test, raw.label, raw.repo].every((v) => v === null || typeof v === "string")) return null;
		const [name, test] = [seen(raw.name), raw.test === null ? null : seen(raw.test)];
		if (partNameProblem(name) !== null || (test !== null && partTestProblem(test) !== null)) return null;
		// Where the others could not be read, what was found is of the one that was.
		const one = raw.repo === null ? (several && repositories.length === 1 ? repositories[0] : null) : repositories.find((r) => r.key === raw.repo);
		if (one === undefined) return null;
		const among = one === null ? repositories : [one];
		const label = raw.label !== null && taskLabelProblem(raw.label) === null && among.some((r) => r.labels.includes(raw.label)) ? raw.label : null;
		const files = [...new Set(raw.files.map((rule) => ruleOf(rule, among)))].filter((rule) => globProblem(rule) === null && among.some((r) => r.paths.has(fixedOf(rule)))).slice(0, PART_FILES_MAX);
		if ((label === null && files.length === 0) || names.has(partNameKey(name)) || out.length >= room) continue;
		names.add(partNameKey(name));
		out.push({ name, ...(test !== null && { test }), ...(label !== null && { label }), ...(files.length > 0 && { files }), ...(one !== null && several && { repo: one.member }) });
	}
	return out.length === 0 ? null : out;
}

/** One kept part of a proposal rebuilt from its fields, or null. */
function keptPart(raw, members) {
	if (!isObject(raw) || partNameProblem(raw.name) !== null) return null;
	if (raw.test !== undefined && partTestProblem(raw.test) !== null) return null;
	if (raw.label === undefined && raw.files === undefined) return null;
	if ((raw.label !== undefined && taskLabelProblem(raw.label) !== null) || (raw.files !== undefined && partFilesProblem(raw.files) !== null)) return null;
	if (raw.repo !== undefined && !members.includes(raw.repo)) return null;
	return Object.fromEntries(["name", "test", "label", "files", "repo"].filter((key) => raw[key] !== undefined).map((key) => [key, raw[key]]));
}

/** A stored one REBUILT from its closed fields, or null for one this release does not read, which nothing acts on. `read` are the repositories it was made from. */
export function storedPartsDraft(text) {
	let a;
	try { a = JSON.parse(text); } catch { return null; }
	if (!isObject(a) || a.v !== 1 || !isTaskDraftId(a.id) || !PARTS_DRAFT_STATES.includes(a.state) || !timeOf(a.at)) return null;
	if (!isProjectId(a.project) || !TOKEN_NAME_RE.test(a.by ?? "") || !DIGEST_RE.test(a.same ?? "")) return null;
	const members = (list) => Array.isArray(list) && list.length > 0 && list.length <= PARTS_DRAFT_REPOS && list.every((m) => memberRepo(m) !== null);
	if (!members(a.members) || !Array.isArray(a.parts) || a.parts.length >= PARTS_MAX || !a.parts.every((id) => typeof id === "string" && PART_ID_RE.test(id))) return null;
	if (modelIdProblem(a.model) || providerIdProblem(a.provider)) return null;
	if (!Number.isSafeInteger(a.capMicros) || a.capMicros <= 0 || a.capMicros > TASK_DRAFT_CAP_MAX_MICROS) return null;
	if (a.state === "running" && !timeOf(a.startedAt)) return null;
	let draft = {};
	if (a.state === "drafted") {
		const proposed = Array.isArray(a.proposed) && a.proposed.length > 0 && a.proposed.length <= PARTS_MAX ? a.proposed.map((part) => keptPart(part, a.members)) : [null];
		if (proposed.includes(null) || !members(a.read)) return null;
		draft = { proposed, read: [...a.read] };
	}
	return {
		v: 1, id: a.id, at: a.at, by: a.by, state: a.state, same: a.same, project: a.project, members: [...a.members], parts: [...a.parts], provider: a.provider, model: a.model, capMicros: a.capMicros, ...draft,
		...(typeof a.host === "string" && a.host.length <= 64 && { host: a.host }),
		...Object.fromEntries(["startedAt", "endedAt"].filter((k) => timeOf(a[k])).map((k) => [k, a[k]])),
		...(PARTS_DRAFT_WHY.includes(a.why) && { why: a.why }),
		...(typeof a.reason === "string" && REASON_RE.test(a.reason) && { reason: a.reason }),
		...(Number.isSafeInteger(a.costMicros) && a.costMicros >= 0 && { costMicros: a.costMicros }),
	};
}

/** Where one stands at `at`, whatever its stored state says; null for one past its keep. */
export function partsDraftStands(d, at) {
	if (at - Date.parse(d.at) > PARTS_DRAFT_KEEP_MS) return null;
	if (d.state === "pending" && at - Date.parse(d.at) > PARTS_DRAFT_WAIT_MS) return { ...d, state: "expired", endedAt: iso(at) };
	if (d.state === "running" && at - Date.parse(d.startedAt) > PARTS_DRAFT_RUN_MS) return { ...d, state: "lost", endedAt: iso(at) };
	return d;
}

/** The proposals over one Valkey client (draft-store.mjs, whose steps these are). */
export function makePartsDrafts({ redis, now, newId, key = PARTS_DRAFTS_KEY }) {
	return makeDraftStore({
		redis, ...(now && { now }), ...(newId && { newId }), key, isId: isTaskDraftId, recordOf: storedPartsDraft, digestOf: partsDraftDigest, standsAt: partsDraftStands,
		limits: { keepMs: PARTS_DRAFT_KEEP_MS, max: PARTS_DRAFTS_MAX, sameMs: PARTS_DRAFT_KEEP_MS, day: PARTS_DRAFTS_DAY, inHand: PARTS_DRAFTS_IN_HAND },
	});
}
