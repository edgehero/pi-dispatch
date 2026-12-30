/**
 * Whether anything ran here yet, which Home, Set up and the setup talk ask (issue #1365; since issue #1762 Home's line for it is
 * `panels/setup-talk.mjs`'s), and the Assistant's sentence, which Set up has under The rest of it.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { BEAT_FRESH_MS, canAct } from "./common.mjs";
import { note, operatorOf } from "./fleet-parts.mjs";
import { fleetChatForm } from "./chat.mjs";
import { heldModelsView } from "../../held-models.mjs";
import { FIRST_RUN_COMMANDS, failsOnStepsAlone, firstRunState } from "../../doctor-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { needsCountOf, needsOf } from "./overview.mjs";
import { FIRST_RUN_SUB } from "../first-run-words.mjs";

/** The words, for the docs and the tests. */
export const FIRST_RUN_WORDS = Object.freeze({
  sub: FIRST_RUN_SUB,
  askNeeds: "The Assistant needs a model first.",
});

export const firstRunOf = (view) => firstRunState(view?.data?.snapshot ?? null, { session: { role: view?.role ?? null }, deployment: view?.data?.deployment ?? null, freshMs: BEAT_FRESH_MS });
/** Whether it keeps an automation always on, other than the Assistant: such a deployment has chosen what pi does, with no trigger and no run to show for it. */
const keepsOneOn = (view) => (Array.isArray(view?.data?.snapshot?.residents?.rows) ? view.data.snapshot.residents.rows : []).some((r) => r && r.fleetChat !== true);
/** Whether Home is the first run's: never where its snapshot was not read. */
export const isFirstRun = (view) => Boolean(view?.data?.snapshot) && !keepsOneOn(view) && firstRunOf(view).applies;
/** A panel of Home as it is once the first task ran: nothing while the first run stands, unless `still` says it has something now. */
export const afterFirstRun = (render, still = null) => (view) => (isFirstRun(view) && !(typeof still === "function" && still(view)) ? html`` : render(view));
/** Work is under way before the first one ended, or may be, where the running jobs were not read: the lanes say which. */
export const workUnderWay = (view) => {
  const s = view?.data?.snapshot;
  return Boolean(s?.activeUnreachable) || (Array.isArray(s?.active) && s.active.length > 0) || (Array.isArray(s?.waiting?.rows) && s.waiting.rows.length > 0) || (Array.isArray(s?.parked) && s.parked.length > 0);
};
/**
 * Whether Needs you has something, or could not be read whole, while the first run stands: a failed job, a fault, a full disk or a roadmap to decide
 * is a person's however few runs are on record. A machine that fails only on what a step says is that step's.
 */
export const needsWaiting = (view) => {
  const need = needsOf(view?.data?.snapshot ?? null, { now: view?.now ?? null });
  const got = needsCountOf(need);
  if (got === null || got.atLeast) return true;
  const triggers = view.data.snapshot.triggers?.triggers;
  return got.count > need.failingHosts.filter((row) => failsOnStepsAlone(row, { triggers })).length;
};
/**
 * The Assistant, asked in a sentence where it is on; the form that switches it on where it is not; and what it needs first where no model is
 * set up. Set up has the same one. Null where the page did not read how it stands, and for whoever may change nothing.
 */
export function askBody(view, { id }) {
  if (!operatorOf(view) || !canAct(view)) return null;
  const chat = view.data?.fleetChat?.state?.state ?? null;
  if (chat === null || chat === "unknown") return null;
  // pi's own guided setup asks the same on the machine.
  const inPi = ui.fallback([[...FIRST_RUN_COMMANDS.pi]]);
  if (chat !== "none") return html`<div class="sayit"><input type="text" id="${id}" maxlength="2000" autocomplete="off" aria-label="What you work on" placeholder="we fix bugs in a react app, mostly small ones"><button class="btn" type="button" data-chat-say="Help me set this up. " data-chat-say-field="${id}">${ui.icon("comment", { size: "sm" })}Ask</button></div>${note("Never a key or a password: a message that looks like one is held back and not sent.")}${inPi}`;
  const models = heldModelsView({ inventory: view.data?.setup?.providerKeys ?? null }).roles.cheap ?? [];
  if (models.length === 0) return html`${note(FIRST_RUN_WORDS.askNeeds)}<div class="tk__acts">${ui.btn({ href: `${hrefOf("setup")}#p-wsuc-model`, label: "Add a model", icon: "key", kind: ["sm"] })}</div>${inPi}`;
  return html`${fleetChatForm(models)}${inPi}`;
}
