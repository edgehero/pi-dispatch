/**
 * A project's roadmap as the console reads and changes it (issue #1254, the Roadmap tab, `INT-ROADMAP-STATE`). The reads
 * are the store's own (`roadmap-store.mjs`): the roadmap in force, the proposal waiting for a person, the pins, the last
 * update's outcome, the newest log rows and the last read's facts. The writes are a person's (`roadmap-person.mjs`),
 * through the store's one write: the lock, the audit row in `PI_LOGS_DIR/roadmaps/` first, the compare and set.
 *
 * Every answer is an object: `{ unreadable }` where Valkey did not answer (a page says so; never read as "no roadmap"),
 * and a write's `{ outcome: "stale" }` or `{ outcome: "busy" }` passed on for the action to say.
 */
import { makeDriveStore, makeDriveSwitch } from "@edgehero/pi-dispatch/roadmap-drive";
import { ROADMAP_LOG_MAX, makeRoadmapAudit, makeRoadmapStore } from "@edgehero/pi-dispatch/roadmap-store";
import { answerBefore, answerOf, decisionDigest, misread, openDecisions, replacedBy, sameLine, sameWords, settledOfDecision, undecidedNow } from "@edgehero/pi-dispatch/roadmap-decisions";
import { makeRoadmapAsks } from "@edgehero/pi-dispatch/roadmap-asks";
import { makePlans, planMoving } from "@edgehero/pi-dispatch/goal-plan";
import { roadmapAskOf, roadmapRequestId } from "@edgehero/pi-dispatch/roadmap-request";
import { makeListsService } from "./list-view.mjs";
import { countsAlone, nearestFirst, plansAsGoals, openPlanOf } from "./open-plans.mjs";

/** How many of the newest log rows a Roadmap page lists. */
export const ROADMAP_LOG_ROWS = 10;
/** Issue #1363: how many an item's own page reads, for its history: every row the log keeps. */
export const ROADMAP_ITEM_LOG_ROWS = ROADMAP_LOG_MAX;
/** The most projects one page draws whole, and how many one round of the read of what waits (Needs you) asks at once. */
export const ROADMAP_WAITING_MAX = 64;
/** How long a read of each project's Now is kept: the live Overview asks every second, and Now changes with updates. */
export const ROADMAP_NOW_KEEP_MS = 10_000;

const codeOf = (error) => (typeof error?.code === "string" && /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(error.code) ? error.code : "error");

/** The first thing a stored proposal asks a person, in words an operator alone reads (`waiting`): null for goals alone. */
function firstAskOf(p) {
  const text = (v, max) => (typeof v === "string" && v !== "" ? v.slice(0, max) : null);
  const lane = (v) => (typeof v === "string" ? v : null);
  if (p.roadmap) return { changes: (Array.isArray(p.changes) ? p.changes : []).filter((c) => c?.outcome === "proposed" || c?.outcome === "applied").length };
  const move = (Array.isArray(p.requests) ? p.requests : []).find((r) => r && r.kind !== "goals" && typeof r.ref === "string") ?? null;
  return move === null ? null : { ref: text(move.ref, 300), from: lane(move.from), to: lane(move.to), why: text(move.why, 600) };
}

/**
 * Whether an item is open by a project's last whole read of its members, or null where that read was not whole: then nobody knows. A
 * member that is a folder has no forge to read, and hides nothing.
 */
function openBy(facts) {
  const repos = Array.isArray(facts?.repos) ? facts.repos.filter((r) => r?.state !== "not-a-repository") : [];
  if (!Array.isArray(facts?.items) || facts.cut || repos.length === 0 || repos.some((r) => r?.state !== "read" || r.cut === true)) return null;
  const refs = new Set(facts.items.map((i) => String(i?.ref).toLowerCase()));
  return (ref) => refs.has(ref.toLowerCase());
}

