/**
 * Automations > Always on (issue #1792, the WorkAlwaysOnCalm card; `REQ-RESIDENT-SERVICES`): which automations run all day, what each may spend and
 * what needs a person. What needs one leads with its own button, then each one on a line with its switch, then what they keep of each machine.
 *
 * WHAT IS NOT KNOWN IS SAID. A state its worker has not confirmed is "last said", a read Valkey did not answer is "not known", and neither is
 * counted as running or as stopped (`residentLastSaid`, the read's own `unknown`).
 *
 * WHO SEES WHAT. A viewer reads each by its name and how it stands, with no switch, no question, no purpose and no reason; an agent token too.
 * The Assistant is one of these to its worker and in no list here (#1292): what a machine keeps counts it, and says so.
 */
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { hrefOf } from "../addresses.mjs";
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_KEEPING_STATES, killSwitchOver, residentAsks, residentAsksText, residentLastSaid, residentPauseWords } from "../../residents-view.mjs";
import { canAct, changesOffered, clockHtml, NEXT_REFRESH_TEXT, plural, unreadText } from "./common.mjs";
import { dayHoldOf, listedResidentsOf, residentNeeds, residentReservations, residentSwitch, RESIDENT_STATE_WORDS } from "./residents.mjs";
import { STARTER_CARDS } from "./starter-words.mjs";
import { wfCard } from "./frame.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const list = (x) => (Array.isArray(x) ? x : []);
const listed = (names) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
const at = (iso) => (typeof iso === "string" && Number.isFinite(Date.parse(iso)) ? html` at ${clockHtml(Date.parse(iso))}` : null);
const since = (iso) => (typeof iso === "string" && Number.isFinite(Date.parse(iso)) ? html` since ${clockHtml(Date.parse(iso))}` : null);
const homeOf = (r, part = null) => `${hrefOf("resident", { name: r.name })}${part === null ? "" : `#${part}`}`;

/** The page's own words, for the ledger and the tests. */
export const ALWAYS_ON_WORDS = Object.freeze({
  look: "Needs a look",
  all: "All of them",
  room: "What they hold",
  pair: "Which work together",
  none: "None yet",
  noneSay: "One runs all day beside the jobs, with a day's money of its own.",
  onlyChat: "The Assistant is one of these. It stands in Settings.",
  unread: "Some of these could not be read, so they say Not known. The page tries again by itself.",
  asksUnread: "Whether one asks you something could not be read. The page tries again by itself.",
});

/** Why there is no list to draw, in one sentence, or null where there is one. */
export function noListText(rs, view) {
  if (rs === null) return unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what each of these does now is not known", retry: NEXT_REFRESH_TEXT });
  if (rs.state === "file-unreadable") return "The triggers file could not be read, so which of these there are is not known.";
  if (rs.state === "file-invalid") return "The triggers file does not load, so which of these there are is not known.";
  return null;
}

/** Everything the page draws, read once: the rows, what needs a person, the pairs, and whether each row's state is only what was last said. */
function modelOf(view) {
  const rs = listedResidentsOf(view);
  if (noListText(rs, view) !== null || rs.state === "none") return { rs, rows: [], needs: [], pairs: new Map(), asks: { read: true, counts: new Map() }, said: () => false };
  const asks = residentAsks(view.data?.snapshot, { now: view.now });
  const byName = new Map(rs.rows.map((r) => [r.name, r])), pairs = new Map();
  for (const r of rs.rows) {
    const p = r.exchange?.with ? byName.get(r.exchange.with) : null;
    if (p && p !== r && p.exchange?.with === r.name) pairs.set(r.name, p.name);
  }
  return { rs, rows: rs.rows, asks, pairs, needs: residentNeeds(rs.rows, asks, { now: view.now, unknown: rs.unknown, operator: view.role === "operator" }), said: (r) => residentLastSaid(r, { now: view.now, unknown: rs.unknown }) };
}

// ---- what needs a person ----------------------------------------------------------------------------------------------------------

