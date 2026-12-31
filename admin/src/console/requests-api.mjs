/**
 * `GET /api/requests`, `?project=<id>` and `?id=<8 to 64 hex>` (issue #1736, `INT-CONSOLE-REQUESTS-API`): the requests that wait for a person, for
 * a terminal session that handles them. An operator reads all of them, an agent token those of its grant alone (`agent-requests.mjs`), and
 * nobody else any: the answer holds what a run asked, in full. The request's own page draws what no program needs.
 */
const ID_RE = /^[a-f0-9]{8,64}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** The query as `{ id, project }`, one of them at most, or null when it is not one this route takes. */
export function parseRequestsQuery(params) {
  const keys = [...params.keys()];
  if (keys.length > 1 || keys.some((key) => !["id", "project"].includes(key))) return null;
  const id = params.get("id"), project = params.get("project");
  return (id !== null && !ID_RE.test(id)) || (project !== null && !PROJECT_RE.test(project)) ? null : { id, project };
}

export async function getRequests(ctx) {
  const query = parseRequestsQuery(ctx.searchParams);
  if (query === null) return ctx.json(400, { error: "Ask with id=<8 or more of the request's characters>, with project=<its id>, or with nothing for the whole list." });
  const service = ctx.deps.actionDeps?.agentRequests ?? null;
  if (service === null) return ctx.json(503, { error: "This console could not reach Valkey, so it has no requests to read." });
  const { status, body } = await service.read(ctx.session, query);
  return ctx.json(status, body);
}
