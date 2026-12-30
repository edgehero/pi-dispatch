/**
 * A starter (issue #1193): a folder that sets up a kind of work in one Confirm. `starters/<name>/` holds:
 *
 *   starter.json   what it adds: its triggers (as parts a person may leave out), its desk residents, its roles and a
 *                  small day cap, with closed placeholders the apply fills in;
 *   README.md      what it does, a typical day's cost, what it needs from you, and what outside tools to connect;
 *   skills/<flow>/SKILL.md   its flows, copied to `<startersDir>/<name>/skills` and named by each trigger's skillsDir;
 *   desk/<skill>/SKILL.md    its desks' instructions, mounted read-only into a desk resident at /starter.
 *
 * A starter carries instructions, roles and caps, never authority: every field it may set is on a closed allowlist
 * (`STARTER_TRIGGER_RUN_FIELDS`, `STARTER_RESIDENT_FIELDS`), a model is always a role (`role:strong`), and a resident's
 * command is always a desk's. Anything else is refused, for a built-in starter and an outside one alike, so a starter
 * from a folder or a pinned repository can never widen what a job may do (merge, reach a host, hold a secret, run a
 * command). Pure, apart from the folder reads in `readStarterFolder`.
 */
import { createHash } from "node:crypto";
import * as nodeFs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { residentNameProblem } from "./container-names.mjs";
import { noLimitRefusal } from "./no-limit.mjs";
import { HEALTH_FORGES, normalizeWatchSources, watchDurationMs } from "./watch-contract.mjs";

export const STARTER_FORMAT_VERSION = 1;
/**
 * The ledger an apply leaves in `starters/<name>/` (`INT-STARTER-LEDGER`), the console's alone. Version 2 (issue #1324) adds
 * what was written: each file's sha256 (`files`), one digest over them (`filesDigest`), the release or the commit it came
 * from, and each entry as written (`entries`). A version 1 ledger still reads, and its Undo is as it was.
 */
