/**
 * A project's Settings as they open (issue #1709, the WorkProjectSettingsCalm card): what may pi do here, and what may it spend?
 *
 *   p-wpsc-look    what a setting could do better, what went wrong, or what could not be read of either; nothing when all is well;
 *   p-wpsc-may     the five switches, each with what it does;
 *   p-wpsc-spend   what was paid this week of its share, then a day, jobs at once, jobs a day and the size of a job;
 *   p-wpsc-kept    the answers pi does not ask again;
 *   p-wpsc-rest    every other setting as one line with how it stands, which opens its section (project-sections.mjs).
 *
 * A REPORT IS NO SETTING. What its runs load and its last 24 hours stand on the project's tab Runs; what needs a look of them stands here.
 *
 * WHAT WAS NOT READ IS NEVER A VALUE. A line whose read failed says "not known", its switch cannot be pressed, and nothing here draws a
 * default, a 0 or "none" in the place of an answer.
 *
 * WHO SEES WHAT. An operator reads the questions, and presses where the console takes changes. A viewer reads the switches and the counts:
 * no question or answer, no name of a key, no host a project allows. An agent's page has what its copy holds, which is less.
 */
import { cpusText } from "@edgehero/pi-dispatch/size-suggest";
import { optedOutOf } from "@edgehero/pi-dispatch/projects";
import { parseUsdMicros } from "@edgehero/pi-dispatch/money";
import { windowEndAt, windowStartAfter } from "@edgehero/pi-dispatch/pause-windows";
import { PROJECT_SECTIONS, hrefOf } from "../addresses.mjs";
import { listed } from "../../words.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { changesOffered, clockHtml, moneyHtml, plural, usdText } from "./common.mjs";
import { HEALTH_REASON_WORDS, targetAmount, targetLimit, targetName } from "./project-health.mjs";
import { spendWords } from "./project-list-parts.mjs";
import { card, note, projectOf, says, sizeText } from "./project-parts.mjs";
import { NOT_AGENTS, dayLimitText, jobGetsText } from "./project-sections.mjs";
import { sizePress } from "./project-size.mjs";
import { sinceHtml } from "./network-any.mjs";
import { windowWhen } from "./settings.mjs";

/** The card's own words, for its ledger. */
export const PROJECT_SETTINGS_HOME_WORDS = Object.freeze({
  look: "Needs a look",
  may: "What pi may do here",
  mayHelp: "Each is on for every project unless it is off here, and Any site is off unless it is on here. They are kept in projects.json, so losing Valkey turns none back on. Follow-ups are a few rounds a task, and the relay counts only where the machine has one.",
  spend: "What it may spend",
  change: "Change",
  kept: "What pi does not ask again",
  keptNone: "Nothing yet. Answer a question on its task and tick the box for the whole project, and the answer stands here.",
  keptUnread: "The answers could not be read. Its runs read them for themselves.",
  rest: "The other settings",
  unread: "not known",
});
const W = PROJECT_SETTINGS_HOME_WORDS;

/** The switches, in the card's order: `[action, name, what it does, the word of the project's opt-out list (null: its follow-ups, `anySite`: the field of that name)]`. */
export const PROJECT_SWITCHES = Object.freeze([
  ["project-follow-ups", "Follow-ups", "pi fixes its own failed checks and conflicts", null],
  ["project-fix-drafts", "Draft a fix", "pi drafts a sentence for an automation, and you add it", "fix-drafts"],
  ["project-custom-views", "Custom views", "a page that pi drew may show as a view here", "custom-views"],
  ["project-merge-shadow", "Merging back to shadow", "the Assistant may do it. Turning merging on stays yours", "merge-shadow"],
  ["project-model-relay", "The model relay", "a job holds no model key where its machine has the relay", "model-relay"],
  // Issue #1876: the one that is off until a person turns it on.
  ["project-any-site", "Any site", "its jobs reach every public site, and pi never asks for one", "anySite"],
].map((row) => Object.freeze(row)));

