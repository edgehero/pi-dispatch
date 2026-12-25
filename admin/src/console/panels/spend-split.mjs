/**
 * Spend, Budget split (issues #1361 and #1318, the WorkSpendViews and WorkSpendSplit cards): each project's share, what it paid and
 * delivered, who wrote the plan, and the weekly job that can write it.
 */
import { PLAN_REASON_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { escapeInterpreted } from "../../panel.mjs";
import { normAllocation, splitExpectedOtherText, splitHistoryBehindText } from "../../insights-html.mjs";
import { MANAGER_NAME, prioritiesStart } from "../../portfolio-manager.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { capitalised } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, noChangeText, plural, shownPath } from "./common.mjs";
import { insightsFullPaths } from "./insights.mjs";
import { NOT_KNOWN, acts, box, card, evidenceCells, facts, field, fold, key, note, numbersOf, payload, pick, ptag, say, send, stats, table, tick, usd, when, whole, wholeTime } from "./spend-parts.mjs";

export const allocationOf = (v) => normAllocation(payload(v).allocation);
/** The forms are drawn for an operator of a console that takes changes, and only where the split itself was read (#988). */
const splitChanges = (v) => changesOffered(v) && allocationOf(v)?.kind !== "unreachable";
const PER = Object.freeze({ day: "a day", week: "a week", month: "a month" });
const OF_WINDOW = Object.freeze({ day: "today", week: "this week", month: "this month" });

/** The envelope file's trouble, one word per case (#988). */
export const ENVELOPE_WORDS = Object.freeze({
  absent: Object.freeze({ title: "The envelope file is not there", body: "PI_ENVELOPE_FILE names a file that does not exist, so no amount is drawn." }),
  unreadable: Object.freeze({ title: "The envelope file could not be read", body: "Check who may read the file PI_ENVELOPE_FILE names. No amount is drawn meanwhile." }),
  refused: Object.freeze({ title: "The envelope does not load", body: "Correct its fields first. No amount is drawn meanwhile." }),
});
export const SPLIT_UNREAD_TEXT = "Valkey did not answer, so whether a split is in force is not known.";
export const SPLIT_UNSET_TEXT = "This deployment names no envelope (PI_ENVELOPE_FILE), so there is no split and nothing is allocated.";
export const SPLIT_KEPT_TEXT = "This machine names no envelope (PI_ENVELOPE_FILE), but a split is still stored. A machine that names one holds its jobs to it.";
export const SPLIT_KEPT_UNREAD_TEXT = "This machine names no envelope (PI_ENVELOPE_FILE). Valkey did not answer, so whether a split is still stored is not known.";
/** Why no amount of the split is drawn, or null where they are. */
export function splitNoAmountText(a) {
  if (a === null) return "The budget split could not be read.";
  return a.kind === "problem" ? `${ENVELOPE_WORDS[a.fileCase].title}. ${ENVELOPE_WORDS[a.fileCase].body}` : a.kind === "unset" ? (a.stored === null ? SPLIT_KEPT_UNREAD_TEXT : a.stored ? SPLIT_KEPT_TEXT : SPLIT_UNSET_TEXT) : a.kind === "unreachable" ? SPLIT_UNREAD_TEXT : null;
}

/** Why the last snapshot gave a project no number (portfolio-evidence.mjs), in words; the Roadmap's item page says these too. */
export const SPLIT_EVIDENCE_WHY_WORDS = Object.freeze({ off: "no roadmap", none: "no update yet", unread: "not read", "too-few-items": "under 5 items closed", oversize: "left out of a full snapshot", "not-started": "no run's work followed yet" });
const whyWord = (why) => (typeof why === "string" && Object.hasOwn(SPLIT_EVIDENCE_WHY_WORDS, why) ? html`<span class="reason">${SPLIT_EVIDENCE_WHY_WORDS[why]}</span>` : null);
/** `PI_OUTCOMES=0` is `off` for the outcome block, where `off` is "no roadmap" for the roadmap's. */
const outcomeWhy = (why) => (why === "off" ? html`<span class="reason">not followed here</span>` : whyWord(why));

const overOf = (r) => whole(r.spent) !== null && whole(r.allocation) !== null && r.spent > r.allocation;
function shareBar(r, top) {
  const wide = (n) => `${Math.round((1000 * (whole(n) ?? 0)) / top) / 10}%`;
  const spent = whole(r.spent);
  return html`<svg class="al-bar" height="22" role="img" aria-label="${r.id}: paid ${usd(r.spent)} of ${usd(r.allocation)}, floor ${usd(r.floor)}"><rect class="al-bar__alloc" x="0" y="3" width="${wide(r.allocation)}" height="16" rx="8"></rect>${spent === null || spent === 0 ? null : html`<rect class="${overOf(r) ? "al-bar__spent al-bar__spent--over" : "al-bar__spent"}" x="0" y="6" width="${wide(spent)}" height="10" rx="5"></rect>`}<line class="al-bar__floor" x1="${wide(r.floor)}" x2="${wide(r.floor)}" y1="0" y2="22"></line></svg>`;
}
/** How long the plan still stands, as a number of days or hours. */
export function planLeft(until, now) {
  const at = Date.parse(until ?? "");
  if (!Number.isFinite(at) || !Number.isFinite(now)) return null;
  const hours = Math.max(0, Math.ceil((at - now) / 3_600_000));
  return hours === 0 ? "ended" : hours >= 48 ? `${Math.ceil(hours / 24)} days` : plural(hours, "hour");
}
/** The sentence under the rows: where merged, cost, lanes and item cost come from, and why there are none. */
function evidenceNote(evidence) {
  if (evidence === null || evidence === undefined) return "Merged, cost, lanes and item cost come from the portfolio job's snapshot, and there is none yet: it is written when that job starts.";
  if (evidence.newer) return "The last snapshot was written by a newer pi-dispatch. Upgrade this console to read it.";
  if (evidence.corrupt) return "The last snapshot could not be read, so merged, cost, lanes and item cost are not known.";
  return html`Merged, cost, lanes and item cost are what the last snapshot gave the portfolio job, ${when(evidence.at)}.`;
}
export function splitTop(v) {
  const p = payload(v).allocation;
  const a = allocationOf(v);
  const none = splitNoAmountText(a);
  if (none !== null) return card("Budget split", say(none));
  const n = numbersOf(v);
  // What is in no project stands last, whatever its name sorts to.
  const rows = a.rows.filter((r) => !v.query?.project || r.id === v.query.project).sort((x, y) => Number(x.id === "_other") - Number(y.id === "_other"));
  const allocated = a.state === null ? null : a.rows.reduce((sum, r) => sum + (r.allocation ?? 0), 0);
  const floors = a.rows.reduce((sum, r) => sum + (r.floor ?? 0), 0);
  const over = a.rows.filter(overOf).length;
  const left = planLeft(p.state?.validUntil, v.now);
  const top = Math.max(1, ...a.rows.flatMap((r) => [r.allocation ?? 0, r.spent ?? 0, r.floor ?? 0]));
  const evidence = p.snapshot ?? null;
  const by = p.state?.triggerId ?? a.state?.writer ?? NOT_KNOWN;
  const cells = (r) => {
    const raw = evidence?.projects?.[r.id] ?? null;
    if (r.id === "_other") return ["", "", "", ""];
    const got = evidenceCells(n.snapshot?.projects?.[r.id]);
    return [html`${got.merged}${raw && !raw.outcomes30d ? outcomeWhy(raw.outcomes30dWhy) : null}`, got.each, raw && !raw.roadmap ? html`${raw.roadmapWhy === "off" ? "no roadmap" : got.lanes}${raw.roadmapWhy === "off" ? null : whyWord(raw.roadmapWhy)}` : got.lanes, html`${got.cost}${raw && !raw.itemCost ? whyWord(raw.itemCostWhy) : null}`];
  };
  return card("Budget split", html`${stats([
    ["Envelope", usd(a.totalMicros), `paid ${PER[a.window] ?? "in its window"}, plans ${a.delegation ? "allowed" : "not allowed"}`],
    ["Allocated", allocated === null ? "nothing yet" : usd(allocated), `${a.state?.unallocated === null || a.state === null ? "" : `${usd(a.state.unallocated)} left; `}floors ${usd(floors)}`],
    ["Paid", usd(a.deploymentSpent), over > 0 ? `${plural(over, "project")} over ${over === 1 ? "its" : "their"} share` : "held money included"],
    ["Plan", a.state === null ? "none yet" : left ?? "no end", a.state === null ? "the default weights hold" : left === "ended" ? "the default weights return" : left === null ? "stands until another" : "left in force"],
  ])}${rows.length === 0 ? say("The envelope does not name this project, so it has no share of its own.") : table("Each project's share", ["Project", "", ["Paid", "num"], ["Floor", "num"], ["Merged, 30 days", "num"], ["Paid for each", "num"], "Now, next", "Its cost, measured"], rows.map((r) => [html`${ptag(v, r.id)}<span class="reason">weight ${p.state?.weights?.[r.id] ?? NOT_KNOWN}</span>`, shareBar(r, top), html`${usd(r.spent)} of ${usd(r.allocation)}${overOf(r) ? html` ${ui.badge("failed", "over")}` : null}`, usd(r.floor), ...cells(r)]))}${key(["al-k al-k--alloc", "Allocated"], ["al-k al-k--spent", "Paid and held"], ["al-k al-k--floor", "Floor"], over > 0 ? ["al-k al-k--over", "Over its share"] : null)}${note(evidenceNote(evidence))}${evidence && !evidence.newer && !evidence.corrupt ? note("≥ means at least this much; in part means some of it was not read, or had no known cost.") : null}${a.state === null ? null : note(html`Plan <span class="code">${a.state.planId ?? "none"}</span>, written by ${by}${p.state?.model ? ` on ${p.state.model}` : ""} on ${wholeTime(p.state?.appliedAt)}, until ${wholeTime(p.state?.validUntil)}.`)}${a.state?.clamped ? note("It asked for a larger step than the envelope allows.") : null}${note("A project may spend up to its share or its own limit, whichever is less. A plan moves no other cap.")}${splitChanges(v) ? acts(ui.btn({ label: "Set priorities", href: "#p-priorities", icon: "edit", kind: "primary" }), html`<a class="link" href="#p-split-history">History</a>`) : acts(html`<a class="link" href="#p-split-history">History</a>`)}`);
}

// ---- the weekly job that writes it ----------------------------------------------------------------------------------------------------

/** The envelope as a form that is only confirmed: every field as it is, but for what `over` changes. */
function envelopeFields(e, { enabled }) {
  const hidden = (name, value, type = null) => html`<input type="hidden" name="${name}" value="${value}"${type === null ? null : html` data-type="${type}"`}>`;
  return html`${hidden("window", e.window)}${hidden("totalUsd", e.totalUsd)}${Object.entries(e.floorsUsd).map(([id, usd_]) => html`${hidden(`floor:${id}`, usd_)}${hidden(`weight:${id}`, e.defaultWeights?.[id] ?? 0)}`)}${hidden("writers", (e.writers ?? []).join(", "), "list")}${["maxStepPct", "minIntervalHours", "maxPlanDays"].map((k) => hidden(k, e[k], "int"))}${enabled ? html`<input type="checkbox" name="enabled" checked hidden>` : null}`;
}
const setRow = ([title, small, act]) => html`<li class="setr"><span><b>${title}</b><small>${small}</small></span>${act}</li>`;
/** Offered wherever Valkey holds a split, with a manager or without one, and with an envelope or without (issue #1361). */
const removeSplit = (v) => {
  const p = payload(v).allocation;
  return splitChanges(v) && (p?.stored === true || p?.state != null || p?.stateProblem != null) ? ["Remove the split", "Only once no machine names an envelope. The preview says which one does.", ui.actForm({ action: "split-remove", hidden: [], label: "Remove" })] : null;
};
export function splitManager(v) {
  if (v.role !== "operator") return html``;
  const m = payload(v).manager ?? { state: "unread" };
  const a = allocationOf(v);
  const e = envelopeOf(payload(v).allocation);
  const about = say("A weekly job that reads what each project spent and delivered, and writes the split. You keep the envelope and the floors.");
  const remove = removeSplit(v);
  const loose = remove === null ? null : html`<ul class="setl">${setRow(remove)}</ul>`;
  if (m.state === "unread") return card("Portfolio manager", html`${about}${say("The triggers file could not be read, so whether one runs is not known.")}${loose}`);
  if (m.state === "on") {
    const steps = !splitChanges(v) ? null : html`<ul class="setl">${[
      ["Stop the manager", "Deletes its schedule. The split it wrote stays until it ends.", ui.actForm({ action: "trigger-delete", hidden: [["index", m.index, "int"]], label: "Stop it" })],
      e === null ? null : e.enabled ? ["Stop every plan", "The default weights return. Yours are refused too.", html`<form class="act" data-action="envelope-set" data-structured="envelope" autocomplete="off">${envelopeFields(e, { enabled: false })}${ui.btn({ type: "submit", kind: "sm", label: "Stop plans" })}</form>`] : ["Stop every plan", "Plans are not allowed now, so the default weights hold.", null],
      remove,
    ].filter(Boolean).map(setRow)}</ul>`;
    return card("Portfolio manager", html`${facts([["Automation", html`<a class="link" href="${hrefOf("trigger", { index: m.index })}">${m.id ?? MANAGER_NAME}</a>`], ["Runs", html`<span>${m.pattern === "0 6 * * 1" ? "Mondays 06:00" : html`<span class="code">${m.pattern}</span>`} ${m.tz ?? "UTC"}${m.off ? ", off" : ""}</span>`], ["In", html`<span class="code">${insightsFullPaths(v) ? m.folder : shownPath(m.folder)}</span>`], ["Paid from", m.project === null ? "no project" : ptag(v, m.project)]])}${steps}`, { sub: m.off ? "set up, and off" : "on" });
  }
  if (!splitChanges(v)) return card("Portfolio manager", html`${about}${canAct(v) ? note(noChangeText(v, "triggers file")) : null}`, { sub: "off" });
  if (a.kind !== "live") return card("Portfolio manager", html`${about}${note("It needs an envelope that loads: what may be split, and each project's floor.")}${loose}`, { sub: "off" });
  const ids = Object.keys(e?.floorsUsd ?? {});
  return card("Portfolio manager", html`${about}<form class="sp-form" data-action="portfolio-manager-setup" autocomplete="off">${field("Folder it runs in", box("folder", "", { required: true, maxlength: 1024, placeholder: "/srv/portfolio" }), { hint: "A git repository with a commit, on this computer" })}${field("Paid from the project", box("project", "", { maxlength: 32, placeholder: "ops" }), { hint: "A new one where there is none of that name" })}${field("Its floor, dollars", box("floorUsd", "5", { inputmode: "decimal", required: true }), { hint: "Keeps it running when a plan gives it nothing" })}${field("Model", box("model", "", { maxlength: 193, placeholder: "provider/model" }), { hint: "Empty takes the deployment's own" })}${field("What matters", html`<textarea class="textarea" name="priorities" rows="10" required>${linesOf(prioritiesStart(ids))}</textarea>`, { hint: "A section for each project. It follows this, and you change it here again later.", wide: true })}${field("Its report goes to", pick("channel", [["none", "Nowhere, only with its run"], ["github", "An issue on GitHub"], ["webhook", "A webhook"]], "none"))}${field("Repository of the issue", box("repo", "", { maxlength: 201, placeholder: "owner/name" }), { hint: "For an issue" })}${field("Issue number", box("issue", "", { inputmode: "numeric", maxlength: 9 }), { hint: "For an issue" })}${field("Where the token is kept", box("secret", "", { maxlength: 512, placeholder: "op://ops/report/token", autocomplete: "off" }), { hint: "The reference your secret resolver reads, never the token" })}${send("Preview the setup")}</form>${loose}`, { sub: "off" });
}

// ---- the plans that were written ------------------------------------------------------------------------------------------------------------

/** Who wrote a split and what became of it (allocation.mjs `STATE_WRITERS`, `AUDIT_OUTCOMES`), each in words. */
export const SPLIT_WRITER_WORDS = Object.freeze({ "operator-session": "an operator", "operator-revert": "an operator, going back", "portfolio-job": "the portfolio job", default: "pi-dispatch, the default weights", expiry: "pi-dispatch, as the plan ended", "envelope-change": "pi-dispatch, for a changed envelope" });
export const SPLIT_OUTCOME_WORDS = Object.freeze({ applied: ["ok", "Applied"], reverted: ["ok", "Gone back"], rebased: ["ok", "Fitted to the envelope"], neutral: ["ok", "Default weights"], expired: ["idle", "The plan ended"], refused: ["refused", "Refused"], "apply-failed": ["failed", "Not written"], duplicate: ["idle", "The same plan"], "envelope-changed-externally": ["attention", "The envelope changed"] });
const WRITERS = SPLIT_WRITER_WORDS;
const CHANGED = Object.freeze(["applied", "reverted", "neutral", "expired", "rebased"]);
export const HISTORY_ROWS = 20;
/** Which row of the log is in force: the applied row of the split's own plan, or the neutral split's own row. */
export function rowInForce(rows, state) {
  if (!state) return -1;
  if (state.planId) return rows.findIndex((r) => r.planId === state.planId && CHANGED.includes(r.outcome) && (state.appliedAt == null || (r.at === state.appliedAt && r.writer === state.writer)));
  return state.appliedAt == null ? -1 : rows.findIndex((r) => r.at === state.appliedAt && r.writer === state.writer && r.weights && CHANGED.includes(r.outcome));
}
export function splitHistory(v) {
  const p = payload(v).allocation;
  const rows = p?.log ?? [];
  const body = (inner) => card("History", inner);
  if (allocationOf(v)?.kind === "unreachable") return body(say(SPLIT_UNREAD_TEXT));
  // Without an envelope that loads nobody read the log, so what it holds is not known here (issue #1361).
  if (rows.length === 0) return body(say(Array.isArray(p?.log) ? "No plan was written yet." : "The plans written before are shown on a machine with an envelope that loads."));
  const now = rowInForce(rows, p.state);
  const hosts = new Set(rows.map((r) => r.host).filter(Boolean)).size > 1;
  const change = splitChanges(v);
  return body(html`${table("Plans written", ["When", "Written by", "Outcome", "Plan"], rows.slice(0, HISTORY_ROWS).map((r, i) => {
    const [status, word] = SPLIT_OUTCOME_WORDS[r.outcome] ?? ["idle", r.outcome ?? NOT_KNOWN];
    const back = i !== now && r.outcome !== "duplicate" && Boolean(r.weights);
    return [when(r.at), html`${WRITERS[r.writer] ?? r.writer}${hosts ? html`<span class="reason">on ${r.host ?? "a machine not known"}</span>` : null}`, html`${ui.badge(status, word)}${r.reason ? html`<span class="reason">${PLAN_REASON_TEXT[r.reason]?.sentence ?? `A newer worker recorded ${r.reason}.`}</span>` : null}`, html`${r.planId ? html`<span class="code">${r.planId}</span>` : r.weights ? "the default weights" : "no split"}${i === now ? html` ${ui.badge("ok", "In force")}` : null}${change && back ? ui.actForm({ action: "allocation-revert", hidden: [["index", i, "int"]], label: "Go back to it" }) : null}`];
  }))}${rows.length > HISTORY_ROWS ? note(`The newest ${HISTORY_ROWS} are here. The log keeps 500.`) : null}`);
}
export function splitReasons(v) {
  if (v.role !== "operator") return html``;
  const reasons = Object.entries(payload(v).allocation?.state?.reasons ?? {});
  // An agent's words: escaped, and what a terminal or a bidi mark would do is spelled out.
  return reasons.length === 0 ? html`` : card("Why the plan says so", html`<ul class="rs-l">${reasons.map(([id, text]) => html`<li>${ptag(v, id)}<span>${escapeInterpreted(String(text))}</span></li>`)}</ul>${note("Written by the portfolio job. Shown to operators only.")}`);
}

// ---- weights and the envelope --------------------------------------------------------------------------------------------------------------------

/** The envelope's fields as a form holds them: dollars, not micro-dollars. */
export function envelopeOf(p) {
  const s = p?.envelope;
  if (!s) return null;
  return { ...s, ...s.delegation, totalUsd: s.totalUsd ?? s.totalMicros / 1e6, floorsUsd: s.floorsUsd ?? Object.fromEntries(Object.entries(s.floors ?? {}).map(([id, n]) => [id, n / 1e6])) };
}
export function splitPriorities(v) {
  if (!splitChanges(v)) return html``;
  const p = payload(v).allocation;
  const env = envelopeOf(p);
  if (env === null) return html``;
  if (!env.enabled) return card("Set priorities", say("Plans are not allowed by the envelope, so the default weights hold. Allow them in the envelope first."));
  const weights = p.state?.weights ?? env.defaultWeights ?? {};
  const total = Math.max(1, Object.values(weights).reduce((sum, n) => sum + n, 0));
  return card("Set priorities", html`<form class="sp-form" data-action="priorities-set" data-structured="priorities" autocomplete="off">${Object.keys(env.floorsUsd).map((id) => html`<label class="field"><span class="field__l">${id === "_other" ? "every other project" : id}, now ${weights[id] ?? 0}</span>${box(`weight:${id}`, weights[id] ?? 0, { type: "number", min: 0, max: 1000, step: 1, required: true })}<output class="field__hint" data-weight-share="${id}">about ${Math.round(((weights[id] ?? 0) / total) * 100)}%</output></label>`)}${field("Days", box("validDays", env.maxPlanDays ?? 7, { type: "number", min: 1, max: env.maxPlanDays ?? 7, required: true, "data-type": "int" }), { hint: `At most ${env.maxPlanDays ?? 7}` })}${send("Preview the plan")}</form>${note("Weights only, from 0 to 1000. Floors come first and the rest is split by weight. A plan moves no cap, and the envelope limits how far one moves a share.")}`);
}
export function splitEnvelope(v) {
  const p = payload(v).allocation;
  const e = envelopeOf(p);
  if (e === null) return html``;
  const named = (map, say_) => Object.entries(map ?? {}).map(([id, n]) => `${id === "_other" ? "every other project" : id} ${say_(n)}`).join(", ") || "none";
  const hosts = p.hosts ?? payload(v).hosts ?? [];
  const same = hosts.filter((h) => p.digest && h.fpEnvelope === p.digest);
  const other = hosts.filter((h) => h.fpEnvelope && h.fpEnvelope !== p.digest);
  const silent = hosts.filter((h) => !h.fpEnvelope);
  const list = (rows) => rows.map((h) => h.name).join(", ");
  const dollars = (n) => `$${Number(n).toFixed(2)}`;
  const shownFile = p.file ?? p.path ?? null;
  const form = html`<form id="envelope-form" class="sp-form" data-action="envelope-set" data-structured="envelope" autocomplete="off">${field("Window", pick("window", [["day", "a day"], ["week", "a week"], ["month", "a month"]], e.window))}${field("Total, dollars", box("totalUsd", e.totalUsd, { type: "number", min: 0, step: "0.000001", required: true }))}${Object.entries(e.floorsUsd).map(([id, n]) => html`${field(`${id === "_other" ? "Every other project" : id}, floor`, box(`floor:${id}`, n, { type: "number", min: 0, step: "0.000001", required: true }))}${field(`${id === "_other" ? "Every other project" : id}, default weight`, box(`weight:${id}`, e.defaultWeights?.[id] ?? 0, { type: "number", min: 0, max: 1000, step: 1, required: true }))}`)}${field("Who may write a plan", html`<input class="input" name="writers" data-type="list" value="${(e.writers ?? []).join(", ")}">`, { hint: "operator-session, portfolio-job" })}${[["maxStepPct", "Largest step, points"], ["minIntervalHours", "Hours between plans"], ["maxPlanDays", "Longest plan, days"]].map(([k, label]) => field(label, box(k, e[k], { type: "number", min: 0, required: true, "data-type": "int" })))}${tick("enabled", "Plans allowed", e.enabled)}${send("Preview the envelope")}</form>`;
  return card("Envelope", html`${facts([
    ["Window", `${PER[e.window] ?? e.window}, ${dollars(e.totalUsd)}`],
    ["Plans", e.enabled ? `allowed, from ${(e.writers ?? []).map((w) => WRITERS[w] ?? w).join(" and ") || "nobody"}` : "not allowed"],
    ["A step", `at most ${e.maxStepPct} points, ${e.minIntervalHours} hours apart`],
    ["A plan lasts", `at most ${plural(e.maxPlanDays, "day")}`],
    ["Floors", named(e.floorsUsd, dollars)],
    ["Default weights", named(e.defaultWeights, (n) => n)],
    v.role === "operator" && shownFile !== null ? ["File", html`<span class="code">${insightsFullPaths(v) ? shownFile : shownPath(shownFile)}</span>`] : null,
    same.length > 0 ? [list(same), "the same envelope"] : null,
    other.length > 0 ? [list(other), html`${ui.badge("attention", "another envelope")}`] : null,
    silent.length > 0 ? [list(silent), "does not say which one it has"] : null,
  ])}${payload(v).hostsReadInPart === true || payload(v).hostsUnreadable ? note("Not every machine answered, so one that has another envelope may be missing here.") : null}${splitChanges(v) ? fold("Edit the envelope", form) : canAct(v) ? note(noChangeText(v, "envelope file")) : null}`);
}

const REFUSALS = Object.freeze([["allocation-cap", "Jobs refused: their project's share was used up"], ["envelope-mismatch", "Jobs refused: the split was made for another envelope"], ["portfolio-no-envelope", "Portfolio jobs refused: no envelope"], ["portfolio-snapshot-oversize", "Portfolio jobs refused: too much for one snapshot"]]);
/** The collected plans by what became of each: the records count a plan that was not applied under its reason. */
export function planTotals(plans) {
  const out = { applied: 0, same: 0, refused: 0 };
  for (const [key_, n] of Object.entries(plans ?? {})) out[key_ === "applied" ? "applied" : key_ === "duplicate" || key_ === "plan-duplicate" ? "same" : "refused"] += n;
  return out;
}
export function splitCounts(v) {
  const a = allocationOf(v);
  if (a?.kind !== "live") return html``;
  if (a.refusals === null) return card("Refused, and plans", say("The run records could not be read, so nothing was counted."));
  const newer = newerSkippedSentence(payload(v).allocation.counts?.newerSkipped);
  const plans = planTotals(payload(v).allocation.counts?.plans);
  const [first, ...rest] = REFUSALS.map(([k, words]) => [words, a.refusals[k] ?? 0]);
  const rows = [first, ["Jobs refused: a dollar limit was used up", whole(payload(v).allocation.counts?.dollarCap) ?? NOT_KNOWN], ...rest, ["Plans applied", plans.applied], ["Plans that changed nothing", plans.same], ["Plans refused", plans.refused]];
  return card("Refused, and plans", html`${table("Refusals and plans", [`${capitalised(OF_WINDOW[a.window] ?? "In this window")}, on this computer`, ["", "num"]], rows)}${note(`A run on another machine is counted there.${newer === null ? "" : ` ${newer}: the counts leave them out.`}`)}`);
}

/** The one thing that is wrong with the split now, first of the list, or null. */
export function splitTrouble(v) {
  const a = allocationOf(v);
  if (a === null) return null;
  if (a.kind === "unset") return null;
  if (a.kind === "problem") return { status: "failed", ...ENVELOPE_WORDS[a.fileCase] };
  if (a.kind === "unreachable") return { status: "failed", title: "The split could not be read", body: `${SPLIT_UNREAD_TEXT} Nothing was changed.` };
  if (a.stateProblem) return { status: "attention", title: a.stateProblem === "newer" ? "Written by a newer pi-dispatch" : "The split does not read", body: a.stateProblem === "newer" ? "Upgrade this console to read it. Nothing is drawn of it meanwhile." : `Valkey holds a split this console cannot use (${a.stateProblem}).` };
  if (a.mismatch) return { status: "failed", title: "The split was made for another envelope", body: "Jobs of its projects refuse (envelope-mismatch) until every machine has the same one." };
  if (a.expectedOther) return { status: "attention", title: "The expected envelope is another machine's", body: splitExpectedOtherText(a.expectedOther), rebase: true };
  if (a.historyBehind) return { status: "attention", title: "The split in force has no row in the history", body: capitalised(splitHistoryBehindText(a.historyBehind)) };
  if (a.outsideEdit) return { status: "attention", title: "The split was changed outside the console", body: "Something other than a plan wrote it. A machine with another envelope refuses its projects' jobs until it has the same one." };
  return null;
}
export function splitStates(v) {
  const t = splitTrouble(v);
  if (t === null) return html``;
  // A person's press, behind its own Confirm (#1293): this machine's envelope becomes the expected one.
  const actions = t.rebase === true && splitChanges(v) ? ui.actForm({ action: "envelope-rebase", hidden: [], label: "Take this machine's" }) : null;
  return ui.banner({ status: t.status, title: t.title, body: t.body, actions });
}
