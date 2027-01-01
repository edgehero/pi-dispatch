/**
 * One plan, opened (issue #1746, the WorkPlanUse card's two panels): what its provider does not say, what pi-dispatch knows by itself, and the days that
 * matter. ChatGPT has no number, so its page of usage is the way; Google says which part of what was used went to each model, and has a pilot with an end. A Claude plan has
 * nothing more than its bars. Closed until a person opens it, and in no agent's page: what ran on a login and when is a person's.
 */
import { PLAN_PILOTS } from "@edgehero/pi-dispatch/plan-use-view";
import { html } from "../html.mjs";
import { hrefOf } from "../addresses.mjs";
import * as ui from "../kit.mjs";
import { clockHtml, dayText, durText, plural } from "./common.mjs";
import { usedText } from "./plan-use.mjs";
import { endedText } from "../../sign-in-view.mjs";

const row = (icon, title, small = null) => ({ mark: ui.icon(icon, { size: "sm" }), title, small });
const fold = (name, body) => html`<details class="cl-d"><summary>More of this plan<span class="sr">, ${name}</span></summary>${body}</details>`;

function chatgpt(use, now) {
  const { full } = use, lasted = full !== null && full.to !== null && full.from !== null ? full.to - full.from : null;
  return html`${ui.lineList([
    use.runs7d === null ? null : row("runs", `pi-dispatch did ${use.runs7d === 0 ? "nothing" : plural(use.runs7d, "run")} on it in 7 days`, use.runs7d === 0 || use.runsToday === null ? null : `${use.runsToday} of them today`),
    use.workedAt === null ? (use.runs7d === null ? null : row("clock", "No run on it has worked yet", "That a run works is how pi-dispatch knows that there is room")) : row("done", html`Last worked ${clockHtml(use.workedAt, now)}`),
    full === null || full.from === null ? null : row("clock", html`${full.to === null ? "Full since" : "Last full on"} ${full.to === null ? clockHtml(full.from, now) : dayText(full.from, now)}`, `${lasted !== null && lasted > 0 ? `For ${durText(lasted)}. ` : ""}OpenAI refused a run, and that is how pi-dispatch knows`),
    row("info", "What you use in ChatGPT yourself", "It counts for the plan too, and pi-dispatch can't see it"),
  ].filter(Boolean), { say: true })}<h4 class="wf-h4">Keep some of it for yourself</h4><p class="plu-q">In ChatGPT you can set how much of your week pi-dispatch may take, from 10% to 100%. When that is used up, its runs wait as if the plan were full. OpenAI does not say which of the two it was.</p>`;
}

function google(login, use, now, name) {
  const pilot = PLAN_PILOTS[login.provider], said = login.ends?.basis === "said", end = login.ends?.to ?? login.estimatedGrantEndAt ?? null;
  // Issue #1874: each model's part is of what was used, and the parts are 100 together, also where almost nothing was. So it has no bar and no colour of a limit.
  return html`${use.models.length === 0 ? null : html`<h4 class="wf-h4">Which models used it</h4>${ui.lineList(use.models.map((one) => row("bolt", one.id, `${usedText(one.usedPercent)} of what was used`)), { say: true })}`}${ui.lineList([
    row("info", "What you use in Gemini yourself", "It does not count here. Google keeps this apart, for apps such as pi"),
    end === null ? null : row("plug", end <= now ? said ? "Its sign-in has ended" : "Its week is over" : `Sign in again ${said ? endedText({ to: end, named: true }, now) : `on ${dayText(end, now)}`}`, said ? "Google named this end" : "Google asks for it every week, or sooner"),
    pilot === undefined ? null : row("flag", `Until ${dayText(Date.parse(`${pilot.until}T00:00:00Z`), now)}`, "Google calls this a pilot, and has not said that it goes on"),
  ].filter(Boolean), { say: true })}<div class="tk__acts">${ui.btn({ kind: "sm", label: "See what uses it", href: `${hrefOf("models-all")}#p-wm2-pools` })}</div>`;
}

/** The fold under a login's lines, or null for a provider that has nothing more to say. */
export function planMore(login, use, now, name) {
  if (login.provider === "openai" && use.gives === false) return fold(name, chatgpt(use, now));
  if (login.provider === "google-ai-ultra") return fold(name, google(login, use, now, name));
  return null;
}
