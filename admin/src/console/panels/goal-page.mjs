/**
 * One goal (`/goals/:id`), the WorkGoalPage card, and the WorkGoalDone card once its work is done (issues #1674 and #1723, `REQ-GOALS`): the strip from its start to its proof, what waits for a person, what it helps, what it still needs, what happened to it with its days of
 * slack, its parts, and under The rest of it everything a person can do with it.
 *
 * A GOAL WHOSE WORK IS DONE has the panels of its own card (`p-wgd-…`) in the place of those of one on its way (`p-wgp-…`): whether it holds, its subgoals, what it took. Nothing is worked
 * out here: both steps, their days and how far the proof is are the worker's (`goal-steps.mjs`).
 *
 * PURE, over `data.goals` (`goalsShown`), `data.mainChecks` (the button that tests main), `data.goalDetail` (`goalDetail`), `data.goalStory`, `data.goalTitles` and, for its parts, `data.goalParts` (each part's weeks, as the Progress tab has them).
 *
 * WHO SEES WHAT. As on Goals: names, sentences, titles, lines, decisions and who did it are an operator's; a viewer gets days, states, references and counts. Every change is a person's, with a
 * preview and an Undo (goals-actions.mjs).
 */
import { hrefOf } from "../addresses.mjs";
import { DAY_MS, STORY_SHOWN, countedWords, dayLine, goalEnds, goalLeft, goalMark, goalRow, goalTrack, isDone, isLate, nameOf, slackSvg, stateOf, storyList } from "../goals-draw.mjs";
import { dayWords, missingWords } from "../goal-part.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, count, plural } from "./common.mjs";
import { askFirst, holdsToAnswer, queueOf, saysTitle } from "./needs.mjs";
import { decisionLines, decisionsOfGoal } from "./goal-decisions.mjs";
import { GOALS_WORDS, byId, goalForm, goalQuery, goalsOf, holdHref, holdWords, storyCtx } from "./goals-page.mjs";
import { mainRowsFor } from "../../main-check-view.mjs";
import { mainFactsOf, testNow } from "./main-check.mjs";
import { PART_LOOKS, partLines, weeksHead } from "./progress-parts.mjs";
import { card, line, operatorOf, projectTag } from "./project-list-parts.mjs";
import { usd2 } from "../../panel.mjs";
import { dayText } from "../when.mjs";

export const GOAL_WORDS = Object.freeze({
  gone: "There is no such goal", goneSay: "It was taken out again, or its address is wrong.",
  just: "Just made", bare: "It has no tasks", bareSay: "It has no tasks yet, so nothing says when it is completed.", bareParts: "It has no tasks yet.", plan: "Plan its tasks", give: "Give it a task", road: "Open the roadmap",
  ask: "It waits for you", askReader: "It waits for a person", answered: "Answered", answeredSay: "pi goes on with it next.", helps: "It helps", needs: "What it still needs", needsNone: "Nothing is open for it.", subgoals: "Its subgoals",
  story: "What happened", storyNone: "Nothing yet. A worker looks every 10 minutes and writes down what changed.", storyUnread: "What happened to it could not be read just now.",
  slack: "Days of slack", works: "Its parts", rest: ui.REST_TITLE, change: "Change it", close: "Close",
  held: "Does it hold?", took: "What it took", broke: "It has to be made to work again", said: "Said by a person", asks: "All of its tasks are done",
  circle: "It helps a goal that helps it, so its state is not known. Change what it helps.",
});
const W = GOAL_WORDS;
/** What opens under The rest of it. */
export const GOAL_FORMS = Object.freeze(["change", "part", "belongs", "help", "task", "reached", "end"]);

const goalOf = (view) => (goalsOf(view) ?? []).find((g) => g.id === view.query?.id) ?? null;
const here = (view, more = {}, hash = "") => `${hrefOf("goal", goalQuery({ ...view.query, ...more }))}${hash}`;
const formHref = (view, form) => here(view, { form }, "#p-wgp-form");
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
/** Whether the page is the one of a goal whose work is done, and where `part` of it stands then. */
const isOver = (g) => g !== null && g.ended === undefined && isDone(g);
const placeOf = (g, part) => `#p-${isOver(g) ? "wgd" : "wgp"}-${part}`;
/** A panel of a goal on its way, and one of a goal whose work is done. */
/** A form has the page to itself, with the goal's name and its strip: what it is about stands in it, and Close brings the rest back. */
const alone = (view) => view.query?.form !== undefined && goalFormPanel(view) !== null;
const beside = (draw) => (view) => (alone(view) ? null : draw(view));
const onWay = (draw) => beside((view) => (isOver(goalOf(view)) ? null : draw(view)));
const whenOver = (draw) => beside((view) => (isOver(goalOf(view)) ? draw(view) : null));
const subsOf = (view, g) => { const by = byId(goalsOf(view)); return g.subgoals.map((id) => by.get(id)).filter((x) => x !== undefined && x.ended === undefined); };
/** That a goal was completed and is not any more: the line of its story that says so, or null. */
function wentBack(view, g) {
  if (isDone(g)) return null;
  // A subgoal that was never completed is a new one: nothing of it broke.
  const fresh = (on) => { const sub = goalsOf(view).find((x) => x.id === on); return sub !== undefined && !sub.spans.some(([state]) => state === "completed" || state === "proven"); };
  const events = view.data.goalStory?.events ?? [];
  const last = events.find((e) => (e.k === "back" && e.to === undefined) || e.k === "completed");
  return last?.k === "back" && !fresh(last.on) ? last : null;
}

