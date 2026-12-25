/**
 * The acts of a person on what a project knows (issue #1317, `REQ-PROJECT-KNOWLEDGE`), each with a preview, a Confirm and an audit row:
 *
 *   standing-answer-add    { title, text, projects, repo | folder | about, sources?, reviewAfterDays?, runId? | kept? }  Add an answer. `runId` is the
 *                          run whose answer it was: its draft's citations fill the sources where the form names none. `about` is the one
 *                          choice of the Knowledge tab's form: a repository as `github:acme/web`, or a folder. `kept` is the id of an answer that is
 *                          kept for the project: the run that asked is then the stored entry's, and a `runId` beside it is not read
 *   knowledge-adopt        { project, id, title?, text?, sources?, reviewAfterDays? }  a note, as it is or edited
 *   knowledge-dismiss      { project, id }
 *   knowledge-reconfirm    { id, seen, title?, text?, sources?, reviewAfterDays? }  agree again, as it is or edited. `seen` is the row's own
 *
 * A PERSON'S ALONE (`action-policy.mjs`): no tool, no agent token, no fleet chat and no page a job wrote asks for one (`PAGE_UNASKABLE`). The
 * plans are `ctx.a.knowledge`'s (knowledge-data.mjs), which this file does not import: only the console's own command wires it. Who confirms is the session's name, which no body can send.
 */
import { diffHtmlOf } from "./confirm-view.mjs";

/** `standing-answer-add` is the older name of Add an answer. */
export const KNOWLEDGE_ACTION_NAMES = Object.freeze(["standing-answer-add", "knowledge-adopt", "knowledge-dismiss", "knowledge-reconfirm"]);

const FIELDS = Object.freeze({
  "standing-answer-add": ["title", "text", "projects", "repo", "folder", "sources", "reviewAfterDays", "runId", "kept"],
  "knowledge-adopt": ["project", "id", "title", "text", "sources", "reviewAfterDays"],
  "knowledge-dismiss": ["project", "id"],
  "knowledge-reconfirm": ["id", "seen", "title", "text", "sources", "reviewAfterDays"],
});
/**
 * A blank form control is one the person left out, except the words, which a person may not blank, and the files of an answer or a note that
 * has some: its form shows them, so an emptied field says none. Add an answer shows none to empty: there `[]` says that a run's cited files are not wanted.
 */
const KEPT_BLANK = new Set(["title", "text", "reviewAfterDays"]);
const keepsBlank = (name, key) => KEPT_BLANK.has(key) || (key === "sources" && name !== "standing-answer-add");

export const KNOWLEDGE_ACTIONS = KNOWLEDGE_ACTION_NAMES.map((name) => ({
  name, kind: name, paid: false, bulk: false, needs: ["knowledge"],
  async preview(body, ctx) {
    const params = {};
    for (const key of FIELDS[name]) {
      const value = body[key];
      if (value !== undefined && value !== null && (value !== "" || keepsBlank(name, key))) params[key] = value;
    }
    if (name === "standing-answer-add" && typeof body.about === "string" && body.about !== "" && params.repo === undefined && params.folder === undefined) params[body.about.startsWith("/") ? "folder" : "repo"] = body.about;
    const got = await ctx.a.knowledge.preview(name, params, { by: ctx.session.name });
    if (!got.plan) return got;
    const { target, expect = null, beforeText, afterText, beforeDigest = null, afterDigest = null, summary, title, standingAnswers, note, kept } = got.plan;
    return {
      target, expect, beforeDigest, afterDigest, summary: [...summary], plan: { title },
      payload: { plan: { ...(standingAnswers !== undefined && { standingAnswers }), ...(note !== undefined && { note }), ...(kept !== undefined && { kept }) } },
      ...(afterText !== undefined && { diff: diffHtmlOf(beforeText, afterText, { file: target }) }),
    };
  },
  apply: (entry, ctx) => ctx.a.knowledge.apply(name, entry),
}));

const BY_HAND = "Remove the standing answer by hand from triggers.json after reviewing any draft that cited it.";
export const KNOWLEDGE_WRITE_RULES = Object.freeze({
  "standing-answer-add": { fields: [...FIELDS["standing-answer-add"], "about"], danger: false, undo: () => BY_HAND, inverse: () => null, confirmLabel: () => "Adopt standing answer", done: () => "Adopted the standing answer" },
  "knowledge-adopt": { fields: FIELDS["knowledge-adopt"], danger: false, undo: () => BY_HAND, inverse: () => null, confirmLabel: () => "Adopt the note", done: () => "Adopted the note" },
  "knowledge-dismiss": { fields: FIELDS["knowledge-dismiss"], danger: false, undo: () => "Add the answer yourself; a later run may propose it again after 30 days.", inverse: () => null, confirmLabel: () => "Dismiss the note", done: () => "Dismissed the note" },
  "knowledge-reconfirm": { fields: FIELDS["knowledge-reconfirm"], danger: false, undo: () => "Change the answer again on this page.", inverse: () => null, confirmLabel: (out) => (out.plan?.title?.startsWith("Change") ? "Change the answer" : "Agree again"), done: (out) => (out.plan?.title?.startsWith("Change") ? "Changed the answer" : "Agreed to the answer again") },
});
