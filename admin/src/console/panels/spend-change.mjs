/**
 * One sentence under what was paid (issue #1724, the WorkSpendCalm card): how much more or less than the 7 days before, and the one automation that made most of it. From `paidChange`; nothing where
 * it could not be said for certain.
 */
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { usdText } from "./common.mjs";

/** Under this it is no difference: a cent. */
const LEAST_MICROS = 10_000;

export function spendChange(view) {
  const change = view.data?.insights?.change;
  if (!Number.isFinite(change?.moreMicros)) return null;
  const { moreMicros: more, beforeMicros, nowMicros, runsBefore, most } = change;
  if (nowMicros === 0 && beforeMicros === 0) return null;
  const say = (words) => html`<p class="rn-p sp-up">${words}</p>`;
  if (runsBefore === 0) return say("Nothing ran in the 7 days before.");
  if (Math.abs(more) < LEAST_MICROS) return say("As much as in the 7 days before.");
  const own = most === null ? null : Math.abs(most.moreMicros);
  const name = most === null ? null : html`<a class="link" href="${hrefOf("trigger", { index: most.index })}">${most.label}</a>`;
  return say(html`<b>${usdText(Math.abs(more))} ${more > 0 ? "more" : "less"}</b> than the 7 days before.${name === null ? null : own > Math.abs(more) ? html` ${name} alone ${more > 0 ? "cost" : "saved"} ${usdText(own)}${more > 0 ? " more" : null}, and others went the other way.` : html` ${name} made ${own === Math.abs(more) ? "all" : usdText(own)} of it.`}`);
}
