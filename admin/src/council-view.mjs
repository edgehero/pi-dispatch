/**
 * A project's councils as the console reads them (issue #1240, the WorkCouncil card): the one reader of `council:*`
 * (`INT-COUNCIL-RECORD`), for a council's own page, its project's list, the requests that wait and what `/api/state` and an agent
 * are told of them. Read only; the worker writes the records (`takeCouncilOver`, which a person's Decide now calls, is the
 * worker's own function).
 *
 * WHAT EACH READER GETS. A record holds no text: members, votes as the choices' keys, counts, closed words, money and times,
 * which a viewer may read. Its private half (what was asked, each choice in words, the members' reasons) and the project's earlier
 * decisions are read only where `texts` says the load is an operator's. An agent gets the request's priority and counts and the
 * outcome's words (`agentCouncil`): a choice's key is a word the asking agent made up, so no agent is handed one.
 */
import { COUNCIL_BAR, COUNCIL_DECISIONS_MIN, COUNCIL_OUTCOMES, COUNCIL_SETTLES, councilBar, councilClass, councilShadowTally } from "@edgehero/pi-dispatch/council-count";
import { COUNCIL_DAY_KEPT_MS, COUNCIL_LISTED, COUNCIL_STATES, councilId, makeCouncilStore, utcDay } from "@edgehero/pi-dispatch/council-record";
import { councilModeNow, councilOf, makeCouncilSwitches } from "@edgehero/pi-dispatch/council-decide";
import { councilParts } from "@edgehero/pi-dispatch/council-set";
import { councilOn } from "@edgehero/pi-dispatch/council-settings";
import { requestRecordOf } from "@edgehero/pi-dispatch/run-history";
import { countCouncilRecord } from "./council-settings-view.mjs";

/** How many of a project's councils its page lists, the newest. The store names 200 at most, which the tally counts over. */
export const COUNCILS_SHOWN = 30;
/** How long a project's list is kept, so that a page left open asks Valkey for up to 200 records this often and no more. */
export const COUNCILS_KEPT_MS = 5000;
/** What a council settled, or would have, shows on Needs you for this long after it ended, and how many of them, the newest. */
export const COUNCIL_SETTLED_MS = 7 * 86_400_000;
export const COUNCILS_SETTLED_SHOWN = 10;
/** How many earlier choices on requests like this one a council's page names. */
export const COUNCIL_ALIKE_SHOWN = 3;
/** A council's id, its request's digest: what `?run=` names. */
export const COUNCIL_ID_RE = /^[a-f0-9]{64}$/;

/**
 * What each outcome means, the one list of it: `[in a few words, in a sentence to the person who decides, to anyone else]`. Every
 * page says an outcome with these; the word itself stands beside them on a council's own page alone.
 */
const OUTCOMES = Object.freeze({
  settled: ["its run went on", "Decide mode: all chose the same, inside the mandate, with enough context. The run goes on with it, audited as the council."],
  "would-settle": ["it would have settled it", "Shadow mode: the same, but you decide, and the project counts whether you agreed. In decide mode: something moved before it could settle it.", "Shadow mode: the same, but a person decides, and the project counts whether they agreed. In decide mode: something moved before it could settle it."],
  advised: ["advised", "Advise mode: the votes become the recommendation; you decide.", "Advise mode: the votes become the recommendation; a person decides."],
  split: ["split", "Members chose different choices."],
  unsure: ["a member was unsure", "A member answered unsure, or left it to a person."],
  "thin-context": ["too little context", "A member had too little context, or it could not know enough: no decision notes, fewer than 5 earlier decisions, a request too long to read, or no project file."],
  flagged: ["flagged", "A member flagged the request, such as for instructions inside it. It comes to you marked.", "A member flagged the request, such as for instructions inside it. It goes to a person marked."],
  "outside-mandate": ["outside the mandate", "Its class or its gate is not in the project's mandate, or it has no class."],
  floor: ["the floor", "Security, money, a gate only a person decides, or an approval with choices of its own."],
  "no-class": ["its kind is not known", "Only a roadmap's request: the decision model could not say what kind it is, so nobody knows whether it is about security or money. It comes to you, with the votes there are.", "Only a roadmap's request: the decision model could not say what kind it is, so nobody knows whether it is about security or money. It goes to a person, with the votes there are."],
  "cap-reached": ["past a cap", "Its own cap, the project's day or another limit had no room for it. It did not start, and spent nothing."],
  failed: ["failed", "A member gave no vote, its time or money ran out halfway, or the job could not run."],
  "taken-over": ["a person was first", "A person decided or took it over first, or the request ended; the votes so far stay as advice."],
  "request-changed": ["the request changed", "The request, the council's settings or the automation it was asked under changed while it voted."],
});
/** An outcome's words, `{ short, you, person }`. One this release does not know is shown as it was recorded. */
export function councilOutcomeWords(word) {
  const [short, you, person = you] = Object.hasOwn(OUTCOMES, word) ? OUTCOMES[word] : [word, "A later release recorded this, and this one has no words for it."];
  return { short, you, person };
}

