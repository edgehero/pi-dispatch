/** Fleet panels use only the reader's bounded projections, never running Job.data or a remote runtime. */
import { consumerHealthText } from "@edgehero/pi-dispatch/consumer-health";
import { DEFER_WHYS } from "@edgehero/pi-dispatch/defer-reasons";
import { GATEWAY_TEXT, venuesView } from "../../read-model.mjs";
import { REASON_HELD_TEXT, VENUE_LABEL, queueErrorsLine, queueErrorsOf, reasonWords } from "../../words.mjs";
import {
  DOCTOR_CHECKS_SHOWN,
  doctorByText,
  doctorCountsText,
  doctorHostsOf,
  doctorProblems,
  doctorStale,
} from "../../doctor-view.mjs";
import { html } from "../html.mjs";
import { fleetResidentsNote, hostResidentsLine } from "./residents.mjs";
import * as ui from "../kit.mjs";
import {
  ageText,
  clockHtml,
  exactTimeHtml,
  timeHtml,
  runLink as recordLink,
  canAct,
  doctorAskedLine,
  hostOperation,
  restartNeededMark,
  upgradeAskedLine, upgradeButton, upgradeLeverCtx, upgradeOfferOf,
  RUN_ID_RE, retryAsideText,
  beatAgeOf,
  progressText,
  workersOnline, everyHostHolds, NO_MACHINE_STARTS, plural,
  hostsUnread, HOSTS_UNREAD, HOSTS_UNREAD_TEXT, hostsAsLastRead, NEXT_REFRESH_TEXT, unreadText, HOSTS_AS_LAST_READ, NO_HOST_AS_LAST_READ,
  killSwitchUnreadForms, pausedStateUnknown,
  NO_BEAT_READ, registryPartText, registryReadInPart, rowLastSeen,
  SCHEDULES_PART_TEXT, WAIT_BUCKETS, WAIT_BUCKET_WORDS, hostQueuesUnasked, schedulesCount, schedulesShort, unaskedQueuesText, waitBucketOf, waitingFloor, waitingPausedUnread } from "./common.mjs";
import { budgetShortText, waitActionsOf, waitContextOf, waitLinksOf, waitMoreHtml, waitNeedsPerson } from "../wait-words.mjs";
import { PAGE_PATHS, hrefOf } from "../addresses.mjs";
import { copyActs, copyTargetsOf, putBackActs } from "./elsewhere-parts.mjs";
import {
  pageMarks,
  runMark,
  slotOf,
  waitingSentence,
  NO_WORKER_TEXT,
  STALE_BEATS_TEXT,
  REGISTRY_UNREAD_TEXT,
} from "./overview.mjs";

const runLink = (id) => recordLink(id, { pulse: true });

/** A Fleet card with no snapshot, in the words of the cause (issue #1073); for a Valkey that did not answer, as it was. */
const fleetUnreadText = (view) => unreadText(view, { lead: "The deployment's Valkey could not be read", retry: NEXT_REFRESH_TEXT });

// ---- unread is not empty (issue #962) ---------------------------------------------------------------------------------

/** Active jobs' sentence when no queue's active list was read and none is listed: never "Nothing is running." */
export const ACTIVE_UNREAD_TEXT = "The running jobs could not be read, so what runs is not known. The next refresh tries again.";

/** The same under rows: some queues answered, so the list is a floor. */
export const ACTIVE_PARTIAL_TEXT = "Not every queue's running jobs could be read, so more may be running.";

/** Hosts' sentence under a registry whose last read showed no host and which could not be read this time. */
export const HOSTS_LAST_EMPTY_TEXT = "No host was registered when the registry was last read.";

/** The hosts panel with no row over a registry read in part (issue #1062): the rows that were listed did not answer. */
export const HOSTS_PART_EMPTY_TEXT = "No host's row answered in time when the registry was last read, so no host is shown.";

/** Queues' note where the registry was never read: the hosts' own queues are named by it, so none of them is listed. */
export const QUEUES_UNREAD_TEXT = "The hosts could not be read, so their own queues are not listed and what they hold is not counted.";

/** Doctor's note where the registry was never read and no result is listed: the results are read for the hosts it names. */
export const DOCTOR_HOSTS_UNREAD_TEXT = "The hosts could not be read, so which of them published doctor results is not known.";

/** A schedule's stalls where the stall counters could not be read: never "0 of" the cap. */
export const STALLS_UNREAD = "not known";

/** Whether a queue's active list could not be read (the snapshot's `activeUnreachable`). */
const activeUnread = (s) => s?.activeUnreachable === true;

const list = (x) => (Array.isArray(x) ? x : []);
const hostHref = (name) => `/fleet/host?${new URLSearchParams({ name })}`;
const venueHref = (name) => `/fleet/venue?${new URLSearchParams({ name })}`;
const linkHost = (name) =>
  name ? html`<a href="${hostHref(name)}">${name}</a>` : "host not published";
const project = (p) => (p ? ui.ptag(p) : "No project recorded");
/** The card frame is the design's: tables flush to the edge, inset cards keep their padding. */
const wrap =
  (title, fn, { flush = false, sub = null, end = null, foot = null } = {}) =>
  (view) => {
    const snapshot = view.data?.snapshot;
    return ui.card({
      title,
      flush,
      sub: typeof sub === "function" ? sub(snapshot, view) : sub,
      end: typeof end === "function" ? (snapshot ? end(snapshot, view) : null) : end,
      body: snapshot
        ? typeof foot === "function" ? html`${fn(snapshot, view)}${foot(snapshot, view)}` : fn(snapshot, view)
        : html`<p class="note">${fleetUnreadText(view)}</p>`,
    });
  };
const act = (view, action, label, hidden = [], { small = true } = {}) =>
  canAct(view)
    ? ui.actForm({
        action,
        label,
        hidden,
        kind: [
          action.startsWith("retry") || action.endsWith("resume") || action === "start-now"
            ? "paid"
            : action === "cooldown-clear"
              ? "ghost"
              : "danger",
          ...(small ? ["sm"] : []),
        ],
        icon: action.endsWith("pause")
          ? "pause"
          : action.endsWith("resume") || action === "start-now"
            ? "play"
            : action.startsWith("retry")
              ? "rerun"
              : action.startsWith("cancel")
                ? "cancel"
                : null,
      })
    : null;
const rowNumber = (n, status = null) =>
  Number.isFinite(n)
    ? n > 0
      ? html`<b class="${status ? `tinted tone-${status}` : ""}">${n}</b>`
      : html`<span class="faint">0</span>`
    : "not read";
const headerSub = (rows, singular, plural = `${singular}s`) =>
  `${list(rows).length} ${list(rows).length === 1 ? singular : plural}`;
const jobAct = (view, action, label, r) =>
  RUN_ID_RE.test(String(r.jobId))
    ? act(view, action, label, [
        ["jobId", r.jobId],
        ...(r.queue && !["cancel-active", "cancel-held"].includes(action)
          ? [["queue", r.queue]]
          : []),
      ])
    : null;
const orphanRows = (s) =>
  list(s.hostBudgets).flatMap((host) =>
    list(host.jobs)
      .filter((j) => j.o)
      .map((job) => ({ ...job, host })),
  );

