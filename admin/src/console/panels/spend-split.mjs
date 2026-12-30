/**
 * Spend, Budget split (issues #1361, #1318 and #1716, the WorkSpendSplitCalm card): each project's share, what it paid and
 * delivered, who wrote the plan, and the weekly job that can write it.
 */
import { PLAN_REASON_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { escapeInterpreted } from "../../panel.mjs";
import { normAllocation, splitExpectedOtherText, splitHistoryBehindText } from "../../spend-slices.mjs";
import { MANAGER_NAME, prioritiesStart } from "../../portfolio-manager.mjs";
import { newerSkippedSentence } from "../../newer-release.mjs";
import { capitalised } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html, linesOf } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered, noChangeText, plural, shownPath } from "./common.mjs";
import { moreLink } from "./fleet-parts.mjs";
import { LEFT_OUT_TEXT } from "./machine-parts.mjs";
import { settingLines } from "./setting-lines.mjs";
import { NOT_KNOWN, acts, box, card, evidenceCells, facts, field, fold, insightsFullPaths, key, note, numbersOf, payload, pick, ptag, say, send, stats, table, tick, usd, when, whole, wholeTime } from "./spend-parts.mjs";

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
  if (none !== null) return html``;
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
    const got = evidenceCells(n.snapshot?.projects?.[r.id], { agent: v.role === "agent" });
    return [html`${got.merged}${raw && !raw.outcomes30d ? outcomeWhy(raw.outcomes30dWhy) : null}`, got.each, raw && !raw.roadmap ? html`${raw.roadmapWhy === "off" ? "no roadmap" : got.lanes}${raw.roadmapWhy === "off" ? null : whyWord(raw.roadmapWhy)}` : got.lanes, html`${got.cost}${raw && !raw.itemCost ? whyWord(raw.itemCostWhy) : null}`];
  };
  // No plan is in force: that no share is given out was read, so nothing of one is "not known".
  const free = a.state === null && !a.stateProblem;
  return card("The same as a table", html`${stats([
    ["Envelope", usd(a.totalMicros), `paid ${PER[a.window] ?? "in its window"}, plans ${a.delegation ? "allowed" : "not allowed"}`],
    ["Allocated", allocated === null ? (a.stateProblem ? NOT_KNOWN : "nothing yet") : usd(allocated), `${a.state?.unallocated === null || a.state === null ? "" : `${usd(a.state.unallocated)} left; `}floors ${usd(floors)}`],
    ["Paid", usd(a.deploymentSpent), over > 0 ? `${plural(over, "project")} over ${over === 1 ? "its" : "their"} share` : "held money included"],
    ["Plan", a.state === null ? (a.stateProblem ? NOT_KNOWN : "none in force") : left ?? (v.role === "agent" ? NOT_KNOWN : "no end"), a.state === null ? (a.stateProblem ? "what is stored was not read" : "the default weights hold") : left === "ended" ? "the default weights return" : left === null ? (v.role === "agent" ? `until when is ${LEFT_OUT_TEXT}` : "stands until another") : "left in force"],
  ])}${rows.length === 0 ? say("The envelope does not name this project, so it has no share of its own.") : table("Each project's share", ["Project", "", ["Paid", "num"], ["Floor", "num"], ["Merged, 30 days", "num"], ["Paid for each", "num"], "Now, next", "Its cost, measured"], rows.map((r) => [html`${ptag(v, r.id)}<span class="reason">${free ? "its default weight" : `weight ${p.state?.weights?.[r.id] ?? NOT_KNOWN}`}</span>`, shareBar(r, top), html`${free ? usd(r.spent) : `${usd(r.spent)} of ${usd(r.allocation)}`}${overOf(r) ? html` ${ui.badge("failed", "over")}` : null}`, usd(r.floor), ...cells(r)]))}${key(free ? null : ["al-k al-k--alloc", "Allocated"], ["al-k al-k--spent", "Paid and held"], ["al-k al-k--floor", "Floor"], over > 0 ? ["al-k al-k--over", "Over its share"] : null)}${note(evidenceNote(evidence))}${evidence && !evidence.newer && !evidence.corrupt ? note("≥ means at least this much; in part means some of it was not read, or had no known cost.") : null}${a.state === null ? null : note(html`Plan <span class="code">${a.state.planId ?? "none"}</span>, written by ${by}${p.state?.model ? ` on ${p.state.model}` : ""}${v.role === "agent" && !p.state?.appliedAt && !p.state?.validUntil ? `. When, and until when, is ${LEFT_OUT_TEXT}` : html` on ${wholeTime(p.state?.appliedAt)}, until ${wholeTime(p.state?.validUntil)}`}.`)}${a.state?.clamped ? note("It asked for a larger step than the envelope allows.") : null}${note("A project may spend up to its share or its own limit, whichever is less. A plan moves no other cap.")}`);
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
const managerState = (v) => payload(v).manager ?? { state: "unread" };
/** Before it runs, and once it does: one of the two stands on the page, each under the id its links open. */
export const splitManagerSetup = (v) => (managerState(v).state === "on" ? html`` : splitManager(v));
export const splitManagerOn = (v) => (managerState(v).state === "on" ? splitManager(v) : html``);
export function splitManager(v) {
  if (v.role !== "operator") return html``;
  const m = managerState(v);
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
    return card("Portfolio manager", html`${facts([["Automation", html`<a class="link" href="${hrefOf("trigger", { index: m.index })}">${m.id ?? MANAGER_NAME}</a>`], ["Runs", html`<span>${m.pattern === "0 6 * * 1" ? "Mondays 06:00" : html`<span class="code">${m.pattern}</span>`} ${m.tz ?? "UTC"}${m.off ? ", off" : ""}</span>`], ["In", html`<span class="code">${insightsFullPaths(v) ? m.folder : shownPath(m.folder)}</span>`], ["Paid from", m.project !== null ? ptag(v, m.project) : payload(v).projectsUnreadable === true ? "not known, the projects file does not load" : "no project"]])}${steps}`, { sub: m.off ? "set up, and off" : "on" });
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
  const body = (inner) => card("Every plan that was written", inner);
  if (allocationOf(v)?.kind === "unreachable") return body(say(SPLIT_UNREAD_TEXT));
  if (allocationOf(v) === null) return body(say(splitNoAmountText(null)));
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
  return reasons.length === 0 ? html`` : card("Why the plan says so, in full", html`<ul class="rs-l">${reasons.map(([id, text]) => html`<li>${ptag(v, id)}<span>${escapeInterpreted(String(text))}</span></li>`)}</ul>${note("Written by the portfolio job. Shown to operators only.")}`);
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
  return card("The envelope, and its form", html`${facts([
    ["Window", `${PER[e.window] ?? e.window}, ${dollars(e.totalUsd)}`],
    ["Plans", e.enabled ? v.role === "agent" ? `allowed; from whom is ${LEFT_OUT_TEXT}` : `allowed, from ${(e.writers ?? []).map((w) => WRITERS[w] ?? w).join(" and ") || "nobody"}` : "not allowed"],
    ["A step", `at most ${e.maxStepPct} points, ${e.minIntervalHours} hours apart`],
    ["A plan lasts", `at most ${plural(e.maxPlanDays, "day")}`],
    ["Floors", named(e.floorsUsd, dollars)],
    ["Default weights", named(e.defaultWeights, (n) => n)],
    v.role === "operator" && shownFile !== null ? ["File", html`<span class="code">${insightsFullPaths(v) ? shownFile : shownPath(shownFile)}</span>`] : null,
    same.length > 0 ? [list(same), "the same envelope"] : null,
    other.length > 0 ? [list(other), html`${ui.badge("attention", "another envelope")}`] : null,
    silent.length > 0 ? [list(silent), v.role === "agent" ? `which one it has is ${LEFT_OUT_TEXT}` : "does not say which one it has"] : null,
  ])}${payload(v).hostsReadInPart === true || payload(v).hostsUnreadable ? note("Not every machine answered, so one that has another envelope may be missing here.") : null}${splitChanges(v) ? fold("Edit the envelope", form, { open: true }) : canAct(v) ? note(noChangeText(v, "envelope file")) : null}`);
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

// ---- the first screen (issue #1716, the WorkSpendSplitCalm card) -------------------------------------------------------------------------

const cents = (micros) => { const words = usd(micros); return words.endsWith(".00") ? words.slice(0, -3) : words; };
const behind = (label, id) => html`<a class="link" href="#p-wsbs-${id}">${label}</a>`;
/** A project's share as one bar: its share, what it paid of it, what it paid over it, and a mark at what it always gets. */
function gotBar(r, most) {
  const at = (n) => Math.round((1000 * (whole(n) ?? 0)) / most) / 10;
  const spent = whole(r.spent), share = whole(r.allocation), over = overOf(r);
  const kept = over ? share : spent;
  return html`<svg height="22" width="100%" aria-hidden="true">${share > 0 ? html`<rect class="sl-s" width="${at(share)}%" height="22" rx="7"/>` : null}${kept > 0 ? html`<rect class="sl-p" x="0" y="5" width="${Math.max(0.5, at(kept))}%" height="12" rx="5"/>` : null}${over ? html`<rect class="sl-o" x="${at(share)}%" y="5" width="${Math.max(0.5, at(spent - share))}%" height="12" rx="5"/>` : null}${r.floor > 0 ? html`<line class="sl-f" x1="${at(r.floor)}%" x2="${at(r.floor)}%" y1="0" y2="22"/>` : null}</svg>`;
}
/** Where there is no share to draw the cards that lead to the parts behind them are not there either, so what can still be done has its way here. */
function stillThere(v) {
  const written = (payload(v).allocation?.log ?? []).length > 0 ? ui.btn({ label: "Every plan that was written", href: "#p-wsbs-histall", kind: "sm" }) : null;
  if (v.role !== "operator") return written === null ? null : acts(written);
  const p = payload(v).allocation, manager = managerState(v).state === "on" ? "on" : "manager";
  const way = (label, id) => ui.btn({ label, href: `#p-wsbs-${id}`, kind: "sm" });
  return acts(way(removeSplit(v) === null ? "The portfolio manager" : "Remove the split", manager),
    Object.keys(p?.state?.reasons ?? {}).length > 0 ? way("Why the plan says so", "reasons") : null, splitChanges(v) && envelopeOf(p) !== null ? way("Set priorities", "prio") : null, written);
}
/** `p-wsbs-share`: each project's share of the envelope, and what it paid of it. */
export function splitShare(v) {
  const a = allocationOf(v), title = "Who gets what", none = splitNoAmountText(a);
  if (none !== null) return card(title, html`${say(none)}${stillThere(v)}`);
  if (a.stateProblem) return card(title, html`${say(`${a.stateProblem === "newer" ? "A newer pi-dispatch wrote the split that is stored" : "The split that is stored could not be read"}, so who gets what is not known here.`)}${stillThere(v)}`, { end: behind("In numbers", "table") });
  const change = splitChanges(v) && envelopeOf(payload(v).allocation) !== null;
  const end = change ? ui.btn({ label: "Set priorities", href: "#p-wsbs-prio", kind: "sm", icon: "edit" }) : behind("In numbers", "table");
  const rows = a.rows.filter((r) => !v.query?.project || r.id === v.query.project).sort((x, y) => Number(x.id === "_other") - Number(y.id === "_other") || (y.allocation ?? 0) - (x.allocation ?? 0));
  const given = a.rows.reduce((sum, r) => sum + (r.allocation ?? 0), 0);
  const sub = a.state === null ? `${cents(a.totalMicros)} ${PER[a.window] ?? "in its window"}, and no plan gives it out now` : `${cents(given)} of ${cents(a.totalMicros)} ${PER[a.window] ?? "in its window"} is given out`;
  if (rows.length === 0) return card(title, say("The envelope does not name this project, so it has no share of its own."), { sub, end });
  const most = Math.max(1, ...a.rows.flatMap((r) => [r.allocation ?? 0, r.spent ?? 0, r.floor ?? 0]));
  const over = rows.some(overOf), floors = rows.some((r) => r.floor > 0);
  const line = (r) => html`<li><a href="#p-wsbs-table">${ptag(v, r.id)}${gotBar(r, most)}<span class="sl-n"><b>${usd(r.spent)}</b> ${a.state === null ? "paid" : `of ${whole(r.allocation) === null ? "a share not known" : cents(r.allocation)}`}${overOf(r) ? html`<em>over by ${usd(r.spent - r.allocation)}</em>` : null}</span></a></li>`;
  return card(title, html`<ul class="spl">${rows.map(line)}</ul><p class="sl-k">${a.state === null ? null : html`<span><i class="sl-k1"></i>its share</span>`}<span><i class="sl-k2"></i>paid</span>${over ? html`<span><i class="sl-k3"></i>over</span>` : null}${floors ? html`<span><i class="sl-k4"></i>it always gets this</span>` : null}</p>${a.state === null ? note("No plan is in force, so the default weights hold.") : null}`, { sub, end });
}

/** `p-wsbs-who`: who may write a plan, a switch each, and the one press that stops them all. An operator's alone, as its setup is. */
export function splitWho(v) {
  if (v.role !== "operator") return html``;
  const m = managerState(v), a = allocationOf(v), e = envelopeOf(payload(v).allocation);
  if (a?.kind !== "live" && m.state !== "on") return html``;
  const change = splitChanges(v), on = m.state === "on" && !m.off;
  const runs = m.pattern === "0 6 * * 1" ? "every Monday, from what each project spent and delivered" : "on its schedule, from what each project spent and delivered";
  const manager = m.state === "unread" ? ["The portfolio manager", "the triggers file could not be read, so whether it runs is not known", null]
    : m.state === "on" ? ["The portfolio manager", m.off ? "switched off" : runs, ui.switchHtml({ action: change ? (on ? "trigger-off" : "trigger-on") : null, hidden: [["index", m.index, "int"]], on, label: "The portfolio manager" })]
      : ["The portfolio manager", "a weekly job, not set up", change ? ui.btn({ label: "Set it up", href: "#p-wsbs-manager", kind: "sm" }) : null];
  const writers = e?.writers ?? [], mine = e?.enabled === true && writers.includes("operator-session"), alone = mine && writers.length === 1;
  const hand = e === null ? null : ["You", !e.enabled ? "the envelope allows no plan" : alone ? "with Set priorities. Nobody else may, so stop every plan to end it" : mine ? "with Set priorities" : "the envelope does not allow it",
    ui.switchHtml({ action: change && e.enabled && !alone ? "envelope-set" : null, structured: "envelope", fields: change && e.enabled && !alone ? envelopeFields({ ...e, writers: mine ? writers.filter((w) => w !== "operator-session") : [...writers, "operator-session"] }, { enabled: true }) : null, on: mine, label: "You" })];
  const stop = !change || e === null ? null : e.enabled ? acts(html`<form class="act" data-action="envelope-set" data-structured="envelope" autocomplete="off">${envelopeFields(e, { enabled: false })}${ui.btn({ type: "submit", kind: ["sm", "ghost"], label: "Stop every plan" })}</form>`) : note(html`Plans are stopped, so the default weights hold. ${behind("Allow them in the envelope", "envall")}`);
  return card("Who writes the plan", html`<ul class="setl">${[manager, hand].filter(Boolean).map(setRow)}</ul>${stop}`, { end: m.state === "on" ? behind("Its setup", "on") : change ? behind("Its setup", "manager") : null });
}

const BEFORE_SHOWN = 2;
/** `p-wsbs-hist`: the last plans that are not in force: one to go back to, and why one was refused. */
export function splitBefore(v) {
  const p = payload(v).allocation, title = "Before this one", end = behind("All of them", "histall");
  if (allocationOf(v)?.kind !== "live") return html``;
  const rows = p.log ?? [], now = rowInForce(rows, p.state), change = splitChanges(v);
  const before = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => i !== now && r.outcome !== "duplicate");
  if (before.length === 0) return card(title, say(rows.length === 0 ? "No plan was written yet." : "This is the first plan."), rows.length === 0 ? {} : { end });
  const seen = ["refused", "apply-failed"];
  // The newest one, and the newest of the other kind, so that a refusal does not hide what a person can go back to.
  const first = before[0], other = before.find(({ r }) => seen.includes(r.outcome) !== seen.includes(first.r.outcome)) ?? before[1];
  const line = ({ r, i }) => {
    const bad = seen.includes(r.outcome), [, word] = SPLIT_OUTCOME_WORDS[r.outcome] ?? ["idle", r.outcome ?? NOT_KNOWN];
    const why = r.reason ? PLAN_REASON_TEXT[r.reason]?.sentence ?? `A newer worker recorded ${r.reason}.` : null;
    return {
      mark: bad ? ui.mark("fix") : "done", title: bad ? (r.outcome === "refused" ? "One was refused" : "One was not written") : r.planId ? `Plan ${r.planId}` : r.weights ? "The default weights" : word,
      small: bad ? html`${when(r.at)}${why === null ? null : html`: ${why}`}` : html`${when(r.at)}, by ${WRITERS[r.writer] ?? r.writer}`, href: "#p-wsbs-histall",
      button: bad ? ui.btn({ label: "Why", href: "#p-wsbs-histall", kind: ["sm", "ghost"] }) : change && r.weights ? ui.actForm({ action: "allocation-revert", hidden: [["index", i, "int"]], label: "Go back to it", icon: "rerun" }) : null,
    };
  };
  return card(title, ui.lineList([first, other].filter(Boolean).slice(0, BEFORE_SHOWN).sort((x, y) => x.i - y.i).map(line), { say: true }), { end });
}

