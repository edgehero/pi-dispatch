/**
 * A file on its way to what a person gives pi (issue #1895, `DES-GIVEN-THINGS`, `REQ-CONSOLE-SECURITY`). An operator's, each behind the server's own guards
 * (same origin, a type of body no form of another site can send, read-only, a bound):
 *
 *   - `POST /api/given` `{ name, size, paste }`: a file is about to come. `paste` ("words", or "whole" to leave nothing out) is a pasted text that is too long
 *     for a record, which its machine cleans as the console does a shorter one. The console picks the machine that keeps it, and answers with an id and how many
 *     pieces it takes.
 *   - `POST /api/given/piece?id=<id>&n=<place>`: one piece of 1 MB, as it is (`application/octet-stream`). Answers 200 once it is on its way, 429 where
 *     too much is on its way at once and the same piece is to be sent again in a moment.
 *   - `GET /api/given?id=<id>`: whether the machine has it whole.
 *   - `POST /api/given/drop` `{ id }`: one that was added to nothing goes at once.
 *
 * Only who sent a file can send more of it, ask after it or give it. What is never given goes within the hour. The audit log has that a file was added,
 * its size and the machine: never its name, which may say who a customer is.
 */
import { GIVEN_FILE_MAX_BYTES, GIVEN_PIECE_BYTES, isGivenId } from "@edgehero/pi-dispatch/given";
import { GIVEN_DROP_PATH, GIVEN_PATH, GIVEN_PIECE_PATH, GIVEN_REFUSALS, givenFileHref, isGivenPicture } from "../given-view.mjs";
import { byOf } from "./roadmap-actions.mjs";

export { GIVEN_DROP_PATH, GIVEN_PATH, GIVEN_PIECE_PATH };
export const GIVEN_PIECE_LIMIT = GIVEN_PIECE_BYTES;
const AWAY = "The deployment's Valkey did not answer. Add the file again.";

const refuser = (ctx) => (status, error) => {
  ctx.record({ actor: ctx.actor(), action: "write", kind: "given-file", target: GIVEN_PATH, outcome: "refused", reason: error });
  return ctx.json(status, { error });
};
const given = (ctx) => ctx.deps.actionDeps?.given ?? null;

export async function postGiven(ctx) {
  const refuse = refuser(ctx);
  const { name, size, paste, ...rest } = ctx.body;
  if ([...ctx.searchParams].length > 0 || Object.keys(rest).length > 0 || typeof name !== "string" || name.length > 1_000 || !Number.isSafeInteger(size) || size < 0 || ![undefined, "words", "whole"].includes(paste)) return refuse(400, "This takes a file's name and its size, and nothing else.");
  if (size === 0) return refuse(409, GIVEN_REFUSALS.empty);
  if (size > GIVEN_FILE_MAX_BYTES) return refuse(413, GIVEN_REFUSALS.size);
  const store = given(ctx);
  if (store === null) return refuse(503, "This console cannot keep a file; see its log.");
  const place = await store.place();
  if (place.blocked !== undefined) return refuse(place.unread ? 503 : 409, place.blocked);
  if (place.host === null) return refuse(409, place.why);
  const got = await store.begin({ shown: name, size, host: place.host, by: byOf(ctx), ...(paste !== undefined && { paste }) });
  if (got.error) return refuse(503, AWAY);
  if (got.refused) return refuse(409, GIVEN_REFUSALS.waiting);
  ctx.record({ actor: ctx.actor(), action: "write", kind: "given-file", target: got.file.id, outcome: "ok", reason: `${size} bytes, to ${place.host}` });
  return ctx.json(200, { file: got.file, piece: GIVEN_PIECE_BYTES, host: place.host });
}

export async function postGivenPiece(ctx) {
  const id = ctx.searchParams.get("id"), at = ctx.searchParams.get("n");
  if ([...ctx.searchParams.keys()].sort().join() !== "id,n" || !isGivenId(id) || !/^\d{1,2}$/.test(at ?? "") || !Buffer.isBuffer(ctx.body) || ctx.body.length === 0) return refuser(ctx)(400, "This takes one piece of a file, and nothing else.");
  const store = given(ctx);
  if (store === null) return ctx.json(503, { error: "This console cannot keep a file; see its log." });
  const got = await store.piece({ id, n: Number(at), data: ctx.body, by: byOf(ctx) });
  if (got.error) return ctx.json(503, { error: AWAY });
  if (got.state === "ok") return ctx.json(200, { ok: true });
  if (got.state === "wait") return ctx.json(429, { error: "Too much is on its way at once. This goes on by itself.", wait: true });
  // It was settled while it came: what the machine said of it is asked after as ever.
  if (got.state === "refused" || got.state === "kept") return ctx.json(409, { error: "This file is settled already.", settled: true });
  return ctx.json(409, { error: got.state === "gone" ? GIVEN_REFUSALS.gone : GIVEN_REFUSALS.interrupted });
}

export async function getGiven(ctx) {
  const id = ctx.searchParams.get("id");
  if ([...ctx.searchParams.keys()].join() !== "id" || !isGivenId(id)) return ctx.json(400, { error: "this address takes one id, and nothing else" });
  const got = await (given(ctx)?.fileState(id, byOf(ctx)) ?? { error: "unavailable" });
  if (got.error) return ctx.json(503, { error: AWAY });
  if (got.file === null) return ctx.json(404, { error: GIVEN_REFUSALS.gone });
  const { state, shown, size, why } = got.file;
  if (state === "refused") return ctx.json(200, { state, error: GIVEN_REFUSALS[why] ?? GIVEN_REFUSALS.disk });
  // A picture shows itself in the box, by the address the list has it at later.
  return ctx.json(200, { state, shown, size, ...(state === "kept" && isGivenPicture(got.file) && { picture: givenFileHref(got.file) }) });
}

export async function postGivenDrop(ctx) {
  const { id, ...rest } = ctx.body;
  if ([...ctx.searchParams].length > 0 || Object.keys(rest).length > 0 || !isGivenId(id)) return refuser(ctx)(400, "This takes one file's id, and nothing else.");
  const got = await (given(ctx)?.drop(id, byOf(ctx)) ?? { error: "unavailable" });
  if (got.error) return ctx.json(503, { error: AWAY });
  return ctx.json(200, { dropped: got.dropped });
}
