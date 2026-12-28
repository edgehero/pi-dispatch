/** Model policy observations use pickup's resolver and never acquire a slot, reserve or start work. */
import { realpathSync } from "node:fs";
import { isAbsolute } from "node:path";
import { projectOf } from "./projects.mjs";
import { splitModelEntry, modelSelectionProblem, modelListProblem, modelOnList, namedPoolOf } from "./model-ref.mjs";
import { MODEL_POOL_UNKNOWN, resolveModelPool } from "./model-pools.mjs";
import { resolveModelRoles } from "./model-roles.mjs";
import { reviewCapOf } from "./review-stage.mjs";

/**
 * The projects a run's jobs can be in, ids and null for none, and whether that is a guess: a folder's or a named repository's one, and for
 * a forge event with no fully qualified repository every project with a member of that forge. A schedule on a repository names it in full; Azure's run.repository alone is only a
 * repository name, not enough to infer a project-qualified scope.
 */
function projectsReached(run, { projects, resolveFolder, conservativeLocal }) {
	const job = { ...run, ...(typeof run.repo !== "string" && typeof run.repository === "string" && run.kind !== "azure" ? { repo: run.repository } : {}) };
	let unknown = false;
	if (job.kind === "local" && typeof job.folder === "string") {
		try { job.folder = resolveFolder(job.folder); } catch { unknown = conservativeLocal; }
	}
	const holding = (test) => projects.filter((project) => project.members?.some((member) => typeof member === "string" && test(member))).map((project) => project.id);
	const possible = unknown ? [null, ...holding(isAbsolute)] : run.kind === "local" || typeof job.repo === "string" ? [projectOf(job, projects)] : [null, ...holding((member) => member.startsWith(`${run.kind}:`))];
	return { job, unknown, possible: [...new Set(possible)] };
}

/**
 * The runs of automations that name a shared pool (issue #1683), each as runs of an ordinary pool: one for every version its jobs can meet,
 * the common one and a project's own, by the pickup's own lookup (`resolveModelPool`), and one more for a review that has a pool of its
 * own (`review`, `reviewOfEntry`'s), under the review's cap and with none of the automation's secrets. A run that names none is as it was.
 * `checks` says each name that no pool has where the jobs run: those are refused at pickup.
 */
export function runsOnPools({ runs = [], modelPools = {}, projects = [], resolveFolder = realpathSync, conservativeLocal = false }) {
	const out = [];
	const checks = [];
	const expand = (run, label) => {
		const name = namedPoolOf(run.modelSelection);
		const { possible, unknown } = projectsReached(run, { projects, resolveFolder, conservativeLocal });
		const met = new Set();
		const without = [];
		for (const project of possible) {
			const { data, refused } = resolveModelPool(run, modelPools, project);
			if (refused) { without.push(project); continue; }
			if (met.has(data.modelPool.scope)) continue;
			met.add(data.modelPool.scope);
			out.push({ ...data, label: data.modelPool.scope === "default" ? label : `${label} (project ${data.modelPool.scope})`, project: data.modelPool.scope === "default" ? null : project, ...(unknown ? { projectUnknown: true } : {}) });
		}
		if (without.length === 0) return;
		const where = met.size === 0 ? "" : ` outside project ${[...met].join(", ")}`;
		checks.push({ ok: false, warn: met.size > 0, sourceIndex: run.sourceIndex ?? null, project: null, reason: MODEL_POOL_UNKNOWN, label: `${label}: no shared pool is named ${name}${where}, so its jobs there are refused as ${MODEL_POOL_UNKNOWN} before anything is spent`, fix: `add ${name} to modelPools in the triggers file, or name a pool that is there`, pool: { name, part: run.part ?? "work", without } });
	};
	for (const { review, ...run } of runs) {
		if (namedPoolOf(run.modelSelection) === null) out.push(run);
		else expand(run, run.label);
		if (typeof review?.pool !== "string") continue;
		const { provider: _provider, model: _model, models: _models, fallbackModels: _list, modelSelection: _pool, auxiliaryModels: _aux, decisionJob: _decides, decisionModel: _decision, ...own } = run;
		expand({ ...own, modelSelection: { strategy: "random", pool: review.pool }, maxCostUsd: reviewCapOf(review, run), secretNames: [], secretFileNames: [], part: "review" }, `${run.label}, its review`);
	}
	return { runs: out, checks };
}