/**
 * The Fleet page's bar: whether the fleet is paused, what beats, the counts, and the kill switch.
 *
 * WITHOUT A SNAPSHOT (issue #1035) the unread sentence, and under it the kill switch's two forms for a view that may
 * act (`killSwitchUnreadForms`, which says why this is the one change a page that read nothing still offers).
 *
 * WITH ONE, the heading follows the snapshot's own paused marks (`queue.pausedState`, `queue.pausedPartial`) and the
 * queues Valkey answered with an error (`queueErrorsOf`), never `queueCounts` alone (issue #1035): an errored queue is
 * in no row of `queueCounts`, so with every queue that WAS read paused the bar said "The fleet is paused" of a fleet
 * one of whose queues nobody read. The fleet is paused only where every queue was read and is paused; over an errored
 * queue the heading counts it as not read and the line under it names it with what Valkey answered. The buttons
 * follow the same marks, and BOTH are drawn whenever some queue's state is not known (`pausedStateUnknown`: an
 * errored queue, no queue read, a registry not read whole): over an errored queue with every read queue paused the
 * bar offered Resume and no Pause, and with none paused Pause and no Resume.
 */
export const fleetBar = (v) => {
  const s = v.data?.snapshot;
  if (!s)
    return ui.card({
      title: "Fleet",
      body: html`<p>${fleetUnreadText(v)}</p>${killSwitchUnreadForms(v)}`,
    });
  const queues = list(s.queueCounts);
  const paused = queues.filter((q) => q.paused);
  const running = queues.filter((q) => !q.paused);
  // Issue #1422: a machine that holds its new jobs takes none from its own queue either.
  const holding = new Set(list(s.hostBudgets).filter((h) => h?.consumerHealth?.hold).map((h) => `pi-jobs@${h.name}`));
  const accepting = running.filter((q) => !holding.has(q.queue));
  const errored = queueErrorsOf(s);
  const total = queues.length + errored.length;
  // Wholly paused is the snapshot's own word (`queue.pausedState`: every queue read and paused, and false while a
  // queue was left unread for an error reply, issue #1064). Part paused is a paused queue among those read without
  // that, which is what the snapshot's `queue.pausedPartial` says and what the heading counts.
  const allPaused = queues.length > 0 && s.queue?.pausedState === true;
  const partial = !allPaused && paused.length > 0;
  const unknown = pausedStateUnknown(s);
  const online = workersOnline(s);
  const mismatch = v.data?.killSwitch;
  const sum = (key) =>
    Number.isFinite(s.queue?.counts?.[key])
      ? s.queue.counts[key]
      : queues.length && queues.every((q) => Number.isFinite(q.counts?.[key]))
        ? queues.reduce((n, q) => n + q.counts[key], 0)
        : "not read";
  // With the registry never read only the shared queue was counted (the hosts' own queues are named by the registry),
  // so each number is a floor (issue #962).
  const count = (key) => (hostsUnread(s) && Number.isFinite(sum(key)) ? `at least ${sum(key)}` : sum(key));
  // The heading claims a state of the whole fleet only where the whole fleet was read (issue #1064). Over a queue
  // Valkey answered with an error it says so since that issue; over a host registry that was not read whole
  // (`queue.fleetDegraded`: not read at all, or read in part) it said "The fleet is running", or "is paused", of the
  // queues it happened to know, while a host's own queue may exist that nobody read. Both are said the same way now:
  // what the queues that were read say, and what was not read.
  const registryShort = Boolean(s.queue?.fleetDegraded);
  const notRead = [...(errored.length > 0 ? [`${errored.length} of ${total} not read`] : []), ...(registryShort ? ["the host registry was not read whole"] : [])].join(", and ");
  const title = !queues.length
    ? "Queue state not read"
    : partial
      ? `Part paused: ${paused.length} of ${total} queues are paused${errored.length > 0 ? `, ${errored.length} not read` : ""}`
      : allPaused
        ? registryShort
          ? `Every queue that was read is paused: ${notRead}`
          : "The fleet is paused"
        : notRead !== ""
          ? `No queue that was read is paused: ${notRead}`
          : everyHostHolds(s)
            ? NO_MACHINE_STARTS
            : "The fleet is running";
  const resume = () => act(v, "fleet-resume", "Resume the fleet", [], { small: false });
  const pause = () => act(v, "fleet-pause", "Pause the fleet", [], { small: false });
  // Resume alone over a fleet known wholly paused, Pause alone over one known wholly running, and both for a part
  // pause and whenever a queue's state is not known.
  const buttons = html`${partial || allPaused || unknown ? resume() : null}${!allPaused || unknown ? pause() : null}`;
  const statistic = (value, label, tone = null) =>
    html`<span${tone ? html` class="tinted tone-${tone}"` : null}><b>${value}</b> ${label}</span>`;
  const held =
    !s.held || s.held.unreachable
      ? "unreadable"
      : list(s.held.rows).length + Number(s.held.more ?? 0);
  return ui.card({
    ring: partial || errored.length > 0 || registryShort || everyHostHolds(s) ? "attention" : null,
    body: html`<div class="fl-bar"><div class="fl-bar__row">${ui.tile(partial || allPaused || errored.length > 0 || registryShort || everyHostHolds(s) ? "attention" : "ok", { icon: partial || allPaused ? "pause" : "fleet" })}<div class="fl-bar__t"><h2>${title}</h2><p class="muted">${online.atLeast && online.online === 0 ? NO_BEAT_READ : `${online.atLeast ? `at least ${online.online}` : online.online ?? "unknown"} ${online.online === 1 ? "host beats" : "hosts beat"}`}, ${everyHostHolds(s) ? "none starts a new job" : `${plural(accepting.length, "queue")} ${accepting.length === 1 ? "accepts" : "accept"} jobs`}. ${v.role === "operator" ? html`Valkey <span class="code">${s.valkey ?? "the deployment's Valkey"}</span>` : "Valkey answers."}</p>${partial ? html`<p class="muted">Starts nothing new: ${paused.map((q) => q.queue).join(", ")}.${running.length > 0 ? ` Keeps starting jobs: ${running.map((q) => q.queue).join(", ")}.` : ""}</p>` : null}${errored.length > 0 ? html`<p class="muted">${queueErrorsLine(errored)}.</p>` : null}${fleetResidentsNote(v)}</div><div class="fl-bar__stats">${statistic(count("waiting"), "waiting")}${
      partial
        ? statistic(
            paused.reduce(
              (n, q) =>
                n +
                Number(q.counts?.waiting ?? 0) +
                Number(q.counts?.paused ?? 0),
              0,
            ),
            "in paused queues",
            "attention",
          )
        : null
    }${statistic(count("active"), "active")}${statistic(count("delayed"), "delayed")}${statistic(held, "held")}${statistic(count("failed"), "awaiting retry", "failed")}</div><div class="fl-bar__btns">${buttons}</div></div>${s.queue?.fleetDegraded ? ui.banner({ status: "attention", title: registryReadInPart(s) ? "Registry read in part" : "Registry not read", body: hostsUnread(s) ? HOSTS_UNREAD_TEXT : html`${registryReadInPart(s) ? registryPartText(s) : REGISTRY_UNREAD_TEXT} Registry rows last read ${s.hostsReadAt ? exactTimeHtml(s.hostsReadAt) : "at an unknown time"}.`, sm: true }) : null}${!paused.length && online.none ? ui.banner({ status: "attention", title: NO_WORKER_TEXT, sm: true }) : online.staleBeats ? html`<p class="muted">${STALE_BEATS_TEXT}</p>` : null}${mismatch?.disagreement ? ui.banner({ status: "attention", title: "Two Valkeys: this console and the service disagree",
          block: true, body: html`<p>${mismatch.disagreement}</p><p>A pause reaches both; a resume neither until they agree.</p>`, sm: true }) : null}${mismatch?.refused ? html`<div class="pp-refusal tone-refused" role="region" aria-label="Resume refused"><p class="pp-refusal__h">${ui.icon("refused")}Refused: Resume the fleet</p><p>${mismatch.disagreement ? RESUME_NEITHER : mismatch.refused}</p><p><b>Nothing was changed.</b> One queue can still be resumed on the Valkey this console read it from.</p>${deploymentResume(v, mismatch)}</div>` : mismatch?.disagreement ? deploymentResume(v, mismatch) : null}<p class="pp-src">${ui.icon("beat", { size: "sm" })}<span>Read ${ageText(Math.max(0, v.now - Number(s.at ?? s.readAt ?? v.now)))} ago from ${v.role === "operator" ? html`<span class="code">${s.valkey ?? "the deployment's Valkey"}</span>` : "the deployment's Valkey"} and ${hostsUnread(s) ? html`no host's registry row: the hosts could not be read` : html`${list(s.hostBudgets).length} hosts' registry rows${hostsAsLastRead(s) ? ` ${HOSTS_AS_LAST_READ}` : ""}`}. Live: this panel redraws when the fleet changes.</span></p></div>`,
  });
};

