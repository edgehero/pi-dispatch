/**
 * The pictures of a new task (issue #1697, `DES-TASK-PICTURES`, `REQ-CONSOLE-SECURITY`), an upload of its own beside a To do's photo (todo-photo-api.mjs),
 * by the same rules:
 *
 *   - `POST /api/task-picture` `{ data }`, `data` the file in base64: an operator's write, so the server's own guards came first (same origin, JSON alone,
 *     read-only, the body's bound). The file is judged by its bytes and built again without what it says of its maker before anything is kept. It is
 *     kept an hour, and longer once a task has it; the task is an action of its own, with its preview.
 *   - `GET /api/task-picture?id=<id>`: one that is kept, to an operator alone. Everybody else is refused before this module runs.
 *   - `GET /tasks/of-picture?id=<id>`: to the task a picture came with, for the link its issue holds, which was written before it had a number. Any
 *     person's or agent's, as a task's page is: the answer is the task's own address.
 *
 * The audit row says that a picture was added, its type and its digest: never a byte of it, nor the words under it or the file's name.
 */
import { TASK_OF_PICTURE_PATH, isTaskPictureId } from "@edgehero/pi-dispatch/task-pictures";
import { TODO_PHOTO_MAX_BYTES, TODO_PHOTO_TYPES } from "@edgehero/pi-dispatch/todo-photo";
import { TASK_PICTURE_PATH, TASK_PICTURE_REFUSALS } from "../task-picture-view.mjs";
import { TODO_PHOTO_CSP } from "./todo-photo-api.mjs";

export { TASK_OF_PICTURE_PATH, TASK_PICTURE_PATH };
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export async function postTaskPicture(ctx) {
  const refuse = (status, error) => {
    ctx.record({ actor: ctx.actor(), action: "write", kind: "task-picture", target: TASK_PICTURE_PATH, outcome: "refused", reason: error });
    return ctx.json(status, { error });
  };
  const { data, ...rest } = ctx.body;
  if ([...ctx.searchParams].length > 0 || Object.keys(rest).length > 0 || typeof data !== "string" || data.length % 4 !== 0 || !BASE64.test(data)) return refuse(400, "This takes a picture, and nothing else.");
  const deps = ctx.deps.actionDeps;
  if (typeof deps?.rm?.keepTaskPicture !== "function") return refuse(503, "This console cannot keep a picture; see its log.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > TODO_PHOTO_MAX_BYTES) return refuse(413, TASK_PICTURE_REFUSALS["photo-too-large"]);
  let got;
  try {
    got = await deps.rm.keepTaskPicture({ url: deps.paths.valkeyUrl, bytes, by: ctx.session.name });
  } catch {
    got = { unreachable: "The picture could not be kept. Add it again." };
  }
  if (got.unreachable) return refuse(503, got.unreachable);
  if (got.refusal) return refuse(409, got.refusal);
  ctx.record({ actor: ctx.actor(), action: "write", kind: "task-picture", target: got.picture.id, outcome: "ok", reason: `${got.picture.type}, ${got.picture.bytes} bytes`, afterDigest: got.digest });
  return ctx.json(200, { picture: got.picture });
}

/** The one id an address names, or null. */
const idOf = (ctx) => { const names = [...ctx.searchParams.keys()]; const id = ctx.searchParams.get("id"); return names.length === 1 && isTaskPictureId(id) ? id : null; };
/** `{ picture }` (null for one that is gone), or `{ error }`. */
const readOf = async (ctx, id) => {
  try {
    return await ctx.deps.actionDeps?.taskPictures?.read(id) ?? { error: "unavailable" };
  } catch {
    return { error: "unread" };
  }
};

export async function getTaskPicture(ctx) {
  const id = idOf(ctx);
  if (id === null) return ctx.json(400, { error: "this address takes one id, and nothing else" });
  const { picture, error } = await readOf(ctx, id);
  if (error) return ctx.json(503, { error: "the picture could not be read; try again" });
  if (picture === null || TODO_PHOTO_TYPES[picture.type] === undefined) return ctx.json(404, { error: "that picture is not kept any more" });
  ctx.res.writeHead(200, { "content-type": picture.type, "content-length": String(picture.data.length), "content-disposition": `inline; filename="task-picture.${TODO_PHOTO_TYPES[picture.type]}"`, "content-security-policy": TODO_PHOTO_CSP, "x-content-type-options": "nosniff", "cache-control": "no-store" });
  ctx.res.end(ctx.req?.method === "HEAD" ? undefined : picture.data);
}

/** The task a picture came with: `{ item }`, or `{ status, sentence }`. */
export async function taskOfPicture(ctx) {
  const id = idOf(ctx);
  if (id === null) return { status: 400, sentence: "This address takes one picture's id, and nothing else." };
  const { picture, error } = await readOf(ctx, id);
  if (error) return { status: 503, sentence: "Which task this picture came with could not be read. Try again in a moment." };
  if (!picture?.item) return { status: 404, sentence: "The pictures of this task are not kept any more. Look for the task by its title on Tasks." };
  return { item: picture.item };
}
