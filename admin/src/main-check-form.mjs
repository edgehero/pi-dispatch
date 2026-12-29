/**
 * The setup of a test of main after a merge (issue #1581, the WorkAfterMergeCalm card's `p-wamc-set`): its boxes from an entry, and an entry from its boxes. One
 * form for a new one (New automation, After a merge) and for its Edit tab. Pure: `file-forms.mjs` plans the write (`main-set`), and the worker's loader
 * has the last word on every value.
 *
 * On its Edit tab the boxes are laid over the entry as the file holds it, so whatever the form has no box for stays as it is.
 */
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { AFTER_MERGE_FORGES, AFTER_MERGE_TYPE, MAIN_PATHS_MAX } from "@edgehero/pi-dispatch/triggers";
import { FORGE_LABELS } from "./words.mjs";

/** What an After a merge automation starts with nobody asking, said wherever one is written: by its form and by pasted lines. */
export const MAIN_TESTS_START = "Starts: each group of merges that changes those files starts one paid test, with nobody asking.";
/** Whether `files` covers what `path` names: the same words, every file, or a folder above it that is named whole. Any other glob is not known to. */
const covers = (files, path) => files.some((f) => f === path || f === "**" || (f.endsWith("/**") && /^[\w./ -]+$/.test(f.slice(0, -2)) && path.startsWith(f.slice(0, -2))));
/** The paths of `after` that `before` did not cover. */
export const pathsAdded = (before, after) => after.filter((p) => !covers(before, p));
/** An automation's own dollar limit, null for none: `"none"` lifts its own and never the deployment's. */
export const ownCapOf = (usd) => ({ micros: usd === undefined || usd === null || usd === "" || isNoLimit(usd) ? null : parseUsdMicros(String(usd), "maxCostUsd"), from: "trigger" });
const LIMITS = Object.freeze([["maxTurns", "turns", (v) => v], ["maxCostUsd", "dollars", (v) => `$${v}`], ["maxSubscriptionUsd", "its subscription", (v) => `$${v}`]]);
const boundOf = (v) => (v === "" || isNoLimit(v) ? Infinity : Number(v));
/**
 * What one test may use more of than before, in words: a higher limit, or one taken away, where the deployment's own holds then. One set where there was
 * none may be higher than the deployment's, but for the dollars, whose lower limit always holds.
 */
export function limitsRaised(before, after) {
  const said = (v, say) => (v === "" ? "the deployment's own limit" : isNoLimit(v) ? "no limit" : say(v));
  return LIMITS.filter(([key]) => boundOf(after[key]) > boundOf(before[key]) || (key !== "maxCostUsd" && before[key] === "" && after[key] !== "")).map(([key, what, say]) => `${what} from ${said(before[key], say)} to ${said(after[key], say)}`);
}
export const mainFixStarts = (label) => `Starts: each time main fails, one task starts with the label ${label}, with nobody asking, at that automation's own cap a round.`;

/** The run fields a run of its own takes, which the checks on main have none of. */
const RUN_BOXES = Object.freeze(["flow", "task", "provider", "model", "maxCostUsd", "maxSubscriptionUsd", "maxTurns", "locks"]);
export const MAIN_FORM_FIELDS = Object.freeze(["mainId", "name", "forge", "repository", "paths", "proof", ...RUN_BOXES, "hold", "fix", "status", "entryDigest"]);
const ID_RE = /^[a-zA-Z0-9](?:[a-zA-Z0-9_-]{0,62}[a-zA-Z0-9])?$/;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const words = (text) => String(text ?? "").split(/[\s,]+/).filter(Boolean);
const textOf = (v) => (typeof v === "string" ? v : Number.isSafeInteger(v) ? String(v) : "");

/** The boxes for `entry`, as the file holds it, or an empty form's. */
export function mainFormValues(entry = null) {
  const { on = {}, run = {} } = plain(entry) ? entry : {};
  const main = plain(run.main) ? run.main : {};
  return {
    mainId: textOf(on.id), name: textOf(entry?.name), forge: AFTER_MERGE_FORGES.includes(run.kind) ? run.kind : AFTER_MERGE_FORGES[0], repository: textOf(run.repository), paths: Array.isArray(on.paths) ? on.paths.filter((p) => typeof p === "string").join("\n") : "",
    proof: main.proof === "checks" ? "checks" : "skill", ...Object.fromEntries(RUN_BOXES.map((key) => [key, key === "locks" ? (Array.isArray(run.locks) ? run.locks : []).map((l) => (plain(l) ? l.name : l)).filter((l) => typeof l === "string").join(" ") : textOf(run[key])])),
    hold: main.hold === false ? "no" : "yes", fix: textOf(main.fix), status: main.status === true ? "yes" : "no",
  };
}

/** The labels that start an automation on `forge`, with the row that starts on each: what may fix main. */
export function fixLabelsOf(triggers, forge) {
  const found = new Map();
  for (const t of Array.isArray(triggers) ? triggers : []) {
    const on = t?.on ?? t;
    if (on?.type !== "label" || !Array.isArray(on.any) || t?.off === true || (t?.run?.kind ?? t?.forge) !== forge) continue;
    for (const label of on.any) if (typeof label === "string" && !found.has(label)) found.set(label, t);
  }
  return found;
}

