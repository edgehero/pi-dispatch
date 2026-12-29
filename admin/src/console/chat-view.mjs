/**
 * Issue #1364 (REQ-FLEET-CHAT, the WorkAssistant, WorkAssistantCalm and WorkAssistantChanges cards): the Assistant as it is drawn,
 * for the console's page and the browser bundle alike (`chat-tree.mjs`): a message, the line under an answer, a card for a change,
 * an answer or a question, the box, and what stands there when it does not run.
 *
 * Every word of a run, a model or a person is a text here. The Assistant's own words alone are read as the safe markdown subset
 * (`chat-markdown.mjs`), and a thought, a note, a card's value and a person's words as they are.
 */
import { answerLinks, toolPageLink, triesFor } from "./chat-next.mjs";
import { consolePath, parseChatMarkdown } from "./chat-markdown.mjs";
import {
  CHAT_ANSWER_DECISIONS, CHAT_ASK_CLOSED_WORDS, CHAT_ASK_ROLES_QUESTION, CHAT_FILL_FOOT, CHAT_FILL_LABEL, CHAT_FILL_TITLE, CHAT_NEEDS_CONFIRM, CHAT_OUTSIDE_LABEL, CHAT_READ_ONLY_CARD,
  answerAskedBy, answerChoiceWords, cardKey, chatMoneyOf, chatStateLine, chatViewHref, proposedViewOf, fillLine, fillLinkOf, messageSpent, messageView, proposalLine, setOpen, settledCards, spentWords,
} from "./chat-parts.mjs";
import { glyph, h } from "./chat-tree.mjs";

