/**
 * Spend, Models (issues #1361 and #1313, the WorkModels card): the pools, what each model delivered on the same work and what pi advises
 * from it, what cools down and waits, who does what, and every model in use. Everything that changes something opens Models > Change
 * (`models-edit.mjs`), but for Clear cooldown.
 *
 * Every class is bundle.css's own. A number nobody could read is "not known", a count over a part of the runs is `≥`, and a share
 * stands with the count behind it.
 */
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { modelSelectionShares, modelShareText } from "@edgehero/pi-dispatch/model-ref";
import { scaledSplit } from "../../model-agent-reach.mjs";
import { ADVICE_BAR, COMPARE_AT_LEAST, COMPARISON_DAYS } from "../../model-comparison.mjs";
import { modelChoiceSentence, providerFailureWords, subscriptionResetSentence } from "../../model-words.mjs";
import { unsaidWords } from "../../login-reach.mjs";
import { NO_PLAN_REPORTED, PLAN_MAY_BE_MISSING, isPlanName, joinNames, providerPlanOrKey } from "../../pool-cost-words.mjs";
import { poolTitleOf, poolTotals } from "../../pool-names.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import { midSentence } from "../pool-mix.mjs";
import { loginsDrawn, loginsOf, planOf } from "./logins.mjs";
import { signInStands } from "../../sign-in-view.mjs";
import { signInButton, signInMark, signInWords } from "./sign-in-lines.mjs";
import { creditLine, creditWhyHtml } from "./plan-credit-parts.mjs";
import { fullestText, planCompany, planUseOf } from "./plan-use.mjs";
import { agentsOffNote, plansPart } from "./plans-part.mjs";
import * as ui from "../kit.mjs";
import { explainWait } from "../wait-words.mjs";
import { canAct, changesOffered, durText, exactTimeHtml, hostSettingForm, noChangeText, plural, runLink, timeHtml, triggerNameAt, waitingFloor } from "./common.mjs";
import { said, tableOf, waitHtml, waitIcon } from "./fleet-parts.mjs";
import { NOT_KNOWN, acts, card, creditOf, facts, fold, note, say, stateTiles, usd, when, wholeTime } from "./spend-parts.mjs";

export const MODELS_WORDS = Object.freeze({
  unreadable: "The models are not known. Run pi-dispatch doctor for the reason; what is missing here is not none.",
  // One word per case (issue #988): which file stopped the page, and whether it "could not be read" or "does not load".
  fileProblem: ({ file, word }) => `The ${file} ${word}, so the models are not known. Run pi-dispatch doctor for the reason; what is missing here is not none.`,
  draws: "A run draws its model once, when it starts, by these shares among the models that can run then. One that drew a model that then reached its limit before it started draws again among those paid the same way, never from a plan onto a key, or back. A run that started keeps its model.",
  look: "This is what the page can see. Sign-ins, what jobs may reach, money windows and room are checked when a run starts.",
  counts: "A pull request counts for the model that opened it, with every run on it, in the cost too. Merged is of those merged or closed; stood is of those merged long enough to tell. Paid is what was billed, nothing on a plan; list price is what every model has.",
  creditCounts: "At list price holds all three: what was billed, what a plan covered and what a plan's included credit paid.",
  // Issue #1605: whose login a model of a pool runs on, and what a full one does to the draw.
  pool: "The pool draws a model first. Then the run takes its automation's own login of that provider.",
  poolFull: "A login that is full leaves the draw for the automations on it alone, unless they may use the credit its plan includes.",
  advice: "Advice only: nothing changes unless you make the change yourself.",
  possibleProject: "which project this folder is in is not known here; its machine finds out when a run starts",
  waitingUnread: "The waiting jobs could not be read, so which of them wait on a model is not known.",
  // Issue #1037: over a waiting read that is a floor, none found is not none waiting.
  waitingFloor: "No job was found that waits on a model, and one may be missing.",
  cooldownsUnread: "The cooldowns could not be read, so which models cool down is not known.",
});
const WAIT_REASONS = Object.freeze(["model-cooldown", "model-window", "subscription-quota", "subscription-reserve"]);
const LISTED = 8;

