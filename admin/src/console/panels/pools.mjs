/**
 * Spend, Models (issues #1683 and #1675, the WorkPools card): what needs a look, what pi suggests, every pool as a line with who draws now
 * and which automations use it, who does what, and what the plans and the key have left. The rest of it is one click away: Models in full
 * (`models.mjs`), Change models (`models-edit.mjs`) and the page of one pool (`pool.mjs`).
 *
 * A POOL IS A LINE, never a panel: a pool more is a line more. Past eight a line is one row, with the projects above the list.
 */
import { samePoolDraw } from "@edgehero/pi-dispatch/model-pools";
import { selfOf } from "../../doctor-view.mjs";
import { signInStands } from "../../sign-in-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { clockHtml } from "../when.mjs";
import { NO_PLAN_REPORTED, PLAN_MAY_BE_MISSING } from "../../pool-cost-words.mjs";
import { midSentence, mixLine, mixNow, mixParts, payerOf, poolTitleOf, shortOf, splitOf } from "../pool-mix.mjs";
import { canAct, changesOffered, noChangeText, plural, waitingFloor } from "./common.mjs";
import { modelsAgents } from "./model-agents.mjs";
import { CONFLICT_WORDS, MODELS_WORDS, comparisonDays, differsWhy, editHref, editOffered, list, modelsOf, modelsPlans, noneRuns, poolName, stopOf } from "./models.mjs";
import { loginsOf } from "./logins.mjs";
import { planWatch } from "./plan-watch.mjs";
import { agentsOffNote, plansPart } from "./plans-part.mjs";
import { waitsOf as signInWaitsOf } from "./sign-in-again.mjs";
import { signInHref, signInProblems } from "./sign-in-lines.mjs";
import { acts, card, field, note, pick, say, usd, wholeTime } from "./spend-parts.mjs";

