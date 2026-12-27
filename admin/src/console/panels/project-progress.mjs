/**
 * A project's Progress tab, the WorkProgress card (issue #1668, `REQ-PROJECT-PROGRESS`): what works week by week, how the product looked, where
 * the work went and how often it asked a person; one week, opened by its address; the parts, which a person names; and when a part moves.
 *
 * PURE, over `data.partWeeks` (`progressShown`) and the project as the snapshot has it. Nothing is counted here: a week is the record a worker
 * kept of it, and the sentence of a week is made from that record alone.
 *
 * WHO SEES WHAT. A part's name, a picture, a sentence and a decision are a person's or a model's words: an operator reads them. Everyone else gets
 * how many parts are in each state, week by week. A page several tabs share is held to its own reader here too (`weeksOf`).
 *
 * NOT KNOWN IS SAID, and is never drawn as Not started or as 0: a week before the parts were named, one nobody kept, one that could not be read.
 */
import { PART_CHECK_MAX, PART_FILES_MAX, PART_NAME_MAX, PART_TEST_MAX, PARTS_MAX, partsOf } from "@edgehero/pi-dispatch/project-parts";
import { PART_WORKS } from "@edgehero/pi-dispatch/part-state";
import { partNow } from "@edgehero/pi-dispatch/progress-record";
import { progressCounts } from "../../progress-view.mjs";
import { mainRowsFor } from "../../main-check-view.mjs";
import { KIND_SHORT } from "../../week-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, count, plural } from "./common.mjs";
import { partsAsk, partsDraftTile, proposedForm, proposedOpen } from "./parts-draft.mjs";
import { countsText, dayIn, mondayText, partLines, partsKey, PART_LOOKS, toneOf, weekLink, weekPicture, weeksHead, workText } from "./progress-parts.mjs";
import { card, line, projectTag } from "./project-list-parts.mjs";
import { WEEK_WHY } from "./week.mjs";

const PARTS = "p-wpg-parts";
/** The page's own words, for the ledger, the docs and the tests. */
export const PROJECT_PROGRESS_WORDS = Object.freeze({
  now: "Where it stands", weeks: "Week by week", looked: "How it looked", works: "What works", took: "What it took", went: "Where the work went", asked: "It asked you", askedPerson: "It asked a person",
  none: "No parts yet. Name 5 to 10 parts of this project, and see them move week by week.",
  noneReader: "No parts are named yet, so there is nothing to show of this project's progress.",
  start: "Name the parts",
  unread: "What works here could not be read, so it is not known. Load the page again.",
  fileUnread: "The projects file could not be read, so which parts this project has is not known. Load the page again.",
  noTest: "No automation tests main here, so a part stays Being built until you mark it, and one you marked never becomes Proven.",
  noTestStart: "Set up a test",
  oldImage: "The test of main ran in a job image from before parts, so it said nothing of them. Update the job image of its machine.",
  files: "A part with files alone shows Not started until a pull request changes one of them: an issue does not say which files it is about.",
  noPicture: "No picture yet. A test of main that keeps an image gives one, and you can add a photo.",
  parts: "The parts", partsFoot: `Under each part stands what the test of main checks. With a label and files, either is enough. At most ${PARTS_MAX} parts.`,
  partsKept: "A new name keeps the part's history. A part you remove keeps its past weeks.",
  repair: "Change what counts as repair", repairNone: "No label says that a task is repair. One that a failed test of main opened always is.",
  add: "Add a part", change: "Change", gone: "That part is not in the projects file any more, so its form is not here.",
  picture: "The picture of a week", photo: "A photo is for hardware, or for anything without a screen.", photoWaits: "A photo waits for a worker that keeps files. It is this week's picture within a minute, and gone after an hour in which no worker took it.",
  when: "When a part moves", whenFoot: "A merge alone moves nothing to Works, and pi never calls its own work proven.",
  weekNone: Object.freeze({ before: "Not known: the parts of this project were not named yet in this week.", unknown: "Not known: nobody kept this week. A worker closes each week, and one from before this release keeps no parts.", unread: "This week could not be read. It is a gap, and says nothing of what worked." }),
  quiet: "Every part kept its state.",
  short: "More tasks may have finished",
});
const W = PROJECT_PROGRESS_WORDS;
/** The ways a part moves, for the page and the docs. */
export const PART_MOVES = Object.freeze([
  ["planned", "a task of it is on the roadmap or the board"], ["building", "a run works on it, or a pull request of it is open"], ["works", "the test of main passed for it, or you marked it"],
  ["proven", "it worked for 7 days, a test in those days passed too, and nothing of it broke"], ["broke", "the test of main failed for it, or a merge of it was taken back"],
]);

