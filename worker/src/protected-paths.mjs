/**
 * The files a job never changes on its own (issue #1571): the merge grant's floor (`floorWord`, merge-grant.mjs) without the
 * manifests, in one list. The grant reads its floor from here, the worker judges a proposed change by it, and the runner's
 * `request_approval` refuses any other file by it. The runner holds a byte-identical copy (image/runner/src/protected-paths.mjs),
 * which a test compares, so what pi is told, what a person approves and what a merge asks a person for are one list.
 *
 * It imports nothing.
 */

/** The approval gate a proposed change waits behind, `run.gates`' own word. No council settles it (`COUNCIL_NEVER`). */
export const PROTECTED_CHANGE_GATE = "protected-change";

/** CI and review-rule paths of every forge, matched from the repository root (GitHub reads CODEOWNERS from the root, `docs/` and `.github/`). */
export const CI_PREFIXES = Object.freeze([".github/", ".gitlab/", ".forgejo/", ".gitea/", ".azure-pipelines/", ".circleci/", ".buildkite/", ".woodpecker/", ".husky/"]);
export const CI_FILES = Object.freeze([".gitlab-ci.yml", "azure-pipelines.yml", ".travis.yml", "Jenkinsfile", "bitbucket-pipelines.yml", ".drone.yml", ".woodpecker.yml", ".gitmodules", ".pre-commit-config.yaml", "CODEOWNERS", "docs/CODEOWNERS"]);
/**
 * Names on the floor at ANY depth: a nested `.gitattributes` can choose a filter or hide a diff from a person's review
 * (`linguist-generated`), as the root one can.
 */
export const CI_NAMES_ANYWHERE = Object.freeze([".gitattributes"]);
/** pi's own directories and context files, lower-cased: protected at the root in any casing (trust-paths.mjs holds their names; a test compares). */
export const TRUST_ROOTS = Object.freeze([".pi", ".agents", "agents.override.md", "agents.md", "claude.md"]);
/** The two directories that are protected at any depth. */
export const TRUST_DIRS = Object.freeze([".pi", ".agents"]);

/** `glob` as an anchored regular expression over a repository-relative path. */
function globRegex(glob) {
	const segments = glob.split("/");
	let out = "";
	segments.forEach((segment, i) => {
		const last = i === segments.length - 1;
		if (segment === "**") {
			out += last ? ".*" : "(?:[^/]+/)*";
			return;
		}
		out += segment.replace(/[.+^${}()|[\]\\=,~@ ]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, "[^/]");
		if (!last) out += "/";
	});
	return new RegExp(`^${out}$`);
}

/** Whether repository-relative `path` matches any of `globs`. Case-sensitive, as git and GitHub are. */
export function pathAllowed(path, globs) {
	return typeof path === "string" && globs.some((glob) => globRegex(glob).test(path));
}

/**
 * Which part of the list holds `path`: `trust-root` (what every later job reads), `ci`, `floor` for one of the deployment's own
 * (`mergeFloor` in the triggers file, issue #1315, handed in as `floor`), or null for a file a job changes itself.
 */
export function protectedWord(path, floor = []) {
	if (typeof path !== "string" || path === "") return "trust-root";
	const segments = path.split("/");
	if (TRUST_ROOTS.includes(segments[0].toLowerCase())) return "trust-root";
	if (segments.slice(0, -1).some((s) => TRUST_DIRS.includes(s))) return "trust-root";
	return CI_PREFIXES.some((prefix) => path.startsWith(prefix)) || CI_FILES.includes(path) || CI_NAMES_ANYWHERE.includes(segments[segments.length - 1]) ? "ci" : pathAllowed(path, floor) ? "floor" : null;
}

/** One proposal's bounds: a person reads every line of it. */
export const PROTECTED_FILES_MAX = 5;
export const PROTECTED_LINES_MAX = 400;
export const PROTECTED_LINE_MAX = 500;
export const PROTECTED_PATCH_MAX_BYTES = 65_536;

/**
 * What is wrong with a patch before anything reads the branch, as a sentence pi can act on, or null: its size, that it is
 * text, and the files it names; `floor` as `protectedWord` takes it. A first look alone: the worker judges the files the patch really changes.
 */
export function patchProblem(patch, floor = []) {
	if (typeof patch !== "string" || patch.trim() === "") return "The patch is empty. Write it with git diff.";
	if (new TextEncoder().encode(patch).length > PROTECTED_PATCH_MAX_BYTES) return `The patch is larger than ${PROTECTED_PATCH_MAX_BYTES / 1024} KB. Propose less at a time.`;
	if (patch.includes("\0") || /^(?:GIT binary patch|Binary files )/m.test(patch)) return "The patch holds a binary file. Only text can be proposed.";
	if (typeof patch.isWellFormed === "function" && !patch.isWellFormed()) return "The patch is not well-formed text.";
	const heads = [...patch.matchAll(/^diff --git (.*)$/gm)].map((m) => m[1]);
	if (heads.length === 0) return "The patch names no file. Write it with git diff, which starts each file with a diff --git line.";
	if (heads.length > PROTECTED_FILES_MAX) return `The patch changes more than ${PROTECTED_FILES_MAX} files. Propose fewer at a time.`;
	for (const head of heads) {
		const m = /^a\/(.+) b\/(.+)$/.exec(head);
		if (m === null || m[1] !== m[2]) return "The patch renames a file, or names one in quotes. Propose a change under the file's own plain name.";
		if (protectedWord(m[1], floor) === null) return `${JSON.stringify(m[1])} is not a protected file, so change it on the branch yourself. A proposal holds protected files only.`;
	}
	return null;
}
