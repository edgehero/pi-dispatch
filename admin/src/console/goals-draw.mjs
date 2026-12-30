/**
 * What the goals' two pages draw (issue #1674, the WorkGoals and WorkGoalPage cards): a goal's mark, its life as a bar, its days of slack, and a line of what happened to it.
 * Pure, over what the console read of the goals (`goalsShown`, `goalDetail` and the lines of their stories, goals-service.mjs): nothing here works out a state, a day or a slack.
 *
 * WHO SEES WHAT (REQ-CONSOLE-SECURITY). A goal's name, a part's, a request's line and who did something are a person's words: the read leaves them out for everybody but an
 * operator, and a goal without its name is "a goal" here.
 */
import { goalSlackWords, dayWords } from "./goal-part.mjs";
import { hrefOf } from "./addresses.mjs";
import { html } from "./html.mjs";
import * as ui from "./kit.mjs";
import { count, plural } from "./panels/common.mjs";
import { shortRefOf } from "./roadmap-status.mjs";
import { PROVEN_DAYS, isOver } from "@edgehero/pi-dispatch/goal-steps";
import { clockHtml, dayText } from "./when.mjs";

export const DAY_MS = 86_400_000;
/** The most lines a story holds on a page; the rest are behind a link (design/system/README.md, "A calm page"). */
export const STORY_SHOWN = 4;
/** Each state's class, icon, tone and word. `person` for a reader who can do nothing about it. */
const LOOKS = Object.freeze({
  waits: Object.freeze(["you", "comment", "parked", "Waits for you"]), late: Object.freeze(["late", "clock", "failed", "Late"]), work: Object.freeze(["work", "running", "running", "Being worked on"]),
  none: Object.freeze(["no", "clock", "idle", "Not started"]), completed: Object.freeze(["done", "done", "ok", "Completed, not proven yet"]), proven: Object.freeze(["reached", "proven", "ok", "Proven"]), ended: Object.freeze(["no", "cancel", "idle", "Ended"]),
});
/** The state a page draws a goal in: an ended one is ended, whatever its parts say. */
export const stateOf = (g) => (g.ended !== undefined ? "ended" : g.state);
export const stateWord = (state, operator = true) => (state === "waits" && !operator ? "Waits for a person" : LOOKS[state][3]);
export function goalMark(state, operator = true) {
  const [cls, icon, tone] = LOOKS[state];
  const word = stateWord(state, operator);
  return html`<i class="gl-m gl-m--${cls} tone-${tone}" role="img" aria-label="${word}" title="${word}">${ui.icon(icon, { size: "sm" })}</i>`;
}
export const nameOf = (g) => (g === null || g === undefined ? "a goal that is gone" : g.name ?? "a goal");
const first = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** Whether a goal needs nothing more of anybody, or was ended. */
/** What goal `g` waits for a person for, the first to answer first: one its next task waits for, then the oldest. */
export const holdsInOrder = (g) => [...g.holds].sort((a, b) => b.next - a.next || a.at - b.at);
export const isDone = (g) => g.ended !== undefined || isOver(g.state);
/** How a goal that was completed on `at` stood to its day: "3 days early". Null where it had none. */
export function earlyWords(g) {
  if (g.day === null || g.steps === null) return null;
  const days = numberOf(g.day) - dayOf(g.steps.completed.at);
  return days === 0 ? "on its day" : `${plural(Math.abs(days), "day")} ${days > 0 ? "early" : "late"}`;
}
/** How far a completed goal is with its proof: "2 of 7 days", or that only a test is missing. Null for one that nothing tests, and one that is proven. */
export const proofWords = (g) => (g.proof === null ? null : g.proof.tested === null && g.proof.days >= g.proof.of ? "waits for a test" : `${g.proof.days} of ${g.proof.of} days`);

