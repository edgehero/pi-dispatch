import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join, relative, resolve, sep } from "node:path";
import { DefaultResourceLoader, SettingsManager, getAgentDir, loadSkillsFromDir } from "@earendil-works/pi-coding-agent";
import { LAYOUT } from "./layout.mjs";
import { overlayEntryNamed } from "./loaded.mjs";
import { extensionEntryName, isUnderAnyRoot, owningRoot, partitionAdminExtensions } from "./packages.mjs";
import { guardrailsForMerge } from "./merge-policy.mjs";
import { configError } from "./outcome.mjs";
import { readPromptAdditions, rememberPromptAdditions } from "./prompt-additions.mjs";
import { assertOutsideResidentMounts } from "./resident.mjs";

/** Where the image bakes the guardrails. Outside agentDir, on purpose -- see buildResourceLoader. */
export const GUARDRAILS_PATH = "/opt/pi-dispatch/HARD_RULES.md";

/** Where the image bakes the outbox protocol. Documentation for the /outbox signal channel. */
export const OUTBOX_PROTOCOL_PATH = "/opt/pi-dispatch/OUTBOX_PROTOCOL.md";

/** Read-write mount a local job receives; its presence is what makes the outbox protocol relevant. */
export const OUTBOX_MOUNT = LAYOUT.outbox;

/** Where the image bakes the artifacts protocol (issue #920). Documentation for the folder a forge job's evidence goes in. */
export const ARTIFACTS_PROTOCOL_PATH = "/opt/pi-dispatch/ARTIFACTS_PROTOCOL.md";

/** Read-write mount a forge job receives when its host keeps artifacts; its presence is what makes that protocol relevant. */
export const ARTIFACTS_MOUNT = LAYOUT.artifacts;

/** Where the image bakes the portfolio protocol (issue #505). Documentation for the plan a portfolio job may write. */
export const PORTFOLIO_PROTOCOL_PATH = "/opt/pi-dispatch/PORTFOLIO_PROTOCOL.md";

/**
 * The snapshot the worker writes for a portfolio job only (INT-CONTAINER-JOB-INPUTS, issue #505); its presence is what
 * makes the portfolio protocol relevant. On the /job:ro bind that already exists, so no mount says it.
 */
export const PORTFOLIO_SNAPSHOT_PATH = `${LAYOUT.job}/portfolio.json`;

/** Read-only mount the worker materialises the project's .pi/ into, from the default-branch SHA. */
export const JOB_PI_DIR = `${LAYOUT.job}/pi`;

/**
 * Where a trigger's INJECTED skills land (REQ-PER-TRIGGER-SKILLS, issue #60). Operator-authored, copied
 * per job by the worker from the host directory `run.skillsDir` names, and reaching us on the /job:ro
 * bind that already exists -- this feature adds NO mount, which is what keeps
 * CONST-ISOLATION-CONTAINER-PER-JOB's mount enumeration untouched.
 *
 * Spelled `trigger-skills` and NOT `skills`: `/job/skills` beside `/job/pi/skills` would be two roots one
 * letter apart in a precedence list, which is how the wrong one gets edited.
 *
 * The worker writes the same last segment from its own side (TRIGGER_SKILLS_SUBDIR in prepare.mjs); it is
 * not in this container and this file is not on that host, so the duplication is forced. CHANGE BOTH, IN
 * THE SAME COMMIT -- the same discipline ADMIN_EXTENSION_RE carries, and each side pins the literal.
 */
export const TRIGGER_SKILLS_DIR = `${LAYOUT.job}/trigger-skills`;

/**
 * Read-only mount of the operator's global pi overlay (REQ-GLOBAL-PI-OVERLAY): custom models, global
 * skills, and a global persona from the operator's own ~/.pi/agent, present only when configured. It is
 * operator deploy-time config -- the same trust class as the baked floor -- layered UNDER each repo's .pi/.
 */
export const GLOBAL_PI_DIR = LAYOUT.global;

export const WORKSPACE = LAYOUT.workspace;

function readIfExists(path) {
	return existsSync(path) ? readFileSync(path, "utf8") : undefined;
}

/**
 * The fallback log writer, matching run-job.mjs's line shape exactly.
 *
 * run-job.mjs passes its own `log` so the real job path has ONE writer. This default exists because the
 * alternative default is silence, and a security drop nobody can see is the failure this whole change is
 * about: a caller that forgets to pass a log must still leave the drop in the run log.
 */
// env-internal PI_JOB_ID: the worker's own id for this job, set on the container so every line the
// runner writes carries it. Host-side bookkeeping, never something a deployment declares.
function defaultLog(event, fields = {}) {
	process.stdout.write(`\n${JSON.stringify({ event, jobId: process.env.PI_JOB_ID, ...fields })}\n`);
}

/**
 * Keep the admin surface out of the job's session -- the recursion guard, enforced at pi's own seam.
 *
 * The fact this exists for: `noExtensions: false` turned on native discovery, so a serviced repo's
 * /workspace/.pi/extensions now loads (project resources are gated on isProjectTrusted(), which is TRUE
 * here). This repo SHIPS such an extension -- `.pi/extensions/dispatch.ts`, a two-line re-export of the
 * admin extension -- and the operator services this very repo. Without this, a job container gets
 * LLM-callable `dispatch_run` (enqueues a PAID job), `dispatch_set` (moves the daily cap) and the
 * pause/resume/trigger writes, driven by a session whose prompt carries adversarial issue text. That is
 * the same recursion vector worker/src/import-pi.mjs refuses to copy into the overlay and
 * worker/src/packages.mjs refuses to stage; discovery re-opened a door two other paths keep shut.
 *
 * Stated plainly, because the seam does NOT do what a reader might hope: discovery still resolves the
 * file, jiti still imports it, and its factory has already RUN by the time we are called
 * (loadFinalExtensionSet -> extensionsOverride, in that order). What we refuse is handing the result
 * over. `extensionsOverride` is a declared option on the pinned loader, invoked on the LoadExtensionsResult
 * before the loader stores anything, and createAgentSession builds its ExtensionRunner from
 * `resourceLoader.getExtensions().extensions` -- so an extension removed here registers no tool, receives
 * no event, and contributes no command to the session. Module-level side effects of the import itself are
 * NOT prevented by this and never could be at this layer; the container sandbox is what bounds those.
 *
 * `errors` and `runtime` are passed through untouched: `runtime` is what the session needs, and the errors
 * are pi's own record of the load. Nothing dropped means the base object is returned as-is, so the
 * overwhelmingly common job pays nothing and no diagnostic claims something happened.
 */
