/**
 * What works in a project, week by week, as the console reads it (issue #1668, `REQ-PROJECT-PROGRESS`, `INT-PROJECT-PROGRESS`): the parts and
 * their states, the weeks a worker kept, and the three things a person changes that are not in projects.json: a mark, its Undo and a photo.
 *
 * NOTHING IS COUNTED HERE. A week that is over is the record a worker kept of it (`week-record.mjs`), and the week that runs is the same
 * reader's count of now. Home, Projects and the Overview read the parts alone (`now`), by the fold the record is made with, so the four
 * pages can not say another number.
 *
 * NOT KNOWN IS SAID, in three ways: `before`, a week before the parts were named; `unknown`, one nobody kept or an older worker closed; and
 * `unread`, one that is there and could not be read, or a newer release wrote. None of them is ever a week in which nothing worked.
 *
 * WHO READS WHAT. An operator reads all of it. Anyone else gets how many parts are in each state for each week, and how many work: no name, no
 * sentence, no picture, no decision (`progressShown`, `partsNowShown`), taken out here and so before any page is drawn.
 */
import { PART_ID_RE, partsOf } from "@edgehero/pi-dispatch/project-parts";
import { mendedIn, movedWords, partNow, partsInWeek, partsWork, stateCounts, weekSentence, weekWent } from "@edgehero/pi-dispatch/progress-record";
import { PART_STATES } from "@edgehero/pi-dispatch/part-state";
import { makeProgressStore, pictureEnding } from "@edgehero/pi-dispatch/progress-store";
import { isProjectId } from "@edgehero/pi-dispatch/projects";
import { TODO_PHOTO_REFUSALS, readTodoPhoto } from "@edgehero/pi-dispatch/todo-photo";
import { weekAfter, weekAt, weekOf } from "@edgehero/pi-dispatch/week-record";
import { WEEK_KEPT, isNothingCounted } from "@edgehero/pi-dispatch/week-store";
import { artifactFileHref } from "./artifact-links.mjs";

/** How many weeks stand on the page, and how many behind A year. */
export const PROGRESS_WEEKS = 10;
export const PROGRESS_YEAR = 52;
/** The most bytes of a photo as it is kept: a week's picture. */
export const WEEK_PHOTO_MAX_BYTES = 1024 * 1024;
export const WEEK_PHOTO_LARGE = "The photo is larger than 1 MB. Make it smaller and add it again.";

