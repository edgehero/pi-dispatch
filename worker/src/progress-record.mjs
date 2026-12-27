/**
 * What one week was for the parts of a project (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-WEEK-RECORD` `progress`): each part's state, what of
 * the week's tasks was repair, how often a person was asked, its picture, and what a person decided. It stands inside the week's own
 * record, so it is kept and closed with it, and the page of the running week is the same record of now. Pure.
 *
 * A PART IS NAMED IN IT as it was called in that week: a new name changes no week that is closed, and a part that is taken out stays in them.
 *
 * NOT KNOWN IS SAID. `state` null is a part whose facts could not be read, `asked` null a count nobody could read, `repair.unsure` that a
 * task's labels were not read. A week with no `progress` at all is one from before the parts were named, or one an older worker closed.
 *
 * REPAIR stands beside what a task was for (`task-kinds.mjs`) and changes no count of the Outcomes page: the tasks of the product that
 * put right what worked before (`repair.product`), and the ones no rule sorted (`repair.none`), which a label the project calls repair, or a
 * failed test of main, says enough of.
 */
import { LOCAL_ITEM_RE } from "./local-item.mjs";
import { isRepair, partFits, partIsIn, PART_ID_RE, PART_NAME_MAX, partsOf } from "./project-parts.mjs";
import { PART_FACTS, PART_LINE_MAX, PART_MERGES_MAX, PART_STATES, PART_WORKS, partInWeek } from "./part-state.mjs";
import { weekPictureOf } from "./progress-store.mjs";

/** The most a week names of what a person decided, and the longest line of one. */
export const WEEK_DECIDED_MAX = 5;
const LINE_MAX = 200;
/** Past this many parts a week that is read back is no week of ours. */
const PARTS_READ_MAX = 20;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const count = (v) => Number.isSafeInteger(v) && v >= 0;
const text = (v, max) => typeof v === "string" && v !== "" && v.length <= max;
const cut = (line) => { const chars = [...line.replace(/\s+/gu, " ").trim()]; return chars.length <= 120 ? chars.join("") : `${chars.slice(0, 119).join("").trimEnd()}…`; };