export function dropAdminExtensions(base, { roots = [], log = defaultLog } = {}) {
	const { kept, dropped } = partitionAdminExtensions(base?.extensions ?? [], { roots });
	if (dropped.length === 0) return base;
	// Entry names and mount roots only -- never the full path, never a byte of the file. `dropped` is
	// built by partitionAdminExtensions to carry nothing else, so this line cannot grow a path by edit.
	log("extension_dropped", { reason: "admin-recursion-guard", extensions: dropped });
	return { ...base, extensions: kept };
}

/**
 * The ignore files pi reads at the top of an extensions directory, in pi's order (IGNORE_FILE_NAMES in
 * core/package-manager.js at the 0.99.1 pin; pinned-api.test.mjs holds the needle).
 */
export const EXTENSION_IGNORE_FILES = [".gitignore", ".ignore", ".fdignore"];

const nodeFs = { existsSync, readdirSync, readFileSync, statSync };

/**
 * pi's own gitignore matcher: the `ignore` package pi's package manager imports, resolved from pi's
 * package so it is the copy pi uses rather than a second reader of the same syntax. Loaded only when
 * an ignore file is present, so the common overlay never touches it.
 */
function piIgnoreMatcher() {
	const piRequire = createRequire(import.meta.resolve("@earendil-works/pi-coding-agent"));
	const ignore = piRequire("ignore");
	return (ignore.default ?? ignore)();
}

const isObject = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

/** The four resource fields pi's readPiManifest keeps (RESOURCE_FIELDS in core/pi-manifest.js at the pin). */
const MANIFEST_FIELDS = ["extensions", "skills", "prompts", "themes"];

/**
 * pi's readPiManifest: null unless package.json parses (a leading BOM stripped) and carries a `pi` object;
 * then each resource field that is an array of strings, and only those.
 */
function readManifest(packageJsonPath, fs) {
	try {
		const pkg = JSON.parse(fs.readFileSync(packageJsonPath, "utf8").replace(/^\uFEFF/, ""));
		if (!isObject(pkg) || !isObject(pkg.pi)) return null;
		const manifest = {};
		for (const field of MANIFEST_FIELDS) {
			const entries = pkg.pi[field];
			if (Array.isArray(entries) && entries.every((entry) => typeof entry === "string")) manifest[field] = entries;
		}
		return manifest;
	} catch {
		return null;
	}
}

/** True when the path is a directory (a symlink to one included), false when it is not or cannot be read. */
function isDirectoryPath(path, fs) {
	try {
		return fs.statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/**
 * pi's resolveExtensionEntries: a directory's declared entries (a package.json `pi.extensions` list, the
 * ones that exist), else `index.ts`, else `index.js`, else null.
 *
 * One deliberate difference (issue #544's review): a declared entry that is a DIRECTORY is skipped and
 * recorded in `skipped` as `manifest-dir`. pi's own discovery hands that directory to its module loader,
 * which imports it as a module; the runner can only hand pi paths, and pi reads a directory PATH as a
 * package root instead, which is a different load. Skipping it and saying so beats loading something else.
 * The other declared entries still count, and the index fallback is still closed, as in pi, because pi's
 * list was non-empty.
 */
function directoryExtensionEntries(dir, fs, skipped = []) {
	const packageJsonPath = join(dir, "package.json");
	if (fs.existsSync(packageJsonPath)) {
		const declared = (readManifest(packageJsonPath, fs)?.extensions ?? [])
			.map((entry) => resolve(dir, entry))
			.filter((entry) => fs.existsSync(entry));
		if (declared.length > 0) {
			const entries = [];
			for (const entry of declared) {
				if (isDirectoryPath(entry, fs)) skipped.push({ path: entry, kind: "manifest-dir" });
				else entries.push(entry);
			}
			return entries;
		}
	}
	for (const index of ["index.ts", "index.js"]) {
		const path = join(dir, index);
		if (fs.existsSync(path)) return [path];
	}
	return null;
}

/** pi's prefixIgnorePattern with an empty prefix: the patterns of one ignore file at the root. */
function ignorePatterns(content) {
	const patterns = [];
	for (const line of content.split(/\r?\n/)) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		if (trimmed.startsWith("#") && !trimmed.startsWith("\\#")) continue;
		let pattern = line;
		let negated = false;
		if (pattern.startsWith("!")) {
			negated = true;
			pattern = pattern.slice(1);
		} else if (pattern.startsWith("\\!")) {
			pattern = pattern.slice(1);
		}
		if (pattern.startsWith("/")) pattern = pattern.slice(1);
		patterns.push(negated ? `!${pattern}` : pattern);
	}
	return patterns;
}

/**
 * The extension entries in one extensions directory, by pi 0.99.1's own discovery rule: the rule pi
 * applies to `~/.pi/agent/extensions` (collectAutoExtensionEntries in core/package-manager.js), which is
 * the directory `import-pi` copies the overlay's `extensions/` from (issue #544).
 *
 * Why the runner lists the entries instead of handing pi the directory. pi reads an explicit DIRECTORY
 * path as a package root: a `pi` manifest, else `extensions/ skills/ prompts/ themes/` subfolders, else
 * the directory ITSELF is one extension. A plain folder of loose files is the last case, so pi imports
 * the folder, fails "Cannot find module", and records it only in getExtensions().errors. Only a folder
 * holding `index.js` ever loaded. A FILE path is loaded as that one extension, so listing the entries
 * gives the overlay exactly what the same folder gives pi on the operator's own machine.
 *
 * The rule, in pi's order: the directory's own entries win outright (a package.json `pi.extensions`
 * list, else `index.ts`, else `index.js`); otherwise each entry not starting with `.`, not
 * `node_modules`, and not matched by the root's `.gitignore`/`.ignore`/`.fdignore`: a `*.ts` or `*.js`
 * file is an extension, and a subdirectory contributes its own entries by the same first step. One
 * level only. Symlinks are followed; a dangling one is skipped. Directory order is readdir's, as in pi.
 * A manifest entry that names a directory is the one difference: it is skipped into `skipped` (see
 * directoryExtensionEntries). An ignore file with no matcher to read it throws (see overlayExtensionEntries).
 * An absent or unreadable directory yields none. Each step is pinned against pi's source in
 * pinned-api.test.mjs and checked against pi's own discovery in loader.test.mjs.
 *
 * `fs` and `makeIgnore` are injected only so the rule is unit-testable without pi or a disk.
 */
export function discoverExtensionEntries(dir, { fs = nodeFs, makeIgnore = piIgnoreMatcher, skipped = [] } = {}) {
	const entries = [];
	if (!fs.existsSync(dir)) return entries;
	const own = directoryExtensionEntries(dir, fs, skipped);
	if (own) return own;
	let matcher = null;
	for (const name of EXTENSION_IGNORE_FILES) {
		const ignorePath = join(dir, name);
		if (!fs.existsSync(ignorePath)) continue;
		let patterns = [];
		try {
			patterns = ignorePatterns(fs.readFileSync(ignorePath, "utf8"));
		} catch {}
		if (patterns.length === 0) continue;
		// OUTSIDE the read's catch, on purpose: an ignore file pi would honour with no matcher to honour it is
		// not a file to skip quietly. The throw reaches overlayExtensionEntries, which withholds the overlay.
		matcher ??= makeIgnore();
		matcher.add(patterns);
	}
	try {
		for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
			if (entry.name.startsWith(".")) continue;
			if (entry.name === "node_modules") continue;
			const fullPath = join(dir, entry.name);
			let isDir = entry.isDirectory();
			let isFile = entry.isFile();
			if (entry.isSymbolicLink()) {
				try {
					const stats = fs.statSync(fullPath);
					isDir = stats.isDirectory();
					isFile = stats.isFile();
				} catch {
					continue;
				}
			}
			const relPath = relative(dir, fullPath).split(sep).join("/");
			if (matcher?.ignores(isDir ? `${relPath}/` : relPath)) continue;
			if (isFile && (entry.name.endsWith(".ts") || entry.name.endsWith(".js"))) {
				entries.push(fullPath);
			} else if (isDir) {
				const nested = directoryExtensionEntries(fullPath, fs, skipped);
				if (nested) entries.push(...nested);
			}
		}
	} catch {}
	return entries;
}

