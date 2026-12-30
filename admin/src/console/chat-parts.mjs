/**
 * What the fleet chat's page shows of a conversation's messages (issue #1191; the WorkAssistantCalm and
 * WorkAssistantChanges cards since #1364), as plain values: no markup, no DOM. The console draws them twice, from the same values: the page's own HTML
 * for a conversation as it was kept (`panels/chat.mjs`), and the browser bundle for the answer as it streams
 * (`chat-client.mjs`), so a message reads the same whichever drew it.
 *
 * A message is the AI SDK's UI message (`{ id, role, parts }`), as the fleet chat's harness streams it and the console
 * keeps it. A part becomes one of:
 *   `{ kind: "text", text }`, the model's words or the person's;
 *   `{ kind: "reasoning", text }`, the model's thought, drawn folded;
 *   `{ kind: "tool", name, words, state, outside, proposal, personOnly, done, error }`, one tool call: what it did in
 *     words, its state (`running`, `done`, `waiting` for the person's confirm, `failed`), whether its answer held text from outside, and for a write what
 *     came of it (a proposal for the person's confirm, a person-only action described, or a write made);
 *   `{ kind: "note", text }`, the console's own line in a conversation (a proposal the person confirmed);
 *   and on a tool's part, `ask` or `askRoles` (issue #1235): a question the fleet chat asked with buttons or with a select
 *     for each role, whose state the conversation decides (`askStates`);
 * and anything else (a step's start, a part this console does not draw) is left out.
 */

import { formatMicros } from "@edgehero/pi-dispatch/money";

/** Each tool's words on its row: what it does, said as done. */
export const CHAT_TOOL_WORDS = Object.freeze({
  dispatch_status: "Read the fleet's state",
  dispatch_waiting: "Read what waits and why",
  dispatch_runs: "Read runs",
  dispatch_residents: "Read the residents",
  dispatch_resident_pause: "Pause a resident",
  dispatch_resident_resume: "Resume a resident",
  dispatch_resident_restart: "Restart a resident",
  dispatch_merge_stop: "Stop all merging",
  dispatch_merge_shadow: "Put merging back in shadow",
  dispatch_trigger_fire: "Fire a trigger",
  dispatch_cancel: "Cancel a job",
  dispatch_pause: "Pause everything",
  dispatch_resume: "Resume everything",
  // Issue #1292: the writes the console has, and the answer card.
  dispatch_answer: "Drafted an answer for you",
  // Issue #1310: a goal as several tasks, as a card.
  dispatch_plan: "Drafted a plan for you",
  dispatch_goals_organise: "Let pi organise the goals",
  dispatch_trigger_add: "Add a trigger",
  dispatch_trigger_edit: "Change a trigger",
  dispatch_trigger_delete: "Delete a trigger",
  dispatch_trigger_off: "Switch an automation off",
  dispatch_trigger_on: "Switch an automation on",
  dispatch_trigger_name: "Name an automation",
  dispatch_pause_add: "Add a pause window",
  dispatch_pause_edit: "Change a pause window",
  dispatch_pause_delete: "Delete a pause window",
  dispatch_limit_add: "Add a scoped limit",
  dispatch_limit_edit: "Change a scoped limit",
  dispatch_limit_delete: "Delete a scoped limit",
  dispatch_project_add: "Add a project",
  dispatch_project_edit: "Change a project",
  dispatch_project_delete: "Delete a project",
  dispatch_council_narrow: "Narrow a council",
  dispatch_council_mandate: "Let a council decide more",
  dispatch_council_notes: "Drafted your decision notes",
  dispatch_artifact_pin: "Pin to Home",
  dispatch_artifact_unpin: "Unpin from Home",
  dispatch_list_move: "Move a list's items",
  dispatch_list_pin: "Pin a list's item",
  dispatch_list_unpin: "Unpin a list's item",
  // Issue #1364: every tool has its words; a test fails for one that has none.
  dispatch_work: "Read the tasks",
  dispatch_parked: "Read Needs you",
  dispatch_projects: "Read the projects",
  dispatch_automation: "Read the automations",
  dispatch_spend: "Read what was spent",
  dispatch_fleet: "Read the machines",
  dispatch_page: "Read a page of the console",
  dispatch_roadmap: "Read a roadmap",
  dispatch_starters: "Read the starters",
  dispatch_models: "Read the models",
  dispatch_roadmap_move: "Move on a roadmap",
  dispatch_roadmap_add: "Put a task on a roadmap",
  dispatch_roadmap_make: "New issue on a roadmap",
  dispatch_roadmap_pin: "Pin on a roadmap",
  dispatch_roadmap_unpin: "Unpin on a roadmap",
  dispatch_roadmap_apply: "Apply a roadmap request",
  dispatch_roadmap_dismiss: "Leave a roadmap as it is",
  dispatch_roadmap_view: "Change how a roadmap opens",
  dispatch_roadmap_drive_on: "Let a roadmap start work",
  dispatch_roadmap_drive_off: "Stop a roadmap starting work",
  dispatch_roadmap_drive_stop: "Stop every roadmap starting work",
  dispatch_view_propose: "Propose a view of a project",
  dispatch_view_default: "Choose the view a project opens with",
  dispatch_starter_apply: "Set up a starter",
  dispatch_starter_upgrade: "Upgrade a starter",
  dispatch_starter_undo: "Undo a starter",
  dispatch_resident_add: "New always-on automation",
  dispatch_resident_edit: "Change an always-on automation",
  dispatch_resident_delete: "Delete an always-on automation",
  dispatch_set: "Change a setting",
  dispatch_run: "Start a run in a folder",
  dispatch_rerun: "Run again",
  dispatch_retry_failed: "Try failed jobs again",
  dispatch_remove_failed: "Clear failed jobs",
  dispatch_wait_cancel: "Cancel a job that waits",
  dispatch_envelope_set: "Change what may be spent",
  dispatch_priorities_set: "Split the money between projects",
  dispatch_allocation_revert: "Put an earlier split back",
  dispatch_ask_choice: "Asked you",
  dispatch_ask_roles: "Asked which model does what",
  read: "Read a doc",
  grep: "Searched the docs",
  glob: "Listed docs",
  ls: "Listed docs",
});

