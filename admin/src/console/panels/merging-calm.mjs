/**
 * An automation's Merging tab (issue #1710, the WorkMergingCalm card): what may pi merge by itself, and did it choose as you did?
 *
 *   p-wmgc-states  only what is so now and a person should know: stopped, a merge that went wrong, a branch that is not ready;
 *   p-wmgc-may     a line a class: what it is about, how it stands, its newest ten as marks, and its switch;
 *   p-wmgc-did     the newest decisions, each beside what the person did, and every one behind the last line;
 *   p-wmgc-floor   what no grant ever merges;   p-wmgc-rev   the reviewer;
 *   p-wmgc-rest    who may change this, the grant in the file, how a decision counts, and what merging stands on.
 *
 * THE SWITCHES ONLY SPARE A PRESS THAT DOES NOTHING: the gate holds a class to its bar itself, whatever a page offers. An agent token
 * reads the mode and the counts: its copy names no path, no reason and no person's decision, so no line is drawn that would need one.
 */
import { GRANT_SHADOW_ONLY } from "@edgehero/pi-dispatch/merge-grant";
import { SHADOW_BAR } from "@edgehero/pi-dispatch/shadow-bar";
import { MERGE_FLOOR_LINES, MERGE_GATE_FACT_WORDS, MERGE_GATE_REASON_WORDS } from "../../merge-gate-view.mjs";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { poolTitleOf } from "../pool-mix.mjs";
import { AUTOMATION_WORDS, automationOf, automationTabHref, grantOf, mayGrant, noRowCard, opensNoPullRequest, props, tile, wfCard } from "./automation-page.mjs";
import { classesTable, countsCell, floorForm, grantBadge, grantNow, ownFloor, reviewAnswers, togetherText, whoList } from "./automation-merging.mjs";
import { changesOffered, count, exactTimeHtml, plural } from "./common.mjs";
import { opens, opensAtEnd, opensLine } from "./project-parts.mjs";
import { runMark } from "./run-marks.mjs";
import { settingLines } from "./setting-lines.mjs";

/** The tab's own words, for the ledger, the docs and the tests. */
export const MERGING_PAGE_WORDS = Object.freeze({
  may: "What pi may merge",
  change: "Change classes",
  changeGrant: "Change the grant",
  foot: "A change counts as its riskiest file.",
  each: "What each needs",
  did: "Did it choose as you did?",
  didOther: "Did it choose as a person did?",
  every: "Every decision",
  floor: "Never by pi",
  floorSub: "on every automation",
  floorAll: "What each is",
  reviewer: "The reviewer",
  answers: "What it answers",
  states: "Around a grant",
  who: "Who may change this",
  whoSub: "a person, and only at the bar",
  grant: "The grant in the file",
  grantSub: "triggers.json",
  counts: "How a decision counts",
  countsSub: "read back after a day and a week",
  stands: "What merging stands on",
  stop: "Stop all merging",
});

const agentOf = (view) => view?.role === "agent";
const you = (view) => view?.role === "operator";
const span = (text) => html`<span class="code">${text}</span>`;
const upper = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const icon = (name) => ui.icon(name, { size: "sm" });
const kindOf = (t) => t.forge ?? t.runKind;

// ---- what a class is about, in words -------------------------------------------------------------------------------------------

/** The most places or files a line names before it counts the rest: a class may hold 64 globs, and its table has each of them. */
const NAMED = 3;
const some = (words) => (words.length <= NAMED ? listed(words) : `${words.slice(0, NAMED).join(", ")} and ${words.length - NAMED} more`);
/** The place a glob is about, its last whole part (`src/billing/**` is billing), or null where it names none (`**\/*.md`). */
const placeOf = (glob) => glob.split("/").filter((part) => part !== "" && !part.includes("*")).at(-1) ?? null;
const placesOf = (globs) => [...new Set(globs.map(placeOf).filter((place) => place !== null))];
/** A glob as a person says it: every file of one ending is "every .md". */
const globSaid = (glob) => { const m = /^(?:\*\*\/)?\*(\.[A-Za-z0-9.]+)$/.exec(glob); return m === null ? glob : `every ${m[1]}`; };

/**
 * What each class of a grant is called on this page: its own places (`docs`), or for the rest, those the grant covers that no class took.
 * `{ low, normal, person }`, a class the grant does not sort null, each without a capital so a line can hold it.
 */
