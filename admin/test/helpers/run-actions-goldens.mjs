/**
 * What a person can do to a run (issue #1360, the WorkRunActions card), on the run page as it is drawn: while it runs, once it
 * ended, and each reason something is not offered. An ended run is loaded by the page's own reads (`run-ended-goldens.mjs`), and
 * what the queue, the triggers file and the session store say of it stands in the data as the real readers answer it.
 */
import { CHAT_REFUSALS } from "@edgehero/pi-dispatch/chat-mode";
import { NOW } from "../../../launch/fixture-deployment.mjs";
import { renderPage } from "../../src/console/pages.mjs";
import { endedData, endedRecord } from "./run-ended-goldens.mjs";
import { ANSWER_JOB, PLAN } from "./task-page-goldens.mjs";
import { SET } from "./question-set-goldens.mjs";

const MIN = 60_000;
const iso = (ms) => new Date(ms).toISOString();
const SESSIONS = Object.freeze({ operator: { id: "s-acts-operator", name: "ops", role: "operator" }, viewer: { id: "s-acts-viewer", name: "watcher", role: "viewer" } });
const ID = "gh-4c2e";
const draw = async (query, data, { role = "operator", readOnly = false } = {}) => String((await renderPage("run", { session: SESSIONS[role], query, data, readOnly })).html);

const held = (capMicros) => ({ slots: 1, dollarsMicros: capMicros, capMicros, zeroRated: false });
/** What today has left (issue #1603): $15.04 of $25.00, and for the fork a model's own limit that the run does not fit now. */
const LEFT = Object.freeze({ kind: "deployment", model: null, window: "day", capMicros: 25_000_000, usedMicros: 15_040_000, addMicros: 2_000_000, fits: true, later: true });
const FORK_LEFT = Object.freeze({ kind: "model", model: "anthropic/claude-sonnet-5-5", window: "week", capMicros: 10_000_000, usedMicros: 8_600_000, addMicros: 2_000_000, fits: false });
/** What the fleet's check answers of a run that can go again, and the points its saved session has. */
export const CHECK = Object.freeze({ ok: true, kind: "forge", model: null, pool: 4, reserve: held(2_000_000), left: LEFT, fork: { model: "anthropic/claude-sonnet-5-5", models: ["anthropic/claude-sonnet-5-5", "anthropic/claude-opus-5-6"], listed: true, reserve: held(2_000_000), left: FORK_LEFT } });
export const POINTS = Object.freeze({ ok: true, entries: [{ id: "a1b2c3d4", parentId: null, type: "message", role: "user", positions: ["before"] }, { id: "e5f6a7b8", parentId: "a1b2c3d4", type: "message", role: "assistant", positions: ["at"] }, { id: "c9d0e1f2", parentId: "e5f6a7b8", type: "message", role: "user", positions: ["before"] }, { id: "0a1b2c3d", parentId: "c9d0e1f2", type: "message", role: "toolResult", positions: [] }] });

/** An ended run's page, `data` over what its load gave. */
export async function drawActions({ role = "operator", readOnly = false, id = ID, record, data = {}, ...world } = {}) {
  const got = await endedData({ role, id, ...(record ? { record } : {}), ...world });
  const own = role === "operator" ? { rerunCheck: CHECK, forkPoints: POINTS } : {};
  return draw(got.query, { ...got.data, ...own, ...data }, { role, readOnly });
}

const message = (n, over) => ({ id: String(n).repeat(32).slice(0, 32), mode: "steer", source: "console", state: "queued", at: NOW - n * MIN, bytes: 62, author: { kind: "operator", by: "ops" }, readAt: null, ...over });
export const MESSAGES = Object.freeze([message(1), message(2, { mode: "followUp", source: "panel", state: "written", bytes: 34 }), message(3, { state: "delivered", bytes: 40, readAt: NOW - 3 * MIN + 18_000 }), message(4, { source: "forge", author: { kind: "forge", id: 583231, association: "MEMBER" }, state: "withdrawn", bytes: 118 }), message(5, { mode: "followUp", source: "cli", author: null, state: "late", bytes: 2_048 })]);
export const inboxOf = (entries, over = {}) => ({ found: true, steer: true, state: "active", open: true, entries, closed: false, ...over });
/** A run at work: no record yet, its queue's word and its inbox. */
const drawLive = ({ role = "operator", readOnly = false, inbox = inboxOf(MESSAGES), id = "gh-5e7a", data = {} } = {}) => draw({ id }, {
  now: NOW, env: {}, run: { missing: true }, chat: { state: "active", mode: "live", jobState: "active" }, transcript: { exists: true }, children: [], childrenSearched: 50, inbox,
  activeRun: { target: "acme/api#165", kind: "github", host: "mini2", project: "api", backend: "local", flow: "fix", provider: "anthropic", model: "claude-sonnet-5-5", maxTurns: 30, queue: "pi-jobs@mini2", startedAt: iso(NOW - 3 * MIN) }, ...data,
}, { role, readOnly });

