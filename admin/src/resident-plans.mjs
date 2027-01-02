/**
 * A resident's entry, written by a person's confirmed console action (issue #1193, the owner's 5 Dec decision): add,
 * edit and delete, and `fleet-chat-declare`, which setup uses to switch the fleet chat on. Before #1193 nothing but a
 * person's editor wrote the `residents` block. The writer is the triggers file's own (`writeTriggers`, its lock and its
 * `expect`), and the loader validates the proposed file as the worker will (`parseTriggersDocument`, `validateResidents`).
 *
 * The fleet chat may PROPOSE an add, an edit or a delete (a Confirm card the person confirms in their own session), never
 * make one, and never for its own console entry. A chat-asked preview may set none of the fields that widen what a
 * resident can reach or run (`RESIDENT_PERSON_ONLY_FIELDS`: the image, its egress, secrets, a forge credential, its
 * folder, worker and venue, the console flag, its exchange, private endpoints, file secrets, its feed, who may message it
 * and whom it may, and an item read) and only a `/desk <skill>` command: the person's own form may. A kept page asks for
 * none of these actions (`PAGE_ASKABLE_ACTIONS` leaves them out).
 *
 * Defaults, where a person's form leaves a field out, so setup never asks for a digest or a path:
 *   image   the job image of the console's own host as its worker published it, by registry digest (`imageRepoDigests`,
 *           the pulled release's first); none published is a refusal that names the fix;
 *   worker  the console's own host's worker; venue `local`;
 *   folder  `<deployment's parent>/<deployment folder>.residents/<name>`, outside the deployment folder (a resident's
 *           folder may not overlap it), made 0700 at the confirm;
 *   egress  the listed models' built-in provider hosts.
 */
import * as nodeFs from "node:fs";
import { createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { builtinModel } from "@edgehero/pi-dispatch/model-catalog";
import { baseUrlTarget } from "@edgehero/pi-dispatch/model-endpoints";
import { splitModelEntry } from "@edgehero/pi-dispatch/model-ref";
import { parseTriggersDocument } from "@edgehero/pi-dispatch/triggers";
import { deskCommandProblem, isDeskCommand } from "@edgehero/pi-dispatch/starter-format";
import { triggersFileText, writeTriggers } from "@edgehero/pi-dispatch/triggers-file";

/** The four actions this service plans. */
export const RESIDENT_ENTRY_ACTIONS = Object.freeze(["resident-add", "resident-edit", "resident-delete", "fleet-chat-declare"]);
/** The entry's own fields a form or a proposal may send (the loader judges each), plus the edit's guard. */
// Issue #1266: `messages` and `forgeRead` are fields of the entry too, so a person's edit and a delete's Undo carry them
// through as the file holds them; the loader judges them.
// Issue #1359: `unpair`, a delete that also takes the resident out of every entry that names it, and `partners`, the entries
// its Undo puts back as they were beside it; neither is a field of the entry.
export const RESIDENT_ENTRY_FIELDS = Object.freeze(["name", "purpose", "command", "models", "dayHoldUsd", "reads", "pages", "heartbeat", "restart", "memory", "cpus", "project", "starter", "image", "folder", "worker", "venue", "egress", "logins", "secrets", "secretsProfile", "privateEndpoints", "exchange", "forge", "secretFiles", "console", "messages", "forgeRead", "proposeNotes", "expectedDigest", "unset", "unpair", "partners"]);
/** What only a person's own form may set: a chat proposal setting any of them, at any depth, is refused. */
// `reads` widens which repositories', folders' and triggers' job lines its feed holds; `unset` removes fields (#1226's read).
// `messages` (issue #1266) opens a channel between two residents' populations, or from people, and `forgeRead` (issue
// #1263) has the worker read a forge for it: each crosses a population as an exchange does. `proposeNotes` (issue #1317) lets
// it write to its project's operator, in words that become an answer when they agree. `unpair` and `partners`
// (issue #1359) change other entries' exchange and messages, which are a person's to change.
export const RESIDENT_PERSON_ONLY_FIELDS = Object.freeze(["image", "egress", "logins", "secrets", "secretsProfile", "forge", "folder", "worker", "venue", "console", "exchange", "privateEndpoints", "secretFiles", "reads", "messages", "forgeRead", "proposeNotes", "unset", "unpair", "partners"]);
const NAME_RE = /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/;
/** Issue #1359: the name the console's own page of adding one holds (`PAGE_PATHS["resident-new"]`), refused to an added entry. */
export const RESIDENT_NEW_PAGE_NAME = "new";
export const RESIDENT_NEW_NAME_REFUSAL = "The name new is this page's own address, so no automation can have it; choose another name.";
const DIGEST_RE = /^[a-z0-9][a-z0-9._/:-]{0,255}@sha256:[0-9a-f]{64}$/;
/** The registry the project publishes its job image to: its digest is preferred among a host's. */
const RELEASE_IMAGE = "ghcr.io/edgehero/pi-job@";

const sha = (text) => createHash("sha256").update(text).digest("hex");
const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const refuse = (refusal, status = 400) => ({ refusal, status });
const canonical = (v) => (Array.isArray(v) ? v.map(canonical) : plain(v) ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])])) : v);
/** An entry's digest, its keys sorted, so an edit can say "unchanged since you looked". */
export const residentEntryDigestOf = (entry) => sha(JSON.stringify(canonical(entry ?? null)));
const fold = (key) => String(key).toLowerCase().replace(/[^a-z]/g, "");
const PERSON_ONLY_FOLDED = new Set(RESIDENT_PERSON_ONLY_FIELDS.map(fold));

