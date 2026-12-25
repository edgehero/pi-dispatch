/**
 * A project's knowledge as the console reads and changes it (issue #1317, `INT-PROJECT-KNOWLEDGE`): the standing answers of the triggers file with how each
 * stands now, the notes runs proposed, and the four acts of a person on them.
 *
 * ROLES. Titles, texts, sources, runs and who adopted are an operator's. A viewer and an agent token read counts by project and nothing else, decided
 * by the role alone, and nothing here is an agent's tool.
 *
 * WHAT COULD NOT BE READ is said: a list is absent and a count is null, never empty or 0.
 */
import * as nodeFs from "node:fs";
import { ANSWER_RUN_RE, answerStandingSource, makeAnswerDraftStore } from "@edgehero/pi-dispatch/answerer";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { adoptedMs, freshnessOf, hiddenIn, isKnowledgeFolder, isKnowledgeRepo, KNOWLEDGE_LIMITS, memberOf, sourceKey } from "@edgehero/pi-dispatch/knowledge";
import { makeKnowledgeLooks } from "@edgehero/pi-dispatch/knowledge-looks";
import { makeKnowledgeNotes, NOTE_KEEP_MS, noteFrom, NOTES_LIMITS } from "@edgehero/pi-dispatch/knowledge-notes";
import { isProjectId, parseProjects } from "@edgehero/pi-dispatch/projects";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { makeWorkStore } from "@edgehero/pi-dispatch/work-record";
import { applyStandingAnswers } from "./answerer-actions.mjs";
import { boundedClient, CONFIRM_READ_TIMEOUT_MS, refusedByValkey, unconfirmedWrite, valkeyRead, within } from "./job-actions.mjs";
import { answerSeen, planAnswerAdopt, planAnswerReconfirm, planNoteDismiss, reviewDaysOf, sourceRefs, sourcesNow } from "./knowledge-plans.mjs";
import { writeTracking } from "./read-model.mjs";

/** How long a preview waits for a worker to read the files as they are now. A worker looks at the asks every 2 seconds. */
export const SOURCE_WAIT_MS = 9_000;
const SOURCE_POLL_MS = 500;

/** What a Dismiss, or a note's end after its Adopt, says where Valkey did not answer the write. */
export const NOTE_SETTLE_UNCONFIRMED = unconfirmedWrite({ what: "The note", done: "dismissed", asked: "it", next: "Reload the project's Knowledge page once Valkey answers." });
const ADOPTED_NOTE_STAYS = "The note it came from could not be taken off the list; dismiss it there.";

const KEPT_GONE = "This answer is not kept for the project any more, so which run asked is not known. Reload the page. Nothing was changed.";
const KEPT_UNREAD = "What the project keeps could not be read, so which run asked is not known. Nothing was changed. Try again once Valkey answers.";

const plainId = (v) => typeof v === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(v);

/** One answer as an operator reads it. */
function answerRow(answer, { looks, projects, now, used }) {
  // Without the looks or the projects file, what holds an answer back all the same is still said: its words, and its age.
  const fresh = freshnessOf(answer, looks ?? new Map(), { now, projects: looks === null ? null : projects });
  const at = adoptedMs(answer);
  const states = looks === null ? new Map() : new Map(fresh.sources.map((s) => [sourceKey(s.source), s]));
  return {
    id: answer.id, seen: answerSeen(answer), title: answer.title, text: answer.text, projects: [...answer.projects],
    ...(answer.repo !== undefined ? { repo: answer.repo } : { folder: answer.folder }),
    adopted: at === null ? null : { at, by: answer.adopted?.by ?? null, from: answer.adopted?.from ?? null },
    reviewAfterDays: answer.reviewAfterDays ?? null, reviewAt: at === null || answer.reviewAfterDays === undefined ? null : at + answer.reviewAfterDays * 86_400_000,
    sources: (answer.sources ?? []).map(({ sha, ...ref }) => {
      const s = states.get(sourceKey(ref));
      return { ...ref, sha, state: s?.state ?? "unknown", at: s?.at ?? null, ...(s?.host !== undefined && { host: s.host }), ...(s?.since !== undefined && { unreadSince: s.since, unreadWhy: s.why ?? null }) };
    }),
    // Null where the looks or the projects file could not be read and the answer has files: whether it holds is then not known.
    stale: fresh.stale, why: [...fresh.why], unreadSince: looks === null ? null : fresh.unreadSince,
    // The first character of its words that nobody sees, for an answer whose `why` has `hidden`.
    ...(fresh.why.includes("hidden") && { hidden: hiddenIn(answer.title) ?? hiddenIn(answer.text) }),
    used,
  };
}