export const goalPageTitle = (view) => { const g = goalOf(view); return g === null ? "Goal" : g.name ?? "A goal"; };
export function goalPageSub(view) {
  const g = goalOf(view);
  if (g === null) return goalsOf(view) === null ? GOALS_WORDS.unread : W.goneSay;
  const s = view.data.snapshot ?? null;
  const { today } = view.data.goals;
  const from = g.dayOf !== null && g.dayOf !== g.id ? `. It takes the day of ${nameOf(byId(goalsOf(view)).get(g.dayOf))}.` : "";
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

/** `p-goal-track`: what the goal is for, and from its start to its proof. On every goal's page; one that was ended has the first alone. */
export function goalStrip(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const lead = goalLead(view);
  if (g.ended !== undefined) return lead;
  const { today } = view.data.goals;
  const subs = subsOf(view, g);
  const back = wentBack(view, g);
  const left = goalLeft(g, subs, view.data.goalDetail?.needs?.map((t) => t.ref));
  return html`${lead}${goalTrack(g, today, { left, again: back !== null })}`;
}

/** What is known of main in the repositories of these projects, or null where this console reads none or nobody could read it. */
export function mainOf(view, ids) {
  const facts = mainFactsOf(view);
  if (facts?.state !== "read") return null;
  const projects = view.data.snapshot?.projects?.projects;
  return mainRowsFor(facts, (Array.isArray(projects) ? projects : []).filter((p) => ids.includes(p.id)).flatMap((p) => p.members ?? [])).filter((r) => !r.off);
}

/** `p-wgd-broke`: what took it back, while it is broken; with main's own word on it, the merge it came in with and who repairs it. */
export function goalBroke(view) {
  const g = goalOf(view);
  const back = g === null ? null : wentBack(view, g);
  if (back === null) return null;
  const by = byId(goalsOf(view));
  const { now } = view.data;
  const when = `${dayText(back.at, now)}, `;
  const part = g.parts.find((p) => p.state === "broke");
  const sub = subsOf(view, g).find((x) => !isDone(x));
  if (part !== undefined) {
    const main = mainOf(view, [part.project])?.find((r) => r.word === "fails") ?? null;
    const came = main === null || main.came.length === 0 ? null : ` The test of main fails since ${main.repo}#${main.came.slice(0, 2).join(" or #")}${main.came.length > 2 ? " or an earlier one" : ""} was merged.`;
    const repair = main !== null && main.fix !== null && main.fix.number !== null ? main.fix : null;
    const link = repair === null ? null : ui.btn({ href: hrefOf("task", { item: `${main.forge}:${main.repo}#${repair.number}` }), kind: ["sm", "ghost"], icon: "chev-r", label: "Open the repair" });
    return card({ title: W.broke, body: html`<p class="wf-say tone-failed">${ui.mark("fix")}<span><b>${part.name ?? "A part of it"} broke on ${dayText(part.since ?? back.at, now)}.</b>${came}${repair?.word === "works" ? " pi repairs it." : null} The goal is completed again once it works.</span></p><div class="tk__acts">${ui.btn({ href: hrefOf("project-progress", { id: part.project }), kind: ["sm"], label: "Open the part" })}${link}</div>${line("Its 7 days start again once the part works. What happened keeps the first time.")}` });
  }
  if (sub === undefined || back.on === undefined || !by.has(back.on)) return null;
  return card({ title: W.broke, body: html`<p class="wf-say tone-failed">${ui.mark("fix")}<span><b>${nameOf(by.get(back.on)).replace(/^a goal$/, "A subgoal of it")} is not completed any more</b> since ${when.slice(0, -2)}.</span></p><div class="tk__acts">${ui.btn({ href: hrefOf("goal", { id: back.on }), kind: ["sm"], label: "Open it" })}</div>` });
}

/** The parts a goal's proof stands on: its own, or with subgoals those of the ones that are not proven yet. */
export function partsToProve(view, g, seen = new Set()) {
  if (seen.has(g.id)) return [];
  seen.add(g.id);
  const subs = subsOf(view, g);
  return subs.length === 0 ? (g.state === "proven" ? [] : g.parts) : subs.flatMap((x) => partsToProve(view, x, seen));
}
const WEEKDAY = new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" });
/** `p-wgd-held`: the days it has to hold, whether a test passed in them, and the button that asks for one. */
export function goalHeld(view) {
  const g = goalOf(view);
  if (g.proof === null) return null;
  const { today } = view.data.goals;
  const { now } = view.data;
  const { days, of, due, tested } = g.proof;
  const first = Math.floor(due / DAY_MS) - of;
  const tests = new Set([...(tested === null ? [] : [tested]), ...(view.data.goalStory?.events ?? []).filter((e) => e.k === "tested").map((e) => e.at)].map((at) => Math.floor(at / DAY_MS)));
  const waits = days >= of && tested === null;
  const box = (_, i) => {
    const day = first + i + 1;
    const kind = day === today ? "now" : day < today ? "ok" : i === of - 1 ? "end" : "to";
    const did = tests.has(day) || (i === 0 && tests.has(first)) ? "a test passed" : "nothing broke";
    const says = kind === "now" ? `today, ${did}` : kind === "ok" ? did : kind === "end" ? (tested === null ? "proven, if a test passed" : "proven") : null;
    return html`<li class="d7-${kind}"${kind === "now" ? html` aria-current="date"` : null}><i aria-hidden="true">${kind === "to" ? null : ui.icon(kind === "end" ? "proven" : "done", { size: "sm" })}</i><b>${WEEKDAY.format(day * DAY_MS)} ${String(new Date(day * DAY_MS).getUTCDate())}</b>${says === null ? null : html`<small>${says}</small>`}</li>`;
  };
  const ids = [...new Set(partsToProve(view, g).map((p) => p.project))];
  const facts = mainFactsOf(view);
  const rows = mainOf(view, ids) ?? [];
  const buttons = rows.slice(0, 3).map((r) => testNow(r, view, rows.length === 1 ? "Test main now" : `Test main of ${r.repo.split("/").at(-1)}`)).filter((b) => b !== null);
  const none = facts !== null && facts.state !== "read" ? line("Whether main is tested could not be read just now.") : rows.length > 0 || tested !== null ? null : line(html`Nothing tests main of ${ids.length === 0 ? "its project" : ids.slice(0, 3).join(", ")}, so it stays completed until a test passes.${changesOffered(view) ? html` ${link(hrefOf("trigger-add", { starts: "merge" }), "Set up a test")}` : null}`);
  const need = waits ? "Its 7 days went by, and it waits for a test of main. Only a passed test makes it proven." : `One test of main has to pass in these days. ${tested === null ? "None did yet." : `One did, on ${dayText(tested, now)}.`}`;
  return card({ title: W.held, body: html`<p class="pg-say">${count(days)} of ${count(of)} days, and nothing broke</p><ol class="d7">${Array.from({ length: of }, box)}</ol><p class="ask1__t">${need}</p>${none}${buttons.length === 0 ? null : html`<div class="tk__acts">${buttons}</div>`}` });
}

/** `p-wgd-said`: that a person said it, and what they can do about it. Only where nothing tests it: else its days say more. */
export function goalSaid(view) {
  const g = goalOf(view);
  if (!g.steps.completed.said || g.proof !== null || g.steps.proven !== null) return null;
  const { by, at } = g.steps.completed;
  const who = by === undefined ? "a person" : by === view.name ? "you" : by;
  const acts = !changesOffered(view) || g.subgoals.length > 0 ? null : html`<div class="tk__acts">${g.parts.length > 0 ? null : html`${ui.btn({ href: formHref(view, "part"), kind: ["sm"], icon: "plus", label: "Give it a part" })}`}${ui.btn({ href: formHref(view, "reached"), kind: ["sm", "ghost"], icon: "rerun", label: "Take it back" })}</div>`;
  return card({ title: W.said, body: html`<p class="pg-say">Completed, ${who} said so on ${dayText(at, view.data.now)}</p><p class="ask1__t">${g.steps.tests ? "Its 7 days start once all of its parts work." : "Nothing tests it, so it does not become proven by itself."}</p>${acts}` });
}

/** `p-wgd-asks`: once, when its last task is done and no part of it can say that it is completed. */
export function goalAsks(view) {
  const g = goalOf(view);
  if (g === null || g.asks !== true || !changesOffered(view)) return null;
  const act = (body, label, kind, icon = null) => ui.actForm({ action: "goal-reached", hidden: [["goal", g.id], ...body], label, kind, ...(icon !== null && { icon }) });
  return card({ title: W.asks, body: html`<p class="pg-say">${g.done === 1 ? "Its one task is" : `All ${count(g.done)} tasks are`} done. Is this goal completed?</p><div class="tk__acts">${act([["on", true, "json"]], "Completed", ["sm", "primary"], "done")}${act([["later", true, "json"]], "Not yet", ["sm"])}${ui.btn({ href: formHref(view, "change"), kind: ["sm", "ghost"], icon: "plus", label: "Give it a part" })}</div>` });
}

/** `p-wgd-subs`: its subgoals, each with its own two steps. */
export function goalSubs(view) {
  const g = goalOf(view);
  const subs = subsOf(view, g);
  if (subs.length === 0) return null;
  const { today } = view.data.goals;
  const operator = operatorOf(view);
  const project = subs[0].projects[0];
  return card({ title: W.subgoals, sub: countedWords(subs), end: project === undefined ? null : link(hrefOf("project-roadmap", { id: project }), "Roadmap"), body: html`<ul class="gsub">${subs.map((x) => html`<li><a href="${hrefOf("goal", { id: x.id })}">${goalMark(stateOf(x), operator)}<span><b>${operator && x.name !== null ? x.name : "A goal"}</b><small>${plural(x.done, "task")} done</small></span></a>${goalEnds(x, today)}</li>`)}</ul>` });
}

/** `p-wgd-took`: what it took to get there, from its story and its tasks. */
export function goalTook(view) {
  const g = goalOf(view);
  const got = view.data.goalDetail ?? null;
  if (got === null || got.unreadable) return card({ title: W.took, body: line(GOALS_WORDS.unread) });
  const at = g.steps.completed.at;
  const began = g.spans.find(([state]) => state !== "none")?.[1] ?? null;
  const events = view.data.goalStory?.events ?? null;
  const waited = (events ?? []).filter((e) => e.k === "waited" && Number.isSafeInteger(e.ms));
  const long = waited.reduce((sum, e) => sum + e.ms, 0);
  const moved = (events ?? []).filter((e) => e.k === "day").length;
  const times = (n) => (n === 0 ? "never" : n === 1 ? "once" : `${count(n)} times`);
  const span = (ms) => (ms < 3_600_000 ? "under an hour" : ms < DAY_MS ? plural(Math.floor(ms / 3_600_000), "hour") : plural(Math.floor(ms / DAY_MS), "day"));
  const { titles, short } = storyCtx(view, true);
  const given = view.data.goals.tasks;
  const since = given === undefined ? null : [...Object.entries(given).filter(([, t]) => t.goal === g.id || t.over === g.id).map(([ref]) => ref), ...got.done.filter((d) => d.at > at).map((d) => d.ref)];
  const big = (value, words) => html`<span><b>${value}</b> ${words}</span>`;
  const [n, days] = [got.done.length - got.done.filter((d) => d.at > at).length, began === null ? null : Math.max(1, Math.round((at - began) / DAY_MS))];
  return card({ title: W.took, body: html`<p class="wk__tot">${big(count(n), n === 1 ? "task" : "tasks")}${days === null ? null : big(count(days), days === 1 ? "day" : "days")}${got.micros === undefined ? null : big(usd2(got.micros), "paid")}</p>${ui.facts([
    [operatorOf(view) ? "It waited for you" : "It waited for a person", events === null ? "not known" : waited.length === 0 ? "never" : `${times(waited.length)}, ${span(long)}`], ["Its day moved", events === null ? "not known" : times(moved)],
    since !== null && ["Tasks since", since.length === 0 ? "none" : `${count(since.length)}, ${since.slice(0, 2).map((ref) => titles[ref] ?? short(ref)).join(", ")}${since.length > 2 ? ` and ${count(since.length - 2)} more` : ""}`],
  ].filter(Boolean), { cols: 1 })}` });
}

/** What waits for a person: the request whose answer frees the most, the others a line each, and the decisions it waits for, to answer here. */
export function goalAsk(view) {
  const g = goalOf(view);
  if (g === null || stateOf(g) === "ended") return null;
  const needs = view.data.goalDetail?.needs ?? [];
  const open = decisionsOfGoal(view, g, needs.map((t) => t.ref));
  const decided = open.reduce((n, { row, d }) => n + (d === null ? row.open : 1), 0);
  if (g.holds.length === 0 && open.length === 0) return null;
  const decide = open.length === 0 ? null : html`<div data-ask>${decisionLines(open, view, "wgp-d")}</div>`;
  const words = operatorOf(view) ? W.ask : W.askReader;
  if (g.holds.length === 0) return card({ title: words, sub: plural(decided, "decision"), body: decide });
  const ctx = storyCtx(view, true);
  const holds = holdsToAnswer(view, g);
  // Each has its answer, and the run that takes it is in line: nobody has to do anything, and pi goes on by itself.
  if (holds.length === 0 && open.length === 0) return card({ title: W.answered, body: line(W.answeredSay) });
  if (holds.length === 0) return card({ title: words, sub: plural(decided, "decision"), body: decide });
  const [first, ...rest] = holds;
  // The request itself, as Home has it (issue #1792): what it is about, what pi suggests and why, and its answers. One the list does not hold is named here, with the way to it.
  const asked = queueOf(view)?.first ?? null;
  const behind = needs.filter((t) => t.after.includes(first.ref)).length;
  const about = holdWords(first, ctx);
  const button = ctx.operator && view.readOnly !== true ? "Answer it" : "Open its task";
  return card({ title: words, sub: rest.length === 0 && open.length === 0 ? null : [plural(holds.length, "request"), decided === 0 ? null : plural(decided, "decision")].filter((w) => w !== null).join(", "), body: html`${asked !== null ? askFirst(view, asked) : html`<div class="ask1" data-ask><p class="ask1__q">${about}</p><p class="ask1__w">${projectTag(first.ref === undefined ? null : needs.find((t) => t.ref === first.ref)?.project ?? g.projects[0], view.data.snapshot ?? null)} ${ctx.titles[first.ref] ?? ctx.short(first.ref)}, since ${dayText(first.at, view.data.now)}${behind === 0 ? "" : `, ${plural(behind, "task")} ${behind === 1 ? "waits" : "wait"} behind it`}</p><div class="tk__acts">${ui.btn({ href: holdHref(first), kind: ["answer", "sm"], label: button })}</div></div>`}${rest.length === 0 ? null : html`<ul class="cl">${rest.slice(0, 5).map((h) => html`<li><a href="${holdHref(h)}">${goalMark("waits", ctx.operator)}<span>${holdWords(h, ctx)}</span></a></li>`)}</ul>${rest.length > 5 ? html`<a class="cl-more" href="${hrefOf("parked")}">${count(rest.length - 5)} more in Needs you</a>` : null}`}${decide}` });
}

export function goalHelps(view) {
  const g = goalOf(view);
  if (g === null || g.helps.length === 0) return null;
  const by = byId(goalsOf(view));
  const rows = g.helps.map((id) => by.get(id)).filter((x) => x !== undefined);
  return rows.length === 0 ? null : card({ title: W.helps, sub: plural(rows.length, "goal"), body: html`<ul class="gl-rows">${rows.map((x) => goalRow(x, { by, operator: operatorOf(view), today: view.data.goals.today, tag: (id) => projectTag(id, view.data.snapshot ?? null) }))}</ul>` });
}

const LANES = Object.freeze([["now", "Now"], ["next", "Next"], ["later", "Later"], [null, "Not on the roadmap"]]);
/** Its open tasks over the days until its own, by lane; the ones that are only waited for say so. */
/** Where Plan its tasks leads: New task, as several tasks, for this goal, in its project (issue #1724). */
const planHref = (g) => hrefOf("task-new", { goal: "1", of: g.id, ...(g.projects.length > 0 && { project: g.projects[0] }) });
/** Whether a project keeps a roadmap, as projects.json has it. */
const keepsRoadmap = (view) => (id) => (Array.isArray(view.data.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).some((p) => p?.id === id && p.roadmap && p.roadmap.mode !== "off");
/** Whether nothing is to be done for it yet: a goal that was just made, or that nobody gave a task. */
const isBare = (g) => g.ended === undefined && !isDone(g) && g.subgoals.length === 0 && g.path.length + g.later.length + g.tasks.length + g.done === 0;
/** `p-wgp-just`: how a new goal opens, to whom may give it tasks: plan them, give it one that is there, or take the goal back. */
export function goalJust(view) {
  const g = goalOf(view);
  if (g === null || !isBare(g) || !changesOffered(view)) return null;
  const made = Number.isSafeInteger(g.made?.at) && view.data.now - g.made.at < DAY_MS;
  // One that comes from a file is taken out there, and one that something was said of has its story: neither goes by one press.
  const undo = made && g.from === "store" && g.said === undefined && !goalsOf(view).some((x) => x.helps.includes(g.id)) ? ui.actForm({ action: "goal-unmake", hidden: [["goal", g.id]], label: "Undo", kind: ["ghost"], icon: "rerun" }) : null;
  // Where a project of it was not read, or keeps no roadmap, "no tasks" would be a guess: it says why, and with no roadmap at all that comes first.
  const on = keepsRoadmap(view);
  const unknown = missingWords({ got: { missing: [], projects: g.without } }, String, on);
  const none = g.projects.length > 0 && g.projects.every((id) => !on(id) && g.without.some((p) => p.id === id && p.why === "none"));
  const ways = none ? ui.btn({ href: hrefOf("project-roadmap", { id: g.projects[0] }), kind: ["primary"], icon: "layers", label: W.road })
    : html`${ui.btn({ href: planHref(g), kind: ["primary"], icon: "layers", label: W.plan })}${ui.btn({ href: formHref(view, "task"), icon: "issue", label: W.give })}`;
  return card({ title: made ? W.just : unknown.length > 0 ? W.needs : W.bare, body: html`<p class="ask1__t">${unknown.length > 0 ? unknown.join(" ") : g.parts.length === 0 ? W.bareSay : W.bareParts}</p><div class="tk__acts">${ways}${undo}</div>` });
}

export function goalNeeds(view) {
  const g = goalOf(view);
  // One without a task has the ways to its first in this place.
  if (g === null || goalJust(view) !== null) return null;
  const got = view.data.goalDetail ?? null;
  const operator = operatorOf(view);
  const { today } = view.data.goals;
  const by = byId(goalsOf(view));
  const subs = g.subgoals.map((id) => by.get(id)).filter((x) => x !== undefined && x.ended === undefined);
  const subList = ui.lineList(subs.map((x) => ({ mark: goalMark(stateOf(x), operator), title: operator && x.name !== null ? x.name : "A goal", small: dayLine(x, today, { by: "by" }), href: hrefOf("goal", { id: x.id }) })));
  if (got === null || got.unreadable) return card({ title: W.needs, body: html`${subList}${line(GOALS_WORDS.unread)}` });
  const { titles, short } = storyCtx(view);
  // One whose request has its answer in line waits for nobody: the run that takes it is next.
  const asked = new Set(holdsToAnswer(view, g).map((h) => h.ref));
  const answered = new Set(g.holds.map((h) => h.ref).filter((ref) => ref !== undefined && !asked.has(ref)));
  const needs = got.needs.map((t) => (t.state === "you" && answered.has(t.ref) ? { ...t, state: "line", answered: true } : t));
  const rows = [...needs, ...g.later.filter((ref) => !got.needs.some((t) => t.ref === ref)).map((ref) => ({ ref, project: g.projects[0], lane: "later", start: null, end: null, after: [], mine: true, state: "line" }))];
  const goalDay = g.day === null ? null : Math.floor(Date.parse(`${g.day}T00:00:00Z`) / DAY_MS);
  const ends = rows.map((t) => t.end).filter((e) => e !== null);
  const from = today - 2, to = Math.max(today + 12, ...(goalDay === null ? [] : [goalDay + 3]), ...ends.map((e) => e + 1));
  const x = (d) => ui.svgNum((Math.min(to, Math.max(from, d)) - from) / (to - from) * 100, 0, 100, 2);
  const step = Math.max(7, Math.ceil((to - from) / 5 / 7) * 7);
  const ticks = Array.from({ length: Math.floor((to - today) / step) }, (_, i) => today + (i + 1) * step).filter((d) => d < to);
  const grid = html`${ticks.map((d) => html`<line class="way-g" x1="${x(d)}%" x2="${x(d)}%" y1="0" y2="100%"/>`)}<line class="way-n" x1="${x(today)}%" x2="${x(today)}%" y1="0" y2="100%"/>${goalDay === null ? null : html`<line class="way-day" x1="${x(goalDay)}%" x2="${x(goalDay)}%" y1="0" y2="100%"/>`}`;
  const why = (t) => {
    const waits = t.after.length === 0 ? null : `after ${titles[t.after[0]] ?? short(t.after[0])}${t.after.length > 1 ? ` and ${count(t.after.length - 1)} more` : ""}`;
    const when = t.lane === "later" ? "in Later, so it is not in time" : t.end === null ? "no forecast" : t.end <= today ? "its forecast went by" : `until ${dayText((t.end - 1) * DAY_MS, view.data.now)}`;
    return [t.state === "you" ? (operator ? "waits for you" : "waits for a person") : t.answered === true ? "answered, pi goes on next" : t.state === "work" ? "being worked on" : null, waits, when, t.mine || subs.length > 0 ? null : "it is waited for"].filter((w) => w !== null).join(", ");
  };
  const mark = (state) => (state === "you" ? goalMark("waits", operator) : state === "work" ? goalMark("work", operator) : html`<i class="gl-m gl-m--line tone-idle" role="img" aria-label="In line" title="In line">${ui.icon("hourglass", { size: "sm" })}</i>`);
  const bar = (t) => { if (t.end === null) return null; const start = Math.max(from, Math.min(t.start ?? today, t.end - 1)), end = Math.max(t.end, start + 1); return html`<rect class="way-b way-b--${t.state}" x="${x(start)}%" y="16" width="${ui.svgNum(Math.max((Math.min(end, to) - start) / (to - from) * 100, 1.5), 0, 100, 2)}%" height="12" rx="6"/>`; };
  const lanes = LANES.map(([lane, words]) => [words, rows.filter((t) => t.lane === lane)]).filter(([, list]) => list.length > 0);
  const way = rows.length === 0 ? null : html`<ul class="way">${lanes.map(([words, list]) => html`<li class="way-l"><b>${words}</b><svg height="22" aria-hidden="true">${grid}</svg></li>${list.map((t) => html`<li><a href="${hrefOf("task", { item: t.ref })}">${mark(t.state)}<span><b>${titles[t.ref] ?? short(t.ref)}</b><small>${why(t)}</small></span></a><svg height="44" aria-hidden="true">${grid}${bar(t)}</svg></li>`)}`)}<li aria-hidden="true"><span></span><svg height="20"><text class="way-t" x="${x(today)}%" y="14" text-anchor="middle">today</text>${ticks.filter((d) => goalDay === null || Math.abs(d - goalDay) > step / 2).map((d) => html`<text class="way-w" x="${x(d)}%" y="14" text-anchor="middle">${dayText(d * DAY_MS, view.data.now)}</text>`)}${goalDay === null || goalDay < from ? null : html`<text class="way-t" x="${x(goalDay)}%" y="14" text-anchor="middle">${dayWords(g.day, today)}</text>`}</svg></li></ul>`;
  const why2 = isLate(g) || !["unknown", "idle", "dates"].includes(g.slack.word) ? [] : missingWords({ got: { missing: g.missing, projects: g.without } }, (ref) => titles[ref] ?? short(ref), keepsRoadmap(view));
  const project = rows[0]?.project ?? g.projects[0];
  return card({ title: W.needs, sub: subs.length > 0 ? plural(subs.length, "subgoal") : plural(rows.length, "task"), end: project === undefined ? null : link(hrefOf("project-roadmap", { id: project }), "Roadmap"), body: html`${subList}${way ?? (subs.length > 0 ? null : line(W.needsNone))}${why2.map(line)}${got.done.length === 0 ? null : line(`${plural(got.done.length, "task")} ${got.done.length === 1 ? "is" : "are"} done.`)}` });
}

export function goalStory(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const got = view.data.goalStory ?? null;
  if (got === null || got.unreadable) return card({ title: W.story, body: line(W.storyUnread) });
  const all = view.query?.all === true;
  // The question that stands above with its answers is not said again: its line names the task (issue #1792).
  const asked = operatorOf(view) && stateOf(g) !== "ended" ? queueOf(view)?.first ?? null : null;
  const again = asked === null ? undefined : got.events.find((e) => e.k === "waits" && e.ref !== undefined && e.ref === holdsToAnswer(view, g)[0]?.ref && saysTitle(view, asked, e.line));
  const shown = (all ? got.events : got.events.slice(0, STORY_SHOWN)).map((e) => (e === again ? { ...e, line: undefined } : e));
  const slack = slackSvg(got.slack, { today: view.data.goals.today, day: g.day });
  const list = got.events.length === 0 ? line(W.storyNone) : storyList(shown, storyCtx(view, true));
  const end = got.events.length <= STORY_SHOWN ? null : link(here(view, { all: all ? null : "1" }, placeOf(g, "story")), all ? "Less" : "Everything");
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
    return html`<div>${ids.length > 1 ? head : null}${ui.lineList(mine.map((p) => ({ mark: html`<i class="gl-m tone-${PART_LOOKS[p.state]?.[2] ?? "idle"}" aria-hidden="true">${ui.icon("layers", { size: "sm" })}</i>`, title: p.name ?? "A part", small: `${p.state === null ? "not known" : partWord(p.state)}${p.since === null || p.since === undefined ? "" : ` since ${dayText(p.since, view.data.now)}`}`, href: hrefOf("project-progress", { id }) })))}</div>`;
  });
  return card({ title: W.works, end: link(hrefOf("project-progress", { id: ids[0] }), "Progress"), body: html`${blocks}` });
}
const partWord = (state) => ({ none: "not started", planned: "planned", building: "being built", works: "works", proven: "proven", broke: "broke" }[state] ?? state);

