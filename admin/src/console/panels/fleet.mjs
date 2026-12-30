/**
 * Fleet (issue #1714, the WorkFleetCalm card): which machine has room, and what would start what waits? Its Jobs, Locks, Network and
 * Venues are pages of their own beside it; one machine in full is its own page, and each card here leads there.
 *
 * THE PANELS, each `(view) -> SafeHtml`:
 *   - the headline (`fleetHeadline`): how many machines, and how many of their slots are busy;
 *   - `p-wfc-head`, at the head's end: Add a machine, and Pause everything or Resume everything, as they apply;
 *   - `p-wfc-state`: only where the fleet is paused, part paused, not read whole, or served by nobody, and where the fleet itself is
 *     changing: its upgrade with where it is, a machine that is being renamed or retired, and how a retirement of the last day ended;
 *   - `p-wfc-show`: which machines are drawn, in one press: all, what needs a fix, an older release, what has room;
 *   - `p-wfc-machines`: a card a machine: its state in words with the one button that helps, its slots as tiles with the job in each,
 *     its memory and CPU as bars, its labels and release. Past `CARDS_ALL` machines only the first `CARDS_FEW` are cards, what is wrong
 *     first, and the others a line each; past `CARDS_MAX` every one is a line;
 *   - `p-wfc-line`: the first jobs in line and what would start each, and the automations no machine can run;
 *   - `p-wfc-rest`, The rest of it: a line each to what is one press away.
 * AND WHAT IS OPENED BY ITS ADDRESS, on this page: `p-wfc-filter`, by label, venue, state and version, a plain form that works with no
 * script, and `p-wfc-all`, every job in line.
 *
 * Uses the reader's bounded projections alone, never a job's data. A row the registry read did not reach is as it was last seen and
 * its beat, slots and health are not judged (issue #1062); a registry nobody read draws no machine and no zero (issue #962). A
 * VIEWER sees the machines, their counts and the line, and no button, no task's title, no disk's name and no doctor check's words.
 */
import { doctorHostsOf, doctorProblems, doctorStale } from "../../doctor-view.mjs";
import { VENUE_LABEL, listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { tile, wfCard } from "./automation-page.mjs";
import {
  BEAT_FRESH_MS, HOSTS_UNREAD_TEXT, RUN_ID_RE, ageText, beatAgeOf, canAct, clockHtml, doctorAskedLine, hostDescriptionOf, hostOperation, hostsUnread, killSwitchUnreadForms, plural, progressText,
  registryReadInPart, restartNeededOf, rowLastSeen, upgradeAskedLine, upgradeButton, upgradeOfferOf, waitingFloor, waitingPausedUnread,
} from "./common.mjs";
import { act, acts, doctorOf, fleetUnreadText, freeWords, heldByWords, hostHref, itemOf, jobAct, jobTitle, list, machineLine, note, operatorOf, rowSlots, runLink, sharedOnly, stopped, takesJobs, sharedWays, slotJobs, taskOf, venueHref, waitActs, waitHtml, waitIcon, whileJobEnded } from "./fleet-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { pausedCard } from "./jobs.mjs";
import { upgradeLine } from "./fleet-upgrade.mjs";
import { RETIRE_OFF_WORDS } from "../machine-actions.mjs";
import { RETIRE_STEP_WORDS, said } from "./machine-parts.mjs";
import { waitingSentence } from "./overview.mjs";
import { awayRows } from "../away-rows.mjs";
import { hostResidentsLine } from "./residents.mjs";

/** A machines panel with no row: the registry as it was last read, and one read in part whose rows did not answer. */
export const HOSTS_LAST_EMPTY_TEXT = "No machine was registered when the registry was last read.";
export const HOSTS_PART_EMPTY_TEXT = "No machine's row answered in time when the registry was last read, so no machine is shown.";

/** The most machines drawn as cards: past it each is one line, with its slots as squares. */
export const CARDS_MAX = 6;
/** Every machine is a card up to so many, or up to `CARDS_FEW` where the page has something to say above them: the page stays within two screens. */
export const CARDS_ALL = 3;
export const CARDS_FEW = 2;
/** The most slots of a machine that is one of three cards: its tiles stand four in a row, and more rows pass the page's height. */
export const CARDS_TILES = 4;
/** The lines drawn at once; the rest open under them. */
export const LINES_FIRST = 8;
/** The jobs in line the page itself draws, and the most its All draws; the rest are on Jobs. */
export const LINE_FIRST = 4;
export const LINE_MAX = 12;
/** The states of the State filter, each one a machine is in (`machineState`). */
export const MACHINE_STATES = Object.freeze({ healthy: "Healthy", fix: "Needs a fix", held: "Takes no new job", late: "Not beating" });

/** The page's own words, for the ledger and the tests. */
export const FLEET_WORDS = Object.freeze({
  line: "In line, and what would start it",
  all: "Everything in line",
  healthy: "Healthy",
  asLastSeen: "As it was last seen",
  noDoctor: "Doctor has not run on it, so this page cannot say how it is set up.",
  doctorUnread: "The doctor results could not be read, so what doctor found on a machine is not known.",
  noneMatch: "None matches",
  noneMatchSays: "No machine has all of what you chose. Every other one is hidden.",
  none: "No machine is registered",
  noneSays: "Set up starts the first one. A machine shows here as soon as its worker runs.",
  noFigures: "It reports no memory or CPU figures",
  shared: "Takes shared jobs only",
});

const machinesOf = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => h && typeof h.name === "string");
/** The labels a machine publishes (`run.requires` asks for them), sorted. */
export const labelsOf = (h) => list(h?.caps).filter((cap) => typeof cap === "string" && cap.startsWith("l:")).map((cap) => cap.slice(2)).sort();
const venuesOf = (h) => list(h?.backends?.blessed);
const ownQueue = (s, h) => list(s.queueCounts).find((q) => q.queue === `pi-jobs@${h.name}`) ?? null;
const beating = (h) => { const age = beatAgeOf(h); return age !== null && age <= BEAT_FRESH_MS; };