/** Issue #1235: the words of a form card once it is answered, or answered in words instead. */
export const CHAT_ASK_CLOSED_WORDS = "Answered in a later message.";
export const CHAT_ASK_ROLES_QUESTION = "Which model does each role's work?";
const ASK_KEY_RE = /^[a-z0-9][a-z0-9-]{0,31}$/;
const ROLE_RE = /^[a-z][a-z0-9_-]{0,31}$/;
const MODEL_REF_RE = /^[A-Za-z0-9@~][A-Za-z0-9_./:@~+-]{0,299}$/;

/** A `dispatch_ask_choice` answer as kept, rebuilt: `{ question, choices: [{ key, label, detail? }], multi }`, or null. */
function askOf(out) {
  if (text(out.question) === "" || !Array.isArray(out.choices) || out.choices.length < 2 || out.choices.length > 8) return null;
  const choices = [];
  for (const c of out.choices) {
    if (!isObject(c) || !ASK_KEY_RE.test(text(c.key)) || text(c.label) === "" || choices.some((x) => x.key === c.key)) return null;
    choices.push({ key: c.key, label: c.label, ...(text(c.detail) !== "" ? { detail: c.detail } : {}) });
  }
  return { question: out.question, choices, multi: out.multi === true };
}

/** A `dispatch_ask_roles` answer as kept, rebuilt: `{ why, roles: [{ role, options, suggested }] }`, or null. */
function askRolesOf(out) {
  if (!Array.isArray(out.roles) || out.roles.length < 1 || out.roles.length > 4) return null;
  const roles = [];
  for (const r of out.roles) {
    if (!isObject(r) || !ROLE_RE.test(text(r.role)) || !Array.isArray(r.options) || r.options.length < 1 || r.options.length > 16 || !r.options.every((o) => MODEL_REF_RE.test(text(o)))) return null;
    if (roles.some((x) => x.role === r.role)) return null;
    roles.push({ role: r.role, options: [...r.options], suggested: r.options.includes(r.suggested) ? r.suggested : r.options[0] });
  }
  return { why: text(out.why) || null, roles };
}

/**
 * Issue #1292 (the owner's decision, 2026-12-07): an answer card's words. Its head, what each kind of item is called, the
 * decision words, the reason's label, and what it says once confirmed.
 */
/** What an answer card answers: a run's approval, a run's question, an always-on automation's question, a To do. */
export const CHAT_ANSWER_KINDS = Object.freeze(["approval", "question", "resident", "todo"]);
export const CHAT_ANSWER_DECISIONS = Object.freeze({ approve: "Approve", decline: "Decline" });
/** Issue #1470: what a To do's card says became of it, by its body's own word, and what it says once confirmed. */
export const CHAT_TODO_SAYS = Object.freeze({ done: "Done", cannot: "I can't do it", lookup: "Look it up itself", self: "Do it itself", another: "Do it another way", leave: "Leave it out", ordered: "Ordered, not in yet", remind: "Remind me" });
const ANSWER_ACTIONS = Object.freeze(["parked-answer", "question-answer", "todo-report", "todo-hold"]);
/** A day of a card's body (`YYYY-MM-DD`) in words, or null: with its year always, since a conversation is read long after it was held and a card has no clock. */
function dayWords(day) {
  const at = /^\d{4}-\d{2}-\d{2}$/.test(text(day)) ? new Date(`${day}T00:00:00Z`) : null;
  return at === null || Number.isNaN(at.getTime()) ? null : `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][at.getUTCDay()]} ${at.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][at.getUTCMonth()]} ${at.getUTCFullYear()}`;
}
/** What a To do's card binds, from its body alone: `{ says, facts, text }`, or null where the body says nothing a To do takes. */
function todoSaid(action, body) {
  const word = action === "todo-report" ? (["done", "cannot", "lookup", "self", "another", "leave"].includes(body.outcome) ? body.outcome : null) : ["ordered", "remind"].includes(body.hold) ? body.hold : null;
  const day = dayWords(action === "todo-report" ? body.date : body.day);
  if (word === null || (action === "todo-hold" && day === null)) return null;
  return { says: CHAT_TODO_SAYS[word], facts: [...(text(body.reference) !== "" ? [`Reference: ${body.reference}`] : []), ...(day === null ? [] : [action === "todo-report" ? `Date: ${day}` : `Asks again on ${day}`])], text: text(body.note) || null };
}
const CHOICE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,23}$/;

