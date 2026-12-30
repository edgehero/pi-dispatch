import { piMayGoOn } from "../../run-agent.mjs";
import { refusedBeforeSpend } from "../../costs.mjs";
import { QUEUED_STATES } from "@edgehero/pi-dispatch/chat-mode";
import { CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { lacksOfRecord, needsOfRecord, recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { needWords } from "../trigger-sandbox.mjs";
import { forgeBaseLinkOf, forgeLinkOf, isProgressSnapshot, laterTryWorks } from "../../read-model.mjs";
import { fromNewerRelease } from "../../newer-release.mjs";
import { fixButton } from "./loaded-parts.mjs";
import { recordedSkillSteps } from "@edgehero/pi-dispatch/skill-steps";
import { STEP_NOTES_TEXT, STEP_STATE_WORDS, lastTookText, stepLine, stepStates, stepsFileText, stepsUnreadableText, stepsWhyText } from "../../skill-steps-words.mjs";
import { COUNCIL_ID_RE } from "../../council-view.mjs";
import { choiceHtml, councilHref, saidNoText, sayNoText } from "../council-part.mjs";
import { NO_EXPLANATION, REASON_HELD_TEXT, listed, recordReason } from "../../words.mjs";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { isForgeKind } from "@edgehero/pi-dispatch/forges";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { plural, SEC, MIN, RUN_ID_RE, ageText, bannerCut, canAct, count, hostOperation, msOf, runLink, table, waitsForMachine } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";

/**
 * What the run page's two halves share (issue #1360): a run that still goes on, waits or never started (`run-live.mjs`), and one
 * that has ended (`run-ended.mjs`). The words for a reason, the steps a skill declares and what a record says of its
 * progress stand here, so neither half imports the other's panels. The rules every panel keeps are in `../panels.mjs`'s header.
 */

export const titled = (title, body) => ui.card({ title, body });

export const facts = (pairs) => ui.facts(pairs.filter(([, value]) => value !== null && value !== undefined));

export const recordOf = (view) => view.data?.run?.record ?? null;

/** The run a recovery's id names (`<runId>.rN`), or null. */
export const recoveredFrom = (id) => /^(.+)\.r[1-9][0-9]*$/.exec(id)?.[1] ?? null;

/**
 * The run card's label for the record's `kind`: "Forge" where it names a forge (its value then says which), "Kind" for
 * anything else (`local`, or a kind a newer release added), so a local run is never labelled with a forge.
 */
export const kindLabel = (kind) => (isForgeKind(kind) ? "Forge" : "Kind");

export const hiddenRecord = (view) => !recordOf(view) || refusedBeforeStart(recordOf(view));

// Issue #1293 (PR 6): the terminal chat is folded below the page's own Chat, never beside it as a second way in.
export const command = (jobId, host = null) => ui.fallback([["pi-dispatch", "chat", jobId]], { host: host ? `Run it on ${host}, or a host that holds the session store (PI_SESSIONS_DIR).` : "Run it on a host that holds the session store (PI_SESSIONS_DIR)." });

/**
 * Whether the page's run is RUNNING with no record yet (a record is written at its end): its live transcript exists, a
 * live progress snapshot has not ended, or the queue says the job is active.
 */
export function runningWithoutRecord(view) {
  if (view.data?.run?.record) return false;
  return (view.data?.transcript?.exists === true && view.data.transcript.ended !== true) || (isProgressSnapshot(view.data?.progress) && !view.data.progress.ended) || view.data?.chat?.jobState === "active";
}

/** The way to Let pi go on (issue #1778), beside the button that runs it again: that one would meet the same agent. Null where pi has no share of its models, which the card says. */
export const letPiGoOn = (view, record, kind) => (!piMayGoOn(record) || view.data?.rerunCheck?.pi === false ? null : ui.btn({ href: "#p-wra-pi", label: "Let pi go on", kind, icon: "play" }));

/**
 * Whether the record is a run REFUSED BEFORE IT STARTED (issue #710): a policy outcome (never retried,
 * CONST-RETRY-INFRA-ONLY, so no later attempt of the same id can start) whose record says no spend at all, the cost
 * fold's own `refusedBeforeSpend` (no tokens, no exit code, `budgetReserved: false`). Such a run made no container and
 * no workspace, so its page draws no Progress, no Chat, no transcript section and no sandbox command. A refusal the fold
 * cannot tell from a spend (one that kept its count slot, `over-budget`) keeps those panels, and says what they say.
 */
export function refusedBeforeStart(record) {
  return record !== null && typeof record === "object" && record.outcome === "policy" && refusedBeforeSpend(record);
}

/**
 * The record panels of the run page. With no record they draw NOTHING (issue #710): the empty section is hidden by the
 * stylesheet's `section[data-panel]:empty`, and the outcome banner (`runOutcome`) says once why there is no record,
 * where every panel used to say it again.
 */
export function withRun(title, render) {
  return (view) => {
    const got = view.data?.run;
    if (!got?.record) return html``;
    if (refusedBeforeStart(got.record)) return html``;
    return titled(title, render(got.record, view, got.source));
  };
}

/**
 * A nested reason's sentence (issue #710): the catalog's table for the record field (`session.reason`,
 * `recoverSkipped`, `plan.reason`), its fixed text with the Markdown backticks dropped (a facts value is plain text), or
 * "no explanation yet" for a token the catalog does not know. The token itself is printed beside it by the caller.
 */
export function nestedText(field, token) {
  const said = explainReason(token, { field });
  return said.known ? said.sentence.replace(/`/g, "") : NO_EXPLANATION;
}

/** What the banner says of a record that names no reason, by its outcome word. */
export const NO_REASON_TEXT = Object.freeze({
  completed: "The run finished, and its record names no reason to say more.",
  refused: "The run was refused, and its record names no reason.",
  failed: "The run failed, and its record names no reason. Its exit code and the worker log say more.",
});

/**
 * A live transcript whose read failed (`data.transcript.unreachable`), said the same at every place the page mentions
 * the transcript (issue #962): never "no longer kept" or a reason the run has none, which only a read can say.
 */
export const TRANSCRIPT_UNREAD_TEXT = "The live transcript could not be read; the next update tries again.";

/**
 * Issue #1336: a run a person started now says so, and what it skipped; an operator reads who (the audit log's row names
 * them too). Null for every other record.
 */
export function startedNowHtml(r, view) {
  const s = r?.startedNow;
  if (s === null || typeof s !== "object" || (s.skipped !== "date" && s.skipped !== "check")) return null;
  const what = s.skipped === "date" ? "its date" : "its wait check";
  const who = view?.role === "operator" && typeof s.by === "string" && /^[a-z0-9][a-z0-9._-]{0,31}$/.test(s.by) ? html`, as <span class="code">${s.by}</span>` : null;
  return html`<p>A person started it now, skipping ${what}${who}.</p>`;
}

/**
 * The console page that fixes what a refusal names (issue #849), beside the catalog's own "What to do", which stays word for word (`INT-REASON-CATALOG`).
 * Only pages with a form that fixes it, and only for a run refused on this console's own host (`data.selfHost`), since the secret profiles a page writes
 * are this host's. REJECTED: links to pages that only show the problem (subscription authentication, egress, MCP servers); a provider key, which the page
 * writes only under the host-setup grant; and an invalid settings overlay, which the settings form refuses to change until the file is fixed by hand: a
 * button there would send a person somewhere that cannot do it. A test holds each
 * key to a catalog token and each link to a page's own panel.
 */
export const REASON_FIXES = Object.freeze({
  "secret-profile-unknown": Object.freeze({ label: "Declare it on Secrets", href: `${hrefOf("secrets")}#p-secret-add`, icon: "key" }),
  "secret-bundle-profile-unknown": Object.freeze({ label: "Declare it on Secrets", href: `${hrefOf("secrets")}#p-secret-add`, icon: "key" }),
  "secret-bundle-profile-ambiguous": Object.freeze({ label: "Open Secrets", href: `${hrefOf("secrets")}#p-secret-bundles`, icon: "key" }),
  // Issue #1542 (the WorkChain card): its automation was deleted while it waited.
  "automation-gone": Object.freeze({ label: "Pick another automation", href: hrefOf("automation"), icon: "chev-r" }),
});

/**
 * How many runs the banner says a run queued from /outbox: the children the search found, "at least" that many where
 * the search was incomplete (`childrenIncomplete`, issue #962), and with none found then, that the number is not known,
 * never "0 runs" over pages nobody read.
 */
export function queuedText(data) {
  const n = Array.isArray(data?.children) ? data.children.length : 0;
  if (!data?.childrenIncomplete) return `It queued ${plural(n, "run")} from /outbox`;
  return n > 0 ? `It queued at least ${plural(n, "run")} from /outbox (the search for them was incomplete)` : "How many runs it queued from /outbox is not known (the search for them was incomplete)";
}

/** A step's duration: `1.2 s`, `40s`-style past a minute, or `-` when pi recorded none (the tool never ran). */
export function stepDuration(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return "-";
  return ms < MIN ? `${(ms / SEC).toFixed(1)} s` : ageText(ms);
}

/**
 * What the page calls the tool calls a run made. "Steps", as ever; but where the run's skill declares steps (issue #1355),
 * readable or not, or the panel says that it declares none (`possibleCalls`), that word is the skill's, and the calls are
 * tool calls, so one panel has one meaning for each.
 */
const CALL_WORDS = Object.freeze({
  steps: Object.freeze({ many: "Steps", failed: "Failed steps", interrupted: "Interrupted steps", sum: "Sum of step durations", longest: "Longest step", longestInterrupted: "Longest interrupted step", by: "Steps by tool", count: "steps", recent: "Recent steps", none: "No step has finished yet.", idle: "No step is running." }),
  calls: Object.freeze({ many: "Tool calls", failed: "Failed tool calls", interrupted: "Interrupted tool calls", sum: "Sum of tool call durations", longest: "Longest tool call", longestInterrupted: "Longest interrupted tool call", by: "Tool calls by tool", count: "tool calls", recent: "Recent tool calls", none: "No tool call has finished yet.", idle: "No tool is running." }),
});

export const callWords = (declared, guessed = null) => ((declared ?? guessed) === null ? CALL_WORDS.steps : CALL_WORDS.calls);

/**
 * The declared steps of an ended run, from its record, under their own heading; null for a skill that declares none.
 * `notes` are its steps key's, while that lives and is this attempt's, for an operator.
 */
export function recordSteps(r, notes = null) {
  const steps = declaredSteps(recordedSkillSteps(r?.skillSteps), { completed: r?.outcome === "completed", notes });
  return steps === null ? null : html`<h3>The skill's steps</h3>${steps}`;
}

/**
 * The skills a run's own skill names in its text, where it declares no steps (issue #1355, the WorkRunCalm card's Possible
 * calls), from what was last read of its repository or folder; nothing where that was not read. A guess, and said as one.
 */
const skillName = (name) => html`<code class="wf-mono">${name}</code>`;

export function possibleCalls(view) {
  const p = view.data?.possibleCalls ?? null;
  if (p === null) return null;
  return html`<h3>The skill's calls</h3><p class="wf-sys__l">${ui.icon("chain", { size: "sm" })} <b>Possible calls:</b> ${p.names.map((name, i) => html`${i === 0 ? "" : ", "}${skillName(name)}`)}. Named in the text of ${skillName(p.skill)} at ${p.commit.slice(0, 7)} on ${p.where}. It is a guess, not a step, and nothing counts or decides on it.</p>`;
}

/** Each step's mark (the WorkRunLiveCalm card's list): the row's class, its icon, and the word a screen reader gets. */
const STEP_MARKS = Object.freeze({ done: ["wf-step wf-step--done", "done"], now: ["wf-step wf-step--now", "running"], last: ["wf-step", "flag"], next: ["wf-step wf-step--next", "minus"] });

/**
 * The steps a run's skill declares (issue #1355), for every role: which one it is on, the list with what is done, now and
 * not reached, and the file and commit they were read from. The names are the file's, read before the agent ran, so a
 * viewer reads them where a phase name is the agent's and an operator's alone; the template escapes them like any text.
 * A run that did not report against its steps says why, and unreadable ones name the line. Null for a skill that
 * declares none, and the panel is then what it was.
 *
 * A step that uses a skill says which under its name, one level: what that skill's own steps are is its own page's.
 *
 * `notes` is `[{ step, note }]`, the agent's last note on each step, drawn under its name as the WorkRunCalm card draws it:
 * the agent's words, so a caller passes them for an operator alone, and null for a viewer and where there are none to read.
 *
 * `lastTook` is how long each step took the last time (issue #1603), for every role, beside a step that is not done yet: a skill
 * whose steps changed since has none.
 */
function declaredSteps(s, { running = false, completed = false, phase = null, notes = null, lastTook = null } = {}) {
  if (s === null || s === undefined) return null;
  if (s.unreadable) return html`<p class="wf-sys__l">${stepsUnreadableText(s)}</p>`;
  const why = stepsWhyText(s);
  // Only a run whose reports were read says which steps it reached; any other list is the names alone, none marked unreached.
  const states = Array.isArray(s.reached) ? stepStates(s, { running, completed }) : null;
  const noteOf = new Map((why === null ? notes ?? [] : []).map(({ step, note }) => [step, note]));
  const row = (step, state, note, last) => {
    const [cls, icon] = state === null ? ["wf-step", "minus"] : STEP_MARKS[state];
    return html`<li class="${cls}"${state === "now" ? html` aria-current="step"` : null}>${ui.icon(icon, { size: "sm" })}<span>${step.name}${state === null ? null : html`<span class="sr">, ${STEP_STATE_WORDS[state]}</span>`}${step.uses === undefined ? null : html`<small class="wf-stepnote">calls <code class="wf-mono">${step.uses}</code></small>`}${last === null ? null : html`<small class="wf-stepnote">${last}</small>`}${note === undefined ? null : html`<small class="wf-stepnote">${note}</small>`}</span></li>`;
  };
  const list = html`<ol class="wf-steps">${s.steps.map((step, i) => row(step, states?.[i] ?? null, noteOf.get(i), states?.[i] === "done" ? null : lastTookText(lastTook?.[i])))}</ol>`;
  return html`${why === null ? html`<p class="run-phase">${stepLine(s, { running, done: phase?.done ?? null, total: phase?.total ?? null })}</p>` : null}${list}<p class="wf-sys__l">The steps ${skillName(s.skill)} declares, read from ${stepsFileText(s)}.${why === null ? "" : ` ${why}`}${noteOf.size > 0 ? ` ${STEP_NOTES_TEXT.operator}` : ""}</p>`;
}

/** The run record's `progress`, rebuilt by the worker's own rule (`recordedProgress`): integers and closed keys only. */
export function recordProgressBody(r, guessed = null) {
  const p = recordedProgress(r?.progress);
  if (p === undefined) return null;
  const declared = recordedSkillSteps(r?.skillSteps);
  const z = (v) => (Number.isSafeInteger(v) ? count(v) : "0");
  const tools = p.tools ? Object.entries(p.tools) : [];
  // A run that reported its skill's steps says them as steps, below, and not a second time as phases.
  const phased = declared?.reported !== true;
  const words = callWords(declared, guessed);
  return html`${facts([
    ["Turns", z(p.turns)],
    [words.many, z(p.steps)],
    [words.failed, z(p.failed)],
    [words.interrupted, z(p.interrupted)],
    // A sum, not wall time: steps the model ran in parallel overlap, so this can exceed the run's own duration.
    [words.sum, Number.isSafeInteger(p.toolMs) ? stepDuration(p.toolMs) : "-"],
    [words.longest, Number.isSafeInteger(p.longestStepMs) ? stepDuration(p.longestStepMs) : "-"],
    [words.longestInterrupted, Number.isSafeInteger(p.longestInterruptedMs) ? stepDuration(p.longestInterruptedMs) : null],
    ["Phases declared", phased ? z(p.phasesDeclared) : null],
    ["Last phase", phased && Number.isSafeInteger(p.lastPhaseIndex) ? `${p.lastPhaseIndex + 1} of ${count(p.phasesDeclared)}` : null],
  ])}${tools.length > 0 ? table(words.by, ["Tool", { num: words.many }], tools.map(([name, n]) => html`<tr><td class="mono">${name}</td><td class="num">${count(n)}</td></tr>`), "") : null}`;
}

/** The run's own note, the agent's words: an operator's alone. */
const runNote = (g) => (g.note !== null ? html`<p class="run-note">${ui.icon("runs", { size: "sm" })}<span>Note from the run: ${g.note}</span></p>` : null);

/**
 * The live snapshot's phase section; a run that reports its skill's declared steps draws those in its place (issue
 * #1355). The integers (which phase of how many, done of total) are a list's own facts and
 * every role gets them; the NAMES, the bar and the note are the model's words and go to an operator alone, escaped by
 * the template (the worker already escaped the control class; this is the second belt). A `phase.index` past the list
 * (the worker's size cut) shows no name rather than a neighbour's.
 */
export function phaseBody(g, operator, { running = false } = {}) {
  const f = g.phase;
  const s = g.skillSteps ?? null;
  if (s?.reported === true) return html`${declaredSteps(s, { running, phase: f, notes: operator ? g.stepNotes : null, lastTook: running ? g.stepsLastTook : null })}${operator ? null : html`<p class="card__sub">${STEP_NOTES_TEXT.viewer}</p>`}`;
  // A skill whose steps did not read, or an image that does not take them: the phases as ever, and what was declared under them.
  if (!f && g.phases.length === 0) return html`${ui.noProgress("The worker reports no phase progress.")}${declaredSteps(s)}`;
  const total = f ? Math.max(g.phases.length, f.index + 1) : g.phases.length;
  return html`${f ? html`<p class="run-phase">Phase ${f.index + 1} of ${count(total)}${f.done !== null ? `: ${count(f.done)}${f.total !== null ? ` of ${count(f.total)}` : ""} done` : ""}</p>` : null}${ui.phases({ names: Array.from({ length: total }, (_, i) => operator ? g.phases[i] ?? `Phase ${i + 1}` : `Phase ${i + 1}`), index: f?.index ?? 0, done: f?.done, total: f?.total })}${operator ? runNote(g) : html`<p class="card__sub">Phase names and the run's note are shown to operators only.</p>`}${declaredSteps(s)}`;
}

/**
 * What the run page says of a sandbox whose manifest this host read and refused (`sandboxRetentionOf`'s `why`), when
 * the pane's own words (`reason`) would not read as a sentence after "Its workspace is".
 */
export const SANDBOX_KEPT_TEXT = Object.freeze({
  "retention-off": "Its workspace was not kept: sandbox retention is off on this host (PI_SANDBOX_RETENTION_HOURS=0).",
  swept: "Its workspace is no longer kept on this host: it was swept after its retention window, or never kept.",
  // Issue #761: the manifest's version is above what this release reads, so no shell of it opens the workspace; the
  // retention sweep still honours its deadline, which keeps its meaning in every version.
  "manifest-newer": "Its workspace was kept by a newer pi-dispatch, whose manifest this release cannot read: open it with the pi-dispatch of that release on its host.",
});

/** Issue #1240: for a run that was a council's, its council's own page, where its votes and their count are; null for any other. */
export const COUNCIL_VOTES = "Its votes and the count";

export const councilHrefOf = (r) => (COUNCIL_ID_RE.test(r?.council?.id ?? "") && typeof r.project === "string" && r.project !== "" ? councilHref(r.project, r.council.id) : null);

export const councilLink = (r) => (councilHrefOf(r) === null ? null : html`<a class="link" href="${councilHrefOf(r)}">${COUNCIL_VOTES}</a>`);

/** The reasons of a run that stopped to ask a person: its page draws the request it waits on (`request.mjs`). */
export const ASKING = Object.freeze(["awaiting-input", "awaiting-approval"]);

/**
 * Issue #1321: what its job asked of a host, as its record keeps it, and which label the host that refused it did not hold; or null
 * (no row) for a run that asked nothing or an older record.
 */
export const neededText = (r) => {
  const [needs, lacks] = [needsOfRecord(r), lacksOfRecord(r)];
  return needs.length === 0 ? null : `${listed(needs.map(needWords))}${lacks.length === 0 ? "" : `; its host did not hold ${listed(lacks.map(needWords))}`}`;
};

/**
 * Whether the page is an ENDED run's (issue #1360, the WorkRunCalm card): its record is there and nothing of its job goes on. One
 * rule for the whole page: the panels a run draws, its head and its transcript's fold each ask it, so no two of them can
 * disagree, and a live update that brings the record swaps them all.
 *
 * Not ended, and so the page a live run has: no record; a run refused before it started (it has nothing an attempt leaves);
 * one that waits for its machine (issue #1422, `waitsForMachine`); one that stopped to ask a person; one whose job is running or in line again under the same id, by the queue's word or by a
 * progress key that began after the record ended (an infra retry keeps the id), also where that later try ended and its own record
 * is not here yet: the record here is not the run's end; one a recovery goes on from right now, by either. A
 * queue that could not be read says nothing either way, and the record then decides: it is only written at an end.
 */
export function runEnded(view) {
  const r = recordOf(view);
  if (r === null || typeof r !== "object") return false;
  if (fromNewerRelease(r)) return true;
  if (refusedBeforeStart(r) || ASKING.includes(recordReason(r))) return false;
  const chat = view.data?.chat ?? null;
  if (waitsForMachine(view.data)) return false;
  if (chat?.jobState === "active" || (typeof chat?.jobState === "string" && QUEUED_STATES.includes(chat.jobState))) return false;
  if (recordReason(r) === "recovery-enqueued" && [chat?.activeJobId, chat?.queuedJobId].some((id) => typeof id === "string" && id !== r.jobId)) return false;
  const own = view.data?.progress;
  // Of a run that went on as a recovery, a key that has not ended is that recovery's, or the lost attempt's last word while it waits:
  // so where the queue answered and holds no recovery any more, that word is over too.
  const next = view.data?.progressContinues ?? null, mayGoOn = typeof next?.as === "string" || chat === null || Boolean(chat.unreachable);
  if (next !== null ? mayGoOn && isProgressSnapshot(own) && !own.ended : isProgressSnapshot(own) && own.startedAt > msOf(r.endedAt)) return false;
  return !laterTryWorks(view.data);
}

/** What an ended run's reason says (issue #710): the catalog's sentence, the token with "no explanation yet", or that the record names none. */
export function reasonHtml(view, { token, said, word }) {
  if (said?.known) return ui.withCode(said.sentence);
  if (token) return html`${bannerCut(token)}, ${NO_EXPLANATION}.`;
  if (recordOf(view)?.reasonHeld === true) return html`${word === "refused" ? "The run was refused. " : word === "failed" ? "The run failed. " : ""}${REASON_HELD_TEXT}`;
  return html`${NO_REASON_TEXT[word] ?? NO_REASON_TEXT.failed}${word === "failed" ? view.role === "operator" ? " The Fleet page's failed list may say more." : " Failure reasons are shown to operators only." : ""}`;
}

/** The runs it queued from /outbox and the requests refused past the cap, or null for a run that queued none. */
export function queuedChildrenHtml(r, view) {
  if (!((view.data?.children?.length ?? 0) > 0 || r.chainRefused > 0)) return null;
  return html`<p>${queuedText(view.data)}${r.chainRefused > 0 ? `, and ${r.chainRefused} more requests were refused: a job may queue at most ${view.data?.chainMaxPerJob ?? CHAIN_MAX_PER_JOB_DEFAULT}` : ""}. ${view.data?.children?.map((child) => runLink(child.jobId))}</p>`;
}

/**
 * An operator's ways to where what went wrong is fixed: the proxy's Start on its host, what did not load (`lacked`), the
 * page that holds the reason's setting, and the configuration page with this refusal named. `after` stands between the
 * reason's and the configuration's.
 */
export function fixActions(r, view, { token, lacked, after = null }) {
  const here = typeof view.data?.selfHost === "string" && view.data.selfHost !== "" && r.host === view.data.selfHost;
  const reasonFix = token && here && canAct(view) && Object.hasOwn(REASON_FIXES, token) ? REASON_FIXES[token] : null;
  // Issue #1293: a run refused because its host's egress proxy was stopped gets Start the proxy on that host, the host's own
  // worker starting it after its checks (the host request `egress-start`); the catalog's "What to do" above stays word for word.
  const proxyStart = token === "egress-proxy-missing" && typeof r.host === "string" && r.host !== "" && canAct(view) ? hostOperation(view, { action: "egress-start", host: r.host, label: `Start the proxy on ${r.host}`, icon: "running", argv: ["pi-dispatch", "up"], cls: "card__sub" }) : null;
  const fixLink = r.outcome === "policy" && !ASKING.includes(token) && /^[a-f0-9]{64}$/.test(r.touchScopeId ?? "") ? ui.btn({ href: `${hrefOf("settings-defaults")}?becauseRun=${encodeURIComponent(r.jobId)}`, label: "Fix configuration", kind: "sm", icon: "config" }) : null;
  return html`${proxyStart}${lacked ? lacked.fixes.map((fix) => fixButton(fix, { repositoryHref: forgeBaseLinkOf(r, view.env) })) : null}${reasonFix ? ui.btn({ href: reasonFix.href, label: reasonFix.label, kind: "sm", icon: reasonFix.icon }) : null}${after}${fixLink}`;
}

/** `RUN_ID_RE` where the run's own page needs it: an id the page may put in a link or a command. */
export const runIdOf = (view) => (typeof view.query?.id === "string" && RUN_ID_RE.test(view.query.id) ? view.query.id : null);

/** A task's pull request as its work record has it, `{ kind, pr, label, href }`, or null for one with none: a record on a pull request is its own, also before the first look says where it stands. */
export function workPull(r, view) {
  const item = typeof r?.item === "string" ? /^([a-z]+):(.+)([#!])([0-9]+)$/.exec(r.item) : null;
  const sep = item !== null && (item[1] === "gitlab" || item[1] === "azure") ? "!" : "#";
  const pr = r?.pr ?? (r?.type === "pull_request" && item !== null ? { number: Number(item[4]), state: null, ours: null } : null);
  if (pr === null) return null;
  return { kind: item?.[1] ?? null, pr, label: `${sep}${pr.number}`, href: item === null ? null : forgeLinkOf({ kind: item[1], target: `${item[2]}${sep}${pr.number}` }, view.data?.env ?? view.env ?? {}) };
}

/** Issue #1241: the council whose settle let this run go on with nobody asked, and a person's no to it; null for every other run. */
export function letGoOnBy(view) {
  const r = recordOf(view);
  const c = view.data?.runCouncil ?? null;
  if (c === null) return r?.startedBy === "council" ? "its project's council: no person answered" : null;
  return html`<a class="link" href="${councilHref(c.project, c.id)}">${c.project}'s council</a>: ${c.members.length} of ${c.members.length} chose ${choiceHtml(c) ?? "the same"}, and no person answered${c.person === null ? null : `. A person said no to it: they ${saidNoText(c)}`}`;
}

/** The same on the page of a run that waits or works, which is while a no still stops something, with how a person says it. */
export function letGoOnHtml(view, { works = false } = {}) {
  const c = view.data?.runCouncil ?? null;
  if (recordOf(view) || c === null) return null;
  if (c.person !== null) return html`<p>${c.project}'s council let it go on, and a person said no to it: they ${saidNoText(c)}.</p>`;
  const n = c.members.length;
  return html`<p><a class="link" href="${councilHref(c.project, c.id)}">${c.project}'s council</a> let it go on, with nobody asked: ${n} of ${n} chose ${choiceHtml(c) ?? "the same"}. ${sayNoText(view, c, { it: "it", state: works ? "works" : "waits" })}</p>`;
}