/** What belongs to it, in words. */
function belongs(g) {
  const one = g.parts.length === 2 && g.parts.every((p) => p.name !== null && p.project === g.parts[0].project);
  const parts = one ? [`the parts ${g.parts.map((p) => p.name).join(" and ")} of ${g.parts[0].project}`] : g.parts.map((p) => (p.name === null ? `a part of ${p.project}` : `the part ${p.name} of ${p.project}`));
  return [...parts, ...g.named.map((id) => `the project ${id}`), ...(g.label === undefined ? [] : [`the label ${g.label}`])];
}
export function goalRest(view) {
  const g = goalOf(view);
  if (g === null) return null;
  const act = changesOffered(view);
  const live = g.ended === undefined;
  const leaf = g.subgoals.length === 0;
  const own = belongs(g);
  const done = isOver(g);
  const says = operatorOf(view) ? "you say so" : "a person says so";
  const when = leaf ? g.parts.length > 0 ? `its tasks are done and ${g.parts.length === 1 ? "its part works" : `its ${g.parts.length} parts work`}, or ${says}` : says : `its ${plural(g.subgoals.length, "subgoal")} ${g.subgoals.length === 1 ? "is" : "are"}`;
  const micros = view.data.goalDetail?.micros;
  const row = (icon, title, text, href = null) => ({ icon, title, small: text, href });
  return card({ title: W.rest, body: ui.ways([row("done", "Completed when", when), row("tag", "What belongs to it", own.length === 0 ? "only the tasks somebody gave it" : `${own.slice(0, 3).join(", ")}${own.length > 3 ? ` and ${count(own.length - 3)} more` : ""}`, act && live ? formHref(view, "belongs") : null), row("spend", "What it cost", micros === undefined ? "not known" : `${usd2(micros)}, each task once`), g.made === null ? row("info", "Made", "from projects.json") : null, ...(!act ? [] : live ? [row("chain", "Help another goal", g.helps.length === 0 ? "it helps none now" : `it helps ${count(g.helps.length)} now`, formHref(view, "help")), leaf && !done ? row("layers", W.plan, "several at once", planHref(g)) : null, row("issue", W.give, done ? "it stays completed" : "one that you have", formHref(view, "task")), done ? row("plus", "Add a subgoal", "it opens again", `${hrefOf("goals", { form: "new", helps: g.id })}#p-wgl-new`) : null, leaf && (!done || g.said !== undefined) ? row("flag", g.said === undefined ? "Say it is completed" : "Take back that it is completed", null, formHref(view, "reached")) : null, row("cancel", "End it", null, formHref(view, "end"))] : [row("rerun", "Go on with it", null, formHref(view, "end"))])]) });
}

