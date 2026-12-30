/**
 * What `pi-dispatch doctor` says about the triggers that set a job size of their own (issue #1610, `REQ-TRIGGER-JOB-SIZE`): each
 * with the size its jobs get, a WARNING where one can never fit this host, the live hosts or a project's share of them, and the
 * line of a fleet worker that has no triggers file to read a size from. Pure, from facts doctor already read; the size, the
 * misfit and the project of a trigger are each the worker's own function.
 */
import { OPENSHELL_BACKENDS } from "./backends.mjs";
import { neverFits, projectBudgetRow } from "./host-budget.mjs";
import { formatMemory, parseMemory, pidsLimitOf, resolveJobSize } from "./job-size.mjs";
import { cpusText } from "./size-suggest.mjs";
import { sizedTriggers } from "./trigger-projects.mjs";

const shown = (size) => `${formatMemory(size.memMiB)}, ${cpusText(size.cpuCenti)}`;
const list = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * Every trigger that sets a size, `[{ index, label, set, idle, served, own, jobs }]`. `rows` is per entry what doctor knows of it:
 * `{ label, served, own }`, `served` whether this host's worker runs its jobs and `own` the one host that does, null for any host
 * and undefined for one that is not known here. `jobs` is
 * `[{ project, size, hostShare }]`, what a job of it gets for each project it may run for, or once with no project where it runs
 * for none. Empty where a deployment setting does not parse, which has a failing line of its own.
 */
export function triggerSizeFacts({ entries = [], rows = [], projects = [], limits = [], env = {} } = {}) {
	return sizedTriggers(entries, projects).flatMap(({ index, size, idle, projects: ids }) => {
		try {
			const jobs = (ids.length > 0 ? ids : [null]).map((project) => ({ project, size: resolveJobSize({ project, limits, env, trigger: size }), hostShare: projectBudgetRow(limits, project).hostShare }));
			return [{ index, label: rows[index]?.label ?? `trigger #${index + 1}`, set: size, idle, served: rows[index]?.served !== false, own: rows[index] === undefined ? null : rows[index].own, jobs }];
		} catch {
			return [];
		}
	});
}

/**
 * What a memory a trigger sets brings along (issue #1739), in words: `, at most 1024 processes`. Nothing where its project's memory decides,
 * nor on OpenShell, whose driver has one limit for every size.
 */
export const triggerSizePidsWords = ({ memory }, venue = null) => (memory === undefined || OPENSHELL_BACKENDS.includes(venue) ? "" : `, at most ${pidsLimitOf(parseMemory(memory))} processes`);

/** What a trigger sets, in words: `memory 6g and 1 CPU`, `memory 6g, with its project's CPUs`. */
export function triggerSizeSetWords({ memory, cpus }) {
	if (cpus === undefined) return `memory ${memory}, with its project's CPUs`;
	const own = `${cpus} CPU${cpus === 1 ? "" : "s"}`;
	return memory === undefined ? `${own}, with its project's memory` : `memory ${memory} and ${own}`;
}

/** The jobs of one trigger by what they get, `[{ size, projects }]`: most triggers have one size for all their projects. */
function bySize(jobs) {
	const groups = new Map();
	for (const job of jobs) {
		const key = shown(job.size);
		if (!groups.has(key)) groups.set(key, { key, projects: [] });
		if (job.project !== null) groups.get(key).projects.push(job.project);
	}
	return [...groups.values()];
}

/**
 * One line per trigger with a size of its own, and a WARNING for each reason its jobs can never start here: above this host's
 * budget (`job-size-exceeds-host`), or above a project's `hostShare` of it (`job-size-exceeds-share`). `budget` is `{ memMiB,
 * cpuCenti }`, a number, Infinity for off or null for unknown, and the last two hold nothing back. `fleet` is whether this worker
 * declares a name: one that does not refuses such a job wherever it was queued. No warning for a trigger another host runs, nor
 * for one that is off or spent, whose size only its jobs still in line take.
 */
