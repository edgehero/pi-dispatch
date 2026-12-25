/**
 * A project's council in its Settings (issue #1242, the WorkProjectSettings card's `p-wps-council`): every setting as a control of one
 * form with one preview, how its shadow record stands, what it knows, and what no council decides. What a reader may see is
 * decided in `council-settings-view.mjs`; an operator on a console that takes changes gets the form, everyone else the same facts
 * with no control. The form is sent whole, with a word for the settings it was drawn from, so nobody's later change is put back by it.
 */
import { COUNCIL_DECISIONS_MIN } from "@edgehero/pi-dispatch/council-count";
import { COUNCIL_DEFAULTS, COUNCIL_LOOKS_FOR_MAX, COUNCIL_MINUTES_MAX, COUNCIL_NOTES_MAX } from "@edgehero/pi-dispatch/council-settings";
import { COUNCIL_BAR } from "@edgehero/pi-dispatch/council-count";
import { COUNCIL_RECORD_DAYS, councilSettingsView } from "../../council-settings-view.mjs";
import { COUNCIL_KINDS, COUNCIL_MODE_WORDS, minutesOf, usdOf } from "../../council-words.mjs";
import { listed } from "../../words.mjs";
import { councilKindField, councilMemberField } from "../council-actions.mjs";
import { barWords, shadowedBy } from "../../council-door.mjs";
import { hrefOf } from "../addresses.mjs";
import { councilHref, councilRefText, saidNoText } from "../council-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, clockHtml, moneyHtml, plural } from "./common.mjs";

/** The card's own words, for its ledger. `{you}` and `{project}` are filled in for who reads them. */
export const COUNCIL_SETTINGS_WORDS = Object.freeze({
  title: "Council",
  modes: "Shadow: it records what it would settle, and you decide. Advise: its vote marks the recommended choice. Decide: it settles what it may, once you let it.",
  members: "Its members",
  add: "Add a member",
  addSub: "2 to 5",
  membersNote: "Each has a role, a model of its own and what it looks for. No two on one model: one model asked twice agrees with itself.",
  quorum: "all members choose the same",
  caps: "Past any cap, the request comes to you. In round 2 each member sees the others' first votes. The decision model says which kind each request is: without one, none is inside the list below, and every request comes to you.",
  may: "What it may decide",
  floorRow: "Security, and money over a cap",
  floorWhat: "the deployment's floor",
  advises: "With every switch off, each request still comes to you.",
  notes: "Your decision notes",
  notesNote: `Members read these as how you decide, so they go to each member's provider: up to 2,000 characters, and no key or token. Without notes, or with fewer than ${COUNCIL_DECISIONS_MIN} earlier decisions, a request comes to you as too little context.`,
  give: "Give it a council",
  giveSub: `two to five models vote first, at most $${COUNCIL_DEFAULTS.maxCostUsd} a request`,
  preview: "Preview changes",
  draft: "Ask pi to draft them",
  atOnce: "Turning the council off applies at once, with Undo, and so does a change that only sends you more. One that also starts its record again or ends a vote asks first, as anything else does.",
  decide: "Let the council decide",
  back: "Back to shadow",
  backNote: "Back to shadow needs no Confirm, and holds for every request it has not settled yet.",
  record: "Shadow record",
  counts: `Agreed counts this council's settings only; the others count ${COUNCIL_RECORD_DAYS} days.`,
  knows: "What it knows",
  knowsSub: "the project and you",
  floor: "Never decided by a council",
  floorSub: "the floor",
});
const W = COUNCIL_SETTINGS_WORDS;
/** Why a council's request came to a person, by the record's word, as the count's line under "Came to you" says it. */
const SENT_WORDS = Object.freeze({ split: "split", unsure: "a member was unsure", "thin-context": "too little context", flagged: "flagged", "outside-mandate": "outside the mandate", floor: "the floor", "cap-reached": "past a cap", "no-class": "of no kind", failed: "failed" });

