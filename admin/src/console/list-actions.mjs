/**
 * Central lists (`REQ-ROADMAPS` "Central lists", `INT-ROADMAP-STATE`): entries of the console's one action table,
 * previewed and confirmed through its one pipeline (`actions.mjs`), each confirm through `auditedWrite`, and each store
 * write first in the roadmap's own audit file.
 *
 *   list-add     declare a list: an id, a name, 1 to 10 projects projects.json names, goals and a Now limit if wanted,
 *                and whether its projects' jobs and residents may move and pin its items (`projectEdits`, on unless
 *                false).
 *   list-edit    change a list's name, projects, goals, Now limit or `projectEdits` (a field left out stays as it is;
 *                an empty goals or Now limit takes it off); clears the notes of projects that went, and keeps every
 *                field of the stored declaration this console does not know (a later release's).
 *   list-delete  delete a list with its lanes, pins and log; the audit file keeps what it was.
 *   list-move    a move of an item, or of several together, to a place in a lane of a list (each pin goes with its
 *                item), or putting moved items back where they were (`places`, the Undo of a move), as `roadmap-move`.
 *   list-pin     pin an item of a list where it is.
 *   list-unpin   take an item's pin off.
 *
 * The declarations are a person's (policy person: they say which projects a list spans, its goals, its limit and
 * whether its projects' jobs and residents edit it). A move, a pin and an unpin are an operator's agent's too (policy
 * unattended), as a project's roadmap's are, whatever `projectEdits` says: it holds jobs and residents alone. A list's
 * items are the open items of its projects as their last reads hold them; no action here reads a forge. The Lists tab
 * (Projects > Lists, `panels/lists.mjs`) draws their forms and the board whose moves send `list-move` at once with an
 * Undo, as a project's board sends `roadmap-move`.
 */
import { ROADMAP_LISTS_MAX, ROADMAP_LIST_FIELDS, isListId, laterListFieldsOf, listDeclarationOf, listLabel } from "@edgehero/pi-dispatch/roadmap-lists";
import { ROADMAP_LANE_NAMES, planPersonMove, planPersonPlaces } from "@edgehero/pi-dispatch/roadmap-person";
import { positionsOf } from "@edgehero/pi-dispatch/roadmap-plan";
import { Refused, byOf, guard, laneLength, moveAsked, moveDone, moveUndo, placeWords, refOf, roleOf } from "./roadmap-actions.mjs";

const NEEDS = Object.freeze(["roadmap"]);

/** A preview whose read Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const LIST_UNREAD = "the deployment's Valkey did not answer the read of this list, so this could not be previewed; nothing was changed; try again";

const laneName = (lane) => (lane === null || lane === undefined ? "no lane" : (ROADMAP_LANE_NAMES[lane] ?? String(lane)));
const absent = (v) => v === undefined || v === null;

function listIdOf(value, field = "list") {
  if (!isListId(value)) throw new Refused(`${field} must name a list by its id: 1 to 32 lowercase letters, digits and dashes`);
  return value;
}

/** The ids projects.json names now, or null where it could not be read. */
function projectIdsOf(ctx) {
  try {
    const got = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
    return Array.isArray(got?.projects) ? got.projects.map((p) => p.id).filter((id) => typeof id === "string") : null;
  } catch {
    return null;
  }
}

/** A form's projects: a list, or one line of ids separated by commas or spaces. */
function projectsOf(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") return value.split(/[\s,]+/).filter((p) => p !== "");
  return value;
}
/** A form's Now limit: a number, or its text; empty for none. */
function nowLimitOf(value) {
  if (absent(value) || value === "") return undefined;
  const n = typeof value === "string" ? Number(value) : value;
  return Number.isSafeInteger(n) ? n : value;
}

/** A list in a sentence: its name and its id. */
const named = (list) => `${list.name} (${list.id})`;

/**
 * Issue #1346, the switch's words: the preview line of a list whose projects' jobs and residents may not edit it, and the
 * two of a change. People, operators' agents and the fleet chat move and pin its items either way.
 */