/** The projects a list of answers or a file names, each with its counts: what every role may read. */
function countsOf(ids, answers, notes) {
  return ids.map((id) => {
    const own = answers === null ? null : answers.filter((a) => a.projects.includes(id));
    return {
      project: id,
      answers: own === null ? null : own.length,
      reconfirm: own === null || own.some((a) => a.stale === null) ? null : own.filter((a) => a.stale).length,
      notes: notes === null ? null : notes.get(id)?.notes.length ?? 0,
      // Proposed notes in a form this release does not read (a later release's): said, never left out of what waits.
      unreadable: notes === null ? null : notes.get(id)?.unreadable ?? 0,
    };
  });
}

export function makeKnowledgeService({ paths, env = {}, fs = nodeFs, now = Date.now, redisFn = makeRedisClient, looksFn = makeKnowledgeLooks, notesFn = makeKnowledgeNotes, settledFn = makeWorkStore, draftsFn = makeAnswerDraftStore, waitMs = SOURCE_WAIT_MS, pollMs = SOURCE_POLL_MS, readTimeoutMs = CONFIRM_READ_TIMEOUT_MS } = {}) {
  const using = async (fn, { tracking = false } = {}) => {
    const redis = boundedClient(redisFn, paths.valkeyUrl);
    const tracked = tracking ? writeTracking(redis) : null;
    const client = tracked ? tracked.redis : redis;
    try {
      return await fn({ looks: looksFn({ redis: client, now }), notes: notesFn({ redis: client, now }), settled: settledFn({ redis: client }), drafts: draftsFn({ redis: client, now, retentionDays: Number(env.PI_LOG_RETENTION_DAYS ?? 30) }) }, tracked);
    } finally {
      try { redis.disconnect?.(); } catch { /* already closed */ }
    }
  };
  /** The projects file's own projects, or null where it could not be read. */
  const projectsNow = () => {
    try { return paths.projectsFile ? parseProjects(fs.readFileSync(paths.projectsFile, "utf8"), paths.projectsFile) : []; }
    catch (error) { return error?.code === "ENOENT" ? [] : null; }
  };
  const standing = () => {
    try { return { answers: parseTriggersDocument(fs.readFileSync(paths.triggersPath, "utf8"), paths.triggersPath).standingAnswers ?? [] }; }
    catch (error) { return error?.code === "ENOENT" ? { answers: [] } : { unread: true }; }
  };
  /**
   * The files as they are now: an ask a worker answers, waited for, then every kept look. `{ looks, ask }`. A host that could not read a file has
   * answered as well, and another may still: only a file that was read ends the wait, and else the time does.
   */
  const lookNow = async (looks, refs) => {
    if (refs.length === 0) return { looks: new Map(), ask: null };
    const ask = await valkeyRead(looks.ask(refs));
    const until = now() + waitMs;
    for (let tries = Math.ceil(waitMs / pollMs); ; tries -= 1) {
      const kept = await valkeyRead(looks.read());
      if (tries <= 0 || now() >= until || refs.every((ref) => (kept.get(sourceKey(ref)) ?? []).some((row) => row.ask === ask && row.why === null))) return { looks: kept, ask };
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  };
  const adoptedNow = (by, from) => ({ at: new Date(now()).toISOString(), by, ...(from !== undefined && { from }) });

  /** The files a sent draft cited, with the ids they had: `{ refs, was }`. None for a run without a draft. */
  const citedBy = async (drafts, runId, about) => {
    const [meta, cited] = await valkeyRead(Promise.all([drafts.readMeta(runId), drafts.cited(runId)]));
    const files = (meta?.sources ?? []).filter((s) => s.kind === "repository" && about.repo !== undefined);
    const refs = files.map((s) => ({ ...about, path: s.name }));
    return { refs, was: (ref) => (cited[ref.path] === undefined ? null : { sha: cited[ref.path], at: meta.at }) };
  };

  /** The answer `id` that `project` keeps for all its tasks (`settled.mjs`), null where it keeps it no more, undefined where its list could not be read. */
  const keptOne = async (settled, project, id) => {
    const got = await settled.settledForProject(project);
    return !Array.isArray(got.settled) ? undefined : got.settled.find((e) => e.id === id) ?? null;
  };

  async function planAdd({ looks, drafts, settled }, asked, by) {
    let params = asked;
    let kept = null;
    if (params.kept !== undefined) {
      // Which run asked is what the list says, and nothing a page sends: a run beside the entry's id is not read.
      const { runId: _r, kept: id, ...rest } = params;
      const [project, ...others] = Array.isArray(rest.projects) ? rest.projects : [];
      if (others.length > 0) return { refusal: "An answer kept for one project is adopted for that project. Nothing was changed." };
      const entry = isProjectId(project) ? await keptOne(settled, project, id) : null;
      if (entry === undefined) return { refusal: KEPT_UNREAD, status: 503 };
      if (entry === null) return { refusal: KEPT_GONE };
      kept = { project, id: entry.id, ...(entry.run !== undefined && { run: entry.run }), ...(entry.source === "goal" && { goal: true }) };
      params = rest;
    }
    const about = params.folder !== undefined && params.repo === undefined ? { folder: params.folder } : { repo: params.repo };
    if (!(about.repo === undefined ? isKnowledgeFolder(about.folder) : isKnowledgeRepo(about.repo))) return { refusal: "Say what the answer is about: a forge-qualified repository such as github:acme/web, or a folder." };
    const projects = Array.isArray(params.projects) ? params.projects : [];
    if (params.runId !== undefined && !ANSWER_RUN_RE.test(params.runId)) return { refusal: "The run this answer came from is no run's id." };
    const review = reviewDaysOf(params.reviewAfterDays);
    if (review.refusal) return review;
    const cited = params.sources === undefined && params.runId !== undefined ? await citedBy(drafts, params.runId, about) : { refs: [], was: () => null };
    // What the draft cited is a help and no person's choice, so a file of it that cannot be recorded never stands in the answer's way.
    const leave = params.sources === undefined;
    let named = sourceRefs(params.sources ?? cited.refs.slice(0, KNOWLEDGE_LIMITS.sources), { about, projects, owned: projectsNow() });
    const none = named.refusal && leave ? [`The answer rests on none of the files its draft cites. ${named.refusal}`] : [];
    if (none.length > 0) named = { sources: [] };
    if (named.refusal) return named;
    const seen = await lookNow(looks, named.sources);
    const got = sourcesNow(named.sources, { ...seen, now: now(), was: cited.was, leave });
    if (got.refusal) return got;
    const more = cited.refs.length - KNOWLEDGE_LIMITS.sources;
    const from = kept === null ? params.runId : kept.run;
    const asker = kept === null ? (from === undefined ? [] : [`Asked by ${noteFrom(from)}.`]) : [kept.run !== undefined ? `Asked by ${noteFrom(kept.run)}.` : kept.goal ? "Decided on the roadmap: no run asked it." : "Which run asked is not known, so the answer will not say."];
    const planned = planAnswerAdopt({ params: { title: params.title, text: params.text, projects, ...about }, sources: got.sources, lines: [...asker, ...none, ...got.lines, ...(more > 0 && none.length === 0 ? [`The draft cites ${more} more ${more === 1 ? "file" : "files"}; an answer rests on at most ${KNOWLEDGE_LIMITS.sources}.`] : [])], adopted: adoptedNow(by, from), days: review.days, paths, fs, now });
    return planned.plan && kept !== null ? { plan: { ...planned.plan, kept } } : planned;
  }

  async function planAdopt({ looks, notes }, params, by) {
    const note = await valkeyRead(notes.one(params.project, params.id));
    if (note === null) return { refusal: "This note is gone: it was adopted, dismissed or is over 30 days old. Reload the page." };
    const review = reviewDaysOf(params.reviewAfterDays);
    if (review.refusal) return review;
    const about = note.repo !== undefined ? { repo: note.repo } : { folder: note.folder };
    // The note's own files go through the same rules: a repository that left the project since is one no worker looks at.
    const named = sourceRefs(params.sources ?? note.sources.map(({ sha: _sha, ...ref }) => ref), { about, projects: [note.project], owned: projectsNow() });
    if (named.refusal) return named;
    const own = named.sources;
    const seen = await lookNow(looks, own);
    const recorded = new Map(note.sources.map((s) => [sourceKey(s), { sha: s.sha, at: note.at }]));
    const got = sourcesNow(own, { ...seen, now: now(), was: (ref) => recorded.get(sourceKey(ref)) ?? null });
    if (got.refusal) return got;
    const planned = planAnswerAdopt({ kind: "knowledge-adopt", params: { title: params.title ?? note.title, text: params.text ?? note.text, projects: [note.project], ...about }, sources: got.sources, lines: [`Proposed by ${noteFrom(note.runId)}.`, ...got.lines], adopted: adoptedNow(by, note.runId), days: review.days, paths, fs, now });
    return planned.plan ? { plan: { ...planned.plan, note: { project: note.project, id: note.id } } } : planned;
  }

  async function planReconfirm({ looks }, params, by) {
    const read = standing();
    if (read.unread) return { refusal: "The reviewed triggers file could not be read and validated. Nothing was changed." };
    const answer = read.answers.find((a) => a.id === params.id);
    if (!answer) return { refusal: "This answer is not in the triggers file any more. Reload the page." };
    const review = params.reviewAfterDays === undefined ? { days: answer.reviewAfterDays ?? null } : reviewDaysOf(params.reviewAfterDays);
    if (review.refusal) return review;
    const named = sourceRefs(params.sources ?? (answer.sources ?? []).map(({ sha: _sha, ...ref }) => ref), { about: answer.repo !== undefined ? { repo: answer.repo } : { folder: answer.folder }, projects: answer.projects, owned: projectsNow() });
    if (named.refusal) return named;
    const own = named.sources;
    const seen = await lookNow(looks, own);
    // No `was`: agreeing again needs the file as it is now, and an id that is not known stays unknown.
    const got = sourcesNow(own, { ...seen, now: now() });
    if (got.refusal) return got;
    return planAnswerReconfirm({ id: params.id, seen: params.seen, change: { title: params.title, text: params.text }, sources: got.sources, lines: got.lines, adopted: adoptedNow(by), days: review.days, paths, fs });
  }

  return {
    /**
     * `{ state, projects, looks, notes, counts, answers?, proposals?, room? }`. `state` is `ok` or `configuration-unavailable`, `projects`, `looks` and `notes` each `ok` or
     * `unread`: with `projects` unread, `counts` has only the projects an answer names. An operator's has `answers` (the stale ones first, then the newest agreed to) and `proposals`; every other role's has `counts` alone.
     * `project` is one project's id, or null for all; `used` asks how many kept drafts cite each answer, a read of its own.
     */
    async read({ role, project = null, used = false, within: left = null } = {}) {
      const operator = role === "operator";
      const file = standing();
      const known = projectsNow();
      const ms = typeof left === "function" ? left(readTimeoutMs) : readTimeoutMs;
      const timed = (reading) => within(Promise.resolve(reading).then((value) => ({ value }), () => ({ value: null })), ms, () => ({ value: null })).then((got) => got.value);
      return using(async (stores) => {
        const mine = (list) => (project === null ? list : list.filter((a) => a.projects.includes(project)));
        const answers = file.unread ? null : mine(file.answers);
        const ids = project !== null ? [project] : [...new Set([...(known ?? []).map((p) => p.id), ...(answers ?? []).flatMap((a) => a.projects)])];
        const [looks, notes, rows] = await Promise.all([
          (answers ?? []).some((a) => a.sources !== undefined) ? timed(stores.looks.read()) : new Map(),
          timed(Promise.all(ids.filter(plainId).map(async (id) => [id, await stores.notes.open(id)])).then((all) => new Map(all))),
          operator && used ? timed(stores.drafts.publicSnapshot()) : null,
        ]);
        const usedBy = (answer) => (rows?.state === "ok" ? rows.rows.filter((r) => r.sources?.some((s) => s.kind === "standing" && s.id === answerStandingSource(answer).id)).length : null);
        const shown = answers?.map((answer) => answerRow(answer, { looks: answer.sources === undefined ? new Map() : looks, projects: known, now: now(), used: operator ? usedBy(answer) : null })) ?? null;
        const out = { state: file.unread ? "configuration-unavailable" : "ok", projects: known === null ? "unread" : "ok", looks: looks === null ? "unread" : "ok", notes: notes === null ? "unread" : "ok", counts: countsOf(ids, shown, notes) };
        if (!operator) return out;
        const waits = (row) => (row.stale === true ? 0 : row.stale === null ? 1 : 2);
        return {
          ...out,
          ...(shown !== null && { answers: shown.sort((a, b) => waits(a) - waits(b) || (b.adopted?.at ?? 0) - (a.adopted?.at ?? 0)) }),
          ...(notes !== null && { proposals: [...notes.values()].flatMap((got) => got.notes).sort((a, b) => b.at - a.at).map((note) => ({ id: note.id, project: note.project, title: note.title, text: note.text, ...(note.repo !== undefined ? { repo: note.repo } : { folder: note.folder }), sources: note.sources.map((s) => ({ ...s })), runId: note.runId, at: note.at, endsAt: note.at + NOTE_KEEP_MS })), room: NOTES_LIMITS.open }),
        };
      });
    },
    /** A person's preview. `by` is the session's own name, which the page cannot send. */
    async preview(name, params, { by } = {}) {
      if (typeof by !== "string" || by === "") return { refusal: "Only a signed-in person changes what a project knows." };
      return using((stores) => {
        if (name === "standing-answer-add") return planAdd(stores, params, by);
        if (name === "knowledge-adopt") return planAdopt(stores, params, by);
        if (name === "knowledge-reconfirm") return planReconfirm(stores, params, by);
        if (name === "knowledge-dismiss") return valkeyRead(stores.notes.one(params.project, params.id)).then((note) => (note === null ? { refusal: "This note is gone: it was adopted, dismissed or is over 30 days old. Reload the page." } : planNoteDismiss(note)));
        return { refusal: "This is not something a person does with a project's knowledge." };
      });
    },
    /** The Confirm of a plan this service made: the ticket holds the plan, and the file is held to the bytes the preview read. */
    async apply(name, entry) {
      const plan = entry.payload.plan;
      if (name === "knowledge-dismiss") return settle(plan.note, { unconfirmed: { invalid: NOTE_SETTLE_UNCONFIRMED, partial: true } });
      if (name === "knowledge-adopt") {
        // The list decides once more: a note another console dismissed since is not adopted behind that person's back.
        const open = await using(async ({ notes }) => within(notes.one(plan.note.project, plan.note.id).then((note) => ({ note }), () => null), readTimeoutMs, () => null));
        if (open === null) return { unreachable: true };
        if (open.note === null) return { invalid: "This note was adopted or dismissed since the preview. Reload the page. Nothing was changed." };
      }
      if (plan.kept !== undefined) {
        // The run that asked is the stored entry's at the Confirm too: one that was let go or took another run's place since is not written.
        const stored = await using(async ({ settled }) => within(keptOne(settled, plan.kept.project, plan.kept.id).then((entry) => ({ entry }), () => null), readTimeoutMs, () => null));
        if (stored === null || stored.entry === undefined) return { unreachable: true };
        if (stored.entry === null || stored.entry.run !== plan.kept.run) return { invalid: KEPT_GONE };
      }
      const written = applyStandingAnswers({ plan, expect: entry.expect, paths, fs });
      if (name !== "knowledge-adopt" || written?.ok !== true) return written;
      const settled = await settle(plan.note, { unconfirmed: null });
      return settled?.ok === true ? written : { ...written, says: ADOPTED_NOTE_STAYS };
    },
  };

  /** Take a note off its list. One that was gone already is done. */
  async function settle(note, { unconfirmed }) {
    return using(async ({ notes }, tracked) => {
      try {
        await notes.settle(note.project, note.id);
        return { ok: true };
      } catch (err) {
        if (refusedByValkey(err)) throw err;
        return tracked.wrote ? unconfirmed : { unreachable: true };
      }
    }, { tracking: true });
  }
}
