/**
 * The setup of a test of main after a merge (issue #1581, the WorkAfterMergeCalm card's `p-wamc-set`), as `p-wae-main`: on New automation at
 * `?starts=merge`, and on the Edit tab of one that is there. One form, one preview (`main-set`).
 *
 * On the Edit tab of one a skill proves, its model, limits, locks and what its jobs get have their own parts below, as any automation's, so this form
 * leaves them out. One the checks on main prove has none of those: nothing runs, so the form is the whole tab, with the boxes a skill would need.
 */
import { AFTER_MERGE_FORGES } from "@edgehero/pi-dispatch/triggers";
import { MAIN_ROUNDS_MAX } from "@edgehero/pi-dispatch/main-check";
import { automationName } from "@edgehero/pi-dispatch/automation-name";
import { fixLabelsOf, mainFormValues } from "../../main-check-form.mjs";
import { FORGE_LABELS } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { automationOf, wfCard } from "./automation-page.mjs";
import { area, errSlot, field, formsOf, note, propsOf, row, say, seg, why, withRows } from "./automation-watch-learn.mjs";
import { canAct, changesOffered } from "./common.mjs";

export const MAIN_FORM_WORDS = Object.freeze({
  title: "After a merge",
  help: Object.freeze({ what: "After a merge", body: "The worker looks at the default branch once a minute, so it sees every merge, whoever made it, and tests the newest commit once for all that landed together. A test that gives no answer never says that main works.", docs: "docs/triggers.md#after-a-merge" }),
  starts: "Starts",
  proof: "What proves that main works",
  while: "While main fails",
  pathsWhy: "One a line, such as src/** or package.json. ** is every file. The same files decide which merges wait.",
  skill: "For a deploy, a test stack or a device. One run for each group of merges. It says passed or failed for that commit, and what failed.",
  checks: "For a repository whose own CI already tests main. No run and no model, so it costs nothing.",
  taskWhy: "What it must do, and when main works. Its run reads the commit with a token that only reads, and gets no text from the forge.",
  locksWhy: "Up to four names. Every job that names the same lock runs one at a time.",
  hold: "Hold merges of those files",
  holdWhy: "Only what a merge grant would merge. pi-dispatch can't stop a merge you make on the forge.",
  fix: "Who fixes it first",
  fixWhy: `One task with that label, first in line, for at most ${MAIN_ROUNDS_MAX} rounds. Then you are asked. The repository must be in a project.`,
  nobody: "Nobody: a person fixes it",
  status: "Say it on open pull requests",
  statusWhy: "A commit status. Make it a required check on the forge, and it stops a person's merge too. A GitHub App needs the right to write commit statuses.",
  preview: "Preview the change",
  partsBelow: "Its model, limits, locks and what its jobs get are in the parts below.",
  stays: "The repository stays as it is here. Another one is a new automation.",
  below: "Its form is below: what starts it, what proves that main works, and what follows while it fails.",
  unread: "The triggers file could not be read here, so this form is not drawn: nothing on it could be judged against the file.",
  gone: "The triggers file holds no such test any more: reload the page it was opened from.",
});
const W = MAIN_FORM_WORDS;
const YES_NO = [["yes", "Yes"], ["no", "No"]];

/** The repositories of the projects this console knows on a forge that is tested, for the box's list. */
function repositoriesOf(view) {
  const projects = view?.data?.snapshot?.projects?.projects;
  const names = (Array.isArray(projects) ? projects : []).flatMap((p) => (Array.isArray(p?.members) ? p.members : [])).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => typeof m === "string" && AFTER_MERGE_FORGES.some((f) => m.startsWith(`${f}:`)));
  return [...new Set(names.map((m) => m.slice(m.indexOf(":") + 1)))].sort();
}