const idOf = (view) => (typeof view?.query?.id === "string" ? view.query.id : null);
const declaredOf = (view) => (Array.isArray(view?.data?.snapshot?.projects?.projects) ? view.data.snapshot.projects.projects : []).find((p) => p?.id === idOf(view)) ?? null;
const operatorOf = (view) => view?.role === "operator";
/** The weeks as this reader may have them. */
export const weeksOf = (view, value = view?.data?.partWeeks ?? null) => (value === null ? { state: "unread" } : operatorOf(view) ? value : progressCounts(value));
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const formHref = (id, open, of = null) => `${hrefOf("project-progress", { id, open, ...(of === null ? {} : { of }) })}#${PARTS}`;
const rangeOf = (view) => (view.query?.range === "year" ? "year" : null);
const isYear = (got) => got.weeks.length > 10;
const fact = (term, value, more) => html`<div><dt>${term}</dt><dd><b>${value}</b>${more === null ? null : html`<small>${more}</small>`}</dd></div>`;
const at = (got, ms) => dayIn(ms, got.zone, got.now);

export const projectProgressTitle = (view) => declaredOf(view)?.name || idOf(view) || "Project";
/** Under the project's name: how many parts work, the count every page has. */
export function projectProgressHeadline(view) {
  const got = weeksOf(view);
  const tag = projectTag(idOf(view), view?.data?.snapshot ?? null);
  const last = got.weeks?.at(-1) ?? null;
  return html`${tag} ${got.state === "none" ? "no parts named yet" : last === null || last.state !== "ready" ? "what works is not known" : workText(last.work)}`;
}

// ---- where it stands ----------------------------------------------------------------------------------------------------------

/** What the page says of the test of main: nothing where it tests the parts, else why no part moves by itself. */
function testLine(view) {
  const p = declaredOf(view);
  const facts = view.data?.mainChecks;
  const rows = facts === undefined ? [] : mainRowsFor(facts, p?.members ?? []).filter((r) => !r.off);
  if (facts?.state === "unread") return null;
  if (rows.length === 0) return html`<p class="wf-sys__l">${W.noTest} ${changesOffered(view) ? link(hrefOf("trigger-add"), W.noTestStart) : null}</p>`;
  return rows.some((r) => r.tested?.partless === true) ? line(W.oldImage) : null;
}
/** The machines that answer now, or null where the registry was not read. */
/** A week in one sentence: with what was done where that is known, else what moved. */
const sayOf = (w) => w.says ?? (typeof w.moved === "string" ? `${w.moved}.` : W.quiet);
const liveOf = (view) => { const s = view.data?.snapshot; return Array.isArray(s?.hostBudgets) && !s.queue?.fleetDegraded ? new Set(s.hostBudgets.map((h) => h?.name)) : null; };
/** The first week that is known, which the count of now is held against. */
const firstKnown = (got) => got.weeks.slice(0, -1).find((w) => w.state === "ready") ?? null;
function moreText(got) {
  const [first, last] = [firstKnown(got), got.weeks.at(-1)];
  if (first === null || first.work.unread > 0 || last.work.unread > 0) return null;
  const n = last.work.works - first.work.works;
  return `${n === 0 ? "as many as" : `${Math.abs(n)} ${n > 0 ? "more" : "fewer"} than`} in the week of ${mondayText(first.week, got.now)}`;
}