/** What a request is, by the store it waits in. One a later release puts to a council is shown as its own word. */
const KINDS = Object.freeze({ approval: "Approval", question: "Question", roadmap: "Roadmap" });
export const councilKindWord = (kind) => (Object.hasOwn(KINDS, kind ?? "") ? KINDS[kind] : String(kind ?? "Request"));

/**
 * The council a waiting row's request has or would have, or null: a row of the snapshot names its request, never its council. A
 * roadmap's request (#1242) is named by its row's `roadmap.requestId`, `generation` 1 for its second council, its last.
 */
export function councilIdOfRow(row) {
  if (row === null || typeof row !== "object") return null;
  if (typeof row.roadmap?.requestId === "string") return councilId({ kind: "roadmap", id: row.roadmap.requestId, generation: row.roadmap.generation ?? 0 });
  if (row.reason === "awaiting-approval") return councilId({ kind: "approval", id: row.approval?.requestId });
  return Number.isSafeInteger(row.question?.generation) ? councilId({ kind: "question", id: row.question.id, generation: row.question.generation }) : null;
}

/** How long a council that has not started keeps its request off a person's list, and how long past its own end one that votes does:
 * a full queue, or a worker that died, must not hide what only a person can clear now. */
export const COUNCIL_LINE_MS = 10 * 60_000;
export const COUNCIL_OVERDUE_MS = 15 * 60_000;
/** How far ahead of its reader a record may be before the two clocks are not compared at all. */
export const COUNCIL_CLOCK_MS = 60_000;
const DAY = 86_400_000;
/**
 * The time now on the clock a record was written by, its worker's. `aheadMs` is how far that clock is ahead of this one, told by
 * Valkey's own (`council-record.mjs` `ages`, which `makeCouncilReads` adds to a council that is not over). Without it, or with one no
 * two machines are apart, the reader's own clock is all there is.
 */
export const councilClock = (record, now) => (Number.isSafeInteger(record?.aheadMs) && Math.abs(record.aheadMs) <= DAY ? now + record.aheadMs : now);
/** `record` with that beside it, out of Valkey's own count of its age (`ages`), read at `now`. */
export const councilAhead = (record, ages, now) => (ages.has(record?.id) ? { ...record, aheadMs: record.at + ages.get(record.id) - now } : record);

/**
 * Where a council stands, one word for every page that says it: `waiting` for its turn, `late` (it waited too long to keep its
 * request), `voting`, `overdue` (its end is long past, or it has none: its worker is gone), `unclear` (it says it began later than
 * now, so how long it has it nobody here can tell), `taken` over by a person, `decided` while it looked, `finished`; null for what is
 * no council's state.
 */