const note = (text) => html`<p class="wf-sys__l">${text}</p>`;
const h4 = (text) => html`<h3 class="wf-h4">${text}</h3>`;
const props = (pairs) => html`<dl class="wf-props">${pairs.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const fold = (title, sub, body, open = false) => html`<details class="wf-fold"${open ? html` open` : null}><summary>${ui.icon("chev-r", { size: "sm" })}<b>${title}</b><span>${sub}</span></summary><div class="wf-fold__b">${body}</div></details>`;
const box = ({ name, value, label, cls = "", list = null, max = null, mode = null, placeholder = null }) => html`<input class="wf-box${cls}" name="${name}" value="${value}" aria-label="${label}"${list === null ? null : html` list="${list}"`}${max === null ? null : html` maxlength="${String(max)}"`}${mode === null ? null : html` inputmode="${mode}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`} autocomplete="off" spellcheck="false">`;

/** A choice of one, as radios in the kit's segmented pill: the picked one is sent under `key`. */
const seg = (key, label, options) => html`<div class="seg" role="radiogroup" aria-label="${label}">${options.map(({ value, word, on = false, off = false }) => html`<label><input type="radio" name="cst-${key}" data-key="${key}" value="${value}"${on ? html` checked` : null}${off ? html` disabled` : null}>${off ? ui.icon("slot-held", { size: "sm" }) : null}${word}</label>`)}</div>`;

function memberRow(place, m) {
  const which = m.role || `member ${place}`;
  return html`<li class="setr cst-m"><div class="cst-m__f">${box({ name: councilMemberField("role", place), value: m.role, label: `Member ${place}: its role`, max: 24, placeholder: "role" })}${box({ name: councilMemberField("model", place), value: m.model, label: `Member ${place}: its model`, list: "cst-models", max: 200, placeholder: "provider/model" })}${box({ name: councilMemberField("looks", place), value: m.looksFor ?? "", label: `Member ${place}: what it looks for`, cls: " cst-m__l", max: COUNCIL_LOOKS_FOR_MAX, placeholder: "what it looks for" })}</div><label class="btn btn--sm btn--ghost cst-rm"><input type="checkbox" name="${councilMemberField("leave", place)}" aria-label="Take ${which} out"><span>Remove</span><span>Keep</span></label></li>`;
}

const datalist = (id, refs) => html`<datalist id="${id}">${refs.map((ref) => html`<option value="${ref}"></option>`)}</datalist>`;

function formHtml(v, m) {
  const { form } = m;
  const choices = v.data?.councilChoices ?? {};
  const modes = Object.entries(COUNCIL_MODE_WORDS).map(([value, [word]]) => ({ value, word, on: m.mode === value, off: value === "decide" }));
  const blank = { role: "", model: "", looksFor: null };
  const dollars = (name, value, label) => html`<span>$</span>${box({ name, value, label: `${label}, in dollars`, cls: " cst-n", max: 12, mode: "decimal" })}`;
  const may = (kind) => html`<li class="setr"><span><b>${kind.label}</b><small>${kind.what}</small></span><label class="wf-sw"><input type="checkbox" name="${councilKindField(kind.word)}" aria-label="${kind.label}"${m.may.includes(kind.word) ? html` checked` : null}></label></li>`;
  return html`<form class="act cst" data-action="council-settings" data-at-once data-slot-here autocomplete="off"><input type="hidden" name="project" value="${m.project}"><input type="hidden" name="whole" value="1"><input type="hidden" name="drawn" value="${form.drawn}">
<div class="tk__acts">${seg("mode", "Mode", modes)}</div>${note(W.modes)}
${h4(W.members)}<ul class="setl">${form.rows.map((row, i) => memberRow(i + 1, row))}</ul>${form.spare > 0 ? fold(W.add, W.addSub, html`<ul class="setl">${memberRow(form.rows.length + 1, blank)}</ul>`) : null}${note(W.membersNote)}
${props([
    ["Quorum", html`<span>${W.quorum}</span>`],
    ["Rounds", seg("rounds", "Rounds", [1, 2].map((n) => ({ value: n, word: n, on: m.rounds === n })))],
    ["A council may cost", dollars("maxCostUsd", m.maxCostUsd, "A council may cost")],
    ["All of them, a day", dollars("dayUsd", m.dayUsd, "All of them, a day")],
    ["A council may take", html`${box({ name: "maxMinutes", value: String(m.maxMinutes), label: `A council may take, 1 to ${COUNCIL_MINUTES_MAX} minutes`, cls: " cst-n", max: 2, mode: "numeric" })}<span>minutes</span>`],
    usedBy(v),
    ["Decision model", box({ name: "decisionModel", value: m.decisionModel ?? "", label: "Decision model", cls: " cst-w", list: "cst-deciders", max: 200, placeholder: "none" })],
  ])}${note(W.caps)}