/** A goal's day and slack in one line: "By 8 Jan, 2 days of slack", "Completed on 7 Dec, 3 days early", "Proven since 14 Dec", "No day". */
export function dayLine(g, today, { by = "By" } = {}) {
  if (g.ended !== undefined) return "Ended";
  if (g.state === "proven") return `${by === "By" ? "Proven" : "proven"} since ${dayText(g.steps.proven.at, today * DAY_MS)}`;
  if (g.state === "completed") return by === "By" ? [`Completed on ${dayText(g.steps.completed.at, today * DAY_MS)}`, earlyWords(g)].filter((w) => w !== null).join(", ") : ["completed", proofWords(g) ?? `since ${dayText(g.steps.completed.at, today * DAY_MS)}`].join(", ");
  if (g.days !== undefined) return `${g.days.map((d) => dayWords(d, today)).join(" or ")}, ${goalSlackWords(g.slack)}`;
  if (g.day === null) return "No day";
  return `${by} ${dayWords(g.day, today)}, ${goalSlackWords(g.slack)}`;
}
export const isLate = (g) => !isDone(g) && ((g.slack.days !== null && g.slack.days < 0) || g.slack.word === "later");

const STATE_FIRST = ["late", "waits", "work", "none", "completed", "proven", "ended"];
/** How many of a goal's subgoals are proven: "1 of 3 proven", and how many are completed where that is another number. */
export function countedWords(subs) {
  const [proven, completed] = [subs.filter((x) => stateOf(x) === "proven").length, subs.filter((x) => isOver(stateOf(x))).length];
  return proven === completed ? `${count(proven)} of ${count(subs.length)} proven` : `${count(completed)} of ${count(subs.length)} completed, ${count(proven)} proven`;
}
/** What a goal is called on a list: its name, or to who may not read that, its day ("A goal by 15 Jan"), so that two of them never read alike (issue #1734). */
export const goalCalled = (g, operator, today) => (operator && g.name !== null ? g.name : isDone(g) || (g.day === null && g.days === undefined) ? "A goal" : `A goal by ${(g.days ?? [g.day]).map((d) => dayWords(d, today)).join(" or ")}`);

/**
 * A goal as a line of a list that opens it: its name and day, the marks of its subgoals with those that need a look first (its own mark where it has
 * none), and under them the projects that work toward it, its days of slack and how many of its subgoals are proven. `by` the goals by id, `tag`
 * draws a project.
 */
export function goalRow(g, { by, operator, today, tag }) {
  const subs = g.subgoals.map((id) => by.get(id)).filter((x) => x !== undefined).sort((a, b) => STATE_FIRST.indexOf(stateOf(a)) - STATE_FIRST.indexOf(stateOf(b)));
  const open = !isDone(g) && (g.day !== null || g.days !== undefined);
  const day = !open ? dayLine(g, today) : `By ${g.days === undefined ? dayWords(g.day, today) : g.days.map((d) => dayWords(d, today)).join(" or ")}`;
  const marks = subs.length === 0 ? goalMark(stateOf(g), operator) : subs.map((x) => goalMark(stateOf(x), operator));
  const counted = subs.length === 0 ? null : html`<span>${countedWords(subs)}</span>`;
  return html`<li><a class="gl-row" href="${hrefOf("goal", { id: g.id })}"><span class="gl-row__n"><b>${goalCalled(g, operator, today)}</b>${open && !(operator && g.name !== null) ? null : html`<small>${day}</small>`}</span><span class="gl-ms">${marks}</span><span class="gl-row__s"><span class="gl-ps">${g.projects.map((id) => tag(id))}</span>${open ? html`<span>${goalSlackWords(g.slack)}</span>` : null}${counted}</span></a></li>`;
}

// ---- over time ----------------------------------------------------------------------------------------------------------------