/** The one form that is open, under The rest of it. */
export function goalFormPanel(view) {
  const g = goalOf(view);
  const form = view.query?.form;
  if (g === null || form === undefined || !changesOffered(view)) return null;
  // Back to where it was opened: Change it stands on top, Give it a part beside who said it, the others under The rest of it.
  const end = link(here(view, { form: null }, form === "change" || (form === "part" && !isOver(g)) ? "" : placeOf(g, form === "part" ? "said" : "rest")), W.close);
  const goals = goalsOf(view).filter((x) => x.ended === undefined && x.id !== g.id);
  const at = (title, body) => card({ title, end, body });
  const pick = (id, name, options, label) => ui.field({ label, id, control: ui.select({ id, name, options }) });
  if (form === "end") {
    return g.ended !== undefined ? at("Go on with it", ui.actForm({ action: "goal-end", hidden: [["goal", g.id], ["again", true, "json"]], label: "Preview going on" }))
      : at("End it", html`${line("Its own tasks are for no goal then, and none is closed. Its subgoals stay with the other goals they help.")}${ui.actForm({ action: "goal-end", hidden: [["goal", g.id]], label: "Preview the end" })}`);
  }
  if (g.ended !== undefined) return null;
  if (["change", "part", "belongs"].includes(form)) return at(W.change, goalForm(view, g, { parts: form !== "change" }));
  if (form === "help") {
    const more = goals.filter((x) => !g.helps.includes(x.id) && !x.helps.includes(g.id));
    return at("Help another goal", html`${more.length === 0 ? line("There is no other goal it could help.") : ui.actForm({ action: "goal-help", hidden: [["goal", g.id]], fields: pick("wgp-helps", "helps", more.map((x) => ({ value: x.id, label: x.name })), "Let it help"), label: "Preview the link" })}${g.helps.map((id) => goals.find((x) => x.id === id)).filter((x) => x !== undefined).map((x) => html`<div class="tk__acts"><span>It helps ${x.name}.</span>${ui.actForm({ action: "goal-help", hidden: [["goal", g.id], ["helps", x.id], ["stop", true, "json"]], kind: ["sm", "ghost"], label: "No longer" })}</div>`)}`);
  }
  if (form === "task") {
    const { titles, short } = storyCtx(view);
    const free = view.data.goals.free.slice(0, 50);
    const mine = g.tasks.slice(0, 50);
    const words = (ref) => (titles[ref] === undefined ? ref : `${titles[ref]} (${short(ref)})`);
    return at(W.give, html`${free.length === 0 ? line("Every open task that is read has a goal, or needs none.") : ui.actForm({ action: "goal-task", hidden: [["goal", g.id]], fields: pick("wgp-task", "ref", free.map((t) => ({ value: t.ref, label: words(t.ref) })), "A task without a goal"), label: "Preview it" })}${ui.actForm({ action: "goal-task", hidden: [["goal", g.id]], fields: ui.field({ label: "Or any open task", id: "wgp-ref", hint: "As the roadmap spells it, such as github:acme/web#12. It leaves the goal it was for.", control: ui.input({ id: "wgp-ref", name: "ref", required: true, describedBy: "wgp-ref-hint" }) }), label: "Preview it" })}${mine.length === 0 ? null : html`<h3 class="wf-h4">Its own tasks</h3>${mine.map((t) => html`<div class="tk__acts"><span>${words(t.ref)}</span>${ui.actForm({ action: "goal-task", hidden: [["ref", t.ref], ["goal", "none"]], kind: ["sm", "ghost"], label: "For no goal" })}</div>`)}`}`);
  }
  if (form === "reached" && g.subgoals.length === 0) return at(g.said === undefined ? "Say it is completed" : "Take back that it is completed", html`${line(g.said === undefined ? "It stays completed until a part of it breaks, or you take it back. Your word alone does not make it proven." : "Its tasks and parts alone say then whether it is completed.")}${ui.actForm({ action: "goal-reached", hidden: [["goal", g.id], ["on", g.said === undefined, "json"]], label: "Preview it" })}`);
  return null;
}

