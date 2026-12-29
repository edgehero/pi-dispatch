/**
 * A project's council in the console's one action table (issue #1242, the WorkProjectCouncilCalm and WorkAssistant cards), each act
 * previewed, confirmed and audited through its one pipeline (`actions.mjs`) and planned by `council-plans.mjs`:
 *
 *   council-settings  every setting, a person's alone: the project page's form, and the Undo on a page's banner. A preview that only
 *                     narrows, and does nothing else a person would want to hear first, says so (`atOnce`): the page's form confirms it.
 *   council-mandate   what a council may decide, words in and out: the fleet chat proposes it, a person confirms.
 *   council-notes     the decision notes, drafted by the fleet chat: a person confirms, shorter ones too.
 *   council-narrow    the one act the fleet chat makes alone. It takes words out, a lower mode, a lower cap on the day or the minutes, and
 *                     its planner refuses anything that is not proved to narrow, so no name and no reason an agent gives widens a council.
 *   council-undo      puts back what the fleet chat narrowed: a person's press on the line where it says what it did, held to the very
 *                     body the console kept for that call (`chat-card`), so nothing else a conversation holds can open it.
 *
 * All five write the project's own entry in projects.json and nothing else.
 */
import { councilBack, planCouncilMandate, planCouncilNarrow, planCouncilNotes, planCouncilSettings } from "../council-plans.mjs";
import { projectCouncilLive } from "../council-live.mjs";
import { councilNarrowed } from "../council-chat.mjs";
import { COUNCIL_KINDS, capFor, councilBannerLines, councilEnoughLine } from "../council-words.mjs";
import { html } from "./html.mjs";
import { icon } from "./kit.mjs";
import { COUNCIL_MEMBERS_MAX } from "@edgehero/pi-dispatch/council-settings";

export const COUNCIL_ACTION_NAMES = Object.freeze(["council-settings", "council-mandate", "council-notes", "council-narrow", "council-undo"]);
/** The page's own fields: a member's three and whether it goes, by its place, and a box for each kind of request. */
export const COUNCIL_MEMBER_FIELDS = Object.freeze(["role", "model", "looks", "leave"]);
export const councilMemberField = (key, place) => `${key}-${place}`;
export const councilKindField = (word) => `may-${word}`;
const PLACES = Object.freeze(Array.from({ length: COUNCIL_MEMBERS_MAX }, (_, i) => i + 1));
const PAGE_FIELDS = Object.freeze([...PLACES.flatMap((place) => COUNCIL_MEMBER_FIELDS.map((key) => councilMemberField(key, place))), ...COUNCIL_KINDS.map(({ word }) => councilKindField(word))]);
const NUMBERS = Object.freeze(["rounds", "maxMinutes"]);
/** What an Undo sends in place of a whole list: the mandate's words back in and out, the members as they were, those that came since, and their order. */
const UNDO_PARTS = Object.freeze(["add", "remove", "put", "drop", "order"]);
const SETTINGS_FIELDS = Object.freeze(["project", "drawn", "whole", "mode", "members", "rounds", "maxCostUsd", "dayUsd", "maxMinutes", "classes", "gates", "notes", "decisionModel", ...UNDO_PARTS, ...PAGE_FIELDS]);

/** What each act takes. The narrowing one has no word for adding, for the members, the notes or the decision model. */
const COUNCIL_ACTION_FIELDS = Object.freeze({
  "council-settings": SETTINGS_FIELDS, "council-mandate": Object.freeze(["project", "add", "remove"]), "council-notes": Object.freeze(["project", "notes"]),
  "council-narrow": Object.freeze(["project", "remove", "mode", "dayUsd", "maxMinutes"]), "council-undo": Object.freeze(["project", "add", "mode", "dayUsd", "maxMinutes"]),
});

