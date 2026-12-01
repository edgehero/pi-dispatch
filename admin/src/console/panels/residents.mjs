/**
 * Residents in the console (issue #1136, `REQ-RESIDENT-SERVICES`, `INT-CONSOLE-STATE-API` "Residents and the lifecycle
 * feed"): the Residents tab of Fleet (`/fleet/residents`) and one resident's page (`/fleet/resident?name=`), drawn from
 * the snapshot's `residents` (`residents-view.mjs`), the page's host-local read (`data.residentLocal`) and nothing else.
 *
 * WHO SEES WHAT (ResidentsViewer's rule, the console's role rule): an operator sees every fact, the entry as read-only
 * text, the reason codes behind a state and a segment's end, the audit rows and the two actions; a viewer sees states
 * (a crash loop and a stored pause's kind among them), hosts, segments, beats, restarts and spend, and no credential
 * name, entry, egress host, reason code, audit row or action; an agent's page is a viewer's, from the agent projection
 * (`agentResidents`). No page writes the `residents` block: only a person changes it, in the triggers file.
 *
 * NOT KNOWN IS NOT NONE: a Valkey that did not answer leaves each row it could not read "Not known", said once, never a
 * resident "not started yet", and a snapshot that could not be read draws no list at all. Where some read did not
 * answer, a fact that read would have given (a lease, a stored pause, the closed segments, the spend, a reservation) is
 * "not known", never none. A status older than its worker's write cadence allows is what its worker last said, never now.
 */
import { formatMicros } from "@edgehero/pi-dispatch/money";
import { RESIDENT_EGRESS_UNREAD_TEXT, RESIDENT_STATES, residentEgressLostText } from "@edgehero/pi-dispatch/resident-view";
import { RESIDENT_KEEPING_STATES, RESIDENT_NEED_KINDS, agentResidents, killSwitchOver, residentAsks, residentFilesHost, residentLastSaid, residentNeedKinds, residentPauseKindWords, residentsForRole, residentsSwitchNote } from "../../residents-view.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { NEXT_REFRESH_TEXT, ageText, canAct, timeHtml, unreadText } from "./common.mjs";

const usd = (micros) => `$${formatMicros(micros)}`;
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const gib = (mib) => `${Math.round((mib / 1024) * 100) / 100} GiB`;
const cores = (centi) => `${centi / 100} ${centi === 100 ? "core" : "cores"}`;
const list = (x) => (Array.isArray(x) ? x : []);
export const residentHref = (name) => `/fleet/resident?${new URLSearchParams({ name })}`;
const hostHref = (name) => `/fleet/host?${new URLSearchParams({ name })}`;

/** Each state as a tone, a glyph and a word: the closed states of `DES-RESIDENT-SUPERVISOR`, and the console's three of its own. */
export const RESIDENT_STATE_WORDS = Object.freeze({
  starting: Object.freeze(["idle", "hourglass", "Starting"]),
  running: Object.freeze(["running", "running", "Running"]),
  restarting: Object.freeze(["attention", "rerun", "Restarting"]),
  paused: Object.freeze(["attention", "pause", "Paused"]),
  "crash-loop": Object.freeze(["failed", "failed", "Crash loop"]),
  stopped: Object.freeze(["idle", "cancel", "Stopped"]),
  refused: Object.freeze(["refused", "refused", "Refused"]),
  elsewhere: Object.freeze(["idle", "fleet", "Runs elsewhere"]),
  "not-started": Object.freeze(["idle", "clock", "Not started yet"]),
  "no-word": Object.freeze(["attention", "clock", "No word in a day"]),
  unknown: Object.freeze(["attention", "attention", "Not known"]),
});

/** What each closed state means, and its one action, for the Every state card. */
export const RESIDENT_STATE_MEANING = Object.freeze({
  starting: ["Its lease is held and its hold and network are being made; its container is not up yet.", "Pause"],
  running: ["Its container is up and, where it declares a heartbeat, beating.", "Pause"],
  restarting: ["Between a crash or a missed beat and its next start, inside the backoff.", "Pause"],
  paused: ["Stopped by a person's pause, after an exit 2, or while the fleet's kill switch holds; a pause of its own stays until a person resumes it.", "Resume, or Fleet's resume for the kill switch"],
  "crash-loop": ["Stopped: a failure would have been one restart more than its window allows.", "Resume"],
  stopped: ["Not running for a planned reason: its worker is stopping, or its entry was removed.", "none"],
  refused: ["Its entry or this host cannot serve it now, for the closed reason it names.", "Pause, then fix what it names"],
  elsewhere: ["Its lease is held by a worker other than the one its entry names, or its holder's name is one two workers carry, and that holder has not reported it yet: the holder runs it, and a worker without its lease starts nothing. Once the holder reports, its own state shows, with who holds the lease. Worker names must be unique.", "none"],
});

/** What a resident's worker said, as a sentence, where its status is only what was last said (`residentLastSaid`). */
const LAST_SAID_TEXT = "No beat or uptime is read from a status this old.";
/** A model side on a spent day, everywhere it is said: the chip, the keys, the count, Needs a look, its page and resume's preview. */
export const HOLD_SPENT_TEXT = "it runs without its model key until 00:00 UTC";
/** A name with closed segments and no status in the last day. */
export const NO_WORD_TEXT = "No word from its worker in the last day";

/** The residents as `view`'s role reads them (`residentsForRole`, or an agent's `agentResidents`), or null with no snapshot. */
export function residentsOf(view) {
  const r = view?.data?.snapshot?.residents;
  if (r === null || r === undefined || typeof r !== "object") return null;
  if (view.role === "operator") return residentsForRole(r, "operator");
  if (view.role === "agent") return agentResidents(r);
  return residentsForRole(r, "viewer");
}

/** A resident's state as a badge; a status that is only what was last said is drawn as such. */
export function stateBadge(state, { lastSaid = false } = {}) {
  const [tone, glyph, word] = RESIDENT_STATE_WORDS[state] ?? RESIDENT_STATE_WORDS.unknown;
  return lastSaid ? ui.badge("attention", `Last said: ${word}`, { icon: "clock" }) : ui.badge(tone, word, { icon: glyph });
}

/** The Fleet views tab row, on every Fleet view (Fleet, Residents, a resident's page). */
export function fleetTabs(current) {
  return ui.tabs([{ href: "/fleet", label: "Fleet", icon: "fleet", current: current === "fleet" }, { href: "/fleet/residents", label: "Residents", icon: "box", current: current === "residents" }], { label: "Fleet views" });
}

/**
 * Today's spend of a model side: `{ settled, held, hold, left, spent }` in micros, or null where the amounts are not
 * known or there is no hold. `left` is the hold less what is settled and what is held; `spent` is the worker's word
 * (`residentsForRole`'s `spent`), never this arithmetic: a segment that holds its key holds the whole rest of the hold,
 * and a spent day may have money left over.
 */