const sectionHref = (p, page) => hrefOf(page, { id: p.id });
const link = (href, words) => html`<a class="link" href="${href}">${words}</a>`;
const operatorOf = (v) => v.role === "operator";

// ---- needs a look -----------------------------------------------------------------------------------------------------------------

/** How many times more a job holds than it needs, in the words a person says it with. */
const timesText = (times) => (times >= 4 ? `${Math.floor(times)} times` : times >= 3 ? "three times" : times >= 2 ? "twice" : null);

/** The size its jobs get: what they hold and never use, or a run that was killed for memory. Null where the runs fit, or too few say. */
function sizeLook(v, p) {
  const m = p.sizing?.memory ?? null;
  const has = p.size?.memMiB;
  if (m === null || p.sizingUnreadable || !Number.isFinite(has)) return null;
  const killed = m.reason === "oom-killed";
  const less = Number.isFinite(m.suggested) && m.suggested < has;
  if (!killed && !less) return null;
  const at = sectionHref(p, "project-money");
  const act = sizePress(v, p) ?? (changesOffered(v) ? ui.btn({ href: at, kind: ["sm"], label: "Open its size" }) : null);
  const given = `They get ${sizeText(has)}${Number.isFinite(p.size.cpuCenti) ? ` and ${cpusText(p.size.cpuCenti)}` : ""}.`;
  if (killed) return { mark: ui.mark("fix"), href: at, title: "Runs were killed for memory", small: `${given} ${Number.isFinite(m.suggested) ? `Its runs ask for ${sizeText(m.suggested)}.` : "They ask for more than it can be given here."}`, act };
  const times = timesText(has / m.suggested);
  const p95 = m.evidence?.p95MiB;
  const why = Number.isFinite(p95) ? `Nearly every run of the last 30 days stayed under ${(Math.ceil((p95 / 1024) * 10) / 10).toFixed(1)} GiB.` : `Its runs of the last 30 days suggest ${sizeText(m.suggested)}.`;
  return { mark: ui.icon("config", { size: "sm" }), href: at, title: times === null ? "Jobs hold more memory than they need" : `Jobs hold ${times} the memory they need`, small: `${given} ${why}`, act };
}

/** Why a target has no number that is nobody's to mend: it is new, or its checks run now. */
const NOT_A_FAULT = Object.freeze(["not-measured", "checks-pending"]);
/** The health targets nobody could measure: one by its name with why and its last number, more than one by how many. */
function healthLook(v, p) {
  const got = v.data?.projectHealth ?? null;
  const targets = (got?.sources ?? []).flatMap((s) => s.targets).filter((t) => t.state === "unknown" && !NOT_A_FAULT.includes(t.unknown?.reason));
  if (targets.length === 0) return null;
  const at = sectionHref(p, "project-health");
  const row = (title, small, label) => ({ mark: ui.mark("fix"), href: at, title, small, act: changesOffered(v) ? ui.btn({ href: at, kind: ["sm"], label }) : null });
  if (targets.length > 1) return row(`${targets.length} health targets could not be measured`, `${targets.slice(0, 2).map(targetName).join(", ")}${targets.length > 2 ? ` and ${targets.length - 2} more` : ""}.`, "Open the targets");
  const [t] = targets;
  const why = HEALTH_REASON_WORDS[t.unknown?.reason] ?? "why is not known";
  return row(`${targetName(t)} could not be measured`, html`${why.replace(/^./, (c) => c.toUpperCase())}${Number.isFinite(t.unknown?.since) ? html`, since ${clockHtml(t.unknown.since, v.now)}` : null}. ${Number.isFinite(t.value) ? `The last number was ${targetAmount(t)}, and the target is ${targetLimit(t)}.` : `The target is ${targetLimit(t)}.`}`, "Open the target");
}

