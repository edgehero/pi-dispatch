/**
 * A person's changes to a project's roadmap (issue #1254, the Roadmap tab, `INT-ROADMAP-STATE`): entries of the console's
 * one action table, previewed and confirmed through its one pipeline (`actions.mjs`), each confirm through
 * `auditedWrite`; and each store write through `roadmap-person.mjs`, so the roadmap a preview was made on is the one its
 * confirm writes over (a roadmap that moved in between is refused, `stale`).
 *
 *   roadmap-move     a person's own move of an item, or of several together, to a place in a lane (each pin goes with
 *                    its item), or putting moved items back where they were (`places`, the Undo of a move: #1294).
 *   roadmap-add      add an item named by its reference or its forge address (#1294): placed at once when the last
 *                    read holds it, else asked of the host that keeps the roadmap, which reads it, then places it.
 *   roadmap-make     make a new issue on one of the project's repositories and add it (#1294): asked of that host,
 *                    which opens it with its own forge identity; previewed and confirmed as every action, never at once.
 *   roadmap-pin      pin an item where it is: no update moves it until its pin comes off.
 *   roadmap-unpin    take an item's pin off.
 *   roadmap-apply    apply an advise-mode proposal whole, or one keep-mode request (`request`, from 1).
 *   roadmap-dismiss  keep the roadmap as it is: drop the proposal, or one request.
 *
 * A person's, and an operator's agent's (the owner's decision, 8 Dec): a move, a pin, an unpin, applying and dismissing
 * are policy `unattended`, so an agent token or the fleet chat applies one at once, recorded as the agent's, and what it
 * puts in Now counts for drive. The goals and the mode are projects.json's (`roadmap-settings`, a file action in
 * actions.mjs), a person's alone, as Update now and drive's switch are.
 */
import { ROADMAP_LANE_NAMES, ROADMAP_PERSON_REFS_MAX, personItems, planPersonMove, planPersonPlaces, planProposalApply, planRequestApply, withoutRequest } from "@edgehero/pi-dispatch/roadmap-person";
import { ROADMAP_LANES, ROADMAP_REF_RE, positionsOf } from "@edgehero/pi-dispatch/roadmap-plan";
import { DRIVE_BAR, shadowBar } from "@edgehero/pi-dispatch/roadmap-drive";
import { personsNow } from "@edgehero/pi-dispatch/roadmap-store";
import { ROADMAP_ITEMS_MAX, memberRepo } from "@edgehero/pi-dispatch/roadmap-items";
import { ITEM_MAKE_AZURE_UNTESTED, ROADMAP_ASKS_MAX, itemsNamed, makeFieldsOf } from "@edgehero/pi-dispatch/roadmap-asks";
import { html } from "./html.mjs";
import { textHtml } from "./confirm-view.mjs";
import { nearlySameLines, nearlySameRefs } from "../same-task-view.mjs";
import { moveOnGoals } from "./goal-moves.mjs";

const NEEDS = Object.freeze(["roadmap"]);
const PROJECT_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;

/** A preview whose read Valkey did not answer: nothing is written at a preview, so nothing was changed. */
export const ROADMAP_UNREAD = "the deployment's Valkey did not answer the read of this roadmap, so this could not be previewed; nothing was changed; try again";

const laneName = (lane) => (lane === null || lane === undefined ? "no lane" : (ROADMAP_LANE_NAMES[lane] ?? String(lane)));

/** A refusal a preview throws and `guard` answers; the central lists' actions (list-actions.mjs) share it. */
export class Refused extends Error {}

/** What a request is, so a confirm settles that request and never the one now at its number. */
const requestKeyOf = (r) => ({ kind: r?.kind ?? null, ref: r?.ref ?? null, from: r?.from ?? null, to: r?.to ?? null, text: typeof r?.text === "string" ? r.text : null });
const sameRequest = (r, key) => (r?.kind ?? null) === key.kind && (r?.ref ?? null) === key.ref && (r?.from ?? null) === key.from && (r?.to ?? null) === key.to && (typeof r?.text === "string" ? r.text : null) === key.text;
/** The index of the request `key` names in `proposal`, or -1 when it was settled or replaced since. */
export function requestIndexOf(proposal, key) {
  return (Array.isArray(proposal?.requests) ? proposal.requests : []).findIndex((r) => sameRequest(r, key));
}
/**
 * What is left of an advise proposal once applied whole: its proposed goals, as a goals request (the goals are the
 * person's to save), or nothing.
 */
/** What an agent's drop of a whole proposal leaves: its goals, for the person (a goals request), or nothing. */
function keptGoalsOf(proposal) {
  const goals = typeof proposal?.goalsProposal === "string" ? proposal.goalsProposal : (Array.isArray(proposal?.requests) ? proposal.requests.find((r) => r?.kind === "goals" && typeof r.text === "string")?.text : undefined);
  return typeof goals === "string" ? { basis: proposal.basis ?? null, roadmap: null, requests: [{ kind: "goals", text: goals }], changes: [], at: proposal.at ?? null, jobId: proposal.jobId ?? null } : null;
}

export function afterProposalApplied(proposal) {
  if (typeof proposal?.goalsProposal !== "string") return null;
  return { basis: proposal.basis ?? null, roadmap: null, requests: [{ kind: "goals", text: proposal.goalsProposal }], changes: [], at: proposal.at ?? null, jobId: proposal.jobId ?? null };
}

export function projectOf(body) {
  const p = body?.project;
  if (typeof p !== "string" || !PROJECT_RE.test(p)) throw new Refused("project must name a project by its id");
  return p;
}
export function refOf(body) {
  const r = body?.ref;
  if (typeof r !== "string" || !ROADMAP_REF_RE.test(r)) throw new Refused("ref must name an item as the roadmap spells it, such as github:acme/web#12");
  return r;
}
function laneOf(body) {
  const l = body?.lane;
  if (!ROADMAP_LANES.includes(l)) throw new Refused("lane must be one of now, next, later and notPlanned");
  return l;
}

/** The longest list of items one move names (`refs`, `places`): the planner's own bound. */
const REFS_MAX = ROADMAP_PERSON_REFS_MAX;
const absent = (v) => v === undefined || v === null || v === "";
/** A reference the roadmap spells, or the refusal naming `field`. */
function aRef(value, field) {
  if (typeof value !== "string" || !ROADMAP_REF_RE.test(value)) throw new Refused(`${field} must name an item as the roadmap spells it, such as github:acme/web#12`);
  return value;
}
/** A place in a lane from 1 (a form sends it as text), or null where none was sent. */
function positionOf(value, field = "position") {
  if (absent(value)) return null;
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Refused(`${field} must be a place in the lane, from 1`);
  return n;
}