export const list = (v) => (Array.isArray(v) ? v : []);
export const modelsOf = (view) => view?.data?.models ?? { state: "unreadable" };
const readyOf = (view) => modelsOf(view).state !== "unreadable";
export const code = (text) => html`<span class="code">${text}</span>`;
const small = (value, under) => html`${value}<small class="wt-n">${under}</small>`;
export const editHref = (query = null) => hrefOf("models-edit", query);
export const editOffered = (view) => changesOffered(view) && readyOf(view);
/** A model by its short name, and by its whole one where two of the names beside it end the same. */
export function shortNames(refs) {
  const short = (ref) => String(ref).slice(String(ref).indexOf("/") + 1);
  const all = [...new Set(refs)];
  return (ref) => (all.filter((other) => short(other) === short(ref)).length > 1 ? ref : short(ref));
}
export const poolName = (view, index) => triggerNameAt(view, index, `Row ${index + 1}`);
export const triggerLink = (view, t) => html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${poolName(view, t.index)}</a>`;
const commas = (items) => html`${items.map((item, i) => html`${i > 0 ? ", " : null}${item}`)}`;
const unread = (view) => card("Not read", say(modelsOf(view).configProblem ? MODELS_WORDS.fileProblem(modelsOf(view).configProblem) : MODELS_WORDS.unreadable));

// ---- the pools -----------------------------------------------------------------------------------------------------------------

/** Each candidate's share of the whole pool in words, the file's weights or equal ones. */
export function sharesOf(candidates, weights = null) {
  const selection = { strategy: "random", candidates, ...(weights === null ? {} : { weights }) };
  return new Map(modelSelectionShares(selection).map((row) => [row.ref, modelShareText(row.share)]));
}
/** Whether a pool draws by weights the page was not given: an agent's copy, which holds each share and no weight. */
export const weightsUnread = (pool) => pool?.weights === undefined && pool?.weighted === true;
export const poolShares = (pool) => (weightsUnread(pool)
  ? new Map(list(pool.candidates).filter((c) => Number.isSafeInteger(c.share)).map((c) => [c.ref, modelShareText(c.share)]))
  : sharesOf(list(pool?.candidates).map((c) => c.ref), poolTotals(pool)));
const STATE_STOPS = Object.freeze({ "cooling-down": "Cooling down", "window-full": "Dollar window full", "policy-refused": "Trigger policy refused", "unknown-model": "Unknown model" });
/** A check's state in short, for a copy that holds no line of it (an agent's). */
const CHECK_SAYS = Object.freeze({ "can-run": "Can run, by its key's budget", "little-room": "Its key's budget has little room left", answered: "Answered one call", "run-secrets": "Not checked: its key comes from run.secrets", "old-result": "Its last check is old", worked: "Its last run worked", "run-failed": "Its provider failed its last run" });
const CHECK_STOPS = Object.freeze({ "budget-spent": "Its key's budget is spent", "key-refused": "Its key is refused by its provider", "call-failed": "Its last check's call failed" });
/** What stops a candidate now, or null: the read's own words, and for an agent's copy, which holds none, what its state and its share say. */
export const stopOf = (c) => c.stoppedBy ?? STATE_STOPS[c.state] ?? CHECK_STOPS[c.check?.text ? null : c.check?.state] ?? (c.stoppedBy === undefined && c.shareNow === 0 && (c.leftOut ?? c.share !== 0) ? "It cannot run now; an operator reads why" : null);
/** What has to be put right before anybody knows who pays for a candidate, or on which login it runs (issue #1868), or null. It may still be drawn, so it is no stop of it. */
export const payerStop = (c) => (c.payerUnread === true || c.loginUnread === true ? "The groups of logins could not be read" : null);
/** What becomes of a run whose pool can run none of its models: refused where all of them are an agent's that takes no jobs (issue #1778), and waiting for the rest. */
export const noneRuns = (candidates, differs = null) => (list(candidates).length > 0 && list(candidates).every((c) => c.agentShut === true) ? `so its runs are refused${differs === "agents" ? ", but not those of an automation that stays with pi" : ""}` : runsRefused(candidates) ? "so its runs are refused" : "so its runs wait");
/** Whether every job of it is refused for its logins (issue #1844): a login that is left out for one provider stops them all, beside a model whose agent takes no jobs. */
export const runsRefused = (candidates) => list(candidates).some((c) => c.refused === true) && list(candidates).every((c) => c.refused === true || c.agentShut === true);
/** Why who draws from a shared pool now is not the same for each of its automations. */
export const differsWhy = (pool) => (pool.differs === "agents" ? "since some stay with pi" : "since their logins do");
/**
 * What a candidate runs on: its key's or its plan's name, and where its provider has more than one login the ones this automation's jobs
 * start on, then those a list goes on with. `all` is `loginsOf`'s.
 */
export function onOf(all, c) {
  const provider = String(c.ref).split("/")[0], logins = list(c.logins);
  // Issue #1868: no plan and no key is named where nobody knows which of them pays.
  if (c.payerUnread === true) return "who pays is not known";
  if (logins.length === 0 || list(all.providers.find((p) => p.provider === provider)?.logins).length < 2) return c.planOrKey ?? NOT_KNOWN;
  const name = (at) => { const login = all.logins.find((l) => l.provider === provider && l.id === at.id && l.host === at.host); return login === undefined ? at.id : planOf(all, login); };
  const [first, next] = [logins.filter((at) => at.next !== true), logins.filter((at) => at.next === true)].map((rows) => rows.map(name).join(" or "));
  return next === "" ? first : small(first, `then ${next}`);
}
/** Why a full plan's credit does not keep its model in the draw, in the sentence every page has for it, or null where nothing is to be said. */
const creditWhy = (c, now) => (c.creditUnsaid ? `Whether its plan's included credit could pay is not known: ${unsaidWords({ host: c.stoppedOn?.host ?? "its machine", unsaid: c.creditUnsaid })}.` : creditWhyHtml(c.creditWhy, { until: c.creditUntil, now }));
/** What is known of what a model runs on, small under whether it can run (issue #1746): how full its plan is, or what its key has left. Null where nothing is. */
function paidFrom(all, c, m) {
  const provider = String(c.ref).split("/")[0], logins = list(c.logins).map((at) => all.logins.find((l) => l.provider === provider && l.id === at.id && l.host === at.host)).filter(Boolean);
  if (logins.length === 0) {
    const key = list(m.keyReads).find((k) => k.provider === provider && Number.isSafeInteger(k.remainingMicros) && Number.isSafeInteger(k.limitMicros) && k.stale !== true);
    return key === undefined ? null : `${usd(key.remainingMicros)} of ${usd(key.limitMicros)} left`;
  }
  const use = planUseOf(logins[0], all.now);
  if (use.signedOut) return `${planOf(all, logins[0])} is signed out`;
  return use.gives === false ? `${planCompany(provider)} gives no number` : fullestText(logins[0], all.now);
}
/** What stops a candidate now, with when it frees, or what its last run or its last check said. */
export function canRun(c, m = {}, all = null) {
  const stop = stopOf(c);
  const until = c.stoppedUntil ?? (c.state === "cooling-down" ? list(m.cooldowns).find((row) => row.ref === c.ref)?.until : null);
  if (c.onExtraUsage) return said(html`On paid extra usage${Number.isSafeInteger(c.upToMicros) ? html`, up to ${usd(c.upToMicros)} a job` : null}<small class="wt-n">The plan is full${Number.isSafeInteger(c.planUntil) ? html` until ${wholeTime(c.planUntil)}` : null}. Nothing else can carry a job here, so what goes past the plan is on your bill.</small>`);
  if (c.onCredit) return said(html`On its plan's included credit<small class="wt-n">The plan is full${Number.isSafeInteger(c.planUntil) ? html` until ${wholeTime(c.planUntil)}` : null}, and the model stays in the draw.</small>`);
  const credit = creditWhy(c, m.now);
  if (stop !== null) return said(html`${ui.mark("fix")} ${stop}${Number.isSafeInteger(until) ? html` until ${wholeTime(until)}` : null}${credit === null ? null : html`<small class="wt-n">${credit}</small>`}${c.check?.how && stop === c.check.text ? html`<small class="wt-n">${c.check.how}</small>` : null}`);
  if (payerStop(c) !== null) return said(small(html`${ui.mark("fix")} ${payerStop(c)}`, "They say which logins may pay for it. Put them right in the triggers file."));
  const from = all === null ? null : paidFrom(all, c, m);
  if (c.check?.state === "worked" && Number.isSafeInteger(c.check.at)) return said(from === null ? html`Worked ${timeHtml(c.check.at, m.now)}` : small(html`Worked ${timeHtml(c.check.at, m.now)}`, from));
  if (c.check?.state === "run-failed" && Number.isSafeInteger(c.check.at)) return said(small(html`${ui.mark("fix")} Its provider failed its last run, ${timeHtml(c.check.at, m.now)}`, c.check.how));
  // No free read and no run of it: only where every run was read, since one that was not may be of this model.
  if (["not-checked", "run-secrets"].includes(c.check?.state) && m.comparison && m.comparison.unreadRuns !== true && m.comparison.historyShort !== true)
    return said(small("Not tried yet", `No run of it in 30 days${c.check.state === "run-secrets" ? ", and its key comes from run.secrets, which doctor can't read" : ""}. A paid check makes one call.`));
  const text = c.check?.text ?? CHECK_SAYS[c.check?.state] ?? "Not checked";
  // What the check's line already says is not said again under it.
  const how = (c.check?.how ?? "").split(". ").filter((s) => !text.includes(s.replace(/\.$/, ""))).join(". ");
  return said(how === "" ? text : small(text, how));
}
function poolLine(m, pool) {
  const refs = list(pool.candidates);
  const out = refs.filter((c) => stopOf(c) !== null).length;
  const onPlan = (c) => c.payerUnread !== true && isPlanName(String(c.ref).split("/")[0], c.planOrKey);
  const keys = joinNames(refs.filter((c) => !onPlan(c) && c.payerUnread !== true).map((c) => c.planOrKey));
  const now = m.cooldownsUnread === true ? "Which are left out now is not known, since the cooldowns could not be read."
    : out === 0 ? "No model is left out now." : out === refs.length ? (runsRefused(refs) ? "Every model is left out now, so its runs are refused." : "Every model is left out now, so a new run waits for the first that frees.") : `${out} of ${refs.length} ${out === 1 ? "is" : "are"} left out now; the others keep their shares.`;
  const money = [
    keys === "" ? null : pool.capMicros === undefined ? null : pool.capMicros === null ? `${keys} with no dollar cap a run` : `${keys} up to ${usd(pool.capMicros)} a run`,
    refs.some(onPlan) ? (pool.planCapUsd ? `plans up to $${pool.planCapUsd} at list price` : pool.planCapUsd === null ? "plans up to their own limits" : null) : null,
  ].filter(Boolean).join(", ");
  return `${now}${money === "" ? "" : ` ${money.charAt(0).toUpperCase()}${money.slice(1)}.`}`;
}
export function modelsPools(view) {
  const m = modelsOf(view);
  if (!readyOf(view)) return unread(view);
  const pools = list(m.randomPools);
  if (pools.length === 0) return card("Pools", html`${say("No automation draws its model from a pool.")}${note("A pool is made on an automation's Edit tab: Model, Drawn from a pool.")}`);
  const drawn = (pool, ref) => {
    const c = m.comparison;
    const n = c && c.unreadRuns !== true ? c.groups?.find((g) => g.kind === "pool" && g.index === pool.index && (pool.shared ? g.part === pool.part && g.shared?.name === pool.shared.name && g.shared.scope === pool.shared.scope : !g.shared))?.draws7?.[ref] : undefined;
    return Number.isSafeInteger(n) ? `${n}${c.historyShort ? " or more" : ""}` : NOT_KNOWN;
  };
  const logins = loginsOf(view);
  const blocks = pools.map((pool) => {
    const refs = list(pool.candidates);
    const name = shortNames(refs.map((c) => c.ref));
    const shares = poolShares(pool);
    const rows = refs.map((c) => [
      small(code(name(c.ref)), onOf(logins, c)),
      small(html`<b>${stopOf(c) !== null ? "left out" : m.cooldownsUnread === true || !Number.isSafeInteger(c.shareNow) ? NOT_KNOWN : modelShareText(c.shareNow)}</b>`, `you gave it ${shares.get(c.ref) ?? "a share that is not known"}`),
      canRun(c, m, logins), Number.isSafeInteger(c.drawsToday) ? small(drawn(pool, c.ref), `${c.drawsToday} today`) : drawn(pool, c.ref),
    ]);
    const title = html`<div class="wmd-g"><h3 class="wf-h4">${triggerLink(view, pool)}${pool.shared ? html`${pool.part === "review" ? ", its review" : null} draws from <a class="link" href="${hrefOf("model-pool", { name: pool.shared.name, scope: pool.shared.scope })}">${poolTitleOf(pool.shared.name)}${pool.shared.scope === "default" ? null : ` of ${pool.shared.scope}`}</a>` : null}</h3><p class="wf-sys__l">${poolLine(m, pool)}</p>${editOffered(view) && !pool.shared ? ui.btn({ label: "Change its weights", href: `${editHref({ pool: String(pool.index) })}#p-wmec-weights`, kind: "sm", icon: "edit" }) : null}</div>`;
    return html`${title}${tableOf(`The pool of ${poolName(view, pool.index)}`, ["Model", "Draws now", "Can it run?", "Runs in 7 days"], rows, { cls: "wt--refs" })}`;
  });
  const last = list(m.recentRandom);
  return card("Pools", html`${blocks}${m.comparison?.historyShort ? note(html`<b>or more</b> stands where a machine has not sent all of its runs yet.`) : null}${note(MODELS_WORDS.draws)}${note(MODELS_WORDS.look)}${last.length === 0 ? null : fold("The last draws", html`<ul class="wf-next">${last.map((r) => html`<li>${ui.icon("runs", { size: "sm" })}<span><b>${runLink(r.jobId, { pulse: true })}</b><small>${modelChoiceSentence(r)}</small></span></li>`)}</ul>`, { sub: `${last.length} of 30 days` })}`);
}