// ---- what is wrong with a machine --------------------------------------------------------------------------------------------

/**
 * Everything that is wrong with one machine, the worst first: `{ kind, word, say, act }`, `word` for its head, `say` the sentence
 * and `act()` its one action or null, `mild` for one that needs no fix. The first leads its card. Not judged from a row as it was last seen but for what that row
 * itself says of its set-up. Doctor's warnings are no problem here: its counts name them.
 */
export function machineProblems(view, h) {
  const s = view.data.snapshot;
  const operator = operatorOf(view);
  const doctor = doctorOf(s, h.name);
  const queue = ownQueue(s, h);
  const age = beatAgeOf(h);
  const last = rowLastSeen(s, h);
  const open = (label, anchor) => ui.btn({ kind: ["sm"], label, href: `${hostHref(h.name)}${anchor}` });
  const queueAct = (action, label, kind, icon) => () => (queue === null ? null : act(view, action, label, [["queue", queue.queue]], { kind, icon }));
  const out = [];
  if (!last && stopped(h)) {
    out.push({ kind: "stopped", word: "Its worker stopped taking jobs", say: h.consumerHealth.state === "failed" ? "It still beats, but takes nothing from its queue. Its worker needs a restart." : "It still beats, but jobs are overdue and it reports no progress on its queue.", act: () => (operator ? open(`Open ${h.name}`, "#p-whc-look") : null) });
  }
  if (!last && !beating(h)) {
    const stale = doctor !== null && doctorStale(doctor) ? ` Its doctor result is ${ageText(doctor.ageMs)} old, so it may no longer describe it.` : "";
    out.push({ kind: "late", word: age === null ? "Its beat is not known" : "Late", say: `${age === null ? `When ${h.name} last beat is not known` : `${h.name} last beat ${ageText(age)} ago`}; a beat is due within a minute.${stale}`, act: queue !== null && queue.paused === false ? queueAct("queue-pause", `Pause ${queue.queue}`, "danger", "pause") : () => null });
  }
  if (!last && h.consumerHealth?.hold) {
    out.push({ kind: "hold", word: "Takes no new job: its disk is nearly full", say: `${operator && typeof h.consumerHealth.hold.text === "string" ? `${h.consumerHealth.hold.text.charAt(0).toUpperCase()}${h.consumerHealth.hold.text.slice(1)}. ` : ""}Running jobs finish. Jobs start again once a look at its disk finds room. No person paused it.`, act: () => (operator ? open(`Open ${h.name}`, "") : null) });
  }
  const failing = doctor === null || doctor.unreadable ? [] : doctorProblems(doctor).filter((c) => c.level === "fail");
  if (failing.length > 0 || (doctor !== null && !doctor.unreadable && Number(doctor.counts?.fail) > 0)) {
    const n = Math.max(failing.length, Number(doctor.counts?.fail) || 0);
    // The first failing check names it, to an operator; its words are doctor's, so a long one stands in the sentence.
    const label = operator && failing.length > 0 && typeof failing[0].label === "string" ? failing[0].label.replace(/[.\s]+$/, "") : null;
    const fix = operator && typeof failing[0]?.fix === "string" ? failing[0].fix : null;
    out.push({ kind: "doctor", word: label !== null && label.length <= 60 ? label : `Doctor: ${n} failing`, say: label !== null && label.length > 60 ? `${label}.${fix === null ? "" : ` ${fix.replace(/[.\s]+$/, "")}.`}` : fix ?? "Its doctor found something that fails.", act: () => (operator ? open("How to fix it", "#p-whc-doctor") : null) });
  }
  const asked = upgradeAskedLine(view, h.name, h, "mc__w");
  const offer = asked === null ? upgradeOfferOf(view, h) : null;
  if (asked !== null) out.push({ kind: "upgrade", word: "Runs an older release", say: null, line: asked, act: () => null });
  else if (offer !== null) {
    const newer = waitsFor(s, h).filter((r) => r.why === "newer-release").length;
    out.push({ kind: "upgrade", word: "Runs an older release", say: newer > 0 ? `${plural(newer, "job")} made by a newer release ${newer === 1 ? "waits" : "wait"} until it is upgraded.` : `It runs pi-dispatch ${offer.from}, older than this console's ${offer.to}.`, act: () => upgradeButton(view, h.name, offer.to, { cls: "mc__v", label: `Upgrade ${h.name}` }) });
  }
  const restart = restartNeededOf(h);
  if (restart.length > 0) out.push({ kind: "restart", word: "Runs with older settings", say: operator ? `Its .env changed since its worker started: ${listed(restart)}.` : "Its settings changed since its worker started.", act: () => (operator ? open("Restart", "#p-whc-look") : null) });
  if (queue !== null && queue.paused) out.push({ kind: "paused", word: "Its own queue is paused", say: "Work meant for it alone waits until you resume it. It still takes shared jobs, unless those are paused too.", act: queueAct("queue-resume", "Resume", "paid", "play") });
  const orphans = last ? [] : list(h.jobs).filter((j) => j.o);
  if (orphans.length > 0) out.push({ kind: "orphan", word: `${plural(orphans.length, "slot")} ${heldByWords(orphans)}`, say: orphans.every(whileJobEnded) ? "Its container was not seen to stop, so the slot stays taken until it is freed." : "Its container was found on the machine with no job behind it, so the slot stays taken until it is freed.", act: () => (operator ? open("Free the slot", "#p-whc-list") : null) });
  // Only this console's own machine, under its setup grant, can be given its name from here (`host-name`).
  if (!last && sharedOnly(h)) {
    out.push({ kind: "name", mild: true, word: FLEET_WORDS.shared, say: "It has no name of its own, so it goes by its computer's: no job is sent to it by name or by label.", act: () => (view.data?.setupGranted === true && s.doctorSelf === h.name ? act(view, "host-name", "Set its name", [["host", h.name]], { icon: "edit" }) : null) });
  }
  // Issue #1311: a relay its jobs wait for, one that was never set up, and a login of a person's own that every GitHub job is handed.
  const relay = last ? null : h.modelRelay ?? null;
  if (relay !== null && ["down", "other"].includes(relay.state) && relay.due) {
    out.push({ kind: "relay", word: "Its model relay does not answer", say: "A job whose model key goes to the relay waits until it does. It never gets the key instead.", act: () => (operator ? ui.btn({ kind: ["sm"], label: "Its settings", href: `${hrefOf("host-settings", { name: h.name })}#p-whsc-f8` }) : null) });
  } else if (relay?.state === "not-set-up" && Object.values(relay.providers).includes("relay")) {
    out.push({ kind: "relay-setup", mild: true, word: "Its jobs hold the model key", say: "The model relay is not set up here. With it, a job gets a token of its own that ends with the job.", act: () => (operator ? ui.btn({ kind: ["sm"], label: "Set it up", href: `${hrefOf("host-settings", { name: h.name })}#p-whsc-f8` }) : null) });
  }
  if (!last && h.githubLogin === "gh" && list(s.triggers?.triggers).some((t) => t?.forge === "github" || t?.github === true)) {
    out.push({ kind: "gh-login", mild: true, word: "Its GitHub jobs hold a person's own login", say: "They get the token of the gh login on this machine, for everything that person can reach, and it goes on after the job. A GitHub App's token is for one repository and ends with the job.", act: () => (operator ? ui.btn({ kind: ["sm"], label: "Use a GitHub App", href: hrefOf("connections") }) : null) });
  }
  const unread = doctor !== null && doctor.unreadable;
  const stale = doctor !== null && !unread && doctorStale(doctor);
  if (s.doctor && !s.doctor.unreachable && !last && (doctor === null || unread || (stale && beating(h)))) {
    out.push({
      kind: "doctor-old", word: doctor === null ? "Doctor has not run" : unread ? "Doctor's result cannot be read" : "Doctor's result is old",
      say: doctor === null ? FLEET_WORDS.noDoctor : unread ? "A worker of another version may have written it." : `It is ${ageText(doctor.ageMs)} old, more than two of its runs, so it may no longer describe the machine.`,
      line: operator ? doctorAskedLine(view, h.name, doctor?.at ?? null) : null,
      act: (how) => hostOperation(view, { ...how, action: "host-doctor", host: h.name, label: "Run doctor", icon: "rerun", argv: ["pi-dispatch", "doctor"], cls: "mc__v" }),
    });
  }
  return out;
}