/**
 * What a move asks (issue #1294): `{ refs, lane, position, above, below }`, or `{ places }` to put items back where each
 * was. One item is `ref`, several `refs` (up to `REFS_MAX`, in the order they are to stand); `lane` one of the four, or
 * null to take items off the lanes (the Undo of a move of an item no lane held); at most one of `position` (from 1),
 * `above` and `below` (an item of that lane), else the lane's end. `places` (`[{ ref, lane, position? }]`) stands alone.
 *
 * `back` (issue #1363) says a move of one item is an Undo, as `places` is: the item gets back who put it in Now before, and
 * does not become the work of whoever pressed Undo. Without it an item the flow put in Now, taken out and put back, would
 * count as a person's, and drive would start it.
 */
export function moveAsked(body) {
  // Every field read once, first, so the refusals below judge the body as it was sent (and the recording test sees each).
  const { ref, refs: many, lane: l0, position: p0, above: a0, below: b0, places, back } = body ?? {};
  if (back !== undefined && back !== true) throw new Refused("back is true, for an Undo, or left out");
  if (places !== undefined) {
    if ([ref, many, l0, p0, a0, b0, back].some((v) => v !== undefined)) throw new Refused("places puts items back where they were, alone: send it without ref, refs, lane, position, above, below or back");
    if (!Array.isArray(places) || places.length === 0 || places.length > REFS_MAX) throw new Refused(`places must list 1 to ${REFS_MAX} items, each { ref, lane, position }`);
    return {
      places: places.map((p) => {
        if (p === null || typeof p !== "object" || Array.isArray(p) || Object.keys(p).some((k) => !["ref", "lane", "position"].includes(k))) throw new Refused("each of places is { ref, lane, position } only");
        const lane = p.lane === null ? null : laneOf(p);
        const position = positionOf(p.position, "a place's position");
        if (lane === null && position !== null) throw new Refused("a place off the lanes has no position");
        return { ref: aRef(p.ref, "a place's ref"), lane, position };
      }),
    };
  }
  if (ref !== undefined && many !== undefined) throw new Refused("name one item as ref, or several as refs, not both");
  let refs;
  if (many !== undefined) {
    if (!Array.isArray(many) || many.length === 0 || many.length > REFS_MAX) throw new Refused(`refs must list 1 to ${REFS_MAX} items`);
    refs = many.map((r) => aRef(r, "each of refs"));
  } else refs = [refOf({ ref })];
  const lane = l0 === null ? null : laneOf({ lane: l0 });
  const position = positionOf(p0);
  const above = absent(a0) ? null : aRef(a0, "above");
  const below = absent(b0) ? null : aRef(b0, "below");
  if ([position, above, below].filter((x) => x !== null).length > 1) throw new Refused("say where in the lane once: position, above or below");
  if (back === true && many !== undefined) throw new Refused("back puts one item back, named as ref; several go back as places");
  return { refs, lane, position, above, below, ...(back === true && { back: true }) };
}

/** A place as a sentence says it: "at 2 of 5 in Next", "off the lanes". */
export const placeWords = (lane, at, of) => (lane === null ? "off the lanes" : at === null ? `in ${laneName(lane)}` : `at ${at} of ${of} in ${laneName(lane)}`);
/** How many items a lane of `roadmap` holds. */
export const laneLength = (roadmap, lane) => (lane === null ? 0 : (roadmap?.lanes?.[lane] ?? []).length);
/** A request's number as people see it (from 1), as the index the store keeps (from 0); absent for the whole proposal. */
function requestOf(body) {
  if (body?.request === undefined || body.request === null || body.request === "") return null;
  const n = Number(body.request);
  if (!Number.isSafeInteger(n) || n < 1 || n > 1000) throw new Refused("request must be a request's number, from 1");
  return n - 1;
}

/** Who the console says did it: the session's name, or the console's word. */
/** Whose change this is, as the store records it: an operator's agent token (the fleet chat among them), or a person. */
export const roleOf = (ctx) => (ctx.session?.role === "agent" || ctx.surface === "tool" ? "agent" : "person");

export function byOf(ctx) {
  const name = typeof ctx.session?.name === "string" ? ctx.session.name : "";
  return name !== "" && name.length <= 128 && !/[\u0000-\u001f\u007f-\u009f]/.test(name) ? name : "console";
}

/** The settings projects.json holds for `project`'s roadmap, or null for a project with none. */
export function settingsOf(ctx, project) {
  try {
    const got = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
    return (Array.isArray(got?.projects) ? got.projects : []).find((p) => p.id === project)?.roadmap ?? null;
  } catch {
    return null;
  }
}

/** The project projects.json names `project` by, `{ id, members, roadmap? }`, or null. */
function projectEntryOf(ctx, project) {
  try {
    const got = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) });
    return (Array.isArray(got?.projects) ? got.projects : []).find((p) => p.id === project) ?? null;
  } catch {
    return null;
  }
}

/**
 * Issue #1294: why no host would take an ask of `project`'s roadmap, or null when one may. Only the host that serves the
 * project's roadmap trigger acts for it (roadmap-cadence.mjs), and a roadmap that is off, or that no cron trigger keeps,
 * has none. Whether that host runs is not known here: an ask no host takes expires and says so.
 */
function keptRefusal(ctx, project, settings, what) {
  if (!settings || settings.mode === "off") return `${project}'s roadmap is off, so no host keeps it to ${what}; turn it on in its Settings first. Nothing was asked`;
  let triggers;
  try {
    triggers = JSON.parse(ctx.fs.readFileSync(ctx.a.paths.triggersPath, "utf8"))?.triggers;
  } catch {
    return `the triggers file could not be read, so which host keeps ${project}'s roadmap is not known. Nothing was asked`;
  }
  const keepers = (Array.isArray(triggers) ? triggers : []).filter((t) => t?.on?.type === "cron" && t?.run?.roadmap?.project === project);
  // Issue #1359: switched off, it is no host's to act for, and what to do is the switch, never another trigger.
  if (keepers.length > 0 && keepers.every((t) => t.off === true)) return `the schedule that keeps ${project}'s roadmap is switched off, so no host would ${what}; switch it on first. Nothing was asked`;
  if (keepers.length === 0) return `no cron trigger keeps ${project}'s roadmap (run.roadmap with this project), so no host would ${what}; add one, as examples/roadmap does. Nothing was asked`;
  return null;
}

/** Where an ask puts its item, in words, before the host places it: the lane, and the place a person named. */
const askPlaceWords = ({ lane, position, above, below }) => (position !== null ? `at ${position} in ${laneName(lane)}` : above !== null ? `above ${above} in ${laneName(lane)}` : below !== null ? `below ${below} in ${laneName(lane)}` : `at the end of ${laneName(lane)}`);

/** Whether one more item in Now fills it past its limit (an ask's item, which no lane holds yet). */
function askOverNow(read, lane, ref, nowLimit) {
  const now = (read?.current?.roadmap?.lanes?.now ?? []).filter((r) => r !== ref);
  return lane === "now" && Number.isSafeInteger(nowLimit) && now.length + 1 > nowLimit ? now.length + 1 : null;
}

/** What an add or a make asks (issue #1294): the lane, and at most one place in it. */
function placeAsked({ lane: l0, position: p0, above: a0, below: b0 }) {
  const lane = laneOf({ lane: l0 });
  const position = positionOf(p0);
  const above = absent(a0) ? null : aRef(a0, "above");
  const below = absent(b0) ? null : aRef(b0, "below");
  if ([position, above, below].filter((x) => x !== null).length > 1) throw new Refused("say where in the lane once: position, above or below");
  return { lane, position, above, below };
}