const COLUMNS = 4;
/**
 * `p-wlg-pool` (issue #1605): the automations that draw from the same pool on logins of their own, beside each other. Drawn only where that
 * makes a difference: a pool of one automation, and one whose automations run on the same logins, is all said above.
 */
export function modelsPoolLogins(view) {
  const m = modelsOf(view);
  if (!readyOf(view)) return html``;
  const all = loginsOf(view), groups = new Map();
  for (const pool of list(m.randomPools)) {
    const at = JSON.stringify([list(pool.candidates).map((c) => c.ref), pool.weights ?? null, ...(pool.agents === undefined ? [] : [pool.agents])]);
    groups.set(at, [...(groups.get(at) ?? []), pool]);
  }
  const own = (pool) => JSON.stringify(list(pool.candidates).map((c) => list(c.logins).map((l) => [l.host, l.id])));
  const apart = [...groups.values()].filter((pools) => new Set(pools.map(own)).size > 1);
  if (apart.length === 0) return html``;
  const state = (c) => {
    const until = (at) => (Number.isSafeInteger(at) ? html` until ${wholeTime(at)}` : null);
    if (c.onExtraUsage) return html`full${until(c.planUntil)}, on paid extra usage${Number.isSafeInteger(c.upToMicros) ? html` up to ${usd(c.upToMicros)} a job` : null}`;
    if (c.onCredit) return html`full${until(c.planUntil)}, on its included credit`;
    const stop = stopOf(c);
    if (stop !== null) return html`${c.stoppedCode === "plan-window-full" ? "full" : midSentence(stop)}${until(c.stoppedUntil)}, left out`;
    return m.cooldownsUnread === true || payerStop(c) !== null ? "whether it can run is not known" : isPlanName(String(c.ref).split("/")[0], c.planOrKey) ? "can run" : "paid, as in any pool";
  };
  const tables = apart.map((pools) => {
    const shown = pools.slice(0, COLUMNS), refs = shown[0].candidates.map((c) => c.ref), name = shortNames(refs), shares = poolShares(shown[0]);
    const rows = refs.map((ref, i) => [small(code(name(ref)), `${shares.get(ref) ?? NOT_KNOWN} of the draws`), ...shown.map((pool) => { const c = pool.candidates[i]; return html`<b>${onOf(all, c)}</b><small class="wt-n">${state(c)}</small>`; })]);
    return html`${tableOf(`One pool of ${plural(pools.length, "automation")}`, ["The pool", ...shown.map((pool) => ({ words: triggerLink(view, pool) }))], rows, { cls: "wt--refs" })}${pools.length > COLUMNS ? note(`${pools.length - COLUMNS} more draw from it, above.`) : null}`;
  });
  return card("One pool, each automation with its own login", html`${tables}${note(MODELS_WORDS.pool)}${note(MODELS_WORDS.poolFull)}`);
}

