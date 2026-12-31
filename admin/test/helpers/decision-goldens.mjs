import assert from "node:assert/strict";
import { askedNow, decidedNow, decisionsOf, openDecisions, settledOfDecision } from "@edgehero/pi-dispatch/roadmap-decisions";
import { projectEntries } from "@edgehero/pi-dispatch/settled";
import { decisionsShown } from "../../src/roadmap-view.mjs";
import { agentReadProjection } from "../../src/agent-read.mjs";
import { needKeyOf } from "../../src/console/panels/needs.mjs";
import { loadPageData, pagePanels, parsePageQuery, renderPage } from "../../src/console/pages.mjs";
import { NEEDS_NOW, needsFleet, needsSnapshot } from "./needs-goldens.mjs";

// The decisions a goal waits for (issue #1573): Home and the Roadmap tab over the WorkHomeCalm card's six, billing's, beside the
// WorkTasksCalm card's nine requests. Drawn from a load, over the real record and the real rule of what is open.

const HOUR = 3_600_000, DAY = 24 * HOUR;
const B = (n) => `github:acme/billing#${n}`;
const choice = (label, effect) => ({ label, ...(effect === undefined ? {} : { effect }) });
/** The card's six as billing's roadmap asks them, in the update's own order: the one that holds up the most is not the first. */
export const ASKED = Object.freeze([
  { id: "D2", question: "Do we bill for work done before the launch?", why: "Old invoices stand in the old system, and moving them takes a week.", choices: [choice("Start clean", "the old system closes its own"), choice("Move them over", "a week of work first")], suggested: "Start clean", unblocks: [B(266)] },
  { id: "D1", question: "Charge for exports at launch, or later?", why: "Free until March asks no new terms of a customer. Charging at once needs a price page and a notice first.", choices: [choice("Free until March", "The launch goes out without a price page"), choice("Charge from day one", "The price page joins the launch")], suggested: "Free until March", unblocks: [B(270), B(271), B(260)] },
  { id: "D3", question: "Who answers customers in the first week?", why: "The help page names a person, and nobody is named.", choices: [choice("Us, by mail"), choice("The partner's desk", "they need a week to prepare")], unblocks: [B(270), B(274)] },
  { id: "D4", question: "How do refunds go at first?", why: "The first ones come in the week of the launch.", choices: [choice("Ops does each one", "in the bank's own pages"), choice("In the app", "the launch waits for #275")], suggested: "Ops does each one", unblocks: [B(275)] },
  { id: "D5", question: "Which date do we name in the mail?", why: "The mail goes out ten days before.", choices: [choice("15 January"), choice("1 February"), choice("No date yet", "the mail waits too")], unblocks: [] },
  { id: "D6", question: "Is a trial 14 or 30 days?", why: "The sign-up page says it.", choices: [choice("14 days"), choice("30 days")], unblocks: [] },
]);
/** What a person decided on an earlier day, which no update asks any more. */
const EARLIER = Object.freeze({ id: "D0", question: "Which customers are first?", why: "The invitations name them.", choices: [choice("The 12 in the pilot"), choice("Everyone")], unblocks: [] });

/** billing's record: D0 decided days ago, then this morning's update. */
export function recordOf(list = ASKED, { at = NEEDS_NOW - 7 * HOUR } = {}) {
  const first = askedNow(decisionsOf(null), [EARLIER], { at: NEEDS_NOW - 9 * DAY, jobId: "repeat:roadmap-billing:1" });
  const settled = decidedNow(first, first.list[0], { answer: "The 12 in the pilot", way: "choice", at: NEEDS_NOW - 6 * DAY, by: "sam" });
  return askedNow(settled, list, { at, jobId: "repeat:roadmap-billing:2" });
}
/** The same once ops decided D1, and D4 in words of their own; `next` is an update after it. */
export function decidedRecord() {
  const one = (record, id, over) => decidedNow(record, record.list.find((d) => d.id === id), { way: "choice", by: "ops", ...over });
  return one(one(recordOf(), "D4", { answer: "Ops until March.\nAfter that in the app.", way: "words", at: NEEDS_NOW - 2 * HOUR }), "D1", { answer: "Free until March", at: NEEDS_NOW - 4 * 60_000 });
}
/** The update after that: D1 comes back for a fact that changed, D4 is asked in other words, D5 and D6 are left out. */
export const laterRecord = () => askedNow(decidedRecord(), [{ ...ASKED[1], changed: "The partner's contract asks us to charge from February." }, ASKED[0], ASKED[2], { ...ASKED[3], question: "Refunds at first: who does them?" }], { at: NEEDS_NOW - HOUR, jobId: "repeat:roadmap-billing:3" });

