import { partsNowCounts, progressCounts } from "./progress-view.mjs";
import { recordedMissingHelpers } from "@edgehero/pi-dispatch/optional-helpers";
import { recordedAgentLacks, recordedRefusedTools } from "@edgehero/pi-dispatch/run-history";
import { dayNumberOf } from "@edgehero/pi-dispatch/project-goal";
import { ROADMAP_SETTING_ALONE } from "@edgehero/pi-dispatch/projects";
import { ROADMAP_PLACERS } from "@edgehero/pi-dispatch/roadmap-store";
import { recordedModelSelection } from "@edgehero/pi-dispatch/model-selection-record";
import { namedPoolOf } from "@edgehero/pi-dispatch/model-ref";
import { isModelPoolName } from "@edgehero/pi-dispatch/model-pools";
import { modelPoolShown } from "./pool-names.mjs";
import { withoutPlanUse } from "./subscription-auth-view.mjs";
import { countedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { FORGE_TOKEN_ENDS } from "@edgehero/pi-dispatch/forge-token-end";
import { activityKinds } from "@edgehero/pi-dispatch/job-limit-rules";
import { recordedHung } from "@edgehero/pi-dispatch/hung";
import { relayOfRecord } from "@edgehero/pi-dispatch/model-relay-record";
import { LOGINS_ASKED, loginsAskedOf } from "@edgehero/pi-dispatch/login-choice";
import { ONLY_LOGINS_ASKED, onlyLoginsAskedOf, validateLoginGroups } from "@edgehero/pi-dispatch/login-limits";
import { recordedLogins, recordedMainCredential, recordedSecretFiles, roleChoiceOf } from "@edgehero/pi-dispatch/run-history";
/** Model-facing reads are rebuilt before rendering or caching. New prose fields are withheld by default (#766). */
import { basename } from "node:path";
import { REASONS, SESSION_REASON_TEXT, PLAN_REASON_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { HEALTH_PROBE_RE } from "@edgehero/pi-dispatch/watch-contract";
import { LIFECYCLE_TRIGGER_ID_RE, RECEIVER_DROP_OTHER, RECEIVER_DROP_REASONS } from "@edgehero/pi-dispatch/lifecycle-feed";
import { MEMORY_REASONS, CPU_REASONS } from "@edgehero/pi-dispatch/size-suggest";
import { NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE } from "./newer-release.mjs";
import { isOutcomeNote, outcomeNote } from "./loaded-words.mjs";
import { agentResidents } from "./residents-view.mjs";
import { agentDispatchers, agentWorkflowsStopped } from "./dispatchers-view.mjs";
import { agentFaults } from "./faults-view.mjs";
import { agentGoalDetail, agentGoalStory, agentGoals } from "./goals-agent.mjs";
import { ROADMAP_ITEMS_MAX } from "@edgehero/pi-dispatch/roadmap-items";
import { ROADMAP_LANES, ROADMAP_MIRROR_OUTCOMES, ROADMAP_REF_RE } from "@edgehero/pi-dispatch/roadmap-plan";
import { PROJECT_VIEW_AUTHORS } from "@edgehero/pi-dispatch/project-view-store";
import { judgeProjectView, projectViewWithoutText } from "@edgehero/pi-dispatch/project-view";
import { agentWork } from "./work-view.mjs";
import { agentProjectHealth, agentProjectNetwork } from "./project-agent.mjs";
import { RECORDED_WORDS } from "./egress-view.mjs";
import { COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, COUNCIL_MEMBERS_MAX, COUNCIL_MODES, COUNCIL_ROLE_RE } from "@edgehero/pi-dispatch/council-settings";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { FOLLOW_UP_CAUSES, FOLLOW_UP_MODES } from "@edgehero/pi-dispatch/follow-up";
import { questionCueWords } from "@edgehero/pi-dispatch/question-contract";
import { QUESTION_STATES } from "@edgehero/pi-dispatch/question-record";
import { isTodo, TODO_HOLD_KINDS, TODO_OUTCOMES } from "@edgehero/pi-dispatch/question-todo";
import { automationNameProblem } from "@edgehero/pi-dispatch/automation-name";
import { GRAPH_FLAGS } from "./graph-model.mjs";
import { agentCouncil, councilStateOf } from "./council-view.mjs";
import { mainFacts } from "./main-check-view.mjs";
import { setFacts } from "./work-set-view.mjs";
import { councilFacts, deliveredFacts, healthFacts, knowledgeFacts, splitFacts } from "./project-facts.mjs";
import { OUTCOME_AFTERS, OUTCOME_CHANGES, OUTCOME_DELIVERIES } from "@edgehero/pi-dispatch/outcome-record";
// These are source enums, not a grammar claiming that arbitrary single-word prose is safe.
// Issue #1136: a job lifecycle feed line's drop reasons, the receiver's closed list and its word for any other.
const REASON_TOKENS = new Set([...Object.keys(REASONS), ...Object.keys(SESSION_REASON_TEXT), ...Object.keys(PLAN_REASON_TEXT), ...Object.keys(DEFER_WHYS), ...MEMORY_REASONS, ...CPU_REASONS, ...RECEIVER_DROP_REASONS, RECEIVER_DROP_OTHER]);
const WHY_TOKENS = new Set([...REASON_TOKENS, "fallback-unlisted", "unboundable", "external", "over-cap", "final-payload", "turn"]);
export const agentReasonToken = (value) => typeof value === "string" && REASON_TOKENS.has(value) ? value : null;
const ID = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
const STRINGS = new Set(["class", "basis", "field", "rule", "ref", "scopeId", "touchScopeId", "digest", "envelopeDigest", "afterDigest", "beforeDigest", "models", "fallbackModels", "auxiliaryModels", "optionalModels", "kept", "members", "memory", "cpus", "hostShare", "modelRole", "role", "property", "word", "assertedBy", "armedBy", "observedBy", "blessed", "default", "format", "sourcesSeen", "sourceStatus", "readStatus", "served", "floor", "coverage", "mirror", "capture", "providerFailure", "modelWhy", "whyKnown", "reasonKey", "stat", "unit", "maxCostUsd", "maxSubscriptionUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd", "dayUsd", "weekUsd", "monthUsd", "totalUsd","class", "role", "page", "id", "jobId", "runId", "draftRunId", "sourceRunId", "queue", "unavailableQueues", "host", "worker", "version", "piVersion", "kind", "runKind", "type", "mode", "status", "state", "outcome", "reason", "why", "provider", "model", "backend", "venue", "project", "projectId", "repo", "repository", "target", "flow", "key", "scope", "ledger", "window", "source", "writer", "name", "planId", "action", "cause", "classification", "vocabulary", "triggerType", "cron", "expression", "from", "to", "tz", "date", "at", "startedAt", "endedAt", "finishedAt", "createdAt", "updatedAt", "next", "keptUntil", "retainedUntil", "event", "ts", "survivingJobId", "windowEndsAt", "until",
  // Issue #1168: a parked row's resident, by its name (an id an agent reads among the residents), so an agent's Overview
  // and Needs a look count the questions a resident asks on its page, where without it they counted none.
  "resident",
  // Issue #1292: a parked request's priority (#1238), one of four closed words the run record keeps (`requestRecordOf`),
  // so an agent's copy of a parked row says how urgent it is, as its counts already do.
  "priority",
  // Issue #1357: the run that takes a parked request's answer, by its id. Without it an agent's copy said a request that was
  // being answered still waits for a person.
  "answering",
  // Issue #1461: an always-on automation's question by its record's id, which the question's view (private here) also holds:
  // the board's card names the questions that ask on its task by it, and without it an agent's copy said nothing asks there.
  "questionId",
  // Issue #1361: the machine that is gone and that a waiting job is for alone, a name as `host` is. Without it an agent's
  // copy said that such a job waits for a free slot.
  "goneHost"]);
// The only `note` values a model or an agent is handed: this build's own sentences beside a run record a newer
// pi-dispatch wrote (issue #761), the one `dispatch_runs` gives and the one the run page and `/api/run` give, and
// `outcomeNote`'s closed sentences beside a run that lacked its flow or an extension (issue #800, `isOutcomeNote`).
const OWN_NOTES = new Set([NEWER_RECORD_MODEL_NOTE, NEWER_RECORD_SENTENCE]);
/** The fields an agent's copy of a read leaves out; exported for the fleet chat's outside-text rule (issue #1191). */
export const AGENT_READ_PRIVATE_FIELDS = new Set(["plainSettings", "taskKinds", "optOut", "anySite", "closeActors", "councilWho", "councilEntry", "councilStands", "councilDoor", "taskCouncils", "runCouncil", "reviewAuthors", "text", "body", "task", "title", "description", "summary", "instructions", "note", "notes", "phase", "phases", "skillSteps", "stepNotes", "progress", "recoveryProgress", "failedReason", "reasonText", "whyText", "fix", "fixes", "command", "argv", "path", "paths", "root", "roots", "resolver", "secretProfiles", "secretBundles", "secretReferences", "secrets", "headers", "args", "url", "href", "html", "transcript", "entries", "privateDraft", "draft", "question", "sources", "probabilities", "standing", "standingAnswers", "answerRules", "rules", "groups", "questionGroups", "triggerEditor", "forkPoints", "sandboxHosts", "sandboxHostsProblem", "configLocations", "barLines", "classification", "draftRunId", "sourceRunId", "loaded", "outcomeNote", "hostLoads", "loads", "sandboxRun", "triggerGets", "modelChoices", "history", "entryText", "projectSkills", "triggerSkills", "possibleCalls", "workTitles", "titles", "taskSaid", "hostDescriptions"]);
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

const ROADMAP_KINDS = new Set(["reorder", "next-later", "add-later", "into-now", "out-of-now", "drop", "goals", "person-move", "apply-proposal", "apply-request"]);
const ROADMAP_OUTCOMES = new Set(["applied", "clamped", "pinned", "request", "proposed", "refused"]);
const ROADMAP_MODES = new Set(["off", "advise", "keep", "drive"]);
const HEX16 = /^[0-9a-f]{16}$/;
const ref = (r) => (typeof r === "string" && ROADMAP_REF_RE.test(r) ? r : null);
const refs = (list) => (Array.isArray(list) ? list.map(ref).filter(Boolean).slice(0, 500) : []);
const lane = (l) => (ROADMAP_LANES.includes(l) ? l : null);
const time = (t) => (typeof t === "string" && TIME.test(t) ? t : null);
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
const word = (set, w) => (set.has(w) ? w : null);
const QUESTION_STATE_WORDS = new Set(QUESTION_STATES);

/** The status marks a list's row may hold for a person (`markOfItem`'s own, console/needs-you.mjs; a test holds the two together). */
export const AGENT_MARKS = new Set(["ask", "decide", "todo", "fix"]);
const agentMarks = (map) => Object.fromEntries(Object.entries(map !== null && typeof map === "object" ? map : {}).filter(([id, mark]) => ID.test(id) && AGENT_MARKS.has(mark)).slice(0, 5000));
/** The number of what needs a person in its three (issue #1573), `{ decide, do, change }`, counts alone. */
const agentNeedKinds = (kinds) => ({ decide: count(kinds.decide) ?? 0, do: count(kinds.do) ?? 0, change: count(kinds.change) ?? 0 });
/**
 * The decisions the projects' goals wait for (issue #1573), how many and since when: never one's question, choices or answer, which are the
 * flow's words and a person's. A person alone decides one, so an agent is told that they wait and gets nothing to answer with.
 */
export const agentGoalDecisions = (value) => ({ rows: (Array.isArray(value?.rows) ? value.rows : []).slice(0, 200).filter((r) => typeof r?.project === "string" && ID.test(r.project)).map((r) => ({ project: r.project, ...(r.unread === true ? { unread: true } : { open: Array.isArray(r.open) ? r.open.length : count(r.open) ?? 0, ...(count(r.since) === null ? {} : { since: count(r.since) }) }) })), ...(value?.unreadable ? { unreadable: AGENT_UNREAD_WORD } : {}) });
const agentParkedCount = (value) => ({ count: count(value.count), atLeast: value.atLeast === true, ...(value.kinds !== null && typeof value.kinds === "object" ? { kinds: agentNeedKinds(value.kinds) } : {}), ...("runs" in value ? { runs: agentMarks(value.runs), projects: agentMarks(value.projects), ready: value.ready === true } : {}) });

/**
 * A roadmap's lanes, forecasts, dependencies and waits, by reference: never the flow's reasons. A wait is whom for as a
 * closed word (`owner`, `person`, or `other` for the flow's own label) and since when, never its label or its why.
 */
function agentRoadmapOf(r) {
  if (r === null || typeof r !== "object") return null;
  const forecast = Object.fromEntries(Object.entries(r.forecast ?? {}).filter(([k, v]) => ref(k) && /^\d{4}-\d{2}-\d{2}$/.test(v?.start ?? "") && count(v?.days) !== null).map(([k, v]) => [k, { start: v.start, days: v.days }]));
  const dependsOn = Object.fromEntries(Object.entries(r.dependsOn ?? {}).filter(([k]) => ref(k)).map(([k, v]) => [k, refs(v)]));
  const waitsFor = Object.fromEntries(Object.entries(r.waitsFor ?? {}).filter(([k, v]) => ref(k) && typeof v?.who === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v?.since ?? "")).slice(0, 500).map(([k, v]) => [k, { who: ["owner", "person"].includes(v.who) ? v.who : "other", since: v.since }]));
  return { version: count(r.version), project: typeof r.project === "string" && ID.test(r.project) ? r.project : null, lanes: { now: refs(r.lanes?.now), next: refs(r.lanes?.next), later: refs(r.lanes?.later), notPlanned: (Array.isArray(r.lanes?.notPlanned) ? r.lanes.notPlanned : []).map((e) => ref(e?.ref)).filter(Boolean).map((x) => ({ ref: x })) }, why: {}, forecast, dependsOn, ...(Object.keys(waitsFor).length > 0 && { waitsFor }) };
}
/** Who put each item of Now there, as a closed word each (issue #1363): which of them drive may start. */
const agentPlaced = (placed) => Object.fromEntries(Object.entries(placed).filter(([k, by]) => ref(k) && ROADMAP_PLACERS.includes(by)).slice(0, 500));
const agentChange = (c) => ({ ref: ref(c?.ref), from: lane(c?.from), to: lane(c?.to), kind: word(ROADMAP_KINDS, c?.kind), outcome: word(ROADMAP_OUTCOMES, c?.outcome) });

/**
 * Issue #1254: a project's roadmap as an agent reads it (its page's `roadmap`), rebuilt field by field: references,
 * lanes, pins, forecasts, the last read's facts, closed words, counts and times. Never the flow's reasons, the goals a
 * request proposes, or the name of the person who changed it. A read Valkey did not answer is the unread word.
 */
export function agentRoadmap(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (value.unreadable) return { unreadable: AGENT_UNREAD_WORD };
  const current = value.current?.corrupt ? { corrupt: true } : value.current ? { id: HEX16.test(value.current.id ?? "") ? value.current.id : null, at: time(value.current.at), roadmap: agentRoadmapOf(value.current.roadmap), ...(value.current.placed && typeof value.current.placed === "object" && { placed: agentPlaced(value.current.placed) }) } : null;
  const p = value.proposal;
  const proposal = p?.corrupt ? { corrupt: true } : p ? { basis: HEX16.test(p.basis ?? "") ? p.basis : null, at: time(p.at), roadmap: agentRoadmapOf(p.roadmap), ...(typeof p.goalsProposal === "string" && { goalsProposal: "" }), changes: (Array.isArray(p.changes) ? p.changes : []).slice(0, ROADMAP_ITEMS_MAX).map(agentChange), requests: (Array.isArray(p.requests) ? p.requests : []).slice(0, ROADMAP_ITEMS_MAX).map((r) => (r?.kind === "goals" ? { kind: "goals", text: "" } : { kind: word(ROADMAP_KINDS, r?.kind), ref: ref(r?.ref), from: lane(r?.from), to: lane(r?.to), ...(["now-full", "in-work", "work-unread"].includes(r?.because) && { because: r.because }) })) } : null;
  const pins = Object.fromEntries(Object.entries(value.pins ?? {}).filter(([k, l]) => ref(k) && lane(l)).slice(0, 500));
  const l = value.last;
  const last = l?.corrupt ? { corrupt: true } : l ? { at: time(l.at), outcome: word(new Set(["applied", "proposed", "refused"]), l.outcome), reason: agentReasonToken(l.reason), keptAt: time(l.keptAt), ...(l.mirror ? { mirror: { ref: ref(l.mirror.ref), outcome: ROADMAP_MIRROR_OUTCOMES.includes(l.mirror.outcome) ? l.mirror.outcome : null } } : {}) } : null;
  const log = (Array.isArray(value.log) ? value.log : []).slice(0, 50).map((row) => ({ at: time(row?.at), outcome: word(new Set(["applied", "apply-failed", "dismissed", "pinned", "unpinned"]), row?.outcome), kind: word(ROADMAP_KINDS, row?.kind), ref: ref(row?.ref), from: lane(row?.from), to: lane(row?.to), applied: count(row?.applied), clamped: count(row?.clamped), requests: count(row?.requests), changes: (Array.isArray(row?.changes) ? row.changes : []).slice(0, 40).map(agentChange), writer: { kind: ["roadmap-job", "person", "agent", "job", "resident"].includes(row?.writer?.kind) ? row.writer.kind : null, ...(row?.writer?.kind === "roadmap-job" && typeof row.writer.jobId === "string" && ID.test(row.writer.jobId) ? { jobId: row.writer.jobId } : {}) } }));
  const f = value.facts;
  const facts = f?.corrupt ? { corrupt: true } : f ? { at: time(f.at), cut: f.cut === true, repos: (Array.isArray(f.repos) ? f.repos : []).slice(0, 20).map((r) => ({ member: typeof r?.member === "string" && /^(github|gitlab|forgejo|azure):/.test(r.member) ? r.member : null, state: word(new Set(["read", "unread", "skipped", "no-reader", "not-a-repository"]), r?.state), ...(r?.cut === true && { cut: true }), ...(r?.itemsWhole === true && { itemsWhole: true }), ...(typeof r?.done === "string" && { done: word(new Set(["read", "unread", "no-reader"]), r.done) }) })), items: (Array.isArray(f.items) ? f.items : []).slice(0, 500).filter((i) => ref(i?.ref)).map((i) => ({ ref: i.ref, member: typeof i.member === "string" && /^(github|gitlab|forgejo|azure):/.test(i.member) ? i.member : null, kind: i.kind === "pr" ? "pr" : "issue", draft: i.draft === true, updatedAt: count(i.updatedAt), blockedBy: refs(i.blockedBy), blocks: refs(i.blocks), parent: ref(i.parent), children: refs(i.children), closes: refs(i.closes), entered: count(i.entered) })),
    // What was closed in the last 14 days: references, closed words and times.
    done: (Array.isArray(f.done) ? f.done : []).slice(0, 50).filter((d) => ref(d?.ref)).map((d) => ({ ref: d.ref, member: typeof d.member === "string" && /^(github|gitlab|forgejo|azure):/.test(d.member) ? d.member : null, kind: d.kind === "pr" ? "pr" : "issue", reason: word(new Set(["completed", "merged", "not-planned", "closed"]), d.reason), closedAt: count(d.closedAt), createdAt: count(d.createdAt), entered: count(d.entered) })) } : null;
  const d = value.drive;
  const drive = d && typeof d === "object" ? {
    journal: (Array.isArray(d.journal) ? d.journal : []).slice(0, 20).map((row) => ({ at: time(row?.at), would: ref(row?.would), reason: word(new Set(["next-in-now", "now-empty", "now-full", "nothing-to-start", "not-placed-by-a-person", "waits-for-blockers", "waits-for-machine", "no-trigger", "queue-unread"]), row?.reason) })),
    compared: (Array.isArray(d.compared) ? d.compared : []).slice(0, 20).map((row) => ({ at: time(row?.at), started: ref(row?.started), would: ref(row?.would), same: row?.same === true })),
  } : null;
  return { current, proposal, pins, last, log, facts, ...(drive && { drive }) };
}

/**
 * A central list's declaration as an agent reads it: its id, its projects, its Now limit, `projectEdits: false` where its
 * projects' jobs and residents may not move or pin its items (a closed boolean, issue #1346), and the notes of projects
 * that went, by id and time. Never its name or its goals, a person's own words, as a project's goals never reach an agent
 * (`agentRoadmapSettings`); `goals: ""` says it has some, as a proposal's goals do. A page drawn from it names the
 * list by its id.
 */
function agentListOf(list) {
  if (list === null || typeof list !== "object" || Array.isArray(list)) return null;
  if (list.corrupt) return { corrupt: true };
  const ids = (l) => (Array.isArray(l) ? l.filter((p) => typeof p === "string" && ID.test(p)).slice(0, 10) : []);
  const dropped = (Array.isArray(list.dropped) ? list.dropped : []).filter((d) => typeof d?.project === "string" && ID.test(d.project) && time(d.at) !== null).slice(0, 10).map((d) => ({ project: d.project, at: d.at }));
  return { id: typeof list.id === "string" && ID.test(list.id) ? list.id : null, name: null, projects: ids(list.projects), ...(typeof list.goals === "string" && { goals: "" }), nowLimit: count(list.nowLimit), ...(list.projectEdits === false && { projectEdits: false }), ...(dropped.length > 0 && { dropped }) };
}

/** The central lists a page read (`centralLists`): each list's declaration as `agentListOf` keeps it, and its lanes by reference. */
export function agentLists(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (value.unreadable) return { unreadable: AGENT_UNREAD_WORD };
  return {
    lists: (Array.isArray(value.lists) ? value.lists : []).slice(0, 50).filter((row) => typeof row?.id === "string" && ID.test(row.id)).map((row) => ({
      id: row.id,
      list: agentListOf(row.list),
      ...("current" in row && { current: row.current && typeof row.current === "object" && row.current.roadmap ? { id: HEX16.test(row.current.id ?? "") ? row.current.id : null, roadmap: agentRoadmapOf(row.current.roadmap) } : null }),
    })),
  };
}

/**
 * The one list the Lists tab draws whole (`listBoard`, `{ id, read }`), as an agent reads it: the declaration as
 * `agentListOf` keeps it, the lanes, pins and log by reference as a project's roadmap (`agentRoadmap`), and its open
 * items' facts with the project each is of. Never the declaration's stored text, which holds its name and goals.
 */
export function agentListBoard(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value.read;
  const id = typeof value.id === "string" && ID.test(value.id) ? value.id : null;
  if (r === null || typeof r !== "object" || Array.isArray(r)) return { id, read: null };
  if (r.unreadable) return { id, read: { unreadable: AGENT_UNREAD_WORD } };
  if (r.corrupt) return { id, read: { corrupt: r.corrupt === "list" ? "list" : "roadmap" } };
  if (r.list === null || r.list === undefined) return { id, read: { list: null } };
  const base = agentRoadmap({ current: r.current ?? null, proposal: null, pins: r.pins ?? {}, last: null, log: r.log ?? [], facts: null });
  const items = (Array.isArray(r.facts?.items) ? r.facts.items : []).slice(0, 500).filter((i) => ref(i?.ref) && typeof i.project === "string" && ID.test(i.project)).map((i) => ({ ref: i.ref, project: i.project, kind: i.kind === "pr" ? "pr" : "issue", draft: i.draft === true, blockedBy: refs(i.blockedBy), blocks: refs(i.blocks), closes: refs(i.closes) }));
  return { id, read: { list: agentListOf(r.list), current: base.current, pins: base.pins, log: base.log, facts: { cut: false, repos: [], items } } };
}

/** Issue #1254: a project's roadmap settings as an agent reads them: the mode and the limits, never the goals. */
export function agentRoadmapSettings(r) {
  if (r === null || typeof r !== "object" || Array.isArray(r)) return undefined;
  return { mode: word(ROADMAP_MODES, r.mode), nowLimit: count(r.nowLimit), movesPerUpdate: count(r.movesPerUpdate), hour: count(r.hour), alone: Array.isArray(r.alone) ? r.alone.filter((k) => ROADMAP_SETTING_ALONE.includes(k)) : [] };
}

/**
 * Issue #1240: a project's council settings as an agent reads them: the mode, each member's role and model, the rounds, the caps
 * and the mandate, rebuilt from closed words, ids and amounts. Never the decision notes nor what a member looks for, which are
 * a person's own words.
 */
export function agentCouncilSettings(c) {
  if (c === null || typeof c !== "object" || Array.isArray(c)) return undefined;
  const usd = (v) => (typeof v === "string" && /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(v) ? v : null);
  const listed = (v, known) => (Array.isArray(v) ? v.filter((x) => known.includes(x)) : []);
  return {
    mode: word(new Set(COUNCIL_MODES), c.mode),
    members: (Array.isArray(c.members) ? c.members : []).slice(0, COUNCIL_MEMBERS_MAX).map((m) => ({ role: COUNCIL_ROLE_RE.test(m?.role ?? "") ? m.role : null, model: typeof m?.model === "string" && splitModelEntry(m.model) !== null ? m.model : null })),
    rounds: count(c.rounds), maxCostUsd: usd(c.maxCostUsd), dayUsd: usd(c.dayUsd), maxMinutes: count(c.maxMinutes),
    mandate: { classes: listed(c.mandate?.classes, COUNCIL_MANDATE_CLASSES), gates: listed(c.mandate?.gates, COUNCIL_MANDATE_GATES) },
    // Issue #1242: what a mandate does nothing without, so an agent that is asked why a council decides nothing can say it.
    decisionModel: typeof c.decisionModel === "string" && splitModelEntry(c.decisionModel) !== null ? c.decisionModel : null, hasNotes: typeof c.notes === "string" && c.notes !== "",
  };
}

/** Issue #1394: the Locks page's read for an agent, every value held to its rule, or undefined for no read. Null, a read that failed, stays null: the line that counts them then says so (#1714). */
function agentLocks(value) {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) return undefined;
  const NAME = /^[a-z0-9-]{1,32}$/;
  const HOST = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
  const JOB = /^[A-Za-z0-9._:-]{1,200}$/;
  const int = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  const locks = (Array.isArray(value.locks) ? value.locks : []).slice(0, 500).filter((l) => typeof l?.name === "string" && NAME.test(l.name)).map((l) => ({
    name: l.name,
    triggers: (Array.isArray(l.triggers) ? l.triggers : []).slice(0, 500).filter((t) => int(t?.index) !== null).map((t) => ({ index: t.index, type: typeof t.type === "string" && /^[a-z_]{1,20}$/.test(t.type) ? t.type : null })),
    holder: l.holder && HOST.test(l.holder.host ?? "") && JOB.test(l.holder.jobId ?? "") ? { host: l.holder.host, jobId: l.holder.jobId } : null,
    holderOdd: l.holderOdd === true,
    // Only where Valkey answered its claim with an error: who holds it is not known, which is not free.
    ...(l.claimUnread === true ? { claimUnread: true } : {}),
    claimLeftMs: int(l.claimLeftMs),
    waiting: int(l.waiting),
    line: (Array.isArray(l.line) ? l.line : []).slice(0, 50).filter((w) => JOB.test(w?.jobId ?? "")).map((w) => ({ jobId: w.jobId, madeAt: int(w.madeAt), since: int(w.since) })),
  }));
  return { locks, unread: value.unread === true, unreachable: value.unreachable === true };
}