function spendNow(r) {
  const s = r.spend;
  if (!s || s.unknown || !Number.isSafeInteger(s.holdMicros) || !Number.isSafeInteger(s.settledMicros) || !Number.isSafeInteger(s.heldMicros)) return null;
  return { settled: s.settledMicros, held: s.heldMicros, hold: s.holdMicros, left: Math.max(0, s.holdMicros - s.settledMicros - s.heldMicros), spent: s.spent === true };
}
/** Whether the worker says today's hold is spent: the day ledger's mark, or its status. */
const holdSpent = (r) => r.side === "model" && r.spend?.spent === true;

/**
 * Held money in words: for the running segment where its worker says one runs now, else for a segment its worker has
 * not settled yet (one that ended, or one only a status its worker last said names).
 */
const heldText = (r, held, live) => `${usd(held)} held for ${r.segment && live ? "the running segment" : "a segment not settled yet"}`;

/** What a resident's day hold leaves, in one line under its meter: what is held, and what is left unless the day is spent. */
function holdLine(r, s, live) {
  const parts = [...(s.held > 0 ? [heldText(r, s.held, live)] : []), ...(s.spent ? [] : [`${usd(s.left)} left today`])];
  return parts.length === 0 ? null : `${parts.join("; ")}.`;
}

/**
 * The page's residents and the one fact a page needs beside a row (issue #1136): `unsure`, whether a read Valkey did
 * not answer may have left this row's lease, pause or segments out, so a null there is "not known", never none.
 */
const unsureOf = (rs, r) => Boolean(rs?.unknown) || r?.state === "unknown";

/** A resident's one action: Resume over a stored pause, Fleet while the kill switch holds it, else Pause; none for a viewer. */
export function residentAction(r, view, { small = true } = {}) {
  if (!canAct(view) || r.state === "unknown") return null;
  const kind = small ? ["sm"] : [];
  const kill = killSwitchOver(view?.data?.snapshot, r.host);
  if ((kill.held?.length ?? 0) > 0 || (!r.paused && r.state === "paused" && r.reason === "kill-switch")) return ui.btn({ kind: [...kind, "ghost"], label: "Open Fleet", href: "/fleet", icon: "fleet" });
  if (r.paused) return ui.actForm({ action: "resident-resume", hidden: [["name", r.name]], label: "Resume", kind: [...kind, "paid"], icon: "play" });
  return ui.actForm({ action: "resident-pause", hidden: [["name", r.name]], label: "Pause", kind: [...kind, "ghost"], icon: "pause" });
}

/** Today's spend against the day hold as a meter of what is settled, with what is held and left said apart. */
function spendMeter(r, live) {
  const s = spendNow(r);
  if (s === null) return html`<p class="rs-m rs-m--none"><span>Spend today</span><span class="faint">${r.spend ? `not known: its day ledger could not be read, against a ${usd(r.spend.holdMicros)} day hold` : "not known"}</span></p>`;
  const label = `Spend today: ${usd(s.settled)} settled${s.held > 0 ? ` and ${heldText(r, s.held, live)}` : ""}, of ${usd(s.hold)}`;
  const line = holdLine(r, s, live);
  return html`<p class="rs-m"><span>Spend today</span>${ui.meter({ value: s.settled, max: s.hold, label, hold: 80, height: 8 })}<b>${usd(s.settled)} of ${usd(s.hold)}</b></p>${line === null ? null : html`<p class="rs-kp">${line}</p>`}`;
}

const modelList = (r) => html`<span class="rs-models">${list(r.models).map((m) => html`<span class="rs-model"><span class="code">${m.ref}</span>${m.decision ? html`<small>decisions</small>` : null}</span>`)}</span>`;

/** The segment's line: its uptime, or what its worker last said, or why there is none. */
function segmentWords(r, view, unsure) {
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return html`<span class="faint">its worker last said ${RESIDENT_STATE_WORDS[r.state][2]} at ${timeHtml(Date.parse(r.at))}</span>`;
  if (r.segment) return html`<b>${ageText(view.now - Date.parse(r.segment.startedAt))}</b>, since ${timeHtml(Date.parse(r.segment.startedAt))}`;
  if (r.state === "no-word") return html`<span class="faint">${NO_WORD_TEXT}</span>`;
  return html`<span class="faint">${r.state === "unknown" ? "not known" : "no segment running"}</span>`;
}

/**
 * Where a resident runs elsewhere (issue #1153, the row's `elsewhere`, the worker's rule over its lease), in words: held
 * by another worker name, or under its own by one of two workers carrying that name. Null where it does not.
 */
export const TWIN_TEXT = (host) => `Two workers carry the name ${host}: the one holding its lease runs it, and the other starts nothing. Give each host its own PI_WORKER_NAME.`;
function elsewhereWords(r) {
  const away = r.elsewhere;
  if (!away) return null;
  // The sentence is one flex item (`.rs-v` wraps its children), so it wraps as a sentence, never before its comma.
  if (away.why === "twin") return html`<span class="rs-v"><span>held by <b>${away.host}</b></span><small>${TWIN_TEXT(away.host)}</small></span>`;
  return html`<span class="rs-v"><span>held by <b>${away.host}</b>${r.host ? `, not ${r.host}, the worker its entry names` : ""}</span><small>${away.host} keeps it while its own triggers file names it there.</small></span>`;
}

/** A viewer's and an agent's words for a grant that does not hold: what the resident reaches meanwhile, not why. */
export const EGRESS_OFF_TEXT = "its proxy is off its network, so it reaches no host until a check writes its grant again; its container keeps running";
export const EGRESS_STAYED_TEXT = "its proxy stayed on its network without its grant, so it may reach more than its own hosts until a check writes the grant again; its container keeps running";

/**
 * A running resident whose grant a check found not holding (issue #1152, the row's `egressLost`), in words: since when,
 * and what it reaches meanwhile; an operator's also what failed and its code (`residentEgressLostText`, doctor's and the
 * CLI's sentence). Null for none, and for a status that is only what its worker last said.
 */
function egressLostWords(r, view, unsure) {
  const lost = r.egressLost;
  if (!lost || residentLastSaid(r, { now: view.now, unknown: unsure })) return null;
  const operator = view.role === "operator" && typeof lost.why === "string";
  return html`<span class="rs-v"><b>Not held since ${timeHtml(Date.parse(lost.at))}</b><small>${operator ? residentEgressLostText(lost) : lost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT}.${operator ? html` <span class="code">${lost.why}</span>` : null}</small></span>`;
}

/**
 * A running resident whose egress check could not read the proxy (issue #1158, the row's `egressUnread`), in words:
 * since when, and that no check can confirm or restore its grant meanwhile (`RESIDENT_EGRESS_UNREAD_TEXT`, doctor's and
 * the CLI's sentence), the same for every role: it holds no reason code. Null for none, and for a status that is only
 * what its worker last said.
 */
function egressUnreadWords(r, view, unsure) {
  const unread = r.egressUnread;
  if (!unread || residentLastSaid(r, { now: view.now, unknown: unsure })) return null;
  return html`<span class="rs-v"><b>Unconfirmed since ${timeHtml(Date.parse(unread.since))}</b><small>${RESIDENT_EGRESS_UNREAD_TEXT}.</small></span>`;
}

