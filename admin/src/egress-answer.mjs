/**
 * The hosts a question asks to reach (`egressHosts`, issue #1416, INT-REQUEST-FIELDS-CONTRACT), read for the one press that opens them
 * and answers: which question, which automation asked it now, and why it cannot be done where it cannot.
 *
 * NOTHING A PAGE SENDS NAMES A HOST. The body is the question and the generation the page drew; the names are the record's, so what a
 * person confirms is what the preview read, and a question asked again since with another host refuses.
 *
 * "ALLOWED" IS SAID ONLY WHERE IT WILL BE TRUE. A block of everyone's or of its project's wins over the list this writes, so a host on
 * one refuses. And a question is its automation's by that automation's whole `run` where another one looks the same (`askerEntryOf`),
 * so a changed list there would take the question away: judged over the file as it would be (`asksStill`), before anything is written.
 * All of it is asked at the preview and AGAIN AT THE CONFIRM, right before the list is written: a host opened for a question that was
 * withdrawn or answered No in between would be open for nobody's reason.
 *
 * A TO DO (issue #1745) is told no the same way, `sitesAsked`: a person lets pi look it up on a site that was closed to it. There the names are
 * the ones the worker counted or the agent asked for, both the record's, and one that the person wrote themselves. A page sends which of the
 * record's it ticked, and one that is not there refuses.
 */
import * as nodeFs from "node:fs";
import { makeRedisClient } from "@edgehero/pi-dispatch/connection";
import { listProjectsOf } from "@edgehero/pi-dispatch/egress-lists";
import { egressListed } from "@edgehero/pi-dispatch/egress-names";
import { makeCheckQuestionPolicy } from "@edgehero/pi-dispatch/pickup-file-gates";
import { makeQuestionStore, questionRequestOf } from "@edgehero/pi-dispatch/question-record";
import { closedSiteTrusted } from "@edgehero/pi-dispatch/closed-sites";
import { isTodo } from "@edgehero/pi-dispatch/question-todo";
import { REQUEST_EGRESS_HOSTS_MAX } from "@edgehero/pi-dispatch/request-contract";
import { parseTriggers } from "@edgehero/pi-dispatch/triggers";
import { automationNow, everyoneListsOf, listsOf } from "./egress-view.mjs";
import { egressNamesOf, listed } from "./egress-plans.mjs";
import { markOf } from "./sites-opened.mjs";
import { fileFormValueDigest } from "./file-form-fields.mjs";
import { boundedClient } from "./job-actions.mjs";

const NOTHING = "Nothing was changed.";
const READ_MS = 2500;
const refuse = (words, status = 409, trail = words) => ({ refusal: `${words} ${NOTHING}`, status, trail });

/** Question `id` as it is asked now, read whole within its bound: `{ record }`, or a refusal. `thing` is what a sentence calls it. */
async function askedNow({ url, id, generation, triggersPath, redisFn, now, thing = "question" }) {
  if (typeof id !== "string" || !/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(generation) || generation < 1) return refuse(`A ${thing} is named by its record's id and the generation the page showed.`, 400);
  if (typeof triggersPath !== "string" || triggersPath === "") return refuse("The triggers file is not known here, so there is no list to put a host on.");
  let redis = null, got, timer;
  try {
    redis = boundedClient(redisFn, url);
    got = await Promise.race([makeQuestionStore({ redis, now }).read(id), new Promise((resolve) => { timer = setTimeout(() => resolve({ ok: false }), READ_MS); })]);
  } catch {
    got = { ok: false };
  } finally {
    clearTimeout(timer);
    try { redis?.disconnect?.(); } catch { /* It is gone either way. */ }
  }
  if (!got.ok || got.newer) return refuse(`The ${thing} could not be read.`, 503);
  const record = got.record;
  if (!record) return refuse(`This ${thing}'s record is gone.`);
  if (record.state !== "open") return refuse(`This ${thing} is no longer open (${record.state}).`);
  if (record.generation !== generation) return refuse(`This ${thing} was asked again since the page was drawn. Reload it and look at what it asks for now.`);
  return { record };
}