const BACK_MAX = 120, AHEAD_MAX = 180, SPAN_MIN = 28;
const dayOf = (ms) => Math.floor(ms / DAY_MS);
const numberOf = (date) => dayOf(Date.parse(`${date}T00:00:00Z`));
/** The days the chart runs over: from the first thing known of the goals to the last of their days, at most four months back and six ahead. `at(day)` where a day stands, in per cent. */
export function axisOf(goals, today) {
  const began = goals.flatMap((g) => g.spans.slice(0, 1).map(([, at]) => dayOf(at)));
  const ends = goals.flatMap((g) => (g.ended !== undefined ? [] : g.state === "completed" && g.proof !== null ? [dayOf(g.proof.due)] : isDone(g) || g.day === null ? [] : [numberOf(g.day)]));
  const from = Math.max(today - BACK_MAX, Math.min(today - SPAN_MIN, ...began));
  const to = Math.min(today + AHEAD_MAX, Math.max(today + SPAN_MIN, ...ends.map((d) => d + 4)));
  const at = (day) => (Math.min(to, Math.max(from, day)) - from) / (to - from) * 100;
  const months = [];
  const start = new Date(from * DAY_MS);
  for (let m = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)); dayOf(m.getTime()) < to; m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1))) months.push(dayOf(m.getTime()));
  return { from, to, today, at, months };
}
const n = (v) => ui.svgNum(v, 0, 100, 2);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthOf = (day) => MONTHS[new Date(day * DAY_MS).getUTCMonth()];
/** The months over the rows. */
export function axisRow(axis) {
  const { months, at, from } = axis;
  // The first month's name needs room before the next one's.
  const lead = months.length === 0 || at(months[0]) > 7 ? html`<text x="0.2%" y="13">${monthOf(from)}</text>` : null;
  return html`<li class="gt-h" aria-hidden="true"><span></span><svg class="gt-x" height="20" aria-hidden="true">${lead}${months.filter((m) => at(m) < 96).map((m) => html`<text x="${n(at(m) + 0.6)}%" y="13">${monthOf(m)}</text>`)}</svg><span></span></li>`;
}

/** What a mark on a bar is of: its shape, and what it says. */
const MARK_PATHS = Object.freeze({ done: "M-3.4 .2l2.3 2.4 4.4-4.8", reached: "M-4.6 .3l2 2.1 3.7-4.2M-.4 2l.4.4 4.6-5.2", back: "M-2.6-2.6l5.2 5.2M2.6-2.6l-5.2 5.2", moved: "M-2.8 0h5M.4-2.4l2.4 2.4-2.4 2.4", you: "M0-3.4v3.6M0 3v.2", made: "M0-3v6M-3 0h6" });
const MARK_WORDS = Object.freeze({ done: "completed", reached: "proven", back: "it went back, or got late", moved: "its day moved", you: "it waited for you", made: "it was made" });
const MARK_ICONS = Object.freeze({ done: ["done", "ok"], reached: ["proven", "ok"], test: ["running", "running"], back: ["failed", "failed"], moved: ["clock", "idle"], you: ["comment", "parked"], made: ["plus", "idle"] });
/** The mark of a line of a story: which of the shapes. A passed test has one in the list alone. */
const KIND_MARK = Object.freeze({ made: "made", ended: "back", again: "made", completed: "done", tested: "test", proven: "reached", back: "back", late: "back", intime: "done", day: "moved", waits: "you", waited: "done", slack: "moved", done: "done", helps: "made", unhelps: "moved", words: "moved" });
export const markOf = (e) => (e.k === "part" ? (e.to === "broke" ? "back" : "reached") : KIND_MARK[e.k]);
/** What a line's mark says where it is not what the shape says on a bar. */
const LINE_WORDS = Object.freeze({ tested: "a test passed", intime: "on time again", waited: "answered", done: "a task is done", again: "it goes on", helps: "it helps a goal" });
/** What of a story stands on the bar: the things a person looks for, and no line for each small change. */
const ON_BAR = new Set(["made", "completed", "proven", "back", "late", "day", "waits"]);
const wordOfMark = (mark, operator) => (mark === "you" && !operator ? "it waited for a person" : MARK_WORDS[mark]);
const markAt = (mark, x, title) => html`<svg x="${x}" y="16" overflow="visible"><g class="gt-e gt-e--${mark}"><title>${title}</title><circle r="7.5"/><path d="${MARK_PATHS[mark]}"/></g></svg>`;

