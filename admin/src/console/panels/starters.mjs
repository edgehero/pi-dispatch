/**
 * Automations > Starters (issues #1193, #1324, #1359 and #1792, the WorkStartersCalm card): which work can be added, and is what was added up to
 * date. One starter's own page is `starter.mjs`.
 *
 *   p-wstc-yours   those applied here, with something to do first: half written, older on a machine, a newer one, not known; the others in one line
 *   p-wstc-all     each one that comes with pi-dispatch: what it does, a typical day and the most a day; those that are yours last
 *   p-wstc-ask     a sentence for the Assistant, which proposes one of those
 *   p-wstc-out     one from a folder or from GitHub: where it is
 *   p-wstc-place   the rest that is asked of it before it is read (`from`)
 *   p-wstc-fine    those with nothing to do, each with since when and from where
 *
 * Every string is text, and one from outside shows nothing before its preview, which has every file in full and the digest of what was read.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { docsHref } from "../../words.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, timeHtml } from "./common.mjs";
import { knownRepositories } from "./event-check.mjs";
import { acts, list, note } from "./fleet-parts.mjs";
import { listedResidentsOf } from "./residents.mjs";
import { STARTER_CARDS, STARTER_KINDS, starterCard } from "./starter-words.mjs";

export const STARTERS_WORDS = Object.freeze({
  sub: "Work that is ready to add, with its limits.",
  yours: "Yours",
  all: "Add one",
  ask: "Not sure which?",
  outside: "From a folder or GitHub",
  place: "Where it is, and where it works",
  unread: "The starters could not be read. Reload to try again.",
  // The rule and its reason, behind the "?": a starter brings instructions and limits, and only a person adds one that is not of this release.
  outsideHelp: "You see every file before anything is written. A starter brings instructions and limits, never rights: one that asks for more is refused. For GitHub, name the whole commit, so that what you read is what runs.",
});
export const viewOf = (view) => view?.data?.starters ?? null;
export const starterHref = (name) => hrefOf("starter", { name });
export const dollars = (s) => `$${Number(s).toFixed(Number(s) % 1 === 0 ? 0 : 2)}`;
export const money = (s) => `$${Number(s).toFixed(2)}`;
export const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
export const labelOf = (view, name) => list(viewOf(view)?.builtins).find((b) => b.name === name)?.label ?? name;

/** An agent token's copy (`agentStarters`): how many are applied, and how many are in each state, never which. */
const STATE_COUNTS = Object.freeze({ partial: "half written", differs: "older on a machine", newer: "with a newer one", edited: "changed here", current: "up to date", unknown: "not known" });
export function agentCounts(v) {
  const c = v.counts ?? {};
  const some = Object.entries(STATE_COUNTS).filter(([state]) => c[state] > 0).map(([state, words]) => ({ name: words, value: String(c[state]) }));
  return wfCard({ title: STARTERS_WORDS.yours, sub: `${c.applied ?? 0} of ${c.builtins ?? 0}`, body: html`${ui.setLines(some)}${note("An agent reads how many, and not which.")}` });
}

/** How an applied starter stands: `partial`, or the first of its states. A ledger of an older shape with nothing newer has something to record. */
export function stateOf(r) {
  if (r.state === "partial" || r.state === "upgrading") return "partial";
  if (r.state === "applying") return "applying";
  const s = list(r.copy?.states);
  if (s.length === 0) return "unknown";
  if (["differs", "newer", "unknown"].includes(s[0])) return s[0];
  if (r.source === "builtin" && Number.isSafeInteger(r.version) && r.version < 2) return "record";
  return s[0];
}
/** The states that ask for something, in the order they stand. */
const TODO = Object.freeze(["partial", "applying", "differs", "newer", "unknown", "record"]);
const releaseWords = (r) => (r.copy?.newer?.release ? `${r.copy.newer.release} is out` : "a newer one is out");

