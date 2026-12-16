/**
 * The Dispatchers tab of Triggers (issue #1097, the DispatcherShadow card): one dispatcher's page in shadow mode, chosen
 * by `?id=` (the first in the file when none is named). Its banner and the dispatchers to choose from, four numbers
 * (events admitted, decisions against its day count, answered with proof, what it would have done), what it reads, how
 * it decides, its day counts and its journal, newest first. An operator on a writable console also gets Pause or Resume.
 *
 * Everything drawn comes from `dispatchers-view.mjs`, which hands a viewer no event field and no response id.
 *
 * Issue #789 (the DispatcherWorkflow card): a workflow dispatcher's page instead. How its steps run, its last workflows,
 * and with `?wf=` one workflow's steps, totals and checkpoint (its size and the step that wrote it, never its words). An
 * operator on a writable console also gets Pause, Resume and Cancel for that workflow. The shadow panels draw nothing
 * there, and the workflow panels nothing on a shadow page.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, usdText, exactTimeHtml, timeHtml } from "./common.mjs";
import { REASONS } from "@edgehero/pi-dispatch/reason-catalog";
import { hrefOf } from "../addresses.mjs";

/** The page's fixed words (the card's). */
export const DISPATCHER_WORDS = Object.freeze({
  workflow: "Each event its watch rules admit starts a workflow, or wakes one that waits for it. A step runs in a fresh read-only container with the task, the events and the last checkpoint, and ends by saying when it wants to wake: after a time within its reviewed range, or on one of its reviewed events. The host does the waiting and the waking, with no model call.",
  checkpoint: "A checkpoint is the last step's own notes for the next one: data, never instructions. Its words are not shown here.",
  shadow: "It reads its watch rules, decides each event they admit in a fresh decision container, and writes each decision to its journal. It starts no job and proposes nothing: the journal says what it would have done. Starting jobs comes in a later step.",
  proof: "A response id proves a paid decision was answered. Its absence proves nothing, so that decision stays uncertain and its hold stays spent.",
  hold: "Each paid call holds one decision and its cap before it is made. An uncertain one stays held for its day.",
  perEvent: "One fresh decision container, through the watch decision path",
  others: "Other inputs (forge events, deploys, CloudWatch) wait for OQ-055",
});

const dataOf = (view) => view?.data?.dispatchers ?? null;
const rowOf = (view) => dataOf(view)?.one?.row ?? null;
/** The row of a shadow page, or null: the shadow panels draw nothing on a workflow dispatcher's page. */
const shadowRowOf = (view) => { const row = rowOf(view); return row && row.mode !== "workflow" ? row : null; };
/** The row of a workflow dispatcher's page, or null. */
const workflowRowOf = (view) => { const row = rowOf(view); return row && row.mode === "workflow" ? row : null; };
const n = (value) => (Number.isSafeInteger(value) ? value : 0);
const plural = (count, word, many = `${word}s`) => `${count} ${count === 1 ? word : many}`;
const pageHref = (view, id) => ui.pageHref(view.pages, "dispatchers", { id }) ?? hrefOf("dispatchers", { id });

/** Why the page has nothing to draw, or null. */
function emptyText(data) {
  if (!data || data.unavailable) return "The dispatchers could not be read. This is not an empty list.";
  const list = data.list ?? {};
  if (list.unreadable) return `The triggers file ${list.unreadable}, so its dispatchers are not shown. This is not an empty list.`;
  if (list.invalid) return `The triggers file does not load${list.newer ? ": a newer pi-dispatch wrote it" : ""}, so its dispatchers are not shown.`;
  if (!list.rows?.length) return "No dispatchers: the triggers file declares none. A dispatcher is written by hand in its dispatchers block.";
  if (data.one?.refusal) return `No such page: ${data.one.refusal}.`;
  if (data.one?.missing) return "No dispatcher of that id in the triggers file.";
  return null;
}

