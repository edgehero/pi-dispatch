import { modelsSubscriptionQuota } from "./subscription-auth.mjs";
/** Models is an operational read. Every write uses the person-only role action and the shared confirm pipeline. */
import { html } from "../html.mjs";
import { noChangeText, canAct, changesOffered, settingHosts, timeHtml, triggerNameAt, waitingFloor, exactTimeHtml } from "./common.mjs";
import * as ui from "../kit.mjs";
import { modelShareText } from "@edgehero/pi-dispatch/model-ref";
import { modelChoiceSentence, providerFailureWords, subscriptionResetSentence } from "../../model-words.mjs";
import { hrefOf } from "../addresses.mjs";

export const MODELS_WORDS = Object.freeze({
  unreadable: "Models could not be read. Reload after checking the triggers file and pi-dispatch doctor; missing data is not an empty deployment.",
  // One word per case (issue #988): which file stopped the page, and whether it "could not be read" or "does not load".
  fileProblem: ({ file, word }) => `The ${file} ${word}, so the models are not known. Run pi-dispatch doctor for the reason; missing data is not an empty deployment.`,
  agents: "Repository agents may name roles, but their declarations are not readable here.",
  noScript: "Enable JavaScript to preview and confirm a change. Facts, links and Reload work without it.",
  next: "This order checks price and cooldown only. The worker still checks credentials, egress, dollar windows and endpoint room at pickup; a shown candidate may be unable to start.",
  possibleProject: "Possible project scope: this local folder could not be resolved here. The owning worker resolves its actual project at pickup.",
  cooldownsUnread: "Model cooldowns could not be read, so which models are cooling down is not known.",
  waitingUnread: "The waiting jobs could not be read, so which jobs wait on a model is not known.",
  // Issue #1037: over a waiting read that is a floor, none found is not none waiting.
  waitingFloor: "No job found waiting on model cooldown, model window or subscription quota, and one may be missing.",
  proposalsUnread: "The doctor results could not be read, so the model proposals are not known.",
  lease: "Run this command on the host. Its deployment lease holds every other start. One flow, at most 10 runs.",
  // Issue #1293 (PR 6c): a canary is a button. A worker that stops or restarts now ends its child with a SIGTERM and a
  // grace, in which the canary stops its replay's container and gives the lease back, so the host's worker runs it.
  canaryRun: "Run it on the host that kept the source runs: that host's worker replays them after a preview, paid up to the cap you set, holding every start in the fleet while it runs. A canary tries a first-party Anthropic or OpenAI model on the local Docker venue.",
  canaryNoHost: "No host is known here to run it on.",
});
const array = (v) => Array.isArray(v) ? v : [];
/**
 * Why the jobs listed as waiting on a model are a floor, from the marks the view carries beside its list (issue #1037,
 * `waitingMarks`: the waiting read's own), in the words every reader of the waiting set shares (`waitingFloor`); null
 * over a read that is whole.
 */