/**
 * Issue #1293 (PR 6): where this console and the deployment's `.env` name two Valkeys, the deployment's own resume as a
 * button (`fleet-resume-deployment`): the `.env`'s, the one its workers read, and nothing on the other; its command folded
 * below it. A read-only console says why in its place, the command folded the same way; a viewer gets neither.
 */
/** Why Resume the fleet refuses where two Valkeys disagree, after the banner that names them. */
export const RESUME_NEITHER = "A resume would start jobs on only one of them, so Resume the fleet resumes neither.";
function deploymentResume(v, mismatch) {
  if (v.role !== "operator" || !Array.isArray(mismatch?.resumeArgv)) return null;
  const which = typeof mismatch.deploymentShown === "string" ? html`<span class="code">${mismatch.deploymentShown}</span>, the one its .env names` : "the Valkey its .env names";
  const fold = ui.fallback([mismatch.resumeArgv]);
  if (v.readOnly) return html`<p>This console is read-only, so it resumes no Valkey.</p>${fold}`;
  return html`<p>The deployment's workers read their jobs from ${which}. Resuming it starts their jobs again and leaves the other as it is.</p>${ui.actForm({ action: "fleet-resume-deployment", label: "Resume the deployment's Valkey", icon: "play", kind: ["sm"] })}${fold}`;
}

export const fleetQueues = wrap(
  "Queues",
  (s, v) =>
    html`${ui.tbl({
      label: "Queues",
      stack: true,
      heads: [
        "Queue",
        "State",
        ...["Waiting", "Active", "Delayed", "Paused", "Failed"].map(
          (label) => ({ label, num: true }),
        ),
        ...(canAct(v) ? [{ label: "Action", l: "" }] : []),
      ],
      rows: [...list(s.queueCounts).map((q) => ({
        mark: q.paused ? "attention" : null,
        cells: [
          html`<span class="code"><b>${q.queue}</b></span><span class="reason">${q.queue === "pi-jobs" ? (hostsUnread(s) ? `shared; its hosts are ${HOSTS_UNREAD}` : `shared by ${list(s.hostBudgets).length} hosts${hostsAsLastRead(s) ? ` ${HOSTS_AS_LAST_READ}` : ""}`) : q.paused ? "Its host still takes shared jobs." : "its host's own queue"}</span>`,
          ui.chip(q.paused ? "Paused" : "Running", {
            status: q.paused ? "attention" : "ok",
            icon: q.paused ? "pause" : "play",
          }),
          ...["waiting", "active", "delayed", "paused", "failed"].map((key) =>
            rowNumber(q.counts?.[key], key === "failed" ? "failed" : null),
          ),
          ...(canAct(v)
            ? [
                act(
                  v,
                  q.paused ? "queue-resume" : "queue-pause",
                  q.paused ? "Resume" : "Pause",
                  [["queue", q.queue]],
                ),
              ]
            : []),
        ],
      })),
      // A queue Valkey answered with an error (issue #1064) is in no row above, since it has no counts: it is a row of
      // its own, with what was answered, and paused or running only where its flag was read. The table left it out,
      // so a deployment's own queue was missing from the card that lists the queues, with nothing saying so here.
      ...queueErrorsOf(s).map((e) => ({
        mark: "attention",
        cells: [
          html`<span class="code"><b>${e.queue}</b></span><span class="reason">Not read: Valkey answered ${e.error}${typeof e.paused === "boolean" ? " for its counts" : ""}.</span>`,
          typeof e.paused === "boolean" ? ui.chip(e.paused ? "Paused" : "Running", { status: e.paused ? "attention" : "ok", icon: e.paused ? "pause" : "play" }) : ui.chip("Not known", { status: "attention", icon: "attention" }),
          ...["waiting", "active", "delayed", "paused", "failed"].map(() => "not read"),
          ...(canAct(v) ? [""] : []),
        ],
      }))],
      empty: "No queue was read.",
    })}${hostsUnread(s) ? html`<p class="note pp-pad">${QUEUES_UNREAD_TEXT}</p>` : null}`,
  { flush: true, sub: "Pause stops new starts; running jobs finish" },
);

export const fleetActive = wrap(
  "Active jobs",
  (s, v) => {
    const rows = list(s.active).map((j) => {
      const p = j.progress;
      const has = p && !p.ended && !p.absent;
      const progress = has
        ? html`<div class="fl-prog">${p.phase?.count ? ui.phases({ names: Array.from({ length: Math.min(64, p.phase.count) }, (_, i) => `Phase ${i + 1}`), index: p.phase.index }) : null}<span class="reason">${progressText(p, v.now)}</span></div>`
        : html`<div class="fl-prog">${ui.noProgress("This worker reports no progress")}</div>`;
      return [
        runLink(j.jobId),
        project(j.project),
        html`<span class="faint">shown when the run ends</span>`,
        linkHost(j.host),
        j.startedAt ? timeHtml(j.startedAt) : "not published",
        j.startedAt ? ageText(v.now - j.startedAt) : "unknown",
        progress,
        ...(canAct(v) ? [jobAct(v, "cancel-active", "Cancel", j)] : []),
      ];
    });
    const orphan = orphanRows(s).map((j) => ({
      mark: "attention",
      cells: [
        runLink(j.id),
        project(j.p),
        html`<span class="faint">shown when the run ends</span>`,
        linkHost(j.host.name),
        j.s ? timeHtml(j.s) : "stop time not published",
        "Still holds a slot",
        html`<div class="fl-prog"><b class="tinted tone-attention">${ui.icon("attention", { size: "sm" })} Orphaned hold</b><span class="reason">Its stop did not take${j.s ? html` at ${clockHtml(j.s)}` : ""}, but it still holds a ${j.host.name} slot. ${j.host.name} runs ${list(j.host.jobs).filter((x) => !x.o).length} jobs where it could run ${j.host.concurrency}.</span></div>`,
        ...(canAct(v)
          ? [
              ui.btn({
                kind: ["danger", "sm"],
                label: "Free the slot",
                href: `${hostHref(j.host.name)}#p-hostsandboxes`,
              }),
            ]
          : []),
      ],
    }));
    // A list no queue answered for is not an empty list: the empty sentence stands only on a read that showed none.
    const unread = activeUnread(s);
    const all = [...rows, ...orphan];
    return html`${ui.tbl({
      label: "Active jobs",
      stack: true,
      heads: [
        "Job",
        "Project",
        "Target",
        "Host",
        "Started",
        { label: "Running for", num: true },
        "Progress",
        ...(canAct(v) ? [{ label: "Action", l: "" }] : []),
      ],
      rows: all,
      // Where the cause is a host's own queue that no read asked (issue #1036), the card says that: every queue that
      // was asked may have answered, so "could not be read ... the next refresh tries again" was false of it.
      empty: unread ? unaskedQueuesText(s) ?? ACTIVE_UNREAD_TEXT : "Nothing is running.",
    })}${unread && all.length ? html`<p class="note pp-pad">${unaskedQueuesText(s) ?? ACTIVE_PARTIAL_TEXT}</p>` : null}`;
  },
  {
    flush: true,
    sub: (s) =>
      s
        ? `${activeUnread(s) ? (list(s.active).length ? `at least ${list(s.active).length} running` : "running jobs not known") : `${list(s.active).length} running`}, ${plural(orphanRows(s).length, "slot")} held by orphans`
        : null,
  },
);