/** p-de-banner: shadow mode, the dispatchers to choose from, and a pause. */
export function dispatcherBanner(view) {
  const data = dataOf(view);
  const why = emptyText(data);
  if (why !== null) return ui.card({ title: "Dispatchers", body: html`<p class="note">${why}</p>` });
  const row = rowOf(view);
  const choose = data.list.rows.length > 1
    ? html`<p class="de-choose">${ui.icon("flows", { size: "sm" })}${data.list.rows.map((r) => (r.id === row.id ? html`<b>${r.id}</b> ` : html`<a class="link" href="${pageHref(view, r.id)}">${r.id}</a> `))}</p>`
    : null;
  const paused = row.paused
    ? ui.banner({ status: "attention", icon: "pause", title: "Paused", body: row.paused.by ? html`By ${row.paused.by} at ${exactTimeHtml(row.paused.at)}. New events are journaled as paused and nothing is called until a person resumes it.` : "New events are journaled as paused and nothing is called until a person resumes it." })
    : null;
  const mode = row.mode === "workflow" ? ui.banner({ status: "idle", icon: "flows", title: "Workflow mode", body: DISPATCHER_WORDS.workflow }) : ui.banner({ status: "idle", icon: "eye", title: "Shadow mode", body: DISPATCHER_WORDS.shadow });
  const wfNote = row.mode === "workflow" && data.one?.wfMissing ? ui.banner({ status: "attention", icon: "attention", title: "No such workflow", body: "It never started, or it ended more than 15 days ago. Its dispatcher's last workflows are listed below." }) : null;
  return html`${choose}${mode}${paused}${wfNote}<p class="de-purpose">${row.purpose}</p>`;
}

/** The title bar's end: the mode, and Pause or Resume for an operator on a writable console. */
export function dispatcherTitleEnd(view) {
  const row = emptyText(dataOf(view)) === null ? rowOf(view) : null;
  if (!row) return null;
  const control = canAct(view) && view.role === "operator"
    ? row.paused
      ? ui.actForm({ action: "dispatcher-resume", hidden: [["id", row.id]], label: "Resume", kind: [], icon: "play" })
      : ui.actForm({ action: "dispatcher-pause", hidden: [["id", row.id]], label: "Pause", kind: ["ghost"], icon: "pause" })
    : null;
  return html`${row.mode === "workflow" ? ui.badge("idle", "Workflow mode", { icon: "flows" }) : ui.badge("idle", "Shadow mode", { icon: "eye" })}${control}`;
}

const kpiCard = (title, value, label, foot) => ui.card({ title, body: html`${ui.kpi(value, label)}<p class="de-kp">${foot}</p>` });
const todayOf = (row) => row?.today ?? null;

/** p-de-events: today's admitted events. */
export function dispatcherEvents(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = todayOf(row);
  if (!t) return kpiCard("Events admitted", "?", "today", "Its counts could not be read.");
  const others = [n(t.paused) ? `${n(t.paused)} while paused` : null, n(t.refused) ? `${n(t.refused)} refused` : null].filter(Boolean);
  return kpiCard("Events admitted", n(t.admitted), "today", html`by watch rule${row.inputs.length > 1 ? "s" : ""} ${row.inputs.join(", ")}${others.length ? `; ${others.join(", ")}` : ""}`);
}

/** p-de-decisions: decisions held today against the day count. */
export function dispatcherDecisions(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = todayOf(row);
  if (!t) return kpiCard("Decisions", "?", `of ${row.limits.decisionsPerDay} a day`, "Its counts could not be read.");
  return kpiCard("Decisions", n(t.decisions), `of ${row.limits.decisionsPerDay} a day`, n(t.capped) ? `${plural(n(t.capped), "event")} capped at its day limit, before any call` : "none capped at its day limit");
}

/** p-de-answered: decisions answered with a response id, and the uncertain ones. */
export function dispatcherAnswered(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = todayOf(row);
  if (!t) return kpiCard("Answered", "?", "with a response id", "Its counts could not be read.");
  const rest = [`${n(t.uncertain)} uncertain: no response id`, n(t.reviewNeeded) ? `${n(t.reviewNeeded)} for review` : null].filter(Boolean).join("; ");
  return kpiCard("Answered", n(t.answered), "with a response id", rest);
}

