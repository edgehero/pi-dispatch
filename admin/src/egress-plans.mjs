/**
 * Hosts added to or taken off a project's lists (`egress` in projects.json) or an automation's (`run.egress` in triggers.json),
 * planned and not written (issue #1416, REQ-EGRESS-ALLOWLIST, INT-EGRESS-POLICY-CONTRACT): the same planners for a page's form and
 * for a suggestion's Allow. Names are judged by the worker's own rule (`egressNameProblem`) before anyone is asked, and the file by
 * its loader. A person's alone: no tool plans one (`action-policy.mjs`).
 */
import * as nodeFs from "node:fs";
import { EGRESS_LIST_MAX, coveringEntry, egressListed, egressNameProblem, storedAnySite, storedEgress } from "@edgehero/pi-dispatch/egress-names";
import { confirmOf, triggerEntryDigest } from "./trigger-edit-core.mjs";
import { projectAt, projectPlan, projectsPlanned, triggerToMark } from "./write-plans.mjs";

export const listed = (items) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);

/**
 * The host names a form sends, as an array or one text split at blanks and commas: `{ names }`, lowercase and each once, or
 * `{ refusal }`. A refusal says which name by its place and never repeats it: a refused request's host may hold a secret.
 */
export function egressNamesOf(raw, list) {
  const typed = typeof raw === "string" ? raw.split(/[\s,]+/).filter(Boolean) : Array.isArray(raw) && raw.every((name) => typeof name === "string") ? raw.map((name) => name.trim()) : null;
  if (typed === null || typed.length === 0) return { refusal: "Name at least one host. Nothing was changed.", status: 400 };
  if (typed.length > EGRESS_LIST_MAX) return { refusal: `At most ${EGRESS_LIST_MAX} hosts at a time. Nothing was changed.`, status: 400 };
  for (const [i, name] of typed.entries()) {
    const why = egressNameProblem(name, { list });
    if (why !== null) return { refusal: `${typed.length === 1 ? "The host" : `Host ${i + 1}`} is not taken: ${why}. Nothing was changed.`, status: 400 };
  }
  return { names: [...new Set(typed.map((name) => name.toLowerCase()))] };
}

/** `held` with `names` added or removed: `{ next, changed, covered }`, `covered` each `{ name, by }`. */
function changed(held, { change, names }) {
  if (change === "remove") {
    const gone = names.filter((name) => held.includes(name));
    const next = held.filter((name) => !gone.includes(name));
    return { next, changed: gone, covered: gone.map((name) => ({ name, by: coveringEntry(next, name) })).filter(({ by }) => by !== null) };
  }
  const covered = names.map((name) => ({ name, by: coveringEntry(held, name) })).filter(({ by }) => by !== null);
  const fresh = names.filter((name) => !covered.some((c) => c.name === name));
  return { next: [...held, ...fresh], changed: fresh, covered };
}

