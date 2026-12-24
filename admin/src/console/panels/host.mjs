import { consumerHealthText } from "@edgehero/pi-dispatch/consumer-health";
import { sandboxLinks } from "../sandbox-links.mjs";
import { sandboxHostEditor } from "../sandbox-host-editor.mjs";
/** Host pages report published facts; a leftover's removal is a person's request the host's own worker carries out (issue #1293 PR 6). */
import {
  jobContainerName,
  sandboxNameOf,
} from "@edgehero/pi-dispatch/container-names";
import { projectBudgetRow } from "@edgehero/pi-dispatch/host-budget";
import { hostQueueName } from "@edgehero/pi-dispatch/queue";
import { DOCTOR_SECTIONS } from "@edgehero/pi-dispatch/doctor-results";
import {
  doctorHostsOf,
  doctorStale,
  doctorProblems,
  doctorCountsText,
  doctorByText,
  DOCTOR_CHECKS_SHOWN,
} from "../../doctor-view.mjs";
import { VENUE_LABEL, queueErrorsLine } from "../../words.mjs";
import { html } from "../html.mjs";
import { budgetShortText, partsHtml as waitPartsHtml, waitWhy } from "../wait-words.mjs";
import { hostResidentsFact } from "./residents.mjs";
import * as ui from "../kit.mjs";
import {
  ageText,
  beatAgeOf,
  canAct,
  doctorAskedLine,
  hostAskOf,
  hostOperation,
  hostSettingForm,
  restartNeededOf,
  upgradeAskedLine, upgradeFold, upgradeOfferOf,
  hostHistoryUnread,
  HOSTS_UNREAD_TEXT,
  hostDescriptionOf,
  hostsUnread,
  REGISTRY_PART_TEXT,
  PAUSED_UNKNOWN_TEXT, hostActiveGap, hostPartCase, hostQueueErrorsOf, hostQueueOf, registryPartText, unaskedQueuesText, unreadHostText, waitingFloor, waitingPausedUnread,
  registryReadInPart,
  runLink as recordLink,
  clockHtml,
  exactTimeHtml,
  timeHtml,
} from "./common.mjs";

const runLink = (id) => recordLink(id, { pulse: true });

import {
  hostSkewText,
  HOST_NO_EXPIRY_TEXT,
  REGISTRY_UNREAD_TEXT,
  JOBS_UNREAD_TEXT,
} from "./overview.mjs";

const hostOf = (v) =>
  v.data?.host ??
  v.data?.snapshot?.hostBudgets?.find((h) => h.name === v.query?.name) ??
  null;
const jobsOf = (h) => (Array.isArray(h?.jobs) ? h.jobs : []);
const num = (n) =>
  n !== null && n !== undefined && n !== "" && Number.isFinite(Number(n))
    ? Number(n)
    : null;
const label = (v) => v.query?.name ?? "this host";
/** A viewer's line where an operator gets a button: what the host does, never a command. */
const viewerOpens = (v) => html`<p class="note"> An operator opens it from this page, on ${label(v)}. </p>`;
/**
 * Issue #1293 (PR 6): a kept workspace past its window opens only once pinned: Pin as a button (`sandbox-pin`, its
 * preview the host's own), the command folded below it. A read-only console says why, the command folded the same way.
 */
function pinFirst(v, host, id) {
  const fold = ui.fallback([["pi-dispatch", "sandbox", id, "--pin"]], { host: `On ${host}, as the worker's account.` });
  if (v.readOnly) return html`<p class="note">Past its window: it opens again once pinned, and this console is read-only, so it pins nothing.</p>${fold}`;
  return html`<p class="note">Past its window: pin it to open it again.</p>${ui.actForm({ action: "sandbox-pin", hidden: [["host", host], ["id", id]], label: "Preview pin", icon: "clock", kind: ["sm"] })}${fold}`;
}
const card = (title, fn) => (v) =>
  ui.card({
    title,
    sub:
      {
        "Jobs on the host":
          "running, orphaned and waiting; sizes from published facts",
        "Slots and budget": "what the host promised, from its registry row",
        "Registry row": "what the worker publishes about itself",
        "Last 7 days": "one-hour buckets; read on page load",
      }[title] ?? null,
    body: fn(hostOf(v), v),
  });
const digestOrphanObservation = (job) =>
  html`Orphaned hold observed${job.s ? html` at ${clockHtml(job.s)}` : " at an unpublished time"}; its origin is not known from the published digest`;
const gone = html`<p class="note"> This host has no live registry row. Its last run records, queued jobs and retained doctor result can still be shown. </p>`;
// Issue #844: no row because nothing was read about the hosts is not a host that has gone, so no card says "gone",
// "no record" or "no result" of it. Only a read that showed no row does.
const unreadOf = (v) => hostsUnread(v.data?.snapshot);
const notKnown = html`<p class="note">${HOSTS_UNREAD_TEXT}</p>`;
// Issue #1062: over a registry read in part, a host with no row may be one whose row did not answer, not one gone.
const partNotKnown = html`<p class="note">${REGISTRY_PART_TEXT} Whether this host is live is not known.</p>`;
// Issue #1036: which of three cases a host with no row is over a registry read in part (`hostPartCase`).
const partCaseOf = (v) => (unreadOf(v) ? null : hostPartCase(v.data?.snapshot, label(v)));
const goneOf = (v) => (unreadOf(v) ? notKnown : partCaseOf(v) === "unread" ? html`<p class="note">${unreadHostText(v.data.snapshot, label(v))}</p>` : partCaseOf(v) === "unnamed" ? partNotKnown : gone);

/** A published id can be a digest; that never becomes a guessed container name. */
export function orphanCommand(job) {
  const venue = job.v ?? job.venue;
  const id = job.id;
  const named =
    typeof id === "string" &&
    !id.startsWith("sha256:") &&
    /^[A-Za-z0-9._:-]{1,128}$/.test(id);
  if (venue === "openshell" || venue === "openshell-bind") {
    if (!named)
      return [
        "openshell",
        "sandbox",
        "list",
        "--selector",
        "pi.dispatch.owner=pi-dispatch",
      ];
    const containerName = id.startsWith("container:")
      ? id.slice(10)
      : jobContainerName(id);
    const sandboxName = sandboxNameOf(containerName);
    return ["openshell", "sandbox", "delete", sandboxName];
  }
  if (venue === "local" || venue === "podman") {
    const runtime = venue === "local" ? "docker" : "podman";
    return named
      ? [
          runtime,
          "rm",
          "-f",
          id.startsWith("container:") ? id.slice(10) : jobContainerName(id),
        ]
      : [runtime, "ps", "-a", "--filter", "name=pi-job-"];
  }
  return null;
}

/**
 * Issue #1293 (PR 6): the container an orphan's Remove names, `{ name, venue }`, as its host's runtime lists it (the
 * sandbox's own name on OpenShell), or null where the published id is a digest or names no venue: then only Remove all,
 * which the host lists itself, reaches it.
 */
export function orphanContainer(job) {
  const argv = orphanCommand(job);
  const venue = job.v ?? job.venue;
  if (!argv) return null;
  const name = argv[0] === "openshell" ? (argv[2] === "delete" ? argv[3] : null) : argv[1] === "rm" ? argv[3] : null;
  return typeof name === "string" && /^pi-job-[A-Za-z0-9._-]{1,121}$/.test(name) ? { name, venue } : null;
}