export const STARTER_LEDGER_FILE = "applied.json";
export const STARTER_LEDGER_VERSION = 2;
/** A file's digest: the sha256 of its bytes, as `sha256sum` prints it. */
export const starterFileDigestOf = (text) => createHash("sha256").update(String(text), "utf8").digest("hex");
/** A starter's files as a ledger lists them: `[{ path, sha256 }]`, sorted by path. Takes `{ path, text }` or `{ path, sha256 }`. */
export function starterFilesOf(files) {
	return files.map((f) => ({ path: f.path, sha256: typeof f.sha256 === "string" ? f.sha256 : starterFileDigestOf(f.text) })).sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
/**
 * One digest over a starter's files: the sha256 of the lines `<sha256>  <path>` in path order, each ending in a newline. It
 * is what `sha256sum` prints for the files in that order, piped to `sha256sum` once more, so a person can check a copy by
 * hand (docs/starters.md), and two people who read the same files read the same digest. Paths are ASCII by the format's
 * rule, so the order is the same in every locale's byte order. Written `sha256:<hex>`.
 */
export function starterFilesDigestOf(files) {
	const lines = starterFilesOf(files).map((f) => `${f.sha256}  ${f.path}\n`).join("");
	return `sha256:${createHash("sha256").update(lines, "utf8").digest("hex")}`;
}
export const STARTER_FILES_DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
export const STARTER_NAME_RE = /^[a-z][a-z0-9-]{1,23}$/;
export const STARTER_PART_KEY_RE = /^[a-z](?:[a-z0-9-]{0,30}[a-z0-9])?$/;
export const STARTER_SKILL_RE = /^[a-z][a-z0-9-]{0,63}$/;
/** The roles a starter may name, and what each is for. `explorer` takes cheap's candidates unless mapped. */
export const STARTER_ROLES = Object.freeze(["strong", "cheap", "explorer"]);
/** The closed placeholders, each inside a string only. Any other `{{` refuses the starter. */
export const STARTER_PLACEHOLDERS = Object.freeze(["forge", "repo", "folder", "skillsDir", "starter", "project"]);
/** The `run` fields a starter's trigger may set. */
export const STARTER_TRIGGER_RUN_FIELDS = Object.freeze(["kind", "flow", "task", "skillsDir", "model", "maxTurns", "maxCostUsd", "folder", "repository", "progress", "statusComment", "awaitInput", "onlyWhenOff"]);
/**
 * What a starter may measure (issue #1626): `health`, one block of the file, which its apply turns into one health source and one
 * rule that keeps an issue per target that is off. Never a probe: that is a command of the host. `health` is the key a person
 * leaves it out by, so no part and no desk may be named so.
 */
export const STARTER_HEALTH_KEY = "health";
/** Why a part is not there when the person who asked left it out. */
export const STARTER_LEFT_OUT = "you left it out";
/** What a list of what is left out calls a desk, where a part has the same name (issue #1762). */
export const deskAlone = (desk) => `desk:${desk}`;
export const STARTER_HEALTH_MEASURES = Object.freeze(["ci-red-hours", "open-items", "oldest-open-days"]);
const HEALTH_FIELDS = Object.freeze(["where", "forges", "intervalMinutes", "closeAfter", "targets"]);
/** The resident fields a starter's desk may set; image, folder, worker, venue and egress are the apply's. */
export const STARTER_RESIDENT_FIELDS = Object.freeze(["purpose", "command", "models", "dayHoldUsd", "reads", "pages", "heartbeat", "restart", "memory", "cpus"]);
export const STARTER_LIMITS = Object.freeze({ parts: 16, residents: 4, skills: 24, files: 200, bytes: 1024 * 1024, fileBytes: 256 * 1024 });
const TOP_FIELDS = Object.freeze(["version", "name", "label", "summary", "does", "typicalDayUsd", "cap", "roles", "where", "needs", "inputs", "egressNeeds", "parts", "residents", "health"]);
const WHERE = Object.freeze(["repo", "folder", "any"]);
export const STARTER_FORGES = Object.freeze(["github", "gitlab", "forgejo", "azure"]);
const USD_RE = /^(0|[1-9][0-9]{0,4})(\.[0-9]{1,2})?$/;
/**
 * A desk's command, `/desk <skill>[ every=<minutes>]`, as the job image's runner takes it (`parseDeskArgs`,
 * image/runner/src/desk.mjs): the skill 1 to 64 of a-z, 0-9 and -, starting with a letter, and `every` 10 to 1440
 * minutes. The ONE rule the worker judges a desk by, the starter format's and the residents loader's alike (and the
 * console's for a chat proposal), so an entry that loads is one whose container runs: a desk the runner refuses exits
 * `command-error` at every start. The worker cannot import the image's runner; `worker/test/starters.test.mjs` pins these
 * to the runner's own bound and runs both over the same commands.
 */
export const DESK_EVERY_MIN = 10;
export const DESK_EVERY_MAX = 1440;
const DESK_COMMAND_RE = /^\/desk ([a-z][a-z0-9-]{0,63})(?: every=([1-9][0-9]{0,3}))?$/;

/** Whether `command` is a desk's at all: `/desk`, alone or with arguments, which only the desk's own rule may judge. */
export const isDeskCommand = (command) => typeof command === "string" && (command === "/desk" || command.startsWith("/desk "));

/** Why `command` is not a desk's command the runner runs, in words naming the rule, or null where it is. */
export function deskCommandProblem(command) {
	const m = typeof command === "string" ? DESK_COMMAND_RE.exec(command) : null;
	if (m === null) return "a desk's command is /desk <skill> [every=<minutes>], the skill 1 to 64 of a-z, 0-9 and -, starting with a letter";
	if (m[2] !== undefined && (Number(m[2]) < DESK_EVERY_MIN || Number(m[2]) > DESK_EVERY_MAX)) return `a desk's every is ${DESK_EVERY_MIN} to ${DESK_EVERY_MAX} minutes, and every=${m[2]} is outside it`;
	return null;
}

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const fail = (msg) => {
	throw Object.assign(new Error(`starter: ${msg}`), { starterInvalid: true });
};
const strings = (list, max, what) => {
	if (!Array.isArray(list) || list.length > max || list.some((s) => typeof s !== "string" || s.length === 0 || s.length > 300)) fail(`${what} must be at most ${max} short strings`);
	return [...list];
};

/** Every placeholder a string names, and whether any `{{` is not one of the closed set. */
function placeholdersIn(value, out = new Set()) {
	if (typeof value === "string") {
		for (const m of value.matchAll(/\{\{([^}]*)\}\}/g)) {
			if (!STARTER_PLACEHOLDERS.includes(m[1])) fail(`unknown placeholder {{${m[1]}}}`);
			out.add(m[1]);
		}
		if (value.replace(/\{\{(forge|repo|folder|skillsDir|starter|project)\}\}/g, "").includes("{{")) fail("a stray {{ in a value");
	} else if (Array.isArray(value)) for (const v of value) placeholdersIn(v, out);
	else if (plain(value)) for (const v of Object.values(value)) placeholdersIn(v, out);
	return out;
}

function validRole(model, at) {
	if (typeof model !== "string" || !/^role:(strong|cheap|explorer)$/.test(model)) fail(`${at}: a model is a role (role:strong, role:cheap or role:explorer), never a model`);
}

