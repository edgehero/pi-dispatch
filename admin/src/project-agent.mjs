/**
 * An agent's copy of what a project's Settings read (issue #1363), rebuilt field by field from ids, references, numbers, closed words
 * and times: a probe's path, and every host a project allows, blocks or was refused, are an operator's.
 */
import { HEALTH_UNKNOWN_REASONS } from "@edgehero/pi-dispatch/health-view";
import { RECORDED_WORDS } from "./egress-view.mjs";
import { HEALTH_MEASURES } from "./health-forms.mjs";
import { HEALTH_UNREAD } from "./health-view.mjs";

const ID = /^[A-Za-z0-9_][A-Za-z0-9._:@/+#!~-]{0,299}$/;
const id = (v) => (typeof v === "string" && ID.test(v) ? v : null);
const whole = (n) => (Number.isSafeInteger(n) && n >= 0 ? n : null);
const number = (n) => (Number.isFinite(n) ? n : null);
const word = (words, v) => (words.includes(v) ? v : null);
const list = (v, most) => (Array.isArray(v) ? v.slice(0, most) : []);

const targetOf = (t) => ({
  id: id(t?.id), measure: word(HEALTH_MEASURES, t?.measure), repo: id(t?.repo), label: id(t?.label), probe: id(t?.probe), max: number(t?.max), min: number(t?.min),
  state: word(["met", "off", "unknown"], t?.state) ?? "unknown", value: number(t?.value), atLeast: t?.atLeast === true, valueAt: number(t?.valueAt), at: number(t?.at), offSince: number(t?.offSince),
  unknown: t?.unknown ? { reason: word(HEALTH_UNKNOWN_REASONS, t.unknown.reason), since: number(t.unknown.since) } : null,
  issues: list(t?.issues, 20).map((i) => ({ ruleId: id(i?.ruleId), repo: id(i?.repo), number: whole(i?.number), state: word(["opening", "open", "closed"], i?.state), closeAfterMs: number(i?.closeAfterMs) })),
  rules: list(t?.rules, 20).map(id).filter(Boolean),
});

/** `projectHealth`: the targets with their numbers, or the word of why they were not read. */
export function agentProjectHealth(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  if (value.unread) return { unread: word(HEALTH_UNREAD, value.unread) ?? "store-unreadable" };
  const repairOf = (r) => (r ? { triggers: list(r.triggers, 100).map(whole).filter((n) => n !== null), count: whole(r.count) ?? 0, matched: whole(r.matched) ?? 0 } : null);
  return {
    sources: list(value.sources, 100).map((s) => ({ source: id(s?.source), project: id(s?.project), intervalMinutes: whole(s?.intervalMinutes), targets: list(s?.targets, 16).map(targetOf), counts: Object.fromEntries(["met", "off", "unknown"].map((state) => [state, whole(s?.counts?.[state]) ?? 0])) })),
    projects: Object.fromEntries(Object.entries(value.projects ?? {}).filter(([name]) => ID.test(name)).map(([name, p]) => [name, { repair: repairOf(p?.repair) }])),
  };
}

/** `projectNetwork`: how many hosts and requests, and whether they were read. */
export function agentProjectNetwork(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const r = value.refused;
  const recorded = word(RECORDED_WORDS, r?.recorded) ?? "unknown";
  return { allow: { count: whole(value.allow?.count) }, block: { count: whole(value.block?.count) }, refused: r?.read === "whole" ? { read: "whole", recorded, requests: whole(r.requests) ?? 0, hosts: whole(r.hosts) ?? 0, more: r.more === true } : { read: "unreadable", recorded } };
}