/** A trigger's follow-up settings as an agent reads them, or that they do not load (`followUpShown`). */
function agentFollowUpSettings(f) {
  if (f.invalid === true || !FOLLOW_UP_MODES.includes(f.mode)) return { invalid: true };
  const amount = (v) => (typeof v === "string" && /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(v) ? v : null);
  return {
    mode: f.mode, on: FOLLOW_UP_CAUSES.filter((cause) => Array.isArray(f.on) && f.on.includes(cause)), maxTries: Number.isSafeInteger(f.maxTries) ? f.maxTries : null,
    ...(f.maxCostUsd !== undefined && { maxCostUsd: amount(f.maxCostUsd) }), ...(f.maxItemUsd !== undefined && { maxItemUsd: amount(f.maxItemUsd) }),
  };
}

/**
 * Issue #1470: of a question's view an agent is handed nothing, but of a To do where it stands: its state, how many steps it has
 * and how many are ticked, the day it is needed by, the day a person holds it until, what came of it once one reported it (`done`
 * or `cannot`) and whether a photo came with it (issue #1475), and why the run of a report did not start. Without the hold an agent counted a held one as waiting for a person,
 * where every other reader counts it in line. Rebuilt from closed words, counts and days: never who, and never what they wrote.
 */
function agentTodo(view) {
  const t = view.todo ?? {};
  const hold = TODO_HOLD_KINDS.includes(t.hold?.kind) && count(t.hold.until) !== null ? { kind: t.hold.kind, until: t.hold.until, at: count(t.hold.at) } : null;
  return { state: word(QUESTION_STATE_WORDS, view.state), options: "todo", cue: "action", cueWords: questionCueWords("action"), todo: { steps: count(t.steps) ?? 0, ticked: count(t.ticked) ?? 0, neededBy: /^\d{4}-\d{2}-\d{2}$/.test(t.neededBy ?? "") ? t.neededBy : null, hold }, ...([...TODO_OUTCOMES, "way"].includes(view.answer?.outcome) ? { answer: { outcome: view.answer.outcome, at: count(view.answer.at), ...(view.answer.photo === true ? { photo: true } : {}) } } : {}), ...(count(view.returned?.at) !== null ? { returned: { at: view.returned.at, reason: agentReasonToken(view.returned.reason) } } : {}) };
}