/** One line: its mark, what is the matter, what that means now, and its one button. */
function lookLine(n, view, asks) {
  const r = n.r, operator = view.role === "operator";
  const open = (label = "Open it", icon = "chev-r", href = homeOf(r)) => ui.btn({ href, kind: ["sm"], icon, label: html`${label}<span class="sr">: ${r.name}</span>` });
  const resume = canAct(view) && r.paused ? ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: html`Resume<span class="sr"> ${r.name}</span>`, kind: ["sm"], icon: "play" }) : open();
  const row = (mark, title, small, button, href = homeOf(r)) => ({ mark, title, small, href, button });
  if (n.question) return row(ui.mark("ask", { you: canAct(view) }), `${r.name} asks ${residentAsksText(asks, r.name)}`, "on its page, and on Home", canAct(view) ? open("Answer", "comment", homeOf(r, "p-wrsc-ask")) : open());
  if (n.kind === "crash-loop") {
    const times = Number.isSafeInteger(r.restartsMax) ? plural(r.restartsMax + 1, "failure") : "Too many failures", window = Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${plural(r.restartsWithinMinutes, "minute")}` : "";
    return row(ui.mark("fix"), html`${r.name} stopped${r.paused?.kind === "crash-loop" ? at(r.paused.at) : null}`, `${times}${window}. ${r.paused ? "It starts again when you resume it" : "Its machine keeps it stopped"}`, resume);
  }
  if (n.kind === "refused") return row(ui.mark("fix"), `${r.name} can't start`, html`${operator && typeof r.reason === "string" ? html`<code>${r.reason}</code>: its page says what to fix` : "its settings or its machine can't serve it now"}`, open());
  if (n.kind === "exit-2") return row(ui.mark("fix"), `${r.name} stopped itself`, "a restart would not change why. It starts again when you resume it", resume);
  if (n.kind === "egress-lost") return row(ui.mark("fix"), html`${r.name} ${r.egressLost.stayed ? "may reach more than its own sites" : "reaches no site"}${since(r.egressLost.at)}`, "its own list is not in force until the next check. It keeps running", open());
  if (n.kind === "egress-unread") return row(ui.mark("fix"), html`${r.name}: its list of sites is not confirmed${since(r.egressUnread.since)}`, "the check could not look at its proxy. It keeps running", open());
  if (n.kind === "twin") return row(ui.mark("fix"), `Two machines are called ${r.elsewhere.host}`, html`only one runs ${r.name}. Give each its own <code>PI_WORKER_NAME</code>`, ui.btn({ href: hrefOf("fleet"), kind: ["sm"], icon: "fleet", label: "Open Fleet" }));
  if (r.spend?.crashed === true) return row("spend", `${r.name}'s day${Number.isSafeInteger(r.spend.holdMicros) ? `, ${usd(dayHoldOf(r.spend))},` : ""} is counted as spent after a crash`, "AI off until 00:00 UTC", open());
  return row("spend", `${r.name} spent its day${Number.isSafeInteger(r.spend?.holdMicros) ? `, ${usd(dayHoldOf(r.spend))}` : ""}`, "it runs on without a model until 00:00 UTC", open());
}
/** `p-waoc-look`: what needs a person, in `residentNeeds`' order. Not there while nothing does; what was not read is said. */
export function residentsLook(view) {
  const m = modelOf(view);
  if (m.rs === null || m.rs.state !== "read") return html``;
  const gap = m.asks.read ? null : html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${ALWAYS_ON_WORDS.asksUnread}</span></p>`;
  // One line for a name two machines carry, whichever of these it holds up.
  const twins = new Set(), rows = m.needs.filter((n) => n.kind !== "twin" || (!twins.has(n.r.elsewhere.host) && twins.add(n.r.elsewhere.host)));
  if (rows.length === 0 && gap === null) return html``;
  return wfCard({ title: ALWAYS_ON_WORDS.look, sub: rows.length > 1 ? `${gap === null && !m.rs.unknown ? "" : "at least "}${rows.length}` : null, body: html`${ui.lineList(rows.map((n) => lookLine(n, view, m.asks)), { say: true, above: true })}${gap}` });
}

// ---- each one ---------------------------------------------------------------------------------------------------------------------

const wordOf = (r) => (RESIDENT_STATE_WORDS[r.state] ?? RESIDENT_STATE_WORDS.unknown)[2].toLowerCase();
/** "paused by ops", or whose pause it was where no person made it. */
const pausedBy = (p, operator) => (p.kind === "person" && p.by !== "fleet-chat" ? `paused${operator && typeof p.by === "string" ? ` by ${p.by}` : ""}` : `paused: ${residentPauseWords(p, { names: operator })}`);
/** How one stands where that is worth a word, `[tone, words]`; null for one that simply runs. */
function standsOf(r, view, m) {
  const operator = view.role === "operator";
  if (m.said(r)) return ["", html`last said: ${wordOf(r)}${at(r.at)}`];
  if (r.state === "crash-loop") return ["bad", html`stopped${r.paused?.kind === "crash-loop" ? at(r.paused.at) : null}`];
  if (r.state === "refused") return ["bad", "can't start"];
  if ((killSwitchOver(view.data?.snapshot, r.host).held?.length ?? 0) > 0 || (!r.paused && r.state === "paused" && r.reason === "kill-switch")) return ["", "held by Fleet's pause"];
  if (r.paused) return [r.paused.kind === "exit-2" ? "bad" : "", html`${r.paused.kind === "exit-2" ? "stopped itself" : pausedBy(r.paused, operator)}${at(r.paused.at)}`];
  if ((m.asks.counts.get(r.name) ?? 0) > 0) return ["you", `asks ${residentAsksText(m.asks, r.name)}`];
  if (m.needs.some((n) => n.r === r && (n.kind === "egress-lost" || n.kind === "egress-unread"))) return ["bad", "its sites need a check"];
  if (m.needs.some((n) => n.r === r && n.reasoned && n.icon === "key")) return ["", r.spend?.crashed === true ? "a crash took its day" : "its day is spent"];
  return r.state === "running" ? null : ["", wordOf(r)];
}
/** Its day: what it settled, of what it may spend, with a bar; or that it calls no model. */
function dayHtml(r) {
  if (r.side !== "model") return "no model";
  const s = r.spend, hold = Number.isSafeInteger(s?.holdMicros) ? s.holdMicros : null, of = hold === null ? "" : ` of ${usd(hold)}`;
  if (!s || s.unknown || !Number.isSafeInteger(s.settledMicros)) return `not known${of}`;
  const share = hold === null || hold === 0 ? null : Math.min(100, (s.settledMicros / hold) * 100);
  return html`<b>${usd(s.settledMicros)}</b>${of}${share === null ? null : bar(share, `${usd(s.settledMicros)}${of}`)}`;
}
const bar = (percent, label) => html`<svg class="nd-bar" height="10" width="100%" role="img" aria-label="${label}"><rect class="nd-b0" width="100%" height="10" rx="5"/><rect class="nd-b1" width="${ui.svgNum(percent, 0, 100)}%" height="10" rx="5"/></svg>`;

const RUNS = new Set(["running", "starting", "restarting"]);
/** Which of the three an automation is counted under. Never as running or stopped where that was not read. */
const kindOf = (r, m) => (r.state === "unknown" || m.said(r) ? "unknown" : RUNS.has(r.state) && !r.paused ? "running" : "off");
export const ALWAYS_ON_KINDS = Object.freeze([["all", "All"], ["running", "Running"], ["off", "Not running"], ["unknown", "Not known"]]);

/** What needs a person first, then the file's order, the two of a pair one under the other. */
function ordered(m) {
  const first = [...new Set(m.needs.map((n) => n.r.name))], out = [];
  for (const n of [...first, ...m.rows.map((r) => r.name)]) for (const one of [n, m.pairs.get(n)]) if (one !== undefined && !out.includes(one)) out.push(one);
  const byName = new Map(m.rows.map((r) => [r.name, r]));
  return out.map((n) => byName.get(n));
}
/** What all of them settled today, of what they may: only what was read, and said to be at least that where one was not. */
function todayHtml(rows) {
  const models = rows.filter((r) => r.side === "model"), known = models.filter((r) => r.spend && !r.spend.unknown && Number.isSafeInteger(r.spend.settledMicros));
  if (models.length === 0) return null;
  const holds = models.reduce((n, r) => n + (Number.isSafeInteger(r.spend?.holdMicros) ? r.spend.holdMicros : 0), 0), settled = known.reduce((n, r) => n + r.spend.settledMicros, 0);
  return html`<span class="rn-p"><b>${known.length === 0 ? "not known" : `${known.length < models.length ? "at least " : ""}${usd(settled)}`}</b> today, of ${usd(holds)}</span>`;
}
/** `p-waoc-all`: each one with its switch, how it stands, its machine and its day. */
export function residentsTable(view) {
  const m = modelOf(view), why = noListText(m.rs, view);
  if (why !== null) return wfCard({ title: ALWAYS_ON_WORDS.all, body: html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${why}</span></p>` });
  if (m.rs.state === "none") {
    const acts = [changesOffered(view) ? ui.btn({ href: hrefOf("resident-new", {}), kind: ["sm", "primary"], icon: "plus", label: "New always-on automation" }) : null, ui.btn({ href: hrefOf("starters", {}), kind: ["sm"], icon: "box", label: "Starters with one" })];
    return wfCard({ title: ALWAYS_ON_WORDS.none, body: html`<p class="wf-sys__l">${ALWAYS_ON_WORDS.noneSay}${m.rs.fleetChat ? ` ${ALWAYS_ON_WORDS.onlyChat}` : ""}</p><div class="tk__acts">${acts}</div>` });
  }
  const kind = view.query?.show ?? "all", of = (key) => m.rows.filter((r) => key === "all" || kindOf(r, m) === key), shown = ordered(m).filter((r) => kind === "all" || kindOf(r, m) === kind);
  const chips = ALWAYS_ON_KINDS.filter(([key]) => key === "all" || key === kind || of(key).length > 0);
  const nav = chips.length <= 2 && kind === "all" ? null : html`<div class="flt"><nav class="gl-pick" aria-label="Show">${chips.map(([key, label]) => html`<a class="chip${key === kind ? " chip--on" : ""}" href="${hrefOf("residents", key === "all" ? {} : { show: key })}#p-waoc-all"${key === kind ? html` aria-current="page"` : null}>${label} ${String(of(key).length)}</a>`)}</nav></div>`;
  const row = (r) => {
    const stands = standsOf(r, view, m), partner = m.pairs.get(r.name), what = view.role === "operator" && typeof r.purpose === "string" && r.purpose.trim() !== "" ? r.purpose.trim() : partner ? `works with ${partner}` : null;
    return html`<li data-resident="${r.name}">${residentSwitch(r, view)}<a href="${homeOf(r)}"><span class="nd-n"><b>${r.name}</b>${what === null ? null : html`<small>${what}</small>`}</span><em class="nd-s${stands === null || stands[0] === "" ? "" : ` nd-s--${stands[0]}`}">${stands === null ? "" : stands[1]}</em><span class="nd-m">${r.elsewhere?.host ?? r.host ?? "any machine"}</span><span class="nd-p">${dayHtml(r)}</span></a></li>`;
  };
  const none = shown.length > 0 ? null : html`<p class="wf-sys__l">None of them.</p>`;
  return wfCard({ title: ALWAYS_ON_WORDS.all, end: todayHtml(m.rows), body: html`${m.rs.unknown ? html`<p class="wf-say tone-attention">${ui.mark("fix")} <span>${ALWAYS_ON_WORDS.unread}</span></p>` : null}${nav}<ul class="nd-w">${shown.map(row)}</ul>${none}` });
}