/**
 * A root `pi.extensions` entry pi's package reading would have expanded and the discovery rule takes as a plain
 * path: a glob (`*`, `?`) or an override pattern (`!`, `+`, `-`, pi's isOverridePattern prefixes).
 */
const MANIFEST_PATTERN_RE = /[*?]|^[!+-]/;

/**
 * The overlay's list without what `run.excludeExtensions` names, by the first path segment under `dir`, which is how the record and a
 * host's publication name an entry. Here, on the paths, because pi imports a module and runs its factory while it loads: its
 * `extensionsOverride` hands over what already ran. A `skipped` entry goes too: it did not load, and a name the trigger took away is no
 * failure to report.
 */
export function withoutExcludedEntries({ entries, skipped }, dir, excluded) {
	if (excluded.length === 0) return { entries, skipped };
	const named = (path) => {
		const segment = relative(dir, path).split(sep)[0];
		return excluded.some((name) => overlayEntryNamed(name, segment));
	};
	return { entries: entries.filter((path) => !named(path)), skipped: skipped.filter(({ path }) => !named(path)) };
}

/**
 * What an extensions folder holds that loaded before issue #544 and does not now, or loads differently: pi
 * read the folder as a package root, so a root `pi` manifest's skills, prompts and themes loaded, its
 * `pi.extensions` globs and `!` excludes were expanded, and without a manifest the `extensions/ skills/
 * prompts/ themes/` subfolders loaded. pi's discovery rule loads extensions only, from files, and reads a
 * manifest's entries as paths. Returns the parts, in a fixed order, so the runner can say once what changed.
 *
 * Only parts that loaded something are named: a manifest field must list at least one entry, a convention
 * folder must be a directory, and a folder the discovery rule still loads an extension from (a
 * `themes/index.js`, say) is not unused.
 */
export function legacyOverlayLayout(dir, { fs = nodeFs } = {}) {
	if (!fs.existsSync(dir)) return [];
	const packageJsonPath = join(dir, "package.json");
	const manifest = fs.existsSync(packageJsonPath) ? readManifest(packageJsonPath, fs) : null;
	if (manifest) {
		const parts = [];
		const declared = manifest.extensions ?? [];
		// Patterns are not expanded, and a list none of whose entries exists falls through to the loose files.
		const patterned = declared.some((entry) => MANIFEST_PATTERN_RE.test(entry));
		const noneExist = declared.length > 0 && !declared.some((entry) => fs.existsSync(resolve(dir, entry)));
		if (patterned || noneExist) parts.push("package.json pi.extensions patterns");
		for (const field of MANIFEST_FIELDS) {
			if (field !== "extensions" && manifest[field]?.length) parts.push(`package.json pi.${field}`);
		}
		return parts;
	}
	return MANIFEST_FIELDS.filter((field) => {
		const folder = join(dir, field);
		if (!isDirectoryPath(folder, fs)) return false;
		return !(directoryExtensionEntries(folder, fs)?.length > 0);
	}).map((field) => `${field}/`);
}

/**
 * The overlay's extension entries as the runner hands them to pi, plus what it has to say about them.
 *
 * - `entries`: discoverExtensionEntries' list.
 * - `skipped`: manifest entries that name a directory, reported by reportExtensionLoadErrors as
 *   `manifest-dir` in the same `extension_load_failed` line as pi's own failures.
 * - One `overlay_extensions_layout` line when the folder holds a layout that loaded before issue #544
 *   and is not used now (legacyOverlayLayout), naming the parts only.
 * - FAIL CLOSED when an ignore file is present and pi's matcher cannot be loaded: no entry is passed, and
 *   one `overlay_extensions_withheld` line says why. Loading every file an ignore file excludes would run
 *   code the operator marked as not an extension.
 */
export function overlayExtensionEntries(dir, { log = defaultLog, fs = nodeFs, makeIgnore = piIgnoreMatcher } = {}) {
	const skipped = [];
	let entries;
	try {
		entries = discoverExtensionEntries(dir, { fs, makeIgnore, skipped });
	} catch {
		log("overlay_extensions_withheld", { reason: "ignore-matcher-unavailable", root: dir });
		return { entries: [], skipped: [] };
	}
	const unused = legacyOverlayLayout(dir, { fs });
	if (unused.length > 0) log("overlay_extensions_layout", { root: dir, unused });
	return { entries, skipped };
}

/**
 * Say which extensions failed to load (issue #544). pi records a load failure only in
 * `getExtensions().errors` (`{ path, error }`, the LoadExtensionsResult the loader hands
 * extensionsOverride), and nothing read it, so a job ran without an extension and nothing said so.
 *
 * One `extension_load_failed` line per load, naming each entry by its path RELATIVE to the root that
 * holds it (its entry name when no known root does), plus that root and a fixed `kind`: `conflict` when
 * the entry did load but pi reports a tool or flag name it shares with another, `load`
 * otherwise, and `manifest-dir` for a manifest entry naming a directory, which the runner skipped before
 * pi saw it (`skipped`, from overlayExtensionEntries). Never the error text: pi's message can quote the module's source or a stack, and a run log
 * is shipped. An error for a path that does not exist is not a failed extension: it is pi's note on a
 * configured root that is absent, which `/job/pi/extensions` is on every job, so it is left out rather
 * than logged on every run.
 */