/** Every key at any depth of `value`, for the chat's sweep. */
function keysDeep(value, out = []) {
  if (Array.isArray(value)) for (const item of value) keysDeep(item, out);
  else if (plain(value)) for (const [key, item] of Object.entries(value)) {
    out.push(key);
    keysDeep(item, out);
  }
  return out;
}

/**
 * Why a chat proposal may not be previewed (null where it may): a person-only field anywhere in it, a near miss of one's
 * name included, or a command that is not a desk's. The person's own form is never asked this.
 */
export function residentProposalRefusal(body) {
  for (const key of keysDeep(body)) if (PERSON_ONLY_FOLDED.has(fold(key))) return `the Assistant cannot set ${key} on a resident: only a person can, on its page`;
  // The one command a chat proposal may give a resident: a starter's desk, by the worker's own rule (`deskCommandProblem`).
  if (body?.command !== undefined) {
    if (!isDeskCommand(body.command)) return "the Assistant can give a resident only a desk's command (/desk <skill>)";
    const problem = deskCommandProblem(body.command);
    if (problem !== null) return `the Assistant can give a resident only a desk's command: ${problem}`;
  }
  return null;
}

/**
 * The egress field a model side gets by default, or nothing: the built-in hosts its models' providers are reached at.
 * A local model on a declared model endpoint needs no host here (its resident is granted the endpoint), and the block
 * refuses an empty list, so none is written (issue #1219, found on a real worker with Ollama).
 */
export const defaultEgressOf = (models) => {
  const hosts = providerHostsOf(models);
  return hosts.length > 0 ? { egress: hosts } : {};
};

/** The built-in hosts the models' providers are reached at, from pi's catalog: the egress a model side needs. */
export function providerHostsOf(models) {
  const hosts = new Set();
  for (const ref of Array.isArray(models) ? models : []) {
    const split = splitModelEntry(ref);
    if (!split || split.model.startsWith("role:")) continue;
    const host = baseUrlTarget(builtinModel(split.provider, split.model)?.baseUrl)?.host;
    if (typeof host === "string" && /^[a-z0-9][a-z0-9.-]*$/.test(host)) hosts.add(host);
  }
  return [...hosts].sort();
}

/** The image a host's worker published, by registry digest, the project's release first; null for none. */
export function defaultImageOf(hosts, workerName) {
  const row = (Array.isArray(hosts) ? hosts : []).find((h) => h?.name === workerName);
  const digests = (Array.isArray(row?.imageRepoDigests) ? row.imageRepoDigests : []).filter((d) => typeof d === "string" && DIGEST_RE.test(d));
  return digests.find((d) => d.startsWith(RELEASE_IMAGE)) ?? digests[0] ?? null;
}

/** The resident's folder by default: beside the deployment folder, never inside it. */
export function defaultFolderOf(triggersPath, name) {
  const deployment = dirname(triggersPath);
  return join(dirname(deployment), `${basename(deployment)}.residents`, name);
}

const ENTRY_KEYS = RESIDENT_ENTRY_FIELDS.filter((k) => !["name", "expectedDigest", "unset", "unpair", "partners"].includes(k));
const entryFieldsOf = (body) => Object.fromEntries(ENTRY_KEYS.filter((k) => body[k] !== undefined).map((k) => [k, structuredClone(body[k])]));

/**
 * The document as it would be: `op` on `name` with `entry` (the whole entry for add and edit), and each of `partners`
 * (issue #1359, `{ <name>: <its whole entry> }`) written as given: a delete of a pair's, each without `name`; its Undo's,
 * each as it was.
 */
function proposed(raw, { op, name, entry, partners = null }) {
  const next = structuredClone(raw);
  const block = plain(next.residents) ? { ...next.residents } : {};
  if (op === "delete") delete block[name];
  else block[name] = structuredClone(entry);
  for (const [other, value] of Object.entries(partners ?? {})) block[other] = structuredClone(value);
  next.residents = block;
  return next;
}

/**
 * Issue #1359: the entries of a raw block that name `name`, each `{ name, fields, lost, entry }`: `fields` of `exchange`
 * and `messages`; `lost` what a delete of `name` takes from it, by name alone (`exchange: true` where its exchange is
 * with `name`, `to` and `from` the place `name` held in its messages' lists); and `entry` its whole entry without `name`
 * (its exchange gone where it names it, `name` out of its messages' `to` and `from`, an emptied list and an emptied
 * `messages` left out, as the loader refuses either). The loader holds both sides of a pair, so a delete of `name` alone
 * would leave each of these naming no entry.
 */
