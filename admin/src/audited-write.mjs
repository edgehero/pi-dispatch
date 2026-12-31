/**
 * One audit chain for every write (issue #642, DES-OPERATOR-CONSOLE "one audit chain"): the writes the `/dispatch` TUI,
 * its commands and the pi extension's tools make land in the operator console's audit log
 * (`PI_LOGS_DIR/console-audit/`, INT-CONSOLE-AUDIT-LOG) beside the console's own. Typed commands and the panel use
 * role `panel`; model tools use role `agent`, including a proposal a person confirms. Before this,
 * only allocation writes were audited outside the console, so the log said what a browser changed and nothing about
 * the same change made from a terminal.
 *
 * THE CONSOLE'S RULE, AUDIT THEN WRITE (`server.mjs`, `postPauseConfirm`): the `ok` row is appended BEFORE the write,
 * and a write whose row cannot be appended does not happen. Appending after was rejected there for a reason that holds
 * here too: a crash or a full disk between the write and the append leaves a change the log never saw, the one outcome
 * the log exists to rule out. The cost is the same: the `ok` row is written before the outcome is known, so a write
 * that is then refused or throws gets a compensating `failed` row with the same `ticket`, and a reader takes the LAST
 * row for a ticket as its outcome. If that second append also fails, the log keeps an `ok` row for a write that did not
 * land: the safe direction to be wrong in.
 *
 * A RECEIPT FOR EVERY WRITE THAT LANDED (issue #1072): the `ok` row is an intent, written before the outcome is known, so a
 * writer that stopped during the write (a crash, a kill, a console stopped past its deadline) left that row alone, and
 * the log read it as a write that landed. Every write that lands now appends `{ action: "write-applied", outcome: "ok" }`
 * on the same ticket, kind and target, whoever wrote it: an agent's receipt since #766, a person's and the panel's
 * since #1072. The audit page reads an intent with neither a receipt nor a `failed` row as "outcome unknown"
 * (`audit-view.mjs`). REJECTED: a `started` outcome written before the write and an `ok` after it: an older console reads a
 * `write` row that is not `ok` as a failed write, and its "Agent writes today" leaves out every receipt whose ticket has
 * one, so it would have dropped every new write from its count.
 *
 * Pi-free, like `write-plans.mjs`: the console can wrap its own calls with it, and the tests import it directly.
 */
import { randomBytes } from "node:crypto";
import { userInfo } from "node:os";
import { makeConsoleAudit } from "@edgehero/pi-dispatch/console-audit";

/** What a write refused for want of an audit row says: nothing changed, and where to look. */
export const AUDIT_REFUSAL = "the audit log could not be written, so nothing was changed; check PI_LOGS_DIR";

/**
 * The closed words an agent's failed write is recorded and answered with, where a person's row carries the sentence
 * (INT-CONSOLE-AUDIT-LOG): `action-refused` for a write that was refused before it was sent, and `action-unconfirmed`
 * (issue #961) for one that was sent and not confirmed (a `partial` answer, or a write the console's stop cut):
 * "refused" was not true of a run that may be queued. Here, beside `auditedWrite`, because its own row for a write that
 * threw takes them too (issue #965), and the console's action table imports this module, never the other way round.
 */
export const AGENT_REFUSED = "action-refused";
export const AGENT_UNCONFIRMED = "action-unconfirmed";
/** The tools' word for Valkey out of reach (INT-CONSOLE-AUDIT-LOG); the console's agent words have none of their own. */
export const AGENT_UNAVAILABLE = "action-unavailable";
const AGENT_WORDS = Object.freeze([AGENT_REFUSED, AGENT_UNCONFIRMED, AGENT_UNAVAILABLE]);

/**
 * The panel's actor: this account's login name, role `panel`, no session (a terminal has no console session). The
 * name is reduced to a plain charset and capped, so a strange passwd entry cannot carry text into the row (the writer
 * escapes controls anyway; this keeps the name readable as a name). An account with no passwd entry is `unknown`.
 */
export function panelActor(userInfoFn = userInfo) {
  let name = "";
  try {
    name = String(userInfoFn()?.username ?? "");
  } catch {
    name = "";
  }
  const scrubbed = name.replace(/[^A-Za-z0-9._@-]/g, "_").slice(0, 64);
  return { name: scrubbed === "" ? "unknown" : scrubbed, role: "panel", session: null };
}

/** A tool's actor remains an agent even when a person confirms its proposal. */
export function agentActor(userInfoFn = userInfo) {
  return { ...panelActor(userInfoFn), role: "agent" };
}

/** A fresh correlation id for one write's rows: 12 hex, the console ticket digest's length. */
export function writeTicket(randomFn = randomBytes) {
  return randomFn(6).toString("hex");
}

