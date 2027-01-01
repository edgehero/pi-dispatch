/**
 * The models behind a shared pool's name, for the console's readers (issue #1683). An automation that draws from a shared pool holds the
 * pool's name alone; the worker looks it up at pickup (`resolveModelPool`), and every page, preview and estimate asks here for the same.
 */
import { readFileSync } from "node:fs";
import { modelSelectionWeight, namedPoolOf } from "@edgehero/pi-dispatch/model-ref";
import { isModelPoolName, modelPoolFor, modelPoolVersions, poolsNamedBy, validateModelPools } from "@edgehero/pi-dispatch/model-pools";
import { isProjectId, parseProjects, projectOf } from "@edgehero/pi-dispatch/projects";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";

/** A pool's name as a page writes it: `strong` in the file is Strong here. */
export const poolTitleOf = (name) => `${String(name).charAt(0).toUpperCase()}${String(name).slice(1)}`;

/** The `modelPools` of a file already parsed as JSON, `{}` for a file without them or with ones the loader refuses. */
export function poolsIn(raw) {
  try { return raw?.modelPools === undefined ? {} : validateModelPools(raw.modelPools); } catch { return {}; }
}

/**
 * What a list says of an automation's `run` that names a shared pool: `modelPool`, its name with the version its jobs meet (`scope`) and
 * the projects that have one of their own, or `missing` where no pool has the name, and `selection`, that version as a pool of models.
 * Null for a run that names none. `project` is the project its jobs are in, undefined where the row does not say; the version for every
 * project then speaks for it.
 */
export function poolShown(run, pools, project) {
  const name = namedPoolOf(run?.modelSelection);
  if (name === null) return null;
  const own = Object.keys(pools).filter((scope) => scope !== "default" && Object.hasOwn(pools[scope], name));
  const found = project === undefined ? modelPoolVersions(pools, name, [null, ...own])[0] ?? null : modelPoolFor(pools, name, project);
  if (found === null) return { modelPool: { name, missing: true } };
  return { modelPool: { name, scope: found.scope, ...(project === undefined && own.length > 0 ? { also: own.filter((scope) => scope !== found.scope) } : {}) }, selection: { strategy: "random", candidates: [...found.pool.candidates], ...(found.pool.weights === undefined ? {} : { weights: { ...found.pool.weights } }), ...(found.pool.agents === undefined ? {} : { agents: structuredClone(found.pool.agents) }) } };
}

/** A row's `modelPool` again, each part judged, for a list that takes nothing a caller added; null for one that holds no name. */
export function modelPoolShown(pool) {
  if (!isModelPoolName(pool?.name)) return null;
  if (pool.missing === true) return { name: pool.name, missing: true };
  const scoped = (id) => id === "default" || isProjectId(id);
  return { name: pool.name, ...(scoped(pool.scope) ? { scope: pool.scope } : {}), ...(Array.isArray(pool.also) ? { also: pool.also.filter(isProjectId).slice(0, 128) } : {}) };
}

/**
 * The pools and projects as the files hold them now, for `estimateReserve`'s `pools`: it asks only of a job that names a shared pool, and
 * a file that does not read throws, which leaves that job's figure unknown. Read once for each reader made.
 */
export function poolReader({ triggersPath, projectsFile = null, fs = { readFileSync } }) {
  let facts = null;
  const read = () => {
    let text;
    // No triggers file yet is no pools and no roles, as the worker reads it. One that is there and does not read throws.
    try { text = triggersPath ? fs.readFileSync(triggersPath, "utf8") : null; } catch (error) { if (error?.code !== "ENOENT") throw error; text = null; }
    const { modelPools, modelRoles } = text === null ? {} : parseTriggersDocument(text, triggersPath);
    return { modelPools: modelPools ?? {}, modelRoles: modelRoles ?? {} };
  };
  return () => (facts ??= {
    ...read(),
    projects: projectsFile ? parseProjects(fs.readFileSync(projectsFile, "utf8"), projectsFile) : [],
  });
}

/** The pool a job names, as it stands for that job's own project: `{ name, scope, candidates, weights? }`, `missing` or `unread` beside the name alone, or null for a job that names none. `pools` is `poolReader`'s. */
export function poolOfJob(data, pools) {
  const name = namedPoolOf(data?.modelSelection);
  if (name === null) return null;
  try {
    const read = pools();
    const found = modelPoolFor(read.modelPools, name, projectOf(typeof data.repo !== "string" && typeof data.repository === "string" ? { ...data, repo: data.repository } : data, read.projects));
    return found === null ? { name, missing: true } : { name, scope: found.scope, ...found.pool };
  } catch { return { name, unread: true }; }
}

/** Every model the shared pool an automation's `run` names can hold for a job of it, in each of the pool's versions; none for a run that names none. */
export function modelsOfPools(run, modelPools) {
  return [...new Set(poolsNamedBy(run).flatMap(({ name }) => Object.values(modelPools).flatMap((row) => (Object.hasOwn(row, name) ? row[name].candidates : []))))];
}

/** An automation's `run` with the models of the shared pool it names in the name's place, as its jobs take them; the same run where it names none. A name no pool has leaves none. */
export function runWithPool(run, pools, project) {
  const shown = poolShown(run, pools, project);
  if (shown === null) return run;
  const selection = shown.selection ?? { strategy: "random", candidates: [] };
  return { ...run, modelSelection: selection, models: selection.candidates, modelPool: shown.modelPool };
}

/** The project an automation's `run` puts its jobs in where the file alone says it: a folder's or a named repository's. Undefined elsewhere. */
export function projectOfRun(run, projects) {
  if (run?.kind === "local") return typeof run.folder === "string" ? projectOf(run, projects) : undefined;
  return typeof run?.repository === "string" && run.kind !== "azure" ? projectOf({ ...run, repo: run.repository }, projects) : undefined;
}

/** A row with the models of the shared pool its automation names: `modelSelection` as for a pool of its own, and `modelPool` the name. */
export function withPool(display, run, pools, projects) {
  const shown = display ? poolShown(run, pools, projects === null ? undefined : projectOfRun(run, projects)) : null;
  return shown === null ? display : { ...display, modelPool: shown.modelPool, ...(shown.selection === undefined ? {} : { modelSelection: shown.selection }) };
}
/** What each model of a pool weighs in all, where the file gives a weight or a split between agents (issue #1778), or null where every one weighs the same. */
export function poolTotals(pool) {
  if (pool?.agents === undefined || pool.agents === null) return pool?.weights ?? null;
  return Object.fromEntries((pool.candidates ?? []).map((one) => one?.ref ?? one).map((ref) => [ref, modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, ref)]));
}