/** What the project keeps for its runs of what was decided in `record`, newest first, without those of `but`. */
export const settledOf = (record, but = []) => projectEntries(record.decided.filter((e) => !but.includes(e.id)).map((e) => settledOfDecision(e)), { source: "goal" });
/** D1 asked again with a choice more and no word why, so that a run would take its old answer for one to it; D0's answer went off the project's full list. */
export const mixedRecord = () => askedNow(decidedRecord(), [{ ...ASKED[1], choices: [...ASKED[1].choices, choice("Never")] }, ASKED[0], ASKED[2]], { at: NEEDS_NOW - HOUR, jobId: "repeat:roadmap-billing:3" });

const facts = Object.freeze({ at: new Date(NEEDS_NOW - 7 * HOUR).toISOString(), cut: false, repos: [{ member: "github:acme/billing", state: "read" }], items: [260, 266, 270, 271, 274, 275].map((n) => ({ ref: B(n), kind: "issue", updatedAt: "2026-10-07T09:00:00.000Z", blockedBy: [], blocks: [], parent: null, children: [], closes: [] })) });
const TITLES = Object.freeze({ [B(260)]: "Invoices in the app", [B(266)]: "Move old invoices", [B(270)]: "Exports page for the launch", [B(271)]: "Price page", [B(274)]: "Help page", [B(275)]: "Refunds in the app" });
const ROADMAP = Object.freeze({ version: 1, project: "billing", lanes: { now: [B(270)], next: [B(271), B(274)], later: [B(260), B(266), B(275)], notPlanned: [] }, why: {}, forecast: {}, dependsOn: {}, waitsFor: {} });

/** The fleet's snapshot with the counts every role reads, and the roadmap service's answers, over `records` by project (null for one a later release wrote). */
export async function decisionWorld({ records = { billing: recordOf() }, over = {}, snapshot = null, unreadable = null, read = null, settled = null } = {}) {
  const s = snapshot ?? (await needsSnapshot());
  const projects = { projects: s.projects.projects.map((p) => (Object.hasOwn(records, p.id) ? { ...p, roadmap: { mode: "keep", nowLimit: 3, movesPerUpdate: 3, alone: ["reorder"], goals: "The billing launch goes out on 15 January." } } : p)) };
  const counts = Object.entries(records).flatMap(([project, record]) => {
    if (record === null) return [{ project, unread: true }];
    const open = openDecisions(record);
    return open.length === 0 ? [] : [{ project, open: open.length, since: Math.min(...open.map((d) => d.since)) }];
  });
  const asked = [];
  const roadmap = {
    waiting: async () => ({ rows: [] }), nowOf: async () => ({ rows: [] }),
    read: async () => ({ current: { id: "0011aabbccddeeff", roadmap: ROADMAP, placed: {} }, proposal: null, pins: {}, last: { at: facts.at, outcome: "applied" }, facts, log: [], asks: [] }),
    decisions: read ?? (async (ids, opts) => { asked.push([ids, opts]); return { rows: ids.map((project) => (records[project] === null || records[project] === undefined ? (records[project] === null ? { project, unread: true } : { project, ...decisionsShown(decisionsOf(null)) }) : { project, ...decisionsShown(records[project], facts) })) }; }),
  };
  // What each project keeps for its runs: every decided one, or `settled`, or a list that could not be read.
  const settledAnswers = { project: async (id) => settled ?? { settled: settledOf(records[id] ?? decisionsOf(null)) } };
  return { asked, roadmap, settledAnswers, snapshot: { ...s, projects, goalDecisions: unreadable === null ? { rows: counts } : { rows: [], unreadable }, ...over } };
}

