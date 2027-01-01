/**
 * What the egress proxies refused, as the console reads it (issue #1416, REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY): the
 * worker's own read of the last seven days (`readRefusals`), kept ten seconds, and what each role is given of it.
 *
 * AN OPERATOR READS HOSTS, NOBODY ELSE. A host in a refused request is whatever a job typed, and a job can be talked into typing
 * anything. The workers replace every secret they know of before a row is stored, and this is the second fence: a viewer, an agent's
 * token, a tool and `/api/state` get numbers and closed words alone, rebuilt here field by field.
 */
import * as nodeFs from "node:fs";
import { join } from "node:path";
import { parseAllowlist } from "@edgehero/pi-dispatch/egress-allowlist";
import { listProjectsOf } from "@edgehero/pi-dispatch/egress-lists";
import { EGRESS_LIST_MAX, egressListed, egressNameProblem } from "@edgehero/pi-dispatch/egress-names";
import { automationCertain, readRefusals, refusalSuggestions } from "@edgehero/pi-dispatch/egress-refusals";
import { automationMark } from "@edgehero/pi-dispatch/trigger-identity";
import { projectsOfTrigger } from "@edgehero/pi-dispatch/trigger-projects";
import { fileFormValueDigest } from "./file-form-fields.mjs";

export const REFUSED_KEEP_MS = 10_000;
const count = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : 0);

/** The kept read: `{ rows, more, untied, total }`, or `{ unreachable: true }`, which is kept no longer than any other. */
export function makeRefusedRead({ redis, now = () => Date.now(), read = readRefusals }) {
  let kept = null;
  return () => {
    const at = now();
    if (kept === null || at < kept.at || at - kept.at >= REFUSED_KEEP_MS) kept = { at, got: Promise.resolve().then(() => read(redis, { now })).catch(() => ({ unreachable: true })) };
    return kept.got;
  };
}

/** Whether the proxies that run now record what they refuse, a closed word: a 0 says nothing where none does. */
export const RECORDED_WORDS = Object.freeze(["all", "some", "none", "off", "unknown"]);

/**
 * `RECORDED_WORDS` from the machines' `egressLists`: `none` where every proxy is one from before the log or has not read its rules (and on a
 * machine that runs jobs on OpenShell alone, whose refusals nothing here reads), `some` where one records and another does not or did
 * not say, `off` where no machine has an egress policy, `unknown` where no machine said, or the machines could not be read (null).
 */
export function recordedOf(hosts) {
  if (!Array.isArray(hosts) || hosts.length === 0) return "unknown";
  const said = hosts.flatMap((h) => (!Array.isArray(h?.egressLists) ? [null] : h.egressLists.map(({ runtime, word }) => (runtime === "openshell" || word === "rules" || word === "not-loaded" ? false : word === "unread" || word === "unreadable" ? null : true))));
  if (said.length === 0) return "off";
  if (said.includes(true)) return said.every((s) => s === true) ? "all" : "some";
  return said.includes(null) ? "unknown" : "none";
}

/** What every role reads: requests refused, on how many hosts, how many of those pi-dispatch proposes to allow, and whether they are recorded now. */
export function refusedCountsOf(got, hosts = null) {
  const recorded = recordedOf(hosts);
  if (got === null || typeof got !== "object" || got.unreachable === true || !Array.isArray(got.rows)) return { read: "unreadable", recorded, requests: null, hosts: null, suggested: null };
  return { read: "whole", recorded, requests: count(got.total) + count(got.untied), hosts: new Set(got.rows.map((row) => row.host)).size, suggested: new Set(refusalSuggestions(got.rows).map((row) => row.host)).size };
}

/** Which of the two counts is only a floor: past a day's 500 hosts requests are counted without their names, and the ones of no single run have none. */
export const refusedFloorOf = (got) => ({ requests: count(got?.more) > 0, hosts: count(got?.more) > 0 || count(got?.untied) > 0 });

