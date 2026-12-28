/**
 * Central lists (`REQ-ROADMAPS` "Central lists", `INT-ROADMAP-STATE`): a named roadmap that is no one project's, such
 * as "Launch" across the web, api and billing projects.
 *
 * DECLARED IN VALKEY, never in projects.json (the owner's decision): projects.json's parser drops a top-level key it does
 * not know and its writer rebuilds `{ version, projects }`, so a `lists` key there would be wiped by the next project
 * edit. A list is `{ id, name, projects, goals?, nowLimit?, projectEdits? }` (`listDeclarationOf`), kept at
 * `roadmap-list:<id>:config` with its id in the set `roadmap-lists`, and written only through the console's actions
 * (`list-add`, `list-edit`, `list-delete`: a preview, a confirm and the console's audit), each first in the roadmap's own
 * audit file, as every roadmap change. A worker from before central lists reads neither key, so it is unaffected.
 *
 * WHO EDITS ITS ITEMS (issue #1346). People, operators' agents and the fleet chat always move and pin a list's items.
 * Its projects' jobs and residents do too unless its declaration says `projectEdits: false`: the list is then neither
 * offered to them (no `lists` entry, no `list` argument) nor edited by them (`no-project-edits`). Stored only when false,
 * so a list declared before the switch existed stays byte for byte what it was and reads as on.
 *
 * A FIELD THIS RELEASE DOES NOT KNOW. What a read answers holds the known fields alone, so nothing unknown reaches a
 * lane, an agent's read or a page. A rewrite of the stored text (the drop below, the console's `list-edit`) carries
 * every top-level key it does not know as it was: a console of an earlier release rewrote a declaration with the known
 * fields only, which is how it takes `projectEdits` off; from issue #1346 a later field is not lost that way.
 *
 * A PROJECT THAT WENT. A list names projects by id. A project deleted from projects.json leaves every list that names it
 * at the list's next read. The console's confirm reads, beside the projects.json it writes, keep the drop (`keepDrops`;
 * its previews never write, as no preview does): it
 * writes the declaration again without the project (a compare and set on the text it read, so a person's edit in
 * between is never overwritten) with a note of what went and when (`dropped`, the newest `ROADMAP_LIST_DROPPED_MAX`),
 * after an audit row; the console shows the note, and a person's next edit of the list clears it. A worker's read leaves
 * the project out of what it answers, with the same note, and writes nothing: a worker on another host may read a copy
 * of projects.json that is behind the console's. Never in silence, and never on a read whose projects.json could not
 * be read.
 *
 * ITS ITEMS are the open items of its projects, read from their own last reads (`roadmap:<p>:items`), never a forge read
 * of its own: an item is open on a list exactly when a person's change on its project's roadmap would take it as open
 * (`personItems` over that project's facts and its roadmap). A project whose roadmap is off keeps no facts, so a list
 * holds none of its items until that roadmap is on.
 *
 * Its record, pins, log and compare and set are the roadmap store's (`makeRoadmapListStore`); its lanes are Now, Next,
 * Later and Not planned. No drive starts from a list, and no flow keeps one: an item in a list's Now is started only if
 * it is also in its project's Now, by that project's drive.
 */
import { isProjectId } from "./project-id.mjs";
import { ROADMAP_ITEMS_MAX } from "./roadmap-items.mjs";
import { personItems } from "./roadmap-person.mjs";
import { ROADMAP_GOALS_MAX, ROADMAP_VERSION } from "./roadmap-plan.mjs";
import { ROADMAP_LISTS_KEY, roadmapListKeys } from "./roadmap-store.mjs";
import { outOfSight, withoutHidden } from "./unseen.mjs";

/** A list id: the project id's rule (lowercase, 1 to 32 characters, no colon), so its keys never meet another's. */
export const ROADMAP_LIST_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export function isListId(value) {
	return typeof value === "string" && ROADMAP_LIST_ID_RE.test(value);
}
/** The most projects one list names. */
export const ROADMAP_LIST_PROJECTS_MAX = 10;
/** The longest name a list has, one line. */
export const ROADMAP_LIST_NAME_MAX = 80;
/** The most lists a deployment declares. */
export const ROADMAP_LISTS_MAX = 50;
/** The largest Now limit a list may set (a list spans projects, so twice a project's). */
export const ROADMAP_LIST_NOW_LIMIT_MAX = 20;
/** How many notes of dropped projects a list keeps. */
export const ROADMAP_LIST_DROPPED_MAX = 10;
/**
 * The keys a declaration holds. `projectEdits` (issue #1346): whether its projects' jobs and residents may move and pin
 * its items; absent is true, and it is stored only when false.
 */
