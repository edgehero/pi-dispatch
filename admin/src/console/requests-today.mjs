/**
 * What agents' sessions sent for a person today (issue #1736): the line on Home's Today, with the way to what they sent and the Stop, and
 * how much of its day a grant has left on Settings > Access. An operator's alone. The day is UTC's, as the limits' is.
 */
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { hrefOf } from "./addresses.mjs";
import { canAct, plural } from "./panels/common.mjs";

export const REQUESTS_TODAY_WORDS = Object.freeze({
  unread: "What your sessions answered today could not be read.",
  see: "See each in the audit log",
  stop: "Stop",
});

const usdOf = (micros) => `$${formatMicros(micros)}`;
const runsOf = (micros) => (micros > 0 ? `, for runs of ${usdOf(micros)} at most` : "");

/**
 * The rows a page reads: `{ rows: [{ name, stops, answers, micros }] }` of each agent that sent something today, `stops` where its grant
 * still stands, or `{ unread: true }` where a grant stands and the counts could not be read; null where there is nothing to say.
 */
export async function readRequestsToday({ people, limits }) {
  const agents = (people?.people ?? []).filter((p) => p.known && p.role === "agent");
  const stands = (p) => (p.grant ?? null) !== null && p.grant !== false && p.grant.ended !== true;
  if (agents.length === 0) return null;
  const got = limits === null ? null : await limits.today(agents.map((p) => p.name));
  if (got === null) return agents.some(stands) ? { unread: true } : null;
  const rows = agents.map((p) => ({ name: p.name, stops: stands(p), ...got.get(p.name) })).filter((r) => r.answers > 0);
  return rows.length === 0 ? null : { rows };
}

/** Home's lines, one for each agent that sent something today; null where none did. */
export function requestsTodayLines(view) {
  const got = view.role === "operator" ? view.data?.requestsToday ?? null : null;
  if (got === null) return null;
  if (got.unread === true) return html`<p class="wf-sys__l rsum__note">${REQUESTS_TODAY_WORDS.unread}</p>`;
  const of = (label, name) => html`${label}<span class="sr"> ${name}</span>`;
  return ui.lineList(got.rows.map((r) => ({
    mark: ui.icon("bolt", { size: "sm" }),
    title: `${r.name} sent ${plural(r.answers, "answer")} today${runsOf(r.micros)}`,
    small: REQUESTS_TODAY_WORDS.see, href: hrefOf("audit", { who: r.name }),
    button: r.stops && canAct(view) ? ui.actForm({ action: "agent-grant-stop", hidden: [["name", r.name]], label: of(REQUESTS_TODAY_WORDS.stop, r.name), icon: "cancel", kind: ["sm"] }) : null,
  })), { say: true });
}

/** How much of the day a standing grant that sends has used, as the end of its line on Settings > Access; "" where nothing is known of it. */
export function usedTodayWords(view, name, grant) {
  const got = view.data?.requestsToday;
  if (!grant || grant.ended || grant.answersADay === null || got === undefined) return "";
  if (got?.unread === true) return "; how much of today it used could not be read";
  const row = got?.rows?.find((r) => r.name === name) ?? { answers: 0, micros: 0 };
  return `; today ${row.answers} of ${plural(grant.answersADay, "answer")} and ${usdOf(row.micros)} of $${grant.usdADay}`;
}