// ---- compared ------------------------------------------------------------------------------------------------------------------

export const COMPARE_STATES = Object.freeze({
  unavailable: ["fix", "What runs delivered could not be read", "Runs, turns and time stand. No share is drawn, and pi advises nothing."],
  off: [null, "What runs deliver is not followed here", "Each machine's own setting turns it off. Runs, turns and time stand, and pi advises nothing."],
  "not-started": [null, "What runs deliver is not followed yet", "A worker of this release starts that by itself. Runs, turns and time stand until then."],
});
const pct = (n, of) => `${Math.round((100 * n) / of)}%`;
const ofShare = (n, of, none = NOT_KNOWN) => (of > 0 ? small(pct(n, of), `${n} of ${of}`) : none);
/** A pull request's mean, with how many of the merged ones it stands on where that is not all of them, and "in part" where a run nobody followed may be missing from it. */
const each = (micros, p, credit = 0) => {
  if (p.merged === 0 || micros === null) return p.merged === 0 ? "" : NOT_KNOWN;
  const beside = [credit > 0 ? `and ${creditOf(credit)}` : null, p.costUnknown > 0 ? `of ${p.merged - p.costUnknown} of ${p.merged}` : null, p.costInDoubt > 0 ? "in part" : null].filter(Boolean);
  return beside.length > 0 ? small(usd(micros), beside.join(", ")) : usd(micros);
};
function groupTitle(view, g) {
  const where = g.scope && g.scope !== "default" ? ` in ${g.scope}` : "";
  return g.randomized
    ? html`<div class="wmd-g"><h3 class="wf-h4">${poolName(view, g.index)} ${ui.badge("ok", "Randomized")}</h3><p class="wf-sys__l">Each run drew its model by chance, so the same work went to each.</p></div>`
    : html`<div class="wmd-g"><h3 class="wf-h4">The role ${g.role}${where}, skill ${g.flow} ${ui.badge("idle", "Not randomized", { icon: "info" })}</h3><p class="wf-sys__l">The models served different weeks or machines, so part of a difference may be the work.</p></div>`;
}
function groupTables(view, g, ready) {
  const label = g.randomized ? poolName(view, g.index) : `the role ${g.role}, skill ${g.flow}`;
  const name = shortNames(g.rows.map((r) => r.ref));
  // The same model with another agent is a line of its own (issue #1778), and pi's says so beside it. A line of pi's that drew nothing beside it is left out.
  const others = g.rows.some((r) => r.agent !== undefined), rows = !others ? g.rows : g.rows.filter((r) => r.runs > 0 || r.agent !== undefined || !g.rows.some((one) => one.ref === r.ref && one.agent !== undefined));
  const which = (r) => (others ? small(code(name(r.ref)), `with ${agentLabel(r.agent)}`) : code(name(r.ref)));
  const num = (words) => ({ words, num: true });
  const mute = (c) => html`<span class="muted">${c}</span>`;
  const time = (r) => (r.medianMs === null ? NOT_KNOWN : durText(r.medianMs));
  const turns = (r) => (r.medianTurns === null ? NOT_KNOWN : String(r.medianTurns));
  const paid = (r) => (!(r.creditRuns > 0) ? (r.paidPerRunMicros === null ? NOT_KNOWN : usd(r.paidPerRunMicros)) : small(r.paidPerRunMicros === null ? "none paid" : usd(r.paidPerRunMicros), `${plural(r.creditRuns, "run")} on included credit`));
  const runs = (r) => small(String(r.runs), r.runs > 0 ? `${pct(r.completed, r.runs)} completed` : "none drew it");
  if (!ready) return tableOf(`Runs of ${label}`, ["Model", num("Runs"), num("Paid a run"), num("Turns"), num("Time")], rows.map((r) => [which(r), runs(r), paid(r), turns(r), time(r)]), { cls: "wt--refs" });
  const main = rows.map((r) => {
    const p = r.pulls;
    if (!p.enough) return [mute(which(r)), mute(runs(r)), mute(small(`${p.merged} of ${p.decided}`, "too few to compare")), "", "", "", "", ""];
    return [which(r), runs(r), ofShare(p.merged, p.decided), ofShare(p.firstPass, p.firstPassOf), ofShare(p.sentBack, p.opened), ofShare(p.stood, p.stoodOf, "too soon"), each(p.paidPerMergedMicros, p, p.creditPerMergedMicros), each(p.listPerMergedMicros, p)];
  });
  const more = rows.map((r) => [which(r), r.pulls.notKnown > 0 ? small(String(r.pulls.opened), `${r.pulls.notKnown} not read`) : String(r.pulls.opened), String(r.pulls.reverted), String(r.pulls.checksFailed), paid(r), turns(r), time(r), ofShare(r.pulls.touched, r.pulls.touchedOf, r.pulls.merged === 0 ? "" : NOT_KNOWN)]);
  return html`${tableOf(`What each model of ${label} delivered`, ["Model", num("Runs"), num("Merged"), num("First pass"), num("Sent back"), num("Stood"), num("Paid, each merged"), num("At list price")], main, { cls: "wt--refs" })}${g.otherPool > 0 ? note(`${plural(g.otherPool, "more run")} drew from another set of models and ${g.otherPool === 1 ? "is" : "are"} not compared.`) : null}${fold("More numbers", html`${tableOf(`More of what each model of ${label} delivered`, ["Model", num("Opened"), num("Reverted"), num("Checks failed after"), num("Paid a run"), num("Turns"), num("Time"), num("Touched")], more, { cls: "wt--refs" })}${note("Paid a run, turns and time are the middle run's. Touched is a merged change a person had to answer, approve or steer.")}`, { sub: "opened, reverted, turns, time" })}`;
}
export const comparisonDays = (view) => (COMPARISON_DAYS.includes(Number(view?.query?.days)) ? Number(view.query.days) : COMPARISON_DAYS[0]);
export function modelsCompared(view) {
  if (!readyOf(view)) return html``;
  const c = modelsOf(view).comparison ?? null;
  const days = comparisonDays(view);
  const end = ui.seg(COMPARISON_DAYS.map((n) => ({ label: `${n} days`, href: hrefOf("models-all", { days: String(n) }), on: n === days })), { label: "Range" });
  const draw = (body) => card("Compared by what they delivered", body, { end });
  if (c === null || c.unreadRuns === true) return draw(say("The runs could not be read, so nothing is compared. Reload to try again."));
  const groups = list(c.groups).filter((g) => g.rows.some((r) => r.runs > 0));
  const ready = c.state === "ready";
  const part = c.historyFromMs ? html`Every machine's runs are here since ${wholeTime(c.historyFromMs)}.` : c.followedFromMs ? html`What runs delivered is followed since ${wholeTime(c.followedFromMs)}.` : c.historyShort || c.partial ? "Not every run could be read or followed." : null;
  return draw(html`${groups.length === 0 ? say(`Nothing to compare in ${days} days: no pool drew a run, and no role was filled by two models for the same skill.`) : groups.map((g) => html`${groupTitle(view, g)}${groupTables(view, g, ready)}`)}${groups.length > 0 && ready ? note(MODELS_WORDS.counts) : null}${ready && groups.some((g) => g.rows.some((r) => r.pulls?.creditPerMergedMicros > 0)) ? note(MODELS_WORDS.creditCounts) : null}${c.state !== "off" && c.followedHere === false ? note("This console's own machine does not follow its runs, so what they delivered is not in these numbers.") : null}${(c.state === "off" || c.followedHere === false) && changesOffered(view) ? fold("Follow what runs deliver", hostSettingForm(view, { id: "wm-outcomes", key: "PI_OUTCOMES", values: [{ value: "1", label: "On" }, { value: "0", label: "Off" }], label: "What its runs deliver", cls: "wf-set" }), { sub: "each machine has its own" }) : null}${part === null ? null : html`<p class="wf-say tone-attention">${ui.mark("fix")} <span><b>In part.</b> ${part} What is missing is in no row.</span></p>`}`);
}