/** A starter's `health` block, held to its own closed fields and then to the health source's own rules. Its targets' ids. */
function validateHealth(health) {
	if (health === undefined) return new Set();
	if (!plain(health) || Object.keys(health).some((k) => !HEALTH_FIELDS.includes(k))) fail(`health is { ${HEALTH_FIELDS.join(", ")} }`);
	if (health.where !== "repo") fail("health: where is repo, since what it measures is a repository's");
	if (!Array.isArray(health.forges) || health.forges.length === 0 || health.forges.some((f) => !HEALTH_FORGES.includes(f))) fail(`health: forges are ${HEALTH_FORGES.join(", ")}`);
	if (!Array.isArray(health.targets)) fail("health: targets is a list");
	for (const target of health.targets) {
		if (!plain(target) || !STARTER_HEALTH_MEASURES.includes(target.measure)) fail(`health: a target measures ${STARTER_HEALTH_MEASURES.join(", ")}`);
		if (target.repo !== "{{forge}}:{{repo}}") fail("health: a target's repo is {{forge}}:{{repo}}");
		if (Object.entries(target).some(([k, v]) => k !== "repo" && typeof v === "string" && v.includes("{{"))) fail("health: a target names no placeholder but its repo");
	}
	try {
		if (watchDurationMs(health.closeAfter) <= 0) throw new Error("closeAfter is a time such as 6h");
		for (const forge of health.forges) normalizeWatchSources({ health: { project: "health", health: { intervalMinutes: health.intervalMinutes, targets: fillPlaceholders(health.targets, { forge, repo: "owner/name" }) } } });
	} catch (error) {
		fail(`health: ${String(error?.message ?? "it is not one a health source takes").slice(0, 300)}`);
	}
	return new Set(health.targets.map((t) => t.id));
}