${h4(W.may)}<ul class="setl">${COUNCIL_KINDS.map(may)}<li class="setr"><span><b>${W.floorRow}</b><small>${W.floorWhat}</small></span><span class="muted">never</span></li></ul>${note(W.advises)}
${ui.field({ label: W.notes, id: "cst-notes", control: ui.textarea({ id: "cst-notes", name: "notes", value: m.notes ?? "", rows: 4, maxlength: COUNCIL_NOTES_MAX }) })}${note(W.notesNote)}
<div class="tk__acts">${ui.btn({ type: "submit", kind: ["primary", "sm"], label: W.preview, icon: "eye" })}${v.chatDeclared === true ? ui.btn({ kind: ["ghost", "sm"], label: W.draft, href: "/chat", icon: "comment", say: `Draft my decision notes for ${m.project}'s council. Ask me first what I always decide myself, and what it may settle for me.` }) : null}</div>${note(W.atOnce)}
${datalist("cst-models", choices.models ?? [])}${datalist("cst-deciders", choices.deciders ?? [])}</form>`;
}

/** Which automations leave the council out, or that it looks at all of them. Null where the triggers file could not be read. */
function usedBy(v) {
  const off = v.data?.councilOff;
  if (!Array.isArray(off)) return ["Used by", html`<span>not known: the automations could not be read</span>`];
  const names = off.slice(0, 4).map((t) => t.name ?? t.id ?? t.flow ?? `row ${t.index + 1}`);
  return ["Used by", html`<span>every automation of ${v.data.projectView.id}${off.length === 0 ? "" : `; ${listed(names)}${off.length > 4 ? ` and ${off.length - 4} more` : ""} ${off.length === 1 ? "turns" : "turn"} it off`}</span>`];
}

/** A project with no council: what that means, the same for every reader. */
const noneHtml = (m, person) => html`<p class="wf-say"><span><b>No council.</b> Every request of ${m.project} comes straight to ${person}. A council is two to five models that vote on a request first, and say why.</span></p>`;

/** The same settings for a reader with no control: a viewer, or an operator on a console that takes no changes. */
function factsHtml(v, m, person) {
  if (m.none) return noneHtml(m, person);
  const may = COUNCIL_KINDS.filter((kind) => m.may.includes(kind.word)).map((kind) => kind.label);
  return html`${props([
    ["Mode", html`<span>${COUNCIL_MODE_WORDS[m.mode]?.[0] ?? m.mode}</span>`],
    ["Quorum", html`<span>${W.quorum}</span>`],
    ["Members", html`<span>${m.members.map((row, i) => html`${i === 0 ? "" : ", "}${row.role} on <span class="code">${row.model}</span>${row.looksFor ? `, for ${row.looksFor}` : ""}`)}</span>`],
    ["Rounds", html`<span>${m.rounds}</span>`],
    ["A council may cost", html`<span>${usdOf(m.maxCostUsd)}</span>`], ["All of them, a day", html`<span>${usdOf(m.dayUsd)}</span>`], ["A council may take", html`<span>${minutesOf(m.maxMinutes)}</span>`],
    usedBy(v),
    ["Decision model", html`<span>${m.decisionModel === null ? "none" : html`<span class="code">${m.decisionModel}</span>`}</span>`],
    [W.may, html`<span>${may.length === 0 ? "nothing: it only advises" : listed(may)}; never security, or money over a cap</span>`],
    ["Decision notes", html`<span>${m.hasNotes ? (typeof m.notes === "string" ? m.notes : "set; an operator reads them") : "none"}</span>`],
  ])}`;
}

/** Why one whose file says decide does not (`shadowedBy`), as its tile is called. */
const SHADOWED = Object.freeze({ itself: "Back in shadow by itself", changed: "Another council by now", person: "Its switch is off", file: "Decide in the file, without your switch" });
/**
 * Whether the council decides, and the one press that goes there (issue #1241): how far its record is, what is in the way of it, how it stands while it decides with
 * the way back, and why it is back in shadow by itself. `stands` and `door` are what the confirm judges too (`council-door.mjs`).
 */
function decideHtml(v, m, person) {
  const stands = v.data?.councilStands ?? null;
  if (m.mode === "off") return null;
  const tile = (mark, title, body, acts = null) => html`<article class="stt">${ui.mark(mark)}<div><b>${title}</b>${body}${acts}</div></article>`;
  const act = (form) => (m.form ? html`<div class="tk__acts" data-slot-here>${form}</div>` : null);
  const hidden = [["project", m.project]];
  const back = act(ui.actForm({ action: "council-decide-off", hidden, label: W.back, icon: "rerun", atOnce: true }));
  if (stands === null) return html`${h4(W.decide)}${note("How its councils did could not be read (is Valkey reachable?), so nothing is settled, and this cannot be changed now.")}`;
  const { bar } = stands;
  if (stands.mode === "decide") {
    const by = stands.since.by !== null && v.role === "operator" ? `, by ${stands.since.by}` : "";
    return html`${h4(W.decide)}${tile("ready", "Deciding", html`<p>Since ${clockHtml(stands.since.at, v.now)}${by}. It settled ${plural(stands.lately, "request")} in the last 24 hours, of the ${stands.of} it may, and sent ${person} ${stands.week.sent} this week. ${bar.agreed} of its newest ${bar.requests} agreed; at ${COUNCIL_BAR.agreed - 1} it is back in shadow by itself.</p>`, html`${back}${m.form ? html`<p>${W.backNote}</p>` : null}`)}`;
  }
  const since = m.mode === "decide" ? shadowedBy(stands, person) : null;
  const told = since === null ? null : tile("fix", SHADOWED[since.by], html`<p>${stands.ended !== null && since.by !== "file" ? html`${clockHtml(stands.ended.at, v.now)}: ` : null}${since.text}${since.by === "itself" || since.by === "changed" ? `. Every request comes to ${person} again, and ${person === "you" ? "you let" : "a person lets"} it decide again once it meets the bar.` : ", so it works as shadow."}</p>`);
  const door = v.data?.councilDoor ?? [];
  const open = door.length === 0;
  const of = COUNCIL_BAR.requests;
  const others = door.filter((d) => d.why !== "bar");
  // The way to what is in the way of it, beside its words wherever they stand.
  const wayTo = (d) => html`${d.upgrade && m.form ? html` <a class="link" href="${hrefOf("updates")}">Upgrade</a>` : null}${d.triggers ? html` ${d.triggers.slice(0, 4).map((t, n) => html`${n === 0 ? null : ", "}<a class="link" href="${hrefOf("trigger", { index: t.index })}">Open ${t.name}</a>`)}` : null}`;
  const press = open ? ui.actForm({ action: "council-decide-on", hidden, label: W.decide, icon: null }) : html`<button class="btn btn--sm" type="button" disabled>${W.decide}</button>`;
  return html`${h4(W.decide)}${told}<div class="tk__prog">${ui.meter({ value: bar.requests, max: of, label: `${bar.requests} of the ${of} requests it needs`, status: bar.met ? "ok" : "idle", height: 8 })}<small>${bar.requests < of ? `${bar.requests} of ${of} requests` : `its newest ${of} requests`}, ${bar.agreed} agreed</small></div><p class="wf-say"><span><b>${open ? "Open: " : "Closed: "}${open ? barWords(bar) : door[0].why === "bar" ? barWords(bar) : `${door[0].text}.`}</b>${open ? null : wayTo(door[0])} ${open ? `${bar.agreed} of the newest ${of} requests it would have settled are what ${person} chose.` : `It opens once ${COUNCIL_BAR.agreed} of the newest ${of} requests it would have settled are what ${person} chose. The same question asked again counts once.`}${m.mode === "advise" ? " Only a council in shadow records what it would have settled." : ""}</span></p>${others.filter((d) => d !== door[0]).map((d) => html`<p class="wf-say">${ui.mark("fix")} <span>${d.text}.${wayTo(d)}</span></p>`)}${act(press)}`;
}

function recordHtml(r, v, person) {
  if (r === null || r.unread) return fold(W.record, "not known", html`<p>How its councils did could not be read (is Valkey reachable?). The settings above are the file's and hold.</p>`);
  const { would, agreed, misses, more } = r.tally;
  const why = r.why.map((word) => SENT_WORDS[word] ?? word);
  const floor = r.atLeast ? "at least " : "";
  const stat = (label, value, small) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b><small>${small}</small></div>`;
  const miss = (x) => html`<a class="link" href="${councilHref(v.data.projectView.id, x.id)}">${councilRefText(x)}</a>${x.ended !== null && x.ended !== undefined ? `. It settled it${x.would === null ? "" : ` as "${x.would}"`}; ${person} ${saidNoText({ person: { ended: x.ended } })}` : x.would !== null && x.chose !== null ? `. It would have chosen "${x.would}"; ${person} chose "${x.chose}"` : ""}`;
  return fold(W.record, html`${plural(would, "request")} it would have settled, ${agreed} agreed; ${moneyHtml(r.costMicros)} in ${COUNCIL_RECORD_DAYS} days`, html`<div class="wf-stats">${stat("Agreed", `${agreed} of ${would}`, `${person} chose what it would have`)}${stat(`Came to ${person}`, r.sent, why.length > 0 ? why.join(", ") : "none on its own merits")}${stat("Councils", `${floor}${r.councils}`, html`${COUNCIL_RECORD_DAYS} days, ${moneyHtml(r.costMicros)}`)}</div><p class="wf-sys__l">${W.counts}</p>${misses.length === 0 ? null : html`<p>${misses.length + more === 1 ? "The miss" : `The ${misses.length + more} misses`}: ${misses.map((x, i) => html`${i === 0 ? "" : "; "}${miss(x)}`)}${more > 0 ? `; and ${more} more` : ""}.</p>`}${r.unreadable > 0 ? html`<p>${plural(r.unreadable, "record")} could not be read, or a later release wrote ${r.unreadable === 1 ? "it" : "them"}.</p>` : null}`, would > 0);
}

function knowsHtml(r, v, person) {
  const operator = v.role === "operator";
  const standing = v.data?.councilStanding;
  const said = standing === null || standing === undefined ? "its standing answers, which could not be counted" : `${plural(standing.read, "standing answer")}${standing.held > 0 ? ` (${standing.held} more ${standing.held === 1 ? "is" : "are"} held back until ${operator ? "you agree" : "a person agrees"} again)` : ""}`;
  const earlier = r === null || r.unread ? "earlier decisions, which could not be counted" : `${plural(r.decisions, "earlier decision")} by a person`;
  const item = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  return fold(W.knows, operator ? W.knowsSub : "the project and who decides", html`<ul class="wf-next">${item("folder", `About ${v.data.projectView.id}`, `AGENTS.md and README.md at each run's base, ${said}, and ${earlier}`)}${item("eye", operator ? "About you" : "About who decides", `the decision notes, and what ${person} chose on similar requests`)}</ul>`);
}

const floorHtml = () => fold(W.floor, W.floorSub, html`<ul class="ny__list"><li>Security: secrets, credentials, permissions, network reach.</li><li>Money over an automation's declared cap, and a gate pi-dispatch cannot enforce.</li><li>A request with no named choices, or one a member flags.</li><li>What a person answered on the task before, and how a task ends.</li><li>Merging, which is never a gate.</li></ul><p>The floor is code: no page, file or tool puts one of these in a mandate, the Assistant included.</p>`);

/** The panel. An agent's page draws none: its copy of a project has no council in it, by rule. */
export function projectCouncil(v) {
  const p = v?.data?.projectView ?? null;
  if (p?.state !== "ready" || v.role === "agent") return null;
  const m = councilSettingsView({ project: p.id, council: p.council ?? null, role: v.role, acts: changesOffered(v) });
  const person = v.role === "operator" ? "you" : "a person";
  const record = v.data?.councilRecord ?? null;
  return html`<div class="wf-card"><div class="wf-card__h"><h2>${W.title}</h2>${m.mode === "off" && m.form && !m.none ? html`<span class="wf-card__sub">off: every request comes straight to you</span>` : null}</div>${typeof v.data?.councilNoStart === "string" ? html`<p class="wf-say">${ui.mark("fix")} <span>${v.data.councilNoStart}.</span></p>` : null}${!m.form ? factsHtml(v, m, person) : m.none ? html`${noneHtml(m, person)}${fold(W.give, W.giveSub, formHtml(v, m))}` : formHtml(v, m)}${m.none ? null : html`${decideHtml(v, m, person)}${recordHtml(record, v, person)}${knowsHtml(record, v, person)}`}${m.none && !m.form ? null : floorHtml()}</div>`;
}
