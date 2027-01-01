/**
 * One shared pool (issue #1683, the WorkPool card): its mix, what each of its models merged for each automation that draws from it, what pi
 * suggests about it, and the forms that change it. New pool stands here too (`?new=1`), as the WorkPools card draws it opened.
 *
 * ONE FORM AT A TIME, each opened by its own address, so a page of facts stays one: `change`, `copy`, `use`, `versions` and `remove`. Every
 * form posts `model-pool-edit`, whose preview says whom it reaches and which jobs in line stop. A limit is an automation's, never a
 * pool's, so where the change would leave one without the limit it needs, the form asks for it under that automation's name.
 */
import { modelSelectionWeight, modelShareText } from "@edgehero/pi-dispatch/model-ref";
import { subscriptionRoute, SUBSCRIPTION_ROUTE_PROVIDERS } from "@edgehero/pi-dispatch/subscription-routes";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { agentLabel } from "@edgehero/pi-dispatch/model-agents";
import { letterOf, midSentence, mixChange, mixFull, mixLine, poolTitleOf } from "../pool-mix.mjs";
import { canAct, changesOffered, noChangeText, plural } from "./common.mjs";
import { nowhereText } from "../../agent-places.mjs";
import { agentBoxes, agentLines, agentsDrawNone } from "./model-agents.mjs";
import { ptagHtml } from "./frame.mjs";
import { clockHtml } from "../when.mjs";
import { MODELS_WORDS, comparisonDays, differsWhy, editOffered, list, modelsOf, noneRuns, payerStop, poolName, stopOf } from "./models.mjs";
import { noChangeHere, partsOf, poolHref, poolTips, poolsOf, tipLines, usersOf } from "./pools.mjs";
import { acts, box, card, field, fold, note, pick, say, usd, wholeTime } from "./spend-parts.mjs";