/** The starter's own document, checked against the format and the allowlists. Returns a frozen copy, or throws. */
export function validateStarter(doc) {
	if (!plain(doc)) fail("starter.json is an object");
	const unknown = Object.keys(doc).filter((k) => !TOP_FIELDS.includes(k));
	if (unknown.length > 0) fail(`unknown field ${unknown[0]}`);
	if (doc.version !== STARTER_FORMAT_VERSION) fail(`version is ${STARTER_FORMAT_VERSION}`);
	if (typeof doc.name !== "string" || !STARTER_NAME_RE.test(doc.name)) fail("name is 2 to 24 of a-z, 0-9 and -, starting with a letter");
	for (const key of ["label", "summary"]) if (typeof doc[key] !== "string" || doc[key].length === 0 || doc[key].length > 300) fail(`${key} is a short sentence`);
	strings(doc.does ?? [], 12, "does");
	if (typeof doc.typicalDayUsd !== "string" || !USD_RE.test(doc.typicalDayUsd)) fail("typicalDayUsd is dollars as a string");
	if (!plain(doc.cap) || typeof doc.cap.dayUsd !== "string" || !USD_RE.test(doc.cap.dayUsd) || Object.keys(doc.cap).length !== 1) fail("cap is { dayUsd }");
	if (Number(doc.typicalDayUsd) > Number(doc.cap.dayUsd)) fail("the typical day costs more than the cap");
	const roles = strings(doc.roles ?? [], 3, "roles");
	if (roles.some((r) => !STARTER_ROLES.includes(r))) fail("roles are strong, cheap and explorer");
	const where = strings(doc.where ?? [], 3, "where");
	if (where.length === 0 || where.some((w) => !["repo", "folder"].includes(w))) fail("where is repo, folder or both");
	strings(doc.needs ?? [], 12, "needs");
	strings(doc.inputs ?? [], 16, "inputs");
	const egress = strings(doc.egressNeeds ?? [], 16, "egressNeeds");
	if (egress.some((h) => !/^[a-z0-9][a-z0-9.-]{0,252}$/.test(h))) fail("egressNeeds are host names");
	if (!Array.isArray(doc.parts) || doc.parts.length === 0 || doc.parts.length > STARTER_LIMITS.parts) fail(`parts are 1 to ${STARTER_LIMITS.parts}`);
	const measured = validateHealth(doc.health);
	const keys = new Set();
	for (const part of doc.parts) {
		if (part?.key === STARTER_HEALTH_KEY) fail("a part is not named health, which is what the starter measures");
		if (!plain(part) || Object.keys(part).some((k) => !["key", "where", "optional", "forges", "trigger"].includes(k))) fail("a part is { key, where, optional, forges, trigger }");
		if (typeof part.key !== "string" || !STARTER_PART_KEY_RE.test(part.key) || keys.has(part.key)) fail(`part key ${part.key} must be unique a-z, 0-9 and -`);
		keys.add(part.key);
		if (!WHERE.includes(part.where)) fail(`${part.key}: where is repo, folder or any`);
		if (part.optional !== undefined && typeof part.optional !== "boolean") fail(`${part.key}: optional is a boolean`);
		const t = part.trigger;
		if (!plain(t) || Object.keys(t).some((k) => !["on", "run"].includes(k)) || !plain(t.on) || !plain(t.run)) fail(`${part.key}: trigger is { on, run }`);
		const bad = Object.keys(t.run).find((k) => !STARTER_TRIGGER_RUN_FIELDS.includes(k));
		if (bad) fail(`${part.key}: run.${bad} is not a field a starter may set`);
		validRole(t.run.model, part.key);
		if (typeof t.run.flow !== "string" || !STARTER_SKILL_RE.test(t.run.flow)) fail(`${part.key}: run.flow names one of its skills`);
		if (t.run.skillsDir !== "{{skillsDir}}") fail(`${part.key}: run.skillsDir is {{skillsDir}}`);
		// A schedule runs on the folder (kind local), or on the GitHub repository itself (issue #834: kind {{forge}}, the
		// repository {{repo}}, GitHub alone), which needs no clone on this computer.
		const onFolder = t.run.kind === "local" && t.run.folder === "{{folder}}" && part.where === "folder" && t.run.repository === undefined;
		const onRepo = t.run.kind === "{{forge}}" && t.run.repository === "{{repo}}" && part.where === "repo" && t.run.folder === undefined && t.run.github === undefined && t.run.awaitInput === undefined && t.run.statusComment === undefined && part.forges?.length === 1 && part.forges[0] === "github";
		if (t.on.type === "cron" && !onFolder && !onRepo) fail(`${part.key}: a schedule runs on the folder ({{folder}}, kind local, where folder) or on the GitHub repository ({{repo}}, kind {{forge}}, where repo, forges github)`);
		if (t.on.type !== "cron" && t.run.repository !== undefined) fail(`${part.key}: run.repository is a schedule's on the repository`);
		if (t.on.type === "cron" && (typeof t.run.task !== "string" || t.run.task.trim() === "" || t.run.task.length > 300)) fail(`${part.key}: a schedule says its task in run.task, one line`);
		// Issue #1626: a schedule that only runs while one of the starter's own targets is off. The source's name is the apply's.
		if (t.run.onlyWhenOff !== undefined) {
			const cond = t.run.onlyWhenOff;
			if (t.on.type !== "cron" || !plain(cond) || Object.keys(cond).length !== 1 || !measured.has(cond.target)) fail(`${part.key}: run.onlyWhenOff is a schedule's, and is { target }, one of the starter's own health targets`);
		}
		if (t.on.type === "cron" && t.on.id !== undefined) fail(`${part.key}: a schedule's id is the apply's (<starter>.<part key>), so the starter leaves on.id out`);
		if (t.on.type !== "cron" && (t.run.kind !== "{{forge}}" || part.where !== "repo")) fail(`${part.key}: a forge event runs on {{forge}}, where repo`);
		// An action word is the forge's own (`PR_ACTIONS`), so a part that names one names the one forge it is written for.
		if (part.forges !== undefined && (!Array.isArray(part.forges) || part.forges.length === 0 || part.forges.some((f) => !STARTER_FORGES.includes(f)))) fail(`${part.key}: forges are ${STARTER_FORGES.join(", ")}`);
		if ((t.on.action !== undefined || t.on.reviewState !== undefined) && part.forges?.length !== 1) fail(`${part.key}: an action word is one forge's own, so the part names that forge alone in forges`);
		// Issue #1456: a starter is applied by name, so no limit is never something it brings along: a person sets that word.
		for (const field of ["maxTurns", "maxCostUsd"]) {
			const lifted = noLimitRefusal(t.run[field], `${part.key}: run.${field}`, "only a person lifts a limit, on the automation itself");
			if (lifted !== null) fail(lifted);
		}
		if (t.run.maxTurns !== undefined && (!Number.isSafeInteger(t.run.maxTurns) || t.run.maxTurns < 1)) fail(`${part.key}: run.maxTurns is a whole number of 1 or more`);
		if (t.run.maxCostUsd !== undefined && (typeof t.run.maxCostUsd !== "string" || !USD_RE.test(t.run.maxCostUsd))) fail(`${part.key}: run.maxCostUsd is dollars as a string`);
		placeholdersIn(t);
	}
	const residents = doc.residents ?? {};
	if (!plain(residents) || Object.keys(residents).length > STARTER_LIMITS.residents) fail(`residents are at most ${STARTER_LIMITS.residents}`);
	const cronKeys = new Set(doc.parts.filter((p) => p.trigger.on.type === "cron").map((p) => p.key));
	for (const [name, desk] of Object.entries(residents)) {
		if (name === STARTER_HEALTH_KEY) fail("a resident is not named health, which is what the starter measures");
		if (!/^[a-z][a-z0-9-]{0,22}[a-z0-9]$/.test(name) || residentNameProblem(deskNameOf(doc.name, name)) !== null) fail(`resident ${name}: ${deskNameOf(doc.name, name)} must be a resident's name (24 at most, no pi- and no --)`);
		if (!plain(desk) || Object.keys(desk).some((k) => !["where", "entry"].includes(k)) || !WHERE.includes(desk.where) || !plain(desk.entry)) fail(`resident ${name} is { where, entry }`);
		const bad = Object.keys(desk.entry).find((k) => !STARTER_RESIDENT_FIELDS.includes(k));
		if (bad) fail(`resident ${name}: ${bad} is not a field a starter may set`);
		const commandProblem = deskCommandProblem(desk.entry.command);
		if (commandProblem !== null) fail(`resident ${name}: ${commandProblem}`);
		if (!Array.isArray(desk.entry.models) || desk.entry.models.length === 0) fail(`resident ${name}: it lists a role`);
		for (const m of desk.entry.models) validRole(m, `resident ${name}`);
		if (typeof desk.entry.dayHoldUsd !== "string" || !USD_RE.test(desk.entry.dayHoldUsd) || Number(desk.entry.dayHoldUsd) > Number(doc.cap.dayUsd)) fail(`resident ${name}: dayHoldUsd is dollars within the cap`);
		// What a desk reads is its own starter's work and nothing else: its cron parts, the repository and the folder.
		const reads = desk.entry.reads;
		if (reads !== undefined) {
			if (!plain(reads) || Object.keys(reads).some((k) => !["triggers", "repos", "folders"].includes(k))) fail(`resident ${name}: reads holds triggers, repos and folders`);
			for (const id of reads.triggers ?? []) if (typeof id !== "string" || !id.startsWith("{{starter}}.") || !cronKeys.has(id.slice(12))) fail(`resident ${name}: reads.triggers names its own schedules, {{starter}}.<part key>`);
			for (const repo of reads.repos ?? []) if (repo !== "{{forge}}:{{repo}}") fail(`resident ${name}: reads.repos is {{forge}}:{{repo}}`);
			for (const folder of reads.folders ?? []) if (folder !== "{{folder}}") fail(`resident ${name}: reads.folders is {{folder}}`);
		}
		placeholdersIn(desk.entry);
	}
	return Object.freeze(structuredClone(doc));
}

