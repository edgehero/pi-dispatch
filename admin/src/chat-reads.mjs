/**
 * The fleet chat's reads of the console's sections (issue #1292, part 2, `REQ-FLEET-CHAT`, `INT-CONSOLE-CHAT-API`): Needs you,
 * Projects, every roadmap and central list, Automation, Spend, Fleet, and the page a message is about. Pi-free, every
 * collaborator a seam (`d`, the chat service's deps), so the tests drive the console's own page reads with fakes.
 *
 * WHAT EACH READS. The page the section's own screen reads (`loadPageData`, handed the asking person's role), so the chat
 * reads what that page reads for that role, never a read of its own beside it. From it each read picks its facts BY NAME
 * (ids, counts, closed words, times and amounts, each held to its shape), never a source object by spread, and the facts
 * whose page has a model-facing copy go through it (`hostsForAgent`, `heldForAgent`, `projectViewForAgent`,
 * `agentRoadmap`, `agentLists`, `agentReadProjection`). So:
 *   - an agent's session reads the agent's copy of each page (its load is the agent projection), and nothing more;
 *   - a viewer reads those facts and the names a person's page shows (a project's or a list's name);
 *   - an operator reads those, and the text only an operator's page shows: a resident's question's words, a choice's
 *     label and effect, and what a request says it blocks (#1238), each under a private field, so the answer is marked
 *     as text from outside (`holdsOutsideText`) and the conversation's writes wait for the person's confirm from then on.
 * The page in view is the page itself: `renderPage` for the role, its `<main>` as plain text, marked as outside text
 * (any page may quote a run, a question or a file).
 *
 * WHAT NO READ HOLDS. No key and no secret: every string of every answer goes through the worker's token redactor
 * (`makeRedactor`, the shapes the live transcript loses) and the page text cleaner, and no read picks an environment, a
 * secret's reference, a resolver path, a header or a body. A project's goals and a list's goals stay out, as the one
 * project's roadmap read keeps them out.
 *
 * HOW BIG. Every answer is held to `CHAT_READ_MAX_BYTES` (`fitAnswer`): its longest lists are cut first, then its longest
 * text, and the answer says it was cut and how to narrow it. The page text is cut at `CHAT_PAGE_TEXT_MAX` characters.
 */
import { answerFirstText } from "@edgehero/pi-dispatch/approval-first";
import { parkedVerdictOf } from "@edgehero/pi-dispatch/chat-mode";
import { questionSetOf } from "@edgehero/pi-dispatch/question-set";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { makeRedactor } from "@edgehero/pi-dispatch/redact-secrets";
import { REQUEST_DEFAULT_PRIORITY, REQUEST_PRIORITIES } from "@edgehero/pi-dispatch/request-contract";
import { agentCouncilSettings, agentGoalDecisions, agentListBoard, agentLists, agentReadProjection, agentRoadmap, agentRoadmapSettings, agentStarters } from "./agent-read.mjs";
import { scrubDeep } from "./chat-scrub.mjs";
import { goalsOfProject } from "./console/goal-part.mjs";
import { holdIdOf, needGroupOf, needsYouOrder, requestPriority } from "./console/needs-you.mjs";
import { agentFaults, faultWaits, faultsUnread, openFaultsOf } from "./faults-view.mjs";
import { waitingMarksFloor } from "./waiting-marks.mjs";
import { needsCountOf, needsOf } from "./console/panels/overview.mjs";
import { councilHas, councilStateOf } from "./council-view.mjs";
import { PAGE_DEADLINE_MS, PAGE_VIEW_GRACE_MS, pageDeadline } from "./console/page-deadline.mjs";
import { refOfTarget } from "./console/roadmap-status.mjs";
import { sourceSummaries } from "./console/watch.mjs";
import { mergeGateKeyOf } from "./merge-gate-view.mjs";
import { projectViewForAgent, sharedProjectReads } from "./project-view.mjs";
import { APPLIES_NOTICE } from "./applies-view.mjs";
import { creditsNow } from "./spend-view.mjs";
import { heldForAgent, hostsForAgent } from "./tool-reads.mjs";
import { hrefOf, projectViewsAddressOf, timelineAddressOf } from "./console/addresses.mjs";
import { isProtectedChange } from "./protected-change-view.mjs";
import { waitingSinceOf } from "./work-view.mjs";
import { agentWorkflowsStopped } from "./dispatchers-view.mjs";

/**
 * The most bytes one read's answer takes, as JSON: the runner's `CHAT_MESSAGE_MAX_BYTES`, under its record bound
 * (`CHAT_RECORD_MAX_BYTES` less the record's own fields), past which the person's tool row shows the answer as cut, and
 * far under the worker's console client bound (`RESPONSE_MAX_BYTES`, 1 MiB), past which the call fails whole. A test
 * holds it under both.
 */
export const CHAT_READ_MAX_BYTES = 192 * 1024;
/** The most characters of a page's text the page-in-view read hands over. */
export const CHAT_PAGE_TEXT_MAX = 48 * 1024;
/** The most projects a Projects read asks each one's spend for (their run history is read once for all of them). */
export const CHAT_PROJECTS_MAX = 32;
/**
 * The longest one tool call of a section read takes, from its start: the fleet chat's worker asks the console with its
 * client's request bound (`REQUEST_TIMEOUT_MS`, 15 s, the worker's console client), not the runner's 90 s, so a read
 * that took longer would fail whole in the worker. Every read of the call is held to it (its Valkey reads by `within`,
 * the rest by `settle`), and what it did not read by then is said, `{ unread: "deadline" }`, never waited for. A test
 * holds it under the client's bound.
 */
export const CHAT_READ_DEADLINE_MS = 10_000;
/** What a part of an answer the call's deadline cut says. */
export const CHAT_DEADLINE_UNREAD = "deadline";
/** The most rows of the audit log the Fleet read lists, newest first. */
export const CHAT_AUDIT_ROWS = 20;
/** The sections `dispatch_automation` reads, in its order. */
export const CHAT_AUTOMATION_SECTIONS = Object.freeze(["triggers", "merge", "watch", "dispatchers", "held", "starters"]);
/** The roles a chat read is made for; any other session reads as a viewer, the narrower. */
export const CHAT_READ_ROLES = Object.freeze(["operator", "viewer", "agent"]);
/** What a cut answer says. */
export const CHAT_READ_CUT = "This answer was longer than a tool's answer may be, so its longest lists or texts were cut: narrow it with its filter, or read one item's page.";
/** What an operator-only part says to anyone else. */
export const CHAT_OPERATORS_ONLY = "an operator's page: this person's role does not show it";

export const chatRoleOf = (role) => (CHAT_READ_ROLES.includes(role) ? role : "viewer");
const person = (who) => who?.role === "operator" || who?.role === "viewer";
const operator = (who) => who?.role === "operator";

// ── shapes ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const redactText = makeRedactor({});
const ID_RE = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const FORGES = new Set(["github", "gitlab", "forgejo", "azure", "local"]);
const id = (x) => (typeof x === "string" && ID_RE.test(x) ? x : null);
const project = (x) => (typeof x === "string" && PROJECT_RE.test(x) ? x : null);
const count = (x) => (Number.isSafeInteger(x) && x >= 0 ? x : null);
/** How many tasks wait for a fault: `waits`, null where that is not known, and `waitsAtLeast` where some waiting jobs were not read. */
function waitsFor(fault, waiting) {
  const rows = Array.isArray(waiting?.rows) ? waiting.rows : null, known = faultWaits(fault, rows).count;
  if (rows !== null && !waitingMarksFloor(waiting)) return { waits: known };
  return known > 0 ? { waits: known, waitsAtLeast: true } : { waits: null };
}
const ms = (x) => (Number.isFinite(x) && x >= 0 ? Math.round(x) : null);
const word = (list, x) => (list.includes(x) ? x : null);
// Redacted before it is cut: a token across the cut would lose the tail the redactor knows it by (`ghp_` and 36 more).
const line = (x, max = 200) => (typeof x === "string" && x.trim() !== "" ? redactText(x.trim()).slice(0, max) : null);
const list = (x) => (Array.isArray(x) ? x : []);

/** The repository a forge row's target is on, `github:owner/repo`, or null. */
function repositoryOf(kind, target) {
  if (!FORGES.has(kind) || kind === "local" || typeof target !== "string") return null;
  const m = /^(.+?)[#!][1-9][0-9]{0,9}$/.exec(target);
  return m ? id(`${kind}:${m[1]}`) : null;
}

/** Every string of `value` through the worker's token redactor, at any depth (32 levels; deeper is null). */
export function redactDeep(value, depth = 0) {
  if (depth > 32) return null;
  if (typeof value === "string") return redactText(value);
  if (Array.isArray(value)) return value.map((v) => redactDeep(v, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, redactDeep(v, depth + 1)]));
  return value;
}

const sizeOf = (value) => Buffer.byteLength(JSON.stringify(value) ?? "", "utf8");

/** `value` with every list longer than `cap` cut to `cap` items. */
function capLists(value, cap, depth = 0) {
  if (depth > 32) return null;
  if (Array.isArray(value)) return value.slice(0, cap).map((v) => capLists(v, cap, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, capLists(v, cap, depth + 1)]));
  return value;
}

/** `value` with every string longer than `cap` characters cut to `cap`. */
function capTexts(value, cap, depth = 0) {
  if (depth > 32) return null;
  if (typeof value === "string") return value.length > cap ? value.slice(0, cap) : value;
  if (Array.isArray(value)) return value.map((v) => capTexts(v, cap, depth + 1));
  if (value !== null && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, capTexts(v, cap, depth + 1)]));
  return value;
}