const COLUMNS = 6;
const BLANKS = Object.freeze({ change: 2, new: 4 });
const readyOf = (view) => modelsOf(view).state !== "unreadable";
const said = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0] ?? "");
export const isNew = (view) => view.query?.new === "1";
/** The pool the address names: a project's own version, else the common one, as a job of that project meets it. */
export function poolOf(view) {
  const all = list(modelsOf(view).sharedPools).filter((p) => p.name === view.query?.name), at = (scope) => all.find((p) => p.scope === scope);
  return at(view.query?.scope ?? "default") ?? at("default") ?? (view.query?.scope === undefined && all.length === 1 ? all[0] : null);
}
const versionsOf = (view, name) => list(modelsOf(view).sharedPools).filter((p) => p.name === name);
/** The page's head: the pool's name, who can use it and how many do. */
export function poolHead(view) {
  if (isNew(view)) return { title: "New pool", crumb: "New pool", description: "A few models under one name. Nothing uses it until an automation picks it." };
  const name = view.query?.name, pool = poolOf(view);
  if (pool === null) return { title: name ? poolTitleOf(name) : "A pool", crumb: name ? poolTitleOf(name) : "A pool" };
  const n = pool.uses.length, title = poolTitleOf(pool.name), { n: many } = usersOf(view, pool);
  return { title, crumb: pool.scope === "default" ? title : `${title} of ${pool.scope}`, description: `${pool.scope === "default" ? "Every project can use it." : `Only ${pool.scope} draws from this version.`} ${n === 0 ? "Nothing does yet." : `${many} ${n === 1 ? "does" : "do"}.`}` };
}
const goneCard = (view) => card("Not here", html`${say(`There is no pool ${view.query?.name ? poolTitleOf(view.query.name) : ""}${view.query?.scope && view.query.scope !== "default" ? ` of ${view.query.scope}` : ""} in the file.`)}${noChangeHere(view)}${acts(ui.btn({ label: "Every pool", href: `${hrefOf("models")}#p-wpls-pools`, kind: "sm" }))}`);

// ---- what it is, and what it did ----------------------------------------------------------------------------------------------------

/** What another agent has of a pool while it can't take its jobs (issue #1778): its part is drawn by nobody, so who draws now differs from what was set. */
function agentsShut(view, pool, parts) {
  const shut = list(pool.candidates).flatMap((c, i) => list(c.agents).filter((one) => !one.open).map((one) => ({ name: parts[i].name, agent: one.agent }))), nowhere = list(modelsOf(view).agentChoices).filter((row) => row.nowhere);
  return [...new Set(shut.map((one) => one.agent))].map((agent) => {
    const row = nowhere.find((one) => one.agent === agent), parts = said([...new Set(shut.filter((one) => one.agent === agent).map((one) => one.name))]);
    return note(row === undefined ? `${agentLabel(agent)} can't do what ${pool.uses.length === 1 ? "its automation needs" : "its automations need"}, so its part of ${parts} is left out.` : `${nowhereText(agent, row.stands)} Its part of ${parts} is left out.`);
  });
}
export function poolMix(view) {
  if (isNew(view)) return html``;
  const m = modelsOf(view), pool = poolOf(view);
  if (!readyOf(view)) return card("Not read", html`${say(m.configProblem ? MODELS_WORDS.fileProblem(m.configProblem) : MODELS_WORDS.unreadable)}${noChangeHere(view)}`);
  if (pool === null) return goneCard(view);
  const parts = partsOf(m, pool), title = poolTitleOf(pool.name), none = parts.every((p) => p.now === 0);
  const back = list(pool.candidates).map((c) => c.stoppedUntil).filter(Number.isSafeInteger);
  const help = { what: "Pool", body: "A few models under one name. Each run draws one by chance when it starts, by the shares you set, among those that can run then.", docs: "docs/model-pools.md#a-pool-in-the-file" };
  return card("Its mix", html`${mixFull(parts, title)}${none ? note(html`None of its models can run now${back.length > 0 ? html`; the first is back ${wholeTime(Math.min(...back))}` : null}, ${noneRuns(pool.candidates, pool.differs)}.`) : null}${agentsShut(view, pool, parts)}${m.cooldownsUnread === true ? note("Who draws now is not known, since the cooldowns could not be read.") : null}${pool.differs ? note(`Who draws now differs by automation, ${differsWhy(pool)}. This is what work ${pool.differs === "agents" ? "that does not stay with pi" : "on the default logins"} meets.`) : null}${canAct(view) && !editOffered(view) ? note(noChangeText(view)) : null}`,
    { help, end: editOffered(view) && !view.query?.change ? ui.btn({ label: "Change it", href: `${poolHref(pool, { change: "weights" })}#p-wpl-change`, kind: "sm", icon: "edit" }) : null });
}

const limitWords = (row) => [row?.planCapUsd ? `$${row.planCapUsd} on a plan` : null, row === undefined || row.capMicros === undefined ? null : row.capMicros === null ? "no dollar limit" : `${usd(row.capMicros)} on a key`].filter(Boolean).join(", ");
const rowOf = (m, pool, use) => list(m.randomPools).find((r) => r.index === use.index && r.part === use.part && r.shared?.name === pool.name && r.shared.scope === pool.scope);
/** Whether a group of the comparison is of this pool; an agent's copy names it by `pool` and `scope`. */
const ofPool = (g, pool) => (g.shared?.name ?? g.pool) === pool.name && (g.shared?.scope ?? g.scope) === pool.scope;
const groupOf = (m, pool, use) => list(m.comparison?.groups).find((g) => ofPool(g, pool) && g.index === use.index && g.part === use.part);
function mergedCell(row, letter) {
  const at = (body) => html`<span class="pu__c" data-l="${letter}">${body}</span>`;
  if (row === undefined) return at(html`<b class="pu__few">not known</b>`);
  const p = row.pulls;
  if (!p || p.decided === 0) return at(html`<b class="pu__few">${plural(row.runs, "run")}</b>`);
  const of = `${p.merged}/${p.decided}`, pct = Math.round((100 * p.merged) / p.decided);
  return at(p.enough ? html`<svg class="mb" height="16" role="img" aria-label="merged ${of}"><rect class="mb__t" y="4" width="100%" height="8" rx="4"/><rect class="mb__f--ok" y="4" width="${pct}%" height="8" rx="4"/></svg><b>${pct}%<small>${of}</small></b>` : html`<b class="pu__few">${of}</b>`);
}
export function poolUsed(view) {
  const m = modelsOf(view), pool = poolOf(view);
  if (isNew(view) || !readyOf(view) || pool === null) return html``;
  const days = comparisonDays(view), sub = `${days} days`, offered = editOffered(view);
  const end = offered ? ui.btn({ label: "Use it in another", href: `${poolHref(pool, { use: "1" })}#p-wpl-use`, kind: "sm", icon: "plus" }) : null;
  if (pool.uses.length === 0) return card("What it merges for each automation", say("No automation draws from it yet."), { end });
  const parts = partsOf(m, pool), shown = parts.slice(0, COLUMNS), unread = !m.comparison || m.comparison.unreadRuns === true;
  const triggers = list(view.data?.snapshot?.triggers?.triggers);
  const rows = pool.uses.map((use) => {
    const g = unread ? undefined : groupOf(m, pool, use), limit = limitWords(rowOf(m, pool, use)), project = triggers.find((t) => t.index === use.index)?.project;
    const small = [use.part === "review" ? "its review" : null, use.off ? "off" : null, limit].filter(Boolean).join(", ");
    return html`<li><a href="${hrefOf("trigger", { index: use.index })}"><span class="pu__n"><b>${poolName(view, use.index)}</b>${typeof project === "string" && project !== "" ? html` ${ptagHtml(project, view.data?.snapshot)}` : null}<small>${small}${g?.together ? `${small === "" ? "" : ". "}Counted with every review of its skill` : null}</small></span>${shown.map((p) => mergedCell(g?.rows.find((r) => r.ref === p.ref), p.letter))}</a></li>`;
  });
  return card("What it merges for each automation", html`<div class="pu${shown.length === 4 ? "" : ` pu--${shown.length}`}"><p class="pu__h" aria-hidden="true"><span>What a run may cost</span>${shown.map((p) => html`<span>${p.name}</span>`)}</p><ul>${rows}</ul></div>${parts.length > COLUMNS ? note(`The other ${parts.length - COLUMNS} models stand in Compare in full.`) : null}${unread ? note("The runs could not be read, so what they merged is not known.") : null}`, { sub, end });
}

/** Which agents run a model of a pool, where that is not pi alone: how many of its draws go to each. */
const agentShares = (c) => { const lines = list(c?.agents), sum = lines.reduce((n, one) => n + one.weight, 0); return lines.length === 0 ? null : lines.length === 1 ? `, with ${agentLabel(lines[0].agent)}` : `: ${said(lines.map((one) => `${modelShareText(Math.round((p100(one.weight, sum) * (c.share ?? 100)) / 100))} with ${agentLabel(one.agent)}`))}`; };
const p100 = (n, of) => (100 * n) / of;
export function poolModels(view) {
  const m = modelsOf(view), pool = poolOf(view);
  if (isNew(view) || !readyOf(view) || pool === null) return html``;
  // Reviews of one skill are counted together, so each automation's group holds the same runs: they count once.
  const all = list(m.comparison?.groups).filter((g) => ofPool(g, pool)), groups = all.filter((g, i) => g.together !== true || all.findIndex((one) => one.together === true && one.flow === g.flow) === i);
  const runs = (ref) => (!m.comparison || m.comparison.unreadRuns === true ? null : groups.reduce((n, g) => n + g.rows.reduce((m, r) => m + (r.ref === ref ? r.runs : 0), 0), 0));
  const full = `${hrefOf("models-all")}#p-wm2-pools`;
  const lines = partsOf(m, pool).map((p, i) => {
    const c = pool.candidates[i], stop = stopOf(c) ?? payerStop(c), n = runs(p.ref);
    const short = stop === null ? null : /sign/i.test(stop) ? "sign in again" : midSentence(stop);
    return html`<li><a href="${full}">${stop === null ? ui.icon(p.now === null ? "info" : "done", { size: "sm" }) : ui.mark("fix")}<span class="mr__n"><b><span class="mx-l" aria-hidden="true">${p.letter}</span>${p.name}</b><small>${p.on}, ${modelShareText(p.set)}${agentShares(c)}${c.onExtraUsage ? ", on paid extra usage" : c.onCredit ? ", on its included credit" : null}</small></span><span class="mr__d">${short === null ? null : html`<b>${short}</b>`}${Number.isSafeInteger(c.stoppedUntil) ? html`<small>until ${clockHtml(c.stoppedUntil, m.now ?? null)}</small>` : null}${n === null ? null : html`<small>${plural(n, "run")}</small>`}</span></a></li>`;
  });
  return card("Its models", html`<div class="mr mr--3 mr--one"><ul>${lines}</ul></div>`, { end: html`<a class="link" href="${hrefOf("models-all", { days: String(comparisonDays(view)) })}#p-wm2-compare">Compare in full</a>` });
}
export function poolTipsPanel(view) {
  const pool = poolOf(view);
  if (isNew(view) || !readyOf(view) || pool === null) return html``;
  const tips = poolTips(view, pool);
  return tips.length === 0 ? html`` : card("pi suggests", tipLines(tips));
}
export function poolRest(view) {
  const pool = poolOf(view);
  if (isNew(view) || !readyOf(view) || pool === null) return html``;
  const offered = editOffered(view), versions = versionsOf(view, pool.name).filter((p) => p.scope !== "default").length, uses = pool.uses.length;
  const ways = [
    offered ? ["layers", "Make a copy", "under a new name", `${hrefOf("model-pool", { new: "1", from: pool.name, fromScope: pool.scope })}#p-wpl-new`] : null,
    ["folder", "A version for one project", versions === 0 ? "none yet" : plural(versions, "version"), `${poolHref(pool, { versions: "1" })}#p-wpl-project`],
    ["shield", "Check its models", "one small paid call to each", `${hrefOf("models-all")}#p-wm2-pools`],
    canAct(view) ? ["rerun", "Who changed it", "each change, in the audit log", hrefOf("audit", { q: "model-pool-edit" })] : null,
    offered ? ["failed", "Delete", uses === 0 ? "nothing draws from it" : "once nothing draws from it", `${poolHref(pool, { remove: "1" })}#p-wpl-delete`] : null,
  ].filter(Boolean);
  return card(ui.REST_TITLE, ui.ways(ways.map(([icon, title, small, href]) => ({ icon, title, small, href }))));
}

// ---- the forms -----------------------------------------------------------------------------------------------------------------------

const hiddenField = (name, value, type = null) => html`<input type="hidden" name="${name}" value="${value}"${type === null ? null : html` data-type="${type}"`}>`;
/** The one form of a pool's models: the script reads its rows into `candidates` and `weights`, its limits into `limits`, and redraws the mix as a number is typed. */
const poolForm = (body, { label, more = null }) => html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${body}<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], label, icon: "eye", scripted: true })}${more}</div></form>`;
const knownModels = (view) => [...new Set([...list(modelsOf(view).models).map((r) => r.ref), ...list(view.data?.modelChoices).map((one) => (typeof one === "string" ? one : one?.id))].filter((ref) => typeof ref === "string"))].sort();
/** The providers whose models a plan pays for: those that have no key at all, and those a login pays for in the pools this page read. */
const planProviders = (view) => [...new Set([...SUBSCRIPTION_ROUTE_PROVIDERS.filter((p) => subscriptionRoute(p).keyEnv.length === 0), ...poolsOf(view).flatMap((pool) => partsOf(modelsOf(view), pool)).filter((p) => p.kind === "plan").map((p) => p.ref.split("/")[0])])];
const modelList = (view) => html`<datalist id="wpl-models">${knownModels(view).map((ref) => html`<option value="${ref}"></option>`)}</datalist>`;
/**
 * The rows of a pool: each model with its weight, and where `open` a tick that takes it out and empty rows for more. `rows` are
 * `{ ref, name, small, weight, keep }`.
 */
function modelRows(rows, { open = false, blanks = 0 } = {}) {
  const weightBox = (label, value) => html`<input class="wf-box wf-box--sm ae-n" type="text" inputmode="numeric" data-pool-weight aria-label="${label}" value="${value}" placeholder="1">`;
  return html`<ul class="setl">${rows.map((r, i) => html`<li class="setr" data-pool-row="${r.ref}"><span>${open ? html`<label class="field__check"><input type="checkbox" data-pool-keep${r.keep === false ? null : html` checked`}><b><span class="mx-l" aria-hidden="true">${letterOf(i)}</span>${r.name}</b></label>` : html`<b><span class="mx-l" aria-hidden="true">${letterOf(i)}</span>${r.name}</b>`}<small>${r.small}${r.was === undefined ? null : html`<span data-pool-share>${r.was}</span>`}</small></span>${r.agents ? agentBoxes(r.agents, r.name, (one) => html` data-pool-agent="${one.agent}"${one.chosen ? html` data-pool-chosen` : null}${one.split ? html` data-pool-split` : null}`) : weightBox(`Weight of ${r.name}`, r.weight)}</li>`)}${Array.from({ length: blanks }, (_, i) => html`<li class="setr" data-pool-row=""><span><input class="wf-box wf-box--sm" type="text" list="wpl-models" data-pool-ref aria-label="Another model, ${i + 1}" placeholder="provider/model" spellcheck="false"></span>${weightBox(`Its weight, ${i + 1}`, "")}</li>`)}</ul>`;
}
/** The limits a change may need: each use of the pool without one, by its automation's name. Sent only where it is filled in. */
export function limitRows(view, uses, { lead = true } = {}) {
  const open = uses.filter((use) => use.limited === false);
  if (open.length === 0) return null;
  const called = (use) => use.name ?? poolName(view, use.index), named = (use) => (use.part === "review" ? `the review of ${called(use)}` : called(use));
  return html`${lead ? html`<p class="pk-l">Without a dollar limit</p>` : null}<ul class="setl">${open.map((use) => html`<li class="setr"><span><b>${named(use)}</b><small>needs one where plans and API keys are in one pool</small></span><span class="pk-two"><input class="wf-box wf-box--sm ae-n" type="text" inputmode="decimal" data-pool-limit="${use.index}:${use.part}" aria-label="Most a run of ${named(use)} may cost, in dollars" placeholder="$">${use.part === "review" ? null : html`<label class="field__check"><input type="checkbox" data-pool-limit-none="${use.index}:${use.part}">No limit</label>`}</span></li>`)}</ul>${note("Where plans and API keys are in one pool, the change waits until each has a number or No limit.")}`;
}
/** The model rows of a pool as it stands, with what pi's advice or `without` changes already in them. */
function rowsOf(view, pool, { weights = null, without = null, shares = true } = {}) {
  const parts = partsOf(modelsOf(view), pool), total = (w) => parts.reduce((n, p) => n + w(p.ref), 0) || 1;
  const now = (ref) => modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, ref), next = (ref) => (ref === without ? 0 : weights?.[ref] ?? now(ref));
  const pct = (w, ref) => (w(ref) === 0 ? 0 : Math.round((100 * w(ref)) / total(w)) || 0.4);
  return { parts, mix: parts.map((p) => ({ ...p, today: pct(now, p.ref), after: pct(next, p.ref) })), rows: parts.map((p) => ({ ref: p.ref, name: p.name, small: shares ? null : `on ${p.on}`, ...(shares ? { was: `${modelShareText(pct(now, p.ref))} now, ${pct(next, p.ref) === 0 ? "taken out" : `${modelShareText(pct(next, p.ref))} after`}` } : {}), weight: String(ref0(next(p.ref), now(p.ref))), agents: agentLines(view, pool, p.ref, ref0(next(p.ref), now(p.ref))), keep: p.ref !== without })) };
}
const shutNote = (rows) => { const words = agentsDrawNone(rows.map((r) => r.agents)); return words === null ? null : note(words); };
const ref0 = (next, now) => (next === 0 ? now : next);
const adviceOf = (view, kind, pool) => list(modelsOf(view).comparison?.advice).find((a) => a.digest === view.query?.advice && a.kind === kind && a.shared?.name === pool.name && a.shared.scope === pool.scope) ?? null;
const spare = (n) => Array.from({ length: n }, () => ({ letter: "", ref: "", name: "", on: "", kind: "paid", today: 0, after: 0 }));
const cancel = (pool) => ui.btn({ label: "Leave it", href: poolHref(pool), kind: ["sm", "ghost"] });

export function poolChange(view) {
  const pool = poolOf(view);
  if (isNew(view) || pool === null || !editOffered(view) || typeof pool.digest !== "string" || !(view.query?.change || (view.query?.advice && !view.query?.copy))) return html``;
  const advised = view.query?.advice ? adviceOf(view, "shared-change", pool) : null, moved = view.query?.advice && advised === null;
  const open = view.query?.change === "models", blanks = open ? BLANKS.change : 0;
  const { mix, rows, parts } = rowsOf(view, pool, { weights: advised?.weights ?? null });
  const mixed = mixes(view, parts);
  const body = html`${moved ? note("The numbers moved since this was opened, so nothing is filled in. Look at them again.") : advised === null ? null : note(`Filled in from the last ${comparisonDays(view)} days. Nothing is written until you confirm.`)}${mixChange([...mix, ...spare(blanks)], poolTitleOf(pool.name), { plans: planProviders(view) })}${hiddenField("op", "change")}${hiddenField("scope", pool.scope)}${hiddenField("name", pool.name)}${hiddenField("expected", pool.digest)}${modelRows(rows, { open, blanks })}${shutNote(rows)}${blanks > 0 ? modelList(view) : null}${open || mixed ? limitRows(view, pool.uses) : null}`;
  const text = JSON.stringify({ candidates: parts.map((p) => p.ref), ...(pool.weights ? { weights: pool.weights } : {}), ...(pool.agents ? { agents: pool.agents } : {}) });
  return card("Change it", html`${poolForm(body, { label: "Preview the change", more: html`${open ? null : ui.btn({ label: "Add or take out a model", href: `${poolHref(pool, { change: "models" })}#p-wpl-change`, kind: "sm", icon: "plus" })}${cancel(pool)}` })}${fold("Copy as text", html`<div class="cmd"><code>${text}</code><button class="btn btn--sm" type="button" data-copy hidden>Copy the pool</button></div>`)}${note("Every automation that draws from it follows from its next run. Only a person changes a pool.")}`);
}

/**
 * The weights of a shared pool, changed from the page of one automation that draws from it (issue #1710): one form with two ends, a copy for this one alone
 * (`own`), or the pool itself for all of them (`change`). What only one of the two sends stands under its name (`data-for-op`).
 */
export function poolWeights(view, pool, { index, pageDigest, back }) {
  const { mix, rows, parts } = rowsOf(view, pool), all = pool.uses.length, whole = `${poolHref(pool, { change: "models" })}#p-wpl-change`;
  const only = (op, fields) => fields.map(([name, value, type]) => html`<input type="hidden" name="${name}" value="${value}" data-for-op="${op}"${type === undefined ? null : html` data-type="${type}"`}>`);
  const end = (op, label, kind, icon) => html`<button class="btn btn--sm${kind}" type="submit" name="op" value="${op}" data-needs-js>${ui.icon(icon, { size: "sm" })}${label}</button>`;
  // A pool with plans and keys in it asks a limit of each that has none: the pool's own page asks them all, so the change for all is made there.
  const asks = mixes(view, parts) && pool.uses.some((use) => use.limited === false && use.index !== index);
  const forAll = all < 2 ? null : asks || typeof pool.digest !== "string" ? ui.btn({ label: `Change it for all ${all}`, href: `${poolHref(pool, { change: "weights" })}#p-wpl-change`, kind: "sm" }) : end("change", `Change it for all ${all}`, "", "eye");
  return html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${mixChange(mix, poolTitleOf(pool.name), { plans: planProviders(view) })}${only("own", [["index", String(index), "int"], ["pageDigest", pageDigest]])}${typeof pool.digest === "string" ? only("change", [["scope", pool.scope], ["name", pool.name], ["expected", pool.digest]]) : null}${modelRows(rows)}${shutNote(rows)}${mixes(view, parts) ? limitRows(view, pool.uses.filter((use) => use.index === index && use.part === "work")) : null}<div class="tk__acts">${end("own", "Change it only here", " btn--primary", "eye")}${forAll}${ui.btn({ label: "Add or take out a model", href: whole, kind: "sm", icon: "plus" })}${ui.btn({ label: "Leave it", href: back, kind: ["sm", "ghost"] })}</div></form>${note("Only here makes a copy that belongs to this automation. Runs that started keep their model. pi can suggest it, and only a person changes it.")}`;
}

/** One automation leaves the shared pool with a copy of its own: `?copy=<its row>`, where pi's advice opens it without the model that does worse there. */
export function poolCopy(view) {
  const pool = poolOf(view), index = Number(view.query?.copy);
  if (isNew(view) || pool === null || view.query?.copy === undefined || !editOffered(view)) return html``;
  const use = pool.uses.find((one) => one.index === index && one.part === "work"), row = use === undefined ? undefined : rowOf(modelsOf(view), pool, use);
  if (typeof row?.pageDigest !== "string") return card("Only for one automation", say("That automation's work does not draw from this pool."));
  const advised = view.query?.advice ? adviceOf(view, "shared-own", pool) : null, without = advised?.index === index ? advised.without : null;
  const { rows, mix } = rowsOf(view, pool, { without }), name = poolName(view, index);
  return card(`A ${poolTitleOf(pool.name)} of its own for ${name}`, html`${poolForm(html`${mixChange([...mix, ...spare(BLANKS.change)], `${name}'s own pool`, { plans: planProviders(view) })}${hiddenField("op", "own")}${hiddenField("index", String(index), "int")}${hiddenField("pageDigest", row.pageDigest)}${modelRows(rows, { open: true, blanks: BLANKS.change })}${shutNote(rows)}${modelList(view)}${limitRows(view, [use])}`, { label: "Preview the copy", more: cancel(pool) })}${note(`Later changes of ${poolTitleOf(pool.name)} do not reach it, and the others keep this one.`)}`);
}

export function poolUse(view) {
  const pool = poolOf(view);
  if (isNew(view) || pool === null || view.query?.use !== "1" || !editOffered(view)) return html``;
  const uses = new Set(pool.uses.filter((u) => u.part === "work").map((u) => u.index));
  const rows = list(view.data?.snapshot?.triggers?.triggers).filter((t) => t.runKind !== "command" && !uses.has(t.index));
  const shown = rows.slice(0, 12), now = (t) => (t.modelPool ? `draws from ${poolTitleOf(t.modelPool.name)}` : t.modelSelection ? "a pool of its own" : t.modelRole ? `the role ${t.modelRole}` : t.model ?? "the deployment's model");
  return card("Use it in another", html`${rows.length === 0 ? say("Every automation that runs a model draws from it already.") : ui.lineList(shown.map((t) => ({ mark: "bolt", title: poolName(view, t.index), small: now(t), href: `${hrefOf("trigger-edit", { index: t.index, pool: pool.name })}#p-wae-pool` })), { say: true })}${rows.length > shown.length ? note(html`${rows.length - shown.length} more on <a class="link" href="${hrefOf("automation")}">Automations</a>.`) : null}${note("It opens the automation's Edit tab with this pool filled in.")}`);
}

/** Whether a draw could meet a plan and a key, as far as this page knows: with the logins unread, two providers could. */
export const mixes = (view, parts) => new Set(parts.map((p) => p.kind)).size > 1 || (modelsOf(view).subscriptionAuth?.state !== "ready" && new Set(parts.map((p) => p.ref.split("/")[0])).size > 1);
/** A project's version taken away: its automations draw from the common pool after that, which may mix plans and keys where this one did not. */
const takeAway = (view, pool, common, button) => html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${[["op", "delete"], ["scope", pool.scope], ["name", pool.name], ["expected", pool.digest]].map(([k, v]) => hiddenField(k, v))}${mixes(view, partsOf(modelsOf(view), common)) ? limitRows(view, pool.uses) : null}${acts(button)}</form>`;

export function poolVersions(view) {
  const pool = poolOf(view);
  if (isNew(view) || pool === null || view.query?.versions !== "1") return html``;
  const m = modelsOf(view), all = versionsOf(view, pool.name), title = poolTitleOf(pool.name), offered = editOffered(view);
  const free = list(m.scopes).filter((scope) => !all.some((p) => p.scope === scope));
  const lines = ui.lineList(all.map((p) => ({ mark: "folder", title: p.scope === "default" ? "Every project" : p.scope, small: p.uses.length === 0 ? "not used" : plural(p.uses.length, "automation"), href: poolHref(p), end: mixLine(partsOf(m, p)) })), { say: true });
  const make = offered && free.length > 0 ? html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${hiddenField("op", "new")}${hiddenField("name", pool.name)}${pool.candidates.map((c) => html`<input type="hidden" data-pool-row="${c.ref}"${pool.agents?.[c.ref] === undefined ? null : html` data-pool-agents="${JSON.stringify(pool.agents[c.ref])}"`} value="${modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, c.ref)}">`)}${field("A version for", pick("scope", free.map((scope) => [scope, scope === "default" ? "Every project" : scope]), free[0]))}${mixes(view, partsOf(m, pool)) ? limitRows(view, pool.uses) : null}${acts(ui.btn({ type: "submit", kind: "sm", label: "Preview the version", icon: "eye", scripted: true }))}</form>` : null;
  const common = all.find((p) => p.scope === "default");
  const back = offered && pool.scope !== "default" && common !== undefined ? takeAway(view, pool, common, ui.btn({ type: "submit", kind: ["sm", "ghost"], label: `Let ${pool.scope} use the common one`, scripted: true })) : null;
  return card("A version for one project", html`${lines}${make}${back}${note(`A project's automations keep saying ${title}, and draw from their own version. It starts as a copy of this one.`)}`, { sub: title });
}

export function poolDelete(view) {
  const pool = poolOf(view);
  if (isNew(view) || pool === null || view.query?.remove !== "1" || !editOffered(view) || typeof pool.digest !== "string") return html``;
  const title = poolTitleOf(pool.name), hidden = [["op", "delete"], ["scope", pool.scope], ["name", pool.name], ["expected", pool.digest]];
  const common = pool.scope === "default" ? undefined : versionsOf(view, pool.name).find((p) => p.scope === "default");
  if (pool.uses.length > 0 && common !== undefined) return card(`Delete ${title}`, html`${say(`${pool.scope} draws from the common ${title} after that.`)}${takeAway(view, pool, common, ui.btn({ type: "submit", kind: ["sm", "danger"], label: `Delete ${title}`, scripted: true }))}${acts(cancel(pool))}`);
  if (pool.uses.length === 0) return card(`Delete ${title}`, html`${say("Nothing draws from it.")}${acts(ui.actForm({ action: "model-pool-edit", hidden, label: `Delete ${title}`, kind: ["sm", "danger"] }), cancel(pool))}`);
  const others = [...new Set(list(modelsOf(view).sharedPools).filter((p) => p.name !== pool.name && (p.scope === "default" || p.scope === pool.scope)).map((p) => p.name))].sort();
  const move = others.length === 0 ? null : html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${hidden.map(([k, v]) => hiddenField(k, v))}${field("Move them to", pick("to", others.map((name) => [name, poolTitleOf(name)]), others[0]))}${limitRows(view, pool.uses)}${acts(ui.btn({ type: "submit", kind: "sm", label: "Move them and delete it", scripted: true }))}</form>`;
  const reviews = pool.uses.some((use) => use.part === "review");
  return card(`Delete ${title}`, html`<p class="wf-say tone-attention">${ui.mark("fix")} <span><b>${title} can't be deleted yet.</b> ${said(pool.uses.slice(0, 4).map((use) => (use.part === "review" ? `the review of ${poolName(view, use.index)}` : poolName(view, use.index))))}${pool.uses.length > 4 ? ` and ${pool.uses.length - 4} more` : ""} ${pool.uses.length === 1 ? "draws" : "draw"} from it.</span></p>${move}${reviews ? note("A review has no pool of its own, so it can only move to another one.") : ui.actForm({ action: "model-pool-edit", hidden: [...hidden, ["ownCopies", "true", "json"]], label: "Give each its own copy", kind: ["sm", "ghost"] })}${acts(cancel(pool))}`);
}

// ---- a new pool -----------------------------------------------------------------------------------------------------------------------

export function poolNew(view) {
  if (!isNew(view)) return html``;
  if (!readyOf(view)) return card("Not read", say(MODELS_WORDS.unreadable));
  if (!editOffered(view)) return card("New pool", say(!canAct(view) ? "An operator makes a pool." : changesOffered(view) ? "The triggers file could not be read, so no pool can be made now." : noChangeText(view)));
  const m = modelsOf(view), q = view.query, from = q.from === undefined ? null : list(m.sharedPools).find((p) => p.name === q.from && p.scope === (q.fromScope ?? "default")) ?? null;
  const own = list(m.randomPools).filter((p) => !p.shared && typeof p.pageDigest === "string"), sharing = q.share === undefined ? null : own.find((p) => String(p.index) === q.share) ?? null;
  const href = (query) => `${hrefOf("model-pool", { new: "1", ...query })}#p-wpl-new`, pools = list(m.sharedPools);
  const starts = html`<p class="pk-l">Start from</p>${ui.seg([{ label: "Nothing", href: href({}), on: from === null && sharing === null }, ...(pools.length > 0 ? [{ label: "A copy of a pool", href: href({ from: (from ?? pools[0]).name, fromScope: (from ?? pools[0]).scope }), on: from !== null }] : []), ...(own.length > 0 ? [{ label: "An automation", href: href({ share: String((sharing ?? own[0]).index) }), on: sharing !== null }] : [])], { label: "Start from" })}`;
  const others = (items) => (items.length < 2 ? null : html`<nav class="gl-pick" aria-label="Which one">${items.map(([words, to, on]) => html`<a class="chip${on ? " chip--on" : ""}" href="${to}"${on ? html` aria-current="true"` : null}>${words}</a>`)}</nav>`);
  const which = from !== null ? others(pools.map((p) => [`${poolTitleOf(p.name)}${p.scope === "default" ? "" : ` of ${p.scope}`}`, href({ from: p.name, fromScope: p.scope }), p === from])) : sharing !== null ? others(own.map((p) => [poolName(view, p.index), href({ share: String(p.index) }), p === sharing])) : null;
  const scopes = [...new Set(["default", ...list(m.scopes)])].map((scope) => [scope, scope === "default" ? "Every project" : scope]);
  const about = html`<div class="pk-f">${field("Name", box("name", "", { placeholder: "heavy", maxlength: "32", spellcheck: "false" }), { hint: "Lowercase letters, digits, - and _" })}${field("For", pick("scope", scopes, "default"))}</div>`;
  if (sharing !== null) {
    const parts = partsOf(m, sharing);
    return card("New pool", html`${starts}${which}<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${about}${hiddenField("op", "share")}${hiddenField("index", String(sharing.index), "int")}${hiddenField("pageDigest", sharing.pageDigest)}<p class="pk-l">What it holds</p>${mixLine(parts)}${note(said(parts.map((p) => p.name)))}${mixes(view, parts) && sharing.limited === false ? limitRows(view, [{ index: sharing.index, part: "work", limited: false }]) : null}${acts(ui.btn({ type: "submit", kind: ["sm", "primary"], label: "Preview the pool", icon: "eye", scripted: true }))}</form>${note(`${poolName(view, sharing.index)} draws from it by its name from then on, and others can pick it.`)}`);
  }
  const base = from === null ? { rows: [], mix: [] } : rowsOf(view, from, { shares: false });
  const blanks = from === null ? BLANKS.new : BLANKS.change;
  return card("New pool", html`${starts}${which}${poolForm(html`${about}${hiddenField("op", "new")}${mixChange([...base.mix.map((p) => ({ ...p, today: 0 })), ...spare(blanks)], "The new pool", { today: false, plans: planProviders(view) })}${modelRows(base.rows, { open: from !== null, blanks })}${shutNote(base.rows)}${modelList(view)}`, { label: "Preview the pool" })}${note("Nothing uses it until an automation picks it.")}`);
}

export const POOL_PANELS = Object.freeze([["p-wpl-mix", poolMix], ["p-wpl-change", poolChange], ["p-wpl-copy", poolCopy], ["p-wpl-use", poolUse], ["p-wpl-project", poolVersions], ["p-wpl-delete", poolDelete], ["p-wpl-used", poolUsed], ["p-wpl-models", poolModels], ["p-wpl-tips", poolTipsPanel], ["p-wpl-rest", poolRest], ["p-wpl-new", poolNew]]);
export const POOL_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wpl-new", "p-wpl-mix", "p-wpl-change", "p-wpl-copy", "p-wpl-use", "p-wpl-project", "p-wpl-delete", "p-wpl-used", { cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wpl-models"] }, { cls: "wf-stack", items: ["p-wpl-tips"] }] }, "p-wpl-rest"] }]);