/**
 * Issue #1324: the states of an applied starter, `APPLIED_STARTER_STATES` (`starter-upgrade.mjs`, which this leaf does not
 * import), pinned to it by `agent-projection.test.mjs`.
 */
export const AGENT_STARTER_STATES = Object.freeze(["differs", "newer", "edited", "current", "unknown"]);

/**
 * Issue #1324: what an agent token reads of the starters pages: counts alone, each applied starter counted under its first
 * state's closed word. Never a name, a source, a path, a release, a digest or a file: which starters a deployment runs and what
 * they hold is a person's to read. Before, the general rules below kept scraps of each (names, flows, caps) and dropped the rest.
 */
export function agentStarters(v) {
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const applied = Array.isArray(v.applied) ? v.applied : [];
  const first = (a) => (Array.isArray(a?.copy?.states) ? a.copy.states[0] : null);
  return {
    agent: true,
    counts: {
      builtins: Array.isArray(v.builtins) ? v.builtins.length : 0,
      applied: applied.length,
      partial: applied.filter((a) => a?.state === "partial" || a?.state === "upgrading").length,
      ...Object.fromEntries(AGENT_STARTER_STATES.map((state) => [state, applied.filter((a) => first(a) === state).length])),
    },
  };
}

/**
 * Issue #1328: what a project's own views were drawn from (`readProjectViews`), each source as an agent reads it on its own page:
 * runs by the record rules below, the roadmap by `agentRoadmap`, spend as ids and amounts, each found by the filter an agent's copy of the view has (`shownKey`).
 * No title, and no always-on automation's page.
 */