export const hostState = (v) => {
  const h = hostOf(v);
  // A registry read in part leaves this host's row as unread only where it did not reach it (`notRead`, issue #1062).
  const part = registryReadInPart(v.data?.snapshot);
  const unread = Boolean(v.data?.snapshot?.queue?.fleetDegraded) && !(part && h && h.notRead !== true);
  const skew = h ? hostSkewText(h) : null;
  const age = h ? beatAgeOf(h) : null;
  // A row the registry read in part did not reach has no beat of now (`beatAgeOf` null for it): not read, never late.
  const notRead = h?.notRead === true;
  const late = !notRead && (age === null || age > 60000);
  // A queue this host's jobs can be in that Valkey answered with an error (issue #1064): its own, or the shared one.
  // Said on the card of a host that has a row; a host with none has no queue this page can say is its own.
  const errored = h ? hostQueueErrorsOf(v.data?.snapshot, h.name) : [];
  if (
    h &&
    !late &&
    !h.noExpiry &&
    !h.jobsUnreadable &&
    !unread &&
    skew === null &&
    errored.length === 0 &&
    h.consumerHealth?.state === "healthy"
  )
    return html``;
  const doctor = doctorHostsOf(v.data?.snapshot).find(
    (row) => row.name === label(v),
  );
  // Issue #1062: over a registry read in part, a host with no row may be one whose row was not read. Issue #1036: the
  // read names the hosts it did not read, so this card says which case holds: this host's row, with its key and what
  // Valkey answered; a read that does not name them all; or neither, and then the host has gone (the card below).
  if (!h && partCaseOf(v) === "unread")
    return ui.card({
      tint: "attention",
      body: html`<div class="hd-state"><span class="tile tone-attention">${ui.icon("beat")}</span><div class="hd-state__t"><h2>Row not read</h2><p>${unreadHostText(v.data.snapshot, label(v))}</p></div></div>`,
    });
  if (!h && partCaseOf(v) === "unnamed")
    return ui.card({
      tint: "attention",
      body: html`<div class="hd-state"><span class="tile tone-attention">${ui.icon("beat")}</span><div class="hd-state__t"><h2>Host not known</h2><p>${REGISTRY_PART_TEXT} Nothing here says whether ${label(v)} is live, late or gone.</p></div></div>`,
    });
  if (!h && unreadOf(v))
    return ui.card({
      tint: "attention",
      body: html`<div class="hd-state"><span class="tile tone-attention">${ui.icon("beat")}</span><div class="hd-state__t"><h2>Host not known</h2><p>The hosts could not be read, so nothing here says whether ${label(v)} is live, late or gone. The next refresh tries again.</p></div></div>`,
    });
  return ui.card({
    tint: "attention",
    body: html`<div class="hd-state"><span class="tile tone-attention">${ui.icon("beat")}</span><div class="hd-state__t"><h2>${!h ? "Host has gone" : notRead ? "Row not read this time" : errored.length > 0 && !late && h.consumerHealth?.state === "healthy" ? "A queue of this host was not read" : late ? `Stale: no beat for ${age === null ? "an unknown time" : ageText(age)}` : ["failed", "stalled"].includes(h.consumerHealth?.state) ? "Queue consumer needs attention" : h.consumerHealth?.hold ? "This machine starts no new job" : "Host needs attention"}</h2><p>${consumerHealthText(h?.consumerHealth)}</p>${unread ? html`<p>${part ? unreadHostText(v.data.snapshot, label(v)) ?? registryPartText(v.data.snapshot) : REGISTRY_UNREAD_TEXT}</p>` : null}${errored.length > 0 ? html`<p>${queueErrorsLine(errored)}.</p>` : null}${h ? html`${late ? html`<p>Heartbeat late: ${age === null ? "age not known" : ageText(age)} (expected within 1m). The worker beats every 15s; routing stops after three missed beats. Jobs already in its own queue wait for it.${doctor && doctorStale(doctor) ? ` Doctor on ${h.name} is also ${ageText(doctor.ageMs)} old.` : ""}</p>` : null}${h.noExpiry ? html`<p>${HOST_NO_EXPIRY_TEXT}</p>` : null}${skew === null ? null : html`<p>${skew}</p>`}${h.jobsUnreadable ? html`<p>${JOBS_UNREAD_TEXT}</p>` : null}<p>${h.routes === false || h.routes === "false" ? "This host has no routing queue; it still takes shared jobs." : "This host takes its own routed jobs and shared jobs."}</p>` : gone}</div>${h && late && canAct(v) && h.routes !== false && h.routes !== "false" ? html`<div class="hd-state__a">${ui.actForm({ action: "queue-pause", hidden: [["queue", hostQueueName(h.name)]], label: `Pause ${hostQueueName(h.name)}`, kind: ["danger", "sm"] })}</div>` : null}</div>`,
  });
};

const sizeText = (size) =>
  size && Number.isFinite(size.memMiB) && Number.isFinite(size.cpuCenti)
    ? `${size.memMiB / 1024} GiB and ${size.cpuCenti / 100} cores`
    : "size not published";
/** Issue #1610: a waiting job's size. Which trigger queued it is not always known here, and a trigger may set its own size. */
const waitingSizeText = (job, snapshot) => `${sizeText(job.size ?? snapshot?.defaultSize)}${job.sizeUnsure === true ? ", or its automation's own" : ""}`;
/** Jobs on the host: the line for an active list that could not be read whole (issue #962), beside what was read. */
export const HOST_ACTIVE_UNREAD_TEXT = "The running jobs could not be read, so a job running on this host may be missing here.";

/**
 * What the Jobs card says where the fleet's active list is not whole, or null where nothing of THIS host's is missing
 * (issue #1036, `hostActiveGap`, the pill's rule for this page too): whose queue was not asked, for a host this
 * console never read; how many jobs its row names that are not drawn; or, where the row cannot vouch for the card,
 * the sentence as it was. It said "a job running on this host may be missing here" on every host's page while any
 * queue anywhere was not read or not asked, also on a host all of whose jobs were listed.
 */
