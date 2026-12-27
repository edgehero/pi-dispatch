/**
 * The photo of a To do's report (issue #1475, `DES-TODO-PHOTO`, `REQ-CONSOLE-SECURITY`), the console's one upload of a file:
 *
 *   - `POST /api/todo-photo` `{ questionId, generation, data }`, `data` the file in base64: an operator's write, so the server's own guards came
 *     first (same origin, JSON alone, read-only, the body's bound). The file is judged by its bytes and stripped of what it says of its maker
 *     before anything is kept, and a refused one leaves nothing. It is kept for the To do and named by its digest; the report that names it is
 *     an action of its own, with its preview.
 *   - `GET /api/todo-photo?id=<question>&digest=<digest>`: the photo that is kept, to an operator alone. A viewer, an agent token and the
 *     Assistant are refused before this module runs.
 *
 * The audit row says that a photo was added, its type and its digest: never a byte of it, nor the file's name, which the page does not send.
 */
import { TODO_PHOTO_MAX_BYTES, TODO_PHOTO_REFUSALS, TODO_PHOTO_TYPES, todoPhotoName } from "@edgehero/pi-dispatch/todo-photo";

export const TODO_PHOTO_PATH = "/api/todo-photo";
/** The route's own body bound: a photo just over the limit in base64 still gets the sentence that says so. */
export const TODO_PHOTO_BODY_BYTES = Math.ceil(((TODO_PHOTO_MAX_BYTES + 256 * 1024) * 4) / 3) + 4096;
/** An image, and nothing it could load or run. */
export const TODO_PHOTO_CSP = "sandbox; default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";
const ID = { test: (value) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) };
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

export async function postTodoPhoto(ctx) {
  const refuse = (status, error, reason = error) => {
    ctx.record({ actor: ctx.actor(), action: "write", kind: "todo-photo", target: ID.test(ctx.body?.questionId ?? "") ? ctx.body.questionId : TODO_PHOTO_PATH, outcome: "refused", reason });
    return ctx.json(status, { error });
  };
  const { questionId, generation, data, ...rest } = ctx.body;
  if ([...ctx.searchParams].length > 0 || Object.keys(rest).length > 0 || !ID.test(questionId ?? "") || !Number.isSafeInteger(generation) || typeof data !== "string" || data.length % 4 !== 0 || !BASE64.test(data)) return refuse(400, "This takes a To do, its generation and a photo, and nothing else.");
  const deps = ctx.deps.actionDeps;
  if (typeof deps?.rm?.keepTodoPhoto !== "function") return refuse(503, "This console cannot keep a photo; see its log.");
  const bytes = Buffer.from(data, "base64");
  if (bytes.length > TODO_PHOTO_MAX_BYTES) return refuse(413, TODO_PHOTO_REFUSALS["photo-too-large"]);
  let got;
  try {
    got = await deps.rm.keepTodoPhoto({ url: deps.paths.valkeyUrl, id: questionId, generation, bytes, by: ctx.session.name });
  } catch {
    got = { unreachable: "The photo could not be kept. Add it again." };
  }
  if (got.unreachable) return refuse(503, got.unreachable);
  if (got.refusal) return refuse(409, got.refusal);
  ctx.record({ actor: ctx.actor(), action: "write", kind: "todo-photo", target: questionId, outcome: "ok", reason: `${got.photo.type}, ${got.photo.size} bytes`, afterDigest: got.photo.digest });
  return ctx.json(200, { photo: got.photo });
}

export async function getTodoPhoto(ctx) {
  const names = [...ctx.searchParams.keys()];
  const id = ctx.searchParams.get("id");
  const digest = ctx.searchParams.get("digest");
  if (names.length !== 2 || !ID.test(id ?? "") || !ID.test(digest ?? "")) return ctx.json(400, { error: "this address takes one id and one digest, and nothing else" });
  const deps = ctx.deps.actionDeps;
  let got = null;
  try {
    got = typeof deps?.rm?.todoPhotoOf === "function" ? await deps.rm.todoPhotoOf({ url: deps.paths.valkeyUrl, id }) : null;
  } catch { /* said below, without the error's own words */ }
  if (got === null || got.unreachable) return ctx.json(503, { error: "the photo could not be read; try again" });
  if (got.photo === null || got.photo.digest !== digest || TODO_PHOTO_TYPES[got.photo.type] === undefined) return ctx.json(404, { error: "that photo is not kept any more" });
  ctx.res.writeHead(200, { "content-type": got.photo.type, "content-length": String(got.photo.bytes.length), "content-disposition": `inline; filename="${todoPhotoName(got.photo.type)}"`, "content-security-policy": TODO_PHOTO_CSP, "x-content-type-options": "nosniff", "cache-control": "no-store" });
  ctx.res.end(ctx.req?.method === "HEAD" ? undefined : got.photo.bytes);
}