/** More pools than this, and each is one row. */
export const POOL_LINES = 8;
const USERS_SHOWN = 2, ROWS_SHOWN = 6;
const readyOf = (view) => modelsOf(view).state !== "unreadable";
const commas = (items) => html`${items.map((item, i) => html`${i > 0 ? ", " : null}${item}`)}`;
export const poolHref = (pool, query = {}) => hrefOf("model-pool", { name: pool.name, scope: pool.scope, ...query });
export const scopeTag = (scope) => (scope === "default" ? "every project" : html`<span class="wf-ptag">${scope}</span> its own version`);
/** The parts of a pool's mix as this page read it: its state is left out where the cooldowns could not be read. */
export const partsOf = (m, pool) => mixParts(pool, { known: m.cooldownsUnread !== true });
/** Every pool a page lists: the shared ones, the most used first, then each automation's own. */
export function poolsOf(view) {
  const m = modelsOf(view);
  const shared = list(m.sharedPools).map((p) => ({ ...p, shared: true })).sort((a, b) => (a.name === b.name ? (a.scope === "default" ? -1 : b.scope === "default" ? 1 : a.scope.localeCompare(b.scope)) : usesOf(m, b.name) - usesOf(m, a.name) || a.name.localeCompare(b.name)));
  return [...shared, ...list(m.randomPools).filter((p) => !p.shared).map((p) => ({ ...p, shared: false }))];
}
const usesOf = (m, name) => Math.max(...list(m.sharedPools).filter((p) => p.name === name).map((p) => p.uses.length));
/** What a pool is called on a page: its own name, or of a pool of one automation that automation's. */
export const poolTitle = (view, pool) => (pool.shared === false || pool.name === undefined ? poolName(view, pool.index) : poolTitleOf(pool.name));
/** "75% on plans, 25% on OpenRouter", as it draws now, or as it was set where that is not known. */
export function splitWords(parts) {
  const known = parts.every((p) => p.now !== null), { none, plan, paid } = splitOf(parts, known ? "now" : "set");
  if (none) return null;
  return html`${plan > 0 ? html`<b>${plan}%</b> on plans` : null}${plan > 0 && paid > 0 ? ", " : null}${paid > 0 ? html`<b>${paid}%</b> on ${payerOf(parts)}` : null}`;
}
/** Which of a pool's models nobody knows the payer of, or whether a login may run them, since the groups of logins could not be read: its jobs may be refused for it. */
const payerWords = (parts) => {
  const names = (flag) => parts.filter((p) => p[flag]).map((p) => p.name), [payer, login] = [names("payerUnread"), names("loginUnread")];
  const said = [...(payer.length > 0 ? [`who pays for ${commasText(payer)}`] : []), ...(login.length > 0 ? [`whether ${commasText(login)} can run`] : [])].join(", and ");
  return said === "" ? null : `${said.charAt(0).toUpperCase()}${said.slice(1)} is not known, since the groups of logins could not be read.`;
};
/** Which models are left out now, or when the first is back where all are. */
function outWords(m, pool, parts) {
  const unread = payerWords(parts), out = leftWords(m, pool, parts);
  return unread === null ? out : out === null ? unread : html`${out} ${unread}`;
}
function leftWords(m, pool, parts) {
  if (parts.some((p) => p.now === null)) return "Who draws now is not known, since the cooldowns could not be read.";
  const gone = parts.filter((p) => p.now === 0);
  if (gone.length === 0) return null;
  if (gone.length < parts.length) return gone.length === 1 ? `${gone[0].name} is left out.` : `${gone.length} models are left out.`;
  const back = list(pool.candidates).map((c) => c.stoppedUntil).filter(Number.isSafeInteger);
  return html`None of its models can run now${back.length > 0 ? html`; the first is back ${clockHtml(Math.min(...back), m.now ?? null)}` : null}, ${noneRuns(pool.candidates, pool.differs)}.`;
}
/** Who draws from a pool: the count, and the first of their names. A review is said as one. */
export function usersOf(view, pool) {
  if (pool.shared === false) return { n: "1 automation", who: "its own pool" };
  const uses = pool.uses, reviews = uses.filter((u) => u.part === "review").length;
  if (uses.length === 0) return { n: "Not used", who: "no automation picked it yet" };
  const names = [...new Set(uses.map((u) => poolName(view, u.index)))], more = names.length - USERS_SHOWN;
  const n = reviews === uses.length ? plural(reviews, "review") : reviews === 0 ? plural(uses.length, "automation") : `${plural(uses.length - reviews, "automation")}, ${plural(reviews, "review")}`;
  return { n, who: `${reviews === uses.length ? "of " : ""}${names.slice(0, USERS_SHOWN).join(", ")}${more > 0 ? `, ${more} more` : ""}` };
}
const lineHref = (pool) => (pool.shared === false ? `${hrefOf("trigger-edit", { index: pool.index })}#wae-draws` : poolHref(pool));

// ---- the pools -------------------------------------------------------------------------------------------------------------------

