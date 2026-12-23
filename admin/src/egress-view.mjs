/**
 * What the egress proxies refused, as the console reads it (issue #1416, REQ-EGRESS-ALLOWLIST, INT-EGRESS-REFUSALS-KEY): the
 * worker's own read of the last seven days (`readRefusals`), kept ten seconds, and what each role is given of it.
 *
 * AN OPERATOR READS HOSTS, NOBODY ELSE. A host in a refused request is whatever a job typed, and a job can be talked into typing
 * anything. The workers replace every secret they know of before a row is stored, and this is the second fence: a viewer, an agent's
 * token, a tool and `/api/state` get numbers and closed words alone, rebuilt here field by field.
 */
import { EGRESS_LIST_MAX, egressListed, egressNameProblem } from "@edgehero/pi-dispatch/egress-names";
import { readRefusals, refusalSuggestions } from "@edgehero/pi-dispatch/egress-refusals";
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
  return { read: "whole", recorded, requests: count(got.total) + count(got.untied), hosts: new Set(got.rows.map((row) => row.host)).size, suggested: refusalSuggestions(got.rows).length };
}

/** The trigger an automation of a row is now: its place and its entry's digest, or null where the file no longer has it there. */
function automationNow(automation, entries) {
  const index = Number.isSafeInteger(automation?.index) ? automation.index : typeof automation?.id === "string" ? entries.findIndex((entry) => entry?.on?.type === "cron" && entry.on.id === automation.id) : -1;
  const entry = entries[index];
  // A row keeps a place, a kind and a skill: another automation at that place now is not the one that was refused.
  if (!entry || (automation.type && entry.on?.type !== automation.type) || (automation.flow && entry.run?.flow !== automation.flow)) return null;
  return { index, pageDigest: fileFormValueDigest(entry) };
}

/**
 * What `role` is given: `{ role, counts }`, and for an operator the rows, the ones past a day's 500 (`more`), the ones of no single
 * job (`untied`), each row's Allow (`allow`, the body `egress-allow` takes for its automation, or null where a list cannot open it:
 * a port, a block, a host part of which is hidden) and what pi-dispatch proposes, without the hosts a list has by now.
 */
export function refusedFor(role, got, { entries = [], projects = [], machines = null } = {}) {
  const counts = refusedCountsOf(got, machines);
  if (role !== "operator" || counts.read !== "whole") return { counts };
  const listOf = (row) => projects.find((p) => p?.id === row.project)?.egress ?? {};
  const allowOf = (row, now) => (now === null || row.hidden || row.reason !== "unlisted" || egressNameProblem(row.host) !== null ? null : { level: "automation", index: now.index, pageDigest: now.pageDigest, names: [row.host] });
  const known = got.rows.map((row) => ({ row, now: automationNow(row.automation, entries) }));
  const since = ({ row, now }) => egressListed(now === null ? [] : entries[now.index].run?.egress?.allow ?? [], row.host) !== null || egressListed(listOf(row).allow ?? [], row.host) !== null || egressListed(listOf(row).block ?? [], row.host) !== null;
  const rows = known.map(({ row, now }) => ({ ...row, listedSince: since({ row, now }), allow: allowOf(row, now) }));
  const proposed = new Set(refusalSuggestions(got.rows).map((s) => JSON.stringify([s.host, s.project, s.automation])));
  const suggestions = rows.filter((row) => row.allow !== null && !row.listedSince && proposed.has(JSON.stringify([row.host, row.project, row.automation]))).slice(0, EGRESS_LIST_MAX);
  return { counts, rows, more: count(got.more), untied: count(got.untied), suggestions };
}