/** `p-wpg-now`. */
export function progressNow(view) {
  const got = weeksOf(view);
  const p = declaredOf(view);
  if (view?.data?.snapshot?.projects?.unreadable) return card({ title: W.now, body: line(W.fileUnread) });
  if (got.state === "none") {
    const act = changesOffered(view);
    const said = act && p !== null ? partsDraftTile(view, p) : null;
    // Where a proposal is on its way or done, its own tile has the button.
    const ask = act && p !== null && (view.data?.partsDraft?.draft ?? null) === null ? partsAsk(view, p) : null;
    return card({ title: W.now, body: html`<p class="wf-say"><span>${act ? W.none : W.noneReader}</span></p>${act && view.query.open !== "add" ? html`<div class="tk__acts">${ui.btn({ href: formHref(idOf(view), "add"), kind: ["sm", "primary"], icon: "plus", label: W.start })}${ask}</div>` : null}${said}` });
  }
  const last = got.state === "ready" ? got.weeks.at(-1) : null;
  if (last === null || last.state !== "ready" || p === null) return card({ title: W.now, body: line(W.unread) });
  const before = got.weeks.at(-2) ?? null;
  const works = fact(W.works, workText(last.work).replace(/ (?:work|works)$/, ""), moreText(got));
  if (!operatorOf(view)) return card({ title: W.now, sub: "this week so far", body: html`<dl class="wac-facts">${works}${fact("Their states", countsText(got.stands), null)}</dl>${line("An operator reads which parts these are.")}` });
  const shown = got.weeks.findLast((w) => w.picture) ?? null;
  const picture = shown === null ? null : weekPicture(shown, { project: got.project, live: liveOf(view), caption: shown.week === got.now ? "This week" : `The week of ${mondayText(shown.week, got.now)}` });
  const say = html`<p class="pg-say">${sayOf(last)}</p>`;
  const took = before?.went === undefined ? null : fact("Last week", plural(before.went.all, "task"), before.went.all === 0 ? "nothing finished" : `${before.went.fresh} new, ${before.went.repair} repair`);
  const asked = before?.asked === undefined ? null : fact(W.asked, before.asked === null ? "not known" : `${plural(before.asked, "time")} last week`, last.asked === null || last.asked === undefined ? null : `${count(last.asked)} this week so far`);
  return card({ title: W.now, sub: "this week so far", body: html`${picture === null ? say : html`<div class="pg-top">${picture}<div>${say}</div></div>`}<dl class="wac-facts">${works}${took}${asked}</dl>${testLine(view)}` });
}

// ---- week by week -------------------------------------------------------------------------------------------------------------

/** Up to five pictures, the newest of each quarter of the weeks that are over and this week's: a quarter without one says so, and one nobody knows is left out. */
export function picturesShown(weeks) {
  const over = weeks.slice(0, -1);
  const size = Math.ceil(over.length / 4);
  const quarters = Array.from({ length: 4 }, (_, i) => over.slice(i * size, (i + 1) * size)).filter((q) => q.some((w) => w.state === "ready"));
  return [...quarters.map((q) => q.findLast((w) => w.picture) ?? q.findLast((w) => w.state === "ready")), weeks.at(-1)];
}
const band = ({ title, sub, cells, year, now, small }) => html`<div class="pg-r pgb"><span class="pg-n">${title}<small>${sub}</small></span><span class="pg-b${year ? " pg-b--y" : ""}">${cells}</span><span class="pg-now"><span><b>${now}</b><small>${small}</small></span></span></div>`;
const KINDS = Object.freeze([["fresh", "new", "New"], ["repair", "repair", "Repair"], ["upkeep", "upkeep", "Upkeep"], ["self", "own", "The pipeline itself"], ["none", "none", "Not sorted"]]);
const HIGH = 72;
const notKnownColumn = (w, high, on) => html`<svg class="pgb__c${on ? " pgb__c--on" : ""}" height="${high}" role="img" aria-label="Week of ${mondayText(w.week)}: not known"></svg>`;
function wentColumn(w, { most, on, year }) {
  if (w.went === undefined) return notKnownColumn(w, "96", on);
  let y = 92;
  const bars = KINDS.flatMap(([key, cls]) => {
    const n = w.went[key];
    if (!(n > 0)) return [];
    const h = (n * HIGH) / most;
    y -= h;
    return [html`<rect class="pgb__${cls}" x="14%" y="${(y + 1.2).toFixed(1)}" width="72%" height="${Math.max(1, h - 1.2).toFixed(1)}" rx="2"/>`];
  });
  const said = KINDS.filter(([key]) => w.went[key] > 0).map(([key, , words]) => `${w.went[key]} ${words.toLowerCase()}`).join(", ") || "nothing finished";
  return html`<svg class="pgb__c${on ? " pgb__c--on" : ""}" height="96" role="img" aria-label="Week of ${mondayText(w.week)}: ${said}">${year ? null : html`<text x="50%" y="${(y - 4).toFixed(0)}" text-anchor="middle">${w.went.all}</text>`}${bars}</svg>`;
}
function askedColumn(w, { most, on, year }) {
  if (w.asked === undefined || w.asked === null) return notKnownColumn(w, "64", on);
  const h = (w.asked * 44) / most;
  return html`<svg class="pgb__c${on ? " pgb__c--on" : ""}" height="64" role="img" aria-label="Week of ${mondayText(w.week)}: ${plural(w.asked, "time")}">${year ? null : html`<text x="50%" y="${(56 - h).toFixed(0)}" text-anchor="middle">${w.asked}</text>`}${w.asked === 0 ? null : html`<rect class="pgb__ask" x="30%" y="${(60 - h).toFixed(1)}" width="40%" height="${h.toFixed(1)}" rx="2"/>`}</svg>`;
}

