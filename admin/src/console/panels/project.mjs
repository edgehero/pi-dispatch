/** A project's spend, its last 24 hours and its newest runs, as its Overview draws them (#751). Its Settings draw from project-settings.mjs. */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { OUTCOME_KEY_WORDS, reasonWords, shortSentence } from "../../words.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { runLink, timeHtml, usdText, moneyHtml, waitingFloor } from "./common.mjs";
import { pageMarks, runMark, slotOf } from "./overview.mjs";

const data = (v) => v?.data?.projectView ?? null;
const ready = (v) => data(v)?.state === "ready";
const card = (title, body, sub = null) => ui.card({ title, body, sub });
const note = (s) => html`<p class="muted proj-note">${s}</p>`;
const money = (v) => usdText(v) === "-" ? "unknown" : moneyHtml(v);
const unknown = (v) => v === null || v === undefined ? "unknown" : v;
/**
 * Why the project's in-line count is a floor, from the marks its view carries (issue #1037, `inLineMarks`: the
 * waiting read's own), in the words every reader of the waiting set shares; null over a read that is whole.
 */
export const inLineFloor = (runs) => (runs?.inLineMarks !== null && typeof runs?.inLineMarks === "object" ? waitingFloor({ rows: [], ...runs.inLineMarks }) : null);
const linkRuns = (id) => `/runs?project=${encodeURIComponent(id)}`;
const issue = (v) => !data(v) || data(v)?.state === "unreadable" ? card("Project unavailable", note(data(v)?.problem ?? "The project could not be read. Reload to try again.")) : null;
const runBadge = (r) => {
  if (typeof r.note === "string") return ui.badge("attention", r.note);
  const word = OUTCOME_KEY_WORDS[r.outcome];
  return ui.badge(r.outcome === "completed" ? "idle" : word?.status ?? "attention", word ? word.word.charAt(0).toUpperCase() + word.word.slice(1) : "Unknown", { icon: r.outcome === "completed" ? ui.STATUS.ok.icon : null });
};

/**
 * The recent runs' empty line where the history was not read whole (`historyIncomplete`, issue #962): none was found in
 * what was read, which is not "no retained run", a whole read's sentence.
 */
export const PROJECT_RUNS_UNREAD = "Not known: the run history could not be read completely, and no run of this project is in what was read.";

/** The spend card where the hosts were not read at all (`spend.heldUnread`): no amount is "known from the hosts that reported it". */
export const PROJECT_HOLDS_UNREAD = "Held money is not known: the hosts could not be read.";

/** The same over a host registry read in part (issue #1062, `spend.heldReadInPart`): some rows did not answer. */
export const PROJECT_HOLDS_PART = "Held money is not known: the host registry was read in part.";

export const projectTitle = (view) => view?.project?.name || view?.id || "Project";
// One word per case (issue #988): under the title of a project whose file was read and is refused, the word its card
// says, where both said "could not be read" beside "does not load".
export const projectDescription = (view) => view?.state === "ready" ? `${view.members.length} member${view.members.length === 1 ? "" : "s"}; id ${view.id}${view.file ? ` in ${view.file}` : ""}.` : /does not load/.test(String(view?.problem ?? "")) ? "Project configuration does not load." : "Project configuration could not be read.";

export function projectSpend(v) {
  if (!ready(v)) return issue(v);
  const s = data(v).spend;
  const splitKnown = Number.isFinite(s.settledMicros) && Number.isFinite(s.heldMicros);
  const totalKnown = Number.isFinite(s.usedMicros);
  const headline = splitKnown ? s.settledMicros : totalKnown ? s.usedMicros : s.settledMicros;
  const pct = totalKnown && s.shareMicros > 0 ? (s.usedMicros / s.shareMicros) * 100 : null;
  return card(`Spend this ${s.window}`, html`<div class="proj-kv"><b>${s.floor ? "at least " : ""}${money(headline)}</b><span>${splitKnown ? html`+ ${money(s.heldMicros)} held` : totalKnown ? "spent and held" : "spent; held amount unknown"}${s.envelope ? html`, of a ${money(s.shareMicros)} share` : "; no envelope, so no share"}</span></div>${pct === null ? null : html`${ui.meter({ value: s.usedMicros, max: s.shareMicros, label: "Spent and held against the project's allocation share" })}<p class="proj-meter-label">${money(s.usedMicros)} / ${money(s.shareMicros)}</p>`}${!splitKnown && totalKnown ? note("The split between spent and held is unknown.") : null}${s.heldIncomplete && !totalKnown ? note(s.heldUnread ? (s.heldReadInPart === true ? PROJECT_HOLDS_PART : PROJECT_HOLDS_UNREAD) : html`Held money is incomplete; ${money(s.heldKnownMicros)} is known from the hosts that reported it.`) : null}${s.problem ? note(s.problem) : null}`);
}