export function poolLine(view, m, pool) {
  const parts = partsOf(m, pool), title = poolTitle(view, pool), split = splitWords(parts), { n, who } = usersOf(view, pool);
  return html`<li><a href="${lineHref(pool)}"><span class="pl__n"><b>${title}</b><small>${pool.shared === false ? "one automation" : scopeTag(pool.scope)}</small></span><span class="pl__m">${mixNow(parts, title)}<small>${split}${split === null ? null : ". "}${outWords(m, pool, parts)}${pool.differs ? ` It differs by automation, ${differsWhy(pool)}.` : null}</small></span><span class="pl__u"><b>${n}</b><small>${who}</small></span></a></li>`;
}
function poolRow(view, m, pool) {
  const parts = partsOf(m, pool);
  return html`<li><a href="${lineHref(pool)}">${ui.icon("layers", { size: "sm" })}<span>${poolTitle(view, pool)}<small>${pool.shared === false ? "one automation" : scopeTag(pool.scope)}</small></span>${mixLine(parts)}<small class="pk-n">${pool.shared === false ? "its own" : pool.uses.length === 0 ? "not used" : `${pool.uses.length} use${pool.uses.length === 1 ? "s" : ""} it`}</small></a></li>`;
}
/** The filters past eight pools: all, those of every project, each project's, those nothing uses, and those of one automation. */
const FILTERS = Object.freeze({ all: () => true, every: (p) => p.shared && p.scope === "default", unused: (p) => p.shared && p.uses.length === 0, own: (p) => !p.shared });
const filterOf = (view) => view.query?.show ?? "all";
const shownBy = (key) => FILTERS[key] ?? ((p) => p.shared && p.scope === key);
/** Where an operator would have been offered a change, and this read of the deployment allows none: said once. */
export const noChangeHere = (view) => (canAct(view) && !changesOffered(view) ? note(noChangeText(view)) : null);
export function poolsList(view) {
  const m = modelsOf(view);
  if (!readyOf(view)) return card("Not read", html`${say(m.configProblem ? MODELS_WORDS.fileProblem(m.configProblem) : MODELS_WORDS.unreadable)}${noChangeHere(view)}`);
  const pools = poolsOf(view), offered = editOffered(view);
  const end = offered ? ui.btn({ label: "New pool", href: `${hrefOf("model-pool", { new: "1" })}#p-wpl-new`, kind: "sm", icon: "plus" }) : null;
  const help = { what: "Pool", body: html`<p><b>What a pool is.</b> A few models under one name. Each run draws one by chance when it starts, by the shares you set.</p><p><b>Who can use it.</b> Any number of automations. Change it once, and all of them follow from their next run.</p><p><b>What a run may cost.</b> Set on each automation, never on the pool.</p><p><b>A version for one project.</b> It has the same name, and only that project draws from it.</p>`, docs: "docs/model-pools.md#a-pool-in-the-file" };
  const known = m.cooldownsUnread !== true;
  if (pools.length === 0) return card("Pools", html`${say("No pool yet. A pool is a few models under one name, and each run draws one of them.")}${offered ? null : canAct(view) ? noChangeHere(view) : note("An operator makes one.")}`, { end, help });
  if (pools.length <= POOL_LINES) return card("Pools", html`<ul class="pl">${pools.map((pool) => poolLine(view, m, pool))}</ul>${noChangeHere(view)}`, { sub: known ? "who draws now" : "as you set them", end, help });
  const scopes = [...new Set(pools.filter((p) => p.shared && p.scope !== "default").map((p) => p.scope))].sort();
  const chips = [["all", `All ${pools.length}`], ["every", "Every project"], ...scopes.map((s) => [s, s]), ["unused", "Not used"], ["own", "One automation"]].filter(([key]) => pools.some(shownBy(key)));
  const at = chips.some(([key]) => key === filterOf(view)) ? filterOf(view) : "all", shown = pools.filter(shownBy(at));
  const [first, rest] = [shown.slice(0, ROWS_SHOWN), shown.slice(ROWS_SHOWN)];
  return card("Pools", html`<nav class="gl-pick" aria-label="Show">${chips.map(([key, words]) => html`<a class="chip${key === at ? " chip--on" : ""}" href="${hrefOf("models", key === "all" ? {} : { show: key })}#p-wpls-pools"${key === at ? html` aria-current="page"` : null}>${words}</a>`)}</nav><ul class="cl cl--say">${first.map((pool) => poolRow(view, m, pool))}</ul>${rest.length === 0 ? null : html`<details class="wf-fold"><summary>${ui.icon("chev-r", { size: "sm" })}<b>${rest.length} more</b></summary><ul class="cl cl--say">${rest.map((pool) => poolRow(view, m, pool))}</ul></details>`}`, { end, help });
}

// ---- what needs a look ------------------------------------------------------------------------------------------------------------

