/**
 * A project's council, a page of its Settings (issues #1242 and #1709, the WorkProjectCouncilCalm card):
 *
 *   p-wpcc-mode    how far it may go, four steps side by side;       p-wpcc-may    the kinds of request it may decide;
 *   p-wpcc-record  how often it chose as the person did, the newest  p-wpcc-notes  the person's decision notes;
 *                  ten as marks, and the press that lets it decide;  p-wpcc-caps   what one council and a day of them may cost;
 *   p-wpcc-who     its members, each opening its own fields;         p-wpcc-save   the one press for all of it, once something changed.
 *
 * ONE FORM OVER SEVEN PANELS. Its fields stand in the panels and name it (`form="cst"`), so the presses of the record, forms of their own,
 * stand between them. It is sent whole, with a word for the settings it was drawn from, so nobody's later change is put back by it.
 *
 * What a reader may see is decided in `council-settings-view.mjs`: an operator on a console that takes changes gets the form, everyone else
 * the same facts with no control, and a viewer no note and nothing a member looks for. An agent's page draws none of it: its copy of a
 * project has no council in it, by rule.
 */
import { COUNCIL_BAR, COUNCIL_DECISIONS_MIN } from "@edgehero/pi-dispatch/council-count";
import { COUNCIL_DEFAULTS, COUNCIL_LOOKS_FOR_MAX, COUNCIL_MINUTES_MAX, COUNCIL_NOTES_MAX } from "@edgehero/pi-dispatch/council-settings";
import { barWords, shadowedBy } from "../../council-door.mjs";
import { COUNCIL_RECORD_DAYS, councilSettingsView } from "../../council-settings-view.mjs";
import { COUNCIL_KINDS, usdOf } from "../../council-words.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { councilKindField, councilMemberField } from "../council-actions.mjs";
import { councilHref, councilRefText, saidNoText } from "../council-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, clockHtml, moneyHtml, plural } from "./common.mjs";
import { acts, card, note, opensAtEnd, opensLine, projectOf, say, says } from "./project-parts.mjs";
import { notAgentsHtml } from "./project-sections.mjs";

/** The card's own words, for its ledger. */
export const COUNCIL_SETTINGS_WORDS = Object.freeze({
  mode: "How far it may go",
  about: "Council",
  who: "Its members",
  add: "Add a member",
  oneModel: "No two members share a model: one model asked twice agrees with itself.",
  may: "What it may decide",
  floorRow: "Security, and money over a cap",
  floorWhat: "always yours",
  mayNone: "With every switch off, each request still comes to {you}.",
  notes: "How you decide",
  notesNote: `The members read these, so they go to each member's provider: no key or token.`,
  draft: "Ask pi to draft them",
  caps: "Its limits",
  change: "Change",
  preview: "Preview changes",
  give: "Give it a council",
  decide: "Let the council decide",
  back: "Back to shadow",
});
const W = COUNCIL_SETTINGS_WORDS;
const AT_ONCE = "turning the council off, and a change that only sends you more. Each has an Undo. One that also starts its record again or ends a vote asks first, as everything else does.";
/** The steps of the ladder: each mode's name and what it does, in the card's words. */
export const COUNCIL_STEPS = Object.freeze([["off", "Off", "Every request comes to {you}."], ["advise", "Advise", "Its vote marks one choice."], ["shadow", "Shadow", "It notes its choice, and {you} decide{s}."], ["decide", "Decide", "It settles what it may, without asking {you}."]].map((row) => Object.freeze(row)));
/** What each kind of request is, in the few words its switch has room for. */
const KIND_WHAT = Object.freeze({ convention: "commands, names and layout", "how-to": "what the docs show", decided: "what an earlier answer settles", scope: "how much one run does", "budget-raise": "within the automation's limit", roadmap: "a move into or out of Now", product: "what customers get or pay for" });
const ROLE_ICONS = Object.freeze({ risk: "shield", maintainer: "info", cost: "spend" });
const FORM = "cst";
/** Why a council's request came to a person, by the record's word, as the count's line under "Came to you" says it. */
const SENT_WORDS = Object.freeze({ split: "split", unsure: "a member was unsure", "thin-context": "too little context", flagged: "flagged", "outside-mandate": "outside the mandate", floor: "the floor", "cap-reached": "past a cap", "no-class": "of no kind", failed: "failed" });