export function agentViewReads(reads) {
  if (reads === null || typeof reads !== "object") return undefined;
  const state = (s) => (["read", "partial", "unread"].includes(s) ? s : "unread");
  const token = (v) => (typeof v === "string" && /^[A-Za-z0-9._:/@~+-]{1,300}$/.test(v) ? v : null);
  const figure = (r) => ({ ...Object.fromEntries(["runs", "paidUnpriced", "planRuns", "planListMicros", "planListUnknown"].map((k) => [k, count(r[k]) ?? 0])), paidMicros: count(r.paidMicros), paidFloor: r.paidFloor === true, paidEstimated: r.paidEstimated === true, ...(count(r.creditRuns) > 0 ? { creditRuns: r.creditRuns, creditMicros: count(r.creditMicros) } : {}), ...(count(r.agentRuns) > 0 ? { agentRuns: r.agentRuns } : {}) });
  const row = (r) => ({ at: r.at.map(([key, index]) => [token(key), count(index)]), ...figure(r) });
  return {
    ...(reads.names !== undefined && { names: viewNames(reads.names) }),
    ...(reads.lanes === true && { lanes: true }),
    ...(reads.runs && { runs: { records: agentReadProjection(reads.runs.records, "records") ?? [], state: state(reads.runs.state), cut: reads.runs.cut === true } }),
    ...(reads.roadmap !== undefined && { roadmap: agentRoadmap(reads.roadmap) ?? null }),
    ...(reads.outcomes && { outcomes: agentOutcomeRows(reads.outcomes) }),
    ...(Array.isArray(reads.spend) && { spend: reads.spend.map((s) => ({ key: s.shownKey ?? null, shownKey: s.shownKey ?? null, state: state(s.state), newer: count(s.newer) ?? 0, rows: s.rows.map(row), total: s.total ? figure(s.total) : null, unnamed: count(s.unnamed) ?? 0, met: viewNames(s.met) })) }),
  };
}

