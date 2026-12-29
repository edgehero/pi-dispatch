/**
 * A week of an automation's hours (issue #1710): its quiet hours and its runs, as its own page and its Edit tab draw it. A file of its own, since
 * Edit is loaded by the pages that the overview leans on.
 */
import { scheduledOccurrences } from "../../trigger-list.mjs";
import { activeMatchesTrigger } from "../../trigger-match.mjs";
import { count } from "./common.mjs";
import { cameTo } from "./history-calm.mjs";
import { WINDOWS_DRAWN, dayStartOf, hoursWeek, movedTo, quietOver, quietSpans, weekStartOf } from "./hours.mjs";
import { pageMarks } from "./overview.mjs";

const DAY = 86_400_000, MARKS_SHOWN = 200;
const list = (v) => (Array.isArray(v) ? v : []);
/** Its runs as the page read them, whether that read answered, and when one started. */
export const runsOf = (view) => list(view?.data?.triggerDetail?.history);
export const historyKnown = (view) => { const d = view?.data?.triggerDetail ?? null; return d !== null && d.historyUnread !== true && Array.isArray(d.history); };
export const startOf = (r) => Date.parse(r?.startedAt ?? r?.endedAt ?? "");

/** Its runs of the week as marks, those at work now, and for a schedule the starts to come, each where a quiet time moves it. */
function weekMarks(view, t, { start, spans }) {
  const marks = pageMarks(view), end = start + 7 * DAY;
  const ran = historyKnown(view) ? runsOf(view).filter((r) => startOf(r) >= start && startOf(r) < end).slice(0, MARKS_SHOWN).map((r) => ({ at: startOf(r), look: cameTo(r, marks) })) : [];
  const active = list(view.data?.snapshot?.active).filter((row) => activeMatchesTrigger(row, t) && Number.isFinite(row.startedAt)).map((row) => ({ at: row.startedAt, look: "now" }));
  if (t.type !== "cron" || t.off === true) return { marks: [...ran, ...active], problem: null };
  const next = scheduledOccurrences({ pattern: t.pattern, zone: view.data?.scheduleZone?.zone ?? null, start: view.now, end, now: view.now, limit: MARKS_SHOWN });
  return { marks: [...ran, ...active, ...next.occurrences.map(({ at }) => ({ at, look: "plan", to: movedTo(spans, at) }))], problem: next.problem && (view.data?.scheduleZone ?? null) === null ? "The timezone its machines keep could not be read, so no start to come is drawn." : next.problem };
}
const weekFrom = (view, t) => (t.type === "cron" ? dayStartOf(view.now) : weekStartOf(view.now));

/** A week of hours with its runs on it, as its own page and its Edit tab draw it, the quiet hours it was drawn from, and what it can't say. */
export function automationWeek(view, t) {
  const s = view.data?.snapshot ?? null, start = weekFrom(view, t);
  const quiet = quietOver(s, t, runsOf(view)), spans = quiet.known ? quietSpans(quiet.windows, start) : [];
  const { marks, problem } = weekMarks(view, t, { start, spans });
  const notes = [
    quiet.known ? null : quiet.hidden ? "What the quiet hours are over is not in this read, so whether it may start now is not known." : "The quiet hours could not be read, so whether it may start now is not known.",
    quiet.ran.length > 0 ? `Its quiet hours are those of ${quiet.ran.length > 2 ? `the ${count(quiet.ran.length)} repositories` : quiet.ran.join(" and ")} it worked on.` : null,
    quiet.some ? "A repository it works on may have quiet hours of its own, which this week does not draw." : null,
    quiet.windows.length > WINDOWS_DRAWN ? `Only the first ${WINDOWS_DRAWN} of its ${count(quiet.windows.length)} quiet hours are drawn, so it may be quiet where the week is open.` : null,
    historyKnown(view) ? null : "Its runs could not be read, so none is drawn.",
    problem,
  ].filter(Boolean);
  return { quiet, html: hoursWeek({ start, now: view.now, spans, marks, known: quiet.known, some: quiet.some }), notes };
}