const answerView = (answer) =>
  answer === "go"
    ? { text: "Met", status: "ok", icon: "done" }
    : answer === "hold"
      ? { text: "Not yet", status: "idle", icon: "hourglass" }
      : answer === "refuse"
        ? { text: "Refused", status: "refused", icon: "refused" }
        : answer === "fault"
          ? { text: "Fault", status: "attention", icon: "attention" }
          : { text: "Unclear", status: "attention", icon: "attention" };
/** A held job's slot: its own row in line says why it waits, so a check that answers unreadably is marked here as it is there. */
const heldSlot = (v, s, held) => waitSlot(v, s, list(s.waiting?.rows).find((row) => row?.jobId === held.jobId) ?? null);

export const fleetHeld = wrap(
  "Held",
  (s, v) => {
    if (!s.held || s.held.unreachable)
      return html`<p>The held jobs could not be read.</p>`;
    const rows = [...list(s.held.rows)].sort(
      (a, b) => (b.waitedMs ?? 0) - (a.waitedMs ?? 0),
    );
    return html`${rows.map(
      (r) =>
        html`<div class="fl-held"><div class="fl-held__h">${heldSlot(v, s, r)}${runLink(r.jobId)}${project(r.project)}<span>${r.target ?? "no target recorded"}</span><span class="muted">held ${ageText(r.waitedMs)}</span><span class="muted">${r.checks ?? 0} of ${s.waitMaxChecks ?? 96} checks</span><span class="end">${jobAct(v, "cancel-held", "Cancel", r)}</span></div><p class="card__sub">${r.label ?? (typeof r.from === "string" ? "A dated request" : "Conditions not published")}${typeof r.from === "string" ? html`, dated by the <span class="code">${r.from}</span>` : null}</p><p class="card__sub">It starts when every condition is met. ${r.after ? "After a time" : "Without a time condition"}${
          list(r.answers).length
            ? `, then ${list(r.answers).length} ${list(r.answers).length === 1 ? "check" : "checks"}${v.role === "operator" ? ` named ${list(r.answers).map((a) => a.profile).join(", ")}` : ""}`
            : ", with no profile answer published yet"
        }.</p><ul class="fl-cond">${r.after ? html`<li>${ui.icon("clock", { size: "sm" })}<span><b>After ${exactTimeHtml(r.after)}</b><span class="muted">${r.after <= v.now ? "met" : `in ${ageText(r.after - v.now)}`}</span></span>${ui.chip(r.after <= v.now ? "Met" : "Pending", { status: r.after <= v.now ? "ok" : "idle", icon: r.after <= v.now ? "done" : "hourglass" })}</li>` : null}${list(
          r.answers,
        ).map((a) => {
          const state = answerView(a.answer);
          return html`<li>${ui.icon(state.icon, { size: "sm" })}<span><b>${v.role === "operator" ? a.profile : "A check"}</b><span class="muted">${state.text.toLowerCase()}${a.at ? html`, last checked ${timeHtml(a.at)}` : ", no check time published"}</span></span>${ui.chip(state.text, { status: state.status, icon: state.icon })}</li>`;
        })}</ul>${list(r.answers).some((a) => a.answer === "unclear") ? html`<p class="card__sub">${list(r.answers).filter((a) => a.answer === "unclear").length} checks could not tell (${s.waitMaxFaults ?? 5} in a row ends the wait).</p>` : null}</div>`,
    )}${!rows.length ? html`<p>No job is held.</p>` : null}<p class="note">A job starts when every condition is met. Checks spend nothing. A check profile gives up after ${Number(s.waitMaxMs ?? 86400000) / 3600000} hours or ${s.waitMaxChecks ?? 96} checks (wait-expired). A cancelled held job spent nothing while it waited. A check that cannot tell ${s.waitMaxFaults ?? 5} times in a row ends the wait.</p>${s.held.more ? html`<p>${s.held.more} more held.</p>` : null}${s.held.truncated ? html`<p>Not every held job was read.</p>` : null}`;
  },
  {
    sub: (s) =>
      s?.held && !s.held.unreachable ? headerSub(s.held.rows, "job") : null,
    end: (s, v) =>
      list(s.held?.rows).length
        ? act(v, "cancel-all-held", "Cancel every held job")
        : null,
  },
);

/** Every page's address, for a wait's levers where the view carries no page table. */
const FLEET_WAIT_LINKS = waitLinksOf(PAGE_PATHS);

/** A waiting job's status slot (issue #1325): one only a person can clear needs a fix, as Needs you counts it; the rest ask nothing. */
const waitSlot = (v, s, row) => slotOf(v, waitNeedsPerson(row, waitContextOf(s, v.role === "operator" ? "operator" : "viewer", v.now)) === null ? null : "fix");


/** Whether a lever link says what the row's own button does (Start now's run page, Clear cooldown's Models panel). */
const leverLinked = (r, l, ctx = {}) => waitActionsOf(r, ctx).some((a) => (a.action === "start-now" && l.page === "run" && l.query?.id === r.jobId) || (a.action === "cooldown-clear" && l.page === "models" && l.anchor === "p-cooldowns"));