/** `mode` is `new` or `edit`; `drawn` the entry of the file with its digest, for an Edit tab. */
function mainForm(view, { drawn = null, at }) {
  const isNew = drawn === null;
  const v = mainFormValues(drawn?.entry ?? null);
  // A form of the file's own entries names what may fix main; the snapshot's rows are what a page holds of the others.
  const rows = view?.data?.snapshot?.triggers?.triggers;
  const labels = fixLabelsOf(rows, v.forge);
  const known = isNew ? new Map(AFTER_MERGE_FORGES.flatMap((f) => [...fixLabelsOf(rows, f)])) : labels;
  const options = [["", W.nobody], ...[...known].map(([label, t]) => [label, `${automationName(t, t.index)}, on the label ${label}`]), ...(v.fix !== "" && !known.has(v.fix) ? [[v.fix, `The label ${v.fix}, on which no automation starts now`]] : [])];
  const select = (name, label, list, value) => html`<select class="select" name="${name}" data-sends-empty aria-label="${label}">${list.map(([k, words]) => html`<option value="${k}"${k === value ? html` selected` : null}>${words}</option>`)}</select>${errSlot(name)}`;
  const own = isNew || v.proof === "checks";
  const repos = repositoriesOf(view);
  const starts = html`<section class="ae-form"><h3>${ui.icon("pr", { size: "sm" })}${W.starts}</h3>${propsOf([
    row("Called", field({ name: "name", label: "Name", value: v.name, placeholder: "Does main still work" })),
    row("Its name in the file", field({ name: "mainId", label: "Its name in the file", value: v.mainId, placeholder: "main-works", fixed: !isNew })),
    isNew ? row("Forge", select("forge", "Forge", AFTER_MERGE_FORGES.map((f) => [f, FORGE_LABELS[f] ?? f]), v.forge)) : null,
    row("When", html`after a merge into the default branch of ${field({ name: "repository", label: "Repository", value: v.repository, placeholder: "owner/name", list: isNew && repos.length > 0 ? "wae-main-repos" : null, fixed: !isNew })}${isNew && repos.length > 0 ? html`<datalist id="wae-main-repos">${repos.map((r) => html`<option value="${r}"></option>`)}</datalist>` : null}`),
    row("And one of these files changed", html`${area({ name: "paths", label: "Files", value: v.paths, placeholder: "src/**", rows: 3 })}${why(W.pathsWhy)}${errSlot("paths")}`),
  ])}${isNew ? null : note(W.stays)}</section>`;
  const limits = own ? [
    ["Provider", field({ name: "provider", label: "Provider", value: v.provider, placeholder: "the deployment's" })],
    ["Model", field({ name: "model", label: "Model", value: v.model, placeholder: "the deployment's" })],
    ["Dollars a run, with an API key", field({ name: "maxCostUsd", label: "Dollars a run", value: v.maxCostUsd, placeholder: "the deployment's" })],
    ["List price a run, on a plan", field({ name: "maxSubscriptionUsd", label: "List price a run", value: v.maxSubscriptionUsd, placeholder: "none" })],
    ["Turns a run", field({ name: "maxTurns", label: "Turns a run", value: v.maxTurns, placeholder: "the deployment's" })],
    ["One at a time with", field({ name: "locks", label: "Locks", value: v.locks, placeholder: "no lock" }, W.locksWhy)],
  ] : [];
  const proof = html`<section class="ae-form"><h3>${ui.icon("done", { size: "sm" })}${W.proof}</h3>${propsOf(row("It is", seg("proof", W.proof, [["skill", "A skill"], ["checks", "The checks on main"]], v.proof)))}${withRows("skill", v.proof, [
    ["Skill", field({ name: "flow", label: "Skill", value: v.flow, placeholder: "deploy-check" }, W.skill)],
    ["Its task", html`${area({ name: "task", label: "Its task", value: v.task, rows: 3, placeholder: "Deploy to the test stack, sign in and pay with a saved card. Main works when all three do." })}${why(W.taskWhy)}${errSlot("task")}`],
    ...limits,
  ])}<div data-with="checks" data-shown-with="checks"${v.proof === "checks" ? null : html` hidden`}>${note(W.checks)}</div>${own ? null : note(W.partsBelow)}</section>`;
  const fails = html`<section class="ae-form"><h3>${ui.icon("attention", { size: "sm" })}${W.while}</h3>${propsOf([
    row(W.hold, html`${seg("hold", W.hold, YES_NO, v.hold)}${why(W.holdWhy)}`),
    row(W.fix, html`${select("fix", W.fix, options, v.fix)}${why(W.fixWhy)}`),
    row(W.status, html`${seg("status", W.status, YES_NO, v.status)}${why(W.statusWhy)}`),
  ])}</section>`;
  const hidden = isNew ? null : html`<input type="hidden" name="entryDigest" value="${drawn.digest}">`;
  return wfCard({ title: W.title, help: W.help, sub: isNew ? "a new automation" : v.repository, body: html`<form class="act" data-action="main-set" data-field-exact data-slot-to="${at}" autocomplete="off">${hidden}<div class="ae-forms">${starts}${proof}${fails}</div><div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: W.preview })}</div></form>` });
}
const cannot = (words) => wfCard({ title: W.title, body: say(words, "attention") });

/** `p-wae-main` on New automation (`?starts=merge`). */
export function newMain(view, at) {
  if (view?.query?.starts !== "merge" || !canAct(view) || !changesOffered(view)) return null;
  const forms = formsOf(view);
  return forms === null || forms.unread ? cannot(W.unread) : mainForm(view, { at });
}

/** `p-wae-main` on the Edit tab of a test of main. */
export function editMain(view, at) {
  const t = automationOf(view);
  if (t?.type !== "after_merge" || !canAct(view) || !changesOffered(view)) return null;
  const forms = formsOf(view);
  if (forms === null || forms.unread) return cannot(W.unread);
  const drawn = forms.mainTests?.find((m) => m.index === view.query?.index) ?? null;
  return drawn === null ? cannot(W.gone) : mainForm(view, { drawn, at });
}