const SIGN_IN = /signing in|signed out|sign-in|Signed out|disconnected/i;
/** One line of the calm lists: a mark, a title, what it means, and the one button that opens the way out. */
const lookLine = ({ glyph, href, title, words, button = null, act = null }) => ({ mark: glyph, title, small: words, href, button: button === null ? act : ui.btn({ label: button.label, href: button.href ?? href, kind: "sm" }) });
const waitsOf = (m) => list(m.waiting).length;
export function poolsLook(view) {
  const m = modelsOf(view);
  if (!readyOf(view)) return html``;
  const items = [], can = changesOffered(view), pools = poolsOf(view), title = (pool) => poolTitle(view, pool);
  const waits = m.waitingUnread === true ? 0 : waitsOf(m), waiting = waits === 0 ? "" : `, and ${m.waitingIncomplete ? "at least " : ""}${plural(waits, "job")} wait${waits === 1 ? "s" : ""}`;
  // A stop of the same payer is one line: a plan that needs signing in takes each of its models out of every pool.
  const stops = new Map(), stopped = [];
  for (const pool of pools) for (const c of list(pool.candidates)) {
    const stop = stopOf(c);
    if (stop === null) continue;
    const byPlan = SIGN_IN.test(stop) || /^plan/.test(c.stoppedCode ?? ""), key = `${byPlan ? c.planOrKey : c.ref}\n${stop}`;
    const row = stops.get(key) ?? { stop, on: byPlan ? c.planOrKey : null, ref: c.ref, until: c.stoppedUntil ?? null, logins: new Set(), pools: new Map() };
    row.pools.set(title(pool), pool);
    if (SIGN_IN.test(stop)) stopped.push(c);
    for (const l of list(c.logins)) row.logins.add(l?.id);
    stops.set(key, row);
  }
  // The one login a line is about opens its own steps; more of them, or a reader who has no steps, the page with every login.
  const plans = loginsOf(view), signInOf = (row) => { const out = plans.logins.filter((l) => row.logins.has(l.id) && signInStands(l, view.now)?.kind === "out"); return can && !plans.agent && out.length === 1 ? signInHref(out[0]) : hrefOf("connections-sign-in"); };
  const stopText = (row) => { const stop = row.on === null ? row.stop : row.stop.replace(/^plan /, ""); return `${row.on ?? shortOf([row.ref])(row.ref)}${row.on === null ? ": " : " "}${midSentence(stop)}`; };
  const names = (row) => { const all = [...row.pools.keys()]; return all.length > 3 ? `${all.slice(0, 3).join(", ")} and ${all.length - 3} more` : all.length === 1 ? all[0] : `${all.slice(0, -1).join(", ")} and ${all.at(-1)}`; };
  for (const b of list(m.banners)) {
    if (b.kind === "role-conflict") {
      const pool = b.reason === "model-pool-unknown";
      items.push({ glyph: ui.mark("fix"), title: pool ? `${poolName(view, b.index)} asks for a pool that is not there` : `${Number.isInteger(b.index) ? poolName(view, b.index) : "An automation"}: its models do not add up`, words: pool ? "It starts nothing there, and nothing is spent." : CONFLICT_WORDS[b.reason] ?? "Its runs are refused until its models are on its allowed list.", href: hrefOf("trigger-edit", { index: b.index }), button: can ? { label: pool ? "Choose a pool" : "Change it" } : null });
    }
    if (["catalog-unavailable", "cooldowns-unavailable", "radius-cost-cap"].includes(b.kind)) items.push({ glyph: ui.mark("fix"), title: b.kind === "catalog-unavailable" ? "The model list does not load" : b.kind === "cooldowns-unavailable" ? "Cooldowns could not be read" : "A run with a limit on a provider without prices", words: b.kind === "catalog-unavailable" ? "Which models have a price is not known." : b.kind === "cooldowns-unavailable" ? "Who draws now is not known." : "Nothing can hold it to its dollars, so it does not start.", href: `${hrefOf("models-all")}#p-wm2-states` });
  }
  // Issue #1868: the groups hold which logins may pay. Until they can be read, nobody knows it of a model that a pool's work may only use some logins for.
  const unpaid = pools.filter((pool) => list(pool.candidates).some((c) => c.payerUnread === true)), unsure = unpaid.length > 0 ? unpaid : pools.filter((pool) => list(pool.candidates).some((c) => c.loginUnread === true));
  if (unsure.length > 0) items.push({ glyph: ui.mark("fix"), title: "The groups of logins could not be read", words: `${unpaid.length > 0 ? "Who pays is not known for" : "Whether a login may run them is not known of"} some of ${commasText(unsure.length > 3 ? [...unsure.slice(0, 2).map(title), `${unsure.length - 2} more`] : unsure.map(title))}. Put the groups right in the triggers file.`, href: `${hrefOf("connections-subscriptions")}#p-wlgc-groups` });
  for (const row of [...stops.values()].sort((a, b) => b.pools.size - a.pools.size)) {
    const login = SIGN_IN.test(row.stop);
    items.push({ glyph: login ? ui.mark("fix") : ui.icon("clock", { size: "sm" }), title: html`${stopText(row)}${Number.isSafeInteger(row.until) ? html` until ${clockHtml(row.until, m.now ?? null)}` : null}`, words: `${names(row)} ${row.pools.size === 1 ? "leaves" : "each leave"} ${row.on ? "a model" : "it"} out${waiting}.`, href: login ? signInOf(row) : `${hrefOf("models-all")}#p-wm2-cool`, button: login && can ? { label: "Sign in" } : null });
  }
  // Issue #1756: a login that ends soon, and one that is out and no line above speaks for: no pool draws on it, or its pools go on with another.
  const said = (it) => it.kind !== "subscription-ends" && stopped.some((c) => (it.id !== null && list(c.logins).some((l) => typeof l?.id === "string") ? c.logins.some((l) => l.id === it.id) : String(c.ref).split("/")[0] === it.provider));
  for (const it of signInProblems(view, [], signInWaitsOf(view, plans)).filter((one) => !said(one))) items.push({ signIn: true, glyph: it.mark, title: it.title, words: it.small, href: it.rowHref, act: it.acts });
  for (const p of list(m.proposals).filter((one) => one.kind === "retirement" && !one.stale && !roleMoved(view, one))) {
    const there = roleThere(view, p);
    items.push({ retires: true, glyph: ui.icon("info", { size: "sm" }), title: `${shortOf([p.model])(p.model)} retires`, words: `The role ${p.role}${p.scope === "default" || !p.scope ? "" : ` in ${p.scope}`} ${there === null ? "uses it" : `used it on ${there} when doctor last ran there`}.${p.candidate ? ` ${p.candidate} is newer.` : ""}`, href: there === null ? `${editHref({ role: p.role, scope: p.scope ?? "default", ...(p.candidate ? { replace: p.candidate } : {}) })}#p-wmec-role` : `${hrefOf("models-edit")}#p-wmec-try`, button: can && there === null ? { label: p.candidate ? "Replace it" : "Change the role" } : null });
  }
  // Issue #1746: a plan its provider may stop, with what has no other model.
  for (const row of planWatch(view).filter((one) => one.kind === "plan-ends")) items.push({ retires: true, glyph: ui.icon("flag", { size: "sm" }), title: row.title, words: row.small, href: row.href, button: { label: "See what uses it", href: `${hrefOf("models-all")}#p-wm2-pools` } });
  if (items.length === 0) return card("Needs a look", say(waits > 0 ? html`Every model of every pool can run now. ${plural(waits, "job")} wait on a model.` : list(m.sharedPools).length + list(m.randomPools).length === 0 ? "Nothing now." : "Nothing now. Every pool can draw all of its models."));
  const shown = items.slice(0, 3), left = items.slice(3);
  // Models in full names no model that retires: Change models does.
  const inFull = [left.some((x) => !x.retires && !x.signIn) ? html`<a class="link" href="${hrefOf("models-all")}#p-wm2-states">Models in full</a>` : null, left.some((x) => x.signIn) ? html`<a class="link" href="${hrefOf("connections-sign-in")}">Signing in again</a>` : null, left.some((x) => x.retires) ? html`<a class="link" href="${hrefOf("models-edit")}">Change models</a>` : null].filter(Boolean);
  return card("Needs a look", html`<div data-ask>${ui.lineList(shown.map(lookLine), { say: true })}</div>${left.length > 0 ? note(html`${left.length} more in ${inFull.map((link, i) => html`${i === 0 ? null : i === inFull.length - 1 ? " and " : ", "}${link}`)}.`) : null}`);
}