/** One that has something to do: what that is, and the way to it. */
function todoLine(view, r) {
  const state = stateOf(r), href = starterHref(r.name), may = canAct(view), label = labelOf(view, r.name);
  const to = (text, part, icon = null) => (may ? ui.btn({ href: `${href}#${part}`, kind: ["sm"], icon, label: html`${text}<span class="sr"> for ${label}</span>` }) : null);
  const on = listed(list(r.copy?.differsOn));
  const edited = list(r.copy?.states).includes("edited");
  const row = {
    partial: [ui.mark("fix"), "a file could not be written", to("What to do", "p-wsrc-mine", "chev-r")],
    applying: ["layers", "is being written now", null],
    differs: [ui.mark("fix"), `${on === "" ? "a machine" : on} ${list(r.copy?.differsOn).length > 1 ? "have" : "has"} another copy of its folder${list(r.copy?.states).includes("newer") ? `, and ${releaseWords(r)}` : ""}`, to("What to do", "p-wsrc-other", "chev-r")],
    newer: ["rerun", `${releaseWords(r)}${edited ? `. What ${may ? "you" : "was"} changed stays${may ? " yours" : ""}` : ""}`, to("See the upgrade", "p-wsrc-up", "eye")],
    unknown: ["info", "what it wrote was not kept, so an upgrade writes that down first", to(r.source === "builtin" ? "See the upgrade" : "Open", r.source === "builtin" ? "p-wsrc-up" : "p-wsrc-out", "eye")],
    record: ["info", "is up to date. Write down its files once, and upgrades know yours", to("Record it", "p-wsrc-up")],
  }[state];
  return { mark: row[0], title: label, small: row[1], href, button: row[2] };
}

/** "since 2 Dec, from 5.6.0": when it was added, and the copy it came from. */
export function sinceHtml(r, view) {
  const from = r.release ? `, from ${r.release}` : r.commit ? `, at ${r.commit.slice(0, 7)}` : r.source === "folder" ? ", from a folder" : "";
  return r.at ? html`since ${timeHtml(Date.parse(r.at), view.now)}${from}` : html`since when is not known${from}`;
}

