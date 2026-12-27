/**
 * A trigger's merge grant (issue #834, `REQ-DELEGATED-MERGE`): `run.mergeGrant`, the conditions under which the worker
 * would merge a pull request one of this trigger's runs opened. Pure and fs-free, shared by the loader, the gate and the
 * console through the loader.
 *
 * THE GRANT IS A PERSON'S. Only the reviewed triggers file holds it: no model-callable tool can write it (the console's
 * `TOOL_PROOF_FIELDS`), and nothing a repository or an event carries is read for it. It is checked against the file the
 * gate reads when it runs, never against a copy a job carried, because the job does nothing differently under a grant:
 * the agent is told never to merge either way, and every condition is the gate's.
 *
 * SHADOW FIRST. `mode: "shadow"` records what the gate would do and merges nothing. `"merge"` merges a class of changes once its record
 * meets the bar (issue #1315, merge-bar.mjs): of the newest ten a person decided, nine agreed.
 *
 * THE FLOOR is fixed and no grant's paths override it: what every later job loads as trusted (pi's trust roots), each
 * forge's CI and the review rules (`.github/` holds CODEOWNERS), renames, symlinks and submodules, and manifests and
 * lockfiles unless the grant says `allowManifests: true` (a lockfile can point at harmful code, and CI runs it before any
 * merge; a script in `package.json` can turn the tests into a no-op). The paths are an allowlist because a list of
 * forbidden paths cannot be complete.
 */
import { createHash } from "node:crypto";
import { pathAllowed, protectedWord } from "./protected-paths.mjs";
import { SKILL_NAME_RE } from "./flow-gate.mjs";
import { MODEL_POOL_NAME_RE } from "./model-ref.mjs";
import { parseUsdMicros } from "./money.mjs";
import { isNoLimit, noLimitRefusal } from "./no-limit.mjs";

/** The run types a grant may cover. Comment and pull_request runs never qualify: their text is a stranger's or a human's branch. */
export const GRANT_RUN_TYPES = Object.freeze(["cron", "label", "issue"]);
export const GRANT_MODES = Object.freeze(["shadow", "merge"]);
/**
 * The classes a change is sorted into by its riskiest file (issue #1315): `low` buys no review, `normal` is every condition a grant
 * had before there were classes, `person` is left for a person before a review is paid for. The first two have a mode and a record.
 */
export const GRANT_CLASSES = Object.freeze(["low", "normal", "person"]);
export const GRANT_MODE_CLASSES = Object.freeze(["low", "normal"]);
/** The forges a grant is built for (issue #1231): each has its gate adapter and its one merging file. */
export const GRANT_FORGES = Object.freeze(["github", "forgejo", "gitlab", "azure"]);
/** Forges whose merging file is built but not yet checked against a live forge: shadow mode only, each with its issue. */
export const GRANT_SHADOW_ONLY = Object.freeze({ azure: "#1253" });
/** Forges whose grants cover cron runs only, each with its issue: an author's write access is not read there yet. */
export const GRANT_CRON_ONLY = Object.freeze({ azure: "#1253" });
export const GRANT_METHODS = Object.freeze(["merge", "squash", "rebase"]);
export const GRANT_LIMITS = Object.freeze({ paths: 32, pathLength: 200, maxFiles: 200, maxLines: 5000, checksWaitMin: 5, checksWaitMax: 720, checksWaitDefault: 120, classPaths: 32, floorPaths: 64 });
const GRANT_KEYS = Object.freeze(["mode", "from", "paths", "maxFiles", "maxLines", "allowManifests", "review", "method", "checksWaitMinutes", "classes", "together"]);

