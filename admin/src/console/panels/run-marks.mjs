/** The mark a line of runs or decisions starts with on a calm page (issue #1710): done, at work, waiting for a person, or something to fix. */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";

const MARKS = Object.freeze({ done: ["reached", "ok", "done", "Done"], work: ["work", "running", "running", "At work"], none: ["no", "idle", "minus", "Nothing done"] });

/** `kind` is done, work, none, person or fix. `you` is whether the reader is the person it waits for. */
export function runMark(kind, { you = true } = {}) {
  if (kind === "person") return ui.mark("decide", { you });
  if (kind === "fix") return ui.mark("fix");
  const [cls, tone, icon, word] = MARKS[kind];
  return html`<i class="gl-m gl-m--${cls} tone-${tone}" role="img" aria-label="${word}" title="${word}">${ui.icon(icon, { size: "sm" })}</i>`;
}