export const LIST_PROJECT_EDITS_OFF = "Its projects' jobs and residents may not move or pin its items; people, operators' agents and the fleet chat still may";
export const LIST_PROJECT_EDITS_GO_OFF = "Its projects' jobs and residents may no longer move or pin its items; people, operators' agents and the fleet chat still may";
export const LIST_PROJECT_EDITS_GO_ON = "Its projects' jobs and residents may move and pin its items again";

/** The declaration as the summary says it. */
function declarationLines(list) {
  return [
    `Projects: ${list.projects.join(", ")}`,
    `Goals: ${typeof list.goals === "string" ? `${list.goals.length} characters, as you wrote them` : "none"}`,
    `Now limit: ${Number.isSafeInteger(list.nowLimit) ? list.nowLimit : "none"}`,
    ...(list.projectEdits === false ? [LIST_PROJECT_EDITS_OFF] : []),
  ];
}

/** A preview's read of a list's board: `{ board }`, or the answer it refuses with. */
async function boardFor(ctx, id) {
  const got = await ctx.a.roadmap.lists.read(id, { projectIds: projectIdsOf(ctx) });
  if (got.unreadable) return { refusal: LIST_UNREAD, status: 503, state: "valkey" };
  if (got.corrupt) return { refusal: `list ${id}'s stored ${got.corrupt === "list" ? "declaration" : "roadmap"} does not decode; nothing was changed` };
  if (got.list === null) return { refusal: `there is no list ${id}; nothing was changed` };
  return { board: got };
}

const listWriteOutcome = (out, what) => {
  if (out?.unreadable) return { invalid: `Valkey did not answer the write (${out.unreadable}), so ${what} may or may not have applied: read the list again before trying again`, partial: true };
  if (out?.outcome === "stale") return { invalid: `the list changed since this preview, so ${what} was not applied: preview it again` };
  if (out?.outcome === "busy") return { invalid: `another change to this list was being written, so ${what} was not applied: try again in a moment` };
  if (out?.outcome === "applied") return { ok: true };
  return { invalid: `${what} was not applied (${String(out?.outcome ?? "unknown")})` };
};

/** A move's way back, as the project's (`roadmap-move`): each item to its lane and place, several as `places`. */
function moveInverse(out) {
  const p = out.payload;
  const back = (c) => ({ lane: c.from, ...(c.from !== null && Number.isSafeInteger(c.fromAt) && { position: c.fromAt }) });
  const changes = Array.isArray(p.changes) ? p.changes : [];
  if (changes.length === 1) return { action: "list-move", body: { list: p.list, ref: changes[0].ref, ...back(changes[0]) } };
  return { action: "list-move", body: { list: p.list, places: changes.map((c) => ({ ref: c.ref, ...back(c) })) } };
}

/**
 * The body of a list-add or list-edit that declares `list` as it is (an empty goals or Now limit for none; an edit names
 * `projectEdits` either way, since one that leaves it out keeps the switch as it is then).
 */
const declarationBody = (list, { edit = false } = {}) => ({ id: list.id, name: list.name, projects: [...list.projects], ...(typeof list.goals === "string" ? { goals: list.goals } : edit ? { goals: "" } : {}), ...(Number.isSafeInteger(list.nowLimit) ? { nowLimit: list.nowLimit } : edit ? { nowLimit: "" } : {}), ...(edit ? { projectEdits: list.projectEdits !== false } : list.projectEdits === false ? { projectEdits: false } : {}) });

