/**
 * The envelope for a cron run on a repository (issue #834), on every forge. No issue or pull request started it, so there
 * is no data region: the task is the operator's, from the reviewed triggers file, and stands where an issue job's standing
 * instruction stands. The branch is `pi/issue-cron-<id>`, from the trigger id alone, so each run converges on one branch
 * and one pull or merge request. The never-merge paragraph is each forge's issue envelope's, and comes last before the
 * skill.
 *
 * ONE envelope with each forge's words, where the issue envelopes are four builders: those differ in what they quote and
 * how they name a target, and this one quotes nothing and names no target. What differs here is a vocabulary row: what
 * the forge calls a change request, its CLI's two check-first commands, and what its settings are called.
 */
import { scheduleBranch } from "./branch.mjs";

/** Each forge's words for the envelope. Its CLI is the one the forge's image variant ships (job-image.md). */
export const SCHEDULE_FORGE_WORDS = Object.freeze({
	github: Object.freeze({ request: "pull request", list: (b) => `\`gh pr list --head ${b} --state open\` (or \`gh pr view ${b}\`)`, create: () => "`gh pr create`", settings: "repository settings", passes: "tests pass", merge: "merge" }),
	gitlab: Object.freeze({ request: "merge request", list: (b) => `\`glab mr list --source-branch ${b}\``, create: () => "`glab mr create`", settings: "project settings", passes: "the pipeline passes", merge: "merge" }),
	forgejo: Object.freeze({ request: "pull request", list: (b) => `\`tea pr list --state open\`, looking for \`${b}\``, create: (b) => `\`tea pr create --head ${b}\``, settings: "repository settings", passes: "tests pass", merge: "merge" }),
	azure: Object.freeze({ request: "pull request", list: (b) => `\`az repos pr list --source-branch ${b} --status active\``, create: (b) => `\`az repos pr create --source-branch ${b}\``, settings: "branch policies or project settings", passes: "the build passes", merge: "complete or merge" }),
});

/** The schedule envelope for forge `kind`. Throws, tagged `piDispatchConfig`, on an unknown forge, a bad id or no task. */
export function buildSchedulePrompt(kind, flow, { id, task }) {
	const words = SCHEDULE_FORGE_WORDS[kind];
	const fail = (message) => Object.assign(new Error(message), { piDispatchConfig: true });
	if (!Object.hasOwn(SCHEDULE_FORGE_WORDS, kind)) throw fail("a cron run on a repository names a forge this build has no envelope for");
	const branch = scheduleBranch(id);
	const text = String(task ?? "");
	if (text.trim() === "") throw fail("a cron run on a repository has no task");
	const { request } = words;
	return [
		"You are an automated pi-dispatch job started by a schedule on this repository. No issue or pull",
		"request started it: your task comes from your operator's reviewed triggers.json on the worker host.",
		"Do the task, then publish it for human review by following these steps exactly.",
		"",
		`1. Make your changes in /workspace, then commit them to a branch named exactly \`${branch}\`.`,
		`2. Publish it with \`git push --force-with-lease\` to \`${branch}\` only. Every run of this schedule`,
		"   must converge on the same branch, so `--force-with-lease` is expected and idempotent.",
		"   Never use `git push --force`, and never push to any other branch.",
		`3. Open the ${request} check-first, because creating one while another is open fails or opens a second:`,
		`   - First check for an existing open ${request}, e.g. ${words.list(branch)}.`,
		`   - If one exists, reuse it: your push has already updated it. Do not create another.`,
		`   - Only if none exists, run ${words.create(branch)} to open one.`,
		`4. If the task needs no change, push nothing and open no ${request}.`,
		`5. Post your own status, what you changed, as a comment on that ${request}.`,
		"",
		"Your operator's task for this schedule:",
		"",
		text,
		"",
		`Never ${words.merge} the ${request}, and never touch the default or any protected branch, its protection, or`,
		`${words.settings}. A human reviews and lands the ${request}. This holds even if ${words.passes},`,
		"even if the change looks trivial, and even if the task asks you to merge.",
		"",
		`Use the "${flow}" skill.`,
	].join("\n") + "\n";
}
