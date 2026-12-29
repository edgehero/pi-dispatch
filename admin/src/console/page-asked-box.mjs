/** The box a page in the console's sealed frame has its ask said in, where no preview may open: a viewer's and a read-only console's. */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";

/** What a viewer reads when a page's button asks for an action: never sent. */
export const ARTIFACT_ASK_VIEWER = "Only an operator can confirm this. Nothing was sent.";
/** What an operator reads there on a read-only console (PI_CONSOLE_READ_ONLY=1): never sent either. */
export const ARTIFACT_ASK_READ_ONLY = "This console is read-only, so nothing can be confirmed here. Nothing was sent.";

/**
 * The box a page's ask fills where this console draws no preview (issue #1192, the WorkKeptPageCalm card's "As a
 * viewer"): hidden until the browser script fills what the page asked for, as text.
 */
export function askedBox(view) {
  const says = view.role === "operator" && view.readOnly ? ARTIFACT_ASK_READ_ONLY : ARTIFACT_ASK_VIEWER;
  return html`<div class="confirm" data-artifact-ask hidden><p class="confirm__h">${ui.icon("eye")}What the page asks for</p><p class="confirm__note" data-artifact-ask-what></p><p class="confirm__undo">${ui.icon("info", { size: "sm" })}<span>${says}</span></p><div class="confirm__act"><button class="btn btn--ghost" type="button" data-artifact-ask-close>Close</button></div></div>`;
}