/** The largest `pick` of any value in `value`. A loop, never `Math.max(...list)`, which throws past some 100,000 items. */
function longest(value, pick, depth = 0) {
  if (depth > 32) return 0;
  let most = pick(value);
  const inner = Array.isArray(value) ? value : value !== null && typeof value === "object" ? Object.values(value) : [];
  for (const v of inner) {
    const n = longest(v, pick, depth + 1);
    if (n > most) most = n;
  }
  return most;
}

/**
 * An answer held to `max` bytes: as it is when it fits; else its lists cut, the longest first, halving until it fits
 * (each at least one item), then its texts the same way, with `cut: true` and `CHAT_READ_CUT` beside it; and where even
 * that does not fit, only those two. Never a refusal: a model that asked gets what fits and words to narrow it.
 */
export function fitAnswer(value, max = CHAT_READ_MAX_BYTES) {
  if (sizeOf(value) <= max) return value;
  let out = value;
  for (let cap = Math.ceil(longest(out, (v) => (Array.isArray(v) ? v.length : 0)) / 2); cap >= 1; cap = cap === 1 ? 0 : Math.ceil(cap / 2)) {
    out = capLists(out, cap);
    if (sizeOf({ ...out, cut: true, cutNote: CHAT_READ_CUT }) <= max) return { ...out, cut: true, cutNote: CHAT_READ_CUT };
  }
  for (let cap = Math.ceil(longest(out, (v) => (typeof v === "string" ? v.length : 0)) / 2); cap >= 16; cap = Math.ceil(cap / 2)) {
    out = capTexts(out, cap);
    if (sizeOf({ ...out, cut: true, cutNote: CHAT_READ_CUT }) <= max) return { ...out, cut: true, cutNote: CHAT_READ_CUT };
  }
  return { cut: true, cutNote: CHAT_READ_CUT };
}

/** What every new read's answer goes through last: the redactor, the page text cleaner, the size bound. */
export function finishAnswer(value, max = CHAT_READ_MAX_BYTES) {
  return fitAnswer(scrubDeep(redactDeep(value)), max);
}

/** The person a read is made for, as `loadPageData` takes it: their role, and whether the console takes changes. */
// Issue #1266: `chat`, a load made for the fleet chat, never a person's own page: a resident's messages are read as counts
// and states then (`loadPageData`'s thread read), so no person's message reaches a model.
const whoOf = (who, d) => ({ role: chatRoleOf(who?.role), readOnly: Boolean(d.readOnly?.()), chat: true, ...(typeof who?.person === "string" ? { person: who.person } : {}) });

/** The deadline of one tool call (`pageDeadline`'s shape on the monotonic clock, no grace), `ms` from now. */
export function readDeadline(ms = CHAT_READ_DEADLINE_MS, { clock, timers } = {}) {
  return pageDeadline(ms, { graceMs: 0, ...(clock ? { clock } : {}), ...(timers ? { timers } : {}) });
}
/** The call's deadline, handed in `who` by the chat service; a read called alone makes its own. */
const deadlineOf = (who) => who?.deadline ?? readDeadline();
/** `read()`'s answer under the call's deadline: `{ unread: "deadline" }` once it passed, `{ unread: "error" }` if it threw. */
const settled = (dl, read) => dl.settle(() => Promise.resolve().then(read).catch(() => ({ unread: "error" })), () => ({ unread: CHAT_DEADLINE_UNREAD }));
/** Whether a settled read was not read (the deadline, or a throw). */
const unreadOf = (v) => (v !== null && typeof v === "object" && typeof v.unread === "string" && Object.keys(v).length === 1 ? v.unread : null);

/**
 * One page's own read for the person, under the call's deadline: the page's data, `{ unread }` where the deadline passed
 * first or the load threw, or null where this console wires no page reads. The page's own deadline is set to end inside
 * the call's (with its view's grace), so a page read near the end says which of its reads it could not make.
 */
async function pageData(d, name, query, who) {
  if (typeof d.pages?.loadPageData !== "function") return null;
  const dl = deadlineOf(who);
  const ms = Math.max(1, Math.min(PAGE_DEADLINE_MS, dl.within(Infinity) - PAGE_VIEW_GRACE_MS - 250));
  return settled(dl, async () => withoutMachineWords(await d.pages.loadPageData(name, query ?? {}, { ...(d.pageDeps ?? {}), deadline: { ms } }, whoOf(who, d))));
}

/**
 * A page's data without what a person wrote about each machine (issue #1321): only people read that, and what the chat reads
 * goes to a model, though it reads the page as its person's role shows it. A copy, since the snapshot is shared with the pages.
 */
function withoutMachineWords(data) {
  if (data?.snapshot?.hostDescriptions === undefined) return data;
  const { hostDescriptions: _, ...snapshot } = data.snapshot;
  return { ...data, snapshot };
}

const noPages = { unavailable: "this console hands the Assistant no page reads" };