/** What a goal was from day to day until now, then dashed to its own day, or to the day it is proven. `events` its lines, the newest first. */
export function lifeSvg(g, axis, events, operator) {
  const { at, today, from } = axis;
  const spans = g.spans.map(([state, ms]) => [state, dayOf(ms)]);
  const bars = spans.map(([state, day], i) => [state, day, spans[i + 1]?.[1] ?? today]).filter(([, , end], i) => end >= from || i === spans.length - 1);
  const [now, open] = [at(today), !isDone(g) && g.day !== null];
  const proves = stateOf(g) === "completed" && g.proof !== null ? dayOf(g.proof.due) : null;
  const end = open ? at(numberOf(g.day)) : 0;
  const seen = new Set();
  const marks = events.filter((e) => ON_BAR.has(e.k) && dayOf(e.at) >= from).filter((e) => { const key = `${markOf(e)} ${dayOf(e.at)}`; return seen.has(key) ? false : seen.add(key); }).reverse();
  const says = [...bars.map(([state, day]) => `${stateWord(state, operator).toLowerCase()} from ${dayText(day * DAY_MS, today * DAY_MS)}`), ...(proves !== null ? [proves > today ? `proven from ${dayText(proves * DAY_MS, today * DAY_MS)}` : proofWords(g)] : g.day === null || isDone(g) ? [] : [`its day is ${dayWords(g.day, today)}`])].join(", ") || "nothing is known of it before today";
  return html`<svg class="gt-x" height="32" role="img" aria-label="${first(nameOf(g))}: ${says}">${axis.months.map((m) => html`<line class="gt-m" x1="${n(at(m))}%" x2="${n(at(m))}%" y1="0" y2="32"/>`)}${bars.map(([state, a, b]) => html`<rect class="gt-b gt-b--${LOOKS[state][0]}" x="${n(Math.min(at(a), 98.6))}%" y="11" width="${n(Math.max(at(b) - at(a), 1.4))}%" height="10" rx="5"/>`)}${proves === null || at(proves) <= now ? null : html`<rect class="gt-d gt-d--ok" x="${n(now)}%" y="11.5" width="${n(at(proves) - now)}%" height="9" rx="4.5"/>`}${!open ? null : html`${end > now ? html`<rect class="gt-d" x="${n(now)}%" y="11.5" width="${n(end - now)}%" height="9" rx="4.5"/>` : null}<rect class="gt-f${isLate(g) ? " gt-f--late" : ""}" x="${n(Math.min(end, 99.6))}%" y="6" width="3" height="20" rx="1.5"/>`}<line class="gt-n" x1="${n(now)}%" x2="${n(now)}%" y1="0" y2="32"/>${marks.map((e) => markAt(markOf(e), `${n(at(dayOf(e.at)))}%`, `${dayText(e.at, today * DAY_MS)}: ${wordOfMark(markOf(e), operator)}`))}</svg>`;
}
/** What the marks mean. */
export const marksKey = (operator) => html`<p class="gt-key">${Object.keys(MARK_WORDS).map((mark) => html`<span><svg width="16" height="16" aria-hidden="true"><svg x="8" y="8" overflow="visible"><g class="gt-e gt-e--${mark}"><circle r="7.5"/><path d="${MARK_PATHS[mark]}"/></g></svg></svg>${wordOfMark(mark, operator)}</span>`)}<span><i class="gt-kd"></i>its day</span><span><i class="gt-kn"></i>today</span></p>`;