export function classNames(g) {
  const low = g.classes?.low ?? null;
  const person = g.classes?.person ?? [];
  const named = (globs) => some(placesOf(globs).length > 0 ? placesOf(globs) : globs.map(globSaid));
  const sorted = low !== null || person.length > 0;
  const rest = placesOf((g.paths ?? []).filter((p) => !(low ?? []).includes(p) && !person.includes(p)));
  return {
    low: low === null ? null : named(low),
    normal: !sorted ? named(g.paths ?? []) : rest.length === 0 ? "everything else" : `the rest of ${some(rest)}`,
    person: person.length === 0 ? null : named(person),
  };
}

// ---- how a class stands ----------------------------------------------------------------------------------------------------------

/** How a class stands now: `[its line's look, its words]`. A class that asks to merge and may not yet is in shadow, and says why. */
function standsOf(view, g, cls, { only, record }) {
  const merges = you(view) ? "you merge" : "a person merges";
  if (g.modes?.[cls] !== "merge") return ["wait", `In shadow: ${merges}`];
  if (only) return ["wait", `In shadow on this forge: ${merges}`];
  if (record === null || record.unread) return ["wait", "pi merges it, if its record allows it"];
  return record.before || record.classes[cls].met ? ["ok", "pi merges it"] : ["wait", `In shadow until its bar: ${merges}`];
}

/** Its newest ten as marks, the oldest first and what is still to come last, with what they come to in words. */
function recordHtml(view, r, { opens: waits }) {
  const as = you(view) ? "as you chose" : "as a person chose";
  const left = SHADOW_BAR.compared - r.compared;
  const wrong = r.compared - r.same;
  const said = r.compared === 0
    ? `none compared yet: ${SHADOW_BAR.compared} ${waits ? "open it" : "are the bar"}`
    : r.met ? `${r.same} of the last ${r.compared} ${as}`
      : `${r.same} of the last ${r.compared}. ${left > 0 && wrong <= SHADOW_BAR.compared - SHADOW_BAR.same ? `${left} more ${left === 1 ? "decision opens" : "decisions open"} it` : `It takes ${SHADOW_BAR.same} of ${SHADOW_BAR.compared}`}`;
  const marks = [...[...(r.marks ?? [])].reverse().map((same) => (same ? "ok" : "no")), ...Array.from({ length: left }, () => "to")];
  return html`<span class="mrd" role="img" aria-label="${`${r.same} of the last ${r.compared} ${as}, ${left} to come`}">${marks.map((mark) => html`<i class="${`mrd-${mark}`}"></i>`)}</span><small>${said}</small>`;
}

/** A class's switch: Back to shadow where it asks to merge, Turn shadow off where its record is at the bar, else that one closed. */
function switchOf(press, g, cls, { only, record }) {
  if (press === null) return null;
  const hidden = [["index", press.index, "int"], ["pageDigest", press.pageDigest], ["class", cls]];
  if (g.modes?.[cls] === "merge") return ui.actForm({ action: "merge-grant-shadow", hidden, label: "Back to shadow", kind: ["sm"], icon: "pause" });
  if (only) return null;
  if (record?.classes?.[cls]?.met === true) return ui.actForm({ action: "merge-grant-on", hidden, label: "Turn shadow off", kind: ["sm", "danger"] });
  return ui.btn({ kind: ["sm"], label: "Turn shadow off", disabled: true });
}

/** What the tab reads of a grant, once: what each panel below draws. Null with no grant, or on an agent's copy, which holds no path. */
function gateOf(view) {
  const g = grantOf(view);
  if (g === null || agentOf(view) || !Array.isArray(g.paths)) return null;
  const t = automationOf(view);
  const kind = kindOf(t);
  return {
    grant: g, kind, only: Object.hasOwn(GRANT_SHADOW_ONLY, kind), record: view.data?.mergeRecord ?? null, names: classNames(g),
    decisions: view.data?.mergeGateJournal?.decisions ?? [], press: mayGrant(view) ? { index: view.query.index, pageDigest: view.data.triggerGets.pageDigest } : null,
  };
}
const changeBtn = (view, label) => (mayGrant(view) ? ui.btn({ kind: ["sm"], icon: "edit", label, href: `${automationTabHref(view, "trigger-edit")}#wae-merging` }) : null);