/** The actions, over the action table's own file action, its write of the projects file and its field readers. */
export function councilActions({ fileAction, write, text, BadRequest }) {
  const id = (body) => text(body, "project", { required: true, max: 64 });
  const words = (body, key) => {
    const v = body[key];
    if (v === undefined) return undefined;
    if (!Array.isArray(v) || v.length > 16 || v.some((word) => typeof word !== "string" || word.length > 40)) throw new BadRequest(`${key} must be a list of kinds of request`);
    return v;
  };
  const number = (body, key) => {
    if (body[key] === undefined || body[key] === "") return undefined;
    const n = typeof body[key] === "string" && /^\d{1,4}$/.test(body[key].trim()) ? Number(body[key]) : body[key];
    if (!Number.isSafeInteger(n)) throw new BadRequest(`${key === "rounds" ? "The rounds" : "A council's minutes"} must be a whole number`);
    return n;
  };
  const notes = (v) => {
    if (typeof v !== "string") throw new BadRequest("notes must be text");
    const said = v.replace(/\r\n?/g, "\n").trim();
    return said === "" ? null : said;
  };
  /** The page's members: each place that is filled and not taken out, in order. */
  const placed = (body) => PLACES.flatMap((place) => {
    const at = (key) => body[councilMemberField(key, place)];
    const [role, model, looksFor] = ["role", "model", "looks"].map((key) => { const v = at(key); if (v !== undefined && typeof v !== "string") throw new BadRequest(`member ${place}'s ${key} must be text`); return (v ?? "").trim(); });
    if (at("leave") === true || (role === "" && model === "")) return [];
    return [{ role, model, ...(looksFor !== "" && { looksFor }) }];
  });

  function settingsOf(body) {
    const whole = body.whole === true || body.whole === "1";
    const params = { project: id(body), drawn: text(body, "drawn", { max: 64 }) };
    for (const key of ["mode", "maxCostUsd", "dayUsd"]) { const v = text(body, key, { max: 24 }); if (v !== undefined) params[key] = v.trim(); }
    for (const key of NUMBERS) { const v = number(body, key); if (v !== undefined) params[key] = v; }
    if (body.notes !== undefined) params.notes = body.notes === null ? null : notes(body.notes);
    if (body.decisionModel !== undefined) params.decisionModel = text(body, "decisionModel", { max: 200 })?.trim() ?? null;
    if (body.members !== undefined) {
      if (body.members !== null && !Array.isArray(body.members)) throw new BadRequest("members must be a list");
      params.members = body.members;
    }
    for (const key of ["classes", "gates", "add", "remove"]) { const v = words(body, key); if (v !== undefined) params[key] = v; }
    for (const key of ["put", "drop", "order"]) {
      const v = body[key];
      if (v === undefined) continue;
      if (!Array.isArray(v) || v.length > COUNCIL_MEMBERS_MAX || v.some((one) => (key === "put" ? one === null || typeof one !== "object" || Array.isArray(one) : typeof one !== "string"))) throw new BadRequest(`${key} must be a list of members`);
      params[key] = v;
    }
    // A page sends only what is filled and ticked, so what its form leaves out is gone, and it says that it is the whole form.
    if (whole) {
      const members = placed(body);
      params.members = members.length > 0 ? members : null;
      const ticked = (gate) => COUNCIL_KINDS.filter((kind) => kind.gate === gate && body[councilKindField(kind.word)] === true).map((kind) => kind.word);
      params.classes = ticked(false);
      params.gates = ticked(true);
      params.notes ??= null;
      params.decisionModel ??= null;
    }
    return params;
  }

  /** The cap that holds every vote of the chosen models, and, where the page's own form asked, the press that puts it there, to be previewed as any change is. */
  const enoughHtml = (p, whole) => html`${councilEnoughLine(p.needsMicros)}${whole ? html` <button class="btn btn--sm" type="button" data-put="maxCostUsd" data-put-value="${capFor(p.needsMicros)}">Put $${capFor(p.needsMicros)} in the form</button>` : null}`;

  const action = (name, plan, params) => {
    // Every field is read before any is judged, so a body is held to the whole list at once.
    const read = (body) => Object.fromEntries(COUNCIL_ACTION_FIELDS[name].map((key) => [key, body[key]]));
    const base = fileAction({
      name, kind: name,
      build: async (body, ctx) => {
        const asked = params(read(body));
        // What its councils do now is in no file. Read first: the plan says by it what else the change does, and whether it may go unasked.
        const live = await projectCouncilLive({ fleet: ctx.a.fleet, project: asked.project, paths: ctx.a.paths, fs: ctx.fs });
        return plan({ params: asked, paths: ctx.a.paths, env: ctx.a.env, fs: ctx.fs, live });
      },
      target: (ctx) => ctx.a.paths.projectsFile,
      write,
      keep: (p) => ({ project: p.project, verdict: p.verdict, quiet: p.quiet, undecides: p.before?.mode === "decide" && p.after.mode !== "decide" }),
      // Issue #1241: out of decide is a person's word, so their name is on the switch too. Where Valkey does not answer, the file is enough: nothing settles by it, and a worker ends the switch.
      after: async (entry, ctx) => { const { project, undecides } = entry.payload?.kept ?? {}; if (undecides === true) await ctx.a.fleet?.councilSwitch?.close({ project, by: ctx.session?.name ?? "agent" }); },
    });
    return {
      ...base,
      async preview(body, ctx) {
        const out = await base.preview(body, ctx);
        if (!out.plan) return out;
        const { plan: p } = out;
        const enough = p.needsMicros === null ? [] : [enoughHtml(p, body.whole === true || body.whole === "1")];
        return {
          ...out, extra: { ...out.extra, atOnce: p.atOnce },
          // Why no council starts stands on its own line above what each part does: nothing under it matters until that is mended.
          ...(p.noStart === null ? {} : { about: `${p.noStart}.` }),
          // The cap that holds every vote stands under what one council costs, and first of all where the cap is too low for even one vote.
          barLines: [...(p.costSaid === null ? enough : []), ...out.summary.slice(1).filter((line) => line !== p.noStart).flatMap((line) => (line === p.costSaid ? [line, ...enough] : [line]))],
          // A first council is thirty new lines of the file, which say what the lines above said: folded, there for who wants them.
          ...(p.before === null && out.diff ? { diff: html`<details class="wf-fold"><summary>${icon("chev-r", { size: "sm" })}<b>The lines of the file</b><span>projects.json</span></summary><div class="wf-fold__b">${out.diff}</div></details>` } : {}),
        };
      },
    };
  };
  return [
    action("council-settings", planCouncilSettings, settingsOf),
    action("council-undo", planCouncilSettings, settingsOf),
    action("council-mandate", planCouncilMandate, (body) => ({ project: id(body), add: words(body, "add") ?? [], remove: words(body, "remove") ?? [] })),
    action("council-notes", planCouncilNotes, (body) => ({ project: id(body), notes: notes(body.notes) })),
    { ...action("council-narrow", planCouncilNarrow, (body) => {
      const params = { project: id(body), remove: words(body, "remove") ?? [] };
      for (const key of ["mode", "dayUsd"]) { const v = text(body, key, { max: 24 }); if (v !== undefined) params[key] = v; }
      const maxMinutes = number(body, "maxMinutes");
      return maxMinutes === undefined ? params : { ...params, maxMinutes };
    }), tells: councilNarrowed },
  ];
}

