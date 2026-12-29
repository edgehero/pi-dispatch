/**
 * An always-on automation's forms and the list of all of them (issue #1359, calm since #1712, the WorkResidentEditCalm card; `REQ-RESIDENT-SERVICES`,
 * `INT-RESIDENTS-BLOCK`): its Edit tab, New always-on automation and the Always on list, each at its own address.
 *
 *   Edit   `/automation/residents/<name>/edit`  its entry, a line for each setting with its value, which opens its fields; and one bar
 *                                               that says what changed, before the preview and its one Confirm
 *   New    `/automation/residents/new`          adding one from nothing: six things a person says, and what is filled in for them
 *   List   `/automation/residents`              the numbers, each one with what it does now, its machine, its day and its one
 *                                               action, the two of a pair together, and Needs a look
 *
 * ONE PLANNER. Every form here posts the actions `resident-plans.mjs` plans (`resident-add`, `resident-edit`), whose refusals are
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
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { parseMemory } from "@edgehero/pi-dispatch/job-size";
import { VENUE_LABEL } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { residentAsks, residentLastSaid, residentPauseWords } from "../../residents-view.mjs";
import { canAct, changesOffered, clockHtml, NEXT_REFRESH_TEXT, unreadText } from "./common.mjs";
import { RESIDENTS_ONLY_CHAT_TEXT, listedResidentsOf, residentAction, residentNeeds, residentReservations, stateBadge } from "./residents.mjs";
import { RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT } from "./resident-page.mjs";
import { planProviderName } from "../../logins-view.mjs";
import { residentLoginRows } from "./automation-login.mjs";
import { wfCard } from "./frame.mjs";
import { SETTING_FORM, settingBar, settingEdits, settingField, settingSaid } from "./setting-edit.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const list = (x) => (Array.isArray(x) ? x : []);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const andList = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const tip = (what, body, docs = "docs/residents.md") => ui.tip({ what, body, docs });
const cardHtml = ({ title, help = null, sub = null, body }) => html`<div class="wf-card"><div class="wf-card__h"><h2>${title}</h2>${help}${sub === null ? null : html`<span class="wf-card__sub">${sub}</span>`}</div>${body}</div>`;
const say = (words, tone = null) => html`<p class="${tone === null ? "wf-say" : `wf-say tone-${tone}`}"><span>${words}</span></p>`;
const note = (words) => html`<p class="wf-sys__l">${words}</p>`;
const props = (rows) => html`<dl class="wf-props">${rows.filter(Boolean).map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
const localOf = (view) => view.data?.residentLocal ?? null;

// ---- the words the forms say ------------------------------------------------------------------------------------------------

/** The form's own words, for the ledger and the tests. */
export const RESIDENT_EDIT_WORDS = Object.freeze({
  person: "Only a person changes this.",
  noScript: "Changing an entry needs JavaScript: each change is counted and previewed here before it is written.",
  then: "It restarts.",
  spentDay: "it goes on without its keys until 00:00 UTC",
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
const errSlot = (field) => html`<p class="field__err" data-field-error="${field}" hidden></p>`;
const wordOf = (word) => html` data-entry-word="${word}"`;

/** A text box of the entry: `field` (or `field.part`), `type` how it is read, its value as the file holds it. */
function box({ field, type = "text", value = "", label, word, wide = false, short = false, placeholder = null, rows = null }) {
  const cls = `wf-box wf-box--sm${wide ? " ae-w" : short ? " ae-n" : ""}`;
  const shown = value === null || value === undefined ? "" : String(value);
  const attrs = html` aria-label="${label}" data-entry="${field}" data-entry-type="${type}"${wordOf(word)}${placeholder === null ? null : html` placeholder="${placeholder}"`}`;
  return rows === null ? html`<input class="${cls}" type="text"${attrs} value="${shown}">` : html`<textarea class="${cls}" rows="${String(rows)}"${attrs}>${shown}</textarea>`;
}

/** A switch of the entry, sent as a whole with the form (`label.wf-sw`). */
const sw = ({ field, on, label, word, type = "bool" }) => html`<label class="wf-sw"><input type="checkbox" aria-label="${label}" data-entry="${field}" data-entry-type="${type}"${wordOf(word)}${on ? html` checked` : null}></label>`;

const why = (words) => html`<small class="ae-why">${words}</small>`;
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

/** A box of the entry, `field` or `field.part`, its value as the file holds it, `said` how the line and the bar say it. */
function input({ field, type = "text", value = "", label = null, placeholder = null, rows = null, said = {} }) {
  const shown = value === null || value === undefined ? "" : String(value);
  const attrs = html` data-entry="${field}" data-entry-type="${type}"${label === null ? null : html` aria-label="${label}"`}${placeholder === null ? null : html` placeholder="${placeholder}"`}${settingSaid(said)}`;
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

// ---- New always-on automation ---------------------------------------------------------------------------------------------

/** What is filled in for a person who adds one from nothing, each of which `?fill=1` lets them change. */
export const RESIDENT_ADD_FILLED = Object.freeze([
  ["Image", "this release's job image on its machine, by its digest"],
  ["Machine", "the console's own"],
  [VENUE_LABEL, "local"],
  ["Folder", "a new one beside the deployment, only its owner reads"],
  ["Hosts", "where its models are"],
  ["Size", "1 GiB, 0.5 cores"],
]);

/**
 * Add an always-on automation (`p-wrec-add`): from nothing, six things a person says and six filled in for them, each of which can be
 * changed (`?fill=1`); or a desk from a starter (`?from=starter`), which Starters applies. Preview it posts `resident-add`.
 */
export function residentAdd(view) {
  const help = tip("Always on", "A service that runs all the time beside the jobs, with an image, a folder and a day's money of its own. Most people add a desk from a starter.", "docs/residents.md#adding-one-in-the-console");
  const fromStarter = view.query?.from === "starter";
  const fill = view.query?.fill === "1";
  const kinds = html`<nav class="seg ae-kinds" aria-label="From"><a href="${hrefOf("resident-new", {})}"${fromStarter ? null : html` aria-current="page"`}>From nothing</a><a href="${hrefOf("resident-new", { from: "starter" })}"${fromStarter ? html` aria-current="page"` : null}>A desk, from a starter</a></nav>`;
  if (fromStarter) return cardHtml({ title: "Add an always-on automation", help, body: html`${kinds}${say("A desk comes with a starter: its skill, its command and its day's money. Apply one in Starters, where its preview shows every file and the entry it adds.")}<div class="tk__acts">${ui.btn({ href: hrefOf("starters", {}), kind: ["sm", "primary"], icon: "chev-r", label: "Open Starters" })}</div>` });
  if (!changesOffered(view)) return cardHtml({ title: "Add an always-on automation", help, body: html`${kinds}${say(canAct(view) ? "This console takes no change now: the deployment's files could not be read." : "Only an operator adds one, on a console that takes changes.", "attention")}` });
  const self = typeof view.data?.selfHost === "string" ? view.data.selfHost : null;
  const you = html`<section class="ae-form"><h3>${ui.icon("edit", { size: "sm" })}You say</h3><div class="field"><span class="field__l">What it does</span>${box({ field: "purpose", label: "What it does", word: "what it does", wide: true })}${errSlot("purpose")}</div><div class="field"><span class="field__l">Model, its provider first</span>${box({ field: "models", type: "list", label: "Model, its provider first", word: "its models", wide: true, placeholder: "openrouter/deepseek/deepseek-v3.2" })}${errSlot("models")}</div>${props([
    ["Name", html`${box({ field: "name", label: "Name", word: "its name" })}${why("2 to 24 of a to z, 0 to 9 and -, but not new: this page has that address")}${errSlot("name")}`],
    ["Command", html`${box({ field: "command", label: "Command", word: "its command", placeholder: "/its-command" })}${why("one its image holds")}${errSlot("command")}`],
    ["A day at most, in dollars", html`${box({ field: "dayHoldUsd", label: "Day hold", word: "a day at most", short: true, placeholder: "2.00" })}${errSlot("dayHoldUsd")}`],
    ["Its page", html`${sw({ field: "pages", type: "asks", on: true, label: "Keeps a page", word: "its page" })}<span>and may ask you</span>`],
  ])}</section>`;
  const given = fill
    ? props([
      ["Image", html`${box({ field: "image", label: "Image", word: "its image", wide: true, placeholder: "this release's job image, by its digest" })}${errSlot("image")}`],
      ["Machine", html`${box({ field: "worker", label: "Worker", word: "its machine", placeholder: self ?? "the console's own" })}${errSlot("worker")}`],
      [VENUE_LABEL, html`<div class="seg" role="radiogroup" aria-label="${VENUE_LABEL}">${["local", "podman"].map((venue) => html`<label><input type="radio" name="wre-venue-new" value="${venue}" data-entry="venue" data-entry-type="text"${wordOf("its venue")}${venue === "local" ? html` checked` : null}>${venue}</label>`)}</div>`],
      ["Folder", html`${box({ field: "folder", label: "Folder", word: "its folder", placeholder: "a new one beside the deployment" })}${errSlot("folder")}`],
      ["Hosts", html`${box({ field: "egress", type: "list", label: "Hosts", word: "a host it may reach", placeholder: "where its models are" })}${errSlot("egress")}`],
      ["Memory", html`${box({ field: "memory", label: "Memory", word: "its memory", placeholder: DEFAULTS.memory })}${errSlot("memory")}`],
      ["CPUs", html`${box({ field: "cpus", label: "CPUs", word: "its CPUs", placeholder: DEFAULTS.cpus })}${errSlot("cpus")}`],
    ])
    : props(RESIDENT_ADD_FILLED.map(([k, v]) => [k, k === "Machine" && self !== null ? `${self}, the console's own` : v]));
  const filled = html`<section class="ae-form"><h3>${ui.icon("box", { size: "sm" })}Filled in for you</h3>${given}</section>`;
  const acts = html`<div class="tk__acts">${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview it" })}${fill ? null : ui.btn({ href: hrefOf("resident-new", { fill: "1" }), kind: ["sm", "ghost"], icon: "edit", label: "Change what is filled in" })}</div>`;
  const form = html`<form class="act" data-action="resident-add" data-structured="resident-entry" data-entry-all autocomplete="off"><fieldset data-config-controls disabled><div class="ae-forms">${you}${filled}</div>${acts}</fieldset><noscript>${note(RESIDENT_EDIT_WORDS.noScript)}</noscript></form>`;
  return cardHtml({ title: "Add an always-on automation", help, body: html`${kinds}${form}` });
}

// ---- All always-on automations ----------------------------------------------------------------------------------------------

/** Why there is no list to draw, in one sentence, or null where there is one. */
function noListText(rs, view) {
  if (rs === null) return unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what each always-on automation's worker last said is not known", retry: NEXT_REFRESH_TEXT });
  if (rs.state === "file-unreadable") return "The triggers file could not be read, so which always-on automations it declares is not known.";
  if (rs.state === "file-invalid") return "The triggers file does not load, so which always-on automations it declares is not known here.";
  return null;
}

/** No entry, or none but the Assistant's. */
export const RESIDENTS_EMPTY_TEXT = "No always-on automations: the triggers file declares none. A person adds one here, or a desk from a starter.";

/**
 * The numbers (`p-wrec-sum`): how many and on which machines, how many run (and how many are in a crash loop or paused), what
 * they settled today of their day holds, and what they reserve outside the job slots, from the machines' own words.
 */
export function residentsStats(view) {
  const rs = listedResidentsOf(view);
  const why = noListText(rs, view);
  if (why !== null) return say(why, "attention");
  if (rs.state === "none") return html`<div class="wf-stats"><div class="wf-stat"><span>Always on</span><b>0</b><small>${rs.fleetChat ? "but the Assistant, in Settings" : "the triggers file declares none"}</small></div></div>`;
  const hosts = [...new Set(rs.rows.map((r) => r.host).filter(Boolean))].sort();
  const live = rs.rows.filter((r) => !residentLastSaid(r, { now: view.now, unknown: rs.unknown }));
  const running = live.filter((r) => r.state === "running").length;
  const unknown = rs.rows.length - live.length + rs.rows.filter((r) => r.state === "unknown").length;
  const loops = rs.rows.filter((r) => r.state === "crash-loop").length;
  const paused = rs.rows.filter((r) => r.state !== "crash-loop" && r.paused?.kind !== "crash-loop" && (r.paused || r.state === "paused")).length;
  const held = [loops > 0 ? `${loops} in a crash loop` : null, paused > 0 ? `${paused} paused` : null, unknown > 0 ? `${unknown} not known` : null].filter(Boolean);
  const models = rs.rows.filter((r) => r.side === "model");
  const holds = models.reduce((n, r) => n + (Number.isSafeInteger(r.spend?.holdMicros) ? r.spend.holdMicros : 0), 0);
  const known = models.filter((r) => r.spend && !r.spend.unknown && Number.isSafeInteger(r.spend.settledMicros));
  const settled = known.reduce((n, r) => n + r.spend.settledMicros, 0);
  const money = models.length === 0 ? ["Settled today", "none", "none calls a model"] : known.length === 0 ? ["Settled today", "not known", `of ${usd(holds)} in day holds`] : ["Settled today", `${known.length < models.length ? "at least " : ""}${usd(settled)}`, `of ${usd(holds)} in day holds`];
  const published = residentReservations(view.data?.snapshot);
  const reserved = published.filter((h) => h.count > 0);
  const mem = reserved.reduce((n, h) => n + h.memMiB, 0);
  const cpu = reserved.reduce((n, h) => n + h.cpuCenti, 0);
  const gib = `${Math.round((mem / 1024) * 100) / 100} GiB`;
  // A machine's words count every one it runs, the Assistant's among them (issue #1292): said where it keeps a container on one.
  const chat = rs.fleetChat;
  const withChat = chat !== null && ["starting", "running", "restarting"].includes(chat.state) && reserved.some((h) => h.host === (chat.elsewhere?.host ?? chat.host));
  const keep = !Array.isArray(view.data?.snapshot?.hostBudgets) || view.data.snapshot.queue?.fleetDegraded ? ["Reserved", "not known", "the machines' registry could not be read whole"] : published.length === 0 ? ["Reserved", "not known", "no machine's worker says it"] : reserved.length === 0 ? ["Reserved", "nothing", "no machine reserves for one now"] : [reserved.length === 1 ? `Reserved on ${reserved[0].host}` : "Reserved", gib, `${cpu / 100} ${cpu === 100 ? "core" : "cores"}, outside the job slots${reserved.length > 1 ? `, on ${andList(reserved.map((h) => h.host))}` : ""}${withChat ? ", the Assistant's share included" : ""}`];
  const stat = ([label, value, small]) => html`<div class="wf-stat"><span>${label}</span><b>${value}</b><small>${small}</small></div>`;
  return html`<div class="wf-stats">${[["Always on", String(rs.rows.length), hosts.length === 0 ? "on no machine yet" : `on ${andList(hosts)}`], ["Running", unknown > 0 ? `at least ${running}` : String(running), held.length === 0 ? "none held" : held.join(", ")], money, keep].map(stat)}</div>`;
}

/** What one does now, in a few words under its name: what holds it, its pair, else what it does. */
function nowLine(r, view, pairs) {
  if (r.state === "crash-loop") return html`stopped ${typeof r.at === "string" ? html`at ${clockHtml(Date.parse(r.at))} ` : null}in a crash loop`;
  if (r.paused) return html`${residentPauseWords(r.paused, { names: view.role === "operator" })}${Number.isFinite(Date.parse(r.paused.at ?? "")) ? html`, at ${clockHtml(Date.parse(r.paused.at))}` : null}`;
  const partner = pairs.get(r.name);
  const what = view.role === "operator" && typeof r.purpose === "string" ? r.purpose : null;
  return partner ? `a pair with ${partner}${what ? `: ${what}` : ""}` : what;
}

/** Its day in the list's words: "$0.84 of $3.00", or that it calls no model. */
function dayOf(r) {
  if (r.side !== "model") return "no model";
  const s = r.spend;
  if (!s || s.unknown || !Number.isSafeInteger(s.settledMicros)) return Number.isSafeInteger(s?.holdMicros) ? `not known, of ${usd(s.holdMicros)}` : "not known";
  return Number.isSafeInteger(s.holdMicros) ? `${usd(s.settledMicros)} of ${usd(s.holdMicros)}` : usd(s.settledMicros);
}

/**
 * All of them (`p-wrec-list`): what needs a look first, then the rest in the file's order, the two of a pair side by side; each with
 * what it does now, its machine, its day and its one action (a viewer's without one).
 */
export function residentsTable(view) {
  const rs = listedResidentsOf(view);
  const help = tip("All of them", "Two that share an exchange stand together. The Assistant is one of these to its worker, and in no list: it has its own line in Settings.");
  if (noListText(rs, view) !== null) return null;
  if (rs.state === "none") return cardHtml({ title: "All of them", help, body: ui.empty({ status: "idle", icon: "box", title: "No always-on automations", body: rs.fleetChat ? RESIDENTS_ONLY_CHAT_TEXT : RESIDENTS_EMPTY_TEXT }) });
  const byName = new Map(rs.rows.map((r) => [r.name, r]));
  const pairs = new Map();
  for (const r of rs.rows) {
    const p = r.exchange?.with ? byName.get(r.exchange.with) : null;
    if (p && p !== r && p.exchange?.with === r.name) pairs.set(r.name, p.name);
  }
  const needs = residentNeeds(rs.rows, residentAsks(view.data?.snapshot, { now: view.now }), { now: view.now, unknown: rs.unknown, operator: view.role === "operator" });
  const first = [...new Set(needs.map((n) => n.r.name))];
  const order = [...first, ...rs.rows.map((r) => r.name).filter((n) => !first.includes(n))];
  const placed = [];
  for (const n of order) {
    if (placed.includes(n)) continue;
    placed.push(n);
    const partner = pairs.get(n);
    if (partner && !placed.includes(partner)) placed.push(partner);
  }
  const rows = placed.map((n) => byName.get(n)).map((r) => {
    const said = residentLastSaid(r, { now: view.now, unknown: rs.unknown });
    const line = nowLine(r, view, pairs);
    return html`<tr><td><a class="link" href="${hrefOf("resident", { name: r.name })}">${r.name}</a>${line === null ? null : html`<span class="wt__s">${line}</span>`}</td><td>${stateBadge(r.state, { lastSaid: said })}</td><td>${r.elsewhere?.host ?? r.host ?? "not known"}</td><td class="num">${dayOf(r)}</td><td>${residentAction(r, view) ?? ""}</td></tr>`;
  });
  const table = html`<div class="wt-wrap" role="region" aria-label="All always-on automations" tabindex="0"><table class="wt"><thead><tr><th scope="col">Name</th><th scope="col">Now</th><th scope="col">Machine</th><th scope="col" class="num">Today</th><th scope="col" aria-label="Its one action"></th></tr></thead><tbody>${rows}</tbody></table></div>`;
  return cardHtml({ title: "All of them", help, sub: `${rs.rows.length}, what needs you first`, body: html`${rs.unknown ? say("Valkey did not answer every read, so each one marked Not known is one whose state is not known. The next refresh tries again.", "attention") : null}${table}` });
}

/** Each need's line in the list's Needs a look, `[glyph, title, small]`, from `residentNeeds`' kind and the reader's role. */
function lookLine(n, view) {
  const name = n.r.name;
  const operator = view.role === "operator";
  const at = typeof n.r.at === "string" && Number.isFinite(Date.parse(n.r.at)) ? html`, at ${clockHtml(Date.parse(n.r.at))}` : null;
  if (n.question) return ["parked", html`${name} ${n.said.replace(/ on its page, which a person answers there$/, "")}`, "on its page, and on Home"];
  if (n.kind === "crash-loop") return ["failed", html`${name}: crash loop${at}`, `on ${n.r.host ?? "its machine"}: it failed more often than its restart window allows`];
  if (n.kind === "refused") return ["refused", html`${name}: refused${operator && n.r.reason ? html` <span class="code">${n.r.reason}</span>` : null}`, "its entry or its machine cannot serve it now"];
  if (n.kind === "exit-2") return ["pause", html`${name}: stopped by an exit 2`, "a refusal a restart would not change: it waits for a person"];
  if (n.kind === "egress-lost" || n.kind === "egress-unread") return ["globe", html`${name}: ${n.kind === "egress-lost" ? "its grant does not hold" : "its grant is unconfirmed"}`, n.said];
  if (n.kind === "twin") return ["fleet", html`${name}: a worker name two machines carry`, "give each machine its own PI_WORKER_NAME"];
  if (n.paused) return ["pause", html`${name}: paused`, n.said];
  return ["spend", html`${name}: its day is spent`, n.said];
}

/** Needs a look with every read made and nothing in it: what was looked for. */
export const RESIDENTS_LOOK_NONE_TEXT = "Nothing: none is in a crash loop, refused, stopped, without its grant, asking you something or past its day.";

/**
 * Needs a look (`p-wrec-look`): crash loops first, then refusals, an exit 2, a grant that does not hold, a shared worker name,
 * questions and a spent day (`residentNeeds`' order), and then the ones a person paused; with Resume for the first that a
 * person resumes, and Open for the first that is answered on its page.
 */
export function residentsLook(view) {
  const rs = listedResidentsOf(view);
  if (rs === null || rs.state !== "read") return null;
  const help = tip("Needs a look", "Crash loops first, then refusals, an exit 2, an egress grant that does not hold, a shared worker name, questions, and a day that is spent.");
  const asks = residentAsks(view.data?.snapshot, { now: view.now });
  const needs = residentNeeds(rs.rows, asks, { now: view.now, unknown: rs.unknown, operator: view.role === "operator" });
  // What was not read is said, never counted as nothing: a state Valkey did not answer for, and the questions.
  const unread = [rs.unknown ? "what each one's worker last said" : null, asks.read ? null : "whether one asks you something"].filter(Boolean);
  const gap = unread.length === 0 ? null : say(`Not known: ${unread.join(", and ")}. Valkey did not answer that read; the next refresh tries again.`, "attention");
  const named = new Set(needs.map((n) => n.r.name));
  const paused = rs.rows.filter((r) => r.paused && !named.has(r.name)).map((r) => ({ r, paused: true, act: "resume", said: html`${residentPauseWords(r.paused, { names: view.role === "operator" })}${Number.isFinite(Date.parse(r.paused.at ?? "")) ? html`, at ${clockHtml(Date.parse(r.paused.at))}` : null}` }));
  const all = [...needs, ...paused];
  if (all.length === 0) return cardHtml({ title: "Needs a look", help, sub: gap === null ? "0" : "not known", body: gap ?? say(RESIDENTS_LOOK_NONE_TEXT) });
  const items = html`<ul class="wf-next">${all.map((n) => { const [glyph, title, small] = lookLine(n, view); return html`<li>${ui.icon(glyph, { size: "sm" })}<span><b>${title}</b>${small === null ? null : html`<small>${small}</small>`}</span></li>`; })}</ul>`;
  const resume = canAct(view) ? all.find((n) => n.act === "resume" && n.r.paused) ?? null : null;
  const open = all.find((n) => n.r !== resume?.r && n.act !== "resume") ?? null;
  const acts = [
    resume === null ? null : ui.actForm({ action: "resident-resume", hidden: [["name", resume.r.name]], label: `Resume ${resume.r.name}`, kind: ["sm", "primary"], icon: "play" }),
    open === null ? null : ui.btn({ href: hrefOf("resident", { name: open.r.name }), kind: resume === null ? ["sm", "primary"] : ["sm", "ghost"], icon: "chev-r", label: `Open ${open.r.name}` }),
  ].filter(Boolean);
  return cardHtml({ title: "Needs a look", help, sub: gap === null ? String(all.length) : `at least ${all.length}`, body: html`${items}${gap}${acts.length === 0 ? null : html`<div class="tk__acts">${acts}</div>`}` });
}
