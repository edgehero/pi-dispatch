/**
 * Spend, Models, Change (issues #1361, #1313 and #1716), the parts behind the lines of the WorkModelsEditCalm card (`models-change.mjs`): a role, a pool's weights, a canary of a model, the plans'
 * own numbers, and what tells a person that a model should change. Every form is a preview and a Confirm through the action policy.
 *
 * OPENED FROM ADVICE. pi's advice and a canary fill a form in and change nothing: the address carries the digest of the comparison, the
 * edit carries it on, and one that is no longer what the runs say is refused at the preview and again at the write.
 */
import { modelSelectionWeight } from "@edgehero/pi-dispatch/model-ref";
import { DEFAULT_NOTICE_DAYS } from "../../model-checks-file.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, deploymentUnread, changesOffered, noChangeText, plural, runLink, settingHosts, triggerNameAt } from "./common.mjs";
import { tableOf } from "./fleet-parts.mjs";
import { loginsOf } from "./logins.mjs";
import { agentBoxes, agentLines, agentsDrawNone, getsAgent } from "./model-agents.mjs";
import { canRun, code, comparisonDays, editHref, editOffered, list, modelsOf, MODELS_WORDS, onOf, roleModels, roleTitle, poolShares, roleUsers, weightsUnread } from "./models.mjs";
import { NOT_KNOWN, acts, box, card, facts, field, fold, note, pick, say, send, stateTiles, tick, usd, when, wholeTime } from "./spend-parts.mjs";
import { modelsSubscriptionQuota } from "./subscription-auth.mjs";

export const MODELS_EDIT_WORDS = Object.freeze({
  role: "Undo sets the role back. Only a person changes a role; no tool can.",
  weights: "A weight is 1 to 100; empty weighs 1.",
  check: "At most 16 tokens from each. A check tells you; it never takes a model out.",
  completed: "Completed is not a grade of the work. A canary reaches no forge, so nothing of it is merged.",
  partial: "Some of its runs, or what they cost, are not on record. Each number is over the runs it is known of.",
  try: "The machine replays runs of that role and skill that it kept, one after another, with no way to a forge. No other job starts anywhere until it is done.",
  noHost: "No machine can run a canary from here, since none is known. Run it on the machine that kept the runs.",
  history: (m) => `Of the last ${m.coverage?.days ?? 30} days, and at most ${m.coverage?.records ?? 0} runs. A canary that is not here may still have run.`,
  checks: "Doctor asks a provider which of your roles' models retire, and says so here. Off until you pick one.",
  checksOwn: "It changes no role. Each machine reads its own copy of the file.",
});
const small = (value, under) => html`${value}<small class="wt-n">${under}</small>`;
const hidden = (name, value, type = null) => html`<input type="hidden" name="${name}" value="${type === "json" ? JSON.stringify(value) : value}"${type === null ? null : html` data-type="${type}"`}>`;
const refs = (items) => list(items).map((i) => (typeof i === "string" ? i : i.ref));
const listBox = (name, value) => box(name, value.join(", "), { "data-type": "list" });
const tabs = (label, items) => html`<nav class="wf-views wf-views--wrap" aria-label="${label}">${items.map(([words, href, on]) => html`<a href="${href}"${on ? html` aria-current="page"` : null}>${words}</a>`)}</nav>`;
const area = (name, value) => html`<textarea class="textarea textarea--sm" name="${name}" data-sends-empty>${value}</textarea>`;
const scopeWord = (scope) => (scope === "default" ? "Everywhere, unless a project has its own" : `The project ${scope}`);

/** The advice or the canary this page was opened from: `{ kind, item }`, `{ kind, gone: true }` where it is no longer so, or null. */
export function openedFrom(view) {
  const q = view.query ?? {};
  if (typeof q.advice === "string") {
    const item = list(modelsOf(view).comparison?.advice).find((a) => a.digest === q.advice);
    return item ? { kind: "advice", item } : { kind: "advice", gone: true };
  }
  if (typeof q.canary === "string") {
    const item = list(modelsOf(view).canaries).find((c) => c.digest === q.canary);
    return item ? { kind: "canary", item } : { kind: "canary", gone: true };
  }
  return null;
}
/**
 * The proposal of doctor this page was opened with (`replace=<model>`, issue #1716), while it still stands. The link names the model it
 * fills in: doctor can say two things of one role, a replacement you checked and a newer model, and each opens with its own.
 */