export function reportExtensionLoadErrors(base, { roots = [], log = defaultLog, exists = existsSync, skipped = [] } = {}) {
	const loaded = new Set((base?.extensions ?? []).map((extension) => extension?.path));
	const failed = [];
	const named = (path) => {
		const root = owningRoot(path, roots);
		const inRoot = root ? relative(root, path).split(sep).join("/") : "";
		return { entry: inRoot || extensionEntryName(path), root };
	};
	// What the runner skipped before pi saw it (a manifest entry naming a directory), on the same line.
	for (const { path, kind } of skipped) failed.push({ ...named(path), kind });
	for (const error of base?.errors ?? []) {
		const path = error?.path;
		if (typeof path !== "string" || path === "") continue;
		if (!path.startsWith("builtin:") && !exists(path)) continue;
		failed.push({ ...named(path), kind: loaded.has(path) ? "conflict" : "load" });
	}
	if (failed.length > 0) log("extension_load_failed", { extensions: failed });
	return base;
}

/**
 * Re-impose protected-root precedence on the skills pi loaded -- REQ-GLOBAL-PI-OVERLAY's "repo wins
 * on conflict", enforced rather than merely documented.
 *
 * The fact this exists for: pi builds skillPaths as `mergePaths(cliEnabledSkills,
 * additionalSkillPaths)`, so the paths a staged package contributes through its `pi` manifest come
 * FIRST regardless of where we listed the package in additionalExtensionPaths, and `loadSkills` is
 * first-path-wins. Left alone, a package's `deploy` is the one pi KEEPS and the repo's is dropped to a
 * `{type:"collision"}` diagnostic. Reordering our own paths cannot change that -- that ordering is
 * pi's.
 *
 * The RESULT, though, is ours. `DefaultResourceLoaderOptions.skillsOverride` is a declared option on
 * the pinned loader, called with `{skills, diagnostics}` the moment loadSkills returns and before the
 * loader stores anything. This is not a workaround for a missing lever; it IS the lever, and using it
 * is what keeps the requirement's promise true instead of leaving the job to be refused for a
 * precedence the SDK was willing to hand over.
 *
 * The substitute comes from pi's own public `loadSkillsFromDir` with `source: "path"` -- the source
 * `loadSkills` itself assigns to an explicit skill path -- so the skill that ends up in force is what
 * pi would have kept had the package never shipped the name. Parsing SKILL.md here instead would be a
 * second, divergent reader of a format we do not own, and it would drift silently.
 *
 * Protected roots are consulted IN ORDER, first name wins, mirroring additionalSkillPaths (repo before
 * overlay) -- so a repo skill still beats an overlay skill of the same name.
 *
 * pi's collision diagnostic is left EXACTLY as pi wrote it. It is a true record of what the raw load
 * produced and it is what packages.mjs findShadowedSkills reads to tell the operator that a staged
 * package tried to take a repo skill's name. The substitution appends its OWN collision diagnostic
 * naming the enforced winner, so both stages are on the record and neither has to be inferred from the
 * other.
 *
 * A job with no staged packages returns untouched, which is also why the protected roots are not read
 * a second time on the overwhelmingly common path. `loadDir` is injected only so the decision is
 * unit-testable without a skills tree on disk.
 */
export function enforceProtectedSkillPrecedence(
	base,
	{ packageRoots = [], protectedRoots = [], loadDir = loadSkillsFromDir } = {},
) {
	const skills = base?.skills ?? [];
	const diagnostics = base?.diagnostics ?? [];
	if (packageRoots.length === 0 || protectedRoots.length === 0) return { skills, diagnostics };

	const protectedByName = new Map();
	for (const dir of protectedRoots) {
		// loadSkillsFromDir returns empty for a directory that is not there, so an unmounted overlay
		// contributes nothing rather than throwing -- the same shape pi's own load takes for it.
		for (const skill of loadDir({ dir, source: "path" })?.skills ?? []) {
			if (!protectedByName.has(skill.name)) protectedByName.set(skill.name, skill);
		}
	}

	const enforced = [];
	const resolved = skills.map((skill) => {
		// Only a skill pi kept FROM A PACKAGE can be displacing a protected one. A protected skill that
		// already won (a future pi that reorders skillPaths) is left alone, so this stays a no-op rather
		// than becoming a second, opposite bug.
		if (!isUnderAnyRoot(skill.filePath, packageRoots)) return skill;
		const winner = protectedByName.get(skill.name);
		if (!winner || winner.filePath === skill.filePath) return skill;
		enforced.push({
			type: "collision",
			message: `name "${skill.name}" collision -- protected root wins (REQ-GLOBAL-PI-OVERLAY)`,
			path: skill.filePath,
			collision: {
				resourceType: "skill",
				name: skill.name,
				winnerPath: winner.filePath,
				loserPath: skill.filePath,
			},
		});
		return winner;
	});

	return { skills: resolved, diagnostics: [...diagnostics, ...enforced] };
}

