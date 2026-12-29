/**
 * The project id rule (issue #499, INT-PROJECTS-FILE-CONTRACT), in a module with NO imports. `run-history.mjs` checks a
 * record's `project` against it, and the admin loads run-history inside pi, so the record module must not drag the
 * projects parser's graph (config.mjs and its fs, os and child_process) in with it: the rule `model-ref.mjs` keeps for
 * the same reader. `projects.mjs` re-exports both names.
 */

/**
 * A project id: lowercase, 1 to 32 characters, free of `:`, `#` and `/`, so it can enter a run record and a Valkey key
 * without escaping.
 */
export const PROJECT_ID_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** Is this a well-formed project id? The record path's charset check. */
export function isProjectId(value) {
	return typeof value === "string" && PROJECT_ID_RE.test(value);
}

/**
 * The project ids the console's own addresses take (issue #1285): `/projects/timeline` is the Projects section's
 * Timeline, `/projects/lists` its Lists and `/projects/new` where a project is made (issue #1708), each matched before `/projects/:id`. Each maps to the words a refusal
 * and doctor say of it. A new project may not take one (the console's and the fleet chat's project writers refuse
 * it); a file that already names one still loads, doctor warns, and its Overview opens at `/projects/<id>/overview`.
 * `admin/src/console/addresses.mjs` restates the ids (it imports nothing), and a test holds the two equal.
 */
export const RESERVED_PROJECT_IDS = Object.freeze({
	timeline: "the address of the Projects section's Timeline tab (/projects/timeline)",
	lists: "the address of the Projects section's Lists tab (/projects/lists)",
	new: "the address where the console makes a project (/projects/new)",
});