export function proposalFor(view) {
  const q = view.query ?? {};
  if (typeof q.replace !== "string") return null;
  return list(modelsOf(view).proposals).find((p) => p.role === q.role && (p.scope ?? "default") === (q.scope ?? "default") && p.candidate === q.replace && ["retirement", "newer-sibling"].includes(p.kind) && !p.stale) ?? null;
}
const refIn = (side) => (typeof side === "string" ? side : side?.ref);

export function modelsEditStates(view) {
  const m = modelsOf(view);
  if (m.state === "unreadable") return card("Not read", say(m.configProblem ? MODELS_WORDS.fileProblem(m.configProblem) : MODELS_WORDS.unreadable));
  const opened = openedFrom(view);
  if (opened === null || !editOffered(view)) return html``;
  const back = ui.btn({ label: "Open Models", href: hrefOf("models"), kind: "sm" });
  if (opened.gone) return card("What needs a look", stateTiles([["fix", opened.kind === "canary" ? "That canary changed" : "The comparison moved", `${opened.kind === "canary" ? "Its runs are not what they were" : "A run ended since, or what one delivered changed"}, so nothing is filled in. Look at the numbers again.`, back]]));
  const from = opened.kind === "canary" ? `a canary of ${opened.item.candidate} for ${opened.item.role}` : `the last ${comparisonDays(view)} days`;
  return card("Where this comes from", stateTiles([[null, opened.kind === "canary" ? "Opened from a canary" : "Opened from pi's advice", `The change is filled in, from ${from}. Nothing is written until you confirm.`]]));
}

// ---- a role --------------------------------------------------------------------------------------------------------------------

