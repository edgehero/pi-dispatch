/**
 * Every way to change a project's council, worked out before anything is written (issue #1242, `REQ-PROJECT-COUNCIL`,
 * `DES-COUNCIL-NARROWS-ALONE`): the project's own page, the fleet chat and the Undo of either. Each names the change its own way,
 * and all of them end in `planCouncil` below, so there is one set of rules and no door around it:
 *   - the worker's own parser (`parseCouncilSettings`) is the only validator. It refuses the floor by name, so what it refuses in
 *     the file by hand it refuses here, whoever asks;
 *   - `councilChange` alone says whether a change narrows, from the settings before and after and never from which act asked. The
 *     fleet chat's narrowing (`planCouncilNarrow`) takes nothing else, whatever it was told it is;
 *   - the whole projects file is judged by its loader and written by its one funnel, against the file as this read it: a file
 *     changed between the preview and the Confirm refuses the Confirm. A page drawn from older settings refuses its preview.
 *
 * WHAT GOES UNSAID. A change that narrows applies at once only where it does nothing else a person would want to hear first: turning the
 * council off, starting its shadow record again, or ending a council that waits or votes now. The last two are not in any file, so
 * `live` says them (`councilLive`, council-live.mjs), and where nobody could look the answer is that nobody knows: `quiet` is false. The
 * page's press, the fleet chat and an agent's token all go by that one word.
 *
 * Nothing here writes. A planner answers `{ plan }`, `{ unchanged }` or `{ refusal, status? }`, as those of `write-plans.mjs` do. No
 * refusal and no line quotes the decision notes; what a member looks for is quoted to an operator's preview alone, as the file's
 * diff quotes both.
 */
import * as nodeFs from "node:fs";
import { councilChange } from "@edgehero/pi-dispatch/council-change";
import { councilCostOf, councilModelIn } from "@edgehero/pi-dispatch/council-cost";
import { COUNCIL_DEFAULTS, COUNCIL_MANDATE_CLASSES, COUNCIL_MANDATE_GATES, councilHeldWords, councilOn, councilSetupDigest, mandateWithin, parseCouncilSettings, storedCouncil } from "@edgehero/pi-dispatch/council-settings";
import { readOverlayModels } from "@edgehero/pi-dispatch/model-endpoints";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { decisionModelIn, inputOnlyClassifier } from "@edgehero/pi-dispatch/model-status";
import { councilChangeLines, councilCostLines, councilDrawn, councilEffectLines, councilEndedLine, councilIdleLines, councilNoStart } from "./council-words.mjs";
import { listed } from "./words.mjs";
import { projectAt, projectPlan, projectsPlanned } from "./write-plans.mjs";