/** Runs of one project that load different things on different machines (issue #800), with the machine to open for an operator. */
function loadsLook(v, p) {
  const l = p.loads ?? null;
  if (l === null || l.state !== "differs") return null;
  const at = `${hrefOf("project-runs", { id: p.id })}#p-wps-loads`;
  const fix = operatorOf(v) ? l.links?.[0] ?? null : null;
  return { mark: ui.mark("fix"), href: at, title: "Runs differ by machine", small: l.top.replace(/^Runs differ by host: /, ""), act: fix === null ? null : ui.btn({ href: fix.href, kind: ["sm"], label: fix.label }) };
}

/** Which of the reads above did not answer: with one missing, nothing here would say that all is well. An agent's copy has none of them. */
function unreadLook(v, p) {
  if (v.role === "agent") return null;
  const lost = [p.sizingUnreadable ? "what its jobs need" : null, (p.loads ?? null) === null ? "what its runs load" : null, v.data?.projectHealth?.unread ? "its health targets" : null].filter(Boolean);
  return lost.length === 0 ? null : { mark: ui.mark("fix"), title: "Something may be missing here", small: `Not known now: ${listed(lost)}.` };
}

/** A council that is on and starts on no request, in the words its own page has. */
function councilLook(v, p) {
  if (typeof v.data?.councilNoStart !== "string") return null;
  const at = sectionHref(p, "project-council");
  return { mark: ui.mark("fix"), href: at, title: "Its council can't start", small: `${v.data.councilNoStart}.`, act: changesOffered(v) ? ui.btn({ href: at, kind: ["sm"], label: "Open the council" }) : null };
}

/** `p-wpsc-look`: what a setting could do better, or what went wrong. Nothing at all when all is well. */
export function settingsLook(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const rows = [sizeLook, healthLook, loadsLook, councilLook, unreadLook].map((look) => look(v, p)).filter(Boolean);
  return rows.length === 0 ? null : card({ title: W.look, body: says(rows) });
}

// ---- what pi may do here ------------------------------------------------------------------------------------------------------------

/** Since when a project reaches any site, by whom, and the way to what it reached. */
const anySiteSince = (v, p) => html`<small>On ${sinceHtml(p.anySite, v.now)}. <a class="link" href="${hrefOf("network", { list: `project-${p.id}` })}">What it reached</a></small>`;

/** `p-wpsc-may`: the six switches. Off that only narrows applies at once with an Undo; anything that lets pi do more is previewed. */
export function settingsMay(v) {
  const p = projectOf(v);
  if (p === null || v.role === "agent") return null;
  const row = ([action, label, what, word]) => {
    const on = word === null ? p.followUps !== false : word === "anySite" ? Boolean(p.anySite) : !optedOutOf(p, word);
    const sw = changesOffered(v) ? ui.switchHtml({ action, hidden: [["project", p.id], ["on", !on, "json"]], on, label }) : ui.switchHtml({ on, label });
    return html`<li class="setr"><span><b>${label}</b><small>${what}</small>${word === "anySite" && on ? anySiteSince(v, p) : null}</span>${sw}</li>`;
  };
  return card({ title: W.may, help: { what: W.may, body: W.mayHelp, docs: "docs/console.md#one-project" }, body: html`<ul class="setl">${PROJECT_SWITCHES.map(row)}</ul>` });
}

// ---- what it may spend --------------------------------------------------------------------------------------------------------------

const dollars = (micros) => moneyHtml(micros);

/**
 * What was paid of its share, in the Overview's words (`spendWords`): the bar where there is a share, else the sum alone, and that it was
 * not read where it was not. What is only held for runs that are going is never in the sum; it stands under it, and the bar has it in,
 * since the budget counts it.
 */
