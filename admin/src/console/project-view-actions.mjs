/**
 * A project's own views changed (issue #1328, `INT-PROJECT-VIEW`): entries of the console's one action table, previewed and confirmed
 * through its one pipeline (`actions.mjs`), each confirm through `auditedWrite` and each store write first in the views' own audit file.
 *
 *   project-view-set         make a view, or change the one a person looks at (`digest` is what they saw): a whole `spec`, or the New view
 *                            form's own fields (`project-view-form.mjs`).
 *   project-view-delete      delete a view; the project opens with the built-in board where it opened with that one.
 *   project-view-default     which view the project opens with: the built-in board, an adopted one or one of its repository's.
 *   project-view-propose     ask for a view: an agent's token or the fleet chat. It is kept beside the views and shows nothing.
 *   project-view-adopt       make a proposal the project's own, over a view of its name only where the person said so (`replace`).
 *   project-view-dismiss     take a proposal off the list.
 *   project-view-repository  whose `.pi/views/` files are the project's too, or none.
 *
 * WHO. A view is a person's to make, change, delete and adopt, and the repository a person's to choose. An agent proposes, and may
 * switch the default among views that stand, since each of those was adopted. That is held twice: by the policy (action-policy.mjs) and
 * by the store, which refuses an agent's name on any act of a person. No page a job wrote asks for one of the person's acts
 * (`PAGE_UNASKABLE`): a proposal is how a job asks.
 */
import { PROJECT_VIEW_DEFAULT_ID, isProjectViewId, judgeProjectView, projectViewRefusalText } from "@edgehero/pi-dispatch/project-view";
import { projectViewDigest } from "@edgehero/pi-dispatch/project-view-store";
import { PROJECT_ID_RE } from "@edgehero/pi-dispatch/projects";
import { Refused, byOf, guard, roleOf } from "./roadmap-actions.mjs";
import { decidingWords } from "../project-view-page-file.mjs";
import { CUSTOM_VIEW_OFF, customViewOff } from "./project-view-custom.mjs";
import { isCustomView } from "./project-view-custom-draw.mjs";
import { madeText, viewShape } from "./project-view-draw.mjs";
import { VIEW_FORM_FIELDS, isViewForm, specFromForm } from "./project-view-form.mjs";

const NEEDS = Object.freeze(["projectViews"]);
export const VIEWS_UNREAD = "the deployment's Valkey did not answer the read of this project's views, so this could not be previewed; nothing was changed; try again";
const operatorView = Object.freeze({ role: "operator" });
const absent = (v) => v === undefined || v === null || v === "";

// Each preview reads its fields once and first, so every refusal judges the body as it was sent.
function projectFor(id, ctx) {
  if (typeof id !== "string" || !PROJECT_ID_RE.test(id)) throw new Refused("project must be a project id (lowercase letters, digits and '-', at most 32 characters)");
  let projects = null;
  try { projects = ctx.a.rm?.readProjects?.({ projectsPath: ctx.a.paths?.projectsFile ?? null, ...(ctx.fs ? { fs: ctx.fs } : {}) })?.projects ?? null; } catch { projects = null; }
  if (!Array.isArray(projects)) throw new Refused("the projects file could not be read, so which projects there are is not known; nothing was changed");
  const project = projects.find((p) => p?.id === id);
  if (project === undefined) throw new Refused("there is no project of that id; nothing was changed");
  return project;
}
/** The spec of a form or a tool, an object or its JSON, judged: what is wrong with it is said by its field. */
function specOf(value, id) {
  const judged = judgeProjectView(value, id === undefined ? {} : { id });
  if (!judged.ok) throw new Refused(`${projectViewRefusalText(judged)}; nothing was changed`);
  return judged.view;
}
const idOf = (value, field = "view") => { if (!isProjectViewId(value) && value !== PROJECT_VIEW_DEFAULT_ID) throw new Refused(`${field} must name a view by its id: 1 to 32 lowercase letters, digits and '-', starting with a letter or a digit`); return value; };
const digestOf = (value) => { if (absent(value)) return null; if (typeof value !== "string" || !/^[0-9a-f]{16}$/.test(value)) throw new Refused("digest must be the view's, as the page showed it"); return value; };

