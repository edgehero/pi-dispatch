/**
 * The console's live hub (issue #641, DES-OPERATOR-CONSOLE "Stream lifecycle"): server-rendered panels over
 * Server-Sent Events, and the JSON projection `/api/state` answers with.
 *
 * ONE POLL LOOP, ONLY WHILE SOMEONE WATCHES. The timer starts with the first stream and stops with the last, so a
 * console nobody has open costs Valkey nothing. Each tick:
 *
 *   1. the tokens file is read ONCE, and every stream's session is re-judged with `peekSession` (every check `get`
 *      makes, without moving `lastSeen`: an open tab must not keep an idle session alive, only a request does). A dead
 *      session gets `event: end` and its stream is closed, so logout elsewhere, revoke, rotate, end-all and expiry all
 *      end a stream within one tick. The end's data says why (`{"ended": <reason>}`, issue #737): the reason comes
 *      from the injected `endedReason` (the store's pure `verdict`, never `get`, which would delete the session under
 *      the request that should end it the ordinary way), held to `STREAM_ENDS` by `streamEndOf`, so a stream never
 *      ends with `restart` (this process opened it) nor with a word the page does not know; anything else is `null`,
 *      which the page reads as "signed out, reason unknown". `close()` ends every stream with `shutdown`, the console
 *      stopping, which the page and the terminal chat treat as a connection to wait for, not a sign-out.
 *
 *      A TOKENS FILE THAT CANNOT BE READ JUDGES NOBODY. Ending every stream then would sign every tab out over a
 *      chmod mistake, and drawing panels would send data to sessions nobody judged. So for that tick nothing is ended
 *      and nothing is written but the keep-alive: each page stream is told `stale` once, the line is logged once, and
 *      the first tick that reads the file again judges every session and draws as usual (a session that died in
 *      between ends then, with its reason);
 *   2. a stream whose socket buffer holds more than `maxBufferBytes` (a reader that stopped reading) is cut, so one
 *      stalled browser cannot grow this process's memory; it reconnects to a fresh snapshot;
 *   3. `loadPageData` runs ONCE per distinct page + data key, however many streams show it, and for a page with a
 *      `pageMinMs` (the setup, Sandboxes, runs, run, Tasks, Needs you, fault and resident pages) at most once per that many ms. The
 *      data key is the part of the query the page's data depends on (`dataQueryOf`, issue #737): the overview's
 *      grouping, zoom and project only regroup one snapshot, so every overview query shares one load; any other
 *      page's is its whole query. The loads of a tick are started together (issue #988), and each key then waits for
 *      its own in the order the keys have, so a tick's loads take the longest of them and not their sum, and what is
 *      sent keeps its order. A load the page's deadline cut (`data.deadlineSpent`) is drawn by its tick and never kept
 *      for `pageMinMs`, and one with a part of its page unread is kept only once its page has been so for that long
 *      (`partSince`);
 *   4. `pagePanels` renders each view (page + whole query + the viewer's role and name: the role rule makes a viewer's
 *      panels differ from an operator's), and only the panels whose digest changed are written, each as
 *      `id: <seq>`, `event: panel`, `data: {"id","html"}`. Run-page panels have no event id: only transcript entries
 *      advance that page's reconnect cursor, and a reconnect always receives its panels whole.
 *
 * A NEW STREAM gets every panel of its view after its state (below), unless its `Last-Event-ID` is the view's current
 * seq (it already holds exactly this). The seq carries a per-process epoch, so an id from before a restart never
 * matches by accident.
 *
 * A FAILURE IS ONE KEY'S. A `loadPageData` or `pagePanels` that throws skips that key this tick (its streams keep what
 * they last got) and logs the page name and an error code, never a message or data; the other keys and the loop go on.
 * The line is written when a key starts failing, not every second it stays failed (a down Valkey would otherwise write
 * one a second per open page), and once more when it recovers, which only a GOOD load (and render) is. A load whose
 * primary read failed (`data.readFailed`, which `loadPageData` sets where it swallowed the throw) is a failure too.
 *
 * A FAILED LOAD NEVER TOUCHES A VIEW. A view holds good renders only, so its digests are always those of what its
 * holders were last sent, and its next good render sends each of them every panel that changed since. A stream whose
 * browser HOLDS PANELS (`sub.holds`) is never sent a panel from a failed load: it is told `stale` once and keeps what it
 * shows. A stream holds panels once this hub sent it a good render, once it came with a `Last-Event-ID` (a browser
 * reconnecting holds the panels it was drawn with, whatever this hub still has; the view it was drawn from goes when its
 * last stream leaves), and once it was told `stale` (its page then says what it shows is as last seen). A stream that
 * holds none (a first stream, with no Last-Event-ID and nothing good or stale said to it yet) is drawn the degraded
 * panels the read-failed load makes, for it alone (`drawDegraded`, never into the view another stream of the same
 * person may hold a good render in): the page the server just drew already says "could not be read", and there is
 * nothing older to keep. It still needs its view whole once a good render comes. A load or a render that throws draws
 * nothing for anyone and tells each of its streams `stale`, so each then holds.
 *
 * EVERY PAGE STREAM IS TOLD ITS STATE, FIRST (issue #737). Kept panels would otherwise look current, and a page cannot
 * tell from its own stream opening whether what it holds is current. So before any panel a tick sends it, a page stream
 * is told: `event: fresh` once its page's load and render succeeded, `event: stale` with `{"since", "what"}` once they
 * failed and its browser holds panels, or (a throw, or the tokens file) once they failed at all. `since` is the hub
 * clock of its view's last good render, or null when the hub has none (a view goes with its last stream, so a lone tab
 * that reconnects is told null: the page keeps the time it was told before); `what` is `tokens` (the console's tokens
 * file, which judges nobody) or `data` (the page's load or render), so the page never blames the deployment's data
 * for a tokens file. Each is said once, and again only when it changes (`sub.said`), so a page stream's first message is
 * its state, and the page takes its dimming back on `fresh`, or on `unread`. `event: unread` (issue #962) is said before
 * panels that say themselves what could not be read: a degraded draw's, and a good render's over a snapshot with a part
 * missing (`dataUnread`: the registry, the active jobs or the parked runs unread). The page dims nothing then, but its
 * live pill must not say Live over them, and `fresh` is said only once nothing is missing. A reconnect is a new stream: one that comes back while its page still fails is told
 * `stale` before anything else, and one that comes back after it recovered is told `fresh`. At subscribe only the page's
 * data and render are judged: the stream's own request has just read the tokens file, so a tokens failure the last tick
 * saw is the next tick's to say again, if it still holds. Transcript streams never get either: their entries are a log,
 * not a picture that can go out of date.
 *
 * RUN PAGES ALSO CARRY THEIR TRANSCRIPT (issue #747). After a successful load reports its stream exists, an
 * operator's page joins the transcript fan-out below using its own Last-Event-ID. Its completion is `tdone`, which
 * leaves the page connection open. A viewer never joins. No transcript text enters a panel or cached view.
 *
 * A SECOND SUBSCRIPTION TYPE, THE LIVE TRANSCRIPT (issue #643, `subscribeTranscript`): one run's transcript stream for
 * an operator. It shares everything above that is not a page: the slots (the server takes them for both kinds alike),
 * the session re-check with `peek` and its `event: end`, the 2 MiB cut, the ping and the one timer. Its own step 5:
 *
 *   5. `transcriptSince` runs ONCE per distinct job per tick (the jobs read together, each job's pages one after
 *      another), from the OLDEST cursor among that job's streams, and the
 *      page is fanned out to each stream from its own cursor (`id: <stream id>`, `event: entry`, `data: {"html"}`, the
 *      html server-rendered by `transcript.mjs`, or, for a `format=json` stream (issue #647), the structured entry
 *      `transcriptEntryJson` rebuilds). Streams at the tip, however many, cost one read; a stream that came
 *      in behind (a reconnect with an old `Last-Event-ID`, or none) is caught up a few pages per tick
 *      (`transcriptPagesPerTick`), the others waiting at most those ticks. A stream whose cursor reaches the `end`
 *      entry gets `event: done` with `{"outcome"}` and is closed (the terminal client stops reconnecting). A read that is unreachable skips that job this tick, logged once, as a failing page is.
 *
 * Transcript text never enters a view, a panel or `/api/state`: it goes from the read to the one stream that asked.
 *
 * Every seam is injected (`now`, `timers`, `random`), so the tests drive ticks by hand and never wait 15 seconds.
 */
