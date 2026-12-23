import { modelRolesTelemetryOf, roleChoiceOf } from "@edgehero/pi-dispatch/run-history";
import { modelChoiceSentence, providerFailureSentence } from "../../model-words.mjs";
import { loadedOf } from "../../loaded-words.mjs";
import { providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import { notionalFloorPart, recordNotionalMicros, recordNotionalProviders } from "../../costs.mjs";
import { notionalBasisText } from "../../notional-basis.mjs";
import { drawnRunBillingLine } from "../../pool-cost-words.mjs";
import { modelIdProblem } from "@edgehero/pi-dispatch/model-ref";
import { recordedEgressProxy, recordedMainCredential } from "@edgehero/pi-dispatch/run-history";
import { BUNDLE_SKIPPED_TEXT, LIVE_SKIPPED_TEXT, STEER_SKIPPED_TEXT, recordSkips, bundleCountsText, bundleReceivedText, checkpointsText, recordBundle, recordRecovery, recoveredText, openshellCountsText, openshellHostsText, recordOpenshell, recordSecretsProfile, transcriptAbsentText } from "../../read-model.mjs";
import { CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { RECOVERY_CAP } from "@edgehero/pi-dispatch/recovery-queue";
import { sessionSavedOf } from "../run-api.mjs";
import { coresText } from "@edgehero/pi-dispatch/size-suggest";
import { VENUE_LABEL, recordReason } from "../../words.mjs";
import { EGRESS_PROXY_LOST_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { ARTIFACT_DROP_REASONS, ARTIFACT_DROP_TEXT, artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref, artifactPageHref } from "../../artifact-links.mjs";
import { pinControl } from "./pins.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { preText } from "../transcript.mjs";
import { NO_LIMIT_WORDS, isNoLimit } from "../../no-limit-words.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { cell, ageText, exactTimeHtml, clockHtml, timeHtml, msOf, usdText, count, RUN_ID_RE, runLink, targetLink, table, runCost, costText, capMicrosOf, outcomeText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { titled, facts, recordOf, kindLabel, hiddenRecord, refusedBeforeStart, withRun, nestedText, TRANSCRIPT_UNREAD_TEXT, councilLink } from "./run-parts.mjs";

/**
 * What the run page draws of a run's record once the run has ended (issue #1360, the WorkRun card), split out of `run.mjs`:
 * its facts, tokens and dollars, limits and resources, session, lineage, the files it kept and the variables it received.
 * The rules every panel keeps are in `../panels.mjs`'s header.
 */

/** Issue #1233: the class a job's roles settled on, in words. */
const ROLE_CLASS_WORDS = Object.freeze({ subscription: "a subscription", api: "billed per call", free: "free" });

/**
 * Issue #1233: which candidate each model role took on the host that ran it, the roles it left out and the class its
 * roles settled on, in one line: why two hosts' runs of one trigger cost differently. Null without a choice recorded.
 */
export function roleChoiceText(record) {
  const c = roleChoiceOf(record?.roleChoice);
  if (c === null) return null;
  const chosen = Object.entries(c.chosen).map(([role, ref]) => `${role} ${ref}`);
  const parts = [chosen.length > 0 ? chosen.join(", ") : "no role taken", c.omitted.length > 0 ? `left out: ${c.omitted.join(", ")}` : null, c.cls !== null ? `class: ${ROLE_CLASS_WORDS[c.cls]}` : null];
  return parts.filter(Boolean).join("; ");
}

/**
 * The run summary's skip rows (issue #712): "Steering" (why a steer-armed run took no message, the record's
 * `steerSkipped`) and "Live transcript" (why it had none, `liveSkipped`), each the closed enum and its sentence; no row
 * for a record that carries neither, so every other run renders byte-identical. A transcript whose read failed is "could
 * not be read" (issue #962), never one of the reasons a run has none.
 */
function skipRows(r, view) {
  const { liveSkipped, steerSkipped } = recordSkips(r);
  return [
    ["Steering", steerSkipped !== null ? `skipped: ${STEER_SKIPPED_TEXT[steerSkipped]}` : r.steered ? `armed: ${r.steered.delivered} delivered, ${r.steered.late} late, ${r.steered.withdrawn} withdrawn` : "not armed: its trigger sets no run.steer"],
    ["Live transcript", liveSkipped !== null ? `none: ${LIVE_SKIPPED_TEXT[liveSkipped]}` : view?.data?.transcript?.exists ? "streamed, kept 24 hours after the end" : view?.data?.transcript?.unreachable ? TRANSCRIPT_UNREAD_TEXT : transcriptAbsentText(r)],
  ];
}

/**
 * The run summary's "Egress proxy" row (issue #1147): what the running job's egress check did, the worker's rebuild
 * (`recordedEgressProxy`), each part said only as far as it is known. How many times it put the proxy back on the job's
 * network or granted it again where it sat; where the proxy was off the network at the end and could not be put back,
 * when and why, so the run's network errors are not read as the agent's; where its grant did not hold and the proxy could
 * not be taken off again, what the job could reach then; and where no check could read the proxy, that nothing could be
 * confirmed from then on. No row for a record without it, so every other run renders byte-identical.
 */
function egressProxyText(r) {
  const e = recordedEgressProxy(r.egressProxy);
  if (e === null) return null;
  const times = e.reattached === 1 ? "once" : e.reattached === 2 ? "twice" : `${e.reattached} times`;
  const back = e.reattached > 0 ? `Put back on this job's network, or granted again, ${times}.` : null;
  const stayed = { blocked: "the detach gate refused to take it off", failed: "its disconnect failed" };
  const lost = !e.lost ? null : e.lost.detach
    ? html`At ${clockHtml(msOf(e.lost.at))} its grant on this job's network did not hold: ${EGRESS_PROXY_LOST_TEXT[e.lost.why]}, and the proxy stayed on the network (${stayed[e.lost.detach]}), ${e.lost.why === "stale-grant-unremovable" ? "so the job may have reached what that grant names" : "so the job kept the allowlist's reach without its private endpoints"}.`
    : html`Left this job's network at ${clockHtml(msOf(e.lost.at))} and could not be put back: ${EGRESS_PROXY_LOST_TEXT[e.lost.why]}. The run's network errors from then on are not the agent's own.`;
  const unread = e.unread ? html`The egress check could not read the proxy from ${clockHtml(msOf(e.unread.at))} (removed, or not answering), so it could not confirm or restore this job's network; network errors from then on may be the proxy's.` : null;
  const parts = [back, lost, unread].filter((part) => part !== null);
  return html`${parts.map((part, i) => html`${i > 0 ? " " : ""}${part}`)}`;
}

/** What today's triggers file says the trigger matches, or nothing: an agent's copy keeps its name alone (issue #1359), and an empty clause would still name the file. */
function triggerMatchWords(view) {
  const trigger = view.data?.trigger;
  // Its own name first (issue #1359), as today's file has it.
  const said = trigger ? [trigger.name, trigger.phrase, trigger.label, trigger.pattern].filter(Boolean).join(", ") : "";
  return said === "" ? "" : `: ${said} (as the triggers file says now)`;
}

/**
 * The Run card's MCP row: what today's triggers file names, and only where nothing better is on the page. A record whose `loaded.mcp`
 * says what connected is the Loaded card's, and today's file beside it could disagree. Every other record says nothing of it (older,
 * `absent`, `invalid`, `cut`, stopped at the loader), so the row stands. An agent's page has no row: its copy has no `loaded`, so "the record
 * does not say" would be false of it, and the projection keeps no server's name, so it would read "none" of a trigger that names one.
 */
function triggerServersRow(view, r) {
  const trigger = view.data?.trigger;
  if (!trigger || view.role === "agent") return null;
  const servers = trigger.mcp?.length ? trigger.mcp.join(", ") : "none";
  return Array.isArray(loadedOf(r)?.mcp) ? null : `${servers} (as the triggers file says now; the record does not say which connected)`;
}

/**
 * The run summary's OpenShell rows (issue #712): "Sandbox policy" (the mode, the credential providers and placeholders
 * the sandbox was given) and "Rule hosts" (the hosts its policy admitted, with the count of any the record does not
 * list), the worker's rebuild (`recordOpenshell`: hosts held to the host-name charset), escaped by the renderer; and
 * "Secrets profile", the profile NAME run.secrets resolved through. No row for a record without the keys, so every
 * other run renders byte-identical. MCP connection state is no part of these fields: the record's `loaded.mcp` holds it (#800).
 */
function openshellRows(r) {
  const o = recordOpenshell(r);
  return [
    ["Sandbox policy", o !== null ? openshellCountsText(o) : null],
    ["Rule hosts", o !== null ? openshellHostsText(o) : null],
    ["Secrets profile", recordSecretsProfile(r)],
  ];
}

/**
 * The run summary's durable-run rows (issue #645): "Recovery of" (the base run, linked), "Recovery" (where it came from
 * and the runner's counts, or why an armed job ran without recovery) and "Checkpoints". Every value is `recordRecovery`'s
 * rebuild (integers, closed enums and a charset-checked id), so both roles see them; each row is null, and so not drawn,
 * when the record holds nothing for it, which keeps every record of a job that never armed `run.recover` byte-identical.
 */
export function recoveryRows(r) {
  const rec = recordRecovery(r);
  if (rec === null) return [];
  const said = [rec.recovered ? recoveredText(rec.recovered) : null, rec.recoverSkipped ? `recovery skipped (${rec.recoverSkipped}): ${nestedText("recoverSkipped", rec.recoverSkipped)}` : null].filter(Boolean);
  return [
    ["Recovery of", rec.recoveryOf !== null ? runLink(rec.recoveryOf) : null],
    ["Recovery", said.length > 0 ? said.join("; ") : null],
    ["Checkpoints", rec.checkpoints ? checkpointsText(rec.checkpoints) : null],
  ];
}

/**
 * The run summary's secret-bundle rows (issue #704): "Secret bundle" (the variable NAMES the run received and the bundle
 * they came from, the names a trigger's own run.secrets shadowed, and on an openshell venue how many were placeholders),
 * or why the run went without its project's bundle. `recordBundle`'s rebuild (names held to the environment-name
 * charset, a closed enum), escaped by the renderer like every record string; no row for a record that carries neither
 * key, so every run outside a bundled project renders byte-identical.
 */
function bundleRows(r) {
  const got = recordBundle(r);
  if (got === null) return [];
  const b = got.bundle;
  const said = b ? [bundleReceivedText({ ...b, variables: b.variables.filter((name) => !b.shadowed.includes(name)) }), b.shadowed.length > 0 ? `shadowed by the trigger's own run.secrets: ${b.shadowed.join(", ")}` : null, bundleCountsText(b) || null].filter(Boolean) : [];
  return [
    ["Secret bundle", said.length > 0 ? said.join("; ") : null],
    ["Bundle skipped", got.bundleSkipped !== null ? `${got.bundleSkipped}: ${BUNDLE_SKIPPED_TEXT[got.bundleSkipped]}` : null],
  ];
}

/** Lineage is identifiers only. A damaged record never supplies link targets or arbitrary text. */
function forkRows(record) {
  const f = record.fork;
  if (!f || typeof f !== "object" || typeof f.id !== "string" || typeof f.fromJob !== "string" || typeof f.fromEntry !== "string" || !/^[0-9a-f]{32}$/.test(f.id ?? "") || !RUN_ID_RE.test(f.fromJob ?? "") || !/^[0-9a-f]{8}$/.test(f.fromEntry ?? "") || !["before", "at"].includes(f.position)) return [];
  return [["Forked from", runLink(f.fromJob)], ["Fork point", `${f.position} ${f.fromEntry}`], ["Fork model", typeof f.model === "string" && modelIdProblem(f.model) === null ? f.model : null]];
}

export const recordSummary = withRun("Run", (r, view, source) => {
  const started = msOf(r.startedAt);
  const ended = msOf(r.endedAt);
  return html`${facts([
    ["Job", html`<span class="mono">${cell(r.jobId)}</span>`],
    ["Target", targetLink(r, view.env)],
    [kindLabel(r.kind), cell(r.kind)],
    ["Flow", cell(r.flow)],
    ["Outcome", outcomeText(r)],
    ["Reason", recordReason(r)],

    ["Exit code", cell(r.exitCode)],
    ["Attempt", cell(r.attempt)],
    ...recoveryRows(r),
    ...forkRows(r),
    ["Host", cell(r.host)],
    [VENUE_LABEL, cell(r.backend)],
    ["Egress proxy", egressProxyText(r)],
    ...skipRows(r, view),

    ["Project", cell(r.project)],
    ["Council", councilLink(r)],

    ["Provider and model", [r.provider, r.model].filter(Boolean).join(" / ") || "-"],
    ["Model role", typeof r.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(r.modelRole) ? r.modelRole : null],
    ["Model roles", roleChoiceText(r)],
    ["Agent refusals", modelRolesTelemetryOf(r.modelRoles)?.refusals.length || null],
    ["Model choice", modelChoiceSentence(r)],
    ["Provider failure", providerFailureSentence(r.providerFailure)],
    ["Provider reset", providerFailureOf(r.providerFailure)?.resetAt !== undefined ? exactTimeHtml(r.providerFailure.resetAt) : null],
    // Issue #1456: a run with no turn limit reads its turns as taken, never "of" a number, and says No limit.
    ["Turns", `${cell(r.turns)}${Number.isSafeInteger(r.maxTurns) ? ` of ${r.maxTurns}` : isNoLimit(r.maxTurns) ? ", No limit" : ""}`],
    // Not for a run with no turn limit (issue #1456): a job image from before it watched the number that stands for none.
    ["Turn warning", isNoLimit(r.maxTurns) ? null : limitWarningText(r.tokens?.turnsWarned, "turn limit")],
    ["Trigger", r.triggerIndex !== null && r.triggerIndex !== undefined ? html`<a href="${hrefOf("config")}">row ${r.triggerIndex + 1}</a> (${cell(r.triggerType)})${triggerMatchWords(view)}` : "-"],
    ["MCP", triggerServersRow(view, r)],
    ["Replica", Number.isInteger(r.replica) ? html`${r.replica} of ${cell(r.replicas)}${view.data?.siblings?.length ? html` · ${view.data.siblings.map((s) => html`${runLink(s.jobId)} ${ui.outcomeBadge(s.outcome, recordReason(s))} `)}` : null}` : null],
    // The clock and not an age (issue #1325): three ages of one run all read "4h ago", and a phone has no hover to tell them apart.
    ["Queued", Number.isFinite(msOf(r.queuedAt)) ? clockHtml(msOf(r.queuedAt), view.now) : null],
    ["Wait for a slot", Number.isFinite(msOf(r.queuedAt)) && Number.isFinite(started) ? ageText(started - msOf(r.queuedAt)) : null],
    ["Stalled re-pick", r.stalledRepick ? "This job was re-picked after its worker stopped reporting." : null],
    ["Started", clockHtml(started, view.now)],
    ["Ended", clockHtml(ended, view.now)],
    ["Took", Number.isFinite(started) && Number.isFinite(ended) ? ageText(ended - started) : "-"],
    ["Read from", source === "host" ? "the worker holding this run" : source === "mirror" ? "the fleet's run mirror" : "this host's run history"],
  ])}`;
});

/** A whole count of micro-dollars, or null: the shape of every issue #985 amount the record carries. */
const microsOf = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null);

/**
 * The cap's own facts on the run page (issue #985), from a capped run's `tokens` and its `costRefusal`: what the cap
 * charged (the run and its subprocesses, which can be far above `Cost`), the part of it above pi's price, the calls that
 * waited for room, whether the warning at 70% was queued, and the numbers the first refusal judged. Each row only when its
 * key is there and well formed, so a run with no cap, or from before these keys, renders as it did. Numbers and fixed
 * words only. Not floor counters: no settlement reads them (costs.mjs).
 */
function capChargeRows(r) {
  const t = r.tokens ?? null;
  const charged = microsOf(t?.costChargedMicros);
  const lifted = microsOf(t?.costLiftedMicros);
  const waited = microsOf(t?.costWaited);
  const n = r.costRefusal ?? null;
  const parts = n && typeof n === "object" ? [n.spentMicros, n.inflightMicros, n.externalMicros, n.boundMicros].map(microsOf) : [];
  const refusal = parts.length === 4 && parts.every((part) => part !== null) ? parts : null;
  const sum = refusal ? refusal.reduce((a, b) => a + b, 0) : null;
  return [
    ["Charged against the cap", charged !== null ? `${usdText(charged)}, this run and its subprocesses` : null],
    ["Above pi's price", lifted !== null ? (lifted > 0 ? `${usdText(lifted)}: calls charged their most (failed or cut after they started, with broken usage, without a price, or a provider's forward) or the long-context rate` : usdText(0)) : null],
    ["Calls that waited", waited !== null ? `${count(waited)} waited for room under the cap` : null],
    ["Cost warning", t?.costWarned === 1 ? "queued for the agent at 70% of the cap" : t?.costWarned === 0 ? "not queued" : null],
    ["Refused at", refusal && Number.isSafeInteger(sum) ? `${usdText(refusal[0])} spent + ${usdText(refusal[1])} held by calls in flight + ${usdText(refusal[2])} elsewhere in the job + ${usdText(refusal[3])} for the refused call = ${usdText(sum)}, against the ${usdText(capMicrosOf(r))} cap` : null],
  ];
}

/** US dollars as whole micro-dollars, rounded to the nearest, or null for a value that is not an amount. */
const dollarsToMicros = (usd) => (typeof usd === "number" && Number.isFinite(usd) && usd >= 0 && Number.isSafeInteger(Math.round(usd * 1e6)) ? Math.round(usd * 1e6) : null);

/**
 * What the job cap's meter plots (issue #1008's console part): what the cap CHARGED, `costChargedMicros` (the run and its
 * subprocesses, issue #985), where the record carries it, else the recorded `tokens.cost`, which is what an image from
 * before those keys counted against the cap. Never the run's billed or list price: a run stopped at $141.70 charged once
 * read 25% of its $150 cap here, because the meter plotted the recorded cost. Null when neither is an amount.
 */
export function capChargeMicros(r) {
  const t = r?.tokens ?? null;
  return microsOf(t?.costChargedMicros) ?? dollarsToMicros(t?.cost);
}

/**
 * Billed and notional apart (issue #1008), from a record that names its notional providers AND carries
 * `tokens.costNotional` (`recordNotionalProviders`), split the worker's way (`recordNotionalMicros`, the same split the
 * Cost row's typed cost makes, ledger or none): what was billed (`cost` less `costNotional`, what the worker settled the
 * dollar windows to), and the list price of the subscription calls nobody was billed for, with the providers. And the
 * trigger's list-price allowance (`allowanceMicros`) against that list price, rounded up as the allowance guard reads it,
 * whenever the record carries one. No row for any other record, so a run without a subscription renders as it did.
 * The list price is named by its basis (issue #1397, notional-basis.mjs): a Google AI Ultra plan's calls are counted at
 * the Gemini API list price. Numbers, fixed words and closed-enum providers only.
 */
export function notionalRows(r) {
  const t = r?.tokens ?? null;
  const providers = recordNotionalProviders(r);
  const split = providers ? recordNotionalMicros(r) : null;
  const allowance = microsOf(t?.allowanceMicros);
  const used = typeof t?.costNotional === "number" && Number.isFinite(t.costNotional) && t.costNotional >= 0 && Number.isSafeInteger(Math.ceil(t.costNotional * 1e6)) ? Math.ceil(t.costNotional * 1e6) : null;
  // Issue #1397: a plan's calls are counted at their Gemini API twin's list price, and the basis says so.
  const basis = notionalBasisText(providers ?? []);
  return [
    ["Billed", split ? `${usdText(split.billedMicros)}: the calls the job cap and the dollar windows count` : null],
    ["Notional", split ? `${usdText(split.notionalMicros)} at ${basis} on ${[...providers].join(" and ")}'s subscription: not billed, so no cap or dollar window counts it` : null],
    ["Subscription allowance", allowance !== null ? (used !== null ? `${usdText(used)} of ${usdText(allowance)} at ${basis}${allowance > 0 ? ` (${Math.floor((100 * used) / allowance)}%)` : ""}` : `${usdText(allowance)} at ${basis}; what was used is not recorded`) : null],
  ];
}

/**
 * A floor counter's cell, the cost card's "Cost unreported" and the Model usage card's "Unpriced calls" (issue #1058):
 * the count, and when the record says some of those calls were on a subscription with no paid extra usage
 * (`notionalFloorPart`, the cost fold's reading), how many were billed and how many were not. Only the billed ones keep
 * the dollar windows at the whole hold. The count as it is otherwise, so a record without the part renders as it did.
 * Numbers and fixed words only.
 */
export function floorCountText(t, key) {
  const value = t?.[key];
  const notional = notionalFloorPart(t, key);
  if (notional === null || notional === 0) return value;
  return `${count(value - notional)} billed, ${count(notional)} on a subscription (not billed)`;
}

/** Dollar windows have no soft hold; these are settlement facts, never a promise to spend again. */
export function settlementText(basis) {
  return ({ metered: "settled from the reported model cost", floor: "the window keeps the whole hold because the full cost was not known", refunded: "the hold was released before the run spent", unreserved: "no dollar hold was reserved" })[basis] ?? "no settlement explanation was recorded";
}

export const runCostPanel = withRun("Tokens and dollars", (r, view) => {
  const t = r.tokens ?? null;
  const d = r.dollars ?? null;
  const subscriptions = Array.isArray(view.data.subscriptions) ? view.data.subscriptions : [];
  const cost = runCost(r, subscriptions);
  const attempts = view.data?.recoveryRuns ?? [];
  const holds = Array.isArray(view.data?.runHolds) ? view.data.runHolds : [];
  const billingLine = drawnRunBillingLine(r, cost, capMicrosOf(r), subscriptions);
  return html`${attempts.length > 1 || holds.length ? html`<h3>Each attempt</h3>${attempts.map((a) => html`<p>${runLink(a.jobId)}: ${costText(runCost(a, subscriptions))}${a.dollars ? `; ${usdText(a.dollars.settledMicros)} settled` : ""}.</p>`)}${holds.map((h) => html`<p>Container attempt ${h.seq}: ${usdText(h.amountMicros)} ${h.state === "held" ? "held while it runs" : h.state === "settled-crashed" ? "settled at the whole hold after it was lost" : h.state}.</p>`)}<p>A durable run can hold up to ${(2 + RECOVERY_CAP)} per-job caps: two queue attempts and ${RECOVERY_CAP} recoveries. Each settles on its own.</p>` : null}${capMicrosOf(r) > 0 && cost && capChargeMicros(r) !== null ? ui.meter({ value: capChargeMicros(r), max: capMicrosOf(r), label: "Job cap (dollars)" }) : null}${facts([
    ...(billingLine ? [["Model and billing", billingLine]] : []),
    ["Cost", costText(cost)],
    ["Cost class", cost ? `${cost.class}${cost.floor ? " (a floor: the meter could not see all of it)" : ""}` : "not metered"],
    ["Input tokens", t ? count(t.input) : "-"],
    ["Output tokens", t ? count(t.output) : "-"],
    ["Total tokens", t ? count(t.total) : "-"],
    ["Model calls", t ? cell(t.calls) : "-"],
    ...notionalRows(r),
    ["Job cap", usdText(capMicrosOf(r))],
    ...capChargeRows(r),
    ["Reserved", d ? usdText(d.reservedMicros) : "no dollar window applied"],
    ["Settled", d && d.settledMicros !== null && d.settledMicros !== undefined ? `${usdText(d.settledMicros)}: ${settlementText(d.basis)}` : null],
    ["Released at the end", d && Number.isFinite(d.reservedMicros) && Number.isFinite(d.settledMicros) ? usdText(Math.max(0, d.reservedMicros - d.settledMicros)) : null],
    ["Token split", t && (t.rootTotal != null || t.otherTotal != null || t.childTotal != null) ? `${count(t.rootTotal ?? 0)} this run, ${count(t.otherTotal ?? 0)} other sessions, ${count(t.childTotal ?? 0)} subprocesses` : null],
    ["Unmetered children", t?.unmeteredChildren],
    ["Cost unreported", floorCountText(t, "costUnreported")],
    ["Model window", d?.modelBasis ? settlementText(d.modelBasis) : null],
  ])}`;
});

/** Bytes as MiB. */
const mib = (bytes) => (Number.isFinite(bytes) ? `${count(bytes / (1024 * 1024))} MiB` : "-");

/**
 * Whether the warning at 70% of a limit was queued (issue #1055, the record's `tokens.turnsWarned` and
 * `tokens.timeWarned`), in fixed words, or null for a record without the key: a run that did not watch that limit, or
 * one from before it, renders as it did.
 */
function limitWarningText(value, limit) {
  return value === 1 ? `queued for the agent at 70% of the ${limit}` : value === 0 ? "not queued" : null;
}

/** Why a run kept the 30-minute limit (issue #888, the record's `limits.why` and `limits.unavailable`), in words. */
const LIMITS_WHY_WORDS = Object.freeze({ image: "its job image does not declare idleWatch", subscription: "it signed in to its model with a subscription", "forge-token": "its GitHub token comes from an App and lives an hour" });

const LIMITS_UNAVAILABLE_WORDS = Object.freeze({ "venue-copies": "its venue has no channel for the activity counters", "no-capability": "its image cannot sign the counters on this venue", "no-exit-key": "it had no exit key to sign the counters with", "no-transcript": "it had no transcript folder for the counters" });

/** The record's `limits` in one line (issue #888), or null for a record without it. */
function limitsText(l) {
  if (!l || typeof l !== "object") return null;
  const minutes = (n) => (Number.isSafeInteger(n) ? `${n} min` : "?");
  const parts = [`idle ${minutes(l.idleMinutes)}`, `stall ${l.stallMinutes === 0 ? "off" : minutes(l.stallMinutes)}`, l.maxMinutes ? `ceiling ${minutes(l.maxMinutes)}` : "no ceiling"];
  const reason = LIMITS_WHY_WORDS[l.why] ?? LIMITS_UNAVAILABLE_WORDS[l.unavailable] ?? null;
  const basis = l.basis === "activity" ? "stopped only when idle, stalled or at the ceiling" : `kept the 30-minute limit${reason ? ` because ${reason}` : ""}`;
  return `${parts.join(", ")}; ${basis}`;
}

export const runResources = withRun("Resources", (r) => {
  const x = r.resources ?? null;
  const size = r.size ?? null;
  return html`${x && size?.memMiB > 0 ? ui.meter({ value: x.memPeak, max: size.memMiB * 1024 * 1024, label: "Peak memory against size given" }) : null}${facts([
    ["Size given", size ? `${count(size.memMiB)} MiB, ${Number.isSafeInteger(size.cpuCenti) && size.cpuCenti >= 0 ? coresText(size.cpuCenti) : "- cores"} (${cell(size.source)})` : "-"],
    ["Peak memory", x ? mib(x.memPeak) : "not reported"],
    ["Out-of-memory kills", x ? cell(x.oomKills) : null],
    ["CPU time", x && Number.isFinite(x.cpuUsec) ? `${(x.cpuUsec / 1e6).toFixed(1)} s` : null],
    ["Throttled", x && Number.isFinite(x.throttledUsec) ? `${(x.throttledUsec / 1e6).toFixed(1)} s` : null],
    ["Peak processes", x ? cell(x.pidsPeak) : null],
    ["Peak swap", x?.swapPeak != null ? mib(x.swapPeak) : null],
    ["Memory pressure", x ? `${(x.memSomeUsec ?? 0) / 1e6} s some, ${(x.memFullUsec ?? 0) / 1e6} s full` : null],
    ["Throttled periods", x?.throttledPeriods],
    ["Limits", limitsText(r.limits)],
    ["Time warning", limitWarningText(r.tokens?.timeWarned, "time limit")],
    ["Last step seen", r.limits?.lastStepAt ? timeHtml(msOf(r.limits.lastStepAt)) : null],
    ["Last activity seen", r.limits?.lastActivityAt ? timeHtml(msOf(r.limits.lastActivityAt)) : null],
    ["Host offered at admission", r.capacity ? `${r.capacity.slots ?? "?"} slots, ${r.capacity.memMiB ?? "?"} MiB, ${r.capacity.cpuCenti === "off" ? "CPU budget off" : r.capacity.cpuCenti != null ? coresText(r.capacity.cpuCenti) : "CPU budget unknown"}; ${r.capacity.cpus ?? "?"} physical CPUs` : null],
  ])}`;
});

export const runSession = withRun("Session and plan", (r) => {
  const s = r.session ?? null;
  const p = r.plan ?? null;
  return facts([
    ["Session", s ? (s.resumed ? "resumed" : `fresh${typeof s.reason === "string" ? `: ${nestedText("session.reason", s.reason)}` : ""}`) : "this trigger keeps no session"],
    ["Kept", sessionSavedOf(r) ? `for the next run on ${r.target ?? "this target"}` : null],
    ["Transcript", s && Number.isFinite(s.bytes) ? `${count(s.bytes / 1024)} KB in the session store` : null],
    ["Plan", p ? `${cell(p.outcome)}${p.clamped ? ", clamped" : ""}${typeof p.reason === "string" && p.reason !== "" ? `: ${nestedText("plan.reason", p.reason)}` : ""}` : "none"],
    ["Plan id", p?.planId ? html`<span class="mono">${p.planId}</span>` : null],
    // Issue #1254: a roadmap job's update, only on its own run: what of it applied, and why not when it did not.
    ...(r.roadmapUpdate ? [["Roadmap", roadmapUpdateText(r.roadmapUpdate)]] : []),
    ...(typeof r.roadmapUpdate?.id === "string" ? [["Roadmap id", html`<span class="mono">${r.roadmapUpdate.id}</span>`]] : []),
  ]);
});

/**
 * A roadmap job's update as one line (issue #1254): its project and outcome, the counts, and a refusal's reason with the
 * field and rule it broke. Every part is a closed word, an id or a count (the record's `roadmapUpdate`).
 */
export function roadmapUpdateText(u) {
  const counts = [
    Number.isSafeInteger(u.applied) ? `${count(u.applied)} applied` : null,
    u.clamped === true ? "clamped" : null,
    Number.isSafeInteger(u.proposed) ? `${count(u.proposed)} proposed` : null,
    Number.isSafeInteger(u.requests) && u.requests > 0 ? `${count(u.requests)} waiting for you` : null,
  ].filter(Boolean);
  const broke = typeof u.field === "string" ? ` The field ${u.field} broke ${typeof u.rule === "string" ? `the ${u.rule} rule` : "a rule"}.` : "";
  const why = typeof u.reason === "string" ? ` (${u.reason}): ${nestedText("roadmapUpdate.reason", u.reason)}${broke}` : "";
  return `project ${u.project}, ${u.outcome}${why}${counts.length > 0 ? `${why ? " " : ", "}${counts.join(", ")}` : ""}`;
}

/**
 * What the search for a run's children found when it lists none: "No child run among the N newest runs." for a search
 * that read every page it asked for, and for one that did not (`childrenIncomplete`, issue #962: a page that could not
 * be read, or one read without the other hosts' runs) that it was incomplete, never a count of the runs it did not read.
 */
export function childSearchText(data, { found = 0 } = {}) {
  const searched = count(data?.childrenSearched ?? 0);
  if (data?.childrenIncomplete) return found > 0 ? `The search for child runs was incomplete: part of the run history could not be read, so there may be more than these. ${searched} ${data.childrenSearched === 1 ? "run was" : "runs were"} searched.` : `The search for child runs was incomplete: part of the run history could not be read, so whether this run has child runs is not known. ${searched} ${data.childrenSearched === 1 ? "run was" : "runs were"} searched.`;
  return found > 0 ? null : `No child run among the ${searched} newest runs.`;
}

export const runChain = withRun("Chain", (r, view) => {
  const kids = Array.isArray(view.data?.children) ? view.data.children : [];
  const searchText = childSearchText(view.data, { found: kids.length });
  if (!r.parentJobId && kids.length === 0 && !(r.chainRefused > 0)) return ui.collapsed({ icon: "chain", title: view.data?.childrenIncomplete ? "No parent run; child runs not known" : "No parent or child runs", body: searchText });
  return html`${facts([
    ["Parent", r.parentJobId ? runLink(r.parentJobId) : "none"],
    ["Depth", cell(r.chainDepth)],
    ["Refused chain requests", `${cell(r.chainRefused)}; a job may queue at most ${view.data?.chainMaxPerJob ?? CHAIN_MAX_PER_JOB_DEFAULT} (PI_CHAIN_MAX_PER_JOB)`],
  ])}<h3>Children</h3>${kids.length === 0 ? null : html`<ul class="plain">${kids.map((k) => html`<li>${runLink(k.jobId)} ${outcomeText(k)}</li>`)}</ul>`}${searchText === null ? null : html`<p class="note">${searchText}</p>`}`;
});

/** Where a used skill came from, as the Used line says it. */
const USED_TIER_WORDS = Object.freeze({ package: "a staged package", repository: "the repository", trigger: "the trigger's skills folder", overlay: "the host's overlay", other: "elsewhere" });

/**
 * Issue #1201: the Loaded card's Used line, an operator's alone: the skills the agent read, from the run's tool log
 * (`INT-RUN-TOOL-LOG-KEY`), each with where it came from and the flow's marked; "none" when the runner said it read none;
 * "not known" when its job image does not say (an image from before this writes no word of it), the log was not kept (the
 * live transcript off, or past its lifetime), or could not be read. A repository's names included, as an operator reads
 * them in the transcript; a viewer's card keeps the counts it had.
 */
export function skillsUsedRow(log, flow = null) {
  const row = (value, more = null) => ({ icon: "skill", label: "Used", value, more });
  if (log === undefined || log === null || log.continues === true) return null;
  if (log.unreachable) return row("not known", "which skills it used could not be read");
  const skills = Array.isArray(log.skills) ? log.skills : [];
  if (log.absent === true || (log.skillsReported !== true && skills.length === 0)) return row("not known", "its job image does not say which skills a run used, or its live transcript was off");
  if (skills.length === 0) return row("none", "the agent read no skill's file");
  const parts = [];
  skills.forEach((k, i) => {
    if (i > 0) parts.push(", ");
    parts.push({ code: k.name }, ` from ${USED_TIER_WORDS[k.tier] ?? "elsewhere"}`);
    if (typeof flow === "string" && k.name === flow) parts.push({ b: " (its flow)" });
  });
  return row(parts, "each skill whose file the agent read");
}

/**
 * Issue #1201: the run's last failed tool calls, kept beside the record (`INT-RUN-TOOL-LOG-KEY`), for an operator once
 * the live transcript is gone, so a run page next week still says which call failed and what it asked. Each call's tool,
 * its short line and its error's head and tail, escaped, and when it failed. Nothing for a viewer or an agent, whose page
 * data never holds it, and nothing when the log keeps no call.
 */
export function failedCallsKept(view) {
  const log = view.role === "operator" ? view.data?.toolLog : null;
  if (log?.unreachable) return html`<p class="muted">Its failed tool calls could not be read.</p>`;
  if (!Array.isArray(log?.calls) || log.calls.length === 0) return null;
  const more = log.failed > log.calls.length ? ` of ${log.failed}` : "";
  return html`<p><b>Failed tool calls.</b> Kept with the run after its transcript: the last ${log.calls.length}${more}.</p><ol class="tx run-failed-calls">${log.calls.map((c) => html`<li class="tx__e tx__e--error"><span class="tx__k">${ui.icon("failed", { size: "sm" })}tool call <span class="code">${c.tool}</span></span><div class="tx__b">${c.line ? html`<p class="tx__line">${c.line}</p>` : null}${c.error ? html`<pre>${preText(c.error)}</pre>` : html`<p class="muted">Its error was not kept.</p>`}</div>${Number.isSafeInteger(c.at) ? html`<span class="tx__t">${exactTimeHtml(c.at)}</span>` : null}</li>`)}</ol>`;
}

export function runSecrets(view) {
  const r = recordOf(view);
  if (!r || (!recordBundle(r) && !recordSecretsProfile(r))) return html``;
  const got = recordBundle(r), b = got?.bundle;
  const names = (b?.variables ?? []).filter((name) => !b.shadowed.includes(name));
  return titled("Secrets", html`${facts([["Secrets profile", recordSecretsProfile(r)], ...bundleRows(r)])}${Array.isArray(names) && names.length ? html`<p>${names.map((name) => ui.chip(`${name}${Array.isArray(b.placeholderNames) ? b.placeholderNames.includes(name) ? " (placeholder)" : " (value)" : ""}`))}</p>` : null}${b?.shadowed?.length ? html`<p>The trigger's value won; the bundle's was not passed: ${b.shadowed.join(", ")}.</p>` : null}<p class="card__sub">Names only: no secret value reaches a log, a record or this page.</p>`);
}

/**
 * Where the run's main model got its credential (issue #998), from the record's `mainCredential` (the worker's closed word
 * and, for a declared key, its variable's name, never a value), or null for a record without one: a run refused before
 * its container, or one an earlier release wrote. A declared key is named by what declared it, the record's purpose
 * telling an answer draft and a question grouping from a trigger's job.
 */
export function mainCredentialText(record) {
  const c = recordedMainCredential(record?.mainCredential);
  if (c === null) return null;
  if (c.source === "run-secret") {
    const owner = record.purpose === "answer-draft" ? "the answer rule's" : record.purpose === "zero-touch-grouping" ? "the zeroTouch block's" : "the trigger's";
    return `${owner} declared key${c.variable ? ` ${c.variable}` : ""}`;
  }
  return { "host-env": "the host's key", "pi-login": "the host's pi login", subscription: "a subscription connection", keyless: "no key (keyless)" }[c.source];
}

export function runModels(view) {
  const r = recordOf(view), u = r?.usage;
  // Issue #998: a run with no usage still says where its credential came from, when its record knows.
  const credential = r ? mainCredentialText(r) : null;
  if (hiddenRecord(view) || (!u && credential === null)) return html``;
  if (!u) return titled("Model usage", facts([["Credential", credential]]));
  // A damaged ledger row (not an object) is skipped, as the cost fold skips it (costs.mjs `hasLedger`).
  const models = Array.isArray(u.models) ? u.models.filter((m) => m !== null && typeof m === "object" && !Array.isArray(m)) : [];
  // Issue #1008: a row of a provider the record names notional is its list price, not billed, and says so.
  const notional = recordNotionalProviders(r);
  return titled("Model usage", html`${table("Model usage", ["Provider", "Model", "Calls", "Input", "Output", "Cost"], models.map((m) => html`<tr><td>${m.provider}</td><td>${m.model}</td><td>${count(m.calls)}</td><td>${count(m.input)}</td><td>${count(m.output)}</td><td>${usdText(Number.isFinite(m.cost) ? Math.round(m.cost * 1e6) : null)}${notional?.has(m.provider) ? " notional" : ""}</td></tr>`), "No per-model usage was recorded.")}${facts([["Credential", credential], ["Cache reads", models.reduce((n, m) => n + (m.cacheRead ?? 0), 0)], ["Cache writes", models.reduce((n, m) => n + (m.cacheWrite ?? 0) + (m.cacheWrite1h ?? 0), 0)], ["Unpriced calls", floorCountText(r.tokens, "unpriced")], ["No model resolved", r.tokens?.unresolved]])}<p>Priced by pi-ai ${u.piAi ?? "unknown"} at stream time.</p>`);
}

/** The states the Artifacts panel draws, in docs/console.md's order (console-doc-tables.test.mjs holds the table). */
export const ARTIFACT_STATES = Object.freeze(["kept", "dropped", "expired", "elsewhere", "unreadable"]);

/**
 * A file's own address on this console: the route looks the name up in the run's manifest and serves only that. `host`
 * only for a file another host keeps (issue #942), which the route then asks that host for.
 */
export function artifactHref(jobId, name, host = null) {
  return artifactFileHref({ id: jobId }, name, host);
}

/** One line per drop reason that happened, in the closed list's order. */
function droppedLines(dropped) {
  const rows = ARTIFACT_DROP_REASONS.filter((reason) => Number.isSafeInteger(dropped?.[reason]) && dropped[reason] > 0);
  if (rows.length === 0) return null;
  return html`<ul class="plain">${rows.map((reason) => html`<li>${count(dropped[reason])} not kept: ${ARTIFACT_DROP_TEXT[reason]}</li>`)}</ul>`;
}

/**
 * What a forge job left in /artifacts (issue #920, `REQ-FORGE-JOB-ARTIFACTS`): the files this host keeps, or since issue
 * #942 the host that ran the job keeps, each served by `/api/artifact` (an image drawn small and opened whole, text
 * opened as text, anything else downloaded), what was not kept and why, or why the files cannot be shown here. Shown to
 * viewers too (`RUN_VIEWER_PANELS`): the evidence is for a pull request's reviewer, who is often one. Nothing at all for
 * a run that kept and dropped nothing. The files the run's own request named (issue #1405) are an operator's: listed for
 * one after the rest, without Pin, and for anyone else only how many there are. Where that request could not be read,
 * every file is, and the card says that instead.
 */
export function runArtifacts(view) {
  // Not `withRun`: that draws the card whatever its body says, and a run with nothing kept must draw no card at all.
  const r = view.data?.run?.record;
  const a = view.data?.artifacts;
  if (!r || refusedBeforeStart(r) || !a || !ARTIFACT_STATES.includes(a.state)) return html``;
  return titled("Artifacts", artifactsBody(r, a, view));
}

/**
 * Why another host's files cannot be shown now (issue #942), by the reader's `why`: each says what is known and what
 * brings them back. A `why` this console does not know says only that they were not fetched.
 */
function elsewhereWhy(host, why) {
  if (why === "not-running") return html`${host} is not running now; its files show here once it runs again, until its retention removes them.`;
  if (why === "no-answer") return html`${host} did not answer in time, or runs an earlier version that cannot send files; reload to ask again.`;
  if (why === "busy") return html`${host} is busy sending other files; reload to ask again.`;
  return html`They could not be fetched from ${host}; reload to ask again.`;
}

function artifactsBody(r, a, view = null) {
  const kept = a.counts?.kept ?? 0;
  // The host that keeps the files, where it is not this console's (issue #942): the reader names it then alone.
  const host = typeof a.host === "string" && a.host !== "" ? a.host : null;
  if (a.state === "dropped") return html`<p>This run kept no file.</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "expired") return html`<p>The ${count(kept)} ${kept === 1 ? "file" : "files"} this run kept (${artifactSizeText(a.counts?.bytes)}) were removed after ${host === null ? "this host" : host}'s retention (PI_ARTIFACTS_RETENTION_DAYS).</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "elsewhere") return html`<p>Kept on ${a.host}: ${count(kept)} ${kept === 1 ? "file" : "files"}, ${artifactSizeText(a.counts?.bytes)}. ${elsewhereWhy(a.host, a.why)}</p>${droppedLines(a.counts?.dropped)}`;
  if (a.state === "unreadable") return html`<p>The ${count(kept)} ${kept === 1 ? "file" : "files"} this run kept could not be read ${host === null ? "here" : html`on ${host}`}.</p>`;
  const operator = view?.role === "operator";
  const own = operator && Array.isArray(a.requestFiles) ? a.requestFiles : [];
  const ownMore = own.length > 0 ? 0 : a.requestCount ?? 0;
  const files = [...(Array.isArray(a.files) ? a.files : []), ...own];
  const rows = files.map((f) => {
    const href = artifactHref(r.jobId, f.name, host);
    const image = f.type.startsWith("image/");
    const text = f.type === "text/plain";
    // Issue #1192: text opens inside the console (`/runs/kept`), an HTML page in its sealed frame; an image opens whole in
    // its own tab; anything else is a download, as the route sends it.
    const link = text ? html`<a class="mono" href="${artifactPageHref({ id: r.jobId }, f.name, host)}">${f.name}</a>` : image ? html`<a class="mono" href="${href}" target="_blank" rel="noopener noreferrer">${f.name}</a>` : html`<a class="mono" href="${href}" download="${f.name}">${f.name}</a>`;
    // Issue #1192: Pin, or Pinned, beside the file, for the host that keeps it (`pinControl`).
    // Issue #1405: never beside one a request named, which a pin would show to every viewer.
    // This host's own store is not named by the reader, and its record's host can be another one (issue #1271).
    const pin = view === null || own.includes(f) ? null : pinControl(view, { kind: "run", host: host ?? view.data?.selfHost ?? r.host, subject: r.jobId, name: f.name });
    return [
      image ? html`${link}${pin === null ? null : html` ${pin}`}<br><a href="${href}" target="_blank" rel="noopener noreferrer"><img src="${href}" alt="${f.name}" width="240" loading="lazy"></a>` : html`${link}${pin === null ? null : html` ${pin}`}`,
      artifactSizeText(f.size),
      html`${image ? "image" : text ? (f.scrubbed ? "text, cleaned of the job's secrets" : "text") : "download"}${own.includes(f) ? (a.requestDoubt !== undefined ? ", operators only: this run's request shows images, and this may be one" : a.requestUnread === true ? ", operators only: this run's request could not be read" : ", part of its request: operators only") : ""}`,
    ];
  });
  const where = host === null ? "" : html` on ${host}`;
  const request = ownMore > 0 && a.requestDoubt !== undefined ? html`<p class="note">${count(ownMore)} ${ownMore === 1 ? "file is" : "files are"} for an operator only: this run's request shows images, and nothing says which of these they are.</p>` : ownMore > 0 && a.requestUnread === true ? html`<p class="note">${count(ownMore)} ${ownMore === 1 ? "file is" : "files are"} for an operator only: this run's request could not be read, so which of them it shows is not known.</p>` : ownMore > 0 ? html`<p class="note">${count(ownMore)}${rows.length > 0 ? " more" : ""} ${ownMore === 1 ? "file is" : "files are"} part of this run's request, which only an operator sees.</p>` : null;
  return html`${rows.length > 0 || request === null ? ui.tbl({ label: "Files this run kept", heads: ["File", "Size", "Kind"], rows, stack: true }) : null}${request}${droppedLines(a.dropped)}${a.clockAhead === true ? html`<p class="note">Kept${where}. Its clock was ahead when these were kept, so until when is not to be trusted.</p>` : a.keepUntil ? html`<p class="note">Kept${where} until ${exactTimeHtml(msOf(a.keepUntil))}.</p>` : html`<p class="note">Kept${where} until ${host === null ? "this host" : host}'s retention removes them.</p>`}`;
}

/**
 * A run with No limit (issue #1456, the WorkRun card's `p-wr-nolimit`): its turns as taken and what it paid, then what could still
 * stop it, from its record: the deployment's cap for one run where the record holds one, the idle, stall and time limits it ran
 * under, a plan's window, and Stop. Drawn for a run whose record says its turns had no limit; a record holds no word for a lifted
 * dollar cap of its own, so a run that lifted only that reads the cap it ran under in its cost.
 */
export function runNoLimit(view) {
  const r = recordOf(view) ?? null;
  if (r === null) return null;
  // Either limit lifted (issue #1456): its turns (`maxTurns`), or its automation's own dollar cap (`maxCostUsd`, the record's word).
  const turns = isNoLimit(r.maxTurns);
  const dollars = isNoLimit(r.maxCostUsd);
  if (!turns && !dollars) return null;
  // The cap it was held to, as its cost card reads it: what it reserved, else the cap its exit line names. With its own cap lifted
  // that is the deployment's; otherwise it is the one it ran under, its automation's or the deployment's, and never named as either.
  const cap = capMicrosOf(r);
  const paid = Number.isFinite(r.tokens?.cost) ? `$${Number(r.tokens.cost).toFixed(2)}` : "not known";
  const limits = r.limits ?? {};
  const minutes = (n) => (n === 1 ? "1 minute" : `${n} minutes`);
  const capWords = cap === null ? "none, so dollars show with no cap beside them" : dollars ? `$${formatMicros(cap)} a run, the deployment's (PI_MAX_COST_USD): its own is lifted` : `$${formatMicros(cap)} a run`;
  const stops = [
    ...(turns ? [] : [["Its turn limit", Number.isSafeInteger(r.maxTurns) ? `${r.maxTurns} turns` : "the one it ran under"]]),
    ["The cap it ran under", capWords],
    ["The idle limit", `${Number.isSafeInteger(limits.idleMinutes) ? minutes(limits.idleMinutes) : "the deployment's"} with nothing done; the stall and time limits too, where they are set${Number.isSafeInteger(limits.stallMinutes) && limits.stallMinutes > 0 ? ` (a stall after ${minutes(limits.stallMinutes)})` : ""}${Number.isSafeInteger(limits.maxMinutes) ? ` (${minutes(limits.maxMinutes)} at most)` : ""}`],
    ["A plan's window", "for a run on a plan"],
    ["Stop", "a person's, at any time"],
  ];
  const turnsWords = `${cell(r.turns)}${turns ? ", No limit" : Number.isSafeInteger(r.maxTurns) ? ` of ${r.maxTurns}` : ""}`;
  return ui.card({ title: "A run with No limit", body: html`<dl class="wf-props"><div><dt>Turns</dt><dd>${turnsWords}</dd></div><div><dt>Paid</dt><dd>${paid}${dollars ? ", No limit of its own" : ""}</dd></div></dl><h3 class="wf-h4">${NO_LIMIT_WORDS.runTitle}</h3><ul class="ny__list">${stops.map(([b, rest]) => html`<li><b>${b}</b>: ${rest}</li>`)}</ul><p class="wf-sys__l">${NO_LIMIT_WORDS.lifts}</p>` });
}
