/**
 * One goal (`/goals/:id`), the WorkGoalPage card (issue #1674, `REQ-GOALS`): what waits for a person, what it helps, what it still needs, what happened to it with its days of
 * slack, its parts, and under The rest of it everything a person can do with it.
 *
 * PURE, over `data.goals` (`goalsShown`), `data.goalDetail` (`goalDetail`), `data.goalStory`, `data.goalTitles` and, for its parts, `data.goalParts` (each part's weeks, as the Progress tab has them).
 *
 * WHO SEES WHAT. As on Goals: names, sentences, titles, lines and who did it are an operator's; a viewer gets days, states, references and counts. Every change is a person's, with a
 * preview and an Undo (goals-actions.mjs).
 */
import { hrefOf } from "../addresses.mjs";
import { DAY_MS, STORY_SHOWN, dayLine, goalMark, isLate, nameOf, slackSvg, stateOf, storyList } from "../goals-draw.mjs";
import { dayWords, missingWords } from "../goal-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { shortRefOf } from "../roadmap-status.mjs";
import { changesOffered, count, plural } from "./common.mjs";
import { GOALS_WORDS, byId, goalForm, goalQuery, goalsOf, holdHref, holdWords, storyCtx } from "./goals-page.mjs";
import { PART_LOOKS, partLines, weeksHead } from "./progress-parts.mjs";
import { card, line, operatorOf, projectTag } from "./project-list-parts.mjs";
import { usd2 } from "../../panel.mjs";
import { dayText } from "../when.mjs";

export const GOAL_WORDS = Object.freeze({
  gone: "There is no such goal", goneSay: "It was taken out again, or its address is wrong.",
  ask: "It waits for you", askReader: "It waits for a person", helps: "It helps", needs: "What it still needs", needsNone: "Nothing is open for it.", subgoals: "Its subgoals",
  story: "What happened", storyNone: "Nothing yet. A worker looks every 10 minutes and writes down what changed.", storyUnread: "What happened to it could not be read just now.",
  slack: "Days of slack", works: "Its parts", rest: "The rest of it", change: "Change it", close: "Close",
  circle: "It helps a goal that helps it, so its state is not known. Change what it helps.",
});
const W = GOAL_WORDS;
/** What opens under The rest of it. */
export const GOAL_FORMS = Object.freeze(["change", "help", "task", "reached", "end", "unmake"]);

const goalOf = (view) => (goalsOf(view) ?? []).find((g) => g.id === view.query?.id) ?? null;
const here = (view, more = {}, hash = "") => `${hrefOf("goal", goalQuery({ ...view.query, ...more }))}${hash}`;
const formHref = (view, form) => here(view, { form }, "#p-wgp-form");
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;

export const goalPageTitle = (view) => { const g = goalOf(view); return g === null ? "Goal" : g.name ?? "A goal"; };
export function goalPageSub(view) {
  const g = goalOf(view);
  if (g === null) return goalsOf(view) === null ? GOALS_WORDS.unread : W.goneSay;
  const s = view.data.snapshot ?? null;
  const { today } = view.data.goals;
  const from = g.dayOf !== null && g.dayOf !== g.id ? ` It takes the day of ${nameOf(byId(goalsOf(view)).get(g.dayOf))}.` : "";
  return html`${g.projects.map((id) => projectTag(id, s, hrefOf("project-home", { id })))} ${dayLine(g, today)}${from}`;
}
export function goalPageEnd(view) {
  return goalOf(view) !== null && changesOffered(view) && goalOf(view).ended === undefined ? html`<div class="wf-head__end">${ui.btn({ href: formHref(view, "change"), icon: "edit", label: W.change })}</div>` : null;
}