/**
 * Whether the role is on another model here than doctor said, or is not here at all. Doctor reads the triggers file of the machine it runs on.
 * So on the console's own machine the change was made since, and what doctor said is done (`roleMoved`); on another one the two files differ,
 * and there the role used the model when doctor ran (`roleThere`: that machine's name, else null). A reader who is not told which machine is
 * the console's own, as an agent is not, gets that same line of every machine: it says no more than doctor did.
 */
function roleDiffers(m, p) {
  if (!Array.isArray(m.roles) || typeof p.model !== "string" || typeof p.role !== "string" || !["retirement", "newer-sibling"].includes(p.kind)) return false;
  const r = m.roles.find((one) => one.role === p.role && one.scope === (p.scope ?? "default"));
  return r === undefined || r.model !== p.model;
}
const isOwn = (view, p) => { const self = selfOf(view.data?.snapshot); return self !== null && p.host === self; };
export function roleMoved(view, p) { return isOwn(view, p) && roleDiffers(modelsOf(view), p); }
export function roleThere(view, p) { return !isOwn(view, p) && p.host && roleDiffers(modelsOf(view), p) ? p.host : null; }

// ---- what pi suggests ---------------------------------------------------------------------------------------------------------------

const at = (p) => `merged ${p.pulls.merged} of ${p.pulls.decided}`;
/** The pools of two automations that are the same, model for model and weight for weight: one shared pool would do. */
export function twinPools(view) {
  const drawn = (p) => ({ candidates: list(p.candidates).map((c) => c.ref), weights: p.weights ?? undefined, agents: p.agents }), alike = [];
  for (const pool of poolsOf(view).filter((p) => !p.shared && p.weights !== undefined)) { const group = alike.find(([first]) => samePoolDraw(drawn(first), drawn(pool))); if (group === undefined) alike.push([pool]); else group.push(pool); }
  return alike.filter((pools) => pools.length > 1);
}
/** Everything pi suggests about pools, as lines: from the comparison, and from what the file holds twice. `only` keeps one pool's. */
export function poolTips(view, only = null) {
  const m = modelsOf(view), c = m.comparison ?? null, can = editOffered(view), out = [];
  const name = (a) => shortOf([a.from?.ref ?? a.from, a.to?.ref ?? a.to]);
  for (const a of c === null ? [] : list(c.advice)) {
    if (!a.from?.pulls || !a.to?.pulls) continue;
    const short = name(a), pool = a.shared ?? null, days = { days: String(c.days), ...(can ? { advice: a.digest } : {}) };
    if (only !== null && !(pool !== null && pool.name === only.name && pool.scope === only.scope)) continue;
    const spent = a.from.pulls.paidPerMergedMicros > 0 ? `, at ${usd(a.from.pulls.paidPerMergedMicros)} each` : "";
    if (a.kind === "shared-own") out.push({ title: `Give ${poolName(view, a.index)} a ${poolTitleOf(pool.name)} of its own${only === null ? "" : `, without ${short(a.without)}`}`, words: `${short(a.without)} ${at(a.from)} there${spent}. The ${a.others.models === 1 ? "other one" : `other ${a.others.models}`} merged ${a.others.merged} of ${a.others.decided}.${only !== null && a.uses > 1 ? ` The ${a.uses === 2 ? "other automation keeps" : `other ${a.uses - 1} automations keep`} this one.` : ""}`, href: `${poolHref(pool, { copy: String(a.index), ...days })}#p-wpl-copy`, button: can ? { label: "Open the copy" } : null });
    else if (a.kind === "shared-change") out.push({ title: `Draw ${short(a.from.ref)} less in ${poolTitleOf(pool.name)}`, words: `For ${poolName(view, a.index)} it ${at(a.from)}${spent}, and ${short(a.to.ref)} ${at(a.to)}.${a.able > 1 ? ` It does worse for all ${a.able} automations that have enough results.` : ""}`, href: `${poolHref(pool, days)}#p-wpl-change`, button: can ? { label: "Open the change" } : null });
    else if (a.kind === "pool") out.push({ title: `Draw ${short(a.from.ref)} less for ${poolName(view, a.index)}`, words: `It ${at(a.from)}${spent}, and ${short(a.to.ref)} ${at(a.to)}.`, href: `${editHref({ pool: String(a.index), ...days })}#p-wmec-weights`, button: can ? { label: "Open the change" } : null });
    else if (a.kind === "role") out.push({ title: `Use ${short(a.to.ref)} for the role ${a.role}${a.scope === "default" ? "" : ` in ${a.scope}`}`, words: `With the skill ${a.flow} it ${at(a.to)}, and ${short(a.from.ref)} ${at(a.from)}. These runs were not handed out by chance.`, href: `${editHref({ role: a.role, scope: a.scope, ...days })}#p-wmec-role`, button: can ? { label: "Open the change" } : null });
  }
  if (only === null) for (const pools of twinPools(view)) out.push({ title: `Share the pool of ${poolName(view, pools[0].index)}`, words: `${commasText(pools.slice(1).map((p) => poolName(view, p.index)))} ${pools.length === 2 ? "has" : "have"} the same one. Under one name, one change reaches both.`.replace("reaches both", pools.length > 2 ? "reaches all" : "reaches both"), href: `${hrefOf("model-pool", { new: "1", share: String(pools[0].index) })}#p-wpl-new`, button: can ? { label: "Open the change" } : null });
  return out;
}
const commasText = (items) => (items.length > 1 ? `${items.slice(0, -1).join(", ")} and ${items.at(-1)}` : items[0]);
export const tipLines = (tips) => html`<div data-ask>${ui.lineList(tips.map((tip) => lookLine({ ...tip, glyph: "spend" })), { say: true })}</div>`;
export function poolsTips(view) {
  if (!readyOf(view)) return html``;
  const tips = poolTips(view), c = modelsOf(view).comparison ?? null;
  const why = c === null || c.unreadRuns === true || c.state !== "ready" ? "What the models delivered is not known here, so pi suggests nothing from it." : c.costsUncertain === true ? "What some merged ones cost is not known for certain, so pi suggests nothing on those models." : `Nothing now: no model beats another by enough in ${c.days} days.`;
  // An agent's copy has the advice without its numbers, and only a person takes it.
  const kept = tips.length === 0 && c?.state === "ready" && list(c.advice).length > 0;
  return card("pi suggests", kept ? say(`${plural(c.advice.length, "change")}, with ${c.advice.length === 1 ? "its" : "their"} numbers on this page for an operator.`) : tips.length === 0 ? say(why) : html`${tipLines(tips.slice(0, 3))}${tips.length > 3 ? note(html`${tips.length - 3} more in <a class="link" href="${hrefOf("models-all")}#p-wm2-advice">Models in full</a>.`) : null}`);
}