/** The restarts in words: none counted while a stored pause or a crash loop holds it (the pause clears the count), else the count in its window. */
function restartsWords(r, view, unsure) {
  if (r.state === "paused" || r.state === "crash-loop") return html`<span class="faint">${RESIDENT_STATE_WORDS[r.state][2]}: none are counted while it is stopped</span>`;
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return html`<span class="faint">not known now</span>`;
  if (!Number.isSafeInteger(r.restarts)) return html`<span class="faint">not known</span>`;
  return html`<b>${r.restarts}</b>${Number.isSafeInteger(r.restartsWithinMinutes) ? ` in ${r.restartsWithinMinutes} minutes` : null}${Number.isSafeInteger(r.restartsMax) ? html` <span class="faint">stops past ${r.restartsMax}</span>` : null}`;
}

/** The rows of a resident's card: its segment, beat and restarts, then its models or forge credential and its partner. */
function cardRows(r, view, unsure) {
  const operator = view.role === "operator";
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const beat = r.state === "unknown" ? html`<span class="faint">not known</span>` : said ? html`<span class="faint">not known now</span>` : r.heartbeatS === null && r.heartbeatAgeMs === null ? html`<span class="faint">${r.heartbeatS === null && operator ? "none declared" : "not reported"}</span>` : html`${r.heartbeatAgeMs === null ? html`<span class="faint">no beat read</span>` : html`<b>${ageText(r.heartbeatAgeMs)}</b> ago`}${Number.isSafeInteger(r.heartbeatS) ? html` <span class="faint">missed after ${ageText(r.heartbeatS * 1000)}</span>` : null}`;
  const rows = [["Segment", segmentWords(r, view, unsure)], ["Heartbeat", beat], ["Restarts", restartsWords(r, view, unsure)]];
  const away = elsewhereWords(r);
  if (away !== null) rows.push(["Lease", away]);
  // Issue #1158: a check that could not read the proxy beside a grant found not holding, each its own line.
  const egress = [egressLostWords(r, view, unsure), egressUnreadWords(r, view, unsure)].filter((w) => w !== null);
  if (egress.length > 0) rows.push(["Egress", html`${egress}`]);
  if (r.side === "model") {
    rows.push(["Models", modelList(r)]);
    if (operator) rows.push(["Keys", html`<span class="rs-v">${list(r.credentials).map((c) => html`<span class="code">${c}</span> `)}<small>${holdSpent(r) ? `not in its container: today's hold is spent, so ${HOLD_SPENT_TEXT}` : "by name, resolved at each container start"}</small></span>`]);
  } else if (r.side === "writer") {
    rows.push(["Forge", operator && r.forge?.profile ? html`<span class="rs-v"><span class="code">${r.forge.profile}</span> on ${r.forge.host}<small>a renewable operator profile</small></span>` : html`<span class="rs-v">a write token on ${r.forge?.host ?? "its forge"}</span>`]);
  }
  if (r.exchange) rows.push(["Exchange", html`with <a href="${residentHref(r.exchange.with)}" class="code">${r.exchange.with}</a>`]);
  return rows;
}

/** One resident as a card: name, state, purpose, where it runs and what it reserves, its rows, its spend, Open and its action. */
function residentCard(r, view, unsure) {
  const held = holdSpent(r);
  const said = residentLastSaid(r, { now: view.now, unknown: unsure });
  const money = r.side === "model" ? html`${spendMeter(r, !said)}${held ? html`<p class="rs-held">${ui.chip(`Hold spent: ${HOLD_SPENT_TEXT}`, { status: "attention", icon: "key" })}</p>` : null}` : html`<p class="rs-m rs-m--none"><span>Spend today</span><span class="faint">none: it calls no model</span></p>`;
  const where = html`<p class="rs-where">${ui.icon("fleet", { size: "sm" })}<b>${r.host ?? "host not known"}</b>${r.venue ? ui.vtag(r.venue) : null}${r.project ? ui.ptag(r.project) : null}<span>${Number.isSafeInteger(r.memMiB) ? gib(r.memMiB) : "memory not known"}, ${Number.isSafeInteger(r.cpuCenti) ? cores(r.cpuCenti) : "CPU not known"}, no job slot</span></p>`;
  return html`<section class="card rs-card${held ? " rs-card--held" : ""}" aria-labelledby="rs-${r.name}"><div class="rs-head"><h2 id="rs-${r.name}" class="code">${r.name}</h2>${stateBadge(r.state, { lastSaid: said })}</div>${r.purpose ? html`<p class="rs-purpose">${r.purpose}</p>` : null}${where}<dl class="rs-rows">${cardRows(r, view, unsure).map(([k, v]) => html`<div class="rs-row"><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>${money}<div class="rs-act">${ui.btn({ kind: "sm", label: "Open", href: residentHref(r.name), icon: "chev-r" })}${residentAction(r, view)}</div></section>`;
}

/** Why there is no list to draw, in one sentence, or null where there is one. */
function noListText(rs, view) {
  if (rs === null) return unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what each resident's worker last said is not known", retry: NEXT_REFRESH_TEXT });
  if (rs.state === "file-unreadable") return "The triggers file could not be read, so which residents it declares is not known.";
  if (rs.state === "file-invalid") return "The triggers file does not load, so which residents it declares is not known here.";
  return null;
}

/** Valkey did not answer every read: each row it could not read is "Not known", said here once. */
export const RESIDENTS_UNKNOWN_TEXT = "Valkey did not answer every read of the residents, so what their workers last said is not known for each one marked Not known, and a lease, a pause or a closed segment may be missing from the others. The next refresh tries again.";
/** No block, or an empty one. */
export const RESIDENTS_NONE_TEXT = "No residents: the triggers file declares none. A resident is written by hand in its residents block (docs/residents.md); the console shows it and never writes it.";

const kpiCard = (title, body) => ui.card({ title, body });

export const residentsTabs = () => fleetTabs("residents");

export function residentsCount(view) {
  const rs = residentsOf(view);
  if (!rs || rs.state !== "read") return kpiCard("Residents", html`${ui.kpi(rs?.state === "none" ? 0 : "?", "residents")}<p class="rs-kp">${noListText(rs, view) ?? "None declared."}</p>`);
  const hosts = [...new Set(rs.rows.map((r) => r.host).filter(Boolean))].sort();
  const side = (s) => rs.rows.filter((r) => r.side === s).length;
  return kpiCard("Residents", html`${ui.kpi(rs.rows.length, hosts.length ? `on ${hosts.join(", ")}` : "residents")}<p class="rs-kp">${side("model")} with model keys, ${side("writer")} with a forge credential${side("none") > 0 ? `, ${side("none")} with neither` : ""}</p>`);
}

export function residentsRunning(view) {
  const rs = residentsOf(view);
  const rows = rs?.state === "read" ? rs.rows : [];
  const live = rows.filter((r) => !residentLastSaid(r, { now: view.now, unknown: rs.unknown }));
  const running = live.filter((r) => r.state === "running").length;
  const spent = rows.filter(holdSpent).length;
  const unknown = rows.filter((r) => r.state === "unknown").length + (rows.length - live.length);
  return kpiCard("Running", html`${ui.kpi(rs?.state === "read" || rs?.state === "none" ? (unknown > 0 ? `at least ${running}` : running) : "?", "now")}<p class="rs-kp">${spent > 0 ? ui.chip(spent === 1 ? `1 hold spent: ${HOLD_SPENT_TEXT}` : `${spent} holds spent: they run without their model keys until 00:00 UTC`, { status: "attention", icon: "key" }) : null}${unknown > 0 ? ui.chip(`${unknown} not known`, { status: "attention" }) : null}</p>`);
}

export function residentsSpend(view) {
  const rs = residentsOf(view);
  // A snapshot that was not read, or a triggers file that was not, says nothing of spend: never "$0.00".
  if (!rs || (rs.state !== "read" && rs.state !== "none")) return kpiCard("Spend today", html`${ui.kpi("?", "not known")}<p class="rs-kp">${noListText(rs, view)}</p>`);
  const models = rs.state === "read" ? rs.rows.filter((r) => r.side === "model") : [];
  if (models.length === 0) return kpiCard("Spend today", html`${ui.kpi("$0.00", "no resident calls a model")}<p class="rs-kp">Only a resident with models holds a day hold.</p>`);
  const holds = models.reduce((n, r) => n + (Number.isSafeInteger(r.spend?.holdMicros) ? r.spend.holdMicros : 0), 0);
  const known = models.map(spendNow).filter((s) => s !== null);
  if (known.length === 0) return kpiCard("Spend today", html`${ui.kpi("?", `of ${usd(holds)} in day holds`)}<p class="rs-kp">No day ledger could be read. The next refresh tries again.</p>`);
  const settled = known.reduce((n, s) => n + s.settled, 0);
  const held = known.reduce((n, s) => n + s.held, 0);
  const floor = known.length < models.length;
  return kpiCard("Spend today", html`${ui.kpi(`${floor ? "at least " : ""}${usd(settled)}`, `settled of ${usd(holds)} in day holds`)}${ui.meter({ value: settled, max: holds || 1, label: `Spend today: ${usd(settled)} settled${held > 0 ? ` and ${usd(held)} held for running segments` : ""}, of ${usd(holds)} in day holds`, hold: 80, height: 8 })}<p class="rs-kp">${floor ? "Not every day ledger could be read. " : ""}${held > 0 ? `${usd(held)} more is held for segments not settled yet. ` : ""}Settled segment by segment; a new hold opens at 00:00 UTC.</p>`);
}

/** What the hosts' workers say their residents reserve (the registry row's `residentMemMiB`, `residentCpuCenti`, `residentCount`). */
export function residentReservations(snapshot) {
  const int = (v) => (typeof v === "string" && /^\d{1,9}$/.test(v) ? Number(v) : Number.isSafeInteger(v) && v >= 0 ? v : null);
  return list(snapshot?.hostBudgets).map((h) => ({ host: h.name, memMiB: int(h.residentMemMiB), cpuCenti: int(h.residentCpuCenti), count: int(h.residentCount) })).filter((h) => h.memMiB !== null && h.cpuCenti !== null && h.count !== null);
}

export function residentsReserved(view) {
  const s = view.data?.snapshot;
  // The registry not read whole (no snapshot, or a fleet read that fell back): what a host reserves is not known.
  if (!Array.isArray(s?.hostBudgets) || s?.queue?.fleetDegraded) return kpiCard("Reserved", html`${ui.kpi("?", "not known")}<p class="rs-kp">The host registry could not be read whole, so what residents reserve is not known.</p>`);
  const published = residentReservations(s);
  if (published.length === 0) return kpiCard("Reserved", html`${ui.kpi("not said", "by any host")}<p class="rs-kp">No host's worker publishes what its residents reserve: a worker of an earlier release says nothing of it.</p>`);
  const hosts = published.filter((h) => h.count > 0);
  if (hosts.length === 0) return kpiCard("Reserved", html`${ui.kpi("0 GiB", "reserved")}<p class="rs-kp">No host's worker says a resident reserves anything from its budget now.</p>`);
  const mem = hosts.reduce((n, h) => n + h.memMiB, 0);
  const cpu = hosts.reduce((n, h) => n + h.cpuCenti, 0);
  return kpiCard(hosts.length === 1 ? `Reserved on ${hosts[0].host}` : "Reserved", html`${ui.kpi(gib(mem), `and ${cores(cpu)}`)}<p class="rs-kp">Taken from ${hosts.length === 1 ? `${hosts[0].host}'s` : "each host's"} budget before any job is admitted. No job slot.</p>`);
}

/** What a viewer is not shown, said once: the operator's facts, and that a feed line's job folder is named by its last part. */
export const RESIDENTS_VIEWER_TEXT = "You see each resident's state, host, segments, heartbeat, restarts and spend, and on its page the job lines its feed copy holds, a job's folder by its last part. Its entry and its own folders, the credentials it holds by name, its egress hosts, the reason codes behind its state and behind each segment's end, its audit rows, and Pause and Resume are for operators.";

export function residentsViewer(view) {
  return view.role === "operator" ? html`` : html`<p class="collapsed">${ui.icon("eye", { size: "sm" })}<b>Viewer.</b> ${RESIDENTS_VIEWER_TEXT}</p>`;
}

/**
 * Each need's line in Needs a look (`residentNeedKinds`' kinds): its tone, glyph and action, and its sentence after the
 * resident's name, from its row and whether the reader is an operator. `reasoned` where the status's reason code is the
 * need's own, which an operator sees beside it; an egress loss's code is the check's word (`why`), an operator's too.
 */
const NEED_LINES = Object.freeze({
  "crash-loop": () => ({ tone: "failed", icon: "failed", said: "stopped in a crash loop: it failed more often than its restart window allows", act: "resume", reasoned: true }),
  refused: () => ({ tone: "refused", icon: "refused", said: "is refused: its entry or its host cannot serve it now", act: "open", reasoned: true }),
  "exit-2": () => ({ tone: "attention", icon: "pause", said: "exited 2, a refusal a restart would not change, and stays stopped until a person resumes it", act: "resume", reasoned: true }),
  // Issue #1157: what it reaches meanwhile, as its card says it (an operator also what failed), and since when.
  "egress-lost": (r, operator) => {
    const lost = r.egressLost;
    const words = operator && typeof lost.why === "string" ? residentEgressLostText(lost) : lost.stayed ? EGRESS_STAYED_TEXT : EGRESS_OFF_TEXT;
    return { tone: "attention", icon: "globe", said: html`runs with its egress grant lost since ${timeHtml(Date.parse(lost.at))}: ${words}`, act: "open", why: operator && typeof lost.why === "string" ? lost.why : null };
  },
  "egress-unread": (r) => ({ tone: "attention", icon: "globe", said: html`runs with its egress grant unconfirmed since ${timeHtml(Date.parse(r.egressUnread.since))}: ${RESIDENT_EGRESS_UNREAD_TEXT}`, act: "open" }),
  twin: (r) => ({ tone: "attention", icon: "fleet", said: `is held under the worker name ${r.elsewhere.host}, which two workers carry, and the one without its lease starts nothing: give each host its own PI_WORKER_NAME`, act: "open" }),
});

/**
 * What needs a look, in order: crash loops, refusals, exits 2, egress lost, egress unconfirmed and shared worker names
 * (issue #1157, `residentNeedKinds`, the rule Overview's Needs you keeps too: an egress fact only from a status that
 * holds at `now`, an unconfirmed grant only once it lasts), kind by kind; questions it asks on its page (issue #1166,
 * from the parked rows, `residentAsks`); then holds spent, of residents that run or are about to; each with its
 * sentence and its one action. `unknown` is the read's own mark (`residentsForRole`'s), so a lease that was not read is
 * not one that is gone; `operator` whether the reader sees what failed.
 */
export function residentNeeds(rows, asks = { read: false, counts: new Map() }, { now = null, unknown = false, operator = false } = {}) {
  const out = [];
  const kinds = new Map(rows.map((r) => [r, residentNeedKinds(r, { unknown }, { now })]));
  for (const kind of RESIDENT_NEED_KINDS) for (const r of rows) if (kinds.get(r).includes(kind)) out.push({ r, kind, ...NEED_LINES[kind](r, operator) });
  for (const r of rows) {
    const n = asks.counts.get(r.name) ?? 0;
    if (n > 0) out.push({ r, tone: "parked", icon: "parked", said: `asks ${n === 1 ? "a question" : `${n} questions`} on its page, which a person answers on the Parked page`, act: "open", question: true });
  }
  // A spent hold is said only of a resident that runs or is about to (`RESIDENT_KEEPING_STATES`: starting, running or
  // restarting), whatever else is named of it: "it runs without its model key until 00:00 UTC" is not true of one whose
  // state is `paused`, `stopped`, `refused`, `crash-loop`, `elsewhere` or `unknown`.
  for (const r of rows) if (holdSpent(r) && RESIDENT_KEEPING_STATES.includes(r.state)) out.push({ r, tone: "attention", icon: "key", said: `spent its day hold: ${HOLD_SPENT_TEXT}`, act: "open", reasoned: true });
  return out;
}

export function residentsNeeds(view) {
  const rs = residentsOf(view);
  const asks = residentAsks(view?.data?.snapshot);
  const needs = rs?.state === "read" ? residentNeeds(rs.rows, asks, { now: view.now, unknown: rs.unknown, operator: view.role === "operator" }) : [];
  const body = needs.length === 0
    ? html`<p class="note">${rs?.state === "read" && !rs.unknown && asks.read ? NEEDS_NONE_TEXT : rs?.state === "read" && !rs.unknown ? NEEDS_NONE_UNASKED_TEXT : rs?.state === "none" ? "Nothing: there are no residents." : "Not known: what each resident's worker last said could not be read."}</p>`
    : html`<ul class="rs-needs">${needs.map((n) => html`<li class="rs-need"><span class="tile tile--sm tone-${n.tone}">${ui.icon(n.icon, { size: "sm" })}</span><div><p><b class="code">${n.r.name}</b> ${n.said}${view.role === "operator" && n.r.reason && n.reasoned === true ? html` <span class="code">${n.r.reason}</span>` : null}${typeof n.why === "string" ? html` <span class="code">${n.why}</span>` : null}</p></div>${n.act === "resume" && canAct(view) ? residentAction(n.r, view) : ui.btn({ kind: "sm", label: "Open", href: residentHref(n.r.name), icon: "chev-r" })}</li>`)}</ul>`;
  return ui.card({ title: "Needs a look", sub: "crash loops first, then refusals, exits 2, egress lost or unconfirmed, shared worker names, questions and holds spent", body });
}

/** Needs a look with nothing in it, every read made: each need it names, so "nothing" says what was looked for. */
export const NEEDS_NONE_TEXT = "Nothing: no resident is in a crash loop, refused, stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, held under a worker name two workers carry, asking a question or running past its hold.";
/** The same where the parked questions could not be read: what was looked for, and that a question is not known. */
export const NEEDS_NONE_UNASKED_TEXT = "No resident is in a crash loop, refused, stopped after an exit 2, running with its egress grant lost or with it unconfirmed for more than a minute, held under a worker name two workers carry or running past its hold; whether one asks a question is not known, since the parked questions could not be read.";

export function residentsList(view) {
  const rs = residentsOf(view);
  const why = noListText(rs, view);
  if (why !== null) return html`<p class="note">${why}</p>`;
  if (rs.state === "none") return ui.empty({ status: "idle", icon: "box", title: "No residents", body: RESIDENTS_NONE_TEXT });
  return html`${rs.unknown ? ui.banner({ status: "attention", title: "Not every read answered", body: RESIDENTS_UNKNOWN_TEXT, sm: true }) : null}<div class="rs-grid">${rs.rows.map((r) => residentCard(r, view, unsureOf(rs, r)))}</div>`;
}

export function residentsStates() {
  const rows = RESIDENT_STATES.map((s) => html`<tr><td data-l="">${stateBadge(s)}</td><td class="wide" data-l="">${RESIDENT_STATE_MEANING[s][0]}</td><td class="act" data-l="">${RESIDENT_STATE_MEANING[s][1]}</td></tr>`);
  return ui.card({ title: "Every state", sub: "what each means, and its one action", flush: true, body: html`<div class="tbl-wrap"><table class="tbl tbl--stack rs-st"><caption class="sr">Every state a resident can show</caption><thead><tr><th scope="col">State</th><th scope="col">What it means</th><th scope="col" class="act">Its one action</th></tr></thead><tbody>${rows}</tbody></table></div>` });
}

// ---- one resident's page -------------------------------------------------------------------------------------------------

/** The page's resident, as the role reads it, or null. */
export function residentOf(view) {
  return residentsOf(view)?.rows?.find((r) => r.name === view.query?.name) ?? null;
}
/** Whether a read that did not answer may have left this page's resident's lease, pause or segments out. */
const pageUnsure = (view, r) => unsureOf(residentsOf(view), r);
const localOf = (view) => view.data?.residentLocal ?? null;
const missing = (view) => html`<p class="note">${residentsOf(view) === null ? unreadText(view, { lead: "The deployment's Valkey could not be read", then: "so what this resident's worker last said is not known", retry: NEXT_REFRESH_TEXT }) : "Not known: Valkey did not answer the read of this resident."}</p>`;

export const residentTabs = () => fleetTabs("resident");

export function residentSegmentKpi(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Segment", body: missing(view) });
  const unsure = pageUnsure(view, r);
  if (r.state === "unknown") return ui.card({ title: "Segment", body: html`${ui.kpi("?", "not known")}<p class="rd-kp">What its worker last said could not be read.</p>` });
  if (residentLastSaid(r, { now: view.now, unknown: unsure })) return ui.card({ title: "Segment", body: html`${ui.kpi("not known", "now")}<p class="rd-kp">Its worker last said ${RESIDENT_STATE_WORDS[r.state][2]} at ${timeHtml(Date.parse(r.at))}. ${LAST_SAID_TEXT}</p>` });
  const started = r.segment ? Date.parse(r.segment.startedAt) : NaN;
  if (r.segment) return ui.card({ title: "Segment", body: html`${ui.kpi(ageText(view.now - started), html`since ${timeHtml(started)}`)}<p class="rd-kp">Segment ${r.segment.number}. It ends at 00:00 UTC at the latest.</p>` });
  return ui.card({ title: "Segment", body: html`${ui.kpi("none", "running")}<p class="rd-kp">${r.state === "no-word" ? `${NO_WORD_TEXT}.` : stateBadge(r.state)}</p>` });
}

export function residentSpendKpi(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Spend today", body: missing(view) });
  if (r.side !== "model") return ui.card({ title: "Spend today", body: html`${ui.kpi("$0.00", "it calls no model")}<p class="rd-kp">Only a resident with models holds a day hold.</p>` });
  const s = spendNow(r);
  const spentLine = holdSpent(r) ? `Spent: ${HOLD_SPENT_TEXT}.` : null;
  if (s === null) return ui.card({ title: "Spend today", body: html`${ui.kpi("?", `of its ${Number.isSafeInteger(r.spend?.holdMicros) ? usd(r.spend.holdMicros) : "day"} hold`)}<p class="rd-kp">Its day ledger could not be read.${spentLine ? ` ${spentLine}` : ""}</p>` });
  const live = !residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) });
  const line = holdLine(r, s, live);
  return ui.card({ title: "Spend today", body: html`${ui.kpi(usd(s.settled), `settled of its ${usd(s.hold)} day hold`)}${ui.meter({ value: s.settled, max: s.hold, label: `Spend today: ${usd(s.settled)} settled${s.held > 0 ? ` and ${heldText(r, s.held, live)}` : ""}, of its ${usd(s.hold)} day hold`, hold: 80, height: 8 })}<p class="rd-kp">${[line, spentLine, `UTC ${r.spend.day}.`].filter(Boolean).join(" ")}</p>` });
}