/** `weeks` is the console's week service (`week-view.mjs`): its zone, its store and its reader of now. */
export function makeProgressService({ redis, weeks, now = Date.now, store = makeProgressStore({ redis, now }) }) {
  const thisWeek = () => weekOf(weekAt(now(), weeks.zone()).week, weeks.zone());
  const idsOf = (project) => partsOf(project).map((p) => p.id);
  return {
    /** The parts of several projects as they are now: `{ zone, parts }`, a map of id to `partsInWeek`. A project without parts is not in it. Throws where Valkey does not answer. */
    async now(projects) {
      const week = thisWeek();
      const own = projects.filter((p) => partsOf(p).length > 0);
      const got = await Promise.all(own.map((p) => store.parts(p.id, idsOf(p))));
      return { zone: weeks.zone(), parts: new Map(own.map((p, i) => [p.id, partsInWeek(p, got[i], week, now())])) };
    },
    /**
     * One project's weeks, oldest first: `{ project, zone, now, weeks: [{ week, fromMs, toMs, record, why? }], named, waits }`. `count` how many; `full` false
     * takes the running week's parts alone, for a page that draws no counts. `named` when the first of its parts was named, or null.
     */
    async read(project, { count = PROGRESS_WEEKS, full = true } = {}) {
      const zone = weeks.zone();
      const running = weekAt(now(), zone).week;
      const list = Array.from({ length: Math.min(count, WEEK_KEPT) }, (_, i) => weekOf(weekAfter(running, i - Math.min(count, WEEK_KEPT) + 1), zone));
      const [kept, parts, waits, picture] = await Promise.all([
        weeks.store.read(project.id, list.map((w) => w.week)), store.parts(project.id, idsOf(project)), store.photoWaits(project.id), store.pictures(project.id, list.map((w) => w.week)),
      ]);
      const named = [...parts.values()].filter((p) => p !== null && !p.unread).map((p) => p.named).sort((a, b) => a - b)[0] ?? null;
      const records = [...kept];
      const at = list.length - 1;
      if (full) {
        // The week that runs, and the one before it until a worker closes it.
        const open = [at - 1, at].filter((i) => i === at || (i >= 0 && records[i] === null));
        const made = await (await weeks.readerNow()).read({ project, weeks: open.map((i) => list[i]) });
        for (const [k, i] of open.entries()) records[i] = made[k];
      } else {
        const rows = partsInWeek(project, parts, list[at], now());
        records[at] = rows.length === 0 ? null : { progress: { parts: rows, picture: picture[at] } };
        // The week a worker has not closed yet, by the same facts.
        if (at > 0 && records[at - 1] === null) {
          const last = partsInWeek(project, parts, list[at - 1], list[at - 1].toMs - 1);
          if (last.length > 0) records[at - 1] = { progress: { parts: last, picture: picture[at - 1] } };
        }
      }
      return {
        project: project.id, zone, now: running, named, waits,
        weeks: list.map((w, i) => {
          const r = records[i];
          const of = { week: w.week, fromMs: w.fromMs, toMs: w.toMs };
          if (r?.newer === true) return { ...of, record: null, why: "unread" };
          if (r?.progress !== undefined) return { ...of, record: r };
          return { ...of, record: null, why: named === null || named >= w.toMs ? "before" : "unknown" };
        }),
      };
    },
    /** One part's word of a person, for a preview: `{ marked }`, or `{ unread: true }`. */
    async part(project, id) {
      const kept = (await store.parts(project, [id])).get(id) ?? null;
      if (kept?.unread) return { unread: true };
      const last = kept?.facts.findLast((f) => ["marked", "unmarked", "failed", "taken"].includes(f.k)) ?? null;
      return { marked: last?.k === "marked" };
    },
    async mark(project, id, on, by) {
      if (!isProjectId(project) || !PART_ID_RE.test(id)) throw new Error("not a part of a project");
      return store.note(project, id, { k: on ? "marked" : "unmarked", at: now(), ...(typeof by === "string" && by !== "" && { by: by.slice(0, 64) }) });
    },
    /** Leave a photo for a worker that keeps files (`progress-picture.mjs`), cleaned of what it says of its maker: `{ size }`, or `{ refused }` with its sentence. */
    async photo(project, bytes, by) {
      const read = readTodoPhoto(bytes);
      if (read.refused) return { refused: TODO_PHOTO_REFUSALS[read.refused] ?? "The photo could not be read." };
      const { type, bytes: clean } = read.photo;
      if (clean.length > WEEK_PHOTO_MAX_BYTES) return { refused: WEEK_PHOTO_LARGE, large: true };
      await store.leavePhoto(project, { data: Buffer.from(clean).toString("base64"), type, at: now(), by: by.slice(0, 64) });
      return { size: clean.length, type };
    },
  };
}

/** Where a week's picture is opened: from the host that keeps it. */
export const weekPictureHref = (project, week, picture) => artifactFileHref({ week: `${project}.${week}` }, picture.name, picture.host);
const pictureOf = (project, week, p) => (p === null || p === undefined ? null : { href: weekPictureHref(project, week, p), host: p.host, at: p.at, ending: pictureEnding(p.type), ...(p.by !== undefined && { by: p.by }), ...(p.what !== undefined && { what: p.what }), size: p.size, name: p.name });

/** How many parts are in each state now: what Projects and Home count too. */
const standsOf = (parts) => stateCounts(parts.map((p) => ({ state: partNow(p) })));
/** One week as an operator reads it: its parts by id, its sentence and what it took, where the record has them. */
function weekWords(project, { week, fromMs, toMs, record, why }, running) {
  const at = { week, fromMs, toMs };
  if (record === null) return { ...at, state: why };
  const { parts, picture = null, decided = [], asked = null, repair } = record.progress;
  const counted = record.finished !== undefined && !isNothingCounted(record);
  return {
    ...at, state: "ready", parts, counts: stateCounts(parts), mended: mendedIn(parts), work: partsWork(parts), moved: movedWords(parts), picture: pictureOf(project, week, picture), decided,
    ...(counted && { went: weekWent(record), unsure: repair.unsure === true, asked, short: record.short, says: weekSentence(record, { now: week === running }) }),
  };
}