/** p-de-would: what its proven answers would have done, per option. */
export function dispatcherWould(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = todayOf(row);
  const would = t?.would ?? {};
  // An option the file gives words for is something it would have done; one without is an answer that does nothing.
  const acting = row.options.filter((option) => row.would[option] && n(would[option]) > 0);
  const total = acting.reduce((sum, option) => sum + n(would[option]), 0);
  const words = acting.map((option) => `${n(would[option])} ${row.would[option]}`);
  const quiet = row.options.filter((option) => !row.would[option] && n(would[option]) > 0).map((option) => `${n(would[option])} ${option}`);
  const foot = [...words, ...quiet].join(", ") || "no answer over its threshold yet today";
  return kpiCard("Would have", t ? total : "?", total === 1 ? "time it would have acted" : "times it would have acted", html`${foot}; in shadow, nothing was started`);
}

/** p-de-inputs: the watch rules it reads. */
export function dispatcherInputs(view) {
  const row = rowOf(view);
  if (!row) return null;
  const items = row.inputs.map((rule) => html`<li>${ui.icon("done", { size: "sm" })}<a class="link code" href="${ui.pageHref(view.pages, "watch", { rule }) ?? hrefOf("watch", { rule })}">${rule}</a><span>${row.inputsOff?.includes(rule) ? "a watch rule, switched off: it admits no event until it is on again" : "a watch rule: each event it admits"}</span></li>`);
  return ui.card({ title: "What it reads", sub: "watch rules", body: html`<ul class="de-list">${items}<li>${ui.icon("clock", { size: "sm" })}<span>${DISPATCHER_WORDS.others}</span></li></ul>` });
}

/** p-de-model: how it decides. */
export function dispatcherModel(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const thresholds = row.options.map((option) => (row.thresholds[option] === undefined ? `${option} (no threshold: never acted on)` : `${option} at ${row.thresholds[option]} or more`)).join(", ");
  return ui.card({ title: "How it decides", body: ui.facts([
    ["Model", html`<span class="code">${row.model}</span>, admitted as a watch rule admits a decision model`],
    ["Per event", `${DISPATCHER_WORDS.perEvent}, at most $${row.maxCostUsd}`],
    ["Answers", thresholds],
  ], { cols: 1 }) });
}

/** p-de-counts: decisions and dollars against its own day limits. */
export function dispatcherCounts(view) {
  const row = shadowRowOf(view);
  if (!row) return null;
  const t = todayOf(row);
  if (!t) return ui.card({ title: "Day counts", body: html`<p class="note">Its counts could not be read. This is not zero.</p>` });
  const spent = n(t.heldMicros) + n(t.settledMicros);
  const decisions = `Decisions ${n(t.decisions)} of ${row.limits.decisionsPerDay}`;
  const dollars = `Spend ${usdText(spent)} of $${row.limits.maxUsdPerDay}${n(t.heldMicros) ? `, ${usdText(n(t.heldMicros))} of it held` : ""}`;
  return ui.card({ title: "Day counts", sub: "its own, beside the deployment's", body: html`<p class="de-meter">${decisions}</p>${ui.meter({ value: n(t.decisions), max: row.limits.decisionsPerDay, label: decisions })}<p class="de-meter">${dollars}</p>${ui.meter({ value: spent, max: row.limits.maxUsdPerDayMicros, label: dollars })}<p class="de-foot">${DISPATCHER_WORDS.hold}</p>` });
}

/** One journal row's proof cell. */
function proofOf(event) {
  if (event.phase === "answered" || (event.proof === "answered" && event.phase === "review-needed")) return ui.badge("ok", event.responseId ? `answered (${event.responseId})` : "answered", { icon: "done" });
  if (event.phase === "uncertain") return ui.badge("attention", "uncertain: no response id", { icon: "attention" });
  if (event.phase === "dispatching") return ui.badge("running", "deciding", { icon: "running" });
  if (event.phase === "admitted") return ui.badge("idle", "queued", { icon: "clock" });
  return ui.badge("idle", "no call", { icon: "minus" });
}