/** Why there is nothing to show. */
export function goalMissing(view) {
  if (goalOf(view) !== null) return null;
  return card({ title: goalsOf(view) === null ? "Goal" : W.gone, body: html`${line(goalsOf(view) === null ? GOALS_WORDS.unread : W.goneSay)}<p>${link(hrefOf("goals"), "All goals")}</p>` });
}
export const GOAL_PANELS = Object.freeze([
  ["p-goal-track", goalStrip], ["p-wgd-broke", beside(goalBroke)], ["p-wgd-asks", beside(goalAsks)], ["p-wgp-ask", beside(goalAsk)], ["p-wgp-helps", beside(goalHelps)], ["p-wgp-just", onWay(goalJust)], ["p-wgp-needs", onWay(goalNeeds)], ["p-wgp-story", onWay(goalStory)], ["p-wgp-works", onWay(goalParts)], ["p-wgp-rest", onWay(goalRest)],
  ["p-wgd-held", whenOver(goalHeld)], ["p-wgd-said", whenOver(goalSaid)], ["p-wgd-subs", whenOver(goalSubs)], ["p-wgd-took", whenOver(goalTook)], ["p-wgd-story", whenOver(goalStory)], ["p-wgd-parts", whenOver(goalParts)], ["p-wgd-rest", whenOver(goalRest)],
  ["p-wgp-form", goalFormPanel], ["p-wgp-missing", goalMissing],
]);
export const GOAL_LAYOUT = Object.freeze(["p-goal-track", "p-wgd-broke", "p-wgd-asks", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wgp-ask"] }, { cls: "wf-stack", items: ["p-wgp-helps"] }] }, "p-wgp-just", "p-wgp-needs", "p-wgp-story", "p-wgp-works", "p-wgp-rest",
  "p-wgd-held", "p-wgd-said", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wgd-subs"] }, { cls: "wf-stack", items: ["p-wgd-took"] }] }, "p-wgd-story", "p-wgd-parts", "p-wgd-rest", "p-wgp-form", "p-wgp-missing"]);