/**
 * The automation of a row as the file has it now: `{ is: "here", index, pageDigest }` wherever its entry stands by now, found by its own
 * mark (`automationMark`) or its schedule's id; `{ is: "gone" }` where no entry has it; and `{ is: "unsure" }` where the row does not say
 * for certain which it was (its place alone, which the rows above it move) or two entries have one mark. Only `here` is given an Allow.
 */
export function automationNow(automation, entries) {
  if (automation === null || typeof automation !== "object") return { is: "none" };
  if (!automationCertain(automation)) return { is: "unsure" };
  const at = entries.flatMap((entry, index) => ((typeof automation.mark === "string" ? automationMark(entry) === automation.mark : entry?.on?.type === "cron" && entry.on.id === automation.id && (!automation.flow || entry.run?.flow === automation.flow)) ? [index] : []));
  return at.length === 0 ? { is: "gone" } : at.length > 1 ? { is: "unsure" } : { is: "here", index: at[0], pageDigest: fileFormValueDigest(entries[at[0]]) };
}

/**
 * Whether every live machine said that its proxies give a project's jobs any site (issue #1876), or has no policy to hold anything with. A machine with an
 * older proxy, or with OpenShell, keeps its jobs to the lists, and one that could not be read may: a site on no list is then not called open, since a
 * job there may still be refused it.
 */
export const anySiteHeld = (machines) => Array.isArray(machines) && machines.length > 0 && machines.every((h) => Array.isArray(h?.egressLists)
  && (h.egressLists.length === 0 || (!h.egressLists.some((l) => l.runtime === "openshell") && Array.isArray(h.egressAnySite) && h.egressAnySite.length > 0 && h.egressAnySite.every((l) => l.able === true))));

/**
 * What `role` is given: `{ counts }`, and for an operator the rows, the ones past a day's 500 (`more`), the ones of no single job
 * (`untied`), each row's Allow (`allow`, the body `egress-allow` takes for its automation, or null where a list cannot open it: a port,
 * a block, a host part of which is hidden) and what pi-dispatch proposes, without the hosts a list has by now.
 *
 * Of each row also `index`, the automation's place now or null; `of`, what is known of it (`automationNow`); `since`, `"allowed"` or `"blocked"` where a list that counts for it has
 * the host by now; and whom an Allow and a Block may be for (`allowFor`, `blockFor`: `automation`, `project`, `everyone`), empty where
 * the name is not one to write on a list. `everyone` is `everyoneListsOf`'s. `entries`, `projects` or a list of `everyone` that is null was not
 * read: whether a list has a host is then not known, so `suggestions` is null and no row says that a list has its host by that file.
 */