/** The repository a body names, a member as projects.json spells it, or null where none was sent. */
function repositoryOf(value) {
  if (absent(value)) return null;
  if (typeof value !== "string" || value.length > 300 || !/^(github|gitlab|forgejo|azure):\S+$/.test(value)) throw new Refused("repository must be one of the project's repositories, such as github:acme/web");
  return value;
}

/** Whose forge identity opens a new issue, in words. */
const IDENTITY_WORDS = Object.freeze({ github: "its GitHub identity (with the GitHub App, a token minted with Issues write for that repository alone; with a PAT or the gh CLI, that token as it is)", gitlab: "the jobs' GitLab token", forgejo: "the jobs' Forgejo token", azure: "the jobs' Azure DevOps token" });

/** A preview's read: `{ read }` or the refusal it answers. */
export async function readFor(ctx, project) {
  const read = await ctx.a.roadmap.read(project);
  if (read.unreadable) return { refusal: ROADMAP_UNREAD, status: 503, state: "valkey" };
  if (read.current?.corrupt) return { refusal: `${project}'s stored roadmap does not decode; nothing was changed: look at it with pi-dispatch doctor` };
  return { read };
}

const writeOutcome = (out, what) => {
  if (out?.unreadable) return { invalid: `Valkey did not answer the write (${out.unreadable}), so ${what} may or may not have applied: reload the Roadmap tab before trying again`, partial: true };
  if (out?.outcome === "stale") return { invalid: `the roadmap changed since this preview, so ${what} was not applied: preview it again` };
  if (out?.outcome === "busy") return { invalid: `another change to this roadmap was being written, so ${what} was not applied: try again in a moment` };
  if (out?.outcome === "applied") return { ok: true };
  return { invalid: `${what} was not applied (${String(out?.outcome ?? "unknown")})` };
};

/** A preview's summary with the goals' lines (`moveOnGoals`) under its first one, as text, and as the bar draws them. */
export const linesWith = (goals, [head, ...lines]) => ({ summary: [head, ...goals.lines, ...lines], barLines: [...goals.bar, ...lines] });

export const guard = (fn) => async (body, ctx) => {
  try {
    return await fn(body, ctx);
  } catch (error) {
    if (error instanceof Refused) return { refusal: error.message };
    throw error;
  }
};

/**
 * A person's move, previewed (`roadmap-move`'s payload, and `roadmap-add`'s of an item the last read holds), written:
 * one compare and set, every pin with its item. `extra` joins the log row (`ask: "add"` for an add).
 */
export async function applyMove(p, ctx, extra = {}) {
  const changes = Array.isArray(p.changes) ? p.changes : [];
  const first = changes[0];
  const several = changes.length > 1;
  // One item's row is as it always was; several keep each item's change beside the first's, as an update's row does.
  const row = { outcome: "applied", kind: "person-move", ref: first.ref, from: first.from, to: first.to, ...extra, ...(several && { applied: changes.length, changes: changes.map((c) => ({ ref: c.ref, from: c.from, to: c.to, kind: "person-move", outcome: "applied" })) }) };
  const out = await ctx.a.roadmap.write(p.project, { roadmap: p.roadmap, expectedId: p.expectedId, by: byOf(ctx), role: roleOf(ctx), touched: changes.map((c) => c.ref), back: p.back === true, row });
  const said = writeOutcome(out, several ? `the move of ${changes.length} items` : extra.ask === "add" ? "the add" : "the move");
  if (!said.ok) return said;
  for (const m of Array.isArray(p.pinMoves) ? p.pinMoves : []) {
    const pinned = m.to === null ? await ctx.a.roadmap.unpin(p.project, m.ref, byOf(ctx), roleOf(ctx)) : await ctx.a.roadmap.pin(p.project, m.ref, m.to, byOf(ctx), roleOf(ctx));
    if (pinned?.unreadable) return { invalid: `the move applied, but Valkey did not answer moving the pin of ${m.ref} (${pinned.unreadable}): ${m.to === null ? "take its pin off" : `pin ${m.ref} again`} from the Roadmap tab`, partial: true };
  }
  return said;
}

/** Issue #1294: an add's or a make's ask kept for the host that keeps the roadmap, with who asked. */
async function applyAsk(p, ctx, what) {
  const out = await ctx.a.roadmap.ask(p.project, { ...p.ask, by: byOf(ctx), role: roleOf(ctx) });
  if (out?.unreadable) return { invalid: `Valkey did not answer keeping ${what} (${out.unreadable}), so it may or may not be kept: reload the Roadmap tab before asking again`, partial: true };
  if (out?.outcome === "full") return { invalid: `${p.project}'s roadmap has ${ROADMAP_ASKS_MAX} asks waiting for its host already, so ${what} was not kept: try again once some are done` };
  if (out?.outcome !== "added") return { invalid: `${what} was not kept (${String(out?.outcome ?? "unknown")}): try again` };
  return { ok: true };
}