/**
 * Whether a block list shuts one of `hosts` for the repository `scope`: `{ inside }`, the blocked names under a wider one, or a refusal that
 * names the list. By the worker's own reading of its projects, which takes a repository's name in any case.
 */
function blocksOver({ scope, hosts, projects, dir, fs, orElse }) {
  if (projects === null) return refuse("The projects file could not be read, so whether its project blocks a host is not known.", 503);
  const everyone = everyoneListsOf({ dir, fs }).block;
  if (everyone === null) return refuse("Everyone's block list could not be read, so whether it blocks a host is not known.", 503);
  const inside = [];
  for (const [whose, list] of [["Everyone's block list", everyone], ...(scope === null ? [] : listProjectsOf(scope, projects)).map(({ project }) => [`${project.id}'s block list`, project.egress?.block ?? []])]) {
    const shut = hosts.filter((host) => egressListed(list, host) !== null);
    const words = (which) => `${whose} has ${which}, and a block wins over every allow, so pi could not reach ${shut.length === 1 ? "it" : "them"}. Take ${shut.length === 1 ? "it" : "them"} off that list first, or ${orElse}.`;
    if (shut.length > 0) return refuse(words(listed(shut)), 409, words(shut.length === hosts.length ? (shut.length === 1 ? "the host" : "the hosts") : `${shut.length} of the ${hosts.length} hosts`));
    const under = list.filter((name) => hosts.some((host) => host.startsWith(".") && egressListed([host], name.replace(/^\./, "")) !== null));
    if (under.length > 0) inside.push({ whose, names: under });
  }
  return { inside };
}

/** The triggers file's entries as they stand in it, each with its digest by place, or null where it could not be read. */
function entriesOf(triggersPath, fs) {
  try {
    const raw = JSON.parse(fs.readFileSync(triggersPath, "utf8")).triggers;
    return Array.isArray(raw) ? raw : null;
  } catch {
    return null;
  }
}
const digestIn = (raw) => (index) => (raw[index] === undefined ? null : fileFormValueDigest(raw[index]));

/**
 * What question `id` asks to reach: `{ record, hosts, index, digestOf, inside }`, or `{ refusal, status, trail }`: `index` its asker's place,
 * `digestOf(i)` an entry's as the file has it, `inside` the blocked names under a wider one it asks for, `{ whose, names }` each, and
 * `trail` the refusal's words without a host's name, which is all an audit row may hold. `projects` are the file's, null where it was not
 * read, and `dir` this console's deployment folder, for everyone's block list. `inLine(record)` is whether an answer to it waits already
 * (`questionAnswerInLine`): not known refuses too, since that answer may be a No.
 */
export async function hostsAsked({ url, id, generation, triggersPath, projects, dir, inLine, fs = nodeFs, redisFn = makeRedisClient, now = () => Date.now() }) {
  const asked = await askedNow({ url, id, generation, triggersPath, redisFn, now });
  if (asked.refusal) return asked;
  const { record } = asked;
  const first = await inLine(record).catch(() => ({ unreachable: true }));
  if (first.jobId) return refuse(`${first.by ?? "Somebody"} answered this question already: ${first.jobId} is in line with the answer. To send another one, withdraw that first.`);
  if (first.jobId !== null) return refuse("Whether an answer to this question is in line already could not be read, and it may be a No. Try again.", 503);
  const hosts = questionRequestOf(record)?.egressHosts;
  if (!Array.isArray(hosts) || hosts.length === 0 || record.mode === "page" || isTodo(record)) return refuse("This question asks to reach no host.");
  const found = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs })(record);
  if (found.newer || found.unavailable) return refuse("The triggers file could not be read, so which automation asked is not known.", 503);
  if (!found.ok) return refuse("The automation that asked this changed or is gone, so there is no list of its own to put a host on.");
  const blocks = blocksOver({ scope: { kind: record.kind, repo: record.repo }, hosts, projects, dir, fs, orElse: "answer in your own words" });
  if (blocks.refusal) return blocks;
  const raw = entriesOf(triggersPath, fs);
  if (raw === null) return refuse("The triggers file could not be read, so which automation asked is not known.", 503);
  return { record, hosts, inside: blocks.inside, index: found.index, digestOf: digestIn(raw) };
}

