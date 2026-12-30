/**
 * Automations > Always on > New (issue #1792, the WorkAlwaysOnNewCalm card; `REQ-RESIDENT-SERVICES`): one that is ready, from a starter, or your own
 * from a sentence. Six things are asked, and the rest is filled in, on a part of its own that a person may change.
 *
 *   p-waon-ready    those that come with a starter and are not here yet
 *   p-waon-own      your own: what it does, its name, its day, its model and what it runs. `resident-add` plans it, and its preview says what starts
 *   p-waon-fill     what is filled in
 *   p-waon-change   the same, to change; its fields are of the form above by their `form`, and one left empty keeps what is filled in
 *
 * ONE PLANNER, as its Edit tab (`resident-edit.mjs`): nothing here judges an entry. A refusal is said under the field it names.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { VENUE_LABEL } from "../../words.mjs";
import { changesOffered } from "./common.mjs";
import { wfCard } from "./frame.mjs";
import { errSlot, input, RESIDENT_EDIT_WORDS } from "./resident-edit.mjs";
import { starterCard, STARTER_BOARDS } from "./starter-words.mjs";

const list = (x) => (Array.isArray(x) ? x : []);
const FORM = "waon-add", PART = "p-waon-change";
export const ALWAYS_ON_NEW_WORDS = Object.freeze({
  sub: "It runs all day beside the jobs, with a day's money of its own.",
  ready: "Take one that is ready",
  own: "Or make your own",
  fill: "Filled in for you",
  change: "Change what is filled in",
  readOnly: "This console takes no change now.",
  viewer: "Only an operator adds one.",
});

/** `p-waon-ready`: at most four that a starter brings and that are not here yet, and the way to the others. */
export function newReady(view) {
  const s = view.data?.starters ?? null, applied = new Set(list(s?.applied).map((a) => a.name));
  const have = list(s?.builtins).filter((b) => list(b.residents).length > 0 && Object.hasOwn(STARTER_BOARDS, b.name) && !applied.has(b.name));
  if (have.length === 0) return html``;
  const order = Object.keys(STARTER_BOARDS), shown = have.sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name)).slice(0, 4);
  const tile = (b) => html`<li><a href="${hrefOf("starter", { name: b.name })}"><span class="nd-i">${ui.icon(starterCard(b.name)?.icon ?? "box")}</span><b>${STARTER_BOARDS[b.name][0]}</b><small>${STARTER_BOARDS[b.name][1]}</small><span class="nd-c">$${Number(b.residents[0].dayHoldUsd).toFixed(2)} a day at most</span></a></li>`;
  return wfCard({ title: ALWAYS_ON_NEW_WORDS.ready, sub: "each comes with its starter", end: html`<a class="link" href="${hrefOf("starters", {})}">All starters</a>`, body: html`<ul class="nd-g nd-g--4">${shown.map(tile)}</ul>` });
}

/** One labelled field of the form, its refusal under it. */
const asked = (label, field, options, hint = null) => html`<div class="field"><span class="field__label">${label}</span>${input({ field, label, ...options })}${hint === null ? null : html`<p class="field__hint">${hint}</p>`}${errSlot(field)}</div>`;
/** The models this deployment knows, offered while one is typed. */
const MODELS = "waon-models";
const modelsHere = (view) => [...new Set([...list(view.data?.models?.models).map((r) => r?.ref), ...list(view.data?.modelChoices).map((one) => (typeof one === "string" ? one : one?.id))].filter((ref) => typeof ref === "string"))].sort();