// ── Needs you ─────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A request's block's reference as a roadmap names items (`github:owner/repo#12`), on the parked row's repository. */
export function blockRefOf(ref, kind, repository) {
  if (typeof ref !== "string" || !FORGES.has(kind) || kind === "local") return null;
  const repo = typeof repository === "string" && repository.startsWith(`${kind}:`) ? repository.slice(kind.length + 1) : null;
  const short = /^((?:[A-Za-z0-9._-]+\/)+[A-Za-z0-9._-]+)?([#!])([1-9][0-9]{0,9})$/.exec(ref);
  if (short) {
    const path = short[1] ?? repo;
    return path ? refOfTarget(kind, `${path}${short[2]}${short[3]}`) : null;
  }
  let url;
  try {
    url = new URL(ref);
  } catch {
    return null;
  }
  const github = /^\/([^/]+\/[^/]+)\/(?:issues|pulls?)\/([1-9][0-9]{0,9})(?:\/.*)?$/.exec(url.pathname);
  if ((kind === "github" || kind === "forgejo") && github) return refOfTarget(kind, `${github[1]}#${github[2]}`);
  const gitlab = /^\/(.+?)\/-\/(issues|work_items|merge_requests)\/([1-9][0-9]{0,9})(?:\/.*)?$/.exec(url.pathname);
  if (kind === "gitlab" && gitlab) return refOfTarget(kind, `${gitlab[1]}${gitlab[2] === "merge_requests" ? "!" : "#"}${gitlab[3]}`);
  return null;
}

/**
 * The roadmap items each reference holds up, from every roadmap's lanes (Now, Next and Later), the forge's blocking links
 * its last read holds, and the flow's `dependsOn`: `Map<ref, [{ project, ref, lane, how }]>`, `how` one of `itself` (the
 * item is on the roadmap), `blocked` (the forge says the item is blocked by it) and `depends` (the flow says the item
 * depends on it).
 */
export function holdsUpOf(roadmaps) {
  const out = new Map();
  const add = (key, row) => {
    if (!out.has(key)) out.set(key, []);
    const rows = out.get(key);
    if (!rows.some((r) => r.project === row.project && r.ref === row.ref)) rows.push(row);
  };
  for (const { project: p, roadmap } of roadmaps) {
    const lanes = roadmap?.current?.roadmap?.lanes ?? null;
    if (!lanes) continue;
    const laneOf = new Map();
    for (const lane of ["now", "next", "later"]) for (const ref of list(lanes[lane])) if (!laneOf.has(ref)) laneOf.set(ref, lane);
    for (const [ref, lane] of laneOf) add(ref, { project: p, ref, lane, how: "itself" });
    for (const item of list(roadmap?.facts?.items)) {
      if (!laneOf.has(item.ref)) continue;
      for (const blocker of list(item.blockedBy)) add(blocker, { project: p, ref: item.ref, lane: laneOf.get(item.ref), how: "blocked" });
    }
    for (const [ref, after] of Object.entries(roadmap?.current?.roadmap?.dependsOn ?? {})) {
      if (!laneOf.has(ref)) continue;
      for (const blocker of list(after)) add(blocker, { project: p, ref, lane: laneOf.get(ref), how: "depends" });
    }
  }
  return out;
}

/**
 * The roadmaps of the projects with one on, by reference (`agentRoadmap`): `{ rows: [{ project, roadmap }] }`, or
 * `{ unread }` (the deadline, or a read that failed).
 */
async function roadmapsOf(d, snapshot, dl) {
  const ids = list(snapshot?.projects?.projects).filter((p) => p?.roadmap && p.roadmap.mode !== "off" && project(p.id)).map((p) => p.id);
  if (ids.length === 0) return { rows: [] };
  if (typeof d.fleet?.roadmap?.readAll !== "function") return { unread: "unread" };
  const got = await settled(dl, () => d.fleet.roadmap.readAll(ids));
  if (unreadOf(got)) return { unread: unreadOf(got) };
  if (!Array.isArray(got?.rows)) return { unread: "unread" };
  return { rows: got.rows.map((row) => ({ project: row.project, roadmap: agentRoadmap(row.read) ?? null })), more: count(got.more) ?? 0 };
}

/**
 * `dispatch_parked`: every open question and approval in Needs you's order (`needsYouOrder`: what holds up the most goals, then
 * blocking, then high, then the longest waiting), then the ones a run is answering now, which that list only names; each with its project,
 * repository and item, its run (or the resident that asks), how long it has waited, its priority (the run record's,
 * normal when the request named none), how many items it says it blocks, the roadmap items it holds up, whether a run is
 * answering it now and its page; and the roadmaps that wait for a person. An operator also reads what it blocks (each
 * reference with the agent's words), a resident's question's words and a choice question's choices, as the operator's
 * own pages draw them: text from outside.
 */
export async function parkedForChat(_input, d, who) {
  const dl = deadlineOf(who);
  const data = await pageData(d, "parked", {}, who);
  if (data === null) return noPages;
  if (unreadOf(data)) return { read: false, unread: unreadOf(data), page: "/parked" };
  const s = data.snapshot ?? null;
  if (s === null) return { read: false, unread: data.snapshotFailure?.kind ?? "unread", page: "/parked" };
  if (typeof s.parkedUnreachable === "string" && s.parkedUnreachable !== "") return { read: false, unread: "the parked runs could not be read", page: "/parked" };
  const open = list(s.parked).filter((p) => p && p.answered !== true);
  // Issue #1461: the longest waiting by when a question opened (`waitingSinceOf`), as Needs you orders it; `parkedAt` below stays
  // when its run parked or last asked it, and `waitedMs` runs from when it opened.
  const inOrder = (answering) => needsYouOrder(open.filter((p) => (typeof p.answering === "string") === answering).map((p) => ({ p, prio: requestPriority(p, data.now ?? null), at: waitingSinceOf(p), hold: [holdIdOf(p)] })), s.goalsHeld).map(({ p }) => p);
  const rows = [...inOrder(false), ...inOrder(true)];
  // The roadmaps, and an operator's own reads (what each request says it blocks, the item a resident's question names),
  // made together under the call's deadline: none needs another's answer.
  const questions = rows.filter((p) => p.reason !== "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.question?.id ?? "")).map((p) => p.question.id);
  const approvals = rows.filter((p) => p.reason === "awaiting-approval" && /^[a-f0-9]{64}$/.test(p.approval?.requestId ?? "")).map((p) => p.approval.requestId);
  const residentIds = rows.filter((p) => typeof p.resident === "string" && p.question?.state === "open").map((p) => p.question.id);
  const [roadmaps, blocksRead, itemsRead] = await Promise.all([
    roadmapsOf(d, s, dl),
    operator(who) && typeof d.fleet?.requestBlocks === "function" && questions.length + approvals.length > 0 ? settled(dl, () => d.fleet.requestBlocks({ questions, approvals })) : null,
    operator(who) && residentIds.length > 0 && typeof d.fleet?.residentQuestionItems === "function" ? settled(dl, () => d.fleet.residentQuestionItems(residentIds)) : null,
  ]);
  const holding = roadmaps.unread ? null : holdsUpOf(roadmaps.rows);
  const blocks = blocksRead === null ? null : unreadOf(blocksRead) || blocksRead.unreachable ? { unreachable: true, unread: unreadOf(blocksRead) ?? "unread" } : blocksRead;
  const residentItems = itemsRead === null || unreadOf(itemsRead) ? null : itemsRead;
  const items = rows.map((p) => {
    const resident = typeof p.resident === "string" ? id(p.resident) : null;
    const kind = resident !== null ? "resident" : p.reason === "awaiting-approval" ? "approval" : "question";
    const forge = FORGES.has(p.kind) ? p.kind : null;
    const repository = repositoryOf(p.kind, p.target);
    const named = resident !== null && residentItems?.items && typeof residentItems.items[p.question?.id] === "string" ? residentItems.items[p.question.id] : null;
    const ref = resident !== null ? (named !== null ? id(named) : null) : refOfTarget(p.kind, p.target);
    const q = p.question ?? null;
    const requestId = p.approval?.requestId ?? null;
    const said = blocks?.blocks ? (kind === "approval" ? blocks.blocks[requestId] : blocks.blocks[q?.id]) ?? [] : [];
    const blocking = said.map((b) => ({ ref: line(b.ref, 300), kind: id(b.kind), roadmapRef: blockRefOf(b.ref, p.kind, repository), text: line(b.why, 300) }));
    const holdsUp = holding === null ? null : [
      ...(ref !== null ? holding.get(ref) ?? [] : []),
      ...blocking.flatMap((b) => (b.roadmapRef ? (holding.get(b.roadmapRef) ?? []).filter((r) => r.how === "itself").map((r) => ({ ...r, how: "named" })) : [])),
    ].filter((r, i, all) => all.findIndex((o) => o.project === r.project && o.ref === r.ref) === i);
    const run = resident === null ? id(p.jobId) : null;
    return {
      kind,
      // Issue #1573: which of the three it is to a person: decide, do, or approve a change (`needGroupOf`, the pages' own rule).
      needs: needGroupOf({ kind: resident !== null ? "resident-question" : kind, request: p }),
      run,
      resident,
      // Issue #1292: the question record's id, which `dispatch_answer` names a resident's question by.
      ...(/^[a-f0-9]{64}$/.test(q?.id ?? "") ? { questionId: q.id } : {}),
      project: project(p.project),
      forge,
      repository,
      item: resident === null ? id(p.target) : named !== null ? id(named) : null,
      ref,
      parkedAt: ms(p.parkedAt),
      waitedMs: ms(p.ageMs),
      priority: word(REQUEST_PRIORITIES, requestPriority(p, data.now ?? null)) ?? REQUEST_DEFAULT_PRIORITY,
      blocks: count(p.request?.blocks) ?? 0,
      // `ask`, never `question`: a field of that name is text from outside to the chat's marks (`holdsOutsideText`).
      ...(q ? { ask: { state: id(q.state), mode: id(q.mode), options: id(q.options), cue: id(q.cue), times: count(q.askCount), expiresAt: ms(q.expiresAt) } } : {}),
      // Issue #1470: where a To do stands, counts, days and one closed word. While it is held it asks nobody.
      ...(q?.todo ? { todo: { steps: count(q.todo.steps) ?? 0, ticked: count(q.todo.ticked) ?? 0, neededBy: id(q.todo.neededBy ?? null), hold: q.todo.hold ? { kind: id(q.todo.hold.kind), until: ms(q.todo.hold.until) } : null } } : {}),
      ...(kind === "approval" ? { approval: { action: id(p.approval?.action) } } : {}),
      // Issue #1240: its project's council: where it stands, what it came to, and whether it has the request now, so that it is
      // not a person's yet. Closed words alone: no vote, no choice and no reason.
      ...(councilStateOf(p.council ?? null) !== null ? { council: { ...councilStateOf(p.council), hasIt: councilHas(p.council, data.now ?? null) } } : {}),
      answering: typeof p.answering === "string" ? id(p.answering) : null,
      holdsUp,
      page: resident !== null ? `/automation/residents/${encodeURIComponent(resident)}` : run !== null ? `/run?id=${encodeURIComponent(run)}` : "/parked",
      ...(operator(who) ? operatorParked(p, kind, blocking, blocks, data) : {}),
    };
  });
  // The roadmaps that wait are the snapshot's (issue #1357), as the page's rows are: counts and a time, for every role.
  const waiting = s.roadmapsWaiting;
  // Issue #1573: the one number, in its three, as the badge and Needs you say it; and apart from it the decisions the goals wait for,
  // how many and since when. What they ask is a stranger's text, and a person's alone to answer: neither reaches a model.
  const counted = needsCountOf(needsOf(s, { now: data.now ?? null }));
  return {
    read: true,
    needsYou: counted === null ? null : { count: counted.count, atLeast: counted.atLeast, ...counted.kinds },
    goalDecisions: s.goalDecisions === undefined ? { rows: [] } : agentGoalDecisions(s.goalDecisions),
    order: "as Needs you lists them: blocking first, then high, then the longest waiting; the ones a run is answering now last",
    total: items.length,
    more: count(s.parkedQuestionsMore) ?? 0,
    ...(s.councilsUnreachable ? { councilsUnread: true } : {}),
    items,
    // Issue #1359 (#1462): the workflows that stopped for a person, ids and numbers (`agentWorkflowsStopped`), for every role:
    // Resume and Cancel are a person's on the page, so the chat may only say they wait.
    workflows: agentWorkflowsStopped(s.workflowsStopped)?.rows ?? [],
    ...(s.workflowsStopped?.unreadable ? { workflowsUnread: true } : {}),
    // Issue #1580: the faults that hold jobs, for every role alike: what kind, since when and how many wait. Its buttons are a person's.
    faults: openFaultsOf({ faults: agentFaults(s.faults) }).map((fault) => ({ id: fault.id, cause: fault.cause, since: fault.since, ...waitsFor(fault, s.waiting), nextTryAt: fault.nextTryAt, page: `/parked/fault?id=${fault.id}` })),
    ...(faultsUnread(s) ? { faultsUnread: true } : {}),
    roadmaps: waiting === undefined ? [] : Array.isArray(waiting?.rows) ? waiting.rows.map((r) => ({ project: project(r.project), requests: count(r.requests) ?? 0, proposal: r.proposal === true, goals: r.goals === true, ...(count(r.flagged) > 0 ? { flagged: count(r.flagged) } : {}), page: `/projects/${encodeURIComponent(r.project)}/roadmap` })) : null,
    ...(roadmaps.unread ? { holdsUpUnread: roadmaps.unread } : {}),
    page: "/parked",
  };
}

/**
 * Issue #1292 (the owner's decision, 2026-12-07): the open question or approval an answer card names, read as the
 * operator's own Needs you page reads it (its load for the turn's person, never a read of its own): `{ target }`, or
 * `{ refusal }` in words the fleet chat can say. `jobId` names a parked run, `questionId` a question record (a resident's,
 * a fresh one's, or a parked run's own). The target says which action answers it (`parked-answer` for a parked run in a
 * saved conversation, `question-answer` for a record answered on itself) with the fields that name it, what it takes
 * (`takes`: `decision` for approve or decline, `choice`, `text`, `todo` for what became of a To do, issue #1470, or `set` with its questions), and the
 * choices it offers now, keys and labels as the page draws its buttons. Only an operator's turn drafts one: a viewer's page draws no answer form, and reads no choice.
 */
export async function answerTargetForChat(input, d, who) {
  if (!operator(who)) return { refusal: "only an operator answers a parked question or decides an approval, and the person in this conversation is not one" };
  const jobId = typeof input?.jobId === "string" && input.jobId !== "" ? input.jobId : null;
  const questionId = typeof input?.questionId === "string" && input.questionId !== "" ? input.questionId : null;
  if ((jobId === null) === (questionId === null)) return { refusal: "name the parked item by jobId (a parked run, as dispatch_parked's run) or by questionId (as dispatch_parked's questionId), not both" };
  if (questionId !== null && !/^[a-f0-9]{64}$/.test(questionId)) return { refusal: "questionId is a question record's id, 64 hex characters, as dispatch_parked names it" };
  const data = await pageData(d, "parked", {}, who);
  if (data === null) return { refusal: noPages.unavailable };
  if (unreadOf(data)) return { refusal: "Needs you could not be read just now, so no answer was drafted; try again" };
  const s = data.snapshot ?? null;
  if (s === null || (typeof s.parkedUnreachable === "string" && s.parkedUnreachable !== "")) return { refusal: "the parked runs could not be read just now, so no answer was drafted; try again" };
  const rows = list(s.parked).filter((p) => p && p.answered !== true);
  const row = rows.find((p) => (jobId !== null ? typeof p.resident !== "string" && p.jobId === jobId : p.question?.id === questionId)) ?? null;
  if (row === null) return { refusal: `no open question or approval in Needs you has that ${jobId !== null ? "run" : "question"}: read dispatch_parked again` };
  const q = row.question ?? null;
  const resident = typeof row.resident === "string" ? id(row.resident) : null;
  const kind = resident !== null ? "resident" : row.reason === "awaiting-approval" ? "approval" : "question";
  const page = resident !== null ? `/automation/residents/${encodeURIComponent(resident)}` : `/run?id=${encodeURIComponent(row.jobId)}`;
  const where = { kind, run: resident === null ? id(row.jobId) : null, resident, item: resident === null ? id(row.target) : null, cue: line(q?.cueWords, 120) ?? id(q?.cue ?? null), page };
  const labelled = (read) => (Array.isArray(read) ? read.filter((c) => typeof c?.key === "string" && /^[a-z0-9][a-z0-9-]{0,23}$/.test(c.key)).map((c) => ({ key: c.key, label: typeof c.label === "string" && c.label.trim() !== "" ? c.label : null })) : []);
  const questionChoices = () => {
    const read = data.questionChoices?.choices;
    const got = read !== null && typeof read === "object" && Object.hasOwn(read, q.id) ? labelled(read[q.id]) : [];
    return got.length > 0 ? got : Array.isArray(q.choiceKeys) ? labelled(q.choiceKeys.map((key) => ({ key }))) : [];
  };
  // Issue #1571: its lines are an operator's own to read, and what they say to it follows from them.
  if (isProtectedChange(row)) return { refusal: `this is a change to a protected file, which a person looks at and answers on its page alone (${page}), so no answer was drafted` };
  // Issue #1470: a To do is reported or held, never answered, and in either mode on its record.
  if (isTodo(q)) {
    if (q.state !== "open" || !/^[a-f0-9]{64}$/.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return { refusal: "this To do is not open, or its record could not be read, so nothing was drafted" };
    // One report of it in line already: a second one would be refused, with a comment on its item that everybody reads.
    if (typeof row.answering === "string") return { refusal: `${row.answeringBy ?? "somebody"} reported this To do already, and ${row.answering} is in line with it, so nothing was drafted; the person may withdraw that report on its task first` };
    if (row.first !== undefined) return { refusal: `this To do cannot be reported yet, so nothing was drafted. ${answerFirstText(row.first, { report: true })}` };
    const asked = data.requestTexts?.texts?.[q.id]?.todo;
    const until = asked?.sessionUntil;
    // Issue #1475: a photo is added on a page alone, and the card says so.
    return { target: { ...where, kind: "todo", cue: null, action: "todo-report", names: { questionId: q.id, generation: q.generation }, takes: "todo", choices: [], approval: false, sessionUntil: Number.isSafeInteger(until) ? until : null, ...(asked?.report?.photo ? { photo: true } : {}) } };
  }
  // Issue #1566, #1364: a set is answered whole: one card holds an answer for each of its questions.
  const texts = data.requestTexts?.texts;
  const set = questionSetOf(texts !== null && typeof texts === "object" && typeof q?.id === "string" && Object.hasOwn(texts, q.id) ? texts[q.id]?.request : null);
  // Issue #1571: an answer that would start a run which an approval on the same item holds back is refused, so none is drafted.
  if (row.first !== undefined) return { refusal: `this question cannot be answered yet, so no answer was drafted. ${answerFirstText(row.first)}` };
  // A record answered on itself: a resident's question, or a fresh-mode one (issue #917), of the generation read now.
  if (resident !== null || q?.mode === "fresh") {
    if (q?.state !== "open" || !/^[a-f0-9]{64}$/.test(q.id ?? "") || !Number.isSafeInteger(q.generation)) return { refusal: "this question is not open, or its record could not be read, so no answer was drafted" };
    if (set !== null && resident === null) return { target: { ...where, action: "question-answer", names: { questionId: q.id, generation: q.generation }, takes: "set", set, choices: [], approval: false } };
    const takes = q.options === "approve-decline" ? "decision" : q.options === "choice" ? "choice" : "text";
    const choices = takes === "choice" ? questionChoices() : [];
    if (takes === "choice" && choices.length === 0) return { refusal: "this question's choices could not be read, so no answer was drafted; try again" };
    return { target: { ...where, action: "question-answer", names: { questionId: q.id, generation: q.generation }, takes, choices, approval: false } };
  }
  // A parked run in a saved conversation: answered through its run, where the page would draw its form.
  const verdict = parkedVerdictOf(row.pendingScan);
  if (verdict.answeringJobId !== null && verdict.answeringJobId !== undefined) return { refusal: `a run takes its answer already (${verdict.answeringJobId}), so no answer was drafted` };
  if (verdict.mode !== "reply") return { refusal: `this run cannot take an answer here now: ${verdict.says ?? "its state is not known"}` };
  const checks = data.parkedChecks;
  const check = checks !== null && typeof checks === "object" && Object.hasOwn(checks, row.jobId) ? checks[row.jobId] : null;
  if (typeof check?.refusal === "string") return { refusal: `this run cannot be answered from the console: ${check.refusal}` };
  if (kind === "approval") {
    const read = data.approvalChoices?.choices;
    const requestId = row.approval?.requestId ?? null;
    const choices = read !== null && typeof read === "object" && typeof requestId === "string" && Object.hasOwn(read, requestId) ? labelled(read[requestId]) : [];
    return { target: { ...where, action: "parked-answer", names: { jobId: row.jobId }, takes: "decision", choices, approval: true } };
  }
  if (set !== null) return { target: { ...where, action: "parked-answer", names: { jobId: row.jobId }, takes: "set", set, choices: [], approval: false } };
  const chooses = q?.options === "choice" && q.state === "open";
  const choices = chooses ? questionChoices() : [];
  if (chooses && choices.length === 0) return { refusal: "this question's choices could not be read, so no answer was drafted; try again" };
  return { target: { ...where, action: "parked-answer", names: { jobId: row.jobId }, takes: chooses ? "choice" : "text", choices, approval: false } };
}

/** An operator's extras on one parked item: what it blocks with the agent's words, a resident's words, the choices. */
function operatorParked(p, kind, blocking, blocks, data) {
  const q = p.question ?? null;
  const out = {};
  if (blocks?.unreachable) out.blockingUnread = blocks.unread ?? "unread";
  else if (blocking.length > 0) out.blocking = blocking;
  const words = kind === "resident" ? data.questionChoices?.words?.[q?.id] : null;
  if (typeof words?.text === "string") out.text = words.text;
  const choices = kind === "approval" ? data.approvalChoices?.choices?.[p.approval?.requestId] : q?.options === "choice" ? data.questionChoices?.choices?.[q?.id] : null;
  // Issue #1364: a set's questions, whose keys `dispatch_answer`'s answers name. Their words are the run's, as any question's are.
  const requests = data.requestTexts?.texts;
  const set = questionSetOf(requests !== null && typeof requests === "object" && typeof q?.id === "string" && Object.hasOwn(requests, q.id) ? requests[q.id]?.request : null);
  if (set !== null) out.questions = set.map((one) => ({ key: id(one.key), text: line(one.question, 600), choices: list(one.choices).map((c) => ({ key: id(c.key), text: line(c.label, 200), ...(typeof c.effect === "string" ? { effect: line(c.effect, 400) } : {}) })), suggests: typeof one.suggested === "string" ? id(one.suggested) : null }));
  if (Array.isArray(choices) && choices.length > 0) out.choices = choices.map((c) => ({ key: id(c.key), text: typeof c.label === "string" ? c.label : null, ...(typeof c.effect === "string" ? { effect: c.effect } : {}) }));
  return out;
}

// ── Projects ───────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `dispatch_projects`: every project in the projects file, with its members, what is parked and in line for it, its
 * roadmap's mode and Now, the goals it works toward, and its spend in its window against its share (`projectViewForAgent`'s numbers, its own
 * page's); the parked rows of no project counted apart.
 */
export async function projectsForChat(_input, d, who) {
  const dl = deadlineOf(who);
  const data = await pageData(d, "projects", {}, who);
  if (data === null) return noPages;
  if (unreadOf(data)) return { read: false, unread: unreadOf(data), page: "/projects" };
  const s = data.snapshot ?? null;
  if (s === null) return { read: false, unread: data.snapshotFailure?.kind ?? "unread", page: "/projects" };
  const file = s.projects ?? null;
  if (!Array.isArray(file?.projects)) return { read: false, unread: file?.unset ? "no projects file is set" : file?.missing ? "the projects file does not exist" : "the projects file could not be read", page: "/projects" };
  const parkedRead = Array.isArray(s.parked) && !s.parkedUnreachable;
  const waitingRead = Array.isArray(s.waiting?.rows) && !s.waiting.unreachable;
  // One whose answer a run works on now asks nobody (`needsOf`'s rule).
  const parked = list(s.parked).filter((p) => p?.answered !== true && typeof p?.answering !== "string");
  // Issue #1363: each project's Now, from the roadmaps the page itself draws; one that was not read is not known, never empty.
  const nowRows = Array.isArray(data.roadmaps?.rows) ? data.roadmaps.rows : null;
  const nowOf = (pid) => {
    const row = nowRows?.find((r) => r?.project === pid);
    if (nowRows === null || Boolean(row?.read?.unreadable)) return null;
    return list(row?.read?.current?.roadmap?.lanes?.now).map(id).filter(Boolean);
  };
  // Issue #1674: the goals each works toward, by the console's own words for a state and its slack; a goal's name, a person's words, is in no read of the chat's, as on every page it reads. Not read is null, never none.
  const goalRows = Array.isArray(data.goals?.goals) ? new Map(data.goals.goals.map((g) => [g.id, g])) : null;
  const goalsOf = (pid) => (goalRows === null ? null : goalsOfProject(data.goals, pid).map(({ id: gid }) => goalRows.get(gid)).map((g) => ({
    id: g.id, day: g.day, state: g.state, slack: g.slack, page: hrefOf("goal", { id: g.id }),
  })));
  const shown = file.projects.slice(0, CHAT_PROJECTS_MAX).filter((p) => project(p?.id));
  // Each project's own page's read (`projectView`), through its model-facing copy: the window's amounts, never a name of
  // a secret. All at once, sharing one read of the run history (this host's scan and the fleet's pages), the allocation
  // and the files (`sharedProjectReads`), each Valkey read held to what is left of the call's deadline, and a project
  // not read by then said, never waited for.
  const spends = new Map();
  if (typeof d.pageDeps?.projectView === "function" && shown.length > 0) {
    const reads = sharedProjectReads({ fleet: d.fleet ?? null, projectIds: shown.map((p) => p.id), within: dl.within });
    const views = await Promise.all(shown.map((p) => settled(dl, () => d.pageDeps.projectView(p.id, s, { within: dl.within, reads }))));
    shown.forEach((p, i) => {
      const view = views[i];
      if (unreadOf(view)) return void spends.set(p.id, { unread: unreadOf(view) });
      const agent = projectViewForAgent(view);
      spends.set(p.id, agent?.state === "ready" ? { window: id(agent.spend?.window), usedMicros: count(agent.spend?.usedMicros), settledMicros: count(agent.spend?.settledMicros), heldMicros: count(agent.spend?.heldMicros), shareMicros: count(agent.spend?.shareMicros), incomplete: agent.spend?.incomplete === true } : { unread: agent?.state ?? "unread" });
    });
  }
  const projects = [];
  for (const p of shown) {
    const spend = spends.get(p.id) ?? null;
    const members = list(p.members).map((m) => (typeof m === "string" ? m : null)).filter(Boolean);
    const runs = parked.filter((r) => r.project === p.id);
    projects.push({
      id: p.id,
      ...(person(who) && typeof p.name === "string" && p.name !== "" ? { name: line(p.name, 120) } : {}),
      members: who?.role === "agent" ? members.map((m) => (/^(?:\/|[A-Za-z]:[\\/])/.test(m) ? id(m.split(/[\\/]/).pop()) : id(m))).filter(Boolean) : members.map((m) => line(m, 300)).filter(Boolean),
      parked: parkedRead ? runs.length : null,
      parkedRuns: parkedRead ? runs.map((r) => id(r.jobId)).filter(Boolean).slice(0, 20) : null,
      inLine: waitingRead ? list(s.waiting.rows).filter((w) => w?.project === p.id).length : null,
      ...(waitingRead && (s.waiting.truncated === true || count(s.waiting.more) > 0) ? { inLineAtLeast: true } : {}),
      roadmap: word(["off", "advise", "keep", "drive"], p.roadmap?.mode) ?? "off",
      // Issue #1242: its council, never the notes nor what a member looks for (`agentCouncilSettings`).
      council: agentCouncilSettings(p.council ?? null) ?? null,
      now: nowOf(p.id),
      goals: goalsOf(p.id),
      spend,
      page: `/projects/${encodeURIComponent(p.id)}`,
    });
  }
  return {
    read: true,
    projects,
    ...(file.projects.length > CHAT_PROJECTS_MAX ? { more: file.projects.length - CHAT_PROJECTS_MAX } : {}),
    noProject: { parked: parkedRead ? parked.filter((r) => !project(r.project)).length : null },
    page: "/projects",
  };
}

// ── Roadmaps and central lists ─────────────────────────────────────────────────────────────────────────────────────

/** One roadmap as the every-roadmap read lists it: its lanes, waits, pins and what waits for the person, by reference. */
function roadmapSummary(r) {
  if (r === null || r === undefined) return { unread: "unread" };
  if (r.unreadable) return { unread: "unread" };
  const roadmap = r.current?.roadmap ?? null;
  return {
    ...(r.current?.corrupt ? { corrupt: true } : {}),
    at: r.current?.at ?? null,
    lanes: roadmap ? { now: roadmap.lanes.now, next: roadmap.lanes.next, later: roadmap.lanes.later, notPlanned: roadmap.lanes.notPlanned.map((e) => e.ref) } : null,
    ...(roadmap?.waitsFor ? { waitsFor: roadmap.waitsFor } : {}),
    dependsOn: roadmap?.dependsOn ?? {},
    pins: r.pins ?? {},
    waiting: r.proposal && !r.proposal.corrupt ? { proposal: Boolean(r.proposal.roadmap), requests: list(r.proposal.requests).length } : null,
    last: r.last ?? null,
  };
}

/**
 * `dispatch_roadmap` with no project: every roadmap at once (each project's lanes, waits, pins and what waits, by
 * reference) and every central list (its projects, its Now limit, a project that went, and its lanes); with `list`, that
 * one list whole (`agentListBoard`). A viewer and an operator also read each list's name, as the Lists tab shows it.
 */
export async function roadmapsForChat(input, d, who) {
  if (typeof input?.list === "string" && !/^[a-z0-9][a-z0-9-]{0,31}$/.test(input.list)) return { refusal: "list must be a list id" };
  // The Lists tab's own read: every list, and with `list` that one drawn whole (its `listBoard`).
  const dl = deadlineOf(who);
  const snapshot = await pageData(d, "projects-lists", typeof input?.list === "string" ? { id: input.list } : {}, who);
  if (snapshot === null) return noPages;
  if (unreadOf(snapshot)) return { unread: unreadOf(snapshot), page: typeof input?.list === "string" ? "/projects/lists" : "/projects/timeline" };
  const s = snapshot.snapshot ?? null;
  if (typeof input?.list === "string") {
    const board = snapshot.listBoard ?? null;
    if (board === null) return { unread: snapshot.centralLists?.unreadable ? "the central lists could not be read" : "unread", page: "/projects/lists" };
    const read = board.read ?? null;
    if (read && !read.unreadable && !read.corrupt && (read.list === null || read.list === undefined)) return { refusal: `no list ${input.list}` };
    return { list: agentListBoard({ id: input.list, read }), ...(person(who) && typeof read?.list?.name === "string" ? { name: line(read.list.name, 120) } : {}), page: `/projects/lists?id=${encodeURIComponent(input.list)}` };
  }
  const projects = Array.isArray(s?.projects?.projects) ? s.projects.projects.filter((p) => project(p?.id)) : null;
  const on = (projects ?? []).filter((p) => p.roadmap && p.roadmap.mode !== "off");
  let rows = null;
  let more = 0;
  let rowsUnread = "the roadmaps could not be read";
  if (on.length === 0) rows = [];
  else if (typeof d.fleet?.roadmap?.readAll === "function") {
    const got = await settled(dl, () => d.fleet.roadmap.readAll(on.map((p) => p.id)));
    if (unreadOf(got) === CHAT_DEADLINE_UNREAD) rowsUnread = CHAT_DEADLINE_UNREAD;
    if (Array.isArray(got?.rows)) {
      rows = got.rows.map((row) => ({ project: row.project, settings: agentRoadmapSettings(on.find((p) => p.id === row.project)?.roadmap ?? null) ?? { mode: "off" }, roadmap: roadmapSummary(agentRoadmap(row.read)), page: `/projects/${encodeURIComponent(row.project)}/roadmap` }));
      more = count(got.more) ?? 0;
    }
  }
  const raw = snapshot?.centralLists ?? null;
  const shownLists = raw === null ? null : agentLists(raw);
  const names = new Map(list(raw?.lists).filter((r) => typeof r?.list?.name === "string").map((r) => [r.id, r.list.name]));
  const lists = shownLists?.lists ? shownLists.lists.map((l) => ({ ...l, ...(person(who) && names.has(l.id) ? { name: line(names.get(l.id), 120) } : {}), page: `/projects/lists?id=${encodeURIComponent(l.id)}` })) : null;
  return {
    roadmaps: projects === null ? null : rows,
    ...(projects === null ? { roadmapsUnread: s === null ? "unread" : "the projects file could not be read" } : rows === null ? { roadmapsUnread: rowsUnread } : {}),
    ...(more > 0 ? { more } : {}),
    lists,
    ...(lists === null ? { listsUnread: true } : {}),
    howToRead: "References and closed words only: read an item's text on the forge, one project's whole roadmap with project, and one list whole with list.",
    page: "/projects/timeline",
  };
}

// ── Automation ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A trigger of the triggers file as the chat reads it: what it is, what starts it, its flow, its schedule's stalls. */
function triggerRow(t, position, s) {
  const index = Number.isSafeInteger(t?.index) ? t.index : position;
  const cron = t?.type === "cron" && typeof t.id === "string" ? t.id : null;
  const scheduler = cron === null ? null : list(s?.schedulers).find((r) => r?.key === cron) ?? null;
  return {
    index,
    row: index + 1,
    type: id(t?.type),
    ...(typeof t?.forge === "string" ? { forge: id(t.forge) } : {}),
    ...(cron !== null ? { id: id(cron), schedule: line(t.pattern, 80), next: ms(scheduler?.next ?? scheduler?.nextMs), stalls: s?.schedulerStalls?.[cron] ?? null, stallMax: count(s?.schedulerStallMax) } : {}),
    flow: id(t?.flow),
    // `runsCommand`, never `command`: a field of that name is text from outside to the chat's marks.
    ...(typeof t?.command === "string" ? { runsCommand: id(t.command) } : {}),
    ...(project(t?.roadmap) ? { roadmap: t.roadmap } : {}),
    ...(typeof t?.mergeGrant?.mode === "string" ? { mergeGrant: id(t.mergeGrant.mode), ...(typeof t.mergeGrant.digest === "string" ? { grantDigest: id(t.mergeGrant.digest) } : {}) } : {}),
    ...(t?.disarmed ? { disarmed: true } : {}),
    // Issue #1359: what a person calls it, and that it is switched off and starts nothing.
    ...(typeof t?.name === "string" ? { name: line(t.name) } : {}),
    ...(t?.off === true ? { off: true } : {}),
    page: `/automation/triggers/${index + 1}`,
  };
}

/** The triggers file's unread word, or null where it was read. */
const triggersUnread = (s) => (s === null ? "unread" : !s.triggers || s.triggers.unreadable ? "the triggers file could not be read" : s.triggers.invalid ? "the triggers file does not load" : null);

/** The words the Watch page draws beside a rule's last issue, its closed lists. */
const WATCH_ISSUE_STATUSES = ["closed", "active", "uncertain", "suppressed"];
const WATCH_ISSUE_REASONS = ["watch-issue-close-uncertain", "watch-issue-close-raced", "watch-issue-close-policy-changed"];

/**
 * The Watch page's facts, picked by name as its panels draw them (`watchSources`, `watchRules`, `watchFindings`): each source (its check, its daily cap,
 * its last delivery, what it suppressed and capped: `sourceSummaries`, the panel's own), each rule (its source, its daily
 * cap, its flow and mode, its last issue's state), and the selected rule's findings (severity, count, outcome, job).
 * By name, never through the agent copy, which drops a `rules` or `sources` field whole as private.
 */
function watchFacts(w) {
  const rules = list(w.rules).filter((r) => id(r?.id));
  return {
    sources: sourceSummaries({ rules, sources: list(w.sources).filter((x) => id(x?.id)) }).map((x) => ({ id: id(x.id), verify: id(x.verify), ...(x.health ? { measuredHere: true } : {}), maxPerDay: count(x.maxPerDay), lastDeliveryAt: ms(x.lastDeliveryAt), suppressed: count(x.suppressed) ?? 0, capped: count(x.capped) ?? 0 })),
    rules: rules.map((r) => ({ id: r.id, source: id(r.source), maxPerDay: count(r.maxPerDay), flow: id(r.flow), mode: id(r.mode), lastIssue: word(WATCH_ISSUE_STATUSES, r.summary?.lastIssueStatus), lastIssueReason: word(WATCH_ISSUE_REASONS, r.summary?.lastIssueReason), page: `/automation/watch/board?rule=${encodeURIComponent(r.id)}` })),
    selectedRule: id(w.selectedRule),
    findings: list(w.findings).map((f) => ({ id: id(f?.id) ?? id(f?.fingerprint), severity: id(f?.severity), count: count(f?.count), outcome: id(f?.verdict) ?? id(f?.status), run: id(f?.runId) })),
  };
}

/**
 * What the files prove can never take effect, and, for the one trigger the call names by its row, what applies to its jobs
 * (issue #1325, applies-view.mjs): the console's own reader over the snapshot this call already read, in the person's role.
 * Each row's words and state, and where it is changed; a read, so nothing is held for anyone.
 */
async function appliesSection(input, s, d, who, dl) {
  if (typeof d.applies?.never !== "function") return {};
  const role = who?.role ?? "viewer";
  const { notes, untold } = d.applies.never(s, role);
  const never = { neverTakesEffect: notes.map((n) => ({ rows: n.rows, reason: n.reason, says: n.sentence, page: hrefOf(n.setIn.page, n.setIn.query ?? null) })), ...(untold.length > 0 ? { neverNotJudged: untold } : {}) };
  if (!Number.isSafeInteger(input?.trigger)) return never;
  const view = await settled(dl, () => d.applies.of(input.trigger - 1, s, { role }));
  if (unreadOf(view)) return { ...never, applies: { unread: unreadOf(view) } };
  if (view === null) return { ...never, applies: { refusal: `no trigger at row ${input.trigger} that starts jobs` } };
  return { ...never, applies: { row: input.trigger, ...(view.name === null ? {} : { name: view.name }), ...(view.off ? { off: true } : {}), verdict: view.verdict, first: view.first, askedWhenItStarts: view.later, notRead: view.unread, dependsOn: view.depends, noLimitSet: view.without, ...(view.repository === null ? {} : { repository: view.repository.repo }), groups: view.groups.map((g) => `${g.name}: ${g.word}`), rows: view.rows.map((r) => ({ key: r.key, name: r.name, says: r.says, state: r.state, ...(r.on !== undefined ? { dependsOn: r.on } : {}), ...(r.own !== undefined ? { names: r.own.locks ?? r.own.checks } : {}), ...(r.until !== undefined ? { until: ms(r.until) } : {}), changedIn: r.setIn.label })), says: APPLIES_NOTICE } };
}

/**
 * One section of Automation for the person, under the call's deadline. `load` is the call's page reader, which reads a
 * page once however many sections ask for it (triggers, merge grants and held requests all read Triggers' snapshot).
 */
async function automationSection(section, input, d, who, load) {
  const dl = deadlineOf(who);
  // Issue #1324: an agent token reads the starters as counts alone, as its pages do (`agentStarters`).
  if (section === "starters") return typeof d.starters?.galleryView === "function" ? (who?.role === "agent" ? agentStarters(d.starters.galleryView()) : chatStartersOf(d.starters.galleryView())) : { unavailable: "this console reads no starters" };
  if (section === "watch") {
    const data = await load("watch", {});
    if (data === null) return noPages;
    if (unreadOf(data)) return { unread: unreadOf(data), page: "/automation/watch" };
    const w = data.watch ?? null;
    if (w === null || w.unavailable) return { unread: w?.triggersFile ?? "the watch rules could not be read", page: "/automation/watch" };
    // Issue #1316: the health targets with their states, for everyone the same: a model reads no probe's path, an operator's included.
    const health = typeof d.fleet?.health === "function" ? await settled(dl, () => d.fleet.health({ role: "agent" })) : null;
    return { ...watchFacts(w), ...(health === null ? {} : { health: unreadOf(health) ? { unread: unreadOf(health) } : health }), page: "/automation/watch" };
  }
  if (section === "dispatchers") {
    const data = await load("dispatchers", typeof input?.dispatcher === "string" ? { id: input.dispatcher } : {});
    if (data === null) return noPages;
    if (unreadOf(data)) return { unread: unreadOf(data), page: "/automation/dispatchers" };
    const v = data.dispatchers ?? null;
    if (v === null || v.unavailable) return { unread: "the dispatchers could not be read", page: "/automation/dispatchers" };
    return { ...(agentReadProjection({ dispatchers: { list: v.list, one: v.one } }).dispatchers ?? {}), page: "/automation/dispatchers" };
  }
  const data = await load("automation", {});
  if (data === null) return noPages;
  const page = section === "held" ? "/fleet/jobs" : "/automation";
  if (unreadOf(data)) return { unread: unreadOf(data), page };
  const s = data.snapshot ?? null;
  if (section === "held") {
    if (s === null) return { unread: "unread", page };
    const held = heldForAgent(s.held);
    // What a held job waits on, the operator's own words in its trigger (the Held card's), built by the worker: not
    // text from outside, and an operator's alone.
    const labels = operator(who) && Array.isArray(s.held?.rows) ? new Map(s.held.rows.map((r) => [r?.jobId, typeof r?.label === "string" ? line(r.label, 200) : null])) : null;
    return { ...held, jobs: held.jobs === null ? null : held.jobs.map((j) => ({ ...j, page: j.jobId ? `/run?id=${encodeURIComponent(j.jobId)}` : null, ...(labels?.get(j.jobId) ? { waitsOn: labels.get(j.jobId) } : {}) })), page };
  }
  const unread = triggersUnread(s);
  if (unread !== null) return { unread, page };
  const triggers = list(s.triggers.triggers).map((t, i) => triggerRow(t, i, s));
  if (section === "triggers") return { triggers, schedulersReadInPart: s.schedulersReadInPart === true, ...(await appliesSection(input, s, d, who, dl)), page };
  // Merge grants: each trigger with one, its mode, and its decisions (the shadow's would-merge among them), and the stop,
  // every journal and the stop read together under the call's deadline.
  const grants = list(s.triggers.triggers).map((t, i) => ({ t, row: triggerRow(t, i, s) })).filter(({ row }) => row.mergeGrant);
  const gate = d.fleet?.mergeGate ?? null;
  const [stop, ...journals] = await Promise.all([
    typeof gate?.stopOf === "function" ? settled(dl, () => gate.stopOf()) : null,
    ...grants.map(({ t, row }) => {
      const key = mergeGateKeyOf({ ...t, index: row.index });
      return key !== null && typeof gate?.journal === "function" ? settled(dl, () => gate.journal(key)) : null;
    }),
  ]);
  const out = grants.map(({ row }, i) => {
    const journal = journals[i];
    const decisions = journal === null ? null : unreadOf(journal) ? { unread: unreadOf(journal) } : journal.unread ? { unread: "unread" } : agentReadProjection({ counts: journal.counts, total: journal.total, decisions: journal.decisions });
    return { index: row.index, row: row.row, mode: row.mergeGrant, ...(row.grantDigest === undefined ? {} : { grantDigest: row.grantDigest }), flow: row.flow, decisions, page: row.page };
  });
  return { grants: out, stopped: stop === null ? null : unreadOf(stop) ?? (stop.unreadable ? "unread" : Boolean(stop.row)), page };
}

/**
 * `dispatch_automation`: what starts work on its own, one section or all of them: triggers (with their schedules'
 * stalls), merge grants (their mode, their decisions with the shadow's, and the stop), watch rules, dispatchers (their
 * state, and one's journal), held requests and starters. All sections are read together, each page once.
 */
export async function automationForChat(input, d, who) {
  const section = input?.section ?? null;
  if (section !== null && !CHAT_AUTOMATION_SECTIONS.includes(section)) return { refusal: `section is one of ${CHAT_AUTOMATION_SECTIONS.join(", ")}` };
  if (input?.trigger !== undefined && (!Number.isSafeInteger(input.trigger) || input.trigger < 1)) return { refusal: "trigger is a row number, 1 for the first" };
  const pages = new Map();
  const load = (name, query) => {
    const key = `${name}?${JSON.stringify(query)}`;
    if (!pages.has(key)) pages.set(key, pageData(d, name, query, who));
    return pages.get(key);
  };
  if (section !== null) return { section, ...(await automationSection(section, input, d, who, load)) };
  const read = await Promise.all(CHAT_AUTOMATION_SECTIONS.map((name) => automationSection(name, input, d, who, load).catch(() => ({ unread: "unread" }))));
  return { sections: Object.fromEntries(CHAT_AUTOMATION_SECTIONS.map((name, i) => [name, read[i]])), page: "/automation" };
}

/**
 * Issue #1193: the starters as the fleet chat reads them: no README, the parts in a line each. Release text, never
 * outside text, so its sentence goes as `does` (a `summary` key would mark the conversation as holding outside text).
 */
export function chatStartersOf(view) {
  return {
    starters: (view?.builtins ?? []).map((b) => ({ name: b.name, label: b.label, does: b.summary, dayCapUsd: b.cap.dayUsd, typicalDayUsd: b.typicalDayUsd, roles: b.roles, where: b.where, parts: b.parts.map((p) => ({ key: p.key, when: p.when, flow: p.flow, role: p.role, optional: p.optional, forges: p.forges })), desks: b.residents.map((r) => ({ key: r.key, role: r.role, dayHoldUsd: r.dayHoldUsd })) })),
    // Issue #1324: what its copy is, first state first, and for a built-in one with a newer copy, which release and how much differs.
    applied: (view?.applied ?? []).map((a) => ({ name: a.name, state: a.state, ...(a.copy ? { copy: a.copy.states, ...(a.copy.newer ? { newer: a.copy.newer } : {}) } : {}) })),
  };
}

// ── Spend ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/** The Spend ranges a read takes, the page's own. */
export const CHAT_SPEND_RANGES = Object.freeze(["24h", "7d", "30d", "mtd"]);

/** Issue #1606: the credit each login's plan includes, by the login's id and machine, as its machine counts it now; nothing where no login has one. */
function includedCredits(data) {
  const now = unreadOf(data) || data?.subscriptionAuth === undefined ? undefined : creditsNow(data.subscriptionAuth);
  if (now === undefined || (now !== null && now.rows.length === 0 && now.unsaid.length === 0)) return {};
  return { includedCredits: now === null ? { unread: "unread" } : { ...now, howToRead: "In neither what was paid nor what ran on plans, and never added together: each plan renews on its own day." } };
}

/**
 * `dispatch_spend`: today's use against the budget and each cap (the deployment's and each scoped limit's), the budget
 * split inside the envelope (each project's allocation and spend), capacity (each host's busy time, slots and money held),
 * and the range's breakdown by flow and by model: the Spend pages' own assemblies for the person's role, through the
 * agent's copy of each (amounts, counts and closed words; never a plan's reason).
 */
export async function spendForChat(input, d, who) {
  const range = input?.range ?? null;
  if (range !== null && !CHAT_SPEND_RANGES.includes(range)) return { refusal: `range is one of ${CHAT_SPEND_RANGES.join(", ")}` };
  const query = range === null ? {} : { range };
  const [spend, split, capacity] = await Promise.all(["insights", "insights-budget-split", "insights-capacity"].map((name) => pageData(d, name, query, who)));
  if (spend === null) return noPages;
  const view = (data, pick) => (unreadOf(data) ? { unread: unreadOf(data) } : data?.insights ? agentReadProjection(pick(data.insights)) : { unread: data?.insightsError ? "the spend history could not be assembled" : "unread" });
  return {
    range: spend?.insights?.window ?? range ?? null,
    today: view(spend, (i) => ({ budget: i.budget ?? null, settings: i.settings ? { maxCostMicros: i.settings.maxCostMicros ?? null } : null })),
    split: view(split, (i) => ({ allocation: i.allocation ?? null })),
    capacity: view(capacity, (i) => ({ capacity: i.capacity ?? null })),
    breakdown: view(spend, (i) => ({ window: i.fold?.window ? { fromMs: i.fold.window.fromMs, toMs: i.fold.window.toMs, days: i.fold.window.days } : null, byFlow: i.fold?.byFlow ?? null, byModel: i.fold?.byModel ?? null, byProject: i.fold?.byProject ?? null, costsUnreachable: i.costsUnreachable ? true : null })),
    ...includedCredits(spend),
    howToRead: "Amounts in micro-dollars (1 USD = 1000000) where a field ends in Micros; a cost's class says whether it is metered, estimated or a floor.",
    page: "/spend",
  };
}

// ── Fleet ──────────────────────────────────────────────────────────────────────────────────────────────────────────

/**
 * `dispatch_fleet`: the hosts (each one's version, beat, slots and budget, its venues with their declarations, its kept
 * sandboxes and its doctor counts: `hostsForAgent`), each host's failing and warning doctor checks by id, the queues
 * (each one's counts and whether it is paused, the workers), and for an operator the audit log's newest rows.
 */
export async function fleetForChat(_input, d, who) {
  const dl = deadlineOf(who);
  // The page and the audit log, read together under the call's deadline.
  const auditRead = operator(who) && typeof d.pageDeps?.audit === "function" ? settled(dl, () => d.pageDeps.audit({ limit: CHAT_AUDIT_ROWS })) : null;
  const data = await pageData(d, "fleet", {}, who);
  if (data === null) return noPages;
  if (unreadOf(data)) return { read: false, unread: unreadOf(data), page: "/fleet" };
  const s = data.snapshot ?? null;
  if (s === null) return { read: false, unread: data.snapshotFailure?.kind ?? "unread", page: "/fleet" };
  const hosts = hostsForAgent(s);
  const doctor = list(s.doctor?.hosts).filter((r) => typeof r?.name === "string").map((r) => ({ host: id(r.name), at: ms(r.at), counts: { ok: count(r.counts?.ok), warn: count(r.counts?.warn), fail: count(r.counts?.fail) }, problems: list(r.checks).filter((c) => c && (c.level === "fail" || c.level === "warn")).slice(0, 40).map((c) => ({ id: id(c.id), level: c.level })) }));
  const queues = list(s.queueCounts).map((q) => ({ queue: id(q?.queue), paused: q?.paused === true, counts: Object.fromEntries(Object.entries(q?.counts ?? {}).filter(([k, v]) => /^[a-z]{1,16}$/.test(k) && count(v) !== null)) }));
  let audit;
  if (!operator(who)) audit = { refused: CHAT_OPERATORS_ONLY };
  else if (typeof d.pageDeps?.audit !== "function") audit = { unavailable: "this console reads no audit log here" };
  else {
    const got = await auditRead;
    audit = unreadOf(got) === CHAT_DEADLINE_UNREAD ? { unread: CHAT_DEADLINE_UNREAD, page: "/settings/audit" } : Array.isArray(got?.rows) ? { rows: got.rows.slice(0, CHAT_AUDIT_ROWS).map((r) => ({ seq: count(r?.seq), at: typeof r?.at === "string" ? r.at : null, action: id(r?.action), outcome: id(r?.outcome), by: { name: line(r?.actor?.name, 64), role: id(r?.actor?.role) }, target: line(r?.target, 300), ...(typeof r?.reason === "string" ? { reason: line(r.reason, 300) } : {}), ...(typeof r?.for === "string" ? { for: line(r.for, 64) } : {}), ...(typeof r?.asked === "string" ? { asked: line(r.asked, 120) } : {}) })), page: "/settings/audit" } : { unread: "the audit log could not be read", page: "/settings/audit" };
  }
  return {
    read: true,
    hosts,
    doctor: s.doctor?.unreachable ? { unread: "unread" } : doctor,
    queues,
    ...(Object.keys(s.queueErrors ?? {}).length > 0 ? { queueErrors: agentReadProjection({ queueErrors: s.queueErrors }).queueErrors } : {}),
    workers: count(s.queue?.workers),
    paused: s.queue?.pausedState === true,
    audit,
    page: "/fleet",
  };
}

// ── The page in view ───────────────────────────────────────────────────────────────────────────────────────────────

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", middot: "·", hellip: "...", mdash: "-", ndash: "-", rarr: "->", larr: "<-" };
const decode = (text) => text.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]{2,8});/g, (m, e) => {
  if (e[0] === "#") {
    const n = e[1] === "x" || e[1] === "X" ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
  }
  return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : m;
});
const BLOCK_TAGS = new Set(["p", "div", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "section", "article", "ul", "ol", "table", "thead", "tbody", "tfoot", "header", "footer", "nav", "aside", "details", "summary", "blockquote", "pre", "form", "fieldset", "legend", "dl", "dt", "dd", "figure", "figcaption", "main", "caption", "br", "hr"]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
/** Elements whose content is never read as the page's text: code and pictures, and what a page holds for later. */
const SKIPPED_TAGS = new Set(["script", "style", "template", "svg", "noscript", "head", "title"]);
const TOKEN_RE = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>|[^<]+|</g;

/**
 * A page's HTML as the plain text a person reads on it: its `<main>` (the title bar and the page, never the navigation,
 * the chat dock or a template), without what the page holds hidden (an element with `hidden`: the live notes, a field's
 * empty error), each block on a line of its own, a table's cells apart, and a link to a console page followed by its
 * address in parentheses, so the fleet chat can link it. At most `max` characters, cut at a line. `{ text, cut }`.
 */
export function pageTextOf(html, max = CHAT_PAGE_TEXT_MAX) {
  const doc = String(html ?? "");
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/i.exec(doc)?.[1] ?? doc;
  let out = "";
  // The elements skipped now, by name, innermost last; `links` the console links open, each its address.
  const skipping = [];
  const links = [];
  for (const m of main.matchAll(TOKEN_RE)) {
    const [token, close, rawName, attrs = ""] = m;
    const name = rawName?.toLowerCase();
    if (token.startsWith("<!--")) continue;
    if (name === undefined) {
      // A line break in the source is a space, as a browser draws it: a line of the text is a block of the page.
      if (skipping.length === 0) out += token === "<" ? " " : token.replace(/[\r\n\t]+/g, " ");
      continue;
    }
    if (skipping.length > 0) {
      if (VOID_TAGS.has(name) || /\/\s*$/.test(attrs)) continue;
      if (close) {
        if (skipping.at(-1) === name) skipping.pop();
      } else if (name === skipping.at(-1) || !SKIPPED_TAGS.has(skipping[0])) skipping.push(name);
      continue;
    }
    if (!close && !VOID_TAGS.has(name) && (SKIPPED_TAGS.has(name) || /(?:^|\s)hidden(?:\s|=|\/|$)/i.test(attrs))) {
      skipping.push(name);
      continue;
    }
    if (name === "a") {
      if (close) {
        const href = links.pop();
        if (href) out += ` (${href}) `;
      } else {
        const href = /\bhref="(\/(?!\/)[^"]*)"/i.exec(attrs)?.[1] ?? null;
        links.push(href === null ? null : decode(href));
      }
      continue;
    }
    out += BLOCK_TAGS.has(name) ? "\n" : name === "td" || name === "th" ? "\t" : " ";
  }
  // Redacted whole, before any line or the bound cuts it, so no token loses the tail the redactor knows it by.
  const text = redactText(decode(out));
  const lines = [];
  for (const raw of text.split("\n")) {
    // An element's edge is a space (`<b>8</b>jobs` reads "8 jobs"), but never before a mark that ends a phrase.
    const l = raw.split("\t").map((cell) => cell.replace(/[\s\u00a0]+/g, " ").replace(/ ([,.;:!?)])/g, "$1").replace(/\( /g, "(").trim()).filter(Boolean).join(" | ");
    if (l !== "" && l !== lines.at(-1)) lines.push(l);
  }
  let kept = "";
  for (const l of lines) {
    if (kept.length + l.length + 1 > max) return { text: kept === "" ? l.slice(0, max) : kept, cut: true };
    kept = kept === "" ? l : `${kept}\n${l}`;
  }
  return { text: kept, cut: false };
}

