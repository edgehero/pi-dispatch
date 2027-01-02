/**
 * An always-on automation's Edit tab (issue #1359, calm since #1712, the WorkResidentEditCalm card; `REQ-RESIDENT-SERVICES`, `INT-RESIDENTS-BLOCK`),
 * and the boxes New always-on automation shares with it (`always-on-new.mjs`, #1792). The list of all of them is `always-on.mjs`.
 *
 *   Edit   `/automation/residents/<name>/edit`  its entry, a line for each setting with its value, which opens its fields; and one bar
 *                                               that says what changed, before the preview and its one Confirm
 *
 * ONE PLANNER. Both forms post the actions `resident-plans.mjs` plans (`resident-add`, `resident-edit`), whose refusals are
 * said under the field they name (the script's `fieldErrors`) and whose preview says the change in words. Nothing here judges an
 * entry: what the loader takes is the worker's, and the page draws what the file holds.
 *
 * WHAT IS SENT. Each control names its field (`data-entry`, `field` or `field.part`) and how it is read (`data-entry-type`); the
 * script sends only the fields whose controls moved since the page drew them, each whole, and one left empty is unset
 * (`script.mjs`, "an always-on automation's entry"). A secret's reference is never drawn back: its names are, and the whole of
 * it is written again to change it.
 *
 * WHO MAY. A person, on a console that takes changes. A viewer has no Edit tab and reads the list without buttons; an agent token
 * changes no entry, and of the list's acts may only pause (`dispatch_resident_pause`): Resume and Restart are a person's.
 */
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { VENUE_LABEL } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { canAct, changesOffered } from "./common.mjs";
import { RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT } from "./resident-page.mjs";
import { planProviderName } from "../../logins-view.mjs";
import { residentLoginRows } from "./automation-login.mjs";
import { wfCard } from "./frame.mjs";
import { SETTING_FORM, settingBar, settingEdits, settingField, settingSaid } from "./setting-edit.mjs";

const list = (x) => (Array.isArray(x) ? x : []);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const localOf = (view) => view.data?.residentLocal ?? null;

// ---- the words the forms say ------------------------------------------------------------------------------------------------

/** The form's own words, for the ledger and the tests. */
export const RESIDENT_EDIT_WORDS = Object.freeze({
  person: "Only a person changes this.",
  noScript: "Changing an entry needs JavaScript: each change is counted and previewed here before it is written.",
  then: "It restarts.",
  spentDay: "it goes on without its keys until 00:00 UTC, also with a higher limit",
  secretNever: "A secret is never shown back: write them again, as JSON, to change them. An entry with models takes no forge token and no file secrets.",
  imageDigest: "By its digest only. Its folder keeps its memory across restarts.",
  pair: "Its partner's entry must name it back with the two folders swapped, so a change here to one side alone is refused.",
  writer: "A token and a model key never stand in one entry, so this one has no models.",
  assistant: "The Assistant's own entry is switched on and changed in Settings, never here.",
});

/** The fields each group of lines holds, in the card's order (`RESIDENT_ENTRY_FIELDS` but the name, a starter's mark and the Assistant's switch). */
export const RESIDENT_EDIT_GROUPS = Object.freeze([
  ["what", "What it does", ["purpose", "command", "project", "proposeNotes", "pages"]],
  ["money", "Models and money", ["models", "logins", "dayHoldUsd"]],
  ["where", "Where it runs", ["image", "worker", "venue", "folder", "memory", "cpus", "heartbeat", "restart"]],
  ["reach", "What it may reach", ["egress", "secrets", "secretsProfile", "privateEndpoints", "forge", "secretFiles"]],
  ["hears", "What it hears", ["reads", "forgeRead", "messages", "exchange"]],
].map(([key, title, fields]) => Object.freeze({ key, title, fields: Object.freeze(fields) })));

// ---- the controls -----------------------------------------------------------------------------------------------------------

/** The slot a planner's refusal that names `field` is said in, under its control (`fieldErrors` in the script). */
export const errSlot = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;

const words = (value) => list(value).join(", ");

/** The value a field has where the file leaves it out (`INT-RESIDENTS-BLOCK`'s defaults), as a box's placeholder. */
const DEFAULTS = Object.freeze({ memory: "1g", cpus: "0.5", heartbeat: "120", maxRestarts: "5", withinMinutes: "10" });