/**
 * Build the resource loader exactly as a job does.
 *
 * The contract tests import THIS function rather than constructing a loader of their
 * own -- a test that builds its own loader tests the test, not the runner.
 *
 * Every option here is load-bearing; see INT-SDK-SESSION-OPTIONS.
 *
 * THE POSTURE, stated once because three of the options below only make sense together: a job's
 * /workspace is ALWAYS the base repo at its DEFAULT-BRANCH sha. prepare-github.mjs resolves that sha
 * from a fresh API call, fetches that one commit and checks it out detached; a PR's head/base ride in
 * event.json as DATA and are never used as a clone ref. Workspace content is therefore merge-gated --
 * only someone who can land a commit on the default branch can influence it -- and merge-gated content
 * is allowed to write our agent's standing instructions. Webhook issue/PR TEXT is NOT: it stays data in
 * the user prompt, and CONST-ISSUE-TEXT-IS-DATA is untouched by any of this.
 *
 * - `noContextFiles: false` -- the repo's AGENTS.md loads, which is what pi does by default.
 *   loadProjectContextFiles walks agentDir plus EVERY ancestor of cwd; cwd is /workspace, so in the
 *   container that is the repo's own file. CONST-NO-CONTEXT-FILES-MANDATORY currently mandates `true`
 *   and is being AMENDED in this same change -- read the two together, not as a disagreement. The
 *   constraint's own wording ("anyone who can land a PR in a serviced repo") describes exactly the
 *   merge-gated population above, and its stated accepted cost was losing the repo's legitimate
 *   conventions. That is the trade being reversed. Written out rather than omitted on purpose: this
 *   option is the one the constraint's history is about, so its value is a decision on the record.
 *
 * - `noExtensions: false` -- pi discovers /workspace/.pi/extensions natively. Two non-obvious facts
 *   hold this up. (1) The flag alone is not what makes discovery fire: project resources are gated on
 *   SettingsManager.isProjectTrusted(), and SettingsManager.inMemory (run-job.mjs) reports TRUE --
 *   trust defaults to granted and nothing here revokes it, so flipping that default would silently
 *   turn this flag back into a no-op. (2) There is no double-load to worry about, because the worker's
 *   materialiser copies ONLY .pi/APPEND_SYSTEM.md and the declared files of .pi/skills/<name>/ (whole
 *   skill directories since issue #60, not just each SKILL.md) -- /job/pi/extensions is STILL never
 *   written, so discovery remains the only path a repo extension has ever had. The premise widened;
 *   the conclusion did not.
 *   What discovery may NOT bring in is the admin extension: see extensionsOverride below. A serviced
 *   repo can ship one (this repo does), and it would hand a job container the paid-enqueue tools.
 *
 * - `extensionsOverride` is the recursion guard, and it is the reason discovery is affordable at all.
 *   It drops admin-like extensions from the loaded set -- filter, not refuse, because the operator
 *   services this repo and a refusal would end self-hosting. See dropAdminExtensions.
 *
 * - `noSkills` STAYS `true`, and that asymmetry is deliberate. The repo's skills already reach the
 *   agent through the materialised /job/pi/skills below: the same content, read out of the pinned sha
 *   with `git cat-file` (no working tree, no symlink following) onto a read-only mount. Discovery would
 *   register every one of them a SECOND time under /workspace/.pi/skills, and pi's loadSkills is
 *   first-path-wins over the merged path list with the discovered copy FIRST -- so the mount would stop
 *   being the copy in force and would be demoted to a `{type:"collision"}` diagnostic. That also feeds
 *   the skillsOverride enforcement below, which decides between package roots and protected roots and
 *   has no case for the same protected skill arriving twice. Same content, no benefit, real breakage.
 *
 * - Guardrails are read EXPLICITLY, not discovered -- and that matters MORE under the relaxed flags,
 *   not less. A trusted project's .pi/APPEND_SYSTEM.md shadows the global one via an early return in
 *   discoverAppendSystemPromptFile, and the project IS trusted, so a repo could otherwise silently
 *   delete the safety floor. appendSystemPromptOverride discards the discovered value entirely, which
 *   removes the class: discovery cannot shadow what it does not supply. (Project trust already routed
 *   .pi/SYSTEM.md into getSystemPrompt() before this change -- that path is gated by trust alone, not
 *   by any of the three flags here, and is touched for an answer draft alone (`repositorySystemPrompt`, #1440).)
 *
 * - `skillsOverride` is where REQ-GLOBAL-PI-OVERLAY's "repo wins on conflict" is actually
 *   enforced. Path order cannot carry it -- pi puts a staged package's skill paths first --
 *   so precedence is re-imposed on the loaded result instead. See
 *   enforceProtectedSkillPrecedence.
 */