export const fleetDelayed = wrap("Delayed", (s, v) => {
  const w = s.waiting;
  if (!w || w.unreachable || !Array.isArray(w.rows))
    return html`<p>The waiting jobs could not be read.</p>`;
  const cancellable = (r) =>
    r.attemptsMade === 0 && r.stalled === 0 && !r.recovery && !r.schedulerNext;
  const heldCount = list(s.held?.rows).length + Number(s.held?.more ?? 0);
  // The count is the sum over the queues that were read: a floor while one was answered with an error (issue #1064:
  // it is in no count) or a host's own queue was not asked (`hostQueuesUnasked`), as the bar says of the same number.
  const delayedFloor = Number.isFinite(s.queue?.counts?.delayed) && (queueErrorsOf(s).length > 0 || hostQueuesUnasked(s));
  const floor = waitingFloor(w);
  const pausedUnread = waitingPausedUnread(w);
  return html`${ui.kpi(s.queue?.counts?.delayed ?? "not read", delayedFloor ? "or more delayed jobs" : s.queue?.counts?.delayed === 1 ? "delayed job" : "delayed jobs")}<p> ${schedulesCount(s, "cron schedule")}; ${
    s.held?.unreachable ? "held jobs unreadable" : plural(heldCount, "held job")
  }. Other jobs are grouped by the reason their worker recorded. </p>${schedulesShort(s) ? html`<p class="note">${SCHEDULES_PART_TEXT}</p>` : null} ${WAIT_BUCKETS.map(
    (bucket) => {
      const rows = w.rows.filter((r) => waitBucketOf(r) === bucket);
      return rows.length
        ? html`<h3>${WAIT_BUCKET_WORDS[bucket].title}</h3> ${ui.tbl({
            label: WAIT_BUCKET_WORDS[bucket].title,
            stack: true,
            heads: [
              ui.MARK_HEAD,
              "Project",
              "Job",
              "Why it waits",
              ...(canAct(v) ? ["Action"] : []),
            ],
            rows: rows.map((r) => [
              waitSlot(v, s, r),
              project(r.project),
              runLink(r.jobId),
              // Issue #1298: what holds it and what a person can do, the overview's words (wait-words.mjs).
              html`${waitingSentence(r)}${waitMoreHtml(r, { ctx: waitContextOf(s, v.role === "operator" ? "operator" : "viewer"), href: (name, query) => ui.pageHref(v.pages ?? FLEET_WAIT_LINKS, name, query), operator: v.role === "operator", drop: (l) => l.page === "fleet" || (canAct(v) && leverLinked(r, l, upgradeLeverCtx(v))) })}${
                r.why === "host-budget" && r.host
                  ? html`<p> ${linkHost(r.host)}: ${budgetShortText(r)}. Asks again about every 9 seconds and keeps its place. </p>`
                  : null
              }`,
              ...(canAct(v)
                ? [
                    // Issues #1336 and #1337: Start now and Clear cooldown beside Cancel, where the row's wait takes them.
                    html`${waitActionsOf(r, upgradeLeverCtx(v)).map((l) => act(v, l.action, l.label, l.fields))}${
                      cancellable(r)
                        ? jobAct(v, "cancel-queued", "Cancel", r)
                        : waitActionsOf(r, upgradeLeverCtx(v)).length > 0
                          ? null
                          : "Already started or scheduled"
                    }`,
                  ]
                : []),
            ]),
          })}`
        : null;
    },
  )}${floor === null ? null : html`<p class="note">${floor.text}</p>`}${pausedUnread === null ? null : html`<p class="note">${pausedUnread.text}</p>`} <details> <summary>What can delay a job, and when it asks again</summary> <ul> ${Object.entries(
    DEFER_WHYS,
  ).map(
    ([why, d]) =>
      html`<li><span class="code">${why}</span>: ${d.sentence.replace(/\{([a-z]+)\}/g, (_match, name) => ({ host: "the host", until: "its next scheduled check", holder: "the preceding run", endpoint: why.startsWith("private-endpoint") ? "its trigger names" : "the model endpoint", attempt: "the current attempt", attempts: "the allowed attempts", due: "its due time" })[name] ?? `its ${name}`)}</li>`,
  )} </ul> <p> Pause windows move to their end and reserve nothing. Retry backoff starts at 60 seconds and grows; scope and host slots ask after 5 seconds, endpoints after 7 seconds, host budget about every 9 seconds (keeping its place), and never-fits after 60 seconds for another host. </p> </details>`;
});

// A row a registry read in part did read is current (issue #1062, `rowLastSeen`); one it did not is as last seen.
const completeHostJobs = (h, snapshot) =>
  !rowLastSeen(snapshot, h) && Array.isArray(h.jobs) && h.jobsMore === 0 && !h.jobsUnreadable &&
  h.concurrency !== null && h.concurrency !== undefined && h.concurrency !== "" &&
  Number.isSafeInteger(Number(h.concurrency)) && Number(h.concurrency) >= 0 &&
  beatAgeOf(h) !== null && beatAgeOf(h) <= 60000;
const resourceLine = (h, budgetKey, usedKey, label, divisor, units) => {
  const budget = Number(h[budgetKey]);
  const raw = h[usedKey];
  const used =
    raw !== null &&
    raw !== undefined &&
    raw !== "" &&
    Number.isFinite(Number(raw))
      ? Number(raw)
      : null;
  if (!(budget > 0))
    return h[budgetKey] === "off"
      ? html`<span class="fl-res"><span class="fl-res__l">${label}</span><span class="faint">budget off</span></span>`
      : null;
  return html`<span class="fl-res"><span class="fl-res__l">${label}</span>${used !== null ? ui.meter({ value: used, max: budget, label: `${label}: ${used / divisor} of ${budget / divisor} ${units}`, status: "running", height: 8 }) : html`<span class="faint">use not read</span>`}<span class="fl-res__v">${used === null ? "unknown" : used / divisor} of ${budget / divisor} ${units}</span></span>`;
};

/**
 * Issue #1293, PR 8: a host whose worker runs an older release than this console says so, with its Upgrade for an
 * operator (the commands folded below it), or the line alone for a viewer; an upgrade this console saw asked and not
 * yet back is said in its place.
 */
function hostUpgradeLine(v, h) {
  const asked = upgradeAskedLine(v, h.name, h, "hostrow__up");
  if (asked !== null) return asked;
  const offer = upgradeOfferOf(v, h);
  if (offer === null) return null;
  return html`<span class="tinted tone-attention">${ui.icon("attention", { size: "sm" })}Runs pi-dispatch ${offer.from}, older than this console's ${offer.to}.</span>${upgradeButton(v, h.name, offer.to, { cls: "hostrow__up" })}`;
}

