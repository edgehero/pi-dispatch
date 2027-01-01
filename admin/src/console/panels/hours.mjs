/**
 * When an automation may run (issue #1710): the quiet hours over it, and a week of hours drawn from them (the calm cards' `hr`). A row is a day
 * and its width is 24 hours, so a night that comes back every day is one column: blue is open, grey is quiet. Its runs and the starts to come
 * stand on it, and the line is now. Times are UTC, as on every page.
 *
 * Which window is over a job is the worker's own rule (`pauseWindowApplies`), so a page never says open where a job would wait.
 */
import { windowText } from "../../window-words.mjs";
import { pauseHoldOfEverything, pauseWindowApplies } from "@edgehero/pi-dispatch/pause-windows";
import { namesRepository, onlyRepositoryOf } from "../../skills-view.mjs";
import { quietIntervals } from "../../trigger-list.mjs";
import { html } from "../html.mjs";
import { clockHtml } from "../when.mjs";

const DAY = 86_400_000;
const DAYS = Object.freeze(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
/** The most windows one week is worked out for: each minute of seven days is asked. */
export const WINDOWS_DRAWN = 16;
const list = (v) => (Array.isArray(v) ? v : []);
const clock = (ms) => `${String(new Date(ms).getUTCHours()).padStart(2, "0")}:${String(new Date(ms).getUTCMinutes()).padStart(2, "0")}`;
export const dayStartOf = (ms) => Math.floor(ms / DAY) * DAY;
/** The Monday of the week of `ms`, UTC. */
export const weekStartOf = (ms) => dayStartOf(ms) - ((new Date(ms).getUTCDay() + 6) % 7) * DAY;

/** An agent's read keeps a folder's last name alone, and two folders may share one: such a folder is not known to be the one a window is over. */
const hiddenFolder = (t) => typeof t?.folder === "string" && typeof t.repository !== "string" && !/^(?:\/|[A-Za-z]:[\\/])/.test(t.folder);

/** Whether a quiet time may be over an automation and this read can't say: one whose place was left out, or an agent's folder of the same last name. */
export const quietMaybe = (q, t) => typeof q?.scope !== "string" || (hiddenFolder(t) && q.scope === t.folder);

const forgeOf = (t) => t?.forge ?? t?.runKind ?? "github";
/**
 * The repository all jobs of an automation are in, as its jobs name it, or null. A comment rule of Azure DevOps takes those of every repository (issue #1865), and a rule for work items names it by its last part alone,
 * where a job has its project's name before it. That one is judged by its runs, as a rule that names none.
 */
function fixedRepository(t) {
  const only = onlyRepositoryOf({ type: t?.type, forge: forgeOf(t), repository: t?.repository });
  return only === undefined || (forgeOf(t) === "azure" && !only.includes("/")) ? null : only;
}

/** Whether a quiet time is over a repository a rule of this forge may work on, whatever its runs were. */
function quietElsewhere(w, t) {
  if (w.scope.startsWith("/") || !w.scope.includes("/") || /^[A-Za-z]:[\\/]/.test(w.scope)) return false;
  const kind = /^([a-z]+):/.exec(w.scope)?.[1];
  const only = onlyRepositoryOf({ type: t?.type, forge: forgeOf(t), repository: t?.repository });
  return (kind === undefined || kind === forgeOf(t)) && (only === undefined || namesRepository(forgeOf(t), only, w.scope.slice(kind === undefined ? 0 : kind.length + 1)));
}

/** Where an automation's jobs run, as a quiet window is matched: its folder, its repository, or those its runs worked on (`runs`). Empty where nothing says it. */
export function placesOf(t, runs = []) {
  if (typeof t?.folder === "string" && typeof t.repository !== "string") return hiddenFolder(t) ? [] : [{ kind: "local", folder: t.folder }];
  const repo = fixedRepository(t);
  if (repo !== null) return [{ kind: forgeOf(t), repo }];
  const seen = new Map();
  for (const r of list(runs)) {
    if (typeof r?.target !== "string" || typeof r.kind !== "string" || r.kind === "local") continue;
    const place = { kind: r.kind, repo: r.target.replace(/[#!]\d+$/, "") };
    seen.set(`${place.kind}:${place.repo}`, place);
  }
  return [...seen.values()];
}

/** Whether a quiet time (`{ scope }`) is over an automation, by the worker's own rule: the same folder or repository, never one inside it. One that names no place is judged by its `runs`, as `quietOver` does. */
export function quietHolds(q, t, runs = []) {
  if (typeof q?.scope !== "string") return false;
  const places = placesOf(t, runs);
  return q.scope === "*" || (places.length > 0 && places.every((place) => pauseWindowApplies(q, place)));
}

/**
 * The quiet windows over an automation: `{ known, windows, some, ran }`. `windows` hold every job of it, and `ran` names the repositories it was judged by
 * where only its runs say them; `some` says that a window is over only a part of
 * where it runs, or over a repository it may meet: then a job there may wait where the week draws it open, and the page says so.
 */
export function quietOver(snapshot, t, runs = []) {
  const file = snapshot?.pauseWindows ?? null;
  const all = Array.isArray(file?.windows) ? file.windows : file?.missing === true ? [] : null;
  if (all === null) return { known: false, windows: [], some: false, ran: [] };
  const places = placesOf(t, runs), fixed = typeof t?.folder === "string" || fixedRepository(t) !== null;
  // An agent's read leaves out what a window is over: whether it holds this automation is then not known, and never that none does.
  if (all.some((w) => quietMaybe(w, t))) return { known: false, hidden: true, windows: [], some: false, ran: [] };
  const windows = all.filter((w) => w.scope === "*" || (places.length > 0 && places.every((place) => pauseWindowApplies(w, place))));
  const some = !fixed && all.some((w) => !windows.includes(w) && quietElsewhere(w, t));
  const ran = !fixed && windows.some((w) => w.scope !== "*") ? places.map((place) => place.repo) : [];
  return { known: true, windows, some, ran };
}

/** The quiet times of `windows` from `start` for a week, joined where they touch, the earliest first. */
export function quietSpans(windows, start, formatters = new Map()) {
  const spans = windows.slice(0, WINDOWS_DRAWN).flatMap((w) => quietIntervals(w, { start, end: start + 7 * DAY, formatters }).intervals).sort((a, b) => a.start - b.start);
  const out = [];
  for (const s of spans) if (out.length > 0 && s.start <= out.at(-1).end) out.at(-1).end = Math.max(out.at(-1).end, s.end); else out.push({ ...s });
  return out;
}
/** What its hours say where no window holds every job of it: "none" only where none may be over a repository it works on. */
export const noHours = (quiet) => (quiet.some ? "only those of some repositories" : "none");

/**
 * The end of the quiet time over `at` by the worker's own rule, windows that follow on each other as one; null where `at` is open, and Infinity
 * where they follow on for over a week. Every window is asked, however many.
 */
export function quietUntil(windows, at) {
  const over = windows.map((w) => ({ ...w, scope: "*" }));
  let end = null;
  for (let hop = 0; hop < 1000; hop += 1) {
    const until = pauseHoldOfEverything(over, end ?? at)?.until ?? null;
    if (!Number.isFinite(until) || until <= (end ?? at)) return end;
    end = until;
    if (end - at > 8 * DAY) return Number.POSITIVE_INFINITY;
  }
  return end;
}
/** Until when it is quiet, as a line's first words. */
export const quietUntilHtml = (until, now) => (until === Number.POSITIVE_INFINITY ? "Quiet for more than a week" : html`Quiet until ${clockHtml(until, now)}`);
/** The end of the quiet time over `at`, or null where `at` is open. */
export const quietEnd = (spans, at) => spans.find((s) => s.start <= at && at < s.end)?.end ?? null;

export { windowText };

const SEEN = Object.freeze({ ok: "ran", bad: "failed", you: "waits for a person", no: "ended with nothing", now: "at work", plan: "will start" });
/**
 * A week of hours from the day `start`. `spans` are its quiet times (`quietSpans`), `marks` `{ at, look, to }`: a run (`ok`, `bad`, `you`, `no`, `now`) or a
 * start to come (`plan`), with the time a quiet time moves it to. `known` false draws no hour as open, since the quiet hours were not read.
 */
export function hoursWeek({ start, now, spans = [], marks = [], known = true, some = false }) {
  const x = (ms) => `${((ms / DAY) * 100).toFixed(2)}%`;
  const names = Array.from({ length: 7 }, (_, i) => { const at = new Date(start + i * DAY); return `${DAYS[at.getUTCDay()]} ${at.getUTCDate()}`; });
  const cutTo = (day) => spans.map((s) => [Math.max(s.start, day), Math.min(s.end, day + DAY)]).filter(([a, b]) => b > a);
  const rows = names.map((name, i) => {
    const day = start + i * DAY, isIn = (at) => Number.isFinite(at) && at >= day && at < day + DAY;
    const dot = (at, look, was = false) => (look === "bad"
      ? html`<rect class="hr-m hr-m--bad" x="${x(at - day)}" y="6.5" width="9" height="9" rx="1.5"/>`
      : html`<circle class="hr-m hr-m--${look}${was ? " hr-m--was" : ""}" cx="${x(at - day)}" cy="11" r="4.5"/>`);
    const drawn = marks.flatMap((m) => (Number.isFinite(m.to) && m.to !== m.at ? [isIn(m.at) ? dot(m.at, m.look, true) : null, isIn(m.to) ? dot(m.to, m.look) : null] : [isIn(m.at) ? dot(m.at, m.look) : null]));
    return html`<li${isIn(now) ? html` class="hr-on"` : null}><b>${name}</b><svg height="22" aria-hidden="true">${known ? html`<rect class="hr-o" x="0" y="3" width="100%" height="16" rx="5"/>` : html`<rect class="hr-u" x="0" y="3" width="100%" height="16" rx="5"/>`}${cutTo(day).map(([a, b]) => html`<rect class="hr-q" x="${x(a - day)}" y="3" width="${x(b - a)}" height="16" rx="3"/>`)}${[6, 12, 18].map((h) => html`<line class="hr-g" x1="${x(h * 3_600_000)}" x2="${x(h * 3_600_000)}" y1="0" y2="22"/>`)}${drawn}${isIn(now) ? html`<line class="hr-now" x1="${x(now - day)}" x2="${x(now - day)}" y1="0" y2="22"/>` : null}</svg></li>`;
  });
  const quiet = names.map((name, i) => [name, cutTo(start + i * DAY)]).filter(([, cut]) => cut.length > 0).map(([name, cut]) => `${name} ${cut.map(([a, b]) => `${clock(a)} to ${b % DAY === 0 ? "24:00" : clock(b)}`).join(", ")}`);
  const looks = Object.keys(SEEN).filter((look) => marks.some((m) => m.look === look && ((m.to ?? m.at) >= start && (m.to ?? m.at) < start + 7 * DAY)));
  const counted = looks.map((look) => `${marks.filter((m) => m.look === look).length} ${SEEN[look]}`);
  const label = `${known ? `Quiet: ${quiet.join("; ") || (some ? "only in some repositories" : "never")}` : "The quiet hours were not read"}${counted.length > 0 ? `. ${counted.join(", ")}` : ""}`;
  const key = [known ? ["i hr-i", "may start"] : ["i hr-i hr-i--u", "not known"], ...(spans.length > 0 ? [["i hr-i hr-i--q", "quiet, it waits"]] : []), ...looks.map((look) => [look === "ok" ? "d hr-d" : `d hr-d hr-d--${look}`, SEEN[look]])];
  return html`<div class="hr" role="img" aria-label="${label}"><ul><li class="hr-a" aria-hidden="true"><b></b><span>${["00:00", "06:00", "12:00", "18:00", "24:00"].map((t) => html`<small>${t}</small>`)}</span></li>${rows}</ul></div><p class="hr-k">${key.map(([cls, words]) => html`<span><i class="${cls.slice(2)}"></i>${words}</span>`)}</p>`;
}

/** Where quiet times move a start at `at`: the first moment it may start, itself where that is open. */
export function movedTo(spans, at) {
  let to = at;
  for (let hop = 0; hop < 64; hop += 1) {
    const end = quietEnd(spans, to);
    if (end === null) return to;
    to = end;
  }
  return to;
}