export function buildResourceLoader({
	cwd = WORKSPACE,
	guardrailsPath = GUARDRAILS_PATH,
	jobPiDir = JOB_PI_DIR,
	globalPiDir = GLOBAL_PI_DIR,
	triggerSkillsDir = TRIGGER_SKILLS_DIR,
	outboxMount = OUTBOX_MOUNT,
	outboxProtocolPath = OUTBOX_PROTOCOL_PATH,
	portfolioPath = PORTFOLIO_SNAPSHOT_PATH,
	portfolioProtocolPath = PORTFOLIO_PROTOCOL_PATH,
	artifactsMount = ARTIFACTS_MOUNT,
	artifactsProtocolPath = ARTIFACTS_PROTOCOL_PATH,
	// ON, matching the runtime posture (REQ-GLOBAL-PI-OVERLAY): the operator staged that dir themselves,
	// so loading it is the default and PI_GLOBAL_ALLOW_EXTENSIONS=0 is the opt-out. run-job.mjs always
	// passes an explicit value, so this default is only ever seen by a directly-constructed loader --
	// which is exactly why it must not say the opposite of what a job does.
	allowGlobalExtensions = true,
	packagePaths = [],
	// Issue #800: the trigger's run.excludeExtensions. Only the overlay's are read here: the worker left the packages out of PI_PACKAGES.
	excludeExtensions = [],
	// Map<name, PromptTemplate> of the PROTECTED prompt templates (repo, then overlay), pre-loaded by
	// buildLoadedResourceLoader because the promptsOverride seam below is synchronous and a loader
	// cannot reload() inside its own override. `null` -- every job without staged packages -- makes
	// the override the identity function.
	protectedPrompts = null,
	settingsManager,
	log = defaultLog,
	// The job's MCP, codemode and tool_search extensions (REQ-MCP-OPERATOR-SERVERS, src/mcp.mjs `createJobMcp`), as
	// named inline factories: present only for a job whose trigger names MCP servers, and never `builtin: true`, so a
	// `builtin:<name>` path still reaches pi as an unknown built-in and project settings cannot toggle them.
	extensionFactories = [],
	// Issue #1843: false for a job of another agent, which has no use for pi's extensions: none is loaded, so none runs.
	piExtensions = true,
	watchReadOnly = false,
	watchExtensionFactories = [],
	// Issue #1840: what a read-only job's login signs in with. Every other job is handed that package among its `packagePaths`.
	adapterRoots = [],
	// Issue #1440: false for an answer draft, whose rules are its own prompt's. The repository's `.pi/SYSTEM.md` would take the place of pi's whole
	// system prompt there (`discoverSystemPromptFile`, for a trusted project, which every job's is).
	repositorySystemPrompt = true,
	mayMerge = false,
} = {}) {
	if (watchReadOnly && mayMerge !== false) throw configError("a read-only job cannot carry merge permission");
	const guardrails = guardrailsForMerge(readFileSync(guardrailsPath, "utf8"), mayMerge);
	const additions = readPromptAdditions({ globalPiDir, jobPiDir });
	// Identical global and repository files are one instruction block, with both origins still recorded.
	const personas = [...new Set([additions.overlay, additions.repository].filter(Boolean))];
	// Watch evidence has no author gate. Reject executable resources before their modules run;
	// filtering a loaded extension afterward cannot undo module-level side effects.
	if (watchReadOnly) return rememberPromptAdditions(new DefaultResourceLoader({
		cwd,
		agentDir: getAgentDir(),
		settingsManager: SettingsManager.inMemory({ ...settingsManager?.getSettings?.(), packages: [], extensions: [] }),
		noContextFiles: false,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		// Issue #1840: the package the job's login signs in with, and no other. Its root is the verified snapshot's, never the job's list of packages.
		additionalExtensionPaths: underPackages(adapterRoots, globalPiDir),
		extensionsOverride: (loaded) => reportExtensionLoadErrors(loaded, { roots: underPackages(adapterRoots, globalPiDir), log }),
		extensionFactories: watchExtensionFactories,
		additionalSkillPaths: [`${jobPiDir}/skills`, ...(existsSync(triggerSkillsDir) ? [triggerSkillsDir] : [])],
		...(repositorySystemPrompt ? {} : { systemPromptOverride: () => undefined }),
		appendSystemPromptOverride: () => [guardrails, ...personas].filter(Boolean),
	}), additions);
	// The operator's global overlay (REQ-GLOBAL-PI-OVERLAY), present only when the /opt/pi-global mount
	// exists. Persona layers BETWEEN the immutable floor and the repo persona; skills layer UNDER the
	// repo's (repo path first => repo wins a name collision, since pi's loadSkills is first-path-wins).
	const globalSkills = `${globalPiDir}/skills`;
	const globalExtensions = `${globalPiDir}/extensions`;
	const globalPrompts = `${globalPiDir}/prompts`;
	// Only a local job carries an /outbox mount; a github job has none, so its prompt never
	// pays for the protocol. Evaluated ONCE here at loader build, not per message, so the
	// assembled prompt is byte-identical across turns (CONST-PERSONA-IN-CACHED-PREFIX).
	const outboxProtocol = existsSync(outboxMount) ? readIfExists(outboxProtocolPath) : undefined;
	// The portfolio protocol (issue #505) the same way: only when the worker wrote /job/portfolio.json, which it does for a
	// job whose cron trigger the operator flagged `run.portfolio`, and read ONCE here so the prompt stays byte-identical
	// across turns. After the outbox protocol, whose channel it uses, and before the operator's and the repo's personas.
	const portfolioProtocol = existsSync(portfolioPath) ? readIfExists(portfolioProtocolPath) : undefined;
	// Issue #920: the artifacts folder the same way, only when the worker mounted /artifacts (a forge job on a host that
	// keeps them), read ONCE so the prompt stays byte-identical across turns. After the portfolio protocol and before the
	// personas, so the floor's own lines come first and an operator's or a repository's words can still add to it.
	const artifactsProtocol = existsSync(artifactsMount) ? readIfExists(artifactsProtocolPath)?.replaceAll("{artifacts}", artifactsMount) : undefined;
	// The roots a staged package may never take a skill name from. Both are listed unconditionally: a
	// root that is not mounted contributes no skill to protect, so gating it would only add a way to
	// forget one.
	const protectedSkillRoots = [`${jobPiDir}/skills`, triggerSkillsDir, globalSkills];
	// Roots the recursion guard can NAME in its log line, most specific FIRST: a staged package sits
	// under the overlay, so an overlay-first list would report a package's extension as the operator's.
	// The workspace is last because it is the catch-all -- a discovered repo extension is anywhere in it.
	const extensionRoots = [...packagePaths, `${jobPiDir}/extensions`, globalExtensions, cwd];
	// Read ONCE, here, so the layout and withheld lines are written once per job (issue #544).
	const overlay = allowGlobalExtensions ? withoutExcludedEntries(overlayExtensionEntries(globalExtensions, { log }), globalExtensions, excludeExtensions) : { entries: [], skipped: [] };

	return rememberPromptAdditions(new DefaultResourceLoader({
		cwd,
		agentDir: getAgentDir(),
		settingsManager,
		// Spread conditionally so a job without MCP servers builds the loader it always has.
		...(piExtensions && extensionFactories.length > 0 && { extensionFactories }),
		// Context files and extensions are DISCOVERED, as in any pi run: /workspace is the base repo's
		// default-branch sha, so its files are merge-gated content (see the posture note above).
		// CONST-NO-CONTEXT-FILES-MANDATORY is amended in this same change.
		noContextFiles: false,
		noExtensions: !piExtensions,
		// Skills are the exception, and it is not an oversight: the repo's skills are already mounted at
		// /job/pi/skills from the pinned sha, so discovery would only re-register the same files under a
		// second path and take the mount out of force on a first-path-wins collision. See the docstring.
		noSkills: true,
		// Repo path FIRST so a repo skill overrides a global one of the same name (first-path-wins).
		// then the trigger's INJECTED skills, then the deployment-wide overlay: repo > injected > overlay
		// (REQ-GLOBAL-PI-OVERLAY, REQ-PER-TRIGGER-SKILLS). The middle tier is the narrower operator statement,
		// "for THIS trigger", so it refines the overlay and is refined by the repo -- the same most-specific-
		// wins ordering the persona layers use. The order here is OURS: under noSkills, pi builds skillPaths as
		// mergePaths(cliEnabledSkills, additionalSkillPaths), mergePaths preserves order, and loadSkills keeps
		// the first of each name. existsSync-gated like the overlay, because an absent path becomes a permanent
		// "skill path does not exist" diagnostic, and an always-populated channel cannot detect anything.
		additionalSkillPaths: [
			`${jobPiDir}/skills`,
			...(existsSync(triggerSkillsDir) ? [triggerSkillsDir] : []),
			...(existsSync(globalSkills) ? [globalSkills] : []),
		],
		// Global overlay extensions load whenever the dir is present -- staging them IS the operator's
		// decision, so a second arming step was friction rather than safety. PI_GLOBAL_ALLOW_EXTENSIONS=0
		// is the opt-out, and any other value is refused at config load so a typo cannot silently mean
		// "load third-party code into every container" (worker/src/config.mjs, image/runner/src/config.mjs).
		// Staged pi packages (INT-CONTAINER-JOB-INPUTS) come LAST, and they do NOT ride that option: the
		// packagePaths spread below is unconditional. Two switches, deliberately, because they withhold two
		// different things. PI_GLOBAL_ALLOW_EXTENSIONS=0 makes the OVERLAY's own extensions/ dormant;
		// `run.packages: false` on a trigger withholds the staged set from that trigger's jobs, and the
		// worker has already applied it before emitting PI_PACKAGES (worker/src/env-allowlist.mjs) -- so an
		// empty packagePaths here already means "this job loads none" and re-gating it on the overlay's
		// opt-out would withhold packages the operator did arm. The honest answer to "how do I stop ALL
		// third-party extension code loading in my containers" is therefore BOTH, which is what
		// docs/global-pi-overlay.md's withhold table and docs/workflows.md tell the operator. One staged dir
		// contributes extensions AND skills AND prompts AND themes through its package.json "pi"
		// manifest: resolveExtensionSources reads the manifest and returns all four resource kinds,
		// and reload() keeps cliEnabledExtensions/cliEnabledSkills REGARDLESS of noExtensions/noSkills
		// -- those flags suppress only cwd/package DISCOVERY, never what an explicit path contributes.
		// Listed last so nothing a package ships can shadow a repo or overlay EXTENSION (first-path-
		// wins). That ordering fix does NOT extend to skills: pi puts package skill paths FIRST in
		// skillPaths no matter where the package sat here, so on the raw load a package skill wins a
		// name collision against the repo's. Skill precedence is therefore re-imposed AFTER the load,
		// through skillsOverride below.
		// With noExtensions off, reload() merges the paths DISCOVERED under /workspace/.pi/extensions
		// AFTER this whole list (`mergePaths(cliEnabledExtensions, enabledExtensions)`), so the trust
		// ordering above survives discovery: a workspace extension is last of all and shadows nothing.
		// The jobPiDir entry stays for symmetry and is normally absent -- the materialiser writes only
		// APPEND_SYSTEM.md and skills -- which is why pi reports one "path does not exist" extension
		// error on an ordinary job. Harmless, and load-bearing for tests that scope errors by root.
		// The overlay's extensions/ is passed as its ENTRIES, not as the directory (issue #544): pi reads a
		// directory path as a package root and a plain folder of loose files as ONE extension, which fails to
		// import and was never reported. discoverExtensionEntries applies pi's own rule for
		// ~/.pi/agent/extensions instead, so what loads is what the same folder loads on the operator's machine.
		// An absent dir lists nothing, as the existsSync gate did.
		additionalExtensionPaths: piExtensions ? [
			`${jobPiDir}/extensions`,
			...overlay.entries,
			...packagePaths,
		] : [],
		// The recursion guard (REQ-ADMIN-VIA-PI-EXTENSION Scope), run on the loaded extension set before
		// the loader stores it -- so the admin surface a serviced repo can now ship through discovery
		// never reaches the session's ExtensionRunner. See dropAdminExtensions.
		// Load failures are reported first, on the set pi loaded, so an admin-named entry that also failed is
		// named once as failed and never as dropped (it never loaded). See reportExtensionLoadErrors.
		extensionsOverride: (loaded) =>
			dropAdminExtensions(reportExtensionLoadErrors(loaded, { roots: extensionRoots, log, skipped: overlay.skipped }), { roots: extensionRoots, log }),
		// REQ-GLOBAL-PI-OVERLAY's "repo wins on conflict", made true rather than merely asserted. This
		// is the loader's own declared seam, run on loadSkills' result before anything is stored, so the
		// precedence pi's path ordering hands to a staged package is taken back here. Without it the
		// repo's skill is gone by the time anyone can look.
		skillsOverride: (loaded) =>
			enforceProtectedSkillPrecedence(loaded, {
				packageRoots: packagePaths,
				protectedRoots: protectedSkillRoots,
			}),
		// The operator's overlay prompt templates (issue #189, OQ-019 deferral (b)): the overlay's
		// skills and extensions already load, prompts were the kind with no channel at all. Gated like
		// the overlay skills, and merged AFTER discovery, so the repo's own .pi/prompts still wins a
		// first-path-wins name collision against the overlay -- the persona layers' most-specific-wins
		// ordering, applied to the last resource kind that lacked it.
		additionalPromptTemplatePaths: [...(existsSync(globalPrompts) ? [globalPrompts] : [])],
		// "Repo wins on conflict" for PROMPT TEMPLATES, the same inversion skillsOverride closes for
		// skills: pi merges package prompt paths FIRST and dedupePrompts is first-wins, so a staged
		// package's /review template silently replaces the repo's. That is worse for prompts than for
		// skills in one specific way: a run.command job's pre-dispatch getCommand() check forecloses an
		// unregistered command falling through to a same-named TEMPLATE, but a template that shadows a
		// PROTECTED one is invisible to that check -- this override is the second half of that hazard's
		// closure (DES-COMMAND-ENTRY-POINT).
		promptsOverride: (loaded) =>
			enforceProtectedPromptPrecedence(loaded, {
				packageRoots: packagePaths,
				protectedPrompts,
			}),
		appendSystemPromptOverride: () => [guardrails, outboxProtocol, portfolioProtocol, artifactsProtocol, ...personas].filter(Boolean),
	}), additions);
}