/**
 * Issue #1308: what became of a project's runs, rebuilt from ids, closed words and times; who merged is not among them (`outcomeRowsOf`). By
 * Outcomes' own rule (`outcomesView`) an agent reads no repository, task or pull request of it, and each row says so (`leftOut`).
 */
function agentOutcomeRows(value) {
  const id = (v) => (typeof v === "string" && ID.test(v) ? v : null);
  const of = (words, v) => (words.includes(v) ? v : "unknown");
  const at = (v) => (Number.isSafeInteger(v) ? v : null);
  return {
    state: ["read", "partial", "unread", "off", "not-started"].includes(value.state) ? value.state : "unread",
    cutFromMs: at(value.cutFromMs),
    rows: (Array.isArray(value.rows) ? value.rows : []).slice(0, 5000).map((r) => ({
      runId: id(r?.runId), leftOut: true, target: null, repository: null, pull: null, flow: id(r?.flow), trigger: id(r?.trigger), model: id(r?.model),
      change: of(OUTCOME_CHANGES, r?.change), delivery: of(OUTCOME_DELIVERIES, r?.delivery), after: r?.after === null ? null : of(OUTCOME_AFTERS, r?.after), firstPass: typeof r?.firstPass === "boolean" ? r.firstPass : null,
      endedAt: at(r?.endedAt), mergedAt: at(r?.mergedAt),
    })).filter((r) => r.runId !== null),
  };
}

/** Names by field, `{ field: [values] }`, as `loadProjectViews` found them among what the project has; a run's reason only where an agent reads it of the run too. */
const viewNames = (names) => Object.fromEntries(Object.entries(names !== null && typeof names === "object" && !Array.isArray(names) ? names : {}).filter(([field]) => /^[A-Za-z]{1,20}$/.test(field)).map(([field, list]) => [field, (Array.isArray(list) ? list : []).filter((v) => typeof v === "string" && v.length <= 200 && (field !== "reason" || agentReasonToken(v) === v))]));

/**
 * And the views themselves: ids, the spec without its author's words, who made each by kind and id, times, a commit and digests. Never
 * a title or a column's label, nor a person's or a committer's name; and a name a view filters by only where the project has it (`names`, the
 * load's own finding), since a filter is one more place its author writes in. A view or a proposal this release cannot read is still one: it stands with no spec.
 */