/** The project's views at a preview, or the answer it refuses with. */
async function stateFor(ctx, project) {
  const state = await ctx.a.projectViews.read(project);
  if (state.unread) return { refusal: VIEWS_UNREAD, status: 503, state: "valkey" };
  if (state.wrong) return { refusal: `the project's kept views ${state.wrong === "newer" ? "were written by a newer pi-dispatch: upgrade this console first" : "could not be understood: restore them from a backup, or see docs/project-views.md"}; nothing was changed` };
  return { held: state };
}
/** An adopted view, never a repository's file: that one is changed where it is kept. */
const adoptedOf = (state, id) => state.views.find((v) => v.id === id && v.by?.kind !== "repository") ?? null;
const shapeLines = (spec) => viewShape(spec, operatorView).map(([k, v]) => `${k}: ${v}`);
const named = (spec) => (typeof spec?.title === "string" ? `${spec.title} (${spec.id})` : spec?.id);
/** Whether a change goes over a view this release cannot read: what it was cannot be put back. */
const overUnread = (p) => p.before === null && (p.expect ?? p.replace ?? null) !== null;
const isNew = (p) => p.before === null && !overUnread(p);
const UNREAD_BEFORE = "No undo: this release cannot read the view it replaces, so that one cannot be made again";
/** The view drawn small in the preview's own bar, for a person's page: an operator's own reads, and none where they could not be made in time. */
async function drawn(ctx, project, entry, { words = [], kept = false } = {}) {
  if (typeof ctx.a.drawProjectView !== "function" || ctx.session?.role !== "operator" || ctx.surface === "tool") return {};
  const html = await ctx.a.drawProjectView(project, entry, { words, kept }).catch(() => null);
  // What a person agrees to is the page itself: one that could not be drawn is not asked about. A view of the console's own parts is said in its lines.
  if (html === null && isCustomView(entry.spec)) throw new Refused("the page could not be drawn for you to look at, because this project's numbers did not come in time; nothing was changed; try again");
  if (isCustomView(entry.spec) && !kept && !/<iframe /.test(String(html))) throw new Refused("the page could not be drawn for you to look at, because whose it is could not be read now; nothing was changed; try again");
  return html === null ? {} : { look: html };
}

/**
 * Issue #1329: the page of a custom view, read as anyone may open it, for the person who makes or adopts it: null for any other view, else
 * what the reader gave with the preview's `lines` and the page's deciding `words`, or a refusal. A page nobody could be shown here is not adopted here.
 */
async function pageOf(ctx, project, spec) {
  if (spec.layout !== "custom") return null;
  const off = typeof ctx.a.readViewPage !== "function" ? "scripts" : customViewOff(ctx.a.artifactSettings?.(), project);
  if (off !== null) throw new Refused(`${CUSTOM_VIEW_OFF[off]} So this page cannot be shown to you first; nothing was changed`);
  const got = await ctx.a.readViewPage(spec.page, { project: project.id });
  if (got.refusal) throw new Refused(got.refusal);
  if (spec.page.sha256 !== undefined && spec.page.sha256 !== got.sha256) throw new Refused("the run's file is not the page this view was made with any more; nothing was changed");
  const words = decidingWords(got.text);
  return {
    ...got,
    lines: [
      spec.page.resident === undefined ? "This exact page is kept with the view, whatever becomes of the run's file" : `The page stays ${spec.page.resident}'s: the view shows each later version of it without asking you again`,
      "It gets the view's numbers: ids, amounts, fixed words and times, never a title. It can confirm nothing",
    ],
    words,
  };
}
/** The page's deciding words as a line, where the preview has no drawing to say them over (a tool's answer, or one not made in time). */
const wordsLine = (page, drawing) => (page === null || page.words.length === 0 || drawing.look !== undefined ? [] : [`It says ${page.words.join(", ")}, as the console's own buttons do: check that it is not made to be mistaken for the console`]);
/** The same page at the Confirm, or why the change is not made: what was previewed is what is kept. */
async function pageAgain(p, ctx) {
  if (p.page === undefined) return {};
  const got = await ctx.a.readViewPage(p.spec.page, { project: p.project });
  if (got.refusal) return { invalid: got.refusal };
  if (got.sha256 !== p.page) return { invalid: "the page changed since this preview: preview it again; nothing was changed" };
  return p.spec.page.run === undefined ? {} : { text: got.text };
}