export function triggerSizeChecks(facts, budget, { fleet = false } = {}) {
	const checks = [];
	for (const t of facts) {
		const gets = bySize(t.jobs).map((g) => `${g.key}${g.projects.length > 0 ? ` for ${list(g.projects)}` : ""}`).join("; ");
		checks.push({ ok: true, label: `${t.label} sets its own job size: ${triggerSizeSetWords(t.set)} (its jobs run at ${gets})${t.idle ? ", and is off or spent, so only its jobs still in line take it" : t.served ? "" : ", and another host runs its jobs"}` });
		if (t.idle || !t.served) continue;
		for (const kind of ["host", "share"]) {
			const over = t.jobs.filter((job) => neverFits(job.size, budget, job.hostShare) === kind);
			if (over.length === 0) continue;
			const where = kind === "host" ? "this host's budget" : `the hostShare of this host's budget that ${list(over.map((job) => `${job.project} (${job.hostShare}%)`))} may use`;
			const size = list([...new Set(over.map((job) => shown(job.size)))]);
			const what = fleet ? `a job of it on this host's own queue is refused before anything is spent (job-size-exceeds-${kind}), and one on the shared queue waits for a host it fits on` : `every such job is refused before anything is spent (job-size-exceeds-${kind})`;
			checks.push({ ok: false, warn: true, label: `${t.label}: its job size (${size}) is larger than ${where}, so ${what}`, fix: `lower run.memory or run.cpus on that trigger${kind === "share" ? ", or raise the project's hostShare in scoped-limits.json" : ", or raise this host's budget"}` });
		}
	}
	return checks;
}

/**
 * A WARNING for each trigger whose jobs fit no live host's budget: `hosts` is `[{ name, budget }]`, those that publish one, and a
 * trigger with one host of its own (`own`) is judged on that host alone. One line per trigger, naming the projects it holds for. Its
 * jobs on the shared queue wait, as a project's do, until a host they fit on is live.
 */
export function triggerFleetSizeChecks(facts, hosts) {
	const checks = [];
	for (const t of facts) {
		const on = t.own === null ? hosts : hosts.filter((h) => h.name === t.own);
		if (t.idle || t.own === undefined || on.length === 0) continue;
		const nowhere = t.jobs.filter((job) => on.every((h) => neverFits(job.size, h.budget, job.hostShare) !== null));
		if (nowhere.length === 0) continue;
		const size = list([...new Set(nowhere.map((job) => shown(job.size)))]);
		const projects = nowhere.flatMap((job) => (job.project === null ? [] : [job.project]));
		checks.push({
			ok: false,
			warn: true,
			label: `${t.label} (${size}${projects.length > 0 ? `, for ${list(projects)}` : ""}) ${t.own === null ? "fits on no live host (its budget, or the project's hostShare of it), so its jobs on the shared queue wait (they are never refused for it) until a host it fits on is live" : `does not fit the budget of ${t.own}, the host its jobs run on, or a project's share of it, so they are refused before anything is spent`}`,
			fix: `${t.own === null ? "if a host it fits on is restarting, wait for it; else lower" : "lower"} run.memory or run.cpus on that trigger, or raise a host's budget or the project's hostShare`,
		});
	}
	return checks;
}

/**
 * The largest size a project's jobs can have here, for the lines that hold its `minJobs` against a budget, `{ size, by }`: the
 * project's own, or in each dimension a larger one that a trigger sets, `by` naming those triggers. One that is off or spent
 * does not count, nor one whose jobs `runsHere` says the host in question does not run, nor a size that `budget` can never
 * start: no room is ever kept for it.
 */
export function largestProjectSize(project, own, facts, budget, runsHere = (t) => t.served) {
	const size = { memMiB: own.memMiB, cpuCenti: own.cpuCenti };
	const by = [];
	for (const t of facts) {
		const job = t.idle || !runsHere(t) ? undefined : t.jobs.find((j) => j.project === project);
		if (job === undefined || neverFits(job.size, budget, job.hostShare) !== null || (job.size.memMiB <= own.memMiB && job.size.cpuCenti <= own.cpuCenti)) continue;
		size.memMiB = Math.max(size.memMiB, job.size.memMiB);
		size.cpuCenti = Math.max(size.cpuCenti, job.size.cpuCenti);
		by.push(t.label);
	}
	return { size, by };
}

/**
 * The line of a fleet worker (`PI_WORKER_NAME`) that has projects and no triggers file: the size of a trigger is read from the
 * worker's own file, so a job another host's file sizes runs here at its project's size. It is the secret bundles' residual, for
 * its reason: this host cannot see another host's file, so it says so where the shape allows it.
 */
export function noTriggersFileSizeChecks({ workerName, triggersFile, projects }) {
	if (typeof workerName !== "string" || workerName.trim() === "" || triggersFile || projects.length === 0) return [];
	return [{ ok: true, warn: true, label: "this fleet worker has projects but no triggers file, so it applies no trigger's own job size: a job of a trigger that sets one (run.memory, run.cpus) would run here at its project's size", fix: "keep the same triggers.json on every host (PI_TRIGGERS_FILE)" }];
}