function hostActiveText(s, name) {
  const gap = hostActiveGap(s, name);
  if (gap === null) return null;
  // A host this console never read: its own queue was asked by no read. Said as that, never as jobs that "could not
  // be read".
  if (gap.kind === "unasked") return unaskedQueuesText(s);
  if (gap.kind === "unknown") return HOST_ACTIVE_UNREAD_TEXT;
  return `${name} says it runs ${gap.missing === 1 ? "1 job that is" : `${gap.missing} jobs that are`} not listed here: the running jobs could not be read whole.`;
}
export const hostJobs = card("Jobs on the host", (h, v) => {
  const s = v.data?.snapshot ?? {};
  const active = (s.active ?? []).filter((j) => j.host === label(v));
  const waiting = (s.waiting?.rows ?? []).filter(
    (j) => j.host === label(v) || j.queue === hostQueueName(label(v)),
  );
  // A job of this host waits in its own queue or in the shared one (a queue with no host in its name).
  const ofHost = hostQueueOf(label(v));
  const floor = waitingFloor(s.waiting, ofHost);
  const pausedUnread = waitingPausedUnread(s.waiting, ofHost);
  const activeText = hostActiveText(v.data?.snapshot ?? null, label(v));
  // Issue #1567: its queue counts such a job as running all the while; its host says that it waits.
  const waits = new Set(jobsOf(h).filter((j) => j.w === true).map((j) => j.id));
  const rows = active.map((j) => [
    html`${j.project ? ui.ptag(j.project) : "No project recorded"} ${runLink(j.jobId)}`,
    sizeText(j.size),
    j.startedAt ? ageText(v.now - j.startedAt) : "unknown",
    waits.has(j.jobId) ? html`${ui.badge("parked", "Waits for an answer")}<span class="reason">In its paused sandbox, with no slot.</span>` : ui.badge("running", "Running"),
    canAct(v)
      ? ui.actForm({
          action: "cancel-active",
          hidden: [["jobId", j.jobId]],
          label: "Cancel",
          kind: ["danger", "sm"],
        })
      : null,
  ]);
  for (const j of jobsOf(h).filter((j) => j.o))
    rows.push({
      mark: "attention",
      cells: [
        html`${j.p ? ui.ptag(j.p) : "No project recorded"} ${runLink(j.id)}`,
        sizeText({ memMiB: j.m, cpuCenti: j.c }),
        j.at ? ageText(Math.max(0, v.now - j.at)) : "not recorded",
        html`${ui.badge("attention", "Orphaned")}<span class="reason">${String(j.id).startsWith("sha256:") ? html`${digestOrphanObservation(j)}; it still holds ${sizeText({ memMiB: j.m, cpuCenti: j.c })}.` : String(j.id).startsWith("container:") ? html`Found left from before the worker started${j.s ? html` at ${clockHtml(j.s)}` : "; observation time was not published"}; it still holds ${sizeText({ memMiB: j.m, cpuCenti: j.c })}.` : html`Cancelled${j.s ? html` at ${clockHtml(j.s)}` : ""}; its container's stop did not take, so it still holds ${sizeText({ memMiB: j.m, cpuCenti: j.c })}.`}</span>`,
        v.role === "operator"
          ? ui.btn({
              label: "Free the slot",
              href: `${`/fleet/host?${new URLSearchParams({ name: label(v) })}`}#p-hostsandboxes`,
              kind: ["danger", "sm"],
            })
          : null,
      ],
    });
  for (const j of waiting)
    rows.push([
      html`${j.project ? ui.ptag(j.project) : "No project recorded"} ${runLink(j.jobId)}`,
      waitingSizeText(j, s),
      Number.isFinite(j.queuedAt)
        ? ageText(Math.max(0, v.now - j.queuedAt))
        : "not recorded",
      j.why === "host-budget"
        ? html`${ui.badge("idle", "Waits for the budget")}<span class="reason">${budgetShortText(j)}. Asks again about every 9 seconds and keeps its place.</span>`
        // A row whose queue's paused flag was not read (issue #1036) recorded no reason; what is not known is the flag.
        // Issue #1298: the worker's own sentence (wait-words.mjs), never its raw reason token.
        : waitPartsHtml(waitWhy(j)),
      canAct(v) &&
      j.attemptsMade === 0 &&
      j.stalled === 0 &&
      !j.recovery &&
      !j.schedulerNext
        ? ui.actForm({
            action: "cancel-queued",
            hidden: [
              ["jobId", j.jobId],
              ["queue", j.queue],
            ],
            label: "Cancel",
            kind: ["danger", "sm"],
          })
        : null,
    ]);
  return html`${ui.tbl({
    label: "Jobs on the host",
    stack: true,
    heads: ["Project and job", "Size", "How long", "State", "Action"],
    rows,
    empty: v.data?.snapshot ? "No running, orphaned or waiting job was read for this host." : "Not known: the jobs on this host could not be read.",
  })}${
    activeText === null ? null : html`<p>${activeText}</p>`
  }${
    h?.jobsUnreadable
      ? html`<p>The host's running-job list is unreadable.</p>`
      : null
  }${
    h?.jobsMore
      ? html`<p>${h.jobsMore} more running jobs were not listed.</p>`
      : null
  }${
    !v.data?.snapshot
      ? null
      : !s.waiting || s.waiting.unreachable
      ? html`<p>Waiting jobs could not be read.</p>`
      // Why the rows are a floor, for the two queues this card reads (issue #1037: `truncated` alone was looked at,
      // so a set of queues that may be short drew the rows as whole), and a paused flag of theirs that was not read.
      : html`${floor === null ? null : html`<p>${floor.text}</p>`}${pausedUnread === null ? null : html`<p>${pausedUnread.text}</p>`}`
  }`;
});

export const hostSandboxes = card("Sandboxes left on the host", (h, v) => {
  if (!h) return goneOf(v);
  const orphans = jobsOf(h).filter((j) => j.o);
  const sandboxes = Array.isArray(h.sandboxes) ? h.sandboxes : [];
  const sandboxesKnown = Array.isArray(h.sandboxes);
  return html`${orphans.map((j) => {
    const argv = orphanCommand(j);
    const named = orphanContainer(j);
    return html`<div class="card card--tint tone-attention"> <h3>Orphaned hold ${j.id}</h3> <p> ${String(j.id).startsWith("sha256:") ? digestOrphanObservation(j) : String(j.id).startsWith("container:") ? html`Found left from before the worker started${j.s ? html` at ${clockHtml(j.s)}` : "; observation time was not published"}` : html`Its stop did not take ${j.s ? html`at ${clockHtml(j.s)}` : "at an unpublished time"}`}; it still holds ${j.m ?? "unknown"} MiB and ${j.c === undefined || j.c === null ? "unknown" : Number(j.c) / 100} cores. </p> ${
      !argv
        ? html`<p> The venue was not published, so the console cannot name its container or runtime. Remove all below removes every leftover ${label(v)}'s runtime lists. </p>`
        : named
          ? v.role === "operator"
            ? hostOperation(v, { action: "host-leftover-remove", host: label(v), label: `Remove ${named.name}`, icon: "cancel", kind: ["danger", "sm"], argv, hidden: [["name", named.name]], cls: "hd-p" })
            : html`<p class="note"> An operator can remove it from this page; the host budget gives the room back within seconds once its runtime says the container is gone. </p>`
          : html`<p> The published id is a digest, so this page cannot name its container. Remove all below removes every leftover ${label(v)}'s runtime lists. </p>${v.role === "operator" ? ui.fallback([argv], { host: `On ${label(v)}, as the worker's account: it lists the job containers there.` }) : null}`
    } </div>`;
  })}${
    orphans.length
      ? html`<p> The host budget gives the room back within 5 seconds once its runtime says the container is gone. </p>${v.role === "operator" ? hostOperation(v, { action: "host-leftover-remove", host: label(v), label: "Remove all leftovers", icon: "cancel", kind: ["danger", "sm"], hidden: [["all", "1"]], cls: "hd-p" }) : null}`
      : html`<p>No orphan container was published.</p>`
  }${ui.tbl({
    label: "Retained workspaces",
    stack: true,
    heads: ["Run", VENUE_LABEL, "Kept until", "Pin", "Open on the host"],
    rows: sandboxes.map((x) => {
      const id = x.id ?? x.jobId;
      const venue = x.v ?? x.venue;
      const until = x.until;
      const shell = venue === "local" || venue === "podman";
      return [
        runLink(id),
        venue,
        until ? exactTimeHtml(until) : "not published",
        (x.pin ?? x.pinned) ? "Pinned" : "Not pinned",
        !shell
          ? "This venue has no sandbox shell: pi-dispatch sandbox cannot reopen its runs."
          : typeof id === "string" && !id.startsWith("sha256:")
            ? v.role === "operator" && !(until && until <= v.now) ? sandboxLinks({ id, host: h.name, config: v.data?.sandboxHosts, unread: v.data?.sandboxHostsUnread === true }) : v.role === "operator" ? pinFirst(v, h.name, id) : viewerOpens(v)
            : "The published id is a digest; identify the run on this host.",
      ];
    }),
    empty: sandboxesKnown
      ? "No retained workspace was published."
      : "The retained workspace list is unreadable or was not published by this worker.",
  })}${
    h.sandboxesMore > 0
      ? html`<p>${h.sandboxesMore} more retained workspaces.</p>`
      : null
  } <p> ${
    h.sandboxRetentionHours === 0
      ? "Workspace retention is off on this host."
      : `Retention window: ${h.sandboxRetentionHours ?? "not published"} hours (24 by default).`
  } Each workspace holds the run's clone, prompt.md and event.json (issue text). Open shells are listed on the operator’s Sandboxes tab from the terminal’s live registration. </p> ${
    v.role === "operator"
      ? html`<a class="link" href="/runs/sandboxes">Open Sandboxes</a>${ui.fallback([["pi-dispatch", "sandbox", "--list"]], { host: h.name })}${sandboxHostEditor(v, h.name)}`
      : null
  }`;
});

/** Hatched room belongs to an orphan, so it is neither free nor another running job's promise. */
const budgetMeter = (h, key, usedKey, title, divisor) => {
  const total = num(h[key]);
  const used = num(h[usedKey]);
  const complete =
    Array.isArray(h.jobs) && h.jobsMore === 0 && !h.jobsUnreadable;
  const held = complete
    ? jobsOf(h)
        .filter((j) => j.o)
        .reduce(
          (n, j) => n + Number(j[key === "budgetMemMiB" ? "m" : "c"] ?? 0),
          0,
        )
    : null;
  if (total === null || total <= 0 || used === null)
    return html`<p>${title}: ${h[key] === "off" ? "off (no budget)" : "budget not known yet or unreadable"}.</p>`;
  const solid = Math.max(
    0,
    Math.min(100, ((used - (held ?? 0)) / total) * 100),
  );
  const hatch =
    held === null
      ? 0
      : Math.max(0, Math.min(100 - solid, (held / total) * 100));
  const n = (value) => ui.svgNum(value, 0, 100);
  return html`<div class="hd-bud"><span class="hd-bud__l">${title}</span><svg class="hd-bud__bar" height="14" role="meter" aria-label="${title}: ${used / divisor} used of ${total / divisor}; ${held === null ? "orphan split not known" : `${held / divisor} held by orphans`}" aria-valuenow="${n(Math.min(100, (used / total) * 100))}" aria-valuemin="0" aria-valuemax="100"><rect class="hd-bed" width="100%" height="14" rx="7"/><rect class="hd-used" width="${n(solid)}%" height="14" rx="7"/>${held === null ? null : html`<rect class="hd-held" x="${n(solid)}%" width="${n(hatch)}%" height="14" fill="url(#hatch)"/><line class="hd-sep" x1="${n(solid)}%" x2="${n(solid)}%" y1="0" y2="14"/>`}</svg><span class="hd-bud__v"><b>${used / divisor}</b> of ${total / divisor} ${divisor === 1024 ? "GiB" : "cores"}</span></div><span class="sr">${held === null ? "The orphan budget split is not known because the job inventory is incomplete." : `${held / divisor} held by orphans; ${Math.max(0, total - used) / divisor} free.`}</span>`;
};
const budgetLegend = () =>
  html`<div class="hd-key"><span><i class="hd-k hd-k--used"></i>promised to running jobs</span><span><i class="hd-k hd-k--held"></i>held by an orphaned container</span><span><i class="hd-k"></i>free</span></div>`;

export function budgetOriginText(origin) {
  if (!origin) return "Not published by this worker";
  const figure = (n, scale) =>
    n === null || n === undefined ? "unknown" : Number(n) / scale;
  const dimension = (mode, total, reserve, scale, unit) =>
    mode === "off"
      ? `${unit} budget off`
      : mode === "auto"
        ? `${unit} auto: the machine's ${figure(total, scale)} less a ${figure(reserve, scale)} reserve`
        : mode === "value"
          ? `${unit} explicitly set`
          : `${unit} origin not published`;
  return `${dimension(origin.memMode, origin.memTotalMiB, origin.memReserveMiB, 1024, "GiB")}; ${dimension(origin.cpuMode, origin.cpuTotalCenti, origin.cpuReserveCenti, 100, "cores")}`;
}

const CPU_RESERVE_TEXT = {
  held: "Every job runs under pidispatch.slice, whose quota is the CPU budget.",
  "no-parent":
    "The runtime has no parent cgroup in which the worker can hold the CPU reserve.",
  unmanaged: "This venue does not manage a shared CPU reserve for its jobs.",
  "budget-unknown":
    "The CPU budget is not known yet, so its reserve cannot be checked.",
  unreadable: "The runtime's CPU reserve could not be read.",
  unset: "No CPU quota is set on the parent slice, so the reserve is not held.",
  differs:
    "The parent slice's CPU quota differs from this worker's CPU budget.",
};
const cpuReserveText = (rows) =>
  !Array.isArray(rows)
    ? "Not published"
    : rows.length === 0
      ? "No CPU reserve was published for a venue."
      : html`${rows.map((r) => html`<p><span class="code">${r.venue}</span>: <b>${r.status}</b>. ${CPU_RESERVE_TEXT[r.status] ?? "This console has no explanation for this reserve state."}${r.wantCenti !== null && r.wantCenti !== undefined ? ` Wanted ${r.wantCenti / 100} cores.` : ""}${r.quotaCenti !== null && r.quotaCenti !== undefined ? ` Observed quota ${r.quotaCenti / 100} cores.` : ""}</p>`)}`;
const seedText = (value) =>
  value === "listed"
    ? "Listed: the worker counted the job containers left from before it started."
    : typeof value === "string" && value.startsWith("unlisted:")
      ? `Not listed on ${value.slice(9)}: this host admits no new job on those venues until their old containers can be counted.`
      : "The old-container listing was not published.";

export const hostBudget = card("Slots and budget", (h, v) => {
  if (!h) return goneOf(v);
  const orphans = jobsOf(h).filter((j) => j.o).length;
  // Issue #1567: a job whose sandbox waits for an answer gave its slot back, and keeps its memory in the budget (`slotsOf`).
  const waits = jobsOf(h).filter((j) => j.w === true).length;
  const running = jobsOf(h).length - orphans - waits;
  const slots = num(h.concurrency);
  const projects = [
    ...new Set(
      [
        ...jobsOf(h).map((j) => j.p),
        ...(v.data?.snapshot?.waiting?.rows ?? [])
          .filter((j) => j.host === h.name)
          .map((j) => j.project),
      ].filter(Boolean),
    ),
  ];
  const rules = projects.map((id) => ({
    id,
    ...projectBudgetRow(v.data?.snapshot?.scopedLimits?.limits ?? [], id),
  }));
  const jobsKnown =
    !h.jobsUnreadable &&
    Array.isArray(h.jobs) &&
    h.jobsMore === 0 &&
    slots !== null &&
    slots > 0 &&
    beatAgeOf(h) !== null &&
    beatAgeOf(h) <= 60000;
  const readable = !h.jobsUnreadable && Array.isArray(h.jobs);
  const complete = readable && h.jobsMore === 0;
  // Why the slots are not drawn, by its cause (issue #988). One sentence said "this host is late or its running-job
  // list was not read whole" of a healthy host whose slot count the page did not hold, which is all an agent's copy
  // of a row lacks: neither was so.
  const late = beatAgeOf(h) === null || beatAgeOf(h) > 60000;
  const slotsUnknownWhy = !complete ? "its running-job list was not published whole." : late ? "this host is late." : "its slot count is not known here.";
  const occupied = complete
    ? `${jobsKnown ? "" : "Last published: "}${running + orphans} of ${slots ?? "unknown"} slots taken: ${running} running, ${orphans} held by orphaned containers.`
    : readable && running + orphans > 0
      ? `At least ${running + orphans} occupied ${running + orphans === 1 ? "slot is" : "slots are"} listed: ${running} running, ${orphans} held by orphaned containers. The whole occupied count is not known.`
      : "The occupied slot count is not known: the host's job list was not published whole.";
  return html`<div class="hd-slots hd-sls">${
    jobsKnown
      ? ui.slots({
          run: running,
          hold: orphans,
          free: Math.max(0, slots - running - orphans),
        })
      : html`<p> Free slots are not known: ${slotsUnknownWhy} </p>`
  } <p> ${occupied}${waits > 0 ? ` ${waits} more ${waits === 1 ? "waits" : "wait"} for an answer in a paused sandbox and ${waits === 1 ? "holds" : "hold"} none.` : null} PI_CONCURRENCY ${slots ?? "unknown"}. </p></div> ${budgetMeter(
    h,
    "budgetMemMiB",
    "usedMemMiB",
    "Memory",
    1024,
  )}${budgetMeter(
    h,
    "budgetCpuCenti",
    "usedCpuCenti",
    "CPU",
    100,
  )}${budgetLegend()}${ui.facts(
    [
      ["Budget origin", budgetOriginText(h.budgetFrom)],
      [
        "Waiting for it",
        html`<b>${h.waiters ?? "not published"}</b> jobs. ${(v.data?.snapshot?.waiting?.rows ?? []).filter((job) => job.host === h.name && job.why === "host-budget").map((job) => html`<p>${runLink(job.jobId)}${job.project ? html` ${ui.ptag(job.project)}` : null}, ${waitingSizeText(job, v.data?.snapshot)}. ${budgetShortText(job)}.</p>`)}`,
      ],
      [
        "Room for oldest waiter",
        `${h.heldMemMiB ?? "unknown"} MiB and ${h.heldCpuCenti === undefined || h.heldCpuCenti === null ? "unknown" : Number(h.heldCpuCenti) / 100} cores`,
      ],
      ["CPU reserve", cpuReserveText(h.cpuReserve)],
      ["Old containers", seedText(h.budgetSeed)],
      // Issue #1136: what the host's residents reserve, already off the budget above; only where its worker publishes it.
      // Issue #1292: the fleet chat, where it runs on this host, marked as the fleet chat.
      ...(hostResidentsFact(h, v) === null ? [] : [["Residents", hostResidentsFact(h, v)]]),
    ],
    { cols: 1 },
  )} <p class="note"> A host admits no job on a venue whose old containers it could not list. Project hostShare and minJobs rules still apply. ${rules.map((r) => `${r.id}: hostShare ${r.hostShare === null ? "unlimited" : `${r.hostShare}%`}, minJobs ${r.minJobs}`).join("; ") || "No project rules apply to the jobs read on this host."} </p>`;
});

/** The capacity card with no facts to draw: a read that showed no history for the host, or a read that failed. */
export const HOST_CAPACITY_WORDS = Object.freeze({ none: "No capacity history here for this host.", unread: "The host's capacity history could not be read." });

/** Capacity uses the same seven-day fold as Spend; only geometry is drawn here. */
export const hostCapacity = card("Last 7 days", (_h, v) => {
  const cap = v.data?.hostCapacity;
  const host = cap?.hosts?.[0];
  // A report that names no such host (issue #962) says the host has no history kept only where the registry and the
  // fleet's mirror both answered (`sourcesRead`, the reader's own word). In an outage the report still arrives, built
  // from this host's files alone, and names no other host either: that one could not be read.
  const noHistory = cap !== null && typeof cap === "object" && !cap.unreachable && cap.sourcesRead === true && Array.isArray(cap.hosts) && cap.hosts.length === 0;
  const facts = host?.facts;
  const windowMs = Number(cap?.window?.toMs) - Number(cap?.window?.fromMs);
  const buckets = Array.isArray(host?.buckets) ? host.buckets : [];
  const validChart =
    host &&
    Number.isFinite(windowMs) &&
    windowMs > 0 &&
    Number(cap.window.bucketMs) > 0 &&
    buckets.length > 0;
  const percent = (ms) =>
    `${Math.round(Math.max(0, Math.min(1, ms / windowMs)) * 100)}%`;
  const covered = buckets.reduce(
    (total, b) => total + Math.max(0, Number(b.coveredMs) || 0),
    0,
  );
  const busy = buckets.reduce(
    (total, b) => total + Math.max(0, Number(b.busyMs) || 0),
    0,
  );
  const wait95 = /p95\s+([^,(]+)/.exec(facts?.wait ?? "")?.[1]?.trim();
  const wait50 = /p50\s+([^,(]+)/.exec(facts?.wait ?? "")?.[1]?.trim();
  const kpis = facts
    ? html`<div class="hd-kpis">${[
        [validChart ? percent(busy) : facts.busy, "busy in the full window"],
        [
          validChart ? percent(Math.max(0, covered - busy)) : facts.idle,
          "idle in the full window",
        ],
        [
          validChart
            ? percent(Math.max(0, windowMs - covered))
            : (facts.missing ?? "not known"),
          "no history",
        ],
        [
          facts.avg,
          `of ${facts.slots ?? "unknown"} slots on average, peak ${facts.peak}; where history is known`,
        ],
        [facts.full ?? "not known", "of the covered time full"],
        [
          wait95 ?? "not recorded",
          `wait for a slot, p95${wait50 ? ` (p50 ${wait50})` : ""}`,
        ],
      ].map(
        ([value, title]) =>
          html`<div><b>${value}</b><span>${title}</span></div>`,
      )}</div>`
    : html`<p>${host?.notShared ?? (host?.empty || noHistory ? HOST_CAPACITY_WORDS.none : HOST_CAPACITY_WORDS.unread)}</p>`;
  let graph = null;
  if (validChart) {
    const max = Math.max(
      1,
      Number(host.slots) || 0,
      ...buckets.map((b) => Number(b.peak) || 0),
    );
    const x = (at) =>
      32 +
      Math.max(0, Math.min(600, ((at - cap.window.fromMs) / windowMs) * 600));
    const y = (count) => 122 - Math.max(0, Math.min(98, (count / max) * 98));
    const n = (value) => ui.svgNum(value, 0, 640);
    const dates = Array.from(
      { length: 7 },
      (_, day) => cap.window.fromMs + ((day + 0.5) * windowMs) / 7,
    );
    graph = html`<svg class="hd-chart" viewBox="0 0 640 158" role="img" aria-label="${label(v)} over the last seven days: jobs at once on average, peak ticks, slot ceiling and no-history time"><defs><pattern id="host-cap-nodata" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect class="hd-nd-bg" width="6" height="6"/><rect class="hd-nd-ln" width="2" height="6"/></pattern></defs><rect x="32" y="24" width="600" height="98" fill="url(#host-cap-nodata)"/>${[0, max / 2, max].map((level) => html`<line class="hd-axis" x1="32" x2="632" y1="${n(y(level))}" y2="${n(y(level))}"/><text class="hd-tick" x="26" y="${n(y(level) + 4)}" text-anchor="end">${Number(level.toFixed(1))}</text>`)}${buckets.map(
      (b) => {
        const duration = Math.max(
          0,
          Math.min(cap.window.bucketMs, cap.window.toMs - b.fromMs),
        );
        const known = Math.max(0, Math.min(duration, Number(b.coveredMs) || 0));
        const knownStart = b.fromMs + duration - known;
        const left = x(knownStart);
        const width = Math.max(0, x(b.fromMs + duration) - left);
        if (known === 0)
          return html`<g><title>${timeText(b.fromMs)}: no history, neither busy nor idle</title></g>`;
        const average = Math.max(0, (Number(b.avgMilli) || 0) / 1000);
        return html`<g><title>${timeText(b.fromMs)}: average ${average}, peak ${b.peak ?? "unknown"}; coverage begins ${timeText(knownStart)}</title><rect x="${n(left)}" y="24" width="${n(width)}" height="98" fill="var(--surface)"/><rect class="hd-bar" x="${n(left + 0.25)}" y="${n(y(average))}" width="${n(Math.max(0, width - 0.5))}" height="${n(122 - y(average))}" rx="1"/>${Number(b.peak) > 0 ? html`<line class="hd-peak" x1="${n(left)}" x2="${n(left + width)}" y1="${n(y(Number(b.peak)))}" y2="${n(y(Number(b.peak)))}"/>` : null}</g>`;
      },
    )}${host.slots !== null && host.slots !== undefined ? html`<line class="hd-slotline" x1="32" x2="632" y1="${n(y(Number(host.slots)))}" y2="${n(y(Number(host.slots)))}"/><text class="hd-tick" x="632" y="${n(Math.max(12, y(Number(host.slots)) - 6))}" text-anchor="end">${host.slots} slots</text>` : null}<line class="hd-axis" x1="32" x2="632" y1="122" y2="122"/>${dates.map((at) => html`<text class="hd-tick" x="${n(x(at))}" y="143" text-anchor="middle">${new Date(at).toISOString().slice(5, 10)}</text>`)}</svg><div class="hd-key"><span><i class="hd-k hd-k--bar"></i>jobs at once, on average</span><span><i class="hd-k hd-k--peak"></i>the most at once</span><span><i class="hd-k hd-k--slot"></i>slots</span><span><i class="hd-k hd-k--nd"></i>no history: neither busy nor idle</span></div>`;
  }
  return html`${kpis}${graph}${
    facts
      ? ui.facts(
          [
            [
              "Promised",
              `${facts.memory ?? "memory not recorded"}; ${facts.cpu ?? "CPU not recorded"}`,
            ],
            ["CPU used", facts.cpuUsed ?? "not recorded"],
            ["By run time", facts.projects?.join(", ") || "none recorded"],
          ],
          { cols: 1 },
        )
      : null
  }<ul class="mini-list hd-cav"><li class="tone-attention">${ui.icon("attention", { size: "sm" })}<span>Jobs only: a machine busy with other work reads as idle. This seven-day report is read on page load, never on a live tick.</span></li>${cap?.truncated || host?.truncated ? html`<li>${ui.icon("info", { size: "sm" })}<span>Capacity history was truncated; earlier time is no history.</span></li>` : null}${(cap?.coverage ?? []).map((line) => html`<li>${ui.icon("info", { size: "sm" })}<span>${line}</span></li>`)}${(host?.caveats ?? []).map((line) => html`<li>${ui.icon("info", { size: "sm" })}<span>${line}</span></li>`)}</ul>${host?.notes ? html`<p class="note">${host.notes}</p>` : null}${v.role === "operator" ? ui.fallback([["pi-dispatch", "capacity", "--host", label(v), "--since", "7d"]], { host: `The same report from a host's terminal, where --since takes a window other than these seven days.` }) : null}`;
});
const timeText = (ms) =>
  Number.isFinite(ms) && ms >= 0 && ms <= 253402300799999
    ? new Date(ms).toISOString().slice(0, 16)
    : "unknown";

/** Issue #1321: the row's labels, and its profiles alone: a venue it runs has its own row here. */
const labelsOf = (h) => (Array.isArray(h.caps) ? h.caps : []).filter((cap) => cap.startsWith("l:")).map((cap) => cap.slice(2));
const profilesOf = (h) => (Array.isArray(h.caps) ? h.caps : []).filter((cap) => cap.startsWith("s:") || cap.startsWith("w:"));
export const hostRow = card("Registry row", (h, v) =>
  h
    ? html`${ui.facts(
        [
          // Issue #1321: what a person wrote about this machine and the labels it holds, each only where there is one.
          ...(hostDescriptionOf(v, h.name) === null ? [] : [["Description", hostDescriptionOf(v, h.name)]]),
          ...(labelsOf(h).length === 0 ? [] : [["Labels", html`${labelsOf(h).map((label) => html`<span class="code">${label}</span> `)}<span class="note">An automation that asks for a label runs only on a host that holds it.</span>`]]),
          [
            "Worker",
            html`<b>${h.version ?? "not published"}</b>${h.startedAt ? html`, started ${timeHtml(Number(h.startedAt))}` : null}<span class="note">pid ${h.pid ?? "not published"}</span>`,
          ],
          [
            "Job image",
            html`<span class="code hd-image">${h.image ?? "not published"}</span>`,
          ],
          [
            "Image digest",
            html`<span class="code" title="${h.imageDigest ?? "not published"}">${typeof h.imageDigest === "string" && h.imageDigest.length > 32 ? `${h.imageDigest.slice(0, 19)}…${h.imageDigest.slice(-8)}` : (h.imageDigest ?? "not published")}</span>. ${!h.imageDigest || (v.data?.snapshot?.hostBudgets ?? []).some((peer) => !peer.imageDigest) ? "Image digest comparison is not known until every live host publishes one." : (v.data?.snapshot?.hostBudgets ?? []).every((peer) => peer.imageDigest === h.imageDigest) ? "Every live host has the same image digest." : "Live hosts have different image digests."}`,
          ],
          ["Queue consumers", html`<p>${consumerHealthText(h.consumerHealth)}</p>${(h.consumerHealth?.rows ?? []).map((c) => html`<p>${c.role}: ${c.verdict}. Last fetch: ${c.lastFetchAt === null ? "not observed" : timeHtml(c.lastFetchAt)}. Last job taken: ${c.lastTakenAt === null ? "none observed" : timeHtml(c.lastTakenAt)}.</p>`)}`],
          ["pi version", h.piVersion],
          [
            "Time zone",
            html`${h.tz ?? h.timezone ?? "not published"}${
              h.tz || h.timezone
                ? (v.data?.snapshot?.hostBudgets ?? []).every(
                    (peer) =>
                      (peer.tz ?? peer.timezone) === (h.tz ?? h.timezone),
                  )
                  ? ". Every live host has the same time zone."
                  : ". Live hosts have different time zones."
                : ""
            }`,
          ],
          [
            "Queues",
            h.routes === false || h.routes === "false"
              ? "pi-jobs (shared queue only)"
              : `pi-jobs, ${hostQueueName(h.name)}`,
          ],
          [
            "Venues and floor",
            h.backends
              ? `${h.backends.blessed.join(", ")} (default ${h.backends.default}); floor: ${
                  Object.entries(h.backends.floor ?? {})
                    .map(([key, word]) => `${key}=${word}`)
                    .join(", ") || "none"
                }`
              : "not published",
          ],
          [
            "Profiles",
            html`${profilesOf(h).length ? profilesOf(h).map((cap) => html`<span>${cap.startsWith("s:") ? "secret" : cap.startsWith("w:") ? "wait" : "profile"} <span class="code">${cap.slice(2)}</span></span>`) : "No profiles published"}<span class="note">Jobs that need these profiles are routed to this host.</span>`,
          ],
          [
            "Matches the fleet",
            html`<div class="hd-fp">${["fpCron", "fpUsd", "fpProjects", "fpEnvelope"].every((key) => h[key] && (v.data?.snapshot?.hostBudgets ?? []).every((peer) => peer[key] === h[key])) ? ui.chip("all four match", { status: "ok", icon: "done" }) : ui.chip("compare fingerprints", { status: "attention", icon: "attention" })}<span class="muted">triggers, dollar caps, projects, envelope</span></div><details><summary>Fingerprints</summary>${[
              ["triggers", "fpCron"],
              ["dollar caps", "fpUsd"],
              ["projects", "fpProjects"],
              ["envelope", "fpEnvelope"],
            ].map(
              ([title, key]) =>
                html`<p>${title}: <span class="code">${h[key] ?? "not published"}</span>${h[key] ? ((v.data?.snapshot?.hostBudgets ?? []).some((peer) => !peer[key]) ? " (comparison not known until every live host publishes it)" : (v.data?.snapshot?.hostBudgets ?? []).every((peer) => peer[key] === h[key]) ? " (matches every live host)" : " (differs across live hosts)") : ""}</p>`,
            )}</details>`,
          ],
        ],
        { cols: 1 },
      )} <p> ${h.notRead === true ? "Last beat not read this time: the host registry was read in part." : `Last beat ${ageText(beatAgeOf(h))} ago.`} Every 15s. The row expires after 90s without one. </p> ${
        h.noExpiry
          ? html`<p class="warn"> This row has no expiry and may outlive its host. </p>`
          : null
      }`
    : html`${goneOf(v)}${
        v.data?.hostHistory?.records?.length
          ? html`<p> Last seen ${(() => {
              const record = v.data.hostHistory.records[0];
              const at = Date.parse(record.endedAt ?? record.startedAt ?? "");
              return Number.isFinite(at)
                ? timeHtml(at)
                : "at an unrecorded time";
            })()} in ${v.data.hostHistory.records.length} retained run records. </p>`
          : hostHistoryUnread(v.data?.hostHistory)
            ? html`<p>This host's run records could not be read.</p>`
            : html`<p>No retained run record names this host.</p>`
      }`,
);

export const hostDoctor = (v) => {
  const s = v.data?.snapshot ?? {};
  const d = doctorHostsOf(s).find((row) => row.name === label(v));
  const checks = Array.isArray(d?.checks) ? d.checks : [];
  const sections =
    d && !d.unreadable
      ? html`<p class="sect-h">Sections <span class="faint">· ${DOCTOR_SECTIONS.filter((section) => checks.some((c) => c.id?.startsWith(`${section}.`))).length} ran</span></p><ul class="hd-secs">${DOCTOR_SECTIONS.map(
          (section) => {
            const found = checks.filter((c) => c.id?.startsWith(`${section}.`));
            const fails = found.filter((c) => c.level === "fail").length;
            const warns = found.filter((c) => c.level === "warn").length;
            const state = fails
              ? "failing"
              : warns
                ? "warning"
                : found.length
                  ? "passing"
                  : "not run on this host";
            return html`<li class="hd-sec${fails ? " tone-failed" : warns ? " tone-attention" : found.length ? "" : " hd-sec--off"}" aria-label="${section}: ${state}">${ui.icon(fails ? "failed" : warns ? "attention" : found.length ? "done" : "minus", { size: "sm" })}${section}${fails || warns ? html`<b>${[fails ? `${fails} failing` : null, warns ? `${warns} warning` : null].filter(Boolean).join(", ")}</b>` : null}</li>`;
          },
        )}</ul><p class="hd-seckey"><span>${ui.icon("done", { size: "sm" })}every check passed</span><span>${ui.icon("failed", { size: "sm" })}a check fails or warns</span><span>${ui.icon("minus", { size: "sm" })}not run on this host</span></p>`
      : null;
  const problems = d ? doctorProblems(d) : [];
  const hidden =
    Math.max(0, problems.length - DOCTOR_CHECKS_SHOWN) + Number(d?.more ?? 0);
  // A doctor read that failed, or no snapshot, is not a host that published no result.
  const doctorUnread = !v.data?.snapshot || Boolean(s.doctor?.unreachable);
  const state = !d && doctorUnread
    ? html`<p>Not known: the doctor results could not be read. The next refresh tries again.</p>`
    : !d
    ? html`<p>No doctor result published by this host. Run doctor on this host to publish its result.</p>`
    : d.unreadable
      ? html`<p>Its published result cannot be read (a worker of another version may have written it).</p>`
      : html`<p class="hd-docline tinted ${d.counts?.fail ? "tone-failed" : d.counts?.warn ? "tone-attention" : "tone-ok"}">${ui.icon(d.counts?.fail ? "failed" : d.counts?.warn ? "attention" : "done", { size: "sm" })}<span>Doctor ran ${timeHtml(d.at, v.now)}${d.version ? ` (version ${d.version})` : ""}, ${doctorByText(d)}: ${doctorCountsText(d)}.${d.openshell ? " The openshell venue was judged." : ""}</span></p>${doctorStale(d) ? ui.banner({ status: "attention", icon: "clock", sm: true, title: `Stale: older than two of this host's doctor runs (every ${d.every}h)`, body: `So it may no longer describe the host. Run doctor on ${label(v)} to publish a fresh result.` }) : null}${d.workerRun && !d.by?.worker ? html`<p>It replaced the worker's own run${d.workerRun.uid !== undefined ? ` (uid ${d.workerRun.uid})` : ""}, so it shows another account's view of the host.</p>` : null}`;
  const problemsHtml =
    d && !d.unreadable
      ? html`<p class="sect-h">Failing first, then warnings</p>${problems.length ? html`<ul class="fl-chks">${problems.slice(0, DOCTOR_CHECKS_SHOWN).map((c) => html`<li class="fl-chk"><span class="badge tone-${c.level === "fail" ? "failed" : "attention"}">${ui.icon(c.level === "fail" ? "failed" : "attention", { size: "sm" })}${c.level === "fail" ? "Failing" : "Warning"}</span><span class="code">${c.id}</span><span class="fl-chk__said">${c.label}</span><span class="fl-chk__fix"><b>Fix:</b> ${c.fix}</span></li>`)}</ul>` : html`<p>Every check passed.</p>`}${hidden ? html`<p>${hidden} more not shown here; doctor on this host prints them all.</p>` : null}`
      : null;
  return ui.card({
    title: "Doctor",
    sub: "visible to viewers; paths and secrets redacted at the source",
    body: html`${state}${sections}${problemsHtml}${v.role === "operator" ? html`${doctorAskedLine(v, v.query?.name, d && !d.unreadable ? d.at : null)}${hostOperation(v, { action: "host-doctor", host: v.query?.name, label: "Run doctor", icon: "rerun", argv: ["pi-dispatch", "doctor"], cls: "hd-p" })}` : html`<p>Run doctor on this host to inspect its checks.</p>`}`,
  });
};

/**
 * Issue #1293 (`INT-HOST-REQUESTS`): what a person can ask this host's worker to do from here, each a preview and a
 * Confirm the host itself plans: restart the worker (once its jobs finish, by a deadline, or now), and start its egress
 * proxy. The settings line first, where the worker runs older settings than its `.env` says (`restartNeeded`: names
 * only, never a value), with the restart it needs right below. A restart this console saw asked and the worker has not
 * come back from (its start time unchanged) is said too.
 */
export const RESTART_DEADLINE_DEFAULT_MIN = 30;
export const hostOperations = (v) => {
  const h = hostOf(v);
  const name = v.query?.name;
  if (!h || typeof name !== "string") return null;
  const names = restartNeededOf(h);
  const older = names.length > 0 ? html`<p class="hd-p tinted tone-attention">${ui.icon("attention", { size: "sm" })}<span>Runs with older settings: ${names.join(", ")}. The worker reads them when it starts, so a restart applies the file's values.</span></p>` : null;
  const asked = hostAskOf(v, name, "worker-restart");
  const back = asked && Number.isSafeInteger(asked.startedAt) && Number(h.startedAt) !== asked.startedAt;
  const restarting = asked && !back ? html`<p class="hd-p" role="status">${ui.icon("hourglass", { size: "sm" })} A restart was asked at ${exactTimeHtml(asked.at)}; the worker has not come back yet.</p>` : null;
  if (v.role !== "operator") return older ? ui.card({ title: "Host operations", sub: "what a person can ask this host's worker to do", body: older }) : null;
  const fields = html`${ui.field({ label: "When", id: "host-restart-mode", control: ui.select({ id: "host-restart-mode", name: "mode", options: [{ value: "drained", label: "Once its jobs finish" }, { value: "now", label: "Now, interrupting its jobs" }], value: "drained" }) })}${ui.field({ label: "Wait at most (minutes)", id: "host-restart-deadline", hint: "1 to 240. Past it the worker restarts anyway. Ignored for Now.", control: ui.input({ id: "host-restart-deadline", name: "deadlineMin", type: "number", value: String(RESTART_DEADLINE_DEFAULT_MIN), describedBy: "host-restart-deadline-hint" }) })}`;
  const restart = hostOperation(v, { action: "host-restart", host: name, label: "Preview the restart", icon: "rerun", argv: ["pi-dispatch", "service", "restart"], fields, cls: "hd-p" });
  const proxy = hostOperation(v, { action: "egress-start", host: name, label: "Start the egress proxy", icon: "running", argv: ["pi-dispatch", "up"], cls: "hd-p" });
  // PR 8: Upgrade, to this console's release where the host runs an older one, or to the release typed in.
  const offer = upgradeOfferOf(v, h);
  const runs = typeof h.version === "string" && h.version !== "" ? `Its worker runs pi-dispatch ${h.version}${offer ? `, older than this console's ${offer.to}` : ""}.` : "Its worker publishes no version.";
  const upgradeFields = ui.field({ label: "Release", id: "host-upgrade-version", hint: "One exact release, such as 5.7.0. Going back is only the Undo of an upgrade.", control: ui.input({ id: "host-upgrade-version", name: "version", value: offer?.to ?? "", describedBy: "host-upgrade-version-hint" }) });
  const upgrade = hostOperation(v, { action: "host-upgrade", host: name, label: "Preview the upgrade", icon: "rerun", fields: upgradeFields, commands: upgradeFold(offer?.to ?? "<version>"), cls: "hd-p" });
  return ui.card({
    title: "Host operations",
    sub: "what a person can ask this host's worker to do",
    body: html`${older}${restarting}<p class="sect-h">Restart the worker</p><p class="hd-p muted">It stops taking jobs here alone; other hosts go on. Its service manager starts it again.</p>${restart}<p class="sect-h">Egress proxy</p><p class="hd-p muted">Where the proxy is stopped, the worker starts it after checking it is this deployment's.</p>${proxy}${hostSettingsSection(v, h, name)}<p class="sect-h">Upgrade</p><p class="hd-p muted">${runs} It installs a release's packages in its deployment folder, then restarts its receiver and itself once its jobs finish.</p>${upgradeAskedLine(v, name, h, "hd-p")}${upgrade}`,
  });
};

/**
 * Issue #1293 (PR 4, `INT-ENV-REGISTRY`): this host's own switches, each a person's preview and Confirm through its
 * worker: the egress policy (turning it off is its own widening line and a danger confirm), the overlay's extensions
 * (turning them on likewise), how long a finished run's workspace is kept and a sandbox shell's idle minutes beside it,
 * and how many jobs run at once (settings.json, read at the next job's start), with doctor's fix as a button where its
 * published checks say the concurrency is above the host's slot budget.
 */
const ON_OFF = Object.freeze([{ value: "1", label: "On" }, { value: "0", label: "Off" }]);
/** Doctor's check that the concurrency is above the slot budget, as `{ budget }`, or null. */
export function concurrencyAboveBudget(v, name) {
  const d = doctorHostsOf(v.data?.snapshot).find((row) => row.name === name);
  for (const c of Array.isArray(d?.checks) ? d.checks : []) {
    const m = /\bconcurrency \(?(\d{1,4})\)? is above this host's slot budget(?: of)? \(?(\d{1,4})\)?/i.exec(String(c?.label ?? ""));
    if (m && Number(m[2]) >= 1) return { concurrency: Number(m[1]), budget: Number(m[2]) };
  }
  return null;
}
function hostSettingsSection(v, h, name) {
  const above = concurrencyAboveBudget(v, name);
  // The overlay takes 1 to 10 (`concurrency`'s rule), so the fix asks for at most that.
  const fix = above && above.budget < above.concurrency ? html`<p class="hd-p tinted tone-attention">${ui.icon("attention", { size: "sm" })}<span>Doctor says ${above.concurrency} jobs at once is above this host's slot budget of ${above.budget}.</span></p><div class="hd-p">${ui.actForm({ action: "host-setting-set", hidden: [["host", name], ["key", "concurrency"], ["value", String(Math.min(10, above.budget))]], label: `Lower it to ${Math.min(10, above.budget)}`, icon: "edit" })}</div>` : null;
  const forms = [
    ["Egress policy", "Every job reaches out only through this host's allowlist proxy. Turning it off lets jobs reach any address, so its preview says so on its own line.", hostSettingForm(v, { id: "ho-egress", key: "PI_EGRESS", host: name, values: ON_OFF, label: "Egress policy" })],
    ["Overlay extensions", "Whether the overlay's staged extensions load in this host's jobs. Turning them on runs their code inside every job, said on its own line.", hostSettingForm(v, { id: "ho-ext", key: "PI_GLOBAL_ALLOW_EXTENSIONS", host: name, values: ON_OFF, label: "Overlay extensions" })],
    ["Workspace retention", `How many hours a finished run's workspace is kept to open again: ${h.sandboxRetentionHours === 0 ? "off here" : `${h.sandboxRetentionHours ?? "not published"} now`}; 0 keeps none.`, hostSettingForm(v, { id: "ho-retain", key: "PI_SANDBOX_RETENTION_HOURS", host: name, number: {}, label: "Hours kept" })],
    ["Sandbox idle minutes", "Minutes before an idle sandbox shell closes itself (30 by default; 0 never). The browser terminal's gateway reads it when it starts.", hostSettingForm(v, { id: "ho-idle", key: "PI_SANDBOX_IDLE_MINUTES", host: name, number: {}, label: "Idle minutes" })],
    ["Jobs at once", `How many jobs this host runs at once (${h.concurrency ?? "not published"} now), from its settings file: the worker applies it at the next job's start, with no restart.`, hostSettingForm(v, { id: "ho-conc", action: "host-setting-set", key: "concurrency", host: name, number: {}, label: "Jobs at once" })],
  ];
  return html`<p class="sect-h">Settings on this host</p>${fix}${forms.map(([title, words, form]) => html`<p class="hd-p"><b>${title}</b> <span class="muted">${words}</span></p>${form}`)}`;
}