export function residentBeatKpi(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Heartbeat", body: missing(view) });
  if (r.state === "unknown") return ui.card({ title: "Heartbeat", body: html`${ui.kpi("?", "not known")}<p class="rd-kp">What its worker last said could not be read.</p>` });
  if (residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) })) return ui.card({ title: "Heartbeat", body: html`${ui.kpi("not known", "now")}<p class="rd-kp">${LAST_SAID_TEXT}</p>` });
  const watched = Number.isSafeInteger(r.heartbeatS) ? `Missed after ${ageText(r.heartbeatS * 1000)}, which restarts it.` : "Only its container's own exit is watched.";
  return ui.card({ title: "Heartbeat", body: html`${ui.kpi(r.heartbeatAgeMs === null ? "none" : ageText(r.heartbeatAgeMs), r.heartbeatAgeMs === null ? "read" : "ago")}<p class="rd-kp">${watched}</p>` });
}

export function residentRestartsKpi(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Restarts", body: missing(view) });
  const window = Number.isSafeInteger(r.restartsMax) ? `One more than ${r.restartsMax} within the window stops it as a crash loop.` : "Its window stops it as a crash loop.";
  // A stored pause clears the count, and none is counted while it is stopped: the state is the fact, not a number.
  if (r.state === "paused" || r.state === "crash-loop") return ui.card({ title: "Restarts", body: html`${ui.kpi(RESIDENT_STATE_WORDS[r.state][2], "none counted while stopped")}<p class="rd-kp">${window}</p>` });
  if (r.state === "unknown" || !Number.isSafeInteger(r.restarts) || residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) })) return ui.card({ title: "Restarts", body: html`${ui.kpi("?", "not known")}<p class="rd-kp">Restarts not known. ${window}</p>` });
  return ui.card({ title: "Restarts", body: html`${ui.kpi(r.restarts, Number.isSafeInteger(r.restartsWithinMinutes) ? `in ${r.restartsWithinMinutes} minutes` : "in its window")}<p class="rd-kp">${window}</p>` });
}