/**
 * An answer card's view (issue #1292), or null: what it answers (`kind`, `run`, `resident`, `item`, `cue`, `page`, a
 * console path), the fleet chat's reason (`why`), and the answer itself read from the BODY the card binds, never from the
 * card's words: `choice` (`{ key, label }`, the label the card said when its key is the body's), `decision`, and `text`,
 * whole. So what the card shows is what the console's preview of that body sends.
 */
export function answerViewOf(a, action, body) {
  if (!isObject(a) || !ANSWER_ACTIONS.includes(action) || !isObject(body) || !CHAT_ANSWER_KINDS.includes(a.kind)) return null;
  // Issue #1470: a To do's card is a report or a hold, and nothing else is.
  const todo = action.startsWith("todo-") ? todoSaid(action, body) : null;
  if (action.startsWith("todo-") !== (a.kind === "todo") || (a.kind === "todo" && todo === null)) return null;
  const key = CHOICE_KEY_RE.test(text(body.choice)) ? body.choice : null;
  const said = isObject(a.said) && isObject(a.said.choice) && a.said.choice.key === key && text(a.said.choice.label) !== "" ? a.said.choice.label : null;
  const decision = Object.hasOwn(CHAT_ANSWER_DECISIONS, body.decision) ? body.decision : null;
  const page = /^\/(run\?id=|automation\/residents\/)[^\s]{1,300}$/.test(text(a.page)) ? a.page : null;
  return {
    kind: a.kind,
    run: text(a.run) || null,
    resident: text(a.resident) || null,
    item: text(a.item) || null,
    cue: text(a.cue) || null,
    page,
    why: text(a.why) || null,
    choice: key !== null ? { key, label: said } : null,
    decision,
    text: todo !== null ? todo.text : typeof body.text === "string" && body.text !== "" ? body.text : null,
    ...(Array.isArray(body.answers) ? { set: setSaid(a.said, body.answers) } : {}),
    ...(todo === null ? {} : { todo: { says: todo.says, facts: todo.facts } }),
  };
}


/**
 * A set's answers as its card lists them (issue #1364): every question the console read, in its order, with what the BODY sends for it,
 * a label only where it is that choice's; an answer that names none of them by its key, so nothing is sent unseen.
 * `[{ question, says, note, open }]`.
 */
function setSaid(said, answers) {
  const rows = isObject(said) && Array.isArray(said.set) ? said.set.filter((r) => isObject(r) && text(r.key) !== "") : [];
  const given = answers.filter(isObject);
  const one = (a, r) => {
    const own = text(a.words) !== "" ? [a.words, "in your own words"] : text(a.ask) !== "" ? [a.ask, "a question back to pi, which it answers first"] : null;
    if (own !== null) return { question: text(r?.question) || text(a.key), says: own[0], note: own[1], open: false };
    const label = r !== null && r.choice === a.choice && text(r.label) !== "" ? r.label : text(a.choice);
    return { question: text(r?.question) || text(a.key), says: label, note: r?.suggested === true && r.choice === a.choice ? "pi suggests this" : text(r?.suggests) !== "" ? `pi suggests ${r.suggests}` : "", open: false };
  };
  return [
    ...rows.map((r) => {
      const a = given.find((g) => g.key === r.key);
      return a ? one(a, r) : { question: text(r.question) || r.key, says: "Yours to decide", note: text(r.suggests) !== "" ? `pi suggests ${r.suggests}` : "pi suggests nothing", open: true };
    }),
    ...given.filter((g) => !rows.some((r) => r.key === g.key)).map((g) => one(g, null)),
  ];
}
/** How many questions of an answer card's set have no answer yet: such a card cannot be confirmed, and waits for nobody. A question back leaves the rest open on purpose. */
export const setOpen = (proposal) => (Array.isArray(proposal?.answer?.set) && !(proposal.body.answers ?? []).some((a) => text(a?.ask) !== "") ? proposal.answer.set.filter((r) => r.open).length : 0);