/** A size as the card says it, "1 GiB" or "512 MiB", from the file's word; the word itself where it is not one. */
function memoryWords(value) {
  try {
    const mib = parseMemory(value);
    return mib >= 1024 && mib % 1024 === 0 ? `${mib / 1024} GiB` : mib >= 1024 ? `${Math.round((mib / 1024) * 100) / 100} GiB` : `${mib} MiB`;
  } catch {
    return String(value);
  }
}

const named = (names, none = "none") => (names.length === 0 ? none : names.length > 3 ? String(names.length) : names.join(", "));
/** A text said on a line: whole while it is short, and else how long it is, since a line is never cut. */
const brief = (text) => (text.length <= 80 ? text : `${text.split(/\s+/).length} words`);
const spanOf = (seconds) => (seconds % 60 === 0 ? plural(seconds / 60, "minute") : plural(seconds, "second"));
const repoName = (ref) => ref.slice(ref.lastIndexOf("/") + 1);

/** A box of the entry, `field` or `field.part`, its value as the file holds it, `said` how the line and the bar say it. `list` names a
 * list it offers from, and `form` the form it is of where it stands outside it (New always-on automation, #1792). */
export function input({ field, type = "text", value = "", label = null, placeholder = null, rows = null, list: names = null, form = null, said = {} }) {
  const shown = value === null || value === undefined ? "" : String(value);
  const attrs = html`${form === null ? null : html` form="${form}" data-enable disabled`}${names === null ? null : html` list="${names}"`} data-entry="${field}" data-entry-type="${type}"${label === null ? null : html` aria-label="${label}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${settingSaid(said)}`;
  return rows === null ? html`<input class="input" type="text"${attrs} value="${shown}">` : html`<textarea class="textarea" rows="${String(rows)}"${attrs}>${shown}</textarea>`;
}
/** A switch of the entry. */
const tick = ({ field, on, label, type = "bool", said = {} }) => html`<label class="field__check"><input type="checkbox" data-entry="${field}" data-entry-type="${type}" aria-label="${label}"${settingSaid(said)}${on ? html` checked` : null}>${label}</label>`;
const two = (...fields) => html`<div class="ew-f">${fields}</div>`;

