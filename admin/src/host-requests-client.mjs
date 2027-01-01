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
 *   - A sign-in (issue #1293 PR 6b, `auth-login`) takes the queue alone, and only where the row publishes a seal key, since
 *     its answer to whatever the provider asks (a code, a callback address) is sealed as a secret's value is, bound to the
 *     session and the question's number; a sign-out, a usage read and a trial take the queue alone too, having no child
 *     operation. The console's own host keeps its browser sign-in (`setup-login.mjs`) where its worker takes no requests.
 *   - A secret's set (issue #1293 PR 5, `INT-HOST-SEAL-KEY`) takes the queue alone, the console's own host included, and
 *     only where the row publishes a seal key (`no-seal-key` before anything is asked otherwise). Its value is sealed
 *     here at the apply, after the request's id is made, to the key the row publishes now, which must be the key id the
 *     preview named (`seal-key-changed` otherwise, nothing sent); the plaintext never leaves this function, and a request
 *     still waiting when the console stops waiting is taken off the queue, so its ciphertext does not wait for a host.
 *
 * The plan waits at most 10 seconds for the host's answer and an apply 30 (`HOST_LIMITS`); past that the answer is
 * `host-did-not-answer`, refused for a plan (it changed nothing) and unknown for an apply (the request may still be
 * taken until it expires, two minutes after it was asked). A request a host answered `applied` is kept in memory for
 * ten minutes (`recent()`), so a page can say a doctor run was asked until its result is published.
 */
import { randomBytes } from "node:crypto";
import { BACKUP_LIMITS, ELSEWHERE_OPERATIONS, HOST_AGENT_OPERATIONS, HOST_CHILD_OPERATIONS, HOST_LIMITS, HOST_MCP_OPERATIONS, HOST_OPERATIONS, HOST_PHASES, UPGRADE_LIMITS, VALKEY_OWN_SEAL_KEY, forgeSealKey, hostInputOf, loginOp } from "@edgehero/pi-dispatch/setup-contract";
import { enqueueHostRequest, keptApart, listHostRequests, readHostRequest, waitHostRequest } from "@edgehero/pi-dispatch/host-requests";
import { envKeyOf } from "@edgehero/pi-dispatch/env-registry";
import { sealForHost, sealedShape } from "@edgehero/pi-dispatch/host-seal";
import { hostLoginKey, loginSealKey, parseLoginRecord } from "@edgehero/pi-dispatch/host-auth";

/** Whether a host operation is a secret's set (`mode` Add or Replace), whose value travels sealed and only by the queue. */
export const secretOp = (op, input) => op === "env-set" && (input?.mode === "add" || input?.mode === "replace");
/** Whether a host operation is a sign-in's answer (issue #1293 PR 6b, an MCP server's by #1264), which travels sealed as a secret's value does. */
export const loginAnswer = (op, input) => loginOp(op) && input?.step === "answer";
/** Whether a host operation carries a value sealed to the host's key at its apply. */
export const sealedOp = (op, input) => secretOp(op, input) || op === "forge-connect" || op === "valkey-own" || loginAnswer(op, input);
/** The key name a sealed value is bound to: a secret's own name, a forge's, a sign-in answer's connection, session and question. */
const sealKeyOf = (op, input) => (secretOp(op, input) ? input.key : op === "forge-connect" ? forgeSealKey(input.forge) : op === "valkey-own" ? VALKEY_OWN_SEAL_KEY : loginSealKey(input));

/** Whether a host operation names a `.env` key only the console's own host may change (`INT-ENV-REGISTRY` `local`). */
export const localKeyOp = (op, input) => (op === "env-set" || op === "env-unset") && envKeyOf(input?.key)?.class === "local";
/** Whether it changes one of a machine's own scripts, which the machine may take from any console (issue #1362). */
export const scriptKeyOp = (op, input) => localKeyOp(op, input) && envKeyOf(input.key).scripts !== null;

/** The queue's factory, for the fleet reader that holds each host's queue (`read-model.mjs` `hostRequestsQueue`). */
export { makeHostRequestsQueue } from "@edgehero/pi-dispatch/host-requests";

const WORKER_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
/** How long an applied request is remembered for the pages, and how many. */
export const HOST_ASKS_KEEP_MS = 10 * 60_000;
export const HOST_ASKS_MAX = 32;
/**
 * Issue #1359 (row 11): the requests of work on other machines this console sent, kept for the pages as the applied ones are,
 * each by what it is about (`elsewhereKey`): a schedule's id, the machine a copy went to, a resident's log by its name and
 * segment. At most 32, and of those at most 4 that hold a log's lines.
 */
export const ELSEWHERE_ASKS_MAX = 32;
export const ELSEWHERE_LOGS_MAX = 4;
/** Issue #1362: whose answers are kept to be shown, how many, and what makes a read of a machine's settings old. */
const MACHINE_ANSWERS = Object.freeze(["settings-read", "global-files", "bundle-try"]);
const ANSWERS_MAX = 64;
const SETTINGS_CHANGED_BY = Object.freeze(["env-set", "env-unset", "overlay-set", "overlay-unset", "forge-connect", "image-pull", "rename", "worker-restart", "upgrade"]);
/** What an ask of work on other machines is about, on its page: the schedule, the machine, or the resident's log. */
export function elsewhereKey(op, host, input) {
  if (op === "cron-fire") return typeof input?.id === "string" ? input.id : null;
  if (op === "triggers-copy" || op === "triggers-restore") return host;
  if (op === "resident-log") return typeof input?.name === "string" ? `${input.name}:${Number.isSafeInteger(input.segment) ? input.segment : "current"}` : null;
  return null;
}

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
export function hostTransport({ host, op, input = {}, row, rowUnread = false, selfHost = null, childGranted = false, childOperations = [], local = false, script = false }) {
  // Issue #1264: a worker that publishes no sign-ins to MCP servers knows neither operation, so it is asked nothing.
  if (HOST_MCP_OPERATIONS.includes(op) && rowUnread !== true && row && !Array.isArray(row.mcpSignIns)) return { refused: "host-older-for-mcp", version: typeof row.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(row.version) ? row.version : null };
  // Issue #1870: the same of one that says nothing of its agents. A worker that was just started says it some seconds later.
  if (HOST_AGENT_OPERATIONS.includes(op) && rowUnread !== true && row && (row.agentJobs === null || typeof row.agentJobs !== "object")) return { refused: "host-older-for-agents", version: typeof row.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(row.version) ? row.version : null };
  // A secret's set: the queue alone, where the row says its worker answers and publishes its seal key; never the child.
  // A sign-in too (issue #1293 PR 6b), every step: what the provider asks is answered sealed, so a host that publishes no
  // seal key is refused before its session starts rather than at its first question.
  if (secretOp(op, input) || op === "forge-connect" || op === "valkey-own" || loginOp(op)) {
    if (rowUnread === true) return { refused: "registry-unread" };
    if (!row) return { refused: "host-not-live" };
    if (!(Number.isSafeInteger(row.hostRequests) && row.hostRequests >= 1)) return { refused: "host-takes-no-requests", version: typeof row.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(row.version) ? row.version : null };
    return typeof row.sealKey === "string" && typeof row.sealKeyId === "string" ? { transport: "queue" } : { refused: "no-seal-key" };
  }
  if (local === true) {
    const child = HOST_CHILD_OPERATIONS[op] ?? null;
    return host === selfHost && childGranted === true && child !== null && childOperations.includes(child) ? { transport: "child", operation: child }
      // Issue #1362: a script is asked of the machine itself, which takes it only from the folders of its own list, and says so where it has none.
      : script === true && row && rowUnread !== true && Number.isSafeInteger(row.hostRequests) && row.hostRequests >= 1 ? { transport: "queue" } : { refused: "key-local" };
  }
  if (rowUnread === true) return { refused: "registry-unread" };
  if (row && Number.isSafeInteger(row.hostRequests) && row.hostRequests >= 1) return { transport: "queue" };
  const operation = HOST_CHILD_OPERATIONS[op] ?? null;
  const drainedOnLive = op === "worker-restart" && input?.mode === "drained" && row;
  if (host === selfHost && childGranted === true && operation !== null && childOperations.includes(operation) && !drainedOnLive) return { transport: "child", operation };
  if (!row) return { refused: "host-not-live" };
  return { refused: "host-takes-no-requests", version: typeof row.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(row.version) ? row.version : null };
}

/**
 * Take a waiting request off its queue, bounded and quiet: a job its host has taken is locked, and stays to end. True where it
 * was taken off, so the caller can say nothing was done; false where its host had it, or it could not be told.
 */
async function withdraw(queue, id) {
  try {
    const job = await Promise.race([queue.getJob(id), new Promise((resolve) => setTimeout(resolve, 3_000, null).unref?.())]);
    if (job && ["waiting", "prioritized", "delayed", "paused"].includes(await job.getState())) {
      await job.remove();
      return true;
    }
  } catch { /* the host refuses it as expired once it takes it, and its job goes as it ends */ }
  return false;
}

export function makeHostRequestsClient({ queueFor, readRow, readDisk = async () => { throw new Error("no reader"); }, selfHost = () => null, child = null, now = Date.now, random = randomBytes, planWaitMs = HOST_LIMITS.planWaitMs, applyWaitMs = HOST_LIMITS.applyWaitMs, upgradePlanWaitMs = UPGRADE_LIMITS.planWaitMs, backupPlanWaitMs = BACKUP_LIMITS.planWaitMs, backupApplyWaitMs = BACKUP_LIMITS.applyWaitMs, pollMs = 200, sleep, readRequest = readHostRequest, listRequests = listHostRequests } = {}) {
  const asks = [];
  const prune = () => {
    const at = Number(now());
    while (asks.length > 0 && (at - asks[0].at > HOST_ASKS_KEEP_MS || asks.length > HOST_ASKS_MAX)) asks.shift();
  };
  // Issue #1359 (row 11): each apply of work on other machines, newest last, one per host, operation and what it is about.
  const elsewhere = [];
  const pruneElsewhere = () => {
    const at = Number(now());
    while (elsewhere.length > 0 && (at - elsewhere[0].at > HOST_ASKS_KEEP_MS || elsewhere.length > ELSEWHERE_ASKS_MAX)) elsewhere.shift();
    // A log's lines are the largest thing kept: the newest few, the older ones said as read with their lines let go.
    const logs = elsewhere.filter((e) => e.op === "resident-log" && Array.isArray(e.plan?.shown?.lines));
    for (const old of logs.slice(0, Math.max(0, logs.length - ELSEWHERE_LOGS_MAX))) old.plan = { ...old.plan, shown: null };
  };
  const noteElsewhere = (entry) => {
    if (entry.key === null) return;
    const at = elsewhere.findIndex((e) => e.host === entry.host && e.op === entry.op && e.key === entry.key);
    if (at >= 0) elsewhere.splice(at, 1);
    elsewhere.push(entry);
    pruneElsewhere();
  };

  // Issue #1361: the end of a machine's worker log, by the machine, the newest few and none past ten minutes; never on a disk.
  const serviceLogs = new Map();
  const pruneServiceLogs = () => {
    for (const [name, e] of serviceLogs) if (Number(now()) - e.at > HOST_ASKS_KEEP_MS) serviceLogs.delete(name);
    while (serviceLogs.size > ELSEWHERE_LOGS_MAX) serviceLogs.delete(serviceLogs.keys().next().value);
  };

  // Issue #1362: what a person read of a machine (its settings, its global files) and each bundle they tried there, the newest answers
  // and none past ten minutes; never on a disk. A change this console sees done there is not left standing beside what it changed.
  const answers = new Map();
  const answerKey = (op, host, bundle = "") => `${op} ${host} ${bundle}`;
  const pruneAnswers = () => {
    for (const [name, e] of answers) if (Number(now()) - e.at > HOST_ASKS_KEEP_MS) answers.delete(name);
    while (answers.size > ANSWERS_MAX) answers.delete(answers.keys().next().value);
  };
  const noteAnswer = ({ host, op, input, by, result }) => {
    if (result.state !== "applied") return;
    if (SETTINGS_CHANGED_BY.includes(op)) answers.delete(answerKey("settings-read", host));
    const files = op === "global-write" ? answers.get(answerKey("global-files", host))?.shown : null;
    if (files) {
      const next = input.becomes === null ? null : { bytes: Buffer.byteLength(input.text, "utf8"), digest: input.becomes, text: input.text, why: null };
      if (input.file !== "skill") files[input.file] = next;
      else files.skills = [...files.skills.filter((s) => s.name !== input.name), ...(next ? [{ name: input.name, ...next }] : [])].sort((a, b) => (a.name < b.name ? -1 : 1));
    }
    if (!MACHINE_ANSWERS.includes(op) || !result.plan?.shown) return;
    const key = answerKey(op, host, input.bundle);
    answers.delete(key);
    answers.set(key, { at: Number(now()), by: typeof by === "string" ? by : null, shown: result.plan.shown });
    pruneAnswers();
  };

  // Issue #1422: the images a person may tick on a machine, by the machine, as its last answer named them; never on a disk.
  const imageLists = new Map();
  const pruneImageLists = () => {
    for (const [name, e] of imageLists) if (Number(now()) - e.at > HOST_ASKS_KEEP_MS) imageLists.delete(name);
    while (imageLists.size > ELSEWHERE_LOGS_MAX) imageLists.delete(imageLists.keys().next().value);
  };
  const noteImages = ({ host, phase, input, result }) => {
    if (phase === "plan" && Array.isArray(result.plan?.candidates)) {
      imageLists.delete(host);
      imageLists.set(host, { at: Number(now()), images: result.plan.candidates, more: result.plan.more });
      pruneImageLists();
    } else if (phase === "apply" && result.state === "applied" && imageLists.has(host)) {
      const kept = imageLists.get(host);
      kept.images = kept.images.map((r) => (input.ids.includes(r.id) ? { ...r, adopted: input.adopted } : r));
    }
  };

  /** Where a request for `host` would go now, read fresh (the registry row and the grant), before anything is asked. */
  async function route({ host, op, input }) {
    const read = await readRow(host);
    if (!read || read.unreachable) return { refused: "unavailable" };
    let self = null;
    try { self = selfHost(); } catch { self = null; }
    let granted = false;
    try { granted = child?.granted?.() === true; } catch { granted = false; }
    return { ...hostTransport({ host, op, input, row: read.row ?? null, rowUnread: read.unread === true, selfHost: self, childGranted: granted, childOperations: child?.operations?.() ?? [], local: localKeyOp(op, input), script: scriptKeyOp(op, input) }), row: read.row ?? null };
  }

  /**
   * `secret` (a secret's apply alone): `{ value, keyId }`, the value a Buffer this function seals once the request's id is
   * made and then zeroes, and the key id the preview named. A plan never carries it; the plaintext never leaves here.
   */
  async function askHost({ host, op, phase, input = {}, expected, by, secret = null }) {
    const refused = (reason, extra = {}) => ({ state: "refused", reason, ...extra });
    const sealing = sealedOp(op, input);
    const keyed = sealing || loginOp(op);
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || !HOST_OPERATIONS.includes(op) || !HOST_PHASES.includes(phase) || hostInputOf(op, input) === null || input?.sealed !== undefined) { secret?.value?.fill?.(0); return refused("invalid-request"); }
    // A sealed value rides its apply alone, and only for a secret's set or a sign-in's answer.
    // Issue #1265: or a sealer in its place (`seal`), for a value this process never holds: the GitHub App's key, which
    // the setup child that holds it seals to the binding this function makes, so only ciphertext comes back here.
    if ((secret !== null) !== (sealing && phase === "apply") || (secret !== null && ((!Buffer.isBuffer(secret.value) && typeof secret.seal !== "function") || typeof secret.keyId !== "string"))) { secret?.value?.fill?.(0); return refused("invalid-request"); }
    let way;
    try {
      way = await route({ host, op, input });
    } catch (error) {
      secret?.value?.fill(0);
      throw error;
    }
    if (way.refused) { secret?.value?.fill(0); return refused(way.refused, way.version !== undefined ? { version: way.version } : {}); }
    if (way.transport === "child") return { transport: "child", operation: way.operation };
    const queue = queueFor(host);
    const id = random(16).toString("hex");
    // One stamp for the request and its seal: the host refuses a sealed value whose stamp is not fresh (no replay).
    const requestedAt = Number(now());
    let sendInput = hostInputOf(op, input);
    if (secret !== null) {
      // Sealed to the key the row publishes now, which must be the one the preview named: a key that changed between the
      // two is never sealed to behind the person's back.
      if (way.row?.sealKeyId !== secret.keyId) { secret.value?.fill(0); return refused("seal-key-changed"); }
      let sealed;
      const binding = { id, host, key: sealKeyOf(op, input), op, requestedAt };
      try {
        sealed = typeof secret.seal === "function" ? await secret.seal({ sealKey: way.row.sealKey, sealKeyId: way.row.sealKeyId, binding }) : sealForHost({ sealKey: way.row.sealKey, sealKeyId: way.row.sealKeyId, binding, value: secret.value });
      } catch {
        return refused("no-seal-key");
      } finally {
        secret.value?.fill(0);
      }
      // A sealer's answer is held to the seal's shape and its key id: nothing else is sent as a sealed value.
      if (!sealedShape(sealed) || sealed.keyId !== way.row.sealKeyId) return refused("process-failed");
      sendInput = { ...sendInput, sealed };
    }
    const sent = await enqueueHostRequest(queue, { id, host, by, op, phase, input: sendInput, ...(phase === "apply" ? { expected } : {}) }, { now: secret !== null ? () => requestedAt : now });
    if (sent.refused) return refused(sent.refused);
    if (sent.state !== "pending") return phase === "apply" ? { state: "unknown", reason: "host-did-not-answer", transport: "queue" } : refused("unavailable");
    // PR 8: an upgrade's plan reads the registry for each package, so it gets its own, longer wait. PR 11: a backup's or a
    // restore's plan runs the command's own check (a restore's reads every file for its checksum), and its apply checks again.
    const backingUp = op === "backup" || op === "restore";
    const timeoutMs = phase === "plan" ? (op === "upgrade" || op === "image-pull" ? upgradePlanWaitMs : backingUp ? backupPlanWaitMs : planWaitMs) : backingUp ? backupApplyWaitMs : applyWaitMs;
    const waited = await waitHostRequest(queue, id, { timeoutMs, pollMs, now, host, op, ...(sleep ? { sleep } : {}) });
    // A sealed request still waiting is taken off the queue: its ciphertext never waits on for a host that is not there.
    // One its host already took is never removed here: it ends, and its job with it. Issue #1359: so is one whose answer is kept
    // apart, a copy carrying a triggers file and a log's read: no file is written late, when nobody looks for it any more.
    const withdrawn = (secret !== null || keptApart({ op, phase })) && waited.state === "timeout" && waited.last === "pending" ? await withdraw(queue, id) : false;
    // Issue #1359 (row 11): an apply of work on other machines is remembered with its id, so a page says where it is: sent and
    // waiting, taken, answered, or not answered in its two minutes (`followElsewhere`).
    if (phase === "apply" && ELSEWHERE_OPERATIONS.includes(op)) {
      const answered = waited.state === "done" ? waited.result : null;
      noteElsewhere({ host, op, key: elsewhereKey(op, host, input), id, at: requestedAt, by: typeof by === "string" ? by : null, state: answered ? answered.state : withdrawn ? "withdrawn" : waited.state === "failed" ? "unknown" : waited.last === "active" ? "taken" : "sent", reason: answered ? answered.reason : waited.state === "failed" ? "process-failed" : "host-did-not-answer", plan: answered?.plan ?? null });
    }
    if (waited.state === "done") {
      // A secret's answer names the seal key id the row published when it was asked, for the preview's key line and pin.
      const result = { ...waited.result, transport: "queue", ...(keyed ? { sealKeyId: typeof way.row?.sealKeyId === "string" ? way.row.sealKeyId : null } : {}), ...(waited.result.reason === "unsupported" && typeof way.row?.version === "string" && /^[0-9A-Za-z.+-]{1,32}$/.test(way.row.version) ? { version: way.row.version } : {}) };
      if (phase === "apply" && op === "service-log" && result.state === "applied" && result.plan?.shown) {
        serviceLogs.delete(host);
        serviceLogs.set(host, { at: Number(now()), by: typeof by === "string" ? by : null, source: result.plan.source, shown: result.plan.shown });
        pruneServiceLogs();
      }
      if (op === "image-adopt") noteImages({ host, phase, input, result });
      if (phase === "apply") noteAnswer({ host, op, input, by, result });
      if (phase === "apply" && result.state === "applied") {
        asks.push({ host, op, at: Number(now()), ...(op === "worker-restart" || op === "upgrade" ? { startedAt: typeof way.row?.startedAt === "string" || Number.isSafeInteger(way.row?.startedAt) ? Number(way.row.startedAt) : null } : {}), ...(op === "upgrade" ? { to: input.version } : {}) });
        prune();
      }
      return result;
    }
    // Issue #1359 (row 11): an apply of work on other machines names its request, which the page follows (`elsewhere()`).
    const named = ELSEWHERE_OPERATIONS.includes(op) ? { id } : {};
    // Taken back off its queue before its host took it: nothing was done, and the caller says so.
    if (withdrawn && ELSEWHERE_OPERATIONS.includes(op)) return { state: "refused", reason: "host-did-not-answer", transport: "queue", withdrawn: true, ...named };
    if (waited.state === "failed") return phase === "apply" ? { state: "unknown", reason: "process-failed", transport: "queue", ...named } : refused("process-failed");
    return phase === "apply" ? { state: "unknown", reason: "host-did-not-answer", transport: "queue", ...named } : refused("host-did-not-answer");
  }

  /**
   * Issue #1359 (row 11): the asks of work on other machines, each read again where its answer was not in yet: still `sent`
   * (waiting on its host's queue) or `taken` (its host is answering) within its two minutes, then its answer as the host gave
   * it; `no-answer` where it still waits on its queue past its two minutes (its host refuses it as expired when it takes it,
   * so nothing is done); and `unknown` (`answer-gone`) where its job is gone past them with no answer kept: its host may have
   * taken it late and done it, so a page says to look there, never that nothing was done. Never throws; a read that fails
   * leaves the ask as it was.
   */
  async function followElsewhere() {
    pruneElsewhere();
    const at = Number(now());
    for (const e of elsewhere) {
      if (!["sent", "taken"].includes(e.state)) continue;
      let read = null;
      try { read = await readRequest(queueFor(e.host), e.id, { host: e.host, op: e.op }); } catch { read = null; }
      if (read?.state === "done") Object.assign(e, { state: read.result.state, reason: read.result.reason, plan: read.result.plan ?? null });
      else if (read?.state === "active") e.state = "taken";
      else if (read?.state === "failed") Object.assign(e, { state: "unknown", reason: "process-failed" });
      else if (at - e.at > HOST_LIMITS.requestTtlMs && read?.state === "pending") Object.assign(e, { state: "no-answer", reason: "expired" });
      else if (at - e.at > HOST_LIMITS.requestTtlMs && read !== null && read.unreachable !== true) Object.assign(e, { state: "unknown", reason: "answer-gone" });
    }
    return elsewhere.map((e) => ({ ...e, plan: e.plan === null ? null : JSON.parse(JSON.stringify(e.plan)) }));
  }

  /**
   * Issue #1293 (PR 6b): a sign-in session's published record on `host` (`host:login:<host>:<session>`), read through the
   * host's own queue's client and held to its shape (`parseLoginRecord`): `{ record }`, `{ gone: true }` where none is
   * kept (never started, or past its TTL), `{ unreachable: true }` where Valkey did not answer in 3 seconds.
   */
  async function readLogin(host, session) {
    if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || typeof session !== "string" || !/^[a-f0-9]{32}$/.test(session)) return { gone: true };
    try {
      const redis = await Promise.race([queueFor(host).client, new Promise((_, reject) => setTimeout(reject, 3_000, new Error("no client")).unref?.())]);
      const raw = await Promise.race([redis.get(hostLoginKey(host, session)), new Promise((_, reject) => setTimeout(reject, 3_000, new Error("no answer")).unref?.())]);
      if (raw === null || raw === undefined) return { gone: true };
      const record = parseLoginRecord(raw, { host, session });
      return record ? { record } : { gone: true };
    } catch {
      return { unreachable: true };
    }
  }

  return {
    askHost,
    route,
    readLogin,
    /** This console's own host (its doctor's name), or null: a backup there stops this console too (issue #1322 PR 11). */
    self() {
      try { return selfHost(); } catch { return null; }
    },
    /** A request the setup child applied for this host (the child transport), remembered as the queue's are. */
    note({ host, op }) {
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host) || !HOST_OPERATIONS.includes(op)) return;
      asks.push({ host, op, at: Number(now()) });
      prune();
    },
    /** The requests a host answered `applied` in the last ten minutes, newest last: `{ host, op, at, startedAt?, to? }`. */
    recent() {
      prune();
      return asks.map((a) => ({ ...a }));
    },
    /** Issue #1359 (row 11): the asks of work on other machines, newest last, each read again until it is answered. */
    elsewhere: followElsewhere,
    /** Issue #1361: the end of `host`'s worker log a person read in the last ten minutes, `{ at, by, source, shown }`, or null. */
    serviceLog(host) {
      pruneServiceLogs();
      return serviceLogs.has(host) ? JSON.parse(JSON.stringify(serviceLogs.get(host))) : null;
    },
    /** Issue #1362: what `host` answered to `op` (`MACHINE_ANSWERS`) in the last ten minutes, `{ at, by, shown }`, or null; a try by its bundle. */
    answer(op, host, bundle) {
      pruneAnswers();
      const got = answers.get(answerKey(op, host, bundle));
      return got ? structuredClone(got) : null;
    },
    /** Issue #1422: the images a person may tick on `host`, as it answered in the last ten minutes, `{ at, images, more }`, or null. */
    images(host) {
      pruneImageLists();
      return imageLists.has(host) ? JSON.parse(JSON.stringify(imageLists.get(host))) : null;
    },
    /** Issue #1361: `host`'s registry row, read now: `{ row }` (null where it has none), or `{ unread: true }`. */
    async rowOf(host) {
      let read = null;
      try { read = await readRow(host); } catch { read = null; }
      return !read || read.unreachable || read.unread === true ? { unread: true } : { row: read.row ?? null };
    },
    /** Issue #1422: whether `host` starts no new job for its disk, by its own record read now: true, false, or null where that is not known. */
    async diskHeld(host) {
      try { const record = await readDisk(host); return record === null ? null : (record.hold ?? null) !== null; } catch { return null; }
    },
    /** Issue #1361: the last requests `host` was sent, by any console (`listHostRequests`), or `{ unreachable: true }`, never an empty list for a failed read. */
    async requests(host) {
      if (typeof host !== "string" || !WORKER_NAME_RE.test(host)) return { rows: [], more: false };
      try { return await listRequests(queueFor(host), { now }); } catch { return { unreachable: true }; }
    },
  };
}
