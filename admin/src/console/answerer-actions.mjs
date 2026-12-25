/** Action implementations share the console's ticket and audit funnel, never a model-tool registration. */

export const ANSWERER_ACTIONS = ["answer-draft-drop"].map(name => ({
  name, kind: name, paid: false, bulk: false, needs: ["answerer"],
  async preview(body, ctx) {
    const params = { runId: body.runId, draftRunId: body.draftRunId, digest: body.digest };
    const got = await ctx.a.answerer.preview(name, params);
    if (!got.plan) return got;
    const p = got.plan;
    return { target: p.target, expect: p.expect, beforeDigest: p.beforeDigest ?? null, afterDigest: p.afterDigest ?? null, summary: p.summary, payload: { params } };
  },
  async apply(entry, ctx) { return ctx.a.answerer.apply(name, entry); },
}));

export const ANSWERER_WRITE_RULES = {
  "answer-draft-drop": { fields: ["runId", "draftRunId", "digest"], danger: false, undo: () => "Write your own answer on the run page. Dropping a draft never changes the parked question.", inverse: () => null, confirmLabel: () => "Drop draft", done: () => "Dropped the draft; the question still waits for you" },
};