/**
 * REQ-GLOBAL-PI-OVERLAY's "repo wins on conflict", for prompt templates. The shape is
 * enforceProtectedSkillPrecedence's; the substitute source differs by necessity: pi exports
 * loadSkillsFromDir but no per-dir prompt loader (the exports map is closed, so the dist module is
 * not reachable by a bare specifier), which is why the protected set arrives PRE-LOADED as a Map -- read by pi's own
 * loader machinery in loadProtectedPrompts, never by a second hand-rolled parser of a format we do
 * not own.
 *
 * pi's collision diagnostics from the raw load are left exactly as written; the substitution appends
 * its own, so both stages are on the record. A job with no packages, or one whose protected roots
 * held no prompts, passes through untouched.
 */
export function enforceProtectedPromptPrecedence(base, { packageRoots = [], protectedPrompts = null } = {}) {
	const prompts = base?.prompts ?? [];
	const diagnostics = base?.diagnostics ?? [];
	if (!protectedPrompts || protectedPrompts.size === 0 || packageRoots.length === 0) return { prompts, diagnostics };

	const enforced = [];
	const resolved = prompts.map((prompt) => {
		if (!isUnderAnyRoot(prompt.filePath, packageRoots)) return prompt;
		const winner = protectedPrompts.get(prompt.name);
		if (!winner || winner.filePath === prompt.filePath) return prompt;
		enforced.push({
			type: "collision",
			message: `name "/${prompt.name}" collision -- protected root wins (REQ-GLOBAL-PI-OVERLAY)`,
			path: prompt.filePath,
			collision: {
				resourceType: "prompt",
				name: prompt.name,
				winnerPath: winner.filePath,
				loserPath: prompt.filePath,
			},
		});
		return winner;
	});

	return { prompts: resolved, diagnostics: [...diagnostics, ...enforced] };
}

/**
 * Load the PROTECTED prompt templates (the repo's .pi/prompts, then the overlay's prompts/) through a
 * second, minimal DefaultResourceLoader: everything off except explicit prompt paths. This is pi's own
 * reader reached through its public surface -- the only alternative was a hand-rolled parser of the
 * template format, which is how two readers drift (the enforceProtectedSkillPrecedence docstring's
 * argument, hit harder here because no per-dir prompt loader is exported at the pin).
 *
 * Returns null -- enforcement off -- when the job stages no packages (the overwhelmingly common path
 * pays nothing) or when no protected root exists on disk. Root order is precedence: the Map keeps the
 * FIRST of each name, so a repo template beats an overlay template before a package is ever consulted.
 */
export async function loadProtectedPrompts({ cwd = WORKSPACE, globalPiDir = GLOBAL_PI_DIR, packagePaths = [], settingsManager } = {}) {
	if (packagePaths.length === 0) return null;
	const roots = [`${cwd}/.pi/prompts`, `${globalPiDir}/prompts`].filter((dir) => existsSync(dir));
	if (roots.length === 0) return null;

	const mini = new DefaultResourceLoader({
		cwd,
		agentDir: getAgentDir(),
		settingsManager,
		noContextFiles: true,
		noExtensions: true,
		noSkills: true,
		// Suppresses DISCOVERY only; the explicit paths below still load (the same contract the main
		// loader leans on for skills, pinned by the loader tests).
		noPromptTemplates: true,
		additionalPromptTemplatePaths: roots,
	});
	await mini.reload();

	const byName = new Map();
	for (const prompt of mini.getPrompts().prompts) {
		if (!byName.has(prompt.name)) byName.set(prompt.name, prompt);
	}
	return byName;
}