const box = ({ name, value, label, cls = "", list = null, max = null, mode = null, placeholder = null }) => html`<input class="wf-box${cls}" name="${name}" value="${value}" aria-label="${label}"${list === null ? null : html` list="${list}"`}${max === null ? null : html` maxlength="${String(max)}"`}${mode === null ? null : html` inputmode="${mode}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`} autocomplete="off" spellcheck="false" form="${FORM}">`;

/** A choice of one, as radios in the kit's segmented pill: the picked one is sent under `key`. */
const seg = (key, label, options) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(({ value, word, on = false, off = false }) => html`<label><input type="radio" name="cst-${key}" data-key="${key}" value="${value}" form="${FORM}"${on ? html` checked` : null}${off ? html` disabled` : null}>${off ? ui.icon("slot-held", { size: "sm" }) : null}${word}</label>`)}</div>`;

const datalist = (id, refs) => html`<datalist id="${id}">${refs.map((ref) => html`<option value="${ref}"></option>`)}</datalist>`;


const iconSm = (name) => ui.icon(name, { size: "sm" });
const said = (text, person) => text.replaceAll("{you}", person).replaceAll("{s}", person === "you" ? "" : "s");

/** What the page draws: the settings, who reads them and the record. Null where the project was not read, and on an agent's page. */
function ctxOf(v) {
  const p = projectOf(v);
  if (p === null || v.role === "agent") return null;
  const m = councilSettingsView({ project: p.id, council: p.council ?? null, role: v.role, acts: changesOffered(v) });
  // A first council is given by one press, which opens the form it needs (`give`); until then nothing of one is drawn.
  return { p, m, person: v.role === "operator" ? "you" : "a person", record: v.data?.councilRecord ?? null, form: m.form ?? null, given: !m.none || v.query?.give === "1" && Boolean(m.form) };
}

// ---- how far it may go ---------------------------------------------------------------------------------------------------------------

const step = (value, label, what, { on, locked, form }) => {
  const inner = html`<b>${locked ? iconSm("slot-held") : null}${label}</b><small>${what}</small>`;
  return html`<li>${form ? html`<label class="ld${locked ? " ld--off" : ""}"><input type="radio" name="cst-mode" data-key="mode" value="${value}" form="${FORM}"${on ? html` checked` : null}${locked ? html` disabled` : null}>${inner}</label>` : html`<span class="ld${on ? " ld--on" : ""}"${on ? html` aria-current="true"` : null}>${inner}</span>`}</li>`;
};

/** What stands behind the ? beside the title: what no council decides, what it reads, which model sorts a request, and who uses it. */
function aboutHtml(v, { m, person, record }) {
  const operator = v.role === "operator";
  const standing = v.data?.councilStanding;
  const answers = standing === null || standing === undefined ? "its standing answers, which could not be counted" : `${plural(standing.read, "standing answer")}${standing.held > 0 ? ` (${standing.held} more held back until ${operator ? "you agree" : "a person agrees"} again)` : ""}`;
  const earlier = record === null || record.unread ? "earlier decisions, which could not be counted" : `${plural(record.decisions, "earlier decision")} by a person`;
  const row = (title, body) => html`<span class="cst-q"><b>${title}</b> ${body}</span>`;
  return html`${row("What no council decides:", `secrets, permissions and network reach, money over a cap, merging, how a task ends, a request a member flags, and one with no named choices. That is in the code: no page, file or tool changes it, the Assistant included.`)}${row("What it reads:", `AGENTS.md and README.md of ${v.data.projectView.id}, ${answers}, ${earlier}, and ${operator ? "your" : "the person's"} notes. Without notes, or with fewer than ${COUNCIL_DECISIONS_MIN} earlier decisions, a request comes to ${person}.`)}${row("What counts:", `of a council in shadow, what it would have settled and ${person} then decided. The same question asked again counts once. Another member, model, round or note makes it another council, and its count starts again.`)}${row("Which kind a request is:", m.decisionModel === null ? `a small model can sort it first. None is set, so every request comes to ${person}.` : html`${m.decisionModel} sorts it first.`)}${row("Its limits:", `a request past any of them comes to ${person}. In round 2 each member sees the others' first votes.`)}${changesOffered(v) ? row("What applies at once:", AT_ONCE) : null}${row("Who uses it:", usedBy(v))}`;
}
/** Which automations leave the council out, or that it looks at all of them. Null where the triggers file could not be read. */
function usedBy(v) {
  const off = v.data?.councilOff;
  if (!Array.isArray(off)) return "not known: the automations could not be read.";
  const names = off.slice(0, 4).map((t) => t.name ?? t.id ?? t.flow ?? `row ${t.index + 1}`);
  return `every automation of ${v.data.projectView.id}.${off.length === 0 ? "" : ` ${listed(names)}${off.length > 4 ? ` and ${off.length - 4} more` : ""} ${off.length === 1 ? "turns" : "turn"} it off.`}`;
}


/** `p-wpcc-mode`: the four steps with the one it is on, and why no council starts as long as that is true. With no council, one line. */
export function councilMode(v) {
  if (v.role === "agent" && projectOf(v) !== null) return notAgentsHtml();
  const x = ctxOf(v);
  if (x === null) return null;
  const { p, m, person, form } = x;
  if (!x.given) return card({ title: "No council yet", body: html`${note(`Every request of ${p.id} comes straight to ${person}. A council is two to five models that vote on a request first, and say why.`)}${form ? acts(ui.btn({ href: `${hrefOf("project-council", { id: p.id })}?give=1`, kind: ["sm"], icon: "plus", label: W.give })) : null}` });
  const on = m.none ? "shadow" : m.mode;
  const stands = v.data?.councilStands ?? null;
  const starts = typeof v.data?.councilNoStart === "string" ? say(`${v.data.councilNoStart}.`, "attention", "fix") : null;
  return card({ title: W.mode, help: { what: W.about, body: aboutHtml(v, x), docs: "docs/council.md#change-it-in-the-console" }, body: html`<ol class="lad"${form ? html` role="radiogroup" aria-label="${W.mode}"` : null}>${COUNCIL_STEPS.map(([value, label, what]) => step(value, label, said(what, person), { on: on === value, locked: value === "decide" && on !== value, form }))}</ol>${m.mode === "decide" && stands !== null && stands.mode !== "decide" ? note("The file says decide. It works as shadow, and its record says why.") : null}${starts}` });
}

// ---- how often it chose as the person did --------------------------------------------------------------------------------------------

const MARKS = Object.freeze({ yes: ["ten--o", "as {you} chose", "done"], no: ["ten--x", "not as {you} chose", "failed"], open: ["ten--n", "to come", null] });
/** The newest ten it would have settled, the oldest first and what is still to come last, as marks named for who does not see them. */
function tenHtml(newest, person) {
  const marks = [...[...newest].reverse().map((agreed) => (agreed ? "yes" : "no")), ...Array.from({ length: Math.max(0, COUNCIL_BAR.requests - newest.length) }, () => "open")];
  const n = newest.filter(Boolean).length;
  return html`<p class="ten" role="img" aria-label="${n} of ${newest.length} as ${person} chose, ${COUNCIL_BAR.requests - newest.length} to come">${marks.map((mark) => { const [cls, title, icon] = MARKS[mark]; return html`<i class="${cls}" title="${said(title, person)}">${icon === null ? null : iconSm(icon)}</i>`; })}</p>`;
}
/** Why one whose file says decide does not (`shadowedBy`), as its tile is called. */
const SHADOWED = Object.freeze({ itself: "Back in shadow by itself", changed: "Another council by now", person: "Its switch is off", file: "Decide in the file, without your switch" });
/** What stands in the way of letting it decide (`councilDoor`'s `why`), as its line's title: two of them never read the same. */
const IN_THE_WAY = Object.freeze({ hosts: "A machine runs an older release", "hosts-unread": "The machines are not known", uncapped: "An automation has no dollar cap", "uncapped-unread": "The automations are not known" });
/** And the way to it, as its line's button. */
const wayTo = (d) => (d.upgrade ? ui.btn({ href: hrefOf("updates"), kind: ["sm"], label: "Upgrade" }) : d.triggers?.length > 0 ? ui.btn({ href: hrefOf("trigger", { index: d.triggers[0].index }), kind: ["sm"], label: `Open ${d.triggers[0].name}` }) : null);

/** The others of the same kind, each a link, where more than one stands in the way. */
const alsoTo = (d) => (d.upgrade || !(d.triggers?.length > 1) ? null : html` Also open ${d.triggers.slice(1, 4).map((t, i) => html`${i > 0 ? ", " : null}<a class="link" href="${hrefOf("trigger", { index: t.index })}">${t.name}</a>`)}.`);

/** The way back from deciding, which only narrows. */
const backToShadow = (p) => html`<div class="tk__acts" data-slot-here>${ui.actForm({ action: "council-decide-off", hidden: [["project", p.id]], label: W.back, icon: "rerun", atOnce: true })}</div>`;
/** What was asked, as a line's name: a request may be 8,000 characters, and its own page has all of it. */
const askShort = (text, most = 120) => { const all = Array.from(text.replace(/\s+/g, " ").trim()); return all.length > most ? `${all.slice(0, most - 1).join("").trimEnd()}…` : all.join(""); };

/**
 * `p-wpcc-record`: how often it chose as the person did, and what follows from it: whether it may decide, what is in the way, that it
 * decides now with the way back, or why it is back in shadow. `stands` and `door` are what the confirm judges too (`council-door.mjs`).
 */
export function councilRecord(v) {
  const x = ctxOf(v);
  if (x === null || x.m.none) return null;
  const { p, m, person, record: r, form } = x;
  const stands = v.data?.councilStands ?? null;
  const decides = m.mode === "decide" && stands?.mode === "decide";
  if (r === null || r.unread) return card({ title: "How it did is not known", body: html`${note(`Its record could not be read (is Valkey reachable?), so ${decides ? "how often it chose otherwise is not known. It decides, by its switch" : "nothing is settled"}. The settings here are the file's, and hold.`)}${decides && form ? backToShadow(p) : null}` });
  const bar = stands?.bar ?? r.bar;
  const { misses, more, would, agreed } = r.tally;
  const newest = Array.isArray(r.newest) ? r.newest : [];
  const open = [], hidden = [["project", p.id]];
  let lead;
  if (m.mode === "off") lead = "It is off, so nothing is counted.";
  else if (stands === null) lead = "Whether it may decide could not be read, so nothing is settled, and this cannot be changed now.";
  else if (stands.mode === "decide") {
    const by = stands.since.by !== null && v.role === "operator" ? `, by ${stands.since.by}` : "";
    lead = html`<b>It decides</b> since ${clockHtml(stands.since.at, v.now)}${by}. It settled ${plural(stands.lately, "request")} in the last 24 hours, of the ${stands.of} it may, and sent ${person} ${stands.week.sent} this week. At ${COUNCIL_BAR.agreed - 1} of ${COUNCIL_BAR.requests} it is back in shadow by itself.`;
    if (form) open.push(backToShadow(p));
  } else {
    const since = m.mode === "decide" ? shadowedBy(stands, person) : null;
    if (since !== null) open.push(say(html`<b>${SHADOWED[since.by]}.</b> ${stands.ended !== null && since.by !== "file" ? html`${clockHtml(stands.ended.at, v.now)}: ` : null}${since.text}${since.by === "itself" || since.by === "changed" ? `. Every request comes to ${person} again.` : ", so it works as shadow."}`, "attention", "fix"));
    const door = v.data?.councilDoor ?? [], others = door.filter((d) => d.why !== "bar");
    lead = bar.met ? `It may decide: ${bar.agreed} of its newest ${bar.requests} were what ${person} chose.` : `It may decide at ${COUNCIL_BAR.agreed} of ${COUNCIL_BAR.requests}: ${barWords(bar)}${m.mode === "advise" ? " Only a council in shadow notes what it would have settled." : ""}`;
    if (others.length > 0) {
      // The title has the count already, so where the count is not what stands in the way the lead is what is.
      lead = bar.met ? "Something has to change first." : `${lead} Something has to change first.`;
      open.push(says(others.map((d) => ({ mark: ui.mark("fix"), title: IN_THE_WAY[d.why] ?? "What is in the way", small: html`${d.text}.${form ? alsoTo(d) : null}`, act: form ? wayTo(d) : null }))));
    } else if (door.length === 0 && form) open.push(html`<div class="tk__acts" data-slot-here>${ui.actForm({ action: "council-decide-on", hidden, label: W.decide, icon: "done" })}</div>`);
  }
  const missLine = (row) => {
    const no = row.ended !== null && row.ended !== undefined;
    return { mark: ui.mark("fix"), href: councilHref(p.id, row.id), title: row.ask ? askShort(row.ask) : (no ? "It settled this one itself" : `Not as ${person} chose`), small: no ? `It settled it${row.would !== null ? ` as "${askShort(row.would, 40)}"` : ""}, and ${person} ${saidNoText({ person: { ended: row.ended } })}.` : row.would !== null ? `It would have chosen "${askShort(row.would, 40)}"${row.chose !== null && row.chose !== undefined ? `, and ${person} chose "${askShort(row.chose, 40)}"` : ""}.` : null, value: councilRefText(row) };
  };
  const why = r.why.map((word) => SENT_WORDS[word] ?? word);
  const lines = [...misses.map(missLine), ...(more > 0 ? [{ mark: ui.mark("fix"), title: misses.length > 0 ? `${more} more it chose otherwise` : more === 1 ? "It chose otherwise once" : `It chose otherwise ${more} times`, small: misses.length > 0 ? "older than the ones here" : null }] : []), ...(r.sent > 0 ? [{ mark: iconSm("comment"), href: hrefOf("council", { id: p.id }), title: `${r.sent} more came to ${person}`, small: why.length > 0 ? `${why.join(", ").replace(/^./, (c) => c.toUpperCase())}.` : null }] : [])];
  const title = bar.requests === 0 ? "It has not been compared yet" : `It chose as ${person === "you" ? "you did" : "the person did"} ${bar.agreed} of ${bar.requests} times`;
  return card({ title, body: html`${tenHtml(newest, person)}<p class="ask1__t">${lead}</p>${open.map((part) => part)}${lines.length === 0 ? null : says(lines)}${would > bar.requests ? note(`Those are its newest ${bar.requests}. Of all ${would} it would have settled, ${agreed} were what ${person} chose.`) : null}${r.unreadable > 0 ? note(`${plural(r.unreadable, "record")} could not be read, or a later release wrote ${r.unreadable === 1 ? "it" : "them"}.`) : null}` });
}

// ---- its members ---------------------------------------------------------------------------------------------------------------------

/** One member's fields: its role, its model, what it looks for, and the box that takes it out. */
function memberFields(place, row, fresh = false) {
  const id = (key) => `cst-${key}-${place}`;
  const input = (key, value, rest) => ui.field({ label: rest.label, id: id(key), hint: rest.hint ?? null, control: html`<input class="input" id="${id(key)}" name="${councilMemberField(key, place)}" value="${value}"${rest.list ? html` list="${rest.list}"` : null} maxlength="${String(rest.max)}" placeholder="${rest.placeholder}" autocomplete="off" spellcheck="false" form="${FORM}">` });
  return html`<div class="cst-one">${input("role", row.role, { label: "Role", max: 24, placeholder: "role" })}${input("model", row.model, { label: "Model", list: "cst-models", max: 200, placeholder: "provider/model", hint: W.oneModel })}${input("looks", row.looksFor ?? "", { label: "Looks for", max: COUNCIL_LOOKS_FOR_MAX, placeholder: "what it looks for" })}${fresh ? null : html`<label class="wf-check"><input type="checkbox" name="${councilMemberField("leave", place)}" form="${FORM}"> Take it out</label>`}</div>`;
}
const modelName = (ref) => (typeof ref === "string" && ref !== "" ? ref.slice(ref.indexOf("/") + 1) : "no model yet");
/** `p-wpcc-who`: who is in it, each with what it looks for and its model; a line opens its fields where they can be changed. */
export function councilWho(v) {
  const x = ctxOf(v);
  if (x === null || !x.given) return null;
  const { m, form } = x;
  const line = (row) => ({ mark: iconSm(ROLE_ICONS[row.role] ?? "eye"), title: (row.role || "A member").replace(/^./, (c) => c.toUpperCase()), small: row.looksFor ?? null, value: modelName(row.model) });
  // With no field to open, the line says the provider too: one model's name may be two providers'.
  const read = (row) => { const at = String(row.model ?? "").indexOf("/"); return at < 1 ? line(row) : { ...line(row), small: [row.looksFor, `on ${row.model.slice(0, at)}`].filter(Boolean).join(", ") }; };
  if (!form) return card({ title: W.who, body: html`${says(m.members.map(read))}${m.hasNotes && v.role !== "operator" ? note("Its decision notes are set. An operator reads them.") : null}` });
  const more = form.spare > 0 ? html`<details class="wl-open" id="cst-more"><summary class="btn btn--sm">${iconSm("plus")}${W.add}</summary>${memberFields(form.rows.length + 1, { role: "", model: "" }, true)}</details>` : null;
  return card({ title: W.who, body: html`<ul class="cl cl--say">${form.rows.map((row, i) => opensLine(line(row), memberFields(i + 1, row), { open: m.none && i === 0 }))}</ul>${more === null ? null : acts(more)}` });
}

// ---- what it may decide --------------------------------------------------------------------------------------------------------------

/** `p-wpcc-may`: the kinds of request it may settle, a switch each, and the two that never are. */
export function councilMay(v) {
  const x = ctxOf(v);
  if (x === null || !x.given) return null;
  const { m, form } = x;
  const row = (kind) => {
    const on = m.may.includes(kind.word);
    return html`<li class="setr"><span><b>${kind.label}</b><small>${KIND_WHAT[kind.word] ?? kind.what}</small></span>${form ? html`<label class="wf-sw"><input type="checkbox" name="${councilKindField(kind.word)}" aria-label="${kind.label}" form="${FORM}"${on ? html` checked` : null}></label>` : ui.switchHtml({ on, label: kind.label })}</li>`;
  };
  return card({ title: W.may, body: html`<ul class="setl setl--2">${COUNCIL_KINDS.map(row)}<li class="setr"><span><b>${W.floorRow}</b></span><span class="muted">${v.role === "operator" ? W.floorWhat : "a person's"}</span></li></ul>${m.may.length === 0 ? note(W.mayNone.replace("{you}", v.role === "operator" ? "you" : "a person")) : null}` });
}

// ---- how the person decides, and its limits ------------------------------------------------------------------------------------------

/** `p-wpcc-notes`: the person's own words for the members, an operator's alone. */
export function councilNotes(v) {
  const x = ctxOf(v);
  if (x === null || !x.given || v.role !== "operator") return null;
  const { m, form } = x;
  if (!form) return card({ title: W.notes, body: m.notes === null || m.notes === undefined ? note("No notes yet, so no council starts.") : html`<p class="wf-say">${m.notes}</p>` });
  const draft = v.chatDeclared === true ? acts(ui.btn({ kind: ["sm"], label: W.draft, href: "/chat", icon: "comment", say: `Draft my decision notes for ${m.project}'s council. Ask me first what I always decide myself, and what it may settle for me.` })) : null;
  return card({ title: W.notes, body: html`<div class="field"><textarea class="textarea" id="cst-notes" name="notes" aria-label="Your notes for the members" rows="4" maxlength="${String(COUNCIL_NOTES_MAX)}" form="${FORM}">${m.notes ?? ""}</textarea></div>${draft}${note(W.notesNote)}` });
}