// ---- pi's advice ---------------------------------------------------------------------------------------------------------------

const sideRef = (side) => (typeof side === "string" ? side : side?.ref);
const paidEach = (row) => `merged ${row.pulls.merged} of ${row.pulls.decided} at ${usd(row.pulls.paidPerMergedMicros)}`;
const andCredit = (row) => (row.pulls.creditPerMergedMicros > 0 ? ` and ${creditOf(row.pulls.creditPerMergedMicros)}` : "");
export const piMark = () => html`<span class="wf-pi wf-pi--sm" aria-label="pi">pi</span>`;
/** One advice in words, and where its change is made. Its two rows come from the group it stands in, so its numbers are the table's. */
function adviceItem(view, c, a) {
  const g = list(c.groups).find((x) => x.kind === a.kind && (a.kind === "pool" ? x.index === a.index : x.role === a.role && x.flow === a.flow && x.scope === a.scope));
  const [to, from] = [sideRef(a.to), sideRef(a.from)].map((ref) => g?.rows.find((r) => r.ref === ref && r.agent === undefined));
  if (!to?.pulls || !from?.pulls) return null;
  const name = shortNames(g.rows.map((r) => r.ref));
  const offered = editOffered(view) && typeof a.digest === "string";
  if (a.kind === "role") {
    const where = a.scope === "default" ? "" : ` in ${a.scope}`;
    return html`<div class="wf-rec">${piMark()}<div><b>Use ${name(to.ref)} for the role ${a.role}${where}.</b> With the skill ${a.flow} it ${paidEach(to)} paid each${andCredit(to)}; the role's own ${name(from.ref)} ${paidEach(from)}${andCredit(from)}. Not randomized.${offered ? acts(ui.btn({ label: "Adopt it", href: `${editHref({ role: a.role, scope: a.scope, days: String(c.days), advice: a.digest })}#p-wmec-role`, kind: "sm", icon: "edit" })) : null}</div></div>`;
  }
  const refs = g.rows.map((r) => r.ref);
  const pool = list(modelsOf(view).randomPools).find((p) => p.index === a.index);
  const [was, next] = [sharesOf(refs, poolTotals(pool)), sharesOf(refs, a.weights)];
  // Issue #1778: a model two agents share has no weight of its own in the file, so what it gets is split as it is now.
  const shared = pool?.agents ?? {}, plain = Object.entries(a.weights).filter(([ref]) => shared[ref] === undefined);
  const text = [plain.length > 0 || Object.keys(shared).length === 0 ? `"weights": ${JSON.stringify(Object.fromEntries(plain))}` : null, Object.keys(shared).length > 0 ? `"agents": ${JSON.stringify(Object.fromEntries(Object.entries(shared).map(([ref, split]) => [ref, scaledSplit(split, a.weights[ref] ?? null)])))}` : null].filter(Boolean).join(", ");
  return html`<div class="wf-rec">${piMark()}<div><b>Draw ${a.moved === from.ref ? `${name(from.ref)} less` : `${name(to.ref)} more`} in ${poolName(view, a.index)}.</b> ${name(to.ref)} ${paidEach(to)} paid each${andCredit(to)}; ${name(from.ref)} ${paidEach(from)}${andCredit(from)}. Randomized.${weightsUnread(pool) || !a.moved ? null : ` Weight ${a.weights[a.moved]} for ${name(a.moved)} takes it from ${was.get(a.moved)} to ${next.get(a.moved)} of the draws.`}${offered ? acts(ui.btn({ label: "Open its weights", href: `${editHref({ pool: String(a.index), days: String(c.days), advice: a.digest })}#p-wmec-weights`, kind: "sm", icon: "edit" })) : null}${fold("The weights, to copy", html`<div class="cmd"><code>${text}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy the weights</button></div>`)}</div></div>`;
}
export function modelsAdvice(view) {
  if (!readyOf(view)) return html``;
  const c = modelsOf(view).comparison ?? null;
  // What it advises of a shared pool (issue #1683) stands on Models, where that pool is changed for everything that draws from it.
  const shared = c === null ? 0 : list(c.advice).filter((a) => a.shared).length;
  const items = c === null ? [] : list(c.advice).filter((a) => !a.shared).map((a) => adviceItem(view, c, a)).filter(Boolean);
  if (shared > 0) items.push(html`<p class="wf-sys__l">${plural(shared, "suggestion")} on shared pools: <a class="link" href="${hrefOf("models")}#p-wpls-tips">Models</a>.</p>`);
  const none = c === null || c.unreadRuns === true || c.state !== "ready" ? "What the models delivered is not known here, so pi advises nothing."
    : c.costsUncertain === true ? "What some merged ones cost is not known for certain, since not every run on them was followed or priced, so pi advises nothing on those models."
    : `No model beats another by the bar in these ${c.days} days.`;
  const bar = ADVICE_BAR;
  return card("pi's advice", html`${items.length === 0 ? say(none) : items}${fold("When pi advises", facts([
    ["Each side", `at least ${bar.decided} pull requests merged or closed`],
    ["Cheaper", `paid for each merged one at least ${bar.cheaperPercent}% lower, and merged no more than ${bar.sharePointsLower} points lower`],
    ["Or better", `paid no more, and merged at least ${bar.sharePointsHigher} points higher`],
    ["Compared at all", `from ${COMPARE_AT_LEAST} merged or closed`],
  ]))}${note(MODELS_WORDS.advice)}`);
}

