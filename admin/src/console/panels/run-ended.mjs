import { PIDS_CEILING, pidsLimitOf } from "@edgehero/pi-dispatch/job-size";
import { planUsedAgent, recordedSecretFiles, modelRolesTelemetryOf, roleChoiceOf } from "@edgehero/pi-dispatch/run-history";
import { didBy, otherAgentOf, planUsedText, refusedToolsText } from "../../run-agent.mjs";
import { leftNoChange } from "../../outcomes-view.mjs";
import { OUTCOME_STEP_DELAYS_MS, OUTCOME_UNFOLLOWED_PURPOSES, outcomePending } from "@edgehero/pi-dispatch/outcome-record";
import { CI_FILES_TEXT, NO_CHANGE_WORD, OUTCOME_NEWER_TEXT, OUTCOME_UNREAD_TEXT, emptyText, isMergedOutcome, notFollowedText, outcomeAfterText, outcomeChangeText, outcomeChecksText, outcomeFirstPassText, outcomeReviewText, unknownText } from "../outcome-words.mjs";
import { modelChoiceSentence, providerFailureSentence } from "../../model-words.mjs";
import { LOADED_WORDS, endedBeforeContainer, loadedFold, loadedOf, loadedRows, loadedVerdict, outcomeBanner, outcomeNote, runningVerdict } from "../../loaded-words.mjs";
import { fixButton, loadedFoot, loadedList, stateLine, wordsHtml } from "./loaded-parts.mjs";
import { providerFailureOf } from "@edgehero/pi-dispatch/model-failover-protocol";
import { notionalFloorPart, recordNotionalMicros, recordNotionalProviders } from "../../costs.mjs";
import { notionalBasisText } from "../../notional-basis.mjs";
import { drawnRunBillingLine } from "../../pool-cost-words.mjs";
import { modelIdProblem } from "@edgehero/pi-dispatch/model-ref";
import { missingHelpersOf } from "../../missing-helpers.mjs";
import { noStepWords } from "@edgehero/pi-dispatch/no-step";
import { endedCallText, hungText } from "@edgehero/pi-dispatch/hung";
import { recordedEgressProxy, recordedMainCredential, recordedPlanCredit } from "@edgehero/pi-dispatch/run-history";
import { BACKENDS, SERVES, UNATTRIBUTED_BACKEND, servesOf } from "@edgehero/pi-dispatch/backends";
import { recordedCredentials } from "@edgehero/pi-dispatch/job-credentials-record";
import { relayOfRecord } from "@edgehero/pi-dispatch/model-relay-record";
import { forgeTokenHeldText, modelHeldText, relayCountedText } from "../credential-words.mjs";
import { BUNDLE_SKIPPED_TEXT, CUSTODY_TEXT, LIVE_SKIPPED_TEXT, SERVES_TEXT, STEER_SKIPPED_TEXT, VENUE_MAY_NOT_STREAM, bundleCountsText, bundleReceivedText, checkpointsText, forgeBaseLinkOf, forgeLinkOf, isProgressSnapshot, liveAbsentCause, openshellCountsText, openshellHostsText, privateEndpointsText, recordBundle, recordOpenshell, recordPrivateEndpoints, recordRecovery, recordSecretsProfile, recordSkips, recoveredText, sandboxShellRefusal, transcriptAbsentText, venueCustody } from "../../read-model.mjs";
import { CHAIN_MAX_PER_JOB_DEFAULT } from "@edgehero/pi-dispatch/config";
import { RECOVERY_CAP } from "@edgehero/pi-dispatch/recovery-queue";
import { recordedProgress } from "@edgehero/pi-dispatch/run-history";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { sessionKeyOfRecord } from "@edgehero/pi-dispatch/session-key";
import { localShort, parseLocalItem } from "@edgehero/pi-dispatch/local-item";
import { cronRunOf } from "@edgehero/pi-dispatch/bullmq-internals";
import { mainRunOf } from "@edgehero/pi-dispatch/trigger-identity";
import { explainReason } from "@edgehero/pi-dispatch/reason-catalog";
import { sessionSavedOf } from "../run-api.mjs";
import { coresText } from "@edgehero/pi-dispatch/size-suggest";
import { FORGE_LABELS, VENUE_LABEL, capitalised, docsHref, outcomeWord, recordReason, shortRef } from "../../words.mjs";
import { EGRESS_PROXY_LOST_TEXT } from "@edgehero/pi-dispatch/reason-catalog";
import { ARTIFACT_DROP_REASONS, ARTIFACT_DROP_TEXT, artifactSizeText } from "@edgehero/pi-dispatch/artifacts-record";
import { artifactFileHref, artifactPageHref } from "../../artifact-links.mjs";
import { NEWER_RECORD_SENTENCE, fromNewerRelease } from "../../newer-release.mjs";
import { WORK_NEWER, WORK_UNREAD, workChecksText, workItemOfRun, workPullRequestText, workReviewText } from "../../work-view.mjs";
import { followUpFactText, followUpProblemText, followUpTryText, isFollowUpJobId } from "../../follow-up-words.mjs";
import { FOLLOW_UP_JOB_CAUSES } from "@edgehero/pi-dispatch/follow-up";
import { pinControl } from "./pins.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { preText } from "../transcript.mjs";
import { runPathLink } from "../run-path.mjs";
import { RUN_LOG_WORDS, runLogHref } from "../run-log-words.mjs";
import { foldHtml } from "../needs-you.mjs";
import { wfCard } from "./frame.mjs";
import { hrefTo } from "./overview.mjs";
import { titleOf, triggerWords } from "./tasks.mjs";
import { NO_LIMIT_WORDS, isNoLimit } from "../../no-limit-words.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RUN_ID_RE, ageText, bannerCut, canAct, cell, clockHtml, count, capMicrosOf, costText, exactTimeHtml, msOf, outcomeText, plural, runCost, runLink, runLoginOf, runLoginText, runLoginsHtml, table, targetLink, timeHtml, usdText } from "./common.mjs";
import { hrefOf } from "../addresses.mjs";
import { poolDrawnHtml } from "../pool-named.mjs";
import { knowledgeRows, proposedLinks, viewProposalText } from "./run-knowledge.mjs";
export { viewProposalText };
import { rerunRefusal } from "./run-actions.mjs";
import { ASKING, COUNCIL_VOTES, SANDBOX_KEPT_TEXT, TRANSCRIPT_UNREAD_TEXT, command, councilHrefOf, councilLink, letGoOnBy, facts, fixActions, neededText, hiddenRecord, kindLabel, nestedText, phaseBody, possibleCalls, queuedChildrenHtml, reasonHtml, recordOf, recordProgressBody, recordSteps, refusedBeforeStart, runEnded, runIdOf, runningWithoutRecord, startedNowHtml, titled, withRun, workPull } from "./run-parts.mjs";

/**
 * What the run page draws of a run's record once the run has ended (issue #1360, the WorkRunCalm card), split out of `run.mjs`:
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

/**
 * What a run took of the credit that comes with its login's plan (issue #1606, the record's `planCredit`), as the rows a dollar window has for
 * any other run: what was set aside, what it was settled at and why, and what went back. This money is in no window and in no sum of what was paid.
 */
const CREDIT_SETTLED = Object.freeze({ metered: "settled from the reported model cost", floor: "the credit keeps the whole of it, because the full cost was not known", refunded: "given back before the run spent" });
const creditRows = (c) => [
  ["Set aside of the included credit", usdText(c.reservedMicros)],
  ["Settled", `${usdText(c.settledMicros)}: ${CREDIT_SETTLED[c.basis]}`],
  ["Given back at the end", usdText(Math.max(0, c.reservedMicros - c.settledMicros))],
];
/** What a run used, beside its model: the credit in the card's own words, and any other cost as it always was. */
const usedText = (cost) => (cost?.class === "plan-credit" ? `On the plan's included credit, $${(cost.credit ?? 0).toFixed(2)}` : costText(cost));

/** What a run cost, as the Tokens and dollars card and the ended run's fold both say it: `{ cost, attempts, meter, pairs }`. */
export function costParts(r, view) {
  const t = r.tokens ?? null;
  const d = r.dollars ?? null;
  const subscriptions = Array.isArray(view.data.subscriptions) ? view.data.subscriptions : [];
  const cost = runCost(r, subscriptions);
  const attempts = view.data?.recoveryRuns ?? [];
  const holds = Array.isArray(view.data?.runHolds) ? view.data.runHolds : [];
  const billingLine = drawnRunBillingLine(r, cost, capMicrosOf(r), subscriptions, runLoginText(r, view));
  const credit = recordedPlanCredit(r.planCredit);
  const each = attempts.length > 1 || holds.length ? html`<h3>Each attempt</h3>${attempts.map((a) => html`<p>${runLink(a.jobId)}: ${costText(runCost(a, subscriptions))}${a.dollars ? `; ${usdText(a.dollars.settledMicros)} settled` : ""}.</p>`)}${holds.map((h) => html`<p>Container attempt ${h.seq}: ${usdText(h.amountMicros)} ${h.state === "held" ? "held while it runs" : h.state === "settled-crashed" ? "settled at the whole hold after it was lost" : h.state}.</p>`)}<p>A durable run can hold up to ${(2 + RECOVERY_CAP)} per-job caps: two queue attempts and ${RECOVERY_CAP} recoveries. Each settles on its own.</p>` : null;
  // Issue #1360: the line on the bar is at 70% of the cap, where the agent is warned (issue #985); a run's cap has no soft hold.
  const meter = capMicrosOf(r) > 0 && cost && capChargeMicros(r) !== null ? ui.meter({ value: capChargeMicros(r), max: capMicrosOf(r), label: "Job cap (dollars)", hold: 70 }) : null;
  return { cost, attempts: each, meter, pairs: [
      ...(billingLine ? [["Model and billing", billingLine]] : []),
      ["Cost", usedText(cost)],
      ["Cost class", credit !== null ? "included credit: in neither what was paid nor what ran on plans" : cost?.class === "agent-plan" ? "the plan of its agent: nobody was billed, and it has no list price" : cost ? `${cost.class}${cost.floor ? " (a floor: the meter could not see all of it)" : ""}` : "not metered"],
      ["Input tokens", t ? count(t.input) : "-"],
      ["Output tokens", t ? count(t.output) : "-"],
      ["Total tokens", t ? count(t.total) : "-"],
      ["Model calls", t ? cell(t.calls) : "-"],
      ...notionalRows(r),
      ["Job cap", usdText(capMicrosOf(r))],
      ...capChargeRows(r),
      ...(credit !== null ? creditRows(credit) : [["Reserved", d ? usdText(d.reservedMicros) : "no dollar window applied"]]),
      ["Settled", d && d.settledMicros !== null && d.settledMicros !== undefined ? `${usdText(d.settledMicros)}: ${settlementText(d.basis)}` : null],
      ["Released at the end", d && Number.isFinite(d.reservedMicros) && Number.isFinite(d.settledMicros) ? usdText(Math.max(0, d.reservedMicros - d.settledMicros)) : null],
      ["Token split", t && (t.rootTotal != null || t.otherTotal != null || t.childTotal != null) ? `${count(t.rootTotal ?? 0)} this run, ${count(t.otherTotal ?? 0)} other sessions, ${count(t.childTotal ?? 0)} subprocesses` : null],
      ["Unmetered children", t?.unmeteredChildren],
      ["Cost unreported", floorCountText(t, "costUnreported")],
      ["Model window", d?.modelBasis ? settlementText(d.modelBasis) : null],
    ] };
}