/**
 * Issue #946: the loader of a role child that runs inside this runner, on a subscription's sealed runtime
 * (role-child-session.mjs). It runs NO extension code: the job's extensions would register their providers again, and the
 * adapter's second registration on a sealed runtime is refused for the whole job (community-auth-adapter.mjs). So no
 * staged package, no overlay or workspace extension, no inline factory (no `subagent`, so no nesting) and no MCP: pi's
 * built-in tools only. What it keeps is what a job's agent is told and may read: the guardrails, for the job's own merge
 * permission, and the personas, as the root's loader appends them, then the agent's prompt last, where the CLI child's
 * `--append-system-prompt` puts it; the repository's, the trigger's and the overlay's skills in the root's order; and the
 * repository's context files. Built and loaded at call time, after the seal, with the settings copy the child runs on.
 */
export async function buildRoleChildResourceLoader({
	cwd = WORKSPACE,
	guardrailsPath = GUARDRAILS_PATH,
	jobPiDir = JOB_PI_DIR,
	globalPiDir = GLOBAL_PI_DIR,
	triggerSkillsDir = TRIGGER_SKILLS_DIR,
	agentDir = getAgentDir(),
	settingsManager,
	mayMerge = false,
	agentPrompt,
} = {}) {
	const guardrails = guardrailsForMerge(readFileSync(guardrailsPath, "utf8"), mayMerge);
	const additions = readPromptAdditions({ globalPiDir, jobPiDir });
	const personas = [...new Set([additions.overlay, additions.repository].filter(Boolean))];
	const globalSkills = `${globalPiDir}/skills`;
	const loader = rememberPromptAdditions(new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		noContextFiles: false,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		additionalExtensionPaths: [],
		additionalSkillPaths: [
			`${jobPiDir}/skills`,
			...(existsSync(triggerSkillsDir) ? [triggerSkillsDir] : []),
			...(existsSync(globalSkills) ? [globalSkills] : []),
		],
		appendSystemPromptOverride: () => [guardrails, ...personas, agentPrompt].filter(Boolean),
	}), additions);
	await loader.reload();
	return loader;
}

/**
 * Build and load. Separate from buildResourceLoader so tests can assert on a
 * half-built loader if they need to, but nothing should skip this.
 *
 * createAgentSession only calls reload() on a loader it constructed ITSELF
 * (`if (!resourceLoader)`). Pass your own and nothing reloads it -- and reload() is
 * what populates the prompt. getAppendSystemPrompt() is a plain getter with no lazy
 * load, so a forgotten reload() yields an empty persona with no error and a job that
 * succeeds. This is why the tests assert the sentinel rather than trusting the wiring.
 *
 * reload() has no early return: it re-runs the entire load every call. Call it once.
 */
/** A resident's loader reads no append file: no overlay is mounted and there is no repository (`readPromptAdditions`'s shape). */
const NO_PROMPT_ADDITIONS = Object.freeze({ overlay: undefined, repository: undefined, hashes: Object.freeze({ overlay: null, repository: null }) });

/** The roots of these that are staged packages' (issue #1218): a login's reviewed package is named by its verified snapshot, and the worker mounts it read-only there. */
export const underPackages = (roots, globalPiDir = GLOBAL_PI_DIR) => (Array.isArray(roots) ? roots : []).filter((root) => typeof root === "string" && root.startsWith(`${globalPiDir}/packages/`) && !root.includes(".."));

/**
 * A resident's loader (issue #1136, INT-RESIDENT-RUNTIME-CONTRACT): only the extensions baked into its image load.
 *
 * The image's own tier is the agent dir's `extensions/` (`~/.pi/agent/extensions`, pi's user tier), where a derived image
 * puts an extension; docs/exclude-tools.md already says a job loads it from there too. Its entries are found by pi's own
 * rule for that folder (discoverExtensionEntries) and handed over as paths, with `noExtensions` on, so pi discovers
 * nothing else: no repository tier (`/workspace/.pi/extensions`, and there is no workspace), no settings packages and no
 * built-in extension. There is no overlay and no staged package either, nor any skill, prompt template, theme or context
 * file: a resident's command is the operator's code, not an agent's procedure. The agent dir and every entry must
 * resolve outside the resident's own mounts (resident.mjs `assertOutsideResidentMounts`), so nothing under /state is
 * read as configuration, whatever HOME says or a link in the image points at. The guardrails stay the system prompt's
 * floor, for any turn the command asks for. The recursion guard and the load-failure report run as for a job.
 */
export async function buildResidentResourceLoader({ agentDir = getAgentDir(), cwd = WORKSPACE, guardrailsPath = GUARDRAILS_PATH, settingsManager, extensionFactories = [], adapterRoots = [], log = defaultLog, fs = nodeFs, realpath } = {}) {
	const dir = join(agentDir, "extensions");
	const skipped = [];
	const entries = discoverExtensionEntries(dir, { fs, skipped });
	// Issue #1218: a Claude subscription's reviewed adapter, from the one root its verified snapshot names (mounted read-only
	// by the worker under the overlay's packages folder), loaded after the image's own extensions; never a staged package list.
	const adapters = underPackages(adapterRoots);
	assertOutsideResidentMounts([agentDir, ...entries, ...adapters], realpath ? { realpath } : {});
	const guardrails = guardrailsForMerge(readFileSync(guardrailsPath, "utf8"), false);
	const loader = rememberPromptAdditions(new DefaultResourceLoader({
		cwd,
		agentDir,
		settingsManager,
		...(extensionFactories.length > 0 && { extensionFactories }),
		noContextFiles: true,
		noExtensions: true,
		noSkills: true,
		noPromptTemplates: true,
		noThemes: true,
		additionalExtensionPaths: [...entries, ...adapters],
		extensionsOverride: (loaded) => dropAdminExtensions(reportExtensionLoadErrors(loaded, { roots: [dir, ...adapters], log, skipped }), { roots: [dir], log }),
		appendSystemPromptOverride: () => [guardrails],
	}), NO_PROMPT_ADDITIONS);
	await loader.reload();
	return loader;
}

export async function buildLoadedResourceLoader(options = {}) {
	// Issue #1136: a resident's runner asks for its own loader here, so the runner builds one loader on one path.
	if (options.resident === true) return buildResidentResourceLoader(options);
	// The protected prompt set must exist before the loader does: promptsOverride is a synchronous
	// seam, and a loader cannot reload() a second loader from inside its own reload. Null on the
	// package-less path, so the common job builds exactly one loader as before.
	const protectedPrompts = options.watchReadOnly ? null : options.protectedPrompts ?? (await loadProtectedPrompts(options));
	const loader = buildResourceLoader({ ...options, protectedPrompts });
	await loader.reload();
	return loader;
}