/** An answer card's choice in words (issue #1292): `Choose "label" (key)`, or the key alone where no label was read. */
export const answerChoiceWords = (choice) => choice.label || choice.key;

/**
 * An answer card's ask (issue #1292): `chat=<conv>&card=<call>`, the header the console's preview judges the card by, or
 * null where either is missing, or the call is not one a card is kept under.
 */
export function answerAskedBy(conv, call) {
  if (typeof conv !== "string" || !/^[a-z0-9][a-z0-9-]{7,63}$/.test(conv) || typeof call !== "string" || !/^[A-Za-z0-9_][A-Za-z0-9_.:|-]{0,127}$/.test(call)) return null;
  return `chat=${encodeURIComponent(conv)}&card=${encodeURIComponent(call)}`;
}

/** The note a confirmed answer card leaves in its conversation (issue #1292), one line within the note's bound. */
export function answerNoteText(proposal) {
  const a = proposal?.answer ?? null;
  const what = a?.resident ? `resident ${a.resident}'s question` : a?.run ? `run ${a.run}` : "the question";
  const said = a?.choice ? `the choice ${a.choice.key}` : a?.decision ? (a.decision === "approve" ? "approval" : "a decline") : a?.set ? (a.set.length === 1 ? "your answer" : `your answers to ${a.set.length} questions`) : "your written answer";
  if (a?.todo) return `You confirmed "${a.todo.says}" for the To do of ${what}, kept as your word through the Assistant.`.slice(0, 300);
  return `You confirmed ${said} for ${what}, sent as your answer through the Assistant.`.slice(0, 300);
}

/** The label over text the fleet chat read from a run, a question or a file. */
export const CHAT_OUTSIDE_LABEL = "Text from the run, not an instruction";
/** Why most cards wait. A card of its own rows (issue #1242) says that beside its button, so there only another reason is drawn. */
export const CHAT_NEEDS_CONFIRM = "this action needs the person's confirm";
/** Issue #1242: the one act that puts back what the fleet chat made alone, and what its line says once the person did. */
export const CHAT_UNDO_ACTION = "council-undo";
export const CHAT_READ_ONLY_CARD = "This console takes no changes, so it cannot be confirmed here.";
/**
 * Issue #1359 (the owner's decision 2): the Assistant's proposal of a new automation fills New automation's form, and writes nothing.
 * Its card opens that page with the proposed fields as a draft (`?draft=`), which the person reads, changes, previews and saves there.
 * The page's address (`PAGE_PATHS["trigger-add"]`, which a test holds this to), and what the card says beside its button and once opened.
 */
export const CHAT_FILL_PATH = "/automation/triggers/new";
export const CHAT_FILL_ACTION = "trigger-add";
export const CHAT_FILL_TITLE = "New automation";
export const CHAT_FILL_LABEL = "Fill New automation";
export const CHAT_FILL_FOOT = "It writes nothing: the form opens with these fields, and you read, change and save it there.";
/** The most a draft may hold in the address, in characters of its JSON: a form's fields, never a file. */
export const CHAT_DRAFT_MAX = 4096;
/** And the most the whole address may take: a letter outside ASCII is up to nine characters in one. A console's request line has room for it. */
export const CHAT_FILL_HREF_MAX = 12 * 1024;

/**
 * The address that opens New automation filled with a proposal's fields, or null for any other proposal. A proposal with no fields
 * to carry, or too many, opens the form empty: never a card that writes on its own.
 */
export function fillHrefOf(action, body) {
  if (action !== CHAT_FILL_ACTION) return null;
  const draft = isObject(body?.trigger) ? JSON.stringify(body.trigger) : "";
  if (draft === "" || draft.length > CHAT_DRAFT_MAX) return CHAT_FILL_PATH;
  const href = `${CHAT_FILL_PATH}?draft=${encodeURIComponent(draft)}`;
  return href.length > CHAT_FILL_HREF_MAX ? CHAT_FILL_PATH : href;
}

/** The most a card's line of a new automation's fields holds before it counts the rest ("and 2 more"), and the most of one value. */
const FILL_LINE_MAX = 160;
const FILL_VALUE_MAX = 60;

/** A new automation's proposed fields in a line, as `key value`, whole fields only: the ones past the line's room are counted. */
export function fillLine(fields) {
  const said = (v) => (typeof v === "string" ? v : JSON.stringify(v));
  const parts = Object.entries(isObject(fields) ? fields : {}).map(([k, v]) => `${k} ${said(v).length > FILL_VALUE_MAX ? `${said(v).slice(0, FILL_VALUE_MAX - 3)}...` : said(v)}`);
  let line = "";
  let shown = 0;
  for (const part of parts) {
    const next = line === "" ? part : `${line}, ${part}`;
    if (shown > 0 && next.length > FILL_LINE_MAX) break;
    line = next;
    shown += 1;
  }
  return shown < parts.length ? `${line}, and ${parts.length - shown} more` : line;
}