export const ROADMAP_ACTIONS = [
  {
    name: "roadmap-move",
    kind: "roadmap-move",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const asked = moveAsked(body);
      // Putting items back (`places`) and taking one off the lanes (`lane: null`) are the board's Undo, a person's; an agent
      // token or a tool moves items into a lane (#1294).
      if ((ctx.session?.role === "agent" || ctx.surface === "tool") && (asked.places || asked.back || asked.lane === null)) throw new Refused("putting items back, or taking one off the lanes, is the Roadmap tab's Undo, a person's; an agent moves items into a lane (now, next, later or notPlanned). Nothing was moved");
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const { read } = got;
      const settings = settingsOf(ctx, project);
      const nowLimit = settings?.nowLimit ?? null;
      const planned = asked.places
        ? planPersonPlaces({ project, current: read.current, facts: read.facts, pins: read.pins, places: asked.places, nowLimit })
        : planPersonMove({ project, current: read.current, facts: read.facts, pins: read.pins, refs: asked.refs, lane: asked.lane, position: asked.position, above: asked.above, below: asked.below, nowLimit });
      if (planned.refusal) return { refusal: planned.refusal };
      if (planned.unchanged) return { unchanged: planned.unchanged };
      const { changes } = planned;
      const back = Boolean(asked.places) || asked.back === true;
      const one = changes.length === 1 ? changes[0] : null;
      // Where it goes is said once a place was asked or it stays in its lane; a move to a lane says the lane, as before.
      const placed = back || asked.position !== null || asked.above !== null || asked.below !== null;
      const at = (c) => placeWords(c.to, c.toAt, laneLength(planned.roadmap, c.to));
      const head = one
        ? (one.to === null ? `Take ${one.ref} off the lanes of ${project}'s roadmap (it is in ${laneName(one.from)})` : one.from === one.to ? `Move ${one.ref} within ${laneName(one.to)} on ${project}'s roadmap` : `${back ? "Put" : "Move"} ${one.ref} ${back ? "back " : ""}from ${laneName(one.from)} to ${laneName(one.to)} on ${project}'s roadmap`)
        : back ? `Put ${changes.length} items back where they were on ${project}'s roadmap` : `Move ${changes.length} items ${asked.lane === null ? "off the lanes" : `to ${laneName(asked.lane)}`} on ${project}'s roadmap`;
      const goals = await moveOnGoals(ctx, { project, planned, read, back, operator: roleOf(ctx) === "person" });
      return {
        target: `roadmap:${project}`,
        payload: { project, roadmap: goals.roadmap, expectedId: planned.expectedId, back, change: planned.change, changes, pinMoves: planned.pinMoves },
        ...linesWith(goals, [
          head,
          ...(one && placed && one.to !== null ? [`It then stands ${at(one)}`] : []),
          // Issue #1363: ordering an item in Now says what comes first, not that drive may start it, and the preview says so where it matters.
          ...(one && one.from === "now" && one.to === "now" && !personsNow(read.current, read.pins ?? {}, settings?.alone ?? null).has(one.ref) ? ["Drive still leaves it: nobody but the flow is known to have put it in Now, and ordering it there changes none of that. Pin it, or move it into Now from another lane, to let drive start it"] : []),
          ...(one ? [] : changes.slice(0, 12).map((c) => `${c.ref}: ${laneName(c.from)} to ${laneName(c.to)}${c.toAt !== null ? `, at ${c.toAt}` : ""}`)),
          ...(changes.length > 12 ? [`and ${changes.length - 12} more`] : []),
          ...planned.pinMoves.map((m) => (one ? (m.to === null ? "Its pin comes off with it" : `Its pin goes with it: pinned to ${laneName(m.to)}`) : m.to === null ? `${m.ref}'s pin comes off with it` : `${m.ref}'s pin goes with it, to ${laneName(m.to)}`)),
          ...(planned.overNow !== null ? [`Now then holds ${planned.overNow} items, over the project's limit of ${settings.nowLimit}: the flow asks to move one out`] : []),
          "The next update starts from this roadmap; a pinned item stays where a person put it",
          "Audited as roadmap-move, and in the roadmap's own log",
        ]),
        // Issue #1294: whether the move fills Now past its limit, for the board's drop, which applies a move at once
        // unless this says so, and then shows this preview first. Issue #1674: and whether a goal changes with it, or nobody could read that.
        extra: { overNow: planned.overNow !== null, goals: goals.felt },
      };
    }),
    async apply(entry, ctx) {
      return applyMove(entry.payload, ctx);
    },
  },
  // Issue #1294: add an item by its reference or its address. One the last read holds is placed at once, as a move; one it
  // does not hold (opened since, or past the read's bound) is asked of the host that keeps the roadmap, which reads that
  // one item and places it, never through Update now, which is a paid run of the flow.
  {
    name: "roadmap-add",
    kind: "roadmap-add",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      // Every field read once, first, so the refusals below judge the body as it was sent (and the recording test sees each).
      const { project: p0, item, repository: r0, lane, position, above, below } = body ?? {};
      const project = projectOf({ project: p0 });
      if (typeof item !== "string" || item.trim() === "" || item.length > 300) throw new Refused("item must name the item: #1589, repo#1589, owner/repo#1589, github:owner/repo#1589, or its address on the forge");
      const repository = repositoryOf(r0);
      const place = placeAsked({ lane, position, above, below });
      const entry = projectEntryOf(ctx, project);
      if (entry === null) return { refusal: `projects.json names no project ${project}; nothing was added` };
      const named = itemsNamed(item, entry.members, { repository });
      if (named.refusal) return { refusal: `${named.refusal}; nothing was added` };
      if (named.refs.length > 1) return { refusal: `${item.trim()} could be an item of ${named.refs.map((r) => r.member).join(" or ")}: say which repository (pick it beside the item, or write it as ${named.refs[0].ref}); nothing was added` };
      const { ref, member } = named.refs[0];
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const { read } = got;
      const settings = entry.roadmap ?? null;
      const nowLimit = settings?.nowLimit ?? null;
      const open = new Set(personItems(read.facts, read.current?.roadmap ?? null).map((i) => i.ref));
      if (open.has(ref)) {
        const planned = planPersonMove({ project, current: read.current, facts: read.facts, pins: read.pins, refs: [ref], ...place, nowLimit });
        if (planned.refusal) return { refusal: planned.refusal };
        if (planned.unchanged) return { unchanged: planned.unchanged };
        const one = planned.changes[0];
        const goals = await moveOnGoals(ctx, { project, planned, read, operator: roleOf(ctx) === "person" });
        return {
          target: `roadmap:${project}`,
          payload: { project, mode: "now", roadmap: goals.roadmap, expectedId: planned.expectedId, back: false, change: planned.change, changes: planned.changes, pinMoves: planned.pinMoves },
          ...linesWith(goals, [
            one.from === null ? `Add ${ref} to ${laneName(one.to)} on ${project}'s roadmap` : `Move ${ref} from ${laneName(one.from)} to ${laneName(one.to)} on ${project}'s roadmap: it is on it already`,
            `It then stands ${placeWords(one.to, one.toAt, laneLength(planned.roadmap, one.to))}`,
            ...planned.pinMoves.map((m) => (m.to === null ? "Its pin comes off with it" : `Its pin goes with it: pinned to ${laneName(m.to)}`)),
            ...(planned.overNow !== null ? [`Now then holds ${planned.overNow} items, over the project's limit of ${nowLimit}: the flow asks to move one out`] : []),
            "The next update starts from this roadmap; a pinned item stays where a person put it",
            "Audited as roadmap-add, and in the roadmap's own log",
          ]),
          extra: { overNow: planned.overNow !== null, goals: goals.felt },
        };
      }
      const kept = keptRefusal(ctx, project, settings, `read ${ref} and add it`);
      if (kept !== null) return { refusal: `${ref} is not in the last read of ${project}'s items, and ${kept}` };
      const overNow = askOverNow(read, place.lane, ref, nowLimit);
      return {
        target: `roadmap:${project}:asks`,
        payload: { project, mode: "ask", ask: { kind: "add", ref, member, ...place } },
        summary: [
          `Add ${ref} to ${laneName(place.lane)} on ${project}'s roadmap`,
          `It is not in the last read of ${project}'s items (one opened since, or one past the read's ${ROADMAP_ITEMS_MAX} items), so the host that keeps the roadmap reads it on ${member}, then puts it ${askPlaceWords(place)} as your move, within about a minute`,
          "This page shows it being added, then where it went; one closed on the forge, or no item of that repository, is not placed, and the page says why",
          ...(overNow !== null ? [`Now then holds ${overNow} items, over the project's limit of ${nowLimit}: the flow asks to move one out`] : []),
          "Audited as roadmap-add, and in the roadmap's own log as the host places it",
        ],
        extra: { overNow: overNow !== null },
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      if (p.mode === "now") return applyMove(p, ctx, { ask: "add" });
      return applyAsk(p, ctx, `the ask to add ${p.ask.ref}`);
    },
  },
  // Issue #1294: make a new issue and add it. It writes on the forge, so it is previewed and confirmed as every action is
  // (never at once, and a card the person confirms in the fleet chat): the host that keeps the roadmap opens it with its
  // own forge identity, then reads it and places it as the person's move. Azure DevOps has no lab yet, which the preview says.
  {
    name: "roadmap-make",
    kind: "roadmap-make",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const { project: p0, repository: r0, title, body: text, lane: l0, position: n0 } = body ?? {};
      const project = projectOf({ project: p0 });
      const repository = repositoryOf(r0);
      const fields = makeFieldsOf({ title, body: text });
      if (fields.refusal) throw new Refused(fields.refusal);
      const { lane, position } = placeAsked({ lane: l0, position: n0 });
      const entry = projectEntryOf(ctx, project);
      if (entry === null) return { refusal: `projects.json names no project ${project}; nothing was made` };
      const repos = (Array.isArray(entry.members) ? entry.members : []).filter((m) => memberRepo(m) !== null);
      if (repos.length === 0) return { refusal: `${project} has no repository on a forge to make an item on; nothing was made` };
      if (repository === null && repos.length > 1) return { refusal: `${project} has several repositories: say which one to make the item on (${repos.join(", ")}); nothing was made` };
      const member = repository ?? repos[0];
      if (!repos.includes(member)) return { refusal: `${member} is not one of ${project}'s repositories (${repos.join(", ")}); nothing was made` };
      const kind = memberRepo(member).kind;
      // Again now its forge is known: a title on Azure DevOps holds one character fewer.
      const own = makeFieldsOf({ ...fields, member });
      if (own.refusal) return { refusal: `${own.refusal}; nothing was made` };
      const settings = entry.roadmap ?? null;
      const kept = keptRefusal(ctx, project, settings, "make it");
      if (kept !== null) return { refusal: kept };
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const nowLimit = settings?.nowLimit ?? null;
      const overNow = askOverNow(got.read, lane, null, nowLimit);
      const where0 = askPlaceWords({ lane, position, above: null, below: null });
      // Issue #1835: the board and the Assistant show no finds beside the words, so the preview names what looks the same.
      const same = await nearlySameLines(await nearlySameRefs([{ title: fields.title, body: fields.body, member }], entry, ctx), entry, ctx);
      const lines = [
        html`Title: <b>${fields.title}</b>`,
        fields.body === null ? "No description" : `Description: as below, ${Buffer.byteLength(fields.body, "utf8")} bytes, as you wrote it`,
        `Opened on ${member} with pi-dispatch's own identity (${IDENTITY_WORDS[kind]}), and recorded as yours`,
        ...(kind === "azure" ? [ITEM_MAKE_AZURE_UNTESTED] : []),
        ...same,
        `Then put ${where0} as your move, by the host that keeps the roadmap, within about a minute; this page shows it being made, then the new issue's reference`,
        ...(overNow !== null ? [`Now then holds ${overNow} items, over the project's limit of ${nowLimit}: the flow asks to move one out`] : []),
        "Undo takes it off the lanes again; the issue stays open on the forge, since nothing is deleted on a forge",
        "Audited as roadmap-make, and in the roadmap's own log",
      ];
      return {
        target: `roadmap:${project}:asks`,
        payload: { project, ask: { kind: "make", member, title: fields.title, body: fields.body, lane, position } },
        summary: [`Make an issue on ${member} and put it in ${laneName(lane)} on ${project}'s roadmap`, `Title: ${fields.title}`, ...lines.slice(1)],
        barLines: lines,
        ...(fields.body !== null && { diff: textHtml(fields.body) }),
        extra: { overNow: overNow !== null },
      };
    }),
    async apply(entry, ctx) {
      return applyAsk(entry.payload, ctx, "the ask to make the issue");
    },
  },
  {
    name: "roadmap-pin",
    kind: "roadmap-pin",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const ref = refOf(body);
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const lane = positionsOf(got.read.current?.roadmap ?? null).get(ref)?.lane ?? null;
      if (lane === null) return { refusal: `${ref} is on no lane of ${project}'s roadmap; move it into one first` };
      if (got.read.pins?.[ref] === lane) return { unchanged: `${ref} is already pinned to ${laneName(lane)}; nothing was changed` };
      return {
        target: `roadmap:${project}:pins`,
        payload: { project, ref, lane },
        summary: [`Pin ${ref} to ${laneName(lane)} on ${project}'s roadmap`, "No update moves it, and a request about it waits until its pin comes off", "Audited as roadmap-pin, and in the roadmap's own log"],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const read = await ctx.a.roadmap.read(p.project);
      if (read.unreadable) return { invalid: `Valkey did not answer the read of the roadmap (${read.unreadable}); nothing was changed: try again` };
      const lane = positionsOf(read.current?.roadmap ?? null).get(p.ref)?.lane ?? null;
      if (lane !== p.lane) return { invalid: `${p.ref} moved since this preview (it is in ${laneName(lane)}); nothing was changed: preview the pin again` };
      const out = await ctx.a.roadmap.pin(p.project, p.ref, p.lane, byOf(ctx), roleOf(ctx));
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer the pin (${String(out?.unreadable ?? "error")}), so it may or may not be set: reload the Roadmap tab`, partial: true };
    },
  },
  {
    name: "roadmap-unpin",
    kind: "roadmap-unpin",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const ref = refOf(body);
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const lane = got.read.pins?.[ref];
      if (lane === undefined) return { unchanged: `${ref} is not pinned; nothing was changed` };
      return {
        target: `roadmap:${project}:pins`,
        payload: { project, ref, lane },
        summary: [`Take the pin off ${ref} (pinned to ${laneName(lane)}) on ${project}'s roadmap`, "The next update may move it as the project's settings allow", "Audited as roadmap-unpin, and in the roadmap's own log"],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const out = await ctx.a.roadmap.unpin(p.project, p.ref, byOf(ctx), roleOf(ctx));
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer taking the pin off (${String(out?.unreadable ?? "error")}), so it may or may not be off: reload the Roadmap tab`, partial: true };
    },
  },
  {
    name: "roadmap-apply",
    kind: "roadmap-apply",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const { project: p0, request: q0 } = body;
      const project = projectOf({ project: p0 });
      const index = requestOf({ request: q0 });
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const { read } = got;
      if (index === null) {
        const planned = planProposalApply({ project, current: read.current, proposal: read.proposal, facts: read.facts, pins: read.pins });
        if (planned.refusal) return { refusal: planned.refusal };
        const moved = planned.changes.filter((c) => c.outcome === "applied");
        const pinned = planned.changes.filter((c) => c.outcome === "pinned");
        // The proposal's forecasts are the flow's own, so none is moved along: only what the goals make of it is said.
        const goals = await moveOnGoals(ctx, { project, planned: { ...planned, changes: moved.filter((c) => c.ref !== null) }, read, forecasts: false, operator: roleOf(ctx) === "person" });
        return {
          target: `roadmap:${project}`,
          payload: { project, roadmap: planned.roadmap, expectedId: planned.expectedId, request: null, at: read.proposal.at ?? null, counts: { applied: moved.length, pinned: pinned.length } },
          ...linesWith(goals, [
            `Apply the proposal to ${project}'s roadmap: ${moved.length} change${moved.length === 1 ? "" : "s"}`,
            ...moved.slice(0, 12).map((c) => (c.ref === null ? `Reorder ${laneName(c.from)}` : `${c.ref}: ${laneName(c.from)} to ${laneName(c.to)}`)),
            ...(moved.length > 12 ? [`and ${moved.length - 12} more`] : []),
            ...(pinned.length > 0 ? [`${pinned.length} pinned item${pinned.length === 1 ? " stays" : "s stay"} where a person put ${pinned.length === 1 ? "it" : "them"}`] : []),
            "The proposal is then settled; the goals it proposes, if any, stay for you to save or keep as they are",
            "Audited as roadmap-apply, and in the roadmap's own log",
          ]),
        };
      }
      const planned = planRequestApply({ project, current: read.current, proposal: read.proposal, index, facts: read.facts, pins: read.pins });
      if (planned.refusal) return { refusal: planned.refusal };
      if (planned.goals !== undefined) return { refusal: "a goals request is saved with the goals form (Use these goals), since the goals are projects.json's; nothing was changed" };
      const goals = await moveOnGoals(ctx, { project, planned: { ...planned, changes: [planned.change] }, read, operator: roleOf(ctx) === "person" });
      return {
        target: `roadmap:${project}`,
        payload: { project, roadmap: goals.roadmap, expectedId: planned.expectedId, request: index, at: read.proposal.at ?? null, key: requestKeyOf(read.proposal.requests[index]), change: planned.change },
        ...linesWith(goals, [`Apply request ${index + 1} to ${project}'s roadmap: ${planned.change.ref} from ${laneName(planned.change.from)} to ${laneName(planned.change.to)}`, "The request is then settled", "Audited as roadmap-apply, and in the roadmap's own log"]),
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const by = byOf(ctx);
      // A request settled or replaced since the preview is never applied: its number may name another one now.
      if (p.request !== null) {
        const now = await ctx.a.roadmap.read(p.project);
        if (now.unreadable) return { invalid: `Valkey did not answer the read of the roadmap (${now.unreadable}); nothing was changed: try again` };
        if (requestIndexOf(now.proposal, p.key) < 0) return { invalid: "this request was settled or replaced since the preview; nothing was applied: look at the Roadmap tab again" };
      }
      const row = p.request === null ? { outcome: "applied", kind: "apply-proposal", ...p.counts } : { outcome: "applied", kind: "apply-request", ref: p.change.ref, from: p.change.from, to: p.change.to };
      const out = await ctx.a.roadmap.write(p.project, { roadmap: p.roadmap, expectedId: p.expectedId, by, role: roleOf(ctx), row });
      const said = writeOutcome(out, p.request === null ? "the proposal" : `request ${p.request + 1}`);
      if (!said.ok) return said;
      // A proposal a newer update put in place since the preview is that update's: it stays as it is.
      const settled = await ctx.a.roadmap.editProposal(p.project, (proposal) => {
        if (!proposal || proposal.corrupt || (proposal.at ?? null) !== p.at) return proposal;
        if (p.request === null) return afterProposalApplied(proposal);
        const at = requestIndexOf(proposal, p.key);
        return at < 0 ? proposal : withoutRequest(proposal, at);
      }, null, p.request === null ? null : { choice: "apply", by: roleOf(ctx) });
      if (settled?.unreadable || settled?.outcome === "busy") return { invalid: "the roadmap was written, but its proposal could not be marked settled: dismiss it from the Roadmap tab", partial: true };
      return { ok: true };
    },
  },
  {
    name: "roadmap-dismiss",
    kind: "roadmap-dismiss",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const { project: p0, request: q0 } = body;
      const project = projectOf({ project: p0 });
      const index = requestOf({ request: q0 });
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      const proposal = got.read.proposal;
      if (!proposal || proposal.corrupt) return { unchanged: `${project} has no proposal waiting; nothing was changed` };
      const requests = Array.isArray(proposal.requests) ? proposal.requests : [];
      if (index !== null && !requests[index]) return { refusal: `there is no request ${index + 1} (${project} has ${requests.length}); nothing was changed` };
      const request = index === null ? null : requests[index];
      // The goals are the person's (the owner's decision, 6 Dec): an agent never keeps them as they are for the person. It
      // may not drop a goals request, and dropping a whole proposal keeps its goals for the person, as applying does.
      if (roleOf(ctx) === "agent" && request?.kind === "goals") return { refusal: "new goals wait for a person: an agent may not keep the goals as they are; nothing was changed" };
      return {
        target: `roadmap:${project}:proposal`,
        payload: { project, request: index, at: typeof proposal.at === "string" ? proposal.at : null, ref: request?.ref ?? null, kind: request?.kind ?? null, key: request ? requestKeyOf(request) : null },
        summary: [
          index === null ? `Keep ${project}'s roadmap as it is: drop the proposal of ${proposal.at ?? "the last update"}` : `Keep ${project}'s roadmap as it is: drop request ${index + 1} (${request.kind === "goals" ? "new goals" : `${request.ref}: ${laneName(request.from)} to ${laneName(request.to)}`})`,
          "The roadmap does not change; the next update may ask again",
          "Audited as roadmap-dismiss, and in the roadmap's own log",
        ],
      };
    }),
    async apply(entry, ctx) {
      const p = entry.payload;
      const agent = roleOf(ctx) === "agent";
      // A proposal replaced since the preview is a new update's, never dismissed by this confirm: handed back as it is,
      // the store neither writes it nor audits (`unchanged`).
      const out = await ctx.a.roadmap.editProposal(p.project, (proposal) => {
        if (!proposal || proposal.corrupt || (proposal.at ?? null) !== p.at) return proposal;
        if (p.request === null) return agent ? keptGoalsOf(proposal) : null;
        const at = requestIndexOf(proposal, p.key);
        if (at >= 0 && agent && proposal.requests[at]?.kind === "goals") return proposal;
        return at < 0 ? proposal : withoutRequest(proposal, at);
      }, { outcome: "dismissed", kind: p.request === null ? "proposal" : "request", ref: p.ref, request: p.kind, writer: { kind: roleOf(ctx), by: byOf(ctx) } }, { choice: "keep", by: roleOf(ctx) });
      if (out?.unreadable) return { invalid: `Valkey did not answer (${out.unreadable}), so the proposal may or may not be dropped: reload the Roadmap tab`, partial: true };
      if (out?.outcome === "busy") return { invalid: "another change to this roadmap was being written; nothing was changed: try again in a moment" };
      if (out?.outcome === "unchanged") return { invalid: "this was settled, or a newer update replaced it, since the preview; nothing was dropped: look at the Roadmap tab again" };
      return { ok: true };
    },
  },
  // Issue #1254: the Roadmap tab's default view, Lanes or the Gantt, for whoever opens the project's roadmap next. A
  // person's, or an operator's agent's at once (the owner, 8 Dec): it changes how a page opens, never the roadmap.
  {
    name: "roadmap-view",
    kind: "roadmap-view",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const view = body?.view;
      if (view !== "lanes" && view !== "timeline") throw new Refused("view must be lanes or timeline");
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      if ((got.read.view ?? "lanes") === view) return { unchanged: `${project}'s roadmap already opens as ${view === "timeline" ? "the Timeline" : "the Lanes"}; nothing was changed` };
      return {
        target: `roadmap:${project}:view`,
        payload: { project, view, was: got.read.view ?? "lanes" },
        summary: [`Open ${project}'s roadmap as ${view === "timeline" ? "the Timeline (the Gantt)" : "the Lanes"} by default`, "An address that names a view still opens that one; the roadmap itself does not change", "Audited as roadmap-view"],
      };
    }),
    async apply(entry, ctx) {
      const out = await ctx.a.roadmap.setView(entry.payload.project, entry.payload.view, byOf(ctx), roleOf(ctx));
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${String(out?.unreadable ?? "error")}), so the default view may or may not be set: reload the Roadmap tab`, partial: true };
    },
  },
  // Issue #1254, drive's real starts (`CONST-TRIGGER-AUTHOR-GATE` "Roadmap drive exception"): anyone, an agent's token
  // and its tools included, switches them on (the owner's decision, 8 Dec), only in drive mode and once the shadow record
  // meets its bar, judged again at the confirm; anyone may switch them off or stop every project's drive; only a person
  // resumes.
  {
    name: "roadmap-drive-on",
    kind: "roadmap-drive-on",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const settings = settingsOf(ctx, project);
      if (settings?.mode !== "drive") return { refusal: `${project}'s roadmap is not in drive mode; set its mode to drive first (Settings on its Roadmap tab); nothing was changed` };
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      if (got.read.drive?.real) return { unchanged: `real starts are already on for ${project}; nothing was changed` };
      const bar = shadowBar(got.read.drive?.compared ?? []);
      if (!bar.met) return { refusal: `drive's shadow record is ${bar.same} of the last ${bar.compared} starts; real starts open at ${DRIVE_BAR.same} of ${DRIVE_BAR.compared}; nothing was changed` };
      return {
        target: `roadmap:${project}:drive:real`,
        payload: { project },
        summary: [`Switch drive's real starts on for ${project}`, "After each update drive starts the first issue in Now that a person, an agent, a job or a resident put there (or that is pinned there), with the drive trigger's job, when every check holds again", got.read.drive?.stopped ? "Every project's drive is stopped now: nothing starts until a person resumes it" : "Anyone may switch them off or stop every project's drive", "Audited as roadmap-drive-on"],
      };
    }),
    async apply(entry, ctx) {
      // Judged again at the confirm: the mode and the bar as they are now, never as the preview saw them.
      const project = entry.payload.project;
      if (settingsOf(ctx, project)?.mode !== "drive") return { invalid: `${project}'s roadmap is no longer in drive mode; nothing was changed` };
      const read = await ctx.a.roadmap.read(project);
      if (read.unreadable) return { invalid: `Valkey did not answer the read of the roadmap (${read.unreadable}); nothing was changed: try again` };
      const bar = shadowBar(read.drive?.compared ?? []);
      if (!bar.met) return { invalid: `drive's shadow record is now ${bar.same} of the last ${bar.compared} starts, below its bar; nothing was changed` };
      const out = await ctx.a.roadmap.driveSwitch("on", { project, by: byOf(ctx), role: roleOf(ctx) });
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${String(out?.unreadable ?? "error")}), so real starts may or may not be on: reload the Roadmap tab`, partial: true };
    },
  },
  {
    name: "roadmap-drive-off",
    kind: "roadmap-drive-off",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      if (!got.read.drive?.real) return { unchanged: `real starts are already off for ${project}; nothing was changed` };
      return { target: `roadmap:${project}:drive:real`, payload: { project }, summary: [`Switch drive's real starts off for ${project}`, "A run drive queued and not yet started is refused at pickup; drive keeps its shadow record", "Audited as roadmap-drive-off"] };
    }),
    async apply(entry, ctx) {
      const out = await ctx.a.roadmap.driveSwitch("off", { project: entry.payload.project, by: byOf(ctx), role: ctx.session?.role === "agent" ? "agent" : "person" });
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${String(out?.unreadable ?? "error")}), so real starts may or may not be off: reload the Roadmap tab`, partial: true };
    },
  },
  {
    name: "roadmap-drive-stop",
    kind: "roadmap-drive-stop",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      const project = projectOf(body);
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      if (got.read.drive?.stopped) return { unchanged: "every project's drive is already stopped; nothing was changed" };
      return { target: "roadmap-drive:stop", payload: { project }, summary: ["Stop every project's drive", "No project's drive starts a run until a person resumes it, and a run it queued and not yet started is refused at pickup", "Audited as roadmap-drive-stop"] };
    }),
    async apply(entry, ctx) {
      const out = await ctx.a.roadmap.driveSwitch("stop", { by: byOf(ctx), role: ctx.session?.role === "agent" ? "agent" : "person" });
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${String(out?.unreadable ?? "error")}), so drive may or may not be stopped: reload the Roadmap tab`, partial: true };
    },
  },
  {
    name: "roadmap-drive-resume",
    kind: "roadmap-drive-resume",
    paid: false,
    bulk: false,
    needs: NEEDS,
    preview: guard(async (body, ctx) => {
      if (ctx.session?.role === "agent" || ctx.surface === "tool") return { refusal: "only a person resumes drive; nothing was changed" };
      const project = projectOf(body);
      const got = await readFor(ctx, project);
      if (!got.read) return got;
      if (!got.read.drive?.stopped) return { unchanged: "drive is not stopped; nothing was changed" };
      return { target: "roadmap-drive:stop", payload: { project }, summary: ["Resume drive for every project", "Each project whose real starts are on starts again at its next update", "Audited as roadmap-drive-resume"] };
    }),
    async apply(_entry, ctx) {
      if (ctx.session?.role === "agent" || ctx.surface === "tool") return { invalid: "only a person resumes drive; nothing was changed" };
      const out = await ctx.a.roadmap.driveSwitch("resume", { by: byOf(ctx) });
      return out?.ok ? { ok: true } : { invalid: `Valkey did not answer (${String(out?.unreadable ?? "error")}), so drive may or may not be resumed: reload the Roadmap tab`, partial: true };
    },
  },
];