// The question of a run that parked in a saved conversation: a set, and who answered it.
const QUESTION = Object.freeze({ id: "7c".repeat(32), state: "open", mode: "resume", cue: "decision", cueWords: "Awaiting your decision", options: "free-text", askCount: 2, generation: 2, askedRunId: ID, askedAt: NOW - 26 * MIN, firstAskedAt: NOW - 90 * MIN, kind: "github", target: "acme/web#516", flow: "frontend-fix" });
const asking = () => endedRecord({ reason: "awaiting-input", question: { id: QUESTION.id, generation: 2, role: "ask", mode: "resume", cue: "decision" } });
const ANSWERED = Object.freeze({ found: true, state: "answered", mode: "none", jobState: "completed", answeringJobId: ANSWER_JOB, says: CHAT_REFUSALS.answering });
const inLine = (set) => ({ record: asking(), data: { chat: ANSWERED, question: { question: { ...QUESTION, ...(set ? { set } : { text: "Name the key's last 4 characters in the error?" }) } }, requestAnswers: { [ID]: { plan: { ...PLAN, jobId: ANSWER_JOB, said: set ? { decision: null, label: null, words: null, set: { asks: false, questions: set.length } } : { decision: null, label: null, words: "Yes, the last 4" } }, auditSeq: 45 } } } });

const refusedFork = (code) => ({ data: { rerunCheck: { ...CHECK, fork: { refusal: code } } } });
const longRef = `openrouter/${"a-model-with-a-long-name-".repeat(3)}x`;

export const RUN_ACTIONS_DRAW = Object.freeze({
  // Once it ended: both forms, then what is left.
  "run-actions-ended.operator": () => drawActions(),
  "run-actions-ended.viewer": () => drawActions({ role: "viewer" }),
  "run-actions-readonly.operator": () => drawActions({ readOnly: true }),
  // A schedule's run in a folder: no form for a day it could not hold, no cap, nothing to fork.
  "run-actions-folder.operator": () => drawActions({ id: "manual:tidy:1764903600000", record: endedRecord({ jobId: "manual:tidy:1764903600000", kind: "local", target: "/srv/notes", triggerType: "cron", artifacts: null }), work: { none: true }, data: { rerunCheck: { ok: true, kind: "cron", model: "anthropic/claude-sonnet-5-5", pool: null, reserve: held(null), fork: { refusal: "fork-target-unsupported" } } } }),
  // Neither is taken: the automation changed, and the session expired.
  "run-actions-changed.operator": () => drawActions({ data: { rerunCheck: { refusal: "the trigger that started this run changed or is gone; start it again from the forge (trigger row 1 runs \"review\" now, not \"frontend-fix\")" }, forkPoints: { refusal: "fork-source-expired" } } }),
  "run-actions-no-session.operator": () => drawActions({ data: { forkPoints: { refusal: "fork-source-missing" } } }),
  "run-actions-venue.operator": () => drawActions({ record: endedRecord({ backend: "openshell" }), data: { forkPoints: { refusal: "openshell-fork-unsupported" } } }),
  "run-actions-fork-refused.operator": () => drawActions(refusedFork("fork-await-input-unsupported")),
  "run-actions-not-started.operator": () => drawActions({ record: endedRecord({ outcome: "failed", reason: "container-never-started", exitCode: 125, artifacts: null, tokens: null, usage: null, dollars: null, loaded: null }), data: { rerunCheck: { ...CHECK, fork: { refusal: "fork-never-started" } }, forkPoints: { refusal: "fork-source-missing" } } }),
  // Its automation lists another model by now, so the form asks for one; and the run draws on no paid balance.
  "run-actions-model-gone.operator": () => drawActions({ data: { rerunCheck: { ...CHECK, pool: null, model: "local/qwen", reserve: { ...held(0), zeroRated: true }, fork: { ...CHECK.fork, models: ["anthropic/claude-opus-5-6"], listed: false, reserve: null } } } }),
  // The queue did not answer: the forms stand and say that the preview looks again.
  "run-actions-unread.operator": () => drawActions({ data: { rerunCheck: { unreachable: true } } }),
  "run-actions-long-names.operator": () => drawActions({ data: { rerunCheck: { ...CHECK, pool: null, model: longRef, fork: { ...CHECK.fork, model: longRef, models: [longRef, `${longRef}-2`] } }, forkPoints: { ok: true, entries: [{ id: "e".repeat(128), parentId: null, type: "message", role: "assistant", positions: ["before", "at"] }] } } }),
  // While it runs: the form and the inbox, and each reason there is no form.
  "run-actions-live.operator": () => drawLive(),
  "run-actions-live.viewer": () => drawLive({ role: "viewer" }),
  "run-actions-live-readonly.operator": () => drawLive({ readOnly: true }),
  "run-actions-live-empty.operator": () => drawLive({ inbox: inboxOf([]) }),
  "run-actions-live-not-armed.operator": () => drawLive({ inbox: inboxOf([], { steer: false, open: false }) }),
  "run-actions-live-not-open.operator": () => drawLive({ inbox: inboxOf([], { open: false }) }),
  "run-actions-live-full.operator": () => drawLive({ inbox: inboxOf(Array.from({ length: 16 }, (_, i) => ({ ...message(1, { state: "delivered" }), id: i.toString(16).padStart(32, "0") }))) }),
  "run-actions-live-unread.operator": () => drawLive({ inbox: { unreachable: true } }),
  // The question it asked, answered and in line: one, and a set of them.
  "run-actions-question.operator": () => drawActions(inLine(null)),
  "run-actions-question-set.operator": () => drawActions(inLine(SET)),
  "run-actions-question-set.viewer": () => drawActions({ role: "viewer", record: asking(), data: { chat: ANSWERED, question: { question: QUESTION } } }),
  "run-actions-question-lost.operator": () => drawActions({ record: asking(), data: { question: { question: { ...QUESTION, mode: "fresh", state: "claimed", lost: true, set: SET, answer: { at: NOW - 9 * MIN, actorKind: "operator", continuation: "gh-question-7c7c7c7c7c7c-2" } } } } }),
});