// ---- who does what, and the plans ---------------------------------------------------------------------------------------------------

export function poolsRoles(view) {
  if (!readyOf(view)) return html``;
  const m = modelsOf(view), roles = list(m.roles), rows = list(view.data?.snapshot?.triggers?.triggers);
  const refs = (r) => [r.model, ...list(r.candidates).slice(1).map((c) => c.ref ?? c), ...list(r.fallbackModels).map((c) => c.ref ?? c)];
  const lines = roles.map((r) => { const name = shortOf(refs(r)), users = [...new Set(list(r.triggers).map((t) => poolName(view, t.index)))]; return { mark: "flag", title: html`${r.role}${r.scope === "default" ? null : html` <span class="wf-ptag">${r.scope}</span>`}`, small: refs(r).map(name).join(", then "), href: `${editHref({ role: r.role, scope: r.scope })}#p-wmec-role`, end: html`<small>${users.length === 0 ? "no automation" : plural(users.length, "automation")}</small>` }; });
  // An automation on one model of its own: no pool, no role.
  const single = rows.filter((t) => t.runKind !== "command" && typeof t.model === "string" && !t.model.startsWith("role:") && !t.modelSelection);
  for (const t of single) lines.push({ mark: "bolt", title: poolName(view, t.index), small: shortOf([t.model])(t.model), href: hrefOf("trigger", { index: t.index }), end: html`<small>no pool</small>` });
  const end = html`<a class="link" href="${editHref(roles.length === 0 ? { add: "1" } : null)}#p-wmec-role">${editOffered(view) ? "Change" : "Look"}</a>`;
  const shown = lines.slice(0, 5);
  return card("Who does what", lines.length === 0 ? say("No role is set, and no automation names one model.") : html`${ui.lineList(shown, { say: true })}${lines.length > shown.length ? note(html`${lines.length - shown.length} more in <a class="link" href="${hrefOf("models-all")}#p-wm2-roles">Models in full</a>.`) : null}`, { end });
}
/** `p-wpls-plans`: how full each plan is, in two columns, and a key's budget in dollars. */
export function poolsPlans(view) {
  if (!readyOf(view)) return html``;
  const title = "How full each plan is", end = html`<a class="link" href="${hrefOf("connections")}">Connections</a>`;
  const plans = plansPart(view, { keys: list(modelsOf(view).keyReads) });
  if (plans === null) return card(title, say("What the plans have left could not be read."), { end });
  return card(title, html`${!plans.bare ? null : say(plans.none === null ? "No plan is signed in, and no key has a budget to read." : plans.none === NO_PLAN_REPORTED ? `${plans.none} No key has a budget to read.` : plans.none)}${plans.list}${agentsOffNote(view)}${plans.partial ? note(PLAN_MAY_BE_MISSING) : null}`, { end });
}