/** What a viewer has of the weeks: a row for each, with how many parts are in each state. */
function countedWeeks(got) {
  const rows = got.weeks.map((w) => html`<tr><td>${w.week === got.now ? "This week" : mondayText(w.week, got.now)}</td><td>${w.state === "ready" ? workText(w.work) : PART_LOOKS[w.state][3]}</td><td>${w.state === "ready" ? `${countsText(w.counts)}${w.mended > 0 ? `, ${w.mended} that broke ${w.mended === 1 ? "works" : "work"} again` : ""}` : ""}</td></tr>`).reverse();
  return html`<div class="wt-wrap" role="region" aria-label="${W.weeks}" tabindex="0"><table class="wt wt--wrap"><thead><tr><th scope="col">Week of</th><th scope="col">What works</th><th scope="col">Their states</th></tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** `p-wpg-weeks`. */
export function progressWeeks(view) {
  const got = weeksOf(view);
  if (got.state !== "ready") return null;
  const year = isYear(got);
  const seg = ui.seg([{ label: "10 weeks", href: `${hrefOf("project-progress", { id: got.project })}#p-wpg-weeks`, on: !year }, { label: "A year", href: `${hrefOf("project-progress", { id: got.project, range: "year" })}#p-wpg-weeks`, on: year }], { label: "Range" });
  const sub = got.named === null ? null : got.named > got.weeks[0].fromMs ? `since ${at(got, got.named)}, when its parts were named` : null;
  if (!operatorOf(view)) return card({ title: W.weeks, sub, end: seg, body: countedWeeks(got) });
  const open = openWeek(view, got)?.week ?? null;
  const live = liveOf(view);
  const pictures = got.weeks.some((w) => w.picture) ? html`<div class="pgp">${picturesShown(got.weeks).map((w) => weekPicture(w, { project: got.project, live, caption: w.week === got.now ? "This week" : mondayText(w.week, got.now) }))}</div>` : line(W.noPicture);
  const last = got.weeks.at(-1);
  const most = Math.max(1, ...got.weeks.map((w) => w.went?.all ?? 0));
  const mostAsked = Math.max(1, ...got.weeks.map((w) => w.asked ?? 0));
  const cells = (draw, of) => got.weeks.map((w) => draw(w, { most: of, on: w.week === open, year }));
  const kinds = KINDS.filter(([key]) => key !== "none" || got.weeks.some((w) => w.went?.none > 0));
  const key = html`<p class="pg-k">${kinds.map(([, cls, words]) => html`<span><i class="pgk pgk--${cls}"></i>${words}</span>`)}</p>`;
  const took = html`<h3 class="wf-h3">${W.took}</h3>${band({ title: W.went, sub: "finished tasks", year, cells: cells(wentColumn, most), now: last.went === undefined ? "not known" : `${last.went.fresh} new of ${last.went.all}`, small: "this week so far" })}${key}${band({ title: W.asked, sub: "times", year, cells: cells(askedColumn, mostAsked), now: last.asked === undefined || last.asked === null ? "not known" : last.asked === 1 ? "Once" : plural(last.asked, "time"), small: "this week so far" })}`;
  const gap = got.weeks.some((w) => w.state === "unread") ? line(W.weekNone.unread.replace("This week", "A week").replace("It is", "That is")) : null;
  return card({ title: W.weeks, sub, end: seg, body: html`<h3 class="wf-h3 pg-h">${W.looked}</h3>${pictures}<h3 class="wf-h3">${W.works}</h3>${weeksHead(got.project, got.weeks, { on: open, now: got.now })}${partLines(got.weeks, { now: got.now, zone: got.zone, hrefFor: changesOffered(view) ? (p) => formHref(got.project, "part", p.id) : undefined })}${partsKey()}${gap}${took}` });
}