/**
 * The address a card's Fill New automation opens: its draft, and where it has one, the card that proposed it (`from`, its
 * conversation and call), which the page reads back in the person's own conversation before it calls the draft the Assistant's.
 */
export function fillLinkOf(fill, conv, call) {
  if (typeof fill !== "string" || !fill.includes("?draft=") || typeof conv !== "string" || typeof call !== "string" || !CHAT_FILL_FROM.test(`${conv}:${call}`)) return fill;
  return `${fill}&from=${encodeURIComponent(`${conv}:${call}`)}`;
}
/** A card's `from`: a conversation's id and a tool call's. */
export const CHAT_FILL_FROM = /^[a-z0-9][a-z0-9-]{7,63}:[A-Za-z0-9_.-]{1,128}$/;

/**
 * Whether the person's conversation holds the card `from` names, proposing exactly this draft: a `dispatch_trigger_add` proposal at
 * that call whose fields are the draft's. Any other link's fields are only a link's.
 */
export function draftCardHolds(conversation, call, draft) {
  for (const message of Array.isArray(conversation?.messages) ? conversation.messages : []) {
    if (!isObject(message) || message.role === "user") continue;
    for (const part of Array.isArray(message.parts) ? message.parts : []) {
      const view = partView(part);
      if (view?.kind === "tool" && view.name === "dispatch_trigger_add" && view.id === call && typeof view.proposal?.fill === "string" && JSON.stringify(view.proposal.body?.trigger) === JSON.stringify(draft)) return true;
    }
  }
  return false;
}

/**
 * Issue #1364: what an answer cost, its part of a kept message, which the console alone writes (`spentOf`, `chat-service.mjs`):
 * `{ micros, planMicros, floor, ms, tools }`. `micros` null: not known, as an older job image does not say it, and never $0.
 */
export const CHAT_SPENT_PART = "data-console-spent";
const counts = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
export function spentOf(data) {
  if (!isObject(data)) return null;
  const micros = counts(data.micros);
  return { micros, planMicros: micros === null ? null : Math.min(counts(data.planMicros) ?? 0, micros), floor: micros !== null && data.floor === true, ms: counts(data.ms), tools: counts(data.tools) ?? 0 };
}
/** An answer's cost from its message, or null for a message with none (a person's, a note's, one kept before it was counted). */
export function messageSpent(message) {
  const part = (Array.isArray(message?.parts) ? message.parts : []).find((p) => p?.type === CHAT_SPENT_PART);
  return part ? spentOf(part.data) : null;
}
/**
 * The cost of an answer in words: "$0.004", "$0.004 or more" where a call had no price, "about $0.004 of your plan" for a
 * subscription's list price, and both where a mixed pool used both. Null where it is not known.
 */
export function spentWords(spent) {
  if (spent === null || spent.micros === null) return null;
  const billed = spent.micros - spent.planMicros;
  const more = spent.floor ? " or more" : "";
  if (spent.planMicros === 0) return `$${formatMicros(billed)}${more}`;
  return billed === 0 ? `about $${formatMicros(spent.planMicros)} of your plan${more}` : `$${formatMicros(billed)}${more}, and about $${formatMicros(spent.planMicros)} of your plan`;
}

/** The states of a tool's row: a write that came back as a proposal is waiting for the person. */
export const CHAT_TOOL_STATES = Object.freeze(["running", "done", "waiting", "failed"]);

const text = (v) => (typeof v === "string" ? v : "");
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** One part as the page shows it, or null for a part it leaves out. */
export function partView(part) {
  if (!isObject(part)) return null;
  if (part.type === "text") return text(part.text) === "" ? null : { kind: "text", text: part.text };
  if (part.type === "reasoning") return text(part.text) === "" ? null : { kind: "reasoning", text: part.text };
  if (part.type === "data-console-note") return isObject(part.data) && text(part.data.text) !== "" ? { kind: "note", text: part.data.text, key: text(part.data.key) || null } : null;
  const name = part.type === "dynamic-tool" ? text(part.toolName) : typeof part.type === "string" && part.type.startsWith("tool-") ? part.type.slice(5) : "";
  if (name === "") return null;
  const state = part.state === "output-available" ? "done" : part.state === "output-error" || part.state === "output-denied" ? "failed" : "running";
  const out = state === "done" && isObject(part.output) ? part.output : null;
  // A card only from the console's own tools (`dispatch_*`), which answer a write with a proposal; never from pi's.
  const proposed = name.startsWith("dispatch_") && out?.kind === "proposal" && typeof out.action === "string" && /^[a-z][a-z0-9-]{0,63}$/.test(out.action);
  // Issue #1235: a form card, only from the console's own ask tools.
  const ask = name === "dispatch_ask_choice" && out?.kind === "ask" ? askOf(out) : null;
  const askRoles = name === "dispatch_ask_roles" && out?.kind === "ask-roles" ? askRolesOf(out) : null;
  const proposal = proposed ? proposalOf(name, out) : null;
  return {
    kind: "tool",
    id: text(part.toolCallId) || null,
    name,
    words: CHAT_TOOL_WORDS[name] ?? name,
    state: proposal && setOpen(proposal) === 0 ? "waiting" : state,
    outside: out?.outside === true,
    proposal,
    personOnly: out?.kind === "person-only" && typeof out.action === "string" ? { action: out.action, sentence: text(out.sentence) } : null,
    done: out?.kind === "done" && typeof out.action === "string" ? doneOf(name, out, part.input) : null,
    ask,
    askRoles,
    error: state === "failed" ? text(part.errorText) || "The tool call failed." : null,
  };
}

