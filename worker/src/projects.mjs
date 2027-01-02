/**
 * Projects (issue #499, INT-PROJECTS-FILE-CONTRACT): a named group of repos and folders. One `projects.json` of
 * `{ version: 1, projects: [{ id, name?, members }] }`. A job whose scope is a member belongs to that project, and the
 * project's id is written into the job's run record (`project`), so spend can later be read and capped per project.
 *
 * This module is pure and fs-injectable, on the scoped-limits.mjs pattern: `parseProjects` validates the file TEXT
 * fail-loud, `loadProjects` layers the one fs read on top, and `projectOf` is what the pickup gate and the record path
 * consume. The worker holds the parsed list in a watched ref with a last-good copy (start.mjs).
 *
 * `version` is REQUIRED and a newer one is refused: which project a scope belongs to decides which cap applies to it
 * (issue #499 part B), so this is a money file, and a field an old build silently drops could widen a cap.
 *
 * `name` is display text for the panel. It never enters a record or a log line: the record carries the `id`, which is
 * charset-checked, and so stays free of personal data by construction. For the same reason no error message here
 * quotes a name, and an invalid-JSON error does not quote the parser's message, which carries file text.
 *
 * Custom: projects validated inline per scoped-limits.mjs precedent; zod not in deps
 */

import { existsSync as fsExistsSync, readFileSync as fsReadFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { configError } from "./config.mjs";
import { councilOn, councilSettingsDigest, councilVersionFor, parseCouncilSettings } from "./council-settings.mjs";
import { isAnySiteNearMiss, isEgressNearMiss, parseAnySite, parseEgressBlock } from "./egress-names.mjs";
import { isLoginsNearMiss, parseLogins } from "./login-choice.mjs";
import { isMisplacedLimit, isOnlyLoginsNearMiss, parseOnlyLogins } from "./login-limits.mjs";
import { fingerprint } from "./fingerprint.mjs";
import { hash16 } from "./fleet-lease.mjs";
import { parseProjectGoal } from "./project-goal.mjs";
import { parseProgress, storedProgress } from "./project-parts.mjs";
import { PROJECT_ID_RE, RESERVED_PROJECT_IDS, isProjectId } from "./project-id.mjs";
import { parseScopeString, qualifiedScopeOf } from "./pause-windows.mjs";
import { canonicalScope } from "./scoped-limits.mjs";
import { neededVersion } from "./store-version.mjs";
import { parseTaskKinds } from "./task-kinds.mjs";
import { hiddenCharacter, outOfSight, SHAPING, withoutHidden } from "./unseen.mjs";

/** The highest schema version this build reads. A file declaring a higher one is refused loudly. */
export const PROJECTS_VERSION = 11;

/**
 * Each project field whose ABSENCE an older build would misread, with the version that introduced it (issue #761,
 * `DES-STORE-VERSION-WHEN-NEEDED`). A project entry is a closed shape its writers rebuild, so an older admin drops a
 * field it does not know on its next write: a new field that changes which scope a project holds (and so which cap
 * counts it) must declare its version here and raise `PROJECTS_VERSION` in the same commit. `roadmap` (issue #1254), at
 * 2: an older admin would drop a project's roadmap settings on its next write, and its roadmap would stop with no word.
 * `followUps` (issue #1309 part 3), at 3: an older admin would drop a project's opt-out on its next write, of any project, and
 * turn paid follow-up jobs back on for this one with no word.
 * `council` (issue #1240), at 4: an older admin would drop a project's council on its next write, of any project, its caps, its
 * mandate and the person's notes with it, and an older worker would run none, so every request would reach a person with no word why.
 * 5 is a word inside that block, `mode: "decide"` (issue #1241, `COUNCIL_MODE_VERSIONS`), which an older build refuses and the whole file with it.
 * `goal` (issue #1363), at 5: an older admin would drop a project's goal on its next write, of any project, and its date with it.
 * `egress` (issue #1416), at 5: an older admin would drop a project's lists on its next write, and an older worker would run its jobs
 * without them, so a host the project blocks would open again with no word.
 * `optOut` (issue #1315), at 6: an older admin would drop the list on its next write, and an agent could do again what the project keeps for a person.
 * `taskKinds` (issue #1572), at 7: an older admin would drop the rules on its next write, of any project, and every task after it would be not sorted.
 * `progress` (issue #1668), at 8: an older admin would drop the parts on its next write, of any project, and their weeks would stop with no word.
 * `logins` (issue #1605), at 5: an older admin would drop which login pays for a project's work on its next write, and an older worker
 * would run that work on its host's default login, on another person's plan, on a record that reads as clean.
 * `onlyLogins` (issue #1778), at 9: an older admin would drop which logins a project's work is held to, and an older worker would move
 * that work to another person's plan when its own is full.
 * `anySite` (issue #1876), at 10: an older admin would drop it on its next write, with who turned it on and when, and an older worker
 * would refuse the project's jobs at every site no list names, both with no word.
 */
export const PROJECTS_FIELD_VERSIONS = Object.freeze({ roadmap: 2, followUps: 3, council: 4, goal: 5, egress: 5, optOut: 6, taskKinds: 7, progress: 8, logins: 5, onlyLogins: 9, anySite: 10 });

/**
 * What a project may turn off that is on for every other one, each a word of `optOut` (issue #1315): `merge-shadow`, an agent putting a
 * merge grant that serves the project back in shadow, and `custom-views` (issue #1329), a page somebody drew shown as a view of the project
 * with its numbers, and `fix-drafts` (issue #1314), pi drafting a sentence for a question its runs keep asking. `model-relay` (issue #1311) is the other kind of word, a default the project does not take: its jobs hold their
 * model key themselves. A later default adds its word here, with the version that knows it (`PROJECT_OPT_OUT_VERSIONS`).
 */
export const PROJECT_OPT_OUTS = Object.freeze(["merge-shadow", "custom-views", "model-relay", "fix-drafts"]);

/** Whether `project` turned the default named by `word` off. */
export const optedOutOf = (project, word) => project?.optOut?.includes(word) === true;

/** The words of `optOut` that came after the field, with the version that introduced each: an older build refuses the whole file over one, so the file says it first. */
export const PROJECT_OPT_OUT_VERSIONS = Object.freeze({ "custom-views": 7, "model-relay": 7, "fix-drafts": 7 });
export const optOutVersionFor = (optOut) => Math.max(PROJECTS_FIELD_VERSIONS.optOut, ...(Array.isArray(optOut) ? optOut : []).map((word) => (Object.hasOwn(PROJECT_OPT_OUT_VERSIONS, word) ? PROJECT_OPT_OUT_VERSIONS[word] : 1)));

/**
 * A project's roadmap settings (issue #1254): the modes, what the flow may be allowed to change alone, and what of that it may
 * where nobody says (`ROADMAP_ALONE_DEFAULT`). The last three of the first list are a person's switches, off until one is set
 * (issue #1363).
 */
export const ROADMAP_SETTING_MODES = Object.freeze(["off", "advise", "keep", "drive"]);
export const ROADMAP_SETTING_ALONE = Object.freeze(["reorder", "next-later", "add-later", "into-now", "out-of-now", "drop"]);
export const ROADMAP_ALONE_DEFAULT = Object.freeze(["reorder", "next-later", "add-later"]);
/** The two words that are one switch: Now's limit is only kept by a flow that may also take something out. */
export const ROADMAP_ALONE_NOW = Object.freeze(["into-now", "out-of-now"]);
/**
 * The words of `alone` an older build does not know, with the version that introduced each: it refuses the whole file over one,
 * which is right (it would ask a person for what this project's flow may do, and its console would drop the word), and the file
 * says so by its version first.
 */
export const ROADMAP_ALONE_VERSIONS = Object.freeze({ "into-now": 5, "out-of-now": 5, drop: 5 });
export const ROADMAP_GOALS_MAX = 600;
export const ROADMAP_DEFAULTS = Object.freeze({ mode: "off", goals: null, hour: null, nowLimit: 2, movesPerUpdate: 3, alone: ROADMAP_ALONE_DEFAULT });

/** The version that brought a roadmap's `command` (issue #1848): an older build refuses the key, so the file says it first. */
export const ROADMAP_COMMAND_VERSION = 11;
/**
 * The name of a command that may write a roadmap (issue #1848): letters, digits, `.`, `_` and `-`. No `:`, since pi tells two commands of one name apart as
 * `name:1` and `name:2`, and a name with one could mean a repository's own.
 */
export const ROADMAP_COMMAND_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** The name in a `run.command` line, by pi's own parse: the text before the first space. */
export const commandNameOf = (command) => (typeof command === "string" ? command.split(" ", 1)[0] : null);
/** Whether `settings`, a project's roadmap, lets the command line `command` write it. */
export const roadmapTakesCommand = (settings, command) => typeof settings?.command === "string" && settings.command === commandNameOf(command);

/** The version a project's roadmap settings need: the field's own, its command's, or a word's of its `alone`. */
export const roadmapVersionFor = (roadmap) => Math.max(PROJECTS_FIELD_VERSIONS.roadmap, typeof roadmap?.command === "string" ? ROADMAP_COMMAND_VERSION : 1, ...(Array.isArray(roadmap?.alone) ? roadmap.alone : []).map((word) => ROADMAP_ALONE_VERSIONS[word] ?? 1));

/**
 * The version a file of `rows` (the projects as written, `{ id, name?, members, roadmap?, followUps?, council?, goal?, egress?, optOut?, taskKinds?, progress?, logins?, onlyLogins?, anySite? }`) needs: the LOWEST that expresses
 * them, 1 while no field needs more, and never above `PROJECTS_VERSION` (a table above this build's version is its own
 * bug, held by the table test). `version` is required in this file, so the writer always writes the number this
 * returns; it is a function rather than the constant so the file keeps the lowest version when the constant rises.
 */
export function projectsVersionFor(rows, { table = PROJECTS_FIELD_VERSIONS, supported = PROJECTS_VERSION } = {}) {
	const fields = new Set();
	for (const row of Array.isArray(rows) ? rows : []) {
		if (row !== null && typeof row === "object" && !Array.isArray(row)) for (const key of Object.keys(row)) fields.add(key);
	}
	// Issue #1240: a council's words have versions of their own (`COUNCIL_MODE_VERSIONS` and the mandate's), which a field's does not say.
	const councils = (Array.isArray(rows) ? rows : []).map((row) => (row?.council ? councilVersionFor(row.council) : 1));
	// Issue #1363: and so have the words of a roadmap's `alone`.
	const roadmaps = (Array.isArray(rows) ? rows : []).map((row) => (row?.roadmap ? roadmapVersionFor(row.roadmap) : 1));
	// Issue #1329: and those of `optOut`.
	const optOuts = (Array.isArray(rows) ? rows : []).map((row) => (row?.optOut ? optOutVersionFor(row.optOut) : 1));
	return Math.min(Math.max(neededVersion(fields, table), ...councils, ...roadmaps, ...optOuts), supported);
}

// Issue #1240: the stored form of a council, for the admin's writers, which rebuild an entry whole.
export { storedCouncil } from "./council-settings.mjs";
// Issue #1363: and of a goal.
export { storedGoal } from "./project-goal.mjs";
// Issue #1416: and of a project's own egress lists.
export { storedEgress } from "./egress-names.mjs";
// Issue #1876: and of its switch for any site.
export { storedAnySite } from "./egress-names.mjs";
// Issue #1572: and of the rules that say what its tasks are for.
export { storedTaskKinds } from "./task-kinds.mjs";
// Issue #1668: and of the parts and the labels of a repair.
export { storedProgress };
// Issue #1605: and of the logins it chose.
export { storedLogins } from "./login-choice.mjs";
// Issue #1778: and of the ones it is held to.
export { storedOnlyLogins } from "./login-limits.mjs";

// The id rule lives in an import-free module, so the run record can check an id without this module's graph.
export { PROJECT_ID_RE, RESERVED_PROJECT_IDS, isProjectId };

/** The longest `name` accepted, in UTF-16 code units. A display label, not a document. */
const NAME_MAX = 120;

/**
 * Parse, validate and normalize the projects file TEXT. Returns the normalized list: each project rebuilt as an
 * explicit `{ id, name, members }` literal (`name` null when absent, members in their stored spelling, unknown fields
 * dropped by the operator-file policy). Throws `configError` on anything malformed. `path` is for messages only.
 *
 * Members use the scope grammar of `parseScopeString` (issue #498):
 *   - a forge-qualified scope (`github:acme/web`), stored as `<kind>:<repo>`;
 *   - an absolute folder (`/srv/shop-tools`), stored resolved, the spelling `canonicalScope` gives a local job.
 * A bare `owner/name` is refused: it names that repo on every forge, and this file has no legacy to keep. A relative
 * folder, a drive path on a host where it is not absolute, `*` and globs are refused too: each would be a member no
 * job's scope can ever equal.
 *
 * Refused across the file: a duplicate id, a scope claimed by two projects (both ids named, one project per scope),
 * a scope listed twice in one project, and an empty `members`.
 *
 * A NAME, A GOAL'S NAME AND A ROADMAP'S GOALS HOLD NOTHING A PERSON CANNOT SEE (issue #1242): models read them. `write` is for a file about to be
 * written, and refuses such text by where it sits (`outOfSight`). A file that holds it already is read with those characters left
 * out, so that no worker stops over it, and `projectWordsUnseen` says where they are.
 */
export function parseProjects(text, path, { write = false } = {}) {
	try {
		return parseProjectsText(text, path, write);
	} catch (error) {
		// Every refusal ESCAPED at the source (PR #569's review): a folder member may hold a C1 or bidi character, and this
		// message reaches the worker's `projects_reload_invalid` log line, doctor and an admin tool's error. JSON quoting
		// keeps C0 visible but leaves C1, bidi and zero-width characters raw.
		if (error?.piDispatchConfig === true) error.message = escapeControls(error.message);
		throw error;
	}
}

/**
 * The characters `escapeControls` writes out, the SAME set the admin panel's `escapeInterpreted` escapes (PR #569's
 * second review; `admin/test/projects.test.mjs` compares the two over every code point): the controls (C0, DEL, C1),
 * every format character (bidi controls and isolates, zero-width and invisible ones, the tag block) but what shapes the
 * characters beside it (`SHAPING`: the two joiners and the variation selectors), the line and paragraph separators, every
 * blank that is not U+0020 but draws one column (the no-break and fixed-width spaces, U+2800), the Hangul fillers, and the
 * unassigned code points the terminal draws as nothing (U+2065, U+FFF0-U+FFF8, the special-purpose plane).
 * U+3000 is kept, as the panel keeps it: it draws two columns, an ordinary full-width space.
 */
const ESCAPED = new RegExp(`(?![${SHAPING}\\u3000])[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}\\p{Zs}\\u2800\\u115f\\u1160\\u3164\\uffa0\\u2065\\ufff0-\\ufff8\\u{e0000}-\\u{e0fff}]`, "gu");

/**
 * Text with the characters that change what a reader SEES written out as `\\u{XXXX}` (`ESCAPED`), U+0020 kept. For a
 * message about operator text that reaches a log line or a terminal. The worker's twin of the panel's
 * `escapeInterpreted`.
 */
export function escapeControls(text) {
	return String(text ?? "").replace(ESCAPED, (ch) => (ch === " " ? ch : `\\u{${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}}`));
}

/**
 * Where a projects file's own words hold a character nobody sees, as the file has them: `[{ id, field, character }]`, `field` `name`,
 * `goals` (its roadmap's), `goal` (its goal's name) or `part` (a part's name or its test), for the page to say. Empty for a file that does not read as one.
 */
export function projectWordsUnseen(text) {
	let rows;
	try { rows = JSON.parse(text)?.projects; } catch { return []; }
	return (Array.isArray(rows) ? rows : []).flatMap((row) => [["name", row?.name], ["goals", row?.roadmap?.goals], ["goal", row?.goal?.name], ...(Array.isArray(row?.progress?.parts) ? row.progress.parts : []).flatMap((part) => [["part", part?.name], ["part", part?.test]])].flatMap(([field, words]) => {
		const character = isProjectId(row?.id) && typeof words === "string" ? hiddenCharacter(words) : null;
		return character === null ? [] : [{ id: row.id, field, character }];
	}));
}

/** One of the file's free texts: refused for what nobody sees where it is about to be written, else read without it. */
function seen(text, what, path, write) {
	const why = write ? outOfSight(text) : null;
	if (why !== null) throw configError(`${what} ${what.endsWith("goals") ? "hold" : "holds"} ${why}: ${path}`);
	return withoutHidden(text);
}

function parseProjectsText(text, path, write) {
	let parsed;
	try {
		parsed = JSON.parse(text);
	} catch (error) {
		// Not the parser's own message: it quotes the file's text around the fault, and that text may be a `name`.
		const at = /position (\d+)/.exec(String(error?.message))?.[1];
		throw configError(`projects file is not valid JSON${at === undefined ? "" : ` (at character ${at})`}: ${path}`);
	}
	if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
		throw configError(`projects file must be an object with "version" and "projects": ${path}`);
	}
	const version = parsed.version;
	if (!Number.isInteger(version) || version < 1) {
		throw configError(`projects file must have "version": 1 or higher (an integer, 1 unless a field needs more): ${path}`);
	}
	if (version > PROJECTS_VERSION) {
		throw configError(`projects file written by a newer pi-dispatch (version ${version}; this build understands ${PROJECTS_VERSION}): ${path}`);
	}
	for (const key of Object.keys(parsed)) if (isMisplacedLimit(key)) throw configError(`projects file: top-level ${JSON.stringify(key)} has no place there: onlyLogins goes inside a project, and loginGroups at the top of the triggers file. A limit this file's readers drop lets another login pay: ${path}`);
	if (!Array.isArray(parsed.projects)) throw configError(`projects file must have a "projects" array: ${path}`);
	const projects = parsed.projects.map((entry, index) => normalizeProject(entry, index, path, write));
	// Issue #1309 part 3: an opt-out in a file that does not say it needs version 3 would be dropped by an older admin, which
	// reads the file as its own, and the paid follow-ups it stops would start again. Refused, as a triggers file is.
	const under = projects.findIndex((project) => project.followUps === false);
	if (under !== -1 && version < PROJECTS_FIELD_VERSIONS.followUps) throw configError(`project at index ${under} ("${projects[under].id}"): followUps needs "version": ${PROJECTS_FIELD_VERSIONS.followUps} in this file, so that an older console refuses the file rather than drop the field: ${path}`);
	// Issue #1240: the same for a council, whose caps and mandate an older admin would drop with it.
	const councilNeeds = (project) => (project.council === undefined ? 1 : Math.max(PROJECTS_FIELD_VERSIONS.council, councilVersionFor(project.council)));
	const council = projects.findIndex((project) => version < councilNeeds(project));
	if (council !== -1) throw configError(`project at index ${council} ("${projects[council].id}"): council needs "version": ${councilNeeds(projects[council])} in this file, so that an older console refuses the file rather than drop the block: ${path}`);
	// Issue #1363: and for a goal, and for a word of a roadmap's `alone` an older build does not know.
	const goal = projects.findIndex((project) => project.goal !== undefined);
	if (goal !== -1 && version < PROJECTS_FIELD_VERSIONS.goal) throw configError(`project at index ${goal} ("${projects[goal].id}"): goal needs "version": ${PROJECTS_FIELD_VERSIONS.goal} in this file, so that an older console refuses the file rather than drop the field: ${path}`);
	// Issue #1848: and for the command that may write a roadmap.
	const commanded = projects.findIndex((project) => typeof project.roadmap?.command === "string");
	if (commanded !== -1 && version < ROADMAP_COMMAND_VERSION) throw configError(`project at index ${commanded} ("${projects[commanded].id}") roadmap: command needs "version": ${ROADMAP_COMMAND_VERSION} in this file, so that an older release refuses the file rather than drop the field: ${path}`);
	const wide = projects.findIndex((project) => (project.roadmap?.alone ?? []).some((word) => (ROADMAP_ALONE_VERSIONS[word] ?? 1) > version));
	if (wide !== -1) throw configError(`project at index ${wide} ("${projects[wide].id}") roadmap: alone needs "version": ${roadmapVersionFor(projects[wide].roadmap)} in this file for ${projects[wide].roadmap.alone.filter((word) => Object.hasOwn(ROADMAP_ALONE_VERSIONS, word)).join(", ")}, so that an older build says the file is newer than it: ${path}`);
	// Issue #1416: the same for a project's egress lists: a block an older build does not know is a host that opens again.
	const listed = projects.findIndex((project) => project.egress !== undefined);
	if (listed !== -1 && version < PROJECTS_FIELD_VERSIONS.egress) throw configError(`project at index ${listed} ("${projects[listed].id}"): egress needs "version": ${PROJECTS_FIELD_VERSIONS.egress} in this file, so that an older release refuses the file rather than run its jobs without the lists: ${path}`);
	const kept = projects.findIndex((project) => project.optOut !== undefined && version < optOutVersionFor(project.optOut));
	if (kept !== -1) throw configError(`project at index ${kept} ("${projects[kept].id}"): optOut needs "version": ${optOutVersionFor(projects[kept].optOut)} in this file, so that an older console refuses the file rather than drop the field: ${path}`);
	const sorted = projects.findIndex((project) => project.taskKinds !== undefined);
	if (sorted !== -1 && version < PROJECTS_FIELD_VERSIONS.taskKinds) throw configError(`project at index ${sorted} ("${projects[sorted].id}"): taskKinds needs "version": ${PROJECTS_FIELD_VERSIONS.taskKinds} in this file, so that an older console refuses the file rather than dropping the rules on its next write: ${path}`);
	// Issue #1668: and for its parts.
	const parted = projects.findIndex((project) => project.progress !== undefined);
	if (parted !== -1 && version < PROJECTS_FIELD_VERSIONS.progress) throw configError(`project at index ${parted} ("${projects[parted].id}"): progress needs "version": ${PROJECTS_FIELD_VERSIONS.progress} in this file, so that an older console refuses the file rather than dropping the parts on its next write: ${path}`);
	// Issue #1605: and for the logins a project chose: a build that does not know the field has another person's plan pay.
	const chose = projects.findIndex((project) => project.logins !== undefined);
	if (chose !== -1 && version < PROJECTS_FIELD_VERSIONS.logins) throw configError(`project at index ${chose} ("${projects[chose].id}"): logins needs "version": ${PROJECTS_FIELD_VERSIONS.logins} in this file, so that an older release refuses the file rather than run its jobs on another login: ${path}`);
	// Issue #1778: and for the ones it is held to.
	const held = projects.findIndex((project) => project.onlyLogins !== undefined);
	if (held !== -1 && version < PROJECTS_FIELD_VERSIONS.onlyLogins) throw configError(`project at index ${held} ("${projects[held].id}"): onlyLogins needs "version": ${PROJECTS_FIELD_VERSIONS.onlyLogins} in this file, so that an older release refuses the file rather than let another login pay: ${path}`);
	// Issue #1876: and for any site.
	const open = projects.findIndex((project) => project.anySite !== undefined);
	if (open !== -1 && version < PROJECTS_FIELD_VERSIONS.anySite) throw configError(`project at index ${open} ("${projects[open].id}"): anySite needs "version": ${PROJECTS_FIELD_VERSIONS.anySite} in this file, so that an older release refuses the file rather than drop the field: ${path}`);
	const ids = new Map();
	const owners = new Map();
	projects.forEach((project, index) => {
		if (ids.has(project.id)) {
			throw configError(`project at index ${index}: duplicate id "${project.id}" (first at index ${ids.get(project.id)}): ${path}`);
		}
		ids.set(project.id, index);
		for (const member of project.members) {
			const owner = owners.get(member);
			// One project per scope: a job in two projects would have two project ledgers and an unclear refusal.
			if (owner !== undefined) {
				throw configError(`project at index ${index}: ${JSON.stringify(member)} is claimed by both "${owner}" and "${project.id}" (a scope belongs to one project): ${path}`);
			}
			owners.set(member, project.id);
		}
	});
	return projects;
}