function adoptForm(view, opened) {
  const m = modelsOf(view);
  const canary = opened.kind === "canary";
  const { role } = opened.item;
  const model = canary ? opened.item.candidate : refIn(opened.item.to);
  const held = list(m.roles).filter((r) => r.role === role);
  const base = held.find((r) => r.scope === (canary ? "default" : opened.item.scope)) ?? held[0];
  const scopes = [...new Set([...(canary ? [] : [opened.item.scope]), ...(list(opened.item.scopes).length > 0 ? opened.item.scopes : ["default", ...list(m.scopes), ...held.map((r) => r.scope)])])];
  const without = (items) => refs(items).filter((ref) => ref !== model);
  return html`<form class="wf-stack" data-action="model-role-edit" autocomplete="off">${hidden("role", role)}${canary ? hidden("canary", { role, candidate: model, flow: opened.item.flow, digest: opened.item.digest }, "json") : hidden("comparison", { days: comparisonDays(view), digest: opened.item.digest }, "json")}<div class="sp-form">${field("Where", pick("scope", [["", "Choose where"], ...scopes.map((s) => [s, scopeWord(s)])], ""), { wide: true, hint: `For the role ${role}. ${canary ? "A canary" : "The advice"} does not choose this for you` })}${field("Model", box("model", model))}${field("Falls back to, in order", listBox("fallbackModels", without(base?.fallbackModels)), { hint: "Only these, when a provider limits it. Empty means none" })}${canary ? null : field("Or the first each machine has", listBox("candidates", list(base?.candidates).length > 0 ? without(base.candidates) : []), { wide: true, hint: "In place of fallbacks. Each machine takes the first it can run" })}</div>${facts([...held.map((r) => [r.scope === "default" ? "Now" : `Now in ${r.scope}`, roleModels(r)])])}${send("Preview the change")}</form>`;
}
/** A role's own form, or a new one's: `more` its fields that only a new role has, `about` what stands between the fields and the button. */
function roleForm(role, { more = null, about = null, fill = null } = {}) {
  const others = list(role?.candidates).length > 0 ? refs(role.candidates).slice(1) : [];
  return html`<form class="wf-stack" data-action="model-role-edit" autocomplete="off">${role === null ? null : html`${hidden("scope", role.scope)}${hidden("role", role.role)}`}<div class="sp-form">${more}${field("Model", box("model", fill ?? role?.model ?? "", { placeholder: "provider/model" }), fill === null ? {} : { hint: `Filled in from doctor. It is ${role.model} now` })}${field("Falls back to, in order", listBox("fallbackModels", refs(role?.fallbackModels).filter((ref) => ref !== fill)), { hint: "Only these, when a provider limits it. Empty means none" })}${field("Or the first each machine has", listBox("candidates", others), { wide: true, hint: "In place of fallbacks. Each machine takes the first it can run" })}</div>${about}${send("Preview the change")}</form>`;
}
export function modelsEditRole(view) {
  const m = modelsOf(view);
  if (m.state === "unreadable") return html``;
  const roles = list(m.roles);
  const offered = editOffered(view);
  const opened = offered ? openedFrom(view) : null;
  if (opened && !opened.gone && (opened.kind === "canary" || opened.item.kind === "role")) return card(`Change the role ${opened.item.role}`, html`${adoptForm(view, opened)}${note(MODELS_EDIT_WORDS.role)}`);
  const q = view.query ?? {};
  const adding = offered && (q.add === "1" || roles.length === 0);
  const role = adding ? null : roles.find((r) => r.role === q.role && r.scope === (q.scope ?? "default")) ?? roles[0] ?? null;
  const swap = offered ? proposalFor(view) : null;
  const nav = roles.length === 0 ? null : tabs("Roles", [...roles.map((r) => [roleTitle(r), `${editHref({ role: r.role, scope: r.scope })}#p-wmec-role`, r === role]), ...(offered ? [["A new role", `${editHref({ add: "1" })}#p-wmec-role`, adding]] : [])]);
  // Said once a page, where its first form would have been.
  const why = canAct(view) && !changesOffered(view) ? note(noChangeText(view)) : null;
  if (role === null && !adding) return card("Change a role", html`${say("No role is set, so every automation names its own model or takes the deployment's.")}${why}`);
  if (adding) {
    const scopes = [...new Set(["default", ...list(m.scopes), ...roles.map((r) => r.scope)])];
    return card("Change a role", html`${nav}${roleForm(null, { more: html`${field("Its name", box("role", "", { placeholder: "editor", maxlength: "32" }), { hint: "Lowercase letters, digits and -" })}${field("Where", pick("scope", scopes.map((s) => [s, scopeWord(s)]), "default"))}` })}${note(MODELS_EDIT_WORDS.role)}`);
  }
  const overrides = role.scope === "default" ? roles.filter((r) => r.role === role.role && r.scope !== "default") : [];
  const about = facts([
    offered ? null : ["Model", roleModels(role)],
    ["Used by", roleUsers(view, role)],
    overrides.length === 0 ? null : ["Project override", html`${overrides.map((r, i) => html`${i > 0 ? "; " : null}${r.scope} ${r.model === role.model ? "keeps" : "has"} ${r.model}`)}`],
  ]);
  if (!offered) return card("Change a role", html`${nav}${about}${why}`);
  return card("Change a role", html`${nav}${roleForm(role, { about, fill: swap !== null && swap.model === role.model ? swap.candidate : null })}${ui.actForm({ action: "model-role-edit", hidden: [["scope", role.scope], ["role", role.role], ["remove", "true", "json"]], label: "Take the role away", kind: ["sm", "ghost"] })}${note(MODELS_EDIT_WORDS.role)}`);
}

// ---- a pool's weights ------------------------------------------------------------------------------------------------------------

