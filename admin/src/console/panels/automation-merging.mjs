/**
 * What the pages of an automation say of its merge grant (issue #1315): what a grant does now, its classes with what each needs, the reviewer's
 * answers and who may switch what. The Merging tab that draws them is merging-calm.mjs (issue #1710, the WorkMergingCalm card).
 */
import { GRANT_LIMITS, GRANT_MODE_CLASSES, GRANT_SHADOW_ONLY } from "@edgehero/pi-dispatch/merge-grant";
import { SHADOW_BAR, barText } from "@edgehero/pi-dispatch/shadow-bar";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import { poolTitleOf } from "../pool-mix.mjs";
import * as ui from "../kit.mjs";

export const MERGING_WORDS = Object.freeze({
  foot: `A change takes the class of its riskiest file. A class merges once ${SHADOW_BAR.same} of its last ${SHADOW_BAR.compared} pull requests agreed. Classes sort only files inside the grant's paths.`,
  one: "This grant sorts nothing, so every change it may touch is normal. Add classes to its fields to let small changes merge sooner.",
  reviewFoot: "When it asks for a person, the pull request is left to one, with the reason. Its approval is one condition among the others.",
  onWho: "a person, once its class meets the bar",
  shadowWho: "a person, or an agent by itself: it only merges less",
  shadowOff: "a person alone: this project keeps it from agents",
  stopWho: "a person, or an agent. Only a person resumes",
});

const span = (text) => html`<span class="code">${text}</span>`;
const list = (globs) => globs.map((p, i) => html`${i > 0 ? " " : null}${span(p)}`);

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

/** The classes with what each needs, whole: each file of each, what the gate asks, its mode and its record in full (the switches stand on the page's own lines). */
export function classesTable({ grant: g, only, record }) {
  const row = (tone, icon, cls, files, needs, mode, said) => html`<tr><td>${ui.badge(tone, cls, { icon })}</td><td>${files}</td><td>${needs}</td><td>${mode}</td><td>${said}</td></tr>`;
  const low = g.classes?.low ?? null;
  const person = g.classes?.person ?? [];
  const rows = [
    low === null ? null : row("ok", "done", "low", list(low), g.review ? "its checks. No review is bought" : "its checks", modeText(g, "low", record, only), recordText(record, "low")),
    row("attention", "attention", "normal", low === null && person.length === 0 ? list(g.paths ?? []) : html`the rest of ${list(g.paths ?? [])}`, g.review ? "its checks, and the reviewer approves" : "its checks", modeText(g, "normal", record, only), recordText(record, "normal")),
    row("refused", "refused", "person", person.length === 0 ? "the floor" : html`${list(person)} and the floor`, "a person, before any review is bought", "never", null),
  ];
  return html`<div class="wt-wrap" role="region" aria-label="What each class needs" tabindex="0"><table class="wt"><thead><tr>${["Class", "Files in it", "The gate needs", "Mode", "Record"].map((h) => html`<th scope="col">${h}</th>`)}</tr></thead><tbody>${rows}</tbody></table></div><p class="wf-sys__l">${low === null && person.length === 0 ? MERGING_WORDS.one : MERGING_WORDS.foot}</p>`;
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

/** What the grant's own reviewer reads with, runs on and may answer. */
export function reviewAnswers(r) {
  const rows = [
    ["Skill", html`<span>${span(r.flow)}, from the default branch, so a pull request cannot edit its own judge</span>`],
    ["Runs on", `${typeof r.pool === "string" ? `a model from ${poolTitleOf(r.pool)}` : "the automation's own model"}, read only and with no packages`],
    ["It answers", "approve, reject, or person: nothing is wrong, and somebody should look"],
  ];
  return html`<dl class="wf-props">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl><p class="wf-sys__l">${MERGING_WORDS.reviewFoot}</p>`;
}

/** Who may switch what. `kept`: the automation's project keeps Back to shadow for a person; `grant`: whether it has classes to switch at all. */
export function whoList({ kept = false, grant = true } = {}) {
  const rows = [...(grant ? [["shield", "Turn shadow off", MERGING_WORDS.onWho], ["pause", "Back to shadow", kept ? MERGING_WORDS.shadowOff : MERGING_WORDS.shadowWho]] : []), ["cancel", "Stop all merging", MERGING_WORDS.stopWho]];
  return html`<ul class="wf-next">${rows.map(([icon, b, small]) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${b}</b><small>${small}</small></span></li>`)}</ul>`;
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