/** The repository of an item, `github:acme/web`, or null for a task that is on no forge. */
const memberOf = (item) => (LOCAL_ITEM_RE.test(item) ? null : /^([a-z]+:[^#!]+)[#!]\d+$/.exec(item)?.[1] ?? null);
/** An item's labels, or null where nobody read them. A task in a folder is on no forge, so it has none, which is not the same. */
const labelsOf = (item, labels) => labels.get(item) ?? (memberOf(item) === null ? [] : null);
/** Whether the task `item` belongs to `part`, by what is known of it: true, false or null. */
export const taskFits = (part, item, { labels, paths }) => {
	const changes = paths.get(item);
	return partFits(part, { member: memberOf(item) ?? "", labels: labelsOf(item, labels), paths: changes?.paths ?? null, whole: changes?.whole === true });
};

/**
 * `kept` without what was broken in a repository the part is no longer in: no test there can put it right any more, so nothing is broken there. The
 * weeks that are closed keep what they said.
 */
export function factsHere(project, part, kept) {
	if (kept.unread) return kept;
	const here = (member) => member === undefined || (partIsIn(part, member) && (project.members ?? []).some((m) => String(m).toLowerCase() === member.toLowerCase()));
	const facts = kept.facts.filter((f) => !["failed", "taken"].includes(f.k) || here(f.member));
	return facts.length === kept.facts.length ? kept : { ...kept, facts };
}

/**
 * The week's `progress`, or null where none of the project's parts was named by its end. `parts` what is kept of each (`makeProgressStore().parts`),
 * `tasks` the ones that finished in the week (`{ ref, kind }`), `labels` and `paths` maps by item, `repairItems` the tasks a failed test of
 * main opened, `asked` how often a person was asked or null, `picture` the week's, `decided` the goal's decided ones.
 */
export function progressOf({ project, parts, week, nowMs, tasks, labels, paths, repairItems = new Set(), asked = null, picture = null, decided = [] }) {
	const rows = partsOf(project).flatMap((part) => {
		const kept = parts.get(part.id);
		if (kept === undefined) return [];
		const done = tasks.filter((t) => taskFits(part, t.ref, { labels, paths }) === true).length;
		if (kept.unread) return [{ id: part.id, name: part.name, state: null, done }];
		const was = partInWeek(factsHere(project, part, kept), week, nowMs);
		return was === null ? [] : [{ id: part.id, name: part.name, ...was, done, ...(kept.open > 0 && nowMs < week.toMs && { open: kept.open }) }];
	});
	if (rows.length === 0) return null;
	const repairs = tasks.map((t) => ({ kind: t.kind, repair: repairItems.has(t.ref) ? true : isRepair(project, labelsOf(t.ref, labels)) }));
	const of = (kind) => repairs.filter((t) => t.kind === kind && t.repair === true).length;
	return {
		parts: rows,
		repair: { product: of("product"), none: of("none"), ...(repairs.some((t) => ["product", "none"].includes(t.kind) && t.repair === null) && { unsure: true }) },
		asked, picture,
		decided: decided.filter((d) => d.at >= week.fromMs && d.at < week.toMs && d.at <= nowMs).sort((a, b) => a.at - b.at).slice(-WEEK_DECIDED_MAX).map((d) => ({ what: cut(d.answer), about: cut(d.question), by: d.by, at: d.at })),
	};
}

const STEP = { at: count, by: (v) => text(v, 64), k: (v) => PART_FACTS.includes(v), line: (v) => text(v, PART_LINE_MAX), member: (v) => text(v, 300), pull: count, fix: count, round: count, run: (v) => /^[A-Za-z0-9._:-]{1,200}$/.test(v), merges: (v) => Array.isArray(v) && v.length <= PART_MERGES_MAX && v.every(count) };
const stepOf = (v) => (plain(v) && count(v.at) ? Object.fromEntries(Object.entries(STEP).filter(([key, fits]) => v[key] !== undefined && fits(v[key])).map(([key]) => [key, v[key]])) : null);

/** A stored `progress` rebuilt from its known fields, or null for none and for one that does not read: such a week is not known. */
export function parseProgress(raw) {
	if (!plain(raw) || !Array.isArray(raw.parts) || raw.parts.length === 0 || raw.parts.length > PARTS_READ_MAX) return null;
	const parts = raw.parts.map((p) => {
		if (!plain(p) || !PART_ID_RE.test(p.id ?? "") || !text(p.name, PART_NAME_MAX) || !(p.state === null || PART_STATES.includes(p.state)) || !count(p.done)) return null;
		const [broke, fixed] = [stepOf(p.broke), stepOf(p.fixed)];
		return {
			id: p.id, name: p.name, state: p.state, done: p.done, ...(count(p.since) && { since: p.since }), ...(text(p.by, 64) && { by: p.by }), ...(p.goesOn === true && { goesOn: true }), ...(p.moved === true && { moved: true }), ...(count(p.open) && p.open > 0 && { open: p.open }),
			...(plain(p.untested) && { untested: { since: count(p.untested.since) ? p.untested.since : null } }), ...(broke !== null && { broke }), ...(fixed !== null && { fixed }), ...(PART_STATES.includes(p.ended) && { ended: p.ended }),
		};
	});
	const r = raw.repair;
	if (parts.includes(null) || !plain(r) || !count(r.product) || !count(r.none)) return null;
	const decided = (Array.isArray(raw.decided) ? raw.decided : []).filter((d) => plain(d) && text(d.what, LINE_MAX) && text(d.about, LINE_MAX) && text(d.by, 128) && count(d.at)).map(({ what, about, by, at }) => ({ what, about, by, at }));
	return { parts, repair: { product: r.product, none: r.none, ...(r.unsure === true && { unsure: true }) }, asked: count(raw.asked) ? raw.asked : null, picture: weekPictureOf(raw.picture), decided };
}

/** What a part of a week's record is as the week ends, or now: a week in which it broke is `broke`, whatever it was after that (`ended`). */
export const partNow = (p) => p.ended ?? p.state;
/**
 * The parts of a project as they are in the week that runs, the rows of its record without what the week took: what Home, Projects and the Overview
 * read, so that none of them counts another way than the record. `kept` as `makeProgressStore().parts` gives it.
 */
export function partsInWeek(project, kept, week, nowMs) {
	return partsOf(project).flatMap((part) => {
		const has = kept.get(part.id);
		if (has === undefined) return [];
		const was = has.unread ? { state: null } : partInWeek(factsHere(project, part, has), week, nowMs);
		return was === null ? [] : [{ id: part.id, name: part.name, ...was }];
	});
}

/** How many of `parts` work as their week ends, or now, and how many there are: the one count every page has. A part nobody could read is not said to work. */
export const partsWork = (parts) => ({ works: parts.filter((p) => PART_WORKS.includes(partNow(p))).length, of: parts.length, unread: parts.filter((p) => p.state === null).length });

/** How many parts broke in the week and work as it ends, or now: they are among the ones that broke, and among the ones that work. */
export const mendedIn = (parts) => parts.filter((p) => p.state === "broke" && PART_WORKS.includes(partNow(p))).length;
/** How many parts are in each state, all a viewer and an agent read of them. */
export const stateCounts = (parts) => Object.fromEntries([...PART_STATES, "unread"].map((state) => [state, parts.filter((p) => (p.state ?? "unread") === state).length]).filter(([, n]) => n > 0));

/** The week's tasks as the page draws them: `{ all, fresh, repair, upkeep, self, none }`. */
export function weekWent(record) {
	const { product, upkeep, self, none } = record.finished;
	const repair = record.progress.repair;
	return { all: product + upkeep + self + none, fresh: product - repair.product, repair: repair.product + repair.none, upkeep, self, none: none - repair.none };
}

const some = (names) => (names.length <= 3 ? [names.slice(0, -1).join(", "), names.at(-1)].filter((s) => s !== "").join(" and ") : `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`);
const be = (names) => (names.length === 1 ? "is" : "are");
/** What moved in the week, the thing that matters most first: `{ word, names }`, or null where every part kept its state. */
function movedMost(parts) {
	const of = (fits) => parts.filter(fits).map((p) => p.name);
	const steps = [
		["broke", of((p) => p.broke !== undefined)],
		["unmarked", of((p) => p.moved === true && p.state === "broke" && p.broke === undefined)],
		["fixed", of((p) => p.fixed !== undefined && p.broke === undefined)],
		["proven", of((p) => p.moved === true && p.state === "proven")],
		["works", of((p) => p.moved === true && p.state === "works")],
		["building", of((p) => p.moved === true && p.state === "building")],
		["planned", of((p) => p.moved === true && p.state === "planned")],
	];
	const [word, names] = steps.find(([, names]) => names.length > 0) ?? [null, []];
	return word === null ? null : { word, names };
}
const MOVED = Object.freeze({
	broke: (n) => `${some(n)} broke`, unmarked: (n) => `${some(n)} ${be(n)} broken, as before the mark was taken back`, fixed: (n) => `${some(n)} ${n.length === 1 ? "works" : "work"} again`, proven: (n) => `${some(n)} ${be(n)} proven`,
	works: (n) => `${some(n)} ${n.length === 1 ? "works" : "work"}`, building: (n) => `${some(n)} ${be(n)} being built`, planned: (n) => `${some(n)} ${be(n)} planned`,
});
/** What moved, as a few words with no full stop, or null. */
export const movedWords = (parts) => { const m = movedMost(parts); return m === null ? null : MOVED[m.word](m.names); };

/**
 * The week in one or two sentences, from its record and nothing else: what moved, and beside it what it took. `now` for the week that is not over.
 */
export function weekSentence(record, { now = false } = {}) {
	const { parts } = record.progress;
	const went = weekWent(record);
	const building = parts.filter((p) => p.state === "building").map((p) => p.name);
	const most = movedMost(parts);
	// What went on being built stands in one sentence with what began to be.
	const moved = most?.word === "building" ? { ...most, names: building } : most;
	const again = parts.filter((p) => p.broke !== undefined && p.ended !== undefined).map((p) => p.name);
	const all = moved?.word === "broke" && again.length === moved.names.length;
	const first = moved === null ? "Every part kept its state" : `${MOVED[moved.word](moved.names)}${all ? ` and ${again.length === 1 ? "works" : "work"} again` : ""}`;
	const tasks = (n) => `${n} ${n === 1 ? "task" : "tasks"}`;
	const second = moved?.word === "broke" && again.length > 0 && !all ? `${some(again)} ${again.length === 1 ? "works" : "work"} again`
		: went.repair > 0 && (moved?.word === "broke" || went.repair * 2 >= went.all) ? `${went.repair} of ${tasks(went.all)} ${went.repair === 1 ? "was" : "were"} repair`
			: building.length > 0 && moved?.word !== "building" ? `${some(building)} ${be(building)} being built`
				: `${went.all === 0 ? "Nothing" : tasks(went.all)} finished${now ? " so far" : ""}`;
	return `${first}. ${second}.`;
}