/** What the journal says was asked and answered. */
function askedOf(event) {
  if (event.would) return html`<span class="code">act</span> <b>${event.would}${Number.isFinite(event.probability) ? ` ${event.probability.toFixed(2)}` : ""}</b>`;
  if (["capped", "paused", "refused", "lost"].includes(event.phase)) return html`<span class="muted">no decision</span>`;
  if (event.phase === "admitted" || event.phase === "dispatching") return html`<span class="muted">not yet</span>`;
  return html`<span class="code">act</span> <span class="muted">${event.reason === "decision-below-threshold" ? "under its threshold" : "no usable answer"}</span>`;
}

/** What it would have done, in the operator's words where the file gives them. */
function wouldOf(event, row) {
  if (event.would && event.phase === "answered") return row.would[event.would] ?? `nothing (${event.would})`;
  if (event.phase === "capped") return "nothing: its day limit held it";
  if (event.phase === "paused") return "nothing: paused";
  if (event.phase === "refused" || event.phase === "lost") return `nothing: ${REASONS[event.reason]?.sentence ? event.reason : "not decided"}`;
  return "nothing";
}

/** p-de-journal: newest first. */
export function dispatcherJournal(view) {
  const data = dataOf(view);
  const row = shadowRowOf(view);
  if (!row) return null;
  if (data.one?.journalUnavailable) return ui.card({ title: "Journal", body: html`<p class="note">Its journal could not be read. This is not an empty journal.</p>` });
  const operator = view.role === "operator";
  const rows = (row.journal ?? []).map((event) => ({
    mark: event.phase === "uncertain" ? "attention" : null,
    cells: [
      { html: exactTimeHtml(event.at), when: true },
      { html: html`<span class="code">${event.ruleId}</span>${Number.isSafeInteger(event.count) ? ` · ${plural(event.count, "match", "matches")}` : ""}${operator && event.state ? html`<span class="de-fields">${Object.entries(event.state).filter(([key]) => !["count", "window"].includes(key)).map(([key, value]) => html` <span class="code">${key}=${String(value)}</span>`)}</span>` : null}` },
      { html: askedOf(event) },
      wouldOf(event, row),
      { html: proofOf(event) },
      { html: Number.isSafeInteger(event.chargeMicros) && event.chargeMicros > 0 ? html`${usdText(event.chargeMicros)}${event.phase === "uncertain" ? " held" : ""}` : html`<span class="muted">nothing</span>`, num: true },
    ],
  }));
  return ui.card({ title: "Journal", sub: "newest first; what it would have done, in shadow", flush: true, body: html`${ui.tbl({ caption: "Decision journal", heads: ["At", "Event", "Asked", "Would have", "Proof", { label: "Cost", num: true }], rows, stack: true, empty: "No event yet: its watch rules have admitted none since it was declared." })}<p class="de-foot de-pad">${DISPATCHER_WORDS.proof}</p>` });
}

const SHORT = (wfId) => (typeof wfId === "string" ? wfId.slice(0, 8) : "");
const wfHref = (view, id, wf) => ui.pageHref(view.pages, "dispatchers", { id, wf }) ?? hrefOf("dispatchers", { id, wf });

/** A workflow's phase as a badge, in the page's words. */
export function workflowPhaseBadge(wf) {
  switch (wf.phase) {
    case "starting": return ui.badge("running", "starting", { icon: "running" });
    case "woken": return ui.badge("running", wf.wokenBy === "event" ? "woken by an event" : "woken by its timer", { icon: "running" });
    case "running": return ui.badge("running", `running step ${wf.step}`, { icon: "running" });
    case "waiting": return ui.badge("idle", "waiting", { icon: "clock" });
    case "paused": return ui.badge("attention", "paused", { icon: "pause" });
    case "review": return ui.badge("attention", "stopped for a person", { icon: "attention" });
    case "finished": return ui.badge("ok", "finished", { icon: "done" });
    default: return ui.badge("idle", wf.phase, { icon: "minus" });
  }
}

