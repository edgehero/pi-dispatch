/**
 * `POST /api/week-photo` `{ project, data }` (issue #1668, `REQ-PROJECT-PROGRESS`, `REQ-CONSOLE-SECURITY`): a photo a person adds as this week's
 * picture of a project, for hardware and for anything without a screen. `data` is the file in base64. An operator's write, so the server's own guards
 * came first (same origin, JSON alone, read-only, the body's bound).
 *
 * The file is judged by its bytes and stripped of what it says of its maker, as a To do's photo is, before anything is kept; a refused one leaves
 * nothing. It waits in Valkey for a worker that keeps files, an hour at most, and is on that machine's disk from then on.
 *
 * The audit row says that a photo was added, its type and its size: never a byte of it, nor the file's name, which the page does not send.
 */
import { TODO_PHOTO_MAX_BYTES, TODO_PHOTO_REFUSALS } from "@edgehero/pi-dispatch/todo-photo";
import { partsOf } from "@edgehero/pi-dispatch/project-parts";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { projectAt } from "../write-plans.mjs";
import { TODO_PHOTO_BODY_BYTES } from "./todo-photo-api.mjs";

export const WEEK_PHOTO_PATH = "/api/week-photo";
/** The same bound as a To do's: what a person picks is judged and cleaned first, and only then held to a week's own limit. */
export const WEEK_PHOTO_BODY_BYTES = TODO_PHOTO_BODY_BYTES;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export async function postWeekPhoto(ctx) {
  const project = isProjectId(ctx.body?.project) ? ctx.body.project : null;
  const refuse = (status, error) => {
    ctx.record({ actor: ctx.actor(), action: "write", kind: "week-photo", target: project ?? WEEK_PHOTO_PATH, outcome: "refused", reason: error });
    return ctx.json(status, { error });
  };
  const { project: _project, data, ...rest } = ctx.body;
  if ([...ctx.searchParams].length > 0 || Object.keys(rest).length > 0 || project === null || typeof data !== "string" || data === "" || data.length % 4 !== 0 || !BASE64.test(data)) return refuse(400, "This takes one project and one photo in base64, and nothing else.");
  const deps = ctx.deps.actionDeps;
  if (typeof deps?.fleet?.projectProgress?.photo !== "function") return refuse(503, "This console cannot keep a photo; see its log.");
  const at = projectAt(deps.paths, project, deps.fs);
  if (at.refusal) return refuse(409, at.refusal);
  if (partsOf(at.cur).length === 0) return refuse(409, `${project} has no parts yet, so it has no weeks to put a picture in. Name its parts first.`);
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > TODO_PHOTO_MAX_BYTES) return refuse(413, TODO_PHOTO_REFUSALS["photo-too-large"]);
  const got = await Promise.resolve().then(() => deps.fleet.projectProgress.photo(project, bytes, ctx.session.name)).catch(() => null);
  if (got === null) return refuse(503, "The photo could not be kept. Add it again.");
  if (got.refused) return refuse(got.large ? 413 : 409, got.refused);
  ctx.record({ actor: ctx.actor(), action: "write", kind: "week-photo", target: project, outcome: "ok", reason: `${got.type}, ${got.size} bytes` });
  return ctx.json(200, { photo: got });
}