/** The lines of `name`'s entry `e` (the file's fields, `residentEntryFormOf`), by group: `{ what: [row], ... }` as `settingEdits` draws them. */
function linesOf(name, e, view) {
  const writer = e.forge !== undefined && e.models === undefined;
  const models = list(e.models), reads = e.reads ?? {}, messages = e.messages ?? {}, restart = e.restart ?? {}, exchange = e.exchange ?? null, pages = e.pages ?? null;
  const holdUsd = typeof e.dayHoldUsd === "string" || Number.isFinite(e.dayHoldUsd) ? String(e.dayHoldUsd) : null;
  const beat = e.heartbeat === false ? "none" : Number.isSafeInteger(e.heartbeat?.missedAfterSeconds) ? String(e.heartbeat.missedAfterSeconds) : "";
  const row = (id, title, value, own, ...fields) => ({ id: `p-wrec-${id}`, name: title, value, own, fields: fields.length === 0 ? null : fields });
  const person = html`<small class="field__hint">${RESIDENT_EDIT_WORDS.person}</small>`;
  const login = models.length === 0 ? null : residentLoginRows(view, e, (provider, c) => html`<select class="select" aria-label="${planProviderName(provider)} login" data-entry="logins.${provider}" data-entry-type="text">${c.options.map((o) => html`<option value="${o.value}"${o.value === c.id ? html` selected` : null}>${o.label}</option>`)}</select>`);
  const venues = html`<div class="field"><span class="field__label">${VENUE_LABEL}</span><div class="seg" role="radiogroup" aria-label="${VENUE_LABEL}">${["local", "podman"].map((venue) => html`<label><input type="radio" name="wre-venue-${name}" value="${venue}" data-entry="venue" data-entry-type="text"${(e.venue ?? "local") === venue ? html` checked` : null}>${venue}</label>`)}</div>${errSlot("venue")}</div>`;
  const loginRows = login === null ? null : login.rows.map(([k, v]) => html`<div class="field"><span class="field__label">${k}</span>${v}</div>`);
  return {
    what: [
      row("name", "Name", name, false),
      row("purpose", "Is for", typeof e.purpose === "string" ? brief(e.purpose) : "nothing said", typeof e.purpose === "string", settingField({ label: "What it does", control: input({ field: "purpose", value: e.purpose, rows: 3 }), error: "purpose" })),
      row("command", "Runs", e.command ?? "no command", true, settingField({ label: "Command", control: input({ field: "command", value: e.command }), error: "command" })),
      row("project", "For", e.project ?? "no project", typeof e.project === "string", settingField({ label: "Project", control: input({ field: "project", value: e.project, placeholder: "no project" }), error: "project" })),
      row("pages", "Keeps a page", pages === null ? "no" : `yes${pages.questions === true ? ", and may ask you" : ""}`, pages !== null,
        html`${tick({ field: "pages", type: "present", on: pages !== null, label: "Keeps a page" })}${errSlot("pages")}`, tick({ field: "pages.questions", on: pages?.questions === true, label: "May ask you" }), html`<small class="field__hint">Switched off, its open questions are taken back.</small>`,
        two(settingField({ label: "Files at most", control: input({ field: "pages.maxFiles", type: "int", value: pages?.maxFiles, placeholder: "the machine's" }) }), settingField({ label: "One file at most", unit: "MiB", control: input({ field: "pages.maxFileMb", type: "int", value: pages?.maxFileMb, placeholder: "the machine's", said: { as: "% MiB" } }) }))),
      row("notes", "May propose notes", e.proposeNotes === true ? "yes" : "no", e.proposeNotes === true, html`${tick({ field: "proposeNotes", on: e.proposeNotes === true, label: "May propose notes" })}<small class="field__hint">About its project, 3 a day at most. A person adopts one or not.</small>${errSlot("proposeNotes")}`),
    ],
    money: writer ? [row("models", "Models", "none, it writes to a forge", false, note(RESIDENT_EDIT_WORDS.writer))] : [
      row("models", "Models", models.length === 0 ? "none" : models.length > 3 ? String(models.length) : models.map(repoName).join(", "), models.length > 0, settingField({ label: "Models, each with its provider", control: input({ field: "models", type: "list", value: words(models), rows: 2 }), error: "models" })),
      login === null ? null : row("login", "Signed in as", login.says === null ? "the same login as everyone" : login.says.replace(/^on /, ""), login.says !== null, ...(loginRows ?? []), html`${errSlot("logins")}${note(login.note)}`),
      row("hold", "A day at most", holdUsd === null ? "none, it calls no model" : `$${holdUsd}`, holdUsd !== null, settingField({ label: "Dollars a day", control: input({ field: "dayHoldUsd", value: holdUsd, placeholder: "2.00", said: { as: "$%", none: "nothing filled in" } }), hint: "With a model it needs one.", error: "dayHoldUsd" })),
      row("spent", "Once it is spent", RESIDENT_EDIT_WORDS.spentDay, false),
    ],
    where: [
      row("machine", "Machine", `${e.worker ?? "none"}, ${e.venue ?? "local"}`, true, two(settingField({ label: "Machine", control: input({ field: "worker", value: e.worker }), error: "worker" }), venues), settingField({ label: "Folder", control: input({ field: "folder", value: e.folder }), error: "folder" }), person),
      row("image", "Image", "by its digest", true, settingField({ label: "Image", control: input({ field: "image", value: e.image, rows: 3, said: { hidden: true } }), hint: RESIDENT_EDIT_WORDS.imageDigest, error: "image" }), person),
      row("size", "Size", `${memoryWords(e.memory ?? DEFAULTS.memory)}, ${e.cpus ?? DEFAULTS.cpus} cores`, e.memory !== undefined || e.cpus !== undefined, two(settingField({ label: "Memory", control: input({ field: "memory", value: e.memory, placeholder: DEFAULTS.memory }), error: "memory" }), settingField({ label: "Cores", control: input({ field: "cpus", value: e.cpus, placeholder: DEFAULTS.cpus }), error: "cpus" }))),
      row("beat", "No beat for", beat === "none" ? "it is not watched" : `${spanOf(Number(beat === "" ? DEFAULTS.heartbeat : beat))} is missed`, beat !== "", settingField({ label: "Missed after", unit: "seconds", control: input({ field: "heartbeat", type: "beat", value: beat, placeholder: DEFAULTS.heartbeat }), hint: "Write none for a service that gives no beat.", error: "heartbeat" })),
      row("stops", "Stops after", `${plural(restart.maxRestarts ?? Number(DEFAULTS.maxRestarts), "restart")} in ${restart.withinMinutes ?? DEFAULTS.withinMinutes}m`, e.restart !== undefined, two(settingField({ label: "Restarts at most", control: input({ field: "restart.maxRestarts", type: "int", value: restart.maxRestarts, placeholder: DEFAULTS.maxRestarts }), error: "restart" }), settingField({ label: "Within", unit: "minutes", control: input({ field: "restart.withinMinutes", type: "int", value: restart.withinMinutes, placeholder: DEFAULTS.withinMinutes, said: { as: "%m" } }) }))),
    ],
    reach: [
      row("hosts", "Hosts", named(list(e.egress)), list(e.egress).length > 0, settingField({ label: "Hosts", control: input({ field: "egress", type: "list", value: words(e.egress), rows: 2, placeholder: "none: it reaches no host, not even its models'" }), error: "egress" })),
      writer ? null : row("keys", "Keys", list(e.secrets).length === 0 ? "none" : `${list(e.secrets).length}, by name`, list(e.secrets).length > 0, list(e.secrets).length === 0 ? null : html`<p class="code">${words(e.secrets)}</p>`, settingField({ label: "Written again, as JSON", control: input({ field: "secrets", type: "json", said: { hidden: true } }), hint: RESIDENT_EDIT_WORDS.secretNever, error: "secrets" }), settingField({ label: "Read with this profile", control: input({ field: "secretsProfile", value: e.secretsProfile, placeholder: "the machine's own" }), error: "secretsProfile" })),
      row("private", "Private endpoints", named(list(e.privateEndpoints)), list(e.privateEndpoints).length > 0, settingField({ label: "Private endpoints", control: input({ field: "privateEndpoints", type: "list", value: words(e.privateEndpoints), placeholder: "none" }), error: "privateEndpoints" })),
      writer
        ? row("forge", "Writes to a forge", e.forge?.host ?? "github.com", true, html`${settingField({ label: "Forge token, a renewable profile by its name", control: input({ field: "forge.profile", value: e.forge?.profile }), error: "forge" })}<input type="hidden" data-entry="forge.host" data-entry-type="text" value="${e.forge?.host ?? "github.com"}">`, list(e.secretFiles).length === 0 ? null : html`<p class="code">${words(e.secretFiles)}</p>`, settingField({ label: "File secrets, written again", control: input({ field: "secretFiles", type: "json", said: { hidden: true } }), error: "secretFiles" }))
        : row("forge", "Writes to a forge", "no", false),
    ],
    hears: [
      row("repos", "Repositories", named(list(reads.repos).map(repoName)), list(reads.repos).length > 0, settingField({ label: "Repositories", control: input({ field: "reads.repos", type: "list", value: words(reads.repos), rows: 2, placeholder: "none" }), error: "reads" })),
      row("folders", "Folders", named(list(reads.folders)), list(reads.folders).length > 0, settingField({ label: "Folders", control: input({ field: "reads.folders", type: "list", value: words(reads.folders), placeholder: "none" }), error: "reads.folders" })),
      row("rules", "Rules it follows", named(list(reads.triggers)), list(reads.triggers).length > 0, settingField({ label: "Schedules and watch rules, by name", control: input({ field: "reads.triggers", type: "list", value: words(reads.triggers), placeholder: "none" }), hint: "Jobs of a forge are followed by their repository.", error: "reads.triggers" })),
      row("issues", "Text of an issue", e.forgeRead === true ? "read for it" : "not read", e.forgeRead === true, html`${tick({ field: "forgeRead", on: e.forgeRead === true, label: "Read issues for it", said: { on: "read for it", off: "not read" } })}<small class="field__hint">Its worker reads the text, and marks it as from outside.</small>${errSlot("forgeRead")}`),
      row("from", "Messages from", named([...(messages.people === true ? ["people"] : []), ...list(messages.from)], "nobody"), messages.people === true || list(messages.from).length > 0, html`${tick({ field: "messages.people", on: messages.people === true, label: "From people" })}${errSlot("messages")}`, settingField({ label: "From always-on automations", control: input({ field: "messages.from", type: "list", value: words(messages.from), placeholder: "none" }) })),
      row("to", "May message", named(list(messages.to), "nobody"), list(messages.to).length > 0, settingField({ label: "To always-on automations", control: input({ field: "messages.to", type: "list", value: words(messages.to), placeholder: "none" }), error: "messages.to" })),
      row("shares", "Shares files with", exchange?.with ?? "nobody", exchange !== null, settingField({ label: "With", control: input({ field: "exchange.with", value: exchange?.with, placeholder: "nobody" }), error: "exchange" }), two(settingField({ label: "It writes in", control: input({ field: "exchange.out", value: exchange?.out }) }), settingField({ label: "It reads from", control: input({ field: "exchange.in", value: exchange?.in }) })), note(RESIDENT_EDIT_WORDS.pair)),
    ],
  };
}