/** `p-wmgc-may`: a line a class. With no grant, what that means and where a person writes one. */
export function mergingMay(view) {
  const W = MERGING_PAGE_WORDS;
  const t = automationOf(view);
  if (t === null) return noRowCard(view);
  const g = grantOf(view);
  const head = { title: W.may, help: AUTOMATION_WORDS.grantHelp };
  if (g === null) {
    const why = opensNoPullRequest(t)
      ? `${t.type === "after_merge" ? "It opens no pull request" : upper(AUTOMATION_WORDS.mergeNotHere)}: a merge grant covers the pull requests a job on a repository opens.`
      : `${you(view) ? "You merge" : "A person merges"} each pull request it opens, on the forge. A grant lets pi merge them under conditions it checks itself, and starts in shadow.`;
    return wfCard({ ...head, end: opensNoPullRequest(t) ? null : changeBtn(view, "Write a grant"), body: html`<p class="wf-say"><span><b>${AUTOMATION_WORDS.grantNone}.</b> ${why}</span></p>` });
  }
  const m = gateOf(view);
  if (m === null) return wfCard({ ...head, body: props([["Mode", grantBadge(grantNow(g, { kind: kindOf(t), record: view.data?.mergeRecord ?? null }))], ["Covers", Array.isArray(g.from) ? g.from.join(", ") : "not in an agent's read"]]) });
  const needs = g.review ? "once the reviewer approves" : "once its checks pass";
  const line = (cls, about) => {
    const [look, words] = standsOf(view, g, cls, m);
    const r = m.record === null || m.record.unread ? null : m.record.classes[cls];
    return html`<li${look === "ok" ? html` class="mrg--ok"` : null}><div class="mrg-n"><b>${upper(m.names[cls])}</b><small>${about}</small></div><div class="mrg-s"><b>${words}</b>${r === null ? html`<small>its record is not known now</small>` : recordHtml(view, r, { opens: g.modes?.[cls] !== "merge" })}</div><div class="mrg-b">${switchOf(m.press, g, cls, m)}</div></li>`;
  };
  const files = (globs) => some(globs.map(globSaid));
  const sorted = m.names.low !== null || m.names.person !== null;
  const lines = [
    m.names.low === null ? null : line("low", files(g.classes.low)),
    line("normal", sorted ? needs : `${files(g.paths)}, ${needs}`),
    m.names.person === null ? null : html`<li><div class="mrg-n"><b>${upper(m.names.person)}</b><small>${files(g.classes.person)}</small></div><div class="mrg-s"><b>${you(view) ? "Always yours" : "Always a person's"}</b><small>no review is bought for it</small></div><div class="mrg-b"></div></li>`,
  ];
  return wfCard({ ...head, end: changeBtn(view, W.change), body: html`<ul class="mrg">${lines}</ul>${note(W.foot)}<details class="cl-f" id="wmgc-each" data-live-fold><summary class="cl-more">${W.each}</summary>${classesTable(m)}</details>` });
}

// ---- did it choose as you did ----------------------------------------------------------------------------------------------------

const DID_SHOWN = 4;
const ruleOfClass = (d) => d.facts?.files?.class ?? (d.facts?.files === undefined ? "" : "normal");
const numberOf = (d) => (Number.isSafeInteger(d.pullRequest) ? d.pullRequest : Number.isSafeInteger(d.pullRequest?.number) ? d.pullRequest.number : null);

/** What the gate did with a pull request, in a cell: waits, would merge, merged, or left with its reason's word. */
function gateCell(d, said = null) {
  if (d.outcome === "waiting") return waitsFor(d);
  if (d.outcome === "would-merge") return "would merge";
  if (d.outcome === "merged") return "merged it";
  return html`left: ${span(d.reason ?? "unknown")}${typeof said === "string" ? html`, "${said}"` : null}`;
}
const waitsFor = (d) => (d.facts?.set !== undefined ? "waits for its other parts" : d.facts?.main !== undefined ? "waits for main" : d.facts?.checks === "pending" ? "waits for checks" : "waits");