/** `p-wpcc-caps`: what holds one council and a day of them, how long it may take, and what it has to agree on. */
export function councilCaps(v) {
  const x = ctxOf(v);
  if (x === null || !x.given) return null;
  const { m, form, record: r } = x;
  const n = form ? form.rows.length : m.members.length;
  const line = (icon, title, value) => ({ mark: iconSm(icon), title, value });
  const spent = r === null || r.unread || m.none ? null : html`${r.atLeast ? "at least " : ""}${plural(r.councils, "council")}, ${moneyHtml(r.costMicros)} in ${COUNCIL_RECORD_DAYS} days`;
  const field = (label, control) => html`<div><dt>${label}</dt><dd>${control}</dd></div>`;
  const dollars = (name, value, label) => html`<span>$</span>${box({ name, value, label: `${label}, in dollars`, cls: " cst-n", max: 12, mode: "decimal" })}`;
  const fields = !form ? null : opensAtEnd("cst-caps", W.change, html`<dl class="wf-props">${field("One council may cost", dollars("maxCostUsd", m.maxCostUsd, "One council may cost"))}${field("All of them, a day", dollars("dayUsd", m.dayUsd, "All of them, a day"))}${field("It may take", html`${box({ name: "maxMinutes", value: String(m.maxMinutes), label: `It may take, 1 to ${COUNCIL_MINUTES_MAX} minutes`, cls: " cst-n", max: 2, mode: "numeric" })}<span>minutes</span>`)}${field("Rounds", seg("rounds", "Rounds", [1, 2].map((k) => ({ value: k, word: k, on: m.rounds === k }))))}${field("The model that sorts requests", box({ name: "decisionModel", value: m.decisionModel ?? "", label: "The model that sorts requests", cls: " cst-w", list: "cst-deciders", max: 200, placeholder: "none" }))}</dl>`);
  return card({ title: W.caps, sub: spent, body: html`${says([line("spend", "One council", usdOf(m.maxCostUsd)), line("spend", "A day", usdOf(m.dayUsd)), line("clock", "Time", `${plural(m.maxMinutes, "minute")}, ${plural(m.rounds, "round")}`), line("done", "To agree", n > 0 ? `all ${n} the same` : "all of them the same")])}${fields}` });
}