export function agentProjectViews(value, { pageNames = false } = {}) {
  // Issue #1329: a page's file has a name whoever drew it chose, as a kept file's is, so an agent reads whose page it is alone. A viewer,
  // whose copy this is too, is drawn that page and may open the file, so theirs keeps it.
  const withoutPageName = (view) => { if (pageNames || view.page === undefined) return view; const { name: _name, file: _file, ...page } = view.page; return { ...view, page }; };
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (value.unread === true) return { unread: true };
  const id = (v) => (typeof v === "string" && ID.test(v) ? v : null);
  const by = (b) => (PROJECT_VIEW_AUTHORS.includes(b?.kind) ? { kind: b.kind, name: ["job", "resident", "repository"].includes(b.kind) ? id(b.name) : null } : null);
  const spec = (s, repository) => { const got = s === null ? { ok: false } : judgeProjectView(s, { repository }); return got.ok ? withoutPageName(projectViewWithoutText(got.view, (field, v) => names[field]?.includes(v) === true)) : null; };
  const names = viewNames(value.names);
  const one = (v) => ({ id: id(v?.id), spec: spec(v?.spec ?? null, v?.by?.kind === "repository"), by: by(v?.by), at: time(v?.at), digest: id(v?.digest), ...(v?.adoptedBy ? { adoptedBy: by(v.adoptedBy) } : {}), ...(v?.commit ? { commit: id(v.commit), repository: id(v.repository) } : {}), ...(v?.key ? { key: id(v.key) } : {}), ...(/^[a-f0-9]{64}$/.test(v?.page ?? "") ? { page: v.page } : {}) });
  const more = (n) => count(n) ?? 0;
  const list = (l) => (Array.isArray(l) ? l.slice(0, 40).map(one).filter((v) => v.id !== null || v.key) : []);
  const f = value.files;
  return {
    views: list(value.views), moreViews: more(value.moreViews), moreProposals: more(value.moreProposals), names, covered: (Array.isArray(value.covered) ? value.covered : []).map(id).filter((v) => v !== null), default: id(value.default), missingDefault: id(value.missingDefault), proposals: value.proposals === null ? null : list(value.proposals),
    ...(value.wrong ? { wrong: value.wrong === "newer" ? "newer" : "corrupt" } : {}), repository: id(value.repository),
    files: f === null || typeof f !== "object" ? null : { state: word(new Set(["read", "over", "empty", "unread"]), f.state), commit: id(f.commit), at: time(f.at), committedAt: time(f.committedAt), author: null, why: id(f.why), lastTry: f.lastTry ? { at: time(f.lastTry.at), why: id(f.lastTry.why) } : null, refused: (Array.isArray(f.refused) ? f.refused : []).slice(0, 24).map((r) => ({ file: id(r?.file), why: id(r?.why) })), more: count(f.more) ?? 0, views: [] },
  };
}

/**
 * Issue #1359: the map's graph model (`buildGraphModel`) as an agent reads it. The rules below keep its nodes, edges and
 * counters, and dropped both fields of every warning (`flags`, `{ nodeId, flag, detail }`, under keys they do not know) and
 * the sentence of a triggers file that does not load: an agent's map then drew no warning, a skill that could not be read as
 * one that declares no steps, every skill as reached, and an invalid file as one with no rule. A warning keeps its node, by
 * the id rule every node's id is held to, and its flag, one of `GRAPH_FLAGS`; never its detail, which can name a folder or a
 * skill's text. An invalid file is one fixed word, never the loader's sentence, which can quote the file.
 */
export const AGENT_GRAPH_INVALID = "invalid";
function agentGraph(value, depth) {
  const { flags, meta, ...rest } = value;
  const out = agentReadProjection(rest, "graphBody", depth + 1) ?? {};
  const kept = meta !== null && typeof meta === "object" && !Array.isArray(meta) ? agentReadProjection(meta, "meta", depth + 1) ?? {} : {};
  if (typeof meta?.triggersInvalid === "string") kept.triggersInvalid = AGENT_GRAPH_INVALID;
  out.meta = kept;
  out.flags = (Array.isArray(flags) ? flags : []).slice(0, 5000).filter((f) => typeof f?.nodeId === "string" && ID.test(f.nodeId) && GRAPH_FLAGS.includes(f?.flag)).map((f) => ({ nodeId: f.nodeId, flag: f.flag }));
  return out;
}