export function refusedFor(role, got, { entries = [], projects = [], machines = null, everyone = { allow: [], block: [] } } = {}) {
  const counts = refusedCountsOf(got, machines);
  if (role !== "operator" || counts.read !== "whole") return { counts };
  const projectOf = (row) => projects?.find((p) => p?.id === row.project) ?? null;
  const rows = got.rows.map((row) => {
    const found = automationNow(row.automation, entries ?? []);
    const now = found.is === "here" ? found : null;
    const project = projectOf(row);
    const holds = (list) => egressListed(list ?? [], row.host) !== null;
    // Issue #1876: its jobs reach every public site by now, but for an always-on automation's, which keeps to its own list. What no list opens (a name that
    // leads into the own network, a port) stays as it was refused.
    const any = project?.anySite !== undefined && anySiteHeld(machines) && row.reason === "unlisted" && (now === null || projectsHeldTo(entries[now.index], projects)?.of.find((p) => p.id === project.id)?.allows !== false);
    // A block wins over every allow, so it is asked first.
    const since = row.hidden ? null : holds(everyone?.block) || holds(project?.egress?.block) ? "blocked" : any || holds(everyone?.allow) || holds(project?.egress?.allow) || holds(now === null ? [] : entries[now.index].run?.egress?.allow) ? "allowed" : null;
    const opens = !row.hidden && row.reason === "unlisted" && egressNameProblem(row.host) === null;
    const shuts = !row.hidden && since !== "blocked" && !["blocked-everyone", "blocked-project", "model-relay"].includes(row.reason) && egressNameProblem(row.host, { list: "block" }) === null;
    return {
      ...row, index: now?.index ?? null, of: found.is, since, listedSince: since !== null,
      allow: now !== null && opens ? { level: "automation", index: now.index, pageDigest: now.pageDigest, names: [row.host] } : null,
      allowFor: opens && since === null ? [...(project === null ? [] : ["project"]), ...(now === null ? [] : ["automation"]), "everyone"] : [],
      blockFor: shuts ? [...(project === null ? [] : ["project"]), "everyone"] : [],
    };
  });
  const proposed = new Set(refusalSuggestions(got.rows).map((s) => JSON.stringify([s.host, s.project, s.automation])));
  const read = entries !== null && projects !== null && everyone?.allow != null && everyone.block != null;
  const suggestions = !read ? null : rows.filter((row) => row.allow !== null && !row.listedSince && proposed.has(JSON.stringify([row.host, row.project, row.automation]))).slice(0, EGRESS_LIST_MAX);
  return { counts, rows, more: count(got.more), untied: count(got.untied), suggestions };
}

/**
 * The rows of `refusedFor` as one line a site, whoever asked for it (issue #1875): `{ host, state, runs, rows, top, waits }`. `state` is `closed` while it
 * is shut to ANY of them, `blocked` where a person's block list has it, and `open` where a list allows it to each by now. A port no list opens leaves
 * a site closed. `top` is the one of them an Allow opens it for, among those it is still shut to: one an open request waits for, else the one that most
 * runs missed. `waits` are those requests (`{ host, project, title }`), of `waiting`.
 *
 * THE ORDER: what a person's answer is waiting for, then what most runs missed. Requests are not counted here: one page asks for the same font every minute.
 */
export function refusedSites(rows, waiting = []) {
  const by = new Map();
  for (const row of rows) by.set(row.host, [...(by.get(row.host) ?? []), row]);
  const shut = (row) => row.since !== "blocked" && (row.since !== "allowed" || row.reason === "port");
  // One run is in the rows of two reasons where a list changed while it ran, so an asker's runs are its most and never their sum.
  const runsOf = (own) => { const most = new Map(); for (const row of own) { const key = JSON.stringify([row.project, row.automation]); most.set(key, Math.max(most.get(key) ?? 0, row.runs)); } return [...most.values()].reduce((a, b) => a + b, 0); };
  const sites = [...by].map(([host, own]) => {
    const closed = own.filter(shut), lead = closed.length > 0 ? closed : own;
    // Of a request in a project the site is waited for THERE, so its line is that project's and so is its Allow: another that missed it more often is not the one that
    // waits. One whose own project is open by now, or is in no line, is not said on a line that would open the site for another, nor one of no known project
    // (an always-on automation's) where more than one is shut out.
    const waits = closed.length > 0 ? waiting.filter((w) => w.host === host && (typeof w.project === "string" ? closed.some((row) => row.project === w.project) : new Set(closed.map((row) => row.project)).size === 1)) : [];
    const theirs = new Set(waits.map((w) => w.project ?? null));
    const top = [...lead].sort((a, b) => (theirs.has(b.project) && waits.length > 0) - (theirs.has(a.project) && waits.length > 0) || (b.allowFor.length > 0) - (a.allowFor.length > 0) || b.runs - a.runs || (b.last ?? 0) - (a.last ?? 0))[0];
    return { host, state: closed.length > 0 ? "closed" : own.some((row) => row.since === "blocked") ? "blocked" : "open", runs: runsOf(lead), rows: lead, top, waits: waits.sort((a, b) => ((b.project ?? null) === top.project) - ((a.project ?? null) === top.project)) };
  });
  const place = { closed: 0, blocked: 1, open: 2 };
  return sites.sort((a, b) => place[a.state] - place[b.state] || (b.waits.length > 0) - (a.waits.length > 0) || b.runs - a.runs || (b.top.last ?? 0) - (a.top.last ?? 0) || (a.host < b.host ? -1 : 1));
}