/** The same role resolver as pickup, expanded over every project a broad forge trigger can reach. */
export function resolveConfiguredModelRuns({ runs = [], deployment, envList = null, modelRoles = {}, modelPools = {}, projects = [], resolveFolder = realpathSync, conservativeLocal = false }) {
	const pooled = runsOnPools({ runs, modelPools, projects, resolveFolder, conservativeLocal });
	const resolved = [];
	const checks = pooled.checks;
	for (const run of pooled.runs) {
		// A pool is already physical and reviewed. Role defaults must not invent a primary or widen it.
		if (run.modelSelection !== undefined) {
			const ceiling = run.models ?? envList;
			const invalid = modelSelectionProblem(run.modelSelection) !== null;
			// A shared pool allows its own models (issue #1683).
			const allowed = !invalid && run.modelPool !== undefined || !invalid && modelListProblem(ceiling) === null && run.modelSelection.candidates.every((entry) => {
				const ref = splitModelEntry(entry);
				return modelOnList(ceiling, ref.provider, ref.model);
			});
			if (!allowed) checks.push({ ok: false, warn: true, sourceIndex: run.sourceIndex ?? null, project: null, reason: "model-selection-policy-changed", label: `${run.label}: the random pool needs a finite allowed-model ceiling that permits every candidate`, fix: "review run.modelSelection and run.models, or PI_ALLOWED_MODELS; a candidate pool does not grant permission" });
			if (!invalid) resolved.push(run);
			continue;
		}
		if (Object.keys(modelRoles).length === 0 && !run.model?.startsWith("role:")) { resolved.push(run); continue; }
		const list = run.models ?? envList;
		const { job, unknown: projectUnknown, possible } = projectsReached({ ...run, provider: run.provider ?? deployment.provider, model: run.model ?? deployment.model, ...(list ? { models: list } : {}) }, { projects, resolveFolder, conservativeLocal });
		for (const project of possible) {
			const label = project === null ? run.label : `${run.label} (project ${project})`;
			try {
				const selected = resolveModelRoles(job, modelRoles, project, { authoredProvider: Object.hasOwn(run, "authoredProvider") ? run.authoredProvider : run.provider });
				resolved.push({ ...selected, label, project, ...(projectUnknown ? { projectUnknown: true } : {}), roleScope: selected.modelRole && Object.hasOwn(modelRoles?.[project] ?? {}, selected.modelRole) ? project : "default" });
			} catch (error) {
				checks.push({ ok: false, warn: true, sourceIndex: run.sourceIndex ?? null, project, ...(projectUnknown ? { projectUnknown: true } : {}), reason: error.modelSelectionReason ?? "model-roles-invalid", label: `${label}: reviewed model roles refuse this job (${error.modelSelectionReason ?? "model-roles-invalid"})`, fix: "review triggers.json modelRoles and this trigger's provider/model/allowed list; project roles override defaults" });
			}
		}
	}
	return { runs: resolved, checks };
}

/** The configured failover models, never arbitrary keyspace members. Non-failover jobs add no read. */
export function cooldownModelRefs(runs, deployment, { modelRoles = {}, modelPools = {}, projects = [], envList = null } = {}) {
	const refs = new Set();
	for (const run of resolveConfiguredModelRuns({ runs, deployment, envList, modelRoles, modelPools, projects }).runs) {
		const candidates = run.modelSelection?.candidates ?? (Array.isArray(run.fallbackModels) && run.fallbackModels.length ? [`${run.provider ?? deployment.provider}/${run.model ?? deployment.model}`, ...run.fallbackModels] : []);
		for (const ref of candidates) {
			if (splitModelEntry(ref)) refs.add(ref);
		}
	}
	return [...refs];
}

export const RADIUS_COST_CAP_LABEL = "Radius (pi-messages) has no verified local cost bound, including zero-rate routes and custom gateways, so the runner refuses every call under a per-job cost cap as unboundable";
export const RADIUS_COST_CAP_FIX = "use a provider with a locally bounded API for capped jobs; raising the cap or changing catalog rates cannot bound Radius: docs/costs.md";