const REASONS_SHOWN = 3;
/** `p-wsbs-why`: which plan is in force, who wrote it and until when, and what it says of each project, which only an operator reads. */
export function splitWhy(v) {
  const p = payload(v).allocation, a = allocationOf(v);
  if (a?.kind !== "live") return html``;
  if (a.state === null) return a.stateProblem ? html`` : card("The plan", say("None is in force, so each project gets its floor and its default weight's part of the rest."));
  const reasons = v.role === "operator" ? Object.entries(p.state?.reasons ?? {}) : [];
  const until = planLeft(p.state?.validUntil, v.now);
  const by = WRITERS[a.state.writer] ?? a.state.writer;
  const words = html`${a.state.planId ? `Plan ${a.state.planId}` : "The default weights"}, written by ${by}${v.role === "agent" ? "" : html` ${when(p.state?.appliedAt)}`}. ${v.role === "agent" && until === null ? `When, and until when, is ${LEFT_OUT_TEXT}.` : until === null ? "It stands until another." : until === "ended" ? "It ended, so the default weights return." : html`It ends ${wholeTime(p.state.validUntil)}.`}${a.state.clamped ? " It asked for a larger step than the envelope allows." : ""}`;
  if (reasons.length === 0) return card("The plan", html`<p class="kn-w">${words}</p>`, { end: behind("In numbers", "table") });
  // An agent's words: escaped, and what a terminal or a bidi mark would do is spelled out.
  return card("Why the plan says so", html`${ui.lineList(reasons.slice(0, REASONS_SHOWN).map(([id, text]) => ({ mark: "flag", title: id === "_other" ? "every other project" : id, small: escapeInterpreted(String(text)), href: "#p-wsbs-reasons" })), { say: true })}${moreLink(reasons.length - REASONS_SHOWN, "#p-wsbs-reasons")}${note(words)}`);
}