/** Fill every placeholder in `value` from `answers` (strings), leaving the rest as it is. */
export function fillPlaceholders(value, answers) {
	if (typeof value === "string") return value.replace(/\{\{(forge|repo|folder|skillsDir|starter|project)\}\}/g, (_, key) => answers[key] ?? "");
	if (Array.isArray(value)) return value.map((v) => fillPlaceholders(v, answers));
	if (plain(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, fillPlaceholders(v, answers)]));
	return value;
}

/**
 * The entries a starter becomes for these answers (`{ forge, repo, folder, skillsDir, project, leaveOut, roleModels }`):
 * `{ triggers, partKeys, residents, sources, leftOut, everyDay }`. A part is left out when the person leaves it out, when it needs a folder and none
 * was given, or a repository and none was given; each left-out part says why. Cron ids become `<starter>.<key>` so two
 * starters never collide, and every entry carries `starter: <name>`, which is how its Undo finds it. A desk's models are
 * the role's model on this host as the person mapped it (`roleModels`: role -> `provider/model`).
 *
 * What it measures (issue #1626) becomes a health source in `sources` and a rule among the triggers, under the key `health`.
 * Where that is left out (no project it speaks for, a forge that is not measured, or the person's choice), each schedule that
 * would only run while a target is off runs at every hour of its pattern, and `everyDay` lists it: never a schedule that is
 * left waiting for a target nobody measures.
 */
