/**
 * What a person says of a pattern the runs taught (epic #1327): Not now, for 30 days, and its Undo. It starts, stops, spends and changes nothing
 * but whether the pattern is drawn, so its press applies at once (`atOnce`). The change a pattern proposes is an action of its own
 * (`merge-grant-person`, merge-person.mjs), previewed first.
 */
export const LEARNED_ID_RE = /^[0-9a-f]{16}$/;
const NEEDS = Object.freeze(["weeks"]);

export const makeWeekActions = ({ text, BadRequest }) => [{
  name: "learned-later", kind: "learned-later", paid: false, bulk: false, needs: NEEDS,
  async preview(body) {
    const { on } = body;
    const id = text(body, "id", { required: true, max: 16 });
    if (!LEARNED_ID_RE.test(id)) throw new BadRequest("id must be a pattern's own");
    if (typeof on !== "boolean") throw new BadRequest("on must be true or false");
    return {
      target: `outcome:later:${id}`, payload: { id, on },
      summary: [on ? "Do not show this pattern for 30 days, to anyone. Nothing else changes" : "Show this pattern again, where it still stands", "Audited as learned-later"],
      extra: { atOnce: true },
    };
  },
  async apply(entry, ctx) {
    try { return (await ctx.a.weeks.later(entry.payload.id, entry.payload.on)) ? { ok: true } : { invalid: "this is no pattern's id" }; }
    catch { return { invalid: "Valkey did not answer, so this may or may not be kept: reload the page to see", partial: true }; }
  },
}];

export const WEEK_WRITE_RULES = {
  "learned-later": {
    fields: ["id", "on"], danger: false,
    undo: (out) => (out.payload.on ? "Show it again" : "Not now"),
    inverse: (out) => ({ action: "learned-later", body: { id: out.payload.id, on: !out.payload.on } }),
    confirmLabel: (out) => (out.payload.on ? "Not now" : "Show it again"),
    done: (out) => (out.payload.on ? "Not shown for 30 days" : "Shown again where it still stands"),
  },
};