export function councilStands(record, now) {
  if (record === null || typeof record !== "object" || !COUNCIL_STATES.includes(record.state)) return null;
  if (record.state === "finished") return "finished";
  if (record.taken) return "taken";
  if (record.person) return "decided";
  const voting = record.state === "voting";
  if (voting && !Number.isSafeInteger(record.deadlineAt)) return "overdue";
  const t = councilClock(record, now);
  if ([record.at, record.startedAt].some((at) => Number.isSafeInteger(at) && !(t >= at - COUNCIL_CLOCK_MS)) || !Number.isSafeInteger(record.at)) return "unclear";
  if (voting) return t > record.deadlineAt + COUNCIL_OVERDUE_MS ? "overdue" : "voting";
  return t - record.at < COUNCIL_LINE_MS ? "waiting" : "late";
}
/**
 * Whether a council has the request now, so that it is not a person's yet: it was asked a moment ago and waits to start, or it votes
 * and began while the request was still its own. One that began later, or whose worker's clock is so far ahead that it seems to,
 * never takes back what a person's list had: `startedAt` is that worker's clock and `at` the asking one's, a minute apart at most.
 */
export function councilHas(record, now) {
  const stands = councilStands(record, now);
  if (stands === "waiting") return true;
  const inLine = Number.isSafeInteger(record?.startedAt) && record.startedAt - record.at < COUNCIL_LINE_MS - COUNCIL_CLOCK_MS;
  // One that began in line and a little later than now, by that other clock, has it all the same: else it would go and come back.
  return inLine && (stands === "voting" || (stands === "unclear" && record.state === "voting" && councilClock(record, now) >= record.at - COUNCIL_CLOCK_MS));
}

/** Whether a member flagged the request this is a council of, off its outcomes' words alone, so off an agent's copy too. */
export const councilFlagged = (record) => Array.isArray(record?.outcomes) && record.outcomes.includes("flagged");

/** Whether the members were ever asked anything. A council that a cap, a thin context or a person stopped before that spent nothing. */
export const councilStarted = (record) => record?.startedAt !== null && record?.startedAt !== undefined;

/**
 * What kind of thing a request is, by which earlier ones like it are found: the class its three readings agree on, and for a roadmap's
 * request `roadmap`, whatever its words read like (the worker keeps its decisions so). A set of questions (issue #1566) has one where each
 * question a council voted on is of it. Null where it has none.
 */
export function councilKindOf(record) {
  if (record.request.kind === "roadmap") return "roadmap";
  const kinds = new Set((councilParts(record)?.filter((part) => part.vote) ?? [record]).map((part) => councilClass(part.classed)));
  return kinds.size === 1 ? [...kinds][0] : null;
}

/** The earlier choices on requests like `record`'s, made before it was asked: on the same gate, or of the same class. */
function alikeOf(decisions, record) {
  const category = councilKindOf(record);
  const like = (d) => (record.request.gate !== null ? d.gate === record.request.gate : category !== null && d.class === category && d.gate === null);
  const rows = decisions.filter((d) => d.at < record.at && d.choice !== null && like(d));
  return { rows: rows.slice(0, COUNCIL_ALIKE_SHOWN), more: Math.max(0, rows.length - COUNCIL_ALIKE_SHOWN) };
}

/**
 * How a project's council stands (#1241): `{ mode, why, live, since, ended, proof, bar, lately, of, week }`. `mode` and `why` are the worker's own judgement (`councilModeNow`), `live` whether the switch is on
 * whatever the file says, `since` `{ at, by }` while it is, `ended` `{ at, why }` since it is not, `proof` how the ten it stands on are, `bar` the one a press is judged by, `lately` its settles of
 * 24 hours against `of`, and `week` what it settled and sent on in 7 days. `n` is the switch's number, so that a preview older than its last change is known, and `afterNo` how its ten
 * stand once a person says no to a settle, `falls` where that puts it back in shadow. `entry` is the projects file's, `records` the project's newest and `held` its switch as it was read.
 */
export function councilStanding({ entry, records, held, lately, now }) {
  const switched = held !== null && held.newer !== true;
  const { mode, why } = councilModeNow(entry, held, records);
  const recent = records.filter((r) => r.state === "finished" && r.endedAt >= now - COUNCIL_SETTLED_MS);
  const settled = recent.filter((r) => r.settled).length;
  const live = switched && held.on && held.older !== true;
  const next = live ? [{ agreed: false }, ...held.proof].slice(0, COUNCIL_BAR.requests) : null;
  const agreedNext = next?.filter((row) => row.agreed).length ?? 0;
  return {
    mode, why, live, n: switched ? held.n : 0, afterNo: next === null ? null : { requests: next.length, agreed: agreedNext, falls: agreedNext < COUNCIL_BAR.agreed }, since: switched && held.on ? { at: held.at, by: held.by } : null,
    ended: switched && !held.on ? { at: held.ended.at, why: held.ended.why } : null,
    proof: switched ? { requests: held.proof.length, agreed: held.proof.filter((row) => row.agreed).length } : null,
    bar: councilBar(records, councilOf(entry), switched ? held : null), lately, of: COUNCIL_SETTLES.project,
    week: { settled, sent: recent.length - settled },
  };
}