export function resolveStarter(doc, { forge = null, repo = null, folder = null, skillsDir, project = null, repoInProject = true, leaveOut = [], include = [], roleModels = {} } = {}) {
	const answers = { forge: forge ?? "", repo: repo ?? "", folder: folder ?? "", skillsDir, starter: doc.name, project: project ?? "" };
	const triggers = [];
	// Each trigger's part, in the same order: what the ledger keys an entry by, since only a schedule's id names its part.
	const partKeys = [];
	const leftOut = [];
	const noHealth = doc.health === undefined ? null : healthLeftOut(doc.health, { forge, repo, project, repoInProject, leaveOut });
	const source = doc.health !== undefined && noHealth === null ? healthSourceNameOf(doc.name) : null;
	const everyDay = [];
	for (const part of doc.parts) {
		if (leaveOut.includes(part.key)) { leftOut.push({ key: part.key, why: STARTER_LEFT_OUT }); continue; }
		if (part.where === "folder" && !folder) { leftOut.push({ key: part.key, why: "it runs on a schedule, which needs a folder on this computer (a clone of the repository will do)" }); continue; }
		if (part.where === "repo" && !forge) { leftOut.push({ key: part.key, why: part.trigger.on.type === "cron" ? "it runs on a repository, and none was named" : "it answers a forge's events, and no forge was chosen" }); continue; }
		if (part.where === "repo" && part.trigger.on.type === "cron" && !repo) { leftOut.push({ key: part.key, why: "it runs on a repository, and none was named" }); continue; }
		if (part.optional === true && !include.includes(part.key)) { leftOut.push({ key: part.key, why: "it is optional, and you did not choose it" }); continue; }
		if (part.forges !== undefined && !part.forges.includes(forge)) { leftOut.push({ key: part.key, why: `it works on ${part.forges.join(" or ")} only` }); continue; }
		const trigger = fillPlaceholders(part.trigger, answers);
		if (trigger.on.type === "cron") trigger.on.id = cronIdOf(doc.name, part.key);
		// An Azure work item belongs to a project and names no repository, so the rule says which of its repositories is worked in.
		else if (forge === "azure" && repo && ["label", "comment"].includes(trigger.on.type)) trigger.run.repository = repo.split("/").at(-1);
		if (trigger.run.onlyWhenOff !== undefined) {
			if (source !== null) trigger.run.onlyWhenOff = { source, target: trigger.run.onlyWhenOff.target };
			else {
				delete trigger.run.onlyWhenOff;
				everyDay.push(part.key);
			}
		}
		triggers.push({ ...trigger, starter: doc.name });
		partKeys.push(part.key);
	}
	const sources = {};
	if (source !== null) {
		const { intervalMinutes, closeAfter, targets } = doc.health;
		sources[source] = { project, health: { intervalMinutes, targets: fillPlaceholders(targets, answers) } };
		// One finding of a target that is off is enough, and it writes its issue once an hour at most, as the Health form's new rule does.
		triggers.push({ on: { type: "watch", id: cronIdOf(doc.name, STARTER_HEALTH_KEY), source, fingerprint: ["target"], window: "1m", cooldown: `${Math.max(60, intervalMinutes)}m`, maxPerDay: 500 }, run: { kind: "local", mode: "issue", issue: { kind: forge, repo, closeAfter } }, starter: doc.name });
		partKeys.push(STARTER_HEALTH_KEY);
	} else if (noHealth !== null) leftOut.push({ key: STARTER_HEALTH_KEY, why: noHealth });
	const residents = {};
	const keptCron = new Set(triggers.filter((t) => t.on.type === "cron").map((t) => t.on.id));
	for (const [name, desk] of Object.entries(doc.residents ?? {})) {
		if (leaveOut.includes(name) || leaveOut.includes(deskAlone(name))) { leftOut.push({ key: name, why: STARTER_LEFT_OUT }); continue; }
		if (desk.where === "folder" && !folder) { leftOut.push({ key: name, why: "its desk reads a folder, and none was given" }); continue; }
		if (desk.where === "repo" && !(forge && repo)) { leftOut.push({ key: name, why: "its desk follows a repository, and none was named" }); continue; }
		const entry = fillPlaceholders(desk.entry, answers);
		const models = entry.models.map((m) => roleModels[m.slice(5)] ?? (m === "role:explorer" ? roleModels.cheap : undefined) ?? null);
		if (models.some((m) => typeof m !== "string")) { leftOut.push({ key: name, why: "a role it names is not mapped to a model you hold" }); continue; }
		if (entry.reads !== undefined) {
			// A schedule left out, a repository or a folder not given: that read goes, and the desk goes when none is left.
			const reads = {
				triggers: (desk.entry.reads.triggers ?? []).map((ref) => cronIdOf(doc.name, ref.slice("{{starter}}.".length))).filter((id) => keptCron.has(id)),
				repos: (entry.reads.repos ?? []).filter(() => Boolean(forge && repo)),
				folders: (entry.reads.folders ?? []).filter(() => Boolean(folder)),
			};
			const kept = Object.fromEntries(Object.entries(reads).filter(([, list]) => list.length > 0));
			if (Object.keys(kept).length === 0) { leftOut.push({ key: name, why: "nothing it reads is being set up" }); continue; }
			entry.reads = kept;
		}
		residents[deskNameOf(doc.name, name)] = { ...entry, models: [...new Set(models)], starter: doc.name, ...(project ? { project } : {}) };
	}
	return { triggers, partKeys, residents, sources, leftOut, everyDay };
}

/** Why what a starter measures is left out for these answers, in words, or null where it is set up. */
function healthLeftOut(health, { forge, repo, project, repoInProject, leaveOut }) {
	if (leaveOut.includes(STARTER_HEALTH_KEY)) return STARTER_LEFT_OUT;
	if (!forge || !repo) return "it measures a repository, and none was named";
	if (!health.forges.includes(forge)) return `it is measured on ${health.forges.join(", ")} only`;
	if (String(repo).split("/").length !== 2) return "the rule that keeps its issues takes a repository as owner/name";
	if (!project) return "it speaks for a project, and this deployment has no projects file";
	// A target is measured for a project's own repositories alone (`INT-HEALTH-TARGETS`): one it shares by its folder may not hold this one.
	if (!repoInProject) return `${repo} is not a member of project ${project}, and only a project's own repositories are measured`;
	return null;
}

/** A starter's health source in the triggers file: `<starter>-health`. */
export const healthSourceNameOf = (starter) => `${starter}-health`;

/**
 * A starter's schedule id: `<starter>_<part>`, which both a folder schedule's id rule and a repository schedule's
 * (`CRON_FORGE_ID_RE`, issue #834: letters, digits, dash and underscore) take, so two starters never collide.
 */
export const cronIdOf = (starter, key) => `${starter}_${key}`;

/** A starter's desk as a resident: `<starter>-<desk>`, which `validateStarter` holds to a resident's name. */
export const deskNameOf = (starter, desk) => `${starter}-${desk}`;

/**
 * A starter folder's files, read with every guard an outside starter needs: regular files only (no links, devices or
 * folders that are links), text only, within `STARTER_LIMITS`, under starter.json, README.md, skills/<name>/ and
 * desk/<name>/. Answers `{ files: [{ path, text }] }` or `{ refused }`. The starter.json among them is not parsed here.
 */