export function modelsEditPools(view) {
  const m = modelsOf(view);
  if (m.state === "unreadable") return html``;
  // A shared pool (issue #1683) is changed on its own page, with everything that draws from it in the preview.
  const pools = list(m.randomPools).filter((p) => !p.shared);
  if (pools.length === 0) return card("Pools", say("No automation draws its model from a pool."));
  const pool = pools.find((p) => String(p.index) === String(view.query?.pool ?? "")) ?? pools[0];
  const nav = tabs("Pools", pools.map((p) => [triggerNameAt(view, p.index, `Row ${p.index + 1}`), `${editHref({ pool: String(p.index) })}#p-wmec-weights`, p === pool]));
  const items = list(pool.candidates);
  const shares = poolShares(pool);
  const offered = editOffered(view) && typeof pool.pageDigest === "string";
  const opened = offered ? openedFrom(view) : null;
  const advised = opened?.item?.kind === "pool" && opened.item.index === pool.index ? opened.item.weights : null;
  const was = (ref) => (pool.weights && Object.hasOwn(pool.weights, ref) ? String(pool.weights[ref]) : "");
  // Only the weight that moves is filled in: an unnamed model weighs 1 as it stands.
  const next = (ref) => (advised === null || advised[ref] === undefined || advised[ref] === modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, ref) ? was(ref) : String(advised[ref]));
  const held = (ref) => modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, ref);
  const agentsOf = (ref) => (weightsUnread(pool) ? null : agentLines(view, pool, ref, advised?.[ref] ?? held(ref)));
  const weight = (ref) => (offered && agentsOf(ref) !== null
    ? agentBoxes(agentsOf(ref), ref, (one) => getsAgent(ref, one, pool.agents?.[ref] === undefined ? (one.chosen ? held(ref) : undefined) : pool.agents[ref][one.agent]))
    : offered
    ? html`<input class="wf-box wf-box--sm ae-n" type="text" inputmode="numeric" aria-label="Weight of ${ref}" data-gets-weight-for="${ref}" data-gets-word="weight of ${ref}" data-gets-was="${was(ref)}" value="${next(ref)}" placeholder="1">`
    : weightsUnread(pool) ? NOT_KNOWN : String(modelSelectionWeight({ weights: pool.weights ?? undefined, agents: pool.agents }, ref)));
  const table = tableOf(`Weights of ${triggerNameAt(view, pool.index, `Row ${pool.index + 1}`)}`, ["Model", "Weight", { words: "Share", num: true }, "Can it run"], items.map((c) => [small(c.ref, onOf(loginsOf(view), c)), weight(c.ref), shares.get(c.ref) ?? NOT_KNOWN, canRun(c, m)]), { cls: "wt--refs" });
  const where = html`Which models are in the pool is on <a class="link" href="${`${hrefOf("trigger-edit", { index: pool.index })}#wae-draws`}">the automation's Edit tab</a>.`;
  if (!offered) return card("Pools", html`${nav}${table}${note(where)}`);
  // The pool is sent whole, as the automation's own Edit tab sends it: its models as they stand, and the weights as typed.
  const shut = agentsDrawNone(items.map((c) => agentsOf(c.ref)));
  const chips = items.map((c) => html`<input type="checkbox" hidden checked data-gets-list="randomCandidates" data-gets-value="${c.ref}">`);
  const form = html`<form class="wf-stack" data-action="trigger-environment-edit" data-structured="trigger-gets" autocomplete="off">${hidden("index", String(pool.index), "int")}${hidden("pageDigest", pool.pageDigest)}<select hidden aria-hidden="true" data-gets-mode data-gets-was="random"><option value="random" selected>random</option></select>${chips}${table}${shut === null ? null : note(shut)}${send("Preview the weights")}</form>`;
  const check = html`<form class="wf-stack" data-action="model-pool-check" autocomplete="off">${hidden("index", String(pool.index), "int")}<div class="sp-form">${field("At most, dollars a call", box("capUsd", "", { inputmode: "decimal" }), { hint: "Empty takes the least that lets every model answer" })}${acts(ui.btn({ type: "submit", kind: "sm", icon: "spend", label: "Preview the check", scripted: true }))}</div></form>${note(MODELS_EDIT_WORDS.check)}`;
  return card("Pools", html`${nav}${form}${note(html`${MODELS_EDIT_WORDS.weights} ${where}`)}${fold("Check the pool with one paid call each", check)}`);
}

// ---- proposals and canaries -------------------------------------------------------------------------------------------------------