/** Why `path` names no page this console reads for the chat, or `{ name, query, path }`. */
export function chatPageOf(path, pages) {
  if (typeof path !== "string" || !/^\/(?!\/)[^\s]{0,299}$/.test(path)) return { refusal: "a page is an address of this console, starting with one /" };
  let url;
  try {
    url = new URL(path, "http://console");
  } catch {
    return { refusal: "that address is not one this console reads" };
  }
  if (url.origin !== "http://console") return { refusal: "a page is an address of this console, starting with one /" };
  // Issue #1356: the overview with the timeline's query is the Timeline page, where its 308 takes a browser.
  const moved = url.pathname === "/" ? timelineAddressOf(url.searchParams) : null;
  if (moved !== null) return chatPageOf(moved, pages);
  const found = pages.pageOfPath(url.pathname, url.searchParams);
  if (found === null) return { refusal: `the console has no page at ${url.pathname}` };
  if (found.refusal) return { refusal: found.refusal };
  // Issue #1328: and a project's view asked for on its Overview is on its Views page.
  const views = found.name === "project-home" ? projectViewsAddressOf(found.searchParams) : null;
  if (views !== null) return chatPageOf(views, pages);
  const parsed = pages.parsePageQuery(found.name, found.searchParams);
  if (parsed.refusal) return { refusal: parsed.refusal };
  return { name: found.name, query: parsed.query, path: `${url.pathname}${url.search}` };
}

