/** One person-only key editor; the shared inventory and help contain no credential values. */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { wfCard } from "./automation-page.mjs";
import { field } from "./config-ui.mjs";
import { providerHelp, PRIMARY_PROVIDER_HELP } from "../../provider-help.mjs";
import { DECLARED_KEY_NOTES, declaredKeysView, providerInventoryView, providerKeyReasonParts } from "../../provider-inventory.mjs";
import { setupFacts } from "../../setup-view.mjs";
import { hrefOf } from "../addresses.mjs";
import { hostSecretForm, settingHosts, triggerNameAt } from "./common.mjs";

const GUIDED = PRIMARY_PROVIDER_HELP;
const STATUS = Object.freeze({ configured: ["ok", "Set in deployment"], missing: ["idle", "Not set"], managed: ["idle", "Managed subscription"], shadowed: ["attention", "Other credential takes precedence"], unknown: ["attention", "Source unknown"], unsupported: ["idle", "Provider setup required"] });
// Issue #1068: a configured row whose slot is unset is configured by the shared variable pi reads in its place.
const FALLBACK_BADGE = Object.freeze(["ok", "Shared key set"]);
const SOURCE = Object.freeze({ "deployment-env": "Set on this host. Presence does not verify that a key works.", managed: "A managed subscription binding selects the credential. Review its host-owned connection below.", shadowed: "A different credential source takes precedence. Review it on the deployment host before changing this slot.", "pi-fallback": "No deployment key is set. The configured host pi-login fallback may supply a credential.", "fallback-key": "This slot is not set. The variable pi reads in its place is set; presence does not verify that a key works.", missing: "No key is declared for this slot.", unknown: "The credential source could not be established safely. Check the deployment on its host.", special: "This provider needs its own authentication setup instead of a general API-key paste." });
// A variable name in a sentence, set as the slot's own key is, so a long one wraps rather than widening a phone's page.
const keyName = key => html`<span class="code pk-key">${key}</span>`;
const name = provider => providerHelp(provider).label === "Custom provider" ? provider : providerHelp(provider).label;
const can = (view, action) => view.role === "operator" && !view.readOnly && setupFacts(view.data?.setup, { role: view.role }).actions.includes(action);
const actionFor = mode => mode === "replace" ? "setup-provider-key-replace" : "setup-provider-key";
const guideId = provider => `provider-help-${provider}`;
// A cron trigger by its id, the name doctor gives it; any other, a watch rule included, by its row. The id may be long
// and unbroken, so it wraps as the slot's own key does (`pk-key`). Issue #1029: a trigger that reaches the slot only
// through a role model says which, since its jobs run on another provider.
const VIA = Object.freeze({ decide: " (for its decide model)", auxiliary: " (for its auxiliary model)" });
const triggerLink = (view, t) => html`<a class="link" href="${hrefOf("trigger", { index: t.index })}">${triggerNameAt(view, t.index, null) ?? (t.cron ? html`cron <span class="code pk-key">${t.cron}</span>` : `trigger ${t.index + 1}`)}</a>${Object.hasOwn(VIA, t.via ?? "") ? VIA[t.via] : null}`;
// Issue #1013: an answer rule by its id, the zeroTouch block by name, each with the role model it reaches the slot by alone.
const HOLDER_VIA = Object.freeze({ decision: " (for its decision model)", grouping: " (for its grouping model)" });
const holderName = h => html`${h.zeroTouch ? "the zeroTouch block" : html`answer rule <span class="code pk-key">${h.rule}</span>`}${Object.hasOwn(HOLDER_VIA, h.via ?? "") ? HOLDER_VIA[h.via] : null}`;
// `listed`'s rule (words.mjs) over markup, so a link stays a link: "a", "a and b", "a, b and c".
const listedHtml = parts => parts.map((part, n) => html`${n === 0 ? null : n === parts.length - 1 ? " and " : ", "}${part}`);

/**
 * Issue #1000: the triggers that bring their own key for this slot (`declaredKeysView`), by name and the variable,
 * never a value. The row's badge and source sentence are this host's sources alone, so without this a slot can read
 * Not set while triggers spend on it with their own key, or name the deployment key while some of them use another.
 * Issue #1029: "every call their jobs make to this provider", not "their jobs on this provider", since a watch rule's
 * classifier and an auxiliary model spend the key from a job that runs on another provider.
 * Where this host is known to refuse those jobs, the line says so instead: a row this console shows as managed (its
 * subscription check comes first, so the declared name stays reserved) and a variable this host's PI_FORWARD_ENV names
 * (the operator's host value claims it); an unread forward list leaves that open, and the line says on what. Other
 * hosts decide that for themselves, which the card says once.
 * Issue #1013: the answer rules and the zeroTouch block that declare the variable in their own `secrets` follow the
 * triggers, the same way and on the same terms; a slot no trigger binds reads as before for them alone.
 */