/** What a person did, against it: merged it, closed it, or nothing yet. */
function personCell(d, viewer) {
  const p = d.agreement?.person;
  const who = viewer ? "a person " : "";
  if (d.outcome === "waiting" || d.outcome === "merged") return null;
  if (p === "merged") return `${who}merged it${d.outcome === "would-merge" ? ": agreed" : ""}`;
  if (p === "closed") return `${who}closed it${d.outcome === "left" ? ": agreed" : ""}`;
  if (p === "moved") return "merged at another head";
  return "not merged yet";
}

/** One decision as a line: `[its mark, what it did, what became of it]`. What nobody decided yet has a clock, never a tick. */
function didOf(view, d, record) {
  const pr = numberOf(d);
  const what = pr === null ? d.runId ?? "a pull request" : `#${pr}`;
  const who = you(view) ? "you" : "a person";
  if (d.outcome === "waiting") return [icon("clock"), `Looks at ${what}`, waitsFor(d)];
  if (d.outcome === "merged") {
    const went = ["low", "normal"].some((cls) => record?.classes?.[cls]?.wrong?.includes(d.runId));
    const held = ["low", "normal"].some((cls) => record?.classes?.[cls]?.counted?.includes(d.runId));
    return went ? [ui.mark("fix"), `Merged ${what}`, "it did not hold"] : held ? [runMark("done"), `Merged ${what}`, "it stands"] : [icon("clock"), `Merged ${what}`, "read back in a week"];
  }
  const p = d.agreement?.person;
  if (p === "merged") return [runMark("done"), `Would merge ${what}`, `${who} did too`];
  if (p === "closed") return [ui.mark("fix"), `Would merge ${what}`, `${who} closed it`];
  return [icon("clock"), `Would merge ${what}`, p === "moved" ? "merged at another head" : "still open"];
}

