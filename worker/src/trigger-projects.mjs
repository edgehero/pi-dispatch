/**
 * Which projects a trigger may run for, and so which size each of its jobs can get (issue #1610). Doctor, `triggers check` and
 * the console ask here, over the entries AS THE FILE HAS THEM (the loader hands on neither size field, `trigger-size.mjs`) of a
 * file the loader took. Pure.
 *
 * "May": a job's project is its repository's or folder's, decided at pickup (`projectOf`). A trigger that names one has one
 * answer; a webhook trigger names a forge, and starts jobs for every repository whose events reach the receiver, so it may run
 * for each project with a member on that forge, and for repositories in no project, which this cannot list.
 */
import { projectOf } from "./projects.mjs";
import { triggerSizeOf } from "./trigger-size.mjs";

const listOf = (v) => (Array.isArray(v) ? v : []);

/** Whether an entry starts no job as it stands: switched off (issue #1359), or a one-shot that has fired. */
const idle = (entry) => entry?.off === true || (entry?.on?.disarmed !== undefined && entry.on.disarmed !== null);

/** The ids of the projects an entry's jobs may belong to, in the projects file's order. */
export function projectsOfTrigger(entry, projects) {
	const run = entry?.run ?? {};
	const one = (job) => { const id = projectOf(job, projects); return id === null ? [] : [id]; };
	if (run.kind === "local") return typeof run.folder === "string" ? one({ kind: "local", folder: run.folder }) : [];
	if (typeof run.kind !== "string") return [];
	if (entry?.on?.type === "cron" || entry?.on?.type === "after_merge") return typeof run.repository === "string" ? one({ kind: run.kind, repo: run.repository }) : [];
	const prefix = `${run.kind}:`;
	// An Azure label or comment trigger names its repository without the Azure project around it, which no other forge's may.
	const reaches = (member) => typeof member === "string" && member.startsWith(prefix) && (typeof run.repository !== "string" || member.split("/").at(-1) === run.repository);
	return listOf(projects).filter((p) => listOf(p?.members).some(reaches)).map((p) => p.id);
}

/**
 * Every trigger that sets a size, `[{ index, entry, size, idle, projects }]` in file order: `size` as `triggerSizeOf` spells it,
 * `idle` for one that is off or spent (whose jobs still in line take it), `projects` the ids of `projectsOfTrigger`.
 */
export function sizedTriggers(entries, projects) {
	return listOf(entries).flatMap((entry, index) => {
		const size = triggerSizeOf(entry?.run);
		return size === null ? [] : [{ index, entry, size, idle: idle(entry), projects: projectsOfTrigger(entry, projects) }];
	});
}

/**
 * The flows that triggers run for `project`, `[{ flow, triggers: [{ index, memory?, cpus?, watch?, projects }] }]`, for `suggestSize`'s
 * `flows`. Only a trigger that starts jobs now: a suggestion for one that is off would be no one's to use. A watch rule is in it with no
 * size and marked `watch`, since its runs of the flow take the project's and no trigger can set theirs. A command has no flow.
 */
export function projectFlows(entries, projects, project) {
	const flows = new Map();
	listOf(entries).forEach((entry, index) => {
		const flow = entry?.run?.flow;
		if (typeof flow !== "string" || idle(entry)) return;
		const ids = projectsOfTrigger(entry, projects);
		if (!ids.includes(project)) return;
		if (!flows.has(flow)) flows.set(flow, []);
		flows.get(flow).push({ index, ...(triggerSizeOf(entry.run) ?? {}), ...(entry.on?.type === "watch" ? { watch: true } : {}), projects: ids });
	});
	return [...flows].map(([flow, triggers]) => ({ flow, triggers }));
}