/**
 * The reader. `ofProject(project)` answers `{ rows, more, unreadable, day }`; `tallyOf(entry)` how often the council that the
 * project `entry` of the projects file has now would have settled a request and the person chose the same, or null where it is off; `one(project, id, { texts })` `{ council, day, text, alike }`, or
 * `{ none: true }` for one that is not there or not this project's and `{ newer: true }` for one a later release wrote;
 * `settledOf(entries)` what the councils of those projects, entries of the projects file or their ids alone, settled or would have settled in the last 7 days, newest first, each with that council's tally,
 * and `back`, the ones that went back to shadow by themselves since;
 * `ofRows(rows)` the records of the parked rows' requests by council id, `ofRoadmap(ids)` the same for a roadmap's requests by their own ids,
 * the last one's where a request had two, and `{ damaged, id }` for one nobody can read, and `textsOf(ids)` the private halves of councils by id, an
 * operator's read alone. `settingsOf(project, council, { texts, fresh })` is what the project's Settings count of them (#1242, `countCouncilRecord`), `council`
 * by its judges, its repositories and its mandate (`councilIdentity`), off the same kept read, or past it (`fresh`) for an act that says what its
 * councils do now. Every count goes over the one list a settle is judged by (#1241, `councilRows`), the ten the project's switch keeps among it. Each throws on a client fault, which its callers say.
 */