const OUTCOMES = Object.freeze({
  stale: "it changed since this preview: preview it again",
  busy: "another change to this project's views was being written: try again in a moment",
  full: "the project has as many as it may have: delete or dismiss one first",
  taken: "the project has a view of that name, which adopting never writes over unless you say so",
  missing: "it is no longer there",
  corrupt: "what is kept could not be understood; see docs/project-views.md",
  newer: "what is kept was written by a newer pi-dispatch: upgrade this console first",
  refused: "only a person may do that",
});
const outcomeOf = (out, what) => {
  // Its row is written before anything else, so a console that cannot write one has changed nothing; any other silence may have.
  if (out?.unreadable === "no-logs-dir") return { invalid: `${what} was not applied: this console has no logs directory to record it in` };
  if (out?.unreadable) return { invalid: `Valkey did not answer (${out.unreadable}), so whether ${what} was applied is not known: read the views again before trying again`, partial: true };
  if (out?.outcome === "applied" || out?.outcome === "unchanged") return { ok: true };
  if (out?.outcome === "invalid") return { invalid: `${what} was not applied: ${projectViewRefusalText(out)}` };
  return { invalid: `${what} was not applied: ${OUTCOMES[out?.outcome] ?? "why is not known"}` };
};
/** Whose act it is, as the store keeps it: the fleet chat's call carries the person it is for, whose name stays in the audit row. */
const actorOf = (ctx) => (roleOf(ctx) === "person" ? { kind: "person", name: byOf(ctx) } : { kind: ctx.forPerson ? "chat" : "agent", ...(ctx.forPerson ? {} : { name: byOf(ctx) }) });

const entry = (name, preview, apply) => ({ name, kind: name, paid: false, bulk: false, needs: NEEDS, preview: guard(preview), apply });

