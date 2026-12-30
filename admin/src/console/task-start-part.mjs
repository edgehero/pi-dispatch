/**
 * Start it (issue #1724), on a task that is planned and that nothing started: on its own page, on its page of the roadmap and in a plan, one part for the three so that they offer and
 * say the same. PURE, over what the load read of the task (`deps.taskStart`, task-start-view.mjs): `{ lane, waitsOn, able, offers, off, last, known, pull }`, `offers` for an operator alone and `able` whether there is one, null where that was not read.
 */
import { shortRef } from "../words.mjs";
import { TASK_START_ACTION } from "../task-start-view.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { canAct, clockHtml } from "./panels/common.mjs";
import { hrefTo } from "./panels/overview.mjs";

export const START_LANES = Object.freeze({ now: "Now", next: "Next", later: "Later" });

/** What became of the last press of Start it, a sentence: why nothing started, or that a machine is about to. Null for one that started, whose run says the rest. */
export function startSaid(ask, view) {
  if (ask === null || ask === undefined || ask.state === "started") return null;
  if (["pending", "taken", "made"].includes(ask.state)) return { waits: true, text: html`${ask.by} started it at ${clockHtml(Date.parse(ask.at), view.now)}. A machine takes it within 5 minutes.` };
  if (ask.state === "expired") return { text: "No machine that holds this project took it, so nothing started. See which ones answer on System." };
  if (ask.state === "unknown") return { text: "The machine that took it stopped before it said whether its run is in line. Look again in a few minutes before you start it once more." };
  const why = {
    "member-gone": "its repository left the project", "automation-changed": "its automation changed after you confirmed", "automation-off": "its automation was switched off", "not-open": "it is not an open issue any more",
    ran: "a run worked on it already", "label-held": "a label on it keeps this automation away", "other-first": "its labels start another automation first",
    busy: "something works on it already, or waits for an answer", "just-ended": html`a run of it ended a moment ago${Number.isSafeInteger(ask.until) ? html`, and it can start again from ${clockHtml(ask.until, view.now)}` : null}`,
  }[ask.why] ?? "its forge, or what runs now, did not answer";
  return { text: html`Nothing started: ${why}.` };
}

/** What stands before a task starts, and Start it, as the body of a card. `known` whether the page knows that it is planned where the roadmap does not say so, `out` the way to its forge, `stands` false where the page says already which lane holds it. Null where there is nothing to say. */
export function startBody(view, got, item, { known = true, out = null, stands: placed = true } = {}) {
  if (got === null || got === undefined || got.unread || got.pull) return null;
  if (got.ran) return html`<div class="ask1"><p class="ask1__t">A run worked on it already: <a class="link" href="${hrefTo(view, "task", { item: got.ran })}">${shortRef(got.ran)}</a>.</p></div>`;
  const said = startSaid(got.last?.ask, view);
  if (!got.known && said === null && !known) return null;
  const waits = got.waitsOn?.length > 0 ? html`<p class="ask1__t">It waits for ${got.waitsOn.map((ref, i) => html`${i === 0 ? null : ", "}<a class="link" href="${hrefTo(view, "task", { item: ref.toLowerCase() })}">${shortRef(ref)}</a>`)}.</p>` : null;
  const stands = !placed ? waits : html`<p class="ask1__t">${got.lane === null || got.lane === undefined ? "Nothing runs yet." : `It stands in ${START_LANES[got.lane]}, and nothing runs yet.`}</p>${waits}`;
  // A choice stands with its own button, on a row above what else there is to press: beside Move it would look like a place to move it to.
  const done = (body, acts, apart = false) => html`<div class="ask1">${stands}${body}${apart ? acts : null}<div class="tk__acts">${apart ? null : acts}${out}</div></div>`;
  if (!canAct(view) || !Array.isArray(got.offers)) return done(view?.role === "operator" ? null : html`<p class="ask1__t">${got.able === false ? "No automation can start it now." : "An operator can start it."}</p>`, null);
  if (said?.waits) return done(html`<p class="ask1__t">${said.text}</p>`, null);
  const why = said === null ? null : html`<p class="ask1__t">${said.text}</p>`;
  if (got.offers.length === 0) return done(html`${why}<p class="ask1__t">${got.triggersUnread ? "Which automation would take it could not be read." : got.off ? "The automation that would take it is switched off." : "No automation takes an issue of this repository by its label."}</p>`, got.triggersUnread ? null : ui.btn({ label: "Automations", href: hrefOf("automation"), kind: ["sm"] }));
  const [first] = got.offers;
  const one = got.offers.length === 1;
  const takes = one ? html`<p class="ask1__t"><b>${first.name}</b> takes it, ${first.models}. The issue gets the ${first.labels.length === 1 ? "label" : "labels"} ${first.labels.map((l, i) => html`${i === 0 ? null : " and "}<span class="code">${l}</span>`)}.</p>` : null;
  const pick = one ? null : ui.field({ label: "The automation that takes it", id: "wkc-start-with", control: ui.select({ id: "wkc-start-with", name: "with", options: got.offers.map((o) => ({ value: o.key, label: o.name })), value: first.key }) });
  return done(html`${why}${takes}`, ui.actForm({ action: TASK_START_ACTION, hidden: [["item", item], ...(one ? [["with", first.key]] : [])], fields: pick, label: "Start it", kind: ["primary"], icon: "play" }), !one);
}

/** Start it alone, for a line of several tasks: its button where one automation takes it, or the way to the task's page, where a person picks one or reads why not. Null where nothing is to press. */
export function startButton(view, got, item) {
  if (got === null || got === undefined || got.unread || got.pull || got.ran || !canAct(view) || !Array.isArray(got.offers) || got.offers.length === 0) return null;
  if (startSaid(got.last?.ask, view) !== null || got.offers.length > 1) return ui.btn({ href: hrefTo(view, "task", { item: item.toLowerCase() }) ?? "/tasks", kind: ["sm"], icon: "play", label: "Start it" });
  return ui.actForm({ action: TASK_START_ACTION, hidden: [["item", item], ["with", got.offers[0].key]], label: "Start it", kind: ["sm"], icon: "play" });
}