/** `p-wsbs-env`: what may be split and how fast a plan may move it, a line each. */
export function splitEnv(v) {
  const p = payload(v).allocation, a = allocationOf(v), e = envelopeOf(p);
  if (e === null) return html``;
  const hosts = p.hosts ?? payload(v).hosts ?? [], href = "#p-wsbs-envall";
  const other = hosts.filter((h) => h.fpEnvelope && h.fpEnvelope !== p.digest), silent = hosts.filter((h) => !h.fpEnvelope);
  const part = payload(v).hostsReadInPart === true || payload(v).hostsUnreadable;
  const same = v.role === "agent" && other.length === 0 ? LEFT_OUT_TEXT : !p.digest || hosts.length === 0 || part && other.length === 0 ? NOT_KNOWN : other.length > 0 ? html`${ui.mark("fix", { word: "Another one" })} another on ${other.map((h) => h.name).join(", ")}` : silent.length > 0 ? `${plural(silent.length, "machine")} does not say`.replace(/^(\d\d+|[2-9]) machines does/, "$1 machines do") : "the same";
  const refused = a?.kind !== "live" ? undefined : a.refusals === null ? null : a.refusals["allocation-cap"] ?? 0;
  const lines = settingLines([
    { name: capitalised(PER[e.window] ?? "Its window"), value: cents(e.totalMicros ?? Number(e.totalUsd) * 1e6), own: true, href },
    { name: "A step moves", value: `at most ${e.maxStepPct ?? NOT_KNOWN} points`, href },
    { name: "A plan lasts", value: `at most ${plural(e.maxPlanDays ?? 0, "day")}`, href },
    { name: "On every machine", value: same, href },
    refused === undefined ? null : { name: "Jobs it refused", value: refused === null ? null : `${refused} ${OF_WINDOW[a.window] ?? "in its window"}`, href: "#p-wsbs-counts" },
  ], { label: "The envelope" });
  return card("The envelope", html`${lines}${splitChanges(v) ? acts(ui.btn({ label: "Change the envelope", href, kind: "sm" })) : canAct(v) ? note(noChangeText(v, "envelope file")) : null}`);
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