/**
 * How a segment settled, in plain words. With a verified exit line it settles per call: what its answered calls cost,
 * plus the bound of each call left unanswered or in flight, that bound part capped at its reservation
 * (`max(C, min(R, C + U + I))`, so never below what its calls cost). At its reservation (`basis` `reservation`) it
 * settled without a line, or with one that could not say; the cause is named only where the summary carries one (a
 * crashed segment's, whose holder was gone).
 */
export function settledWords(s) {
  if (s.reservedMicros === null && s.settledMicros === null) return "No model key: it held no dollars";
  if (s.basis === "reservation") return `At its reservation${s.reason === "crashed" ? ": its holder was gone, so no verified exit line" : ""}`;
  if (s.basis === "per-call") return "Per call: its answered calls, plus each unanswered or in-flight call's pre-call bound, that bound part capped at its reservation";
  return "Not settled yet";
}

const SEGMENT_REASON_WORDS = Object.freeze({ "segment-end": "The day ended", "hold-spent": "Hold spent", restart: "Restarted", "missed-heartbeat": "No beat in time", "crash-loop": "Crash loop", "exit-2": "Exited 2", paused: "Paused", "kill-switch": "The kill switch", "entry-changed": "Its entry changed", "entry-removed": "Its entry was removed", "worker-stop": "Its worker stopped", crashed: "No verified exit line", "credential-expired": "Its forge token ran out" });