export const ROADMAP_LIST_FIELDS = Object.freeze(["id", "name", "projects", "goals", "nowLimit", "projectEdits"]);

const NAME_REFUSED = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u;
const GOALS_REFUSED = /[\u0000-\u0009\u000b-\u001f\u007f]/;
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * A list as a person declared it, checked: `{ list }` or `{ refusal }` (a sentence that names the field). `projectIds`,
 * when given, are the projects projects.json names now: a list may name only those.
 */
export function listDeclarationOf(raw, { projectIds = null } = {}) {
	if (!plain(raw)) return { refusal: "a list is { id, name, projects, goals, nowLimit, projectEdits }" };
	const extra = Object.keys(raw).find((k) => !ROADMAP_LIST_FIELDS.includes(k));
	if (extra !== undefined) return { refusal: `a list holds id, name, projects, goals, nowLimit and projectEdits only, not ${JSON.stringify(extra)}` };
	const { id, name, projects, goals, nowLimit, projectEdits } = raw;
	if (!isListId(id)) return { refusal: "a list's id is 1 to 32 lowercase letters, digits and dashes, starting with a letter or a digit" };
	if (typeof name !== "string" || name.trim() === "" || name.length > ROADMAP_LIST_NAME_MAX || NAME_REFUSED.test(name)) return { refusal: `a list's name is one line of 1 to ${ROADMAP_LIST_NAME_MAX} characters` };
	if (!Array.isArray(projects) || projects.length === 0) return { refusal: "a list names at least one project" };
	if (projects.length > ROADMAP_LIST_PROJECTS_MAX) return { refusal: `a list names at most ${ROADMAP_LIST_PROJECTS_MAX} projects (this one names ${projects.length})` };
	const bad = projects.find((p) => !isProjectId(p));
	if (bad !== undefined) return { refusal: `${JSON.stringify(bad)} is not a project id` };
	if (new Set(projects).size !== projects.length) return { refusal: "a list names each project once" };
	if (Array.isArray(projectIds)) {
		const unknown = projects.find((p) => !projectIds.includes(p));
		if (unknown !== undefined) return { refusal: `projects.json names no project ${unknown}` };
	}
	if (goals !== undefined && goals !== null && (typeof goals !== "string" || goals.trim() === "" || goals.length > ROADMAP_GOALS_MAX || GOALS_REFUSED.test(goals))) return { refusal: `a list's goals, when given, are 1 to ${ROADMAP_GOALS_MAX} characters with no control character but a new line` };
	// Issue #1242: the model that keeps the list reads both, so they hold nothing the person who declares it cannot see.
	for (const [field, words] of [["name holds", name], ["goals hold", goals]]) {
		const why = typeof words === "string" ? outOfSight(words) : null;
		if (why !== null) return { refusal: `a list's ${field} ${why}` };
	}
	if (nowLimit !== undefined && nowLimit !== null && (!Number.isSafeInteger(nowLimit) || nowLimit < 1 || nowLimit > ROADMAP_LIST_NOW_LIMIT_MAX)) return { refusal: `a list's Now limit, when given, is a whole number from 1 to ${ROADMAP_LIST_NOW_LIMIT_MAX}` };
	if (projectEdits !== undefined && typeof projectEdits !== "boolean") return { refusal: "a list's projectEdits, when given, is true or false: whether its projects' jobs and residents may move and pin its items" };
	// Stored only when false: true and absent are one value, so a list declared before the switch keeps its exact text.
	return { list: { id, name: name.trim(), projects: [...projects], ...(typeof goals === "string" && { goals }), ...(Number.isSafeInteger(nowLimit) && { nowLimit }), ...(projectEdits === false && { projectEdits: false }) } };
}

/**
 * A stored declaration's text as a list (`{ id, name, projects, goals?, nowLimit?, projectEdits?, dropped? }`), null for
 * none, or `{ corrupt: true }` for one that does not decode or is not a list's. A stored list may name no project (each
 * went). Only the known fields: `projectEdits: false` for a stored false alone, and never a key this release does not
 * know (`laterListFieldsOf` keeps those for a rewrite).
 */