// ---- one week -----------------------------------------------------------------------------------------------------------------

/** The week the address names, else the last one that is over and known, else this one. */
export function openWeek(view, got) {
  const named = typeof view.query?.week === "string" ? got.weeks.find((w) => w.week === view.query.week) ?? null : undefined;
  if (named !== undefined) return named;
  const before = got.weeks.at(-2) ?? null;
  return before?.state === "ready" ? before : got.weeks.at(-1);
}
const pill = (tone, words) => html`<span class="wq-pill tone-${tone}">${words}</span>`;
const row = (tone, tag, title, text, act = null) => html`<li>${pill(tone, tag)}<span><b>${title}</b><small>${text}</small></span>${act}</li>`;
const mergeText = (member, n) => `${String(member ?? "").split("/").at(-1)}#${n}`;
const ROUNDS = Object.freeze(["first", "second", "third", "fourth", "fifth"]);
function brokeText(b) {
  if (b.k === "taken") return b.pull === undefined ? "A merge of it was taken back." : `${mergeText(b.member, b.pull)} was taken back.`;
  const merges = (b.merges ?? []).map((n) => mergeText(b.member, n));
  return `The test of main failed${b.line === undefined ? "" : `: ${b.line.replace(/\.$/, "")}`}.${merges.length === 0 ? "" : ` Merged before it: ${merges.join(", ")}.`}`;
}
const fixedText = (f) => (f.by !== undefined ? `${f.by} marked it as working.` : f.fix === undefined ? "The test of main passed for it again." : `With ${mergeText(f.member, f.fix)}${f.round === undefined ? "" : `, in the ${ROUNDS[f.round - 1] ?? `${f.round}th`} round`}.`);
const runOf = (step) => (typeof step.run === "string" ? ui.btn({ href: hrefOf("run", { id: step.run }), kind: ["sm", "ghost"], icon: "chev-r", label: "Its test" }) : null);

/** `p-wpg-week`: what one week was, from its record. */
export function progressWeek(view) {
  const got = weeksOf(view);
  if (got.state !== "ready" || !operatorOf(view)) return null;
  const w = openWeek(view, got);
  const range = isYear(got) ? "year" : null;
  if (w === null) return card({ title: "That week", body: line("It is not one of the weeks that are kept: a year, and this week.") });
  const i = got.weeks.indexOf(w);
  const step = (to, icon, label) => (to === undefined ? null : ui.btn({ href: weekLink(got.project, to.week, { range }), kind: ["sm", "ghost"], icon, label }));
  const end = html`<div class="tk__acts">${step(got.weeks[i - 1], "chev-l", "Earlier")}${step(got.weeks[i + 1], "chev-r", "Later")}</div>`;
  const title = w.week === got.now ? "This week" : `The week of ${mondayText(w.week, got.now)}`;
  if (w.state !== "ready") return card({ title, end, body: line(W.weekNone[w.state]) });
  const rows = [
    ...w.parts.filter((p) => p.broke !== undefined).map((p) => row("failed", "Broke", `${p.name}, on ${at(got, p.broke.at)}`, brokeText(p.broke), runOf(p.broke))),
    ...w.parts.filter((p) => p.fixed !== undefined).map((p) => row("ok", "Fixed", `${p.name} works again since ${at(got, p.fixed.at)}`, fixedText(p.fixed), runOf(p.fixed))),
    ...w.parts.filter((p) => p.moved === true && p.broke === undefined && p.fixed === undefined).map((p) => row(PART_LOOKS[p.state ?? "unread"][2] ?? "idle", PART_LOOKS[p.state ?? "unread"][3], p.name, `Since ${at(got, p.since)}${p.by === undefined ? "" : `, marked by ${p.by}`}.`)),
    ...w.parts.filter((p) => p.done > 0).map((p) => row("running", "Went on", p.name, `${plural(p.done, "task")} finished.`)),
    ...w.parts.filter((p) => p.untested !== undefined && PART_WORKS.includes(partNow(p))).map((p) => row("idle", "Not tested", p.name, p.untested.since === null ? "The test of main said nothing of it. It keeps its state." : `The test of main said nothing of it since ${at(got, p.untested.since)}. It keeps its state.`)),
    ...w.decided.map((d) => row("idle", "Decided", d.what, `${d.about} By ${d.by}, on ${at(got, d.at)}.`)),
  ];
  const picture = weekPicture(w, { project: got.project, live: liveOf(view), caption: w.week === got.now ? "The newest picture of this week" : "The last picture of that week" });
  // The reasons a task may be missing or not sorted, in the words Outcomes has for them. This page has no cost, so none of those.
  const why = KIND_SHORT.filter((word) => (w.short ?? []).includes(word) || (word === "labels-unread" && w.unsure === true));
  const short = why.length === 0 ? null : line(`${W.short}: ${why.map((word) => WEEK_WHY[word]).join("; ")}.`);
  return card({ title, end, body: html`<div class="pgw"><div>${picture}</div><div><p class="pg-say">${sayOf(w)}</p>${rows.length === 0 ? line(W.quiet) : html`<ul class="wq-lines">${rows}</ul>`}${short}</div></div>` });
}