/** Why a workflow stopped or ended, in the catalog's words, or null. */
function reasonOf(wf) {
  if (wf.reason && REASONS[wf.reason]) return REASONS[wf.reason].sentence;
  if (wf.phase === "review") return "Its last step asked for a person.";
  return null;
}

/** p-de-wf-how: how its steps run, its waits and its bounds. */
export function dispatcherWorkflowHow(view) {
  const row = workflowRowOf(view);
  if (!row) return null;
  const w = row.workflow;
  const events = w.wake.events.length ? w.wake.events.map((e) => html`<span class="code">${e}</span> `) : "none: it waits for a time alone";
  return ui.card({ title: "How it runs", body: ui.facts([
    ["Each step", html`<span class="code">${row.model}</span>, at most $${row.maxCostUsd}, ${w.maxTurns} turns and ${w.maxMinutes} minutes, read-only, in a fresh container`],
    ["Waits", `${w.wake.minMinutes} to ${w.wake.maxMinutes} minutes, or until an event`],
    ["Wakes on", html`${events}`],
    ["Checkpoint", `at most ${w.checkpointMaxBytes} bytes of notes and facts, handed to the next step as data`],
    ["Bounds", `at most ${w.limits.maxActive} open at once; each at most ${w.limits.maxSteps} steps, $${w.limits.maxUsdPerWorkflow}, ${w.limits.maxAgeHours} hours and ${w.limits.maxWakesPerHour} wakes an hour`],
  ], { cols: 1 }) });
}

/** p-de-workflows: its last workflows, newest first. */
export function dispatcherWorkflows(view) {
  const data = dataOf(view);
  const row = workflowRowOf(view);
  if (!row) return null;
  if (data.one?.workflowsUnavailable) return ui.card({ title: "Workflows", body: html`<p class="note">Its workflows could not be read. This is not an empty list.</p>` });
  const list = row.workflows ?? [];
  if (!list.length) return ui.card({ title: "Workflows", body: html`<p class="note">No workflows yet: the next event its watch rules admit starts one.</p>` });
  const rows = list.map((wf) => ({
    mark: wf.phase === "review" ? "attention" : null,
    cells: [
      { html: wf.wfId === row.selected?.wfId ? html`<b class="code">${SHORT(wf.wfId)}</b>` : html`<a class="link code" href="${wfHref(view, row.id, wf.wfId)}">${SHORT(wf.wfId)}</a>` },
      { html: workflowPhaseBadge(wf) },
      { html: html`${wf.step}`, num: true },
      { html: wf.phase === "waiting" && wf.wakeAt ? html`${exactTimeHtml(wf.wakeAt)}${wf.wakeEvents.length ? html`<span class="muted"> or ${wf.wakeEvents.join(", ")}</span>` : ""}` : html`<span class="muted">none</span>` },
      { html: html`${usdText(wf.spentMicros)}`, num: true },
      { html: timeHtml(wf.updatedAt), when: true },
    ],
  }));
  return ui.card({ title: "Workflows", sub: `its last ${plural(list.length, "workflow")}, newest first`, flush: true, body: ui.tbl({ caption: "Workflows", heads: ["Workflow", "Phase", { label: "Steps", num: true }, "Next wake", { label: "Spent", num: true }, "Updated"], rows }) });
}