export function storedListOf(text) {
	if (typeof text !== "string" || text === "") return null;
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return { corrupt: true };
	}
	if (!plain(raw) || !isListId(raw.id) || typeof raw.name !== "string" || !Array.isArray(raw.projects) || raw.projects.length > ROADMAP_LIST_PROJECTS_MAX || !raw.projects.every(isProjectId)) return { corrupt: true };
	const dropped = Array.isArray(raw.dropped) ? raw.dropped.filter((d) => plain(d) && isProjectId(d.project) && typeof d.at === "string").slice(0, ROADMAP_LIST_DROPPED_MAX).map((d) => ({ project: d.project, at: d.at })) : [];
	return {
		id: raw.id,
		// One declared before such words were refused is read without what nobody sees in them.
		name: withoutHidden(raw.name),
		projects: [...raw.projects],
		...(typeof raw.goals === "string" && { goals: withoutHidden(raw.goals) }),
		...(Number.isSafeInteger(raw.nowLimit) && { nowLimit: raw.nowLimit }),
		...(raw.projectEdits === false && { projectEdits: false }),
		...(dropped.length > 0 && { dropped }),
	};
}

/**
 * The top-level keys of a stored declaration's text that this release does not know (neither a field of
 * `ROADMAP_LIST_FIELDS` nor `dropped`), as they are stored: a later release's field, which a rewrite by this release
 * carries (the console's `list-edit`). `{}` for none, or for a text that does not decode as an object.
 */
export function laterListFieldsOf(text) {
	if (typeof text !== "string" || text === "") return {};
	let raw;
	try {
		raw = JSON.parse(text);
	} catch {
		return {};
	}
	if (!plain(raw)) return {};
	return Object.fromEntries(Object.entries(raw).filter(([k]) => !ROADMAP_LIST_FIELDS.includes(k) && k !== "dropped"));
}