// ---- the parts ----------------------------------------------------------------------------------------------------------------

const code = (words) => html`<span class="code">${words}</span>`;
const byText = (part) => html`${part.label === undefined ? null : html`the label ${code(part.label)}`}${part.label !== undefined && part.files !== undefined ? ", or " : null}${part.files === undefined ? null : html`files in ${part.files.map((f, i) => html`${i > 0 ? ", " : null}${code(f)}`)}`}${part.repo === undefined ? null : html`<small>in ${part.repo.replace(/^[a-z]+:/, "")} alone</small>`}${part.check === undefined ? null : html`<small>its check is ${part.check}</small>`}`;

/** The form of one part, or of a new one. The whole part is sent, so a field that is emptied goes. */
function partForm(view, part) {
  const id = idOf(view);
  const repos = (declaredOf(view)?.members ?? []).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && /^[a-z]+:/.test(m));
  const field = (label, name, control, hint) => ui.field({ label, id: `wpg-${name}`, control, hint });
  const inputOf = (name, value, rest = {}) => ui.input({ id: `wpg-${name}`, name, value: value ?? "", ...rest });
  return html`<form class="act" data-action="part-save" data-slot-to="${PARTS}" autocomplete="off">${ui.hiddenFields([["project", id], ...(part === null ? [] : [["part", part.id]])])}<div class="stack">
${field("Its name", "name", inputOf("name", part?.name, { maxlength: PART_NAME_MAX }), "What a person calls it: Checkout, Sign in.")}
${field("What the test of main checks", "test", inputOf("test", part?.test, { maxlength: PART_TEST_MAX }), "One line, which the test reads: paying with a new and a saved card.")}
${field("A task belongs to it by the label", "label", inputOf("label", part?.label), "A label of the repository, or empty.")}
${field("Or by the files its pull request changes", "files", ui.textarea({ id: "wpg-files", name: "files", value: (part?.files ?? []).join("\n"), rows: 3 }), `One path a line, at most ${PART_FILES_MAX}: src/checkout/**. ${W.files}`)}
${repos.length < 2 ? (part?.repo === undefined ? null : ui.hiddenFields([["repo", part.repo]])) : field("In one repository alone", "repo", ui.select({ id: "wpg-repo", name: "repo", value: part?.repo ?? "", options: [{ value: "", label: "Every repository of the project" }, ...repos.map((r) => ({ value: r, label: r }))] }), "Which one's test speaks for it.")}
${field("The name of its check", "check", inputOf("check", part?.check, { maxlength: PART_CHECK_MAX }), "Only where the repository's own checks test main: the check that speaks for this part, or empty.")}
<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${ui.btn({ href: `${hrefOf("project-progress", { id })}#${PARTS}`, kind: ["sm", "ghost"], label: "Close" })}</div></div></form>`;
}
/** What a person does with a part beside changing it. */
function partActs(view, part) {
  const now = weeksOf(view).weeks?.at(-1)?.parts?.find((p) => p.id === part.id) ?? null;
  const marked = now?.by !== undefined && partNow(now) === "works";
  const hidden = [["project", idOf(view)], ["part", part.id]];
  return html`<div class="tk__acts">${ui.actForm({ action: "part-mark", hidden: [...hidden, ["on", String(!marked), "json"]], label: marked ? "Take the mark back" : "Mark as working", icon: "done", slotTo: PARTS })}${ui.actForm({ action: "part-remove", hidden, label: "Take out", kind: ["sm", "ghost"], slotTo: PARTS })}</div>`;
}
function repairForm(view, repair) {
  const id = idOf(view);
  const off = (label) => html`<li>${code(label)} ${ui.actForm({ action: "project-repair", hidden: [["project", id], ["label", label], ["on", "false", "json"]], label: "Take off", kind: ["sm", "ghost"], slotTo: PARTS })}</li>`;
  return html`<h3 class="wf-h3">${W.repair}</h3>${repair.length === 0 ? line(W.repairNone) : html`<ul class="pg-lb">${repair.map(off)}</ul>`}<form class="act" data-action="project-repair" data-slot-to="${PARTS}" autocomplete="off">${ui.hiddenFields([["project", id], ["on", "true", "json"]])}<div class="stack">${ui.field({ label: "A label that says a task is repair", id: "wpg-repair", control: ui.input({ id: "wpg-repair", name: "label" }), hint: "It stands beside what a task was for, and changes no count of the Outcomes page." })}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview" })}${ui.btn({ href: `${hrefOf("project-progress", { id })}#${PARTS}`, kind: ["sm", "ghost"], label: "Close" })}</div></div></form>`;
}