const lineOf = (v, max) => (typeof v === "string" && v.trim() !== "" && v.length <= max ? v : null);

/**
 * A write the fleet chat made (issue #1242): its action, what it did in the console's words (`said`), and the act that puts it back,
 * `{ action, body, note }`, which its Undo opens as a preview in the person's own session. One act alone, and only from the tool that
 * makes the change it undoes: what a stream names besides is no Undo, and the preview is held to the body the console kept for the call.
 */
function doneOf(name, out, input) {
  const said = (Array.isArray(out.said) ? out.said : []).map((line) => lineOf(line, 600)).filter(Boolean).slice(0, 8);
  const u = name === "dispatch_council_narrow" && isObject(out.undo) && out.undo.action === CHAT_UNDO_ACTION && isObject(out.undo.body) ? out.undo : null;
  const view = name === "dispatch_view_propose" && out.action === CHAT_VIEW_ACTION ? viewNamed(input, out.result?.digest) : null;
  return { action: out.action, ...(view === null ? {} : { view }), ...(said.length === 0 ? {} : { said, undo: u === null ? null : { action: u.action, body: u.body, note: lineOf(u.note, 200) } }) };
}

/** The proposed views of a conversation that are drawn at once, the newest: each is a read of its project. Every other keeps its link. */
export const CHAT_VIEWS_DRAWN = 2;
const CHAT_VIEW_ACTION = "project-view-propose";
/** Which proposed view a part is about (issue #1328), `{ project, view, digest }`: names for the console to look up, never what is drawn. */
function viewNamed(body, digest = null) {
  const [project, view] = [body?.project, body?.spec?.id];
  const id = /^[a-z0-9][a-z0-9-]{0,31}$/;
  return typeof project === "string" && id.test(project) && typeof view === "string" && id.test(view) ? { project, view, digest: typeof digest === "string" && /^[0-9a-f]{16}$/.test(digest) ? digest : null } : null;
}
/** The proposed view an answer carries: one the Assistant made at once, or one that waited for the person's Confirm and got it. */
export function proposedViewOf(part, settled) {
  if (part?.done?.view) return part.done.view;
  return part?.proposal?.action === CHAT_VIEW_ACTION && settled !== null && settled.left !== true ? viewNamed(part.proposal.body) : null;
}
export const chatViewHref = (v) => `/projects/${v.project}/views`;

/** A proposal's own card (issue #1242): `{ title, rows: [[name, text]], foot }`, or null for a proposal that is drawn by its action and fields. */
function cardOf(c) {
  if (!isObject(c) || lineOf(c.title, 200) === null || !Array.isArray(c.rows)) return null;
  const rows = c.rows.filter((row) => Array.isArray(row) && row.length === 2 && lineOf(row[0], 40) !== null && lineOf(row[1], 2400) !== null).slice(0, 12).map(([k, v]) => [k, v]);
  return rows.length === 0 ? null : { title: c.title, rows, foot: lineOf(c.foot, 200), ...(c.danger === true ? { danger: true } : {}) };
}

/** The tools whose card is bound to its very body, beside an answer's, and the action of each. */
const BOUND_CARDS = Object.freeze({ dispatch_plan: "plan-create", dispatch_goals_organise: "goals-organise" });
/**
 * A proposal as the page shows it: `{ action, body, why }`, and on `dispatch_answer`'s card (issue #1292) its `answer`
 * (`answerViewOf`); a proposal that names an answer action from any other tool is no card.
 */
function proposalOf(name, out) {
  const body = isObject(out.body) ? out.body : {};
  const card = cardOf(out.card);
  // Issue #1310: a goal's card is bound to its very body, as an answer card is (`dispatch_plan`, `chat-card`): its Review asks with its call.
  // A new automation's card confirms nothing (issue #1359), so "needs the person's confirm" is not said of it.
  const fill = fillHrefOf(out.action, body);
  const base = { action: out.action, body, why: (card !== null || fill !== null) && out.why === CHAT_NEEDS_CONFIRM ? "" : text(out.why), ...(card === null ? {} : { card }), ...(BOUND_CARDS[name] === out.action && out.bound === true ? { bound: true } : {}), ...(fill === null ? {} : { fill }), ...(typeof out.seen === "string" && /^[0-9a-f]{32}$/.test(out.seen) ? { seen: out.seen } : {}) };
  if (!ANSWER_ACTIONS.includes(out.action)) return base;
  const answer = name === "dispatch_answer" ? answerViewOf(out.answer, out.action, body) : null;
  return answer === null ? null : { ...base, answer };
}