export function readStarterFolder(dir, { fs = nodeFs, applied = false } = {}) {
	const files = [];
	let bytes = 0;
	const walk = (rel) => {
		const abs = join(dir, rel);
		let stat;
		try {
			stat = fs.lstatSync(abs);
		} catch {
			return `${rel || "the folder"} could not be read`;
		}
		if (stat.isSymbolicLink()) return `${rel} is a link`;
		if (stat.isDirectory()) {
			for (const name of fs.readdirSync(abs).sort()) {
				if (name.startsWith(".")) continue;
				// An applied copy's ledger is the console's, not the starter's (and so is its writer's temporary file); and a file
				// a writer left half way, `<name>.<pid>.tmp`, is an upgrade that was stopped, never a file someone edited.
				if (applied && rel === "" && (name === STARTER_LEDGER_FILE || LEDGER_TMP_RE.test(name))) continue;
				if (applied && STARTER_HALF_FILE_RE.test(name)) continue;
				const why = walk(rel ? `${rel}/${name}` : name);
				if (why) return why;
			}
			return null;
		}
		if (!stat.isFile()) return `${rel} is not a regular file`;
		// A source's file is never named as a writer's half file: every read of an applied copy passes over those (issue #1324).
		if (!applied && STARTER_HALF_FILE_RE.test(rel)) return halfFileRefusal(rel);
		if (!STARTER_FILE_PATH_RE.test(rel)) return `${rel} is outside starter.json, README.md, skills/ and desk/`;
		if (stat.size > STARTER_LIMITS.fileBytes) return `${rel} is larger than ${STARTER_LIMITS.fileBytes} bytes`;
		const buf = fs.readFileSync(abs);
		const text = starterTextOf(buf);
		if (text === null) return `${rel} is not UTF-8 text`;
		bytes += buf.length;
		if (bytes > STARTER_LIMITS.bytes || files.length >= STARTER_LIMITS.files) return "the starter is larger than its limits";
		files.push({ path: rel, text });
		return null;
	};
	const why = walk("");
	if (why) return { refused: why };
	if (!files.some((f) => f.path === "starter.json")) return { refused: "the folder holds no starter.json" };
	const twins = caseTwinsOf(files);
	if (twins) return { refused: twins };
	return { files };
}

/**
 * Where a starter's file may be (issue #1324: never a name that starts with a dot, which every read of a copy skips, so a
 * starter that held one would read as edited from the moment it was applied): starter.json, README.md, and one level of files
 * in a folder of skills/ or desk/.
 */
export const STARTER_FILE_PATH_RE = /^(starter\.json|README\.md|(skills|desk)\/[a-z][a-z0-9-]{0,63}\/[A-Za-z0-9_-][A-Za-z0-9._-]{0,63})$/;

/**
 * A starter's file as text, or null where it is not text: a NUL, or bytes that are not UTF-8 (issue #1324: decoded loosely,
 * two different files read as one text, and so as one digest).
 */
export function starterTextOf(buf) {
	if (buf.includes(0)) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(buf);
	} catch {
		return null;
	}
}

/**
 * Two paths a case-insensitive file system holds as one (issue #1324: macOS writes one over the other, while the digest counts
 * both), or the same path twice: a sentence naming them, or null.
 */
export function caseTwinsOf(files) {
	const seen = new Map();
	for (const f of files) {
		const key = String(f.path).toLowerCase();
		if (seen.has(key)) return seen.get(key) === f.path ? `${f.path} is there twice` : `${seen.get(key)} and ${f.path} differ only in case, which a file system that ignores case keeps as one file`;
		seen.set(key, f.path);
	}
	return null;
}

/** The ledger writer's temporary file, `applied.json.<pid>.tmp`, renamed over the ledger: never one of the starter's files. */
const LEDGER_TMP_RE = /^applied\.json\.\d+\.tmp$/;
/**
 * A file writer's temporary file, `<name>.<pid>.tmp`, which an upgrade stopped half way can leave in an applied copy. Every
 * read of an applied copy passes over it, so no starter may hold a file of that name: each source's read refuses one
 * (`halfFileRefusal`), and `starterFromFiles` too, one name rule for every reader (issue #1324).
 */
export const STARTER_HALF_FILE_RE = /\.\d+\.tmp$/;
/** Why a starter's file of a writer's half file's name is refused, in words. */
export const halfFileRefusal = (path) => `${String(path).slice(0, 200)} is named as a half-written file is (<name>.<digits>.tmp), which no copy of a starter reads: rename it`;

/**
 * An applied starter's files as they are on this host (issue #1324): `starters/<name>/` read with `readStarterFolder`'s
 * guards, without its ledger and without `.previous/` (a dot name, which every read skips). What doctor publishes the digest
 * of, and what the console compares with the ledger. `{ files }` or `{ refused }`.
 */
export const readAppliedStarterFiles = (dir, { fs = nodeFs } = {}) => readStarterFolder(dir, { fs, applied: true });