/** An empty roadmap of list `id`: a project's record with `list` where a project's names `project`. */
export function emptyListRoadmap(id) {
	return { version: ROADMAP_VERSION, list: id, lanes: { now: [], next: [], later: [], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {} };
}

/**
 * The stored record of list `id` as the planners take it: the record, or an empty roadmap with no id where none is
 * stored yet (its first write compares against none). Null for one that does not decode.
 */
export function listCurrentOf(current, id) {
	if (current?.corrupt) return null;
	return current && current.roadmap ? current : { id: null, roadmap: emptyListRoadmap(id), placed: null };
}

/** How a list is named in a sentence the planners make ("is not an open item of list launch"). */
export const listLabel = (id) => `list ${id}`;

/**
 * The open items of `list`, as the facts the planners judge against: `{ cut: false, repos: [], items }`, each item its
 * project's (`project`), once. `facts` and `roadmaps` map each listed project to its last read's facts and its roadmap
 * in force (absent or null for none).
 */
export function listOpenItems({ list, facts = {}, roadmaps = {} }) {
	const items = [];
	const seen = new Set();
	for (const project of Array.isArray(list?.projects) ? list.projects : []) {
		const roadmap = roadmaps[project] && !roadmaps[project].corrupt ? (roadmaps[project].roadmap ?? null) : null;
		for (const item of personItems(facts[project] ?? null, roadmap)) {
			if (typeof item?.ref !== "string" || seen.has(item.ref)) continue;
			seen.add(item.ref);
			items.push({ ...item, project });
		}
	}
	return { cut: false, repos: [], items };
}

const SET_IF_SAME = `if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[2]) return 1`;
/**
 * KEYS: the index, the config, the lock, then the list's roadmap keys. ARGV: id, config JSON, the most lists. 1 added,
 * 0 the id is taken, -1 full, -2 a write holds the lock. A new list starts with empty lanes: anything left under its id
 * (a move confirmed after a delete of the same id) is cleared as it is declared.
 */
const ADD_SCRIPT = `
if redis.call('SISMEMBER', KEYS[1], ARGV[1]) == 1 or redis.call('EXISTS', KEYS[2]) == 1 then return 0 end
if redis.call('SCARD', KEYS[1]) >= tonumber(ARGV[3]) then return -1 end
if redis.call('EXISTS', KEYS[3]) == 1 then return -2 end
for i = 4, #KEYS do redis.call('DEL', KEYS[i]) end
redis.call('SADD', KEYS[1], ARGV[1])
redis.call('SET', KEYS[2], ARGV[2])
return 1`;
/**
 * KEYS: the index, the config, the lock, then the list's roadmap keys. ARGV: id, the config text the preview read. 1
 * deleted, 0 the config changed since, -1 a write holds the list's lock.
 */
const DELETE_SCRIPT = `
if redis.call('GET', KEYS[2]) ~= ARGV[2] then return 0 end
if redis.call('EXISTS', KEYS[3]) == 1 then return -1 end
redis.call('SREM', KEYS[1], ARGV[1])
redis.call('DEL', KEYS[2])
for i = 4, #KEYS do redis.call('DEL', KEYS[i]) end
return 1`;

const codeOf = (error) => (typeof error?.code === "string" ? error.code : "error");

/**
 * The declarations over one Valkey client (`get`, `eval`, `smembers`). `audit` is the roadmap audit's
 * (`makeRoadmapAudit`); `host` names the reader in a dropped project's audit row; `keepDrops` whether a read writes a
 * dropped project's drop (the console's) or only answers it (a worker's). Reads answer null for no list and
 * `{ corrupt: true }` for one that does not decode; a write answers its outcome and throws only on infrastructure or
 * an audit row it could not write (then nothing applied).
 */
export function makeRoadmapLists({ redis, audit, host = "worker", keepDrops = false, now = () => Date.now(), log = () => {} }) {
	const rowAt = () => new Date(now()).toISOString();
	/** Each declared list's id, in order. */
	async function ids() {
		return ((await redis.smembers(ROADMAP_LISTS_KEY)) ?? []).filter(isListId).sort();
	}
	/**
	 * List `id`, with every project projects.json no longer names dropped (`projectIds`, the ids it names now; null when
	 * it could not be read, which drops nothing). `{ list, text }`: `text` the stored declaration's, which an edit or a
	 * delete compares against.
	 */
	async function readWithText(id, { projectIds = null } = {}) {
		const k = roadmapListKeys(id);
		const text = await redis.get(k.config);
		const list = storedListOf(text);
		if (list === null || list.corrupt || !Array.isArray(projectIds)) return { list, text };
		const gone = list.projects.filter((p) => !projectIds.includes(p));
		if (gone.length === 0) return { list, text };
		const at = rowAt();
		const dropping = { projects: list.projects.filter((p) => !gone.includes(p)), dropped: [...gone.map((project) => ({ project, at })), ...(list.dropped ?? [])].slice(0, ROADMAP_LIST_DROPPED_MAX) };
		const next = { ...list, ...dropping };
		if (keepDrops !== true) return { list: next, text };
		// Written from the stored object with every key it holds, only `projects` and `dropped` replaced, never from `next`:
		// a field this release does not know (a later release's) survives the drop. Before issue #1346 the drop wrote the
		// known fields alone, which took off any field a later console had added. What this read answers is still `next`,
		// the known fields alone.
		const nextText = JSON.stringify({ ...JSON.parse(text), ...dropping });
		try {
			audit.append({ at, list: id, outcome: "list-dropped", projects: gone, writer: { kind: "read", by: host } });
			const won = Number(await redis.eval(SET_IF_SAME, 1, k.config, text, nextText)) === 1;
			if (won) {
				log("roadmap_list_dropped", { list: id, projects: gone.length });
				return { list: next, text: nextText };
			}
			// Changed since this read: the next read judges what is stored then.
			const again = await redis.get(k.config);
			return { list: storedListOf(again), text: again };
		} catch (error) {
			// Said all the same: the list this read answers holds no project that went, and its note says which did.
			log("roadmap_list_drop_unwritten", { list: id, code: codeOf(error) });
			return { list: next, text };
		}
	}
	/** List `id` (see `readWithText`), null, or `{ corrupt: true }`. */
	const read = async (id, options = {}) => (await readWithText(id, options)).list;
	return {
		ids,
		readWithText,
		read,
		/** Every declared list (each read as `read` does), with its id; one that does not decode is `{ id, corrupt: true }`. */
		async all(options = {}) {
			const got = await Promise.all((await ids()).map(async (id) => [id, await read(id, options)]));
			return got.filter(([, list]) => list !== null).map(([id, list]) => (list.corrupt ? { id, corrupt: true } : list));
		},
		/** Declare `list` (checked by `listDeclarationOf`): `{ outcome: "added" | "taken" | "full" }`, its audit row first. */
		async add(list, { by, role = "person" } = {}) {
			const k = roadmapListKeys(list.id);
			const at = rowAt();
			audit.append({ at, list: list.id, outcome: "list-added", config: list, writer: { kind: role, by } });
			const got = Number(await redis.eval(ADD_SCRIPT, 8, ROADMAP_LISTS_KEY, k.config, k.lock, k.roadmap, k.id, k.pins, k.log, k.placed, list.id, JSON.stringify(list), String(ROADMAP_LISTS_MAX)));
			if (got === 1) return { outcome: "added" };
			const outcome = got === 0 ? "taken" : got === -2 ? "busy" : "full";
			try {
				audit.append({ at, list: list.id, outcome: "apply-failed", reason: outcome, writer: { kind: role, by } });
			} catch (error) {
				log("roadmap_audit_unwritten", { code: codeOf(error) });
			}
			return { outcome };
		},
		/**
		 * Replace list `id`'s declaration with `list` where it is still `expected` (the text a preview read):
		 * `{ outcome: "changed" | "stale" }`. A person's edit clears the notes of dropped projects.
		 */
		async edit(id, list, { expected, by, role = "person" } = {}) {
			const at = rowAt();
			audit.append({ at, list: id, outcome: "list-changed", config: list, writer: { kind: role, by } });
			const won = Number(await redis.eval(SET_IF_SAME, 1, roadmapListKeys(id).config, String(expected ?? ""), JSON.stringify(list))) === 1;
			if (won) return { outcome: "changed" };
			try {
				audit.append({ at, list: id, outcome: "apply-failed", reason: "stale", writer: { kind: role, by } });
			} catch (error) {
				log("roadmap_audit_unwritten", { code: codeOf(error) });
			}
			return { outcome: "stale" };
		},
		/**
		 * Delete list `id` with its record, pins, log and placed hash, where its declaration is still `expected`:
		 * `{ outcome: "deleted" | "stale" | "busy" }`. The audit file keeps what it was.
		 */
		async remove(id, { expected, by, role = "person" } = {}) {
			const k = roadmapListKeys(id);
			const at = rowAt();
			audit.append({ at, list: id, outcome: "list-deleted", writer: { kind: role, by } });
			const got = Number(await redis.eval(DELETE_SCRIPT, 8, ROADMAP_LISTS_KEY, k.config, k.lock, k.roadmap, k.id, k.pins, k.log, k.placed, id, String(expected ?? "")));
			if (got === 1) return { outcome: "deleted" };
			const outcome = got === 0 ? "stale" : "busy";
			try {
				audit.append({ at, list: id, outcome: "apply-failed", reason: outcome, writer: { kind: role, by } });
			} catch (error) {
				log("roadmap_audit_unwritten", { code: codeOf(error) });
			}
			return { outcome };
		},
	};
}

/**
 * Everything a change to list `id` is judged against, read now: `{ list, text, current, pins, facts }`, `{ list: null }`
 * for no such list, or `{ corrupt: "list" | "roadmap" }` for a declaration or a record that does not decode. `lists` the
 * declarations, `listStore` the list's store (`makeRoadmapListStore`), `store` the projects' (their facts and
 * roadmaps); `current` as the planners take it (`listCurrentOf`), `facts` the list's open items (`listOpenItems`).
 */
export async function readListBoard({ lists, listStore, store, id, projectIds = null }) {
	const { list, text } = await lists.readWithText(id, { projectIds });
	if (list === null) return { list: null };
	if (list.corrupt) return { corrupt: "list" };
	const [stored, pins, facts, roadmaps] = await Promise.all([
		listStore.current(id),
		listStore.pins(id),
		Promise.all(list.projects.map((p) => store.items(p))),
		Promise.all(list.projects.map((p) => store.current(p))),
	]);
	const current = listCurrentOf(stored, id);
	if (current === null) return { corrupt: "roadmap" };
	return {
		list,
		text,
		current,
		pins: pins ?? {},
		facts: listOpenItems({ list, facts: Object.fromEntries(list.projects.map((p, i) => [p, facts[i]])), roadmaps: Object.fromEntries(list.projects.map((p, i) => [p, roadmaps[i]])) }),
	};
}

/**
 * Where a list stands, for a job or a resident of one of its projects (beside its own project's, `roadmapLanesOf`):
 * `{ id, projects, lanes: { now, next, later, notPlanned }, pins, nowLimit }`. References, lanes and the limit; never
 * its name, its goals or a reason.
 */
export function listLanesOf({ list, current, pins = {} }) {
	const held = current && !current.corrupt && current.roadmap ? current.roadmap : null;
	const lane = (name) => (Array.isArray(held?.lanes?.[name]) ? held.lanes[name].filter((r) => typeof r === "string").slice(0, ROADMAP_ITEMS_MAX) : []);
	const dropped = Array.isArray(held?.lanes?.notPlanned) ? held.lanes.notPlanned.map((e) => e?.ref).filter((r) => typeof r === "string").slice(0, ROADMAP_ITEMS_MAX) : [];
	return { id: list.id, projects: [...list.projects], lanes: { now: lane("now"), next: lane("next"), later: lane("later"), notPlanned: dropped }, pins: Object.fromEntries(Object.entries(pins ?? {}).slice(0, ROADMAP_ITEMS_MAX)), nowLimit: Number.isSafeInteger(list.nowLimit) ? list.nowLimit : null };
}
