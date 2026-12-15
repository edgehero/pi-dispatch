/** Read-only rule discovery and hypothetical matching, using the published Triggers cards (#750). */
import {
  CHECK_EVENTS,
  CHECK_ACTORS,
  CHECK_PR_AUTHORS,
  CHECK_REVIEW_BODIES,
  CHECK_REVIEW_STATES,
  CHECK_PR_ACTIONS,
  CHECK_LIMITS,
} from "../../trigger-check.mjs";
import { APPLIES_NOTICE, APPLIES_ON_WORDS, appliesBadge } from "../../applies-view.mjs";
import { SCHEDULERS_UNREAD_NO_RULES_TEXT, SCHEDULERS_UNREAD_TEXT, SCHEDULES_PART_TEXT, TRIGGER_LIST_KINDS } from "../../trigger-list.mjs";
import { triggerWhoMayFire } from "../../trigger-policy.mjs";
import { fmtCost } from "../../panel.mjs";
import { listed, outcomeWord, recordReason, reasonWords } from "../../words.mjs";
import { html as escapedHtml } from "../html.mjs";
import * as ui from "../kit.mjs";
import { exactTimeHtml, timeHtml, ageText, plural, shownPath, runLink, unreadAfter, unreadCauseOf, unreadLead, unreadText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { pageMarks, slotOf } from "./overview.mjs";
import { automationTabs } from "./section-tabs.mjs";
const html = (strings, ...values) =>
  escapedHtml(
    strings.map((s) => s.replace(/[ \t]*\n[ \t]*/g, "\n")),
    ...values,
  );
const DAY = 86_400_000;
const KIND = Object.freeze({
  cron: ["clock", "Schedule"],
  label: ["tag", "Label"],
  comment: ["comment", "Comment"],
  pull_request: ["pr", "Pull request"],
  issue: ["issue", "Issue closed"],
});
const CHIP = Object.freeze({
  "costs-more": ["attention", "spend", "Costs more"],
  reaches: ["attention", "globe", "Reaches"],
  writes: ["attention", "edit", "Writes"],
  asks: ["parked", "parked", "Asks"],
  narrows: ["running", "fit", "Narrows"],
  spent: ["idle", "done", "Spent"],
  // Issue #1359: the first word of the chip, so a rule that starts nothing is not read as one that does.
  off: ["attention", "pause", "Off"],
  // Issue #1409: a setting that neither costs more nor narrows (a thinking level at pi's default), the unknown kind's words.
  option: [null, "info", "Option"],
});
const GROUP = Object.freeze({
  schedule: "On a schedule",
  github: "From GitHub",
  gitlab: "From GitLab",
  forgejo: "From Forgejo",
  azure: "From Azure DevOps",
  unknown: "Other rules",
});
const FILTER = Object.freeze({
  all: "All",
  schedule: "Schedules",
  label: "Labels",
  comment: "Comments",
  pull_request: "Pull requests",
  issue: "Issues",
});
const card = (title, body, options = {}) =>
  ui.card({ title, body, ...options });
const modelOf = (v) => v.data?.triggerList ?? null;
const ruleHref = (v, index) =>
  ui.pageHref(v.pages, "trigger", { index }) ??
  hrefOf("trigger", { index: index });
const rowsOf = (v) => {
  const rows = modelOf(v)?.rows ?? [];
  const kind = v.query?.kind ?? "all";
  return kind === "all"
    ? rows
    : rows.filter(
        (r) => r.trigger.type === (kind === "schedule" ? "cron" : kind),
      );
};
// A count from the run history and its noun, agreed (issue #988): "unknown runs" where there is none, or where it is 0
// and a side of the history was not read (`stats.unread`); "at least 1 run" where the history was not read whole or
// was cut at a bound; else "3 runs". A zero from a history that was read is 0: it said "unknown" on every deployment,
// an empty one too.
const countText = (number, stats, one, many = `${one}s`) =>
  number == null || (number === 0 && stats?.unread === true)
    ? `unknown ${many}`
    : `${stats?.incomplete ? "at least " : ""}${plural(number, one, many)}`;
const costText = (stats) =>
  stats?.weekCost && !(stats.unread && stats.weekRuns === 0)
    ? `${fmtCost(stats.weekCost)}${stats.incomplete || stats.costIncomplete ? " (retained or partially metered history)" : ""}`
    : "unknown spend";
const atOf = (r) => Date.parse(r?.endedAt ?? r?.startedAt ?? "");
const shortList = (values) =>
  Array.isArray(values) && values.length ? values.join(", ") : "none";

export function triggersDescription(v) {
  return v.role === "viewer"
    ? "What starts a job, in plain words. Rules from the triggers file."
    : `What starts a job, in plain words. Rules from ${v.data?.configLocations?.triggers ?? "the triggers file"}, each changed on its own page.`;
}
/** Issue #1259: Triggers is a tab of Automation (#1257), so its row is Automation's, Triggers current (`section-tabs.mjs`). */
export const triggersNavigation = (v) => automationTabs(v);
export function triggersViewer(v) {
  return v.role === "viewer"
    ? html`<p class="collapsed tr-viewer">
        ${ui.icon("eye", { size: "sm" })}<b>Viewer.</b> You can read every rule
        and check a hypothetical event. Adding and changing rules is for
        operators.
      </p>`
    : v.readOnly
      ? html`<p class="collapsed tr-viewer">
          ${ui.icon("shield", { size: "sm" })}Changes are off. The event checker
          only reads and remains available.
        </p>`
      : html``;
}
export function triggersCount(v) {
  const m = modelOf(v),
    c = m?.counts;
  return card(
    "Set up",
    html`${ui.kpi(c?.all ?? "?", "rules")}
      <p class="tr-kp">
        ${c?.schedule ?? "?"} on a schedule,
        ${c?.all == null || c?.schedule == null ? "?" : c.all - c.schedule} from
        forges; ${c?.spent ?? "?"} spent one-shots${c?.off > 0 ? `; ${c.off} switched off` : ""}.
      </p>
      ${(m?.problems ?? []).map(
        (p) =>
          html`<p class="tr-problem">
            ${ui.icon("attention", { size: "sm" })}${problemWords(v, p)}
          </p>`,
      )}`,
  );
}
/** Under a next fire drawn from a schedule list read in part (issue #986): an earlier one may be on a queue nobody read. */
const SCHEDULES_NEXT_PART_TEXT = "Not every queue's schedules could be read, so an earlier fire may be registered.";
/**
 * A problem of the list in the words of the snapshot's cause (issue #1073): the schedules' sentence, which the list's
 * builder words for a Valkey that did not answer, said for the cause the page met. Every other problem as it is.
 */
function problemWords(v, p) {
  const known = { [SCHEDULERS_UNREAD_TEXT]: " The rules shown are the triggers file's.", [SCHEDULERS_UNREAD_NO_RULES_TEXT]: "" };
  const cause = unreadCauseOf(v.data);
  if (!Object.hasOwn(known, p) || cause.kind === "silent") return p;
  const after = unreadAfter(cause);
  return `${unreadLead(cause)}: next fires, owning hosts and stall counts are not known.${after ? ` ${after}` : ""}${known[p]}`;
}
export function triggersNext(v) {
  const m = modelOf(v),
    n = m?.next;
  return card(
    "Next to fire",
    n
      ? html`${ui.kpi(ageText(n.at - m.now), `until ${n.id}`)}
          <p class="tr-kp">
            ${exactTimeHtml(n.at)} ·
            <a href="${ruleHref(v, n.index)}">row ${n.index + 1}</a>
          </p>${m?.schedulesReadInPart ? html`<p class="tr-empty">${SCHEDULES_NEXT_PART_TEXT}</p>` : null}`
      : m?.schedulesReadInPart
        ? html`<p class="tr-empty">Not known. ${SCHEDULES_PART_TEXT}</p>`
      : m?.schedulersUnread
        ? html`<p class="tr-empty">${unreadText(v, { prefix: "Not known: ", then: "so no next fire can be shown" })}</p>`
        : html`<p class="tr-empty">
          No next fire is published. Check the schedule's owning worker and its
          doctor result.
        </p>`,
  );
}
export function triggersSpend(v) {
  const m = modelOf(v);
  return card(
    "Recorded this UTC week",
    html`${ui.kpi(
        m?.stats?.weekCost && !(m.stats.unread && m.stats.weekRuns === 0)
          ? fmtCost(m.stats.weekCost)
          : "unknown",
        "attributed to these rules",
      )}
      <p class="tr-kp">
        ${countText(m?.stats?.weekRuns, m?.stats, "run record")} since
        ${m?.weekStart == null
          ? "the start of this UTC week"
          : exactTimeHtml(m.weekStart)}.
        ${m?.stats?.incomplete || m?.stats?.costIncomplete
          ? "Coverage is retained or partially metered history. "
          : ""}Shared
        flows alone never attribute a run.
      </p>`,
  );
}
export function triggersFilters(v) {
  const c = modelOf(v)?.counts;
  return html`<nav class="tr-filters" aria-label="Show rules">
    ${TRIGGER_LIST_KINDS.map((kind) =>
      ui.fpill({
        label: FILTER[kind],
        count: typeof c?.[kind] === "number" ? c[kind] : null,
        href: kind === "all" ? hrefOf("triggers") : hrefOf("triggers", { kind }),
        on: (v.query?.kind ?? "all") === kind,
      }),
    )}
  </nav>`;
}
function labelPredicate(t) {
  const clauses = [
    t.any?.length
      ? html`any of <span class="code">${shortList(t.any)}</span>`
      : null,
    t.all?.length
      ? html`all of <span class="code">${shortList(t.all)}</span>`
      : null,
    t.none?.length
      ? html`none of <span class="code">${shortList(t.none)}</span>`
      : null,
  ].filter(Boolean);
  return html`${clauses.map((clause, i) => html`${i ? " and " : ""}${clause}`)}`;
}
function whenOf(t) {
  if (t.type === "cron")
    return html`Schedule
      <span class="code">${t.pattern ?? "unknown pattern"}</span>`;
  if (t.type === "comment")
    return html`A comment contains
      <span class="code">${t.phrase ?? "an unavailable phrase"}</span>`;
  if (t.type === "label")
    return html`An issue has labels matching ${labelPredicate(t)}`;
  return html`${t.type === "issue" ? "An issue" : "A pull request"}${t.number
      ? html` <span class="code">#${t.number}</span>`
      : null}
    has action <span class="code">${shortList(t.action)}</span>${t.reviewState
      ?.length
      ? html`, verdict <span class="code">${shortList(t.reviewState)}</span>`
      : null}${t.any?.length || t.all?.length || t.none?.length
      ? html`, with labels on labeled deliveries matching ${labelPredicate(t)}`
      : null}`;
}
function goodToKnow(t) {
  if (t.off === true)
    return "Nothing starts this one until it is switched on, from its page. Jobs it queued before, and their questions, approvals and follow-ups, go on.";
  if (t.disarmed)
    return "This one-shot matches nothing now. Arm it again from its page; it keeps its row, so its history keeps its number.";
  if (t.type === "comment")
    return "A comment can select another declared flow. It still uses this comment rule's options and reviewed constraints.";
  if (t.forge === "github" && t.type === "label")
    return "GitHub matches the issue's whole label set. Re-labelling or reopening can start another paid run, including each configured replica.";
  if (t.forge === "gitlab" && t.type === "pull_request")
    return "On GitLab, changing labels counts as an update. A merge does not fire a close rule.";
  if (t.forge === "azure" && t.type === "pull_request")
    return "Azure pull request actions use created or updated. Pull request labels and close-only actions are not available.";
  return null;
}
/**
 * A rule's status mark (issue #1325): what its last run waits for a person with, as Needs you counts it, else a schedule that cannot
 * fire as its file says (its hosts disagree, or it stalled). Nothing where neither is known. `marks` is `pageMarks`'.
 */
function ruleMark(r, marks) {
  const id = r.lastRun?.jobId;
  if (marks !== null && typeof id === "string" && Object.hasOwn(marks.runs, id)) return marks.runs[id];
  return r.nextFire && (r.nextFire.problem || r.nextFire.health === "stalled") ? "fix" : null;
}
function ruleRow(v, r, marks) {
  const t = r.trigger,
    [glyph, word] = KIND[t.type] ?? ["info", "Rule"],
    last = r.lastRun;
  const outcome = last ? outcomeWord(last.outcome, recordReason(last)) : null;
  const note = goodToKnow(t),
    next = r.nextFire;
  const hostNames = r.nextFire?.hosts ?? [];
  return html`<li class="tr${t.disarmed ? " tr--spent" : ""}">
    <div class="tr-lead">
      <span class="tr-n" aria-label="Row ${r.index + 1}">${r.index + 1}</span>
      ${slotOf(v, ruleMark(r, marks))}
    </div>
    <div class="tr-when">
      <span class="tile tile--sm tr-kind">${ui.icon(glyph)}</span>
      <div>
        <p class="tr-k">${t.name === undefined ? word : `${t.name} · ${word}`}</p>
        <p class="tr-s"><a href="${ruleHref(v, r.index)}">${whenOf(t)}</a></p>
        <p class="tr-sub">
          ${t.type === "cron"
            ? html`In
                <span class="code"
                  >${shownPath(t.folder) ?? "an unpublished folder"}</span
                >;
                ${t.off === true && hostNames.length === 0
                  ? "not scheduled on any host"
                  : hostNames.length
                  ? html`on ${hostNames.join(", ")}`
                  : next?.unread || next?.part
                    ? "owning host not known"
                    : "owning host not published"}${next?.zone
                  ? html`; schedule zone ${next.zone}`
                  : null}`
            : html`${triggerWhoMayFire(t)}
              ${t.repository
                ? html`In <span class="code">${t.repository}</span>.`
                : "In repositories wired to this deployment."}`}
        </p>
      </div>
    </div>
    <span class="tr-arrow" aria-hidden="true">${ui.icon("chev-r")}</span>
    <div class="tr-then">
      <p class="tr-s">
        runs
        <span class="tr-flow"
          >${ui.icon(t.command ? "terminal" : "skill", {
            size: "sm",
          })}${t.command ?? t.flow ?? "deployment entrypoint"}</span
        >
      </p>
      <p class="tr-sub">
        ${[t.provider, t.model].filter(Boolean).join(" / ") ||
        "deployment default model"}
        · ${t.backend ?? "each host's default"} venue
      </p>
      <p class="tr-chips">
        ${ui.chips(
          r.chips.map((c) => {
            const [status, icon, label] = CHIP[c.kind] ?? [
              null,
              "info",
              "Option",
            ];
            return [`${label}: ${c.text}`, { status, icon }];
          }),
        )}
      </p>
    </div>
    <div class="tr-status">
      ${last
        ? html`<p>
              ${ui.badge(
                outcome?.known ? outcome.status : "failed",
                outcome?.word ?? last.outcome ?? "unknown",
              )}${timeHtml(atOf(last))}
            </p>
            <p class="tr-sub">
              ${runLink(last.jobId)}${last.project
                ? html` · ${ui.ptag(last.project)}`
                : null}
            </p>
            ${recordReason(last)
              ? html`<p class="tr-sub">
                  ${reasonWords(recordReason(last)).sentence ??
                  "No explanation is available for the recorded reason."}
                </p>`
              : null}`
        : html`<p class="tr-sub">
            ${r.stats.runs30d == null
              ? "Last run unavailable"
              : r.stats.unread
                ? "Last run not known: the fleet's run records could not be read."
                : "No run in retained history"}
          </p>`}${next
        ? html`<p class="tr-next">
              ${next.unread
                ? unreadText(v, { prefix: "Next fire and stall count not known: " })
                : next.off
                ? "Switched off: no schedule is installed"
                : next.part
                ? html`Next fire not known: not every queue's schedules could be read · stalls ${next.stalls ?? "unknown"} of ${next.stallLimit}`
                : html`Next: ${next.at === null ? "unknown" : exactTimeHtml(next.at)} ·
              ${next.health === "on-time" ? "on time" : next.health} · stalls
              ${next.stalls ?? "unknown"} of ${next.stallLimit}`}
            </p>
            ${next.problem
              ? html`<p class="tr-problem">${next.problem}</p>`
              : null}`
        : null}
      <p class="tr-sub">
        ${countText(r.stats.runs30d, r.stats, "run")} in 30 days ·
        ${costText(r.stats)} this UTC week
      </p>
      ${r.unknown.map((p) => html`<p class="tr-problem">${p}</p>`)}
    </div>
    <a
      class="tr-open btn btn--sm btn--ghost"
      href="${ruleHref(v, r.index)}"
      aria-label="Open row ${r.index + 1}"
      >${ui.icon("chev-r", { size: "sm" })}</a
    >${note
      ? html`<p class="tr-note tr-note-desktop">
            ${ui.icon("info", { size: "sm" })}<span>${note}</span>
          </p>
          <details class="tr-note tr-note-phone">
            <summary>${ui.icon("info", { size: "sm" })}Good to know</summary>
            <p>${note}</p>
          </details>`
      : null}
  </li>`;
}
function groupPanel(v, key) {
  const rows = rowsOf(v).filter(
    (r) =>
      r.group === key || (key === "unknown" && !Object.hasOwn(GROUP, r.group)),
  );
  if (!rows.length) return html``;
  const marks = pageMarks(v);
  return card(
    GROUP[key],
    html`<ol class="tr-list">
      ${rows.map((r) => ruleRow(v, r, marks))}
    </ol>`,
    {
      flush: true,
      sub: `${rows.length} ${rows.length === 1 ? "rule" : "rules"}`,
    },
  );
}
export function triggersSchedules(v) {
  return groupPanel(v, "schedule");
}
export function triggersGithub(v) {
  return groupPanel(v, "github");
}
export function triggersGitlab(v) {
  return groupPanel(v, "gitlab");
}
export function triggersForgejo(v) {
  return groupPanel(v, "forgejo");
}
export function triggersAzure(v) {
  return groupPanel(v, "azure");
}
export function triggersUnknown(v) {
  const rows = rowsOf(v);
  if (!modelOf(v))
    return card(
      "Rules unavailable",
      html`<p>
        The deployment's rule facts could not be read. Reload and check
        pi-dispatch doctor.
      </p>`,
    );
  if (!rows.length)
    return card(
      "Rules",
      html`<p>
        ${modelOf(v).problems?.length
          ? "No rule can be shown from the available file."
          : "No rule matches this filter."}
      </p>`,
    );
  return groupPanel(v, "unknown");
}
function pct(at, w) {
  return Number.isFinite(at) && w.end > w.start
    ? Math.max(
        0,
        Math.min(100, ((at - w.start) / (w.end - w.start)) * 100),
      ).toFixed(3)
    : "0";
}
export function triggersWeek(v) {
  const m = modelOf(v),
    w = m?.week;
  if (!w)
    return card(
      "When schedules fire",
      html`<p>Schedule and quiet-window projections are unavailable.</p>`,
    );
  const lanes = [
    ...w.lanes.map((l) => ({
      kind: "schedule",
      ...l,
      name: `${l.index + 1} · ${l.name ?? l.id}`,
      sub: l.zone ?? "zone unknown",
    })),
    ...w.quiet.map((q) => ({
      kind: "quiet",
      name: `Quiet: ${shownPath(q.scope)}`,
      sub:
        q.affects === "forge"
          ? "forge jobs only"
          : q.affects === "local"
            ? "local folder jobs, including schedules"
            : "all matching jobs, including schedules",
      ...q,
    })),
  ];
  const height = Math.max(36, lanes.length * 36),
    future = m.rows
      .filter((r) => r.nextFire?.at != null && r.nextFire.at >= m.now)
      .sort((a, b) => a.nextFire.at - b.nextFire.at);
  return card(
    "When schedules fire",
    html`<div class="tr-week-desktop">
        <div class="wk-scroll">
          <div class="wk">
            <div class="wk-labels">
              ${lanes.map(
                (l) => html`<p><b>${l.name}</b><span>${l.sub}</span></p>`,
              )}
            </div>
            <div class="wk-track">
              <svg
                class="wk-svg"
                height="${height + 28}"
                role="img"
                aria-label="${`Seven-day UTC projection: ${w.lanes.length} schedules and ${w.quiet.length} quiet windows. Filled dots are recorded runs; outlined dots are future fires.`}"
              >
                ${lanes.map(
                  (l, i) =>
                    html`<rect
                        class="wk-band"
                        x="0"
                        y="${i * 36 + 5}"
                        width="100%"
                        height="26"
                        rx="13"
                      />${l.kind === "schedule"
                        ? l.occurrences.map(
                            (t) =>
                              html`<circle
                                class="${t.kind === "ran"
                                  ? "wk-ran"
                                  : "wk-next"}"
                                cx="${pct(t.at, w)}%"
                                cy="${i * 36 + 18}"
                                r="6"
                                ><title>
                                  ${t.kind === "ran"
                                    ? "Recorded run"
                                    : "Projected fire"}:
                                  ${new Date(t.at).toISOString()}${t.jobId
                                    ? `; ${t.jobId}`
                                    : ""}
                                </title></circle
                              >`,
                          )
                        : l.intervals.map(
                            (q) =>
                              html`<rect
                                class="wk-quiet"
                                x="${pct(q.start, w)}%"
                                y="${i * 36 + 8}"
                                width="${(
                                  Number(pct(q.end, w)) -
                                  Number(pct(q.start, w))
                                ).toFixed(3)}%"
                                height="20"
                                rx="8"
                                ><title>
                                  ${l.name}: ${new Date(q.start).toISOString()}
                                  to ${new Date(q.end).toISOString()}
                                </title></rect
                              >`,
                          )}`,
                )}${Array.from(
                  { length: 7 },
                  (_, d) =>
                    html`${d
                        ? html`<line
                            class="wk-day"
                            x1="${((d / 7) * 100).toFixed(3)}%"
                            x2="${((d / 7) * 100).toFixed(3)}%"
                            y1="0"
                            y2="${height}"
                          />`
                        : null}<text
                        class="wk-ax"
                        x="${(((d + 0.5) / 7) * 100).toFixed(3)}%"
                        y="${height + 20}"
                        text-anchor="middle"
                        >${new Date(w.start + d * DAY)
                          .toISOString()
                          .slice(5, 10)}</text
                      >`,
                )}
                <line
                  class="wk-now"
                  x1="${pct(m.now, w)}%"
                  x2="${pct(m.now, w)}%"
                  y1="0"
                  y2="${height}"
                />
                <text
                  class="wk-now-label"
                  x="${pct(m.now, w)}%"
                  y="-10"
                  text-anchor="middle"
                >
                  now
                </text>
              </svg>
            </div>
          </div>
        </div>
        <p class="keyrow tr-week-key">
          <span><i class="wk-k wk-k--ran"></i>recorded run</span
          ><span><i class="wk-k wk-k--next"></i>projected fire</span
          ><span><i class="wk-k wk-k--quiet"></i>quiet window</span>
        </p>
      </div>
      <div class="tr-week-phone">
        <h3>Next fires</h3>
        <ul class="tr-next-fires">
          ${future.map(
            (r) =>
              html`<li>
                <b>${exactTimeHtml(r.nextFire.at)}</b
                ><a href="${ruleHref(v, r.index)}"
                  >${r.trigger.name ?? r.trigger.id} · row ${r.index + 1}</a
                ><span
                  >${r.nextFire.health === "on-time"
                    ? "on time"
                    : r.nextFire.health}</span
                >
              </li>`,
          )}
        </ul>
        ${!future.length
          ? html`<p>${m.schedulersUnread ? "Not known: the next fires could not be read." : m.schedulesReadInPart ? `Not known. ${SCHEDULES_PART_TEXT}` : "No next fire is published."}</p>`
          : null}${w.quiet.map(
          (q) =>
            html`<p>
              <b>Quiet: ${shownPath(q.scope)}</b> ${q.intervals[0]
                ? html`${exactTimeHtml(q.intervals[0].start)} to
                  ${exactTimeHtml(q.intervals[0].end)}`
                : "no interval in view"};
              ${q.affects === "forge"
                ? "forge jobs only"
                : q.affects === "local"
                  ? "local folder jobs, including schedules"
                  : "all matching jobs, including schedules"}.
            </p>`,
        )}
      </div>
      <p class="tr-sub">
        ${w.label}. Schedule times use their owning host's verified timezone and
        are plotted as UTC instants. Forge repository quiet windows do not hold
        cron; matching local-folder and global windows can hold it.
      </p>
      ${lanes
        .filter((l) => l.problem || l.incomplete)
        .map(
          (l) =>
            html`<p class="tr-problem">
              ${l.name}:
              ${l.problem ??
              "Only a bounded selection of retained runs and projected times is shown."}
            </p>`,
        )}${w.lanesCut
        ? html`<p class="tr-problem">
            ${w.lanesCut} schedule lanes are omitted.
          </p>`
        : null}${w.quietCut
        ? html`<p class="tr-problem">
            ${w.quietCut} quiet windows are omitted.
          </p>`
        : null}${w.quietUnknown
        ? html`<p class="tr-problem">
            Quiet windows could not be read; no absence of bands proves they are
            off.
          </p>`
        : null}`,
    { sub: "UTC instants, not an execution guarantee" },
  );
}
function checkSelect(name, label, values, { forges = false } = {}) {
  const options = forges
    ? Object.entries(values).flatMap(([forge, words]) =>
        words.map(
          (value) =>
            html`<option value="${value}" data-check-forge="${forge}">
              ${value}
            </option>`,
        ),
      )
    : values.map((value) => html`<option value="${value}">${value}</option>`);
  return html`<div class="field" data-check-field="${name}">
    <label
      >${label}<select class="select" name="${name}">
        ${options}
      </select></label
    >
  </div>`;
}
export function triggerCheckForm() {
  return html`<form data-trigger-check autocomplete="off">
    <fieldset data-trigger-check-fields disabled>
      <legend class="sr">Describe a hypothetical forge event</legend>
      <div class="tr-form">
        ${checkSelect("forge", "Forge", Object.keys(CHECK_EVENTS))}
        <div class="field" data-check-field="repository">
          <label
            >Repository<input
              class="input input--code"
              name="repository"
              maxlength="${CHECK_LIMITS.repository}"
              placeholder="owner/repository"
              required
              autocomplete="off"
              spellcheck="false"
          /></label>
        </div>
        ${checkSelect("event", "What happens", CHECK_EVENTS, {
          forges: true,
        })}${checkSelect("actor", "Who acts (assumed authority)", CHECK_ACTORS)}
        <div class="field" data-check-field="number">
          <label
            >Issue or pull request number<input
              class="input"
              type="number"
              name="number"
              min="1"
              max="2147483647"
              placeholder="1"
              autocomplete="off"
          /></label>
        </div>
        ${checkSelect("action", "Pull request action", CHECK_PR_ACTIONS, {
          forges: true,
        })}${checkSelect(
          "prAuthor",
          "Pull request author's authority",
          CHECK_PR_AUTHORS,
        )}${checkSelect(
          "reviewState",
          "Review verdict",
          CHECK_REVIEW_STATES,
        )}${checkSelect("reviewBody", "Review body", CHECK_REVIEW_BODIES)}
        <div class="field" data-check-field="reviewAuthor"><label>Reviewer login (optional)<input class="input" name="reviewAuthor" maxlength="44" autocomplete="off" placeholder="reviewer-app[bot]"></label></div>
        <div class="field tr-span" data-check-field="labels">
          <label
            >Current labels, one per line<textarea
              class="textarea"
              name="labels"
              rows="2"
              maxlength="${CHECK_LIMITS.labels * (CHECK_LIMITS.label + 1)}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
        <div class="field tr-span" data-check-field="previousLabels">
          <label
            >Previous labels, one per line<textarea
              class="textarea"
              name="previousLabels"
              rows="2"
              maxlength="${CHECK_LIMITS.labels * (CHECK_LIMITS.label + 1)}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
        <div class="field tr-span" data-check-field="comment">
          <label
            >Comment<textarea
              class="textarea"
              name="comment"
              rows="3"
              maxlength="${CHECK_LIMITS.comment}"
              spellcheck="false"
            ></textarea>
          </label>
        </div>
      </div>
      <p class="tr-sub">
        Authority is a hypothetical assumption. Comment text stays in this
        request; it is never placed in the address bar or audit log.
      </p>
      <button class="btn btn--primary" type="submit">
        ${ui.icon("search", { size: "sm" })}Check an event
      </button>
    </fieldset>
    <noscript
      ><p class="tr-problem">
        Enable JavaScript to check an event. Rules, filters and navigation
        remain available; no event text can be submitted into the address bar.
      </p></noscript
    >
    <div
      data-trigger-check-result
      role="region"
      aria-label="Event check result"
      aria-live="polite"
      tabindex="-1"
    >
      <p class="tr-sub">
        Describe an event to see hypothetical matching. Nothing will be sent to
        a forge, queued or spent.
      </p>
    </div>
  </form>`;
}
export function triggersCheck(v) {
  return card(
    "Which rule would run?",
    html`<p class="tr-p">
        Describe an event and see which rule matches, and why the others do not.
        Nothing is sent to a forge or spent.
      </p>
      <p class="tr-check-phone-link">
        ${ui.btn({
          label: "Check an event",
          href: ui.pageHref(v.pages, "trigger-check") ?? hrefOf("trigger-check"),
          kind: "primary",
          icon: "search",
        })}
      </p>
      <div class="tr-check-embedded">${triggerCheckForm()}</div>`,
    { sub: "Hypothetical matching, not delivery authentication" },
  );
}
export function triggerCheckPage() {
  return card("Which rule would run?", triggerCheckForm(), {
    sub: "Read-only and available to viewers",
  });
}
/** Where a row is changed, as the link a role that may read the page follows. */
const setInLink = ({ label, page, query, anchor }) => (page === null || page === undefined ? label : html`<a class="link" href="${hrefOf(page, query ?? null)}${anchor ? `#${anchor}` : ""}">${label}</a>`);

/** What the verdict says in a sentence: the row that stops it, or what keeps anybody from saying that it would start. */
function meetsSays(view) {
  if (view.off) return "It is switched off, so this event starts nothing and nothing below is asked.";
  const first = view.rows.find((r) => r.key === view.first) ?? null;
  if (first !== null) return html`<b>${first.name}</b> would ${first.state === "holds" ? "make it wait" : "refuse it"}${first.until !== undefined ? html` until ${exactTimeHtml(first.until)}` : null}.`;
  if (view.verdict === "clear") return `Nothing read here would hold it or refuse it.${view.later.length > 0 ? ` ${view.later.length} more ${view.later.length === 1 ? "is" : "are"} asked only when its run starts.` : ""}`;
  const names = (keys) => listed(keys.map((key) => view.rows.find((r) => r.key === key).name));
  return `${view.unread.length > 0 ? `Not known: ${names(view.unread)}. ` : ""}${view.depends.length > 0 ? `${names(view.depends.map((d) => d.key))} ${view.depends.length === 1 ? "depends" : "depend"} on ${listed([...new Set(view.depends.flatMap((d) => d.on))].map((on) => APPLIES_ON_WORDS[on].short))}. ` : ""}So nothing here says it would start.`;
}

/** Whether the same task and skill were asked in the last ten minutes: a rule of several copies joins each to its own. */
function recentSays(recent) {
  if (recent?.state === "joins") return html`<p>The same task and skill were asked in the last ten minutes, so this event would join ${recent.jobs.length > 1 ? `${recent.jobs.length} jobs, ${runLink(recent.jobId)} the first,` : runLink(recent.jobId)} and start no second one.</p>`;
  if (recent?.state === "joins-some") return html`<p>The same task and skill were asked in the last ten minutes: ${recent.jobs.length} of its ${recent.of} copies would join the jobs that run, and the others start.</p>`;
  return null;
}

/** The names a row holds for an operator alone: its locks and its checks, as the file writes them. */
const ownNames = (row) => { const names = row.own?.locks ?? row.own?.checks ?? []; return names.length === 0 ? null : html` (${names.map((name, i) => html`${i > 0 ? ", " : ""}<span class="code">${name}</span>`)})`; };

/** What the matched rule's task would meet now (issue #1325), plainly: WorkEventCheck's own card draws it when its page is built. */
function meetsHtml(view) {
  if (!view) return null;
  return html`<h4>What it would meet now</h4>
    <p class="tr-res__s">${meetsSays(view)} ${APPLIES_NOTICE}</p>
    ${recentSays(view.recent)}
    <ul class="tr-gates">${view.rows.map((r) => html`<li>${ui.icon(r.key === view.first ? "attention" : "info", { size: "sm" })}<b>${r.name}</b><span>${r.says}${ownNames(r)}${appliesBadge(r) === null ? null : html` <b>${appliesBadge(r)}</b>`}. ${setInLink(r.setIn)}</span></li>`)}</ul>`;
}

/** What no event can ever start and no job can ever run, as the files prove it (issue #1325). */
function neverHtml(never) {
  if (!never || (never.notes.length === 0 && never.untold.length === 0)) return null;
  return html`<h4>Never takes effect</h4>
    <ul class="tr-gates">${never.notes.map((n) => html`<li>${ui.icon("attention", { size: "sm" })}<b>${n.title}</b><span>${n.sentence} ${setInLink(n.setIn)}</span></li>`)}${never.untold.length > 0 ? html`<li>${ui.icon("info", { size: "sm" })}<b>Not judged</b><span>${never.untold.some((u) => u.reason === "no-open-hour") ? "The pause windows could not be read. " : null}${never.untold.some((u) => u.reason === "job-cap-over-window") ? "The limits a job cap is held against could not be read." : null}</span></li>` : null}</ul>`;
}

export function renderTriggerCheckResult(result) {
  if (result?.refusal)
    return html`<div class="tr-check-error" role="alert">
      <h3>
        ${ui.icon("refused", { size: "sm" })}The event could not be checked
      </h3>
      <p>${result.refusal.sentence ?? "The event description was refused."}</p>
      <p>No delivery was sent or queued; nothing was spent.</p>
    </div>`;
  if (!result || typeof result !== "object")
    return html`<div class="tr-check-error" role="alert">
      <p>
        The console could not read a matching result. Nothing was sent or
        queued.
      </p>
    </div>`;
  const match = result.matched;
  return html`<div class="tr-result">
    <h3 class="tr-res__h">
      ${ui.icon(match ? "done" : "info", { size: "sm" })}${match
        ? html`${match.name ? `${match.name} (rule ${match.row ?? match.index + 1})` : `Rule ${match.row ?? match.index + 1}`} would
          match${match.flow
            ? html` with flow <b>${match.flow}</b>`
            : match.command
              ? html` with command <b>${match.command}</b>`
              : null}`
        : "No rule would match this description"}
    </h3>
    ${result.off ? html`<p class="tr-res__s">${ui.icon("attention", { size: "sm" })}<b>${result.off.name ? `${result.off.name} (rule ${result.off.row})` : `Rule ${result.off.row}`} is switched off.</b> It would take this event if it were on. Now it starts nothing.</p>` : null}
    ${match
      ? html`<p>
          Route:
          <span class="code">${match.route ?? "hypothetical match"}</span>. This
          is not a promise that a real delivery will start a paid job.
        </p>`
      : null}
    <p class="tr-res__s">
      ${result.notice ??
      "Hypothetical matching only. Nothing was authenticated, sent, queued or spent."}
    </p>
    ${meetsHtml(result.meets)}
    ${neverHtml(result.never)}
    <h4>The rules</h4>
    <ol class="tr-why">
      ${(result.rules ?? []).map(
        (r) =>
          html`<li>
            <span class="tr-n tr-n--sm">${r.row ?? r.index + 1}</span
            ><span
              >${r.name ? html`${r.name}, ` : null}<b>${r.status ?? "unknown"}</b>:
              ${r.sentence ?? "No explanation was provided."}</span
            >
          </li>`,
      )}
    </ol>
    <h4>Checks a real delivery must still pass</h4>
    <ul class="tr-gates">
      ${(result.gates ?? []).map(
        (g) =>
          html`<li>
            ${ui.icon(g.state === "would-refuse" ? "refused" : "info", {
              size: "sm",
            })}<b>${g.id}</b><span>${g.state}: ${g.sentence}</span>
          </li>`,
      )}
    </ul>
    ${!result.gates?.length
      ? html`<p>
          Delivery authentication and current admission gates were not checked
          here.
        </p>`
      : null}
  </div>`;
}