/** What a project without a council has: one that is off, with the worker's own caps, and that may decide nothing. */
export const NO_COUNCIL = Object.freeze({ mode: "off", ...COUNCIL_DEFAULTS, mandate: Object.freeze({ classes: Object.freeze([]), gates: Object.freeze([]) }) });
const AT = "council";
const FILE = "projects.json";
/** A refusal's words for a person at the page: each field by the name its form gives it, never the file's (the docs and the file use those). */
const FIELD_NAMES = Object.freeze([
  [/^maxCostUsd is above dayUsd/, '"A council may cost" is above "All of them, a day"'], [/\bmaxCostUsd\b/g, '"A council may cost"'], [/\bdayUsd\b/g, '"All of them, a day"'], [/\bmaxMinutes\b/g, '"A council may take"'],
  [/^rounds\b/, '"Rounds"'], [/\bdecisionModel\b/g, '"Decision model"'], [/^notes\b/, "Your decision notes"], [/('s) looksFor\b/g, "$1 line of what it looks for"], [/^members must be/, "A council has"], [/^mandate\.(?:classes|gates)\b/, '"What it may decide"'],
]);
/** The same, less what only says how a file may write an amount. */
const named = (said) => FIELD_NAMES.reduce((text, [from, to]) => text.replace(from, to), said).replace(" (a string or a number)", "");
/** The worker's own reading of `raw`, `{ council }`, or its refusal in the page's words and without the file's path. */
function parsed(raw) {
  try {
    return { council: parseCouncilSettings(raw, AT, FILE) };
  } catch (error) {
    const said = String(error?.message ?? error);
    const from = said.indexOf(`${AT}: `);
    return { refusal: named(from < 0 ? said : said.slice(from + AT.length + 2).replace(new RegExp(`: ${FILE.replace(".", "\\.")}$`), "")) };
  }
}

/** A model as a job would find it, the overlay's own entries with the catalog's: what `councilCostOf` prices by. An overlay that cannot be read prices nothing. */
export function councilModelsOf(paths, { fs = nodeFs } = {}) {
  let overlay = null;
  try {
    overlay = readOverlayModels(paths?.globalPiDir ?? null, { readFileSync: (...args) => fs.readFileSync(...args), lstatSync: (...args) => fs.lstatSync(...args) });
  } catch {
    return { modelOf: () => null, classifierOf: () => undefined };
  }
  return { modelOf: (ref) => councilModelIn(overlay, ref), classifierOf: (ref) => decisionModelIn(overlay, ref) };
}

/** Whether a job could ask `entry` which kind a request is, as the council's pickup judges it; null where nobody could look. */
function classifiesOf(entry, { classifierOf }) {
  const ref = entry === null ? null : splitModelEntry(entry);
  const model = ref === null ? null : classifierOf({ provider: ref.provider, id: ref.model });
  return model === undefined ? null : inputOnlyClassifier(model);
}

/** `storedCouncil` with `change` over it: a field left out stays, null takes one away (the notes, the decision model, the members). */
function patched(before, change) {
  const next = { ...(before ? storedCouncil(before) : { ...NO_COUNCIL }) };
  next.mandate = { classes: [...next.mandate.classes], gates: [...next.mandate.gates] };
  for (const key of ["mode", "members", "rounds", "maxCostUsd", "dayUsd", "maxMinutes", "notes", "decisionModel"]) {
    if (change[key] === undefined) continue;
    if (change[key] === null) delete next[key];
    else next[key] = change[key];
  }
  for (const key of ["classes", "gates"]) if (change[key] !== undefined) next.mandate[key] = change[key];
  return next;
}

/** The words of `council` that hold a key, among those a change touches: what stands in the file already stops nobody from narrowing it. */
const heldIn = (council, changes) => councilHeldWords(council).filter((field) => changes.some((c) => c.field === (field === "notes" ? "notes" : "members")));

/**
 * The one core. `change(before)` answers the fields to change, or `{ refusal }` / `{ unchanged }`; `narrowsOnly` says why a change
 * that does anything but narrow is refused. The plan carries `before`, `after` (the worker's own reading) and `verdict`.
 */
function planCouncil({ id, paths, env, fs, change, drawn, narrowsOnly = null, live = null, models = councilModelsOf(paths, { fs }) }) {
  const at = projectAt(paths, id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const cur = at.cur;
  const before = cur.council ?? null;
  if (drawn !== undefined && drawn !== councilDrawn(before)) return { refusal: `${cur.id}'s council was changed after this page was drawn, so nothing was changed. Reload the page, and make the change on what it says now`, status: 409 };
  const asked = change(before);
  if (asked.refusal || asked.unchanged) return asked;
  const read = parsed(patched(before, asked));
  if (read.refusal) return { refusal: `rejected: ${read.refusal}` };
  let after = read.council;
  // Into decide goes one way alone, its own press on the project's page with the proof in hand (issue #1241): no form, no tool, no Undo.
  if (after.mode === "decide" && before?.mode !== "decide") return { refusal: "rejected: no change of the settings lets a council decide. That has a press of its own on the project's page, which opens once its shadow record meets the bar" };
  // Another council decides nothing until a person lets it, so the file says shadow in the same write: never a mode that its switch no longer stands beside.
  const another = (a, b) => councilSetupDigest(a, cur.members) !== councilSetupDigest(b, cur.members) || !mandateWithin(b.mandate, a.mandate);
  const undecides = before?.mode === "decide" && after.mode === "decide" && another(before, after);
  if (undecides) after = { ...after, mode: "shadow" };
  if (before === null && !councilOn(after)) return { unchanged: `${cur.id} has no council, and Off starts none: choose Advise or Shadow` };
  const moved = councilChange(before, after);
  if (moved.verdict === "same") return { unchanged: `${cur.id}'s council says this already` };
  // Judged before the words are drawn for anybody: an act that may only narrow is told what it would have widened.
  if (narrowsOnly !== null && moved.verdict !== "narrows") return { refusal: `${narrowsOnly}: ${councilChangeLines({ changes: moved.changes.filter((c) => c.how !== "narrows") }).join("; ")}. Nothing was changed` };
  const held = heldIn(after, moved.changes);
  const one = held.length === 1 && held[0] !== "notes";
  if (held.length > 0) return { refusal: `${listed(held)} ${one ? "holds" : "hold"} what looks like a key or a token, and ${one ? "goes" : "go"} to every member's provider. Take it out; nothing was changed` };
  const merged = { ...cur, council: after };
  const mutate = (list) => list.map((p) => (p.id === cur.id ? merged : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  const on = councilOn(after);
  const was = councilOn(before);
  const cost = on ? councilCostOf(after, models) : null;
  const priced = on && (!was || moved.changes.some((c) => ["members", "rounds", "maxCostUsd", "decisionModel"].includes(c.field)));
  const noStart = councilNoStart(after, cost);
  const effects = { stops: was && !on, restarts: was && on && another(before, after), moved: was, undecides };
  const costs = priced ? councilCostLines(cost, { starts: noStart === null, set: councilCostOf(after, { ...models, questions: 5 }) }) : [];
  const lines = [
    ...councilChangeLines(moved, { starts: noStart === null }),
    ...councilIdleLines(after, { classifies: classifiesOf(after.decisionModel, models), starts: noStart === null }),
    ...costs,
    ...councilEffectLines(effects, live),
    ...(on && noStart === null ? ["For requests asked from now on"] : []),
    `Kept in ${FILE}`,
  ];
  // Nothing the lines above would have told a person who was not asked: no council stopped, no record lost, no vote ended.
  const quiet = moved.verdict === "narrows" && (!was || (!effects.stops && live !== null && live.running === 0 && !(effects.restarts && live.counted > 0)));
  // Turning it off, and nothing else in the same press, only sends the person more: the page applies it at once whatever it ends, and its
  // banner says that. The fleet chat and an agent's token still ask first, since `quiet` is what they are held to.
  const offAlone = effects.stops && moved.changes.length === 1;
  const title = before === null ? `Give ${cur.id} a council` : `Change ${cur.id}'s council`;
  return projectPlan({ paths, env, mutate, planned: judged.planned, title, message: [...(noStart === null ? [] : [noStart]), ...lines].join("\n"), extra: { project: cur.id, before, after, verdict: moved.verdict, changes: moved.changes, quiet, atOnce: quiet || offAlone, ended: offAlone ? councilEndedLine(live) : null, noStart, costSaid: costs.at(-1) ?? null, effects: councilEffectLines(effects, live), needsMicros: priced && cost.holds !== "all" && cost.holds !== "unknown" ? cost.allMicros : null }, fs });
}

/** `members` with those of `put` in it as they are given, those of `drop` out of it, and in the order `order` names. */
function membersWith(members, { put = [], drop = [], order = [] }) {
  const rows = members.filter((m) => !drop.includes(m.role)).map((m) => put.find((p) => p?.role === m.role) ?? m);
  const all = [...rows, ...put.filter((p) => !rows.some((m) => m.role === p?.role))];
  const at = (m) => { const n = order.indexOf(m.role); return n < 0 ? order.length : n; };
  return all.map((m, n) => [m, n]).sort(([a, n], [b, m]) => at(a) - at(b) || n - m).map(([m]) => m);
}

/** Every setting, from the project's page, or the ones an Undo puts back: a field left out stays. `drawn` is the page's `councilDrawn`. */
export function planCouncilSettings({ params, paths, env, fs = nodeFs, models, live = null }) {
  const { project, drawn, add, remove, put, drop, order, ...change } = params;
  return planCouncil({ id: project, paths, env, fs, models, live, drawn, change: (before) => {
    const part = [add, remove, put, drop, order].some((v) => v !== undefined);
    if (!part) return change;
    // An Undo, of one change: words of the mandate in and out, and members as they were, over the council as it is now.
    if (before === null) return NONE(project);
    const mandate = add !== undefined || remove !== undefined ? mandateWith(before, { add, remove }) : {};
    if (mandate.refusal) return mandate;
    const members = put !== undefined || drop !== undefined || order !== undefined ? { members: membersWith(storedCouncil(before).members ?? [], { put, drop, order }) } : {};
    return { ...change, ...mandate, ...members };
  } });
}

const WORDS = Object.freeze([...COUNCIL_MANDATE_CLASSES, ...COUNCIL_MANDATE_GATES]);
const NONE = (project) => ({ refusal: `${project} has no council. A person gives it one on the project's Settings, with its members and their models; nothing was changed`, status: 409 });
/** The mandate with the words `add` in it and `remove` out, sorted into its two lists. A word no list has goes to the parser, which refuses it by name. */
function mandateWith(before, { add = [], remove = [] }) {
  const strange = remove.find((word) => !WORDS.includes(word));
  if (strange !== undefined) return { refusal: `${JSON.stringify(strange).slice(0, 40)} is not a kind of request a council's mandate may hold (${WORDS.join(", ")}); nothing was changed` };
  const both = add.find((word) => remove.includes(word));
  if (both !== undefined) return { refusal: `${both} is both added and taken out; nothing was changed` };
  const keep = (list, gate) => [...list.filter((word) => !remove.includes(word)), ...add.filter((word) => COUNCIL_MANDATE_GATES.includes(word) === gate && !list.includes(word))];
  return { classes: keep(before.mandate.classes, false), gates: keep(before.mandate.gates, true) };
}

/** What a council may decide, words in and words out: the fleet chat's proposal, which a person confirms whatever it does. */
export function planCouncilMandate({ params, paths, env, fs = nodeFs, models, live = null }) {
  const { project, add = [], remove = [] } = params;
  return planCouncil({ id: project, paths, env, fs, models, live, change: (before) => (before === null ? NONE(project) : mandateWith(before, { add, remove })) });
}

/** A change that only narrows: words out of the mandate, a mode further down, a lower cap on the day or the minutes. Anything else in it refuses all of it. */
export function planCouncilNarrow({ params, paths, env, fs = nodeFs, models, live = null }) {
  const { project, remove = [], ...caps } = params;
  return planCouncil({
    id: project, paths, env, fs, models, live,
    narrowsOnly: "This is for narrowing a council alone, and it would do more",
    change: (before) => {
      if (before === null) return NONE(project);
      const mandate = mandateWith(before, { remove });
      return mandate.refusal ? mandate : { ...caps, ...mandate };
    },
  });
}

/** The decision notes, drafted by the fleet chat: a person confirms them, shorter ones too. */
export function planCouncilNotes({ params, paths, env, fs = nodeFs, models, live = null }) {
  const { project, notes } = params;
  return planCouncil({ id: project, paths, env, fs, models, live, change: (before) => (before === null ? NONE(project) : { notes }) });
}

/**
 * The way back from a plan: the one change it made, undone, and nothing else. What somebody changed beside it since stays, also in the same
 * list: the words that went out of the mandate come in and the ones that came in go out, and a member goes back to what it was. A cap, the
 * mode, the notes and the decision model are one value each, which goes back to what it was before. From no council at all it is the council
 * turned off: what was typed stays in the file, for a person who turns it on again. Null where the words it would put back hold a key,
 * which no planner takes, and where all it would put back is that the council decides, which has a press of its own (council-door.mjs).
 */
export function councilBack({ project, before, after, changes }) {
  if (before === null) return { project, mode: "off" };
  if (heldIn(before, changes).length > 0) return null;
  const was = storedCouncil(before);
  const back = { project };
  for (const { field, how, words } of changes) {
    if (field.startsWith("mandate.") && Array.isArray(words)) {
      const into = how === "narrows" ? "add" : "remove";
      back[into] = [...(back[into] ?? []), ...words];
    } else if (field === "members") {
      const [from, to] = [was.members ?? [], storedCouncil(after).members ?? []];
      const same = (m) => to.some((n) => JSON.stringify(n) === JSON.stringify(m));
      back.put = from.filter((m) => !same(m));
      back.drop = to.filter((n) => !from.some((m) => m.role === n.role)).map((n) => n.role);
      back.order = from.map((m) => m.role);
    } else if (field !== "mode" || was.mode !== "decide") back[field] = was[field] ?? null;
  }
  // Nothing but the mode went, and out of decide: only the press that lets it decide goes back there.
  return Object.keys(back).length === 1 ? null : back;
}