/**
 * Where a site may open, as a preview offers it. The first one that is there is what it opens for until a person picks another: the project (issue
 * #1875), since the next automation of it would meet the same site.
 */
export const SITE_LEVELS = Object.freeze(["project", "automation", "everyone"]);
/** The repository a To do is about: its own, or the one of the item an always-on automation named. */
const scopeOf = (record) => {
  if (record.mode !== "page") return { kind: record.kind, repo: record.repo };
  const at = /^([a-z]+):(.+)[#!][0-9]+$/u.exec(record.item ?? "");
  return at === null ? null : { kind: at[1], repo: at[2] };
};
/** The sites a To do holds that a person can let pi read, as the page and this read them: the ones the agent asked for and the ones that were closed to its task. */
export function sitesOf(record) {
  const closed = Array.isArray(record?.closedSites) ? record.closedSites : [];
  const asked = questionRequestOf(record)?.egressHosts ?? [];
  return [...closed, ...asked.filter((host) => !closed.some((site) => site.host === host)).map((host) => ({ host, count: 0, runs: 0, at: null, reason: "unlisted", from: null }))];
}

/**
 * The sites a person lets pi read in place of doing To do `id` (issue #1745): `{ record, hosts, sites, typed, inside, scope, levels, automation }`, or
 * a refusal. `ticked` are names the page ticked, each one of the record's (`sitesOf`), and `typed` one that the person wrote. `levels` is for whom
 * they may open, `automation` `{ index, digest }` of the one that works on it: the asker's of a job, and of an always-on automation's To do the one
 * whose runs were refused the site, since that is the one that works on the issue. It is left out where that is not known for certain.
 */
export async function sitesAsked({ url, id, generation, ticked = [], typed = null, triggersPath, projects, dir, fs = nodeFs, redisFn = makeRedisClient, now = () => Date.now() }) {
  const asked = await askedNow({ url, id, generation, triggersPath, redisFn, now, thing: "To do" });
  if (asked.refusal) return asked;
  const { record } = asked;
  if (!isTodo(record)) return refuse("This asks for no work of a person, so it is answered and not told no.");
  if (record.kind === "local") return refuse("A task on a folder has no list of sites of its own. Allow the site on Fleet > Network, then tell pi to do it itself.");
  const known = sitesOf(record);
  const names = Array.isArray(ticked) && ticked.every((name) => typeof name === "string") ? [...new Set(ticked)] : null;
  if (names === null || names.some((name) => !known.some((site) => site.host === name))) return refuse("The sites this To do names are others by now. Reload it and look again.");
  const wrote = typeof typed === "string" && typed.trim() !== "" ? egressNamesOf(typed, "allow") : { names: [] };
  if (wrote.refusal) return { ...wrote, trail: "The site a person wrote is not taken." };
  // One this To do names already is that one, also where a person typed it, as the terminal does: the preview then says who wrote it first.
  names.push(...wrote.names.filter((name) => !names.includes(name) && known.some((site) => site.host === name)));
  const own = { names: wrote.names.filter((name) => !names.includes(name)) };
  const hosts = [...names, ...own.names.filter((name) => !names.includes(name))];
  if (hosts.length === 0) return refuse("Tick a site that pi may read, or write one.", 400);
  if (hosts.length > REQUEST_EGRESS_HOSTS_MAX) return refuse(`At most ${REQUEST_EGRESS_HOSTS_MAX} sites at a time.`, 400);
  const scope = scopeOf(record);
  const blocks = blocksOver({ scope, hosts, projects, dir, fs, orElse: "pick another way" });
  if (blocks.refusal) return blocks;
  const raw = entriesOf(triggersPath, fs);
  if (raw === null) return refuse("The triggers file could not be read, so which automation works on this is not known.", 503);
  let index = null;
  if (record.mode === "page") {
    const at = new Set(known.filter((site) => site.automation !== undefined && names.includes(site.host)).map((site) => automationNow(site.automation, raw)).map((found) => (found.is === "here" ? found.index : null)));
    index = at.size === 1 ? [...at][0] : null;
  } else {
    const found = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs })(record);
    if (found.newer || found.unavailable) return refuse("The triggers file could not be read, so which automation asked is not known.", 503);
    if (!found.ok) return refuse("The automation that asked this changed or is gone, so no run could go on with it. Put it back, or withdraw the To do.");
    index = found.index;
  }
  const project = scope === null ? null : listProjectsOf(scope, projects)[0]?.project ?? null;
  const sites = hosts.map((host) => known.find((site) => site.host === host) ?? { host, count: 0, runs: 0, at: null, reason: "unlisted", from: null });
  // Where they stand open by now already, if all on one list: nothing wider opens for a press that names no list, as the chat's /open (issue #1872).
  const standing = new Set(closedSitesNow({ ...record, closedSites: sites }, { entries: raw, projects, everyone: everyoneListsOf({ dir, fs }), triggersPath, fs }).map((site) => site.open?.level ?? null));
  return {
    record, hosts, typed: own.names, inside: blocks.inside, scope, project, sites, openAt: standing.size === 1 ? [...standing][0] : null,
    levels: SITE_LEVELS.filter((level) => (level === "automation" ? index !== null : level === "project" ? project !== null : true)),
    automation: index === null ? null : { index, digest: digestIn(raw)(index), entry: raw[index] },
  };
}