export function makeCouncilReads({ redis, now = Date.now }) {
  const store = makeCouncilStore({ redis, now });
  const switches = makeCouncilSwitches({ redis, now });
  const lists = new Map();
  /** A day's money, or null once its key may be gone, three days after its last change: an empty day and a forgotten one read alike. */
  const dayOf = async (project, at) => (now() - Date.parse(`${utcDay(at)}T00:00:00Z`) < COUNCIL_DAY_KEPT_MS ? { at: utcDay(at), ...(await store.day(project, utcDay(at))) } : null);
  /** How often `council` (`councilIdentity`, or a record of one) would have settled a request, and the person chose the same. */
  const countOf = ({ records, held }, council) => { const { would, agreed } = councilShadowTally(records, council, held); return { would, agreed }; };
  /** A project's newest records, its day and its switch, as read at most `COUNCILS_KEPT_MS` ago. */
  const listOf = async (project) => {
    const t = now();
    const kept = lists.get(project);
    if (kept && t - kept.at >= 0 && t - kept.at < COUNCILS_KEPT_MS) return kept.got;
    const [{ records, unreadable }, day, { held }] = await Promise.all([store.list(project, { limit: COUNCIL_LISTED }), store.day(project), switches.read(project)]);
    const got = { records, unreadable, day, held };
    lists.delete(project);
    lists.set(project, { at: t, got });
    if (lists.size > 50) lists.delete(lists.keys().next().value);
    return got;
  };
  /** The same records, each that is not over with how far its worker's clock is ahead of this one; without that where nobody can say. */
  const clocked = async (records) => {
    const open = records.filter((r) => r && r.newer !== true && r.damaged !== true && r.state !== "finished" && !r.taken);
    if (open.length === 0) return records;
    const ages = await Promise.resolve().then(() => store.ages(open.map((r) => r.id))).catch(() => new Map());
    const t = now();
    return records.map((r) => councilAhead(r, ages, t));
  };
  return {
    async settingsOf(project, council, { texts = false, fresh = false } = {}) {
      if (fresh) lists.delete(project);
      const [{ records, unreadable, held }, decisions] = await Promise.all([listOf(project), store.decisions(project)]);
      return countCouncilRecord({ records, unreadable, decisions, held, council, now: now(), readText: texts ? (id) => store.readText(id) : null });
    },
    async settledOf(entries) {
      const since = now() - COUNCIL_SETTLED_MS;
      const projects = entries.map((entry) => (typeof entry === "string" ? entry : entry.id));
      const read = await Promise.all([...new Set(projects)].map(listOf));
      // A council whose file still says decide, and whose switch went off by itself lately (#1241): told of where its project's requests come to a person again.
      const back = entries.filter((entry) => entry?.council?.mode === "decide").map((entry) => ({ project: entry.id, held: read[[...new Set(projects)].indexOf(entry.id)]?.held ?? null }))
        .filter(({ held }) => held !== null && held.newer !== true && !held.on && held.ended.why !== "person" && held.ended.at >= since)
        .map(({ project, held }) => ({ project, ended: { at: held.ended.at, why: held.ended.why }, proof: { requests: held.proof.length, agreed: held.proof.filter((row) => row.agreed).length } }));
      const rows = read.flatMap(({ records, held }) => records.filter((r) => Number.isSafeInteger(r.endedAt) && r.endedAt >= since && ["settled", "would-settle"].some((word) => r.outcomes.includes(word))).map((record) => ({ record, tally: record.setup === null ? null : countOf({ records, held }, record) }))).sort((a, b) => b.record.endedAt - a.record.endedAt);
      const shown = rows.slice(0, COUNCILS_SETTLED_SHOWN);
      // Whose the rest are, so that a reader finds them where they are listed: each project's own page.
      const rest = new Map();
      for (const { record } of rows.slice(shown.length)) rest.set(record.project, (rest.get(record.project) ?? 0) + 1);
      return { rows: shown.map(({ record }) => record), more: rows.length - shown.length, rest: [...rest].sort(([, a], [, b]) => b - a), unreadable: read.reduce((n, r) => n + r.unreadable, 0), back, tallies: Object.fromEntries(shown.map(({ record, tally }) => [record.id, tally])) };
    },
    /** Whether the council of `entry`, a project of the projects file, decides now and how its switch stands (#1241, `councilStanding`). */
    async standingOf(entry, { fresh = false } = {}) {
      if (fresh) lists.delete(entry.id);
      const { records, held } = await listOf(entry.id);
      return councilStanding({ entry, records, held, lately: await store.settledLately(entry.id), now: now() });
    },
    /** The council whose settle started the run `runId` (#1241), from before it is in line, or null for every other run. A job that goes on after a host was lost (`.r1`) is the same run. */
    async ofRun(runId) {
      const id = await store.ofRun(String(runId ?? "").replace(/\.r[1-9]$/, ""));
      const record = id === null ? null : await store.read(id);
      return record === null || record.newer ? null : record;
    },
    /** What the councils of `entries` settled by themselves since `since`, newest first (#1241): `[{ project, id, item, at, no }]`, `no` whether a person said no to it. Throws what its reads throw. */
    async settledSince(entries, since) {
      const read = await Promise.all(entries.map((entry) => listOf(entry.id)));
      return read.flatMap(({ records }) => records.filter((r) => r.settled && r.settled.at >= since)).sort((a, b) => b.settled.at - a.settled.at).map((r) => ({ project: r.project, id: r.id, item: r.request.item, at: r.settled.at, no: r.person !== null }));
    },
    /** The councils that settled a request on `item`, `kind:owner/name#number`, in the last 35 days, newest first (#1241). */
    async settledOn(item) {
      const ids = await store.settledOn(item);
      return ids.length === 0 ? [] : [...(await store.readMany(ids)).values()].filter((r) => r.settled);
    },
    async tallyOf(entry) {
      return councilOn(entry?.council) ? countOf(await listOf(entry.id), councilOf(entry)) : null;
    },
    async ofProject(project) {
      const t = now();
      const { records, unreadable, day } = await listOf(project);
      return { rows: await clocked(records.slice(0, COUNCILS_SHOWN)), more: Math.max(0, records.length - COUNCILS_SHOWN), unreadable, day: { at: utcDay(t), ...day } };
    },
    async one(project, id, { texts = false } = {}) {
      const record = await store.read(id);
      if (record === null) return { none: true };
      if (record.newer) return { newer: true };
      if (record.project !== project) return { none: true };
      const [day, text, decisions] = await Promise.all([dayOf(project, record.startedAt ?? record.at), texts ? store.readText(id) : undefined, texts ? store.decisions(project) : undefined]);
      return { council: (await clocked([record]))[0], day, ...(texts ? { text, alike: alikeOf(decisions, record) } : {}) };
    },
    async ofRows(rows) {
      const ids = (Array.isArray(rows) ? rows : []).map(councilIdOfRow).filter((id) => id !== null);
      if (ids.length === 0) return new Map();
      const records = await store.readMany(ids);
      const told = await clocked([...records.values()]);
      return new Map([...records.keys()].map((id, i) => [id, told[i]]));
    },
    async ofRoadmap(ids) {
      const two = (id) => [1, 0].map((generation) => ({ roadmap: { requestId: id, generation } }));
      const got = await store.readMany(ids.flatMap(two).map(councilIdOfRow), { damaged: true });
      const told = await clocked([...got.values()]);
      for (const [i, id] of [...got.keys()].entries()) got.set(id, told[i]);
      return new Map(ids.flatMap((id) => { const record = two(id).map((row) => got.get(councilIdOfRow(row))).find((r) => r !== undefined); return record === undefined ? [] : [[id, record]]; }));
    },
    async textsOf(ids) {
      const all = [...new Set(ids)];
      const texts = await Promise.all(all.map((id) => store.readText(id)));
      return Object.fromEntries(all.map((id, i) => [id, texts[i] ?? null]));
    },
    /** A person took a request over, or decided one: the next look at any list reads it again. */
    forget() { lists.clear(); },
  };
}