const SESSIONS = Object.freeze({ operator: { name: "ops", role: "operator" }, viewer: { name: "watcher", role: "viewer" }, agent: { name: "agent-1", role: "agent" } });
/** Any page over such a world, whole, as a load for `role` (or a live load) reads it: `{ html, data }`. */
export async function drawDecisions({ page = "overview", query = "", role = "operator", readOnly = false, live = false, chat = false, world = null, checks, requestsToday = null, ...opts } = {}) {
  const w = world ?? (await decisionWorld(opts));
  const parsed = parsePageQuery(page, new URLSearchParams(query));
  assert.ok(parsed.query, parsed.refusal);
  const base = needsFleet(w.snapshot, checks === undefined ? {} : { checks });
  const fleet = { ...base, settledAnswers: w.settledAnswers, workTitles: async (refs) => ({ titles: { ...(await base.workTitles(refs)).titles, ...Object.fromEntries(refs.filter((r) => TITLES[r]).map((r) => [r, TITLES[r]])) }, openedBy: {} }) };
  const loaded = await loadPageData(page, parsed.query, { fleet, roadmap: w.roadmap, now: () => NEEDS_NOW, deployment: { folder: "pi-dispatch" }, ...(requestsToday === null ? {} : { requestsToday: async () => requestsToday }) }, live ? { live: true, readOnly } : { role, readOnly, ...(chat ? { chat: true } : {}) });
  const ctx = { query: parsed.query, session: SESSIONS[role], data: role === "agent" ? agentReadProjection(loaded) : loaded, readOnly, theme: null, flash: null, maxStreams: 4 };
  const drawn = await renderPage(page, ctx);
  assert.equal(drawn.status, 200);
  for (const { id, html } of await pagePanels(page, ctx)) assert.ok(String(drawn.html).includes(`id="${id}" data-panel>${html}</`), `${page}: panel ${id}`);
  return { html: String(drawn.html), data: loaded };
}

const draw = async (opts) => (await drawDecisions(opts)).html;
/** Needs you with the goal of `project` open. */
const inNeeds = (project = "billing") => ({ page: "parked", query: `pick=${needKeyOf({ kind: "goal-decisions", ref: project, project })}` });
const roadmapPage = { page: "project-roadmap", query: "id=billing" };
/** Long words at every bound: a person reads all of it on a phone too. */
const longList = () => [{ id: "A-decision-id-of-24-char", question: "W".repeat(200), why: "W".repeat(280), choices: [choice("W".repeat(80), "W".repeat(140)), choice("<b>Not markup</b> [link](https://example.test)", "x"), choice("c"), choice("d")], suggested: "c", unblocks: [B(270), B(271), B(274)] }];

export const DECISIONS_DRAW = Object.freeze({
  "overview-decisions.operator": () => draw({}),
  "overview-decisions.viewer": () => draw({ role: "viewer" }),
  // Issue #1736: what agents' sessions sent for a person today, one with its Stop and one whose grant ended.
  "overview-sessions.operator": () => draw({ requestsToday: { rows: [{ name: "my-terminal", stops: true, answers: 3, micros: 4_200_000 }, { name: "old-laptop", stops: false, answers: 1, micros: 0 }] } }),
  // Issue #1706: they are answered in Needs you, where the goal is a line that opens them all.
  "needs-decisions.operator": () => draw(inNeeds()),
  "needs-decisions.viewer": () => draw({ ...inNeeds(), role: "viewer" }),
  "needs-decisions-read-only.operator": () => draw({ ...inNeeds(), readOnly: true }),
  "overview-decisions-do.operator": () => draw({ query: "kind=do" }),
  "overview-decisions-two-goals.operator": async () => draw({ records: { billing: recordOf(ASKED.slice(0, 2)), web: recordOf([{ ...ASKED[4], id: "W1" }]), api: null } }),
  "needs-decisions-long.operator": async () => draw({ ...inNeeds(), records: { billing: recordOf(longList()) } }),
  "overview-decisions-unread.operator": () => draw({ unreadable: "timeout" }),
  "roadmap-decisions.operator": () => draw({ ...roadmapPage, records: { billing: decidedRecord() } }),
  "roadmap-decisions-again.operator": () => draw({ ...roadmapPage, records: { billing: laterRecord() } }),
  "roadmap-decisions-reach.operator": () => draw({ ...roadmapPage, records: { billing: mixedRecord() }, settled: { settled: settledOf(mixedRecord(), ["D0"]) } }),
  "roadmap-decisions.viewer": () => draw({ ...roadmapPage, role: "viewer", records: { billing: decidedRecord() } }),
  "roadmap-decisions-read-only.operator": () => draw({ ...roadmapPage, readOnly: true, records: { billing: decidedRecord() } }),
});
export const DECISIONS_PANEL_STATES = Object.freeze(Object.keys(DECISIONS_DRAW));
