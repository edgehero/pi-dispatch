/**
 * What a change of the triggers file leaves the automations that repair health targets (issue #1316), for each preview that can take a
 * target or its rule away: the file's forms (`file-forms.mjs`) and the delete of a rule from its own History tab (`automation-delete.mjs`).
 * A module of its own, since the delete is reached by code that may import no form (`file-forms-boundary.test.mjs`).
 */
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { healthIssueRules, healthRepairTriggersOf } from "@edgehero/pi-dispatch/health-repair";
import { servedMembersOf } from "@edgehero/pi-dispatch/roadmap-drive";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { isHealthSource } from "@edgehero/pi-dispatch/watch-contract";

/**
 * Each automation that repairs the issues of health targets (`run.healthRepair`) and had one it could be started for, where `after` leaves it
 * none: said by name, since its own entry does not change. Nothing where either file does not load, which the write itself refuses.
 */
export function repairsLeftLines(doc, after) {
  let was, is;
  try { [was, is] = [doc, after].map((d) => parseTriggersDocument(JSON.stringify(d), "triggers.json")); } catch { return []; }
  const issuesOf = (d, project) => Object.entries(d.watchSources ?? {}).filter(([, s]) => isHealthSource(s) && s.project === project).flatMap(([id, s]) => s.health.targets.flatMap((t) => healthIssueRules(d, id, t.id))).map((r) => `${r.target.kind}:${r.target.repo}`);
  const projects = [...new Set(was.triggers.map((t) => t?.run?.healthRepair?.project).filter((p) => typeof p === "string"))];
  return projects.flatMap((project) => {
    const [had, has] = [issuesOf(was, project), issuesOf(is, project)];
    return healthRepairTriggersOf(was.triggers, project)
      .filter((r) => servedMembersOf([r], had).size > 0 && servedMembersOf([r], has).size === 0)
      .map(({ index }) => `${automationName(doc.triggers[index], index)} is left with nothing to repair: no health target of ${project} opens an issue for it any more. Its label still starts it`);
  });
}