/**
 * Everyone's two lists as this console's own deployment folder has them, `{ allow, block }`, each null where its file cannot be read.
 * Every machine has its own copy, which only its worker reads. A folder with no blocklist blocks nothing.
 */
export function everyoneListsOf({ dir, fs = nodeFs }) {
  const read = (file, none) => {
    try {
      return [...parseAllowlist(fs.readFileSync(join(dir, file), "utf8"))];
    } catch (error) {
      return error?.code === "ENOENT" ? none : null;
    }
  };
  if (typeof dir !== "string" || dir === "") return { allow: null, block: null };
  return { allow: read("egress-allowlist.conf", null), block: read("egress-blocklist.conf", []) };
}

/**
 * Whose lists the jobs of an automation are held to, `{ one, of: [{ id, allows }] }`, or null where the projects were not read. `one` where the entry
 * names its repository or its folder: `of` is then what the worker itself holds each job to (`listProjectsOf`, which compares a repository
 * without case). Else its jobs are of whatever repository an event comes from, and `of` is each project that may be (`projectsOfTrigger`), or none.
 */
function projectsHeldTo(entry, projects) {
  if (projects === null) return null;
  const run = entry?.run ?? {};
  const job = run.kind === "local" ? { kind: "local", folder: run.folder } : ["cron", "after_merge"].includes(entry?.on?.type) && typeof run.repository === "string" ? { kind: run.kind, repo: run.repository } : null;
  return job === null
    ? { one: false, of: projectsOfTrigger(entry, projects).map((id) => ({ id, allows: true })) }
    : { one: true, of: listProjectsOf(job, projects).map(({ project, allows }) => ({ id: project.id, allows })) };
}

/**
 * The list a site was opened on for a To do (issue #1745), as the body that takes it off again (`egress-remove`), or null where it is on none or which
 * one is not certain. The narrowest that has every host by its own name: the one automation, then the task's project, then everyone.
 */
export function openedOn(lists, hosts, project = null) {
  const has = (allow) => Array.isArray(allow) && hosts.length > 0 && hosts.every((host) => allow.includes(host));
  const own = (lists.automations ?? []).filter((l) => has(l.allow));
  if (own.length === 1) return { level: "automation", index: own[0].index, pageDigest: own[0].pageDigest, list: "allow", names: hosts.join(" ") };
  if (own.length > 1) return null;
  if (project !== null && has((lists.projects ?? []).find((p) => p.id === project)?.allow)) return { level: "project", project, list: "allow", names: hosts.join(" ") };
  return has(lists.everyone?.allow) ? { level: "everyone", list: "allow", names: hosts.join(" ") } : null;
}

/**
 * Every list there is, for an operator: everyone's, each project's and each automation's, `null` for the ones whose file was not read. Of an automation
 * also whose lists its jobs are held to (`projectsHeldTo`).
 */
export function listsOf({ everyone, projects, entries }) {
  const names = (list) => (Array.isArray(list) ? list.filter((name) => typeof name === "string") : []);
  return {
    everyone,
    projects: projects === null ? null : projects.map((p) => ({ id: p.id, allow: names(p.egress?.allow), block: names(p.egress?.block), ...(p.anySite && { anySite: p.anySite }) })),
    automations: entries === null ? null : entries.map((entry, index) => ({ index, heldTo: projectsHeldTo(entry, projects), type: entry?.on?.type ?? null, flow: typeof entry?.run?.flow === "string" ? entry.run.flow : null, pageDigest: fileFormValueDigest(entry), allow: names(entry?.run?.egress?.allow) })),
  };
}
