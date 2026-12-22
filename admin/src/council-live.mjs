import * as nodeFs from "node:fs";
import { councilIdentity, councilOn } from "@edgehero/pi-dispatch/council-settings";
import { projectAt } from "./write-plans.mjs";

/**
 * What a project's councils are doing now, for the one question no file answers (issue #1242): whether a change of the council ends one
 * that waits or votes, and whether there is a shadow record to lose. `councilRecord` is the fleet reader's, which the project's page
 * draws from too, and `project` an entry of the projects file, its repositories part of which council it is. Null where it could not be read, or where no reader was given: a change is then said and asked, never made unseen.
 */
export async function councilLive(fleet, project) {
  if (project?.council === null || project?.council === undefined) return { running: 0, counted: 0, agreed: 0 };
  if (typeof fleet?.councilRecord !== "function") return null;
  try {
    const got = await fleet.councilRecord(project.id, councilIdentity(project.council, project.members), { fresh: true });
    if (got === null || got.unread || ![got.running, got.tally?.would, got.tally?.agreed].every(Number.isSafeInteger)) return null;
    return { running: got.running, counted: got.tally.would, agreed: got.tally.agreed };
  } catch {
    return null;
  }
}

/** The same for `project` by the projects file: what every act on a council reads first, at the page, in the chat and by a token. */
export function projectCouncilLive({ fleet, project, paths, fs = nodeFs }) {
  const at = projectAt(paths, project, fs);
  // A project the file does not have, or a file nobody can read, is the planner's to refuse in words.
  return councilLive(fleet, at.refusal ? null : at.cur);
}

/** How many councils wait or vote now over all of `projects`, for a change that may end one of any of them; null where one could not be read. */
export async function councilsRunning(fleet, projects) {
  const live = await Promise.all(projects.filter((p) => councilOn(p?.council)).map((p) => councilLive(fleet, p)));
  return live.includes(null) ? null : live.reduce((sum, { running }) => sum + running, 0);
}