const waitingFloorOf = (m) => (m?.waitingMarks !== null && typeof m?.waitingMarks === "object" ? waitingFloor({ rows: [], ...m.waitingMarks }) : null);
const model = (view) => view?.data?.models ?? { state: "unreadable", roles: [], models: [], cooldowns: [], proposals: [], canaries: [], banners: [], waiting: [], recentFallbacks: [] };
// A page that could not read the deployment offers no change (issue #988, `changesOffered`).
const acts = (view) => changesOffered(view);
const code = (text) => html`<span class="code md-ref">${text}</span>`;
const amount = (v) => Number.isFinite(v) ? new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }).format(v) : "Not known";
const usd = (v) => Number.isFinite(v) ? `$${v.toFixed(2)}` : "Not known";
const micros = (v) => Number.isFinite(v) ? usd(v / 1e6) : "Not known";
const scopeWord = (s) => s === "default" ? "Default" : `Project ${s}`;
const rowLink = (view, t) => html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, `Row ${t.number ?? t.index + 1}`)}</a>`;
const runLink = (id) => html`<a class="link code md-ref" href="${`/run?id=${encodeURIComponent(id)}`}">${id}</a>`;
/**
 * A list's empty sentence, drawn only over a read that showed emptiness (issue #962): `unread` is the sentence for a
 * list whose own read was not made, which an empty list would otherwise state as "none".
 */
function empty(m, sentence, unread = null) { return html`<p class="md-foot">${m.state === "unreadable" ? "This source is unavailable. Reload to try again." : unread ?? sentence}</p>`; }
function fallbackRefs(role) { return array(role.fallbackModels).map((item) => typeof item === "string" ? item : item.ref); }
function field(id, name, label, value, hint = null, required = false) {
  return ui.field({ id, label, hint, control: html`${ui.input({ id, name, value, code: true, required, ...(hint ? { describedBy: `${id}-hint` } : {}) })}<p class="field__err" data-field-error="${name}" hidden role="alert"></p>` });
}
function hidden(name, value, type = null) { return html`<input type="hidden" name="${name}" value="${type === "json" ? JSON.stringify(value) : value}"${type ? html` data-type="${type}"` : null}>`; }
function scopeOptions(m) { return [...new Set(["default", ...array(m.scopes), ...array(m.roles).map((r) => r.scope)])].map((s) => ({ value: s, label: scopeWord(s) })); }
/** One ordinary role form serves Edit, Add and Adopt. Adoption supplies identity and a server digest, never numbers. */
/**
 * Issue #1293 (PR 6c): Run canary for one canary's role, candidate and flow, on the host a person picks (the one that kept
 * the runs it replays), with the cap and how many runs; previewed by that host's worker, paid, a person's alone. The
 * command stays folded below it.
 */
function canaryRunForm(view, c, index) {
  const fold = ui.fallback([["pi-dispatch", "canary", "--role", c.role, "--model", c.candidate, "--flow", c.flow, "--cap-usd", "<cap-usd>", "--count", "1"]], { host: `Replace <cap-usd> with the new experiment's total dollar cap before running. ${MODELS_WORDS.lease}` });
  const hosts = settingHosts(view);
  if (hosts.length === 0) return html`<p class="md-foot">${MODELS_WORDS.canaryNoHost}</p>${fold}`;
  const id = `md-run-${index}`;
  const fields = html`${ui.field({ label: "Host", id: `${id}-host`, control: ui.select({ id: `${id}-host`, name: "host", options: hosts, value: hosts[0] }) })}${ui.field({ label: "Cap, in dollars, for all its runs", id: `${id}-cap`, control: ui.input({ id: `${id}-cap`, name: "capUsd", value: typeof c.suggestedCapUsd === "string" ? c.suggestedCapUsd : null, code: true, required: true }) })}${ui.field({ label: "Runs, 1 to 10", id: `${id}-count`, control: ui.input({ id: `${id}-count`, name: "count", type: "number", value: "1" }) })}`;
  return html`<p class="md-foot">${MODELS_WORDS.canaryRun}</p>${ui.actForm({ action: "host-canary", hidden: [["role", c.role], ["model", c.candidate], ["flow", c.flow]], label: "Run canary", icon: "rerun", fields })}${fold}`;
}