/** The segments card's foot: how a segment settles, said once. */
export const SEGMENTS_FOOT_TEXT = "With a verified exit line a segment settles at what its answered calls cost, plus the pre-call bound of each call left unanswered or in flight, that bound part capped at its reservation. Without one, or with one that cannot say what its calls cost, it settles at its reservation. From Valkey, so every host shows them.";

export function residentSegments(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Segments", body: missing(view) });
  const operator = view.role === "operator";
  const money = (m) => (m === null ? html`<span class="faint">none</span>` : usd(m));
  // Why a segment ended is a reason code, an operator's alone (ResidentsViewer's rule): a viewer's table has no such column.
  const rows = list(r.segments).map((s) => [String(s.segment), timeHtml(Date.parse(s.startedAt)), timeHtml(Date.parse(s.endedAt)), ...(operator ? [html`<span class="rd-why">${SEGMENT_REASON_WORDS[s.reason] ?? "Ended"}</span><span class="code rd-code">${s.reason ?? "unknown"}</span>`] : []), money(s.reservedMicros), money(s.settledMicros), html`<span class="rd-how">${settledWords(s)}</span>`]);
  const heads = ["Segment", "Started", "Ended", ...(operator ? ["Why it ended"] : []), { label: "Reserved", num: true }, { label: "Settled", num: true }, "How it settled"];
  const none = pageUnsure(view, r) ? "Not known: Valkey did not answer every read, so a closed segment may be missing." : "No segment has closed in the last 35 days.";
  const table = rows.length === 0 ? html`<p class="note pp-pad">${none}</p>` : ui.tbl({ caption: "Segments, newest first", heads, rows, stack: true });
  return ui.card({ title: "Segments", sub: "one container each, newest first; each reserves before it starts", flush: true, body: html`${table}<p class="rd-foot">${SEGMENTS_FOOT_TEXT}</p>` });
}