export const LIST_ACTIONS = [
  {
    name: "list-add",
    kind: "list-add",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      // Every field read once, first, so the refusals below judge the body as it was sent.
      const { id, name, projects, goals, nowLimit, projectEdits } = body ?? {};
      listIdOf(id, "id");
      const projectIds = projectIdsOf(ctx);
      if (projectIds === null) return { refusal: "projects.json could not be read, so which projects a list may name is not known; nothing was added" };
      // `projectEdits` left out is on; a form sends it always (a hidden false before its checkbox).
      const checked = listDeclarationOf({ id, name, projects: projectsOf(projects), ...(!absent(goals) && goals !== "" && { goals }), ...(nowLimitOf(nowLimit) !== undefined && { nowLimit: nowLimitOf(nowLimit) }), ...(!absent(projectEdits) && { projectEdits }) }, { projectIds });
      if (checked.refusal) return { refusal: `${checked.refusal}; nothing was added` };
      const [got, all] = await Promise.all([ctx.a.roadmap.lists.declaration(id), ctx.a.roadmap.lists.ids()]);
      if (got.unreadable || all.unreadable) return { refusal: LIST_UNREAD, status: 503, state: "valkey" };
      if (got.list !== null) return { refusal: `a list ${id} is declared already; change it, or pick another id. Nothing was added` };
      if (all.ids.length >= ROADMAP_LISTS_MAX) return { refusal: `this deployment has ${ROADMAP_LISTS_MAX} lists, the most it keeps; delete one first. Nothing was added` };
      const { list } = checked;
      return {
        target: `roadmap-list:${id}`,
        payload: { list },
        summary: [
          `Declare the list ${named(list)}`,
          ...declarationLines(list),
          "Its items are the open items of these projects as their last reads hold them; it starts with empty lanes",
          "Kept in Valkey, never in projects.json; no drive starts from a list, and no flow keeps one",
          "Audited as list-add, and in the roadmap's own audit file",
        ],
      };
    }),
    async apply(entry, ctx) {
      const { list } = entry.payload;
      const out = await ctx.a.roadmap.lists.add(list, byOf(ctx), roleOf(ctx));
      if (out?.unreadable) return { invalid: `Valkey did not answer (${out.unreadable}), so list ${list.id} may or may not be declared: read the lists again before trying again`, partial: true };
      if (out?.outcome === "taken") return { invalid: `a list ${list.id} was declared since this preview; nothing was added` };
      if (out?.outcome === "busy") return { invalid: `a write to list ${list.id} is under way; nothing was added, try again in a moment` };
      if (out?.outcome === "full") return { invalid: `this deployment has ${ROADMAP_LISTS_MAX} lists, the most it keeps; nothing was added` };
      return out?.outcome === "added" ? { ok: true } : { invalid: `list ${list.id} was not added (${String(out?.outcome ?? "unknown")})` };
    },
  },
  {
    name: "list-edit",
    kind: "list-edit",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const { id, name, projects, goals, nowLimit, projectEdits } = body ?? {};
      listIdOf(id, "id");
      const projectIds = projectIdsOf(ctx);
      if (projectIds === null) return { refusal: "projects.json could not be read, so which projects a list may name is not known; nothing was changed" };
      const got = await ctx.a.roadmap.lists.declaration(id, { projectIds });
      if (got.unreadable) return { refusal: LIST_UNREAD, status: 503, state: "valkey" };
      if (got.list === null) return { refusal: `there is no list ${id}; nothing was changed` };
      if (got.list.corrupt) return { refusal: `list ${id}'s stored declaration does not decode; delete it and declare it again. Nothing was changed` };
      const before = got.list;
      const next = {
        id,
        name: absent(name) ? before.name : name,
        projects: absent(projects) ? before.projects : projectsOf(projects),
        ...(goals === "" ? {} : absent(goals) ? (typeof before.goals === "string" ? { goals: before.goals } : {}) : { goals }),
        ...(nowLimit === "" ? {} : absent(nowLimit) ? (Number.isSafeInteger(before.nowLimit) ? { nowLimit: before.nowLimit } : {}) : { nowLimit: nowLimitOf(nowLimit) }),
        // Left out, the switch stays as it is: a body that names none (a caller of the action API, a page an earlier
        // console drew) never turns it on.
        ...(absent(projectEdits) ? (before.projectEdits === false ? { projectEdits: false } : {}) : { projectEdits }),
      };
      const checked = listDeclarationOf(next, { projectIds });
      if (checked.refusal) return { refusal: `${checked.refusal}; nothing was changed` };
      const { list } = checked;
      const { dropped = [], ...kept } = before;
      if (JSON.stringify(list) === JSON.stringify(kept) && dropped.length === 0) return { unchanged: `list ${id} already says that; nothing was changed` };
      // Every top-level field of the stored text this console does not know (a later release's) is written back as it
      // was, from the text the confirm compares against: what this console reads of a declaration holds the known
      // fields alone, and a rewrite from that would take the rest off. `dropped` is not kept: an edit clears it.
      const later = laterListFieldsOf(got.text);
      const lines = [];
      if (list.name !== before.name) lines.push(`Name: ${before.name} to ${list.name}`);
      const added = list.projects.filter((p) => !before.projects.includes(p));
      const gone = before.projects.filter((p) => !list.projects.includes(p));
      if (added.length > 0) lines.push(`Adds the projects ${added.join(", ")}: their open items join the list's items`);
      if (gone.length > 0) lines.push(`Takes off the projects ${gone.join(", ")}: their items on its lanes are no longer open items of the list, so a change leaves them where they are and none moves them`);
      if (list.goals !== before.goals) lines.push(typeof list.goals === "string" ? `Goals: ${list.goals.length} characters, as you wrote them` : "Takes its goals off");
      if (list.nowLimit !== before.nowLimit) lines.push(`Now limit: ${before.nowLimit ?? "none"} to ${list.nowLimit ?? "none"}`);
      if ((list.projectEdits === false) !== (before.projectEdits === false)) lines.push(list.projectEdits === false ? LIST_PROJECT_EDITS_GO_OFF : LIST_PROJECT_EDITS_GO_ON);
      if (dropped.length > 0) lines.push(`Clears the note that ${dropped.map((d) => d.project).join(", ")} left it when projects.json stopped naming ${dropped.length === 1 ? "it" : "them"}`);
      return {
        target: `roadmap-list:${id}`,
        payload: { id, list, expected: got.text, before: kept, ...(Object.keys(later).length > 0 && { later }) },
        summary: [`Change the list ${named(before)}`, ...lines, "Its lanes, pins and log stay as they are", "Audited as list-edit, and in the roadmap's own audit file"],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      // The checked declaration, then the stored fields this console does not know: never one of its own (`later` holds
      // none), so nothing it checked is replaced.
      const written = p.later && typeof p.later === "object" ? { ...p.list, ...p.later } : p.list;
      const out = await ctx.a.roadmap.lists.edit(p.id, written, p.expected, byOf(ctx), roleOf(ctx));
      if (out?.unreadable) return { invalid: `Valkey did not answer (${out.unreadable}), so list ${p.id} may or may not be changed: read it again before trying again`, partial: true };
      if (out?.outcome === "stale") return { invalid: `list ${p.id} changed since this preview, so this was not applied: preview it again` };
      return out?.outcome === "changed" ? { ok: true } : { invalid: `list ${p.id} was not changed (${String(out?.outcome ?? "unknown")})` };
    },
  },
  {
    name: "list-delete",
    kind: "list-delete",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const id = listIdOf(body?.id, "id");
      const got = await ctx.a.roadmap.lists.declaration(id);
      if (got.unreadable) return { refusal: LIST_UNREAD, status: 503, state: "valkey" };
      if (got.list === null) return { unchanged: `there is no list ${id}; nothing was changed` };
      const before = got.list.corrupt ? null : got.list;
      return {
        target: `roadmap-list:${id}`,
        payload: { id, expected: got.text, before },
        summary: [
          before ? `Delete the list ${named(before)}` : `Delete list ${id}, whose stored declaration does not decode`,
          "Its lanes, pins and log go with it; the roadmap's audit file keeps what it was",
          "No project's roadmap changes, and no item on a forge",
          "Audited as list-delete, and in the roadmap's own audit file",
        ],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const out = await ctx.a.roadmap.lists.remove(p.id, p.expected, byOf(ctx), roleOf(ctx));
      if (out?.unreadable) return { invalid: `Valkey did not answer (${out.unreadable}), so list ${p.id} may or may not be deleted: read the lists again`, partial: true };
      if (out?.outcome === "stale") return { invalid: `list ${p.id} changed since this preview, so it was not deleted: preview it again` };
      if (out?.outcome === "busy") return { invalid: `a change to list ${p.id} was being written, so it was not deleted: try again in a moment` };
      return out?.outcome === "deleted" ? { ok: true } : { invalid: `list ${p.id} was not deleted (${String(out?.outcome ?? "unknown")})` };
    },
  },
  {
    name: "list-move",
    kind: "list-move",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      // Every field read once, by name, so the refusals judge the body as it was sent (and the recording test sees each).
      const { list: l0, ref, refs, lane, position, above, below, places } = body ?? {};
      const id = listIdOf(l0);
      const asked = moveAsked({ ref, refs, lane, position, above, below, places });
      // Putting items back (`places`) and taking one off the lanes (`lane: null`) are a move's Undo, a person's; an agent
      // moves items into a lane, as on a project's roadmap.
      if ((ctx.session?.role === "agent" || ctx.surface === "tool") && (asked.places || asked.lane === null)) throw new Refused("putting items back, or taking one off the lanes, is a move's Undo, a person's; an agent moves items into a lane (now, next, later or notPlanned). Nothing was moved");
      const got = await boardFor(ctx, id);
      if (!got.board) return got;
      const { board } = got;
      const nowLimit = board.list.nowLimit ?? null;
      const args = { project: listLabel(id), current: board.current, facts: board.facts, pins: board.pins, nowLimit };
      const planned = asked.places ? planPersonPlaces({ ...args, places: asked.places }) : planPersonMove({ ...args, refs: asked.refs, lane: asked.lane, position: asked.position, above: asked.above, below: asked.below });
      if (planned.refusal) return { refusal: planned.refusal };
      if (planned.unchanged) return { unchanged: planned.unchanged };
      const { changes } = planned;
      const back = Boolean(asked.places);
      const one = changes.length === 1 ? changes[0] : null;
      const placed = back || asked.position !== null || asked.above !== null || asked.below !== null;
      const at = (c) => placeWords(c.to, c.toAt, laneLength(planned.roadmap, c.to));
      const where = `the list ${named(board.list)}`;
      const head = one
        ? (one.to === null ? `Take ${one.ref} off the lanes of ${where} (it is in ${laneName(one.from)})` : one.from === one.to ? `Move ${one.ref} within ${laneName(one.to)} on ${where}` : `${back ? "Put" : "Move"} ${one.ref} ${back ? "back " : ""}from ${laneName(one.from)} to ${laneName(one.to)} on ${where}`)
        : back ? `Put ${changes.length} items back where they were on ${where}` : `Move ${changes.length} items ${asked.lane === null ? "off the lanes" : `to ${laneName(asked.lane)}`} on ${where}`;
      return {
        target: `roadmap-list:${id}`,
        payload: { list: id, roadmap: planned.roadmap, expectedId: planned.expectedId, back, change: planned.change, changes, pinMoves: planned.pinMoves },
        summary: [
          head,
          ...(one && placed && one.to !== null ? [`It then stands ${at(one)}`] : []),
          ...(one ? [] : changes.slice(0, 12).map((c) => `${c.ref}: ${laneName(c.from)} to ${laneName(c.to)}${c.toAt !== null ? `, at ${c.toAt}` : ""}`)),
          ...(changes.length > 12 ? [`and ${changes.length - 12} more`] : []),
          ...planned.pinMoves.map((m) => (one ? (m.to === null ? "Its pin comes off with it" : `Its pin goes with it: pinned to ${laneName(m.to)}`) : m.to === null ? `${m.ref}'s pin comes off with it` : `${m.ref}'s pin goes with it, to ${laneName(m.to)}`)),
          ...(planned.overNow !== null ? [`Now then holds ${planned.overNow} items, over the list's limit of ${nowLimit}`] : []),
          "The list's lanes only: no project's roadmap changes, and a list's Now starts nothing (drive starts from a project's Now)",
          "Audited as list-move, and in the list's own log",
        ],
        extra: { overNow: planned.overNow !== null },
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      // The list may have been deleted since the preview: a move never writes the lanes of a list no one declares.
      const declared = await ctx.a.roadmap.lists.declaration(p.list, { projectIds: projectIdsOf(ctx), keep: true });
      if (declared?.unreadable) return { invalid: `Valkey did not answer (${declared.unreadable}), so list ${p.list} was not moved; try again` };
      if (declared?.list === null || declared?.list === undefined) return { invalid: `list ${p.list} was deleted since this preview; nothing was moved` };
      const changes = Array.isArray(p.changes) ? p.changes : [];
      const first = changes[0];
      const several = changes.length > 1;
      const row = { outcome: "applied", kind: "person-move", ref: first.ref, from: first.from, to: first.to, ...(several && { applied: changes.length, changes: changes.map((c) => ({ ref: c.ref, from: c.from, to: c.to, kind: "person-move", outcome: "applied" })) }) };
      const out = await ctx.a.roadmap.lists.write(p.list, { roadmap: p.roadmap, expectedId: p.expectedId, by: byOf(ctx), role: roleOf(ctx), touched: changes.map((c) => c.ref), row });
      const said = listWriteOutcome(out, several ? `the move of ${changes.length} items` : "the move");
      if (!said.ok) return said;
      for (const m of Array.isArray(p.pinMoves) ? p.pinMoves : []) {
        const pinned = m.to === null ? await ctx.a.roadmap.lists.unpin(p.list, m.ref, byOf(ctx), roleOf(ctx)) : await ctx.a.roadmap.lists.pin(p.list, m.ref, m.to, byOf(ctx), roleOf(ctx));
        if (pinned?.unreadable) return { invalid: `the move applied, but Valkey did not answer moving the pin of ${m.ref} (${pinned.unreadable}): ${m.to === null ? "take its pin off" : `pin ${m.ref} again`}`, partial: true };
      }
      return said;
    },
  },
  {
    name: "list-pin",
    kind: "list-pin",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const id = listIdOf(body?.list);
      const ref = refOf(body);
      const got = await boardFor(ctx, id);
      if (!got.board) return got;
      const { board } = got;
      if (!board.facts.items.some((i) => i.ref === ref)) return { refusal: `${ref} is not an open item of ${listLabel(id)} as last read; nothing was changed` };
      const lane = positionsOf(board.current.roadmap).get(ref)?.lane ?? null;
      if (lane === null) return { refusal: `${ref} is on no lane of ${listLabel(id)}; move it into one first` };
      if (board.pins?.[ref] === lane) return { unchanged: `${ref} is already pinned to ${laneName(lane)}; nothing was changed` };
      return {
        target: `roadmap-list:${id}:pins`,
        payload: { list: id, ref, lane },
        summary: [`Pin ${ref} to ${laneName(lane)} on the list ${named(board.list)}`, "No job or resident moves it on this list until its pin comes off", "Audited as list-pin, and in the list's own audit rows"],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const read = await ctx.a.roadmap.lists.read(p.list, { projectIds: projectIdsOf(ctx), keep: true });
      if (read.unreadable) return { invalid: `Valkey did not answer the read of the list (${read.unreadable}); nothing was changed: try again` };
      if (!read.list) return { invalid: `list ${p.list} is gone or does not decode; nothing was changed` };
      const lane = positionsOf(read.current?.roadmap ?? null).get(p.ref)?.lane ?? null;
      if (lane !== p.lane) return { invalid: `${p.ref} moved since this preview (it is in ${laneName(lane)}); nothing was changed: preview the pin again` };
      const out = await ctx.a.roadmap.lists.pin(p.list, p.ref, p.lane, byOf(ctx), roleOf(ctx));
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer the pin (${String(out?.unreadable ?? "error")}), so it may or may not be set: read the list again`, partial: true };
    },
  },
  {
    name: "list-unpin",
    kind: "list-unpin",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const id = listIdOf(body?.list);
      const ref = refOf(body);
      const got = await boardFor(ctx, id);
      if (!got.board) return got;
      const lane = got.board.pins?.[ref];
      if (lane === undefined) return { unchanged: `${ref} is not pinned on ${listLabel(id)}; nothing was changed` };
      return {
        target: `roadmap-list:${id}:pins`,
        payload: { list: id, ref, lane },
        summary: [`Take the pin off ${ref} (pinned to ${laneName(lane)}) on the list ${named(got.board.list)}`, "Jobs and residents of its projects may move it again", "Audited as list-unpin, and in the list's own audit rows"],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const out = await ctx.a.roadmap.lists.unpin(p.list, p.ref, byOf(ctx), roleOf(ctx));
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer taking the pin off (${String(out?.unreadable ?? "error")}), so it may or may not be off: read the list again`, partial: true };
    },
  },
];