export function modelRoleForm(m, { role = null, canary = null, key = "new" } = {}) {
  const id = `md-${key}`;
  const scope = role?.scope;
  const roleName = canary?.role ?? role?.role ?? "";
  const candidate = canary?.candidate ?? role?.model ?? "";
  const identity = canary ? { role: canary.role, candidate: canary.candidate, flow: canary.flow, digest: canary.digest } : null;
  const scopes = canary && array(canary.scopes).length ? array(canary.scopes).map((s) => ({ value: s, label: scopeWord(s) })) : scopeOptions(m);
  return html`<form class="act md-form" data-action="model-role-edit" autocomplete="off"><fieldset data-config-controls disabled>${scope ? hidden("scope", scope) : ui.field({ id: `${id}-scope`, label: "Scope", hint: canary ? "Choose which scope adopts this candidate. A canary does not choose it for you." : "Default applies unless a project overrides this role.", control: ui.select({ id: `${id}-scope`, name: "scope", value: "", options: [{ value: "", label: "Choose a scope" }, ...scopes], required: true }) })}${role || canary ? html`${hidden("role", roleName)}<p class="md-fixed">Role ${code(roleName)}${scope ? html` in ${scopeWord(scope)}` : null}</p>` : field(`${id}-role`, "role", "Role", "", "A free role name, at most 16 roles per scope.", true)}${field(`${id}-model`, "model", "Model", candidate, "Use provider/model. The preview verifies the configured catalog.", true)}<div class="field"><label for="${`${id}-fallbacks`}">Fallbacks, in order</label><input class="input input--code" id="${`${id}-fallbacks`}" name="fallbackModels" data-type="list" value="${canary ? "" : fallbackRefs(role ?? {}).join(", ")}" aria-describedby="${`${id}-fallbacks-hint`}"><p class="field__hint" id="${`${id}-fallbacks-hint`}">Comma or space separated provider/model references. Blank means no role fallbacks.</p></div>${canary ? null : html`<div class="field"><label for="${`${id}-candidates`}">Other candidates, in order</label><input class="input input--code" id="${`${id}-candidates`}" name="candidates" data-type="list" value="${array(role?.candidates).slice(1).map((c) => (typeof c === "string" ? c : c.ref)).join(", ")}" aria-describedby="${`${id}-candidates-hint`}"><p class="field__hint" id="${`${id}-candidates-hint`}">Each host takes the first of the model and these that it has: a subscription, a key or a local model. Blank means the model alone. Not with fallbacks.</p></div>`}${identity ? hidden("canary", identity, "json") : null}${ui.btn({ label: "Preview the change", type: "submit", kind: "primary" })}</fieldset><noscript><p class="md-foot">${MODELS_WORDS.noScript}</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form>`;
}
function removal(role) { return html`<form class="act md-remove" data-action="model-role-edit"><fieldset data-config-controls disabled>${hidden("scope", role.scope)}${hidden("role", role.role)}${hidden("remove", true, "json")}${ui.btn({ label: `Preview removing ${role.role}`, type: "submit", kind: ["sm", "ghost"] })}</fieldset><p class="field__err" data-form-error hidden role="alert"></p></form>`; }
function roleConflictSentence(b) {
  return ({ "model-role-unknown": "This trigger names a role that is undeclared in this scope. Declare it in the triggers-file role map or change the trigger before its next pickup.", "model-role-provider-conflict": "This trigger's provider conflicts with its role model. Align the trigger provider with the role model before its next pickup.", "model-roles-invalid": "This trigger's role-expanded model policy is invalid. Keep fallbacks on the role or the trigger, never both, and keep the expanded model list within 16 models." })[b.reason] ?? "Pickup refuses this trigger's model-role policy. Review the triggers-file role map, provider and fallback lists.";
}
export function modelsProblems(view) {
  const m = model(view);
  const notes = array(m.coverage?.notes);
  return html`${m.state === "unreadable" ? ui.banner({ status: "attention", title: "Models unavailable", body: m.configProblem ? MODELS_WORDS.fileProblem(m.configProblem) : MODELS_WORDS.unreadable }) : null}${array(m.banners).map((b) => b.kind === "pool-cannot-run" ? poolCannotRunBanner(view, b) : ui.banner({ status: "attention", title: b.title ?? ({ "radius-cost-cap": "A capped Radius model cannot start", "role-conflict": "A trigger conflicts with its model role", "configuration-unavailable": "Model policy unavailable", "catalog-unavailable": "Model catalog unavailable", "cooldowns-unavailable": "Cooldowns unavailable" })[b.kind] ?? "Model configuration needs attention", body: html`${b.label ?? b.message ?? ({ "role-conflict": roleConflictSentence(b), "radius-cost-cap": "Radius cannot be bounded by a per-job dollar cap. Choose a provider with a locally bounded API for capped work.", "configuration-unavailable": "Check the reviewed triggers, projects and settings files; role routing is not known.", "catalog-unavailable": "Check the global pi model catalog overlay; price status is not known.", "cooldowns-unavailable": "Check Valkey and Reload; current cooldowns are not known." })[b.kind] ?? "Run pi-dispatch doctor on this host and review the model configuration."}${b.fix ? html` Fix: ${b.fix}` : null}${b.projectUnknown ? html` ${MODELS_WORDS.possibleProject}` : null}${array(b.triggers).length ? html` ${b.triggers.map((t) => rowLink(view, typeof t === "number" ? { index: t } : t))}` : Number.isInteger(b.index) ? html` ${rowLink(view, { index: b.index })}` : null}` }))}${m.partial ? ui.banner({ status: "attention", sm: true, title: "Partial model information", body: notes.length ? notes.join(" ") : "This view uses bounded retained observations. Missing history and pending pickup checks limit what is known." }) : null}`;
}
/** Issue #1293 (PR 7): who changes the role map, and where. It said the map was modelRoles in the triggers file. */
export const MODELS_ROLE_MAP_TEXT = "Only a person changes the role map, here: each change is previewed, confirmed and audited, and no tool can make one.";
export function modelsRoles(view) {
  const m = model(view);
  const rows = array(m.roles).map((r, index) => [html`<b>${r.role}</b><small class="md-scope">${scopeWord(r.scope)}</small>`, array(r.candidates).length ? html`<ol class="md-fallbacks" aria-label="${`Candidates for ${r.role}, the first each host has, the next of its kind while one is at its limit`}">${array(r.candidates).map((c) => html`<li>${code(typeof c === "string" ? c : c.ref)}${typeof c !== "string" && c.priced === false ? html` ${ui.badge("attention", "Unpriced")}` : null}</li>`)}</ol><small class="md-scope">Each host takes the first it has; one at its limit gives way to the next of its kind</small>` : code(r.model), array(r.fallbackModels).length ? html`<ol class="md-fallbacks">${array(r.fallbackModels).map((f) => html`<li>${code(typeof f === "string" ? f : f.ref)}${typeof f !== "string" && (f.skipped || f.priced === false) ? html` ${ui.badge("attention", "Skipped: unpriced")}` : null}</li>`)}</ol>` : html`<span class="muted">None</span>`, html`<ul class="md-trigger-list">${array(r.triggers).map((t) => html`<li>${rowLink(view, t)}${t.flow ? html` · ${code(t.flow)}` : " · no flow"}${t.project ? html` · ${t.project}` : null}${t.projectUnknown ? html`<small class="md-scope">${MODELS_WORDS.possibleProject}</small>` : null}</li>`)}</ul>${array(r.triggers).length ? null : html`<span class="muted">No trigger names this scoped role</span>`}`, acts(view) ? html`<a class="link" href="${`#md-editor-row-${index}`}" data-model-edit="${`md-editor-row-${index}`}">Edit</a>` : null]);
  return ui.card({ title: "Model roles", sub: "default, then project overrides", flush: true, body: html`${ui.tbl({ caption: "Model roles by scope", heads: ["Role and scope", "Model", "Fallbacks, in order", "Triggers and flows", ...(acts(view) ? ["Actions"] : [])], rows: rows.map((r) => acts(view) ? r : r.slice(0, 4)), stack: true, empty: empty(m, "No model roles are configured.") })}${acts(view) ? array(m.roles).map((r, index) => html`<details class="md-editor md-role-editor" id="${`md-editor-row-${index}`}"><summary class="link">Edit ${scopeWord(r.scope)} / ${r.role}</summary>${modelRoleForm(m, { role: r, key: `row-${index}` })}${removal(r)}</details>`) : null}<p class="md-foot">${MODELS_WORDS.agents} ${MODELS_ROLE_MAP_TEXT}</p>${acts(view) && m.state !== "unreadable" ? html`<details class="md-editor md-add"><summary class="link">Add a role or project override</summary>${modelRoleForm(m)}</details>` : null}${canAct(view) && !changesOffered(view) ? html`<p class="muted">${noChangeText(view)}</p>` : null}` });
}
function forecast(next, primary) {
  return html`${next?.kind === "direct" ? html`No fallback: its jobs start on ${code(next.model ?? primary)}.` : next?.kind === "candidate" ? html`First candidate by price and cooldown: ${code(next.model)}.` : next?.kind === "waiting" ? "No candidate has room now; its failover jobs wait." : "The next candidate is not known."}${next?.reason === "cooldowns-unavailable" ? " Cooldown data could not be read." : next?.reason === "model-failover-no-candidate" ? " No known, priced candidate was observed." : null}`;
}
function groupLinks(view, group) {
  const unique = new Map();
  for (const t of array(group.triggers)) { const trigger = typeof t === "number" ? { index: t } : t; if (!unique.has(trigger.index)) unique.set(trigger.index, trigger); }
  return [...unique.values()].map((t, i) => html`${i ? ", " : null}${rowLink(view, t)}`);
}
/**
 * Cooling down: each configured model a provider's refusal put in its cooldown, until when, and (issue #1337) a person's
 * Clear cooldown, whose preview names the model, its end and the jobs that wait on it.
 */
export function modelsCooldowns(view) {
  const m = model(view);
  return ui.card({ title: "Cooling down", sub: "configured models only", body: html`${array(m.cooldowns).length ? html`<ul class="md-ms">${array(m.cooldowns).map((c) => html`<li class="md-cool">${ui.tile("attention", { icon: "clock", sm: true })}<div><b>${code(c.ref)}</b><p class="md-foot">${providerFailureWords(c.kind)}. Cooling${typeof c.login === "string" ? html` on the login ${code(c.login)}` : null} until <span class="tnum">${exactTimeHtml(c.until)}</span>.</p>${acts(view) ? ui.actForm({ action: "cooldown-clear", hidden: [["model", c.ref]], label: "Clear cooldown", kind: ["sm"] }) : null}</div></li>`)}</ul>` : empty(m, "No configured failover model is cooling down.", m.cooldownsUnread === true ? MODELS_WORDS.cooldownsUnread : null)}<ul class="md-next">${array(m.roles).map((r) => html`<li><b>${scopeWord(r.scope)} / ${r.role}</b>${array(r.fallbackGroups).length ? array(r.fallbackGroups).map((g) => html`<p>${groupLinks(view, g)}: ${forecast(g.next, r.model)}</p>`) : html`<p>${forecast(r.next, r.model)}</p>`}</li>`)}</ul>${array(m.roles).some((r) => (array(r.fallbackGroups).length ? r.fallbackGroups : [r]).some(g => g.next?.kind !== "direct")) ? html`<p class="md-foot">${MODELS_WORDS.next}</p>` : null}${array(m.waiting).length ? html`<p class="md-foot"><a class="link" href="/system#p-ws-line">${waitingFloorOf(m) === null ? "" : "At least "}${array(m.waiting).length} jobs wait on model cooldown, model window or subscription quota</a>.${waitingFloorOf(m) === null ? "" : ` ${waitingFloorOf(m).text}`}</p><ul class="md-waiting">${array(m.waiting).map((w) => html`<li><a class="link code md-ref" href="/system#p-ws-line">${w.jobId ?? w.id}</a> · ${w.why === "subscription-quota" || w.reason === "subscription-quota" ? `subscription quota. ${subscriptionResetSentence(w.resetAt)}` : w.why === "subscription-reserve" || w.reason === "subscription-reserve" ? `subscription quota reserve. ${subscriptionResetSentence(w.resetAt)}` : w.why === "model-window" || w.reason === "model-window" ? "model dollar window" : "model cooldown"}</li>`)}</ul>` : empty(m, "No retained jobs are waiting on model cooldown, model window or subscription quota.", m.waitingUnread === true ? MODELS_WORDS.waitingUnread : waitingFloorOf(m) === null ? null : `${MODELS_WORDS.waitingFloor} ${waitingFloorOf(m).text}`)}${array(m.recentFallbacks).map((r) => html`<p class="md-note">${runLink(r.jobId)} ${r.sentence ?? modelChoiceSentence(r)}</p>`)}` });
}
// Issue #996: "equal probability" only while no pool is weighted; a weighted pool's candidates each show their share of the whole pool.
const BLOCKER_WORDS = Object.freeze({ "cooling-down": "Cooling down", "window-full": "Dollar window full", "unpriced": "Unpriced", "unknown-model": "Unknown model", "policy-refused": "Trigger policy refused", "available": "No observed price or model-window blocker" });
/** Issue #1108: a check line's icon by its state's tone, and a stale result's clock. */
const CHECK_ICON = Object.freeze({ ok: "done", attention: "attention", failed: "failed", idle: "info" });
export const POOLS_WORDS = Object.freeze({
  lead: "Each candidate is checked before a run draws it. Where the provider has a free read, doctor makes it on every run with the worker's own key. Otherwise a candidate stays Not checked until you start a paid check: one short call to each, its cap per call left blank for the least that admits every candidate, which the preview names.",
  foot: "A check tells you; it never takes a candidate out of the pool, which a person changes on its trigger's page. A run that draws a candidate that cannot run still ends after one call, and the pool skips it while it cools down.",
});
function checkLine(check) {
  const tone = check?.tone ?? "idle";
  return html`<span class="${`md-check tone-${tone}`}">${ui.icon(check?.state === "old-result" ? "clock" : CHECK_ICON[tone] ?? "info")}<span>${check?.text ?? "Not checked"}</span></span>`;
}
function poolCannotRunBanner(view, b) {
  const rows = array(b.triggers);
  return ui.banner({ status: "failed", title: "A pool candidate cannot run", body: html`${code(b.ref)}: ${b.text}. A run of ${rows.map((t, i) => html`${i ? (i === rows.length - 1 ? " or " : ", ") : null}${rowLink(view, t)}`)} that draws it ends after one call.` });
}
/**
 * Issue #1108: Check row N, a paid call to each candidate of one pool (`model-pool-check`), for an operator on a console
 * that offers changes. It runs where the row's jobs run (the preview says where); a blank cap is the least that admits
 * every candidate, which the preview names.
 */
function poolCheckForm(pool) {
  const id = `md-pool-${pool.index}`;
  return html`<form class="act md-form md-pool-check" data-action="model-pool-check" autocomplete="off"><fieldset data-config-controls disabled>${hidden("index", pool.index, "int")}${ui.field({ id: `${id}-cap`, label: "Cap per call", control: ui.input({ id: `${id}-cap`, name: "capUsd", value: "", code: true, placeholder: "blank: least" }) })}${ui.btn({ label: `Check row ${pool.number ?? pool.index + 1}`, type: "submit", kind: "paid", icon: "spend" })}</fieldset></form>`;
}
/**
 * Issue #1298, a pool picking up the slack: how many of a pool's candidates are at a limit now (cooling down or out of
 * dollar-window room), each with when its cooldown ends where one was read, and what that means: the others of the same
 * billing kind take the work, and a job that drew a limited one before its run started draws again among them; when
 * every candidate is at a limit, runs wait for the first to free up. Null when none is.
 */
function poolSlackLine(pool, m) {
  const candidates = array(pool.candidates);
  const limited = candidates.filter((c) => c.state === "cooling-down" || c.state === "window-full");
  if (limited.length === 0) return null;
  const untilOf = (ref) => array(m.cooldowns).find((c) => c.ref === ref)?.until ?? null;
  const named = limited.map((c, i) => html`${i === 0 ? null : ", "}${code(c.ref)} ${c.state === "window-full" ? "dollar window full" : "cooling down"}${c.state === "cooling-down" && untilOf(c.ref) !== null ? html` until ${exactTimeHtml(untilOf(c.ref))}` : null}`);
  // The others that can take a run: those this page observed no blocker for. Their billing kind is not on this card, so
  // the line says the rule rather than claiming a move: a job never crosses from a subscription to a key or the reverse.
  const free = candidates.filter((c) => c.state === "available").length;
  const then = free === 0
    ? "No other candidate is free of a blocker: new runs wait for the first to free up."
    : `${free} other${free === 1 ? " is" : "s are"} free of an observed blocker: a new run draws among them, and a job that drew a limited one before its run started draws again among those of its own billing kind (never from a subscription to a key, or back), or waits.`;
  return html`<p class="md-note">${`${limited.length} of ${candidates.length} at a limit`} (${named}). ${then}</p>`;
}

export function modelsPools(view) {
  const m = model(view);
  const pools = array(m.randomPools);
  if (!pools.length) return null;
  const weighted = pools.some(pool => pool.weighted === true);
  const chooses = weighted ? "A new run chooses one eligible candidate: by the share shown beside each candidate of a weighted pool, and with equal probability in a pool without weights. A share is of the whole pool; a candidate that cannot run at pickup leaves that draw, and the others keep their relative shares." : "A new run chooses one eligible candidate with equal probability.";
  const body = html`<p class="md-foot">${POOLS_WORDS.lead}</p>${pools.map(pool => html`<div class="md-pool"><div class="md-pool__h">${rowLink(view, pool)}${pool.flow ? html`<span class="muted">flow</span><b>${pool.flow}</b>` : null}<span class="muted">${`· random, ${array(pool.candidates).length} candidate${array(pool.candidates).length === 1 ? "" : "s"}`}</span></div>${poolSlackLine(pool, m)}${acts(view) ? poolCheckForm(pool) : null}${ui.tbl({ caption: `Row ${pool.number ?? pool.index + 1} pool candidates`, heads: ["Candidate", "Plan or key", "Share now", "What stops it now", "Draws today", "Check", "How it was checked"], stack: true, rows: array(pool.candidates).map(candidate => ({ mark: candidate.stoppedBy ? "attention" : ["failed", "attention"].includes(candidate.check?.tone) ? candidate.check.tone : null, cells: [html`${code(candidate.ref)}<small class="md-scope">${pool.weighted === true && Number.isSafeInteger(candidate.share) ? `${modelShareText(candidate.share)} share · ` : null}${BLOCKER_WORDS[candidate.state] ?? "Not known"}</small>`, candidate.planOrKey ?? "-", candidate.stoppedBy ? "0% (left out)" : Number.isSafeInteger(candidate.shareNow) ? modelShareText(candidate.shareNow) : "-", candidate.stoppedBy ?? "Nothing observed", Number.isSafeInteger(candidate.drawsToday) ? String(candidate.drawsToday) : "-", checkLine(candidate.check), html`<span class="md-how">${candidate.check?.how ?? null}</span>`] })) })}</div>`)}<p class="md-foot">${chooses} This page shows the pool and observed blockers; it never predicts the next model. Credentials, subscription limits, egress, dollar windows and endpoint room are checked at pickup. An unknown limit is not proof of room.</p><p class="md-foot">${POOLS_WORDS.foot}</p>${array(m.recentRandom).map(record => html`<p class="md-note">${runLink(record.jobId)} ${modelChoiceSentence(record)}</p>`)}`;
  return ui.card({ title: "Random model pools", sub: "checked before a run draws them", body });
}
function modelStateBadge(row) {
  if (["cooldown", "cooling", "cooling-down"].includes(row.state)) return ui.badge("attention", "Cooling down", { icon: "clock" });
  if (row.state === "policy-refused") return ui.badge("attention", "Trigger policy refused", { icon: "refused" });
  if (row.state === "window-full") return ui.badge("attention", "Dollar window full", { icon: "spend" });
  if (row.state === "unpriced") return ui.badge("attention", "Unpriced");
  if (row.state === "unknown" || row.known !== true || row.priced === null) return ui.badge("idle", "Not known", { icon: "info" });
  return ui.badge("ok", "Configured");
}
export function modelsInUse(view) {
  const m = model(view);
  return ui.card({ title: "Models in use", sub: "configured models and observed limits", body: html`${array(m.models).length ? html`<ul class="md-ms">${array(m.models).map((r) => html`<li class="md-m"><div class="md-m__t"><b>${code(r.ref)}</b><small>${r.provider} · ${r.known === false ? "Unknown model" : r.priced === true ? "Priced for failover" : r.priced === false ? "Unpriced: skipped as a fallback" : "Price status unavailable"}</small><ul class="md-windows">${array(r.windows).map((w) => html`<li>${w.scope} · ${w.window}: ${w.unavailable ? "Spend unavailable" : micros(w.spentMicros)} of ${micros(w.capMicros)}</li>`)}</ul>${array(r.windows).length ? null : html`<small>No model-specific dollar windows are configured; other deployment and scope caps still apply.</small>`}</div>${modelStateBadge(r)}</li>`)}</ul>` : empty(m, "No role, fallback or trigger names a model.")}` });
}
function metricRows(c) { const v = c.candidateStats ?? {}, s = c.sourceStats ?? {}; return [["Cost per run", usd(s.costPerRun), usd(v.costPerRun)], ["Completed", `${s.completed ?? 0} of ${s.runs ?? 0}`, `${v.completed ?? 0} of ${v.runs ?? 0}`], ["Turns, average", amount(s.averageTurns), amount(v.averageTurns)], ["Tokens, average", amount(s.averageTokens), amount(v.averageTokens)]]; }
export function modelProposalSentence(p) {
  return ({ retirement: `Model ${p.model} for ${p.scope} / ${p.role} is deprecated or retiring. Review a replacement before changing the role.`, "newer-sibling": `A newer sibling ${p.candidate} is available for ${p.scope} / ${p.role}, currently ${p.model}. Compare it with a capped canary.`, "cheaper-route": `Declared route ${p.candidate} may cost less than ${p.model}. Compare the retained runs before changing a role.`, "catalog-checked": `Doctor checked the ${p.provider} catalog.`, unavailable: "Doctor could not inspect model proposals on this host. Run doctor there to inspect the source." })[p.kind] ?? "Doctor published a model proposal; inspect its check on the host.";
}
export function modelsProposals(view) {
  const m = model(view);
  return ui.card({ title: "Proposals and canaries", sub: "doctor checks per host, retained run comparisons", body: html`${array(m.proposals).length ? html`<ul class="md-proposals">${array(m.proposals).map((p) => html`<li><p><b>${p.host}</b> · ${p.stale ? "stale doctor result" : "doctor"}${p.at ? html` · ${timeHtml(p.at, view.now)}` : null}</p><p>${p.label ?? modelProposalSentence(p)}${p.fix ? html` Fix: ${p.fix}` : null}</p></li>`)}</ul>` : empty(m, "No model proposals were published by doctor.", m.proposalsUnread === true ? MODELS_WORDS.proposalsUnread : null)}${array(m.canaries).map((c, index) => html`<article class="md-prop"><h3>${code(c.candidate)} for ${c.role}</h3><p class="md-foot">Flow ${code(c.flow)}. Retained candidates and their source runs; completion is the recorded outcome, not a quality judgement.</p>${c.partial ? ui.banner({ status: "attention", title: "Partial canary comparison", sm: true, body: "Some source records or complete meter evidence are missing. Incomplete or unmetered costs are excluded from exact cost averages. Unknown cost, turns or tokens are not zeroes; each average uses its own known values only." }) : null}${ui.tbl({ caption: `Canary for ${c.role}, ${c.flow}`, heads: ["Observed metric", "Source runs", "Candidate"], rows: metricRows(c), stack: true })}<p class="md-foot">Known cost: ${c.sourceStats?.knownCosts ?? 0} source and ${c.candidateStats?.knownCosts ?? 0} candidate runs. Known turns: ${c.sourceStats?.knownTurns ?? 0} source and ${c.candidateStats?.knownTurns ?? 0} candidate runs. Known tokens: ${c.sourceStats?.knownTokens ?? 0} source and ${c.candidateStats?.knownTokens ?? 0} candidate runs.</p><ul class="md-sources">${array(c.rows).map((r) => html`<li>Candidate ${runLink(r.jobId)}, source ${r.source ? runLink(r.sourceJobId) : html`${code(r.sourceJobId)} (source unavailable)`}</li>`)}</ul><p class="md-foot"><a class="link" href="${typeof c.whatIf === "string" && c.whatIf.startsWith(`${hrefOf("insights-breakdown")}?`) ? c.whatIf : `${hrefOf("insights-breakdown")}?${new URLSearchParams({ whatif: c.candidate, flow: c.flow })}`}">What if this model handled the flow?</a></p>${acts(view) ? html`<details class="md-editor md-adopt"><summary class="link">Adopt for ${c.role}</summary><p class="md-foot">Choose the scope, then review the diff and this canary's numbers. Nothing runs now; recovery keeps its model.</p>${modelRoleForm(m, { canary: c, key: `canary-${index}` })}</details><h4 class="md-run-more">Run more</h4>${canaryRunForm(view, c, index)}` : null}</article>`) }${array(m.canaries).length ? null : empty(m, "No retained canary records are available.")}<p class="md-foot">History covers at most ${m.coverage?.days ?? 30} days and ${m.coverage?.records ?? 0} retained records. Missing history is never evidence of a free or successful canary.</p>` });
}
export const MODELS_PANELS = Object.freeze([["p-model-problems", modelsProblems], ["p-roles", modelsRoles], ["p-model-pools", modelsPools], ["p-cooldowns", modelsCooldowns], ["p-models", modelsInUse], ["p-subscription-quota", modelsSubscriptionQuota], ["p-proposals", modelsProposals]]);
