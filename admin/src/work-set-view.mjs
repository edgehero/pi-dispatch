/**
 * A change that spans repositories, as the console reads it (issue #1319, `REQ-WORK-SETS`): the sets of a project with how each part stands,
 * and which lane of the board a set is in. The worker makes a set (`work-sets.mjs`) and holds it together (`work-set-start.mjs`); nothing
 * here writes, and no forge is read: what it knows is the project's last read of its items, its goals' plans, what the merge gate keeps
 * and each part's work record.
 *
 * WHO READS WHAT. References, numbers, times, amounts and closed words, the same for every role. No title and no word of an issue.
 *
 * NOT KNOWN IS SAID. A part whose record is not there has the word its engine gives it, never "ready"; a project that could not be read
 * makes the whole answer `unread`, since a set that is missing would read as tasks that merge alone.
 */
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";
import { workFactsKey } from "@edgehero/pi-dispatch/work-record";
import { PART_WORDS, SET_GATE_REASONS, SET_PARTS_MAX, SET_WHY, gateMerged, isSetId, keyOf, knownSets, partOf, partWordOf, sameRef, setStands } from "@edgehero/pi-dispatch/work-sets";
import { readWorkSets } from "@edgehero/pi-dispatch/work-set-store";

export { SET_GATE_REASONS };
/** The most projects one page reads for, and the sets it holds of each. */
export const SET_PROJECTS_MAX = 100;
export const SETS_SHOWN = 100;
/** One read of a project's sets serves every page for this long, as one of the lanes does. */
export const SET_KEPT_MS = 10_000;
/** The most children one item's read lists, the worker's own bound (`work-set-start.mjs`): a full list may be a cut one. */
const LINKS_LISTED = 20;
const REF_RE = /^(?:github|gitlab|forgejo|azure):[^#!\s\p{Cc}\p{Cf}]{1,250}#[1-9][0-9]{0,9}$/u;

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const int = (v) => (Number.isSafeInteger(v) ? v : null);
const list = (v) => (Array.isArray(v) ? v : []);
const ref = (v) => (typeof v === "string" && REF_RE.test(v) ? v : null);
const word = (v) => (typeof v === "string" && /^[a-z][a-z-]{0,39}$/.test(v) ? v : null);

/** The projects of the snapshot whose parts may span repositories: two or more on a forge. A task of any other merges as its own grant says. */
export function setProjectsOf(snapshot) {
  const rows = snapshot?.projects?.projects;
  if (!Array.isArray(rows)) return null;
  return rows.filter((p) => typeof p?.id === "string").map((p) => ({ id: p.id, members: list(p.members).map((m) => (typeof m === "string" ? m : m?.label)).filter((m) => /^(?:github|gitlab|forgejo|azure):/.test(m ?? "")) })).filter((p) => p.members.length > 1).slice(0, SET_PROJECTS_MAX);
}

/**
 * Why a set the links still name can't merge as one: a part that ended without a merge, as its work record says, or a parent that closed. The last read lists
 * open items alone, so that one is the gate's word, for as long as the read has not seen the parent open again.
 */
function leftWhy(set, { record, items, factsOf }) {
  const shut = (p) => { const facts = p.ref === null || keyOf(record?.merged, p.ref) !== null ? null : factsOf(p.ref); return facts?.itemState === "closed" && partWordOf(facts) !== "merged"; };
  if (record?.state !== "merged" && set.parts.some(shut)) return "part-closed";
  return record?.why === "parent-closed" && !items.some((i) => sameRef(i.ref, set.parent)) ? "parent-closed" : null;
}

/** The sets of one project as they stand at `now`: what the stored reads name, with what the gate keeps of each laid over it. */
export function setsOf({ project, members, plans, items, records, factsOf, now }) {
  // A set under way keeps the parts it started with; one that is not is what the links and the plan say now.
  const under = records.filter((r) => ["merging", "partly"].includes(r.state));
  const named = knownSets({ members, plans, items, linksMax: LINKS_LISTED });
  const taken = (set) => under.some((r) => r.id === set.id || set.parts.some((p) => p.ref !== null && partOf(r, p.ref) !== null));
  const rest = named.filter((set) => !taken(set));
  // One the gate holds whose links the last read did not have: the gate read them itself.
  const only = records.filter((r) => ["open", "ready", "merged"].includes(r.state) && !under.includes(r) && !named.some((set) => set.id === r.id) && !r.parts.some((p) => p.ref !== null && [...rest, ...under].some((set) => partOf(set, p.ref) !== null)));
  return [...under, ...rest, ...only].map((found) => {
    const record = records.find((r) => r.id === found.id) ?? null;
    const set = { ...found, why: found.why ?? leftWhy(found, { record, items, factsOf }) };
    // A set that merged holds nothing any more: a part that is asked about again is a new change, and its own record says how it stands.
    const stands = setStands(set, { record: record?.state === "merged" ? { ...record, marks: {} } : record, factsOf, now, checks: true });
    const parts = set.parts.map((p, i) => {
      const facts = p.ref === null ? null : factsOf(p.ref);
      return { ref: p.ref, n: p.ref === null ? int(p.n) : null, word: stands.parts[i].word, pr: int(facts?.pr?.number) ?? (p.ref === null ? null : int(keyOf(record?.merged, p.ref)?.pr)), spentMicros: int(facts?.spentMicros) };
    });
    return {
      project, id: set.id, parent: set.parent, plan: set.plan, why: set.why, state: record?.state ?? "open", parts,
      ready: parts.filter((p) => ["merged", "ready", "person"].includes(p.word)).length, all: stands.ready, byGate: stands.byGate, next: stands.next,
      stopped: record?.state === "partly" ? { ref: record.stopped?.ref ?? null, reason: record.stopped?.reason ?? null, merged: gateMerged(record) } : null,
    };
  });
}

/** What a page holds of the sets, whoever draws it, `{ state, sets }`; a value this made before comes out the same. */
export function setFacts(value) {
  if (value?.state !== "read" || !Array.isArray(value.sets)) return { state: "unread", sets: [] };
  return {
    state: "read",
    sets: value.sets.filter((s) => plain(s) && isSetId(s.id) && typeof s.project === "string").map((s) => ({
      project: s.project, id: s.id, parent: ref(s.parent), plan: typeof s.plan === "string" && /^[a-f0-9]{16}$/.test(s.plan) ? s.plan : null, why: SET_WHY.includes(s.why) ? s.why : null, state: word(s.state) ?? "open",
      parts: list(s.parts).slice(0, SET_PARTS_MAX).filter(plain).map((p) => ({ ref: ref(p.ref), n: int(p.n), word: PART_WORDS.includes(p.word) ? p.word : "unknown", pr: int(p.pr), spentMicros: int(p.spentMicros) })),
      ready: int(s.ready) ?? 0, all: s.all === true, byGate: s.byGate === true, next: ref(s.next),
      stopped: plain(s.stopped) ? { ref: ref(s.stopped.ref), reason: word(s.stopped.reason), merged: list(s.stopped.merged).map(ref).filter((r) => r !== null).slice(0, SET_PARTS_MAX) } : null,
    })),
  };
}

/**
 * Each set as the board shows it: with the cards of its parts (`cards`, the ones the lanes hold) and its one lane: Needs you when a part needs a
 * person or it stopped half way, Done when nothing of it is left, else the earliest lane a part that is not over is in. A set none of whose
 * parts is on the board is not on it. `[{ ...set, lane, cards, asks }]`; `cards` in the parts' order.
 *
 * `asks`: the parts that wait for a person over something of their own (a question, a check that failed, a stop). They keep their own card in Needs
 * you beside the set's, since that card has the request and its answers; the set's says only that they need a person.
 */
export function setsOnBoard(facts, snapshot) {
  const lanes = snapshot?.work?.cards;
  if (facts?.state !== "read" || !plain(lanes)) return [];
  const at = new Map(WORK_LANES.flatMap((lane) => list(lanes[lane]).map((card) => [String(card.item).toLowerCase(), card])));
  return facts.sets.flatMap((set) => {
    const cards = set.parts.map((p) => (p.ref === null ? null : at.get(p.ref.toLowerCase()) ?? null)).filter((card) => card !== null);
    if (cards.length === 0) return [];
    const left = set.parts.filter((p) => !["merged", "closed"].includes(p.word));
    // More parts than it lists: what the others do is not known here, so its tasks stand as they are and it is never said to be done.
    if (set.why === "too-many" && left.length === 0) return [];
    const its = cards.filter((card) => card.lane !== "done").map((card) => card.lane);
    const lane = set.state === "partly" && left.length > 0 ? "you" : its.includes("you") ? "you" : its.length > 0 ? WORK_LANES.find((l) => its.includes(l) && l !== "you") : left.length > 0 ? "line" : "done";
    const asks = cards.filter((card) => card.lane === "you" && !(card.gate?.outcome === "left" && SET_GATE_REASONS.includes(card.gate.reason))).map((card) => card.item);
    return [{ ...set, lane, cards, asks }];
  });
}
/** The set an item is a part of, or null. */
export const setOfItem = (facts, item) => (facts?.state === "read" ? facts.sets.find((set) => set.parts.some((p) => sameRef(p.ref, item))) ?? null : null);

/** The console's read. `roadmap` its service (`makeRoadmapService`), for a project's plans and the last read of its items. */
export function makeWorkSetService({ redis, roadmap, now = Date.now }) {
  const kept = new Map();
  async function one({ id, members }) {
    const at = now();
    const [records, plans, items] = await Promise.all([readWorkSets(redis, id, { now: at }), roadmap.plansOf(id), roadmap.store.items(id)]);
    if (plans.unreadable !== undefined || items?.corrupt === true) throw new Error("not read");
    const stored = list(items?.items).filter((i) => typeof i?.ref === "string").map((i) => ({ ref: i.ref, parent: typeof i.parent === "string" ? i.parent : null, children: list(i.children), blockedBy: list(i.blockedBy) }));
    const refs = [...new Set([...records.flatMap((r) => r.parts), ...knownSets({ members, plans: plans.plans, items: stored, linksMax: LINKS_LISTED }).flatMap((s) => s.parts)].map((p) => p.ref).filter((r) => r !== null))];
    // A work record is kept under its item in lower case, whatever case the forge or a plan spells the repository in.
    const raw = refs.length === 0 ? [] : await redis.mget(...refs.map((r) => workFactsKey(r.toLowerCase())));
    const facts = new Map(refs.map((r, i) => { try { return [r.toLowerCase(), JSON.parse(raw[i] ?? "null")]; } catch { return [r.toLowerCase(), null]; } }));
    return setsOf({ project: id, members, plans: plans.plans, items: stored, records, factsOf: (r) => facts.get(r.toLowerCase()) ?? null, now: at }).slice(0, SETS_SHOWN);
  }
  return {
    /** `projects` as `setProjectsOf` answers them: `{ state: "read", sets }`, or `{ state: "unread" }` where one of them did not answer. */
    async read(projects) {
      if (projects === null) return { state: "unread" };
      try {
        const got = await Promise.all(projects.map(async (p) => {
          const key = JSON.stringify([p.id, p.members]);
          const held = kept.get(p.id);
          if (held?.key === key && now() - held.at < SET_KEPT_MS && now() >= held.at) return held.sets;
          const sets = await one(p);
          kept.set(p.id, { key, at: now(), sets });
          return sets;
        }));
        return { state: "read", sets: got.flat() };
      } catch { return { state: "unread" }; }
    },
  };
}