/**
 * A project's decisions as its goal's pages draw them (issue #1573): what is open, the one that holds up the most first, each with the
 * digest its answer names and what was decided `before`; what a person decided; and what the last update left out.
 *
 * `before` is what the answer would take the place of (`replaces`), or what stands under the id in other words, with `then`, how it was asked
 * where that is otherwise: `question` or `choices`. Of a decided one: `stillAsked` in these words, `askedAgain` where it is open, `asksNow` the
 * question that has its id now, and `held` where runs are not told it, since they would read it under an open question; `beforeHeld` where that
 * would be so of the answer before it, once this one is taken back.
 */
export function decisionsShown(record, facts = null) {
  const befores = new Map();
  const open = openDecisions(record, openBy(facts) ?? undefined).map((d) => {
    const e = answerBefore(record, d);
    const replaces = e !== null && replacedBy(record, d) === e;
    if (e !== null) befores.set(e, { question: d.question, replaces });
    return { ...d, digest: decisionDigest(d), before: e === null ? null : { ...e, replaces, then: sameWords(d, e) ? null : sameLine(d.question, e.question) ? "choices" : "question" } };
  });
  const decided = record.decided.map((e) => {
    const by = befores.get(e) ?? null;
    return { ...e, stillAsked: record.list.some((d) => answerOf(record, d) === e), askedAgain: by?.replaces === true, asksNow: by?.replaces === false ? by.question : null, held: misread(record, e), beforeHeld: e.before !== undefined && misread(undecidedNow(record, e), e.before) };
  });
  return { at: record.at, jobId: record.jobId, open, decided, left: record.left };
}

/** `row` of `decisionsShown` with `reaches` on each decided one: whether the project's runs are told it, by its settled list (`settled`); null where that was not read. */
export const decidedReach = (row, settled) => ({ ...row, decided: row.decided.map((e) => ({ ...e, reaches: settled === null ? null : !e.held && settled.some((k) => k.id === settledOfDecision(e).id && k.answer === e.answer) })) });