/** `p-wmgc-did`: the newest it judged, each beside what the person did; what it left to one, and every decision, behind the last line. */
export function mergingDid(view) {
  const W = MERGING_PAGE_WORDS;
  const g = grantOf(view);
  if (g === null) return null;
  const title = you(view) ? W.did : W.didOther;
  const journal = view.data?.mergeGateJournal ?? null;
  // The journal is read for the grant the snapshot names: with no snapshot it was not read, which is not that none went through.
  if (journal?.unread || (journal === null && (view.data?.snapshot ?? null) === null)) return wfCard({ title, body: html`<p class="wf-say tone-attention">${ui.mark("fix")}<span>${AUTOMATION_WORDS.decisionsUnread}</span></p>` });
  const c = journal?.counts ?? null;
  if (c === null || c.wouldMerge + (c.merged ?? 0) + c.left + c.waiting === 0) return wfCard({ title, body: html`<p class="wf-say"><span>No run of it has been through the gate yet.</span></p>` });
  const who = you(view) ? "you" : "a person";
  const record = view.data?.mergeRecord ?? null;
  const all = agentOf(view) ? [] : journal.decisions ?? [];
  const chose = all.filter((d) => d.outcome !== "left");
  const names = gateOf(view)?.names ?? {};
  const about = (d) => { const said = names[ruleOfClass(d)] ?? null; return [said, d.outcome === "would-merge" ? "in shadow" : null].filter((w) => w !== null).join(", "); };
  const line = (d) => {
    const [mark, did, became] = didOf(view, d, record);
    const inner = html`${mark}<span class="rn-t"><b>${did}</b><small>${about(d)}</small></span><span class="rn-a">${became}</span>`;
    return html`<li>${typeof d.runId === "string" ? html`<a href="${hrefOf("run", { id: d.runId })}">${inner}</a>` : html`<a>${inner}</a>`}</li>`;
  };
  // The counts of every decision of the journal, where the lines hold the newest: an agent token reads these and no line.
  const totals = [`${count(c.wouldMerge)} it would merge`, (c.merged ?? 0) > 0 ? `${count(c.merged)} it merged` : null, `${count(c.agreed)} of the ${count(c.agreed + c.disagreed)} decided as ${who} did`, `${count(c.left)} left to ${who}`, `${count(c.waiting)} waiting`].filter((w) => w !== null).join(", ");
  const rows = all.slice(0, 10).map((d) => {
    const pr = numberOf(d);
    const run = typeof d.runId === "string" ? html`<a class="link" href="${hrefOf("run", { id: d.runId })}">${pr === null ? d.runId : `#${pr}`}</a>` : pr === null ? "-" : `#${pr}`;
    return html`<tr><td>${run}</td><td>${ruleOfClass(d)}</td><td>${gateCell(d, you(view) ? view.data?.mergeNotes?.[d.runId] : null)}</td><td>${personCell(d, !you(view))}</td><td>${countsCell(d, record)}</td></tr>`;
  });
  const table = rows.length === 0 ? null : html`<div class="wt-wrap" role="region" aria-label="${W.every}" tabindex="0"><table class="wt"><thead><tr><th scope="col">Pull request</th><th scope="col">Class</th><th scope="col">The gate</th><th scope="col">${you(view) ? "You" : "A person"}</th><th scope="col">Counts</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  const body = html`${chose.length === 0 ? html`<p class="wf-say"><span>${agentOf(view) ? `${upper(totals)}.` : "It has judged none it could merge."}</span></p>` : html`<ul class="rn mrg-d">${chose.slice(0, DID_SHOWN).map(line)}</ul>`}${table === null ? null : html`<details class="cl-f" id="wmgc-every" data-live-fold><summary class="cl-more">${c.left > 0 ? `${count(c.left)} it left to ${who}` : W.every}</summary>${note(`${upper(totals)}.`)}${table}${note(AUTOMATION_WORDS.decisionsFoot)}</details>`}`;
  return wfCard({ title, body });
}

// ---- never by pi, and the reviewer -----------------------------------------------------------------------------------------------

/** What each line of the gate's floor (`MERGE_FLOOR_LINES`) is in a word or two, in its order, and its icon in the full list. */
export const FLOOR_SHORT = Object.freeze([[["what every job loads"], "shield"], [["CI and review rules"], "git"], [["renames", "binary files"], "layers"]]);
const FLOOR_OWN_SHOWN = 4;

/** `p-wmgc-floor`: what no grant merges, in a word each; what each is, and this deployment's own part, opened from it. */
export function mergingFloor(view) {
  const W = MERGING_PAGE_WORDS;
  const g = grantOf(view);
  if (g === null) return null;
  const own = view.data?.mergeFloor;
  const mine = agentOf(view) || !Array.isArray(own) ? [] : own;
  const chips = [...FLOOR_SHORT.flatMap(([words]) => words), ...(g.allowManifests ? [] : ["manifests and lockfiles"]), ...mine.slice(0, FLOOR_OWN_SHOWN), ...(mine.length > FLOOR_OWN_SHOWN ? [`${mine.length - FLOOR_OWN_SHOWN} more`] : [])];
  const lines = MERGE_FLOOR_LINES.map((text, i) => {
    const at = text.indexOf(": ");
    return [FLOOR_SHORT[i]?.[1] ?? "shield", at < 0 ? text : text.slice(0, at), at < 0 ? "git counts no lines for them" : text.slice(at + 2)];
  });
  if (!g.allowManifests) lines.push(["box", "Manifests and lockfiles", "package.json, package-lock.json and their kind, unless the grant allows them"]);
  const unread = !agentOf(view) && !Array.isArray(own);
  return wfCard({
    title: W.floor, sub: W.floorSub, help: AUTOMATION_WORDS.floorHelp,
    body: html`<p class="mrf">${chips.map((chip) => html`<span>${chip}</span>`)}</p>${unread ? note("This deployment's own part is not known now.") : null}${mayGrant(view) ? opens("wmgc-add", html`${icon("plus")}Add to the floor`, floorForm()) : null}${opensAtEnd("wmgc-floorall", W.floorAll, html`<ul class="wf-next">${lines.map(([glyph, b, small]) => html`<li>${icon(glyph)}<span><b>${b}</b><small>${small}</small></span></li>`)}</ul>${agentOf(view) ? null : props([["This deployment's", Array.isArray(own) ? ownFloor(own) : "not known now"]])}${note(AUTOMATION_WORDS.floorOwnFoot)}`)}`,
  });
}

/** `p-wmgc-rev`: the second agent in three lines, each to its setting; what it may answer, opened from it. */
export function mergingReviewer(view) {
  const W = MERGING_PAGE_WORDS;
  const m = gateOf(view);
  if (m === null) return null;
  const r = m.grant.review;
  if (!r) return wfCard({ title: W.reviewer, body: html`<p class="wf-say"><span>None: the checks and the paths decide alone.</span></p>` });
  const href = you(view) ? `${automationTabHref(view, "trigger-edit")}#wae-merging` : null;
  return wfCard({
    title: W.reviewer,
    body: html`${settingLines([
      { name: "Reads with", value: `the skill ${r.flow}`, href },
      { name: "At most", value: r.maxCostUsd ? `$${r.maxCostUsd} a review` : "the automation's own cap", own: Boolean(r.maxCostUsd), href },
      { name: "Its model", value: typeof r.pool === "string" ? `from ${poolTitleOf(r.pool)}` : "as the automation", own: typeof r.pool === "string", href },
    ])}${opensAtEnd("wmgc-answers", W.answers, reviewAnswers(r))}`,
  });
}

