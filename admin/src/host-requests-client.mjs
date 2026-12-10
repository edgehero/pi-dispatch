/**
 * The console's side of host requests (issue #1293, `INT-HOST-REQUESTS`): `askHost({ host, op, phase, input, expected,
 * by })` asks a host's worker for one operation of the closed list, a `plan` or an `apply` bound to the plan's digest.
 *
 * THE TRANSPORT IS CHOSEN BY CAPABILITY, never by host alone:
 *   - the queue, `pi-host-requests@<host>`, where the host's registry row says its worker answers this contract
 *     (`hostRequests` at least 1), the console's own host included;
 *   - otherwise, on the console's OWN host with the `--host-setup` grant, the setup child (`INT-CONSOLE-SETUP-HOST`) for
 *     an operation it already supports: a worker that is stopped, or from before this contract, answers no queue, and
 *     the child is how that host is reached. A drained restart is not one: the child restarts through the service
 *     manager, which interrupts what runs, so it is refused rather than done another way than previewed;
 *   - otherwise a closed refusal: `host-not-live` where no registry row is read for the host, `host-takes-no-requests`
 *     with the version the row publishes where its worker answers none.
 *   - A `.env` change of a key the registry classes `local` (issue #1293 PR 4, `INT-ENV-REGISTRY`) never takes the queue:
 *     the console's own setup child alone, on its own host under the grant, and `key-local` everywhere else.
 *
 * The plan waits at most 10 seconds for the host's answer and an apply 30 (`HOST_LIMITS`); past that the answer is
 * `host-did-not-answer`, refused for a plan (it changed nothing) and unknown for an apply (the request may still be
 * taken until it expires, two minutes after it was asked). A request a host answered `applied` is kept in memory for
 * ten minutes (`recent()`), so a page can say a doctor run was asked until its result is published.
 */
import { randomBytes } from "node:crypto";
import { HOST_CHILD_OPERATIONS, HOST_LIMITS, HOST_OPERATIONS, HOST_PHASES, hostInputOf } from "@edgehero/pi-dispatch/setup-contract";
import { enqueueHostRequest, waitHostRequest } from "@edgehero/pi-dispatch/host-requests";
import { envKeyOf } from "@edgehero/pi-dispatch/env-registry";

/** Whether a host operation names a `.env` key only the console's own host may change (`INT-ENV-REGISTRY` `local`). */
export const localKeyOp = (op, input) => (op === "env-set" || op === "env-unset") && envKeyOf(input?.key)?.class === "local";

/** The queue's factory, for the fleet reader that holds each host's queue (`read-model.mjs` `hostRequestsQueue`). */
export { makeHostRequestsQueue } from "@edgehero/pi-dispatch/host-requests";

const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** How long an applied request is remembered for the pages, and how many. */
export const HOST_ASKS_KEEP_MS = 10 * 60_000;
export const HOST_ASKS_MAX = 32;

/**
 * A registry read (`readHosts`) as one host's row: `{ row }` (null where the registry holds none for it: its worker is not
 * running), `{ unread: true }` where the read was not whole and does not hold it (its row may be there and was not
 * read, which is not a row that is absent), or `{ unreachable: true }`.
 */
export function rowOfRead(read, host) {
  if (!read || read.unreachable || !Array.isArray(read.hosts)) return { unreachable: true };
  const row = read.hosts.find((h) => h?.name === host) ?? null;
  if (row) return { row };
  return read.incomplete || (Array.isArray(read.unreadHosts) && read.unreadHosts.includes(host)) ? { unread: true } : { row: null };
}

/**
 * Which way a request goes: `{ transport: "queue" }`, `{ transport: "child", operation }`, or `{ refused, version? }`.
 * `row` is the host's registry row (`readLiveHosts`), null where the registry holds none; `rowUnread` says the read did
 * not reach it, which refuses every operation (`registry-unread`) and never falls to the setup child: a stopped worker is
 * what lets the child serve, and an unread row says nothing of that (security review of #1293).
 */