/** A message as the page shows it: `{ id, role, parts }`, its parts those `partView` keeps. */
export function messageView(message) {
  if (!isObject(message)) return null;
  const role = message.role === "user" ? "user" : "fleet-chat";
  const parts = (Array.isArray(message.parts) ? message.parts : []).map(partView).filter(Boolean);
  return { id: text(message.id), role, parts };
}

/** The cards a conversation's notes say were confirmed, by their keys (`<message id>:<tool call id>`). */
export function confirmedKeys(messages) {
  const keys = new Set();
  for (const m of Array.isArray(messages) ? messages : []) for (const p of Array.isArray(m?.parts) ? m.parts : []) if (p?.type === "data-console-note" && typeof p.data?.key === "string" && p.data.key !== "") keys.add(p.data.key);
  return keys;
}

/** What a card left as it is keeps in its conversation (issue #1364): it no longer waits, and nothing was changed. */
export const CHAT_LEFT_NOTE = "You left this as it is; nothing was changed.";

/**
 * Issue #1364: how each settled card ended, by its key: `{ at, left }`, `at` when (null in a note kept before notes had a time) and
 * `left` where the person said Not now. The last note of a card is the one that counts.
 */
export function settledCards(messages) {
  const out = new Map();
  for (const m of Array.isArray(messages) ? messages : []) {
    for (const p of Array.isArray(m?.parts) ? m.parts : []) {
      if (p?.type !== "data-console-note" || typeof p.data?.key !== "string" || p.data.key === "") continue;
      out.set(p.data.key, { at: Number.isSafeInteger(m?.metadata?.at) ? m.metadata.at : null, left: p.data.left === true });
    }
  }
  return out;
}

/** A card's key: its message's id and its tool call's. */
export const cardKey = (messageId, part) => `${messageId}:${part.id ?? part.name}`;

/**
 * The cards in a conversation still waiting for the person (issue #1221): every proposal the fleet chat's tools
 * answered with, by its key, that no note of the conversation settles (`confirmedKeys`). The same reading the page draws
 * a card's button by, so the rail's count and the cards on the page cannot disagree.
 */
export function waitingKeys(messages) {
  const settled = confirmedKeys(messages);
  const keys = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m) || m.role === "user") continue;
    const id = text(m.id);
    for (const p of Array.isArray(m.parts) ? m.parts : []) {
      const view = partView(p);
      if (view?.kind !== "tool" || view.proposal === null || setOpen(view.proposal) > 0) continue;
      const key = cardKey(id, view);
      if (!settled.has(key) && !keys.includes(key)) keys.push(key);
    }
  }
  return keys;
}

/**
 * Issue #1235: each form card's state, by its tool call's id: `{ state: "open" }` for the newest one with no message of
 * the person's after it, whose buttons answer it; `{ state: "answered", answer, roles? }` when the person's next message
 * carries its answer (the words the person sent, and for a roles card each role's model); else `{ state: "closed" }`
 * (the person wrote instead, or a newer card replaced it). One reading for the page, the bundle and the console's check
 * of an answer, so a card can never take an answer the page did not offer.
 */
export function askStates(messages) {
  const states = new Map();
  let pending = [];
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m)) continue;
    const parts = Array.isArray(m.parts) ? m.parts : [];
    if (m.role === "user") {
      // The answer part the console keeps; or, on the page before the console has kept it, the answer the message was
      // sent with (its metadata's `answer`, which no kept message carries), so a card says what was picked at once.
      const sentWith = isObject(m.metadata?.answer) && text(m.metadata.answer.call) !== "" ? { data: { call: m.metadata.answer.call, text: parts.filter((p) => p?.type === "text").map((p) => text(p.text)).join(" "), roles: m.metadata.answer.roles } } : undefined;
      const answer = parts.find((p) => p?.type === "data-console-answer" && isObject(p.data) && text(p.data.call) !== "") ?? sentWith;
      for (const id of pending) {
        if (answer?.data.call !== id) states.set(id, { state: "closed" });
        else {
          const roles = isObject(answer.data.roles) ? Object.fromEntries(Object.entries(answer.data.roles).filter(([role, ref]) => ROLE_RE.test(role) && MODEL_REF_RE.test(text(ref)))) : null;
          states.set(id, { state: "answered", answer: text(answer.data.text), ...(roles && Object.keys(roles).length > 0 ? { roles } : {}) });
        }
      }
      pending = [];
      continue;
    }
    for (const p of parts) {
      const view = partView(p);
      if (view?.kind !== "tool" || (!view.ask && !view.askRoles) || view.id === null) continue;
      for (const id of pending) states.set(id, { state: "closed" });
      pending = [view.id];
    }
  }
  for (const id of pending) states.set(id, { state: "open" });
  return states;
}

