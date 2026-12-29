/**
 * Fleet (issue #1361, the WorkFleet card): the machines pi runs on, and what waits for one. Its Jobs, Locks and Venues are pages of
 * their own beside it; one machine in full is its own page, and each card here leads there.
 *
 * THE PANELS, each `(view) -> SafeHtml`:
 *   - `p-wf-head`, in the page's head: Add a machine, Upgrade, and Pause everything, Resume everything, as they apply;
 *   - `p-wf-state`: only where the fleet is paused, part paused, not read whole, or served by nobody, and where the fleet itself is
 *     changing: its upgrade with where it is, a machine that is being renamed or retired, and how a retirement of the last day ended;
 *   - `p-wf-filter`: which machines are drawn, by label, venue, state and version, a plain form that works with no script;
 *   - `p-wf-machines`: a card a machine: its slots, memory, CPU, labels, version, doctor's counts and what waits for it, then the one
 *     problem that leads (`machineProblem`) with its one action; what else is wrong is named beside it, never hidden;
 *   - `p-wf-line`: each job in line and what would start it, and the automations no machine can run.
 *
 * Uses the reader's bounded projections alone, never a job's data. A row the registry read did not reach is as it was last seen and
 * its beat, slots and health are not judged (issue #1062); a registry nobody read draws no machine and no zero (issue #962). A
 * VIEWER sees the machines, their counts and the line, and no button, no disk's name, no doctor check's words, only its counts.
 */
import { doctorCountsText, doctorHostsOf, doctorProblems, doctorStale } from "../../doctor-view.mjs";
import { VENUE_LABEL, listed } from "../../words.mjs";
import { hrefOf } from "../addresses.mjs";
import { html } from "../html.mjs";
import * as ui from "../kit.mjs";
import { tile, wfCard } from "./automation-page.mjs";
import {
  BEAT_FRESH_MS, HOSTS_UNREAD_TEXT, ageText, beatAgeOf, canAct, doctorAskedLine, hostDescriptionOf, hostOperation, hostsUnread, killSwitchUnreadForms, plural,
  registryReadInPart, restartNeededOf, rowLastSeen, upgradeAskedLine, upgradeButton, upgradeOfferOf, waitingFloor, waitingPausedUnread,
} from "./common.mjs";
import { act, acts, doctorOf, fleetUnreadText, heldByWords, hostHref, itemOf, jobAct, list, note, operatorOf, runLink, taskOf, venueHref, waitActs, waitHtml, waitIcon, whileJobEnded } from "./fleet-parts.mjs";
import { ptagHtml } from "./frame.mjs";
import { fleetTrouble, pauseState, twoValkeys } from "./jobs.mjs";
import { upgradeLine } from "./fleet-upgrade.mjs";
import { RETIRE_OFF_WORDS } from "../machine-actions.mjs";
import { RETIRE_STEP_WORDS, said } from "./machine-parts.mjs";
import { hostResidentsLine } from "./residents.mjs";

/** A machines panel with no row: the registry as it was last read, and one read in part whose rows did not answer. */
export const HOSTS_LAST_EMPTY_TEXT = "No machine was registered when the registry was last read.";
export const HOSTS_PART_EMPTY_TEXT = "No machine's row answered in time when the registry was last read, so no machine is shown.";

/** The most jobs in line the page draws; the rest are on Jobs. */
export const LINE_MAX = 12;
/** The states of the State filter, each one a machine is in (`machineState`). */
export const MACHINE_STATES = Object.freeze({ healthy: "Healthy", fix: "Needs a fix", held: "Takes no new job", late: "Not beating" });