function normalizeProject(entry, index, path, write) {
	const at = `project at index ${index}`;
	if (entry === null || typeof entry !== "object" || Array.isArray(entry)) throw configError(`${at}: must be an object: ${path}`);
	if (!isProjectId(entry.id)) {
		throw configError(`${at}: id must match ${PROJECT_ID_RE.source} (lowercase letters, digits and "-", 1 to 32 characters, starting with a letter or digit): ${path}`);
	}
	const id = entry.id;
	let name = null;
	if (entry.name !== undefined && entry.name !== null) {
		// The name's own text is never echoed: it is free text, and this message can reach a log line.
		if (typeof entry.name !== "string" || entry.name.trim() === "" || entry.name.length > NAME_MAX || /[\u0000-\u001f\u007f]/.test(entry.name)) {
			throw configError(`${at} ("${id}"): name, when given, must be a string of 1 to ${NAME_MAX} characters with no control characters: ${path}`);
		}
		// One that is nothing but what nobody sees is no name.
		name = seen(entry.name, `${at} ("${id}"): name`, path, write).trim() || null;
	}
	if (!Array.isArray(entry.members) || entry.members.length === 0) {
		throw configError(`${at} ("${id}"): members must be a non-empty array of scopes (github:owner/name or an absolute folder): ${path}`);
	}
	const members = [];
	entry.members.forEach((raw, m) => {
		const member = normalizeMember(raw, `${at} ("${id}") member ${m}`, path);
		if (members.includes(member)) throw configError(`${at} ("${id}") member ${m}: ${JSON.stringify(member)} is listed twice: ${path}`);
		members.push(member);
	});
	const roadmap = entry.roadmap === undefined ? null : parseRoadmapSettings(entry.roadmap, `${at} ("${id}") roadmap`, path, { write });
	const followUps = parseFollowUpsOptOut(entry, `${at} ("${id}")`, path);
	const council = parseCouncil(entry, `${at} ("${id}")`, path);
	const goal = parseProjectGoal(entry, `${at} ("${id}")`, path, { write });
	const egress = parseEgress(entry, `${at} ("${id}")`, path);
	const anySite = parseProjectAnySite(entry, `${at} ("${id}")`, path);
	const optOut = parseOptOut(entry, `${at} ("${id}")`, path);
	const taskKinds = parseTaskKinds(entry, `${at} ("${id}")`, path);
	const progress = parseProgress(entry, `${at} ("${id}")`, path, { write, members });
	const logins = parseProjectLogins(entry, `${at} ("${id}")`, path);
	const onlyLogins = parseProjectOnlyLogins(entry, logins, `${at} ("${id}")`, path);
	return { id, name, members, ...(roadmap !== null && { roadmap }), ...(followUps === false && { followUps }), ...(council !== null && { council }), ...(goal !== null && { goal }), ...(egress !== null && { egress }), ...(optOut.length > 0 && { optOut }), ...(taskKinds.length > 0 && { taskKinds }), ...(progress !== null && { progress }), ...(logins !== null && { logins }), ...(onlyLogins !== null && { onlyLogins }), ...(anySite !== null && { anySite }) };
}