/** The right end of a row: its day over its slack. */
export function dayCell(g, today) {
  const [day, slack] = g.ended !== undefined ? ["Ended", dayText(g.ended.at, today * DAY_MS)] : g.state === "proven" ? ["Proven", `since ${dayText(g.steps.proven.at, today * DAY_MS)}`]
    : g.state === "completed" ? ["Completed", proofWords(g) ?? `since ${dayText(g.steps.completed.at, today * DAY_MS)}`]
    : g.days !== undefined ? [g.days.map((d) => dayWords(d, today)).join(" or "), goalSlackWords(g.slack)] : g.day === null ? ["No day", ""] : [dayWords(g.day, today), goalSlackWords(g.slack)];
  return html`<span class="gt-s${isLate(g) ? " tone-attention" : ""}"><b>${day}</b>${slack}</span>`;
}

// ---- the two steps ------------------------------------------------------------------------------------------------------------

/** The days a completed goal has to hold, those that went by filled. */
export const proofBars = (days) => html`<span class="pf" role="img" aria-label="${days} of ${PROVEN_DAYS} days without a fault">${Array.from({ length: PROVEN_DAYS }, (_, i) => (i < days ? html`<i class="on"></i>` : html`<i></i>`))}</span>`;
/** Whether a goal can be proven at all: something of it is tested. */
const provable = (g) => (g.steps === null ? g.parts.length > 0 || g.subgoals.length > 0 : g.steps.tests || g.steps.proven !== null);
/**
 * The two steps a goal ends in, `[{ step, on, day, small }]`: the day each was, or by when and from when it is to be. `day` null where no day can be said, `small` what else the
 * step has to say. `again` for a goal that was completed and went back.
 */
export function goalSteps(g, today, { again = false } = {}) {
  const day = (ms) => dayText(ms, today * DAY_MS);
  const to = (date) => dayWords(date, today);
  const { steps, proof } = g;
  const own = g.days ?? (g.day === null ? [] : [g.day]);
  const completed = steps !== null ? { on: true, day: day(steps.completed.at) } : { on: false, day: own.length === 0 ? null : `${again ? "again by" : "by"} ${own.map(to).join(" or ")}` };
  const proven = steps?.proven ? { on: true, day: day(steps.proven.at) } : { on: false, day: proof !== null ? `from ${day(proof.due)}` : steps === null && own.length === 1 && provable(g) ? `from ${day((numberOf(own[0]) + PROVEN_DAYS) * DAY_MS)}` : null };
  return [{ step: "completed", ...completed }, { step: "proven", ...proven, provable: provable(g), proof }];
}
const stepMark = (step) => html`<i class="ge-m${step === "proven" ? " ge-m--2" : ""}" aria-hidden="true">${ui.icon(step === "proven" ? "proven" : "done", { size: "sm" })}</i>`;
const STEP_WORDS = Object.freeze({ completed: "Completed", proven: "Proven" });
/** Both steps with their days, at the end of a goal's row. A step still to come is an outline, and is read as one. */
export function goalEnds(g, today) {
  return html`<ul class="ge">${goalSteps(g, today).map((s) => html`<li class="ge-1${s.on ? " ge-1--on" : ""}">${stepMark(s.step)}<span><b>${STEP_WORDS[s.step]}</b> ${s.day ?? (s.step === "proven" ? (s.provable ? "7 days later" : "needs a part") : "no day yet")}${s.proof ? html`<small>${proofBars(s.proof.days)}${proofWords(g)}</small>` : null}</span></li>`)}</ul>`;
}
/** What goal `g` still needs, in a few words: `subs` its subgoals that were not ended, `needs` the tasks of its path. */
export function goalLeft(g, subs, needs = g.path.map((t) => t.ref)) {
  const open = subs.filter((x) => !isDone(x)).length;
  const tasks = new Set([...needs, ...g.later]).size;
  const broke = g.parts.some((p) => p.state === "broke");
  return subs.length > 0 ? `${plural(open, "subgoal")} to go` : tasks > 0 ? `${plural(tasks, "task")} to go` : broke ? "a part of it broke" : g.asks ? "all of its tasks are done" : g.parts.length > 0 && g.done > 0 ? `${g.parts.length === 1 ? "its part does" : "its parts do"} not work yet` : g.done > 0 ? (g.done === 1 ? "its one task is done" : "all of its tasks are done") : "no tasks yet";
}
/** A goal from its start to its proof, three steps with their days: the strip on top of its page. `left` what the middle step says of what is still to do. */
export function goalTrack(g, today, { left = null, again = false } = {}) {
  const began = g.spans.find(([state]) => state !== "none")?.[1] ?? (g.steps === null ? null : g.steps.completed.at);
  // A task that was done before the goal was made, or before a worker wrote down its days, is a start without a day.
  const started = began !== null || g.done > 0;
  const [completed, proven] = goalSteps(g, today, { again });
  const step = (on, now, mark, word, day, small) => html`<li class="gk-s${on ? " gk-s--on" : ""}${now ? " gk-s--now" : ""}"${now ? html` aria-current="step"` : null}>${mark}<span><b>${word}</b> ${day}${small === null ? null : html`<small>${small}</small>`}</span></li>`;
  const flag = html`<i class="ge-m" aria-hidden="true">${ui.icon("flag", { size: "sm" })}</i>`;
  const end = proven.proof ? html`${proofBars(proven.proof.days)}${proofWords(g)}` : proven.provable ? `${PROVEN_DAYS} days without a fault` : "nothing tests it";
  return html`<div class="wf-card gk"><h2 class="sr">From its start to its proof</h2><ol>${step(started, false, flag, started ? "Started" : "Not started", began === null ? "" : dayText(began, today * DAY_MS), null)}${step(completed.on, !completed.on && started, stepMark("completed"), "Completed", completed.day ?? "no day yet", completed.on ? (g.steps.completed.said ? "a person said so" : earlyWords(g)) : left)}${step(proven.on, completed.on && !proven.on && proven.provable, stepMark("proven"), "Proven", proven.day ?? (proven.provable ? "7 days later" : "not by itself"), end)}</ol></div>`;
}