export function modelProposalSentence(p) {
  const role = p.scope === "default" || !p.scope ? `the role ${p.role}` : `the role ${p.role} in ${p.scope}`;
  return ({
    retirement: `${p.model}, of ${role}, is deprecated or retires. Look at a replacement before changing the role.`,
    "newer-sibling": `${p.candidate} is newer than ${p.model}, of ${role}. Try it with a canary.`,
    "cheaper-route": `The route ${p.candidate} you declared may cost less than ${p.model}. Compare its runs before changing a role.`,
    "catalog-checked": `Doctor asked ${p.provider} which models it has.`,
    unavailable: "Doctor could not look at the models there. Run doctor on that machine for the reason.",
  })[p.kind] ?? "Doctor said something about a model that this console does not know. Run doctor on that machine.";
}
/** As many runs as it had, at most the ten a canary takes: what the dollars beside it are for. */
export const canaryCount = (c) => Math.min(10, Math.max(1, list(c.rows).length));
function canaryBlock(view, c, offered) {
  const [s, v] = [c.sourceStats ?? {}, c.candidateStats ?? {}];
  const known = (value, count, of) => (value === null || value === undefined ? NOT_KNOWN : count < of ? small(value, `known of ${count} of ${of}`) : value);
  const amount = (n) => (Number.isFinite(n) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(n) : null);
  const dollars = (n) => (Number.isFinite(n) ? usd(n * 1e6) : null);
  const done = (x) => (x.runs > 0 ? `${x.completed ?? 0} of ${x.runs}` : NOT_KNOWN);
  const row = (words, key, count, say_) => [words, ...[s, v].map((x) => known(say_(x[key]), x[count] ?? 0, x.runs ?? 0))];
  const rows = [["Completed", done(s), done(v)], row("Paid a run", "costPerRun", "knownCosts", dollars), row("Turns", "averageTurns", "knownTurns", amount), row("Tokens", "averageTokens", "knownTokens", amount)];
  const runs = html`<ul class="wf-next">${list(c.rows).map((r) => html`<li>${ui.icon("runs", { size: "sm" })}<span><b>${runLink(r.jobId, { pulse: true })}</b><small>replayed ${r.source ? runLink(r.sourceJobId, { pulse: true }) : html`${code(r.sourceJobId)}, which is no longer on record`}</small></span></li>`)}</ul>`;
  const whatIf = hrefOf("insights-breakdown", { whatif: c.candidate, flow: c.flow });
  return html`<h3 class="wf-h4">${c.candidate} for ${c.role}, skill ${c.flow}</h3>${tableOf(`The canary of ${c.candidate} for ${c.role}`, ["", { words: "The runs it replayed", num: true }, { words: "The canary", num: true }], rows, { cls: "wt--refs" })}${c.partial ? note(MODELS_EDIT_WORDS.partial) : null}${note(MODELS_EDIT_WORDS.completed)}${offered && typeof c.digest === "string" ? acts(ui.btn({ label: "Adopt it", href: `${editHref({ canary: c.digest })}#p-wmec-role`, kind: "sm", icon: "edit" }), ui.btn({ label: `Run ${canaryCount(c)} more`, href: `${editHref({ try: c.digest })}#wme-try`, kind: ["sm", "ghost"], icon: "rerun" })) : null}${fold("Its runs", html`${runs}${note(html`<a class="link" href="${whatIf}">What would every run of ${c.flow} have cost on it?</a>`)}`, { sub: plural(list(c.rows).length, "run") })}`;
}
function tryForm(view) {
  const m = modelsOf(view);
  const advised = proposalFor(view);
  const again = list(m.canaries).find((c) => c.digest === view.query?.try) ?? (advised === null ? null : { role: advised.role, candidate: advised.candidate, flow: list(list(m.roles).find((r) => r.role === advised.role && r.scope === advised.scope)?.triggers)[0]?.flow });
  const roles = [...new Set(list(m.roles).map((r) => r.role))];
  const flows = [...new Set([...list(m.roles).flatMap((r) => list(r.triggers).map((t) => t.flow)), again?.flow].filter((f) => typeof f === "string" && f !== ""))].sort();
  const command = ui.fallback([["pi-dispatch", "canary", "--role", again?.role ?? "<role>", "--model", again?.candidate ?? "<provider/model>", "--flow", again?.flow ?? "<skill>", "--cap-usd", "<dollars>", "--count", "5"]], { host: "On the machine that kept the runs. One skill, at most 10 runs, and its dollars for all of them." });
  if (roles.length === 0 || flows.length === 0) return say("A canary fills a role for a skill, and no automation gives a skill a role yet.");
  const hosts = settingHosts(view);
  if (hosts.length === 0) return html`${note(MODELS_EDIT_WORDS.noHost)}${command}`;
  const same = (items) => items.map((v) => [v, v]);
  return html`<form class="wf-stack" data-action="host-canary" autocomplete="off"><div class="sp-form">${field("Machine", pick("host", same(hosts), hosts[0]), { hint: "The one that kept the runs" })}${field("Role", pick("role", same(roles), again?.role ?? roles[0]))}${field("Try", box("model", again?.candidate ?? "", { placeholder: "provider/model" }), { hint: "An Anthropic or OpenAI model" })}${field("Skill", pick("flow", same(flows), again?.flow ?? flows[0]))}${field("Runs, 1 to 10", box("count", String(Array.isArray(again?.rows) ? canaryCount(again) : 5), { type: "number", min: "1", max: "10" }))}${field("At most, dollars for all of them", box("capUsd", typeof again?.suggestedCapUsd === "string" ? again.suggestedCapUsd : "", { inputmode: "decimal", placeholder: "10.00" }))}</div>${send("Preview the canary")}</form>${note(MODELS_EDIT_WORDS.try)}${command}`;
}
export function modelsEditCanary(view) {
  const m = modelsOf(view);
  if (m.state === "unreadable") return html``;
  const offered = editOffered(view);
  const proposals = list(m.proposals);
  const said = proposals.length > 0
    ? html`<ul class="wf-next">${proposals.map((p) => html`<li>${ui.icon(p.kind === "unavailable" ? "attention" : "info", { size: "sm" })}<span><b>${p.label ?? modelProposalSentence(p)}</b><small>doctor on ${p.host}${Number.isFinite(p.at) ? html`, ${when(p.at)}` : null}${p.stale ? ", an old result" : null}${p.fix ? html`. ${p.fix}` : null}</small></span></li>`)}</ul>`
    : say(m.proposalsUnread === true ? "What doctor said could not be read, so whether a model should change is not known." : "Doctor names no model that should change.");
  const canaries = list(m.canaries);
  return card("In numbers", html`${said}${canaries.length === 0 ? note(m.partial ? "No canary is on record here, and not every run could be read." : "No canary is on record.") : canaries.map((c) => canaryBlock(view, c, offered))}${canaries.length === 0 ? null : note(MODELS_EDIT_WORDS.history(m))}${offered ? fold("Try a model first", tryForm(view), { sub: "no canary needed before it", open: true, id: "wme-try" }) : null}`);
}