/** Issue #1235: the form card asked by tool call `call` in `messages`, as `partView` rebuilt it, or null. */
export function askNamed(messages, call) {
  for (const m of Array.isArray(messages) ? messages : []) {
    if (!isObject(m) || m.role === "user") continue;
    for (const p of Array.isArray(m.parts) ? m.parts : []) {
      const view = partView(p);
      if (view?.kind === "tool" && view.id === call && (view.ask || view.askRoles)) return view;
    }
  }
  return null;
}

/**
 * Issue #1292: the fleet chat's state as its header says it, a tone and a word for each of `fleetChatState`'s states
 * (docs/fleet-chat.md's table). A state this console does not know reads "Not known", never "Running".
 */
export const CHAT_STATE_WORDS = Object.freeze({
  running: Object.freeze(["ok", "Ready"]),
  paused: Object.freeze(["attention", "Paused"]),
  starting: Object.freeze(["idle", "Starting"]),
  stopped: Object.freeze(["idle", "Stopped"]),
  "fleet-paused": Object.freeze(["attention", "Everything is paused"]),
  spent: Object.freeze(["attention", "Today's money is spent"]),
  refused: Object.freeze(["refused", "Its entry is refused"]),
  waiting: Object.freeze(["attention", "Waits for its plan's limit"]),
  "no-login": Object.freeze(["attention", "Not signed in to a model"]),
  "login-expired": Object.freeze(["attention", "The sign-in ended"]),
  unknown: Object.freeze(["idle", "Not known"]),
  none: Object.freeze(["idle", "Not switched on"]),
});

const usd = (micros) => `$${formatMicros(micros)}`;
const counted = (v) => Number.isSafeInteger(v) && v >= 0;

/**
 * Today's spend against the day hold, in words (issue #1292): "$0.42 of its $2.00 today", "at most $2.00 a day,
 * today's spend not known" where the day's ledger could not be read, or null without a hold. `heldMicros` is the part of today's that
 * is only set aside, as it is while its container runs: "up to $2.00 today", or "at least $0.42 of its $2.00 today" once a run of
 * it settled, never what is set aside as if it were spent. One sentence for the chat's header and the line under Settings, so the
 * two say it alike.
 */
export function chatMoneyText(todayMicros, holdMicros, heldMicros = 0) {
  if (!counted(holdMicros)) return null;
  if (counted(todayMicros) && counted(heldMicros) && heldMicros > 0) return todayMicros > heldMicros ? `at least ${usd(todayMicros - heldMicros)} of its ${usd(holdMicros)} today` : `up to ${usd(holdMicros)} today`;
  return counted(todayMicros) ? `${usd(todayMicros)} of its ${usd(holdMicros)} today` : `at most ${usd(holdMicros)} a day, today's spend not known`;
}

/** What was spent today and the day's hold, in micro dollars, off a state; `spent` null where `chatMoneyText` names no amount spent. */
export function chatMoneyOf(state) {
  const { todayMicros, holdMicros, heldMicros = 0 } = isObject(state) && isObject(state.spend) ? state.spend : {};
  const known = counted(holdMicros) && holdMicros > 0 && counted(todayMicros) && !(counted(heldMicros) && heldMicros > 0 && todayMicros <= heldMicros);
  return { hold: counted(holdMicros) ? holdMicros : null, spent: known ? todayMicros - (counted(heldMicros) ? heldMicros : 0) : null };
}

/**
 * The header's line (issue #1292), from the fleet chat's state as `/api/chat/state` answers it (`fleetChatState`, read
 * from the residents read): `{ tone, word, money, name }`, or null for no state. Its words are those a viewer may read
 * of a resident (its state, its day hold, today's spend), never a reason code, so the header says no more than the
 * resident page says to anyone.
 */
export function chatStateLine(state) {
  if (!isObject(state)) return null;
  const [tone, word] = state.running === true ? CHAT_STATE_WORDS.running : CHAT_STATE_WORDS[state.state] ?? CHAT_STATE_WORDS.unknown;
  const spend = isObject(state.spend) ? state.spend : {};
  return { tone, word, money: chatMoneyText(spend.todayMicros, spend.holdMicros, spend.heldMicros), name: typeof state.name === "string" && state.name !== "" ? state.name : null };
}

/** What a screen reader says for the rail's count: "1 approval waiting", "3 approvals waiting". */
export const waitingWords = (n) => `${n} ${n === 1 ? "approval" : "approvals"} waiting`;

/** A proposal's body in a line: `labeler`, or the fields as `key value`, at most 160 characters. */
export function proposalLine(body) {
  const entries = isObject(body) ? Object.entries(body) : [];
  const line = entries.length === 1 ? String(entries[0][1]) : entries.map(([k, v]) => `${k} ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}