/** `p-wpg-parts`. */
export function progressParts(view) {
  const p = declaredOf(view);
  if (!operatorOf(view) || p === null) return null;
  const id = idOf(view);
  const parts = partsOf(p);
  const act = changesOffered(view);
  const { open, of } = view.query;
  if (parts.length === 0 && !(act && (open === "add" || open === "proposed"))) return null;
  const repair = p.progress?.repair ?? [];
  const rows = parts.map((part) => html`<tr><td><span class="wt__t"><b>${part.name}</b><small>${part.test ?? "nothing yet"}</small></span></td><td>${byText(part)}</td>${act ? html`<td class="wt__go">${ui.btn({ href: formHref(id, "part", part.id), kind: ["sm", "ghost"], label: W.change })}</td>` : null}</tr>`);
  const table = parts.length === 0 ? null : html`<div class="wt-wrap wt-wrap--st" role="region" aria-label="${W.parts}" tabindex="0"><table class="wt wt--wrap"><thead><tr><th scope="col">Part</th><th scope="col">A task belongs to it by</th>${act ? html`<th scope="col"><span class="sr">What you can do</span></th>` : null}</tr></thead><tbody>${rows}</tbody></table></div>`;
  const repairLine = repair.length === 0 ? line(W.repairNone) : html`<p class="wf-sys__l">A task with the label ${repair.map((label, i) => html`${i === 0 ? null : i === repair.length - 1 ? " or " : ", "}${code(label)}`)} is repair, and so is one that a failed test of main opened.</p>`;
  const part = open === "part" ? parts.find((x) => x.id === of) ?? null : null;
  const form = !act || open === undefined ? null
    : open === "add" ? (parts.length >= PARTS_MAX ? line(`A project has at most ${PARTS_MAX} parts. Take one out first.`) : html`<h3 class="wf-h3">${W.add}</h3>${partForm(view, null)}`)
      : open === "repair" ? repairForm(view, repair)
        : open === "proposed" ? proposedForm(view, p)
        : part === null ? line(W.gone) : html`<h3 class="wf-h3">${W.change} ${part.name}</h3>${partForm(view, part)}${partActs(view, part)}`;
  // Under a form that adds parts a second button that adds one reads as its last step.
  const filling = proposedOpen(view);
  const acts = !act ? null : html`<div class="tk__acts">${parts.length >= PARTS_MAX || open === "add" || filling ? null : ui.btn({ href: formHref(id, "add"), kind: ["sm"], icon: "plus", label: W.add })}${parts.length === 0 || (view.data?.partsDraft?.draft ?? null) !== null ? null : partsAsk(view, p)}</div>`;
  return card({ title: `${W.parts} of ${id}`, sub: act ? "yours to name" : null, body: html`${table}${parts.length === 0 || !act ? null : partsDraftTile(view, p)}${form}${acts}${line(W.partsFoot)}${line(W.partsKept)}${repairLine}${act && open !== "repair" && parts.length > 0 ? html`<div class="tk__acts">${ui.btn({ href: formHref(id, "repair"), kind: ["sm", "ghost"], label: W.repair })}</div>` : null}` });
}