export const CHAT_FOOT_WORDS = "Most changes wait for your Confirm. What an agent may do alone it does at once, and says so.";
/** Where the rules stand: on the Assistant's own page, which a viewer reads too. */
export const CHAT_RULES_HREF = "/chat#p-wac-marks";
/** The conversations the list shows before "more": the page is a talk, and its list can hold 50. */
export const CHAT_CONVS_SHOWN = 8;
export const CHAT_PLACEHOLDER = "Ask pi, or describe a task";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** An instant as the console says one: `15:40` of today, `22 Dec 15:40` of another day, in UTC. Null for none. */
export function atWords(at, now) {
  if (!Number.isSafeInteger(at) || at <= 0) return null;
  const d = new Date(at);
  const time = d.toISOString().slice(11, 16);
  return Number.isFinite(now) && new Date(now).toISOString().slice(0, 10) === d.toISOString().slice(0, 10) ? time : `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${time}`;
}
/** How long an answer took: `4s`, `1m 12s`. */
export function tookWords(ms) {
  if (!Number.isSafeInteger(ms) || ms < 0) return null;
  const s = Math.max(1, Math.round(ms / 1000));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
const listed = (names) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const lower = (words) => `${words.charAt(0).toLowerCase()}${words.slice(1)}`;
const avatar = (small) => h("span", { class: small ? "wf-pi wf-pi--sm" : "wf-pi", "aria-hidden": "true" }, "pi");

// ── The Assistant's words ───────────────────────────────────────────────────────────────────────────────────────────
const words = (n) => (typeof n?.text === "string" ? n.text : (Array.isArray(n?.children) ? n.children : []).map(words).join(""));
function inline(n) {
  if (n?.type === "code") return h("code", { class: "code" }, String(n.text ?? ""));
  if (n?.type === "b") return h("b", null, (n.children ?? []).map(inline));
  if (n?.type === "a" && consolePath(n.href)) return h("a", { class: "link", href: n.href }, (n.children ?? []).map(inline));
  return words(n);
}
/** The Assistant's words as its page draws them: `parseChatMarkdown`'s blocks, and nothing it does not know as anything but text. */
export function wordsTree(text) {
  return parseChatMarkdown(text).map((b) => {
    if (b.type === "pre") return h("pre", { class: "as-pre" }, String(b.text ?? ""));
    if (b.type === "ul") return h("ul", { class: "as-ul" }, b.items.map((item) => h("li", null, item.map(inline))));
    if (b.type === "ol") return h("ol", { class: "as-ul", start: b.start > 1 ? b.start : null }, b.items.map((item) => h("li", null, item.map(inline))));
    return h("p", null, (b.children ?? []).map(inline));
  });
}

// ── The line under an answer ────────────────────────────────────────────────────────────────────────────────────────
const TOOL_ROWS = Object.freeze({ done: ["ok", "done", null], running: ["running", "running", "running"], waiting: ["attention", "hourglass", "waits for you"], failed: ["failed", "failed", "failed"] });

function toolRow(part) {
  const [tone, mark, said] = TOOL_ROWS[part.state];
  const link = part.state === "done" ? toolPageLink(part.name) : null;
  return h("li", { class: `tone-${tone}`, "data-chat-tool": part.name },
    glyph(mark), h("span", null, part.words, said === null ? null : [" ", h("em", null, said)]), h("span", { class: "code" }, part.name),
    part.outside ? h("small", null, CHAT_OUTSIDE_LABEL) : null, part.error ? h("small", null, part.error) : null,
    link === null ? null : h("a", { class: "link", href: link.href }, link.label));
}

/** What an answer read and changed, in a line: `read Needs you and Tasks`, `made 1 change`, `1 failed`. */
function didWords(tools) {
  const reads = [...new Set(tools.filter((t) => t.state === "done" && t.proposal === null && t.done === null && !t.ask && !t.askRoles && t.personOnly === null).map((t) => toolPageLink(t.name)?.label ?? lower(t.words.replace(/^Read /, ""))))];
  const made = tools.filter((t) => t.done !== null).length;
  const failed = tools.filter((t) => t.state === "failed").length;
  const now = tools.filter((t) => t.state === "running").at(-1);
  return [
    reads.length === 0 ? null : `read ${listed(reads.length > 3 ? [...reads.slice(0, 2), `${reads.length - 2} more`] : reads)}`,
    made === 0 ? null : `made ${made} ${made === 1 ? "change" : "changes"}`,
    failed === 0 ? null : `${failed} failed`,
    now ? `at work: ${lower(now.words)}` : null,
  ].filter(Boolean);
}

function didTree(view, spent) {
  const tools = view.parts.filter((p) => p.kind === "tool");
  const thoughts = view.parts.filter((p) => p.kind === "reasoning");
  const line = [...didWords(tools), spentWords(spent), spent === null ? null : tookWords(spent.ms)].filter(Boolean).join(" · ");
  if (tools.length === 0 && thoughts.length === 0) return line === "" ? null : h("small", { class: "as-line" }, line);
  return h("details", { class: "as-did" },
    h("summary", null, glyph("chev-r"), h("span", null, line === "" ? (tools.length === 0 ? "thought about it" : `${tools.length} tool ${tools.length === 1 ? "call" : "calls"}`) : line), tools.some((t) => t.outside) ? h("span", { class: "as-out" }, CHAT_OUTSIDE_LABEL) : null),
    tools.length === 0 ? null : h("ul", { class: "as-tools" }, tools.map(toolRow)),
    thoughts.length === 0 ? null : h("details", { class: "as-think" }, h("summary", null, "Thought"), thoughts.map((t) => h("p", null, t.text))));
}

// ── Cards ───────────────────────────────────────────────────────────────────────────────────────────────────────────
/** A card's glyph, by what its action is about; the change of a rule otherwise. */
const CARD_GLYPHS = Object.freeze({
  "run-enqueue": "play", rerun: "rerun", "retry-failed": "rerun", "retry-all-failed": "rerun", "remove-failed": "failed", "remove-all-failed": "failed", "cancel-held": "cancel", "job-cancel": "cancel",
  "resident-add": "play", "resident-resume": "play", "resident-restart": "rerun", "resident-pause": "pause", "resident-delete": "failed", "starter-apply": "box", "starter-upgrade": "box", "starter-undo": "rerun",
  "project-add": "box", "project-delete": "failed", "limit-add": "spend", "limit-edit": "spend", "limit-delete": "spend", "envelope-set": "spend", "priorities-set": "spend", "allocation-revert": "spend",
  "setting-set": "config", "setting-unset": "config", "council-mandate": "shield", "council-notes": "shield", "plan-create": "issue", "roadmap-make": "issue", "goals-organise": "layers",
});
const cardGlyph = (action) => CARD_GLYPHS[action] ?? (/pause|resume/.test(action) ? "pause" : /roadmap|list-/.test(action) ? "issue" : "bolt");
/** The changes whose fields a person may want otherwise: their second button puts the card in the box to say so. Every other says Not now. */
export const CHAT_CHANGEABLE = Object.freeze(["trigger-edit", "trigger-name", "starter-apply", "resident-add", "resident-edit", "pause-window-add", "pause-window-edit", "limit-add", "limit-edit", "setting-set", "envelope-set", "priorities-set", "project-add", "project-edit", "roadmap-make", "council-notes", "plan-create", "goals-organise", "parked-answer", "question-answer", "todo-hold", "todo-report"]);

const rowsTree = (rows) => (rows.length === 0 ? null : h("dl", { class: "wf-props" }, rows.map(([k, v]) => h("div", null, h("dt", null, k), h("dd", null, v)))));

/**
 * A card: what the change is, in rows, and the button that opens the console's own preview. Settled (`settledCards`) it says how it
 * ended and when, with no button; left as it is, it is its title alone.
 */
function card({ key, asked, mark, title, badge = "preview", rows, extra = null, review = null, second = null, foot = null, danger = false, settled = null, ended = "Confirmed by you", endedBadge = "confirmed", ctx, attrs = {} }) {
  const at = settled === null ? null : atWords(settled.at, ctx.now);
  const left = settled?.left === true;
  const open = settled === null && ctx.canConfirm;
  const said = left || (open && ctx.refused?.has(key) === true) ? null : settled !== null ? `${at === null ? ended.replace(/,$/, "") : `${ended} at ${at}`}.` : ctx.canConfirm ? foot : CHAT_READ_ONLY_CARD;
  const no = open && ctx.refused?.has(key) === true;
  const buttons = !open ? [] : no ? [h("button", { type: "button", class: "btn btn--sm", "data-chat-again": true }, attrs["data-chat-answer"] ? "Ask for a new draft" : "Ask again")] : [
    review ?? h("button", { type: "button", class: danger ? "btn btn--sm btn--confirm-danger" : "btn btn--sm btn--confirm", "data-chat-review": true }, "Review and confirm"),
    second === null ? null : second === "change" ? h("button", { type: "button", class: "btn btn--sm", "data-chat-change": true }, "Change") : h("button", { type: "button", class: "btn btn--sm", "data-chat-left": true }, "Not now"),
  ];
  return h("div", { class: buttons.length > 0 && !no ? "as-card as-card--waits" : "as-card", "data-chat-ask": true, "data-chat-key": key, "data-asked-by": asked, ...attrs },
    h("div", { class: "as-card__h" }, glyph(settled !== null && !left ? "done" : no ? "attention" : mark), h("b", null, title), h("span", { class: "badge tone-idle" }, left ? "not now" : settled !== null ? endedBadge : no ? "refused" : badge)),
    left ? null : [rowsTree(rows), extra],
    buttons.length === 0 && said === null ? null : h("div", { class: "as-card__a" }, buttons, said === null ? null : h("span", { class: "muted", "data-chat-confirmed": settled !== null }, said)));
}

/** `github:acme/api#131` as every list says it, `api#131`. */
const shortItem = (item) => (typeof item === "string" ? item.replace(/^(?:[a-z]+:)?(?:[^/#!]+\/)*/, "") : null);

/** A set's questions and what is sent for each (issue #1364); one still open leads to the page that answers it. */
const setTree = (rows, page) => h("ul", { class: "as-set" }, rows.map((r) => h("li", r.open ? { class: "as-set__open" } : null, h("b", null, r.question), h("span", null, r.says), r.note === "" ? null : h("small", null, r.note), r.open && page ? h("a", { class: "btn btn--sm", href: page }, "Answer it") : null)));

const ANSWER_TITLES = Object.freeze({ question: "Answer", resident: "Answer", approval: "Decide", todo: "Report" });
/**
 * An answer the Assistant drafted (issue #1292): the item, what would be sent whole (a choice with its label, a decision, a To do's
 * report, the text with its line breaks), and why. What is sent is the body the card binds.
 */
function answerCard(part, key, ctx) {
  const { proposal } = part;
  const a = proposal.answer;
  const asked = answerAskedBy(ctx.conv, part.id);
  const name = shortItem(a.item) ?? a.resident ?? a.run ?? "";
  const open = setOpen(proposal);
  const rows = [
    a.cue ? ["Where it stands", a.cue] : null,
    a.choice ? ["Your answer", answerChoiceWords(a.choice)] : null,
    a.decision ? ["Your decision", CHAT_ANSWER_DECISIONS[a.decision]] : null,
    a.todo ? ["Became", a.todo.says] : null,
    ...(a.todo ? a.todo.facts.map((f, i) => [i === 0 ? "You said" : "And", f]) : []),
    a.why ? ["Why", a.why] : null,
    a.page ? ["Asked on", h("a", { class: "link code", href: a.page }, a.resident ?? a.run ?? "its page")] : null,
  ].filter(Boolean);
  return card({
    key, asked, mark: a.kind === "approval" ? "shield" : a.kind === "todo" ? "box" : "comment", title: a.set && a.set.length > 1 ? `Answer the ${a.set.length} questions of ${name}` : `${ANSWER_TITLES[a.kind] ?? "Answer"} ${name}`.trim(), badge: "draft", rows,
    extra: a.set ? setTree(a.set, a.page) : a.text ? h("blockquote", { class: "as-quote" }, a.text) : null, second: "change",
    review: open > 0 ? h("button", { type: "button", class: "btn btn--sm btn--confirm", disabled: true }, "Review and confirm") : null,
    foot: open > 0 ? `${open === 1 ? "1 question is" : `${open} questions are`} still open. A suggestion counts once you confirm.` : a.set?.some((r) => r.note === "pi suggests this") ? "A suggestion counts once you confirm." : null, settled: ctx.settled.get(key) ?? null, ended: a.todo ? "Kept as your word, through the Assistant," : "Sent as your answer, through the Assistant,", endedBadge: "sent",
    ctx: asked === null ? { ...ctx, canConfirm: false } : ctx, attrs: { "data-chat-answer": true },
  });
}

/** Why a change is a card, for the person: the tool's own reason is written for the model. Nothing where the mark alone says it. */
function whyWords(why) {
  if (typeof why !== "string" || why === "" || why === CHAT_NEEDS_CONFIRM) return null;
  if (/^text from outside/.test(why)) return "Words from outside are in this conversation, so every change waits for you.";
  return /would also stop the (?:Assistant|fleet chat)/.test(why) ? "This would stop the Assistant too, so it waits for you." : "You had closed the page, so it waits for you.";
}

/** A change the Assistant proposes. One kept before cards had rows shows its action's fields as they are. */
function proposalCard(part, key, ctx) {
  const { proposal } = part;
  const own = proposal.card ?? null;
  const fill = typeof proposal.fill === "string" ? fillLinkOf(proposal.fill, ctx.conv, part.id) : null;
  const asked = ctx.conv ? (proposal.bound === true ? answerAskedBy(ctx.conv, part.id) : `chat=${ctx.conv}${proposal.seen ? `&seen=${proposal.seen}` : ""}`) : null;
  const plan = proposal.action === "plan-create" && own !== null;
  const tasks = plan ? own.rows.filter(([k]) => /^Task \d+$/.test(k)) : [];
  const rows = own === null ? [["What", (fill === null ? proposalLine(proposal.body) : fillLine(proposal.body?.trigger ?? {})) || "as its preview says"]] : own.rows.filter((r) => !tasks.includes(r));
  return card({
    key, asked, mark: cardGlyph(proposal.action), title: own?.title ?? (fill === null ? part.words : CHAT_FILL_TITLE), badge: fill === null ? "preview" : "draft", rows,
    extra: tasks.length === 0 ? null : h("ol", { class: "as-plan" }, tasks.map(([, v]) => h("li", null, h("b", null, v.split("\n")[0]), h("small", null, v.split("\n").slice(1).join("\n"))))),
    review: fill === null ? null : h("a", { class: "btn btn--sm btn--confirm", href: fill, "data-chat-fill": true }, CHAT_FILL_LABEL),
    second: CHAT_CHANGEABLE.includes(proposal.action) || fill !== null ? "change" : "left", foot: fill === null ? own?.foot ?? whyWords(proposal.why) : CHAT_FILL_FOOT, danger: own?.danger === true,
    settled: ctx.settled.get(key) ?? null, ...(fill === null ? {} : { ended: "Opened in New automation's form, and saved only there", endedBadge: "opened" }), ctx,
  });
}

/** A change made at once: what it did, and an Undo where there is one, which opens the console's own preview. */
function doneLine(part, key, ctx) {
  const { done } = part;
  const asked = answerAskedBy(ctx.conv, part.id);
  const undone = ctx.settled.has(key);
  const undo = done.undo ?? null;
  return h("div", { class: "as-done", "data-chat-ask": undo === null ? null : true, "data-chat-undo-of": undo === null ? null : key, "data-asked-by": undo === null ? null : asked },
    glyph("done"), h("p", null, done.said ? done.said.join("; ") : h("b", null, `${part.words}.`), h("small", null, undone ? "You took it back." : undo?.note ?? "Made at once.")),
    undo === null || undone || !ctx.canConfirm || asked === null ? null : h("button", { type: "button", class: "btn btn--sm", "data-chat-undo": true }, glyph("rerun"), "Undo"));
}

/**
 * The place a view it proposed stands in (issue #1328): a link until the console's own script fills it with the card the console draws
 * (`chat-proposed-view.mjs`), from the project's own proposals. The names are what is looked up; nothing here is drawn of the answer's words.
 */
function viewPlace(part, key, ctx) {
  const v = proposedViewOf(part, ctx.settled.get(key) ?? null);
  return v === null ? null : h("div", { class: "as-card", "data-chat-view": v.view, "data-chat-view-of": v.project, "data-chat-view-digest": v.digest, "data-slot-here": true },
    h("div", { class: "as-card__h" }, glyph("eye"), h("b", null, "The view it proposed")), h("div", { class: "as-card__a" }, h("a", { class: "btn btn--sm", href: chatViewHref(v) }, "Look at it"), h("span", { class: "muted" }, "It waits for a person to adopt it.")));
}

/** A question the Assistant asks with buttons, or with a model for each role; once answered, what the person said. */
function askCard(part, ctx) {
  const state = ctx.asks.get(part.id) ?? { state: "closed" };
  const open = state.state === "open";
  const kids = [h("div", { class: "as-card__h" }, glyph("comment"), h("b", null, part.ask ? part.ask.question : CHAT_ASK_ROLES_QUESTION))];
  if (part.askRoles?.why) kids.push(h("p", { class: "muted" }, part.askRoles.why));
  if (open && part.ask) {
    kids.push(h("div", { class: "as-choices", role: "group", "aria-label": part.ask.question }, part.ask.choices.map((c) => h("button", { type: "button", "data-chat-choice": c.key, "aria-pressed": part.ask.multi ? "false" : null }, c.label, c.detail ? h("small", null, c.detail) : null))));
    if (part.ask.multi) kids.push(h("div", { class: "as-card__a" }, h("button", { type: "button", class: "btn btn--sm btn--primary", "data-chat-ask-send": true }, "Send")));
  } else if (open) {
    kids.push(h("form", { class: "as-roles", "data-chat-roles": true },
      part.askRoles.roles.map((r) => h("label", { class: "field" }, h("span", { class: "field__l" }, r.role), h("select", { class: "select", name: r.role }, r.options.map((o) => h("option", { value: o, selected: o === r.suggested }, o))))),
      h("div", { class: "as-card__a" }, h("button", { type: "submit", class: "btn btn--sm btn--primary" }, "Send"))));
  } else {
    kids.push(h("p", { class: "muted", "data-chat-answered": true }, state.state === "answered" ? `You answered: ${state.answer}` : CHAT_ASK_CLOSED_WORDS));
    if (state.state === "answered" && state.roles && ctx.canConfirm) kids.push(h("div", { class: "as-card__a" }, Object.entries(state.roles).map(([role, model]) => h("button", { type: "button", class: "btn btn--sm", "data-chat-map-role": role, "data-chat-map-model": model }, `Map ${role} to ${model}`))));
  }
  // `data-chat-ask` with no `data-asked-by`: a Map button's preview opens after this card, and the person picked it from the console's own options.
  return h("div", { class: "as-card", "data-chat-ask": true, "data-chat-ask-card": true, "data-chat-key": `ask:${part.id ?? ""}`, "data-chat-call": part.id ?? "" }, kids);
}

// ── Messages ────────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * One message, or null for one with nothing to draw. `ctx`: `conv` its conversation, `person` who writes in it, `now`, `canConfirm`,
 * `settled` (`settledCards`), `asks` (`askStates`), `busy` for the answer that is still coming.
 */
export function messageTree(message, { conv = null, person = null, now = null, canConfirm = true, settled = new Map(), refused = new Set(), asks = new Map(), busy = false } = {}) {
  const view = messageView(message);
  if (view === null) return null;
  const ctx = { conv, now, canConfirm, settled, refused, asks };
  const at = atWords(message?.metadata?.at, now);
  if (view.role === "user") {
    const said = view.parts.filter((p) => p.kind === "text");
    return said.length === 0 ? null : h("li", { class: "as-me" }, h("span", { class: "as-time" }, [person ?? "you", at].filter(Boolean).join(" · ")), said.map((p) => h("p", null, p.text)));
  }
  // The console's own lines: one that settles a card is said on the card.
  if (view.parts.length > 0 && view.parts.every((p) => p.kind === "note")) {
    const notes = view.parts.filter((p) => p.key === null);
    return notes.length === 0 ? null : h("li", { class: "as-pi" }, notes.map((p) => h("small", { class: "as-line", "data-chat-note": true }, p.text)));
  }
  const body = view.parts.map((part) => {
    if (part.kind === "text") return h("div", { class: "as-w" }, wordsTree(part.text));
    if (part.kind === "note") return part.key === null ? h("p", { class: "muted" }, part.text) : null;
    if (part.kind !== "tool") return null;
    const key = cardKey(view.id, part);
    if (part.proposal?.answer) return answerCard(part, key, ctx);
    if (part.proposal) return [proposalCard(part, key, ctx), viewPlace(part, key, ctx)];
    if (part.ask || part.askRoles) return askCard(part, ctx);
    if (part.done) return [doneLine(part, key, ctx), viewPlace(part, key, ctx)];
    return part.personOnly ? h("p", { class: "muted" }, part.personOnly.sentence) : null;
  });
  const links = busy ? [] : answerLinks(message);
  if (links.length > 0) body.push(h("div", { class: "as-acts" }, links.map((l) => h("a", { class: l.primary ? "btn btn--sm btn--answer" : "btn btn--sm", href: l.href }, l.primary ? glyph("parked") : null, l.label))));
  const did = didTree(view, messageSpent(message));
  return h("li", { class: "as-pi" }, h("span", { class: "as-time" }, avatar(true), [" pi", at].filter(Boolean).join(" · ")),
    h("div", { class: "as-b" }, body, busy && view.parts.length === 0 ? h("p", { class: "muted" }, "Reading your message") : null), did);
}

/** A conversation's messages. */
export const threadTree = (messages, ctx) => messages.map((m) => messageTree(m, { ...ctx, settled: ctx.settled ?? settledCards(messages) })).filter((t) => t !== null);

// ── Around them ─────────────────────────────────────────────────────────────────────────────────────────────────────
/**
 * The state under the Assistant's name: `Ready · $0.42 of its $3.00 today`. Its dot's tone and its words, or hidden where it was not read.
 * `money: false` leaves the amounts out, where `todayTree` stands beside it.
 */
export function stateLineTree(state, { money = true } = {}) {
  const line = chatStateLine(state);
  const mark = money ? true : "word";
  if (line === null) return h("small", { "data-chat-state": mark, hidden: true });
  return h("small", { class: `tone-${line.tone}`, "data-chat-state": mark }, h("span", { class: "dot" }), [line.word, money ? line.money : null].filter(Boolean).join(" · "));
}

/** Today's money against its day hold, on its own page (issue #1717): the words of `chatMoneyText`, and a bar only where what was spent is known. */
export function todayTree(state) {
  const words = chatStateLine(state)?.money ?? null;
  if (words === null) return h("div", { "data-chat-today": true, hidden: true });
  const { spent, hold } = chatMoneyOf(state);
  const tone = spent === null ? "idle" : spent >= hold ? "failed" : spent >= hold * 0.8 ? "attention" : "ok";
  return h("div", { class: `as-today tone-${tone}`, "data-chat-today": true }, h("b", null, words.charAt(0).toUpperCase() + words.slice(1)), spent === null ? null : h("progress", { max: hold, value: Math.min(spent, hold), "aria-label": `Today's money: ${words}` }));
}

/** One conversation of the person's list: its title, when it was last written in, and which one is open. */
export function convTree(c, { here = null, now = null } = {}) {
  const at = atWords(c.at, now);
  return h("a", { class: c.id === here ? "as-conv as-conv--on" : "as-conv", href: `/chat?conv=${encodeURIComponent(c.id)}`, "aria-current": c.id === here ? "page" : null }, h("span", null, c.title || "A conversation"), at === null && !(c.waiting > 0) ? null : h("small", null, [at, c.waiting > 0 ? `${c.waiting} ${c.waiting === 1 ? "waits" : "wait"} for you` : null].filter(Boolean).join(", ")));
}

/** The person's list: the newest, then the rest behind a line, which stands open while the conversation on the page is in it. */
export function convsTree(convs, { here = null, now = null } = {}) {
  const line = (c) => h("li", null, convTree(c, { here, now }));
  // One of them that waits for the person is said on the line, or nobody would open it.
  const rest = convs.slice(CHAT_CONVS_SHOWN), waits = rest.filter((c) => c.waiting > 0).length;
  return [convs.length === 0 ? null : h("ul", { class: "as-convs" }, convs.slice(0, CHAT_CONVS_SHOWN).map(line)),
    rest.length === 0 ? null : h("details", { class: "as-more", open: rest.some((c) => c.id === here) }, h("summary", null, `${rest.length} more${waits === 0 ? "" : `, ${waits === 1 ? "one waits" : `${waits} wait`} for you`}`), h("ul", { class: "as-convs" }, rest.map(line)))].filter(Boolean);
}

/** What stands above the box while the Assistant does not answer: what is so, and where it is put right. Null while it runs. */
const STATE_CARDS = Object.freeze({
  none: ["Not switched on", () => ["Switch it on", "/chat#p-wapc-on"]],
  paused: ["Paused", (s) => ["Open its page", s.page]],
  "fleet-paused": ["Everything is paused", () => ["Open Fleet", "/fleet"]],
  spent: ["Today's money is spent", (s) => ["Change its limit", s.edit]],
  starting: ["It is starting", () => null],
  stopped: ["It does not run", (s) => ["See why", s.page]],
  refused: ["Its entry is refused", (s) => ["Open its settings", s.edit]],
  waiting: ["It waits for the plan's limit", () => null],
  "no-login": ["Not signed in to a model", () => ["Sign in", "/setup"]],
  "login-expired": ["The sign-in ended", () => ["Sign in again", "/setup"]],
  unknown: ["Its state could not be read", () => null],
});
const sentence = (s) => (typeof s === "string" && s !== "" ? `${s.charAt(0).toUpperCase()}${s.slice(1)}${/[.?!]$/.test(s) ? "" : "."}` : null);
export function stateTree(state) {
  if (state?.running === true) return null;
  const at = typeof state?.name === "string" ? `/automation/residents/${encodeURIComponent(state.name)}` : null;
  const [title, act] = STATE_CARDS[state?.state] ?? STATE_CARDS.unknown;
  const link = act({ page: at, edit: at === null ? null : `${at}/edit` });
  return h("div", { class: "stt", "data-chat-stands": state?.state ?? "unknown" }, glyph(["waiting", "starting"].includes(state?.state) ? "hourglass" : "attention", { small: false }),
    h("div", null, h("b", null, title), h("p", null, sentence(state?.sentence) ?? "The console could not read whether it runs."), link === null || !link[1] ? null : h("div", { class: "tk__acts" }, h("a", { class: "btn btn--sm", href: link[1] }, link[0]))));
}

/** The questions to try, the console's own for the page beside it. */
export const triesTree = (path) => h("div", { class: "wf-chips as-sugg", role: "group", "aria-label": "Try" }, triesFor(path).map((q) => h("button", { type: "button", class: "wf-chip", "data-chat-try": q }, q)));

/** The box: the page it is about, which a person may take away, the words, Send, and Stop while an answer comes. */
export function boxTree({ id, about = null, running = true }) {
  return h("form", { class: "as-in", "data-chat-form": true },
    about === null ? null : h("span", { class: "as-about", "data-chat-about-chip": true }, "About: ", h("b", null, about.title), h("button", { type: "button", "data-chat-about-off": true, "aria-label": `Remove ${about.title}` }, glyph("failed"))),
    h("textarea", { id, name: "text", rows: 2, maxlength: 16384, "aria-label": "Ask pi", placeholder: CHAT_PLACEHOLDER, disabled: !running }),
    h("button", { type: "submit", class: "btn btn--primary", "data-chat-send": true, disabled: !running }, "Send"),
    h("button", { type: "button", class: "btn", "data-chat-stop": true, hidden: true }, glyph("pause"), "Stop"));
}

export const footTree = () => h("p", { class: "as-foot" }, `${CHAT_FOOT_WORDS} `, h("a", { class: "link", href: CHAT_RULES_HREF }, "Which ones"));
export const statusTree = () => h("p", { class: "as-line", "data-chat-status": true, role: "status", hidden: true });

/**
 * The conversation whole: its messages, what stands in its way, the questions to try, the box and the foot. On its own page (`calm`) the
 * foot's words stand in the card beside it, and the questions to try only where nothing was said yet.
 */
export function conversationTree({ messages = [], state = null, unread = false, about = null, path = null, id, ctx, calm = false }) {
  const running = state?.running === true;
  return [
    h("ol", { class: "as-msgs", "data-chat-log": true, "aria-live": "polite" }, threadTree(messages, ctx)),
    unread ? null : stateTree(state), statusTree(), running && !(calm && messages.length > 0) ? triesTree(path) : null, boxTree({ id, about, running }), calm ? null : footTree(),
  ];
}
