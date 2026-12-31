/**
 * Whom a hold leaves out (issue #1778, REQ-LOGIN-LIMITS): the automations and always-on automations whose own choice of a login their project
 * does not allow, or whose group nobody has, each with the project that says so. Their jobs are refused before they start, so every preview and page that could make
 * or show one asks here, and the answer is the worker's own (`chooseLogins`).
 *
 * AN AUTOMATION OF A WHOLE FORGE IS IN NO ONE PROJECT: each job is judged by its own repository's. So it is asked of every project it reaches,
 * and its answer names those: it starts for the others.
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { chooseLogins } from "@edgehero/pi-dispatch/login-limits";
import { automationScope } from "@edgehero/pi-dispatch/never-takes-effect";
import { projectOf } from "@edgehero/pi-dispatch/projects";
import { sourceForgeOf } from "@edgehero/pi-dispatch/triggers";
import { triggerMembers } from "./skills-view.mjs";

const own = (map, provider) => (map !== null && typeof map === "object" && Object.hasOwn(map, provider) ? { [provider]: map[provider] } : undefined);
/** What one level says of `provider` alone, so that a fault of another provider is not read as this one's. */
export const levelAt = (level, provider) => (level === null || level === undefined ? null : { logins: own(level.logins, provider), onlyLogins: own(level.onlyLogins, provider) });
const says = (level, provider) => { const at = levelAt(level, provider); return at !== null && (at.logins !== undefined || at.onlyLogins !== undefined); };

/** The repository every job of an automation is in, where it names one. A comment rule of Azure DevOps names it for a work item alone: a pull request brings its own. */
const repositoryOf = (entry) => (entry?.run?.kind === "azure" && entry.on?.type === "comment" ? undefined : entry?.on?.repository ?? entry?.run?.repository);

/** The projects an automation's jobs can be in, `entry` as the file has it: the one it names, or every one it reaches. Null among them for a job of none, also where it names a repository:
 * two projects of Azure DevOps can each have one of that name, and a file says no more than the name. */
export function projectsOfEntry(entry, rows) {
  // A page also draws from a file with a row that is none.
  const projects = rows.filter((row) => row !== null && typeof row === "object");
  const scope = automationScope(entry);
  if (scope !== null) return [projects.find((row) => row.id === projectOf(scope, projects)) ?? null];
  const { on = {}, run = {} } = entry ?? {};
  const row = { type: on.type, runKind: run.kind, forge: run.kind === "local" ? sourceForgeOf(entry) : run.kind, repository: repositoryOf(entry), folder: run.folder };
  return [null, ...projects.filter((project) => triggerMembers(row, project.members ?? []).length > 0)];
}

/** The projects of `among` that leave no login for what `level` chose of `provider`: `[{ project, refused, group? }]`, `project` null where it needs none for that. */
export const leavesOut = (level, among, groups, provider) => among.flatMap((project) => {
  const got = chooseLogins({ automation: levelAt(level, provider), project: levelAt(project, provider), groups });
  return got.refused === undefined ? [] : [{ project, refused: got.refused, ...(got.group === undefined ? {} : { group: got.group }) }];
});

/** The logins of `provider` that an automation's jobs may use, over every project it reaches: what a line may say pays, or paid, for it. */
export const mayUse = (entry, projects, groups, provider) => new Set(projectsOfEntry(entry, projects).flatMap((project) => chooseLogins({ automation: levelAt(entry?.run, provider), project: levelAt(project, provider), groups }).allowed?.[provider] ?? []));

/**
 * Everyone who is left out for `provider`: `[{ kind, name, index?, level, projects }]`, `projects` the ids that leave them out, empty where it is
 * their own word, and `whole` false for one of a whole forge, whose other jobs start. One that names a repository has no jobs of no project beside those of the projects that have it. Only who has a word of their own: a project that is wrong by itself is its own page's to say.
 */
export function leftOutOf({ triggers = [], residents = {}, projects = [], groups = {}, provider }) {
  const row = (level, among, more, one = false) => {
    const out = says(level, provider) ? leavesOut(level, among, groups, provider) : [];
    return out.length === 0 ? [] : [{ ...more, level, whole: among.every((project) => (one && project === null) || out.some((row) => row.project === project)), projects: [...new Set(out.flatMap(({ project }) => (project === null ? [] : [project.id])))] }];
  };
  return [
    ...triggers.flatMap((entry, index) => row(entry?.run, projectsOfEntry(entry, projects), { kind: "automation", index, name: automationName(entry, index, () => `Row ${index + 1}`) }, typeof repositoryOf(entry) === "string")),
    ...Object.entries(residents ?? {}).flatMap(([name, entry]) => row({ logins: entry?.logins }, [projects.find((one) => one?.id === entry?.project) ?? null], { kind: "resident", name })),
  ];
}
