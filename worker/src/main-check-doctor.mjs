/**
 * Doctor's lines on After a merge (issue #1581, `REQ-MAIN-AFTER-MERGE`): whether what fixes main can start, from the two files alone, and whether
 * the jobs' GitHub App may write the word on open pull requests, read with the App's own JWT, so no token is made. Both are warnings: the test
 * itself and the merges that wait need neither.
 */
import { loadGitHubAuth } from "./config.mjs";
import { makeGitHubAuth } from "./get-token.mjs";
import { AFTER_MERGE_TYPE } from "./triggers.mjs";
import { fixerOf } from "./main-check-fix.mjs";

export const MAIN_DOCTOR_LIMIT = 5;
export const MAIN_DOCTOR_MS = 10_000;
const DOCS = "docs/triggers.md, \"After a merge\"";

/** The After a merge automations as doctor judges them: `{ label, kind, repo, fix, status, entry }`. */
export function mainChecksOf(triggers, labelOf) {
	return triggers.flatMap((t, index) => (t.on?.type === AFTER_MERGE_TYPE ? [{ label: labelOf(t, index), kind: t.run.kind, repo: t.run.repository, fix: t.run.main.fix ?? null, status: t.run.main.status === true, entry: t }] : []));
}

/** Why the task that fixes main could not be opened. */
const NOT = Object.freeze({
	"no-project": (c) => [`${c.repo} is in no project`, `add ${c.kind}:${c.repo} to a project, which New task needs; ${DOCS}`],
	"no-automation": (c) => [`no label automation of ${c.repo} starts on ${c.fix}`, `add a label automation for that label, or name another in run.main.fix; ${DOCS}`],
	"automation-off": (c) => [`the label automation for ${c.fix} cannot start a task (it is off, or New task does not offer it)`, `switch it on, or name another in run.main.fix; ${DOCS}`],
});

/** `entries` the triggers file's entries as written, `projects` as loaded, or null where they could not be read and nothing is said of them. */
export function mainCheckChecks({ checks, entries, projects }) {
	return checks.flatMap((c) => {
		if (c.fix === null || projects === null) return [];
		const found = fixerOf({ state: { kind: c.kind, repo: c.repo }, entry: c.entry, entries, projects });
		if (found.not === undefined) return [{ ok: true, label: `${c.label}: when ${c.repo} stops working, the automation for ${c.fix} fixes it` }];
		const [why, fix] = NOT[found.not](c);
		return [{ ok: false, warn: true, label: `${c.label}: nothing fixes ${c.repo} when its test fails: ${why}. The merges of those files wait all the same`, fix }];
	});
}

/** Whether the jobs' App may write commit statuses on each repository whose automation asks for them. Never throws. */
export async function mainCheckNetworkChecks({ env, checks, fileExists, makeAuth = makeGitHubAuth, limit = MAIN_DOCTOR_LIMIT, deadlineMs = MAIN_DOCTOR_MS }) {
	const repos = [...new Set(checks.filter((c) => c.kind === "github" && c.status).map((c) => c.repo))];
	if (repos.length === 0) return [];
	let identity;
	try { identity = loadGitHubAuth(env, fileExists); } catch { return []; }
	// What a personal token or `gh` may do is not told by GitHub ahead of a write.
	if (identity.source !== "app") return [];
	const lines = [];
	for (const repo of repos.slice(0, limit)) {
		let timer;
		const late = new Promise((resolve) => { timer = setTimeout(() => resolve(null), deadlineMs); });
		const granted = await Promise.race([(async () => (await makeAuth(identity, {})).grantOn(repo))().catch(() => null), late]).finally(() => clearTimeout(timer));
		if (granted === null) lines.push({ ok: false, warn: true, label: `after a merge: GitHub did not answer what the jobs' App may do on ${repo}, so whether it can write its word on open pull requests is not known`, fix: "run doctor again" });
		else if (granted?.statuses === "write") lines.push({ ok: true, label: `after a merge: the jobs' App can write its word on open pull requests of ${repo}` });
		else lines.push({ ok: false, warn: true, label: `after a merge: the jobs' App has no Commit statuses permission on ${repo}, so open pull requests do not say whether the default branch works; everything else goes on`, fix: `give the App Commit statuses: Read and write and accept it on the installation, or take run.main.status away; ${DOCS}` });
	}
	if (repos.length > limit) lines.push({ ok: true, label: `after a merge: ${repos.length - limit} more repositor${repos.length - limit === 1 ? "y" : "ies"} not checked (doctor reads at most ${limit})` });
	return lines;
}