/** What a move's Undo does, in a sentence: each item back where it was. */
export function moveUndo(p) {
  const changes = Array.isArray(p?.changes) ? p.changes : [];
  if (changes.length !== 1) return `Put the ${changes.length} items back where they were`;
  const c = changes[0];
  return c.from === null ? `Take ${c.ref} off the roadmap's lanes again` : `Move ${c.ref} back to ${laneName(c.from)}, where it was`;
}
/** What a move did, in the past tense. */
export function moveDone(p) {
  const changes = Array.isArray(p?.changes) ? p.changes : [];
  if (changes.length !== 1) return p?.back ? `Put ${changes.length} items back where they were` : `Moved ${changes.length} items ${changes[0]?.to === null ? "off the lanes" : `to ${laneName(changes[0]?.to)}`}`;
  const c = changes[0];
  return c.to === null ? `Took ${c.ref} off the roadmap's lanes` : `Moved ${c.ref} to ${laneName(c.to)}`;
}

/**
 * Issue #1294: a move's way back, each item in its lane and at its place, judged against the roadmap as it is then; one
 * that came from no lane goes off the lanes again. Several, which may have come from several lanes, go back as `places`.
 */
function moveInverse(out) {
  const p = out.payload;
  const back = (c) => ({ lane: c.from, ...(c.from !== null && Number.isSafeInteger(c.fromAt) && { position: c.fromAt }) });
  const changes = Array.isArray(p.changes) ? p.changes : [];
  if (changes.length === 1) return { action: "roadmap-move", body: { project: p.project, ref: changes[0].ref, ...back(changes[0]), back: true } };
  return { action: "roadmap-move", body: { project: p.project, places: changes.map((c) => ({ ref: c.ref, ...back(c) })) } };
}