/**
 * The entry the boxes ask for: `{ id, entry }`, or `{ refusal, field }` for a box that does not hold one, said under it. `current` is the entry the page
 * drew, whose own values stand wherever the form has no box, or null for a new one.
 */
export function mainFromForm(form, doc, current = null) {
  const said = (key) => (typeof form[key] === "string" ? form[key].trim() : undefined);
  const no = (field, refusal) => ({ refusal, field });
  const triggers = Array.isArray(doc?.triggers) ? doc.triggers : [];
  const id = current === null ? said("mainId") ?? "" : current.on.id;
  if (!ID_RE.test(id)) return no("mainId", "Give it a name in the file: 1 to 64 letters, digits, dashes or underscores, starting and ending with a letter or digit");
  if (current === null && triggers.some((t) => ["cron", AFTER_MERGE_TYPE].includes(t?.on?.type) && t.on.id === id)) return no("mainId", `An automation is named ${id} in the file already. Choose another name`);
  const forge = current === null ? said("forge") ?? "" : current.run.kind;
  if (!AFTER_MERGE_FORGES.includes(forge)) return no("forge", `Choose ${AFTER_MERGE_FORGES.map((f) => FORGE_LABELS[f] ?? f).join(" or ")}: main is not tested on another forge yet`);
  const repository = current === null ? said("repository") ?? "" : current.run.repository;
  if (!/^[^/\s]+\/[^/\s]+$/.test(repository)) return no("repository", "Write the repository as owner/name");
  if (current === null && triggers.some((t) => t?.on?.type === AFTER_MERGE_TYPE && t.run?.kind === forge && String(t.run.repository).toLowerCase() === repository.toLowerCase())) return no("repository", `An automation tests main of ${repository} already. Change that one`);
  // One a line, as the box says: a folder's name may have a space in it.
  const paths = said("paths") === undefined ? current?.on.paths ?? [] : said("paths").split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (paths.length === 0) return no("paths", "Name at least one file or folder, such as src/**. ** is every file");
  if (paths.length > MAIN_PATHS_MAX) return no("paths", `At most ${MAIN_PATHS_MAX} files and folders`);
  const proof = said("proof") ?? mainFormValues(current).proof;
  if (!["skill", "checks"].includes(proof)) return no("proof", "Choose a skill, or the checks on main");

  const base = current === null ? { on: {}, run: {} } : structuredClone(current);
  let run = { ...base.run, kind: forge, repository };
  // Nothing runs with the checks as the proof, so the loader takes none of a run's fields there.
  if (proof === "checks") run = { kind: forge, repository, main: base.run.main };
  else {
    for (const key of RUN_BOXES) {
      const value = said(key);
      // A box the page did not draw, and one that still says what the file holds, leave the file's own value as it was written.
      if (value === undefined || (current !== null && value === mainFormValues(current)[key].trim())) continue;
      if (value === "") delete run[key];
      else if (key === "locks") run.locks = words(value);
      else if (key === "maxTurns") { if (!/^[1-9][0-9]{0,5}$/.test(value)) return no("maxTurns", "Turns must be a whole number from 1"); run.maxTurns = Number(value); }
      else if (["maxCostUsd", "maxSubscriptionUsd"].includes(key)) { if (!/^\d{1,6}(\.\d{1,6})?$/.test(value) || Number(value) === 0) return no(key, "Write dollars, such as 1.50"); run[key] = value; }
      else run[key] = value;
    }
    if (!run.flow) return no("flow", "Name the skill that tests main");
    if (!run.task) return no("task", "Write what it must do, and when main works. Its run gets no other text");
  }
  const was = plain(base.run.main) ? base.run.main : {};
  const main = { ...was };
  // A field the file leaves out stays out while its box says what that means.
  const set = (key, value, absent) => { if (value === absent) { if (was[key] !== undefined && was[key] !== value) delete main[key]; } else main[key] = value; };
  set("proof", proof, "skill");
  set("hold", (said("hold") ?? mainFormValues(current).hold) === "yes", true);
  set("status", (said("status") ?? mainFormValues(current).status) === "yes", false);
  const fix = said("fix") ?? was.fix ?? "";
  if (fix === "") delete main.fix;
  else if (fix !== was.fix && !fixLabelsOf(triggers, forge).has(fix)) return no("fix", `No automation that is on starts on the label ${fix} on ${FORGE_LABELS[forge] ?? forge}, so nothing would fix main. Add that one first`);
  else main.fix = fix;
  run.main = main;
  if (Object.keys(main).length === 0) delete run.main;

  const name = said("name");
  const entry = { ...base, on: { ...base.on, type: AFTER_MERGE_TYPE, id, paths: current !== null && same(paths, current.on.paths) ? current.on.paths : paths }, run };
  if (name !== undefined) { if (name === "") delete entry.name; else entry.name = name; }
  // A name first and the rest after it, as New automation writes one.
  const { name: called, ...rest } = entry;
  return { id, entry: called === undefined ? rest : { name: called, ...rest } };
}