function paidRow(p) {
  const s = p.spend ?? null;
  const label = `Paid this ${s?.window ?? "week"}`;
  const { used, taken, share, paid, held, heldKnown } = spendWords(s);
  if (used === null) return says([{ mark: ui.icon("spend", { size: "sm" }), title: label, value: W.unread }]);
  const more = held !== null ? note(held.replace(" for its runs that are going", "")) : heldKnown ? null : note("What is held for its runs is not known.");
  if (share === null || share <= 0) return html`${says([{ mark: ui.icon("spend", { size: "sm" }), title: label, value: paid }])}${more}`;
  const total = p.allocation?.totalMicros;
  const of = Number.isFinite(total) ? `its share of ${usdText(total)}` : "its share";
  const gone = Math.max(used, taken ?? 0);
  return html`<div class="meterrow"><span class="meterrow__l">${label}<small>${of}</small></span>${ui.meter({ value: gone, max: share, hold: 80, label: `${label}, ${usdText(gone)} of ${usdText(share)}${gone > used ? " paid or held" : ""}` })}<span class="meterrow__v">${paid} <span>/ ${dollars(share)}</span></span></div>${more}`;
}

/** `p-wpsc-spend`. */
export function settingsSpend(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const at = sectionHref(p, "project-money");
  const row = (icon, title, value) => ({ mark: ui.icon(icon, { size: "sm" }), href: at, title, value });
  return card({ title: W.spend, end: link(at, changesOffered(v) ? W.change : "Open"), body: html`${paidRow(p)}${says([
    row("spend", "A day, at most", dayLimitText(p, "Usd", dollars, parseUsdMicros)), row("runs", "Jobs at once", dayLimitText(p, "concurrent", String)),
    row("queue", "Jobs a day", dayLimitText(p, "", String)), row("box", "One job gets", jobGetsText(p)),
  ])}` });
}

// ---- what pi does not ask again -----------------------------------------------------------------------------------------------------

const shorter = (text) => { const line = text.replace(/\s+/g, " ").trim(); return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line; };
/** How many answers the page shows before the section has the rest: one less where the page also says why nothing can be changed. */
export const KEPT_SHOWN = 3;
/** `p-wpsc-kept`: the newest answers kept for the whole project, by their question; how many, to a viewer. */
export function settingsKept(v) {
  const p = projectOf(v);
  const got = v.data?.projectSettled ?? null;
  if (p === null || got === null) return null;
  const at = sectionHref(p, "project-answers");
  if (got.unread) return card({ title: W.kept, body: note(W.keptUnread) });
  if (got.count === 0) return card({ title: W.kept, body: note(W.keptNone) });
  if (!Array.isArray(got.answers)) return card({ title: W.kept, body: note(`${plural(got.count, "answer")}. An operator reads what was asked and answered.`) });
  const rows = [...got.answers].sort((a, b) => b.at - a.at).slice(0, changesOffered(v) ? KEPT_SHOWN : KEPT_SHOWN - 1).map((e) => ({ mark: ui.icon("done", { size: "sm" }), href: at, title: e.question, small: shorter(e.answer) }));
  return card({ title: W.kept, end: link(at, `All ${got.count}`), body: says(rows) });
}

// ---- the other settings -------------------------------------------------------------------------------------------------------------