import { createHash, randomBytes } from "node:crypto";
import { isAbsolute } from "node:path";
import { beatAgeOf } from "../doctor-view.mjs";
import { scrubControls } from "../panel.mjs";
import { LIVE_TOOL_RE } from "@edgehero/pi-dispatch/live-transcript";
import { TODO_HOLD_KINDS } from "@edgehero/pi-dispatch/question-todo";
import { requestRecordOf } from "@edgehero/pi-dispatch/run-history";
import { STEER_ID_RE, STEER_MODES, STEER_SOURCES, STEER_STATES } from "@edgehero/pi-dispatch/steer-inbox";
import { compareTranscriptIds, replyCodeOf, TRANSCRIPT_ID_RE, TRANSCRIPT_PAGE_MAX } from "../read-model.mjs";
import { outcomeWord, queueErrorsOf, recordReason } from "../words.mjs";
import { RUN_ID_RE } from "./panels.mjs";
import { dataUnread } from "./panels/common.mjs";
import { STREAM_SHUTDOWN, streamEndOf } from "./session-ends.mjs";
import { transcriptEntryHtml, transcriptEntryJson } from "./transcript.mjs";
import { agentReadProjection, agentReasonToken } from "../agent-read.mjs";
import { councilStateOf } from "../council-view.mjs";
import { RECORDED_WORDS } from "../egress-view.mjs";
import { agentResidents, residentNameRefusal, residentsForRole } from "../residents-view.mjs";
import { WORK_LANES } from "@edgehero/pi-dispatch/work-lanes";

/**
 * `pageMinMs`: pages whose data is read at most once per that many ms, however often the loop ticks. The runs page
 * examines up to 2000 records per distinct filter, so 32 streams with 32 filters at the 1 s tick would keep a core busy;
 * at 5 s its views still move, at a fifth of the cost. The run detail (live since issue #644, for its progress panel)
 * reads its record, its children (up to three runs pages), two Valkey keys and (issue #646) the job's inbox per load, so
 * it is held to 2 s; the worker writes progress at most once a second, so a 2 s view misses nothing an operator could
 * read. The Tasks board (issue #1357) reads a whole snapshot, whose lanes the reader keeps 15 seconds, and one read per
 * running card it draws: 2 s keeps a run's step as current there as on its own page. Needs you (issues #737, #1357) reads
 * a whole snapshot and up to twenty planner checks per load, and what it draws moves slower than either: its rows are the
 * parked fold and its pending-answer scans, which the reader refreshes at most once per 15 s, so it is held to 5 s. A resident's page (issue #1167) reads, beside the snapshot, its living page
 * and its questions' records from Valkey, its files on its host (the triggers file, its feed copy, its audit rows) and
 * up to twelve run checks per load, so it is held to 2 s, as a run's page is: its worker reads page.json once a minute
 * and ticks every 5 s, so a 2 s view misses nothing a person could act on. A project's skills
 * (issue #1355) are a snapshot, two Valkey reads and a folder's git reads, which their reader keeps half a minute; a
 * worker looks for an ask every 2 s, so 3 s. A project's council (issue #1240) is a snapshot, its record and, for an
 * operator, its private half; its worker counts the votes that are in every 2 s, so 2 s. The Projects list and a project's
 * Overview (issue #1363) read a snapshot, every roadmap or one, and the kept counts of what was paid, delivered and measured, none of
 * which moves faster than a worker's turn of 30 s, so 5 s; one that draws a custom view is read at every check (`eachCheck`). The Retire page (issue #1361) counts what
 * is bound to a machine, over its queues, and its reader keeps that 5 s; Add a machine waits for a row a worker writes every 15 s, and
 * Upgrade for a driver that looks every 5 s, so 2 s. Between loads the last data is
 * rendered again (cheap), so a new view of the
 * same page and query is drawn at once from it.
 */
export const LIVE_DEFAULTS = Object.freeze({ intervalMs: 1000, pingMs: 15_000, maxBufferBytes: 2 * 1024 * 1024, pageMinMs: Object.freeze({ "host-retire": 5000, "host-add": 2000, upgrade: 2000, setup: 2000, "setup-talk": 2000, sandboxes: 5000, runs: 5000, run: 2000, tasks: 2000, task: 2000, "task-new": 2000, parked: 5000, fault: 5000, resident: 2000, "resident-messages": 2000, "resident-history": 2000, "project-skills": 3000, council: 2000, projects: 5000, "project-home": 5000, "project-main": 5000, "project-views": 5000 }), transcriptPagesPerTick: 4 });

const digestOf = (text) => createHash("sha256").update(text).digest("hex");

/**
 * A panel's digest, its times left out: what a `<time datetime>` SAYS is its instant read on a clock ("2m ago",
 * `when.mjs`), and the page's own script says it again each half minute. With the words in, every panel that holds an age
 * was drawn again each minute, under the reader's focus and over a fold they had just opened, to say what the page
 * already said. The instant itself is in the element's `datetime`, which stays, so a time that moved is a change.
 */