/**
 * The weeks as `operator` or anyone else may read them, plain data: `{ state, project, now, zone, named, stands, weeks }`, `state` `ready`, `unread`, or `none`
 * for a project without parts. `stands` how many parts are in each state now, where the running week's own `counts` say what broke in it.
 */
export function progressShown(got, { operator = false, project = null } = {}) {
  if (project !== null && partsOf(project).length === 0) return { state: "none", project: project.id };
  if (got === null || got === undefined) return { state: "unread", project: project?.id ?? null };
  const shown = { state: "ready", project: got.project, now: got.now, zone: got.zone, named: got.named, waits: got.waits, stands: standsOf(got.weeks.at(-1)?.record?.progress?.parts ?? []), weeks: got.weeks.map((w) => weekWords(got.project, w, got.now)) };
  return operator ? shown : progressCounts(shown);
}

const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
const text = (v) => (typeof v === "string" ? v.slice(0, 64) : null);
const countsOf = (v) => Object.fromEntries([...PART_STATES, "unread"].filter((state) => whole(v?.[state]) > 0).map((state) => [state, whole(v[state])]));
const workOf = (v) => ({ works: whole(v?.works), of: whole(v?.of), unread: whole(v?.unread) });
const WEEK_STATES = Object.freeze(["ready", "before", "unknown", "unread"]);
/** What a viewer, an agent and a page several tabs share read of the weeks: how many parts are in each state. Rebuilt by name, so nothing new gets out by itself. */
export function progressCounts(value) {
  if (!plain(value) || value.state !== "ready" || !Array.isArray(value.weeks)) return { state: value?.state === "none" ? "none" : "unread", project: text(value?.project) };
  return {
    state: "ready", project: text(value.project), now: text(value.now), zone: text(value.zone), named: Number.isSafeInteger(value.named) ? value.named : null, stands: countsOf(value.stands),
    weeks: value.weeks.filter(plain).slice(0, PROGRESS_YEAR + 1).map((w) => ({ week: text(w.week), fromMs: whole(w.fromMs), toMs: whole(w.toMs), state: WEEK_STATES.includes(w.state) ? w.state : "unread", ...(w.state === "ready" && { counts: countsOf(w.counts), mended: whole(w.mended), work: workOf(w.work) }) })),
  };
}

/** What changed last of `parts`: one that broke before any other, else the newest step; null where none has moved. */
function latestOf(parts) {
  const moved = parts.map((p) => ({ name: p.name, state: partNow(p), since: p.ended === undefined ? p.since : p.fixed?.at ?? p.since })).filter((p) => p.state !== null && p.state !== "none" && Number.isSafeInteger(p.since)).sort((a, b) => b.since - a.since);
  return moved.find((p) => p.state === "broke") ?? moved[0] ?? null;
}
/** The parts of several projects now, as `operator` or anyone else may read them: `{ state: "read", zone, projects: { [id]: { work, counts, latest?, parts? } } }`, or `{ state: "unread" }`. */
export function partsNowShown(got, { operator = false } = {}) {
  if (!(got?.parts instanceof Map)) return { state: "unread", projects: {} };
  const shown = {
    state: "read", zone: got.zone,
    projects: Object.fromEntries([...got.parts].map(([id, parts]) => {
      const now = parts.map((p) => ({ id: p.id, name: p.name, state: partNow(p) }));
      return [id, { work: partsWork(parts), counts: standsOf(parts), latest: latestOf(parts), parts: now }];
    })),
  };
  return operator ? shown : partsNowCounts(shown);
}
/** The same without a name, for everyone but an operator. */
export function partsNowCounts(value) {
  if (!plain(value) || value.state !== "read" || !plain(value.projects)) return { state: "unread", projects: {} };
  return { state: "read", zone: text(value.zone), projects: Object.fromEntries(Object.entries(value.projects).filter(([id]) => isProjectId(id)).map(([id, p]) => [id, { work: workOf(p?.work), counts: countsOf(p?.counts) }])) };
}