export function hostTransport({ host, op, input = {}, row, rowUnread = false, selfHost = null, childGranted = false, childOperations = [], local = false }) {
  if (local === true) {
    const child = HOST_CHILD_OPERATIONS[op] ?? null;
    return host === selfHost && childGranted === true && child !== null && childOperations.includes(child) ? { transport: "child", operation: child } : { refused: "key-local" };
  }
  if (rowUnread === true) return { refused: "registry-unread" };
  if (row && Number.isSafeInteger(row.hostRequests) && row.hostRequests >= 1) return { transport: "queue" };
  const operation = HOST_CHILD_OPERATIONS[op] ?? null;
  const drainedOnLive = op === "worker-restart" && input?.mode === "drained" && row;
  if (host === selfHost && childGranted === true && operation !== null && childOperations.includes(operation) && !drainedOnLive) return { transport: "child", operation };
  if (!row) return { refused: "host-not-live" };
  return { refused: "host-takes-no-requests", version: typeof row.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(row.version) ? row.version : null };
}

export function makeHostRequestsClient({ queueFor, readRow, selfHost = () => null, child = null, now = Date.now, random = randomBytes, planWaitMs = HOST_LIMITS.planWaitMs, applyWaitMs = HOST_LIMITS.applyWaitMs, pollMs = 200, sleep } = {}) {
  const asks = [];
  const prune = () => {
    const at = Number(now());
    while (asks.length > 0 && (at - asks[0].at > HOST_ASKS_KEEP_MS || asks.length > HOST_ASKS_MAX)) asks.shift();
  };

  /** Where a request for `host` would go now, read fresh (the registry row and the grant), before anything is asked. */
  async function route({ host, op, input }) {
    const read = await readRow(host);
    if (!read || read.unreachable) return { refused: "unavailable" };
    let self = null;
    try { self = selfHost(); } catch { self = null; }
    let granted = false;
    try { granted = child?.granted?.() === true; } catch { granted = false; }
    return { ...hostTransport({ host, op, input, row: read.row ?? null, rowUnread: read.unread === true, selfHost: self, childGranted: granted, childOperations: child?.operations?.() ?? [], local: localKeyOp(op, input) }), row: read.row ?? null };
  }

  async function askHost({ host, op, phase, input = {}, expected, by }) {
    const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || !HOST_OPERATIONS.includes(op) || !HOST_PHASES.includes(phase) || hostInputOf(op, input) === null) return refused("invalid-request");
    const way = await route({ host, op, input });
    if (way.refused) return refused(way.refused, way.version !== undefined ? { version: way.version } : {});
    if (way.transport === "child") return { transport: "child", operation: way.operation };
    const queue = queueFor(host);
    const id = random(16).toString("hex");
    const sent = await enqueueHostRequest(queue, { id, host, by, op, phase, input: hostInputOf(op, input), ...(phase === "apply" ? { expected } : {}) }, { now });
    if (sent.refused) return refused(sent.refused);
    if (sent.state !== "pending") return phase === "apply" ? { state: "unknown", reason: "host-did-not-answer", transport: "queue" } : refused("unavailable");
    const waited = await waitHostRequest(queue, id, { timeoutMs: phase === "plan" ? planWaitMs : applyWaitMs, pollMs, now, ...(sleep ? { sleep } : {}) });
    if (waited.state === "done") {
      const result = { ...waited.result, transport: "queue" };
      if (phase === "apply" && result.state === "applied") {
        asks.push({ host, op, at: Number(now()), ...(op === "worker-restart" ? { startedAt: typeof way.row?.startedAt === "string" || Number.isSafeInteger(way.row?.startedAt) ? Number(way.row.startedAt) : null } : {}) });
        prune();
      }
      return result;
    }
    if (waited.state === "failed") return phase === "apply" ? { state: "unknown", reason: "process-failed", transport: "queue" } : refused("process-failed");
    return phase === "apply" ? { state: "unknown", reason: "host-did-not-answer", transport: "queue" } : refused("host-did-not-answer");
  }

  return {
    askHost,
    route,
    /** A request the setup child applied for this host (the child transport), remembered as the queue's are. */
    note({ host, op }) {
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || !HOST_OPERATIONS.includes(op)) return;
      asks.push({ host, op, at: Number(now()) });
      prune();
    },
    /** The requests a host answered `applied` in the last ten minutes, newest last: `{ host, op, at, startedAt? }`. */
    recent() {
      prune();
      return asks.map((a) => ({ ...a }));
    },
  };
}