/** `p-wstc-yours`: what was added here. Not there while nothing was, so that Add one leads. */
export function startersYours(view) {
  const v = viewOf(view);
  if (v?.agent === true) return agentCounts(v);
  if (v === null) return wfCard({ title: STARTERS_WORDS.yours, body: html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${STARTERS_WORDS.unread}</span></p>` });
  const rows = list(v.applied);
  if (rows.length === 0) return html``;
  const todo = rows.filter((r) => TODO.includes(stateOf(r))).sort((a, b) => TODO.indexOf(stateOf(a)) - TODO.indexOf(stateOf(b)));
  const fine = rows.length - todo.length;
  const more = fine === 0 ? null : html`<a class="cl-more" href="#p-wstc-fine">${String(fine)} ${todo.length > 0 ? "more " : ""}${fine === 1 ? "is" : "are"} up to date</a>`;
  return wfCard({ title: STARTERS_WORDS.yours, sub: String(rows.length), body: html`${ui.lineList(todo.map((r) => todoLine(view, r)), { say: true })}${more}` });
}
/** `p-wstc-fine`: those with nothing to do. */
export function startersFine(view) {
  const rows = viewOf(view)?.agent === true ? [] : list(viewOf(view)?.applied).filter((r) => !TODO.includes(stateOf(r)));
  if (rows.length === 0) return html``;
  return wfCard({ title: "Up to date", sub: String(rows.length), body: ui.lineList(rows.map((r) => ({ mark: ui.wellMark("Up to date"), title: labelOf(view, r.name), small: html`${sinceHtml(r, view)}${stateOf(r) === "edited" ? `, with ${canAct(view) ? "your" : "its"} changes` : ""}`, href: starterHref(r.name) })), { say: true }) });
}

/** `p-wstc-all`: the ones that come with pi-dispatch, by kind, those that are yours last. */
export function startersAll(view) {
  const v = viewOf(view);
  if (v === null || v.agent === true) return html``;
  const kind = view.query?.kind ?? "all", applied = new Set(list(v.applied).map((r) => r.name));
  // In the order of the cards' own list, and any this list does not know after them.
  const order = Object.keys(STARTER_CARDS), at = (b) => (order.includes(b.name) ? order.indexOf(b.name) : order.length);
  const every = [...list(v.builtins)].sort((a, b) => Number(applied.has(a.name)) - Number(applied.has(b.name)) || at(a) - at(b));
  const of = (key) => every.filter((b) => key === "all" || starterCard(b.name)?.kind === key);
  const chips = html`<nav class="gl-pick" aria-label="Show">${[["all", "All"], ...STARTER_KINDS].map(([key, label]) => html`<a class="chip${key === kind ? " chip--on" : ""}" href="${hrefOf("starters", key === "all" ? {} : { kind: key })}#p-wstc-all"${key === kind ? html` aria-current="page"` : null}>${label} ${String(of(key).length)}</a>`)}</nav>`;
  const tile = (b) => html`<li><a href="${starterHref(b.name)}"><span class="nd-i">${ui.icon(starterCard(b.name)?.icon ?? "skill")}</span><b>${b.label}</b><small>${starterCard(b.name)?.says ?? b.summary}</small>${applied.has(b.name) ? html`<span class="nd-c nd-c--on">${ui.icon("done", { size: "sm" })}yours</span>` : html`<span class="nd-c"><b>${dollars(b.typicalDayUsd)}</b> a day, ${dollars(b.cap.dayUsd)} at most</span>`}</a></li>`;
  return wfCard({ title: STARTERS_WORDS.all, body: html`<div class="flt">${chips}</div><ul class="nd-g">${of(kind).map(tile)}</ul>` });
}

/** `p-wstc-ask`: a sentence for the Assistant, which answers with one of those that come with pi-dispatch, for a person to confirm. */
export function startersAsk(view) {
  if (!canAct(view)) return html``;
  const known = listedResidentsOf(view);
  // Its row is of the file, so one that is there is there, also where what it does now was not read.
  if (known === null || (known.unknown && (known.fleetChat ?? null) === null) || ["file-unreadable", "file-invalid"].includes(known.state)) return wfCard({ title: STARTERS_WORDS.ask, body: note("Whether the Assistant is set up here could not be read.") });
  if ((known.fleetChat ?? null) === null) return wfCard({ title: STARTERS_WORDS.ask, body: html`${note("The Assistant can pick one for you. It is not set up here yet.")}${acts([ui.outLink({ href: docsHref("docs/fleet-chat.md"), label: "Set up the Assistant", btn: "sm" })])}` });
  return wfCard({ title: STARTERS_WORDS.ask, sub: "pi picks one, and you confirm it", body: html`<div class="sayit"><input type="text" id="wstc-say" maxlength="2000" autocomplete="off" placeholder="we answer support mail and fix small bugs" aria-label="What you work on"><button class="btn btn--sm" type="button" data-chat-say="Which starter fits this? " data-chat-say-field="wstc-say">${ui.icon("comment", { size: "sm" })}Ask pi</button></div>` });
}

const OUTSIDE = "github:acme/starters@ and the whole commit";
/** `p-wstc-out`: where one from outside is. Only a person adds one. */
export function startersOutside(view) {
  if (!canAct(view)) return html``;
  return wfCard({ title: STARTERS_WORDS.outside, sub: "only a person adds one", help: { what: STARTERS_WORDS.outside, body: STARTERS_WORDS.outsideHelp, docs: "docs/starters.md#your-own-starter" }, body: html`<form class="sayit" method="get" action="${hrefOf("starters")}#p-wstc-place"><input type="text" name="from" required maxlength="400" autocomplete="off" spellcheck="false" placeholder="${OUTSIDE}" aria-label="Where it is"${view.query?.from ? html` value="${view.query.from}"` : null}>${ui.btn({ type: "submit", kind: ["sm"], icon: "chev-r", label: "Next" })}</form>` });
}

export const FORGE_WORDS = Object.freeze({ github: "GitHub", gitlab: "GitLab", forgejo: "Forgejo", azure: "Azure DevOps" });
/** The forge the form begins with: the first one the projects here have a repository on. */
export const forgeAsked = (view) => { const first = knownRepositories(view)[0]?.forge; return Object.hasOwn(FORGE_WORDS, first ?? "") ? first : "github"; };
/** Where a starter works: a repository by its forge, those of the projects here on that forge offered by name, and a folder. `needs` leaves out what one can't use. */
export function placeFields(view, id, { needs = ["repo", "folder"], host = null } = {}) {
  const forge = forgeAsked(view), known = knownRepositories(view).filter((r) => r.forge === forge), forges = Object.entries(FORGE_WORDS);
  const repo = !needs.includes("repo") ? null : html`${ui.field({ id: `${id}-repo`, label: "Repository", hint: needs.includes("folder") ? "leave it empty for a folder alone" : null, control: html`<input class="input" id="${id}-repo" name="repo" maxlength="300" placeholder="acme/web" autocomplete="off" spellcheck="false"${known.length > 0 ? html` list="${id}-repos"` : null}>${known.length === 0 ? null : html`<datalist id="${id}-repos">${[...new Set(known.map((r) => r.repository))].map((r) => html`<option value="${r}"></option>`)}</datalist>`}` })}${ui.field({ id: `${id}-forge`, label: "It is on", control: ui.select({ id: `${id}-forge`, name: "forge", value: forge, options: forges.map(([value, label]) => ({ value, label })) }) })}`;
  const folder = !needs.includes("folder") ? null : ui.field({ id: `${id}-folder`, label: `Folder on ${host ?? "this computer"}`, hint: "a git repository with a commit", control: ui.input({ id: `${id}-folder`, name: "folder", placeholder: "/srv/web", maxlength: 1024 }) });
  return html`${repo}${folder}`;
}
/** `p-wstc-place`: what else is asked of one from outside, before it is read. */
export function startersPlace(view) {
  const from = view.query?.from ?? null;
  if (from === null || !canAct(view)) return html``;
  const id = "wstc-o";
  const cap = ui.field({ id: `${id}-cap`, label: "A day at most, in dollars", hint: "lower than its own, or empty", control: ui.input({ id: `${id}-cap`, name: "capUsd", type: "number" }) });
  const name = ui.field({ id: `${id}-name`, label: "Its name", hint: "as its starter.json has it", control: ui.input({ id: `${id}-name`, name: "name", required: true, maxlength: 24 }) });
  return wfCard({ title: STARTERS_WORDS.place, body: html`<p class="ask1__t"><code>${from}</code></p><form class="act" data-action="starter-apply" data-structured="starter" autocomplete="off" data-slot-here><fieldset data-config-controls disabled><input type="hidden" name="source" value="${from}"><div class="nd-f">${name}${placeFields(view, id, { host: viewOf(view)?.here?.host ?? null })}${cap}</div>${acts([ui.btn({ label: "Read it", type: "submit", kind: ["primary"], icon: "eye" }), ui.btn({ label: "Cancel", href: hrefOf("starters"), kind: ["ghost"] })])}</fieldset><noscript><p>Adding a starter needs JavaScript.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>` });
}

export const STARTERS_PANELS = Object.freeze([["p-wstc-place", startersPlace], ["p-wstc-yours", startersYours], ["p-wstc-all", startersAll], ["p-wstc-ask", startersAsk], ["p-wstc-out", startersOutside], ["p-wstc-fine", startersFine]]);
const two = (left, right) => ({ cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: [left] }, { cls: "nt-l", items: [right] }] });
export const STARTERS_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wstc-place", "p-wstc-yours", "p-wstc-all", two("p-wstc-ask", "p-wstc-out"), { cls: "rg-part", items: ["p-wstc-fine"] }] }]);