/** `p-wpcc-save`: the form itself, whose one press stands at the foot once something is not saved (`data-when-changed`, script.mjs). */
export function councilSave(v) {
  const x = ctxOf(v);
  if (x === null || !x.given || !x.form) return null;
  const { m, form } = x, choices = v.data?.councilChoices ?? {};
  return html`<form class="act cst-save" id="${FORM}" data-action="council-settings" data-at-once data-slot-here autocomplete="off"${m.none ? null : html` data-when-changed hidden`}><input type="hidden" name="project" value="${m.project}"><input type="hidden" name="whole" value="1"><input type="hidden" name="drawn" value="${form.drawn}"><p>${m.none ? `At most $${COUNCIL_DEFAULTS.maxCostUsd} a request, unless you change its limits.` : "Not saved yet."}</p>${ui.btn({ type: "submit", kind: ["primary", "sm"], label: W.preview, icon: "eye" })}${datalist("cst-models", choices.models ?? [])}${datalist("cst-deciders", choices.deciders ?? [])}</form>`;
}

/** The page's panels, and where they stand: the notes lead where there are none yet, since no council starts without them. */
export const COUNCIL_SETTINGS_PANELS = Object.freeze([["p-wpcc-mode", councilMode], ["p-wpcc-record", councilRecord], ["p-wpcc-who", councilWho], ["p-wpcc-may", councilMay], ["p-wpcc-notes", councilNotes], ["p-wpcc-caps", councilCaps], ["p-wpcc-save", councilSave]]);
const two = (a, b) => ({ cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: [a] }, { cls: "wf-stack", items: [b] }] });
export const COUNCIL_SETTINGS_ITEMS = Object.freeze(["p-wpcc-mode", two("p-wpcc-record", "p-wpcc-who"), "p-wpcc-may", two("p-wpcc-notes", "p-wpcc-caps"), "p-wpcc-save"]);
export const COUNCIL_NOTES_FIRST_ITEMS = Object.freeze(["p-wpcc-mode", two("p-wpcc-notes", "p-wpcc-who"), "p-wpcc-may", two("p-wpcc-record", "p-wpcc-caps"), "p-wpcc-save"]);
/** Whether the page leads with the notes: a council that has none yet, on a page an operator reads. */
export const councilNotesLead = (v) => { const x = ctxOf(v); return x !== null && x.given && v.role === "operator" && !x.m.hasNotes; };