/** Where the automation that works for To do is in `entries` by now, or null: one's own by `found`, an always-on automation's by the site's mark. */
const askerNow = (found, site, entries) => (found !== null ? (found.ok ? found.index : null) : site.automation === undefined ? null : automationNow(site.automation, entries).index ?? null);

/**
 * Of `hosts`, which the answer of To do `record` opened, the ones that still are, for the preview that takes that answer back: a person may have closed
 * one since. ALL OF THEM WHERE IT CAN'T BE KNOWN, a file or the automation: one that is named and closed costs a look, and one that is open and not
 * named stays open.
 */
export function sitesStillOpen(record, hosts, files) {
  if (files.entries === null || files.projects === null || !files.everyone?.allow || !files.everyone.block) return hosts;
  const found = record.mode === "page" ? null : makeCheckQuestionPolicy({ triggersPath: files.triggersPath, parseTriggers, fs: files.fs ?? nodeFs })(record);
  // One a person typed is on no list of closed sites, and is looked up the same.
  const sites = hosts.map((host) => (record.closedSites ?? []).find((site) => site.host === host) ?? { host });
  // On a machine that can give any site it is open, whatever the others can.
  return closedSitesNow({ ...record, closedSites: sites }, { ...files, anySite: true }).filter((site) => site.open !== undefined || askerNow(found, site, files.entries) === null).map((site) => site.host);
}

/**
 * To do `record`'s closed sites as the lists have them NOW, each with `open` where the automation that works on it may reach it by now: since a person
 * opened it, or another hand did. `{ level, index?, project?, pageDigest?, names? }`, the narrowest list, `names` only where the list has it by its own
 * name, which is the body that closes it again, and beside an automation's the `mark` it is known by (`sites-opened.mjs`); `level` is "any-site" where its project reaches every site and every machine can give it (`anySiteHeld`). One a list blocks is not open, and where a file or the automation is not known nothing is said.
 */
export function closedSitesNow(record, { entries, projects, everyone, triggersPath, anySite = false, fs = nodeFs }) {
  const closed = Array.isArray(record?.closedSites) ? record.closedSites : [];
  if (closed.length === 0 || entries === null || projects === null || !everyone?.allow || !everyone.block) return closed;
  const scope = scopeOf(record);
  const of = scope === null ? [] : listProjectsOf(scope, projects);
  const held = of.map(({ project }) => project);
  // Issue #1876: a project whose jobs reach any site has it open with no list that names it.
  const any = anySite !== true ? undefined : of.find(({ project, allows }) => allows && project.anySite)?.project;
  const found = record.mode === "page" ? null : makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs })(record);
  const lists = listsOf({ everyone, projects, entries });
  return closed.map((site) => {
    if ([everyone.block, ...held.map((project) => project.egress?.block ?? [])].some((list) => egressListed(list, site.host) !== null)) return site;
    const at = askerNow(found, site, entries);
    const own = at === null ? null : lists.automations.find((l) => l.index === at) ?? null;
    const levels = [...(own === null ? [] : [[own.allow, { level: "automation", index: own.index, pageDigest: own.pageDigest }]]), ...held.map((project) => [project.egress?.allow ?? [], { level: "project", project: project.id }]), [everyone.allow, { level: "everyone" }]];
    const [list, where] = levels.find(([names]) => egressListed(names, site.host) !== null) ?? [];
    if (where === undefined && any !== undefined) return { ...site, open: { level: "any-site", project: any.id } };
    return where === undefined ? site : { ...site, open: { ...where, ...(list.includes(site.host) ? { names: site.host } : {}) }, ...(where.level === "automation" ? { mark: markOf(entries, where.index) } : {}) };
  });
}

