/**
 * A shared model pool on an automation (issue #1683, the WorkPoolPick card): where its model comes from, a pool for its review, and sharing a
 * pool of its own, on its Edit tab.
 *
 * An automation is where a person chooses, and where a shared pool can surprise: a change made here reaches others. So this page never
 * changes one itself. It says who else draws from it, and leads to the pool for a change for all, or to a copy for this one alone.
 */
import { formatMicros, optionalUsdMicros } from "@edgehero/pi-dispatch/money";
import { isNoLimit } from "@edgehero/pi-dispatch/no-limit";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { mixLine, poolTitleOf } from "../pool-mix.mjs";
import { automationPickHref, namedParts, reviewOfRow, rowPoolTitle } from "../pool-named.mjs";
import { automationOf } from "./automation-page.mjs";
import { canAct, changesOffered, plural } from "./common.mjs";
import { limitRows, mixes } from "./pool.mjs";
import { partsOf, poolHref } from "./pools.mjs";
import { acts, card, field, note, say } from "./spend-parts.mjs";

const list = (v) => (Array.isArray(v) ? v : []);
const said = (names) => (names.length < 2 ? names[0] ?? "" : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** The pools an automation can take: one line for each name, the version its project has where the row says the project. */
export function poolsFor(view, t) {
  const m = view.data?.models ?? {}, all = list(m.sharedPools);
  const project = view.query?.project ?? null, scope = typeof t?.modelPool?.scope === "string" ? t.modelPool.scope : null;
  return [...new Set(all.map((p) => p.name))].map((name) => {
    const named = all.filter((p) => p.name === name);
    return named.find((p) => p.scope === project) ?? (t?.modelPool?.name === name ? named.find((p) => p.scope === scope) : null) ?? named.find((p) => p.scope === "default") ?? named[0];
  });
}
const usersSaid = (pool) => { const work = pool.uses.filter((u) => u.part !== "review").length, reviews = pool.uses.length - work; return pool.uses.length === 0 ? "not used yet" : [work > 0 ? plural(work, "automation") : null, reviews > 0 ? plural(reviews, "review") : null].filter(Boolean).join(", "); };

const hidden = (name, value, type = null) => html`<input type="hidden" name="${name}" value="${value}"${type === null ? null : html` data-type="${type}"`}>`;
const preview = (label = "Preview the change") => ui.btn({ type: "submit", kind: ["sm", "primary"], label, icon: "eye", scripted: true });
const digestOf = (view) => view.data?.triggerGets?.pageDigest;
const nameOf = (view, t) => (typeof t.name === "string" ? t.name : `row ${view.query.index + 1}`);
const dollarsIn = (value) => { if (value === undefined || value === null || isNoLimit(value)) return ""; try { const micros = optionalUsdMicros(value, "limit"); return micros === null ? "" : formatMicros(micros); } catch { return ""; } };
const offered = (view, t) => t !== null && canAct(view) && changesOffered(view) && typeof digestOf(view) === "string" && typeof t.command !== "string" && t.type !== "watch" && !(t.type === "after_merge" && t.main?.proof === "checks");

/** Where its model comes from now. */
export const pickOf = (t) => (t.modelPool !== undefined ? "shared" : t.modelSelection !== undefined ? "own" : typeof t.model === "string" && t.model.startsWith("role:") ? "role" : "one");
const PICKS = Object.freeze([["one", "One model"], ["role", "A role"], ["shared", "A shared pool"], ["own", "A pool of its own"]]);

/** What a run may cost, under the pool: the automation's own, for a plan and for a key. */
function limitsBody(view, t) {
  const box = (label, key, value) => html`<label class="field"><span class="field__l">${label}</span><input class="input" type="text" inputmode="decimal" data-pool-limit="${view.query.index}:${key}" value="${value}" placeholder="$"></label>`;
  return html`<p class="pk-l">What a run of this automation may cost</p><div class="pk-lim">${box("On a plan, at list price", "plan", dollarsIn(t.maxSubscriptionUsd))}${box("On an API key", "work", dollarsIn(t.maxCostUsd))}<label class="field__check"><input type="checkbox" data-pool-limit-none="${view.query.index}:work"${isNoLimit(t.maxCostUsd) ? html` checked` : null}>No limit</label></div>`;
}

function sharedBody(view, t) {
  const m = view.data?.models ?? {}, pools = poolsFor(view, t), now = t.modelPool?.name ?? null, chosen = view.query?.pool ?? now;
  if (pools.length === 0) return html`${say("There is no shared pool yet.")}${acts(ui.btn({ label: "New pool", href: `${hrefOf("model-pool", { new: "1" })}#p-wpl-new`, kind: "sm", icon: "plus" }))}`;
  const gone = t.modelPool?.missing === true ? say(html`<b>${poolTitleOf(now)} is gone.</b> Somebody took it out of the file by hand, so this automation starts nothing until you choose.`, "attention") : null;
  const rows = pools.map((pool) => {
    const parts = partsOf(m, pool), on = pool.name === chosen;
    return html`<label class="wf-opt pk-o"><input type="radio" name="pk-pool" data-key="name" value="${pool.name}"${on ? html` checked` : null}><span><b>${poolTitleOf(pool.name)}${pool.scope === "default" ? "" : ` of ${pool.scope}`}</b><small>${parts.map((p) => p.name).join(", ")}</small></span>${mixLine(parts)}<small class="pk-u">${usersSaid(pool)}</small></label>`;
  });
  const open = pools.find((p) => p.name === chosen) ?? null;
  return html`${gone}<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${hidden("op", "use")}${hidden("part", "work")}${hidden("index", String(view.query.index), "int")}${hidden("pageDigest", digestOf(view))}<div class="wf-opts" role="radiogroup" aria-label="Which pool">${rows}</div>${limitsBody(view, t)}<div class="tk__acts">${preview()}${open === null ? null : ui.btn({ label: `Open ${poolTitleOf(open.name)}`, href: poolHref(open), kind: ["sm", "ghost"], icon: "layers" })}</div></form>${note("A pool with plans and API keys in it needs a number on an API key, or No limit. A box you leave alone stays as it is.")}`;
}

/** A shared pool is changed for all that draw from it, or left with a copy: the page asks which, and says who the others are. */
function forWhom(view, t) {
  const pool = list(view.data?.models?.sharedPools).find((p) => p.name === t.modelPool?.name && p.scope === t.modelPool.scope) ?? null;
  if (pool === null) return null;
  const title = poolTitleOf(pool.name), others = pool.uses.filter((use) => use.index !== view.query.index || use.part !== "work");
  const rows = list(view.data?.snapshot?.triggers?.triggers), called = (use) => { const row = rows.find((one) => one.index === use.index), name = typeof row?.name === "string" ? row.name : `row ${use.index + 1}`; return use.part === "review" ? `the review of ${name}` : name; };
  const names = others.length > 4 ? `${others.slice(0, 3).map(called).join(", ")} and ${others.length - 3} more` : said(others.map(called));
  return html`<p class="wf-say"><span><b>${title} is shared.</b> ${others.length === 0 ? "Nothing else draws from it yet." : `${others.length} ${others.length === 1 ? "other draws" : "others draw"} from it: ${names}.`}</span></p>${acts(ui.btn({ label: others.length === 0 ? `Change ${title}` : `Change it for all ${pool.uses.length}`, href: `${poolHref(pool, { change: "weights" })}#p-wpl-change`, kind: "sm" }), ui.btn({ label: "Give this one its own copy", href: `${poolHref(pool, { copy: view.query.index })}#p-wpl-copy`, kind: "sm" }))}`;
}

function ownBody(view, t) {
  if (t.modelPool !== undefined) return forWhom(view, t);
  if (t.modelSelection === undefined) return html`${say("It has no pool of its own.")}${note(html`Choose Drawn from a pool under <a class="link" href="${`${hrefOf("trigger-edit", { index: view.query.index })}#p-wae-it`}">Runs</a>, and name its models there.`)}`;
  return html`<p class="pk-mx">${mixLine(namedParts(view, t.modelSelection))}</p>${note(html`Its models and weights are under <a class="link" href="${`${hrefOf("trigger-edit", { index: view.query.index })}#p-wae-it`}">Runs</a>.`)}<p class="pk-l">Share it</p><form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${hidden("op", "share")}${hidden("scope", "default")}${hidden("index", String(view.query.index), "int")}${hidden("pageDigest", digestOf(view))}<div class="pk-f">${field("Its name", html`<input class="input" name="name" type="text" maxlength="32" placeholder="shop" spellcheck="false">`, { hint: "Lowercase letters, digits, - and _" })}</div>${mixes(view, namedParts(view, t.modelSelection)) && dollarsIn(t.maxCostUsd) === "" && !isNoLimit(t.maxCostUsd) ? limitRows(view, [{ index: view.query.index, name: nameOf(view, t), part: "work", limited: false }]) : null}<div class="tk__acts">${preview("Share it")}</div></form>${note(`${nameOf(view, t)} draws from it by its name from now on, and others can pick it.`)}`;
}

function roleBody(view, t) {
  const roles = [...new Map(list(view.data?.models?.roles).filter((row) => row.scope === "default" || row.scope === view.query?.project).map((row) => [row.role, row])).values()];
  if (roles.length === 0) return html`${say("No role is set.")}${acts(ui.btn({ label: "Set a role", href: hrefOf("models-edit"), kind: "sm" }))}`;
  const now = typeof t.model === "string" ? t.model : null;
  return html`<form class="act" data-action="trigger-environment-edit" autocomplete="off">${hidden("index", String(view.query.index), "int")}${hidden("pageDigest", digestOf(view))}${["provider", "fallbackModels", "modelSelection"].map((key) => hidden(key, "null", "json"))}<div class="wf-opts" role="radiogroup" aria-label="Which role">${roles.map((row) => html`<label class="wf-opt pk-o"><input type="radio" name="pk-role" data-key="model" value="role:${row.role}"${now === `role:${row.role}` ? html` checked` : null}><span><b>${row.role}</b><small>${row.model ?? said(list(row.candidates).map((c) => c.ref))}</small></span></label>`)}</div><div class="tk__acts">${preview()}</div></form>${note("A role is one model, or the first of a few a machine holds. It draws nothing.")}`;
}

/** `p-wae-pool`: where its model comes from. */
export function automationPool(view) {
  const t = automationOf(view);
  if (!offered(view, t)) return null;
  const now = pickOf(t), pick = PICKS.some(([key]) => key === view.query?.pick) ? view.query.pick : view.query?.pool !== undefined ? "shared" : now;
  const seg = ui.seg(PICKS.map(([key, label]) => ({ label, href: automationPickHref(view.query.index, key), on: key === pick })), { label: "Where its model comes from" });
  const body = view.data?.models?.state === "unreadable" ? say("The pools and roles could not be read now, so none is offered here. Reload the page.", "attention")
    : pick === "shared" ? html`${sharedBody(view, t)}${now === "shared" && t.modelPool.missing !== true ? forWhom(view, t) : null}` : pick === "own" ? ownBody(view, t) : pick === "role" ? roleBody(view, t)
      : note(html`${now === "one" ? "Its model is" : "Choose its one model"} under <a class="link" href="${`${hrefOf("trigger-edit", { index: view.query.index })}#p-wae-it`}">Runs</a>.`);
  return card("Its model", html`${seg}${body}`, { sub: nameOf(view, t) });
}

/** `p-wae-steps`: the pool of the work, one for its review, and what a repair goes on with. Only where it has a review. */
export function automationSteps(view) {
  const t = automationOf(view), review = reviewOfRow(t);
  if (!offered(view, t) || review === null) return null;
  const m = view.data?.models ?? {}, pools = poolsFor(view, t), work = rowPoolTitle(t);
  const held = typeof review.pool === "string" ? review.pool : "", names = [...new Set([...pools.map((p) => p.name), ...(held === "" ? [] : [held])])];
  const cap = dollarsIn(review.maxCostUsd), chosen = pools.find((p) => p.name === held);
  const pickPool = names.length === 0 ? html`<span class="wt-n">the pool of the work</span>` : html`<select class="wf-box wf-box--sm" name="name" data-type="json" aria-label="Pool for its review"><option value="null"${held === "" ? html` selected` : null}>As the work does</option>${names.map((name) => html`<option value="${JSON.stringify(name)}"${name === held ? html` selected` : null}>${poolTitleOf(name)}</option>`)}</select>`;
  return card("Several pools in one automation", html`<form class="act" data-action="model-pool-edit" data-structured="pool" autocomplete="off">${hidden("op", "use")}${hidden("part", "review")}${hidden("index", String(view.query.index), "int")}${hidden("pageDigest", digestOf(view))}<ul class="setl"><li class="setr"><span><b>The work</b><small>${t.flow ?? "its skill"}</small></span><span class="wt-n">${work ?? (t.modelSelection !== undefined ? "a pool of its own" : "one model")}</span></li><li class="setr"><span><b>Its review</b><small>a second agent${cap === "" ? "" : `, at most $${cap}`}</small></span>${pickPool}</li>${cap === "" && names.length > 0 ? html`<li class="setr"><span><b>What its review may cost</b><small>on an API key; it has no number of its own</small></span><input class="wf-box wf-box--sm ae-n" type="text" inputmode="decimal" data-pool-limit="${view.query.index}:review" aria-label="Most its review may cost, in dollars" placeholder="$"></li>` : null}<li class="setr"><span><b>A repair</b><small>goes on in the run it repairs</small></span><span class="wt-n">the model it drew</span></li></ul>${names.length === 0 ? null : html`<div class="tk__acts">${preview()}${chosen === undefined ? null : ui.btn({ label: `Open ${poolTitleOf(chosen.name)}`, href: poolHref(chosen), kind: ["sm", "ghost"], icon: "layers" })}</div>`}</form>${chosen === undefined ? null : mixLine(partsOf(m, chosen))}${note("Without a pool of its own, a review draws from the pool of the work.")}`, { sub: nameOf(view, t) });
}