// ---- what happened ------------------------------------------------------------------------------------------------------------

const markWords = (mark) => (typeof mark === "number" ? goalSlackWords({ word: "slack", days: mark }) : goalSlackWords({ word: mark, days: null }));
/** A slack before and after: "10 to 7 days", or each in words where one is no number of days to spare. */
export function slackPair(pair) {
  if (!Array.isArray(pair)) return null;
  const [was, now] = pair;
  if (now === null || was === now) return null;
  if (was === null) return markWords(now);
  return [was, now].every((v) => typeof v === "number" && v >= 0) ? `${was} to ${plural(now, "day")}` : `${markWords(was)}, then ${markWords(now)}`;
}
/** What it did to a goal it helps: how many of its subgoals are proven or completed now, or its slack. */
const aboveWords = (row, by) => `${first(nameOf(by.get(row.goal)))}: ${row.proven !== undefined ? `${row.proven[0]} of ${row.proven[1]} proven` : row.count !== undefined ? `${row.count[0]} of ${row.count[1]} completed` : slackPair(row.slack)}`;
const waitedWords = (ms) => (ms < 3_600_000 ? "in under an hour" : ms < DAY_MS ? `after ${plural(Math.floor(ms / 3_600_000), "hour")}` : `after ${plural(Math.floor(ms / DAY_MS), "day")}`);
const pullsWords = (pulls, short) => (pulls?.length > 0 ? `after ${pulls.map((ref) => short(ref)).join(", ")}` : null);
/** A reference as short as the repositories of every project together let it be read without doubt: a goal's tasks can be of several projects. */
export function shortOf(snapshot) {
  const projects = snapshot?.projects?.projects;
  const members = (Array.isArray(projects) ? projects : []).flatMap((p) => (Array.isArray(p?.members) ? p.members : []));
  return (ref) => shortRefOf(ref, members);
}