const undoWords = Object.freeze({ bar: "Set it back, from the banner", after: "Set it back as it was" });
/** Of one that decided and does no more: that comes back by its own press alone (`councilBack`). */
const undoRest = Object.freeze({ bar: "Set the rest back, from the banner. It decides again only when you let it", after: "Set the rest back. It decides again only when you let it" });
const ruleOf = (fields) => Object.freeze({
  fields, danger: false,
  undo: (out) => {
    const { project, before } = out.plan;
    if (before === null) return `Turn ${project}'s council off again`;
    if (councilBack(out.plan) !== null) return before.mode === "decide" && out.plan.after.mode !== "decide" ? undoRest : undoWords;
    return before.mode === "decide" && out.plan.after.mode !== "decide" && out.plan.changes.length === 1 ? "Let it decide again under Council in the project's Settings, once it meets the bar" : "Set it back by hand: what it held looks like a key, which no page writes back";
  },
  inverse: (out) => { const back = councilBack(out.plan); return back === null ? null : { action: "council-settings", body: back }; },
  confirmLabel: (out) => (out.plan.before !== null ? "Change the council" : out.plan.noStart === null ? "Start the council" : "Save the council"),
  // What the plan said, for the banner: a change made at once has no other place to say it. Where the banner stands is the page's own (#1309).
  bannerLines: (out) => councilBannerLines(out.plan),
  done: (out) => (out.plan.before === null ? `${out.plan.project} has a council` : out.plan.after.mode === "off" && out.plan.before.mode !== "off" ? `${out.plan.project}'s council is off` : `Changed ${out.plan.project}'s council`),
});
export const COUNCIL_WRITE_RULES = Object.freeze(Object.fromEntries(Object.entries(COUNCIL_ACTION_FIELDS).map(([name, fields]) => [name, ruleOf([...fields])])));