function declaredLine(view, item, own) {
  if (!own) return null;
  const holders = own.holders ?? [];
  const bound = own.triggers.length + own.more;
  const one = bound + holders.length === 1;
  const binds = bound > 0 ? html`${listedHtml([...own.triggers.map((t) => triggerLink(view, t)), ...(own.more ? [`${own.more} more`] : [])])} ${bound === 1 ? "binds" : "bind"} <span class="code pk-key">${item.key}</span> in run.secrets` : null;
  const declares = holders.length > 0 ? html`${listedHtml(holders.map(holderName))} ${holders.length === 1 ? "declares" : "declare"} ${binds ? "it" : html`<span class="code pk-key">${item.key}</span>`} in ${holders.length === 1 ? "its" : "their"} secrets` : null;
  const who = binds && declares ? html`${binds}, and ${declares}` : binds ?? declares;
  const theirs = one ? "its" : "their";
  if (item.status === "managed") return html`<p class="pk-note" data-provider-declared="refused">${who}, but this host binds the provider to a subscription, so it refuses ${theirs} jobs before they spend.</p>`;
  if (own.forwarded === true) return html`<p class="pk-note" data-provider-declared="refused">${who}, but this host's PI_FORWARD_ENV names it too, so it refuses ${theirs} jobs before they spend.</p>`;
  // This host's forward list unread: the key is spent unless this host refuses, which the card's note says is not known.
  if (own.forwarded === null) return html`<p class="pk-note" data-provider-declared="unknown">${who}, so every call ${theirs} jobs make to this provider spends that key, not this host's credential, unless this host's PI_FORWARD_ENV names it.</p>`;
  return html`<p class="pk-note" data-provider-declared="spent">${who}, so every call ${theirs} jobs make to this provider spends that key, not this host's credential.</p>`;
}

/** Once per card: what a spent line cannot know, and why a line may be missing or too wide (`DECLARED_KEY_NOTES`). */
function declaredNotes(inventory, declared) {
  const spent = inventory.rows.some(item => item.key && declared.slots.has(item.key) && item.status !== "managed" && declared.slots.get(item.key).forwarded !== true);
  const notes = [...(spent ? ["A trigger's own key is the triggers file's answer: another worker host refuses those jobs before they spend where its own PI_FORWARD_ENV names the variable or it binds the provider to a subscription. This page reads only this host's."] : []), ...declared.notes.map(note => DECLARED_KEY_NOTES[note])];
  return notes.map(text => html`<p class="pk-note" data-provider-declared-note>${text}</p>`);
}

function guide(provider) {
  const help = providerHelp(provider);
  return html`<details class="pk-guide" id="${guideId(provider)}" data-provider-help="${provider}"><summary>${help.kind === "api-key" ? "Find or create an API key for" : "Set up"} ${name(provider)}</summary><div class="pk-links">${help.url ? ui.outLink({ href: help.url, label: help.kind === "api-key" ? `Get API key at ${help.label}` : `Open ${help.label} setup`, btn: "sm" }) : null}${ui.outLink({ href: help.docsUrl, label: GUIDED.includes(provider) ? "Official guide" : "Setup guide" })}</div><ol>${help.steps.map(step => html`<li>${step}</li>`)}</ol>${help.notice ? html`<p class="pk-note pk-notice">${help.notice}</p>` : null}</details>`;
}

function row(view, item, declared, elsewhere = false) {
  // Another host's card has no editor these shortcuts fill: its rows are this console's host's.
  const shortcut = !elsewhere && item.mode && can(view, actionFor(item.mode));
  return html`<li class="pk-row" data-provider="${item.provider}"><div class="pk-row__title">${ui.icon("key", { size: "sm" })}<b>${name(item.provider)}</b>${item.usage.includes("default") ? ui.chip("Default") : null}${ui.badge(...(item.status === "configured" && item.source === "fallback-key" ? FALLBACK_BADGE : STATUS[item.status]))}</div>${item.key ? html`<span class="code pk-key">${item.key}</span>` : null}<p class="pk-note">${SOURCE[item.source]}${item.providers.length > 1 ? ` Shared by ${item.providers.join(", ")}; a change affects all of them.` : null}</p>${declaredLine(view, item, item.key ? declared.slots.get(item.key) : undefined)}${providerKeyReasonParts(item) ? html`<p class="pk-note">${providerKeyReasonParts(item, keyName)}</p>` : null}${shortcut ? html`<fieldset data-config-controls disabled><button class="btn btn--ghost btn--sm" type="button" data-provider-pick="${item.provider}" data-provider-mode="${item.mode}" aria-label="${`${item.mode === "replace" ? "Replace" : "Add"} key for ${name(item.provider)}`}">${item.mode === "replace" ? "Replace key" : "Add key"}</button></fieldset>` : null}</li>`;
}