/**
 * The default judge of a write's result: the refusal it carries, or null when it landed. The read-model funnels say
 * no with `{ invalid }`, the kill switch and the enqueue with `{ refused }`, the allocation writers with an
 * `outcome` other than applied or reverted; a result with `ok: false` and none of those is failed too.
 */
export function defaultFailure(result) {
  if (result === null || typeof result !== "object") return null;
  if (typeof result.invalid === "string" && result.invalid !== "") return result.invalid;
  if (typeof result.refused === "string" && result.refused !== "") return result.refused;
  if (result.ok === false) return "the write was refused";
  return null;
}

/**
 * The reason of a person's row for a write that threw: the error's code, and what the error's mark says became of the
 * write. `valkeyMayStillRun` (connection.mjs): it reached a Valkey that then stopped answering, so it may still be made.
 * `valkeyNotSent` (issue #965): the code that threw knows a Valkey read or connect got no answer before anything was
 * sent (`requestSandboxEnd`'s read of the session, never one Valkey answered with its own error reply; the allocation
 * writes' `writeClient`), so nothing was changed.
 */
function thrownSentence(e) {
  const code = typeof e?.code === "string" ? e.code : "error";
  if (e?.valkeyMayStillRun) return `the write threw (${code}); Valkey did not confirm it, so it may or may not have been made`;
  if (e?.valkeyNotSent) return `the write threw (${code}); Valkey could not be reached, so nothing was changed`;
  return `the write threw (${code})`;
}

/**
 * The closed word of an agent's row for a write that threw (issue #965): a sentence was written there, where
 * INT-CONSOLE-AUDIT-LOG gives an agent one word. `action-unconfirmed` where it may have been made: the error carries
 * `valkeyMayStillRun`, or the write is a host setup step, which acts in several steps and whose throw may come after
 * some of them landed (the console's confirm says so of it). A throw marked `valkeyNotSent` is Valkey out of reach, so
 * it takes the word the caller's own `failure` gives an answer of `{ unreachable }`: one word for one condition on each
 * surface (the tools' `action-unavailable`; the console's `action-refused`, which is how its agent rows say an
 * unreachable answer). `action-refused` for any other throw.
 */
function thrownAgentWord(kind, e, failure) {
  if (e?.valkeyMayStillRun || String(kind).startsWith("setup-")) return AGENT_UNCONFIRMED;
  if (e?.valkeyNotSent) {
    const word = failure({ unreachable: true });
    return AGENT_WORDS.includes(word) ? word : AGENT_REFUSED;
  }
  return AGENT_REFUSED;
}

/** What a row says of the words a write was made on (issue #1736): the three fields, each where it is text. */
export const saidOf = (said) => Object.fromEntries(["onWordOf", "why", "link"].filter((key) => typeof said?.[key] === "string" && said[key] !== "").map((key) => [key, said[key]]));

/**
 * Run `fn`, the write, between audit rows. `audit` is a console audit writer (`makeConsoleAudit`), `actor` the row's
 * actor (`panelActor()`), `kind` the action name (`[a-z0-9-]{1,40}`), `target` what it writes (a file path, a job id,
 * a queue), `beforeDigest`/`afterDigest` optional. `failure(result)` overrides `defaultFailure` for a funnel that says
 * no some other way, and `refusal(sentence)` shapes what is returned when the first append fails, so each caller keeps
 * reading the shape its funnel already returns (default `{ ok: false, invalid, refused }`, both keys the sentence).
 *
 *   1. Append `{ actor, action: "write", kind, target, outcome: "ok", digests, ticket }`. If it throws, `fn` is NEVER
 *      called and the refusal is returned (`AUDIT_REFUSAL`).
 *   2. Call `fn`. Sync stays sync: a promise from `fn` makes this return a promise, a plain value returns a plain value,
 *      so a synchronous funnel's caller needs no rewrite.
 *   3. When `fn` throws (or rejects), or `failure(result)` names a reason, append the compensating `{ outcome:
 *      "failed", reason }` row with the same ticket, then return the result or rethrow, unchanged. A compensating
 *      append that fails is reported to `log` and swallowed: the write's own outcome is what the caller must see. A
 *      throw's reason is a sentence for a person (`thrownSentence`) and one closed word for an agent
 *      (`thrownAgentWord`, issue #965), whoever the caller is.
 *   4. When the write landed and `note(result)` names a reason (issue #964: a kill switch that switched every queue it
 *      knew over a set of queues that may be short), append a second `{ outcome: "ok", reason }` row with the same
 *      ticket, before the receipt. The write's outcome is still `ok`, so a reader taking the last row for a ticket reads
 *      it as landed, and the reason says what the first row, written before the outcome, could not. One that fails is
 *      reported to `log` and swallowed, like a compensating row.
 *   5. When the write landed, append its receipt, `{ action: "write-applied", outcome: "ok" }` with the same ticket, for
 *      every actor (issue #1072; an agent's alone before it). A receipt that cannot be appended is reported to `log`;
 *      an agent's result also carries `warning: "tracking-incomplete"`, since its count of writes reads receipts and it
 *      must not repeat the action. A person's and the panel's result is handed back as it is: their write landed, and
 *      the page then says its outcome is unknown, which is what the log can say of it.
 */