export function agentReadProjection(value, key = "", depth = 0) {
  if (depth > 16 || value === undefined) return undefined;
  if (key === "graph" && value !== null && typeof value === "object" && !Array.isArray(value) && Array.isArray(value.nodes)) return agentGraph(value, depth);
  if (key === "starters") return agentStarters(value);
  if (ERROR_MAPS.has(key) && value !== null && typeof value === "object" && !Array.isArray(value)) {
    return Object.fromEntries(Object.entries(value).slice(0, 5000).filter(([name, code]) => ID.test(name) && typeof code === "string" && REPLY_CODE.test(code)));
  }
  // Issue #1746: how full each plan is and what ran on it is a person's, so the snapshot's logins go without it too.
  if (key === "subscriptionAuth" && Array.isArray(value?.connections)) { const { uses, agentUse, ...rest } = value; value = withoutPlanUse(rest); }
  // Issue #1683: a shared pool by its name, with the version its jobs meet; an entry or a job in line holds the name alone.
  if (key === "modelPool") return modelPoolShown(value) ?? undefined;
  if (key === "poolName") return isModelPoolName(value) ? value : undefined;
  if (key === "modelSelection" && isModelPoolName(namedPoolOf(value))) return { strategy: "random", pool: namedPoolOf(value) };
  if (key === "modelSelection") return recordedModelSelection(value);
  // Issue #1634: what keeps a run without a step going, or kept one: words of a closed list, which by the rules below came out as none.
  if (key === "noStep") return Number.isSafeInteger(value?.since) ? { since: value.since, by: activityKinds(value.by) } : undefined;
  if (key === "keptAliveBy") return activityKinds(value) ?? undefined;
  // Issue #1850: what a run, or the one call that was ended for it, waited on: closed words in pairs. Other facts have an `ended` of their own (a transcript's, a trial's), which are no such reading.
  if (key === "hung" || (key === "ended" && Array.isArray(value?.tools))) return recordedHung(value) ?? undefined;
  // Issue #1233: which candidate each model role took, ids and closed words rebuilt (`roleChoiceOf`), or nothing.
  if (key === "roleChoice") return roleChoiceOf(value) ?? undefined;
  // Issue #1847: the helpers a run went without: model names, closed words and a time.
  if (key === "helpersMissing") return recordedMissingHelpers(value) ?? undefined;
  // Issue #1605: a run's logins, or the ones a project, an automation or a resident chose: ids and closed words, or nothing.
  // Issue #1778: what holds work to them: true, or a group by its name.
  if (key === "onlyLogins") return onlyLoginsAskedOf({ [ONLY_LOGINS_ASKED]: value }) ?? undefined;
  if (key === "loginGroups") { try { return validateLoginGroups(value); } catch { return undefined; } }
  // Issue #1778: why it was that login and not another is a person's: it names logins this work never ran on, and when their plans are full.
  if (key === "how" && ["room", "hours", "order", "kept"].includes(value?.by)) return undefined;
  if (key === "passed" && Array.isArray(value) && value.some((one) => one !== null && typeof one === "object" && "why" in one)) return undefined;
  if (key === "logins") return Array.isArray(value) ? recordedLogins(value)?.map(({ how: _how, ...one }) => one) ?? undefined : loginsAskedOf({ [LOGINS_ASKED]: value }) ?? undefined;
  // Issue #1192: the pins, rebuilt from what the worker's reader held to its rules: each pin's id, kind, host, run or
  // resident, file name, kind of file and who pinned it by role. Never the person's name, and never a byte of the file.
  if (key === "pins") return agentPins(value);
  // Issue #1325: the one number of what waits for a person, with the mark of each run and project it counts, as closed words:
  // without them an agent's list of runs had an empty slot on every row, also where a person is being asked.
  if (key === "parkedCount" && value !== null && typeof value === "object" && !Array.isArray(value)) return agentParkedCount(value);
  // Issue #1573: a snapshot's counts and a page's words go by this name, and both come out as counts.
  if (key === "goalDecisions") return value !== null && typeof value === "object" && !Array.isArray(value) ? agentGoalDecisions(value) : undefined;
  if (key === "decisionTitles") return undefined;
  // Issue #1674: the goals as days, states, ids and references. A text goes by the name `goals` too, a roadmap's own words, which the rules below drop.
  if (key === "goals" && value !== null && typeof value === "object" && !Array.isArray(value) && (Array.isArray(value.goals) || "unreadable" in value)) return agentGoals(value);
  if (key === "goalNews" || key === "goalStory") return agentGoalStory(value);
  if (key === "goalDetail") return agentGoalDetail(value);
  if (key === "goalTitles" || key === "goalParts" || key === "listTitles") return undefined;
  // Issue #1645: Home's open plans, as counts: a plan's words and its date are a person's.
  // Issue #1309: a run page's work read, rebuilt field by field from closed words and numbers (`agentWork`), never by the
  // rules below, which would drop its closed words as strings they do not know and leave an agent's page saying less.
  if (key === "work") return agentWork(value);
  // Issue #1310: what a review found is a second agent's own words, an operator's alone: an agent reads the counts on `work`.
  if (key === "workFindings" || key === "boardFindings") return undefined;
  // Issue #1315: nor why it asked for a person to look, which is its own words too: an agent reads the reason's word alone.
  if (key === "mergeNotes") return undefined;
  // Issue #1568: what people settled on a task, or keep for a whole project, is their own words, read by its runs and reviews and by no
  // agent of a console.
  if (key === "settled" || key === "projectSettled") return undefined;
  // Issue #1706: nor who has a request by name: that is a person's, for the people who answer.
  if (key === "passed" && value !== null && typeof value === "object" && "rows" in value) return undefined;
  // Nor its finish line, Done means: a person's words, the issue's and what reviews found beside them.
  if (key === "finishLine" || key === "questionPauses" || key === "pausedAsks" || key === "pausedSandboxes") return undefined;
  // Issue #1310: an automation's own review (a trigger row's `review`), a skill's name and an amount, rebuilt; the same name on a
  // work record is the forge's review word, a string the rules below keep or drop.
  if (key === "review" && value !== null && typeof value === "object" && !Array.isArray(value) && "flow" in value) return typeof value.flow === "string" && /^[a-z0-9_-]{1,64}$/.test(value.flow) ? { flow: value.flow, ...(isModelPoolName(value.pool) && { pool: value.pool }), ...(typeof value.maxCostUsd === "string" && /^[0-9]{1,6}(\.[0-9]{1,6})?$/.test(value.maxCostUsd) && { maxCostUsd: value.maxCostUsd }) } : undefined;
  // Issue #1363: a project's goal: its day, never its name, which is a person's words. (A goal's plan on New task, which goes by this
  // key too, holds no such pair.)
  if (key === "goal" && value !== null && typeof value === "object" && !Array.isArray(value) && "name" in value && "date" in value) return dayNumberOf(value.date) === null ? undefined : { date: value.date };
  // Issue #1254: a Roadmap tab's read (`current`, `proposal`, `pins`, ...) and a project's roadmap settings (`mode`).
  if (key === "roadmap" && value !== null && typeof value === "object" && !Array.isArray(value)) return "mode" in value ? agentRoadmapSettings(value) : agentRoadmap(value);
  // Issue #1363: and each project's on the Projects list and the Timeline (`roadmaps.rows[].read`). By the rules below its lanes came out
  // null and its links empty, so an agent read that nothing is blocked.
  if (key === "read" && value !== null && typeof value === "object" && !Array.isArray(value) && "current" in value && "facts" in value) return agentRoadmap(value);
  // Issue #1363: the machines whose release keeps no list of the approvals asked there, as how many: with the list empty, an agent read
  // that nothing needs a person.
  if (key === "olderWorkers") return (Array.isArray(value) ? value : []).slice(0, 5000).map(() => null);
  // Issue #1416: a project's or an automation's egress lists, as counts: which hosts a person opened or shut is no agent's to read.
  if (key === "egress" && value !== null && typeof value === "object" && !Array.isArray(value)) return Object.fromEntries(["allow", "block"].map((list) => [list, Array.isArray(value[list]) ? value[list].length : Number.isSafeInteger(value[list]) ? value[list] : 0]));
  // Issue #1416: the Network page's read and a run's refused hosts, no part of which but its counts leaves for an agent.
  if (key === "network" && value?.counts) return { counts: agentReadProjection(value.counts, "refusedHosts", depth + 1) };
  if (key === "refusals" && Number.isSafeInteger(value?.count)) return { count: value.count };
  // And what the proxies refused, numbers alone whatever the block carries.
  if (key === "refusedHosts") return value?.read === "whole" ? { read: "whole", recorded: RECORDED_WORDS.includes(value.recorded) ? value.recorded : "unknown", ...Object.fromEntries(["requests", "hosts", "suggested"].map((field) => [field, Number.isSafeInteger(value[field]) ? value[field] : null])) } : { read: "unreadable" };
  // Issue #1320: what a run's agent could not do, this build's own closed words.
  if (key === "agentLacks") return recordedAgentLacks(value) ?? [];
  // Issue #1778: and the tools it was refused. Its name (`agent`) is one of ours too, where a record has it.
  if (key === "refusedTools") return recordedRefusedTools(value) ?? [];
  // Issue #1363: a project's health targets and its network, as its Settings read them, rebuilt (project-agent.mjs).
  if (key === "projectHealth") return agentProjectHealth(value);
  if (key === "projectNetwork") return agentProjectNetwork(value);
  // Issue #1240: three things go by this name. A council's record, which a parked row carries (`outcomes`), as its outcome's
  // words and the request's counts (in `/api/state`, whose rows name no council, its words alone); a project's council settings (`mode`), rebuilt field by field, so its notes reach no agent;
  // and the council a run was, its id alone.
  if (key === "council") {
    if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
    return "outcomes" in value ? ("id" in value ? agentCouncil(value) : councilStateOf(value) ?? undefined) : "mode" in value ? agentCouncilSettings(value) : /^[a-f0-9]{64}$/.test(value.id ?? "") ? { id: value.id } : undefined;
  }
  // Issue #1328: a project's own views and what they are drawn from.
  if (key === "projectViews") return agentProjectViews(value);
  if (key === "viewReads") return agentViewReads(value);
  // Issue #1363: what the Projects list and a project's Overview read beside the snapshot, each rebuilt by the function that made it, so an
  // agent's copy has the numbers, the ids and the closed words, and of what waits to be adopted into a project's knowledge how many.
  if (key === "projectsDelivered") return deliveredFacts(value);
  if (key === "projectSplit") return splitFacts(value);
  if (key === "healthByProject") return healthFacts(value);
  if (key === "mainChecks") return mainFacts(value);
  if (key === "workSets") return setFacts(value);
  // Issue #1316: of what a machine's row says it can do, the names of its health probes, which every reader has. The rest stays out, as before.
  if (key === "caps" && Array.isArray(value)) return value.filter((cap) => typeof cap === "string" && cap.startsWith("h:") && HEALTH_PROBE_RE.test(cap.slice(2)));
  if (key === "projectKnowledge") return knowledgeFacts(value);
  // Issue #1668: how many parts of a project are in each state, week by week and now: no name of one, no sentence, no picture.
  if (key === "partsNow") return partsNowCounts(value);
  if (key === "partWeeks") return progressCounts(value);
  // What pi proposed of them is a model's words for a person alone; an agent's page never loads it.
  if (key === "partsDraft") return null;
  // Issue #1674: and so is what it proposed of the goals.
  if (key === "goalsPi") return null;
  if (key === "councilTallies") return councilFacts(value);
  if (key === "projectStarts") return value === null || typeof value !== "object" ? null : { here: (Array.isArray(value.here) ? value.here : []).filter(Number.isSafeInteger), anywhere: (Array.isArray(value.anywhere) ? value.anywhere : []).filter(Number.isSafeInteger), roadmap: Number.isSafeInteger(value.roadmap) ? value.roadmap : null };
  // Issue #1242: what the council made of each request a roadmap waits with, in their order, each as an agent reads a council.
  if (key === "roadmapCouncils") return value?.unreachable === true ? { unreachable: true } : { rows: (Array.isArray(value?.rows) ? value.rows : []).slice(0, 200).map((record) => agentCouncil(record) ?? null) };
  // Issue #1309: two things go by this name too, told apart by `mode`. A trigger's follow-up settings, rebuilt whole from closed
  // words, a number and amounts: by the rules below its causes were dropped, and an agent read that it goes back for nothing.
  if (key === "followUp" && value !== null && typeof value === "object" && !Array.isArray(value) && ("mode" in value || value.invalid === true)) return agentFollowUpSettings(value);
  // Central lists (the Lists tab, the fleet's Timeline): ids, projects, limits and lanes by reference, never a list's
  // name or goals (`agentLists`, `agentListBoard`).
  if (key === "centralLists") return agentLists(value);
  if (key === "listBoard") return agentListBoard(value);
  // Issue #1136: the residents, rebuilt by name from ids, times, counts and closed words (`agentResidents`), never by the
  // rules below: a resident's purpose, entry, folder and exchange paths, egress hosts and credential names reach no agent.
  if (key === "residents") return value !== null && typeof value === "object" && !Array.isArray(value) ? agentResidents(value) : undefined;
  // Issue #1359: the dispatchers' pages, rebuilt from ids, numbers, amounts and closed words (`agentDispatchers`): by the rules below an
  // event's phase and rule were dropped as strings they do not know, while a purpose or an option's words must reach no agent.
  if (key === "dispatchers") return agentDispatchers(value);
  // And the workflows that stopped for a person, a snapshot's Needs you read: ids, numbers and closed words (`agentWorkflowsStopped`).
  if (key === "workflowsStopped") return agentWorkflowsStopped(value);
  // Issue #1580: the faults behind several stopped runs: ids, closed words, numbers and a machine's name (`agentFaults`), never what was said.
  if (key === "faults") return agentFaults(value);
  // Issue #1394: the named locks, rebuilt from names, row numbers, run ids, host names, times and counts (`agentLocks`):
  // a lock's name and a host's are the console's own words for them, as a trigger's id is.
  if (key === "locks") return agentLocks(value);
  // Issue #1073: why a page's snapshot read failed, so an agent's page words the cause as an operator's does: a closed
  // kind and the reply's code, one word or null. It was dropped whole, and an agent's page said every cause as silence.
  if (key === "snapshotFailure") return value !== null && typeof value === "object" && SNAPSHOT_FAILURES.has(value.kind) ? { kind: value.kind, code: replyCode(value.code) } : undefined;
  // Console APIs also project raw records, without passing through modelRunRecord first. Keep its count-only rule
  // here too, and preserve an already projected count without exposing a malformed map's reference values.
  if (key === "secretFiles") return Number.isSafeInteger(value) && value >= 0 && value <= 80 ? value : recordedSecretFiles(value)?.length;
  // Issue #998: where a run's main credential came from, as its closed word alone: never the declared variable's name,
  // as a model reads secret names as counts. `modelRunRecord` (dispatch_runs) keeps the same rule.
  // Issue #1311: what the run's container was handed, on the same terms: closed words, and how many names, never which.
  if (key === "credentials") return countedCredentials(value) ?? undefined;
  if (key === "forgeTokenEnd") return FORGE_TOKEN_ENDS.includes(value) ? value : undefined;
  if (key === "relay") return relayOfRecord(value) ?? undefined;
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
    // Issue #1456: a lifted limit, as its closed word. Without this an agent read a trigger with no turn limit as one that
    // sets none, and its lifted cap as an amount nobody could read.
    if ((key === "maxTurns" || key === "maxCostUsd") && isNoLimit(value)) return value;
    if (/Usd$/.test(key) || key === "cap") return /^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value) ? value : null;
    if (["model", "models", "fallbackModels", "auxiliaryModels", "optionalModels"].includes(key)) return /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/.test(value) ? value : null;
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
    // Issue #1359: an automation's name is what every page calls it and no private word (docs/triggers.md says who reads it),
    // so an agent's copy keeps it whole. Held to the loader's rule; by the id rule below, one with a space came out null.
    if (field === "name" && ["trigger", "triggers"].includes(key)) {
      if (automationNameProblem(v) === null) out.name = v.trim();
      continue;
    }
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
    if (field === "question" && isTodo(v)) { out.question = agentTodo(v); continue; }
    // A run page's own read of it holds the view one deeper.
    if (field === "question" && isTodo(v?.question)) { out.question = { question: agentTodo(v.question) }; continue; }
    // Issue #1359: whether a rule runs a command, a yes alone and never its words: without it an agent's copy of a command rule
    // read as one that runs the deployment's flow, which is false.
    if (field === "command" && typeof v === "string" && v !== "") { out.hasCommand = true; continue; }
    if (PRIVATE.has(field)) continue;
    if (field === "invalid" && Array.isArray(v)) { out.invalid = v.filter((name) => ["maxCostUsd", "dailyCostUsd", "weeklyCostUsd", "monthlyCostUsd"].includes(name)); continue; }
    // A yes or no about a read, in place of what it said. `unreadable` holds an OS code or a sentence about a record, and with it dropped a file that
    // could not be read arrived as an empty object, which a page read as a file with nothing wrong and nothing in it.
    // `costsUnreachable` (the Insights payload's costs) and `readInPart` (a registry read in part, in the reader's
    // words) joined the list with issue #1036: each was dropped whole, the fact with the words.
    if (["invalid", "unreachable", "unreadable", "refusal", "refused", "countersUnreachable", "recordsUnreachable", "costsUnreachable", "readInPart", "scopedInvalid"].includes(field) && typeof v === "string") { out[field] = true; continue; }
    const projected = agentReadProjection(v, field, depth + 1);
    // Issue #1716: why the budget split was not read, a yes or a closed word of it. Without them a copy of a split nobody could read is one
    // that holds none, and a page said that nothing is given out.
    if (field === "allocation" && projected && typeof v === "object") {
      if (typeof v.problem === "string" && v.problem !== "") projected.problem = true;
      if (["absent", "unreadable", "refused"].includes(v.envelopeCase)) projected.envelopeCase = v.envelopeCase;
      if (["newer", "unreadable"].includes(v.stateProblem)) projected.stateProblem = v.stateProblem;
    }
    if (projected !== undefined) out[field] = projected;
    // Issue #1363: a reason that is none of the catalog's (a newer worker's token, an older one's free text) stays held back, and its copy
    // says that there is one: with null alone a page told an agent that the record names no reason, which is false.
    if (field === "reason" && projected === null && typeof v === "string" && v !== "") out.reasonHeld = true;
    // Issue #1717: which providers a machine has a key for, and whose GitHub login it uses, stay held back too. The copy says that they are:
    // with an empty list alone a page told an agent that no machine has a model key, and that a new worker is too old to say.
    if (field === "modelRelay" && projected !== null && typeof projected === "object") projected.keysHeld = true;
    if (field === "githubLogin" && (projected ?? null) === null && typeof v === "string") out.githubLoginHeld = true;
  }
  // An automation's forge and its secrets are left out as well. Every automation says so, with secrets or without, so the mark itself tells nothing.
  if (["trigger", "triggers"].includes(key) && typeof value.type === "string") out.credentialsHeld = true;
  return out;
}
