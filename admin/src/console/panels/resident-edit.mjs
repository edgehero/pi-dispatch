/**
 * An always-on automation's forms and the list of all of them (issue #1359, the WorkResidentEdit card; `REQ-RESIDENT-SERVICES`,
 * `INT-RESIDENTS-BLOCK`): its Edit tab, New always-on automation and the Always on list, each at its own address.
 *
 *   Edit   `/automation/residents/<name>/edit`  its entry in eight groups, only the one a person opens drawn open, and beside them
 *                                               the change, in words, with each widening on its own line, before one Confirm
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
  shield: "a person only",
  open: "only what you change is open",
  formTip: "Every field of its entry. A person changes each here, after a preview; the Assistant may propose those without the shield. A wrong value is refused before anything is written.",
  barOne: "1 change, not written yet:",
  barMany: "{n} changes, not written yet:",
  noScript: "Changing an entry needs JavaScript: each change is counted and previewed here before it is written.",
  changeHere: "Preview the change: it stands here, each change in words and each widening on its own line, then its lines in the file, before one Confirm.",
  spentDay: "it runs without its keys until 00:00 UTC",
  secretNever: "A secret is never shown back: write them again, as JSON, to change them. An entry with models takes no forge token and no file secrets.",
  imageDigest: "An image by its digest only. Its folder keeps its memory across restarts.",
  pair: "Its partner's entry must name it back with the two folders swapped, so a change here to one side alone is refused.",
  writer: "A token and a model key never stand in one entry, so Models and money is not drawn.",
  assistant: "The Assistant's own entry is switched on and changed in Settings, never here.",
});

/** The field each group of the card holds, in its order (`RESIDENT_ENTRY_FIELDS` but the name, a starter's mark and the Assistant's switch). */
export const RESIDENT_EDIT_GROUPS = Object.freeze([
  ["what", "What it is", ["purpose", "command", "project", "proposeNotes"]],
  ["models", "Models, money", ["models", "dayHoldUsd"]],
  ["writer", "Writes to a forge", ["forge", "secretFiles"]],
  ["where", "Where it runs", ["image", "worker", "venue", "folder"]],
  ["size", "Size, restarts", ["memory", "cpus", "heartbeat", "restart"]],
  ["reach", "May reach", ["egress", "secrets", "secretsProfile", "privateEndpoints"]],
  ["reads", "Reads, hears", ["reads", "forgeRead", "messages"]],
  ["exchange", "Exchange", ["exchange"]],
  ["page", "Its page", ["pages"]],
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

/** A value shown in a field's place, with the words of why it is not changed here. */
const fixed = (value, why) => html`<span class="code">${value}</span><small class="ae-why">${why}</small>`;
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

/** One group as the card draws it: a line with what it holds until it is opened, a shield where only a person sets it. */
function part({ key, icon, title, says, shield = false, body }) {
  const who = shield ? html` <span class="ae-who">${ui.icon("shield", { size: "sm" })}${RESIDENT_EDIT_WORDS.shield}</span>` : null;
  return html`<details class="ae-part" data-entry-part="${key}"><summary>${ui.icon(icon)}<b>${title}</b><span>${says}${who}</span><span class="badge tone-attention" data-entry-changed hidden>${ui.icon("attention", { size: "sm" })}Changed</span><span class="link" data-entry-toggle data-open="Close" data-closed="Change">Change</span></summary><div class="ae-part__b">${body}</div></details>`;
}

/** The groups of `name`'s entry `e` (the file's fields, `residentEntryFormOf`), in the card's order; a writer's second is its forge. */
function parts(name, e, view) {
  const writer = e.forge !== undefined && e.models === undefined;
  const models = list(e.models);
  const holdUsd = typeof e.dayHoldUsd === "string" || Number.isFinite(e.dayHoldUsd) ? String(e.dayHoldUsd) : null;
  const restart = e.restart ?? {};
  const reads = e.reads ?? {};
  const messages = e.messages ?? {};
  const exchange = e.exchange ?? null;
  const pages = e.pages ?? null;
  const beat = e.heartbeat === false ? "none" : Number.isSafeInteger(e.heartbeat?.missedAfterSeconds) ? String(e.heartbeat.missedAfterSeconds) : "";
  const out = [];
  out.push(part({
    key: "what", icon: "edit", title: "What it is", says: `${name}, ${e.command ?? "no command"}${typeof e.project === "string" ? `, in ${e.project}` : ""}`,
    body: html`<div class="field"><span class="field__l">What it does</span>${box({ field: "purpose", value: e.purpose, label: "What it does", word: "what it does", wide: true, rows: 2 })}${errSlot("purpose")}</div>${props([
      ["Name", fixed(name, "fixed: it names its folder and its record")],
      ["Command", html`${box({ field: "command", value: e.command, label: "Command", word: "its command" })}${errSlot("command")}`],
      ["Project", html`${box({ field: "project", value: e.project, label: "Project", word: "its project", placeholder: "none" })}${errSlot("project")}`],
      ["Notes", html`${sw({ field: "proposeNotes", on: e.proposeNotes === true, label: "May propose notes", word: "whether it may propose notes" })}${why("about its project, at most 3 a day: a person adopts one or not")}${errSlot("proposeNotes")}`],
    ])}`,
  }));
  if (writer) {
    out.push(part({
      key: "writer", icon: "key", title: "Writes to a forge", says: `with ${e.forge?.profile ?? "a profile"} on ${e.forge?.host ?? "github.com"}`, shield: true,
      body: html`${props([
        ["Forge token", html`${box({ field: "forge.profile", value: e.forge?.profile, label: "Forge profile", word: "its forge token" })}<input type="hidden" data-entry="forge.host" data-entry-type="text" value="${e.forge?.host ?? "github.com"}">${why("a renewable secret profile, by name")}${errSlot("forge")}`],
        ["On", html`<span class="code">${e.forge?.host ?? "github.com"}</span>`],
        ["File secrets", html`${list(e.secretFiles).length > 0 ? html`<span class="code">${words(e.secretFiles)}</span>` : "none"}${box({ field: "secretFiles", type: "json", label: "File secrets, written again", word: "its file secrets", placeholder: "write them again to change them" })}${errSlot("secretFiles")}`],
      ])}${note(RESIDENT_EDIT_WORDS.writer)}`,
    }));
  } else {
    // Issue #1605: whose plan pays, on the one form as every other field of the entry: drawn only where there is a choice, or one was made.
    const login = models.length === 0 ? null : residentLoginRows(view, e, (provider, c) => html`<select class="select" aria-label="${planProviderName(provider)} login" data-entry="logins.${provider}" data-entry-type="text"${wordOf("whose plan pays")}>${c.options.map((o) => html`<option value="${o.value}"${o.value === c.id ? html` selected` : null}>${o.label}</option>`)}</select>`);
    out.push(part({
      key: "models", icon: "spend", title: "Models, money", says: `${plural(models.length, "model")}${holdUsd === null ? "" : `, $${holdUsd} a day`}${login?.says ? `, ${login.says}` : ""}`,
      body: html`<div class="field"><span class="field__l">Models, each with its provider</span>${box({ field: "models", type: "list", value: words(models), label: "Models, each with its provider", word: "its models", wide: true })}${errSlot("models")}</div>${props([
        ["A day at most, in dollars", html`${box({ field: "dayHoldUsd", value: holdUsd, label: "Day hold", word: "a day at most", short: true })}${errSlot("dayHoldUsd")}`],
        ["Once it is spent", RESIDENT_EDIT_WORDS.spentDay],
      ])}${login === null ? null : html`${login.rows.length === 0 ? null : html`<h4 class="wf-h4">Its login</h4>${props(login.rows)}`}${errSlot("logins")}${note(login.note)}`}`,
    }));
  }
  out.push(part({
    key: "where", icon: "box", title: "Where it runs", says: `${e.worker ?? "no machine"}, ${e.venue ?? "local"}, by its image's digest`, shield: true,
    body: html`<div class="field"><span class="field__l">Image</span>${box({ field: "image", value: e.image, label: "Image", word: "its image", wide: true, rows: 3 })}${errSlot("image")}</div>${props([
      ["Machine", html`${box({ field: "worker", value: e.worker, label: "Worker", word: "its machine" })}${errSlot("worker")}`],
      [VENUE_LABEL, html`<div class="seg" role="radiogroup" aria-label="${VENUE_LABEL}">${["local", "podman"].map((venue) => html`<label><input type="radio" name="wre-venue-${name}" value="${venue}" data-entry="venue" data-entry-type="text"${wordOf("its venue")}${(e.venue ?? "local") === venue ? html` checked` : null}>${venue}</label>`)}</div>${errSlot("venue")}`],
      ["Folder", html`${box({ field: "folder", value: e.folder, label: "Folder", word: "its folder" })}${errSlot("folder")}`],
    ])}${note(RESIDENT_EDIT_WORDS.imageDigest)}`,
  }));
  out.push(part({
    key: "size", icon: "fit", title: "Size, restarts", says: `${memoryWords(e.memory ?? DEFAULTS.memory)}, ${e.cpus ?? DEFAULTS.cpus} cores; stops past ${restart.maxRestarts ?? DEFAULTS.maxRestarts} restarts in ${restart.withinMinutes ?? DEFAULTS.withinMinutes}m`,
    body: props([
      ["Memory", html`${box({ field: "memory", value: e.memory, label: "Memory", word: "its memory", placeholder: DEFAULTS.memory })}${errSlot("memory")}`],
      ["CPUs", html`${box({ field: "cpus", value: e.cpus, label: "CPUs", word: "its CPUs", placeholder: DEFAULTS.cpus })}${errSlot("cpus")}`],
      ["No beat for", html`${box({ field: "heartbeat", type: "beat", value: beat, label: "Heartbeat, in seconds, or none", word: "its heartbeat", short: true, placeholder: DEFAULTS.heartbeat })} seconds counts as missed${why("none for a service that declares no beat")}${errSlot("heartbeat")}`],
      ["Restarts at most", html`${box({ field: "restart.maxRestarts", type: "int", value: restart.maxRestarts, label: "Restarts", word: "its restarts", short: true, placeholder: DEFAULTS.maxRestarts })}${errSlot("restart")}`],
      ["Within", html`${box({ field: "restart.withinMinutes", type: "int", value: restart.withinMinutes, label: "Window, in minutes", word: "its restart window", short: true, placeholder: DEFAULTS.withinMinutes })} minutes, or it stops`],
    ]),
  }));
  out.push(part({
    key: "reach", icon: "globe", title: "May reach", says: `${list(e.egress).length === 0 ? "no host" : plural(list(e.egress).length, "host")}${writer ? "" : `, ${plural(list(e.secrets).length, "key")} by name`}`, shield: true,
    body: html`<div class="field"><span class="field__l">Hosts</span>${box({ field: "egress", type: "list", value: words(e.egress), label: "Hosts", word: "a host it may reach", wide: true, rows: 1, placeholder: "none: it reaches no host, not even its models'" })}${errSlot("egress")}</div>${writer ? null : html`<div class="field"><span class="field__l">Secrets, by name</span>${list(e.secrets).length > 0 ? html`<span class="code">${words(e.secrets)}</span>` : html`<span>none</span>`}${box({ field: "secrets", type: "json", label: "Secrets, written again", word: "its secrets", wide: true, placeholder: "write them again to change them" })}${errSlot("secrets")}</div>`}${props([
      writer ? null : ["Read with", html`${box({ field: "secretsProfile", value: e.secretsProfile, label: "Secrets profile", word: "its secrets profile", placeholder: "the host's own" })}${errSlot("secretsProfile")}`],
      ["Private endpoints", html`${box({ field: "privateEndpoints", type: "list", value: words(e.privateEndpoints), label: "Private endpoints", word: "a private endpoint", placeholder: "none" })}${errSlot("privateEndpoints")}`],
    ])}${note(RESIDENT_EDIT_WORDS.secretNever)}`,
  }));
  const hears = [list(reads.repos).length > 0 ? plural(list(reads.repos).length, "repository", "repositories") : null, e.forgeRead === true ? "their issues" : null, messages.people === true ? "people" : null, ...new Set([...list(messages.to), ...list(messages.from)])].filter(Boolean);
  out.push(part({
    key: "reads", icon: "eye", title: "Reads, hears", says: hears.length === 0 ? "nothing" : andList(hears), shield: true,
    body: html`<div class="field"><span class="field__l">Repositories</span>${box({ field: "reads.repos", type: "list", value: words(reads.repos), label: "Repositories", word: "a repository it reads", wide: true, rows: 1, placeholder: "none" })}${errSlot("reads")}</div>${props([
      ["Schedules and watch rules", html`${box({ field: "reads.triggers", type: "list", value: words(reads.triggers), label: "Triggers", word: "a schedule or rule it reads", placeholder: "none, by name" })}${why("a forge automation's jobs are followed by their repository")}`],
      ["Folders", box({ field: "reads.folders", type: "list", value: words(reads.folders), label: "Folders", word: "a folder it reads", placeholder: "none" })],
      ["Issue text", html`${sw({ field: "forgeRead", on: e.forgeRead === true, label: "Forge read", word: "issue text" })}${why("its worker reads it for it, marked as from outside")}${errSlot("forgeRead")}`],
      ["Messages", html`<div class="ae-tools" role="group" aria-label="Messages from people"><label class="ae-tool"><input type="checkbox" data-entry="messages.people" data-entry-type="bool"${wordOf("messages from people")}${messages.people === true ? html` checked` : null}>from people</label></div>${errSlot("messages")}`],
      ["May message", box({ field: "messages.to", type: "list", value: words(messages.to), label: "Messages to", word: "whom it may message", placeholder: "none" })],
      ["May be messaged by", box({ field: "messages.from", type: "list", value: words(messages.from), label: "Messages from", word: "who may message it", placeholder: "none" })],
    ])}`,
  }));
  out.push(part({
    key: "exchange", icon: "chain", title: "Exchange", says: exchange === null ? "none" : `with ${exchange.with}, a folder each way`, shield: true,
    body: html`${props([
      ["With", html`${box({ field: "exchange.with", value: exchange?.with, label: "Exchange with", word: "its exchange", placeholder: "none" })}${errSlot("exchange")}`],
      ["It writes", box({ field: "exchange.out", value: exchange?.out, label: "Exchange out", word: "its exchange" })],
      ["It reads", box({ field: "exchange.in", value: exchange?.in, label: "Exchange in", word: "its exchange" })],
    ])}${note(RESIDENT_EDIT_WORDS.pair)}`,
  }));
  const pagesSaid = pages === null ? "off" : `on${pages.questions === true ? ", with questions" : ""}${Number.isSafeInteger(pages.maxFiles) ? `; ${pages.maxFiles} files` : ""}${Number.isSafeInteger(pages.maxFileMb) ? ` of ${pages.maxFileMb} MiB` : ""}`;
  out.push(part({
    key: "page", icon: "issue", title: "Its page", says: pagesSaid,
    body: html`${props([
      ["Keeps a page", html`${sw({ field: "pages", type: "present", on: pages !== null, label: "Keeps a page", word: "its page" })}${why("and files in /pages")}${errSlot("pages")}`],
      ["May ask questions", html`${sw({ field: "pages.questions", on: pages?.questions === true, label: "May ask questions", word: "its questions" })}${why("off withdraws the open ones")}`],
      ["Files at most", box({ field: "pages.maxFiles", type: "int", value: pages?.maxFiles, label: "Files at most", word: "its files", short: true, placeholder: "the host's" })],
      ["One file at most", html`${box({ field: "pages.maxFileMb", type: "int", value: pages?.maxFileMb, label: "One file at most", word: "its file size", short: true, placeholder: "the host's" })} MiB`],
    ])}`,
  }));
  return out;
}

// ---- its Edit tab -----------------------------------------------------------------------------------------------------------

/** The id of the place the Edit tab's preview opens in, beside the form (`data-slot-to`, the script's `slotAnchor`). */
export const RESIDENT_CHANGE_AT = "wre-change-at";

/**
 * Change <name> (`p-wre-form`): every field of its entry in eight groups, each a line with what it holds until it is opened, a
 * shield on what only a person sets, and a bar that counts what is changed and not written yet, with Preview and Discard. It
 * carries the digest of the entry the page drew (`expectedDigest`), so an entry changed since is refused at the preview. An
 * operator's, on a console that takes changes; the Assistant's own entry is Settings'.
 */
export function residentEditForm(view) {
  const name = view.query?.name;
  const local = localOf(view);
  const help = tip("Its entry", RESIDENT_EDIT_WORDS.formTip, "docs/residents.md#changing-one-in-the-console");
  // The page read for the Assistant holds no entry (`pages.mjs`): its secrets' names are an operator's.
  if (local?.forChat === true) return cardHtml({ title: `Change ${name}`, help, body: say(RESIDENT_ENTRY_NOT_FOR_CHAT_TEXT) });
  const entry = local?.entryForm ?? null;
  if (local === null || local.block !== "read") return cardHtml({ title: `Change ${name}`, help, body: say("Its entry could not be read from the triggers file, so it cannot be changed here now. The next refresh tries again.", "attention") });
  if (entry === null || typeof local.entryDigest !== "string") return cardHtml({ title: `Change ${name}`, help, body: say(`The triggers file holds no entry named ${name}.`, "attention") });
  if (entry.console === true) return cardHtml({ title: `Change ${name}`, help, body: say(RESIDENT_EDIT_WORDS.assistant) });
  const groups = parts(name, entry, view);
  if (!changesOffered(view)) return cardHtml({ title: `Change ${name}`, help, sub: "as the file holds it", body: html`<div class="ae-parts">${groups}</div>${say(canAct(view) ? "This console takes no change now: the deployment's files could not be read." : "This console is read-only.", "attention")}` });
  const bar = html`<div class="ae-bar" role="status" data-entry-bar hidden>${ui.icon("edit")}<span><b data-entry-count data-one="${RESIDENT_EDIT_WORDS.barOne}" data-many="${RESIDENT_EDIT_WORDS.barMany}"></b> <span data-entry-words></span></span>${ui.btn({ type: "submit", kind: ["sm", "primary"], icon: "eye", label: "Preview the change" })}<button class="btn btn--sm btn--ghost" type="reset">Discard</button></div>`;
  const form = html`<form class="act" data-action="resident-edit" data-structured="resident-entry" data-slot-to="${RESIDENT_CHANGE_AT}" autocomplete="off"><fieldset data-config-controls disabled><input type="hidden" name="name" value="${name}"><input type="hidden" name="expectedDigest" value="${local.entryDigest}"><div class="ae-parts">${groups}</div>${bar}</fieldset><noscript>${note(RESIDENT_EDIT_WORDS.noScript)}</noscript></form>`;
  return cardHtml({ title: `Change ${name}`, help, sub: RESIDENT_EDIT_WORDS.open, body: form });
}

/**
 * The change (`p-wre-change`): where its preview opens, beside the form (the WorkResidentEdit card's right column): each change in
 * words, each widening on its own line, its lines in the file folded, and its one Confirm, which the slot draws.
 */
export function residentChange(view) {
  if (!changesOffered(view) || localOf(view)?.forChat === true || localOf(view)?.entryForm == null) return null;
  return cardHtml({ title: "The change", sub: "one Confirm", body: html`${note(RESIDENT_EDIT_WORDS.changeHere)}<div id="${RESIDENT_CHANGE_AT}"></div>` });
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
 * Add an always-on automation (`p-wre-add`): from nothing, six things a person says and six filled in for them, each of which can be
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
 * The numbers (`p-wre-summary`): how many and on which machines, how many run (and how many are in a crash loop or paused), what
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
 * All of them (`p-wre-list`): what needs a look first, then the rest in the file's order, the two of a pair side by side; each with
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
 * Needs a look (`p-wre-look`): crash loops first, then refusals, an exit 2, a grant that does not hold, a shared worker name,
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
