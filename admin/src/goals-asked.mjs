/**
 * The goals a person's session proposed (issue #1912, `REQ-GOALS`, `INT-GOALS-ASKED`), for a week: what it put before them, on whose word, and how they answered it. A proposal is a list of changes as pi's own
 * (`goal-changes.mjs`), held to the goals it was made on in the same way, and answered by the same three presses (`proposalAnswers`).
 *
 * APART FROM PI'S LOOKS. In their hash a worker from before this would throw a session's proposal away as one it cannot read, and pi's next look would take its place. No worker reads this key.
 *
 * ONE OPEN PROPOSAL A SESSION. What it proposes next takes the place of what nobody answered yet, in one step. One that was confirmed stays, for its Undo.
 *
 * Every word of a proposal is a session's, and a session reads strangers' text: the page draws each as text, for a person who changes things alone.
 */
import { randomBytes } from "node:crypto";
import { makeDraftStore } from "@edgehero/pi-dispatch/draft-store";
import { TOKEN_NAME_RE } from "@edgehero/pi-dispatch/console-tokens";
import { heldChange } from "@edgehero/pi-dispatch/goal-turn";
import { storedProposal } from "@edgehero/pi-dispatch/goals-draft";
import { proposalAnswers, proposalOver, standingRows } from "./goals-draft-view.mjs";
import { ON_WORD_OF_MAX } from "./request-words.mjs";

export const GOALS_ASKED_KEY = "goals:asked";
export const GOALS_ASKED_KEEP_MS = 7 * 86_400_000;
export const GOALS_ASKED_MAX = 40;
const ID_RE = /^s[a-f0-9]{16}$/;
/** Never the id of one of pi's looks, so an answer says by its id alone whose proposal it is about. */
export const isGoalsAskedId = (id) => typeof id === "string" && ID_RE.test(id);
export const newGoalsAskedId = () => `s${randomBytes(8).toString("hex")}`;

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");
const guarded = async (fn) => { try { return await fn(); } catch (error) { return { unreadable: codeOf(error) }; } };

/** A stored proposal rebuilt from its fields, or null. `state` and `did` are what the store and the answers of pi's looks ask of a record. */
export function storedGoalsAsked(text) {
  let a;
  try { a = JSON.parse(text); } catch { return null; }
  if (a === null || typeof a !== "object" || Array.isArray(a) || a.v !== 1 || !isGoalsAskedId(a.id) || typeof a.at !== "string" || !Number.isFinite(Date.parse(a.at))) return null;
  if (!TOKEN_NAME_RE.test(a.session ?? "") || !TOKEN_NAME_RE.test(a.for ?? "") || typeof a.said !== "string" || a.said === "" || a.said.length > ON_WORD_OF_MAX) return null;
  const said = storedProposal(a);
  return said === null || said.proposed.length === 0 ? null : { v: 1, id: a.id, at: a.at, session: a.session, for: a.for, said: a.said, state: "drafted", did: [], ...said };
}

/**
 * Whether ALL of a session's proposal can be made of `read`. What a person ticks is a part of it, and a part of one that is out of date is not made either: a day in it went by, a name was taken, a goal it names
 * changed, or a project it names is there no more.
 */
export function askedFits(draft, read, who) {
  const there = new Set(read.projects.map((p) => p.id));
  return draft.proposed.every((c) => (c.projects ?? []).every((id) => there.has(id))) && proposalOver(draft, draft.proposed.map((_, i) => i), read, who).not === undefined;
}

/** Keep one, in place of what the same session proposed and nobody answered. KEYS: the proposals. ARGV: the id, the record, the keep, the session. */
const ADD = `-- goals-asked-add
local held = redis.call('HGETALL', KEYS[1])
for i = 1, #held, 2 do
  local ok, was = pcall(cjson.decode, held[i + 1])
  if ok and type(was) == 'table' and was['session'] == ARGV[4] and was['answer'] == nil then redis.call('HDEL', KEYS[1], held[i]) end
end
redis.call('HSET', KEYS[1], ARGV[1], ARGV[2])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 'ok'`;

export function makeGoalsAsked({ redis, goals, now = () => Date.now() }) {
  const store = makeDraftStore({
    redis, now: async () => now(), key: GOALS_ASKED_KEY, isId: isGoalsAskedId, recordOf: storedGoalsAsked, digestOf: () => "", standsAt: (d, at) => (at - Date.parse(d.at) > GOALS_ASKED_KEEP_MS ? null : d),
    limits: { keepMs: GOALS_ASKED_KEEP_MS, max: GOALS_ASKED_MAX },
    // At the most that are kept, one that was answered makes room before one a person has yet to see.
    goesFirst: (d) => d.answer !== undefined,
  });
  return {
    ...proposalAnswers({ drafts: store, isId: isGoalsAskedId, now }),
    /** Whether `session` has one nobody answered: `{ open }` or `{ unreadable }`. */
    openOf: (session) => guarded(async () => ({ open: (await store.all()).some((d) => d.session === session && d.answer === undefined) })),
    /** Keep `{ id, session, for, said, proposed, about }`: `{ ok: true }`, or `{ unreadable }` with `unanswered` where the write was sent and nobody knows whether it is kept. */
    async add(fields) {
      const text = JSON.stringify({ v: 1, at: new Date(now()).toISOString(), ...fields });
      if (storedGoalsAsked(text) === null) return { unreadable: "invalid" };
      const room = await guarded(async () => { await store.tidy(); return {}; });
      if (room.unreadable) return room;
      const kept = await guarded(async () => { await redis.eval(ADD, 1, GOALS_ASKED_KEY, fields.id, text, String(GOALS_ASKED_KEEP_MS), fields.session); return { ok: true }; });
      return kept.unreadable ? { ...kept, unanswered: true } : kept;
    },
    /** What Goals shows of them: `{ open, did }` or `{ unreadable }`. `open` the newest first, each with `fits`, whether it can still be made, and what all of it does (`got`); `did` what was confirmed in the last day and can be taken back. */
    page: () => guarded(async () => {
      const all = await store.all();
      if (all.length === 0) return { open: [], did: [] };
      const since = Math.max(0, ...all.flatMap((d) => [d.answer?.at, d.answer?.undone]).filter((v) => v !== undefined).map(Date.parse));
      return goals.over((read) => ({
        open: all.filter((d) => d.answer === undefined).map((d) => {
          const who = { at: read.at, by: d.session, role: "agent" };
          const out = proposalOver(d, d.proposed.map((_, i) => i), read, who);
          const got = askedFits(d, read, who) ? heldChange(read, out, who).got ?? null : null;
          return { id: d.id, at: Date.parse(d.at), session: d.session, forPerson: d.for, said: d.said, changes: d.proposed, fits: got !== null, got: got === null ? null : { before: got.before, after: got.after, goals: got.goals } };
        }),
        did: standingRows(all, now(), read).map((row) => ({ ...row, session: all.find((d) => d.id === row.id).session })),
      }), { since });
    }),
  };
}