/** The groups as the card stands them: two columns, each group a card of lines, with who changes it where only a person does. */
function groupsOf(name, entry, view) {
  const lines = linesOf(name, entry, view);
  const card = (key) => { const { title } = RESIDENT_EDIT_GROUPS.find((g) => g.key === key); return html`<section id="p-wrec-${key}">${wfCard({ title, sub: ["reach", "hears"].includes(key) ? "only a person changes this" : null, body: settingEdits(lines[key], { label: title }) })}</section>`; };
  return html`<div class="nt nt--even"><div class="nt-l">${["what", "money", "where"].map(card)}</div><div class="nt-l">${["reach", "hears"].map(card)}</div></div>`;
}

// ---- its Edit tab -----------------------------------------------------------------------------------------------------------

/** The id of the place the Edit tab's preview opens in, under the bar (`data-slot-to`, the script's `slotAnchor`). */
export const RESIDENT_CHANGE_AT = "wre-change-at";

/**
 * Its Edit tab (`p-wrec-form`): every field of its entry as a line with its value, in five groups; a press on a line opens its fields, and the bar at
 * the foot says what changed, with Discard and one Preview. It carries the digest of the entry the page drew (`expectedDigest`), so an entry
 * changed since is refused at the preview. An operator's; on a console that takes no change the lines open to read. The Assistant's own entry is
 * Settings'.
 */