/**
 * To do `todo` of `record` as a page draws it: its closed sites as the lists have them now (`closedSitesNow`), and beside them each site it asks for itself that no
 * run was refused, where that is open by now (issue #1876): without that its line would still say that it is on no list.
 */
export function todoNow(todo, record, files) {
  const closed = closedSitesNow(record, files);
  const rest = (todo.egressHosts ?? []).filter((host) => !(record.closedSites ?? []).some((site) => site.host === host));
  const open = closedSitesNow({ ...record, closedSites: rest.map((host) => ({ host, count: 0, runs: 0, reason: "unlisted", from: null })) }, files).filter((site) => site.open !== undefined);
  return todo.closedSites === undefined && open.length === 0 ? todo : { ...todo, closedSites: [...(closed ?? []), ...open] };
}

/**
 * The request fields of `record` as a page draws them: without the sites it asks for where its project reaches any site by now (issue
 * #1876), which a run before the switch still asked. There is none to open then, so its question is answered in words.
 */
export function requestNow(request, record, files) {
  const hosts = request?.egressHosts;
  if (!Array.isArray(hosts) || hosts.length === 0) return request;
  const at = closedSitesNow({ ...record, closedSites: hosts.map((host) => ({ host })) }, files);
  const left = hosts.filter((_host, i) => at[i].open?.level !== "any-site");
  if (left.length === hosts.length) return request;
  const { egressHosts: _were, ...rest } = request;
  return left.length > 0 ? { ...rest, egressHosts: left } : rest;
}

/**
 * The sites a page may put first, before the work it asks for, as names: the ones the agent asked for, or else the one that was closed to its runs most
 * often. ONLY A SITE WHOSE NAME IS KNOWN TO BE SAFE (`closedSiteTrusted`), and none that a list blocks. The others stand under I don't agree.
 */
export function firstSitesOf(todo) {
  const closed = Array.isArray(todo?.closedSites) ? todo.closedSites : [];
  const open = closed.filter((site) => site.reason === "unlisted" && closedSiteTrusted(site));
  const asked = open.filter((site) => (todo.egressHosts ?? []).includes(site.host));
  return (asked.length > 0 ? asked.slice(0, REQUEST_EGRESS_HOSTS_MAX) : open.filter((site) => site.count > 0).slice(0, 1)).map((site) => site.host);
}

/**
 * Whether `record` is still the automation's at `index` in `after`, the triggers file as the write leaves it. The written document and
 * not the old one with the change in it: a write also raises the file's `version`, without which a new field does not load.
 */
export function asksStill({ record, index, after, triggersPath }) {
  if (after === null || typeof after !== "object") return false;
  const found = makeCheckQuestionPolicy({ triggersPath, parseTriggers, fs: { readFileSync: () => JSON.stringify(after) } })(record);
  return found.ok === true && found.index === index;
}

/**
 * The answer pi reads. It starts with Allowed, as the runner's own words tell pi to expect (`REQUEST_EGRESS_WORDS`), AND NAMES NO HOST: the
 * worker quotes an answer in a comment on its issue, where a name a job brought is not to stand (REQ-CONSOLE-SECURITY). pi knows what it asked.
 */
export const allowedAnswer = (hosts) => `Allowed. A person opened the ${hosts.length === 1 ? "host" : `${hosts.length} hosts`} this question asks to reach. It can take 30 seconds to reach this job.`;