// ---- the picture, and when a part moves ---------------------------------------------------------------------------------------

/** `p-wpg-pic`. */
export function progressPicture(view) {
  const got = weeksOf(view);
  if (got.state !== "ready" || !operatorOf(view)) return null;
  const last = got.weeks.findLast((w) => w.picture)?.picture ?? null;
  const from = last === null ? "none yet" : last.by !== undefined ? `a photo ${last.by} added` : html`${last.name}, kept by ${last.what ?? "a test of main"}`;
  const pairs = [["From", from], ["Which one", "the newest of the week: the image called screen, or else the first by its name"], ["Kept", `a year, at most 1 MB each${last === null ? "" : `, on ${last.host}`}`]];
  const add = !changesOffered(view) ? null : html`<div class="field td-photo" data-week-photo="${got.project}"><label for="wpg-photo">Add a photo</label><input id="wpg-photo" class="input" type="file" accept="image/*"><p class="field__hint" role="status">${got.waits === true ? W.photoWaits : W.photo}</p></div>`;
  return card({ title: W.picture, body: html`<dl class="wf-props">${pairs.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${add}` });
}

/** `p-wpg-when`. */
export function progressWhen(view) {
  if (weeksOf(view).state !== "ready") return null;
  const rows = PART_MOVES.map(([state, words]) => html`<tr><td class="${toneOf(state).trim()}"><b>${PART_LOOKS[state][3]}</b></td><td>${operatorOf(view) ? words : words.replace("you marked it", "a person marked it")}</td></tr>`);
  return card({ title: W.when, body: html`<div class="wt-wrap" role="region" aria-label="${W.when}" tabindex="0"><table class="wt wt--wrap"><thead><tr><th scope="col">It becomes</th><th scope="col">When</th></tr></thead><tbody>${rows}</tbody></table></div>${line(W.whenFoot)}` });
}

export const PROJECT_PROGRESS_PANELS = Object.freeze([["p-wpg-now", progressNow], ["p-wpg-weeks", progressWeeks], ["p-wpg-week", progressWeek], [PARTS, progressParts], ["p-wpg-pic", progressPicture], ["p-wpg-when", progressWhen]]);
export const PROJECT_PROGRESS_LAYOUT = Object.freeze(["p-wpg-now", "p-wpg-weeks", "p-wpg-week", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: [PARTS] }, { cls: "wf-stack", items: ["p-wpg-pic", "p-wpg-when"] }] }]);

// ---- in short, on the other pages ---------------------------------------------------------------------------------------------

/** `p-wp-progress`, on the project's Overview: its lines over 10 weeks, the newest picture and the sentence of this week. */
export function overviewProgress(view) {
  const got = weeksOf(view);
  if (view?.data?.partWeeks === undefined) return null;
  const id = idOf(view);
  const end = html`<a class="link" href="${hrefOf("project-progress", { id })}">Progress</a>`;
  if (got.state === "none") return card({ title: W.works, body: html`<p class="wf-sys__l">No parts named yet.${changesOffered(view) ? html` ${link(formHref(id, "add"), "Name them")}` : null}</p>` });
  const last = got.state === "ready" ? got.weeks.at(-1) : null;
  if (last === null || last.state !== "ready") return card({ title: W.works, end, body: line(W.unread) });
  if (!operatorOf(view)) return card({ title: W.works, sub: workText(last.work), end, body: line(`${countsText(got.stands)}.`) });
  const shown = got.weeks.findLast((w) => w.picture) ?? null;
  const say = html`<p class="pg-say">${sayOf(last)}</p>`;
  return card({
    title: W.works, sub: workText(last.work), end,
    body: html`${shown === null ? say : html`<div class="pg-top">${weekPicture(shown, { project: id, live: liveOf(view), caption: shown.week === got.now ? "This week" : `The week of ${mondayText(shown.week, got.now)}` })}<div>${say}</div></div>`}${weeksHead(id, got.weeks, { small: true, now: got.now })}${partLines(got.weeks, { small: true, now: got.now, zone: got.zone })}${partsKey()}`,
  });
}
