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
export const RESIDENT_ENTRY_FIELDS = Object.freeze(["name", "purpose", "command", "models", "dayHoldUsd", "reads", "pages", "heartbeat", "restart", "memory", "cpus", "project", "starter", "image", "folder", "worker", "venue", "egress", "secrets", "secretsProfile", "privateEndpoints", "exchange", "forge", "secretFiles", "console", "messages", "forgeRead", "expectedDigest", "unset", "unpair", "partners"]);
/** What only a person's own form may set: a chat proposal setting any of them, at any depth, is refused. */
// `reads` widens which repositories', folders' and triggers' job lines its feed holds; `unset` removes fields (#1226's read).
// `messages` (issue #1266) opens a channel between two residents' populations, or from people, and `forgeRead` (issue
// #1263) has the worker read a forge for it: each crosses a population as an exchange does. `unpair` and `partners`
// (issue #1359) change other entries' exchange and messages, which are a person's to change.
export const RESIDENT_PERSON_ONLY_FIELDS = Object.freeze(["image", "egress", "secrets", "secretsProfile", "forge", "folder", "worker", "venue", "console", "exchange", "privateEndpoints", "secretFiles", "reads", "messages", "forgeRead", "unset", "unpair", "partners"]);
const NAME_RE = /^[a-z][a-z0-9-]{0,22}[a-z0-9]$/;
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
  for (const key of keysDeep(body)) if (PERSON_ONLY_FOLDED.has(fold(key))) return `the fleet chat cannot set ${key} on a resident: only a person can, on its page`;
  // The one command a chat proposal may give a resident: a starter's desk, by the worker's own rule (`deskCommandProblem`).
  if (body?.command !== undefined) {
    if (!isDeskCommand(body.command)) return "the fleet chat can give a resident only a desk's command (/desk <skill>)";
    const problem = deskCommandProblem(body.command);
    if (problem !== null) return `the fleet chat can give a resident only a desk's command: ${problem}`;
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
 * Issue #1359: the entries of a raw block that name `name`, each `{ name, fields, entry }`: `fields` of `exchange` and
 * `messages`, and `entry` its whole entry without `name` (its exchange gone where it names it, `name` out of its messages'
 * `to` and `from`, an emptied list and an emptied `messages` left out, as the loader refuses either). The loader holds both
 * sides of a pair, so a delete of `name` alone would leave each of these naming no entry.
 */
export function residentPartnersOf(block, name) {
  const out = [];
  for (const [other, raw] of Object.entries(plain(block) ? block : {})) {
    if (other === name || !plain(raw)) continue;
    const entry = structuredClone(raw);
    const fields = [];
    if (plain(entry.exchange) && entry.exchange.with === name) {
      fields.push("exchange");
      delete entry.exchange;
    }
    if (plain(entry.messages)) {
      const m = { ...entry.messages };
      let named = false;
      for (const key of ["to", "from"]) {
        if (!Array.isArray(m[key]) || !m[key].includes(name)) continue;
        named = true;
        m[key] = m[key].filter((x) => x !== name);
        if (m[key].length === 0) delete m[key];
      }
      if (named) {
        fields.push("messages");
        if (Object.keys(m).length === 0) delete entry.messages;
        else entry.messages = m;
      }
    }
    if (fields.length > 0) out.push({ name: other, fields, entry });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** "labeler's entry loses its exchange and its messages; ops-desk's loses its messages": what a pair delete takes from each. */
const losesText = (partners) => partners.map((p, i) => `${p.name}'s${i === 0 ? " entry" : ""} loses ${p.fields.map((f) => `its ${f}`).join(" and ")}`).join("; ");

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
  if (!same(before.folder, after.folder)) say(`Its folder: ${after.folder ?? "none"}.`);
  if (!same(before.worker, after.worker)) say(`Its host: ${after.worker ?? "none"}.`);
  if (!same(before.venue, after.venue)) say(`Its venue: ${after.venue ?? "the default"}.`);
  for (const key of ["exchange", "messages", "reads"]) if (!same(before[key], after[key]) && after[key] !== undefined) say(`What it hears from: its ${key} as the entry now says.`);
  return lines;
}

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
    if (chat && op === "fleet-chat-declare") return refuse("Switching the fleet chat on is yours alone, on Setup.", 403);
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
    const exists = Object.hasOwn(block, name);
    if (chat && (name === consoleEntry || body.console !== undefined)) return refuse("The fleet chat never changes its own entry.", 403);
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
      if (op === "fleet-chat-declare" && consoleEntry !== null) return { unchanged: `The fleet chat is declared already, as ${consoleEntry}.` };
      if (exists) return refuse(`A resident is named ${name} already; choose another name, or edit it.`, 409);
      // Issue #1359: a delete of a pair's Undo puts each entry it changed back as it was, refused where one changed since.
      if (body.partners !== undefined) {
        if (!plain(body.partners) || Object.keys(body.partners).length === 0) return refuse("partners names the entries to put back, each with its entry and the digest it had.");
        for (const [other, p] of Object.entries(body.partners)) {
          if (other === name || !NAME_RE.test(other) || !plain(p) || !plain(p.entry) || typeof p.expectedDigest !== "string") return refuse("partners names the entries to put back, each with its entry and the digest it had.");
          if (!Object.hasOwn(block, other)) return refuse(`${other} is no longer an entry of the block; nothing was written.`, 409);
          if (residentEntryDigestOf(block[other]) !== p.expectedDigest) return refuse(`${other}'s entry changed after the delete; nothing was written. Put the pair back by hand on its page.`, 409);
          partners.push({ name: other, fields: [], entry: structuredClone(p.entry) });
        }
      }
      const fields = entryFieldsOf(body);
      if (op === "fleet-chat-declare") {
        if (!Array.isArray(fields.models) || fields.models.length === 0) return refuse("Choose the model the fleet chat answers with.");
        Object.assign(fields, { purpose: fields.purpose ?? "The fleet chat: answers questions about this deployment and proposes its changes for you to confirm.", command: "/fleet-chat", console: true, dayHoldUsd: fields.dayHoldUsd ?? "2", heartbeat: fields.heartbeat ?? false });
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
    if (op === "resident-delete" && partners.length > 0) inverseBody.partners = Object.fromEntries(partners.map((p) => [p.name, { entry: structuredClone(block[p.name]), expectedDigest: residentEntryDigestOf(p.entry) }]));
    const summary = [
      op === "fleet-chat-declare" ? "Switch on the fleet chat" : partners.length > 0 ? `${word} ${name}, and ${op === "resident-delete" ? `take it out of ${others}` : `put ${others} back as ${partners.length === 1 ? "it was" : "they were"}`}` : `${word} resident ${name}`,
      op === "resident-delete" ? `Its worker stops it on its next tick; its folder ${block[name]?.folder ?? ""} and its pages stay.` : op === "resident-edit" ? "Its worker restarts it in a new segment, which may spend from its day hold." : `Its worker, ${entry.worker}, starts it on its next tick${entry.dayHoldUsd ? `, holding up to $${entry.dayHoldUsd} of the day` : ""}.`,
      ...(op === "resident-delete" && partners.length > 0 ? [`${losesText(partners)}. ${partners.length === 1 ? "It stays" : "Each stays"}, and no longer names ${name}.`] : []),
      ...(op === "resident-add" && partners.length > 0 ? [`${partners.map((p) => p.name).join(" and ")} ${partners.length === 1 ? "names" : "name"} ${name} again, as before the delete.`] : []),
      ...(entry?.image ? [`Image ${entry.image.replace(/@sha256:([0-9a-f]{12})[0-9a-f]+$/, "@sha256:$1…")}`] : []),
      // Issue #1293 (PR 7): what the change lets it reach or run that it could not, each on its own line.
      ...(op === "resident-edit" ? residentWidenings(block[name], entry) : []),
      ...(chat ? ["Asked by the fleet chat, in your conversation: read every field before you confirm."] : []),
      // Issue #1252: a model this host's ChatGPT sign-in does not offer is said here, before the resident starts and fails.
      ...(op === "resident-delete" || typeof ctx.catalogNotes !== "function" ? [] : ctx.catalogNotes((Array.isArray(entry?.models) ? entry.models : []).map((m) => (typeof m === "string" ? m : m?.ref)))),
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
    return writeTriggers({ triggersPath: paths.triggersPath, mutate: (entries) => entries, mutateDocument: (doc) => proposed(doc, { op: payload.op === "resident-delete" ? "delete" : "set", name: payload.name, entry: payload.entry, partners: plain(payload.partners) ? payload.partners : null }), expect: expected, fs, now, ...versions });
  }

  return { preview: (op, body, ctx) => plan(op, body, ctx), apply };
}