const tooMany = (count, whose) => ({ refusal: `${whose} would hold ${count} hosts on this list, and it takes ${EGRESS_LIST_MAX}. A name with a leading dot covers every name under it. Nothing was changed.`, status: 409 });
const nothing = (change, list, whose, edit) => ({ unchanged: `${change === "remove" ? `None of these is on ${whose}'s ${list === "allow" ? "allow" : "block"} list` : `${whose} ${list === "allow" ? "allows" : "blocks"} ${edit.covered.length === 1 ? "it" : "them"} already`}; nothing was changed` });

/** What a leading dot takes in, in a sentence of its own for a preview, or none: `.co.uk` reads as one name and is a whole country's. */
export function wideWords(names) {
  const wide = names.filter((name) => name.startsWith("."));
  return wide.length === 0 ? [] : [wide.length === 1 ? `${wide[0]} is ${wide[0].slice(1)} and every name under it` : `${listed(wide)} are each that name and every name under it`];
}

/** What the change does, in the preview's words. `whose` is `a project's` or an automation's name, `jobs` whose jobs. */
function lines({ change, list, edit, jobs }) {
  const { changed: names, covered } = edit;
  const said = [];
  if (change === "add") {
    said.push(list === "allow" ? `${jobs} may reach ${listed(names)}, on port 443 and on 80 for plain HTTP: what they hold can be sent there` : `${jobs} may not reach ${listed(names)}, whatever any list allows`, ...wideWords(names));
    for (const { name, by } of covered.slice(0, 4)) said.push(`${name} is ${list === "allow" ? "allowed" : "blocked"} already${by === name ? "" : `, through ${by}`}`);
  } else {
    said.push(list === "allow" ? `${jobs} may reach ${listed(names)} only where another list allows it` : `${jobs} may reach ${listed(names)} again where a list allows it`);
    for (const { name, by } of covered.slice(0, 4)) said.push(`${name} stays ${list === "allow" ? "allowed" : "blocked"}, through ${by}`);
  }
  return said;
}

/** Plan a change of project `params.id`'s own list: `{ plan }`, `{ unchanged }` or `{ refusal }`. */
export function planProjectEgress({ params, paths, env, fs = nodeFs }) {
  const { id, list, change, names } = params;
  const at = projectAt(paths, id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const cur = at.cur;
  const edit = changed([...(cur.egress?.[list] ?? [])], { change, names });
  if (edit.changed.length === 0) return nothing(change, list, cur.id, edit);
  if (edit.next.length > EGRESS_LIST_MAX) return tooMany(edit.next.length, cur.id);
  const { egress: _was, ...kept } = cur;
  const egress = storedEgress({ ...cur.egress, [list]: edit.next });
  const merged = { ...kept, ...(egress ? { egress } : {}) };
  const mutate = (rows) => rows.map((p) => (p.id === cur.id ? merged : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  const said = lines({ change, list, edit, jobs: `The jobs of ${cur.id}` });
  // A block wins, so an allow it shuts is said before it is confirmed.
  const shut = change === "add" && list === "allow" ? edit.changed.filter((name) => coveringEntry(cur.egress?.block ?? [], name) !== null) : [];
  if (shut.length > 0) said.push(`${listed(shut)} ${shut.length === 1 ? "stays" : "stay"} blocked: ${cur.id} blocks ${shut.length === 1 ? "it" : "them"}, and a block wins over every allow`);
  const inside = change === "add" && list === "allow" ? (cur.egress?.block ?? []).filter((name) => edit.changed.some((host) => host.startsWith(".") && !shut.includes(host) && egressListed([host], name.replace(/^\./, "")) !== null)) : [];
  if (inside.length > 0) said.push(`${listed(inside)} ${inside.length === 1 ? "stays" : "stay"} blocked: ${cur.id} blocks ${inside.length === 1 ? "it" : "them"}, and a block wins over every allow`);
  return projectPlan({
    paths, env, mutate, planned: judged.planned, fs,
    title: `${change === "remove" ? "Take" : list === "allow" ? "Allow" : "Block"} ${listed(edit.changed)} ${change === "remove" ? `off ${cur.id}'s ${list} list` : `for ${cur.id}`}`,
    message: said.join("\n"),
    extra: { level: "project", project: cur.id, list, change, names: edit.changed },
  });
}

/**
 * Issue #1876: whether the jobs of project `params.id` may reach any public site. `since` and `by` go into the file with it, for the pages to say. Its
 * own lists are not touched: what it blocks holds with the switch on, and what it allows holds again once it is off.
 */
export function planProjectAnySite({ params, paths, env, fs = nodeFs }) {
  const { id, on, since, by } = params;
  const at = projectAt(paths, id, fs);
  if (at.refusal) return { refusal: at.refusal };
  const cur = at.cur;
  if (Boolean(cur.anySite) === on) return { unchanged: `${cur.id} ${on ? "may reach any site" : "is held to its lists"} already; nothing was changed` };
  const { anySite: _was, ...kept } = cur;
  const merged = on ? { ...kept, anySite: storedAnySite({ since, by }) } : kept;
  const mutate = (rows) => rows.map((p) => (p.id === cur.id ? merged : p));
  const judged = projectsPlanned(paths, env, mutate, fs);
  if (judged.refusal) return judged;
  const blocks = cur.egress?.block?.length ?? 0, allows = cur.egress?.allow?.length ?? 0;
  return projectPlan({
    paths, env, mutate, planned: judged.planned, fs,
    title: on ? `Let ${cur.id} reach any site` : `Hold ${cur.id} to its lists again`,
    message: (on ? [
      `The jobs of ${cur.id} reach every public site by name within 30 seconds, on port 443 and on 80 for plain HTTP, the ones that run now too. pi asks for no site there any more`,
      `These stay shut: what everyone${blocks > 0 ? ` or ${cur.id}` : ""} blocks, your own network, also where a public name points into it, this machine, a bare IP address, and every other port. A private address that a list names stays as it is`,
      `It counts for ${cur.id} alone. An always-on automation keeps to the hosts in its own entry`,
      `${allows > 0 ? `${cur.id}'s own list is kept, and holds` : "The lists hold"} again once this is off, at any time`,
      "It holds on every machine whose worker reads this file: machines that keep their own copy need it there too. A machine from before this release refuses it whole",
    ] : [
      `The jobs of ${cur.id} reach only what a list allows: everyone's${allows > 0 ? `, ${cur.id}'s own` : ""} and their automation's. One that runs now within 30 seconds`,
      "A connection that is already open stays open until it ends",
    ]).join("\n"),
    extra: { project: cur.id, on, since: on ? since : (cur.anySite?.since ?? null), subject: { id: cur.id, members: cur.members }, projects: judged.planned.projects.map(({ id: of, members }) => ({ id: of, members })) },
  });
}

/** Plan a change of automation `params.index`'s own allow list. An automation never blocks: its project does. */
export function planTriggerEgress({ params, paths, fs = nodeFs }) {
  const { index, pageDigest, change, names } = params;
  const found = triggerToMark({ index, pageDigest, paths, surface: "console", fs });
  if (found.refusal) return found;
  const { entry, row, expect } = found;
  const held = Array.isArray(entry.run?.egress?.allow) ? entry.run.egress.allow.filter((name) => typeof name === "string").map((name) => name.toLowerCase()) : [];
  const edit = changed(held, { change, names });
  if (edit.changed.length === 0) return nothing(change, "allow", row, edit);
  if (edit.next.length > EGRESS_LIST_MAX) return tooMany(edit.next.length, row);
  const marked = (t) => {
    const { egress: _was, ...run } = t.run ?? {};
    return { ...t, run: edit.next.length === 0 ? run : { ...run, egress: { allow: edit.next } } };
  };
  const said = lines({ change, list: "allow", edit, jobs: `The jobs of ${row}` });
  if (change === "add") said.push("No other automation's jobs reach it by this. What everyone's block list or a job's project blocks stays blocked");
  return {
    plan: {
      level: "automation", index, row, list: "allow", change, names: edit.changed,
      after: triggerEntryDigest(marked(entry)),
      mutate: (raw) => raw.map((t, i) => (i === index ? marked(t) : t)),
      target: paths.triggersPath,
      expect,
      ...confirmOf(`${change === "remove" ? "Take" : "Allow"} ${listed(edit.changed)} ${change === "remove" ? `off the allow list of ${row}` : `for ${row}`}`, said.join("\n")),
    },
  };
}