/** The one state the filter and the card's tone take a machine for, or null for one that is not judged. */
export function machineState(view, h, problems = machineProblems(view, h)) {
  const s = view.data.snapshot;
  if (rowLastSeen(s, h)) return null;
  if (!beating(h)) return "late";
  if (!takesJobs(s, h)) return "held";
  return problems.some((p) => p.mild !== true) ? "fix" : "healthy";
}

/** The waiting jobs that wait for one machine: in its own queue, or put off by it. */
export const waitsFor = (s, h) => list(s?.waiting?.rows).filter((r) => r.queue === `pi-jobs@${h.name}` || r.host === h.name);

// ---- the filters -------------------------------------------------------------------------------------------------------------

const FILTERS = Object.freeze({
  label: { words: "Label", of: (_v, h) => labelsOf(h) },
  venue: { words: VENUE_LABEL, of: (_v, h) => venuesOf(h) },
  state: { words: "State", of: (v, h) => [machineState(v, h)] },
  version: { words: "Version", of: (_v, h) => (typeof h.version === "string" ? [h.version] : []) },
});
const chosen = (view) => Object.keys(FILTERS).filter((key) => typeof view.query?.[key] === "string" && view.query[key] !== "");
const shown = (view) => machinesOf(view).filter((h) => (!Object.hasOwn(SHOWS, view.query?.show ?? "") || SHOWN_BY[view.query.show](view, h)) && chosen(view).every((key) => FILTERS[key].of(view, h).includes(view.query[key])));

