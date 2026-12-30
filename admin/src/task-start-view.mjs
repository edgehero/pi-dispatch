/**
 * Start it (issue #1724): which automation may take an issue that is there and has not started, and what became of the last press. The board's names for
 * an issue are in lower case, a project's repositories are as projects.json spells them, and an Azure DevOps work item belongs to its whole project.
 */
import { memberRepo, workNamesOf } from "@edgehero/pi-dispatch/roadmap-items";
import { taskAutomationsOf } from "@edgehero/pi-dispatch/new-task";

const REF_RE = /^(github|gitlab|forgejo|azure):([^#!]+)#([1-9][0-9]{0,9})$/;
const partsOf = (item) => {
  const m = REF_RE.exec(typeof item === "string" ? item : "");
  return m === null ? null : { kind: m[1], path: m[2].toLowerCase(), number: Number(m[3]) };
};
const holds = (m, at) => m !== null && m.kind === at.kind && (m.kind === "azure" ? m.repo.split("/")[0] : m.repo).toLowerCase() === at.path;

export const TASK_START_ACTION = "task-start";
/** An automation as a form names it: its place in the file and the digest of what it is there. */
export const startKey = (a) => `${a.index}.${a.digest}`;

/**
 * Where `item` may be started: `{ project, offers, off }`, `offers` each `{ member, automation }` in the file's order, one a trigger, and `off` whether one
 * that is switched off would have taken it. Null where the item is no issue of a repository of a project.
 */
export function startsOf(item, { projects, triggers }) {
  const at = partsOf(item);
  if (at === null || !Array.isArray(projects)) return null;
  const project = projects.find((p) => (Array.isArray(p?.members) ? p.members : []).some((member) => holds(memberRepo(member), at)));
  if (project === undefined) return null;
  const all = project.members.filter((member) => holds(memberRepo(member), at)).flatMap((member) => taskAutomationsOf(triggers?.entries ?? [], member).map((automation) => ({ member, automation })));
  const seen = new Set();
  const once = all.filter(({ automation }) => !seen.has(automation.index) && seen.add(automation.index)).sort((a, b) => a.automation.index - b.automation.index);
  return { project: project.id, names: workNamesOf(item, project.members), unread: triggers?.unread === true, offers: once.filter((o) => o.automation.not === null), off: once.some((o) => o.automation.not === "off") };
}

/**
 * What the project's last read of its repositories says of an item: `{ known, pull, now, waitsOn }`, `known` false where it holds none. `read` is the
 * roadmap service's `read(project)`; null, or one that could not be read, knows nothing.
 */
export function plannedOf(item, read, nowLimit = null) {
  const same = (ref) => typeof ref === "string" && ref.toLowerCase() === item.toLowerCase();
  const items = Array.isArray(read?.facts?.items) ? read.facts.items : [];
  const fact = items.find((i) => same(i?.ref));
  const lane = (name) => (Array.isArray(read?.current?.roadmap?.lanes?.[name]) ? read.current.roadmap.lanes[name] : []);
  const here = ["now", "next"].find((name) => lane(name).some(same)) ?? null;
  const open = new Set(items.map((i) => i?.ref));
  const now = lane("now").length;
  return {
    known: fact !== undefined || here !== null,
    pull: fact?.kind === "pr",
    lane: here,
    waitsOn: (Array.isArray(fact?.blockedBy) ? fact.blockedBy : []).filter((ref) => open.has(ref)),
    ...(here !== "now" && Number.isSafeInteger(nowLimit) && now >= nowLimit && { full: { now, limit: nowLimit } }),
  };
}