// ---- what they hold, and the rest -------------------------------------------------------------------------------------------------

const gib = (mib) => `${Math.round((mib / 1024) * 10) / 10}`;
/** `p-waoc-room`: what each machine keeps free for them, from that machine's own row, which its jobs never get. */
export function residentsRoom(view) {
  const m = modelOf(view), s = view.data?.snapshot;
  if (m.rs === null || m.rs.state !== "read") return html``;
  const said = (words) => wfCard({ title: ALWAYS_ON_WORDS.room, body: html`<p class="wf-sys__l">${words}</p>` });
  if (!Array.isArray(s?.hostBudgets) || s.queue?.fleetDegraded) return said("What each machine keeps for them could not be read.");
  const published = residentReservations(s), rows = published.filter((h) => h.count > 0);
  if (published.length === 0) return said("No machine has said yet what it keeps for them.");
  if (rows.length === 0) return html``;
  const chat = m.rs.fleetChat, on = (r) => r.elsewhere?.host ?? r.host;
  return wfCard({ title: ALWAYS_ON_WORDS.room, sub: "beside the jobs", body: html`<ul class="nd-r">${rows.map((h) => {
    // The machine's own budget is what is left for jobs, so what it has for both is the two together.
    const jobs = Number(s.hostBudgets.find((b) => b?.name === h.host)?.budgetMemMiB), all = Number.isSafeInteger(jobs) && jobs > 0 ? jobs + h.memMiB : null;
    const names = [...m.rows.filter((r) => on(r) === h.host && RESIDENT_KEEPING_STATES.includes(r.state)).map((r) => r.name), ...(chat !== null && on(chat) === h.host && RESIDENT_KEEPING_STATES.includes(chat.state) ? ["the Assistant"] : [])];
    const value = all === null ? `${gib(h.memMiB)} GiB` : `${gib(h.memMiB)} of ${gib(all)} GiB`;
    return html`<li><span class="nd-n"><b>${h.host}</b><small>${names.length === 0 ? `${h.count} of them` : listed(names)}</small></span>${all === null ? html`<span class="nd-nobar"></span>` : bar(Math.min(100, (h.memMiB / all) * 100), `${value} on ${h.host}`)}<span class="nd-a">${value}</span></li>`;
  })}</ul>` });
}
/** The pairs, each once. */
const pairsOf = (m) => m.rows.filter((r) => m.pairs.has(r.name) && m.rows.findIndex((x) => x.name === r.name) < m.rows.findIndex((x) => x.name === m.pairs.get(r.name))).map((r) => [r, m.rows.find((x) => x.name === m.pairs.get(r.name))]);
/** `p-waoc-rest`: the ways on. */
export function residentsRest(view) {
  const m = modelOf(view);
  if (view.role === "agent" || m.rs === null || (m.rs.state === "none" && !m.rs.fleetChat)) return html``;
  const pairs = pairsOf(m), starters = Object.values(STARTER_CARDS), keep = starters.filter((s) => Object.hasOwn(s.parts, "page")).length;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    { icon: "box", title: "Starters with one", small: `${keep} of ${starters.length} keep a page`, href: hrefOf("starters", {}) },
    pairs.length === 0 ? null : { icon: "chain", title: ALWAYS_ON_WORDS.pair, small: pairs.length === 1 ? `${pairs[0][0].name} and ${pairs[0][1].name}` : `${pairs.length} pairs`, href: "#p-waoc-pair" },
    m.rs.fleetChat === null ? null : { icon: "comment", title: "The Assistant", small: "its line is in Settings", href: hrefOf("config", {}) },
  ]) });
}
/** `p-waoc-pair`: the two of each pair, and what is between them. No folder is named: a path is never drawn. */
export function residentsPair(view) {
  const pairs = pairsOf(modelOf(view));
  if (pairs.length === 0) return html``;
  const what = (r) => (view.role === "operator" && typeof r.purpose === "string" && r.purpose !== "" ? r.purpose : r.side === "model" ? "calls a model" : "calls no model");
  return wfCard({ title: ALWAYS_ON_WORDS.pair, sub: "when one is off, the other waits", body: html`${pairs.map(([a, b]) => ui.stepRow([{ state: "skill", title: a.name, small: what(a) }, { state: "chain", title: "A folder each", small: "what one writes, the other reads" }, { state: "skill", title: b.name, small: what(b) }]))}` });
}

export const ALWAYS_ON_PANELS = Object.freeze([["p-waoc-look", residentsLook], ["p-waoc-all", residentsTable], ["p-waoc-room", residentsRoom], ["p-waoc-rest", residentsRest], ["p-waoc-pair", residentsPair]]);
export const ALWAYS_ON_LAYOUT = Object.freeze([{ cls: "calm", slotAfter: true, items: ["p-waoc-look", "p-waoc-all", "p-waoc-room", "p-waoc-rest", { cls: "rg-part", items: ["p-waoc-pair"] }] }]);
