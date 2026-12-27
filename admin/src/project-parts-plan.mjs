/**
 * The parts of a project (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-PROJECTS-FILE-CONTRACT` `progress`), planned as every other change of
 * projects.json is: judged by the worker's own loader before the confirm, and everything else the project holds kept. The console's
 * actions alone call it (`console/project-part-actions.mjs`): no tool names a part.
 *
 * AN ID IS MADE HERE, ONCE. It is the first name as a word and a few letters of chance, so that a part that is added under the name of one
 * that was taken out is another part, and none of what the old one did is said of it. Only the Undo of a removal brings an id back.
 */
import { randomBytes } from "node:crypto";
import * as nodeFs from "node:fs";
import { PART_ID_RE, PARTS_MAX, REPAIR_LABELS_MAX, partNameKey, partsOf, storedProgress } from "@edgehero/pi-dispatch/project-parts";
import { taskLabelProblem } from "@edgehero/pi-dispatch/task-kinds";
import { workLabelOf } from "@edgehero/pi-dispatch/work-record";
import { escapeInterpreted } from "./panel.mjs";
import { projectAt, projectPlan, projectsPlanned } from "./write-plans.mjs";

/** An id for a part named `name`, of none that `taken` holds. */
export function partIdOf(name, taken = [], random = () => randomBytes(3).toString("hex")) {
  const word = name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 24).replace(/-+$/, "") || "part";
  for (;;) {
    const id = `${word}-${random()}`;
    if (!taken.includes(id)) return id;
  }
}

/** The files of a part as a person types them, one on a line or with commas between, as a list. */
export const filesOf = (value) => (Array.isArray(value) ? value : String(value).split(/[\n,]/)).map((file) => (typeof file === "string" ? file.trim() : file)).filter((file) => file !== "");

/** What a part's fields say, for a preview: one line each. */
function linesOf(part) {
  const by = [part.label === undefined ? null : `the label ${part.label}`, part.files === undefined ? null : `files in ${part.files.join(", ")}`].filter((x) => x !== null);
  return [
    `A task belongs to it by ${by.join(", or by ")}`,
    part.test === undefined ? "It has no line for the test of main, so the test goes by its name" : `The test of main checks: ${part.test}`,
    ...(part.repo === undefined ? [] : [`It is in ${part.repo} alone`]),
    ...(part.check === undefined ? [] : [`Where the repository's own checks are the test, ${part.check} says whether it works`]),
  ].map(escapeInterpreted);
}

/** `cur` with other parts or repair labels, and no block where nothing is left of it. */
function withProgress(cur, change) {
  const { progress: was = null, ...kept } = cur;
  const next = { parts: was?.parts ?? [], repair: was?.repair ?? [], ...change };
  return next.parts.length === 0 && next.repair.length === 0 ? kept : { ...kept, progress: storedProgress(next) };
}