export const fleetHosts = wrap(
  "Hosts",
  (s, v) => {
    const hosts = list(s.hostBudgets);
    // Nothing read about the hosts is its own sentence: no "as it was last seen" over rows nobody ever saw, and no
    // "No host is registered." (issue #962). A registry read before and not now keeps its last rows and says so.
    const unread = hostsUnread(s);
    return html`${unread ? html`<p class="note">${HOSTS_UNREAD_TEXT}</p>` : s.queue?.fleetDegraded ? html`<p class="note">${registryReadInPart(s) ? registryPartText(s) : REGISTRY_UNREAD_TEXT}</p>` : null}<ul class="hosts">${hosts.map(
      (h) => {
        // Issue #1567: a job whose sandbox waits for an answer gave its slot back (`slotsOf`).
        const jobs = list(h.jobs).filter((j) => j.w !== true);
        const orphans = jobs.filter((j) => j.o).length;
        const known = completeHostJobs(h, s);
        const age = beatAgeOf(h);
        const consumerFailed = ["failed", "stalled"].includes(h.consumerHealth?.state);
        const queue = list(s.queueCounts).find(
          (q) => q.queue === `pi-jobs@${h.name}`,
        );
        return html`<li class="hostrow">${ui.dot(consumerFailed ? "failed" : age !== null && age <= 60000 ? "ok" : "attention", { label: consumerFailed ? "Queue consumer failed" : age === null ? "Heartbeat not known" : age <= 60000 ? "Beating" : "Heartbeat late" })}<span class="hostrow__n"><b>${linkHost(h.name)}</b><span>${
          list(h.backends?.blessed)
            .map(
              (name) =>
                `${name}${h.backends?.default === name ? " (default)" : ""}`,
            )
            .join(", ") || "venues not published"
        }</span></span>${known ? ui.slots({ run: jobs.length - orphans, hold: orphans, free: Math.max(0, Number(h.concurrency ?? 0) - jobs.length) }) : html`<span class="faint">Free slots not known</span>`}<span class="hostrow__beat${age === null || age > 60000 ? " tone-attention" : ""}">${ui.icon("beat", { size: "sm" })}${ageText(age)}</span><span class="hostrow__p">${queue ? act(v, queue.paused ? "queue-resume" : "queue-pause", queue.paused ? "Resume" : "Pause", [["queue", queue.queue]]) : null}</span><span class="hostrow__x"><span class="${consumerFailed ? "tone-failed" : h.consumerHealth?.hold ? "tone-attention" : "faint"}">${consumerHealthText(h.consumerHealth)}</span>${resourceLine(h, "budgetMemMiB", "usedMemMiB", "Memory", 1024, "GiB")}${resourceLine(h, "budgetCpuCenti", "usedCpuCenti", "CPU", 100, "cores")}${hostResidentsLine(h, v)}${restartNeededMark(h)}${hostUpgradeLine(v, h)}${!(Number(h.budgetMemMiB) > 0) && !(Number(h.budgetCpuCenti) > 0) ? html`<span class="faint">This host reports no memory or CPU figures</span>` : null}${h.budgetCpuCenti && h.budgetCpuCenti !== "off" && !Number.isFinite(Number(h.budgetCpuCenti)) ? html`<span class="faint">CPU budget unreadable.</span>` : null}<span>Running ${jobs.length ? jobs.map((j, i) => html`${i ? ", " : null}${runLink(j.id)}${j.o ? " (orphaned hold)" : ""}${j.at ? ` ${ageText(v.now - j.at)}` : ""}`) : h.jobsUnreadable || !Array.isArray(h.jobs) ? "job list unreadable" : "none listed"}${h.jobsMore ? `; ${h.jobsMore} more not listed` : ""}</span><span>Routes: ${h.routes === false || h.routes === "false" ? "Shared jobs only" : "Routed and shared jobs"}</span>${age !== null && age > 60000 ? html`<span class="tinted tone-attention">${ui.icon("attention", { size: "sm" })}Heartbeat late: ${ageText(age)} (expected within 1m)</span>` : null}</span></li>`;
      },
    )}</ul>${hosts.length || unread ? null : html`<p>${registryReadInPart(s) ? HOSTS_PART_EMPTY_TEXT : s.queue?.fleetDegraded ? HOSTS_LAST_EMPTY_TEXT : "No host is registered."}</p>`}`;
  },
  {
    sub: (s) => {
      if (!s) return null;
      if (hostsUnread(s)) return HOSTS_UNREAD;
      const hosts = list(s.hostBudgets);
      const busy = hosts.reduce((n, h) => n + list(h.jobs).filter((j) => j.w !== true).length, 0);
      const complete =
        !s.queue?.fleetDegraded &&
        hosts.every(
          (h) =>
            Array.isArray(h.jobs) &&
            h.jobsMore === 0 &&
            !h.jobsUnreadable &&
            h.concurrency !== null &&
            h.concurrency !== "" &&
            Number.isSafeInteger(Number(h.concurrency)),
        );
      // Over a registry read in part the rows it did not reach have no beat of now (`beatAgeOf`): the count is a floor.
      const beating = hosts.filter((h) => beatAgeOf(h) !== null && beatAgeOf(h) <= 60000).length;
      return `${registryReadInPart(s) ? (beating > 0 ? `at least ${beating} beating` : NO_BEAT_READ) : `${beating} beating`}, ${complete ? `${busy} of ${hosts.reduce((n, h) => n + Number(h.concurrency), 0)} slots busy` : `${busy} listed jobs hold slots; total occupancy is not known`}`;
    },
  },
);

const doctorCounts = (r) =>
  html`<span class="fl-cnt"><span class="tinted tone-failed">${ui.icon("failed", { size: "sm" })}<b>${r.counts?.fail ?? 0}</b> failing</span><span class="tinted tone-attention">${ui.icon("attention", { size: "sm" })}<b>${r.counts?.warn ?? 0}</b> warning</span><span class="tinted tone-ok">${ui.icon("done", { size: "sm" })}<b>${r.counts?.ok ?? 0}</b> passing</span></span>`;