/** Which machines the page draws in one press (`?show=`), each by what it counts; every other filter stands in More filters. */
export const SHOWS = Object.freeze({ fix: "Needs a fix", older: "Older release", room: "Has room" });
const SHOWN_BY = Object.freeze({
  fix: (view, h) => machineProblems(view, h).some((p) => p.mild !== true),
  older: (view, h) => machineProblems(view, h).some((p) => p.kind === "upgrade"),
  room: (view, h) => rowSlots(view.data.snapshot, h).free > 0 && takesJobs(view.data.snapshot, h),
});

/** `p-wfc-show`: All, and each of `SHOWS` that has a machine, as links with their counts; then More filters, which says how many are set. */
export function fleetShow(view) {
  const all = view.data?.snapshot && !hostsUnread(view.data.snapshot) ? machinesOf(view) : [];
  if (all.length === 0) return null;
  const at = Object.hasOwn(SHOWS, view.query?.show ?? "") ? view.query.show : null;
  const chip = (words, href, on) => html`<a class="chip${on ? " chip--on" : ""}" href="${href}"${on ? html` aria-current="page"` : null}>${words}</a>`;
  const set = chosen(view).length;
  const chips = Object.entries(SHOWS).map(([key, words]) => [key, words, all.filter((h) => SHOWN_BY[key](view, h)).length]).filter(([key, , n]) => n > 0 || key === at);
  return html`<div class="flt"><nav class="gl-pick" aria-label="Show">${chip(`All ${all.length}`, hrefOf("fleet"), at === null && set === 0)}${chips.map(([key, words, n]) => chip(`${words} ${n}`, hrefOf("fleet", { show: key }), key === at))}</nav>${ui.btn({ kind: ["ghost", "sm"], icon: "chev-r", label: set === 0 ? "More filters" : `${plural(set, "filter")} set`, href: "#p-wfc-filter" })}</div>`;
}

export function fleetFilter(view) {
  const all = view.data?.snapshot ? machinesOf(view) : [];
  if (all.length === 0) return null;
  const optionsOf = (key) => (key === "state" ? Object.entries(MACHINE_STATES).map(([value, label]) => ({ value, label }))
    // A choice no machine holds any more stays in its list, so the form says what the page is filtered by.
    : [...new Set([...all.flatMap((h) => FILTERS[key].of(view, h)), ...(view.query?.[key] ? [view.query[key]] : [])])].sort().map((value) => ({ value, label: value })));
  return wfCard({ title: "More filters", body: html`<form class="wf-tools__f mc-fs" method="get" action="${hrefOf("fleet")}" aria-label="Which machines">${Object.entries(FILTERS).map(([key, f]) => html`<label class="mc-f"><span>${f.words}</span>${ui.select({ id: `wf-${key}`, name: key, value: view.query?.[key] ?? "", options: [{ value: "", label: "Any" }, ...optionsOf(key)] })}</label>`)}${ui.btn({ type: "submit", kind: ["sm"], label: "Show" })}${chosen(view).length > 0 ? ui.btn({ kind: ["ghost", "sm"], label: "Clear", href: hrefOf("fleet") }) : null}<span class="muted">${shown(view).length} of ${plural(all.length, "machine")}</span></form>` });
}

// ---- the machines --------------------------------------------------------------------------------------------------------------

/** One budget of a machine as a bar, or in words where its use was not read, it is off or it is not readable; null for one it does not report. */
export function budgetRow(h, label, budgetKey, usedKey, divisor, units, small = null) {
  const say = (words) => html`<p class="mc-w">${label}: ${words}</p>`;
  if (h[budgetKey] === "off") return say("no budget is set");
  if (h[budgetKey] === null || h[budgetKey] === undefined || h[budgetKey] === "") return null;
  const budget = Number(h[budgetKey]);
  if (!Number.isFinite(budget)) return say("its budget is not readable");
  if (budget <= 0) return null;
  const round = (n) => Math.round((n / divisor) * 10) / 10;
  const of = `${round(budget)} ${units === "cores" && round(budget) === 1 ? "core" : units}`;
  const raw = h[usedKey];
  if (raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw))) return say(`its use was not read, of ${of}`);
  const used = Number(raw);
  return html`<div class="meterrow"><span class="meterrow__l">${label}${small === null ? null : html`<small>${small}</small>`}</span>${ui.meter({ value: used, max: budget, label, status: used >= budget ? "failed" : used >= budget * 0.8 ? "attention" : "ok" })}<span class="meterrow__v">${round(used)} <span>/ ${of}</span></span></div>`;
}