export const PROJECT_VIEW_ACTIONS = [
  entry("project-view-set", async (body, ctx) => {
    const { project: id, spec: sent, digest } = body ?? {};
    // The form's own fields, each read before anything is judged, so what this action takes is one list.
    const boxes = Object.fromEntries(VIEW_FORM_FIELDS.map((field) => [field, body?.[field]]));
    const { view } = boxes;
    const project = projectFor(id, ctx);
    const form = isViewForm({ ...boxes, spec: sent });
    const whole = form ? null : specOf(sent);
    const expect = digestOf(digest);
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    // The New view form sends its fields, which one view's own columns and labels are put back into: judged as any spec is.
    const spec = whole ?? specOf(specFromForm(boxes, absent(view) ? null : adoptedOf(got.held, idOf(view))?.spec ?? { id: idOf(view) }));
    const held = adoptedOf(got.held, spec.id);
    if (expect === null && held !== null) return { refusal: `the project has a view called ${spec.id}: open it to change it, or give this one another id` };
    if (expect !== null && held?.digest !== expect) return { refusal: `the view ${spec.id} changed or went since this page was drawn: reload it and change it again` };
    if (held?.digest === projectViewDigest(spec)) return { unchanged: `the view ${spec.id} already is so; nothing was changed` };
    // An Undo and a change of its words name the page the view keeps already, which needs no second reading of it.
    const page = held?.spec?.page?.sha256 !== undefined && JSON.stringify(held.spec.page) === JSON.stringify(spec.page) ? null : await pageOf(ctx, project, spec);
    const covers = got.held.views.some((v) => v.id === spec.id && v.by?.kind === "repository");
    const drawing = await drawn(ctx, project.id, { id: spec.id, spec }, { words: page?.words, kept: page === null });
    return {
      target: `project-view:${project.id}:${spec.id}`,
      payload: { project: project.id, spec, expect, before: held?.spec ?? null, ...(page !== null && { page: page.sha256 }) },
      summary: [`${held === null ? "Make" : "Change"} the view ${named(spec)} of ${project.id}`, ...shapeLines(spec), ...(page?.lines ?? []), ...wordsLine(page, drawing), ...(covers ? [`The repository has a view called ${spec.id} too: this one stands over it`] : []), "It shows what those pages show each person already, and changes nothing else", "Audited as project-view-set, and in the views' own audit rows"],
      ...drawing,
    };
  }, async ({ payload: p }, ctx) => {
    const page = await pageAgain(p, ctx);
    if (page.invalid) return page;
    const spec = page.text === undefined ? p.spec : { ...p.spec, page: { ...p.spec.page, sha256: p.page } };
    return outcomeOf(await ctx.a.projectViews.set(p.project, spec, { by: actorOf(ctx), expect: p.expect, page: page.text ?? null }), "the view");
  }),

  entry("project-view-delete", async (body, ctx) => {
    const { project: of, view, digest } = body ?? {};
    const project = projectFor(of, ctx);
    const id = idOf(view);
    const expect = digestOf(digest);
    if (id === PROJECT_VIEW_DEFAULT_ID) return { refusal: "the work board is built in: it can be neither changed nor deleted" };
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    const held = adoptedOf(got.held, id);
    if (held === null) return { refusal: got.held.views.some((v) => v.id === id) ? `the view ${id} is a file of the repository: it goes when the file does` : `the project has no view called ${id}; nothing was changed` };
    if (expect !== null && held.digest !== expect) return { refusal: `the view ${id} changed since this page was drawn: reload it first` };
    return {
      target: `project-view:${project.id}:${id}`,
      payload: { project: project.id, view: id, digest: held.digest, before: held.spec, wasDefault: got.held.default === id },
      summary: [`Delete the view ${named(held.spec) ?? id} of ${project.id}, ${madeText(held, operatorView)}`, ...(got.held.default === id ? ["The project opens with it: it will open with the work board"] : []), ...(got.held.covered.includes(id) ? [`The repository's own view called ${id} shows in its place`] : []), "Audited as project-view-delete, and in the views' own audit rows"],
    };
  }, async ({ payload: p }, ctx) => outcomeOf(await ctx.a.projectViews.remove(p.project, p.view, { by: actorOf(ctx), expect: p.digest }), "the delete")),

  entry("project-view-default", async (body, ctx) => {
    const { project: of, view } = body ?? {};
    const project = projectFor(of, ctx);
    const id = absent(view) ? PROJECT_VIEW_DEFAULT_ID : idOf(view);
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    const state = got.held;
    const was = state.missingDefault ?? state.default ?? null;
    if (id !== PROJECT_VIEW_DEFAULT_ID && !state.views.some((v) => v.id === id && v.spec !== null)) {
      const waits = (state.proposals ?? []).some((p) => p.id === id);
      const unread = state.views.some((v) => v.id === id);
      return { refusal: `${unread ? `this release cannot read the view ${id}, so no project can open with it` : waits ? `the view ${id} is only proposed: a person adopts it first` : `the project has no view called ${id}`}. It has ${[PROJECT_VIEW_DEFAULT_ID, ...state.views.filter((v) => v.spec !== null).map((v) => v.id)].join(", ")}` };
    }
    if ((id === PROJECT_VIEW_DEFAULT_ID ? null : id) === was) return { unchanged: `${project.id} already opens with ${id}; nothing was changed` };
    return {
      target: `project-view:${project.id}:default`,
      payload: { project: project.id, view: id, was, files: state.views.filter((v) => v.by?.kind === "repository" && v.spec !== null).map((v) => v.id) },
      summary: [`Open ${project.id} with the view ${id}`, `It opens with ${was ?? PROJECT_VIEW_DEFAULT_ID} now`, "Every view stays where it is", "Audited as project-view-default, and in the views' own audit rows"],
    };
  }, async ({ payload: p }, ctx) => outcomeOf(await ctx.a.projectViews.setDefault(p.project, p.view, { by: actorOf(ctx), files: p.files, expect: p.was }), "the choice")),

  entry("project-view-propose", async (body, ctx) => {
    const { project: id, spec: sent } = body ?? {};
    // A proposal of the Assistant's that waited for the person's Confirm is made in their session, and stays the Assistant's: they adopt it as any other.
    const chat = roleOf(ctx) === "person" && typeof ctx.asked?.chat === "string";
    if (roleOf(ctx) === "person" && !chat) return { refusal: "a person makes a view with New view; a proposal is an agent's, for a person to adopt" };
    const project = projectFor(id, ctx);
    const spec = specOf(sent);
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    if (got.held.proposals === null) return { refusal: "the project's kept proposals could not be understood, so nothing was proposed" };
    const digest = projectViewDigest(spec);
    if (got.held.proposals.some((p) => p.digest === digest)) return { unchanged: `the same view already waits for a person in ${project.id}; nothing was changed` };
    if (adoptedOf(got.held, spec.id)?.digest === digest) return { unchanged: `${project.id} already has this view; nothing was changed` };
    return {
      target: `project-view:${project.id}:proposals`,
      payload: { project: project.id, spec, ...(chat ? { chat: true } : {}) },
      summary: [`Propose the view ${spec.id} for ${project.id}`, ...shapeLines(spec), "It shows nothing until a person adopts it, and goes after 30 days", "Audited as project-view-propose, and in the views' own audit rows"],
    };
  }, async ({ payload: p }, ctx) => outcomeOf(await ctx.a.projectViews.propose(p.project, p.spec, { by: p.chat === true ? { kind: "chat" } : actorOf(ctx) }), "the proposal")),

  entry("project-view-adopt", async (body, ctx) => {
    const { project: id, proposal: key, digest, as: name, replace: over } = body ?? {};
    const project = projectFor(id, ctx);
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    const proposal = (got.held.proposals ?? []).find((p) => p.key === key) ?? null;
    if (proposal === null) return { refusal: "that proposal is no longer there: it was adopted, dismissed or withdrawn, or its 30 days are over" };
    if (proposal.spec === null) return { refusal: "this release cannot read that proposal, so it cannot be adopted: dismiss it, or adopt it with the release that wrote it. Nothing was changed" };
    if (!absent(digest) && proposal.digest !== digestOf(digest)) return { refusal: "the proposal changed since this page was drawn: look at it again" };
    const as = absent(name) ? null : idOf(name, "as");
    const spec = as === null ? proposal.spec : specOf({ ...proposal.spec, id: as });
    const held = adoptedOf(got.held, spec.id);
    const replace = over === "yes" || over === true;
    if (held !== null && !replace) return { refusal: `the project has a view called ${spec.id}, ${madeText(held, operatorView)}: adopt this one under another id, or say that it replaces it` };
    if (held === null && replace) return { refusal: `the project has no view called ${spec.id} to replace any more: look at the proposal again` };
    const page = await pageOf(ctx, project, spec);
    const drawing = await drawn(ctx, project.id, { ...proposal, id: spec.id, spec }, { words: page?.words });
    return {
      target: `project-view:${project.id}:${spec.id}`,
      payload: { project: project.id, proposal: proposal.key, digest: proposal.digest, as, spec, replace: held?.digest ?? null, before: held?.spec ?? null, ...(page !== null && { page: page.sha256 }) },
      summary: [`${held === null ? "Adopt" : `Replace the view ${spec.id} with`} ${named(spec)} for ${project.id}, ${madeText(proposal, operatorView)}`, ...shapeLines(spec), ...(page?.lines ?? []), ...wordsLine(page, drawing), "It is then one of the project's views, marked as made by an agent; the project opens as it did", "Audited as project-view-adopt, and in the views' own audit rows"],
      ...drawing,
    };
  }, async ({ payload: p }, ctx) => {
    const page = await pageAgain(p, ctx);
    if (page.invalid) return page;
    return outcomeOf(await ctx.a.projectViews.adopt(p.project, p.proposal, { by: actorOf(ctx), digest: p.digest, as: p.as, replace: p.replace, page: page.text ?? null }), "the adoption");
  }),

  entry("project-view-dismiss", async (body, ctx) => {
    const { project: id, proposal: key } = body ?? {};
    const project = projectFor(id, ctx);
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    const proposal = (got.held.proposals ?? []).find((p) => p.key === key) ?? null;
    if (proposal === null) return { unchanged: "that proposal is no longer there; nothing was changed" };
    return {
      target: `project-view:${project.id}:proposals`,
      payload: { project: project.id, proposal: proposal.key, view: proposal.id },
      summary: [`Dismiss ${proposal.id === null ? "a proposed view this release cannot read" : `the proposed view ${named(proposal.spec) ?? proposal.id}`} of ${project.id}, ${madeText(proposal, operatorView)}`, "It may be proposed again", "Audited as project-view-dismiss, and in the views' own audit rows"],
    };
  }, async ({ payload: p }, ctx) => outcomeOf(await ctx.a.projectViews.dismiss(p.project, p.proposal, { by: actorOf(ctx) }), "the dismissal")),

  entry("project-view-repository", async (body, ctx) => {
    const { project: id, repository: member } = body ?? {};
    const project = projectFor(id, ctx);
    const repository = absent(member) ? null : member;
    if (repository !== null && (typeof repository !== "string" || repository.startsWith("/") || repository.startsWith("local:"))) return { refusal: "repository must be one on a forge: pi-dispatch reads no views from a folder. Nothing was changed" };
    if (repository !== null && !project.members.includes(repository)) return { refusal: `repository must be one of ${project.id}'s own, as the projects file names it, or empty for none` };
    const got = await stateFor(ctx, project.id);
    if (!got.held) return got;
    if (got.held.repository === repository) return { unchanged: `${project.id}'s views already come from ${repository ?? "no repository"}; nothing was changed` };
    return {
      target: `project-view:${project.id}:repository`,
      payload: { project: project.id, repository, was: got.held.repository },
      summary: [repository === null ? `Take no more views from ${got.held.repository}` : `Take ${project.id}'s views from ${repository} too`, repository === null ? "Its views are no longer the project's; the files stay" : "Whoever may merge to its default branch may then give the project a view under .pi/views/, without a person adopting it here", "Audited as project-view-repository, and in the views' own audit rows"],
    };
  }, async ({ payload: p }, ctx) => outcomeOf(await ctx.a.projectViews.setRepository(p.project, p.repository, { by: actorOf(ctx), expect: p.was }), "the choice")),
];