/**
 * Every applied starter's copy on this host, by name (issue #1324): `[{ name, filesDigest, files, ledgerVersion }]`.
 * `filesDigest` is `starterFilesDigestOf` over what the folder holds now, or null where the folder does not read as a starter's
 * (a link, a file outside the starter's four places, past its limits); `ledgerVersion` is its ledger's `version`, or null where
 * there is none or it does not read (it is the console's, mode 0600, and doctor may run as another user). Null for the whole
 * when the starters folder is there and cannot be listed; `[]` when it is not there.
 */
export function readAppliedStarters(startersDir, { fs = nodeFs } = {}) {
	let names;
	try {
		names = fs.readdirSync(startersDir).filter((n) => STARTER_NAME_RE.test(n)).sort();
	} catch (error) {
		return error?.code === "ENOENT" || error?.code === "ENOTDIR" ? [] : null;
	}
	const rows = [];
	for (const name of names) {
		const dir = join(startersDir, name);
		try {
			const stat = fs.lstatSync(dir);
			if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
		} catch {
			continue;
		}
		const read = readAppliedStarterFiles(dir, { fs });
		let ledgerVersion = null;
		try {
			const doc = JSON.parse(fs.readFileSync(join(dir, STARTER_LEDGER_FILE), "utf8"));
			if (plain(doc) && doc.name === name && Number.isSafeInteger(doc.version)) ledgerVersion = doc.version;
		} catch {
			// no ledger, or not this user's to read: not known
		}
		rows.push({ name, filesDigest: read.refused ? null : starterFilesDigestOf(read.files), files: read.refused ? null : read.files.length, ledgerVersion });
	}
	return rows;
}

/** A starter from its files: its document validated, and that every flow and desk skill it names is among them. */
export function starterFromFiles(files) {
	const twins = caseTwinsOf(files);
	if (twins) return { refused: twins };
	const half = files.find((f) => STARTER_HALF_FILE_RE.test(String(f.path)));
	if (half) return { refused: halfFileRefusal(half.path) };
	const json = files.find((f) => f.path === "starter.json");
	let doc;
	try {
		doc = validateStarter(JSON.parse(json?.text ?? "null"));
	} catch (error) {
		return { refused: error?.starterInvalid ? error.message.replace(/^starter: /, "") : "starter.json is not JSON" };
	}
	const have = new Set(files.map((f) => f.path));
	for (const part of doc.parts) if (!have.has(`skills/${part.trigger.run.flow}/SKILL.md`)) return { refused: `its part ${part.key} names flow ${part.trigger.run.flow}, which it does not hold` };
	for (const [name, desk] of Object.entries(doc.residents ?? {})) {
		const skill = desk.entry.command.split(" ")[1];
		if (!have.has(`desk/${skill}/SKILL.md`)) return { refused: `its desk ${name} names ${skill}, which it does not hold` };
	}
	return { doc, files };
}

/** The deployment's starters folder: `starters/` beside its triggers file. The console writes it; the worker reads it. */
export const startersDirOf = (triggersFile) => join(dirname(triggersFile), "starters");
/** One applied starter's desk folder, which its desks mount read-only at /starter. */
export const starterDeskPath = (startersDir, name) => join(startersDir, name, "desk");
/** Whether a starter's desk folder is a real folder (never a link) on this host: `residentStartRefusal`'s `starterDesk`. */
export function starterDeskReady(startersDir, name, { fs = nodeFs } = {}) {
	if (!STARTER_NAME_RE.test(String(name))) return false;
	try {
		return fs.lstatSync(starterDeskPath(startersDir, name)).isDirectory() && fs.lstatSync(join(startersDir, name)).isDirectory();
	} catch {
		return false;
	}
}

/** The built-in starters' folder, shipped with this package. */
export const BUILTIN_STARTERS_DIR = fileURLToPath(new URL("../starters/", import.meta.url));
/**
 * The release the built-in starters are this package's copy of (issue #1324): the version in the package.json beside the
 * folder above, which is what a ledger's `release` records. Every published package of one release carries the same
 * version, so the console's bundle, which reads its own, says the same. Null where it cannot be read: the ledger then
 * names no release, and the page says Not known of which copy it is, never a release it did not read.
 */
export const BUILTIN_STARTERS_RELEASE = (() => {
	try {
		const version = JSON.parse(nodeFs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
		return typeof version === "string" && /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(version) ? version : null;
	} catch {
		return null;
	}
})();

/** The built-in starters, each read and validated: `[{ name, doc, files }]`, one that does not read left out with why. */
export function builtinStarters({ dir = BUILTIN_STARTERS_DIR, fs = nodeFs } = {}) {
	let names = [];
	try {
		names = fs.readdirSync(dir).filter((n) => STARTER_NAME_RE.test(n)).sort();
	} catch {
		return [];
	}
	return names.map((name) => {
		const read = readStarterFolder(join(dir, name), { fs });
		if (read.refused) return { name, refused: read.refused };
		const got = starterFromFiles(read.files);
		return got.refused ? { name, refused: got.refused } : { name, doc: got.doc, files: got.files };
	});
}