export const ROADMAP_WRITE_RULES = {
  "roadmap-move": {
    fields: ["project", "ref", "refs", "lane", "position", "above", "below", "places", "back"],
    danger: false,
    undo: (out) => moveUndo(out.payload),
    inverse: moveInverse,
    confirmLabel: () => "Move",
    done: (out) => moveDone(out.payload),
  },
  // Issue #1294: an add the last read holds undoes as its move does (off the lanes again, or back where it was); an ask
  // has no Undo until the host places it, and then its line under the board offers it.
  "roadmap-add": {
    fields: ["project", "item", "repository", "lane", "position", "above", "below"],
    danger: false,
    undo: (out) => (out.payload.mode === "now" ? moveUndo(out.payload) : "once the host has placed it, its line under the board offers Undo, which takes it off the lanes again"),
    inverse: (out) => (out.payload.mode === "now" ? moveInverse(out) : null),
    confirmLabel: () => "Add",
    done: (out) => (out.payload.mode === "now" ? (out.payload.changes?.[0]?.from === null ? `Added ${out.payload.changes[0].ref} to ${laneName(out.payload.changes[0].to)}` : moveDone(out.payload)) : `Asked the host that keeps ${out.payload.project}'s roadmap to read ${out.payload.ask.ref} and add it to ${laneName(out.payload.ask.lane)}`),
  },
  "roadmap-make": {
    fields: ["project", "repository", "title", "body", "lane", "position"],
    danger: false,
    undo: () => "once it is made and placed, its line under the board offers Undo, which takes it off the lanes; the issue stays open on the forge, since nothing is deleted on a forge",
    inverse: () => null,
    confirmLabel: () => "Make the issue",
    done: (out) => `Asked the host that keeps ${out.payload.project}'s roadmap to make an issue on ${out.payload.ask.member} and put it in ${laneName(out.payload.ask.lane)}`,
  },
  "roadmap-pin": {
    fields: ["project", "ref"],
    danger: false,
    undo: (out) => `Take the pin off ${out.payload.ref}`,
    inverse: (out) => ({ action: "roadmap-unpin", body: { project: out.payload.project, ref: out.payload.ref } }),
    confirmLabel: () => "Pin",
    done: (out) => `Pinned ${out.payload.ref} to ${laneName(out.payload.lane)}`,
  },
  "roadmap-unpin": {
    fields: ["project", "ref"],
    danger: false,
    undo: (out) => `Pin ${out.payload.ref} again`,
    inverse: (out) => ({ action: "roadmap-pin", body: { project: out.payload.project, ref: out.payload.ref } }),
    confirmLabel: () => "Take the pin off",
    done: (out) => `Took the pin off ${out.payload.ref}`,
  },
  "roadmap-apply": {
    fields: ["project", "request"],
    danger: false,
    undo: (out) => (out.payload.request === null ? "Move items back one by one from the Roadmap tab; the log lists what changed" : `Move ${out.payload.change.ref} back to ${laneName(out.payload.change.from)}`),
    inverse: (out) => (out.payload.request !== null && out.payload.change.from ? { action: "roadmap-move", body: { project: out.payload.project, ref: out.payload.change.ref, lane: out.payload.change.from, back: true } } : null),
    confirmLabel: (out) => (out.payload.request === null ? "Apply the proposal" : "Apply the request"),
    done: (out) => (out.payload.request === null ? `Applied the proposal to ${out.payload.project}'s roadmap` : `Applied request ${out.payload.request + 1}`),
  },
  "roadmap-view": {
    fields: ["project", "view"],
    danger: false,
    undo: (out) => `Open ${out.payload.project}'s roadmap as the ${out.payload.was === "timeline" ? "Timeline" : "Lanes"} by default again`,
    inverse: (out) => ({ action: "roadmap-view", body: { project: out.payload.project, view: out.payload.was } }),
    confirmLabel: () => "Make it the default",
    done: (out) => `${out.payload.project}'s roadmap opens as the ${out.payload.view === "timeline" ? "Timeline" : "Lanes"}`,
  },
  "roadmap-drive-on": {
    fields: ["project"],
    danger: true,
    undo: () => "Switch real starts off on the Roadmap tab; a run drive already started keeps running",
    inverse: (out) => ({ action: "roadmap-drive-off", body: { project: out.payload.project } }),
    confirmLabel: () => "Switch real starts on",
    done: (out) => `Real starts are on for ${out.payload.project}`,
  },
  "roadmap-drive-off": {
    fields: ["project"],
    danger: false,
    undo: () => "Switch real starts on again on the Roadmap tab, once the shadow record meets its bar",
    inverse: () => null,
    confirmLabel: () => "Switch real starts off",
    done: (out) => `Real starts are off for ${out.payload.project}`,
  },
  "roadmap-drive-stop": {
    fields: ["project"],
    danger: false,
    undo: () => "A person resumes drive on any project's Roadmap tab",
    inverse: () => null,
    confirmLabel: () => "Stop every project's drive",
    done: () => "Every project's drive is stopped",
  },
  "roadmap-drive-resume": {
    fields: ["project"],
    danger: true,
    undo: () => "Stop every project's drive again",
    inverse: (out) => ({ action: "roadmap-drive-stop", body: { project: out.payload.project } }),
    confirmLabel: () => "Resume drive",
    done: () => "Drive is resumed",
  },
  "roadmap-dismiss": {
    fields: ["project", "request"],
    danger: false,
    undo: () => "Nothing to put back: the roadmap did not change, and the next update may ask again",
    inverse: () => null,
    confirmLabel: () => "Keep as is",
    done: (out) => (out.payload.request === null ? "Dropped the proposal; the roadmap is as it was" : `Dropped request ${out.payload.request + 1}; the roadmap is as it was`),
  },
};