/** How its council stands in a few words: the file's word, and for one set to decide whether its switch is on too (#1241). */
export function councilStandsText(v, p) {
  const mode = p.council?.mode ?? null;
  if (mode === null) return "none";
  if (mode === "off") return "off";
  if (mode === "advise") return "advises";
  if (mode !== "decide") return "in shadow";
  const stands = v.data?.councilStands ?? null;
  return stands === null ? W.unread : stands.mode === "decide" ? "decides" : "in shadow";
}
function healthText(v) {
  const got = v.data?.projectHealth ?? null;
  if (got === null || got.unread) return W.unread;
  const n = (state) => got.sources.reduce((sum, s) => sum + (s.counts?.[state] ?? 0), 0);
  const [met, off, unknown] = ["met", "off", "unknown"].map(n);
  if (met + off + unknown === 0) return "none";
  return off + unknown === 0 ? (met === 1 ? "met" : `all ${met} met`) : [off > 0 ? `${off} off` : null, unknown > 0 ? `${unknown} not known` : null].filter(Boolean).join(", ");
}
/** Names a job gets and hosts it may reach beyond everyone's, each by how many; either not read says so by itself. */
function secretsText(v, p) {
  const last = p.bundle?.last ?? null;
  const n = Array.isArray(last?.variables) ? last.variables.length : last?.variablesCount;
  const keys = p.bundleKnown === false ? "keys not known" : !p.bundle ? "no key" : Number.isSafeInteger(n) ? plural(n, "key") : "a bundle";
  const hosts = v.data?.projectNetwork?.allow?.count;
  return `${keys}, ${Number.isSafeInteger(hosts) ? (hosts === 0 ? "no host" : plural(hosts, "host")) : "hosts not known"}`;
}
/** The quiet hours over any of its work: the one window by when it is, its days and dates with it, more by how many. Null data says that it was not read. */
const DAY_MS = 86_400_000;
const list = (v) => (Array.isArray(v) ? v : []);
/** Whether a window will never hold again: its last day is behind it, and it is not on now. The worker's own clock says so, zone, night and all. */
function isPast(w, now) {
  if (typeof w.dateTo !== "string" || Date.parse(w.dateTo) > now + 2 * DAY_MS) return false;
  try { return windowEndAt(w, now) === null && windowStartAfter(w, now, { days: 4 }) === null; }
  catch { return false; }
}
export function quietText(v, p) {
  const s = v.data?.snapshot ?? null;
  const file = s?.pauseWindows ?? null;
  if (file === null || file.unreadable || file.invalid) return W.unread;
  const own = (Array.isArray(s.projects?.projects) ? s.projects.projects : []).find((x) => x?.id === p.id)?.members ?? null;
  const scopes = new Set((own ?? []).flatMap((m) => { const name = typeof m === "string" ? m : null; return name === null ? [] : [name, name.replace(/^[a-z]+:/, "")]; }));
  // An agent's read leaves out that a window is over everything, and its days and dates: it says how many it knows of, and never none beside one it can't place.
  if (list(file.windows).some((w) => typeof w?.scope !== "string")) return W.unread;
  const over = list(file.windows).filter((w) => (w.scope === "*" || scopes.has(w.scope)) && !isPast(w, v.now));
  return over.length === 0 ? (own === null ? W.unread : "none") : over.length === 1 && v.role !== "agent" ? windowWhen(over[0]).replace(/, every day$/, "") : plural(over.length, "window");
}

/** What each section holds, under its name on the Settings page, and how it stands. */
const REST = Object.freeze([
  ["project-council", "layers", (v) => `looks at a request before ${operatorOf(v) ? "you do" : "a person does"}`, (v, p) => councilStandsText(v, p)],
  ["project-health", "beat", "what has to stay true of it", (v) => healthText(v)],
  ["project-kinds", "tag", "what counts as product or upkeep", (_v, p) => ((p.taskKinds ?? []).length === 0 ? "no rule" : plural(p.taskKinds.length, "rule"))],
  ["project-secrets", "key", "what a job gets and may reach", secretsText],
  [null, "clock", "when its automations wait", quietText],
  ["project-repositories", "folder", "members, name and Delete", (_v, p) => String(p.members.length)],
]);

/** `p-wpsc-rest`: every other setting, a line each with its value, which opens its section. */
export function settingsRest(v) {
  const p = projectOf(v);
  if (p === null) return null;
  const name = new Map(PROJECT_SECTIONS);
  const rows = REST.filter(([page]) => v.role !== "agent" || !NOT_AGENTS.includes(page)).map(([page, icon, what, value]) => ({ mark: ui.icon(icon, { size: "sm" }), href: page === null ? `${hrefOf("settings-defaults")}#p-wdfc-xwin` : sectionHref(p, page), title: page === null ? "Quiet hours" : name.get(page), small: page === "project-health" ? `what has to stay true of ${p.id}` : typeof what === "function" ? what(v) : what, value: value(v, p) }));
  return card({ title: W.rest, body: says(rows) });
}