export function residentEditForm(view) {
  const name = view.query?.name;
  const local = localOf(view);
  const only = (words, tone) => wfCard({ title: `Change ${name}`, body: say(words, tone) });
  // The page read for the Assistant holds no entry (`pages.mjs`): its secrets' names are an operator's.
  if (local?.forChat === true) return only(RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT);
  const entry = local?.entryForm ?? null;
  if (local === null || local.block !== "read") return only("Its entry could not be read from the triggers file, so it cannot be changed here now. The next refresh tries again.", "attention");
  if (entry === null || typeof local.entryDigest !== "string") return only(`The triggers file holds no entry named ${name}.`, "attention");
  if (entry.console === true) return only(RESIDENT_EDIT_WORDS.assistant);
  const groups = groupsOf(name, entry, view);
  if (!changesOffered(view)) return html`${canAct(view) ? say("This console takes no change now: the deployment's files could not be read.", "attention") : null}<fieldset class="set-ro" disabled>${groups}</fieldset>`;
  return html`<form class="act" data-action="resident-edit" data-structured="resident-entry" data-slot-to="${RESIDENT_CHANGE_AT}" autocomplete="off"${SETTING_FORM}><fieldset data-config-controls disabled><input type="hidden" name="name" value="${name}"><input type="hidden" name="expectedDigest" value="${local.entryDigest}">${groups}${settingBar({ then: RESIDENT_EDIT_WORDS.then, foot: true, id: "p-wrec-foot" })}</fieldset><noscript>${note(RESIDENT_EDIT_WORDS.noScript)}</noscript></form>`;
}

/**
 * The change (`p-wrec-change`): where its preview opens, under the bar: each change in words, each widening on its own line, its lines in the
 * file folded, and its one Confirm, which the slot draws. Nothing until then.
 */
export function residentChange(view) {
  if (!changesOffered(view) || localOf(view)?.forChat === true || localOf(view)?.entryForm == null) return null;
  return html`<div id="${RESIDENT_CHANGE_AT}"></div>`;
}
