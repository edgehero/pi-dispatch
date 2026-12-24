/**
 * `GET /api/run-log?id=<run>` (issue #1360, `INT-CONSOLE-RUN-LOG`, `REQ-CONSOLE-SECURITY`): the last lines of the raw output this
 * console's own machine captured of one run, as plain text, to a signed-in operator who asked for it. The one place the
 * console sends any of it, and it goes nowhere else: no page, stream, state document, tool, fleet chat, agent token, audit row or
 * line of this server's own output ever holds a line.
 *
 *   - An OPERATOR'S route (`auth: "operator"`): a viewer and an agent token are refused before this module runs. A read-only
 *     console serves it: read-only means that nothing can be changed from here, and this changes nothing. `/dispatch logs`
 *     reads the same file in a terminal, where whoever reaches it is the operator and no switch narrows it.
 *   - ONE `id`, held to the run id's charset, and only of a run whose record says that very id: a name that is a file of the
 *     logs folder and no run's (`worker.out`, the service's own output) is answered as a run nobody knows.
 *   - THIS MACHINE'S file alone. Raw output does not travel (OQ-044): a run of another machine is answered with that machine's
 *     name, and nobody is asked for it.
 *   - `text/plain` with nosniff, `no-store` and a sandboxed policy with nothing allowed, so a line that is markup is text in the page
 *     (the script writes it with `textContent`) and in a tab of its own, and no browser keeps it. Bounded and cleaned by the
 *     reader (`run-log.mjs`), whose header says what that does not promise.
 *   - Not audited, as a transcript and a kept file are not: the audit log names writes, sign-ins and refusals.
 *
 * Every other answer is a fixed sentence, which names the machine at most.
 */
import { RUN_ID_RE } from "./panels/common.mjs";
import { RUN_LOG_WORDS, runLogExtent, runLogSaid } from "./run-log-words.mjs";

/** The policy the answer carries: a document that may run, load, style and send nothing. */
export const RUN_LOG_CSP = "sandbox; default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'";

/** One known parameter, once: `{ id }` or `{ refusal }`. */
export function parseRunLogQuery(params) {
  const names = [...params.keys()];
  if (names.length !== 1 || names[0] !== "id") return { refusal: "this address takes one id, and nothing else" };
  const id = params.get("id");
  return RUN_ID_RE.test(id) ? { id } : { refusal: "that is not a run's id" };
}

/** `/api/run-log`'s handler. `ctx` is the console dispatcher's (`server.mjs`); `deps.pageDeps.runLog` is wired in `cli.mjs`. */
export async function getRunLog(ctx) {
  const deps = ctx.deps.pageDeps;
  if (typeof deps?.fleet?.runById !== "function" || !deps.runLog) return ctx.json(503, { error: "this console cannot read a raw log; see its log" });
  const parsed = parseRunLogQuery(ctx.searchParams);
  if (parsed.refusal) return ctx.json(400, { error: parsed.refusal });
  let got;
  try {
    got = await deps.fleet.runById(parsed.id);
  } catch {
    got = { unreachable: true };
  }
  const record = got?.record ?? null;
  if (record === null && got?.missing !== true) return ctx.json(503, { error: "the run's record could not be read, so its log was not opened; try again" });
  if (record?.jobId !== parsed.id) return ctx.json(404, { error: "no run has that id" });
  let read;
  let state;
  try {
    state = deps.runLog.state(record);
    read = state.state === "here" ? deps.runLog.read(record) : null;
  } catch {
    // The error's own words name a path: they go nowhere.
    return ctx.json(503, { error: "its raw log could not be read; try again" });
  }
  if (state.state === "elsewhere") return ctx.json(404, { error: `it ran on ${state.host}: a raw log stays on the machine that wrote it` });
  if (state.state === "unread") return ctx.json(503, { error: RUN_LOG_WORDS.unread });
  if (read === null || read.missing) return ctx.json(404, { error: RUN_LOG_WORDS.none });
  if (read.refused) return ctx.json(409, { error: "what stands where its raw log belongs is not a file, so it was not opened" });
  // Without a script the button opens this answer by itself, so what is not known of the deployment's keys stands in it as well.
  const body = `${read.keysKnown === false ? `[${RUN_LOG_WORDS.keysUnknown}]\n\n` : ""}${read.lines.length === 0 ? (read.cut ? "Its last line is longer than what is read of a log, so none is shown." : "Its raw log is empty.") : read.lines.join("\n")}\n`;
  ctx.res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "content-security-policy": RUN_LOG_CSP, "x-content-type-options": "nosniff", "cache-control": "no-store", "x-run-log": runLogExtent(read), "x-run-log-said": runLogSaid(read) });
  ctx.res.end(ctx.req?.method === "HEAD" ? undefined : body);
}
