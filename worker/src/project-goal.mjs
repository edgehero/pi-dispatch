/**
 * A project's goal (issue #1363, `INT-PROJECTS-FILE-CONTRACT`): a name and a date, `goal: { name, date }` in projects.json,
 * a person's to set. It stands beside `roadmap` and not inside it, since a project without a roadmap may have one, and it is
 * not the roadmap's `goals`, which are the words its flow steers by.
 *
 * PROJECTS SHARE A GOAL BY ITS NAME: the same name in two projects is one goal (`goalKeyOf`: letter case and runs of blanks
 * aside). Nothing in the file holds the shared date in one place, so two projects may say two; `sharedGoals` then says every
 * date and picks none.
 *
 * The date is a calendar day and no time: a goal is reached on its day wherever a reader's clock stands.
 */
import { configError } from "./config.mjs";
import { outOfSight, withoutHidden } from "./unseen.mjs";

/** The longest goal name, in UTF-16 code units: a project's name's bound. */
export const GOAL_NAME_MAX = 120;
const DAY_MS = 86_400_000;
const DATE_RE = /^(20\d{2})-(\d{2})-(\d{2})$/;

/** A calendar day as its number since 1970, or null for text that names no real one (`2027-02-30`), or none from 2000 to 2099. */
export function dayNumberOf(date) {
	const m = typeof date === "string" ? DATE_RE.exec(date) : null;
	if (m === null) return null;
	const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
	return new Date(at).toISOString().slice(0, 10) === date ? at / DAY_MS : null;
}

/** A name as goals are compared by: composed, without letter case, a run of blanks as one. */
export const goalKeyOf = (name) => name.normalize("NFC").trim().replace(/\s+/gu, " ").toLowerCase();

/** A near miss of the key: refused, since the operator-file policy would drop it and the project would have no goal with no word why. */
function nearMiss(entry, at, path) {
	// `goals` alone may be a note somebody kept there, which nothing ever read: refused only where it is written as a goal is.
	const near = (key) => { const bare = key.replace(/[^a-z0-9]/gi, "").toLowerCase(); return bare === "goal" || (bare === "goals" && entry[key] !== null && typeof entry[key] === "object"); };
	for (const key of Object.keys(entry)) if (key !== "goal" && near(key)) throw configError(`${at}: ${key} is not a field: did you mean "goal", with its name and date? (The words a roadmap's flow steers by are roadmap.goals.) A near miss is refused rather than dropped: ${path}`);
}

/**
 * The `goal` of one project entry, or null where it has none. Its own text is never echoed in a refusal: it is free text, and
 * the message can reach a log line. `write` refuses a name that holds what nobody sees, which a read leaves out, as the
 * project's own name is held.
 */
export function parseProjectGoal(entry, at, path, { write = false } = {}) {
	nearMiss(entry, at, path);
	const raw = entry.goal;
	if (raw === undefined) return null;
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at}: goal must be an object with a name and a date: ${path}`);
	for (const key of Object.keys(raw)) if (key !== "name" && key !== "date") throw configError(`${at} goal: unknown key ${JSON.stringify(key).slice(0, 40)} (goal takes name and date): ${path}`);
	if (typeof raw.name !== "string" || raw.name.trim() === "" || raw.name.length > GOAL_NAME_MAX || /[\u0000-\u001f\u007f]/.test(raw.name)) throw configError(`${at} goal: name must be one line of 1 to ${GOAL_NAME_MAX} characters with no control characters: ${path}`);
	const why = write ? outOfSight(raw.name) : null;
	if (why !== null) throw configError(`${at} goal: name holds ${why}: ${path}`);
	if (dayNumberOf(raw.date) === null) throw configError(`${at} goal: date must be a real day from 2000 to 2099, written YYYY-MM-DD: ${path}`);
	const name = withoutHidden(raw.name).trim();
	// One that is nothing but what nobody sees names no goal, and a goal with no name is none to share or to draw.
	if (name === "") throw configError(`${at} goal: name holds no character a person can see: ${path}`);
	return Object.freeze({ name, date: raw.date });
}

/** A goal as the file stores it, for a writer that rebuilds a project's entry whole. */
export const storedGoal = (goal) => ({ name: goal.name, date: goal.date });

/**
 * Every goal of `projects` (parsed entries), in the file's order: `[{ key, name, projects, dates, date }]`. `name` as the first
 * project to name it spells it, `projects` the ids that share it, `dates` each day one of them says, the earliest first, and `date`
 * the one they agree on, or null where they do not.
 */
export function sharedGoals(projects) {
	const out = new Map();
	for (const p of Array.isArray(projects) ? projects : []) {
		if (typeof p?.goal?.name !== "string" || dayNumberOf(p.goal.date) === null) continue;
		const key = goalKeyOf(p.goal.name);
		if (!out.has(key)) out.set(key, { key, name: p.goal.name, projects: [], dates: [] });
		const goal = out.get(key);
		goal.projects.push(p.id);
		if (!goal.dates.includes(p.goal.date)) goal.dates.push(p.goal.date);
	}
	return [...out.values()].map((g) => ({ ...g, dates: g.dates.sort(), date: g.dates.length === 1 ? g.dates[0] : null }));
}