/** Where this resident's own files are, when this console is not where they are (`residentFilesHost`). */
function elsewhereText(local, where) {
  const link = html`<a href="${hostHref(where.host)}">${where.host}</a>`;
  if (where.host === local.selfHost) return html`Its ${where.why === "lease" ? "lease is held by" : "status was last written by"} this host's worker, ${where.host}, but the triggers file names ${local.host}: it is moving, so this page reads none of its files here until the two agree. ${link}`;
  if (where.why === "lease") return html`Its lease is held by ${where.host}, not by ${local.host}, the host its entry names: its newest files are on ${where.host}. Open this page on the console there. ${link}`;
  if (where.why === "status") return html`Its worker on ${where.host} wrote its status, not ${local.host}, the host its entry names: its newest files are on ${where.host}. Open this page on the console there. ${link}`;
  return html`These are on ${where.host}, the resident's host: open this page on the console there. ${link}`;
}

/** Why a page shows no file of the resident's, or null where it reads them here: `{ note }` or `{ elsewhere }`. */
function filesOf(view, title, what) {
  if (view.role === "agent") return ui.card({ title, body: html`<p class="note">An agent's page reads no file of a resident's: ${what} is on its own host, for a person's page there.</p>` });
  const local = localOf(view);
  if (local?.block === "unreadable") return ui.card({ title, body: html`<p class="note">Not known: the triggers file could not be read.</p>` });
  if (local?.block === "invalid") return ui.card({ title, body: html`<p class="note">Not known: the triggers file does not load here.</p>` });
  if (!local || local.block !== "read" || !local.known) return ui.card({ title, body: html`<p class="note">Not known: this host's files of the resident could not be read.</p>` });
  const where = residentFilesHost(residentOf(view), local);
  if (!where.here) return ui.card({ title, sub: "read on its own host", body: html`<p class="note">${elsewhereText(local, where)}</p>` });
  return null;
}

/** A feed line's fields as a person reads them: ids and closed codes only, a folder by its last part. */
function feedFields(line) {
  const parts = [];
  if (line.trigger !== null && line.trigger !== undefined) parts.push(`trigger ${line.trigger}`);
  const t = line.target;
  if (t?.repo) parts.push(`target ${t.repo}#${t.number}`);
  else if (t?.folder) parts.push(`folder ${t.folder.split("/").filter(Boolean).at(-1) ?? "/"}`);
  for (const key of ["venue", "attempt", "outcome", "reason", "why", "costMicros", "budgetReservedMicros"]) if (line[key] !== null && line[key] !== undefined) parts.push(`${key} ${line[key]}`);
  return parts.join(", ");
}

export function residentFeed(view) {
  const none = filesOf(view, "Lifecycle feed", "its feed copy");
  if (none !== null) return none;
  const feed = localOf(view).feed;
  if (!feed || feed.lines === null) return ui.card({ title: "Lifecycle feed", body: html`<p class="note">Its feed copy on this host could not be read (${feed?.unreadable ?? "unknown"}).</p>` });
  if (feed.absent) return ui.card({ title: "Lifecycle feed", body: html`<p class="note">Its feed copy was not found on this host: its worker has not made it here.</p>` });
  const rows = feed.lines.map((line) => [line.ts ? timeHtml(Date.parse(line.ts)) : "unknown", html`<span class="code">${line.event}</span>`, line.jobId ? { html: html`<a href="${`/run?id=${encodeURIComponent(line.jobId)}`}">${line.jobId}</a>`, id: true } : line.survivingJobId ?? "none", html`<span class="rd-fields">${feedFields(line)}</span>`]);
  const table = rows.length === 0 ? html`<p class="note pp-pad">Its copy holds no line yet: it reads nothing, or nothing it reads has happened.</p>` : ui.tbl({ caption: "Lifecycle lines in its copy, newest first", heads: ["At", "Event", "Job", "Fields"], rows, stack: true });
  return ui.card({ title: "Lifecycle feed", sub: "ids and closed codes only, newest first", flush: true, body: html`${table}<p class="rd-foot">${ui.icon("info", { size: "sm" })}<span>Mounted read-only at /feed. Each host keeps its own feed, so a job another host admitted is in that host's feed, not in this copy.</span></p>` });
}

export function residentHolds(view) {
  const r = residentOf(view);
  const local = localOf(view);
  if (!r) return ui.card({ title: "What it holds", body: missing(view) });
  const operator = view.role === "operator";
  const unsure = pageUnsure(view, r);
  const paused = r.paused ? [["Paused", html`${residentPauseKindWords(r.paused.kind)}${operator && r.paused.by ? `, by ${r.paused.by}` : ""}, at ${timeHtml(Date.parse(r.paused.at))}`]] : unsure ? [["Paused", "not known"]] : [];
  const rows = [
    ...(operator && local?.image ? [["Image", html`<span class="code">${local.image}</span>`], ["Command", html`<span class="code">${local.command}</span>`]] : []),
    ["Runs on", html`<b>${r.host ?? "not known"}</b> ${r.venue ? ui.vtag(r.venue) : null}<small>no job slot</small>`],
    ["Reserved", html`${Number.isSafeInteger(r.memMiB) ? gib(r.memMiB) : "not known"}, ${Number.isSafeInteger(r.cpuCenti) ? cores(r.cpuCenti) : "not known"}<small>hard limits, under the residents' own slice</small>`],
    ...(r.side === "model" ? [["Models", modelList(r)]] : []),
    ...(operator && r.side === "model" ? [["Keys", html`<span class="rs-v">${list(r.credentials).map((c) => html`<span class="code">${c}</span> `)}</span>`]] : []),
    ...(r.side === "writer" ? [["Forge", operator && r.forge?.profile ? html`<span class="code">${r.forge.profile}</span> on ${r.forge.host}` : `a write token on ${r.forge?.host ?? "its forge"}`]] : []),
    ...(r.exchange ? [["Exchange", html`with <a href="${residentHref(r.exchange.with)}" class="code">${r.exchange.with}</a>`]] : []),
    ["Restarts", Number.isSafeInteger(r.restartsMax) ? `${r.restartsMax} within ${r.restartsWithinMinutes} minutes are allowed; one more stops it` : "not known"],
    ...(r.project ? [["Project", ui.ptag(r.project)]] : []),
    ...paused,
    ["Lease", r.lease ? html`held by ${r.lease.host}, generation ${r.lease.generation}${r.elsewhere ? html`<small>${r.elsewhere.why === "twin" ? TWIN_TEXT(r.elsewhere.host) : `${r.host ? `Not ${r.host}, the worker its entry names: ` : ""}${r.elsewhere.host} keeps it while its own triggers file names it there.`}</small>` : null}` : unsure ? "not known" : "not held"],
  ];
  return ui.card({ title: "What it holds", sub: "from its entry and its worker", body: ui.facts(rows, { cols: 1 }) });
}