/** Where a council stands and what it came to, two kinds of closed words: what `/api/state` says of a parked request's, or null. */
export function councilStateOf(record) {
  if (record === null || typeof record !== "object" || !COUNCIL_STATES.includes(record.state)) return null;
  return { state: record.state, outcomes: COUNCIL_OUTCOMES.filter((word) => Array.isArray(record.outcomes) && record.outcomes.includes(word)) };
}

/**
 * A council as an agent reads it, rebuilt from closed words, counts and times: which request it was asked of (its priority and how
 * much it holds), where it stands and what it came to. No choice key, no member, no vote, no reason and no money.
 */
export function agentCouncil(record) {
  if (record === null || typeof record !== "object" || !COUNCIL_ID_RE.test(record.id ?? "")) return undefined;
  const at = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  return {
    id: record.id, ...(councilStateOf(record) ?? { state: null, outcomes: [] }),
    request: requestRecordOf(record.request?.counts ?? record.request),
    at: at(record.at), startedAt: at(record.startedAt), endedAt: at(record.endedAt), deadlineAt: at(record.deadlineAt),
    // When a person took the request over, and when it was decided or ended, so that a copy's lists and its count hold what a
    // person's do (`councilStands`): the time alone, never who or which choice.
    taken: Number.isSafeInteger(record.taken?.at) ? { at: record.taken.at } : null,
    person: record.person ? { at: at(record.person.at) } : null,
    ...(Number.isSafeInteger(record.aheadMs) ? { aheadMs: record.aheadMs } : {}),
  };
}

/** A council's page for an agent token: each record as `agentCouncil` keeps it, and what was not read as a yes or no. */
export function councilsForAgent(value) {
  if (value === null || typeof value !== "object") return undefined;
  const flags = Object.fromEntries(["unreachable", "none", "newer"].filter((key) => value[key] === true).map((key) => [key, true]));
  return {
    ...flags,
    ...(value.council ? { council: agentCouncil(value.council) } : {}),
    ...(Array.isArray(value.rows) ? { rows: value.rows.map(agentCouncil).filter((row) => row !== undefined), more: Number.isSafeInteger(value.more) ? value.more : 0, unreadable: Number.isSafeInteger(value.unreadable) ? value.unreadable : 0 } : {}),
  };
}

export { COUNCIL_DECISIONS_MIN };