export const fleetDoctor = wrap(
  "Doctor",
  (s, v) => {
    if (!s.doctor || s.doctor.unreachable)
      return html`<p>The published doctor results could not be read.</p>`;
    const rows = doctorHostsOf(s);
    const silent = list(s.hostBudgets).filter(
      (h) => !rows.some((r) => r.name === h.name),
    );
    return html`${rows.map((r) => {
      const problems = doctorProblems(r);
      const hidden =
        Math.max(0, problems.length - DOCTOR_CHECKS_SHOWN) +
        Number(r.more ?? 0);
      return html`<div class="fl-doc"><div class="fl-doc__h"><b>${linkHost(r.name)}</b>${r.unreadable ? html`<span class="faint">Result unreadable</span>` : doctorCounts(r)}</div>${r.unreadable ? html`<p class="muted fl-doc__p">Its published result cannot be read (a worker of another version may have written it).</p>` : html`<p class="muted fl-doc__p">Doctor ran ${timeHtml(r.at, v.now)}, ${doctorByText(r)}: ${doctorCountsText(r)}. Worker ${r.version ?? "version not published"}. ${r.openshell ? "The openshell venue was judged." : null}</p>${doctorStale(r) ? ui.banner({ status: "attention", title: `Stale: this result is ${ageText(r.ageMs)} old`, body: html`Older than two of this host's doctor runs (every ${r.every}h), so it may no longer describe the host. Version ${r.version ?? "not published"}, ${doctorByText(r)}.`, sm: true, icon: "clock" }) : null}${r.workerRun && !r.by?.worker ? html`<p class="muted fl-doc__p">It replaced the worker's own run${r.workerRun.uid !== undefined ? ` (uid ${r.workerRun.uid})` : ""}, so it shows another account's view of the host.</p>` : null}${problems.length ? html`<ul class="fl-chks">${problems.slice(0, DOCTOR_CHECKS_SHOWN).map((c) => html`<li class="fl-chk">${ui.chip(c.level === "fail" ? "Failing" : "Warning", { status: c.level === "fail" ? "failed" : "attention", icon: c.level === "fail" ? "failed" : "attention" })}<span class="code">${c.id}</span><span class="fl-chk__said">${c.label}</span>${c.fix ? html`<span class="fl-chk__fix"><b>Fix:</b> ${c.fix}</span>` : null}</li>`)}</ul>` : html`<p class="muted fl-doc__p">Every check passed.</p>`}${hidden ? html`<p class="muted fl-doc__p">${hidden} more not shown here; doctor on that host prints them all.</p>` : null}`}${v.role === "operator" ? html`${doctorAskedLine(v, r.name, r.unreadable ? null : r.at)}${hostOperation(v, { action: "host-doctor", host: r.name, label: `Run doctor on ${r.name}`, icon: "rerun", argv: ["pi-dispatch", "doctor"] })}` : html`<p class="muted fl-doc__p">Run doctor on this host to inspect these checks.</p>`}</div>`;
    })}${silent.map((h) => html`<div class="fl-doc"><div class="fl-doc__h"><b>${linkHost(h.name)}</b><span class="faint">No doctor result published</span></div><p class="muted fl-doc__p">Run doctor on ${h.name} so this page can describe it.</p>${v.role === "operator" ? html`${doctorAskedLine(v, h.name, null)}${hostOperation(v, { action: "host-doctor", host: h.name, label: `Run doctor on ${h.name}`, icon: "rerun", argv: ["pi-dispatch", "doctor"] })}` : null}</div>`)}${silent.length ? html`<p class="note">No doctor result published by: ${silent.map((h) => h.name).join(", ")}.</p>` : null}${!rows.length && hostsUnread(s) ? html`<p class="note">${DOCTOR_HOSTS_UNREAD_TEXT}</p>` : !rows.length ? html`<p class="note">No host has published doctor results yet. Each worker runs doctor a minute after it starts and then every PI_DOCTOR_INTERVAL_HOURS (24 by default).</p>` : null}${s.doctor.more ? html`<p>${s.doctor.more} more hosts published results; not every one is read.</p>` : null}`;
  },
  { sub: "each host's latest health check" },
);

const declarationChip = (p) =>
  html`<span class="vw vw--${p.word}">${ui.chip(p.word, { status: p.word === "enforced" ? "ok" : null, icon: p.word === "enforced" ? "shield" : p.word === "asserted" ? "done" : "minus" })}</span>`;
const servesChip = (feature) =>
  html`<span class="chip ${feature.word === "image" ? "fl-asserted" : feature.word === "no" ? "fl-absent" : "tone-ok"}">${ui.icon(feature.word === "yes" ? "done" : feature.word === "no" ? "minus" : "info")}${feature.word === "image" ? "with the image" : feature.word}</span>`;
export const fleetVenues = wrap(
  "Venues",
  (s) => {
    const m = venuesView(list(s.hostBudgets));
    // With nothing read about the hosts, which host blesses a venue is not known: never "no live host". With this read of
    // the registry failed after one that answered (issue #1073), the hosts are the last read's, and said so.
    const unread = hostsUnread(s);
    const lastRead = hostsAsLastRead(s);
    const none = unread ? "not known" : lastRead ? NO_HOST_AS_LAST_READ : "no live host";
    const hostsOf = (names) => names.join(", ") || none;
    const property = (venue, key) =>
      venue.properties.find((p) => p.property === key);
    const feature = (venue, key) => venue.serves.find((s) => s.key === key);
    return html`${ui.tbl({ label: "Venue properties and what each venue serves", heads: [VENUE_LABEL, "Blessed on", "Default on", "Egress", "Local folders", "Steering", "Live transcript", "Recovery", "Sandbox shell", "Credentials held by"], rows: m.venues.map((x) => [html`<b>${runVenueLink(x.name)}</b><span class="reason">${x.describe}</span>`, hostsOf(x.blessedOn), hostsOf(x.defaultOn), declarationChip(property(x, "egress")), declarationChip(property(x, "localFolders")), servesChip(feature(x, "steering")), servesChip(feature(x, "liveTranscript")), servesChip(feature(x, "recovery")), servesChip(feature(x, "sandboxShell")), x.custody === "layer" ? "the venue's egress layer" : "the container"]), empty: "No venue in this build." })}<div class="fl-vfoot"><span>${ui.icon("shield", { size: "sm" })}Enforced: the worker builds and verifies the boundary.</span><span>Asserted: relies on a named assertion.</span><span>Absent: promises nothing.</span>${m.floors.map(
      (f) =>
        html`<span class="fl-floor">Floor on ${f.host}: <span class="code">${Object.entries(
          f.floor,
        )
          .map(([key, word]) => `${key}=${word}`)
          .join(", ")}</span></span>`,
    )}<a class="link" href="${venueHref("local")}#p-venue-compare">All 14 properties</a></div>${unread ? html`<p class="note">${HOSTS_UNREAD_TEXT}</p>` : lastRead ? html`<p class="note">${REGISTRY_UNREAD_TEXT}</p>` : null}${m.unpublished.length ? html`<p class="note">Not published by ${m.unpublished.join(", ")}.</p>` : null}<details class="pp-pad"><summary>OpenShell setup published by the hosts</summary>${m.venues.flatMap((x) => list(x.openshell).map((o) => html`<p class="note">${x.name} on ${o.host}: ${o.unpublished ? "not published" : (GATEWAY_TEXT[o.gateway] ?? GATEWAY_TEXT.unknown)}.</p>`))}</details>`;
  },
  {
    flush: true,
    sub: "published by each host's worker when it started; nothing here is read live",
  },
);
const runVenueLink = (name) =>
  html`<a class="code" href="${venueHref(name)}">${name}</a>`;

export const fleetSchedulers = wrap(
  "Schedules",
  (s, v) =>
    ui.tbl({
      label: "Schedules",
      stack: true,
      heads: [
        "Schedule",
        "Project",
        "Pattern",
        "Next",
        "Overdue",
        { label: "Stalls", num: true },
      ],
      rows: list(s.schedulers).map((x) => {
        // The reader keeps null for a stall counter it could not read and has no entry for a schedule that never
        // stalled: only the second is 0.
        const stall = typeof x.key === "string" ? s.schedulerStalls?.[x.key] : null;
        const unread = typeof x.key === "string" && stall === null;
        const n = typeof x.key === "string" && !unread ? (stall ?? 0) : null;
        return [
          html`<span class="code"><b>${x.key ?? "not recorded"}</b></span>`,
          project(x.project),
          html`<span class="code">${x.pattern ?? (x.every ? `every ${x.every} ms` : "not recorded")}</span>`,
          x.next
            ? html`${exactTimeHtml(x.next)}<span class="reason">${x.next > v.now ? "in " : "overdue by "}${ageText(Math.abs(x.next - v.now))}</span>`
            : "not recorded",
          x.overdueMs ? ageText(x.overdueMs) : "no",
          unread
            ? STALLS_UNREAD
            : n === null
              ? "unknown"
              : `${n} of ${s.schedulerStallMax ?? "unknown"}`,
        ];
      }),
      // Over a list read in part (issue #986) no schedule read is not no schedule registered.
      empty: schedulesShort(s) ? "No schedule was read." : "No schedule is registered.",
    }),
  { flush: true, sub: (s) => (s ? schedulesCount(s) : null), foot: (s, v) => html`${schedulesShort(s) ? html`<p class="note pp-pad">${SCHEDULES_PART_TEXT}</p>` : null}${schedulesApart(s, v)}` },
);

/** What Fleet's schedules say of the schedules that do not fire on their own, for the ledgers, the docs and the tests. */
export const SCHEDULES_APART_WORDS = Object.freeze({
  heading: "Schedules that do not fire here",
  held: "Schedules held by a disagreement",
  heldBody: "No schedule is added, changed or removed while the machines' triggers files or clocks differ. Those installed before keep firing.",
  unserved: "No machine serves it",
  unservedText: "its folder is on no machine that is up, so it never fires until one with the folder starts.",
  elsewhere: "Another machine serves it",
  elsewhereText: (hosts) => `it runs on ${hosts}. Fire now asks ${hosts.includes(" and ") ? "that machine's" : `${hosts}'s`} worker, from its History.`,
});

/**
 * Issue #1359 (row 11), the WorkJobs card's part of three carry-over items: under the schedules, those that do not fire on
 * their own here. While the machines' files or clocks differ, every schedule is held, said with Copy the triggers file to the
 * machine that differs (`copyActs`); a schedule of this console's file that no live machine serves (none installed, over a whole
 * read, and no disagreement to explain it); and one another machine serves (`scheduleZones`), whose Fire now that machine's
 * worker takes from its History. Each only where the page read it; nothing where none holds.
 */
function schedulesApart(s, v) {
  const lines = [];
  const copy = copyTargetsOf(v);
  const crons = (s?.triggers?.triggers ?? []).filter((t) => t?.type === "cron" && t.off !== true && typeof t.id === "string" && Number.isSafeInteger(t.index));
  const whole = Array.isArray(s?.schedulers) && !schedulesShort(s) && s.schedulersUnread !== true;
  const zones = v?.data?.scheduleZones ?? null;
  const self = s?.doctorSelf ?? null;
  const named = (t) => (typeof t.name === "string" && t.name !== "" ? t.name : t.id);
  for (const t of crons) {
    const installed = Array.isArray(s?.schedulers) && s.schedulers.some((x) => x?.key === t.id);
    const serves = Array.isArray(zones?.[t.id]?.hosts) ? zones[t.id].hosts.filter((h) => typeof h === "string" && h !== self) : [];
    if (!installed && whole && copy === null) lines.push(html`<li>${ui.icon("attention", { size: "sm" })}<span><b>${SCHEDULES_APART_WORDS.unserved}</b><small><a class="link" href="${hrefOf("trigger", { index: t.index })}">${named(t)}</a>: ${SCHEDULES_APART_WORDS.unservedText}</small></span></li>`);
    else if (installed && serves.length > 0 && !(zones[t.id].hosts ?? []).includes(self)) lines.push(html`<li>${ui.icon("fleet", { size: "sm" })}<span><b>${SCHEDULES_APART_WORDS.elsewhere}</b><small><a class="link" href="${hrefOf("trigger-history", { index: t.index })}#p-wah-elsewhere">${named(t)}</a>: ${SCHEDULES_APART_WORDS.elsewhereText(listedNames(serves))}</small></span></li>`);
  }
  // A machine whose file is a copy a console made, its own kept: Put back, here too.
  const back = putBackActs(v);
  if (copy === null && lines.length === 0 && back === null) return null;
  const held = copy === null ? null : html`${ui.banner({ status: "attention", sm: true, title: SCHEDULES_APART_WORDS.held, body: SCHEDULES_APART_WORDS.heldBody })}${copyActs(v, copy)}`;
  return html`<div class="pp-pad"><h3 class="wf-h3">${SCHEDULES_APART_WORDS.heading}</h3>${held}${back}${lines.length > 0 ? html`<ul class="wf-next">${lines}</ul>` : null}</div>`;
}
const listedNames = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

export function failedWhy(r) {
  if (r?.reasonHeld === true) return html`<span class="note">${REASON_HELD_TEXT}</span>`;
  if (!r?.hasRecord && !r?.reason)
    return html`<span class="note">no record</span>`;
  if (!r.reason)
    return html`<span class="note">Its run record names no reason.</span>`;
  const words = reasonWords(r.reason);
  return words.known
    ? html`Its run record says: ${ui.withCode(words.sentence)}${words.next ? html` Next: ${ui.withCode(words.next)}` : null}`
    : html`Its run record says: <span class="code">${r.reason}</span>, this console has no explanation for this reason.`;
}

/**
 * Issue #897: a failed job whose work a later run has since done (`supersededBy`, read-model.mjs `supersededFailures`)
 * is listed with that run, and offers Remove but never Retry, which would do the work again and pay for it.
 */
export const SUPERSEDED_ROW_TEXT = "The same work ran again later and completed:";

/** Whether a failed row's work has since been done by a later run. */
const supersededRow = (r) => typeof r?.supersededBy === "string" && RUN_ID_RE.test(r.supersededBy);

export const fleetFailed = wrap(
  "Failed jobs",
  (s, v) => {
    const f = s.failed;
    if (!f || f.unreachable)
      return html`<p>The failed jobs could not be read.</p>`;
    const rows = list(f.rows);
    const marks = pageMarks(v);
    const filters = (action) =>
      html`${[
        ["queue", "Only queue", null],
        ["repo", "Only repository", "owner/name"],
      ].map(([name, label, placeholder]) => {
        const id = `failed-${action}-${name}`;
        return ui.field({
          label,
          id,
          control: ui.input({ id, name, placeholder }),
        });
      })}`;
    const bulk =
      canAct(v) && rows.length
        ? html`<details><summary>Retry or remove failed jobs in bulk</summary><form class="act" data-action="retry-all-failed">${filters("retry")}${ui.btn({ type: "submit", kind: ["paid", "sm"], label: "Retry all" })}</form><form class="act" data-action="remove-all-failed">${filters("remove")}${ui.btn({ type: "submit", kind: ["danger", "sm"], label: "Remove all" })}</form></details>`
        : null;
    return html`${ui.tbl({
      label: "Failed jobs",
      stack: true,
      heads: [
        ui.MARK_HEAD,
        "Job",
        "Queue",
        "Target",
        { label: "Attempts", num: true },
        "Failed",
        ...(canAct(v) ? ["Action"] : []),
      ],
      rows: rows.map((r) => [
        slotOf(v, runMark(r, marks)),
        {
          html: html`${runLink(r.jobId)}<span class="reason fl-why">${failedWhy(r)}</span>${supersededRow(r) ? html`<span class="reason fl-why">${SUPERSEDED_ROW_TEXT} ${runLink(r.supersededBy)}</span>` : retryAsideText(r) === null ? null : html`<span class="reason fl-why">${retryAsideText(r)}</span>`}`,
          wide: true,
        },
        r.queue,
        r.target ?? "no target recorded",
        `${r.attemptsMade ?? "unknown"} of ${r.attempts ?? "unknown"}`,
        r.endedAt ? timeHtml(r.endedAt) : "unknown",
        ...(canAct(v)
          ? [
              html`${supersededRow(r) ? null : jobAct(v, "retry-failed", "Retry", r)}${jobAct(
                v,
                "remove-failed",
                "Remove",
                r,
              )}`,
            ]
          : []),
      ]),
      empty: "No failed job is kept by the queue.",
    })}<div class="pp-pad">${bulk}${f.more ? html`<p>${f.more} more failed.</p>` : null}${
      v.role === "operator"
        ? html`<h3>Why each failed</h3> ${rows.map(
            (r) =>
              html`<details> <summary class="code">${r.jobId}</summary> <p class="code">${r.failedReason}</p> </details>`,
          )}`
        : html`<p class="note">Failure reasons are shown to operators only.</p>`
    }</div>`;
  },
  {
    flush: true,
    sub: "kept by the queue until you retry or remove",
    // Retry all counts the rows a retry would still do work for; the bulk preview leaves the others out the same way.
    end: (s, v) => {
      const rows = list(s.failed?.rows);
      if (!rows.length) return null;
      const retryable = rows.filter((r) => !supersededRow(r)).length;
      return html`${retryable ? act(v, "retry-all-failed", `Retry all ${retryable}`) : null}${act(v, "remove-all-failed", `Remove all ${rows.length}`)}`;
    },
  },
);