const panelDigest = (html) => digestOf(html.replace(/(<time\b[^>]*\bdatetime="[^"]*"[^>]*>)[^<]*(?=<\/time>)/g, "$1"));

/** A canonical text for a parsed page query (keys sorted), so equal queries share one data key. */
export function queryKey(query) {
  if (query === null || query === undefined || typeof query !== "object") return "";
  const sorted = {};
  for (const k of Object.keys(query).sort()) sorted[k] = query[k];
  return JSON.stringify(sorted);
}

/** An error's code or name for a log line: a short word, never its message. */
function codeOf(e) {
  const c = e?.code ?? e?.name ?? "error";
  return typeof c === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(c) ? c : "error";
}

/** The line a tokens file that cannot be read logs once, and the one its return logs. */
export const TOKENS_HELD_LINE = "console: the tokens file cannot be read; live streams are held, sent nothing, until it can";
export const TOKENS_BACK_LINE = "console: the tokens file is read again; live streams are judged and drawn again";

/**
 * The hub. `loadPageData(page, query, who)` resolves the page's data (the CLI binds its deps), called with
 * `dataQueryOf(page, query)` and `who`, what the load knows of who will see it (pages.mjs `loadPageData`):
 * `{ readOnly, live: true }`, and `role: "viewer"` when no operator's stream shows it, never an operator's role, since
 * one load serves every role watching it (so Needs you reads no planner check that no form is drawn from). `live`
 * marks the load as the hub's: its by-id job lookups start no keyspace scan, however many pages and ids are open
 * (pages.mjs, the reader's `lookUp`); only a request's lookups (a page GET's, `/api/run`'s) scan for an absence. A load
 * made for viewers alone is not reused once an operator's stream shows the page. `pagePanels(page, ctx)` resolves `[{id, html}]` with
 * `ctx = {query, session: {name, role}, data, readOnly}`, `query` the view's whole query; `peekSession(id, file)` and
 * `readTokens()` are the session store's `peek` and the server's token reader. `endedReason(id, file)` says why a
 * session that failed `peekSession` ended (the CLI binds the store's `verdict`); without it every end says null.
 *
 * THE ROLE IS PART OF EVERY VIEW KEY. A viewer's panels and an operator's differ (the operator's carry BullMQ's free
 * text), so a render is never shared across roles, nor across names: no stream is ever written a panel drawn for
 * another session's role.
 *
 * Returns `{ subscribe, subscribeTranscript, endSession, close, tick, forget, size }`. `subscribe({res, sessionId, session,
 * page, query, lastEventId})` and `subscribeTranscript({res, sessionId, session, jobId, lastEventId})` return an
 * idempotent unsubscribe; the caller wires it to `res.on("close")`. The hub writes only the stream's body; the caller
 * has already sent the headers. `transcriptSince(jobId, after, {count})` is the fleet reader's (issue #643); without it
 * a transcript stream gets nothing but pings.
 */
export function makeLiveHub({
  loadPageData,
  pagePanels,
  peekSession,
  sessionHeld = null,
  readTokens,
  endedReason = null,
  readOnly = false,
  transcriptSince = null,
  transcriptPagesPerTick = LIVE_DEFAULTS.transcriptPagesPerTick,
  now = () => Date.now(),
  intervalMs = LIVE_DEFAULTS.intervalMs,
  pingMs = LIVE_DEFAULTS.pingMs,
  maxBufferBytes = LIVE_DEFAULTS.maxBufferBytes,
  pageMinMs = LIVE_DEFAULTS.pageMinMs,
  timers = { setInterval, clearInterval },
  // The canonical text of a page's query (the CLI passes pages.mjs's `pageQueryString`), so the hub and the page's
  // links agree on when two queries are the same view.
  queryKeyOf = (page, query) => queryKey(query),
  // Issue #737: the part of a page's query its DATA depends on (the CLI passes pages.mjs's `dataQueryOf`: the
  // overview's rows, zoom and project only regroup one snapshot, so its load takes `{}`), and that part's canonical
  // text. Streams whose data keys agree share one load per tick; each view is still keyed, and rendered, by its whole
  // query. The defaults are the whole query: one load per distinct page and query.
  dataQueryOf = (page, query) => query,
  dataKeyOf = (page, query) => queryKeyOf(page, dataQueryOf(page, query)),
  random = randomBytes,
  log = () => {},
}) {
  const epoch = random(4).toString("hex");
  /** Every open stream. */
  const subs = new Set();
  /**
   * viewKey -> {seq, at, panels: Map(id -> {digest, html})}, made and changed by GOOD renders alone (see the header);
   * dropped when its last stream leaves. `at` is the hub clock of the view's last render: what `stale` says the kept
   * panels date from.
   */
  const views = new Map();
  let counter = 0;
  let timer = null;
  let lastPing = now();
  let running = null;
  let again = false;
  let closed = false;
  /**
   * dataKey -> {at, data, viewersOnly}: the last load of a page with a `pageMinMs`, reused until it is that old, and
   * not for an operator's stream when it was made for viewers alone (it may lack what only an operator is drawn).
   * Never a load the page's deadline cut (issue #988): what it could not read in time is not the page's data.
   */
  const loaded = new Map();
  /** The loads whose page drew a custom view (`eachCheck`): kept apart, since a page without a pace of its own keeps no load. */
  const quickLoads = new Set();
  /**
   * dataKey -> the hub clock at which the key's page TURNED partly unread (issue #988): its load answered, with a part
   * of the page unread, after a load that was whole, a load Valkey did not answer, or none. A page that has been so
   * for less than its `pageMinMs` is read again at the next tick; after that its loads are kept as any other's are.
   */
  const partSince = new Map();
  /**
   * Issue #1175: moved on by `forget`, a write this console made that the kept loads may not show. A load begun before
   * it is drawn by its own tick but never kept, so no later tick redraws what the page held before the write.
   */
  let loadedEpoch = 0;
  /** Data and view keys that failed at their last attempt, so a lasting failure is logged once. */
  const failing = new Set();
  const failed = (key, line) => {
    if (!failing.has(key)) log(line);
    failing.add(key);
  };
  const recovered = (key, line) => {
    if (failing.delete(key)) log(line);
  };

  const viewKeyOf = (sub) => `${sub.page}\n${sub.qkey}\n${sub.session.role}\n${sub.session.name}`;
  /** The stream's data key: its page and the canonical text of the part of its query the load reads (`dataKeyOf`). */
  const dataKeyOfSub = (sub) => `${sub.page}\n${sub.dkey}${sub.session.role === "agent" ? "\nagent" : ""}`;
  const isPage = (sub) => sub.kind === "page";
  // A stream whose remembered device cannot be judged right now is held: told it is stale and sent nothing, as for an unreadable tokens file.
  const pageSubs = () => [...subs].filter((sub) => isPage(sub) && !sub.deviceHeld);
  const nextSeq = () => `${epoch}-${(counter += 1)}`;

  function startTimer() {
    if (timer === null) {
      lastPing = now();
      timer = timers.setInterval(() => void tick(), intervalMs);
      timer?.unref?.();
    }
  }

  function stopTimerIfIdle() {
    if (subs.size === 0 && timer !== null) {
      timers.clearInterval(timer);
      timer = null;
    }
  }

  function remove(sub) {
    if (!subs.delete(sub)) return;
    if (isPage(sub)) {
      const key = viewKeyOf(sub);
      if (!pageSubs().some((s) => viewKeyOf(s) === key)) views.delete(key);
    }
    stopTimerIfIdle();
  }

  /** Write to one stream; false (and the stream cut) when it threw or its buffer passed the limit. */
  function send(sub, text) {
    try {
      sub.res.write(text);
    } catch {
      cut(sub);
      return false;
    }
    if ((sub.res.writableLength ?? 0) > maxBufferBytes) {
      cut(sub);
      return false;
    }
    return true;
  }

  /** Drop a stream without a goodbye: its reader is not reading, so nothing more is queued behind the backlog. */
  function cut(sub) {
    remove(sub);
    try {
      sub.res.destroy();
    } catch {
      // already gone
    }
  }

  /**
   * Tell a stream it is over and why, then close it. The data is never empty (a browser drops a data-less event) and
   * the reason is always one of `STREAM_ENDS` or null: `streamEndOf` is the one gate, so a caller that passes
   * `restart`, a typo or anything a store returned cannot put another word on the wire.
   */
  function finish(sub, ended = null) {
    remove(sub);
    try {
      sub.res.write(`event: end\ndata: ${JSON.stringify({ ended: streamEndOf(ended) })}\n\n`);
      sub.res.end();
    } catch {
      // already gone
    }
  }

  /** Why the session `id` ended, from the injected verdict; null when there is none or it threw. */
  function reasonFor(id, file) {
    if (typeof endedReason !== "function") return null;
    try {
      return endedReason(id, file) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * The tokens file as this tick judges with it, or null when it cannot be read: a throw, a refusal (no `file`), or a
   * file with no token list, which the store would read as "nobody holds a token" and so end every session over it.
   */
  function tokensFile() {
    try {
      const file = readTokens()?.file ?? null;
      return file !== null && typeof file === "object" && Array.isArray(file.tokens) ? file : null;
    } catch {
      return null;
    }
  }

  /**
   * Whether `sub`'s page data or its view's render failed at their last attempt: the subscribe's judgment (see the
   * header). Never the tokens file: the stream's own request has just read it.
   */
  const failingNow = (sub) => failing.has(`data\n${dataKeyOfSub(sub)}`) || failing.has(`view\n${viewKeyOf(sub)}`);

  /**
   * `stale` to a page stream, saying `what` failed (issue #737: the page words the two apart, since a tokens file it
   * cannot read is not the deployment's data); a transcript stream, or one already told exactly that, gets nothing. A
   * stream told `data` and then failing on the tokens file (or the reverse) is told again, so the page's note never names
   * the wrong one. A page stream told it holds panels from then on: its page says what it shows is as last seen, so no
   * degraded draw may go over it.
   */
  function markStale(sub, since, what) {
    const kind = what === "tokens" || what === "device" ? what : "data";
    if (!isPage(sub) || !subs.has(sub)) return;
    sub.holds = true;
    if (sub.said === kind) return;
    sub.said = kind;
    send(sub, `event: stale\ndata: ${JSON.stringify({ since: typeof since === "number" ? since : null, what: kind })}\n\n`);
  }

  /** `fresh` to a page stream not told it already: its first message, or the first after a `stale`. */
  function markFresh(sub) {
    if (!isPage(sub) || sub.said === "fresh" || !subs.has(sub)) return;
    sub.said = "fresh";
    send(sub, "event: fresh\ndata: {}\n\n");
  }

  /**
   * `unread` to a page stream not told it already (issue #962): what it is sent next says itself what could not be read
   * (the degraded panels of a failed load, or a good render over a snapshot with a part missing), so its page dims
   * nothing and only stops saying Live.
   */
  function markUnread(sub) {
    if (!isPage(sub) || sub.said === "unread" || !subs.has(sub)) return;
    sub.said = "unread";
    send(sub, "event: unread\ndata: {}\n\n");
  }

  const panelEvent = (seq, id, html) => `${seq === null ? "" : `id: ${seq}\n`}event: panel\ndata: ${JSON.stringify({ id, html })}\n\n`;

  function sendFull(sub, view) {
    for (const [id, p] of view.panels) if (!send(sub, panelEvent(sub.page === "run" ? null : view.seq, id, p.html))) return;
    sub.needsFull = false;
  }

  /**
   * The degraded panels of a load whose read failed, to a stream that holds none (see the header), and to it alone:
   * nothing goes into a view, and the stream still needs its view whole (`needsFull`) once a good render comes. What it
   * was last drawn so is kept on the stream (`sub.degraded`, id -> digest), so a lasting outage sends it only the panels
   * that changed, not the whole page every tick.
   */
  function drawDegraded(sub, rendered) {
    // The state before the panels, here too (issue #962): `unread`, once, so the page's pill does not say Live over
    // panels that say they could not be read. Not `stale`: nothing older is kept, so there is nothing to dim or date.
    markUnread(sub);
    if (!subs.has(sub)) return;
    const was = sub.degraded ?? new Map();
    const drawn = new Map();
    let seq = null;
    for (const p of Array.isArray(rendered) ? rendered : []) {
      if (typeof p?.id !== "string") continue;
      const html = String(p.html ?? "");
      const digest = panelDigest(html);
      drawn.set(p.id, digest);
      if (was.get(p.id) === digest) continue;
      seq ??= nextSeq();
      if (!send(sub, panelEvent(sub.page === "run" ? null : seq, p.id, html))) return;
    }
    sub.degraded = drawn;
  }

  async function runTick() {
    const t = now();
    // 1. sessions, with ONE read of the tokens file for every stream. An unreadable file judges nobody: no stream is
    // ended and none is written a panel or an entry this tick (steps 3 to 5 are skipped), only `stale` and the ping.
    const file = tokensFile();
    if (file === null) {
      failed("tokens", TOKENS_HELD_LINE);
      // Every stream is offered `stale`; `markStale` is the one place that keeps transcript streams out of it.
      for (const sub of [...subs]) markStale(sub, views.get(viewKeyOf(sub))?.at ?? null, "tokens");
    } else {
      recovered("tokens", TOKENS_BACK_LINE);
      for (const sub of [...subs]) {
        let alive = null;
        try {
          alive = peekSession(sub.sessionId, file);
        } catch {
          alive = null;
        }
        if (alive) {
          sub.deviceHeld = false;
          continue;
        }
        let held = false;
        try {
          held = sessionHeld?.(sub.sessionId, file) === true;
        } catch {
          held = false;
        }
        if (held) {
          sub.deviceHeld = true;
          markStale(sub, views.get(viewKeyOf(sub))?.at ?? null, "device");
          continue;
        }
        finish(sub, reasonFor(sub.sessionId, file));
      }
    }
    // 2. stalled readers.
    for (const sub of [...subs]) if ((sub.res.writableLength ?? 0) > maxBufferBytes) cut(sub);
    if (file !== null) await drawTick(t);
    // A key nobody shows any more is forgotten, failing or not, so a long-running console holds only what is open. The
    // tokens file's failure is the console's, not a key's: it is kept until the file reads again, so it is said once.
    const shown = new Set(["tokens", ...[...subs].flatMap((sub) => (isPage(sub) ? [`data\n${dataKeyOfSub(sub)}`, `view\n${viewKeyOf(sub)}`] : [`transcript\n${sub.jobId}`]))]);
    for (const sub of subs) if (isPage(sub) && sub.jobId && !sub.transcriptDone) shown.add(`transcript\n${sub.jobId}`);
    for (const key of [...failing]) if (!shown.has(key)) failing.delete(key);
    for (const dk of quickLoads) if (!shown.has(`data\n${dk}`)) quickLoads.delete(dk);
    for (const dk of [...loaded.keys()]) if (!shown.has(`data\n${dk}`)) loaded.delete(dk);
    for (const dk of [...partSince.keys()]) if (!shown.has(`data\n${dk}`)) partSince.delete(dk);
    // The keep-alive, so a proxy or the browser does not take a quiet stream for a dead one.
    if (t - lastPing >= pingMs) {
      lastPing = t;
      for (const sub of [...subs]) send(sub, ": ping\n\n");
    }
  }

  /** Steps 3 to 5, on a tick whose tokens file was read: every page view drawn, every transcript fanned out. */
  async function drawTick(t) {
    // 3 and 4. one load per data key (with the part of the query the data depends on), one render per view (with the
    // view's whole query).
    const byData = new Map();
    for (const sub of pageSubs()) {
      const dk = dataKeyOfSub(sub);
      if (!byData.has(dk)) byData.set(dk, { page: sub.page, query: sub.dquery, subs: [] });
      byData.get(dk).subs.push(sub);
    }
    // Every key's load is started before any is waited for (issue #988). One after another, a tick took the sum of
    // its pages' loads, so on a Valkey that had stopped answering a tab learned it only after every page before it
    // had waited out its deadline. Started together they overlap, and each key then waits for its own load, in the
    // order the keys have always had: its panels and its log lines go out in that order, held by the keys before it
    // and never by one after it. No cap on how many start at once: one load per data key, and no more keys than
    // streams, of which the server holds `STREAMS_TOTAL_MAX` in all and one token `PI_CONSOLE_MAX_STREAMS`.
    const loading = new Map();
    const epoch = loadedEpoch;
    for (const [dk, { page, query, subs: group }] of byData) {
      const minMs = Object.hasOwn(pageMinMs, page) ? pageMinMs[page] : 0;
      const refresh = group.some((sub) => sub.refresh);
      // A new Sandboxes or setup document already holds its own HTTP read. Its first stream must read again,
      // including after an older in-flight load; otherwise cached panels can undo that fresh document.
      // Drop the cached data before trying so a failed refresh cannot revive the old value on a later tick.
      if (refresh) loaded.delete(dk);
      const held = minMs > 0 ? loaded.get(dk) : undefined;
      const viewersOnly = !group.some((sub) => sub.session.role === "operator");
      // A page that draws a custom view (issue #1329, `eachCheck`) is read at every check, and its load (`quick`) keeps the
      // tasks' lanes a second and not fifteen: a change of a task is in its numbers within 2 s.
      const quick = quickLoads.has(dk);
      const kept = Boolean(held && !quick && t - held.at < minMs && (viewersOnly || !held.viewersOnly));
      // Called inside an async function: a load that throws as it is called is a load that rejected, its key's alone.
      const load = kept ? null : (async () => loadPageData(page, query, group.every((sub) => sub.session.role === "agent") ? { role: "agent", readOnly, live: true } : { ...(viewersOnly ? { role: "viewer" } : {}), readOnly, live: true, ...(quick ? { quick: true } : {}) }))();
      // A rejection is its key's to take in its turn below. While an earlier key is drawn it must not be one that
      // nobody handles, which would end the process.
      load?.catch(() => {});
      loading.set(dk, { minMs, refresh, held, viewersOnly, load });
    }
    for (const [dk, { page, subs: group }] of byData) {
      let data;
      const { minMs, refresh, held, viewersOnly, load } = loading.get(dk);
      try {
        if (load === null) data = held.data;
        else {
          data = await load;
          if (data?.eachCheck === true) quickLoads.add(dk);
          else if (data?.readFailed !== true) quickLoads.delete(dk);
          // Which loads are kept for the page's `pageMinMs` (issue #988), by what the load says (`dataUnread`):
          //   - whole: kept, as always.
          //   - one Valkey did not answer (the page's deadline cut it, or its own read failed): never kept. It is this
          //     tick's to draw and no later one's, and each such load costs what the deadline lets it.
          //   - one that answered with a part of its page unread: read again at the next tick while the page has been
          //     so for less than its `pageMinMs`, and kept after that. A load in flight as Valkey came back, its early
          //     reads unread, was kept and held a page at Not live for five seconds: that page has just turned, so the
          //     next tick reads it again and draws it whole. A part that STAYS unread on a Valkey that answers (a
          //     mirror alone broken) is not that: reading it every tick sent 2.4 times the commands for as long as it
          //     lasted, and it is read at the page's own pace.
          if (minMs > 0) {
            // Judged for the widest role watching this load: an operator's page draws cards a viewer's does not, and a
            // read only those cards say is a part unread for a load an operator's stream shows.
            if (epoch !== loadedEpoch) partSince.delete(dk);
            else if (!dataUnread(data, page, viewersOnly ? "viewer" : "operator")) { partSince.delete(dk); loaded.set(dk, { at: t, data, viewersOnly }); }
            else if (data?.readFailed === true || data?.deadlineSpent === true) partSince.delete(dk);
            else {
              if (!partSince.has(dk)) partSince.set(dk, t);
              if (t - partSince.get(dk) >= minMs) loaded.set(dk, { at: t, data, viewersOnly });
            }
          }
        }
      } catch (e) {
        failed(`data\n${dk}`, `console: live data for page ${page} failed (${codeOf(e)}); its streams keep their last panels`);
        for (const sub of group) markStale(sub, views.get(viewKeyOf(sub))?.at ?? null, "data");
        continue;
      }
      // A read that failed inside the load is a failed load (see the header): logged once, never a recovery, never
      // into a view. Each stream that holds panels is told stale and sent nothing; the others are drawn its degraded
      // panels, each for itself.
      const readFailed = data?.readFailed === true;
      let drawn = group;
      if (readFailed) {
        failed(`data\n${dk}`, `console: live data for page ${page} could not be read; its streams keep their last panels`);
        for (const sub of group) if (sub.holds) markStale(sub, views.get(viewKeyOf(sub))?.at ?? null, "data");
        drawn = group.filter((sub) => !sub.holds);
        if (drawn.length === 0) continue;
      } else recovered(`data\n${dk}`, `console: live data for page ${page} is read again`);
      const byView = new Map();
      for (const sub of drawn) {
        const vk = viewKeyOf(sub);
        if (!byView.has(vk)) byView.set(vk, []);
        byView.get(vk).push(sub);
      }
      for (const [vk, viewers] of byView) {
        const live = viewers.filter((s) => subs.has(s));
        if (live.length === 0) continue;
        let rendered;
        try {
          rendered = await pagePanels(page, { query: live[0].query, session: { name: live[0].session.name, role: live[0].session.role }, data, readOnly });
        } catch (e) {
          failed(`view\n${vk}`, `console: live panels for page ${page} failed (${codeOf(e)}); its streams keep their last panels`);
          // A render is one view's (a role's, a name's): only its streams were not drawn, so only they are told.
          for (const sub of live) markStale(sub, views.get(vk)?.at ?? null, "data");
          continue;
        }
        if (readFailed) {
          for (const sub of live) if (subs.has(sub)) drawDegraded(sub, rendered);
          continue;
        }
        recovered(`view\n${vk}`, `console: live panels for page ${page} render again`);
        // Only a successful page load and render authorizes an attachment. The page's own subscription owns it,
        // including its cursor and lifetime: it takes no second slot and can appear after the initial page load.
        for (const sub of live) {
          if (sub.page !== "run" || sub.session.role !== "operator") continue;
          const record = data?.run?.record;
          const word = record ? outcomeWord(record.outcome, record.reason).word ?? (typeof record.outcome === "string" ? scrubControls(record.outcome).slice(0, 64) : "unknown") : null;
          const changedWord = word !== null && word !== sub.recordWord;
          sub.recordWord = word;
          // The worker closes its transcript before recording the final classification. Correct an end already sent
          // when the authoritative record arrives, without replaying entries or closing the page stream.
          if (sub.transcriptDone && changedWord) send(sub, `event: tdone\ndata: ${JSON.stringify({ outcome: word })}\n\n`);
          if (data?.transcript?.exists === true) {
            sub.jobId = sub.query.id;
            // A cached pre-end snapshot is not a new attempt. Re-arm only once metadata proves entries past the
            // completed cursor, as after a recovery replaces the run's stream.
            if (typeof data.transcript.lastId === "string" && TRANSCRIPT_ID_RE.test(data.transcript.lastId) && compareTranscriptIds(data.transcript.lastId, sub.cursor) > 0) sub.transcriptDone = false;
          }
        }
        const view = views.get(vk) ?? { seq: null, at: null, panels: new Map() };
        const changed = [];
        for (const p of Array.isArray(rendered) ? rendered : []) {
          if (typeof p?.id !== "string") continue;
          const html = String(p.html ?? "");
          const digest = panelDigest(html);
          if (view.panels.get(p.id)?.digest !== digest) changed.push(p.id);
          view.panels.set(p.id, { digest, html });
        }
        if (changed.length > 0 || view.seq === null) view.seq = nextSeq();
        view.at = t;
        // Whether this good render stands on a snapshot with a part missing (`dataUnread`): its streams are then told
        // `unread`, never `fresh`, for as long as that holds, so a lasting partial failure says one thing every tick.
        // For the role this view is drawn for, as the page the server draws is: a view is one role's.
        view.unread = dataUnread(data, page, live[0].session.role);
        // A stream may have left during the awaits above; only a view someone still shows is kept.
        if (!live.some((s) => subs.has(s))) continue;
        views.set(vk, view);
        for (const sub of live) {
          // The state before the panels (see the header).
          if (view.unread) markUnread(sub);
          else markFresh(sub);
          if (!subs.has(sub)) continue;
          if (sub.needsFull) sendFull(sub, view);
          else for (const id of changed) if (!send(sub, panelEvent(sub.page === "run" ? null : view.seq, id, view.panels.get(id).html))) break;
          if (subs.has(sub)) { sub.holds = true; sub.refresh = false; }
        }
      }
    }
    // 5. the live transcripts: one read per job, fanned out.
    await transcriptTick();
  }

  // The `data` per format (issue #647): `{"html"}` for the run page, the structured entry for the terminal chat. Both
  // are JSON.stringify'd, so no newline in the text can end an event early.
  const entryEvent = (id, data) => `id: ${id}\nevent: entry\ndata: ${JSON.stringify(data)}\n\n`;
  const ENTRY_DATA = Object.freeze({ html: (entry) => ({ html: String(transcriptEntryHtml(entry)) }), json: (entry) => transcriptEntryJson(entry) });

  /** A page ends only its transcript (tdone); the terminal endpoint completes (done) and closes its connection. */
  function done(sub, outcome) {
    if (isPage(sub)) {
      sub.transcriptDone = true;
      send(sub, `event: tdone\ndata: ${JSON.stringify({ outcome: sub.recordWord ?? (outcomeWord(outcome).word ?? "unknown") })}\n\n`);
      return;
    }
    remove(sub);
    try {
      sub.res.write(`event: done\ndata: ${JSON.stringify({ outcome: typeof outcome === "string" ? outcome : "unknown" })}\n\n`);
      sub.res.end();
    } catch {
      // already gone
    }
  }

  /**
   * Step 5. Per job: read from the oldest cursor, write each stream the entries past its own cursor, and repeat while
   * a page came back full and a stream is still behind, up to `transcriptPagesPerTick` reads. A stream whose cursor is
   * at the `end` entry (the read says `ended` and its cursor is the read's `next`) is done.
   */
  async function transcriptTick() {
    if (typeof transcriptSince !== "function") return;
    const byJob = new Map();
    for (const sub of subs) {
      if (sub.kind !== "transcript" && !(isPage(sub) && sub.jobId && !sub.transcriptDone)) continue;
      // Held while its remembered device cannot be judged: sent nothing, transcripts included.
      if (sub.deviceHeld) continue;
      if (!byJob.has(sub.jobId)) byJob.set(sub.jobId, []);
      byJob.get(sub.jobId).push(sub);
    }
    // One job's reads follow one another (each page is read from the cursor the last one left), and the jobs are read
    // together (issue #988): a transcript that does not answer holds its own streams for its bound, not every job's
    // after it. A stream shows one job, so what it is sent keeps its order.
    const jobTick = async ([jobId, group]) => {
      for (let page = 0; page < transcriptPagesPerTick; page += 1) {
        const live = group.filter((s) => subs.has(s) && !s.transcriptDone);
        if (live.length === 0) break;
        const from = live.reduce((min, s) => (compareTranscriptIds(s.cursor, min) < 0 ? s.cursor : min), live[0].cursor);
        let read;
        try {
          read = await transcriptSince(jobId, from, { count: TRANSCRIPT_PAGE_MAX });
        } catch (e) {
          read = { unreachable: codeOf(e) };
        }
        if (!read || read.unreachable || read.invalid || !Array.isArray(read.entries)) {
          failed(`transcript\n${jobId}`, "console: a live transcript could not be read; its streams wait for the next tick");
          break;
        }
        recovered(`transcript\n${jobId}`, "console: a live transcript is read again");
        // Rendered once per entry and format, whichever streams it goes to, and only in the formats a stream asked for.
        const rendered = new Map();
        const eventsIn = (format, word = null) => {
          const key = `${format}:${word ?? ""}`;
          if (!rendered.has(key)) rendered.set(key, read.entries.map((entry) => ({ id: entry.id, event: entryEvent(entry.id,
            format === "html" && word !== null ? { html: String(transcriptEntryHtml(entry, { outcomeWord: word })) } : ENTRY_DATA[format](entry)) })));
          return rendered.get(key);
        };
        for (const sub of live) {
          if (!subs.has(sub)) continue;
          for (const r of eventsIn(sub.format, isPage(sub) ? sub.recordWord : null)) {
            if (compareTranscriptIds(r.id, sub.cursor) <= 0) continue;
            if (!send(sub, r.event)) break;
            sub.cursor = r.id;
          }
          if (subs.has(sub) && read.ended && sub.cursor !== null && sub.cursor === read.next) done(sub, read.outcome);
        }
        // Another page only while this one was full (more may wait) and a stream is still behind the read.
        const full = read.entries.length >= TRANSCRIPT_PAGE_MAX;
        if (!full || !group.some((s) => subs.has(s) && compareTranscriptIds(s.cursor, read.next) <= 0)) break;
      }
    };
    // Every job is waited for before a throw is passed on, so a tick never ends with a read of its own still going.
    const ended = await Promise.allSettled([...byJob].map(jobTick));
    const thrown = ended.find((end) => end.status === "rejected");
    if (thrown) throw thrown.reason;
  }

  /** One tick; a tick asked for while one runs is folded into one more run after it, never run alongside. */
  function tick() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await runTick();
        } while (again && subs.size > 0);
      } catch (e) {
        log(`console: live tick failed (${codeOf(e)})`);
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    subscribe({ res, sessionId, session, page, query = {}, lastEventId = null }) {
      if (closed) {
        try {
          res.end();
        } catch {
          // already gone
        }
        return () => {};
      }
      // `holds`: this stream's browser holds panels a failed load must not draw over (a Last-Event-ID says it does; a good
      // render sent to it, or a stale told it, makes it so); `said`: the state it was last told, null before its first;
      // `degraded`: what it was last drawn from a failed load, while it holds nothing (see the header).
      // `dquery`/`dkey`: the part of the query the page's data depends on and its canonical text (`dataQueryOf`,
      // `dataKeyOf`), which the load is shared by; `qkey` keys the view.
      const refresh = ["sandboxes", "setup", "setup-talk", "host-add"].includes(page) && typeof lastEventId !== "string";
      const sub = { kind: "page", res, sessionId, session: { name: String(session?.name ?? ""), role: String(session?.role ?? "") }, page, query, qkey: String(queryKeyOf(page, query)), dquery: dataQueryOf(page, query), dkey: String(dataKeyOf(page, query)), needsFull: true, holds: refresh || typeof lastEventId === "string", refresh, said: null, degraded: null, cursor: page === "run" && typeof lastEventId === "string" && TRANSCRIPT_ID_RE.test(lastEventId) ? lastEventId : null, format: "html", jobId: null, transcriptDone: false, recordWord: null };
      subs.add(sub);
      startTimer();
      const view = views.get(viewKeyOf(sub));
      if (refresh) {
        // The HTTP response may be newer than a still-subscribed tab's view. Keep its panels until a
        // successful fresh load, coalesced by data key with other new streams on the queued tick.
        void tick();
      } else if (view) {
        // A view is a good render (see the header): the newest this browser can be given, so it is sent, after the state
        // that says whether it is current (the data's and the render's to say, not the tokens file's: see the header).
        if (failingNow(sub)) markStale(sub, view.at, "data");
        else if (view.unread) markUnread(sub);
        else markFresh(sub);
        if (page !== "run" && typeof lastEventId === "string" && lastEventId === view.seq) sub.needsFull = false;
        else sendFull(sub, view);
        sub.holds = true;
        if (page === "run") void tick();
      } else {
        // No view yet: the tick draws it now (the panels; for a failed load, the degraded panels, or stale for a stream
        // that holds panels), rather than leave the page blank for a tick.
        void tick();
      }
      return () => remove(sub);
    },

    /**
     * One run's live transcript (issue #643): entries after `lastEventId` (a stream id the caller validated, else null
     * for the beginning), as `format` (`html`, the default, or `json`, issue #647; anything else is `html`). The first
     * entries are read now rather than a tick later.
     */
    subscribeTranscript({ res, sessionId, session, jobId, lastEventId = null, format = "html" }) {
      if (closed) {
        try {
          res.end();
        } catch {
          // already gone
        }
        return () => {};
      }
      const sub = { kind: "transcript", res, sessionId, session: { name: String(session?.name ?? ""), role: String(session?.role ?? "") }, jobId: String(jobId), cursor: typeof lastEventId === "string" ? lastEventId : null, format: Object.hasOwn(ENTRY_DATA, format) ? format : "html" };
      subs.add(sub);
      startTimer();
      void tick();
      return () => remove(sub);
    },

    /**
     * End every stream of a session at once (logout, a sign-in that replaced this browser's), saying `reason`: the
     * server passes `elsewhere`, and the end carries only a `STREAM_ENDS` word or null whatever is passed.
     */
    endSession(sessionId, reason = null) {
      for (const sub of [...subs]) if (sub.sessionId === sessionId) finish(sub, reason);
    },

    /**
     * End every stream with `shutdown` and stop the timer; later subscribes are closed at once. Not a sign-out: the
     * sessions die with this process, but the page learns that from its next request, not from this goodbye.
     */
    close() {
      closed = true;
      for (const sub of [...subs]) finish(sub, STREAM_SHUTDOWN);
      views.clear();
      loaded.clear();
      partSince.clear();
      if (timer !== null) {
        timers.clearInterval(timer);
        timer = null;
      }
    },

    tick,

    /**
     * Issue #1175: drop every kept load (each page's `pageMinMs` reuse), after a write this console made that they may
     * not show, an answer or a withdrawal. The next tick reads every open page again, so Needs you, a run's page and a
     * resident's page never redraw, over the page the browser reloads, the panels they held before the write. A load in
     * flight is drawn by its tick but not kept.
     */
    forget() {
      loadedEpoch += 1;
      loaded.clear();
      partSince.clear();
    },

    /** Open streams and whether the timer runs, for tests and the log. */
    size() {
      return { streams: subs.size, views: views.size, timer: timer !== null };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// `/api/state`: the snapshot as JSON, PII-free and role-aware.
// ---------------------------------------------------------------------------------------------------------------------

const str = (v) => (typeof v === "string" ? scrubControls(v).slice(0, 200) : v === null || v === undefined ? null : scrubControls(String(v)).slice(0, 200));

/** A parked row's question as `/api/state` shows it (issue #917): closed words, a digest id and integers, else null. */
const questionFactOf = (q) => (q && typeof q === "object" && /^[0-9a-f]{64}$/.test(q.id ?? "") && typeof q.state === "string" && /^[a-z]{1,16}$/.test(q.state) ? { id: q.id, state: q.state, mode: typeof q.mode === "string" && /^[a-z]{1,16}$/.test(q.mode) ? q.mode : null, cue: typeof q.cue === "string" && /^[a-z-]{1,32}$/.test(q.cue) ? q.cue : null, askCount: Number.isSafeInteger(q.askCount) ? q.askCount : null, ...(todoFactOf(q.todo) ? { options: "todo", todo: todoFactOf(q.todo) } : {}) } : null);
/** A To do's facts there (issue #1470): how many steps and ticks, the day it is needed by and its hold, rebuilt; never a word of it. `options` beside them is what an agent's copy knows one by (`agent-read.mjs`). */
const todoFactOf = (t) => (t && typeof t === "object" && Number.isSafeInteger(t.steps) && Number.isSafeInteger(t.ticked) ? { steps: t.steps, ticked: t.ticked, neededBy: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(t.neededBy ?? "") ? t.neededBy : null, hold: t.hold && TODO_HOLD_KINDS.includes(t.hold.kind) && Number.isSafeInteger(t.hold.until) ? { kind: t.hold.kind, until: t.hold.until } : null } : null);
const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const COUNT_KEYS = Object.freeze(["waiting", "active", "paused", "delayed", "failed"]);

function countsOf(c) {
  const out = {};
  for (const k of COUNT_KEYS) out[k] = num(Number(c?.[k] ?? 0)) ?? 0;
  return out;
}

/** A host's integer-as-text registry field as a number, or null for `off`, "" and anything else. */
function intOf(v) {
  if (typeof v === "number" && Number.isSafeInteger(v)) return v;
  if (typeof v === "string" && /^[0-9]{1,12}$/.test(v)) return Number(v);
  return null;
}

/**
 * An active row's progress (issue #644) as `/api/state` carries it: rebuilt field by field from the snapshot's integer
 * projection (`activeProgressOf`), so nothing else a row might hold rides along. Never a phase name or a note; the tool
 * name is the live stream's charset or `?`. Null when the row has none.
 */
function progressOf(p) {
  if (p === null || typeof p !== "object") return null;
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  const r = p.running;
  const f = p.phase;
  return {
    turn: n(p.turn),
    steps: n(p.steps),
    failed: n(p.failed),
    running: r && typeof r === "object" ? { tool: typeof r.tool === "string" && LIVE_TOOL_RE.test(r.tool) ? r.tool : "?", since: n(r.since) } : null,
    phase: f && typeof f === "object" ? { index: n(f.index), count: n(f.count), done: n(f.done), total: n(f.total) } : null,
    ended: p.ended === true,
    updatedAt: n(p.updatedAt),
  };
}

/**
 * A steer-armed active job's inbox (issue #646) as `/api/state` carries it: each entry rebuilt by name against the
 * inbox's own vocabularies (`id`, `mode`, `source`, `state`, `at`, `bytes`), NEVER the text, which the snapshot does not
 * hold either. Null for a job that is not steer-armed, and for one whose inbox could not be read this tick (so `[]`
 * always means "no message").
 */
function inboxOf(a) {
  if (a?.steer !== true || !Array.isArray(a.inbox)) return null;
  const n = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : null);
  return a.inbox.map((e) => ({
    id: typeof e?.id === "string" && STEER_ID_RE.test(e.id) ? e.id : null,
    mode: STEER_MODES.includes(e?.mode) ? e.mode : null,
    source: STEER_SOURCES.includes(e?.source) ? e.source : null,
    state: STEER_STATES.includes(e?.state) ? e.state : null,
    at: n(e?.at),
    bytes: n(e?.bytes) ?? 0,
  }));
}

/**
 * The snapshot's `refusals24h` rebuilt by name (issue #710): `{ count, top: [{ reason, count }] }`, or null. Each
 * listed reason is the one every surface shows (words.mjs `recordReason`: a token, else the row is dropped).
 */
function refusalsOf(r) {
  if (r === null || typeof r !== "object" || num(r.count) === null) return null;
  const top = Array.isArray(r.top) ? r.top : [];
  return { count: num(r.count), top: top.filter((t) => recordReason(t) !== null && num(t.count) !== null).map((t) => ({ reason: recordReason(t), count: num(t.count) })) };
}

/** The `/api/state` document's version: a script checks it before it reads a field, and a breaking change bumps it. */
export const STATE_VERSION = 1;

/**
 * The JSON `/api/state` answers (the scripts' interface). Only host-chosen fields, by name: never a Job's `.data`,
 * never an error message (a Valkey error can name a host and port), never a host path (a folder scope's name is
 * dropped). `failed[].failedReason`, BullMQ's free text, is the operator's only; a viewer gets the rows without it.
 * Every `unreachable` is a boolean: whatever the reader caught stays in this process. `version` is `STATE_VERSION`.
 */
export function stateOf(snapshot, role, { now = Date.now(), needs = null } = {}) {
  if (role === "agent") {
    const projected = agentReadProjection(stateOf(snapshot, "viewer", { now, needs }));
    projected.role = "agent";
    projected.failed.rows = projected.failed.rows.map((row, i) => ({ ...row, reason: agentReasonToken(recordReason(snapshot?.failed?.rows?.[i])) }));
    // Issue #1136: an agent's residents carry a reason as its closed word, which a viewer's do not: rebuilt from the snapshot.
    projected.residents = agentResidents(snapshot?.residents ?? null);
    // Issue #1309 part 2: the lanes' counts, the shape every role reads.
    projected.work = workCountsOf(snapshot?.work);
    projected.refusedHosts = refusedShown(snapshot?.refusedHosts);
    projected.needsYou = needsStateOf(needs);
    projected.goalDecisions = decisionsStateOf(snapshot?.goalDecisions);
    return projected;
  }
  const s = snapshot ?? {};
  const operator = role === "operator";
  const q = s.queue ?? {};
  const failed = s.failed?.unreachable
    ? { unreachable: true, rows: [], more: 0 }
    : {
        unreachable: false,
        rows: (Array.isArray(s.failed?.rows) ? s.failed.rows : []).map((r) => ({
          jobId: str(r?.jobId),
          queue: str(r?.queue),
          attemptsMade: num(r?.attemptsMade),
          endedAt: num(r?.endedAt),
          // Issue #897: the run that did this job's work since, or null (a run id: either role may read it).
          supersededBy: str(r?.supersededBy),
          ...(operator && { failedReason: str(r?.failedReason) }),
        })),
        more: num(s.failed?.more) ?? 0,
      };
  const dollarRows = Array.isArray(s.dollars?.rows) ? s.dollars.rows : [];
  return {
    version: STATE_VERSION,
    at: now,
    role: operator ? "operator" : "viewer",
    paused: { state: Boolean(q.pausedState), partial: Boolean(q.pausedPartial) },
    counts: countsOf(q.counts),
    queues: (Array.isArray(s.queueCounts) ? s.queueCounts : []).map((c) => ({ queue: str(c?.queue), paused: Boolean(c?.paused), counts: countsOf(c?.counts) })),
    // The queues Valkey answered with an error (issue #1064), `{ <queue>: <code> }`, the name and shape of
    // `pi-dispatch status`' line, `{}` when none. Such a queue is in neither `queues` nor `counts`, and whether it is
    // paused is not known: `paused.state` is false while this is not empty, and `paused.partial` is true only when a
    // queue that was read is paused. A code is one word of Valkey's, never the reply's words.
    queueErrors: Object.fromEntries(queueErrorsOf(s).map((e) => [str(e.queue), e.error])),
    workers: typeof q.workers === "number" ? q.workers : null,
    fleetDegraded: Boolean(q.fleetDegraded),
    // Beside `fleetDegraded` (issue #1036; `registryReadInPart` is issue #1062's flag, which this document did not yet
    // carry). `registryReadInPart`: the registry answered and some hosts' rows were not read, so `hosts` holds the rows
    // read and the last rows of the others. `fleetError`: the code Valkey answered the registry's index with, or null.
    // `unreadHosts`: the hosts whose rows were not read, each with the code Valkey answered its row with, or null for a
    // row that got no answer; `unreadHostsMore` counts those past the ones named. A code is one word, never the reply.
    registryReadInPart: q.registryReadInPart === true,
    fleetError: replyCodeOf(q.fleetError),
    unreadHosts: (Array.isArray(q.unreadHosts) ? q.unreadHosts : []).map((u) => ({ name: str(u?.name), error: replyCodeOf(u?.error) })),
    unreadHostsMore: num(q.unreadHostsMore) ?? 0,
    hosts: (Array.isArray(s.hostBudgets) ? s.hostBudgets : []).map((h) => ({
      name: str(h?.name),
      // How long ago the host last beat, by the overview's rule: Valkey's measure of the row's last refresh where known.
      lastBeatAgeMs: num(beatAgeOf(h)),
      capacity: { memMiB: intOf(h?.budgetMemMiB), cpuCenti: intOf(h?.budgetCpuCenti), concurrency: intOf(h?.concurrency) },
      running: Array.isArray(h?.jobs) ? h.jobs.length + (num(h?.jobsMore) ?? 0) : intOf(h?.budgetRunning),
    })),
    budget: {
      day: num(s.budget?.day),
      week: num(s.budget?.week),
      month: num(s.budget?.month),
      tokensToday: num(s.budget?.tokensToday),
    },
    dollars: {
      unreachable: Boolean(s.dollars?.unreachable),
      windows: dollarRows.map((r) => ({
        ledger: str(r?.ledger),
        scope: typeof r?.name === "string" && !isAbsolute(r.name) ? str(r.name) : null,
        window: str(r?.window),
        capMicros: num(r?.capMicros),
        counterMicros: num(r?.counterMicros),
        full: Boolean(r?.full),
      })),
    },
    // Issue #647: with the parked run's `jobId` (a worker-minted run id, the run-id charset or null), so a script or the
    // terminal chat can open the run, or answer it through the `parked-answer` action, without a second lookup.
    // Issue #917: and the question a row stands for, by its public facts alone (its record's id, state, mode, cue and ask
    // count, never the question or an answer), only on a row that has one.
    // Issue #1166: a resident's question by its resident's name, on a row with no item or run.
    // Issue #1405: and how much its request says, as the run record counts it (#1238, `requestRecordOf`): its priority and
    // how many blocks, choices, details, links and images, never a word, a name or an address of them.
    // Issue #1240: and where its project's council stands on it and what that came to, in the record's closed words alone.
    parked: (Array.isArray(s.parked) ? s.parked : []).map((p) => ({ target: str(p?.target), kind: str(p?.kind), jobId: typeof p?.jobId === "string" && RUN_ID_RE.test(p.jobId) ? p.jobId : null, ...(typeof p?.resident === "string" && residentNameRefusal(p.resident) === null ? { resident: p.resident } : {}), ageMs: num(p?.ageMs), chainCount: num(p?.chainCount), ...(questionFactOf(p?.question) ? { question: questionFactOf(p.question) } : {}), ...(requestRecordOf(p?.request) ? { request: requestRecordOf(p.request) } : {}), ...(councilStateOf(p?.council) ? { council: councilStateOf(p.council) } : {}) })),
    // True when the parked list could not be read: `parked: []` then means "unknown", never "nobody is waiting".
    parkedUnknown: Boolean(s.parkedUnreachable),
    // True when the councils of those rows could not be read: a row with no `council` then says nothing of one.
    councilsUnknown: Boolean(s.councilsUnreachable),
    failures24h: num(s.failures24h),
    // Issue #710: the day's refusals (`refusalsIn`: what both surfaces call "refused", so an operator's cancel is not
    // one), each listed reason held to the record's token charset; null where `failures24h` is (the runs unread).
    refusals24h: refusalsOf(s.refusals24h),
    failures24hFloor: Boolean(s.failures24hFloor),
    // True when a queue's active list could not be read (issue #962): `active` then holds what the other queues
    // answered, and an empty `active` means "unknown", never "nothing is running".
    activeUnknown: Boolean(s.activeUnreachable),
    active: (Array.isArray(s.active) ? s.active : []).map((a) => ({ jobId: str(a?.jobId), queue: str(a?.queue), startedAt: num(a?.startedAt), host: str(a?.host), progress: progressOf(a?.progress), steer: a?.steer === true, inbox: inboxOf(a) })),
    schedulers: (Array.isArray(s.schedulers) ? s.schedulers : []).map((x) => {
      // The trigger's id, the scheduler's key; BullMQ's `name` is the job's ("local"), never a stand-in for a refused key.
      const name = x?.key ?? null;
      return {
        name: str(name),
        next: num(x?.next),
        overdue: num(x?.overdueMs) !== null && x.overdueMs > 0,
        overdueMs: num(x?.overdueMs),
        // Null for a counter that could not be read (the reader keeps null for it, issue #962), never 0; a schedule with
        // no counter has never stalled, which is 0.
        stalls: name === null || s.schedulerStalls?.[name] === null ? null : num(Number(s.schedulerStalls?.[name] ?? 0)) ?? 0,
      };
    }),
    // True when the schedule list is not whole (issue #986): a host queue's schedules could not be read, or the host
    // registry was never read. `schedulers` then holds what was read, and a schedule missing from it is "unknown",
    // never "not scheduled".
    schedulersReadInPart: Boolean(s.schedulersReadInPart),
    schedulerStallMax: num(s.schedulerStallMax),
    failed,
    // Issue #1136: the residents the triggers file declares, each with its state and what its worker last said of it
    // (`residentsForRole`: never a path; for a viewer no credential name, egress host, reason or who paused it).
    // `state` is `none` with no block, `unknown` true where Valkey did not answer every read: a row it could not read
    // is then "unknown", never "not-started".
    residents: residentsForRole(s.residents ?? null, operator ? "operator" : "viewer"),
    // Issue #1309 part 2: how many items are in each lane of work in flight (`readWorkLanes`), the same for every role:
    // `read` is whole, partial (a part not read, so a count may be short) or unreadable (`lanes` null). Counts only:
    // the references are a page's and dispatch_work's.
    work: workCountsOf(s.work),
    // Issue #1416: how many requests the egress proxies refused in seven days, the same numbers for every role and never a host.
    refusedHosts: refusedShown(s.refusedHosts),
    // Issue #1573: the one number of what needs a person and its three, the badge's and every page's (`needsCountOf`), or null where it
    // is not known; and beside it, never in it, how many decisions each project's goal waits for. The same for every role.
    needsYou: needsStateOf(needs),
    goalDecisions: decisionsStateOf(s.goalDecisions),
  };
}

/** The refused requests' numbers for `/api/state`: `{ read, recorded, requests, hosts, suggested }`, each number null where they were not read. */
export function refusedShown(got) {
  const whole = got?.read === "whole";
  const n = (value) => (whole && Number.isSafeInteger(value) && value >= 0 ? value : null);
  return { read: whole ? "whole" : "unreadable", recorded: RECORDED_WORDS.includes(got?.recorded) ? got.recorded : "unknown", requests: n(got?.requests), hosts: n(got?.hosts), suggested: n(got?.suggested) };
}

/** The number of what needs a person for `/api/state` (issue #1573): `{ count, atLeast, decide, do, change }`, or null. */
function needsStateOf(needs) {
  if (!Number.isSafeInteger(needs?.count) || needs.count < 0) return null;
  const kinds = needs.kinds ?? null;
  return { count: needs.count, atLeast: needs.atLeast === true, decide: num(kinds?.decide), do: num(kinds?.do), change: num(kinds?.change) };
}

/** The decisions the goals wait for (issue #1573): `{ unknown, projects: [{ project, open, since }] }`, `open` null for one that could not be read back. Counts alone. */
function decisionsStateOf(got) {
  const rows = Array.isArray(got?.rows) ? got.rows.filter((r) => typeof r?.project === "string") : [];
  return { unknown: Boolean(got?.unreadable), projects: rows.map((r) => ({ project: str(r.project), open: r.unread === true ? null : num(r.open), since: num(r.since) })) };
}

/** The lanes' counts for `/api/state`: `{ read, lanes: { <lane>: { count } } }`, or `{ read: "unreadable", lanes: null }`. */
export function workCountsOf(block) {
  if (block === null || typeof block !== "object" || block.lanes === null || typeof block.lanes !== "object") return { read: "unreadable", lanes: null };
  return { read: ["whole", "partial"].includes(block.read) ? block.read : "unreadable", lanes: Object.fromEntries(WORK_LANES.map((lane) => [lane, { count: Number.isSafeInteger(block.lanes[lane]?.count) ? block.lanes[lane].count : 0 }])) };
}