/** The ways to what is not on the page, each one click. */
export function poolsRest(view) {
  if (!readyOf(view)) return html``;
  const m = modelsOf(view), full = (id) => `${hrefOf("models-all")}#${id}`, own = poolsOf(view).filter((p) => !p.shared).length;
  const ways = [["bolt", "Pools of one automation", String(own), full("p-wm2-pools")], ["layers", "Every model", String(list(m.models).length), full("p-wm2-use")], ["pie", "Compare in full", "first pass, sent back, time", full("p-wm2-compare")], ["play", "Try a model first", "it replays runs you kept", `${editHref()}#p-wmec-try`], ["shield", "Check the models", "one small paid call to each", full("p-wm2-pools")], ["clock", "Models that retire", "what doctor asks the providers", `${editHref()}#p-wmec-watch`], ["clock", "What cools down and waits", String(list(m.cooldowns).length + waitsOf(m)), full("p-wm2-cool")], ["key", "Plans and the key in full", "included credit too", full("p-wm2-plans")]];
  return card(ui.REST_TITLE, ui.ways(ways.map(([icon, title, small, href]) => ({ icon, title, small, href }))));
}

export const POOLS_PANELS = Object.freeze([["p-wpls-look", poolsLook], ["p-wpls-tips", poolsTips], ["p-wpls-pools", poolsList], ["p-wpls-roles", poolsRoles], ["p-wpls-plans", poolsPlans], ["p-wpls-agents", modelsAgents], ["p-wpls-rest", poolsRest]]);
export const POOLS_LAYOUT = Object.freeze([{ cls: "calm", items: [{ cls: "wf-cols wf-cols--even", items: [{ cls: "wf-stack", items: ["p-wpls-look"] }, { cls: "wf-stack", items: ["p-wpls-tips"] }] }, "p-wpls-pools", "p-wpls-plans", "p-wpls-agents", "p-wpls-roles", "p-wpls-rest"] }]);