/** Which of the two a person may ask for here, `{ add, replace }`: a line's button opens the editor, so there is none where the editor takes nothing. */
export function keyChanges(view) {
  const own = settingHosts(view)[0] ?? null, elsewhere = typeof view.query?.host === "string" && view.query.host !== own;
  return { add: !elsewhere && can(view, "setup-provider-key"), replace: !elsewhere && can(view, "setup-provider-key-replace") };
}

/** The one form that adds or replaces a provider key here; Setup draws it too (#1365). */
export function providerKeyEditor(view, inventory) {
  const add = can(view, "setup-provider-key"), replace = can(view, "setup-provider-key-replace");
  if (!add && !replace) return html`<p class="pk-note pk-notice">${view.readOnly ? "This console is read-only. Use the deployment host to change keys." : view.role !== "operator" ? "An operator can add or replace provider keys." : "Browser key changes need the host setup grant. Use the deployment host or enable its explicitly granted console setup service."}</p>`;
  if (inventory.state === "unknown") return html`<p class="pk-note pk-notice">Key changes are unavailable while credential sources are unknown. Inspect the deployment on its host, then reload.</p>`;
  const choices = inventory.choices.map(choice => ({ ...choice, available: choice.supported && !inventory.rows.some(item => item.providers.includes(choice.provider) && ["managed", "shadowed", "unknown", "unsupported"].includes(item.status)) }));
  const selected = choices.find(choice => choice.provider === inventory.defaultProvider && choice.available) ?? choices.find(choice => choice.available);
  if (!selected) return html`<p class="pk-note pk-notice">No supported API-key slot is available. Follow the provider's setup guide on the deployment host.</p>`;
  const mode = add ? "add" : "replace";
  return html`<div class="pk-editor" id="provider-key-editor"><h3>Add or replace a provider key</h3><form class="act config-form pk-form" data-action="${actionFor(mode)}" data-provider-key-form autocomplete="off"><fieldset data-config-controls disabled><div class="pk-picks"><div class="field"><label for="provider-key-provider">Provider</label><select class="select" id="provider-key-provider" name="provider" required>${choices.map(choice => html`<option value="${choice.provider}" ${choice.provider === selected.provider ? html`selected` : null} ${!choice.available ? html`disabled` : null}>${name(choice.provider)}${!choice.available ? " (host review required)" : ""}</option>`)}</select><p class="field__err" data-field-error="provider" hidden></p></div><div class="field"><label for="provider-key-mode">Change</label><select class="select" id="provider-key-mode" data-provider-key-mode><option value="add" ${mode === "add" ? html`selected` : null} ${!add ? html`disabled` : null}>Add a new key</option><option value="replace" ${mode === "replace" ? html`selected` : null} ${!replace ? html`disabled` : null}>Replace an existing key</option></select></div></div><div data-provider-key-context>${choices.map(choice => html`<p class="pk-note" data-provider-context="${choice.provider}" ${choice.provider !== selected.provider ? html`hidden` : null}>${choice.key ? html`The selected slot is <span class="code">${choice.key}</span>.` : "This provider has no general API-key slot."}${choice.providers.length > 1 ? ` Shared by ${choice.providers.join(", ")}; a change affects all of them.` : null} <a class="link" href="${`#${guideId(choice.provider)}`}">Find or create this provider's key</a></p>`)}</div>${field("value", "New API key", { id: "provider-key-value", input: "password", required: true, max: 4096 })}<p class="pk-note">Only the selected provider slot changes. The default provider stays the same. A running worker needs a separate restart. Replacement needs a new value; this page keeps no previous key.</p><button class="btn btn--primary btn--sm" type="submit" data-provider-key-submit>${mode === "replace" ? "Preview replacing key" : "Preview adding key"}</button></fieldset><noscript><p class="pk-note">Enable JavaScript to preview and confirm a change. Provider status, guides and external links work without it.</p></noscript><p class="field__err" data-form-error hidden role="alert"></p></form></div>`;
}