// ---- who does what -------------------------------------------------------------------------------------------------------------

const refOf = (item) => (typeof item === "string" ? item : item.ref);
/** What a role's next run takes, where it is not simply its model: a cooldown moves it, or nothing has room. */
function nextWords(role, name) {
  const words = (next) => (next?.kind === "candidate" ? (next.model === role.model ? null : html`now ${name(next.model)}`) : next?.kind === "waiting" ? "none of them has room now, so its jobs wait" : next?.kind === "unknown" ? "what it takes now is not known" : null);
  const groups = list(role.fallbackGroups);
  const own = groups.filter((g) => list(g.fallbackModels).join() !== list(role.fallbackModels).map(refOf).join());
  return [words(role.next), ...own.map((g) => { const next = words(g.next); return html`${commas(list(g.triggers).map((t) => `row ${t.index + 1}`))} then ${list(g.fallbackModels).map(name).join(", ") || "nothing"}${next === null ? null : html`, ${next}`}`; })].filter(Boolean);
}
/** A role's model and what follows it, one line under another. */
export function roleModels(role) {
  const more = [...list(role.candidates).slice(1), ...list(role.fallbackModels)];
  const name = shortNames([role.model, ...more.map(refOf), ...list(role.fallbackGroups).flatMap((g) => list(g.fallbackModels))]);
  const line = (items, word) => (items.length === 0 ? null : html`<small class="wt-n">${word} ${commas(items.map((i) => html`${name(refOf(i))}${typeof i !== "string" && (i.skipped || i.priced === false) ? " (no price: skipped)" : null}`))}</small>`);
  return html`${code(name(role.model))}${line(list(role.candidates).slice(1), "or the first each machine has:")}${line(list(role.fallbackModels), "then")}${nextWords(role, name).map((w) => html`<small class="wt-n">${w}</small>`)}`;
}
export function roleUsers(view, role, max = Infinity) {
  const rows = list(role.triggers);
  const shown = rows.slice(0, max);
  if (rows.length === 0) return html`<span class="muted">no automation</span>`;
  const one = (t) => html`${triggerLink(view, t)}${t.project ? ` in ${t.project}` : null}${t.projectUnknown ? html` (${MODELS_WORDS.possibleProject})` : null}`;
  return html`${commas(shown.map(one))}${rows.length > shown.length ? ` and ${rows.length - shown.length} more` : null}`;
}
export const roleTitle = (role) => (role.scope === "default" ? role.role : `${role.role} in ${role.scope}`);
export function modelsRoles(view) {
  if (!readyOf(view)) return html``;
  const roles = list(modelsOf(view).roles);
  const end = editOffered(view) ? ui.btn({ label: roles.length === 0 ? "Add a role" : "Change a role", href: `${editHref(roles.length === 0 ? { add: "1" } : null)}#p-wmec-role`, kind: "sm", icon: "edit" }) : null;
  const rows = roles.map((r) => [html`<b>${r.role}</b>${r.scope === "default" ? null : html` <span class="wf-ptag">${r.scope}</span>`}`, roleModels(r), roleUsers(view, r, 3)]);
  return card("Who does what", html`${rows.length === 0 ? say("No role is set, so every automation names its own model or takes the deployment's.") : tableOf("Who does what", ["Role", "Model", "Used by"], rows, { cls: "wt--refs" })}${note("An automation that draws from a pool, or names its own model, has no role. A role that a repository's own agents name is not known here.")}${canAct(view) && !changesOffered(view) ? note(noChangeText(view)) : null}`, { end });
}

// ---- cooling down, and what waits ------------------------------------------------------------------------------------------------

