/**
 * A task that waits for its plan to have room, or for somebody to sign in (issue #1734, REQ-LOGIN-WAIT-IS-SAID, the WorkTaskCalm card's `p-wkc-plan`
 * and `p-wkc-out`): until when, that it costs nothing, and what a person can do. The way to go on now is another model that a key pays, for this task
 * alone (`other-model.mjs`). PURE, over the row the worker wrote of the wait and `explainWait`'s words of it.
 *
 * A VIEWER reads the same, with no button.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { OTHER_MODEL_ACTION, OTHER_MODEL_WHYS, otherModelsFor } from "../../other-model.mjs";
import { partsHtml } from "../wait-words.mjs";
import { wfCard } from "./automation-page.mjs";
import { canAct, clockHtml, count } from "./common.mjs";
import { acts, list, operatorOf } from "./fleet-parts.mjs";
import { ageWords } from "./overview.mjs";
import { creditSaidHtml } from "./plan-credit-parts.mjs";

const PLAN_WHYS = Object.freeze(["subscription-quota", "subscription-reserve"]);

/** How many other jobs wait for the same login, by its id on its machine. */
function alsoWait(view, row) {
  const rows = list(view.data?.snapshot?.waiting?.rows).filter((other) => other?.jobId !== row.jobId && other?.connection === row.connection && other.host === row.host && OTHER_MODEL_WHYS.includes(other.why));
  return rows.length === 0 ? null : ` ${count(rows.length)} other ${rows.length === 1 ? "task waits" : "tasks wait"} for the same.`;
}

/** Start it on another model: `button` among the others with one model, `under` them a list to pick from with more. Null for who may not, and where no model that ran here fits. */
function otherModel(view, row) {
  if (!canAct(view) || row.payer === "credit") return null;
  const s = view.data?.snapshot;
  const trigger = Number.isSafeInteger(row.trigger) ? list(s?.triggers?.triggers).find((t) => t?.index === row.trigger) ?? null : null;
  const offers = otherModelsFor({ runs: [...list(s?.runsDay?.runs), ...list(s?.runs)], trigger, auth: s?.subscriptionAuth, hosts: s?.queue?.fleetDegraded ? null : s?.hostBudgets });
  if (offers.length === 0) return null;
  const one = offers.length === 1;
  const pick = one ? null : ui.field({ label: "The model", id: "wkc-other-model", control: ui.select({ id: "wkc-other-model", name: "model", options: offers.map((ref) => ({ value: ref, label: ref })), value: offers[0] }) });
  const form = ui.actForm({ action: OTHER_MODEL_ACTION, hidden: [["jobId", row.jobId], ...(one ? [["model", offers[0]]] : [])], fields: pick, label: one ? `Start it on ${offers[0].slice(offers[0].indexOf("/") + 1)}` : "Start it on this model", kind: ["sm"], icon: "play" });
  return one ? { button: form, under: null } : { button: null, under: html`<div class="wkc-pick">${form}</div>` };
}

const forSignIn = ({ row, ex }) => row.why === "login-signed-out" || ex.needsPerson === "subscription-sign-in";
/** Whether a task's wait is one this panel tells: then the steps under it say it in a line, without its reasons and its button again. */
export function waitsForLogin(wait) {
  const { row, ex } = wait ?? {};
  return row !== null && row !== undefined && ex !== null && ex !== undefined && row.known === true && typeof row.goneHost !== "string" && (forSignIn(wait) || PLAN_WHYS.includes(row.why));
}

/**
 * The panel for a waiting task, or null where it waits for something else. `wait` is `waitLine`'s `{ row, ex }`, `drop` the task's own
 * Take it out of line, or null.
 */
export function taskLoginWait(view, wait, drop = null) {
  if (!waitsForLogin(wait)) return null;
  const { row, ex } = wait;
  const login = ex.login === undefined ? null : partsHtml(ex.login.slice(1));
  const signIn = forSignIn(wait);
  const now = view.now, another = otherModel(view, row), also = alsoWait(view, row);
  const other = another === null ? null : html`<p class="wf-say">Another model is for this task alone, and a key pays for it. Its preview says the most it may cost.</p>${another.under}`;
  const plans = (label, kind) => ui.btn({ label, icon: "plug", href: hrefOf("connections-subscriptions"), kind });
  if (signIn) {
    // Somebody signed in since the worker wrote it down: it goes on at its next look.
    const again = row.why === "login-signed-out" && ex.needsPerson === undefined;
    const until = Number.isSafeInteger(row.giveUpAt) && row.giveUpAt > now ? html`, and waits for that until ${clockHtml(row.giveUpAt, now)}` : null;
    return wfCard({
      title: again ? "It goes on" : html`${ui.mark("fix")} It waits for a sign-in`,
      body: html`<p class="pg-say">${login ?? "The login it runs on"} ${again ? "is signed in again" : "is signed out"}</p>
<p class="wf-say">${again ? "It goes on by itself, within minutes." : html`It goes on by itself once somebody signed in${until}. Waiting costs nothing.${also}`}</p>
${again ? null : html`${acts([operatorOf(view) ? plans("Sign in again", ["sm", "primary"]) : null, another?.button, drop])}${other}`}`,
    });
  }
  const frees = [row.resetAt, ex.freeAt].find((at) => Number.isSafeInteger(at) && at > now) ?? null;
  const stuck = ex.needsPerson !== undefined;
  const lead = stuck ? "It needs a person to go on" : frees === null ? "It goes on by itself once there is room" : html`It goes on by itself from ${clockHtml(frees, now)}`;
  const full = html`${login ?? "Its plan"} ${row.why === "subscription-reserve" ? "keeps what is left for other work" : "is full"} until then.`;
  return wfCard({
    title: html`${stuck ? html`${ui.mark("fix")} ` : null}It waits for its plan`,
    body: html`<p class="pg-say">${lead}</p>
<p class="wf-say">${stuck ? null : html`${frees === null ? null : `In about ${ageWords(frees - now)}. `}${full} `}${ex.credit === undefined ? null : html`${creditSaidHtml(ex.credit, now)} `}Waiting costs nothing, and its place in line stays.${also}</p>
${acts([another?.button, plans("Open Subscriptions", ["sm", "ghost"]), drop])}${other}`,
  });
}