export function auditedWrite({ audit, actor, kind, target, beforeDigest = null, afterDigest = null, reserve = null, count = null, asked = null, forPerson = null, said = null, failure = defaultFailure, note = () => null, refusal = (s) => ({ ok: false, invalid: s, refused: s }), log = () => {}, ticket = writeTicket() }, fn) {
  // Issue #1192: `asked`, the kept page whose button asked for this write, on each of its rows where one did.
  // Issue #1191: `for`, the person whose fleet chat message asked for a write the fleet chat made alone. Issue #1736: or whose
  // grant a session acted on, with `said`, `{ onWordOf?, why?, link? }`: their words, and why a request was withdrawn.
  const row = { actor, action: "write", kind, target: target === null || target === undefined ? null : String(target), beforeDigest, afterDigest, reserve, count, ticket, ...(typeof asked === "string" && asked !== "" ? { asked } : {}), ...(typeof forPerson === "string" && forPerson !== "" ? { for: forPerson } : {}), ...saidOf(said) };
  try {
    audit.append({ ...row, outcome: "ok" });
  } catch (e) {
    log(`panel: audit append failed (${e?.code ?? "error"}), so the ${kind} write was refused`);
    return refusal(AUDIT_REFUSAL);
  }
  const compensate = (reason) => {
    try {
      audit.append({ ...row, outcome: "failed", reason: String(reason) });
    } catch (e) {
      log(`panel: audit append failed (${e?.code ?? "error"}) after a ${kind} write did not land; the log's last row for ticket ${ticket} says ok and is wrong`);
    }
  };
  const judge = (result) => {
    const why = failure(result);
    if (why !== null && why !== undefined) { compensate(why); return result; }
    const said = note(result);
    if (typeof said === "string" && said !== "") {
      try {
        audit.append({ ...row, outcome: "ok", reason: said });
      } catch (e) {
        log(`panel: audit append failed (${e?.code ?? "error"}) for what a ${kind} write that landed had to say; the log's rows for ticket ${ticket} say ok without it`);
      }
    }
    try {
      // An intent says a write was attempted. This correlated receipt is evidence that it landed, for every actor.
      audit.append({ ...row, action: "write-applied", outcome: "ok" });
    } catch (e) {
      if (actor?.role !== "agent") {
        log(`panel: audit append failed (${e?.code ?? "error"}) for the receipt of a ${kind} write that landed; the log reads ticket ${ticket} as an outcome unknown`);
        return result;
      }
      log("panel: agent write succeeded but its audit receipt could not be written; accounting is incomplete, do not repeat the action");
      return result !== null && typeof result === "object" ? { ...result, warning: "tracking-incomplete" } : { ok: true, value: result, warning: "tracking-incomplete" };
    }
    return result;
  };
  const threw = (e) => {
    compensate(actor?.role === "agent" ? thrownAgentWord(kind, e, failure) : thrownSentence(e));
    throw e;
  };
  let result;
  try {
    result = fn();
  } catch (e) {
    threw(e);
  }
  if (result !== null && typeof result === "object" && typeof result.then === "function") return result.then(judge, threw);
  return judge(result);
}

// One writer per logs directory for this process: a session builds it once (`makeConsoleAudit` keeps no state between
// appends, it re-reads the head under its lock, so sharing one is only economy). Keyed by the directory because the
// tests move PI_LOGS_DIR between cases, and a writer built for the first would aim every later row at it.
const writers = new Map();

/** The audit writer for `logsDir`, built once per directory and process. */
export function panelAudit(logsDir) {
  const dir = String(logsDir);
  let w = writers.get(dir);
  if (w === undefined) {
    w = makeConsoleAudit({ logsDir: dir });
    writers.set(dir, w);
  }
  return w;
}

/**
 * `auditedWrite` bound to the panel: the actor is `panelActor()` and the writer `panelAudit(logsDir)`, so a call site
 * names only what it writes. `opts` is `auditedWrite`'s minus `audit` and `actor` (an `audit` in it wins, the tests'
 * seam).
 */
export function panelWrite(logsDir, opts, fn) {
  return auditedWrite({ ...opts, audit: opts.audit ?? panelAudit(logsDir), actor: opts.actor ?? panelActor() }, fn);
}