// ---- around a grant, and the rest ------------------------------------------------------------------------------------------------

/** The branch's word, from the newest decision whose gate read it. Issue #1571: `last-push` is of one pull request, so the branch itself is ready. */
function branchOf(view) {
  const word = (view.data?.mergeGateJournal?.decisions ?? []).map((d) => (d?.facts?.branch === "last-push" ? "ready" : d?.facts?.branch)).find((w) => typeof w === "string") ?? null;
  return { word, ready: word === "ready", short: word !== null && word !== "ready" && word !== "unknown" };
}
const whereOf = (t) => (typeof t.repository === "string" ? `${t.repository}'s default branch` : "Its default branch");

/** `p-wmgc-states`: what is so of merging now, on top since a person should know it; null where nothing is. */
export function mergingStates(view) {
  const W = AUTOMATION_WORDS;
  const t = automationOf(view);
  if (t === null) return null;
  const m = gateOf(view);
  const stop = view.data?.mergeGateStop ?? null;
  const tiles = [];
  if (stop?.unreadable) tiles.push(tile("Not known whether it is stopped", W.stopUnread, ui.mark("fix")));
  else if (stop?.row) {
    const by = typeof stop.row.by === "string" && stop.row.by !== "" ? ` by ${stop.row.by}` : "";
    const resume = changesOffered(view) && you(view) ? html`<div class="tk__acts">${ui.actForm({ action: "merge-gate-resume", hidden: [], label: "Resume merging", kind: ["sm", "primary"], icon: "play" })}</div>` : null;
    tiles.push(tile(W.stoppedTitle, html`Stopped${by}${Number.isFinite(stop.row.at) ? html` at ${exactTimeHtml(stop.row.at)}` : null}. pi merges nothing and buys no review until a person resumes it.`, ui.mark("fix"), resume));
  }
  if (m !== null) {
    const { grant: g, record, names } = m;
    if (record === null || record.unread) tiles.push(tile("Its record is not known", "Valkey did not answer, so how its classes stand is not known. pi then merges nothing.", ui.mark("fix")));
    const wrong = ["low", "normal"].flatMap((cls) => (record?.classes?.[cls]?.wrong ?? []).map((run) => ({ cls, run })));
    for (const { cls, run } of wrong) {
      const d = m.decisions.find((x) => x?.runId === run);
      const pr = d === undefined ? null : numberOf(d);
      tiles.push(tile("A merge went wrong", html`<a class="link" href="${hrefOf("run", { id: run })}">${pr === null ? run : `#${pr}`}</a>, merged as ${names[cls] ?? cls}, was taken back or broke the default branch. It counts against that class.`, ui.mark("fix")));
    }
    const b = branchOf(view);
    if (b.short) tiles.push(tile(`${whereOf(t)} is not ready`, html`${MERGE_GATE_FACT_WORDS.branch[b.word] ?? MERGE_GATE_REASON_WORDS["branch-not-ready"]}. Every pull request is left as ${span("branch-not-ready")}, whatever it touches. Change the branch's rules on the forge, or merge yourself.`, ui.mark("fix")));
    if (record?.before === true && g.mode === "merge") tiles.push(tile("Merging from before the bar", "This grant merged before there was a bar. It goes on until its next edit, or until you put it back in shadow."));
    if (m.only) tiles.push(tile("Shadow only on this forge", `Every class stays in shadow here until merging on it is measured (${GRANT_SHADOW_ONLY[m.kind]}). A person merges.`));
  }
  return tiles.length === 0 ? null : wfCard({ title: MERGING_PAGE_WORDS.states, body: html`<div class="stts">${tiles}</div>` });
}

/** Stop all merging, in the head of the tab: every automation's, on every worker, so it stands in sight. Not where it is stopped or not known. */
export function mergingStop(view) {
  const s = view.data?.mergeGateStop ?? null;
  if (automationOf(view) === null || s === null || s.unreadable || s.row || !changesOffered(view)) return null;
  return ui.actForm({ action: "merge-gate-stop", hidden: [], label: MERGING_PAGE_WORDS.stop, kind: ["sm", "ghost"], icon: "pause" });
}

/** The branch rules the gate stands on, each with its word from the newest decision that read the branch. */
const BRANCH_RULES = Object.freeze([
  ["A merge identity", "a second App, or a second account, that no job holds"],
  ["One approving review", "which only that identity gives"],
  ["Old approvals dropped on a push", "so it approves what it read"],
  ["The checks its default branch names", "all required"],
  ["No code owner's review asked for", "the identity is no code owner, so a branch that asks for one is not ready"],
]);

/** What a doctor check's word is of a merge identity, by its id: set, none, or a check this build does not know. */
const IDENTITY_UNSAID = "not in its last doctor run";
/**
 * Doctor's word on each worker's merge identity, by its named checks (`merge.identity`, `merge.identity-none`, issue #1359):
 * `{ host, state, label }`, `state` `set`, `none`, `refused`, or null where its published run says neither (a doctor of an
 * earlier release). Null where doctor's results were not read.
 */
function identityRows(view) {
  const doctor = view?.data?.snapshot?.doctor;
  if (!Array.isArray(doctor?.hosts)) return null;
  return doctor.hosts.filter((h) => typeof h?.name === "string").map((h) => {
    const checks = Array.isArray(h.checks) ? h.checks : [];
    const set = checks.find((c) => c?.id === "merge.identity") ?? null;
    const none = checks.find((c) => c?.id === "merge.identity-none") ?? null;
    const state = set !== null ? (set.level === "ok" ? "set" : "refused") : none !== null ? "none" : null;
    return { host: h.name, state, label: (set ?? none)?.label ?? null };
  });
}
/** Doctor's merge identity per worker. For a GitHub grant alone: the named lines are the GitHub identity's, and a Forgejo grant's token has none. */
function identityHtml(view) {
  const rows = identityRows(view);
  if (rows === null) return note("Doctor's results could not be read, so whether each worker has a merge identity is not known.");
  if (rows.length === 0) return note("No worker has published a doctor run yet, so whether each has a merge identity is not known.");
  const said = (r) => (r.state === "none" ? html`none. Its runs are left as ${span("merge-identity-missing")}` : r.state === "set" ? "merge identity set" : r.state === "refused" ? r.label ?? "refused: the worker refuses to start" : IDENTITY_UNSAID);
  return html`<h3 class="wf-h4">${AUTOMATION_WORDS.identityTitle}</h3><ul class="wf-next">${rows.map((r) => html`<li>${r.state === "set" ? runMark("done") : r.state === null ? ui.mark() : ui.mark("fix")}<span><b>${r.host}</b><small>${said(r)}</small></span></li>`)}</ul>`;
}

/** The grant as the file holds it, its paths and classes, with the facts no line of the page has, and the presses that are of the whole grant. */
function grantHtml(view, m) {
  const t = automationOf(view);
  const g = m.grant;
  const hidden = m.press === null ? [] : [["index", m.press.index, "int"], ["pageDigest", m.press.pageDigest]];
  // Issue #1315: a class goes back by its own line; here the whole grant goes back at once, where more than one class merges.
  const back = m.press !== null && Object.values(g.modes ?? {}).filter((mode) => mode === "merge").length > 1 ? ui.actForm({ action: "merge-grant-shadow", hidden, label: "Every class back to shadow", kind: ["sm"], icon: "pause" }) : null;
  // Issue #1319: the switch for a change that spans repositories. A schedule's run has no issue, so no change of its own to be a part of.
  const parts = m.press !== null && t.type !== "cron" ? ui.actForm({ action: "trigger-run-set", hidden: [...hidden, ["key", "mergeGrant"], ["together", g.together === true ? "false" : "true", "json"]], label: g.together === true ? "Let each part merge by itself" : "Merge its parts together", kind: ["sm", "ghost"] }) : null;
  const covers = (Array.isArray(g.from) ? g.from : []).map((k) => (k === "cron" ? "runs its schedule starts" : k === "label" ? "runs its label starts" : k === "issue" ? "runs an issue starts" : `${k} runs`));
  const modes = g.modes ?? {};
  const held = { paths: g.paths, ...(g.review ? { review: { flow: g.review.flow, ...(g.review.maxCostUsd ? { maxCostUsd: g.review.maxCostUsd } : {}), ...(typeof g.review.pool === "string" ? { pool: g.review.pool } : {}) } } : {}), ...(g.classes?.low || g.classes?.person ? { classes: { ...(g.classes.low ? { low: g.classes.low } : {}), ...(g.classes.person?.length > 0 ? { person: g.classes.person } : {}) } } : {}), mode: Object.keys(modes).length > 1 ? modes : g.mode };
  return html`${props([
    ["Covers", covers.length > 0 ? listed(covers) : "not said"],
    ["At most", `${plural(g.maxFiles, "file")} and ${plural(g.maxLines, "line")}`],
    ["Manifests and lockfiles", g.allowManifests ? "allowed by this grant" : "never: on the floor"],
    ["Across repositories", togetherText(g)],
    ["Merges with", g.method ? `the method ${g.method}` : "the repository's default"],
    ["Waits for checks", `up to ${plural(g.checksWaitMinutes, "minute")}`],
  ])}<pre class="sk-yaml" tabindex="0" aria-label="The grant, as the file holds it"><code>${JSON.stringify(held, null, 2)}</code></pre>${back === null && parts === null && m.press === null ? null : html`<div class="tk__acts">${changeBtn(view, MERGING_PAGE_WORDS.changeGrant)}${back}${parts}</div>`}${note("Any change but the mode starts a class's record again.")}`;
}

/** `p-wmgc-rest`: what a person seldom needs, each opened in place. */
export function mergingRest(view) {
  const W = MERGING_PAGE_WORDS;
  const t = automationOf(view);
  const g = grantOf(view);
  if (t === null || (g === null && view.data?.mergeGateStop === undefined)) return null;
  const m = gateOf(view);
  const lines = [opensLine({ mark: icon("shield"), title: W.who, small: W.whoSub }, html`${whoList({ kept: view.data?.mergeShadowKept === true, grant: g !== null })}${note(AUTOMATION_WORDS.stopWho)}`, { id: "wmgc-who" })];
  if (m !== null) {
    const b = branchOf(view);
    const where = whereOf(t);
    const identity = you(view) && m.kind === "github" ? identityHtml(view) : null;
    lines.push(opensLine({ mark: icon("folder"), title: W.grant, small: W.grantSub }, grantHtml(view, m), { id: "wmgc-grant" }));
    lines.push(opensLine({ mark: icon("info"), title: W.counts, small: W.countsSub }, html`${note(`A class merges by itself once ${SHADOW_BAR.same} of its last ${SHADOW_BAR.compared} pull requests agreed: you merged what it would have merged, or its own merge held for a week.`)}${note(AUTOMATION_WORDS.decisionsFoot)}`, { id: "wmgc-counts" }));
    lines.push(opensLine({ mark: icon("git"), title: W.stands, small: b.ready ? `${where} is ready` : b.short ? `${where} is not ready` : "read before every merge" }, html`<ul class="wf-next">${BRANCH_RULES.map(([name, small]) => html`<li>${b.ready ? runMark("done") : ui.mark()}<span><b>${name}</b><small>${small}</small></span></li>`)}</ul>${b.word === null ? note("No decision has read the branch yet, so whether it is ready is not said here.") : null}${identity}`, { id: "wmgc-stands" }));
  }
  return wfCard({ title: ui.REST_TITLE, body: html`<ul class="ways ways--in">${lines}</ul>` });
}

/** The tab's panels, in the card's order, and its layout. */
export const MERGING_PANELS = Object.freeze([["p-wmgc-states", mergingStates], ["p-wmgc-may", mergingMay], ["p-wmgc-did", mergingDid], ["p-wmgc-floor", mergingFloor], ["p-wmgc-rev", mergingReviewer], ["p-wmgc-rest", mergingRest]]);
export const MERGING_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wmgc-states", "p-wmgc-may", { cls: "nt", items: [{ cls: "nt-l", items: ["p-wmgc-did"] }, { cls: "nt-l", items: ["p-wmgc-floor", "p-wmgc-rev"] }] }, "p-wmgc-rest"] }]);