/** `p-waon-own`: your own. */
export function newOwn(view) {
  if (!changesOffered(view)) return wfCard({ title: ALWAYS_ON_NEW_WORDS.own, body: html`<p class="wf-sys__l">${view.role === "operator" ? ALWAYS_ON_NEW_WORDS.readOnly : ALWAYS_ON_NEW_WORDS.viewer}</p>` });
  const known = modelsHere(view);
  const body = html`<form class="act" id="${FORM}" data-action="resident-add" data-structured="resident-entry" data-entry-all data-fields-in="${PART}" autocomplete="off"><fieldset data-config-controls disabled>${asked("What should it do all day?", "purpose", { rows: 3, placeholder: "Watch new releases of our dependencies, and keep a page of what each one changes for us." })}<div class="nd-f">${asked("Its name", "name", { placeholder: "release-notes" }, "small letters, numbers and -")}${asked("A day at most, in dollars", "dayHoldUsd", { placeholder: "2.00" })}${asked("Its model", "models", { type: "list", placeholder: "openrouter/deepseek/deepseek-v3.2", list: known.length > 0 ? MODELS : null }, "its provider first")}${asked("What it runs", "command", { placeholder: "/release-notes" }, "a command in its image")}</div>${known.length === 0 ? null : html`<datalist id="${MODELS}">${known.map((ref) => html`<option value="${ref}"></option>`)}</datalist>`}<label class="nd-t"><input type="checkbox" data-entry="pages" data-entry-type="asks" aria-label="It keeps a page, and may ask you" checked><span><b>It keeps a page, and may ask you</b><small>you find both under its name</small></span></label><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "See what it starts" })}</div></fieldset><noscript><p class="wf-sys__l">${RESIDENT_EDIT_WORDS.noScript}</p></noscript></form>`;
  return wfCard({ title: ALWAYS_ON_NEW_WORDS.own, body });
}

const selfOf = (view) => (typeof view.data?.selfHost === "string" ? view.data.selfHost : null);
/** What is filled in, `[name, value]`: what `resident-add` writes where the form says nothing (`resident-plans.mjs`). */
export const alwaysOnFilled = (view) => [["Machine", selfOf(view) ?? "the console's own"], ["Image", "the one of this release"], ["Folder", "a new one, only for it"], ["May reach", "where its model is"], ["Memory and CPUs", "1 GiB and 0.5"]];
/** `p-waon-fill`: what is filled in, each a line that leads to its field. */
export function newFilled(view) {
  if (!changesOffered(view)) return html``;
  return wfCard({ title: ALWAYS_ON_NEW_WORDS.fill, body: ui.setLines(alwaysOnFilled(view).map(([name, value]) => ({ name, value, href: `#${PART}` }))) });
}

/** `p-waon-change`: the same, to change. */
export function newChange(view) {
  if (!changesOffered(view)) return html``;
  const box = (label, field, options, hint = null) => html`<div class="field"><span class="field__label">${label}</span>${input({ field, label, form: FORM, ...options })}${hint === null ? null : html`<p class="field__hint">${hint}</p>`}${errSlot(field)}</div>`;
  const venues = html`<div class="field"><span class="field__label">${VENUE_LABEL}</span><select class="select" form="${FORM}" data-enable disabled data-entry="venue" data-entry-type="text" aria-label="${VENUE_LABEL}"><option value="" selected>Docker</option><option value="podman">Podman</option></select>${errSlot("venue")}</div>`;
  const body = html`<div class="nd-f">${box("Machine", "worker", { placeholder: selfOf(view) ?? "the console's own" })}${venues}${box("Image", "image", { placeholder: "the one of this release" }, "by its digest")}${box("Folder", "folder", { placeholder: "a new one, only for it" })}${box("May reach", "egress", { type: "list", placeholder: "where its model is" }, "a comma between two sites")}${box("Memory", "memory", { placeholder: "1g" })}${box("CPUs", "cpus", { placeholder: "0.5" })}</div><div class="tk__acts">${ui.btn({ href: "#p-waon-own", kind: ["sm", "primary"], label: "Done" })}</div>`;
  return wfCard({ title: ALWAYS_ON_NEW_WORDS.change, sub: "one left empty stays as it is", body });
}

export const ALWAYS_ON_NEW_PANELS = Object.freeze([["p-waon-ready", newReady], ["p-waon-own", newOwn], ["p-waon-fill", newFilled], ["p-waon-change", newChange]]);
const cols = Object.freeze({ cls: "nt", slotAfter: true, items: [{ cls: "nt-l", items: ["p-waon-own"] }, { cls: "nt-l", items: ["p-waon-fill"] }] });
export const ALWAYS_ON_NEW_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-waon-ready", cols, { cls: "rg-part", items: ["p-waon-change"] }] }]);
/** The old address of what is filled in (`?fill=1`) has it open. That of a desk from a starter (`?from=starter`) is the page as it is: those lead. */
const FILL_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-waon-ready", cols, "p-waon-change"] }]);
export const alwaysOnNewLayoutOf = (view) => (view.query?.fill === "1" ? FILL_LAYOUT : ALWAYS_ON_NEW_LAYOUT);