export const LIST_WRITE_RULES = {
  "list-add": {
    fields: [...ROADMAP_LIST_FIELDS],
    danger: false,
    undo: (out) => `Delete the list ${out.payload.list.id} again`,
    inverse: (out) => ({ action: "list-delete", body: { id: out.payload.list.id } }),
    confirmLabel: () => "Declare the list",
    done: (out) => `Declared the list ${named(out.payload.list)}`,
  },
  "list-edit": {
    fields: [...ROADMAP_LIST_FIELDS],
    danger: false,
    undo: (out) => `Change the list ${out.payload.id} back to what it said`,
    inverse: (out) => ({ action: "list-edit", body: declarationBody(out.payload.before, { edit: true }) }),
    confirmLabel: () => "Change the list",
    done: (out) => `Changed the list ${named(out.payload.list)}`,
  },
  "list-delete": {
    fields: ["id"],
    danger: true,
    undo: (out) => (out.payload.before ? `Declare the list ${out.payload.id} again; its lanes, pins and log do not come back` : "No undo: the declaration did not decode, so it cannot be declared again as it was"),
    inverse: (out) => (out.payload.before ? { action: "list-add", body: declarationBody(out.payload.before) } : null),
    confirmLabel: (out) => `Delete the list ${out.payload.id}`,
    done: (out) => `Deleted the list ${out.payload.id}`,
  },
  "list-move": {
    fields: ["list", "ref", "refs", "lane", "position", "above", "below", "places"],
    danger: false,
    undo: (out) => moveUndo(out.payload).replace("the roadmap's lanes", "the list's lanes"),
    inverse: moveInverse,
    confirmLabel: () => "Move",
    done: (out) => moveDone(out.payload).replace("the roadmap's lanes", "the list's lanes"),
  },
  "list-pin": {
    fields: ["list", "ref"],
    danger: false,
    undo: (out) => `Take the pin off ${out.payload.ref}`,
    inverse: (out) => ({ action: "list-unpin", body: { list: out.payload.list, ref: out.payload.ref } }),
    confirmLabel: () => "Pin",
    done: (out) => `Pinned ${out.payload.ref} to ${laneName(out.payload.lane)} on list ${out.payload.list}`,
  },
  "list-unpin": {
    fields: ["list", "ref"],
    danger: false,
    undo: (out) => `Pin ${out.payload.ref} again`,
    inverse: (out) => ({ action: "list-pin", body: { list: out.payload.list, ref: out.payload.ref } }),
    confirmLabel: () => "Take the pin off",
    done: (out) => `Took the pin off ${out.payload.ref} on list ${out.payload.list}`,
  },
};