/** The logins a project's work runs on (issue #1605, login-choice.mjs), or null where it chooses none and each host's default pays. */
function parseProjectLogins(entry, at, path) {
	for (const key of Object.keys(entry)) if (isLoginsNearMiss(key)) throw configError(`${at}: ${key} is not a field: did you mean "logins", with a provider and the id of its login in it? A choice this file's readers drop has another login pay, so a near miss is refused: ${path}`);
	return entry.logins === undefined ? null : parseLogins(entry.logins, `${at} logins`, path);
}

/** The logins a project's work is held to (issue #1778, login-limits.mjs), or null where the machine's list of next logins decides. */
function parseProjectOnlyLogins(entry, logins, at, path) {
	for (const key of Object.keys(entry)) if (isOnlyLoginsNearMiss(key)) throw configError(`${at}: ${key} is not a field: did you mean "onlyLogins", with a provider and true or the name of a group in it? A limit this file's readers drop lets another login pay, so a near miss is refused: ${path}`);
	return entry.onlyLogins === undefined ? null : parseOnlyLogins(entry.onlyLogins, logins, `${at} onlyLogins`, path);
}

/**
 * A project's own egress lists (issue #1416, egress-names.mjs): `egress: { allow?, block? }`, up to 32 host names each, or null
 * where it has none. A near miss of the key is refused, since a dropped list leaves a blocked host open while the file reads as
 * though it were shut.
 */