/**
 * `dispatch_page`: what a console page shows the person, as plain text: the page the message is about when no `path` is
 * named, else the page at `path`. Read with the page's own read and drawn by its own renderers for the person's role, so
 * it is the page they would open; refused for an address the console does not know, a page their role does not open, and
 * a run, project or resident the console does not have. Its text is marked as text from outside.
 */
export async function pageForChat(input, d, who) {
  const path = typeof input?.path === "string" && input.path !== "" ? input.path : typeof who?.about === "string" ? who.about : null;
  if (path === null) return { refusal: "this message is about no page: name one with path, an address of this console such as /parked" };
  const pages = d.pages;
  if (typeof pages?.loadPageData !== "function" || typeof pages?.renderPage !== "function") return noPages;
  const at = chatPageOf(path, pages);
  if (at.refusal) return { refusal: at.refusal };
  const role = chatRoleOf(who?.role);
  const meta = pages.PAGES[at.name];
  // Refused before the page's own read is made, as the console's route refuses it before its load: a page the role does
  // not open is never read for it. The renderer's 403 below is the same rule once more.
  if (meta.auth === "operator" && role !== "operator") return { refusal: `${meta.title} is ${CHAT_OPERATORS_ONLY}` };
  if (["devices", "artifact", "kept-pages", "chat"].includes(at.name) && role === "agent") return { refusal: `${meta.title} is a person's page: an agent's session does not open it` };
  const data = await pageData(d, at.name, at.query, who);
  if (unreadOf(data)) return { page: at.name, path: at.path, title: meta.title, unread: unreadOf(data) };
  const drawn = await pages.renderPage(at.name, { data, session: { role, name: typeof who?.person === "string" ? who.person : null }, query: at.query, readOnly: Boolean(d.readOnly?.()), theme: null });
  if (drawn.status === 403) return { refusal: `${meta.title} is ${CHAT_OPERATORS_ONLY}` };
  if (drawn.status === 404) return { refusal: `the console has nothing at ${at.path}: ${pageTextOf(drawn.html, 300).text.split("\n").slice(0, 2).join(" ")}` };
  const { text, cut } = pageTextOf(drawn.html);
  return { page: at.name, path: at.path, title: meta.title, ...(drawn.status === 503 ? { readInPart: true } : {}), text, ...(cut ? { textCut: true } : {}) };
}