/**
 * One line of a story in words, `{ title, text, effect }`. `own` where it stands on its goal's own page, which has the goal's name already. `by` the goals by id, `parts` the
 * parts' names by `project/part`, `titles` the tasks' titles by reference, `short` a
 * reference as the page draws it (`shortOf`).
 */
export function eventWords(e, { own = false, by, parts = new Map(), titles = {}, short = (ref) => ref, today, operator }) {
  const who = e.by ?? (e.role === "plan" ? "A plan" : e.role === "person" ? "Somebody" : "pi");
  const name = own ? "it" : nameOf(by.get(e.goal));
  const It = first(name);
  const task = e.ref === undefined ? null : titles[e.ref] ?? short(e.ref);
  const part = typeof e.on === "string" && e.on.includes("/") ? parts.get(e.on) ?? `a part of ${e.on.split("/")[0]}` : null;
  const other = part === null && e.on !== undefined ? nameOf(by.get(e.on)) : null;
  const day = (d) => (d === null || d === undefined ? "no day" : dayWords(d, today));
  const said = {
    made: () => [`${who} made ${own ? "this goal" : name}`, null],
    ended: () => [`${who} ended ${own ? "this goal" : name}`, null],
    again: () => [`${who} went on with ${own ? "this goal" : name}`, null],
    completed: () => [`${own ? "This goal" : It} is completed`, e.role === "person" ? `${who} said so` : part !== null ? `${part} works` : other !== null ? `${other} was the last` : task !== null ? `${task} was the last` : pullsWords(e.pulls, short)],
    tested: () => ["A test of main passed", own ? null : `for ${name}`],
    proven: () => [`${own ? "This goal" : It} is proven`, other !== null ? `${other} was the last` : `it held for ${PROVEN_DAYS} days`],
    back: () => (e.to === "completed" ? [`${It} is not proven any more`, other !== null ? `${other} is not` : null]
      : [`${It} is not completed any more`, part !== null ? `${part} broke` : other !== null ? `${other} is not completed` : e.role === "person" ? `${who} took it back` : task]),
    part: () => [`${first(part ?? "a part")} ${e.to === "broke" ? "broke" : "is proven"}`, [own ? null : `for ${name}`, pullsWords(e.pulls, short)].filter((w) => w !== null).join(", ") || null],
    late: () => [`${It} is late`, task],
    intime: () => [`${It} is on time again`, task],
    day: () => [`${who} moved ${own ? "its day" : name}`, `from ${day(e.from)} to ${day(e.to)}`],
    waits: () => [`${It} waits for ${operator ? "you" : "a person"}`, e.line ?? task],
    waited: () => [`${It} has its answer`, e.ms === undefined ? null : waitedWords(e.ms)],
    slack: () => [e.role === "person" ? `${who} changed what it needs` : task === null ? (Array.isArray(e.slack) && e.slack.includes("unknown") ? `What is known of ${own ? "its work" : name} changed` : Array.isArray(e.slack) && e.slack.some((s) => typeof s !== "number") ? "Its work changed" : "Its forecast changed") : `${task} changed its forecast`, null],
    done: () => [`${task ?? "A task"} is done`, null],
    helps: () => [`${who} let ${name} help ${other ?? "a goal"}`, null],
    unhelps: () => [`${It} no longer helps ${other ?? "a goal"}`, null],
    words: () => [`${who} changed what ${own ? "it" : name} says`, null],
  }[e.k]();
  const mine = slackPair(e.slack);
  const above = (e.above ?? []).map((row) => aboveWords(row, by)).filter((w) => !w.endsWith(": null"));
  return { title: said[0], text: said[1], effect: own ? mine ?? above[0] ?? null : above.length > 0 ? `${above[0]}${above.length > 1 ? ` and ${count(above.length - 1)} more` : ""}` : mine };
}

