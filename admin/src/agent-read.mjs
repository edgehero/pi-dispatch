import { recordedModelSelection } from "@edgehero/pi-dispatch/model-selection-record";
import { recordedMainCredential, recordedSecretFiles, roleChoiceOf } from "@edgehero/pi-dispatch/run-history";
/** Model-facing reads are rebuilt before rendering or caching. New prose fields are withheld by default (#766). */
import { basename } from "node:path";
import { REASONS, SESSION_REASON_TEXT, PLAN_REASON_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { LIFECYCLE_TRIGGER_ID_RE, RECEIVER_DROP_OTHER, RECEIVER_DROP_REASONS } from "@edgehero/pi-dispatch/lifecycle-feed";
import { MEMORY_REASONS, CPU_REASONS } from "@edgehero/pi-dispatch/size-suggest";
import { NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE } from "./newer-release.mjs";
import { isOutcomeNote, outcomeNote } from "./loaded-words.mjs";
import { agentResidents } from "./residents-view.mjs";
// These are source enums, not a grammar claiming that arbitrary single-word prose is safe.
// Issue #1136: a job lifecycle feed line's drop reasons, the receiver's closed list and its word for any other.
const REASON_TOKENS = new Set([...Object.keys(REASONS), ...Object.keys(SESSION_REASON_TEXT), ...Object.keys(PLAN_REASON_TEXT), ...Object.keys(DEFER_WHYS), ...MEMORY_REASONS, ...CPU_REASONS, ...RECEIVER_DROP_REASONS, RECEIVER_DROP_OTHER]);
const WHY_TOKENS = new Set([...REASON_TOKENS, "fallback-unlisted", "unboundable", "external", "over-cap", "final-payload", "turn"]);
export const agentReasonToken = (value) => typeof value === "string" && REASON_TOKENS.has(value) ? value : null;
const ID = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const STRINGS = new Set(["class", "basis", "field", "rule", "ref", "scopeId", "touchScopeId", "digest", "envelopeDigest", "afterDigest", "beforeDigest", "models", "fallbackModels", "auxiliaryModels", "kept", "members", "memory", "cpus", "hostShare", "modelRole", "role", "property", "word", "assertedBy", "armedBy", "observedBy", "blessed", "default", "format", "sourcesSeen", "sourceStatus", "readStatus", "served", "floor", "coverage", "mirror", "capture", "providerFailure", "modelWhy", "whyKnown", "reasonKey", "stat", "unit", "maxCostUsd", "maxSubscriptionUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd", "dayUsd", "weekUsd", "monthUsd", "totalUsd","class", "role", "page", "id", "jobId", "runId", "draftRunId", "sourceRunId", "queue", "unavailableQueues", "host", "worker", "version", "piVersion", "kind", "runKind", "type", "mode", "status", "state", "outcome", "reason", "why", "provider", "model", "backend", "venue", "project", "projectId", "repo", "repository", "target", "flow", "key", "scope", "ledger", "window", "source", "writer", "name", "planId", "action", "cause", "classification", "vocabulary", "triggerType", "cron", "expression", "from", "to", "tz", "date", "at", "startedAt", "endedAt", "finishedAt", "createdAt", "updatedAt", "next", "keptUntil", "retainedUntil", "event", "ts", "survivingJobId", "windowEndsAt", "until",
  // Issue #1168: a parked row's resident, by its name (an id an agent reads among the residents), so an agent's Overview
  // and Needs a look count the questions a resident asks on its page, where without it they counted none.
  "resident"]);
// The only `note` values a model or an agent is handed: this build's own sentences beside a run record a newer
// pi-dispatch wrote (issue #761), the one `dispatch_runs` gives and the one the run page and `/api/run` give, and
// `outcomeNote`'s closed sentences beside a run that lacked its flow or an extension (issue #800, `isOutcomeNote`).
const OWN_NOTES = new Set([NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE]);
/** The fields an agent's copy of a read leaves out; exported for the fleet chat's outside-text rule (issue #1191). */
export const AGENT_READ_PRIVATE_FIELDS = new Set(["closeActors", "reviewAuthors", "text", "body", "task", "title", "description", "summary", "instructions", "note", "notes", "phase", "phases", "progress", "recoveryProgress", "failedReason", "reasonText", "whyText", "fix", "fixes", "command", "argv", "path", "paths", "root", "roots", "resolver", "secretProfiles", "secretBundles", "secretReferences", "secrets", "headers", "args", "url", "href", "html", "transcript", "entries", "privateDraft", "draft", "question", "sources", "probabilities", "standing", "standingAnswers", "answerRules", "rules", "groups", "questionGroups", "triggerEditor", "forkPoints", "sandboxHosts", "sandboxHostsProblem", "configLocations", "barLines", "classification", "draftRunId", "sourceRunId", "loaded", "outcomeNote", "hostLoads", "loads", "sandboxRun", "triggerGets", "modelChoices", "history", "entryText"]);
const PRIVATE = AGENT_READ_PRIVATE_FIELDS;

/**
 * The maps of a name to the code of Valkey's error reply for its read: `queueErrors`, a queue's (issue #1064), and
 * `hostErrors`, a host row's (issue #1036). Their fields are names, not keys this table knows, so the string rule
 * dropped every one and a reader got `{}`: that something was answered with an error, and neither what nor with what.
 * A name passes as an id and a code as one word of letters, digits and `_` (the reply's first word, never its
 * sentence); any other entry is left out.
 *
 * The same code in its two other places in the state document (issue #1036): `fleetError`, the registry's own, and
 * the `error` of each entry of `unreadHosts`. Both are strings under keys this table does not know, so an agent's copy
 * had no `fleetError` at all and its `unreadHosts` named hosts without saying which of them Valkey had answered with
 * an error: the one fact that tells a row to repair from a row to wait for. Each passes as a code or is null.
 */
const ERROR_MAPS = new Set(["queueErrors", "hostErrors"]);
/** A host row's residents' reservation (issue #1136, `INT-HOST-REGISTRY-CONTRACT`): counts, kept as the registry's text. */
const RESIDENT_RESERVATION_KEYS = new Set(["residentMemMiB", "residentCpuCenti", "residentCount"]);

/**
 * THE UNREAD MARKS THAT HOLD A READER'S OWN WORDS (issue #1036): `queue.fleetDegraded`, why the host registry was not
 * read whole, and `parkedUnreachable`, why the parked runs were not. Each is a sentence that can quote a client (a
 * host name, an address), so the string rule dropped it, and with it the FACT: an agent's copy had no mark at all, and
 * its pages drew the hosts and the parked runs as read, under a pill that said Live. The fact is kept and the words
 * are not: each arrives as the one closed word below, a string, since the pages that draw these marks test for one.
 * What Valkey answered, where it answered with an error, is beside it as a code (`fleetError`, `unreadHosts`).
 */
const UNREAD_WORDS = new Set(["fleetDegraded", "parkedUnreachable"]);
export const AGENT_UNREAD_WORD = "unread";

/**
 * The lists whose entries name something not read with the code of Valkey's error reply for it (`error`): a host's
 * row (`unreadHosts`), and a queue's paused flag or one of its lists in the waiting read (`pausedUnread`,
 * `listsUnread`). The code passes as one word or is null; without this it was a string under a key this table does
 * not know, and the entry arrived naming the queue and not what it was answered.
 */
const CODED_LISTS = new Set(["unreadHosts", "pausedUnread", "listsUnread"]);
const REPLY_CODE = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;
const replyCode = (value) => (typeof value === "string" && REPLY_CODE.test(value) ? value : null);
/** The kinds a load marks its failed snapshot read with (`snapshotFailureOf`); "silent" is no mark. */
const SNAPSHOT_FAILURES = new Set(["error", "late", "fault"]);

/** An agent's copy of the pins read (`readArtifactPins`): names and where they point, the role that pinned each. */
export function agentPins(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (typeof value.unread === "string") return { unread: AGENT_UNREAD_WORD };
  if (!Array.isArray(value.pins)) return undefined;
  const pins = value.pins.filter((p) => p && typeof p.id === "string" && p.id.split("|").length === 4).slice(0, 64).map((p) => ({ id: p.id, kind: p.kind, host: p.host, subject: p.subject, name: p.name, type: p.type, by: { role: p.by?.role }, at: p.at }));
  return { pins, unreadable: Number.isSafeInteger(value.unreadable) ? value.unreadable : 0 };
}

export function agentReadProjection(value, key = "", depth = 0) {
  if (depth > 16 || value === undefined) return undefined;
  if (ERROR_MAPS.has(key) && value !== null && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).slice(0, 5000).filter(([name, code]) => ID.test(name) && typeof code === "string" && REPLY_CODE.test(code)));
  }
  if (key === "modelSelection") return recordedModelSelection(value);
  // Issue #1233: which candidate each model role took, ids and closed words rebuilt (`roleChoiceOf`), or nothing.
  if (key === "roleChoice") return roleChoiceOf(value) ?? undefined;
  // Issue #1192: the pins, rebuilt from what the worker's reader held to its rules: each pin's id, kind, host, run or
  // resident, file name, kind of file and who pinned it by role. Never the person's name, and never a byte of the file.
  if (key === "pins") return agentPins(value);
  // Issue #1136: the residents, rebuilt by name from ids, times, counts and closed words (`agentResidents`), never by the
  // rules below: a resident's purpose, entry, folder and exchange paths, egress hosts and credential names reach no agent.
  if (key === "residents") return value !== null && typeof value === "object" && !Array.isArray(value) ? agentResidents(value) : undefined;
  // Issue #1073: why a page's snapshot read failed, so an agent's page words the cause as an operator's does: a closed
  // kind and the reply's code, one word or null. It was dropped whole, and an agent's page said every cause as silence.
  if (key === "snapshotFailure") return value !== null && typeof value === "object" && SNAPSHOT_FAILURES.has(value.kind) ? { kind: value.kind, code: replyCode(value.code) } : undefined;
  // Console APIs also project raw records, without passing through modelRunRecord first. Keep its count-only rule
  // here too, and preserve an already projected count without exposing a malformed map's reference values.
  if (key === "secretFiles") return Number.isSafeInteger(value) && value >= 0 && value <= 80 ? value : recordedSecretFiles(value)?.length;
  // Issue #998: where a run's main credential came from, as its closed word alone: never the declared variable's name,
  // as a model reads secret names as counts. `modelRunRecord` (dispatch_runs) keeps the same rule.
  if (key === "mainCredential") { const c = recordedMainCredential(value); return c === null ? undefined : { source: c.source }; }
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string") {
    if (key === "fleetError") return replyCode(value);
    if (UNREAD_WORDS.has(key)) return value === "" ? undefined : AGENT_UNREAD_WORD;
    // Issue #1035: beside `queuesMayBeShort` in a fleet pause's or resume's answer, the class of the error reply that
    // makes the list short for a cause waiting does not end. One of two closed words, anything else left out.
    if (key === "queuesShortLasting") return value === "key" || value === "permission" ? value : undefined;
    // The mirror's word (`mirror-words.mjs`): "truncated", a mirror that answered and holds more than the read's bound,
    // is kept apart from "bounded", one read whole (issue #1073). Folded together, an agent's page called a cut history
    // a whole one, where an operator's said that older runs may be missing.
    if (key === "mirror") return value === "off" ? "off" : value === "truncated" ? "truncated" : /unreachable/.test(value) ? "unreachable" : "bounded";
    // A host row's slot count (issue #1073), a whole number in a string as the registry keeps it: without it an agent's
    // host page could not say how many slots are free, and said why it drew none.
    if (key === "concurrency") return /^\d{1,6}$/.test(value) ? value : null;
    // Issue #1136: a host row's residents' reservation, whole numbers in strings as the registry keeps them: without them
    // an agent's Residents page said no host's worker reserves anything while one did.
    if (RESIDENT_RESERVATION_KEYS.has(key)) return /^\d{1,9}$/.test(value) ? value : null;
    // Issue #1136: a lifecycle feed line's trigger named by its id (a cron schedule's, a local event listener's or a watch
    // rule's), the feed's own id rule, which takes every cron id the triggers loader takes; a forge trigger is its index.
    if (key === "trigger") return LIFECYCLE_TRIGGER_ID_RE.test(value) ? value : null;
    if (key === "folder" || ["scope", "members"].includes(key) && /^(?:\/|[A-Za-z]:[\\/])/.test(value)) { const name = basename(value); return ID.test(name) ? name : null; }
    if (/Usd$/.test(key) || key === "cap") return /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value) ? value : null;
    if (["model", "models", "fallbackModels", "auxiliaryModels"].includes(key)) return /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/.test(value) ? value : null;
    if (!STRINGS.has(key)) return undefined;
    if (key === "reason") return agentReasonToken(value);
    if (key === "why") return WHY_TOKENS.has(value) ? value : null;
    return ID.test(value) || TIME.test(value) ? value : null;
  }
  if (Array.isArray(value)) return value.slice(0, 5000).map((v) => agentReadProjection(v, key, depth + 1)).filter((v) => v !== undefined);
  if (typeof value !== "object") return undefined;
  const out = {};
  for (const [field, v] of Object.entries(value)) {
    if (field === "name" && ["project", "projects"].includes(key)) continue;
    if (["variables", "placeholderNames", "shadowed"].includes(field)) {
      if (Array.isArray(v)) out[`${field}Count`] = v.length;
      else if (Number.isSafeInteger(v) && v >= 0) out[field] = v;
      continue;
    }
    // `note` stays withheld, except the sentences this build itself adds beside a run record a newer pi-dispatch wrote
    // (`OWN_NOTES`: `modelRunRecord`'s and `safeRunOf`'s). Matched by VALUE, not by field: they are this build's
    // constants, so nothing a record or a file holds reaches the reader through them, while every other `note` (an
    // operator's or a job's prose) is still dropped. Without them a record cut to its core arrives with nothing saying
    // why the rest is gone.
    if (field === "note" && (OWN_NOTES.has(v) || isOutcomeNote(v))) { out.note = v; continue; }
    // Issue #800: a model reads what the run lacked in the words a person does, and none of the list behind them. The sentence is
    // fixed words and a count, so it holds no name; the field holds a tool's name that only its shape vouches for, so it goes.
    if (field === "outcomeNote" && isOutcomeNote(v)) { out.note = v; continue; }
    if (field === "loaded") { const note = outcomeNote(value); if (note !== null) out.note = note; continue; }
    if (CODED_LISTS.has(key) && field === "error") { out.error = replyCode(v); continue; }
    if (PRIVATE.has(field)) continue;
    if (field === "invalid" && Array.isArray(v)) { out.invalid = v.filter((name) => ["maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"].includes(name)); continue; }
    // A yes or no about a read, in place of what it said. `unreadable` holds an OS code or a sentence about a record, and with it dropped a file that
    // could not be read arrived as an empty object, which a page read as a file with nothing wrong and nothing in it.
    // `costsUnreachable` (the Insights payload's costs) and `readInPart` (a registry read in part, in the reader's
    // words) joined the list with issue #1036: each was dropped whole, the fact with the words.
    if (["invalid", "unreachable", "unreadable", "refusal", "refused", "countersUnreachable", "recordsUnreachable", "costsUnreachable", "readInPart"].includes(field) && typeof v === "string") { out[field] = true; continue; }
    const projected = agentReadProjection(v, field, depth + 1);
    if (projected !== undefined) out[field] = projected;
  }
  return out;
}