export function residentEgress(view) {
  const r = residentOf(view);
  if (!r) return ui.card({ title: "Egress", body: missing(view) });
  // Issue #1152: a grant a check found not holding comes first, since what it may reach is not what its entry says
  // then; issue #1158: a check that could not read the proxy beside it, since no check can say what it reaches then.
  const lost = egressLostWords(r, view, pageUnsure(view, r));
  const unread = egressUnreadWords(r, view, pageUnsure(view, r));
  const facts = [...(lost === null ? [] : [["Its grant", lost]]), ...(unread === null ? [] : [["Its check", unread]])];
  if (view.role !== "operator") return ui.card({ title: "Egress", sub: "what it may reach", body: html`${facts.length === 0 ? null : ui.facts(facts, { cols: 1 })}<p class="note">Its own internal network with the host's proxy, CONNECT to port 443 of its entry's hosts only. Which hosts is for operators.</p>` });
  const hosts = list(r.egress);
  return ui.card({ title: "Egress", sub: "what it may reach", body: ui.facts([...facts, ["Network", html`<span class="code">pi-resident-${r.name}-net</span><small>internal, with the host proxy only</small>`], ["Hosts", hosts.length ? html`<span class="rs-v">${hosts.map((h) => html`<span class="code">${h}</span> `)}<small>CONNECT to port 443 only, and only these</small></span>` : "none: it reaches no outside host"]], { cols: 1 }) });
}

/**
 * Text whose newlines are kept, for the entry's `<pre>`: `html` scrubs a newline inside a value like any control byte, so
 * each line is its own value and the newline between two is the template's own.
 */
const linesHtml = (text) => text.split("\n").map((line, i) => (i === 0 ? html`${line}` : html`\n${line}`));

export function residentEntry(view) {
  const local = localOf(view);
  if (view.role !== "operator") return ui.card({ title: "Its entry", sub: "read-only", body: html`<p class="note">The entry as the triggers file holds it is for operators.</p>` });
  const text = typeof local?.entryText === "string" ? local.entryText : null;
  return ui.card({ title: "Its entry, as reviewed", sub: "read-only", body: html`${text === null ? html`<p class="note">The entry could not be read from the triggers file.</p>` : html`<pre class="code rd-entry">${linesHtml(text)}</pre>`}<p class="rd-entry-n">${ui.icon("shield", { size: "sm" })}<span><b>Only a person changes this, in the triggers file.</b> The console shows it and has no control to change it, and its own writes to the file carry it through untouched. A change to the entry restarts the resident from it.</span></p>` });
}

const AUDIT_ICON = Object.freeze({ start: "play", stop: "cancel", pause: "pause", resume: "play", "egress-reattached": "globe", "egress-lost": "globe", renewal: "key", withdrawal: "key" });

/** Whose rows the resident audit file holds: its worker's, and the CLI's; never the console's. */
export const AUDIT_FOOT_TEXT = "its worker's own rows, and the pauses and resumes made with pi-dispatch resident on that host. A pause or resume made in the console is in the console's audit log, not here: a person's pause shows here as its worker's stop, reason paused.";

export function residentAudit(view) {
  if (view.role !== "operator") return ui.card({ title: "Audit", body: html`<p class="note">A resident's audit rows are for operators.</p>` });
  const none = filesOf(view, "Audit", "its audit file");
  if (none !== null) return none;
  const local = localOf(view);
  const audit = local.audit;
  if (!audit || audit.rows === null) return ui.card({ title: "Audit", body: html`<p class="note">Its audit file on this host could not be read (${audit?.unreadable ?? "unknown"}).</p>` });
  if (audit.absent) return ui.card({ title: "Audit", body: html`<p class="note">The resident audit folder was not found on this host: no worker here has written one.</p>` });
  const detail = (a) => [a.segment ? `segment ${a.segment}` : null, a.kind ? `kind ${a.kind}` : null, a.reason ? `reason ${a.reason}` : null, a.by ? `by ${a.by}` : null, a.generation ? `generation ${a.generation}` : null].filter(Boolean).join(", ");
  const rows = audit.rows.map((a) => [timeHtml(Date.parse(a.at)), html`<span class="rd-act">${ui.icon(AUDIT_ICON[a.event] ?? "info", { size: "sm" })}${a.event}</span>`, detail(a) || "none"]);
  const table = rows.length === 0 ? html`<p class="note pp-pad">No row this month or last.</p>` : ui.tbl({ caption: "Its audit rows, newest first", heads: ["At", "What", "Detail"], rows, stack: true });
  return ui.card({ title: "Audit", sub: "starts, stops, pauses and resumes, newest first", flush: true, body: html`${table}<p class="rd-foot">From ${local.host}'s resident audit file: ${AUDIT_FOOT_TEXT}</p>` });
}

/** The resident page's title end: its state and its one action. */
export function residentTitleEnd(view) {
  const r = residentOf(view);
  return r ? html`${stateBadge(r.state, { lastSaid: residentLastSaid(r, { now: view.now, unknown: pageUnsure(view, r) }) })}${residentAction(r, view, { small: false })}` : null;
}

// ---- the Built pages' additions (issue #1136) ------------------------------------------------------------------------

/** One host row's residents' reservation (`residentReservations`' rule), or null where its worker publishes none. */
function hostReservation(h) {
  return residentReservations({ hostBudgets: [h] })[0] ?? null;
}

/**
 * Host detail's Slots and budget fact for the residents: how many reserve what, already off the budget above before any
 * job is admitted, and that they hold no slot; null for a worker that publishes no reservation (an earlier release).
 */
export function hostResidentsFact(h) {
  const r = hostReservation(h);
  if (r === null) return null;
  if (r.count === 0) return "None: no resident reserves anything from this budget now.";
  return html`<b>${plural(r.count, "resident")}</b> ${r.count === 1 ? "reserves" : "reserve"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, taken off this budget before any job is admitted; ${r.count === 1 ? "it holds" : "they hold"} no job slot. <a href="/fleet/residents">Residents</a>`;
}

/** Fleet's host row line for the residents, only where some reserve something on that host. */
export function hostResidentsLine(h) {
  const r = hostReservation(h);
  if (r === null || r.count === 0) return null;
  return html`<span>Residents: ${r.count} ${r.count === 1 ? "reserves" : "reserve"} ${gib(r.memMiB)} and ${cores(r.cpuCenti)}, outside the slots</span>`;
}

/**
 * Fleet's bar line where the triggers file declares residents: the kill switch covers them (`DES-RESIDENT-SUPERVISOR`,
 * "Stop paths"), and the line names only those it reaches now (`residentsSwitchNote`): Pause the fleet stops the ones
 * that run, and Resume starts again the ones it holds that have no pause of their own.
 */
export function fleetResidentsNote(view) {
  const note = residentsSwitchNote(view?.data?.snapshot?.residents);
  if (note === null) return null;
  const names = (ns) => `${ns.length === 1 ? "resident" : "residents"} ${ns.join(", ")}`;
  const parts = note.unknown
    ? [`The kill switch covers residents too (${note.unknown.join(", ")}): which of them run now could not be read.`]
    : [...(note.stops.length > 0 ? [`The kill switch covers residents too: Pause the fleet stops ${names(note.stops)}, a forge credential withdrawn first.`] : []), ...(note.held.length > 0 ? [`The kill switch holds ${names(note.held)}: Resume starts ${note.held.length === 1 ? "it" : "them"} again.`] : [])];
  return html`<p class="muted">${parts.join(" ")} <a href="/fleet/residents">Residents</a></p>`;
}