/** What it is for, and what a person has to know before the rest. */
export function goalLead(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const { today } = view.data.goals;
  const goals = byId(goalsOf(view));
  const later = g.own === undefined ? [] : g.helps.map((id) => goals.get(id)).filter((x) => x?.own !== undefined && x.own < g.own);
  const said = [
    g.circle ? W.circle : null,
    g.ended !== undefined ? `${g.ended.by === undefined ? "It was ended" : `${g.ended.by} ended it`} on ${dayText(g.ended.at, view.data.now)}. Its tasks are for no goal, and its subgoals stay with the others they help.` : null,
    later.length > 0 ? `Its day is ${dayWords(g.own, today)}, and ${nameOf(later[0])}, which it helps, is due ${dayWords(later[0].own, today)}.` : null,
    g.fileDay !== undefined ? `projects.json has another day for it, ${dayWords(g.fileDay, today)}. What stands here counts.` : null,
  ].filter((w) => w !== null);
  if (g.why === undefined && said.length === 0) return null;
  return html`${g.why === undefined ? null : html`<p class="calm-lead">${g.why}</p>`}${said.map((w) => html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${w}</span></p>`)}`;
}

export function goalAsk(view) {
  const g = goalOf(view);
  if (g === null || g.holds.length === 0 || stateOf(g) === "ended") return null;
  const ctx = storyCtx(view, true);
  const [first, ...rest] = [...g.holds].sort((a, b) => b.next - a.next || a.at - b.at);
  const behind = (view.data.goalDetail?.needs ?? []).filter((t) => t.after.includes(first.ref)).length;
  const about = holdWords(first, ctx);
  const button = ctx.operator && view.readOnly !== true ? "Answer it" : "Open its task";
  return card({ title: ctx.operator ? W.ask : W.askReader, sub: rest.length === 0 ? null : plural(g.holds.length, "request"), body: html`<div class="ask1" data-ask><p class="ask1__q">${about}</p><p class="ask1__w">${projectTag(first.ref === undefined ? null : (view.data.goalDetail?.needs ?? []).find((t) => t.ref === first.ref)?.project ?? g.projects[0], view.data.snapshot ?? null)} ${ctx.titles[first.ref] ?? shortRefOf(first.ref)}, since ${dayText(first.at, view.data.now)}${behind === 0 ? "" : `, ${plural(behind, "task")} ${behind === 1 ? "waits" : "wait"} behind it`}</p><div class="tk__acts">${ui.btn({ href: holdHref(first), kind: ["answer", "sm"], label: button })}</div></div>${rest.length === 0 ? null : html`<ul class="cl">${rest.slice(0, 5).map((h) => html`<li><a href="${holdHref(h)}">${goalMark("waits", ctx.operator)}<span>${holdWords(h, ctx)}</span></a></li>`)}</ul>${rest.length > 5 ? html`<a class="cl-more" href="${hrefOf("parked")}">${count(rest.length - 5)} more in Needs you</a>` : null}`}` });
}

const STATE_FIRST = ["late", "waits", "work", "none", "reached"];
/** A goal as a row with its subgoals' marks, the ones it helps. */
function goalRow(view, x) {
  const by = byId(goalsOf(view));
  const operator = operatorOf(view);
  const { today } = view.data.goals;
  const subs = x.subgoals.map((id) => by.get(id)).filter((y) => y !== undefined).sort((a, b) => STATE_FIRST.indexOf(a.state) - STATE_FIRST.indexOf(b.state));
  return html`<li><a class="gl-row" href="${hrefOf("goal", { id: x.id })}"><span class="gl-row__n"><b>${operator && x.name !== null ? x.name : "A goal"}</b></span><span class="gl-ms">${subs.map((y) => goalMark(stateOf(y), operator))}</span><span class="gl-row__s"><span class="gl-ps">${x.projects.map((id) => projectTag(id, view.data.snapshot ?? null))}</span>${dayLine(x, today)}</span></a></li>`;
}
export function goalHelps(view) {
  const g = goalOf(view);
  if (g === null || g.helps.length === 0) return null;
  const by = byId(goalsOf(view));
  const rows = g.helps.map((id) => by.get(id)).filter((x) => x !== undefined);
  return rows.length === 0 ? null : card({ title: W.helps, sub: plural(rows.length, "goal"), body: html`<ul class="gl-rows">${rows.map((x) => goalRow(view, x))}</ul>` });
}

const LANES = Object.freeze([["now", "Now"], ["next", "Next"], ["later", "Later"], [null, "Not on the roadmap"]]);
/** Its open tasks over the days until its own, by lane; the ones that are only waited for say so. */
export function goalNeeds(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const got = view.data.goalDetail ?? null;
  const operator = operatorOf(view);
  const { today } = view.data.goals;
  const by = byId(goalsOf(view));
  const subs = g.subgoals.map((id) => by.get(id)).filter((x) => x !== undefined && x.ended === undefined);
  const subList = subs.length === 0 ? null : html`<ul class="cl">${subs.map((x) => html`<li><a href="${hrefOf("goal", { id: x.id })}">${goalMark(stateOf(x), operator)}<span>${operator && x.name !== null ? x.name : "A goal"}</span><small>${dayLine(x, today, { by: "by" })}</small></a></li>`)}</ul>`;
  if (got === null || got.unreadable) return card({ title: W.needs, body: html`${subList}${line(GOALS_WORDS.unread)}` });
  const titles = storyCtx(view).titles;
  const rows = [...got.needs, ...g.later.filter((ref) => !got.needs.some((t) => t.ref === ref)).map((ref) => ({ ref, project: g.projects[0], lane: "later", start: null, end: null, after: [], mine: true, state: "line" }))];
  const goalDay = g.day === null ? null : Math.floor(Date.parse(`${g.day}T00:00:00Z`) / DAY_MS);
  const ends = rows.map((t) => t.end).filter((e) => e !== null);
  const from = today - 2, to = Math.max(today + 12, ...(goalDay === null ? [] : [goalDay + 3]), ...ends.map((e) => e + 1));
  const x = (d) => ui.svgNum((Math.min(to, Math.max(from, d)) - from) / (to - from) * 100, 0, 100, 2);
  const step = Math.max(7, Math.ceil((to - from) / 5 / 7) * 7);
  const ticks = Array.from({ length: Math.floor((to - today) / step) }, (_, i) => today + (i + 1) * step).filter((d) => d < to);
  const grid = html`${ticks.map((d) => html`<line class="way-g" x1="${x(d)}%" x2="${x(d)}%" y1="0" y2="100%"/>`)}<line class="way-n" x1="${x(today)}%" x2="${x(today)}%" y1="0" y2="100%"/>${goalDay === null ? null : html`<line class="way-day" x1="${x(goalDay)}%" x2="${x(goalDay)}%" y1="0" y2="100%"/>`}`;
  const why = (t) => {
    const waits = t.after.length === 0 ? null : `after ${titles[t.after[0]] ?? shortRefOf(t.after[0])}${t.after.length > 1 ? ` and ${count(t.after.length - 1)} more` : ""}`;
    const when = t.lane === "later" ? "in Later, so it is not reached in time" : t.end === null ? "no forecast" : t.end <= today ? "its forecast went by" : `until ${dayText((t.end - 1) * DAY_MS, view.data.now)}`;
    return [t.state === "you" ? (operator ? "waits for you" : "waits for a person") : t.state === "work" ? "being worked on" : null, waits, when, t.mine || subs.length > 0 ? null : "it is waited for"].filter((w) => w !== null).join(", ");
  };
  const mark = (state) => (state === "you" ? goalMark("waits", operator) : state === "work" ? goalMark("work", operator) : html`<i class="gl-m gl-m--line tone-idle" role="img" aria-label="In line" title="In line">${ui.icon("hourglass", { size: "sm" })}</i>`);
  const bar = (t) => { if (t.end === null) return null; const start = Math.max(from, Math.min(t.start ?? today, t.end - 1)), end = Math.max(t.end, start + 1); return html`<rect class="way-b way-b--${t.state}" x="${x(start)}%" y="16" width="${ui.svgNum(Math.max((Math.min(end, to) - start) / (to - from) * 100, 1.5), 0, 100, 2)}%" height="12" rx="6"/>`; };
  const lanes = LANES.map(([lane, words]) => [words, rows.filter((t) => t.lane === lane)]).filter(([, list]) => list.length > 0);
  const way = rows.length === 0 ? null : html`<ul class="way">${lanes.map(([words, list]) => html`<li class="way-l"><b>${words}</b><svg height="22" aria-hidden="true">${grid}</svg></li>${list.map((t) => html`<li><a href="${hrefOf("task", { item: t.ref })}">${mark(t.state)}<span><b>${titles[t.ref] ?? shortRefOf(t.ref)}</b><small>${why(t)}</small></span></a><svg height="44" aria-hidden="true">${grid}${bar(t)}</svg></li>`)}`)}<li aria-hidden="true"><span></span><svg height="20"><text class="way-t" x="${x(today)}%" y="14" text-anchor="middle">today</text>${ticks.filter((d) => goalDay === null || Math.abs(d - goalDay) > step / 2).map((d) => html`<text class="way-w" x="${x(d)}%" y="14" text-anchor="middle">${dayText(d * DAY_MS, view.data.now)}</text>`)}${goalDay === null || goalDay < from ? null : html`<text class="way-t" x="${x(goalDay)}%" y="14" text-anchor="middle">${dayWords(g.day, today)}</text>`}</svg></li></ul>`;
  const why2 = isLate(g) || !["unknown", "idle", "dates"].includes(g.slack.word) ? [] : missingWords({ got: { missing: g.missing, projects: g.without } }, (ref) => titles[ref] ?? shortRefOf(ref));
  const project = rows[0]?.project ?? g.projects[0];
  return card({ title: W.needs, sub: subs.length > 0 ? plural(subs.length, "subgoal") : plural(rows.length, "task"), end: project === undefined ? null : link(hrefOf("project-roadmap", { id: project }), "Roadmap"), body: html`${subList}${way ?? (subs.length > 0 ? null : line(W.needsNone))}${why2.map(line)}${got.done.length === 0 ? null : line(`${plural(got.done.length, "task")} ${got.done.length === 1 ? "is" : "are"} done.`)}` });
}

export function goalStory(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const got = view.data.goalStory ?? null;
  if (got === null || got.unreadable) return card({ title: W.story, body: line(W.storyUnread) });
  const all = view.query?.all === true;
  const shown = all ? got.events : got.events.slice(0, STORY_SHOWN);
  const slack = slackSvg(got.slack, { today: view.data.goals.today, day: g.day });
  const list = got.events.length === 0 ? line(W.storyNone) : storyList(shown, storyCtx(view, true));
  const end = got.events.length <= STORY_SHOWN ? null : link(here(view, { all: all ? null : "1" }, "#p-wgp-story"), all ? "Less" : "Everything");
  return card({ title: W.story, end, body: slack === null ? list : html`<div class="gl-2 gl-2--in"><div>${list}</div><div><p class="sk-l">${W.slack}</p>${slack}</div></div>` });
}

/** Its parts as the Progress tab draws them, by project; where no week was read, each part's state now. */
export function goalParts(view) {
  const g = goalOf(view);
  if (g === null || g.parts.length === 0) return null;
  const ids = [...new Set(g.parts.map((p) => p.project))];
  const blocks = ids.map((id) => {
    const mine = g.parts.filter((p) => p.project === id);
    const got = view.data.goalParts?.[id] ?? null;
    const head = html`<h3 class="wf-h4">${projectTag(id, view.data.snapshot ?? null, hrefOf("project-progress", { id }))}</h3>`;
    if (got?.state === "ready" && operatorOf(view)) {
      const weeks = got.weeks.map((w) => ({ ...w, parts: (w.parts ?? []).filter((p) => mine.some((m) => m.part === p.id)) }));
      if (weeks.at(-1).parts.length > 0) return html`<div>${ids.length > 1 ? head : null}${weeksHead(id, weeks, { small: true, now: got.now })}${partLines(weeks, { small: true, now: got.now, zone: got.zone, hrefFor: () => hrefOf("project-progress", { id }) })}</div>`;
    }
    return html`<div>${ids.length > 1 ? head : null}<ul class="cl">${mine.map((p) => html`<li><a href="${hrefOf("project-progress", { id })}"><i class="gl-m tone-${PART_LOOKS[p.state]?.[2] ?? "idle"}" aria-hidden="true">${ui.icon("layers", { size: "sm" })}</i><span>${p.name ?? "A part"}</span><small>${p.state === null ? "not known" : partWord(p.state)}${p.since === null || p.since === undefined ? "" : ` since ${dayText(p.since, view.data.now)}`}</small></a></li>`)}</ul></div>`;
  });
  return card({ title: W.works, end: link(hrefOf("project-progress", { id: ids[0] }), "Progress"), body: html`${blocks}` });
}
const partWord = (state) => ({ none: "not started", planned: "planned", building: "being built", works: "works", proven: "proven", broke: "broke" }[state] ?? state);

/** What belongs to it, in words. */
function belongs(g) {
  const parts = g.parts.map((p) => (p.name === null ? `a part of ${p.project}` : `the part ${p.name} of ${p.project}`));
  return [...parts, ...g.named.map((id) => `the project ${id}`), ...(g.label === undefined ? [] : [`the label ${g.label}`])];
}
export function goalRest(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const act = changesOffered(view);
  const live = g.ended === undefined;
  const leaf = g.subgoals.length === 0;
  const own = belongs(g);
  const by = g.made?.by === undefined ? null : g.made.by;
  const when = leaf ? g.parts.length > 0 ? `${g.parts.length === 1 ? "its part is" : `its ${g.parts.length} parts are`} proven, or ${operatorOf(view) ? "you say so" : "a person says so"}` : `${operatorOf(view) ? "you say" : "a person says"} so` : `its ${plural(g.subgoals.length, "subgoal")} ${g.subgoals.length === 1 ? "is" : "are"} reached`;
  const micros = view.data.goalDetail?.micros;
  const row = (icon, title, text, href = null) => { const inner = html`${ui.icon(icon)}<span><b>${title}</b>${text === null ? null : html`<small>${text}</small>`}</span>`; return html`<li>${href === null ? html`<div>${inner}</div>` : html`<a href="${href}">${inner}</a>`}</li>`; };
  return card({ title: W.rest, body: html`<ul class="ways">${row("flag", "Reached when", when)}${row("tag", "What belongs to it", own.length === 0 ? "only the tasks somebody gave it" : `${own.slice(0, 3).join(", ")}${own.length > 3 ? ` and ${count(own.length - 3)} more` : ""}`, act && live ? formHref(view, "change") : null)}${row("spend", "What it cost", micros === undefined ? "not known" : `${usd2(micros)}, each task once`)}${row("info", "Made", g.made === null ? "from projects.json" : `${by === null ? "" : `by ${by}, `}${dayText(g.made.at, view.data.now)}`)}${!act ? null : live ? html`${row("chain", "Help another goal", g.helps.length === 0 ? "it helps none now" : `it helps ${count(g.helps.length)} now`, formHref(view, "help"))}${row("plus", "Give it a task", "or say that a task is for none", formHref(view, "task"))}${leaf ? row("done", g.said === undefined ? "Say it is reached" : "Take back that it is reached", null, formHref(view, "reached")) : null}${row("cancel", "End it", null, formHref(view, "end"))}` : row("rerun", "Go on with it", null, formHref(view, "end"))}</ul>` });
}

/** The one form that is open, under The rest of it. */
export function goalFormPanel(view) {
  const g = goalOf(view);
  const form = view.query?.form;
  if (g === null || form === undefined || !changesOffered(view)) return null;
  const end = link(here(view, { form: null }, "#p-wgp-rest"), W.close);
  const goals = goalsOf(view).filter((x) => x.ended === undefined && x.id !== g.id);
  const at = (title, body) => card({ title, end, body });
  const pick = (id, name, options, label) => ui.field({ label, id, control: ui.select({ id, name, options }) });
  if (form === "end") {
    return g.ended !== undefined ? at("Go on with it", ui.actForm({ action: "goal-end", hidden: [["goal", g.id], ["again", true, "json"]], label: "Preview going on" }))
      : at("End it", html`${line("Its own tasks are for no goal then, and none is closed. Its subgoals stay with the other goals they help.")}${ui.actForm({ action: "goal-end", hidden: [["goal", g.id]], label: "Preview the end" })}`);
  }
  if (g.ended !== undefined) return null;
  if (form === "change") return at(W.change, goalForm(view, g));
  if (form === "help") {
    const more = goals.filter((x) => !g.helps.includes(x.id) && !x.helps.includes(g.id));
    return at("Help another goal", html`${more.length === 0 ? line("There is no other goal it could help.") : ui.actForm({ action: "goal-help", hidden: [["goal", g.id]], fields: pick("wgp-helps", "helps", more.map((x) => ({ value: x.id, label: x.name })), "Let it help"), label: "Preview the link" })}${g.helps.map((id) => goals.find((x) => x.id === id)).filter((x) => x !== undefined).map((x) => html`<div class="tk__acts"><span>It helps ${x.name}.</span>${ui.actForm({ action: "goal-help", hidden: [["goal", g.id], ["helps", x.id], ["stop", true, "json"]], kind: ["sm", "ghost"], label: "No longer" })}</div>`)}`);
  }
  if (form === "task") {
    const { titles } = storyCtx(view);
    const free = view.data.goals.free.slice(0, 50);
    const mine = g.tasks.slice(0, 50);
    const words = (ref) => (titles[ref] === undefined ? ref : `${titles[ref]} (${shortRefOf(ref)})`);
    return at("Give it a task", html`${free.length === 0 ? line("Every open task that is read has a goal, or needs none.") : ui.actForm({ action: "goal-task", hidden: [["goal", g.id]], fields: pick("wgp-task", "ref", free.map((t) => ({ value: t.ref, label: words(t.ref) })), "A task without a goal"), label: "Preview it" })}${ui.actForm({ action: "goal-task", hidden: [["goal", g.id]], fields: ui.field({ label: "Or any open task", id: "wgp-ref", hint: "As the roadmap spells it, such as github:acme/web#12. It leaves the goal it was for.", control: ui.input({ id: "wgp-ref", name: "ref", required: true, describedBy: "wgp-ref-hint" }) }), label: "Preview it" })}${mine.length === 0 ? null : html`<h3 class="wf-h4">Its own tasks</h3>${mine.map((t) => html`<div class="tk__acts"><span>${words(t.ref)}</span>${ui.actForm({ action: "goal-task", hidden: [["ref", t.ref], ["goal", "none"]], kind: ["sm", "ghost"], label: "For no goal" })}</div>`)}`}`);
  }
  if (form === "reached" && g.subgoals.length === 0) return at(g.said === undefined ? "Say it is reached" : "Take back that it is reached", html`${line(g.said === undefined ? "It stays reached until a part of it breaks, or you take it back." : "Its parts alone say then whether it is reached.")}${ui.actForm({ action: "goal-reached", hidden: [["goal", g.id], ["on", g.said === undefined, "json"]], label: "Preview it" })}`);
  return null;
}

/** Why there is nothing to show. */
export function goalMissing(view) {
  if (goalOf(view) !== null) return null;
  return card({ title: goalsOf(view) === null ? "Goal" : W.gone, body: html`${line(goalsOf(view) === null ? GOALS_WORDS.unread : W.goneSay)}<p>${link(hrefOf("goals"), "All goals")}</p>` });
}
export const GOAL_PANELS = Object.freeze([["p-wgp-lead", goalLead], ["p-wgp-ask", goalAsk], ["p-wgp-helps", goalHelps], ["p-wgp-needs", goalNeeds], ["p-wgp-story", goalStory], ["p-wgp-works", goalParts], ["p-wgp-rest", goalRest], ["p-wgp-form", goalFormPanel], ["p-wgp-missing", goalMissing]]);
export const GOAL_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wgp-lead", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wgp-ask"] }, { cls: "wf-stack", items: ["p-wgp-helps"] }] }, "p-wgp-needs", "p-wgp-story", "p-wgp-works", "p-wgp-rest", "p-wgp-form", "p-wgp-missing"] }]);
