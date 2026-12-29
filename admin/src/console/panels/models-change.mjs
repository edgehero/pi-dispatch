/**
 * Spend, Models, Change (issue #1716, the WorkModelsEditCalm card): what is ready to change, first. A model that retires, the canary that
 * ended, the pools, the roles, and whom doctor asks. Each form stands behind its line (`models-edit.mjs`), and nothing here writes but
 * the two switches, which send the file whole as its form does and are previewed first where they ask more.
 */
import { DEFAULT_NOTICE_DAYS } from "../../model-checks-file.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { mixLine, poolTitleOf, shortOf } from "../pool-mix.mjs";
import { changesOffered, deploymentUnread, plural, triggerNameAt } from "./common.mjs";
import { moreLink } from "./fleet-parts.mjs";
import { CHECKS_STATES, canaryCount, modelsEditCanary, modelsEditChecks, modelsEditPools, modelsEditQuota, modelsEditRole, modelsEditStates } from "./models-edit.mjs";
import { editHref, editOffered, list, modelsOf, roleTitle, stopOf } from "./models.mjs";
import { partsOf, poolHref, roleMoved, roleThere } from "./pools.mjs";
import { NOT_KNOWN, acts, card, note, say, usd } from "./spend-parts.mjs";

const ready = (view) => modelsOf(view).state !== "unreadable";
const endLink = (words, href) => html`<a class="link" href="${href}">${words}</a>`;
const short = (ref) => shortOf([ref])(ref);
const inScope = (p) => (p.scope === "default" || !p.scope ? "" : ` in ${p.scope}`);
const MONTHS = Object.freeze(["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]);
/** A day of a calendar in words, with its year where that is not the page's own. */
export function dayText(day, now) {
  const [year, month, date] = day.split("-").map(Number);
  return `${date} ${MONTHS[month - 1]}${Number.isFinite(now) && new Date(now).getUTCFullYear() === year ? "" : ` ${year}`}`;
}

// ---- what is ready to change ----------------------------------------------------------------------------------------------------

const LOOKS = 2;
const lookFirst = (p) => ["retirement", "unavailable", "newer-sibling", "cheaper-route"].indexOf(p.kind);
function lookLine(view, p, now) {
  const there = roleThere(view, p), offered = editOffered(view) && there === null, uses = there === null ? "uses" : "used", on = there === null ? "" : ` on ${there} when doctor last ran there`, at = { role: p.role, scope: p.scope, ...(p.candidate ? { replace: p.candidate } : {}) }, full = "#p-wmec-try";
  if (p.kind === "retirement") {
    const day = p.retires, gone = day !== undefined && Number.isFinite(now) && day <= new Date(now).toISOString().slice(0, 10);
    const words = `${short(p.model)} ${day === undefined ? "retires" : gone ? `retired on ${dayText(day, now)}` : `retires on ${dayText(day, now)}`}`;
    const href = `${editHref(at)}#p-wmec-role`;
    return { mark: gone ? ui.mark("fix") : "clock", title: words, small: `The role ${p.role}${inScope(p)} ${uses} it${on}. ${p.candidate ? `The replacement you checked is ${short(p.candidate)}.` : "No replacement is checked yet."}`, href: offered ? href : full, button: offered ? ui.btn({ label: p.candidate ? "Replace it" : "Change the role", href, kind: "sm" }) : null };
  }
  if (p.kind === "newer-sibling") {
    const href = `${editHref(at)}#wme-try`;
    return { mark: "bolt", title: `${short(p.candidate)} is newer than ${short(p.model)}`, small: `The role ${p.role}${inScope(p)} ${uses} the older one${on}.`, href: offered ? href : full, button: offered ? ui.btn({ label: "Try it first", href, kind: "sm" }) : null };
  }
  if (p.kind === "cheaper-route") return { mark: "spend", title: `${short(p.model)} may cost less elsewhere`, small: `You declared ${p.candidate}.`, href: full };
  return { mark: ui.mark("fix"), title: p.host ? `Doctor could not ask on ${p.host}` : "Doctor could not ask", small: "Which models retire is not known there.", href: full };
}
/** `p-wmec-look`: a model that retires, by its day, and what else doctor says of the roles' models. Nothing where it says nothing. */
export function changeLook(view) {
  if (!ready(view)) return html``;
  const m = modelsOf(view), now = m.now ?? view.now;
  if (m.proposalsUnread === true) return card("What doctor says", say("What doctor said could not be read, so whether a model retires is not known."));
  // The same model and role from more than one machine is one line, but where the role is on that model elsewhere alone: each of those has a file of its own.
  const seen = new Map();
  const said = list(m.proposals).filter((p) => lookFirst(p) >= 0), fresh = said.filter((p) => !p.stale), old = said.length - fresh.length;
  for (const p of fresh) if (!roleMoved(view, p)) { const key = JSON.stringify([p.kind, p.scope, p.role, p.model, p.kind === "unavailable" ? p.host : p.candidate, roleThere(view, p)]); if (!seen.has(key)) seen.set(key, p); }
  const rows = [...seen.values()].sort((a, b) => lookFirst(a) - lookFirst(b) || (a.retires ?? "9").localeCompare(b.retires ?? "9"));
  const older = old === 0 ? null : note(html`${old === 1 ? "One answer of doctor is" : `${old} answers of doctor are`} old, so ${old === 1 ? "it is" : "they are"} left out here. ${endLink("What it said", "#p-wmec-try")}`);
  if (rows.length === 0) return older === null ? html`` : card("What doctor says", older);
  const first = rows[0], ahead = first.kind === "retirement" && first.retires !== undefined && Number.isFinite(now) && first.retires > new Date(now).toISOString().slice(0, 10);
  return card(ahead ? `Before ${dayText(first.retires, now)}` : first.kind === "retirement" ? "Time to replace" : "What doctor says", html`${ui.lineList(rows.slice(0, LOOKS).map((p) => lookLine(view, p, now)), { say: true })}${moreLink(rows.length - LOOKS, "#p-wmec-try")}${older}`);
}

// ---- the canary that ended -------------------------------------------------------------------------------------------------------

const many = (n) => new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n);
/** The one sentence a canary gives: what it completed beside the runs it replayed, and what a run cost, each only where every run says. */
export function canarySentence(c) {
  const s = c.sourceStats ?? {}, v = c.candidateStats ?? {};
  if (!(s.runs > 0) || !(v.runs > 0)) return "The runs it replayed are not on record, so there is nothing to compare.";
  const [was, now] = [(s.completed ?? 0) / s.runs, (v.completed ?? 0) / v.runs];
  const done = now === was ? "It completed as many" : now > was ? "It completed more" : "It completed fewer";
  const whole = (x) => Number.isFinite(x.costPerRun) && x.knownCosts === x.runs;
  if (!whole(s) || !whole(v)) return `${done}. What each paid is not known of every run.`;
  const cents = Math.round((s.costPerRun - v.costPerRun) * 100);
  return cents === 0 ? `${done}, for the same money.` : `${done}, for ${usd(Math.abs(cents) * 1e4)} ${cents > 0 ? "less" : "more"} a run.`;
}
/** `p-wmec-canary`: the last canary, each measure as two bars, the runs it replayed over the same runs on the new model. */
export function changeCanary(view) {
  if (!ready(view)) return html``;
  const canaries = list(modelsOf(view).canaries), c = canaries[0];
  if (c === undefined) return html``;
  const s = c.sourceStats ?? {}, v = c.candidateStats ?? {}, offered = editOffered(view) && typeof c.digest === "string";
  const bar = (share, kind) => html`<svg height="10" width="100%" aria-hidden="true"><rect class="bz-t" width="100%" height="10" rx="5"/>${share === null || share <= 0 ? null : html`<rect class="cnr--${kind}" width="${ui.svgNum(Math.min(100, share * 100), 0, 100, 1)}%" height="10" rx="5"/>`}</svg>`;
  // One scale for the two bars of a measure: the larger of them is most of the width.
  const measure = (words, x, y, say_, most = Math.max(x ?? 0, y ?? 0) * 1.15) => html`<li><span>${words}</span><div>${[[x, "was"], [y, "new"]].map(([n, kind]) => html`${bar(n === null || most === 0 ? null : n / most, kind)}<b>${n === null ? NOT_KNOWN : say_(n, kind)}</b>`)}</div></li>`;
  const num = (n) => (Number.isFinite(n) ? n : null);
  const sources = [...new Set(list(c.rows).map((r) => r.source?.model).filter((ref) => typeof ref === "string"))];
  const rows = [
    measure("Completed", s.runs > 0 ? (s.completed ?? 0) / s.runs : null, v.runs > 0 ? (v.completed ?? 0) / v.runs : null, (_, kind) => { const x = kind === "was" ? s : v; return `${x.completed ?? 0} of ${x.runs}`; }, 1),
    measure("Paid a run", num(s.costPerRun), num(v.costPerRun), (n) => usd(n * 1e6)),
    measure("Turns", num(s.averageTurns), num(v.averageTurns), many),
  ];
  const kept = plural(list(c.rows).length, "run"), again = canaryCount(c);
  return card(`${short(c.candidate)} as ${c.role}`, html`<p class="pg-say">${canarySentence(c)}</p><ul class="cnr">${rows}</ul><p class="sl-k"><span><i class="cnr-k1"></i>${sources.length === 1 ? `${short(sources[0])}, ` : null}the runs you kept</span><span><i class="cnr-k2"></i>${short(c.candidate)}, the same runs again</span></p>${note(`Completed is not a grade of the work.${c.partial ? " Not every run says all of this." : ""}`)}${offered ? acts(ui.btn({ label: "Adopt it", href: `${editHref({ canary: c.digest })}#p-wmec-role`, kind: ["sm", "primary"], icon: "done" }), ui.btn({ label: `Run ${again} more`, href: `${editHref({ try: c.digest })}#wme-try`, kind: "sm", icon: "play" })) : null}${moreLink(canaries.length - 1, "#p-wmec-try")}`, { sub: `tried on ${kept} you kept`, end: endLink("In numbers", "#p-wmec-try") });
}

// ---- the pools and the roles ----------------------------------------------------------------------------------------------------

const POOLS = 3;
/** `p-wmec-pools`: each pool's mix in one line and how many of its models can run now: one that can run nothing first, then the shared ones, then an automation's own. */
export function changePools(view) {
  if (!ready(view)) return html``;
  const m = modelsOf(view), offered = editOffered(view);
  const shared = list(m.sharedPools).map((p) => ({ p, name: html`${poolTitleOf(p.name)}${p.scope === "default" ? null : ` in ${p.scope}`}`, href: poolHref(p, offered ? { change: "weights" } : {}) }));
  const own = list(m.randomPools).filter((p) => !p.shared).map((p) => ({ p, name: triggerNameAt(view, p.index, `Row ${p.index + 1}`), href: `${editHref({ pool: String(p.index) })}#p-wmec-weights` }));
  // A pool in which nothing can run stands first: past the last line drawn nobody would see it.
  const dead = ({ p }) => m.cooldownsUnread !== true && list(p.candidates).length > 0 && list(p.candidates).every((c) => stopOf(c) !== null);
  const all = [...shared, ...own], rows = [...all.filter(dead), ...all.filter((row) => !dead(row))];
  if (rows.length === 0) return card("Pools", say("No automation draws its model from a pool."));
  const can = (p) => (m.cooldownsUnread === true ? "how many can run now is not known" : `${list(p.candidates).filter((c) => stopOf(c) === null).length} of ${list(p.candidates).length} can run now`);
  return card("Pools", html`<ul class="rls">${rows.slice(0, POOLS).map(({ p, name, href }) => html`<li><div><b>${offered ? name : html`<a href="${href}">${name}</a>`}</b><small>${can(p)}</small></div>${mixLine(partsOf(m, p))}${offered ? ui.btn({ label: "Change its weights", href, kind: "sm", icon: "edit" }) : null}</li>`)}</ul>${moreLink(rows.length - POOLS, hrefOf("models", { show: "all" }))}`);
}

const ROLES = 3;
/** `p-wmec-roles`: each role with its model, what it goes on with and who uses it. */
export function changeRoles(view) {
  if (!ready(view)) return html``;
  const roles = list(modelsOf(view).roles), offered = editOffered(view);
  const add = offered ? acts(ui.btn({ label: "New role", href: `${editHref({ add: "1" })}#p-wmec-role`, kind: "sm", icon: "plus" })) : null;
  if (roles.length === 0) return card("Roles", html`${say("No role is set, so every automation names its own model or takes the deployment's.")}${add}`);
  const ref = (x) => (typeof x === "string" ? x : x?.ref);
  const line = (r) => {
    const next = list(r.candidates).length > 0 ? list(r.candidates).slice(1).map(ref) : list(r.fallbackModels).map(ref), names = shortOf([r.model, ...next]);
    const used = [...new Set(list(r.triggers).map((t) => triggerNameAt(view, t.index, `Row ${t.index + 1}`)))];
    const href = `${editHref({ role: r.role, scope: r.scope })}#p-wmec-role`;
    return { mark: "edit", title: roleTitle(r), small: html`${names(r.model)}${next.length === 0 ? null : `, then ${names(next[0])}${next.length > 1 ? ` and ${next.length - 1} more` : ""}`}<br>${used.length === 0 ? "used by no automation" : used.length === 1 ? used[0] : plural(used.length, "automation")}`, href, button: offered ? ui.btn({ label: "Change", href, kind: "sm" }) : null };
  };
  return card("Roles", html`${ui.lineList(roles.slice(0, ROLES).map(line), { say: true })}${moreLink(roles.length - ROLES, "#p-wmec-role")}${add}`);
}

// ---- whom doctor asks -----------------------------------------------------------------------------------------------------------

const ASKED = Object.freeze([["anthropic", "Ask Anthropic"], ["openai", "Ask OpenAI"]]);
/** `p-wmec-retire`: whether doctor asks each provider which models retire. A press sends the file whole, as its form does. */
export function changeRetire(view) {
  if (!ready(view)) return html``;
  const got = view.data?.modelChecks ?? null, title = "Ask which models retire";
  if (got === null) return card(title, say("What doctor asks about models could not be read."));
  if (CHECKS_STATES[got.state]) return card(title, say(CHECKS_STATES[got.state]));
  const f = got.fields ?? null, offered = changesOffered(view) && !deploymentUnread(view) && f !== null;
  // Without a proxy nothing can be asked, so the form comes first: it has the field for it.
  const ready_ = offered && f.proxyUrl !== "";
  const on = (id) => list(got.asked).includes(id);
  const whole = (id) => html`${ui.hiddenFields([["seen", f.seen], ...ASKED.map(([p]) => [p, String(p === id ? !on(p) : on(p)), "json"]), ...["proxyUrl", "noticeDays", "replacements", "routes"].map((name) => ({ name, value: f[name], sendsEmpty: true }))])}`;
  const rows = ASKED.map(([id, words]) => html`<li class="setr"><span><b>${words}</b><small>${on(id) ? "once a day at least, by doctor" : "off"}</small></span>${ready_ ? ui.switchHtml({ action: "model-checks-save", fields: whole(id), on: on(id), label: words }) : ui.switchHtml({ on: on(id), label: words })}</li>`);
  const line = (name, value) => (offered ? html`<li><a href="#p-wmec-watch"><span>${name}</span><small>${value}</small></a></li>` : html`<li><div><span>${name}</span><small>${value}</small></div></li>`);
  const days = f === null ? null : f.noticeDays === "" ? DEFAULT_NOTICE_DAYS : f.noticeDays;
  return card(title, html`<ul class="setl">${rows}</ul><ul class="sets">${days === null ? null : line("It warns", `${days} days before`)}${line("Replacements you checked", String(got.replacements))}${line("The same model, cheaper", got.routes === 0 ? "none" : String(got.routes))}</ul>${offered && !ready_ ? acts(ui.btn({ label: "Set it up", href: "#p-wmec-watch", kind: "sm" })) : null}`);
}

/** The fullest window of the logins that said, for the line Plans. */
function plansShort(view) {
  const status = modelsOf(view).subscriptionAuth ?? null, rows = list(status?.connections);
  if (status === null || status.unread === true) return "not known";
  const said = rows.flatMap((r) => list(r.quota?.windows).filter((w) => Number.isFinite(w.usedPercent)).map((w) => w.usedPercent));
  if (rows.length === 0) return "none";
  return said.length === 0 ? plural(rows.length, "login") : `the fullest at ${Math.floor(Math.max(...said))}%`;
}
/** `p-wmec-rest`. */
export function changeRest(view) {
  if (!ready(view)) return html``;
  const m = modelsOf(view), offered = editOffered(view), own = list(m.randomPools).some((p) => !p.shared && typeof p.pageDigest === "string");
  return card(ui.REST_TITLE, ui.ways([
    { icon: "play", title: offered ? "Try a model first" : "Canaries and what doctor said", small: offered ? "it replays runs you kept" : plural(list(m.canaries).length, "canary", "canaries"), href: offered ? "#wme-try" : "#p-wmec-try" },
    offered && own ? { icon: "spend", title: "Check a pool with one paid call each", small: "at most 16 tokens", href: "#p-wmec-weights" } : null,
    { icon: "chain", title: "How full each plan is", small: plansShort(view), href: "#p-wmec-quota" },
  ]));
}

export const MODELS_EDIT_PANELS = Object.freeze([["p-wmec-states", modelsEditStates], ["p-wmec-look", changeLook], ["p-wmec-canary", changeCanary], ["p-wmec-pools", changePools], ["p-wmec-roles", changeRoles], ["p-wmec-retire", changeRetire], ["p-wmec-rest", changeRest], ["p-wmec-role", modelsEditRole], ["p-wmec-weights", modelsEditPools], ["p-wmec-try", modelsEditCanary], ["p-wmec-watch", modelsEditChecks], ["p-wmec-quota", modelsEditQuota]]);
export const MODELS_EDIT_LAYOUT = Object.freeze([{ cls: "calm", items: ["p-wmec-states", "p-wmec-look", "p-wmec-canary", "p-wmec-pools", { cls: "nt nt--even", slotAfter: true, items: [{ cls: "nt-l", items: ["p-wmec-roles"] }, { cls: "nt-l", items: ["p-wmec-retire"] }] }, "p-wmec-rest", { cls: "rg-part", items: ["p-wmec-role", "p-wmec-weights", "p-wmec-try", "p-wmec-watch", "p-wmec-quota"] }] }]);