/** The lines of a story, the newest first. `ctx` as `eventWords` takes it. */
export function storyList(events, ctx) {
  const now = ctx.now;
  return html`<ul class="ha">${events.map((e) => {
    const { title, text, effect } = eventWords(e, ctx);
    const mark = markOf(e);
    const [icon, tone] = MARK_ICONS[mark];
    // On a goal's own page a line goes to the task it is about, else nowhere; on Goals to the goal.
    const href = ctx.own ? (e.ref === undefined ? null : hrefOf("task", { item: e.ref })) : ctx.by.has(e.goal) ? hrefOf("goal", { id: e.goal }) : null;
    return html`<li><a${href === null ? null : html` href="${href}"`}>${clockHtml(e.at, now)}<i class="gl-m gl-m--ev tone-${tone}" role="img" aria-label="${LINE_WORDS[e.k] ?? wordOfMark(mark, ctx.operator)}">${ui.icon(icon, { size: "sm" })}</i><span><b>${title}</b>${text === null ? null : html`<small>${text}</small>`}</span>${effect === null ? null : html`<em>${effect}</em>`}</a></li>`;
  })}</ul>`;
}

/** A goal's days of slack, a step for each day it was another: `kept` the store's (`{ day, slack }`). Null where no day has a number. */
export function slackSvg(kept, { today, day }) {
  const days = kept.map((d) => ({ day: numberOf(d.day), slack: d.slack })).sort((x, y) => x.day - y.day);
  const rows = days.filter((d, i) => i === 0 || d.slack !== days[i - 1].slack);
  const numbers = rows.filter((r) => typeof r.slack === "number");
  if (numbers.length === 0) return null;
  const [a, b] = [rows[0].day, Math.max(today + 1, day === null ? 0 : numberOf(day))];
  const most = Math.max(5, ...numbers.map((r) => r.slack)) * 1.08;
  const x = (d) => (Math.min(b, d) - a) / Math.max(1, b - a) * 100;
  const high = (v) => Math.max(3, Math.max(0, v) / most * 78);
  // A number stands on its step where there is room for it before the next one.
  let last = -10;
  const steps = rows.map((r, i) => {
    if (typeof r.slack !== "number") return null;
    const left = x(r.day), width = Math.max(x(rows[i + 1]?.day ?? today + 1) - left - 0.35, 0.8), h = high(r.slack);
    const text = left - last > 6 ? ((last = left), html`<text class="sk-t" x="${n(left + 0.8)}%" y="${ui.svgNum(86 - h, 0, 112)}">${String(r.slack)}</text>`) : null;
    return html`<rect class="sk-b${r.slack < 5 ? " sk-b--low" : ""}" x="${n(Math.min(left, 99))}%" y="${ui.svgNum(92 - h, 0, 112)}" width="${n(width)}%" height="${ui.svgNum(h, 0, 112)}" rx="3"/>${text}`;
  });
  const label = (d, words, anchor = null) => html`<text class="sk-a" x="${n(x(d))}%" y="108"${anchor === null ? null : html` text-anchor="${anchor}"`}>${words}</text>`;
  const says = rows.map((r) => `${typeof r.slack === "number" ? r.slack : markWords(r.slack)} from ${dayText(r.day * DAY_MS, today * DAY_MS)}`).join(", ");
  return html`<svg class="gt-x sk" height="112" role="img" aria-label="Days of slack: ${says}"><line class="gt-m" x1="0" x2="100%" y1="92" y2="92"/>${steps}${x(today) > 14 ? label(a, dayText(a * DAY_MS, today * DAY_MS)) : null}${label(today, "today", x(today) > 90 ? "end" : null)}${day !== null && x(today) < 80 ? label(b, dayWords(day, today), "end") : null}</svg>`;
}