/** A grant path: `**`, `*`, `?` and literal characters, relative, no `..` segment, no backslash, no control character. */
const GLOB_CHARS = /^[A-Za-z0-9._\-/*?@+=,~ ]+$/;

/**
 * The normalized grant of `run`, or undefined when it holds none. Throws a plain Error naming the first problem, which
 * the loader wraps with the entry and the file. `onType` is the trigger's `on.type`.
 */
export function validateMergeGrant(run, onType) {
	const grant = run?.mergeGrant;
	if (grant === undefined) return undefined;
	if (grant === null || typeof grant !== "object" || Array.isArray(grant)) throw new Error("run.mergeGrant must be an object");
	for (const key of Object.keys(grant)) {
		if (!GRANT_KEYS.includes(key)) throw new Error(`run.mergeGrant.${key} is not a field (known: ${GRANT_KEYS.join(", ")})`);
	}
	if (!GRANT_FORGES.includes(run.kind)) throw new Error(`run.mergeGrant is built for GitHub, Forgejo, GitLab and Azure DevOps only (run.kind ${GRANT_FORGES.join(", ")})`);
	if (!GRANT_RUN_TYPES.includes(onType)) throw new Error(`run.mergeGrant is accepted only on a ${GRANT_RUN_TYPES.join(", ")} trigger: comment and pull_request runs never qualify`);
	if (onType !== "cron" && Object.hasOwn(GRANT_CRON_ONLY, run.kind)) throw new Error(`run.mergeGrant covers cron runs only on ${run.kind} yet: an issue author\'s write access is not read there (${GRANT_CRON_ONLY[run.kind]})`);
	if (onType === "cron" && typeof run.repository !== "string") throw new Error("run.mergeGrant on a cron trigger needs a cron run on a repository (run.repository)");
	if (run.mayMerge !== undefined) throw new Error("run.mergeGrant and run.mayMerge are never on one trigger: under a grant the job never merges, and the worker's gate decides");
	if (run.command !== undefined) throw new Error("run.mergeGrant needs a flow, not run.command");
	if (run.replicas !== undefined) throw new Error("run.mergeGrant is not accepted beside run.replicas: a grant covers the one pull request a run opens");
	const classes = classesFieldOf(grant.classes);
	const mode = modeFieldOf(grant.mode, classes);
	if (grantMerges({ mode }) && Object.hasOwn(GRANT_SHADOW_ONLY, run.kind)) throw new Error(`run.mergeGrant.mode merge is not offered on ${run.kind} yet: its merging is built but not yet checked against a live ${run.kind} (${GRANT_SHADOW_ONLY[run.kind]}), so use shadow`);
	const from = grant.from ?? ["cron"];
	if (!Array.isArray(from) || from.length === 0 || from.some((t) => !GRANT_RUN_TYPES.includes(t)) || new Set(from).size !== from.length) {
		throw new Error(`run.mergeGrant.from must list distinct run types from ${GRANT_RUN_TYPES.join(", ")} (cron when absent)`);
	}
	if (!from.includes(onType)) throw new Error(`run.mergeGrant.from must name this trigger's type, ${onType}: a grant covers label and issue runs only when it says so`);
	const other = from.find((t) => t !== onType);
	if (other !== undefined) throw new Error(`run.mergeGrant.from names ${other}, which this ${onType} trigger never runs`);
	const paths = grant.paths;
	if (!Array.isArray(paths) || paths.length === 0 || paths.length > GRANT_LIMITS.paths || new Set(paths).size !== paths.length) {
		throw new Error(`run.mergeGrant.paths must list 1 to ${GRANT_LIMITS.paths} distinct paths`);
	}
	for (const glob of paths) {
		const problem = globProblem(glob);
		if (problem !== null) throw new Error(`run.mergeGrant.paths: ${problem}`);
	}
	const maxFiles = grant.maxFiles;
	if (!Number.isSafeInteger(maxFiles) || maxFiles < 1 || maxFiles > GRANT_LIMITS.maxFiles) throw new Error(`run.mergeGrant.maxFiles must be an integer from 1 to ${GRANT_LIMITS.maxFiles}`);
	const maxLines = grant.maxLines;
	if (!Number.isSafeInteger(maxLines) || maxLines < 1 || maxLines > GRANT_LIMITS.maxLines) throw new Error(`run.mergeGrant.maxLines must be an integer from 1 to ${GRANT_LIMITS.maxLines}`);
	if (grant.allowManifests !== undefined && typeof grant.allowManifests !== "boolean") throw new Error("run.mergeGrant.allowManifests must be true or false");
	const review = reviewFieldOf(grant.review);
	// Issue #1456: nobody presses for a review, so it keeps a cap of its own where the trigger lifted its own. Without this a
	// trigger that went from a number to "none" would take its review's only cap away with it.
	if (review !== undefined && review.maxCostUsd === undefined && isNoLimit(run.maxCostUsd)) throw new Error('run.mergeGrant.review.maxCostUsd is required beside run.maxCostUsd "none": a review starts with nobody asking, so it keeps a dollar cap of its own');
	// The review is a stage of the granted run, inside its caps: a review cap above the trigger's own is a typo, not a raise.
	if (review?.maxCostUsd !== undefined && run.maxCostUsd !== undefined && !isNoLimit(run.maxCostUsd) && parseUsdMicros(review.maxCostUsd, "run.mergeGrant.review.maxCostUsd") > parseUsdMicros(run.maxCostUsd, "run.maxCostUsd")) throw new Error("run.mergeGrant.review.maxCostUsd must be at most run.maxCostUsd");
	if (grant.method !== undefined && !GRANT_METHODS.includes(grant.method)) throw new Error(`run.mergeGrant.method must be ${GRANT_METHODS.join(", ")}`);
	if (grant.method === "rebase" && run.kind === "gitlab" && grantMerges({ mode })) throw new Error("run.mergeGrant.method rebase is not offered on gitlab in mode merge: a rebase there makes new commits nobody judged. Leave method out to follow the project's own setting, or use merge or squash");
	if (grant.together !== undefined && typeof grant.together !== "boolean") throw new Error("run.mergeGrant.together must be true or false");
	if (grant.together === true && onType === "cron") throw new Error("run.mergeGrant.together is not accepted on a cron trigger: a set is made of issues, and a scheduled run has none");
	const wait = grant.checksWaitMinutes ?? GRANT_LIMITS.checksWaitDefault;
	if (!Number.isSafeInteger(wait) || wait < GRANT_LIMITS.checksWaitMin || wait > GRANT_LIMITS.checksWaitMax) {
		throw new Error(`run.mergeGrant.checksWaitMinutes must be an integer from ${GRANT_LIMITS.checksWaitMin} to ${GRANT_LIMITS.checksWaitMax}`);
	}
	return {
		mode, from: [...from], paths: [...paths], maxFiles, maxLines, allowManifests: grant.allowManifests === true,
		...(review !== undefined && { review }),
		...(grant.method !== undefined && { method: grant.method }), checksWaitMinutes: wait,
		...(classes !== undefined && { classes }),
		...(grant.together === true && { together: true }),
	};
}

/** The list of path patterns a class or the deployment's floor holds, or a throw that names `label`. */
function patternsOf(list, label, most) {
	if (!Array.isArray(list) || list.length === 0 || list.length > most || new Set(list).size !== list.length) throw new Error(`${label} must list 1 to ${most} distinct paths`);
	for (const glob of list) {
		const problem = globProblem(glob);
		if (problem !== null) throw new Error(`${label}: ${problem}`);
	}
	return [...list];
}

/** `classes` (issue #1315): `low` and `person`, each a list of path patterns. What is in neither is `normal`, so that is no key. */
function classesFieldOf(classes) {
	if (classes === undefined) return undefined;
	if (classes === null || typeof classes !== "object" || Array.isArray(classes) || Object.keys(classes).length === 0) throw new Error("run.mergeGrant.classes must be an object that lists the paths of low, of person, or of both");
	for (const key of Object.keys(classes)) {
		if (key === "normal") throw new Error("run.mergeGrant.classes.normal is not a field: a file in neither low nor person is normal");
		if (key !== "low" && key !== "person") throw new Error(`run.mergeGrant.classes.${key} is not a field (known: low, person)`);
	}
	return Object.fromEntries(["low", "person"].filter((key) => classes[key] !== undefined).map((key) => [key, patternsOf(classes[key], `run.mergeGrant.classes.${key}`, GRANT_LIMITS.classPaths)]));
}

/** `mode` (issue #1315): one word for the whole grant, or one for each class. A class the object leaves out stays in shadow. */
function modeFieldOf(mode, classes) {
	if (mode === undefined) return "shadow";
	if (GRANT_MODES.includes(mode)) return mode;
	if (mode === null || typeof mode !== "object" || Array.isArray(mode) || Object.keys(mode).length === 0) throw new Error(`run.mergeGrant.mode must be ${GRANT_MODES.join(" or ")}, or one of them for each of ${GRANT_MODE_CLASSES.join(" and ")}`);
	for (const [key, value] of Object.entries(mode)) {
		if (key === "person") throw new Error("run.mergeGrant.mode.person is not a field: a change of that class is always a person's to merge");
		if (!GRANT_MODE_CLASSES.includes(key)) throw new Error(`run.mergeGrant.mode.${key} is not a class (known: ${GRANT_MODE_CLASSES.join(", ")})`);
		if (!GRANT_MODES.includes(value)) throw new Error(`run.mergeGrant.mode.${key} must be ${GRANT_MODES.join(" or ")}`);
	}
	if (mode.low !== undefined && classes?.low === undefined) throw new Error("run.mergeGrant.mode.low needs run.mergeGrant.classes.low: without it no change is low");
	return { low: mode.low ?? "shadow", normal: mode.normal ?? "shadow" };
}

/** The mode a grant asks for a class, `shadow` or `merge`, of the file's own grant or the loader's. A `person` change is never the gate's to merge. */
export function classMode(grant, cls) {
	const mode = grant?.mode;
	if (cls === "person") return "shadow";
	return (mode !== null && typeof mode === "object" ? mode[cls] : mode) === "merge" ? "merge" : "shadow";
}

/** The classes a grant has a mode and a record for: `low` only where it lists files. */
export const modeClassesOf = (grant) => GRANT_MODE_CLASSES.filter((cls) => cls === "normal" || Array.isArray(grant?.classes?.low));

/** Whether a grant asks for merging at all, in any of its classes. */
export const grantMerges = (grant) => modeClassesOf({ classes: { low: [] } }).some((cls) => classMode(grant, cls) === "merge");

/**
 * The deployment's own floor (issue #1315), `mergeFloor` at the top of the triggers file: up to 64 path patterns every grant leaves to a
 * person. Undefined for a file without one. It only adds: nothing in a grant takes a path off it.
 */
export function validateMergeFloor(floor) {
	return floor === undefined ? undefined : patternsOf(floor, "mergeFloor", GRANT_LIMITS.floorPaths);
}

/** A misspelt `mergeFloor`, which the loader would ignore while the file reads as keeping those files for a person. */
export const isMergeFloorNearMiss = (key) => key !== "mergeFloor" && /^(?:merge|grant|mergegrant|deployment)s?floors?(?:paths?)?$/.test(key.toLowerCase().replace(/[^a-z]/g, ""));

/**
 * The class of a change (issue #1315), its riskiest file's: `{ class, person? }`, `person` saying whose list made it so, `deployment`
 * before `grant`. `changes` are the ones the code's floor and the grant's paths already let through, so nothing here can take a file off
 * either. An empty list, every file of the change approved by a person line by line, is `normal`.
 */
export function classOfChange(changes, grant, floor = []) {
	const hits = (globs) => Array.isArray(globs) && globs.length > 0 && changes.some((change) => pathAllowed(change.path, globs));
	if (hits(floor)) return { class: "person", person: "deployment" };
	if (hits(grant.classes?.person)) return { class: "person", person: "grant" };
	const low = grant.classes?.low;
	return { class: Array.isArray(low) && changes.length > 0 && changes.every((change) => pathAllowed(change.path, low)) ? "low" : "normal" };
}

/**
 * A review by a second agent (issue #834), or undefined when it names none: `flow`, a skill of the repository's default
 * branch (the skill charset), an optional `maxCostUsd`, the review run's cap, a dollar amount above 0, and an optional `pool` (issue
 * #1683), the shared pool the review draws its model from in place of the automation's own models. `label` is the
 * field as the file spells it: the grant's `run.mergeGrant.review`, or an automation's own `run.review` (issue #1310), one
 * shape and one rule for both, since under a grant the two are the same review.
 */
export function reviewFieldOf(review, label = "run.mergeGrant.review") {
	if (review === undefined) return undefined;
	if (review === null || typeof review !== "object" || Array.isArray(review)) throw new Error(`${label} must be an object`);
	for (const key of Object.keys(review)) if (!["flow", "maxCostUsd", "pool"].includes(key)) throw new Error(`${label}.${key} is not a field (known: flow, maxCostUsd, pool)`);
	if (typeof review.flow !== "string" || !SKILL_NAME_RE.test(review.flow)) throw new Error(`${label}.flow must name a skill (lowercase letters, digits, dash and underscore, 1 to 64 characters)`);
	const lifted = noLimitRefusal(review.maxCostUsd, `${label}.maxCostUsd`, "a review starts with nobody asking, so it keeps a dollar cap");
	if (lifted !== null) throw new Error(lifted);
	if (review.maxCostUsd !== undefined) {
		let micros;
		try { micros = parseUsdMicros(review.maxCostUsd, `${label}.maxCostUsd`); } catch (error) { throw new Error(error.message); }
		if (!(micros > 0)) throw new Error(`${label}.maxCostUsd must be above 0`);
	}
	if (review.pool !== undefined && (typeof review.pool !== "string" || !MODEL_POOL_NAME_RE.test(review.pool))) throw new Error(`${label}.pool must be the name of a shared pool in modelPools: a lowercase letter, then letters, digits, dash and underscore, at most 32 characters`);
	return { flow: review.flow, ...(review.maxCostUsd !== undefined && { maxCostUsd: String(review.maxCostUsd) }), ...(review.pool !== undefined && { pool: review.pool }) };
}

/** Why `glob` is not a grant path, or null. */
export function globProblem(glob) {
	if (typeof glob !== "string" || glob === "" || glob.length > GRANT_LIMITS.pathLength) return `each path is 1 to ${GRANT_LIMITS.pathLength} characters`;
	if (!GLOB_CHARS.test(glob)) return `${JSON.stringify(glob)} holds a character a grant path cannot (letters, digits, . _ - / * ? @ + = , ~ and space)`;
	if (glob.startsWith("/")) return `${JSON.stringify(glob)} must be relative to the repository root`;
	const segments = glob.split("/");
	if (segments.some((s) => s === "" && glob !== "**") || segments.some((s) => s === "." || s === "..")) return `${JSON.stringify(glob)} has an empty, . or .. segment`;
	if (segments.some((s) => s.includes("**") && s !== "**")) return `${JSON.stringify(glob)}: ** stands alone in its segment`;
	return null;
}

/** Manifest and lockfile names, at any depth. */
export const MANIFEST_NAMES = Object.freeze([
	"package.json", "package-lock.json", "npm-shrinkwrap.json", "yarn.lock", ".yarnrc", ".yarnrc.yml", ".npmrc", "pnpm-lock.yaml", "pnpm-workspace.yaml",
	"bun.lock", "bun.lockb", "deno.json", "deno.jsonc", "deno.lock", "Pipfile", "Pipfile.lock", "pyproject.toml", "poetry.lock", "uv.lock", "setup.py",
	"setup.cfg", "Gemfile", "Gemfile.lock", "go.mod", "go.sum", "go.work", "Cargo.toml", "Cargo.lock", "composer.json", "composer.lock", "pom.xml",
	"build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle.properties", "gradlew", "gradlew.bat", "mix.exs", "mix.lock",
	"Package.swift", "Package.resolved", "Podfile", "Podfile.lock", "packages.lock.json", "Directory.Packages.props", "nuget.config", "NuGet.Config",
	"flake.nix", "flake.lock", "pubspec.yaml", "pubspec.lock",
]);
const MANIFEST_PATTERNS = Object.freeze([/^requirements[^/]*\.(?:txt|in)$/, /\.gemspec$/, /\.csproj$/, /\.fsproj$/, /\.vbproj$/]);

// Issue #1571: the files a job never changes on its own are one list (protected-paths.mjs), which a proposed change is judged by too.
export { CI_FILES, CI_NAMES_ANYWHERE, CI_PREFIXES, pathAllowed } from "./protected-paths.mjs";

/**
 * The floor word for a changed `path`, or null when the floor leaves it to the grant's paths: `trust-root` (pi's config
 * and context files at the root in any casing, and a `.pi` or `.agents` directory at any depth), `ci`, `manifest` (unless
 * `allowManifests`). Renames, symlinks and submodules are the diff's to say (`changeFloor`).
 */
export function floorWord(path, { allowManifests = false } = {}) {
	const word = protectedWord(path);
	if (word !== null) return word;
	const base = path.slice(path.lastIndexOf("/") + 1);
	if (!allowManifests && (MANIFEST_NAMES.includes(base) || MANIFEST_PATTERNS.some((re) => re.test(base)))) return "manifest";
	return null;
}

/** Git's modes the floor refuses on either side of a change: a symlink and a submodule. */
const LINK_MODE = "120000";
const SUBMODULE_MODE = "160000";

/**
 * The floor word for one parsed `git diff --raw` change, `{ status, srcMode, dstMode, path, from }`, or null: `rename` and
 * `copy` (a rename can move a floored file out of its name), `symlink`, `submodule`, then each path's `floorWord`.
 */
export function changeFloor(change, { allowManifests = false } = {}) {
	const status = String(change?.status ?? "").charAt(0);
	if (status === "R") return "rename";
	if (status === "C") return "copy";
	if (change?.srcMode === LINK_MODE || change?.dstMode === LINK_MODE) return "symlink";
	if (change?.srcMode === SUBMODULE_MODE || change?.dstMode === SUBMODULE_MODE) return "submodule";
	return floorWord(change?.path, { allowManifests }) ?? (change?.from !== undefined ? floorWord(change.from, { allowManifests }) : null);
}

const ordered = (value) => Array.isArray(value) ? value.map(ordered) : value && typeof value === "object"
	? Object.fromEntries(Object.keys(value).sort().map((key) => [key, ordered(value[key])])) : value;

/** A witness of the grant and the entry that holds it, recorded with each gate decision. Never a secret. */
export function mergeGrantDigest(entry) {
	if (entry?.run?.mergeGrant === undefined) throw new TypeError("no merge grant");
	return createHash("sha256").update(JSON.stringify(ordered(entry))).digest("hex");
}

/**
 * What a grant's record stands under (issue #1315): the grant without its mode and without "together" (issue #1319: it only delays
 * a merge), and what says whose grant it is. Any other change to the grant starts a new record; moving the entry to another row, renaming it, or adding to the deployment's floor does not. Never a secret.
 */
export function grantRecordDigest(entry) {
	if (entry?.run?.mergeGrant === undefined) throw new TypeError("no merge grant");
	const { mode: _mode, together: _together, ...grant } = entry.run.mergeGrant;
	const { kind = null, repository = null, flow = null } = entry.run;
	const on = entry.on?.type === "cron" ? { type: "cron", id: entry.on.id } : entry.on;
	return createHash("sha256").update(JSON.stringify(ordered([1, on, kind, repository, flow, grant]))).digest("hex");
}