/** The page's own words, for the ledger and the tests. */
export const FLEET_WORDS = Object.freeze({
  description: "The machines pi runs on, and what waits for one",
  line: "In line, and what would start each",
  healthy: "Healthy",
  asLastSeen: "As it was last seen",
  noDoctor: "Doctor has not run on it, so this page cannot say how it is set up.",
  doctorUnread: "The doctor results could not be read, so what doctor found on a machine is not known.",
  noneMatch: "None matches",
  noneMatchSays: "No machine has all of what you chose. Every other one is hidden.",
  none: "No machine is registered",
  noneSays: "Set up starts the first one. A machine shows here as soon as its worker runs.",
  noFigures: "It reports no memory or CPU figures",
  slotsUnknown: "How many slots are free is not known",
  shared: "Takes shared jobs only",
});

const machinesOf = (view) => list(view.data?.snapshot?.hostBudgets).filter((h) => h && typeof h.name === "string");
/** The labels a machine publishes (`run.requires` asks for them), sorted. */
export const labelsOf = (h) => list(h?.caps).filter((cap) => typeof cap === "string" && cap.startsWith("l:")).map((cap) => cap.slice(2)).sort();
const venuesOf = (h) => list(h?.backends?.blessed);
const ownQueue = (s, h) => list(s.queueCounts).find((q) => q.queue === `pi-jobs@${h.name}`) ?? null;
const sharedOnly = (h) => h.routes === false || h.routes === "false";
const stopped = (h) => ["failed", "stalled"].includes(h.consumerHealth?.state);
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
    out.push({ kind: "stopped", word: "Its worker stopped taking jobs", say: h.consumerHealth.state === "failed" ? "It still beats, but takes nothing from its queue. Its worker needs a restart." : "It still beats, but jobs are overdue and it reports no progress on its queue.", act: () => (operator ? open(`Open ${h.name}`, "#p-who-now") : null) });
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
    out.push({ kind: "doctor", word: label !== null && label.length <= 60 ? label : `Doctor: ${n} failing`, say: label !== null && label.length > 60 ? `${label}.${fix === null ? "" : ` ${fix.replace(/[.\s]+$/, "")}.`}` : fix ?? "Its doctor found something that fails.", act: () => (operator ? open("How to fix it", "#p-who-doctor") : null) });
  }
  const asked = upgradeAskedLine(view, h.name, h, "mc__w");
  const offer = asked === null ? upgradeOfferOf(view, h) : null;
  if (asked !== null) out.push({ kind: "upgrade", word: "Runs an older release", say: null, line: asked, act: () => null });
  else if (offer !== null) {
    const newer = waitsFor(s, h).filter((r) => r.why === "newer-release").length;
    out.push({ kind: "upgrade", word: "Runs an older release", say: newer > 0 ? `${plural(newer, "job")} made by a newer release ${newer === 1 ? "waits" : "wait"} until it is upgraded.` : `It runs pi-dispatch ${offer.from}, older than this console's ${offer.to}.`, act: () => upgradeButton(view, h.name, offer.to, { cls: "mc__v", label: `Upgrade ${h.name}` }) });
  }
  const restart = restartNeededOf(h);
  if (restart.length > 0) out.push({ kind: "restart", word: "Runs with older settings", say: operator ? `Its .env changed since its worker started: ${listed(restart)}.` : "Its settings changed since its worker started.", act: () => (operator ? open("Restart", "#p-who-now") : null) });
  if (queue !== null && queue.paused) out.push({ kind: "paused", word: "Its own queue is paused", say: "Work meant for it alone waits until you resume it. It still takes shared jobs, unless those are paused too.", act: queueAct("queue-resume", "Resume", "paid", "play") });
  const orphans = last ? [] : list(h.jobs).filter((j) => j.o);
  if (orphans.length > 0) out.push({ kind: "orphan", word: `${plural(orphans.length, "slot")} ${heldByWords(orphans)}`, say: orphans.every(whileJobEnded) ? "Its container was not seen to stop, so the slot stays taken until it is freed." : "Its container was found on the machine with no job behind it, so the slot stays taken until it is freed.", act: () => (operator ? open("Free the slot", "#p-who-jobs") : null) });
  // Only this console's own machine, under its setup grant, can be given its name from here (`host-name`).
  if (!last && sharedOnly(h)) {
    out.push({ kind: "name", mild: true, word: FLEET_WORDS.shared, say: "It has no name of its own, so it goes by its computer's: no job is sent to it by name or by label.", act: () => (view.data?.setupGranted === true && s.doctorSelf === h.name ? act(view, "host-name", "Set its name", [["host", h.name]], { icon: "edit" }) : null) });
  }
  // Issue #1311: a relay its jobs wait for, one that was never set up, and a login of a person's own that every GitHub job is handed.
  const relay = last ? null : h.modelRelay ?? null;
  if (relay !== null && ["down", "other"].includes(relay.state) && relay.due) {
    out.push({ kind: "relay", word: "Its model relay does not answer", say: "A job whose model key goes to the relay waits until it does. It never gets the key instead.", act: () => (operator ? ui.btn({ kind: ["sm"], label: "Its settings", href: `${hrefOf("host-settings", { name: h.name })}#p-whs-image` }) : null) });
  } else if (relay?.state === "not-set-up" && Object.values(relay.providers).includes("relay")) {
    out.push({ kind: "relay-setup", mild: true, word: "Its jobs hold the model key", say: "The model relay is not set up here. With it, a job gets a token of its own that ends with the job.", act: () => (operator ? ui.btn({ kind: ["sm"], label: "Set it up", href: `${hrefOf("host-settings", { name: h.name })}#p-whs-image` }) : null) });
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
      act: () => hostOperation(view, { action: "host-doctor", host: h.name, label: "Run doctor", icon: "rerun", argv: ["pi-dispatch", "doctor"], cls: "mc__v" }),
    });
  }
  return out;
}