/** The most slots drawn as tiles; a machine with more says the rest in one. */
const TILES_MAX = 8;
/** A machine's slots as tiles, each with the job in it (`slotJobs`), or why they are not known. `doing`: and what that job does now, on the machine's own page (issue #1715). */
export function slotTiles(view, h, sl, { doing = false } = {}) {
  if (sl.unknown !== null || sl.total === null) return html`<p class="mc-w">${freeWords(sl)}${Number(h.jobsMore) > 0 ? `: ${list(h.jobs).length + Number(h.jobsMore)} jobs run on it` : ""}.</p>`;
  const s = view.data.snapshot;
  const takes = takesJobs(s, h);
  const all = slotJobs(s, h, sl.total);
  const since = (at) => (Number.isFinite(at) && at > 0 && view.now >= at ? ageText(view.now - at) : null);
  const li = (kind, body) => html`<li class="mslot__s--${kind}">${body}</li>`;
  const tile_ = (slot) => {
    if (slot.kind === "free") return li("free", html`<span class="mslot__f"><small>free</small><b>${takes ? "Room for one job" : "Takes no job now"}</b></span>`);
    const age = since(slot.kind === "held" ? Number(slot.job.at) : slot.row?.startedAt);
    if (slot.kind === "held") return li("held", html`<a href="${hostHref(h.name)}#p-whc-list"><small>held${age === null ? "" : `, ${age}`}</small><b>${whileJobEnded(slot.job) ? "A job that ended" : "A leftover container"}</b></a>`);
    const id = slot.row?.jobId ?? slot.job.id;
    const p = doing ? slot.row?.progress ?? null : null;
    const now = p === null || p.absent === true ? "-" : progressText(p, view.now);
    return li("run", html`<a href="${RUN_ID_RE.test(String(id)) && slot.row !== null ? hrefOf("run", { id }) : `${hostHref(h.name)}#p-whc-list`}"><small>${slot.row === null ? null : ptagHtml(slot.row.project, s)}${age ?? "at work"}</small><b>${slot.row === null ? "A job this page could not name" : jobTitle(view, slot.row)}</b>${now === "-" ? null : html`<span>${now}</span>`}</a>`);
  };
  const first = all.length > TILES_MAX ? all.slice(0, TILES_MAX - 1) : all;
  const rest = all.length - first.length;
  return html`<ul class="mslot">${first.map(tile_)}${rest === 0 ? null : li("free", html`<a href="${hostHref(h.name)}#p-whc-list"><small>${takes || sl.free === 0 ? `${String(sl.free)} free in all` : "takes no job now"}</small><b>${plural(rest, "more slot")}</b></a>`)}</ul>`;
}

function machineCard(view, h, sl, problems) {
  const s = view.data.snapshot;
  const [lead] = problems;
  // A machine as it was last seen is headed by that, so what is wrong with it stands under it, with its button.
  const rest = rowLastSeen(s, h) ? problems : problems.slice(1);
  const description = hostDescriptionOf(view, h.name);
  const venues = venuesOf(h).map((name) => html`<a class="link" href="${venueHref(name)}">${name}</a>`);
  const budgets = [budgetRow(h, "Memory", "budgetMemMiB", "usedMemMiB", 1024, "GiB"), budgetRow(h, "CPU", "budgetCpuCenti", "usedCpuCenti", 100, "cores")].filter((x) => x !== null);
  const head = rowLastSeen(s, h) ? { tone: "idle", word: FLEET_WORDS.asLastSeen } : lead === undefined ? { tone: "ok", word: FLEET_WORDS.healthy } : { tone: lead.mild === true ? "idle" : lead.kind === "stopped" || lead.kind === "doctor" ? "failed" : "attention", word: lead.word };
  const what = [...(description === null ? [] : [description]), ...venues, hostResidentsLine(h, view)].filter((x) => x !== null && x !== undefined);
  return html`<section class="wf-card mc"><div class="wf-card__h"><h2><a href="${hostHref(h.name)}">${h.name}</a></h2><span class="mc-s tone-${head.tone}">${head.word}</span><span class="mc-a">${lead?.act({ short: true }) ?? null}</span></div><p class="mc-w">${what.map((x, i) => html`${i > 0 ? ", " : null}${x}`)}</p>${lead?.line ?? null}${rest.length === 0 ? null : html`<p class="mc-w">Also: ${rest.map((p, i) => html`${i > 0 ? "; " : null}${p.word}`)}.</p>`}${slotTiles(view, h, sl)}${budgets.length === 0 ? null : html`<div class="mc-m">${budgets}</div>`}<p class="mc-l">${labelsOf(h).map((l) => html`<span>${l}</span>`)}${typeof h.version === "string" ? html`<span>${h.version}</span>` : null}</p></section>`;
}

export function fleetMachines(view) {
  const s = view.data?.snapshot;
  if (!s) return wfCard({ title: "Machines", body: note(fleetUnreadText(view)) });
  const all = machinesOf(view);
  if (hostsUnread(s)) return wfCard({ title: "Machines", body: note(HOSTS_UNREAD_TEXT) });
  if (all.length === 0) {
    if (s.queue?.fleetDegraded) return wfCard({ title: "Machines", body: note(registryReadInPart(s) ? HOSTS_PART_EMPTY_TEXT : HOSTS_LAST_EMPTY_TEXT) });
    const away = awayRows(s);
    if (away.length > 0) return wfCard({ title: "Machines", body: ui.lineList(away.map((row) => ({ mark: ui.mark("fix"), title: row.name, small: html`No sign of it since ${clockHtml(row.at, view.now)}`, href: hostHref(row.name) }))) });
    return tile(FLEET_WORDS.none, FLEET_WORDS.noneSays, ui.mark(), canAct(view) ? acts([ui.btn({ kind: ["sm"], label: "Set up", href: hrefOf("setup") })]) : null);
  }
  const rows = shown(view);
  if (rows.length === 0) return tile(FLEET_WORDS.noneMatch, FLEET_WORDS.noneMatchSays, ui.mark(), acts([ui.btn({ kind: ["ghost", "sm"], label: "Clear", href: hrefOf("fleet") })]));
  // Doctor's results of more machines than the reader takes are counted, never left out unsaid.
  const more = Number(s.doctor?.more ?? 0);
  const judged = rows.map((h) => ({ h, sl: rowSlots(s, h), problems: machineProblems(view, h) }));
  const rank = ({ problems }) => (problems.some((p) => p.mild !== true) ? 0 : 1);
  // Three cards stand in two rows, which leaves no room for a card above them, nor for a tile for each of many slots.
  const roomy = String(fleetState(view) ?? "") === "" && judged.every(({ sl }) => (sl.total ?? 0) <= CARDS_TILES);
  const every = rows.length <= (roomy ? CARDS_ALL : CARDS_FEW);
  const sorted = every ? judged : [...judged].sort((a, b) => rank(a) - rank(b) || a.h.name.localeCompare(b.h.name));
  const cards = every ? sorted : rows.length <= CARDS_MAX ? sorted.slice(0, CARDS_FEW) : [];
  const lines = sorted.slice(cards.length);
  const rowsOf = (some) => html`<ul class="mrow">${some.map(({ h, sl, problems }) => machineLine(h.name, sl, { wrong: rank({ problems }) === 0, takes: takesJobs(s, h), href: hostHref(h.name) }))}</ul>`;
  const later = lines.slice(LINES_FIRST);
  const body = html`${cards.length === 0 ? null : html`<div class="mcl" data-slot-above>${cards.map(({ h, sl, problems }) => machineCard(view, h, sl, problems))}</div>`}${lines.length === 0 ? null : wfCard({ title: cards.length === 0 ? "Machines" : "The others", body: html`${rowsOf(lines.slice(0, LINES_FIRST))}${later.length === 0 ? null : html`<details class="mrow-more" data-live-fold><summary class="cl-more">${later.length} more</summary>${rowsOf(later)}</details>`}` })}`;
  const gone = doctorHostsOf(s).map((r) => r.name).filter((name) => !all.some((h) => h.name === name));
  return html`${!s.doctor || s.doctor.unreachable ? note(FLEET_WORDS.doctorUnread) : null}${body}${more > 0 ? note(`${plural(more, "more doctor result")} ${more === 1 ? "is" : "are"} published and not read here.`) : null}${gone.length > 0 ? note(`Doctor results are kept for ${listed(gone)}, which ${gone.length === 1 ? "is" : "are"} not registered now.`) : null}`;
}

// ---- in line -------------------------------------------------------------------------------------------------------------------

/**
 * The automations that ask for labels no one live machine holds all of (issue #1321): each job of one is refused as it starts
 * (`host-requirement-unmet`), so none of them stands in line and nothing else on this page would say so. Only over machines that
 * were all read: a machine not read may hold them.
 */
export function unmetRequirements(s) {
  const hosts = list(s.hostBudgets);
  if (s.queue?.fleetDegraded || hosts.length === 0) return [];
  return list(s.triggers?.triggers).filter((t) => t && t.off !== true && Number.isSafeInteger(t.index) && list(t.requires).length > 0).flatMap((t) => {
    // A machine that publishes no labels may hold any of them (an older worker), so nothing is said of it.
    if (hosts.some((h) => h.capsSeen === false || t.requires.every((l) => labelsOf(h).includes(l)))) return [];
    const nowhere = t.requires.filter((l) => !hosts.some((h) => labelsOf(h).includes(l)));
    return [{ index: t.index, name: typeof t.name === "string" && t.name !== "" ? t.name : t.id ?? `row ${t.index + 1}`, project: t.project ?? null, requires: t.requires, nowhere }];
  });
}

/** Each automation no machine can run, as a line with what it asks for. */
function unmetRows(view, s) {
  const unmet = unmetRequirements(s);
  return unmet.map((t) => {
    const labels = (names) => `the ${names.length === 1 ? "label" : "labels"} ${listed(names)}`;
    return html`<li class="wl2">${ui.mark("fix")}<span><span class="setr__t"><b><a class="link" href="${hrefOf("trigger", { index: t.index })}">${t.name}</a></b>${ptagHtml(t.project, s)}</span><small>No machine can run it: it asks for ${labels(t.requires)}, and ${t.nowhere.length === 0 ? "no one machine has all of them" : `no machine has ${t.nowhere.length < t.requires.length ? listed(t.nowhere) : t.nowhere.length === 1 ? "it" : "any of them"}`}. Each of its jobs ends before it starts (host-requirement-unmet), nothing spent.</small></span>${acts([canAct(view) ? ui.btn({ kind: ["ghost", "sm"], label: "Change what it asks", href: hrefOf("trigger-edit", { index: t.index }) }) : null])}</li>`;
  });
}

/**
 * `p-wfc-line`: the first `LINE_FIRST` jobs in line, what would start each, and its one button; before them the automations no machine
 * can run, since no wait ends for those. "3 more" opens every one, and each count of a line that was cut is a floor.
 */
export function fleetLine(view) {
  const s = view.data?.snapshot;
  if (!s) return wfCard({ title: FLEET_WORDS.line, body: note(fleetUnreadText(view)) });
  const none = unmetRows(view, s);
  const w = s.waiting;
  const unmet = none.length === 0 ? null : html`<ul class="wl2s">${none}</ul>`;
  if (!w || w.unreachable || !Array.isArray(w.rows)) return wfCard({ title: FLEET_WORDS.line, sub: "not read", body: html`${unmet}${note("The waiting jobs could not be read.")}` });
  const held = new Set(list(s.held?.rows).map((r) => r.jobId));
  const rows = w.rows.slice(0, LINE_FIRST).map((r) => {
    const own = held.has(r.jobId) ? { ...r, attemptsMade: null } : r;
    const [first] = [...waitActs(view, own), held.has(r.jobId) ? jobAct(view, "cancel-held", "Cancel", r, { kind: "ghost" }) : null].filter((x) => x !== null && x !== undefined);
    return { mark: waitIcon(view, r), title: html`${r.project ? html`${ptagHtml(r.project, s)} ` : null}${jobTitle(view, r)}`, small: waitingSentence(r), href: typeof r.jobId === "string" && RUN_ID_RE.test(r.jobId) ? hrefOf("run", { id: r.jobId }) : null, button: first ?? null };
  });
  const floor = waitingFloor(w);
  const unread = waitingPausedUnread(w);
  const more = w.rows.length - rows.length;
  return wfCard({
    title: FLEET_WORDS.line, sub: `${floor === null ? "" : "at least "}${plural(w.rows.length, "job")}`,
    body: html`${unmet}${rows.length > 0 ? ui.lineList(rows, { say: true, above: true }) : none.length > 0 ? null : note(floor === null ? "Nothing waits." : "None was read.")}${more > 0 ? html`<a class="cl-more" href="#p-wfc-all">${more} more</a>` : null}${floor === null ? null : note(floor.text)}${unread === null ? null : note(unread.text)}`,
  });
}

/** `p-wfc-all`, behind "3 more": every job in line, up to `LINE_MAX`, in its full words with every button. */
export function fleetAll(view) {
  const s = view.data?.snapshot;
  const end = html`<a class="link" href="${hrefOf("jobs")}">Every job</a>`;
  if (!s) return wfCard({ title: FLEET_WORDS.all, body: note(fleetUnreadText(view)) });
  const none = unmetRows(view, s);
  const w = s.waiting;
  if (!w || w.unreachable || !Array.isArray(w.rows)) return wfCard({ title: FLEET_WORDS.all, sub: "not read", end, body: html`${note("The waiting jobs could not be read.")}${none.length > 0 ? html`<ul class="wl2s">${none}</ul>` : null}` });
  const held = new Set(list(s.held?.rows).map((r) => r.jobId));
  const rows = w.rows.slice(0, LINE_MAX).map((r) => {
    const own = held.has(r.jobId) ? { ...r, attemptsMade: null } : r;
    return html`<li class="wl2">${waitIcon(view, r)}<span><span class="setr__t"><b>${itemOf(r) === null && typeof r.target !== "string" ? runLink(r.jobId) : taskOf(view, r)}</b>${ptagHtml(r.project, s)}</span><small>${waitHtml(view, r)}.</small></span>${acts([...waitActs(view, own), held.has(r.jobId) ? jobAct(view, "cancel-held", "Cancel", r, { kind: "ghost", icon: "cancel" }) : null])}</li>`;
  });
  const floor = waitingFloor(w);
  const unread = waitingPausedUnread(w);
  return wfCard({
    title: FLEET_WORDS.all, sub: `${floor === null ? "" : "at least "}${w.rows.length}`, end,
    body: html`${rows.length + none.length > 0 ? html`<ul class="wl2s" data-slot-above>${rows}${none}</ul>` : note(floor === null ? "Nothing waits." : "None was read.")}${w.rows.length > LINE_MAX ? note(html`${w.rows.length - LINE_MAX} more on <a class="link" href="${hrefOf("jobs")}#p-wjc-hall">Jobs</a>.`) : null}${floor === null ? null : note(floor.text)}${unread === null ? null : note(unread.text)}`,
  });
}

// ---- the rest of it ------------------------------------------------------------------------------------------------------------

/** `p-wfc-rest`: a line each to what is one press away. The disk that is nearly full is a problem on its machine's card, so its line has no number. */
export function fleetRest(view) {
  const s = view.data?.snapshot;
  const shared = sharedWays(view);
  const hosts = s ? machinesOf(view) : [];
  const older = hosts.filter((h) => upgradeOfferOf(view, h) !== null).length;
  const first = hosts.find((h) => h.consumerHealth?.hold) ?? hosts[0] ?? null;
  return wfCard({ title: ui.REST_TITLE, body: ui.ways([
    shared.network,
    first === null ? null : { icon: "layers", title: "Disk", small: hosts.length === 1 ? null : "on each machine's page", href: hrefOf("host-disk", { name: first.name }) },
    shared.locks, shared.sandboxes,
    { icon: "beat", title: "The last 7 days", small: "how long jobs waited for a slot", href: hrefOf("insights-capacity") },
    operatorOf(view) ? { icon: "rerun", title: "Upgrade all", small: older === 0 ? null : `${plural(older, "machine")} on an older release`, href: hrefOf("upgrade") } : null,
  ]) });
}

// ---- the head and the state line -----------------------------------------------------------------------------------------------

/**
 * What changes the fleet itself (issue #1361), a line each: its upgrade, a machine that is being renamed or retired, and how each
 * retirement of the last day ended. An unread answer is a line of its own where a person could act on it, never silence. A viewer reads
 * that it happens and how it ended, never who asked.
 */
function changesOf(view) {
  const operator = operatorOf(view);
  const lines = [];
  const upgrade = view.data?.fleetUpgrade ?? null;
  const line = upgrade === null ? null : upgradeLine(view, upgrade);
  const open = (page, label, query = {}) => (operator ? html` <a class="link" href="${hrefOf(page, query)}">${label}</a>` : null);
  if (line !== null) lines.push(said(line.fix ? ui.mark("fix") : null, line.title, [html`${line.at}. ${line.text}${open("upgrade", "Each step")}`]));
  if (operator && upgrade?.unreadable) lines.push(said(ui.mark("fix"), "A newer console upgrades this fleet", ["This one cannot read how far it is. Use that console."]));
  const changes = view.data?.changes ?? null;
  if (operator && (changes?.unread || upgrade?.unread)) lines.push(said(ui.mark("fix"), "Part of this was not read", [`Whether ${changes?.unread ? "a machine is being renamed or retired" : "an upgrade is open"} is not known just now.`]));
  for (const { host, op } of list(changes?.changing)) lines.push(said(null, `${host} is ${op === "rename" ? "being renamed" : "leaving the fleet"}`, [html`${op === "rename" ? "It comes back under its new name once its worker has started again." : "It finishes its jobs first."}${open("host-retire", "How far it is", { name: host })}`]));
  for (const r of list(changes?.ended)) {
    const live = machinesOf(view).some((h) => h.name === r.host);
    // One that is here again after it left was added again: its row says all.
    if (live && r.off === undefined) continue;
    const failed = r.steps.filter((s) => s.state === "failed").map((s) => RETIRE_STEP_WORDS[s.step] ?? s.step);
    const [mark, title, text] = r.off !== undefined ? ["fix", `${r.host} did not retire`, RETIRE_OFF_WORDS[r.off]]
      : r.done && failed.length === 0 ? ["ready", `${r.host} retired`, r.from === "console" ? "Its queue and its name are gone. Its services are still on that machine." : "Its worker, its queue and its name are gone from the fleet."]
        : r.done ? ["fix", `${r.host} retired, and something is left on it`, `Not taken down: ${listed(failed)}.`] : ["fix", `${r.host} did not finish retiring`, r.from === "console" ? "Part of what carries its name is still in Valkey. Retire it again from its page." : "Something stopped it half way. Its page says how to end it."];
    lines.push(said(ui.mark(mark), title, [html`${text}${open("host-retire", "Its page", { name: r.host })}`]));
  }
  return lines.length === 0 ? null : wfCard({ title: "Changes to the fleet", body: html`<ul class="wf-next">${lines}</ul>` });
}

/** The line under the title: "3 machines, 5 of 9 slots busy." */
export function fleetHeadline(view) {
  const s = view.data?.snapshot;
  if (!s || hostsUnread(s)) return "How many machines there are is not known.";
  const hosts = machinesOf(view);
  if (hosts.length === 0) return s.queue?.fleetDegraded ? "How many machines there are is not known." : awayRows(s).length > 0 ? "No machine answers." : "No machine yet.";
  const slots = hosts.map((h) => rowSlots(s, h));
  const used = slots.reduce((n, sl) => n + sl.run + sl.hold, 0);
  const total = slots.every((sl) => sl.unknown === null && sl.total !== null) ? slots.reduce((n, sl) => n + sl.total, 0) : null;
  return `${registryReadInPart(s) ? "At least " : ""}${plural(hosts.length, "machine")}, ${total === null ? "and not every slot is known" : `${used} of ${plural(total, "slot")} busy`}.`;
}

/** Whether anything is off for the whole fleet, in one card, over what changes the fleet itself; nothing where neither is. */
export function fleetState(view) {
  const changes = changesOf(view);
  const off = pausedCard(view);
  return changes === null ? off : off === null ? changes : html`<div class="wf-stack">${off}${changes}</div>`;
}