/** p-de-steps: one workflow's steps, oldest first. */
export function dispatcherWorkflowSteps(view) {
  const row = workflowRowOf(view);
  const wf = row?.selected;
  if (!wf) return null;
  const said = { wait: "wait", finish: "finish", review: "stop for a person" };
  const rows = wf.steps.map((s) => ({
    mark: s.reason ? "attention" : null,
    cells: [
      { html: html`${s.n}`, num: true },
      { html: exactTimeHtml(s.endedAt), when: true },
      { html: html`${said[s.next] ?? s.next}${s.next === "wait" && Number.isSafeInteger(s.minutes) ? html`<span class="muted"> up to ${s.minutes} minutes</span>` : ""}` },
      { html: s.reason ? html`<span class="code">${s.reason}</span>` : html`<span class="muted">none</span>` },
      { html: html`${usdText(s.costMicros ?? 0)}`, num: true },
    ],
  }));
  const operator = view.role === "operator" && Array.isArray(wf.events) && wf.events.length
    ? html`<p class="note">Waiting for its next step: ${wf.events.map((e) => `${e.ruleId}${Number.isSafeInteger(e.count) ? ` (${plural(e.count, "match", "matches")})` : ""}`).join(", ")}</p>`
    : null;
  const why = reasonOf(wf);
  return ui.card({ title: `Workflow ${SHORT(wf.wfId)}`, sub: html`${workflowPhaseBadge(wf)}`, flush: true, body: html`${why ? html`<p class="note">${why}</p>` : null}${rows.length ? ui.tbl({ caption: `Steps of workflow ${SHORT(wf.wfId)}`, heads: [{ label: "Step", num: true }, "Ended", "It said", "Reason", { label: "Cost", num: true }], rows }) : html`<p class="note">No step has ended yet.</p>`}${operator}` });
}

/** p-de-totals: one workflow's spend, steps and age against its bounds, and a person's controls. */
export function dispatcherWorkflowTotals(view) {
  const row = workflowRowOf(view);
  const wf = row?.selected;
  if (!wf) return null;
  const L = row.workflow.limits;
  const spent = `Spent ${usdText(wf.spentMicros)} of $${L.maxUsdPerWorkflow}${wf.heldMicros ? `, ${usdText(wf.heldMicros)} more held` : ""}`;
  const steps = `Steps ${wf.step} of ${L.maxSteps}`;
  const control = canAct(view) && view.role === "operator" ? workflowControls(row, wf) : null;
  return ui.card({ title: "Totals", sub: "against its bounds", body: html`<p class="de-meter">${spent}</p>${ui.meter({ value: wf.spentMicros + wf.heldMicros, max: L.maxUsdPerWorkflowMicros, label: spent })}<p class="de-meter">${steps}</p>${ui.meter({ value: wf.step, max: L.maxSteps, label: steps })}${ui.facts([["Started", timeHtml(wf.startedAt)], ["Ends at the latest", Number.isSafeInteger(wf.startedAt) ? exactTimeHtml(wf.startedAt + L.maxAgeHours * 3_600_000) : "not known"]], { cols: 1 })}${control ? html`<p class="de-controls">${control}</p>` : null}` });
}

/** Pause, Resume or Cancel, as the workflow's phase allows. */
function workflowControls(row, wf) {
  const hidden = [["id", row.id], ["wf", wf.wfId]];
  const forms = [];
  if (["waiting", "woken", "starting"].includes(wf.phase)) forms.push(ui.actForm({ action: "workflow-pause", hidden, label: "Pause", kind: ["ghost"], icon: "pause" }));
  if (["paused", "review"].includes(wf.phase)) forms.push(ui.actForm({ action: "workflow-resume", hidden, label: "Resume", kind: [], icon: "play" }));
  if (!["finished", "expired", "cancelled", "refused"].includes(wf.phase)) forms.push(ui.actForm({ action: "workflow-cancel", hidden, label: "Cancel", kind: ["danger"], icon: "cancel" }));
  return forms.length ? html`${forms}` : null;
}

/** p-de-checkpoint: its size and the step that wrote it, never its words. */
export function dispatcherWorkflowCheckpoint(view) {
  const row = workflowRowOf(view);
  const wf = row?.selected;
  if (!wf) return null;
  const has = Number.isSafeInteger(wf.checkpointBytes) && wf.checkpointBytes > 0;
  const line = has ? `${wf.checkpointBytes} of ${row.workflow.checkpointMaxBytes} bytes${wf.checkpointStep ? `, written by step ${wf.checkpointStep}` : ""}` : ["cancelled", "refused", "expired"].includes(wf.phase) ? "Deleted when the workflow ended." : "None yet.";
  return ui.card({ title: "Checkpoint", body: html`<p class="de-meter">${line}</p><p class="note">${DISPATCHER_WORDS.checkpoint}</p>` });
}