/**
 * Issue #1293 (PR 5, `INT-HOST-SEAL-KEY`): a provider's key on another host, written by that host's own worker, sealed to
 * its key: the provider's slot picked from this console's list (the same pinned table), Add or Replace (the host's plan
 * reads its slot and refuses the other), and the restart its worker needs. Which credential a job there spends (a
 * subscription, a variable pi reads first) is that host's own to say: its doctor does.
 */
function elsewhereEditor(view, inventory, host) {
  // The default provider's slot first, as the own host's editor selects it first.
  const supported = inventory.choices.filter(choice => choice.supported && choice.key);
  const keys = [...supported.filter(choice => choice.provider === inventory.defaultProvider), ...supported.filter(choice => choice.provider !== inventory.defaultProvider)].map(choice => ({ value: choice.key, label: `${name(choice.provider)} (${choice.key})` }));
  if (keys.length === 0) return html`<p class="pk-note pk-notice">No supported API-key slot is published here to set on ${host}.</p>`;
  return html`<div class="pk-editor" id="provider-key-editor"><h3>Add or replace a provider key on ${host}</h3><p class="pk-note">${host}'s own worker writes it into its .env, sealed to its key, and restarts as you choose. Whether the slot is set there is read when you preview: Add refuses a slot that is set, Replace one that is not. Which credential its jobs spend (a subscription, a variable pi reads first) is ${host}'s to say: its doctor does.</p>${hostSecretForm(view, { id: "provider-key-remote", keys, host, set: null, cls: "pk-form" })}</div>`;
}

export function connectionsProviderKeys(view) {
  const inventory = providerInventoryView(view.data?.connections?.providerKeys);
  const declared = declaredKeysView(view.data?.connections?.providerKeys);
  const withheld = view.role === "agent" && !view.data?.connections;
  const other = [...new Set([...inventory.choices.map(choice => choice.provider), ...inventory.rows.map(item => item.provider)])].filter(provider => !GUIDED.includes(provider));
  // Issue #1293 (PR 5): the host the card changes keys on (`?host=`, as the Deployment environment card's): this console's
  // own keeps its setup child's editor; another host's worker writes a sealed key.
  const hosts = view.role === "operator" ? settingHosts(view) : [];
  const own = hosts[0] ?? null;
  const host = typeof view.query?.host === "string" && hosts.includes(view.query.host) ? view.query.host : own;
  const elsewhere = host !== null && host !== own;
  const picker = hosts.length > 1 ? html`<p class="pk-note pk-hosts">Keys of ${hosts.map((h, i) => html`${i > 0 ? " · " : ""}${h === host ? html`<b>${h}</b>` : html`<a class="link" href="${hrefOf("connections", h === own ? null : { host: h })}#p-wcc-keyall">${h}</a>`}`)}</p>` : null;
  return wfCard({ title: "Provider API keys", sub: "separate credentials, unchanged default", body: html`<p class="pk-intro">Store keys for several providers. Credentials are write-only; status describes local declarations, not a successful paid request.</p>${picker}<p class="pk-default"><b>Default provider: ${inventory.defaultProvider ?? "not published"}</b><a class="link" href="${hrefOf("settings-defaults")}#p-wdfc-xall">Change it separately in Settings</a></p>${withheld ? html`<p class="pk-note">Provider key inventory is not published in this agent view. An operator can inspect the deployment's key sources on Connections.</p>` : inventory.state !== "ready" ? ui.banner({ status: "attention", title: inventory.state === "unknown" ? "Provider key sources unavailable" : "Partial provider key sources", body: "Missing or unreadable declarations stay unknown. Check the deployment on its host before changing credentials.", sm: true }) : null}${elsewhere ? html`<p class="pk-note">The rows below are ${own ?? "this console's host"}'s own; ${host}'s are read by its worker when a change is previewed.</p>` : null}<ul class="pk-list">${inventory.rows.map(item => row(view, item, declared, elsewhere))}</ul>${declaredNotes(inventory, declared)}${inventory.rows.length || withheld ? null : html`<p class="pk-note">No provider key declaration is published.</p>`}${elsewhere ? elsewhereEditor(view, inventory, host) : providerKeyEditor(view, inventory)}<div class="pk-help"><h3>Find or create a key at the provider</h3>${GUIDED.map(guide)}${other.length ? html`<details class="pk-guide"><summary>Other provider setup guides</summary><div class="pk-help">${other.map(guide)}</div></details>` : null}</div><p class="pk-note pk-notice">Using a subscription? <a class="link" href="${hrefOf("connections-subscriptions")}">Open Subscriptions</a>. Its host sign-in is separate from API keys.</p>` });
}