/** The one state the filter and the card's tone take a machine for, or null for one that is not judged. */
export function machineState(view, h, problems = machineProblems(view, h)) {
  const s = view.data.snapshot;
  if (rowLastSeen(s, h)) return null;
  if (!beating(h)) return "late";
  const paused = (name) => list(s.queueCounts).find((q) => q.queue === name)?.paused === true;
  if (stopped(h) || h.consumerHealth?.hold || (paused("pi-jobs") && (sharedOnly(h) || paused(`pi-jobs@${h.name}`)))) return "held";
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
const shown = (view) => machinesOf(view).filter((h) => chosen(view).every((key) => FILTERS[key].of(view, h).includes(view.query[key])));

export function fleetFilter(view) {
  const all = view.data?.snapshot ? machinesOf(view) : [];
  if (all.length === 0) return null;
  const optionsOf = (key) => (key === "state" ? Object.entries(MACHINE_STATES).map(([value, label]) => ({ value, label }))
    // A choice no machine holds any more stays in its list, so the form says what the page is filtered by.
    : [...new Set([...all.flatMap((h) => FILTERS[key].of(view, h)), ...(view.query?.[key] ? [view.query[key]] : [])])].sort().map((value) => ({ value, label: value })));
  return html`<form class="wf-tools__f mc-fs" method="get" action="${hrefOf("fleet")}" aria-label="Which machines">${Object.entries(FILTERS).map(([key, f]) => html`<label class="mc-f"><span>${f.words}</span>${ui.select({ id: `wf-${key}`, name: key, value: view.query?.[key] ?? "", options: [{ value: "", label: "Any" }, ...optionsOf(key)] })}</label>`)}${ui.btn({ type: "submit", kind: ["sm"], label: "Show" })}${chosen(view).length > 0 ? ui.btn({ kind: ["ghost", "sm"], label: "Clear", href: hrefOf("fleet") }) : null}<span class="muted">${shown(view).length} of ${plural(all.length, "machine")}</span></form>`;
}

// ---- the machines --------------------------------------------------------------------------------------------------------------

/** Whether a machine's row says whole what it runs, so that its free slots can be counted. */
const slotsKnown = (s, h) => !rowLastSeen(s, h) && beating(h) && Array.isArray(h.jobs) && h.jobsMore === 0 && !h.jobsUnreadable && h.concurrency !== null && h.concurrency !== undefined && h.concurrency !== "" && Number.isSafeInteger(Number(h.concurrency)) && Number(h.concurrency) >= 0;
function slotsHtml(s, h) {
  if (!slotsKnown(s, h)) return html`<div class="mc__s"><span class="muted">${FLEET_WORDS.slotsUnknown}${Number(h.jobsMore) > 0 ? `: ${h.jobs.length + Number(h.jobsMore)} jobs run on it` : ""}</span></div>`;
  const total = Number(h.concurrency);
  // A job that waits paused for an answer (`w`) gave its slot back, whatever memory it keeps.
  const taken = h.jobs.filter((j) => j.w !== true);
  const held = taken.filter((j) => j.o).length;
  const busy = taken.length - held;
  const words = `${taken.length} of ${plural(total, "slot")} busy`;
  const dots = [...Array(busy).fill("busy"), ...Array(held).fill("held"), ...Array(Math.max(0, total - taken.length)).fill("free")];
  return html`<div class="mc__s">${dots.length <= 32 ? html`<span class="wf-slots" aria-hidden="true">${dots.map((kind) => html`<span class="wf-slot wf-slot--${kind}"></span>`)}</span>` : null}<span class="muted">${words}</span></div>`;
}

/** One budget of a machine in words, `Memory 16 of 24 GiB`, or null for one it does not report. */
function budgetText(h, label, budgetKey, usedKey, divisor, units) {
  if (h[budgetKey] === "off") return `${label} budget off`;
  if (h[budgetKey] === null || h[budgetKey] === undefined || h[budgetKey] === "") return null;
  const budget = Number(h[budgetKey]);
  if (!Number.isFinite(budget)) return `${label} budget not readable`;
  if (budget <= 0) return null;
  const raw = h[usedKey];
  const used = raw === null || raw === undefined || raw === "" || !Number.isFinite(Number(raw)) ? null : Number(raw) / divisor;
  return `${label} ${used === null ? "use not read, of" : `${Math.round(used * 10) / 10} of`} ${Math.round((budget / divisor) * 10) / 10} ${units === "cores" && Math.round((budget / divisor) * 10) === 10 ? "core" : units}`;
}

/** Doctor's counts, without the kinds it found none of. */
const doctorSaid = (row) => doctorCountsText(row).split(", ").filter((part) => !/^0 (?:failing|warning)/.test(part)).join(", ");

function machineCard(view, h) {
  const s = view.data.snapshot;
  const problems = machineProblems(view, h);
  const last = rowLastSeen(s, h);
  const [lead, ...rest] = problems;
  const doctor = doctorOf(s, h.name);
  const description = hostDescriptionOf(view, h.name);
  const venues = venuesOf(h).map((name) => html`<a class="link" href="${venueHref(name)}">${name}</a>`);
  const figures = [budgetText(h, "Memory", "budgetMemMiB", "usedMemMiB", 1024, "GiB"), budgetText(h, "CPU", "budgetCpuCenti", "usedCpuCenti", 100, "cores")].filter((x) => x !== null);
  const residents = hostResidentsLine(h, view);
  const labels = labelsOf(h);
  const waits = waitsFor(s, h).length;
  const waitsWhole = s.waiting && !s.waiting.unreachable && Array.isArray(s.waiting.rows);
  const head = last ? { tone: "idle", word: FLEET_WORDS.asLastSeen } : lead && lead.mild !== true ? { tone: lead.kind === "stopped" ? "failed" : "attention", word: lead.word } : { tone: "ok", word: FLEET_WORDS.healthy };
  const p = (body) => html`<p class="mc__v">${body}</p>`;
  const doctorSays = !s.doctor || s.doctor.unreachable ? "doctor: not read" : doctor === null ? "doctor: no result" : doctor.unreadable ? "doctor: not readable" : `doctor: ${doctorSaid(doctor)}`;
  return html`<article class="mc"><div class="mc__h"><b><a class="link" href="${hostHref(h.name)}">${h.name}</a></b><span class="wf-health tone-${head.tone}"><span class="dot"></span>${head.word}</span></div><p class="mc__d">${description === null ? null : html`${description} · `}${venues.length > 0 ? venues.map((v, i) => html`${i > 0 ? ", " : null}${v}`) : "venues not published"}</p>${slotsHtml(s, h)}${figures.length > 0 ? p(figures.join(" · ")) : residents === null ? p(FLEET_WORDS.noFigures) : null}${residents === null ? null : p(residents)}${labels.length > 0 ? html`<div class="mc__l">${labels.map((l) => html`<span class="lbl">${l}</span>`)}</div>` : null}${p(html`pi-dispatch ${h.version ?? "version not published"} · ${doctorSays}`)}${p(!waitsWhole ? "What waits for it was not read" : waits === 0 ? "No job waits for it" : `${waitingFloor(s.waiting) === null ? "" : "At least "}${plural(waits, "job")} ${waits === 1 ? "waits" : "wait"} for it`)}${lead ? html`${last || lead.mild === true ? html`<p class="mc__w"><b>${lead.word}</b></p>` : null}${lead.line ?? null}${lead.say === null ? null : html`<p class="mc__w">${lead.say}</p>`}${acts([lead.act()])}` : null}${rest.length > 0 ? p(`Also: ${rest.map((x) => `${x.word.charAt(0).toLowerCase()}${x.word.slice(1)}`).join("; ")}.`) : null}</article>`;
}

export function fleetMachines(view) {
  const s = view.data?.snapshot;
  if (!s) return wfCard({ title: "Machines", body: note(fleetUnreadText(view)) });
  const all = machinesOf(view);
  if (hostsUnread(s)) return wfCard({ title: "Machines", body: note(HOSTS_UNREAD_TEXT) });
  if (all.length === 0) {
    if (s.queue?.fleetDegraded) return wfCard({ title: "Machines", body: note(registryReadInPart(s) ? HOSTS_PART_EMPTY_TEXT : HOSTS_LAST_EMPTY_TEXT) });
    return tile(FLEET_WORDS.none, FLEET_WORDS.noneSays, ui.mark(), canAct(view) ? acts([ui.btn({ kind: ["sm"], label: "Set up", href: hrefOf("setup") })]) : null);
  }
  const rows = shown(view);
  if (rows.length === 0) return tile(FLEET_WORDS.noneMatch, FLEET_WORDS.noneMatchSays, ui.mark(), acts([ui.btn({ kind: ["ghost", "sm"], label: "Clear", href: hrefOf("fleet") })]));
  // Doctor's results of more machines than the reader takes are counted, never left out unsaid.
  const more = Number(s.doctor?.more ?? 0);
  const gone = doctorHostsOf(s).map((r) => r.name).filter((name) => !all.some((h) => h.name === name));
  return html`${s.doctor?.unreachable ? note(FLEET_WORDS.doctorUnread) : null}<div class="mcs" data-slot-above>${rows.map((h) => machineCard(view, h))}</div>${more > 0 ? note(`${plural(more, "more doctor result")} ${more === 1 ? "is" : "are"} published and not read here.`) : null}${gone.length > 0 ? note(`Doctor results are kept for ${listed(gone)}, which ${gone.length === 1 ? "is" : "are"} not registered now.`) : null}`;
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

export function fleetLine(view) {
  const s = view.data?.snapshot;
  const end = html`<a class="link" href="${hrefOf("jobs")}">Every job</a>`;
  if (!s) return wfCard({ title: FLEET_WORDS.line, body: note(fleetUnreadText(view)) });
  const unmet = unmetRequirements(s);
  const none = unmet.map((t) => {
    const labels = (names) => `the ${names.length === 1 ? "label" : "labels"} ${listed(names)}`;
    return html`<li class="wl2">${ui.mark("fix")}<span><span class="setr__t"><b><a class="link" href="${hrefOf("trigger", { index: t.index })}">${t.name}</a></b>${ptagHtml(t.project, s)}</span><small>No machine can run it: it asks for ${labels(t.requires)}, and ${t.nowhere.length === 0 ? "no one machine has all of them" : `no machine has ${t.nowhere.length < t.requires.length ? listed(t.nowhere) : t.nowhere.length === 1 ? "it" : "any of them"}`}. Each of its jobs ends before it starts (host-requirement-unmet), nothing spent.</small></span>${acts([canAct(view) ? ui.btn({ kind: ["ghost", "sm"], label: "Change what it asks", href: hrefOf("trigger-edit", { index: t.index }) }) : null])}</li>`;
  });
  const w = s.waiting;
  if (!w || w.unreachable || !Array.isArray(w.rows)) return wfCard({ title: FLEET_WORDS.line, sub: "not read", end, body: html`${note("The waiting jobs could not be read.")}${none.length > 0 ? html`<ul class="wl2s">${none}</ul>` : null}` });
  const held = new Set(list(s.held?.rows).map((r) => r.jobId));
  const rows = w.rows.slice(0, LINE_MAX).map((r) => {
    const own = held.has(r.jobId) ? { ...r, attemptsMade: null } : r;
    return html`<li class="wl2">${waitIcon(view, r)}<span><span class="setr__t"><b>${itemOf(r) === null && typeof r.target !== "string" ? runLink(r.jobId) : taskOf(view, r)}</b>${ptagHtml(r.project, s)}</span><small>${waitHtml(view, r)}.</small></span>${acts([...waitActs(view, own), held.has(r.jobId) ? jobAct(view, "cancel-held", "Cancel", r, { kind: "ghost", icon: "cancel" }) : null])}</li>`;
  });
  const floor = waitingFloor(w);
  const unread = waitingPausedUnread(w);
  return wfCard({
    title: FLEET_WORDS.line, sub: `${floor === null ? "" : "at least "}${w.rows.length}`, end,
    body: html`${rows.length + none.length > 0 ? html`<ul class="wl2s" data-slot-above>${rows}${none}</ul>` : note(floor === null ? "Nothing waits." : "None was read.")}${w.rows.length > LINE_MAX ? note(html`${w.rows.length - LINE_MAX} more on <a class="link" href="${hrefOf("jobs")}#p-wj-held">Jobs</a>.`) : null}${floor === null ? null : note(floor.text)}${unread === null ? null : note(unread.text)}`,
  });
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

/** Whether anything is off for the whole fleet, in one card, over what changes the fleet itself; nothing where neither is. */
export function fleetState(view) {
  const changes = changesOf(view);
  const off = pausedState(view);
  return changes === null ? off : off === null ? changes : html`<div class="wf-stack">${off}${changes}</div>`;
}
function pausedState(view) {
  const s = view.data?.snapshot;
  if (!s) return canAct(view) ? wfCard({ title: "The fleet could not be read", body: html`${note(fleetUnreadText(view))}${killSwitchUnreadForms(view)}` }) : null;
  const st = pauseState(s);
  const trouble = fleetTrouble(view, s);
  const valkeys = twoValkeys(view);
  if (!st.off && valkeys === null && String(trouble) === "") return null;
  const paused = st.paused.map((q) => q.queue);
  return wfCard({
    title: st.title, end: html`<a class="link" href="${hrefOf("jobs")}#p-wj-pause">What a pause does</a>`,
    body: html`${paused.length > 0 && !st.all ? note(`Starts nothing new: ${listed(paused)}.`) : null}${trouble}${valkeys}`,
  });
}