// ---- what doctor asks about models -------------------------------------------------------------------------------------------------

export const CHECKS_STATES = Object.freeze({
  unplaced: "This console does not know its deployment folder, so the file cannot be read here.",
  unreadable: "model-proposals.json could not be read, so what doctor asks is not known. It is not written over.",
  invalid: "model-proposals.json does not load, so doctor asks nothing. Correct the file on this machine; it is not written over here.",
});
export function modelsEditChecks(view) {
  if (modelsOf(view).state === "unreadable") return html``;
  const got = view.data?.modelChecks ?? null;
  const draw = (body) => card("Model lifecycle checks", body, { sub: "model-proposals.json" });
  if (got === null) return draw(say("What doctor asks about models could not be read."));
  if (CHECKS_STATES[got.state]) return draw(say(CHECKS_STATES[got.state]));
  const f = got.fields ?? null;
  const asked = [["anthropic", "Anthropic"], ["openai", "OpenAI"]];
  const on = asked.filter(([id]) => list(got.asked).includes(id)).map(([, words]) => words);
  // A viewer, and a page that offers no change, read what is asked and never the address it goes through.
  if (!changesOffered(view) || deploymentUnread(view) || f === null) return draw(html`${say(MODELS_EDIT_WORDS.checks)}${facts([["Asked", on.length === 0 ? "no provider" : on.join(" and ")], ["Replacements you checked", String(got.replacements)], ["Cheaper routes", String(got.routes)]])}${changesOffered(view) && f === null ? note("It holds more lines than this form takes, so it is changed in the file.") : null}`);
  return draw(html`${say(MODELS_EDIT_WORDS.checks)}<form class="wf-stack" data-action="model-checks-save" autocomplete="off">${hidden("seen", f.seen)}<div class="sp-form">${asked.map(([id, words]) => tick(id, `Ask ${words}`, f[id]))}${field("Through this proxy", box("proxyUrl", f.proxyUrl, { "data-sends-empty": true, placeholder: "http://127.0.0.1:3128" }), { hint: "The only way out it takes" })}${field("Warn this many days before", box("noticeDays", f.noticeDays, { "data-sends-empty": true, inputmode: "numeric", placeholder: String(DEFAULT_NOTICE_DAYS) }), { hint: `Empty takes ${DEFAULT_NOTICE_DAYS}` })}${field("Replacements you checked", area("replacements", f.replacements), { wide: true, hint: "One a line: the old model = the new one" })}${field("The same model, cheaper elsewhere", area("routes", f.routes), { wide: true, hint: "One a line: the role's model = the same model at your own endpoint" })}</div>${send("Preview the change")}</form>${note(MODELS_EDIT_WORDS.checksOwn)}`);
}
export const modelsEditQuota = (view) => (modelsOf(view).state === "unreadable" ? html`` : modelsSubscriptionQuota(view));