export const runCostPanel = withRun("Tokens and dollars", (r, view) => {
  const { attempts, meter, pairs } = costParts(r, view);
  return html`${attempts}${meter}${facts(pairs)}`;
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

/** What a run its idle or stall limit ended was waiting on, and the one call that was ended before it (issue #1850), a paragraph each. */
export function hungHtml(r, cls = null) {
  return [endedCallText(r?.limits?.ended)?.text ?? null, hungText(r?.limits?.hung)].map((text) => (text === null ? null : html`<p${cls === null ? null : html` class="${cls}"`}>${ui.withCode(text)}</p>`));
}

/** What time limited the run, its warning and the last signs of work, as pairs. */
const timePairs = (r) => [
    ["Limits", limitsText(r.limits)],
    ["Time warning", limitWarningText(r.tokens?.timeWarned, "time limit")],
    ["Last step seen", r.limits?.lastStepAt ? timeHtml(msOf(r.limits.lastStepAt)) : null],
    ["Last activity seen", r.limits?.lastActivityAt ? timeHtml(msOf(r.limits.lastActivityAt)) : null],
    // Issue #1634: what kept it going without a step, which need not be what was seen last.
    ["Kept alive by", noStepWords(r.limits?.keptAliveBy)],
];

/** Where a run's size came from, the worker's `JOB_SIZE_SOURCES` in words (issue #1610). */
const SIZE_SOURCE_WORDS = Object.freeze({ trigger: "set on its automation", project: "its project's", env: "the deployment's", default: "built in" });
/** Whether more memory brings more processes (issue #1739, job-size.mjs `pidsLimitOf`): not at the ceiling, nor on OpenShell, which has one limit for every size. */
const morePids = (r) => !String(r.backend).startsWith("openshell") && Number.isSafeInteger(r.size?.memMiB) && pidsLimitOf(r.size.memMiB) < PIDS_CEILING;

/** The memory and processors it had and used, as `{ meter, pairs }`. */
function resourceParts(r) {
  const x = r.resources ?? null;
  const size = r.size ?? null;
  return { meter: x && size?.memMiB > 0 ? ui.meter({ value: x.memPeak, max: size.memMiB * 1024 * 1024, label: "Peak memory against size given" }) : null, pairs: [
    ["Size given", size ? `${count(size.memMiB)} MiB, ${Number.isSafeInteger(size.cpuCenti) && size.cpuCenti >= 0 ? coresText(size.cpuCenti) : "- cores"} (${Object.hasOwn(SIZE_SOURCE_WORDS, size.source) ? SIZE_SOURCE_WORDS[size.source] : cell(size.source)})` : "-"],
    ["Peak memory", x ? mib(x.memPeak) : "not reported"],
    ["Out-of-memory kills", x ? cell(x.oomKills) : null],
    ["CPU time", x && Number.isFinite(x.cpuUsec) ? `${(x.cpuUsec / 1e6).toFixed(1)} s` : null],
    ["Throttled", x && Number.isFinite(x.throttledUsec) ? `${(x.throttledUsec / 1e6).toFixed(1)} s` : null],
    ["Peak processes", x ? cell(x.pidsPeak) : null],
    // Issue #1739: a program that cannot start a process or a thread may hang instead of stopping.
    ["Process limit", x?.pidsRefused > 0 ? `reached: ${count(x.pidsRefused)} ${x.pidsRefused === 1 ? "start" : "starts"} refused, which can make a program hang${morePids(r) ? ". A job with more memory gets more processes" : ""}` : null],
    ["Peak swap", x?.swapPeak != null ? mib(x.swapPeak) : null],
    ["Memory pressure", x ? `${(x.memSomeUsec ?? 0) / 1e6} s some, ${(x.memFullUsec ?? 0) / 1e6} s full` : null],
    ["Throttled periods", x?.throttled],
    ["Host offered at admission", r.capacity ? `${r.capacity.slots ?? "?"} slots, ${r.capacity.memMiB ?? "?"} MiB, ${r.capacity.cpuCenti === "off" ? "CPU budget off" : r.capacity.cpuCenti != null ? coresText(r.capacity.cpuCenti) : "CPU budget unknown"}; ${r.capacity.cpus ?? "?"} physical CPUs` : null],
  ] };
}

export const runResources = withRun("Resources", (r) => {
  const { meter, pairs } = resourceParts(r);
  return html`${meter}${facts([...pairs, ...timePairs(r)])}`;
});

/** Whether it went on from a saved session, what it kept and what became of its plan or roadmap update, as pairs. */
function sessionPairs(r) {
  const s = r.session ?? null;
  const p = r.plan ?? null;
  return [
    ["Session", s && !unasked(r) ? (s.resumed ? "resumed" : `fresh${typeof s.reason === "string" ? `: ${nestedText("session.reason", s.reason)}` : ""}`) : onAutomation(r) ? "this trigger keeps no session" : parseLocalItem(r.target) !== null ? "none: a task on a folder keeps no session" : "none: this run keeps no session"],
    ["Kept", sessionSavedOf(r) ? `for the next run on ${r.target ?? "this target"}` : null],
    ["Transcript", s && Number.isFinite(s.bytes) ? `${count(s.bytes / 1024)} KB in the session store` : null],
    ["Plan", p ? `${cell(p.outcome)}${p.clamped ? ", clamped" : ""}${typeof p.reason === "string" && p.reason !== "" ? `: ${nestedText("plan.reason", p.reason)}` : ""}` : "none"],
    ["Plan id", p?.planId ? html`<span class="mono">${p.planId}</span>` : null],
    // Issue #1254: a roadmap job's update, only on its own run: what of it applied, and why not when it did not.
    ...(r.roadmapUpdate ? [["Roadmap", roadmapUpdateText(r.roadmapUpdate)]] : []),
    ...(typeof r.roadmapUpdate?.id === "string" ? [["Roadmap id", html`<span class="mono">${r.roadmapUpdate.id}</span>`]] : []),
  ];
}

export const runSession = withRun("Session and plan", (r) => facts([...sessionPairs(r), ...(r.viewProposal ? [["Proposed view", viewProposalText(r.viewProposal)]] : [])]));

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
 * telling an answer draft, a question grouping and a drafted fix from a trigger's job.
 */
export function mainCredentialText(record) {
  const c = recordedMainCredential(record?.mainCredential), other = otherAgentOf(record);
  // Issue #1843: another agent has a sign-in of its own on its machine, which no job of pi's is handed.
  if (other !== null) return `the sign-in of ${other} on its machine`;
  if (c === null) return null;
  if (c.source === "run-secret") {
    const owner = record.purpose === "answer-draft" ? "the answer rule's" : ["zero-touch-grouping", "fix-draft"].includes(record.purpose) ? "the zeroTouch block's" : "the trigger's";
    return `${owner} declared key${c.variable ? ` ${c.variable}` : ""}`;
  }
  return { "host-env": "the host's key", "pi-login": "the host's pi login", subscription: "a subscription connection", keyless: "no key (keyless)", "plan-credit": "the credit that comes with its login's plan" }[c.source];
}

/** What a run's models read from and wrote to the cache, and the calls no price or no model was found for, as pairs. */
const usagePairs = (r, models) => [
  ["Cache reads", models.reduce((n, m) => n + (m.cacheRead ?? 0), 0)],
  ["Cache writes", models.reduce((n, m) => n + (m.cacheWrite ?? 0) + (m.cacheWrite1h ?? 0), 0)],
  ["Unpriced calls", floorCountText(r.tokens, "unpriced")],
  ["No model resolved", r.tokens?.unresolved],
];
const pricedByText = (usage) => `Priced by pi-ai ${usage.piAi ?? "unknown"} at stream time.`;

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
  return titled("Model usage", html`${table("Model usage", ["Provider", "Model", "Calls", "Input", "Output", "Cost"], models.map((m) => html`<tr><td>${m.provider}</td><td>${m.model}</td><td>${count(m.calls)}</td><td>${count(m.input)}</td><td>${count(m.output)}</td><td>${usdText(Number.isFinite(m.cost) ? Math.round(m.cost * 1e6) : null)}${notional?.has(m.provider) ? " notional" : ""}</td></tr>`), "No per-model usage was recorded.")}${facts([["Credential", credential], ...usagePairs(r, models)])}<p>${pricedByText(u)}</p>`);
}

/** The venue's facts, what its policy admitted and what became of the workspace, as pairs: the Sandbox card's, and the ended run's fold. */
export function sandboxPairs(r, view) {
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const serves = servesOf(venue), custody = venueCustody(venue);
  const check = view.data?.sandboxCheck;
  const o = recordOpenshell(r);
  const workspace = refusedBeforeStart(r) ? "No workspace was made: the run was refused before it started." : sandboxShellRefusal(venue) ? `Its workspace is ${sandboxShellRefusal(venue)}.` : check?.retained === true && Number.isFinite(check.until) ? html`Kept on ${r.host} until ${exactTimeHtml(check.until)}. PI_SANDBOX_RETENTION_HOURS controls this window (24 hours by default; 0 keeps none).` : check?.retained === false ? check.why === "past-window" ? "Past its retention window: the sandbox command needs --pin." : SANDBOX_KEPT_TEXT[check.why] ?? check.reason ?? "Its workspace cannot be reopened." : `Its host keeps a run's workspace for PI_SANDBOX_RETENTION_HOURS after the run (24 hours by default), unless retention is off there${onAutomation(r) ? " or the run's trigger keeps no sandbox" : ""}. This console cannot read another host's workspaces; the CLI on that host decides.`;
  return [...(serves ? SERVES.map((key) => [key === "liveTranscript" ? "Live transcript" : key === "sandboxShell" ? "Sandbox shell" : capitalised(key), SERVES_TEXT[key]?.[serves[key]]]) : [[VENUE_LABEL, "This console does not know this venue yet."]]), [VENUE_LABEL, BACKENDS[venue]?.describe ?? "This console does not know this venue yet."], ["Who holds the credentials", custody ? CUSTODY_TEXT[custody] : "unknown"], ["Sandbox policy", o ? openshellCountsText(o) : null], ["Rule hosts", o ? o.ruleHostCount === 0 ? openshellHostsText(o) : html`${o.ruleHostCount} rule hosts: ${o.ruleHosts.map((name) => ui.chip(name))}${o.ruleHostCount > o.ruleHosts.length ? ` and ${o.ruleHostCount - o.ruleHosts.length} more` : ""}` : null], ["Private endpoints", (() => { const p = recordPrivateEndpoints(r); return p ? privateEndpointsText(p) : null; })()], ["Workspace", workspace], ["Replica", Number.isInteger(r.replica) ? `replica ${r.replica} of ${r.replicas}: each replica is its own sandbox, racing the others on the same event` : null]];
}

/** A run no automation started whose record says that its trigger sets no `run.resume` (`disabled`, which the worker writes of a run that asked for no session). */
const unasked = (r) => r?.session?.reason === "disabled" && !onAutomation(r);

/** Why a run that kept no session has none (issue #1655): `run.resume` is said only of a run that has an automation to set it on. */
function noSessionText(r) {
  if (onAutomation(r)) return "This run's trigger keeps no session (no run.resume), so there is no transcript to fork.";
  return parseLocalItem(r?.target) !== null
    ? "A task on a folder keeps no session, so there is no transcript to fork. Run it again, or answer it, and it goes on from its change."
    : "This run keeps no session, so there is no transcript to fork.";
}

/**
 * The terminal's chat with a finished run (issue #647): `{ why, body }`, the command that forks its saved session on a host that
 * holds the session store, or why there is none, said before the command is offered.
 */
export function terminalChat(view, chat, record, jobId) {
  const kept = sessionSavedOf(record);
  const why = !kept ? record?.session?.reason && !unasked(record) ? `${nestedText("session.reason", record.session.reason)} There is no saved transcript to fork.` : noSessionText(record) : sessionKeyOfRecord(record) === null ? "This run's session cannot be found from its record (a pull or merge request's session is keyed by its head branch, which the record does not carry), so a fork would refuse." : null;
  if (why !== null) return { why, body: null };
  return { why: null, body: html`<p class="note">Continue it in your own pi, as a fork of its session, on a host that holds the session store (PI_SESSIONS_DIR): its command is below. The session's transcript is not redacted and goes to your pi's provider; the run's own transcript is never written.</p>${chat?.newer?.jobId ? html`<p class="warn">The session holds a later run's turns too: ${runLink(chat.newer.jobId)} continued it on ${record.target} after this run.</p>` : null}${command(jobId, record?.host)}` };
}

/**
 * What a record says of its own run's progress: `{ body, steps, names, why }`: its counters, its skill's declared steps with pi's
 * notes and the phases pi named (both an operator's, and only from a live key that is this attempt's), and why there is none.
 */
export function endedProgress(view) {
  const record = recordOf(view);
  const g = view.data?.progress ?? null;
  const live = isProgressSnapshot(g) && !view.data?.progressContinues ? g : null;
  const recordEnd = typeof record?.endedAt === "string" ? Date.parse(record.endedAt) : Number.NaN;
  const body = recordProgressBody(record, view.data?.possibleCalls ?? null);
  // Both bounds: a key that started before this record's attempt did is an EARLIER attempt's (attempt 2 refused before
  // its container leaves attempt 1's ended key in place), and its phase names are not this record's. An unreadable
  // start pairs with nothing, as an unreadable end does.
  const recordStart = typeof record.startedAt === "string" ? Date.parse(record.startedAt) : Number.NaN;
  const same = live && live.ended && Number.isFinite(recordEnd) && Number.isFinite(recordStart) && live.startedAt >= recordStart && live.startedAt <= recordEnd;
  // Issue #1355: the record holds the declared steps itself, for every role, so the key adds them no second time: its
  // phases for a run that reported those, and for one that reported steps pi's notes, which the record never holds.
  const keyed = same && view.role === "operator";
  const stepped = live?.skillSteps?.reported === true;
  const steps = recordSteps(record, keyed && stepped ? live.stepNotes : null);
  const names = keyed && !stepped && live.phases.length > 0 ? html`<h3>Phases</h3>${phaseBody({ ...live, skillSteps: null }, true)}` : null;
  // Issue #712: a record that names its live skip says it; one on a venue that does not always stream adds that cause.
  const cause = liveAbsentCause(record);
  const why = cause?.skipped ? `it had no live transcript to read it from: ${cause.skipped}` : cause?.venue ? `an older worker, run progress off on its host, ${VENUE_MAY_NOT_STREAM}` : "an older worker, or run progress off on its host";
  return { body, steps, names, why };
}

/**
 * The Loaded fold (issue #800): what the job had when it started, from its record, one
 * line per kind with the details folded. Its top line says whether everything the trigger asks for loaded, or names what
 * did not, with a way to where each thing is fixed. Both roles read the same words, names, versions, counts and states and
 * never content; a viewer has no button. A running job's line says when the card arrives: the record is written from the
 * exit line, and a live card would need the worker to trust a second line during the run. An agent's page draws no card: its copy
 * of the record has no `loaded`, by rule (`agentReadProjection`), and a card over that copy would say "an older release wrote this".
 */
export function runLoaded(view) {
  const got = loadedParts(view);
  return got === null ? html`` : ui.card({ title: LOADED_WORDS.title, sub: LOADED_WORDS.sub, body: got.body });
}

/**
 * What the Loaded card and the ended run's What it loaded both say, `{ verdict, body }`, or null for no card. `narrow` draws the
 * fold's table as a list, for the page's side, which is too narrow for its four columns (issue #1360).
 */
export function loadedParts(view, { narrow = false } = {}) {
  if (view.role === "agent") return null;
  const r = recordOf(view);
  if (!r && !runningWithoutRecord(view)) return null;
  const v = r ? loadedVerdict(r, view.data?.hostLoads ?? null, { jobState: view.data?.chat?.jobState ?? null }) : runningVerdict(view.data?.activeRun?.triggerIndex);
  const operator = view.role === "operator";
  const repositoryHref = r ? forgeBaseLinkOf(r, view.env) : null;
  const fix = (entry) => (operator ? entry.fixes.map((one) => fixButton(one, { repositoryHref })) : null);
  // A problem and a chosen line draw their icon and tone; the quiet ones (no record, nothing loaded) are one muted line, as on the card.
  const line = (entry, lead = null) => html`${lead === null ? null : html`${lead} `}${entry.bold ? html`<b>${entry.bold}</b> ` : null}${entry.rest}${(entry.then ?? []).map((part) => html` <b>${part.bold}</b> ${part.rest}`)}`;
  const top = v.tone === "idle" ? html`<span class="muted">${line(v)}</span>` : stateLine(v.tone, v.icon, line(v, v.lead));
  const small = v.small.map((text) => html`<small>${text}</small>`);
  const also = v.also.map((entry) => html`<p class="ld-top">${stateLine(entry.tone, entry.icon, line(entry))} ${fix(entry)}</p>`);
  const used = operator && r && !refusedBeforeStart(r) ? skillsUsedRow(view.data?.toolLog, r.flow) : null;
  // Issues #1317, #1328: what it was told of its project and what it proposed for it, on the ended run's page (`narrow`).
  const rows = r ? [...loadedRows(r), ...(used ? [used] : []), ...(narrow ? knowledgeRows(r) : [])] : [];
  const fold = r ? loadedFold(r) : [];
  const folded = fold.length === 0 ? null : html`<details class="ld-more"><summary>${LOADED_WORDS.fold}</summary>${narrow ? html`<ul class="wf-att ld-items">${fold.map((row) => html`<li><span><b>${row.kind}</b> ${wordsHtml(row.name)}${row.version ? html` ${row.version}` : null}</span><span class="muted">${wordsHtml(row.from, { repositoryHref })}</span></li>`)}</ul>` : html`<div class="tbl-wrap"><table class="tbl tbl--stack ld-fold"><caption class="sr">What ${r.jobId} loaded</caption><thead><tr><th scope="col">Kind</th><th scope="col">Name or count</th><th scope="col">Version</th><th scope="col">From</th></tr></thead><tbody>${fold.map((row) => html`<tr><td>${row.kind}</td><td class="ld-fold__n">${wordsHtml(row.name)}</td><td${row.version ? html` data-l="Version"` : null}>${row.version}</td><td class="wide">${wordsHtml(row.from, { repositoryHref })}</td></tr>`)}</tbody></table></div>`}</details>`;
  return { verdict: v, body: html`<p class="ld-top">${top} ${fix(v)}${small}</p>${also}${rows.length > 0 ? loadedList(rows) : null}${narrow && r ? proposedLinks(r, operator) : null}${folded}${fold.length > 0 ? loadedFoot(LOADED_WORDS.foot) : null}` };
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
  return runKeptFiles(view);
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

function artifactsBody(r, a, view = null, { list = false } = {}) {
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
    const small = image ? html`<a href="${href}" target="_blank" rel="noopener noreferrer"><img src="${href}" alt="${f.name}" width="240" loading="lazy"></a>` : null;
    const kind = html`${image ? "image" : text ? (f.scrubbed ? "text, cleaned of the job's secrets" : "text") : "download"}${own.includes(f) ? (a.requestDoubt !== undefined ? ", operators only: this run's request shows images, and this may be one" : a.requestUnread === true ? ", operators only: this run's request could not be read" : ", part of its request: operators only") : ""}`;
    if (list) return html`<li>${link}${pin}${small === null ? null : html`<span class="run-thumb">${small}</span>`}<span class="muted">${kind} · ${artifactSizeText(f.size)}</span></li>`;
    return [html`${link}${pin === null ? null : html` ${pin}`}${small === null ? null : html`<br>${small}`}`, artifactSizeText(f.size), kind];
  });
  const shown = list ? html`<ul class="wf-att run-files" aria-label="Files this run kept">${rows}</ul>` : ui.tbl({ label: "Files this run kept", heads: ["File", "Size", "Kind"], rows, stack: true });
  const where = host === null ? "" : html` on ${host}`;
  const request = ownMore > 0 && a.requestDoubt !== undefined ? html`<p class="note">${count(ownMore)} ${ownMore === 1 ? "file is" : "files are"} for an operator only: this run's request shows images, and nothing says which of these they are.</p>` : ownMore > 0 && a.requestUnread === true ? html`<p class="note">${count(ownMore)} ${ownMore === 1 ? "file is" : "files are"} for an operator only: this run's request could not be read, so which of them it shows is not known.</p>` : ownMore > 0 ? html`<p class="note">${count(ownMore)}${rows.length > 0 ? " more" : ""} ${ownMore === 1 ? "file is" : "files are"} part of this run's request, which only an operator sees.</p>` : null;
  return html`${rows.length > 0 || request === null ? shown : null}${request}${droppedLines(a.dropped)}${a.clockAhead === true ? html`<p class="note">Kept${where}. Its clock was ahead when these were kept, so until when is not to be trusted.</p>` : a.keepUntil ? html`<p class="note">Kept${where} until ${exactTimeHtml(msOf(a.keepUntil))}.</p>` : html`<p class="note">Kept${where} until ${host === null ? "this host" : host}'s retention removes them.</p>`}`;
}

/**
 * A run with No limit (issue #1456, the WorkRunCalm card's `p-wr-nolimit`): its turns as taken and what it paid, then what could still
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
  const paid = recordedPlanCredit(r.planCredit) !== null ? `nothing, and $${(r.planCredit.settledMicros / 1e6).toFixed(2)} of included credit` : Number.isFinite(r.tokens?.cost) ? `$${Number(r.tokens.cost).toFixed(2)}` : "not known";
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

// ---- the page of an ended run (issue #1360, the WorkRunCalm card) ----------------------------------------------------------

/** Pairs as the card's `wf-props`, those with no value left out; null where none has one. */
function props(pairs) {
  const kept = pairs.filter(([, value]) => value !== null && value !== undefined && value !== "");
  return kept.length === 0 ? null : html`<dl class="wf-props">${kept.map(([k, v]) => html`<div><dt>${k}</dt><dd><span>${v}</span></dd></div>`)}</dl>`;
}

const operatorOf = (view) => view.role === "operator";
/** ` on Claude, own` beside a run's model: its login's name for an operator, its id for everyone else, and nothing where the plan says it. */
const onLogin = (r, view) => { const login = runLoginOf(r, view); return login === null ? "" : html` on ${login.name ?? html`<span class="code">${login.id}</span>`}`; };

/** What a fact no record of this run holds reads: a key that is null says that it did not apply, one that is not there says nothing. */
export const NOT_RECORDED = "not recorded";
const orNotRecorded = (value, none) => (value === undefined ? NOT_RECORDED : none);
/** `pairs` with the values of `over` in the place of their own: where this page can say less than the live page's shared pairs do. */
const saidAs = (pairs, over) => pairs.map(([k, v]) => [k, Object.hasOwn(over, k) ? over[k] : v]);

/** The runs pi-dispatch starts for itself, by the record's `purpose` (a refused one has it as its kind), as what started them. */
const PURPOSE_STARTERS = Object.freeze({
  council: "pi-dispatch: a council on a request of this project",
  "merge-review": "pi-dispatch: a merge grant's review",
  "answer-draft": "pi-dispatch: the answer rule, for a run that asks",
  "zero-touch-grouping": "pi-dispatch: to group the questions runs ask",
  "model-pool-check": "pi-dispatch: a check of a model pool",
  "dispatcher-decision": "pi-dispatch: a dispatcher that had to decide",
  "task-draft": "pi-dispatch: a draft of a task",
  "fix-draft": "pi-dispatch: a draft of a fix, for a question runs keep asking",
});
/** The same, for the runs whose record names no purpose and whose id does: the ids are the worker's own (`enqueueWorkflowStepJob`, `enqueueWatchJob`, `executeCanary`). */
const ID_STARTERS = Object.freeze([
  [/^parts-draft-[0-9a-f]{16}$/, "pi-dispatch: parts proposed for a project"],
  [/^plan-draft-[0-9a-f]{16}$/, "pi-dispatch: a goal's tasks, drafted for a person"],
  [/^steps-draft-[0-9a-f]{16}$/, "pi-dispatch: the steps of a To do, written for a person"],
  [/^goals-draft-[0-9a-f]{16}$/, "pi-dispatch: a look at the goals"],
  [/^dispatcher-step-[0-9a-f]{32}-[0-9]+-[0-9]+$/, "pi-dispatch: a step of a dispatcher's workflow"],
  [/^watch-(?:dispatch|action)-[0-9a-f]{64}$/, "a watch rule, for something it found"],
  [/^watch-start-[0-9a-f]{32}$/, "a learning automation, to look into what it found"],
  [/^canary-[0-9a-f-]{36}$/, "a model canary, which runs an ended run's work again on another model"],
]);
/** What pi-dispatch itself started this run for, or null for a run of anything else. */
function ownStarter(r) {
  const purpose = typeof r.purpose === "string" ? r.purpose : r.kind;
  // The id first: proposed parts are a draft of a task by their purpose.
  return ID_STARTERS.find(([id]) => id.test(r.jobId ?? ""))?.[1] ?? (Object.hasOwn(PURPOSE_STARTERS, purpose ?? "") ? PURPOSE_STARTERS[purpose] : null);
}

/**
 * Whether a run ran under an automation's settings (issue #1655), so a line may send a person to them. By its row or its type, or by
 * what else names one: a schedule's or a test of main's id, a local event. Never a run pi-dispatch started for itself, nor another
 * local one: a task on a folder, `pi-dispatch run`, a child of a run. A forge's run without a row is an event's or its answer's, whose
 * automation the record does not name.
 */
export function onAutomation(r) {
  if (!r || ownStarter(r) !== null) return false;
  if (Number.isSafeInteger(r.triggerIndex) || typeof r.triggerType === "string" || typeof r.localEvent?.id === "string") return true;
  return cronRunOf(r.jobId) !== null || mainRunOf(r.jobId) !== null || r.kind !== "local";
}

/** The deliveries the worker and the console name themselves: an answer's run, an approval's deadline, a press in the console. */
const QUESTION_ID = /(?:^|-)question-[0-9a-f]{12}-[0-9]+(?:-[0-9]+)?$/;
const EXPIRY_ID = /^approval-expiry-[0-9a-f]{64}$/;
const CONSOLE_ID = /(?:^|-)console-[0-9a-f]{16}(?:-r[0-9]+)?$/;
const FOLDER_TASK_ID = /^folder-task-.+-[1-9][0-9]*-([1-9][0-9]*)$/;
const DECIDED = Object.freeze({ approved: "approved what it asked for", declined: "declined what it asked for", question: "wrote back on what it asked for" });

/** An answer's run, by the question or the approval its record names, or by its id; null for any other. */
function answerStarter(r) {
  if (["continue", "answer"].includes(r.question?.role) || QUESTION_ID.test(r.jobId ?? "")) return `${r.startedBy === "council" ? "its project's council, which gave " : ""}an answer to the question a run asked`;
  const { decision, actorKind, actorId } = r.approval ?? {};
  if (actorId === "expiry" || EXPIRY_ID.test(r.jobId ?? "")) return "the deadline of an approval nobody answered";
  if (!Object.hasOwn(DECIDED, decision ?? "")) return null;
  return actorKind === "system" ? "a decision on what it asked for" : `${actorKind === "council" ? "its project's council, which" : "a person, who"} ${DECIDED[decision]}`;
}

/**
 * What started an ended run, from its record and its id alone, or "not recorded": never a guess from what is missing. The LATEST cause
 * first, since a job that goes on from another carries that one's fields: a recovery and an answer's run keep who made the task and the
 * automation's row, a deadline's keeps that the run which asked was a recovery or a fork, an answer's that it was a fork, and every
 * task, drive and follow-up has the row whose settings it runs with. So in this order: a deadline, a recovery, a fork nobody
 * answered, a run of pi-dispatch's own, an answer, a person's new task, a roadmap's drive, a follow-up, the run whose outbox asked for
 * it, what the id tells (`cronRunOf`, a folder's task, the console), and the row, which is the whole answer only where nothing
 * else is. The row is still named beside the others. A reader who is no operator gets no person's name and no other run's id.
 */
export function starterText(r, view) {
  const operator = operatorOf(view);
  // A value that is no run's id is no record of one, and says nothing.
  const names = (id) => typeof id === "string" && RUN_ID_RE.test(id);
  const run = (id) => (operator ? html` ${runLink(id)}` : "");
  const code = (id) => html`<span class="code">${bannerCut(id)}</span>`;
  const row = Number.isSafeInteger(r.triggerIndex) ? starterRow(r, view) : null;
  const under = (words) => (row === null ? words : html`${words}, with the settings of ${row}`);
  const answered = answerStarter(r);
  if (EXPIRY_ID.test(r.jobId ?? "")) return under(answered);
  if (names(r.recoveryOf)) return under(html`a recovery of a run that was lost${run(r.recoveryOf)}`);
  if (answered === null && names(r.fork?.fromJob)) return under(html`a fork of another run${run(r.fork.fromJob)}`);
  if (r.startedBy === "dispatcher" && names(r.dispatcherStart?.dispatcher)) return under(html`the learning automation <a class="link" href="${hrefOf("dispatchers", { id: r.dispatcherStart.dispatcher })}">${r.dispatcherStart.dispatcher}</a>${Number.isSafeInteger(r.dispatcherStart.step) ? `, step ${r.dispatcherStart.step}` : ""}`);
  const own = ownStarter(r);
  if (own !== null) return own;
  if (answered !== null) return under(answered);
  if (r.startedBy === "new-task") return under(operator && typeof r.newTask?.by === "string" ? `${r.newTask.by}, who started it here` : "a person, who started it here");
  if (r.startedBy === "roadmap-drive") return under("a drive of its project's roadmap");
  if (r.followUp || isFollowUpJobId(r.jobId)) return under(`pi-dispatch, which sent the work back${FOLLOW_UP_JOB_CAUSES.includes(r.followUp?.cause) ? ` for ${followUpProblemText({ cause: r.followUp.cause })}` : ""}${r.followUp && followUpTryText(r.followUp) !== null ? `, ${followUpTryText(r.followUp)}` : ""}${r.followUp?.fresh === true ? ", as a new run without the earlier conversation" : ""}`);
  if (names(r.parentJobId)) return under(html`another run${run(r.parentJobId)}`);
  const cron = cronRunOf(r.jobId);
  if (cron !== null) {
    const at = Number.isSafeInteger(cron.ms) && !Number.isNaN(new Date(cron.ms).getTime()) ? cron.ms : null;
    if (cron.kind === "manual") return html`hand, from the schedule ${code(cron.id)}`;
    if (cron.kind === "roadmap-due") return html`its roadmap, which was due, from the schedule ${code(cron.id)}`;
    return html`the schedule ${code(cron.id)}${at === null ? null : html`, for ${clockHtml(at, view.now)}`}`;
  }
  const main = mainRunOf(r.jobId);
  if (main !== null) return html`a merge into the default branch, for the test ${code(main.id)}`;
  const folderRun = FOLDER_TASK_ID.exec(r.jobId ?? "")?.[1];
  if (folderRun !== undefined) return folderRun === "1" ? "a person, who made the task here" : "a person, who had the task run again";
  if (CONSOLE_ID.test(r.jobId ?? "")) return under("the console, to run it again or to answer it");
  if (row !== null) return row;
  if (typeof r.localEvent?.id === "string") return html`the automation ${code(r.localEvent.id)}${typeof r.localEvent.type === "string" ? ` (${r.localEvent.type})` : ""}`;
  return NOT_RECORDED;
}

/** The automation's row a record names, in the words today's triggers file has for it. */
function starterRow(r, view) {
  const t = view.data?.trigger ?? null;
  const words = t === null ? null : triggerWords(t, view.role);
  return html`<a class="link" href="${hrefTo(view, "trigger", { index: r.triggerIndex }) ?? hrefOf("config")}">${words ?? `row ${r.triggerIndex + 1}`}</a>${words === null ? (typeof r.triggerType === "string" ? ` (${r.triggerType})` : null) : html` <small class="muted">row ${r.triggerIndex + 1} (${cell(r.triggerType)}), as the triggers file says now</small>`}`;
}

/** Steering, as an ended run's record tells it: one that counts no message does not say that its automation asked for none. */
const steeringText = (r, view) => (recordSkips(r).steerSkipped !== null || r.steered ? skipRows(r, view).find(([k]) => k === "Steering")[1] : "none is recorded");

/** The icon of a forge's token: a name, so the scan for started git processes reads no call in the line that draws it. */
const FORGE_ICON = "git";
const EARLIER_RECORD = "not recorded: an earlier release wrote this record";
/** Its forge token (issue #1311), as the record's `credentials` tells it. */
function forgeTokenText(held, r, layered) {
  if (held === null) return EARLIER_RECORD;
  return held.forge ? `${forgeTokenHeldText(held.forge, r.forgeTokenEnd, layered)}${layered ? `. ${PLACED}` : ""}` : "none: this run was given no forge token";
}
/** What a venue whose own layer holds the credentials (OpenShell) showed the agent of a secret. */
const PLACED = "The agent saw a placeholder, which its venue swapped for the real one outside the sandbox";
/** Names of variables, each as code, with how many more there were. */
const variablesHtml = (names, more = 0) => html`${names.map((name, i) => html`${i === 0 ? "" : ", "}<span class="code">${name}</span>`)}${more > 0 ? ` and ${count(more)} more` : ""}`;

/** How long it took, or null where its record has no two times. */
export function tookText(r) {
  const started = msOf(r.startedAt), ended = msOf(r.endedAt);
  return Number.isFinite(started) && Number.isFinite(ended) && ended >= started ? ageText(ended - started) : null;
}

/** Whether it completed and its branch is as it was (issue #1308), by the record a worker kept of what became of its work. */
const left = (r, view) => leftNoChange({ outcome: r.outcome, reason: recordReason(r) }, view.data?.outcome?.change);

/** Its outcome in one word, or the sentence of a run that lacked something (issue #800). */
export function endedWord(r, view) {
  const note = outcomeNote(r);
  if (note !== null) return note;
  const w = outcomeWord(r.outcome, recordReason(r));
  if (left(r, view)) return NO_CHANGE_WORD;
  return capitalised(w.known ? w.word : bannerCut(r.outcome));
}

/** The mark of how it ended: Ready for a clean end, Needs a fix for one that lacked something, failed or was refused, and none for any other. */
function endedMark(r) {
  if (outcomeNote(r) !== null) return "fix";
  const { word } = outcomeWord(r.outcome, recordReason(r));
  return word === "completed" ? "ready" : word === "failed" || word === "refused" ? "fix" : null;
}

/** The task's work record as this page has it: `{ record, pull }`, `pull` its pull request (`workPull`), or `{ state }` where there is none to read. */
export function workOf(view) {
  const got = view.data?.work;
  if (got === null || got === undefined || got.none) return { state: "none" };
  if (got.unread) return { state: "unread" };
  if (got.newer) return { state: "newer" };
  return { state: "read", record: got.record, pull: workPull(got.record, view) };
}

/** Whether its pull request is over, so nothing is left to merge: the merge gate merged it, or the last look read it merged or closed. */
export function pullOver(view) {
  const state = workOf(view).pull?.pr.state;
  return view.data?.mergeGate?.outcome === "merged" || state === "merged" || state === "closed";
}

/**
 * Where the change stands, from the work record's last look alone: merged, closed, a draft, or open and not merged. Whether a
 * person or a merge grant merges it is the merge card's to say, so no word here claims either.
 */
function deliveryText(pull) {
  const { pr } = pull;
  if (pr.state === "merged") return "merged";
  if (pr.state === "closed") return "closed without a merge";
  if (pr.state !== "open") return "not looked at yet";
  return pr.draft === true ? "a draft: not ready to merge" : "open, not merged";
}

/** What the head says of the pull request after how it ended, or null: only what the last look read. */
export function deliveryClause(view) {
  const work = workOf(view);
  const pull = work.state === "read" ? work.pull : null;
  if (pull === null || pull.pr.state === null) return null;
  if (pull.pr.state !== "open") return pull.pr.state === "merged" ? "its pull request is merged" : "its pull request was closed";
  if (pull.pr.draft === true) return "its pull request is a draft";
  const checks = workChecksText(work.record.checks);
  return checks?.mark === "ready" ? "its pull request waits for a merge" : checks?.mark === "fix" ? "its checks failed" : "its pull request is open";
}

/** Whether a recovery went on from this run, by its record's own reason or the reader's word (issue #662), and as which run where that is known. */
export const goesOn = (r, view) => Boolean(view.data?.progressContinues) || recordReason(r) === "recovery-enqueued";
export const continuedAs = (view) => {
  const as = view.data?.progressContinues?.as;
  return typeof as === "string" && RUN_ID_RE.test(as) ? runLink(as) : "a recovery job";
};

/** The run page's crumbs of an ended run on a task: Tasks, the task, this attempt; null for any other, which keeps the run's own. */
export function runEndedCrumbs(view) {
  if (!runEnded(view)) return null;
  const item = fromNewerRelease(recordOf(view)) ? null : workItemOfRun(recordOf(view));
  const task = item === null ? null : hrefTo(view, "task", { item });
  if (task === null) return null;
  return [html`<a href="${hrefTo(view, "tasks")}">Tasks</a>`, html`<a href="${task}">${shortRef(item)}</a>`, html`<span aria-current="page">Attempt ${recordOf(view).jobId}</span>`];
}

/** The heading of an ended run: its task's title for an operator who may read it, else the task's short name; null for a run on no task, whose id is its name. */
export function runEndedTitle(view) {
  if (!runEnded(view) || fromNewerRelease(recordOf(view))) return null;
  const item = workItemOfRun(recordOf(view));
  return item === null ? null : titleOf(view, item) ?? shortRef(item);
}

/** The head's buttons of an ended run: its task, and Run again, which leads to the form that previews it, only where that form stands. */
export function runEndedActs(view) {
  if (!runEnded(view) || fromNewerRelease(recordOf(view))) return html``;
  const r = recordOf(view);
  const item = workItemOfRun(r);
  const task = item === null ? null : hrefTo(view, "task", { item });
  const again = canAct(view) && runIdOf(view) !== null && r.purpose !== "council" && localShort(r.target) === null && rerunRefusal(r, view) === null;
  return html`${task === null ? null : ui.btn({ href: task, label: "Open the task", icon: "issue" })}${again ? ui.btn({ href: "#p-actions", label: "Run again", icon: "rerun" }) : null}`;
}

/** The line under an ended run's heading: its mark, which attempt, how it ended and where its change stands. */
export function runEndedHeadline(view) {
  const r = recordOf(view);
  const took = tookText(r);
  const attempt = Number.isSafeInteger(r.attempt) && r.attempt > 0 ? `Attempt ${r.attempt} · ` : "";
  const word = endedWord(r, view);
  const clause = fromNewerRelease(r) ? null : deliveryClause(view);
  const kind = fromNewerRelease(r) ? null : endedMark(r);
  return html`${kind === null ? null : html`${ui.mark(kind, { beside: true })} `}<span>${attempt}${attempt === "" ? word : `${word.charAt(0).toLowerCase()}${word.slice(1)}`}${took === null ? "" : `${word === NO_CHANGE_WORD ? "," : ""} in ${took}`}${otherAgentOf(r) === null || refusedBeforeStart(r) ? "" : `, with ${otherAgentOf(r)}`}${clause === null ? "" : ` · ${clause}`}</span>`;
}

/** What became of this run's work as a worker followed it: `{ facts, pending }`, or `{ says }` where there is none to show. */
function followedOf(view, r) {
  const got = view.data?.outcome;
  // The load says it too (`unfollowed`): an agent's copy of the record holds no purpose.
  if (OUTCOME_UNFOLLOWED_PURPOSES.includes(r.purpose) || got?.unfollowed === true) return { facts: null, says: "none of its own: a run of this kind changes no branch" };
  if (got === null) return { facts: null, says: notFollowedText(r.kind) };
  if (got === undefined) return { facts: null, says: "not known here" };
  if (got.unread === true) return { facts: null, says: OUTCOME_UNREAD_TEXT, short: true };
  if (got.newer === true) return { facts: null, says: OUTCOME_NEWER_TEXT, short: true };
  return { facts: got, pending: outcomePending(got, view.now) };
}
/** The same where the card has a line of it: not for a folder's task, a council, or a run refused before its container started. */
const outcomeFollowed = (view, r) => (localShort(r.target) !== null || r.purpose === "council" || endedBeforeContainer(r) ? null : followedOf(view, r));
/** Whether this page's Outcome card, or that of a run that asks, says that what became of the change could not be read: the pill's mark for it (`dataUnread`). */
export const outcomeShort = (view) => { const r = recordOf(view); return (runEnded(view) ? !fromNewerRelease(r) : askedOutcome(view) !== null) && outcomeFollowed(view, r)?.short === true; };
const OUTCOME_DELIVERY_WORDS = Object.freeze({ open: "open, not merged", closed: "closed without a merge", none: "no pull request was opened" });
/** What followed the merge, and when: until when it is watched, when it was reverted, and what its checks said. */
function afterText(o, pending, view) {
  const word = outcomeAfterText(o.after, pending);
  if (o.after === "watching" && o.mergedAt !== null) return html`${word}, until ${exactTimeHtml(msOf(o.mergeSeenAt ?? o.mergedAt) + OUTCOME_STEP_DELAYS_MS["after-7d"])}`;
  if (o.after === "stable") return "stable: 7 days with no revert and no failed check";
  if (o.after === "reverted" && o.revertedAt !== null) return html`${ui.mark("fix", { beside: true })} ${word}, ${timeHtml(msOf(o.revertedAt), view.now)}`;
  return ["reverted", "checks-failed"].includes(o.after) ? html`${ui.mark("fix", { beside: true })} ${word}` : word;
}

/**
 * What became of its change, a row each: what it did to its branch, its checks at its own head, the review, whether it was merged as it
 * left it and what followed the merge, from the record a worker kept of this run's work (issue #1308), and the pull request as it is now
 * from the task's work record: `{ pairs, pull, known, checks, review, after }`, `known` whether that pull request was looked at, and the last three
 * what the short list of the page says of its checks, its review and what followed its merge, each null where there is none.
 */
export function outcomeRows(view, r) {
  const work = workOf(view);
  const pull = work.state === "read" ? work.pull : null;
  const known = pull !== null && pull.pr.state !== null;
  const checks = known && pull.pr.state === "open" ? workChecksText(work.record.checks) : null;
  const item = workItemOfRun(r);
  const own = localShort(r.target) !== null;
  const council = r.purpose === "council";
  // A worker that followed it saw that none was opened from its branch, whatever the task's record holds.
  const f = outcomeFollowed(view, r);
  const o = f?.facts ?? null;
  const none = o?.delivery === "none" && o.branch !== "pull-request";
  const gated = Number.isSafeInteger(view.data?.mergeGate?.pullRequest) ? view.data.mergeGate.pullRequest : null;
  const pullText = own || council ? null
    : none && pull === null && gated === null ? "none"
    : work.state === "unread" ? WORK_UNREAD : work.state === "newer" ? WORK_NEWER
    : pull !== null ? html`${pull.href ? ui.outLink({ href: pull.href, label: pull.label }) : pull.label} ${known ? workPullRequestText(pull.pr) : "not looked at yet"}`
    // A scheduled run has no work record; the merge gate's decision names the pull request it made (issue #1360, the last review).
    : gated !== null ? `#${gated}, as the merge gate read it`
    : item === null ? "not recorded: its record names no issue or pull request" : work.state === "none" ? "not known: its task has no work record" : "none yet";
  // Refused before its container started, it can have changed nothing, and there was no pass to judge.
  const never = endedBeforeContainer(r);
  const marked = (c) => html`${c.mark ? html`${ui.mark(c.mark, { beside: true })} ` : null}${c.text}`;
  // Its own head's checks where a worker read them, else the pull request's own.
  const headChecks = o !== null && o.change !== "none" && (o.checks !== null || f.pending || checks === null) ? outcomeChecksText(o.checks, f.pending) : checks;
  const ciFiles = o?.checksEditable === true ? `; ${CI_FILES_TEXT}` : null;
  // A second agent's word under a merge grant, beside what stands on the forge: two readers, so each is named.
  const agents = o !== null && o.review !== null && o.review !== "none" ? `${outcomeReviewText(o.review, f.pending)} by the second agent` : null;
  const review = agents !== null ? `${agents}${known ? `; on the forge: ${workReviewText(work.record)}` : ""}` : known ? workReviewText(work.record) : o !== null && o.change !== "none" ? outcomeReviewText(o.review, f.pending) : null;
  // A merge either read saw is a merge: the task's own look may be the older one.
  const merged = isMergedOutcome(o);
  // The task's look saw the merge and the run's own look comes after it.
  const early = !merged && known && pull.pr.state === "merged";
  const others = o?.branch === "pull-request" && o.delivery === "none";
  const delivery = merged ? html`merged${o.mergedBy === "grant" ? " by the merge grant" : ""}${o.mergedAt === null ? null : html`, ${timeHtml(msOf(o.mergedAt), view.now)}`}` : known ? deliveryText(pull) : o === null || o.change === "none" ? null : others ? "not followed: the pull request is not the job's own" : o.delivery === "open" && !f.pending ? "open when it was last read" : OUTCOME_DELIVERY_WORDS[o.delivery] ?? unknownText(o, f.pending);
  const pairs = council ? [] : [
    ["Change", never ? "none: it was refused before its container started" : own ? "on its task, to read and to apply" : o === null ? f.says : outcomeChangeText(o, f.pending)],
    ["Pull request", o !== null && o.pullRequest !== null && pull === null ? `#${o.pullRequest}` : pullText],
    ["Checks", headChecks === null ? null : html`${marked(headChecks)}${ciFiles}`],
    ["Review", review],
    ["Delivery", delivery],
    ["First pass", o === null || o.change === "none" ? null : early ? emptyText(f.pending) : outcomeFirstPassText(o, f.pending)],
    ["After the merge", o === null || o.change === "none" || o.delivery === "closed" ? null : merged ? afterText(o, f.pending, view) : early ? emptyText(f.pending) : ["unknown", "none", null].includes(o.delivery) ? null : "not merged yet"],
  ];
  return { pairs, pull, known, checks: headChecks, review, after: o !== null && merged ? afterText(o, f.pending, view) : null };
}

/**
 * What a run that stopped to ask a person had changed by then, in the same rows; null where it changed nothing, or for any other run.
 * Its state's card says that it asks, and this says no word of how it ended.
 */
function askedOutcome(view) {
  const r = recordOf(view);
  if (r === null || typeof r !== "object" || fromNewerRelease(r) || !ASKING.includes(recordReason(r))) return null;
  const f = outcomeFollowed(view, r);
  // A folder's run opens no pull request, and a page whose load read none at all says nothing of it.
  if (f === null || r.kind === "local" || view.data?.outcome === undefined || (f.facts?.change === "none" && f.facts.delivery === "none")) return null;
  return wfCard({ title: "What it changed before it asked", body: props(outcomeRows(view, r).pairs) });
}

/**
 * Outcome (the card's `p-wr-outcome`): why it ended as it did and what to do, what it queued, then what became of its change:
 * what it did to its branch, its checks at its own head, the review, whether it was merged as it left it and what followed the merge,
 * from the record a worker kept of this run's work (issue #1308), and the pull request as it is now from the task's work record. A run
 * nobody followed, a record that could not be read and one of a newer release are three different sentences, and no zero.
 */
export function runEndedOutcome(view) {
  if (!runEnded(view)) return askedOutcome(view) ?? html``;
  const r = recordOf(view);
  const took = tookText(r);
  const sub = `${endedWord(r, view)}${took === null ? "" : `: finished in ${took}`}${r.host ? ` on ${r.host}` : ""}${String(r.backend).startsWith("openshell") ? ", in an OpenShell sandbox" : ""}`;
  if (fromNewerRelease(r)) return wfCard({ title: "Outcome", sub, body: html`<p>${NEWER_RECORD_SENTENCE}.</p>` });
  const operator = operatorOf(view);
  const token = recordReason(r);
  const said = token ? explainReason(token, { why: r.why }) : null;
  const lacked = outcomeBanner(r);
  const clean = r.outcome === "completed" && token === null && lacked === null;
  // Of a run that went on as a recovery and is over, the catalog's "Follow the recovery job" is done: the line above leads to it.
  const next = said?.known && token !== "recovery-enqueued" ? html`<p><strong>What to do:</strong> ${ui.withCode(said.next)}</p>${docsHref(said.anchor) ? html`<p>${ui.outLink({ href: docsHref(said.anchor), label: "Read more in the reasons docs" })}</p>` : null}` : null;
  const { pairs, pull, known } = outcomeRows(view, r);
  const own = localShort(r.target) !== null;
  const council = r.purpose === "council";
  const votes = councilHrefOf(r) === null ? null : ui.btn({ href: councilHrefOf(r), label: COUNCIL_VOTES, kind: "primary", icon: "fleet" });
  const target = forgeLinkOf(r, view.env);
  // A GitHub pull request opens apart, on the forge: the console merges nothing itself.
  const forge = votes !== null || council ? votes
    : known && pull.pr.state === "open" && pull.pr.draft !== true && pull.href ? ui.outLink({ href: pull.href, label: `Merge ${pull.label} on ${FORGE_LABELS[pull.kind] ?? "its forge"}`, btn: ["sm", "primary"], icon: "pr" })
    : target ? ui.outLink({ href: target, label: "Open target on the forge", btn: "sm" }) : null;
  const tryIt = !council && !own && r.outcome === "completed" ? ui.btn({ href: "#p-workspace", label: "Try it in its workspace", kind: "sm", icon: "terminal" }) : null;
  const merges = known && pull.pr.state === "open" ? html`<span class="tk__note">${view.data?.mergeGate && !view.data.mergeGate.unread ? "What its automation's merge grant decided is under Merge gate." : "A person merges it, on the forge."}</span>` : null;
  const acts = operator ? html`<div class="tk__acts">${fixActions(r, view, { token, lacked, after: html`${forge}${tryIt}` })}${merges}</div>` : merges;
  // The queue is what would say that this run is at work again: unread, the page says so instead of standing by its last end.
  const queueUnread = view.data?.chat?.unreachable ? html`<p class="warn">The queue could not be read, so whether this run is at work again is not known. The next refresh tries again.</p>` : null;
  return wfCard({ title: "Outcome", sub, body: html`${startedNowHtml(r, view)}${goesOn(r, view) ? html`<p>This run continues as ${continuedAs(view)}.</p>` : null}${queueUnread}${clean ? hungHtml(r) : html`${lacked === null || token ? html`<p>${reasonHtml(view, { token, said, word: outcomeWord(r.outcome, token).word })}</p>` : null}${hungHtml(r)}${lacked === null ? null : lacked.sentences.map((sentence) => html`<p>${sentence}</p>`)}`}${next}${props(pairs)}${queuedChildrenHtml(r, view)}${acts}` });
}

/** The failed tool calls kept with the run, as the fold's list; null for a reader who may not have them or a run with none. */
function failedCallsFold(view) {
  const log = operatorOf(view) ? view.data?.toolLog : null;
  if (log?.unreachable) return foldHtml("Failed tool calls", failedCallsKept(view), { sub: "could not be read" });
  const kept = failedCallsKept(view);
  return kept === null ? null : foldHtml("Failed tool calls", kept, { sub: `the last ${count(log.calls.length)}, kept after the transcript` });
}

/** Go on in your own terminal: the command, or why there is none, as the fold's `{ body, sub }`; null for a reader with no chat. */
export function terminalPart(view) {
  const r = recordOf(view);
  const chat = view.data?.chat ?? null;
  if (!operatorOf(view) || chat === null || typeof chat !== "object") return null;
  if (endedBeforeContainer(r)) return { sub: "not for this run", body: html`<p>It was refused before its container started, so there is no session to go on with.</p>` };
  if (r.purpose === "answer-draft") return { sub: "a draft helper", body: html`<p>This draft helper takes no replies. Review and send the answer from the parked source run ${runLink(r.answerDraft?.sourceRunId)}.</p>` };
  if (chat.unreachable) return { sub: "could not be read", body: html`<p class="warn">The queue could not be read (is Valkey reachable?), so whether this run can chat is unknown. The next refresh tries again.</p>` };
  if (chat.mode === "fork") {
    const { why, body } = r.session === undefined ? { why: "Whether it kept a session is not recorded, so there is none here to fork.", body: null } : terminalChat(view, chat, r, runIdOf(view) ?? r.jobId);
    return why === null ? { sub: "its session was kept", body } : { sub: "not for this run", body: html`<p>${why}</p>` };
  }
  return { sub: "not for this run", body: html`<p>${typeof chat.says === "string" ? chat.says : "This run has no chat."}</p>` };
}

/**
 * What pi did, in full (`p-wr-did`): the steps its skill declares with pi's notes, or the phases pi named, then folded its tool calls
 * and turns and the ones that failed, and why there is no transcript where there is none.
 */
export function runDid(view) {
  if (!runEnded(view) || fromNewerRelease(recordOf(view))) return html``;
  const r = recordOf(view);
  const { body, steps, names, why } = endedProgress(view);
  const p = recordedProgress(r.progress);
  const calls = p === undefined ? null : `${plural(p.steps ?? 0, "call")}${p.failed > 0 ? `, ${count(p.failed)} failed` : ""}`;
  const lead = steps === null && names === null ? html`<p class="wf-sys__l">${r.skillSteps ? "Its skill's steps were not recorded." : "No steps are recorded."}</p>` : null;
  return wfCard({ title: `What ${didBy(r)} did`, sub: tookText(r), body: html`<div class="run-did__b" data-live-fold>${steps}${names}${lead}${possibleCalls(view)}${steps !== null && !operatorOf(view) ? html`<p class="wf-sys__l">pi's own note on each step is for operators.</p>` : null}${foldHtml("Tool calls and turns", body ?? html`<p>This run's record holds no progress (${why}).</p>`, { sub: calls ?? "not recorded" })}${failedCallsFold(view)}</div>${operatorOf(view) && view.data?.transcript?.exists ? null : endedTranscriptLine(view)}` });
}

/** The transcript's line of an ended run: what became of it. `data-tx-none` marks that there is none to open. */
export function endedTranscriptLine(view) {
  const r = recordOf(view);
  const meta = view.data?.transcript;
  if (!operatorOf(view)) return html`<p class="wf-sys__l" data-tx-none>Transcripts are shown to operators only. The run's messages, tool calls and results stay with operators.</p>`;
  if (!meta?.exists) return html`<p class="wf-sys__l" data-tx-none data-transcript-status role="status" aria-live="polite">${meta?.unreachable ? TRANSCRIPT_UNREAD_TEXT : transcriptAbsentText(r)}</p>`;
  const w = outcomeWord(r.outcome, recordReason(r)).word ?? r.outcome ?? "unknown";
  return html`<p class="wf-sys__l" data-transcript-status role="status" aria-live="polite">${meta.ended ? `Its transcript: ended (${w}); kept 24 hours after the end.` : `Its transcript, streamed from ${r.host ?? "the worker"}: it has no end entry.`}</p>`;
}

/**
 * What the agent could read (the card's `p-wr-could`), for an operator: the model key and who holds it on this venue, the variables of its
 * project's secret bundle, each as a value or a placeholder and those the automation's own shadowed, why a bundle was not
 * given, its automation's own secrets, the variables every job of the machine gets, the MCP servers its record holds and which of them it held a
 * token for, its forge token and how it ended, and its sandbox (issue #1311). Names only. An older record says less, and says so.
 */
export function runCould(view) {
  if (!operatorOf(view) || fromNewerRelease(recordOf(view))) return html``;
  const r = recordOf(view);
  const venue = r.backend ?? UNATTRIBUTED_BACKEND;
  const custody = venueCustody(venue);
  const credential = mainCredentialText(r);
  const got = recordBundle(r), b = got?.bundle ?? null;
  const given = (b?.variables ?? []).filter((name) => !b.shadowed.includes(name));
  // A venue whose container holds the credentials passes the value itself; where a layer holds them, the record names those it
  // swapped, and one that only counts them does not tell which is which.
  const named = Array.isArray(b?.placeholderNames), counted = Number.isSafeInteger(b?.placeholders);
  const how = (name) => (named ? (b.placeholderNames.includes(name) ? " a placeholder" : " its value") : custody === "container" && !counted ? " its value" : "");
  const profile = recordSecretsProfile(r);
  const li = (icon, title, text) => html`<li>${ui.icon(icon, { size: "sm" })}<span><b>${title}</b><small>${text}</small></span></li>`;
  const bundleText = b === null ? null : html`${given.length === 0 ? "none was passed" : given.map((name, i) => html`${i === 0 ? "" : ", "}<span class="code">${name}</span>${how(name)}`)}${b.shadowed.length > 0 ? html`. ${b.shadowed.map((name, i) => html`${i === 0 ? "" : ", "}<span class="code">${name}</span>`)}: the automation's own won, the bundle's was not passed` : null}${bundleCountsText(b) ? `. ${bundleCountsText(b)}` : ""}`;
  // A run refused before its container started (the rule "What it loaded" goes by) was handed nothing and left no workspace: what its venue
  // could do for one is not said. One that spent nothing at all keeps the page a live run has (`runEnded`), so this is a refusal
  // that kept its count slot, `over-budget`.
  const refused = endedBeforeContainer(r);
  const facts = (names) => sandboxPairs(r, view).filter(([k]) => names(k));
  const about = refused ? [...facts((k) => k === VENUE_LABEL), ["Workspace", "No workspace was made: it was refused before its container started."]] : facts((k) => k !== "Who holds the credentials" && k !== "Replica");
  const sandbox = html`${r.backend ? null : html`<p>A local run from before venues were recorded.</p>`}${props([...about, ["Steering of this run", steeringText(r, view)], ["Its live transcript", skipRows(r, view).find(([k]) => k === "Live transcript")[1]], ["Egress proxy", egressProxyText(r)]])}`;
  const endpoints = recordPrivateEndpoints(r);
  // A bundle's skip still says why.
  const never = refused ? "Nothing: it was refused before its container started." : null;
  const skipped = got?.bundleSkipped ? li("shield", "Its project's secret bundle was not given", `${got.bundleSkipped}: ${BUNDLE_SKIPPED_TEXT[got.bundleSkipped]}`) : null;
  // The servers its record holds (#1264), and since #1311 which of them the job held an access token for.
  const loaded = loadedOf(r), more = loaded?.cut?.servers ?? 0;
  const servers = (loaded?.mcp ?? []).map((server, i) => html`${i === 0 ? "" : ", "}${server.name === null ? "a server" : html`<span class="code">${server.name}</span>`}`);
  // What the container was handed (#1311), or null in a record of before.
  const held = recordedCredentials(r.credentials), relay = relayOfRecord(r.relay);
  const files = recordedSecretFiles(r.secretFiles) ?? [];
  const keys = held?.model ?? [];
  const from = credential === null ? "" : `From ${credential}. `;
  const venueText = custody ? `Credentials on this venue: ${CUSTODY_TEXT[custody]}` : "Who holds it on this venue is not known";
  const keyText = keys.length === 0 ? `${credential === null ? "where it came from is not recorded" : credential}. ${venueText}` : html`${from}${keys.map((row, i) => `${i === 0 ? "" : ". "}${modelHeldText(row, relay)}`)}`;
  const own = held === null
    ? (profile === null || profile === undefined ? null : html`resolved through the profile <span class="code">${profile}</span>; which variables is ${EARLIER_RECORD}`)
    : (held.secrets?.length ?? 0) + files.length === 0 ? null : html`${variablesHtml(held.secrets ?? [], held.more?.secrets)}${custody === "layer" && held.secrets ? `, ${held.secrets.length === 1 ? "as a placeholder" : "each as a placeholder"}` : null}${files.length === 0 ? null : html`${held.secrets ? "; " : ""}${variablesHtml(files)} as ${files.length === 1 ? "a file" : "files"}`}${profile === null || profile === undefined ? null : html`. Resolved through the profile <span class="code">${profile}</span>`}`;
  const tokens = held?.mcp ?? [];
  const mcpText = html`${servers}${more > 0 ? ` and ${plural(more, "more server")}` : ""}. ${held === null ? `Whether the job held an access token for one is ${EARLIER_RECORD}` : tokens.length === 0 ? "It held an access token for none of them" : html`It held an access token for ${variablesHtml(tokens)}`}`;
  const items = never !== null ? [skipped].filter((item) => item !== null) : [
    li("key", keys.length > 1 ? "Its model keys" : "Its model key", keyText),
    relay === null ? null : li("spend", "What the model relay counted", relayCountedText(relay)),
    b === null ? null : li("shield", `${plural(given.length, "variable")} of the secret bundle ${b.id}`, bundleText),
    skipped,
    own === null ? null : li("shield", "Its automation's secrets", own),
    (held?.forwarded?.length ?? 0) === 0 ? null : li("shield", "What this machine gives every job", html`${variablesHtml(held.forwarded, held.more?.forwarded)}${custody === "layer" ? `, ${held.forwarded.length === 1 ? "as a placeholder" : "each as a placeholder"}` : null}`),
    servers.length === 0 && tokens.length === 0 ? null : li("plug", "Its MCP servers", servers.length === 0 ? html`It held an access token for ${variablesHtml(tokens)}` : mcpText),
    li(FORGE_ICON, "Its forge token", forgeTokenText(held, r, custody === "layer")),
  ];
  return wfCard({ title: "What the agent could read", body: html`${never === null ? null : html`<p>${never}</p>`}${items.length === 0 ? null : html`<ul class="wf-next">${items}</ul>`}<div data-live-fold>${foldHtml("Its sandbox", sandbox, { sub: refused ? `${venue}, not started` : `${venue}${endpoints ? ", private endpoints" : ""}` })}</div><p class="wf-sys__l">Names only: no secret value reaches a log, a record or this page. Operators only.</p>` });
}

/** Kept files (the card's `p-artifacts`) of a run that ended or stopped to ask: `runArtifacts`' body in the card's own frame. */
export function runKeptFiles(view) {
  const r = recordOf(view);
  const a = view.data?.artifacts;
  if (!a || !ARTIFACT_STATES.includes(a.state)) return html``;
  const kept = a.counts?.kept;
  return wfCard({ title: "Kept files", sub: Number.isSafeInteger(kept) ? count(kept) : null, body: artifactsBody(r, a, view, { list: true }) });
}

/** What each model of a run used, as the side's fold says it: a row a model, then the cache and what priced it; null for a run whose record holds no usage. */
function modelLines(r) {
  if (!r.usage) return null;
  const models = Array.isArray(r.usage.models) ? r.usage.models.filter((m) => m !== null && typeof m === "object" && !Array.isArray(m)) : [];
  const notional = recordNotionalProviders(r);
  const row = (m) => html`<li><span class="code">${[m.provider, m.model].filter(Boolean).join("/")}</span><span class="muted">${count(m.calls)} calls · ${count(m.input)} in, ${count(m.output)} out · ${usdText(Number.isFinite(m.cost) ? Math.round(m.cost * 1e6) : null)}${notional?.has(m.provider) ? " notional" : ""}</span></li>`;
  return {
    list: models.length === 0 ? html`<p>No per-model usage was recorded.</p>` : html`<ul class="wf-att">${models.map(row)}</ul>`,
    pairs: usagePairs(r, models).map(([k, v]) => [k, typeof v === "number" ? count(v) : v]),
    priced: html`<p>${pricedByText(r.usage)}</p>`,
  };
}

/** The helpers it went without (issue #1847), each with why, or null. */
export function missingHelpersHtml(r, view) {
  const gone = missingHelpersOf(r);
  return gone.length === 0 ? null : gone.map(({ model, why, at }, i) => html`${i > 0 ? "; " : null}<span class="code">${model}</span>: ${why}${at === null ? null : html`, at ${clockHtml(at, view.now)}`}`);
}

/** Related runs' pairs: for a reader who is no operator only what the run's own record says of its replicas, recoveries and fork. */
function lineagePairs(r, view) {
  const kids = Array.isArray(view.data?.children) ? view.data.children : [];
  const siblings = Array.isArray(view.data?.siblings) ? view.data.siblings : [];
  const own = [
    ["Replica", Number.isInteger(r.replica) ? `${r.replica} of ${cell(r.replicas)}: each is its own sandbox, racing the others on the same event` : orNotRecorded(r.replica, "none")],
    ["Continues as", goesOn(r, view) ? continuedAs(view) : null],
    ["Siblings", siblings.length > 0 ? siblings.map((s) => html`${runLink(s.jobId)} ${ui.outcomeBadge(s.outcome, recordReason(s))} `) : null],
    ...recoveryRows(r),
    ...forkRows(r),
  ];
  if (!operatorOf(view)) return own;
  return [
    ["Parent", r.parentJobId ? runLink(r.parentJobId) : orNotRecorded(r.parentJobId, "none")],
    ["Children", kids.length > 0 ? kids.map((k) => html`${runLink(k.jobId)} ${outcomeText(k)} `) : null],
    ["The search for them", childSearchText(view.data, { found: kids.length })],
    ["Depth", cell(r.chainDepth)],
    ["Refused children", `${cell(r.chainRefused)}; a job may queue at most ${view.data?.chainMaxPerJob ?? CHAIN_MAX_PER_JOB_DEFAULT} (PI_CHAIN_MAX_PER_JOB)`],
    ...own,
  ];
}

/** The raw log's part under Under the hood, an operator's: what this machine holds of it, and its button (`script.mjs` asks and writes). */
function rawLogPart(view) {
  const log = view.data?.rawLog;
  const id = runIdOf(view);
  if (!operatorOf(view) || log === null || log === undefined || id === null) return null;
  const said = log.state === "elsewhere" ? html`<p>It ran on ${log.host}, and a raw log stays on the machine that wrote it. If ${log.host} captured one, read it there, with <span class="code">/dispatch logs ${id}</span> in pi.</p>`
    : log.state === "none" ? html`<p>${RUN_LOG_WORDS.none}</p>`
    : log.state === "unread" ? html`<p>${RUN_LOG_WORDS.unread}</p>` : null;
  if (said !== null) return html`<h3 class="wf-h3">${RUN_LOG_WORDS.title}</h3>${said}`;
  const whose = log.elsewhere ? html`What this machine captured of an earlier attempt: its last ran on ${log.elsewhere}, which keeps that one's.` : "What its container printed, every attempt this machine ran, as captured here.";
  return html`<h3 class="wf-h3">${RUN_LOG_WORDS.title}</h3><p>${whose} ${RUN_LOG_WORDS.holds}</p><div class="tk__acts"><a class="btn btn--sm" href="${runLogHref(id)}" target="_blank" rel="noopener noreferrer" data-run-log>${ui.icon("eye", { size: "sm" })}${RUN_LOG_WORDS.button}</a></div><p class="wf-sys__l" role="status" data-run-log-said></p><pre class="rs-log" role="region" aria-label="${RUN_LOG_WORDS.title}" tabindex="0" data-run-log-out hidden></pre>`;
}

/** `23 of 60`, or its turns with no limit on them. */
export const turnsText = (r) => `${cell(r.turns)}${Number.isSafeInteger(r.maxTurns) ? ` of ${r.maxTurns}` : isNoLimit(r.maxTurns) ? ", No limit" : ""}`;

/**
 * About this attempt (`p-wr-props`): its task, who started it, how long, how many turns, on which model and what that
 * used, then folded its memory and what is under the hood with the raw log. Its money, its limits, its related runs and what it loaded
 * are parts of their own (issue #1713). A reader who is no operator gets no money, no memory and no log.
 */
export function runEndedProps(view) {
  const r = recordOf(view);
  const operator = operatorOf(view);
  const source = view.data?.run?.source;
  const from = source === "host" ? "the worker holding this run" : source === "mirror" ? "the fleet's run mirror" : "this host's run history";
  const started = msOf(r.startedAt), ended = msOf(r.endedAt), queued = msOf(r.queuedAt);
  const card = (body) => html`<aside class="wf-card wf-side2" aria-label="About this attempt" data-live-fold>${body}</aside>`;
  if (fromNewerRelease(r)) return card(props([["Job", html`<span class="code">${cell(r.jobId)}</span>`], ["Attempt", cell(r.attempt)], ["Outcome", outcomeText(r)], [kindLabel(r.kind), cell(r.kind)], ["Project", cell(r.project)], ["Host", cell(r.host)], ["Started", clockHtml(started, view.now)], ["Ended", clockHtml(ended, view.now)], ["Took", tookText(r) ?? "-"], ["Read from", from]]));
  const item = workItemOfRun(r);
  const task = item === null ? null : hrefTo(view, "task", { item });
  const work = workOf(view);
  const back = work.state === "read" ? followUpFactText(work.record.followUps ?? null) : null;
  const turns = turnsText(r);
  const role = typeof r.modelRole === "string" && /^[a-z][a-z0-9_-]{0,31}$/.test(r.modelRole) ? r.modelRole : null;
  const cost = operator ? costParts(r, view) : null;
  const top = props([
    ["Task", html`${r.project ? html`${ui.ptag(r.project)} ` : null}${task === null ? null : html`<a class="link" href="${task}">${shortRef(item)}</a> `}${targetLink(r, view.env)}`],
    ["Attempt", html`${cell(r.attempt)} · <span class="code">${cell(r.jobId)}</span>${runPathLink(r) === null ? null : html` ${runPathLink(r)}`}`],
    ["Started by", starterText(r, view)],
    ["Let go on by", letGoOnBy(view)],
    ["Took", html`${tookText(r) ?? "-"}${Number.isFinite(ended) ? html` · ${timeHtml(ended, view.now)}` : null}`],
    ["Turns", turns],
    ["Model", html`${[r.provider, r.model].filter(Boolean).join(" / ") || "-"}${onLogin(r, view)}${role === null ? "" : `, for the role ${role}`}`],
    ["Went without", missingHelpersHtml(r, view)],
    ["Agent", otherAgentOf(r)],
    ["Took of its plan", otherAgentOf(r) === null ? null : planUsedText(r.planUsed) ?? "not known"],
    // An earlier try of this job ran with another agent.
    ...(otherAgentOf(r) !== null || planUsedAgent(r) === null ? [] : [[`Took of the plan of ${agentLabel(planUsedAgent(r))}`, `${planUsedText(r.planUsed)}, in an earlier try`]]),
    ["Tools it was refused", refusedToolsText(r)],
    ["Drew from", poolDrawnHtml(view, r)],
    ["Used", operator ? usedText(cost.cost) : null],
    ["Follow-ups", back],
  ]);
  const memory = operator ? (() => { const { meter, pairs } = resourceParts(r); return foldHtml("Memory and size", html`${meter}${props(pairs)}`, { sub: r.resources ? `${mib(r.resources.memPeak)} at its peak` : "not reported" }); })() : null;
  const hood = foldHtml("Under the hood", html`${props([
    ["Machine", cell(r.host)], ["Its host needs", neededText(r)], [VENUE_LABEL, cell(r.backend)], [kindLabel(r.kind), cell(r.kind)], ["Flow", cell(r.flow)], ["Outcome", outcomeText(r)], ["Reason", recordReason(r)], ["Exit code", cell(r.exitCode)],
    ["Its login", runLoginsHtml(r, view)], ["Model roles", roleChoiceText(r)], ["Agent refusals", modelRolesTelemetryOf(r.modelRoles)?.refusals.length || null], ["Model choice", modelChoiceSentence(r)],
    ["Provider failure", providerFailureSentence(r.providerFailure)], ["Provider reset", providerFailureOf(r.providerFailure)?.resetAt !== undefined ? exactTimeHtml(r.providerFailure.resetAt) : null],
    ...(operator ? saidAs(sessionPairs(r), { ...(r.session ? {} : { Session: orNotRecorded(r.session, "it had none") }), ...(r.plan ? {} : { Plan: orNotRecorded(r.plan, "none") }) }) : []), ["Council", councilLink(r)], ["MCP", triggerServersRow(view, r)],
    ...(operator ? [] : [...saidAs(skipRows(r, view), { Steering: steeringText(r, view) }), ["Egress proxy", egressProxyText(r)], ["Turn warning", isNoLimit(r.maxTurns) ? null : limitWarningText(r.tokens?.turnsWarned, "turn limit")]]),
    ["Queued", Number.isFinite(queued) ? clockHtml(queued, view.now) : null], ["Wait for a slot", Number.isFinite(queued) && Number.isFinite(started) ? ageText(started - queued) : null],
    ["Stalled re-pick", r.stalledRepick ? "This job was re-picked after its worker stopped reporting." : null],
    ["Started", clockHtml(started, view.now)], ["Ended", clockHtml(ended, view.now)], ["Read from", from],
  ])}${rawLogPart(view)}`, { sub: view.data?.rawLog && operator ? "machine, session, raw log" : "machine, times, record" });
  return card(html`${top}${memory}${hood}`);
}

/** The record of a run a part of its page tells more of: one that ended, or that asks, was answered or goes on as another; null for none, for one refused before it started and for a newer release's. */
const partOf = (view) => { const r = recordOf(view); return r === null || typeof r !== "object" || refusedBeforeStart(r) || fromNewerRelease(r) ? null : r; };

/** Tokens and dollars (`p-wrnc-money`), an operator's: each model, each attempt, what was billed and what a plan held, and what priced it. */
export function runMoney(view) {
  const r = partOf(view);
  if (r === null || !operatorOf(view)) return html``;
  const cost = costParts(r, view), lines = modelLines(r);
  return wfCard({ title: "Tokens and dollars", sub: r.tokens ? `${count(r.tokens.total)} tokens, ${costText(cost.cost)}` : "not metered", body: html`${lines?.list}${cost.attempts}${cost.meter}${props([["Credential", mainCredentialText(r)], ...(lines?.pairs ?? []), ...saidAs(cost.pairs, r.dollars === undefined ? { Reserved: NOT_RECORDED } : {})])}${lines?.priced}` });
}

/** Limits it ran under (`p-wrnc-limits`), an operator's: its turns, its dollars and its times. */
export function runLimits(view) {
  const r = partOf(view);
  if (r === null || !operatorOf(view)) return html``;
  return wfCard({ title: "Limits it ran under", body: props([["Turns", turnsText(r)], ["Turn warning", isNoLimit(r.maxTurns) ? null : limitWarningText(r.tokens?.turnsWarned, "turn limit")], ["Dollars", usdText(capMicrosOf(r))], ["Dollar warning", capMicrosOf(r) > 0 ? limitWarningText(r.tokens?.costWarned, "cost cap") : null], ...timePairs(r)]) });
}

/** How many runs it is related to, in the words of its line; null where a reader who is no operator has none to read. */
export function relatedText(view) {
  const r = partOf(view);
  if (r === null) return null;
  const kids = Array.isArray(view.data?.children) ? view.data.children.length : 0;
  return goesOn(r, view) ? "it goes on as another run" : !operatorOf(view) ? null : kids > 0 ? plural(kids, "child run") : view.data?.childrenIncomplete ? "child runs not known" : r.parentJobId ? "it has a parent" : r.parentJobId === undefined ? "its parent is not recorded" : "no parent, no child found";
}

/** Related runs (`p-wrnc-related`): its parent and children, replicas, recoveries and fork. */
export function runRelated(view) {
  const r = partOf(view);
  return r === null ? html`` : wfCard({ title: "Related runs", sub: relatedText(view), body: props(lineagePairs(r, view)) });
}

/** What it loaded, `{ text, look }`: its line's words, and whether something of it needs a look; null for none to say. */
export function loadedText(view) {
  const loaded = partOf(view) === null ? null : loadedParts(view, { narrow: true });
  if (loaded === null) return null;
  const { tone, state } = loaded.verdict, look = tone === "attention" || tone === "failed";
  return { look, text: look ? "something needs a look" : state === "everything" ? "everything it asks for" : state === "left-out" ? "some left out on purpose" : ["not-recorded", "absent", "cut", "invalid"].includes(state) ? "not recorded" : null };
}

/** What it loaded (`p-wrnc-loaded`, issue #800): each kind it had when it started, and what it was told of its project. */
export function runLoadedPart(view) {
  const loaded = partOf(view) === null ? null : loadedParts(view, { narrow: true });
  return loaded === null ? html`` : wfCard({ title: "What it loaded", sub: LOADED_WORDS.sub, body: html`<div class="wf-stack" data-live-fold>${loaded.body}</div>` });
}

/** Go on in your own terminal (`p-wrnc-term`): the command for an ended run's session, or why there is none. */
export function runTerminal(view) {
  if (!runEnded(view) || fromNewerRelease(recordOf(view))) return html``;
  const terminal = terminalPart(view);
  return terminal === null ? html`` : wfCard({ title: "Go on in your own terminal", sub: terminal.sub, body: terminal.body });
}