export function makeRoadmapService({ redis, logsDir, fs, host = "console", now = () => Date.now() }) {
  // A console with no logs directory reads the roadmap and refuses every write: an unrecorded change never applies.
  const audit = typeof logsDir === "string" && logsDir !== "" ? makeRoadmapAudit({ logsDir, ...(fs ? { fs } : {}) }) : { append() { throw Object.assign(new Error("no logs directory"), { code: "no-logs-dir" }); } };
  const store = makeRoadmapStore({ redis, audit, host });
  const drive = makeDriveStore({ redis });
  const driveSwitch = makeDriveSwitch({ redis });
  // Issue #1294: a person's asks of the host that keeps the roadmap (add an item the last read does not hold, make one).
  const asks = makeRoadmapAsks({ redis, now });
  // Issue #1310: a person's goals as several tasks, each a plan the same host takes (goal-plan.mjs).
  const plans = makePlans({ redis, now });
  let nowKept = null;
  let openPlansKept = null;
  // Moved on by each plan a person makes or changes here, so a read begun before it is never kept after it.
  let plansEpoch = 0;
  const forgetPlans = () => {
    plansEpoch += 1;
    openPlansKept = null;
  };
  let placeKept = null;
  let waitingKept = null;
  let decisionsKept = null;
  // Moved on by each change a person makes here, so a read of what waits begun before it is never kept after it.
  let waitingEpoch = 0;
  const forgetWaiting = () => {
    waitingEpoch += 1;
    waitingKept = null;
    decisionsKept = null;
  };
  const guarded = async (fn) => {
    try {
      return await fn();
    } catch (error) {
      return { unreadable: codeOf(error) };
    }
  };
  return {
    store,
    // Central lists (list-view.mjs): their declarations and roadmaps, on the same client and audit file.
    lists: makeListsService({ redis, audit, store, host, now }),
    /**
     * Everything a Roadmap page draws for one project. `logRows` the newest log rows it reads: the tab's ten, or an item's
     * own page (issue #1363) every row the log keeps, which it reads for that item's history.
     */
    read(project, { logRows = ROADMAP_LOG_ROWS } = {}) {
      return guarded(async () => {
        const [current, proposal, pins, last, log, facts, journal, compared, shownBy, real, stopped, asked, planned] = await Promise.all([store.current(project), store.proposal(project), store.pins(project), store.last(project), store.log(project, logRows), store.items(project), drive.journalRows(project, 5), drive.comparedRows(project, 10), store.view(project), driveSwitch.state(project), driveSwitch.stopped(), asks.list(project), plans.rows(project)]);
        // A plan this release does not read is left out, never drawn as none.
        return { current, proposal, pins: pins ?? {}, last, log, facts, drive: { journal, compared, real, stopped }, view: shownBy, asks: asked, plans: planned.map((r) => r.plan).filter(Boolean) };
      });
    },
    /**
     * What waits for a person, project by project (Needs you's roadmap rows): `{ rows: [{ project, requests, proposal,
     * goals, at }] }` for each project with a proposal stored, in the order asked: counts, marks and a time, for every role.
     * Every project asked about is read, `ROADMAP_WAITING_MAX` at a time: one left out would say nothing waits on it.
     * `words` (issue #1357), an operator's read alone, adds the first thing each asks, `first`: `{ ref, from, to, why }` for a
     * move, with the flow's own reason, or `{ changes }` for a proposal to apply whole. `ids` adds `asks`, what each request is known
     * by (roadmap-request.mjs), a digest each, for whoever asks what the project's council made of them (#1242).
     */
    waiting(projects, { words = false, ids: named = false } = {}) {
      return guarded(async () => {
        const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
        const got = [];
        for (let i = 0; i < ids.length; i += ROADMAP_WAITING_MAX) got.push(...(await Promise.all(ids.slice(i, i + ROADMAP_WAITING_MAX).map((p) => store.proposal(p)))));
        return {
          rows: ids.flatMap((project, i) => {
            const p = got[i];
            if (!p || p.corrupt) return [];
            const requests = Array.isArray(p.requests) ? p.requests.length : 0;
            const whole = p.roadmap ? 1 : 0;
            const first = words ? firstAskOf(p) : null;
            return requests + whole + (typeof p.goalsProposal === "string" ? 1 : 0) > 0 ? [{ project, requests, proposal: whole === 1, goals: typeof p.goalsProposal === "string", at: typeof p.at === "string" ? p.at : null, ...(first === null ? {} : { first }), ...(named ? { asks: (Array.isArray(p.requests) ? p.requests : []).map(roadmapAskOf).filter((ask) => ask !== null).map((ask) => roadmapRequestId(project, ask)) } : {}) }] : [];
          }),
        };
      });
    },
    /**
     * `waiting`'s counts, kept `ROADMAP_NOW_KEEP_MS` (issue #1357): Needs you counts them on Home and in the sidebar's badge,
     * so every page asks, every second or two on a live one. A person's change made here drops what is kept; a read that did
     * not answer is never kept.
     */
    async waitingNow(projects) {
      const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
      if (ids.length === 0) return { rows: [] };
      const key = ids.join("\n");
      const at = now();
      if (waitingKept && waitingKept.key === key && at >= waitingKept.at && at - waitingKept.at < ROADMAP_NOW_KEEP_MS) return waitingKept.value;
      const epoch = waitingEpoch;
      const value = await this.waiting(ids, { ids: true });
      if (!value.unreadable && epoch === waitingEpoch) waitingKept = { key, at, value };
      return value;
    },
    /**
     * The decisions each project's goal waits for (issue #1573): `{ rows: [{ project, open, since }] }` for each with one open, in the
     * order asked, counts and the day the oldest was asked, for every role; one whose record this release cannot read is `{ project,
     * unread: true }`, never none. `words`, an operator's read alone, is `{ project, ...decisionsShown }` of every project asked about.
     */
    decisions(projects, { words = false } = {}) {
      return guarded(async () => {
        const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
        const got = [];
        for (let i = 0; i < ids.length; i += ROADMAP_WAITING_MAX) got.push(...(await Promise.all(ids.slice(i, i + ROADMAP_WAITING_MAX).map((p) => Promise.all([store.decisions(p), words ? store.items(p) : null])))));
        return {
          rows: ids.flatMap((project, i) => {
            const [record, facts] = got[i];
            if (!Array.isArray(record.list)) return [{ project, unread: true }];
            if (words) return [{ project, ...decisionsShown(record, facts) }];
            const open = openDecisions(record);
            return open.length === 0 ? [] : [{ project, open: open.length, since: Math.min(...open.map((d) => d.since)) }];
          }),
        };
      });
    },
    /** Those counts, kept as `waitingNow` keeps its own, for the badge and Home; a person's answer made here drops what is kept. */
    async decisionsNow(projects) {
      const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
      if (ids.length === 0) return { rows: [] };
      const key = ids.join("\n");
      const at = now();
      if (decisionsKept && decisionsKept.key === key && at >= decisionsKept.at && at - decisionsKept.at < ROADMAP_NOW_KEEP_MS) return decisionsKept.value;
      const epoch = waitingEpoch;
      const value = await this.decisions(ids);
      if (!value.unreadable && epoch === waitingEpoch) decisionsKept = { key, at, value };
      return value;
    },
    /** A person's answer to one, and taking it back (`roadmap-store.mjs` `decide`, `undecide`): the store's outcome, or `{ unreadable }`. */
    async decide(project, fields) {
      const got = await guarded(() => store.decide(project, { ...fields, now: now() }));
      forgetWaiting();
      return got;
    },
    async undecide(project, fields) {
      const got = await guarded(() => store.undecide(project, { ...fields, now: now() }));
      forgetWaiting();
      return got;
    },
    /**
     * Every roadmap a page draws at once (the fleet's timeline): `{ rows: [{ project, read }] }` in the order asked, each
     * `read` as `read(project)` answers it, at most `ROADMAP_WAITING_MAX` projects.
     */
    readAll(projects) {
      return guarded(async () => {
        const all = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
        const ids = all.slice(0, ROADMAP_WAITING_MAX);
        const reads = await Promise.all(ids.map((p) => this.read(p)));
        return { rows: ids.map((project, i) => ({ project, read: reads[i] })), more: all.length - ids.length };
      });
    },
    /**
     * Each project's Now, for Home and Projects: `{ rows: [{ project, now, next, at }] }` in the order asked, for each
     * project with a roadmap kept; references alone (Home's Coming up names the first of Next too, issue #1356).
     */
    async nowOf(projects) {
      const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string").slice(0, ROADMAP_WAITING_MAX);
      const key = ids.join("\n");
      const at = now();
      if (nowKept && nowKept.key === key && at >= nowKept.at && at - nowKept.at < ROADMAP_NOW_KEEP_MS) return nowKept.value;
      const value = await guarded(async () => {
        const got = await Promise.all(ids.map((p) => store.current(p)));
        return { rows: ids.flatMap((project, i) => (got[i]?.roadmap && !got[i].corrupt ? [{ project, now: (got[i].roadmap.lanes?.now ?? []).filter((r) => typeof r === "string").slice(0, 10), next: (got[i].roadmap.lanes?.next ?? []).filter((r) => typeof r === "string").slice(0, 10), at: typeof got[i].at === "string" ? got[i].at : null }] : [])) };
      });
      // An unanswered read is never kept: the next tick asks again.
      if (!value.unreadable) nowKept = { key, at, value };
      return value;
    },
    /**
     * The open plans of these projects, for Home (issue #1645): `{ plans, unread }`, `plans` as `openPlanOf` says each, the nearest date
     * first, and `unread` the projects whose plans did not read, or that hold a plan this release does not read: a nearer one may be
     * missing there, and it is never "no plan". A roadmap that does not read leaves its plan's slack not known. Every project asked about
     * is read, `ROADMAP_WAITING_MAX` at a time, and its roadmap only where it has an open plan with a date. Kept as `nowOf` keeps its own, never where
     * Valkey did not answer for one. `words`, for an operator's page alone; without it only the counts (`countsAlone`). `goals` the goals as the page read them, whose name, day and slack count (`plansAsGoals`).
     */
    async nearestPlans(projects, { words = false, goals = null } = {}) {
      const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
      const key = ids.join("\n");
      const at = now();
      let value = openPlansKept && openPlansKept.key === key && at >= openPlansKept.at && at - openPlansKept.at < ROADMAP_NOW_KEEP_MS ? openPlansKept.value : null;
      if (value === null) {
        const epoch = plansEpoch;
        const read = (project) => guarded(async () => {
          const rows = await plans.rows(project);
          const open = rows.map((r) => r.plan).filter((p) => p !== null && planMoving(p, at));
          const current = open.some((p) => p.by !== null) ? await store.current(project) : null;
          return { plans: open.map((p) => openPlanOf(p, current?.corrupt ? null : current?.roadmap ?? null, at)), unread: rows.some((r) => r.plan === null) };
        });
        const got = [];
        for (let i = 0; i < ids.length; i += ROADMAP_WAITING_MAX) got.push(...(await Promise.all(ids.slice(i, i + ROADMAP_WAITING_MAX).map(read))));
        value = { plans: nearestFirst(got.flatMap((g) => g.plans ?? [])), unread: ids.filter((_, i) => got[i].unreadable !== undefined || got[i].unread) };
        if (epoch === plansEpoch && got.every((g) => g.unreadable === undefined)) openPlansKept = { key, at, value };
      }
      const shown = goals === null ? value : { ...value, plans: nearestFirst(plansAsGoals(value.plans, goals)) };
      return words ? shown : countsAlone(shown);
    },
    /**
     * Where one project's roadmap has `item`, whole lanes however long (issue #1357): `{ lane }`, `now`, `next` or null for
     * neither, `{ none: true }` for a project that keeps none, or `{ unreadable }`.
     */
    async placeOf(project, item) {
      const key = `${project}\n${item}`;
      const at = now();
      if (placeKept && placeKept.key === key && at >= placeKept.at && at - placeKept.at < ROADMAP_NOW_KEEP_MS) return placeKept.value;
      const value = await guarded(async () => {
        const got = await store.current(project);
        if (!got?.roadmap || got.corrupt) return { none: true };
        const named = (lane) => (Array.isArray(got.roadmap.lanes?.[lane]) ? got.roadmap.lanes[lane] : []).some((ref) => typeof ref === "string" && ref.toLowerCase() === item);
        return { lane: ["now", "next"].find(named) ?? null };
      });
      if (!value.unreadable) placeKept = { key, at, value };
      return value;
    },
    /**
     * Write a person's roadmap over the one whose id was `expectedId`: the store's outcome, or `{ unreadable }`. `touched`
     * the items the person's change names: in Now, each becomes a person's (what drive may start).
     */
    write(project, { roadmap, expectedId, by, row, touched = [], back = false, role = "person" }) {
      return guarded(() => store.write(project, { roadmap, expectedId, writer: { kind: role === "agent" ? "agent" : "person", by }, row, now: now(), touched, back }));
    },
    pin(project, ref, lane, by, role = "person") {
      return guarded(async () => {
        await store.pin(project, ref, lane, { by, role: role === "agent" ? "agent" : "person", now: now() });
        return { ok: true };
      });
    },
    unpin(project, ref, by, role = "person") {
      return guarded(async () => {
        await store.unpin(project, ref, { by, role: role === "agent" ? "agent" : "person", now: now() });
        return { ok: true };
      });
    },
    /** The Roadmap tab's default view (`lanes` or `timeline`), its audit row first. */
    setView(project, view, by, role = "person") {
      return guarded(async () => {
        await store.setView(project, view, { by, role: role === "agent" ? "agent" : "person", now: now() });
        return { ok: true };
      });
    },
    /**
     * Issue #1359: the drive switches the Automations list draws a roadmap that drives by: every project's stop, and each of
     * `projects`' own switch (`{ on, by, at }` where its real starts are on, else null). One round of reads, no audit, no write;
     * `{ unreadable }` where Valkey did not answer, so a row says its state is not known, never that it is in shadow.
     */
    driveStates(projects) {
      return guarded(async () => {
        const ids = (Array.isArray(projects) ? projects : []).filter((p) => typeof p === "string");
        const [stopped, ...states] = await Promise.all([driveSwitch.stopped(), ...ids.map((p) => driveSwitch.state(p))]);
        return { stopped: stopped ?? null, byProject: Object.fromEntries(ids.map((p, i) => [p, states[i] ?? null])) };
      });
    },
    /**
     * Drive's real starts (issue #1254): the switch, each change's audit row first, as every roadmap write. `on` and `off`
     * are one project's, `stop` and `resume` every project's.
     */
    driveSwitch(change, { project = null, by, role = "person" }) {
      return guarded(async () => {
        const at = new Date(now()).toISOString();
        // A change that starts runs is never made unrecorded; one that only stops them (off, stop) is made even when the
        // audit file cannot be written, since stopping must always be possible, and says so.
        try {
          audit.append({ at, project, outcome: `drive-${change}`, writer: { kind: role, by } });
        } catch (error) {
          if (change === "on" || change === "resume") throw error;
        }
        if (change === "on") await driveSwitch.turnOn(project, by, at);
        else if (change === "off") await driveSwitch.turnOff(project);
        else if (change === "stop") await driveSwitch.stop(by, role, at);
        else if (change === "resume") await driveSwitch.resume();
        else throw Object.assign(new Error("no such change"), { code: "invalid" });
        return { ok: true };
      });
    },
    /**
     * Issue #1294: ask the host that keeps `project`'s roadmap to add an item or make one (`fields` the ask's own, with
     * who asked): `{ outcome: "added", ask }`, `{ outcome: "full" }`, or `{ unreadable }`. The console's audit log holds
     * the action's row; the roadmap's own audit file holds what the host does with it, as it does it.
     */
    ask(project, fields) {
      return guarded(() => asks.add(project, fields));
    },
    /**
     * Issue #1310: a person's goal, kept as its plan for the host that keeps the roadmap: `{ outcome: "added", plan }`, `{ outcome:
     * "full" }` (20 plans that have not ended) or `{ unreadable }`. The console's audit log holds the action's row; the roadmap's own
     * audit file holds what the host makes of it, an issue at a time.
     */
    async addPlan(project, plan) {
      const got = await guarded(() => plans.add(project, plan));
      forgetPlans();
      return got;
    },
    /** A project's plans as this release reads them, `{ plans }`, or `{ unreadable }`. */
    plansOf(project) {
      return guarded(async () => ({ plans: (await plans.rows(project)).map((r) => r.plan).filter(Boolean) }));
    },
    /** One plan, `{ id, raw, plan }`, `{ none: true }`, or `{ unreadable }`. */
    plan(project, id) {
      return guarded(async () => (await plans.one(project, id)) ?? { none: true });
    },
    /** A plan's one write, over the value it was read as: `{ outcome: "swapped" | "lost" }`, or `{ unreadable }`. */
    async swapPlan(project, id, raw, next) {
      const got = await guarded(async () => ({ outcome: await plans.swap(project, id, raw, next) }));
      forgetPlans();
      return got;
    },
    /**
     * Change the proposal under the lock (`editProposal`), its audit row first. `answered` (issue #1242), `{ choice, by }`: what the
     * person, or an agent, chose for each request this settles, for the project's council.
     */
    async editProposal(project, change, row, answered = null) {
      const got = await guarded(() => store.editProposal(project, change, { row, now: now(), answered }));
      // After the write, so the next page counts what is left of it.
      forgetWaiting();
      return got;
    },
  };
}