function planned({ cur, change, paths, env, fs, title, lines, extra }) {
  const mutate = (list) => list.map((p) => (p.id === cur.id ? withProgress(p, change) : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  return projectPlan({ paths, env, mutate, planned: judged.planned, title, message: lines.join("\n"), extra: { project: cur.id, ...extra }, fs });
}

const SAME = JSON.stringify;

/**
 * Add a part, change one, or put one back (`part-save`). `params` `{ id, part?, at?, fields }`: `part` the id of the one that is changed, and with
 * `at`, its place, one that was taken out. `fields` is the whole part, so a field that is not there is taken off.
 */
export function planPartSave({ params, paths, env, fs = nodeFs, random }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const parts = partsOf(cur);
  const place = params.part === undefined ? -1 : parts.findIndex((p) => p.id === params.part);
  if (params.part !== undefined && !PART_ID_RE.test(params.part)) return { refusal: "part must be a part's own id; nothing was changed" };
  if (params.part !== undefined && place === -1 && params.at === undefined) return { refusal: `${cur.id} has no such part any more. Reload the page; nothing was changed` };
  const was = place === -1 ? null : parts[place];
  if (was === null && parts.length >= PARTS_MAX) return { refusal: `${cur.id} has ${PARTS_MAX} parts, the most it may. Take one out first; nothing was changed` };
  const { name } = params.fields;
  const twin = parts.find((p, i) => i !== place && partNameKey(p.name) === partNameKey(name));
  if (twin !== undefined) return { refusal: `${cur.id} has a part with this name already; nothing was changed` };
  const part = { id: was?.id ?? params.part ?? partIdOf(name, parts.map((p) => p.id), random), ...params.fields };
  if (was !== null && SAME(storedProgress({ parts: [was], repair: [] })) === SAME(storedProgress({ parts: [part], repair: [] }))) return { unchanged: `The part says this already; nothing was changed` };
  const next = was !== null ? parts.map((p, i) => (i === place ? part : p)) : parts.toSpliced(params.at === undefined ? parts.length : Math.min(params.at, parts.length), 0, part);
  const called = escapeInterpreted(name);
  return planned({
    cur, change: { parts: next }, paths, env, fs,
    title: was !== null ? `Change the part ${called} of ${cur.id}` : params.part !== undefined ? `Put the part ${called} of ${cur.id} back` : `Add the part ${called} to ${cur.id}`,
    lines: [
      ...linesOf(part),
      ...(was === null ? [params.part === undefined ? "Its line starts this week: what it was before that is not known" : "Its line goes on where it was"] : partNameKey(was.name) === partNameKey(name) ? [] : [`It keeps its history: weeks that are closed still call it ${escapeInterpreted(was.name)}`]),
      ...(part.label === undefined ? ["With files alone it shows Not started until a pull request changes one of them"] : []),
      "It starts nothing and costs nothing",
    ],
    extra: { part: part.id, name, was: was === null ? null : fieldsOf(was) },
  });
}

/** A part's own fields as `part-save` takes them. */
export const fieldsOf = (part) => ({ name: part.name, ...(part.test !== undefined && { test: part.test }), ...(part.label !== undefined && { label: part.label }), ...(part.files !== undefined && { files: [...part.files] }), ...(part.repo !== undefined && { repo: part.repo }), ...(part.check !== undefined && { check: part.check }) });

/** Take a part out (`part-remove`). Its past weeks stay. */
export function planPartRemove({ params, paths, env, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const parts = partsOf(cur);
  const place = parts.findIndex((p) => p.id === params.part);
  if (place === -1) return { unchanged: `${cur.id} has no such part any more; nothing was changed` };
  const part = parts[place];
  return planned({
    cur, change: { parts: parts.toSpliced(place, 1) }, paths, env, fs,
    title: `Take the part ${escapeInterpreted(part.name)} out of ${cur.id}`,
    lines: ["Weeks that are closed keep it. This week and every later one leave it out", "The test of main is not asked about it any more", "Undo brings it back with its history. A part that is added again under this name starts anew"],
    extra: { part: part.id, name: part.name, was: fieldsOf(part), at: place },
  });
}

/**
 * Add several parts in one write (`parts-add`), as a person left them of what pi proposed: all of them, or none. `params` `{ id, parts }`, each the
 * fields of `part-save`.
 */
export function planPartsAdd({ params, paths, env, fs = nodeFs, random }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const parts = partsOf(cur);
  if (params.parts.length === 0) return { refusal: "No part is ticked, so there is nothing to add" };
  if (parts.length + params.parts.length > PARTS_MAX) return { refusal: `${cur.id} may have ${PARTS_MAX} parts and has ${parts.length}, so at most ${PARTS_MAX - parts.length} can be added; nothing was changed` };
  const added = [];
  for (const fields of params.parts) {
    if (parts.some((p) => partNameKey(p.name) === partNameKey(fields.name))) return { refusal: `${cur.id} has a part named ${escapeInterpreted(fields.name)} already; nothing was changed` };
    if (added.some((p) => partNameKey(p.name) === partNameKey(fields.name))) return { refusal: `Two of them are named ${escapeInterpreted(fields.name)}; nothing was changed` };
    added.push({ id: partIdOf(fields.name, [...parts, ...added].map((p) => p.id), random), ...fields });
  }
  const alone = added.filter((p) => p.label === undefined).length;
  return planned({
    cur, change: { parts: [...parts, ...added] }, paths, env, fs,
    title: added.length === 1 ? `Add the part ${escapeInterpreted(added[0].name)} to ${cur.id}` : `Add ${added.length} parts to ${cur.id}`,
    lines: [
      ...added.map((p) => `${escapeInterpreted(p.name)}: ${linesOf(p).join(". ")}`),
      added.length === 1 ? "Its line starts this week: what it was before that is not known" : "Their lines start this week: what they were before that is not known",
      ...(alone > 0 ? [added.length === 1 ? "With files alone it shows Not started until a pull request changes one of them" : "One with files alone shows Not started until a pull request changes one of them"] : []),
      "It starts nothing and costs nothing",
    ],
    extra: { parts: added.map((p) => p.id), names: added.map((p) => p.name) },
  });
}

/** Take out the parts one write added (`parts-remove`, its Undo). One that is gone already stays gone. */
export function planPartsRemove({ params, paths, env, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const out = partsOf(cur).filter((p) => params.parts.includes(p.id));
  if (out.length === 0) return { unchanged: `${cur.id} has none of them any more; nothing was changed` };
  return planned({
    cur, change: { parts: partsOf(cur).filter((p) => !params.parts.includes(p.id)) }, paths, env, fs,
    title: `Take ${out.length === 1 ? "1 part" : `${out.length} parts`} out of ${cur.id}`,
    lines: [`They are ${out.map((p) => escapeInterpreted(p.name)).join(", ")}`, "Weeks that are closed keep them. This week and every later one leave them out", "It starts nothing and costs nothing"],
    extra: { parts: out.map((p) => p.id), names: out.map((p) => p.name) },
  });
}

/** One label that says a task puts right what worked before (`project-repair`), `on` or taken off. */
export function planRepairLabel({ params, paths, env, fs = nodeFs }) {
  const at = projectAt(paths, params.id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const { cur } = at;
  const why = taskLabelProblem(params.label);
  if (why !== null) return { refusal: `the label ${why}; nothing was changed` };
  const label = params.label.trim();
  const repair = cur.progress?.repair ?? [];
  const has = repair.some((l) => workLabelOf(l) === workLabelOf(label));
  if (has === params.on) return { unchanged: params.on ? `${cur.id} counts this label as repair already; nothing was changed` : `${cur.id} does not count this label as repair; nothing was changed` };
  if (params.on && repair.length >= REPAIR_LABELS_MAX) return { refusal: `${cur.id} has ${REPAIR_LABELS_MAX} repair labels, the most it may; nothing was changed` };
  return planned({
    cur, change: { repair: params.on ? [...repair, label] : repair.filter((l) => workLabelOf(l) !== workLabelOf(label)) }, paths, env, fs,
    title: params.on ? `Count a task with label ${escapeInterpreted(label)} as repair in ${cur.id}` : `Do not count label ${escapeInterpreted(label)} as repair in ${cur.id}`,
    lines: ["It counts from this week on: a week that is closed keeps its numbers", "A task that a failed test of main opened is repair without a label"],
    extra: { label, on: params.on },
  });
}