/** The worst run of a project's last 24 hours, its outcome's word and why it ended so in a few words; `worst` null where none ran. */
export function worstRunOf(r) {
  const worst = r.worst;
  const word = OUTCOME_KEY_WORDS[worst?.outcome];
  const reason = reasonWords(worst?.reason);
  // Some catalog entries first explain the setting, then name its failing prerequisite. Keep that cause in a KPI.
  const cause = reason.known ? reason.sentence.match(/, and (.+?), so /)?.[1] : null;
  const brief = cause ? shortSentence(cause) : reason.short;
  return { worst, word, short: reason.known ? brief.charAt(0).toLowerCase() + brief.slice(1) : "no reason is published" };
}

export function projectRuns(v) {
  if (!ready(v)) return null;
  const p = data(v); const r = p.runs24h;
  const counts = Object.entries(r.counts).filter(([, count]) => count > 0).map(([key, count]) => `${count} ${OUTCOME_KEY_WORDS[key]?.word ?? key}`);
  const { worst, word, short } = worstRunOf(r);
  return card("Runs, last 24 hours", html`<div class="proj-kv"><b>${p.historyIncomplete ? "at least " : ""}${r.total}</b><span>${counts.length ? counts.join(", ") : p.historyIncomplete ? "no run in what could be read" : "no retained runs"}; ${unknown(r.inLine)} in line${r.inLineIncomplete ? " (at least)" : ""}</span></div>${inLineFloor(r) === null ? null : html`<p class="note">${inLineFloor(r).text}</p>`}${worst && worst.outcome !== "completed" ? html`<p class="proj-state tone-${ui.STATUS[word?.status ?? "attention"].tone}">${ui.icon(ui.STATUS[word?.status ?? "attention"].icon, { size: "sm" })}<span>${runLink(worst.jobId, { pulse: true })} ${word?.word ?? "ended"}${worst.host ? html` on ${worst.host}` : null}: ${short}${short.endsWith("…") ? "" : "."}</span></p>` : null}${p.historyIncomplete ? note("Run counts are a bounded view; the retained history or a fleet mirror could not be read completely.") : null}${newerSkippedSentence(p.newerSkipped) ? note(`${newerSkippedSentence(p.newerSkipped)}: counts and spend leave them out.`) : null}`);
}

export function projectRecent(v) {
  if (!ready(v)) return null;
  const p = data(v);
  const marks = pageMarks(v);
  const rows = p.recent.map((r) => [
    slotOf(v, runMark(r, marks)),
    { html: runLink(r.jobId, { pulse: true }), id: true },
    { html: r.target ?? "unknown", wide: true, tgt: true },
    runBadge(r),
    { html: timeHtml(r.at), when: true },
    { html: html`${r.costFloor && r.micros !== null ? "at least " : null}${money(r.micros)}`, num: true },
  ]);
  return card("Recent runs", html`${ui.tbl({ label: "Recent runs of this project", stack: true, heads: [ui.MARK_HEAD, { label: "Run", l: "" }, { label: "Target", l: "" }, { label: "Outcome", l: "" }, "Ended", { label: "Cost", num: true }], rows, empty: p.historyIncomplete ? PROJECT_RUNS_UNREAD : "No retained run recorded this project." })}<p class="tbl-foot"><a class="link" href="${linkRuns(p.id)}">${p.historyIncomplete ? "At least" : "All"} ${p.totalRuns} in Runs, filtered to ${p.id}</a></p>${note("The last five runs recorded with this project, within the retained view (30 days or this month, whichever reaches further).")}`);
}
