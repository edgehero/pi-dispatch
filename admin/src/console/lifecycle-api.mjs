import { lifecycleFeedEnabled, workerName } from "@edgehero/pi-dispatch/config";
import { LIFECYCLE_READ_LINES_MAX, makeLifecycleFeed, parseLifecycleCursor, readLifecycleFeed } from "@edgehero/pi-dispatch/lifecycle-feed";
import { agentReadProjection } from "../agent-read.mjs";

/**
 * The job lifecycle feed an operator surface writes into (issue #1136): the console (`writer` `console`) and the
 * `/dispatch` panel and its tools (`panel`) write only the lines of a job they remove before it ran (`cancelQueuedJob`,
 * `cancelHeldJob`) and of one they start again (issue #1780: `retryFailedJob`, `enqueueRerun`), into `logsDir`, this host's logs folder, under the name a worker on this host takes
 * (`workerName(env)`). That is the host the console or panel runs on, which may not be the host the job was queued for.
 * Null, so nothing is written and the removal goes on, when the feed is off (PI_LIFECYCLE_FEED=0) or `env` holds a
 * name or a switch the worker would refuse: neither fails over its feed.
 */
export function operatorLifecycleFeed({ logsDir, env, writer, now = Date.now } = {}) {
  try {
    if (typeof logsDir !== "string" || logsDir === "" || !lifecycleFeedEnabled(env ?? {})) return null;
    return makeLifecycleFeed({ logsDir, writer, host: workerName(env ?? {}), now });
  } catch {
    return null;
  }
}

/**
 * `GET /api/lifecycle-feed?after=<cursor>&limit=<n>` (issue #1136, `INT-JOB-LIFECYCLE-FEED`): the job lifecycle feed of
 * the host this console runs on, read after a cursor. A viewer's read like `/api/state`: every line is ids, times,
 * counts and closed codes, rebuilt through the feed's own rules as it is read (`readLifecycleFeed`), so no role sees
 * text a payload chose. An agent's copy goes through the agent projection as every other read does, which keeps every
 * field of a line but a drop's `forge`, which it withholds always, as it withholds a trigger's forge everywhere (a
 * target's repository still names the forge; a drop with a null target names it nowhere for an agent), and names a
 * local job's folder by its last part, as it does everywhere. A recovery's `recoveryOf`, a run id the line already
 * holds by its own rule, is kept for an agent too, which the projection's run record rules do not name.
 *
 * The answer is `{ lines, next }`: up to `limit` lines (1 to 500, default 500) and the cursor to ask with next. A
 * MALFORMED cursor is a 400, never read as the start; so is any other parameter, or one given twice. A well-formed
 * cursor past the end of the feed answers no lines and itself as `next`. A feed folder that cannot be read is a 503
 * that names nothing of it.
 */

/** The query, or null when it is not one this route takes. */
export function parseLifecycleQuery(params) {
  if ([...params.keys()].some((key) => !["after", "limit"].includes(key) || params.getAll(key).length !== 1)) return null;
  const after = params.get("after");
  if (after !== null && parseLifecycleCursor(after) === null) return null;
  const raw = params.get("limit");
  if (raw !== null && !/^[1-9]\d{0,2}$/.test(raw)) return null;
  const limit = raw === null ? LIFECYCLE_READ_LINES_MAX : Number(raw);
  if (limit > LIFECYCLE_READ_LINES_MAX) return null;
  return { after, limit };
}

export async function getLifecycleFeed(ctx) {
  const query = parseLifecycleQuery(ctx.searchParams);
  if (query === null) return ctx.json(400, { error: `Ask with after=YYYY-MM-DD:<byte offset> and limit=1 to ${LIFECYCLE_READ_LINES_MAX}, each once, or neither.` });
  const logsDir = ctx.deps.config?.logsDir;
  if (typeof logsDir !== "string" || logsDir === "") return ctx.json(503, { error: "This console has no logs folder, so it has no lifecycle feed to read." });
  const read = readLifecycleFeed({ logsDir, after: query.after, limit: query.limit, fs: ctx.deps.fs, now: ctx.deps.now });
  if (read.refused) return ctx.json(400, { error: "That cursor is malformed: a cursor is YYYY-MM-DD:<byte offset>." });
  if (read.unreadable) return ctx.json(503, { error: "The lifecycle feed could not be read. Try again." });
  const page = { lines: read.lines, next: read.next };
  if (ctx.session?.role !== "agent") return ctx.json(200, page);
  const shown = agentReadProjection(page);
  // The projection keeps every object of the list, so its lines are the read's, one for one, in order; each key stays
  // where the line has it.
  shown.lines = shown.lines.map((line, i) => {
    const raw = page.lines[i];
    if (typeof raw?.recoveryOf !== "string") return line;
    return Object.fromEntries(Object.keys(raw).filter((key) => key === "recoveryOf" || Object.hasOwn(line, key)).map((key) => [key, key === "recoveryOf" ? raw.recoveryOf : line[key]]));
  });
  return ctx.json(200, shown);
}
