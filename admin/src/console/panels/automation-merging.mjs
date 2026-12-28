/**
 * An automation's Merging tab past its grant (issue #1315, the WorkMerging card): the classes a change can be, each with its files, what the
 * gate needs, its mode and its record against the bar; the reviewer; who may switch what; and what stands around a grant.
 *
 *   p-wmg-classes   low, normal and person, with Turn shadow off where the record meets the bar and Back to shadow where it merges;
 *   p-wmg-review    the second agent, and its third word;
 *   p-wmg-who       who may switch what, and what an agent may do by itself;
 *   p-wmg-states    only what is so now: merging from before the bar, a forge where a grant cannot merge yet, a merge that went wrong.
 *
 * The switches only spare a person a press that does nothing: the gate holds a class to its bar itself, whatever a page offers.
 */
import { GRANT_LIMITS, GRANT_MODE_CLASSES, GRANT_SHADOW_ONLY } from "@edgehero/pi-dispatch/merge-grant";
import { SHADOW_BAR, barText } from "@edgehero/pi-dispatch/shadow-bar";
import { listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { poolTitleOf } from "../pool-mix.mjs";
import * as ui from "../kit.mjs";

export const MERGING_WORDS = Object.freeze({
  title: "Classes, by what a change touches",
  help: Object.freeze({ what: "Classes", body: "A change takes the class of its riskiest file. Each class has its own mode and its own record, so small changes can merge while the rest still waits for you.", docs: "docs/merge-grant.md#low-normal-and-person" }),
  foot: `A change takes the class of its riskiest file. A class merges once ${SHADOW_BAR.same} of its last ${SHADOW_BAR.compared} pull requests agreed. Classes sort only files inside the grant's paths.`,
  one: "This grant sorts nothing, so every change it may touch is normal. Add classes to its fields to let small changes merge sooner.",
  unread: "Valkey did not answer, so its record is not known. The gate then merges nothing.",
  reviewTitle: "The reviewer",
  reviewNone: "No second agent reviews its changes: the checks and the paths decide alone.",
  reviewFoot: "When it asks for a person, the pull request is left to one, with the reason. Its approval is one condition among the others.",
  whoTitle: "Who may",
  onWho: "a person, once its class meets the bar",
  shadowWho: "a person, or an agent by itself: it only merges less",
  shadowOff: "a person alone: this project keeps it from agents",
  stopWho: "a person, or an agent. Only a person resumes",
  statesTitle: "Around this grant",
  beforeTitle: "Merging from before the bar",
  beforeText: "This grant merged before there was a bar. It goes on until its next edit, or until you put it back in shadow. Its record shows here.",
  onlyTitle: "Shadow only on this forge",
  wrongTitle: "A merge went wrong",
});

const span = (text) => html`<span class="code">${text}</span>`;
const list = (globs) => globs.map((p, i) => html`${i > 0 ? " " : null}${span(p)}`);
const card = (title, body, help = null) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help === null ? null : ui.tip(help)}</div>${body}</div>`;

/** How a class's record is said in its cell. */
function recordText(record, cls) {
  if (record === undefined || record === null || record.unread) return "not known now";
  return barText(record.classes[cls], "pull request");
}

/** The mode a class has now, as its cell says it: a class that asks to merge and may not yet is in shadow, and says why. */
function modeText(g, cls, record, only) {
  if (g.modes?.[cls] !== "merge") return "shadow";
  if (only) return "shadow, on this forge";
  if (record === undefined || record === null || record.unread) return "merge, if its record allows it";
  return record.before || record.classes[cls].met ? "merge" : "shadow, until its bar";
}

/**
 * `p-wmg-classes`. `press` is `{ index, pageDigest }` for a person who may switch it, or null; `record` the load's read of each class's record,
 * `{ unread }` or null where the reader holds none.
 */
export function classesCard({ grant: g, kind, record, press }) {
  const only = Object.hasOwn(GRANT_SHADOW_ONLY, kind);
  const act = (cls) => {
    if (press === null) return null;
    const hidden = [["index", press.index, "int"], ["pageDigest", press.pageDigest], ["class", cls]];
    if (g.modes?.[cls] === "merge") return ui.actForm({ action: "merge-grant-shadow", hidden, label: "Back to shadow", kind: ["sm", "ghost"], icon: "pause" });
    if (!only && record?.classes?.[cls]?.met === true) return ui.actForm({ action: "merge-grant-on", hidden, label: "Turn shadow off", kind: ["sm", "danger"] });
    return html`<span class="muted">Turn shadow off: closed</span>`;
  };
  const row = (tone, icon, cls, files, needs, mode, said, end) => html`<tr><td>${ui.badge(tone, cls, { icon })}</td><td>${files}</td><td>${needs}</td><td>${mode}</td><td>${said}</td><td>${end}</td></tr>`;
  const low = g.classes?.low ?? null;
  const person = g.classes?.person ?? [];
  const rows = [
    low === null ? null : row("ok", "done", "low", list(low), g.review ? "its checks. No review is bought" : "its checks", modeText(g, "low", record, only), recordText(record, "low"), act("low")),
    row("attention", "attention", "normal", low === null && person.length === 0 ? list(g.paths ?? []) : html`the rest of ${list(g.paths ?? [])}`, g.review ? "its checks, and the reviewer approves" : "its checks", modeText(g, "normal", record, only), recordText(record, "normal"), act("normal")),
    row("refused", "refused", "person", person.length === 0 ? "the floor" : html`${list(person)} and the floor`, "a person, before any review is bought", "never", null, null),
  ];
  return card(MERGING_WORDS.title, html`<div class="wt-wrap"><table class="wt"><thead><tr>${["Class", "Files in it", "The gate needs", "Mode", "Record", ""].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div>${record?.unread ? html`<p class="wf-sys__l">${MERGING_WORDS.unread}</p>` : null}<p class="wf-sys__l">${low === null && person.length === 0 ? MERGING_WORDS.one : MERGING_WORDS.foot}</p>`, MERGING_WORDS.help);
}

/** The classes a grant merges by itself while another of its classes stays in shadow, as words (`low`), or null where it is one mode for all (issue #1315). */
export function grantPart(g) {
  const modes = Object.entries(g?.modes ?? {});
  const on = modes.filter(([, mode]) => mode === "merge").map(([cls]) => cls);
  return on.length > 0 && on.length < modes.length ? listed(on) : null;
}

/**
 * What a grant does now, past what its file asks: `{ state, part }`. `shadow` where it asks for no merge, `forge` where this forge can't yet, `unknown` where
 * its record was not read, `bar` where no class met it yet, and `merges`; `part` the classes that merge while others don't, or null for all of them.
 */
export function grantNow(g, { kind = null, record = null } = {}) {
  if (g?.mode !== "merge") return { state: "shadow", part: null };
  if (Object.hasOwn(GRANT_SHADOW_ONLY, kind ?? "")) return { state: "forge", part: null };
  if (record === null || record === undefined || record.unread) return { state: "unknown", part: grantPart(g) };
  const has = GRANT_MODE_CLASSES.filter((cls) => Object.hasOwn(g.modes ?? { normal: g.mode }, cls));
  const on = has.filter((cls) => (g.modes ?? { normal: g.mode })[cls] === "merge" && (record.before || record.classes[cls].met));
  return on.length === 0 ? { state: "bar", part: null } : { state: "merges", part: on.length < has.length ? listed(on) : null };
}
/** That, as the grant's own badge. */
export function grantBadge(now) {
  if (now.state === "merges") return ui.badge("ok", now.part === null ? "Merges" : `Merges ${now.part}, the rest in shadow`, { icon: "pr" });
  if (now.state === "unknown") return ui.badge("idle", `Merges${now.part === null ? "" : ` ${now.part}`} once its record allows it`, { icon: "clock" });
  return ui.badge("idle", now.state === "bar" ? "In shadow, until its bar" : now.state === "forge" ? "In shadow, on this forge" : "In shadow", { icon: "clock" });
}
/** A line for each class it sorts, `[class, its mode now, its record]`, or none where the grant has one mode for all. */
export function classLines({ grant: g, kind, record }) {
  const modes = Object.keys(g?.modes ?? {});
  const only = Object.hasOwn(GRANT_SHADOW_ONLY, kind ?? "");
  return modes.length < 2 ? [] : GRANT_MODE_CLASSES.filter((cls) => modes.includes(cls)).map((cls) => [cls, modeText(g, cls, record, only), recordText(record, cls)]);
}

/** `p-wmg-review`: the grant's own reviewer, what it costs and what it may answer. */
export function reviewCard({ grant: g }) {
  if (!g.review) return card(MERGING_WORDS.reviewTitle, html`<p class="wf-sys__l">${MERGING_WORDS.reviewNone}</p>`);
  const rows = [
    ["Skill", html`<span>${span(g.review.flow)}, from the default branch, so a pull request cannot edit its own judge</span>`],
    ["At most", g.review.maxCostUsd ? `$${g.review.maxCostUsd} a review` : "the automation's own cap"],
    ["Runs on", `${typeof g.review.pool === "string" ? `a model from ${poolTitleOf(g.review.pool)}` : "the automation's own model"}, read only and with no packages`],
    ["It answers", "approve, reject, or person: nothing is wrong, and somebody should look"],
  ];
  return card(MERGING_WORDS.reviewTitle, html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl><p class="wf-sys__l">${MERGING_WORDS.reviewFoot}</p>`);
}