export const PROJECT_VIEW_ACTION_NAMES = Object.freeze(PROJECT_VIEW_ACTIONS.map((a) => a.name));
/** What no page a job wrote may ask for: every act but the choice among views that stand. */
export const PROJECT_VIEW_UNASKABLE = Object.freeze(PROJECT_VIEW_ACTION_NAMES.filter((name) => name !== "project-view-default"));

const setBack = (p, spec, digest) => ({ action: "project-view-set", body: { project: p.project, spec, digest } });
export const PROJECT_VIEW_WRITE_RULES = {
  "project-view-set": {
    fields: ["project", "spec", "digest", ...VIEW_FORM_FIELDS],
    danger: false,
    undo: (out) => (overUnread(out.payload) ? UNREAD_BEFORE : out.payload.before === null ? `Delete the view ${out.payload.spec.id} again` : `Change the view ${out.payload.spec.id} back to what it was`),
    inverse: ({ payload: p }) => (overUnread(p) ? null : p.before === null ? { action: "project-view-delete", body: { project: p.project, view: p.spec.id, digest: projectViewDigest(p.spec) } } : setBack(p, p.before, projectViewDigest(p.spec))),
    confirmLabel: (out) => (isNew(out.payload) ? "Make the view" : "Change the view"),
    done: (out) => `${isNew(out.payload) ? "Made" : "Changed"} the view ${out.payload.spec.id}`,
  },
  "project-view-delete": {
    fields: ["project", "view", "digest"],
    danger: true,
    undo: (out) => (out.payload.before === null ? "No undo: this release cannot read the view, so it cannot be made again" : `Make the view ${out.payload.view} again, as yours${out.payload.wasDefault ? "; the project opens with the work board until you choose it again" : ""}`),
    inverse: ({ payload: p }) => (p.before === null ? null : setBack(p, p.before, "")),
    confirmLabel: (out) => `Delete the view ${out.payload.view}`,
    done: (out) => `Deleted the view ${out.payload.view}`,
  },
  "project-view-default": {
    fields: ["project", "view"],
    danger: false,
    undo: (out) => `Open ${out.payload.project} with ${out.payload.was ?? PROJECT_VIEW_DEFAULT_ID} again`,
    inverse: ({ payload: p }) => ({ action: "project-view-default", body: { project: p.project, view: p.was ?? PROJECT_VIEW_DEFAULT_ID } }),
    confirmLabel: () => "Open with this view",
    done: (out) => `${out.payload.project} opens with the view ${out.payload.view}`,
  },
  "project-view-propose": {
    fields: ["project", "spec"],
    danger: false,
    undo: () => "A person dismisses the proposal on the project's page",
    inverse: () => null,
    confirmLabel: () => "Propose the view",
    done: (out) => `Proposed the view ${out.payload.spec.id} for ${out.payload.project}`,
  },
  "project-view-adopt": {
    fields: ["project", "proposal", "digest", "as", "replace"],
    danger: false,
    undo: (out) => (overUnread(out.payload) ? UNREAD_BEFORE : out.payload.before === null ? `Delete the view ${out.payload.spec.id}` : `Change the view ${out.payload.spec.id} back to what it was, as yours`),
    inverse: ({ payload: p }) => (overUnread(p) ? null : p.before === null ? { action: "project-view-delete", body: { project: p.project, view: p.spec.id, digest: projectViewDigest(p.spec) } } : setBack(p, p.before, projectViewDigest(p.spec))),
    confirmLabel: (out) => (isNew(out.payload) ? "Adopt the view" : `Replace the view ${out.payload.spec.id}`),
    done: (out) => `Adopted the view ${out.payload.spec.id}`,
  },
  "project-view-dismiss": {
    fields: ["project", "proposal"],
    danger: false,
    undo: () => "No undo: whoever proposed it may propose it again",
    inverse: () => null,
    confirmLabel: () => "Dismiss",
    done: (out) => (out.payload.view === null ? "Dismissed the proposed view" : `Dismissed the proposed view ${out.payload.view}`),
  },
  "project-view-repository": {
    fields: ["project", "repository"],
    danger: false,
    undo: (out) => `Take them from ${out.payload.was ?? "no repository"} again`,
    inverse: ({ payload: p }) => ({ action: "project-view-repository", body: { project: p.project, repository: p.was ?? "" } }),
    confirmLabel: () => "Save the choice",
    done: (out) => (out.payload.repository === null ? `${out.payload.project} takes no views from a repository` : `${out.payload.project} takes views from ${out.payload.repository} too`),
  },
};