/** A wait of which only the reason and the reset are held (an agent's copy): its short words, and the reset where a subscription is the reason. */
const bareWait = (r) => (WAIT_REASONS.includes(r.why) ? `Waits ${explainWait({ ...r, known: true }).short}.${r.why.startsWith("subscription-") ? ` ${subscriptionResetSentence(r.resetAt)}` : ""}` : "Its reason is not known.");
export function modelsCooldowns(view) {
  if (!readyOf(view)) return html``;
  const m = modelsOf(view);
  const cools = list(m.cooldowns);
  const rows = cools.map((c) => html`<li class="wl2">${ui.icon("clock", { size: "sm" })}<span><b>${c.ref}</b><small>${providerFailureWords(c.kind)}${typeof c.login === "string" ? html` on the login ${code(c.login)}` : null}; new runs${typeof c.login === "string" ? " on it" : null} leave it out until ${exactTimeHtml(c.until)}.</small></span>${changesOffered(view) ? html`<span>${ui.actForm({ action: "cooldown-clear", hidden: [["model", c.ref]], label: "Clear cooldown" })}</span>` : null}</li>`);
  const read = view.data?.snapshot?.waiting;
  // An agent's copy of the page holds the view's own bounded list, not the snapshot's rows: each with a reason this view reads, or none.
  const waits = Array.isArray(read?.rows) ? read.rows.filter((r) => WAIT_REASONS.includes(r.why)) : list(m.waiting).map((r) => ({ ...r, why: r.why ?? r.reason, bare: true }));
  const floor = m.waitingMarks !== null && typeof m.waitingMarks === "object" ? waitingFloor({ rows: [], ...m.waitingMarks }) : null;
  const waiting = m.waitingUnread === true ? note(MODELS_WORDS.waitingUnread)
    : waits.length === 0 ? floor === null ? note("No job waits on a model.") : html`${note(MODELS_WORDS.waitingFloor)}${note(floor.text)}`
      : html`<ul class="wf-next">${waits.slice(0, LISTED).map((r) => html`<li>${waitIcon(view, r)}<span><b>${runLink(r.jobId, { pulse: true })}</b><small>${r.bare === true ? bareWait(r) : waitHtml(view, r, { here: "models-all" })}</small></span></li>`)}</ul>${waits.length > LISTED ? note(`${waits.length - LISTED} more on Jobs.`) : null}${floor === null ? null : note(`At least ${waits.length}. ${floor.text}`)}`;
  const fell = list(m.recentFallbacks);
  return card("Cooling down", html`${m.cooldownsUnread === true ? say(MODELS_WORDS.cooldownsUnread) : cools.length === 0 ? say("No model cools down.") : html`<ul class="wl2s" data-slot-above>${rows}</ul>`}<h3 class="wf-h4">What waits on a model</h3>${waiting}${note("A job that names more than one model says each it tried.")}${fell.length === 0 ? null : fold("Runs that took another model", html`<ul class="wf-next">${fell.map((r) => html`<li>${ui.icon("runs", { size: "sm" })}<span><b>${runLink(r.jobId, { pulse: true })}</b><small>${modelChoiceSentence(r)}</small></span></li>`)}</ul>`, { sub: `${fell.length} of 30 days` })}`, { end: html`<a class="link" href="${hrefOf("jobs")}">Jobs</a>` });
}

// ---- plans and the key -----------------------------------------------------------------------------------------------------------

const KEY_STATES = Object.freeze({ "key-refused": "Refused by its provider", unreachable: "Could not be read" });
export function modelsPlans(view) {
  if (!readyOf(view)) return html``;
  const m = modelsOf(view);
  const all = loginsOf(view), data = all.auth;
  const some = all.logins.some((row) => row.credit !== null);
  const credit = (row) => (row.credit !== null ? html`<small>Included credit: ${creditLine(row.credit, all.now)}.</small>` : some && row.creditUnsaid !== null ? html`<small>Whether its plan has an included credit is not known: ${unsaidWords({ host: row.host, unsaid: row.creditUnsaid })}.</small>` : null);
  // Each plan as every other page draws it, then what only this page says of it: its login, until when that is signed in, and its included credit in full.
  const plans = plansPart(view), about = loginsDrawn(all).map((row) => [row, signInStands(row, all.now)]).filter(([row, end]) => end !== null || row.credit !== null || some && row.creditUnsaid !== null)
    .map(([row, end]) => html`<li>${signInMark(end)}<span><b>${planOf(all, row)}</b> ${code(row.id)}${end === null ? null : html`<small>${signInWords(row, all.now)}</small>`}${credit(row)}</span>${end?.soon ? signInButton(view, row, { kind: ["sm"] }) : null}</li>`);
  const keys = list(m.keyReads).map((k) => {
    const left = Number.isSafeInteger(k.remainingMicros) && Number.isSafeInteger(k.limitMicros) ? html`${usd(k.remainingMicros)} of ${usd(k.limitMicros)} left${Number.isSafeInteger(k.resetsAt) ? html`, resets ${wholeTime(k.resetsAt)}` : null}` : KEY_STATES[k.state] ?? (Number.isSafeInteger(k.spendMicros) ? `${usd(k.spendMicros)} spent, with no limit set` : "What is left is not known");
    const bad = k.state === "key-refused" || k.remainingMicros === 0;
    return html`<li>${bad ? ui.mark("fix") : ui.mark()}<span><b>${providerPlanOrKey(k.provider)} key</b> on ${k.host}<small>${left}. Read ${when(k.at)}, without a call${k.stale ? "; an old reading" : null}</small></span></li>`;
  });
  const missing = data.unread || data.state !== "ready" ? note("What the plans have left could not be read.") : data.partial ? note(PLAN_MAY_BE_MISSING) : null;
  return card("Plans and the key", html`${(plans === null || plans.bare) && keys.length === 0 ? (missing === null ? say(data.silent ? `${NO_PLAN_REPORTED} No key has a budget to read.` : "No plan is signed in, and no key has a budget to read.") : null) : null}${plans?.list ?? null}${agentsOffNote(view)}${about.length + keys.length === 0 ? null : html`<ul class="wf-next">${about}${keys}</ul>`}${missing}${note("Each in its own unit: a plan's window, the key's dollars. They are never added up.")}`, { end: html`<a class="link" href="${hrefOf("connections")}">Connections</a>` });
}