/** `p-wmg-who`. `kept`: the automation's project keeps Back to shadow for a person. */
export function whoCard({ kept = false } = {}) {
  const rows = [["shield", "Turn shadow off", MERGING_WORDS.onWho], ["pause", "Back to shadow", kept ? MERGING_WORDS.shadowOff : MERGING_WORDS.shadowWho], ["cancel", "Stop all merging", MERGING_WORDS.stopWho]];
  return card(MERGING_WORDS.whoTitle, html`<ul class="wf-next">${rows.map(([icon, b, small]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`)}</ul>`);
}

/** `p-wmg-states`: what is so of this grant now, or null where nothing is. `decisions` name a wrong merge's pull request. */
export function statesCard({ grant: g, kind, record, decisions = [] }) {
  const tile = (title, text, mark = ui.mark()) => html`<article class="stt">${mark}<div><b>${title}</b><p>${text}</p></div></article>`;
  const issue = GRANT_SHADOW_ONLY[kind] ?? null;
  const wrong = ["low", "normal"].flatMap((cls) => (record?.classes?.[cls]?.wrong ?? []).map((run) => ({ cls, run })));
  const link = (run) => {
    const number = decisions.find((d) => d?.runId === run)?.pullRequest;
    return html`<a class="link" href="${hrefOf("run", { id: run })}">${Number.isSafeInteger(number) ? `#${number}` : run}</a>`;
  };
  const tiles = [
    ...wrong.map(({ cls, run }) => tile(MERGING_WORDS.wrongTitle, html`${link(run)}, merged as ${cls}, was taken back or broke the default branch. It counts against ${cls}.`, ui.mark("fix"))),
    record?.before === true && g.mode === "merge" ? tile(MERGING_WORDS.beforeTitle, MERGING_WORDS.beforeText) : null,
    issue === null ? null : tile(MERGING_WORDS.onlyTitle, `Every class stays in shadow here until merging on it is measured (${issue}). A person merges.`),
  ].filter((t) => t !== null);
  return tiles.length === 0 ? null : card(MERGING_WORDS.statesTitle, html`<div class="stts">${tiles}</div>`);
}

/** Whether a decision counts toward its class's record, as its cell says it. */
export function countsCell(d, record) {
  if (d.outcome !== "would-merge" && d.outcome !== "merged") return d.outcome === "left" ? "no" : "";
  if (["low", "normal"].some((cls) => record?.classes?.[cls]?.counted?.includes(d.runId))) return "yes";
  if (d.outcome === "merged") return "once it held for a week";
  return d.agreement?.person === "moved" ? "no" : d.agreement?.person === "merged" || d.agreement?.person === "closed" ? "not now" : "once a person decides";
}

/** Add to the floor: one path, which only a change of the file by hand takes off again. */
export const floorForm = () => ui.actForm({ action: "merge-floor-add", label: "Add to the floor", kind: ["sm"], icon: "plus", fields: ui.field({ label: "A path every grant leaves to a person", id: "wmg-path", control: ui.input({ id: "wmg-path", name: "path", code: true, spellcheck: false, maxlength: 200 }), hint: "From the repository's root, such as infra/**" }) });

/** This deployment's own part of the floor, as its row says it, of the most a file may hold. */
export const ownFloor = (floor) => (floor.length === 0 ? "none" : html`${list(floor)} <small class="muted">${floor.length} of ${GRANT_LIMITS.floorPaths}</small>`);
export const togetherText = (g) => (g.together ? "its parts merge together, in order" : "each part merges by itself");