export function residentPartnersOf(block, name) {
  const out = [];
  for (const [other, raw] of Object.entries(plain(block) ? block : {})) {
    if (other === name || !plain(raw)) continue;
    const entry = structuredClone(raw);
    const fields = [];
    const lost = {};
    if (plain(entry.exchange) && entry.exchange.with === name) {
      fields.push("exchange");
      lost.exchange = true;
      delete entry.exchange;
    }
    if (plain(entry.messages)) {
      const m = { ...entry.messages };
      for (const key of ["to", "from"]) {
        if (!Array.isArray(m[key]) || !m[key].includes(name)) continue;
        lost[key] = m[key].indexOf(name);
        m[key] = m[key].filter((x) => x !== name);
        if (m[key].length === 0) delete m[key];
      }
      if (lost.to !== undefined || lost.from !== undefined) {
        fields.push("messages");
        if (Object.keys(m).length === 0) delete entry.messages;
        else entry.messages = m;
      }
    }
    if (fields.length > 0) out.push({ name: other, fields, lost, entry });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * Issue #1359: a partner's entry with `name` merged back where a pair delete took it (`lost`, `residentPartnersOf`'s), from
 * its entry as it is now (`current`) and the restored entry of `name` (`restored`): its exchange the restored one's
 * mirrored (`out` and `in` swapped, as the loader holds a pair to), `name` back in its place in its messages' lists. Null
 * where it cannot go back: an exchange it has now, a restored entry whose exchange is not with it, a list that names
 * `name` already. Nothing of the partner comes from the form but the names it lost.
 */
function partnerRestored(current, lost, { name, other, restored }) {
  const entry = structuredClone(current);
  if (lost.exchange === true) {
    const x = restored?.exchange;
    if (entry.exchange !== undefined || !plain(x) || x.with !== other) return null;
    entry.exchange = { with: name, ...(x.in !== undefined ? { out: x.in } : {}), ...(x.out !== undefined ? { in: x.out } : {}) };
  }
  for (const key of ["to", "from"]) {
    if (lost[key] === undefined) continue;
    const m = plain(entry.messages) ? { ...entry.messages } : {};
    const names = Array.isArray(m[key]) ? [...m[key]] : [];
    if (names.includes(name)) return null;
    names.splice(Math.min(lost[key], names.length), 0, name);
    entry.messages = { ...m, [key]: names };
  }
  return entry;
}

/**
 * What a pair delete's Undo may say of a partner: the names it lost, each a place, the digest it was left with
 * (`expectedDigest`, so one changed since is refused) and the digest it had before the delete (`beforeDigest`, so what the
 * Undo rebuilds must be exactly that entry: an exchange's folders, which it mirrors from the restored entry the form sends
 * whole, and a name it never had, are refused unless they are what the partner held). Digests alone: no path, no entry.
 */
const PARTNER_UNDO_KEYS = Object.freeze(["exchange", "to", "from", "expectedDigest", "beforeDigest"]);
const placeOk = (v) => v === undefined || (Number.isSafeInteger(v) && v >= 0 && v < 1000);

/** "labeler loses triage from its exchange and its messages; ops-desk loses triage from its messages": what a pair delete takes from each. */
const losesText = (partners, name) => partners.map((p) => `${p.name} loses ${name} from ${p.fields.map((f) => `its ${f}`).join(" and ")}`).join("; ");
/** "labeler names triage again in its exchange and its messages; ops-desk in its messages": what its Undo puts back. */
const gainsText = (partners, name) => partners.map((p, i) => `${p.name}${i === 0 ? ` names ${name} again` : ""} in ${p.fields.map((f) => `its ${f}`).join(" and ")}`).join("; ");
/** A folder as a preview names it, by its last part. */
const lastPart = (path) => (typeof path === "string" ? path.split("/").filter(Boolean).at(-1) ?? path : "none");
/** What a partner's exchange comes back as (mirrored from the restored entry's), so a moved folder is read before the Confirm. */
const exchangeBackText = (other, name, x) => `${other}'s exchange with ${name} comes back mirrored from ${name}'s: it writes ${x?.out ? `…/${lastPart(x.out)}` : "nothing"} and reads ${x?.in ? `…/${lastPart(x.in)}` : "nothing"}.`;
/** Issue #1359 (S1): each partner whose entry changes restarts, as its worker restarts any entry that changed (`entry-changed`). */
const restartsText = (partners) => `${partners.length === 1 ? `${partners[0].name} restarts` : `${partners.map((p) => p.name).join(" and ")} each restart`} in a new segment from the changed entry, which may reserve from ${partners.length === 1 ? "its" : "each one's"} day hold.`;

/**
 * Issue #1359 (S1): what a delete withdraws, from its questions' records as Valkey holds them (`waiting`, `{ open,
 * answered }`, or null where it did not answer): its worker withdraws an open question and an answer its inbox has not
 * taken (`withdrawAll`, cause `policy`) once the entry is gone.
 */
function withdrawnText(waiting) {
  if (waiting === undefined) return [];
  if (waiting === null) return ["Whether a question of its waits is not known: Valkey did not answer. Its worker withdraws any that waits."];
  const open = Number.isSafeInteger(waiting.open) ? waiting.open : 0;
  const answered = Number.isSafeInteger(waiting.answered) ? waiting.answered : 0;
  // Issue #1462: a To do a person holds until a day was ordered all the same, so the withdrawal leaves it (`question-held`): on that
  // day it asks again with no worker to take a report, and it expires 30 days after that day.
  const held = Number.isSafeInteger(waiting.held) ? waiting.held : 0;
  const parts = [open > 0 ? `${open} open ${open === 1 ? "question" : "questions"}` : null, answered > 0 ? `${answered} ${answered === 1 ? "answer" : "answers"} its inbox has not taken` : null].filter(Boolean);
  return [
    ...(parts.length > 0 ? [`Its ${parts.join(" and ")} ${open + answered === 1 ? "is" : "are"} withdrawn.`] : []),
    ...(held > 0 ? [`${held === 1 ? "Its To do held until a day stays, as it was ordered all the same" : `Its ${held} To dos held until a day stay, as each was ordered all the same`}: on that day ${held === 1 ? "it asks" : "each asks"} again, though no worker takes a report of ${held === 1 ? "it" : "them"} then, and ${held === 1 ? "it expires" : "each expires"} 30 days after that day.`] : []),
  ];
}

const namesOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : plain(v) ? Object.keys(v) : []);
const gained = (before, after) => namesOf(after).filter((x) => !namesOf(before).includes(x));
/**
 * What an edit of a resident's entry widens, in words, one line each (issue #1293, the owner's decision: a change that
 * widens what jobs may do shows on its own line): the image it runs, the hosts it reaches, its credentials, its forge, its
 * folder, its host and venue, and the people and populations it may hear from.
 */
export function residentWidenings(before = {}, after = {}) {
  const lines = [];
  const say = (text) => lines.push(`This widens what it may do. ${text}`);
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (!same(before.image, after.image)) say(`The image: it runs ${after.image ?? "no image"}, with its credentials inside.`);
  if (gained(before.egress, after.egress).length) say(`Egress: it may reach ${gained(before.egress, after.egress).join(", ")}.`);
  if (gained(before.privateEndpoints, after.privateEndpoints).length) say(`Private endpoints: it may reach ${gained(before.privateEndpoints, after.privateEndpoints).join(", ")}.`);
  for (const key of ["secrets", "secretFiles"]) if (gained(before[key], after[key]).length) say(`Credentials: it gets ${gained(before[key], after[key]).join(", ")}.`);
  if (!same(before.secretsProfile, after.secretsProfile) && after.secretsProfile !== undefined) say(`Credentials: its secrets are read by the resolver ${after.secretsProfile}.`);
  if (!same(before.forge, after.forge) && after.forge !== undefined) say("A forge: it gets a forge credential as its entry now names it.");
  if (!same(before.forgeRead, after.forgeRead) && after.forgeRead !== undefined) say("A forge read: its worker reads a forge for it as its entry now names it.");
  if (after.proposeNotes === true && before.proposeNotes !== true) say("Notes: it may propose notes about its project, for a person to adopt. It is told every repository and host folder of its project, and whether a path it names exists there, whatever its reads say.");
  if (!same(before.folder, after.folder)) say(`Its folder: ${after.folder ?? "none"}.`);
  if (!same(before.worker, after.worker)) say(`Its host: ${after.worker ?? "none"}.`);
  if (!same(before.venue, after.venue)) say(`Its venue: ${after.venue ?? "the default"}.`);
  for (const key of ["exchange", "messages", "reads"]) if (!same(before[key], after[key]) && after[key] !== undefined) say(`What it hears from: its ${key} as the entry now says.`);
  return lines;
}

/** Issue #1359: each field of an entry as a preview names it (the WorkResidentEditCalm card's groups' words). */
const FIELD_WORDS = Object.freeze({
  purpose: "What it does", command: "Command", project: "Project", models: "Models", logins: "Whose plan pays", dayHoldUsd: "A day at most", image: "Image", worker: "Machine",
  venue: "Venue", folder: "Folder", memory: "Memory", cpus: "CPUs", heartbeat: "Heartbeat", restart: "Restarts", egress: "Hosts it may reach",
  secrets: "Secrets", secretsProfile: "Secrets profile", privateEndpoints: "Private endpoints", reads: "What it reads", forgeRead: "Issue text", proposeNotes: "May propose notes",
  messages: "Messages", exchange: "Exchange", pages: "Its page", forge: "Forge token", secretFiles: "File secrets", starter: "Starter", console: "The Assistant",
});

/** A field's value in a preview's words: a list by its members, a day's money in dollars, a secret by its names alone, never its reference. */
function valueWords(key, value) {
  // An entry without `egress` reaches no host (`INT-RESIDENTS-BLOCK`): emptied, it is cut off from its models' too.
  if (key === "egress" && (value === undefined || (Array.isArray(value) && value.length === 0))) return "no host";
  // Issue #1605: by the login's id, as every preview names one.
  if (key === "logins") return plain(value) && Object.keys(value).length > 0 ? Object.entries(value).map(([provider, id]) => `${id} for ${provider}`).join(", ") : "its project's login or its machine's default";
  if (value === undefined) return "left to its default";
  if ((key === "secrets" || key === "secretFiles") && value !== null && typeof value === "object") return `by name ${namesOf(value).join(", ") || "none"}`;
  if (key === "dayHoldUsd") return `$${value}`;
  if (key === "purpose") return "its words";
  if (key === "image" && typeof value === "string") return value.replace(/@sha256:([0-9a-f]{12})[0-9a-f]+$/, "@sha256:$1…");
  if (Array.isArray(value)) return value.length === 0 ? "none" : value.join(", ");
  if (value !== null && typeof value === "object") return JSON.stringify(canonical(value)).replace(/"/g, "").replace(/,/g, ", ").replace(/:/g, ": ");
  return String(value);
}

/**
 * Issue #1359 (the WorkResidentEditCalm card): each change of an edit in words, one line a field, in the card's order of its groups, before
 * the widenings, which say on their own line what it may now do that it could not. A secret's reference never stands in it.
 */
export function residentChanges(before = {}, after = {}) {
  const same = (a, b) => JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
  const keys = Object.keys(FIELD_WORDS).filter((k) => !same(before[k], after[k]));
  return keys.map((k) => (k === "purpose" ? "What it does: in new words" : (k === "secrets" || k === "secretFiles") && namesOf(before[k]).join() === namesOf(after[k]).join() ? `${FIELD_WORDS[k]}: written again, the same names` : `${FIELD_WORDS[k]}: ${valueWords(k, before[k])} to ${valueWords(k, after[k])}`));
}

/** What an added entry reaches, reads and makes, in a preview's words: its hosts, its keys by its worker, the repositories it reads, its folder. */
function addedLines(entry) {
  const hosts = namesOf(entry.egress);
  const repos = namesOf(entry.reads?.repos);
  const keys = Array.isArray(entry.models) && entry.models.length > 0 ? `, with the keys its worker, ${entry.worker}, holds for it` : "";
  return [`It reaches ${hosts.length === 0 ? "no host but what its model endpoints grant" : `${hosts.join(", ")} only`}${keys}, and ${repos.length === 0 ? "reads no repository" : `reads ${repos.join(", ")}`}.`, `Its folder ${entry.folder} is made now, 0700, and stays when it is deleted.`];
}

/** Whether an edit leaves who pays as it is: the logins it names, and the machine they must be on. */
const sameLogins = (before, after) => !plain(after?.logins) || (JSON.stringify(canonical(before?.logins ?? null)) === JSON.stringify(canonical(after.logins)) && before?.worker === after.worker);

const residentsText = (raw) => `${JSON.stringify({ residents: raw.residents ?? {} }, null, 2)}\n`;

/**
 * `createResidentEntryActions({ paths, fs, readHosts, workerName })` -> `{ preview(op, body, ctx), apply(entry, ctx) }`.
 * `ctx`: `{ surface, role, asked }`, `asked` the preview's asked-by (`chat` its conversation for a fleet chat card).
 */
export function createResidentEntryActions({ paths, fs = nodeFs, now = Date.now, readHosts = async () => ({ hosts: [] }), workerName = null, versions = {} } = {}) {
  async function plan(op, body, ctx) {
    if (ctx?.surface !== "console" || ctx?.role !== "operator") return refuse("Only a person in the operator console can change a resident's entry.", 403);
    if (!paths?.triggersPath) return refuse("This console does not name its triggers file.", 409);
    if (!plain(body)) return refuse("The resident form is not an object.");
    const chat = typeof ctx.asked?.chat === "string";
    if (chat && op === "fleet-chat-declare") return refuse("Switching the Assistant on is yours alone, on Setup.", 403);
    if (chat) {
      const why = residentProposalRefusal(body);
      if (why) return refuse(why, 403);
    }
    let text, raw;
    try {
      text = fs.readFileSync(paths.triggersPath, "utf8");
      parseTriggersDocument(text, paths.triggersPath, versions);
      raw = JSON.parse(text);
    } catch {
      return refuse("The triggers file could not be read or is invalid; correct it before changing a resident.", 409);
    }
    const block = plain(raw.residents) ? raw.residents : {};
    const consoleEntry = Object.keys(block).find((n) => block[n]?.console === true) ?? null;
    const name = op === "fleet-chat-declare" ? "fleet-chat" : body.name;
    if (typeof name !== "string" || !NAME_RE.test(name) || name.includes("pi-")) return refuse("A resident's name is 2 to 24 of a-z, 0-9 and -, starting with a letter, never holding pi-.");
    // Issue #1359: `new` is the address of New always-on automation (`/automation/residents/new`), so no automation added here takes it.
    if (op === "resident-add" && name === RESIDENT_NEW_PAGE_NAME) return refuse(RESIDENT_NEW_NAME_REFUSAL);
    const exists = Object.hasOwn(block, name);
    if (chat && (name === consoleEntry || body.console !== undefined)) return refuse("The Assistant never changes its own entry.", 403);
    let entry = null;
    let inverseBody = null;
    // Issue #1359: the entries a delete of a pair takes it out of, or its Undo puts back, `{ name, fields, entry }`.
    let partners = [];
    if (op !== "resident-delete" && body.unpair !== undefined) return refuse("unpair goes with a delete.");
    if (op !== "resident-add" && body.partners !== undefined) return refuse("partners goes with an add, a delete's Undo.");
    if (op === "resident-delete") {
      if (!exists) return { unchanged: `No resident is named ${name}.` };
      if (body.unpair !== undefined && body.unpair !== true) return refuse("unpair is true, or left out.");
      // Issue #1359: a delete of a pair, a person's (`unpair`): one write, which also takes it out of every entry that names
      // it. Without it, a resident another entry names is refused below, as the loader refuses that file.
      if (body.unpair === true) partners = residentPartnersOf(block, name);
      inverseBody = { name, ...structuredClone(block[name]) };
    } else if (op === "resident-edit") {
      if (!exists) return refuse(`No resident is named ${name}; add it instead.`, 404);
      if (body.expectedDigest !== undefined && body.expectedDigest !== residentEntryDigestOf(block[name])) return refuse(`${name}'s entry changed after you looked; reload its page and edit it again.`, 409);
      const fields = entryFieldsOf(body);
      // An edit can remove a field (`unset`, a person's), and its Undo removes what it added: merging the old entry back
      // alone kept every field the edit added, a credential grant or a wider feed among them (#1226's read).
      const unset = body.unset === undefined ? [] : Array.isArray(body.unset) ? body.unset : null;
      if (unset === null || unset.some((k) => typeof k !== "string" || !ENTRY_KEYS.includes(k))) return refuse("unset lists the entry's own fields by name.");
      if (unset.some((k) => Object.hasOwn(fields, k))) return refuse("A field cannot be both set and unset in one edit.");
      entry = { ...structuredClone(block[name]), ...fields };
      for (const k of unset) delete entry[k];
      const added = Object.keys(entry).filter((k) => !Object.hasOwn(block[name], k));
      inverseBody = { name, ...structuredClone(block[name]), expectedDigest: residentEntryDigestOf(entry), ...(added.length > 0 ? { unset: added } : {}) };
    } else {
      if (op === "fleet-chat-declare" && consoleEntry !== null) return { unchanged: `The Assistant is declared already, as ${consoleEntry}.` };
      if (exists) return refuse(`A resident is named ${name} already; choose another name, or edit it.`, 409);
      // Issue #1359: a delete of a pair's Undo puts `name` back where the delete took it from each entry, and nothing else:
      // each partner says only the names it lost (`exchange`, its place in `to` and `from`) and the digest the delete
      // left it with, refused where it changed since. Its entry itself comes from this file, never from the form.
      if (body.partners !== undefined) {
        const shape = "partners names the entries to put back, each with the names it lost (exchange, to, from), the digest the delete left it with and the one it had before.";
        if (!plain(body.partners) || Object.keys(body.partners).length === 0) return refuse(shape);
        for (const [other, p] of Object.entries(body.partners)) {
          if (other === name || !NAME_RE.test(other) || !plain(p) || Object.keys(p).some((k) => !PARTNER_UNDO_KEYS.includes(k)) || typeof p.expectedDigest !== "string" || typeof p.beforeDigest !== "string") return refuse(shape);
          if ((p.exchange !== undefined && p.exchange !== true) || !placeOk(p.to) || !placeOk(p.from) || (p.exchange === undefined && p.to === undefined && p.from === undefined)) return refuse(shape);
          if (!Object.hasOwn(block, other)) return refuse(`${other} is no longer an entry of the block; nothing was written.`, 409);
          if (residentEntryDigestOf(block[other]) !== p.expectedDigest) return refuse(`${other}'s entry changed after the delete; nothing was written. Put the pair back by hand on its page.`, 409);
          const lost = { ...(p.exchange === true ? { exchange: true } : {}), ...(p.to !== undefined ? { to: p.to } : {}), ...(p.from !== undefined ? { from: p.from } : {}) };
          partners.push({ name: other, lost, beforeDigest: p.beforeDigest, fields: [...(lost.exchange ? ["exchange"] : []), ...(lost.to !== undefined || lost.from !== undefined ? ["messages"] : [])], entry: null });
        }
      }
      const fields = entryFieldsOf(body);
      if (op === "fleet-chat-declare") {
        if (!Array.isArray(fields.models) || fields.models.length === 0) return refuse("Choose the model the Assistant answers with.");
        Object.assign(fields, { purpose: fields.purpose ?? "The Assistant: answers questions about this deployment and proposes its changes for you to confirm.", command: "/fleet-chat", console: true, dayHoldUsd: fields.dayHoldUsd ?? "2", heartbeat: fields.heartbeat ?? false });
      }
      let hosts = [];
      try {
        // `readHosts` answers `{ hosts, incomplete?, unreachable? }` (read-model.mjs), not a list: the lab found a list
        // assumed here, so no host and no image was ever found on a real console (issue #1219).
        const read = await readHosts();
        hosts = Array.isArray(read?.hosts) ? read.hosts : [];
      } catch {
        hosts = [];
      }
      const image = fields.image ?? defaultImageOf(hosts, workerName);
      if (typeof image !== "string") return refuse(`The job image on ${workerName ?? "this host"} has no registry digest yet: run pi-dispatch up (it pulls the release) or name the image by its digest on the resident's form.`, 409);
      // Issue #1359: a delete of a pair's Undo (`partners`) writes its entry back as it was, with no default added: an egress
      // its entry left to its worker would otherwise come back written out, as hosts it was never given in the file.
      entry = partners.length > 0 ? { ...fields, image } : {
        purpose: fields.purpose ?? `${name}, added in the console`,
        ...fields,
        image,
        folder: fields.folder ?? defaultFolderOf(paths.triggersPath, name),
        worker: fields.worker ?? workerName,
        venue: fields.venue ?? "local",
        ...(fields.egress === undefined && Array.isArray(fields.models) && fields.models.length > 0 ? defaultEgressOf(fields.models) : {}),
      };
      if (typeof entry.worker !== "string") return refuse("Name the worker that runs it; this console knows no worker of its own host.", 409);
      // Each partner as it is now with `name` merged back, and only that: taken out again it must be exactly what it is now.
      for (const p of partners) {
        const back = partnerRestored(block[p.name], p.lost, { name, other: p.name, restored: entry });
        const again = back === null ? null : residentPartnersOf({ ...block, [name]: entry, [p.name]: back }, name).find((q) => q.name === p.name);
        if (back === null || !again || residentEntryDigestOf(again.entry) !== residentEntryDigestOf(block[p.name])) return refuse(`${p.name} cannot take ${name} back as the delete took it; nothing was written. Put the pair back by hand on its page.`, 409);
        // And what it rebuilds is the very entry the partner had before the delete: the exchange's folders the restored
        // entry carries, and every name, are that entry's or nothing is written.
        if (residentEntryDigestOf(back) !== p.beforeDigest) return refuse(`${p.name} would not come back as it was before the delete (its exchange or its messages differ); nothing was written. Put the pair back by hand on its page.`, 409);
        p.entry = back;
      }
      inverseBody = { name };
    }
    const partnerEntries = partners.length === 0 ? null : Object.fromEntries(partners.map((p) => [p.name, p.entry]));
    const next = proposed(raw, { op: op === "resident-delete" ? "delete" : "set", name, entry, partners: partnerEntries });
    let nextText;
    try {
      nextText = triggersFileText(next.triggers ?? [], next, versions);
      parseTriggersDocument(nextText, paths.triggersPath, versions);
    } catch (error) {
      const said = String(error?.message ?? "").split(": /")[0].slice(0, 300);
      return refuse(`The triggers file would not load with this change (${said || "the entry is invalid"}); nothing was written.`, 409);
    }
    const word = { "resident-add": "Add", "resident-edit": "Change", "resident-delete": "Delete", "fleet-chat-declare": "Switch on" }[op];
    const others = partners.length === 1 ? "1 other entry" : `${partners.length} other entries`;
    // Issue #1359: its Undo, for a delete of a pair: each entry it changed put back as it was, refused where one changed since.
    // Each partner by the names it lost alone: no entry of another resident, no secret reference and no folder rides the form.
    if (op === "resident-delete" && partners.length > 0) inverseBody.partners = Object.fromEntries(partners.map((p) => [p.name, { ...p.lost, expectedDigest: residentEntryDigestOf(p.entry), beforeDigest: residentEntryDigestOf(block[p.name]) }]));
    // Issue #1359 (S1): what a delete withdraws, asked of Valkey where the console can (`ctx.questionsWaiting`).
    const waiting = op === "resident-delete" && typeof ctx.questionsWaiting === "function" ? await Promise.resolve().then(() => ctx.questionsWaiting(name)).catch(() => null) : undefined;
    const summary = [
      // Issue #1359: an add and a change are headed by its name alone, as the WorkResidentEditCalm card heads them.
      op === "fleet-chat-declare" ? "Switch on the Assistant" : partners.length > 0 ? `${word} ${name}, and ${op === "resident-delete" ? `take it out of ${others}` : `put it back in ${others}`}` : op === "resident-delete" ? `${word} resident ${name}` : `${word} ${name}`,
      op === "resident-delete" ? `Its worker stops it on its next tick; its folder ${block[name]?.folder ?? ""} and its pages stay.` : op === "resident-edit" ? (Array.isArray(entry?.models) && entry.models.length > 0 ? "Its worker restarts it in a new segment, which may spend from its day hold." : "Its worker restarts it in a new segment; it calls no model, so it spends nothing.") : `Its worker, ${entry.worker}, starts it on its next tick${entry.dayHoldUsd ? `, holding up to $${entry.dayHoldUsd} of the day` : ""}.`,
      ...(op === "resident-delete" && partners.length > 0 ? [`${losesText(partners, name)}. ${partners.length === 1 ? "It stays" : "Each stays"}, and no longer names ${name}.`, restartsText(partners)] : []),
      ...(op === "resident-delete" ? withdrawnText(waiting) : []),
      // Issue #1359 (the WorkResidentEditCalm card): what one added from nothing reaches and reads, and that its folder is made now.
      ...(op === "resident-add" && partners.length === 0 ? addedLines(entry) : []),
      ...(op === "resident-add" && partners.length > 0 ? [`${gainsText(partners, name)}, as before the delete. Nothing else of ${partners.length === 1 ? "it" : "them"} changes.`, restartsText(partners), ...partners.filter((p) => p.lost.exchange).map((p) => exchangeBackText(p.name, name, p.entry.exchange))] : []),
      ...(entry?.image && op !== "resident-edit" ? [`Image ${entry.image.replace(/@sha256:([0-9a-f]{12})[0-9a-f]+$/, "@sha256:$1…")}`] : []),
      // Issue #1359: each change in words (the WorkResidentEditCalm card); issue #1293 (PR 7): then what the change lets it reach or
      // run that it could not, each on its own line.
      ...(op === "resident-edit" ? [...residentChanges(block[name], entry), ...residentWidenings(block[name], entry)] : []),
      // Issue #1906: a higher day gives nothing back to a day that is gone.
      ...(op === "resident-edit" && block[name]?.dayHoldUsd !== undefined && entry?.dayHoldUsd !== undefined && String(block[name].dayHoldUsd) !== String(entry.dayHoldUsd) ? ["Where today's limit is gone already, the new one counts from 00:00 UTC."] : []),
      // Issue #1605: whether the login it names is on the one machine it runs on, before a person confirms whose plan pays.
      ...(op === "resident-delete" || typeof ctx.loginNotes !== "function" || sameLogins(op === "resident-edit" ? block[name] : {}, entry) ? [] : await ctx.loginNotes(entry)),
      ...(chat ? ["Asked by the Assistant, in your conversation: read every field before you confirm."] : []),
      // Issue #1252: a model this host's ChatGPT sign-in does not offer is said here, before the resident starts and fails.
      // Issue #1359: in the words of an always-on automation's preview (the WorkResidentEditCalm card), naming it.
      ...(op === "resident-delete" || typeof ctx.catalogNotes !== "function" ? [] : ctx.catalogNotes((Array.isArray(entry?.models) ? entry.models : []).map((m) => (typeof m === "string" ? m : m?.ref)), name)),
    ];
    const created = op === "resident-add" || op === "fleet-chat-declare" ? entry.folder : null;
    return {
      target: paths.triggersPath,
      expect: [{ path: paths.triggersPath, text }],
      beforeText: residentsText(raw),
      afterText: residentsText(next),
      beforeDigest: sha(text),
      afterDigest: sha(nextText),
      summary,
      plan: { op, name, inverseBody, created, partners: partners.map((p) => p.name) },
      payload: { op, name, entry, created, ...(partnerEntries === null ? {} : { partners: partnerEntries }) },
    };
  }

  async function apply(entry, ctx) {
    if (ctx?.surface !== "console" || ctx?.role !== "operator") return { invalid: "Only a person in the operator console can change a resident's entry." };
    const payload = entry?.payload;
    if (!payload || !RESIDENT_ENTRY_ACTIONS.includes(payload.op)) return { invalid: "The resident change is not one this console planned; preview it again." };
    const expected = Array.isArray(entry.expect) ? entry.expect : [];
    if (typeof payload.created === "string") {
      try {
        fs.mkdirSync(payload.created, { recursive: true, mode: 0o700 });
      } catch (error) {
        return { invalid: `The resident's folder ${payload.created} could not be made (${error?.code ?? "error"}); nothing was written.` };
      }
    }
    const written = writeTriggers({ triggersPath: paths.triggersPath, mutate: (entries) => entries, mutateDocument: (doc) => proposed(doc, { op: payload.op === "resident-delete" ? "delete" : "set", name: payload.name, entry: payload.entry, partners: plain(payload.partners) ? payload.partners : null }), expect: expected, fs, now, ...versions });
    // Issue #1359 (S1): the entries a pair's change also wrote, named on the audit's second row under the same ticket
    // (`auditNote`, INT-CONSOLE-AUDIT-LOG's "a write that landed with something still to say").
    const others = plain(payload.partners) ? Object.keys(payload.partners).sort() : [];
    if (others.length === 0) return written;
    const auditNote = `${payload.op === "resident-delete" ? `also took ${payload.name} out of` : `also put ${payload.name} back in`} the ${others.length === 1 ? "entry" : "entries"} of ${others.join(" and ")}`;
    const noted = (out) => (out?.ok === true ? { ...out, auditNote } : out);
    return typeof written?.then === "function" ? written.then(noted) : noted(written);
  }

  return { preview: (op, body, ctx) => plan(op, body, ctx), apply };
}