// ---- every model in use ----------------------------------------------------------------------------------------------------------

function stateBadge(row) {
  if (["cooldown", "cooling", "cooling-down"].includes(row.state)) return ui.badge("attention", "Cooling down", { icon: "clock" });
  if (row.state === "policy-refused") return ui.badge("attention", "Refused by its automation", { icon: "refused" });
  if (row.state === "window-full") return ui.badge("attention", "Its cap is used up", { icon: "spend" });
  if (row.known === false) return ui.badge("attention", "Unknown model");
  if (row.state === "unpriced" || row.priced === false) return ui.badge("attention", "No price");
  if (row.state === "unknown" || row.known !== true || row.priced === null) return ui.badge("idle", "Not known", { icon: "info" });
  return ui.badge("ok", "Ready");
}
export function modelsInUse(view) {
  if (!readyOf(view)) return html``;
  const m = modelsOf(view);
  const models = list(m.models);
  const name = shortNames(models.map((r) => r.ref));
  const caps = (r) => (list(r.windows).length === 0 ? "none" : commas(r.windows.map((w) => (w.unavailable ? `${w.window} spend not read` : `${w.window} ${usd(w.spentMicros)} of ${usd(w.capMicros)}`))));
  const rows = models.map((r) => [code(name(r.ref)), r.provider, r.known === false ? "unknown model" : r.priced === true ? "priced" : r.priced === false ? "no price: skipped as a fallback" : "price not known", caps(r), stateBadge(r)]);
  const notes = list(m.coverage?.notes);
  return card("Models in use", html`${rows.length === 0 ? say("No role, pool or automation names a model.") : tableOf("Models in use", ["Model", "From", "As a fallback", "Its own caps", "Now"], rows, { cls: "wt--refs" })}${note("A model with no cap of its own still has the deployment's and its project's.")}${notes.length === 0 ? null : fold("What this page does not see", html`${notes.map((n) => note(n))}`)}`, { sub: "every model a role, a pool or an automation names" });
}

// ---- what is wrong now -----------------------------------------------------------------------------------------------------------

export const CONFLICT_WORDS = Object.freeze({
  "model-role-unknown": "It names a role that is not declared where it runs. Add the role, or change the automation.",
  "model-role-provider-conflict": "Its provider is not the one its role's model is from. Change one of the two.",
  "model-roles-invalid": "Its model rules do not add up with its role's: fallbacks stand on the role or on the automation, never both, and a job has at most 16 models.",
});
/** What refuses an automation's runs before a role has to do with it: a title, and the cause with what to change. */
const RUN_CONFLICTS = Object.freeze({
  "model-selection-policy-changed": ["A pool's models are not all allowed", "Every model of a pool must be on the list of models its runs may use, and there must be such a list. Add them to the automation's allowed models, or take them out of the pool."],
});
const sentence = (text) => `${text.charAt(0).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
/** A conflict's title and words: this page's own, else the check's own cause and fix, and for a copy that holds neither, that there is one. */
function conflictWords(b) {
  if (CONFLICT_WORDS[b.reason]) return ["An automation and its role disagree", CONFLICT_WORDS[b.reason]];
  return RUN_CONFLICTS[b.reason] ?? ["An automation's models do not resolve", typeof b.label === "string" && typeof b.fix === "string" ? `${sentence(b.label)} ${sentence(b.fix)}` : "Its model rules do not add up. Run pi-dispatch doctor on this machine."];
}
const BANNERS = Object.freeze({
  "radius-cost-cap": ["A capped run on a provider without prices", "Nothing can hold it to its dollars, so it does not start. Choose a provider with prices for capped work."],
  "catalog-unavailable": ["The model list does not load", "Check models.json in pi's folder. Which models have a price is not known."],
  "cooldowns-unavailable": ["Cooldowns could not be read", "Which models cool down is not known, and no share now is drawn."],
});
/** What is true now and stops something or hides something, each with its way out: the card's states, drawn only while they hold. */
export function modelsStates(view) {
  const m = modelsOf(view);
  if (!readyOf(view)) return html``;
  const open = (rows) => (rows.length === 0 ? null : commas(rows.map((t) => triggerLink(view, t))));
  const tiles = list(m.banners).flatMap((b) => {
    const rows = list(b.triggers).map((t) => (typeof t === "number" ? { index: t } : t));
    const own = Number.isInteger(b.index) ? [{ index: b.index }] : [];
    if (b.kind === "configuration-unavailable") return [];
    if (b.kind === "pool-cannot-run") return [["fix", "A pool's model cannot run", html`${code(b.ref)}: ${b.text ?? "its check failed"}. A run of ${open(rows)} that draws it ends after one call.`]];
    const conflict = b.kind === "role-conflict" ? conflictWords(b) : null;
    if (conflict !== null) return [["fix", conflict[0], html`${conflict[1]} Its runs are refused until then.${b.projectUnknown ? html` For this one ${MODELS_WORDS.possibleProject}.` : null}`, open(rows.length > 0 ? rows : own)]];
    const [title, words] = BANNERS[b.kind] ?? [b.title ?? "The models need a look", b.label ?? "Run pi-dispatch doctor on this machine."];
    return [["fix", title, html`${words}${b.kind === "radius-cost-cap" && b.label ? html` ${b.label}.` : null}`]];
  });
  const c = m.comparison ?? null;
  if (c !== null && c.unreadRuns !== true && COMPARE_STATES[c.state]) tiles.push(COMPARE_STATES[c.state]);
  return tiles.length === 0 ? html`` : card("What needs a look", stateTiles(tiles));
}

export const MODELS_PANELS = Object.freeze([["p-wm2-states", modelsStates], ["p-wm2-pools", modelsPools], ["p-wlg-pool", modelsPoolLogins], ["p-wm2-compare", modelsCompared], ["p-wm2-advice", modelsAdvice], ["p-wm2-roles", modelsRoles], ["p-wm2-cool", modelsCooldowns], ["p-wm2-plans", modelsPlans], ["p-wm2-use", modelsInUse]]);
export const MODELS_LAYOUT = Object.freeze(["p-wm2-states", "p-wm2-pools", "p-wlg-pool", "p-wm2-compare", { cls: "wf-cols", items: [{ cls: "wf-stack", items: ["p-wm2-advice", "p-wm2-roles"] }, { cls: "wf-stack", items: ["p-wm2-cool", "p-wm2-plans"] }] }, "p-wm2-use"]);