function parseEgress(entry, at, path) {
	for (const key of Object.keys(entry)) if (isEgressNearMiss(key)) throw configError(`${at}: ${key} is not a field: did you mean "egress", with "allow" and "block" in it? A list this file's readers drop is one no job is held to, so a near miss is refused: ${path}`);
	return entry.egress === undefined ? null : parseEgressBlock(entry.egress, `${at} egress`, path);
}

/** Whether a project's jobs may reach any public site (issue #1876, egress-names.mjs), `{ since?, by? }`, or null where that is off. */
function parseProjectAnySite(entry, at, path) {
	for (const key of Object.keys(entry)) if (isAnySiteNearMiss(key)) throw configError(`${at}: ${key} is not a field: did you mean "anySite"? ${path}`);
	return entry.anySite === undefined ? null : parseAnySite(entry.anySite, `${at} anySite`, path);
}

/**
 * A project's opt-out of follow-ups (issue #1309 part 3): `followUps: false` turns them off for every trigger that runs on one
 * of its members, whatever the trigger says. They are on for every project that does not say so, so `true` is the same
 * as absent and is stored as absent. Any other value refuses the file, and so does a near miss of the key, which the
 * operator-file policy would drop while the file reads as though nothing is paid for.
 */
function parseFollowUpsOptOut(entry, at, path) {
	for (const key of Object.keys(entry)) {
		if (key !== "followUps" && ["followup", "followups"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw configError(`${at}: ${key} is not a field: did you mean "followUps"? Follow-ups are on when that field is absent, so a near miss is refused rather than dropped: ${path}`);
	}
	if (entry.followUps === undefined) return undefined;
	if (typeof entry.followUps !== "boolean") throw configError(`${at}: followUps must be true or false: ${path}`);
	return entry.followUps;
}

/**
 * A project's council (issue #1240, council-settings.mjs), or null where it has none. A near miss of the key is refused, since
 * the operator-file policy would drop it and the project would have no council while its file reads as though it has.
 */
function parseCouncil(entry, at, path) {
	for (const key of Object.keys(entry)) {
		if (key !== "council" && ["council", "councils"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw configError(`${at}: ${key} is not a field: did you mean "council"? A project without that field has no council, so a near miss is refused rather than dropped: ${path}`);
	}
	return entry.council === undefined ? null : parseCouncilSettings(entry.council, `${at} council`, path);
}

/** What a project turns off (issue #1315), `optOut`: words of `PROJECT_OPT_OUTS`, each once. An empty list is stored as none, and any other word refuses the file. */
function parseOptOut(entry, at, path) {
	for (const key of Object.keys(entry)) {
		if (key !== "optOut" && ["optout", "optouts", "optsout", "optedout"].includes(key.replace(/[^a-z0-9]/gi, "").toLowerCase())) throw configError(`${at}: ${key} is not a field: did you mean "optOut"? Without that field what it turns off is on, so a near miss is refused rather than ignored: ${path}`);
	}
	if (entry.optOut === undefined) return [];
	if (!Array.isArray(entry.optOut) || entry.optOut.some((word) => !PROJECT_OPT_OUTS.includes(word)) || new Set(entry.optOut).size !== entry.optOut.length) throw configError(`${at}: optOut must be a list of ${PROJECT_OPT_OUTS.join(", ")}, each once: ${path}`);
	return [...entry.optOut];
}

/** Whether the project with this id has the word in its `optOut` (issue #1311). A job of no project opts out of nothing. */
export function projectOptsOut(id, word, projects) {
	return id !== null && (Array.isArray(projects) ? projects : []).some((project) => project?.id === id && project.optOut?.includes(word) === true);
}

/**
 * The project that keeps Back to shadow for a person on a trigger's merge grant (issue #1315), by its id, or null. A schedule serves the repository it
 * names; any other trigger every repository of its forge that sends its events, or the one it names, so any project with one of those speaks for it.
 */
export function mergeShadowKeptBy(entry, projects) {
	const kind = String(entry?.run?.kind ?? "").toLowerCase();
	const repo = [entry?.run?.repository, entry?.on?.repository].find((r) => typeof r === "string") ?? null;
	const serves = (member) => (repo === null ? member.startsWith(`${kind}:`) : member === `${kind}:${repo.toLowerCase()}`);
	return (Array.isArray(projects) ? projects : []).find((p) => p?.optOut?.includes("merge-shadow") && (p.members ?? []).some((m) => serves(String(m).toLowerCase())))?.id ?? null;
}

/**
 * Whether the project `job` belongs to opted out of follow-ups. A repository of no project has none to opt out. Compared
 * without case, unlike `projectOf`: every forge here reads a repository's path so, and a member spelled another way than the
 * webhook spells it must not be the reason a job the operator turned off is paid for.
 */
export function followUpsOptedOut(job, projects) {
	const scope = memberScopeOf(job)?.toLowerCase();
	return (Array.isArray(projects) ? projects : []).some((p) => p?.followUps === false && typeof scope === "string" && Array.isArray(p.members) && p.members.some((m) => String(m).toLowerCase() === scope));
}

/**
 * The members that `before`'s projects opted out of follow-ups and no project of `after` does (issue #1309): where they go back to
 * their jobs, paid, once `after` is the file. Read by the same rule as `followUpsOptedOut`, without case. The one answer to
 * whether a write ends an opt-out, for every writer of the file: a member dropped, moved or spelled as another, a project
 * deleted, the switch itself.
 */
export function followUpsBackOn(before, after) {
	const optedOut = (projects) => (Array.isArray(projects) ? projects : []).filter((p) => p?.followUps === false && Array.isArray(p.members)).flatMap((p) => p.members.map(String));
	const still = new Set(optedOut(after).map((member) => member.toLowerCase()));
	return optedOut(before).filter((member) => !still.has(member.toLowerCase()));
}

/**
 * The members whose project kept Back to shadow for a person (issue #1315, `optOut`) in `before` and that no project keeps it for in `after`: a member moved out,
 * a project deleted. An agent may then put their merging back in shadow by itself.
 */
export function mergeShadowFreed(before, after) {
	const kept = (projects) => (Array.isArray(projects) ? projects : []).filter((p) => p?.optOut?.includes("merge-shadow") && Array.isArray(p.members)).flatMap((p) => p.members.map(String));
	const still = new Set(kept(after).map((member) => member.toLowerCase()));
	return kept(before).filter((member) => !still.has(member.toLowerCase()));
}

/**
 * A project's roadmap settings (issue #1254, `INT-PROJECTS-FILE-CONTRACT`): `mode` (off, advise, keep or drive),
 * `goals` (the person's own words, at most 600 characters, new lines allowed and no other control character), `hour`
 * (the daily update's UTC hour), `nowLimit` (1 to 10, default 2), `movesPerUpdate` (0 to 20 moves from one lane to
 * another an update may make alone, default 3) and `alone` (what keep mode changes alone, of `ROADMAP_SETTING_ALONE`;
 * reorder, next-later and add-later where it is absent). `into-now` and `out-of-now` go together or not at all: a flow that
 * could only fill Now would stop at its limit, and one that could only empty it would. `command` (issue #1848) names the one command of the
 * deployment that may write it beside a flow, absent for none; a person writes it in the file, and no tool does. Any other key refuses the file; an absent one takes its default (`ROADMAP_DEFAULTS`). Goals are never
 * echoed in a refusal: they are free text.
 */
export function parseRoadmapSettings(raw, at, path, { write = false } = {}) {
	if (raw === null || typeof raw !== "object" || Array.isArray(raw)) throw configError(`${at}: must be an object: ${path}`);
	const known = new Set(["mode", "goals", "hour", "nowLimit", "movesPerUpdate", "alone", "command"]);
	for (const key of Object.keys(raw)) if (!known.has(key)) throw configError(`${at}: unknown key ${JSON.stringify(key).slice(0, 40)} (roadmap takes ${[...known].join(", ")}): ${path}`);
	if (!ROADMAP_SETTING_MODES.includes(raw.mode)) throw configError(`${at}: mode must be one of ${ROADMAP_SETTING_MODES.join(", ")}: ${path}`);
	const out = { ...ROADMAP_DEFAULTS, mode: raw.mode };
	if (raw.goals !== undefined && raw.goals !== null) {
		if (typeof raw.goals !== "string" || raw.goals.trim() === "" || raw.goals.length > ROADMAP_GOALS_MAX || /[\u0000-\u0009\u000b-\u001f\u007f]/.test(raw.goals)) throw configError(`${at}: goals, when given, must be 1 to ${ROADMAP_GOALS_MAX} characters with no control character but a new line: ${path}`);
		const goals = seen(raw.goals, `${at}: goals`, path, write);
		out.goals = goals.trim() === "" ? null : goals;
	}
	const int = (key, lo, hi) => {
		if (raw[key] === undefined || raw[key] === null) return;
		if (!Number.isSafeInteger(raw[key]) || raw[key] < lo || raw[key] > hi) throw configError(`${at}: ${key} must be a whole number from ${lo} to ${hi}: ${path}`);
		out[key] = raw[key];
	};
	int("hour", 0, 23);
	int("nowLimit", 1, 10);
	int("movesPerUpdate", 0, 20);
	if (raw.alone !== undefined) {
		if (!Array.isArray(raw.alone) || raw.alone.some((k) => !ROADMAP_SETTING_ALONE.includes(k)) || new Set(raw.alone).size !== raw.alone.length) throw configError(`${at}: alone must list each of ${ROADMAP_SETTING_ALONE.join(", ")} at most once: ${path}`);
		const half = ROADMAP_ALONE_NOW.filter((k) => raw.alone.includes(k));
		if (half.length === 1) throw configError(`${at}: alone lists ${half[0]} without ${ROADMAP_ALONE_NOW.find((k) => k !== half[0])}; the two go together: ${path}`);
		out.alone = Object.freeze([...raw.alone]);
	}
	if (raw.command !== undefined) {
		if (typeof raw.command !== "string" || !ROADMAP_COMMAND_RE.test(raw.command)) throw configError(`${at}: command must be the name of one command, 1 to 64 letters, digits, ".", "_" or "-", with no "/" and no arguments: ${path}`);
		out.command = raw.command;
	}
	return Object.freeze(out);
}

/**
 * A project's roadmap settings as the file stores them (issue #1254): every set field, no null, so a writer that rebuilds
 * a project entry (the console's) carries them whole, and a file it writes reads back to the same settings.
 */
export function storedRoadmap(r) {
	if (r === null || typeof r !== "object") return undefined;
	return {
		mode: r.mode,
		...(typeof r.goals === "string" && { goals: r.goals }),
		...(Number.isSafeInteger(r.hour) && { hour: r.hour }),
		...(Number.isSafeInteger(r.nowLimit) && { nowLimit: r.nowLimit }),
		...(Number.isSafeInteger(r.movesPerUpdate) && { movesPerUpdate: r.movesPerUpdate }),
		...(Array.isArray(r.alone) && { alone: [...r.alone] }),
		...(typeof r.command === "string" && { command: r.command }),
	};
}

/** One member, in its stored spelling, or the refusal naming where it sits. */
function normalizeMember(raw, at, path) {
	if (typeof raw !== "string" || raw.trim() === "") throw configError(`${at}: must be a non-empty string: ${path}`);
	const trimmed = raw.trim().normalize("NFC");
	if (trimmed.includes("*")) throw configError(`${at}: members match exactly; a scope containing "*" is refused (no globs): ${path}`);
	let form;
	try {
		form = parseScopeString(trimmed);
	} catch (error) {
		throw configError(`${at}: ${error.message}: ${path}`);
	}
	if (form.type === "qualified") return `${form.kind}:${form.repo}`;
	if (form.type === "bare") {
		throw configError(`${at}: ${JSON.stringify(trimmed)} is a bare repo, which names that repo on every forge; write it with its forge, such as github:${trimmed}, or give an absolute folder: ${path}`);
	}
	// `local`: platform-native isAbsolute, so a drive path on a POSIX host is refused rather than kept as a member no
	// job here can have (scoped limits keep such a row verbatim and inert; a new file need not).
	if (!isAbsolute(trimmed)) throw configError(`${at}: ${JSON.stringify(trimmed)} is not an absolute path on this host: ${path}`);
	return resolve(trimmed);
}

/**
 * Load and validate the projects file named by `config.projectsFile`. Returns `[]` when it is unset (no projects, a
 * valid deployment). An empty string is a value, so it reaches `existsSync` and is refused, as the scoped-limits key's
 * is. `readFileSync`/`existsSync` are injectable for tests.
 */
export function loadProjects(config, { readFileSync = fsReadFileSync, existsSync = fsExistsSync } = {}) {
	const path = config.projectsFile;
	if (path === null || path === undefined) return [];
	if (!existsSync(path)) throw configError(`projects file does not exist: ${escapeControls(path)}`);
	return parseProjects(readFileSync(path, "utf8"), path);
}

/**
 * The id of the project this job belongs to, or null. `job` is job data (`kind`, `repo`, `folder`). A forge job is
 * matched by its forge-qualified scope (`github:acme/web`), never by its bare repo, so a GitHub job and a Forgejo job
 * for `acme/web` can sit in different projects. A local job is matched by its resolved folder (`canonicalScope`), the
 * spelling a member is stored in, so `/srv/shop-tools/` matches the member `/srv/shop-tools`.
 */
export function projectOf(job, projects) {
	if (!Array.isArray(projects) || projects.length === 0) return null;
	const scope = memberScopeOf(job);
	if (typeof scope !== "string" || scope === "") return null;
	for (const project of projects) {
		if (Array.isArray(project?.members) && project.members.includes(scope)) return project.id;
	}
	return null;
}

/**
 * The scope a job is matched to a member by (`projectOf`): its forge-qualified scope, or for a local job its resolved
 * folder. When `projectOf` found a project, this IS the member it matched, in the stored spelling a priorities plan
 * names by `scopeRef` (issue #504 part B), so the repo share a plan gave it needs no second matching rule.
 */
export function memberScopeOf(job) {
	return job?.kind === "local" ? canonicalScope(job) : qualifiedScopeOf(job);
}

/**
 * What `fpProjects` hashes (issue #499 part C, INT-HOST-REGISTRY-CONTRACT), exported so a test can read it: one entry
 * per project, sorted by id, as `{ id, members }` where `members` is the sorted 16-hex hash of each member. Never a
 * `name`, which is free text, and never a member in clear: a folder member is a host path and a repo member a
 * repository name, and the registry's content rule keeps both out of a Valkey value, even inside a digest's input.
 * The id is charset-checked operator text, the same admissibility a run record gives it.
 *
 * Membership is what the comparison is about: two hosts that put one scope in two projects, or a scope in a project on
 * one host and in none on the other, record different projects and count the scope against different project rows.
 * A `name` decides nothing, so renaming the display text on one host is not a disagreement. An opt-out of follow-ups
 * (issue #1309 part 3) does: a host whose file lacks it would start the paid jobs the other host's file stops. It is in the
 * input only where it is set, so every fleet that opts out of nothing keeps the fingerprint it had. A council that is on
 * (issue #1240) is in it the same way, as its settings' digest: a council asked on one host and picked up on another with other
 * settings ends as `request-changed`, and doctor then names why. Its notes are a person's words, and only their digest leaves.
 * A project's egress lists (issue #1416) are in it as a digest: two hosts whose lists differ open different hosts to the same job.
 * So is its switch for any site (issue #1876), without when and by whom, which open nothing.
 * Its `optOut` (issue #1315) is not: only the console reads it, off its own file, and no worker decides anything by it.
 * So are the logins it chose (issue #1605): two hosts that differ in them have different people pay for the same job.
 * And its parts (issue #1668), as a digest: a host with others tests and counts another product.
 */
export function projectsFingerprintInput(projects) {
	return (Array.isArray(projects) ? projects : [])
		.filter((p) => isProjectId(p?.id))
		.map((p) => ({ id: p.id, members: (Array.isArray(p.members) ? p.members : []).map((m) => hash16(String(m))).sort(), ...(p.followUps === false && { followUps: false }), ...(councilOn(p.council) && { council: councilSettingsDigest(p.council) }), ...(p.egress !== undefined && { egress: hash16(JSON.stringify([[...(p.egress.allow ?? [])].sort(), [...(p.egress.block ?? [])].sort()])) }), ...(p.anySite !== undefined && { anySite: true }), ...(p.logins !== undefined && { logins: hash16(JSON.stringify(Object.entries(p.logins).sort())) }), ...(p.progress !== undefined && { progress: hash16(JSON.stringify(storedProgress(p.progress))) }) }))
		.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * The 16-hex fingerprint `fpProjects` of a host's live projects (`fingerprint.mjs`). It never abstains: a host with no
 * projects file publishes the fingerprint of no projects, because a host that puts a repo in no project while a peer
 * puts it in one is the disagreement worth seeing.
 */
export function projectsFingerprint(projects) {
	return fingerprint(projectsFingerprintInput(projects));
}

/** The fingerprint of no projects: how a reader tells whether projects are in use anywhere on the fleet. */
export const EMPTY_PROJECTS_FINGERPRINT = projectsFingerprint([]);
